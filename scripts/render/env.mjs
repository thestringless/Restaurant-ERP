// Derives the runtime environment for the Render deployment from the few values
// configured in render.yaml, so the only secret entered by hand is the Neon
// owner connection string (DATABASE_MIGRATION_URL).
import { createHash } from 'node:crypto';

const APP_DB_ROLE = 'chick_city_app';

function hexKeyFromSeed(seed) {
  return createHash('sha256').update(seed).digest('hex');
}

// Accepts either a bare connection string or a pasted .env snippet (comments, KEY="..."
// lines, pooled + direct variants) and returns the direct (non-pooler) connection string.
function extractConnectionString(raw) {
  const candidates = String(raw).match(/postgres(?:ql)?:\/\/[^\s"'`]+/g) ?? [];
  return candidates.find((c) => !/-pooler\./.test(c)) ?? candidates[0] ?? null;
}

function normaliseNeonUrl(raw) {
  const extracted = extractConnectionString(raw);
  let url;
  try {
    url = new URL(extracted ?? '');
  } catch {
    // Never echo the value: it contains the database password.
    throw new Error(
      'DATABASE_MIGRATION_URL is not a valid connection string. In Render, set it to the Neon ' +
        'connection string only, e.g. postgresql://neondb_owner:<password>@<host>/neondb?sslmode=require',
    );
  }
  // Migrations need a direct connection; Neon's pooled host is the direct host plus "-pooler".
  url.hostname = url.hostname.replace('-pooler.', '.');
  // Prisma does not understand channel_binding; TLS is still enforced by sslmode.
  url.searchParams.delete('channel_binding');
  if (!url.searchParams.has('sslmode')) url.searchParams.set('sslmode', 'require');
  // Neon's free compute suspends when idle; allow time for it to wake up.
  if (!url.searchParams.has('connect_timeout')) url.searchParams.set('connect_timeout', '30');
  return url;
}

export function deriveEnv(source = process.env) {
  const env = { ...source };

  if (env.DATABASE_MIGRATION_URL) {
    const ownerUrl = normaliseNeonUrl(env.DATABASE_MIGRATION_URL);
    env.DATABASE_MIGRATION_URL = ownerUrl.toString();

    if (!source.DATABASE_URL) {
      if (!env.APP_DB_PASSWORD) throw new Error('APP_DB_PASSWORD must be set.');
      const appUrl = new URL(ownerUrl.toString());
      appUrl.username = APP_DB_ROLE;
      appUrl.password = encodeURIComponent(env.APP_DB_PASSWORD);
      env.DATABASE_URL = appUrl.toString();
    }
  }

  if (!env.MASTER_ENCRYPTION_KEY && env.MASTER_ENCRYPTION_SEED) {
    env.MASTER_ENCRYPTION_KEY = hexKeyFromSeed(env.MASTER_ENCRYPTION_SEED);
  }
  if (!env.PII_BLIND_INDEX_KEY && env.PII_BLIND_INDEX_SEED) {
    env.PII_BLIND_INDEX_KEY = hexKeyFromSeed(env.PII_BLIND_INDEX_SEED);
  }

  // Render provides the public https:// URL of the service at runtime.
  if (!env.WEB_ORIGIN && env.RENDER_EXTERNAL_URL) env.WEB_ORIGIN = env.RENDER_EXTERNAL_URL;

  // The API listens only inside the container; Next.js proxies /api/v1 and /socket.io to it.
  env.API_PORT = env.API_PORT ?? '4000';
  env.INTERNAL_API_ORIGIN = env.INTERNAL_API_ORIGIN ?? `http://127.0.0.1:${env.API_PORT}`;

  // The browser must call the API through the web app's own origin (same-site cookies).
  delete env.NEXT_PUBLIC_API_URL;

  return env;
}

export { APP_DB_ROLE };
