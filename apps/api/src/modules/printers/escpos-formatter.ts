import crypto from 'node:crypto';

export interface KotTicketEscPosInput {
  branchName: string;
  kotNumber: string;
  orderNumber: string;
  station: string;
  channel: string;
  tableCode?: string | null;
  pax?: number | null;
  isAddon?: boolean;
  isVoid?: boolean;
  voidReason?: string | null;
  sentByName: string;
  createdAtIso: string;
  notes?: string | null;
  items: Array<{
    quantity: number;
    name: string;
    variantName?: string | null;
    modifiers?: string[];
    notes?: string | null;
  }>;
}

const ESC = 0x1b;
const GS = 0x1d;
const CMD_INIT = Buffer.from([ESC, 0x40]);
const CMD_ALIGN_LEFT = Buffer.from([ESC, 0x61, 0x00]);
const CMD_ALIGN_CENTER = Buffer.from([ESC, 0x61, 0x01]);
const CMD_BOLD_ON = Buffer.from([ESC, 0x45, 0x01]);
const CMD_BOLD_OFF = Buffer.from([ESC, 0x45, 0x00]);
const CMD_DOUBLE_SIZE = Buffer.from([GS, 0x21, 0x11]);
const CMD_NORMAL_SIZE = Buffer.from([GS, 0x21, 0x00]);
const CMD_FEED_AND_CUT = Buffer.from([ESC, 0x64, 0x04, GS, 0x56, 0x42, 0x00]);

export function buildKotEscPos(data: KotTicketEscPosInput): {
  escPosBase64: string;
  previewText: string;
} {
  const divider = '-'.repeat(42);
  const previewLines: string[] = [];
  const chunks: Buffer[] = [CMD_INIT, CMD_ALIGN_CENTER, CMD_BOLD_ON, CMD_DOUBLE_SIZE];

  const writeLine = (line: string) => {
    chunks.push(Buffer.from(`${line}\n`, 'utf8'));
    previewLines.push(line);
  };

  if (data.isVoid) {
    writeLine('*** VOID KOT ***');
  } else if (data.isAddon) {
    writeLine('*** ADD-ON KOT ***');
  } else {
    writeLine('KITCHEN ORDER TICKET');
  }

  chunks.push(CMD_NORMAL_SIZE);
  writeLine(`${data.branchName} · [${data.station}]`);
  chunks.push(CMD_BOLD_OFF, CMD_ALIGN_LEFT);
  writeLine(divider);
  writeLine(`KOT: ${data.kotNumber}   Order: ${data.orderNumber}`);
  writeLine(
    `Type: ${data.channel}${data.tableCode ? ` | Table: ${data.tableCode}` : ''}${
      data.pax ? ` (${data.pax} Pax)` : ''
    }`,
  );
  writeLine(`Staff: ${data.sentByName} | ${data.createdAtIso.slice(11, 16)}`);
  writeLine(divider);

  chunks.push(CMD_BOLD_ON);
  for (const item of data.items) {
    writeLine(`${item.quantity}x ${item.name}${item.variantName ? ` (${item.variantName})` : ''}`);
    if (item.modifiers && item.modifiers.length > 0) {
      chunks.push(CMD_BOLD_OFF);
      writeLine(`   + ${item.modifiers.join(', ')}`);
      chunks.push(CMD_BOLD_ON);
    }
    if (item.notes) {
      chunks.push(CMD_BOLD_OFF);
      writeLine(`   NOTE: ${item.notes}`);
      chunks.push(CMD_BOLD_ON);
    }
  }
  chunks.push(CMD_BOLD_OFF);

  if (data.notes) {
    writeLine(divider);
    writeLine(`Order Note: ${data.notes}`);
  }
  if (data.isVoid && data.voidReason) {
    writeLine(divider);
    writeLine(`Void Reason: ${data.voidReason}`);
  }
  writeLine(divider);
  chunks.push(CMD_FEED_AND_CUT);

  return {
    escPosBase64: Buffer.concat(chunks).toString('base64'),
    previewText: previewLines.join('\n'),
  };
}

export function signPrintBridgeEnvelope(
  params: {
    jobId: string;
    branchId: string;
    printerStation: string;
    documentType: 'KOT' | 'INVOICE';
    timestampSec: number;
    escPosBase64: string;
  },
  sharedSecret: string,
): string {
  const canonical = `${params.jobId}|${params.branchId}|${params.printerStation}|${params.documentType}|${params.timestampSec}|${params.escPosBase64}`;
  return crypto.createHmac('sha256', sharedSecret).update(canonical, 'utf8').digest('hex');
}

export interface InvoiceEscPosInput {
  legalName: string;
  branchName: string;
  branchAddress?: string | null;
  branchGstin?: string | null;
  branchFssai?: string | null;
  invoiceNumber: string;
  orderNumber: string;
  channel: string;
  tableCode?: string | null;
  cashierName: string;
  issuedAtIso: string;
  isDuplicateCopy?: boolean;
  isInterState: boolean;
  customerName?: string | null;
  customerGstin?: string | null;
  items: Array<{
    name: string;
    variantName?: string | null;
    quantity: number;
    unitPricePaise: number;
    lineSubtotalPaise: number;
  }>;
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  payablePaise: number;
  paidPaise: number;
  payments: Array<{ method: string; amountPaise: number }>;
}

function formatRsAscii(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  return `${sign}Rs.${(Math.abs(paise) / 100).toFixed(2)}`;
}

export function buildGstInvoiceEscPos(data: InvoiceEscPosInput): {
  escPosBase64: string;
  previewText: string;
} {
  const divider = '-'.repeat(42);
  const previewLines: string[] = [];
  const chunks: Buffer[] = [CMD_INIT, CMD_ALIGN_CENTER, CMD_BOLD_ON];

  const writeLine = (line: string) => {
    chunks.push(Buffer.from(`${line}\n`, 'utf8'));
    previewLines.push(line);
  };

  writeLine(data.legalName.toUpperCase());
  chunks.push(CMD_BOLD_OFF);
  writeLine(data.branchName);
  if (data.branchAddress) writeLine(data.branchAddress);
  if (data.branchGstin) writeLine(`GSTIN: ${data.branchGstin}`);
  if (data.branchFssai) writeLine(`FSSAI: ${data.branchFssai}`);
  writeLine(divider);

  chunks.push(CMD_BOLD_ON);
  writeLine(data.isDuplicateCopy ? 'TAX INVOICE (DUPLICATE)' : 'TAX INVOICE');
  chunks.push(CMD_BOLD_OFF, CMD_ALIGN_LEFT);

  writeLine(`Inv No : ${data.invoiceNumber}`);
  writeLine(`Order  : ${data.orderNumber} | ${data.channel}${data.tableCode ? ` (${data.tableCode})` : ''}`);
  writeLine(`Date   : ${data.issuedAtIso.slice(0, 16).replace('T', ' ')}`);
  writeLine(`Cashier: ${data.cashierName}`);
  if (data.customerName) writeLine(`Cust   : ${data.customerName}`);
  if (data.customerGstin) writeLine(`Cust GSTIN: ${data.customerGstin}`);
  writeLine(divider);

  for (const item of data.items) {
    const title = `${item.quantity}x ${item.name}${item.variantName ? ` (${item.variantName})` : ''}`;
    const amt = formatRsAscii(item.lineSubtotalPaise);
    const pad = Math.max(1, 42 - title.length - amt.length);
    if (title.length + amt.length + 1 <= 42) {
      writeLine(`${title}${' '.repeat(pad)}${amt}`);
    } else {
      writeLine(title.slice(0, 42));
      writeLine(`${' '.repeat(Math.max(1, 42 - amt.length))}${amt}`);
    }
  }

  writeLine(divider);
  writeLine(`Subtotal      : ${formatRsAscii(data.subtotalPaise)}`);
  if (data.discountPaise > 0) {
    writeLine(`Discount      : -${formatRsAscii(data.discountPaise)}`);
  }
  writeLine(`Taxable Value : ${formatRsAscii(data.taxablePaise)}`);
  if (data.isInterState) {
    writeLine(`IGST          : ${formatRsAscii(data.igstPaise)}`);
  } else {
    writeLine(`CGST          : ${formatRsAscii(data.cgstPaise)}`);
    writeLine(`SGST          : ${formatRsAscii(data.sgstPaise)}`);
  }
  if (data.roundOffPaise !== 0) {
    writeLine(`Round Off     : ${formatRsAscii(data.roundOffPaise)}`);
  }

  writeLine(divider);
  chunks.push(CMD_BOLD_ON, CMD_DOUBLE_SIZE, CMD_ALIGN_CENTER);
  writeLine(`PAYABLE ${formatRsAscii(data.payablePaise)}`);
  chunks.push(CMD_NORMAL_SIZE, CMD_BOLD_OFF, CMD_ALIGN_LEFT);
  writeLine(divider);

  if (data.payments.length > 0) {
    for (const p of data.payments) {
      writeLine(`Paid (${p.method}) : ${formatRsAscii(p.amountPaise)}`);
    }
  }
  const balanceDue = Math.max(0, data.payablePaise - data.paidPaise);
  writeLine(balanceDue === 0 ? 'STATUS: PAID IN FULL' : `BALANCE DUE: ${formatRsAscii(balanceDue)}`);
  writeLine(divider);
  chunks.push(CMD_ALIGN_CENTER);
  writeLine('Thank you for dining with Chick City!');
  chunks.push(CMD_FEED_AND_CUT);

  return {
    escPosBase64: Buffer.concat(chunks).toString('base64'),
    previewText: previewLines.join('\n'),
  };
}
