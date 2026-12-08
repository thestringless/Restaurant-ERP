import crypto from 'node:crypto';

interface Argon2Options {
  message: string | Buffer;
  nonce: Buffer;
  parallelism: number;
  tagLength: number;
  memory: number;
  passes: number;
}

type Argon2SyncFn = (algorithm: 'argon2id' | 'argon2i' | 'argon2d', options: Argon2Options) => Buffer;

function runArgon2idSync(options: Argon2Options): Buffer {
  const fn = (crypto as unknown as { argon2Sync?: Argon2SyncFn }).argon2Sync;
  if (typeof fn !== 'function') {
    throw new Error('Node.js crypto.argon2Sync is required (Node >= 24.7).');
  }
  return fn('argon2id', options);
}

const ARGON2_PASSWORD_OPTS = {
  memory: 65536,
  passes: 3,
  parallelism: 1,
  tagLength: 32,
} as const;

const ARGON2_PIN_OPTS = {
  memory: 32768,
  passes: 2,
  parallelism: 1,
  tagLength: 32,
} as const;

function encodeArgon2Phc(
  secret: string,
  opts: { memory: number; passes: number; parallelism: number; tagLength: number },
): string {
  const salt = crypto.randomBytes(16);
  const derived = runArgon2idSync({
    message: secret,
    nonce: salt,
    parallelism: opts.parallelism,
    tagLength: opts.tagLength,
    memory: opts.memory,
    passes: opts.passes,
  });
  return `$argon2id$v=19$m=${opts.memory},t=${opts.passes},p=${opts.parallelism}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

function verifyArgon2Phc(secret: string, phcHash: string): boolean {
  try {
    const parts = phcHash.split('$');
    if (parts.length !== 6 || parts[1] !== 'argon2id' || parts[2] !== 'v=19') {
      return false;
    }
    const paramPairs = Object.fromEntries(
      (parts[3] ?? '').split(',').map((pair) => {
        const [k, v] = pair.split('=');
        return [k, Number(v)];
      }),
    );
    const memory = paramPairs['m'] ?? 0;
    const passes = paramPairs['t'] ?? 0;
    const parallelism = paramPairs['p'] ?? 0;
    if (
      !Number.isInteger(memory) ||
      !Number.isInteger(passes) ||
      !Number.isInteger(parallelism) ||
      memory < 8192 ||
      passes < 1 ||
      parallelism < 1
    ) {
      return false;
    }
    const salt = Buffer.from(parts[4] ?? '', 'base64');
    const expected = Buffer.from(parts[5] ?? '', 'base64');
    if (salt.length < 8 || expected.length < 16) {
      return false;
    }

    const derived = runArgon2idSync({
      message: secret,
      nonce: salt,
      parallelism,
      tagLength: expected.length,
      memory,
      passes,
    });
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function hashPassword(password: string): string {
  if (password.length < 8) {
    throw new RangeError('Password must be at least 8 characters.');
  }
  return encodeArgon2Phc(password, ARGON2_PASSWORD_OPTS);
}

export function verifyPassword(password: string, phcHash: string): boolean {
  return verifyArgon2Phc(password, phcHash);
}

export function hashPin(pin: string): string {
  if (!/^\d{6}$/.test(pin)) {
    throw new RangeError('Staff PIN must be exactly 6 digits.');
  }
  return encodeArgon2Phc(pin, ARGON2_PIN_OPTS);
}

export function verifyPin(pin: string, phcHash: string): boolean {
  if (!/^\d{6}$/.test(pin)) {
    return false;
  }
  return verifyArgon2Phc(pin, phcHash);
}

// ============================================================================
// RFC 6238 TOTP MFA (HMAC-SHA1 + Base32)
// ============================================================================

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(str: string): Buffer {
  const clean = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(numBytes = 20): string {
  return base32Encode(crypto.randomBytes(numBytes));
}

export function buildOtpAuthUri(params: {
  issuer: string;
  accountName: string;
  secret: string;
}): string {
  const label = `${encodeURIComponent(params.issuer)}:${encodeURIComponent(params.accountName)}`;
  const issuer = encodeURIComponent(params.issuer);
  return `otpauth://totp/${label}?secret=${params.secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

export function generateTotpCode(
  secretBase32: string,
  timeMs = Date.now(),
  stepSec = 30,
  digits = 6,
): string {
  const counter = Math.floor(timeMs / 1000 / stepSec);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const key = base32Decode(secretBase32);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const binary =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff);
  const code = binary % 10 ** digits;
  return String(code).padStart(digits, '0');
}

export function verifyTotpCode(
  secretBase32: string,
  token: string,
  windowSteps = 1,
  timeMs = Date.now(),
): boolean {
  const cleaned = token.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleaned)) {
    return false;
  }
  const tokenBuf = Buffer.from(cleaned, 'utf8');
  let matched = false;
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const candidate = generateTotpCode(secretBase32, timeMs + delta * 30_000);
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (
      candidateBuf.length === tokenBuf.length &&
      crypto.timingSafeEqual(candidateBuf, tokenBuf)
    ) {
      matched = true;
    }
  }
  return matched;
}

// ============================================================================
// AES-256-GCM Envelope Encryption
// ============================================================================

export interface SecretEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  iv: string;
  ct: string;
  tag: string;
  wrappedDek: {
    iv: string;
    ct: string;
    tag: string;
  };
}

function parseHexKey(keyHex: string, name: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
    throw new Error(`${name} must be a 64-character hex string (32 bytes).`);
  }
  return Buffer.from(keyHex, 'hex');
}

function aesGcmEncrypt(
  plaintext: Buffer,
  key: Buffer,
  aad: Buffer,
): { iv: string; ct: string; tag: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    ct: ct.toString('base64'),
    tag: tag.toString('base64'),
  };
}

function aesGcmDecrypt(
  payload: { iv: string; ct: string; tag: string },
  key: Buffer,
  aad: Buffer,
): Buffer {
  const iv = Buffer.from(payload.iv, 'base64');
  const ct = Buffer.from(payload.ct, 'base64');
  const tag = Buffer.from(payload.tag, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

export function encryptSecretEnvelope(plaintext: string, masterKeyHex: string): SecretEnvelope {
  const masterKey = parseHexKey(masterKeyHex, 'MASTER_ENCRYPTION_KEY');
  const dek = crypto.randomBytes(32);
  const aad = Buffer.from('chick-city-erp-v1', 'utf8');

  const dataCipher = aesGcmEncrypt(Buffer.from(plaintext, 'utf8'), dek, aad);
  const wrappedDek = aesGcmEncrypt(dek, masterKey, aad);

  return {
    v: 1,
    alg: 'AES-256-GCM',
    iv: dataCipher.iv,
    ct: dataCipher.ct,
    tag: dataCipher.tag,
    wrappedDek,
  };
}

export function decryptSecretEnvelope(envelope: SecretEnvelope, masterKeyHex: string): string {
  if (!envelope || envelope.v !== 1 || envelope.alg !== 'AES-256-GCM') {
    throw new Error('Unsupported encrypted secret envelope format.');
  }
  const masterKey = parseHexKey(masterKeyHex, 'MASTER_ENCRYPTION_KEY');
  const aad = Buffer.from('chick-city-erp-v1', 'utf8');
  const dek = aesGcmDecrypt(envelope.wrappedDek, masterKey, aad);
  const plaintext = aesGcmDecrypt(
    { iv: envelope.iv, ct: envelope.ct, tag: envelope.tag },
    dek,
    aad,
  );
  return plaintext.toString('utf8');
}

// ============================================================================
// SHA-256 Hash-Chained Audit Log
// ============================================================================

export const GENESIS_AUDIT_HASH = '0'.repeat(64);

export interface AuditHashPayload {
  organizationId: string;
  branchId: string | null;
  actorUserId: string | null;
  actorRole: string | null;
  terminalId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: unknown;
  ipAddress: string | null;
  timestampIso: string;
}

export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(record[k])}`).join(',')}}`;
}

export function computeAuditEntryHash(prevHash: string, payload: AuditHashPayload): string {
  const canonicalPayload = canonicalizeJson({
    organizationId: payload.organizationId,
    branchId: payload.branchId,
    actorUserId: payload.actorUserId,
    actorRole: payload.actorRole,
    terminalId: payload.terminalId,
    action: payload.action,
    entityType: payload.entityType,
    entityId: payload.entityId,
    metadata: payload.metadata ?? {},
    ipAddress: payload.ipAddress,
    timestampIso: payload.timestampIso,
  });

  return crypto
    .createHash('sha256')
    .update(`${prevHash}|${canonicalPayload}`, 'utf8')
    .digest('hex');
}

export interface AuditChainEntry extends AuditHashPayload {
  id: string;
  prevHash: string;
  entryHash: string;
}

export interface AuditChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  brokenAtId?: string;
  reason?: string;
}

export function verifyAuditChain(entries: AuditChainEntry[]): AuditChainVerificationResult {
  let expectedPrevHash = GENESIS_AUDIT_HASH;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.prevHash !== expectedPrevHash) {
      return {
        valid: false,
        checkedCount: i + 1,
        brokenAtId: entry.id,
        reason: `Broken prevHash link at index ${i} (${entry.id}).`,
      };
    }
    const recomputed = computeAuditEntryHash(entry.prevHash, entry);
    if (recomputed !== entry.entryHash) {
      return {
        valid: false,
        checkedCount: i + 1,
        brokenAtId: entry.id,
        reason: `Entry payload hash mismatch at index ${i} (${entry.id}).`,
      };
    }
    expectedPrevHash = entry.entryHash;
  }

  return {
    valid: true,
    checkedCount: entries.length,
  };
}

// ============================================================================
// HMAC-SHA256 Webhook Verification & PII Helpers
// ============================================================================

export function signWebhookPayload(
  rawBody: string | Buffer,
  timestampSec: number,
  secret: string,
): string {
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${bodyStr}`, 'utf8')
    .digest('hex');
}

export function verifyWebhookSignature(params: {
  rawBody: string | Buffer;
  signatureHex: string;
  timestampSec: number;
  secret: string;
  maxDriftSec?: number;
  nowSec?: number;
}): { valid: boolean; reason?: string } {
  const maxDriftSec = params.maxDriftSec ?? 300;
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);

  if (!Number.isFinite(params.timestampSec)) {
    return { valid: false, reason: 'Invalid webhook timestamp.' };
  }
  if (Math.abs(nowSec - params.timestampSec) > maxDriftSec) {
    return { valid: false, reason: 'Webhook timestamp outside allowed replay window.' };
  }
  if (!/^[0-9a-fA-F]{64}$/.test(params.signatureHex)) {
    return { valid: false, reason: 'Malformed webhook signature.' };
  }

  const expectedHex = signWebhookPayload(params.rawBody, params.timestampSec, params.secret);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const receivedBuf = Buffer.from(params.signatureHex, 'hex');
  if (expectedBuf.length !== receivedBuf.length || !crypto.timingSafeEqual(expectedBuf, receivedBuf)) {
    return { valid: false, reason: 'Webhook HMAC signature mismatch.' };
  }

  return { valid: true };
}

export function normalizePhone(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return `+${digits}`;
}

export function blindIndexPhone(phone: string, pepperHex: string): string {
  const key = parseHexKey(pepperHex, 'PII_BLIND_INDEX_KEY');
  const normalized = normalizePhone(phone);
  return crypto.createHmac('sha256', key).update(normalized, 'utf8').digest('hex');
}

export function maskPhoneNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  const last4 = digits.slice(-4);
  if (digits.length >= 10) {
    return `+91 ••••••${last4}`;
  }
  return `••••••${last4}`;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}
