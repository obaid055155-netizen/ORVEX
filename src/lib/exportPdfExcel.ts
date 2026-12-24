import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import type { DocRow, PartyRow } from './appTypes';
import { formatDateAr, formatMoney, formatNum, getLocalToday, labelKind, labelPayMethod, tafqeetArabic, type Lang } from './i18n';
import type { TenantSettings } from '../shared/types';
import { generateZatcaTlv } from '../shared/zatca';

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
      await document.fonts.ready;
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
  doc.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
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
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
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
  // Safe outbound-only usage of SheetJS: Prototype pollution (GHSA-4r6h-8v6p-xvw6) only affects XLSX.read/readFile.
  // We also neutralize formula injection (OWASP CSV/Formula Injection: =, +, -, @) on text cells.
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
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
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

export async function exportInvoicePDF(options: {
  doc: DocRow;
  settings: TenantSettings;
  party?: PartyRow | null;
  lang?: Lang;
}): Promise<void> {
  await ensureFontsReady();
  const { doc, settings, party, lang = 'ar' } = options;
  const palette = readPaperPalette();
  const curr = doc.currency || settings.currency || 'SAR';
  const marginX = 68;
  const contentW = 1240 - marginX * 2;

  let lines: Array<{ name: string; itemName?: string; itemId?: string; note?: string; qty: number; price: number; discount?: number; tax?: number; total?: number }> = [];
  try {
    lines = JSON.parse(doc.lines_json || '[]');
  } catch {
    lines = [];
  }

  let qrDataUrl = '';
  const hasRealTaxNo = Boolean(settings.taxNo && settings.taxNo.trim().length >= 9);
  const isTaxSaleDoc = ['sale', 'pos', 'sale_return', 'quote'].includes(doc.kind);
  const isTaxPurchaseDoc = ['purchase', 'purchase_return'].includes(doc.kind) && Boolean(settings.taxEnabled) && Number(doc.tax_amount || 0) > 0 && hasRealTaxNo;
  if (settings.printShowQr !== false && (isTaxSaleDoc || isTaxPurchaseDoc) && hasRealTaxNo) {
    const tlv = generateZatcaTlv(
      settings.commercialName || settings.name,
      settings.taxNo.trim(),
      doc.posted_at || doc.created_at || `${doc.date}T12:00:00Z`,
      Number(doc.total || 0),
      Number(doc.tax_amount || 0),
    );
    qrDataUrl = await QRCode.toDataURL(tlv, { width: 170, margin: 1 }).catch(() => '');
  }

  const [logoImg, qrImg, stampImg] = await Promise.all([
    settings.logoDataUrl ? loadImageElement(settings.logoDataUrl) : Promise.resolve(null),
    qrDataUrl ? loadImageElement(qrDataUrl) : Promise.resolve(null),
    settings.stampDataUrl ? loadImageElement(settings.stampDataUrl) : Promise.resolve(null),
  ]);

  const page = createA4PageCanvas(palette);
  const { ctx, W } = page;
  let y = 56;

  // Top Header Strip
  ctx.fillStyle = palette.brand;
  ctx.fillRect(marginX, y, contentW, 10);
  y += 26;

  if (logoImg) {
    ctx.drawImage(logoImg, W - marginX - 82, y, 82, 82);
  }

  const textRightOffset = logoImg ? W - marginX - 98 : W - marginX;
  ctx.textAlign = 'right';
  ctx.fillStyle = palette.ink;
  ctx.font = 'bold 30px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(settings.commercialName || settings.name, textRightOffset, y + 4);

  ctx.fillStyle = palette.muted;
  ctx.font = '400 18px "IBM Plex Sans Arabic", sans-serif';
  const orgSub = [settings.city, settings.address, settings.phone ? `هاتف: ${settings.phone}` : ''].filter(Boolean).join(' · ');
  if (orgSub) ctx.fillText(orgSub, textRightOffset, y + 42);
  if (settings.taxNo) {
    ctx.fillText(`الرقم الضريبي: ${settings.taxNo}`, textRightOffset, y + 68);
  }

  // Document Badge Left
  ctx.textAlign = 'left';
  ctx.fillStyle = palette.brand;
  ctx.font = 'bold 28px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(labelKind(doc.kind, lang), marginX, y + 4);
  ctx.fillStyle = palette.ink;
  ctx.font = 'bold 22px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(`#${doc.code}`, marginX, y + 42);
  ctx.fillStyle = palette.muted;
  ctx.font = '400 17px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(`التاريخ: ${formatDateAr(doc.date, lang)}`, marginX, y + 72);

  y += 112;

  // Party & Payment Info Card
  ctx.fillStyle = palette.soft;
  ctx.fillRect(marginX, y, contentW, 118);
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(marginX, y, contentW, 118);

  ctx.textAlign = 'right';
  ctx.fillStyle = palette.muted;
  ctx.font = '600 16px "IBM Plex Sans Arabic", sans-serif';
  const isPurchaseDoc = doc.kind === 'purchase' || doc.kind === 'purchase_return' || doc.kind === 'payment';
  ctx.fillText(isPurchaseDoc ? 'بيانات المورد' : 'بيانات العميل / الطرف', W - marginX - 18, y + 14);
  ctx.fillStyle = palette.ink;
  ctx.font = 'bold 21px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(party?.name || doc.party_name || (isPurchaseDoc ? 'مورد نقدي' : 'عميل نقدي'), W - marginX - 18, y + 42);
  ctx.fillStyle = palette.muted;
  ctx.font = '400 16px "IBM Plex Sans Arabic", sans-serif';
  const partySub = [party?.phone, party?.city || party?.address].filter(Boolean).join(' · ') || '—';
  ctx.fillText(partySub, W - marginX - 18, y + 76);

  ctx.textAlign = 'left';
  ctx.fillStyle = palette.muted;
  ctx.font = '600 16px "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(`طريقة الدفع: ${labelPayMethod(doc.pay_method)}`, marginX + 18, y + 16);
  ctx.fillText(`الحالة: ${doc.status === 'voided' ? 'ملغاة' : doc.status === 'draft' ? 'مسودة' : 'مرحلة'}`, marginX + 18, y + 48);
  if (isPurchaseDoc && doc.supplier_invoice_no) {
    ctx.fillText(`فاتورة المورد: ${doc.supplier_invoice_no}`, marginX + 18, y + 80);
  } else if (doc.due_date) {
    ctx.fillText(`الاستحقاق: ${formatDateAr(doc.due_date, lang)}`, marginX + 18, y + 80);
  }

  y += 140;

  // Items Table
  const cols = [
    { label: 'الصنف', w: 470 },
    { label: 'الكمية', w: 140 },
    { label: 'السعر', w: 220 },
    { label: 'الإجمالي', w: contentW - 470 - 140 - 220 },
  ];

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

  const displayLines = lines.slice(0, 18);
  displayLines.forEach((line, idx) => {
    const noteText = (line.note || '').trim();
    const rowH = noteText ? 62 : 42;
    ctx.fillStyle = idx % 2 === 0 ? palette.bg : palette.soft;
    ctx.fillRect(marginX, y, contentW, rowH);
    ctx.strokeStyle = palette.border;
    ctx.beginPath();
    ctx.moveTo(marginX, y + rowH);
    ctx.lineTo(W - marginX, y + rowH);
    ctx.stroke();

    const lineTotal = line.total ?? line.qty * line.price;
    const lineName = (line.name || line.itemName || line.itemId || '').trim() || 'صنف';
    const vals = [
      lineName,
      formatNum(line.qty, 0),
      formatMoney(line.price, curr, lang),
      formatMoney(lineTotal, curr, lang),
    ];
    ctx.fillStyle = palette.ink;
    ctx.font = '500 16px "IBM Plex Sans Arabic", sans-serif';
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

  if (lines.length === 0) {
    ctx.fillStyle = palette.muted;
    ctx.font = '400 17px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(doc.memo || 'مستند مالي بدون بنود أصناف', W - marginX - 12, y + 14);
    y += 46;
  } else if (lines.length > displayLines.length) {
    ctx.fillStyle = palette.muted;
    ctx.font = '500 15px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(`... بالإضافة إلى ${lines.length - displayLines.length} أصناف أخرى`, W - marginX - 12, y + 10);
    y += 34;
  }

  y += 26;

  // Totals Box + QR Code
  if (qrImg) {
    ctx.drawImage(qrImg, marginX, y, 165, 165);
    ctx.textAlign = 'center';
    ctx.fillStyle = palette.muted;
    ctx.font = '500 13px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText('رمز الفاتورة الإلكترونية (QR)', marginX + 82, y + 172);
  }

  const totW = 540;
  const totX = W - marginX - totW;
  const invDiscount = Number(doc.discount_amount || 0);
  const discLabel =
    doc.discount_type === 'percent' && Number(doc.discount_value || 0) > 0
      ? `الخصم (${formatNum(doc.discount_value || 0, 2)}%)`
      : 'الخصم';
  const summaryRows =
    invDiscount > 0
      ? [
          { label: 'المجموع قبل الخصم', val: formatMoney(Number(doc.sub_total || 0) + invDiscount, curr, lang), bold: false },
          { label: discLabel, val: `-${formatMoney(invDiscount, curr, lang)}`, bold: false },
          { label: 'الصافي بعد الخصم', val: formatMoney(doc.sub_total, curr, lang), bold: false },
          { label: `الضريبة (${formatNum(doc.tax_rate || 0, 0)}%)`, val: formatMoney(doc.tax_amount, curr, lang), bold: false },
          { label: 'الإجمالي النهائي', val: formatMoney(doc.total, curr, lang), bold: true },
          { label: 'المدفوع', val: formatMoney(doc.paid, curr, lang), bold: false },
          { label: 'المتبقي', val: formatMoney(doc.remaining, curr, lang), bold: true },
        ]
      : [
          { label: 'المجموع الفرعي', val: formatMoney(doc.sub_total, curr, lang), bold: false },
          { label: `الضريبة (${formatNum(doc.tax_rate || 0, 0)}%)`, val: formatMoney(doc.tax_amount, curr, lang), bold: false },
          { label: 'الإجمالي النهائي', val: formatMoney(doc.total, curr, lang), bold: true },
          { label: 'المدفوع', val: formatMoney(doc.paid, curr, lang), bold: false },
          { label: 'المتبقي', val: formatMoney(doc.remaining, curr, lang), bold: true },
        ];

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

  // Tafqeet & Notes
  ctx.textAlign = 'right';
  ctx.fillStyle = palette.ink;
  ctx.font = 'bold 17px "IBM Plex Sans Arabic", sans-serif';
  const tafqeetLines = wrapTextLines(ctx, `المبلغ كتابةً: ${tafqeetArabic(Number(doc.total || 0), curr)}`, contentW);
  tafqeetLines.forEach((tl) => {
    ctx.fillText(tl, W - marginX, y);
    y += 28;
  });

  const hasBankInfo = Boolean(settings.bankName || settings.bankAccountName || settings.bankAccountNo || settings.bankIban);
  if (hasBankInfo) {
    y += 16;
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
  if (doc.memo || footerText) {
    y += 10;
    ctx.fillStyle = palette.muted;
    ctx.font = '400 16px "IBM Plex Sans Arabic", sans-serif';
    const noteLines = wrapTextLines(ctx, doc.memo || footerText, contentW);
    noteLines.slice(0, 3).forEach((nl) => {
      ctx.fillText(nl, W - marginX, y);
      y += 24;
    });
  }

  // Stamp
  const signY = Math.min(1480, Math.max(y + 24, 1340));
  if (stampImg) ctx.drawImage(stampImg, W - marginX - 150, signY, 130, 130);

  saveCanvasPagesAsPdf([page.canvas], `ORVEX_${doc.code}.pdf`);
}
