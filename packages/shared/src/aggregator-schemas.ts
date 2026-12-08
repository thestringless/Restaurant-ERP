import { z } from 'zod';
import { assertSafeIntegerPaise } from './money.js';

export const AGGREGATOR_PLATFORMS = ['ZOMATO', 'SWIGGY'] as const;
export type AggregatorPlatform = (typeof AGGREGATOR_PLATFORMS)[number];

export const AGGREGATOR_ORDER_STATUSES = [
  'NEW',
  'ACCEPTED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'PICKED_UP',
  'DELIVERED',
  'REJECTED',
  'CANCELLED',
] as const;
export type AggregatorOrderStatus = (typeof AGGREGATOR_ORDER_STATUSES)[number];

export const AGGREGATOR_SYNC_DIRECTIONS = ['INBOUND', 'OUTBOUND'] as const;
export type AggregatorSyncDirection = (typeof AGGREGATOR_SYNC_DIRECTIONS)[number];

export const AGGREGATOR_SYNC_STATUSES = ['SUCCESS', 'SIMULATED', 'FAILED'] as const;
export type AggregatorSyncStatus = (typeof AGGREGATOR_SYNC_STATUSES)[number];

export const AGGREGATOR_WEBHOOK_EVENT_TYPES = [
  'ORDER_PLACED',
  'ORDER_CANCELLED',
  'RIDER_ASSIGNED',
  'RIDER_ARRIVED',
  'ORDER_PICKED_UP',
  'ORDER_DELIVERED',
] as const;
export type AggregatorWebhookEventType = (typeof AGGREGATOR_WEBHOOK_EVENT_TYPES)[number];

export interface AggregatorSettlementInput {
  grossAmountPaise: number;
  restaurantDiscountPaise?: number;
  platformDiscountPaise?: number;
  commissionRateBps: number;
  commissionGstRateBps: number;
  tdsRateBps: number;
}

export interface AggregatorSettlementResult {
  taxableBasePaise: number;
  commissionPaise: number;
  commissionGstPaise: number;
  tdsPaise: number;
  netPayoutPaise: number;
}

/**
 * Computes integer-paise settlement breakdown for Zomato & Swiggy orders:
 * taxableBase = max(0, grossAmount - restaurantDiscount)
 * commission = round(taxableBase * commissionRateBps / 10000)
 * commissionGst = round(commission * commissionGstRateBps / 10000)
 * tds (u/s 194O) = round(taxableBase * tdsRateBps / 10000)
 * netPayout = max(0, taxableBase - commission - commissionGst - tds)
 */
export function computeAggregatorSettlementPaise(
  input: AggregatorSettlementInput,
): AggregatorSettlementResult {
  assertSafeIntegerPaise(input.grossAmountPaise, 'grossAmountPaise');
  const restaurantDiscountPaise = input.restaurantDiscountPaise ?? 0;
  assertSafeIntegerPaise(restaurantDiscountPaise, 'restaurantDiscountPaise');
  if (input.platformDiscountPaise !== undefined) {
    assertSafeIntegerPaise(input.platformDiscountPaise, 'platformDiscountPaise');
  }

  for (const [name, bps] of [
    ['commissionRateBps', input.commissionRateBps],
    ['commissionGstRateBps', input.commissionGstRateBps],
    ['tdsRateBps', input.tdsRateBps],
  ] as const) {
    if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10_000) {
      throw new RangeError(`${name} must be an integer between 0 and 10000 basis points.`);
    }
  }

  const taxableBasePaise = Math.max(0, input.grossAmountPaise - restaurantDiscountPaise);
  const commissionPaise = Math.round((taxableBasePaise * input.commissionRateBps) / 10_000);
  const commissionGstPaise = Math.round((commissionPaise * input.commissionGstRateBps) / 10_000);
  const tdsPaise = Math.round((taxableBasePaise * input.tdsRateBps) / 10_000);
  const netPayoutPaise = Math.max(
    0,
    taxableBasePaise - commissionPaise - commissionGstPaise - tdsPaise,
  );

  return {
    taxableBasePaise,
    commissionPaise,
    commissionGstPaise,
    tdsPaise,
    netPayoutPaise,
  };
}

function isBlockedIpv4Host(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d+$/.test(p))) {
    return false;
  }
  const octets = parts.map(Number);
  if (octets.some((o) => o < 0 || o > 255)) {
    return true;
  }
  const [a, b] = octets as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

/**
 * Validates outbound aggregator API base URLs against SSRF vectors:
 * requires HTTPS, rejects credentials in URL, localhost, internal/local domains,
 * private/loopback/link-local IPv4 ranges, and IPv6 literals.
 */
export function isSafeExternalAggregatorUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost')) {
    return false;
  }
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localdomain')) {
    return false;
  }
  // Reject IPv6 addresses / brackets (::1, fe80::, fc00::, etc.)
  if (host.includes(':')) {
    return false;
  }
  if (isBlockedIpv4Host(host)) {
    return false;
  }

  return true;
}

export const aggregatorPlatformSchema = z.enum(AGGREGATOR_PLATFORMS);
export const aggregatorOrderStatusSchema = z.enum(AGGREGATOR_ORDER_STATUSES);

const optionalSafeUrlSchema = z
  .union([
    z.literal(''),
    z.null(),
    z
      .string()
      .trim()
      .max(300)
      .refine((val) => isSafeExternalAggregatorUrl(val), {
        message:
          'API Base URL must use HTTPS and point to a public external domain (localhost/private IPs are blocked).',
      }),
  ])
  .optional()
  .transform((val) => {
    if (val === undefined || val === null) return val;
    const trimmed = val.trim();
    return trimmed.length === 0 ? null : trimmed;
  });

export const upsertAggregatorConfigSchema = z.object({
  externalOutletId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{3,64}$/, 'External Outlet ID must be 3-64 alphanumeric, _ or - chars.'),
  isEnabled: z.boolean().default(true),
  autoAcceptOrders: z.boolean().default(false),
  commissionRateBps: z.number().int().min(0).max(5000).default(2200),
  commissionGstRateBps: z.number().int().min(0).max(3000).default(1800),
  tdsRateBps: z.number().int().min(0).max(500).default(10),
  defaultPrepTimeMinutes: z.number().int().min(5).max(90).default(20),
  acceptSlaSeconds: z.number().int().min(60).max(900).default(240),
  apiBaseUrl: optionalSafeUrlSchema,
  apiKey: z
    .union([z.literal(''), z.string().trim().min(8).max(256)])
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
  webhookSecret: z
    .union([z.literal(''), z.string().trim().min(16).max(256)])
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
});

export const upsertAggregatorMenuMappingSchema = z.object({
  platform: aggregatorPlatformSchema,
  menuItemId: z.string().uuid(),
  variantId: z.string().uuid().nullable().optional(),
  externalItemId: z.string().trim().min(1).max(80),
  externalItemName: z.string().trim().min(1).max(140),
  externalPricePaise: z.number().int().positive().max(10_000_000),
  isStockSynced: z.boolean().default(true),
});

export const incomingAggregatorWebhookItemSchema = z.object({
  externalItemId: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(140),
  quantity: z.number().int().min(1).max(50),
  unitPricePaise: z.number().int().min(0).max(10_000_000),
  notes: z.string().trim().max(200).optional(),
});

export const incomingAggregatorWebhookSchema = z
  .object({
    eventId: z.string().trim().min(3).max(120),
    eventType: z.enum(AGGREGATOR_WEBHOOK_EVENT_TYPES),
    externalOrderId: z.string().trim().min(3).max(80),
    displayCode: z.string().trim().max(32).optional(),
    customerName: z.string().trim().max(120).optional(),
    customerPhone: z.string().trim().max(24).optional(),
    deliveryAddress: z.string().trim().max(300).optional(),
    riderName: z.string().trim().max(120).optional(),
    riderPhone: z.string().trim().max(24).optional(),
    grossAmountPaise: z.number().int().min(0).max(50_000_000).optional(),
    restaurantDiscountPaise: z.number().int().min(0).max(50_000_000).default(0),
    platformDiscountPaise: z.number().int().min(0).max(50_000_000).default(0),
    prepTimeMinutes: z.number().int().min(5).max(120).optional(),
    cancellationReason: z.string().trim().max(240).optional(),
    notes: z.string().trim().max(300).optional(),
    items: z.array(incomingAggregatorWebhookItemSchema).max(100).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.eventType === 'ORDER_PLACED' && (!data.items || data.items.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['items'],
        message: 'ORDER_PLACED webhooks must include at least one item.',
      });
    }
  });

export const acceptAggregatorOrderSchema = z.object({
  prepTimeMinutes: z.number().int().min(5).max(120).optional(),
});

export const rejectAggregatorOrderSchema = z.object({
  reason: z.string().trim().min(3, 'Provide a rejection reason (min 3 characters).').max(240),
});

export const simulateAggregatorOrderSchema = z.object({
  platform: aggregatorPlatformSchema,
  customerName: z.string().trim().min(2).max(100).optional(),
  autoTriggerEvent: z.literal('ORDER_PLACED').default('ORDER_PLACED'),
});

export const syncMenuToAggregatorSchema = z.object({
  platform: aggregatorPlatformSchema.optional(),
});

export type UpsertAggregatorConfigInput = z.infer<typeof upsertAggregatorConfigSchema>;
export type UpsertAggregatorMenuMappingInput = z.infer<typeof upsertAggregatorMenuMappingSchema>;
export type IncomingAggregatorWebhookItemInput = z.infer<
  typeof incomingAggregatorWebhookItemSchema
>;
export type IncomingAggregatorWebhookInput = z.infer<typeof incomingAggregatorWebhookSchema>;
export type AcceptAggregatorOrderInput = z.infer<typeof acceptAggregatorOrderSchema>;
export type RejectAggregatorOrderInput = z.infer<typeof rejectAggregatorOrderSchema>;
export type SimulateAggregatorOrderInput = z.infer<typeof simulateAggregatorOrderSchema>;
export type SyncMenuToAggregatorInput = z.infer<typeof syncMenuToAggregatorSchema>;
