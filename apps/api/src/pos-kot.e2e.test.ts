import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConfiguredApp } from './app.factory';
import { RedisService } from './redis/redis.module';

describe('Chick City ERP API — Phase 1 POS, Tables & KOT E2E', () => {
  let app: INestApplication;
  let ownerToken = '';
  let cashierToken = '';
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

    const cashLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'cashier.tsr@chickcity.in', password: 'ChickCity#Cash2026' })
      .expect(200);
    cashierToken = cashLogin.body.accessToken;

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

  it('runs complete dine-in POS -> station KOT split -> add-on -> KDS -> PIN-gated void -> table transfer -> RLS -> audit chain', async () => {
    // 1. Load Thrissur menu & tables
    const menuRes = await request(app.getHttpServer())
      .get('/api/v1/menu')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(200);

    const broasted = menuRes.body.items.find(
      (i: { sku: string }) => i.sku === 'CC-BRS-01',
    );
    const alfaham = menuRes.body.items.find(
      (i: { sku: string }) => i.sku === 'CC-ALF-01',
    );
    const mintLime = menuRes.body.items.find(
      (i: { sku: string }) => i.sku === 'CC-BEV-01',
    );
    const strips = menuRes.body.items.find(
      (i: { sku: string }) => i.sku === 'CC-BRS-02',
    );
    expect(broasted).toBeTruthy();
    expect(alfaham).toBeTruthy();
    expect(mintLime).toBeTruthy();

    const halfVariant = broasted.variants.find((v: { name: string }) => v.name.includes('Half'));
    const garlicDip = broasted.modifierGroups
      .flatMap((g: { options: Array<{ id: string; name: string }> }) => g.options)
      .find((o: { name: string }) => o.name.includes('Garlic Toum'));

    // 2. Test 86-ing (out of stock toggle) blocks ordering that item
    await request(app.getHttpServer())
      .patch(`/api/v1/menu/items/${strips.id}/availability`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ isAvailable: false })
      .expect(200);

    const tablesRes = await request(app.getHttpServer())
      .get('/api/v1/tables')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(200);
    const vacantTables = tablesRes.body.tables.filter(
      (t: { status: string }) => t.status === 'VACANT',
    );
    expect(vacantTables.length).toBeGreaterThanOrEqual(2);
    const table1 = vacantTables[0];
    const table2 = vacantTables[1];

    await request(app.getHttpServer())
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        channel: 'DINE_IN',
        tableId: table1.id,
        pax: 4,
        items: [{ menuItemId: strips.id, quantity: 1 }],
      })
      .expect(400);

    // Restore availability
    await request(app.getHttpServer())
      .patch(`/api/v1/menu/items/${strips.id}/availability`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ isAvailable: true })
      .expect(200);

    // 3. Seat Table 1
    const seatRes = await request(app.getHttpServer())
      .post(`/api/v1/tables/${table1.id}/seat`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ pax: 4 })
      .expect(200);
    expect(seatRes.body.table.status).toBe('OCCUPIED');

    // 4. Create Dine-In order with GRILL + BEVERAGES items -> splits into 2 KOTs
    // Broasted Half (41000) + Garlic Toum (3000) = 44000; 2x Mint Lime (7000) = 14000 => subtotal 58000; 5% GST = 2900 => total 60900
    const orderRes = await request(app.getHttpServer())
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        channel: 'DINE_IN',
        tableId: table1.id,
        pax: 4,
        customerPhone: '+919847555111',
        items: [
          {
            menuItemId: broasted.id,
            variantId: halfVariant.id,
            modifierOptionIds: [garlicDip.id],
            quantity: 1,
            notes: 'Extra crispy',
          },
          {
            menuItemId: mintLime.id,
            quantity: 2,
          },
        ],
      })
      .expect(201);

    const order = orderRes.body.order;
    const kots = orderRes.body.kots as Array<{ id: string; kotNumber: string; station: string }>;
    expect(order.subtotalPaise).toBe(58_000);
    expect(order.taxPaise).toBe(2_900);
    expect(order.totalPaise).toBe(60_900);
    expect(kots).toHaveLength(2);
    expect(kots.map((k) => k.station).sort()).toEqual(['BEVERAGES', 'GRILL']);

    const grillKot = kots.find((k) => k.station === 'GRILL')!;
    const bevKot = kots.find((k) => k.station === 'BEVERAGES')!;

    // Verify ESC/POS print jobs were queued for both KOTs
    const jobsRes = await request(app.getHttpServer())
      .get('/api/v1/printers/jobs')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(200);
    expect(jobsRes.body.jobs.length).toBeGreaterThanOrEqual(2);

    // 5. Running-order Add-on (TANDOOR item -> Alfaham 25000 + 5% = 26250)
    const addonRes = await request(app.getHttpServer())
      .post(`/api/v1/orders/${order.id}/items`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        items: [{ menuItemId: alfaham.id, quantity: 1 }],
      })
      .expect(201);
    expect(addonRes.body.kots).toHaveLength(1);
    expect(addonRes.body.kots[0].station).toBe('TANDOOR');
    expect(addonRes.body.order.totalPaise).toBe(60_900 + 26_250);

    const tandoorKot = addonRes.body.kots[0];

    // 6. KDS status updates: move GRILL & BEV KOTs to PREPARING
    await request(app.getHttpServer())
      .patch(`/api/v1/kots/${grillKot.id}/status`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ status: 'PREPARING' })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/kots/${bevKot.id}/status`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ status: 'PREPARING' })
      .expect(200);

    // 7. Voiding PREPARING TANDOOR KOT as Cashier WITHOUT Manager PIN fails (403)
    await request(app.getHttpServer())
      .patch(`/api/v1/kots/${tandoorKot.id}/status`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ status: 'PREPARING' })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/kots/${tandoorKot.id}/void`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ reason: 'Guest cancelled add-on' })
      .expect(403);

    // With Thrissur Manager PIN (223344) succeeds (200) and restores order total to 60900
    const voidRes = await request(app.getHttpServer())
      .post(`/api/v1/kots/${tandoorKot.id}/void`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ reason: 'Guest cancelled add-on', managerPin: '223344' })
      .expect(200);
    expect(voidRes.body.order.totalPaise).toBe(60_900);
    expect(voidRes.body.approvedBy).toBe('Nikhil Menon');

    // Mark remaining GRILL & BEVERAGES KOTs READY -> order auto-becomes READY
    await request(app.getHttpServer())
      .patch(`/api/v1/kots/${grillKot.id}/status`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ status: 'READY' })
      .expect(200);
    const lastReady = await request(app.getHttpServer())
      .patch(`/api/v1/kots/${bevKot.id}/status`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ status: 'READY' })
      .expect(200);
    expect(lastReady.body.orderStatusChanged).toBe('READY');

    // 8. Transfer order from table1 to table2
    await request(app.getHttpServer())
      .post('/api/v1/tables/transfer')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ fromTableId: table1.id, toTableId: table2.id })
      .expect(200);

    const movedOrder = await request(app.getHttpServer())
      .get(`/api/v1/orders/${order.id}`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(200);
    expect(movedOrder.body.order.tableId).toBe(table2.id);

    // 9. Cross-branch RLS check: Kochi Manager sees ZERO Thrissur orders
    const kochiOrders = await request(app.getHttpServer())
      .get('/api/v1/orders')
      .set('Authorization', `Bearer ${kochiMgrToken}`)
      .expect(200);
    expect(
      kochiOrders.body.orders.some((o: { id: string }) => o.id === order.id),
    ).toBe(false);

    // Clean up test order & table2 back to VACANT so demo workspace stays tidy
    await request(app.getHttpServer())
      .patch(`/api/v1/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ status: 'COMPLETED' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/tables/${table2.id}/status`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ status: 'VACANT' })
      .expect(200);

    // 10. Verify SHA-256 audit hash chain integrity across Phase 0 + Phase 1 logs
    const verifyRes = await request(app.getHttpServer())
      .post('/api/v1/audit-logs/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    expect(verifyRes.body.valid).toBe(true);
  });
});
