// Render start step: run the NestJS API on an internal port and Next.js on $PORT.
// If either process stops, exit so Render restarts the whole service.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveEnv } from './env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const env = deriveEnv();
const webDir = path.join(root, 'apps/web');
const nextBin = createRequire(path.join(webDir, 'package.json')).resolve('next/dist/bin/next');

const procs = [
  spawn(process.execPath, ['apps/api/dist/main.js'], { cwd: root, env, stdio: 'inherit' }),
  spawn(process.execPath, [nextBin, 'start', '-p', env.PORT ?? '3000', '-H', '0.0.0.0'], {
    cwd: webDir,
    env,
    stdio: 'inherit',
  }),
];

let shuttingDown = false;
function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const p of procs) if (p.exitCode === null) p.kill('SIGTERM');
  setTimeout(() => process.exit(code), 5000).unref();
}

for (const p of procs) {
  p.on('exit', (code) => {
    console.error(`[render-start] process ${p.spawnargs.slice(1, 2).join(' ')} exited with ${code}`);
    shutdown(code ?? 1);
  });
}
process.on('SIGTERM', () => shutdown(0));
process.on('SIGINT', () => shutdown(0));
