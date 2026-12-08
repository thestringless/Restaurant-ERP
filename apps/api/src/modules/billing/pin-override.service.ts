import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Role, withAuthLookupContext, withTenantContext } from '@chick-city/database';
import { verifyPin } from '@chick-city/shared/crypto';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrismaService } from '../../prisma/prisma.module';
import { AuditService } from '../audit/audit.service';

export interface VerifiedPinApprover {
  approverUserId: string;
  approverName: string;
  approverRole: Role;
}

@Injectable()
export class PinOverrideService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async recordAbacDenial(params: {
    principal: AuthenticatedPrincipal;
    action: string;
    entityType: string;
    entityId: string;
    reason: string;
    metadata?: Record<string, unknown>;
    ipAddress: string | null;
  }): Promise<void> {
    await withTenantContext(
      this.prisma,
      {
        orgId: params.principal.organizationId,
        branchIds: params.principal.assignedBranchIds,
        actorUserId: params.principal.userId,
        bypassBranchScope: params.principal.bypassBranchScope,
      },
      async (tx) => {
        await this.auditService.recordWithTx(tx, {
          organizationId: params.principal.organizationId,
          branchId: params.principal.activeBranchId,
          actorUserId: params.principal.userId,
          actorRole: params.principal.activeRole,
          terminalId: params.principal.terminalId,
          action: params.action,
          entityType: params.entityType,
          entityId: params.entityId,
          metadata: {
            reason: params.reason,
            ...(params.metadata ?? {}),
          },
          ipAddress: params.ipAddress,
        });
      },
    );
  }

  /**
   * Verifies a Manager or Owner live PIN for ABAC dual-control overrides.
   * Returns null if managerPin is omitted; throws ForbiddenException (with persisted audit failure) if invalid.
   */
  async verifyManagerPin(params: {
    principal: AuthenticatedPrincipal;
    managerPin?: string;
    actionContext: string;
    entityType: string;
    entityId: string;
    ipAddress: string | null;
  }): Promise<VerifiedPinApprover | null> {
    if (!params.managerPin) {
      return null;
    }

    const candidates = await withAuthLookupContext(this.prisma, async (tx) =>
      tx.user.findMany({
        where: {
          organizationId: params.principal.organizationId,
          isActive: true,
          pinHash: { not: null },
          branchRoles: {
            some: {
              OR: [
                {
                  branchId: params.principal.activeBranchId,
                  role: { in: [Role.BRANCH_MANAGER, Role.OWNER] },
                },
                { role: Role.OWNER },
              ],
            },
          },
        },
        include: {
          branchRoles: true,
        },
      }),
    );

    // Prefer a branch-assigned BRANCH_MANAGER or OWNER on active branch ahead of org-wide OWNER
    const orderedCandidates = [...candidates].sort((a, b) => {
      const aHasBranch = a.branchRoles.some((r) => r.branchId === params.principal.activeBranchId);
      const bHasBranch = b.branchRoles.some((r) => r.branchId === params.principal.activeBranchId);
      return Number(bHasBranch) - Number(aHasBranch);
    });

    for (const candidate of orderedCandidates) {
      if (!candidate.pinHash) continue;
      const matches = await verifyPin(params.managerPin, candidate.pinHash);
      if (matches) {
        const matchedBranchRole =
          candidate.branchRoles.find((r) => r.branchId === params.principal.activeBranchId) ??
          candidate.branchRoles.find((r) => r.role === Role.OWNER);
        return {
          approverUserId: candidate.id,
          approverName: candidate.fullName,
          approverRole: matchedBranchRole?.role ?? Role.OWNER,
        };
      }
    }

    await this.recordAbacDenial({
      principal: params.principal,
      action: 'PIN_OVERRIDE_FAILED',
      entityType: params.entityType,
      entityId: params.entityId,
      reason: `Invalid Manager/Owner PIN provided during ${params.actionContext}`,
      ipAddress: params.ipAddress,
    });

    throw new ForbiddenException('Invalid Manager/Owner PIN for dual-control override.');
  }
}
