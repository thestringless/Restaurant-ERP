import 'reflect-metadata';
import { createConfiguredApp } from './app.factory';
import { env } from './config/env';

async function bootstrap() {
  const app = await createConfiguredApp();
  await app.listen(env.apiPort);
  console.log(`Chick City ERP API listening on http://localhost:${env.apiPort}/api/v1`);
}

bootstrap().catch((err) => {
  console.error('Failed to start Chick City ERP API:', err);
  process.exit(1);
});
