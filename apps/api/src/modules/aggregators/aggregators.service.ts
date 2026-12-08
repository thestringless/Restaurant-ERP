import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  AggregatorOrderStatus,
  AggregatorPlatform,
  AggregatorSyncDirection,
  AggregatorSyncStatus,
  InvoiceStatus,
  OrderChannel,
  OrderStatus,
  PaymentMethod,
  Prisma,
  withAuthLookupContext,
  withTenantContext,
} from '@chick-city/database';
import {
  computeAggregatorSettlementPaise,
  incomingAggregatorWebhookSchema,
  type AcceptAggregatorOrderInput,
  type IncomingAggregatorWebhookInput,
  type RejectAggregatorOrderInput,
  type SimulateAggregatorOrderInput,
  type UpsertAggregatorConfigInput,
  type UpsertAggregatorMenuMappingInput,
} from '@chick-city/shared';
import {
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  maskPhoneNumber,
  sha256Hex,
  signWebhookPayload,
  verifyWebhookSignature,
  type SecretEnvelope,
} from '@chick-city/shared/crypto';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.module';
import { AuditService } from '../audit/audit.service';
import { BillingService } from '../billing/billing.service';
import { OrdersService } from '../orders/orders.service';
import { RealtimeGateway } from '../realtime/realtime.module';
import { AggregatorOutboundClient } from './aggregator-outbound.client';

interface StoredOrderItemSnapshot {
  externalItemId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  menuItemId: string | null;
  variantId: string | null;
  menuItemName: string | null;
  mapped: boolean;
  notes: string | null;
}

@Injectable()
export class AggregatorsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OrdersService) private readonly ordersService: OrdersService,
    @Inject(BillingService) private readonly billingService: BillingService,
    @Inject(RealtimeGateway) private readonly realtime: RealtimeGateway,
    @Inject(AggregatorOutboundClient) private readonly outboundClient: AggregatorOutboundClient,
  ) {}

  private parsePlatformParam(raw: string): AggregatorPlatform {
    const norm = raw.trim().toUpperCase();
    if (norm === 'ZOMATO') return AggregatorPlatform.ZOMATO;
    if (norm === 'SWIGGY') return AggregatorPlatform.SWIGGY;
    throw new BadRequestException(`Unsupported aggregator platform "${raw}". Use ZOMATO or SWIGGY.`);
  }

  private safeDecrypt(envelopeJson: unknown): string | null {
    if (!envelopeJson || typeof envelopeJson !== 'object') return null;
    try {
      return decryptSecretEnvelope(envelopeJson as SecretEnvelope, env.masterEncryptionKey);
    } catch {
      return null;
    }
  }

  private maskEnvelopePhone(envelopeJson: unknown): string | null {
    const plain = this.safeDecrypt(envelopeJson);
    return plain ? maskPhoneNumber(plain) : null;
  }

  private sanitizeConfigForView(config: {
    id: string;
    platform: AggregatorPlatform;
    externalOutletId: string;
    isEnabled: boolean;
    autoAcceptOrders: boolean;
    commissionRateBps: number;
    commissionGstRateBps: number;
    tdsRateBps: number;
    defaultPrepTimeMinutes: number;
    acceptSlaSeconds: number;
    apiBaseUrl: string | null;
    apiKeyEnvelope: unknown;
    webhookSecretEnvelope: unknown;
    lastSyncedAt: Date | null;
    updatedAt: Date;
  }) {
    const plainSecret = this.safeDecrypt(config.webhookSecretEnvelope);
    const plainApiKey = this.safeDecrypt(config.apiKeyEnvelope);
    return {
      id: config.id,
      platform: config.platform,
      externalOutletId: config.externalOutletId,
      isEnabled: config.isEnabled,
      autoAcceptOrders: config.autoAcceptOrders,
      commissionRateBps: config.commissionRateBps,
      commissionGstRateBps: config.commissionGstRateBps,
      tdsRateBps: config.tdsRateBps,
      defaultPrepTimeMinutes: config.defaultPrepTimeMinutes,
      acceptSlaSeconds: config.acceptSlaSeconds,
      apiBaseUrl: config.apiBaseUrl,
      hasApiKey: Boolean(plainApiKey),
      maskedApiKey: plainApiKey ? `••••${plainApiKey.slice(-4)}` : null,
      hasWebhookSecret: Boolean(plainSecret),
      maskedWebhookSecret: plainSecret ? `••••${plainSecret.slice(-4)}` : null,
      webhookUrlPath: `/api/v1/webhooks/aggregators/${config.platform.toLowerCase()}/${config.externalOutletId}`,
      lastSyncedAt: config.lastSyncedAt,
      updatedAt: config.updatedAt,
    };
  }

  private sanitizeOrderForView<
    T extends {
      customerPhoneEncrypted: unknown;
      riderPhoneEncrypted: unknown;
      rawPayloadJson?: unknown;
    },
  >(order: T) {
    const {
      customerPhoneEncrypted,
      riderPhoneEncrypted,
      rawPayloadJson: _rawPayloadJson,
      ...rest
    } = order;
    return {
      ...rest,
      maskedCustomerPhone: this.maskEnvelopePhone(customerPhoneEncrypted),
      maskedRiderPhone: this.maskEnvelopePhone(riderPhoneEncrypted),
    };
  }

  async ingestWebhook(params: {
    platformParam: string;
    externalOutletId: string;
    rawBody: Buffer | undefined;
    fallbackBody: unknown;
    signatureHeader: string | undefined;
    timestampHeader: string | undefined;
    ipAddress: string | null;
  }) {
    const platform = this.parsePlatformParam(params.platformParam);
    const outletId = params.externalOutletId.trim();
    if (!outletId) {
      throw new BadRequestException('External outlet ID is required.');
    }

    const config = await withAuthLookupContext(this.prisma, (tx) =>
      tx.aggregatorConfig.findUnique({
        where: {
          platform_externalOutletId: {
            platform,
            externalOutletId: outletId,
          },
        },
      }),
    );

    if (!config || !config.isEnabled) {
      throw new NotFoundException(
        `No active ${platform} outlet configured for external ID "${outletId}".`,
      );
    }

    const webhookSecret = this.safeDecrypt(config.webhookSecretEnvelope);
    if (!webhookSecret) {
      throw new UnauthorizedException('Outlet webhook signing secret is unavailable.');
    }

    const bodyBuffer =
      params.rawBody && Buffer.isBuffer(params.rawBody)
        ? params.rawBody
        : Buffer.from(
            typeof params.fallbackBody === 'string'
              ? params.fallbackBody
              : JSON.stringify(params.fallbackBody ?? {}),
            'utf8',
          );

    const normalizedSig = (params.signatureHeader ?? '').trim().replace(/^sha256=/i, '');
    const timestampSec =
      params.timestampHeader && params.timestampHeader.trim() !== ''
        ? Number(params.timestampHeader.trim())
        : Number.NaN;

    const sigCheck = verifyWebhookSignature({
      rawBody: bodyBuffer,
      signatureHex: normalizedSig,
      timestampSec,
      secret: webhookSecret,
      maxDriftSec: 300,
    });

    const payloadText = bodyBuffer.toString('utf8');
    const payloadHashSha256 = sha256Hex(payloadText);

    if (!sigCheck.valid) {
      let bestEffortEventId: string | null = null;
      let bestEffortOrderId: string | null = null;
      let bestEffortEventType = 'UNKNOWN';
      try {
        const parsedRaw = JSON.parse(payloadText) as Record<string, unknown>;
        if (typeof parsedRaw.eventId === 'string') bestEffortEventId = parsedRaw.eventId;
        if (typeof parsedRaw.externalOrderId === 'string') {
          bestEffortOrderId = parsedRaw.externalOrderId;
        }
        if (typeof parsedRaw.eventType === 'string') bestEffortEventType = parsedRaw.eventType;
      } catch {
        // Malformed body already fails verification
      }

      const uniqueRejectedEventId = `rejected:${bestEffortEventId ?? payloadHashSha256.slice(0, 16)}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;

      await withTenantContext(
        this.prisma,
        { orgId: config.organizationId, branchIds: [config.branchId], bypassBranchScope: false },
        async (tx) => {
          await tx.aggregatorWebhookEvent.create({
            data: {
              organizationId: config.organizationId,
              branchId: config.branchId,
              platform,
              externalEventId: uniqueRejectedEventId,
              externalOrderId: bestEffortOrderId,
              eventType: bestEffortEventType,
              signatureValid: false,
              processedStatus: 'REJECTED_INVALID_SIGNATURE',
              errorMessage: sigCheck.reason ?? 'Invalid webhook signature.',
              payloadHashSha256,
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: config.organizationId,
            branchId: config.branchId,
            actorUserId: null,
            actorRole: null,
            terminalId: null,
            action: 'AGGREGATOR_WEBHOOK_REJECTED',
            entityType: 'AggregatorConfig',
            entityId: config.id,
            metadata: {
              platform,
              externalOutletId: outletId,
              reason: sigCheck.reason,
              payloadHashSha256,
            },
            ipAddress: params.ipAddress,
          });
        },
      );

      throw new UnauthorizedException(sigCheck.reason ?? 'Invalid webhook signature.');
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(payloadText);
    } catch {
      throw new BadRequestException('Webhook payload must be valid JSON.');
    }

    const validation = incomingAggregatorWebhookSchema.safeParse(parsedJson);
    if (!validation.success) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'Invalid aggregator webhook payload.',
        errors: validation.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      });
    }

    const payload: IncomingAggregatorWebhookInput = validation.data;

    const txResult = await withTenantContext(
      this.prisma,
      { orgId: config.organizationId, branchIds: [config.branchId], bypassBranchScope: false },
      async (tx) => {
        const existingEvent = await tx.aggregatorWebhookEvent.findUnique({
          where: {
            branchId_platform_externalEventId: {
              branchId: config.branchId,
              platform,
              externalEventId: payload.eventId,
            },
          },
        });

        if (existingEvent) {
          const existingOrder = await tx.aggregatorOrder.findUnique({
            where: {
              branchId_platform_externalOrderId: {
                branchId: config.branchId,
                platform,
                externalOrderId: payload.externalOrderId,
              },
            },
            select: { id: true, status: true },
          });
          return {
            duplicate: true,
            eventId: payload.eventId,
            aggregatorOrderId: existingOrder?.id ?? null,
            createdNewOrder: false,
            updatedExistingOrder: false,
          };
        }

        if (payload.eventType === 'ORDER_PLACED') {
          const existingOrder = await tx.aggregatorOrder.findUnique({
            where: {
              branchId_platform_externalOrderId: {
                branchId: config.branchId,
                platform,
                externalOrderId: payload.externalOrderId,
              },
            },
          });

          if (existingOrder) {
            await tx.aggregatorWebhookEvent.create({
              data: {
                organizationId: config.organizationId,
                branchId: config.branchId,
                platform,
                externalEventId: payload.eventId,
                externalOrderId: payload.externalOrderId,
                eventType: payload.eventType,
                signatureValid: true,
                processedStatus: 'DUPLICATE_ORDER',
                payloadHashSha256,
              },
            });
            return {
              duplicate: true,
              eventId: payload.eventId,
              aggregatorOrderId: existingOrder.id,
              createdNewOrder: false,
              updatedExistingOrder: false,
            };
          }

          const items = payload.items ?? [];
          const extIds = Array.from(new Set(items.map((i) => i.externalItemId)));
          const mappings = await tx.aggregatorMenuMapping.findMany({
            where: {
              branchId: config.branchId,
              platform,
              externalItemId: { in: extIds },
            },
            include: {
              menuItem: {
                select: { id: true, name: true, isAvailable: true },
              },
            },
          });
          const mappingByExtId = new Map(mappings.map((m) => [m.externalItemId, m]));

          const resolvedItems: StoredOrderItemSnapshot[] = items.map((item) => {
            const mapping = mappingByExtId.get(item.externalItemId);
            return {
              externalItemId: item.externalItemId,
              name: item.name,
              quantity: item.quantity,
              unitPricePaise: item.unitPricePaise,
              menuItemId: mapping?.menuItemId ?? null,
              variantId: mapping?.variantId ?? null,
              menuItemName: mapping?.menuItem.name ?? null,
              mapped: Boolean(mapping),
              notes: item.notes?.trim() || null,
            };
          });

          const computedGross = items.reduce(
            (sum, i) => sum + i.unitPricePaise * i.quantity,
            0,
          );
          const grossAmountPaise = payload.grossAmountPaise ?? computedGross;
          const settlement = computeAggregatorSettlementPaise({
            grossAmountPaise,
            restaurantDiscountPaise: payload.restaurantDiscountPaise,
            platformDiscountPaise: payload.platformDiscountPaise,
            commissionRateBps: config.commissionRateBps,
            commissionGstRateBps: config.commissionGstRateBps,
            tdsRateBps: config.tdsRateBps,
          });

          const customerPhoneEncrypted = payload.customerPhone
            ? (encryptSecretEnvelope(
                payload.customerPhone,
                env.masterEncryptionKey,
              ) as unknown as Prisma.InputJsonValue)
            : undefined;
          const riderPhoneEncrypted = payload.riderPhone
            ? (encryptSecretEnvelope(
                payload.riderPhone,
                env.masterEncryptionKey,
              ) as unknown as Prisma.InputJsonValue)
            : undefined;

          const shortSuffix = payload.externalOrderId.replace(/[^A-Za-z0-9]/g, '').slice(-5) || '001';
          const displayCode =
            payload.displayCode?.trim() ||
            `#${platform === AggregatorPlatform.ZOMATO ? 'ZOM' : 'SWG'}-${shortSuffix.toUpperCase()}`;

          const created = await tx.aggregatorOrder.create({
            data: {
              organizationId: config.organizationId,
              branchId: config.branchId,
              platform,
              externalOrderId: payload.externalOrderId,
              displayCode,
              status: AggregatorOrderStatus.NEW,
              customerName: payload.customerName ?? null,
              ...(customerPhoneEncrypted ? { customerPhoneEncrypted } : {}),
              deliveryAddress: payload.deliveryAddress ?? null,
              riderName: payload.riderName ?? null,
              ...(riderPhoneEncrypted ? { riderPhoneEncrypted } : {}),
              grossAmountPaise,
              restaurantDiscountPaise: payload.restaurantDiscountPaise,
              platformDiscountPaise: payload.platformDiscountPaise,
              commissionPaise: settlement.commissionPaise,
              commissionGstPaise: settlement.commissionGstPaise,
              tdsPaise: settlement.tdsPaise,
              netPayoutPaise: settlement.netPayoutPaise,
              prepTimeMinutes: payload.prepTimeMinutes ?? config.defaultPrepTimeMinutes,
              acceptSlaDeadlineAt: new Date(Date.now() + config.acceptSlaSeconds * 1000),
              notes: payload.notes ?? null,
              itemsJson: resolvedItems as unknown as Prisma.InputJsonValue,
              rawPayloadJson: parsedJson as Prisma.InputJsonValue,
            },
          });

          await tx.aggregatorWebhookEvent.create({
            data: {
              organizationId: config.organizationId,
              branchId: config.branchId,
              platform,
              externalEventId: payload.eventId,
              externalOrderId: payload.externalOrderId,
              eventType: payload.eventType,
              signatureValid: true,
              processedStatus: 'PROCESSED',
              payloadHashSha256,
            },
          });

          await tx.aggregatorSyncLog.create({
            data: {
              organizationId: config.organizationId,
              branchId: config.branchId,
              platform,
              direction: AggregatorSyncDirection.INBOUND,
              action: 'ORDER_PLACED',
              status: AggregatorSyncStatus.SUCCESS,
              httpStatus: 200,
              aggregatorOrderId: created.id,
              requestSummaryJson: {
                eventId: payload.eventId,
                externalOrderId: payload.externalOrderId,
                displayCode: created.displayCode,
                itemCount: resolvedItems.length,
                grossAmountPaise,
                netPayoutPaise: settlement.netPayoutPaise,
              },
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: config.organizationId,
            branchId: config.branchId,
            actorUserId: null,
            actorRole: null,
            terminalId: null,
            action: 'AGGREGATOR_ORDER_RECEIVED',
            entityType: 'AggregatorOrder',
            entityId: created.id,
            metadata: {
              platform,
              externalOrderId: payload.externalOrderId,
              displayCode: created.displayCode,
              grossAmountPaise,
              netPayoutPaise: settlement.netPayoutPaise,
              unmappedCount: resolvedItems.filter((r) => !r.mapped).length,
            },
            ipAddress: params.ipAddress,
          });

          return {
            duplicate: false,
            eventId: payload.eventId,
            aggregatorOrderId: created.id,
            displayCode: created.displayCode,
            grossAmountPaise: created.grossAmountPaise,
            createdNewOrder: true,
            updatedExistingOrder: false,
          };
        }

        // Subsequent status/rider webhooks for existing order
        const target = await tx.aggregatorOrder.findUnique({
          where: {
            branchId_platform_externalOrderId: {
              branchId: config.branchId,
              platform,
              externalOrderId: payload.externalOrderId,
            },
          },
        });

        const now = new Date();
        let nextStatus = target?.status;

        if (target) {
          const riderPhoneEncrypted = payload.riderPhone
            ? (encryptSecretEnvelope(
                payload.riderPhone,
                env.masterEncryptionKey,
              ) as unknown as Prisma.InputJsonValue)
            : undefined;

          if (payload.eventType === 'ORDER_CANCELLED') {
            nextStatus = AggregatorOrderStatus.CANCELLED;
            await tx.aggregatorOrder.update({
              where: { id: target.id },
              data: {
                status: AggregatorOrderStatus.CANCELLED,
                cancelledReason:
                  payload.cancellationReason?.trim() || 'Cancelled via platform webhook.',
              },
            });

            if (target.orderId) {
              const coreOrder = await tx.order.findUnique({ where: { id: target.orderId } });
              if (coreOrder && coreOrder.status !== OrderStatus.COMPLETED) {
                await tx.order.update({
                  where: { id: coreOrder.id },
                  data: { status: OrderStatus.CANCELLED, completedAt: now },
                });
              }
            }

            await this.auditService.recordWithTx(tx, {
              organizationId: config.organizationId,
              branchId: config.branchId,
              actorUserId: null,
              actorRole: null,
              terminalId: null,
              action: 'AGGREGATOR_ORDER_CANCELLED',
              entityType: 'AggregatorOrder',
              entityId: target.id,
              metadata: {
                platform,
                externalOrderId: target.externalOrderId,
                reason: payload.cancellationReason ?? null,
              },
              ipAddress: params.ipAddress,
            });
          } else {
            if (payload.eventType === 'ORDER_PICKED_UP') {
              nextStatus = AggregatorOrderStatus.PICKED_UP;
            } else if (payload.eventType === 'ORDER_DELIVERED') {
              nextStatus = AggregatorOrderStatus.DELIVERED;
            }

            await tx.aggregatorOrder.update({
              where: { id: target.id },
              data: {
                ...(payload.riderName ? { riderName: payload.riderName } : {}),
                ...(riderPhoneEncrypted ? { riderPhoneEncrypted } : {}),
                ...(nextStatus ? { status: nextStatus } : {}),
                ...(payload.eventType === 'ORDER_PICKED_UP' && !target.pickedUpAt
                  ? { pickedUpAt: now }
                  : {}),
                ...(payload.eventType === 'ORDER_DELIVERED' ? { deliveredAt: now } : {}),
              },
            });
          }
        }

        await tx.aggregatorWebhookEvent.create({
          data: {
            organizationId: config.organizationId,
            branchId: config.branchId,
            platform,
            externalEventId: payload.eventId,
            externalOrderId: payload.externalOrderId,
            eventType: payload.eventType,
            signatureValid: true,
            processedStatus: target ? 'PROCESSED' : 'ORDER_NOT_FOUND',
            payloadHashSha256,
          },
        });

        await tx.aggregatorSyncLog.create({
          data: {
            organizationId: config.organizationId,
            branchId: config.branchId,
            platform,
            direction: AggregatorSyncDirection.INBOUND,
            action: payload.eventType,
            status: AggregatorSyncStatus.SUCCESS,
            httpStatus: 200,
            aggregatorOrderId: target?.id ?? null,
            requestSummaryJson: {
              eventId: payload.eventId,
              externalOrderId: payload.externalOrderId,
              riderName: payload.riderName ?? null,
            },
          },
        });

        return {
          duplicate: false,
          eventId: payload.eventId,
          aggregatorOrderId: target?.id ?? null,
          displayCode: target?.displayCode ?? null,
          grossAmountPaise: target?.grossAmountPaise ?? 0,
          createdNewOrder: false,
          updatedExistingOrder: Boolean(target),
        };
      },
    );

    if (txResult.createdNewOrder && txResult.aggregatorOrderId) {
      this.realtime.emitToBranch(config.branchId, 'aggregator:order_received', {
        aggregatorOrderId: txResult.aggregatorOrderId,
        platform,
        displayCode: txResult.displayCode,
        grossAmountPaise: txResult.grossAmountPaise,
      });

      if (config.autoAcceptOrders) {
        await this.tryAutoAcceptOrder(
          config.organizationId,
          config.branchId,
          txResult.aggregatorOrderId,
          config.defaultPrepTimeMinutes,
          params.ipAddress,
        );
      }
    } else if (txResult.updatedExistingOrder && txResult.aggregatorOrderId) {
      this.realtime.emitToBranch(config.branchId, 'aggregator:order_updated', {
        aggregatorOrderId: txResult.aggregatorOrderId,
        platform,
      });
    }

    return {
      accepted: true,
      duplicate: txResult.duplicate,
      eventId: txResult.eventId,
      aggregatorOrderId: txResult.aggregatorOrderId,
    };
  }

  private async tryAutoAcceptOrder(
    organizationId: string,
    branchId: string,
    aggregatorOrderId: string,
    prepTimeMinutes: number,
    ipAddress: string | null,
  ): Promise<void> {
    try {
      const autoActor = await withTenantContext(
        this.prisma,
        { orgId: organizationId, branchIds: [branchId], bypassBranchScope: false },
        async (tx) => {
          const assignment = await tx.userBranchRole.findFirst({
            where: {
              branchId,
              role: { in: ['BRANCH_MANAGER', 'OWNER'] },
              user: { isActive: true },
            },
            include: {
              user: true,
              branch: true,
            },
            orderBy: { createdAt: 'asc' },
          });
          return assignment;
        },
      );

      if (!autoActor) return;

      const autoPrincipal: AuthenticatedPrincipal = {
        userId: autoActor.userId,
        organizationId,
        email: autoActor.user.email,
        fullName: autoActor.user.fullName,
        mfaEnabled: true,
        terminalId: null,
        branchRoles: [
          {
            branchId: autoActor.branchId,
            branchCode: autoActor.branch.code,
            branchName: autoActor.branch.name,
            role: autoActor.role,
            isDefault: true,
          },
        ],
        assignedBranchIds: [branchId],
        activeBranchId: branchId,
        activeRole: autoActor.role,
        bypassBranchScope: false,
      };

      await this.acceptOrder(autoPrincipal, aggregatorOrderId, { prepTimeMinutes }, ipAddress);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Auto-accept failed.';
      await withTenantContext(
        this.prisma,
        { orgId: organizationId, branchIds: [branchId], bypassBranchScope: false },
        async (tx) => {
          await tx.aggregatorOrder.update({
            where: { id: aggregatorOrderId },
            data: { syncError: `Auto-accept skipped: ${msg}` },
          });
        },
      );
    }
  }

  async getOverview(
    principal: AuthenticatedPrincipal,
    filters: { platform?: string; status?: string },
  ) {
    const platformFilter = filters.platform
      ? this.parsePlatformParam(filters.platform)
      : undefined;
    const statusFilter =
      filters.status && filters.status.trim() !== '' && filters.status.trim() !== 'ALL'
        ? (filters.status.trim().toUpperCase() as AggregatorOrderStatus)
        : undefined;

    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const [configs, allBranchOrders, mappings, recentSyncLogs, recentWebhookEvents] =
          await Promise.all([
            tx.aggregatorConfig.findMany({
              where: { branchId: principal.activeBranchId },
              orderBy: { platform: 'asc' },
            }),
            tx.aggregatorOrder.findMany({
              where: { branchId: principal.activeBranchId },
              include: {
                order: {
                  select: {
                    id: true,
                    orderNumber: true,
                    status: true,
                    kotTickets: {
                      select: { id: true, kotNumber: true, station: true, status: true },
                      orderBy: { createdAt: 'asc' },
                    },
                  },
                },
                invoice: {
                  select: {
                    id: true,
                    invoiceNumber: true,
                    status: true,
                    payablePaise: true,
                    paidPaise: true,
                  },
                },
              },
              orderBy: { createdAt: 'desc' },
              take: 150,
            }),
            tx.aggregatorMenuMapping.findMany({
              where: { branchId: principal.activeBranchId },
              include: {
                menuItem: {
                  select: {
                    id: true,
                    sku: true,
                    name: true,
                    basePricePaise: true,
                    isAvailable: true,
                    kitchenStation: true,
                  },
                },
                variant: {
                  select: { id: true, name: true, pricePaise: true },
                },
              },
              orderBy: [{ platform: 'asc' }, { externalItemName: 'asc' }],
            }),
            tx.aggregatorSyncLog.findMany({
              where: { branchId: principal.activeBranchId },
              orderBy: { createdAt: 'desc' },
              take: 40,
            }),
            tx.aggregatorWebhookEvent.findMany({
              where: { branchId: principal.activeBranchId },
              orderBy: { receivedAt: 'desc' },
              take: 30,
            }),
          ]);

        const orders = allBranchOrders.filter((o) => {
          if (platformFilter && o.platform !== platformFilter) return false;
          if (statusFilter && o.status !== statusFilter) return false;
          return true;
        });

        const buildPlatformTotals = (platform?: AggregatorPlatform) => {
          const subset = platform
            ? allBranchOrders.filter((o) => o.platform === platform)
            : allBranchOrders;
          const validOrders = subset.filter(
            (o) =>
              o.status !== AggregatorOrderStatus.REJECTED &&
              o.status !== AggregatorOrderStatus.CANCELLED,
          );
          return {
            totalOrders: subset.length,
            activeOrders: subset.filter((o) =>
              ['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'].includes(o.status),
            ).length,
            newCount: subset.filter((o) => o.status === AggregatorOrderStatus.NEW).length,
            preparingCount: subset.filter(
              (o) =>
                o.status === AggregatorOrderStatus.PREPARING ||
                o.status === AggregatorOrderStatus.ACCEPTED,
            ).length,
            readyCount: subset.filter(
              (o) => o.status === AggregatorOrderStatus.READY_FOR_PICKUP,
            ).length,
            completedCount: subset.filter(
              (o) =>
                o.status === AggregatorOrderStatus.PICKED_UP ||
                o.status === AggregatorOrderStatus.DELIVERED,
            ).length,
            rejectedOrCancelledCount: subset.filter(
              (o) =>
                o.status === AggregatorOrderStatus.REJECTED ||
                o.status === AggregatorOrderStatus.CANCELLED,
            ).length,
            grossSalesPaise: validOrders.reduce((s, o) => s + o.grossAmountPaise, 0),
            restaurantDiscountPaise: validOrders.reduce((s, o) => s + o.restaurantDiscountPaise, 0),
            platformDiscountPaise: validOrders.reduce((s, o) => s + o.platformDiscountPaise, 0),
            commissionPaise: validOrders.reduce((s, o) => s + o.commissionPaise, 0),
            commissionGstPaise: validOrders.reduce((s, o) => s + o.commissionGstPaise, 0),
            tdsPaise: validOrders.reduce((s, o) => s + o.tdsPaise, 0),
            netPayoutPaise: validOrders.reduce((s, o) => s + o.netPayoutPaise, 0),
          };
        };

        return {
          configs: configs.map((c) => this.sanitizeConfigForView(c)),
          orders: orders.map((o) => this.sanitizeOrderForView(o)),
          mappings,
          recentSyncLogs,
          recentWebhookEvents,
          settlementSummary: {
            ALL: buildPlatformTotals(),
            ZOMATO: buildPlatformTotals(AggregatorPlatform.ZOMATO),
            SWIGGY: buildPlatformTotals(AggregatorPlatform.SWIGGY),
          },
        };
      },
    );
  }

  async upsertConfig(
    principal: AuthenticatedPrincipal,
    platformParam: string,
    input: UpsertAggregatorConfigInput,
    ipAddress: string | null,
  ) {
    if (principal.activeRole !== 'OWNER' && principal.activeRole !== 'BRANCH_MANAGER') {
      throw new ForbiddenException(
        'Only Owner or Branch Manager may update Zomato/Swiggy API credentials and payout rates.',
      );
    }

    const platform = this.parsePlatformParam(platformParam);

    try {
      const saved = await withTenantContext(
        this.prisma,
        {
          orgId: principal.organizationId,
          branchIds: principal.assignedBranchIds,
          actorUserId: principal.userId,
          bypassBranchScope: principal.bypassBranchScope,
        },
        async (tx) => {
          const existing = await tx.aggregatorConfig.findUnique({
            where: {
              branchId_platform: { branchId: principal.activeBranchId, platform },
            },
          });

          if (!existing && !input.webhookSecret) {
            throw new BadRequestException(
              'Webhook secret (min 16 characters) is required when configuring a new outlet.',
            );
          }

          const webhookSecretEnvelope = input.webhookSecret
            ? (encryptSecretEnvelope(
                input.webhookSecret,
                env.masterEncryptionKey,
              ) as unknown as Prisma.InputJsonValue)
            : (existing!.webhookSecretEnvelope as Prisma.InputJsonValue);

          const apiKeyEnvelope = input.apiKey
            ? (encryptSecretEnvelope(
                input.apiKey,
                env.masterEncryptionKey,
              ) as unknown as Prisma.InputJsonValue)
            : (existing?.apiKeyEnvelope as Prisma.InputJsonValue | undefined);

          const row = await tx.aggregatorConfig.upsert({
            where: {
              branchId_platform: { branchId: principal.activeBranchId, platform },
            },
            update: {
              externalOutletId: input.externalOutletId,
              isEnabled: input.isEnabled,
              autoAcceptOrders: input.autoAcceptOrders,
              commissionRateBps: input.commissionRateBps,
              commissionGstRateBps: input.commissionGstRateBps,
              tdsRateBps: input.tdsRateBps,
              defaultPrepTimeMinutes: input.defaultPrepTimeMinutes,
              acceptSlaSeconds: input.acceptSlaSeconds,
              ...(input.apiBaseUrl !== undefined ? { apiBaseUrl: input.apiBaseUrl } : {}),
              ...(apiKeyEnvelope !== undefined ? { apiKeyEnvelope } : {}),
              webhookSecretEnvelope,
            },
            create: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              platform,
              externalOutletId: input.externalOutletId,
              isEnabled: input.isEnabled,
              autoAcceptOrders: input.autoAcceptOrders,
              commissionRateBps: input.commissionRateBps,
              commissionGstRateBps: input.commissionGstRateBps,
              tdsRateBps: input.tdsRateBps,
              defaultPrepTimeMinutes: input.defaultPrepTimeMinutes,
              acceptSlaSeconds: input.acceptSlaSeconds,
              apiBaseUrl: input.apiBaseUrl ?? null,
              ...(apiKeyEnvelope !== undefined ? { apiKeyEnvelope } : {}),
              webhookSecretEnvelope,
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'AGGREGATOR_CONFIG_UPDATED',
            entityType: 'AggregatorConfig',
            entityId: row.id,
            metadata: {
              platform,
              externalOutletId: row.externalOutletId,
              isEnabled: row.isEnabled,
              autoAcceptOrders: row.autoAcceptOrders,
              commissionRateBps: row.commissionRateBps,
              rotatedWebhookSecret: Boolean(input.webhookSecret),
              rotatedApiKey: Boolean(input.apiKey),
            },
            ipAddress,
          });

          return row;
        },
      );

      this.realtime.emitToBranch(principal.activeBranchId, 'aggregator:sync_updated', {
        platform,
      });

      return this.sanitizeConfigForView(saved);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(
          `External Outlet ID "${input.externalOutletId}" is already linked to another branch on ${platform}.`,
        );
      }
      throw err;
    }
  }

  async upsertMenuMapping(
    principal: AuthenticatedPrincipal,
    input: UpsertAggregatorMenuMappingInput,
    ipAddress: string | null,
  ) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const menuItem = await tx.menuItem.findUnique({
          where: { id: input.menuItemId },
        });
        if (!menuItem || menuItem.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Menu item not found in active branch.');
        }

        if (input.variantId) {
          const variant = await tx.menuItemVariant.findUnique({
            where: { id: input.variantId },
          });
          if (!variant || variant.menuItemId !== menuItem.id) {
            throw new BadRequestException('Selected variant does not belong to this menu item.');
          }
        }

        const mapping = await tx.aggregatorMenuMapping.upsert({
          where: {
            branchId_platform_externalItemId: {
              branchId: principal.activeBranchId,
              platform: input.platform as AggregatorPlatform,
              externalItemId: input.externalItemId,
            },
          },
          update: {
            menuItemId: input.menuItemId,
            variantId: input.variantId ?? null,
            externalItemName: input.externalItemName,
            externalPricePaise: input.externalPricePaise,
            isStockSynced: input.isStockSynced,
          },
          create: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            platform: input.platform as AggregatorPlatform,
            menuItemId: input.menuItemId,
            variantId: input.variantId ?? null,
            externalItemId: input.externalItemId,
            externalItemName: input.externalItemName,
            externalPricePaise: input.externalPricePaise,
            isStockSynced: input.isStockSynced,
            lastSyncedAvailable: menuItem.isAvailable,
          },
          include: {
            menuItem: { select: { id: true, sku: true, name: true, isAvailable: true } },
            variant: { select: { id: true, name: true } },
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'AGGREGATOR_MENU_MAPPING_UPSERTED',
          entityType: 'AggregatorMenuMapping',
          entityId: mapping.id,
          metadata: {
            platform: mapping.platform,
            externalItemId: mapping.externalItemId,
            menuItemSku: menuItem.sku,
            externalPricePaise: mapping.externalPricePaise,
          },
          ipAddress,
        });

        return mapping;
      },
    );
  }

  async deleteMenuMapping(
    principal: AuthenticatedPrincipal,
    mappingId: string,
    ipAddress: string | null,
  ) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const existing = await tx.aggregatorMenuMapping.findUnique({ where: { id: mappingId } });
        if (!existing || existing.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Menu mapping not found in active branch.');
        }

        await tx.aggregatorMenuMapping.delete({ where: { id: mappingId } });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'AGGREGATOR_MENU_MAPPING_DELETED',
          entityType: 'AggregatorMenuMapping',
          entityId: mappingId,
          metadata: {
            platform: existing.platform,
            externalItemId: existing.externalItemId,
          },
          ipAddress,
        });

        return { deleted: true, id: mappingId };
      },
    );
  }

  async syncMenuCatalog(
    principal: AuthenticatedPrincipal,
    platformFilterRaw: string | undefined,
    ipAddress: string | null,
  ) {
    const platformFilter = platformFilterRaw
      ? this.parsePlatformParam(platformFilterRaw)
      : undefined;

    const prepared = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const configs = await tx.aggregatorConfig.findMany({
          where: {
            branchId: principal.activeBranchId,
            isEnabled: true,
            ...(platformFilter ? { platform: platformFilter } : {}),
          },
        });

        const mappings = await tx.aggregatorMenuMapping.findMany({
          where: {
            branchId: principal.activeBranchId,
            ...(platformFilter ? { platform: platformFilter } : {}),
          },
          include: {
            menuItem: { select: { id: true, name: true, isAvailable: true } },
          },
        });

        return { configs, mappings };
      },
    );

    const results = [];
    for (const cfg of prepared.configs) {
      const platformMappings = prepared.mappings.filter((m) => m.platform === cfg.platform);
      const webhookSecret = this.safeDecrypt(cfg.webhookSecretEnvelope) ?? 'fallback-secret';
      const apiKey = this.safeDecrypt(cfg.apiKeyEnvelope);

      const dispatch = await this.outboundClient.dispatch({
        platform: cfg.platform,
        action: 'SYNC_MENU',
        externalOutletId: cfg.externalOutletId,
        apiBaseUrl: cfg.apiBaseUrl,
        apiKey,
        webhookSecret,
        payload: {
          itemCount: platformMappings.length,
          items: platformMappings.map((m) => ({
            externalItemId: m.externalItemId,
            externalItemName: m.externalItemName,
            pricePaise: m.externalPricePaise,
            inStock: m.menuItem.isAvailable,
          })),
        },
      });

      const now = new Date();
      await withTenantContext(
        this.prisma,
        {
          orgId: principal.organizationId,
          branchIds: principal.assignedBranchIds,
          actorUserId: principal.userId,
          bypassBranchScope: principal.bypassBranchScope,
        },
        async (tx) => {
          if (dispatch.status !== AggregatorSyncStatus.FAILED) {
            await tx.aggregatorConfig.update({
              where: { id: cfg.id },
              data: { lastSyncedAt: now },
            });
            for (const m of platformMappings) {
              await tx.aggregatorMenuMapping.update({
                where: { id: m.id },
                data: {
                  lastSyncedAvailable: m.menuItem.isAvailable,
                  lastSyncedAt: now,
                },
              });
            }
          }

          await tx.aggregatorSyncLog.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              platform: cfg.platform,
              direction: AggregatorSyncDirection.OUTBOUND,
              action: 'SYNC_MENU',
              status: dispatch.status,
              httpStatus: dispatch.httpStatus,
              requestSummaryJson: {
                itemCount: platformMappings.length,
                externalOutletId: cfg.externalOutletId,
              },
              ...(dispatch.responseSummary
                ? { responseSummaryJson: dispatch.responseSummary as Prisma.InputJsonValue }
                : {}),
              errorMessage: dispatch.errorMessage,
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'AGGREGATOR_MENU_SYNCED',
            entityType: 'AggregatorConfig',
            entityId: cfg.id,
            metadata: {
              platform: cfg.platform,
              itemCount: platformMappings.length,
              status: dispatch.status,
            },
            ipAddress,
          });
        },
      );

      results.push({
        platform: cfg.platform,
        itemCount: platformMappings.length,
        status: dispatch.status,
        errorMessage: dispatch.errorMessage,
      });
    }

    this.realtime.emitToBranch(principal.activeBranchId, 'aggregator:sync_updated', {
      results,
    });

    return { syncedPlatforms: results };
  }

  /**
   * Called automatically whenever a staff member 86s or restores an item in /menu.
   */
  async syncItemAvailabilityForMenuItem(
    principal: AuthenticatedPrincipal,
    menuItemId: string,
    isAvailable: boolean,
    ipAddress: string | null,
  ): Promise<void> {
    const context = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const mappings = await tx.aggregatorMenuMapping.findMany({
          where: {
            branchId: principal.activeBranchId,
            menuItemId,
            isStockSynced: true,
          },
        });
        if (mappings.length === 0) return null;

        const configs = await tx.aggregatorConfig.findMany({
          where: {
            branchId: principal.activeBranchId,
            isEnabled: true,
            platform: { in: mappings.map((m) => m.platform) },
          },
        });
        return { mappings, configs };
      },
    );

    if (!context || context.configs.length === 0) return;

    const cfgByPlatform = new Map(context.configs.map((c) => [c.platform, c]));

    for (const mapping of context.mappings) {
      const cfg = cfgByPlatform.get(mapping.platform);
      if (!cfg) continue;

      const webhookSecret = this.safeDecrypt(cfg.webhookSecretEnvelope) ?? 'fallback-secret';
      const apiKey = this.safeDecrypt(cfg.apiKeyEnvelope);

      const dispatch = await this.outboundClient.dispatch({
        platform: mapping.platform,
        action: 'TOGGLE_ITEM_AVAILABILITY',
        externalOutletId: cfg.externalOutletId,
        apiBaseUrl: cfg.apiBaseUrl,
        apiKey,
        webhookSecret,
        payload: {
          externalItemId: mapping.externalItemId,
          externalItemName: mapping.externalItemName,
          isAvailable,
        },
      });

      await withTenantContext(
        this.prisma,
        {
          orgId: principal.organizationId,
          branchIds: principal.assignedBranchIds,
          actorUserId: principal.userId,
          bypassBranchScope: principal.bypassBranchScope,
        },
        async (tx) => {
          if (dispatch.status !== AggregatorSyncStatus.FAILED) {
            await tx.aggregatorMenuMapping.update({
              where: { id: mapping.id },
              data: {
                lastSyncedAvailable: isAvailable,
                lastSyncedAt: new Date(),
              },
            });
          }

          await tx.aggregatorSyncLog.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              platform: mapping.platform,
              direction: AggregatorSyncDirection.OUTBOUND,
              action: 'TOGGLE_ITEM_AVAILABILITY',
              status: dispatch.status,
              httpStatus: dispatch.httpStatus,
              menuItemId,
              requestSummaryJson: {
                externalItemId: mapping.externalItemId,
                isAvailable,
              },
              ...(dispatch.responseSummary
                ? { responseSummaryJson: dispatch.responseSummary as Prisma.InputJsonValue }
                : {}),
              errorMessage: dispatch.errorMessage,
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'AGGREGATOR_ITEM_AVAILABILITY_SYNCED',
            entityType: 'AggregatorMenuMapping',
            entityId: mapping.id,
            metadata: {
              platform: mapping.platform,
              externalItemId: mapping.externalItemId,
              isAvailable,
              status: dispatch.status,
            },
            ipAddress,
          });
        },
      );
    }

    this.realtime.emitToBranch(principal.activeBranchId, 'aggregator:sync_updated', {
      menuItemId,
      isAvailable,
    });
  }

  async acceptOrder(
    principal: AuthenticatedPrincipal,
    aggregatorOrderId: string,
    input: AcceptAggregatorOrderInput,
    ipAddress: string | null,
  ) {
    // 1) Atomically claim NEW order (prevents double-accept race) & resolve items + config
    const claimed = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        await tx.$executeRaw`SELECT id FROM aggregator_orders WHERE id = ${aggregatorOrderId} FOR UPDATE`;

        const aggOrder = await tx.aggregatorOrder.findUnique({
          where: { id: aggregatorOrderId },
        });
        if (!aggOrder || aggOrder.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Online order not found in active branch.');
        }
        if (aggOrder.status !== AggregatorOrderStatus.NEW) {
          throw new ConflictException(
            `Order ${aggOrder.displayCode} is already ${aggOrder.status}.`,
          );
        }

        const storedItems = (aggOrder.itemsJson ?? []) as unknown as StoredOrderItemSnapshot[];
        if (!Array.isArray(storedItems) || storedItems.length === 0) {
          throw new BadRequestException('Order contains no line items.');
        }

        const unmapped = storedItems.filter((i) => !i.menuItemId);
        if (unmapped.length > 0) {
          throw new BadRequestException(
            `Unmapped item(s): ${unmapped.map((u) => `${u.name} (${u.externalItemId})`).join(', ')}. Map them in Menu Sync first.`,
          );
        }

        const config = await tx.aggregatorConfig.findUnique({
          where: {
            branchId_platform: {
              branchId: principal.activeBranchId,
              platform: aggOrder.platform,
            },
          },
        });

        await tx.aggregatorOrder.update({
          where: { id: aggOrder.id },
          data: {
            status: AggregatorOrderStatus.ACCEPTED,
            acceptedAt: new Date(),
            prepTimeMinutes: input.prepTimeMinutes ?? aggOrder.prepTimeMinutes,
            syncError: null,
          },
        });

        return {
          aggOrder,
          storedItems,
          config,
          decryptedCustomerPhone: this.safeDecrypt(aggOrder.customerPhoneEncrypted),
          prepTimeMinutes: input.prepTimeMinutes ?? aggOrder.prepTimeMinutes,
        };
      },
    );

    // 2) Create core POS Order -> dispatches KDS KOT tickets, 80mm Print Bridge jobs & deducts BOM stock
    let createdOrderResult: Awaited<ReturnType<OrdersService['createOrder']>>;
    try {
      createdOrderResult = await this.ordersService.createOrder(
        principal,
        {
          channel: claimed.aggOrder.platform as OrderChannel,
          customerName: claimed.aggOrder.customerName ?? undefined,
          customerPhone: claimed.decryptedCustomerPhone ?? undefined,
          deliveryAddress: claimed.aggOrder.deliveryAddress ?? undefined,
          notes: `[${claimed.aggOrder.platform} ${claimed.aggOrder.displayCode}] ${claimed.aggOrder.notes ?? ''}`.trim(),
          items: claimed.storedItems.map((line) => ({
            menuItemId: line.menuItemId!,
            ...(line.variantId ? { variantId: line.variantId } : {}),
            quantity: line.quantity,
            modifierOptionIds: [],
            ...(line.notes ? { notes: line.notes } : {}),
          })),
        },
        ipAddress,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to dispatch order to kitchen.';
      await withTenantContext(
        this.prisma,
        {
          orgId: principal.organizationId,
          branchIds: principal.assignedBranchIds,
          actorUserId: principal.userId,
          bypassBranchScope: principal.bypassBranchScope,
        },
        async (tx) => {
          await tx.aggregatorOrder.update({
            where: { id: aggregatorOrderId },
            data: {
              status: AggregatorOrderStatus.NEW,
              acceptedAt: null,
              syncError: msg,
            },
          });
        },
      );
      throw err;
    }

    // 3) Auto-issue GST tax invoice via BillingService
    let createdInvoiceId: string | null = null;
    let invoiceSyncWarning: string | null = null;
    try {
      const invRes = await this.billingService.createInvoice(
        principal,
        {
          orderId: createdOrderResult.order.id,
          discountPaise:
            claimed.aggOrder.restaurantDiscountPaise > 0
              ? claimed.aggOrder.restaurantDiscountPaise
              : 0,
          discountReason:
            claimed.aggOrder.restaurantDiscountPaise > 0
              ? `${claimed.aggOrder.platform} Merchant Promo`
              : undefined,
          customerGstin: undefined,
          isInterState: false,
          roundToNearestRupee: true,
          customerName: claimed.aggOrder.customerName ?? undefined,
          customerPhone: claimed.decryptedCustomerPhone ?? undefined,
          notes: `${claimed.aggOrder.platform} ${claimed.aggOrder.displayCode}`,
        },
        ipAddress,
      );
      createdInvoiceId = invRes.invoice.id;
    } catch (err) {
      invoiceSyncWarning =
        err instanceof Error ? `Order sent to kitchen; invoice deferred: ${err.message}` : null;
    }

    // 4) Notify Zomato / Swiggy partner API outbound
    const cfg = claimed.config;
    const outboundRes = cfg
      ? await this.outboundClient.dispatch({
          platform: claimed.aggOrder.platform,
          action: 'ACCEPT_ORDER',
          externalOutletId: cfg.externalOutletId,
          apiBaseUrl: cfg.apiBaseUrl,
          apiKey: this.safeDecrypt(cfg.apiKeyEnvelope),
          webhookSecret: this.safeDecrypt(cfg.webhookSecretEnvelope) ?? 'fallback-secret',
          payload: {
            externalOrderId: claimed.aggOrder.externalOrderId,
            prepTimeMinutes: claimed.prepTimeMinutes,
            posOrderNumber: createdOrderResult.order.orderNumber,
          },
        })
      : {
          status: AggregatorSyncStatus.SIMULATED,
          httpStatus: 200,
          responseSummary: { mode: 'NO_CONFIG_FALLBACK' },
          errorMessage: null,
        };

    // 5) Link orderId/invoiceId & write sync log + audit log
    const finalized = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const updated = await tx.aggregatorOrder.update({
          where: { id: aggregatorOrderId },
          data: {
            status: AggregatorOrderStatus.PREPARING,
            orderId: createdOrderResult.order.id,
            invoiceId: createdInvoiceId,
            syncError: outboundRes.errorMessage ?? invoiceSyncWarning,
          },
        });

        await tx.aggregatorSyncLog.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            platform: claimed.aggOrder.platform,
            direction: AggregatorSyncDirection.OUTBOUND,
            action: 'ACCEPT_ORDER',
            status: outboundRes.status,
            httpStatus: outboundRes.httpStatus,
            aggregatorOrderId: updated.id,
            requestSummaryJson: {
              externalOrderId: updated.externalOrderId,
              posOrderNumber: createdOrderResult.order.orderNumber,
              kots: createdOrderResult.kots.map((k) => k.kotNumber),
              prepTimeMinutes: claimed.prepTimeMinutes,
            },
            ...(outboundRes.responseSummary
              ? { responseSummaryJson: outboundRes.responseSummary as Prisma.InputJsonValue }
              : {}),
            errorMessage: outboundRes.errorMessage,
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'AGGREGATOR_ORDER_ACCEPTED',
          entityType: 'AggregatorOrder',
          entityId: updated.id,
          metadata: {
            platform: updated.platform,
            externalOrderId: updated.externalOrderId,
            orderId: createdOrderResult.order.id,
            orderNumber: createdOrderResult.order.orderNumber,
            invoiceId: createdInvoiceId,
            kots: createdOrderResult.kots.map((k) => k.kotNumber),
            outboundSyncStatus: outboundRes.status,
          },
          ipAddress,
        });

        return updated;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'aggregator:order_updated', {
      aggregatorOrderId: finalized.id,
      status: finalized.status,
      orderId: createdOrderResult.order.id,
    });

    return {
      aggregatorOrder: this.sanitizeOrderForView(finalized),
      order: createdOrderResult.order,
      kots: createdOrderResult.kots,
      invoiceId: createdInvoiceId,
    };
  }

  async rejectOrder(
    principal: AuthenticatedPrincipal,
    aggregatorOrderId: string,
    input: RejectAggregatorOrderInput,
    ipAddress: string | null,
  ) {
    const pre = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const aggOrder = await tx.aggregatorOrder.findUnique({ where: { id: aggregatorOrderId } });
        if (!aggOrder || aggOrder.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Online order not found.');
        }
        if (aggOrder.status !== AggregatorOrderStatus.NEW) {
          throw new BadRequestException(
            `Only NEW online orders can be rejected (current status: ${aggOrder.status}).`,
          );
        }
        const config = await tx.aggregatorConfig.findUnique({
          where: {
            branchId_platform: {
              branchId: principal.activeBranchId,
              platform: aggOrder.platform,
            },
          },
        });
        return { aggOrder, config };
      },
    );

    const outboundRes = pre.config
      ? await this.outboundClient.dispatch({
          platform: pre.aggOrder.platform,
          action: 'REJECT_ORDER',
          externalOutletId: pre.config.externalOutletId,
          apiBaseUrl: pre.config.apiBaseUrl,
          apiKey: this.safeDecrypt(pre.config.apiKeyEnvelope),
          webhookSecret: this.safeDecrypt(pre.config.webhookSecretEnvelope) ?? 'fallback-secret',
          payload: {
            externalOrderId: pre.aggOrder.externalOrderId,
            reason: input.reason,
          },
        })
      : {
          status: AggregatorSyncStatus.SIMULATED,
          httpStatus: 200,
          responseSummary: { mode: 'NO_CONFIG_FALLBACK' },
          errorMessage: null,
        };

    const updated = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const saved = await tx.aggregatorOrder.update({
          where: { id: aggregatorOrderId },
          data: {
            status: AggregatorOrderStatus.REJECTED,
            rejectedReason: input.reason,
            syncError: outboundRes.errorMessage,
          },
        });

        await tx.aggregatorSyncLog.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            platform: saved.platform,
            direction: AggregatorSyncDirection.OUTBOUND,
            action: 'REJECT_ORDER',
            status: outboundRes.status,
            httpStatus: outboundRes.httpStatus,
            aggregatorOrderId: saved.id,
            requestSummaryJson: {
              externalOrderId: saved.externalOrderId,
              reason: input.reason,
            },
            ...(outboundRes.responseSummary
              ? { responseSummaryJson: outboundRes.responseSummary as Prisma.InputJsonValue }
              : {}),
            errorMessage: outboundRes.errorMessage,
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'AGGREGATOR_ORDER_REJECTED',
          entityType: 'AggregatorOrder',
          entityId: saved.id,
          metadata: {
            platform: saved.platform,
            externalOrderId: saved.externalOrderId,
            reason: input.reason,
          },
          ipAddress,
        });

        return saved;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'aggregator:order_updated', {
      aggregatorOrderId: updated.id,
      status: updated.status,
    });

    return { aggregatorOrder: this.sanitizeOrderForView(updated) };
  }

  async markReady(
    principal: AuthenticatedPrincipal,
    aggregatorOrderId: string,
    ipAddress: string | null,
  ) {
    const pre = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const aggOrder = await tx.aggregatorOrder.findUnique({ where: { id: aggregatorOrderId } });
        if (!aggOrder || aggOrder.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Online order not found.');
        }
        if (
          aggOrder.status !== AggregatorOrderStatus.ACCEPTED &&
          aggOrder.status !== AggregatorOrderStatus.PREPARING
        ) {
          throw new BadRequestException(
            `Order must be ACCEPTED or PREPARING to mark Ready (current: ${aggOrder.status}).`,
          );
        }
        const config = await tx.aggregatorConfig.findUnique({
          where: {
            branchId_platform: {
              branchId: principal.activeBranchId,
              platform: aggOrder.platform,
            },
          },
        });
        return { aggOrder, config };
      },
    );

    if (pre.aggOrder.orderId) {
      await this.ordersService.updateStatus(
        principal,
        pre.aggOrder.orderId,
        { status: 'READY' },
        ipAddress,
      );
    }

    const outboundRes = pre.config
      ? await this.outboundClient.dispatch({
          platform: pre.aggOrder.platform,
          action: 'MARK_READY',
          externalOutletId: pre.config.externalOutletId,
          apiBaseUrl: pre.config.apiBaseUrl,
          apiKey: this.safeDecrypt(pre.config.apiKeyEnvelope),
          webhookSecret: this.safeDecrypt(pre.config.webhookSecretEnvelope) ?? 'fallback-secret',
          payload: {
            externalOrderId: pre.aggOrder.externalOrderId,
          },
        })
      : {
          status: AggregatorSyncStatus.SIMULATED,
          httpStatus: 200,
          responseSummary: { mode: 'NO_CONFIG_FALLBACK' },
          errorMessage: null,
        };

    const updated = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const saved = await tx.aggregatorOrder.update({
          where: { id: aggregatorOrderId },
          data: {
            status: AggregatorOrderStatus.READY_FOR_PICKUP,
            readyAt: new Date(),
            syncError: outboundRes.errorMessage,
          },
        });

        await tx.aggregatorSyncLog.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            platform: saved.platform,
            direction: AggregatorSyncDirection.OUTBOUND,
            action: 'MARK_READY',
            status: outboundRes.status,
            httpStatus: outboundRes.httpStatus,
            aggregatorOrderId: saved.id,
            requestSummaryJson: {
              externalOrderId: saved.externalOrderId,
            },
            ...(outboundRes.responseSummary
              ? { responseSummaryJson: outboundRes.responseSummary as Prisma.InputJsonValue }
              : {}),
            errorMessage: outboundRes.errorMessage,
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'AGGREGATOR_ORDER_READY',
          entityType: 'AggregatorOrder',
          entityId: saved.id,
          metadata: {
            platform: saved.platform,
            externalOrderId: saved.externalOrderId,
          },
          ipAddress,
        });

        return saved;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'aggregator:order_updated', {
      aggregatorOrderId: updated.id,
      status: updated.status,
    });

    return { aggregatorOrder: this.sanitizeOrderForView(updated) };
  }

  async handoverOrder(
    principal: AuthenticatedPrincipal,
    aggregatorOrderId: string,
    ipAddress: string | null,
  ) {
    const pre = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const aggOrder = await tx.aggregatorOrder.findUnique({
          where: { id: aggregatorOrderId },
          include: {
            invoice: {
              select: { id: true, status: true, payablePaise: true, paidPaise: true },
            },
          },
        });
        if (!aggOrder || aggOrder.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Online order not found.');
        }
        if (
          aggOrder.status !== AggregatorOrderStatus.READY_FOR_PICKUP &&
          aggOrder.status !== AggregatorOrderStatus.PREPARING &&
          aggOrder.status !== AggregatorOrderStatus.ACCEPTED
        ) {
          throw new BadRequestException(
            `Order cannot be handed over from status ${aggOrder.status}.`,
          );
        }
        const config = await tx.aggregatorConfig.findUnique({
          where: {
            branchId_platform: {
              branchId: principal.activeBranchId,
              platform: aggOrder.platform,
            },
          },
        });
        return { aggOrder, config };
      },
    );

    // Record prepaid online settlement against linked GST invoice so invoice = PAID and core Order = COMPLETED
    if (pre.aggOrder.invoice && pre.aggOrder.invoice.status !== InvoiceStatus.VOIDED) {
      const remaining = pre.aggOrder.invoice.payablePaise - pre.aggOrder.invoice.paidPaise;
      if (remaining > 0) {
        await this.billingService.recordPayments(
          principal,
          pre.aggOrder.invoice.id,
          {
            payments: [
              {
                method: PaymentMethod.WALLET,
                amountPaise: remaining,
                referenceCode: `${pre.aggOrder.platform}:${pre.aggOrder.externalOrderId}`,
                notes: `Prepaid ${pre.aggOrder.platform} online settlement`,
              },
            ],
          },
          ipAddress,
        );
      }
    } else if (pre.aggOrder.orderId) {
      await this.ordersService.updateStatus(
        principal,
        pre.aggOrder.orderId,
        { status: 'COMPLETED' },
        ipAddress,
      );
    }

    const outboundRes = pre.config
      ? await this.outboundClient.dispatch({
          platform: pre.aggOrder.platform,
          action: 'HANDOVER',
          externalOutletId: pre.config.externalOutletId,
          apiBaseUrl: pre.config.apiBaseUrl,
          apiKey: this.safeDecrypt(pre.config.apiKeyEnvelope),
          webhookSecret: this.safeDecrypt(pre.config.webhookSecretEnvelope) ?? 'fallback-secret',
          payload: {
            externalOrderId: pre.aggOrder.externalOrderId,
          },
        })
      : {
          status: AggregatorSyncStatus.SIMULATED,
          httpStatus: 200,
          responseSummary: { mode: 'NO_CONFIG_FALLBACK' },
          errorMessage: null,
        };

    const updated = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const saved = await tx.aggregatorOrder.update({
          where: { id: aggregatorOrderId },
          data: {
            status: AggregatorOrderStatus.PICKED_UP,
            pickedUpAt: new Date(),
            syncError: outboundRes.errorMessage,
          },
        });

        await tx.aggregatorSyncLog.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            platform: saved.platform,
            direction: AggregatorSyncDirection.OUTBOUND,
            action: 'HANDOVER',
            status: outboundRes.status,
            httpStatus: outboundRes.httpStatus,
            aggregatorOrderId: saved.id,
            requestSummaryJson: {
              externalOrderId: saved.externalOrderId,
              settledInvoiceId: pre.aggOrder.invoice?.id ?? null,
            },
            ...(outboundRes.responseSummary
              ? { responseSummaryJson: outboundRes.responseSummary as Prisma.InputJsonValue }
              : {}),
            errorMessage: outboundRes.errorMessage,
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'AGGREGATOR_ORDER_HANDOVER',
          entityType: 'AggregatorOrder',
          entityId: saved.id,
          metadata: {
            platform: saved.platform,
            externalOrderId: saved.externalOrderId,
            invoiceId: pre.aggOrder.invoice?.id ?? null,
          },
          ipAddress,
        });

        return saved;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'aggregator:order_updated', {
      aggregatorOrderId: updated.id,
      status: updated.status,
    });

    return { aggregatorOrder: this.sanitizeOrderForView(updated) };
  }

  /**
   * Simulates a real HMAC-SHA256 signed webhook from Zomato or Swiggy and runs it through
   * the exact same signature-verified ingestion pipeline.
   */
  async simulateIncomingOrder(
    principal: AuthenticatedPrincipal,
    input: SimulateAggregatorOrderInput,
    ipAddress: string | null,
  ) {
    const platform = input.platform as AggregatorPlatform;
    const prep = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const config = await tx.aggregatorConfig.findUnique({
          where: {
            branchId_platform: {
              branchId: principal.activeBranchId,
              platform,
            },
          },
        });
        if (!config || !config.isEnabled) {
          throw new BadRequestException(
            `Configure and enable ${platform} for this branch before simulating orders.`,
          );
        }

        const mappings = await tx.aggregatorMenuMapping.findMany({
          where: { branchId: principal.activeBranchId, platform },
          include: {
            menuItem: { select: { name: true, basePricePaise: true, isAvailable: true } },
          },
          take: 3,
        });
        if (mappings.length === 0) {
          throw new BadRequestException(
            `Create at least one ${platform} menu mapping before simulating an order.`,
          );
        }

        return { config, mappings };
      },
    );

    const secret = this.safeDecrypt(prep.config.webhookSecretEnvelope);
    if (!secret) {
      throw new BadRequestException('Unable to decrypt webhook secret for simulation.');
    }

    const activeMappings = prep.mappings.filter((m) => m.menuItem.isAvailable);
    const chosenMappings = (activeMappings.length > 0 ? activeMappings : prep.mappings).slice(0, 2);

    const uniqueToken = `${Date.now().toString().slice(-4)}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const externalOrderId = `${platform === 'ZOMATO' ? 'ZOM' : 'SWG'}-LIVE-${uniqueToken}`;
    const displayCode = `#${platform === 'ZOMATO' ? 'ZOM' : 'SWG'}${uniqueToken.slice(-4)}`;

    const items = chosenMappings.map((m, idx) => ({
      externalItemId: m.externalItemId,
      name: m.externalItemName,
      quantity: idx === 0 ? 2 : 1,
      unitPricePaise: m.externalPricePaise,
      ...(idx === 0 ? { notes: 'Extra garlic toum packet' } : {}),
    }));

    const grossAmountPaise = items.reduce((s, i) => s + i.quantity * i.unitPricePaise, 0);
    const sampleNames = ['Arjun Nair', 'Meera Krishnan', 'Rahul Varma', 'Neha Joseph'];
    const sampleAddresses = [
      'Round East, Near Vadakkunnathan Temple, Thrissur',
      'MG Road, Punkunnam, Thrissur 680002',
      'Edappally Toll Junction, Kochi 682024',
    ];

    const rawObj = {
      eventId: `sim-evt-${externalOrderId}`,
      eventType: 'ORDER_PLACED',
      externalOrderId,
      displayCode,
      customerName:
        input.customerName ?? sampleNames[Math.floor(Math.random() * sampleNames.length)],
      customerPhone: '+919847123456',
      deliveryAddress: sampleAddresses[Math.floor(Math.random() * sampleAddresses.length)],
      riderName: platform === 'ZOMATO' ? 'Anandhu (Zomato Partner)' : 'Sreejith (Swiggy Genie)',
      riderPhone: '+919744987654',
      grossAmountPaise,
      restaurantDiscountPaise: 0,
      platformDiscountPaise: 5000,
      prepTimeMinutes: prep.config.defaultPrepTimeMinutes,
      notes: `${platform} Express Delivery`,
      items,
    };

    const rawString = JSON.stringify(rawObj);
    const nowSec = Math.floor(Date.now() / 1000);
    const signatureHex = signWebhookPayload(rawString, nowSec, secret);

    return this.ingestWebhook({
      platformParam: platform,
      externalOutletId: prep.config.externalOutletId,
      rawBody: Buffer.from(rawString, 'utf8'),
      fallbackBody: rawObj,
      signatureHeader: signatureHex,
      timestampHeader: String(nowSec),
      ipAddress,
    });
  }
}
