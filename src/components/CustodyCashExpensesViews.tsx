import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Landmark,
  Lock,
  MoreHorizontal,
  Package,
  Plus,
  Printer,
  Receipt,
  Repeat,
  Route,
  Scale,
  Search,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx, DocRow } from '../lib/appTypes';
import { getCustodyHubConfig } from '../lib/custodyHub';
import { openDocShare } from '../lib/docShareBus';
import { printInvoiceHtml } from '../lib/exportPdfExcel';
import { EXPENSE_SOURCE_LABELS, exportRowsCSV, formatDateAr, formatMoney, formatNum, getLocalToday, labelKind } from '../lib/i18n';
import { getScreenDisplayName, useDraftState } from '../lib/navContext';
import {
  BottomSheet,
  Chip,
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
  const [expSource, setExpSource] = useDraftState<'custody' | 'personal' | 'rep_paid'>(ctx, 'custody_exp_source', 'custody');
  const [expItem, setExpItem] = useDraftState(ctx, 'custody_exp_item', 'وقود');
  const [expMemo, setExpMemo] = useDraftState(ctx, 'custody_exp_memo', '');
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
  const [selectedAccCode, setSelectedAccCode] = useDraftState(ctx, 'cash_selected_acc', '1000');
  const [stmtFromDate, setStmtFromDate] = useDraftState(ctx, 'cash_stmt_from', '');
  const [stmtToDate, setStmtToDate] = useDraftState(ctx, 'cash_stmt_to', '');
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
  const [settlementsList, setSettlementsList] = useState<CustodyStatementData['settlements']>([]);
  const [dailyClosesList, setDailyClosesList] = useState<DailyCloseRow[]>([]);
  const [bankReconciliations, setBankReconciliations] = useState<BankReconciliationRow[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Approvals reject reason & mobile disclosure states
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [custodyMoreOpen, setCustodyMoreOpen] = useState(false);
  const [custodySearch, setCustodySearch] = useState('');
  const [custodyKindFilter, setCustodyKindFilter] = useState<'all' | 'cash' | 'goods'>('all');
  const [custodyFilterOpen, setCustodyFilterOpen] = useState(false);
  const [expSourceFilter, setExpSourceFilter] = useState<'all' | 'custody' | 'personal' | 'rep_paid'>('all');
  const [expCatFilter, setExpCatFilter] = useState<string>('all');
  const [expFilterOpen, setExpFilterOpen] = useState(false);
  const [cashSearch, setCashSearch] = useState('');
  const [cashFilterOpen, setCashFilterOpen] = useState(false);
  const [cashMoreOpen, setCashMoreOpen] = useState(false);

  useEffect(() => {
    if (sc === 'ORV-060' || sc === 'ORV-068' || sc === 'ORV-069') {
      apiFetch<{ value: string[] | null }>('/api/kv/expItems')
        .then((d) => {
          if (Array.isArray(d.value) && d.value.length > 0) setExpItemsList(d.value);
        })
        .catch(() => undefined);
    }
  }, [sc]);

  const activeCustody = ctx.custodyList.find((c) => c.repId === selectedRep) || ctx.custodyList[0];
  const effectiveRepId = activeCustody?.repId || selectedRep;

  const loadCustodyDetails = useCallback(async () => {
    if (!['ORV-058', 'ORV-065', 'ORV-066'].includes(sc)) return;
    if (effectiveRepId) {
      apiFetch<CustodyStatementData>(`/api/custody/statement/${encodeURIComponent(effectiveRepId)}`)
        .then((d) => setRepStatement(d))
        .catch(() => undefined);
    }
    apiFetch<{ settlements: CustodyStatementData['settlements'] }>('/api/custody/settlements')
      .then((d) => setSettlementsList(d.settlements || []))
      .catch(() => undefined);
    if (sc === 'ORV-066') {
      apiFetch<{ dailyCloses: DailyCloseRow[] }>('/api/shifts/daily-closes')
        .then((d) => setDailyClosesList(d.dailyCloses || []))
        .catch(() => undefined);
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
    apiFetch<{ reconciliations: BankReconciliationRow[] }>('/api/accounting/bank-reconciliations')
      .then((d) => setBankReconciliations(d.reconciliations || []))
      .catch(() => undefined);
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
      return (
        <div className="space-y-3">
          <ScreenHeader code="ORV-063" lang={ctx.lang} />
          <div className="grid grid-cols-1 gap-2.5">
            {ctx.approvals.map((ap) => (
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
                      placeholder="سبب الرفض (عند الرفض)..."
                      className={`${inputCls} min-h-[44px] py-1 text-xs`}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiFetch(`/api/approvals/${ap.id}/decide`, { method: 'POST', body: JSON.stringify({ decision: 'approved' }) });
                            await ctx.refreshAll();
                            ctx.notify('تم اعتماد الطلب وترحيله', 'ok');
                          } catch (err) {
                            ctx.notify(err instanceof Error ? err.message : 'تعذر اعتماد الطلب', 'err');
                          }
                        }}
                        className={`${btnEmerald} w-full`}
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>اعتماد</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiFetch(`/api/approvals/${ap.id}/decide`, {
                              method: 'POST',
                              body: JSON.stringify({ decision: 'rejected', reason: rejectReasons[ap.id] || '' }),
                            });
                            await ctx.refreshAll();
                            ctx.notify('تم رفض الطلب', 'warn');
                          } catch (err) {
                            ctx.notify(err instanceof Error ? err.message : 'سبب الرفض إلزامي', 'err');
                          }
                        }}
                        className={`${btnDanger} w-full`}
                      >
                        <XCircle className="w-4 h-4" />
                        <span>رفض</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
            {ctx.approvals.length === 0 && (
              <div className={`${cardCls} p-6 text-center text-xs text-[var(--text-muted)]`}>لا توجد طلبات اعتماد مسجلة.</div>
            )}
          </div>
        </div>
      );
    }

    if (sc === 'ORV-059' || sc === 'ORV-061' || sc === 'ORV-064') {
      const kind = sc === 'ORV-059' ? 'custody_reinforce' : 'custody_deliver';
      const canAction = ctx.can(sc, 'add');
      return (
        <div className="space-y-3">
          <ScreenHeader code={sc} lang={ctx.lang} />
          <div className={`${cardCls} max-w-2xl p-4 space-y-3`}>
            <div className="grid grid-cols-1 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المندوب</label>
                <select className={inputCls} value={selectedRep} disabled={Boolean(ctx.user.repId) && !ctx.user.isIndependent} onChange={(e) => setSelectedRep(e.target.value)}>
                  {ctx.custodyList.map((c) => (
                    <option key={c.repId} value={c.repId}>
                      {c.employee.name} (عهدة نقدية: {formatMoney(c.cash, curr, ctx.lang)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المبلغ</label>
                <input type="number" className={`${inputCls} font-mono-num`} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">البيان / المرجع</label>
              <input className={inputCls} value={expMemo} onChange={(e) => setExpMemo(e.target.value)} placeholder="تفاصيل العملية..." />
            </div>
            {canAction ? (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await ctx.postDoc({ kind, repId: selectedRep, amount, memo: expMemo });
                    setAmount(0);
                    setExpMemo('');
                    if (res.pendingApproval) ctx.go('ORV-063');
                    else {
                      ctx.go('ORV-058');
                      const saved = (res as { doc?: DocRow } | null)?.doc;
                      if (saved) openDocShare(saved, null);
                    }
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر الترحيل', 'err');
                  }
                }}
                className={`${btnPrimary} w-full`}
              >
                اعتماد العملية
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
      return (
        <div className="space-y-3">
          <ScreenHeader code="ORV-060" lang={ctx.lang} />
          <div className={`${cardCls} max-w-2xl p-4 space-y-3`}>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1.5">مصدر المصروف (اختيار إلزامي)</label>
              <div className="grid grid-cols-1 gap-2">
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
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المندوب</label>
                <select className={inputCls} value={selectedRep} disabled={Boolean(ctx.user.repId) && !ctx.user.isIndependent} onChange={(e) => setSelectedRep(e.target.value)}>
                  {ctx.custodyList.map((c) => (
                    <option key={c.repId} value={c.repId}>{c.employee.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">بند المصروف</label>
                <select className={inputCls} value={expItem} onChange={(e) => setExpItem(e.target.value)}>
                  {expItemsList.map((x) => (
                    <option key={x} value={x}>{x}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المبلغ</label>
                <input type="number" className={`${inputCls} font-mono-num`} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">ملاحظات</label>
              <input className={inputCls} value={expMemo} onChange={(e) => setExpMemo(e.target.value)} />
            </div>
            {canAdd && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await ctx.postDoc({ kind: 'expense', repId: selectedRep, source: expSource, expenseItem: expItem, amount, memo: expMemo });
                    setAmount(0);
                    setExpMemo('');
                    ctx.go('ORV-058');
                    const saved = (res as { doc?: DocRow } | null)?.doc;
                    if (saved) openDocShare(saved, null);
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر تسجيل المصروف', 'err');
                  }
                }}
                className={`${btnPrimary} w-full`}
              >
                حفظ وترحيل المصروف
              </button>
            )}
          </div>
        </div>
      );
    }

    if (sc === 'ORV-065' || sc === 'ORV-066') {
      const cashDocs = repStatement?.cashDocs || ctx.docs.filter((d) => !effectiveRepId || d.rep_id === effectiveRepId);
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

      return (
        <div className="space-y-3">
          <ScreenHeader
            code={sc}
            lang={ctx.lang}
            actions={
              <div className="flex flex-wrap gap-1.5 no-print">
                {ctx.custodyList.length > 1 && !(Boolean(ctx.user.repId) && !ctx.user.isIndependent) && (
                  <select value={effectiveRepId} onChange={(e) => setSelectedRep(e.target.value)} className={`${inputCls} w-auto`}>
                    {ctx.custodyList.map((c) => (
                      <option key={c.repId} value={c.repId}>{c.employee.name}</option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() =>
                    exportRowsCSV(
                      `orvex-custody-${effectiveRepId || 'statement'}.csv`,
                      ['الرمز', 'التاريخ', 'النوع', 'المصدر', 'الإجمالي', 'المدفوع', 'المتبقي', 'البيان'],
                      cashDocs.map((d) => [d.code, d.date, labelKind(d.kind, ctx.lang), d.source || '', d.total, d.paid, d.remaining, d.memo || '']),
                    )
                  }
                  className={btnSecondary}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>تصدير CSV</span>
                </button>
                <PrintButton />
              </div>
            }
          />

          {sc === 'ORV-066' && (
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

              <div className={`${cardCls} p-3.5 space-y-3`}>
                <div className="border-b border-[var(--border)] pb-2.5">
                  <h2 className="font-bold text-[14px] text-[var(--text)]">تسوية عهدة المندوب وإقفال الفترة</h2>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                    مقارنة النقدية الفعلية ({formatMoney(expectedCash, curr, ctx.lang)}) وبضاعة العهدة ({formatMoney(expectedGoods, curr, ctx.lang)})؛ أي فارق يفتح اعتماداً معلقاً.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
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
                    <input type="number" className={`${inputCls} font-mono-num`} value={settleCashActual} onChange={(e) => setSettleCashActual(Number(e.target.value))} />
                    <div className={`text-[10.5px] font-mono-num mt-1 ${Math.abs(cashVariance) < 0.01 ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>
                      فارق النقد: {formatMoney(cashVariance, curr, ctx.lang)}
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">قيمة البضاعة الفعلية</label>
                    <input type="number" className={`${inputCls} font-mono-num`} value={settleGoodsActual} onChange={(e) => setSettleGoodsActual(Number(e.target.value))} />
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

                {(ctx.can('ORV-066', 'approve') || ctx.can('ORV-058', 'view')) && (
                  <button
                    type="button"
                    disabled={submitting || !effectiveRepId}
                    onClick={async () => {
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
                        ctx.notify(res.message || 'تم تسجيل تسوية العهدة', res.pendingApproval ? 'warn' : 'ok');
                      } catch (err) {
                        ctx.notify(err instanceof Error ? err.message : 'تعذر تنفيذ تسوية العهدة', 'err');
                      } finally {
                        setSubmitting(false);
                      }
                    }}
                    className={`${hasCustodyVariance ? btnDanger : btnPrimary} w-full`}
                  >
                    {hasCustodyVariance ? 'رفع تسوية معلقة للاعتماد' : 'اعتماد تسوية العهدة'}
                  </button>
                )}
              </div>

              <div className={`${cardCls} p-4 space-y-2.5`}>
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
                  <span className="text-xs font-semibold text-[var(--text-muted)]">جرد الإغلاق اليومي للصندوق</span>
                  <span className="text-base font-bold font-mono-num text-[var(--brand)]">{formatMoney(expectedCash, curr, ctx.lang)}</span>
                </div>
                <div className="grid grid-cols-1 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الجرد النقدي الفعلي</label>
                    <input type="number" className={`${inputCls} font-mono-num`} value={dailyActualCash} onChange={(e) => setDailyActualCash(Number(e.target.value))} />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">ملاحظات الإغلاق</label>
                    <input className={inputCls} value={dailyCloseNotes} onChange={(e) => setDailyCloseNotes(e.target.value)} placeholder="مراجعة اليوم..." />
                  </div>
                </div>
                {ctx.can('ORV-066', 'approve') && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={async () => {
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
                    حفظ الإغلاق اليومي
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3">
                <div className={`${listGroupCls} p-3.5 space-y-2`}>
                  <h3 className="font-extrabold text-[15px] text-[var(--text)]">سجل تسويات العهد ({settlementsList.length})</h3>
                  <div className="divide-y divide-[var(--border)]">
                    {settlementsList.map((st) => (
                      <div key={st.id} className="py-2.5 flex items-center justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="text-[14.5px] font-bold text-[var(--text)] truncate">{st.rep_name || st.rep_id}</div>
                          <div className="text-[12.5px] font-medium font-mono-num text-[var(--text-muted)] mt-0.5" dir="ltr">
                            {formatDateAr(st.period_start, ctx.lang)}
                          </div>
                        </div>
                        <div className="text-end shrink-0 space-y-0.5 font-mono-num">
                          <div className={`text-[13px] font-bold ${st.cash_variance !== 0 ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>
                            نقد: {formatMoney(st.cash_variance, curr, ctx.lang)} · بضاعة: {formatMoney(st.goods_variance_val, curr, ctx.lang)}
                          </div>
                          <div className={`text-[12px] font-bold ${st.status === 'settled' ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>
                            {st.status === 'settled' ? 'معتمدة' : 'معلق'}
                          </div>
                        </div>
                      </div>
                    ))}
                    {settlementsList.length === 0 && (
                      <div className="py-4 text-center text-[13.5px] font-medium text-[var(--text-muted)]">لا توجد تسويات مسجلة بعد.</div>
                    )}
                  </div>
                </div>

                <div className={`${listGroupCls} p-3.5 space-y-2`}>
                  <h3 className="font-extrabold text-[15px] text-[var(--text)]">سجل الإغلاقات اليومية ({dailyClosesList.length})</h3>
                  <div className="divide-y divide-[var(--border)]">
                    {dailyClosesList.map((dc) => (
                      <div key={dc.id} className="py-2.5 flex items-center justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="font-mono-num text-[14.5px] font-bold text-[var(--text)]" dir="ltr">{formatDateAr(dc.date, ctx.lang)}</div>
                          <div className="text-[12.5px] font-medium text-[var(--text-muted)] font-mono-num mt-0.5 truncate">
                            المتوقع: {formatMoney(dc.cash_expected, curr, ctx.lang)} · الفعلي: {formatMoney(dc.cash_actual, curr, ctx.lang)}
                          </div>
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
                    {dailyClosesList.length === 0 && (
                      <div className="py-4 text-center text-[13.5px] font-medium text-[var(--text-muted)]">لا توجد إغلاقات يومية مسجلة بعد.</div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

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

          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {cashDocs.map((d) => (
              <div key={d.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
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
            {cashDocs.length === 0 && (
              <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">لا توجد حركات مسجلة لهذا المندوب.</div>
            )}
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
                  {filteredCustodyOps.map((d) => (
                    <div key={d.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[13.5px] font-bold text-[var(--tx)] truncate">
                          <span className="font-mono-num text-[var(--brand)] me-1.5">{d.code}</span>
                          <span>{labelKind(d.kind, ctx.lang)}</span>
                        </div>
                        <div className="text-[12px] font-medium text-[var(--mu)] truncate mt-0.5">
                          <span dir="ltr" className="font-mono-num">{formatDateAr(d.date, ctx.lang)}</span>
                          {d.memo ? ` · ${d.memo}` : ''}
                        </div>
                      </div>
                      <div className="font-mono-num font-extrabold text-[14px] text-[var(--text)] shrink-0">
                        {formatMoney(d.total, curr, ctx.lang)}
                      </div>
                    </div>
                  ))}
                  {filteredCustodyOps.length === 0 && (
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
    const expDocs = ctx.docs.filter((d) => {
      if (d.kind !== 'expense') return false;
      if (expSourceFilter !== 'all' && d.source !== expSourceFilter) return false;
      if (expCatFilter !== 'all' && (d.expense_item || 'مصروف عام') !== expCatFilter) return false;
      const q = expFilter.trim().toLowerCase();
      if (!q) return true;
      return `${d.code} ${d.expense_item || ''} ${d.memo || ''}`.toLowerCase().includes(q);
    });

    if (sc === 'ORV-068') {
      return (
        <div className="space-y-3">
          <ScreenHeader code="ORV-068" lang={ctx.lang} />
          <div className={`${cardCls} p-4 space-y-3`}>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">مصدر المصروف (إلزامي)</label>
              <select className={inputCls} value={expSource} onChange={(e) => setExpSource(e.target.value as typeof expSource)}>
                <option value="custody">{EXPENSE_SOURCE_LABELS.custody.ar}</option>
                <option value="personal">{EXPENSE_SOURCE_LABELS.personal.ar}</option>
                <option value="rep_paid">{EXPENSE_SOURCE_LABELS.rep_paid.ar}</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">البند</label>
                <select className={inputCls} value={expItem} onChange={(e) => setExpItem(e.target.value)}>
                  {expItemsList.map((x) => (
                    <option key={x} value={x}>{x}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">المبلغ</label>
                <input type="number" className={`${inputCls} font-mono-num`} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الوصف</label>
              <input className={inputCls} value={expMemo} onChange={(e) => setExpMemo(e.target.value)} />
            </div>
            {ctx.can('ORV-068', 'add') && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await ctx.postDoc({ kind: 'expense', repId: selectedRep || null, source: expSource, expenseItem: expItem, amount, memo: expMemo });
                      setAmount(0);
                      setExpMemo('');
                      ctx.go('ORV-067');
                      const saved = (res as { doc?: DocRow } | null)?.doc;
                      if (saved) openDocShare(saved, null);
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'فشل الحفظ', 'err');
                    }
                  }}
                  className={`${btnPrimary} w-full`}
                >
                  حفظ المصروف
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
      return (
        <div className="space-y-3">
          <ScreenHeader code="ORV-069" lang={ctx.lang} />
          <div className={`${cardCls} p-4 space-y-3`}>
            {ctx.can('ORV-069', 'add') && (
              <div className="flex gap-2">
                <input className={inputCls} value={newExpItem} onChange={(e) => setNewExpItem(e.target.value)} placeholder="بند مصروف جديد..." />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newExpItem.trim()) return;
                    try {
                      const next = [...expItemsList, newExpItem.trim()];
                      await apiFetch('/api/kv/expItems', { method: 'POST', body: JSON.stringify({ value: next }) });
                      setExpItemsList(next);
                      setNewExpItem('');
                      ctx.notify('تم حفظ بند المصروف', 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ بند المصروف', 'err');
                    }
                  }}
                  className={btnPrimary}
                >
                  إضافة
                </button>
              </div>
            )}
            <ul className="divide-y divide-[var(--border)] text-[13px]">
              {expItemsList.map((it) => (
                <li key={it} className="py-2.5 flex justify-between font-medium text-[var(--text)]">{it}</li>
              ))}
            </ul>
          </div>
        </div>
      );
    }

    const totalExpenses = expDocs.reduce((s, d) => s + d.total, 0);
    const activeExpFilterCount = [expSourceFilter !== 'all', expCatFilter !== 'all'].filter(Boolean).length;
    return (
      <div className="flex-1 min-h-0 flex flex-col gap-2.5" data-testid="expenses-list-view">
        {/* Top Fixed Header: Title, Summary Line, Search + Filter */}
        <div className="shrink-0 space-y-2.5">
          <div className="flex items-start justify-between gap-2 px-0.5">
            <div className="min-w-0 flex-1">
              <h1 className="text-[18px] font-extrabold text-[var(--tx)] leading-tight truncate">
                المصروفات
              </h1>
              <p className="text-[13px] font-semibold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                {expDocs.length} مصروف · {formatMoney(totalExpenses, curr, ctx.lang)}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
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
        </div>

        {/* Independent Scrollable List */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5">
          {expDocs.length === 0 ? (
            <EmptyState text="لا توجد مصروفات مطابقة." />
          ) : (
            <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
              {expDocs.map((d) => (
                <div key={d.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-[15px] text-[var(--text)] truncate">{d.expense_item || 'مصروف عام'}</div>
                    <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 font-mono-num truncate">
                      {d.code} · <span dir="ltr" className="inline-block">{formatDateAr(d.date, ctx.lang)}</span>
                      {d.source ? ` · ${EXPENSE_SOURCE_LABELS[d.source]?.ar}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="font-mono-num font-extrabold text-[14.5px] text-[var(--expense)]">{formatMoney(d.total, curr, ctx.lang)}</div>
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
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Fixed Primary CTA Above Bottom Bar */}
        {ctx.can('ORV-068', 'add') && (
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
          </div>
        </BottomSheet>
      </div>
    );
  }

  // ==================== ORV-071..076 CASH & BANKS ====================
  if (['ORV-071', 'ORV-072', 'ORV-073', 'ORV-074', 'ORV-075', 'ORV-076'].includes(sc)) {
    const cashAccounts = accounts.filter((a) => ['1000', '1005', '1010'].includes(a.code));

    if (sc === 'ORV-072' || sc === 'ORV-073' || sc === 'ORV-074') {
      const isTransfer = sc === 'ORV-074';
      const isPay = sc === 'ORV-073';
      const resolvedFromAcc = fromAcc || cashAccounts[0]?.id || '';
      const transferTargetAccounts = cashAccounts.filter((a) => a.id !== resolvedFromAcc);
      const effectiveToAcc = transferTargetAccounts.some((a) => a.id === toAcc) ? toAcc : '';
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
        selectableCounterAccounts.find((a) => a.code === (isPay ? '6000' : '3000'))?.id || selectableCounterAccounts[0]?.id || '';
      const relevantParties = ctx.parties.filter((p) => (isPay ? p.type === 'supplier' : p.type === 'customer'));

      return (
        <div className="space-y-3">
          <ScreenHeader code={sc} lang={ctx.lang} />
          <div className={`${cardCls} max-w-2xl p-4 space-y-3`}>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">{isTransfer ? 'من حساب' : 'الحساب'}</label>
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
                  <option key={a.id} value={a.id}>{a.code} — {a.name_ar} ({formatMoney(a.balance, curr, ctx.lang)})</option>
                ))}
              </select>
            </div>
            {isTransfer ? (
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">إلى حساب</label>
                <select className={inputCls} value={effectiveToAcc} onChange={(e) => setToAcc(e.target.value)}>
                  <option value="">اختر الحساب المستلم...</option>
                  {transferTargetAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.code} — {a.name_ar} ({formatMoney(a.balance, curr, ctx.lang)})</option>
                  ))}
                </select>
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
                      className={`min-h-[40px] px-3 rounded-[var(--r-sm)] font-semibold cursor-pointer ${voucherCounterMode === 'account' ? 'orvex-pri-grad font-bold' : 'bg-[var(--surface-2)] text-[var(--text-muted)]'}`}
                    >
                      حساب عام
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoucherCounterMode('party')}
                      className={`min-h-[40px] px-3 rounded-[var(--r-sm)] font-semibold cursor-pointer ${voucherCounterMode === 'party' ? 'orvex-pri-grad font-bold' : 'bg-[var(--surface-2)] text-[var(--text-muted)]'}`}
                    >
                      {isPay ? 'مورد' : 'عميل'}
                    </button>
                  </div>
                </div>
                {voucherCounterMode === 'party' ? (
                  <select className={inputCls} value={voucherPartyId} onChange={(e) => setVoucherPartyId(e.target.value)}>
                    <option value="">{isPay ? 'اختر المورد...' : 'اختر العميل...'}</option>
                    {relevantParties.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} ({formatMoney(p.balance, curr, ctx.lang)})</option>
                    ))}
                  </select>
                ) : (
                  <select className={inputCls} value={voucherCounterAcc || defaultCounterId} onChange={(e) => setVoucherCounterAcc(e.target.value)}>
                    {selectableCounterAccounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.code} — {a.name_ar}</option>
                    ))}
                  </select>
                )}
              </div>
            )}
            <div className="grid grid-cols-1 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">المبلغ</label>
                <input type="number" className={`${inputCls} font-mono-num`} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">البيان</label>
                <input className={inputCls} value={expMemo} onChange={(e) => setExpMemo(e.target.value)} />
              </div>
            </div>
            {ctx.can(sc, 'add') && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const chosenFrom = resolvedFromAcc;
                    if (isTransfer && !effectiveToAcc) {
                      ctx.notify('يرجى اختيار الحساب المستلم المختلف عن الحساب المحول منه', 'warn');
                      return;
                    }
                    const chosenAccObj = cashAccounts.find((a) => a.id === chosenFrom);
                    const payMethod = chosenAccObj?.code === '1010' ? 'bank' : 'cash';
                    const chosenPartyId = !isTransfer && voucherCounterMode === 'party' ? voucherPartyId || null : null;
                    const res = await ctx.postDoc({
                      kind: isTransfer ? 'transfer' : isPay ? 'payment' : 'receipt',
                      accountId: chosenFrom,
                      payMethod,
                      partyId: chosenPartyId,
                      toAccountId: isTransfer ? effectiveToAcc : voucherCounterMode === 'account' ? voucherCounterAcc || defaultCounterId : null,
                      amount,
                      memo: expMemo,
                    });
                    setAmount(0);
                    setExpMemo('');
                    setVoucherPartyId('');
                    ctx.go('ORV-071');
                    const saved = (res as { doc?: DocRow } | null)?.doc;
                    if (saved) {
                      const matchedParty = chosenPartyId ? ctx.parties.find((p) => p.id === chosenPartyId) || null : null;
                      openDocShare(saved, matchedParty);
                    }
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر الترحيل', 'err');
                  }
                }}
                className={`${btnPrimary} w-full`}
              >
                اعتماد وترحيل
              </button>
            )}
          </div>
        </div>
      );
    }

    if (sc === 'ORV-076') {
      const bankBal = cashAccounts.find((a) => a.code === '1010')?.balance || 0;
      const diff = Math.round((bankStmtBal - bankBal) * 100) / 100;
      return (
        <div className="space-y-3">
          <ScreenHeader code="ORV-076" lang={ctx.lang} actions={<PrintButton />} />
          <div className="space-y-3">
            <div className={`${cardCls} p-4 space-y-3`}>
              <div className="flex items-center justify-between text-xs p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <span className="text-[var(--text-muted)]">رصيد البنك بالنظام (1010)</span>
                <span className="font-mono-num font-bold text-[var(--text)]">{formatMoney(bankBal, curr, ctx.lang)}</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">تاريخ كشف الحساب</label>
                  <input type="date" className={`${inputCls} font-mono-num`} value={bankStmtDate} onChange={(e) => setBankStmtDate(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">رصيد كشف البنك الفعلي</label>
                  <input type="number" className={`${inputCls} font-mono-num`} value={bankStmtBal} onChange={(e) => setBankStmtBal(Number(e.target.value))} />
                </div>
              </div>
              <div className="flex items-center justify-between text-xs p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <span className="text-[var(--text-muted)]">فرق المطابقة</span>
                <span className={`font-mono-num font-bold ${diff === 0 ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>{formatMoney(diff, curr, ctx.lang)}</span>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">توثيق سبب الفرق / التسوية</label>
                <input className={inputCls} value={reconcileNote} onChange={(e) => setReconcileNote(e.target.value)} placeholder="عمولات بنكية / شيكات تحت التحصيل" />
              </div>
              {ctx.can('ORV-076', 'approve') && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={async () => {
                    setSubmitting(true);
                    try {
                      await apiFetch('/api/accounting/bank-reconcile', {
                        method: 'POST',
                        body: JSON.stringify({
                          bankAccountCode: '1010',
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
                  className={`${btnPrimary} w-full`}
                >
                  اعتماد التسوية البنكية
                </button>
              )}
            </div>

            <div className={`${listGroupCls} p-3.5 space-y-2.5`}>
              <h3 className="font-extrabold text-[15px] text-[var(--text)]">سجل محاضر التسوية البنكية ({bankReconciliations.length})</h3>
              <div className="divide-y divide-[var(--border)]">
                {bankReconciliations.map((rec) => (
                  <div key={rec.id} className="py-2.5 flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="font-mono-num text-[14.5px] font-bold text-[var(--text)]" dir="ltr">{formatDateAr(rec.statement_date, ctx.lang)}</div>
                      <div className="text-[12.5px] font-medium font-mono-num text-[var(--text-muted)] mt-0.5 truncate">
                        الكشف: {formatMoney(rec.statement_balance, curr, ctx.lang)} · النظام: {formatMoney(rec.book_balance, curr, ctx.lang)}
                      </div>
                      {rec.notes && <div className="text-[12.5px] text-[var(--text-muted)] mt-0.5 truncate">{rec.notes}</div>}
                    </div>
                    <div className="text-end shrink-0">
                      <div className={`text-[14px] font-extrabold font-mono-num ${Math.abs(rec.difference) < 0.01 ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>
                        {formatMoney(rec.difference, curr, ctx.lang)}
                      </div>
                      <div className={`text-[12px] font-bold mt-0.5 ${Math.abs(rec.difference) < 0.01 ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>
                        {rec.status === 'reconciled' ? 'مطابق' : 'فارق موثق'}
                      </div>
                    </div>
                  </div>
                ))}
                {bankReconciliations.length === 0 && (
                  <div className="py-5 text-center text-[14px] font-medium text-[var(--text-muted)]">لا توجد تسويات بنكية مسجلة بعد.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    }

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
              .filter((l) => l.acc.endsWith(`-${targetCode}`))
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
      const filteredStatementRows: Array<{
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
        filteredStatementRows.push({ ...row, balance: running });
      }

      const periodDebit = Math.round(filteredStatementRows.reduce((s, r) => s + r.debit, 0) * 100) / 100;
      const periodCredit = Math.round(filteredStatementRows.reduce((s, r) => s + r.credit, 0) * 100) / 100;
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
                  onClick={() =>
                    exportRowsCSV(
                      `orvex-statement-${targetCode}.csv`,
                      ['التاريخ', 'المستند', 'النوع', 'البيان', 'مدين', 'دائن', 'الرصيد المتراكم'],
                      statementDisplay.map((r) => [r.date, r.code, labelKind(r.kind, ctx.lang), r.memo, r.debit, r.credit, r.balance]),
                    )
                  }
                  className={btnSecondary}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>تصدير CSV</span>
                </button>
                <PrintButton />
              </div>
            }
          />

          <div className={`${cardCls} p-3.5 no-print`}>
            <div className="grid grid-cols-2 gap-2.5 items-end">
              <div className="col-span-2">
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الحساب المالي</label>
                <select value={targetCode} onChange={(e) => setSelectedAccCode(e.target.value)} className={inputCls}>
                  {accounts.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} — {a.name_ar} ({formatMoney(a.balance, curr, ctx.lang)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">من تاريخ</label>
                <input type="date" className={`${inputCls} font-mono-num`} value={stmtFromDate} onChange={(e) => setStmtFromDate(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">إلى تاريخ</label>
                <input type="date" className={`${inputCls} font-mono-num`} value={stmtToDate} onChange={(e) => setStmtToDate(e.target.value)} />
              </div>
            </div>
            {(stmtFromDate || stmtToDate) && (
              <button
                type="button"
                onClick={() => {
                  setStmtFromDate('');
                  setStmtToDate('');
                }}
                className={`${btnSecondary} mt-2.5 text-xs`}
              >
                مسح فلتر التاريخ
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className={`${cardCls} p-3`}>
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">رصيد أول الفترة</div>
              <div className="font-extrabold text-[16px] font-mono-num mt-0.5 text-[var(--text)]">{formatMoney(openingBal, curr, ctx.lang)}</div>
            </div>
            <div className={`${cardCls} p-3`}>
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">إجمالي المدين (وارد)</div>
              <div className="font-extrabold text-[16px] font-mono-num mt-0.5 text-[var(--income)]">{formatMoney(periodDebit, curr, ctx.lang)}</div>
            </div>
            <div className={`${cardCls} p-3`}>
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">إجمالي الدائن (صادر)</div>
              <div className="font-extrabold text-[16px] font-mono-num mt-0.5 text-[var(--expense)]">{formatMoney(periodCredit, curr, ctx.lang)}</div>
            </div>
            <div className={`${cardCls} p-3`}>
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">الرصيد الختامي</div>
              <div className="font-extrabold text-[16px] font-mono-num mt-0.5 text-[var(--brand)]">{formatMoney(closingBal, curr, ctx.lang)}</div>
            </div>
          </div>

          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {statementDisplay.map((r) => (
              <div key={r.key} className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="text-[14.5px] font-bold text-[var(--text)] leading-snug truncate">{r.memo || labelKind(r.kind, ctx.lang)}</div>
                  <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 font-mono-num truncate">
                    {r.code} · {labelKind(r.kind, ctx.lang)} · <span dir="ltr">{formatDateAr(r.date, ctx.lang)}</span>
                  </div>
                </div>
                <div className="text-end shrink-0 font-mono-num">
                  <div className={`text-[14px] font-extrabold ${r.debit > 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                    {r.debit > 0 ? `+${formatNum(r.debit)}` : `-${formatNum(r.credit)}`}
                  </div>
                  <div className="text-[12.5px] font-semibold text-[var(--brand)] mt-0.5">
                    {formatMoney(r.balance, curr, ctx.lang)}
                  </div>
                </div>
              </div>
            ))}
            {statementDisplay.length === 0 && (
              <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">لا توجد حركات مطابقة في هذا النطاق.</div>
            )}
          </div>
        </div>
      );
    }

    const cashQ = cashSearch.trim().toLowerCase();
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
          .filter((l) => l.acc?.endsWith(`-${selectedAccCode}`))
          .map((l, idx) => ({ key: `${j.id}-${idx}`, date: j.date, code: j.doc_code, memo: j.memo, debit: l.debit, credit: l.credit }));
      })
      .filter((r) => !cashQ || `${r.code || ''} ${r.memo || ''}`.toLowerCase().includes(cashQ))
      .slice(0, 60);

    const totalCashBank = cashAccounts.reduce((s, a) => s + Number(a.balance || 0), 0);
    const activeAccObj = accounts.find((a) => a.code === selectedAccCode) || cashAccounts[0];
    const cashPrimaryTarget = ctx.can('ORV-074', 'add')
      ? { code: 'ORV-074', label: 'تحويل بين الحسابات' }
      : ctx.can('ORV-072', 'add')
        ? { code: 'ORV-072', label: 'سند قبض صندوق' }
        : ctx.can('ORV-073', 'add')
          ? { code: 'ORV-073', label: 'سند صرف صندوق' }
          : null;

    return (
      <div className="flex-1 min-h-0 flex flex-col gap-2.5" data-testid="cashboxes-list-view">
        {/* Top Fixed Header: Title, Summary Line, Search + Filter */}
        <div className="shrink-0 space-y-2.5">
          <div className="flex items-start justify-between gap-2 px-0.5">
            <div className="min-w-0 flex-1">
              <h1 className="text-[18px] font-extrabold text-[var(--tx)] leading-tight truncate">
                الصندوق والبنوك
              </h1>
              <p className="text-[13px] font-semibold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                {cashAccounts.length} حساب · الإجمالي {formatMoney(totalCashBank, curr, ctx.lang)}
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

        {/* Independent Scrollable List */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5 space-y-2.5">
          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {cashAccounts.map((a) => {
              const active = selectedAccCode === a.code;
              return (
                <div
                  key={a.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedAccCode(a.code)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedAccCode(a.code);
                    }
                  }}
                  className={`px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                    active ? 'bg-[var(--primary-soft)]/35' : 'hover:bg-[var(--surface-2)]/40'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-muted)]">
                      <Wallet className="w-3.5 h-3.5 text-[var(--brand)] shrink-0" />
                      <span className="font-mono-num">{a.code}</span>
                      {active && <span className="text-[var(--brand)] font-bold">· محدد</span>}
                    </div>
                    <div className="font-bold text-[15px] mt-0.5 text-[var(--text)] truncate">{a.name_ar}</div>
                  </div>
                  <div className="text-[15.5px] font-extrabold font-mono-num text-[var(--brand)] shrink-0">
                    {formatMoney(a.balance, curr, ctx.lang)}
                  </div>
                </div>
              );
            })}
          </div>

          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            <div className="px-3.5 py-2 bg-[var(--surface-2)]/60 flex items-center justify-between gap-2">
              <span className="text-[12px] font-extrabold text-[var(--mu)]">
                حركات الحساب ({selectedAccCode}) · {ledgerRows.length}
              </span>
              {ctx.can('ORV-075', 'view') && (
                <button type="button" onClick={() => ctx.go('ORV-075')} className="text-[12px] font-bold text-[var(--brand)] cursor-pointer">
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
              <div className="py-5 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                لا توجد حركات مطابقة على هذا الحساب.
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
              <label className="block text-[12px] font-bold text-[var(--mu)] mb-1.5">الحساب</label>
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
                <span>سند صرف صندوق</span>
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
