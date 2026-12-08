import type { Request } from 'express';
import type { Role } from '@chick-city/shared';

export interface BranchRoleClaim {
  branchId: string;
  branchCode: string;
  branchName: string;
  role: Role;
  isDefault: boolean;
}

export interface AccessTokenClaims {
  sub: string;
  orgId: string;
  email: string;
  fullName: string;
  mfaEnabled: boolean;
  terminalId?: string;
  branchRoles: BranchRoleClaim[];
}

export interface AuthenticatedPrincipal {
  userId: string;
  organizationId: string;
  email: string;
  fullName: string;
  mfaEnabled: boolean;
  terminalId: string | null;
  branchRoles: BranchRoleClaim[];
  assignedBranchIds: string[];
  activeBranchId: string;
  activeRole: Role;
  bypassBranchScope: boolean;
}

export interface RequestWithAuth extends Request {
  user?: AuthenticatedPrincipal;
}
