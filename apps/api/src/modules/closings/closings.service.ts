import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DailyClosingStatus,
  PaymentMethod,
  Prisma,
  Role,
  withTenantContext,
} from '@chick-city/database';
import {
  evaluateAbacPolicy,
  getIstBusinessDate,
  sumCashDenominations,
  type CreateDrawerExpenseInput,
  type ReviewDailyClosingInput,
  type SubmitDailyClosingInput,
} from '@chick-city/shared';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrismaService } from '../../prisma/prisma.module';
import { AuditService } from '../audit/audit.service';
import { PinOverrideService } from '../billing/pin-override.service';
import { RealtimeGateway } from '../realtime/realtime.module';

export interface LiveCashSummary {
  businessDate: string;
  cashSalesPaise: number;
  upiSalesPaise: number;
  cardSalesPaise: number;
  otherSalesPaise: number;
  cashRefundsPaise: number;
  drawerExpensesPaise: number;
}

@Injectable()
export class ClosingsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RealtimeGateway) private readonly realtime: RealtimeGateway,
    @Inject(PinOverrideService) private readonly pinOverride: PinOverrideService,
  ) {}

  private async computeLiveCashSummary(
    tx: Prisma.TransactionClient,
    branchId: string,
    businessDate: string,
  ): Promise<LiveCashSummary> {
    const startUtc = new Date(`${businessDate}T00:00:00.000+05:30`);
    const endUtc = new Date(`${businessDate}T23:59:59.999+05:30`);
    if (Number.isNaN(startUtc.getTime()) || Number.isNaN(endUtc.getTime())) {
      throw new BadRequestException(`Invalid businessDate: ${businessDate}`);
    }

    const payments = await tx.payment.findMany({
      where: {
        branchId,
        receivedAt: { gte: startUtc, lte: endUtc },
      },
      select: { method: true, amountPaise: true },
    });

    let cashSalesPaise = 0;
    let upiSalesPaise = 0;
    let cardSalesPaise = 0;
    let otherSalesPaise = 0;

    for (const p of payments) {
      switch (p.method) {
        case PaymentMethod.CASH:
          cashSalesPaise += p.amountPaise;
          break;
        case PaymentMethod.UPI:
          upiSalesPaise += p.amountPaise;
          break;
        case PaymentMethod.CARD:
          cardSalesPaise += p.amountPaise;
          break;
        default:
          otherSalesPaise += p.amountPaise;
          break;
      }
    }

    // Only credit notes whose invoice had paid cash count toward cash refunds out of drawer
    const cashCreditNotes = await tx.creditNote.findMany({
      where: {
        branchId,
        refundMethod: PaymentMethod.CASH,
        issuedAt: { gte: startUtc, lte: endUtc },
      },
      select: {
        totalAmountPaise: true,
        invoice: { select: { paidPaise: true } },
      },
    });

    const cashRefundsPaise = cashCreditNotes.reduce((acc, cn) => {
      const refundablePaid = Math.max(0, cn.invoice.paidPaise);
      return acc + Math.min(cn.totalAmountPaise, refundablePaid);
    }, 0);

    const drawerExpenses = await tx.drawerExpense.findMany({
      where: {
        branchId,
        businessDate,
        paidFromDrawer: true,
      },
      select: { amountPaise: true },
    });

    const drawerExpensesPaise = drawerExpenses.reduce((acc, e) => acc + e.amountPaise, 0);

    return {
      businessDate,
      cashSalesPaise,
      upiSalesPaise,
      cardSalesPaise,
      otherSalesPaise,
      cashRefundsPaise,
      drawerExpensesPaise,
    };
  }

  async getClosingsOverview(principal: AuthenticatedPrincipal, businessDate?: string) {
    const targetDate = businessDate?.trim() || getIstBusinessDate();

    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const liveSummary = await this.computeLiveCashSummary(
          tx,
          principal.activeBranchId,
          targetDate,
        );

        const drawerExpenses = await tx.drawerExpense.findMany({
          where: {
            branchId: principal.activeBranchId,
            businessDate: targetDate,
          },
          include: {
            recordedByUser: { select: { id: true, fullName: true } },
          },
          orderBy: { createdAt: 'desc' },
        });

        const closings = await tx.dailyClosing.findMany({
          where: { branchId: principal.activeBranchId },
          include: {
            submittedByUser: { select: { id: true, fullName: true } },
            approvedByUser: { select: { id: true, fullName: true } },
          },
          orderBy: { businessDate: 'desc' },
          take: 30,
        });

        return {
          businessDate: targetDate,
          liveSummary,
          drawerExpenses,
          closings,
        };
      },
    );
  }

  async recordDrawerExpense(
    principal: AuthenticatedPrincipal,
    input: CreateDrawerExpenseInput,
    ipAddress: string | null,
  ) {
    if (input.branchId && input.branchId !== principal.activeBranchId) {
      throw new ForbiddenException('Drawer expense branch must match active branch session.');
    }
    const businessDate = input.businessDate ?? getIstBusinessDate();

    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const existingClosing = await tx.dailyClosing.findUnique({
          where: {
            branchId_businessDate: {
              branchId: principal.activeBranchId,
              businessDate,
            },
          },
        });
        if (existingClosing?.status === DailyClosingStatus.APPROVED) {
          throw new ConflictException(
            `Cannot record drawer expense for ${businessDate}: daily closing is already approved.`,
          );
        }

        const expense = await tx.drawerExpense.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            businessDate,
            category: input.category,
            description: input.description,
            amountPaise: input.amountPaise,
            paidFromDrawer: input.paidFromDrawer,
            receiptRef: input.receiptRef?.trim() || null,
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
          action: 'DRAWER_EXPENSE_RECORDED',
          entityType: 'DrawerExpense',
          entityId: expense.id,
          metadata: {
            businessDate,
            category: expense.category,
            amountPaise: expense.amountPaise,
            paidFromDrawer: expense.paidFromDrawer,
          },
          ipAddress,
        });

        return { expense };
      },
    );
  }

  async submitDailyClosing(
    principal: AuthenticatedPrincipal,
    input: SubmitDailyClosingInput,
    ipAddress: string | null,
  ) {
    const computedCountedPaise = sumCashDenominations(input.denominations, input.coinsPaise);
    if (
      input.countedCashPaise !== undefined &&
      input.countedCashPaise !== computedCountedPaise
    ) {
      throw new BadRequestException(
        'Submitted countedCashPaise does not match INR denomination breakdown.',
      );
    }

    const closing = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const existing = await tx.dailyClosing.findUnique({
          where: {
            branchId_businessDate: {
              branchId: principal.activeBranchId,
              businessDate: input.businessDate,
            },
          },
        });

        if (existing?.status === DailyClosingStatus.APPROVED) {
          throw new ConflictException(
            `Daily closing for ${input.businessDate} is already approved and locked.`,
          );
        }
        if (existing?.status === DailyClosingStatus.SUBMITTED) {
          throw new ConflictException(
            `Daily closing for ${input.businessDate} is already submitted and awaiting review.`,
          );
        }

        const live = await this.computeLiveCashSummary(
          tx,
          principal.activeBranchId,
          input.businessDate,
        );
        const expectedCashPaise =
          input.openingFloatPaise +
          live.cashSalesPaise -
          live.cashRefundsPaise -
          live.drawerExpensesPaise;
        const variancePaise = computedCountedPaise - expectedCashPaise;
        const now = new Date();

        const payload = {
          status: DailyClosingStatus.SUBMITTED,
          openingFloatPaise: input.openingFloatPaise,
          cashSalesPaise: live.cashSalesPaise,
          upiSalesPaise: live.upiSalesPaise,
          cardSalesPaise: live.cardSalesPaise,
          otherSalesPaise: live.otherSalesPaise,
          cashRefundsPaise: live.cashRefundsPaise,
          drawerExpensesPaise: live.drawerExpensesPaise,
          expectedCashPaise,
          countedCashPaise: computedCountedPaise,
          variancePaise,
          denominationsJson: input.denominations as unknown as Prisma.InputJsonValue,
          coinsPaise: input.coinsPaise,
          notes: input.notes?.trim() || null,
          reviewNotes: null,
          submittedByUserId: principal.userId,
          submittedAt: now,
          approvedByUserId: null,
          approvedAt: null,
        };

        const saved = existing
          ? await tx.dailyClosing.update({
              where: { id: existing.id },
              data: payload,
              include: {
                submittedByUser: { select: { id: true, fullName: true } },
                approvedByUser: { select: { id: true, fullName: true } },
              },
            })
          : await tx.dailyClosing.create({
              data: {
                organizationId: principal.organizationId,
                branchId: principal.activeBranchId,
                businessDate: input.businessDate,
                ...payload,
              },
              include: {
                submittedByUser: { select: { id: true, fullName: true } },
                approvedByUser: { select: { id: true, fullName: true } },
              },
            });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'DAILY_CLOSING_SUBMITTED',
          entityType: 'DailyClosing',
          entityId: saved.id,
          metadata: {
            businessDate: saved.businessDate,
            expectedCashPaise: saved.expectedCashPaise,
            countedCashPaise: saved.countedCashPaise,
            variancePaise: saved.variancePaise,
          },
          ipAddress,
        });

        return saved;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'closing:updated', {
      closingId: closing.id,
      status: closing.status,
      businessDate: closing.businessDate,
    });

    return { closing };
  }

  async reviewDailyClosing(
    principal: AuthenticatedPrincipal,
    closingId: string,
    input: ReviewDailyClosingInput,
    ipAddress: string | null,
  ) {
    const existingCheck = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const closing = await tx.dailyClosing.findUnique({ where: { id: closingId } });
        if (!closing || closing.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Daily closing record not found in active branch.');
        }
        if (closing.status === DailyClosingStatus.APPROVED) {
          throw new ConflictException('Daily closing is already approved and locked.');
        }
        if (closing.status !== DailyClosingStatus.SUBMITTED) {
          throw new BadRequestException(
            `Only SUBMITTED daily closings can be reviewed (current status: ${closing.status}).`,
          );
        }
        return closing;
      },
    );

    const overrideApprover = await this.pinOverride.verifyManagerPin({
      principal,
      managerPin: input.managerPin,
      actionContext: 'daily cash closing variance approval',
      entityType: 'DailyClosing',
      entityId: closingId,
      ipAddress,
    });

    if (input.decision === 'APPROVED') {
      const abac = evaluateAbacPolicy({
        policy: 'CASH_CLOSING_VARIANCE',
        role: principal.activeRole as Role,
        absVariancePaise: Math.abs(existingCheck.variancePaise),
        hasManagerPinOverride: Boolean(overrideApprover),
      });

      if (!abac.allowed) {
        await this.pinOverride.recordAbacDenial({
          principal,
          action: 'ABAC_CLOSING_APPROVAL_DENIED',
          entityType: 'DailyClosing',
          entityId: closingId,
          reason: abac.reason,
          metadata: { variancePaise: existingCheck.variancePaise },
          ipAddress,
        });
        throw new ForbiddenException(abac.reason);
      }
    }

    const updated = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const now = new Date();
        const approverId =
          overrideApprover?.approverUserId ??
          (input.decision === 'APPROVED' ? principal.userId : null);

        const saved = await tx.dailyClosing.update({
          where: { id: closingId },
          data: {
            status:
              input.decision === 'APPROVED'
                ? DailyClosingStatus.APPROVED
                : DailyClosingStatus.REJECTED,
            reviewNotes: input.reviewNotes?.trim() || null,
            approvedByUserId: approverId,
            approvedAt: input.decision === 'APPROVED' ? now : null,
          },
          include: {
            submittedByUser: { select: { id: true, fullName: true } },
            approvedByUser: { select: { id: true, fullName: true } },
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action:
            input.decision === 'APPROVED'
              ? 'DAILY_CLOSING_APPROVED'
              : 'DAILY_CLOSING_REJECTED',
          entityType: 'DailyClosing',
          entityId: saved.id,
          metadata: {
            businessDate: saved.businessDate,
            variancePaise: saved.variancePaise,
            approvedByUserId: approverId,
            reviewNotes: saved.reviewNotes,
          },
          ipAddress,
        });

        return saved;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'closing:updated', {
      closingId: updated.id,
      status: updated.status,
      businessDate: updated.businessDate,
    });

    return { closing: updated };
  }
}
