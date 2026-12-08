import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function main() {
  const migrationUrl = process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL;
  if (!migrationUrl) {
    throw new Error('DATABASE_MIGRATION_URL or DATABASE_URL must be set to apply RLS policies.');
  }

  const sqlPath = path.resolve(process.cwd(), 'prisma/sql/rls_and_immutability.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  const client = new pg.Client({ connectionString: migrationUrl });
  await client.connect();
  try {
    await client.query(sql);
    console.log('Applied PostgreSQL RLS policies and audit immutability triggers successfully.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Failed to apply RLS & immutability SQL:', err);
  process.exit(1);
});
