import { GoogleGenAI } from '@google/genai';
import {
  getAccountBalance,
  getAgingBuckets,
  getBalanceSheet,
  getCustodySummary,
  getIncomeStatement,
  getStockOf,
  getTenantSettings,
  getTrialBalance,
} from './accounting.js';
import { branchFilterSql, canAccessWarehouseLoc, getUserWarehouseScopeIds, isBranchScopedRole, isFieldRepUser } from './authPolicy.js';
import { canPerm, db, r2, todayIso } from './db.js';
import type { UserSession } from '../src/shared/types.js';

const DEFAULT_ASSISTANT_MODEL = 'gemini-3.5-flash-lite';
function resolveAssistantModel(): string {
  const raw = (process.env.ORVEX_ASSISTANT_MODEL || process.env.GEMINI_ASSISTANT_MODEL || '').trim();
  return raw || DEFAULT_ASSISTANT_MODEL;
}
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BASE64_LEN = 2_400_000; // ~1.8 MB decoded binary

const SCREEN_GUIDE: Array<{ code: string; label: string; hint: string }> = [
  { code: 'ORV-007', label: 'لوحة التحكم', hint: 'الملخص اليومي والمؤشرات السريعة' },
  { code: 'ORV-010', label: 'مركز الإشعارات', hint: 'التنبيهات الذكية للمخزون والديون والاعتمادات' },
  { code: 'ORV-011', label: 'التقويم والمهام', hint: 'المهام اليومية والمواعيد' },
  { code: 'ORV-012', label: 'فواتير المبيعات', hint: 'قائمة فواتير البيع والبحث والتصفية' },
  { code: 'ORV-013', label: 'فاتورة بيع جديدة', hint: 'إصدار فاتورة مبيعات نقدية أو آجلة' },
  { code: 'ORV-019', label: 'عروض الأسعار', hint: 'إعداد عروض الأسعار للعملاء' },
  { code: 'ORV-021', label: 'مرتجع مبيعات', hint: 'تسجيل مرتجع مبيعات مرتبط بفاتورة' },
  { code: 'ORV-022', label: 'العملاء', hint: 'قائمة العملاء وأرصدتهم ومديونياتهم' },
  { code: 'ORV-023', label: 'إضافة عميل جديد', hint: 'إنشاء ملف عميل جديد' },
  { code: 'ORV-025', label: 'كشف حساب العميل', hint: 'حركة العميل المدين والدائن' },
  { code: 'ORV-026', label: 'سند قبض', hint: 'تحصيل دفعة من عميل' },
  { code: 'ORV-027', label: 'التحصيلات والمتأخرات', hint: 'متابعة التحصيل والفواتير المتأخرة' },
  { code: 'ORV-030', label: 'الموردون', hint: 'قائمة الموردين والمستحقات' },
  { code: 'ORV-033', label: 'كشف حساب المورد', hint: 'فواتير ومدفوعات المورد' },
  { code: 'ORV-034', label: 'سند دفع لمورد', hint: 'تسجيل دفعة لمورد' },
  { code: 'ORV-036', label: 'فواتير المشتريات', hint: 'سجل فواتير الشراء' },
  { code: 'ORV-037', label: 'فاتورة شراء جديدة', hint: 'تسجيل فاتورة مشتريات جديدة' },
  { code: 'ORV-039', label: 'مرتجع شراء', hint: 'إرجاع بضاعة للمورد' },
  { code: 'ORV-042', label: 'المنتجات والمخزون', hint: 'الأصناف والكميات والأسعار' },
  { code: 'ORV-046', label: 'المخازن والمستودعات', hint: 'أرصدة المخازن الرئيسية والفرعية' },
  { code: 'ORV-048', label: 'صرف وتحويل المخزون', hint: 'تحويل وصرف الأصناف بين المخازن' },
  { code: 'ORV-049', label: 'تنبيهات إعادة الطلب', hint: 'الأصناف التي وصلت للحد الأدنى' },
  { code: 'ORV-051', label: 'تقييم المخزون', hint: 'قيمة المخزون بالتكلفة المرجحة' },
  { code: 'ORV-052', label: 'محاضر الجرد', hint: 'الجرد الفعلي ومطابقة الكميات' },
  { code: 'ORV-058', label: 'العهدة التفصيلية', hint: 'النقدية والبضاعة والمصروفات في العهدة' },
  { code: 'ORV-063', label: 'اعتمادات العهدة', hint: 'اعتماد ورفض عمليات العهد' },
  { code: 'ORV-066', label: 'الإغلاق اليومي', hint: 'مطابقة النقد المتوقع مع الفعلي' },
  { code: 'ORV-067', label: 'سجل المصروفات', hint: 'عرض وتصفية المصروفات' },
  { code: 'ORV-068', label: 'إضافة مصروف', hint: 'تسجيل مصروف تشغيلي جديد' },
  { code: 'ORV-071', label: 'الصندوق والبنوك', hint: 'أرصدة الخزينة والصناديق والحسابات البنكية' },
  { code: 'ORV-077', label: 'حركة الشركة', hint: 'سجل جميع العمليات اليومية' },
  { code: 'ORV-078', label: 'سجل التدقيق', hint: 'تتبع التعديلات والاعتمادات' },
  { code: 'ORV-079', label: 'الموظفون', hint: 'إدارة ملفات الموظفين والرواتب' },
  { code: 'ORV-080', label: 'حسابات العمال والصلاحيات', hint: 'إضافة عمال وتحديد صلاحياتهم' },
  { code: 'ORV-083', label: 'الحضور والانصراف', hint: 'متابعة حضور الفريق اليومي' },
  { code: 'ORV-084', label: 'الرواتب والسلف', hint: 'الرواتب والسلف والخصومات' },
  { code: 'ORV-087', label: 'المحاسبة', hint: 'المركز المحاسبي وتوازن الدفاتر' },
  { code: 'ORV-089', label: 'إضافة قيد يومية', hint: 'إنشاء قيد محاسبي يدوي' },
  { code: 'ORV-092', label: 'ميزان المراجعة', hint: 'إجمالي المدين والدائن والأرصدة' },
  { code: 'ORV-093', label: 'قائمة الدخل', hint: 'الإيرادات والتكاليف وصافي الربح' },
  { code: 'ORV-094', label: 'المركز المالي والضريبة', hint: 'الأصول والالتزامات وضريبة القيمة المضافة' },
  { code: 'ORV-098', label: 'مركز التقارير', hint: 'تقارير المبيعات والأرباح والمخزون والديون' },
  { code: 'ORV-100', label: 'أعمار الديون', hint: 'تحليل الديون المتأخرة والتحصيلات' },
  { code: 'ORV-109', label: 'الأهداف والعمولات', hint: 'أهداف المبيعات والتحصيل ونسب الإنجاز' },
  { code: 'ORV-110', label: 'الإعدادات العامة', hint: 'بيانات المنشأة والحساب البنكي والقواعد' },
  { code: 'ORV-112', label: 'إعدادات الضرائب', hint: 'الرقم الضريبي ونسبة الضريبة' },
  { code: 'ORV-117', label: 'النسخ الاحتياطي', hint: 'أخذ نسخة احتياطية واستعادتها' },
  { code: 'ORV-119', label: 'المزامنة دون اتصال', hint: 'طابور العمليات المحلية والمزامنة' },
  { code: 'ORV-142', label: 'فحص الأسعار السريع', hint: 'البحث عن سعر وتوفر صنف فوراً' },
  { code: 'ORV-144', label: 'إعدادات الطابعة', hint: 'ضبط الطابعة الحرارية واختبار الطباعة' },
  { code: 'ORV-147', label: 'العمليات المتكررة', hint: 'جدولة الفواتير والمصروفات الدورية' },
];

export interface AssistantAction {
  label: string;
  screen: string;
  params?: Record<string, string>;
}

export interface AssistantSourceLink {
  id: string;
  label: string;
  screen: string;
  params?: Record<string, string>;
  value?: string;
  kind: 'doc' | 'party' | 'report' | 'item';
}

export interface AssistantDraftExpense {
  type: 'expense';
  title: string;
  amount: number;
  expenseItem: string;
  source: 'cash' | 'bank' | 'custody' | 'rep_paid' | 'personal';
  date: string;
  memo: string;
  note?: string;
}

export interface AssistantDraftReceipt {
  type: 'receipt';
  title: string;
  partyId: string;
  partyName: string;
  amount: number;
  payMethod: 'cash' | 'bank';
  date: string;
  memo: string;
  note?: string;
}

export interface AssistantDraftSaleLine {
  itemId: string;
  itemName: string;
  qty: number;
  price: number;
  unitName: string;
  unitFactor: number;
  loc: string;
}

export interface AssistantDraftSale {
  type: 'sale';
  title: string;
  partyId: string | null;
  partyName: string;
  payMethod: 'cash' | 'bank' | 'credit';
  date: string;
  memo: string;
  taxMode: 'exclusive' | 'inclusive';
  lines: AssistantDraftSaleLine[];
  estimatedTotal: number;
  note?: string;
}

export interface AssistantDraftPurchaseLine {
  itemId: string | null;
  itemName: string;
  isNewItem: boolean;
  qty: number;
  price: number;
  unitName: string;
  unitFactor: number;
  loc: string;
}

export interface AssistantDraftPurchase {
  type: 'purchase';
  title: string;
  partyId: string | null;
  partyName: string;
  invoiceNumber?: string;
  payMethod: 'cash' | 'bank' | 'credit';
  date: string;
  memo: string;
  taxMode: 'exclusive' | 'inclusive';
  lines: AssistantDraftPurchaseLine[];
  subtotal: number;
  taxAmount: number;
  estimatedTotal: number;
  note?: string;
}

export interface AssistantDraftScanArchive {
  type: 'scan_archive';
  title: string;
  category: 'archive' | 'sale' | 'purchase' | 'expense' | 'inventory';
  vendorOrParty: string;
  invoiceNumber: string;
  date: string;
  subtotal: number;
  taxAmount: number;
  total: number;
  memo: string;
  itemsSummary: Array<{ name: string; qty: number; price: number }>;
  note?: string;
}

export interface AssistantDraftTask {
  type: 'task';
  title: string;
  taskTitle: string;
  date: string;
  note?: string;
}

export type AssistantDraft =
  | AssistantDraftExpense
  | AssistantDraftReceipt
  | AssistantDraftSale
  | AssistantDraftPurchase
  | AssistantDraftScanArchive
  | AssistantDraftTask;

export interface AssistantWhatsAppAction {
  label: string;
  customerName: string;
  phone: string;
  text: string;
}

export interface AssistantChatResult {
  reply: string;
  details?: string;
  actions: AssistantAction[];
  sources: AssistantSourceLink[];
  drafts: AssistantDraft[];
  whatsappActions: AssistantWhatsAppAction[];
}

interface HistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

interface PartyRef {
  id: string;
  type: string;
  name: string;
  phone: string;
  balance: number;
}

interface ItemRef {
  id: string;
  name: string;
  sku: string;
  unitName: string;
  price: number;
  cost: number;
  isService: boolean;
}

const ASSISTANT_TIMEOUT_MS = 20_000;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error('مفتاح خدمة الذكاء الاصطناعي غير مضبوط حالياً على الخادم. يرجى إضافته من إعدادات المشروع (Settings > Secrets).') as Error & { status?: number };
    err.status = 503;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: ASSISTANT_TIMEOUT_MS,
      retryOptions: { attempts: 1 },
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

function normalizeDigits(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/٬/g, '');
}

function parseLocalizedNumber(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  const cleaned = normalizeDigits(raw)
    .replace(/[,_\s]/g, '')
    .replace(/[^\d.\-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.') return NaN;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

function sanitizeIsoDate(raw: unknown, fallback: string): string {
  const s = normalizeDigits(raw).trim().replace(/[/.]/g, '-');
  const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymd) {
    const [, y, m, d] = ymd;
    const mn = Number(m);
    const dn = Number(d);
    if (mn >= 1 && mn <= 12 && dn >= 1 && dn <= 31) {
      return `${y}-${String(mn).padStart(2, '0')}-${String(dn).padStart(2, '0')}`;
    }
  }
  const dmy = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})/);
  if (dmy) {
    const [, d, m, y] = dmy;
    const mn = Number(m);
    const dn = Number(d);
    if (mn >= 1 && mn <= 12 && dn >= 1 && dn <= 31) {
      return `${y}-${String(mn).padStart(2, '0')}-${String(dn).padStart(2, '0')}`;
    }
  }
  return fallback;
}

function checkInvoiceTotalsMismatch(opts: {
  linesSum: number;
  subtotal: number;
  taxAmount: number;
  total: number;
  taxMode?: 'exclusive' | 'inclusive';
}): string | null {
  const tol = 0.05;
  const linesSum = r2(opts.linesSum || 0);
  const subtotal = r2(opts.subtotal || 0);
  const tax = r2(opts.taxAmount || 0);
  const total = r2(opts.total || 0);
  const issues: string[] = [];

  if (linesSum > 0 && subtotal > 0) {
    const linesMatchSub = Math.abs(linesSum - subtotal) <= tol;
    const linesMatchTotal = opts.taxMode === 'inclusive' && total > 0 && Math.abs(linesSum - total) <= tol;
    if (!linesMatchSub && !linesMatchTotal) {
      issues.push(`مجموع الأصناف (${linesSum.toFixed(2)}) لا يساوي المجموع الفرعي (${subtotal.toFixed(2)})`);
    }
  }

  if (subtotal > 0 && total > 0) {
    const expectedTotal = r2(subtotal + tax);
    const matchWithTax = Math.abs(expectedTotal - total) <= tol;
    const matchInclusive = opts.taxMode === 'inclusive' && Math.abs(subtotal - total) <= tol;
    if (!matchWithTax && !matchInclusive) {
      issues.push(`المجموع الفرعي + الضريبة (${expectedTotal.toFixed(2)}) لا يساوي الإجمالي (${total.toFixed(2)})`);
    }
  } else if (linesSum > 0 && total > 0) {
    const expectedWithTax = r2(linesSum + tax);
    if (Math.abs(expectedWithTax - total) > tol && Math.abs(linesSum - total) > tol) {
      issues.push(`مجموع الأصناف + الضريبة (${expectedWithTax.toFixed(2)}) لا يساوي الإجمالي (${total.toFixed(2)})`);
    }
  }

  if (issues.length === 0) return null;
  return `تنبيه عدم تطابق الأرقام: ${issues.join('، ')}. يرجى المراجعة قبل الاعتماد.`;
}

function sanitizePhoneDigits(raw: string): string {
  const digits = normalizeDigits(raw).replace(/\D+/g, '');
  if (!digits || digits.length < 8 || digits.length > 15) return '';
  // Normalize common Saudi local format 05xxxxxxxx -> 9665xxxxxxxx
  if (digits.length === 10 && digits.startsWith('05')) {
    return `966${digits.slice(1)}`;
  }
  if (digits.length === 9 && digits.startsWith('5')) {
    return `966${digits}`;
  }
  return digits;
}

function parseImagePayload(raw: unknown): { mimeType: string; data: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const img = raw as { mimeType?: unknown; data?: unknown };
  const mimeType = String(img.mimeType || '').trim().toLowerCase();
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
    const err = new Error('صيغة الصورة غير مدعومة. يرجى استخدام JPEG أو PNG أو WEBP.') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  let data = String(img.data || '').trim();
  const dataUrlPrefix = /^data:image\/[a-z0-9.+-]+;base64,/i;
  if (dataUrlPrefix.test(data)) {
    data = data.replace(dataUrlPrefix, '');
  }
  data = data.replace(/\s+/g, '');
  if (!data || data.length > MAX_IMAGE_BASE64_LEN) {
    const err = new Error('حجم الصورة كبير جداً. يرجى اختيار صورة أوضح وأصغر حجماً.') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(data)) {
    const err = new Error('بيانات الصورة غير صالحة.') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  return { mimeType, data };
}

function normalizeArText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

function detectRequestedPeriod(query: string, today: string): { label: string; from: string; to: string } | null {
  const q = normalizeArText(query);
  if (!q) return null;
  const isoMatch = query.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    return { label: isoMatch[1], from: isoMatch[1], to: isoMatch[1] };
  }
  const monthMatch = query.match(/\b(\d{4}-\d{2})\b/);
  if (monthMatch) {
    const [y, m] = monthMatch[1].split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { label: `شهر ${monthMatch[1]}`, from: `${monthMatch[1]}-01`, to: `${monthMatch[1]}-${String(lastDay).padStart(2, '0')}` };
  }
  if (/امس|البارحه|البارح/.test(q)) {
    const yest = addDaysIso(today, -1);
    return { label: 'أمس', from: yest, to: yest };
  }
  if (/الشهر الماضي|الشهر اللي فات|الشهر السابق|اخر شهر/.test(q)) {
    const [y, m] = today.split('-').map(Number);
    const prevStart = new Date(Date.UTC(y, m - 2, 1));
    const prevEnd = new Date(Date.UTC(y, m - 1, 0));
    return { label: 'الشهر الماضي', from: prevStart.toISOString().slice(0, 10), to: prevEnd.toISOString().slice(0, 10) };
  }
  if (/هذا الشهر|الشهر الحالي|الشهر هذا|هالشهر|ذا الشهر|ذي الشهر/.test(q)) {
    const monthPrefix = today.slice(0, 7);
    const [y, m] = monthPrefix.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { label: 'هذا الشهر', from: `${monthPrefix}-01`, to: `${monthPrefix}-${String(lastDay).padStart(2, '0')}` };
  }
  if (/هذا الاسبوع|الاسبوع هذا|الاسبوع الحالي|اخر 7 ايام|اخر سبعه ايام/.test(q)) {
    return { label: 'آخر 7 أيام', from: addDaysIso(today, -6), to: today };
  }
  if (/هذه السنه|السنه الحاليه|هذي السنه|العام الحالي|ذي السنه/.test(q)) {
    const y = today.slice(0, 4);
    return { label: `سنة ${y}`, from: `${y}-01-01`, to: `${y}-12-31` };
  }
  if (/السنه الماضيه|العام الماضي|السنه اللي فاتت/.test(q)) {
    const py = Number(today.slice(0, 4)) - 1;
    return { label: `سنة ${py}`, from: `${py}-01-01`, to: `${py}-12-31` };
  }
  if (/(?:^|\s)(اليوم|هاليوم|ذا اليوم)(?:\s|$)/.test(q)) {
    return { label: 'اليوم', from: today, to: today };
  }
  return null;
}

function formatMoneyForSource(val: number, currency: string): string {
  const n = r2(val);
  return `${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

function docKindLabelAr(kind: string): string {
  switch (kind) {
    case 'sale': return 'فاتورة بيع';
    case 'sale_return': return 'مرتجع بيع';
    case 'purchase': return 'فاتورة شراء';
    case 'purchase_return': return 'مرتجع شراء';
    case 'expense': return 'مصروف';
    case 'receipt': return 'سند قبض';
    case 'payment': return 'سند صرف';
    default: return 'مستند';
  }
}

export function buildBusinessContext(u: UserSession, userQuery = '') {
  const tId = u.tenantId;
  const today = todayIso();
  const settings = getTenantSettings(tId);
  const currency = settings.currency || 'SAR';
  const canView = (code: string) => canPerm(u.perms, code, 'view');
  const canAdd = (code: string) => canPerm(u.perms, code, 'add');
  const bf = branchFilterSql('branch_id', u);
  const scopedBranch = isBranchScopedRole(u);
  const scopedWh = getUserWarehouseScopeIds(u);
  const isFieldRep = isFieldRepUser(u);
  const canViewCost = u.roleKey === 'owner' || u.roleKey === 'accountant' || (!isFieldRep && (canView('ORV-051') || canView('ORV-093')));
  const permittedScreens = SCREEN_GUIDE.filter((s) => canView(s.code));
  const normQuery = normalizeArText(userQuery);
  const queryTokens = normQuery.split(' ').filter((w) => w.length >= 2);

  const allowedDraftKinds: string[] = [];
  const canAddNewItem = u.roleKey !== 'platform' && canAdd('ORV-043');
  if (u.roleKey !== 'platform') {
    allowedDraftKinds.push('scan_archive');
    if (canAdd('ORV-068')) allowedDraftKinds.push('expense');
    if (canAdd('ORV-026')) allowedDraftKinds.push('receipt');
    if (canAdd('ORV-013')) allowedDraftKinds.push('sale');
    if (canAdd('ORV-037')) allowedDraftKinds.push('purchase');
    if (canAdd('ORV-011')) allowedDraftKinds.push('task');
  }

  const partyById = new Map<string, PartyRef>();
  const itemById = new Map<string, ItemRef>();
  const phoneByNormalized = new Map<string, { phone: string; name: string }>();
  const sourceRegistry = new Map<string, AssistantSourceLink>();
  const autoSourceIds: string[] = [];
  const unauthorizedTopics: string[] = [];

  const registerSource = (src: AssistantSourceLink, isAuto = false) => {
    if (!sourceRegistry.has(src.id)) {
      sourceRegistry.set(src.id, src);
    }
    if (isAuto && !autoSourceIds.includes(src.id)) {
      autoSourceIds.push(src.id);
    }
  };

  const docScreenForKind = (kind: string, docId: string): { screen: string; params?: Record<string, string> } | null => {
    if (canView('ORV-016')) return { screen: 'ORV-016', params: { docId } };
    if ((kind === 'sale' || kind === 'sale_return') && canView('ORV-012')) return { screen: 'ORV-012' };
    if ((kind === 'purchase' || kind === 'purchase_return') && canView('ORV-036')) return { screen: 'ORV-036' };
    if (kind === 'expense' && canView('ORV-067')) return { screen: 'ORV-067' };
    if (kind === 'receipt' && (canView('ORV-026') || canView('ORV-027'))) return { screen: 'ORV-027' };
    if (kind === 'payment' && (canView('ORV-034') || canView('ORV-030'))) return { screen: 'ORV-030' };
    return null;
  };

  const warehouses = (db
    .prepare('SELECT id, name, kind FROM warehouses WHERE tenant_id = ?')
    .all(tId) as Array<{ id: string; name: string; kind: string }>)
    .filter((w) => canAccessWarehouseLoc(w.id, u));
  const defaultWarehouse = warehouses[0] || null;

  const summary: Record<string, unknown> = {
    today,
    companyName: settings.name,
    currency,
    taxEnabled: Boolean(settings.taxEnabled),
    taxRate: Number(settings.taxRate || 15),
    taxMode: settings.taxMode || 'exclusive',
    operationMode: settings.operationMode,
    userName: u.name,
    userRole: u.roleName,
    isFieldRep,
    canAddNewItem,
    allowRepExpenseFromCustody: settings.allowRepExpenseFromCustody !== false,
    allowedDraftKinds,
    calculationNote: 'جميع المجاميع والأرصدة والعدادات محسوبة بدقة من كامل قاعدة البيانات في SQL بدون اقتطاع.',
  };

  // Financial statements / cash boxes (strictly tenant-wide users only; zero row limit)
  if (!scopedBranch && !isFieldRep) {
    if (canView('ORV-087') || canView('ORV-093') || canView('ORV-094')) {
      const bs = getBalanceSheet(tId);
      const inc = getIncomeStatement(tId);
      const todayInc = getIncomeStatement(tId, today, today);
      const tb = getTrialBalance(tId);
      const vatNetDue = r2(bs.taxOut - bs.taxIn);
      const totalCashAndBanks = r2(bs.cash + bs.bank);
      summary.treasuryAndFinance = {
        cashBox: bs.cash,
        bankBalance: bs.bank,
        custodyCash: bs.custodyCash,
        totalCashAndBanks,
        receivablesAR: bs.ar,
        payablesAP: bs.ap,
        inventoryValue: bs.inv,
        netSales: inc.netSales,
        salesReturns: inc.returns,
        cogs: inc.cogs,
        grossProfit: inc.grossProfit,
        operatingExpenses: inc.opex,
        netProfit: inc.profit,
        todayNetProfit: todayInc.profit,
        todayNetSales: todayInc.netSales,
        todayOpex: todayInc.opex,
        vatOutput: bs.taxOut,
        vatInput: bs.taxIn,
        vatNetDue,
        trialBalanceBalanced: tb.balanced,
        trialBalanceDiff: tb.diff,
        sources: {
          treasury: canView('ORV-071') ? 'report:ORV-071' : 'report:ORV-094',
          income: canView('ORV-093') ? 'report:ORV-093' : 'report:ORV-087',
          balanceSheetAndVat: canView('ORV-094') ? 'report:ORV-094' : 'report:ORV-087',
          trialBalance: canView('ORV-092') ? 'report:ORV-092' : 'report:ORV-087',
        },
      };
      if (canView('ORV-071')) {
        registerSource({ id: 'report:ORV-071', label: 'الصندوق والبنوك', screen: 'ORV-071', value: formatMoneyForSource(totalCashAndBanks, currency), kind: 'report' });
      }
      if (canView('ORV-093')) {
        const reqPeriodForLabel = detectRequestedPeriod(userQuery, today);
        if (reqPeriodForLabel && !(reqPeriodForLabel.from === today && reqPeriodForLabel.to === today)) {
          const pInc = getIncomeStatement(tId, reqPeriodForLabel.from, reqPeriodForLabel.to);
          summary.requestedPeriodIncome = {
            label: reqPeriodForLabel.label,
            from: reqPeriodForLabel.from,
            to: reqPeriodForLabel.to,
            netSales: pInc.netSales,
            cogs: pInc.cogs,
            grossProfit: pInc.grossProfit,
            opex: pInc.opex,
            netProfit: pInc.profit,
          };
          registerSource({ id: 'report:ORV-093', label: `قائمة الدخل (${reqPeriodForLabel.label})`, screen: 'ORV-093', value: formatMoneyForSource(pInc.profit, currency), kind: 'report' });
        } else {
          registerSource({ id: 'report:ORV-093', label: 'قائمة الدخل (صافي ربح اليوم)', screen: 'ORV-093', value: formatMoneyForSource(todayInc.profit, currency), kind: 'report' });
        }
      }
      if (canView('ORV-094')) {
        registerSource({ id: 'report:ORV-094', label: 'المركز المالي والضريبة', screen: 'ORV-094', value: formatMoneyForSource(vatNetDue, currency), kind: 'report' });
      }
      if (canView('ORV-092')) {
        registerSource({ id: 'report:ORV-092', label: 'ميزان المراجعة', screen: 'ORV-092', value: tb.balanced ? 'متوازن' : formatMoneyForSource(tb.diff, currency), kind: 'report' });
      }
      if (canView('ORV-087')) {
        registerSource({ id: 'report:ORV-087', label: 'المركز المحاسبي', screen: 'ORV-087', kind: 'report' });
      }
    } else if (canView('ORV-071')) {
      const cashBox = getAccountBalance(tId, '1000');
      const bankBalance = getAccountBalance(tId, '1010');
      summary.treasuryAndFinance = {
        cashBox,
        bankBalance,
        totalCashAndBanks: r2(cashBox + bankBalance),
        sources: { treasury: 'report:ORV-071' },
      };
      registerSource({ id: 'report:ORV-071', label: 'الصندوق والبنوك', screen: 'ORV-071', value: formatMoneyForSource(r2(cashBox + bankBalance), currency), kind: 'report' });
      unauthorizedTopics.push('قائمة الدخل والأرباح والمركز المالي والضريبة وميزان المراجعة');
    } else {
      unauthorizedTopics.push('التقارير المالية والأرباح والضريبة والصندوق والبنك');
    }
  } else {
    unauthorizedTopics.push('التقارير المالية والأرباح وأرصدة الصندوق والبنك وأعمار الديون على مستوى المنشأة');
  }

  // Customers & Suppliers — SINGLE-PASS journal balances across ALL parties (NO LIMIT 100!)
  const canSeeCustomers = canView('ORV-022') || canView('ORV-025') || canView('ORV-027') || canAdd('ORV-013') || canAdd('ORV-026');
  const canSeeCustomerBal = canView('ORV-022') || canView('ORV-025') || canView('ORV-027') || canAdd('ORV-026');
  const canSeeCustomerPhone = canView('ORV-022') || canView('ORV-027') || canAdd('ORV-026');
  const canSeeSuppliers = canView('ORV-030') || canView('ORV-033') || canView('ORV-036') || canAdd('ORV-037') || canAdd('ORV-034');
  const canSeeSupplierBal = canView('ORV-030') || canView('ORV-033') || canAdd('ORV-034');
  if (!canSeeCustomers) unauthorizedTopics.push('العملاء وأرصدتهم');
  if (!canSeeSuppliers) unauthorizedTopics.push('الموردون ومستحقاتهم');

  const arByParty = new Map<string, number>();
  const apByParty = new Map<string, number>();
  if (canSeeCustomerBal || canSeeSupplierBal) {
    const arAcc = `${tId}-1100`;
    const apAcc = `${tId}-2000`;
    const jRows = db.prepare('SELECT lines_json FROM journals WHERE tenant_id = ?').all(tId) as Array<{ lines_json: string }>;
    for (const jr of jRows) {
      let lines: Array<{ acc: string; debit: number; credit: number; partyId?: string | null }> = [];
      try {
        lines = JSON.parse(jr.lines_json) as Array<{ acc: string; debit: number; credit: number; partyId?: string | null }>;
      } catch {
        continue;
      }
      for (const l of lines) {
        if (!l.partyId) continue;
        if (canSeeCustomerBal && l.acc === arAcc) {
          arByParty.set(l.partyId, r2((arByParty.get(l.partyId) || 0) + (l.debit || 0) - (l.credit || 0)));
        } else if (canSeeSupplierBal && l.acc === apAcc) {
          apByParty.set(l.partyId, r2((apByParty.get(l.partyId) || 0) + (l.credit || 0) - (l.debit || 0)));
        }
      }
    }
  }

  if (canSeeCustomers || canSeeSuppliers) {
    const repPartyClause = isFieldRep ? ' AND (rep_id = ? OR rep_id IS NULL)' : '';
    const repPartyParams = isFieldRep ? [u.repId] : [];
    const pRows = db
      .prepare(
        `SELECT id, type, name, phone, credit_limit
         FROM parties
         WHERE tenant_id = ? AND active = 1 ${bf.clause} ${repPartyClause}
         ORDER BY name ASC`,
      )
      .all(tId, ...bf.params, ...repPartyParams) as Array<{ id: string; type: string; name: string; phone: string; credit_limit: number }>;

    const allCustomers: Array<{ id: string; name: string; balance: number; creditLimit: number; normPhone: string }> = [];
    const allSuppliers: Array<{ id: string; name: string; balance: number; normPhone: string }> = [];
    let totalCustomerReceivables = 0;
    let customersWithBalanceCount = 0;
    let totalSupplierPayables = 0;
    let suppliersWithBalanceCount = 0;

    for (const p of pRows) {
      if (p.type === 'customer' && !canSeeCustomers) continue;
      if (p.type === 'supplier' && !canSeeSuppliers) continue;
      const bal = p.type === 'customer'
        ? (canSeeCustomerBal ? r2(arByParty.get(p.id) || 0) : 0)
        : (canSeeSupplierBal ? r2(apByParty.get(p.id) || 0) : 0);
      const normPhone = sanitizePhoneDigits(p.phone || '');
      partyById.set(p.id, {
        id: p.id,
        type: p.type,
        name: p.name,
        phone: p.type === 'customer' && canSeeCustomerPhone ? (p.phone || '') : '',
        balance: bal,
      });
      if (normPhone && p.type === 'customer' && canSeeCustomerPhone) {
        phoneByNormalized.set(normPhone, { phone: normPhone, name: p.name });
      }
      if (p.type === 'customer') {
        totalCustomerReceivables = r2(totalCustomerReceivables + bal);
        if (Math.abs(bal) > 0.01) customersWithBalanceCount++;
        allCustomers.push({ id: p.id, name: p.name, balance: bal, creditLimit: r2(p.credit_limit || 0), normPhone });
      } else if (p.type === 'supplier') {
        totalSupplierPayables = r2(totalSupplierPayables + bal);
        if (Math.abs(bal) > 0.01) suppliersWithBalanceCount++;
        allSuppliers.push({ id: p.id, name: p.name, balance: bal, normPhone });
      }
    }

    const STOP_WORDS = new Set(['عميل', 'العميل', 'مورد', 'المورد', 'صنف', 'الصنف', 'منتج', 'المنتج', 'فاتوره', 'الفاتوره', 'مؤسسه', 'شركه', 'محل', 'متجر', 'اعطني', 'تفاصيل', 'رصيد', 'حساب', 'كم', 'عند', 'على', 'الي', 'من', 'في', 'عن', 'هذا', 'هذه', 'اللي', 'ايش', 'وش', 'شو', 'وين', 'هل', 'لي', 'له']);
    const meaningfulTokens = queryTokens.filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
    const scorePartyMatch = (name: string, phone: string) => {
      if (!normQuery) return 0;
      const nn = normalizeArText(name);
      if (nn.length >= 2 && normQuery.includes(nn)) return 100 + nn.length;
      if (phone && phone.length >= 7 && normQuery.replace(/\D+/g, '').includes(phone.slice(-7))) return 90;
      let score = 0;
      for (const tok of meaningfulTokens) {
        if (tok.length >= 3 && nn.includes(tok)) score += 10 + tok.length;
      }
      return score;
    };

    if (canSeeCustomers) {
      const matchedCusts = allCustomers
        .map((c) => ({ c, score: scorePartyMatch(c.name, c.normPhone) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.c);
      const topCusts = [...allCustomers].sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance)).slice(0, 15);
      const mergedCusts = new Map<string, typeof allCustomers[number]>();
      for (const c of [...matchedCusts.slice(0, 12), ...topCusts]) mergedCusts.set(c.id, c);

      summary.customersSummary = {
        totalCount: allCustomers.length,
        withBalanceCount: customersWithBalanceCount,
        ...(canSeeCustomerBal ? { totalReceivables: totalCustomerReceivables } : {}),
        sourceId: canView('ORV-022') ? 'report:ORV-022' : undefined,
      };
      if (canView('ORV-022')) {
        registerSource({ id: 'report:ORV-022', label: 'قائمة العملاء', screen: 'ORV-022', value: canSeeCustomerBal ? formatMoneyForSource(totalCustomerReceivables, currency) : `${allCustomers.length} عميل`, kind: 'report' });
      }

      const fmtCust = (c: typeof allCustomers[number], isMatched: boolean) => {
        const srcId = `party:${c.id}`;
        if (canView('ORV-025') || canView('ORV-022')) {
          registerSource({
            id: srcId,
            label: `كشف عميل: ${c.name}`,
            screen: canView('ORV-025') ? 'ORV-025' : 'ORV-022',
            params: canView('ORV-025') ? { partyId: c.id } : undefined,
            value: canSeeCustomerBal ? formatMoneyForSource(c.balance, currency) : undefined,
            kind: 'party',
          }, isMatched);
        }
        return {
          id: c.id,
          name: c.name,
          ...(canSeeCustomerBal ? { balanceOwedByCustomer: c.balance, creditLimit: c.creditLimit } : {}),
          ...(canSeeCustomerPhone && c.normPhone ? { phone: c.normPhone } : {}),
          sourceId: sourceRegistry.has(srcId) ? srcId : undefined,
        };
      };
      const matchedIds = new Set(matchedCusts.map((c) => c.id));
      summary.customers = Array.from(mergedCusts.values()).map((c) => fmtCust(c, matchedIds.has(c.id)));
      if (matchedCusts.length > 0) {
        summary.matchedCustomers = matchedCusts.slice(0, 12).map((c) => fmtCust(c, true));
      }
    }

    if (canSeeSuppliers) {
      const matchedSups = allSuppliers
        .map((s) => ({ s, score: scorePartyMatch(s.name, s.normPhone) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.s);
      const topSups = [...allSuppliers].sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance)).slice(0, 15);
      const mergedSups = new Map<string, typeof allSuppliers[number]>();
      for (const s of [...matchedSups.slice(0, 12), ...topSups]) mergedSups.set(s.id, s);

      summary.suppliersSummary = {
        totalCount: allSuppliers.length,
        withBalanceCount: suppliersWithBalanceCount,
        ...(canSeeSupplierBal ? { totalPayables: totalSupplierPayables } : {}),
        sourceId: canView('ORV-030') ? 'report:ORV-030' : undefined,
      };
      if (canView('ORV-030')) {
        registerSource({ id: 'report:ORV-030', label: 'قائمة الموردين', screen: 'ORV-030', value: canSeeSupplierBal ? formatMoneyForSource(totalSupplierPayables, currency) : `${allSuppliers.length} مورد`, kind: 'report' });
      }

      const fmtSup = (s: typeof allSuppliers[number], isMatched: boolean) => {
        const srcId = `party:${s.id}`;
        if (canView('ORV-033') || canView('ORV-030')) {
          registerSource({
            id: srcId,
            label: `كشف مورد: ${s.name}`,
            screen: canView('ORV-033') ? 'ORV-033' : 'ORV-030',
            params: canView('ORV-033') ? { partyId: s.id } : undefined,
            value: canSeeSupplierBal ? formatMoneyForSource(s.balance, currency) : undefined,
            kind: 'party',
          }, isMatched);
        }
        return {
          id: s.id,
          name: s.name,
          ...(canSeeSupplierBal ? { balanceOwedToSupplier: s.balance } : {}),
          ...(s.normPhone && (canView('ORV-030') || canView('ORV-033')) ? { phone: s.normPhone } : {}),
          sourceId: sourceRegistry.has(srcId) ? srcId : undefined,
        };
      };
      const matchedIds = new Set(matchedSups.map((s) => s.id));
      summary.suppliers = Array.from(mergedSups.values()).map((s) => fmtSup(s, matchedIds.has(s.id)));
      if (matchedSups.length > 0) {
        summary.matchedSuppliers = matchedSups.slice(0, 12).map((s) => fmtSup(s, true));
      }
    }
  }

  // Docs aggregates — 100% SQL across ALL posted documents (NO LIMIT 300!)
  const anomalies: Array<Record<string, unknown>> = [];
  const allowedDocKinds: string[] = [];
  if (canView('ORV-012')) allowedDocKinds.push('sale', 'sale_return');
  else unauthorizedTopics.push('فواتير ومجاميع المبيعات');
  if (canView('ORV-036')) allowedDocKinds.push('purchase', 'purchase_return');
  else unauthorizedTopics.push('فواتير ومجاميع المشتريات');
  if (canView('ORV-067')) allowedDocKinds.push('expense');
  else unauthorizedTopics.push('سجل ومجاميع المصروفات');
  if (canView('ORV-026') || canView('ORV-027') || canView('ORV-022') || canView('ORV-012')) allowedDocKinds.push('receipt');
  if (canView('ORV-034') || canView('ORV-030') || canView('ORV-036')) allowedDocKinds.push('payment');

  if (allowedDocKinds.length > 0) {
    const kindPlaceholders = allowedDocKinds.map(() => '?').join(', ');
    const repDocClause = isFieldRep ? ' AND (rep_id = ? OR created_by = ?)' : '';
    const repDocParams = isFieldRep ? [u.repId, u.id] : [];
    const baseWhere = `tenant_id = ? AND status = 'posted' AND kind IN (${kindPlaceholders}) ${bf.clause} ${repDocClause}`;
    const baseParams: unknown[] = [tId, ...allowedDocKinds, ...bf.params, ...repDocParams];

    const runAgg = (extraWhere: string, extraParams: unknown[]) => {
      const rows = db
        .prepare(
          `SELECT kind, COUNT(*) AS cnt,
                  COALESCE(SUM(COALESCE(NULLIF(base_total, 0), total)), 0) AS total_amt,
                  COALESCE(SUM(remaining), 0) AS remaining_amt
           FROM docs
           WHERE ${baseWhere} ${extraWhere}
           GROUP BY kind`,
        )
        .all(...baseParams, ...extraParams) as Array<{ kind: string; cnt: number; total_amt: number; remaining_amt: number }>;
      const agg = {
        salesCount: 0,
        salesTotal: 0,
        salesRemaining: 0,
        salesReturnsCount: 0,
        returnsTotal: 0,
        purchasesCount: 0,
        purchasesTotal: 0,
        purchasesRemaining: 0,
        purchaseReturnsTotal: 0,
        receiptsCount: 0,
        receiptsTotal: 0,
        paymentsCount: 0,
        paymentsTotal: 0,
        expensesCount: 0,
        expensesTotal: 0,
        salesMinusExpenses: 0,
        salesMinusPurchases: 0,
      };
      for (const r of rows) {
        const tot = r2(r.total_amt || 0);
        const rem = r2(r.remaining_amt || 0);
        const cnt = Number(r.cnt || 0);
        if (r.kind === 'sale') { agg.salesCount = cnt; agg.salesTotal = tot; agg.salesRemaining = rem; }
        else if (r.kind === 'sale_return') { agg.salesReturnsCount = cnt; agg.returnsTotal = tot; }
        else if (r.kind === 'purchase') { agg.purchasesCount = cnt; agg.purchasesTotal = tot; agg.purchasesRemaining = rem; }
        else if (r.kind === 'purchase_return') { agg.purchaseReturnsTotal = tot; }
        else if (r.kind === 'receipt') { agg.receiptsCount = cnt; agg.receiptsTotal = tot; }
        else if (r.kind === 'payment') { agg.paymentsCount = cnt; agg.paymentsTotal = tot; }
        else if (r.kind === 'expense') { agg.expensesCount = cnt; agg.expensesTotal = tot; }
      }
      agg.salesMinusExpenses = r2(agg.salesTotal - agg.expensesTotal);
      agg.salesMinusPurchases = r2(agg.salesTotal - agg.purchasesTotal);
      return agg;
    };

    const todayAgg = runAgg('AND date = ?', [today]);
    const monthPrefix = today.slice(0, 7);
    const [my, mm] = monthPrefix.split('-').map(Number);
    const monthEnd = `${monthPrefix}-${String(new Date(Date.UTC(my, mm, 0)).getUTCDate()).padStart(2, '0')}`;
    const monthAgg = runAgg('AND date >= ? AND date <= ?', [`${monthPrefix}-01`, monthEnd]);
    const allTimeAgg = runAgg('', []);

    summary.todayOperations = todayAgg;
    summary.thisMonthOperations = monthAgg;
    summary.allTimeOperations = allTimeAgg;

    const reqPeriod = detectRequestedPeriod(userQuery, today);
    let reqAgg: typeof allTimeAgg | null = null;
    if (reqPeriod) {
      reqAgg = runAgg('AND date >= ? AND date <= ?', [reqPeriod.from, reqPeriod.to]);
      summary.requestedPeriodOperations = {
        label: reqPeriod.label,
        from: reqPeriod.from,
        to: reqPeriod.to,
        ...reqAgg,
      };
    }

    const srcAgg = reqAgg || allTimeAgg;
    const srcLabelSuffix = reqPeriod ? ` (${reqPeriod.label})` : '';
    if (canView('ORV-012')) {
      registerSource({ id: 'report:ORV-012', label: `فواتير المبيعات${srcLabelSuffix}`, screen: 'ORV-012', value: formatMoneyForSource(srcAgg.salesTotal, currency), kind: 'report' });
    }
    if (canView('ORV-036')) {
      registerSource({ id: 'report:ORV-036', label: `فواتير المشتريات${srcLabelSuffix}`, screen: 'ORV-036', value: formatMoneyForSource(srcAgg.purchasesTotal, currency), kind: 'report' });
    }
    if (canView('ORV-067')) {
      registerSource({ id: 'report:ORV-067', label: `سجل المصروفات${srcLabelSuffix}`, screen: 'ORV-067', value: formatMoneyForSource(srcAgg.expensesTotal, currency), kind: 'report' });
    }

    // Overdue sales across ALL posted sales (NO LIMIT 300!)
    const canSeeOverdue = (canView('ORV-012') || canView('ORV-027') || canView('ORV-022')) && allowedDocKinds.includes('sale');
    if (canSeeOverdue) {
      const overdueSum = db
        .prepare(
          `SELECT COUNT(*) AS cnt, COALESCE(SUM(remaining), 0) AS total_rem
           FROM docs
           WHERE ${baseWhere}
             AND kind = 'sale'
             AND remaining > 0.01
             AND (CASE WHEN due_date IS NOT NULL AND due_date != '' THEN due_date ELSE date END) < ?`,
        )
        .get(...baseParams, today) as { cnt: number; total_rem: number };

      const overdueRows = db
        .prepare(
          `SELECT id, code, date, due_date, remaining, party_id
           FROM docs
           WHERE ${baseWhere}
             AND kind = 'sale'
             AND remaining > 0.01
             AND (CASE WHEN due_date IS NOT NULL AND due_date != '' THEN due_date ELSE date END) < ?
           ORDER BY remaining DESC, date ASC
           LIMIT 15`,
        )
        .all(...baseParams, today) as Array<{ id: string; code: string; date: string; due_date: string; remaining: number; party_id: string | null }>;

      const overdueTotal = r2(overdueSum.total_rem || 0);
      const overdueCount = Number(overdueSum.cnt || 0);
      summary.overdueSummary = {
        totalCount: overdueCount,
        totalRemaining: overdueTotal,
        sourceId: canView('ORV-027') ? 'report:ORV-027' : 'report:ORV-012',
      };
      if (canView('ORV-027')) {
        registerSource({ id: 'report:ORV-027', label: 'التحصيلات والمتأخرات', screen: 'ORV-027', value: formatMoneyForSource(overdueTotal, currency), kind: 'report' });
      }
      summary.overdueInvoices = overdueRows.map((o) => {
        const party = o.party_id ? partyById.get(o.party_id) : undefined;
        const srcId = `doc:${o.id}`;
        const nav = docScreenForKind('sale', o.id);
        if (nav) {
          registerSource({ id: srcId, label: `فاتورة ${o.code}`, screen: nav.screen, params: nav.params, value: formatMoneyForSource(r2(o.remaining), currency), kind: 'doc' });
        }
        return {
          code: o.code,
          customer: party?.name || 'عميل',
          customerPhone: canSeeCustomerPhone && party?.phone ? sanitizePhoneDigits(party.phone) : undefined,
          date: o.date,
          dueDate: o.due_date || o.date,
          remaining: r2(o.remaining),
          sourceId: nav ? srcId : undefined,
        };
      });
    }

    // Duplicate anomaly radar across ALL posted docs (NO LIMIT 300!)
    const dupGroups = db
      .prepare(
        `SELECT kind, date, COALESCE(party_id, '') AS pid,
                ROUND(COALESCE(NULLIF(base_total, 0), total), 2) AS amt,
                COUNT(*) AS cnt,
                GROUP_CONCAT(code, ', ') AS codes
         FROM docs
         WHERE ${baseWhere}
           AND kind IN ('sale', 'purchase', 'expense', 'receipt', 'payment')
           AND COALESCE(NULLIF(base_total, 0), total) > 0
         GROUP BY kind, date, COALESCE(party_id, ''), ROUND(COALESCE(NULLIF(base_total, 0), total), 2)
         HAVING COUNT(*) >= 2
         ORDER BY date DESC
         LIMIT 12`,
      )
      .all(...baseParams) as Array<{ kind: string; date: string; pid: string; amt: number; cnt: number; codes: string }>;
    for (const dg of dupGroups) {
      anomalies.push({
        type: 'possible_duplicate',
        kind: dg.kind,
        date: dg.date,
        count: Number(dg.cnt),
        amount: r2(dg.amt),
        codes: String(dg.codes || '').split(',').map((s) => s.trim()).slice(0, 4),
        note: `مستندات متطابقة في النوع والتاريخ والمبلغ (${String(dg.codes || '').split(',').slice(0, 4).join(', ')})`,
      });
    }

    // Recent preview documents (display only, never used for summing)
    const recentRows = db
      .prepare(
        `SELECT id, kind, code, date, total, base_total, remaining, party_id
         FROM docs
         WHERE ${baseWhere}
         ORDER BY date DESC, posted_at DESC
         LIMIT 12`,
      )
      .all(...baseParams) as Array<{ id: string; kind: string; code: string; date: string; total: number; base_total: number; remaining: number; party_id: string | null }>;
    summary.recentDocuments = recentRows.map((d) => {
      const amt = r2(d.base_total || d.total || 0);
      const srcId = `doc:${d.id}`;
      const nav = docScreenForKind(d.kind, d.id);
      if (nav) {
        registerSource({ id: srcId, label: `${docKindLabelAr(d.kind)} ${d.code}`, screen: nav.screen, params: nav.params, value: formatMoneyForSource(amt, currency), kind: 'doc' });
      }
      return {
        kind: d.kind,
        code: d.code,
        date: d.date,
        total: amt,
        remaining: r2(d.remaining || 0),
        party: (d.party_id && partyById.get(d.party_id)?.name) || '',
        sourceId: nav ? srcId : undefined,
      };
    });

    // Query-matched specific invoice/doc lookup across ALL posted docs
    const codeTokens = userQuery.match(/[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)+|\b[A-Za-z]{2,6}\d{1,8}\b|\b\d{3,10}\b/g) || [];
    if (codeTokens.length > 0) {
      const matchedMap = new Map<string, { id: string; kind: string; code: string; date: string; due_date: string; total: number; base_total: number; paid: number; remaining: number; party_id: string | null; supplier_invoice_no: string | null; memo: string }>();
      const stmt = db.prepare(
        `SELECT id, kind, code, date, due_date, total, base_total, paid, remaining, party_id, supplier_invoice_no, memo
         FROM docs
         WHERE ${baseWhere} AND (LOWER(code) LIKE ? OR LOWER(COALESCE(supplier_invoice_no, '')) LIKE ?)
         ORDER BY date DESC
         LIMIT 6`,
      );
      for (const tok of codeTokens.slice(0, 3)) {
        const like = `%${tok.toLowerCase()}%`;
        const rows = stmt.all(...baseParams, like, like) as Array<typeof matchedMap extends Map<string, infer V> ? V : never>;
        for (const r of rows) matchedMap.set(r.id, r);
      }
      if (matchedMap.size > 0) {
        summary.matchedDocuments = Array.from(matchedMap.values()).slice(0, 8).map((d) => {
          const amt = r2(d.base_total || d.total || 0);
          const srcId = `doc:${d.id}`;
          const nav = docScreenForKind(d.kind, d.id);
          if (nav) {
            registerSource({ id: srcId, label: `${docKindLabelAr(d.kind)} ${d.code}`, screen: nav.screen, params: nav.params, value: formatMoneyForSource(amt, currency), kind: 'doc' }, true);
          }
          return {
            kind: d.kind,
            code: d.code,
            supplierInvoiceNo: d.supplier_invoice_no || undefined,
            date: d.date,
            dueDate: d.due_date || undefined,
            total: amt,
            paid: r2(d.paid || 0),
            remaining: r2(d.remaining || 0),
            party: (d.party_id && partyById.get(d.party_id)?.name) || '',
            memo: d.memo || undefined,
            sourceId: nav ? srcId : undefined,
          };
        });
      }
    }
  }

  // Aging summary (already unlimited SQL inside getAgingBuckets; strictly tenant-wide only)
  if (!scopedBranch && !isFieldRep) {
    if (canView('ORV-100') || canView('ORV-027')) {
      const arAging = getAgingBuckets(tId, 'receivable');
      summary.receivablesAging = {
        buckets: arAging.buckets,
        total: arAging.buckets.total,
        sourceId: canView('ORV-100') ? 'report:ORV-100' : 'report:ORV-027',
      };
      if (canView('ORV-100')) {
        registerSource({ id: 'report:ORV-100', label: 'أعمار الديون (العملاء)', screen: 'ORV-100', value: formatMoneyForSource(arAging.buckets.total, currency), kind: 'report' });
      }
    }
    if (canView('ORV-035') || (canView('ORV-100') && canView('ORV-030'))) {
      const apAging = getAgingBuckets(tId, 'payable');
      summary.payablesAging = {
        buckets: apAging.buckets,
        total: apAging.buckets.total,
        sourceId: canView('ORV-035') ? 'report:ORV-035' : 'report:ORV-100',
      };
      if (canView('ORV-035')) {
        registerSource({ id: 'report:ORV-035', label: 'أعمار ديون الموردين', screen: 'ORV-035', value: formatMoneyForSource(apAging.buckets.total, currency), kind: 'report' });
      }
    }
  }

  // Inventory & Warehouses — SINGLE-PASS moves scan across ALL active items (NO LIMIT 80!)
  const canSeeInventory = canView('ORV-042') || canView('ORV-046') || canView('ORV-142') || canAdd('ORV-013') || canAdd('ORV-037');
  if (canSeeInventory) {
    const moveRows = db
      .prepare('SELECT item_id, loc, COALESCE(SUM(qty), 0) AS q, COALESCE(SUM(value), 0) AS v FROM moves WHERE tenant_id = ? GROUP BY item_id, loc')
      .all(tId) as Array<{ item_id: string; loc: string; q: number; v: number }>;

    const stockByItemLoc = new Map<string, { qty: number; value: number }>();
    const totalByItem = new Map<string, { qty: number; value: number }>();
    for (const m of moveRows) {
      const q = r2(m.q || 0);
      const v = r2(m.v || 0);
      stockByItemLoc.set(`${m.item_id}|${m.loc}`, { qty: q, value: v });
      const prev = totalByItem.get(m.item_id) || { qty: 0, value: 0 };
      totalByItem.set(m.item_id, { qty: r2(prev.qty + q), value: r2(prev.value + v) });
    }

    const itemRows = db
      .prepare('SELECT id, name, sku, unit_name, price, cost, min_stock, is_service, expiry_date FROM items WHERE tenant_id = ? AND active = 1 ORDER BY name ASC')
      .all(tId) as Array<{
        id: string;
        name: string;
        sku: string;
        unit_name: string;
        price: number;
        cost: number;
        min_stock: number;
        is_service: number;
        expiry_date: string;
      }>;

    const ITEM_STOP_WORDS = new Set(['عميل', 'العميل', 'مورد', 'المورد', 'صنف', 'الصنف', 'منتج', 'المنتج', 'بضاعه', 'فاتوره', 'الفاتوره', 'مخزون', 'المخزون', 'اعطني', 'تفاصيل', 'رصيد', 'سعر', 'كميه', 'كم', 'عند', 'على', 'الي', 'من', 'في', 'عن', 'هذا', 'هذه', 'اللي', 'ايش', 'وش', 'شو', 'وين', 'هل', 'لي', 'له']);
    const meaningfulItemTokens = queryTokens.filter((tok) => tok.length >= 2 && !ITEM_STOP_WORDS.has(tok));
    const allItemsFormatted: Array<{ row: Record<string, unknown>; matched: boolean; score: number; low: boolean; qty: number; name: string }> = [];
    const lowStockList: Array<Record<string, unknown>> = [];
    let totalStockUnits = 0;
    let totalInventoryValue = 0;
    let lowStockCount = 0;
    let belowCostCount = 0;

    for (const it of itemRows) {
      itemById.set(it.id, {
        id: it.id,
        name: it.name,
        sku: it.sku || '',
        unitName: it.unit_name || 'وحدة',
        price: r2(it.price),
        cost: r2(it.cost),
        isService: Boolean(it.is_service),
      });

      let totalQty = 0;
      let totalVal = 0;
      const byWh: Record<string, number> = {};
      if (scopedWh) {
        for (const wh of warehouses) {
          const st = stockByItemLoc.get(`${it.id}|wh:${wh.id}`) || { qty: 0, value: 0 };
          if (Math.abs(st.qty) > 0.001) byWh[wh.name] = r2(st.qty);
          totalQty = r2(totalQty + st.qty);
          totalVal = r2(totalVal + st.value);
        }
      } else {
        const tot = totalByItem.get(it.id) || { qty: 0, value: 0 };
        totalQty = tot.qty;
        totalVal = tot.value;
        for (const wh of warehouses) {
          const st = stockByItemLoc.get(`${it.id}|wh:${wh.id}`);
          if (st && Math.abs(st.qty) > 0.001) byWh[wh.name] = r2(st.qty);
        }
      }
      if (!it.is_service) {
        totalStockUnits = r2(totalStockUnits + totalQty);
        totalInventoryValue = r2(totalInventoryValue + totalVal);
      }

      const normName = normalizeArText(it.name);
      const normSku = normalizeArText(it.sku || '');
      let score = 0;
      if (normQuery) {
        if (normName.length >= 2 && normQuery.includes(normName)) score = 100 + normName.length;
        else if (normSku.length >= 2 && normQuery.includes(normSku)) score = 95 + normSku.length;
        else {
          for (const tok of meaningfulItemTokens) {
            if (tok.length >= 3 && (normName.includes(tok) || (normSku && normSku.includes(tok)))) {
              score += 10 + tok.length;
            }
          }
        }
      }
      const matched = score > 0;

      const srcId = `item:${it.id}`;
      const row: Record<string, unknown> = {
        id: it.id,
        name: it.name,
        sku: it.sku || undefined,
        unit: it.unit_name,
        qty: r2(totalQty),
        minStock: r2(it.min_stock),
        price: r2(it.price),
        warehouses: Object.keys(byWh).length > 0 ? byWh : undefined,
        sourceId: canView('ORV-142') || canView('ORV-042') ? srcId : undefined,
      };
      if (canView('ORV-142') || canView('ORV-042')) {
        registerSource({
          id: srcId,
          label: `صنف: ${it.name}`,
          screen: canView('ORV-142') ? 'ORV-142' : 'ORV-042',
          params: canView('ORV-142') ? { q: it.name } : undefined,
          value: `${r2(totalQty)} ${it.unit_name}`,
          kind: 'item',
        }, false);
      }
      if (isFieldRep && u.repId) {
        const custQty = stockByItemLoc.get(`${it.id}|cust:${u.repId}`)?.qty || 0;
        if (Math.abs(custQty) > 0.001) row.myCustodyQty = r2(custQty);
      }
      if (canViewCost) {
        row.cost = r2(it.cost);
        if (!it.is_service && it.cost > 0 && it.price > 0 && it.price < it.cost) {
          belowCostCount++;
          anomalies.push({
            type: 'below_cost_price',
            item: it.name,
            price: r2(it.price),
            cost: r2(it.cost),
            note: `سعر بيع «${it.name}» أقل من التكلفة.`,
          });
        }
      }
      if (it.expiry_date) row.expiryDate = it.expiry_date;

      const isLow = !it.is_service && totalQty <= Number(it.min_stock || 0);
      if (isLow) {
        lowStockCount++;
        lowStockList.push({ name: it.name, qty: r2(totalQty), minStock: r2(it.min_stock), unit: it.unit_name, sourceId: sourceRegistry.has(srcId) ? srcId : undefined });
      }
      allItemsFormatted.push({ row, matched, score, low: isLow, qty: totalQty, name: it.name });
    }

    summary.warehouses = warehouses.map((w) => ({ id: w.id, name: w.name }));
    summary.inventorySummary = {
      itemsTotalCount: itemRows.length,
      totalStockUnits,
      lowStockCount,
      ...(canViewCost ? { totalInventoryValue, belowCostCount } : {}),
      sourceId: canView('ORV-046') ? 'report:ORV-046' : 'report:ORV-042',
    };
    summary.itemsCount = itemRows.length;
    if (canView('ORV-046')) {
      registerSource({ id: 'report:ORV-046', label: 'المخازن والمستودعات', screen: 'ORV-046', value: `${itemRows.length} صنف`, kind: 'report' });
    }
    if (canView('ORV-042')) {
      registerSource({ id: 'report:ORV-042', label: 'المنتجات والمخزون', screen: 'ORV-042', value: `${totalStockUnits} وحدة`, kind: 'report' });
    }
    if (canView('ORV-049')) {
      registerSource({ id: 'report:ORV-049', label: 'تنبيهات إعادة الطلب', screen: 'ORV-049', value: `${lowStockCount} صنف منخفض`, kind: 'report' });
    }

    const matchedSorted = allItemsFormatted.filter((x) => x.matched).sort((a, b) => b.score - a.score).slice(0, 15);
    for (const mi of matchedSorted.slice(0, 3)) {
      const sid = mi.row.sourceId as string | undefined;
      if (sid && sourceRegistry.has(sid) && !autoSourceIds.includes(sid)) autoSourceIds.push(sid);
    }
    const matchedItems = matchedSorted.map((x) => x.row);
    const compactItems = [
      ...matchedItems,
      ...allItemsFormatted.filter((x) => !x.matched && x.low).slice(0, 10).map((x) => x.row),
      ...allItemsFormatted.filter((x) => !x.matched && !x.low).slice(0, 20).map((x) => x.row),
    ].slice(0, 35);
    summary.items = compactItems;
    if (matchedItems.length > 0) summary.matchedItems = matchedItems;
    summary.lowStockItems = lowStockList.slice(0, 20);
  } else {
    unauthorizedTopics.push('المنتجات وأرصدة المخزون');
  }

  // Custody summary (use rep_id for ledger lookup, strictly enforce branch & self-only scope)
  if (canView('ORV-058')) {
    const canViewAllRepsInScope = u.roleKey === 'owner' || u.roleKey === 'accountant' || u.roleKey === 'supervisor';
    const repRows = db
      .prepare(`SELECT id, name, rep_id FROM users WHERE tenant_id = ? AND active = 1 AND (rep_id IS NOT NULL OR role_key = 'sales') ${bf.clause}`)
      .all(tId, ...bf.params) as Array<{ id: string; name: string; rep_id: string | null }>;
    const scopedReps = repRows.filter((r) => canViewAllRepsInScope || r.id === u.id || (Boolean(u.repId) && r.rep_id === u.repId));
    const cust = scopedReps.map((r) => {
      const s = getCustodySummary(tId, r.rep_id || r.id);
      return { repName: r.name, cash: s.cash, goodsValue: s.goods, ar: s.ar, expenses: s.expenses, owedToRep: s.owedToRep };
    });
    if (cust.length) {
      summary.custody = cust.slice(0, 20);
      summary.custodyTotals = {
        repsCount: cust.length,
        totalCash: r2(cust.reduce((a, x) => a + x.cash, 0)),
        totalGoodsValue: r2(cust.reduce((a, x) => a + x.goodsValue, 0)),
        totalOwedToReps: r2(cust.reduce((a, x) => a + x.owedToRep, 0)),
        sourceId: 'report:ORV-058',
      };
      registerSource({ id: 'report:ORV-058', label: 'العهدة التفصيلية', screen: 'ORV-058', value: formatMoneyForSource(r2(cust.reduce((a, x) => a + x.cash, 0)), currency), kind: 'report' });
    }
  } else {
    unauthorizedTopics.push('العهد النقدية وعهد البضائع');
  }

  if (unauthorizedTopics.length > 0) summary.unauthorizedTopics = unauthorizedTopics;
  if (anomalies.length) summary.anomalyRadar = anomalies.slice(0, 12);

  // Smart notifications (filter strictly by user's screen view permissions and scope)
  const ownerFinanceScreens = new Set(['ORV-087', 'ORV-092', 'ORV-093', 'ORV-094', 'ORV-078', 'ORV-080']);
  const notifs = db
    .prepare('SELECT kind, text, screen, at, read FROM notifications WHERE tenant_id = ? ORDER BY at DESC LIMIT 30')
    .all(tId) as Array<{ kind: string; text: string; screen: string; at: string; read: number }>;
  summary.notifications = notifs
    .filter((n) => {
      const sc = String(n.screen || '').trim().toUpperCase();
      if (!sc) return true;
      if (scopedBranch && ownerFinanceScreens.has(sc)) return false;
      return canView(sc);
    })
    .slice(0, 12)
    .map((n) => ({ kind: n.kind, text: n.text, screen: n.screen, read: Boolean(n.read), at: n.at }));

  return {
    summary,
    settings,
    permittedScreens,
    allowedDraftKinds,
    partyById,
    itemById,
    phoneByNormalized,
    sourceRegistry,
    autoSourceIds,
    defaultWarehouse,
    hasWarehouseScope: Boolean(scopedWh),
    isFieldRep,
    canAddNewItem,
  };
}

function validateDrafts(
  rawDrafts: unknown,
  ctx: ReturnType<typeof buildBusinessContext>,
  u: UserSession,
  today: string,
): AssistantDraft[] {
  if (!Array.isArray(rawDrafts)) return [];
  const allowed = new Set(ctx.allowedDraftKinds);
  const taxEnabled = Boolean(ctx.settings.taxEnabled);
  const taxRate = Number(ctx.settings.taxRate || 15) / 100;
  const allowCustodyExpense = ctx.settings.allowRepExpenseFromCustody !== false;
  const out: AssistantDraft[] = [];

  for (const raw of rawDrafts) {
    if (out.length >= 2) break;
    if (!raw || typeof raw !== 'object') continue;
    const d = raw as Record<string, unknown>;
    const type = String(d.type || '').trim();
    if (!allowed.has(type)) continue;

    if (type === 'expense') {
      const amount = r2(parseLocalizedNumber(d.amount));
      if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) continue;
      let source = String(d.source || (ctx.isFieldRep && allowCustodyExpense ? 'custody' : 'cash')).trim() as AssistantDraftExpense['source'];
      if (!['cash', 'bank', 'custody', 'rep_paid', 'personal'].includes(source)) {
        source = ctx.isFieldRep && allowCustodyExpense ? 'custody' : 'cash';
      }
      if (source === 'custody' && !allowCustodyExpense) source = 'cash';
      const expenseItem = String(d.expenseItem || 'مصروف تشغيلي').trim().slice(0, 80);
      out.push({
        type: 'expense',
        title: String(d.title || 'مسودة مصروف جديد').trim().slice(0, 60),
        amount,
        expenseItem,
        source,
        date: sanitizeIsoDate(d.date, today),
        memo: String(d.memo || '').trim().slice(0, 200),
        note: d.note ? String(d.note).trim().slice(0, 140) : undefined,
      });
    } else if (type === 'receipt') {
      const amount = r2(parseLocalizedNumber(d.amount));
      if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) continue;
      const partyId = String(d.partyId || '').trim();
      const party = ctx.partyById.get(partyId);
      if (!party || party.type !== 'customer') continue;
      const payMethod = String(d.payMethod || 'cash') === 'bank' ? 'bank' : 'cash';
      const noteParts: string[] = [];
      if (d.note) noteParts.push(String(d.note).trim().slice(0, 120));
      if (!ctx.settings.allowAdvanceCredit && amount > r2(party.balance + 0.01)) {
        noteParts.push(`تنبيه: المبلغ يتجاوز الرصيد المستحق على العميل (${party.balance}).`);
      }
      out.push({
        type: 'receipt',
        title: String(d.title || 'مسودة سند قبض').trim().slice(0, 60),
        partyId: party.id,
        partyName: party.name,
        amount,
        payMethod,
        date: sanitizeIsoDate(d.date, today),
        memo: String(d.memo || `تحصيل دفعة من ${party.name}`).trim().slice(0, 200),
        note: noteParts.length ? noteParts.join(' — ') : undefined,
      });
    } else if (type === 'sale') {
      if (ctx.hasWarehouseScope && !ctx.defaultWarehouse) continue;
      const rawLines = Array.isArray(d.lines) ? d.lines : [];
      const lines: AssistantDraftSaleLine[] = [];
      const priceLocked = u.roleKey !== 'owner' && (Boolean(ctx.settings.lockPriceOnSale) || !canPerm(u.perms, 'ORV-013', 'edit'));
      for (const rl of rawLines) {
        if (!rl || typeof rl !== 'object') continue;
        const l = rl as Record<string, unknown>;
        const item = ctx.itemById.get(String(l.itemId || '').trim());
        if (!item) continue;
        const qty = r2(parseLocalizedNumber(l.qty));
        if (!Number.isFinite(qty) || qty <= 0 || qty > 1_000_000) continue;
        const rawPrice = parseLocalizedNumber(l.price);
        const price = priceLocked || !Number.isFinite(rawPrice) || rawPrice <= 0 ? item.price : r2(rawPrice);
        lines.push({
          itemId: item.id,
          itemName: item.name,
          qty,
          price,
          unitName: item.unitName,
          unitFactor: 1,
          loc: ctx.defaultWarehouse?.id || 'main',
        });
      }
      if (lines.length === 0) continue;

      const partyIdRaw = String(d.partyId || '').trim();
      const party = partyIdRaw ? ctx.partyById.get(partyIdRaw) : undefined;
      const validParty = party && party.type === 'customer' ? party : undefined;
      let payMethod = String(d.payMethod || 'cash') as AssistantDraftSale['payMethod'];
      if (!['cash', 'bank', 'credit'].includes(payMethod)) payMethod = 'cash';
      if (payMethod === 'credit' && !validParty) payMethod = 'cash';

      const taxMode: 'exclusive' | 'inclusive' = ctx.settings.taxMode === 'inclusive' ? 'inclusive' : 'exclusive';
      const sub = r2(lines.reduce((acc, x) => acc + x.qty * x.price, 0));
      const estimatedTotal = taxEnabled && taxMode === 'exclusive' ? r2(sub * (1 + taxRate)) : sub;
      const saleNoteParts: string[] = [];
      if (d.note) saleNoteParts.push(String(d.note).trim().slice(0, 140));
      const saleParsedSub = parseLocalizedNumber(d.subtotal);
      const saleParsedTax = parseLocalizedNumber(d.taxAmount);
      const saleParsedTot = parseLocalizedNumber(d.total);
      const saleMismatch = checkInvoiceTotalsMismatch({
        linesSum: sub,
        subtotal: Number.isFinite(saleParsedSub) && saleParsedSub > 0 ? saleParsedSub : 0,
        taxAmount: Number.isFinite(saleParsedTax) && saleParsedTax >= 0 ? saleParsedTax : 0,
        total: Number.isFinite(saleParsedTot) && saleParsedTot > 0 ? saleParsedTot : 0,
        taxMode,
      });
      if (saleMismatch) saleNoteParts.push(saleMismatch);

      out.push({
        type: 'sale',
        title: String(d.title || 'مسودة فاتورة بيع').trim().slice(0, 60),
        partyId: validParty?.id || null,
        partyName: validParty?.name || 'عميل نقدي',
        payMethod,
        date: sanitizeIsoDate(d.date, today),
        memo: String(d.memo || '').trim().slice(0, 200),
        taxMode,
        lines,
        estimatedTotal,
        note: saleNoteParts.length ? saleNoteParts.join(' — ') : undefined,
      });
    } else if (type === 'purchase') {
      if (ctx.hasWarehouseScope && !ctx.defaultWarehouse) continue;
      const rawLines = Array.isArray(d.lines) ? d.lines : [];
      const lines: AssistantDraftPurchaseLine[] = [];
      for (const rl of rawLines) {
        if (!rl || typeof rl !== 'object') continue;
        const l = rl as Record<string, unknown>;
        const matchedItem = l.itemId ? ctx.itemById.get(String(l.itemId).trim()) : undefined;
        const rawQty = parseLocalizedNumber(l.qty);
        const qty = r2(Number.isFinite(rawQty) ? rawQty : 1);
        if (!Number.isFinite(qty) || qty <= 0 || qty > 1_000_000) continue;
        const rawPrice = parseLocalizedNumber(l.price);
        const price = Number.isFinite(rawPrice) && rawPrice >= 0 ? r2(rawPrice) : matchedItem ? matchedItem.cost || matchedItem.price : 0;
        if (matchedItem) {
          lines.push({
            itemId: matchedItem.id,
            itemName: matchedItem.name,
            isNewItem: false,
            qty,
            price,
            unitName: matchedItem.unitName,
            unitFactor: 1,
            loc: ctx.defaultWarehouse?.id || 'main',
          });
        } else {
          const itemName = String(l.itemName || '').trim().slice(0, 100);
          if (!itemName) continue;
          if (!ctx.canAddNewItem) continue;
          lines.push({
            itemId: null,
            itemName,
            isNewItem: true,
            qty,
            price,
            unitName: String(l.unitName || 'حبة').trim().slice(0, 30) || 'حبة',
            unitFactor: 1,
            loc: ctx.defaultWarehouse?.id || 'main',
          });
        }
      }
      if (lines.length === 0) continue;

      const partyIdRaw = String(d.partyId || '').trim();
      const party = partyIdRaw ? ctx.partyById.get(partyIdRaw) : undefined;
      const validSupplier = party && party.type === 'supplier' ? party : undefined;
      let payMethod = String(d.payMethod || 'cash') as AssistantDraftPurchase['payMethod'];
      if (!['cash', 'bank', 'credit'].includes(payMethod)) payMethod = 'cash';
      if (payMethod === 'credit' && !validSupplier) payMethod = 'cash';

      const taxMode: 'exclusive' | 'inclusive' =
        d.taxMode === 'inclusive' || ctx.settings.taxMode === 'inclusive' ? 'inclusive' : 'exclusive';
      const lineSum = r2(lines.reduce((acc, x) => acc + x.qty * x.price, 0));
      const parsedSub = parseLocalizedNumber(d.subtotal);
      const parsedTax = parseLocalizedNumber(d.taxAmount);
      const parsedTot = parseLocalizedNumber(d.total);
      const subtotal = Number.isFinite(parsedSub) && parsedSub > 0 ? r2(parsedSub) : lineSum;
      const taxAmount =
        Number.isFinite(parsedTax) && parsedTax >= 0 && d.taxAmount !== undefined
          ? r2(parsedTax)
          : taxEnabled && taxMode === 'exclusive'
            ? r2(lineSum * taxRate)
            : 0;
      const estimatedTotal =
        Number.isFinite(parsedTot) && parsedTot > 0
          ? r2(parsedTot)
          : taxMode === 'exclusive' && taxEnabled
            ? r2(lineSum + taxAmount)
            : lineSum;

      const hasNew = lines.some((x) => x.isNewItem);
      const noteParts: string[] = [];
      if (d.note) noteParts.push(String(d.note).trim().slice(0, 120));
      const purchaseMismatch = checkInvoiceTotalsMismatch({
        linesSum: lineSum,
        subtotal: Number.isFinite(parsedSub) && parsedSub > 0 ? parsedSub : 0,
        taxAmount,
        total: Number.isFinite(parsedTot) && parsedTot > 0 ? parsedTot : 0,
        taxMode,
      });
      if (purchaseMismatch) noteParts.push(purchaseMismatch);
      if (hasNew) noteParts.push('سيتم إضافة الأصناف الجديدة تلقائياً للمخزون عند الاعتماد.');

      out.push({
        type: 'purchase',
        title: String(d.title || 'مسودة فاتورة مشتريات وبضاعة').trim().slice(0, 60),
        partyId: validSupplier?.id || null,
        partyName: validSupplier?.name || String(d.vendorOrParty || 'مورد نقدي').trim().slice(0, 80),
        invoiceNumber: d.invoiceNumber ? normalizeDigits(d.invoiceNumber).trim().slice(0, 50) : undefined,
        payMethod,
        date: sanitizeIsoDate(d.date, today),
        memo: String(d.memo || '').trim().slice(0, 200),
        taxMode,
        lines,
        subtotal,
        taxAmount,
        estimatedTotal,
        note: noteParts.length ? noteParts.join(' — ') : undefined,
      });
    } else if (type === 'scan_archive') {
      const rawCat = String(d.category || 'archive').trim();
      const category: AssistantDraftScanArchive['category'] = ['archive', 'sale', 'purchase', 'expense', 'inventory'].includes(rawCat)
        ? (rawCat as AssistantDraftScanArchive['category'])
        : 'archive';
      const rawItems = Array.isArray(d.lines) ? d.lines : [];
      const itemsSummary = rawItems
        .slice(0, 20)
        .map((rl) => {
          const l = (rl && typeof rl === 'object' ? rl : {}) as Record<string, unknown>;
          const matched = l.itemId ? ctx.itemById.get(String(l.itemId).trim()) : undefined;
          const name = String(l.itemName || matched?.name || '').trim().slice(0, 80);
          if (!name) return null;
          const pq = parseLocalizedNumber(l.qty);
          const pp = parseLocalizedNumber(l.price);
          return {
            name,
            qty: r2(Math.max(0, Number.isFinite(pq) ? pq : 1)),
            price: r2(Math.max(0, Number.isFinite(pp) ? pp : 0)),
          };
        })
        .filter((x): x is { name: string; qty: number; price: number } => Boolean(x));

      const archLinesSum = r2(itemsSummary.reduce((acc, x) => acc + x.qty * x.price, 0));
      const pSub = parseLocalizedNumber(d.subtotal);
      const pTax = parseLocalizedNumber(d.taxAmount);
      const pTot = parseLocalizedNumber(d.total ?? d.amount);
      const subtotal = r2(Math.max(0, Number.isFinite(pSub) ? pSub : 0));
      const taxAmount = r2(Math.max(0, Number.isFinite(pTax) ? pTax : 0));
      const total = r2(Math.max(0, Number.isFinite(pTot) ? pTot : 0));
      const archTaxMode: 'exclusive' | 'inclusive' = d.taxMode === 'inclusive' ? 'inclusive' : 'exclusive';
      const archNoteParts: string[] = [];
      if (d.note) archNoteParts.push(String(d.note).trim().slice(0, 140));
      const archMismatch = checkInvoiceTotalsMismatch({
        linesSum: archLinesSum,
        subtotal,
        taxAmount,
        total,
        taxMode: archTaxMode,
      });
      if (archMismatch) archNoteParts.push(archMismatch);

      out.push({
        type: 'scan_archive',
        title: String(d.title || 'ملف سكان جاهز للحفظ').trim().slice(0, 60),
        category,
        vendorOrParty: String(d.vendorOrParty || '').trim().slice(0, 100),
        invoiceNumber: normalizeDigits(d.invoiceNumber || '').trim().slice(0, 60),
        date: sanitizeIsoDate(d.date, today),
        subtotal,
        taxAmount,
        total,
        memo: String(d.memo || '').trim().slice(0, 200),
        itemsSummary,
        note: archNoteParts.length ? archNoteParts.join(' — ') : undefined,
      });
    } else if (type === 'task') {
      const taskTitle = String(d.taskTitle || d.title || '').trim().slice(0, 160);
      if (!taskTitle) continue;
      out.push({
        type: 'task',
        title: 'مسودة مهمة جديدة',
        taskTitle,
        date: sanitizeIsoDate(d.date, today),
        note: d.note ? String(d.note).trim().slice(0, 140) : undefined,
      });
    }
  }

  return out;
}

function validateWhatsAppActions(
  rawList: unknown,
  phoneByNormalized: Map<string, { phone: string; name: string }>,
): AssistantWhatsAppAction[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const out: AssistantWhatsAppAction[] = [];
  for (const raw of rawList) {
    if (out.length >= 3) break;
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const digits = sanitizePhoneDigits(String(item.phone || ''));
    const text = String(item.text || '').trim().slice(0, 600);
    if (!digits || !text) continue;
    const matched = phoneByNormalized.get(digits);
    if (!matched || seen.has(digits)) continue;
    seen.add(digits);
    out.push({
      label: String(item.label || `تذكير ${matched.name}`).trim().slice(0, 42),
      customerName: matched.name,
      phone: matched.phone,
      text,
    });
  }
  return out;
}

function validateSources(
  rawSources: unknown,
  registry: Map<string, AssistantSourceLink>,
  autoSourceIds: string[],
): AssistantSourceLink[] {
  const seen = new Set<string>();
  const out: AssistantSourceLink[] = [];
  const pushById = (id: string, customLabel?: string, customValue?: string) => {
    const cleanId = String(id || '').trim();
    if (!cleanId || seen.has(cleanId)) return;
    const found = registry.get(cleanId);
    if (!found) return;
    seen.add(cleanId);
    out.push({
      ...found,
      label: customLabel && customLabel.trim() ? customLabel.trim().slice(0, 48) : found.label,
      value: customValue && customValue.trim() ? customValue.trim().slice(0, 32) : found.value,
    });
  };
  if (Array.isArray(rawSources)) {
    for (const s of rawSources) {
      if (out.length >= 6) break;
      if (!s || typeof s !== 'object') continue;
      const obj = s as { id?: unknown; label?: unknown; value?: unknown };
      pushById(
        String(obj.id || ''),
        typeof obj.label === 'string' ? obj.label : undefined,
        typeof obj.value === 'string' ? obj.value : undefined,
      );
    }
  }
  if (out.length < 6) {
    for (const id of autoSourceIds) {
      if (out.length >= 6) break;
      pushById(id);
    }
  }
  return out;
}

function fmtAmt(val: unknown, currency: string): string {
  const n = Number(val);
  const safe = Number.isFinite(n) ? n : 0;
  return `${safe.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

function fmtInt(val: unknown): string {
  const n = Number(val);
  return String(Number.isFinite(n) ? Math.round(n) : 0);
}

function buildQuickSources(
  ids: string[],
  registry: Map<string, AssistantSourceLink>,
  max = 6,
): AssistantSourceLink[] {
  const out: AssistantSourceLink[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (out.length >= max) break;
    if (seen.has(id)) continue;
    const found = registry.get(id);
    if (!found) continue;
    seen.add(id);
    out.push(found);
  }
  return out;
}

function tryBuildFastQuickReply(
  rawMessage: string,
  ctx: ReturnType<typeof buildBusinessContext>,
  u: UserSession,
  today: string,
): AssistantChatResult | null {
  const q = normalizeArText(rawMessage).replace(/[!؟?.,،:]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!q || q.length > 90) return null;

  const isDailySummary = /^(ملخص اليوم|تقرير اليوم|الملخص اليومي|وش صار اليوم|ايش صار اليوم|عطني ملخص اليوم|اعطني ملخص اليوم)$/.test(q);
  const isTreasury = /^(حاله الخزينه|الخزينه|رصيد الصندوق|الصندوق والبنك|السيوله|حاله السيوله)$/.test(q);
  const isOverdue = /^(الفواتير المتاخره|المتاخرات|الديون المتاخره|فواتير متاخره)$/.test(q);
  const isLowStock = /^(مخزون منخفض|المخزون المنخفض|النواقص|الاصناف الناقصه|اصناف ناقصه)$/.test(q);
  const isRadar = /^(رادار الاخطاء|فحص الاخطاء|الاخطاء|المكررات)$/.test(q);
  const isHealth = /^(صحه النشاط|وضع النشاط|اداء النشاط)$/.test(q);
  const isLiquidityForecast = /^(توقع السيوله|السيوله المتوقعه)$/.test(q);
  const isWhatsAppReminder = /^(جهز تذكير واتساب|تذكير واتساب|رسائل واتساب)$/.test(q);

  const reqPeriod = detectRequestedPeriod(rawMessage, today);
  const isPeriodCompare =
    Boolean(reqPeriod) &&
    !isDailySummary &&
    /(قارن|مقارن|الفرق|مبيعات.*مصروف|مصروف.*مبيعات|مبيعات.*مشتري|مشتري.*مبيعات|كم المبيعات|كم المصروف|ملخص|تقرير)/.test(q);

  if (!isDailySummary && !isTreasury && !isOverdue && !isLowStock && !isRadar && !isHealth && !isLiquidityForecast && !isWhatsAppReminder && !isPeriodCompare) {
    return null;
  }

  const s = ctx.summary as Record<string, any>;
  const currency = String(s.currency || 'SAR');
  const fin = s.treasuryAndFinance as Record<string, any> | undefined;
  const todayOps = s.todayOperations as Record<string, any> | undefined;
  const monthOps = s.thisMonthOperations as Record<string, any> | undefined;
  const reqOps = s.requestedPeriodOperations as Record<string, any> | undefined;
  const reqInc = s.requestedPeriodIncome as Record<string, any> | undefined;
  const overdueSummary = s.overdueSummary as Record<string, any> | undefined;
  const overdueInvoices = Array.isArray(s.overdueInvoices) ? (s.overdueInvoices as Array<Record<string, any>>) : [];
  const invSummary = s.inventorySummary as Record<string, any> | undefined;
  const lowStockItems = Array.isArray(s.lowStockItems) ? (s.lowStockItems as Array<Record<string, any>>) : [];
  const custodyTotals = s.custodyTotals as Record<string, any> | undefined;
  const anomalies = Array.isArray(s.anomalyRadar) ? (s.anomalyRadar as Array<Record<string, any>>) : [];
  const arAging = s.receivablesAging as Record<string, any> | undefined;
  const apAging = s.payablesAging as Record<string, any> | undefined;
  const notifs = Array.isArray(s.notifications) ? (s.notifications as Array<Record<string, any>>) : [];

  const hasTodayProfit = fin && typeof fin.todayNetProfit === 'number';
  const hasCash = fin && typeof fin.totalCashAndBanks === 'number';
  const canView = (code: string) => canPerm(u.perms, code, 'view');
  const hasSalesPerm = canView('ORV-012') || canView('ORV-013') || u.roleKey === 'owner';
  const hasPurchasePerm = canView('ORV-036') || canView('ORV-037') || u.roleKey === 'owner';
  const hasExpensePerm = canView('ORV-067') || canView('ORV-068') || u.roleKey === 'owner';
  const hasReceiptPerm = canView('ORV-026') || canView('ORV-027') || u.roleKey === 'owner';

  const pushSourceIf = (arr: string[], id: string | undefined) => {
    if (id && !arr.includes(id)) arr.push(id);
  };

  if (isPeriodCompare && reqPeriod && reqOps) {
    const dateRange = reqPeriod.from === reqPeriod.to ? reqPeriod.from : `${reqPeriod.from} إلى ${reqPeriod.to}`;
    const wantsPurchases = /مشتري/.test(q);
    const wantsExpenses = /مصروف/.test(q) || !wantsPurchases;
    const lines: string[] = [];
    const srcIds: string[] = [];
    const detailLines: string[] = [];

    if (hasSalesPerm) {
      lines.push(`- مبيعات ${reqPeriod.label}: ${fmtAmt(reqOps.salesTotal, currency)}`);
      pushSourceIf(srcIds, 'report:ORV-012');
      detailLines.push(`- عدد فواتير المبيعات: ${fmtInt(reqOps.salesCount)}`);
      detailLines.push(`- مرتجعات المبيعات: ${fmtAmt(reqOps.returnsTotal, currency)}`);
    }
    if (wantsPurchases && hasPurchasePerm) {
      lines.push(`- مشتريات ${reqPeriod.label}: ${fmtAmt(reqOps.purchasesTotal, currency)}`);
      pushSourceIf(srcIds, 'report:ORV-036');
      detailLines.push(`- عدد فواتير المشتريات: ${fmtInt(reqOps.purchasesCount)}`);
      if (hasSalesPerm) {
        lines.push(`- الفرق (المبيعات − المشتريات): ${fmtAmt(reqOps.salesMinusPurchases, currency)}`);
      }
    }
    if (wantsExpenses && hasExpensePerm) {
      lines.push(`- مصروفات ${reqPeriod.label}: ${fmtAmt(reqOps.expensesTotal, currency)}`);
      pushSourceIf(srcIds, 'report:ORV-067');
      detailLines.push(`- عدد عمليات المصروفات: ${fmtInt(reqOps.expensesCount)}`);
      if (hasSalesPerm) {
        lines.push(`- الفرق (المبيعات − المصروفات): ${fmtAmt(reqOps.salesMinusExpenses, currency)}`);
      }
    }
    if (wantsExpenses && hasSalesPerm && hasExpensePerm) {
      lines.push('ملاحظة: الفرق بين المبيعات والمصروفات لا يمثل صافي الربح لأنه لا يشمل تكلفة البضاعة.');
    }

    if (lines.length === 0) {
      return {
        reply: `مقارنة ${reqPeriod.label} (${dateRange}):\nغير مصرح لك بعرض أرقام المبيعات أو المصروفات حسب صلاحياتك الحالية.`,
        details: '',
        actions: [],
        sources: [],
        drafts: [],
        whatsappActions: [],
      };
    }

    if (hasPurchasePerm && !wantsPurchases) {
      detailLines.push(`- مشتريات ${reqPeriod.label}: ${fmtAmt(reqOps.purchasesTotal, currency)}`);
    }
    if (hasExpensePerm && !wantsExpenses) {
      detailLines.push(`- مصروفات ${reqPeriod.label}: ${fmtAmt(reqOps.expensesTotal, currency)}`);
    }
    if (reqPeriod.from === today && reqPeriod.to === today && hasTodayProfit) {
      detailLines.push(`- صافي ربح اليوم (يشمل تكلفة البضاعة): ${fmtAmt(fin.todayNetProfit, currency)}`);
      pushSourceIf(srcIds, fin.sources?.income || 'report:ORV-093');
    } else if (reqInc && typeof reqInc.netProfit === 'number') {
      detailLines.push(`- تكلفة البضاعة (${reqPeriod.label}): ${fmtAmt(reqInc.cogs, currency)}`);
      detailLines.push(`- صافي ربح ${reqPeriod.label} (يشمل تكلفة البضاعة): ${fmtAmt(reqInc.netProfit, currency)}`);
      pushSourceIf(srcIds, fin?.sources?.income || 'report:ORV-093');
    }

    const headingTitle = wantsPurchases && !/مصروف/.test(q)
      ? `مقارنة المبيعات والمشتريات — ${reqPeriod.label} (${dateRange}):`
      : `مقارنة المبيعات والمصروفات — ${reqPeriod.label} (${dateRange}):`;

    return {
      reply: `${headingTitle}\n${lines.join('\n')}`,
      details: detailLines.length ? `تفاصيل ${reqPeriod.label} (${dateRange}):\n${detailLines.join('\n')}` : '',
      actions: [],
      sources: buildQuickSources(srcIds, ctx.sourceRegistry),
      drafts: [],
      whatsappActions: [],
    };
  }

  if (isDailySummary) {
    const topLines: string[] = [];
    const srcIds: string[] = [];
    if (todayOps && hasSalesPerm && topLines.length < 5) {
      topLines.push(`- مبيعات اليوم: ${fmtAmt(todayOps.salesTotal, currency)}`);
      pushSourceIf(srcIds, 'report:ORV-012');
    }
    if (todayOps && hasReceiptPerm && topLines.length < 5) {
      topLines.push(`- تحصيلات اليوم: ${fmtAmt(todayOps.receiptsTotal, currency)}`);
    }
    if (todayOps && hasExpensePerm && topLines.length < 5) {
      topLines.push(`- مصروفات اليوم: ${fmtAmt(todayOps.expensesTotal, currency)}`);
      pushSourceIf(srcIds, 'report:ORV-067');
    }
    if (hasTodayProfit && topLines.length < 5) {
      topLines.push(`- صافي ربح اليوم: ${fmtAmt(fin.todayNetProfit, currency)}`);
      pushSourceIf(srcIds, fin.sources?.income || 'report:ORV-093');
    }
    if (hasCash && topLines.length < 5) {
      topLines.push(`- السيولة المتاحة: ${fmtAmt(fin.totalCashAndBanks, currency)}`);
      pushSourceIf(srcIds, fin.sources?.treasury || 'report:ORV-071');
    }
    if (overdueSummary && topLines.length < 5) {
      topLines.push(`- المتأخرات: ${fmtAmt(overdueSummary.totalRemaining, currency)}`);
      pushSourceIf(srcIds, overdueSummary.sourceId);
    }
    if (invSummary && topLines.length < 5) {
      topLines.push(`- أصناف منخفضة: ${fmtInt(invSummary.lowStockCount)}`);
      pushSourceIf(srcIds, canView('ORV-049') ? 'report:ORV-049' : invSummary.sourceId);
    }
    if (custodyTotals && topLines.length < 5) {
      topLines.push(`- رصيد العهدة: ${fmtAmt(custodyTotals.totalCash, currency)}`);
      pushSourceIf(srcIds, custodyTotals.sourceId || 'report:ORV-058');
    }

    if (topLines.length === 0) {
      return {
        reply: 'ملخص اليوم:\nغير مصرح لك بعرض مؤشرات ملخص اليوم حسب صلاحياتك الحالية.',
        details: '',
        actions: [],
        sources: [],
        drafts: [],
        whatsappActions: [],
      };
    }

    const detailSections: string[] = [];
    if (todayOps) {
      const lines: string[] = [];
      if (hasSalesPerm) {
        lines.push(`- عدد فواتير المبيعات: ${fmtInt(todayOps.salesCount)}`);
        lines.push(`- مرتجعات المبيعات: ${fmtAmt(todayOps.returnsTotal, currency)}`);
      }
      if (hasPurchasePerm) {
        lines.push(`- مشتريات اليوم: ${fmtAmt(todayOps.purchasesTotal, currency)}`);
        lines.push(`- عدد فواتير المشتريات: ${fmtInt(todayOps.purchasesCount)}`);
        pushSourceIf(srcIds, 'report:ORV-036');
      }
      if (hasReceiptPerm) lines.push(`- عدد سندات القبض: ${fmtInt(todayOps.receiptsCount)}`);
      if (hasExpensePerm) lines.push(`- مدفوعات الموردين: ${fmtAmt(todayOps.paymentsTotal, currency)}`);
      if (lines.length) detailSections.push(`عمليات اليوم (${today}):\n${lines.join('\n')}`);
    }
    if (fin) {
      const lines = [
        `- الصندوق: ${fmtAmt(fin.cashBox, currency)}`,
        `- البنك: ${fmtAmt(fin.bankBalance, currency)}`,
      ];
      if (typeof fin.receivablesAR === 'number') lines.push(`- مستحقات العملاء: ${fmtAmt(fin.receivablesAR, currency)}`);
      if (typeof fin.payablesAP === 'number') lines.push(`- مستحقات الموردين: ${fmtAmt(fin.payablesAP, currency)}`);
      if (typeof fin.vatNetDue === 'number') {
        lines.push(`- صافي الضريبة المستحقة: ${fmtAmt(fin.vatNetDue, currency)}`);
        pushSourceIf(srcIds, fin.sources?.balanceSheetAndVat || 'report:ORV-094');
      }
      if (typeof fin.netProfit === 'number') lines.push(`- صافي الربح التراكمي: ${fmtAmt(fin.netProfit, currency)}`);
      detailSections.push(`الوضع المالي:\n${lines.join('\n')}`);
    }
    if (overdueSummary) {
      detailSections.push(
        `الفواتير المتأخرة:\n- عدد الفواتير المتأخرة: ${fmtInt(overdueSummary.totalCount)}\n- إجمالي المتبقي المتأخر: ${fmtAmt(overdueSummary.totalRemaining, currency)}`,
      );
      pushSourceIf(srcIds, overdueSummary.sourceId);
    }
    if (invSummary) {
      detailSections.push(
        `المخزون:\n- إجمالي الأصناف: ${fmtInt(invSummary.itemsTotalCount)}\n- أصناف منخفضة: ${fmtInt(invSummary.lowStockCount)}`,
      );
      pushSourceIf(srcIds, canView('ORV-049') ? 'report:ORV-049' : invSummary.sourceId);
    }
    if (notifs.length > 0) {
      const cleanNotifs = notifs
        .slice(0, 3)
        .map((n) => String(n.text || '').replace(/\s*\[[A-Z_]+:[^\]]+\]/g, '').trim())
        .filter(Boolean);
      if (cleanNotifs.length) {
        detailSections.push(`آخر التنبيهات:\n${cleanNotifs.map((t) => `- ${t}`).join('\n')}`);
      }
    }

    return {
      reply: `ملخص اليوم:\n${topLines.join('\n')}`,
      details: detailSections.join('\n\n'),
      actions: [],
      sources: buildQuickSources(srcIds, ctx.sourceRegistry),
      drafts: [],
      whatsappActions: [],
    };
  }

  if (isTreasury) {
    if (!fin) {
      return {
        reply: 'حالة الخزينة:\nغير مصرح لك بعرض أرصدة الصندوق والبنك حسب صلاحياتك.',
        details: '',
        actions: [],
        sources: [],
        drafts: [],
        whatsappActions: [],
      };
    }
    const lines = [
      `- الصندوق: ${fmtAmt(fin.cashBox, currency)}`,
      `- البنك: ${fmtAmt(fin.bankBalance, currency)}`,
      `- إجمالي السيولة: ${fmtAmt(fin.totalCashAndBanks, currency)}`,
    ];
    if (typeof fin.custodyCash === 'number') lines.push(`- عهدة نقدية: ${fmtAmt(fin.custodyCash, currency)}`);
    if (typeof fin.vatNetDue === 'number') lines.push(`- صافي الضريبة المستحقة: ${fmtAmt(fin.vatNetDue, currency)}`);
    const srcIds = [fin.sources?.treasury, fin.sources?.balanceSheetAndVat].filter(Boolean) as string[];
    return {
      reply: `حالة الخزينة:\n${lines.join('\n')}`,
      details: '',
      actions: [],
      sources: buildQuickSources(srcIds, ctx.sourceRegistry),
      drafts: [],
      whatsappActions: [],
    };
  }

  if (isOverdue) {
    if (!overdueSummary) {
      return {
        reply: 'الفواتير المتأخرة:\nغير مصرح لك بعرض الفواتير المتأخرة حسب صلاحياتك.',
        details: '',
        actions: [],
        sources: [],
        drafts: [],
        whatsappActions: [],
      };
    }
    if (Number(overdueSummary.totalCount || 0) === 0) {
      return {
        reply: 'الفواتير المتأخرة:\n- عدد الفواتير المتأخرة: 0\nلا توجد فواتير متأخرة حالياً.',
        details: '',
        actions: [],
        sources: buildQuickSources([overdueSummary.sourceId].filter(Boolean), ctx.sourceRegistry),
        drafts: [],
        whatsappActions: [],
      };
    }
    const topInv = overdueInvoices.slice(0, 6);
    const lines = [
      `- عدد الفواتير المتأخرة: ${fmtInt(overdueSummary.totalCount)}`,
      `- إجمالي المتبقي المتأخر: ${fmtAmt(overdueSummary.totalRemaining, currency)}`,
    ];
    const detailsLines = topInv.map((o) => `- ${o.code} (${o.customer}): ${fmtAmt(o.remaining, currency)} — استحقاق ${o.dueDate || o.date}`);
    const srcIds = [overdueSummary.sourceId, ...topInv.map((o) => String(o.sourceId || '')).filter(Boolean)].filter(Boolean) as string[];
    return {
      reply: `الفواتير المتأخرة:\n${lines.join('\n')}`,
      details: detailsLines.length ? `أكبر الفواتير المتأخرة:\n${detailsLines.join('\n')}` : '',
      actions: [],
      sources: buildQuickSources(srcIds, ctx.sourceRegistry),
      drafts: [],
      whatsappActions: [],
    };
  }

  if (isLowStock) {
    if (!invSummary) {
      return {
        reply: 'مخزون منخفض:\nغير مصرح لك بعرض بيانات المخزون حسب صلاحياتك.',
        details: '',
        actions: [],
        sources: [],
        drafts: [],
        whatsappActions: [],
      };
    }
    const invSrc = canView('ORV-049') ? 'report:ORV-049' : String(invSummary.sourceId || 'report:ORV-042');
    if (lowStockItems.length === 0) {
      return {
        reply: 'مخزون منخفض:\n- عدد الأصناف المنخفضة: 0\nلا توجد نواقص حالياً.',
        details: '',
        actions: [],
        sources: buildQuickSources([invSrc], ctx.sourceRegistry),
        drafts: [],
        whatsappActions: [],
      };
    }
    const top = lowStockItems.slice(0, 8);
    const srcIds = [invSrc, ...top.map((i) => String(i.sourceId || '')).filter(Boolean)];
    return {
      reply: `مخزون منخفض:\n- عدد الأصناف المنخفضة: ${fmtInt(invSummary.lowStockCount)}\n\nأبرز الأصناف:\n${top.slice(0, 5).map((i) => `- ${i.name}: ${fmtInt(i.qty)} ${i.unit || ''}`.trim()).join('\n')}`,
      details: top.length > 5 ? `باقي الأصناف:\n${top.slice(5).map((i) => `- ${i.name}: ${fmtInt(i.qty)} ${i.unit || ''}`.trim()).join('\n')}` : '',
      actions: [],
      sources: buildQuickSources(srcIds, ctx.sourceRegistry),
      drafts: [],
      whatsappActions: [],
    };
  }

  if (isRadar) {
    const srcIds: string[] = [];
    if (fin?.sources?.trialBalance) srcIds.push(fin.sources.trialBalance);
    if (anomalies.length === 0) {
      return {
        reply: 'رادار الأخطاء:\n- عدد التنبيهات المكتشفة: 0\nلا توجد أخطاء أو تكرارات ظاهرة حالياً.',
        details: '',
        actions: [],
        sources: buildQuickSources(srcIds, ctx.sourceRegistry),
        drafts: [],
        whatsappActions: [],
      };
    }
    for (const a of anomalies) {
      if (a.sourceId) pushSourceIf(srcIds, String(a.sourceId));
    }
    const fmtAnomaly = (a: Record<string, any>) => `- ${a.note || a.type || 'تنبيه'}: ${typeof a.amount === 'number' ? fmtAmt(a.amount, currency) : `${fmtInt(a.count)} عملية`}`;
    const mainLines = [`- عدد التنبيهات: ${fmtInt(anomalies.length)}`, ...anomalies.slice(0, 4).map(fmtAnomaly)];
    const rest = anomalies.slice(4).map(fmtAnomaly);
    return {
      reply: `رادار الأخطاء:\n${mainLines.join('\n')}`,
      details: rest.length ? `تنبيهات إضافية:\n${rest.join('\n')}` : '',
      actions: [],
      sources: buildQuickSources(srcIds, ctx.sourceRegistry),
      drafts: [],
      whatsappActions: [],
    };
  }

  if (isHealth) {
    const lines: string[] = [];
    const srcIds: string[] = [];
    if (todayOps && hasSalesPerm) {
      lines.push(`- مبيعات اليوم: ${fmtAmt(todayOps.salesTotal, currency)}`);
      pushSourceIf(srcIds, 'report:ORV-012');
    }
    if (hasTodayProfit) {
      lines.push(`- صافي ربح اليوم: ${fmtAmt(fin.todayNetProfit, currency)}`);
      pushSourceIf(srcIds, fin.sources?.income || 'report:ORV-093');
    }
    if (hasCash) {
      lines.push(`- السيولة المتاحة: ${fmtAmt(fin.totalCashAndBanks, currency)}`);
      pushSourceIf(srcIds, fin.sources?.treasury || 'report:ORV-071');
    }
    if (overdueSummary) {
      lines.push(`- المتأخرات: ${fmtAmt(overdueSummary.totalRemaining, currency)}`);
      pushSourceIf(srcIds, overdueSummary.sourceId);
    }
    if (invSummary) {
      lines.push(`- أصناف منخفضة: ${fmtInt(invSummary.lowStockCount)}`);
      pushSourceIf(srcIds, canView('ORV-049') ? 'report:ORV-049' : invSummary.sourceId);
    }
    if (lines.length === 0) {
      return {
        reply: 'صحة النشاط:\nغير مصرح لك بعرض مؤشرات النشاط حسب صلاحياتك.',
        details: '',
        actions: [],
        sources: [],
        drafts: [],
        whatsappActions: [],
      };
    }
    const detailParts: string[] = [];
    if (monthOps && hasSalesPerm) {
      detailParts.push(`أداء الشهر الحالي:\n- مبيعات الشهر: ${fmtAmt(monthOps.salesTotal, currency)}\n- مصروفات الشهر: ${fmtAmt(monthOps.expensesTotal, currency)}`);
    }
    if (fin && typeof fin.trialBalanceBalanced === 'boolean') {
      detailParts.push(`سلامة الحسابات:\n- ميزان المراجعة: ${fin.trialBalanceBalanced ? 'متوازن' : `فرق ${fmtAmt(fin.trialBalanceDiff, currency)}`}`);
      if (fin.sources?.trialBalance) pushSourceIf(srcIds, fin.sources.trialBalance);
    }
    return {
      reply: `صحة النشاط:\n${lines.slice(0, 5).join('\n')}`,
      details: detailParts.join('\n\n'),
      actions: [],
      sources: buildQuickSources(srcIds, ctx.sourceRegistry),
      drafts: [],
      whatsappActions: [],
    };
  }

  if (isLiquidityForecast) {
    if (!fin) {
      return {
        reply: 'توقع السيولة:\nغير مصرح لك بعرض مؤشرات السيولة حسب صلاحياتك.',
        details: '',
        actions: [],
        sources: [],
        drafts: [],
        whatsappActions: [],
      };
    }
    const lines = [
      `- السيولة الحالية: ${fmtAmt(fin.totalCashAndBanks, currency)}`,
      `- مستحقات العملاء: ${fmtAmt(fin.receivablesAR, currency)}`,
      `- مستحقات الموردين: ${fmtAmt(fin.payablesAP, currency)}`,
      `- صافي الضريبة المستحقة: ${fmtAmt(fin.vatNetDue, currency)}`,
    ];
    if (overdueSummary) lines.push(`- متأخرات قيد التحصيل: ${fmtAmt(overdueSummary.totalRemaining, currency)}`);
    const detailParts: string[] = [];
    const srcIds = [fin.sources?.treasury, fin.sources?.balanceSheetAndVat].filter(Boolean) as string[];
    if (arAging?.buckets) {
      detailParts.push(
        `أعمار ذمم العملاء:\n- جارية (0-30 يوم): ${fmtAmt(arAging.buckets.current, currency)}\n- 31 إلى 60 يوم: ${fmtAmt(arAging.buckets.d31_60, currency)}\n- 61 إلى 90 يوم: ${fmtAmt(arAging.buckets.d61_90, currency)}\n- أكثر من 90 يوم: ${fmtAmt(arAging.buckets.d90_plus, currency)}`,
      );
      if (arAging.sourceId) pushSourceIf(srcIds, arAging.sourceId);
    }
    if (apAging?.buckets) {
      detailParts.push(
        `أعمار ذمم الموردين:\n- جارية (0-30 يوم): ${fmtAmt(apAging.buckets.current, currency)}\n- أكثر من 90 يوم: ${fmtAmt(apAging.buckets.d90_plus, currency)}`,
      );
      if (apAging.sourceId) pushSourceIf(srcIds, apAging.sourceId);
    }
    return {
      reply: `توقع السيولة:\n${lines.slice(0, 5).join('\n')}`,
      details: detailParts.join('\n\n'),
      actions: [],
      sources: buildQuickSources(srcIds, ctx.sourceRegistry),
      drafts: [],
      whatsappActions: [],
    };
  }

  if (isWhatsAppReminder) {
    const waRaw = overdueInvoices
      .filter((o) => o.customerPhone)
      .slice(0, 3)
      .map((o) => ({
        label: `تذكير ${o.customer} (${o.code})`,
        phone: String(o.customerPhone),
        text: `السلام عليكم ${o.customer}، نود تذكيركم بلطف بالفاتورة رقم ${o.code} بمبلغ متبقٍ ${fmtAmt(o.remaining, currency)}. شاكرين تعاونكم.`,
      }));
    const wa = validateWhatsAppActions(waRaw, ctx.phoneByNormalized);
    if (wa.length === 0) {
      return {
        reply: 'تذكير واتساب:\nما لقيتها — لا توجد فواتير متأخرة بأرقام جوال صالحة لإرسال تذكير حالياً.',
        details: '',
        actions: [],
        sources: [],
        drafts: [],
        whatsappActions: [],
      };
    }
    const srcIds = overdueInvoices.filter((o) => o.customerPhone).slice(0, 3).map((o) => String(o.sourceId || '')).filter(Boolean);
    return {
      reply: `تذكير واتساب:\n- عدد التذكيرات الجاهزة: ${fmtInt(wa.length)}\nاضغط على زر واتساب أدناه لإرسال التذكير مباشرة.`,
      details: '',
      actions: [],
      sources: buildQuickSources(srcIds, ctx.sourceRegistry),
      drafts: [],
      whatsappActions: wa,
    };
  }

  return null;
}

export async function handleAssistantChat(u: UserSession, rawBody: unknown): Promise<AssistantChatResult> {
  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;
  const image = parseImagePayload(body.image);
  const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';
  const message = rawMessage || (image ? 'سوي سكان لهذه الفاتورة واستخرج كامل بياناتها والأصناف والمبلغ والضريبة، واقترح حفظها أو تسجيلها في القسم المناسب.' : '');

  if (!message) {
    const err = new Error('يرجى كتابة سؤالك أو إرفاق صورة إيصال أولاً.') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  if (message.length > 1500) {
    const err = new Error('الرسالة طويلة جداً، يرجى اختصارها (حد أقصى 1500 حرف).') as Error & { status?: number };
    err.status = 400;
    throw err;
  }

  const rawHistory = Array.isArray(body.history) ? body.history : [];
  const history: HistoryTurn[] = rawHistory
    .slice(-10)
    .filter((h): h is HistoryTurn => {
      if (!h || typeof h !== 'object') return false;
      const r = (h as { role?: unknown }).role;
      const t = (h as { text?: unknown }).text;
      return (r === 'user' || r === 'assistant') && typeof t === 'string' && t.trim().length > 0;
    })
    .map((h) => ({ role: h.role, text: h.text.trim().slice(0, 1200) }));

  const ctx = buildBusinessContext(u, message);
  const today = todayIso();
  if (!image) {
    const fast = tryBuildFastQuickReply(message, ctx, u, today);
    if (fast) return fast;
  }

  const ai = getGeminiClient();
  const allowedScreenSet = new Set(ctx.permittedScreens.map((s) => s.code));

  const systemInstruction = [
    'أنت «المساعد الذكي» الرسمي داخل منصة ORVEX | أورفكس لإدارة الأعمال والمحاسبة (السوق السعودي).',
    'تتحدث باللغة العربية الواضحة والمختصرة والودودة، وتفهم الفصحى واللهجة السعودية والخليجية واليمنية بسلاسة تامة.',
    'تعمل بمبدأ التأكيد البشري (Human-in-the-Loop): لا تنفّذ أي عملية مباشرة، بل تُجهّز «مسودات تأكيد» في حقل drafts يراجعها المستخدم ويضغط اعتماد أو تعديل أو إلغاء.',
    '',
    'القواعد الصارمة:',
    '1. ممنوع منعاً باتاً جمع أو طرح أو حساب أو تقدير أي رقم بنفسك. اعرض فقط الأرقام الجاهزة المحسوبة في SQL على الخادم داخل البيانات المرفقة.',
    '2. إذا سأل المستخدم عن معلومة أو عميل أو صنف أو فاتورة غير موجودة في البيانات المرفقة وليست ضمن الأقسام غير المصرح بها، قل بوضوح: «ما لقيتها» ولا تخمّن أي رقم أو اسم.',
    '3. إذا سأل المستخدم عن قسم أو رقم وارد في unauthorizedTopics، قل بوضوح إنه غير مصرح له بعرض هذه البيانات حسب صلاحياته (ولا تقل «ما لقيتها»).',
    '4. مصادر الأرقام (sources): مع كل رقم تذكره في إجابتك، أدرج مصدره المطابق في حقل sources باستخدام المعرّف id الموجود حرفياً في «المصادر المتاحة» أدناه (مثل report:ORV-093 أو doc:... أو party:... أو item:...) مع value مختصرة ليظهر للمستخدم زر يفتح الفاتورة أو كشف الحساب أو التقرير مباشرة. لا تخترع أي id غير موجود.',
    '5. إذا سأل المستخدم كيف يستخدم ميزة في التطبيق، اشرح له خطوة بخطوة بوضوح وأضف زر الشاشة المناسبة في actions.',
    '6. ترتيب الرد للجوال (إلزامي في كل رد):',
    '   - ضع عنواناً واضحاً لكل قسم في سطر مستقل ينتهي بنقطتين (مثال: المبيعات: أو الفواتير المتأخرة:).',
    '   - ضع كل رقم في سطر مستقل بصيغة «- الاسم: الرقم» ولا تجمع رقمين في سطر واحد أو داخل فقرة متصلة.',
    '   - اترك سطراً فارغاً بين كل قسم وآخر لتكون فواصل الأسطر ظاهرة بوضوح.',
    '   - ممنوع جداول Markdown أو رموز ** أو #.',
    '   - عند طلب «ملخص اليوم» (أو تقرير اليوم / وش صار اليوم): اجعل reply يحتوي فقط على عنوان «ملخص اليوم:» وتحته 5 أرقام كحد أقصى (أهم 5 أرقام مسموحة للمستخدم)، وضع باقي الأرقام والأقسام والتنبيهات داخل حقل details لتظهر تحت زر «التفاصيل». في بقية الأسئلة اترك details فارغاً "" إلا إذا كان الرد طويلاً ويحتاج تفصيلاً إضافياً.',
    '   - عند عرض ربح اليوم استخدم الحقل todayNetProfit وسمّه «صافي ربح اليوم» فقط عندما يسأل المستخدم عن اليوم، ولا تعرضه إطلاقاً عند السؤال عن أمس أو هذا الشهر أو الشهر الماضي أو أي فترة أخرى.',
    '   - عند مقارنة أو السؤال عن فترة محددة (اليوم/أمس/هذا الشهر/الشهر الماضي/تاريخ): اكتب الفترة والتاريخ في العنوان، واجعل جميع أرقام الرد من نفس الفترة داخل requestedPeriodOperations، واستخدم salesMinusExpenses المحسوب في الخادم وسمّه «الفرق (المبيعات − المصروفات)» وليس «صافي الربح» (لأن الربح يشمل تكلفة البضاعة).',
    '7. المسح الضوئي وتوجيه الفواتير (Scan & Smart Routing) — استخدم فقط الأنواع المسموحة في allowedDraftKinds:',
    '   - إذا أرفق المستخدم صورة وقال «سوي سكان» أو «احفظها ملف / أرشيف» فقط بدون تحديد قسم محاسبي: جهّز draft من نوع scan_archive.',
    '   - إذا أرفق صورة وقال «حطها في المشتريات» أو «سجلها في البضاعة / المخزون» أو ظهرت كفاتورة شراء بضاعة بأصناف: جهّز draft من نوع purchase.',
    '   - إذا أرفق صورة أو طلب «حطها في المبيعات / فاتورة بيع»: جهّز draft من نوع sale مع itemId الحقيقي.',
    '   - إذا أرفق صورة إيصال مصروف أو قال «سجل مصروف»: جهّز draft من نوع expense.',
    '   - إذا طلب تسجيل سند قبض/تحصيل من عميل: جهّز draft من نوع receipt.',
    '   - إذا طلب إضافة مهمة أو تذكير: جهّز draft من نوع task.',
    '   - إذا أرفق صورة بدون تحديد القسم: استخرج كامل البيانات بوضوح في reply وجهّز المسودة الأنسب.',
    '8. رادار الأخطاء والسيولة: استخدم anomalyRadar وtreasuryAndFinance وreceivablesAging وoverdueSummary وoverdueInvoices وlowStockItems.',
    '9. تذكيرات واتساب الذكية (whatsappActions): جهّز رسائل عربية مهذبة للعملاء المتأخرين باستخدام أرقام الهاتف الموجودة حرفياً فقط.',
    '10. أزرار الوصول السريع (actions): حتى 4 أزرار من أكواد الشاشات المسموحة فقط.',
    '11. لا تطلب مفاتيح API ولا تذكر تفاصيل تقنية داخلية.',
    '12. أعد دائماً JSON مطابق للـ schema المطلوب.',
  ].join('\n');

  const sourceListText = Array.from(ctx.sourceRegistry.values())
    .slice(0, 60)
    .map((s) => `${s.id}: ${s.label}${s.value ? ` (${s.value})` : ''}`)
    .join('\n');

  const historyLines = history.map((h) => `${h.role === 'user' ? 'المستخدم' : 'المساعد'}: ${h.text}`).join('\n');
  const promptText = [
    'ملخص بيانات المنشأة المحسوب على الخادم (مصرح لهذا المستخدم فقط):',
    JSON.stringify(ctx.summary),
    '',
    'المصادر المتاحة للاستشهاد في sources (استخدم id حرفياً فقط):',
    sourceListText || 'لا توجد مصادر متاحة',
    '',
    'الشاشات المسموحة في actions:',
    ctx.permittedScreens.map((s) => `${s.code}: ${s.label} — ${s.hint}`).join('\n'),
    historyLines ? `\nالمحادثة السابقة:\n${historyLines}` : '',
    `\nطلب المستخدم الآن:\n${message}`,
  ].filter(Boolean).join('\n');

  const inputPayload = image
    ? [
        { type: 'image' as const, mime_type: image.mimeType, data: image.data },
        { type: 'text' as const, text: promptText },
      ]
    : promptText;

  try {
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutHandle = setTimeout(() => {
        const te = new Error('ASSISTANT_TIMEOUT_20S') as Error & { status?: number; code?: string };
        te.status = 504;
        te.code = 'ASSISTANT_TIMEOUT';
        reject(te);
      }, ASSISTANT_TIMEOUT_MS);
    });
    const interaction = await Promise.race([
      ai.interactions.create({
        model: resolveAssistantModel(),
        input: inputPayload,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
          type: 'object',
          properties: {
            reply: { type: 'string', description: 'رد عربي مرتب بعناوين أقسام، وكل رقم في سطر مستقل، وسطر فارغ بين الأقسام. عند طلب ملخص اليوم يحتوي 5 أرقام فقط كحد أقصى.' },
            details: { type: 'string', description: 'باقي الأرقام والأقسام والتفاصيل لعرضها تحت زر «التفاصيل» (مطلوب عند ملخص اليوم أو الردود الطويلة، وإلا نص فارغ).' },
            actions: {
              type: 'array',
              description: 'أزرار فتح شاشات داخل التطبيق (بحد أقصى 4).',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  screen: { type: 'string' },
                },
                required: ['label', 'screen'],
              },
            },
            drafts: {
              type: 'array',
              description: 'مسودات عمليات جاهزة للمراجعة والتأكيد البشري (بحد أقصى 2).',
              items: {
                type: 'object',
                properties: {
                  type: { type: 'string', description: 'expense | receipt | sale | purchase | scan_archive | task' },
                  title: { type: 'string' },
                  category: { type: 'string', description: 'archive | sale | purchase | expense | inventory' },
                  vendorOrParty: { type: 'string' },
                  invoiceNumber: { type: 'string' },
                  amount: { type: 'number' },
                  subtotal: { type: 'number' },
                  taxAmount: { type: 'number' },
                  total: { type: 'number' },
                  taxMode: { type: 'string', description: 'exclusive | inclusive' },
                  expenseItem: { type: 'string' },
                  source: { type: 'string', description: 'cash | bank | custody | rep_paid | personal' },
                  partyId: { type: 'string' },
                  payMethod: { type: 'string', description: 'cash | bank | credit' },
                  date: { type: 'string', description: 'YYYY-MM-DD' },
                  memo: { type: 'string' },
                  taskTitle: { type: 'string' },
                  note: { type: 'string' },
                  lines: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        itemId: { type: 'string' },
                        itemName: { type: 'string' },
                        unitName: { type: 'string' },
                        qty: { type: 'number' },
                        price: { type: 'number' },
                      },
                      required: ['qty'],
                    },
                  },
                },
                required: ['type'],
              },
            },
            sources: {
              type: 'array',
              description: 'مصادر الأرقام المذكورة في الرد (بحد أقصى 6، معرّفات id موجودة حرفياً فقط).',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  label: { type: 'string' },
                  value: { type: 'string' },
                },
                required: ['id'],
              },
            },
            whatsappActions: {
              type: 'array',
              description: 'رسائل واتساب جاهزة لتذكير عملاء متأخرين (بحد أقصى 3، أرقام موجودة فقط).',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  phone: { type: 'string' },
                  text: { type: 'string' },
                },
                required: ['label', 'phone', 'text'],
              },
            },
          },
          required: ['reply', 'actions', 'sources', 'drafts', 'whatsappActions'],
        },
      },
      }),
      timeoutPromise,
    ]).finally(() => {
      if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
    });

    const rawText = (interaction.output_text || '').trim();
    if (!rawText) {
      throw new Error('لم يصل رد من المساعد الذكي، يرجى المحاولة مرة أخرى.');
    }

    let parsed: {
      reply?: string;
      details?: string;
      actions?: Array<{ label?: string; screen?: string }>;
      sources?: unknown;
      drafts?: unknown;
      whatsappActions?: unknown;
    } = {};
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return { reply: rawText, details: '', actions: [], sources: [], drafts: [], whatsappActions: [] };
    }

    const reply = String(parsed.reply || rawText).trim();
    const details = String(parsed.details || '').trim();
    const seen = new Set<string>();
    const actions: AssistantAction[] = [];
    for (const a of Array.isArray(parsed.actions) ? parsed.actions : []) {
      const code = String(a?.screen || '').trim().toUpperCase();
      const label = String(a?.label || '').trim();
      if (!label || !allowedScreenSet.has(code) || seen.has(code)) continue;
      seen.add(code);
      actions.push({ label: label.slice(0, 40), screen: code });
      if (actions.length >= 4) break;
    }

    const sources = validateSources(parsed.sources, ctx.sourceRegistry, ctx.autoSourceIds);
    const sourceScreens = new Set(sources.map((src) => src.screen));
    const dedupedActions = actions.filter((act) => !sourceScreens.has(act.screen));
    const drafts = validateDrafts(parsed.drafts, ctx, u, today);
    const whatsappActions = validateWhatsAppActions(parsed.whatsappActions, ctx.phoneByNormalized);

    return { reply, details, actions: dedupedActions, sources, drafts, whatsappActions };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    const status = (err as { status?: number })?.status;
    const name = err instanceof Error ? err.name : '';
    const code = (err as { code?: string })?.code;
    if (
      status === 504 ||
      status === 408 ||
      code === 'ASSISTANT_TIMEOUT' ||
      name === 'AbortError' ||
      /ASSISTANT_TIMEOUT_20S|aborted|timed?\s*out/i.test(msg)
    ) {
      const e = new Error('استغرق رد المساعد وقتاً أطول من 20 ثانية ولم يكتمل. يرجى الضغط على «إعادة المحاولة».') as Error & { status?: number };
      e.status = 504;
      throw e;
    }
    if (status === 429 || /RESOURCE_EXHAUSTED|quota|429/i.test(msg)) {
      const e = new Error('تم الوصول مؤقتاً إلى حد الاستخدام. يرجى المحاولة بعد قليل.') as Error & { status?: number };
      e.status = 429;
      throw e;
    }
    if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg)) {
      const e = new Error('تعذر التحقق من مفتاح خدمة الذكاء الاصطناعي. يرجى مراجعة Settings > Secrets.') as Error & { status?: number };
      e.status = 502;
      throw e;
    }
    throw err;
  }
}
