import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronLeft,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  Loader2,
  MessageCircle,
  Package,
  Receipt,
  RefreshCw,
  ScanBarcode,
  Search,
  ShoppingBag,
  ShoppingCart,
  Target,
  Truck,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx, DocRow, PaginatedDocsResponse } from '../lib/appTypes';
import { exportReportTablePDF, exportRowsXLSX } from '../lib/exportPdfExcel';
import { formatDateAr, formatMoney, formatNum, getLocalDateOffset, getLocalToday, labelKind } from '../lib/i18n';
import {
  computeCashAndBankBalance,
  computeCustomerAging,
  computeDocCashAmount,
  computeDocDiscountAmount,
  computePartyDocDelta,
  computePartyOpeningAsOf,
  isCashMovementIncluded,
  isDocVoided,
  isReversedDateRange,
  isSaleKind,
  labelInquiryDocStatusAr,
  labelPayMethodAr,
  type CustomerAgingBucketRow,
} from '../lib/inquiriesCalc';
import { resolveFiscalYearRange } from '../shared/catalog';
import { BarcodeScannerSheet } from './BarcodeScannerSheet';
import {
  BottomSheet,
  EmptyState,
  ScreenHeader,
  btnPrimary,
  btnSecondary,
  cardCls,
  inputCls,
} from './UiPrimitives';

type InquiryId =
  | 'activity_log'
  | 'profit_summary'
  | 'sales_summary'
  | 'sales_profit'
  | 'sales_invoices'
  | 'sales_discounts'
  | 'sales_credit'
  | 'sales_returns'
  | 'sales_voided'
  | 'sales_quotes'
  | 'sales_tax_by_customer'
  | 'cust_receivables'
  | 'cust_aging'
  | 'cust_statement'
  | 'cust_receipts'
  | 'cust_payments_by_method'
  | 'cust_invoices'
  | 'pur_summary'
  | 'pur_invoices'
  | 'pur_returns'
  | 'pur_voided'
  | 'pur_orders'
  | 'sup_payables'
  | 'sup_statement'
  | 'sup_payments'
  | 'sup_invoices'
  | 'inv_stock'
  | 'inv_by_warehouse'
  | 'inv_by_category'
  | 'inv_low_stock'
  | 'inv_price_lookup'
  | 'inv_expiry'
  | 'inv_item_movement'
  | 'inv_damaged'
  | 'inv_transfers'
  | 'cash_movement'
  | 'capital_report'
  | 'zakat_calc'
  | 'vat_return'
  | 'vat_return_net'
  | 'exp_summary'
  | 'exp_by_item'
  | 'exp_by_source'
  | 'custody_summary'
  | 'rep_targets'
  | 'rep_visits'
  | 'hr_attendance';

interface ComputedReport {
  id: InquiryId;
  title: string;
  subtitle: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  summaryPairs: Array<{ label: string; value: string }>;
  rowDocIds?: Array<string | undefined>;
}

function TogglePill({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className="flex items-center justify-between gap-2 text-start py-1 cursor-pointer group"
    >
      <span
        className={`w-10 h-5.5 rounded-full p-0.5 transition-colors inline-flex items-center shrink-0 ${
          checked ? 'bg-[var(--pri)] justify-end' : 'bg-[var(--surface-2)] border border-[var(--bd)] justify-start'
        }`}
      >
        <span className={`w-4 h-4 rounded-full transition-transform ${checked ? 'bg-white' : 'bg-[var(--mu)]/70'}`} />
      </span>
      <span className="text-[11.5px] font-semibold text-[var(--mu)] group-hover:text-[var(--tx)] leading-tight flex-1">
        {label}
      </span>
    </button>
  );
}

function todayIso(): string {
  return getLocalToday();
}

function daysAgoIso(days: number): string {
  return getLocalDateOffset(-days);
}

export function InquiriesView({ ctx }: { ctx: AppCtx }) {
  const curr = ctx.settings.currency || 'SAR';
  const taxPct = ctx.settings.taxEnabled ? Number(ctx.settings.taxRate ?? 15) : 0;
  const taxMul = 1 + taxPct / 100;

  // Unified Period Bar
  const [dateFrom, setDateFrom] = useState(() => daysAgoIso(90));
  const [dateTo, setDateTo] = useState(() => todayIso());
  const [searchText, setSearchText] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);

  // Active Inquiry Result Sheet
  const [activeInquiry, setActiveInquiry] = useState<InquiryId | null>(null);
  const [selectedPartyId, setSelectedPartyId] = useState<string>('');
  const [selectedItemId, setSelectedItemId] = useState<string>('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>('');
  const [partySearch, setPartySearch] = useState('');
  const [itemSearch, setItemSearch] = useState('');
  const [missingBarcodeWarning, setMissingBarcodeWarning] = useState<string | null>(null);

  // Inline Options (matching the screenshot pattern)
  const [custDetailed, setCustDetailed] = useState(false);
  const [custHideCash, setCustHideCash] = useState(false);
  const [custIncludeReturns, setCustIncludeReturns] = useState(true);

  const [supDetailed, setSupDetailed] = useState(false);
  const [supHideCash, setSupHideCash] = useState(false);

  const [invAvailableOnly, setInvAvailableOnly] = useState(true);

  const [cashMode, setCashMode] = useState<'all' | 'cash' | 'bank'>('all');
  const [cashShowIn, setCashShowIn] = useState(true);
  const [cashShowOut, setCashShowOut] = useState(true);

  // RBAC permissions
  const canViewInquiries = ctx.can('ORV-148', 'view');
  const canExport = ctx.can('ORV-148', 'export');
  const canOpenDoc = ctx.can('ORV-016', 'view');
  const canSales = ctx.can('ORV-012', 'view') || ctx.can('ORV-099', 'view');
  const canCustomers = ctx.can('ORV-022', 'view') || ctx.can('ORV-025', 'view');
  const canAging =
    ctx.can('ORV-098', 'view') ||
    ctx.can('ORV-100', 'view') ||
    ctx.can('ORV-022', 'view') ||
    ctx.can('ORV-027', 'view');
  const canPurchases = ctx.can('ORV-036', 'view') || ctx.can('ORV-099', 'view');
  const canSuppliers = ctx.can('ORV-030', 'view') || ctx.can('ORV-033', 'view');
  const canItems = ctx.can('ORV-042', 'view') || ctx.can('ORV-142', 'view');
  const canCost = ctx.canViewCost ?? (ctx.can('ORV-040', 'view') || ctx.can('ORV-042', 'edit'));
  const canCash = ctx.can('ORV-071', 'view') || ctx.can('ORV-087', 'view');
  const canAccounting = ctx.can('ORV-087', 'view') || ctx.can('ORV-093', 'view') || ctx.can('ORV-094', 'view');
  const canExpenses = ctx.can('ORV-067', 'view');
  const canCustody = ctx.can('ORV-058', 'view');
  const canTargets = ctx.can('ORV-109', 'view') || ctx.can('ORV-086', 'view');
  const canVisits = ctx.can('ORV-106', 'view') || ctx.can('ORV-108', 'view');
  const canEmployees = ctx.can('ORV-079', 'view') || ctx.can('ORV-083', 'view');
  const canViewPayroll = ctx.user?.roleKey === 'owner' || ctx.can('ORV-084', 'view');
  const canActivity = ctx.can('ORV-077', 'view') || ctx.can('ORV-104', 'view');

  const isDateRangeReversed = isReversedDateRange(dateFrom, dateTo);

  const inRange = (dateStr?: string | null) => {
    if (isDateRangeReversed) return false;
    const d = String(dateStr || '').slice(0, 10);
    if (!d) return false;
    return (!dateFrom || d >= dateFrom) && (!dateTo || d <= dateTo);
  };

  const customers = useMemo(() => ctx.parties.filter((p) => p.type === 'customer'), [ctx.parties]);
  const suppliers = useMemo(() => ctx.parties.filter((p) => p.type === 'supplier'), [ctx.parties]);

  const openInquiry = (id: InquiryId) => {
    setPartySearch('');
    setItemSearch('');
    if (id === 'cust_statement' || id === 'cust_invoices') {
      if (!selectedPartyId || !customers.some((c) => c.id === selectedPartyId)) {
        setSelectedPartyId(customers[0]?.id || '');
      }
    }
    if (id === 'sup_statement' || id === 'sup_invoices') {
      if (!selectedPartyId || !suppliers.some((s) => s.id === selectedPartyId)) {
        setSelectedPartyId(suppliers[0]?.id || '');
      }
    }
    if (id === 'inv_item_movement' && !selectedItemId) {
      setSelectedItemId(ctx.items[0]?.id || '');
    }
    if (id === 'inv_by_category' && !selectedCategoryId) {
      setSelectedCategoryId(ctx.categories[0]?.id || '');
    }
    if (id === 'inv_by_warehouse' && !selectedWarehouseId) {
      setSelectedWarehouseId(ctx.warehouses[0]?.id || '');
    }
    setActiveInquiry(id);
  };

  const MAX_INQUIRY_PAGES = 25;
  const INQUIRY_PAGE_SIZE = 200;

  const [retryTick, setRetryTick] = useState(0);
  const [serverDocsUpToTo, setServerDocsUpToTo] = useState<DocRow[] | null>(null);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [docsTruncated, setDocsTruncated] = useState(false);
  const [docsTotalCount, setDocsTotalCount] = useState(0);

  const [partyServerDocs, setPartyServerDocs] = useState<DocRow[] | null>(null);
  const [partyDocsLoading, setPartyDocsLoading] = useState(false);
  const [partyDocsError, setPartyDocsError] = useState<string | null>(null);
  const [partyDocsTruncated, setPartyDocsTruncated] = useState(false);

  const [agingData, setAgingData] = useState<{
    parties: CustomerAgingBucketRow[];
    buckets: { current: number; d31_60: number; d61_90: number; d90_plus: number; total: number };
  } | null>(null);
  const [agingLoading, setAgingLoading] = useState(false);
  const [agingError, setAgingError] = useState<string | null>(null);

  // Fetch all docs up to dateTo (NO from filter) so opening balances include ALL prior-period movements
  useEffect(() => {
    if (!canViewInquiries || !ctx.online) {
      setServerDocsUpToTo(null);
      setDocsLoading(false);
      setDocsError(null);
      setDocsTruncated(false);
      setDocsTotalCount(0);
      return;
    }
    if (isDateRangeReversed) {
      setServerDocsUpToTo([]);
      setDocsLoading(false);
      setDocsError(null);
      setDocsTruncated(false);
      setDocsTotalCount(0);
      return;
    }
    let cancelled = false;
    setDocsLoading(true);
    setDocsError(null);
    const loadDocs = async () => {
      const collected: DocRow[] = [];
      let page = 1;
      let hitCap = false;
      let total = 0;
      while (page <= MAX_INQUIRY_PAGES) {
        const qs = new URLSearchParams({
          paginated: '1',
          page: String(page),
          pageSize: String(INQUIRY_PAGE_SIZE),
        });
        if (dateTo) qs.set('to', dateTo);
        const res = await apiFetch<PaginatedDocsResponse>(`/api/inquiries/docs?${qs.toString()}`);
        if (cancelled) return;
        collected.push(...(res.docs || []));
        total = Number(res.pagination?.total || collected.length);
        if (!res.pagination?.hasMore) {
          hitCap = false;
          break;
        }
        if (page === MAX_INQUIRY_PAGES) {
          hitCap = true;
          break;
        }
        page += 1;
      }
      if (!cancelled) {
        setServerDocsUpToTo(collected);
        setDocsTruncated(hitCap);
        setDocsTotalCount(total);
        setDocsLoading(false);
      }
    };
    loadDocs().catch((err) => {
      if (!cancelled) {
        setServerDocsUpToTo(null);
        setDocsTruncated(false);
        setDocsTotalCount(0);
        setDocsError(err instanceof Error ? err.message : 'تعذر تحميل بيانات الاستعلامات من الخادم.');
        setDocsLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [canViewInquiries, dateTo, isDateRangeReversed, ctx.online, ctx.docs.length, retryTick]);

  // Fetch full historical aging report from the server (includes all open invoices prior to period)
  useEffect(() => {
    if (!canViewInquiries || !ctx.online || !canAging || activeInquiry !== 'cust_aging') {
      return;
    }
    let cancelled = false;
    setAgingLoading(true);
    setAgingError(null);
    apiFetch<{
      parties: CustomerAgingBucketRow[];
      buckets: { current: number; d31_60: number; d61_90: number; d90_plus: number; total: number };
    }>('/api/reports/aging?type=receivable')
      .then((res) => {
        if (!cancelled) {
          setAgingData(res);
          setAgingLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAgingData(null);
          setAgingError(err instanceof Error ? err.message : 'تعذر تحميل تقرير أعمار الديون من الخادم.');
          setAgingLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [canViewInquiries, canAging, ctx.online, activeInquiry, ctx.docs.length, retryTick]);

  // When global docs hit the cap, fetch complete history for the selected party statement
  useEffect(() => {
    const isStatement = activeInquiry === 'cust_statement' || activeInquiry === 'sup_statement';
    if (!canViewInquiries || !ctx.online || !isStatement || !selectedPartyId || !docsTruncated || isDateRangeReversed) {
      setPartyServerDocs(null);
      setPartyDocsLoading(false);
      setPartyDocsError(null);
      setPartyDocsTruncated(false);
      return;
    }
    let cancelled = false;
    setPartyDocsLoading(true);
    setPartyDocsError(null);
    const loadPartyDocs = async () => {
      const collected: DocRow[] = [];
      let page = 1;
      let hitCap = false;
      while (page <= MAX_INQUIRY_PAGES) {
        const qs = new URLSearchParams({
          paginated: '1',
          partyId: selectedPartyId,
          page: String(page),
          pageSize: String(INQUIRY_PAGE_SIZE),
        });
        if (dateTo) qs.set('to', dateTo);
        const res = await apiFetch<PaginatedDocsResponse>(`/api/inquiries/docs?${qs.toString()}`);
        if (cancelled) return;
        collected.push(...(res.docs || []));
        if (!res.pagination?.hasMore) {
          hitCap = false;
          break;
        }
        if (page === MAX_INQUIRY_PAGES) {
          hitCap = true;
          break;
        }
        page += 1;
      }
      if (!cancelled) {
        setPartyServerDocs(collected);
        setPartyDocsTruncated(hitCap);
        setPartyDocsLoading(false);
      }
    };
    loadPartyDocs().catch((err) => {
      if (!cancelled) {
        setPartyServerDocs(null);
        setPartyDocsTruncated(false);
        setPartyDocsError(err instanceof Error ? err.message : 'تعذر تحميل كامل حركات الطرف من الخادم.');
        setPartyDocsLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [canViewInquiries, ctx.online, activeInquiry, selectedPartyId, docsTruncated, dateTo, isDateRangeReversed, retryTick]);

  const effectiveDocs = serverDocsUpToTo ?? ctx.docs;

  // Compute live report for the active inquiry
  const report = useMemo<ComputedReport | null>(() => {
    if (!activeInquiry) return null;
    const periodSub = `الفترة: ${formatDateAr(dateFrom, ctx.lang)} — ${formatDateAr(dateTo, ctx.lang)}`;
    const docsInPeriod = effectiveDocs.filter((d) => inRange(d.date));

    const parseLines = (d: DocRow) => {
      try {
        return JSON.parse(d.lines_json || '[]') as Array<{
          itemId?: string;
          name?: string;
          qty?: number;
          price?: number;
          discount?: number;
          condition?: string;
        }>;
      } catch {
        return [];
      }
    };

    switch (activeInquiry) {
      case 'activity_log': {
        const list = docsInPeriod
          .slice()
          .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        const total = list.filter((d) => d.status === 'posted').reduce((s, d) => s + Number(d.total || 0), 0);
        return {
          id: activeInquiry,
          title: 'عرض حركة النشاط',
          subtitle: periodSub,
          headers: ['الرمز', 'النوع', 'الطرف', 'التاريخ', 'الحالة', 'الإجمالي'],
          rows: list.map((d) => [
            d.code,
            labelKind(d.kind, ctx.lang),
            d.party_name || 'نقدي',
            formatDateAr(d.date, ctx.lang),
            labelInquiryDocStatusAr(d.status),
            formatMoney(d.total, d.currency || curr, ctx.lang),
          ]),
          rowDocIds: list.map((d) => d.id),
          summaryPairs: [
            { label: 'عدد العمليات', value: String(list.length) },
            { label: 'إجمالي المرحل', value: formatMoney(total, curr, ctx.lang) },
          ],
        };
      }

      case 'profit_summary':
      case 'sales_profit': {
        const sales = docsInPeriod.filter((d) => isSaleKind(d.kind) && d.status === 'posted');
        const returns = docsInPeriod.filter((d) => d.kind === 'sale_return' && d.status === 'posted');
        const expenses = docsInPeriod.filter((d) => d.kind === 'expense' && d.status === 'posted' && d.source !== 'personal');
        const grossSales = sales.reduce((s, d) => s + Number(d.sub_total || d.total || 0), 0);
        const totalReturns = returns.reduce((s, d) => s + Number(d.sub_total || d.total || 0), 0);
        const netSales = grossSales - totalReturns;
        const cogs = sales.reduce((s, d) => s + Number(d.cogs || 0), 0) - returns.reduce((s, d) => s + Number(d.cogs || 0), 0);
        const grossProfit = netSales - cogs;
        const opex = expenses.reduce((s, d) => s + Number(d.total || 0), 0);
        const netProfit = grossProfit - opex;
        return {
          id: activeInquiry,
          title: activeInquiry === 'profit_summary' ? 'ملخص الأرباح والنتائج' : 'تقارير الأرباح',
          subtitle: periodSub,
          headers: ['البند', 'عدد المستندات', 'القيمة'],
          rows: [
            ['إجمالي المبيعات (بدون ضريبة)', sales.length, formatMoney(grossSales, curr, ctx.lang)],
            ['مرتجعات المبيعات', returns.length, formatMoney(totalReturns, curr, ctx.lang)],
            ['صافي المبيعات', sales.length, formatMoney(netSales, curr, ctx.lang)],
            ...(canCost ? [['تكلفة البضاعة المباعة', sales.length, formatMoney(cogs, curr, ctx.lang)]] : []),
            ...(canCost ? [['مجمل الربح', '-', formatMoney(grossProfit, curr, ctx.lang)]] : []),
            ['المصروفات التشغيلية', expenses.length, formatMoney(opex, curr, ctx.lang)],
            ...(canCost ? [['صافي الربح التقديري', '-', formatMoney(netProfit, curr, ctx.lang)]] : []),
          ],
          summaryPairs: [
            { label: 'صافي المبيعات', value: formatMoney(netSales, curr, ctx.lang) },
            { label: canCost ? 'صافي الربح' : 'المصروفات', value: formatMoney(canCost ? netProfit : opex, curr, ctx.lang) },
          ],
        };
      }

      case 'sales_summary':
      case 'sales_invoices': {
        const list = docsInPeriod.filter((d) => isSaleKind(d.kind) && d.status === 'posted');
        const total = list.reduce((s, d) => s + Number(d.total || 0), 0);
        const paid = list.reduce((s, d) => s + Number(d.paid || 0), 0);
        const rem = list.reduce((s, d) => s + Number(d.remaining || 0), 0);
        return {
          id: activeInquiry,
          title: activeInquiry === 'sales_summary' ? 'تقرير بالمبيعات' : 'عرض فواتير المبيعات',
          subtitle: periodSub,
          headers: ['الفاتورة', 'العميل', 'التاريخ', 'الدفع', 'الإجمالي', 'المتبقي'],
          rows: list.map((d) => [
            d.code,
            d.party_name || 'بدون عميل',
            formatDateAr(d.date, ctx.lang),
            labelPayMethodAr(d.pay_method),
            formatMoney(d.total, d.currency || curr, ctx.lang),
            formatMoney(d.remaining, d.currency || curr, ctx.lang),
          ]),
          rowDocIds: list.map((d) => d.id),
          summaryPairs: [
            { label: 'عدد الفواتير', value: String(list.length) },
            { label: 'إجمالي المبيعات', value: formatMoney(total, curr, ctx.lang) },
            { label: 'المحصل', value: formatMoney(paid, curr, ctx.lang) },
            { label: 'المتبقي آجل', value: formatMoney(rem, curr, ctx.lang) },
          ],
        };
      }

      case 'sales_discounts': {
        const rows: Array<Array<string | number>> = [];
        const docIds: Array<string | undefined> = [];
        let totalDisc = 0;
        docsInPeriod
          .filter((d) => isSaleKind(d.kind) && d.status === 'posted')
          .forEach((d) => {
            const disc = computeDocDiscountAmount(d);
            if (disc > 0) {
              totalDisc += disc;
              rows.push([d.code, d.party_name || 'نقدي', formatDateAr(d.date, ctx.lang), formatMoney(disc, curr, ctx.lang), formatMoney(d.total, curr, ctx.lang)]);
              docIds.push(d.id);
            }
          });
        return {
          id: activeInquiry,
          title: 'تقرير بالخصومات',
          subtitle: periodSub,
          headers: ['الفاتورة', 'العميل', 'التاريخ', 'قيمة الخصم', 'صافي الفاتورة'],
          rows,
          rowDocIds: docIds,
          summaryPairs: [
            { label: 'فواتير بخصم', value: String(rows.length) },
            { label: 'إجمالي الخصومات', value: formatMoney(totalDisc, curr, ctx.lang) },
          ],
        };
      }

      case 'sales_credit': {
        const list = docsInPeriod.filter((d) => isSaleKind(d.kind) && d.status === 'posted' && Number(d.remaining || 0) > 0);
        const rem = list.reduce((s, d) => s + Number(d.remaining || 0), 0);
        return {
          id: activeInquiry,
          title: 'تقرير بالفواتير الآجلة',
          subtitle: periodSub,
          headers: ['الفاتورة', 'العميل', 'التاريخ', 'الإجمالي', 'المتبقي'],
          rows: list.map((d) => [
            d.code,
            d.party_name || 'عميل',
            formatDateAr(d.date, ctx.lang),
            formatMoney(d.total, curr, ctx.lang),
            formatMoney(d.remaining, curr, ctx.lang),
          ]),
          rowDocIds: list.map((d) => d.id),
          summaryPairs: [
            { label: 'فواتير آجلة', value: String(list.length) },
            { label: 'إجمالي المتبقي', value: formatMoney(rem, curr, ctx.lang) },
          ],
        };
      }

      case 'sales_returns':
      case 'pur_returns': {
        const isPur = activeInquiry === 'pur_returns';
        const list = docsInPeriod.filter((d) => d.kind === (isPur ? 'purchase_return' : 'sale_return') && d.status === 'posted');
        const tot = list.reduce((s, d) => s + Number(d.total || 0), 0);
        return {
          id: activeInquiry,
          title: isPur ? 'تقرير بفواتير المرتجع - مشتريات' : 'تقرير بفواتير المرتجع - مبيعات',
          subtitle: periodSub,
          headers: ['المرتجع', isPur ? 'المورد' : 'العميل', 'التاريخ', 'التسوية', 'المبلغ'],
          rows: list.map((d) => [
            d.code,
            d.party_name || 'نقدي',
            formatDateAr(d.date, ctx.lang),
            d.pay_method === 'credit' ? 'خصم آجل' : d.pay_method === 'bank' ? 'بنكي' : 'نقدي',
            formatMoney(d.total, curr, ctx.lang),
          ]),
          rowDocIds: list.map((d) => d.id),
          summaryPairs: [
            { label: 'عدد المرتجعات', value: String(list.length) },
            { label: 'إجمالي المرتجعات', value: formatMoney(tot, curr, ctx.lang) },
          ],
        };
      }

      case 'sales_voided':
      case 'pur_voided': {
        const isPur = activeInquiry === 'pur_voided';
        const list = docsInPeriod.filter((d) => (isPur ? d.kind === 'purchase' : isSaleKind(d.kind)) && isDocVoided(d.status));
        const tot = list.reduce((s, d) => s + Number(d.total || 0), 0);
        return {
          id: activeInquiry,
          title: isPur ? 'فواتير المشتريات الملغاة' : 'فواتير المبيعات الملغاة',
          subtitle: periodSub,
          headers: ['الفاتورة', isPur ? 'المورد' : 'العميل', 'التاريخ', 'سبب الإلغاء', 'المبلغ'],
          rows: list.map((d) => [
            d.code,
            d.party_name || 'نقدي',
            formatDateAr(d.date, ctx.lang),
            d.void_reason || d.reason || '—',
            formatMoney(d.total, curr, ctx.lang),
          ]),
          rowDocIds: list.map((d) => d.id),
          summaryPairs: [
            { label: 'فواتير ملغاة', value: String(list.length) },
            { label: 'القيمة الملغاة', value: formatMoney(tot, curr, ctx.lang) },
          ],
        };
      }

      case 'sales_quotes':
      case 'pur_orders': {
        const isOrder = activeInquiry === 'pur_orders';
        const list = docsInPeriod.filter((d) => (isOrder ? d.kind === 'order' : d.kind === 'quote' || d.kind === 'quotation'));
        const tot = list.reduce((s, d) => s + Number(d.total || 0), 0);
        return {
          id: activeInquiry,
          title: isOrder ? 'تقرير بطلبات الشراء' : 'تقرير بعروض الأسعار',
          subtitle: periodSub,
          headers: ['المرجع', isOrder ? 'المورد' : 'العميل', 'التاريخ', 'الحالة', 'المبلغ'],
          rows: list.map((d) => [
            d.code,
            d.party_name || '—',
            formatDateAr(d.date, ctx.lang),
            labelInquiryDocStatusAr(d.status),
            formatMoney(d.total, curr, ctx.lang),
          ]),
          rowDocIds: list.map((d) => d.id),
          summaryPairs: [
            { label: isOrder ? 'عدد الطلبات' : 'عدد العروض', value: String(list.length) },
            { label: 'إجمالي القيمة', value: formatMoney(tot, curr, ctx.lang) },
          ],
        };
      }

      case 'sales_tax_by_customer': {
        const map = new Map<string, { name: string; count: number; sub: number; tax: number; total: number }>();
        docsInPeriod
          .filter((d) => isSaleKind(d.kind) && d.status === 'posted')
          .forEach((d) => {
            const key = d.party_id || 'cash';
            const prev = map.get(key) || { name: d.party_name || 'عملاء نقديين', count: 0, sub: 0, tax: 0, total: 0 };
            prev.count += 1;
            prev.sub += Number(d.sub_total || 0);
            prev.tax += Number(d.tax_amount || 0);
            prev.total += Number(d.total || 0);
            map.set(key, prev);
          });
        const entries = Array.from(map.values());
        const sumTax = entries.reduce((s, e) => s + e.tax, 0);
        return {
          id: activeInquiry,
          title: 'إجمالي الضرائب حسب العميل',
          subtitle: periodSub,
          headers: ['العميل', 'الفواتير', 'قبل الضريبة', 'الضريبة', 'الإجمالي'],
          rows: entries.map((e) => [
            e.name,
            e.count,
            formatMoney(e.sub, curr, ctx.lang),
            formatMoney(e.tax, curr, ctx.lang),
            formatMoney(e.total, curr, ctx.lang),
          ]),
          summaryPairs: [
            { label: 'عدد العملاء', value: String(entries.length) },
            { label: 'إجمالي الضريبة', value: formatMoney(sumTax, curr, ctx.lang) },
          ],
        };
      }

      case 'cust_receivables':
      case 'sup_payables': {
        const isSup = activeInquiry === 'sup_payables';
        const list = (isSup ? suppliers : customers)
          .filter((p) => Number(p.balance || 0) !== 0)
          .sort((a, b) => Number(b.balance || 0) - Number(a.balance || 0));
        const total = list.reduce((s, p) => s + Math.max(0, Number(p.balance || 0)), 0);
        return {
          id: activeInquiry,
          title: isSup ? 'تقرير بالمتبقي للموردين' : 'ذمم العملاء',
          subtitle: 'الأرصدة القائمة الحالية',
          headers: [isSup ? 'المورد' : 'العميل', 'الجوال', 'المدينة', 'الرصيد'],
          rows: list.map((p) => [
            p.name,
            p.phone || '—',
            p.city || '—',
            formatMoney(p.balance, curr, ctx.lang),
          ]),
          summaryPairs: [
            { label: isSup ? 'عدد الموردين' : 'عدد العملاء', value: String(list.length) },
            { label: isSup ? 'إجمالي المستحق' : 'إجمالي الذمم', value: formatMoney(total, curr, ctx.lang) },
          ],
        };
      }

      case 'cust_statement':
      case 'sup_statement': {
        const isSup = activeInquiry === 'sup_statement';
        const party = (isSup ? suppliers : customers).find((p) => p.id === selectedPartyId) || (isSup ? suppliers[0] : customers[0]);
        const hideCash = isSup ? supHideCash : custHideCash;
        const detailed = isSup ? supDetailed : custDetailed;
        const statementDocs = partyServerDocs ?? effectiveDocs;
        const docs = statementDocs
          .filter((d) => {
            if (!party || d.party_id !== party.id || d.status !== 'posted') return false;
            if (!inRange(d.date)) return false;
            if (hideCash && d.pay_method === 'cash' && (isSaleKind(d.kind) || d.kind === 'purchase')) return false;
            if (!isSup && !custIncludeReturns && d.kind === 'sale_return') return false;
            return true;
          })
          .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

        const periodOpening = party
          ? computePartyOpeningAsOf(Number(party.opening || 0), party.id, statementDocs, dateFrom, isSup)
          : 0;
        let running = periodOpening;
        const rows: Array<Array<string | number>> = [];
        const docIds: Array<string | undefined> = [];
        docs.forEach((d) => {
          running += computePartyDocDelta(d, isSup);
          const itemsSummary = detailed
            ? parseLines(d)
                .map((l) => `${ctx.items.find((it) => it.id === l.itemId)?.name || l.name || l.itemId || ''} ×${l.qty || 1}`)
                .join('، ')
            : '';
          rows.push([
            d.code,
            `${labelKind(d.kind, ctx.lang)}${itemsSummary ? ` (${itemsSummary})` : ''}`,
            formatDateAr(d.date, ctx.lang),
            formatMoney(d.total, curr, ctx.lang),
            formatMoney(running, curr, ctx.lang),
          ]);
          docIds.push(d.id);
        });
        return {
          id: activeInquiry,
          title: isSup ? `كشف حساب مورد: ${party?.name || '—'}` : `كشف حساب عميل: ${party?.name || '—'}`,
          subtitle: periodSub,
          headers: ['المرجع', 'البيان', 'التاريخ', 'المبلغ', 'الرصيد التراكمي'],
          rows,
          rowDocIds: docIds,
          summaryPairs: [
            { label: 'الرصيد بداية الفترة', value: formatMoney(periodOpening, curr, ctx.lang) },
            { label: 'الحركات بالفترة', value: String(docs.length) },
            { label: 'الرصيد الحالي', value: formatMoney(party?.balance || 0, curr, ctx.lang) },
          ],
        };
      }

      case 'cust_receipts':
      case 'cust_payments_by_method':
      case 'sup_payments': {
        const isSup = activeInquiry === 'sup_payments';
        const list = docsInPeriod.filter((d) => d.kind === (isSup ? 'payment' : 'receipt') && d.status === 'posted');
        const tot = list.reduce((s, d) => s + Number(d.total || 0), 0);
        const cashSum = list.filter((d) => d.pay_method === 'cash' || d.pay_method === 'partial').reduce((s, d) => s + Number(d.total || 0), 0);
        const bankSum = list.filter((d) => d.pay_method === 'bank' || d.pay_method === 'card').reduce((s, d) => s + Number(d.total || 0), 0);
        return {
          id: activeInquiry,
          title: isSup
            ? 'سندات الصرف للموردين'
            : activeInquiry === 'cust_payments_by_method'
              ? 'حركة السداد حسب طريقة الدفع'
              : 'سندات القبض للعملاء',
          subtitle: periodSub,
          headers: ['السند', isSup ? 'المورد' : 'العميل', 'التاريخ', 'الطريقة', 'المبلغ'],
          rows: list.map((d) => [
            d.code,
            d.party_name || '—',
            formatDateAr(d.date, ctx.lang),
            labelPayMethodAr(d.pay_method),
            formatMoney(d.total, curr, ctx.lang),
          ]),
          rowDocIds: list.map((d) => d.id),
          summaryPairs: [
            { label: 'الإجمالي', value: formatMoney(tot, curr, ctx.lang) },
            { label: 'نقدي', value: formatMoney(cashSum, curr, ctx.lang) },
            { label: 'بنكي', value: formatMoney(bankSum, curr, ctx.lang) },
          ],
        };
      }

      case 'cust_invoices':
      case 'sup_invoices': {
        const isSup = activeInquiry === 'sup_invoices';
        const party = (isSup ? suppliers : customers).find((p) => p.id === selectedPartyId) || (isSup ? suppliers[0] : customers[0]);
        const list = docsInPeriod.filter((d) => d.party_id === party?.id && (isSup ? d.kind === 'purchase' : isSaleKind(d.kind)));
        const tot = list.filter((d) => d.status === 'posted').reduce((s, d) => s + Number(d.total || 0), 0);
        return {
          id: activeInquiry,
          title: isSup ? `فواتير المورد: ${party?.name || '—'}` : `فواتير العميل: ${party?.name || '—'}`,
          subtitle: periodSub,
          headers: ['الفاتورة', 'التاريخ', 'الحالة', 'الإجمالي', 'المتبقي'],
          rows: list.map((d) => [
            d.code,
            formatDateAr(d.date, ctx.lang),
            labelInquiryDocStatusAr(d.status),
            formatMoney(d.total, curr, ctx.lang),
            formatMoney(d.remaining, curr, ctx.lang),
          ]),
          rowDocIds: list.map((d) => d.id),
          summaryPairs: [
            { label: 'عدد الفواتير', value: String(list.length) },
            { label: 'الإجمالي المرحل', value: formatMoney(tot, curr, ctx.lang) },
          ],
        };
      }

      case 'pur_summary':
      case 'pur_invoices': {
        const list = docsInPeriod.filter((d) => d.kind === 'purchase' && d.status === 'posted');
        const tot = list.reduce((s, d) => s + Number(d.total || 0), 0);
        const rem = list.reduce((s, d) => s + Number(d.remaining || 0), 0);
        return {
          id: activeInquiry,
          title: activeInquiry === 'pur_summary' ? 'تقرير بالمشتريات' : 'عرض فواتير المشتريات',
          subtitle: periodSub,
          headers: ['الفاتورة', 'المورد', 'التاريخ', 'الإجمالي', 'المتبقي'],
          rows: list.map((d) => [
            d.code,
            d.party_name || 'مورد نقدي',
            formatDateAr(d.date, ctx.lang),
            formatMoney(d.total, curr, ctx.lang),
            formatMoney(d.remaining, curr, ctx.lang),
          ]),
          rowDocIds: list.map((d) => d.id),
          summaryPairs: [
            { label: 'عدد الفواتير', value: String(list.length) },
            { label: 'إجمالي المشتريات', value: formatMoney(tot, curr, ctx.lang) },
            { label: 'المتبقي للموردين', value: formatMoney(rem, curr, ctx.lang) },
          ],
        };
      }

      case 'cust_aging': {
        const computed = agingData
          ? {
              parties: agingData.parties,
              total: agingData.buckets.total,
              overdue60: agingData.buckets.d61_90 + agingData.buckets.d90_plus,
            }
          : computeCustomerAging(effectiveDocs);
        return {
          id: activeInquiry,
          title: 'أعمار ديون العملاء',
          subtitle: 'كافة الفواتير المفتوحة (بما فيها السابقة للفترة)',
          headers: ['العميل', '0-30 يوم', '31-60 يوم', '61-90 يوم', '+90 يوم', 'الإجمالي'],
          rows: computed.parties.map((x) => [
            x.partyName,
            formatMoney(x.current, curr, ctx.lang),
            formatMoney(x.d31_60, curr, ctx.lang),
            formatMoney(x.d61_90, curr, ctx.lang),
            formatMoney(x.d90_plus, curr, ctx.lang),
            formatMoney(x.total, curr, ctx.lang),
          ]),
          summaryPairs: [
            { label: 'إجمالي الذمم', value: formatMoney(computed.total, curr, ctx.lang) },
            { label: 'متأخرة +60 يوم', value: formatMoney(computed.overdue60, curr, ctx.lang) },
          ],
        };
      }

      case 'inv_stock':
      case 'inv_by_warehouse':
      case 'inv_by_category':
      case 'inv_low_stock': {
        let list = ctx.items.filter((i) => !i.is_service);
        const wh = ctx.warehouses.find((w) => w.id === selectedWarehouseId) || ctx.warehouses[0];
        if (activeInquiry === 'inv_stock' && invAvailableOnly) {
          list = list.filter((i) => Number(i.stockQty || 0) > 0);
        }
        if (activeInquiry === 'inv_by_category' && selectedCategoryId) {
          list = list.filter((i) => i.category_id === selectedCategoryId);
        }
        if (activeInquiry === 'inv_low_stock') {
          list = list.filter((i) => Number(i.stockQty || 0) <= Number(i.min_stock || 0));
        }
        const qtyForItem = (i: (typeof ctx.items)[number]) =>
          activeInquiry === 'inv_by_warehouse' && wh ? Number(i.whStocks?.[wh.id] ?? 0) : Number(i.stockQty || 0);
        if (activeInquiry === 'inv_by_warehouse' && invAvailableOnly) {
          list = list.filter((i) => qtyForItem(i) > 0);
        }
        const totalQty = list.reduce((s, i) => s + qtyForItem(i), 0);
        const totalVal = list.reduce((s, i) => s + qtyForItem(i) * Number(i.cost || 0), 0);
        return {
          id: activeInquiry,
          title:
            activeInquiry === 'inv_by_warehouse'
              ? `جرد مستودع: ${wh?.name || 'الرئيسي'}`
              : activeInquiry === 'inv_by_category'
                ? 'جرد مخزني حسب التصنيف'
                : activeInquiry === 'inv_low_stock'
                  ? 'نواقص المخزون وإعادة الطلب'
                  : 'جرد مخزني',
          subtitle:
            activeInquiry === 'inv_low_stock'
              ? 'الأصناف عند حد الطلب أو تحته'
              : invAvailableOnly
                ? 'الأصناف المتوفرة فقط'
                : 'كافة الأصناف المخزنية',
          headers: [
            'الصنف',
            activeInquiry === 'inv_low_stock' ? 'حد الطلب' : 'الباركود',
            'المتوفر',
            'سعر البيع',
            ...(canCost ? ['قيمة المخزون'] : []),
          ],
          rows: list.map((i) => {
            const qVal = qtyForItem(i);
            return [
              i.name,
              activeInquiry === 'inv_low_stock' ? formatNum(i.min_stock) : i.barcode || i.sku || '—',
              `${formatNum(qVal)} ${i.unit_name || ''}`,
              formatMoney(i.price * taxMul, curr, ctx.lang),
              ...(canCost ? [formatMoney(qVal * Number(i.cost || 0), curr, ctx.lang)] : []),
            ];
          }),
          summaryPairs: [
            { label: 'عدد الأصناف', value: String(list.length) },
            { label: 'إجمالي الوحدات', value: formatNum(totalQty) },
            ...(canCost ? [{ label: 'إجمالي التكلفة', value: formatMoney(totalVal, curr, ctx.lang) }] : []),
          ],
        };
      }

      case 'inv_price_lookup': {
        const list = ctx.items;
        return {
          id: activeInquiry,
          title: 'استعلام الأسعار والباركود',
          subtitle: `ضريبة القيمة المضافة المعتمدة: ${formatNum(taxPct, 0)}%`,
          headers: ['الصنف', 'الباركود', 'الصافي', `شامل (${formatNum(taxPct, 0)}%)`, 'المتاح'],
          rows: list.map((i) => [
            i.name,
            i.barcode || i.sku || '—',
            formatMoney(i.price, curr, ctx.lang),
            formatMoney(Number(i.price || 0) * taxMul, curr, ctx.lang),
            i.is_service ? 'خدمة' : formatNum(i.stockQty),
          ]),
          summaryPairs: [{ label: 'إجمالي الأصناف', value: String(list.length) }],
        };
      }

      case 'inv_expiry': {
        const list = ctx.items
          .filter((i) => i.expiry_date)
          .sort((a, b) => String(a.expiry_date).localeCompare(String(b.expiry_date)));
        return {
          id: activeInquiry,
          title: 'تقرير بالمنتجات حسب تاريخ الانتهاء',
          subtitle: 'مرتبة من الأقرب انتهاءً',
          headers: ['الصنف', 'تاريخ الانتهاء', 'الرصيد المتاح'],
          rows: list.map((i) => [i.name, formatDateAr(String(i.expiry_date), ctx.lang), `${formatNum(i.stockQty)} ${i.unit_name || ''}`]),
          summaryPairs: [{ label: 'أصناف لها تاريخ انتهاء', value: String(list.length) }],
        };
      }

      case 'inv_item_movement': {
        const item = ctx.items.find((i) => i.id === selectedItemId) || ctx.items[0];
        const rows: Array<Array<string | number>> = [];
        const docIds: Array<string | undefined> = [];
        if (item) {
          docsInPeriod
            .filter((d) => d.status === 'posted')
            .forEach((d) => {
              const matched = parseLines(d).filter((l) => l.itemId === item.id);
              matched.forEach((l) => {
                rows.push([
                  d.code,
                  labelKind(d.kind, ctx.lang),
                  formatDateAr(d.date, ctx.lang),
                  formatNum(l.qty || 0),
                  formatMoney(l.price || 0, curr, ctx.lang),
                ]);
                docIds.push(d.id);
              });
            });
        }
        return {
          id: activeInquiry,
          title: `حركة منتج: ${item?.name || '—'}`,
          subtitle: periodSub,
          headers: ['المستند', 'الحركة', 'التاريخ', 'الكمية', 'السعر'],
          rows,
          rowDocIds: docIds,
          summaryPairs: [
            { label: 'عدد الحركات', value: String(rows.length) },
            { label: 'الرصيد الحالي', value: item ? `${formatNum(item.stockQty)} ${item.unit_name || ''}` : '0' },
          ],
        };
      }

      case 'inv_damaged': {
        const list = ctx.items.filter((i) => Number(i.damagedQty || 0) > 0);
        return {
          id: activeInquiry,
          title: 'تقرير بالمنتجات التالفة',
          subtitle: 'أرصدة مستودع التالف والمنتهي',
          headers: ['الصنف', 'الكمية التالفة', ...(canCost ? ['التكلفة التقديرية'] : [])],
          rows: list.map((i) => [
            i.name,
            `${formatNum(i.damagedQty)} ${i.unit_name || ''}`,
            ...(canCost ? [formatMoney(Number(i.damagedQty || 0) * Number(i.cost || 0), curr, ctx.lang)] : []),
          ]),
          summaryPairs: [{ label: 'أصناف تالفة', value: String(list.length) }],
        };
      }

      case 'inv_transfers': {
        const list = docsInPeriod.filter((d) => ['stock_transfer', 'load', 'isolate', 'stocktake'].includes(d.kind));
        return {
          id: activeInquiry,
          title: 'التحويلات والتسويات المخزنية',
          subtitle: periodSub,
          headers: ['المستند', 'النوع', 'البيان', 'التاريخ', 'الحالة'],
          rows: list.map((d) => [d.code, labelKind(d.kind, ctx.lang), d.memo || d.reason || d.party_name || '—', formatDateAr(d.date, ctx.lang), labelInquiryDocStatusAr(d.status)]),
          rowDocIds: list.map((d) => d.id),
          summaryPairs: [{ label: 'عدد العمليات', value: String(list.length) }],
        };
      }

      case 'cash_movement': {
        const inKinds = new Set(['sale', 'pos', 'receipt', 'installment_payment', 'custody_deliver', 'purchase_return']);
        const outKinds = new Set(['purchase', 'payment', 'expense', 'sale_return', 'custody_reinforce', 'payroll', 'loan']);
        const list = docsInPeriod.filter((d) =>
          isCashMovementIncluded(d, { mode: cashMode, showIn: cashShowIn, showOut: cashShowOut }, inKinds, outKinds),
        );
        const totalIn = list.filter((d) => inKinds.has(d.kind)).reduce((s, d) => s + computeDocCashAmount(d), 0);
        const totalOut = list.filter((d) => outKinds.has(d.kind)).reduce((s, d) => s + computeDocCashAmount(d), 0);
        return {
          id: activeInquiry,
          title: `تقرير بحركة الصندوق والبنك (${cashMode === 'cash' ? 'نقداً' : cashMode === 'bank' ? 'بنكي / بطاقة' : 'الكل'})`,
          subtitle: periodSub,
          headers: ['المرجع', 'الحركة', 'الطرف', 'التاريخ', 'المبلغ'],
          rows: list.map((d) => [
            d.code,
            `${labelKind(d.kind, ctx.lang)}${d.kind === 'transfer' ? '' : inKinds.has(d.kind) ? ' (+)' : ' (-)'}`,
            d.party_name || d.expense_item || d.memo || '—',
            formatDateAr(d.date, ctx.lang),
            formatMoney(computeDocCashAmount(d), curr, ctx.lang),
          ]),
          rowDocIds: list.map((d) => d.id),
          summaryPairs: [
            { label: 'إجمالي الإضافة', value: formatMoney(totalIn, curr, ctx.lang) },
            { label: 'إجمالي الخصم', value: formatMoney(totalOut, curr, ctx.lang) },
            { label: 'الصافي', value: formatMoney(totalIn - totalOut, curr, ctx.lang) },
          ],
        };
      }

      case 'capital_report':
      case 'zakat_calc': {
        const cashBal = computeCashAndBankBalance(ctx.accounting?.accounts || []);
        const invBal = ctx.items.reduce((s, i) => s + Number(i.stockValue || 0), 0);
        const arBal = customers.reduce((s, c) => s + Math.max(0, Number(c.balance || 0)), 0);
        const apBal = suppliers.reduce((s, sp) => s + Math.max(0, Number(sp.balance || 0)), 0);
        const zakatBase = Math.max(0, cashBal + invBal + arBal - apBal);
        const zakatDue = zakatBase * 0.025;
        return {
          id: activeInquiry,
          title: activeInquiry === 'zakat_calc' ? 'حساب الزكاة الشرعية (2.5%)' : 'تقرير رأس المال العامل',
          subtitle: 'احتساب فوري وفق الأرصدة الحالية',
          headers: ['المكون المالي', 'القيمة'],
          rows: [
            ['النقدية بالصناديق والبنوك', formatMoney(cashBal, curr, ctx.lang)],
            ['تقييم المخزون الحالي', formatMoney(invBal, curr, ctx.lang)],
            ['ذمم العملاء المدينة', formatMoney(arBal, curr, ctx.lang)],
            ['(-) التزامات الموردين الدائنة', formatMoney(apBal, curr, ctx.lang)],
            ['صافي وعاء رأس المال / الزكاة', formatMoney(zakatBase, curr, ctx.lang)],
            ...(activeInquiry === 'zakat_calc' ? [['مقدار الزكاة المستحقة (2.5%)', formatMoney(zakatDue, curr, ctx.lang)]] : []),
          ],
          summaryPairs: [
            { label: 'الوعاء الزكوي', value: formatMoney(zakatBase, curr, ctx.lang) },
            ...(activeInquiry === 'zakat_calc' ? [{ label: 'الزكاة (2.5%)', value: formatMoney(zakatDue, curr, ctx.lang) }] : []),
          ],
        };
      }

      case 'vat_return':
      case 'vat_return_net': {
        const salesTax = docsInPeriod.filter((d) => isSaleKind(d.kind) && d.status === 'posted').reduce((s, d) => s + Number(d.tax_amount || 0), 0);
        const saleRetTax = docsInPeriod.filter((d) => d.kind === 'sale_return' && d.status === 'posted').reduce((s, d) => s + Number(d.tax_amount || 0), 0);
        const purTax = docsInPeriod.filter((d) => d.kind === 'purchase' && d.status === 'posted').reduce((s, d) => s + Number(d.tax_amount || 0), 0);
        const purRetTax = docsInPeriod.filter((d) => d.kind === 'purchase_return' && d.status === 'posted').reduce((s, d) => s + Number(d.tax_amount || 0), 0);
        const includeRets = activeInquiry === 'vat_return_net';
        const outVat = includeRets ? salesTax - saleRetTax : salesTax;
        const inVat = includeRets ? purTax - purRetTax : purTax;
        const netVat = outVat - inVat;
        return {
          id: activeInquiry,
          title: includeRets ? 'الإقرار الضريبي مع المرتجعات' : 'تقرير بالإقرار الضريبي',
          subtitle: periodSub,
          headers: ['بند الإقرار الضريبي', 'المبلغ'],
          rows: [
            ['ضريبة المخرجات (المبيعات)', formatMoney(salesTax, curr, ctx.lang)],
            ...(includeRets ? [['(-) ضريبة مرتجعات المبيعات', formatMoney(saleRetTax, curr, ctx.lang)]] : []),
            ['ضريبة المدخلات (المشتريات)', formatMoney(purTax, curr, ctx.lang)],
            ...(includeRets ? [['(-) ضريبة مرتجعات المشتريات', formatMoney(purRetTax, curr, ctx.lang)]] : []),
            ['صافي الضريبة المستحقة للهيئة', formatMoney(netVat, curr, ctx.lang)],
          ],
          summaryPairs: [
            { label: 'ضريبة المخرجات', value: formatMoney(outVat, curr, ctx.lang) },
            { label: 'ضريبة المدخلات', value: formatMoney(inVat, curr, ctx.lang) },
            { label: 'صافي المستحق', value: formatMoney(netVat, curr, ctx.lang) },
          ],
        };
      }

      case 'exp_summary':
      case 'exp_by_item':
      case 'exp_by_source': {
        const list = docsInPeriod.filter((d) => d.kind === 'expense' && d.status === 'posted');
        const tot = list.reduce((s, d) => s + Number(d.total || 0), 0);
        const sourceLabel = (src?: string | null, pay?: string) =>
          src === 'custody'
            ? 'من العهدة النقدية'
            : src === 'rep_paid'
              ? 'دفعه المندوب'
              : src === 'personal'
                ? 'مصروف شخصي'
                : pay === 'bank'
                  ? 'حساب بنكي'
                  : 'الصندوق الرئيسي';
        if (activeInquiry === 'exp_by_item' || activeInquiry === 'exp_by_source') {
          const grouped = new Map<string, { label: string; count: number; total: number }>();
          list.forEach((d) => {
            const key =
              activeInquiry === 'exp_by_item'
                ? d.expense_item || d.memo || 'مصروف عام'
                : sourceLabel(d.source, d.pay_method);
            const prev = grouped.get(key) || { label: key, count: 0, total: 0 };
            prev.count += 1;
            prev.total += Number(d.total || 0);
            grouped.set(key, prev);
          });
          const entries = Array.from(grouped.values());
          return {
            id: activeInquiry,
            title: activeInquiry === 'exp_by_item' ? 'المصروفات حسب البند' : 'المصروفات حسب المصدر',
            subtitle: periodSub,
            headers: [activeInquiry === 'exp_by_item' ? 'البند' : 'المصدر', 'عدد السندات', 'الإجمالي'],
            rows: entries.map((e) => [e.label, e.count, formatMoney(e.total, curr, ctx.lang)]),
            summaryPairs: [
              { label: 'عدد السندات', value: String(list.length) },
              { label: 'إجمالي المصروفات', value: formatMoney(tot, curr, ctx.lang) },
            ],
          };
        }
        return {
          id: activeInquiry,
          title: 'تقرير بالمصروفات',
          subtitle: periodSub,
          headers: ['السند', 'البند', 'التاريخ', 'المصدر', 'المبلغ'],
          rows: list.map((d) => [
            d.code,
            d.expense_item || d.memo || 'مصروف',
            formatDateAr(d.date, ctx.lang),
            sourceLabel(d.source, d.pay_method),
            formatMoney(d.total, curr, ctx.lang),
          ]),
          rowDocIds: list.map((d) => d.id),
          summaryPairs: [
            { label: 'عدد السندات', value: String(list.length) },
            { label: 'إجمالي المصروفات', value: formatMoney(tot, curr, ctx.lang) },
          ],
        };
      }

      case 'custody_summary': {
        const list = ctx.custodyList;
        const totCash = list.reduce((s, c) => s + Number(c.cash || 0), 0);
        const totGoods = list.reduce((s, c) => s + Number(c.goods || 0), 0);
        const totAr = list.reduce((s, c) => s + Number(c.ar || 0), 0);
        return {
          id: activeInquiry,
          title: 'عهد المندوبين (نقدية وبضاعة وذمم)',
          subtitle: 'أرصدة العهد الفعلية الحالية',
          headers: ['الموظف', 'نقدية العهدة', 'عهدة البضاعة', 'الذمم', 'المصروفات'],
          rows: list.map((c) => [
            c.employee.name,
            formatMoney(c.cash, curr, ctx.lang),
            formatMoney(c.goods, curr, ctx.lang),
            formatMoney(c.ar, curr, ctx.lang),
            formatMoney(c.expenses, curr, ctx.lang),
          ]),
          summaryPairs: [
            { label: 'نقدية العهد', value: formatMoney(totCash, curr, ctx.lang) },
            { label: 'بضاعة العهد', value: formatMoney(totGoods, curr, ctx.lang) },
            { label: 'ذمم المندوبين', value: formatMoney(totAr, curr, ctx.lang) },
          ],
        };
      }

      case 'rep_targets': {
        const targets = ctx.targetsBundle?.targets || [];
        const totalAchieved = targets.reduce((s, t) => s + Number(t.achievedValue || 0), 0);
        const totalComm = targets.reduce((s, t) => s + Number(t.totalCommission || 0), 0);
        return {
          id: activeInquiry,
          title: 'أهداف وعمولات المندوبين',
          subtitle: 'نسب الإنجاز والعمولات المستحقة',
          headers: ['المندوب', 'الهدف', 'المحقق', 'الإنجاز %', 'العمولة'],
          rows: targets.map((t) => [
            t.repName,
            formatMoney(t.targetValue, curr, ctx.lang),
            formatMoney(t.achievedValue, curr, ctx.lang),
            `${formatNum(t.completionPct, 1)}%`,
            formatMoney(t.totalCommission, curr, ctx.lang),
          ]),
          summaryPairs: [
            { label: 'إجمالي المحقق', value: formatMoney(totalAchieved, curr, ctx.lang) },
            { label: 'إجمالي العمولات', value: formatMoney(totalComm, curr, ctx.lang) },
          ],
        };
      }

      case 'rep_visits': {
        const visits = (ctx.ops?.visits || []).filter((v) => inRange(v.date));
        const doneCount = visits.filter((v) => v.status === 'completed' || v.status === 'done').length;
        return {
          id: activeInquiry,
          title: 'سجل زيارات المندوبين للعملاء',
          subtitle: periodSub,
          headers: ['العميل', 'التاريخ', 'الوقت', 'الحالة / النتيجة'],
          rows: visits.map((v) => [
            v.party_name || 'عميل',
            formatDateAr(v.date, ctx.lang),
            v.time || '—',
            v.result || (v.status === 'completed' || v.status === 'done' ? 'مكتملة' : 'مجدولة'),
          ]),
          summaryPairs: [
            { label: 'إجمالي الزيارات', value: String(visits.length) },
            { label: 'الزيارات المكتملة', value: String(doneCount) },
          ],
        };
      }

      case 'hr_attendance': {
        const emps = ctx.ops?.employees || [];
        const att = (ctx.ops?.attendance || []).filter((a) => inRange(a.date));
        return {
          id: activeInquiry,
          title: 'الموظفون وسجل الحضور',
          subtitle: periodSub,
          headers: ['الموظف', 'المسمى', 'أيام الحضور', ...(canViewPayroll ? ['الراتب الأساسي'] : [])],
          rows: emps.map((e) => {
            const empAtt = att.filter((a) => a.employee_id === e.id).length;
            return [
              e.name,
              e.job || '—',
              `${empAtt} يوم`,
              ...(canViewPayroll ? [formatMoney(e.salary, curr, ctx.lang)] : []),
            ];
          }),
          summaryPairs: [
            { label: 'عدد الموظفين', value: String(emps.length) },
            { label: 'سجلات الحضور بالفترة', value: String(att.length) },
          ],
        };
      }

      default:
        return null;
    }
  }, [
    activeInquiry,
    effectiveDocs,
    partyServerDocs,
    agingData,
    ctx.items,
    ctx.warehouses,
    ctx.custodyList,
    ctx.accounting?.accounts,
    ctx.ops?.visits,
    ctx.ops?.employees,
    ctx.ops?.attendance,
    ctx.targetsBundle?.targets,
    ctx.lang,
    customers,
    suppliers,
    dateFrom,
    dateTo,
    isDateRangeReversed,
    curr,
    taxMul,
    taxPct,
    canCost,
    canViewPayroll,
    selectedPartyId,
    selectedItemId,
    selectedCategoryId,
    selectedWarehouseId,
    custDetailed,
    custHideCash,
    custIncludeReturns,
    supDetailed,
    supHideCash,
    invAvailableOnly,
    cashMode,
    cashShowIn,
    cashShowOut,
  ]);

  type InquiryRowSpec = {
    id: InquiryId;
    label: string;
    options?: React.ReactNode;
  };

  type CategorySpec = {
    id: string;
    title: string;
    icon: React.ComponentType<{ className?: string }>;
    toneClass: string;
    visible: boolean;
    items: InquiryRowSpec[];
  };

  const categories: CategorySpec[] = [
    {
      id: 'store',
      title: 'حركة النشاط والملخص',
      icon: Activity,
      toneClass: 'text-[var(--pri)]',
      visible: canActivity,
      items: [
        { id: 'activity_log', label: 'عرض حركة النشاط اليومية' },
        { id: 'profit_summary', label: 'عرض ملخص الأرباح والنتائج' },
      ],
    },
    {
      id: 'sales',
      title: 'المبيعات',
      icon: ShoppingCart,
      toneClass: 'text-[var(--ok)]',
      visible: canSales,
      items: [
        { id: 'sales_summary', label: 'تقرير بالمبيعات' },
        ...(canCost ? [{ id: 'sales_profit' as const, label: 'تقارير الأرباح' }] : []),
        { id: 'sales_invoices', label: 'عرض فواتير المبيعات' },
        { id: 'sales_discounts', label: 'تقرير بالخصومات' },
        { id: 'sales_credit', label: 'تقرير بالفواتير الآجل' },
        { id: 'sales_returns', label: 'تقرير بفواتير المرتجع - مبيعات' },
        { id: 'sales_voided', label: 'تقرير بفواتير المبيعات التي تم إلغاؤها' },
        { id: 'sales_quotes', label: 'تقرير بعروض الأسعار' },
        { id: 'sales_tax_by_customer', label: 'إجمالي الضرائب حسب العميل' },
      ],
    },
    {
      id: 'customers',
      title: 'العملاء والذمم',
      icon: Users,
      toneClass: 'text-[var(--info)]',
      visible: canCustomers || canAging,
      items: [
        ...(canCustomers ? [{ id: 'cust_receivables' as const, label: 'ذمم العملاء' }] : []),
        ...(canAging ? [{ id: 'cust_aging' as const, label: 'أعمار ديون العملاء (30/60/90+)' }] : []),
        ...(canCustomers
          ? [
              {
                id: 'cust_statement' as const,
                label: 'كشف حساب عميل',
                options: (
                  <div className="space-y-0.5 pt-1">
                    <TogglePill checked={custDetailed} onChange={setCustDetailed} label="كشف تفصيلي بالأصناف" />
                    <TogglePill checked={custHideCash} onChange={setCustHideCash} label="إخفاء الفواتير النقدية" />
                    <TogglePill checked={custIncludeReturns} onChange={setCustIncludeReturns} label="تضمين المرتجعات" />
                  </div>
                ),
              },
              { id: 'cust_receipts' as const, label: 'تقرير بسندات القبض للعملاء' },
              { id: 'cust_payments_by_method' as const, label: 'تقرير بحركة السداد للعملاء حسب طريقة الدفع' },
              { id: 'cust_invoices' as const, label: 'تقرير بالفواتير لعميل' },
            ]
          : []),
      ],
    },
    {
      id: 'purchases',
      title: 'المشتريات',
      icon: ShoppingBag,
      toneClass: 'text-[var(--wa)]',
      visible: canPurchases,
      items: [
        { id: 'pur_summary', label: 'تقرير بالمشتريات' },
        { id: 'pur_invoices', label: 'عرض فواتير المشتريات' },
        { id: 'pur_returns', label: 'تقرير بفواتير المرتجع - مشتريات' },
        { id: 'pur_voided', label: 'تقرير بفواتير المشتريات التي تم إلغاؤها' },
        { id: 'pur_orders', label: 'تقرير بطلبات الشراء' },
      ],
    },
    {
      id: 'suppliers',
      title: 'الموردين',
      icon: Truck,
      toneClass: 'text-[var(--wa)]',
      visible: canSuppliers,
      items: [
        { id: 'sup_payables', label: 'تقرير بالمتبقي للموردين' },
        {
          id: 'sup_statement',
          label: 'كشف حساب مورد',
          options: (
            <div className="space-y-0.5 pt-1">
              <TogglePill checked={supDetailed} onChange={setSupDetailed} label="كشف تفصيلي بالأصناف" />
              <TogglePill checked={supHideCash} onChange={setSupHideCash} label="إخفاء الفواتير النقدية" />
            </div>
          ),
        },
        { id: 'sup_payments', label: 'تقرير بسندات الصرف للموردين' },
        { id: 'sup_invoices', label: 'تقرير بالفواتير لمورد' },
      ],
    },
    {
      id: 'warehouses',
      title: 'المخازن والأصناف',
      icon: Warehouse,
      toneClass: 'text-[var(--pri)]',
      visible: canItems,
      items: [
        {
          id: 'inv_stock',
          label: 'جرد مخزني شامل',
          options: (
            <div className="pt-1">
              <TogglePill checked={invAvailableOnly} onChange={setInvAvailableOnly} label="إظهار الكميات المتوفرة فقط" />
            </div>
          ),
        },
        { id: 'inv_by_warehouse', label: 'جرد حسب المستودع' },
        { id: 'inv_by_category', label: 'جرد مخزني حسب التصنيف' },
        { id: 'inv_low_stock', label: 'نواقص المخزون وإعادة الطلب' },
        { id: 'inv_price_lookup', label: 'استعلام السعر الشامل والباركود' },
        ...(ctx.settings.trackExpiryDates !== false
          ? [{ id: 'inv_expiry' as const, label: 'تقرير بالمنتجات حسب تاريخ الانتهاء' }]
          : []),
        { id: 'inv_item_movement', label: 'تقرير بحركة منتج' },
        { id: 'inv_damaged', label: 'تقرير بالمنتجات التالفة' },
        { id: 'inv_transfers', label: 'التحويلات والتسويات المخزنية (تحويل، تحميل، عزل، جرد)' },
      ],
    },
    {
      id: 'cash_tax',
      title: 'الصندوق والضريبة والزكاة',
      icon: Landmark,
      toneClass: 'text-[var(--er)]',
      visible: canCash || canAccounting,
      items: [
        ...(canCash
          ? [
              {
                id: 'cash_movement' as const,
                label: 'تقرير بحركة الصندوق والبنك',
                options: (
                  <div className="space-y-1.5 pt-1.5" onClick={(e) => e.stopPropagation()}>
                    <div className="grid grid-cols-3 gap-1">
                      {[
                        { k: 'all' as const, l: 'الكل' },
                        { k: 'cash' as const, l: 'نقداً' },
                        { k: 'bank' as const, l: 'بنكي' },
                      ].map((opt) => (
                        <button
                          key={opt.k}
                          type="button"
                          onClick={() => setCashMode(opt.k)}
                          className={`min-h-[30px] rounded-lg text-[11.5px] font-bold cursor-pointer transition-colors ${
                            cashMode === opt.k
                              ? 'bg-[var(--pri)] text-white'
                              : 'bg-[var(--surface-2)] text-[var(--mu)] border border-[var(--bd)]'
                          }`}
                        >
                          {opt.l}
                        </button>
                      ))}
                    </div>
                    <TogglePill checked={cashShowIn} onChange={setCashShowIn} label="إظهار حركات الإضافة (+)" />
                    <TogglePill checked={cashShowOut} onChange={setCashShowOut} label="إظهار حركات الخصم (-)" />
                  </div>
                ),
              },
            ]
          : []),
        ...(canAccounting
          ? [
              { id: 'capital_report' as const, label: 'تقرير رأس المال العامل' },
              { id: 'zakat_calc' as const, label: 'حساب الزكاة الشرعية (2.5%)' },
              { id: 'vat_return' as const, label: 'تقرير بالإقرار الضريبي' },
              { id: 'vat_return_net' as const, label: 'تقرير بالإقرار الضريبي مع المرتجعات' },
            ]
          : []),
      ],
    },
    {
      id: 'expenses_custody',
      title: 'المصروفات والعهد',
      icon: Receipt,
      toneClass: 'text-[var(--er)]',
      visible: canExpenses || canCustody,
      items: [
        ...(canExpenses
          ? [
              { id: 'exp_summary' as const, label: 'تقرير بالمصروفات' },
              { id: 'exp_by_item' as const, label: 'تقرير بالمصروفات حسب البند' },
              { id: 'exp_by_source' as const, label: 'تقرير بالمصروفات حسب المصدر (صندوق/عهدة/مندوب)' },
            ]
          : []),
        ...(canCustody ? [{ id: 'custody_summary' as const, label: 'عهد المندوبين (نقدية وبضاعة وذمم)' }] : []),
      ],
    },
    {
      id: 'team_field',
      title: 'المندوبون وفريق العمل',
      icon: Target,
      toneClass: 'text-[var(--pri)]',
      visible: canTargets || canVisits || canEmployees,
      items: [
        ...(canTargets ? [{ id: 'rep_targets' as const, label: 'أهداف وعمولات المندوبين' }] : []),
        ...(canVisits ? [{ id: 'rep_visits' as const, label: 'سجل زيارات المندوبين للعملاء' }] : []),
        ...(canEmployees ? [{ id: 'hr_attendance' as const, label: 'الموظفون وسجل الحضور' }] : []),
      ],
    },
  ];

  const q = searchText.trim().toLowerCase();
  const filteredCategories = categories
    .filter((cat) => cat.visible && cat.items.length > 0)
    .map((cat) => {
      if (!q) return cat;
      if (cat.title.toLowerCase().includes(q)) return cat;
      return {
        ...cat,
        items: cat.items.filter((item) => item.label.toLowerCase().includes(q)),
      };
    })
    .filter((cat) => cat.items.length > 0);

  const verifyServerExport = async (format: 'pdf' | 'xlsx' | 'whatsapp') => {
    if (!report) return false;
    if (!canExport) {
      ctx.notify('لا تملك صلاحية تصدير تقارير الاستعلامات.', 'err');
      return false;
    }
    if (!ctx.online) return true;
    await apiFetch('/api/inquiries/export', {
      method: 'POST',
      body: JSON.stringify({ inquiryId: report.id, format, from: dateFrom, to: dateTo }),
    });
    return true;
  };

  const handleExportPdf = async () => {
    if (!report) return;
    if (report.rows.length === 0) {
      ctx.notify('لا توجد بيانات لتصديرها في هذه الفترة.', 'warn');
      return;
    }
    try {
      const ok = await verifyServerExport('pdf');
      if (!ok) return;
      await exportReportTablePDF({
        filename: `orvex-${report.id}-${dateTo}`,
        title: report.title,
        subtitle: report.subtitle,
        companyName: ctx.settings.name || 'ORVEX',
        taxNo: ctx.settings.taxNo,
        headers: report.headers,
        rows: report.rows,
        summaryPairs: report.summaryPairs,
        lang: ctx.lang,
      });
      ctx.notify('تم تصدير تقرير الاستعلام بصيغة PDF', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تصدير ملف PDF', 'err');
    }
  };

  const handleExportExcel = async () => {
    if (!report) return;
    if (report.rows.length === 0) {
      ctx.notify('لا توجد بيانات لتصديرها في هذه الفترة.', 'warn');
      return;
    }
    try {
      const ok = await verifyServerExport('xlsx');
      if (!ok) return;
      exportRowsXLSX(
        `orvex-${report.id}-${dateTo}`,
        report.title.slice(0, 28),
        report.headers,
        report.rows,
        [ctx.settings.name || 'ORVEX', report.title, report.subtitle],
      );
      ctx.notify('تم تصدير تقرير الاستعلام بصيغة Excel', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تصدير ملف Excel', 'err');
    }
  };

  const buildWhatsAppShareUrl = () => {
    if (!report || !canExport) return '#';
    const summaryText = report.summaryPairs.map((p) => `• ${p.label}: ${p.value}`).join('\n');
    const msg = `${ctx.settings.name || 'ORVEX'}\n${report.title}\n${report.subtitle}\n${summaryText}`;
    return `https://wa.me/?text=${encodeURIComponent(msg)}`;
  };

  const filteredCustomerOptions = useMemo(() => {
    const pq = partySearch.trim().toLowerCase();
    if (!pq) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(pq) ||
        String(c.phone || '').toLowerCase().includes(pq) ||
        String(c.shop_name || '').toLowerCase().includes(pq),
    );
  }, [customers, partySearch]);

  const filteredSupplierOptions = useMemo(() => {
    const pq = partySearch.trim().toLowerCase();
    if (!pq) return suppliers;
    return suppliers.filter(
      (s) =>
        s.name.toLowerCase().includes(pq) ||
        String(s.phone || '').toLowerCase().includes(pq) ||
        String(s.shop_name || '').toLowerCase().includes(pq),
    );
  }, [suppliers, partySearch]);

  const filteredItemOptions = useMemo(() => {
    const iq = itemSearch.trim().toLowerCase();
    if (!iq) return ctx.items;
    return ctx.items.filter(
      (it) =>
        it.name.toLowerCase().includes(iq) ||
        String(it.barcode || '').toLowerCase().includes(iq) ||
        String(it.sku || '').toLowerCase().includes(iq),
    );
  }, [ctx.items, itemSearch]);

  if (!canViewInquiries) {
    return (
      <div className="space-y-3" data-testid="inquiries-module-view">
        <ScreenHeader
          code="ORV-148"
          lang={ctx.lang}
          title="الاستعلامات"
          subtitle="استعلام وتقارير شاملة حسب الفترة مع تصدير فوري"
        />
        <EmptyState text="غير مصرح لك بعرض قسم الاستعلامات." />
      </div>
    );
  }

  const isAnyLoading = docsLoading || (activeInquiry === 'cust_aging' && agingLoading) || partyDocsLoading;
  const activeError =
    (activeInquiry === 'cust_aging' ? agingError : null) ||
    partyDocsError ||
    docsError;

  return (
    <div className="space-y-3" data-testid="inquiries-module-view">
      <ScreenHeader
        code="ORV-148"
        lang={ctx.lang}
        title="الاستعلامات"
        subtitle="استعلام وتقارير شاملة حسب الفترة مع تصدير فوري"
        actions={
          canItems ? (
            <button
              type="button"
              data-testid="inquiry-scan-btn"
              onClick={() => setScannerOpen(true)}
              className={btnPrimary}
            >
              <ScanBarcode className="w-4 h-4" />
              <span>باركود</span>
            </button>
          ) : undefined
        }
      />

      {/* Unified Date Range Strip (للفترة من ... إلى ...) */}
      <div className={`${cardCls} p-3 space-y-2`} data-testid="inquiries-period-bar">
        <div className="grid grid-cols-2 gap-2">
          <div className="min-w-0">
            <label className="block text-[11px] font-bold text-[var(--mu)] mb-1">للفترة من</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className={`${inputCls} min-h-[38px] py-1 px-2 text-[12.5px] font-mono-num`}
            />
          </div>
          <div className="min-w-0">
            <label className="block text-[11px] font-bold text-[var(--mu)] mb-1">إلى</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className={`${inputCls} min-h-[38px] py-1 px-2 text-[12.5px] font-mono-num`}
            />
          </div>
        </div>

        {/* Quick Period Chips + Filter Search */}
        {(() => {
          const fyRange = resolveFiscalYearRange(ctx.settings.fiscalYearStart, ctx.settings.fiscalYearEnd, todayIso());
          const presets = [
            { label: 'اليوم', from: todayIso(), to: todayIso() },
            { label: '7 أيام', from: daysAgoIso(7), to: todayIso() },
            { label: '30 يوم', from: daysAgoIso(30), to: todayIso() },
            { label: '90 يوم', from: daysAgoIso(90), to: todayIso() },
            { label: 'السنة المالية', from: fyRange.from, to: fyRange.to },
          ];
          return (
            <div className="grid grid-cols-5 gap-1">
              {presets.map((preset) => {
                const active = dateFrom === preset.from && dateTo === preset.to;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setDateFrom(preset.from);
                      setDateTo(preset.to);
                    }}
                    className={`min-h-[32px] px-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors truncate ${
                      active
                        ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold'
                        : 'bg-[var(--surface-2)] text-[var(--mu)] border border-[var(--bd)]/60'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          );
        })()}

        <div className="relative">
          <Search className="w-4 h-4 text-[var(--pri)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
          <input
            type="text"
            data-testid="inquiry-search-input"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="ابحث عن نوع استعلام (كشف حساب، زكاة، جرد، إقرار...)"
            className={`${inputCls} min-h-[38px] py-1 ps-9 pe-9 text-[12.5px]`}
          />
          {searchText && (
            <button
              type="button"
              aria-label="مسح البحث"
              onClick={() => setSearchText('')}
              className="w-8 h-8 inline-flex items-center justify-center text-[var(--mu)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Status & Validation Alerts */}
        {isDateRangeReversed && (
          <div
            data-testid="inquiries-date-warning"
            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--wa)]/50 bg-[var(--wa)]/10 px-3 py-2 text-[12px] font-bold text-[var(--wa)]"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>تاريخ البداية بعد تاريخ النهاية — يرجى تصحيح الفترة.</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setDateFrom(dateTo);
                setDateTo(dateFrom);
              }}
              className="shrink-0 underline cursor-pointer"
            >
              تبديل
            </button>
          </div>
        )}

        {docsLoading && (
          <div
            data-testid="inquiries-loading"
            className="flex items-center gap-2 rounded-xl border border-[var(--pri)]/30 bg-[var(--pri)]/5 px-3 py-2 text-[12px] font-bold text-[var(--pri)]"
          >
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>جاري تحميل بيانات الاستعلامات من الخادم...</span>
          </div>
        )}

        {docsError && (
          <div
            data-testid="inquiries-error"
            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--er)]/40 bg-[var(--er)]/10 px-3 py-2 text-[12px] font-bold text-[var(--er)]"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="truncate">{docsError}</span>
            </span>
            <button
              type="button"
              onClick={() => setRetryTick((t) => t + 1)}
              className="inline-flex items-center gap-1 shrink-0 underline cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>إعادة</span>
            </button>
          </div>
        )}

        {docsTruncated && !isDateRangeReversed && (
          <div
            data-testid="inquiries-cap-warning"
            className="flex items-center gap-1.5 rounded-xl border border-[var(--wa)]/50 bg-[var(--wa)]/10 px-3 py-2 text-[11.5px] font-bold text-[var(--wa)]"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              تم الوصول إلى سقف التحميل ({formatNum(serverDocsUpToTo?.length || 0, 0)} من {formatNum(docsTotalCount, 0)} مستند) — ضيّق الفترة لدقة أعلى.
            </span>
          </div>
        )}

        {missingBarcodeWarning && (
          <div
            data-testid="inquiries-barcode-warning"
            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--wa)]/50 bg-[var(--wa)]/10 px-3 py-2 text-[12px] font-bold text-[var(--wa)]"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>الباركود غير موجود: {missingBarcodeWarning}</span>
            </span>
            <button
              type="button"
              aria-label="إغلاق تنبيه الباركود"
              onClick={() => setMissingBarcodeWarning(null)}
              className="w-6 h-6 inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Categorized Inquiry List (Matching Screenshot Architecture) */}
      {filteredCategories.length === 0 ? (
        <EmptyState text="لا توجد استعلامات مطابقة لبحثك." />
      ) : (
        <div className="space-y-3">
          {filteredCategories.map((cat) => {
            const CatIcon = cat.icon;
            return (
              <section key={cat.id} className="space-y-1.5" data-testid={`inquiry-cat-${cat.id}`}>
                {/* Category Header Strip */}
                <div className="px-2 py-1 flex items-center justify-between">
                  <h2 className={`text-[13.5px] font-extrabold flex items-center gap-1.5 ${cat.toneClass}`}>
                    <CatIcon className="w-4 h-4 shrink-0" />
                    <span>{cat.title}</span>
                  </h2>
                  <span className="text-[11px] font-bold text-[var(--mu)]">{cat.items.length}</span>
                </div>

                {/* Category Rows */}
                <div className={`${cardCls} overflow-hidden divide-y divide-[var(--bd)]/75`}>
                  {cat.items.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => openInquiry(item.id)}
                      role="button"
                      tabIndex={0}
                      data-testid={`inquiry-row-${item.id}`}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openInquiry(item.id);
                        }
                      }}
                      className="px-3.5 py-3 cursor-pointer hover:bg-[var(--surface-2)]/40 active:bg-[var(--surface-2)]/75 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[14px] font-bold text-[var(--tx)] leading-snug">{item.label}</span>
                        <ChevronLeft className="w-4 h-4 text-[var(--pri)] shrink-0" />
                      </div>
                      {item.options ? <div className="mt-1.5 ps-1">{item.options}</div> : null}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Live Inquiry Result BottomSheet */}
      <BottomSheet
        open={Boolean(activeInquiry && report)}
        onClose={() => setActiveInquiry(null)}
        title={report?.title || ''}
        subtitle={report?.subtitle || ''}
        wide
        footer={
          report && canExport ? (
            <div className="w-full flex items-center gap-2">
              <button type="button" data-testid="inquiry-export-pdf" onClick={() => void handleExportPdf()} className={`${btnPrimary} flex-1`}>
                <Download className="w-4 h-4" />
                <span>PDF</span>
              </button>
              <button type="button" data-testid="inquiry-export-excel" onClick={() => void handleExportExcel()} className={`${btnSecondary} flex-1`}>
                <FileSpreadsheet className="w-4 h-4" />
                <span>Excel</span>
              </button>
              <a
                href={buildWhatsAppShareUrl()}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="inquiry-export-whatsapp"
                className={`${btnSecondary} px-3 text-[var(--ok)]`}
                aria-label="مشاركة عبر واتساب"
              >
                <MessageCircle className="w-4 h-4" />
              </a>
            </div>
          ) : undefined
        }
      >
        {report && (
          <div className="space-y-3" data-testid="inquiry-result-sheet">
            {isDateRangeReversed && (
              <div className="flex items-center gap-1.5 rounded-xl border border-[var(--wa)]/50 bg-[var(--wa)]/10 px-3 py-2 text-[12px] font-bold text-[var(--wa)]">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>تاريخ البداية بعد تاريخ النهاية — يرجى تصحيح الفترة.</span>
              </div>
            )}
            {isAnyLoading && (
              <div className="flex items-center gap-2 rounded-xl border border-[var(--pri)]/30 bg-[var(--pri)]/5 px-3 py-2 text-[12px] font-bold text-[var(--pri)]">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>جاري تحديث بيانات التقرير...</span>
              </div>
            )}
            {activeError && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--er)]/40 bg-[var(--er)]/10 px-3 py-2 text-[12px] font-bold text-[var(--er)]">
                <span className="truncate">{activeError}</span>
                <button
                  type="button"
                  onClick={() => setRetryTick((t) => t + 1)}
                  className="shrink-0 underline cursor-pointer"
                >
                  إعادة
                </button>
              </div>
            )}
            {(partyDocsTruncated || (docsTruncated && activeInquiry !== 'cust_aging' && !partyServerDocs)) && !isDateRangeReversed && (
              <div className="flex items-center gap-1.5 rounded-xl border border-[var(--wa)]/50 bg-[var(--wa)]/10 px-3 py-2 text-[11.5px] font-bold text-[var(--wa)]">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>النتائج وصلت لسقف التحميل — قد تكون هناك حركات أقدم غير محملة.</span>
              </div>
            )}

            {/* Contextual Searchable Target Selector inside Result Sheet */}
            {(activeInquiry === 'cust_statement' || activeInquiry === 'cust_invoices') && customers.length > 0 && (
              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-bold text-[var(--mu)]">اختر العميل</label>
                <div className="relative">
                  <Search className="w-4 h-4 text-[var(--mu)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                  <input
                    type="text"
                    data-testid="inquiry-customer-search"
                    value={partySearch}
                    onChange={(e) => setPartySearch(e.target.value)}
                    placeholder="ابحث بالاسم أو الجوال..."
                    className={`${inputCls} min-h-[36px] py-1 ps-9 pe-8 text-[12.5px]`}
                  />
                  {partySearch && (
                    <button
                      type="button"
                      onClick={() => setPartySearch('')}
                      aria-label="مسح بحث العميل"
                      className="w-7 h-7 inline-flex items-center justify-center text-[var(--mu)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <select
                  data-testid="inquiry-customer-select"
                  className={inputCls}
                  value={filteredCustomerOptions.some((c) => c.id === selectedPartyId) ? selectedPartyId : (filteredCustomerOptions[0]?.id || selectedPartyId)}
                  onChange={(e) => setSelectedPartyId(e.target.value)}
                >
                  {filteredCustomerOptions.length === 0 ? (
                    <option value="">لا يوجد عملاء مطابقون</option>
                  ) : (
                    filteredCustomerOptions.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({formatMoney(c.balance, curr, ctx.lang)})
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            {(activeInquiry === 'sup_statement' || activeInquiry === 'sup_invoices') && suppliers.length > 0 && (
              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-bold text-[var(--mu)]">اختر المورد</label>
                <div className="relative">
                  <Search className="w-4 h-4 text-[var(--mu)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                  <input
                    type="text"
                    data-testid="inquiry-supplier-search"
                    value={partySearch}
                    onChange={(e) => setPartySearch(e.target.value)}
                    placeholder="ابحث بالاسم أو الجوال..."
                    className={`${inputCls} min-h-[36px] py-1 ps-9 pe-8 text-[12.5px]`}
                  />
                  {partySearch && (
                    <button
                      type="button"
                      onClick={() => setPartySearch('')}
                      aria-label="مسح بحث المورد"
                      className="w-7 h-7 inline-flex items-center justify-center text-[var(--mu)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <select
                  data-testid="inquiry-supplier-select"
                  className={inputCls}
                  value={filteredSupplierOptions.some((s) => s.id === selectedPartyId) ? selectedPartyId : (filteredSupplierOptions[0]?.id || selectedPartyId)}
                  onChange={(e) => setSelectedPartyId(e.target.value)}
                >
                  {filteredSupplierOptions.length === 0 ? (
                    <option value="">لا يوجد موردون مطابقون</option>
                  ) : (
                    filteredSupplierOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({formatMoney(s.balance, curr, ctx.lang)})
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            {activeInquiry === 'inv_item_movement' && ctx.items.length > 0 && (
              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-bold text-[var(--mu)]">اختر الصنف</label>
                <div className="relative">
                  <Search className="w-4 h-4 text-[var(--mu)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                  <input
                    type="text"
                    data-testid="inquiry-item-search"
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    placeholder="ابحث بالاسم أو الباركود أو الرمز..."
                    className={`${inputCls} min-h-[36px] py-1 ps-9 pe-8 text-[12.5px]`}
                  />
                  {itemSearch && (
                    <button
                      type="button"
                      onClick={() => setItemSearch('')}
                      aria-label="مسح بحث الصنف"
                      className="w-7 h-7 inline-flex items-center justify-center text-[var(--mu)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <select
                  data-testid="inquiry-item-select"
                  className={inputCls}
                  value={filteredItemOptions.some((it) => it.id === selectedItemId) ? selectedItemId : (filteredItemOptions[0]?.id || selectedItemId)}
                  onChange={(e) => setSelectedItemId(e.target.value)}
                >
                  {filteredItemOptions.length === 0 ? (
                    <option value="">لا توجد أصناف مطابقة</option>
                  ) : (
                    filteredItemOptions.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name} ({formatNum(it.stockQty)} {it.unit_name || ''})
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            {activeInquiry === 'inv_by_category' && ctx.categories.length > 0 && (
              <div>
                <label className="block text-[11.5px] font-bold text-[var(--mu)] mb-1">التصنيف</label>
                <select
                  className={inputCls}
                  value={selectedCategoryId}
                  onChange={(e) => setSelectedCategoryId(e.target.value)}
                >
                  <option value="">كل التصنيفات</option>
                  {ctx.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {activeInquiry === 'inv_by_warehouse' && ctx.warehouses.length > 0 && (
              <div>
                <label className="block text-[11.5px] font-bold text-[var(--mu)] mb-1">المستودع</label>
                <select
                  className={inputCls}
                  value={selectedWarehouseId}
                  onChange={(e) => setSelectedWarehouseId(e.target.value)}
                >
                  {ctx.warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Summary KPI Cards */}
            {report.summaryPairs.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {report.summaryPairs.map((sp) => (
                  <div key={sp.label} className="p-2.5 rounded-xl bg-[var(--surface-2)]/70 border border-[var(--bd)]">
                    <div className="text-[11px] font-semibold text-[var(--mu)] truncate">{sp.label}</div>
                    <div className="text-[14px] font-extrabold text-[var(--pri)] tabular-nums amt mt-0.5 truncate">
                      {sp.value}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Rows Display (Mobile-first clean cards) */}
            {report.rows.length === 0 ? (
              <EmptyState bare text="لا توجد بيانات مسجلة ضمن الفترة أو الخيارات المحددة." />
            ) : (
              <div className="space-y-2">
                {report.rows.map((row, idx) => {
                  const docId = report.rowDocIds?.[idx];
                  const canClickDoc = Boolean(docId && canOpenDoc);
                  const isSimplePair = report.headers.length === 2;
                  return (
                    <div
                      key={idx}
                      onClick={() => {
                        if (canClickDoc && docId) {
                          setActiveInquiry(null);
                          ctx.go('ORV-016', { docId });
                        }
                      }}
                      className={`p-3 rounded-xl border border-[var(--bd)] bg-[var(--card)] ${
                        canClickDoc ? 'cursor-pointer hover:border-[var(--pri)]/50 active:scale-[0.99] transition-all' : ''
                      }`}
                    >
                      {isSimplePair ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-bold text-[var(--tx)]">{String(row[0] ?? '—')}</span>
                          <span className="text-[13.5px] font-extrabold text-[var(--pri)] tabular-nums amt shrink-0">
                            {String(row[1] ?? '—')}
                          </span>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13.5px] font-extrabold text-[var(--tx)] truncate">
                              {String(row[0] ?? '—')}
                              {row[1] ? <span className="text-[12px] font-semibold text-[var(--mu)]"> · {String(row[1])}</span> : null}
                            </span>
                            <span className="text-[13.5px] font-extrabold text-[var(--pri)] tabular-nums amt shrink-0">
                              {String(row[row.length - 1] ?? '—')}
                            </span>
                          </div>
                          {row.length > 3 && (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-[var(--mu)]">
                              {report.headers.slice(2, -1).map((hdr, cIdx) => (
                                <span key={hdr} className="tabular-nums">
                                  {hdr}: <strong className="text-[var(--tx)]">{String(row[cIdx + 2] ?? '—')}</strong>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </BottomSheet>

      <BarcodeScannerSheet
        open={scannerOpen}
        muteSound={ctx.settings.muteSounds}
        onDetected={(code) => {
          const trimmed = String(code || '').trim();
          const lowered = trimmed.toLowerCase();
          const found = ctx.items.find(
            (it) =>
              String(it.barcode || '').trim() === trimmed ||
              String(it.sku || '').trim().toLowerCase() === lowered,
          );
          if (found) {
            setMissingBarcodeWarning(null);
            setSelectedItemId(found.id);
            setActiveInquiry('inv_item_movement');
          } else {
            setMissingBarcodeWarning(trimmed || '—');
            ctx.notify(`الباركود "${trimmed}" غير موجود في الأصناف.`, 'warn');
          }
        }}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  );
}
