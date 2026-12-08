export interface KotPrintTicketData {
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

export function buildKotEscPosPayload(data: KotPrintTicketData): {
  buffer: Buffer;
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
    const label = `${item.quantity}x ${item.name}${item.variantName ? ` (${item.variantName})` : ''}`;
    writeLine(label);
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
    buffer: Buffer.concat(chunks),
    previewText: previewLines.join('\n'),
  };
}
