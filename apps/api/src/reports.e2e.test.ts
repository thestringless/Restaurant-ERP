import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getIstBusinessDate } from '@chick-city/shared';
import { createConfiguredApp } from './app.factory';
import { RedisService } from './redis/redis.module';

describe('Chick City ERP API — Phase 6 Analytics, Table Occupancy (RevPASH), P&L & GST Reports E2E', () => {
  let app: INestApplication;
  let ownerToken = '';
  let tsrMgrToken = '';
  let tsrAccountantToken = '';
  let tsrCashierToken = '';
  let tsrStoreToken = '';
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

    const accLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'accountant.tsr@chickcity.in', password: 'ChickCity#Acc2026' })
      .expect(200);
    tsrAccountantToken = accLogin.body.accessToken;

    const cashLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'cashier.tsr@chickcity.in', password: 'ChickCity#Cash2026' })
      .expect(200);
    tsrCashierToken = cashLogin.body.accessToken;

    const storeLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'store.tsr@chickcity.in', password: 'ChickCity#Store2026' })
      .expect(200);
    tsrStoreToken = storeLogin.body.accessToken;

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

  it('serves live executive summary, sales & time patterns, RevPASH table occupancy, exact P&L, GSTR-1/HSN/ITC exports, RBAC, RLS & Audit Chain', async () => {
    const server = app.getHttpServer();
    const runSuffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
    const todayIst = getIstBusinessDate(new Date());

    // 1. Seed a controlled live transaction set:
    //    (a) Dine-in order on vacant table -> B2B GST invoice (customerGstin) -> Full UPI payment (closes session)
    //    (b) Takeaway order -> B2C GST invoice -> CASH payment -> Partial Credit Note
    //    (c) Approved input-GST Operating Expense -> populates Purchase ITC register
    const [menuRes, tablesRes] = await Promise.all([
      request(server)
        .get('/api/v1/menu')
        .set('Authorization', `Bearer ${tsrCashierToken}`)
        .expect(200),
      request(server)
        .get('/api/v1/tables')
        .set('Authorization', `Bearer ${tsrCashierToken}`)
        .expect(200),
    ]);

    const broasted = menuRes.body.items.find((i: { sku: string }) => i.sku === 'CC-BRS-01');
    const alfaham = menuRes.body.items.find((i: { sku: string }) => i.sku === 'CC-ALF-01');
    const vacantTable = tablesRes.body.tables.find(
      (t: { status: string; activeOrderId: string | null }) =>
        t.status === 'VACANT' && !t.activeOrderId,
    );
    expect(broasted).toBeTruthy();
    expect(alfaham).toBeTruthy();
    expect(vacantTable).toBeTruthy();

    const dineInOrderRes = await request(server)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        channel: 'DINE_IN',
        tableId: vacantTable.id,
        pax: 3,
        customerName: `Corporate Guest ${runSuffix}`,
        items: [{ menuItemId: broasted.id, quantity: 2 }],
      })
      .expect(201);
    const dineInOrderId = dineInOrderRes.body.order.id as string;

    const b2bCustomerGstin = '32AABCC1234D1Z5';
    const b2bInvRes = await request(server)
      .post('/api/v1/billing/invoices')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        orderId: dineInOrderId,
        customerName: `Corporate Guest ${runSuffix}`,
        customerGstin: b2bCustomerGstin,
        isInterState: false,
      })
      .expect(201);
    const b2bInvoice = b2bInvRes.body.invoice;

    await request(server)
      .post(`/api/v1/billing/invoices/${b2bInvoice.id}/payments`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        payments: [{ method: 'UPI', amountPaise: b2bInvoice.payablePaise }],
      })
      .expect(201);

    const takeawayOrderRes = await request(server)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        channel: 'TAKEAWAY',
        customerName: `Retail Guest ${runSuffix}`,
        items: [{ menuItemId: alfaham.id, quantity: 2 }],
      })
      .expect(201);

    const b2cInvRes = await request(server)
      .post('/api/v1/billing/invoices')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        orderId: takeawayOrderRes.body.order.id,
        customerName: `Retail Guest ${runSuffix}`,
        isInterState: false,
      })
      .expect(201);
    const b2cInvoice = b2cInvRes.body.invoice;

    await request(server)
      .post(`/api/v1/billing/invoices/${b2cInvoice.id}/payments`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        payments: [{ method: 'CASH', amountPaise: b2cInvoice.payablePaise }],
      })
      .expect(201);

    const cnRes = await request(server)
      .post('/api/v1/billing/credit-notes')
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .send({
        invoiceId: b2cInvoice.id,
        type: 'PARTIAL_REFUND',
        amountPaise: 10_500, // ₹105 (₹100 taxable + ₹5 GST)
        refundMethod: 'CASH',
        reason: `Phase 6 E2E partial credit note ${runSuffix}`,
      })
      .expect(201);
    const createdCreditNote = cnRes.body.creditNote;

    const expCreateRes = await request(server)
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .send({
        category: 'PACKAGING_SUPPLIES',
        vendorName: `Thrissur PackCo ${runSuffix}`,
        description: 'Foil & takeaway boxes',
        expenseDate: todayIst,
        amountPaise: 50_000,
        taxPaise: 9_000,
        receiptRef: `PACK-${runSuffix}`,
      })
      .expect(201);

    await request(server)
      .post(`/api/v1/expenses/${expCreateRes.body.expense.id}/review`)
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .send({ decision: 'APPROVED', notes: 'Approved for ITC test' })
      .expect(201);

    // 2. Executive Summary (Today) & RBAC gating on P&L profit
    const execCashierRes = await request(server)
      .get('/api/v1/reports/executive-summary?preset=TODAY')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);
    expect(execCashierRes.body.kpis.netSalesPaise).toBeGreaterThan(0);
    expect(execCashierRes.body.hourlySales).toHaveLength(24);
    expect(execCashierRes.body.kpis.operatingProfitPaise).toBeNull();
    expect(execCashierRes.body.pnlSnapshot).toBeNull();

    const execMgrRes = await request(server)
      .get('/api/v1/reports/executive-summary?preset=TODAY')
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .expect(200);
    expect(typeof execMgrRes.body.kpis.operatingProfitPaise).toBe('number');
    expect(execMgrRes.body.pnlSnapshot).toBeTruthy();

    // 3. Sales & Time Patterns Analytics
    await request(server)
      .get('/api/v1/reports/sales-analytics?preset=LAST_30_DAYS')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .expect(403);

    const salesRes = await request(server)
      .get('/api/v1/reports/sales-analytics?preset=LAST_30_DAYS')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);
    expect(salesRes.body.kpis.netSalesPaise).toBeGreaterThan(0);
    expect(salesRes.body.topItems.length).toBeGreaterThanOrEqual(2);
    expect(['STAR', 'PLOWHORSE', 'PUZZLE', 'DOG']).toContain(salesRes.body.topItems[0].quadrant);
    expect(salesRes.body.hourlyPattern).toHaveLength(24);
    expect(salesRes.body.weekdayPattern).toHaveLength(7);
    expect(salesRes.body.heatmap).toHaveLength(168);

    // 4. Table Occupancy & RevPASH Report
    const tableReportRes = await request(server)
      .get('/api/v1/reports/table-occupancy?preset=TODAY&operatingHoursPerDay=12')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);
    expect(tableReportRes.body.kpis.totalSeats).toBeGreaterThan(0);
    expect(tableReportRes.body.kpis.totalSessions).toBeGreaterThanOrEqual(1);
    expect(tableReportRes.body.kpis.revPashPaise).toBeGreaterThan(0);
    expect(tableReportRes.body.bySection.length).toBeGreaterThanOrEqual(1);
    expect(tableReportRes.body.byTable.length).toBeGreaterThanOrEqual(1);

    // 5. Profit & Loss Statement & RBAC
    await request(server)
      .get('/api/v1/reports/profit-loss?preset=THIS_MONTH')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(403);

    const pnlRes = await request(server)
      .get('/api/v1/reports/profit-loss?preset=THIS_MONTH')
      .set('Authorization', `Bearer ${tsrAccountantToken}`)
      .expect(200);
    const s = pnlRes.body.summary;
    expect(s.netSalesPaise).toBe(
      s.grossInvoicedExTaxPaise - s.discountsPaise - s.creditNotesExTaxPaise,
    );
    expect(s.grossProfitPaise).toBe(s.netSalesPaise - s.totalCogsPaise);
    expect(s.operatingProfitPaise).toBe(
      s.grossProfitPaise - s.totalAggregatorCostPaise - s.totalOpexPaise,
    );

    // 6. GST Report (GSTR-1 B2B/B2C, HSN, Credit Notes, Purchase ITC) + Audit Export Log
    const gstRes = await request(server)
      .get('/api/v1/reports/gst?preset=TODAY&export=true')
      .set('Authorization', `Bearer ${tsrAccountantToken}`)
      .expect(200);
    expect(
      gstRes.body.b2bInvoices.some(
        (inv: { invoiceNumber: string; customerGstin: string }) =>
          inv.invoiceNumber === b2bInvoice.invoiceNumber && inv.customerGstin === b2bCustomerGstin,
      ),
    ).toBe(true);
    expect(
      gstRes.body.hsnSummary.some((h: { hsnCode: string }) => h.hsnCode === '996331'),
    ).toBe(true);
    expect(
      gstRes.body.creditNotesRegister.some(
        (c: { creditNoteNumber: string }) =>
          c.creditNoteNumber === createdCreditNote.creditNoteNumber,
      ),
    ).toBe(true);
    expect(
      gstRes.body.purchaseItcRegister.some(
        (p: { referenceNumber: string }) =>
          p.referenceNumber === expCreateRes.body.expense.expenseNumber,
      ),
    ).toBe(true);

    const liab = gstRes.body.liabilitySummary;
    expect(liab.netTaxableSupplyPaise).toBe(liab.outwardTaxablePaise - liab.cnTaxablePaise);
    expect(liab.netPayableTotalPaise).toBe(
      liab.netPayableCgstPaise + liab.netPayableSgstPaise + liab.netPayableIgstPaise,
    );

    // 7. Cross-branch RLS isolation: Kochi Manager sees zero Thrissur invoices
    const kochiGstRes = await request(server)
      .get('/api/v1/reports/gst?preset=TODAY')
      .set('Authorization', `Bearer ${kochiMgrToken}`)
      .expect(200);
    expect(
      kochiGstRes.body.b2bInvoices.some(
        (inv: { invoiceNumber: string }) => inv.invoiceNumber === b2bInvoice.invoiceNumber,
      ),
    ).toBe(false);

    // 8. Audit hash chain verification remains intact after GST export logging
    const verifyRes = await request(server)
      .post('/api/v1/audit-logs/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);
    expect(verifyRes.body.valid).toBe(true);
  });
});
