import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signWebhookPayload } from '@chick-city/shared/crypto';
import { createConfiguredApp } from './app.factory';
import { RedisService } from './redis/redis.module';

const ZOMATO_TSR_WHSEC = 'chick_city_zomato_whsec_TSR_2026';
const SWIGGY_TSR_WHSEC = 'chick_city_swiggy_whsec_TSR_2026';

describe('Chick City ERP API — Phase 5 Zomato & Swiggy Live Webhook & Order Sync E2E', () => {
  let app: INestApplication;
  let ownerToken = '';
  let tsrMgrToken = '';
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

  it('enforces HMAC-SHA256 webhook verification, replay protection, POS/KOT/BOM/GST lifecycle, 86 sync, RBAC, RLS & Audit Chain', async () => {
    const server = app.getHttpServer();
    const runSuffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

    // 1. Security: invalid HMAC signature & stale timestamp & unknown outlet
    const probePayload = {
      eventId: `probe-evt-${runSuffix}`,
      eventType: 'ORDER_PLACED',
      externalOrderId: `ZOM-PROBE-${runSuffix}`,
      items: [{ externalItemId: 'ZOM-BRS-01', name: 'Classic Broasted', quantity: 1, unitPricePaise: 28000 }],
    };
    const probeRaw = JSON.stringify(probePayload);
    const nowSec = Math.floor(Date.now() / 1000);

    await request(server)
      .post('/api/v1/webhooks/aggregators/zomato/ZOM-TSR-001')
      .set('Sec-Fetch-Site', 'cross-site')
      .set('Sec-Fetch-Mode', 'cors')
      .set('Content-Type', 'application/json')
      .set('x-aggregator-timestamp', String(nowSec))
      .set('x-aggregator-signature', '0'.repeat(64))
      .send(probeRaw)
      .expect(401);

    const staleTs = nowSec - 600; // > 300s replay window
    const staleSig = signWebhookPayload(probeRaw, staleTs, ZOMATO_TSR_WHSEC);
    await request(server)
      .post('/api/v1/webhooks/aggregators/zomato/ZOM-TSR-001')
      .set('Content-Type', 'application/json')
      .set('x-aggregator-timestamp', String(staleTs))
      .set('x-aggregator-signature', staleSig)
      .send(probeRaw)
      .expect(401);

    await request(server)
      .post('/api/v1/webhooks/aggregators/zomato/UNKNOWN-OUTLET-999')
      .set('Content-Type', 'application/json')
      .set('x-aggregator-timestamp', String(nowSec))
      .set('x-aggregator-signature', staleSig)
      .send(probeRaw)
      .expect(404);

    // 2. Signed Zomato ORDER_PLACED webhook ingestion & idempotent duplicate event handling
    const zomOrderId = `ZOM-E2E-${runSuffix}`;
    const zomPayload = {
      eventId: `evt-zom-${runSuffix}`,
      eventType: 'ORDER_PLACED',
      externalOrderId: zomOrderId,
      displayCode: `#ZOM-${runSuffix.slice(-4)}`,
      customerName: 'Aishwarya Menon',
      customerPhone: '+919847555111',
      deliveryAddress: 'Swaraj Round North, Thrissur',
      riderName: 'Vijith Zomato',
      riderPhone: '+919744111222',
      grossAmountPaise: 63_000, // 2x Broasted (28000*2=56000) + 1x Mint Lime (7000) = ₹630
      restaurantDiscountPaise: 0,
      platformDiscountPaise: 5_000,
      items: [
        {
          externalItemId: 'ZOM-BRS-01',
          name: 'Chick City Classic Broasted',
          quantity: 2,
          unitPricePaise: 28_000,
          notes: 'Extra garlic toum',
        },
        {
          externalItemId: 'ZOM-BEV-01',
          name: 'Fresh Mint Lime Cooler',
          quantity: 1,
          unitPricePaise: 7_000,
        },
      ],
    };
    const zomRaw = JSON.stringify(zomPayload);
    const zomSig = signWebhookPayload(zomRaw, nowSec, ZOMATO_TSR_WHSEC);

    const zomIngestRes = await request(server)
      .post('/api/v1/webhooks/aggregators/zomato/ZOM-TSR-001')
      .set('Sec-Fetch-Site', 'cross-site')
      .set('Sec-Fetch-Mode', 'cors')
      .set('Content-Type', 'application/json')
      .set('x-aggregator-timestamp', String(nowSec))
      .set('x-aggregator-signature', `sha256=${zomSig}`)
      .send(zomRaw)
      .expect(200);
    expect(zomIngestRes.body.accepted).toBe(true);
    expect(zomIngestRes.body.duplicate).toBe(false);
    const aggZomatoOrderId = zomIngestRes.body.aggregatorOrderId as string;
    expect(aggZomatoOrderId).toBeTruthy();

    // Replay same eventId -> idempotent 200 duplicate: true
    const zomDupRes = await request(server)
      .post('/api/v1/webhooks/aggregators/zomato/ZOM-TSR-001')
      .set('Content-Type', 'application/json')
      .set('x-aggregator-timestamp', String(nowSec))
      .set('x-aggregator-signature', zomSig)
      .send(zomRaw)
      .expect(200);
    expect(zomDupRes.body.duplicate).toBe(true);
    expect(zomDupRes.body.aggregatorOrderId).toBe(aggZomatoOrderId);

    // 3. Inspect overview: verify masked phone, secret redaction & integer payout calculation
    const overviewBeforeAccept = await request(server)
      .get('/api/v1/aggregators/overview?platform=ZOMATO')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);

    const overviewSerialized = JSON.stringify(overviewBeforeAccept.body);
    expect(overviewSerialized).not.toContain('+919847555111');
    expect(overviewSerialized).not.toContain(ZOMATO_TSR_WHSEC);
    expect(overviewSerialized).not.toContain(SWIGGY_TSR_WHSEC);

    const zomOrderView = overviewBeforeAccept.body.orders.find(
      (o: { id: string }) => o.id === aggZomatoOrderId,
    );
    expect(zomOrderView).toBeTruthy();
    expect(zomOrderView.status).toBe('NEW');
    expect(zomOrderView.maskedCustomerPhone).toBe('+91 ••••••5111');
    // 22% of 63000 = 13860; 18% GST of 13860 = 2495; 0.1% TDS of 63000 = 63; net = 63000 - 13860 - 2495 - 63 = 46582
    expect(zomOrderView.commissionPaise).toBe(13_860);
    expect(zomOrderView.commissionGstPaise).toBe(2_495);
    expect(zomOrderView.tdsPaise).toBe(63);
    expect(zomOrderView.netPayoutPaise).toBe(46_582);

    // 4. Record initial Whole Chicken (Broasted Cut) stock before accepting order
    const invBeforeRes = await request(server)
      .get('/api/v1/inventory?search=ING-CHKN-BROAST')
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .expect(200);
    const chickenBefore = invBeforeRes.body.ingredients.find(
      (i: { sku: string }) => i.sku === 'ING-CHKN-BROAST',
    );
    expect(chickenBefore).toBeTruthy();
    const qtyBeforeBase = chickenBefore.currentStockBase as number;

    // 5. Accept Zomato Order -> creates core Order, dispatches KDS KOTs, deducts BOM stock & issues GST Invoice
    const acceptRes = await request(server)
      .post(`/api/v1/aggregators/orders/${aggZomatoOrderId}/accept`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({ prepTimeMinutes: 18 })
      .expect(200);

    expect(acceptRes.body.aggregatorOrder.status).toBe('PREPARING');
    expect(acceptRes.body.order.channel).toBe('ZOMATO');
    expect(acceptRes.body.kots.length).toBeGreaterThanOrEqual(2); // GRILL + BEVERAGES stations
    const linkedOrderId = acceptRes.body.order.id as string;
    const linkedInvoiceId = acceptRes.body.invoiceId as string;
    expect(linkedInvoiceId).toBeTruthy();

    // KDS shows linked KOT tickets
    const kdsRes = await request(server)
      .get('/api/v1/kots?activeOnly=true')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);
    const matchingKots = kdsRes.body.kots.filter(
      (k: { orderId: string }) => k.orderId === linkedOrderId,
    );
    expect(matchingKots.length).toBe(acceptRes.body.kots.length);

    // BOM Stock deducted: qty 2 * 450g = 900g deducted from ING-CHKN-BROAST
    const invAfterRes = await request(server)
      .get('/api/v1/inventory?search=ING-CHKN-BROAST')
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .expect(200);
    const chickenAfter = invAfterRes.body.ingredients.find(
      (i: { sku: string }) => i.sku === 'ING-CHKN-BROAST',
    );
    expect(chickenAfter.currentStockBase).toBe(qtyBeforeBase - 900);

    // 6. Ready & Handover lifecycle -> settles GST Invoice as PAID via WALLET and COMPLETED core order
    const readyRes = await request(server)
      .post(`/api/v1/aggregators/orders/${aggZomatoOrderId}/ready`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({})
      .expect(200);
    expect(readyRes.body.aggregatorOrder.status).toBe('READY_FOR_PICKUP');

    const handoverRes = await request(server)
      .post(`/api/v1/aggregators/orders/${aggZomatoOrderId}/handover`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({})
      .expect(200);
    expect(handoverRes.body.aggregatorOrder.status).toBe('PICKED_UP');

    const invDetailRes = await request(server)
      .get(`/api/v1/billing/invoices/${linkedInvoiceId}`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);
    expect(invDetailRes.body.invoice.status).toBe('PAID');
    expect(invDetailRes.body.invoice.payments.some((p: { method: string }) => p.method === 'WALLET')).toBe(
      true,
    );

    const orderDetailRes = await request(server)
      .get(`/api/v1/orders/${linkedOrderId}`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .expect(200);
    expect(orderDetailRes.body.order.status).toBe('COMPLETED');

    // 7. Signed Swiggy ORDER_PLACED webhook -> reject validation + reject flow
    const swiggyOrderId = `SWG-E2E-${runSuffix}`;
    const swiggyPayload = {
      eventId: `evt-swg-${runSuffix}`,
      eventType: 'ORDER_PLACED',
      externalOrderId: swiggyOrderId,
      customerName: 'Karthik Subramanian',
      customerPhone: '+919847222333',
      deliveryAddress: 'Poonkunnam, Thrissur',
      items: [
        {
          externalItemId: 'SWG-ALF-01',
          name: 'Charcoal Peri-Peri Alfaham',
          quantity: 1,
          unitPricePaise: 25_000,
        },
      ],
    };
    const swgRaw = JSON.stringify(swiggyPayload);
    const swgSig = signWebhookPayload(swgRaw, nowSec, SWIGGY_TSR_WHSEC);

    const swgRes = await request(server)
      .post('/api/v1/webhooks/aggregators/swiggy/SWG-TSR-001')
      .set('Content-Type', 'application/json')
      .set('x-aggregator-timestamp', String(nowSec))
      .set('x-aggregator-signature', swgSig)
      .send(swgRaw)
      .expect(200);
    const aggSwiggyOrderId = swgRes.body.aggregatorOrderId as string;

    await request(server)
      .post(`/api/v1/aggregators/orders/${aggSwiggyOrderId}/reject`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({ reason: 'ok' }) // < 3 chars -> 400
      .expect(400);

    const rejectRes = await request(server)
      .post(`/api/v1/aggregators/orders/${aggSwiggyOrderId}/reject`)
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({ reason: 'Charcoal grill station unavailable' })
      .expect(200);
    expect(rejectRes.body.aggregatorOrder.status).toBe('REJECTED');

    // 8. Menu 86 toggle auto-syncs item availability to Zomato & Swiggy, then restore available
    const menuRes = await request(server)
      .get('/api/v1/menu')
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .expect(200);
    const broastedMenu = menuRes.body.items.find(
      (i: { sku: string }) => i.sku === 'CC-BRS-01',
    );
    expect(broastedMenu).toBeTruthy();

    await request(server)
      .patch(`/api/v1/menu/items/${broastedMenu.id}/availability`)
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .send({ isAvailable: false })
      .expect(200);

    await request(server)
      .patch(`/api/v1/menu/items/${broastedMenu.id}/availability`)
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .send({ isAvailable: true })
      .expect(200);

    await request(server)
      .post('/api/v1/aggregators/menu-sync')
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .send({})
      .expect(200);

    const postSyncOverview = await request(server)
      .get('/api/v1/aggregators/overview')
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .expect(200);

    const itemSyncLogs = postSyncOverview.body.recentSyncLogs.filter(
      (l: { action: string; menuItemId: string | null }) =>
        l.action === 'TOGGLE_ITEM_AVAILABILITY' && l.menuItemId === broastedMenu.id,
    );
    expect(itemSyncLogs.length).toBeGreaterThanOrEqual(2);

    // 9. Sandbox simulator endpoint works end-to-end
    const simRes = await request(server)
      .post('/api/v1/aggregators/sandbox/simulate-order')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({ platform: 'SWIGGY', customerName: 'Neha Joseph' })
      .expect(200);
    expect(simRes.body.accepted).toBe(true);
    expect(simRes.body.aggregatorOrderId).toBeTruthy();

    // 10. RBAC: Cashier forbidden from updating aggregator credentials; Manager allowed
    await request(server)
      .put('/api/v1/aggregators/configs/ZOMATO')
      .set('Authorization', `Bearer ${tsrCashierToken}`)
      .send({
        externalOutletId: 'ZOM-TSR-001',
        isEnabled: true,
        autoAcceptOrders: false,
      })
      .expect(403);

    await request(server)
      .put('/api/v1/aggregators/configs/ZOMATO')
      .set('Authorization', `Bearer ${tsrMgrToken}`)
      .send({
        externalOutletId: 'ZOM-TSR-001',
        isEnabled: true,
        autoAcceptOrders: false,
        defaultPrepTimeMinutes: 20,
      })
      .expect(200);

    // 11. Cross-branch RLS isolation: Kochi Manager cannot see or mutate Thrissur orders
    const kochiOverview = await request(server)
      .get('/api/v1/aggregators/overview')
      .set('Authorization', `Bearer ${kochiMgrToken}`)
      .expect(200);
    expect(
      kochiOverview.body.orders.some(
        (o: { id: string }) => o.id === aggZomatoOrderId || o.id === aggSwiggyOrderId,
      ),
    ).toBe(false);

    await request(server)
      .post(`/api/v1/aggregators/orders/${aggZomatoOrderId}/ready`)
      .set('Authorization', `Bearer ${kochiMgrToken}`)
      .send({})
      .expect(404);

    // 12. Audit hash chain verification stays valid
    const verifyRes = await request(server)
      .post('/api/v1/audit-logs/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({})
      .expect(201);
    expect(verifyRes.body.valid).toBe(true);
  });
});
