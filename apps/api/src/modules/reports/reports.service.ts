import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  AggregatorOrderStatus,
  ExpenseStatus,
  InvoiceStatus,
  OrderChannel,
  OrderStatus,
  PayrollStatus,
  Prisma,
  StockMovementType,
  WorkOrderStatus,
  withTenantContext,
} from '@chick-city/database';
import {
  IST_WEEKDAY_NAMES,
  calculateGstBreakdown,
  classifyMenuEngineeringMatrix,
  computeIngredientCostPaise,
  computeProfitAndLossSummary,
  computeRevPashPaise,
  getIstDateParts,
  hasPermission,
  resolveIstReportDateRange,
  resolvePreviousPeriodUtc,
  type ReportDateRangeQuery,
  type ResolvedReportDateRange,
  type Role,
} from '@chick-city/shared';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrismaService } from '../../prisma/prisma.module';
import { AuditService } from '../audit/audit.service';

interface InvoiceLineSnapshot {
  menuItemId?: string;
  itemName?: string;
  variantName?: string | null;
  quantity?: number;
  unitPricePaise?: number;
  lineSubtotalPaise?: number;
  gstRateBps?: number;
}

function formatHourLabel(hourIst: number): string {
  const h = ((hourIst % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

@Injectable()
export class ReportsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  private computeOrderItemUnitBomCostMap(
    menuItems: Array<{
      id: string;
      recipeBomItems: Array<{
        variantId: string | null;
        quantityBase: number;
        yieldFactorPct: number;
        ingredient: { unit: string; avgCostPerPackPaise: number };
      }>;
    }>,
  ): Map<string, number> {
    const map = new Map<string, number>();
    for (const mi of menuItems) {
      const baseBom = mi.recipeBomItems.filter((b) => !b.variantId);
      let baseCost = 0;
      for (const line of baseBom) {
        const effQty = Math.round((line.quantityBase * 100) / Math.max(1, line.yieldFactorPct));
        baseCost += computeIngredientCostPaise(
          effQty,
          line.ingredient.unit as 'GRAM' | 'ML' | 'PIECE',
          line.ingredient.avgCostPerPackPaise,
        );
      }
      map.set(`${mi.id}:base`, baseCost);

      const variantIds = Array.from(
        new Set(mi.recipeBomItems.map((b) => b.variantId).filter((v): v is string => Boolean(v))),
      );
      for (const vid of variantIds) {
        const varBom = mi.recipeBomItems.filter((b) => b.variantId === vid);
        let varCost = 0;
        for (const line of varBom) {
          const effQty = Math.round((line.quantityBase * 100) / Math.max(1, line.yieldFactorPct));
          varCost += computeIngredientCostPaise(
            effQty,
            line.ingredient.unit as 'GRAM' | 'ML' | 'PIECE',
            line.ingredient.avgCostPerPackPaise,
          );
        }
        map.set(`${mi.id}:${vid}`, varCost);
      }
    }
    return map;
  }

  private async computePnlInTx(
    tx: Prisma.TransactionClient,
    branchId: string,
    range: ResolvedReportDateRange,
  ) {
    const [
      invoices,
      creditNotes,
      cogsEntries,
      wastageRecords,
      aggregatorOrders,
      operatingExpenses,
      drawerExpenses,
      utilityBills,
      payrollRuns,
      serviceLogs,
      completedWorkOrders,
    ] = await Promise.all([
      tx.invoice.findMany({
        where: {
          branchId,
          status: { not: InvoiceStatus.VOIDED },
          issuedAt: { gte: range.startUtc, lte: range.endUtc },
        },
        select: {
          subtotalPaise: true,
          discountPaise: true,
          taxablePaise: true,
          totalTaxPaise: true,
          payablePaise: true,
        },
      }),
      tx.creditNote.findMany({
        where: {
          branchId,
          issuedAt: { gte: range.startUtc, lte: range.endUtc },
        },
        select: {
          subtotalReversalPaise: true,
          cgstReversalPaise: true,
          sgstReversalPaise: true,
          igstReversalPaise: true,
          totalAmountPaise: true,
        },
      }),
      tx.stockLedgerEntry.findMany({
        where: {
          branchId,
          movementType: {
            in: [StockMovementType.SALE_DEDUCTION, StockMovementType.KOT_VOID_REVERSAL],
          },
          createdAt: { gte: range.startUtc, lte: range.endUtc },
        },
        select: { movementType: true, totalCostPaise: true },
      }),
      tx.wastageRecord.findMany({
        where: {
          branchId,
          createdAt: { gte: range.startUtc, lte: range.endUtc },
        },
        select: { totalCostPaise: true, reason: true },
      }),
      tx.aggregatorOrder.findMany({
        where: {
          branchId,
          status: {
            notIn: [AggregatorOrderStatus.REJECTED, AggregatorOrderStatus.CANCELLED],
          },
          createdAt: { gte: range.startUtc, lte: range.endUtc },
        },
        select: {
          platform: true,
          grossAmountPaise: true,
          commissionPaise: true,
          commissionGstPaise: true,
          tdsPaise: true,
          netPayoutPaise: true,
        },
      }),
      tx.operatingExpense.findMany({
        where: {
          branchId,
          status: { in: [ExpenseStatus.APPROVED, ExpenseStatus.PAID] },
          expenseDate: { gte: range.fromDate, lte: range.toDate },
        },
        select: { category: true, totalPaise: true, amountPaise: true, taxPaise: true },
      }),
      tx.drawerExpense.findMany({
        where: {
          branchId,
          businessDate: { gte: range.fromDate, lte: range.toDate },
        },
        select: { category: true, amountPaise: true },
      }),
      tx.utilityBill.findMany({
        where: {
          branchId,
          OR: [
            { billingMonth: { in: range.months } },
            { dueDate: { gte: range.fromDate, lte: range.toDate } },
          ],
        },
        select: { utilityType: true, amountPaise: true, billingMonth: true, isSpikeAlert: true },
      }),
      tx.payrollRun.findMany({
        where: {
          branchId,
          status: { in: [PayrollStatus.FINALIZED, PayrollStatus.PAID] },
          payMonth: { in: range.months },
        },
        select: { payMonth: true, totalGrossPaise: true, totalNetPaise: true, status: true },
      }),
      tx.equipmentServiceLog.findMany({
        where: {
          branchId,
          servicedDate: { gte: range.fromDate, lte: range.toDate },
        },
        select: { costPaise: true, serviceType: true },
      }),
      tx.workOrder.findMany({
        where: {
          branchId,
          status: WorkOrderStatus.COMPLETED,
          completedAt: { gte: range.startUtc, lte: range.endUtc },
        },
        select: { totalCostPaise: true },
      }),
    ]);

    const grossInvoicedExTaxPaise = invoices.reduce((s, i) => s + i.subtotalPaise, 0);
    const discountsPaise = invoices.reduce((s, i) => s + i.discountPaise, 0);
    const creditNotesExTaxPaise = creditNotes.reduce((s, c) => s + c.subtotalReversalPaise, 0);

    let netBomLedger = 0;
    for (const entry of cogsEntries) {
      if (entry.movementType === StockMovementType.SALE_DEDUCTION) {
        netBomLedger += Math.abs(entry.totalCostPaise);
      } else if (entry.movementType === StockMovementType.KOT_VOID_REVERSAL) {
        netBomLedger -= Math.abs(entry.totalCostPaise);
      }
    }
    const bomAndLedgerCogsPaise = Math.max(0, netBomLedger);
    const wastageCostPaise = wastageRecords.reduce((s, w) => s + w.totalCostPaise, 0);

    const aggregatorCommissionPaise = aggregatorOrders.reduce(
      (s, a) => s + a.commissionPaise,
      0,
    );
    const aggregatorCommissionGstPaise = aggregatorOrders.reduce(
      (s, a) => s + a.commissionGstPaise,
      0,
    );

    const operatingExpensesPaise = operatingExpenses.reduce((s, e) => s + e.totalPaise, 0);
    const drawerExpensesPaise = drawerExpenses.reduce((s, d) => s + d.amountPaise, 0);
    const utilitiesPaise = utilityBills.reduce((s, u) => s + u.amountPaise, 0);
    const payrollPaise = payrollRuns.reduce((s, p) => s + p.totalGrossPaise, 0);
    const equipmentMaintenancePaise =
      serviceLogs.reduce((s, l) => s + l.costPaise, 0) +
      completedWorkOrders.reduce((s, w) => s + w.totalCostPaise, 0);

    const summary = computeProfitAndLossSummary({
      grossInvoicedExTaxPaise,
      discountsPaise,
      creditNotesExTaxPaise,
      bomAndLedgerCogsPaise,
      wastageCostPaise,
      aggregatorCommissionPaise,
      aggregatorCommissionGstPaise,
      operatingExpensesPaise,
      drawerExpensesPaise,
      utilitiesPaise,
      payrollPaise,
      equipmentMaintenancePaise,
    });

    const expenseByCat = new Map<string, { category: string; count: number; totalPaise: number }>();
    for (const e of operatingExpenses) {
      const cur = expenseByCat.get(e.category) ?? {
        category: e.category,
        count: 0,
        totalPaise: 0,
      };
      cur.count += 1;
      cur.totalPaise += e.totalPaise;
      expenseByCat.set(e.category, cur);
    }
    for (const d of drawerExpenses) {
      const key = `DRAWER:${d.category}`;
      const cur = expenseByCat.get(key) ?? { category: key, count: 0, totalPaise: 0 };
      cur.count += 1;
      cur.totalPaise += d.amountPaise;
      expenseByCat.set(key, cur);
    }

    const utilityByType = new Map<
      string,
      { utilityType: string; count: number; totalPaise: number; spikeAlerts: number }
    >();
    for (const u of utilityBills) {
      const cur = utilityByType.get(u.utilityType) ?? {
        utilityType: u.utilityType,
        count: 0,
        totalPaise: 0,
        spikeAlerts: 0,
      };
      cur.count += 1;
      cur.totalPaise += u.amountPaise;
      if (u.isSpikeAlert) cur.spikeAlerts += 1;
      utilityByType.set(u.utilityType, cur);
    }

    const aggregatorByPlatform = new Map<
      string,
      {
        platform: string;
        orders: number;
        grossAmountPaise: number;
        commissionPaise: number;
        commissionGstPaise: number;
        netPayoutPaise: number;
      }
    >();
    for (const a of aggregatorOrders) {
      const cur = aggregatorByPlatform.get(a.platform) ?? {
        platform: a.platform,
        orders: 0,
        grossAmountPaise: 0,
        commissionPaise: 0,
        commissionGstPaise: 0,
        netPayoutPaise: 0,
      };
      cur.orders += 1;
      cur.grossAmountPaise += a.grossAmountPaise;
      cur.commissionPaise += a.commissionPaise;
      cur.commissionGstPaise += a.commissionGstPaise;
      cur.netPayoutPaise += a.netPayoutPaise;
      aggregatorByPlatform.set(a.platform, cur);
    }

    return {
      summary,
      breakdowns: {
        expensesByCategory: Array.from(expenseByCat.values()).sort(
          (a, b) => b.totalPaise - a.totalPaise,
        ),
        utilitiesByType: Array.from(utilityByType.values()).sort(
          (a, b) => b.totalPaise - a.totalPaise,
        ),
        aggregatorByPlatform: Array.from(aggregatorByPlatform.values()),
        payrollRuns,
        maintenanceServiceCount: serviceLogs.length,
        maintenanceWorkOrderCount: completedWorkOrders.length,
        taxCollectedPaise: invoices.reduce((s, i) => s + i.totalTaxPaise, 0),
        taxReversedPaise: creditNotes.reduce(
          (s, c) => s + c.cgstReversalPaise + c.sgstReversalPaise + c.igstReversalPaise,
          0,
        ),
      },
    };
  }

  async getExecutiveSummary(principal: AuthenticatedPrincipal, query: ReportDateRangeQuery) {
    const range = resolveIstReportDateRange({
      preset: query.preset,
      from: query.from,
      to: query.to,
    });
    const prevRange = resolvePreviousPeriodUtc(range);
    const canViewPnl = hasPermission(principal.activeRole as Role, 'report:pnl:read');

    return withTenantContext(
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

        const [
          periodInvoices,
          periodCreditNotes,
          prevInvoices,
          prevCreditNotes,
          periodOrders,
          recentOrders,
          allActiveIngredients,
          utilitySpikeCount,
          pendingExpensesCount,
          openWorkOrdersCount,
          pendingOnlineOrdersCount,
          unapprovedClosingsCount,
          pnlData,
        ] = await Promise.all([
          tx.invoice.findMany({
            where: {
              branchId: branch.id,
              status: { not: InvoiceStatus.VOIDED },
              issuedAt: { gte: range.startUtc, lte: range.endUtc },
            },
            select: {
              taxablePaise: true,
              payablePaise: true,
              totalTaxPaise: true,
              issuedAt: true,
            },
          }),
          tx.creditNote.findMany({
            where: {
              branchId: branch.id,
              issuedAt: { gte: range.startUtc, lte: range.endUtc },
            },
            select: { subtotalReversalPaise: true, totalAmountPaise: true },
          }),
          tx.invoice.findMany({
            where: {
              branchId: branch.id,
              status: { not: InvoiceStatus.VOIDED },
              issuedAt: { gte: prevRange.prevStartUtc, lte: prevRange.prevEndUtc },
            },
            select: { taxablePaise: true },
          }),
          tx.creditNote.findMany({
            where: {
              branchId: branch.id,
              issuedAt: { gte: prevRange.prevStartUtc, lte: prevRange.prevEndUtc },
            },
            select: { subtotalReversalPaise: true },
          }),
          tx.order.findMany({
            where: {
              branchId: branch.id,
              status: { not: OrderStatus.CANCELLED },
              createdAt: { gte: range.startUtc, lte: range.endUtc },
            },
            select: {
              id: true,
              channel: true,
              subtotalPaise: true,
              totalPaise: true,
              createdAt: true,
            },
          }),
          tx.order.findMany({
            where: { branchId: branch.id },
            include: { table: { select: { code: true } } },
            orderBy: { createdAt: 'desc' },
            take: 8,
          }),
          tx.ingredient.findMany({
            where: { branchId: branch.id, isActive: true },
            select: { currentStockBase: true, parLevelBase: true },
          }),
          tx.utilityBill.count({
            where: { branchId: branch.id, isSpikeAlert: true },
          }),
          tx.operatingExpense.count({
            where: { branchId: branch.id, status: ExpenseStatus.PENDING_APPROVAL },
          }),
          tx.workOrder.count({
            where: {
              branchId: branch.id,
              status: {
                in: [
                  WorkOrderStatus.OPEN,
                  WorkOrderStatus.ASSIGNED,
                  WorkOrderStatus.IN_PROGRESS,
                  WorkOrderStatus.AWAITING_PARTS,
                ],
              },
            },
          }),
          tx.aggregatorOrder.count({
            where: { branchId: branch.id, status: AggregatorOrderStatus.NEW },
          }),
          tx.dailyClosing.count({
            where: { branchId: branch.id, status: { in: ['DRAFT', 'SUBMITTED'] } },
          }),
          canViewPnl ? this.computePnlInTx(tx, branch.id, range) : Promise.resolve(null),
        ]);

        const lowStockCount = allActiveIngredients.filter(
          (i) => i.currentStockBase <= i.parLevelBase,
        ).length;

        const netSalesPaise =
          periodInvoices.reduce((s, i) => s + i.taxablePaise, 0) -
          periodCreditNotes.reduce((s, c) => s + c.subtotalReversalPaise, 0);
        const grossInclTaxPaise =
          periodInvoices.reduce((s, i) => s + i.payablePaise, 0) -
          periodCreditNotes.reduce((s, c) => s + c.totalAmountPaise, 0);
        const prevNetSalesPaise =
          prevInvoices.reduce((s, i) => s + i.taxablePaise, 0) -
          prevCreditNotes.reduce((s, c) => s + c.subtotalReversalPaise, 0);

        const salesDeltaPctBps =
          prevNetSalesPaise > 0
            ? Math.round(((netSalesPaise - prevNetSalesPaise) * 10_000) / prevNetSalesPaise)
            : netSalesPaise > 0
              ? 10_000
              : 0;

        const totalOrders = periodOrders.length;
        const avgBillValuePaise = totalOrders > 0 ? Math.round(netSalesPaise / totalOrders) : 0;

        const hourlyBuckets = Array.from({ length: 24 }, (_, hourIst) => ({
          hourIst,
          label: formatHourLabel(hourIst),
          revenuePaise: 0,
          orderCount: 0,
        }));
        for (const o of periodOrders) {
          const { hourIst } = getIstDateParts(o.createdAt);
          const bucket = hourlyBuckets[hourIst];
          if (bucket) {
            bucket.revenuePaise += o.subtotalPaise;
            bucket.orderCount += 1;
          }
        }

        const settings = (branch.settingsJson ?? {}) as Record<string, unknown>;
        const configuredDailyTarget =
          typeof settings.dailySalesTargetPaise === 'number' &&
          Number.isSafeInteger(settings.dailySalesTargetPaise) &&
          settings.dailySalesTargetPaise > 0
            ? settings.dailySalesTargetPaise
            : 4_500_000; // ₹45,000 default branch daily goal
        const periodTargetPaise = configuredDailyTarget * range.dayCount;
        const targetAchievedBps =
          periodTargetPaise > 0 ? Math.round((netSalesPaise * 10_000) / periodTargetPaise) : 0;

        const channelCounts = new Map<OrderChannel, { orderCount: number; revenuePaise: number }>();
        for (const o of periodOrders) {
          const cur = channelCounts.get(o.channel) ?? { orderCount: 0, revenuePaise: 0 };
          cur.orderCount += 1;
          cur.revenuePaise += o.totalPaise;
          channelCounts.set(o.channel, cur);
        }

        const channelMix = Array.from(channelCounts.entries())
          .map(([channel, stats]) => ({
            channel,
            orderCount: stats.orderCount,
            revenuePaise: stats.revenuePaise,
            shareBps: totalOrders > 0 ? Math.round((stats.orderCount * 10_000) / totalOrders) : 0,
          }))
          .sort((a, b) => b.orderCount - a.orderCount);

        return {
          range: {
            preset: range.preset,
            fromDate: range.fromDate,
            toDate: range.toDate,
            dayCount: range.dayCount,
          },
          branch: { id: branch.id, code: branch.code, name: branch.name },
          kpis: {
            netSalesPaise,
            grossInclTaxPaise,
            prevNetSalesPaise,
            salesDeltaPctBps,
            totalOrders,
            avgBillValuePaise,
            periodTargetPaise,
            targetAchievedBps,
            operatingProfitPaise: pnlData ? pnlData.summary.operatingProfitPaise : null,
          },
          hourlySales: hourlyBuckets,
          channelMix,
          recentOrders: recentOrders.map((o) => ({
            id: o.id,
            orderNumber: o.orderNumber,
            channel: o.channel,
            status: o.status,
            tableCode: o.table?.code ?? null,
            customerName: o.customerName,
            totalPaise: o.totalPaise,
            createdAt: o.createdAt,
          })),
          pnlSnapshot: pnlData ? pnlData.summary : null,
          attentionItems: {
            lowStockCount,
            utilitySpikeCount,
            pendingExpensesCount,
            openWorkOrdersCount,
            pendingOnlineOrdersCount,
            unapprovedClosingsCount,
          },
        };
      },
    );
  }

  async getSalesAnalytics(principal: AuthenticatedPrincipal, query: ReportDateRangeQuery) {
    const range = resolveIstReportDateRange({
      preset: query.preset,
      from: query.from,
      to: query.to,
    });

    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const [orders, invoices, creditNotes, menuItems] = await Promise.all([
          tx.order.findMany({
            where: {
              branchId: principal.activeBranchId,
              status: { not: OrderStatus.CANCELLED },
              createdAt: { gte: range.startUtc, lte: range.endUtc },
            },
            include: {
              items: {
                where: { isVoided: false },
                include: {
                  menuItem: {
                    include: { category: { select: { name: true } } },
                  },
                },
              },
            },
            orderBy: { createdAt: 'asc' },
          }),
          tx.invoice.findMany({
            where: {
              branchId: principal.activeBranchId,
              status: { not: InvoiceStatus.VOIDED },
              issuedAt: { gte: range.startUtc, lte: range.endUtc },
            },
            select: {
              subtotalPaise: true,
              discountPaise: true,
              taxablePaise: true,
              totalTaxPaise: true,
              payablePaise: true,
            },
          }),
          tx.creditNote.findMany({
            where: {
              branchId: principal.activeBranchId,
              issuedAt: { gte: range.startUtc, lte: range.endUtc },
            },
            select: { subtotalReversalPaise: true, totalAmountPaise: true },
          }),
          tx.menuItem.findMany({
            where: { branchId: principal.activeBranchId },
            include: {
              recipeBomItems: {
                include: { ingredient: { select: { unit: true, avgCostPerPackPaise: true } } },
              },
            },
          }),
        ]);

        const unitCostMap = this.computeOrderItemUnitBomCostMap(menuItems);

        const itemAgg = new Map<
          string,
          {
            menuItemId: string;
            sku: string;
            itemName: string;
            categoryName: string;
            kitchenStation: string;
            quantitySold: number;
            revenuePaise: number;
            estimatedCogsPaise: number;
          }
        >();
        const categoryAgg = new Map<
          string,
          { categoryName: string; quantitySold: number; revenuePaise: number }
        >();
        const channelAgg = new Map<
          OrderChannel,
          { channel: OrderChannel; orderCount: number; revenuePaise: number }
        >();

        const hourlyPattern = Array.from({ length: 24 }, (_, hourIst) => ({
          hourIst,
          label: formatHourLabel(hourIst),
          orderCount: 0,
          revenuePaise: 0,
        }));

        const weekdayPattern = IST_WEEKDAY_NAMES.map((dayName, dayIndex) => ({
          dayIndex,
          dayName,
          orderCount: 0,
          revenuePaise: 0,
        }));

        const heatmap: Array<{
          dayIndex: number;
          dayName: string;
          hourIst: number;
          orderCount: number;
          revenuePaise: number;
        }> = [];
        for (let d = 0; d < 7; d++) {
          for (let h = 0; h < 24; h++) {
            heatmap.push({
              dayIndex: d,
              dayName: IST_WEEKDAY_NAMES[d]!,
              hourIst: h,
              orderCount: 0,
              revenuePaise: 0,
            });
          }
        }

        const dailyMap = new Map<
          string,
          { date: string; orderCount: number; revenuePaise: number }
        >();
        for (const d of range.dates) {
          dailyMap.set(d, { date: d, orderCount: 0, revenuePaise: 0 });
        }

        let totalItemsSold = 0;
        let totalItemRevenuePaise = 0;

        for (const order of orders) {
          const { businessDate, hourIst, dayIndex } = getIstDateParts(order.createdAt);

          const chCur = channelAgg.get(order.channel) ?? {
            channel: order.channel,
            orderCount: 0,
            revenuePaise: 0,
          };
          chCur.orderCount += 1;
          chCur.revenuePaise += order.subtotalPaise;
          channelAgg.set(order.channel, chCur);

          const hSlot = hourlyPattern[hourIst];
          if (hSlot) {
            hSlot.orderCount += 1;
            hSlot.revenuePaise += order.subtotalPaise;
          }

          const dSlot = weekdayPattern[dayIndex];
          if (dSlot) {
            dSlot.orderCount += 1;
            dSlot.revenuePaise += order.subtotalPaise;
          }

          const heatCell = heatmap[dayIndex * 24 + hourIst];
          if (heatCell) {
            heatCell.orderCount += 1;
            heatCell.revenuePaise += order.subtotalPaise;
          }

          const dayTrend = dailyMap.get(businessDate);
          if (dayTrend) {
            dayTrend.orderCount += 1;
            dayTrend.revenuePaise += order.subtotalPaise;
          }

          for (const line of order.items) {
            totalItemsSold += line.quantity;
            totalItemRevenuePaise += line.lineSubtotalPaise;

            const unitBomCost =
              (line.variantId ? unitCostMap.get(`${line.menuItemId}:${line.variantId}`) : undefined) ??
              unitCostMap.get(`${line.menuItemId}:base`) ??
              0;
            const estCogs =
              unitBomCost > 0
                ? unitBomCost * line.quantity
                : Math.round(line.lineSubtotalPaise * 0.35);

            const catName = line.menuItem.category.name;
            const curItem = itemAgg.get(line.menuItemId) ?? {
              menuItemId: line.menuItemId,
              sku: line.menuItem.sku,
              itemName: line.menuItem.name,
              categoryName: catName,
              kitchenStation: line.kitchenStation,
              quantitySold: 0,
              revenuePaise: 0,
              estimatedCogsPaise: 0,
            };
            curItem.quantitySold += line.quantity;
            curItem.revenuePaise += line.lineSubtotalPaise;
            curItem.estimatedCogsPaise += estCogs;
            itemAgg.set(line.menuItemId, curItem);

            const curCat = categoryAgg.get(catName) ?? {
              categoryName: catName,
              quantitySold: 0,
              revenuePaise: 0,
            };
            curCat.quantitySold += line.quantity;
            curCat.revenuePaise += line.lineSubtotalPaise;
            categoryAgg.set(catName, curCat);
          }
        }

        const topItems = classifyMenuEngineeringMatrix(Array.from(itemAgg.values())).sort(
          (a, b) => b.revenuePaise - a.revenuePaise || b.quantitySold - a.quantitySold,
        );

        const invoicedGrossPaise = invoices.reduce((s, i) => s + i.subtotalPaise, 0);
        const discountPaise = invoices.reduce((s, i) => s + i.discountPaise, 0);
        const refundsPaise = creditNotes.reduce((s, c) => s + c.subtotalReversalPaise, 0);
        const netSalesPaise =
          invoices.length > 0
            ? invoices.reduce((s, i) => s + i.taxablePaise, 0) - refundsPaise
            : totalItemRevenuePaise;
        const taxCollectedPaise = invoices.reduce((s, i) => s + i.totalTaxPaise, 0);

        const peakHour = [...hourlyPattern].sort((a, b) => b.revenuePaise - a.revenuePaise)[0];
        const peakDay = [...weekdayPattern].sort((a, b) => b.revenuePaise - a.revenuePaise)[0];

        return {
          range: {
            preset: range.preset,
            fromDate: range.fromDate,
            toDate: range.toDate,
            dayCount: range.dayCount,
          },
          kpis: {
            grossSalesPaise: invoicedGrossPaise > 0 ? invoicedGrossPaise : totalItemRevenuePaise,
            discountPaise,
            refundsPaise,
            netSalesPaise,
            taxCollectedPaise,
            totalOrders: orders.length,
            totalItemsSold,
            avgOrderValuePaise: orders.length > 0 ? Math.round(netSalesPaise / orders.length) : 0,
            peakHourLabel:
              peakHour && peakHour.orderCount > 0 ? `${peakHour.label} (${peakHour.orderCount} ord)` : '—',
            peakDayLabel:
              peakDay && peakDay.orderCount > 0 ? `${peakDay.dayName} (${peakDay.orderCount} ord)` : '—',
          },
          topItems,
          categoryMix: Array.from(categoryAgg.values()).sort(
            (a, b) => b.revenuePaise - a.revenuePaise,
          ),
          channelMix: Array.from(channelAgg.values())
            .map((c) => ({
              ...c,
              shareBps:
                orders.length > 0 ? Math.round((c.orderCount * 10_000) / orders.length) : 0,
            }))
            .sort((a, b) => b.revenuePaise - a.revenuePaise),
          hourlyPattern,
          weekdayPattern,
          heatmap,
          dailyTrend: Array.from(dailyMap.values()),
        };
      },
    );
  }

  async getTableOccupancyReport(principal: AuthenticatedPrincipal, query: ReportDateRangeQuery) {
    const range = resolveIstReportDateRange({
      preset: query.preset,
      from: query.from,
      to: query.to,
    });
    const operatingHoursPerDay = query.operatingHoursPerDay;

    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const [tables, sessions] = await Promise.all([
          tx.floorTable.findMany({
            where: { branchId: principal.activeBranchId, isActive: true },
            include: { section: { select: { id: true, name: true, sortOrder: true } } },
            orderBy: [{ section: { sortOrder: 'asc' } }, { code: 'asc' }],
          }),
          tx.tableOccupancySession.findMany({
            where: {
              branchId: principal.activeBranchId,
              seatedAt: { gte: range.startUtc, lte: range.endUtc },
            },
            include: {
              table: { include: { section: { select: { id: true, name: true } } } },
              order: {
                select: {
                  subtotalPaise: true,
                  invoices: {
                    where: { status: { not: InvoiceStatus.VOIDED } },
                    select: { taxablePaise: true },
                    take: 1,
                  },
                },
              },
            },
            orderBy: { seatedAt: 'desc' },
          }),
        ]);

        const nowMs = Date.now();
        const totalSeats = tables.reduce((s, t) => s + t.capacity, 0);

        const hourlyOccupancy = Array.from({ length: 24 }, (_, hourIst) => ({
          hourIst,
          label: formatHourLabel(hourIst),
          sessionsCount: 0,
          coversCount: 0,
        }));

        const sectionStats = new Map<
          string,
          {
            sectionId: string;
            sectionName: string;
            tableCount: number;
            seats: number;
            sessionsCount: number;
            covers: number;
            revenuePaise: number;
            totalDwellMinutes: number;
          }
        >();

        const tableStats = new Map<
          string,
          {
            tableId: string;
            code: string;
            sectionName: string;
            capacity: number;
            currentStatus: string;
            sessionsCount: number;
            covers: number;
            revenuePaise: number;
            totalDwellMinutes: number;
          }
        >();

        for (const t of tables) {
          const sec = sectionStats.get(t.sectionId) ?? {
            sectionId: t.sectionId,
            sectionName: t.section.name,
            tableCount: 0,
            seats: 0,
            sessionsCount: 0,
            covers: 0,
            revenuePaise: 0,
            totalDwellMinutes: 0,
          };
          sec.tableCount += 1;
          sec.seats += t.capacity;
          sectionStats.set(t.sectionId, sec);

          tableStats.set(t.id, {
            tableId: t.id,
            code: t.code,
            sectionName: t.section.name,
            capacity: t.capacity,
            currentStatus: t.status,
            sessionsCount: 0,
            covers: 0,
            revenuePaise: 0,
            totalDwellMinutes: 0,
          });
        }

        let totalCovers = 0;
        let dineInRevenuePaise = 0;
        let totalDwellMinutes = 0;
        let seatToKotSum = 0;
        let seatToKotCount = 0;
        let kotToServeSum = 0;
        let kotToServeCount = 0;
        let serveToBillSum = 0;
        let serveToBillCount = 0;

        for (const s of sessions) {
          const dwell =
            s.dwellMinutes ??
            Math.max(1, Math.round((nowMs - s.seatedAt.getTime()) / 60_000));
          const rev =
            s.order?.invoices[0]?.taxablePaise ?? s.order?.subtotalPaise ?? 0;

          totalCovers += s.pax;
          dineInRevenuePaise += rev;
          totalDwellMinutes += dwell;

          if (s.kotSentAt) {
            seatToKotSum += Math.max(
              0,
              Math.round((s.kotSentAt.getTime() - s.seatedAt.getTime()) / 60_000),
            );
            seatToKotCount += 1;
          }
          if (s.kotSentAt && s.foodServedAt) {
            kotToServeSum += Math.max(
              0,
              Math.round((s.foodServedAt.getTime() - s.kotSentAt.getTime()) / 60_000),
            );
            kotToServeCount += 1;
          }
          if (s.foodServedAt && s.billPrintedAt) {
            serveToBillSum += Math.max(
              0,
              Math.round((s.billPrintedAt.getTime() - s.foodServedAt.getTime()) / 60_000),
            );
            serveToBillCount += 1;
          }

          const { hourIst } = getIstDateParts(s.seatedAt);
          const hBucket = hourlyOccupancy[hourIst];
          if (hBucket) {
            hBucket.sessionsCount += 1;
            hBucket.coversCount += s.pax;
          }

          const secEntry = sectionStats.get(s.table.sectionId);
          if (secEntry) {
            secEntry.sessionsCount += 1;
            secEntry.covers += s.pax;
            secEntry.revenuePaise += rev;
            secEntry.totalDwellMinutes += dwell;
          }

          const tblEntry = tableStats.get(s.tableId);
          if (tblEntry) {
            tblEntry.sessionsCount += 1;
            tblEntry.covers += s.pax;
            tblEntry.revenuePaise += rev;
            tblEntry.totalDwellMinutes += dwell;
          }
        }

        const revPash = computeRevPashPaise({
          dineInRevenuePaise,
          totalSeats,
          operatingHoursPerDay,
          dayCount: range.dayCount,
        });

        const avgDwellMinutes =
          sessions.length > 0 ? Math.round(totalDwellMinutes / sessions.length) : 0;
        const tableTurnoverBps =
          tables.length > 0 ? Math.round((sessions.length * 100) / tables.length) : 0;

        const bySection = Array.from(sectionStats.values()).map((sec) => {
          const secRev = computeRevPashPaise({
            dineInRevenuePaise: sec.revenuePaise,
            totalSeats: sec.seats,
            operatingHoursPerDay,
            dayCount: range.dayCount,
          });
          return {
            ...sec,
            avgDwellMinutes:
              sec.sessionsCount > 0 ? Math.round(sec.totalDwellMinutes / sec.sessionsCount) : 0,
            revPashPaise: secRev.revPashPaise,
          };
        });

        const byTable = Array.from(tableStats.values())
          .map((t) => {
            const tblRev = computeRevPashPaise({
              dineInRevenuePaise: t.revenuePaise,
              totalSeats: t.capacity,
              operatingHoursPerDay,
              dayCount: range.dayCount,
            });
            const availMinutes = t.capacity > 0 ? operatingHoursPerDay * 60 * range.dayCount : 0;
            const occupancyPctBps =
              availMinutes > 0
                ? Math.min(10_000, Math.round((t.totalDwellMinutes * 10_000) / availMinutes))
                : 0;
            return {
              ...t,
              avgDwellMinutes:
                t.sessionsCount > 0 ? Math.round(t.totalDwellMinutes / t.sessionsCount) : 0,
              revPashPaise: tblRev.revPashPaise,
              occupancyPctBps,
            };
          })
          .sort((a, b) => b.revenuePaise - a.revenuePaise);

        return {
          range: {
            preset: range.preset,
            fromDate: range.fromDate,
            toDate: range.toDate,
            dayCount: range.dayCount,
            operatingHoursPerDay,
          },
          kpis: {
            totalTables: tables.length,
            totalSeats,
            totalSessions: sessions.length,
            totalCovers,
            dineInRevenuePaise,
            availableSeatHours: revPash.availableSeatHours,
            revPashPaise: revPash.revPashPaise,
            avgDwellMinutes,
            tableTurnoverBps,
            seatToKotMinutes: seatToKotCount > 0 ? Math.round(seatToKotSum / seatToKotCount) : 0,
            kotToServeMinutes: kotToServeCount > 0 ? Math.round(kotToServeSum / kotToServeCount) : 0,
            serveToBillMinutes:
              serveToBillCount > 0 ? Math.round(serveToBillSum / serveToBillCount) : 0,
          },
          bySection,
          byTable,
          hourlyOccupancy,
        };
      },
    );
  }

  async getProfitAndLossReport(principal: AuthenticatedPrincipal, query: ReportDateRangeQuery) {
    const range = resolveIstReportDateRange({
      preset: query.preset,
      from: query.from,
      to: query.to,
    });

    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const pnl = await this.computePnlInTx(tx, principal.activeBranchId, range);
        return {
          range: {
            preset: range.preset,
            fromDate: range.fromDate,
            toDate: range.toDate,
            dayCount: range.dayCount,
            months: range.months,
          },
          ...pnl,
        };
      },
    );
  }

  async getGstReport(
    principal: AuthenticatedPrincipal,
    query: ReportDateRangeQuery,
    ipAddress: string | null,
  ) {
    const range = resolveIstReportDateRange({
      preset: query.preset,
      from: query.from,
      to: query.to,
    });

    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const [branch, invoices, creditNotes, menuItems, grns, approvedExpenses] =
          await Promise.all([
            tx.branch.findUnique({
              where: { id: principal.activeBranchId },
              include: { organization: { select: { name: true, gstLegalName: true } } },
            }),
            tx.invoice.findMany({
              where: {
                branchId: principal.activeBranchId,
                status: { not: InvoiceStatus.VOIDED },
                issuedAt: { gte: range.startUtc, lte: range.endUtc },
              },
              include: {
                order: { select: { channel: true, orderNumber: true } },
              },
              orderBy: [{ issuedAt: 'asc' }, { invoiceNumber: 'asc' }],
            }),
            tx.creditNote.findMany({
              where: {
                branchId: principal.activeBranchId,
                issuedAt: { gte: range.startUtc, lte: range.endUtc },
              },
              include: {
                invoice: { select: { invoiceNumber: true, customerGstin: true, isInterState: true } },
              },
              orderBy: { issuedAt: 'asc' },
            }),
            tx.menuItem.findMany({
              where: { branchId: principal.activeBranchId },
              select: { id: true, hsnCode: true },
            }),
            tx.goodsReceiptNote.findMany({
              where: {
                branchId: principal.activeBranchId,
                receivedAt: { gte: range.startUtc, lte: range.endUtc },
              },
              include: {
                supplier: { select: { name: true, gstin: true, stateCode: true } },
                purchaseOrder: { select: { poNumber: true, isInterState: true } },
                items: {
                  include: {
                    purchaseOrderItem: {
                      select: {
                        gstRateBps: true,
                        ingredient: { select: { unit: true } },
                      },
                    },
                  },
                },
              },
              orderBy: { receivedAt: 'asc' },
            }),
            tx.operatingExpense.findMany({
              where: {
                branchId: principal.activeBranchId,
                status: { in: [ExpenseStatus.APPROVED, ExpenseStatus.PAID] },
                taxPaise: { gt: 0 },
                expenseDate: { gte: range.fromDate, lte: range.toDate },
              },
              orderBy: { expenseDate: 'asc' },
            }),
          ]);

        if (!branch) {
          throw new NotFoundException('Active branch not found.');
        }

        const hsnByMenuItemId = new Map(
          menuItems.map((m) => [m.id, m.hsnCode?.trim() || '996331']),
        );

        const formatOutwardRow = (inv: (typeof invoices)[number]) => ({
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          issuedAt: inv.issuedAt,
          orderNumber: inv.order.orderNumber,
          channel: inv.order.channel,
          customerName: inv.customerName,
          customerGstin: inv.customerGstin,
          placeOfSupplyStateCode: inv.customerGstin
            ? inv.customerGstin.slice(0, 2)
            : branch.stateCode,
          isInterState: inv.isInterState,
          status: inv.status,
          taxablePaise: inv.taxablePaise,
          cgstPaise: inv.cgstPaise,
          sgstPaise: inv.sgstPaise,
          igstPaise: inv.igstPaise,
          totalTaxPaise: inv.totalTaxPaise,
          payablePaise: inv.payablePaise,
        });

        const b2bInvoices = invoices.filter((i) => Boolean(i.customerGstin)).map(formatOutwardRow);
        const b2cInvoices = invoices.filter((i) => !i.customerGstin).map(formatOutwardRow);

        // HSN / SAC Summary across outward invoices
        const hsnMap = new Map<
          string,
          {
            hsnCode: string;
            description: string;
            gstRateBps: number;
            totalQuantity: number;
            taxablePaise: number;
            cgstPaise: number;
            sgstPaise: number;
            igstPaise: number;
            totalTaxPaise: number;
          }
        >();

        for (const inv of invoices) {
          const lines = Array.isArray(inv.lineItemsSnapshotJson)
            ? (inv.lineItemsSnapshotJson as unknown as InvoiceLineSnapshot[])
            : [];
          const rawTotal = lines.reduce((s, l) => s + (l.lineSubtotalPaise ?? 0), 0);

          for (const line of lines) {
            const hsnCode =
              (line.menuItemId ? hsnByMenuItemId.get(line.menuItemId) : undefined) ?? '996331';
            const rateBps = line.gstRateBps ?? 500;
            const rawLineSub = line.lineSubtotalPaise ?? 0;
            const lineTaxable =
              inv.discountPaise > 0 && rawTotal > 0
                ? Math.round((inv.taxablePaise * rawLineSub) / rawTotal)
                : rawLineSub;
            const gst = calculateGstBreakdown({
              taxablePaise: lineTaxable,
              gstRateBps: rateBps,
              isInterState: inv.isInterState,
              roundToNearestRupee: false,
            });

            const key = `${hsnCode}:${rateBps}`;
            const cur = hsnMap.get(key) ?? {
              hsnCode,
              description:
                hsnCode === '996331'
                  ? 'Restaurant Food & Beverage Service'
                  : `HSN ${hsnCode}`,
              gstRateBps: rateBps,
              totalQuantity: 0,
              taxablePaise: 0,
              cgstPaise: 0,
              sgstPaise: 0,
              igstPaise: 0,
              totalTaxPaise: 0,
            };
            cur.totalQuantity += line.quantity ?? 0;
            cur.taxablePaise += lineTaxable;
            cur.cgstPaise += gst.cgstPaise;
            cur.sgstPaise += gst.sgstPaise;
            cur.igstPaise += gst.igstPaise;
            cur.totalTaxPaise += gst.totalTaxPaise;
            hsnMap.set(key, cur);
          }
        }

        const creditNotesRegister = creditNotes.map((cn) => ({
          id: cn.id,
          creditNoteNumber: cn.creditNoteNumber,
          originalInvoiceNumber: cn.invoice.invoiceNumber,
          customerGstin: cn.invoice.customerGstin,
          type: cn.type,
          reason: cn.reason,
          issuedAt: cn.issuedAt,
          subtotalReversalPaise: cn.subtotalReversalPaise,
          cgstReversalPaise: cn.cgstReversalPaise,
          sgstReversalPaise: cn.sgstReversalPaise,
          igstReversalPaise: cn.igstReversalPaise,
          totalAmountPaise: cn.totalAmountPaise,
        }));

        const purchaseItcRegister: Array<{
          sourceType: 'GRN' | 'EXPENSE';
          referenceNumber: string;
          supplierOrVendor: string;
          supplierGstin: string | null;
          documentDate: string;
          isInterState: boolean;
          taxablePaise: number;
          cgstPaise: number;
          sgstPaise: number;
          igstPaise: number;
          totalItcPaise: number;
        }> = [];

        for (const grn of grns) {
          let grnTaxable = 0;
          let grnCgst = 0;
          let grnSgst = 0;
          let grnIgst = 0;

          for (const gi of grn.items) {
            const lineSub = computeIngredientCostPaise(
              gi.receivedQtyBase,
              gi.purchaseOrderItem.ingredient.unit as 'GRAM' | 'ML' | 'PIECE',
              gi.unitCostPerPackPaise,
            );
            const gst = calculateGstBreakdown({
              taxablePaise: lineSub,
              gstRateBps: gi.purchaseOrderItem.gstRateBps,
              isInterState: grn.purchaseOrder.isInterState,
              roundToNearestRupee: false,
            });
            grnTaxable += lineSub;
            grnCgst += gst.cgstPaise;
            grnSgst += gst.sgstPaise;
            grnIgst += gst.igstPaise;
          }

          purchaseItcRegister.push({
            sourceType: 'GRN',
            referenceNumber: `${grn.grnNumber} (${grn.supplierInvoiceNumber})`,
            supplierOrVendor: grn.supplier.name,
            supplierGstin: grn.supplier.gstin,
            documentDate: grn.supplierInvoiceDate,
            isInterState: grn.purchaseOrder.isInterState,
            taxablePaise: grnTaxable,
            cgstPaise: grnCgst,
            sgstPaise: grnSgst,
            igstPaise: grnIgst,
            totalItcPaise: grnCgst + grnSgst + grnIgst,
          });
        }

        for (const exp of approvedExpenses) {
          const halfTax = Math.round(exp.taxPaise / 2);
          const remainderTax = exp.taxPaise - halfTax;
          purchaseItcRegister.push({
            sourceType: 'EXPENSE',
            referenceNumber: exp.expenseNumber,
            supplierOrVendor: exp.vendorName,
            supplierGstin: null,
            documentDate: exp.expenseDate,
            isInterState: false,
            taxablePaise: exp.amountPaise,
            cgstPaise: halfTax,
            sgstPaise: remainderTax,
            igstPaise: 0,
            totalItcPaise: exp.taxPaise,
          });
        }

        const outwardTaxablePaise = invoices.reduce((s, i) => s + i.taxablePaise, 0);
        const outputCgstPaise = invoices.reduce((s, i) => s + i.cgstPaise, 0);
        const outputSgstPaise = invoices.reduce((s, i) => s + i.sgstPaise, 0);
        const outputIgstPaise = invoices.reduce((s, i) => s + i.igstPaise, 0);

        const cnTaxablePaise = creditNotes.reduce((s, c) => s + c.subtotalReversalPaise, 0);
        const cnCgstPaise = creditNotes.reduce((s, c) => s + c.cgstReversalPaise, 0);
        const cnSgstPaise = creditNotes.reduce((s, c) => s + c.sgstReversalPaise, 0);
        const cnIgstPaise = creditNotes.reduce((s, c) => s + c.igstReversalPaise, 0);

        const itcCgstPaise = purchaseItcRegister.reduce((s, p) => s + p.cgstPaise, 0);
        const itcSgstPaise = purchaseItcRegister.reduce((s, p) => s + p.sgstPaise, 0);
        const itcIgstPaise = purchaseItcRegister.reduce((s, p) => s + p.igstPaise, 0);
        const totalItcPaise = itcCgstPaise + itcSgstPaise + itcIgstPaise;

        const netOutputCgst = outputCgstPaise - cnCgstPaise;
        const netOutputSgst = outputSgstPaise - cnSgstPaise;
        const netOutputIgst = outputIgstPaise - cnIgstPaise;

        const netPayableCgstPaise = netOutputCgst - itcCgstPaise;
        const netPayableSgstPaise = netOutputSgst - itcSgstPaise;
        const netPayableIgstPaise = netOutputIgst - itcIgstPaise;

        if (query.export) {
          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'GST_REPORT_EXPORTED',
            entityType: 'Branch',
            entityId: branch.id,
            metadata: {
              fromDate: range.fromDate,
              toDate: range.toDate,
              b2bCount: b2bInvoices.length,
              b2cCount: b2cInvoices.length,
              creditNoteCount: creditNotesRegister.length,
              itcEntryCount: purchaseItcRegister.length,
            },
            ipAddress,
          });
        }

        return {
          range: {
            preset: range.preset,
            fromDate: range.fromDate,
            toDate: range.toDate,
            dayCount: range.dayCount,
          },
          branchTaxProfile: {
            legalName: branch.organization.gstLegalName ?? branch.organization.name,
            branchName: branch.name,
            branchCode: branch.code,
            gstin: branch.gstin,
            state: branch.state,
            stateCode: branch.stateCode,
            fssaiLicense: branch.fssaiLicense,
          },
          liabilitySummary: {
            outwardTaxablePaise,
            cnTaxablePaise,
            netTaxableSupplyPaise: outwardTaxablePaise - cnTaxablePaise,
            outputCgstPaise,
            outputSgstPaise,
            outputIgstPaise,
            totalOutputTaxPaise: outputCgstPaise + outputSgstPaise + outputIgstPaise,
            cnCgstPaise,
            cnSgstPaise,
            cnIgstPaise,
            totalCnTaxReversalPaise: cnCgstPaise + cnSgstPaise + cnIgstPaise,
            itcCgstPaise,
            itcSgstPaise,
            itcIgstPaise,
            totalItcPaise,
            netPayableCgstPaise,
            netPayableSgstPaise,
            netPayableIgstPaise,
            netPayableTotalPaise: netPayableCgstPaise + netPayableSgstPaise + netPayableIgstPaise,
          },
          b2bInvoices,
          b2cInvoices,
          hsnSummary: Array.from(hsnMap.values()).sort(
            (a, b) => b.taxablePaise - a.taxablePaise,
          ),
          creditNotesRegister,
          purchaseItcRegister,
        };
      },
    );
  }
}
