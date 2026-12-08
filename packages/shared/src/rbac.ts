export const ROLES = [
  'OWNER',
  'BRANCH_MANAGER',
  'ACCOUNTANT',
  'CASHIER',
  'WAITER',
  'KITCHEN_STAFF',
  'STORE_KEEPER',
  'MAINTENANCE_TECH',
  'DELIVERY_RIDER',
] as const;

export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'org:read',
  'branch:read',
  'branch:manage',
  'staff:read',
  'staff:manage',
  'terminal:manage',
  'menu:manage',
  'table:manage',
  'pos:order:create',
  'pos:discount:apply',
  'kot:send',
  'kot:void',
  'invoice:create',
  'invoice:void',
  'refund:approve',
  'closing:submit',
  'closing:approve',
  'inventory:read',
  'inventory:adjust',
  'po:create',
  'po:approve',
  'expense:create',
  'expense:approve',
  'utility:manage',
  'equipment:manage',
  'work_order:manage',
  'aggregator:manage',
  'report:sales:read',
  'report:pnl:read',
  'audit:read',
  'audit:verify',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ALL_PERMISSIONS = new Set<Permission>(PERMISSIONS);

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  OWNER: ALL_PERMISSIONS,
  BRANCH_MANAGER: new Set<Permission>([
    'org:read',
    'branch:read',
    'staff:read',
    'staff:manage',
    'terminal:manage',
    'menu:manage',
    'table:manage',
    'pos:order:create',
    'pos:discount:apply',
    'kot:send',
    'kot:void',
    'invoice:create',
    'invoice:void',
    'refund:approve',
    'closing:submit',
    'closing:approve',
    'inventory:read',
    'inventory:adjust',
    'po:create',
    'po:approve',
    'expense:create',
    'expense:approve',
    'utility:manage',
    'equipment:manage',
    'work_order:manage',
    'aggregator:manage',
    'report:sales:read',
    'report:pnl:read',
    'audit:read',
    'audit:verify',
  ]),
  ACCOUNTANT: new Set<Permission>([
    'org:read',
    'branch:read',
    'staff:read',
    'closing:approve',
    'inventory:read',
    'po:approve',
    'expense:create',
    'expense:approve',
    'utility:manage',
    'report:sales:read',
    'report:pnl:read',
    'audit:read',
    'audit:verify',
  ]),
  CASHIER: new Set<Permission>([
    'branch:read',
    'pos:order:create',
    'pos:discount:apply',
    'kot:send',
    'invoice:create',
    'closing:submit',
    'aggregator:manage',
    'report:sales:read',
  ]),
  WAITER: new Set<Permission>(['branch:read', 'pos:order:create', 'kot:send']),
  KITCHEN_STAFF: new Set<Permission>(['branch:read', 'kot:send']),
  STORE_KEEPER: new Set<Permission>([
    'branch:read',
    'inventory:read',
    'inventory:adjust',
    'po:create',
    'expense:create',
  ]),
  MAINTENANCE_TECH: new Set<Permission>([
    'branch:read',
    'equipment:manage',
    'work_order:manage',
    'utility:manage',
  ]),
  DELIVERY_RIDER: new Set<Permission>(['branch:read']),
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function getPermissionsForRole(role: Role): Permission[] {
  return Array.from(ROLE_PERMISSIONS[role] ?? []);
}

export const ABAC_THRESHOLDS = {
  CASHIER_MAX_DISCOUNT_BPS: 500, // 5%
  MANAGER_PO_APPROVAL_LIMIT_PAISE: 2_500_000, // ₹25,000
  MAX_SELF_CLOSING_VARIANCE_PAISE: 10_000, // ₹100
} as const;

export type AbacEvaluationInput =
  | {
      policy: 'POS_DISCOUNT';
      role: Role;
      discountBps: number;
      hasManagerPinOverride?: boolean;
    }
  | {
      policy: 'INVOICE_VOID_OR_REFUND';
      role: Role;
      reasonCode?: string;
      hasManagerPinOverride?: boolean;
    }
  | {
      policy: 'PO_APPROVAL';
      role: Role;
      totalPaise: number;
    }
  | {
      policy: 'CASH_CLOSING_VARIANCE';
      role: Role;
      absVariancePaise: number;
      hasManagerPinOverride?: boolean;
    };

export interface AbacEvaluationResult {
  allowed: boolean;
  requiresDualControl: boolean;
  requiredApproverRole?: 'BRANCH_MANAGER' | 'OWNER';
  reason: string;
}

export function evaluateAbacPolicy(input: AbacEvaluationInput): AbacEvaluationResult {
  switch (input.policy) {
    case 'POS_DISCOUNT': {
      if (input.role === 'OWNER' || input.role === 'BRANCH_MANAGER') {
        return {
          allowed: true,
          requiresDualControl: false,
          reason: 'Manager/Owner role is authorized for full discount control.',
        };
      }
      if (input.role !== 'CASHIER') {
        return {
          allowed: false,
          requiresDualControl: true,
          requiredApproverRole: 'BRANCH_MANAGER',
          reason: `Role ${input.role} is not allowed to apply POS discounts.`,
        };
      }
      if (input.discountBps <= ABAC_THRESHOLDS.CASHIER_MAX_DISCOUNT_BPS) {
        return {
          allowed: true,
          requiresDualControl: false,
          reason: 'Discount within 5% cashier threshold.',
        };
      }
      if (input.hasManagerPinOverride) {
        return {
          allowed: true,
          requiresDualControl: true,
          requiredApproverRole: 'BRANCH_MANAGER',
          reason: 'Discount above 5% approved via Manager PIN dual control.',
        };
      }
      return {
        allowed: false,
        requiresDualControl: true,
        requiredApproverRole: 'BRANCH_MANAGER',
        reason: 'Discounts above 5% require live Manager PIN override.',
      };
    }

    case 'INVOICE_VOID_OR_REFUND': {
      if (!input.reasonCode || input.reasonCode.trim().length < 3) {
        return {
          allowed: false,
          requiresDualControl: true,
          requiredApproverRole: 'BRANCH_MANAGER',
          reason: 'Post-bill void or refund requires a mandatory reason code.',
        };
      }
      if (input.role === 'OWNER' || input.role === 'BRANCH_MANAGER' || input.hasManagerPinOverride) {
        return {
          allowed: true,
          requiresDualControl: true,
          requiredApproverRole: 'BRANCH_MANAGER',
          reason: 'Void/refund authorized with reason code and manager approval.',
        };
      }
      return {
        allowed: false,
        requiresDualControl: true,
        requiredApproverRole: 'BRANCH_MANAGER',
        reason: 'Post-bill void/refund requires live Manager PIN or Owner approval.',
      };
    }

    case 'PO_APPROVAL': {
      if (input.role === 'OWNER') {
        return {
          allowed: true,
          requiresDualControl: false,
          reason: 'Owner is authorized for any Purchase Order amount.',
        };
      }
      if (
        (input.role === 'BRANCH_MANAGER' || input.role === 'ACCOUNTANT') &&
        input.totalPaise <= ABAC_THRESHOLDS.MANAGER_PO_APPROVAL_LIMIT_PAISE
      ) {
        return {
          allowed: true,
          requiresDualControl: false,
          reason: 'PO total within ₹25,000 manager/accountant limit.',
        };
      }
      return {
        allowed: false,
        requiresDualControl: true,
        requiredApproverRole: 'OWNER',
        reason: 'Purchase Orders above ₹25,000 require Owner MFA approval.',
      };
    }

    case 'CASH_CLOSING_VARIANCE': {
      if (input.absVariancePaise <= ABAC_THRESHOLDS.MAX_SELF_CLOSING_VARIANCE_PAISE) {
        return {
          allowed: true,
          requiresDualControl: false,
          reason: 'Cash variance within ₹100 tolerance.',
        };
      }
      if (input.role === 'OWNER' || input.role === 'BRANCH_MANAGER' || input.hasManagerPinOverride) {
        return {
          allowed: true,
          requiresDualControl: true,
          requiredApproverRole: 'BRANCH_MANAGER',
          reason: 'Cash variance above ₹100 acknowledged by Manager/Owner.',
        };
      }
      return {
        allowed: false,
        requiresDualControl: true,
        requiredApproverRole: 'BRANCH_MANAGER',
        reason: 'Cash variance exceeding ₹100 requires Manager PIN sign-off.',
      };
    }
  }
}
