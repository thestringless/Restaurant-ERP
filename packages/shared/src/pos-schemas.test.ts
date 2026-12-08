import { describe, expect, it } from 'vitest';
import {
  createOrderSchema,
  seatTableSchema,
  voidKotSchema,
} from './pos-schemas.js';

describe('Phase 1 POS, Table & KOT Zod schemas', () => {
  it('requires tableId for DINE_IN and deliveryAddress for HOME_DELIVERY', () => {
    const missingTable = createOrderSchema.safeParse({
      channel: 'DINE_IN',
      items: [{ menuItemId: '10000000-0000-4000-8000-000000000001', quantity: 1 }],
    });
    expect(missingTable.success).toBe(false);

    const missingAddr = createOrderSchema.safeParse({
      channel: 'HOME_DELIVERY',
      items: [{ menuItemId: '10000000-0000-4000-8000-000000000001', quantity: 1 }],
    });
    expect(missingAddr.success).toBe(false);

    const validTakeaway = createOrderSchema.safeParse({
      channel: 'TAKEAWAY',
      items: [{ menuItemId: '10000000-0000-4000-8000-000000000001', quantity: 2 }],
    });
    expect(validTakeaway.success).toBe(true);
  });

  it('validates seating pax and KOT void reason + optional 6-digit manager PIN', () => {
    expect(seatTableSchema.safeParse({ pax: 4 }).success).toBe(true);
    expect(seatTableSchema.safeParse({ pax: 0 }).success).toBe(false);

    expect(voidKotSchema.safeParse({ reason: 'Wrong item entered', managerPin: '223344' }).success).toBe(true);
    expect(voidKotSchema.safeParse({ reason: 'x' }).success).toBe(false);
    expect(voidKotSchema.safeParse({ reason: 'Wrong item', managerPin: '12ab' }).success).toBe(false);
  });
});
