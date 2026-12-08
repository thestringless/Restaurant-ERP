import { describe, expect, it } from 'vitest';
import {
  createCreditNoteSchema,
  createInvoiceSchema,
  offlineSyncBatchSchema,
  submitDailyClosingSchema,
} from './billing-schemas.js';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';

describe('billing and offline sync schemas', () => {
  it('validates GSTIN and integer discount paise on invoice creation', () => {
    const valid = createInvoiceSchema.parse({
      orderId: UUID_1,
      discountPaise: 5000,
      customerGstin: '32aabcc1234d1z5',
      isInterState: true,
    });
    expect(valid.customerGstin).toBe('32AABCC1234D1Z5');
    expect(valid.isInterState).toBe(true);

    expect(() =>
      createInvoiceSchema.parse({
        orderId: UUID_1,
        customerGstin: 'INVALID-GSTIN',
      }),
    ).toThrow();
  });

  it('requires amountPaise only on PARTIAL_REFUND credit notes', () => {
    const voidParsed = createCreditNoteSchema.parse({
      invoiceId: UUID_1,
      type: 'FULL_VOID',
      reason: 'Wrong table settled before void request',
      managerPin: '1234',
    });
    expect(voidParsed.type).toBe('FULL_VOID');

    expect(() =>
      createCreditNoteSchema.parse({
        invoiceId: UUID_1,
        type: 'PARTIAL_REFUND',
        reason: 'Missing starter item',
      }),
    ).toThrow();
  });

  it('validates daily closing denominations and offline order batch', () => {
    const closing = submitDailyClosingSchema.parse({
      businessDate: '2026-11-24',
      openingFloatPaise: 500_000,
      denominations: {
        '500': 10,
        '200': 5,
      },
      coinsPaise: 500,
    });
    expect(closing.denominations['100']).toBe(0);

    const sync = offlineSyncBatchSchema.parse({
      orders: [
        {
          clientIdempotencyKey: 'offline-ord-001-tsr',
          capturedAtIso: '2026-11-24T12:15:00.000Z',
          branchId: UUID_1,
          tableId: UUID_2,
          channel: 'DINE_IN',
          items: [{ menuItemId: UUID_3, quantity: 2 }],
        },
      ],
    });
    expect(sync.orders).toHaveLength(1);
  });
});
