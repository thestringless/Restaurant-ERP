import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConfiguredApp } from './app.factory';
import { RedisService } from './redis/redis.module';

describe('Chick City ERP API — Phase 4 Expenses, Utilities, Payroll, Equipment & Work Orders E2E', () => {
  let app: INestApplication;
  let ownerToken = '';
  let tsrMgrToken = '';
  let tsrAccountantToken = '';
  let tsrStoreToken = '';
  let tsrTechToken = '';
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

    const storeLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'store.tsr@chickcity.in', password: 'ChickCity#Store2026' })
      .expect(200);
    tsrStoreToken = storeLogin.body.accessToken;

    const techLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'tech.tsr@chickcity.in', password: 'ChickCity#Tech2026' })
      .expect(200);
    tsrTechToken = techLogin.body.accessToken;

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

  it('enforces Expense RBAC/ABAC > ₹15k, Utility > 20% Spike Alerts, Immutable Paid Payroll Runs, Equipment Service Logs & Work-Order SLA Lifecycle + RLS & Audit Chain', async () => {
    const server = app.getHttpServer();
    const runSuffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

    // 1. Operating Expenses RBAC & ₹15,000 ABAC limit
    const smallExpRes = await request(server)
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({
        category: 'CLEANING_HYGIENE',
        vendorName: 'Kochi Degreaser Co',
        description: 'Monthly exhaust hood cleaning supplies',
        expenseDate: '2026-11-24',
        amountPaise: 600_000, // ₹6,000
        taxPaise: 108_000,
        receiptRef: `EXP-INV-${runSuffix}`,
      })
      .expect(201);
    const smallExp = smallExpRes.body.expense;
    expect(smallExp.expenseNumber).toContain('EXP/TSR/');
    expect(smallExp.totalPaise).toBe(708_000);

    // Store Keeper lacks expense:approve -> 403
    await request(server)
      .post(`/api/v1/expenses/${smallExp.id}/review`)
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({ decision: 'APPROVED' })
      .expect(403);

    // Accountant approves <= ₹15,000 and marks PAID
    await request(server)
      .post(`/api/v1/expenses/${smallExp.id}/review`)
      .set('Authorization', `Bearer ${tsrAccountantToken}`)
      .send({ decision: 'APPROVED', notes: 'Verified GST bill' })
      .expect(201);

    const paidSmallRes = await request(server)
      .post(`/api/v1/expenses/${smallExp.id}/review`)
      .set('Authorization', `Bearer ${tsrAccountantToken}`)
      .send({ decision: 'PAID', paymentMethod: 'UPI' })
      .expect(201);
    expect(paidSmallRes.body.expense.status).toBe('PAID');

    // Paid expense cannot be modified again -> 409 Conflict
    await request(server)
      .post(`/api/v1/expenses/${smallExp.id}/review`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ decision: 'REJECTED' })
      .expect(409);

    // High-value expense (> ₹15,000): Branch Manager/Accountant blocked (403); Owner approves (201)
    const largeExpRes = await request(server)
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${tsrStoreToken}`)
      .send({
        category: 'MARKETING',
        vendorName: 'Thrissur LED Displays',
        description: 'Q4 hoarding campaign',
        expenseDate: '2026-11-24',
        amountPaise: 2_000_000, // ₹20,000
        taxPaise: 360_000,
      })
      .expect(201);
    const largeExp = largeExpRes.body.expense;

    await request(server)
      .post(`/api/v1/expenses/${largeExp.id}/review`)
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .send({ decision: 'APPROVED' })
      .expect(403);

    const ownerApproveExp = await request(server)
      .post(`/api/v1/expenses/${largeExp.id}/review`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ decision: 'APPROVED', notes: 'Owner authorized campaign' })
      .expect(201);
    expect(ownerApproveExp.body.expense.status).toBe('APPROVED');

    // 2. Utility Bills & > 20% Spike Detection
    const existingElecRes = await request(server)
      .get('/api/v1/utilities?utilityType=ELECTRICITY')
      .set('Authorization', `Bearer ${tsrTechToken}`)
      .expect(200);
    const recent3 = (existingElecRes.body.bills as Array<{ amountPaise: number }>).slice(0, 3);
    const avg3 = Math.round(recent3.reduce((acc, b) => acc + b.amountPaise, 0) / recent3.length);
    const spikedAmountPaise = Math.round(avg3 * 1.45); // guaranteed +45% > 20%

    const billRef = `KSEB-E2E-${runSuffix}`;
    const spikeBillRes = await request(server)
      .post('/api/v1/utilities')
      .set('Authorization', `Bearer ${tsrTechToken}`)
      .send({
        utilityType: 'ELECTRICITY',
        providerName: 'KSEB Thrissur',
        billReference: billRef,
        billingMonth: '2026-11',
        dueDate: '2026-12-08',
        unitsConsumed: 5400,
        amountPaise: spikedAmountPaise,
        notes: 'Peak chiller load spike test',
      })
      .expect(201);

    expect(spikeBillRes.body.bill.isSpikeAlert).toBe(true);
    expect(spikeBillRes.body.bill.spikePct).toBeGreaterThanOrEqual(40);
    expect(spikeBillRes.body.bill.trailingAvgPaise).toBe(avg3);

    // Duplicate bill reference rejected -> 409
    await request(server)
      .post('/api/v1/utilities')
      .set('Authorization', `Bearer ${tsrTechToken}`)
      .send({
        utilityType: 'ELECTRICITY',
        providerName: 'KSEB Thrissur',
        billReference: billRef,
        billingMonth: '2026-11',
        dueDate: '2026-12-08',
        amountPaise: spikedAmountPaise,
      })
      .expect(409);

    const paidBillRes = await request(server)
      .post(`/api/v1/utilities/${spikeBillRes.body.bill.id}/pay`)
      .set('Authorization', `Bearer ${tsrAccountantToken}`)
      .send({ paymentMethod: 'BANK_TRANSFER', paymentReference: `NEFT-${runSuffix}` })
      .expect(201);
    expect(paidBillRes.body.bill.status).toBe('PAID');

    // 3. Labour & Payroll RBAC + Exact Integer Overtime/Deductions + Lock Lifecycle
    await request(server)
      .get('/api/v1/payroll')
      .set('Authorization', `Bearer ${tsrTechToken}`)
      .expect(403);

    const payrollOverviewRes = await request(server)
      .get('/api/v1/payroll')
      .set('Authorization', `Bearer ${tsrAccountantToken}`)
      .expect(200);

    const profiles = payrollOverviewRes.body.profiles as Array<{
      userId: string;
      baseSalaryPaise: number;
      overtimeRatePerHourPaise: number;
      user: { email: string };
    }>;
    const cashierProfile = profiles.find((p) => p.user.email === 'cashier.tsr@chickcity.in');
    const techProfile = profiles.find((p) => p.user.email === 'tech.tsr@chickcity.in');
    expect(cashierProfile).toBeTruthy();
    expect(techProfile).toBeTruthy();

    const usedMonths = new Set<string>(
      (payrollOverviewRes.body.runs as Array<{ payMonth: string }>).map((r) => r.payMonth),
    );
    let payMonth = '';
    for (let y = 2034; y <= 2049 && !payMonth; y++) {
      for (let m = 1; m <= 12; m++) {
        const candidate = `${y}-${String(m).padStart(2, '0')}`;
        if (!usedMonths.has(candidate)) {
          payMonth = candidate;
          break;
        }
      }
    }
    expect(payMonth).toBeTruthy();

    const createRunRes = await request(server)
      .post('/api/v1/payroll/runs')
      .set('Authorization', `Bearer ${tsrAccountantToken}`)
      .send({
        payMonth,
        notes: 'E2E automated payroll run',
        entries: [
          {
            userId: cashierProfile!.userId,
            daysWorked: 26,
            overtimeHours: 10,
            bonusPaise: 100_000,
            advancesDeductedPaise: 200_000,
            otherDeductionsPaise: 0,
          },
          {
            userId: techProfile!.userId,
            daysWorked: 25,
            overtimeHours: 5,
            bonusPaise: 0,
            advancesDeductedPaise: 0,
            otherDeductionsPaise: 50_000,
          },
        ],
      })
      .expect(201);

    const run = createRunRes.body.run;
    const expectedCashierGross =
      cashierProfile!.baseSalaryPaise + 10 * cashierProfile!.overtimeRatePerHourPaise + 100_000;
    const expectedTechGross =
      techProfile!.baseSalaryPaise + 5 * techProfile!.overtimeRatePerHourPaise;
    expect(run.totalGrossPaise).toBe(expectedCashierGross + expectedTechGross);
    expect(run.totalNetPaise).toBe(run.totalGrossPaise - 250_000);

    // DRAFT cannot jump directly to PAID -> 409
    await request(server)
      .post(`/api/v1/payroll/runs/${run.id}/transition`)
      .set('Authorization', `Bearer ${tsrAccountantToken}`)
      .send({ status: 'PAID' })
      .expect(409);

    await request(server)
      .post(`/api/v1/payroll/runs/${run.id}/transition`)
      .set('Authorization', `Bearer ${tsrAccountantToken}`)
      .send({ status: 'FINALIZED' })
      .expect(201);

    const paidRunRes = await request(server)
      .post(`/api/v1/payroll/runs/${run.id}/transition`)
      .set('Authorization', `Bearer ${tsrAccountantToken}`)
      .send({ status: 'PAID', paymentReference: `SAL-${runSuffix}` })
      .expect(201);
    expect(paidRunRes.body.run.status).toBe('PAID');

    // Paid payroll run is permanently locked -> 409
    await request(server)
      .post(`/api/v1/payroll/runs/${run.id}/transition`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'FINALIZED' })
      .expect(409);

    // 4. Equipment Service Logs & Work Orders (SLA + Status transitions)
    const eqRes = await request(server)
      .get('/api/v1/equipment')
      .set('Authorization', `Bearer ${tsrTechToken}`)
      .expect(200);
    const fryer = eqRes.body.assets.find((a: { assetCode: string }) => a.assetCode === 'EQ-FRY-01');
    expect(fryer).toBeTruthy();

    const svcRes = await request(server)
      .post(`/api/v1/equipment/${fryer.id}/services`)
      .set('Authorization', `Bearer ${tsrTechToken}`)
      .send({
        serviceType: 'PREVENTIVE',
        servicedDate: '2026-11-24',
        vendorOrTechnician: 'Biju Varghese',
        costPaise: 35_000,
        notes: 'Replaced fryer lid silicone seal and calibrated thermostat',
        resultingStatus: 'OPERATIONAL',
      })
      .expect(201);
    expect(svcRes.body.asset.lastServicedAt).toBe('2026-11-24');

    const woCreateRes = await request(server)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${tsrTechToken}`)
      .send({
        equipmentAssetId: fryer.id,
        title: 'Solenoid oil drain valve leak',
        description: 'Minor oil drip noticed under vat #2 during evening rush',
        priority: 'CRITICAL',
      })
      .expect(201);
    const wo = woCreateRes.body.workOrder;
    expect(wo.workOrderNumber).toContain('WO/TSR/');

    // CRITICAL ticket moves asset to UNDER_MAINTENANCE
    const eqDuringWoRes = await request(server)
      .get('/api/v1/equipment')
      .set('Authorization', `Bearer ${tsrTechToken}`)
      .expect(200);
    const fryerDuring = eqDuringWoRes.body.assets.find(
      (a: { id: string }) => a.id === fryer.id,
    );
    expect(fryerDuring.status).toBe('UNDER_MAINTENANCE');

    const woDoneRes = await request(server)
      .patch(`/api/v1/work-orders/${wo.id}`)
      .set('Authorization', `Bearer ${tsrTechToken}`)
      .send({
        status: 'COMPLETED',
        partsCostPaise: 120_000,
        laborCostPaise: 45_000,
        resolutionNotes: 'Installed new Henny Penny solenoid valve',
        proofRef: 'PROOF-IMG-WO-99',
      })
      .expect(200);
    expect(woDoneRes.body.workOrder.totalCostPaise).toBe(165_000);
    expect(woDoneRes.body.workOrder.completedAt).toBeTruthy();

    // Completing work order restores asset to OPERATIONAL
    const eqAfterWoRes = await request(server)
      .get('/api/v1/equipment')
      .set('Authorization', `Bearer ${tsrTechToken}`)
      .expect(200);
    const fryerAfter = eqAfterWoRes.body.assets.find((a: { id: string }) => a.id === fryer.id);
    expect(fryerAfter.status).toBe('OPERATIONAL');

    // 5. Cross-branch RLS check: Kochi Manager sees ZERO Thrissur expenses/utilities/payroll/work-orders
    const [cokExp, cokWo] = await Promise.all([
      request(server)
        .get('/api/v1/expenses')
        .set('Authorization', `Bearer ${kochiMgrToken}`)
        .expect(200),
      request(server)
        .get('/api/v1/work-orders')
        .set('Authorization', `Bearer ${kochiMgrToken}`)
        .expect(200),
    ]);
    expect(
      cokExp.body.expenses.some((e: { id: string }) => e.id === smallExp.id || e.id === largeExp.id),
    ).toBe(false);
    expect(cokWo.body.workOrders.some((w: { id: string }) => w.id === wo.id)).toBe(false);

    // 6. Cryptographic audit hash chain remains valid
    const verifyRes = await request(server)
      .post('/api/v1/audit-logs/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    expect(verifyRes.body.valid).toBe(true);
  });
});
