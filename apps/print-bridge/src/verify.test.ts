import { describe, expect, it } from 'vitest';
import { signPrintJob, verifyPrintJobSignature } from './verify.js';

describe('local thermal print-bridge security', () => {
  it('verifies HMAC-signed ESC/POS print payloads and rejects tampering or replay', () => {
    const secret = 'dev_print_bridge_hmac_secret_9a8b7c6d5e4f3a2b1c0d';
    const nowSec = 1_795_452_000;
    const base = {
      jobId: 'job-001',
      branchId: '20000000-0000-4000-8000-000000000001',
      printerStation: 'GRILL' as const,
      documentType: 'KOT' as const,
      timestampSec: nowSec,
      escPosBase64: Buffer.from('KOT #101 - 2x Chick Broast Full').toString('base64'),
    };
    const sig = signPrintJob(base, secret);
    expect(verifyPrintJobSignature({ ...base, signatureHex: sig }, secret, 120, nowSec + 10)).toEqual({
      valid: true,
    });

    // Reject expired replay
    expect(
      verifyPrintJobSignature({ ...base, signatureHex: sig }, secret, 120, nowSec + 300).valid,
    ).toBe(false);

    // Reject tampered payload
    expect(
      verifyPrintJobSignature(
        {
          ...base,
          escPosBase64: Buffer.from('TAMPERED').toString('base64'),
          signatureHex: sig,
        },
        secret,
        120,
        nowSec,
      ).valid,
    ).toBe(false);
  });
});
