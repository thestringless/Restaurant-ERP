import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { LanTcpTransport, MockSpoolTransport, type PrintTransport } from './transport.js';
import { verifyPrintJobSignature, type PrintJobEnvelope } from './verify.js';

// Load workspace .env automatically when running standalone
const rootEnvPath = path.resolve(process.cwd(), '../../.env');
if (fs.existsSync(rootEnvPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(rootEnvPath);
}

const PORT = Number(process.env.PRINT_BRIDGE_PORT ?? 4199);
const DEVICE_TOKEN = process.env.PRINT_BRIDGE_DEVICE_TOKEN ?? 'dev_branch_device_token_tsr_01';
const SHARED_SECRET =
  process.env.PRINT_BRIDGE_SHARED_SECRET ?? 'dev_print_bridge_hmac_secret_9a8b7c6d5e4f3a2b1c0d';
const TRANSPORT_MODE = process.env.PRINT_BRIDGE_TRANSPORT ?? 'mock';

interface QueuedPrintRecord {
  jobId: string;
  station: string;
  documentType: string;
  status: 'PRINTED' | 'FAILED';
  attempts: number;
  bytesSent: number;
  preview?: string;
  error?: string;
  processedAt: string;
}

export function startPrintBridgeServer() {
  const transport: PrintTransport =
    TRANSPORT_MODE === 'tcp' ? new LanTcpTransport(3000) : new MockSpoolTransport();
  const jobHistory: QueuedPrintRecord[] = [];

  async function processWithRetry(job: PrintJobEnvelope): Promise<QueuedPrintRecord> {
    const buffer = Buffer.from(job.escPosBase64, 'base64');
    let lastErr: unknown;

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await transport.send(buffer, {
          host: job.targetHost,
          port: job.targetPort,
        });
        const rec: QueuedPrintRecord = {
          jobId: job.jobId,
          station: job.printerStation,
          documentType: job.documentType,
          status: 'PRINTED',
          attempts: attempt,
          bytesSent: res.bytesSent,
          preview: res.preview,
          processedAt: new Date().toISOString(),
        };
        jobHistory.unshift(rec);
        if (jobHistory.length > 100) jobHistory.length = 100;
        return rec;
      } catch (err) {
        lastErr = err;
      }
    }

    const failedRec: QueuedPrintRecord = {
      jobId: job.jobId,
      station: job.printerStation,
      documentType: job.documentType,
      status: 'FAILED',
      attempts: 3,
      bytesSent: 0,
      error: lastErr instanceof Error ? lastErr.message : 'Print transport error',
      processedAt: new Date().toISOString(),
    };
    jobHistory.unshift(failedRec);
    if (jobHistory.length > 100) jobHistory.length = 100;
    return failedRec;
  }

  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          service: 'chick-city-print-bridge',
          phase: 1,
          transportMode: TRANSPORT_MODE,
          escPosDriver: 'escpos-80mm-v1',
          processedCount: jobHistory.length,
        }),
      );
      return;
    }

    if (req.method === 'GET' && req.url === '/jobs') {
      const auth = req.headers['x-device-token'];
      if (!DEVICE_TOKEN || auth !== DEVICE_TOKEN) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized branch print-bridge device token.' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jobs: jobHistory }));
      return;
    }

    if (req.method === 'POST' && req.url === '/print') {
      const auth = req.headers['x-device-token'];
      if (!DEVICE_TOKEN || auth !== DEVICE_TOKEN) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized branch print-bridge device token.' }));
        return;
      }

      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        void (async () => {
          try {
            const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as PrintJobEnvelope;
            const check = verifyPrintJobSignature(payload, SHARED_SECRET);
            if (!check.valid) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: check.reason }));
              return;
            }
            const record = await processWithRetry(payload);
            res.writeHead(record.status === 'PRINTED' ? 202 : 502, {
              'Content-Type': 'application/json',
            });
            res.end(JSON.stringify(record));
          } catch {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Malformed print payload.' }));
          }
        })();
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(PORT, '127.0.0.1', () => {
    console.log(
      `Chick City Print Bridge listening on http://127.0.0.1:${PORT} (transport=${TRANSPORT_MODE})`,
    );
  });
  return server;
}

if (require.main === module) {
  startPrintBridgeServer();
}
