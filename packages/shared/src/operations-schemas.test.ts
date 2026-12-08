import { describe, expect, it } from 'vitest';
import {
  computeNetPayrollPaise,
  computeUtilitySpikePct,
  computeWorkOrderSlaDueAt,
  createOperatingExpenseSchema,
  createUtilityBillSchema,
} from './operations-schemas.js';

describe('Phase 4 operations, utility spike, payroll & work-order contracts', () => {
  it('computes utility spike percentages cleanly above the 20% alert threshold', () => {
    const normal = computeUtilitySpikePct(44_000_00, [40_000_00, 42_000_00, 44_000_00]);
    expect(normal.trailingAvgPaise).toBe(42_000_00);
    expect(normal.spikePct).toBe(5);
    expect(normal.isSpike).toBe(false);

    const spiked = computeUtilitySpikePct(62_000_00, [40_000_00, 42_000_00, 44_000_00]);
    expect(spiked.spikePct).toBe(48);
    expect(spiked.isSpike).toBe(true);
  });

  it('computes exact integer payroll totals and work-order SLA timestamps', () => {
    const payroll = computeNetPayrollPaise({
      baseSalaryPaise: 2_400_000, // ₹24,000
      overtimeHours: 10,
      overtimeRatePerHourPaise: 20_000, // ₹200/hr
      bonusPaise: 100_000, // ₹1,000
      advancesDeductedPaise: 300_000, // ₹3,000
      otherDeductionsPaise: 50_000, // ₹500
    });
    expect(payroll.overtimePayPaise).toBe(200_000);
    expect(payroll.grossPayPaise).toBe(2_700_000);
    expect(payroll.totalDeductionsPaise).toBe(350_000);
    expect(payroll.netPayablePaise).toBe(2_350_000);

    const created = new Date('2026-11-24T10:00:00.000Z');
    const due = computeWorkOrderSlaDueAt(created, 'CRITICAL');
    expect(due.toISOString()).toBe('2026-11-24T14:00:00.000Z');
  });

  it('validates operating expenses and utility bill schemas', () => {
    const exp = createOperatingExpenseSchema.parse({
      category: 'CLEANING_HYGIENE',
      vendorName: 'CleanCraft Kerala',
      description: 'Deep fryer degreaser drums',
      expenseDate: '2026-11-24',
      amountPaise: 450_000,
    });
    expect(exp.taxPaise).toBe(0);

    const bill = createUtilityBillSchema.parse({
      utilityType: 'ELECTRICITY',
      providerName: 'KSEB Thrissur',
      billReference: 'KSEB-2026-11',
      billingMonth: '2026-11',
      dueDate: '2026-12-05',
      unitsConsumed: 5120,
      amountPaise: 6_200_000,
    });
    expect(bill.utilityType).toBe('ELECTRICITY');
  });
});
