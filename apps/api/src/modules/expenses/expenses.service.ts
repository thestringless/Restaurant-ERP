import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ExpenseCategory,
  ExpenseStatus,
  PaymentMethod,
  Prisma,
  Role,
  UtilityBillStatus,
  UtilityType,
  withTenantContext,
} from '@chick-city/database';
import {
  EXPENSE_MANAGER_APPROVAL_LIMIT_PAISE,
  computeUtilitySpikePct,
  getIndianFinancialYearCode,
  type CreateOperatingExpenseInput,
  type CreateUtilityBillInput,
  type MarkUtilityBillPaidInput,
  type ReviewOperatingExpenseInput,
} from '@chick-city/shared';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrismaService } from '../../prisma/prisma.module';
import { AuditService } from '../audit/audit.service';
import { PinOverrideService } from '../billing/pin-override.service';
import { RealtimeGateway } from '../realtime/realtime.module';

@Injectable()
export class ExpensesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RealtimeGateway) private readonly realtime: RealtimeGateway,
    @Inject(PinOverrideService) private readonly pinOverride: PinOverrideService,
  ) {}

  async listExpenses(
    principal: AuthenticatedPrincipal,
    filters: { status?: string; category?: string },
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
        const expenses = await tx.operatingExpense.findMany({
          where: {
            branchId: principal.activeBranchId,
            ...(filters.status ? { status: filters.status as ExpenseStatus } : {}),
            ...(filters.category ? { category: filters.category as ExpenseCategory } : {}),
          },
          include: {
            createdByUser: { select: { id: true, fullName: true } },
            approvedByUser: { select: { id: true, fullName: true } },
          },
          orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
          take: 120,
        });

        const pendingPaise = expenses
          .filter((e) => e.status === ExpenseStatus.PENDING_APPROVAL)
          .reduce((acc, e) => acc + e.totalPaise, 0);
        const approvedUnpaidPaise = expenses
          .filter((e) => e.status === ExpenseStatus.APPROVED)
          .reduce((acc, e) => acc + e.totalPaise, 0);
        const paidPaise = expenses
          .filter((e) => e.status === ExpenseStatus.PAID)
          .reduce((acc, e) => acc + e.totalPaise, 0);

        return {
          expenses,
          summary: {
            totalCount: expenses.length,
            pendingPaise,
            approvedUnpaidPaise,
            paidPaise,
          },
        };
      },
    );
  }

  async createExpense(
    principal: AuthenticatedPrincipal,
    input: CreateOperatingExpenseInput,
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
        const branch = await tx.branch.findUnique({ where: { id: principal.activeBranchId } });
        if (!branch) throw new NotFoundException('Active branch not found.');

        const financialYear = getIndianFinancialYearCode(new Date());
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`exp_seq:${branch.id}:${financialYear}`}))`;
        const count = await tx.operatingExpense.count({
          where: { branchId: branch.id, financialYear },
        });
        const expenseNumber = `EXP/${branch.code}/${financialYear}/${String(count + 1).padStart(5, '0')}`;
        const totalPaise = input.amountPaise + input.taxPaise;

        const expense = await tx.operatingExpense.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            expenseNumber,
            financialYear,
            category: input.category as ExpenseCategory,
            status: ExpenseStatus.PENDING_APPROVAL,
            vendorName: input.vendorName,
            description: input.description,
            expenseDate: input.expenseDate,
            amountPaise: input.amountPaise,
            taxPaise: input.taxPaise,
            totalPaise,
            paymentMethod: (input.paymentMethod as PaymentMethod | undefined) ?? null,
            receiptRef: input.receiptRef?.trim() || null,
            createdByUserId: principal.userId,
          },
          include: {
            createdByUser: { select: { id: true, fullName: true } },
            approvedByUser: { select: { id: true, fullName: true } },
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'EXPENSE_CREATED',
          entityType: 'OperatingExpense',
          entityId: expense.id,
          metadata: {
            expenseNumber: expense.expenseNumber,
            category: expense.category,
            totalPaise: expense.totalPaise,
          },
          ipAddress,
        });

        return { expense };
      },
    );
  }

  async reviewExpense(
    principal: AuthenticatedPrincipal,
    expenseId: string,
    input: ReviewOperatingExpenseInput,
    ipAddress: string | null,
  ) {
    const existing = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const exp = await tx.operatingExpense.findUnique({ where: { id: expenseId } });
        if (!exp || exp.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Operating expense not found in active branch.');
        }
        return exp;
      },
    );

    if (existing.status === ExpenseStatus.PAID || existing.status === ExpenseStatus.REJECTED) {
      throw new ConflictException(
        `Expense ${existing.expenseNumber} is already ${existing.status} and locked.`,
      );
    }

    if (input.decision === 'APPROVED' || input.decision === 'REJECTED') {
      if (existing.status !== ExpenseStatus.PENDING_APPROVAL) {
        throw new ConflictException(
          `Only PENDING_APPROVAL expenses can be approved or rejected (current: ${existing.status}).`,
        );
      }
      if (
        input.decision === 'APPROVED' &&
        existing.totalPaise > EXPENSE_MANAGER_APPROVAL_LIMIT_PAISE &&
        principal.activeRole !== Role.OWNER
      ) {
        await this.pinOverride.recordAbacDenial({
          principal,
          action: 'ABAC_EXPENSE_APPROVAL_DENIED',
          entityType: 'OperatingExpense',
          entityId: existing.id,
          reason: 'Operating expenses exceeding ₹15,000 require Owner approval.',
          metadata: { expenseNumber: existing.expenseNumber, totalPaise: existing.totalPaise },
          ipAddress,
        });
        throw new ForbiddenException(
          'Operating expenses exceeding ₹15,000 require Owner approval.',
        );
      }
    } else if (input.decision === 'PAID') {
      if (existing.status !== ExpenseStatus.APPROVED) {
        throw new BadRequestException(
          `Expense ${existing.expenseNumber} must be APPROVED before marking PAID.`,
        );
      }
    }

    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const now = new Date();
        const updated = await tx.operatingExpense.update({
          where: { id: existing.id },
          data: {
            status: input.decision as ExpenseStatus,
            reviewNotes: input.notes?.trim() || existing.reviewNotes,
            ...(input.decision === 'APPROVED' || input.decision === 'REJECTED'
              ? { approvedByUserId: principal.userId, approvedAt: now }
              : {}),
            ...(input.decision === 'PAID'
              ? {
                  paidAt: now,
                  paymentMethod:
                    (input.paymentMethod as PaymentMethod | undefined) ??
                    existing.paymentMethod ??
                    PaymentMethod.BANK_TRANSFER,
                }
              : {}),
          },
          include: {
            createdByUser: { select: { id: true, fullName: true } },
            approvedByUser: { select: { id: true, fullName: true } },
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: `EXPENSE_${input.decision}`,
          entityType: 'OperatingExpense',
          entityId: updated.id,
          metadata: {
            expenseNumber: updated.expenseNumber,
            totalPaise: updated.totalPaise,
            status: updated.status,
          },
          ipAddress,
        });

        return { expense: updated };
      },
    );
  }

  async listUtilityBills(
    principal: AuthenticatedPrincipal,
    filters: { utilityType?: string; status?: string },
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
        const bills = await tx.utilityBill.findMany({
          where: {
            branchId: principal.activeBranchId,
            ...(filters.utilityType ? { utilityType: filters.utilityType as UtilityType } : {}),
            ...(filters.status ? { status: filters.status as UtilityBillStatus } : {}),
          },
          include: {
            recordedByUser: { select: { id: true, fullName: true } },
          },
          orderBy: [{ billingMonth: 'desc' }, { createdAt: 'desc' }],
          take: 120,
        });

        const totalBilledPaise = bills.reduce((acc, b) => acc + b.amountPaise, 0);
        const unpaidPaise = bills
          .filter((b) => b.status !== UtilityBillStatus.PAID)
          .reduce((acc, b) => acc + b.amountPaise, 0);
        const spikeCount = bills.filter((b) => b.isSpikeAlert).length;

        return {
          bills,
          summary: {
            totalCount: bills.length,
            totalBilledPaise,
            unpaidPaise,
            spikeCount,
          },
        };
      },
    );
  }

  async createUtilityBill(
    principal: AuthenticatedPrincipal,
    input: CreateUtilityBillInput,
    ipAddress: string | null,
  ) {
    try {
      const created = await withTenantContext(
        this.prisma,
        {
          orgId: principal.organizationId,
          branchIds: principal.assignedBranchIds,
          actorUserId: principal.userId,
          bypassBranchScope: principal.bypassBranchScope,
        },
        async (tx) => {
          const priorBills = await tx.utilityBill.findMany({
            where: {
              branchId: principal.activeBranchId,
              utilityType: input.utilityType as UtilityType,
            },
            orderBy: [{ billingMonth: 'desc' }, { createdAt: 'desc' }],
            take: 3,
            select: { amountPaise: true },
          });

          const spikeEval = computeUtilitySpikePct(
            input.amountPaise,
            priorBills.map((b) => b.amountPaise),
          );

          const bill = await tx.utilityBill.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              utilityType: input.utilityType as UtilityType,
              providerName: input.providerName,
              billReference: input.billReference,
              billingMonth: input.billingMonth,
              dueDate: input.dueDate,
              unitsConsumed: input.unitsConsumed ?? null,
              amountPaise: input.amountPaise,
              trailingAvgPaise: spikeEval.trailingAvgPaise,
              spikePct: spikeEval.spikePct,
              isSpikeAlert: spikeEval.isSpike,
              status: UtilityBillStatus.PENDING,
              notes: input.notes?.trim() || null,
              recordedByUserId: principal.userId,
            },
            include: {
              recordedByUser: { select: { id: true, fullName: true } },
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: bill.isSpikeAlert ? 'UTILITY_SPIKE_ALERT_LOGGED' : 'UTILITY_BILL_CREATED',
            entityType: 'UtilityBill',
            entityId: bill.id,
            metadata: {
              utilityType: bill.utilityType,
              billReference: bill.billReference,
              amountPaise: bill.amountPaise,
              trailingAvgPaise: bill.trailingAvgPaise,
              spikePct: bill.spikePct,
              isSpikeAlert: bill.isSpikeAlert,
            },
            ipAddress,
          });

          return bill;
        },
      );

      if (created.isSpikeAlert) {
        this.realtime.emitToBranch(principal.activeBranchId, 'utility:spike', {
          billId: created.id,
          utilityType: created.utilityType,
          spikePct: created.spikePct,
          amountPaise: created.amountPaise,
        });
      }

      return { bill: created };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(
          `Utility bill "${input.billReference}" (${input.utilityType}) already exists in this branch.`,
        );
      }
      throw err;
    }
  }

  async markUtilityBillPaid(
    principal: AuthenticatedPrincipal,
    billId: string,
    input: MarkUtilityBillPaidInput,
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
        const existing = await tx.utilityBill.findUnique({ where: { id: billId } });
        if (!existing || existing.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Utility bill not found in active branch.');
        }
        if (existing.status === UtilityBillStatus.PAID) {
          throw new ConflictException(`Utility bill ${existing.billReference} is already PAID.`);
        }

        const bill = await tx.utilityBill.update({
          where: { id: existing.id },
          data: {
            status: UtilityBillStatus.PAID,
            paymentMethod: input.paymentMethod as PaymentMethod,
            paymentReference: input.paymentReference?.trim() || null,
            paidAt: new Date(),
          },
          include: {
            recordedByUser: { select: { id: true, fullName: true } },
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'UTILITY_BILL_PAID',
          entityType: 'UtilityBill',
          entityId: bill.id,
          metadata: {
            billReference: bill.billReference,
            amountPaise: bill.amountPaise,
            paymentMethod: bill.paymentMethod,
          },
          ipAddress,
        });

        return { bill };
      },
    );
  }
}
