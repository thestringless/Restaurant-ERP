import { describe, expect, it } from 'vitest';
import { buildKotEscPosPayload } from './escpos.js';
import { MockSpoolTransport } from './transport.js';

describe('ESC/POS 80mm thermal builder & spool transport', () => {
  it('builds valid ESC/POS init + station header + partial cut sequence', async () => {
    const { buffer, previewText } = buildKotEscPosPayload({
      branchName: 'Thrissur Main Branch',
      kotNumber: 'KOT-TSR-0001',
      orderNumber: 'CC-TSR-0001',
      station: 'GRILL',
      channel: 'DINE_IN',
      tableCode: 'T-01',
      pax: 4,
      sentByName: 'Nikhil Menon',
      createdAtIso: '2026-11-24T10:30:00.000Z',
      items: [
        {
          quantity: 2,
          name: 'Chick City Classic Broasted',
          variantName: 'Half (4 Pcs)',
          modifiers: ['Extra Garlic Toum'],
          notes: 'Extra crispy',
        },
      ],
    });

    // Starts with ESC @ (0x1B 0x40) and ends with GS V B 0x00 partial cut
    expect(buffer[0]).toBe(0x1b);
    expect(buffer[1]).toBe(0x40);
    expect(buffer.subarray(-3)).toEqual(Buffer.from([0x1d, 0x56, 0x42, 0x00].slice(1)));
    expect(previewText).toContain('KOT-TSR-0001');
    expect(previewText).toContain('2x Chick City Classic Broasted (Half (4 Pcs))');
    expect(previewText).toContain('Extra Garlic Toum');

    const transport = new MockSpoolTransport();
    const res = await transport.send(buffer);
    expect(res.delivered).toBe(true);
    expect(res.bytesSent).toBe(buffer.length);
    expect(transport.spooled[0]?.asciiPreview).toContain('KITCHEN ORDER TICKET');
  });

  it('prints VOID banner and reason cleanly', () => {
    const { previewText } = buildKotEscPosPayload({
      branchName: 'Thrissur Main Branch',
      kotNumber: 'KOT-TSR-0002',
      orderNumber: 'CC-TSR-0001',
      station: 'BEVERAGES',
      channel: 'DINE_IN',
      tableCode: 'T-01',
      isVoid: true,
      voidReason: 'Guest changed mind',
      sentByName: 'Nikhil Menon',
      createdAtIso: '2026-11-24T10:32:00.000Z',
      items: [{ quantity: 1, name: 'Fresh Mint Lime Cooler' }],
    });

    expect(previewText).toContain('*** VOID KOT ***');
    expect(previewText).toContain('Void Reason: Guest changed mind');
  });
});
