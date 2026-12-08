import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  apiPort: Number(process.env.API_PORT ?? 4000),
  webOrigins: (process.env.WEB_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgresql://chick_city_app:chick_city_app_dev@localhost:5432/chick_city_erp?schema=public',
  redisUrl: process.env.REDIS_URL ?? 'redis://:chick_city_redis_dev@localhost:6379',
  jwtAccessSecret:
    process.env.JWT_ACCESS_SECRET ??
    '8a9c4e12b7d0f3516e8a9c4e12b7d0f3516e8a9c4e12b7d0f3516e8a9c4e12b7',
  jwtMfaSecret:
    process.env.JWT_MFA_SECRET ??
    '4f2e19c8a0b3765d4f2e19c8a0b3765d4f2e19c8a0b3765d4f2e19c8a0b3765d',
  masterEncryptionKey:
    process.env.MASTER_ENCRYPTION_KEY ??
    '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f809',
  piiBlindIndexKey:
    process.env.PII_BLIND_INDEX_KEY ??
    '90f8e7d6c5b4a39281706f5e4d3c2b1a90f8e7d6c5b4a39281706f5e4d3c2b1a',
  cookieSecure: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production',
  get refreshCookieName(): string {
    return this.cookieSecure ? '__Host-cc_refresh' : 'cc_refresh';
  },
  accessTokenTtlSec: 15 * 60, // 15 minutes
  refreshTokenTtlDays: 7,
  maxFailedLoginAttempts: 5,
  accountLockMinutes: 15,
  printBridgeUrl: process.env.PRINT_BRIDGE_URL ?? 'http://127.0.0.1:4199',
  printBridgeDeviceToken:
    process.env.PRINT_BRIDGE_DEVICE_TOKEN ?? 'dev_branch_device_token_tsr_01',
  printBridgeSharedSecret:
    process.env.PRINT_BRIDGE_SHARED_SECRET ??
    'dev_print_bridge_hmac_secret_9a8b7c6d5e4f3a2b1c0d',
};
