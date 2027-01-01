import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Briefcase,
  ChevronDown,
  ChevronLeft,
  Coins,
  HardHat,
  Landmark,
  MapPin,
  Package,
  PackageX,
  ReceiptText,
  ShoppingBag,
  ShoppingCart,
  TrendingUp,
  Truck,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx, DocRow, ReportsSummaryData } from '../lib/appTypes';
import { formatInt, formatMoney, formatNum, getLocalToday } from '../lib/i18n';
import { Chip, EmptyState, FormattedMoneyValue, SectionTabs, cardCls, inputCls, listGroupCls } from './UiPrimitives';

type ComparePreset = 'day' | 'week' | 'month' | 'custom';

type DomainId =
  | 'sales'
  | 'purchases'
  | 'customers'
  | 'suppliers'
  | 'cash'
  | 'expenses'
  | 'inventory'
  | 'custody'
  | 'reps'
  | 'workers'
  | 'accounting';

interface DomainIndicator {
  id: DomainId;
  title: string;
  sourceLabel: 'فعلي مرحّل' | 'دفتري GL' | 'فعلي تشغيلي';
  allow: boolean;
  icon: React.ComponentType<{ className?: string }>;
  tone: 'brand' | 'income' | 'warning' | 'expense' | 'neutral';
  mainLabel: string;
  mainValue: string;
  mainNum: number;
  prevNum?: number;
  invertDelta?: boolean;
  paidLabel: string;
  paidValue: string;
  dueLabel: string;
  dueValue: string;
  alertCount: number;
  alertText: string;
  primaryScreen: string;
  primaryActionLabel: string;
  secondaryScreen?: string;
  secondaryActionLabel?: string;
  extraRows: Array<{ label: string; value: string; tone?: 'income' | 'expense' | 'warning' | 'default' }>;
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function calcDeltaPct(curr: number, prev: number): number | null {
  if (Math.abs(prev) < 0.01) {
    return Math.abs(curr) < 0.01 ? 0 : null;
  }
  return ((curr - prev) / Math.abs(prev)) * 100;
}

function summarizePostedRange(docs: DocRow[], from: string, to: string) {
  const inRange = docs.filter((d) => d.status === 'posted' && d.date >= from && d.date <= to);
  let salesTotal = 0;
  let salesPaid = 0;
  let salesRem = 0;
  let salesReturns = 0;
  let salesCount = 0;
  let cogs = 0;

  let purchasesTotal = 0;
  let purchasesPaid = 0;
  let purchasesRem = 0;
  let purchaseReturns = 0;
  let purchasesCount = 0;

  let receiptsTotal = 0;
  let paymentsTotal = 0;
  let expensesTotal = 0;
  let expensesPaidCash = 0;
  let expensesFromCustody = 0;
  let expensesPersonal = 0;
  let expensesCount = 0;

  let payrollTotal = 0;

  for (const d of inRange) {
    const base = Number(d.base_total || d.total || 0);
    const paid = Number(d.paid || 0);
    const rem = Number(d.remaining || 0);

    if (d.kind === 'sale' || d.kind === 'pos') {
      salesTotal += base;
      salesPaid += paid;
      salesRem += rem;
      cogs += Number(d.cogs || 0);
      salesCount++;
    } else if (d.kind === 'sale_return') {
      salesReturns += base;
    } else if (d.kind === 'purchase') {
      purchasesTotal += base;
      purchasesPaid += paid;
      purchasesRem += rem;
      purchasesCount++;
    } else if (d.kind === 'purchase_return') {
      purchaseReturns += base;
    } else if (d.kind === 'receipt' || d.kind === 'installment_payment') {
      receiptsTotal += base;
    } else if (d.kind === 'payment') {
      paymentsTotal += base;
    } else if (d.kind === 'expense') {
      expensesTotal += base;
      expensesCount++;
      if (d.source === 'custody') expensesFromCustody += base;
      else if (d.source === 'personal') expensesPersonal += base;
      else expensesPaidCash += base;
    } else if (d.kind === 'payroll') {
      payrollTotal += base;
    }
  }

  const netSales = salesTotal - salesReturns;
  const netPurchases = purchasesTotal - purchaseReturns;
  const periodPostedResult = netSales - cogs - (expensesTotal - expensesPersonal) - payrollTotal;

  return {
    count: inRange.length,
    salesTotal,
    salesPaid,
    salesRem,
    salesReturns,
    salesCount,
    netSales,
    cogs,
    purchasesTotal,
    purchasesPaid,
    purchasesRem,
    purchaseReturns,
    purchasesCount,
    netPurchases,
    receiptsTotal,
    paymentsTotal,
    expensesTotal,
    expensesPaidCash,
    expensesFromCustody,
    expensesPersonal,
    expensesCount,
    payrollTotal,
    periodPostedResult,
  };
}

export function SmartAnalyticsPanel({
  ctx,
  compact = false,
}: {
  ctx: AppCtx;
  compact?: boolean;
}) {
  const today = useMemo(() => getLocalToday(), []);
  const overdueCutoff = useMemo(() => shiftIsoDate(today, -30), [today]);
  const [preset, setPreset] = useState<ComparePreset>('month');
  const [customFromA, setCustomFromA] = useState(() => shiftIsoDate(today, -6));
  const [customToA, setCustomToA] = useState(today);
  const [customFromB, setCustomFromB] = useState(() => shiftIsoDate(today, -13));
  const [customToB, setCustomToB] = useState(() => shiftIsoDate(today, -7));
  const [expandedDomain, setExpandedDomain] = useState<DomainId | null>(null);

  const currency = ctx.settings.currency || 'SAR';

  // Strict RBAC permissions check matching owner vs worker flags
  const canSales = ctx.can('ORV-012', 'view') || ctx.can('ORV-099', 'view');
  const canPurchases = ctx.can('ORV-036', 'view') || ctx.can('ORV-099', 'view');
  const canCustomers = ctx.can('ORV-022', 'view') || ctx.can('ORV-100', 'view');
  const canSuppliers = ctx.can('ORV-030', 'view') || ctx.can('ORV-100', 'view');
  const canCash = ctx.can('ORV-071', 'view') || ctx.can('ORV-087', 'view');
  const canExpenses = ctx.can('ORV-067', 'view') || ctx.can('ORV-070', 'view');
  const canInventory = ctx.can('ORV-042', 'view') || ctx.can('ORV-102', 'view');
  const canCustody = ctx.can('ORV-058', 'view') || ctx.can('ORV-101', 'view');
  const canReps = ctx.can('ORV-106', 'view') || ctx.can('ORV-109', 'view') || ctx.can('ORV-086', 'view');
  const canWorkers = ctx.can('ORV-079', 'view') || ctx.can('ORV-083', 'view');
  const canAccounting = ctx.can('ORV-087', 'view') || ctx.can('ORV-092', 'view') || ctx.can('ORV-093', 'view');

  const ranges = useMemo(() => {
    if (preset === 'day') {
      const yest = shiftIsoDate(today, -1);
      return { labelA: 'اليوم', fromA: today, toA: today, labelB: 'أمس', fromB: yest, toB: yest };
    }
    if (preset === 'week') {
      const fromA = shiftIsoDate(today, -6);
      const fromB = shiftIsoDate(today, -13);
      const toB = shiftIsoDate(today, -7);
      return { labelA: 'آخر 7 أيام', fromA, toA: today, labelB: 'الأسبوع السابق', fromB, toB };
    }
    if (preset === 'month') {
      const monthStart = `${today.slice(0, 7)}-01`;
      const prevMonthEnd = shiftIsoDate(monthStart, -1);
      const prevMonthStart = `${prevMonthEnd.slice(0, 7)}-01`;
      return { labelA: 'هذا الشهر', fromA: monthStart, toA: today, labelB: 'الشهر السابق', fromB: prevMonthStart, toB: prevMonthEnd };
    }
    return { labelA: 'الفترة المحددة', fromA: customFromA, toA: customToA, labelB: 'الفترة المقارنة', fromB: customFromB, toB: customToB };
  }, [preset, today, customFromA, customToA, customFromB, customToB]);

  const [serverSumA, setServerSumA] = useState<ReportsSummaryData | null>(null);
  const [serverSumB, setServerSumB] = useState<ReportsSummaryData | null>(null);

  useEffect(() => {
    if (!ctx.online) return;
    let cancelled = false;
    const qsA = new URLSearchParams({ from: ranges.fromA, to: ranges.toA });
    const qsB = new URLSearchParams({ from: ranges.fromB, to: ranges.toB });
    Promise.allSettled([
      apiFetch<ReportsSummaryData>(`/api/reports/summary?${qsA.toString()}`),
      apiFetch<ReportsSummaryData>(`/api/reports/summary?${qsB.toString()}`),
    ]).then(([resA, resB]) => {
      if (cancelled) return;
      if (resA.status === 'fulfilled') setServerSumA(resA.value);
      if (resB.status === 'fulfilled') setServerSumB(resB.value);
    });
    return () => {
      cancelled = true;
    };
  }, [ranges.fromA, ranges.toA, ranges.fromB, ranges.toB, ctx.online, ctx.docs.length]);

  const toSummaryShape = (srv: ReportsSummaryData | null, fallbackFrom: string, fallbackTo: string) => {
    if (!srv) return summarizePostedRange(ctx.docs, fallbackFrom, fallbackTo);
    return {
      count: srv.counts.postedDocs,
      salesTotal: srv.totals.salesTotal,
      salesPaid: srv.totals.salesPaid,
      salesRem: srv.totals.salesRem,
      salesReturns: srv.totals.saleReturnsTotal,
      salesCount: srv.counts.salesCount,
      netSales: srv.totals.netSales,
      cogs: srv.totals.cogs,
      purchasesTotal: srv.totals.purchasesTotal,
      purchasesPaid: srv.totals.purchasesPaid,
      purchasesRem: srv.totals.purchasesRem,
      purchaseReturns: srv.totals.purchaseReturnsTotal,
      purchasesCount: srv.counts.purchasesCount,
      netPurchases: srv.totals.netPurchases,
      receiptsTotal: srv.totals.receiptsTotal,
      paymentsTotal: srv.totals.paymentsTotal,
      expensesTotal: srv.totals.expensesTotal,
      expensesPaidCash: srv.totals.expensesBySource.cashbox,
      expensesFromCustody: srv.totals.expensesBySource.custody,
      expensesPersonal: srv.totals.expensesBySource.personal,
      expensesCount: srv.counts.expensesCount,
      payrollTotal: srv.totals.payrollTotal,
      periodPostedResult: srv.totals.periodPostedResult,
    };
  };

  const sumA = useMemo(() => toSummaryShape(serverSumA, ranges.fromA, ranges.toA), [serverSumA, ctx.docs, ranges.fromA, ranges.toA]);
  const sumB = useMemo(() => toSummaryShape(serverSumB, ranges.fromB, ranges.toB), [serverSumB, ctx.docs, ranges.fromB, ranges.toB]);

  const indicators = useMemo<DomainIndicator[]>(() => {
    const isOverdueDoc = (d: DocRow) =>
      d.status === 'posted' && Number(d.remaining || 0) > 0.01 && Boolean(d.due_date ? d.due_date < today : d.date < overdueCutoff);

    // Customers (real GL party balances)
    const customers = ctx.parties.filter((p) => p.type === 'customer');
    const custBalance = customers.reduce((s, p) => s + Number(p.balance || 0), 0);
    const custOverCredit = customers.filter((p) => p.credit_limit > 0 && p.balance > p.credit_limit).length;
    const custOverdueDocs = ctx.docs.filter((d) => (d.kind === 'sale' || d.kind === 'pos') && isOverdueDoc(d));

    // Suppliers (real GL party balances)
    const suppliers = ctx.parties.filter((p) => p.type === 'supplier');
    const supBalance = suppliers.reduce((s, p) => s + Number(p.balance || 0), 0);
    const supOverdueDocs = ctx.docs.filter((d) => d.kind === 'purchase' && isOverdueDoc(d));

    // Cash & Banks (actual GL 1000 / 1010 / 1020)
    const cashAccounts = (ctx.accounting?.accounts || []).filter((a) => a.code.startsWith('10') && a.code !== '1005');
    const totalCashBank = cashAccounts.reduce((s, a) => s + Number(a.balance || 0), 0);
    const cashOnly = cashAccounts.filter((a) => a.code === '1000').reduce((s, a) => s + Number(a.balance || 0), 0);
    const bankOnly = cashAccounts.filter((a) => a.code !== '1000').reduce((s, a) => s + Number(a.balance || 0), 0);

    // Inventory (real item qty & valuation)
    const stockItems = ctx.items.filter((i) => !i.is_service);
    const totalStockValue = stockItems.reduce((s, i) => s + Number(i.stockValue || 0), 0);
    const lowStockItems = stockItems.filter((i) => Number(i.stockQty || 0) <= Number(i.min_stock || 0));
    const damagedItems = stockItems.filter((i) => Number(i.damagedQty || 0) > 0);
    const outOfStockItems = stockItems.filter((i) => Number(i.stockQty || 0) <= 0);

    // Custody (real custody balances)
    const custodyCash = ctx.custodyList.reduce((s, c) => s + Number(c.cash || 0), 0);
    const custodyGoods = ctx.custodyList.reduce((s, c) => s + Number(c.goods || 0), 0);
    const custodyOwedToReps = ctx.custodyList.reduce((s, c) => s + Number(c.owedToRep || 0), 0);
    const custodyCollected = ctx.custodyList.reduce((s, c) => s + Number(c.collectedTotal || 0), 0);
    const pendingCustodyApprovals = ctx.approvals.filter((a) => a.status === 'pending').length;

    // Reps (real visits + targets + posted rep sales)
    const visitsInRange = (ctx.ops?.visits || []).filter((v) => v.date >= ranges.fromA && v.date <= ranges.toA);
    const visitsDone = visitsInRange.filter((v) => v.status === 'done' || v.status === 'completed').length;
    const visitsOpen = visitsInRange.length - visitsDone;
    const targetsList = ctx.targetsBundle?.targets || [];
    const targetAchievedPct =
      targetsList.length > 0
        ? targetsList.reduce((s, t) => s + Number(t.completionPct || 0), 0) / targetsList.length
        : 0;
    const repSalesPeriod = serverSumA
      ? serverSumA.totals.repSalesTotal
      : ctx.docs
          .filter((d) => d.status === 'posted' && (d.kind === 'sale' || d.kind === 'pos') && d.rep_id && d.date >= ranges.fromA && d.date <= ranges.toA)
          .reduce((s, d) => s + Number(d.base_total || d.total || 0), 0);

    // Workers (real users/employees & attendance)
    const activeWorkers = (ctx.ops?.users || []).filter((u) => u.active === 1 && u.role_key !== 'owner');
    const employees = (ctx.ops?.employees || []).filter((e) => e.active === 1);
    const totalWorkerCount = Math.max(employees.length, activeWorkers.length);
    const attendanceToday = (ctx.ops?.attendance || []).filter((a) => a.date === today);
    const presentToday = attendanceToday.filter((a) => a.status === 'present' || Boolean(a.check_in)).length;
    const absentToday = Math.max(0, totalWorkerCount - presentToday);

    // Accounting (real GL Trial Balance + Income Statement)
    const tb = ctx.accounting?.trialBalance;
    const inc = ctx.accounting?.incomeStatement;
    const bs = ctx.accounting?.balanceSheet;
    const totalAssets = Number(bs?.totalAssets || 0);
    const totalLiabilities = Number(bs?.totalLiabilities || 0);

    const list: DomainIndicator[] = [
      {
        id: 'sales',
        title: 'المبيعات',
        sourceLabel: 'فعلي مرحّل',
        allow: canSales,
        icon: ShoppingCart,
        tone: 'income',
        mainLabel: `صافي المبيعات (${ranges.labelA})`,
        mainValue: formatMoney(sumA.netSales, currency, ctx.lang),
        mainNum: sumA.netSales,
        prevNum: sumB.netSales,
        paidLabel: 'المقبوض عند البيع',
        paidValue: formatMoney(sumA.salesPaid, currency, ctx.lang),
        dueLabel: 'المتبقي الآجل',
        dueValue: formatMoney(sumA.salesRem, currency, ctx.lang),
        alertCount: custOverdueDocs.length,
        alertText: custOverdueDocs.length > 0 ? `${custOverdueDocs.length} فاتورة متأخرة التحصيل` : 'لا توجد متأخرات',
        primaryScreen: 'ORV-012',
        primaryActionLabel: 'سجل فواتير المبيعات',
        secondaryScreen: 'ORV-099',
        secondaryActionLabel: 'تقرير المبيعات',
        extraRows: [
          { label: 'عدد الفواتير المرحلة', value: formatInt(sumA.salesCount) },
          { label: 'مرتجعات المبيعات', value: formatMoney(sumA.salesReturns, currency, ctx.lang), tone: sumA.salesReturns > 0 ? 'warning' : 'default' },
          { label: 'تكلفة البضاعة المباعة', value: formatMoney(sumA.cogs, currency, ctx.lang) },
        ],
      },
      {
        id: 'purchases',
        title: 'المشتريات',
        sourceLabel: 'فعلي مرحّل',
        allow: canPurchases,
        icon: ShoppingBag,
        tone: 'warning',
        mainLabel: `صافي المشتريات (${ranges.labelA})`,
        mainValue: formatMoney(sumA.netPurchases, currency, ctx.lang),
        mainNum: sumA.netPurchases,
        prevNum: sumB.netPurchases,
        invertDelta: true,
        paidLabel: 'المدفوع عند الشراء',
        paidValue: formatMoney(sumA.purchasesPaid, currency, ctx.lang),
        dueLabel: 'المتبقي للموردين',
        dueValue: formatMoney(sumA.purchasesRem, currency, ctx.lang),
        alertCount: supOverdueDocs.length,
        alertText: supOverdueDocs.length > 0 ? `${supOverdueDocs.length} فاتورة شراء متأخرة` : 'لا توجد فواتير متأخرة',
        primaryScreen: 'ORV-036',
        primaryActionLabel: 'فواتير الشراء',
        secondaryScreen: 'ORV-039',
        secondaryActionLabel: 'مرتجعات الشراء',
        extraRows: [
          { label: 'عدد فواتير الشراء', value: formatInt(sumA.purchasesCount) },
          { label: 'مرتجعات المشتريات', value: formatMoney(sumA.purchaseReturns, currency, ctx.lang) },
          { label: 'إجمالي دفعات الموردين', value: formatMoney(sumA.paymentsTotal, currency, ctx.lang) },
        ],
      },
      {
        id: 'customers',
        title: 'العملاء',
        sourceLabel: 'دفتري GL',
        allow: canCustomers,
        icon: Users,
        tone: custOverdueDocs.length > 0 ? 'expense' : 'brand',
        mainLabel: 'إجمالي ذمم العملاء (ح/1100)',
        mainValue: formatMoney(custBalance, currency, ctx.lang),
        mainNum: custBalance,
        paidLabel: `المقبوض (${ranges.labelA})`,
        paidValue: formatMoney(sumA.receiptsTotal, currency, ctx.lang),
        dueLabel: 'تجاوز حد الائتمان',
        dueValue: `${formatInt(custOverCredit)} عميل`,
        alertCount: custOverdueDocs.length + custOverCredit,
        alertText:
          custOverdueDocs.length > 0
            ? `${custOverdueDocs.length} متأخرة · ${custOverCredit} تجاوز حد`
            : custOverCredit > 0
              ? `${custOverCredit} عميل تجاوز الحد`
              : 'الالتزام منتظم',
        primaryScreen: 'ORV-022',
        primaryActionLabel: 'قائمة العملاء والذمم',
        secondaryScreen: 'ORV-027',
        secondaryActionLabel: 'التحصيلات والمتأخرات',
        extraRows: [
          { label: 'إجمالي العملاء المسجلين', value: formatInt(customers.length) },
          { label: 'عملاء عليهم رصيد', value: formatInt(customers.filter((c) => c.balance > 0.01).length) },
          { label: 'التحصيلات الفترة السابقة', value: formatMoney(sumB.receiptsTotal, currency, ctx.lang) },
        ],
      },
      {
        id: 'suppliers',
        title: 'الموردين',
        sourceLabel: 'دفتري GL',
        allow: canSuppliers,
        icon: Truck,
        tone: supOverdueDocs.length > 0 ? 'expense' : 'warning',
        mainLabel: 'إجمالي مستحقات الموردين (ح/2000)',
        mainValue: formatMoney(supBalance, currency, ctx.lang),
        mainNum: supBalance,
        paidLabel: `المدفوع (${ranges.labelA})`,
        paidValue: formatMoney(sumA.paymentsTotal, currency, ctx.lang),
        dueLabel: 'فواتير متأخرة السداد',
        dueValue: `${formatInt(supOverdueDocs.length)} فاتورة`,
        alertCount: supOverdueDocs.length,
        alertText: supOverdueDocs.length > 0 ? `${supOverdueDocs.length} فاتورة متجاوزة لموعد السداد` : 'جميع الموردين منتظمين',
        primaryScreen: 'ORV-030',
        primaryActionLabel: 'قسم الموردين',
        secondaryScreen: 'ORV-035',
        secondaryActionLabel: 'أعمار المستحقات',
        extraRows: [
          { label: 'عدد الموردين المسجلين', value: formatInt(suppliers.length) },
          { label: 'موردون لهم رصيد مستحق', value: formatInt(suppliers.filter((s) => s.balance > 0.01).length) },
          { label: 'المدفوع الفترة السابقة', value: formatMoney(sumB.paymentsTotal, currency, ctx.lang) },
        ],
      },
      {
        id: 'cash',
        title: 'الصندوق والبنوك',
        sourceLabel: 'دفتري GL',
        allow: canCash,
        icon: Landmark,
        tone: 'income',
        mainLabel: 'إجمالي السيولة الفعلية',
        mainValue: formatMoney(totalCashBank, currency, ctx.lang),
        mainNum: totalCashBank,
        paidLabel: `الوارد (${ranges.labelA})`,
        paidValue: formatMoney(sumA.receiptsTotal + sumA.salesPaid, currency, ctx.lang),
        dueLabel: `الصادر (${ranges.labelA})`,
        dueValue: formatMoney(sumA.paymentsTotal + sumA.purchasesPaid + sumA.expensesPaidCash, currency, ctx.lang),
        alertCount: totalCashBank < 0 ? 1 : 0,
        alertText: totalCashBank < 0 ? 'رصيد سيولة سالب يحتاج مراجعة' : 'الأرصدة الدفترية متاحة',
        primaryScreen: 'ORV-071',
        primaryActionLabel: 'الصناديق والبنوك',
        secondaryScreen: 'ORV-075',
        secondaryActionLabel: 'حركة الحسابات',
        extraRows: [
          { label: 'رصيد الصندوق النقدي (1000)', value: formatMoney(cashOnly, currency, ctx.lang) },
          { label: 'أرصدة البنوك والشبكات', value: formatMoney(bankOnly, currency, ctx.lang) },
          { label: 'عدد الحسابات النقدية', value: formatInt(cashAccounts.length) },
        ],
      },
      {
        id: 'expenses',
        title: 'المصروفات',
        sourceLabel: 'فعلي مرحّل',
        allow: canExpenses,
        icon: ReceiptText,
        tone: 'expense',
        mainLabel: `إجمالي المصروفات (${ranges.labelA})`,
        mainValue: formatMoney(sumA.expensesTotal, currency, ctx.lang),
        mainNum: sumA.expensesTotal,
        prevNum: sumB.expensesTotal,
        invertDelta: true,
        paidLabel: 'من الصندوق / البنك',
        paidValue: formatMoney(sumA.expensesPaidCash, currency, ctx.lang),
        dueLabel: 'من العهدة / شخصي',
        dueValue: formatMoney(sumA.expensesFromCustody + sumA.expensesPersonal, currency, ctx.lang),
        alertCount: 0,
        alertText: `${sumA.expensesCount} سند مصروف مرحّل`,
        primaryScreen: 'ORV-067',
        primaryActionLabel: 'سجل المصروفات',
        secondaryScreen: 'ORV-070',
        secondaryActionLabel: 'تقرير المصروفات',
        extraRows: [
          { label: 'مصروفات من العهدة النقدية', value: formatMoney(sumA.expensesFromCustody, currency, ctx.lang) },
          { label: 'مصروفات شخصية (توثيقية)', value: formatMoney(sumA.expensesPersonal, currency, ctx.lang) },
          { label: 'الفترة السابقة', value: formatMoney(sumB.expensesTotal, currency, ctx.lang) },
        ],
      },
      {
        id: 'inventory',
        title: 'المخزون',
        sourceLabel: 'فعلي تشغيلي',
        allow: canInventory,
        icon: Package,
        tone: lowStockItems.length > 0 ? 'warning' : 'brand',
        mainLabel: 'قيمة المخزون بالتكلفة',
        mainValue: formatMoney(totalStockValue, currency, ctx.lang),
        mainNum: totalStockValue,
        paidLabel: 'أصناف نشطة',
        paidValue: `${formatInt(stockItems.length)} صنف`,
        dueLabel: 'قرب النفاد / منتهي',
        dueValue: `${formatInt(lowStockItems.length)} صنف`,
        alertCount: lowStockItems.length + damagedItems.length,
        alertText:
          outOfStockItems.length > 0
            ? `${outOfStockItems.length} نافد · ${lowStockItems.length} دون حد الطلب`
            : lowStockItems.length > 0
              ? `${lowStockItems.length} صنف وصل حد الطلب`
              : 'توفر المخزون ممتاز',
        primaryScreen: 'ORV-042',
        primaryActionLabel: 'أرصدة الأصناف',
        secondaryScreen: 'ORV-049',
        secondaryActionLabel: 'تنبيهات حد الطلب',
        extraRows: [
          { label: 'أصناف رصيدها صفر أو أقل', value: formatInt(outOfStockItems.length), tone: outOfStockItems.length > 0 ? 'expense' : 'default' },
          { label: 'أصناف بها كميات تالفة', value: formatInt(damagedItems.length), tone: damagedItems.length > 0 ? 'warning' : 'default' },
          { label: 'عدد المستودعات', value: formatInt(ctx.warehouses.length) },
        ],
      },
      {
        id: 'custody',
        title: 'العهد',
        sourceLabel: 'دفتري GL',
        allow: canCustody,
        icon: Coins,
        tone: pendingCustodyApprovals > 0 ? 'warning' : 'brand',
        mainLabel: 'إجمالي العهد النقدية',
        mainValue: formatMoney(custodyCash, currency, ctx.lang),
        mainNum: custodyCash,
        paidLabel: 'إجمالي المحصّل بالعهد',
        paidValue: formatMoney(custodyCollected, currency, ctx.lang),
        dueLabel: 'مستحق للمندوبين',
        dueValue: formatMoney(custodyOwedToReps, currency, ctx.lang),
        alertCount: pendingCustodyApprovals,
        alertText: pendingCustodyApprovals > 0 ? `${pendingCustodyApprovals} طلب اعتماد معلق` : 'لا توجد اعتمادات معلقة',
        primaryScreen: 'ORV-058',
        primaryActionLabel: 'رصيد العهدة التفصيلي',
        secondaryScreen: 'ORV-063',
        secondaryActionLabel: 'اعتمادات العهدة',
        extraRows: [
          { label: 'قيمة العهدة البضاعية (التكلفة)', value: formatMoney(custodyGoods, currency, ctx.lang) },
          { label: 'عدد حسابات العهد النشطة', value: formatInt(ctx.custodyList.length) },
        ],
      },
      {
        id: 'reps',
        title: 'المندوبين',
        sourceLabel: 'فعلي تشغيلي',
        allow: canReps,
        icon: MapPin,
        tone: 'brand',
        mainLabel: `مبيعات المندوبين (${ranges.labelA})`,
        mainValue: formatMoney(repSalesPeriod, currency, ctx.lang),
        mainNum: repSalesPeriod,
        paidLabel: 'زيارات مكتملة',
        paidValue: `${formatInt(visitsDone)} من ${formatInt(visitsInRange.length)}`,
        dueLabel: 'زيارات قيد المتابعة',
        dueValue: `${formatInt(visitsOpen)} زيارة`,
        alertCount: visitsOpen,
        alertText: targetsList.length > 0 ? `متوسط تحقيق الهدف: ${formatNum(targetAchievedPct, 0)}%` : 'لا توجد أهداف نشطة',
        primaryScreen: 'ORV-106',
        primaryActionLabel: 'الزيارات وخط السير',
        secondaryScreen: 'ORV-109',
        secondaryActionLabel: 'الأهداف والعمولات',
        extraRows: [
          { label: 'عدد الأهداف النشطة', value: formatInt(targetsList.length) },
          { label: 'نسبة إنجاز الأهداف', value: `${formatNum(targetAchievedPct, 1)}%` },
        ],
      },
      {
        id: 'workers',
        title: 'العمال والموظفون',
        sourceLabel: 'فعلي تشغيلي',
        allow: canWorkers,
        icon: HardHat,
        tone: 'neutral',
        mainLabel: 'إجمالي الفريق النشط',
        mainValue: `${formatInt(totalWorkerCount)} عامل`,
        mainNum: totalWorkerCount,
        paidLabel: 'حاضر اليوم',
        paidValue: `${formatInt(presentToday)} موظف`,
        dueLabel: `الرواتب المسجلة (${ranges.labelA})`,
        dueValue: formatMoney(sumA.payrollTotal, currency, ctx.lang),
        alertCount: 0,
        alertText: absentToday > 0 && attendanceToday.length > 0 ? `${absentToday} بدون تسجيل حضور اليوم` : `سجلات الحضور اليوم: ${attendanceToday.length}`,
        primaryScreen: 'ORV-079',
        primaryActionLabel: 'الموظفون والعمال',
        secondaryScreen: 'ORV-083',
        secondaryActionLabel: 'الحضور والانصراف',
        extraRows: [
          { label: 'حسابات عمال مفعلة', value: formatInt(activeWorkers.length) },
          { label: 'ملفات موظفين نشطة', value: formatInt(employees.length) },
        ],
      },
      {
        id: 'accounting',
        title: 'المحاسبة',
        sourceLabel: 'دفتري GL',
        allow: canAccounting,
        icon: BookOpen,
        tone: tb && !tb.balanced ? 'expense' : 'income',
        mainLabel: 'صافي الربح المحاسبي (الدفتري)',
        mainValue: formatMoney(inc?.profit ?? 0, currency, ctx.lang),
        mainNum: inc?.profit ?? 0,
        paidLabel: 'إجمالي الأصول',
        paidValue: formatMoney(totalAssets, currency, ctx.lang),
        dueLabel: 'إجمالي الالتزامات',
        dueValue: formatMoney(totalLiabilities, currency, ctx.lang),
        alertCount: tb && !tb.balanced ? 1 : 0,
        alertText: tb ? (tb.balanced ? 'ميزان المراجعة متوازن ✓' : `فرق توازن: ${formatMoney(tb.diff, currency, ctx.lang)}`) : 'غير متوفر دون اتصال',
        primaryScreen: 'ORV-087',
        primaryActionLabel: 'المركز المحاسبي',
        secondaryScreen: 'ORV-092',
        secondaryActionLabel: 'ميزان المراجعة',
        extraRows: [
          { label: 'نتيجة الفترة المرحلة (مبيعات-تكلفة-مصروف)', value: formatMoney(sumA.periodPostedResult, currency, ctx.lang) },
          { label: 'مجمل الربح (دفتر الأستاذ)', value: formatMoney(inc?.grossProfit ?? 0, currency, ctx.lang) },
          { label: 'عدد القيود المعروضة', value: formatInt(ctx.accounting?.journals.length || 0) },
        ],
      },
    ];
    return list.filter((item) => item.allow);
  }, [
    ctx.parties,
    ctx.docs,
    ctx.items,
    ctx.warehouses.length,
    ctx.custodyList,
    ctx.approvals,
    ctx.ops,
    ctx.targetsBundle,
    ctx.accounting,
    ctx.lang,
    currency,
    ranges.fromA,
    ranges.toA,
    ranges.labelA,
    today,
    overdueCutoff,
    sumA,
    sumB,
    canSales,
    canPurchases,
    canCustomers,
    canSuppliers,
    canCash,
    canExpenses,
    canInventory,
    canCustody,
    canReps,
    canWorkers,
    canAccounting,
  ]);

  // Top Profitable & Stagnant Items based on actual posted sales
  const itemInsights = useMemo(() => {
    if (!canInventory && !canSales) return { topProfit: [], stagnant: [] };
    const monthAgo = shiftIsoDate(today, -30);
    const soldStats = new Map<string, { qty: number; revenue: number; cost: number }>();

    ctx.docs
      .filter((d) => d.status === 'posted' && (d.kind === 'sale' || d.kind === 'pos') && d.date >= monthAgo)
      .forEach((d) => {
        try {
          const lines = JSON.parse(d.lines_json || '[]') as Array<{
            itemId?: string;
            qty?: number;
            price?: number;
            total?: number;
          }>;
          lines.forEach((ln) => {
            if (!ln.itemId) return;
            const itemObj = ctx.items.find((x) => x.id === ln.itemId);
            const qty = Number(ln.qty || 0);
            const rev = Number(ln.total ?? qty * Number(ln.price || 0));
            const cost = qty * Number(itemObj?.cost || 0);
            const prev = soldStats.get(ln.itemId) || { qty: 0, revenue: 0, cost: 0 };
            soldStats.set(ln.itemId, {
              qty: prev.qty + qty,
              revenue: prev.revenue + rev,
              cost: prev.cost + cost,
            });
          });
        } catch {
          // Ignore malformed lines
        }
      });

    const topProfit = ctx.items
      .map((it) => {
        const st = soldStats.get(it.id) || { qty: 0, revenue: 0, cost: 0 };
        return { item: it, qty: st.qty, revenue: st.revenue, profit: st.revenue - st.cost };
      })
      .filter((x) => x.revenue > 0)
      .sort((a, b) => b.profit - a.profit)
      .slice(0, 4);

    const stagnant = ctx.items
      .filter((it) => !it.is_service && Number(it.whQty || 0) > 0)
      .map((it) => {
        const st = soldStats.get(it.id);
        return {
          item: it,
          soldQty30d: st?.qty || 0,
          stockVal: Number(it.whQty || 0) * Number(it.cost || it.price || 0),
        };
      })
      .filter((x) => x.soldQty30d <= 1)
      .sort((a, b) => b.stockVal - a.stockVal)
      .slice(0, 4);

    return { topProfit, stagnant };
  }, [ctx.docs, ctx.items, canInventory, canSales, today]);

  if (indicators.length === 0) {
    return <EmptyState text="لا تتوفر مؤشرات مصرح بعرضها لصلاحياتك الحالية." />;
  }

  const priorityCards = indicators.slice(0, 4);

  return (
    <div className="space-y-3">
      {/* Period Selector Header */}
      <div className={`${cardCls} p-3 space-y-2.5`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-[var(--r-sm)] bg-[var(--brand-soft)] text-[var(--brand)] inline-flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-[15px] font-extrabold text-[var(--text)] truncate">منظومة المؤشرات المالية والتشغيلية</h3>
              <p className="text-[12.5px] font-medium text-[var(--text-muted)] truncate">
                {ranges.labelA} مقابل {ranges.labelB} · أرقام فعلية من السجلات المرحلة
              </p>
            </div>
          </div>
          <div className="shrink-0">
            <Chip tone="brand" label={`${sumA.count} عملية`} className="whitespace-nowrap" />
          </div>
        </div>

        <SectionTabs
          tabs={[
            { id: 'day', label: 'اليوم' },
            { id: 'week', label: 'الأسبوع' },
            { id: 'month', label: 'الشهر' },
            { id: 'custom', label: 'فترة مخصصة' },
          ]}
          activeId={preset}
          onSelect={(id) => setPreset(id as ComparePreset)}
        />

        {preset === 'custom' && (
          <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
            <label className="space-y-1">
              <span className="text-[var(--text-muted)]">من تاريخ</span>
              <input type="date" dir="ltr" value={customFromA} onChange={(e) => setCustomFromA(e.target.value)} className={inputCls} />
            </label>
            <label className="space-y-1">
              <span className="text-[var(--text-muted)]">إلى تاريخ</span>
              <input type="date" dir="ltr" value={customToA} onChange={(e) => setCustomToA(e.target.value)} className={inputCls} />
            </label>
            <label className="space-y-1">
              <span className="text-[var(--text-muted)]">مقارنة من</span>
              <input type="date" dir="ltr" value={customFromB} onChange={(e) => setCustomFromB(e.target.value)} className={inputCls} />
            </label>
            <label className="space-y-1">
              <span className="text-[var(--text-muted)]">مقارنة إلى</span>
              <input type="date" dir="ltr" value={customToB} onChange={(e) => setCustomToB(e.target.value)} className={inputCls} />
            </label>
          </div>
        )}

        {/* Priority Summary Grid (Top 4 Key Metrics First) */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          {priorityCards.map((ind) => {
            const delta = ind.prevNum !== undefined ? calcDeltaPct(ind.mainNum, ind.prevNum) : null;
            const good = delta === null ? true : ind.invertDelta ? delta <= 0 : delta >= 0;
            return (
              <button
                key={ind.id}
                type="button"
                onClick={() => (compact ? ctx.go('ORV-098') : setExpandedDomain((prev) => (prev === ind.id ? null : ind.id)))}
                className="text-start rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)]/75 p-2.5 space-y-1 cursor-pointer active:border-[var(--brand)] transition-colors"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[12.5px] font-semibold text-[var(--text-muted)] truncate">{ind.title}</span>
                  {ind.alertCount > 0 && (
                    <span className="w-2 h-2 rounded-full bg-[var(--expense)] shrink-0" aria-label="تنبيه" />
                  )}
                </div>
                <div className="text-[var(--text)]">
                  <FormattedMoneyValue value={ind.mainValue} lang={ctx.lang} numberClassName="text-[16px] font-extrabold tabular-nums" />
                </div>
                <div className="flex items-center justify-between gap-1 text-[12px]">
                  <span className="text-[var(--text-muted)] font-medium truncate">{ind.sourceLabel}</span>
                  {delta !== null && (
                    <span className={`inline-flex items-center gap-0.5 font-bold tabular-nums shrink-0 ${good ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                      {delta >= 0 ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                      {formatNum(Math.abs(delta), 0)}%
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {compact && (
          <button
            type="button"
            onClick={() => ctx.go('ORV-098')}
            className="w-full min-h-[40px] rounded-[var(--r-sm)] border border-[var(--brand)]/25 bg-[var(--brand-soft)]/50 text-[var(--brand)] text-[12px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>عرض جميع المؤشرات والتفاصيل ({indicators.length} محاور)</span>
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Expandable 11-Domain Indicators Hub (Full View) */}
      {!compact && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <span className="text-[14.5px] font-extrabold text-[var(--text)]">تفاصيل المؤشرات حسب القسم ({indicators.length})</span>
            <span className="text-[12.5px] font-medium text-[var(--text-muted)]">اضغط لفتح التفاصيل</span>
          </div>

          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {indicators.map((ind) => {
              const Icon = ind.icon;
              const isOpen = expandedDomain === ind.id;
              const delta = ind.prevNum !== undefined ? calcDeltaPct(ind.mainNum, ind.prevNum) : null;
              const good = delta === null ? true : ind.invertDelta ? delta <= 0 : delta >= 0;

              return (
                <div key={ind.id} className={isOpen ? 'bg-[var(--surface-2)]/30' : ''}>
                  <button
                    type="button"
                    onClick={() => setExpandedDomain((prev) => (prev === ind.id ? null : ind.id))}
                    className="w-full px-3.5 py-3 flex items-center justify-between gap-2.5 text-start cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-9 h-9 rounded-[var(--r-sm)] inline-flex items-center justify-center shrink-0 ${
                          ind.tone === 'income'
                            ? 'bg-[var(--success-soft)] text-[var(--income)]'
                            : ind.tone === 'expense'
                              ? 'bg-[var(--error-soft)] text-[var(--expense)]'
                              : ind.tone === 'warning'
                                ? 'bg-[var(--warning-soft)] text-[var(--warning)]'
                                : ind.tone === 'neutral'
                                  ? 'bg-[var(--surface-2)] text-[var(--text-muted)]'
                                  : 'bg-[var(--brand-soft)] text-[var(--brand)]'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[15px] font-bold text-[var(--text)] truncate">{ind.title}</span>
                          <span className="text-[12px] text-[var(--text-muted)] font-semibold shrink-0">· {ind.sourceLabel}</span>
                        </div>
                        <div className={`text-[12.5px] font-medium truncate mt-0.5 ${ind.alertCount > 0 ? 'text-[var(--expense)] font-semibold' : 'text-[var(--text-muted)]'}`}>
                          {ind.alertText}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-end">
                        <div className="text-[15px] font-extrabold tabular-nums text-[var(--text)]">{ind.mainValue}</div>
                        {delta !== null ? (
                          <div className={`inline-flex items-center gap-0.5 text-[12px] font-bold tabular-nums ${good ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                            {delta >= 0 ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                            <span>{formatNum(Math.abs(delta), 0)}%</span>
                          </div>
                        ) : (
                          <div className="text-[12px] font-medium text-[var(--text-muted)]">{ind.mainLabel.split('(')[0].trim()}</div>
                        )}
                      </div>
                      <ChevronDown className={`w-4 h-4 text-[var(--text-muted)] transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                    </div>
                  </button>

                  {isOpen && (
                    <div className="px-3.5 pb-3 pt-1.5 border-t border-[var(--border)] space-y-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-[var(--r-sm)] bg-[var(--surface)] border border-[var(--border)] p-2.5">
                          <div className="text-[12px] font-semibold text-[var(--text-muted)]">{ind.paidLabel}</div>
                          <div className="text-[14px] font-extrabold tabular-nums text-[var(--income)] mt-0.5">{ind.paidValue}</div>
                        </div>
                        <div className="rounded-[var(--r-sm)] bg-[var(--surface)] border border-[var(--border)] p-2.5">
                          <div className="text-[12px] font-semibold text-[var(--text-muted)]">{ind.dueLabel}</div>
                          <div className={`text-[14px] font-extrabold tabular-nums mt-0.5 ${ind.alertCount > 0 ? 'text-[var(--expense)]' : 'text-[var(--brand)]'}`}>
                            {ind.dueValue}
                          </div>
                        </div>
                      </div>

                      {ind.extraRows.length > 0 && (
                        <div className="rounded-[var(--r-sm)] bg-[var(--surface)] border border-[var(--border)] divide-y divide-[var(--border)]">
                          {ind.extraRows.map((row, idx) => (
                            <div key={idx} className="px-3 py-2 flex items-center justify-between gap-2 text-[13px]">
                              <span className="text-[var(--text-muted)] font-medium">{row.label}</span>
                              <span
                                className={`font-bold tabular-nums ${
                                  row.tone === 'expense'
                                    ? 'text-[var(--expense)]'
                                    : row.tone === 'warning'
                                      ? 'text-[var(--warning)]'
                                      : row.tone === 'income'
                                        ? 'text-[var(--income)]'
                                        : 'text-[var(--text)]'
                                }`}
                              >
                                {row.value}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => ctx.go(ind.primaryScreen)}
                          className="flex-1 min-h-[42px] rounded-[var(--r-sm)] orvex-pri-grad text-[13.5px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <span>{ind.primaryActionLabel}</span>
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        {ind.secondaryScreen && ind.secondaryActionLabel && ctx.can(ind.secondaryScreen, 'view') && (
                          <button
                            type="button"
                            onClick={() => ctx.go(ind.secondaryScreen!)}
                            className="min-h-[42px] px-3.5 rounded-[var(--r-sm)] bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] text-[13px] font-semibold cursor-pointer"
                          >
                            {ind.secondaryActionLabel}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Top Profitable Items (Actual Posted Sales 30d) */}
          {(canSales || canInventory) && itemInsights.topProfit.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-2 text-[14.5px] font-extrabold text-[var(--text)]">
                  <TrendingUp className="w-4 h-4 text-[var(--income)]" />
                  <span>الأصناف الأعلى مبيعاً (30 يوماً)</span>
                </div>
                <Chip tone="income" label={`${itemInsights.topProfit.length} أصناف`} />
              </div>
              <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
                {itemInsights.topProfit.map((entry, idx) => (
                  <button
                    key={entry.item.id}
                    type="button"
                    onClick={() => ctx.go('ORV-044', { itemId: entry.item.id })}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-start cursor-pointer hover:bg-[var(--surface-2)]/40"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[14.5px] font-bold text-[var(--text)] truncate">
                        {idx + 1}. {entry.item.name}
                      </div>
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)]">
                        مباع: {formatNum(entry.qty, 0)} · مبيعات: {formatMoney(entry.revenue, currency, ctx.lang)}
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="text-[14.5px] font-extrabold tabular-nums text-[var(--income)]">
                        +{formatMoney(entry.profit, currency, ctx.lang)}
                      </div>
                      <div className="text-[12px] font-medium text-[var(--text-muted)]">الهامش</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Stagnant Stock */}
          {canInventory && itemInsights.stagnant.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-2 text-[14.5px] font-extrabold text-[var(--text)]">
                  <PackageX className="w-4 h-4 text-[var(--warning)]" />
                  <span>المخزون بطيء الحركة (30 يوماً)</span>
                </div>
                <Chip tone="warning" label={`${itemInsights.stagnant.length}`} />
              </div>
              <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
                {itemInsights.stagnant.map((entry) => (
                  <button
                    key={entry.item.id}
                    type="button"
                    onClick={() => ctx.go('ORV-044', { itemId: entry.item.id })}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-start cursor-pointer hover:bg-[var(--surface-2)]/40"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[14.5px] font-bold text-[var(--text)] truncate">{entry.item.name}</div>
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)]">
                        بالمخزون: {formatNum(entry.item.whQty, 0)} · مباع: {formatNum(entry.soldQty30d, 0)}
                      </div>
                    </div>
                    <div className="text-[14.5px] font-extrabold tabular-nums text-[var(--warning)] shrink-0">
                      {formatMoney(entry.stockVal, currency, ctx.lang)}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Overdue Alerts Summary (Customers & Suppliers) */}
          {(canCustomers || canSuppliers) && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 px-1 text-[14.5px] font-extrabold text-[var(--text)]">
                <AlertTriangle className="w-4 h-4 text-[var(--expense)]" />
                <span>أعلى الأرصدة المستحقة للمتابعة</span>
              </div>
              <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
                {ctx.parties
                  .filter((p) => (p.type === 'customer' ? canCustomers : canSuppliers) && p.balance > 0.01)
                  .sort((a, b) => b.balance - a.balance)
                  .slice(0, 5)
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => ctx.go(p.type === 'supplier' ? 'ORV-033' : 'ORV-025', { partyId: p.id })}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-start cursor-pointer hover:bg-[var(--surface-2)]/40"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[14.5px] font-bold text-[var(--text)] truncate">{p.shop_name || p.name}</div>
                        <div className="text-[12.5px] font-medium text-[var(--text-muted)]">
                          {p.type === 'supplier' ? 'مورد مستحق له' : 'عميل عليه رصيد'} · {p.phone || 'بدون هاتف'}
                        </div>
                      </div>
                      <div className={`text-[14.5px] font-extrabold tabular-nums shrink-0 ${p.type === 'supplier' ? 'text-[var(--warning)]' : 'text-[var(--expense)]'}`}>
                        {formatMoney(p.balance, currency, ctx.lang)}
                      </div>
                    </button>
                  ))}
              </div>
            </div>
          )}

          {/* Subtle note on data fidelity */}
          <div className="px-2 py-1 text-[12.5px] font-medium text-[var(--text-muted)] flex items-center gap-1.5">
            <Briefcase className="w-4 h-4 shrink-0" />
            <span>جميع القيم أعلاه مستخرجة مباشرة من القيود الدفترية والمستندات المرحلة فقط.</span>
          </div>
        </div>
      )}
    </div>
  );
}
