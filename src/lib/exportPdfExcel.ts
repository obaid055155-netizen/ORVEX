import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import type { DocRow, PartyRow } from './appTypes';
import { formatDateAr, formatMoney, formatNum, getLocalToday, labelKind, labelPayMethod, tafqeetArabic, type Lang } from './i18n';
import type { TenantSettings } from '../shared/types';
import { generateZatcaTlv, normalizeZatcaTimestamp } from '../shared/zatca';
import {
  buildBarcodeSvgMarkup,
  drawBarcodeOnCanvas,
  encodeStandardBarcode,
  type EncodedBarcode,
} from '../shared/barcode';
import {
  isNativeCapacitor,
  printHtmlNative,
  saveBase64ToDevice,
  saveBlobToDevice,
} from './nativeFiles';

interface PaperPalette {
  bg: string;
  ink: string;
  muted: string;
  border: string;
  brand: string;
  soft: string;
}

function readPaperPalette(): PaperPalette {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      bg: 'white',
      ink: 'black',
      muted: 'dimgray',
      border: 'lightgray',
      brand: 'navy',
      soft: 'whitesmoke',
    };
  }
  const s = getComputedStyle(document.documentElement);
  return {
    bg: s.getPropertyValue('--paper-bg').trim() || 'white',
    ink: s.getPropertyValue('--paper-ink').trim() || 'black',
    muted: s.getPropertyValue('--paper-muted').trim() || 'dimgray',
    border: s.getPropertyValue('--paper-border').trim() || 'lightgray',
    brand: s.getPropertyValue('--primary-solid').trim() || 'navy',
    soft: 'whitesmoke',
  };
}

async function ensureFontsReady(): Promise<void> {
  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      const weights = ['400', '500', '600', '700'];
      await Promise.race([
        Promise.allSettled(
          weights.flatMap((w) => [
            document.fonts.load(`${w} 16px "IBM Plex Sans Arabic"`),
            document.fonts.load(`${w} 16px "Cairo"`),
          ]),
        ).then(() => document.fonts.ready),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      // Ignore font readiness timeouts
    }
  }
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['—'];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function saveCanvasPagesAsPdf(canvases: HTMLCanvasElement[], filename: string): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  canvases.forEach((canvas, idx) => {
    if (idx > 0) doc.addPage();
    const imgData = canvas.toDataURL('image/png');
    doc.addImage(imgData, 'PNG', 0, 0, pageW, pageH, undefined, 'FAST');
  });
  const safeName = sanitizePdfFilename(filename);
  const blob = doc.output('blob');
  void saveBlobToDevice(blob, safeName, {
    title: safeName.replace(/\.pdf$/i, ''),
    shareAfter: isNativeCapacitor(),
  });
}

function sanitizePdfFilename(raw: string): string {
  const withoutExt = String(raw || 'ORVEX_Invoice').replace(/\.pdf$/i, '');
  const ascii = withoutExt
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base = ascii || 'ORVEX_Invoice';
  return `${base}.pdf`;
}

export type SharePdfResult = 'shared' | 'downloaded' | 'cancelled';

/**
 * Shares a generated PDF file using Capacitor Filesystem + Share on Android/iOS,
 * Web Share API on capable browsers, or browser download fallback strictly outside native.
 */
export async function sharePdfBlobOrDownload(
  blob: Blob,
  rawFilename: string,
  shareMeta: { title: string; text?: string },
): Promise<SharePdfResult> {
  const filename = sanitizePdfFilename(rawFilename);
  const result = await saveBlobToDevice(blob, filename, {
    title: shareMeta.title,
    text: shareMeta.text,
    shareAfter: true,
  });
  if (result === 'shared') return 'shared';
  if (result === 'cancelled') return 'cancelled';
  if (result === 'error') {
    if (isNativeCapacitor()) {
      throw new Error('تعذر حفظ أو مشاركة ملف PDF على الجهاز');
    }
    return 'downloaded';
  }
  return 'downloaded';
}

function createA4PageCanvas(palette: PaperPalette): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  W: number;
  H: number;
} {
  // Crisp ~150 DPI A4 dimensions (1240 x 1754)
  const W = 1240;
  const H = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('تعذر تهيئة لوحة تصدير PDF');
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.direction = 'rtl';
  ctx.textBaseline = 'top';
  return { canvas, ctx, W, H };
}

function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (val: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), 1500);
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      clearTimeout(timer);
      finish(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    img.src = src;
  });
}

// ==================== EXCEL (.XLSX) RTL EXPORT ====================

export function exportRowsXLSX(
  filename: string,
  sheetName: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
  metaLines: string[] = [],
): void {
  const cleanSheetName = (sheetName || 'ORVEX').replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'ORVEX';
  const aoa: Array<Array<string | number>> = [];
  metaLines.forEach((line) => {
    if (line.trim()) aoa.push([line.trim()]);
  });
  if (metaLines.length > 0) aoa.push([]);
  aoa.push(headers);
  // Neutralize formula injection (OWASP CSV/Formula Injection: =, +, -, @) on text cells.
  rows.forEach((r) => {
    aoa.push(
      r.map((cell) => {
        if (cell === null || cell === undefined) return '';
        if (typeof cell === 'string') {
          const trimmed = cell.trim();
          if (trimmed.startsWith('=') || trimmed.startsWith('+') || trimmed.startsWith('-') || trimmed.startsWith('@')) {
            return `'${cell}`;
          }
        }
        return cell;
      }),
    );
  });

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!views'] = [{ rightToLeft: true }];
  ws['!cols'] = headers.map((h, colIdx) => {
    let maxLen = h.length + 4;
    for (const r of rows.slice(0, 120)) {
      const len = String(r[colIdx] ?? '').length;
      if (len + 3 > maxLen) maxLen = len + 3;
    }
    return { wch: Math.min(44, Math.max(12, maxLen)) };
  });

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, cleanSheetName);
  const outName = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  const base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
  void saveBase64ToDevice(base64, outName, {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    title: cleanSheetName,
    shareAfter: isNativeCapacitor(),
  });
}

export interface ParsedInventoryImportRow {
  name: string;
  barcode: string;
  price: string;
  cost: string;
  openingQty: string;
  unitName: string;
  packName: string;
  unitFactor: string;
  minStock: string;
  expiryDate: string;
  categoryName: string;
  taxKind: string;
  taxRate: string;
  isService: string;
}

function normalizeArabicDigits(val: unknown): string {
  const s = String(val ?? '').trim();
  return s
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/٬/g, '');
}

export function downloadInventoryImportTemplateXLSX(): void {
  exportRowsXLSX(
    'orvex-inventory-template.xlsx',
    'نموذج_المنتجات',
    [
      'اسم المنتج*',
      'الباركود',
      'سعر البيع*',
      'التكلفة',
      'الكمية الافتتاحية',
      'الوحدة',
      'العبوة الأعلى',
      'معامل العبوة',
      'حد الطلب',
      'تاريخ الانتهاء (YYYY-MM-DD)',
      'التصنيف',
      'نوع الضريبة (خاضع/صفري/معفى)',
      'نسبة الضريبة %',
      'صنف خدمي (نعم/لا)',
    ],
    [
      ['مياه معدنية 330 مل', '6281000001001', 1.5, 0.8, 24, 'حبة', 'كرتون', 24, 10, '', 'مشروبات', 'خاضع', 15, 'لا'],
      ['عصير برتقال طبيعي', '6281000001002', 6, 3.5, 12, 'علبة', 'شدة', 12, 5, '2027-06-30', 'مشروبات', 'خاضع', 15, 'لا'],
    ],
    ['نموذج استيراد المنتجات — أورفكس (الحقول المعلّمة بـ * إلزامية، وتاريخ الانتهاء اختياري بصيغة YYYY-MM-DD)'],
  );
}

export const MAX_SPREADSHEET_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_SPREADSHEET_IMPORT_ROWS = 500;
const ALLOWED_SPREADSHEET_EXT = /\.(xlsx|xls|csv)$/i;

export async function parseInventorySpreadsheetFile(file: File): Promise<ParsedInventoryImportRow[]> {
  if (!ALLOWED_SPREADSHEET_EXT.test(file.name || '')) {
    throw new Error('صيغة الملف غير مدعومة (المسموح: .xlsx أو .xls أو .csv فقط).');
  }
  if (file.size <= 0) {
    throw new Error('الملف فارغ.');
  }
  if (file.size > MAX_SPREADSHEET_FILE_BYTES) {
    throw new Error('حجم الملف يتجاوز الحد المسموح (2 ميجابايت).');
  }
  const buf = await file.arrayBuffer();
  const isCsv = /\.csv$/i.test(file.name || '');
  const readOptions: XLSX.ParsingOptions = {
    type: isCsv ? 'string' : 'array',
    cellFormula: false,
    cellHTML: false,
    cellNF: false,
    cellStyles: false,
    cellDates: false,
    sheetRows: MAX_SPREADSHEET_IMPORT_ROWS + 25,
  };
  const wb = isCsv
    ? XLSX.read(new TextDecoder('utf-8').decode(buf), readOptions)
    : XLSX.read(buf, readOptions);
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) throw new Error('الملف لا يحتوي على أي ورقة بيانات.');
  const ws = wb.Sheets[firstSheetName];
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false }) as string[][];
  if (!aoa || aoa.length === 0) throw new Error('ورقة البيانات فارغة.');

  const headerIdx = aoa.findIndex((row) =>
    Array.isArray(row) &&
    row.some((cell) => {
      const t = String(cell || '').trim().toLowerCase();
      return t.includes('اسم المنتج') || t === 'name' || t === 'الاسم' || t.includes('product name');
    }),
  );
  const effectiveHeaderIdx = headerIdx >= 0 ? headerIdx : 0;
  const headers = (aoa[effectiveHeaderIdx] || []).map((h) => String(h || '').trim().toLowerCase());
  const dataRows = aoa.slice(effectiveHeaderIdx + 1);

  const findCol = (matchers: string[], fallbackIdx: number): number => {
    const found = headers.findIndex((h) => matchers.some((m) => h.includes(m)));
    return found >= 0 ? found : fallbackIdx;
  };

  const colMap = {
    name: findCol(['اسم المنتج', 'الاسم', 'product', 'name'], 0),
    barcode: findCol(['باركود', 'barcode', 'sku'], 1),
    price: findCol(['سعر البيع', 'السعر', 'price'], 2),
    cost: findCol(['التكلفة', 'تكلفة', 'cost'], 3),
    openingQty: findCol(['الكمية', 'كمية', 'qty', 'quantity', 'الرصيد'], 4),
    unitName: findCol(['الوحدة', 'وحدة', 'unit'], 5),
    packName: findCol(['العبوة', 'عبوة', 'pack'], 6),
    unitFactor: findCol(['معامل', 'factor'], 7),
    minStock: findCol(['حد الطلب', 'الحد الأدنى', 'min'], 8),
    expiryDate: findCol(['الانتهاء', 'صلاحية', 'expiry'], 9),
    categoryName: findCol(['التصنيف', 'الفئة', 'category'], 10),
    taxKind: findCol(['نوع الضريبة', 'taxkind', 'tax kind'], 11),
    taxRate: findCol(['نسبة الضريبة', 'taxrate', 'tax rate'], 12),
    isService: findCol(['خدمي', 'service'], 13),
  };

  const cellVal = (row: string[], idx: number): string => String(row[idx] ?? '').trim();

  const parsed: ParsedInventoryImportRow[] = [];
  for (const row of dataRows) {
    if (!Array.isArray(row) || row.every((c) => !String(c ?? '').trim())) continue;
    if (parsed.length >= MAX_SPREADSHEET_IMPORT_ROWS) {
      throw new Error(`عدد الصفوف يتجاوز الحد المسموح (${MAX_SPREADSHEET_IMPORT_ROWS} منتج كحد أقصى في الدفعة الواحدة).`);
    }
    const taxKindRaw = cellVal(row, colMap.taxKind).toLowerCase();
    let taxKind = 'standard';
    if (taxKindRaw.includes('معفى') || taxKindRaw === 'exempt') taxKind = 'exempt';
    else if (taxKindRaw.includes('صفري') || taxKindRaw === 'zero') taxKind = 'zero';

    parsed.push({
      name: cellVal(row, colMap.name),
      barcode: normalizeArabicDigits(cellVal(row, colMap.barcode)),
      price: normalizeArabicDigits(cellVal(row, colMap.price)),
      cost: normalizeArabicDigits(cellVal(row, colMap.cost)),
      openingQty: normalizeArabicDigits(cellVal(row, colMap.openingQty)),
      unitName: cellVal(row, colMap.unitName) || 'حبة',
      packName: cellVal(row, colMap.packName),
      unitFactor: normalizeArabicDigits(cellVal(row, colMap.unitFactor)) || '1',
      minStock: normalizeArabicDigits(cellVal(row, colMap.minStock)),
      expiryDate: normalizeArabicDigits(cellVal(row, colMap.expiryDate)),
      categoryName: cellVal(row, colMap.categoryName),
      taxKind,
      taxRate: normalizeArabicDigits(cellVal(row, colMap.taxRate)),
      isService: cellVal(row, colMap.isService),
    });
  }
  return parsed;
}

// ==================== RTL ARABIC REPORT TABLE PDF ====================

export async function exportReportTablePDF(options: {
  filename: string;
  title: string;
  subtitle?: string;
  companyName: string;
  taxNo?: string;
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
  summaryPairs?: Array<{ label: string; value: string }>;
  qrValue?: string;
  qrLabel?: string;
  lang?: Lang;
}): Promise<void> {
  await ensureFontsReady();
  const palette = readPaperPalette();
  const pages: HTMLCanvasElement[] = [];
  const marginX = 64;
  const contentW = 1240 - marginX * 2;
  const colCount = Math.max(1, options.headers.length);
  const colW = contentW / colCount;
  const footerReservedY = 1660;
  let qrImg: HTMLImageElement | null = null;
  if (options.qrValue) {
    const qrDataUrl = await QRCode.toDataURL(options.qrValue, { width: 120, margin: 1 }).catch(() => '');
    if (qrDataUrl) qrImg = await loadImageElement(qrDataUrl);
  }

  let page = createA4PageCanvas(palette);
  let y = 58;

  const drawHeader = (isFirst: boolean) => {
    const { ctx, W } = page;
    ctx.direction = 'rtl';
    ctx.fillStyle = palette.brand;
    ctx.fillRect(marginX, y, contentW, 8);
    y += 22;

    ctx.textAlign = 'right';
    ctx.fillStyle = palette.ink;
    ctx.font = 'bold 30px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(options.title, W - marginX, y);

    ctx.textAlign = 'left';
    ctx.fillStyle = palette.muted;
    ctx.font = '600 20px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(options.companyName, marginX, y + 6);
    y += 42;

    if (options.subtitle && isFirst) {
      ctx.textAlign = 'right';
      ctx.fillStyle = palette.muted;
      ctx.font = '400 18px "IBM Plex Sans Arabic", sans-serif';
      ctx.fillText(options.subtitle, W - marginX, y);
      y += 28;
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = palette.muted;
    ctx.font = '400 16px "IBM Plex Sans Arabic", sans-serif';
    const meta = [
      `تاريخ التصدير: ${formatDateAr(getLocalToday(), options.lang || 'ar')}`,
      options.taxNo ? `الرقم الضريبي: ${options.taxNo}` : '',
    ]
      .filter(Boolean)
      .join('  |  ');
    ctx.fillText(meta, W - marginX, y);
    y += 32;

    if (isFirst && options.summaryPairs && options.summaryPairs.length > 0) {
      const boxCols = Math.min(3, options.summaryPairs.length);
      const boxGap = 14;
      const boxW = (contentW - boxGap * (boxCols - 1)) / boxCols;
      options.summaryPairs.slice(0, 6).forEach((pair, idx) => {
        const rowIdx = Math.floor(idx / boxCols);
        const colIdx = idx % boxCols;
        const bx = W - marginX - (colIdx + 1) * boxW - colIdx * boxGap;
        const by = y + rowIdx * 76;
        ctx.fillStyle = palette.soft;
        ctx.fillRect(bx, by, boxW, 66);
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(bx, by, boxW, 66);

        ctx.textAlign = 'right';
        ctx.fillStyle = palette.muted;
        ctx.font = '500 15px "IBM Plex Sans Arabic", sans-serif';
        ctx.fillText(pair.label, bx + boxW - 14, by + 10);

        ctx.fillStyle = palette.ink;
        ctx.font = 'bold 20px "IBM Plex Sans Arabic", sans-serif';
        ctx.fillText(pair.value, bx + boxW - 14, by + 34);
      });
      const totalBoxRows = Math.ceil(Math.min(6, options.summaryPairs.length) / boxCols);
      y += totalBoxRows * 76 + 14;
    }

    // Draw Table Header (RTL from right to left)
    ctx.fillStyle = palette.brand;
    ctx.fillRect(marginX, y, contentW, 44);
    ctx.fillStyle = palette.bg;
    ctx.font = 'bold 17px "IBM Plex Sans Arabic", sans-serif';
    ctx.textAlign = 'right';
    options.headers.forEach((h, cIdx) => {
      const cellRightX = W - marginX - cIdx * colW - 10;
      const clipped = h.length > 26 ? `${h.slice(0, 24)}..` : h;
      ctx.fillText(clipped, cellRightX, y + 11, colW - 18);
    });
    y += 44;
  };

  drawHeader(true);

  options.rows.forEach((row, rIdx) => {
    const rowHeight = 40;
    if (y + rowHeight > footerReservedY) {
      pages.push(page.canvas);
      page = createA4PageCanvas(palette);
      y = 58;
      drawHeader(false);
    }
    const { ctx, W } = page;
    ctx.direction = 'rtl';
    ctx.fillStyle = rIdx % 2 === 0 ? palette.bg : palette.soft;
    ctx.fillRect(marginX, y, contentW, rowHeight);
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(marginX, y + rowHeight);
    ctx.lineTo(W - marginX, y + rowHeight);
    ctx.stroke();

    ctx.fillStyle = palette.ink;
    ctx.font = '400 16px "IBM Plex Sans Arabic", sans-serif';
    ctx.textAlign = 'right';
    options.headers.forEach((_, cIdx) => {
      const raw = row[cIdx] === null || row[cIdx] === undefined ? '—' : String(row[cIdx]);
      const cellRightX = W - marginX - cIdx * colW - 10;
      ctx.fillText(raw, cellRightX, y + 10, colW - 18);
    });
    y += rowHeight;
  });

  if (options.rows.length === 0) {
    const { ctx, W } = page;
    ctx.textAlign = 'center';
    ctx.fillStyle = palette.muted;
    ctx.font = '500 20px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText('لا توجد بيانات للعرض ضمن هذا الفلتر', W / 2, y + 36);
  }

  pages.push(page.canvas);

  // Page footers
  pages.forEach((canvasEl, idx) => {
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;
    ctx.direction = 'rtl';
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(marginX, 1680);
    ctx.lineTo(1240 - marginX, 1680);
    ctx.stroke();
    ctx.fillStyle = palette.muted;
    ctx.font = '400 15px "IBM Plex Sans Arabic", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${options.companyName} · ORVEX`, 1240 - marginX, 1694);
    ctx.textAlign = 'left';
    ctx.fillText(`صفحة ${idx + 1} من ${pages.length}`, marginX, 1694);
    if (idx === pages.length - 1 && qrImg) {
      ctx.drawImage(qrImg, marginX, 1558, 108, 108);
      if (options.qrLabel) {
        ctx.textAlign = 'center';
        ctx.font = '500 12px "IBM Plex Sans Arabic", sans-serif';
        ctx.fillText(options.qrLabel, marginX + 54, 1668);
      }
    }
  });

  saveCanvasPagesAsPdf(pages, options.filename);
}

// ==================== RTL ARABIC INVOICE / DOCUMENT PDF ====================

export interface InvoiceFieldLines {
  isPurchaseDoc: boolean;
  isSaleInvoiceDoc: boolean;
  isTaxRegistered: boolean;
  docTitle: string;
  dateTimeDisplay: string;
  orgName: string;
  orgMeta: string;
  orgTaxLine: string;
  orgCrLine: string;
  partySectionLabel: string;
  partyName: string;
  partyMeta: string;
  payMethodLine: string;
  statusLine: string;
  extraRefLine: string;
  hasRealTaxNo: boolean;
}

function roundMoney2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Formats invoice date AND time cleanly using tenant timezone when an ISO timestamp is available.
 */
export function formatInvoiceDateTime(
  doc: Pick<DocRow, 'date' | 'posted_at' | 'created_at'>,
  settings: Pick<TenantSettings, 'tz' | 'timeFormat' | 'dateFormat'>,
  lang: Lang = 'ar',
): string {
  const rawTs = (doc.posted_at || doc.created_at || '').trim();
  const baseDate = formatDateAr(doc.date, lang);
  if (!rawTs) return baseDate;
  const isoCandidate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(rawTs) ? `${rawTs.replace(' ', 'T')}Z` : rawTs;
  const dt = new Date(isoCandidate);
  if (Number.isNaN(dt.getTime())) return baseDate;
  const tz = (settings.tz || 'Asia/Riyadh').trim() || 'Asia/Riyadh';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(dt);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
    const yyyy = get('year');
    const mm = get('month');
    const dd = get('day');
    const hh24 = Number(get('hour'));
    const min = get('minute');
    const dateFmt =
      settings.dateFormat === 'DD/MM/YYYY'
        ? `${dd}/${mm}/${yyyy}`
        : settings.dateFormat === 'YYYY-MM-DD'
          ? `${yyyy}-${mm}-${dd}`
          : `${yyyy}/${mm}/${dd}`;
    if (settings.timeFormat === '12h') {
      const suffix = lang === 'ar' ? (hh24 >= 12 ? 'م' : 'ص') : hh24 >= 12 ? 'PM' : 'AM';
      const h12 = hh24 % 12 || 12;
      return `${dateFmt} · ${String(h12).padStart(2, '0')}:${min} ${suffix}`;
    }
    return `${dateFmt} · ${String(hh24).padStart(2, '0')}:${min}`;
  } catch {
    return formatDateAr(isoCandidate, lang, true);
  }
}

/**
 * Computes consistent invoice summary amounts honoring tax-registration and inclusive/exclusive VAT.
 * When the tenant is NOT registered for tax (`!isTaxRegistered`), tax is strictly 0.
 */
export function computeDisplayInvoiceTotals(
  doc: Pick<DocRow, 'kind' | 'sub_total' | 'discount_amount' | 'discount_type' | 'discount_value' | 'tax_rate' | 'tax_amount' | 'total' | 'paid' | 'remaining'>,
  isTaxRegistered: boolean,
) {
  const rawTotal = roundMoney2(Number(doc.total || 0));
  const rawTax = roundMoney2(Number(doc.tax_amount || 0));
  const isSaleLike = ['sale', 'pos', 'sale_return'].includes(doc.kind);
  const showTax = isTaxRegistered || (!isSaleLike && rawTax > 0);
  const taxAmount = showTax ? rawTax : 0;
  const total = isSaleLike && !isTaxRegistered ? roundMoney2(Math.max(0, rawTotal - rawTax)) : rawTotal;
  const totalBeforeTax = roundMoney2(Math.max(0, total - taxAmount));
  const paid = roundMoney2(Number(doc.paid || 0));
  const remaining = roundMoney2(Math.max(0, total - paid));
  const invDiscount = roundMoney2(Number(doc.discount_amount || 0));
  const taxRate = showTax ? Number(doc.tax_rate || 0) : 0;
  return {
    showTax,
    totalBeforeTax,
    taxAmount,
    taxRate,
    total,
    paid,
    remaining,
    invDiscount,
  };
}

/**
 * Pure helper that builds invoice metadata lines.
 * Strict non-tax-registered rule: if `!settings.taxEnabled`, omits VAT number and never labels as tax invoice.
 */
export function buildInvoiceFieldLines(options: {
  doc: DocRow;
  settings: TenantSettings;
  party?: PartyRow | null;
  lang?: Lang;
}): InvoiceFieldLines {
  const { doc, settings, party, lang = 'ar' } = options;
  const isPurchaseDoc = doc.kind === 'purchase' || doc.kind === 'purchase_return' || doc.kind === 'payment';
  const isSaleInvoiceDoc = doc.kind === 'sale' || doc.kind === 'pos' || doc.kind === 'sale_return';

  const orgName = (settings.commercialName || settings.name || '').trim();
  const orgCity = (settings.city || '').trim();
  const orgAddress = (settings.address || '').trim();
  const orgPhone = (settings.phone || '').trim();
  const orgMeta = [orgCity, orgAddress, orgPhone ? `هاتف: ${orgPhone}` : ''].filter(Boolean).join(' · ');

  const trimmedTaxNo = (settings.taxNo || '').trim();
  const hasRealTaxNo = trimmedTaxNo.length >= 9;
  const isTaxRegistered = Boolean(settings.taxEnabled) && hasRealTaxNo;
  const orgTaxLine = isTaxRegistered && settings.printShowTaxNo !== false ? `الرقم الضريبي: ${trimmedTaxNo}` : '';

  const trimmedCrNo = (settings.crNo || '').trim();
  const orgCrLine = trimmedCrNo ? `السجل التجاري: ${trimmedCrNo}` : '';

  const docTitle =
    isTaxRegistered && (doc.kind === 'sale' || doc.kind === 'pos')
      ? 'فاتورة ضريبية مبسطة'
      : labelKind(doc.kind, lang);
  const dateTimeDisplay = formatInvoiceDateTime(doc, settings, lang);

  const isVoucherKind = ['receipt', 'payment', 'expense', 'transfer', 'custody_issue', 'custody_return', 'custody_settle'].includes(doc.kind);
  const enteredPartyName = (party?.name || doc.party_name || '').trim();
  const partyName = enteredPartyName || (doc.kind === 'sale' || doc.kind === 'pos' ? 'عميل نقدي' : '');
  const partyPhone = (party?.phone || '').trim();
  const partyCity = (party?.city || '').trim();
  const partyAddress = (party?.address || '').trim();
  const partyMeta = [partyPhone, partyCity, partyAddress].filter(Boolean).join(' · ');

  const payMethodLine = doc.pay_method ? `طريقة الدفع: ${labelPayMethod(doc.pay_method)}` : '';
  const statusLine = `الحالة: ${doc.status === 'voided' || doc.status === 'void' ? 'ملغاة' : doc.status === 'draft' ? 'مسودة' : 'مرحلة'}`;
  const extraRefLine =
    isPurchaseDoc && doc.supplier_invoice_no
      ? `فاتورة المورد: ${doc.supplier_invoice_no}`
      : doc.due_date
        ? `الاستحقاق: ${formatDateAr(doc.due_date, lang)}`
        : '';

  const partySectionLabel =
    doc.kind === 'receipt'
      ? 'استلمنا من'
      : doc.kind === 'payment'
        ? 'صُرف إلى'
        : doc.kind === 'expense'
          ? 'المستفيد / الجهة'
          : isPurchaseDoc
            ? 'بيانات المورد'
            : isVoucherKind
              ? 'الطرف'
              : 'العميل';

  return {
    isPurchaseDoc,
    isSaleInvoiceDoc,
    isTaxRegistered,
    docTitle,
    dateTimeDisplay,
    orgName,
    orgMeta,
    orgTaxLine,
    orgCrLine,
    partySectionLabel,
    partyName,
    partyMeta,
    payMethodLine,
    statusLine,
    extraRefLine,
    hasRealTaxNo,
  };
}

export const VOUCHER_DOC_KINDS = new Set([
  'receipt',
  'payment',
  'expense',
  'transfer',
  'custody_issue',
  'custody_return',
  'custody_settle',
]);

export function isVoucherDocument(doc: DocRow): boolean {
  return VOUCHER_DOC_KINDS.has(doc.kind);
}

function parseDocLines(doc: DocRow): Array<{ name: string; itemName?: string; itemId?: string; note?: string; qty: number; price: number; discount?: number; tax?: number; total?: number }> {
  try {
    const parsed = JSON.parse(doc.lines_json || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Determines whether a document is eligible for a ZATCA tax QR code.
 * Quotes (`quote`) and non-tax orders (`order`) are strictly excluded.
 */
export function isTaxInvoiceKindForQr(
  doc: Pick<DocRow, 'kind' | 'tax_amount'>,
  settings: Pick<TenantSettings, 'taxEnabled' | 'taxNo' | 'printShowQr'>,
): boolean {
  if (settings.printShowQr === false) return false;
  if (!settings.taxEnabled) return false;
  const cleanTax = (settings.taxNo || '').trim();
  if (cleanTax.length < 9) return false;
  const isTaxSaleDoc = ['sale', 'pos', 'sale_return'].includes(doc.kind);
  const isTaxPurchaseDoc = ['purchase', 'purchase_return'].includes(doc.kind) && Number(doc.tax_amount || 0) > 0;
  return isTaxSaleDoc || isTaxPurchaseDoc;
}

async function computeZatcaQrDataUrl(doc: DocRow, settings: TenantSettings, fields: InvoiceFieldLines): Promise<string> {
  if (!isTaxInvoiceKindForQr(doc, settings) || !fields.isTaxRegistered) {
    return '';
  }
  const timestamp = normalizeZatcaTimestamp(doc.posted_at || doc.created_at || doc.date);
  const tlv = generateZatcaTlv(
    fields.orgName || 'ORVEX',
    (settings.taxNo || '').trim(),
    timestamp,
    Number(doc.total || 0),
    Number(doc.tax_amount || 0),
  );
  return QRCode.toDataURL(tlv, { width: 240, margin: 1, errorCorrectionLevel: 'M' }).catch(() => '');
}

export function paginateInvoiceLines<T extends { note?: string }>(
  lines: T[],
  options: {
    firstPageYStart: number;
    continuationPageYStart: number;
    footerReservedY: number;
  },
): Array<Array<{ item: T; rowH: number; index: number }>> {
  const pages: Array<Array<{ item: T; rowH: number; index: number }>> = [[]];
  let y = options.firstPageYStart;

  lines.forEach((item, index) => {
    const noteText = (item.note || '').trim();
    const rowH = noteText ? 62 : 42;
    if (pages[pages.length - 1].length > 0 && y + rowH > options.footerReservedY) {
      pages.push([]);
      y = options.continuationPageYStart;
    }
    pages[pages.length - 1].push({ item, rowH, index });
    y += rowH;
  });

  return pages;
}

async function buildInvoicePDFDoc(options: {
  doc: DocRow;
  settings: TenantSettings;
  party?: PartyRow | null;
  lang?: Lang;
}): Promise<{ pdf: jsPDF; filename: string; fields: InvoiceFieldLines }> {
  await ensureFontsReady();
  const { doc, settings, party, lang = 'ar' } = options;
  const palette = readPaperPalette();
  const curr = doc.currency || settings.currency || 'SAR';
  const marginX = 68;
  const contentW = 1240 - marginX * 2;
  const footerReservedY = 1650;
  const fields = buildInvoiceFieldLines({ doc, settings, party, lang });
  const lines = parseDocLines(doc);
  const voucherMode = isVoucherDocument(doc) && lines.length === 0;

  const qrDataUrl = await computeZatcaQrDataUrl(doc, settings, fields);

  const [logoImg, qrImg, stampImg] = await Promise.all([
    settings.logoDataUrl ? loadImageElement(settings.logoDataUrl) : Promise.resolve(null),
    qrDataUrl ? loadImageElement(qrDataUrl) : Promise.resolve(null),
    settings.stampDataUrl ? loadImageElement(settings.stampDataUrl) : Promise.resolve(null),
  ]);

  const pages: HTMLCanvasElement[] = [];
  let page = createA4PageCanvas(palette);
  let y = 56;

  const pushNewPage = () => {
    pages.push(page.canvas);
    page = createA4PageCanvas(palette);
    y = 56;
    const { ctx, W } = page;
    ctx.direction = 'rtl';
    ctx.fillStyle = palette.brand;
    ctx.fillRect(marginX, y, contentW, 8);
    y += 22;
    ctx.textAlign = 'right';
    ctx.fillStyle = palette.ink;
    ctx.font = 'bold 22px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(`${fields.docTitle} #${doc.code} (تابع)`, W - marginX, y);
    ctx.textAlign = 'left';
    ctx.fillStyle = palette.muted;
    ctx.font = '500 17px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(fields.orgName || '', marginX, y + 4);
    y += 42;
  };

  const ensureSpace = (neededH: number) => {
    if (y + neededH > footerReservedY) {
      pushNewPage();
    }
  };

  // Top Header Strip (Page 1)
  {
    const { ctx, W } = page;
    ctx.fillStyle = palette.brand;
    ctx.fillRect(marginX, y, contentW, 10);
    y += 26;

    if (logoImg) {
      const box = 88;
      const ratio = logoImg.naturalWidth > 0 && logoImg.naturalHeight > 0
        ? logoImg.naturalWidth / logoImg.naturalHeight
        : 1;
      const drawW = ratio >= 1 ? box : Math.round(box * ratio);
      const drawH = ratio >= 1 ? Math.round(box / ratio) : box;
      const drawX = W - marginX - drawW;
      const drawY = y + Math.round((box - drawH) / 2);
      ctx.drawImage(logoImg, drawX, drawY, drawW, drawH);
    }

    const textRightOffset = logoImg ? W - marginX - 104 : W - marginX;
    ctx.textAlign = 'right';
    let orgY = y + 4;
    if (fields.orgName) {
      ctx.fillStyle = palette.ink;
      ctx.font = 'bold 30px "IBM Plex Sans Arabic", sans-serif';
      ctx.fillText(fields.orgName, textRightOffset, orgY);
      orgY += 38;
    }

    ctx.fillStyle = palette.muted;
    ctx.font = '400 18px "IBM Plex Sans Arabic", sans-serif';
    if (fields.orgMeta) {
      ctx.fillText(fields.orgMeta, textRightOffset, orgY);
      orgY += 26;
    }
    if (fields.orgTaxLine) {
      ctx.fillText(fields.orgTaxLine, textRightOffset, orgY);
      orgY += 24;
    }
    if (fields.orgCrLine) {
      ctx.fillText(fields.orgCrLine, textRightOffset, orgY);
      orgY += 24;
    }

    // Document Badge Left
    ctx.textAlign = 'left';
    ctx.fillStyle = palette.brand;
    ctx.font = 'bold 28px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(fields.docTitle, marginX, y + 4);
    ctx.fillStyle = palette.ink;
    ctx.font = 'bold 22px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(`#${doc.code}`, marginX, y + 42);
    ctx.fillStyle = palette.muted;
    ctx.font = '400 16.5px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(`التاريخ والوقت: ${fields.dateTimeDisplay}`, marginX, y + 72);

    y = Math.max(orgY + 18, y + (logoImg ? 110 : 108));

    // Party & Payment Info Card
    const hasPartyName = Boolean(fields.partyName);
    const hasPartyMeta = Boolean(fields.partyMeta);
    const hasExtraRef = Boolean(fields.extraRefLine);
    const cardH = hasPartyName ? (hasPartyMeta || hasExtraRef ? 116 : 90) : hasExtraRef ? 96 : 74;

    ctx.fillStyle = palette.soft;
    ctx.fillRect(marginX, y, contentW, cardH);
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(marginX, y, contentW, cardH);

    if (hasPartyName) {
      ctx.textAlign = 'right';
      ctx.fillStyle = palette.muted;
      ctx.font = '600 16px "IBM Plex Sans Arabic", sans-serif';
      ctx.fillText(fields.partySectionLabel, W - marginX - 18, y + 14);
      ctx.fillStyle = palette.ink;
      ctx.font = 'bold 21px "IBM Plex Sans Arabic", sans-serif';
      ctx.fillText(fields.partyName, W - marginX - 18, y + 44);
      if (hasPartyMeta) {
        ctx.fillStyle = palette.muted;
        ctx.font = '400 16px "IBM Plex Sans Arabic", sans-serif';
        ctx.fillText(fields.partyMeta, W - marginX - 18, y + 78);
      }
    }

    ctx.textAlign = hasPartyName ? 'left' : 'right';
    const payX = hasPartyName ? marginX + 18 : W - marginX - 18;
    ctx.fillStyle = palette.muted;
    ctx.font = '600 16px "IBM Plex Sans Arabic", sans-serif';
    let metaLineY = y + 16;
    if (fields.payMethodLine) {
      ctx.fillText(fields.payMethodLine, payX, metaLineY);
      metaLineY += 28;
    }
    ctx.fillText(fields.statusLine, payX, metaLineY);
    metaLineY += 28;
    if (hasExtraRef) {
      ctx.fillText(fields.extraRefLine, payX, metaLineY);
    }

    y += cardH + 22;
  }

  if (voucherMode) {
    const { ctx, W } = page;
    const vBoxH = 220;
    ctx.fillStyle = palette.bg;
    ctx.fillRect(marginX, y, contentW, vBoxH);
    ctx.strokeStyle = palette.brand;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(marginX, y, contentW, vBoxH);

    ctx.textAlign = 'center';
    ctx.fillStyle = palette.muted;
    ctx.font = '600 18px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText('المبلغ', W / 2, y + 26);

    ctx.fillStyle = palette.brand;
    ctx.font = 'bold 48px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(formatMoney(doc.total, curr, lang), W / 2, y + 60);

    ctx.fillStyle = palette.ink;
    ctx.font = 'bold 19px "IBM Plex Sans Arabic", sans-serif';
    const vTafqeet = wrapTextLines(ctx, `المبلغ كتابةً: ${tafqeetArabic(Number(doc.total || 0), curr)}`, contentW - 64);
    let ty = y + 136;
    vTafqeet.slice(0, 2).forEach((tl) => {
      ctx.fillText(tl, W / 2, ty);
      ty += 28;
    });

    y += vBoxH + 22;

    const voucherDetails: Array<{ label: string; val: string }> = [];
    if (fields.partyName) voucherDetails.push({ label: fields.partySectionLabel, val: fields.partyName });
    if (fields.payMethodLine) voucherDetails.push({ label: 'طريقة الدفع', val: labelPayMethod(doc.pay_method) });
    if ((doc.memo || '').trim()) voucherDetails.push({ label: 'البيان / الوصف', val: (doc.memo || '').trim() });
    if (Number(doc.tax_amount || 0) > 0) {
      voucherDetails.push({ label: 'الضريبة', val: formatMoney(doc.tax_amount, curr, lang) });
    }
    voucherDetails.forEach((row, idx) => {
      const rh = 48;
      ctx.fillStyle = idx % 2 === 0 ? palette.soft : palette.bg;
      ctx.fillRect(marginX, y, contentW, rh);
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 1;
      ctx.strokeRect(marginX, y, contentW, rh);
      ctx.textAlign = 'right';
      ctx.fillStyle = palette.muted;
      ctx.font = '600 17px "IBM Plex Sans Arabic", sans-serif';
      ctx.fillText(row.label, W - marginX - 18, y + 12);
      ctx.fillStyle = palette.ink;
      ctx.font = 'bold 18px "IBM Plex Sans Arabic", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(row.val, marginX + 18, y + 12, contentW - 260);
      y += rh;
    });

    y += 40;
    const sigW = (contentW - 60) / 2;
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(W - marginX - sigW, y, sigW, 110);
    ctx.strokeRect(marginX, y, sigW, 110);
    ctx.textAlign = 'center';
    ctx.fillStyle = palette.muted;
    ctx.font = '600 16px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText('توقيع المستلم', marginX + sigW / 2, y + 16);
    ctx.fillText('توقيع المحاسب / المعتمد', W - marginX - sigW / 2, y + 16);
    y += 130;
  } else {
    // Items Table — FULL multi-page pagination (never truncates at 18 items!)
    const cols = [
      { label: 'الصنف', w: 470 },
      { label: 'الكمية', w: 140 },
      { label: 'السعر', w: 220 },
      { label: 'الإجمالي', w: contentW - 470 - 140 - 220 },
    ];

    const drawTableHeader = () => {
      const { ctx, W } = page;
      ctx.direction = 'rtl';
      ctx.fillStyle = palette.brand;
      ctx.fillRect(marginX, y, contentW, 44);
      ctx.fillStyle = palette.bg;
      ctx.font = 'bold 17px "IBM Plex Sans Arabic", sans-serif';
      ctx.textAlign = 'right';
      let cx = W - marginX;
      cols.forEach((col) => {
        ctx.fillText(col.label, cx - 12, y + 11);
        cx -= col.w;
      });
      y += 44;
    };

    const paginatedLines = paginateInvoiceLines(lines, {
      firstPageYStart: y + 44,
      continuationPageYStart: 56 + 22 + 42 + 44,
      footerReservedY,
    });

    if (lines.length === 0) {
      drawTableHeader();
      const { ctx, W } = page;
      ctx.fillStyle = palette.muted;
      ctx.font = '400 17px "IBM Plex Sans Arabic", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(doc.memo || '—', W - marginX - 12, y + 14);
      y += 46;
    } else {
      paginatedLines.forEach((pageRows, pageIdx) => {
        if (pageIdx > 0) pushNewPage();
        drawTableHeader();
        const { ctx, W } = page;
        ctx.direction = 'rtl';
        pageRows.forEach(({ item: line, rowH, index: idx }) => {
          const noteText = (line.note || '').trim();
          ctx.fillStyle = idx % 2 === 0 ? palette.bg : palette.soft;
          ctx.fillRect(marginX, y, contentW, rowH);
          ctx.strokeStyle = palette.border;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(marginX, y + rowH);
          ctx.lineTo(W - marginX, y + rowH);
          ctx.stroke();

          const lineTotal = line.total ?? line.qty * line.price;
          const lineName = (line.name || line.itemName || line.itemId || '').trim() || 'صنف';
          const qtyFormatted = Number.isInteger(Number(line.qty)) ? formatNum(line.qty, 0) : formatNum(line.qty, 2);
          const vals = [
            lineName,
            qtyFormatted,
            formatMoney(line.price, curr, lang),
            formatMoney(lineTotal, curr, lang),
          ];
          ctx.fillStyle = palette.ink;
          ctx.font = '500 16px "IBM Plex Sans Arabic", sans-serif';
          ctx.textAlign = 'right';
          let rx = W - marginX;
          cols.forEach((col, cIdx) => {
            ctx.fillText(vals[cIdx], rx - 12, y + 11, col.w - 22);
            rx -= col.w;
          });
          if (noteText) {
            ctx.fillStyle = palette.brand;
            ctx.font = '400 13.5px "IBM Plex Sans Arabic", sans-serif';
            ctx.fillText(noteText, W - marginX - 12, y + 36, cols[0].w - 22);
          }
          y += rowH;
        });
      });
    }

    y += 26;

    const disp = computeDisplayInvoiceTotals(doc, fields.isTaxRegistered);
    const discLabel =
      doc.discount_type === 'percent' && Number(doc.discount_value || 0) > 0
        ? `الخصم (${formatNum(doc.discount_value || 0, 2)}%)`
        : 'الخصم';
    const summaryRows: Array<{ label: string; val: string; bold: boolean }> = [];
    if (disp.invDiscount > 0) {
      summaryRows.push({
        label: 'المجموع قبل الخصم',
        val: formatMoney(disp.totalBeforeTax + disp.invDiscount, curr, lang),
        bold: false,
      });
      summaryRows.push({
        label: discLabel,
        val: `-${formatMoney(disp.invDiscount, curr, lang)}`,
        bold: false,
      });
    }
    summaryRows.push({
      label: disp.showTax ? 'الإجمالي قبل الضريبة' : 'المجموع',
      val: formatMoney(disp.totalBeforeTax, curr, lang),
      bold: false,
    });
    if (disp.showTax) {
      summaryRows.push({
        label: `الضريبة (${formatNum(disp.taxRate, 0)}%)`,
        val: formatMoney(disp.taxAmount, curr, lang),
        bold: false,
      });
    }
    summaryRows.push({
      label: disp.showTax ? 'الإجمالي شامل الضريبة' : 'الإجمالي النهائي',
      val: formatMoney(disp.total, curr, lang),
      bold: true,
    });
    summaryRows.push({ label: 'المدفوع', val: formatMoney(disp.paid, curr, lang), bold: false });
    summaryRows.push({ label: 'المتبقي', val: formatMoney(disp.remaining, curr, lang), bold: true });

    const summaryBlockH = Math.max(210, summaryRows.length * 38 + 20) + 70;
    ensureSpace(summaryBlockH);

    // Totals Box + QR Code
    {
      const { ctx, W } = page;
      ctx.direction = 'rtl';
      if (qrImg) {
        ctx.drawImage(qrImg, marginX, y, 175, 175);
        ctx.textAlign = 'center';
        ctx.fillStyle = palette.muted;
        ctx.font = '500 13px "IBM Plex Sans Arabic", sans-serif';
        ctx.fillText('رمز الفاتورة الإلكترونية (ZATCA QR)', marginX + 87.5, y + 182);
      }

      const totW = 540;
      const totX = W - marginX - totW;
      summaryRows.forEach((r, idx) => {
        const ry = y + idx * 38;
        ctx.fillStyle = r.bold ? palette.soft : palette.bg;
        ctx.fillRect(totX, ry, totW, 38);
        ctx.strokeStyle = palette.border;
        ctx.strokeRect(totX, ry, totW, 38);
        ctx.textAlign = 'right';
        ctx.fillStyle = r.bold ? palette.ink : palette.muted;
        ctx.font = r.bold ? 'bold 18px "IBM Plex Sans Arabic", sans-serif' : '500 16px "IBM Plex Sans Arabic", sans-serif';
        ctx.fillText(r.label, totX + totW - 14, ry + 9);
        ctx.textAlign = 'left';
        ctx.fillStyle = r.bold ? palette.brand : palette.ink;
        ctx.fillText(r.val, totX + 14, ry + 9);
      });

      y += Math.max(210, summaryRows.length * 38 + 20);

      // Tafqeet
      ctx.textAlign = 'right';
      ctx.fillStyle = palette.ink;
      ctx.font = 'bold 17px "IBM Plex Sans Arabic", sans-serif';
      const tafqeetLines = wrapTextLines(ctx, `المبلغ كتابةً: ${tafqeetArabic(disp.total, curr)}`, contentW);
      tafqeetLines.forEach((tl) => {
        ensureSpace(28);
        page.ctx.direction = 'rtl';
        page.ctx.textAlign = 'right';
        page.ctx.fillStyle = palette.ink;
        page.ctx.font = 'bold 17px "IBM Plex Sans Arabic", sans-serif';
        page.ctx.fillText(tl, page.W - marginX, y);
        y += 28;
      });
    }
  }

  const hasBankInfo = Boolean(settings.bankName || settings.bankAccountName || settings.bankAccountNo || settings.bankIban);
  if (hasBankInfo && !voucherMode) {
    const bankLines: string[] = [];
    if (settings.bankName || settings.bankAccountName) {
      bankLines.push(
        [
          settings.bankName ? `البنك: ${settings.bankName}` : '',
          settings.bankAccountName ? `المستفيد: ${settings.bankAccountName}` : '',
        ]
          .filter(Boolean)
          .join('   |   '),
      );
    }
    if (settings.bankAccountNo) bankLines.push(`رقم الحساب: ${settings.bankAccountNo}`);
    if (settings.bankIban) bankLines.push(`الآيبان (IBAN): ${settings.bankIban}`);
    const boxH = 42 + bankLines.length * 26 + 10;
    ensureSpace(boxH + 24);
    const { ctx, W } = page;
    y += 16;
    ctx.direction = 'rtl';
    ctx.fillStyle = palette.soft;
    ctx.fillRect(marginX, y, contentW, boxH);
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(marginX, y, contentW, boxH);
    ctx.textAlign = 'right';
    ctx.fillStyle = palette.brand;
    ctx.font = 'bold 17px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText('بيانات التحويل البنكي', W - marginX - 18, y + 12);
    ctx.fillStyle = palette.ink;
    ctx.font = '600 15.5px "IBM Plex Sans Arabic", sans-serif';
    bankLines.forEach((bl, idx) => {
      ctx.fillText(bl, W - marginX - 18, y + 42 + idx * 26, contentW - 36);
    });
    y += boxH + 8;
  }

  const footerText = settings.printNotes || settings.footer || '';
  if ((!voucherMode && doc.memo) || footerText) {
    const noteLines = wrapTextLines(page.ctx, (!voucherMode && doc.memo) ? doc.memo : footerText, contentW).slice(0, 3);
    ensureSpace(noteLines.length * 24 + 14);
    const { ctx, W } = page;
    y += 10;
    ctx.direction = 'rtl';
    ctx.fillStyle = palette.muted;
    ctx.font = '400 16px "IBM Plex Sans Arabic", sans-serif';
    ctx.textAlign = 'right';
    noteLines.forEach((nl) => {
      ctx.fillText(nl, W - marginX, y);
      y += 24;
    });
  }

  if (stampImg) {
    ensureSpace(158);
    const signY = Math.min(footerReservedY - 130, Math.max(y + 24, 1340));
    page.ctx.drawImage(stampImg, page.W - marginX - 150, signY, 130, 130);
  }

  pages.push(page.canvas);

  // Page footers across all generated pages
  pages.forEach((canvasEl, idx) => {
    const fctx = canvasEl.getContext('2d');
    if (!fctx) return;
    fctx.direction = 'rtl';
    fctx.strokeStyle = palette.border;
    fctx.lineWidth = 1;
    fctx.beginPath();
    fctx.moveTo(marginX, 1680);
    fctx.lineTo(1240 - marginX, 1680);
    fctx.stroke();
    fctx.fillStyle = palette.muted;
    fctx.font = '400 15px "IBM Plex Sans Arabic", sans-serif';
    fctx.textAlign = 'right';
    fctx.fillText(`${fields.orgName || 'ORVEX'} · #${doc.code}`, 1240 - marginX, 1694);
    fctx.textAlign = 'left';
    fctx.fillText(`صفحة ${idx + 1} من ${pages.length}`, marginX, 1694);
  });

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  pages.forEach((canvasEl, idx) => {
    if (idx > 0) pdf.addPage();
    const imgData = canvasEl.toDataURL('image/png');
    pdf.addImage(imgData, 'PNG', 0, 0, pageW, pageH, undefined, 'FAST');
  });
  const filename = sanitizePdfFilename(`ORVEX_${doc.code}.pdf`);
  return { pdf, filename, fields };
}

/**
 * Generates clean, self-contained, XSS-safe RTL A4 HTML for printing any invoice or voucher.
 * Only renders fields that were actually entered (no empty rows, no fabricated defaults).
 */
export function buildInvoiceHtml(options: {
  doc: DocRow;
  settings: TenantSettings;
  party?: PartyRow | null;
  lang?: Lang;
  qrDataUrl?: string;
}): string {
  const { doc, settings, party, lang = 'ar', qrDataUrl = '' } = options;
  const safeQrDataUrl = isTaxInvoiceKindForQr(doc, settings) ? qrDataUrl : '';
  const curr = doc.currency || settings.currency || 'SAR';
  const fields = buildInvoiceFieldLines({ doc, settings, party, lang });
  const disp = computeDisplayInvoiceTotals(doc, fields.isTaxRegistered);
  const lines = parseDocLines(doc);
  const voucherMode = isVoucherDocument(doc) && lines.length === 0;
  const kindTitle = fields.docTitle;
  const hasBankInfo = Boolean(settings.bankName || settings.bankAccountName || settings.bankAccountNo || settings.bankIban);
  const footerText = (settings.printNotes || settings.footer || '').trim();

  const logoBlock = settings.logoDataUrl
    ? `<img src="${escapeHtml(settings.logoDataUrl)}" alt="" style="width:68px;height:68px;object-fit:contain;border-radius:8px;flex-shrink:0;" />`
    : '';

  const stampBlock = settings.stampDataUrl
    ? `<div style="margin-top:24px;text-align:left;"><img src="${escapeHtml(settings.stampDataUrl)}" alt="" style="width:110px;height:110px;object-fit:contain;" /></div>`
    : '';

  const orgMetaBlock = [fields.orgMeta, fields.orgTaxLine, fields.orgCrLine]
    .filter(Boolean)
    .map((line) => `<div style="font-size:12px;color:#555;margin-top:2px;">${escapeHtml(line)}</div>`)
    .join('');

  const partyBlock = fields.partyName
    ? `<div>
        <div style="font-size:11px;color:#666;font-weight:600;">${escapeHtml(fields.partySectionLabel)}</div>
        <div style="font-size:15px;font-weight:700;color:#111;margin-top:2px;">${escapeHtml(fields.partyName)}</div>
        ${fields.partyMeta ? `<div style="font-size:12px;color:#555;margin-top:2px;">${escapeHtml(fields.partyMeta)}</div>` : ''}
      </div>`
    : '';

  const payMetaLines = [fields.payMethodLine, fields.statusLine, fields.extraRefLine]
    .filter(Boolean)
    .map((line) => `<div style="font-size:12px;color:#444;font-weight:600;margin-bottom:2px;">${escapeHtml(line)}</div>`)
    .join('');

  const bodySection = voucherMode
    ? `
      <div style="border:2px solid #0f766e;border-radius:10px;padding:24px 16px;text-align:center;margin:20px 0;background:#f8fafc;">
        <div style="font-size:13px;color:#555;font-weight:600;">المبلغ</div>
        <div style="font-size:32px;font-weight:800;color:#0f766e;margin:6px 0;font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(doc.total, curr, lang))}</div>
        <div style="font-size:14px;font-weight:700;color:#111;">المبلغ كتابةً: ${escapeHtml(tafqeetArabic(Number(doc.total || 0), curr))}</div>
      </div>
      <table style="width:100%;border-collapse:collapse;margin-bottom:20px;font-size:13px;">
        <tbody>
          ${fields.partyName ? `<tr><th style="text-align:right;padding:10px;border:1px solid #d1d5db;background:#f3f4f6;width:30%;">${escapeHtml(fields.partySectionLabel)}</th><td style="padding:10px;border:1px solid #d1d5db;font-weight:700;">${escapeHtml(fields.partyName)}</td></tr>` : ''}
          ${fields.payMethodLine ? `<tr><th style="text-align:right;padding:10px;border:1px solid #d1d5db;background:#f3f4f6;">طريقة الدفع</th><td style="padding:10px;border:1px solid #d1d5db;">${escapeHtml(labelPayMethod(doc.pay_method))}</td></tr>` : ''}
          ${(doc.memo || '').trim() ? `<tr><th style="text-align:right;padding:10px;border:1px solid #d1d5db;background:#f3f4f6;">البيان / الوصف</th><td style="padding:10px;border:1px solid #d1d5db;">${escapeHtml((doc.memo || '').trim())}</td></tr>` : ''}
          ${Number(doc.tax_amount || 0) > 0 ? `<tr><th style="text-align:right;padding:10px;border:1px solid #d1d5db;background:#f3f4f6;">الضريبة</th><td style="padding:10px;border:1px solid #d1d5db;font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(doc.tax_amount, curr, lang))}</td></tr>` : ''}
        </tbody>
      </table>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:32px;">
        <div style="border:1px solid #d1d5db;border-radius:8px;padding:14px;min-height:86px;text-align:center;font-size:12px;color:#555;font-weight:600;">توقيع المحاسب / المعتمد</div>
        <div style="border:1px solid #d1d5db;border-radius:8px;padding:14px;min-height:86px;text-align:center;font-size:12px;color:#555;font-weight:600;">توقيع المستلم</div>
      </div>
    `
    : `
      <table style="width:100%;border-collapse:collapse;margin:18px 0;font-size:12.5px;">
        <thead>
          <tr style="background:#0f766e;color:#fff;">
            <th style="text-align:right;padding:9px 10px;border:1px solid #0f766e;">الصنف</th>
            <th style="text-align:center;padding:9px 8px;border:1px solid #0f766e;width:72px;">الكمية</th>
            <th style="text-align:left;padding:9px 10px;border:1px solid #0f766e;width:110px;">السعر</th>
            <th style="text-align:left;padding:9px 10px;border:1px solid #0f766e;width:120px;">الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          ${
            lines.length > 0
              ? lines
                  .map((l, idx) => {
                    const lineName = (l.name || l.itemName || l.itemId || '').trim() || 'صنف';
                    const lineNote = (l.note || '').trim();
                    const lineTotal = l.total ?? l.qty * l.price;
                    return `<tr style="background:${idx % 2 === 0 ? '#fff' : '#f9fafb'};">
                      <td style="padding:8px 10px;border:1px solid #e5e7eb;">
                        <div style="font-weight:600;">${escapeHtml(lineName)}</div>
                        ${lineNote ? `<div style="font-size:11px;color:#0f766e;margin-top:2px;">${escapeHtml(lineNote)}</div>` : ''}
                      </td>
                      <td style="padding:8px;border:1px solid #e5e7eb;text-align:center;font-variant-numeric:tabular-nums;">${escapeHtml(formatNum(l.qty, 0))}</td>
                      <td style="padding:8px 10px;border:1px solid #e5e7eb;text-align:left;font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(l.price, curr, lang))}</td>
                      <td style="padding:8px 10px;border:1px solid #e5e7eb;text-align:left;font-weight:700;font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(lineTotal, curr, lang))}</td>
                    </tr>`;
                  })
                  .join('')
              : `<tr><td colspan="4" style="padding:12px;border:1px solid #e5e7eb;color:#666;">${escapeHtml((doc.memo || '').trim() || '—')}</td></tr>`
          }
        </tbody>
      </table>
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:20px;margin-top:16px;">
        <div style="flex:1;">
          ${
            safeQrDataUrl
              ? `<div style="display:inline-block;text-align:center;">
                  <img src="${escapeHtml(safeQrDataUrl)}" alt="ZATCA QR" style="width:128px;height:128px;border:1px solid #e5e7eb;padding:4px;border-radius:6px;" />
                  <div style="font-size:10.5px;color:#555;margin-top:4px;">رمز الفاتورة الإلكترونية (QR)</div>
                </div>`
              : ''
          }
        </div>
        <table style="width:290px;border-collapse:collapse;font-size:13px;">
          <tbody>
            ${
              disp.invDiscount > 0
                ? `<tr><td style="padding:6px 10px;border:1px solid #d1d5db;color:#555;">المجموع قبل الخصم</td><td style="padding:6px 10px;border:1px solid #d1d5db;text-align:left;font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(disp.totalBeforeTax + disp.invDiscount, curr, lang))}</td></tr>
                   <tr><td style="padding:6px 10px;border:1px solid #d1d5db;color:#555;">الخصم</td><td style="padding:6px 10px;border:1px solid #d1d5db;text-align:left;font-variant-numeric:tabular-nums;">-${escapeHtml(formatMoney(disp.invDiscount, curr, lang))}</td></tr>`
                : ''
            }
            <tr><td style="padding:6px 10px;border:1px solid #d1d5db;color:#555;">${disp.showTax ? 'الإجمالي قبل الضريبة' : 'المجموع'}</td><td style="padding:6px 10px;border:1px solid #d1d5db;text-align:left;font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(disp.totalBeforeTax, curr, lang))}</td></tr>
            ${
              disp.showTax
                ? `<tr><td style="padding:6px 10px;border:1px solid #d1d5db;color:#555;">الضريبة (${escapeHtml(formatNum(disp.taxRate, 0))}%)</td><td style="padding:6px 10px;border:1px solid #d1d5db;text-align:left;font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(disp.taxAmount, curr, lang))}</td></tr>`
                : ''
            }
            <tr style="background:#f0fdfa;font-weight:800;"><td style="padding:8px 10px;border:1px solid #0f766e;color:#111;">${disp.showTax ? 'الإجمالي شامل الضريبة' : 'الإجمالي النهائي'}</td><td style="padding:8px 10px;border:1px solid #0f766e;text-align:left;color:#0f766e;font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(disp.total, curr, lang))}</td></tr>
            <tr><td style="padding:6px 10px;border:1px solid #d1d5db;color:#555;">المدفوع</td><td style="padding:6px 10px;border:1px solid #d1d5db;text-align:left;font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(disp.paid, curr, lang))}</td></tr>
            <tr style="background:#f9fafb;font-weight:700;"><td style="padding:6px 10px;border:1px solid #d1d5db;color:#111;">المتبقي</td><td style="padding:6px 10px;border:1px solid #d1d5db;text-align:left;font-variant-numeric:tabular-nums;">${escapeHtml(formatMoney(disp.remaining, curr, lang))}</td></tr>
          </tbody>
        </table>
      </div>
      <div style="margin-top:14px;font-size:13px;font-weight:700;color:#111;">المبلغ كتابةً: ${escapeHtml(tafqeetArabic(disp.total, curr))}</div>
      ${
        hasBankInfo
          ? `<div style="margin-top:14px;padding:10px 14px;border:1px solid #d1d5db;border-radius:8px;background:#f9fafb;font-size:12px;">
              <div style="font-weight:700;color:#0f766e;margin-bottom:4px;">بيانات التحويل البنكي</div>
              ${settings.bankName ? `<div>البنك: ${escapeHtml(settings.bankName)}</div>` : ''}
              ${settings.bankAccountName ? `<div>المستفيد: ${escapeHtml(settings.bankAccountName)}</div>` : ''}
              ${settings.bankAccountNo ? `<div>رقم الحساب: ${escapeHtml(settings.bankAccountNo)}</div>` : ''}
              ${settings.bankIban ? `<div>الآيبان (IBAN): ${escapeHtml(settings.bankIban)}</div>` : ''}
            </div>`
          : ''
      }
      ${(doc.memo || '').trim() ? `<div style="margin-top:12px;font-size:12px;color:#444;">ملاحظات: ${escapeHtml((doc.memo || '').trim())}</div>` : ''}
    `;

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(kindTitle)} #${escapeHtml(doc.code)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "IBM Plex Sans Arabic", "Tajawal", system-ui, -apple-system, sans-serif;
      color: #111;
      background: #fff;
      margin: 0;
      padding: 0;
      direction: rtl;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet { max-width: 780px; margin: 0 auto; padding: 8px 4px; }
    .top-bar { height: 6px; background: #0f766e; border-radius: 3px; margin-bottom: 16px; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="top-bar"></div>
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:18px;">
      <div style="display:flex;align-items:flex-start;gap:12px;">
        ${logoBlock}
        <div>
          ${fields.orgName ? `<div style="font-size:20px;font-weight:800;color:#111;">${escapeHtml(fields.orgName)}</div>` : ''}
          ${orgMetaBlock}
        </div>
      </div>
      <div style="text-align:left;">
        <div style="font-size:18px;font-weight:800;color:#0f766e;">${escapeHtml(kindTitle)}</div>
        <div style="font-size:14px;font-weight:700;color:#111;font-variant-numeric:tabular-nums;"><bdi dir="ltr">#${escapeHtml(doc.code)}</bdi></div>
        <div style="font-size:12px;color:#555;margin-top:2px;">التاريخ والوقت: <bdi dir="ltr">${escapeHtml(fields.dateTimeDisplay)}</bdi></div>
      </div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;background:#f9fafb;border:1px solid #d1d5db;border-radius:8px;padding:12px 14px;">
      ${partyBlock}
      <div style="text-align:${fields.partyName ? 'left' : 'right'};">${payMetaLines}</div>
    </div>
    ${bodySection}
    ${stampBlock}
    ${footerText ? `<div style="margin-top:20px;padding-top:10px;border-top:1px solid #e5e7eb;font-size:11.5px;color:#555;text-align:center;">${escapeHtml(footerText)}</div>` : ''}
  </div>
</body>
</html>`;
}

/**
 * Prints an invoice or voucher cleanly using Android PrintManager on native Capacitor,
 * or a hidden isolated iframe on web browsers.
 */
export async function printInvoiceHtml(options: {
  doc: DocRow;
  settings: TenantSettings;
  party?: PartyRow | null;
  lang?: Lang;
}): Promise<boolean> {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  const fields = buildInvoiceFieldLines(options);
  const qrDataUrl = await computeZatcaQrDataUrl(options.doc, options.settings, fields);
  const html = buildInvoiceHtml({ ...options, qrDataUrl });
  return printHtmlNative(html, `${labelKind(options.doc.kind, options.lang || 'ar')}-${options.doc.code}`);
}

export async function buildInvoicePdfBlob(options: {
  doc: DocRow;
  settings: TenantSettings;
  party?: PartyRow | null;
  lang?: Lang;
}): Promise<{ blob: Blob; filename: string; fields: InvoiceFieldLines }> {
  const { pdf, filename, fields } = await buildInvoicePDFDoc(options);
  return { blob: pdf.output('blob'), filename, fields };
}

export async function exportInvoicePDF(options: {
  doc: DocRow;
  settings: TenantSettings;
  party?: PartyRow | null;
  lang?: Lang;
}): Promise<string> {
  const { pdf, filename } = await buildInvoicePDFDoc(options);
  const blob = pdf.output('blob');
  await saveBlobToDevice(blob, filename, {
    title: filename.replace(/\.pdf$/i, ''),
    shareAfter: isNativeCapacitor(),
  });
  return filename;
}

export async function shareInvoicePDF(options: {
  doc: DocRow;
  settings: TenantSettings;
  party?: PartyRow | null;
  lang?: Lang;
  onBlobReady?: (blob: Blob, filename: string) => void;
}): Promise<SharePdfResult> {
  const { doc, onBlobReady } = options;
  const { blob, filename, fields } = await buildInvoicePdfBlob(options);
  onBlobReady?.(blob, filename);
  const title = `${fields.docTitle} #${doc.code}`;
  const textParts = [fields.orgName, title, fields.partyName].filter(Boolean);
  return sharePdfBlobOrDownload(blob, filename, {
    title,
    text: textParts.join(' — '),
  });
}

// ==================== STANDARD BARCODE LABEL PRINT & PDF ====================

export function buildBarcodeLabelHtml(options: {
  orgName: string;
  itemName: string;
  code: string;
  priceText?: string;
  encoded?: EncodedBarcode;
}): string {
  const encodedRes = options.encoded ?? encodeStandardBarcode(options.code);
  const svgMarkup = encodedRes.ok
    ? buildBarcodeSvgMarkup(encodedRes, { height: 70, modulePx: 2, showText: true })
    : `<div style="padding:12px;color:#b91c1c;font-size:12px;">${escapeHtml(encodedRes.error)}</div>`;

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>ملصق باركود - ${escapeHtml(options.itemName)}</title>
  <style>
    @page { size: 58mm 40mm; margin: 2mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "IBM Plex Sans Arabic", "Cairo", system-ui, -apple-system, sans-serif;
      background: #fff;
      color: #000;
      margin: 0;
      padding: 6px;
      direction: rtl;
      text-align: center;
    }
    .label {
      max-width: 260px;
      margin: 0 auto;
      padding: 8px 6px;
      border: 1px solid #d1d5db;
      border-radius: 6px;
      background: #fff;
    }
    .org { font-size: 11px; color: #374151; font-weight: 600; margin-bottom: 2px; }
    .name { font-size: 13px; color: #000; font-weight: 700; margin-bottom: 6px; }
    .barcode svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }
    .fmt { font-size: 9px; color: #4b5563; margin-top: 2px; }
    .price { font-size: 14px; font-weight: 800; color: #000; margin-top: 4px; padding-top: 4px; border-top: 1px dashed #d1d5db; }
  </style>
</head>
<body>
  <div class="label">
    ${options.orgName ? `<div class="org">${escapeHtml(options.orgName)}</div>` : ''}
    <div class="name">${escapeHtml(options.itemName)}</div>
    <div class="barcode">${svgMarkup}</div>
    ${encodedRes.ok ? `<div class="fmt">${escapeHtml(encodedRes.format)}</div>` : ''}
    ${options.priceText ? `<div class="price">${escapeHtml(options.priceText)}</div>` : ''}
  </div>
</body>
</html>`;
}

export async function printBarcodeLabelHtml(options: {
  orgName: string;
  itemName: string;
  code: string;
  priceText?: string;
}): Promise<boolean> {
  const html = buildBarcodeLabelHtml(options);
  return printHtmlNative(html, `BARCODE-${options.code}`);
}

export async function shareBarcodeLabelPDF(options: {
  orgName: string;
  itemName: string;
  code: string;
  priceText?: string;
}): Promise<SharePdfResult> {
  await ensureFontsReady();
  const encodedRes = encodeStandardBarcode(options.code);
  if (!encodedRes.ok) {
    throw new Error(encodedRes.error);
  }

  // Render crisp 300-DPI-ish thermal label (60x42mm -> 708x496 px) with HarfBuzz Arabic RTL shaping
  const W = 708;
  const H = 496;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('تعذر تهيئة لوحة تصدير ملصق الباركود');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#d1d5db';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 10, W - 20, H - 20);

  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  if (options.orgName) {
    ctx.fillStyle = '#374151';
    ctx.font = '600 24px "IBM Plex Sans Arabic", "Cairo", sans-serif';
    ctx.fillText(options.orgName, W / 2, 28, W - 64);
  }

  ctx.fillStyle = '#000000';
  ctx.font = '700 32px "IBM Plex Sans Arabic", "Cairo", sans-serif';
  ctx.fillText(options.itemName, W / 2, options.orgName ? 70 : 42, W - 64);

  const barY = 136;
  const barH = 190;
  drawBarcodeOnCanvas(ctx, encodedRes, 34, barY, W - 68, barH);

  ctx.direction = 'ltr';
  ctx.fillStyle = '#000000';
  ctx.font = '700 28px monospace';
  ctx.fillText(encodedRes.value, W / 2, barY + barH + 14, W - 64);

  ctx.fillStyle = '#4b5563';
  ctx.font = '600 18px monospace';
  ctx.fillText(encodedRes.format, W / 2, barY + barH + 50);

  if (options.priceText) {
    ctx.strokeStyle = '#9ca3af';
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(40, H - 86);
    ctx.lineTo(W - 40, H - 86);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.direction = 'rtl';
    ctx.fillStyle = '#000000';
    ctx.font = '700 34px "IBM Plex Sans Arabic", "Cairo", sans-serif';
    ctx.fillText(options.priceText, W / 2, H - 70, W - 64);
  }

  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [60, 42] });
  pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 60, 42, undefined, 'FAST');
  const blob = pdf.output('blob');
  const filename = sanitizePdfFilename(`ORVEX-BARCODE-${encodedRes.value}`);
  return sharePdfBlobOrDownload(blob, filename, {
    title: `باركود ${options.itemName}`,
    text: `${options.itemName} — ${encodedRes.value}`,
  });
}


