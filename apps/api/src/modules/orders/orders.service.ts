import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  KitchenStation,
  KotStatus,
  OrderChannel,
  OrderStatus,
  PrintJobStatus,
  Prisma,
  TableStatus,
  withTenantContext,
} from '@chick-city/database';
import {
  calculateGstBreakdown,
  type AddOrderItemsInput,
  type CreateOrderInput,
  type OrderItemInput,
  type UpdateOrderStatusInput,
} from '@chick-city/shared';
import { blindIndexPhone, encryptSecretEnvelope, maskPhoneNumber, type SecretEnvelope, decryptSecretEnvelope } from '@chick-city/shared/crypto';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.module';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { AuditService } from '../audit/audit.service';
import { InventoryService } from '../inventory/inventory.service';
import { buildKotEscPos } from '../printers/escpos-formatter';
import { PrintersService } from '../printers/printers.service';
import { RealtimeGateway } from '../realtime/realtime.module';
import { releaseTableOnOrderClose } from './table-lifecycle.helper';

interface ResolvedOrderLine {
  menuItemId: string;
  itemName: string;
  variantId: string | null;
  variantName: string | null;
  kitchenStation: KitchenStation;
  quantity: number;
  unitPricePaise: number;
  modifiersTotalPaise: number;
  lineSubtotalPaise: number;
  gstRateBps: number;
  taxPaise: number;
  modifiers: Array<{ id: string; name: string; priceDeltaPaise: number }>;
  notes: string | null;
}

@Injectable()
export class OrdersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(PrintersService) private readonly printersService: PrintersService,
    @Inject(RealtimeGateway) private readonly realtime: RealtimeGateway,
    @Inject(InventoryService) private readonly inventoryService: InventoryService,
  ) {}

  private async resolveOrderLines(
    tx: Prisma.TransactionClient,
    branchId: string,
    rawItems: OrderItemInput[],
  ): Promise<ResolvedOrderLine[]> {
    const itemIds = Array.from(new Set(rawItems.map((i) => i.menuItemId)));
    const menuItems = await tx.menuItem.findMany({
      where: { id: { in: itemIds }, branchId },
      include: {
        variants: true,
        modifierGroups: {
          include: {
            group: { include: { options: true } },
          },
        },
      },
    });
    const itemMap = new Map(menuItems.map((m) => [m.id, m]));

    const resolved: ResolvedOrderLine[] = [];
    for (const line of rawItems) {
      const item = itemMap.get(line.menuItemId);
      if (!item) {
        throw new BadRequestException(`Menu item ${line.menuItemId} was not found in this branch.`);
      }
      if (!item.isAvailable) {
        throw new BadRequestException(`"${item.name}" is currently out of stock (86'd).`);
      }

      let unitPricePaise = item.basePricePaise;
      let variantName: string | null = null;
      if (line.variantId) {
        const variant = item.variants.find((v) => v.id === line.variantId);
        if (!variant || !variant.isAvailable) {
          throw new BadRequestException(`Selected variant for "${item.name}" is unavailable.`);
        }
        unitPricePaise = variant.pricePaise;
        variantName = variant.name;
      }

      const validOptionMap = new Map<string, { id: string; name: string; priceDeltaPaise: number }>();
      for (const link of item.modifierGroups) {
        for (const opt of link.group.options) {
          if (opt.isAvailable) {
            validOptionMap.set(opt.id, {
              id: opt.id,
              name: opt.name,
              priceDeltaPaise: opt.priceDeltaPaise,
            });
          }
        }
      }

      const selectedModifiers: Array<{ id: string; name: string; priceDeltaPaise: number }> = [];
      for (const optId of line.modifierOptionIds ?? []) {
        const opt = validOptionMap.get(optId);
        if (!opt) {
          throw new BadRequestException(`Invalid or unavailable modifier selected for "${item.name}".`);
        }
        selectedModifiers.push(opt);
      }

      const modifiersTotalPaise = selectedModifiers.reduce((acc, m) => acc + m.priceDeltaPaise, 0);
      const lineSubtotalPaise = (unitPricePaise + modifiersTotalPaise) * line.quantity;
      const gst = calculateGstBreakdown({
        taxablePaise: lineSubtotalPaise,
        gstRateBps: item.gstRateBps,
        roundToNearestRupee: false,
      });

      resolved.push({
        menuItemId: item.id,
        itemName: item.name,
        variantId: line.variantId ?? null,
        variantName,
        kitchenStation: item.kitchenStation,
        quantity: line.quantity,
        unitPricePaise,
        modifiersTotalPaise,
        lineSubtotalPaise,
        gstRateBps: item.gstRateBps,
        taxPaise: gst.totalTaxPaise,
        modifiers: selectedModifiers,
        notes: line.notes?.trim() || null,
      });
    }

    return resolved;
  }

  private async dispatchKotsWithTx(
    tx: Prisma.TransactionClient,
    params: {
      principal: AuthenticatedPrincipal;
      branchCode: string;
      branchName: string;
      orderId: string;
      orderNumber: string;
      channel: OrderChannel;
      tableCode: string | null;
      pax: number | null;
      orderNotes: string | null;
      isAddon: boolean;
      lines: ResolvedOrderLine[];
    },
  ) {
    const byStation = new Map<KitchenStation, ResolvedOrderLine[]>();
    for (const line of params.lines) {
      const bucket = byStation.get(line.kitchenStation) ?? [];
      bucket.push(line);
      byStation.set(line.kitchenStation, bucket);
    }

    const printers = await tx.printerConfig.findMany({
      where: { branchId: params.principal.activeBranchId, isActive: true },
    });
    const printerByStation = new Map<KitchenStation, string>();
    for (const p of printers) {
      if (p.station && !printerByStation.has(p.station)) {
        printerByStation.set(p.station, p.id);
      }
    }

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`kot:${params.principal.activeBranchId}`}))`;
    const existingKotCount = await tx.kotTicket.count({
      where: { branchId: params.principal.activeBranchId },
    });

    const createdKots: Array<{ id: string; kotNumber: string; station: KitchenStation }> = [];
    const createdPrintJobIds: string[] = [];
    let kotOffset = 0;

    for (const [station, stationLines] of byStation.entries()) {
      kotOffset += 1;
      const kotNumber = `KOT-${params.branchCode}-${String(existingKotCount + kotOffset).padStart(4, '0')}`;
      const now = new Date();

      const kot = await tx.kotTicket.create({
        data: {
          organizationId: params.principal.organizationId,
          branchId: params.principal.activeBranchId,
          orderId: params.orderId,
          kotNumber,
          station,
          status: KotStatus.NEW,
          isAddon: params.isAddon,
          notes: params.orderNotes,
          sentByUserId: params.principal.userId,
          createdAt: now,
        },
      });

      for (const l of stationLines) {
        await tx.orderItem.create({
          data: {
            organizationId: params.principal.organizationId,
            branchId: params.principal.activeBranchId,
            orderId: params.orderId,
            kotId: kot.id,
            menuItemId: l.menuItemId,
            itemName: l.itemName,
            variantId: l.variantId,
            variantName: l.variantName,
            kitchenStation: l.kitchenStation,
            quantity: l.quantity,
            unitPricePaise: l.unitPricePaise,
            modifiersTotalPaise: l.modifiersTotalPaise,
            lineSubtotalPaise: l.lineSubtotalPaise,
            gstRateBps: l.gstRateBps,
            taxPaise: l.taxPaise,
            modifiersJson: l.modifiers as unknown as Prisma.InputJsonValue,
            notes: l.notes,
          },
        });
      }

      const escPos = buildKotEscPos({
        branchName: params.branchName,
        kotNumber,
        orderNumber: params.orderNumber,
        station,
        channel: params.channel,
        tableCode: params.tableCode,
        pax: params.pax,
        isAddon: params.isAddon,
        sentByName: params.principal.fullName,
        createdAtIso: now.toISOString(),
        notes: params.orderNotes,
        items: stationLines.map((l) => ({
          quantity: l.quantity,
          name: l.itemName,
          variantName: l.variantName,
          modifiers: l.modifiers.map((m) => m.name),
          notes: l.notes,
        })),
      });

      const printJob = await tx.printJob.create({
        data: {
          organizationId: params.principal.organizationId,
          branchId: params.principal.activeBranchId,
          printerConfigId: printerByStation.get(station) ?? null,
          kotId: kot.id,
          orderId: params.orderId,
          documentType: 'KOT',
          station,
          status: PrintJobStatus.QUEUED,
          escPosBase64: escPos.escPosBase64,
          previewText: escPos.previewText,
        },
      });

      createdKots.push({ id: kot.id, kotNumber: kot.kotNumber, station: kot.station });
      createdPrintJobIds.push(printJob.id);
    }

    return { createdKots, createdPrintJobIds };
  }

  async listOrders(
    principal: AuthenticatedPrincipal,
    filters: { status?: string; channel?: string; activeOnly?: boolean },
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
        const orders = await tx.order.findMany({
          where: {
            branchId: principal.activeBranchId,
            ...(filters.status ? { status: filters.status as OrderStatus } : {}),
            ...(filters.channel ? { channel: filters.channel as OrderChannel } : {}),
            ...(filters.activeOnly
              ? { status: { in: [OrderStatus.OPEN, OrderStatus.IN_KITCHEN, OrderStatus.READY, OrderStatus.SERVED] } }
              : {}),
          },
          include: {
            table: { select: { id: true, code: true } },
            createdByUser: { select: { id: true, fullName: true } },
            items: { orderBy: { createdAt: 'asc' } },
            kotTickets: { orderBy: { createdAt: 'asc' } },
          },
          orderBy: { createdAt: 'desc' },
          take: 60,
        });

        return orders.map((o) => {
          let maskedCustomerPhone: string | null = null;
          if (o.customerPhoneEncrypted) {
            try {
              const raw = decryptSecretEnvelope(
                o.customerPhoneEncrypted as unknown as SecretEnvelope,
                env.masterEncryptionKey,
              );
              maskedCustomerPhone = maskPhoneNumber(raw);
            } catch {
              maskedCustomerPhone = '••••••••';
            }
          }

          return {
            id: o.id,
            orderNumber: o.orderNumber,
            channel: o.channel,
            status: o.status,
            tableId: o.tableId,
            tableCode: o.table?.code ?? null,
            pax: o.pax,
            customerName: o.customerName,
            maskedCustomerPhone,
            deliveryAddress: o.deliveryAddress,
            notes: o.notes,
            subtotalPaise: o.subtotalPaise,
            taxPaise: o.taxPaise,
            totalPaise: o.totalPaise,
            createdBy: o.createdByUser.fullName,
            createdAt: o.createdAt.toISOString(),
            completedAt: o.completedAt?.toISOString() ?? null,
            items: o.items,
            kotTickets: o.kotTickets,
          };
        });
      },
    );
  }

  async getOrder(principal: AuthenticatedPrincipal, orderId: string) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: {
            table: { select: { id: true, code: true } },
            createdByUser: { select: { id: true, fullName: true } },
            items: { orderBy: { createdAt: 'asc' } },
            kotTickets: { orderBy: { createdAt: 'asc' } },
          },
        });
        if (!order || order.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Order not found.');
        }
        return order;
      },
    );
  }

  async createOrder(
    principal: AuthenticatedPrincipal,
    input: CreateOrderInput,
    ipAddress: string | null,
    syncOptions?: {
      clientIdempotencyKey: string;
      syncedOfflineAt: Date;
      sendKot?: boolean;
      clientQuotedTotalPaise?: number;
    },
  ) {
    const result = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const branch = await tx.branch.findUnique({ where: { id: principal.activeBranchId } });
        if (!branch) {
          throw new NotFoundException('Active branch not found.');
        }

        const lines = await this.resolveOrderLines(tx, principal.activeBranchId, input.items);
        const subtotalPaise = lines.reduce((acc, l) => acc + l.lineSubtotalPaise, 0);
        const taxPaise = lines.reduce((acc, l) => acc + l.taxPaise, 0);
        const totalPaise = subtotalPaise + taxPaise;

        let effectiveTableId: string | null = input.tableId ?? null;
        let tableCode: string | null = null;
        let resolvedPax = input.pax ?? null;
        let tableConflictNote: string | null = null;

        if (effectiveTableId) {
          const table = await tx.floorTable.findUnique({ where: { id: effectiveTableId } });
          if (!table || table.branchId !== principal.activeBranchId) {
            if (syncOptions) {
              effectiveTableId = null;
              tableConflictNote = 'Original offline table unavailable at sync time.';
            } else {
              throw new NotFoundException('Selected table not found in this branch.');
            }
          } else if (table.activeOrderId) {
            if (syncOptions) {
              effectiveTableId = null;
              tableConflictNote = `Table ${table.code} already occupied online; synced without live table lock.`;
            } else {
              throw new ConflictException(
                `Table ${table.code} already has an active order. Append add-on items to that order.`,
              );
            }
          } else {
            tableCode = table.code;
            resolvedPax = resolvedPax ?? (table.currentPax > 0 ? table.currentPax : 2);
          }
        }

        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`order:${principal.activeBranchId}`}))`;
        const orderCount = await tx.order.count({
          where: { branchId: principal.activeBranchId },
        });
        const orderNumber = `CC-${branch.code}-${String(orderCount + 1).padStart(4, '0')}`;

        const phoneEncrypted = input.customerPhone
          ? (encryptSecretEnvelope(input.customerPhone, env.masterEncryptionKey) as unknown as Prisma.InputJsonValue)
          : undefined;
        const phoneBlind = input.customerPhone
          ? blindIndexPhone(input.customerPhone, env.piiBlindIndexKey)
          : undefined;

        const now = new Date();
        const mergedNotes = [input.notes?.trim(), tableConflictNote].filter(Boolean).join(' | ') || null;
        const sendKot = syncOptions?.sendKot ?? true;

        const order = await tx.order.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            orderNumber,
            channel: input.channel as OrderChannel,
            status: sendKot ? OrderStatus.IN_KITCHEN : OrderStatus.OPEN,
            tableId: effectiveTableId,
            pax: resolvedPax,
            customerName: input.customerName ?? null,
            ...(phoneEncrypted ? { customerPhoneEncrypted: phoneEncrypted } : {}),
            ...(phoneBlind ? { customerPhoneBlindIndex: phoneBlind } : {}),
            deliveryAddress: input.deliveryAddress ?? null,
            notes: mergedNotes,
            subtotalPaise,
            taxPaise,
            totalPaise,
            createdByUserId: principal.userId,
            terminalId: principal.terminalId,
            ...(syncOptions
              ? {
                  clientIdempotencyKey: syncOptions.clientIdempotencyKey,
                  syncedOfflineAt: syncOptions.syncedOfflineAt,
                }
              : {}),
            createdAt: now,
          },
        });

        let createdKots: Array<{ id: string; kotNumber: string; station: KitchenStation }> = [];
        let createdPrintJobIds: string[] = [];

        if (sendKot) {
          const kotResult = await this.dispatchKotsWithTx(tx, {
            principal,
            branchCode: branch.code,
            branchName: branch.name,
            orderId: order.id,
            orderNumber: order.orderNumber,
            channel: order.channel,
            tableCode,
            pax: resolvedPax,
            orderNotes: order.notes,
            isAddon: false,
            lines,
          });
          createdKots = kotResult.createdKots;
          createdPrintJobIds = kotResult.createdPrintJobIds;
        } else {
          for (const l of lines) {
            await tx.orderItem.create({
              data: {
                organizationId: principal.organizationId,
                branchId: principal.activeBranchId,
                orderId: order.id,
                menuItemId: l.menuItemId,
                itemName: l.itemName,
                variantId: l.variantId,
                variantName: l.variantName,
                kitchenStation: l.kitchenStation,
                quantity: l.quantity,
                unitPricePaise: l.unitPricePaise,
                modifiersTotalPaise: l.modifiersTotalPaise,
                lineSubtotalPaise: l.lineSubtotalPaise,
                gstRateBps: l.gstRateBps,
                taxPaise: l.taxPaise,
                modifiersJson: l.modifiers as unknown as Prisma.InputJsonValue,
                notes: l.notes,
              },
            });
          }
        }

        if (effectiveTableId) {
          const table = await tx.floorTable.findUnique({ where: { id: effectiveTableId } });
          await tx.floorTable.update({
            where: { id: effectiveTableId },
            data: {
              status: sendKot ? TableStatus.KOT_SENT : TableStatus.OCCUPIED,
              activeOrderId: order.id,
              currentPax: resolvedPax ?? 2,
              seatedAt: table?.seatedAt ?? now,
            },
          });

          const openSession = await tx.tableOccupancySession.findFirst({
            where: { tableId: effectiveTableId, vacatedAt: null },
            orderBy: { seatedAt: 'desc' },
          });
          if (openSession) {
            await tx.tableOccupancySession.update({
              where: { id: openSession.id },
              data: { orderId: order.id, kotSentAt: sendKot ? openSession.kotSentAt ?? now : openSession.kotSentAt },
            });
          } else {
            await tx.tableOccupancySession.create({
              data: {
                organizationId: principal.organizationId,
                branchId: principal.activeBranchId,
                tableId: effectiveTableId,
                orderId: order.id,
                pax: resolvedPax ?? 2,
                seatedAt: now,
                kotSentAt: sendKot ? now : null,
                waiterUserId: principal.userId,
              },
            });
          }
        }

        const lowStockAlerts = await this.inventoryService.deductStockForOrderWithTx(tx, {
          principal,
          orderId: order.id,
          orderNumber: order.orderNumber,
          lines: lines.map((l) => ({
            menuItemId: l.menuItemId,
            variantId: l.variantId,
            quantity: l.quantity,
          })),
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: syncOptions ? 'OFFLINE_ORDER_SYNCED' : 'ORDER_CREATED',
          entityType: 'Order',
          entityId: order.id,
          metadata: {
            orderNumber: order.orderNumber,
            channel: order.channel,
            tableCode,
            totalPaise: order.totalPaise,
            kots: createdKots.map((k) => k.kotNumber),
            ...(syncOptions
              ? {
                  clientIdempotencyKey: syncOptions.clientIdempotencyKey,
                  clientQuotedTotalPaise: syncOptions.clientQuotedTotalPaise ?? null,
                  priceDeltaPaise:
                    syncOptions.clientQuotedTotalPaise !== undefined
                      ? order.totalPaise - syncOptions.clientQuotedTotalPaise
                      : 0,
                  tableConflictNote,
                }
              : {}),
          },
          ipAddress,
        });

        return {
          order,
          kots: createdKots,
          printJobIds: createdPrintJobIds,
          tableConflictNote,
          lowStockAlerts,
        };
      },
    );

    // Best-effort non-blocking print dispatch to local Print Bridge
    await Promise.allSettled(
      result.printJobIds.map((jobId) =>
        this.printersService.dispatchJobToBridge(principal, jobId),
      ),
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'order:created', {
      orderId: result.order.id,
      orderNumber: result.order.orderNumber,
      kots: result.kots,
    });
    if (result.kots.length > 0) {
      this.realtime.emitToBranch(principal.activeBranchId, 'kot:created', {
        orderId: result.order.id,
        kots: result.kots,
      });
    }
    if (result.order.tableId) {
      this.realtime.emitToBranch(principal.activeBranchId, 'table:updated', {
        tableId: result.order.tableId,
      });
    }
    if (result.lowStockAlerts.length > 0) {
      this.realtime.emitToBranch(principal.activeBranchId, 'stock:low', {
        alerts: result.lowStockAlerts,
      });
    }

    return {
      order: result.order,
      kots: result.kots,
      tableConflictNote: result.tableConflictNote,
    };
  }

  async addItems(
    principal: AuthenticatedPrincipal,
    orderId: string,
    input: AddOrderItemsInput,
    ipAddress: string | null,
  ) {
    const result = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: { table: { select: { id: true, code: true } }, branch: true },
        });
        if (!order || order.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Order not found.');
        }
        if (order.status === OrderStatus.COMPLETED || order.status === OrderStatus.CANCELLED) {
          throw new BadRequestException(`Cannot add items to a ${order.status} order.`);
        }

        const lines = await this.resolveOrderLines(tx, principal.activeBranchId, input.items);

        const { createdKots, createdPrintJobIds } = await this.dispatchKotsWithTx(tx, {
          principal,
          branchCode: order.branch.code,
          branchName: order.branch.name,
          orderId: order.id,
          orderNumber: order.orderNumber,
          channel: order.channel,
          tableCode: order.table?.code ?? null,
          pax: order.pax,
          orderNotes: order.notes,
          isAddon: true,
          lines,
        });

        const allActiveItems = await tx.orderItem.findMany({
          where: { orderId: order.id, isVoided: false },
        });
        const subtotalPaise = allActiveItems.reduce((acc, i) => acc + i.lineSubtotalPaise, 0);
        const taxPaise = allActiveItems.reduce((acc, i) => acc + i.taxPaise, 0);
        const totalPaise = subtotalPaise + taxPaise;

        const updatedOrder = await tx.order.update({
          where: { id: order.id },
          data: {
            status: OrderStatus.IN_KITCHEN,
            subtotalPaise,
            taxPaise,
            totalPaise,
          },
        });

        if (order.tableId) {
          await tx.floorTable.update({
            where: { id: order.tableId },
            data: { status: TableStatus.KOT_SENT },
          });
        }

        const lowStockAlerts = await this.inventoryService.deductStockForOrderWithTx(tx, {
          principal,
          orderId: order.id,
          orderNumber: order.orderNumber,
          lines: lines.map((l) => ({
            menuItemId: l.menuItemId,
            variantId: l.variantId,
            quantity: l.quantity,
          })),
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'ORDER_ADDON_KOT_SENT',
          entityType: 'Order',
          entityId: order.id,
          metadata: {
            orderNumber: order.orderNumber,
            addonKots: createdKots.map((k) => k.kotNumber),
            newTotalPaise: updatedOrder.totalPaise,
          },
          ipAddress,
        });

        return {
          order: updatedOrder,
          kots: createdKots,
          printJobIds: createdPrintJobIds,
          lowStockAlerts,
        };
      },
    );

    await Promise.allSettled(
      result.printJobIds.map((jobId) =>
        this.printersService.dispatchJobToBridge(principal, jobId),
      ),
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'kot:created', {
      orderId: result.order.id,
      kots: result.kots,
      isAddon: true,
    });
    if (result.lowStockAlerts.length > 0) {
      this.realtime.emitToBranch(principal.activeBranchId, 'stock:low', {
        alerts: result.lowStockAlerts,
      });
    }
    this.realtime.emitToBranch(principal.activeBranchId, 'order:updated', {
      orderId: result.order.id,
      totalPaise: result.order.totalPaise,
    });

    return { order: result.order, kots: result.kots };
  }

  async updateStatus(
    principal: AuthenticatedPrincipal,
    orderId: string,
    input: UpdateOrderStatusInput,
    ipAddress: string | null,
  ) {
    const updated = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const order = await tx.order.findUnique({ where: { id: orderId } });
        if (!order || order.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Order not found.');
        }

        const nextStatus = input.status as OrderStatus;
        const now = new Date();
        const saved = await tx.order.update({
          where: { id: orderId },
          data: {
            status: nextStatus,
            ...(nextStatus === OrderStatus.COMPLETED || nextStatus === OrderStatus.CANCELLED
              ? { completedAt: now }
              : {}),
          },
        });

        if (order.tableId) {
          if (nextStatus === OrderStatus.SERVED) {
            await tx.floorTable.update({
              where: { id: order.tableId },
              data: { status: TableStatus.FOOD_SERVED },
            });
            await tx.tableOccupancySession.updateMany({
              where: { orderId: order.id, foodServedAt: null },
              data: { foodServedAt: now },
            });
          } else if (
            nextStatus === OrderStatus.COMPLETED ||
            nextStatus === OrderStatus.CANCELLED
          ) {
            await releaseTableOnOrderClose(tx, order.tableId, now);
          }
        }

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'ORDER_STATUS_UPDATED',
          entityType: 'Order',
          entityId: order.id,
          metadata: { orderNumber: order.orderNumber, fromStatus: order.status, toStatus: nextStatus },
          ipAddress,
        });

        return saved;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'order:updated', {
      orderId: updated.id,
      status: updated.status,
    });
    if (updated.tableId) {
      this.realtime.emitToBranch(principal.activeBranchId, 'table:updated', {
        tableId: updated.tableId,
      });
    }
    return updated;
  }
}
