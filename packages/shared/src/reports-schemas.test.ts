import { describe, expect, it } from 'vitest';
import {
  buildSafeCsv,
  classifyMenuEngineeringMatrix,
  computeProfitAndLossSummary,
  computeRevPashPaise,
  getIstDateParts,
  resolveIstReportDateRange,
} from './reports-schemas.js';

describe('Phase 6 analytics, RevPASH, P&L & safe CSV helpers', () => {
  it('resolves IST date range boundaries cleanly across presets', () => {
    const fixedNow = new Date('2026-11-24T14:30:00.000Z'); // 20:00 IST on 2026-11-24
    const todayRange = resolveIstReportDateRange({ preset: 'TODAY', now: fixedNow });
    expect(todayRange.fromDate).toBe('2026-11-24');
    expect(todayRange.toDate).toBe('2026-11-24');
    expect(todayRange.dayCount).toBe(1);
    expect(todayRange.months).toEqual(['2026-11']);

    const monthRange = resolveIstReportDateRange({ preset: 'THIS_MONTH', now: fixedNow });
    expect(monthRange.fromDate).toBe('2026-11-01');
    expect(monthRange.toDate).toBe('2026-11-24');
    expect(monthRange.dayCount).toBe(24);

    const parts = getIstDateParts(fixedNow);
    expect(parts.businessDate).toBe('2026-11-24');
    expect(parts.hourIst).toBe(20);
    expect(parts.dayName).toBe('Tue');
  });

  it('classifies Menu Engineering matrix into STAR, PLOWHORSE, PUZZLE, DOG', () => {
    const matrix = classifyMenuEngineeringMatrix([
      {
        menuItemId: '1',
        sku: 'STAR-1',
        itemName: 'Classic Broasted',
        categoryName: 'Broasted',
        kitchenStation: 'GRILL',
        quantitySold: 50,
        revenuePaise: 1_500_000,
        estimatedCogsPaise: 450_000, // high qty, high profit/unit (₹210)
      },
      {
        menuItemId: '2',
        sku: 'PLOW-1',
        itemName: 'Kuboos',
        categoryName: 'Breads',
        kitchenStation: 'TANDOOR',
        quantitySold: 60,
        revenuePaise: 240_000,
        estimatedCogsPaise: 120_000, // high qty, low profit/unit (₹20)
      },
      {
        menuItemId: '3',
        sku: 'PUZ-1',
        itemName: 'Full Family Alfaham Platter',
        categoryName: 'Grill',
        kitchenStation: 'TANDOOR',
        quantitySold: 8,
        revenuePaise: 720_000,
        estimatedCogsPaise: 200_000, // low qty, high profit/unit (₹650)
      },
      {
        menuItemId: '4',
        sku: 'DOG-1',
        itemName: 'Plain Soda',
        categoryName: 'Beverages',
        kitchenStation: 'BEVERAGES',
        quantitySold: 5,
        revenuePaise: 25_000,
        estimatedCogsPaise: 15_000, // low qty, low profit/unit (₹20)
      },
    ]);

    expect(matrix.find((m) => m.sku === 'STAR-1')?.quadrant).toBe('STAR');
    expect(matrix.find((m) => m.sku === 'PLOW-1')?.quadrant).toBe('PLOWHORSE');
    expect(matrix.find((m) => m.sku === 'PUZ-1')?.quadrant).toBe('PUZZLE');
    expect(matrix.find((m) => m.sku === 'DOG-1')?.quadrant).toBe('DOG');
  });

  it('computes RevPASH and Profit & Loss integer paise identities', () => {
    const rev = computeRevPashPaise({
      dineInRevenuePaise: 1_200_000, // ₹12,000
      totalSeats: 50,
      operatingHoursPerDay: 12,
      dayCount: 2,
    });
    expect(rev.availableSeatHours).toBe(1200);
    expect(rev.revPashPaise).toBe(1000); // ₹10.00 / seat-hr

    const pnl = computeProfitAndLossSummary({
      grossInvoicedExTaxPaise: 1_050_000,
      discountsPaise: 50_000,
      creditNotesExTaxPaise: 20_000, // netSales = 980_000
      bomAndLedgerCogsPaise: 300_000,
      wastageCostPaise: 20_000, // totalCogs = 320_000 -> grossProfit = 660_000
      aggregatorCommissionPaise: 50_000,
      aggregatorCommissionGstPaise: 9_000, // totalAgg = 59_000
      operatingExpensesPaise: 100_000,
      drawerExpensesPaise: 10_000,
      utilitiesPaise: 80_000,
      payrollPaise: 150_000,
      equipmentMaintenancePaise: 15_000, // totalOpex = 355_000 -> operatingProfit = 246_000
    });

    expect(pnl.netSalesPaise).toBe(980_000);
    expect(pnl.totalCogsPaise).toBe(320_000);
    expect(pnl.grossProfitPaise).toBe(660_000);
    expect(pnl.totalAggregatorCostPaise).toBe(59_000);
    expect(pnl.totalOpexPaise).toBe(355_000);
    expect(pnl.operatingProfitPaise).toBe(246_000);
  });

  it('escapes formula injection and quotes commas/newlines cleanly in CSV exports', () => {
    const csv = buildSafeCsv(
      ['Invoice', 'Customer', 'Taxable'],
      [
        ['INV-001', '=CMD("calc")', 50000],
        ['INV-002', '+SUM(A1:A2)', -200],
        ['INV-003', 'Arjun, Menon', 1000],
      ],
    );
    const lines = csv.split('\r\n');
    expect(lines[1]).toBe(`INV-001,"'=CMD(""calc"")",50000`);
    expect(lines[2]).toBe(`INV-002,'+SUM(A1:A2),-200`);
    expect(lines[3]).toBe('INV-003,"Arjun, Menon",1000');
  });
});
