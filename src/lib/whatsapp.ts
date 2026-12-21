import type { DocRow, PartyRow } from './appTypes';
import { formatDateAr, formatMoney, formatNum, labelKind, type Lang } from './i18n';
import type { TenantSettings } from '../shared/types';

export function normalizeWhatsAppPhone(phone?: string | null, defaultCountryDial = '966'): string {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  let digits = raw.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) {
    digits = digits.slice(1);
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 10) {
    digits = `${defaultCountryDial}${digits.slice(1)}`;
  }
  return digits.replace(/\D/g, '');
}

export function inferCountryDialCode(country?: string): string {
  switch ((country || '').toUpperCase()) {
    case 'AE':
      return '971';
    case 'KW':
      return '965';
    case 'QA':
      return '974';
    case 'BH':
      return '973';
    case 'OM':
      return '968';
    case 'EG':
      return '20';
    case 'JO':
      return '962';
    case 'YE':
      return '967';
    case 'IQ':
      return '964';
    case 'SD':
      return '249';
    case 'MA':
      return '212';
    case 'DZ':
      return '213';
    case 'TN':
      return '216';
    case 'LY':
      return '218';
    case 'LB':
      return '961';
    default:
      return '966';
  }
}

export function buildWhatsAppUrl(phone: string | null | undefined, message: string, defaultDial = '966'): string {
  const normalized = normalizeWhatsAppPhone(phone, defaultDial);
  const encoded = encodeURIComponent(message);
  if (normalized.length >= 8) {
    return `https://wa.me/${normalized}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}

export function buildInvoiceWhatsAppText(
  doc: DocRow,
  settings: TenantSettings,
  party?: PartyRow | null,
  lang: Lang = 'ar',
): string {
  const curr = doc.currency || settings.currency || 'SAR';
  let lines: Array<{ name?: string; itemName?: string; itemId?: string; qty: number; price: number; total?: number }> = [];
  try {
    lines = JSON.parse(doc.lines_json || '[]');
  } catch {
    lines = [];
  }
  const kindTitle = labelKind(doc.kind, lang);
  const header = `${settings.commercialName || settings.name}\n${kindTitle} رقم: ${doc.code}`;
  const partyLine = party?.name || doc.party_name ? `العميل / الطرف: ${party?.name || doc.party_name}` : '';
  const dateLine = `التاريخ: ${formatDateAr(doc.date, lang)}`;
  const itemsText =
    lines.length > 0
      ? `\nالأصناف:\n${lines
          .slice(0, 10)
          .map((l, i) => `${i + 1}. ${l.name || l.itemName || l.itemId || 'صنف'} × ${formatNum(l.qty, 0)} = ${formatMoney(l.total ?? l.qty * l.price, curr, lang)}`)
          .join('\n')}${lines.length > 10 ? `\n... (+${lines.length - 10} أصناف أخرى)` : ''}`
      : '';

  const totals = [
    `الإجمالي: ${formatMoney(doc.total, curr, lang)}`,
    doc.paid > 0 ? `المدفوع: ${formatMoney(doc.paid, curr, lang)}` : '',
    doc.remaining > 0.01 ? `المتبقي: ${formatMoney(doc.remaining, curr, lang)}` : 'الحالة: مسددة بالكامل',
  ]
    .filter(Boolean)
    .join('\n');

  const bankLines = [
    settings.bankName ? `البنك: ${settings.bankName}` : '',
    settings.bankAccountName ? `المستفيد: ${settings.bankAccountName}` : '',
    settings.bankAccountNo ? `رقم الحساب: ${settings.bankAccountNo}` : '',
    settings.bankIban ? `الآيبان (IBAN): ${settings.bankIban}` : '',
  ].filter(Boolean);
  const bankFoot = bankLines.length > 0 ? `\nبيانات التحويل البنكي:\n${bankLines.join('\n')}` : '';

  const taxFoot = settings.taxNo ? `\nالرقم الضريبي: ${settings.taxNo}` : '';
  const phoneFoot = settings.phone ? `\nللتواصل: ${settings.phone}` : '';
  return [header, partyLine, dateLine, itemsText, '', totals, bankFoot, taxFoot, phoneFoot, '\nشكراً لتعاملكم معنا.']
    .filter((x) => x !== '')
    .join('\n');
}

export function buildStatementWhatsAppText(
  party: PartyRow,
  settings: TenantSettings,
  recentDocs: DocRow[],
  lang: Lang = 'ar',
): string {
  const curr = settings.currency || 'SAR';
  const kindWord = party.type === 'supplier' ? 'كشف حساب مورد' : 'كشف حساب عميل';
  const balLabel =
    party.type === 'supplier'
      ? party.balance > 0
        ? `رصيد مستحق للمورد: ${formatMoney(party.balance, curr, lang)}`
        : `الرصيد: ${formatMoney(party.balance, curr, lang)}`
      : party.balance > 0
        ? `الرصيد المستحق عليكم: ${formatMoney(party.balance, curr, lang)}`
        : `رصيد دائن لصالحكم: ${formatMoney(Math.abs(party.balance), curr, lang)}`;

  const lines = recentDocs.slice(0, 6).map((d) => {
    return `• ${formatDateAr(d.date, lang)} | ${labelKind(d.kind, lang)} (${d.code}) | ${formatMoney(d.total, d.currency || curr, lang)}`;
  });

  return [
    `${settings.commercialName || settings.name}`,
    `${kindWord}: ${party.name}${party.shop_name ? ` (${party.shop_name})` : ''}`,
    `التاريخ: ${formatDateAr(new Date().toISOString().slice(0, 10), lang)}`,
    balLabel,
    lines.length > 0 ? `\nآخر الحركات:\n${lines.join('\n')}` : '',
    settings.phone ? `\nللاستفسار: ${settings.phone}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildDebtReminderWhatsAppText(
  party: PartyRow,
  settings: TenantSettings,
  overdueDocs: DocRow[] = [],
  lang: Lang = 'ar',
): string {
  const curr = settings.currency || 'SAR';
  const company = settings.commercialName || settings.name;
  const overdueBlock =
    overdueDocs.length > 0
      ? `\nفواتير مستحقة:\n${overdueDocs
          .slice(0, 4)
          .map((d) => `• ${d.code} (${formatDateAr(d.due_date || d.date, lang)}): ${formatMoney(d.remaining, d.currency || curr, lang)}`)
          .join('\n')}`
      : '';

  return [
    `السلام عليكم ورحمة الله وبركاته،`,
    `الأخوة / ${party.name} المحترمون`,
    `نود تذكيركم بلطف بالرصيد المستحق لصالح ${company} بمبلغ: ${formatMoney(Math.max(0, party.balance), curr, lang)}.`,
    overdueBlock,
    `نرجو التكرم بالسداد أو إشعارنا عند التحويل.`,
    settings.phone ? `للتواصل: ${settings.phone}` : '',
    `مع خالص الشكر والتقدير.`,
  ]
    .filter(Boolean)
    .join('\n');
}
