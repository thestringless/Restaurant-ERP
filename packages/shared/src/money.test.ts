import { describe, expect, it } from 'vitest';
import {
  calculateGstBreakdown,
  formatINR,
  getIndianFinancialYearCode,
  getIstBusinessDate,
  paiseToRupees,
  rupeesToPaise,
  sumCashDenominations,
} from './money.js';

describe('money utilities', () => {
  it('converts rupees to exact integer paise without floating-point drift', () => {
    expect(rupeesToPaise('19.99')).toBe(1999);
    expect(rupeesToPaise(263.5)).toBe(26350);
    expect(rupeesToPaise(0.1) + rupeesToPaise(0.2)).toBe(30);
    expect(paiseToRupees(3842000)).toBe(38420);
  });

  it('formats Indian Rupees cleanly', () => {
    expect(formatINR(3842000)).toBe('₹38,420');
    expect(formatINR(3842050)).toBe('₹38,420.50');
  });

  it('splits 5% intra-state GST into equal CGST and SGST with rupee round-off', () => {
    const res = calculateGstBreakdown({
      taxablePaise: 50_000, // ₹500
      gstRateBps: 500, // 5%
      isInterState: false,
      roundToNearestRupee: true,
    });
    expect(res.cgstPaise).toBe(1250);
    expect(res.sgstPaise).toBe(1250);
    expect(res.igstPaise).toBe(0);
    expect(res.totalTaxPaise).toBe(2500);
    expect(res.grandTotalPaise).toBe(52500);
    expect(res.roundOffPaise).toBe(0);
    expect(res.payablePaise).toBe(52500);
  });

  it('handles odd-paise round-off and IGST calculation accurately', () => {
    const intra = calculateGstBreakdown({
      taxablePaise: 12_345, // ₹123.45
      gstRateBps: 500,
    });
    expect(intra.cgstPaise).toBe(309);
    expect(intra.sgstPaise).toBe(309);
    expect(intra.grandTotalPaise).toBe(12963);
    expect(intra.payablePaise).toBe(13000);
    expect(intra.roundOffPaise).toBe(37);

    const inter = calculateGstBreakdown({
      taxablePaise: 100_000,
      gstRateBps: 1800,
      isInterState: true,
    });
    expect(inter.cgstPaise).toBe(0);
    expect(inter.sgstPaise).toBe(0);
    expect(inter.igstPaise).toBe(18_000);
    expect(inter.payablePaise).toBe(118_000);
  });

  it('computes Indian Financial Year (Apr 1 - Mar 31 IST) and cash denominations in paise', () => {
    // 2026-03-31 23:59:00 IST -> still FY 25-26
    expect(getIndianFinancialYearCode(new Date('2026-03-31T18:29:00.000Z'))).toBe('25-26');
    // 2026-04-01 00:00:00 IST -> rolls over to FY 26-27
    expect(getIndianFinancialYearCode(new Date('2026-03-31T18:30:00.000Z'))).toBe('26-27');
    expect(getIstBusinessDate(new Date('2026-03-31T18:30:00.000Z'))).toBe('2026-04-01');

    const total = sumCashDenominations(
      {
        '500': 10,
        '200': 5,
        '100': 8,
        '50': 4,
        '20': 5,
        '10': 10,
      },
      500,
    );
    expect(total).toBe(720_500);
    expect(() => sumCashDenominations({ '999': 1 })).toThrow(/Unsupported INR denomination/);
  });
});
