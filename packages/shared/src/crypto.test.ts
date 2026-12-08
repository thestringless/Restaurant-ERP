import { describe, expect, it } from 'vitest';
import {
  GENESIS_AUDIT_HASH,
  blindIndexPhone,
  computeAuditEntryHash,
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  hashPin,
  maskPhoneNumber,
  signWebhookPayload,
  verifyAuditChain,
  verifyPassword,
  verifyPin,
  verifyTotpCode,
  verifyWebhookSignature,
} from './crypto.js';

const TEST_MASTER_KEY = '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f809';
const TEST_PEPPER_KEY = '90f8e7d6c5b4a39281706f5e4d3c2b1a90f8e7d6c5b4a39281706f5e4d3c2b1a';

describe('cryptographic security primitives', () => {
  it('hashes and verifies passwords & 6-digit PINs using Argon2id', () => {
    const pwHash = hashPassword('ChickCity#Owner2026');
    expect(pwHash.startsWith('$argon2id$v=19$')).toBe(true);
    expect(verifyPassword('ChickCity#Owner2026', pwHash)).toBe(true);
    expect(verifyPassword('WrongPassword!99', pwHash)).toBe(false);

    const pinHash = hashPin('482910');
    expect(verifyPin('482910', pinHash)).toBe(true);
    expect(verifyPin('482911', pinHash)).toBe(false);
    expect(verifyPin('abc', pinHash)).toBe(false);
  });

  it('generates and verifies RFC 6238 TOTP codes across drift window', () => {
    const secret = generateTotpSecret();
    const now = 1_795_452_000_000;
    const codeNow = generateTotpCode(secret, now);
    const codePrevStep = generateTotpCode(secret, now - 30_000);
    const codeTooOld = generateTotpCode(secret, now - 120_000);

    expect(codeNow).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, codeNow, 1, now)).toBe(true);
    expect(verifyTotpCode(secret, codePrevStep, 1, now)).toBe(true);
    if (codeTooOld !== codeNow && codeTooOld !== codePrevStep) {
      expect(verifyTotpCode(secret, codeTooOld, 1, now)).toBe(false);
    }
    expect(verifyTotpCode(secret, '00000a', 1, now)).toBe(false);
  });

  it('encrypts and decrypts AES-256-GCM envelopes and rejects tampering', () => {
    const secret = 'zomato_prod_webhook_secret_xyz_9988';
    const envelope = encryptSecretEnvelope(secret, TEST_MASTER_KEY);
    expect(envelope.alg).toBe('AES-256-GCM');
    expect(decryptSecretEnvelope(envelope, TEST_MASTER_KEY)).toBe(secret);

    const tampered = {
      ...envelope,
      ct: Buffer.from('tampered-ciphertext').toString('base64'),
    };
    expect(() => decryptSecretEnvelope(tampered, TEST_MASTER_KEY)).toThrow();
  });

  it('builds a verifiable SHA-256 hash chain and detects tampering', () => {
    const e1Payload = {
      organizationId: 'org-1',
      branchId: 'branch-tsr',
      actorUserId: 'user-1',
      actorRole: 'OWNER',
      terminalId: null,
      action: 'ORG_CREATED',
      entityType: 'Organization',
      entityId: 'org-1',
      metadata: { zKey: 1, aKey: 'Chick City' },
      ipAddress: '127.0.0.1',
      timestampIso: '2026-11-23T10:00:00.000Z',
    };
    const e1Hash = computeAuditEntryHash(GENESIS_AUDIT_HASH, e1Payload);

    const e2Payload = {
      organizationId: 'org-1',
      branchId: 'branch-tsr',
      actorUserId: 'user-1',
      actorRole: 'OWNER',
      terminalId: null,
      action: 'BRANCH_CREATED',
      entityType: 'Branch',
      entityId: 'branch-tsr',
      metadata: { code: 'TSR', name: 'Thrissur Main Branch' },
      ipAddress: '127.0.0.1',
      timestampIso: '2026-11-23T10:01:00.000Z',
    };
    const e2Hash = computeAuditEntryHash(e1Hash, e2Payload);

    // Simulate PostgreSQL jsonb key reordering on e1Payload.metadata
    const entries = [
      {
        id: 'log-1',
        prevHash: GENESIS_AUDIT_HASH,
        entryHash: e1Hash,
        ...e1Payload,
        metadata: { aKey: 'Chick City', zKey: 1 },
      },
      {
        id: 'log-2',
        prevHash: e1Hash,
        entryHash: e2Hash,
        ...e2Payload,
      },
    ];

    expect(verifyAuditChain(entries)).toEqual({ valid: true, checkedCount: 2 });

    // Tamper with metadata on log-1
    const tampered = [
      { ...entries[0]!, metadata: { aKey: 'Hacked', zKey: 1 } },
      entries[1]!,
    ];
    const check = verifyAuditChain(tampered);
    expect(check.valid).toBe(false);
    expect(check.brokenAtId).toBe('log-1');
  });

  it('verifies HMAC-SHA256 webhook signatures and rejects replay timestamps', () => {
    const raw = JSON.stringify({ event: 'order.placed', orderId: 'ZOM-1024', totalPaise: 54000 });
    const secret = 'swiggy-webhook-secret';
    const nowSec = 1_795_452_000;
    const sig = signWebhookPayload(raw, nowSec, secret);

    expect(
      verifyWebhookSignature({
        rawBody: raw,
        signatureHex: sig,
        timestampSec: nowSec,
        secret,
        nowSec: nowSec + 60,
      }),
    ).toEqual({ valid: true });

    // Stale replay (> 300s)
    expect(
      verifyWebhookSignature({
        rawBody: raw,
        signatureHex: sig,
        timestampSec: nowSec,
        secret,
        nowSec: nowSec + 400,
      }).valid,
    ).toBe(false);

    // Wrong signature
    expect(
      verifyWebhookSignature({
        rawBody: raw,
        signatureHex: 'a'.repeat(64),
        timestampSec: nowSec,
        secret,
        nowSec,
      }).valid,
    ).toBe(false);
  });

  it('computes deterministic blind indexes and masks phone numbers', () => {
    const h1 = blindIndexPhone('9876543210', TEST_PEPPER_KEY);
    const h2 = blindIndexPhone('+91 98765-43210', TEST_PEPPER_KEY);
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
    expect(maskPhoneNumber('+919876543210')).toBe('+91 ••••••3210');
  });
});
