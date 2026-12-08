import { describe, expect, it } from 'vitest';
import {
  computeAggregatorSettlementPaise,
  incomingAggregatorWebhookSchema,
  isSafeExternalAggregatorUrl,
  rejectAggregatorOrderSchema,
  upsertAggregatorConfigSchema,
} from './aggregator-schemas.js';

describe('Phase 5 aggregator schemas & settlement helpers', () => {
  it('computes integer paise commission, GST on commission, TDS, and net payout accurately', () => {
    // Gross ₹1,000.00 (100000p), Restaurant Discount ₹100.00 (10000p) -> taxable base = ₹900.00 (90000p)
    // Commission 22% (2200 bps) = ₹198.00 (19800p)
    // GST on Commission 18% (1800 bps) = ₹35.64 (3564p)
    // TDS u/s 194O 0.1% (10 bps) on taxable base = ₹0.90 (90p)
    // Net Payout = 90000 - 19800 - 3564 - 90 = 66546p (₹665.46)
    const result = computeAggregatorSettlementPaise({
      grossAmountPaise: 100_000,
      restaurantDiscountPaise: 10_000,
      platformDiscountPaise: 5_000,
      commissionRateBps: 2200,
      commissionGstRateBps: 1800,
      tdsRateBps: 10,
    });

    expect(result).toEqual({
      taxableBasePaise: 90_000,
      commissionPaise: 19_800,
      commissionGstPaise: 3_564,
      tdsPaise: 90,
      netPayoutPaise: 66_546,
    });
  });

  it('clamps taxable base and net payout to zero cleanly when discount >= gross', () => {
    const result = computeAggregatorSettlementPaise({
      grossAmountPaise: 20_000,
      restaurantDiscountPaise: 25_000,
      commissionRateBps: 2200,
      commissionGstRateBps: 1800,
      tdsRateBps: 10,
    });

    expect(result.taxableBasePaise).toBe(0);
    expect(result.netPayoutPaise).toBe(0);
  });

  it('rejects SSRF and non-HTTPS URLs while accepting public HTTPS partner endpoints', () => {
    expect(isSafeExternalAggregatorUrl('https://partner-api.zomato.com/v1')).toBe(true);
    expect(isSafeExternalAggregatorUrl('https://restaurants.swiggy.com/api')).toBe(true);

    expect(isSafeExternalAggregatorUrl('http://partner-api.zomato.com/v1')).toBe(false);
    expect(isSafeExternalAggregatorUrl('https://localhost:8443/hook')).toBe(false);
    expect(isSafeExternalAggregatorUrl('https://127.0.0.1/hook')).toBe(false);
    expect(isSafeExternalAggregatorUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafeExternalAggregatorUrl('https://10.0.0.12/internal')).toBe(false);
    expect(isSafeExternalAggregatorUrl('https://192.168.1.50/internal')).toBe(false);
    expect(isSafeExternalAggregatorUrl('https://172.16.0.1/internal')).toBe(false);
    expect(isSafeExternalAggregatorUrl('https://[::1]/internal')).toBe(false);
    expect(isSafeExternalAggregatorUrl('https://metadata.internal/token')).toBe(false);
    expect(isSafeExternalAggregatorUrl('https://user:pass@partner-api.zomato.com/v1')).toBe(false);
  });

  it('validates aggregator config, ORDER_PLACED webhook items, and rejection reason', () => {
    const cfg = upsertAggregatorConfigSchema.parse({
      externalOutletId: 'ZOM-TSR-001',
      isEnabled: true,
      autoAcceptOrders: false,
      apiBaseUrl: '',
    });
    expect(cfg.apiBaseUrl).toBeNull();

    expect(() =>
      incomingAggregatorWebhookSchema.parse({
        eventId: 'evt-100',
        eventType: 'ORDER_PLACED',
        externalOrderId: 'ZOM-9001',
        items: [],
      }),
    ).toThrow();

    expect(() => rejectAggregatorOrderSchema.parse({ reason: 'ok' })).toThrow();
    expect(rejectAggregatorOrderSchema.parse({ reason: 'Kitchen fryer down' }).reason).toBe(
      'Kitchen fryer down',
    );
  });
});
