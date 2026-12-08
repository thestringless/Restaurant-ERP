import crypto from 'node:crypto';

export type PrintBridgeStation =
  | 'CASHIER'
  | 'GRILL'
  | 'TANDOOR'
  | 'CHINESE'
  | 'BEVERAGES'
  | 'DESSERT'
  | 'DRINKS'
  | 'PACKING';

export interface PrintJobEnvelope {
  jobId: string;
  branchId: string;
  printerStation: PrintBridgeStation;
  documentType: 'KOT' | 'INVOICE';
  timestampSec: number;
  escPosBase64: string;
  signatureHex: string;
  targetHost?: string;
  targetPort?: number;
}

export function signPrintJob(
  payload: Omit<PrintJobEnvelope, 'signatureHex' | 'targetHost' | 'targetPort'>,
  sharedSecret: string,
): string {
  const canonical = `${payload.jobId}|${payload.branchId}|${payload.printerStation}|${payload.documentType}|${payload.timestampSec}|${payload.escPosBase64}`;
  return crypto.createHmac('sha256', sharedSecret).update(canonical, 'utf8').digest('hex');
}

export function verifyPrintJobSignature(
  job: PrintJobEnvelope,
  sharedSecret: string,
  maxDriftSec = 120,
  nowSec = Math.floor(Date.now() / 1000),
): { valid: boolean; reason?: string } {
  if (Math.abs(nowSec - job.timestampSec) > maxDriftSec) {
    return { valid: false, reason: 'Print job timestamp expired.' };
  }
  if (!/^[0-9a-fA-F]{64}$/.test(job.signatureHex)) {
    return { valid: false, reason: 'Invalid print job signature format.' };
  }
  const expected = signPrintJob(
    {
      jobId: job.jobId,
      branchId: job.branchId,
      printerStation: job.printerStation,
      documentType: job.documentType,
      timestampSec: job.timestampSec,
      escPosBase64: job.escPosBase64,
    },
    sharedSecret,
  );
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(job.signatureHex, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'Print job HMAC mismatch.' };
  }
  return { valid: true };
}
