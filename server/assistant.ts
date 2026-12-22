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
import { branchFilterSql, canAccessWarehouseLoc, getUserWarehouseScopeIds, isFieldRepUser } from './authPolicy.js';
import { canPerm, db, r2, todayIso } from './db.js';
import type { UserSession } from '../src/shared/types.js';

const ASSISTANT_MODEL = 'gemini-helium';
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
  actions: AssistantAction[];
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

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error('مفتاح خدمة الذكاء الاصطناعي غير مضبوط حالياً على الخادم. يرجى إضافته من إعدادات المشروع (Settings > Secrets).') as Error & { status?: number };
    err.status = 503;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function sanitizeIsoDate(raw: unknown, fallback: string): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return fallback;
}

function sanitizePhoneDigits(raw: string): string {
  const digits = String(raw || '').replace(/\D+/g, '');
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

function buildBusinessContext(u: UserSession) {
  const tId = u.tenantId;
  const today = todayIso();
  const settings = getTenantSettings(tId);
  const canView = (code: string) => canPerm(u.perms, code, 'view');
  const canAdd = (code: string) => canPerm(u.perms, code, 'add');
  const canViewCost = u.roleKey === 'owner' || u.roleKey === 'accountant' || canView('ORV-051') || canView('ORV-093');
  const permittedScreens = SCREEN_GUIDE.filter((s) => canView(s.code));
  const bf = branchFilterSql('branch_id', u);
  const scopedWh = getUserWarehouseScopeIds(u);
  const isFieldRep = isFieldRepUser(u);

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

  const warehouses = (db
    .prepare('SELECT id, name, kind FROM warehouses WHERE tenant_id = ?')
    .all(tId) as Array<{ id: string; name: string; kind: string }>)
    .filter((w) => canAccessWarehouseLoc(w.id, u));
  const defaultWarehouse = warehouses[0] || null;

  const summary: Record<string, unknown> = {
    today,
    companyName: settings.name,
    currency: settings.currency || 'SAR',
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
  };

  // Financial statements / cash boxes
  if (canView('ORV-087') || canView('ORV-093') || canView('ORV-094') || canView('ORV-071')) {
    const bs = getBalanceSheet(tId);
    const inc = getIncomeStatement(tId);
    const tb = getTrialBalance(tId);
    summary.treasuryAndFinance = {
      cashBox: bs.cash,
      bankBalance: bs.bank,
      custodyCash: bs.custodyCash,
      totalCashAndBanks: r2(bs.cash + bs.bank),
      receivablesAR: bs.ar,
      payablesAP: bs.ap,
      inventoryValue: bs.inv,
      netSales: inc.netSales,
      salesReturns: inc.returns,
      cogs: inc.cogs,
      grossProfit: inc.grossProfit,
      operatingExpenses: inc.opex,
      netProfit: inc.profit,
      vatOutput: bs.taxOut,
      vatInput: bs.taxIn,
      vatNetDue: r2(bs.taxOut - bs.taxIn),
      trialBalanceBalanced: tb.balanced,
      trialBalanceDiff: tb.diff,
    };
  } else if (canView('ORV-071')) {
    summary.treasuryAndFinance = {
      cashBox: getAccountBalance(tId, '1000'),
      bankBalance: getAccountBalance(tId, '1010'),
    };
  }

  // Customers & Suppliers (always fetch refs internally for allowed draft matching)
  const pRows = db
    .prepare(`SELECT id, type, name, phone, credit_limit FROM parties WHERE tenant_id = ? AND active = 1 ${bf.clause} ORDER BY name ASC LIMIT 100`)
    .all(tId, ...bf.params) as Array<{ id: string; type: string; name: string; phone: string; credit_limit: number }>;

  const customers: Array<Record<string, unknown>> = [];
  const suppliers: Array<Record<string, unknown>> = [];
  for (const p of pRows) {
    const bal =
      p.type === 'customer'
        ? r2(getAccountBalance(tId, '1100', p.id))
        : r2(-getAccountBalance(tId, '2000', p.id));
    partyById.set(p.id, { id: p.id, type: p.type, name: p.name, phone: p.phone || '', balance: bal });
    const normPhone = sanitizePhoneDigits(p.phone || '');
    if (normPhone && p.type === 'customer') {
      phoneByNormalized.set(normPhone, { phone: normPhone, name: p.name });
    }
    if (p.type === 'customer' && (canView('ORV-022') || canAdd('ORV-013') || canAdd('ORV-026'))) {
      customers.push({
        id: p.id,
        name: p.name,
        balanceOwedByCustomer: bal,
        creditLimit: r2(p.credit_limit || 0),
        phone: normPhone || undefined,
      });
    } else if (p.type === 'supplier' && (canView('ORV-030') || canAdd('ORV-068'))) {
      suppliers.push({
        id: p.id,
        name: p.name,
        balanceOwedToSupplier: bal,
        phone: normPhone || undefined,
      });
    }
  }
  if (customers.length) summary.customers = customers;
  if (suppliers.length) summary.suppliers = suppliers;

  // Docs summary + deterministic anomaly radar
  const anomalies: Array<Record<string, unknown>> = [];
  if (canView('ORV-012') || canView('ORV-036') || canView('ORV-067')) {
    const docRows = db
      .prepare(
        `SELECT kind, date, due_date, total, base_total, paid, remaining, status, code, party_id, memo
         FROM docs
         WHERE tenant_id = ? AND status = 'posted' ${bf.clause}
         ORDER BY date DESC, posted_at DESC
         LIMIT 300`,
      )
      .all(tId, ...bf.params) as Array<{
        kind: string;
        date: string;
        due_date: string;
        total: number;
        base_total: number;
        paid: number;
        remaining: number;
        status: string;
        code: string;
        party_id: string | null;
        memo: string;
      }>;

    const todayAgg = { salesCount: 0, salesTotal: 0, purchasesCount: 0, purchasesTotal: 0, receiptsTotal: 0, paymentsTotal: 0, expensesTotal: 0, returnsTotal: 0 };
    const monthPrefix = today.slice(0, 7);
    const monthAgg = { salesCount: 0, salesTotal: 0, purchasesTotal: 0, receiptsTotal: 0, expensesTotal: 0 };
    const overdueSales: Array<{ code: string; date: string; dueDate: string; remaining: number; partyId: string | null }> = [];
    const dupBucket = new Map<string, string[]>();

    for (const d of docRows) {
      const amt = r2(d.base_total || d.total || 0);
      if (d.date === today) {
        if (d.kind === 'sale') { todayAgg.salesCount++; todayAgg.salesTotal = r2(todayAgg.salesTotal + amt); }
        else if (d.kind === 'purchase') { todayAgg.purchasesCount++; todayAgg.purchasesTotal = r2(todayAgg.purchasesTotal + amt); }
        else if (d.kind === 'receipt') { todayAgg.receiptsTotal = r2(todayAgg.receiptsTotal + amt); }
        else if (d.kind === 'payment') { todayAgg.paymentsTotal = r2(todayAgg.paymentsTotal + amt); }
        else if (d.kind === 'expense') { todayAgg.expensesTotal = r2(todayAgg.expensesTotal + amt); }
        else if (d.kind === 'sale_return') { todayAgg.returnsTotal = r2(todayAgg.returnsTotal + amt); }
      }
      if (d.date.startsWith(monthPrefix)) {
        if (d.kind === 'sale') { monthAgg.salesCount++; monthAgg.salesTotal = r2(monthAgg.salesTotal + amt); }
        else if (d.kind === 'purchase') { monthAgg.purchasesTotal = r2(monthAgg.purchasesTotal + amt); }
        else if (d.kind === 'receipt') { monthAgg.receiptsTotal = r2(monthAgg.receiptsTotal + amt); }
        else if (d.kind === 'expense') { monthAgg.expensesTotal = r2(monthAgg.expensesTotal + amt); }
      }
      if (d.kind === 'sale' && Number(d.remaining || 0) > 0.01 && ((d.due_date && d.due_date < today) || d.date < today)) {
        overdueSales.push({
          code: d.code,
          date: d.date,
          dueDate: d.due_date || d.date,
          remaining: r2(d.remaining),
          partyId: d.party_id,
        });
      }
      if (['sale', 'purchase', 'expense', 'receipt', 'payment'].includes(d.kind) && amt > 0) {
        const key = `${d.kind}|${d.date}|${d.party_id || ''}|${amt.toFixed(2)}`;
        const arr = dupBucket.get(key) || [];
        arr.push(d.code);
        dupBucket.set(key, arr);
      }
    }

    for (const [k, codes] of dupBucket.entries()) {
      if (codes.length >= 2) {
        const [kind, date, , amtStr] = k.split('|');
        anomalies.push({
          type: 'possible_duplicate',
          kind,
          date,
          amount: Number(amtStr),
          codes: codes.slice(0, 4),
          note: `مستندات متطابقة في النوع والتاريخ والمبلغ (${codes.join(', ')})`,
        });
      }
    }

    summary.todayOperations = todayAgg;
    summary.thisMonthOperations = monthAgg;
    summary.overdueInvoices = overdueSales.slice(0, 15).map((o) => {
      const party = o.partyId ? partyById.get(o.partyId) : undefined;
      return {
        code: o.code,
        customer: party?.name || 'عميل',
        customerPhone: party?.phone ? sanitizePhoneDigits(party.phone) : undefined,
        date: o.date,
        dueDate: o.dueDate,
        remaining: o.remaining,
      };
    });
    summary.recentDocuments = docRows.slice(0, 12).map((d) => ({
      kind: d.kind,
      code: d.code,
      date: d.date,
      total: r2(d.base_total || d.total),
      remaining: r2(d.remaining || 0),
      party: (d.party_id && partyById.get(d.party_id)?.name) || '',
    }));
  }

  // Aging summary
  if (canView('ORV-100') || canView('ORV-027')) {
    const arAging = getAgingBuckets(tId, 'receivable');
    summary.receivablesAging = arAging.buckets;
  }

  // Inventory & Warehouses
  if (canView('ORV-042') || canView('ORV-046') || canView('ORV-142') || canAdd('ORV-013')) {
    const itemRows = db
      .prepare('SELECT id, name, sku, unit_name, price, cost, min_stock, is_service, expiry_date FROM items WHERE tenant_id = ? AND active = 1 ORDER BY name ASC LIMIT 80')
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

    const itemsSummary: Array<Record<string, unknown>> = [];
    const lowStock: Array<Record<string, unknown>> = [];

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
      const byWh: Record<string, number> = {};
      if (scopedWh) {
        for (const wh of warehouses) {
          const st = getStockOf(tId, it.id, wh.id);
          if (Math.abs(st.qty) > 0.001) byWh[wh.name] = r2(st.qty);
          totalQty += st.qty;
        }
      } else {
        totalQty = getStockOf(tId, it.id).qty;
        for (const wh of warehouses) {
          const st = getStockOf(tId, it.id, wh.id);
          if (Math.abs(st.qty) > 0.001) byWh[wh.name] = r2(st.qty);
        }
      }

      const row: Record<string, unknown> = {
        id: it.id,
        name: it.name,
        sku: it.sku || undefined,
        unit: it.unit_name,
        qty: r2(totalQty),
        minStock: r2(it.min_stock),
        price: r2(it.price),
        warehouses: Object.keys(byWh).length > 0 ? byWh : undefined,
      };
      if (canViewCost) {
        row.cost = r2(it.cost);
        if (!it.is_service && it.cost > 0 && it.price > 0 && it.price < it.cost) {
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
      itemsSummary.push(row);

      if (!it.is_service && totalQty <= Number(it.min_stock || 0)) {
        lowStock.push({ name: it.name, qty: r2(totalQty), minStock: r2(it.min_stock), unit: it.unit_name });
      }
    }

    summary.warehouses = warehouses.map((w) => ({ id: w.id, name: w.name }));
    summary.itemsCount = itemRows.length;
    summary.items = itemsSummary;
    summary.lowStockItems = lowStock.slice(0, 25);
  }

  // Custody summary
  if (canView('ORV-058')) {
    const repRows = db
      .prepare("SELECT id, name FROM users WHERE tenant_id = ? AND active = 1 AND (rep_id IS NOT NULL OR role_key = 'sales')")
      .all(tId) as Array<{ id: string; name: string }>;
    const cust = repRows
      .filter((r) => !u.repId || r.id === u.repId || u.roleKey === 'owner' || u.roleKey === 'accountant' || u.roleKey === 'supervisor')
      .slice(0, 12)
      .map((r) => {
        const s = getCustodySummary(tId, r.id);
        return { repName: r.name, cash: s.cash, goodsValue: s.goods, ar: s.ar, expenses: s.expenses, owedToRep: s.owedToRep };
      });
    if (cust.length) summary.custody = cust;
  }

  if (anomalies.length) summary.anomalyRadar = anomalies.slice(0, 12);

  // Smart notifications
  const notifs = db
    .prepare('SELECT kind, text, screen, at, read FROM notifications WHERE tenant_id = ? ORDER BY at DESC LIMIT 12')
    .all(tId) as Array<{ kind: string; text: string; screen: string; at: string; read: number }>;
  summary.notifications = notifs.map((n) => ({ kind: n.kind, text: n.text, screen: n.screen, read: Boolean(n.read), at: n.at }));

  return {
    summary,
    settings,
    permittedScreens,
    allowedDraftKinds,
    partyById,
    itemById,
    phoneByNormalized,
    defaultWarehouse,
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
      const amount = r2(Number(d.amount || 0));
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
      const amount = r2(Number(d.amount || 0));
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
      const rawLines = Array.isArray(d.lines) ? d.lines : [];
      const lines: AssistantDraftSaleLine[] = [];
      const priceLocked = u.roleKey !== 'owner' && (Boolean(ctx.settings.lockPriceOnSale) || !canPerm(u.perms, 'ORV-013', 'edit'));
      for (const rl of rawLines) {
        if (!rl || typeof rl !== 'object') continue;
        const l = rl as Record<string, unknown>;
        const item = ctx.itemById.get(String(l.itemId || '').trim());
        if (!item) continue;
        const qty = r2(Number(l.qty || 0));
        if (!Number.isFinite(qty) || qty <= 0 || qty > 1_000_000) continue;
        const rawPrice = Number(l.price);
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
        note: d.note ? String(d.note).trim().slice(0, 140) : undefined,
      });
    } else if (type === 'purchase') {
      const rawLines = Array.isArray(d.lines) ? d.lines : [];
      const lines: AssistantDraftPurchaseLine[] = [];
      for (const rl of rawLines) {
        if (!rl || typeof rl !== 'object') continue;
        const l = rl as Record<string, unknown>;
        const matchedItem = l.itemId ? ctx.itemById.get(String(l.itemId).trim()) : undefined;
        const qty = r2(Number(l.qty || 1));
        if (!Number.isFinite(qty) || qty <= 0 || qty > 1_000_000) continue;
        const rawPrice = Number(l.price);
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
      const subtotal = Number(d.subtotal) > 0 ? r2(Number(d.subtotal)) : lineSum;
      const taxAmount =
        Number(d.taxAmount) >= 0 && d.taxAmount !== undefined
          ? r2(Number(d.taxAmount))
          : taxEnabled && taxMode === 'exclusive'
            ? r2(lineSum * taxRate)
            : 0;
      const estimatedTotal =
        Number(d.total) > 0
          ? r2(Number(d.total))
          : taxMode === 'exclusive' && taxEnabled
            ? r2(lineSum + taxAmount)
            : lineSum;

      const hasNew = lines.some((x) => x.isNewItem);
      const noteParts: string[] = [];
      if (d.note) noteParts.push(String(d.note).trim().slice(0, 120));
      if (hasNew) noteParts.push('سيتم إضافة الأصناف الجديدة تلقائياً للمخزون عند الاعتماد.');

      out.push({
        type: 'purchase',
        title: String(d.title || 'مسودة فاتورة مشتريات وبضاعة').trim().slice(0, 60),
        partyId: validSupplier?.id || null,
        partyName: validSupplier?.name || String(d.vendorOrParty || 'مورد نقدي').trim().slice(0, 80),
        invoiceNumber: d.invoiceNumber ? String(d.invoiceNumber).trim().slice(0, 50) : undefined,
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
          return {
            name,
            qty: r2(Math.max(0, Number(l.qty || 1) || 1)),
            price: r2(Math.max(0, Number(l.price || 0) || 0)),
          };
        })
        .filter((x): x is { name: string; qty: number; price: number } => Boolean(x));

      out.push({
        type: 'scan_archive',
        title: String(d.title || 'ملف سكان جاهز للحفظ').trim().slice(0, 60),
        category,
        vendorOrParty: String(d.vendorOrParty || '').trim().slice(0, 100),
        invoiceNumber: String(d.invoiceNumber || '').trim().slice(0, 60),
        date: sanitizeIsoDate(d.date, today),
        subtotal: r2(Math.max(0, Number(d.subtotal || 0) || 0)),
        taxAmount: r2(Math.max(0, Number(d.taxAmount || 0) || 0)),
        total: r2(Math.max(0, Number(d.total || d.amount || 0) || 0)),
        memo: String(d.memo || '').trim().slice(0, 200),
        itemsSummary,
        note: d.note ? String(d.note).trim().slice(0, 140) : undefined,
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

  const ai = getGeminiClient();
  const ctx = buildBusinessContext(u);
  const today = todayIso();
  const allowedScreenSet = new Set(ctx.permittedScreens.map((s) => s.code));

  const systemInstruction = [
    'أنت «المساعد الذكي» الرسمي داخل منصة ORVEX | أورفكس لإدارة الأعمال والمحاسبة (السوق السعودي).',
    'تتحدث باللغة العربية الواضحة والمختصرة والودودة، وتفهم اللهجة السعودية والخليجية والعامية العربية بسلاسة.',
    'تعمل بمبدأ التأكيد البشري (Human-in-the-Loop): لا تنفّذ أي عملية مباشرة، بل تُجهّز «مسودات تأكيد» في حقل drafts يراجعها المستخدم ويضغط اعتماد أو تعديل أو إلغاء.',
    '',
    'القواعد الصارمة:',
    '1. لا تخترع أبداً أرقاماً أو عملاء أو أصنافاً أو أرقام هواتف غير موجودة في البيانات المرفقة. اعتمد فقط على الـ id الحقيقي للعملاء والموردين والأصناف عند المطابقة.',
    '2. أجب بشكل مرتب وسهل القراءة على الجوال (نقاط قصيرة واضحة، دون جداول Markdown أو رموز ** كثيرة).',
    '3. المسح الضوئي وتوجيه الفواتير (Scan & Smart Routing) — استخدم فقط الأنواع المسموحة في allowedDraftKinds:',
    '   - إذا أرفق المستخدم صورة وقال «سوي سكان» أو «احفظها ملف / أرشيف» فقط بدون تحديد قسم محاسبي: جهّز draft من نوع scan_archive مع vendorOrParty وinvoiceNumber وdate وsubtotal وtaxAmount وtotal وlines (الأصناف المقروءة) وcategory ("archive").',
    '   - إذا أرفق صورة وقال «حطها في المشتريات» أو «سجلها في البضاعة / المخزون» أو ظهرت كفاتورة شراء بضاعة بأصناف: جهّز draft من نوع purchase مع partyId (إن وُجد مورد مطابق في suppliers)، vendorOrParty، invoiceNumber، payMethod، date، taxMode ("inclusive" أو "exclusive")، subtotal، taxAmount، total، وlines. لكل سطر: إذا طابق صنفاً موجوداً في items ضع itemId الحقيقي؛ وإذا كان الصنف غير موجود في items فضع itemName والكمية qty والسعر price والوحدة unitName (وسيتولى النظام إضافته تلقائياً للمخزون إذا كانت canAddNewItem=true).',
    '   - إذا أرفق صورة أو طلب «حطها في المبيعات / فاتورة بيع»: جهّز draft من نوع sale مع partyId (من customers أو فارغ للبيع النقدي)، payMethod، lines (من items باستخدام itemId وqty وprice الحقيقية).',
    '   - إذا أرفق صورة إيصال مصروف أو قال «سجل مصروف» (مثلاً: بنزين/كهرباء/إيجار/ضيافة): جهّز draft من نوع expense مع amount (الإجمالي النهائي شامل الضريبة)، expenseItem، source، date، memo.',
    '   - إذا طلب تسجيل سند قبض/تحصيل من عميل: جهّز draft من نوع receipt مع partyId الحقيقي من customers، amount، payMethod، date، memo.',
    '   - إذا طلب إضافة مهمة أو تذكير: جهّز draft من نوع task مع taskTitle وdate.',
    '   - إذا أرفق صورة فاتورة بدون تحديد أين يريد وضعها: استخرج كامل البيانات (المورد، رقم الفاتورة، التاريخ، المبلغ قبل الضريبة، الضريبة، الإجمالي، الأصناف) بوضوح في reply. إن كانت إيصال مصروف بسيط فجهّز expense؛ وإن كانت فاتورة بأصناف متعددة فجهّز purchase (أو scan_archive إن لم تتضح) واذكر له أنه يستطيع دائماً الضغط على «حفظ كملف سكان فقط» أو طلب نقلها للمبيعات/المشتريات/المصروفات.',
    '4. قراءة الإيصالات والفواتير العربية والإنجليزية بدقة: استخرج اسم المورد/العميل، رقم الفاتورة، التاريخ (YYYY-MM-DD)، قبل الضريبة، ضريبة القيمة المضافة 15%، والإجمالي النهائي.',
    '5. رادار الأخطاء والسيولة: عند سؤال المستخدم عن "رادار الأخطاء" أو "فحص الحسابات" أو "صحة النشاط" أو "توقع السيولة"، استخدم anomalyRadar وtreasuryAndFinance وreceivablesAging وoverdueInvoices وlowStockItems.',
    '6. تذكيرات واتساب الذكية (whatsappActions): جهّز رسائل عربية مهذبة للعملاء المتأخرين باستخدام أرقام الهاتف الموجودة حرفياً في البيانات فقط.',
    '7. أزرار الوصول السريع (actions): حتى 4 أزرار من أكواد الشاشات المسموحة فقط.',
    '8. لا تطلب مفاتيح API ولا تذكر تفاصيل تقنية داخلية.',
    '9. أعد دائماً JSON مطابق للـ schema المطلوب.',
  ].join('\n');

  const historyLines = history.map((h) => `${h.role === 'user' ? 'المستخدم' : 'المساعد'}: ${h.text}`).join('\n');
  const promptText = [
    'بيانات المنشأة الحية (مصرح لهذا المستخدم فقط):',
    JSON.stringify(ctx.summary),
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
    const interaction = await ai.interactions.create({
      model: ASSISTANT_MODEL,
      input: inputPayload,
      system_instruction: systemInstruction,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            reply: { type: 'string', description: 'رد عربي واضح ومختصر ومناسب للجوال.' },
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
          required: ['reply', 'actions', 'drafts', 'whatsappActions'],
        },
      },
    });

    const rawText = (interaction.output_text || '').trim();
    if (!rawText) {
      throw new Error('لم يصل رد من المساعد الذكي، يرجى المحاولة مرة أخرى.');
    }

    let parsed: {
      reply?: string;
      actions?: Array<{ label?: string; screen?: string }>;
      drafts?: unknown;
      whatsappActions?: unknown;
    } = {};
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return { reply: rawText, actions: [], drafts: [], whatsappActions: [] };
    }

    const reply = String(parsed.reply || rawText).trim();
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

    const drafts = validateDrafts(parsed.drafts, ctx, u, today);
    const whatsappActions = validateWhatsAppActions(parsed.whatsappActions, ctx.phoneByNormalized);

    return { reply, actions, drafts, whatsappActions };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    const status = (err as { status?: number })?.status;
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
