import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PayrollStatus, Prisma, withTenantContext } from '@chick-city/database';
import {
  computeNetPayrollPaise,
  type CreatePayrollRunInput,
  type TransitionPayrollStatusInput,
  type UpsertStaffPayrollProfileInput,
} from '@chick-city/shared';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrismaService } from '../../prisma/prisma.module';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class PayrollService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listOverview(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const [profiles, runs, branchStaff] = await Promise.all([
          tx.staffPayrollProfile.findMany({
            where: { branchId: principal.activeBranchId },
            include: { user: { select: { id: true, fullName: true, email: true } } },
            orderBy: { user: { fullName: 'asc' } },
          }),
          tx.payrollRun.findMany({
            where: { branchId: principal.activeBranchId },
            include: {
              createdByUser: { select: { id: true, fullName: true } },
              finalizedByUser: { select: { id: true, fullName: true } },
              entries: {
                include: { user: { select: { id: true, fullName: true } } },
                orderBy: { user: { fullName: 'asc' } },
              },
            },
            orderBy: { payMonth: 'desc' },
            take: 24,
          }),
          tx.userBranchRole.findMany({
            where: { branchId: principal.activeBranchId },
            include: { user: { select: { id: true, fullName: true, email: true, isActive: true } } },
          }),
        ]);

        return {
          profiles,
          runs,
          branchStaff: branchStaff
            .filter((r) => r.user.isActive)
            .map((r) => ({ userId: r.user.id, fullName: r.user.fullName, role: r.role })),
        };
      },
    );
  }

  async upsertProfile(
    principal: AuthenticatedPrincipal,
    input: UpsertStaffPayrollProfileInput,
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
        const membership = await tx.userBranchRole.findUnique({
          where: { userId_branchId: { userId: input.userId, branchId: principal.activeBranchId } },
          include: { user: { select: { fullName: true } } },
        });
        if (!membership) {
          throw new NotFoundException('Staff member is not assigned to the active branch.');
        }

        const profile = await tx.staffPayrollProfile.upsert({
          where: { branchId_userId: { branchId: principal.activeBranchId, userId: input.userId } },
          create: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            userId: input.userId,
            baseSalaryPaise: input.baseSalaryPaise,
            overtimeRatePerHourPaise: input.overtimeRatePerHourPaise,
            defaultShiftHours: input.defaultShiftHours,
            isActive: input.isActive,
          },
          update: {
            baseSalaryPaise: input.baseSalaryPaise,
            overtimeRatePerHourPaise: input.overtimeRatePerHourPaise,
            defaultShiftHours: input.defaultShiftHours,
            isActive: input.isActive,
          },
          include: { user: { select: { id: true, fullName: true, email: true } } },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'PAYROLL_PROFILE_UPDATED',
          entityType: 'StaffPayrollProfile',
          entityId: profile.id,
          metadata: {
            staffName: membership.user.fullName,
            baseSalaryPaise: profile.baseSalaryPaise,
            overtimeRatePerHourPaise: profile.overtimeRatePerHourPaise,
          },
          ipAddress,
        });

        return { profile };
      },
    );
  }

  async createPayrollRun(
    principal: AuthenticatedPrincipal,
    input: CreatePayrollRunInput,
    ipAddress: string | null,
  ) {
    try {
      return await withTenantContext(
        this.prisma,
        {
          orgId: principal.organizationId,
          branchIds: principal.assignedBranchIds,
          actorUserId: principal.userId,
          bypassBranchScope: principal.bypassBranchScope,
        },
        async (tx) => {
          const userIds = Array.from(new Set(input.entries.map((e) => e.userId)));
          if (userIds.length !== input.entries.length) {
            throw new BadRequestException('Duplicate staff userId in payroll entries.');
          }

          const profiles = await tx.staffPayrollProfile.findMany({
            where: {
              branchId: principal.activeBranchId,
              userId: { in: userIds },
              isActive: true,
            },
          });
          const profileMap = new Map(profiles.map((p) => [p.userId, p]));

          let totalGrossPaise = 0;
          let totalNetPaise = 0;

          const computedEntries = input.entries.map((entry) => {
            const profile = profileMap.get(entry.userId);
            if (!profile) {
              throw new BadRequestException(
                `Staff user ${entry.userId} does not have an active branch payroll profile.`,
              );
            }

            const calc = computeNetPayrollPaise({
              baseSalaryPaise: profile.baseSalaryPaise,
              overtimeHours: entry.overtimeHours,
              overtimeRatePerHourPaise: profile.overtimeRatePerHourPaise,
              bonusPaise: entry.bonusPaise,
              advancesDeductedPaise: entry.advancesDeductedPaise,
              otherDeductionsPaise: entry.otherDeductionsPaise,
            });

            totalGrossPaise += calc.grossPayPaise;
            totalNetPaise += calc.netPayablePaise;

            return {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              userId: entry.userId,
              daysWorked: entry.daysWorked,
              baseSalaryPaise: profile.baseSalaryPaise,
              overtimeHours: entry.overtimeHours,
              overtimePayPaise: calc.overtimePayPaise,
              bonusPaise: entry.bonusPaise,
              advancesDeductedPaise: entry.advancesDeductedPaise,
              otherDeductionsPaise: entry.otherDeductionsPaise,
              grossPayPaise: calc.grossPayPaise,
              netPayablePaise: calc.netPayablePaise,
              notes: entry.notes?.trim() || null,
            };
          });

          const run = await tx.payrollRun.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              payMonth: input.payMonth,
              status: PayrollStatus.DRAFT,
              totalGrossPaise,
              totalNetPaise,
              notes: input.notes?.trim() || null,
              createdByUserId: principal.userId,
              entries: { create: computedEntries },
            },
            include: {
              createdByUser: { select: { id: true, fullName: true } },
              entries: {
                include: { user: { select: { id: true, fullName: true } } },
              },
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'PAYROLL_RUN_CREATED',
            entityType: 'PayrollRun',
            entityId: run.id,
            metadata: {
              payMonth: run.payMonth,
              staffCount: run.entries.length,
              totalGrossPaise: run.totalGrossPaise,
              totalNetPaise: run.totalNetPaise,
            },
            ipAddress,
          });

          return { run };
        },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Payroll run for ${input.payMonth} already exists in this branch.`);
      }
      throw err;
    }
  }

  async transitionPayrollRun(
    principal: AuthenticatedPrincipal,
    runId: string,
    input: TransitionPayrollStatusInput,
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
        const existing = await tx.payrollRun.findUnique({ where: { id: runId } });
        if (!existing || existing.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Payroll run not found in active branch.');
        }
        if (existing.status === PayrollStatus.PAID) {
          throw new ConflictException(`Payroll run ${existing.payMonth} is PAID and permanently locked.`);
        }
        if (input.status === 'FINALIZED' && existing.status !== PayrollStatus.DRAFT) {
          throw new ConflictException(`Payroll run ${existing.payMonth} is already ${existing.status}.`);
        }
        if (input.status === 'PAID' && existing.status !== PayrollStatus.FINALIZED) {
          throw new ConflictException(
            `Payroll run ${existing.payMonth} must be FINALIZED before marking PAID.`,
          );
        }

        const now = new Date();
        const run = await tx.payrollRun.update({
          where: { id: existing.id },
          data: {
            status: input.status as PayrollStatus,
            ...(input.status === 'FINALIZED'
              ? { finalizedByUserId: principal.userId, finalizedAt: now }
              : {
                  paidAt: now,
                  paymentReference: input.paymentReference?.trim() || null,
                }),
          },
          include: {
            createdByUser: { select: { id: true, fullName: true } },
            finalizedByUser: { select: { id: true, fullName: true } },
            entries: {
              include: { user: { select: { id: true, fullName: true } } },
            },
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: input.status === 'FINALIZED' ? 'PAYROLL_FINALIZED' : 'PAYROLL_PAID',
          entityType: 'PayrollRun',
          entityId: run.id,
          metadata: {
            payMonth: run.payMonth,
            totalNetPaise: run.totalNetPaise,
            paymentReference: run.paymentReference,
          },
          ipAddress,
        });

        return { run };
      },
    );
  }
}
