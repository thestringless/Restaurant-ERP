import { spawn } from 'node:child_process';

const procs = [
  { name: 'api', cmd: 'npm', args: ['--workspace=@chick-city/api', 'run', 'start:dev'] },
  { name: 'web', cmd: 'npm', args: ['--workspace=@chick-city/web', 'run', 'dev'] },
  { name: 'print-bridge', cmd: 'npx', args: ['tsx', 'apps/print-bridge/src/index.ts'] },
];

const children = procs.map((p) => {
  const child = spawn(p.cmd, p.args, {
    stdio: 'inherit',
    env: process.env,
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[dev] ${p.name} exited with code ${code}`);
    }
  });
  return child;
});

function shutdown(signal) {
  for (const c of children) {
    if (!c.killed) {
      c.kill(signal);
    }
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
