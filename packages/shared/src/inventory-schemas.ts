import { z } from 'zod';
import { GSTIN_REGEX } from './billing-schemas.js';
import { assertSafeIntegerPaise } from './money.js';

export const INGREDIENT_UNITS = ['GRAM', 'ML', 'PIECE'] as const;
export type IngredientUnit = (typeof INGREDIENT_UNITS)[number];

export const STOCK_MOVEMENT_TYPES = [
  'OPENING',
  'GRN_RECEIPT',
  'SALE_DEDUCTION',
  'KOT_VOID_REVERSAL',
  'WASTAGE',
  'STOCK_COUNT_ADJUSTMENT',
  'MANUAL_ADJUSTMENT',
] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

export const PURCHASE_ORDER_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'MATCHED',
  'CANCELLED',
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const THREE_WAY_MATCH_STATUSES = ['UNMATCHED', 'MATCHED', 'VARIANCE_FLAGGED'] as const;
export type ThreeWayMatchStatus = (typeof THREE_WAY_MATCH_STATUSES)[number];

export const WASTAGE_REASONS = [
  'EXPIRED',
  'SPOILED',
  'COOKING_ERROR',
  'DROPPED_SPILL',
  'QUALITY_REJECT',
  'KITCHEN_VOID',
] as const;
export type WastageReason = (typeof WASTAGE_REASONS)[number];

export const WASTAGE_MANAGER_PIN_THRESHOLD_PAISE = 100_000; // ₹1,000

const PIN_REGEX = /^\d{4,6}$/;

/** Pack size in base units corresponding to costPerPackPaise (1kg = 1000g, 1L = 1000ml, 1pc = 1). */
export function getIngredientPackDivisor(unit: IngredientUnit): number {
  return unit === 'PIECE' ? 1 : 1000;
}

/** Computes exact integer cost in paise for qtyBase (supports positive or negative deltas cleanly). */
export function computeIngredientCostPaise(
  qtyBase: number,
  unit: IngredientUnit,
  costPerPackPaise: number,
): number {
  if (!Number.isSafeInteger(qtyBase)) {
    throw new RangeError(`qtyBase must be a safe integer, received: ${qtyBase}`);
  }
  assertSafeIntegerPaise(costPerPackPaise, 'costPerPackPaise');
  const divisor = getIngredientPackDivisor(unit);
  return Math.round((qtyBase * costPerPackPaise) / divisor);
}

/** Computes Weighted Moving Average Cost (WAC) in integer paise per pack upon GRN receipt. */
export function computeWeightedAverageCostPaise(
  currentStockBase: number,
  currentAvgCostPaise: number,
  incomingQtyBase: number,
  incomingUnitCostPaise: number,
): number {
  assertSafeIntegerPaise(currentAvgCostPaise, 'currentAvgCostPaise');
  assertSafeIntegerPaise(incomingUnitCostPaise, 'incomingUnitCostPaise');
  if (!Number.isSafeInteger(incomingQtyBase) || incomingQtyBase <= 0) {
    return currentAvgCostPaise;
  }
  const existingBase = Math.max(0, Math.trunc(currentStockBase));
  const combinedBase = existingBase + incomingQtyBase;
  if (combinedBase <= 0) return incomingUnitCostPaise;
  return Math.round(
    (existingBase * currentAvgCostPaise + incomingQtyBase * incomingUnitCostPaise) / combinedBase,
  );
}

export function formatStockQty(qtyBase: number, unit: IngredientUnit): string {
  if (unit === 'PIECE') {
    return `${qtyBase} pcs`;
  }
  const suffixLarge = unit === 'GRAM' ? 'kg' : 'L';
  const suffixSmall = unit === 'GRAM' ? 'g' : 'mL';
  if (Math.abs(qtyBase) >= 1000) {
    const scaled = qtyBase / 1000;
    return `${qtyBase % 1000 === 0 ? scaled.toFixed(0) : scaled.toFixed(2)} ${suffixLarge}`;
  }
  return `${qtyBase} ${suffixSmall}`;
}

const optionalGstinSchema = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(GSTIN_REGEX, 'GSTIN must be a valid 15-character Indian GSTIN'),
  ])
  .optional()
  .transform((value) => (value && value.length > 0 ? value : undefined));

export const createIngredientSchema = z.object({
  sku: z.string().trim().min(2).max(40).toUpperCase(),
  name: z.string().trim().min(2).max(120),
  category: z.string().trim().min(2).max(60),
  unit: z.enum(INGREDIENT_UNITS),
  parLevelBase: z.number().int().min(0).max(50_000_000),
  currentStockBase: z.number().int().min(0).max(50_000_000).default(0),
  avgCostPerPackPaise: z.number().int().min(0).max(10_000_000),
  gstRateBps: z.number().int().min(0).max(4000).default(500),
});

export const updateIngredientSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  category: z.string().trim().min(2).max(60).optional(),
  parLevelBase: z.number().int().min(0).max(50_000_000).optional(),
  avgCostPerPackPaise: z.number().int().min(0).max(10_000_000).optional(),
  gstRateBps: z.number().int().min(0).max(4000).optional(),
  isActive: z.boolean().optional(),
});

export const recipeBomLineSchema = z.object({
  ingredientId: z.string().uuid(),
  quantityBase: z.number().int().positive().max(1_000_000),
  yieldFactorPct: z.number().int().min(10).max(100).default(100),
  notes: z.string().trim().max(160).optional(),
});

export const upsertRecipeBomSchema = z.object({
  menuItemId: z.string().uuid(),
  variantId: z.string().uuid().optional(),
  items: z.array(recipeBomLineSchema).min(1).max(40),
});

export const recordStockCountSchema = z.object({
  reason: z.string().trim().min(3).max(200).default('Physical inventory reconciliation'),
  counts: z
    .array(
      z.object({
        ingredientId: z.string().uuid(),
        countedQtyBase: z.number().int().min(0).max(50_000_000),
      }),
    )
    .min(1)
    .max(200),
});

export const createSupplierSchema = z.object({
  code: z.string().trim().min(2).max(24).toUpperCase(),
  name: z.string().trim().min(2).max(120),
  contactName: z.string().trim().max(100).optional(),
  phone: z.string().trim().min(8).max(20),
  email: z.string().trim().email().optional(),
  gstin: optionalGstinSchema,
  stateCode: z.string().trim().regex(/^\d{2}$/, 'State code must be 2 digits').default('32'),
  paymentTermsDays: z.number().int().min(0).max(180).default(15),
  address: z.string().trim().max(240).optional(),
});

export const purchaseOrderLineSchema = z.object({
  ingredientId: z.string().uuid(),
  orderedQtyBase: z.number().int().positive().max(50_000_000),
  unitCostPerPackPaise: z.number().int().positive().max(10_000_000),
  gstRateBps: z.number().int().min(0).max(4000).default(500),
});

export const createPurchaseOrderSchema = z.object({
  supplierId: z.string().uuid(),
  expectedDeliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  isInterState: z.boolean().default(false),
  notes: z.string().trim().max(300).optional(),
  submitForApproval: z.boolean().default(true),
  items: z.array(purchaseOrderLineSchema).min(1).max(60),
});

export const approvePurchaseOrderSchema = z.object({
  decision: z.enum(['APPROVED', 'CANCELLED']),
  notes: z.string().trim().max(300).optional(),
  totpCode: z.string().trim().regex(/^\d{6}$/, 'TOTP code must be 6 digits').optional(),
});

export const grnLineSchema = z.object({
  purchaseOrderItemId: z.string().uuid(),
  receivedQtyBase: z.number().int().positive().max(50_000_000),
  unitCostPerPackPaise: z.number().int().positive().max(10_000_000),
  batchNumber: z.string().trim().max(60).optional(),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const createGrnSchema = z.object({
  purchaseOrderId: z.string().uuid(),
  supplierInvoiceNumber: z.string().trim().min(2).max(80),
  supplierInvoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  supplierInvoiceTotalPaise: z.number().int().nonnegative().max(200_000_000),
  notes: z.string().trim().max(300).optional(),
  items: z.array(grnLineSchema).min(1).max(60),
});

export const recordWastageSchema = z.object({
  ingredientId: z.string().uuid(),
  quantityBase: z.number().int().positive().max(10_000_000),
  reason: z.enum(WASTAGE_REASONS),
  notes: z.string().trim().min(3).max(240),
  managerPin: z.string().regex(PIN_REGEX, 'Manager PIN must be 4-6 digits').optional(),
});

export type CreateIngredientInput = z.infer<typeof createIngredientSchema>;
export type UpdateIngredientInput = z.infer<typeof updateIngredientSchema>;
export type UpsertRecipeBomInput = z.infer<typeof upsertRecipeBomSchema>;
export type RecordStockCountInput = z.infer<typeof recordStockCountSchema>;
export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;
export type ApprovePurchaseOrderInput = z.infer<typeof approvePurchaseOrderSchema>;
export type CreateGrnInput = z.infer<typeof createGrnSchema>;
export type RecordWastageInput = z.infer<typeof recordWastageSchema>;
