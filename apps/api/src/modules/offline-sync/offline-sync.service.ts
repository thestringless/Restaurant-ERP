import { Inject, Injectable } from '@nestjs/common';
import { InvoiceStatus, withTenantContext } from '@chick-city/database';
import {
  hasPermission,
  type OfflineSyncBatchInput,
  type Role,
} from '@chick-city/shared';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrismaService } from '../../prisma/prisma.module';
import { BillingService } from '../billing/billing.service';
import { OrdersService } from '../orders/orders.service';

export interface OfflineSyncItemResult {
  clientIdempotencyKey: string;
  status: 'SYNCED' | 'DUPLICATE_SKIPPED' | 'REJECTED';
  orderId?: string;
  orderNumber?: string;
  invoiceId?: string;
  invoiceNumber?: string;
  serverTotalPaise?: number;
  priceMismatchWarning?: {
    quotedPaise: number;
    serverTotalPaise: number;
    deltaPaise: number;
  };
  tableConflictNote?: string | null;
  paymentReconciliationWarning?: string;
  reason?: string;
}

@Injectable()
export class OfflineSyncService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(OrdersService) private readonly ordersService: OrdersService,
    @Inject(BillingService) private readonly billingService: BillingService,
  ) {}

  async syncOrders(
    principal: AuthenticatedPrincipal,
    input: OfflineSyncBatchInput,
    ipAddress: string | null,
  ) {
    const results: OfflineSyncItemResult[] = [];
    const syncedAt = new Date();

    for (const queued of input.orders) {
      if (queued.branchId !== principal.activeBranchId) {
        results.push({
          clientIdempotencyKey: queued.clientIdempotencyKey,
          status: 'REJECTED',
          reason: 'Queued order branchId does not match active authenticated branch.',
        });
        continue;
      }

      const existing = await withTenantContext(
        this.prisma,
        {
          orgId: principal.organizationId,
          branchIds: principal.assignedBranchIds,
          actorUserId: principal.userId,
          bypassBranchScope: principal.bypassBranchScope,
        },
        async (tx) =>
          tx.order.findUnique({
            where: {
              branchId_clientIdempotencyKey: {
                branchId: queued.branchId,
                clientIdempotencyKey: queued.clientIdempotencyKey,
              },
            },
            include: {
              invoices: {
                where: { status: { not: InvoiceStatus.VOIDED } },
                select: { id: true, invoiceNumber: true },
                take: 1,
              },
            },
          }),
      );

      if (existing) {
        results.push({
          clientIdempotencyKey: queued.clientIdempotencyKey,
          status: 'DUPLICATE_SKIPPED',
          orderId: existing.id,
          orderNumber: existing.orderNumber,
          invoiceId: existing.invoices[0]?.id,
          invoiceNumber: existing.invoices[0]?.invoiceNumber,
          serverTotalPaise: existing.totalPaise,
        });
        continue;
      }

      try {
        const created = await this.ordersService.createOrder(
          principal,
          {
            channel: queued.channel,
            tableId: queued.tableId,
            pax: queued.pax,
            customerName: queued.customerName,
            customerPhone: queued.customerPhone,
            deliveryAddress: queued.deliveryAddress,
            notes: queued.notes,
            items: queued.items.map((item) => ({
              menuItemId: item.menuItemId,
              variantId: item.variantId,
              modifierOptionIds: item.modifierOptionIds ?? [],
              quantity: item.quantity,
              notes: item.notes,
            })),
          },
          ipAddress,
          {
            clientIdempotencyKey: queued.clientIdempotencyKey,
            syncedOfflineAt: syncedAt,
            sendKot: queued.sendKot,
            clientQuotedTotalPaise: queued.clientQuotedTotalPaise,
          },
        );

        const priceMismatchWarning =
          queued.clientQuotedTotalPaise !== undefined &&
          created.order.totalPaise !== queued.clientQuotedTotalPaise
            ? {
                quotedPaise: queued.clientQuotedTotalPaise,
                serverTotalPaise: created.order.totalPaise,
                deltaPaise: created.order.totalPaise - queued.clientQuotedTotalPaise,
              }
            : undefined;

        let invoiceId: string | undefined;
        let invoiceNumber: string | undefined;
        let paymentReconciliationWarning: string | undefined;

        if (queued.payment && hasPermission(principal.activeRole as Role, 'invoice:create')) {
          const billed = await this.billingService.createInvoice(
            principal,
            {
              orderId: created.order.id,
              discountPaise: 0,
              customerName: queued.customerName,
              customerPhone: queued.customerPhone,
              customerGstin: undefined,
              isInterState: false,
              roundToNearestRupee: true,
              notes: 'Auto-billed during offline POS sync',
            },
            ipAddress,
          );
          invoiceId = billed.invoice.id;
          invoiceNumber = billed.invoice.invoiceNumber;

          if (queued.payment.amountPaise <= billed.invoice.payablePaise) {
            await this.billingService.recordPayments(
              principal,
              billed.invoice.id,
              {
                payments: [
                  {
                    method: queued.payment.method,
                    amountPaise: queued.payment.amountPaise,
                    referenceCode: queued.payment.referenceCode,
                    notes: queued.payment.notes ?? 'Offline POS tender',
                  },
                ],
              },
              ipAddress,
            );
          } else {
            paymentReconciliationWarning = `Offline payment (${queued.payment.amountPaise} paise) exceeds server payable (${billed.invoice.payablePaise} paise); settle manually.`;
          }
        }

        results.push({
          clientIdempotencyKey: queued.clientIdempotencyKey,
          status: 'SYNCED',
          orderId: created.order.id,
          orderNumber: created.order.orderNumber,
          invoiceId,
          invoiceNumber,
          serverTotalPaise: created.order.totalPaise,
          ...(priceMismatchWarning ? { priceMismatchWarning } : {}),
          ...(created.tableConflictNote ? { tableConflictNote: created.tableConflictNote } : {}),
          ...(paymentReconciliationWarning ? { paymentReconciliationWarning } : {}),
        });
      } catch (err) {
        results.push({
          clientIdempotencyKey: queued.clientIdempotencyKey,
          status: 'REJECTED',
          reason: err instanceof Error ? err.message : 'Unable to sync queued order.',
        });
      }
    }

    return {
      results,
      summary: {
        synced: results.filter((r) => r.status === 'SYNCED').length,
        duplicatesSkipped: results.filter((r) => r.status === 'DUPLICATE_SKIPPED').length,
        rejected: results.filter((r) => r.status === 'REJECTED').length,
        priceWarnings: results.filter((r) => Boolean(r.priceMismatchWarning)).length,
      },
    };
  }
}
