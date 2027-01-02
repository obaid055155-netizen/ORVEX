import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  Briefcase,
  Calendar,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderTree,
  Landmark,
  Lock,
  MoreHorizontal,
  Package,
  Pencil,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Repeat,
  Route,
  Scale,
  Search,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx, DocRow, PaginatedDocsResponse, ReportsSummaryData } from '../lib/appTypes';
import { getCustodyHubConfig } from '../lib/custodyHub';
import { openDocShare } from '../lib/docShareBus';
import { printInvoiceHtml } from '../lib/exportPdfExcel';
import { EXPENSE_SOURCE_LABELS, exportRowsCSV, formatDateAr, formatMoney, formatNum, getLocalToday, labelKind } from '../lib/i18n';
import { getScreenDisplayName, useDraftState } from '../lib/navContext';
import {
  BottomSheet,
  Chip,
  ConfirmSheet,
  EmptyState,
  EyeMetricCard,
  PrintButton,
  ScreenHeader,
  ToggleSwitch,
  btnDanger,
  btnEmerald,
  btnPrimary,
  btnSecondary,
  cardCls,
  inputCls,
  listGroupCls,
} from './UiPrimitives';

interface CustodyStatementData {
  employee: { id: string; name: string; job: string; phone: string };
  summary: {
    repId: string;
    cash: number;
    goods: number;
    ar: number;
    reinforcements: number;
    collectedTotal: number;
    expenses: number;
    deliveries: number;
    owedToRep: number;
  };
  cashDocs: Array<{
    id: string;
    code: string;
    kind: string;
    date: string;
    pay_method: string;
    total: number;
    paid: number;
    remaining: number;
    source: string | null;
    expense_item: string | null;
    memo: string | null;
    status?: string;
  }>;
  goodsMoves: Array<{
    id: string;
    item_id: string;
    item_name: string | null;
    sku: string | null;
    barcode: string | null;
    qty: number;
    cost: number;
    value: number;
    type: string;
    date: string;
  }>;
  settlements: Array<{
    id: string;
    rep_id: string;
    rep_name?: string;
    period_start: string;
    period_end: string;
    cash_expected: number;
    cash_actual: number;
    cash_variance: number;
    goods_expected_val: number;
    goods_actual_val: number;
    goods_variance_val: number;
    variance_reason: string;
    status: string;
    approval_id: string | null;
    created_at: string;
  }>;
}

interface DailyCloseRow {
  id: string;
  date: string;
  cash_expected: number;
  cash_actual: number;
  cash_variance: number;
  status: string;
  notes: string;
  created_at: string;
}

interface BankReconciliationRow {
  id: string;
  bank_account_code: string;
  statement_date: string;
  statement_balance: number;
  book_balance: number;
  difference: number;
  status: string;
  notes: string;
  created_at: string;
}

export function CustodyCashExpensesViews({ ctx }: { ctx: AppCtx }) {
  const sc = ctx.screen;
  const curr = ctx.settings.currency || 'SAR';
  const [masked, setMasked] = useState<Record<string, boolean>>({});
  const toggleMask = (k: string) => setMasked((p) => ({ ...p, [k]: !p[k] }));

  const defaultRepId = ctx.user.repId || ctx.custodyList[0]?.repId || '';
  const [selectedRep, setSelectedRep] = useDraftState(ctx, 'custody_selected_rep', defaultRepId);

  // Form states
  const [amount, setAmount] = useDraftState(ctx, 'custody_exp_amount', 0);
  const [expSource, setExpSource] = useDraftState<'custody' | 'personal' | 'rep_paid' | 'cashbox' | 'bank'>(ctx, 'custody_exp_source', 'custody');
  const [expItem, setExpItem] = useDraftState(ctx, 'custody_exp_item', 'وقود');
  const [expMemo, setExpMemo] = useDraftState(ctx, 'custody_exp_memo', '');
  const [expDate, setExpDate] = useDraftState(ctx, 'custody_exp_date', getLocalToday());
  const [expFilter, setExpFilter] = useDraftState(ctx, 'custody_exp_filter', '');
  const [expItemsList, setExpItemsList] = useState<string[]>(['وقود', 'صيانة', 'ضيافة', 'إيجار', 'اتصالات']);
  const [newExpItem, setNewExpItem] = useDraftState(ctx, 'custody_new_exp_item', '');

  // Account transfer & Cash voucher states
  const accounts = ctx.accounting?.accounts || [];
  const [fromAcc, setFromAcc] = useDraftState(ctx, 'cash_from_acc', '');
  const [toAcc, setToAcc] = useDraftState(ctx, 'cash_to_acc', '');
  const [voucherCounterMode, setVoucherCounterMode] = useDraftState<'account' | 'party'>(ctx, 'voucher_counter_mode', 'account');
  const [voucherPartyId, setVoucherPartyId] = useDraftState(ctx, 'voucher_party_id', '');
  const [voucherCounterAcc, setVoucherCounterAcc] = useDraftState(ctx, 'voucher_counter_acc', '');
  const [voucherDate, setVoucherDate] = useDraftState(ctx, 'cash_voucher_date', getLocalToday());
  const [voucherPartySearch, setVoucherPartySearch] = useState('');
  const [voucherSubmitting, setVoucherSubmitting] = useState(false);
  const [selectedAccCode, setSelectedAccCode] = useDraftState(ctx, 'cash_selected_acc', '1000');
  const [stmtFromDate, setStmtFromDate] = useDraftState(ctx, 'cash_stmt_from', '');
  const [stmtToDate, setStmtToDate] = useDraftState(ctx, 'cash_stmt_to', '');
  const [stmtSearch, setStmtSearch] = useState('');
  const [stmtTypeFilter, setStmtTypeFilter] = useState<'all' | 'in' | 'out'>('all');
  const [cashTypeFilter, setCashTypeFilter] = useState<'all' | 'cash' | 'bank'>('all');
  const [reconcileBankCode, setReconcileBankCode] = useDraftState(ctx, 'reconcile_bank_code', '1010');
  const [reconcileFilter, setReconcileFilter] = useState<'all' | 'reconciled' | 'discrepancy'>('all');
  const [reconcileSearch, setReconcileSearch] = useState('');
  const [bankStmtBal, setBankStmtBal] = useDraftState(ctx, 'bank_stmt_bal', 0);
  const [bankStmtDate, setBankStmtDate] = useDraftState(ctx, 'bank_stmt_date', getLocalToday());
  const [reconcileNote, setReconcileNote] = useDraftState(ctx, 'bank_reconcile_note', '');
  const [dailyActualCash, setDailyActualCash] = useDraftState(ctx, 'custody_daily_actual', 0);
  const [settleCashActual, setSettleCashActual] = useDraftState(ctx, 'custody_settle_cash_actual', 0);
  const [settleGoodsActual, setSettleGoodsActual] = useDraftState(ctx, 'custody_settle_goods_actual', 0);
  const [settlePeriodStart, setSettlePeriodStart] = useDraftState(ctx, 'custody_settle_start', getLocalToday());
  const [settlePeriodEnd, setSettlePeriodEnd] = useDraftState(ctx, 'custody_settle_end', getLocalToday());
  const [settleNotes, setSettleNotes] = useDraftState(ctx, 'custody_settle_notes', '');
  const [deliverToCashier, setDeliverToCashier] = useState(false);
  const [dailyCloseNotes, setDailyCloseNotes] = useDraftState(ctx, 'daily_close_notes', '');

  // Live backend statement & history state
  const [repStatement, setRepStatement] = useState<CustodyStatementData | null>(null);
  const [repStmtLoading, setRepStmtLoading] = useState(false);
  const [repStmtError, setRepStmtError] = useState('');
  const [settlementsList, setSettlementsList] = useState<CustodyStatementData['settlements']>([]);
  const [dailyClosesList, setDailyClosesList] = useState<DailyCloseRow[]>([]);
  const [custodyDetailsError, setCustodyDetailsError] = useState('');
  const [expItemsError, setExpItemsError] = useState('');
  const [expItemsRetryTick, setExpItemsRetryTick] = useState(0);
  const [bankReconciliations, setBankReconciliations] = useState<BankReconciliationRow[]>([]);
  const [reconcileLoading, setReconcileLoading] = useState(false);
  const [reconcileError, setReconcileError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Approvals reject reason & mobile disclosure states
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [custodyMoreOpen, setCustodyMoreOpen] = useState(false);
  const [custodySearch, setCustodySearch] = useState('');
  const [custodyKindFilter, setCustodyKindFilter] = useState<'all' | 'cash' | 'goods'>('all');
  const [custodyFilterOpen, setCustodyFilterOpen] = useState(false);
  const [expSourceFilter, setExpSourceFilter] = useState<'all' | 'custody' | 'personal' | 'rep_paid' | 'cashbox' | 'bank'>('all');
  const [expCatFilter, setExpCatFilter] = useState<string>('all');
  const [expStatusFilter, setExpStatusFilter] = useState<'all' | 'posted' | 'void'>('all');
  const [expFromDate, setExpFromDate] = useState('');
  const [expToDate, setExpToDate] = useState('');
  const [expFilterOpen, setExpFilterOpen] = useState(false);
  const [expPage, setExpPage] = useState(1);
  const [expDocsPage, setExpDocsPage] = useState<PaginatedDocsResponse | null>(null);
  const [expServerSummary, setExpServerSummary] = useState<ReportsSummaryData | null>(null);
  const [expLoading, setExpLoading] = useState(false);
  const [expError, setExpError] = useState('');
  const [expRefreshTick, setExpRefreshTick] = useState(0);
  const [pendingVoidExp, setPendingVoidExp] = useState<DocRow | null>(null);
  const [expVoidReason, setExpVoidReason] = useState('');
  const [expVoidBusy, setExpVoidBusy] = useState(false);
  const [expItemSearch, setExpItemSearch] = useState('');
  const [editingExpItem, setEditingExpItem] = useState<{ orig: string; next: string } | null>(null);
  const [pendingDeleteExpItem, setPendingDeleteExpItem] = useState<string | null>(null);
  const [expItemBusy, setExpItemBusy] = useState(false);
  const [cashSearch, setCashSearch] = useState('');
  const [cashFilterOpen, setCashFilterOpen] = useState(false);
  const [cashMoreOpen, setCashMoreOpen] = useState(false);

  // Batch 9 Custody & Daily Close UI Filters
  const [approvalSearch, setApprovalSearch] = useState('');
  const [approvalFilter, setApprovalFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [showCustomExpItem, setShowCustomExpItem] = useState(false);
  const [settlementSearch, setSettlementSearch] = useState('');
  const [settlementFilter, setSettlementFilter] = useState<'all' | 'settled' | 'pending_approval'>('all');
  const [dailyCloseSearch, setDailyCloseSearch] = useState('');
  const [dailyCloseFilter, setDailyCloseFilter] = useState<'all' | 'match' | 'variance'>('all');
  const [cashDocsSearch, setCashDocsSearch] = useState('');
  const [cashDocsKindFilter, setCashDocsKindFilter] = useState<'all' | 'custody_reinforce' | 'expense' | 'custody_deliver' | 'collections'>('all');

  useEffect(() => {
    setExpPage(1);
  }, [sc, expSourceFilter, expCatFilter, expStatusFilter, expFromDate, expToDate, expFilter]);

  useEffect(() => {
    if (!['ORV-067', 'ORV-070'].includes(sc) || !ctx.online) return;
    if (expFromDate && expToDate && expFromDate > expToDate) return;
    let cancelled = false;
    const docsQs = new URLSearchParams({
      paginated: '1',
      kinds: 'expense',
      page: String(expPage),
      pageSize: '40',
    });
    if (expSourceFilter !== 'all') docsQs.set('source', expSourceFilter);
    if (expCatFilter !== 'all') docsQs.set('expenseItem', expCatFilter);
    if (expStatusFilter !== 'all') docsQs.set('status', expStatusFilter);
    if (expFromDate) docsQs.set('from', expFromDate);
    if (expToDate) docsQs.set('to', expToDate);
    if (expFilter.trim()) docsQs.set('q', expFilter.trim());

    const sumQs = new URLSearchParams({ kinds: 'expense' });
    if (expSourceFilter !== 'all') sumQs.set('source', expSourceFilter);
    if (expCatFilter !== 'all') sumQs.set('expenseItem', expCatFilter);
    if (expFromDate) sumQs.set('from', expFromDate);
    if (expToDate) sumQs.set('to', expToDate);
    if (expFilter.trim()) sumQs.set('q', expFilter.trim());

    setExpLoading(true);
    setExpError('');
    const t = setTimeout(() => {
      Promise.allSettled([
        apiFetch<PaginatedDocsResponse>(`/api/docs?${docsQs.toString()}`),
        apiFetch<ReportsSummaryData>(`/api/reports/summary?${sumQs.toString()}`),
      ])
        .then(([dRes, sRes]) => {
          if (cancelled) return;
          if (dRes.status === 'fulfilled') {
            setExpDocsPage(dRes.value);
          } else {
            setExpDocsPage(null);
            setExpError(dRes.reason instanceof Error ? dRes.reason.message : 'تعذر تحميل قائمة المصروفات.');
          }
          if (sRes.status === 'fulfilled') {
            setExpServerSummary(sRes.value);
          } else if (dRes.status === 'fulfilled') {
            setExpServerSummary(null);
          }
        })
        .finally(() => {
          if (!cancelled) setExpLoading(false);
        });
    }, expFilter ? 180 : 0);

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [sc, expPage, expSourceFilter, expCatFilter, expStatusFilter, expFromDate, expToDate, expFilter, expRefreshTick, ctx.online, ctx.docs.length]);

  useEffect(() => {
    if (sc === 'ORV-060' || sc === 'ORV-068' || sc === 'ORV-069') {
      setExpItemsError('');
      apiFetch<{ value: string[] | null }>('/api/kv/expItems')
        .then((d) => {
          if (Array.isArray(d.value) && d.value.length > 0) setExpItemsList(d.value);
        })
        .catch((err) => {
          if (sc === 'ORV-069') {
            setExpItemsError(err instanceof Error ? err.message : 'تعذر تحميل بنود المصروفات');
          }
        });
    }
  }, [sc, expItemsRetryTick]);

  const activeCustody = ctx.custodyList.find((c) => c.repId === selectedRep) || ctx.custodyList[0];
  const effectiveRepId = activeCustody?.repId || selectedRep;

  const loadCustodyDetails = useCallback(async () => {
    if (!['ORV-058', 'ORV-064', 'ORV-065', 'ORV-066'].includes(sc)) return;
    setCustodyDetailsError('');
    if (effectiveRepId) {
      setRepStmtLoading(true);
      setRepStmtError('');
      apiFetch<CustodyStatementData>(`/api/custody/statement/${encodeURIComponent(effectiveRepId)}`)
        .then((d) => setRepStatement(d))
        .catch((err) => {
          setRepStatement(null);
          setRepStmtError(err instanceof Error ? err.message : 'تعذر تحميل تفاصيل العهدة.');
        })
        .finally(() => setRepStmtLoading(false));
    }
    apiFetch<{ settlements: CustodyStatementData['settlements'] }>('/api/custody/settlements')
      .then((d) => setSettlementsList(d.settlements || []))
      .catch((err) => {
        setCustodyDetailsError(err instanceof Error ? err.message : 'تعذر تحميل سجل التسويات.');
      });
    if (sc === 'ORV-066') {
      apiFetch<{ dailyCloses: DailyCloseRow[] }>('/api/shifts/daily-closes')
        .then((d) => setDailyClosesList(d.dailyCloses || []))
        .catch((err) => {
          setCustodyDetailsError((prev) => prev || (err instanceof Error ? err.message : 'تعذر تحميل الإغلاقات اليومية.'));
        });
    }
  }, [sc, effectiveRepId]);

  useEffect(() => {
    void loadCustodyDetails();
  }, [loadCustodyDetails]);

  useEffect(() => {
    if (activeCustody) {
      setSettleCashActual(activeCustody.cash);
      setSettleGoodsActual(activeCustody.goods);
      setDailyActualCash(activeCustody.cash);
    }
  }, [activeCustody?.repId, activeCustody?.cash, activeCustody?.goods, setSettleCashActual, setSettleGoodsActual, setDailyActualCash]);

  const loadBankReconciliations = useCallback(async () => {
    if (sc !== 'ORV-076') return;
    setReconcileLoading(true);
    setReconcileError('');
    apiFetch<{ reconciliations: BankReconciliationRow[] }>('/api/accounting/bank-reconciliations')
      .then((d) => setBankReconciliations(d.reconciliations || []))
      .catch((err) => {
        setReconcileError(err instanceof Error ? err.message : 'تعذر تحميل سجل التسويات البنكية.');
      })
      .finally(() => setReconcileLoading(false));
  }, [sc]);

  useEffect(() => {
    void loadBankReconciliations();
  }, [loadBankReconciliations]);

  const custodyCfg = getCustodyHubConfig(ctx.can, ctx.settings, ctx.custodyList, ctx.user.repId);
  const isCustodyHub = sc === custodyCfg.hubEntryScreen && ctx.screenParam?.custodyHub === '1' && custodyCfg.hasHub;

  if (isCustodyHub) {
    const DirChevron = ctx.lang === 'ar' ? ChevronLeft : ChevronRight;
    const cashAccountsHub = accounts.filter((a) => ['1000', '1005', '1010'].includes(a.code));
    const totalCashBankHub = cashAccountsHub.reduce((s, a) => s + Number(a.balance || 0), 0);
    const totalCustodyCashHub = ctx.custodyList.reduce((s, c) => s + Number(c.cash || 0), 0);
    const expDocsHub = ctx.docs.filter((d) => d.kind === 'expense');
    const totalExpensesHub = expDocsHub.reduce((s, d) => s + Number(d.total || 0), 0);
    const pendingApprovalsHub = ctx.approvals.filter((a) => a.status === 'pending').length;

    const getHubMeta = (code: string) => {
      switch (code) {
        case 'ORV-058':
          return {
            title: 'العهدة',
            subtitle: `${ctx.custodyList.length} عهدة · ${formatMoney(totalCustodyCashHub, curr, ctx.lang)}`,
            icon: Briefcase,
            toneCls: 'bg-[var(--primary-soft)] border-[var(--pri)]/25 text-[var(--pri)]',
          };
        case 'ORV-067':
          return {
            title: 'المصروفات',
            subtitle: `${expDocsHub.length} مصروف · ${formatMoney(totalExpensesHub, curr, ctx.lang)}`,
            icon: Receipt,
            toneCls: 'bg-[var(--error-soft)] border-[var(--er)]/25 text-[var(--er)]',
          };
        case 'ORV-071':
          return {
            title: 'الصندوق والبنوك',
            subtitle: `${cashAccountsHub.length} حساب · ${formatMoney(totalCashBankHub, curr, ctx.lang)}`,
            icon: Landmark,
            toneCls: 'bg-[var(--income-soft)] border-[var(--ok)]/25 text-[var(--ok)]',
          };
        case 'ORV-066':
          return {
            title: 'الإغلاق اليومي',
            subtitle: 'مطابقة النقد الفعلي وتسوية العهدة',
            icon: Lock,
            toneCls: 'bg-[var(--warning-soft)] border-[var(--wa)]/30 text-[var(--wa)]',
          };
        case 'ORV-063':
          return {
            title: 'اعتمادات العهدة',
            subtitle: `${pendingApprovalsHub} طلب معلق`,
            icon: CheckCheck,
            toneCls: 'bg-[var(--warning-soft)] border-[var(--wa)]/30 text-[var(--wa)]',
          };
        case 'ORV-065':
          return {
            title: 'كشف حساب العهدة',
            subtitle: 'الحركة التفصيلية للنقدية والبضاعة',
            icon: FileText,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
          };
        case 'ORV-069':
          return {
            title: 'بنود المصروفات',
            subtitle: `${expItemsList.length} بند`,
            icon: FolderTree,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
          };
        case 'ORV-147':
          return {
            title: 'المتكررة والمجدولة',
            subtitle: 'جدولة المصروفات والفواتير تلقائياً',
            icon: Repeat,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
          };
        case 'ORV-075':
          return {
            title: 'كشف حركة الحساب',
            subtitle: 'وارد وصادر كل صندوق وبنك',
            icon: FileText,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
          };
        case 'ORV-076':
          return {
            title: 'التسوية البنكية',
            subtitle: 'مطابقة رصيد البنك الفعلي',
            icon: Scale,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
          };
        case 'ORV-106':
          return {
            title: 'خط السير والزيارات',
            subtitle: 'جدولة زيارات المناديب',
            icon: Route,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
          };
        default:
          return {
            title: getScreenDisplayName(code, ctx.lang) || code,
            subtitle: '',
            icon: Wallet,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
          };
      }
    };

    return (
      <div className="flex flex-col gap-3 pt-1" data-testid="custody-hub-view">
        {custodyCfg.visibleCodes.map((code) => {
          const meta = getHubMeta(code);
          const RowIcon = meta.icon;
          return (
            <button
              key={code}
              type="button"
              data-testid={`custody-hub-${code}`}
              onClick={() => ctx.go(code)}
              className={`${cardCls} w-full px-4 py-5 flex items-center justify-between gap-3.5 text-start cursor-pointer select-none active:scale-[0.99] active:border-[var(--pri)] hover:border-[var(--pri)]/45 transition-all`}
            >
              <div className="flex items-center gap-3.5 min-w-0 flex-1">
                <span className={`w-12 h-12 rounded-2xl border inline-flex items-center justify-center shrink-0 ${meta.toneCls}`}>
                  <RowIcon className="w-6 h-6" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[16.5px] font-extrabold text-[var(--tx)] leading-snug truncate">
                    {meta.title}
                  </div>
                  {meta.subtitle && (
                    <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                      {meta.subtitle}
                    </div>
                  )}
                </div>
              </div>
              <DirChevron className="w-5 h-5 text-[var(--mu)] shrink-0" />
            </button>
          );
        })}

      </div>
    );
  }

  // ==================== ORV-058..066 CUSTODY & APPROVALS ====================
  if (['ORV-058', 'ORV-059', 'ORV-060', 'ORV-061', 'ORV-063', 'ORV-064', 'ORV-065', 'ORV-066'].includes(sc)) {
    const pendingApprovals = ctx.approvals.filter((a) => a.status === 'pending').length;

    if (sc === 'ORV-063') {
      const q = approvalSearch.trim().toLowerCase();
      const filteredApprovals = ctx.approvals.filter((ap) => {
        if (approvalFilter === 'pending' && ap.status !== 'pending') return false;
        if (approvalFilter === 'approved' && ap.status !== 'approved') return false;
        if (approvalFilter === 'rejected' && ap.status !== 'rejected') return false;
        if (!q) return true;
        return (
          ap.summary.toLowerCase().includes(q) ||
          ap.requested_by_name.toLowerCase().includes(q) ||
          (ap.review_reason && ap.review_reason.toLowerCase().includes(q))
        );
      });

      return (
        <div className="space-y-3">
          <ScreenHeader
            code="ORV-063"
            lang={ctx.lang}
            actions={
              <button type="button" onClick={() => ctx.go('ORV-058')} className={btnSecondary}>
                أرصدة العهد
              </button>
            }
          />

          {/* Search & Status Filters */}
          <div className={`${cardCls} p-3 space-y-2.5`}>
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={approvalSearch}
                onChange={(e) => setApprovalSearch(e.target.value)}
                placeholder="بحث في طلبات الاعتماد بالموضوع أو مقدم الطلب..."
                className={`${inputCls} ps-9 ${approvalSearch ? 'pe-9' : ''}`}
              />
              {approvalSearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setApprovalSearch('')}
                  className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all', label: 'الكل' },
                { id: 'pending', label: `معلق (${pendingApprovals})` },
                { id: 'approved', label: 'معتمد' },
                { id: 'rejected', label: 'مرفوض' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setApprovalFilter(tab.id as typeof approvalFilter)}
                  className={`px-3 py-1.5 rounded-[var(--r-pill)] text-xs font-semibold transition-colors ${
                    approvalFilter === tab.id
                      ? 'bg-[var(--brand)] text-[var(--brand-fg)] shadow-sm'
                      : 'bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5">
            {filteredApprovals.map((ap) => (
              <div key={ap.id} className={`${cardCls} p-3.5 space-y-2.5 flex flex-col justify-between`}>
                <div className="min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-bold text-[13px] text-[var(--text)] leading-snug">{ap.summary}</div>
                    <Chip
                      tone={ap.status === 'approved' ? 'income' : ap.status === 'rejected' ? 'expense' : 'warning'}
                      label={ap.status === 'approved' ? 'معتمد' : ap.status === 'rejected' ? 'مرفوض' : 'معلق'}
                    />
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-1 flex flex-wrap items-center gap-1.5">
                    <span>مقدم الطلب: {ap.requested_by_name}</span>
                    {ap.review_reason && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>السبب: {ap.review_reason}</span>
                      </>
                    )}
                  </div>
                </div>
                {ap.status === 'pending' && ctx.can('ORV-063', 'approve') && (
                  <div className="space-y-2 pt-2 border-t border-[var(--border)]">
                    <input
                      value={rejectReasons[ap.id] || ''}
                      onChange={(e) => setRejectReasons((p) => ({ ...p, [ap.id]: e.target.value }))}
                      placeholder="سبب الرفض (إلزامي عند الرفض)..."
                      className={`${inputCls} min-h-[44px] py-1 text-xs`}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={approvingId === ap.id}
                        onClick={async () => {
                          setApprovingId(ap.id);
                          try {
                            await apiFetch(`/api/approvals/${ap.id}/decide`, { method: 'POST', body: JSON.stringify({ decision: 'approved' }) });
                            await ctx.refreshAll();
                            ctx.notify('تم اعتماد الطلب وترحيله بنجاح', 'ok');
                          } catch (err) {
                            ctx.notify(err instanceof Error ? err.message : 'تعذر اعتماد الطلب', 'err');
                          } finally {
                            setApprovingId(null);
                          }
                        }}
                        className={`${btnEmerald} w-full`}
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{approvingId === ap.id ? 'جاري الاعتماد...' : 'اعتماد'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={approvingId === ap.id}
                        onClick={async () => {
                          const r = (rejectReasons[ap.id] || '').trim();
                          if (!r) {
                            ctx.notify('سبب الرفض إلزامي لتوضيح سبب رفض الاعتماد', 'err');
                            return;
                          }
                          setApprovingId(ap.id);
                          try {
                            await apiFetch(`/api/approvals/${ap.id}/decide`, {
                              method: 'POST',
                              body: JSON.stringify({ decision: 'rejected', reason: r }),
                            });
                            await ctx.refreshAll();
                            ctx.notify('تم رفض الطلب', 'warn');
                          } catch (err) {
                            ctx.notify(err instanceof Error ? err.message : 'تعذر رفض الطلب', 'err');
                          } finally {
                            setApprovingId(null);
                          }
                        }}
                        className={`${btnDanger} w-full`}
                      >
                        <XCircle className="w-4 h-4" />
                        <span>{approvingId === ap.id ? 'جاري الرفض...' : 'رفض'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
            {filteredApprovals.length === 0 && (
              <div className={`${cardCls} p-6 text-center text-xs text-[var(--text-muted)]`}>
                {ctx.approvals.length === 0 ? 'لا توجد طلبات اعتماد مسجلة.' : 'لا توجد طلبات مطابقة لمعايير البحث والتصفية.'}
              </div>
            )}
          </div>
        </div>
      );
    }

    if (sc === 'ORV-059' || sc === 'ORV-061') {
      const isDeliver = sc === 'ORV-061';
      const kind = isDeliver ? 'custody_deliver' : 'custody_reinforce';
      const canAction = ctx.can(sc, 'add');
      const targetRepCustody = ctx.custodyList.find((c) => c.repId === selectedRep) || ctx.custodyList[0];
      const repCashBal = targetRepCustody?.cash || 0;
      const isOverCash = isDeliver && amount > repCashBal && repCashBal >= 0;

      return (
        <div className="space-y-3">
          <ScreenHeader
            code={sc}
            lang={ctx.lang}
            actions={
              <button type="button" onClick={() => ctx.go('ORV-058')} className={btnSecondary}>
                أرصدة العهد
              </button>
            }
          />
          <div className={`${cardCls} max-w-2xl p-4 space-y-3`}>
            {targetRepCustody && (
              <div className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">الرصيد النقدي الحالي للعهدة</div>
                  <div className="text-base font-bold font-mono-num text-[var(--brand)]">
                    {formatMoney(repCashBal, curr, ctx.lang)}
                  </div>
                </div>
                <div className="text-end">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">بضاعة في العهدة</div>
                  <div className="text-sm font-semibold font-mono-num text-[var(--text)]">
                    {formatMoney(targetRepCustody.goods, curr, ctx.lang)}
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المندوب (إلزامي)</label>
                <select
                  className={inputCls}
                  value={selectedRep}
                  disabled={Boolean(ctx.user.repId) && !ctx.user.isIndependent}
                  onChange={(e) => setSelectedRep(e.target.value)}
                >
                  <option value="">-- اختر المندوب --</option>
                  {ctx.custodyList.map((c) => (
                    <option key={c.repId} value={c.repId}>
                      {c.employee.name} (عهدة نقدية: {formatMoney(c.cash, curr, ctx.lang)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المبلغ (إلزامي)</label>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  className={`${inputCls} font-mono-num`}
                  value={amount || ''}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  placeholder="0.00"
                />
                {isOverCash && (
                  <div className="text-[11px] font-semibold text-[var(--warning)] mt-1 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>تنبيه: المبلغ المدخل أكبر من الرصيد النقدي المتوفر بالعهدة.</span>
                  </div>
                )}
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">البيان / المرجع</label>
              <input
                className={inputCls}
                value={expMemo}
                onChange={(e) => setExpMemo(e.target.value)}
                placeholder={isDeliver ? 'رقم الإيصال أو تفاصيل التسليم للإدارة...' : 'تفاصيل تعزيز العهدة...'}
              />
            </div>
            {canAction ? (
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  if (!selectedRep) {
                    ctx.notify('يرجى اختيار المندوب', 'warn');
                    return;
                  }
                  if (!amount || amount <= 0) {
                    ctx.notify('يرجى إدخال مبلغ صحيح أكبر من الصفر', 'warn');
                    return;
                  }
                  setSubmitting(true);
                  try {
                    const res = await ctx.postDoc({ kind, repId: selectedRep, amount, memo: expMemo });
                    setAmount(0);
                    setExpMemo('');
                    if (res.pendingApproval) {
                      ctx.notify('تم رفع طلب التسليم للاعتماد في مركز الاعتمادات', 'warn');
                      ctx.go('ORV-063');
                    } else {
                      ctx.notify(isDeliver ? 'تم تسليم المبلغ للإدارة بنجاح' : 'تم تعزيز العهدة بنجاح', 'ok');
                      ctx.go('ORV-058');
                      const saved = (res as { doc?: DocRow } | null)?.doc;
                      if (saved) openDocShare(saved, null);
                    }
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر الترحيل', 'err');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className={`${btnPrimary} w-full`}
              >
                {submitting ? 'جاري الترحيل...' : isDeliver ? 'اعتماد تسليم المبلغ للإدارة' : 'اعتماد تعزيز العهدة'}
              </button>
            ) : (
              <div className="text-xs text-[var(--warning)]">حسابك مخوّل بالمعاينة فقط لهذه الشاشة.</div>
            )}
          </div>
        </div>
      );
    }

    if (sc === 'ORV-060') {
      const canAdd = ctx.can('ORV-060', 'add');
      const targetRepCustody = ctx.custodyList.find((c) => c.repId === selectedRep) || ctx.custodyList[0];
      const repCashBal = targetRepCustody?.cash || 0;
      const isOverCustody = expSource === 'custody' && amount > repCashBal && repCashBal >= 0;

      return (
        <div className="space-y-3">
          <ScreenHeader
            code="ORV-060"
            lang={ctx.lang}
            actions={
              <button type="button" onClick={() => ctx.go('ORV-058')} className={btnSecondary}>
                أرصدة العهد
              </button>
            }
          />
          <div className={`${cardCls} max-w-2xl p-4 space-y-3`}>
            {targetRepCustody && (
              <div className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">رصيد العهدة النقدية الحالي</div>
                  <div className="text-base font-bold font-mono-num text-[var(--brand)]">
                    {formatMoney(repCashBal, curr, ctx.lang)}
                  </div>
                </div>
                <div className="text-end">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">المندوب المختار</div>
                  <div className="text-sm font-semibold text-[var(--text)]">
                    {targetRepCustody.employee.name}
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1.5">مصدر المصروف (اختيار إلزامي)</label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(['custody', 'personal', 'rep_paid'] as const).map((src) => (
                  <label
                    key={src}
                    className={`flex items-center gap-2 p-2.5 rounded-[var(--r-tile)] border cursor-pointer transition-colors ${
                      expSource === src
                        ? 'border-[var(--brand)] bg-[var(--brand-soft)]'
                        : 'border-[var(--border)] hover:bg-[var(--surface-2)] active:bg-[var(--surface-2)]'
                    }`}
                  >
                    <input type="radio" name="expSource" checked={expSource === src} onChange={() => setExpSource(src)} className="accent-[var(--brand)]" />
                    <span className="text-[12px] font-medium text-[var(--text)] leading-snug">{EXPENSE_SOURCE_LABELS[src].ar}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المندوب (إلزامي)</label>
                <select
                  className={inputCls}
                  value={selectedRep}
                  disabled={Boolean(ctx.user.repId) && !ctx.user.isIndependent}
                  onChange={(e) => setSelectedRep(e.target.value)}
                >
                  <option value="">-- اختر المندوب --</option>
                  {ctx.custodyList.map((c) => (
                    <option key={c.repId} value={c.repId}>{c.employee.name} (عهدة: {formatMoney(c.cash, curr, ctx.lang)})</option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-semibold text-[var(--text-muted)]">بند المصروف</label>
                  {ctx.can('ORV-069', 'add') && (
                    <button
                      type="button"
                      onClick={() => setShowCustomExpItem((v) => !v)}
                      className="text-[11px] font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                    >
                      {showCustomExpItem ? 'اختيار من القائمة' : '+ بند مخصص'}
                    </button>
                  )}
                </div>
                {showCustomExpItem && ctx.can('ORV-069', 'add') ? (
                  <input
                    className={inputCls}
                    value={newExpItem}
                    onChange={(e) => setNewExpItem(e.target.value)}
                    placeholder="أدخل اسم بند المصروف الجديد..."
                  />
                ) : (
                  <select className={inputCls} value={expItem} onChange={(e) => setExpItem(e.target.value)}>
                    {expItemsList.map((x) => (
                      <option key={x} value={x}>{x}</option>
                    ))}
                  </select>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المبلغ (إلزامي)</label>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  className={`${inputCls} font-mono-num`}
                  value={amount || ''}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  placeholder="0.00"
                />
                {isOverCustody && (
                  <div className="text-[11px] font-semibold text-[var(--warning)] mt-1 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>تنبيه: مبلغ المصروف يتجاوز رصيد العهدة النقدية الحالي للمندوب.</span>
                  </div>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">تاريخ المصروف</label>
                <input
                  type="date"
                  className={`${inputCls} font-mono-num`}
                  value={expDate}
                  onChange={(e) => setExpDate(e.target.value)}
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">ملاحظات / البيان</label>
              <input className={inputCls} value={expMemo} onChange={(e) => setExpMemo(e.target.value)} placeholder="تفاصيل المصروف أو المرجع..." />
            </div>
            {canAdd && (
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  if (!selectedRep) {
                    ctx.notify('يرجى اختيار المندوب', 'warn');
                    return;
                  }
                  if (!amount || amount <= 0) {
                    ctx.notify('يرجى إدخال مبلغ صحيح أكبر من الصفر', 'warn');
                    return;
                  }
                  const customClean = newExpItem.trim();
                  const resolvedItem = (showCustomExpItem && customClean ? customClean : expItem) || 'مصروف عام';
                  setSubmitting(true);
                  try {
                    const res = await ctx.postDoc({
                      kind: 'expense',
                      repId: selectedRep,
                      source: expSource,
                      expenseItem: resolvedItem,
                      amount,
                      date: expDate || getLocalToday(),
                      memo: expMemo,
                    });
                    if ((res as { error?: string } | null)?.error) {
                      ctx.notify(String((res as { error?: string }).error), 'warn');
                      return;
                    }
                    if (showCustomExpItem && customClean && ctx.can('ORV-069', 'add') && !expItemsList.includes(customClean)) {
                      const nextExpItems = [...expItemsList, customClean];
                      setExpItemsList(nextExpItems);
                      void apiFetch('/api/kv/expItems', { method: 'POST', body: JSON.stringify({ value: nextExpItems }) }).catch(() => undefined);
                    }
                    setAmount(0);
                    setExpMemo('');
                    setNewExpItem('');
                    setShowCustomExpItem(false);
                    ctx.go('ORV-058');
                    const saved = (res as { doc?: DocRow } | null)?.doc;
                    if (saved) openDocShare(saved, null);
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر تسجيل المصروف', 'err');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className={`${btnPrimary} w-full`}
              >
                {submitting ? 'جاري ترحيل المصروف...' : 'حفظ وترحيل المصروف'}
              </button>
            )}
          </div>
        </div>
      );
    }

    if (sc === 'ORV-064' || sc === 'ORV-065' || sc === 'ORV-066') {
      const allCashDocs = repStatement?.cashDocs || ctx.docs.filter((d) => !effectiveRepId || d.rep_id === effectiveRepId);
      const goodsMoves = repStatement?.goodsMoves || [];
      const expectedCash = activeCustody?.cash || 0;
      const expectedGoods = activeCustody?.goods || 0;
      const cashVariance = Math.round((settleCashActual - expectedCash) * 100) / 100;
      const goodsVariance = Math.round((settleGoodsActual - expectedGoods) * 100) / 100;
      const hasCustodyVariance = Math.abs(cashVariance) > 0.001 || Math.abs(goodsVariance) > 0.001;
      const pendingSettlement = settlementsList.find((s) => s.rep_id === effectiveRepId && s.status === 'pending_approval');

      // Group goods in custody by item
      const custodyGoodsMap = new Map<string, { itemName: string; sku: string; qty: number; value: number }>();
      for (const gm of goodsMoves) {
        const cur = custodyGoodsMap.get(gm.item_id) || {
          itemName: gm.item_name || gm.item_id,
          sku: gm.sku || gm.barcode || '—',
          qty: 0,
          value: 0,
        };
        cur.qty = Math.round((cur.qty + Number(gm.qty || 0)) * 100) / 100;
        cur.value = Math.round((cur.value + Number(gm.value || 0)) * 100) / 100;
        custodyGoodsMap.set(gm.item_id, cur);
      }
      const custodyGoodsStock = Array.from(custodyGoodsMap.values()).filter((g) => Math.abs(g.qty) > 0.001);

      // Filtered settlements for ORV-064 & ORV-066
      const qSettle = settlementSearch.trim().toLowerCase();
      const filteredSettlements = settlementsList.filter((st) => {
        if (settlementFilter === 'settled' && st.status !== 'settled') return false;
        if (settlementFilter === 'pending_approval' && st.status !== 'pending_approval') return false;
        if (!qSettle) return true;
        return (
          (st.rep_name && st.rep_name.toLowerCase().includes(qSettle)) ||
          (st.variance_reason && st.variance_reason.toLowerCase().includes(qSettle)) ||
          st.period_start.includes(qSettle) ||
          st.period_end.includes(qSettle)
        );
      });

      // Filtered daily closes for ORV-066
      const qDaily = dailyCloseSearch.trim().toLowerCase();
      const filteredDailyCloses = dailyClosesList.filter((dc) => {
        if (dailyCloseFilter === 'match' && dc.cash_variance !== 0) return false;
        if (dailyCloseFilter === 'variance' && dc.cash_variance === 0) return false;
        if (!qDaily) return true;
        return (
          dc.date.includes(qDaily) ||
          (dc.notes && dc.notes.toLowerCase().includes(qDaily))
        );
      });

      // Filtered cash movements for ORV-065
      const qDocs = cashDocsSearch.trim().toLowerCase();
      const filteredCashDocs = allCashDocs.filter((d) => {
        if (cashDocsKindFilter === 'custody_reinforce' && d.kind !== 'custody_reinforce') return false;
        if (cashDocsKindFilter === 'expense' && d.kind !== 'expense') return false;
        if (cashDocsKindFilter === 'custody_deliver' && d.kind !== 'custody_deliver') return false;
        if (cashDocsKindFilter === 'collections' && !['sale', 'receipt', 'pos'].includes(d.kind)) return false;
        if (!qDocs) return true;
        const kindLbl = labelKind(d.kind, ctx.lang).toLowerCase();
        const srcLbl = d.source ? (EXPENSE_SOURCE_LABELS[d.source]?.ar || d.source).toLowerCase() : '';
        return (
          d.code.toLowerCase().includes(qDocs) ||
          (d.memo && d.memo.toLowerCase().includes(qDocs)) ||
          kindLbl.includes(qDocs) ||
          srcLbl.includes(qDocs)
        );
      });

      const stmtReinforce = repStatement?.summary?.reinforcements ?? allCashDocs.filter((d) => d.kind === 'custody_reinforce').reduce((s, d) => s + (d.total || 0), 0);
      const stmtExpenses = repStatement?.summary?.expenses ?? allCashDocs.filter((d) => d.kind === 'expense').reduce((s, d) => s + (d.total || 0), 0);
      const stmtDeliveries = repStatement?.summary?.deliveries ?? allCashDocs.filter((d) => d.kind === 'custody_deliver').reduce((s, d) => s + (d.total || 0), 0);
      const stmtCollected = repStatement?.summary?.collectedTotal ?? allCashDocs.filter((d) => ['sale', 'receipt', 'pos'].includes(d.kind)).reduce((s, d) => s + (d.total || 0), 0);

      return (
        <div className="space-y-3">
          <ScreenHeader
            code={sc}
            lang={ctx.lang}
            actions={
              <div className="flex flex-wrap items-center gap-1.5 no-print">
                <button type="button" onClick={() => ctx.go('ORV-058')} className={btnSecondary}>
                  أرصدة العهد
                </button>
                {ctx.custodyList.length > 1 && !(Boolean(ctx.user.repId) && !ctx.user.isIndependent) && (
                  <select value={effectiveRepId} onChange={(e) => setSelectedRep(e.target.value)} className={`${inputCls} w-auto`}>
                    {ctx.custodyList.map((c) => (
                      <option key={c.repId} value={c.repId}>{c.employee.name}</option>
                    ))}
                  </select>
                )}
                {ctx.can(sc, 'export') && (
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsCSV(
                        `orvex-custody-${effectiveRepId || 'statement'}.csv`,
                        ['الرمز', 'التاريخ', 'النوع', 'المصدر', 'الإجمالي', 'المدفوع', 'المتبقي', 'البيان'],
                        filteredCashDocs.map((d) => [d.code, d.date, labelKind(d.kind, ctx.lang), d.source || '', d.total, d.paid, d.remaining, d.memo || '']),
                      )
                    }
                    className={btnSecondary}
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>تصدير CSV</span>
                  </button>
                )}
                <PrintButton />
              </div>
            }
          />

          {(repStmtError || custodyDetailsError) && (
            <div className={`${cardCls} p-3 flex items-center justify-between gap-2 border border-[var(--expense)]/40 no-print`}>
              <span className="text-[12.5px] font-semibold text-[var(--expense)]">{repStmtError || custodyDetailsError}</span>
              <button type="button" onClick={() => void loadCustodyDetails()} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          )}

          {/* Quick Rep Overview Card */}
          {activeCustody && (
            <div className={`${cardCls} p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-[var(--surface)]`}>
              <div>
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">الرصيد النقدي الحالي</div>
                <div className="text-base font-bold font-mono-num text-[var(--brand)] mt-0.5">
                  {formatMoney(expectedCash, curr, ctx.lang)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">قيمة البضاعة في العهدة</div>
                <div className="text-base font-bold font-mono-num text-[var(--text)] mt-0.5">
                  {formatMoney(expectedGoods, curr, ctx.lang)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">أصناف البضاعة</div>
                <div className="text-base font-bold font-mono-num text-[var(--income)] mt-0.5">
                  {custodyGoodsStock.length} أصناف
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">إجمالي الحركات</div>
                <div className="text-base font-bold font-mono-num text-[var(--text-muted)] mt-0.5">
                  {allCashDocs.length} حركة
                </div>
              </div>
            </div>
          )}

          {(sc === 'ORV-064' || sc === 'ORV-066') && (
            <div className="space-y-3">
              {pendingSettlement && (
                <div className={`${cardCls} p-3 space-y-2 border-[var(--warning)]/60 bg-[var(--warning-soft)]`}>
                  <div className="flex items-start gap-2 text-xs">
                    <AlertTriangle className="w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="font-bold text-[var(--text)] leading-snug">
                        يوجد محضر تسوية معلق للاعتماد (<span dir="ltr" className="inline-block">{formatDateAr(pendingSettlement.period_start, ctx.lang)} — {formatDateAr(pendingSettlement.period_end, ctx.lang)}</span>)
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                        فارق نقدي: <span className="font-mono-num font-bold text-[var(--warning)]">{formatMoney(pendingSettlement.cash_variance, curr, ctx.lang)}</span>
                        {' · '}فارق بضاعة: <span className="font-mono-num font-bold text-[var(--warning)]">{formatMoney(pendingSettlement.goods_variance_val, curr, ctx.lang)}</span>
                        {' · '}الإغلاق التام محظور حتى اعتماد الإدارة.
                      </div>
                    </div>
                  </div>
                  {ctx.can('ORV-063', 'view') && (
                    <button type="button" onClick={() => ctx.go('ORV-063')} className={`${btnSecondary} w-full`}>
                      فتح شاشة الاعتمادات
                    </button>
                  )}
                </div>
              )}

              {sc === 'ORV-064' && (
                <div className={`${cardCls} p-3.5 space-y-3`}>
                  <div className="border-b border-[var(--border)] pb-2.5">
                    <h2 className="font-bold text-[14px] text-[var(--text)]">تسوية عهدة المندوب وإقفال الفترة</h2>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                      مقارنة النقدية الفعلية ({formatMoney(expectedCash, curr, ctx.lang)}) وبضاعة العهدة ({formatMoney(expectedGoods, curr, ctx.lang)})؛ أي فارق يفتح اعتماداً معلقاً.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">من تاريخ</label>
                      <input type="date" className={`${inputCls} font-mono-num`} value={settlePeriodStart} onChange={(e) => setSettlePeriodStart(e.target.value)} />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">إلى تاريخ</label>
                      <input type="date" className={`${inputCls} font-mono-num`} value={settlePeriodEnd} onChange={(e) => setSettlePeriodEnd(e.target.value)} />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">النقدية الفعلية المستلمة</label>
                      <input type="number" step="any" className={`${inputCls} font-mono-num`} value={settleCashActual} onChange={(e) => setSettleCashActual(Number(e.target.value))} />
                      <div className={`text-[10.5px] font-mono-num mt-1 ${Math.abs(cashVariance) < 0.01 ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>
                        فارق النقد: {formatMoney(cashVariance, curr, ctx.lang)}
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">قيمة البضاعة الفعلية</label>
                      <input type="number" step="any" className={`${inputCls} font-mono-num`} value={settleGoodsActual} onChange={(e) => setSettleGoodsActual(Number(e.target.value))} />
                      <div className={`text-[10.5px] font-mono-num mt-1 ${Math.abs(goodsVariance) < 0.01 ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>
                        فارق البضاعة: {formatMoney(goodsVariance, curr, ctx.lang)}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                      توضيح التسوية / سبب العجز أو الزيادة {hasCustodyVariance ? '(إلزامي لوجود فارق)' : '(اختياري)'}
                    </label>
                    <input
                      className={inputCls}
                      value={settleNotes}
                      onChange={(e) => setSettleNotes(e.target.value)}
                      placeholder={hasCustodyVariance ? 'اذكر سبب العجز أو الزيادة...' : 'مطابقة كاملة أو ملاحظات الفترة'}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                    <span className="text-xs font-medium text-[var(--text)]">ترحيل النقدية تلقائياً للصندوق عند المطابقة التامة</span>
                    <ToggleSwitch
                      ariaLabel="ترحيل النقدية تلقائياً للصندوق"
                      checked={deliverToCashier}
                      disabled={hasCustodyVariance}
                      onChange={setDeliverToCashier}
                    />
                  </div>

                  {(ctx.can('ORV-064', 'approve') || ctx.can('ORV-064', 'add') || ctx.can('ORV-064', 'edit') || ctx.can('ORV-066', 'approve') || ctx.can('ORV-058', 'edit') || ctx.can('ORV-058', 'approve')) && (
                    <button
                      type="button"
                      disabled={submitting || !effectiveRepId}
                      onClick={async () => {
                        if (!effectiveRepId) {
                          ctx.notify('يرجى تحديد المندوب لتسوية العهدة', 'warn');
                          return;
                        }
                        if (settlePeriodStart > settlePeriodEnd) {
                          ctx.notify('تاريخ بداية الفترة يجب أن يكون قبل أو يساوي تاريخ النهاية', 'warn');
                          return;
                        }
                        if (hasCustodyVariance && !settleNotes.trim()) {
                          ctx.notify('توضيح سبب العجز أو الزيادة إلزامي عند وجود فارق بالعهدة', 'err');
                          return;
                        }
                        setSubmitting(true);
                        try {
                          const res = await apiFetch<{
                            ok: boolean;
                            pendingApproval: boolean;
                            message: string;
                          }>('/api/custody/settle', {
                            method: 'POST',
                            body: JSON.stringify({
                              repId: effectiveRepId,
                              periodStart: settlePeriodStart,
                              periodEnd: settlePeriodEnd,
                              cashActual: settleCashActual,
                              goodsActualVal: settleGoodsActual,
                              notes: settleNotes,
                              deliverCashToCashier: deliverToCashier,
                            }),
                          });
                          setSettleNotes('');
                          await ctx.refreshAll();
                          await loadCustodyDetails();
                          ctx.notify(res.message || 'تم تسجيل تسوية العهدة بنجاح', res.pendingApproval ? 'warn' : 'ok');
                        } catch (err) {
                          ctx.notify(err instanceof Error ? err.message : 'تعذر تنفيذ تسوية العهدة', 'err');
                        } finally {
                          setSubmitting(false);
                        }
                      }}
                      className={`${hasCustodyVariance ? btnDanger : btnPrimary} w-full`}
                    >
                      {submitting ? 'جاري المعالجة...' : hasCustodyVariance ? 'رفع تسوية معلقة للاعتماد' : 'اعتماد تسوية العهدة'}
                    </button>
                  )}
                </div>
              )}

              {sc === 'ORV-066' && (
                <div className={`${cardCls} p-4 space-y-2.5`}>
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
                    <span className="text-xs font-semibold text-[var(--text-muted)]">جرد الإغلاق اليومي للصندوق</span>
                    <span className="text-base font-bold font-mono-num text-[var(--brand)]">{formatMoney(expectedCash, curr, ctx.lang)}</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الجرد النقدي الفعلي</label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        className={`${inputCls} font-mono-num`}
                        value={dailyActualCash}
                        onChange={(e) => setDailyActualCash(Number(e.target.value))}
                      />
                      <div className={`text-[10.5px] font-mono-num mt-1 ${Math.abs(dailyActualCash - expectedCash) < 0.01 ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>
                        الفارق النقدي: {formatMoney(dailyActualCash - expectedCash, curr, ctx.lang)}
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">ملاحظات الإغلاق</label>
                      <input className={inputCls} value={dailyCloseNotes} onChange={(e) => setDailyCloseNotes(e.target.value)} placeholder="ملاحظات جرد اليوم..." />
                    </div>
                  </div>
                  {ctx.can('ORV-066', 'approve') && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={async () => {
                        if (dailyActualCash < 0) {
                          ctx.notify('لا يمكن إدخال جرد نقدي سالب', 'warn');
                          return;
                        }
                        if (pendingSettlement) {
                          ctx.notify('يوجد تسوية عهدة معلقة بانتظار الاعتماد — يجب البت فيها أولاً', 'warn');
                          return;
                        }
                        setSubmitting(true);
                        try {
                          await apiFetch('/api/shifts/daily-close', {
                            method: 'POST',
                            body: JSON.stringify({
                              repId: effectiveRepId || undefined,
                              date: getLocalToday(),
                              cashActual: dailyActualCash,
                              notes: dailyCloseNotes,
                            }),
                          });
                          setDailyCloseNotes('');
                          await loadCustodyDetails();
                          await ctx.refreshAll();
                          ctx.notify('تم حفظ واعتماد محضر الإغلاق اليومي بنجاح', 'ok');
                        } catch (err) {
                          ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ الإغلاق اليومي', 'err');
                        } finally {
                          setSubmitting(false);
                        }
                      }}
                      className={`${btnEmerald} w-full`}
                    >
                      {submitting ? 'جاري الحفظ...' : 'حفظ واعتماد الإغلاق اليومي'}
                    </button>
                  )}
                </div>
              )}

              {/* Settlements History Section */}
              <div className={`${listGroupCls} p-3.5 space-y-3`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
                  <h3 className="font-extrabold text-[15px] text-[var(--text)]">
                    سجل تسويات العهد ({filteredSettlements.length})
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { id: 'all', label: 'الكل' },
                      { id: 'settled', label: 'معتمدة' },
                      { id: 'pending_approval', label: 'معلق' },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSettlementFilter(tab.id as typeof settlementFilter)}
                        className={`px-2.5 py-1 rounded-[var(--r-pill)] text-xs font-semibold transition-colors ${
                          settlementFilter === tab.id
                            ? 'bg-[var(--brand)] text-[var(--brand-fg)]'
                            : 'bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    value={settlementSearch}
                    onChange={(e) => setSettlementSearch(e.target.value)}
                    placeholder="بحث في التسويات بالمندوب أو الملاحظات..."
                    className={`${inputCls} ps-9 ${settlementSearch ? 'pe-9' : ''} text-xs`}
                  />
                  {settlementSearch && (
                    <button
                      type="button"
                      aria-label="مسح البحث"
                      onClick={() => setSettlementSearch('')}
                      className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="divide-y divide-[var(--border)]">
                  {filteredSettlements.map((st) => (
                    <div key={st.id} className="py-2.5 flex items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="text-[14.5px] font-bold text-[var(--text)] truncate">{st.rep_name || st.rep_id}</div>
                        <div className="text-[12px] font-medium font-mono-num text-[var(--text-muted)] mt-0.5" dir="ltr">
                          {formatDateAr(st.period_start, ctx.lang)} — {formatDateAr(st.period_end, ctx.lang)}
                        </div>
                        {st.variance_reason && <div className="text-[11.5px] text-[var(--text-muted)] truncate mt-0.5">{st.variance_reason}</div>}
                      </div>
                      <div className="text-end shrink-0 space-y-0.5 font-mono-num">
                        <div className={`text-[13px] font-bold ${st.cash_variance !== 0 ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>
                          نقد: {formatMoney(st.cash_variance, curr, ctx.lang)} · بضاعة: {formatMoney(st.goods_variance_val, curr, ctx.lang)}
                        </div>
                        <div className={`text-[12px] font-bold ${st.status === 'settled' ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>
                          {st.status === 'settled' ? 'معتمدة' : 'معلق للاعتماد'}
                        </div>
                      </div>
                    </div>
                  ))}
                  {filteredSettlements.length === 0 && (
                    <div className="py-4 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                      {settlementsList.length === 0 ? 'لا توجد تسويات مسجلة بعد.' : 'لا توجد تسويات مطابقة لمعايير البحث والتصفية.'}
                    </div>
                  )}
                </div>
              </div>

              {/* Daily Closes History Section for ORV-066 */}
              {sc === 'ORV-066' && (
                <div className={`${listGroupCls} p-3.5 space-y-3`}>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
                    <h3 className="font-extrabold text-[15px] text-[var(--text)]">
                      سجل الإغلاقات اليومية ({filteredDailyCloses.length})
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[
                        { id: 'all', label: 'الكل' },
                        { id: 'match', label: 'مطابق' },
                        { id: 'variance', label: 'بفارق' },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setDailyCloseFilter(tab.id as typeof dailyCloseFilter)}
                          className={`px-2.5 py-1 rounded-[var(--r-pill)] text-xs font-semibold transition-colors ${
                            dailyCloseFilter === tab.id
                              ? 'bg-[var(--brand)] text-[var(--brand-fg)]'
                              : 'bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="relative">
                    <Search className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      value={dailyCloseSearch}
                      onChange={(e) => setDailyCloseSearch(e.target.value)}
                      placeholder="بحث في الإغلاقات بالتاريخ أو الملاحظات..."
                      className={`${inputCls} ps-9 ${dailyCloseSearch ? 'pe-9' : ''} text-xs`}
                    />
                    {dailyCloseSearch && (
                      <button
                        type="button"
                        aria-label="مسح البحث"
                        onClick={() => setDailyCloseSearch('')}
                        className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="divide-y divide-[var(--border)]">
                    {filteredDailyCloses.map((dc) => (
                      <div key={dc.id} className="py-2.5 flex items-center justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="font-mono-num text-[14.5px] font-bold text-[var(--text)]" dir="ltr">{formatDateAr(dc.date, ctx.lang)}</div>
                          <div className="text-[12.5px] font-medium text-[var(--text-muted)] font-mono-num mt-0.5 truncate">
                            المتوقع: {formatMoney(dc.cash_expected, curr, ctx.lang)} · الفعلي: {formatMoney(dc.cash_actual, curr, ctx.lang)}
                          </div>
                          {dc.notes && <div className="text-[11.5px] text-[var(--text-muted)] truncate mt-0.5">{dc.notes}</div>}
                        </div>
                        <div className="text-end shrink-0 space-y-0.5">
                          <div className={`font-mono-num text-[14.5px] font-extrabold ${dc.cash_variance !== 0 ? 'text-[var(--warning)]' : 'text-[var(--income)]'}`}>
                            {formatMoney(dc.cash_variance, curr, ctx.lang)}
                          </div>
                          <div className={`text-[12px] font-bold ${dc.status === 'closed' ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>
                            {dc.status === 'closed' ? 'مغلق' : 'فارق'}
                          </div>
                        </div>
                      </div>
                    ))}
                    {filteredDailyCloses.length === 0 && (
                      <div className="py-4 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                        {dailyClosesList.length === 0 ? 'لا توجد إغلاقات يومية مسجلة بعد.' : 'لا توجد إغلاقات مطابقة لمعايير البحث والتصفية.'}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Goods In Representative Custody */}
          {custodyGoodsStock.length > 0 && (
            <div className={`${listGroupCls} p-3.5 space-y-2.5`}>
              <h3 className="font-extrabold text-[15px] flex items-center gap-2 text-[var(--text)]">
                <Package className="w-4 h-4 text-[var(--brand)]" />
                <span>أرصدة البضاعة الحالية في عهدة المندوب ({custodyGoodsStock.length})</span>
              </h3>
              <div className="divide-y divide-[var(--border)]">
                {custodyGoodsStock.map((g, idx) => (
                  <div key={idx} className="py-2.5 flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="text-[14.5px] font-bold text-[var(--text)] truncate">{g.itemName}</div>
                      <div className="font-mono-num text-[12.5px] font-medium text-[var(--text-muted)]">{g.sku}</div>
                    </div>
                    <div className="text-end shrink-0 font-mono-num">
                      <div className="text-[14.5px] font-extrabold text-[var(--income)]">الكمية: {formatNum(g.qty)}</div>
                      <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">{formatMoney(g.value, curr, ctx.lang)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Detailed Movements for ORV-065 Statement */}
          <div className={`${listGroupCls} p-3.5 space-y-3`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
              <h3 className="font-extrabold text-[15px] text-[var(--text)]">
                كشف حركات العهدة ({filteredCashDocs.length})
              </h3>
              <div className="flex flex-wrap items-center gap-1">
                {[
                  { id: 'all', label: 'الكل' },
                  { id: 'custody_reinforce', label: 'تعزيزات' },
                  { id: 'expense', label: 'مصروفات' },
                  { id: 'custody_deliver', label: 'تسليمات' },
                  { id: 'collections', label: 'تحصيلات' },
                ].map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setCashDocsKindFilter(pill.id as typeof cashDocsKindFilter)}
                    className={`px-2.5 py-1 rounded-[var(--r-pill)] text-xs font-semibold transition-colors ${
                      cashDocsKindFilter === pill.id
                        ? 'bg-[var(--brand)] text-[var(--brand-fg)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Financial breakdown summary for ORV-065 */}
            {sc === 'ORV-065' && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="p-2 rounded-[var(--r-tile)] bg-[var(--surface-2)]">
                  <div className="text-[10.5px] font-semibold text-[var(--text-muted)]">إجمالي التعزيزات</div>
                  <div className="text-xs font-bold font-mono-num text-[var(--income)] mt-0.5">{formatMoney(stmtReinforce, curr, ctx.lang)}</div>
                </div>
                <div className="p-2 rounded-[var(--r-tile)] bg-[var(--surface-2)]">
                  <div className="text-[10.5px] font-semibold text-[var(--text-muted)]">إجمالي التحصيلات</div>
                  <div className="text-xs font-bold font-mono-num text-[var(--brand)] mt-0.5">{formatMoney(stmtCollected, curr, ctx.lang)}</div>
                </div>
                <div className="p-2 rounded-[var(--r-tile)] bg-[var(--surface-2)]">
                  <div className="text-[10.5px] font-semibold text-[var(--text-muted)]">إجمالي المصروفات</div>
                  <div className="text-xs font-bold font-mono-num text-[var(--expense)] mt-0.5">{formatMoney(stmtExpenses, curr, ctx.lang)}</div>
                </div>
                <div className="p-2 rounded-[var(--r-tile)] bg-[var(--surface-2)]">
                  <div className="text-[10.5px] font-semibold text-[var(--text-muted)]">المسّلم للإدارة</div>
                  <div className="text-xs font-bold font-mono-num text-[var(--text)] mt-0.5">{formatMoney(stmtDeliveries, curr, ctx.lang)}</div>
                </div>
              </div>
            )}

            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={cashDocsSearch}
                onChange={(e) => setCashDocsSearch(e.target.value)}
                placeholder="بحث في الحركات بالرمز أو البيان أو المصدر..."
                className={`${inputCls} ps-9 ${cashDocsSearch ? 'pe-9' : ''} text-xs`}
              />
              {cashDocsSearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setCashDocsSearch('')}
                  className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {repStmtLoading && (
              <div className="py-2 text-center text-xs font-medium text-[var(--text-muted)]">جاري تحميل كشف حركات العهدة...</div>
            )}

            <div className="divide-y divide-[var(--border)]">
              {filteredCashDocs.map((d) => (
                <div key={d.id} className="py-2.5 flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="font-mono-num font-bold text-[14.5px] text-[var(--brand)] truncate">{d.code} · {labelKind(d.kind, ctx.lang)}</div>
                    <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 truncate">
                      <span dir="ltr" className="inline-block">{formatDateAr(d.date, ctx.lang)}</span>
                      {d.source || d.memo ? ` · ${d.source ? EXPENSE_SOURCE_LABELS[d.source]?.ar || d.source : d.memo}` : ''}
                    </div>
                  </div>
                  <div className="text-end font-mono-num font-extrabold text-[15px] text-[var(--text)] shrink-0">
                    {formatMoney(d.total, curr, ctx.lang)}
                  </div>
                </div>
              ))}
              {filteredCashDocs.length === 0 && (
                <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">
                  {allCashDocs.length === 0 ? 'لا توجد حركات مسجلة لهذا المندوب.' : 'لا توجد حركات مطابقة لمعايير البحث والتصفية.'}
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    // ORV-058 Custody Type List View (Fixed Header + Summary + Search/Filter + Scrollable List + Fixed Bottom CTA)
    const goodsCustodyItems = (() => {
      const m = new Map<string, { name: string; qty: number; value: number }>();
      for (const gm of repStatement?.goodsMoves || []) {
        const cur = m.get(gm.item_id) || { name: gm.item_name || gm.item_id, qty: 0, value: 0 };
        cur.qty = Math.round((cur.qty + Number(gm.qty || 0)) * 100) / 100;
        cur.value = Math.round((cur.value + Number(gm.value || 0)) * 100) / 100;
        m.set(gm.item_id, cur);
      }
      return Array.from(m.values()).filter((x) => Math.abs(x.qty) > 0.001);
    })();

    const custodyQ = custodySearch.trim().toLowerCase();
    const filteredGoodsItems = goodsCustodyItems.filter((g) => {
      if (custodyKindFilter === 'cash') return false;
      if (!custodyQ) return true;
      return g.name.toLowerCase().includes(custodyQ);
    });
    const filteredCustodyOps = (repStatement?.cashDocs || []).filter((d) => {
      if (custodyKindFilter === 'goods') return false;
      if (!custodyQ) return true;
      return `${d.code} ${labelKind(d.kind, ctx.lang)} ${d.memo || ''}`.toLowerCase().includes(custodyQ);
    });

    const activeCustodyFilters = [
      custodyKindFilter !== 'all',
      Boolean(ctx.custodyList.length > 1 && effectiveRepId && effectiveRepId !== defaultRepId),
    ].filter(Boolean).length;

    return (
      <div className="flex-1 min-h-0 flex flex-col gap-2.5" data-testid="custody-list-view">
        {/* Top Fixed Header: Title, Single-Line Summary, Quick Actions, Search + Filter */}
        <div className="shrink-0 space-y-2.5">
          <div className="flex items-start justify-between gap-2 px-0.5">
            <div className="min-w-0 flex-1">
              <h1 className="text-[18px] font-extrabold text-[var(--tx)] leading-tight truncate">
                العهدة
              </h1>
              <p className="text-[13px] font-semibold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                {activeCustody
                  ? `${activeCustody.employee.name} · النقد ${formatMoney(activeCustody.cash, curr, ctx.lang)}`
                  : `${ctx.custodyList.length} عهدة`}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {ctx.can('ORV-059', 'add') && (
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-059')}
                  className={`${btnEmerald} min-h-[38px] px-3 text-[12.5px] shrink-0`}
                >
                  <Plus className="w-4 h-4" />
                  <span>تعزيز</span>
                </button>
              )}
              <button
                type="button"
                aria-label="المزيد"
                onClick={() => setCustodyMoreOpen(true)}
                className={`${btnSecondary} min-h-[38px] px-2.5 text-[12.5px] shrink-0`}
              >
                <MoreHorizontal className="w-4 h-4 text-[var(--text-muted)]" />
                <span>المزيد</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                value={custodySearch}
                onChange={(e) => setCustodySearch(e.target.value)}
                placeholder="بحث في عمليات العهدة والأصناف..."
                className={`${inputCls} min-h-[42px] py-2 ps-9 pe-9 text-[13.5px] bg-[var(--card)]`}
              />
              {custodySearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setCustodySearch('')}
                  className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              data-testid="custody-filter-btn"
              onClick={() => setCustodyFilterOpen(true)}
              className={`min-h-[42px] px-3 rounded-[var(--r-control)] border text-[13px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                activeCustodyFilters > 0
                  ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                  : 'bg-[var(--card)] border-[var(--bd)] text-[var(--tx)] hover:border-[var(--pri)]/45'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>تصفية</span>
              {activeCustodyFilters > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--pri)] text-[var(--onpri)] text-[11px] font-extrabold inline-flex items-center justify-center tabular-nums">
                  {activeCustodyFilters}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Independent Scrollable List */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5 space-y-2.5">
          {activeCustody ? (
            <>
              <div className="grid grid-cols-3 gap-1.5 text-center">
                <div className="p-2 rounded-[var(--r-tile)] bg-[var(--card)] border border-[var(--border)]">
                  <div className="text-[11.5px] font-semibold text-[var(--text-muted)]">الوارد</div>
                  <div className="font-mono-num font-extrabold text-[13px] text-[var(--income)] mt-0.5 truncate">
                    {formatMoney(activeCustody.reinforcements + activeCustody.collectedTotal, curr, ctx.lang)}
                  </div>
                </div>
                <div className="p-2 rounded-[var(--r-tile)] bg-[var(--card)] border border-[var(--border)]">
                  <div className="text-[11.5px] font-semibold text-[var(--text-muted)]">المنصرف</div>
                  <div className="font-mono-num font-extrabold text-[13px] text-[var(--expense)] mt-0.5 truncate">
                    {formatMoney(activeCustody.expenses + activeCustody.deliveries, curr, ctx.lang)}
                  </div>
                </div>
                <div className="p-2 rounded-[var(--r-tile)] bg-[var(--primary-soft)] border border-[var(--brand)]/30">
                  <div className="text-[11.5px] font-bold text-[var(--brand)]">بضاعة العهدة</div>
                  <div className="font-mono-num font-extrabold text-[13px] text-[var(--brand)] mt-0.5 truncate">
                    {formatMoney(activeCustody.goods, curr, ctx.lang)}
                  </div>
                </div>
              </div>

              {(ctx.can('ORV-060', 'add') || ctx.can('ORV-061', 'add') || ctx.can('ORV-062', 'add')) && (
                <div className="flex flex-wrap gap-1.5 no-print">
                  {ctx.can('ORV-060', 'add') && (
                    <button type="button" onClick={() => ctx.go('ORV-060')} className={`${btnSecondary} flex-1 min-h-[40px] px-2 text-[12.5px]`}>
                      مصروف عهدة
                    </button>
                  )}
                  {ctx.can('ORV-061', 'add') && (
                    <button type="button" onClick={() => ctx.go('ORV-061')} className={`${btnSecondary} flex-1 min-h-[40px] px-2 text-[12.5px]`}>
                      تسليم نقدية
                    </button>
                  )}
                  {ctx.can('ORV-062', 'add') && (
                    <button type="button" onClick={() => ctx.go('ORV-062')} className={`${btnSecondary} flex-1 min-h-[40px] px-2 text-[12.5px]`}>
                      تحميل بضاعة
                    </button>
                  )}
                </div>
              )}

              {filteredGoodsItems.length > 0 && (
                <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
                  <div className="px-3.5 py-2 bg-[var(--surface-2)]/60 text-[12px] font-extrabold text-[var(--mu)]">
                    أصناف بضاعة العهدة ({filteredGoodsItems.length})
                  </div>
                  {filteredGoodsItems.map((g, i) => (
                    <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-[13px]">
                      <div className="font-bold text-[var(--text)] truncate">{g.name}</div>
                      <div className="flex items-center gap-3 shrink-0 font-mono-num">
                        <span className="font-extrabold text-[var(--income)]">{formatNum(g.qty)}</span>
                        <span className="text-[var(--text-muted)] font-semibold">{formatMoney(g.value, curr, ctx.lang)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {custodyKindFilter !== 'goods' && (
                <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
                  <div className="px-3.5 py-2 bg-[var(--surface-2)]/60 flex items-center justify-between gap-2">
                    <span className="text-[12px] font-extrabold text-[var(--mu)]">
                      عمليات العهدة ({filteredCustodyOps.length})
                    </span>
                    {ctx.can('ORV-065', 'view') && (
                      <button type="button" onClick={() => ctx.go('ORV-065')} className="text-[12px] font-bold text-[var(--brand)] cursor-pointer">
                        الكشف الكامل
                      </button>
                    )}
                  </div>
                  {repStmtError && (
                    <div className="px-3.5 py-3 text-center space-y-2 bg-[var(--error-soft)]/50">
                      <div className="text-[12.5px] font-bold text-[var(--expense)]">{repStmtError}</div>
                      <button type="button" onClick={() => void loadCustodyDetails()} className={`${btnSecondary} min-h-[36px] px-3 text-[12px]`}>
                        إعادة المحاولة
                      </button>
                    </div>
                  )}
                  {!repStmtError && repStmtLoading && filteredCustodyOps.length === 0 && (
                    <div className="p-5 text-center text-[13px] font-medium text-[var(--text-muted)]">
                      جاري تحميل عمليات العهدة...
                    </div>
                  )}
                  {filteredCustodyOps.map((d) => {
                    const isVoid = d.status === 'void';
                    return (
                      <div key={d.id} className={`px-3.5 py-2.5 flex items-center justify-between gap-2 ${isVoid ? 'opacity-65' : ''}`}>
                        <div className="min-w-0 flex-1">
                          <div className="text-[13.5px] font-bold text-[var(--tx)] truncate">
                            <span className="font-mono-num text-[var(--brand)] me-1.5">{d.code}</span>
                            <span>{labelKind(d.kind, ctx.lang)}</span>
                            {isVoid && <span className="ms-1.5 text-[11.5px] font-bold text-[var(--expense)]">· ملغى</span>}
                          </div>
                          <div className="text-[12px] font-medium text-[var(--mu)] truncate mt-0.5">
                            <span dir="ltr" className="font-mono-num">{formatDateAr(d.date, ctx.lang)}</span>
                            {d.memo ? ` · ${d.memo}` : ''}
                          </div>
                        </div>
                        <div className={`font-mono-num font-extrabold text-[14px] shrink-0 ${isVoid ? 'text-[var(--text-muted)] line-through' : 'text-[var(--text)]'}`}>
                          {formatMoney(d.total, curr, ctx.lang)}
                        </div>
                      </div>
                    );
                  })}
                  {!repStmtError && !repStmtLoading && filteredCustodyOps.length === 0 && (
                    <div className="p-5 text-center text-[13px] font-medium text-[var(--text-muted)]">
                      لا توجد عمليات مطابقة.
                    </div>
                  )}
                </div>
              )}

              {filteredGoodsItems.length === 0 && custodyKindFilter === 'goods' && (
                <EmptyState text="لا توجد بضاعة محملة مطابقة." />
              )}
            </>
          ) : (
            <EmptyState text="لا توجد سجلات مناديب حالياً." />
          )}
        </div>

        {/* Fixed Primary CTA Above Bottom Bar */}
        {(ctx.can('ORV-066', 'view') || ctx.can('ORV-059', 'add')) && (
          <div className="shrink-0 pt-1">
            <button
              type="button"
              data-testid="custody-primary-cta-btn"
              onClick={() => ctx.go(ctx.can('ORV-066', 'view') ? 'ORV-066' : 'ORV-059')}
              className={`${btnPrimary} w-full min-h-[48px] text-[14.5px] font-extrabold shadow-[var(--shadow-md)]`}
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{ctx.can('ORV-066', 'view') ? 'تسوية العهدة والإغلاق' : 'تعزيز عهدة جديدة'}</span>
            </button>
          </div>
        )}

        {/* Custody Filter & Full Equation BottomSheet */}
        <BottomSheet
          open={custodyFilterOpen}
          onClose={() => setCustodyFilterOpen(false)}
          title="تصفية وتفاصيل العهدة"
          wide
          footer={
            <div className="w-full flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setCustodyKindFilter('all');
                  if (defaultRepId) setSelectedRep(defaultRepId);
                }}
                className={btnSecondary}
              >
                إعادة تعيين
              </button>
              <button
                type="button"
                onClick={() => setCustodyFilterOpen(false)}
                className={`${btnPrimary} flex-1`}
              >
                تطبيق
              </button>
            </div>
          }
        >
          <div className="space-y-3.5">
            {ctx.custodyList.length > 1 && !(Boolean(ctx.user.repId) && !ctx.user.isIndependent) && (
              <div>
                <label className="block text-[12px] font-bold text-[var(--mu)] mb-1.5">المندوب</label>
                <select value={effectiveRepId} onChange={(e) => setSelectedRep(e.target.value)} className={inputCls}>
                  {ctx.custodyList.map((c) => (
                    <option key={c.repId} value={c.repId}>{c.employee.name}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <div className="text-[12px] font-bold text-[var(--mu)] mb-1.5">عرض المحتوى</div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { k: 'all', l: 'الكل' },
                  { k: 'cash', l: 'العمليات النقدية' },
                  { k: 'goods', l: 'بضاعة العهدة' },
                ].map((opt) => (
                  <button
                    key={opt.k}
                    type="button"
                    onClick={() => setCustodyKindFilter(opt.k as typeof custodyKindFilter)}
                    className={`min-h-[38px] px-2 rounded-xl text-[12px] font-bold cursor-pointer transition-colors whitespace-nowrap truncate ${
                      custodyKindFilter === opt.k
                        ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold shadow-[var(--shadow-sm)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--bd)]/60'
                    }`}
                  >
                    {opt.l}
                  </button>
                ))}
              </div>
            </div>

            {activeCustody && (
              <div className="space-y-2.5 pt-1">
                <div className="text-[12px] font-bold text-[var(--mu)]">الأرصدة والمعادلة التفصيلية</div>
                <div className="grid grid-cols-2 gap-2">
                  <EyeMetricCard label="العهدة النقدية (1005)" value={formatMoney(activeCustody.cash, curr, ctx.lang)} sub="معزولة عن الصندوق" tone="indigo" masked={!!masked.c} onToggleMask={() => toggleMask('c')} />
                  <EyeMetricCard label="عهدة البضاعة (1260)" value={formatMoney(activeCustody.goods, curr, ctx.lang)} sub="بالتكلفة" tone="emerald" masked={!!masked.g} onToggleMask={() => toggleMask('g')} />
                  <EyeMetricCard label="ذمم فواتير المندوب" value={formatMoney(activeCustody.ar, curr, ctx.lang)} sub="الآجل المتبقي" tone="amber" masked={!!masked.a} onToggleMask={() => toggleMask('a')} />
                  <EyeMetricCard label="مستحق للمندوب (2150)" value={formatMoney(activeCustody.owedToRep, curr, ctx.lang)} sub="مدفوع من جيبه" tone="rose" masked={!!masked.o} onToggleMask={() => toggleMask('o')} />
                </div>
                <div className="grid grid-cols-2 gap-2 text-[12.5px]">
                  <div className="p-2 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)]">
                    <div className="text-[var(--mu)]">(+) تعزيزات العهدة</div>
                    <div className="font-mono-num font-bold mt-0.5">{formatMoney(activeCustody.reinforcements, curr, ctx.lang)}</div>
                  </div>
                  <div className="p-2 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)]">
                    <div className="text-[var(--mu)]">(+) المقبوضات والتحصيل</div>
                    <div className="font-mono-num font-bold text-[var(--income)] mt-0.5">{formatMoney(activeCustody.collectedTotal, curr, ctx.lang)}</div>
                  </div>
                  <div className="p-2 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)]">
                    <div className="text-[var(--mu)]">(-) مصروفات العهدة</div>
                    <div className="font-mono-num font-bold text-[var(--expense)] mt-0.5">{formatMoney(activeCustody.expenses, curr, ctx.lang)}</div>
                  </div>
                  <div className="p-2 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)]">
                    <div className="text-[var(--mu)]">(-) المسلم للإدارة</div>
                    <div className="font-mono-num font-bold mt-0.5">{formatMoney(activeCustody.deliveries, curr, ctx.lang)}</div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </BottomSheet>

        <BottomSheet
          open={custodyMoreOpen}
          title="عمليات العهدة"
          subtitle={activeCustody ? activeCustody.employee.name : ''}
          onClose={() => setCustodyMoreOpen(false)}
        >
          <div className="space-y-2">
            {ctx.can('ORV-059', 'add') && (
              <button
                type="button"
                onClick={() => {
                  setCustodyMoreOpen(false);
                  ctx.go('ORV-059');
                }}
                className={`${btnPrimary} w-full justify-start min-h-[48px]`}
              >
                <span>تعزيز عهدة جديدة</span>
              </button>
            )}
            {ctx.can('ORV-060', 'add') && (
              <button
                type="button"
                onClick={() => {
                  setCustodyMoreOpen(false);
                  ctx.go('ORV-060');
                }}
                className={`${btnSecondary} w-full justify-start min-h-[48px]`}
              >
                <span>تسجيل مصروف عهدة</span>
              </button>
            )}
            {ctx.can('ORV-061', 'add') && (
              <button
                type="button"
                onClick={() => {
                  setCustodyMoreOpen(false);
                  ctx.go('ORV-061');
                }}
                className={`${btnSecondary} w-full justify-start min-h-[48px]`}
              >
                <span>تسليم نقدية للإدارة</span>
              </button>
            )}
            {ctx.can('ORV-063', 'view') && (
              <button
                type="button"
                onClick={() => {
                  setCustodyMoreOpen(false);
                  ctx.go('ORV-063');
                }}
                className={`${btnSecondary} w-full justify-between min-h-[48px]`}
              >
                <span>مركز اعتمادات العهدة</span>
                {pendingApprovals > 0 && <Chip tone="warning" label={`${pendingApprovals} معلق`} />}
              </button>
            )}
            {ctx.can('ORV-065', 'view') && (
              <button
                type="button"
                onClick={() => {
                  setCustodyMoreOpen(false);
                  ctx.go('ORV-065');
                }}
                className={`${btnSecondary} w-full justify-start min-h-[48px]`}
              >
                <span>كشف حساب العهدة</span>
              </button>
            )}
            <div className="w-full" onClick={() => setCustodyMoreOpen(false)}>
              <PrintButton />
            </div>
          </div>
        </BottomSheet>
      </div>
    );
  }

  // ==================== ORV-067..070 EXPENSES ====================
  if (['ORV-067', 'ORV-068', 'ORV-069', 'ORV-070'].includes(sc)) {
    const sourceDocs = expDocsPage ? expDocsPage.docs : (expError ? [] : ctx.docs.filter((d) => d.kind === 'expense'));
    const expDocs = sourceDocs.filter((d) => {
      if (d.kind !== 'expense') return false;
      if (expSourceFilter !== 'all' && d.source !== expSourceFilter) return false;
      if (expCatFilter !== 'all' && (d.expense_item || 'مصروف عام') !== expCatFilter) return false;
      if (expStatusFilter !== 'all' && d.status !== expStatusFilter) return false;
      if (expFromDate && d.date < expFromDate) return false;
      if (expToDate && d.date > expToDate) return false;
      const q = expFilter.trim().toLowerCase();
      if (!q) return true;
      return `${d.code} ${d.expense_item || ''} ${d.memo || ''}`.toLowerCase().includes(q);
    });

    if (sc === 'ORV-068') {
      const canAddExpense = ctx.can('ORV-068', 'add') || ctx.can('ORV-068', 'post');
      const canEditExpDate = ctx.can('ORV-068', 'edit');
      const effectiveExpRep = ctx.custodyList.find((c) => c.repId === (ctx.user.repId || selectedRep)) || ctx.custodyList[0];
      const expRepBalance = effectiveExpRep?.cash ?? 0;
      const isCustodyOrRepSource = expSource === 'custody' || expSource === 'rep_paid';
      const overExpCustody = expSource === 'custody' && Boolean(effectiveExpRep) && Number(amount || 0) > expRepBalance;

      return (
        <div className="space-y-3">
          <ScreenHeader
            code="ORV-068"
            lang={ctx.lang}
            actions={
              <button type="button" onClick={() => ctx.goBack()} className={btnSecondary}>
                <ChevronRight className="w-4 h-4 rtl:rotate-0 rotate-180" />
                <span>رجوع</span>
              </button>
            }
          />
          <div className={`${cardCls} p-4 space-y-3`}>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">مصدر المصروف (إلزامي)</label>
              <select className={inputCls} value={expSource} onChange={(e) => setExpSource(e.target.value as typeof expSource)}>
                <option value="custody">{EXPENSE_SOURCE_LABELS.custody.ar}</option>
                <option value="cashbox">{EXPENSE_SOURCE_LABELS.cashbox.ar}</option>
                <option value="bank">{EXPENSE_SOURCE_LABELS.bank.ar}</option>
                <option value="personal">{EXPENSE_SOURCE_LABELS.personal.ar}</option>
                <option value="rep_paid">{EXPENSE_SOURCE_LABELS.rep_paid.ar}</option>
              </select>
            </div>

            {isCustodyOrRepSource && ctx.custodyList.length > 0 && (
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] space-y-2">
                {!ctx.user.repId && (
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المندوب / صاحب العهدة</label>
                    <select className={inputCls} value={effectiveExpRep?.repId || ''} onChange={(e) => setSelectedRep(e.target.value)}>
                      {ctx.custodyList.map((c) => (
                        <option key={c.repId} value={c.repId}>
                          {c.employee.name} ({formatMoney(c.cash, curr, ctx.lang)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {expSource === 'custody' && effectiveExpRep && (
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[var(--text-muted)] font-semibold">رصيد عهدة {effectiveExpRep.employee.name}</span>
                    <span className={`font-mono-num font-extrabold ${overExpCustody ? 'text-[var(--expense)]' : 'text-[var(--brand)]'}`}>
                      {formatMoney(expRepBalance, curr, ctx.lang)}
                    </span>
                  </div>
                )}
                {overExpCustody && (
                  <div className="text-[11.5px] font-bold text-[var(--warning)] flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>مبلغ المصروف يتجاوز رصيد العهدة النقدي الحالي.</span>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-[var(--text-muted)]">البند</label>
                  {ctx.can('ORV-069', 'add') && (
                    <button
                      type="button"
                      onClick={() => setShowCustomExpItem((v) => !v)}
                      className="text-[11.5px] font-bold text-[var(--brand)] cursor-pointer"
                    >
                      {showCustomExpItem ? 'اختيار من القائمة' : '+ بند مخصص'}
                    </button>
                  )}
                </div>
                {showCustomExpItem ? (
                  <input
                    className={inputCls}
                    value={expItem}
                    onChange={(e) => setExpItem(e.target.value)}
                    placeholder="اكتب اسم بند المصروف..."
                  />
                ) : (
                  <select className={inputCls} value={expItem} onChange={(e) => setExpItem(e.target.value)}>
                    {expItemsList.map((x) => (
                      <option key={x} value={x}>{x}</option>
                    ))}
                  </select>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">المبلغ</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  className={`${inputCls} font-mono-num`}
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">التاريخ</label>
                <input
                  type="date"
                  disabled={!canEditExpDate}
                  className={`${inputCls} font-mono-num disabled:opacity-70`}
                  value={expDate}
                  onChange={(e) => setExpDate(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الوصف / البيان</label>
                <input className={inputCls} value={expMemo} onChange={(e) => setExpMemo(e.target.value)} placeholder="تفاصيل إضافية..." />
              </div>
            </div>

            {canAddExpense && (
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={async () => {
                    const cleanItem = expItem.trim();
                    if (!cleanItem) {
                      ctx.notify('يرجى تحديد بند المصروف.', 'warn');
                      return;
                    }
                    if (!Number.isFinite(amount) || amount <= 0) {
                      ctx.notify('مبلغ المصروف يجب أن يكون أكبر من صفر.', 'warn');
                      return;
                    }
                    setSubmitting(true);
                    try {
                      if (showCustomExpItem && !expItemsList.includes(cleanItem) && ctx.can('ORV-069', 'add')) {
                        const nextItems = [...expItemsList, cleanItem];
                        await apiFetch('/api/kv/expItems', { method: 'POST', body: JSON.stringify({ value: nextItems }) }).catch(() => undefined);
                        setExpItemsList(nextItems);
                      }
                      const res = await ctx.postDoc({
                        kind: 'expense',
                        date: canEditExpDate ? expDate : getLocalToday(),
                        repId: isCustodyOrRepSource ? effectiveExpRep?.repId || selectedRep || null : null,
                        source: expSource,
                        expenseItem: cleanItem,
                        amount,
                        memo: expMemo.trim(),
                      });
                      if ((res as { error?: string } | null)?.error) {
                        ctx.notify(String((res as { error: string }).error), 'err');
                        return;
                      }
                      setAmount(0);
                      setExpMemo('');
                      setShowCustomExpItem(false);
                      ctx.go('ORV-067');
                      const saved = (res as { doc?: DocRow } | null)?.doc;
                      if (saved) openDocShare(saved, null);
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'فشل حفظ المصروف', 'err');
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className={`${btnPrimary} w-full disabled:opacity-50`}
                >
                  {submitting ? 'جاري الحفظ...' : 'حفظ المصروف'}
                </button>
                {ctx.can('ORV-147', 'add') && (
                  <button
                    type="button"
                    onClick={() =>
                      ctx.go('ORV-147', {
                        prefillKind: 'expense',
                        prefillTitle: expItem || 'مصروف متكرر',
                        prefillExpenseItem: expItem,
                        prefillAmount: amount > 0 ? String(amount) : '',
                        prefillMemo: expMemo || `مصروف متكرر: ${expItem}`,
                      })
                    }
                    className={`${btnSecondary} w-full`}
                  >
                    <Repeat className="w-4 h-4 text-[var(--brand)]" />
                    <span>جدولة كمصروف متكرر</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      );
    }

    if (sc === 'ORV-069') {
      const canAddExpItem = ctx.can('ORV-069', 'add');
      const canEditExpItem = ctx.can('ORV-069', 'edit');
      const canDeleteExpItem = ctx.can('ORV-069', 'delete') || ctx.can('ORV-069', 'edit');
      const qExpItem = expItemSearch.trim().toLowerCase();
      const filteredExpItems = expItemsList.filter((it) => !qExpItem || it.toLowerCase().includes(qExpItem));

      const persistExpItems = async (nextList: string[], okMsg: string) => {
        setExpItemBusy(true);
        try {
          await apiFetch('/api/kv/expItems', { method: 'POST', body: JSON.stringify({ value: nextList }) });
          setExpItemsList(nextList);
          ctx.notify(okMsg, 'ok');
          return true;
        } catch (err) {
          ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ بنود المصروفات', 'err');
          return false;
        } finally {
          setExpItemBusy(false);
        }
      };

      return (
        <div className="space-y-3">
          <ScreenHeader
            code="ORV-069"
            lang={ctx.lang}
            actions={
              <div className="flex items-center gap-1.5">
                <Chip label={`${expItemsList.length} بند`} tone="brand" />
                <button type="button" onClick={() => ctx.goBack()} className={btnSecondary}>
                  <ChevronRight className="w-4 h-4 rtl:rotate-0 rotate-180" />
                  <span>رجوع</span>
                </button>
              </div>
            }
          />
          <div className={`${cardCls} p-4 space-y-3`}>
            {expItemsError && (
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--expense)]/40 flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-semibold text-[var(--expense)]">{expItemsError}</span>
                <button type="button" onClick={() => setExpItemsRetryTick((t) => t + 1)} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>إعادة</span>
                </button>
              </div>
            )}
            {canAddExpItem && (
              <div className="flex gap-2">
                <input
                  className={inputCls}
                  value={newExpItem}
                  onChange={(e) => setNewExpItem(e.target.value)}
                  placeholder="بند مصروف جديد..."
                />
                <button
                  type="button"
                  disabled={expItemBusy}
                  onClick={async () => {
                    const clean = newExpItem.trim();
                    if (!clean) {
                      ctx.notify('يرجى إدخال اسم بند المصروف.', 'warn');
                      return;
                    }
                    if (expItemsList.some((x) => x.trim() === clean)) {
                      ctx.notify('هذا البند موجود مسبقاً.', 'warn');
                      return;
                    }
                    const ok = await persistExpItems([...expItemsList, clean], 'تم حفظ بند المصروف');
                    if (ok) setNewExpItem('');
                  }}
                  className={`${btnPrimary} shrink-0 disabled:opacity-50`}
                >
                  {expItemBusy ? '...' : 'إضافة'}
                </button>
              </div>
            )}

            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                value={expItemSearch}
                onChange={(e) => setExpItemSearch(e.target.value)}
                placeholder="بحث في بنود المصروفات..."
                className={`${inputCls} ps-9 ${expItemSearch ? 'pe-9' : ''}`}
              />
              {expItemSearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setExpItemSearch('')}
                  className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {filteredExpItems.length === 0 ? (
              <EmptyState text={expItemsList.length === 0 ? 'لا توجد بنود مصروفات مضافة بعد.' : 'لا توجد بنود مطابقة للبحث.'} />
            ) : (
              <ul className="divide-y divide-[var(--border)] text-[13.5px]">
                {filteredExpItems.map((it) => {
                  const isEditingThis = editingExpItem?.orig === it;
                  return (
                    <li key={it} className="py-2.5 flex items-center justify-between gap-2">
                      {isEditingThis ? (
                        <div className="flex-1 flex items-center gap-2">
                          <input
                            className={`${inputCls} min-h-[38px] py-1.5`}
                            value={editingExpItem.next}
                            onChange={(e) => setEditingExpItem({ orig: it, next: e.target.value })}
                          />
                          <button
                            type="button"
                            disabled={expItemBusy}
                            aria-label="حفظ التعديل"
                            onClick={async () => {
                              const nextClean = editingExpItem.next.trim();
                              if (!nextClean) {
                                ctx.notify('اسم البند مطلوب.', 'warn');
                                return;
                              }
                              if (nextClean !== it && expItemsList.some((x) => x.trim() === nextClean)) {
                                ctx.notify('يوجد بند آخر بنفس الاسم.', 'warn');
                                return;
                              }
                              const nextList = expItemsList.map((x) => (x === it ? nextClean : x));
                              const ok = await persistExpItems(nextList, 'تم تعديل بند المصروف');
                              if (ok) {
                                if (expItem === it) setExpItem(nextClean);
                                setEditingExpItem(null);
                              }
                            }}
                            className="w-9 h-9 rounded-[var(--r-tile)] bg-[var(--income-soft)] text-[var(--income)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            aria-label="إلغاء التعديل"
                            onClick={() => setEditingExpItem(null)}
                            className="w-9 h-9 rounded-[var(--r-tile)] bg-[var(--surface-2)] text-[var(--text-muted)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <span className="font-bold text-[var(--text)] truncate">{it}</span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {canEditExpItem && (
                              <button
                                type="button"
                                aria-label={`تعديل ${it}`}
                                onClick={() => setEditingExpItem({ orig: it, next: it })}
                                className="w-9 h-9 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] text-[var(--brand)] inline-flex items-center justify-center cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDeleteExpItem && (
                              <button
                                type="button"
                                aria-label={`حذف ${it}`}
                                onClick={() => setPendingDeleteExpItem(it)}
                                className="w-9 h-9 rounded-[var(--r-tile)] bg-[var(--expense-soft)] border border-[var(--expense)]/20 text-[var(--expense)] inline-flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <ConfirmSheet
            open={Boolean(pendingDeleteExpItem)}
            title="حذف بند المصروف"
            message={`هل أنت متأكد من حذف بند "${pendingDeleteExpItem || ''}" من قائمة البنود؟ لن تتأثر المصروفات المسجلة مسبقاً.`}
            confirmLabel="حذف البند"
            busy={expItemBusy}
            onCancel={() => setPendingDeleteExpItem(null)}
            onConfirm={async () => {
              if (!pendingDeleteExpItem) return;
              const nextList = expItemsList.filter((x) => x !== pendingDeleteExpItem);
              const ok = await persistExpItems(nextList, 'تم حذف بند المصروف');
              if (ok) {
                if (expItem === pendingDeleteExpItem && nextList[0]) setExpItem(nextList[0]);
                setPendingDeleteExpItem(null);
              }
            }}
          />
        </div>
      );
    }

    const fallbackTotalExpenses = expDocs.filter((d) => d.status === 'posted').reduce((s, d) => s + d.total, 0);
    const totalExpenses = expServerSummary ? expServerSummary.totals.expensesTotal : fallbackTotalExpenses;
    const totalExpensesCount = expServerSummary ? expServerSummary.counts.expensesCount : expDocs.filter((d) => d.status === 'posted').length;
    const hasExpDateConflict = Boolean(expFromDate && expToDate && expFromDate > expToDate);
    const activeExpFilterCount = [
      expSourceFilter !== 'all',
      expCatFilter !== 'all',
      expStatusFilter !== 'all',
      Boolean(expFromDate || expToDate),
    ].filter(Boolean).length;
    const expCatMap = new Map<string, { label: string; count: number; total: number }>();
    const expSourceTotals = expServerSummary
      ? {
          custody: expServerSummary.totals.expensesBySource.custody,
          personal: expServerSummary.totals.expensesBySource.personal,
          rep_paid: expServerSummary.totals.expensesBySource.rep_paid,
          cashbox: expServerSummary.totals.expensesBySource.cashbox || 0,
        }
      : { custody: 0, personal: 0, rep_paid: 0, cashbox: 0 };
    if (sc === 'ORV-070' && !expServerSummary) {
      for (const d of expDocs) {
        if (d.status !== 'posted') continue;
        const cat = d.expense_item || 'مصروف عام';
        const cur = expCatMap.get(cat) || { label: cat, count: 0, total: 0 };
        cur.count += 1;
        cur.total = Math.round((cur.total + Number(d.total || 0)) * 100) / 100;
        expCatMap.set(cat, cur);
        if (d.source === 'custody' || d.source === 'personal' || d.source === 'rep_paid') {
          expSourceTotals[d.source] = Math.round((expSourceTotals[d.source] + Number(d.total || 0)) * 100) / 100;
        } else {
          expSourceTotals.cashbox = Math.round((expSourceTotals.cashbox + Number(d.total || 0)) * 100) / 100;
        }
      }
    }
    const expCatBreakdown = expServerSummary
      ? expServerSummary.expensesByItem
      : Array.from(expCatMap.values()).sort((a, b) => b.total - a.total);
    const expTotalPages = expDocsPage?.pagination?.totalPages ?? 1;
    const expTotalMatched = expDocsPage?.pagination?.total ?? expDocs.length;
    return (
      <div className="flex-1 min-h-0 flex flex-col gap-2.5" data-testid={sc === 'ORV-070' ? 'expenses-report-view' : 'expenses-list-view'}>
        {/* Top Fixed Header: Title, Summary Line, Search + Filter */}
        <div className="shrink-0 space-y-2.5">
          <div className="flex items-start justify-between gap-2 px-0.5">
            <div className="min-w-0 flex-1">
              <h1 className="text-[18px] font-extrabold text-[var(--tx)] leading-tight truncate">
                {sc === 'ORV-070' ? 'تقرير المصروفات' : 'المصروفات'}
              </h1>
              <p className="text-[13px] font-semibold text-[var(--mu)] tabular-nums amt mt-0.5 truncate" data-testid="expenses-summary-line">
                {totalExpensesCount} مصروف · {formatMoney(totalExpenses, curr, ctx.lang)}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
              {sc === 'ORV-070' && (
                <button
                  type="button"
                  onClick={() =>
                    exportRowsCSV(
                      'orvex-expenses-report.csv',
                      ['الرمز', 'التاريخ', 'البند', 'المصدر', 'الحالة', 'المبلغ', 'البيان'],
                      expDocs.map((d) => [
                        d.code,
                        d.date,
                        d.expense_item || 'مصروف عام',
                        d.source ? EXPENSE_SOURCE_LABELS[d.source]?.ar || d.source : '',
                        d.status === 'void' ? 'ملغى' : 'مرحّل',
                        d.total,
                        d.memo || '',
                      ]),
                    )
                  }
                  className={`${btnSecondary} min-h-[38px] px-3 text-[12.5px] shrink-0`}
                >
                  <FileSpreadsheet className="w-4 h-4 text-[var(--pri)]" />
                  <span>CSV</span>
                </button>
              )}
              {sc === 'ORV-067' && ctx.can('ORV-070', 'view') && (
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-070')}
                  className={`${btnSecondary} min-h-[38px] px-3 text-[12.5px] shrink-0`}
                >
                  <BarChart3 className="w-4 h-4 text-[var(--pri)]" />
                  <span>التقرير</span>
                </button>
              )}
              {ctx.can('ORV-069', 'view') && (
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-069')}
                  className={`${btnSecondary} min-h-[38px] px-3 text-[12.5px] shrink-0`}
                >
                  <FolderTree className="w-4 h-4 text-[var(--pri)]" />
                  <span>البنود</span>
                </button>
              )}
              {ctx.can('ORV-147', 'view') && (
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-147')}
                  className={`${btnSecondary} min-h-[38px] px-3 text-[12.5px] shrink-0`}
                >
                  <Repeat className="w-4 h-4 text-[var(--wa)]" />
                  <span>المتكررة</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                value={expFilter}
                onChange={(e) => setExpFilter(e.target.value)}
                placeholder="بحث برمز المصروف أو البند..."
                className={`${inputCls} min-h-[42px] py-2 ps-9 pe-9 text-[13.5px] bg-[var(--card)]`}
              />
              {expFilter && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setExpFilter('')}
                  className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              data-testid="expenses-filter-btn"
              onClick={() => setExpFilterOpen(true)}
              className={`min-h-[42px] px-3 rounded-[var(--r-control)] border text-[13px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                activeExpFilterCount > 0
                  ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                  : 'bg-[var(--card)] border-[var(--bd)] text-[var(--tx)] hover:border-[var(--pri)]/45'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>تصفية</span>
              {activeExpFilterCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--pri)] text-[var(--onpri)] text-[11px] font-extrabold inline-flex items-center justify-center tabular-nums">
                  {activeExpFilterCount}
                </span>
              )}
            </button>
          </div>

          {hasExpDateConflict && (
            <div className="px-3 py-2 rounded-[var(--r-tile)] bg-[var(--warning-soft)] border border-[var(--warning)]/30 text-[12px] font-bold text-[var(--warning)] flex items-center justify-between gap-2">
              <span>تاريخ البداية أكبر من تاريخ النهاية — يرجى تعديل النطاق الزمني.</span>
              <button
                type="button"
                onClick={() => {
                  setExpFromDate('');
                  setExpToDate('');
                }}
                className="underline cursor-pointer shrink-0"
              >
                مسح التاريخ
              </button>
            </div>
          )}
        </div>

        {/* Independent Scrollable List */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5 space-y-2.5">
          {expError && (
            <div className={`${cardCls} p-3 border-[var(--expense)]/40 bg-[var(--expense-soft)] flex items-center justify-between gap-2`}>
              <span className="text-[12.5px] font-bold text-[var(--expense)]">{expError}</span>
              <button
                type="button"
                onClick={() => setExpRefreshTick((t) => t + 1)}
                className={`${btnSecondary} min-h-[34px] px-2.5 text-[12px] shrink-0`}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          )}

          {sc === 'ORV-070' && (
            <div className={`${cardCls} p-3 space-y-2.5`} data-testid="expenses-report-breakdown">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)] truncate">من العهدة</div>
                  <div className="text-[12.5px] font-extrabold font-mono-num text-[var(--text)] mt-0.5">{formatMoney(expSourceTotals.custody, curr, ctx.lang)}</div>
                </div>
                <div className="p-2 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)] truncate">شخصي / صندوق</div>
                  <div className="text-[12.5px] font-extrabold font-mono-num text-[var(--text)] mt-0.5">
                    {formatMoney(expSourceTotals.personal + expSourceTotals.cashbox, curr, ctx.lang)}
                  </div>
                </div>
                <div className="p-2 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)] truncate">دفع مندوب</div>
                  <div className="text-[12.5px] font-extrabold font-mono-num text-[var(--text)] mt-0.5">{formatMoney(expSourceTotals.rep_paid, curr, ctx.lang)}</div>
                </div>
              </div>
              {expCatBreakdown.length > 0 && (
                <div className="pt-1 border-t border-[var(--border)] space-y-1.5">
                  <div className="text-[12px] font-bold text-[var(--text-muted)]">توزيع المصروفات حسب البند</div>
                  {expCatBreakdown.map((cat) => (
                    <div key={cat.label} className="flex items-center justify-between gap-2 text-[12.5px]">
                      <span className="font-semibold text-[var(--text)] truncate">{cat.label} ({cat.count})</span>
                      <span className="font-mono-num font-bold text-[var(--expense)] shrink-0">{formatMoney(cat.total, curr, ctx.lang)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {expLoading && expDocs.length === 0 ? (
            <div className={`${cardCls} p-6 text-center text-[13px] font-semibold text-[var(--text-muted)]`}>جاري تحميل المصروفات...</div>
          ) : expDocs.length === 0 ? (
            <EmptyState text="لا توجد مصروفات مطابقة." />
          ) : (
            <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
              {expDocs.map((d) => {
                const isVoid = d.status === 'void';
                return (
                  <div key={d.id} className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 ${isVoid ? 'opacity-60' : ''}`}>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-[15px] text-[var(--text)] truncate">{d.expense_item || 'مصروف عام'}</span>
                        {isVoid && <Chip label="ملغى" tone="expense" />}
                      </div>
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 font-mono-num truncate">
                        {d.code} · <span dir="ltr" className="inline-block">{formatDateAr(d.date, ctx.lang)}</span>
                        {d.source ? ` · ${EXPENSE_SOURCE_LABELS[d.source]?.ar || d.source}` : ''}
                      </div>
                      {d.memo && <div className="text-[11.5px] text-[var(--text-muted)] truncate mt-0.5">{d.memo}</div>}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className={`font-mono-num font-extrabold text-[14.5px] ${isVoid ? 'line-through text-[var(--text-muted)]' : 'text-[var(--expense)]'}`}>
                        {formatMoney(d.total, curr, ctx.lang)}
                      </div>
                      <button
                        type="button"
                        aria-label={`طباعة ${d.code}`}
                        onClick={() => {
                          printInvoiceHtml({ doc: d, settings: ctx.settings, lang: ctx.lang }).catch(() =>
                            ctx.notify('تعذر فتح الطباعة — اضغط مشاركة لتنزيل PDF', 'warn'),
                          );
                        }}
                        className="w-9 h-9 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] text-[var(--brand)] inline-flex items-center justify-center cursor-pointer active:scale-95"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`مشاركة ${d.code}`}
                        onClick={() => openDocShare(d, null)}
                        className="w-9 h-9 rounded-[var(--r-tile)] bg-[var(--income-soft)] border border-[var(--income)]/25 text-[var(--income)] inline-flex items-center justify-center cursor-pointer active:scale-95"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>
                      {ctx.can('ORV-147', 'add') && (
                        <button
                          type="button"
                          aria-label="جدولة كمصروف متكرر"
                          title="جدولة كمتكرر"
                          onClick={() =>
                            ctx.go('ORV-147', {
                              prefillKind: 'expense',
                              prefillTitle: d.expense_item || 'مصروف متكرر',
                              prefillExpenseItem: d.expense_item || 'مصروف عام',
                              prefillAmount: String(d.total || 0),
                              prefillMemo: d.memo || `نسخ من ${d.code}`,
                            })
                          }
                          className="w-9 h-9 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] inline-flex items-center justify-center cursor-pointer active:scale-95"
                        >
                          <Repeat className="w-4 h-4 text-[var(--brand)]" />
                        </button>
                      )}
                      {!isVoid && ctx.can('ORV-018', 'void') && (
                        <button
                          type="button"
                          aria-label={`إلغاء ${d.code}`}
                          title="إلغاء وعكس المصروف"
                          onClick={() => {
                            setExpVoidReason('');
                            setPendingVoidExp(d);
                          }}
                          className="w-9 h-9 rounded-[var(--r-tile)] bg-[var(--expense-soft)] border border-[var(--expense)]/20 text-[var(--expense)] inline-flex items-center justify-center cursor-pointer active:scale-95"
                        >
                          <XCircle className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {expTotalPages > 1 && (
            <div className={`${cardCls} p-2 flex items-center justify-between gap-2`}>
              <button
                type="button"
                disabled={expPage <= 1}
                onClick={() => setExpPage((p) => Math.max(1, p - 1))}
                className={`${btnSecondary} min-h-[34px] px-2.5 text-[12px] disabled:opacity-45`}
              >
                <ChevronRight className="w-4 h-4" />
                <span>السابق</span>
              </button>
              <span className="text-[12px] font-bold text-[var(--text-muted)] tabular-nums">
                صفحة {expPage} من {expTotalPages} ({expTotalMatched})
              </span>
              <button
                type="button"
                disabled={expPage >= expTotalPages}
                onClick={() => setExpPage((p) => Math.min(expTotalPages, p + 1))}
                className={`${btnSecondary} min-h-[34px] px-2.5 text-[12px] disabled:opacity-45`}
              >
                <span>التالي</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Fixed Primary CTA Above Bottom Bar */}
        {(ctx.can('ORV-068', 'add') || ctx.can('ORV-068', 'post')) && (
          <div className="shrink-0 pt-1">
            <button
              type="button"
              data-testid="new-expense-btn"
              onClick={() => ctx.go('ORV-068')}
              className={`${btnPrimary} w-full min-h-[48px] text-[14.5px] font-extrabold shadow-[var(--shadow-md)]`}
            >
              <Plus className="w-4 h-4" />
              <span>تسجيل مصروف</span>
            </button>
          </div>
        )}

        {/* Expenses Filter BottomSheet */}
        <BottomSheet
          open={expFilterOpen}
          onClose={() => setExpFilterOpen(false)}
          title="تصفية المصروفات"
          footer={
            <div className="w-full flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setExpSourceFilter('all');
                  setExpCatFilter('all');
                  setExpStatusFilter('all');
                  setExpFromDate('');
                  setExpToDate('');
                }}
                className={btnSecondary}
              >
                إعادة تعيين
              </button>
              <button
                type="button"
                onClick={() => setExpFilterOpen(false)}
                className={`${btnPrimary} flex-1`}
              >
                تطبيق
              </button>
            </div>
          }
        >
          <div className="space-y-3.5">
            <div>
              <div className="text-[12px] font-bold text-[var(--mu)] mb-1.5">مصدر المصروف</div>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  { k: 'all', l: 'الكل' },
                  { k: 'custody', l: EXPENSE_SOURCE_LABELS.custody.ar },
                  { k: 'cashbox', l: EXPENSE_SOURCE_LABELS.cashbox.ar },
                  { k: 'bank', l: EXPENSE_SOURCE_LABELS.bank.ar },
                  { k: 'personal', l: EXPENSE_SOURCE_LABELS.personal.ar },
                  { k: 'rep_paid', l: EXPENSE_SOURCE_LABELS.rep_paid.ar },
                ].map((opt) => (
                  <button
                    key={opt.k}
                    type="button"
                    onClick={() => setExpSourceFilter(opt.k as typeof expSourceFilter)}
                    className={`min-h-[38px] px-2 rounded-xl text-[12px] font-bold cursor-pointer transition-colors whitespace-nowrap truncate ${
                      expSourceFilter === opt.k
                        ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold shadow-[var(--shadow-sm)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--bd)]/60'
                    }`}
                  >
                    {opt.l}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[12px] font-bold text-[var(--mu)] mb-1.5">الحالة</div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { k: 'all', l: 'الكل' },
                  { k: 'posted', l: 'مرحّل' },
                  { k: 'void', l: 'ملغى' },
                ].map((opt) => (
                  <button
                    key={opt.k}
                    type="button"
                    onClick={() => setExpStatusFilter(opt.k as typeof expStatusFilter)}
                    className={`min-h-[36px] px-2 rounded-xl text-[12px] font-bold cursor-pointer transition-colors ${
                      expStatusFilter === opt.k
                        ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold shadow-[var(--shadow-sm)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--bd)]/60'
                    }`}
                  >
                    {opt.l}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[12px] font-bold text-[var(--mu)] mb-1.5">بند المصروف</label>
              <select
                value={expCatFilter}
                onChange={(e) => setExpCatFilter(e.target.value)}
                className={inputCls}
              >
                <option value="all">جميع البنود</option>
                {expItemsList.map((it) => (
                  <option key={it} value={it}>{it}</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[12px] font-bold text-[var(--mu)] mb-1">من تاريخ</label>
                <input type="date" className={`${inputCls} font-mono-num`} value={expFromDate} onChange={(e) => setExpFromDate(e.target.value)} />
              </div>
              <div>
                <label className="block text-[12px] font-bold text-[var(--mu)] mb-1">إلى تاريخ</label>
                <input type="date" className={`${inputCls} font-mono-num`} value={expToDate} onChange={(e) => setExpToDate(e.target.value)} />
              </div>
            </div>
          </div>
        </BottomSheet>

        <ConfirmSheet
          open={Boolean(pendingVoidExp)}
          title={`إلغاء وعكس المصروف (${pendingVoidExp?.code || ''})`}
          message="سيتم عكس القيد المحاسبي للمصروف وإلغاء المستند دون حذفه. يرجى كتابة سبب الإلغاء:"
          confirmLabel="تأكيد الإلغاء"
          busy={expVoidBusy}
          onCancel={() => {
            setPendingVoidExp(null);
            setExpVoidReason('');
          }}
          onConfirm={async () => {
            if (!pendingVoidExp) return;
            if (!expVoidReason.trim()) {
              ctx.notify('سبب الإلغاء إلزامي.', 'warn');
              return;
            }
            setExpVoidBusy(true);
            try {
              await apiFetch(`/api/docs/${pendingVoidExp.id}/void`, {
                method: 'POST',
                body: JSON.stringify({ reason: expVoidReason.trim() }),
              });
              setPendingVoidExp(null);
              setExpVoidReason('');
              await ctx.refreshAll();
              setExpRefreshTick((t) => t + 1);
              ctx.notify('تم إلغاء وعكس المصروف بنجاح', 'ok');
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر إلغاء المصروف', 'err');
            } finally {
              setExpVoidBusy(false);
            }
          }}
        >
          <input
            className={`${inputCls} mt-2.5`}
            value={expVoidReason}
            onChange={(e) => setExpVoidReason(e.target.value)}
            placeholder="سبب الإلغاء (إلزامي)..."
          />
        </ConfirmSheet>
      </div>
    );
  }

  // ==================== ORV-071..076 CASH & BANKS ====================
  if (['ORV-071', 'ORV-072', 'ORV-073', 'ORV-074', 'ORV-075', 'ORV-076'].includes(sc)) {
    const isAccountMatch = (accStr: string | undefined | null, code: string, accId?: string) => {
      if (!accStr) return false;
      return accStr === code || accStr === accId || accStr.endsWith(`-${code}`) || accStr.endsWith(`:${code}`);
    };

    const cashAccounts = accounts.filter(
      (a) => ['1000', '1005', '1010'].includes(a.code) || a.code.startsWith('100') || a.code.startsWith('101'),
    );
    const bankAccounts = accounts.filter(
      (a) => a.code.startsWith('101') || a.code === '1010',
    );

    // ==================== ORV-072, ORV-073, ORV-074 ====================
    if (sc === 'ORV-072' || sc === 'ORV-073' || sc === 'ORV-074') {
      const isTransfer = sc === 'ORV-074';
      const isPay = sc === 'ORV-073';
      const resolvedFromAcc = fromAcc || cashAccounts[0]?.id || '';
      const chosenFromAccObj = cashAccounts.find((a) => a.id === resolvedFromAcc) || cashAccounts[0];
      const transferTargetAccounts = cashAccounts.filter((a) => a.id !== resolvedFromAcc);
      const effectiveToAcc = transferTargetAccounts.some((a) => a.id === toAcc)
        ? toAcc
        : (transferTargetAccounts[0]?.id || '');
      const chosenToAccObj = cashAccounts.find((a) => a.id === effectiveToAcc);

      const counterAccounts = accounts.filter((a) => !['1000', '1005', '1010', '1100', '2000'].includes(a.code));
      const fallbackAccounts = isPay
        ? [
            { id: '6000', code: '6000', name_ar: 'مصروفات تشغيلية' },
            { id: '3000', code: '3000', name_ar: 'رأس المال والأرصدة الافتتاحية' },
          ]
        : [
            { id: '3000', code: '3000', name_ar: 'رأس المال والأرصدة الافتتاحية' },
            { id: '4000', code: '4000', name_ar: 'المبيعات / الإيرادات' },
          ];
      const selectableCounterAccounts = counterAccounts.length > 0 ? counterAccounts : fallbackAccounts;
      const defaultCounterId =
        selectableCounterAccounts.find((a) => a.code === (isPay ? '6000' : '3000'))?.id ||
        selectableCounterAccounts[0]?.id ||
        '';

      const partyQ = voucherPartySearch.trim().toLowerCase();
      const relevantParties = ctx.parties
        .filter((p) => (isPay ? p.type === 'supplier' : p.type === 'customer'))
        .filter((p) => !partyQ || p.name.toLowerCase().includes(partyQ) || (p.phone && p.phone.includes(partyQ)));

      const canPostCurrent = ctx.can(sc, 'add') || ctx.can(sc, 'post');
      const amtNum = Number(amount);
      const isAmtInvalid = !Number.isFinite(amtNum) || amtNum <= 0;

      return (
        <div className="space-y-3">
          <ScreenHeader
            code={sc}
            lang={ctx.lang}
            actions={
              <button
                type="button"
                onClick={() => ctx.go('ORV-071')}
                className={btnSecondary}
              >
                <ChevronRight className="w-4 h-4 rtl:rotate-0 rotate-180" />
                <span>أرصدة الصناديق</span>
              </button>
            }
          />

          {/* Quick Sub-Navigation Tabs */}
          <div className="flex items-center gap-1.5 p-1 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] overflow-x-auto">
            {ctx.can('ORV-072', 'view') && (
              <button
                type="button"
                onClick={() => ctx.go('ORV-072')}
                className={`flex-1 min-h-[38px] px-3 rounded-[var(--r-sm)] text-[13px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  sc === 'ORV-072'
                    ? 'orvex-pri-grad text-white shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4" />
                <span>سند قبض</span>
              </button>
            )}
            {ctx.can('ORV-073', 'view') && (
              <button
                type="button"
                onClick={() => ctx.go('ORV-073')}
                className={`flex-1 min-h-[38px] px-3 rounded-[var(--r-sm)] text-[13px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  sc === 'ORV-073'
                    ? 'orvex-pri-grad text-white shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>سند صرف</span>
              </button>
            )}
            {ctx.can('ORV-074', 'view') && (
              <button
                type="button"
                onClick={() => ctx.go('ORV-074')}
                className={`flex-1 min-h-[38px] px-3 rounded-[var(--r-sm)] text-[13px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  sc === 'ORV-074'
                    ? 'orvex-pri-grad text-white shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <ArrowLeftRight className="w-4 h-4" />
                <span>تحويل</span>
              </button>
            )}
          </div>

          <div className={`${cardCls} max-w-2xl p-4 space-y-3.5`}>
            {/* Account selection */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-[var(--text-muted)]">
                  {isTransfer ? 'من حساب (المصدر)' : isPay ? 'حساب الصرف (النقدية / البنك)' : 'الحساب المستلم (النقدية / البنك)'}
                </label>
                {chosenFromAccObj && (
                  <span className="text-[12px] font-mono-num font-bold text-[var(--brand)]">
                    الرصيد: {formatMoney(chosenFromAccObj.balance, curr, ctx.lang)}
                  </span>
                )}
              </div>
              <select
                className={inputCls}
                value={resolvedFromAcc}
                onChange={(e) => {
                  const nextFrom = e.target.value;
                  setFromAcc(nextFrom);
                  if (toAcc === nextFrom) setToAcc('');
                }}
              >
                {cashAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {a.name_ar} ({formatMoney(a.balance, curr, ctx.lang)})
                  </option>
                ))}
              </select>
            </div>

            {isTransfer ? (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[var(--text-muted)]">إلى حساب (المستلم)</label>
                  {chosenToAccObj && (
                    <span className="text-[12px] font-mono-num font-bold text-[var(--income)]">
                      الرصيد: {formatMoney(chosenToAccObj.balance, curr, ctx.lang)}
                    </span>
                  )}
                </div>
                <select className={inputCls} value={effectiveToAcc} onChange={(e) => setToAcc(e.target.value)}>
                  <option value="">اختر الحساب المستلم...</option>
                  {transferTargetAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name_ar} ({formatMoney(a.balance, curr, ctx.lang)})
                    </option>
                  ))}
                </select>
                {transferTargetAccounts.length === 0 && (
                  <p className="text-[12px] text-[var(--warning)] mt-1">لا توجد حسابات أخرى للتحويل إليها.</p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-[var(--text-muted)]">
                    {isPay ? 'الجهة / الحساب المقابل للصرف' : 'الجهة / الحساب المقابل للقبض'}
                  </label>
                  <div className="flex gap-1.5 text-xs shrink-0">
                    <button
                      type="button"
                      onClick={() => setVoucherCounterMode('account')}
                      className={`min-h-[36px] px-3 rounded-[var(--r-sm)] font-semibold cursor-pointer ${
                        voucherCounterMode === 'account'
                          ? 'orvex-pri-grad font-bold text-white'
                          : 'bg-[var(--surface-2)] text-[var(--text-muted)]'
                      }`}
                    >
                      حساب عام
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoucherCounterMode('party')}
                      className={`min-h-[36px] px-3 rounded-[var(--r-sm)] font-semibold cursor-pointer ${
                        voucherCounterMode === 'party'
                          ? 'orvex-pri-grad font-bold text-white'
                          : 'bg-[var(--surface-2)] text-[var(--text-muted)]'
                      }`}
                    >
                      {isPay ? 'مورد' : 'عميل'}
                    </button>
                  </div>
                </div>

                {voucherCounterMode === 'party' ? (
                  <div className="space-y-1.5">
                    {relevantParties.length > 5 && (
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
                        <input
                          type="text"
                          value={voucherPartySearch}
                          onChange={(e) => setVoucherPartySearch(e.target.value)}
                          placeholder={isPay ? 'بحث في أسماء الموردين...' : 'بحث في أسماء العملاء...'}
                          className={`${inputCls} py-1.5 ps-8 text-xs`}
                        />
                      </div>
                    )}
                    <select
                      className={inputCls}
                      value={voucherPartyId}
                      onChange={(e) => setVoucherPartyId(e.target.value)}
                    >
                      <option value="">{isPay ? 'اختر المورد...' : 'اختر العميل...'}</option>
                      {relevantParties.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({formatMoney(p.balance, curr, ctx.lang)})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <select
                    className={inputCls}
                    value={voucherCounterAcc || defaultCounterId}
                    onChange={(e) => setVoucherCounterAcc(e.target.value)}
                  >
                    {selectableCounterAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} — {a.name_ar}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">تاريخ المعاملة</label>
                <input
                  type="date"
                  className={`${inputCls} font-mono-num`}
                  value={voucherDate}
                  onChange={(e) => setVoucherDate(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">
                  المبلغ ({curr})
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  placeholder="0.00"
                  className={`${inputCls} font-mono-num font-bold text-[15px]`}
                  value={amount || ''}
                  onChange={(e) => setAmount(Number(e.target.value))}
                />
              </div>
            </div>

            {amount > 0 && (
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] flex items-center justify-between text-xs">
                <span className="text-[var(--text-muted)]">معاينة القيمة الإجمالية:</span>
                <span className="font-mono-num font-bold text-[var(--brand)] text-[14px]">
                  {formatMoney(amount, curr, ctx.lang)}
                </span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">البيان / الملاحظات</label>
              <input
                className={inputCls}
                value={expMemo}
                onChange={(e) => setExpMemo(e.target.value)}
                placeholder={isTransfer ? 'تحويل نقدي بين الحسابات' : isPay ? 'سند صرف نقدي / بنكي' : 'سند قبض نقدي / بنكي'}
              />
            </div>

            {canPostCurrent && (
              <button
                type="button"
                disabled={voucherSubmitting || isAmtInvalid || (isTransfer && !effectiveToAcc)}
                onClick={async () => {
                  try {
                    const chosenFrom = resolvedFromAcc;
                    if (isAmtInvalid) {
                      ctx.notify('يرجى إدخال مبلغ صحيح أكبر من الصفر', 'warn');
                      return;
                    }
                    if (isTransfer && !effectiveToAcc) {
                      ctx.notify('يرجى اختيار الحساب المستلم المختلف عن الحساب المحول منه', 'warn');
                      return;
                    }
                    if (!isTransfer && voucherCounterMode === 'party' && !voucherPartyId) {
                      ctx.notify(isPay ? 'يرجى اختيار المورد' : 'يرجى اختيار العميل', 'warn');
                      return;
                    }

                    setVoucherSubmitting(true);
                    const chosenAccObj = cashAccounts.find((a) => a.id === chosenFrom);
                    const payMethod = chosenAccObj?.code?.startsWith('101') ? 'bank' : 'cash';
                    const chosenPartyId = !isTransfer && voucherCounterMode === 'party' ? voucherPartyId || null : null;

                    const res = await ctx.postDoc({
                      kind: isTransfer ? 'transfer' : isPay ? 'payment' : 'receipt',
                      accountId: chosenFrom,
                      payMethod,
                      partyId: chosenPartyId,
                      toAccountId: isTransfer
                        ? effectiveToAcc
                        : voucherCounterMode === 'account'
                          ? voucherCounterAcc || defaultCounterId
                          : null,
                      amount: amtNum,
                      memo: expMemo.trim() || (isTransfer ? 'تحويل بين الحسابات' : isPay ? 'سند صرف' : 'سند قبض'),
                      date: voucherDate || getLocalToday(),
                      branchId: ctx.user.branchId || null,
                    });
                    if ((res as { error?: string } | null)?.error) {
                      ctx.notify(String((res as { error?: string }).error), 'warn');
                      return;
                    }

                    setAmount(0);
                    setExpMemo('');
                    setVoucherPartyId('');
                    setVoucherPartySearch('');
                    ctx.go('ORV-071');

                    const saved = (res as { doc?: DocRow } | null)?.doc;
                    if (saved) {
                      const matchedParty = chosenPartyId ? ctx.parties.find((p) => p.id === chosenPartyId) || null : null;
                      openDocShare(saved, matchedParty);
                    }
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر الترحيل', 'err');
                  } finally {
                    setVoucherSubmitting(false);
                  }
                }}
                className={`${btnPrimary} w-full min-h-[46px] font-bold text-[14.5px]`}
              >
                {voucherSubmitting ? 'جاري الاعتماد والترحيل...' : 'اعتماد وترحيل'}
              </button>
            )}
          </div>
        </div>
      );
    }

    // ==================== ORV-076 BANK RECONCILIATION ====================
    if (sc === 'ORV-076') {
      const activeBankAcc =
        bankAccounts.find((a) => a.code === reconcileBankCode) ||
        bankAccounts[0] ||
        cashAccounts.find((a) => a.code === '1010') || { code: '1010', name_ar: 'البنك', balance: 0 };
      const bankBal = activeBankAcc?.balance || 0;
      const diff = Math.round((bankStmtBal - bankBal) * 100) / 100;

      const recQ = reconcileSearch.trim().toLowerCase();
      const filteredReconciliations = bankReconciliations
        .filter((r) => {
          if (reconcileFilter === 'reconciled') return Math.abs(r.difference) < 0.01;
          if (reconcileFilter === 'discrepancy') return Math.abs(r.difference) >= 0.01;
          return true;
        })
        .filter((r) => !recQ || (r.notes && r.notes.toLowerCase().includes(recQ)) || r.statement_date.includes(recQ));

      return (
        <div className="space-y-3">
          <ScreenHeader
            code="ORV-076"
            lang={ctx.lang}
            actions={
              <div className="flex items-center gap-1.5 no-print">
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-071')}
                  className={btnSecondary}
                >
                  <ChevronRight className="w-4 h-4 rtl:rotate-0 rotate-180" />
                  <span>الصندوق والبنوك</span>
                </button>
                <PrintButton />
              </div>
            }
          />

          <div className="space-y-3">
            <div className={`${cardCls} p-4 space-y-3`}>
              {bankAccounts.length > 1 && (
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">حساب البنك المراد تسويته</label>
                  <select
                    value={activeBankAcc.code}
                    onChange={(e) => setReconcileBankCode(e.target.value)}
                    className={inputCls}
                  >
                    {bankAccounts.map((a) => (
                      <option key={a.id} value={a.code}>
                        {a.code} — {a.name_ar} ({formatMoney(a.balance, curr, ctx.lang)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex items-center justify-between text-xs p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div>
                  <div className="text-[var(--text-muted)]">رصيد حساب ({activeBankAcc.code} — {activeBankAcc.name_ar}) في الدفاتر</div>
                  <div className="text-[11.5px] text-[var(--text-muted)]">مسجل من قيود اليومية حتى اليوم</div>
                </div>
                <span className="font-mono-num font-bold text-[15px] text-[var(--text)]">
                  {formatMoney(bankBal, curr, ctx.lang)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">تاريخ كشف الحساب البنكي</label>
                  <input
                    type="date"
                    className={`${inputCls} font-mono-num`}
                    value={bankStmtDate}
                    onChange={(e) => setBankStmtDate(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">رصيد كشف البنك الفعلي</label>
                  <input
                    type="number"
                    step="any"
                    className={`${inputCls} font-mono-num font-bold`}
                    value={bankStmtBal || ''}
                    placeholder="0.00"
                    onChange={(e) => setBankStmtBal(Number(e.target.value))}
                  />
                </div>
              </div>

              <div
                className={`flex items-center justify-between text-xs p-3 rounded-[var(--r-tile)] border ${
                  Math.abs(diff) < 0.01
                    ? 'bg-[var(--income-soft)]/40 border-[var(--income)]/30 text-[var(--income)]'
                    : 'bg-[var(--warning-soft)]/40 border-[var(--warning)]/30 text-[var(--warning)]'
                }`}
              >
                <div>
                  <div className="font-bold">فرق المطابقة (الفعلي - الدفتري)</div>
                  <div className="text-[11.5px] mt-0.5 opacity-90">
                    {Math.abs(diff) < 0.01 ? 'الرصيدان متطابقان تماماً' : 'يوجد فارق يتطلب التوثيق أو التسوية'}
                  </div>
                </div>
                <span className="font-mono-num font-extrabold text-[16px]">
                  {formatMoney(diff, curr, ctx.lang)}
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">
                  توثيق سبب الفرق / التسوية {Math.abs(diff) >= 0.01 && <span className="text-[var(--warning)]">* (إلزامي لوجود فارق)</span>}
                </label>
                <input
                  className={inputCls}
                  value={reconcileNote}
                  onChange={(e) => setReconcileNote(e.target.value)}
                  placeholder="مثال: رسوم وعمولات بنكية لم تُسجل / إيداعات قيد التحصيل / شيكات معلقة"
                />
              </div>

              {ctx.can('ORV-076', 'approve') && (
                <button
                  type="button"
                  disabled={submitting || (Math.abs(diff) >= 0.01 && !reconcileNote.trim())}
                  onClick={async () => {
                    if (Math.abs(diff) >= 0.01 && !reconcileNote.trim()) {
                      ctx.notify('يرجى توثيق سبب الفرق قبل اعتماد التسوية', 'warn');
                      return;
                    }
                    setSubmitting(true);
                    try {
                      await apiFetch('/api/accounting/bank-reconcile', {
                        method: 'POST',
                        body: JSON.stringify({
                          bankAccountCode: activeBankAcc.code,
                          statementDate: bankStmtDate,
                          statementBalance: bankStmtBal,
                          notes: reconcileNote,
                        }),
                      });
                      setReconcileNote('');
                      await loadBankReconciliations();
                      ctx.notify('تم حفظ واعتماد محضر التسوية البنكية في قاعدة البيانات', 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ التسوية البنكية', 'err');
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className={`${btnPrimary} w-full min-h-[44px]`}
                >
                  {submitting ? 'جاري الاعتماد...' : 'اعتماد التسوية البنكية'}
                </button>
              )}
            </div>

            {/* Reconciliation History */}
            <div className={`${listGroupCls} p-3.5 space-y-3`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="font-extrabold text-[15px] text-[var(--text)]">
                  سجل محاضر التسوية البنكية ({bankReconciliations.length})
                </h3>
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setReconcileFilter('all')}
                    className={`px-2.5 py-1 rounded-[var(--r-xs)] font-bold cursor-pointer ${
                      reconcileFilter === 'all'
                        ? 'bg-[var(--surface-2)] text-[var(--text)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    الكل ({bankReconciliations.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setReconcileFilter('reconciled')}
                    className={`px-2.5 py-1 rounded-[var(--r-xs)] font-bold cursor-pointer ${
                      reconcileFilter === 'reconciled'
                        ? 'bg-[var(--income-soft)] text-[var(--income)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    مطابق
                  </button>
                  <button
                    type="button"
                    onClick={() => setReconcileFilter('discrepancy')}
                    className={`px-2.5 py-1 rounded-[var(--r-xs)] font-bold cursor-pointer ${
                      reconcileFilter === 'discrepancy'
                        ? 'bg-[var(--warning-soft)] text-[var(--warning)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    بفارق
                  </button>
                </div>
              </div>

              {reconcileError && (
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--expense)]/40 flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-semibold text-[var(--expense)]">{reconcileError}</span>
                  <button type="button" onClick={() => void loadBankReconciliations()} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>إعادة</span>
                  </button>
                </div>
              )}
              {reconcileLoading && !reconcileError && (
                <div className="py-2 text-center text-xs font-medium text-[var(--text-muted)]">جاري تحميل محاضر التسوية...</div>
              )}

              {bankReconciliations.length > 5 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={reconcileSearch}
                    onChange={(e) => setReconcileSearch(e.target.value)}
                    placeholder="بحث في الملاحظات أو التواريخ..."
                    className={`${inputCls} py-1.5 ps-8 ${reconcileSearch ? 'pe-9' : ''} text-xs`}
                  />
                  {reconcileSearch && (
                    <button
                      type="button"
                      aria-label="مسح البحث"
                      onClick={() => setReconcileSearch('')}
                      className="w-7 h-7 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              <div className="divide-y divide-[var(--border)]">
                {filteredReconciliations.map((rec) => (
                  <div key={rec.id} className="py-2.5 flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="font-mono-num text-[14px] font-bold text-[var(--text)]" dir="ltr">
                        {formatDateAr(rec.statement_date, ctx.lang)} · حساب {rec.bank_account_code}
                      </div>
                      <div className="text-[12px] font-medium font-mono-num text-[var(--text-muted)] mt-0.5 truncate">
                        الكشف: {formatMoney(rec.statement_balance, curr, ctx.lang)} · النظام: {formatMoney(rec.book_balance, curr, ctx.lang)}
                      </div>
                      {rec.notes && <div className="text-[12px] text-[var(--text-muted)] mt-0.5 truncate">{rec.notes}</div>}
                    </div>
                    <div className="text-end shrink-0">
                      <div
                        className={`text-[14px] font-extrabold font-mono-num ${
                          Math.abs(rec.difference) < 0.01 ? 'text-[var(--income)]' : 'text-[var(--warning)]'
                        }`}
                      >
                        {formatMoney(rec.difference, curr, ctx.lang)}
                      </div>
                      <div
                        className={`text-[11.5px] font-bold mt-0.5 ${
                          Math.abs(rec.difference) < 0.01 ? 'text-[var(--income)]' : 'text-[var(--warning)]'
                        }`}
                      >
                        {rec.status === 'reconciled' || Math.abs(rec.difference) < 0.01 ? 'مطابق' : 'فارق موثق'}
                      </div>
                    </div>
                  </div>
                ))}
                {filteredReconciliations.length === 0 && (
                  <div className="py-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                    {bankReconciliations.length === 0
                      ? 'لا توجد تسويات بنكية مسجلة بعد.'
                      : 'لا توجد نتائج تطابق مرشح البحث.'}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    }

    // ==================== ORV-075 ACCOUNT STATEMENT ====================
    if (sc === 'ORV-075') {
      const selectedAccObj = accounts.find((a) => a.code === selectedAccCode) || cashAccounts[0] || accounts[0];
      const targetCode = selectedAccObj?.code || selectedAccCode;

      const chronologicalLines = (ctx.accounting?.journals || [])
        .slice()
        .reverse()
        .flatMap((j) => {
          try {
            const parsed = JSON.parse(j.lines_json || '[]') as Array<{ acc: string; debit: number; credit: number }>;
            return parsed
              .filter((l) => isAccountMatch(l.acc, targetCode, selectedAccObj?.id))
              .map((l, idx) => ({
                key: `${j.id}-${idx}`,
                date: j.date,
                code: j.doc_code,
                kind: j.doc_kind,
                memo: j.memo,
                debit: Number(l.debit || 0),
                credit: Number(l.credit || 0),
              }));
          } catch {
            return [];
          }
        });

      let openingBal = 0;
      let running = 0;
      const allStatementRows: Array<{
        key: string;
        date: string;
        code: string;
        kind: string;
        memo: string;
        debit: number;
        credit: number;
        balance: number;
      }> = [];

      for (const row of chronologicalLines) {
        if (stmtFromDate && row.date < stmtFromDate) {
          openingBal = Math.round((openingBal + row.debit - row.credit) * 100) / 100;
          running = openingBal;
          continue;
        }
        if (stmtToDate && row.date > stmtToDate) continue;
        running = Math.round((running + row.debit - row.credit) * 100) / 100;
        allStatementRows.push({ ...row, balance: running });
      }

      const qStmt = stmtSearch.trim().toLowerCase();
      const filteredStatementRows = allStatementRows.filter((r) => {
        if (stmtTypeFilter === 'in' && r.debit <= 0) return false;
        if (stmtTypeFilter === 'out' && r.credit <= 0) return false;
        if (!qStmt) return true;
        return (
          (r.code && r.code.toLowerCase().includes(qStmt)) ||
          (r.memo && r.memo.toLowerCase().includes(qStmt)) ||
          labelKind(r.kind, ctx.lang).toLowerCase().includes(qStmt)
        );
      });

      const periodDebit = Math.round(allStatementRows.reduce((s, r) => s + r.debit, 0) * 100) / 100;
      const periodCredit = Math.round(allStatementRows.reduce((s, r) => s + r.credit, 0) * 100) / 100;
      const closingBal = Math.round((openingBal + periodDebit - periodCredit) * 100) / 100;
      const statementDisplay = [...filteredStatementRows].reverse();

      return (
        <div className="space-y-3">
          <ScreenHeader
            code="ORV-075"
            lang={ctx.lang}
            actions={
              <div className="flex flex-wrap gap-1.5 no-print">
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-071')}
                  className={btnSecondary}
                >
                  <ChevronRight className="w-4 h-4 rtl:rotate-0 rotate-180" />
                  <span>الصندوق والبنوك</span>
                </button>
                {ctx.can('ORV-075', 'export') && (
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsCSV(
                        `orvex-statement-${targetCode}.csv`,
                        ['التاريخ', 'المستند', 'النوع', 'البيان', 'وارد (مدين)', 'صادر (دائن)', 'الرصيد المتراكم'],
                        statementDisplay.map((r) => [r.date, r.code, labelKind(r.kind, ctx.lang), r.memo, r.debit, r.credit, r.balance]),
                      )
                    }
                    className={btnSecondary}
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>تصدير CSV</span>
                  </button>
                )}
                <PrintButton />
              </div>
            }
          />

          <div className={`${cardCls} p-3.5 no-print space-y-2.5`}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الحساب المالي</label>
                <select
                  value={targetCode}
                  onChange={(e) => setSelectedAccCode(e.target.value)}
                  className={inputCls}
                >
                  {accounts.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} — {a.name_ar} ({formatMoney(a.balance, curr, ctx.lang)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">من تاريخ</label>
                <input
                  type="date"
                  className={`${inputCls} font-mono-num`}
                  value={stmtFromDate}
                  onChange={(e) => setStmtFromDate(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">إلى تاريخ</label>
                <input
                  type="date"
                  className={`${inputCls} font-mono-num`}
                  value={stmtToDate}
                  onChange={(e) => setStmtToDate(e.target.value)}
                />
              </div>
            </div>
            {stmtFromDate && stmtToDate && stmtFromDate > stmtToDate && (
              <div className="text-[12px] font-bold text-[var(--expense)]">
                تاريخ البداية يجب أن يسبق أو يساوي تاريخ النهاية.
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border)]">
              {/* Presets */}
              <div className="flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    const today = getLocalToday();
                    setStmtFromDate(today);
                    setStmtToDate(today);
                  }}
                  className="px-2.5 py-1 rounded-[var(--r-xs)] bg-[var(--surface-2)] text-[var(--text)] font-semibold cursor-pointer"
                >
                  اليوم
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const d = new Date();
                    const y = d.getFullYear();
                    const m = String(d.getMonth() + 1).padStart(2, '0');
                    setStmtFromDate(`${y}-${m}-01`);
                    setStmtToDate(getLocalToday());
                  }}
                  className="px-2.5 py-1 rounded-[var(--r-xs)] bg-[var(--surface-2)] text-[var(--text)] font-semibold cursor-pointer"
                >
                  هذا الشهر
                </button>
                {(stmtFromDate || stmtToDate) && (
                  <button
                    type="button"
                    onClick={() => {
                      setStmtFromDate('');
                      setStmtToDate('');
                    }}
                    className="px-2.5 py-1 rounded-[var(--r-xs)] text-[var(--warning)] font-semibold cursor-pointer"
                  >
                    مسح التواريخ
                  </button>
                )}
              </div>

              {/* Type Filter */}
              <div className="flex items-center gap-1 text-xs">
                <button
                  type="button"
                  onClick={() => setStmtTypeFilter('all')}
                  className={`px-2 py-1 rounded-[var(--r-xs)] font-bold cursor-pointer ${
                    stmtTypeFilter === 'all' ? 'bg-[var(--primary-soft)] text-[var(--pri)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  الكل
                </button>
                <button
                  type="button"
                  onClick={() => setStmtTypeFilter('in')}
                  className={`px-2 py-1 rounded-[var(--r-xs)] font-bold cursor-pointer ${
                    stmtTypeFilter === 'in' ? 'bg-[var(--income-soft)] text-[var(--income)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  وارد فقط
                </button>
                <button
                  type="button"
                  onClick={() => setStmtTypeFilter('out')}
                  className={`px-2 py-1 rounded-[var(--r-xs)] font-bold cursor-pointer ${
                    stmtTypeFilter === 'out' ? 'bg-[var(--expense-soft)] text-[var(--expense)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  صادر فقط
                </button>
              </div>
            </div>

            {/* In-Statement Search Bar */}
            <div className="relative pt-1">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
              <input
                type="text"
                value={stmtSearch}
                onChange={(e) => setStmtSearch(e.target.value)}
                placeholder="بحث في البيان أو رقم المستند أو نوع الحركة..."
                className={`${inputCls} ps-8 pe-8 text-xs`}
              />
              {stmtSearch && (
                <button
                  type="button"
                  onClick={() => setStmtSearch('')}
                  className="w-7 h-7 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className={`${cardCls} p-3`}>
              <div className="text-[12px] font-semibold text-[var(--text-muted)]">رصيد أول الفترة</div>
              <div className="font-extrabold text-[15.5px] font-mono-num mt-0.5 text-[var(--text)]">
                {formatMoney(openingBal, curr, ctx.lang)}
              </div>
            </div>
            <div className={`${cardCls} p-3`}>
              <div className="text-[12px] font-semibold text-[var(--text-muted)]">إجمالي الوارد (مدين)</div>
              <div className="font-extrabold text-[15.5px] font-mono-num mt-0.5 text-[var(--income)]">
                {formatMoney(periodDebit, curr, ctx.lang)}
              </div>
            </div>
            <div className={`${cardCls} p-3`}>
              <div className="text-[12px] font-semibold text-[var(--text-muted)]">إجمالي الصادر (دائن)</div>
              <div className="font-extrabold text-[15.5px] font-mono-num mt-0.5 text-[var(--expense)]">
                {formatMoney(periodCredit, curr, ctx.lang)}
              </div>
            </div>
            <div className={`${cardCls} p-3`}>
              <div className="text-[12px] font-semibold text-[var(--text-muted)]">الرصيد الختامي</div>
              <div className="font-extrabold text-[15.5px] font-mono-num mt-0.5 text-[var(--brand)]">
                {formatMoney(closingBal, curr, ctx.lang)}
              </div>
            </div>
          </div>

          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {statementDisplay.map((r) => {
              const matchedDoc = r.code ? ctx.docs.find((d) => d.code === r.code) : undefined;
              const matchedParty = matchedDoc?.party_id ? ctx.parties.find((p) => p.id === matchedDoc.party_id) || null : null;
              return (
                <div key={r.key} className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-bold text-[var(--text)] leading-snug truncate">
                      {r.memo || labelKind(r.kind, ctx.lang)}
                    </div>
                    <div className="text-[12px] font-medium text-[var(--text-muted)] mt-0.5 font-mono-num truncate">
                      {r.code} · {labelKind(r.kind, ctx.lang)} · <span dir="ltr">{formatDateAr(r.date, ctx.lang)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-end font-mono-num">
                      <div className={`text-[14px] font-extrabold ${r.debit > 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                        {r.debit > 0 ? `+${formatNum(r.debit)}` : `-${formatNum(r.credit)}`}
                      </div>
                      <div className="text-[12px] font-semibold text-[var(--brand)] mt-0.5">
                        {formatMoney(r.balance, curr, ctx.lang)}
                      </div>
                    </div>
                    {matchedDoc && (
                      <button
                        type="button"
                        aria-label={`مشاركة وطباعة ${matchedDoc.code}`}
                        onClick={() => openDocShare(matchedDoc, matchedParty)}
                        className="w-8 h-8 rounded-[var(--r-tile)] bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {statementDisplay.length === 0 && (
              <div className="p-8 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                لا توجد حركات مطابقة في هذا النطاق.
              </div>
            )}
          </div>
        </div>
      );
    }

    // ==================== ORV-071 CASH & BANKS HUB ====================
    const cashQ = cashSearch.trim().toLowerCase();
    const activeAccObj = accounts.find((a) => a.code === selectedAccCode) || cashAccounts[0];

    const filteredCashAccounts = cashAccounts.filter((a) => {
      if (cashTypeFilter === 'cash') return a.code.startsWith('100') || a.code === '1000' || a.code === '1005';
      if (cashTypeFilter === 'bank') return a.code.startsWith('101') || a.code === '1010';
      return true;
    });

    const ledgerRows = (ctx.accounting?.journals || [])
      .flatMap((j) => {
        let parsedLines: Array<{ acc: string; debit: number; credit: number }> = [];
        try {
          const raw = JSON.parse(j.lines_json || '[]');
          if (Array.isArray(raw)) parsedLines = raw as Array<{ acc: string; debit: number; credit: number }>;
        } catch {
          parsedLines = [];
        }
        return parsedLines
          .filter((l) => isAccountMatch(l.acc, selectedAccCode, activeAccObj?.id))
          .map((l, idx) => ({ key: `${j.id}-${idx}`, date: j.date, code: j.doc_code, memo: j.memo, debit: l.debit, credit: l.credit }));
      })
      .filter((r) => !cashQ || `${r.code || ''} ${r.memo || ''}`.toLowerCase().includes(cashQ))
      .slice(0, 80);

    const totalCashBank = cashAccounts.reduce((s, a) => s + Number(a.balance || 0), 0);
    const cashPrimaryTarget = ctx.can('ORV-074', 'add')
      ? { code: 'ORV-074', label: 'تحويل بين الحسابات' }
      : ctx.can('ORV-072', 'add')
        ? { code: 'ORV-072', label: 'سند قبض صندوق' }
        : ctx.can('ORV-073', 'add')
          ? { code: 'ORV-073', label: 'سند صرف صندوق' }
          : null;

    return (
      <div className="flex-1 min-h-0 flex flex-col gap-2.5" data-testid="cashboxes-list-view">
        {/* Top Fixed Header: Title, Summary Line, Actions */}
        <div className="shrink-0 space-y-2.5">
          <div className="flex items-start justify-between gap-2 px-0.5">
            <div className="min-w-0 flex-1">
              <h1 className="text-[18px] font-extrabold text-[var(--tx)] leading-tight truncate">
                الصندوق والبنوك
              </h1>
              <p className="text-[13px] font-semibold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                {cashAccounts.length} حساب · إجمالي السيولة {formatMoney(totalCashBank, curr, ctx.lang)}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {ctx.can('ORV-072', 'add') && (
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-072')}
                  className={`${btnEmerald} min-h-[38px] px-3 text-[12.5px] shrink-0`}
                >
                  <Plus className="w-4 h-4" />
                  <span>قبض</span>
                </button>
              )}
              {ctx.can('ORV-073', 'add') && (
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-073')}
                  className={`${btnSecondary} min-h-[38px] px-3 text-[12.5px] shrink-0`}
                >
                  <ArrowUpRight className="w-4 h-4 text-[var(--expense)]" />
                  <span>صرف</span>
                </button>
              )}
              <button
                type="button"
                aria-label="خيارات الصندوق والبنك"
                onClick={() => setCashMoreOpen(true)}
                className={`${btnSecondary} min-h-[38px] px-2.5 text-[12.5px] shrink-0`}
              >
                <MoreHorizontal className="w-4 h-4 text-[var(--text-muted)]" />
                <span>المزيد</span>
              </button>
            </div>
          </div>

          {/* Type Filter Pills */}
          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setCashTypeFilter('all')}
              className={`px-3 py-1.5 rounded-[var(--r-tile)] font-bold cursor-pointer transition-colors ${
                cashTypeFilter === 'all'
                  ? 'bg-[var(--primary-soft)] border border-[var(--pri)] text-[var(--pri)]'
                  : 'bg-[var(--card)] border border-[var(--bd)] text-[var(--text-muted)]'
              }`}
            >
              الكل ({cashAccounts.length})
            </button>
            <button
              type="button"
              onClick={() => setCashTypeFilter('cash')}
              className={`px-3 py-1.5 rounded-[var(--r-tile)] font-bold cursor-pointer transition-colors ${
                cashTypeFilter === 'cash'
                  ? 'bg-[var(--primary-soft)] border border-[var(--pri)] text-[var(--pri)]'
                  : 'bg-[var(--card)] border border-[var(--bd)] text-[var(--text-muted)]'
              }`}
            >
              الصناديق النقدية
            </button>
            <button
              type="button"
              onClick={() => setCashTypeFilter('bank')}
              className={`px-3 py-1.5 rounded-[var(--r-tile)] font-bold cursor-pointer transition-colors ${
                cashTypeFilter === 'bank'
                  ? 'bg-[var(--primary-soft)] border border-[var(--pri)] text-[var(--pri)]'
                  : 'bg-[var(--card)] border border-[var(--bd)] text-[var(--text-muted)]'
              }`}
            >
              البنوك والمحافظ
            </button>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                value={cashSearch}
                onChange={(e) => setCashSearch(e.target.value)}
                placeholder={`بحث في حركات ${activeAccObj?.name_ar || 'الحساب'}...`}
                className={`${inputCls} min-h-[42px] py-2 ps-9 pe-9 text-[13.5px] bg-[var(--card)]`}
              />
              {cashSearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setCashSearch('')}
                  className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              data-testid="cashboxes-filter-btn"
              onClick={() => setCashFilterOpen(true)}
              className={`min-h-[42px] px-3 rounded-[var(--r-control)] border text-[13px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                selectedAccCode !== '1000'
                  ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                  : 'bg-[var(--card)] border-[var(--bd)] text-[var(--tx)] hover:border-[var(--pri)]/45'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>تصفية</span>
            </button>
          </div>
        </div>

        {/* Scrollable List of Accounts & Movements */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5 space-y-2.5">
          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {filteredCashAccounts.map((a) => {
              const active = selectedAccCode === a.code;
              const isBank = a.code.startsWith('101') || a.code === '1010';
              return (
                <div
                  key={a.id}
                  className={`p-3 space-y-2 transition-colors ${
                    active ? 'bg-[var(--primary-soft)]/35' : 'hover:bg-[var(--surface-2)]/40'
                  }`}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedAccCode(a.code)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedAccCode(a.code);
                      }
                    }}
                    className="flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-muted)]">
                        {isBank ? (
                          <Landmark className="w-3.5 h-3.5 text-[var(--brand)] shrink-0" />
                        ) : (
                          <Wallet className="w-3.5 h-3.5 text-[var(--income)] shrink-0" />
                        )}
                        <span className="font-mono-num">{a.code}</span>
                        {active && <span className="text-[var(--brand)] font-bold">· الحساب المحدد</span>}
                      </div>
                      <div className="font-bold text-[15px] mt-0.5 text-[var(--text)] truncate">{a.name_ar}</div>
                    </div>
                    <div className="text-[15.5px] font-extrabold font-mono-num text-[var(--brand)] shrink-0">
                      {formatMoney(a.balance, curr, ctx.lang)}
                    </div>
                  </div>

                  {/* Quick Action Buttons per Account Tile */}
                  <div className="flex items-center gap-1.5 pt-1.5 border-t border-[var(--border)]/60 text-xs">
                    {ctx.can('ORV-075', 'view') && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedAccCode(a.code);
                          ctx.go('ORV-075');
                        }}
                        className="px-2.5 py-1 rounded-[var(--r-xs)] bg-[var(--surface-2)] text-[var(--brand)] font-bold cursor-pointer hover:bg-[var(--surface-2)]/80"
                      >
                        كشف حساب
                      </button>
                    )}
                    {ctx.can('ORV-074', 'add') && (
                      <button
                        type="button"
                        onClick={() => {
                          setFromAcc(a.id);
                          ctx.go('ORV-074');
                        }}
                        className="px-2.5 py-1 rounded-[var(--r-xs)] bg-[var(--surface-2)] text-[var(--text)] font-semibold cursor-pointer hover:bg-[var(--surface-2)]/80"
                      >
                        تحويل
                      </button>
                    )}
                    {ctx.can('ORV-072', 'add') && (
                      <button
                        type="button"
                        onClick={() => {
                          setFromAcc(a.id);
                          ctx.go('ORV-072');
                        }}
                        className="px-2.5 py-1 rounded-[var(--r-xs)] bg-[var(--surface-2)] text-[var(--income)] font-semibold cursor-pointer hover:bg-[var(--surface-2)]/80"
                      >
                        قبض
                      </button>
                    )}
                    {ctx.can('ORV-073', 'add') && (
                      <button
                        type="button"
                        onClick={() => {
                          setFromAcc(a.id);
                          ctx.go('ORV-073');
                        }}
                        className="px-2.5 py-1 rounded-[var(--r-xs)] bg-[var(--surface-2)] text-[var(--expense)] font-semibold cursor-pointer hover:bg-[var(--surface-2)]/80"
                      >
                        صرف
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredCashAccounts.length === 0 && (
              <div className="py-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                لا توجد حسابات مسجلة تحت هذا التصنيف.
              </div>
            )}
          </div>

          {/* Account Ledger Movements */}
          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            <div className="px-3.5 py-2.5 bg-[var(--surface-2)]/60 flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-extrabold text-[var(--mu)]">
                حركات ({activeAccObj?.name_ar || selectedAccCode}) · {ledgerRows.length} حركة
              </span>
              {ctx.can('ORV-075', 'view') && (
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-075')}
                  className="text-[12.5px] font-bold text-[var(--brand)] cursor-pointer"
                >
                  كشف تفصيلي
                </button>
              )}
            </div>
            {ledgerRows.map((r) => {
              const matchedDoc = r.code ? ctx.docs.find((d) => d.code === r.code) : undefined;
              const matchedParty = matchedDoc?.party_id ? ctx.parties.find((p) => p.id === matchedDoc.party_id) || null : null;
              return (
                <div key={r.key} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-bold text-[var(--text)] leading-snug truncate">{r.memo}</div>
                    <div className="text-[12px] font-medium font-mono-num text-[var(--text-muted)] mt-0.5">
                      {r.code} · <span dir="ltr" className="inline-block">{formatDateAr(r.date, ctx.lang)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-end font-mono-num text-[14px]">
                      {r.debit > 0 && <div className="text-[var(--income)] font-extrabold">+{formatNum(r.debit)}</div>}
                      {r.credit > 0 && <div className="text-[var(--expense)] font-extrabold">-{formatNum(r.credit)}</div>}
                    </div>
                    {matchedDoc && (
                      <button
                        type="button"
                        aria-label={`مشاركة وطباعة ${matchedDoc.code}`}
                        onClick={() => openDocShare(matchedDoc, matchedParty)}
                        className="w-9 h-9 rounded-[var(--r-tile)] bg-[var(--income-soft)] border border-[var(--income)]/25 text-[var(--income)] inline-flex items-center justify-center shrink-0 cursor-pointer active:scale-95"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {ledgerRows.length === 0 && (
              <div className="py-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                لا توجد حركات مسجلة على هذا الحساب.
              </div>
            )}
          </div>
        </div>

        {/* Fixed Primary CTA Above Bottom Bar */}
        {cashPrimaryTarget && (
          <div className="shrink-0 pt-1">
            <button
              type="button"
              data-testid="cashboxes-primary-cta-btn"
              onClick={() => ctx.go(cashPrimaryTarget.code)}
              className={`${btnPrimary} w-full min-h-[48px] text-[14.5px] font-extrabold shadow-[var(--shadow-md)]`}
            >
              <Plus className="w-4 h-4" />
              <span>{cashPrimaryTarget.label}</span>
            </button>
          </div>
        )}

        {/* Account Filter BottomSheet */}
        <BottomSheet
          open={cashFilterOpen}
          onClose={() => setCashFilterOpen(false)}
          title="اختيار الحساب المالي"
          footer={
            <button
              type="button"
              onClick={() => setCashFilterOpen(false)}
              className={`${btnPrimary} w-full`}
            >
              تطبيق
            </button>
          }
        >
          <div className="space-y-3">
            <div>
              <label className="block text-[12px] font-bold text-[var(--mu)] mb-1.5">الحساب المالي</label>
              <select
                value={selectedAccCode}
                onChange={(e) => setSelectedAccCode(e.target.value)}
                className={inputCls}
              >
                {accounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} — {a.name_ar} ({formatMoney(a.balance, curr, ctx.lang)})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </BottomSheet>

        <BottomSheet
          open={cashMoreOpen}
          title="عمليات الصناديق والبنوك"
          onClose={() => setCashMoreOpen(false)}
        >
          <div className="space-y-2">
            {ctx.can('ORV-072', 'add') && (
              <button
                type="button"
                onClick={() => {
                  setCashMoreOpen(false);
                  ctx.go('ORV-072');
                }}
                className={`${btnSecondary} w-full justify-start min-h-[48px]`}
              >
                <ArrowDownLeft className="w-4 h-4 text-[var(--income)]" />
                <span>سند قبض صندوق</span>
              </button>
            )}
            {ctx.can('ORV-073', 'add') && (
              <button
                type="button"
                onClick={() => {
                  setCashMoreOpen(false);
                  ctx.go('ORV-073');
                }}
                className={`${btnSecondary} w-full justify-start min-h-[48px]`}
              >
                <ArrowUpRight className="w-4 h-4 text-[var(--expense)]" />
                <span>سند صرف صندوق</span>
              </button>
            )}
            {ctx.can('ORV-074', 'add') && (
              <button
                type="button"
                onClick={() => {
                  setCashMoreOpen(false);
                  ctx.go('ORV-074');
                }}
                className={`${btnSecondary} w-full justify-start min-h-[48px]`}
              >
                <ArrowLeftRight className="w-4 h-4 text-[var(--brand)]" />
                <span>تحويل بين الحسابات</span>
              </button>
            )}
            {ctx.can('ORV-075', 'view') && (
              <button
                type="button"
                onClick={() => {
                  setCashMoreOpen(false);
                  ctx.go('ORV-075');
                }}
                className={`${btnSecondary} w-full justify-start min-h-[48px]`}
              >
                <FileText className="w-4 h-4 text-[var(--brand)]" />
                <span>كشف حركة الحساب التفصيلي</span>
              </button>
            )}
            {ctx.can('ORV-076', 'view') && (
              <button
                type="button"
                onClick={() => {
                  setCashMoreOpen(false);
                  ctx.go('ORV-076');
                }}
                className={`${btnSecondary} w-full justify-start min-h-[48px]`}
              >
                <Landmark className="w-4 h-4 text-[var(--brand)]" />
                <span>التسوية البنكية</span>
              </button>
            )}
          </div>
        </BottomSheet>
      </div>
    );
  }

  return null;
}
