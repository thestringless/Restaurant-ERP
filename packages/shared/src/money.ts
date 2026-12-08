/**
 * Monetary and GST calculation utilities using integer paise to prevent
 * floating-point rounding drift across POS, GST invoicing, and aggregators.
 */

export interface GstBreakdownInput {
  /** Taxable base amount in integer paise (after item-level discounts). */
  taxablePaise: number;
  /** GST rate in basis points (e.g., 500 = 5%, 1200 = 12%, 1800 = 18%). */
  gstRateBps: number;
  /** True for IGST (inter-state supply), false for CGST + SGST split. */
  isInterState?: boolean;
  /** Whether final payable amount rounds to nearest whole rupee (100 paise). */
  roundToNearestRupee?: boolean;
}

export interface GstBreakdownResult {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
  grandTotalPaise: number;
  roundOffPaise: number;
  payablePaise: number;
}

export function assertSafeIntegerPaise(value: number, label = 'amountPaise'): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer in paise, received: ${value}`);
  }
}

export function rupeesToPaise(rupees: number | string): number {
  const normalized = typeof rupees === 'number' ? rupees.toFixed(2) : rupees.trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(normalized)) {
    throw new RangeError(`Invalid INR rupee amount: "${rupees}"`);
  }
  const negative = normalized.startsWith('-');
  const unsigned = negative ? normalized.slice(1) : normalized;
  const [wholePart = '0', fracPart = ''] = unsigned.split('.');
  const paise = Number(wholePart) * 100 + Number(fracPart.padEnd(2, '0'));
  return negative ? -paise : paise;
}

export function paiseToRupees(paise: number): number {
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError(`paise must be a safe integer, received: ${paise}`);
  }
  return paise / 100;
}

export function formatINR(paise: number, options?: { showPaise?: boolean }): string {
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError(`paise must be a safe integer, received: ${paise}`);
  }
  const showPaise = options?.showPaise ?? paise % 100 !== 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: showPaise ? 2 : 0,
    maximumFractionDigits: showPaise ? 2 : 0,
  }).format(paise / 100);
}

export function calculateGstBreakdown(input: GstBreakdownInput): GstBreakdownResult {
  assertSafeIntegerPaise(input.taxablePaise, 'taxablePaise');
  if (!Number.isSafeInteger(input.gstRateBps) || input.gstRateBps < 0 || input.gstRateBps > 4000) {
    throw new RangeError(`gstRateBps must be between 0 and 4000, received: ${input.gstRateBps}`);
  }

  const isInterState = input.isInterState ?? false;
  const roundToRupee = input.roundToNearestRupee ?? true;

  if (isInterState) {
    const igstPaise = Math.round((input.taxablePaise * input.gstRateBps) / 10_000);
    const grandTotalPaise = input.taxablePaise + igstPaise;
    const payablePaise = roundToRupee ? Math.round(grandTotalPaise / 100) * 100 : grandTotalPaise;
    return {
      taxablePaise: input.taxablePaise,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise,
      totalTaxPaise: igstPaise,
      grandTotalPaise,
      roundOffPaise: payablePaise - grandTotalPaise,
      payablePaise,
    };
  }

  // Split half-rate independently to keep CGST === SGST cleanly on standard slabs
  const halfRateBps = input.gstRateBps / 2;
  const cgstPaise = Math.round((input.taxablePaise * halfRateBps) / 10_000);
  const sgstPaise = Math.round((input.taxablePaise * halfRateBps) / 10_000);
  const totalTaxPaise = cgstPaise + sgstPaise;
  const grandTotalPaise = input.taxablePaise + totalTaxPaise;
  const payablePaise = roundToRupee ? Math.round(grandTotalPaise / 100) * 100 : grandTotalPaise;

  return {
    taxablePaise: input.taxablePaise,
    cgstPaise,
    sgstPaise,
    igstPaise: 0,
    totalTaxPaise,
    grandTotalPaise,
    roundOffPaise: payablePaise - grandTotalPaise,
    payablePaise,
  };
}

/** Standard circulating INR note/coin denominations expressed in whole rupees. */
export const INR_DENOMINATIONS = [500, 200, 100, 50, 20, 10, 5, 2, 1] as const;

export type InrDenomination = (typeof INR_DENOMINATIONS)[number];

/**
 * Returns Indian Financial Year short code (Apr 1 – Mar 31 in Asia/Kolkata IST),
 * e.g. '26-27' for dates between 2026-04-01 and 2027-03-31 IST.
 */
export function getIndianFinancialYearCode(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(date);

  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  if (!Number.isSafeInteger(year) || !Number.isSafeInteger(month)) {
    throw new RangeError('Unable to resolve IST date components for FY code');
  }

  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  return `${String(startYear % 100).padStart(2, '0')}-${String(endYear % 100).padStart(2, '0')}`;
}

/**
 * Returns the YYYY-MM-DD business date string in Asia/Kolkata (IST).
 */
export function getIstBusinessDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Computes exact integer paise from an INR denomination count map plus optional loose coins in paise.
 */
export function sumCashDenominations(
  counts: Partial<Record<string, number>>,
  coinsPaise = 0,
): number {
  assertSafeIntegerPaise(coinsPaise, 'coinsPaise');
  const allowed = new Set<number>(INR_DENOMINATIONS);
  let totalPaise = coinsPaise;

  for (const [key, rawCount] of Object.entries(counts)) {
    const rupeeValue = Number(key);
    if (!Number.isSafeInteger(rupeeValue) || !allowed.has(rupeeValue)) {
      throw new RangeError(`Unsupported INR denomination key: "${key}"`);
    }
    const count = rawCount ?? 0;
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new RangeError(`Denomination count for ₹${key} must be a non-negative integer`);
    }
    totalPaise += rupeeValue * 100 * count;
  }

  assertSafeIntegerPaise(totalPaise, 'totalDenominationPaise');
  return totalPaise;
}
