import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeWeightedAverageCostPaise } from '@chick-city/shared';
import { createConfiguredApp } from './app.factory';
import { RedisService } from './redis/redis.module';

describe('Chick City ERP API — Phase 3 Inventory, Recipe BOM, Procurement 3-Way Match & Wastage E2E', () => {
  let app: INestApplication;
  let ownerToken = '';
  let tsrMgrToken = '';
  let tsrStoreToken = '';
  let tsrCashierToken = '';
  let kochiMgrToken = '';

  beforeAll(async () => {
    app = await createConfiguredApp();
    await app.init();

    const redis = app.get(RedisService);
    const keys = await redis.client.keys('rl:*');
    if (keys.length > 0) {
      await redis.client.del(...keys);
    }

    const ownerLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'owner@chickcity.in', password: 'ChickCity#Owner2026' })
      .expect(200);
    ownerToken = ownerLogin.body.accessToken;

    const mgrLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'manager.tsr@chickcity.in', password: 'ChickCity#Mgr2026' })
      .expect(200);
    tsrMgrToken = mgrLogin.body.accessToken;

    const storeLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'store.tsr@chickcity.in', password: 'ChickCity#Store2026' })
      .expect(200);
    tsrStoreToken = storeLogin.body.accessToken;

    const cashLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'cashier.tsr@chickcity.in', password: 'ChickCity#Cash2026' })
      .expect(200);
    tsrCashierToken = cashLogin.body.accessToken;

    const cokLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'manager.cok@chickcity.in', password: 'ChickCity#Mgr2026' })
      .expect(200);
    kochiMgrToken = cokLogin.body.accessToken;
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('auto-deducts Recipe BOM stock on POS orders, enforces ABAC PO > ₹25k & Wastage > ₹1k controls, performs 3-way GRN match & WAC update, and preserves RLS & audit hash chain', async () => {
    const server = app.getHttpServer();
    const runSuffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

    // 1. Load Thrissur inventory, suppliers, and menu
    const invBeforeRes = await request(server)
      .get('/api/v1/inventory')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .expect(200);

    const chickenIng = invBeforeRes.body.ingredients.find(
      (i: { sku: string }) => i.sku === 'ING-CHKN-BROAST',
    );
    const oilIng = invBeforeRes.body.ingredients.find(
      (i: { sku: string }) => i.sku === 'ING-OIL-FRY',
    );
    expect(chickenIng).toBeTruthy();
    expect(oilIng).toBeTruthy();

    const menuRes = await request(server)
      .get('/api/v1/menu')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);
    const broasted = menuRes.body.items.find((i: { sku: string }) => i.sku === 'CC-BRS-01');
    expect(broasted).toBeTruthy();

    // 2. POS takeaway order of 2x CC-BRS-01 triggers automatic BOM stock deduction (2 * 450g = 900g chicken)
    const orderRes = await request(server)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        channel: 'TAKEAWAY',
        customerName: 'BOM Stock Guest',
        items: [{ menuItemId: broasted.id, quantity: 2, modifierOptionIds: [] }],
      })
      .expect(201);
    const posOrder = orderRes.body.order;

    const invAfterOrderRes = await request(server)
      .get('/api/v1/inventory')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .expect(200);
    const chickenAfterOrder = invAfterOrderRes.body.ingredients.find(
      (i: { id: string }) => i.id === chickenIng.id,
    );
    expect(chickenAfterOrder.currentStockBase).toBe(chickenIng.currentStockBase - 900);

    const ledgerRes = await request(server)
      .get(`/api/v1/inventory/ledger?ingredientId=${chickenIng.id}`)
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .expect(200);
    const saleLedger = ledgerRes.body.entries.find(
      (e: { referenceId: string | null; movementType: string }) =>
        e.referenceId === posOrder.id && e.movementType === 'SALE_DEDUCTION',
    );
    expect(saleLedger).toBeTruthy();
    expect(saleLedger.qtyDeltaBase).toBe(-900);

    // 3. Wastage ABAC control: high-cost spoilage (> ₹1,000) without Manager PIN returns 403; with Manager PIN (223344) succeeds (201)
    // 5,000g (5kg) * ₹240/kg = ₹1,200 (120,000 paise) > 100,000 paise limit
    await request(server)
      .post('/api/v1/inventory/wastage')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({
        ingredientId: chickenIng.id,
        quantityBase: 5_000,
        reason: 'SPOILED',
        notes: 'Cold room compressor trip',
      })
      .expect(403);

    await request(server)
      .post('/api/v1/inventory/wastage')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({
        ingredientId: chickenIng.id,
        quantityBase: 5_000,
        reason: 'SPOILED',
        notes: 'Wrong PIN attempt',
        managerPin: '999999',
      })
      .expect(403);

    const wastageOkRes = await request(server)
      .post('/api/v1/inventory/wastage')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({
        ingredientId: chickenIng.id,
        quantityBase: 5_000,
        reason: 'SPOILED',
        notes: 'Cold room compressor trip verified',
        managerPin: '223344',
      })
      .expect(201);
    expect(wastageOkRes.body.record.totalCostPaise).toBeGreaterThan(100_000);
    expect(wastageOkRes.body.record.approvedByUser.fullName).toBe('Nikhil Menon');

    // Low-value wastage (<= ₹1,000) does NOT require Manager PIN for Store Keeper
    await request(server)
      .post('/api/v1/inventory/wastage')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({
        ingredientId: oilIng.id,
        quantityBase: 1_000, // 1L @ ~₹145
        reason: 'DROPPED_SPILL',
        notes: 'Fryer drain valve splash',
      })
      .expect(201);

    // 4. Physical stock count reconciliation
    const countTargetBase = chickenAfterOrder.currentStockBase - 5_000 + 200; // adjust +200g variance
    const countRes = await request(server)
      .post('/api/v1/inventory/stock-count')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({
        reason: 'Evening physical tray weigh-in',
        counts: [{ ingredientId: chickenIng.id, countedQtyBase: countTargetBase }],
      })
      .expect(201);
    expect(countRes.body.adjustments[0].deltaBase).toBe(200);

    // 5. Procurement: Suppliers, PO <= ₹25k (Manager approval), GRN 3-Way Match & Weighted Moving Average Cost
    const suppliersRes = await request(server)
      .get('/api/v1/procurement/suppliers')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .expect(200);
    const poultrySupplier = suppliersRes.body.suppliers.find(
      (s: { code: string }) => s.code === 'SUP-POULTRY',
    );
    expect(poultrySupplier).toBeTruthy();

    // Create PO #1: 50kg chicken @ ₹260/kg + 5% GST = ₹13,650 (1,365,000 paise) <= ₹25,000 limit
    const smallPoRes = await request(server)
      .post('/api/v1/procurement/purchase-orders')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({
        supplierId: poultrySupplier.id,
        expectedDeliveryDate: '2026-11-26',
        submitForApproval: true,
        items: [
          {
            ingredientId: chickenIng.id,
            orderedQtyBase: 50_000,
            unitCostPerPackPaise: 26_000,
            gstRateBps: 500,
          },
        ],
      })
      .expect(201);
    const smallPo = smallPoRes.body.purchaseOrder;
    expect(smallPo.totalPaise).toBe(1_365_000);
    expect(smallPo.cgstPaise).toBe(32_500);
    expect(smallPo.sgstPaise).toBe(32_500);

    // Store Keeper lacks po:approve -> 403; Thrissur Manager approves <= ₹25,000 -> 201
    await request(server)
      .post(`/api/v1/procurement/purchase-orders/${smallPo.id}/review`)
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({ decision: 'APPROVED' })
      .expect(403);

    await request(server)
      .post(`/api/v1/procurement/purchase-orders/${smallPo.id}/review`)
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .send({ decision: 'APPROVED', notes: 'Approved for next morning batch' })
      .expect(201);

    // Receive partial 25kg GRN with exact invoice match -> Weighted Moving Average Cost updated
    const preGrnStockRes = await request(server)
      .get('/api/v1/inventory')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .expect(200);
    const chickenPreGrn = preGrnStockRes.body.ingredients.find(
      (i: { id: string }) => i.id === chickenIng.id,
    );
    const expectedWac = computeWeightedAverageCostPaise(
      chickenPreGrn.currentStockBase,
      chickenPreGrn.avgCostPerPackPaise,
      25_000,
      26_000,
    );

    const invNo1 = `PINV-A-${runSuffix}`;
    const grnMatchRes = await request(server)
      .post('/api/v1/procurement/grns')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({
        purchaseOrderId: smallPo.id,
        supplierInvoiceNumber: invNo1,
        supplierInvoiceDate: '2026-11-24',
        supplierInvoiceTotalPaise: 682_500, // 25kg * 260 = 6,500 + 325 GST = ₹6,825 (682,500 paise)
        items: [
          {
            purchaseOrderItemId: smallPo.items[0].id,
            receivedQtyBase: 25_000,
            unitCostPerPackPaise: 26_000,
            batchNumber: 'BATCH-CHK-01',
          },
        ],
      })
      .expect(201);
    expect(grnMatchRes.body.grn.matchStatus).toBe('MATCHED');
    expect(grnMatchRes.body.poStatus).toBe('PARTIALLY_RECEIVED');

    // Duplicate supplier invoice number must fail (409 Conflict)
    await request(server)
      .post('/api/v1/procurement/grns')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({
        purchaseOrderId: smallPo.id,
        supplierInvoiceNumber: invNo1,
        supplierInvoiceDate: '2026-11-24',
        supplierInvoiceTotalPaise: 682_500,
        items: [
          {
            purchaseOrderItemId: smallPo.items[0].id,
            receivedQtyBase: 25_000,
            unitCostPerPackPaise: 26_000,
          },
        ],
      })
      .expect(409);

    // Check WAC updated in DB
    const postGrnStockRes = await request(server)
      .get('/api/v1/inventory')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .expect(200);
    const chickenPostGrn = postGrnStockRes.body.ingredients.find(
      (i: { id: string }) => i.id === chickenIng.id,
    );
    expect(chickenPostGrn.currentStockBase).toBe(chickenPreGrn.currentStockBase + 25_000);
    expect(chickenPostGrn.avgCostPerPackPaise).toBe(expectedWac);

    // Remaining 25kg received at different billed invoice amount -> 3-way match flags VARIANCE_FLAGGED
    const grnVarRes = await request(server)
      .post('/api/v1/procurement/grns')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({
        purchaseOrderId: smallPo.id,
        supplierInvoiceNumber: `PINV-B-${runSuffix}`,
        supplierInvoiceDate: '2026-11-24',
        supplierInvoiceTotalPaise: 700_000, // billed ₹7,000 vs ₹6,825 expected
        items: [
          {
            purchaseOrderItemId: smallPo.items[0].id,
            receivedQtyBase: 25_000,
            unitCostPerPackPaise: 26_000,
          },
        ],
      })
      .expect(201);
    expect(grnVarRes.body.grn.matchStatus).toBe('VARIANCE_FLAGGED');
    expect(grnVarRes.body.grn.variancePaise).toBe(17_500);
    expect(grnVarRes.body.poStatus).toBe('RECEIVED');

    // 6. High-Value PO (> ₹25,000 ABAC Owner limit): 120kg @ ₹260/kg + 5% GST = ₹32,760
    const largePoRes = await request(server)
      .post('/api/v1/procurement/purchase-orders')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({
        supplierId: poultrySupplier.id,
        submitForApproval: true,
        items: [
          {
            ingredientId: chickenIng.id,
            orderedQtyBase: 120_000,
            unitCostPerPackPaise: 26_000,
            gstRateBps: 500,
          },
        ],
      })
      .expect(201);
    const largePo = largePoRes.body.purchaseOrder;
    expect(largePo.totalPaise).toBeGreaterThan(2_500_000);

    // Branch Manager is blocked above ₹25,000 (403); Owner approves (201)
    await request(server)
      .post(`/api/v1/procurement/purchase-orders/${largePo.id}/review`)
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .send({ decision: 'APPROVED' })
      .expect(403);

    const ownerApproveRes = await request(server)
      .post(`/api/v1/procurement/purchase-orders/${largePo.id}/review`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ decision: 'APPROVED', notes: 'Owner authorized bulk cold storage PO' })
      .expect(201);
    expect(ownerApproveRes.body.purchaseOrder.status).toBe('APPROVED');

    // 7. Cross-branch RLS check: Kochi Manager sees zero Thrissur POs, GRNs, or wastage rows
    const kochiPos = await request(server)
      .get('/api/v1/procurement/purchase-orders')
      .set('Authorization', `Bearer ${kochiMgrToken}`)
      .expect(200);
    expect(
      kochiPos.body.purchaseOrders.some((p: { id: string }) => p.id === smallPo.id || p.id === largePo.id),
    ).toBe(false);

    const kochiWastage = await request(server)
      .get('/api/v1/inventory/wastage')
      .set('Authorization', `Bearer ${kochiMgrToken}`)
      .expect(200);
    expect(
      kochiWastage.body.records.some((w: { id: string }) => w.id === wastageOkRes.body.record.id),
    ).toBe(false);

    // 8. Cryptographic audit hash chain remains valid across all Phase 3 operations
    const verifyRes = await request(server)
      .post('/api/v1/audit-logs/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    expect(verifyRes.body.valid).toBe(true);
  });
});
