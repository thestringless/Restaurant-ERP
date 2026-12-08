import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import jwt from 'jsonwebtoken';
import { hasPermission, type Permission } from '@chick-city/shared';
import { env } from '../../config/env';
import { IS_PUBLIC_KEY, REQUIRED_PERMISSIONS_KEY } from '../decorators/auth.decorators';
import type { AccessTokenClaims, RequestWithAuth } from '../types/request-context';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<RequestWithAuth>();
    const authHeader = req.header('authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing bearer access token.');
    }

    const token = authHeader.slice(7).trim();
    let claims: AccessTokenClaims;
    try {
      claims = jwt.verify(token, env.jwtAccessSecret) as AccessTokenClaims;
    } catch {
      throw new UnauthorizedException('Access token is invalid or expired.');
    }

    if (!claims?.sub || !claims?.orgId || !Array.isArray(claims.branchRoles) || claims.branchRoles.length === 0) {
      throw new UnauthorizedException('Malformed access token claims.');
    }

    const isOwner = claims.branchRoles.some((r) => r.role === 'OWNER');
    const requestedBranchId = req.header('x-branch-id')?.trim();
    const assignedBranchIds = claims.branchRoles.map((r) => r.branchId);

    const defaultRole =
      claims.branchRoles.find((r) => r.isDefault) ?? claims.branchRoles[0]!;

    let activeBranchId = defaultRole.branchId;
    let activeRole = defaultRole.role;

    if (requestedBranchId) {
      const matched = claims.branchRoles.find((r) => r.branchId === requestedBranchId);
      if (matched) {
        activeBranchId = matched.branchId;
        activeRole = matched.role;
      } else if (isOwner && /^[0-9a-fA-F-]{36}$/.test(requestedBranchId)) {
        activeBranchId = requestedBranchId;
        activeRole = 'OWNER';
      } else {
        throw new ForbiddenException('You do not have access to the requested branch.');
      }
    }

    req.user = {
      userId: claims.sub,
      organizationId: claims.orgId,
      email: claims.email,
      fullName: claims.fullName,
      mfaEnabled: Boolean(claims.mfaEnabled),
      terminalId: claims.terminalId ?? null,
      branchRoles: claims.branchRoles,
      assignedBranchIds,
      activeBranchId,
      activeRole,
      bypassBranchScope: isOwner,
    };

    return true;
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Permission[]>(REQUIRED_PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const req = context.switchToHttp().getRequest<RequestWithAuth>();
    const principal = req.user;
    if (!principal) {
      throw new UnauthorizedException('Authentication required.');
    }

    const missing = required.filter((perm) => !hasPermission(principal.activeRole, perm));
    if (missing.length > 0) {
      throw new ForbiddenException(`Missing required permission: ${missing.join(', ')}`);
    }
    return true;
  }
}
