const ESC_INIT = Buffer.from([0x1b, 0x40]);
const ESC_CODEPAGE_CP857 = Buffer.from([0x1b, 0x74, 0x12]);
const ESC_ALIGN_LEFT = Buffer.from([0x1b, 0x61, 0x00]);
const ESC_ALIGN_CENTER = Buffer.from([0x1b, 0x61, 0x01]);
const ESC_BOLD_ON = Buffer.from([0x1b, 0x45, 0x01]);
const ESC_BOLD_OFF = Buffer.from([0x1b, 0x45, 0x00]);
const GS_SIZE_DOUBLE = Buffer.from([0x1d, 0x21, 0x11]);
const GS_SIZE_NORMAL = Buffer.from([0x1d, 0x21, 0x00]);
const GS_CUT_PARTIAL = Buffer.from([0x1d, 0x56, 0x42, 0x03]);
const LINE_FEED = Buffer.from([0x0a]);

const CP857_ENCODE_MAP: Record<string, number> = {
  Ç: 0x80,
  ü: 0x81,
  é: 0x82,
  â: 0x83,
  ä: 0x84,
  ç: 0x87,
  ı: 0x8d,
  ö: 0x94,
  İ: 0x98,
  Ö: 0x99,
  Ü: 0x9a,
  Ş: 0x9e,
  ş: 0x9f,
  ğ: 0xa6,
  Ğ: 0xa7,
};

const CP857_DECODE_MAP: Record<number, string> = Object.fromEntries(
  Object.entries(CP857_ENCODE_MAP).map(([char, byte]) => [byte, char]),
);

const RECEIPT_WIDTH = 32;
const DIVIDER = '-'.repeat(RECEIPT_WIDTH);

export function formatKurusTL(kurus: number): string {
  const negative = kurus < 0;
  const abs = Math.abs(Math.trunc(kurus));
  const lira = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${lira},${frac} TL`;
}

export function formatTimestamp(ms: number): string {
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
}

function formatLeftRight(left: string, right: string, width = RECEIPT_WIDTH): string {
  const maxLeft = Math.max(1, width - right.length - 1);
  const trimmedLeft = left.length > maxLeft ? left.slice(0, maxLeft) : left;
  const spaces = Math.max(1, width - trimmedLeft.length - right.length);
  return `${trimmedLeft}${' '.repeat(spaces)}${right}`;
}

/**
 * Encodes UTF-8 text into CP857 (PC857 Turkish) bytes for thermal printers.
 */
export function encodeCp857(text: string): Buffer {
  const normalized = text.replaceAll('₺', 'TL');
  const bytes: number[] = [];

  for (const ch of normalized) {
    const code = ch.charCodeAt(0);
    if (code === 0x0a || code === 0x0d || (code >= 0x20 && code <= 0x7e)) {
      bytes.push(code);
      continue;
    }

    const mapped = CP857_ENCODE_MAP[ch];
    bytes.push(mapped ?? 0x3f); // '?' fallback for unmapped characters
  }

  return Buffer.from(bytes);
}

/**
 * Strips ESC/POS control sequences and decodes CP857 bytes back to UTF-8 text.
 */
export function decodeCp857(raw: Buffer): string {
  let out = '';
  let i = 0;

  while (i < raw.length) {
    const b = raw[i]!;

    // ESC commands
    if (b === 0x1b && i + 1 < raw.length) {
      const cmd = raw[i + 1]!;
      if (cmd === 0x40) {
        i += 2;
        continue;
      }
      if ((cmd === 0x74 || cmd === 0x61 || cmd === 0x45) && i + 2 < raw.length) {
        i += 3;
        continue;
      }
      i += 2;
      continue;
    }

    // GS commands
    if (b === 0x1d && i + 1 < raw.length) {
      const cmd = raw[i + 1]!;
      if (cmd === 0x21 && i + 2 < raw.length) {
        i += 3;
        continue;
      }
      if (cmd === 0x56 && i + 3 < raw.length && raw[i + 2] === 0x42) {
        i += 4;
        continue;
      }
      i += 2;
      continue;
    }

    if (b === 0x0a) {
      out += '\n';
    } else if (b >= 0x20 && b <= 0x7e) {
      out += String.fromCharCode(b);
    } else if (CP857_DECODE_MAP[b]) {
      out += CP857_DECODE_MAP[b];
    }

    i += 1;
  }

  return out;
}

class EscPosBuilder {
  private readonly chunks: Buffer[] = [];

  constructor(codepage = 'cp857') {
    this.chunks.push(ESC_INIT);
    if (codepage.toLowerCase() === 'cp857') {
      this.chunks.push(ESC_CODEPAGE_CP857);
    }
  }

  alignCenter(): this {
    this.chunks.push(ESC_ALIGN_CENTER);
    return this;
  }

  alignLeft(): this {
    this.chunks.push(ESC_ALIGN_LEFT);
    return this;
  }

  bold(on: boolean): this {
    this.chunks.push(on ? ESC_BOLD_ON : ESC_BOLD_OFF);
    return this;
  }

  doubleSize(on: boolean): this {
    this.chunks.push(on ? GS_SIZE_DOUBLE : GS_SIZE_NORMAL);
    return this;
  }

  line(text = ''): this {
    if (text.length > 0) {
      this.chunks.push(encodeCp857(text));
    }
    this.chunks.push(LINE_FEED);
    return this;
  }

  cut(): this {
    this.chunks.push(LINE_FEED, LINE_FEED, GS_CUT_PARTIAL);
    return this;
  }

  build(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

export interface KitchenTicketData {
  printerName: string;
  orderNo: number;
  channelName: string;
  tableName?: string | null;
  waiterName: string;
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  orderNote?: string | null;
  createdAtMs: number;
  items: ReadonlyArray<{
    name: string;
    quantity: number;
    note?: string | null;
  }>;
}

export function buildKitchenTicket(
  data: KitchenTicketData,
  codepage = 'cp857',
): Buffer {
  const b = new EscPosBuilder(codepage);
  const location = data.tableName
    ? `${data.channelName} - ${data.tableName}`
    : data.channelName;

  b.alignCenter()
    .bold(true)
    .doubleSize(true)
    .line(data.printerName.toUpperCase())
    .doubleSize(false)
    .line(`ADİSYON #${data.orderNo}`)
    .line(location)
    .bold(false)
    .alignLeft()
    .line(DIVIDER)
    .line(`Tarih: ${formatTimestamp(data.createdAtMs)}`)
    .line(`Personel: ${data.waiterName}`);

  if (data.customerName) {
    b.line(`Müşteri: ${data.customerName}`);
  }
  if (data.customerPhone) {
    b.line(`Tel: ${data.customerPhone}`);
  }
  if (data.deliveryAddress) {
    b.line(`Adres: ${data.deliveryAddress}`);
  }
  if (data.orderNote) {
    b.line(`Not: ${data.orderNote}`);
  }

  b.line(DIVIDER);

  for (const item of data.items) {
    b.bold(true).line(`${item.quantity}x ${item.name}`).bold(false);
    if (item.note) {
      b.line(`   Not: ${item.note}`);
    }
  }

  b.line(DIVIDER).cut();
  return b.build();
}

export interface CancelTicketData {
  printerName: string;
  orderNo: number;
  channelName: string;
  tableName?: string | null;
  actorName: string;
  productName: string;
  quantity: number;
  reason: string;
  cancelledAtMs: number;
}

export function buildCancelTicket(
  data: CancelTicketData,
  codepage = 'cp857',
): Buffer {
  const b = new EscPosBuilder(codepage);
  const location = data.tableName
    ? `${data.channelName} - ${data.tableName}`
    : data.channelName;

  b.alignCenter()
    .bold(true)
    .doubleSize(true)
    .line('*** İPTAL ***')
    .doubleSize(false)
    .line(data.printerName.toUpperCase())
    .line(`ADİSYON #${data.orderNo} (${location})`)
    .bold(false)
    .alignLeft()
    .line(DIVIDER)
    .line(`Tarih: ${formatTimestamp(data.cancelledAtMs)}`)
    .line(`Personel: ${data.actorName}`)
    .line(DIVIDER)
    .bold(true)
    .line(`${data.quantity}x ${data.productName}`)
    .bold(false)
    .line(`Sebep: ${data.reason}`)
    .line(DIVIDER)
    .cut();

  return b.build();
}

export interface InfoReceiptData {
  businessName: string;
  orderNo: number;
  channelName: string;
  tableName?: string | null;
  printedAtMs: number;
  items: ReadonlyArray<{
    name: string;
    quantity: number;
    unitPriceKurus: number;
  }>;
  subtotalKurus: number;
  discountKurus: number;
  totalKurus: number;
  netPaidKurus: number;
  remainingKurus: number;
}

export function buildInfoReceipt(
  data: InfoReceiptData,
  codepage = 'cp857',
): Buffer {
  const b = new EscPosBuilder(codepage);
  const location = data.tableName
    ? `${data.channelName} - ${data.tableName}`
    : data.channelName;

  b.alignCenter()
    .bold(true)
    .line(data.businessName)
    .line('BİLGİ FİŞİ')
    .line('MALİ DEĞERİ YOKTUR')
    .bold(false)
    .alignLeft()
    .line(DIVIDER)
    .line(`Adisyon: #${data.orderNo} (${location})`)
    .line(`Tarih: ${formatTimestamp(data.printedAtMs)}`)
    .line(DIVIDER);

  for (const item of data.items) {
    const lineTotal = item.unitPriceKurus * item.quantity;
    b.line(formatLeftRight(`${item.quantity}x ${item.name}`, formatKurusTL(lineTotal)));
  }

  b.line(DIVIDER);
  b.line(formatLeftRight('Ara Toplam', formatKurusTL(data.subtotalKurus)));
  if (data.discountKurus > 0) {
    b.line(formatLeftRight('İndirim', `-${formatKurusTL(data.discountKurus)}`));
  }
  b.bold(true)
    .line(formatLeftRight('GENEL TOPLAM', formatKurusTL(data.totalKurus)))
    .bold(false);

  if (data.netPaidKurus > 0) {
    b.line(formatLeftRight('Ödenen', formatKurusTL(data.netPaidKurus)));
    b.line(formatLeftRight('Kalan', formatKurusTL(data.remainingKurus)));
  }

  b.line(DIVIDER)
    .alignCenter()
    .line('MALİ DEĞERİ YOKTUR')
    .line('Afiyet olsun!')
    .cut();

  return b.build();
}

export function buildTestTicket(
  printerName: string,
  codepage = 'cp857',
  nowMs = Date.now(),
): Buffer {
  const b = new EscPosBuilder(codepage);
  b.alignCenter()
    .bold(true)
    .line('YAZICI TEST FİŞİ')
    .line(printerName)
    .bold(false)
    .alignLeft()
    .line(DIVIDER)
    .line(`Tarih: ${formatTimestamp(nowMs)}`)
    .line(`Kod Sayfası: ${codepage}`)
    .line('Türkçe: çÇ ğĞ ıİ öÖ şŞ üÜ')
    .line('Tutar: 125,50 TL')
    .line(DIVIDER)
    .cut();

  return b.build();
}
