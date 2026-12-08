import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role, withTenantContext } from '@chick-city/database';
import {
  blindIndexPhone,
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  hashPassword,
  hashPin,
  maskPhoneNumber,
  type SecretEnvelope,
} from '@chick-city/shared/crypto';
import type { CreateStaffInput, UpdateStaffStatusInput } from '@chick-city/shared';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.module';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class StaffService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listStaff(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const users = await tx.user.findMany({
          include: {
            branchRoles: {
              include: { branch: { select: { id: true, code: true, name: true } } },
            },
          },
          orderBy: { createdAt: 'asc' },
        });

        return users.map((u) => {
          let maskedPhone = '••••••••';
          try {
            const rawPhone = decryptSecretEnvelope(
              u.phoneEncrypted as unknown as SecretEnvelope,
              env.masterEncryptionKey,
            );
            maskedPhone = maskPhoneNumber(rawPhone);
          } catch {
            maskedPhone = '••••••••';
          }

          return {
            id: u.id,
            email: u.email,
            fullName: u.fullName,
            maskedPhone,
            hasPin: Boolean(u.pinHash),
            mfaEnabled: u.mfaEnabled,
            isActive: u.isActive,
            lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
            branchRoles: u.branchRoles.map((br) => ({
              branchId: br.branchId,
              branchCode: br.branch.code,
              branchName: br.branch.name,
              role: br.role,
              isDefault: br.isDefault,
            })),
          };
        });
      },
    );
  }

  async createStaff(
    principal: AuthenticatedPrincipal,
    input: CreateStaffInput,
    ipAddress: string | null,
  ) {
    // Non-owners cannot assign OWNER role or assign branches outside their scope
    if (!principal.bypassBranchScope) {
      for (const a of input.assignments) {
        if (a.role === 'OWNER') {
          throw new ForbiddenException('Only an Owner can grant the OWNER role.');
        }
        if (!principal.assignedBranchIds.includes(a.branchId)) {
          throw new ForbiddenException('Cannot assign staff to a branch outside your scope.');
        }
      }
    }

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
          const phoneEncrypted = encryptSecretEnvelope(input.phone, env.masterEncryptionKey);
          const phoneBlindIndex = blindIndexPhone(input.phone, env.piiBlindIndexKey);
          const passwordHash = hashPassword(input.password);
          const pinHash = input.pin ? hashPin(input.pin) : null;

          const created = await tx.user.create({
            data: {
              organizationId: principal.organizationId,
              email: input.email,
              fullName: input.fullName,
              phoneEncrypted: phoneEncrypted as unknown as Prisma.InputJsonValue,
              phoneBlindIndex,
              passwordHash,
              pinHash,
            },
          });

          const hasDefault = input.assignments.some((a) => a.isDefault);
          for (let i = 0; i < input.assignments.length; i++) {
            const a = input.assignments[i]!;
            await tx.userBranchRole.create({
              data: {
                organizationId: principal.organizationId,
                userId: created.id,
                branchId: a.branchId,
                role: a.role as Role,
                isDefault: a.isDefault ?? (!hasDefault && i === 0),
              },
            });
          }

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'STAFF_CREATED',
            entityType: 'User',
            entityId: created.id,
            metadata: {
              email: created.email,
              roles: input.assignments.map((a) => ({ branchId: a.branchId, role: a.role })),
            },
            ipAddress,
          });

          return {
            id: created.id,
            email: created.email,
            fullName: created.fullName,
            maskedPhone: maskPhoneNumber(input.phone),
            hasPin: Boolean(pinHash),
            mfaEnabled: created.mfaEnabled,
            isActive: created.isActive,
          };
        },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Staff member with email "${input.email}" already exists.`);
      }
      throw err;
    }
  }

  async updateStaffStatus(
    principal: AuthenticatedPrincipal,
    userId: string,
    input: UpdateStaffStatusInput,
    ipAddress: string | null,
  ) {
    if (userId === principal.userId && !input.isActive) {
      throw new ForbiddenException('You cannot deactivate your own active account.');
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
        const target = await tx.user.findUnique({ where: { id: userId } });
        if (!target) {
          throw new NotFoundException('Staff member not found.');
        }

        const updated = await tx.user.update({
          where: { id: userId },
          data: { isActive: input.isActive },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: input.isActive ? 'STAFF_ACTIVATED' : 'STAFF_DEACTIVATED',
          entityType: 'User',
          entityId: updated.id,
          metadata: { email: updated.email, isActive: updated.isActive },
          ipAddress,
        });

        return { id: updated.id, isActive: updated.isActive };
      },
    );
  }
}
