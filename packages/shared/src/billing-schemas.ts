import { z } from 'zod';
import { ORDER_CHANNELS } from './pos-schemas.js';

export const PAYMENT_METHODS = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'WALLET'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const INVOICE_STATUSES = [
  'ISSUED',
  'PARTIALLY_PAID',
  'PAID',
  'PARTIALLY_REFUNDED',
  'VOIDED',
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const CREDIT_NOTE_TYPES = ['FULL_VOID', 'PARTIAL_REFUND'] as const;
export type CreditNoteType = (typeof CREDIT_NOTE_TYPES)[number];

export const DAILY_CLOSING_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'] as const;
export type DailyClosingStatus = (typeof DAILY_CLOSING_STATUSES)[number];

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const PIN_REGEX = /^\d{4,6}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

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

export const createInvoiceSchema = z.object({
  orderId: z.string().uuid(),
  discountPaise: z.number().int().min(0).max(50_000_000).default(0),
  discountReason: z.string().trim().max(200).optional(),
  managerPin: z.string().regex(PIN_REGEX, 'Manager PIN must be 4-6 digits').optional(),
  customerName: z.string().trim().max(120).optional(),
  customerPhone: z.string().trim().max(20).optional(),
  customerGstin: optionalGstinSchema,
  isInterState: z.boolean().default(false),
  roundToNearestRupee: z.boolean().default(true),
  notes: z.string().trim().max(300).optional(),
});

export const paymentLineSchema = z.object({
  method: z.enum(PAYMENT_METHODS),
  amountPaise: z.number().int().positive().max(100_000_000),
  referenceCode: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(200).optional(),
});

export const recordPaymentsSchema = z.object({
  payments: z.array(paymentLineSchema).min(1).max(8),
});

export const createCreditNoteSchema = z
  .object({
    invoiceId: z.string().uuid(),
    type: z.enum(CREDIT_NOTE_TYPES),
    amountPaise: z.number().int().positive().max(100_000_000).optional(),
    refundMethod: z.enum(PAYMENT_METHODS).default('CASH'),
    reason: z.string().trim().min(5).max(300),
    managerPin: z.string().regex(PIN_REGEX, 'Manager PIN must be 4-6 digits').optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === 'PARTIAL_REFUND' && !data.amountPaise) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amountPaise'],
        message: 'amountPaise is required for PARTIAL_REFUND credit notes',
      });
    }
  });

export const createDrawerExpenseSchema = z.object({
  branchId: z.string().uuid().optional(),
  businessDate: z.string().regex(ISO_DATE_REGEX, 'businessDate must be YYYY-MM-DD').optional(),
  category: z.string().trim().min(2).max(60),
  description: z.string().trim().min(2).max(240),
  amountPaise: z.number().int().positive().max(50_000_000),
  paidFromDrawer: z.boolean().default(true),
  receiptRef: z.string().trim().max(120).optional(),
});

export const cashDenominationCountsSchema = z
  .object({
    '500': z.number().int().min(0).max(100_000).default(0),
    '200': z.number().int().min(0).max(100_000).default(0),
    '100': z.number().int().min(0).max(100_000).default(0),
    '50': z.number().int().min(0).max(100_000).default(0),
    '20': z.number().int().min(0).max(100_000).default(0),
    '10': z.number().int().min(0).max(100_000).default(0),
    '5': z.number().int().min(0).max(100_000).default(0),
    '2': z.number().int().min(0).max(100_000).default(0),
    '1': z.number().int().min(0).max(100_000).default(0),
  })
  .strict();

export const submitDailyClosingSchema = z.object({
  businessDate: z.string().regex(ISO_DATE_REGEX, 'businessDate must be YYYY-MM-DD'),
  openingFloatPaise: z.number().int().min(0).max(50_000_000),
  denominations: cashDenominationCountsSchema,
  coinsPaise: z.number().int().min(0).max(5_000_000).default(0),
  countedCashPaise: z.number().int().min(0).max(100_000_000).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const reviewDailyClosingSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reviewNotes: z.string().trim().max(500).optional(),
  managerPin: z.string().regex(PIN_REGEX, 'Manager PIN must be 4-6 digits').optional(),
});

export const offlineSyncOrderItemSchema = z.object({
  menuItemId: z.string().uuid(),
  variantId: z.string().uuid().optional(),
  modifierOptionIds: z.array(z.string().uuid()).max(15).default([]),
  quantity: z.number().int().min(1).max(99),
  notes: z.string().trim().max(160).optional(),
});

export const offlineQueuedOrderSchema = z.object({
  clientIdempotencyKey: z.string().trim().min(8).max(80),
  capturedAtIso: z.string().datetime({ offset: true }).or(z.string().datetime()),
  branchId: z.string().uuid(),
  tableId: z.string().uuid().optional(),
  pax: z.number().int().min(1).max(30).optional(),
  channel: z.enum([
    ORDER_CHANNELS[0],
    ORDER_CHANNELS[1],
    ORDER_CHANNELS[2],
    ORDER_CHANNELS[3],
  ]),
  customerName: z.string().trim().max(120).optional(),
  customerPhone: z.string().trim().max(20).optional(),
  deliveryAddress: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(240).optional(),
  items: z.array(offlineSyncOrderItemSchema).min(1).max(100),
  sendKot: z.boolean().default(true),
  clientQuotedTotalPaise: z.number().int().min(0).optional(),
  payment: paymentLineSchema.optional(),
});

export const offlineSyncBatchSchema = z.object({
  orders: z.array(offlineQueuedOrderSchema).min(1).max(50),
});

export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;
export type PaymentLineInput = z.infer<typeof paymentLineSchema>;
export type RecordPaymentsInput = z.infer<typeof recordPaymentsSchema>;
export type CreateCreditNoteInput = z.infer<typeof createCreditNoteSchema>;
export type CreateDrawerExpenseInput = z.infer<typeof createDrawerExpenseSchema>;
export type CashDenominationCountsInput = z.infer<typeof cashDenominationCountsSchema>;
export type SubmitDailyClosingInput = z.infer<typeof submitDailyClosingSchema>;
export type ReviewDailyClosingInput = z.infer<typeof reviewDailyClosingSchema>;
export type OfflineQueuedOrderInput = z.infer<typeof offlineQueuedOrderSchema>;
export type OfflineSyncBatchInput = z.infer<typeof offlineSyncBatchSchema>;
