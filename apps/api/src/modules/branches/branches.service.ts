import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, withTenantContext } from '@chick-city/database';
import type { CreateBranchInput, UpdateBranchInput } from '@chick-city/shared';
import { PrismaService } from '../../prisma/prisma.module';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class BranchesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listBranches(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) =>
        tx.branch.findMany({
          orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
        }),
    );
  }

  async createBranch(
    principal: AuthenticatedPrincipal,
    input: CreateBranchInput,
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
          const branch = await tx.branch.create({
            data: {
              organizationId: principal.organizationId,
              code: input.code,
              name: input.name,
              city: input.city,
              state: input.state,
              stateCode: input.stateCode,
              gstin: input.gstin,
              fssaiLicense: input.fssaiLicense,
              phone: input.phone,
              address: input.address,
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: branch.id,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'BRANCH_CREATED',
            entityType: 'Branch',
            entityId: branch.id,
            metadata: { code: branch.code, name: branch.name, city: branch.city },
            ipAddress,
          });

          return branch;
        },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Branch code "${input.code}" already exists.`);
      }
      throw err;
    }
  }

  async updateBranch(
    principal: AuthenticatedPrincipal,
    branchId: string,
    input: UpdateBranchInput,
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
        const existing = await tx.branch.findUnique({ where: { id: branchId } });
        if (!existing) {
          throw new NotFoundException('Branch not found.');
        }

        const updated = await tx.branch.update({
          where: { id: branchId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.city !== undefined ? { city: input.city } : {}),
            ...(input.state !== undefined ? { state: input.state } : {}),
            ...(input.stateCode !== undefined ? { stateCode: input.stateCode } : {}),
            ...(input.gstin !== undefined ? { gstin: input.gstin } : {}),
            ...(input.fssaiLicense !== undefined ? { fssaiLicense: input.fssaiLicense } : {}),
            ...(input.phone !== undefined ? { phone: input.phone } : {}),
            ...(input.address !== undefined ? { address: input.address } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: updated.id,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'BRANCH_UPDATED',
          entityType: 'Branch',
          entityId: updated.id,
          metadata: { changedFields: Object.keys(input) },
          ipAddress,
        });

        return updated;
      },
    );
  }
}
