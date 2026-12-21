import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Package, Plus, Repeat, Search, ShieldCheck, Wallet, XCircle } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import { EXPENSE_SOURCE_LABELS, exportRowsCSV, formatDateAr, formatMoney, formatNum, labelKind } from '../lib/i18n';
import { useDraftState } from '../lib/navContext';
import {
  Chip,
  EyeMetricCard,
  PrintButton,
  ScreenHeader,
  SectionTabs,
  ToggleSwitch,
  btnDanger,
  btnEmerald,
  btnPrimary,
  btnSecondary,
  cardCls,
  inputCls,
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
  const [bankStmtDate, setBankStmtDate] = useDraftState(ctx, 'bank_stmt_date', new Date().toISOString().slice(0, 10));
  const [reconcileNote, setReconcileNote] = useDraftState(ctx, 'bank_reconcile_note', '');
  const [dailyActualCash, setDailyActualCash] = useDraftState(ctx, 'custody_daily_actual', 0);
  const [settleCashActual, setSettleCashActual] = useDraftState(ctx, 'custody_settle_cash_actual', 0);
  const [settleGoodsActual, setSettleGoodsActual] = useDraftState(ctx, 'custody_settle_goods_actual', 0);
  const [settlePeriodStart, setSettlePeriodStart] = useDraftState(ctx, 'custody_settle_start', new Date().toISOString().slice(0, 10));
  const [settlePeriodEnd, setSettlePeriodEnd] = useDraftState(ctx, 'custody_settle_end', new Date().toISOString().slice(0, 10));
  const [settleNotes, setSettleNotes] = useDraftState(ctx, 'custody_settle_notes', '');
  const [deliverToCashier, setDeliverToCashier] = useState(false);
  const [dailyCloseNotes, setDailyCloseNotes] = useDraftState(ctx, 'daily_close_notes', '');

  // Live backend statement & history state
  const [repStatement, setRepStatement] = useState<CustodyStatementData | null>(null);
  const [settlementsList, setSettlementsList] = useState<CustodyStatementData['settlements']>([]);
  const [dailyClosesList, setDailyClosesList] = useState<DailyCloseRow[]>([]);
  const [bankReconciliations, setBankReconciliations] = useState<BankReconciliationRow[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Approvals reject reason
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});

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

  // ==================== ORV-058..066 CUSTODY & APPROVALS ====================
  if (['ORV-058', 'ORV-059', 'ORV-060', 'ORV-061', 'ORV-063', 'ORV-064', 'ORV-065', 'ORV-066'].includes(sc)) {
    const pendingApprovals = ctx.approvals.filter((a) => a.status === 'pending').length;
    const custodyTabs = [
      { id: 'ORV-058', label: ctx.lang === 'ar' ? 'رصيد العهدة' : 'Custody Balances' },
      ctx.can('ORV-062', 'add') ? { id: 'ORV-062', label: ctx.lang === 'ar' ? 'تحميل بضاعة' : 'Goods Load' } : null,
      ctx.can('ORV-063', 'view') ? { id: 'ORV-063', label: ctx.lang === 'ar' ? 'الاعتمادات' : 'Approvals', count: pendingApprovals } : null,
      ctx.can('ORV-065', 'view') ? { id: 'ORV-065', label: ctx.lang === 'ar' ? 'حركة العهدة' : 'Ledger' } : null,
    ].filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (sc === 'ORV-063') {
      return (
        <div className="space-y-3">
          <ScreenHeader code="ORV-063" lang={ctx.lang} />
          <SectionTabs tabs={custodyTabs} activeId={sc} onSelect={(id) => ctx.go(id)} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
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
              <div className={`${cardCls} md:col-span-2 p-6 text-center text-xs text-[var(--text-muted)]`}>لا توجد طلبات اعتماد مسجلة.</div>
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
          <SectionTabs tabs={custodyTabs} activeId={sc === 'ORV-064' ? 'ORV-061' : sc} onSelect={(id) => ctx.go(id)} />
          <div className={`${cardCls} max-w-2xl p-4 space-y-3`}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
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
                    else ctx.go('ORV-058');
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
          <SectionTabs tabs={custodyTabs} activeId="ORV-060" onSelect={(id) => ctx.go(id)} />
          <div className={`${cardCls} max-w-2xl p-4 space-y-3`}>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1.5">مصدر المصروف (اختيار إلزامي)</label>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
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
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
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
                    await ctx.postDoc({ kind: 'expense', repId: selectedRep, source: expSource, expenseItem: expItem, amount, memo: expMemo });
                    setAmount(0);
                    setExpMemo('');
                    ctx.go('ORV-058');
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
          <SectionTabs tabs={custodyTabs} activeId={sc} onSelect={(id) => ctx.go(id)} />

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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                            date: new Date().toISOString().slice(0, 10),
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

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div className={`${cardCls} p-4 space-y-2`}>
                  <h3 className="font-bold text-[13px] text-[var(--text)]">سجل تسويات العهد ({settlementsList.length})</h3>
                  <div className="divide-y divide-[var(--border)]">
                    {settlementsList.map((st) => (
                      <div key={st.id} className="py-2.5 flex items-start justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-bold text-[var(--text)]">{st.rep_name || st.rep_id}</div>
                          <div className="text-[11px] font-mono-num text-[var(--text-muted)]" dir="ltr">
                            {formatDateAr(st.period_start, ctx.lang)}
                          </div>
                        </div>
                        <div className="text-end shrink-0 space-y-0.5 font-mono-num text-[11px]">
                          <div className={st.cash_variance !== 0 ? 'text-[var(--warning)] font-bold' : 'text-[var(--text-muted)]'}>
                            نقد: {formatMoney(st.cash_variance, curr, ctx.lang)} · بضاعة: {formatMoney(st.goods_variance_val, curr, ctx.lang)}
                          </div>
                          <Chip tone={st.status === 'settled' ? 'income' : 'warning'} label={st.status === 'settled' ? 'معتمدة' : 'معلق'} />
                        </div>
                      </div>
                    ))}
                    {settlementsList.length === 0 && (
                      <div className="py-3 text-center text-xs text-[var(--text-muted)]">لا توجد تسويات مسجلة بعد.</div>
                    )}
                  </div>
                </div>

                <div className={`${cardCls} p-4 space-y-2`}>
                  <h3 className="font-bold text-[13px] text-[var(--text)]">سجل الإغلاقات اليومية ({dailyClosesList.length})</h3>
                  <div className="divide-y divide-[var(--border)]">
                    {dailyClosesList.map((dc) => (
                      <div key={dc.id} className="py-2.5 flex items-start justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-mono-num font-bold text-[var(--text)]" dir="ltr">{formatDateAr(dc.date, ctx.lang)}</div>
                          <div className="text-[11px] text-[var(--text-muted)] font-mono-num mt-0.5">
                            المتوقع: {formatMoney(dc.cash_expected, curr, ctx.lang)} · الفعلي: {formatMoney(dc.cash_actual, curr, ctx.lang)}
                          </div>
                        </div>
                        <div className="text-end shrink-0 space-y-0.5">
                          <div className={`font-mono-num font-bold ${dc.cash_variance !== 0 ? 'text-[var(--warning)]' : 'text-[var(--income)]'}`}>
                            {formatMoney(dc.cash_variance, curr, ctx.lang)}
                          </div>
                          <Chip tone={dc.status === 'closed' ? 'income' : 'warning'} label={dc.status === 'closed' ? 'مغلق' : 'فارق'} />
                        </div>
                      </div>
                    ))}
                    {dailyClosesList.length === 0 && (
                      <div className="py-3 text-center text-xs text-[var(--text-muted)]">لا توجد إغلاقات يومية مسجلة بعد.</div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {custodyGoodsStock.length > 0 && (
            <div className={`${cardCls} p-4 space-y-2.5`}>
              <h3 className="font-bold text-[13px] flex items-center gap-2 text-[var(--text)]">
                <Package className="w-4 h-4 text-[var(--brand)]" />
                <span>أرصدة البضاعة الحالية في عهدة المندوب ({custodyGoodsStock.length})</span>
              </h3>
              <div className="hidden md:block orvex-table-wrap">
                <table className="orvex-table">
                  <thead>
                    <tr>
                      <th>الصنف</th>
                      <th>الرمز</th>
                      <th>الكمية المتبقية</th>
                      <th className="text-end">القيمة بالتكلفة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {custodyGoodsStock.map((g, idx) => (
                      <tr key={idx}>
                        <td className="font-bold text-[var(--text)]">{g.itemName}</td>
                        <td className="font-mono-num text-[var(--text-muted)]">{g.sku}</td>
                        <td className="font-mono-num font-bold text-[var(--income)]">{formatNum(g.qty)}</td>
                        <td className="text-end font-mono-num font-bold text-[var(--text)]">{formatMoney(g.value, curr, ctx.lang)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="md:hidden divide-y divide-[var(--border)]">
                {custodyGoodsStock.map((g, idx) => (
                  <div key={idx} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text)]">{g.itemName}</div>
                      <div className="font-mono-num text-[11px] text-[var(--text-muted)]">{g.sku}</div>
                    </div>
                    <div className="text-end shrink-0 font-mono-num">
                      <div className="font-bold text-[var(--income)]">الكمية: {formatNum(g.qty)}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{formatMoney(g.value, curr, ctx.lang)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Desktop Financial Ledger Table */}
          <div className="hidden md:block orvex-table-wrap">
            <table className="orvex-table">
              <thead>
                <tr>
                  <th>المرجع</th>
                  <th>النوع</th>
                  <th>التاريخ</th>
                  <th>المصدر / البيان</th>
                  <th className="text-end">المبلغ</th>
                </tr>
              </thead>
              <tbody>
                {cashDocs.map((d) => (
                  <tr key={d.id}>
                    <td className="font-mono-num font-bold text-[var(--brand)]">{d.code}</td>
                    <td><Chip tone="brand" label={labelKind(d.kind, ctx.lang)} /></td>
                    <td dir="ltr" className="font-mono-num text-[var(--text-muted)]">{formatDateAr(d.date, ctx.lang)}</td>
                    <td className="text-[var(--text)]">{d.source ? EXPENSE_SOURCE_LABELS[d.source]?.ar || d.source : d.memo || '—'}</td>
                    <td className="text-end font-mono-num font-bold text-[var(--text)]">{formatMoney(d.total, curr, ctx.lang)}</td>
                  </tr>
                ))}
                {cashDocs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center text-xs text-[var(--text-muted)] py-6">لا توجد حركات مسجلة لهذا المندوب.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="md:hidden space-y-2">
            {cashDocs.map((d) => (
              <div key={d.id} className={`${cardCls} p-3 flex items-start justify-between gap-3`}>
                <div className="min-w-0">
                  <div className="font-mono-num font-bold text-[13px] text-[var(--brand)]">{d.code}</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    {labelKind(d.kind, ctx.lang)} · <span dir="ltr" className="inline-block">{formatDateAr(d.date, ctx.lang)}</span>
                  </div>
                  {(d.source || d.memo) && (
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {d.source ? EXPENSE_SOURCE_LABELS[d.source]?.ar || d.source : d.memo}
                    </div>
                  )}
                </div>
                <div className="text-end font-mono-num font-bold text-[13px] text-[var(--text)] shrink-0">
                  {formatMoney(d.total, curr, ctx.lang)}
                </div>
              </div>
            ))}
            {cashDocs.length === 0 && (
              <div className={`${cardCls} p-5 text-center text-xs text-[var(--text-muted)]`}>لا توجد حركات مسجلة لهذا المندوب.</div>
            )}
          </div>
        </div>
      );
    }

    // ORV-058 Custody 4-Balance Detail + Independent Custody Statement Summary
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

    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-058"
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
              {ctx.can('ORV-059', 'add') && (
                <button type="button" onClick={() => ctx.go('ORV-059')} className={btnPrimary}>تعزيز عهدة</button>
              )}
              {ctx.can('ORV-060', 'add') && (
                <button type="button" onClick={() => ctx.go('ORV-060')} className={btnSecondary}>مصروف عهدة</button>
              )}
              {ctx.can('ORV-061', 'add') && (
                <button type="button" onClick={() => ctx.go('ORV-061')} className={btnSecondary}>تسليم للإدارة</button>
              )}
              {ctx.can('ORV-066', 'view') && (
                <button type="button" onClick={() => ctx.go('ORV-066')} className={btnEmerald}>تسوية وإقفال العهدة</button>
              )}
              <PrintButton />
            </div>
          }
        />
        <SectionTabs tabs={custodyTabs} activeId="ORV-058" onSelect={(id) => ctx.go(id)} />

        {activeCustody ? (
          <>
            {/* Clear 3-part Custody Equation Banner */}
            <div className={`${cardCls} p-4 bg-gradient-to-l from-[var(--primary-soft)]/50 to-[var(--card)] border-[var(--brand)]/25 space-y-2.5`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[var(--text)]">
                  <ShieldCheck className="w-4 h-4 text-[var(--brand)] shrink-0" />
                  <span>ملخص معادلة العهدة النقدية — {activeCustody.employee.name}</span>
                </div>
                <span className="text-[11px] text-[var(--text-muted)]">الاستلام - المصروف والتسليم = المتبقي في الذمة</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="p-3 rounded-[var(--r-tile)] bg-[var(--card)] border border-[var(--border)]">
                  <div className="text-[11px] text-[var(--text-muted)]">1. ما استلمه المندوب (تعزيزات + تحصيل)</div>
                  <div className="font-mono-num font-bold text-[15px] text-[var(--income)] mt-1">
                    {formatMoney(activeCustody.reinforcements + activeCustody.collectedTotal, curr, ctx.lang)}
                  </div>
                </div>
                <div className="p-3 rounded-[var(--r-tile)] bg-[var(--card)] border border-[var(--border)]">
                  <div className="text-[11px] text-[var(--text-muted)]">2. ما صرفه أو سلّمه للإدارة</div>
                  <div className="font-mono-num font-bold text-[15px] text-[var(--expense)] mt-1">
                    {formatMoney(activeCustody.expenses + activeCustody.deliveries, curr, ctx.lang)}
                  </div>
                </div>
                <div className="p-3 rounded-[var(--r-tile)] bg-[var(--primary-soft)] border border-[var(--brand)]/30">
                  <div className="text-[11px] font-semibold text-[var(--brand)]">3. المتبقي عليه حالياً (العهدة النقدية)</div>
                  <div className="font-mono-num font-bold text-[16px] text-[var(--brand)] mt-1">
                    {formatMoney(activeCustody.cash, curr, ctx.lang)}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <EyeMetricCard label="1. العهدة النقدية (1005)" value={formatMoney(activeCustody.cash, curr, ctx.lang)} sub="معزولة تماماً عن الصندوق الرئيسي" tone="indigo" masked={!!masked.c} onToggleMask={() => toggleMask('c')} />
              <EyeMetricCard label="2. عهدة البضاعة بالتكلفة (1260)" value={formatMoney(activeCustody.goods, curr, ctx.lang)} sub="محملة في سيارة/مخزن المندوب" tone="emerald" masked={!!masked.g} onToggleMask={() => toggleMask('g')} />
              <EyeMetricCard label="3. ذمم فواتير المندوب" value={formatMoney(activeCustody.ar, curr, ctx.lang)} sub="المبيع الآجل مطروحاً منه التحصيل والمرتجع" tone="amber" masked={!!masked.a} onToggleMask={() => toggleMask('a')} />
              <EyeMetricCard label="4. مستحقات للمندوب (2150)" value={formatMoney(activeCustody.owedToRep, curr, ctx.lang)} sub="مصروفات دفعها المندوب من جيبه" tone="rose" masked={!!masked.o} onToggleMask={() => toggleMask('o')} />
            </div>

            <div className={`${cardCls} p-4 space-y-2.5`}>
              <h2 className="font-bold text-[13px] flex items-center gap-2 text-[var(--text)]">
                <ShieldCheck className="w-4 h-4 text-[var(--income)] shrink-0" />
                <span>تفصيل معادلة التحقق للعهدة النقدية — {activeCustody.employee.name}</span>
              </h2>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="text-[11px] text-[var(--text-muted)]">(+) تعزيزات العهدة</div>
                  <div className="font-mono-num font-bold mt-1 text-[var(--text)]">{formatMoney(activeCustody.reinforcements, curr, ctx.lang)}</div>
                </div>
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="text-[11px] text-[var(--text-muted)]">(+) المقبوضات والتحصيل</div>
                  <div className="font-mono-num font-bold mt-1 text-[var(--income)]">{formatMoney(activeCustody.collectedTotal, curr, ctx.lang)}</div>
                </div>
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="text-[11px] text-[var(--text-muted)]">(-) مصروفات من العهدة</div>
                  <div className="font-mono-num font-bold mt-1 text-[var(--expense)]">{formatMoney(activeCustody.expenses, curr, ctx.lang)}</div>
                </div>
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="text-[11px] text-[var(--text-muted)]">(-) المسلم للإدارة</div>
                  <div className="font-mono-num font-bold mt-1 text-[var(--text)]">{formatMoney(activeCustody.deliveries, curr, ctx.lang)}</div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className={`${cardCls} p-4 space-y-2.5`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold text-[13px] text-[var(--text)]">أصناف بضاعة العهدة ({goodsCustodyItems.length})</h3>
                  <button type="button" onClick={() => ctx.go('ORV-065')} className="text-xs font-semibold text-[var(--brand)] hover:underline active:underline cursor-pointer">
                    كشف الحركة الكامل
                  </button>
                </div>
                <div className="divide-y divide-[var(--border)]">
                  {goodsCustodyItems.map((g, i) => (
                    <div key={i} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="font-medium text-[var(--text)] truncate">{g.name}</div>
                      <div className="flex items-center gap-3 shrink-0 font-mono-num">
                        <span className="font-bold text-[var(--income)]">{formatNum(g.qty)}</span>
                        <span className="text-[var(--text-muted)]">{formatMoney(g.value, curr, ctx.lang)}</span>
                      </div>
                    </div>
                  ))}
                  {goodsCustodyItems.length === 0 && (
                    <div className="py-4 text-center text-xs text-[var(--text-muted)]">لا توجد بضاعة محملة حالياً في عهدة هذا المندوب.</div>
                  )}
                </div>
              </div>

              <div className={`${cardCls} p-4 space-y-2.5`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold text-[13px] text-[var(--text)]">أحدث عمليات العهدة ({(repStatement?.cashDocs || []).length})</h3>
                  {ctx.can('ORV-065', 'view') && (
                    <button type="button" onClick={() => ctx.go('ORV-065')} className="text-xs font-semibold text-[var(--brand)] hover:underline active:underline cursor-pointer">
                      عرض الكل
                    </button>
                  )}
                </div>
                <div className="divide-y divide-[var(--border)]">
                  {(repStatement?.cashDocs || []).slice(0, 8).map((d) => (
                    <div key={d.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-mono-num font-bold text-[var(--brand)] me-1.5">{d.code}</span>
                        <span className="text-[var(--text)]">{labelKind(d.kind, ctx.lang)}</span>
                      </div>
                      <div className="font-mono-num font-bold text-[var(--text)] shrink-0">{formatMoney(d.total, curr, ctx.lang)}</div>
                    </div>
                  ))}
                  {(repStatement?.cashDocs || []).length === 0 && (
                    <div className="py-4 text-center text-xs text-[var(--text-muted)]">لا توجد حركات عهدة مسجلة بعد.</div>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className={`${cardCls} p-5 text-center text-xs text-[var(--text-muted)]`}>لا توجد سجلات مناديب حالياً.</div>
        )}
      </div>
    );
  }

  // ==================== ORV-067..070 EXPENSES ====================
  if (['ORV-067', 'ORV-068', 'ORV-069', 'ORV-070'].includes(sc)) {
    const expDocs = ctx.docs.filter((d) => {
      if (d.kind !== 'expense') return false;
      const q = expFilter.trim().toLowerCase();
      if (!q) return true;
      return `${d.code} ${d.expense_item || ''} ${d.memo || ''}`.toLowerCase().includes(q);
    });
    const expTabs = [
      { id: 'ORV-067', label: ctx.lang === 'ar' ? 'سجل المصروفات' : 'Expenses', count: expDocs.length },
      ctx.can('ORV-069', 'view') ? { id: 'ORV-069', label: ctx.lang === 'ar' ? 'بنود المصروفات' : 'Categories' } : null,
    ].filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (sc === 'ORV-068') {
      return (
        <div className="space-y-3">
          <ScreenHeader code="ORV-068" lang={ctx.lang} />
          <SectionTabs tabs={expTabs} activeId="ORV-068" onSelect={(id) => ctx.go(id)} />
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
                      await ctx.postDoc({ kind: 'expense', repId: selectedRep || null, source: expSource, expenseItem: expItem, amount, memo: expMemo });
                      setAmount(0);
                      setExpMemo('');
                      ctx.go('ORV-067');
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
          <SectionTabs tabs={expTabs} activeId="ORV-069" onSelect={(id) => ctx.go(id)} />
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
    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            ctx.can('ORV-068', 'add') && (
              <button type="button" onClick={() => ctx.go('ORV-068')} className={btnPrimary}>
                <Plus className="w-4 h-4" />
                <span>إضافة مصروف</span>
              </button>
            )
          }
        />
        <SectionTabs tabs={expTabs} activeId="ORV-067" onSelect={(id) => ctx.go(id)} />

        <div className={`${cardCls} p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3`}>
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
            <input
              value={expFilter}
              onChange={(e) => setExpFilter(e.target.value)}
              placeholder="بحث برمز المصروف أو البند..."
              className={`${inputCls} ps-10`}
            />
          </div>
          <div className="flex items-center justify-between md:justify-end gap-3 text-xs text-[var(--text-muted)] px-1">
            <span>إجمالي المصروفات الظاهرة ({expDocs.length})</span>
            <strong className="font-mono-num text-sm text-[var(--expense)]">{formatMoney(totalExpenses, curr, ctx.lang)}</strong>
          </div>
        </div>

        {/* Desktop Expenses Table */}
        <div className="hidden md:block orvex-table-wrap">
          <table className="orvex-table">
            <thead>
              <tr>
                <th>المرجع</th>
                <th>بند المصروف</th>
                <th>مصدر الصرف</th>
                <th>التاريخ</th>
                <th className="text-end">المبلغ</th>
                {ctx.can('ORV-147', 'add') && <th className="text-end">التكرار</th>}
              </tr>
            </thead>
            <tbody>
              {expDocs.map((d) => (
                <tr key={d.id}>
                  <td className="font-mono-num font-bold text-[var(--brand)]">{d.code}</td>
                  <td className="font-bold text-[var(--text)]">{d.expense_item || 'مصروف عام'}</td>
                  <td className="text-[var(--text-muted)]">{d.source ? EXPENSE_SOURCE_LABELS[d.source]?.ar : '—'}</td>
                  <td dir="ltr" className="font-mono-num text-[var(--text-muted)]">{formatDateAr(d.date, ctx.lang)}</td>
                  <td className="text-end font-mono-num font-bold text-[var(--expense)]">{formatMoney(d.total, curr, ctx.lang)}</td>
                  {ctx.can('ORV-147', 'add') && (
                    <td className="text-end">
                      <button
                        type="button"
                        onClick={() =>
                          ctx.go('ORV-147', {
                            prefillKind: 'expense',
                            prefillTitle: d.expense_item || 'مصروف متكرر',
                            prefillExpenseItem: d.expense_item || 'مصروف عام',
                            prefillAmount: String(d.total || 0),
                            prefillMemo: d.memo || `نسخ من ${d.code}`,
                          })
                        }
                        className={`${btnSecondary} min-h-[36px] px-2.5 py-1 text-[11px]`}
                      >
                        <Repeat className="w-3.5 h-3.5 text-[var(--brand)]" />
                        <span>جدولة</span>
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {expDocs.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center text-xs text-[var(--text-muted)] py-6">لا توجد مصروفات مطابقة.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Expenses Cards */}
        <div className="md:hidden space-y-2">
          {expDocs.map((d) => (
            <div key={d.id} className={`${cardCls} p-3.5 space-y-2`}>
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="font-bold text-[13px] text-[var(--text)] truncate">{d.expense_item || 'مصروف عام'}</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5 font-mono-num">
                    {d.code} · <span dir="ltr" className="inline-block">{formatDateAr(d.date, ctx.lang)}</span>
                  </div>
                  {d.source && <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{EXPENSE_SOURCE_LABELS[d.source]?.ar}</div>}
                </div>
                <div className="font-mono-num font-bold text-[13px] text-[var(--expense)] shrink-0">{formatMoney(d.total, curr, ctx.lang)}</div>
              </div>
              {ctx.can('ORV-147', 'add') && (
                <div className="pt-2 border-t border-[var(--border)] flex justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      ctx.go('ORV-147', {
                        prefillKind: 'expense',
                        prefillTitle: d.expense_item || 'مصروف متكرر',
                        prefillExpenseItem: d.expense_item || 'مصروف عام',
                        prefillAmount: String(d.total || 0),
                        prefillMemo: d.memo || `نسخ من ${d.code}`,
                      })
                    }
                    className={`${btnSecondary} min-h-[42px] px-3 py-1 text-xs`}
                  >
                    <Repeat className="w-3.5 h-3.5 text-[var(--brand)]" />
                    <span>جدولة كمتكرر</span>
                  </button>
                </div>
              )}
            </div>
          ))}
          {expDocs.length === 0 && <div className={`${cardCls} p-5 text-center text-xs text-[var(--text-muted)]`}>لا توجد مصروفات مطابقة.</div>}
        </div>
      </div>
    );
  }

  // ==================== ORV-071..076 CASH & BANKS ====================
  if (['ORV-071', 'ORV-072', 'ORV-073', 'ORV-074', 'ORV-075', 'ORV-076'].includes(sc)) {
    const cashAccounts = accounts.filter((a) => ['1000', '1005', '1010'].includes(a.code));
    const cashTabs = [
      { id: 'ORV-071', label: ctx.lang === 'ar' ? 'الأرصدة والملخص' : 'Cash & Banks' },
      ctx.can('ORV-072', 'add') ? { id: 'ORV-072', label: ctx.lang === 'ar' ? 'سند قبض صندوق' : 'Cash Receipt' } : null,
      ctx.can('ORV-073', 'add') ? { id: 'ORV-073', label: ctx.lang === 'ar' ? 'سند صرف' : 'Cash Payment' } : null,
    ].filter((x): x is NonNullable<typeof x> => Boolean(x));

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
          <SectionTabs tabs={cashTabs} activeId={sc} onSelect={(id) => ctx.go(id)} />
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
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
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
                    await ctx.postDoc({
                      kind: isTransfer ? 'transfer' : isPay ? 'payment' : 'receipt',
                      accountId: chosenFrom,
                      payMethod,
                      partyId: !isTransfer && voucherCounterMode === 'party' ? voucherPartyId || null : null,
                      toAccountId: isTransfer ? effectiveToAcc : voucherCounterMode === 'account' ? voucherCounterAcc || defaultCounterId : null,
                      amount,
                      memo: expMemo,
                    });
                    setAmount(0);
                    setExpMemo('');
                    setVoucherPartyId('');
                    ctx.go('ORV-071');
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
          <SectionTabs tabs={cashTabs} activeId="ORV-076" onSelect={(id) => ctx.go(id)} />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
            <div className={`lg:col-span-5 ${cardCls} p-4 space-y-3`}>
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

            <div className={`lg:col-span-7 ${cardCls} p-4 space-y-2.5`}>
              <h3 className="font-bold text-[13px] text-[var(--text)]">سجل محاضر التسوية البنكية ({bankReconciliations.length})</h3>
              <div className="divide-y divide-[var(--border)]">
                {bankReconciliations.map((rec) => (
                  <div key={rec.id} className="py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono-num text-[var(--text-muted)]" dir="ltr">{formatDateAr(rec.statement_date, ctx.lang)}</span>
                      <Chip
                        tone={Math.abs(rec.difference) < 0.01 ? 'income' : 'warning'}
                        label={`${rec.status === 'reconciled' ? 'مطابق' : 'فارق موثق'} (${formatMoney(rec.difference, curr, ctx.lang)})`}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono-num text-[var(--text-muted)]">
                      <span>الكشف: {formatMoney(rec.statement_balance, curr, ctx.lang)}</span>
                      <span>النظام: {formatMoney(rec.book_balance, curr, ctx.lang)}</span>
                    </div>
                    {rec.notes && <div className="text-[11px] text-[var(--text-muted)] leading-snug">{rec.notes}</div>}
                  </div>
                ))}
                {bankReconciliations.length === 0 && (
                  <div className="py-5 text-center text-xs text-[var(--text-muted)]">لا توجد تسويات بنكية مسجلة بعد.</div>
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
          <SectionTabs tabs={cashTabs} activeId="ORV-075" onSelect={(id) => ctx.go(id)} />

          <div className={`${cardCls} p-3.5 no-print`}>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 items-end">
              <div className="md:col-span-2">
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

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className={`${cardCls} p-3`}>
              <div className="text-[11px] text-[var(--text-muted)]">رصيد أول الفترة</div>
              <div className="font-bold text-sm font-mono-num mt-0.5 text-[var(--text)]">{formatMoney(openingBal, curr, ctx.lang)}</div>
            </div>
            <div className={`${cardCls} p-3`}>
              <div className="text-[11px] text-[var(--text-muted)]">إجمالي المدين (وارد)</div>
              <div className="font-bold text-sm font-mono-num mt-0.5 text-[var(--income)]">{formatMoney(periodDebit, curr, ctx.lang)}</div>
            </div>
            <div className={`${cardCls} p-3`}>
              <div className="text-[11px] text-[var(--text-muted)]">إجمالي الدائن (صادر)</div>
              <div className="font-bold text-sm font-mono-num mt-0.5 text-[var(--expense)]">{formatMoney(periodCredit, curr, ctx.lang)}</div>
            </div>
            <div className={`${cardCls} p-3`}>
              <div className="text-[11px] text-[var(--text-muted)]">الرصيد الختامي</div>
              <div className="font-bold text-sm font-mono-num mt-0.5 text-[var(--brand)]">{formatMoney(closingBal, curr, ctx.lang)}</div>
            </div>
          </div>

          {/* Desktop Account Statement Table */}
          <div className="hidden md:block orvex-table-wrap">
            <table className="orvex-table">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>المستند</th>
                  <th>النوع</th>
                  <th>البيان</th>
                  <th className="text-end">مدين</th>
                  <th className="text-end">دائن</th>
                  <th className="text-end">الرصيد المتراكم</th>
                </tr>
              </thead>
              <tbody>
                {statementDisplay.map((r) => (
                  <tr key={r.key}>
                    <td dir="ltr" className="font-mono-num text-[var(--text-muted)]">{formatDateAr(r.date, ctx.lang)}</td>
                    <td className="font-mono-num font-bold text-[var(--brand)]">{r.code}</td>
                    <td><Chip tone="neutral" label={labelKind(r.kind, ctx.lang)} /></td>
                    <td className="text-[var(--text)]">{r.memo}</td>
                    <td className="text-end font-mono-num text-[var(--income)] font-semibold">{r.debit > 0 ? formatNum(r.debit) : '—'}</td>
                    <td className="text-end font-mono-num text-[var(--expense)] font-semibold">{r.credit > 0 ? formatNum(r.credit) : '—'}</td>
                    <td className="text-end font-mono-num font-bold text-[var(--text)]">{formatMoney(r.balance, curr, ctx.lang)}</td>
                  </tr>
                ))}
                {statementDisplay.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-center text-xs text-[var(--text-muted)] py-6">لا توجد حركات مطابقة في هذا النطاق.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="md:hidden space-y-2">
            {statementDisplay.map((r) => (
              <div key={r.key} className={`${cardCls} p-3.5 space-y-1.5`}>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[var(--brand)] font-mono-num">{r.code} · {labelKind(r.kind, ctx.lang)}</span>
                  <span dir="ltr" className="text-[var(--text-muted)] font-mono-num">{formatDateAr(r.date, ctx.lang)}</span>
                </div>
                <div className="text-[13px] font-medium text-[var(--text)] leading-snug">{r.memo}</div>
                <div className="flex items-center justify-between text-xs pt-1.5 border-t border-[var(--border)] font-mono-num">
                  <div className="flex gap-3">
                    {r.debit > 0 && <span className="text-[var(--income)] font-semibold">مدين: {formatNum(r.debit)}</span>}
                    {r.credit > 0 && <span className="text-[var(--expense)] font-semibold">دائن: {formatNum(r.credit)}</span>}
                  </div>
                  <div className="font-bold text-[var(--text)]">
                    الرصيد: {formatMoney(r.balance, curr, ctx.lang)}
                  </div>
                </div>
              </div>
            ))}
            {statementDisplay.length === 0 && (
              <div className={`${cardCls} p-5 text-center text-xs text-[var(--text-muted)]`}>لا توجد حركات مطابقة في هذا النطاق.</div>
            )}
          </div>
        </div>
      );
    }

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
      .slice(0, 60);

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <div className="flex flex-wrap gap-1.5">
              {ctx.can('ORV-074', 'add') && (
                <button type="button" onClick={() => ctx.go('ORV-074')} className={btnPrimary}>تحويل بين الحسابات</button>
              )}
              {ctx.can('ORV-075', 'view') && (
                <button type="button" onClick={() => ctx.go('ORV-075')} className={btnSecondary}>كشف حركة الحساب</button>
              )}
              {ctx.can('ORV-076', 'view') && (
                <button type="button" onClick={() => ctx.go('ORV-076')} className={btnSecondary}>التسوية البنكية</button>
              )}
            </div>
          }
        />
        <SectionTabs tabs={cashTabs} activeId="ORV-071" onSelect={(id) => ctx.go(id)} />

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {cashAccounts.map((a) => (
            <div key={a.id} className={`${cardCls} p-4 flex items-center justify-between gap-3`}>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  <Wallet className="w-3.5 h-3.5 text-[var(--brand)] shrink-0" />
                  <span className="font-mono-num">{a.code}</span>
                </div>
                <div className="font-bold text-[14px] mt-0.5 text-[var(--text)] truncate">{a.name_ar}</div>
              </div>
              <div className="text-base font-bold font-mono-num text-[var(--brand)] shrink-0">
                {formatMoney(a.balance, curr, ctx.lang)}
              </div>
            </div>
          ))}
        </div>

        <div className={`${cardCls} p-4 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-[13px] text-[var(--text)]">كشف حركات الحساب ({selectedAccCode})</h3>
            <select value={selectedAccCode} onChange={(e) => setSelectedAccCode(e.target.value)} className={`${inputCls} w-auto max-w-full sm:max-w-[320px]`}>
              {accounts.map((a) => (
                <option key={a.code} value={a.code}>{a.code} — {a.name_ar}</option>
              ))}
            </select>
          </div>

          <div className="hidden md:block orvex-table-wrap">
            <table className="orvex-table">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>المستند</th>
                  <th>البيان</th>
                  <th className="text-end">مدين (+)</th>
                  <th className="text-end">دائن (-)</th>
                </tr>
              </thead>
              <tbody>
                {ledgerRows.map((r) => (
                  <tr key={r.key}>
                    <td dir="ltr" className="font-mono-num text-[var(--text-muted)]">{formatDateAr(r.date, ctx.lang)}</td>
                    <td className="font-mono-num font-bold text-[var(--brand)]">{r.code}</td>
                    <td className="text-[var(--text)]">{r.memo}</td>
                    <td className="text-end font-mono-num font-bold text-[var(--income)]">{r.debit > 0 ? `+${formatNum(r.debit)}` : '—'}</td>
                    <td className="text-end font-mono-num font-bold text-[var(--expense)]">{r.credit > 0 ? `-${formatNum(r.credit)}` : '—'}</td>
                  </tr>
                ))}
                {ledgerRows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center text-xs text-[var(--text-muted)] py-6">لا توجد حركات مسجلة على هذا الحساب.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-[var(--border)]">
            {ledgerRows.map((r) => (
              <div key={r.key} className="py-2.5 flex items-start justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[var(--text)] leading-snug">{r.memo}</div>
                  <div className="text-[11px] font-mono-num text-[var(--text-muted)] mt-0.5">
                    {r.code} · <span dir="ltr" className="inline-block">{formatDateAr(r.date, ctx.lang)}</span>
                  </div>
                </div>
                <div className="text-end font-mono-num text-xs shrink-0">
                  {r.debit > 0 && <div className="text-[var(--income)] font-bold">+{formatNum(r.debit)}</div>}
                  {r.credit > 0 && <div className="text-[var(--expense)] font-bold">-{formatNum(r.credit)}</div>}
                </div>
              </div>
            ))}
            {ledgerRows.length === 0 && <div className="py-5 text-center text-xs text-[var(--text-muted)]">لا توجد حركات مسجلة على هذا الحساب.</div>}
          </div>
        </div>
      </div>
    );
  }

  return null;
}
