import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, Role as DbRole, withAuthLookupContext, withTenantContext } from '@chick-city/database';
import {
  evaluateAbacPolicy,
  getPermissionsForRole,
  type AbacCheckInput,
  type LoginInput,
  type MfaVerifyChallengeInput,
  type PinLoginInput,
  type RegisterTerminalInput,
  type Role,
} from '@chick-city/shared';
import {
  buildOtpAuthUri,
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  generateOpaqueToken,
  generateTotpSecret,
  sha256Hex,
  verifyPassword,
  verifyPin,
  verifyTotpCode,
  type SecretEnvelope,
} from '@chick-city/shared/crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.module';
import { RateLimitService } from '../../common/services/rate-limit.service';
import type {
  AccessTokenClaims,
  AuthenticatedPrincipal,
  BranchRoleClaim,
} from '../../common/types/request-context';
import { AuditService } from '../audit/audit.service';

export interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RateLimitService) private readonly rateLimit: RateLimitService,
  ) {}

  private signAccessToken(claims: AccessTokenClaims): string {
    return jwt.sign(claims, env.jwtAccessSecret, {
      expiresIn: env.accessTokenTtlSec,
      issuer: 'chick-city-erp',
    });
  }

  private signMfaChallengeToken(userId: string, organizationId: string): string {
    return jwt.sign(
      { sub: userId, orgId: organizationId, purpose: 'mfa_challenge' },
      env.jwtMfaSecret,
      { expiresIn: 5 * 60, issuer: 'chick-city-erp' },
    );
  }

  private async issueSessionWithTx(
    tx: Prisma.TransactionClient,
    params: {
      user: {
        id: string;
        organizationId: string;
        email: string;
        fullName: string;
        mfaEnabled: boolean;
      };
      branchRoles: BranchRoleClaim[];
      terminalId?: string;
      familyId?: string;
      reqMeta: RequestMeta;
    },
  ) {
    const familyId = params.familyId ?? crypto.randomUUID();
    const rawRefreshToken = generateOpaqueToken(48);
    const refreshHash = sha256Hex(rawRefreshToken);
    const expiresAt = new Date(Date.now() + env.refreshTokenTtlDays * 24 * 60 * 60 * 1000);

    const refreshRow = await tx.refreshToken.create({
      data: {
        organizationId: params.user.organizationId,
        userId: params.user.id,
        familyId,
        tokenHash: refreshHash,
        expiresAt,
        userAgent: params.reqMeta.userAgent?.slice(0, 250) ?? null,
        ipAddress: params.reqMeta.ipAddress,
      },
    });

    await tx.user.update({
      where: { id: params.user.id },
      data: { lastLoginAt: new Date(), failedLoginCount: 0, lockedUntil: null },
    });

    const claims: AccessTokenClaims = {
      sub: params.user.id,
      orgId: params.user.organizationId,
      email: params.user.email,
      fullName: params.user.fullName,
      mfaEnabled: params.user.mfaEnabled,
      ...(params.terminalId ? { terminalId: params.terminalId } : {}),
      branchRoles: params.branchRoles,
    };

    const accessToken = this.signAccessToken(claims);
    const defaultBranch =
      params.branchRoles.find((r) => r.isDefault) ?? params.branchRoles[0]!;

    return {
      accessToken,
      rawRefreshToken,
      refreshTokenId: refreshRow.id,
      user: {
        id: params.user.id,
        organizationId: params.user.organizationId,
        email: params.user.email,
        fullName: params.user.fullName,
        mfaEnabled: params.user.mfaEnabled,
        branchRoles: params.branchRoles,
        activeBranchId: defaultBranch.branchId,
        activeRole: defaultBranch.role,
        permissions: getPermissionsForRole(defaultBranch.role),
      },
    };
  }

  async login(input: LoginInput, reqMeta: RequestMeta) {
    await this.rateLimit.consume(`login:${reqMeta.ipAddress ?? 'unknown'}:${input.email}`, 12, 60);

    const outcome = await withAuthLookupContext(this.prisma, async (tx) => {
      const user = await tx.user.findFirst({
        where: { email: input.email, isActive: true },
        include: {
          branchRoles: {
            include: { branch: { select: { id: true, code: true, name: true, isActive: true } } },
          },
        },
      });

      if (!user || user.branchRoles.length === 0) {
        return { kind: 'invalid' as const };
      }

      if (user.lockedUntil && user.lockedUntil > new Date()) {
        return { kind: 'locked' as const, lockedUntil: user.lockedUntil };
      }

      const validPassword = verifyPassword(input.password, user.passwordHash);
      if (!validPassword) {
        const nextCount = user.failedLoginCount + 1;
        const lockUntil =
          nextCount >= env.maxFailedLoginAttempts
            ? new Date(Date.now() + env.accountLockMinutes * 60 * 1000)
            : null;

        await tx.user.update({
          where: { id: user.id },
          data: { failedLoginCount: nextCount, lockedUntil: lockUntil },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: user.organizationId,
          branchId: user.branchRoles[0]?.branchId ?? null,
          actorUserId: user.id,
          actorRole: user.branchRoles[0]?.role ?? null,
          action: lockUntil ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_LOGIN_FAILED',
          entityType: 'User',
          entityId: user.id,
          metadata: { failedLoginCount: nextCount, locked: Boolean(lockUntil) },
          ipAddress: reqMeta.ipAddress,
        });

        return { kind: 'invalid' as const };
      }

      if (user.mfaEnabled) {
        await this.auditService.recordWithTx(tx, {
          organizationId: user.organizationId,
          branchId: user.branchRoles[0]?.branchId ?? null,
          actorUserId: user.id,
          actorRole: user.branchRoles[0]?.role ?? null,
          action: 'AUTH_MFA_CHALLENGE_ISSUED',
          entityType: 'User',
          entityId: user.id,
          metadata: { email: user.email },
          ipAddress: reqMeta.ipAddress,
        });

        return {
          kind: 'mfa_required' as const,
          mfaChallengeToken: this.signMfaChallengeToken(user.id, user.organizationId),
        };
      }

      const branchRoles: BranchRoleClaim[] = user.branchRoles
        .filter((br) => br.branch.isActive)
        .map((br) => ({
          branchId: br.branch.id,
          branchCode: br.branch.code,
          branchName: br.branch.name,
          role: br.role as Role,
          isDefault: br.isDefault,
        }));

      if (branchRoles.length === 0) {
        return { kind: 'invalid' as const };
      }

      const session = await this.issueSessionWithTx(tx, {
        user,
        branchRoles,
        reqMeta,
      });

      await this.auditService.recordWithTx(tx, {
        organizationId: user.organizationId,
        branchId: session.user.activeBranchId,
        actorUserId: user.id,
        actorRole: session.user.activeRole as DbRole,
        action: 'AUTH_LOGIN_SUCCESS',
        entityType: 'User',
        entityId: user.id,
        metadata: { method: 'password', email: user.email },
        ipAddress: reqMeta.ipAddress,
      });

      return { kind: 'authenticated' as const, session };
    });

    if (outcome.kind === 'locked') {
      throw new UnauthorizedException(
        'Account temporarily locked due to repeated failed attempts. Retry after 15 minutes.',
      );
    }
    if (outcome.kind === 'invalid') {
      throw new UnauthorizedException('Invalid email or password.');
    }
    if (outcome.kind === 'mfa_required') {
      return {
        mfaRequired: true,
        mfaChallengeToken: outcome.mfaChallengeToken,
      };
    }

    return {
      mfaRequired: false,
      ...outcome.session,
    };
  }

  async verifyMfaChallenge(input: MfaVerifyChallengeInput, reqMeta: RequestMeta) {
    await this.rateLimit.consume(`mfa:${reqMeta.ipAddress ?? 'unknown'}`, 10, 60);

    let decoded: { sub: string; orgId: string; purpose: string };
    try {
      decoded = jwt.verify(input.mfaChallengeToken, env.jwtMfaSecret) as {
        sub: string;
        orgId: string;
        purpose: string;
      };
    } catch {
      throw new UnauthorizedException('MFA challenge token is invalid or expired.');
    }
    if (decoded.purpose !== 'mfa_challenge') {
      throw new UnauthorizedException('Invalid MFA challenge token.');
    }

    const outcome = await withAuthLookupContext(this.prisma, async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: decoded.sub },
        include: {
          branchRoles: {
            include: { branch: { select: { id: true, code: true, name: true, isActive: true } } },
          },
        },
      });

      if (!user || !user.isActive || !user.mfaEnabled || !user.mfaSecretEnvelope) {
        return { kind: 'invalid' as const };
      }

      const secret = decryptSecretEnvelope(
        user.mfaSecretEnvelope as unknown as SecretEnvelope,
        env.masterEncryptionKey,
      );
      if (!verifyTotpCode(secret, input.code, 1)) {
        await this.auditService.recordWithTx(tx, {
          organizationId: user.organizationId,
          branchId: user.branchRoles[0]?.branchId ?? null,
          actorUserId: user.id,
          actorRole: user.branchRoles[0]?.role ?? null,
          action: 'AUTH_MFA_FAILED',
          entityType: 'User',
          entityId: user.id,
          metadata: { email: user.email },
          ipAddress: reqMeta.ipAddress,
        });
        return { kind: 'invalid' as const };
      }

      const branchRoles: BranchRoleClaim[] = user.branchRoles
        .filter((br) => br.branch.isActive)
        .map((br) => ({
          branchId: br.branch.id,
          branchCode: br.branch.code,
          branchName: br.branch.name,
          role: br.role as Role,
          isDefault: br.isDefault,
        }));

      const session = await this.issueSessionWithTx(tx, {
        user,
        branchRoles,
        reqMeta,
      });

      await this.auditService.recordWithTx(tx, {
        organizationId: user.organizationId,
        branchId: session.user.activeBranchId,
        actorUserId: user.id,
        actorRole: session.user.activeRole as DbRole,
        action: 'AUTH_LOGIN_SUCCESS',
        entityType: 'User',
        entityId: user.id,
        metadata: { method: 'password+totp', email: user.email },
        ipAddress: reqMeta.ipAddress,
      });

      return { kind: 'authenticated' as const, session };
    });

    if (outcome.kind !== 'authenticated') {
      throw new UnauthorizedException('Invalid authenticator code.');
    }
    return outcome.session;
  }

  async setupMfa(principal: AuthenticatedPrincipal, ipAddress: string | null) {
    const secret = generateTotpSecret();
    const envelope = encryptSecretEnvelope(secret, env.masterEncryptionKey);

    await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        await tx.user.update({
          where: { id: principal.userId },
          data: {
            mfaSecretEnvelope: envelope as unknown as Prisma.InputJsonValue,
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          action: 'AUTH_MFA_SETUP_INITIATED',
          entityType: 'User',
          entityId: principal.userId,
          metadata: {},
          ipAddress,
        });
      },
    );

    return {
      secret,
      otpAuthUri: buildOtpAuthUri({
        issuer: 'Chick City ERP',
        accountName: principal.email,
        secret,
      }),
    };
  }

  async enableMfa(principal: AuthenticatedPrincipal, code: string, ipAddress: string | null) {
    const ok = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const user = await tx.user.findUnique({ where: { id: principal.userId } });
        if (!user || !user.mfaSecretEnvelope) {
          return false;
        }
        const secret = decryptSecretEnvelope(
          user.mfaSecretEnvelope as unknown as SecretEnvelope,
          env.masterEncryptionKey,
        );
        if (!verifyTotpCode(secret, code, 1)) {
          return false;
        }

        await tx.user.update({
          where: { id: principal.userId },
          data: { mfaEnabled: true },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          action: 'AUTH_MFA_ENABLED',
          entityType: 'User',
          entityId: principal.userId,
          metadata: { email: principal.email },
          ipAddress,
        });

        return true;
      },
    );

    if (!ok) {
      throw new UnauthorizedException('Invalid TOTP verification code. MFA not enabled.');
    }

    return { mfaEnabled: true };
  }

  async refresh(rawRefreshToken: string | undefined, reqMeta: RequestMeta) {
    await this.rateLimit.consume(`refresh:${reqMeta.ipAddress ?? 'unknown'}`, 30, 60);

    if (!rawRefreshToken) {
      throw new UnauthorizedException('Missing refresh token.');
    }

    const tokenHash = sha256Hex(rawRefreshToken);

    const outcome = await withAuthLookupContext(this.prisma, async (tx) => {
      const existing = await tx.refreshToken.findUnique({
        where: { tokenHash },
      });

      if (!existing) {
        return { kind: 'invalid' as const };
      }

      // Token reuse detection: revoke the ENTIRE token family and record security alert
      if (existing.revokedAt !== null || existing.replacedById !== null) {
        await tx.refreshToken.updateMany({
          where: { familyId: existing.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: existing.organizationId,
          actorUserId: existing.userId,
          action: 'SECURITY_TOKEN_REUSE_DETECTED',
          entityType: 'RefreshToken',
          entityId: existing.familyId,
          metadata: {
            tokenId: existing.id,
            familyId: existing.familyId,
          },
          ipAddress: reqMeta.ipAddress,
        });

        return { kind: 'reuse_detected' as const };
      }

      if (existing.expiresAt <= new Date()) {
        await tx.refreshToken.update({
          where: { id: existing.id },
          data: { revokedAt: new Date() },
        });
        return { kind: 'invalid' as const };
      }

      const user = await tx.user.findUnique({
        where: { id: existing.userId },
        include: {
          branchRoles: {
            include: { branch: { select: { id: true, code: true, name: true, isActive: true } } },
          },
        },
      });

      if (!user || !user.isActive) {
        return { kind: 'invalid' as const };
      }

      const branchRoles: BranchRoleClaim[] = user.branchRoles
        .filter((br) => br.branch.isActive)
        .map((br) => ({
          branchId: br.branch.id,
          branchCode: br.branch.code,
          branchName: br.branch.name,
          role: br.role as Role,
          isDefault: br.isDefault,
        }));

      if (branchRoles.length === 0) {
        return { kind: 'invalid' as const };
      }

      const session = await this.issueSessionWithTx(tx, {
        user,
        branchRoles,
        familyId: existing.familyId,
        reqMeta,
      });

      await tx.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date(), replacedById: session.refreshTokenId },
      });

      return { kind: 'ok' as const, session };
    });

    if (outcome.kind === 'reuse_detected') {
      throw new UnauthorizedException(
        'Refresh token reuse detected. Entire session family has been revoked.',
      );
    }
    if (outcome.kind !== 'ok') {
      throw new UnauthorizedException('Refresh session is invalid or expired.');
    }

    return outcome.session;
  }

  async logout(rawRefreshToken: string | undefined, reqMeta: RequestMeta): Promise<void> {
    if (!rawRefreshToken) return;
    const tokenHash = sha256Hex(rawRefreshToken);

    await withAuthLookupContext(this.prisma, async (tx) => {
      const existing = await tx.refreshToken.findUnique({ where: { tokenHash } });
      if (!existing) return;

      await tx.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await this.auditService.recordWithTx(tx, {
        organizationId: existing.organizationId,
        actorUserId: existing.userId,
        action: 'AUTH_LOGOUT',
        entityType: 'RefreshToken',
        entityId: existing.familyId,
        metadata: {},
        ipAddress: reqMeta.ipAddress,
      });
    });
  }

  async registerTerminal(
    principal: AuthenticatedPrincipal,
    input: RegisterTerminalInput,
    ipAddress: string | null,
  ) {
    if (!principal.bypassBranchScope && !principal.assignedBranchIds.includes(input.branchId)) {
      throw new ForbiddenException('Cannot register terminal for a branch outside your access.');
    }

    const rawTerminalToken = `cc_term_${generateOpaqueToken(24)}`;
    const tokenHash = sha256Hex(rawTerminalToken);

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
          const terminal = await tx.terminalDevice.create({
            data: {
              organizationId: principal.organizationId,
              branchId: input.branchId,
              name: input.name,
              deviceCode: input.deviceCode,
              tokenHash,
              registeredById: principal.userId,
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: input.branchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: terminal.id,
            action: 'TERMINAL_REGISTERED',
            entityType: 'TerminalDevice',
            entityId: terminal.id,
            metadata: { deviceCode: terminal.deviceCode, name: terminal.name },
            ipAddress,
          });

          return {
            terminal: {
              id: terminal.id,
              branchId: terminal.branchId,
              name: terminal.name,
              deviceCode: terminal.deviceCode,
              isActive: terminal.isActive,
              createdAt: terminal.createdAt.toISOString(),
            },
            rawTerminalToken,
          };
        },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Terminal device code "${input.deviceCode}" already exists.`);
      }
      throw err;
    }
  }

  async listTerminals(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const rows = await tx.terminalDevice.findMany({
          include: { branch: { select: { id: true, code: true, name: true } } },
          orderBy: { createdAt: 'desc' },
        });
        return rows.map((t) => ({
          id: t.id,
          branchId: t.branchId,
          branch: t.branch,
          name: t.name,
          deviceCode: t.deviceCode,
          isActive: t.isActive,
          lastSeenAt: t.lastSeenAt?.toISOString() ?? null,
          createdAt: t.createdAt.toISOString(),
        }));
      },
    );
  }

  async pinLogin(
    rawTerminalToken: string | undefined,
    input: PinLoginInput,
    reqMeta: RequestMeta,
  ) {
    await this.rateLimit.consume(
      `pin:${reqMeta.ipAddress ?? 'unknown'}:${input.branchId}`,
      15,
      60,
    );

    if (!rawTerminalToken) {
      throw new UnauthorizedException('Registered POS terminal token header (x-terminal-token) is required.');
    }

    const terminalHash = sha256Hex(rawTerminalToken.trim());

    const outcome = await withAuthLookupContext(this.prisma, async (tx) => {
      const terminal = await tx.terminalDevice.findUnique({
        where: { tokenHash: terminalHash },
      });

      if (!terminal || !terminal.isActive || terminal.branchId !== input.branchId) {
        return { kind: 'invalid_terminal' as const };
      }

      await tx.$executeRaw`SELECT set_config('app.org_id', ${terminal.organizationId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.branch_ids', ${terminal.branchId}, true)`;

      await tx.terminalDevice.update({
        where: { id: terminal.id },
        data: { lastSeenAt: new Date() },
      });

      const candidates = await tx.userBranchRole.findMany({
        where: {
          branchId: input.branchId,
          user: { isActive: true, pinHash: { not: null } },
        },
        include: {
          user: {
            include: {
              branchRoles: {
                include: {
                  branch: { select: { id: true, code: true, name: true, isActive: true } },
                },
              },
            },
          },
        },
      });

      const matched = candidates.find(
        (c) => c.user.pinHash && verifyPin(input.pin, c.user.pinHash),
      );

      if (!matched) {
        await this.auditService.recordWithTx(tx, {
          organizationId: terminal.organizationId,
          branchId: terminal.branchId,
          terminalId: terminal.id,
          action: 'AUTH_PIN_FAILED',
          entityType: 'TerminalDevice',
          entityId: terminal.id,
          metadata: { deviceCode: terminal.deviceCode },
          ipAddress: reqMeta.ipAddress,
        });
        return { kind: 'invalid_pin' as const };
      }

      const branchRoles: BranchRoleClaim[] = matched.user.branchRoles
        .filter((br) => br.branch.isActive)
        .map((br) => ({
          branchId: br.branch.id,
          branchCode: br.branch.code,
          branchName: br.branch.name,
          role: br.role as Role,
          isDefault: br.branchId === input.branchId,
        }));

      const session = await this.issueSessionWithTx(tx, {
        user: matched.user,
        branchRoles,
        terminalId: terminal.id,
        reqMeta,
      });

      await this.auditService.recordWithTx(tx, {
        organizationId: terminal.organizationId,
        branchId: terminal.branchId,
        actorUserId: matched.user.id,
        actorRole: matched.role,
        terminalId: terminal.id,
        action: 'AUTH_PIN_LOGIN_SUCCESS',
        entityType: 'TerminalDevice',
        entityId: terminal.id,
        metadata: { deviceCode: terminal.deviceCode, staffEmail: matched.user.email },
        ipAddress: reqMeta.ipAddress,
      });

      return { kind: 'ok' as const, session, terminalDeviceCode: terminal.deviceCode };
    });

    if (outcome.kind === 'invalid_terminal') {
      throw new UnauthorizedException('POS terminal is unrecognized, inactive, or bound to another branch.');
    }
    if (outcome.kind === 'invalid_pin') {
      throw new UnauthorizedException('Invalid 6-digit staff PIN for this branch.');
    }

    return {
      ...outcome.session,
      terminalDeviceCode: outcome.terminalDeviceCode,
    };
  }

  async evaluateAbac(principal: AuthenticatedPrincipal, input: AbacCheckInput) {
    const targetBranchId = input.branchId ?? principal.activeBranchId;
    let hasManagerPinOverride = false;
    let verifiedApproverName: string | null = null;

    if (input.managerPin) {
      const approver = await withAuthLookupContext(this.prisma, async (tx) => {
        const managers = await tx.userBranchRole.findMany({
          where: {
            organizationId: principal.organizationId,
            branchId: targetBranchId,
            role: { in: ['BRANCH_MANAGER', 'OWNER'] },
            user: { isActive: true, pinHash: { not: null } },
          },
          include: { user: { select: { id: true, fullName: true, pinHash: true } } },
        });
        return managers.find((m) => m.user.pinHash && verifyPin(input.managerPin!, m.user.pinHash));
      });
      if (approver) {
        hasManagerPinOverride = true;
        verifiedApproverName = approver.user.fullName;
      }
    }

    let evaluation;
    switch (input.policy) {
      case 'POS_DISCOUNT':
        evaluation = evaluateAbacPolicy({
          policy: 'POS_DISCOUNT',
          role: principal.activeRole,
          discountBps: input.discountBps ?? 0,
          hasManagerPinOverride,
        });
        break;
      case 'INVOICE_VOID_OR_REFUND':
        evaluation = evaluateAbacPolicy({
          policy: 'INVOICE_VOID_OR_REFUND',
          role: principal.activeRole,
          reasonCode: input.reasonCode,
          hasManagerPinOverride,
        });
        break;
      case 'PO_APPROVAL':
        evaluation = evaluateAbacPolicy({
          policy: 'PO_APPROVAL',
          role: principal.activeRole,
          totalPaise: input.totalPaise ?? 0,
        });
        break;
      case 'CASH_CLOSING_VARIANCE':
        evaluation = evaluateAbacPolicy({
          policy: 'CASH_CLOSING_VARIANCE',
          role: principal.activeRole,
          absVariancePaise: input.absVariancePaise ?? 0,
          hasManagerPinOverride,
        });
        break;
    }

    return {
      ...evaluation,
      evaluatedForRole: principal.activeRole,
      hasManagerPinOverride,
      verifiedApproverName,
    };
  }

  async getMe(principal: AuthenticatedPrincipal) {
    return {
      user: {
        id: principal.userId,
        organizationId: principal.organizationId,
        email: principal.email,
        fullName: principal.fullName,
        mfaEnabled: principal.mfaEnabled,
        terminalId: principal.terminalId,
        branchRoles: principal.branchRoles,
        activeBranchId: principal.activeBranchId,
        activeRole: principal.activeRole,
        permissions: getPermissionsForRole(principal.activeRole),
      },
    };
  }
}
