import type { Prisma, PrismaClient } from '@prisma/client';

export interface TenantContextOptions {
  orgId: string;
  branchIds: string[];
  actorUserId?: string | null;
  bypassBranchScope?: boolean;
}

export async function withTenantContext<T>(
  prisma: PrismaClient,
  ctx: TenantContextOptions,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.auth_lookup', 'false', true)`;
    await tx.$executeRaw`SELECT set_config('app.org_id', ${ctx.orgId}, true)`;
    await tx.$executeRaw`SELECT set_config('app.branch_ids', ${ctx.branchIds.join(',')}, true)`;
    await tx.$executeRaw`SELECT set_config('app.actor_user_id', ${ctx.actorUserId ?? ''}, true)`;
    await tx.$executeRaw`SELECT set_config('app.bypass_branch_scope', ${ctx.bypassBranchScope ? 'true' : 'false'}, true)`;
    return fn(tx);
  });
}

export async function withAuthLookupContext<T>(
  prisma: PrismaClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.auth_lookup', 'true', true)`;
    await tx.$executeRaw`SELECT set_config('app.org_id', '', true)`;
    await tx.$executeRaw`SELECT set_config('app.branch_ids', '', true)`;
    await tx.$executeRaw`SELECT set_config('app.actor_user_id', '', true)`;
    await tx.$executeRaw`SELECT set_config('app.bypass_branch_scope', 'false', true)`;
    return fn(tx);
  });
}
