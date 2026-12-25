import QRCode from 'qrcode';
import type { DocRow, PartyRow } from './appTypes';
import { formatDateAr, formatMoney, formatNum, getLocalToday, labelKind, labelPayMethod, type Lang } from './i18n';
import type { PrinterSettingsConfig, TenantSettings } from '../shared/types';
import { generateZatcaTlv } from '../shared/zatca';

interface BluetoothRemoteGATTCharacteristicLike {
  properties?: {
    write?: boolean;
    writeWithoutResponse?: boolean;
  };
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue: (value: BufferSource) => Promise<void>;
}

interface BluetoothRemoteGATTServiceLike {
  getCharacteristics: () => Promise<BluetoothRemoteGATTCharacteristicLike[]>;
}

interface BluetoothRemoteGATTServerLike {
  connected: boolean;
  connect: () => Promise<BluetoothRemoteGATTServerLike>;
  disconnect: () => void;
  getPrimaryServices: () => Promise<BluetoothRemoteGATTServiceLike[]>;
}

interface BluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: BluetoothRemoteGATTServerLike;
  addEventListener?: (event: string, listener: () => void) => void;
}

interface NavigatorBluetoothLike {
  bluetooth?: {
    requestDevice: (options: {
      acceptAllDevices?: boolean;
      optionalServices?: Array<string | number>;
    }) => Promise<BluetoothDeviceLike>;
  };
}

const COMMON_PRINTER_SERVICES: Array<string | number> = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  0xff00,
  0x18f0,
];

let connectedDevice: BluetoothDeviceLike | null = null;
let connectedChar: BluetoothRemoteGATTCharacteristicLike | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

export function isBluetoothPrintSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as unknown as NavigatorBluetoothLike).bluetooth);
}

export function getBluetoothPrinterState(): { connected: boolean; deviceName: string } {
  const isConn = Boolean(connectedDevice?.gatt?.connected && connectedChar);
  return {
    connected: isConn,
    deviceName: isConn ? connectedDevice?.name || 'طابعة بلوتوث حرارية' : '',
  };
}

export function subscribeBluetoothPrinter(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function disconnectBluetoothPrinter(): void {
  try {
    if (connectedDevice?.gatt?.connected) {
      connectedDevice.gatt.disconnect();
    }
  } catch {
    // Ignore disconnect errors
  }
  connectedDevice = null;
  connectedChar = null;
  notifyListeners();
}

export async function connectBluetoothPrinter(): Promise<{ deviceName: string }> {
  const nav = navigator as unknown as NavigatorBluetoothLike;
  if (!nav?.bluetooth) {
    throw new Error('المتصفح الحالي لا يدعم Web Bluetooth. استخدم Chrome على أندرويد أو تطبيق PWA، أو استخدم طباعة النظام.');
  }

  const device = await nav.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: COMMON_PRINTER_SERVICES,
  });

  if (!device.gatt) {
    throw new Error('الجهاز المختار لا يدعم اتصال GATT للطباعة الحرارية.');
  }

  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();
  let writableChar: BluetoothRemoteGATTCharacteristicLike | null = null;

  for (const svc of services) {
    try {
      const chars = await svc.getCharacteristics();
      for (const ch of chars) {
        if (ch.properties?.writeWithoutResponse || ch.properties?.write) {
          writableChar = ch;
          break;
        }
      }
      if (writableChar) break;
    } catch {
      // Try next service
    }
  }

  if (!writableChar) {
    throw new Error('تم الاتصال بالجهاز ولكن لم يتم العثور على قناة كتابة ESC/POS متوافقة.');
  }

  connectedDevice = device;
  connectedChar = writableChar;
  device.addEventListener?.('gattserverdisconnected', () => {
    connectedChar = null;
    notifyListeners();
  });
  notifyListeners();
  return { deviceName: device.name || 'طابعة بلوتوث حرارية' };
}

async function writeEscPosBytes(bytes: Uint8Array): Promise<void> {
  if (!connectedDevice?.gatt?.connected || !connectedChar) {
    await connectBluetoothPrinter();
  }
  if (!connectedChar) {
    throw new Error('الطابعة غير متصلة.');
  }
  const chunkSize = 100;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.slice(offset, offset + chunkSize);
    if (connectedChar.properties?.writeWithoutResponse && connectedChar.writeValueWithoutResponse) {
      await connectedChar.writeValueWithoutResponse(chunk);
    } else {
      await connectedChar.writeValue(chunk);
    }
    await new Promise((r) => setTimeout(r, 14));
  }
}

function canvasToEscPosRaster(canvas: HTMLCanvasElement, options: { cutPaper?: boolean; openDrawer?: boolean }): Uint8Array {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('تعذر تحويل الإيصال إلى بيانات حرارية');
  const width = canvas.width;
  const height = canvas.height;
  const widthBytes = Math.ceil(width / 8);
  const imgData = ctx.getImageData(0, 0, width, height).data;

  // GS v 0 m xL xH yL yH d1...dk
  const header = [
    0x1b, 0x40, // ESC @ init
    0x1d, 0x76, 0x30, 0x00, // GS v 0 mode 0
    widthBytes & 0xff,
    (widthBytes >> 8) & 0xff,
    height & 0xff,
    (height >> 8) & 0xff,
  ];

  const raster = new Uint8Array(widthBytes * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < 165) {
        raster[y * widthBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }

  const trailer: number[] = [0x1b, 0x64, 0x04]; // Feed 4 lines
  if (options.cutPaper) {
    trailer.push(0x1d, 0x56, 0x42, 0x00); // GS V 66 0 partial cut
  }
  if (options.openDrawer) {
    trailer.push(0x1b, 0x70, 0x00, 0x19, 0xfa); // ESC p 0 25 250 cash drawer pulse
  }

  const out = new Uint8Array(header.length + raster.length + trailer.length);
  out.set(header, 0);
  out.set(raster, header.length);
  out.set(trailer, header.length + raster.length);
  return out;
}

function loadImg(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function renderReceiptCanvas(options: {
  paperWidth: '58' | '80';
  title: string;
  code: string;
  dateStr: string;
  partyName: string;
  partyLabel?: string;
  payMethodLabel?: string;
  supplierInvoiceNo?: string;
  settings: TenantSettings;
  lines: Array<{ name: string; itemName?: string; itemId?: string; note?: string; qty: number; price: number; total?: number }>;
  subTotal: number;
  discountAmount?: number;
  discountLabel?: string;
  taxAmount: number;
  total: number;
  paid: number;
  remaining: number;
  currency: string;
  qrPayload?: string;
  lang?: Lang;
}): Promise<HTMLCanvasElement> {
  if (typeof document !== 'undefined' && 'fonts' in document) {
    await document.fonts.ready.catch(() => undefined);
  }
  const width = options.paperWidth === '58' ? 384 : 576;
  const pad = 12;
  const qrUrl = options.qrPayload ? await QRCode.toDataURL(options.qrPayload, { width: 156, margin: 1 }).catch(() => '') : '';
  const qrImg = qrUrl ? await loadImg(qrUrl) : null;

  const extraNoteH = options.lines.filter((l) => Boolean(l.note && l.note.trim())).length * 22;
  const extraHeaderH = (options.discountAmount && options.discountAmount > 0 ? 52 : 0) + (options.payMethodLabel ? 24 : 0) + (options.supplierInvoiceNo ? 24 : 0);
  const estimatedH = 340 + extraHeaderH + options.lines.length * 46 + extraNoteH + (qrImg ? 180 : 0);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = estimatedH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('تعذر إنشاء صورة الإيصال');

  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, width, estimatedH);
  ctx.fillStyle = 'black';
  ctx.direction = 'rtl';
  ctx.textBaseline = 'top';

  const big = width >= 500;
  let y = 14;

  ctx.textAlign = 'center';
  ctx.font = `bold ${big ? 26 : 21}px "IBM Plex Sans Arabic", sans-serif`;
  ctx.fillText(options.settings.commercialName || options.settings.name, width / 2, y);
  y += big ? 34 : 28;

  ctx.font = `500 ${big ? 17 : 14}px "IBM Plex Sans Arabic", sans-serif`;
  if (options.settings.taxNo) {
    ctx.fillText(`الرقم الضريبي: ${options.settings.taxNo}`, width / 2, y);
    y += 22;
  }
  if (options.settings.phone) {
    ctx.fillText(`هاتف: ${options.settings.phone}`, width / 2, y);
    y += 22;
  }

  const drawDash = () => {
    ctx.strokeStyle = 'black';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(pad, y + 4);
    ctx.lineTo(width - pad, y + 4);
    ctx.stroke();
    ctx.setLineDash([]);
    y += 14;
  };

  drawDash();

  ctx.textAlign = 'right';
  ctx.font = `bold ${big ? 20 : 16}px "IBM Plex Sans Arabic", sans-serif`;
  ctx.fillText(`${options.title}  #${options.code}`, width - pad, y);
  y += 26;
  ctx.font = `500 ${big ? 17 : 14}px "IBM Plex Sans Arabic", sans-serif`;
  ctx.fillText(`التاريخ: ${options.dateStr}`, width - pad, y);
  y += 22;
  if (options.partyName) {
    ctx.fillText(`${options.partyLabel || 'العميل'}: ${options.partyName}`, width - pad, y);
    y += 22;
  }
  if (options.supplierInvoiceNo) {
    ctx.fillText(`فاتورة المورد: ${options.supplierInvoiceNo}`, width - pad, y);
    y += 22;
  }
  if (options.payMethodLabel) {
    ctx.fillText(`طريقة الدفع: ${options.payMethodLabel}`, width - pad, y);
    y += 22;
  }
  y += 2;

  drawDash();

  // Lines header
  ctx.font = `bold ${big ? 17 : 14}px "IBM Plex Sans Arabic", sans-serif`;
  ctx.textAlign = 'right';
  ctx.fillText('الصنف × الكمية', width - pad, y);
  ctx.textAlign = 'left';
  ctx.fillText('الإجمالي', pad, y);
  y += 24;

  ctx.font = `500 ${big ? 16 : 13}px "IBM Plex Sans Arabic", sans-serif`;
  options.lines.forEach((l) => {
    const lineTotal = l.total ?? l.qty * l.price;
    const lineName = (l.name || l.itemName || l.itemId || '').trim() || 'صنف';
    ctx.textAlign = 'right';
    ctx.font = `500 ${big ? 16 : 13}px "IBM Plex Sans Arabic", sans-serif`;
    ctx.fillText(`${lineName} (${formatNum(l.qty, 0)})`, width - pad, y, width - pad * 2 - 110);
    ctx.textAlign = 'left';
    ctx.fillText(formatMoney(lineTotal, options.currency, options.lang || 'ar'), pad, y);
    y += 24;
    if (l.note && l.note.trim()) {
      ctx.textAlign = 'right';
      ctx.font = `400 ${big ? 13 : 11}px "IBM Plex Sans Arabic", sans-serif`;
      ctx.fillText(l.note.trim(), width - pad, y, width - pad * 2);
      y += 20;
    }
    y += 2;
  });

  drawDash();

  const drawPair = (label: string, val: string, bold = false) => {
    ctx.font = `${bold ? 'bold' : '500'} ${big ? (bold ? 22 : 17) : bold ? 18 : 14}px "IBM Plex Sans Arabic", sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillText(label, width - pad, y);
    ctx.textAlign = 'left';
    ctx.fillText(val, pad, y);
    y += bold ? 28 : 22;
  };

  const discAmt = Number(options.discountAmount || 0);
  if (discAmt > 0) {
    drawPair('المجموع قبل الخصم:', formatMoney(options.subTotal + discAmt, options.currency, options.lang || 'ar'));
    drawPair(options.discountLabel || 'الخصم:', `-${formatMoney(discAmt, options.currency, options.lang || 'ar')}`);
    drawPair('الصافي بعد الخصم:', formatMoney(options.subTotal, options.currency, options.lang || 'ar'));
  } else {
    drawPair('المجموع الفرعي:', formatMoney(options.subTotal, options.currency, options.lang || 'ar'));
  }
  if (options.taxAmount > 0) {
    drawPair('الضريبة:', formatMoney(options.taxAmount, options.currency, options.lang || 'ar'));
  }
  drawPair('الإجمالي النهائي:', formatMoney(options.total, options.currency, options.lang || 'ar'), true);
  drawPair('المدفوع:', formatMoney(options.paid, options.currency, options.lang || 'ar'));
  if (options.remaining > 0.01) {
    drawPair('المتبقي:', formatMoney(options.remaining, options.currency, options.lang || 'ar'));
  }

  if (options.settings.bankName || options.settings.bankAccountNo || options.settings.bankIban) {
    drawDash();
    ctx.textAlign = 'center';
    ctx.font = `bold ${big ? 15 : 13}px "IBM Plex Sans Arabic", sans-serif`;
    ctx.fillText('بيانات التحويل البنكي', width / 2, y);
    y += 20;
    ctx.font = `500 ${big ? 14 : 12}px "IBM Plex Sans Arabic", sans-serif`;
    if (options.settings.bankName) {
      ctx.fillText(options.settings.bankName, width / 2, y);
      y += 18;
    }
    if (options.settings.bankAccountName) {
      ctx.fillText(options.settings.bankAccountName, width / 2, y);
      y += 18;
    }
    if (options.settings.bankAccountNo) {
      ctx.fillText(`حساب: ${options.settings.bankAccountNo}`, width / 2, y);
      y += 18;
    }
    if (options.settings.bankIban) {
      ctx.fillText(options.settings.bankIban, width / 2, y, width - pad * 2);
      y += 18;
    }
  }

  if (qrImg) {
    y += 10;
    const qrSize = big ? 156 : 132;
    ctx.drawImage(qrImg, (width - qrSize) / 2, y, qrSize, qrSize);
    y += qrSize + 10;
  }

  ctx.textAlign = 'center';
  ctx.font = `500 ${big ? 15 : 13}px "IBM Plex Sans Arabic", sans-serif`;
  ctx.fillText('شكراً لتعاملكم معنا — ORVEX', width / 2, y);
  y += 28;

  // Crop canvas tightly to final height
  const trimmed = document.createElement('canvas');
  trimmed.width = width;
  trimmed.height = Math.max(120, y);
  const tctx = trimmed.getContext('2d');
  if (tctx) {
    tctx.drawImage(canvas, 0, 0, width, trimmed.height, 0, 0, width, trimmed.height);
    return trimmed;
  }
  return canvas;
}

export async function printThermalReceipt(options: {
  doc: DocRow;
  settings: TenantSettings;
  party?: PartyRow | null;
  printerConfig?: Partial<PrinterSettingsConfig>;
  lang?: Lang;
}): Promise<void> {
  const { doc, settings, party, printerConfig, lang = 'ar' } = options;
  const pCfg = { ...(settings.printerSettings || {}), ...(printerConfig || {}) };
  const paperWidth: '58' | '80' = pCfg.paperWidth === '58' ? '58' : '80';

  let lines: Array<{ name: string; qty: number; price: number; total?: number }> = [];
  try {
    lines = JSON.parse(doc.lines_json || '[]');
  } catch {
    lines = [];
  }

  const hasRealTaxNo = Boolean(settings.taxNo && settings.taxNo.trim().length >= 9);
  const qrPayload =
    settings.printShowQr !== false && ['sale', 'pos', 'sale_return'].includes(doc.kind) && hasRealTaxNo
      ? generateZatcaTlv(
          settings.commercialName || settings.name,
          settings.taxNo.trim(),
          doc.posted_at || doc.created_at || `${doc.date}T12:00:00Z`,
          Number(doc.total || 0),
          Number(doc.tax_amount || 0),
        )
      : undefined;

  const isPurchaseDoc = ['purchase', 'purchase_return', 'order'].includes(doc.kind);
  const invDisc = Number(doc.discount_amount || 0);
  const discLabel =
    doc.discount_type === 'percent' && Number(doc.discount_value || 0) > 0
      ? `الخصم (${formatNum(doc.discount_value || 0, 2)}%):`
      : 'الخصم:';

  const canvas = await renderReceiptCanvas({
    paperWidth,
    title: labelKind(doc.kind, lang),
    code: doc.code,
    dateStr: formatDateAr(doc.date, lang),
    partyName: (party?.name || doc.party_name || '').trim() || (isPurchaseDoc ? 'مورد نقدي' : ''),
    partyLabel: isPurchaseDoc ? 'المورد' : 'العميل',
    payMethodLabel: labelPayMethod(doc.pay_method),
    supplierInvoiceNo: isPurchaseDoc ? doc.supplier_invoice_no || undefined : undefined,
    settings,
    lines: lines.length > 0 ? lines : [{ name: doc.memo || labelKind(doc.kind, lang), qty: 1, price: doc.total, total: doc.total }],
    subTotal: Number(doc.sub_total || doc.total || 0),
    discountAmount: invDisc,
    discountLabel: discLabel,
    taxAmount: Number(doc.tax_amount || 0),
    total: Number(doc.total || 0),
    paid: Number(doc.paid || 0),
    remaining: Number(doc.remaining || 0),
    currency: doc.currency || settings.currency || 'SAR',
    qrPayload,
    lang,
  });

  const copies = Math.max(1, Math.min(3, Number(pCfg.copies || 1)));
  const bytes = canvasToEscPosRaster(canvas, {
    cutPaper: pCfg.cutPaper !== false,
    openDrawer: Boolean(pCfg.openDrawer && doc.pay_method === 'cash'),
  });

  for (let i = 0; i < copies; i++) {
    await writeEscPosBytes(bytes);
  }
}

export async function printThermalTestReceipt(options: {
  settings: TenantSettings;
  printerConfig?: Partial<PrinterSettingsConfig>;
  lang?: Lang;
}): Promise<void> {
  const { settings, printerConfig, lang = 'ar' } = options;
  const pCfg = { ...(settings.printerSettings || {}), ...(printerConfig || {}) };
  const paperWidth: '58' | '80' = pCfg.paperWidth === '58' ? '58' : '80';
  const curr = settings.currency || 'SAR';
  const taxAmt = settings.taxEnabled ? (100 * Number(settings.taxRate || 0)) / 100 : 0;

  const canvas = await renderReceiptCanvas({
    paperWidth,
    title: 'إيصال اختبار بلوتوث',
    code: `TEST-${paperWidth}`,
    dateStr: formatDateAr(getLocalToday(), lang),
    partyName: 'عميل تجريبي',
    settings,
    lines: [{ name: 'صنف اختبار قياسي', qty: 1, price: 100, total: 100 }],
    subTotal: 100,
    taxAmount: taxAmt,
    total: 100 + taxAmt,
    paid: 100 + taxAmt,
    remaining: 0,
    currency: curr,
    qrPayload: `ORVEX|TEST|${settings.name}|${100 + taxAmt}`,
    lang,
  });

  const bytes = canvasToEscPosRaster(canvas, {
    cutPaper: pCfg.cutPaper !== false,
    openDrawer: Boolean(pCfg.openDrawer),
  });
  await writeEscPosBytes(bytes);
}
