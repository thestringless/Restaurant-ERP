import { z } from 'zod';
import { assertSafeIntegerPaise, getIstBusinessDate } from './money.js';

export const REPORT_PERIOD_PRESETS = [
  'TODAY',
  'YESTERDAY',
  'LAST_7_DAYS',
  'THIS_MONTH',
  'LAST_30_DAYS',
  'CUSTOM',
] as const;
export type ReportPeriodPreset = (typeof REPORT_PERIOD_PRESETS)[number];

export const MENU_ENGINEERING_QUADRANTS = ['STAR', 'PLOWHORSE', 'PUZZLE', 'DOG'] as const;
export type MenuEngineeringQuadrant = (typeof MENU_ENGINEERING_QUADRANTS)[number];

export const IST_WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const reportDateRangeQuerySchema = z.object({
  preset: z.enum(REPORT_PERIOD_PRESETS).default('LAST_30_DAYS'),
  from: z.string().trim().regex(DATE_RE, 'from must be YYYY-MM-DD').optional(),
  to: z.string().trim().regex(DATE_RE, 'to must be YYYY-MM-DD').optional(),
  operatingHoursPerDay: z.coerce.number().int().min(1).max(24).default(12),
  export: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => v === true || v === 'true'),
});

export type ReportDateRangeQuery = z.infer<typeof reportDateRangeQuerySchema>;

function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return utc.toISOString().slice(0, 10);
}

function enumerateDatesYmd(fromDate: string, toDate: string): string[] {
  const dates: string[] = [];
  let cursor = fromDate;
  while (cursor <= toDate && dates.length < 366) {
    dates.push(cursor);
    cursor = addDaysYmd(cursor, 1);
  }
  return dates;
}

export interface ResolvedReportDateRange {
  preset: ReportPeriodPreset;
  fromDate: string;
  toDate: string;
  startUtc: Date;
  endUtc: Date;
  dayCount: number;
  dates: string[];
  months: string[];
}

export function resolveIstReportDateRange(input: {
  preset?: ReportPeriodPreset;
  from?: string;
  to?: string;
  now?: Date;
}): ResolvedReportDateRange {
  const preset = input.preset ?? 'LAST_30_DAYS';
  const todayIst = getIstBusinessDate(input.now ?? new Date());

  let fromDate: string;
  let toDate: string;

  switch (preset) {
    case 'TODAY':
      fromDate = todayIst;
      toDate = todayIst;
      break;
    case 'YESTERDAY':
      fromDate = addDaysYmd(todayIst, -1);
      toDate = fromDate;
      break;
    case 'LAST_7_DAYS':
      fromDate = addDaysYmd(todayIst, -6);
      toDate = todayIst;
      break;
    case 'THIS_MONTH':
      fromDate = `${todayIst.slice(0, 8)}01`;
      toDate = todayIst;
      break;
    case 'CUSTOM': {
      const f = input.from && DATE_RE.test(input.from) ? input.from : addDaysYmd(todayIst, -29);
      const t = input.to && DATE_RE.test(input.to) ? input.to : todayIst;
      if (f <= t) {
        fromDate = f;
        toDate = t;
      } else {
        fromDate = t;
        toDate = f;
      }
      break;
    }
    case 'LAST_30_DAYS':
    default:
      fromDate = addDaysYmd(todayIst, -29);
      toDate = todayIst;
      break;
  }

  const dates = enumerateDatesYmd(fromDate, toDate);
  const months = Array.from(new Set(dates.map((d) => d.slice(0, 7))));

  return {
    preset,
    fromDate,
    toDate,
    startUtc: new Date(`${fromDate}T00:00:00.000+05:30`),
    endUtc: new Date(`${toDate}T23:59:59.999+05:30`),
    dayCount: Math.max(1, dates.length),
    dates,
    months,
  };
}

export function resolvePreviousPeriodUtc(range: ResolvedReportDateRange): {
  prevFromDate: string;
  prevToDate: string;
  prevStartUtc: Date;
  prevEndUtc: Date;
} {
  const prevToDate = addDaysYmd(range.fromDate, -1);
  const prevFromDate = addDaysYmd(prevToDate, -(range.dayCount - 1));
  return {
    prevFromDate,
    prevToDate,
    prevStartUtc: new Date(`${prevFromDate}T00:00:00.000+05:30`),
    prevEndUtc: new Date(`${prevToDate}T23:59:59.999+05:30`),
  };
}

export function getIstDateParts(date: Date): {
  businessDate: string;
  hourIst: number;
  dayIndex: number;
  dayName: string;
} {
  const businessDate = getIstBusinessDate(date);
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hour12: false,
  }).format(date);
  const rawHour = Number(hourStr);
  const hourIst = rawHour === 24 ? 0 : rawHour;

  const [y, m, d] = businessDate.split('-').map(Number) as [number, number, number];
  const dayIndex = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const dayName = IST_WEEKDAY_NAMES[dayIndex] ?? 'Mon';

  return { businessDate, hourIst, dayIndex, dayName };
}

export interface MenuEngineeringItemInput {
  menuItemId: string;
  sku: string;
  itemName: string;
  categoryName: string;
  kitchenStation: string;
  quantitySold: number;
  revenuePaise: number;
  estimatedCogsPaise: number;
}

export interface MenuEngineeringItemResult extends MenuEngineeringItemInput {
  grossProfitPaise: number;
  marginBps: number;
  revenueShareBps: number;
  unitContributionPaise: number;
  quadrant: MenuEngineeringQuadrant;
}

export function classifyMenuEngineeringMatrix(
  items: MenuEngineeringItemInput[],
): MenuEngineeringItemResult[] {
  if (items.length === 0) return [];

  const totalRevenuePaise = items.reduce((s, i) => s + i.revenuePaise, 0);
  const totalQty = items.reduce((s, i) => s + i.quantitySold, 0);
  const totalGrossProfitPaise = items.reduce(
    (s, i) => s + (i.revenuePaise - i.estimatedCogsPaise),
    0,
  );

  const avgQty = totalQty / items.length;
  const avgUnitProfit = totalQty > 0 ? totalGrossProfitPaise / totalQty : 0;

  return items.map((item) => {
    const grossProfitPaise = item.revenuePaise - item.estimatedCogsPaise;
    const marginBps =
      item.revenuePaise > 0 ? Math.round((grossProfitPaise * 10_000) / item.revenuePaise) : 0;
    const revenueShareBps =
      totalRevenuePaise > 0 ? Math.round((item.revenuePaise * 10_000) / totalRevenuePaise) : 0;
    const unitContributionPaise =
      item.quantitySold > 0 ? Math.round(grossProfitPaise / item.quantitySold) : 0;

    const highPopularity = item.quantitySold >= avgQty;
    const highProfitability = unitContributionPaise >= avgUnitProfit;

    let quadrant: MenuEngineeringQuadrant;
    if (highPopularity && highProfitability) {
      quadrant = 'STAR';
    } else if (highPopularity && !highProfitability) {
      quadrant = 'PLOWHORSE';
    } else if (!highPopularity && highProfitability) {
      quadrant = 'PUZZLE';
    } else {
      quadrant = 'DOG';
    }

    return {
      ...item,
      grossProfitPaise,
      marginBps,
      revenueShareBps,
      unitContributionPaise,
      quadrant,
    };
  });
}

export function computeRevPashPaise(input: {
  dineInRevenuePaise: number;
  totalSeats: number;
  operatingHoursPerDay: number;
  dayCount: number;
}): { availableSeatHours: number; revPashPaise: number } {
  assertSafeIntegerPaise(input.dineInRevenuePaise, 'dineInRevenuePaise');
  const availableSeatHours = Math.max(
    0,
    input.totalSeats * input.operatingHoursPerDay * Math.max(1, input.dayCount),
  );
  if (availableSeatHours === 0) {
    return { availableSeatHours: 0, revPashPaise: 0 };
  }
  return {
    availableSeatHours,
    revPashPaise: Math.round(input.dineInRevenuePaise / availableSeatHours),
  };
}

export interface ProfitAndLossSummaryInput {
  grossInvoicedExTaxPaise: number;
  discountsPaise: number;
  creditNotesExTaxPaise: number;
  bomAndLedgerCogsPaise: number;
  wastageCostPaise: number;
  aggregatorCommissionPaise: number;
  aggregatorCommissionGstPaise: number;
  operatingExpensesPaise: number;
  drawerExpensesPaise: number;
  utilitiesPaise: number;
  payrollPaise: number;
  equipmentMaintenancePaise: number;
}

export interface ProfitAndLossSummaryResult {
  grossInvoicedExTaxPaise: number;
  discountsPaise: number;
  creditNotesExTaxPaise: number;
  netSalesPaise: number;
  bomAndLedgerCogsPaise: number;
  wastageCostPaise: number;
  totalCogsPaise: number;
  grossProfitPaise: number;
  aggregatorCommissionPaise: number;
  aggregatorCommissionGstPaise: number;
  totalAggregatorCostPaise: number;
  operatingExpensesPaise: number;
  drawerExpensesPaise: number;
  utilitiesPaise: number;
  payrollPaise: number;
  equipmentMaintenancePaise: number;
  totalOpexPaise: number;
  operatingProfitPaise: number;
  foodCostPctBps: number;
  grossMarginPctBps: number;
  operatingMarginPctBps: number;
}

export function computeProfitAndLossSummary(
  input: ProfitAndLossSummaryInput,
): ProfitAndLossSummaryResult {
  const netSalesPaise =
    input.grossInvoicedExTaxPaise - input.discountsPaise - input.creditNotesExTaxPaise;
  const totalCogsPaise = input.bomAndLedgerCogsPaise + input.wastageCostPaise;
  const grossProfitPaise = netSalesPaise - totalCogsPaise;
  const totalAggregatorCostPaise =
    input.aggregatorCommissionPaise + input.aggregatorCommissionGstPaise;
  const totalOpexPaise =
    input.operatingExpensesPaise +
    input.drawerExpensesPaise +
    input.utilitiesPaise +
    input.payrollPaise +
    input.equipmentMaintenancePaise;
  const operatingProfitPaise = grossProfitPaise - totalAggregatorCostPaise - totalOpexPaise;

  const foodCostPctBps =
    netSalesPaise > 0 ? Math.round((totalCogsPaise * 10_000) / netSalesPaise) : 0;
  const grossMarginPctBps =
    netSalesPaise > 0 ? Math.round((grossProfitPaise * 10_000) / netSalesPaise) : 0;
  const operatingMarginPctBps =
    netSalesPaise > 0 ? Math.round((operatingProfitPaise * 10_000) / netSalesPaise) : 0;

  return {
    ...input,
    netSalesPaise,
    totalCogsPaise,
    grossProfitPaise,
    totalAggregatorCostPaise,
    totalOpexPaise,
    operatingProfitPaise,
    foodCostPctBps,
    grossMarginPctBps,
    operatingMarginPctBps,
  };
}

const CSV_FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

function sanitizeCsvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  let str = String(val);
  // Neutralize spreadsheet formula injection (=, +, -, @, TAB, CR) while keeping pure numbers safe
  if (typeof val !== 'number' && CSV_FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates RFC 4180 CSV with spreadsheet formula-injection neutralization.
 */
export function buildSafeCsv(
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
): string {
  const lines = [headers.map((h) => sanitizeCsvCell(h)).join(',')];
  for (const row of rows) {
    lines.push(row.map((cell) => sanitizeCsvCell(cell)).join(','));
  }
  return lines.join('\r\n');
}
