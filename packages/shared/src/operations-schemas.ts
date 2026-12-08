import { z } from 'zod';
import { PAYMENT_METHODS } from './billing-schemas.js';
import { assertSafeIntegerPaise } from './money.js';

export const EXPENSE_CATEGORIES = [
  'RENT',
  'CLEANING_HYGIENE',
  'MARKETING',
  'PACKAGING_SUPPLIES',
  'TRANSPORT_LOGISTICS',
  'KITCHEN_MISC',
  'REPAIR_MAINTENANCE',
  'LICENSES_COMPLIANCE',
  'OTHER',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'PAID',
] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const EXPENSE_MANAGER_APPROVAL_LIMIT_PAISE = 1_500_000; // ₹15,000

export const UTILITY_TYPES = [
  'ELECTRICITY',
  'LPG_GAS',
  'PNG_GAS',
  'WATER',
  'INTERNET',
  'GENERATOR_FUEL',
] as const;
export type UtilityType = (typeof UTILITY_TYPES)[number];

export const UTILITY_BILL_STATUSES = ['PENDING', 'PAID', 'OVERDUE'] as const;
export type UtilityBillStatus = (typeof UTILITY_BILL_STATUSES)[number];

export const UTILITY_SPIKE_THRESHOLD_PCT = 20;

export const PAYROLL_STATUSES = ['DRAFT', 'FINALIZED', 'PAID'] as const;
export type PayrollStatus = (typeof PAYROLL_STATUSES)[number];

export const EQUIPMENT_CATEGORIES = [
  'PRESSURE_FRYER',
  'CHARCOAL_GRILL',
  'CHILLER_FREEZER',
  'EXHAUST_HOOD',
  'HVAC_AC',
  'POS_HARDWARE',
  'GENERATOR',
  'WATER_PURIFIER',
  'OTHER',
] as const;
export type EquipmentCategory = (typeof EQUIPMENT_CATEGORIES)[number];

export const EQUIPMENT_STATUSES = [
  'OPERATIONAL',
  'DEGRADED',
  'UNDER_MAINTENANCE',
  'OUT_OF_SERVICE',
] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];

export const EQUIPMENT_SERVICE_TYPES = ['PREVENTIVE', 'AMC_CHECK', 'REPAIR'] as const;
export type EquipmentServiceType = (typeof EQUIPMENT_SERVICE_TYPES)[number];

export const WORK_ORDER_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type WorkOrderPriority = (typeof WORK_ORDER_PRIORITIES)[number];

export const WORK_ORDER_STATUSES = [
  'OPEN',
  'ASSIGNED',
  'IN_PROGRESS',
  'AWAITING_PARTS',
  'COMPLETED',
  'CANCELLED',
] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

export const WORK_ORDER_SLA_HOURS: Record<WorkOrderPriority, number> = {
  CRITICAL: 4,
  HIGH: 12,
  MEDIUM: 48,
  LOW: 120,
};

export function computeUtilitySpikePct(
  currentAmountPaise: number,
  priorAmountsPaise: number[],
): { trailingAvgPaise: number; spikePct: number; isSpike: boolean } {
  assertSafeIntegerPaise(currentAmountPaise, 'currentAmountPaise');
  if (priorAmountsPaise.length === 0) {
    return { trailingAvgPaise: currentAmountPaise, spikePct: 0, isSpike: false };
  }
  let sum = 0;
  for (const val of priorAmountsPaise) {
    assertSafeIntegerPaise(val, 'priorAmountPaise');
    sum += val;
  }
  const trailingAvgPaise = Math.round(sum / priorAmountsPaise.length);
  if (trailingAvgPaise <= 0) {
    return { trailingAvgPaise: 0, spikePct: 0, isSpike: false };
  }
  const spikePct = Math.round(((currentAmountPaise - trailingAvgPaise) * 100) / trailingAvgPaise);
  return {
    trailingAvgPaise,
    spikePct,
    isSpike: spikePct > UTILITY_SPIKE_THRESHOLD_PCT,
  };
}

export function computeNetPayrollPaise(input: {
  baseSalaryPaise: number;
  overtimeHours: number;
  overtimeRatePerHourPaise: number;
  bonusPaise?: number;
  advancesDeductedPaise?: number;
  otherDeductionsPaise?: number;
}): {
  overtimePayPaise: number;
  grossPayPaise: number;
  totalDeductionsPaise: number;
  netPayablePaise: number;
} {
  assertSafeIntegerPaise(input.baseSalaryPaise, 'baseSalaryPaise');
  assertSafeIntegerPaise(input.overtimeRatePerHourPaise, 'overtimeRatePerHourPaise');
  if (!Number.isSafeInteger(input.overtimeHours) || input.overtimeHours < 0) {
    throw new RangeError('overtimeHours must be a non-negative integer.');
  }
  const bonusPaise = input.bonusPaise ?? 0;
  const advancesDeductedPaise = input.advancesDeductedPaise ?? 0;
  const otherDeductionsPaise = input.otherDeductionsPaise ?? 0;
  assertSafeIntegerPaise(bonusPaise, 'bonusPaise');
  assertSafeIntegerPaise(advancesDeductedPaise, 'advancesDeductedPaise');
  assertSafeIntegerPaise(otherDeductionsPaise, 'otherDeductionsPaise');

  const overtimePayPaise = input.overtimeHours * input.overtimeRatePerHourPaise;
  const grossPayPaise = input.baseSalaryPaise + overtimePayPaise + bonusPaise;
  const totalDeductionsPaise = advancesDeductedPaise + otherDeductionsPaise;
  const netPayablePaise = Math.max(0, grossPayPaise - totalDeductionsPaise);

  return {
    overtimePayPaise,
    grossPayPaise,
    totalDeductionsPaise,
    netPayablePaise,
  };
}

export function computeWorkOrderSlaDueAt(createdAt: Date, priority: WorkOrderPriority): Date {
  const hours = WORK_ORDER_SLA_HOURS[priority];
  return new Date(createdAt.getTime() + hours * 3_600_000);
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export const createOperatingExpenseSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES),
  vendorName: z.string().trim().min(2).max(120),
  description: z.string().trim().min(3).max(240),
  expenseDate: z.string().regex(ISO_DATE_REGEX, 'expenseDate must be YYYY-MM-DD'),
  amountPaise: z.number().int().positive().max(100_000_000),
  taxPaise: z.number().int().min(0).max(50_000_000).default(0),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
  receiptRef: z.string().trim().max(120).optional(),
});

export const reviewOperatingExpenseSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED', 'PAID']),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
  notes: z.string().trim().max(240).optional(),
});

export const createUtilityBillSchema = z.object({
  utilityType: z.enum(UTILITY_TYPES),
  providerName: z.string().trim().min(2).max(120),
  billReference: z.string().trim().min(2).max(80),
  billingMonth: z.string().regex(YEAR_MONTH_REGEX, 'billingMonth must be YYYY-MM'),
  dueDate: z.string().regex(ISO_DATE_REGEX, 'dueDate must be YYYY-MM-DD'),
  unitsConsumed: z.number().int().min(0).max(10_000_000).optional(),
  amountPaise: z.number().int().positive().max(100_000_000),
  notes: z.string().trim().max(240).optional(),
});

export const markUtilityBillPaidSchema = z.object({
  paymentMethod: z.enum(PAYMENT_METHODS),
  paymentReference: z.string().trim().max(120).optional(),
});

export const upsertStaffPayrollProfileSchema = z.object({
  userId: z.string().uuid(),
  baseSalaryPaise: z.number().int().min(0).max(50_000_000),
  overtimeRatePerHourPaise: z.number().int().min(0).max(1_000_000),
  defaultShiftHours: z.number().int().min(4).max(16).default(9),
  isActive: z.boolean().default(true),
});

export const payrollEntryInputSchema = z.object({
  userId: z.string().uuid(),
  daysWorked: z.number().int().min(0).max(31),
  overtimeHours: z.number().int().min(0).max(200).default(0),
  bonusPaise: z.number().int().min(0).max(20_000_000).default(0),
  advancesDeductedPaise: z.number().int().min(0).max(20_000_000).default(0),
  otherDeductionsPaise: z.number().int().min(0).max(20_000_000).default(0),
  notes: z.string().trim().max(200).optional(),
});

export const createPayrollRunSchema = z.object({
  payMonth: z.string().regex(YEAR_MONTH_REGEX, 'payMonth must be YYYY-MM'),
  notes: z.string().trim().max(300).optional(),
  entries: z.array(payrollEntryInputSchema).min(1).max(100),
});

export const transitionPayrollStatusSchema = z.object({
  status: z.enum(['FINALIZED', 'PAID']),
  paymentReference: z.string().trim().max(120).optional(),
});

export const createEquipmentAssetSchema = z.object({
  assetCode: z.string().trim().min(2).max(40).toUpperCase(),
  name: z.string().trim().min(2).max(120),
  category: z.enum(EQUIPMENT_CATEGORIES),
  serialNumber: z.string().trim().max(80).optional(),
  vendorName: z.string().trim().max(120).optional(),
  purchaseDate: z.string().regex(ISO_DATE_REGEX).optional(),
  warrantyExpiryDate: z.string().regex(ISO_DATE_REGEX).optional(),
  amcContractRef: z.string().trim().max(80).optional(),
  serviceIntervalDays: z.number().int().min(7).max(365).default(90),
  nextServiceDueAt: z.string().regex(ISO_DATE_REGEX).optional(),
});

export const recordEquipmentServiceSchema = z.object({
  serviceType: z.enum(EQUIPMENT_SERVICE_TYPES),
  servicedDate: z.string().regex(ISO_DATE_REGEX),
  vendorOrTechnician: z.string().trim().min(2).max(120),
  costPaise: z.number().int().min(0).max(50_000_000),
  notes: z.string().trim().min(3).max(300),
  nextServiceDueAt: z.string().regex(ISO_DATE_REGEX).optional(),
  resultingStatus: z.enum(EQUIPMENT_STATUSES).default('OPERATIONAL'),
});

export const createWorkOrderSchema = z.object({
  equipmentAssetId: z.string().uuid().optional(),
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().min(5).max(500),
  priority: z.enum(WORK_ORDER_PRIORITIES),
  assignedToUserId: z.string().uuid().optional(),
  externalVendorName: z.string().trim().max(120).optional(),
});

export const updateWorkOrderSchema = z.object({
  status: z.enum(WORK_ORDER_STATUSES),
  assignedToUserId: z.string().uuid().optional(),
  externalVendorName: z.string().trim().max(120).optional(),
  partsCostPaise: z.number().int().min(0).max(50_000_000).optional(),
  laborCostPaise: z.number().int().min(0).max(50_000_000).optional(),
  resolutionNotes: z.string().trim().max(400).optional(),
  proofRef: z.string().trim().max(160).optional(),
});

export type CreateOperatingExpenseInput = z.infer<typeof createOperatingExpenseSchema>;
export type ReviewOperatingExpenseInput = z.infer<typeof reviewOperatingExpenseSchema>;
export type CreateUtilityBillInput = z.infer<typeof createUtilityBillSchema>;
export type MarkUtilityBillPaidInput = z.infer<typeof markUtilityBillPaidSchema>;
export type UpsertStaffPayrollProfileInput = z.infer<typeof upsertStaffPayrollProfileSchema>;
export type CreatePayrollRunInput = z.infer<typeof createPayrollRunSchema>;
export type TransitionPayrollStatusInput = z.infer<typeof transitionPayrollStatusSchema>;
export type CreateEquipmentAssetInput = z.infer<typeof createEquipmentAssetSchema>;
export type RecordEquipmentServiceInput = z.infer<typeof recordEquipmentServiceSchema>;
export type CreateWorkOrderInput = z.infer<typeof createWorkOrderSchema>;
export type UpdateWorkOrderInput = z.infer<typeof updateWorkOrderSchema>;
