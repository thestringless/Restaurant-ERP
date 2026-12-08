import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getIndianFinancialYearCode, getIstBusinessDate } from '@chick-city/shared';
import { createConfiguredApp } from './app.factory';
import { RedisService } from './redis/redis.module';

describe('Chick City ERP API — Phase 2 GST Billing, Credit Notes, Daily Closing & Offline Sync E2E', () => {
  let app: INestApplication;
  let ownerToken = '';
  let tsrMgrToken = '';
  let tsrCashierToken = '';
  let kochiMgrToken = '';
  const tsrBranchId = '20000000-0000-4000-8000-000000000001';
  const cokBranchId = '20000000-0000-4000-8000-000000000002';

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

    const tsrMgrLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'manager.tsr@chickcity.in', password: 'ChickCity#Mgr2026' })
      .expect(200);
    tsrMgrToken = tsrMgrLogin.body.accessToken;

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

  it('enforces gap-free concurrent invoice numbers, ABAC PIN overrides, IGST, split payments, credit notes, daily closing lock, offline sync & RLS', async () => {
    const server = app.getHttpServer();
    const expectedFy = getIndianFinancialYearCode();
    const todayIst = getIstBusinessDate();

    // Load Thrissur menu items & a vacant table
    const menuRes = await request(server)
      .get('/api/v1/menu')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);

    const broasted = menuRes.body.items.find((i: { sku: string }) => i.sku === 'CC-BRS-01');
    const alfaham = menuRes.body.items.find((i: { sku: string }) => i.sku === 'CC-ALF-01');
    expect(broasted).toBeTruthy();
    expect(alfaham).toBeTruthy();

    const tablesRes = await request(server)
      .get('/api/v1/tables')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);
    const vacantTable = tablesRes.body.tables.find(
      (t: { status: string; activeOrderId: string | null }) =>
        t.status === 'VACANT' && !t.activeOrderId,
    );
    expect(vacantTable).toBeTruthy();

    // Baseline Today Cash summary before running Phase 2 E2E transactions
    const baselineClosingOverview = await request(server)
      .get(`/api/v1/closings?businessDate=${todayIst}`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);
    const baseCashSales = baselineClosingOverview.body.liveSummary.cashSalesPaise as number;
    const baseUpiSales = baselineClosingOverview.body.liveSummary.upiSalesPaise as number;
    const baseCashRefunds = baselineClosingOverview.body.liveSummary.cashRefundsPaise as number;

    // 1. Create 3 orders (1 dine-in + 2 takeaway) for concurrent gap-free GST invoice generation
    const dineInOrderRes = await request(server)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        channel: 'DINE_IN',
        tableId: vacantTable.id,
        pax: 3,
        customerName: 'Amina George',
        customerPhone: '+919847123456',
        items: [{ menuItemId: broasted.id, quantity: 1, modifierOptionIds: [] }],
      })
      .expect(201);
    const dineInOrder = dineInOrderRes.body.order;

    const takeOrder1Res = await request(server)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        channel: 'TAKEAWAY',
        items: [{ menuItemId: alfaham.id, quantity: 1, modifierOptionIds: [] }],
      })
      .expect(201);
    const takeOrder1 = takeOrder1Res.body.order;

    const takeOrder2Res = await request(server)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        channel: 'TAKEAWAY',
        items: [{ menuItemId: alfaham.id, quantity: 2, modifierOptionIds: [] }],
      })
      .expect(201);
    const takeOrder2 = takeOrder2Res.body.order;

    // Check ABAC discount: Cashier attempting >5% discount on dineInOrder without PIN -> 403
    const highDiscountPaise = Math.round(dineInOrder.subtotalPaise * 0.15);
    await request(server)
      .post('/api/v1/billing/invoices')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        orderId: dineInOrder.id,
        discountPaise: highDiscountPaise,
        discountReason: 'Guest VIP 15%',
      })
      .expect(403);

    // Cross-branch Manager PIN (Kochi manager 334455) must also be rejected in Thrissur -> 403
    await request(server)
      .post('/api/v1/billing/invoices')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        orderId: dineInOrder.id,
        discountPaise: highDiscountPaise,
        discountReason: 'Cross-branch PIN attempt',
        managerPin: '334455',
      })
      .expect(403);

    // Concurrent invoice issuance across the 3 distinct orders -> must produce gap-free sequential numbers
    const [invRes1, invRes2, invRes3] = await Promise.all([
      // Order 1 with valid Thrissur Manager PIN override (223344) for 15% discount
      request(server)
        .post('/api/v1/billing/invoices')
        .set('Authorization', `Bearer ${tsrCashierToken}`)
        .send({
          orderId: dineInOrder.id,
          discountPaise: highDiscountPaise,
          discountReason: 'Authorized VIP 15%',
          managerPin: '223344',
        }),
      // Order 2 with B2B customer GSTIN & inter-state IGST supply
      request(server)
        .post('/api/v1/billing/invoices')
        .set('Authorization', `Bearer ${tsrCashierToken}`)
        .send({
          orderId: takeOrder1.id,
          customerName: 'Apex Tech Hub',
          customerGstin: '29AABCA1234E1Z5',
          isInterState: true,
        }),
      // Order 3 standard bill
      request(server)
        .post('/api/v1/billing/invoices')
        .set('Authorization', `Bearer ${tsrCashierToken}`)
        .send({
          orderId: takeOrder2.id,
        }),
    ]);

    expect(invRes1.status).toBe(201);
    expect(invRes2.status).toBe(201);
    expect(invRes3.status).toBe(201);

    const inv1 = invRes1.body.invoice;
    const inv2 = invRes2.body.invoice;
    const inv3 = invRes3.body.invoice;

    expect(inv1.financialYear).toBe(expectedFy);
    expect(inv1.invoiceNumber.startsWith(`INV/TSR/${expectedFy}/`)).toBe(true);
    expect(inv1.cgstPaise).toBeGreaterThan(0);
    expect(inv1.sgstPaise).toBe(inv1.cgstPaise);
    expect(inv1.igstPaise).toBe(0);
    expect(inv1.maskedCustomerPhone).toContain('3456');

    expect(inv2.isInterState).toBe(true);
    expect(inv2.customerGstin).toBe('29AABCA1234E1Z5');
    expect(inv2.cgstPaise).toBe(0);
    expect(inv2.sgstPaise).toBe(0);
    expect(inv2.igstPaise).toBeGreaterThan(0);

    const seqNums = [inv1, inv2, inv3]
      .map((inv) => Number(inv.invoiceNumber.split('/').pop()))
      .sort((a, b) => a - b);
    expect(seqNums[1]).toBe(seqNums[0]! + 1);
    expect(seqNums[2]).toBe(seqNums[1]! + 1);

    // Double-billing same active order must fail (409 Conflict)
    await request(server)
      .post('/api/v1/billing/invoices')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({ orderId: dineInOrder.id })
      .expect(409);

    // Reprint GST invoice generates PrintJob preview
    const reprintRes = await request(server)
      .post(`/api/v1/billing/invoices/${inv1.id}/reprint`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({})
      .expect(201);
    expect(reprintRes.body.previewText).toContain('TAX INVOICE (DUPLICATE)');
    expect(reprintRes.body.previewText).toContain(inv1.invoiceNumber);

    // 2. Split-tender payment settlement & overpayment guard
    await request(server)
      .post(`/api/v1/billing/invoices/${inv1.id}/payments`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        payments: [{ method: 'CASH', amountPaise: inv1.payablePaise + 500 }],
      })
      .expect(400);

    const part1Paise = Math.floor(inv1.payablePaise / 2);
    const part2Paise = inv1.payablePaise - part1Paise;

    const partialPayRes = await request(server)
      .post(`/api/v1/billing/invoices/${inv1.id}/payments`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        payments: [{ method: 'CASH', amountPaise: part1Paise }],
      })
      .expect(201);
    expect(partialPayRes.body.invoice.status).toBe('PARTIALLY_PAID');

    const finalPayRes = await request(server)
      .post(`/api/v1/billing/invoices/${inv1.id}/payments`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        payments: [
          { method: 'UPI', amountPaise: part2Paise, referenceCode: 'UTR426190881234' },
        ],
      })
      .expect(201);
    expect(finalPayRes.body.invoice.status).toBe('PAID');
    expect(finalPayRes.body.releasedTableId).toBe(vacantTable.id);

    // Dine-in table should now be CLEANING; restore it to VACANT for cleanliness
    const tableCheckRes = await request(server)
      .get('/api/v1/tables')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);
    const vacatedTable = tableCheckRes.body.tables.find(
      (t: { id: string }) => t.id === vacantTable.id,
    );
    expect(vacatedTable.status).toBe('CLEANING');
    expect(vacatedTable.activeOrderId).toBeNull();
    await request(server)
      .patch(`/api/v1/tables/${vacantTable.id}/status`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({ status: 'VACANT' })
      .expect(200);

    // Settle inv3 in full CASH so inv3 can also test FULL_VOID cleanly if desired, or settle inv2 in UPI
    await request(server)
      .post(`/api/v1/billing/invoices/${inv3.id}/payments`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({ payments: [{ method: 'CASH', amountPaise: inv3.payablePaise }] })
      .expect(201);

    // 3. Immutable Credit Notes: Cashier without PIN rejected (403); with Manager PIN succeeds (201)
    const partialRefundPaise = 10_000; // ₹100
    await request(server)
      .post('/api/v1/billing/credit-notes')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        invoiceId: inv1.id,
        type: 'PARTIAL_REFUND',
        amountPaise: partialRefundPaise,
        refundMethod: 'CASH',
        reason: 'Missing coleslaw dip from combo',
      })
      .expect(403);

    const cnRes = await request(server)
      .post('/api/v1/billing/credit-notes')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        invoiceId: inv1.id,
        type: 'PARTIAL_REFUND',
        amountPaise: partialRefundPaise,
        refundMethod: 'CASH',
        reason: 'Missing coleslaw dip from combo',
        managerPin: '223344',
      })
      .expect(201);

    expect(cnRes.body.creditNote.creditNoteNumber.startsWith(`CN/TSR/${expectedFy}/`)).toBe(true);
    expect(cnRes.body.creditNote.totalAmountPaise).toBe(partialRefundPaise);
    expect(cnRes.body.invoice.status).toBe('PARTIALLY_REFUNDED');

    // Full void unpaid inv2 (Manager directly, no PIN required because actor role is BRANCH_MANAGER)
    const voidInv2Res = await request(server)
      .post('/api/v1/billing/credit-notes')
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .send({
        invoiceId: inv2.id,
        type: 'FULL_VOID',
        refundMethod: 'CASH',
        reason: 'B2B order cancelled before payment collection',
      })
      .expect(201);
    expect(voidInv2Res.body.invoice.status).toBe('VOIDED');

    // Today's live cash summary reflects net cash received & cash refund (unpaid inv2 void must NOT reduce cash drawer!)
    const updatedTodaySummary = await request(server)
      .get(`/api/v1/closings?businessDate=${todayIst}`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);
    expect(updatedTodaySummary.body.liveSummary.cashSalesPaise).toBe(
      baseCashSales + part1Paise + inv3.payablePaise,
    );
    expect(updatedTodaySummary.body.liveSummary.upiSalesPaise).toBe(baseUpiSales + part2Paise);
    expect(updatedTodaySummary.body.liveSummary.cashRefundsPaise).toBe(
      baseCashRefunds + partialRefundPaise,
    );

    // 4. Daily Closing Workflow on a free future closing date (repeat-safe across runs)
    const existingDates = new Set<string>(
      (updatedTodaySummary.body.closings as Array<{ businessDate: string }>).map(
        (c) => c.businessDate,
      ),
    );
    let testDate = '';
    for (let day = 1; day <= 365; day++) {
      const candidate = new Date(Date.UTC(2032, 0, day)).toISOString().slice(0, 10);
      if (!existingDates.has(candidate)) {
        testDate = candidate;
        break;
      }
    }
    expect(testDate).toBeTruthy();

    // Record petty cash drawer expense on testDate (₹200)
    await request(server)
      .post('/api/v1/closings/drawer-expenses')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        businessDate: testDate,
        category: 'Ice & Consumables',
        description: 'Emergency ice bag purchase',
        amountPaise: 20_000,
        paidFromDrawer: true,
        receiptRef: 'BILL-ICE-09',
      })
      .expect(201);

    // Expected cash on testDate = 500,000 opening float + 0 sales - 0 refunds - 20,000 expense = 480,000 paise (₹4,800)
    // Counted cash: 9 x ₹500 (450,000) + 1 x ₹200 (20,000) + 1 x ₹100 (10,000) = 480,000 paise -> variance 0 (or add ₹500 to test -50,000 / +50,000 variance)
    const submitClosingRes = await request(server)
      .post('/api/v1/closings/submit')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        businessDate: testDate,
        openingFloatPaise: 500_000,
        denominations: { '500': 9, '200': 2, '100': 1 }, // 4500 + 400 + 100 = ₹5,000 (500,000 paise)
        coinsPaise: 0,
        notes: 'Shift close count',
      })
      .expect(201);

    const closing = submitClosingRes.body.closing;
    expect(closing.expectedCashPaise).toBe(480_000);
    expect(closing.countedCashPaise).toBe(500_000);
    expect(closing.variancePaise).toBe(20_000); // +₹200 variance
    expect(closing.status).toBe('SUBMITTED');

    // Approve closing as Thrissur Branch Manager -> becomes APPROVED and locked
    const approveRes = await request(server)
      .post(`/api/v1/closings/${closing.id}/review`)
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .send({ decision: 'APPROVED', reviewNotes: 'Count verified' })
      .expect(201);
    expect(approveRes.body.closing.status).toBe('APPROVED');

    // Attempting to re-submit or record drawer expense after APPROVED must return 409 Conflict
    await request(server)
      .post('/api/v1/closings/submit')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        businessDate: testDate,
        openingFloatPaise: 500_000,
        denominations: { '500': 9 },
        coinsPaise: 0,
      })
      .expect(409);

    await request(server)
      .post('/api/v1/closings/drawer-expenses')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        businessDate: testDate,
        category: 'Late Attempt',
        description: 'Post lock attempt',
        amountPaise: 5000,
      })
      .expect(409);

    // 5. Offline POS Sync Batch: server enforces menu pricing, deduplicates idempotency key, blocks cross-branch
    const offlineKey = `off-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const syncRes1 = await request(server)
      .post('/api/v1/offline-sync/orders')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        orders: [
          {
            clientIdempotencyKey: offlineKey,
            capturedAtIso: new Date().toISOString(),
            branchId: tsrBranchId,
            channel: 'TAKEAWAY',
            customerName: 'Offline Guest',
            items: [{ menuItemId: broasted.id, quantity: 1 }],
            sendKot: false,
            clientQuotedTotalPaise: 100, // Deliberately tampered low ₹1 client price
          },
          {
            clientIdempotencyKey: `cross-${offlineKey}`,
            capturedAtIso: new Date().toISOString(),
            branchId: cokBranchId,
            channel: 'TAKEAWAY',
            items: [{ menuItemId: broasted.id, quantity: 1 }],
          },
        ],
      })
      .expect(201);

    expect(syncRes1.body.summary.synced).toBe(1);
    expect(syncRes1.body.summary.rejected).toBe(1);
    expect(syncRes1.body.summary.priceWarnings).toBe(1);
    const syncedEntry = syncRes1.body.results[0];
    expect(syncedEntry.status).toBe('SYNCED');
    expect(syncedEntry.serverTotalPaise).toBeGreaterThan(100);
    expect(syncedEntry.priceMismatchWarning.quotedPaise).toBe(100);

    // Re-sending identical clientIdempotencyKey skips duplicate creation
    const syncRes2 = await request(server)
      .post('/api/v1/offline-sync/orders')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        orders: [
          {
            clientIdempotencyKey: offlineKey,
            capturedAtIso: new Date().toISOString(),
            branchId: tsrBranchId,
            channel: 'TAKEAWAY',
            items: [{ menuItemId: broasted.id, quantity: 1 }],
          },
        ],
      })
      .expect(201);
    expect(syncRes2.body.summary.duplicatesSkipped).toBe(1);
    expect(syncRes2.body.results[0].orderId).toBe(syncedEntry.orderId);

    // 6. Cross-branch RLS check: Kochi Manager sees ZERO Thrissur invoices/closings
    await request(server)
      .get(`/api/v1/billing/invoices/${inv1.id}`)
      .set('Authorization', `Bearer ${kochiMgrToken}`)
      .expect(404);

    const kochiInvoicesRes = await request(server)
      .get('/api/v1/billing/invoices')
      .set('Authorization', `Bearer ${kochiMgrToken}`)
      .expect(200);
    expect(
      kochiInvoicesRes.body.invoices.some((i: { id: string }) => i.id === inv1.id),
    ).toBe(false);

    // 7. Cryptographic audit hash chain remains intact across all Phase 2 operations
    const verifyRes = await request(server)
      .post('/api/v1/audit-logs/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    expect(verifyRes.body.valid).toBe(true);
  });
});
