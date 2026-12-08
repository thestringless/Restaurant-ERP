import { describe, expect, it } from 'vitest';
import {
  computeIngredientCostPaise,
  computeWeightedAverageCostPaise,
  createGrnSchema,
  createPurchaseOrderSchema,
  formatStockQty,
  recordWastageSchema,
} from './inventory-schemas.js';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';

describe('inventory & procurement schemas and integer costing', () => {
  it('computes exact ingredient cost and weighted moving average cost in integer paise', () => {
    // 250g chicken @ ₹280/kg -> ₹70 (7,000 paise)
    expect(computeIngredientCostPaise(250, 'GRAM', 28_000)).toBe(7_000);
    // 60ml syrup @ ₹150/L -> ₹9 (900 paise)
    expect(computeIngredientCostPaise(60, 'ML', 15_000)).toBe(900);
    // 2 pcs buns @ ₹15/pc -> ₹30 (3,000 paise)
    expect(computeIngredientCostPaise(2, 'PIECE', 1_500)).toBe(3_000);

    // 2kg @ ₹200/kg + 2kg @ ₹240/kg -> ₹220/kg weighted average
    expect(computeWeightedAverageCostPaise(2_000, 20_000, 2_000, 24_000)).toBe(22_000);
    expect(formatStockQty(12_500, 'GRAM')).toBe('12.50 kg');
    expect(formatStockQty(750, 'ML')).toBe('750 mL');
    expect(formatStockQty(40, 'PIECE')).toBe('40 pcs');
  });

  it('validates purchase orders, GRNs, and spoilage records', () => {
    const po = createPurchaseOrderSchema.parse({
      supplierId: UUID_1,
      items: [{ ingredientId: UUID_2, orderedQtyBase: 50_000, unitCostPerPackPaise: 26_000 }],
    });
    expect(po.submitForApproval).toBe(true);

    const grn = createGrnSchema.parse({
      purchaseOrderId: UUID_1,
      supplierInvoiceNumber: 'SUP-INV-2026-01',
      supplierInvoiceDate: '2026-11-24',
      supplierInvoiceTotalPaise: 1_365_000,
      items: [
        {
          purchaseOrderItemId: UUID_2,
          receivedQtyBase: 50_000,
          unitCostPerPackPaise: 26_000,
        },
      ],
    });
    expect(grn.items).toHaveLength(1);

    const wastage = recordWastageSchema.parse({
      ingredientId: UUID_2,
      quantityBase: 1_500,
      reason: 'SPOILED',
      notes: 'Chiller door gasket warm shift',
      managerPin: '223344',
    });
    expect(wastage.reason).toBe('SPOILED');
  });
});
