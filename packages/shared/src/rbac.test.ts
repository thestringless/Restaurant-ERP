import { describe, expect, it } from 'vitest';
import { evaluateAbacPolicy, hasPermission, ROLES } from './rbac.js';

describe('RBAC & ABAC policy matrix', () => {
  it('defines all 9 Chick City ERP roles with expected base permissions', () => {
    expect(ROLES).toHaveLength(9);
    expect(hasPermission('OWNER', 'branch:manage')).toBe(true);
    expect(hasPermission('OWNER', 'audit:verify')).toBe(true);
    expect(hasPermission('BRANCH_MANAGER', 'staff:manage')).toBe(true);
    expect(hasPermission('BRANCH_MANAGER', 'branch:manage')).toBe(false);
    expect(hasPermission('CASHIER', 'pos:order:create')).toBe(true);
    expect(hasPermission('CASHIER', 'invoice:void')).toBe(false);
    expect(hasPermission('WAITER', 'kot:send')).toBe(true);
    expect(hasPermission('WAITER', 'invoice:create')).toBe(false);
    expect(hasPermission('MAINTENANCE_TECH', 'work_order:manage')).toBe(true);
  });

  it('enforces dual-control ABAC thresholds', () => {
    // Cashier <= 5% discount allowed
    expect(
      evaluateAbacPolicy({
        policy: 'POS_DISCOUNT',
        role: 'CASHIER',
        discountBps: 500,
      }).allowed,
    ).toBe(true);

    // Cashier > 5% discount blocked without Manager PIN
    const highDiscountBlocked = evaluateAbacPolicy({
      policy: 'POS_DISCOUNT',
      role: 'CASHIER',
      discountBps: 1000,
      hasManagerPinOverride: false,
    });
    expect(highDiscountBlocked.allowed).toBe(false);
    expect(highDiscountBlocked.requiredApproverRole).toBe('BRANCH_MANAGER');

    // Cashier > 5% discount allowed WITH Manager PIN
    expect(
      evaluateAbacPolicy({
        policy: 'POS_DISCOUNT',
        role: 'CASHIER',
        discountBps: 1000,
        hasManagerPinOverride: true,
      }).allowed,
    ).toBe(true);

    // Post-bill void/refund requires reason code + manager approval
    expect(
      evaluateAbacPolicy({
        policy: 'INVOICE_VOID_OR_REFUND',
        role: 'BRANCH_MANAGER',
        reasonCode: '',
      }).allowed,
    ).toBe(false);
    expect(
      evaluateAbacPolicy({
        policy: 'INVOICE_VOID_OR_REFUND',
        role: 'CASHIER',
        reasonCode: 'CUSTOMER_CANCELLED',
        hasManagerPinOverride: true,
      }).allowed,
    ).toBe(true);

    // PO > ₹25,000 requires Owner
    expect(
      evaluateAbacPolicy({
        policy: 'PO_APPROVAL',
        role: 'BRANCH_MANAGER',
        totalPaise: 2_600_000,
      }).allowed,
    ).toBe(false);
    expect(
      evaluateAbacPolicy({
        policy: 'PO_APPROVAL',
        role: 'OWNER',
        totalPaise: 2_600_000,
      }).allowed,
    ).toBe(true);

    // Cash closing variance > ₹100 requires manager override
    expect(
      evaluateAbacPolicy({
        policy: 'CASH_CLOSING_VARIANCE',
        role: 'CASHIER',
        absVariancePaise: 25_000,
      }).allowed,
    ).toBe(false);
  });
});
