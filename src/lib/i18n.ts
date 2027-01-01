import { CURRENCIES } from '../shared/catalog';

import { saveTextToDevice } from './nativeFiles';
export type Lang = 'ar' | 'en';
export type DateFormatPref = 'YYYY/MM/DD' | 'DD/MM/YYYY' | 'YYYY-MM-DD';
export type TimeFormatPref = '24h' | '12h';
export type DecimalPrecisionPref = 0 | 2 | 3;

let displayPrefs: {
  dateFormat: DateFormatPref;
  timeFormat: TimeFormatPref;
  decimalPrecision: DecimalPrecisionPref;
} = {
  dateFormat: 'YYYY/MM/DD',
  timeFormat: '24h',
  decimalPrecision: 2,
};

export function setDisplayPrefs(prefs: Partial<typeof displayPrefs>): void {
  displayPrefs = {
    dateFormat: prefs.dateFormat || displayPrefs.dateFormat,
    timeFormat: prefs.timeFormat || displayPrefs.timeFormat,
    decimalPrecision:
      prefs.decimalPrecision === 0 || prefs.decimalPrecision === 2 || prefs.decimalPrecision === 3
        ? prefs.decimalPrecision
        : displayPrefs.decimalPrecision,
  };
}

export function currencySymbol(currency = 'SAR', lang: Lang = 'ar'): string {
  const curr = CURRENCIES.find((c) => c.code === currency);
  if (curr) return lang === 'ar' ? curr.symbol : curr.code;
  return currency;
}

export function formatMoney(val: number | string | null | undefined, currency = 'SAR', lang: Lang = 'ar'): string {
  const num = Number(val ?? 0);
  const raw = Number.isFinite(num) ? num : 0;
  const safe = Math.abs(raw) < 0.005 ? 0 : raw;
  const dec = displayPrefs.decimalPrecision;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  }).format(safe);
  const sym = currencySymbol(currency, lang);
  return `${formatted} ${sym}`;
}

export function formatNum(val: number | string | null | undefined, decimals?: number): string {
  const num = Number(val ?? 0);
  const raw = Number.isFinite(num) ? num : 0;
  const safe = Math.abs(raw) < 0.0001 ? 0 : raw;
  const dec = decimals ?? displayPrefs.decimalPrecision;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  }).format(safe);
}

export function formatInt(val: number | string | null | undefined): string {
  const num = Math.round(Number(val ?? 0));
  const safe = Number.isFinite(num) && !Object.is(num, -0) ? num : 0;
  return new Intl.NumberFormat('en-US').format(safe);
}

export function formatDateAr(iso: string | null | undefined, lang: Lang = 'ar', withTime = false): string {
  if (!iso) return '—';
  const str = String(iso).trim();
  const datePart = str.slice(0, 10);
  const m = datePart.match(/^(\d{4})[-/](\d{2})[-/](\d{2})$/);
  if (!m) return str;
  const [, yyyy, mm, dd] = m;
  const base =
    displayPrefs.dateFormat === 'DD/MM/YYYY'
      ? `${dd}/${mm}/${yyyy}`
      : displayPrefs.dateFormat === 'YYYY-MM-DD'
        ? `${yyyy}-${mm}-${dd}`
        : `${yyyy}/${mm}/${dd}`;
  if (withTime && str.length >= 16 && (str[10] === 'T' || str[10] === ' ')) {
    const hhStr = str.slice(11, 13);
    const minStr = str.slice(14, 16);
    if (displayPrefs.timeFormat === '12h') {
      const h24 = Number(hhStr);
      const suffix = lang === 'ar' ? (h24 >= 12 ? 'م' : 'ص') : h24 >= 12 ? 'PM' : 'AM';
      const h12 = h24 % 12 || 12;
      return `${base} · ${String(h12).padStart(2, '0')}:${minStr} ${suffix}`;
    }
    return `${base} · ${hhStr}:${minStr}`;
  }
  return base;
}

export function formatNotificationText(text: string | null | undefined): string {
  if (!text) return '';
  return String(text)
    .replace(/\s*\[(?:DELAY|team-[a-z0-9_-]+|rep-[a-z0-9_-]+|id|ref|code|task|alert):?[^\]]*\]/gi, '')
    .replace(/\s*\[[a-z0-9_-]+:[a-z0-9_.:-]+\]/gi, '')
    .replace(/\bORV-\d{3}\b/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s*[-·:]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const DOC_KIND_LABELS: Record<string, { ar: string; en: string }> = {
  sale: { ar: 'فاتورة مبيعات', en: 'Sales Invoice' },
  pos: { ar: 'نقطة بيع POS', en: 'POS Receipt' },
  quote: { ar: 'عرض سعر', en: 'Quotation' },
  order: { ar: 'طلب شراء', en: 'Purchase Order' },
  purchase: { ar: 'فاتورة شراء', en: 'Purchase Invoice' },
  load: { ar: 'تحميل بضاعة عهدة', en: 'Goods Load' },
  receipt: { ar: 'سند قبض', en: 'Receipt Voucher' },
  payment: { ar: 'سند دفع', en: 'Payment Voucher' },
  transfer: { ar: 'تحويل حسابات', en: 'Account Transfer' },
  expense: { ar: 'سند مصروف', en: 'Expense Voucher' },
  custody_reinforce: { ar: 'تعزيز عهدة', en: 'Custody Reinforce' },
  custody_deliver: { ar: 'تسليم عهدة للإدارة', en: 'Custody Deliver' },
  sale_return: { ar: 'مرتجع مبيعات', en: 'Sales Return' },
  purchase_return: { ar: 'مرتجع مشتريات', en: 'Purchase Return' },
  stock_transfer: { ar: 'تحويل مخزني', en: 'Stock Transfer' },
  isolate: { ar: 'عزل تالف/منتهي', en: 'Damaged Isolation' },
  stocktake: { ar: 'تسوية جرد', en: 'Stocktake Adj.' },
  payroll: { ar: 'مسير رواتب', en: 'Payroll' },
  loan: { ar: 'سلفة موظف', en: 'Employee Loan' },
  asset_buy: { ar: 'شراء أصل ثابت', en: 'Asset Purchase' },
  depreciation: { ar: 'قيد إهلاك', en: 'Depreciation' },
  asset_disposal: { ar: 'تخارج أصل', en: 'Asset Disposal' },
  installment_payment: { ar: 'سداد قسط', en: 'Installment Payment' },
  shift_close: { ar: 'إغلاق وردية', en: 'Shift Close' },
  opening: { ar: 'رصيد افتتاحي', en: 'Opening Balance' },
  opening_stock: { ar: 'رصيد افتتاحي للمخزون', en: 'Opening Stock' },
  period_close: { ar: 'إقفال فترة', en: 'Period Close' },
  manual_journal: { ar: 'قيد يومية يدوي', en: 'Manual Journal' },
};

export function labelKind(kind: string, lang: Lang = 'ar'): string {
  return DOC_KIND_LABELS[kind]?.[lang] || kind;
}

export const EXPENSE_SOURCE_LABELS: Record<string, { ar: string; en: string }> = {
  custody: { ar: 'من العهدة النقدية', en: 'From Cash Custody' },
  cashbox: { ar: 'من الصندوق الرئيسي', en: 'From Main Cashbox' },
  cash: { ar: 'من الصندوق الرئيسي', en: 'From Cashbox' },
  bank: { ar: 'من الحساب البنكي', en: 'From Bank Account' },
  personal: { ar: 'مصروف شخصي (توثيق فقط)', en: 'Personal (Log Only)' },
  rep_paid: { ar: 'دفعه المندوب من جيبه (مستحق له)', en: 'Paid by Rep (Reimbursable)' },
};

export function getLocalToday(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getLocalDateOffset(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function labelPayMethod(method?: string | null): string {
  switch (method) {
    case 'cash':
      return 'نقدي';
    case 'bank':
      return 'تحويل';
    case 'card':
      return 'بطاقة';
    case 'credit':
      return 'آجل';
    case 'partial':
      return 'دفع جزئي';
    default:
      return method || 'نقدي';
  }
}

export function downloadFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  void saveTextToDevice(filename, content, mime, {
    title: filename,
    shareAfter: true,
  });
}

export function exportRowsCSV(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>): void {
  const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '\uFEFF' + [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  downloadFile(filename, csv, 'text/csv;charset=utf-8');
}

const ONES_AR = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
const TENS_AR = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS_AR = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];

function convertUnder1000(num: number): string {
  if (num === 0) return '';
  const parts: string[] = [];
  const h = Math.floor(num / 100);
  const remainder = num % 100;
  if (h > 0) parts.push(HUNDREDS_AR[h]);
  if (remainder > 0) {
    if (remainder < 20) {
      parts.push(ONES_AR[remainder]);
    } else {
      const o = remainder % 10;
      const t = Math.floor(remainder / 10);
      if (o > 0) {
        parts.push(`${ONES_AR[o]} و ${TENS_AR[t]}`);
      } else {
        parts.push(TENS_AR[t]);
      }
    }
  }
  return parts.join(' و ');
}

function numberToWordsAr(num: number): string {
  if (num === 0) return 'صفر';
  const parts: string[] = [];
  const millions = Math.floor(num / 1000000);
  const thousands = Math.floor((num % 1000000) / 1000);
  const units = num % 1000;

  if (millions > 0) {
    if (millions === 1) parts.push('مليون');
    else if (millions === 2) parts.push('مليونان');
    else if (millions >= 3 && millions <= 10) parts.push(`${convertUnder1000(millions)} ملايين`);
    else parts.push(`${convertUnder1000(millions)} مليون`);
  }
  if (thousands > 0) {
    if (thousands === 1) parts.push('ألف');
    else if (thousands === 2) parts.push('ألفان');
    else if (thousands >= 3 && thousands <= 10) parts.push(`${convertUnder1000(thousands)} آلاف`);
    else parts.push(`${convertUnder1000(thousands)} ألف`);
  }
  if (units > 0) {
    parts.push(convertUnder1000(units));
  }
  return parts.join(' و ');
}

export function tafqeetArabic(amount: number, currencyCode = 'SAR', customSubunit?: string): string {
  const safe = Math.max(0, Number(amount) || 0);
  const intPart = Math.floor(safe);
  const decPart = Math.round((safe - intPart) * 100);

  const currMap: Record<string, { main: string; sub: string }> = {
    SAR: { main: 'ريال', sub: 'هللة' },
    YER: { main: 'ريال', sub: 'فلس' },
    AED: { main: 'درهم', sub: 'فلس' },
    KWD: { main: 'دينار', sub: 'فلس' },
    BHD: { main: 'دينار', sub: 'فلس' },
    QAR: { main: 'ريال', sub: 'درهم' },
    OMR: { main: 'ريال', sub: 'بيسة' },
    EGP: { main: 'جنيه', sub: 'قرش' },
    JOD: { main: 'دينار', sub: 'قرش' },
    IQD: { main: 'دينار', sub: 'فلس' },
    USD: { main: 'دولار', sub: 'سنت' },
    EUR: { main: 'يورو', sub: 'سنت' },
  };

  const currInfo = currMap[currencyCode] || { main: currencyCode, sub: customSubunit || 'جزء' };
  const subName = customSubunit || currInfo.sub;

  const intWords = numberToWordsAr(intPart);
  const decWords = decPart > 0 ? numberToWordsAr(decPart) : '';

  if (intPart === 0 && decPart === 0) {
    return `فقط صفر ${currInfo.main} لا غير.`;
  }

  const parts: string[] = [];
  if (intPart > 0) {
    parts.push(`${intWords} ${currInfo.main}`);
  }
  if (decPart > 0) {
    parts.push(`${decWords} ${subName}`);
  }

  return `فقط ${parts.join(' و ')} لا غير.`;
}
