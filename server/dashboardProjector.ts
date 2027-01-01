import {
  getBalanceSheet,
  getCustodySummary,
  getIncomeStatement,
  getStockOf,
  getTrialBalance,
} from './accounting.js';
import {
  branchFilterSql,
  canAccessBranchRow,
  canAccessWarehouseLoc,
  canUserViewStockValue,
  getBranchWarehouseIds,
  getUserWarehouseScopeIds,
  isBranchScopedRole,
  isFieldRepUser,
} from './authPolicy.js';
import { canPerm, db, nowIso, r2, todayIso } from './db.js';
import { convertMinorForeignToBase, fromMinor, getCurrencyDecimals, roundMoneyMajor, roundQty } from './money.js';
import { getTenantTargetsBundle } from './targets.js';
import type {
  DashboardActivityItem,
  DashboardKpiItem,
  DashboardProjection,
  DashboardQuickAction,
  DashboardRoleLayout,
  DashboardSectionId,
  DashboardTaskItem,
  RoleKey,
  TenantSettings,
  UserSession,
} from '../src/shared/types.js';

export const DEFAULT_DASHBOARD_SECTION_ORDER: DashboardSectionId[] = [
  'daily_summary',
  'core_modules',
  'secondary_modules',
  'recent_activity',
  'sales_chart',
  'targets_progress',
  'liquidity_summary',
  'tasks_alerts',
  'trial_quota',
];

function formatNumVal(n: number): string {
  const v = r2(n);
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(Math.abs(v) < 0.005 ? 0 : v);
}

function formatCurrencyLabel(currency: string): string {
  const c = (currency || 'SAR').toUpperCase();
  const map: Record<string, string> = {
    SAR: 'ر.س',
    AED: 'د.إ',
    EGP: 'ج.م',
    KWD: 'د.ك',
    QAR: 'ر.ق',
    OMR: 'ر.ع',
    BHD: 'د.ب',
    YER: 'ر.ي',
    USD: '$',
    EUR: '€',
  };
  return map[c] || c;
}

function formatMoneyVal(n: number, currency: string): string {
  const dec = getCurrencyDecimals(currency);
  const v = roundMoneyMajor(n, currency);
  const safe = Math.abs(v) < Math.pow(10, -dec) / 2 ? 0 : v;
  return `${new Intl.NumberFormat('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(safe)} ${formatCurrencyLabel(currency)}`;
}

export function getDashboardRoleLayout(tenantId: string, roleKey: RoleKey): DashboardRoleLayout {
  const row = db
    .prepare('SELECT role_key, hidden_sections_json, section_order_json, updated_by, updated_at FROM dashboard_role_layouts WHERE tenant_id = ? AND role_key = ?')
    .get(tenantId, roleKey) as
    | { role_key: string; hidden_sections_json: string; section_order_json: string; updated_by: string; updated_at: string }
    | undefined;

  if (!row) {
    return {
      roleKey,
      hiddenSections: [],
      sectionOrder: [...DEFAULT_DASHBOARD_SECTION_ORDER],
    };
  }

  let hiddenSections: string[] = [];
  let sectionOrder: string[] = [...DEFAULT_DASHBOARD_SECTION_ORDER];
  try {
    const parsedHidden = JSON.parse(row.hidden_sections_json);
    if (Array.isArray(parsedHidden)) hiddenSections = parsedHidden.map(String);
  } catch {
    hiddenSections = [];
  }
  try {
    const parsedOrder = JSON.parse(row.section_order_json);
    if (Array.isArray(parsedOrder) && parsedOrder.length > 0) {
      const valid = parsedOrder.map(String).filter((s) => DEFAULT_DASHBOARD_SECTION_ORDER.includes(s as DashboardSectionId));
      const missing = DEFAULT_DASHBOARD_SECTION_ORDER.filter((s) => !valid.includes(s));
      sectionOrder = [...valid, ...missing];
    }
  } catch {
    sectionOrder = [...DEFAULT_DASHBOARD_SECTION_ORDER];
  }

  return {
    roleKey,
    hiddenSections,
    sectionOrder,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

export function saveDashboardRoleLayout(
  tenantId: string,
  roleKey: RoleKey,
  hiddenSections: string[],
  sectionOrder: string[],
  updatedBy: string,
): DashboardRoleLayout {
  const allowedSet = new Set<string>(DEFAULT_DASHBOARD_SECTION_ORDER);
  const cleanHidden = Array.from(new Set(hiddenSections.filter((s) => allowedSet.has(s))));
  const cleanOrder = Array.from(new Set(sectionOrder.filter((s) => allowedSet.has(s))));
  for (const def of DEFAULT_DASHBOARD_SECTION_ORDER) {
    if (!cleanOrder.includes(def)) cleanOrder.push(def);
  }
  const now = nowIso();
  db.prepare(
    `INSERT OR REPLACE INTO dashboard_role_layouts (id, tenant_id, role_key, hidden_sections_json, section_order_json, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(`${tenantId}:${roleKey}`, tenantId, roleKey, JSON.stringify(cleanHidden), JSON.stringify(cleanOrder), updatedBy, now);

  return {
    roleKey,
    hiddenSections: cleanHidden,
    sectionOrder: cleanOrder,
    updatedBy,
    updatedAt: now,
  };
}

export function buildDashboardPayloadForRole(
  u: UserSession,
  settings: TenantSettings,
  from: string,
  to: string,
) {
  const tId = u.tenantId;
  const curr = settings.currency || 'SAR';
  const rk = u.roleKey;
  const postedCount = (db.prepare("SELECT COUNT(*) as c FROM docs WHERE tenant_id = ? AND status = 'posted'").get(tId) as { c: number }).c;
  const unreadNotifs = (
    db
      .prepare('SELECT * FROM notifications WHERE tenant_id = ? AND read = 0 ORDER BY at DESC LIMIT 10')
      .all(tId) as Array<{ id: string; kind: string; text: string; screen: string; read: number; at: string }>
  ).map((n) => ({
    ...n,
    text: n.text.replace(/\s*\[DELAY:[^\]]+\]/gi, '').trim(),
  }));

  const adminLayout = getDashboardRoleLayout(tId, rk);

  // ==================== 1. PLATFORM ADMIN (STRICT FINANCIAL ISOLATION) ====================
  if (rk === 'platform') {
    const tenants = db.prepare('SELECT id, name, kind, is_demo, created_at FROM tenants ORDER BY created_at DESC').all() as Array<{
      id: string;
      name: string;
      kind: string;
      is_demo: number;
      created_at: string;
    }>;
    const userCount = (db.prepare('SELECT COUNT(*) as c FROM users WHERE tenant_id = ?').get(tId) as { c: number }).c;
    const apiKeysCount = (db.prepare('SELECT COUNT(*) as c FROM apikeys WHERE tenant_id = ? AND active = 1').get(tId) as { c: number }).c;

    const kindMap: Record<string, number> = {};
    for (const t of tenants) {
      const k = t.kind || 'company';
      kindMap[k] = (kindMap[k] || 0) + 1;
    }
    const kindLabels: Record<string, string> = {
      company: 'توزيع',
      retail: 'تجزئة',
      services: 'خدمات',
      enterprise: 'شامل',
    };

    const platformKpis: DashboardKpiItem[] = [
      { key: 'tenants', label: 'المنشآت المسجلة', value: formatNumVal(tenants.length), sub: 'منشآت معزولة النطاق', tone: 'indigo' },
      { key: 'users', label: 'مستخدمو النطاق', value: formatNumVal(userCount), sub: 'حسابات نشطة ومعطلة', tone: 'emerald' },
      { key: 'apikeys', label: 'مفاتيح الربط النشطة', value: formatNumVal(apiKeysCount), sub: 'واجهات API', tone: 'amber', screen: 'ORV-138' },
      { key: 'server', label: 'حالة الخادم وقاعدة البيانات', value: 'متصل · WAL', sub: 'عزل مالي 100% مفعّل', tone: 'default', screen: 'ORV-139' },
    ];

    const platformTasks: DashboardTaskItem[] = [
      {
        id: 'plt-qa',
        kind: 'sync',
        title: 'فحص مصفوفة الجودة والأمان التلقائية',
        detail: 'تحقق من سلامة 28 اختباراً محاسبياً وأمنياً لعزل المنصة والأدوار',
        severity: 'info',
        screen: 'ORV-139',
      },
      {
        id: 'plt-pkg',
        kind: 'period',
        title: 'مراقبة الاشتراكات وحزمة النشر',
        detail: 'متابعة حدود الباقات وتجهيز حزمة الويب وAndroid',
        severity: 'warn',
        screen: 'ORV-116',
      },
    ];

    const platformProjection: DashboardProjection = {
      roleKey: 'platform',
      focusTitle: 'لوحة الإدارة التقنية للمنصة',
      focusSubtitle: 'مراقبة المنشآت والاشتراكات والجودة بعزل خادمي تام عن البيانات المالية',
      kpis: platformKpis,
      quickActions: [
        { id: 'qa-lab', label: 'مختبر الاختبارات', screen: 'ORV-139', tone: 'primary' },
        { id: 'qa-deploy', label: 'النشر وAndroid', screen: 'ORV-138', tone: 'secondary' },
        { id: 'qa-sub', label: 'الاشتراكات', screen: 'ORV-116', tone: 'secondary' },
      ],
      tasks: platformTasks,
      recentActivities: tenants.slice(0, 5).map((t) => ({
        id: t.id,
        title: t.name,
        subtitle: `منشأة (${kindLabels[t.kind] || t.kind}) · ${t.is_demo ? 'معاينة تجريبية' : 'حساب فعلي'}`,
        at: t.created_at.slice(0, 10),
        screen: 'ORV-116',
      })),
      moduleStats: {},
      chartConfig: {
        enabled: true,
        title: 'توزيع المنشآت حسب قالب النشاط',
        subtitle: 'بيانات تعريفية غير مالية',
        points: Object.entries(kindMap).map(([k, v]) => ({ label: kindLabels[k] || k, value: v })),
      },
      showLiquidityStrip: false,
      showTargetsSection: false,
      adminLayout,
    };

    return {
      roleKey: 'platform' as RoleKey,
      settings,
      postedCount,
      unreadNotifs,
      tenants,
      metrics: {
        tenantsCount: tenants.length,
        usersCount: userCount,
        pendingSync: 0,
        conflicts: 0,
      },
      roleProjection: platformProjection,
    };
  }

  // ==================== SHARED TENANT DATA QUERIES (FILTERED PER ROLE/PERMS BEFORE RETURNING) ====================
  const isRep = isFieldRepUser(u);
  const isIndep = rk === 'sales' && Boolean(u.isIndependent);
  const branchScoped = isBranchScopedRole(u);
  const today = todayIso();

  let docsSql = 'SELECT * FROM docs WHERE tenant_id = ?';
  const docsParams: unknown[] = [tId];
  if (isRep) {
    docsSql += ' AND rep_id = ?';
    docsParams.push(u.repId);
  }
  const docsBf = branchFilterSql('branch_id', u);
  docsSql += docsBf.clause;
  docsParams.push(...docsBf.params);
  docsSql += ' ORDER BY date DESC, created_at DESC';
  const allDocsRaw = db.prepare(docsSql).all(...docsParams) as Array<{
    id: string;
    kind: string;
    code: string;
    date: string;
    party_id: string | null;
    rep_id: string | null;
    branch_id: string | null;
    orig_doc_id: string | null;
    exchange_rate: number | null;
    total: number;
    base_total: number;
    paid: number;
    remaining: number;
    currency: string;
    source: string | null;
    status: string;
    void_reason: string | null;
    memo: string | null;
    created_at: string;
  }>;

  const allDocs = allDocsRaw.map((d) => {
    const docCurr = d.currency || curr;
    const fx = Number(d.exchange_rate || 1) || 1;
    const totalMinor = Math.round(Number(d.total || 0));
    const baseTotalMinorRaw = Math.round(Number(d.base_total || 0));
    const baseTotalMinor = baseTotalMinorRaw !== 0 ? baseTotalMinorRaw : convertMinorForeignToBase(totalMinor, fx, docCurr, curr);
    const paidMinor = Math.round(Number(d.paid || 0));
    const paidBaseMinor = convertMinorForeignToBase(paidMinor, fx, docCurr, curr);
    return {
      ...d,
      currency: docCurr,
      total: fromMinor(totalMinor, docCurr),
      base_total: fromMinor(baseTotalMinor, curr),
      base_total_minor: baseTotalMinor,
      paid: fromMinor(paidMinor, docCurr),
      paid_base_minor: paidBaseMinor,
      remaining: fromMinor(Math.round(Number(d.remaining || 0)), docCurr),
    };
  });

  const partyNamesMap = new Map<string, string>();
  const partyBf = branchFilterSql('branch_id', u);
  let partySql = `SELECT id, type, name, shop_name FROM parties WHERE tenant_id = ?${partyBf.clause}`;
  const partyParams: unknown[] = [tId, ...partyBf.params];
  if (isRep && u.repId) {
    partySql += ' AND (rep_id IS NULL OR rep_id = ?)';
    partyParams.push(u.repId);
  }
  const partiesRows = db
    .prepare(partySql)
    .all(...partyParams) as Array<{
    id: string;
    type: 'customer' | 'supplier';
    name: string;
    shop_name: string;
  }>;
  for (const p of partiesRows) partyNamesMap.set(p.id, p.shop_name || p.name);

  const periodPosted = allDocs.filter((d) => d.status === 'posted' && d.date >= from && d.date <= to);
  const salesDocs = periodPosted.filter((d) => d.kind === 'sale' || d.kind === 'pos');
  const receiptDocs = periodPosted.filter((d) => d.kind === 'receipt' || d.kind === 'installment_payment');
  const purchaseDocs = periodPosted.filter((d) => d.kind === 'purchase');
  const expenseDocs = periodPosted.filter((d) => d.kind === 'expense' && d.source !== 'personal');
  const draftDocs = allDocs.filter((d) => d.status === 'draft');
  const quoteDocs = allDocs.filter((d) => d.kind === 'quote');
  const voidDocs = allDocs.filter((d) => d.status === 'void');

  // Prevent double-counting linked receipts: postDocumentTx increments sale.paid when a linked receipt is posted
  const linkedReceiptsBySaleMinor = new Map<string, number>();
  for (const d of allDocs) {
    if (d.status !== 'posted' || d.kind !== 'receipt' || !d.orig_doc_id) continue;
    linkedReceiptsBySaleMinor.set(d.orig_doc_id, (linkedReceiptsBySaleMinor.get(d.orig_doc_id) || 0) + d.base_total_minor);
  }
  const atSaleCashMinor = salesDocs.reduce((s, x) => {
    const linkedMinor = linkedReceiptsBySaleMinor.get(x.id) || 0;
    return s + Math.max(0, x.paid_base_minor - linkedMinor);
  }, 0);

  const salesTotal = fromMinor(salesDocs.reduce((s, x) => s + x.base_total_minor, 0), curr);
  const purchasesTotal = fromMinor(purchaseDocs.reduce((s, x) => s + x.base_total_minor, 0), curr);
  const collectionsTotal = fromMinor(receiptDocs.reduce((s, x) => s + x.base_total_minor, 0) + atSaleCashMinor, curr);
  const expensesTotal = fromMinor(expenseDocs.reduce((s, x) => s + x.base_total_minor, 0), curr);

  const items = db.prepare('SELECT id, name, min_stock, is_service FROM items WHERE tenant_id = ? AND active = 1').all(tId) as Array<{
    id: string;
    name: string;
    min_stock: number;
    is_service: number;
  }>;
  const whBf = branchFilterSql('branch_id', u);
  const whScopeIds = getUserWarehouseScopeIds(u);
  const allWhRows = db
    .prepare(`SELECT id, kind FROM warehouses WHERE tenant_id = ?${whBf.clause}`)
    .all(tId, ...whBf.params) as Array<{ id: string; kind: string }>;
  const warehousesRows = whScopeIds ? allWhRows.filter((w) => whScopeIds.has(w.id)) : allWhRows;
  const warehousesCount = warehousesRows.length;
  const scopedWhIds = whScopeIds ? Array.from(whScopeIds) : branchScoped ? getBranchWarehouseIds(tId, u.branchId!) : [];
  const hasExplicitWarehouseScope = branchScoped || whScopeIds !== null;

  let inventoryValue = 0;
  let lowStockCount = 0;
  let damagedQtyTotal = 0;
  for (const it of items) {
    if (it.is_service) continue;
    if (!hasExplicitWarehouseScope) {
      const st = getStockOf(tId, it.id, null);
      let dmgTotal = 0;
      const seenDmgLocs = new Set<string>();
      for (const wh of allWhRows) {
        for (const dmgLoc of [`damaged:${wh.id}`, `damaged:wh:${wh.id}`, ...(wh.kind === 'damaged' ? [`wh:${wh.id}`] : [])]) {
          if (seenDmgLocs.has(dmgLoc)) continue;
          seenDmgLocs.add(dmgLoc);
          dmgTotal = roundQty(dmgTotal + Math.max(0, getStockOf(tId, it.id, dmgLoc).qty));
        }
      }
      if (!seenDmgLocs.has(`${tId}:wh-damaged`)) {
        dmgTotal = roundQty(dmgTotal + Math.max(0, getStockOf(tId, it.id, `${tId}:wh-damaged`).qty));
      }
      if (!seenDmgLocs.has(`damaged:${tId}:wh-main`)) {
        dmgTotal = roundQty(dmgTotal + Math.max(0, getStockOf(tId, it.id, `damaged:${tId}:wh-main`).qty));
      }
      inventoryValue = roundMoneyMajor(inventoryValue + st.value, curr);
      damagedQtyTotal = roundQty(damagedQtyTotal + dmgTotal);
      if (st.qty <= it.min_stock) lowStockCount += 1;
    } else {
      let qtySum = 0;
      let valSum = 0;
      let dmgSum = 0;
      for (const whId of scopedWhIds) {
        const st = getStockOf(tId, it.id, `wh:${whId}`);
        qtySum = roundQty(qtySum + st.qty);
        valSum = roundMoneyMajor(valSum + st.value, curr);
        const dmg = getStockOf(tId, it.id, `damaged:wh:${whId}`);
        const dmgLegacy = getStockOf(tId, it.id, `damaged:${whId}`);
        dmgSum = roundQty(dmgSum + Math.max(0, dmg.qty) + Math.max(0, dmgLegacy.qty));
      }
      if (isRep && u.repId) {
        const custSt = getStockOf(tId, it.id, `cust:${u.repId}`);
        qtySum = roundQty(qtySum + custSt.qty);
        valSum = roundMoneyMajor(valSum + custSt.value, curr);
      }
      inventoryValue = roundMoneyMajor(inventoryValue + valSum, curr);
      damagedQtyTotal = roundQty(damagedQtyTotal + dmgSum);
      if (qtySum <= it.min_stock) lowStockCount += 1;
    }
  }

  const custCount = partiesRows.filter((p) => p.type === 'customer').length;
  const supCount = partiesRows.filter((p) => p.type === 'supplier').length;

  const canSeeLedger = rk === 'owner' || canPerm(u.perms, 'ORV-087', 'view');
  const canSeeProfit = rk === 'owner' || canPerm(u.perms, 'ORV-093', 'view');
  const canSeeCash = rk === 'owner' || canPerm(u.perms, 'ORV-071', 'view');
  const canSeeAR = rk === 'owner' || canPerm(u.perms, 'ORV-022', 'view');
  const canSeeAP = rk === 'owner' || canPerm(u.perms, 'ORV-030', 'view');
  const canSeeSales = rk === 'owner' || canPerm(u.perms, 'ORV-012', 'view');
  const canSeePurchases = rk === 'owner' || canPerm(u.perms, 'ORV-036', 'view');
  const canSeeExpenses = rk === 'owner' || canPerm(u.perms, 'ORV-067', 'view');
  const canSeeTargets =
    rk === 'owner' || canPerm(u.perms, 'ORV-109', 'view') || canPerm(u.perms, 'ORV-085', 'view') || canPerm(u.perms, 'ORV-086', 'view');

  const inc = canSeeProfit ? getIncomeStatement(tId, from, to) : null;
  const tb = canSeeLedger ? getTrialBalance(tId) : null;
  const bs = (canSeeCash || canSeeAR || canSeeAP || canSeeLedger) ? getBalanceSheet(tId) : null;

  const custody = u.repId ? getCustodySummary(tId, u.repId) : null;
  const pendingApprovalRows = db
    .prepare("SELECT id, doc_payload_json FROM approvals WHERE tenant_id = ? AND status = 'pending'")
    .all(tId) as Array<{ id: string; doc_payload_json: string }>;
  const pendingApprovals = branchScoped
    ? pendingApprovalRows.filter((row) => {
        try {
          const p = JSON.parse(row.doc_payload_json || '{}') as { branchId?: string | null };
          return canAccessBranchRow(p.branchId, u);
        } catch {
          return false;
        }
      }).length
    : pendingApprovalRows.length;

  const empBf = branchFilterSql('branch_id', u);
  const branchEmployees = db
    .prepare(`SELECT id FROM employees WHERE tenant_id = ? AND active = 1${empBf.clause}`)
    .all(tId, ...empBf.params) as Array<{ id: string }>;
  const empCount = branchEmployees.length;
  const branchEmpIds = new Set(branchEmployees.map((e) => e.id));

  const userBf = branchFilterSql('branch_id', u);
  const activeRepsCount = (
    db
      .prepare(
        `SELECT COUNT(*) as c FROM users WHERE tenant_id = ? AND role_key = 'sales' AND rep_id IS NOT NULL AND COALESCE(is_independent, 0) = 0 AND active = 1${userBf.clause}`,
      )
      .get(tId, ...userBf.params) as { c: number }
  ).c;

  const rawTargetsBundle = canSeeTargets ? getTenantTargetsBundle(tId, isRep ? u.repId : null) : { targets: [], tiers: [] };
  const targetsBundle = {
    ...rawTargetsBundle,
    targets:
      branchScoped && !isRep
        ? rawTargetsBundle.targets.filter((t) => canAccessBranchRow(t.branchId, u))
        : rawTargetsBundle.targets,
  };

  const visitsAll = (
    isRep
      ? db.prepare('SELECT id, party_id, rep_id, status, date, time FROM visits WHERE tenant_id = ? AND rep_id = ? ORDER BY date DESC, sort_order ASC').all(tId, u.repId)
      : db.prepare('SELECT id, party_id, rep_id, status, date, time FROM visits WHERE tenant_id = ? ORDER BY date DESC, sort_order ASC').all(tId)
  ) as Array<{ id: string; party_id: string; rep_id: string | null; status: string; date: string; time: string }>;
  const visitsRows = branchScoped && !isRep ? visitsAll.filter((v) => !v.rep_id || branchEmpIds.has(v.rep_id)) : visitsAll;
  const pendingVisitsToday = visitsRows.filter((v) => v.status !== 'done' && v.date >= today).length;
  const doneVisitsToday = visitsRows.filter((v) => v.status === 'done' && v.date === today).length;

  const tasksAll = (
    isRep
      ? db.prepare('SELECT id, title, rep_id, done, date FROM tasks WHERE tenant_id = ? AND rep_id = ?').all(tId, u.repId)
      : db.prepare('SELECT id, title, rep_id, done, date FROM tasks WHERE tenant_id = ?').all(tId)
  ) as Array<{ id: string; title: string; rep_id: string | null; done: number; date: string }>;
  const tasksRows = branchScoped && !isRep ? tasksAll.filter((t) => !t.rep_id || branchEmpIds.has(t.rep_id)) : tasksAll;
  const openTasksCount = tasksRows.filter((t) => !t.done).length;

  const auditRows = (rk === 'owner' || canPerm(u.perms, 'ORV-078', 'view'))
    ? (db.prepare('SELECT id, action, entity, entity_id, reason, user_name, at FROM audit WHERE tenant_id = ? ORDER BY at DESC LIMIT 15').all(tId) as Array<{
        id: string;
        action: string;
        entity: string;
        entity_id: string;
        reason: string | null;
        user_name: string;
        at: string;
      }>)
    : [];
  const openPurchaseOrders = allDocs.filter((d) => d.kind === 'order' && d.status !== 'void').length;

  // ==================== BUILD PERMISSION-GATED MODULE STATS FOR THE 10 CORE MODULES ====================
  const moduleStats: Record<string, { metricLabel: string; metricValue: string; subLabel: string }> = {};
  if (canPerm(u.perms, 'ORV-012', 'view')) {
    moduleStats.sales = {
      metricLabel: isRep ? 'مبيعاتي' : 'مبيعات الفترة',
      metricValue: formatMoneyVal(salesTotal, curr),
      subLabel: `${salesDocs.length} فاتورة مرحلة`,
    };
  }
  if (canPerm(u.perms, 'ORV-022', 'view')) {
    moduleStats.customers = {
      metricLabel: 'ملفات العملاء',
      metricValue: `${custCount} عميل`,
      subLabel: canSeeAR && bs && !branchScoped ? `ذمم قائمة: ${formatMoneyVal(bs.ar, curr)}` : 'كشوف وحدود الائتمان',
    };
  }
  if (canPerm(u.perms, 'ORV-027', 'view')) {
    moduleStats.collections = {
      metricLabel: 'تحصيلات الفترة',
      metricValue: formatMoneyVal(collectionsTotal, curr),
      subLabel: `${receiptDocs.length} سند قبض معتمد`,
    };
  }
  if (canPerm(u.perms, 'ORV-042', 'view')) {
    const srvCount = items.filter((i) => i.is_service === 1).length;
    moduleStats.products = {
      metricLabel: 'الأصناف النشطة',
      metricValue: `${items.length} صنف`,
      subLabel: `${items.length - srvCount} مخزني · ${srvCount} خدمي`,
    };
  }
  if (canPerm(u.perms, 'ORV-046', 'view')) {
    moduleStats.inventory = {
      metricLabel: 'قيمة المخزون',
      metricValue: formatMoneyVal(inventoryValue, curr),
      subLabel: `${warehousesCount} مستودع · ${lowStockCount} حد الطلب`,
    };
  }
  if (canPerm(u.perms, 'ORV-052', 'view')) {
    const kvRow = (
      db.prepare('SELECT val_json FROM kv WHERE id = ? AND tenant_id = ?').get(`stocktakes:${tId}`, tId) ||
      db.prepare('SELECT val_json FROM kv WHERE id = ? AND tenant_id = ?').get(`${tId}:stocktakes`, tId)
    ) as { val_json: string } | undefined;
    let stocktakeList: Array<{ status?: string; branchId?: string | null }> = [];
    if (kvRow?.val_json) {
      try {
        const parsed = JSON.parse(kvRow.val_json);
        if (Array.isArray(parsed)) stocktakeList = parsed;
      } catch {
        stocktakeList = [];
      }
    }
    const scopedStocktakes = branchScoped ? stocktakeList.filter((s) => canAccessBranchRow(s.branchId, u)) : stocktakeList;
    const openCounts = scopedStocktakes.filter((s) => s.status !== 'approved').length;
    const stocktakeDocs = allDocs.filter((d) => d.kind === 'stocktake').length;
    moduleStats.stocktake = {
      metricLabel: 'محاضر الجرد الفعلي',
      metricValue: `${Math.max(scopedStocktakes.length, stocktakeDocs)} محضر`,
      subLabel: openCounts > 0 ? `${openCounts} مفتوح · مرتبط بالمخزون` : `${warehousesCount} مستودع خاضع للجرد`,
    };
  }
  if (canPerm(u.perms, 'ORV-036', 'view')) {
    moduleStats.purchases = {
      metricLabel: 'مشتريات الفترة',
      metricValue: formatMoneyVal(purchasesTotal, curr),
      subLabel: `${purchaseDocs.length} فاتورة توريد`,
    };
  }
  if (canPerm(u.perms, 'ORV-030', 'view')) {
    moduleStats.suppliers = {
      metricLabel: 'سجل الموردين',
      metricValue: `${supCount} مورد`,
      subLabel: canSeeAP && bs ? `مستحقات: ${formatMoneyVal(bs.ap, curr)}` : 'فواتير وكشوف الموردين',
    };
  }
  if (canPerm(u.perms, 'ORV-067', 'view')) {
    moduleStats.expenses = {
      metricLabel: 'مصروفات الفترة',
      metricValue: formatMoneyVal(expensesTotal, curr),
      subLabel: `${expenseDocs.length} سند مصروف تشغيلي`,
    };
  }
  if (canPerm(u.perms, 'ORV-058', 'view')) {
    const custodyVal = isRep && custody ? custody.cash : bs ? bs.custodyCash : 0;
    const custodySub =
      isRep && custody
        ? `بضاعة العهدة: ${formatMoneyVal(custody.goods, curr)}`
        : pendingApprovals > 0
          ? `${pendingApprovals} عملية بانتظار الاعتماد`
          : 'العهد النقدية والبضاعية';
    moduleStats.custody = {
      metricLabel: isRep ? 'عهدتي النقدية' : 'رصيد العهد النقدية',
      metricValue: formatMoneyVal(custodyVal, curr),
      subLabel: custodySub,
    };
  }
  if (canPerm(u.perms, 'ORV-007', 'view')) {
    moduleStats.dashboard = {
      metricLabel: 'نبض المنشأة',
      metricValue: formatMoneyVal(salesTotal, curr),
      subLabel: `${allDocs.length} عملية · ${unreadNotifs.length} إشعار`,
    };
  }
  if (canPerm(u.perms, 'ORV-077', 'view')) {
    moduleStats.company_activity = {
      metricLabel: 'نشاط المنشأة',
      metricValue: `${allDocs.length + auditRows.length} حركة`,
      subLabel: 'المبيعات، التحصيل، المخزون، والتدقيق',
    };
  }
  if (canPerm(u.perms, 'ORV-079', 'view') || canPerm(u.perms, 'ORV-080', 'view')) {
    moduleStats.employees = {
      metricLabel: 'فريق العمل',
      metricValue: `${empCount} موظف`,
      subLabel: 'البيانات، الحضور، الرواتب والصلاحيات',
    };
    moduleStats.users_roles = {
      metricLabel: 'الفريق والصلاحيات',
      metricValue: `${empCount} موظف`,
      subLabel: 'المستخدمون والأدوار الستة',
    };
  }
  if (canPerm(u.perms, 'ORV-087', 'view') || canPerm(u.perms, 'ORV-071', 'view')) {
    moduleStats.accounting = {
      metricLabel: 'المركز المحاسبي',
      metricValue: formatMoneyVal(bs ? bs.cash + bs.bank : 0, curr),
      subLabel: tb?.balanced ? 'الميزان متوازن ✓' : 'تحتاج مراجعة',
    };
  }
  if (canPerm(u.perms, 'ORV-098', 'view') || canPerm(u.perms, 'ORV-109', 'view')) {
    moduleStats.reports = {
      metricLabel: 'التقارير والأهداف',
      metricValue: inc ? formatMoneyVal(inc.profit, curr) : `${allDocs.length} سجل`,
      subLabel: 'صافي الدخل وأعمار الديون والأهداف',
    };
  }
  if (canPerm(u.perms, 'ORV-141', 'view')) {
    moduleStats.admin_finance = {
      metricLabel: 'الوحدات الإدارية والمالية',
      metricValue: formatMoneyVal(bs ? bs.cash + bs.bank : 0, curr),
      subLabel: 'الصناديق، الأهداف، الأصول، والتقارير',
    };
  }
  if (canPerm(u.perms, 'ORV-110', 'view')) {
    moduleStats.settings = {
      metricLabel: 'إعدادات المنشأة',
      metricValue: '13 مجموعة',
      subLabel: `${settings.currency || 'SAR'} · الضرائب والفروع والنسخ`,
    };
  }

  // ==================== BUILD ROLE-SPECIFIC CHART SERIES ====================
  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return d.toISOString().slice(0, 10);
  });
  const salesChartDays = last7Days.map((dayStr) => ({
    date: dayStr.slice(5),
    total: fromMinor(salesDocs.filter((x) => x.date === dayStr).reduce((s, x) => s + x.base_total_minor, 0), curr),
  }));

  let chartConfig: DashboardProjection['chartConfig'] = {
    enabled: true,
    title: 'حركة المبيعات — آخر 7 أيام',
    subtitle: `القيم المرحلة بالعملة الأساسية (${curr})`,
    points: salesChartDays.map((d) => ({ label: d.date, value: d.total })),
  };

  const isReadOnlyAccountant = rk === 'accountant' && !canPerm(u.perms, 'ORV-089', 'add') && !canPerm(u.perms, 'ORV-072', 'add');

  if (rk === 'stock' && canSeePurchases && !canSeeSales) {
    chartConfig = {
      enabled: true,
      title: 'حركة المشتريات والتوريد — آخر 7 أيام',
      subtitle: `إجمالي فواتير الشراء المرحلة (${curr})`,
      points: last7Days.map((dayStr) => ({
        label: dayStr.slice(5),
        value: fromMinor(purchaseDocs.filter((x) => x.date === dayStr).reduce((s, x) => s + x.base_total_minor, 0), curr),
      })),
    };
  } else if (rk === 'stock') {
    const recentMovesRaw = db
      .prepare('SELECT loc, date, ABS(qty) as q FROM moves WHERE tenant_id = ? AND date >= ?')
      .all(tId, last7Days[0]) as Array<{ loc: string; date: string; q: number }>;
    const recentMoves = branchScoped ? recentMovesRaw.filter((m) => canAccessWarehouseLoc(m.loc, u)) : recentMovesRaw;
    chartConfig = {
      enabled: true,
      title: 'كثافة الحركات المخزنية (وارد / صادر) — آخر 7 أيام',
      subtitle: 'إجمالي الوحدات المتداولة في المستودعات',
      points: last7Days.map((dayStr) => ({
        label: dayStr.slice(5),
        value: roundQty(recentMoves.filter((m) => m.date === dayStr).reduce((s, m) => s + m.q, 0)),
      })),
    };
  } else if (rk === 'supervisor') {
    chartConfig = targetsBundle.targets.length > 0
      ? {
          enabled: true,
          title: 'مقارنة نسب تحقيق أهداف المندوبين (%)',
          subtitle: 'أداء الفريق الحالي مقارنة بالمطلوب',
          points: targetsBundle.targets.slice(0, 6).map((t) => ({
            label: t.repName.split(' ')[0] || t.repName,
            value: Math.round(t.completionPct),
          })),
        }
      : {
          enabled: true,
          title: 'مبيعات الفريق — آخر 7 أيام',
          subtitle: `أداء التحصيل والبيع الميداني (${curr})`,
          points: salesChartDays.map((d) => ({ label: d.date, value: d.total })),
        };
  } else if (isReadOnlyAccountant) {
    chartConfig = {
      enabled: true,
      title: 'حجم المستندات المراجعة — آخر 7 أيام',
      subtitle: `تغطية عمليات البيع والتوريد (${curr})`,
      points: last7Days.map((dayStr) => ({
        label: dayStr.slice(5),
        value: fromMinor(periodPosted.filter((x) => x.date === dayStr).reduce((s, x) => s + x.base_total_minor, 0), curr),
      })),
    };
  } else if (!canSeeSales) {
    chartConfig = {
      enabled: false,
      title: '',
      subtitle: '',
      points: [],
    };
  }

  // ==================== BUILD ROLE-CUSTOMIZED KPIs, QUICK ACTIONS, TASKS & ACTIVITIES ====================
  let focusTitle = 'لوحة التحكم التشغيلية والمالية';
  let focusSubtitle = `${u.roleName} · ${settings.name}`;
  let kpis: DashboardKpiItem[] = [];
  let quickActions: DashboardQuickAction[] = [];
  let tasks: DashboardTaskItem[] = [];
  let showLiquidityStrip = false;
  let showTargetsSection = false;

  const filterActivitiesByPerm = (docsSubset: typeof allDocs): DashboardActivityItem[] =>
    docsSubset.slice(0, 6).map((d) => ({
      id: d.id,
      title: `${d.code}${d.party_id && partyNamesMap.has(d.party_id) ? ` · ${partyNamesMap.get(d.party_id)}` : ''}`,
      subtitle: `${d.kind} · ${d.status === 'void' ? 'ملغى' : d.status === 'draft' ? 'مسودة' : 'مرحل'}`,
      at: d.date,
      amount: d.total,
      currency: d.currency || curr,
      screen: d.kind === 'purchase' || d.kind === 'purchase_return' ? 'ORV-036' : d.kind === 'receipt' ? 'ORV-027' : 'ORV-016',
      param: d.kind === 'sale' || d.kind === 'pos' ? { docId: d.id } : undefined,
    }));

  let recentActivities: DashboardActivityItem[] = filterActivitiesByPerm(allDocs);

  if (rk === 'owner') {
    focusTitle = 'لوحة القيادة التنفيذية لمدير المنشأة';
    focusSubtitle = 'متابعة المبيعات والأرباح والمخزون والفروع والمستخدمين والاعتمادات';
    kpis = [
      { key: 'sales', label: 'مبيعات الفترة', value: formatMoneyVal(salesTotal, curr), sub: `${salesDocs.length} فاتورة مرحلة`, tone: 'indigo', screen: 'ORV-012' },
      { key: 'profit', label: 'صافي الربح المحاسبي', value: formatMoneyVal(inc?.profit || 0, curr), sub: `تكلفة المبيعات ${formatMoneyVal(inc?.cogs || 0, curr)}`, tone: (inc?.profit || 0) >= 0 ? 'emerald' : 'rose', screen: 'ORV-093' },
      { key: 'coll', label: 'إجمالي التحصيلات', value: formatMoneyVal(collectionsTotal, curr), sub: 'سندات قبض ودفع فوري', tone: 'emerald', screen: 'ORV-027' },
      { key: 'exp', label: 'المصروفات التشغيلية', value: formatMoneyVal(expensesTotal, curr), sub: `${empCount} موظف نشط`, tone: 'amber', screen: 'ORV-067' },
    ];
    quickActions = [
      { id: 'new-sale', label: 'فاتورة بيع', screen: 'ORV-013', tone: 'primary' },
      { id: 'new-receipt', label: 'سند قبض', screen: 'ORV-026', tone: 'emerald' },
      { id: 'new-exp', label: 'مصروف', screen: 'ORV-068', tone: 'secondary' },
      { id: 'new-pur', label: 'فاتورة شراء', screen: 'ORV-037', tone: 'secondary' },
    ];
    if (pendingApprovals > 0) {
      tasks.push({ id: 't-appr', kind: 'approval', title: 'اعتمادات عهدة معلقة', detail: `${pendingApprovals} عملية بانتظار المراجعة والاعتماد`, count: pendingApprovals, severity: 'warn', screen: 'ORV-063' });
    }
    if (lowStockCount > 0) {
      tasks.push({ id: 't-low', kind: 'low_stock', title: 'أصناف بلغت حد الطلب', detail: `${lowStockCount} صنف يحتاج إعادة تزويد أو طلب شراء`, count: lowStockCount, severity: 'danger', screen: 'ORV-049' });
    }
    if (draftDocs.length > 0) {
      tasks.push({ id: 't-drf', kind: 'draft', title: 'مسودات مستندات غير مرحلة', detail: `${draftDocs.length} مسودة محفوظة بانتظار المراجعة والترحيل`, count: draftDocs.length, severity: 'info', screen: 'ORV-012' });
    }
    if (tb && !tb.balanced) {
      tasks.push({ id: 't-tb', kind: 'audit', title: 'تنبيه توازن ميزان المراجعة', detail: `يوجد فرق بقيمة ${formatMoneyVal(tb.diff, curr)}`, severity: 'danger', screen: 'ORV-092' });
    }
    showLiquidityStrip = true;
    showTargetsSection = true;
  } else if (rk === 'supervisor') {
    focusTitle = 'لوحة الإشراف التشغيلي والفروع والمندوبين';
    focusSubtitle = 'متابعة الموظفين والمبيعات والمخزون والزيارات والاعتمادات حسب الصلاحية';
    kpis = [
      { key: 'supSales', label: 'مبيعات الفرع والفريق', value: formatMoneyVal(salesTotal, curr), sub: `التحصيل: ${formatMoneyVal(collectionsTotal, curr)}`, tone: 'indigo', screen: 'ORV-012' },
      { key: 'supReps', label: 'فريق المبيعات والمندوبون', value: formatNumVal(activeRepsCount), sub: `${empCount} موظف · ${targetsBundle.targets.length} هدف نشط`, tone: 'emerald', screen: 'ORV-109' },
      { key: 'supVis', label: 'زيارات اليوم المنجزة', value: `${doneVisitsToday} / ${doneVisitsToday + pendingVisitsToday}`, sub: `متبقي ${pendingVisitsToday} زيارة`, tone: pendingVisitsToday > 0 ? 'amber' : 'emerald', screen: 'ORV-106' },
      { key: 'supAppr', label: 'طلبات بانتظار الاعتماد', value: formatNumVal(pendingApprovals), sub: `${lowStockCount} صنف دون حد الطلب`, tone: pendingApprovals > 0 ? 'rose' : 'default', screen: 'ORV-063' },
    ];
    quickActions = [
      { id: 'sup-cust', label: 'اعتمادات العمليات', screen: 'ORV-063', tone: 'primary' },
      { id: 'sup-routes', label: 'خطط السير والزيارات', screen: 'ORV-106', tone: 'emerald' },
      { id: 'sup-tgt', label: 'الأهداف والعمولات', screen: 'ORV-109', tone: 'secondary' },
      { id: 'sup-sale', label: 'فاتورة بيع', screen: 'ORV-013', tone: 'secondary' },
    ];
    if (pendingApprovals > 0) tasks.push({ id: 'sp-appr', kind: 'custody', title: 'اعتمادات عهدة وعمليات معلقة', detail: `${pendingApprovals} عملية تنتظر المراجعة والاعتماد`, count: pendingApprovals, severity: 'warn', screen: 'ORV-063' });
    if (pendingVisitsToday > 0) tasks.push({ id: 'sp-vis', kind: 'visit', title: 'زيارات ميدانية مفتوحة', detail: `${pendingVisitsToday} زيارة لم يتم إثبات إنجازها`, count: pendingVisitsToday, severity: 'info', screen: 'ORV-106' });
    const behindCount = targetsBundle.targets.filter((t) => t.paceStatus === 'behind').length;
    if (behindCount > 0) tasks.push({ id: 'sp-bh', kind: 'overdue', title: 'مندوبون متأخرون عن مسار الهدف', detail: `${behindCount} هدف بمعدل إنجاز أقل من المطلوب يومياً`, count: behindCount, severity: 'danger', screen: 'ORV-109' });
    if (lowStockCount > 0) tasks.push({ id: 'sp-low', kind: 'low_stock', title: 'تنبيهات مخزون الفرع', detail: `${lowStockCount} صنف دون الحد الأدنى`, count: lowStockCount, severity: 'danger', screen: 'ORV-049' });
    if (openTasksCount > 0) tasks.push({ id: 'sp-tsk', kind: 'visit', title: 'مهام متابعة مفتوحة', detail: `${openTasksCount} مهمة قيد التنفيذ`, count: openTasksCount, severity: 'info', screen: 'ORV-011' });
    showLiquidityStrip = canSeeCash && canSeeLedger;
    showTargetsSection = canSeeTargets;
  } else if (rk === 'accountant' && isReadOnlyAccountant) {
    focusTitle = 'لوحة المراجعة والرقابة المالية';
    focusSubtitle = 'مراجعة القيود والمستندات وسجل التعديلات والإلغاءات (عرض وتصدير فقط)';
    kpis = [
      { key: 'auAudit', label: 'حركات سجل التدقيق', value: formatNumVal(auditRows.length), sub: 'آخر العمليات الموثقة بالسبب', tone: 'indigo', screen: 'ORV-078' },
      { key: 'auVoid', label: 'المستندات الملغاة (عكسي)', value: formatNumVal(voidDocs.length), sub: 'تتطلب فحص سبب الإلغاء', tone: voidDocs.length > 0 ? 'rose' : 'emerald', screen: 'ORV-077' },
      { key: 'auTb', label: 'توازن ميزان المراجعة', value: tb?.balanced ? 'متوازن 100%' : `فرق ${tb?.diff || 0}`, sub: 'صلاحية قراءة وتصدير فقط', tone: tb?.balanced ? 'emerald' : 'rose', screen: 'ORV-092' },
      { key: 'auProfit', label: 'صافي الربح المدقق', value: formatMoneyVal(inc?.profit || 0, curr), sub: `المبيعات: ${formatMoneyVal(salesTotal, curr)}`, tone: 'default', screen: 'ORV-093' },
    ];
    quickActions = [
      { id: 'au-log', label: 'سجل التدقيق', screen: 'ORV-078', tone: 'primary' },
      { id: 'au-act', label: 'حركة الشركة', screen: 'ORV-077', tone: 'secondary' },
      { id: 'au-tb', label: 'ميزان المراجعة', screen: 'ORV-092', tone: 'secondary' },
      { id: 'au-rep', label: 'مركز التقارير', screen: 'ORV-098', tone: 'secondary' },
    ];
    if (voidDocs.length > 0) tasks.push({ id: 'au-t1', kind: 'audit', title: 'مستندات ملغاة بقيد عكسي', detail: `${voidDocs.length} مستند ملغى — تحقق من مبررات الإلغاء`, count: voidDocs.length, severity: 'danger', screen: 'ORV-078' });
    if (draftDocs.length > 0) tasks.push({ id: 'au-t2', kind: 'draft', title: 'مستندات مسودة قيد الإعداد', detail: `${draftDocs.length} مستند غير مرحل للمراجعة الوقائية`, count: draftDocs.length, severity: 'info', screen: 'ORV-012' });
    if (auditRows.length > 0) {
      recentActivities = auditRows.slice(0, 6).map((a) => ({
        id: a.id,
        title: `${a.action} · ${a.entity}`,
        subtitle: `${a.user_name}${a.reason ? ` — ${a.reason}` : ''}`,
        at: a.at.slice(0, 10),
        screen: 'ORV-078',
      }));
    }
    showLiquidityStrip = canSeeCash && canSeeLedger;
    showTargetsSection = false;
  } else if (rk === 'accountant') {
    focusTitle = 'لوحة المحاسب والقيود والصناديق والتسويات';
    focusSubtitle = 'الحسابات والصندوق والبنوك، السندات، الديون والمستحقات، المبيعات والمشتريات المحاسبية، والتقارير المالية';
    kpis = [
      { key: 'acProfit', label: 'صافي الربح المحاسبي', value: formatMoneyVal(inc?.profit || 0, curr), sub: `مجمل الربح ${formatMoneyVal(inc?.grossProfit || 0, curr)}`, tone: (inc?.profit || 0) >= 0 ? 'emerald' : 'rose', screen: 'ORV-093' },
      { key: 'acCash', label: 'رصيد الصندوق والبنوك', value: formatMoneyVal((bs?.cash || 0) + (bs?.bank || 0), curr), sub: `العهد: ${formatMoneyVal(bs?.custodyCash || 0, curr)}`, tone: 'indigo', screen: 'ORV-071' },
      { key: 'acArAp', label: 'الذمم والمستحقات', value: formatMoneyVal(bs?.ar || 0, curr), sub: `للموردين: ${formatMoneyVal(bs?.ap || 0, curr)}`, tone: 'amber', screen: 'ORV-035' },
      { key: 'acTb', label: 'توازن ميزان المراجعة', value: tb?.balanced ? 'متوازن 100%' : `فرق ${formatMoneyVal(tb?.diff || 0, curr)}`, sub: `${draftDocs.length} مسودة بانتظار الترحيل`, tone: tb?.balanced ? 'emerald' : 'rose', screen: 'ORV-092' },
    ];
    quickActions = [
      { id: 'ac-jnl', label: 'إضافة قيد يومية', screen: 'ORV-089', tone: 'primary' },
      { id: 'ac-rcp', label: 'سند قبض', screen: 'ORV-026', tone: 'emerald' },
      { id: 'ac-tb', label: 'ميزان المراجعة', screen: 'ORV-092', tone: 'secondary' },
      { id: 'ac-rec', label: 'التسوية البنكية', screen: 'ORV-076', tone: 'secondary' },
    ];
    if (draftDocs.length > 0) tasks.push({ id: 'ac-t1', kind: 'draft', title: 'ترحيل المسودات المعلقة', detail: `${draftDocs.length} مسودة جاهزة للمراجعة والترحيل المحاسبي`, count: draftDocs.length, severity: 'warn', screen: 'ORV-012' });
    if (pendingApprovals > 0) tasks.push({ id: 'ac-t2', kind: 'approval', title: 'تسويات واعتمادات العهد', detail: `${pendingApprovals} عملية معلقة`, count: pendingApprovals, severity: 'warn', screen: 'ORV-063' });
    if ((bs?.ap || 0) > 0) tasks.push({ id: 'ac-t3', kind: 'overdue', title: 'أعمار مستحقات الموردين', detail: `رصيد قائم بقيمة ${formatMoneyVal(bs?.ap || 0, curr)}`, severity: 'info', screen: 'ORV-035' });
    tasks.push({ id: 'ac-t4', kind: 'period', title: 'مراجعة الإغلاق اليومي وإقفال الفترة', detail: 'مطابقة النقد المتوقع مع الفعلي وإقفال الفترة عند الجاهزية', severity: 'info', screen: 'ORV-066' });
    showLiquidityStrip = canSeeCash && canSeeLedger;
    showTargetsSection = false;
  } else if (rk === 'sales' && isIndep) {
    focusTitle = 'لوحة صاحب النشاط المستقل';
    focusSubtitle = 'إدارة شاملة للمبيعات والمشتريات والمخزون والتحصيل والربحية في حساب مستقل';
    kpis = [
      { key: 'inSales', label: 'مبيعاتك للفترة', value: formatMoneyVal(salesTotal, curr), sub: `${salesDocs.length} فاتورة مرحلة`, tone: 'indigo', screen: 'ORV-012' },
      { key: 'inColl', label: 'إجمالي التحصيلات', value: formatMoneyVal(collectionsTotal, curr), sub: 'نقدي وبنكي', tone: 'emerald', screen: 'ORV-027' },
      { key: 'inExp', label: 'المصروفات التشغيلية', value: formatMoneyVal(expensesTotal, curr), sub: 'مفصول عن المصروف الشخصي', tone: 'amber', screen: 'ORV-067' },
      { key: 'inProf', label: 'صافي الربح التقديري', value: formatMoneyVal(inc?.profit || 0, curr), sub: `المخزون: ${formatMoneyVal(inventoryValue, curr)}`, tone: (inc?.profit || 0) >= 0 ? 'emerald' : 'rose', screen: 'ORV-093' },
    ];
    quickActions = [
      { id: 'in-sale', label: 'فاتورة بيع', screen: 'ORV-013', tone: 'primary' },
      { id: 'in-rcp', label: 'سند قبض', screen: 'ORV-026', tone: 'emerald' },
      { id: 'in-pur', label: 'فاتورة شراء', screen: 'ORV-037', tone: 'secondary' },
      { id: 'in-exp', label: 'مصروف', screen: 'ORV-068', tone: 'secondary' },
    ];
    if (draftDocs.length > 0) tasks.push({ id: 'in-t1', kind: 'draft', title: 'فواتير مسودة بانتظار الترحيل', detail: `${draftDocs.length} مسودة`, count: draftDocs.length, severity: 'info', screen: 'ORV-012' });
    if (lowStockCount > 0) tasks.push({ id: 'in-t2', kind: 'low_stock', title: 'أصناف قاربت النفاد', detail: `${lowStockCount} صنف بلغ حد الطلب`, count: lowStockCount, severity: 'warn', screen: 'ORV-049' });
    if (settings.subscription?.plan === 'trial' && postedCount >= Math.floor((settings.subscription.limit || 40) * 0.75)) {
      tasks.push({ id: 'in-t3', kind: 'period', title: 'الاقتراب من حد باقة التجربة', detail: `تم استهلاك ${postedCount} من ${settings.subscription.limit || 40} عملية`, severity: 'warn', screen: 'ORV-116' });
    }
    showLiquidityStrip = true;
    showTargetsSection = true;
  } else if (rk === 'sales' && isRep) {
    focusTitle = 'لوحة موظف المبيعات والمندوب الميداني';
    focusSubtitle = 'مبيعاتك، عملاؤك، تحصيلك، عهدتك النقدية والبضاعية، وزيارات اليوم';
    const repTargets = targetsBundle.targets[0];
    if (canSeeSales) {
      kpis.push({ key: 'rSales', label: 'مبيعاتي للفترة', value: formatMoneyVal(salesTotal, curr), sub: `${salesDocs.length} فاتورة مرحلة`, tone: 'indigo', screen: 'ORV-012' });
    }
    if (canPerm(u.perms, 'ORV-058', 'view')) {
      kpis.push({ key: 'rCash', label: 'العهدة النقدية المتبقية', value: formatMoneyVal(custody?.cash || 0, curr), sub: `بضاعة العهدة: ${formatMoneyVal(custody?.goods || 0, curr)}`, tone: 'emerald', screen: 'ORV-058' });
    }
    if (canSeeAR) {
      kpis.push({ key: 'rAr', label: 'ذمم عملائي', value: formatMoneyVal(custody?.ar || 0, curr), sub: `تحصيلاتي: ${formatMoneyVal(collectionsTotal, curr)}`, tone: 'amber', screen: 'ORV-022' });
    }
    if (canSeeTargets && repTargets) {
      kpis.push({
        key: 'rDaily',
        label: 'المطلوب يومياً للهدف',
        value: formatMoneyVal(repTargets.requiredDaily, curr),
        sub: `إنجاز ${repTargets.completionPct}%`,
        tone: repTargets.paceStatus === 'behind' ? 'rose' : 'emerald',
        screen: 'ORV-109',
      });
    } else if (canPerm(u.perms, 'ORV-058', 'view')) {
      kpis.push({
        key: 'rOwed',
        label: 'مستحق للمندوب (من جيبه)',
        value: formatMoneyVal(custody?.owedToRep || 0, curr),
        sub: 'مصروفات شخصية مسجلة',
        tone: 'default',
        screen: 'ORV-060',
      });
    }
    quickActions = [
      ...(canPerm(u.perms, 'ORV-013', 'add') ? [{ id: 'rp-sale', label: 'فاتورة بيع', screen: 'ORV-013', tone: 'primary' as const }] : []),
      ...(canPerm(u.perms, 'ORV-026', 'add') ? [{ id: 'rp-rcp', label: 'سند قبض', screen: 'ORV-026', tone: 'secondary' as const }] : []),
      ...(canPerm(u.perms, 'ORV-106', 'view') ? [{ id: 'rp-vis', label: 'خطة السير', screen: 'ORV-106', tone: 'secondary' as const }] : []),
    ];
    if (pendingVisitsToday > 0 && canPerm(u.perms, 'ORV-106', 'view')) {
      tasks.push({ id: 'rp-t1', kind: 'visit', title: 'زيارات عملاء غير منفذة', detail: `${pendingVisitsToday} زيارة مجدولة في خط سيرك`, count: pendingVisitsToday, severity: 'warn', screen: 'ORV-106' });
    }
    if ((custody?.cash || 0) > 0 && canPerm(u.perms, 'ORV-061', 'view')) {
      tasks.push({ id: 'rp-t2', kind: 'custody', title: 'تسليم النقدية أو تصفية العهدة', detail: `رصيد نقدي متاح للتسليم: ${formatMoneyVal(custody?.cash || 0, curr)}`, severity: 'info', screen: 'ORV-061' });
    }
    if (openTasksCount > 0) tasks.push({ id: 'rp-t3', kind: 'visit', title: 'مهام متابعة يومية', detail: `${openTasksCount} مهمة قيد الإنجاز`, count: openTasksCount, severity: 'info', screen: 'ORV-011' });
    showLiquidityStrip = false;
    showTargetsSection = canSeeTargets;
  } else if (rk === 'sales') {
    focusTitle = 'لوحة المبيعات والفواتير';
    focusSubtitle = 'الفواتير، عروض الأسعار، العملاء، والتحصيلات حسب الصلاحيات الممنوحة';
    if (canSeeSales) kpis.push({ key: 'slSales', label: 'مبيعات الفترة', value: formatMoneyVal(salesTotal, curr), sub: `${salesDocs.length} فاتورة مرحلة`, tone: 'indigo', screen: 'ORV-012' });
    if (canPerm(u.perms, 'ORV-027', 'view')) kpis.push({ key: 'slColl', label: 'التحصيلات المنجزة', value: formatMoneyVal(collectionsTotal, curr), sub: `${receiptDocs.length} سند قبض`, tone: 'emerald', screen: 'ORV-027' });
    if (canPerm(u.perms, 'ORV-019', 'view')) kpis.push({ key: 'slQuotes', label: 'عروض الأسعار المفتوحة', value: formatNumVal(quoteDocs.length), sub: 'قابلة للتحويل إلى فاتورة', tone: 'amber', screen: 'ORV-019' });
    if (canSeeAR) kpis.push({ key: 'slAr', label: 'ذمم العملاء للمتابعة', value: formatMoneyVal(bs?.ar || 0, curr), sub: `${custCount} عميل مسجل`, tone: 'default', screen: 'ORV-022' });
    if (kpis.length === 0) kpis.push({ key: 'slBase', label: 'الشاشات المصرحة', value: formatNumVal(Object.keys(u.perms).length), sub: 'صلاحيات مخصصة', tone: 'indigo' });

    quickActions = [
      ...(canPerm(u.perms, 'ORV-013', 'add') ? [{ id: 'sl-inv', label: 'فاتورة بيع', screen: 'ORV-013', tone: 'primary' as const }] : []),
      ...(canPerm(u.perms, 'ORV-019', 'add') ? [{ id: 'sl-qt', label: 'عرض سعر', screen: 'ORV-019', tone: 'secondary' as const }] : []),
      ...(canPerm(u.perms, 'ORV-026', 'add') ? [{ id: 'sl-rcp', label: 'سند قبض', screen: 'ORV-026', tone: 'secondary' as const }] : []),
      ...(canPerm(u.perms, 'ORV-037', 'add') ? [{ id: 'sl-pur', label: 'فاتورة شراء', screen: 'ORV-037', tone: 'secondary' as const }] : []),
    ].slice(0, 4);

    if (draftDocs.length > 0 && canSeeSales) tasks.push({ id: 'sl-t1', kind: 'draft', title: 'فواتير مسودة بانتظار الإكمال', detail: `${draftDocs.length} فاتورة مسودة غير مرحلة`, count: draftDocs.length, severity: 'warn', screen: 'ORV-012' });
    if (quoteDocs.length > 0 && canPerm(u.perms, 'ORV-019', 'view')) tasks.push({ id: 'sl-t2', kind: 'draft', title: 'عروض أسعار بانتظار التحويل', detail: `${quoteDocs.length} عرض سعر جاهز للتحويل لفاتورة`, count: quoteDocs.length, severity: 'info', screen: 'ORV-019' });
    recentActivities = filterActivitiesByPerm(allDocs.filter((d) => ['sale', 'pos', 'quote', 'sale_return', 'receipt', 'installment_payment'].includes(d.kind)));
    showLiquidityStrip = canSeeCash && canSeeLedger;
    showTargetsSection = canSeeTargets;
  } else if (rk === 'stock') {
    focusTitle = 'لوحة أمين المخزون والمستودعات';
    focusSubtitle = canSeePurchases
      ? 'الأصناف، المستودعات، الجرد، وطلبات وفواتير التوريد والشراء'
      : 'الأصناف، المستودعات، التحويلات المخزنية، الجرد، وعزل التالف';
    kpis = [
      { key: 'stVal', label: 'قيمة المخزون بالتكلفة', value: formatMoneyVal(inventoryValue, curr), sub: 'تقييم المستودعات النشطة', tone: 'indigo', screen: 'ORV-042' },
      { key: 'stLow', label: 'أصناف بلغت حد الطلب', value: formatNumVal(lowStockCount), sub: 'تحتاج تعزيز مخزني', tone: lowStockCount > 0 ? 'rose' : 'emerald', screen: 'ORV-049' },
      { key: 'stItems', label: 'إجمالي الأصناف النشطة', value: formatNumVal(items.length), sub: `${warehousesCount} مستودع فعال`, tone: 'emerald', screen: 'ORV-046' },
      canSeePurchases
        ? { key: 'stPur', label: 'مشتريات الفترة', value: formatMoneyVal(purchasesTotal, curr), sub: `${purchaseDocs.length} فاتورة توريد`, tone: 'amber', screen: 'ORV-036' }
        : { key: 'stDmg', label: 'مخزون تالف/معزول', value: formatNumVal(damagedQtyTotal), sub: 'وحدات في مستودع التالف', tone: damagedQtyTotal > 0 ? 'amber' : 'default', screen: 'ORV-050' },
    ];
    quickActions = [
      ...(canPerm(u.perms, 'ORV-048', 'post') ? [{ id: 'st-trf', label: 'صرف وتحويل مخزون', screen: 'ORV-048', tone: 'primary' as const }] : []),
      ...(canPerm(u.perms, 'ORV-053', 'add') ? [{ id: 'st-cnt', label: 'بدء جرد فعلي', screen: 'ORV-053', tone: 'emerald' as const }] : []),
      ...(canPerm(u.perms, 'ORV-037', 'add') ? [{ id: 'st-pur', label: 'فاتورة شراء', screen: 'ORV-037', tone: 'secondary' as const }] : []),
      { id: 'st-bal', label: 'أرصدة الأصناف', screen: 'ORV-042', tone: 'secondary' as const },
      { id: 'st-alt', label: 'حدود الطلب', screen: 'ORV-049', tone: 'secondary' as const },
    ].slice(0, 4);
    if (lowStockCount > 0) tasks.push({ id: 'st-t1', kind: 'low_stock', title: 'أصناف منخفضة أو نفدت', detail: `${lowStockCount} صنف بلغ حد إعادة الطلب`, count: lowStockCount, severity: 'danger', screen: 'ORV-049' });
    if (damagedQtyTotal > 0) tasks.push({ id: 'st-t2', kind: 'low_stock', title: 'عزل ومعالجة التالف', detail: `${damagedQtyTotal} وحدة معزولة في مستودع التالف`, count: damagedQtyTotal, severity: 'warn', screen: 'ORV-050' });
    if (openPurchaseOrders > 0 && canSeePurchases) {
      tasks.push({ id: 'st-t4', kind: 'purchase', title: 'طلبات شراء قيد المتابعة', detail: `${openPurchaseOrders} طلب توريد بانتظار الاستلام`, count: openPurchaseOrders, severity: 'info', screen: 'ORV-041' });
    }
    tasks.push({ id: 'st-t3', kind: 'period', title: 'جرد المستودعات والعد الفعلي', detail: 'مراجعة محاضر الجرد والتحويلات اليومية', severity: 'info', screen: 'ORV-052' });
    recentActivities = filterActivitiesByPerm(allDocs.filter((d) => ['load', 'stock_transfer', 'isolate', 'stocktake', 'purchase', 'purchase_return'].includes(d.kind)));
    showLiquidityStrip = false;
    showTargetsSection = false;
  }

  // Strictly build permission-scoped metrics object without unauthorized financial totals
  const filteredMetrics: Record<string, number | boolean> = {
    lowStockCount,
  };
  if (canUserViewStockValue(u)) {
    filteredMetrics.inventoryValue = inventoryValue;
  }
  if (canSeeSales) {
    filteredMetrics.invoicesCount = salesDocs.length;
    filteredMetrics.salesTotal = salesTotal;
    filteredMetrics.collectionsTotal = collectionsTotal;
  }
  if (canSeePurchases) filteredMetrics.purchasesTotal = purchasesTotal;
  if (canSeeExpenses) filteredMetrics.expensesTotal = expensesTotal;
  if (canSeeAR && bs) filteredMetrics.receivablesTotal = roundMoneyMajor(bs.ar, curr);
  if (canSeeAP && bs) filteredMetrics.payablesTotal = roundMoneyMajor(bs.ap, curr);
  if (canSeeCash && bs) {
    filteredMetrics.cashTotal = roundMoneyMajor(bs.cash + bs.bank, curr);
    filteredMetrics.custodyCashTotal = roundMoneyMajor(bs.custodyCash, curr);
  }
  if (canSeeProfit && inc) {
    filteredMetrics.netProfit = inc.profit;
    filteredMetrics.cogs = inc.cogs;
  }
  if (canSeeLedger && bs && tb) {
    filteredMetrics.taxDue = roundMoneyMajor(bs.taxOut - bs.taxIn, curr);
    filteredMetrics.trialBalanced = tb.balanced;
    filteredMetrics.trialDiff = tb.diff;
  }

  const roleProjection: DashboardProjection = {
    roleKey: rk,
    focusTitle,
    focusSubtitle,
    kpis,
    quickActions,
    tasks,
    recentActivities,
    moduleStats,
    chartConfig,
    showLiquidityStrip,
    showTargetsSection,
    adminLayout,
  };

  return {
    roleKey: rk,
    settings,
    postedCount,
    unreadNotifs,
    pendingApprovals: canPerm(u.perms, 'ORV-063', 'approve') || ['owner', 'supervisor', 'accountant'].includes(rk) || isIndep
      ? pendingApprovals
      : 0,
    custody,
    chartDays: salesChartDays,
    targetSummary: canSeeTargets ? { targets: targetsBundle.targets, tiers: targetsBundle.tiers } : { targets: [], tiers: [] },
    metrics: filteredMetrics,
    roleProjection,
  };
}
