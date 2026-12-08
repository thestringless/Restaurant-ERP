import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateTotpCode } from '@chick-city/shared/crypto';
import { createConfiguredApp } from './app.factory';
import { RedisService } from './redis/redis.module';

const TSR_BRANCH_ID = '20000000-0000-4000-8000-000000000001';
const COK_BRANCH_ID = '20000000-0000-4000-8000-000000000002';

function extractCookieValue(setCookieHeaders: string[] | string | undefined, name: string): string {
  const list = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  for (const header of list) {
    const firstPart = header.split(';')[0] ?? '';
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx === -1) continue;
    const key = firstPart.slice(0, eqIdx).trim();
    const val = firstPart.slice(eqIdx + 1).trim();
    if (key === name) {
      return `${key}=${decodeURIComponent(val)}`;
    }
  }
  return '';
}

describe('Chick City ERP API — Phase 0 Security E2E', () => {
  let app: INestApplication;
  let ownerToken = '';
  let tsrManagerToken = '';
  let cashierToken = '';

  beforeAll(async () => {
    app = await createConfiguredApp();
    await app.init();

    // Clear test rate-limit keys so repeated suite executions stay deterministic
    const redis = app.get(RedisService);
    const keys = await redis.client.keys('rl:*');
    if (keys.length > 0) {
      await redis.client.del(...keys);
    }
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('GET /api/v1/health reports Postgres & Redis healthy', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('connected');
    expect(res.body.redis).toBe('connected');
  });

  it('blocks cross-site Fetch Metadata requests before auth while exempting webhooks', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/branches')
      .set('Sec-Fetch-Site', 'cross-site')
      .set('Sec-Fetch-Mode', 'cors')
      .send({ code: 'X', name: 'Evil', city: 'Nowhere' })
      .expect(403);

    const webhookRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks/health')
      .set('Sec-Fetch-Site', 'cross-site')
      .set('Sec-Fetch-Mode', 'cors')
      .send({ ping: true })
      .expect(200);
    expect(webhookRes.body.accepted).toBe(true);
  });

  it('authenticates Owner, Thrissur Manager, and Cashier with Argon2id and enforces RBAC & RLS', async () => {
    const ownerRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'owner@chickcity.in', password: 'ChickCity#Owner2026' })
      .expect(200);
    ownerToken = ownerRes.body.accessToken;
    expect(ownerToken).toBeTruthy();

    const mgrRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'manager.tsr@chickcity.in', password: 'ChickCity#Mgr2026' })
      .expect(200);
    tsrManagerToken = mgrRes.body.accessToken;

    const cashRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'cashier.tsr@chickcity.in', password: 'ChickCity#Cash2026' })
      .expect(200);
    cashierToken = cashRes.body.accessToken;

    // Owner sees all 3 branches via RLS bypassBranchScope
    const ownerBranches = await request(app.getHttpServer())
      .get('/api/v1/branches')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(ownerBranches.body.branches.map((b: { code: string }) => b.code)).toEqual([
      'CLT',
      'COK',
      'TSR',
    ]);

    // Thrissur Manager sees ONLY Thrissur branch via PostgreSQL RLS
    const mgrBranches = await request(app.getHttpServer())
      .get('/api/v1/branches')
      .set('Authorization', `Bearer ${tsrManagerToken}`)
      .expect(200);
    expect(mgrBranches.body.branches.map((b: { code: string }) => b.code)).toEqual(['TSR']);

    // Thrissur Manager attempting to scope header to Kochi branch is rejected (403)
    await request(app.getHttpServer())
      .get('/api/v1/branches')
      .set('Authorization', `Bearer ${tsrManagerToken}`)
      .set('x-branch-id', COK_BRANCH_ID)
      .expect(403);

    // RBAC: Cashier cannot create branches or staff (403)
    await request(app.getHttpServer())
      .post('/api/v1/branches')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ code: 'NEW', name: 'Unauthorized Branch', city: 'Kollam' })
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/staff')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(403);
  });

  it('rotates refresh tokens and revokes entire session family upon token reuse detection', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'cashier.tsr@chickcity.in', password: 'ChickCity#Cash2026' })
      .expect(200);

    const firstCookie = extractCookieValue(loginRes.headers['set-cookie'], 'cc_refresh');
    expect(firstCookie).toContain('cc_refresh=');

    // Legitimate refresh rotates token
    const refresh1 = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookie)
      .expect(200);

    const secondCookie = extractCookieValue(refresh1.headers['set-cookie'], 'cc_refresh');
    expect(secondCookie).toContain('cc_refresh=');
    expect(secondCookie).not.toBe(firstCookie);

    // Replay OLD (already rotated) refresh token -> triggers reuse detection (401)
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookie)
      .expect(401);

    // Subsequent refresh using the NEWER secondCookie from the compromised family ALSO fails (401)
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', secondCookie)
      .expect(401);

    // Verify audit log recorded SECURITY_TOKEN_REUSE_DETECTED
    const logsRes = await request(app.getHttpServer())
      .get('/api/v1/audit-logs?action=SECURITY_TOKEN_REUSE_DETECTED')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(logsRes.body.items.length).toBeGreaterThan(0);
  });

  it('sets Clear-Site-Data header on logout', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'cashier.tsr@chickcity.in', password: 'ChickCity#Cash2026' })
      .expect(200);
    const cookie = extractCookieValue(loginRes.headers['set-cookie'], 'cc_refresh');

    const logoutRes = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', cookie)
      .expect(200);

    expect(logoutRes.headers['clear-site-data']).toBe('"cookies", "storage", "cache"');
  });

  it('registers a POS terminal and authenticates staff with 6-digit PIN', async () => {
    const code = `TSR-T${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const regRes = await request(app.getHttpServer())
      .post('/api/v1/auth/terminals/register')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ branchId: TSR_BRANCH_ID, name: 'Test Counter POS', deviceCode: code })
      .expect(201);

    const rawTerminalToken = regRes.body.rawTerminalToken as string;
    expect(rawTerminalToken).toMatch(/^cc_term_/);

    // Cashier PIN login (445566) on Thrissur terminal succeeds
    const pinRes = await request(app.getHttpServer())
      .post('/api/v1/auth/pin-login')
      .set('x-terminal-token', rawTerminalToken)
      .send({ branchId: TSR_BRANCH_ID, pin: '445566' })
      .expect(200);
    expect(pinRes.body.user.email).toBe('cashier.tsr@chickcity.in');
    expect(pinRes.body.terminalDeviceCode).toBe(code);

    // Using Thrissur terminal for Kochi branch fails (401)
    await request(app.getHttpServer())
      .post('/api/v1/auth/pin-login')
      .set('x-terminal-token', rawTerminalToken)
      .send({ branchId: COK_BRANCH_ID, pin: '445566' })
      .expect(401);
  });

  it('evaluates ABAC dual-control policies with live Manager PIN verification', async () => {
    const blocked = await request(app.getHttpServer())
      .post('/api/v1/auth/abac-check')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ policy: 'POS_DISCOUNT', discountBps: 1500 })
      .expect(200);
    expect(blocked.body.allowed).toBe(false);
    expect(blocked.body.requiresDualControl).toBe(true);

    const approved = await request(app.getHttpServer())
      .post('/api/v1/auth/abac-check')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ policy: 'POS_DISCOUNT', discountBps: 1500, managerPin: '223344' })
      .expect(200);
    expect(approved.body.allowed).toBe(true);
    expect(approved.body.verifiedApproverName).toBe('Nikhil Menon');
  });

  it('creates staff with masked phone & enables TOTP MFA login challenge flow', async () => {
    const testEmail = `mfa.test.${Date.now()}@chickcity.in`;
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        email: testEmail,
        fullName: 'MFA Test Accountant',
        phone: '+919847123456',
        password: 'Strong#StaffPass2026',
        assignments: [{ branchId: TSR_BRANCH_ID, role: 'ACCOUNTANT', isDefault: true }],
      })
      .expect(201);
    expect(createRes.body.staffMember.maskedPhone).toBe('+91 ••••••3456');

    const firstLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: testEmail, password: 'Strong#StaffPass2026' })
      .expect(200);
    expect(firstLogin.body.mfaRequired).toBe(false);

    const setupRes = await request(app.getHttpServer())
      .post('/api/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${firstLogin.body.accessToken}`)
      .expect(201);
    const totpSecret = setupRes.body.secret as string;
    const validCode = generateTotpCode(totpSecret);

    await request(app.getHttpServer())
      .post('/api/v1/auth/mfa/enable')
      .set('Authorization', `Bearer ${firstLogin.body.accessToken}`)
      .send({ code: validCode })
      .expect(200);

    // Subsequent login returns MFA challenge instead of access token
    const mfaChallengeRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: testEmail, password: 'Strong#StaffPass2026' })
      .expect(200);
    expect(mfaChallengeRes.body.mfaRequired).toBe(true);
    expect(mfaChallengeRes.body.accessToken).toBeUndefined();

    // Complete MFA challenge
    const completed = await request(app.getHttpServer())
      .post('/api/v1/auth/mfa/verify')
      .send({
        mfaChallengeToken: mfaChallengeRes.body.mfaChallengeToken,
        code: generateTotpCode(totpSecret),
      })
      .expect(200);
    expect(completed.body.accessToken).toBeTruthy();
    expect(completed.body.user.mfaEnabled).toBe(true);
  });

  it('verifies SHA-256 audit log hash-chain integrity across all recorded operations', async () => {
    const verifyRes = await request(app.getHttpServer())
      .post('/api/v1/audit-logs/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);

    expect(verifyRes.body.valid).toBe(true);
    expect(verifyRes.body.checkedCount).toBeGreaterThanOrEqual(5);
  });
});
