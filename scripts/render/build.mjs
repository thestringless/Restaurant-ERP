// Render build step: compile the workspaces, then bring the Neon database up to date
// (migrations, restricted runtime role, RLS policies, demo seed on first deploy only).
import { execSync } from 'node:child_process';
import pg from 'pg';
import { APP_DB_ROLE, deriveEnv } from './env.mjs';

const env = deriveEnv();

function run(cmd, extraEnv = {}) {
  console.log(`\n[render-build] $ ${cmd}`);
  execSync(cmd, { stdio: 'inherit', env: { ...env, ...extraEnv } });
}

// 1. Build
run('npm run db:generate');
for (const ws of ['shared', 'database', 'ui', 'api', 'web']) {
  run(`npm --workspace=@chick-city/${ws} run build`);
}

// 2. Database
if (!env.DATABASE_MIGRATION_URL) {
  throw new Error('DATABASE_MIGRATION_URL (Neon owner connection string) is not set.');
}

run('npm run db:migrate');

const client = new pg.Client({ connectionString: env.DATABASE_MIGRATION_URL });
await client.connect();
try {
  const password = client.escapeLiteral(env.APP_DB_PASSWORD);
  const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [APP_DB_ROLE]);
  if (exists.rowCount === 0) {
    await client.query(
      `CREATE ROLE ${APP_DB_ROLE} LOGIN PASSWORD ${password} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION`,
    );
    console.log(`[render-build] Created runtime role ${APP_DB_ROLE}.`);
  } else {
    await client.query(`ALTER ROLE ${APP_DB_ROLE} WITH LOGIN PASSWORD ${password} NOBYPASSRLS`);
  }
  const db = client.escapeIdentifier((await client.query('SELECT current_database() AS d')).rows[0].d);
  await client.query(`GRANT CONNECT ON DATABASE ${db} TO ${APP_DB_ROLE}`);
  await client.query(`GRANT USAGE ON SCHEMA public TO ${APP_DB_ROLE}`);

  const role = (
    await client.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1', [APP_DB_ROLE])
  ).rows[0];
  if (role.rolsuper || role.rolbypassrls) {
    throw new Error(`${APP_DB_ROLE} must not be superuser or bypass RLS.`);
  }
} finally {
  await client.end();
}

run('npm run db:rls');

const seedCheck = new pg.Client({ connectionString: env.DATABASE_MIGRATION_URL });
await seedCheck.connect();
const orgCount = Number((await seedCheck.query('SELECT count(*)::int AS n FROM organizations')).rows[0].n);
await seedCheck.end();

if (orgCount === 0) {
  run('npm run db:seed');
} else {
  console.log('[render-build] Database already has data; skipping demo seed.');
}

console.log('\n[render-build] Done.');
