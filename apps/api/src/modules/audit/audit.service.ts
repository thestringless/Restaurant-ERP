import { Inject, Injectable } from '@nestjs/common';
import { Prisma, Role, withTenantContext } from '@chick-city/database';
import {
  GENESIS_AUDIT_HASH,
  computeAuditEntryHash,
  verifyAuditChain,
  type AuditChainEntry,
} from '@chick-city/shared/crypto';
import { PrismaService } from '../../prisma/prisma.module';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';

export interface RecordAuditInput {
  organizationId: string;
  branchId?: string | null;
  actorUserId?: string | null;
  actorRole?: Role | null;
  terminalId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}

@Injectable()
export class AuditService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async recordWithTx(tx: Prisma.TransactionClient, input: RecordAuditInput) {
    const hashRows = await tx.$queryRaw<Array<{ prev_hash: string }>>`
      SELECT get_latest_org_audit_hash(${input.organizationId}) AS prev_hash
    `;
    const prevHash = hashRows[0]?.prev_hash ?? GENESIS_AUDIT_HASH;
    const now = new Date();
    const metadata = input.metadata ?? {};

    const entryHash = computeAuditEntryHash(prevHash, {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      actorUserId: input.actorUserId ?? null,
      actorRole: input.actorRole ?? null,
      terminalId: input.terminalId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      metadata,
      ipAddress: input.ipAddress ?? null,
      timestampIso: now.toISOString(),
    });

    return tx.auditLog.create({
      data: {
        organizationId: input.organizationId,
        branchId: input.branchId ?? null,
        actorUserId: input.actorUserId ?? null,
        actorRole: input.actorRole ?? null,
        terminalId: input.terminalId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        metadataJson: metadata as Prisma.InputJsonValue,
        ipAddress: input.ipAddress ?? null,
        prevHash,
        entryHash,
        createdAt: now,
      },
    });
  }

  async listLogs(
    principal: AuthenticatedPrincipal,
    query: { action?: string; entityType?: string; branchId?: string; limit?: number },
  ) {
    const take = Math.min(Math.max(query.limit ?? 50, 1), 200);
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const rows = await tx.auditLog.findMany({
          where: {
            ...(query.action ? { action: query.action } : {}),
            ...(query.entityType ? { entityType: query.entityType } : {}),
            ...(query.branchId ? { branchId: query.branchId } : {}),
          },
          include: {
            actorUser: { select: { id: true, fullName: true, email: true } },
            branch: { select: { id: true, code: true, name: true } },
            terminal: { select: { id: true, deviceCode: true, name: true } },
          },
          orderBy: { seq: 'desc' },
          take,
        });

        return rows.map((row) => ({
          id: row.id,
          seq: Number(row.seq),
          organizationId: row.organizationId,
          branchId: row.branchId,
          branch: row.branch,
          actorUserId: row.actorUserId,
          actorUser: row.actorUser,
          actorRole: row.actorRole,
          terminalId: row.terminalId,
          terminal: row.terminal,
          action: row.action,
          entityType: row.entityType,
          entityId: row.entityId,
          metadata: row.metadataJson,
          ipAddress: row.ipAddress,
          prevHash: row.prevHash,
          entryHash: row.entryHash,
          createdAt: row.createdAt.toISOString(),
        }));
      },
    );
  }

  async verifyOrgChain(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: true, // Cryptographic verification checks entire org hash chain without exposing row payloads
      },
      async (tx) => {
        const rows = await tx.auditLog.findMany({
          orderBy: { seq: 'asc' },
        });

        const entries: AuditChainEntry[] = rows.map((r) => ({
          id: r.id,
          prevHash: r.prevHash,
          entryHash: r.entryHash,
          organizationId: r.organizationId,
          branchId: r.branchId,
          actorUserId: r.actorUserId,
          actorRole: r.actorRole,
          terminalId: r.terminalId,
          action: r.action,
          entityType: r.entityType,
          entityId: r.entityId,
          metadata: r.metadataJson,
          ipAddress: r.ipAddress,
          timestampIso: r.createdAt.toISOString(),
        }));

        const verification = verifyAuditChain(entries);
        return {
          ...verification,
          firstSeq: rows[0] ? Number(rows[0].seq) : null,
          lastSeq: rows.length > 0 ? Number(rows[rows.length - 1]!.seq) : null,
          verifiedAt: new Date().toISOString(),
        };
      },
    );
  }
}
