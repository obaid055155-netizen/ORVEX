import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText, Landmark, Lock, Plus, Trash2, Unlock } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import { exportReportTablePDF, exportRowsXLSX } from '../lib/exportPdfExcel';
import { downloadFile, exportRowsCSV, formatDateAr, formatMoney, formatNum, labelKind } from '../lib/i18n';
import { useDraftState } from '../lib/navContext';
import { SmartAnalyticsPanel } from './SmartAnalyticsPanel';
import { Chip, PrintButton, ScreenHeader, SectionTabs, btnDanger, btnEmerald, btnPrimary, btnSecondary, cardCls, inputCls } from './UiPrimitives';

interface AgingReportData {
  type: 'receivable' | 'payable';
  buckets: { current: number; d31_60: number; d61_90: number; d90_plus: number; total: number };
  parties: Array<{ partyId: string; partyName: string; current: number; d31_60: number; d61_90: number; d90_plus: number; total: number }>;
  docsCount: number;
}

export function AccountingReportsViews({ ctx }: { ctx: AppCtx }) {
  const sc = ctx.screen;
  const curr = ctx.settings.currency || 'SAR';
  const acc = ctx.accounting;

  // Chart of accounts form (ORV-088)
  const [accCode, setAccCode] = useDraftState(ctx, 'acc_code', '');
  const [accNameAr, setAccNameAr] = useDraftState(ctx, 'acc_name_ar', '');
  const [accType, setAccType] = useDraftState(ctx, 'acc_type', 'expense');

  // Manual journal entry (ORV-089)
  const [jMemo, setJMemo] = useDraftState(ctx, 'journal_memo', '');
  const [jDate, setJDate] = useDraftState(ctx, 'journal_date', new Date().toISOString().slice(0, 10));
  const [jLines, setJLines] = useDraftState(ctx, 'journal_lines', [
    { accountCode: '1000', debit: 0, credit: 0 },
    { accountCode: '3000', debit: 0, credit: 0 },
  ]);

  // Ledger selector (ORV-091)
  const [ledgerAcc, setLedgerAcc] = useDraftState(ctx, 'ledger_acc', '1000');

  // Cost center & Period closing (ORV-096/097)
  const [ccName, setCcName] = useDraftState(ctx, 'cc_name', '');
  const [ccCode, setCcCode] = useDraftState(ctx, 'cc_code', '');
  const [periodStr, setPeriodStr] = useDraftState(ctx, 'period_str', new Date().toISOString().slice(0, 7));
  const [periodReason, setPeriodReason] = useDraftState(ctx, 'period_reason', '');

  // Installments (ORV-121..125)
  const [instDocId, setInstDocId] = useDraftState(ctx, 'inst_doc_id', '');
  const [instDown, setInstDown] = useDraftState(ctx, 'inst_down', 0);
  const [instCount, setInstCount] = useDraftState(ctx, 'inst_count', 3);
  const [instFreq] = useDraftState<'monthly' | 'weekly'>(ctx, 'inst_freq', 'monthly');
  const [instPolicyMinDown, setInstPolicyMinDown] = useDraftState(ctx, 'inst_min_down', 10);
  const [instPolicyMaxCount, setInstPolicyMaxCount] = useDraftState(ctx, 'inst_max_count', 12);

  // Fixed Assets (ORV-126..129)
  const [assetName, setAssetName] = useDraftState(ctx, 'asset_name', '');
  const [assetCat, setAssetCat] = useDraftState(ctx, 'asset_cat', 'معدات');
  const [assetCost, setAssetCost] = useDraftState(ctx, 'asset_cost', 0);
  const [assetLife, setAssetLife] = useDraftState(ctx, 'asset_life', 5);
  const [dispAssetId, setDispAssetId] = useDraftState(ctx, 'disp_asset_id', '');
  const [dispPrice, setDispPrice] = useDraftState(ctx, 'disp_price', 0);

  const [agingType, setAgingType] = useState<'receivable' | 'payable'>('receivable');
  const [agingData, setAgingData] = useState<AgingReportData | null>(null);
  const [repFromDate, setRepFromDate] = useDraftState(ctx, 'rep_from', '');
  const [repToDate, setRepToDate] = useDraftState(ctx, 'rep_to', '');
  const [repPartyId, setRepPartyId] = useDraftState(ctx, 'rep_party', '');
  const [repEmployeeId, setRepEmployeeId] = useDraftState(ctx, 'rep_emp', '');
  const [repWarehouseId, setRepWarehouseId] = useDraftState(ctx, 'rep_wh', '');
  const [repSearch, setRepSearch] = useDraftState(ctx, 'rep_q', '');

  useEffect(() => {
    if (['ORV-098', 'ORV-099', 'ORV-100', 'ORV-101', 'ORV-102', 'ORV-103', 'ORV-104', 'ORV-105'].includes(sc)) {
      apiFetch<AgingReportData>(`/api/reports/aging?type=${agingType}`)
        .then((d) => setAgingData(d))
        .catch(() => undefined);
    }
  }, [sc, agingType]);

  const accountingTabs = [
    ctx.can('ORV-087', 'view') ? { id: 'ORV-087', label: ctx.lang === 'ar' ? 'مركز المحاسبة' : 'Overview' } : null,
    ctx.can('ORV-092', 'view') ? { id: 'ORV-092', label: ctx.lang === 'ar' ? 'ميزان المراجعة' : 'Trial Balance' } : null,
    ctx.can('ORV-093', 'view') ? { id: 'ORV-093', label: ctx.lang === 'ar' ? 'قائمة الدخل' : 'Income Stmt' } : null,
    ctx.can('ORV-094', 'view') ? { id: 'ORV-094', label: ctx.lang === 'ar' ? 'المركز المالي والضريبة' : 'Balance Sheet & Tax' } : null,
    ctx.can('ORV-100', 'view') ? { id: 'ORV-100', label: ctx.lang === 'ar' ? 'أعمار الديون' : 'Debt Aging' } : null,
    ctx.can('ORV-095', 'view') ? { id: 'ORV-095', label: ctx.lang === 'ar' ? 'التدفقات النقدية' : 'Cash Flow' } : null,
    ctx.can('ORV-088', 'view') ? { id: 'ORV-088', label: ctx.lang === 'ar' ? 'دليل الحسابات' : 'Chart of Accounts', count: acc?.accounts.length || 0 } : null,
    ctx.can('ORV-090', 'view') ? { id: 'ORV-090', label: ctx.lang === 'ar' ? 'اليومية' : 'Journal', count: acc?.journals.length || 0 } : null,
    ctx.can('ORV-091', 'view') ? { id: 'ORV-091', label: ctx.lang === 'ar' ? 'الأستاذ العام' : 'Ledger' } : null,
    ctx.can('ORV-089', 'add') ? { id: 'ORV-089', label: ctx.lang === 'ar' ? 'قيد يدوي' : 'Manual Entry' } : null,
    ctx.can('ORV-097', 'view') ? { id: 'ORV-097', label: ctx.lang === 'ar' ? 'إقفال الفترات' : 'Closing' } : null,
  ].filter((x): x is NonNullable<typeof x> => Boolean(x));

  if (sc === 'ORV-087') {
    const cards = [
      { code: 'ORV-092', title: 'ميزان المراجعة', desc: acc?.trialBalance.balanced ? 'متوازن ومطابق' : 'غير متوازن' },
      { code: 'ORV-093', title: 'قائمة الدخل', desc: `صافي الربح: ${formatMoney(acc?.incomeStatement.profit || 0, curr, ctx.lang)}` },
      { code: 'ORV-094', title: 'المركز المالي والضريبة', desc: `الأصول: ${formatMoney(acc?.balanceSheet.totalAssets || 0, curr, ctx.lang)} · الضريبة` },
      { code: 'ORV-100', title: 'أعمار الديون والتحصيلات', desc: 'متابعة الذمم والفترات المتأخرة' },
      { code: 'ORV-095', title: 'التدفقات النقدية', desc: `السيولة: ${formatMoney(acc?.cashFlow?.cashAtEnd || 0, curr, ctx.lang)}` },
      { code: 'ORV-088', title: 'دليل الحسابات', desc: `${acc?.accounts.length || 0} حساباً معتمداً` },
      { code: 'ORV-090', title: 'دفتر اليومية', desc: `${acc?.journals.length || 0} قيداً مرحلاً` },
      { code: 'ORV-091', title: 'دفتر الأستاذ العام', desc: 'حركة كل حساب برصيد متراكم' },
      { code: 'ORV-089', title: 'إضافة قيد يدوي', desc: 'توازن مدين = دائن إلزامي' },
      { code: 'ORV-097', title: 'إقفال الفترات', desc: `${acc?.closedPeriods.length || 0} فترة مقفلة` },
    ].filter((x) => ctx.can(x.code, 'view'));

    return (
      <div className="space-y-3">
        <ScreenHeader code="ORV-087" lang={ctx.lang} />
        <SectionTabs tabs={accountingTabs} activeId="ORV-087" onSelect={(id) => ctx.go(id)} />
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
          {cards.map((x) => (
            <button
              key={x.code}
              type="button"
              onClick={() => ctx.go(x.code)}
              className={`${cardCls} p-3.5 text-start hover:border-[var(--brand)] active:border-[var(--brand)] active:scale-[0.98] transition-all cursor-pointer flex flex-col justify-between gap-1`}
            >
              <div className="font-bold text-[13.5px] text-[var(--text)] leading-snug">{x.title}</div>
              <div className="text-[11.5px] text-[var(--text-muted)] leading-snug tabular-nums">{x.desc}</div>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (sc === 'ORV-088') {
    const accList = acc?.accounts || [];
    return (
      <div className="space-y-3">
        <ScreenHeader code="ORV-088" lang={ctx.lang} actions={<PrintButton />} />
        <SectionTabs tabs={accountingTabs} activeId="ORV-088" onSelect={(id) => ctx.go(id)} />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          {ctx.can('ORV-088', 'add') && (
            <div className={`lg:col-span-4 ${cardCls} p-4 space-y-2.5 lg:sticky lg:top-20`}>
              <div className="text-xs font-bold text-[var(--text)] pb-1.5 border-b border-[var(--border)]">إضافة حساب للدليل</div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">رمز الحساب</label>
                  <input className={`${inputCls} font-mono-num`} value={accCode} onChange={(e) => setAccCode(e.target.value)} placeholder="6400" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">التصنيف</label>
                  <select className={inputCls} value={accType} onChange={(e) => setAccType(e.target.value)}>
                    <option value="asset">أصل</option>
                    <option value="liability">التزام</option>
                    <option value="equity">حقوق ملكية</option>
                    <option value="revenue">إيراد</option>
                    <option value="expense">مصروف</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">اسم الحساب</label>
                <input className={inputCls} value={accNameAr} onChange={(e) => setAccNameAr(e.target.value)} placeholder="مصروفات تسويق" />
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiFetch('/api/accounting/accounts', {
                      method: 'POST',
                      body: JSON.stringify({ code: accCode, nameAr: accNameAr, type: accType }),
                    });
                    setAccCode('');
                    setAccNameAr('');
                    await ctx.refreshAll();
                    ctx.notify('تمت إضافة الحساب للدليل', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر الإضافة', 'err');
                  }
                }}
                className={`${btnPrimary} w-full`}
              >
                إضافة حساب
              </button>
            </div>
          )}

          <div className={ctx.can('ORV-088', 'add') ? 'lg:col-span-8' : 'lg:col-span-12'}>
            <div className="hidden md:block orvex-table-wrap">
              <table className="orvex-table">
                <thead>
                  <tr>
                    <th>الرمز</th>
                    <th>اسم الحساب</th>
                    <th>التصنيف</th>
                    <th className="text-end">الرصيد</th>
                    <th className="text-end">كشف</th>
                  </tr>
                </thead>
                <tbody>
                  {accList.map((a) => (
                    <tr key={a.id}>
                      <td className="font-mono-num font-bold text-[var(--brand)]">{a.code}</td>
                      <td className="font-bold text-[var(--text)]">{a.name_ar}</td>
                      <td><Chip tone="neutral" label={a.type} /></td>
                      <td className="text-end font-mono-num font-bold text-[var(--brand)]">{formatMoney(a.balance, curr, ctx.lang)}</td>
                      <td className="text-end">
                        <button
                          type="button"
                          onClick={() => {
                            setLedgerAcc(a.code);
                            ctx.go('ORV-091');
                          }}
                          className="text-xs font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                        >
                          كشف الأستاذ
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden space-y-2">
              {accList.map((a) => (
                <div key={a.id} className={`${cardCls} p-3.5 flex items-center justify-between gap-2.5`}>
                  <div className="min-w-0">
                    <div className="font-bold text-[13px] text-[var(--text)] truncate">{a.name_ar}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5 font-mono-num">{a.code} · {a.type}</div>
                  </div>
                  <div className="text-end shrink-0 space-y-1">
                    <div className="font-mono-num font-bold text-[13px] text-[var(--brand)]">{formatMoney(a.balance, curr, ctx.lang)}</div>
                    <button
                      type="button"
                      onClick={() => {
                        setLedgerAcc(a.code);
                        ctx.go('ORV-091');
                      }}
                      className="text-[11px] font-semibold text-[var(--brand)] active:underline cursor-pointer"
                    >
                      كشف الأستاذ
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (sc === 'ORV-089') {
    const dr = jLines.reduce((s, l) => s + Number(l.debit || 0), 0);
    const cr = jLines.reduce((s, l) => s + Number(l.credit || 0), 0);
    const balanced = dr > 0 && Math.abs(dr - cr) < 0.01;
    const canPost = ctx.can('ORV-089', 'post') || ctx.can('ORV-089', 'add');
    return (
      <div className="space-y-3">
        <ScreenHeader code="ORV-089" lang={ctx.lang} />
        <SectionTabs tabs={accountingTabs} activeId="ORV-089" onSelect={(id) => ctx.go(id)} />
        <div className={`${cardCls} p-4 space-y-3`}>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">التاريخ</label>
              <input type="date" className={`${inputCls} font-mono-num`} value={jDate} onChange={(e) => setJDate(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">البيان</label>
              <input className={inputCls} value={jMemo} onChange={(e) => setJMemo(e.target.value)} placeholder="شرح القيد..." />
            </div>
          </div>

          <div className="space-y-2">
            {jLines.map((ln, idx) => (
              <div key={idx} className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] space-y-2">
                <div className="flex items-center gap-2">
                  <select
                    className={`${inputCls} flex-1`}
                    value={ln.accountCode}
                    onChange={(e) => setJLines((p) => p.map((r, i) => (i === idx ? { ...r, accountCode: e.target.value } : r)))}
                  >
                    {(acc?.accounts || []).map((a) => (
                      <option key={a.code} value={a.code}>{a.code} — {a.name_ar}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setJLines((p) => p.filter((_, i) => i !== idx))}
                    className="min-w-[48px] min-h-[48px] inline-flex items-center justify-center text-[var(--expense)] bg-[var(--expense-soft)] rounded-[var(--r-sm)] cursor-pointer shrink-0"
                    title="حذف السطر"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-0.5">مدين</label>
                    <input
                      type="number"
                      className={`${inputCls} text-end font-mono-num`}
                      value={ln.debit}
                      onChange={(e) => setJLines((p) => p.map((r, i) => (i === idx ? { ...r, debit: Number(e.target.value) } : r)))}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-0.5">دائن</label>
                    <input
                      type="number"
                      className={`${inputCls} text-end font-mono-num`}
                      value={ln.credit}
                      onChange={(e) => setJLines((p) => p.map((r, i) => (i === idx ? { ...r, credit: Number(e.target.value) } : r)))}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-2.5 border-t border-[var(--border)] space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs font-mono-num text-[var(--text-muted)]">
              <span>مدين: <strong className="text-[var(--text)]">{formatNum(dr)}</strong></span>
              <span>دائن: <strong className="text-[var(--text)]">{formatNum(cr)}</strong></span>
              <span>
                الفرق: <strong className={balanced ? 'text-[var(--income)]' : 'text-[var(--expense)]'}>{formatNum(dr - cr)}</strong>
              </span>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setJLines((p) => [...p, { accountCode: '1000', debit: 0, credit: 0 }])} className={btnSecondary}>
                <Plus className="w-4 h-4" />
                <span>إضافة سطر</span>
              </button>
              {canPost && (
                <button
                  type="button"
                  disabled={!balanced}
                  onClick={async () => {
                    try {
                      await ctx.postDoc({ kind: 'manual_journal', date: jDate, memo: jMemo, journalLines: jLines });
                      setJMemo('');
                      ctx.go('ORV-090');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر الحفظ', 'err');
                    }
                  }}
                  className={`${btnPrimary} flex-1`}
                >
                  ترحيل القيد المتوازن
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (sc === 'ORV-090') {
    const journals = acc?.journals || [];
    return (
      <div className="space-y-3">
        <ScreenHeader code="ORV-090" lang={ctx.lang} actions={<PrintButton />} />
        <SectionTabs tabs={accountingTabs} activeId="ORV-090" onSelect={(id) => ctx.go(id)} />

        {/* Desktop Journal Table */}
        <div className="hidden md:block orvex-table-wrap">
          <table className="orvex-table">
            <thead>
              <tr>
                <th>رقم القيد</th>
                <th>النوع</th>
                <th>التاريخ</th>
                <th>البيان</th>
                <th className="text-end">مدين</th>
                <th className="text-end">دائن</th>
              </tr>
            </thead>
            <tbody>
              {journals.map((j) => (
                <tr key={j.id}>
                  <td className="font-mono-num font-bold text-[var(--brand)]">{j.doc_code}</td>
                  <td><Chip tone="neutral" label={labelKind(j.doc_kind, ctx.lang)} /></td>
                  <td dir="ltr" className="font-mono-num text-[var(--text-muted)]">{formatDateAr(j.date, ctx.lang)}</td>
                  <td className="text-[var(--text)]">{j.memo}</td>
                  <td className="text-end font-mono-num font-bold text-[var(--income)]">{formatMoney(j.debit, curr, ctx.lang)}</td>
                  <td className="text-end font-mono-num font-bold text-[var(--brand)]">{formatMoney(j.credit, curr, ctx.lang)}</td>
                </tr>
              ))}
              {journals.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center text-xs text-[var(--text-muted)] py-6">لا توجد قيود يومية مسجلة بعد.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="md:hidden space-y-2">
          {journals.map((j) => (
            <div key={j.id} className={`${cardCls} p-3.5 space-y-1.5`}>
              <div className="flex items-center justify-between gap-2 text-xs font-mono-num">
                <span className="font-bold text-[var(--brand)]">{j.doc_code} · {labelKind(j.doc_kind, ctx.lang)}</span>
                <span dir="ltr" className="text-[var(--text-muted)]">{formatDateAr(j.date, ctx.lang)}</span>
              </div>
              <div className="text-[13px] font-medium text-[var(--text)] leading-snug">{j.memo}</div>
              <div className="flex justify-between text-xs font-mono-num pt-1.5 border-t border-[var(--border)]">
                <span>مدين: <strong className="text-[var(--income)]">{formatMoney(j.debit, curr, ctx.lang)}</strong></span>
                <span>دائن: <strong className="text-[var(--brand)]">{formatMoney(j.credit, curr, ctx.lang)}</strong></span>
              </div>
            </div>
          ))}
          {journals.length === 0 && (
            <div className={`${cardCls} p-5 text-center text-xs text-[var(--text-muted)]`}>لا توجد قيود يومية مسجلة بعد.</div>
          )}
        </div>
      </div>
    );
  }

  if (sc === 'ORV-091') {
    let running = 0;
    const rows = (acc?.journals || [])
      .slice()
      .reverse()
      .flatMap((j) =>
        (JSON.parse(j.lines_json || '[]') as Array<{ acc: string; debit: number; credit: number }>)
          .filter((l) => l.acc.endsWith(`-${ledgerAcc}`))
          .map((l, idx) => {
            running = Math.round((running + l.debit - l.credit) * 100) / 100;
            return { key: `${j.id}-${idx}`, date: j.date, docCode: j.doc_code, memo: j.memo, debit: l.debit, credit: l.credit, balance: running };
          }),
      );
    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-091"
          lang={ctx.lang}
          actions={
            <div className="flex flex-wrap gap-1.5">
              <select value={ledgerAcc} onChange={(e) => setLedgerAcc(e.target.value)} className={`${inputCls} w-auto max-w-[200px]`}>
                {(acc?.accounts || []).map((a) => (
                  <option key={a.code} value={a.code}>{a.code} — {a.name_ar}</option>
                ))}
              </select>
              <PrintButton />
            </div>
          }
        />
        <SectionTabs tabs={accountingTabs} activeId="ORV-091" onSelect={(id) => ctx.go(id)} />

        {/* Desktop General Ledger Table */}
        <div className="hidden md:block orvex-table-wrap">
          <table className="orvex-table">
            <thead>
              <tr>
                <th>التاريخ</th>
                <th>المستند</th>
                <th>البيان</th>
                <th className="text-end">مدين</th>
                <th className="text-end">دائن</th>
                <th className="text-end">الرصيد المتراكم</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td dir="ltr" className="font-mono-num text-[var(--text-muted)]">{formatDateAr(r.date, ctx.lang)}</td>
                  <td className="font-mono-num font-bold text-[var(--brand)]">{r.docCode}</td>
                  <td className="text-[var(--text)]">{r.memo}</td>
                  <td className="text-end font-mono-num text-[var(--income)]">{r.debit > 0 ? formatNum(r.debit) : '—'}</td>
                  <td className="text-end font-mono-num text-[var(--expense)]">{r.credit > 0 ? formatNum(r.credit) : '—'}</td>
                  <td className="text-end font-mono-num font-bold text-[var(--brand)]">{formatMoney(r.balance, curr, ctx.lang)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center text-xs text-[var(--text-muted)] py-6">لا توجد قيود على هذا الحساب.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="md:hidden space-y-2">
          {rows.map((r) => (
            <div key={r.key} className={`${cardCls} p-3.5 flex items-start justify-between gap-2.5`}>
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text)] leading-snug">{r.memo}</div>
                <div className="text-[11px] font-mono-num text-[var(--text-muted)] mt-0.5">
                  {r.docCode} · <span dir="ltr" className="inline-block">{formatDateAr(r.date, ctx.lang)}</span>
                </div>
                <div className="text-[11px] font-mono-num mt-1 text-[var(--text-muted)]">
                  مدين: {formatNum(r.debit)} · دائن: {formatNum(r.credit)}
                </div>
              </div>
              <div className="text-end font-mono-num font-bold text-[13px] text-[var(--brand)] shrink-0">
                {formatMoney(r.balance, curr, ctx.lang)}
              </div>
            </div>
          ))}
          {rows.length === 0 && <div className={`${cardCls} p-5 text-center text-xs text-[var(--text-muted)]`}>لا توجد قيود على هذا الحساب.</div>}
        </div>
      </div>
    );
  }

  if (sc === 'ORV-092') {
    const tb = acc?.trialBalance;
    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-092"
          lang={ctx.lang}
          actions={
            <div className="flex flex-wrap gap-1.5">
              {ctx.can('ORV-092', 'export') && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      tb &&
                      exportReportTablePDF({
                        filename: 'orvex-trial-balance.pdf',
                        title: 'ميزان المراجعة',
                        companyName: ctx.settings.commercialName || ctx.settings.name,
                        taxNo: ctx.settings.taxNo,
                        headers: ['الرمز', 'الحساب', 'إجمالي مدين', 'إجمالي دائن', 'رصيد مدين', 'رصيد دائن'],
                        rows: tb.rows.map((r) => [r.code, r.nameAr, formatNum(r.debit), formatNum(r.credit), formatNum(r.drBal), formatNum(r.crBal)]),
                        summaryPairs: [
                          { label: 'إجمالي المدين', value: formatMoney(tb.totalDr || 0, curr, ctx.lang) },
                          { label: 'إجمالي الدائن', value: formatMoney(tb.totalCr || 0, curr, ctx.lang) },
                          { label: 'الحالة', value: tb.balanced ? 'متوازن' : `فرق ${tb.diff}` },
                        ],
                        lang: ctx.lang,
                      })
                    }
                    className={btnPrimary}
                  >
                    <FileText className="w-4 h-4" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      tb &&
                      exportRowsXLSX(
                        'orvex-trial-balance.xlsx',
                        'ميزان المراجعة',
                        ['الرمز', 'الحساب', 'إجمالي مدين', 'إجمالي دائن', 'رصيد مدين', 'رصيد دائن'],
                        tb.rows.map((r) => [r.code, r.nameAr, r.debit, r.credit, r.drBal, r.crBal]),
                        [ctx.settings.name, 'تقرير ميزان المراجعة'],
                      )
                    }
                    className={btnSecondary}
                  >
                    <FileSpreadsheet className="w-4 h-4 text-[var(--income)]" />
                    <span>Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      tb &&
                      exportRowsCSV(
                        'orvex-trial-balance.csv',
                        ['الرمز', 'الحساب', 'إجمالي مدين', 'إجمالي دائن', 'رصيد مدين', 'رصيد دائن'],
                        tb.rows.map((r) => [r.code, r.nameAr, r.debit, r.credit, r.drBal, r.crBal]),
                      )
                    }
                    className={btnSecondary}
                  >
                    CSV
                  </button>
                </>
              )}
              <PrintButton />
            </div>
          }
        />
        <SectionTabs tabs={accountingTabs} activeId="ORV-092" onSelect={(id) => ctx.go(id)} />

        {tb && (
          <div className={`${cardCls} p-3.5 space-y-2 text-xs`}>
            <div className="flex items-center justify-between font-bold">
              <span className="text-[var(--text-muted)]">حالة ميزان المراجعة</span>
              <Chip
                tone={tb.balanced ? 'income' : 'expense'}
                label={tb.balanced ? 'متوازن بدقة (0.00)' : `يوجد فرق ${tb.diff}`}
              />
            </div>
            <div className="grid grid-cols-2 gap-2 font-mono-num pt-1 border-t border-[var(--border)]">
              <div>
                <span className="text-[var(--text-muted)]">إجمالي المدين: </span>
                <strong className="text-[var(--income)]">{formatMoney(tb.totalDr || 0, curr, ctx.lang)}</strong>
              </div>
              <div className="text-end">
                <span className="text-[var(--text-muted)]">إجمالي الدائن: </span>
                <strong className="text-[var(--brand)]">{formatMoney(tb.totalCr || 0, curr, ctx.lang)}</strong>
              </div>
            </div>
          </div>
        )}

        {/* Desktop Trial Balance Table */}
        <div className="hidden md:block orvex-table-wrap">
          <table className="orvex-table">
            <thead>
              <tr>
                <th>الرمز</th>
                <th>الحساب المحاسبي</th>
                <th className="text-end">مجموع مدين</th>
                <th className="text-end">مجموع دائن</th>
                <th className="text-end">رصيد مدين</th>
                <th className="text-end">رصيد دائن</th>
              </tr>
            </thead>
            <tbody>
              {(tb?.rows || []).map((r) => (
                <tr key={r.code}>
                  <td className="font-mono-num font-bold text-[var(--brand)]">{r.code}</td>
                  <td className="font-bold text-[var(--text)]">{r.nameAr}</td>
                  <td className="text-end font-mono-num text-[var(--text-muted)]">{r.debit > 0 ? formatNum(r.debit) : '—'}</td>
                  <td className="text-end font-mono-num text-[var(--text-muted)]">{r.credit > 0 ? formatNum(r.credit) : '—'}</td>
                  <td className="text-end font-mono-num font-bold text-[var(--income)]">{r.drBal > 0 ? formatNum(r.drBal) : '—'}</td>
                  <td className="text-end font-mono-num font-bold text-[var(--brand)]">{r.crBal > 0 ? formatNum(r.crBal) : '—'}</td>
                </tr>
              ))}
              {tb && (
                <tr className="orvex-table-total">
                  <td colSpan={4}>إجمالي ميزان المراجعة</td>
                  <td className="text-end font-mono-num text-[var(--income)]">{formatMoney(tb.totalDr || 0, curr, ctx.lang)}</td>
                  <td className="text-end font-mono-num text-[var(--brand)]">{formatMoney(tb.totalCr || 0, curr, ctx.lang)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="md:hidden space-y-2">
          {(tb?.rows || []).map((r) => (
            <div key={r.code} className={`${cardCls} p-3.5 flex items-center justify-between gap-2.5`}>
              <div className="min-w-0">
                <div className="font-bold text-[13px] text-[var(--text)] truncate">{r.nameAr}</div>
                <div className="text-[11px] font-mono-num text-[var(--text-muted)]">{r.code}</div>
              </div>
              <div className="text-end font-mono-num text-xs shrink-0 space-y-0.5">
                {r.drBal > 0 && <div className="text-[var(--income)] font-bold">مدين: {formatNum(r.drBal)}</div>}
                {r.crBal > 0 && <div className="text-[var(--brand)] font-bold">دائن: {formatNum(r.crBal)}</div>}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (sc === 'ORV-093' || sc === 'ORV-094' || sc === 'ORV-095') {
    const inc = acc?.incomeStatement;
    const bs = acc?.balanceSheet;
    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <div className="flex flex-wrap gap-1.5">
              {ctx.can(sc, 'export') && (sc === 'ORV-093' || sc === 'ORV-094') && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (sc === 'ORV-093' && inc) {
                        exportReportTablePDF({
                          filename: 'orvex-income-statement.pdf',
                          title: 'قائمة الدخل (الأرباح والخسائر)',
                          companyName: ctx.settings.commercialName || ctx.settings.name,
                          taxNo: ctx.settings.taxNo,
                          headers: ['البند المحاسبي', 'القيمة'],
                          rows: [
                            ['إيراد المبيعات (4000)', formatMoney(inc.sales, curr, ctx.lang)],
                            ['مردودات المبيعات (4100)', formatMoney(inc.returns, curr, ctx.lang)],
                            ['صافي المبيعات', formatMoney(inc.netSales, curr, ctx.lang)],
                            ['تكلفة البضاعة المباعة (5000)', formatMoney(inc.cogs, curr, ctx.lang)],
                            ['مجمل الربح', formatMoney(inc.grossProfit, curr, ctx.lang)],
                            ['مصروفات تشغيلية (6000)', formatMoney(inc.opex, curr, ctx.lang)],
                            ['الرواتب والعمولات (6300)', formatMoney(inc.payroll, curr, ctx.lang)],
                            ['الإهلاك (6200)', formatMoney(inc.depreciation, curr, ctx.lang)],
                            ['صافي الربح المحاسبي', formatMoney(inc.profit, curr, ctx.lang)],
                          ],
                          lang: ctx.lang,
                        });
                      } else if (sc === 'ORV-094' && bs) {
                        exportReportTablePDF({
                          filename: 'orvex-balance-sheet.pdf',
                          title: 'قائمة المركز المالي',
                          companyName: ctx.settings.commercialName || ctx.settings.name,
                          taxNo: ctx.settings.taxNo,
                          headers: ['البند', 'الرصيد'],
                          rows: [
                            ['الصندوق الرئيسي (1000)', formatMoney(bs.cash, curr, ctx.lang)],
                            ['البنك (1010)', formatMoney(bs.bank, curr, ctx.lang)],
                            ['ذمم العملاء (1100)', formatMoney(bs.ar, curr, ctx.lang)],
                            ['المخزون بالمستودعات (1200)', formatMoney(bs.inv, curr, ctx.lang)],
                            ['إجمالي الأصول', formatMoney(bs.totalAssets, curr, ctx.lang)],
                            ['ذمم الموردين (2000)', formatMoney(bs.ap, curr, ctx.lang)],
                            ['إجمالي الالتزامات', formatMoney(bs.totalLiabilities, curr, ctx.lang)],
                            ['رأس المال (3000)', formatMoney(bs.capital, curr, ctx.lang)],
                            ['صافي ربح الفترة', formatMoney(bs.currentProfit, curr, ctx.lang)],
                          ],
                          lang: ctx.lang,
                        });
                      }
                    }}
                    className={btnPrimary}
                  >
                    <FileText className="w-4 h-4" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (sc === 'ORV-093' && inc) {
                        exportRowsXLSX(
                          'orvex-income-statement.xlsx',
                          'قائمة الدخل',
                          ['البند المحاسبي', 'القيمة'],
                          [
                            ['إيراد المبيعات (4000)', inc.sales],
                            ['مردودات المبيعات (4100)', inc.returns],
                            ['صافي المبيعات', inc.netSales],
                            ['تكلفة البضاعة المباعة (5000)', inc.cogs],
                            ['مجمل الربح', inc.grossProfit],
                            ['مصروفات تشغيلية (6000)', inc.opex],
                            ['الرواتب والعمولات (6300)', inc.payroll],
                            ['الإهلاك (6200)', inc.depreciation],
                            ['صافي الربح المحاسبي', inc.profit],
                          ],
                        );
                      } else if (sc === 'ORV-094' && bs) {
                        exportRowsXLSX(
                          'orvex-balance-sheet.xlsx',
                          'المركز المالي',
                          ['البند', 'الرصيد'],
                          [
                            ['الصندوق الرئيسي (1000)', bs.cash],
                            ['البنك (1010)', bs.bank],
                            ['ذمم العملاء (1100)', bs.ar],
                            ['المخزون بالمستودعات (1200)', bs.inv],
                            ['إجمالي الأصول', bs.totalAssets],
                            ['ذمم الموردين (2000)', bs.ap],
                            ['إجمالي الالتزامات', bs.totalLiabilities],
                            ['رأس المال (3000)', bs.capital],
                            ['صافي ربح الفترة', bs.currentProfit],
                          ],
                        );
                      }
                    }}
                    className={btnSecondary}
                  >
                    <FileSpreadsheet className="w-4 h-4 text-[var(--income)]" />
                    <span>Excel</span>
                  </button>
                </>
              )}
              <PrintButton />
            </div>
          }
        />
        <SectionTabs tabs={accountingTabs} activeId={sc} onSelect={(id) => ctx.go(id)} />
        {sc === 'ORV-093' && inc && (
          <div className={`${cardCls} max-w-3xl p-4 space-y-2 text-[13px]`}>
            <div className="flex justify-between gap-2 py-1"><span>إيراد المبيعات (4000)</span><span className="font-mono-num font-semibold">{formatMoney(inc.sales, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 py-1 text-[var(--expense)]"><span>(-) مردودات المبيعات (4100)</span><span className="font-mono-num">{formatMoney(inc.returns, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 font-bold border-t border-[var(--border)] pt-2"><span>صافي المبيعات</span><span className="font-mono-num">{formatMoney(inc.netSales, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 py-1 text-[var(--expense)]"><span>(-) تكلفة البضاعة المباعة (5000)</span><span className="font-mono-num">{formatMoney(inc.cogs, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 font-bold border-t border-[var(--border)] pt-2"><span>مجمل الربح</span><span className="font-mono-num">{formatMoney(inc.grossProfit, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 py-1"><span>(-) مصروفات تشغيلية (6000)</span><span className="font-mono-num">{formatMoney(inc.opex, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 py-1"><span>(-) الرواتب والعمولات (6300)</span><span className="font-mono-num">{formatMoney(inc.payroll, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 py-1"><span>(-) الإهلاك (6200)</span><span className="font-mono-num">{formatMoney(inc.depreciation, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 py-1"><span>(+/-) تسويات وفروقات (6100)</span><span className="font-mono-num">{formatMoney(inc.adjustments, curr, ctx.lang)}</span></div>
            <div className={`flex justify-between gap-2 text-base font-bold rounded-[var(--r-tile)] p-3 mt-1 ${inc.profit >= 0 ? 'bg-[var(--income-soft)] text-[var(--income)]' : 'bg-[var(--expense-soft)] text-[var(--expense)]'}`}>
              <span>صافي الربح المحاسبي</span>
              <span className="font-mono-num">{formatMoney(inc.profit, curr, ctx.lang)}</span>
            </div>
          </div>
        )}

        {sc === 'ORV-094' && bs && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
            <div className={`${cardCls} p-4 space-y-2 text-[13px]`}>
              <h3 className="font-bold text-sm mb-1.5 text-[var(--text)] pb-1.5 border-b border-[var(--border)]">الأصول</h3>
              <div className="flex justify-between gap-2 py-0.5"><span>الصندوق الرئيسي (1000)</span><span className="font-mono-num">{formatMoney(bs.cash, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>عهدة المندوبين النقدية (1005)</span><span className="font-mono-num">{formatMoney(bs.custodyCash, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>البنك (1010)</span><span className="font-mono-num">{formatMoney(bs.bank, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>ذمم العملاء (1100)</span><span className="font-mono-num">{formatMoney(bs.ar, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>المخزون بالمستودعات (1200)</span><span className="font-mono-num">{formatMoney(bs.inv, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>عهدة البضاعة (1260)</span><span className="font-mono-num">{formatMoney(bs.custodyGoods, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>مخزون تالف معزول (1270)</span><span className="font-mono-num">{formatMoney(bs.damagedInv, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>صافي الأصول الثابتة (1500 - 1590)</span><span className="font-mono-num">{formatMoney(bs.fixedAssets + bs.accDep, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 font-bold text-sm rounded-[var(--r-tile)] bg-[var(--primary-soft)] text-[var(--brand)] p-3 mt-1">
                <span>إجمالي الأصول</span>
                <span className="font-mono-num">{formatMoney(bs.totalAssets, curr, ctx.lang)}</span>
              </div>
            </div>

            <div className={`${cardCls} p-4 space-y-2 text-[13px]`}>
              <h3 className="font-bold text-sm mb-1.5 text-[var(--text)] pb-1.5 border-b border-[var(--border)]">الالتزامات وحقوق الملكية</h3>
              <div className="flex justify-between gap-2 py-0.5"><span>ذمم الموردين (2000)</span><span className="font-mono-num">{formatMoney(bs.ap, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>صافي ضريبة المخرجات (2100)</span><span className="font-mono-num">{formatMoney(bs.taxOut, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>مستحقات الموظفين والمندوبين (2150)</span><span className="font-mono-num">{formatMoney(bs.empPayable, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 font-semibold border-t border-[var(--border)] pt-2"><span>إجمالي الالتزامات</span><span className="font-mono-num">{formatMoney(bs.totalLiabilities, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 pt-1.5"><span>رأس المال (3000)</span><span className="font-mono-num">{formatMoney(bs.capital, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>الأرباح المرحلة (3100)</span><span className="font-mono-num">{formatMoney(bs.retained, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>صافي ربح الفترة</span><span className="font-mono-num">{formatMoney(bs.currentProfit, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 font-bold text-sm rounded-[var(--r-tile)] bg-[var(--income-soft)] text-[var(--income)] p-3 mt-1">
                <span>الالتزامات + حقوق الملكية (فرق: {bs.check})</span>
                <span className="font-mono-num">{formatMoney(bs.totalLiabilities + bs.totalEquity, curr, ctx.lang)}</span>
              </div>
            </div>
          </div>
        )}

        {sc === 'ORV-095' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
            <div className={`${cardCls} p-4 space-y-2 text-[13px]`}>
              <h3 className="font-bold text-sm text-[var(--text)] mb-1.5 pb-1.5 border-b border-[var(--border)]">الأنشطة التشغيلية</h3>
              <div className="flex justify-between gap-2"><span>صافي الربح المحاسبي</span><span className="font-mono-num">{formatMoney(acc?.cashFlow?.operatingActivities.netIncome || 0, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2"><span>(+) مصروف الإهلاك غير النقدي</span><span className="font-mono-num text-[var(--income)]">{formatMoney(acc?.cashFlow?.operatingActivities.depreciation || 0, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2"><span>التغير في ذمم العملاء (1100)</span><span className="font-mono-num">{formatMoney(acc?.cashFlow?.operatingActivities.arChange || 0, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2"><span>التغير في ذمم الموردين (2000)</span><span className="font-mono-num">{formatMoney(acc?.cashFlow?.operatingActivities.apChange || 0, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2"><span>التغير في المخزون وبضاعة العهدة</span><span className="font-mono-num">{formatMoney(acc?.cashFlow?.operatingActivities.inventoryChange || 0, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 font-bold rounded-[var(--r-tile)] bg-[var(--primary-soft)] text-[var(--brand)] p-3 mt-1">
                <span>صافي التدفق من الأنشطة التشغيلية</span>
                <span className="font-mono-num">{formatMoney(acc?.cashFlow?.operatingActivities.netOperating || 0, curr, ctx.lang)}</span>
              </div>
            </div>

            <div className={`${cardCls} p-4 space-y-2 text-[13px]`}>
              <h3 className="font-bold text-sm text-[var(--text)] mb-1.5 pb-1.5 border-b border-[var(--border)]">الأنشطة الاستثمارية والتمويلية</h3>
              <div className="flex justify-between gap-2"><span>شراء أصول ثابتة (1500)</span><span className="font-mono-num text-[var(--expense)]">{formatMoney(acc?.cashFlow?.investingActivities.capex || 0, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 font-semibold border-b border-[var(--border)] pb-2">
                <span>صافي التدفق الاستثماري</span>
                <span className="font-mono-num">{formatMoney(acc?.cashFlow?.investingActivities.netInvesting || 0, curr, ctx.lang)}</span>
              </div>
              <div className="flex justify-between gap-2"><span>رأس المال المدفوع (3000)</span><span className="font-mono-num">{formatMoney(acc?.cashFlow?.financingActivities.capital || 0, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2"><span>الأرباح المرحلة (3100)</span><span className="font-mono-num">{formatMoney(acc?.cashFlow?.financingActivities.retained || 0, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 font-semibold border-b border-[var(--border)] pb-2">
                <span>صافي التدفق التمويلي</span>
                <span className="font-mono-num">{formatMoney(acc?.cashFlow?.financingActivities.netFinancing || 0, curr, ctx.lang)}</span>
              </div>
              <div className="flex justify-between gap-2 font-bold">
                <span>صافي التغير النقدي</span>
                <span className="font-mono-num">{formatMoney(acc?.cashFlow?.netCashFlow || 0, curr, ctx.lang)}</span>
              </div>
              <div className="flex justify-between gap-2 font-bold text-sm rounded-[var(--r-tile)] bg-[var(--primary-soft)] text-[var(--brand)] p-3 mt-1">
                <span>السيولة الختامية (صندوق + عهدة + بنك)</span>
                <span className="font-mono-num">{formatMoney(acc?.cashFlow?.cashAtEnd || 0, curr, ctx.lang)}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (sc === 'ORV-096' || sc === 'ORV-097') {
    if (sc === 'ORV-096') {
      return (
        <div className="space-y-3">
          <ScreenHeader code="ORV-096" lang={ctx.lang} />
          <SectionTabs tabs={accountingTabs} activeId="ORV-096" onSelect={(id) => ctx.go(id)} />
          {ctx.can('ORV-096', 'add') && (
            <div className={`${cardCls} p-3.5 space-y-2.5`}>
              <div className="grid grid-cols-3 gap-2">
                <input className={`${inputCls} col-span-2`} value={ccName} onChange={(e) => setCcName(e.target.value)} placeholder="اسم مركز التكلفة..." />
                <input className={`${inputCls} font-mono-num`} value={ccCode} onChange={(e) => setCcCode(e.target.value)} placeholder="الرمز" />
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiFetch('/api/accounting/cost-centers', { method: 'POST', body: JSON.stringify({ name: ccName, code: ccCode }) });
                    setCcName('');
                    setCcCode('');
                    await ctx.refreshAll();
                    ctx.notify('تم إضافة مركز التكلفة', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر إضافة مركز التكلفة', 'err');
                  }
                }}
                className={`${btnPrimary} w-full`}
              >
                إضافة مركز تكلفة
              </button>
            </div>
          )}
          <div className={`${cardCls} p-4`}>
            <ul className="divide-y divide-[var(--border)] text-[13px]">
              {(acc?.costCenters || []).map((c) => (
                <li key={c.id} className="py-2.5 flex justify-between gap-2">
                  <span className="font-medium text-[var(--text)]">{c.name}</span>
                  <span className="font-mono-num text-xs text-[var(--text-muted)]">{c.code}</span>
                </li>
              ))}
              {(acc?.costCenters || []).length === 0 && <li className="text-[var(--text-muted)] text-xs py-2 text-center">لا توجد مراكز تكلفة مضافة بعد.</li>}
            </ul>
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-3">
        <ScreenHeader code="ORV-097" lang={ctx.lang} />
        <SectionTabs tabs={accountingTabs} activeId="ORV-097" onSelect={(id) => ctx.go(id)} />
        <div className={`${cardCls} p-4 space-y-3`}>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الفترة (YYYY-MM)</label>
              <input className={`${inputCls} font-mono-num`} value={periodStr} onChange={(e) => setPeriodStr(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">السبب (إلزامي لإعادة الفتح)</label>
              <input className={inputCls} value={periodReason} onChange={(e) => setPeriodReason(e.target.value)} placeholder="مراجعة ختامية" />
            </div>
          </div>
          {ctx.can('ORV-097', 'approve') && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await ctx.postDoc({ kind: 'period_close', period: periodStr, reason: periodReason });
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر إقفال الفترة المحاسبية', 'err');
                  }
                }}
                className={btnPrimary}
              >
                <Lock className="w-4 h-4" />
                <span>إقفال الفترة</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiFetch('/api/accounting/reopen-period', { method: 'POST', body: JSON.stringify({ period: periodStr, reason: periodReason }) });
                    await ctx.refreshAll();
                    ctx.notify('تمت إعادة فتح الفترة وتوثيق السبب في التدقيق', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر إعادة الفتح', 'err');
                  }
                }}
                className={btnDanger}
              >
                <Unlock className="w-4 h-4" />
                <span>إعادة فتح</span>
              </button>
            </div>
          )}
        </div>

        <div className={`${cardCls} p-4`}>
          <h3 className="font-bold text-[13px] mb-2 text-[var(--text)]">سجل الفترات المقفلة والمعاد فتحها</h3>
          <ul className="divide-y divide-[var(--border)] text-xs">
            {(acc?.closedPeriods || []).map((p) => (
              <li key={p.id} className="py-2.5 flex justify-between gap-2">
                <span className="font-mono-num font-bold text-[var(--text)]">{p.period}</span>
                <span className={p.status === 'closed' ? 'text-[var(--expense)]' : 'text-[var(--income)]'}>
                  {p.status === 'closed' ? 'مقفلة' : 'معاد فتحها'} — {p.reason}
                </span>
              </li>
            ))}
            {(acc?.closedPeriods || []).length === 0 && <li className="py-3 text-center text-xs text-[var(--text-muted)]">لا توجد فترات مسجلة بعد.</li>}
          </ul>
        </div>
      </div>
    );
  }

  // ==================== ORV-098..105 REPORTS HUB & EXPORTS ====================
  if (['ORV-098', 'ORV-099', 'ORV-100', 'ORV-101', 'ORV-102', 'ORV-103', 'ORV-104', 'ORV-105'].includes(sc)) {
    const reportTabs = [
      { id: 'ORV-098', label: ctx.lang === 'ar' ? 'التقارير الشاملة' : 'All Reports' },
      { id: 'ORV-099', label: ctx.lang === 'ar' ? 'المبيعات والمشتريات' : 'Sales & Purchases' },
      { id: 'ORV-100', label: ctx.lang === 'ar' ? 'التحصيلات وأعمار الديون' : 'Debt Aging' },
      { id: 'ORV-101', label: ctx.lang === 'ar' ? 'العهد والمصروفات' : 'Custody & Expenses' },
      { id: 'ORV-102', label: ctx.lang === 'ar' ? 'المخزون والجرد' : 'Inventory & Stocktake' },
      { id: 'ORV-103', label: ctx.lang === 'ar' ? 'الأهداف والعمولات' : 'Targets' },
      { id: 'ORV-104', label: ctx.lang === 'ar' ? 'الأرباح والتسويات' : 'Profits & Adjustments' },
    ];

    const todayStr = new Date().toISOString().slice(0, 10);
    const monthStartStr = `${todayStr.slice(0, 7)}-01`;
    const last30Str = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);

    const reportDocs = ctx.docs.filter((d) => {
      if (sc === 'ORV-099' && !['sale', 'pos', 'sale_return', 'purchase', 'purchase_return', 'quote', 'order'].includes(d.kind)) return false;
      if (sc === 'ORV-100' && !(['receipt', 'payment', 'installment_payment'].includes(d.kind) || d.remaining > 0)) return false;
      if (sc === 'ORV-101' && !['expense', 'custody_reinforce', 'custody_deliver', 'load'].includes(d.kind)) return false;
      if (sc === 'ORV-102' && !['stocktake', 'stock_transfer', 'transfer', 'isolate', 'purchase', 'sale', 'pos', 'sale_return', 'purchase_return'].includes(d.kind)) return false;
      if (sc === 'ORV-104' && !['manual_journal', 'depreciation', 'asset_buy', 'asset_disposal', 'stocktake', 'period_close', 'payroll', 'loan'].includes(d.kind)) return false;

      if (repFromDate && d.date < repFromDate) return false;
      if (repToDate && d.date > repToDate) return false;
      if (repPartyId && d.party_id !== repPartyId) return false;
      if (repEmployeeId && d.rep_id !== repEmployeeId && d.party_id !== repEmployeeId) return false;
      if (repSearch.trim()) {
        const q = repSearch.trim().toLowerCase();
        const text = `${d.code} ${d.party_name || ''} ${d.memo || ''} ${d.expense_item || ''} ${labelKind(d.kind, ctx.lang)}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });

    const postedReportDocs = reportDocs.filter((d) => d.status === 'posted');
    const sumByKinds = (kinds: string[]) => postedReportDocs.filter((d) => kinds.includes(d.kind)).reduce((s, d) => s + Number(d.total || 0), 0);
    const totalSalesDoc = sumByKinds(['sale', 'pos']);
    const totalSaleRetDoc = sumByKinds(['sale_return']);
    const totalPurchaseDoc = sumByKinds(['purchase']);
    const totalPurRetDoc = sumByKinds(['purchase_return']);
    const totalReceiptsDoc = sumByKinds(['receipt', 'installment_payment']);
    const totalPaymentsDoc = sumByKinds(['payment']);
    const totalExpensesDoc = sumByKinds(['expense']);
    const totalCustodyCash = ctx.custodyList.reduce((s, c) => s + Number(c.cash || 0), 0);
    const totalCustodyGoods = ctx.custodyList.reduce((s, c) => s + Number(c.goods || 0), 0);
    const totalOwedToReps = ctx.custodyList.reduce((s, c) => s + Number(c.owedToRep || 0), 0);
    const overdueReceivables = Number(agingData?.buckets.d31_60 || 0) + Number(agingData?.buckets.d61_90 || 0) + Number(agingData?.buckets.d90_plus || 0);

    // Expense breakdown by item & source (ORV-101)
    const expenseDocs = postedReportDocs.filter((d) => d.kind === 'expense');
    const expenseByItemMap = new Map<string, number>();
    const expenseBySourceMap = new Map<string, number>();
    for (const ed of expenseDocs) {
      const itemLabel = ed.expense_item || ed.memo || 'مصروف عام';
      expenseByItemMap.set(itemLabel, (expenseByItemMap.get(itemLabel) || 0) + Number(ed.total || 0));
      const srcLabel =
        ed.source === 'custody' ? 'عهدة المندوب' : ed.source === 'personal' ? 'مصروف شخصي' : 'الصندوق / البنك';
      expenseBySourceMap.set(srcLabel, (expenseBySourceMap.get(srcLabel) || 0) + Number(ed.total || 0));
    }
    const expenseByItem = Array.from(expenseByItemMap.entries()).sort((a, b) => b[1] - a[1]);
    const expenseBySource = Array.from(expenseBySourceMap.entries()).sort((a, b) => b[1] - a[1]);

    // Inventory & Stocktake analytics (ORV-102)
    const qInv = repSearch.trim().toLowerCase();
    const inventoryRows = ctx.items
      .filter((it) => it.is_service === 0)
      .filter((it) => !qInv || `${it.name} ${it.sku} ${it.barcode}`.toLowerCase().includes(qInv))
      .map((it) => {
        const qty = repWarehouseId ? Number(it.whStocks?.[repWarehouseId] || 0) : Number(it.stockQty || 0);
        const costVal = qty * Number(it.cost || 0);
        const retailVal = qty * Number(it.price || 0);
        return { item: it, qty, costVal, retailVal };
      });
    const invTotalCostVal = inventoryRows.reduce((s, r) => s + r.costVal, 0);
    const invTotalRetailVal = inventoryRows.reduce((s, r) => s + r.retailVal, 0);
    const invLowStockRows = inventoryRows.filter((r) => r.qty > 0 && r.qty <= Number(r.item.min_stock || 0));
    const invOutOfStockCount = inventoryRows.filter((r) => r.qty <= 0).length;
    const invDamagedQty = inventoryRows.reduce((s, r) => s + Number(r.item.damagedQty || 0), 0);

    const targetsList = ctx.targetsBundle?.targets || ctx.dashboard?.targetSummary?.targets || [];
    const avgTargetPct =
      targetsList.length > 0
        ? Math.round((targetsList.reduce((s, t) => s + Number(t.completionPct || 0), 0) / targetsList.length) * 10) / 10
        : 0;

    const hasReportFilters = Boolean(repFromDate || repToDate || repPartyId || repEmployeeId || repWarehouseId || repSearch);

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <div className="flex flex-wrap gap-1.5 no-print">
              {ctx.can(sc, 'export') && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      sc === 'ORV-102'
                        ? exportReportTablePDF({
                            filename: 'orvex-inventory-valuation.pdf',
                            title: 'تقرير تقييم المخزون والجرد',
                            companyName: ctx.settings.commercialName || ctx.settings.name,
                            taxNo: ctx.settings.taxNo,
                            headers: ['الكود', 'الصنف', 'الكمية', 'التكلفة', 'قيمة التكلفة'],
                            rows: inventoryRows.map((r) => [
                              r.item.sku || '—',
                              r.item.name,
                              formatNum(r.qty, 0),
                              formatMoney(r.item.cost, curr, ctx.lang),
                              formatMoney(r.costVal, curr, ctx.lang),
                            ]),
                            summaryPairs: [
                              { label: 'الأصناف', value: String(inventoryRows.length) },
                              { label: 'تكلفة المخزون', value: formatMoney(invTotalCostVal, curr, ctx.lang) },
                              { label: 'القيمة البيعية', value: formatMoney(invTotalRetailVal, curr, ctx.lang) },
                            ],
                            lang: ctx.lang,
                          })
                        : exportReportTablePDF({
                            filename: `orvex-${sc.toLowerCase()}-report.pdf`,
                            title: reportTabs.find((t) => t.id === sc)?.label || 'تقرير أروفكس',
                            companyName: ctx.settings.commercialName || ctx.settings.name,
                            taxNo: ctx.settings.taxNo,
                            headers: ['الرمز', 'التاريخ', 'النوع', 'الطرف', 'الإجمالي', 'المتبقي'],
                            rows: reportDocs.map((d) => [
                              d.code,
                              formatDateAr(d.date, ctx.lang),
                              labelKind(d.kind, ctx.lang),
                              d.party_name || 'نقدي',
                              formatMoney(d.total, d.currency || curr, ctx.lang),
                              formatMoney(d.remaining, d.currency || curr, ctx.lang),
                            ]),
                            summaryPairs: [
                              { label: 'عدد المستندات', value: String(reportDocs.length) },
                              { label: 'المبيعات', value: formatMoney(totalSalesDoc, curr, ctx.lang) },
                              { label: 'المصروفات', value: formatMoney(totalExpensesDoc, curr, ctx.lang) },
                            ],
                            lang: ctx.lang,
                          })
                    }
                    className={btnPrimary}
                  >
                    <FileText className="w-4 h-4" />
                    <span>تصدير PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      sc === 'ORV-102'
                        ? exportRowsXLSX(
                            'orvex-inventory-valuation.xlsx',
                            'تقييم المخزون',
                            ['الكود', 'الصنف', 'الكمية', 'سعر التكلفة', 'قيمة التكلفة', 'سعر البيع', 'القيمة البيعية', 'الحد الأدنى'],
                            inventoryRows.map((r) => [
                              r.item.sku,
                              r.item.name,
                              r.qty,
                              r.item.cost,
                              r.costVal,
                              r.item.price,
                              r.retailVal,
                              r.item.min_stock,
                            ]),
                            [ctx.settings.name, 'تقرير المخزون والجرد'],
                          )
                        : exportRowsXLSX(
                            `orvex-${sc.toLowerCase()}-report.xlsx`,
                            reportTabs.find((t) => t.id === sc)?.label || 'تقرير',
                            ['الرمز', 'التاريخ', 'النوع', 'الطرف', 'الإجمالي', 'المدفوع', 'المتبقي', 'الحالة'],
                            reportDocs.map((d) => [d.code, d.date, labelKind(d.kind, ctx.lang), d.party_name || '', d.total, d.paid, d.remaining, d.status]),
                            [ctx.settings.name, reportTabs.find((t) => t.id === sc)?.label || 'تقرير'],
                          )
                    }
                    className={btnEmerald}
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      sc === 'ORV-102'
                        ? exportRowsCSV(
                            'orvex-inventory-valuation.csv',
                            ['الكود', 'الصنف', 'الكمية', 'سعر التكلفة', 'قيمة التكلفة', 'سعر البيع', 'القيمة البيعية', 'الحد الأدنى', 'التالف'],
                            inventoryRows.map((r) => [
                              r.item.sku,
                              r.item.name,
                              r.qty,
                              r.item.cost,
                              r.costVal,
                              r.item.price,
                              r.retailVal,
                              r.item.min_stock,
                              r.item.damagedQty,
                            ]),
                          )
                        : exportRowsCSV(
                            `orvex-${sc.toLowerCase()}-report.csv`,
                            ['الرمز', 'التاريخ', 'النوع', 'الطرف', 'الإجمالي', 'المدفوع', 'المتبقي', 'الحالة'],
                            reportDocs.map((d) => [d.code, d.date, labelKind(d.kind, ctx.lang), d.party_name || '', d.total, d.paid, d.remaining, d.status]),
                          )
                    }
                    className={btnSecondary}
                  >
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadFile(
                        'orvex-report.json',
                        JSON.stringify(
                          {
                            screen: sc,
                            filters: { repFromDate, repToDate, repPartyId, repEmployeeId, repWarehouseId },
                            docs: reportDocs,
                            inventoryValuation: sc === 'ORV-102' ? inventoryRows : undefined,
                            trialBalance: acc?.trialBalance,
                            income: acc?.incomeStatement,
                            cashFlow: acc?.cashFlow,
                            aging: agingData,
                            custody: ctx.custodyList,
                          },
                          null,
                          2,
                        ),
                        'application/json',
                      )
                    }
                    className={btnSecondary}
                  >
                    <Download className="w-4 h-4" />
                    <span>JSON</span>
                  </button>
                </>
              )}
              <PrintButton />
            </div>
          }
        />
        <SectionTabs tabs={reportTabs} activeId={reportTabs.some((t) => t.id === sc) ? sc : 'ORV-098'} onSelect={(id) => ctx.go(id)} />

        {/* Summary Quick Cards (6 balanced 2/3-column grid) */}
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
          <button type="button" onClick={() => ctx.go('ORV-099')} className={`${cardCls} p-3 text-start hover:border-[var(--brand)] active:border-[var(--brand)] cursor-pointer transition-colors ${sc === 'ORV-099' ? 'ring-1 ring-[var(--brand)]' : ''}`}>
            <div className="text-[11px] text-[var(--text-muted)] font-medium">المبيعات والمشتريات</div>
            <div className="font-bold text-sm text-[var(--brand)] mt-1 tabular-nums">{formatMoney(Number(ctx.dashboard?.metrics?.salesTotal || 0), curr, ctx.lang)}</div>
          </button>
          <button type="button" onClick={() => ctx.go('ORV-100')} className={`${cardCls} p-3 text-start hover:border-[var(--brand)] active:border-[var(--brand)] cursor-pointer transition-colors ${sc === 'ORV-100' ? 'ring-1 ring-[var(--brand)]' : ''}`}>
            <div className="text-[11px] text-[var(--text-muted)] font-medium">أعمار الديون</div>
            <div className="font-bold text-sm text-[var(--warning)] mt-1 tabular-nums">{formatMoney(agingData?.buckets.total || 0, curr, ctx.lang)}</div>
          </button>
          <button type="button" onClick={() => ctx.go('ORV-101')} className={`${cardCls} p-3 text-start hover:border-[var(--brand)] active:border-[var(--brand)] cursor-pointer transition-colors ${sc === 'ORV-101' ? 'ring-1 ring-[var(--brand)]' : ''}`}>
            <div className="text-[11px] text-[var(--text-muted)] font-medium">العهدة والمصروفات</div>
            <div className="font-bold text-sm text-[var(--expense)] mt-1 tabular-nums">{formatMoney(Number(ctx.dashboard?.metrics?.expensesTotal || 0), curr, ctx.lang)}</div>
          </button>
          <button type="button" onClick={() => ctx.go('ORV-102')} className={`${cardCls} p-3 text-start hover:border-[var(--brand)] active:border-[var(--brand)] cursor-pointer transition-colors ${sc === 'ORV-102' ? 'ring-1 ring-[var(--brand)]' : ''}`}>
            <div className="text-[11px] text-[var(--text-muted)] font-medium">تقييم المخزون والجرد</div>
            <div className="font-bold text-sm text-[var(--brand)] mt-1 tabular-nums">{formatMoney(invTotalCostVal, curr, ctx.lang)}</div>
          </button>
          <button type="button" onClick={() => ctx.go('ORV-104')} className={`${cardCls} p-3 text-start hover:border-[var(--brand)] active:border-[var(--brand)] cursor-pointer transition-colors ${sc === 'ORV-104' ? 'ring-1 ring-[var(--brand)]' : ''}`}>
            <div className="text-[11px] text-[var(--text-muted)] font-medium">الأرباح والتسويات</div>
            <div className="font-bold text-sm text-[var(--income)] mt-1 tabular-nums">{formatMoney(acc?.incomeStatement.profit || 0, curr, ctx.lang)}</div>
          </button>
          <button type="button" onClick={() => ctx.go('ORV-103')} className={`${cardCls} p-3 text-start hover:border-[var(--brand)] active:border-[var(--brand)] cursor-pointer transition-colors`}>
            <div className="text-[11px] text-[var(--text-muted)] font-medium">الأهداف والعمولات</div>
            <div className="font-bold text-sm text-[var(--income)] mt-1 tabular-nums">
              {targetsList.length > 0 ? `${avgTargetPct}% إنجاز (${targetsList.length})` : 'عرض الأهداف ›'}
            </div>
          </button>
        </div>

        {/* Direct Filters Panel */}
        <div className={`${cardCls} p-3.5 space-y-2.5 no-print`}>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {[
              { id: 'all', label: 'كل الفترات', from: '', to: '' },
              { id: 'today', label: 'اليوم', from: todayStr, to: todayStr },
              { id: 'month', label: 'هذا الشهر', from: monthStartStr, to: todayStr },
              { id: 'last30', label: 'آخر 30 يوماً', from: last30Str, to: todayStr },
            ].map((p) => {
              const active = repFromDate === p.from && repToDate === p.to;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setRepFromDate(p.from);
                    setRepToDate(p.to);
                  }}
                  className={`min-h-[40px] px-3 rounded-[var(--r-sm)] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'orvex-pri-grad font-bold' : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--border)]'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">من تاريخ</label>
              <input type="date" className={inputCls} value={repFromDate} onChange={(e) => setRepFromDate(e.target.value)} />
            </div>
            <div>
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">إلى تاريخ</label>
              <input type="date" className={inputCls} value={repToDate} onChange={(e) => setRepToDate(e.target.value)} />
            </div>
            <div className="col-span-2 md:col-span-1">
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">بحث</label>
              <input
                className={inputCls}
                value={repSearch}
                onChange={(e) => setRepSearch(e.target.value)}
                placeholder="رمز المستند أو الصنف..."
              />
            </div>
            <select className={inputCls} value={repPartyId} onChange={(e) => setRepPartyId(e.target.value)} aria-label="تصفية بالعميل أو المورد">
              <option value="">كل العملاء والموردين</option>
              {ctx.parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.type === 'customer' ? 'عميل' : 'مورد'})
                </option>
              ))}
            </select>
            <select className={inputCls} value={repEmployeeId} onChange={(e) => setRepEmployeeId(e.target.value)} aria-label="تصفية بالمندوب">
              <option value="">كل المندوبين والموظفين</option>
              {(ctx.ops?.employees || []).map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}
                </option>
              ))}
            </select>
            {ctx.warehouses.length > 0 && (
              <select className={inputCls} value={repWarehouseId} onChange={(e) => setRepWarehouseId(e.target.value)} aria-label="تصفية بالمستودع">
                <option value="">كل المستودعات</option>
                {ctx.warehouses.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          {hasReportFilters && (
            <button
              type="button"
              onClick={() => {
                setRepFromDate('');
                setRepToDate('');
                setRepPartyId('');
                setRepEmployeeId('');
                setRepWarehouseId('');
                setRepSearch('');
              }}
              className={`${btnSecondary} w-full md:w-auto text-xs`}
            >
              إعادة ضبط الفلاتر
            </button>
          )}
        </div>

        {/* Specific Analytics Strip per Tab */}
        {sc === 'ORV-099' && (
          <div className={`${cardCls} p-3.5 grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs`}>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--text-muted)]">إجمالي المبيعات ونقاط البيع</div>
              <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--income)]">{formatMoney(totalSalesDoc, curr, ctx.lang)}</div>
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--text-muted)]">مردودات المبيعات</div>
              <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--expense)]">{formatMoney(totalSaleRetDoc, curr, ctx.lang)}</div>
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--text-muted)]">إجمالي المشتريات</div>
              <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--brand)]">{formatMoney(totalPurchaseDoc, curr, ctx.lang)}</div>
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--text-muted)]">مردودات المشتريات</div>
              <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--warning)]">{formatMoney(totalPurRetDoc, curr, ctx.lang)}</div>
            </div>
          </div>
        )}

        {sc === 'ORV-100' && (
          <div className={`${cardCls} p-3.5 grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs`}>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--text-muted)]">إجمالي التحصيلات والأقساط</div>
              <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--income)]">{formatMoney(totalReceiptsDoc, curr, ctx.lang)}</div>
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--text-muted)]">سندات الصرف للموردين</div>
              <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--expense)]">{formatMoney(totalPaymentsDoc, curr, ctx.lang)}</div>
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--text-muted)]">ذمم متجاوزة 30 يوماً</div>
              <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--warning)]">{formatMoney(overdueReceivables, curr, ctx.lang)}</div>
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--text-muted)]">فواتير ذات متبقي مفتوح</div>
              <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--text)]">{ctx.docs.filter((d) => d.remaining > 0 && d.status === 'posted').length}</div>
            </div>
          </div>
        )}

        {sc === 'ORV-101' && (
          <div className={`${cardCls} p-3.5 space-y-3`}>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[11px] text-[var(--text-muted)]">إجمالي العهد النقدية (1005)</div>
                <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--brand)]">{formatMoney(totalCustodyCash, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[11px] text-[var(--text-muted)]">بضاعة العهدة بالتكلفة (1260)</div>
                <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--income)]">{formatMoney(totalCustodyGoods, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[11px] text-[var(--text-muted)]">إجمالي المصروفات (ضمن التصفية)</div>
                <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--expense)]">{formatMoney(totalExpensesDoc, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[11px] text-[var(--text-muted)]">مستحقات للمندوبين (2150)</div>
                <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--warning)]">{formatMoney(totalOwedToReps, curr, ctx.lang)}</div>
              </div>
            </div>

            {expenseByItem.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[var(--border)]">
                <div className="text-xs font-bold text-[var(--text)]">تحليل المصروفات حسب البند والمصدر</div>
                {expenseBySource.length > 0 && (
                  <div className="flex flex-wrap gap-2 text-[11px]">
                    {expenseBySource.map(([src, amt]) => (
                      <div key={src} className="px-2.5 py-1.5 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border)] tabular-nums">
                        <span className="text-[var(--text-muted)]">{src}: </span>
                        <span className="font-bold text-[var(--expense)]">{formatMoney(amt, curr, ctx.lang)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="divide-y divide-[var(--border)] text-xs">
                  {expenseByItem.slice(0, 8).map(([itemLabel, amt]) => (
                    <div key={itemLabel} className="py-2 flex items-center justify-between gap-2">
                      <span className="font-medium text-[var(--text)] truncate">{itemLabel}</span>
                      <span className="font-bold tabular-nums text-[var(--expense)] shrink-0">{formatMoney(amt, curr, ctx.lang)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {ctx.custodyList.length > 0 && (
              <div className="divide-y divide-[var(--border)] pt-2 border-t border-[var(--border)]">
                {ctx.custodyList.map((c) => (
                  <div key={c.repId} className="py-2.5 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[var(--text)]">{c.employee.name}</span>
                      <span className="font-mono-num font-bold text-[var(--brand)]">نقدي: {formatMoney(c.cash, curr, ctx.lang)}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono-num text-[var(--text-muted)]">
                      <span>بضاعة: {formatMoney(c.goods, curr, ctx.lang)}</span>
                      <span className="text-[var(--expense)]">مصروف: {formatMoney(c.expenses, curr, ctx.lang)}</span>
                      <span>له: {formatMoney(c.owedToRep, curr, ctx.lang)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {sc === 'ORV-102' && (
          <div className="space-y-3" data-testid="inventory-report-panel">
            <div className={`${cardCls} p-3.5 grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs`}>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[11px] text-[var(--text-muted)]">قيمة المخزون بالتكلفة</div>
                <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--brand)]">{formatMoney(invTotalCostVal, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[11px] text-[var(--text-muted)]">القيمة البيعية المتوقعة</div>
                <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--income)]">{formatMoney(invTotalRetailVal, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[11px] text-[var(--text-muted)]">أصناف بلغت حد الطلب / نفدت</div>
                <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--warning)]">
                  {invLowStockRows.length} منخفض · {invOutOfStockCount} نافد
                </div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[11px] text-[var(--text-muted)]">كميات التالف والمعزول</div>
                <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--expense)]">{formatNum(invDamagedQty)}</div>
              </div>
            </div>

            {/* Desktop Inventory Valuation Table */}
            <div className="hidden md:block orvex-table-wrap">
              <table className="orvex-table">
                <thead>
                  <tr>
                    <th>الكود</th>
                    <th>الصنف</th>
                    <th className="text-end">الرصيد</th>
                    <th className="text-end">الحد الأدنى</th>
                    <th className="text-end">قيمة التكلفة</th>
                    <th className="text-end">القيمة البيعية</th>
                  </tr>
                </thead>
                <tbody>
                  {inventoryRows.map(({ item, qty, costVal, retailVal }) => {
                    const isOut = qty <= 0;
                    const isLow = qty > 0 && qty <= Number(item.min_stock || 0);
                    return (
                      <tr key={item.id}>
                        <td className="font-mono-num text-[var(--text-muted)]">{item.sku || '—'}</td>
                        <td className="font-bold text-[var(--text)]">{item.name}</td>
                        <td className={`text-end font-mono-num font-bold ${isOut ? 'text-[var(--expense)]' : isLow ? 'text-[var(--warning)]' : 'text-[var(--income)]'}`}>
                          {formatNum(qty)} {item.unit_name || ''}
                        </td>
                        <td className="text-end font-mono-num text-[var(--text-muted)]">{formatNum(item.min_stock)}</td>
                        <td className="text-end font-mono-num font-bold text-[var(--brand)]">{formatMoney(costVal, curr, ctx.lang)}</td>
                        <td className="text-end font-mono-num text-[var(--text)]">{formatMoney(retailVal, curr, ctx.lang)}</td>
                      </tr>
                    );
                  })}
                  {inventoryRows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-center text-xs text-[var(--text-muted)] py-6">لا توجد أصناف مخزنية مطابقة للتصفية.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className={`md:hidden ${cardCls} divide-y divide-[var(--border)]`}>
              {inventoryRows.map(({ item, qty, costVal }) => {
                const isOut = qty <= 0;
                const isLow = qty > 0 && qty <= Number(item.min_stock || 0);
                return (
                  <div key={item.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-[13px] text-[var(--text)] truncate">{item.name}</div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                        {item.sku} · {item.unit_name || 'وحدة'} · حد أدنى: {formatNum(item.min_stock)}
                        {item.damagedQty > 0 ? ` · تالف: ${formatNum(item.damagedQty)}` : ''}
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className={`font-bold tabular-nums ${isOut ? 'text-[var(--expense)]' : isLow ? 'text-[var(--warning)]' : 'text-[var(--text)]'}`}>
                        {formatNum(qty)} {item.unit_name || ''}
                      </div>
                      <div className="text-[11px] text-[var(--brand)] font-semibold tabular-nums">{formatMoney(costVal, curr, ctx.lang)}</div>
                    </div>
                  </div>
                );
              })}
              {inventoryRows.length === 0 && (
                <div className="p-5 text-center text-xs text-[var(--text-muted)]">لا توجد أصناف مخزنية مطابقة للتصفية.</div>
              )}
            </div>
          </div>
        )}

        {sc === 'ORV-104' && acc?.incomeStatement && (
          <div className={`${cardCls} p-3.5 grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs`}>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--text-muted)]">مجمل الربح</div>
              <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--brand)]">{formatMoney(acc.incomeStatement.grossProfit, curr, ctx.lang)}</div>
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--text-muted)]">صافي الربح المحاسبي</div>
              <div className={`font-bold text-sm tabular-nums mt-0.5 ${acc.incomeStatement.profit >= 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                {formatMoney(acc.incomeStatement.profit, curr, ctx.lang)}
              </div>
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--text-muted)]">الإهلاك المحاسبي (6200)</div>
              <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--warning)]">{formatMoney(acc.incomeStatement.depreciation, curr, ctx.lang)}</div>
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[11px] text-[var(--text-muted)]">التسويات والفروقات (6100)</div>
              <div className="font-bold text-sm tabular-nums mt-0.5 text-[var(--text)]">{formatMoney(acc.incomeStatement.adjustments, curr, ctx.lang)}</div>
            </div>
          </div>
        )}

        {['ORV-098', 'ORV-099', 'ORV-104'].includes(sc) && (
          <SmartAnalyticsPanel ctx={ctx} />
        )}

        {/* Debt Aging Panel */}
        {(sc === 'ORV-098' || sc === 'ORV-100' || !['ORV-099', 'ORV-101', 'ORV-102', 'ORV-104'].includes(sc)) && (
          <div className={`${cardCls} p-4 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-[13px] text-[var(--text)]">
                أعمار الديون ({agingType === 'receivable' ? 'ذمم العملاء' : 'ذمم الموردين'})
              </h3>
              <div className="flex gap-1.5 no-print">
                <button type="button" onClick={() => setAgingType('receivable')} className={agingType === 'receivable' ? btnPrimary : btnSecondary}>
                  ذمم العملاء
                </button>
                <button type="button" onClick={() => setAgingType('payable')} className={agingType === 'payable' ? btnPrimary : btnSecondary}>
                  ذمم الموردين
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[11px] text-[var(--text-muted)]">0–30 يوماً</div>
                <div className="font-bold mt-0.5 tabular-nums text-[var(--text)]">{formatMoney(agingData?.buckets.current || 0, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[11px] text-[var(--text-muted)]">31–60 يوماً</div>
                <div className="font-bold mt-0.5 text-[var(--warning)] tabular-nums">{formatMoney(agingData?.buckets.d31_60 || 0, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[11px] text-[var(--text-muted)]">61–90 يوماً</div>
                <div className="font-bold mt-0.5 text-[var(--warning)] tabular-nums">{formatMoney(agingData?.buckets.d61_90 || 0, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[11px] text-[var(--text-muted)]">+90 يوماً</div>
                <div className="font-bold mt-0.5 text-[var(--expense)] tabular-nums">{formatMoney(agingData?.buckets.d90_plus || 0, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--primary-soft)] border border-[var(--brand)]/25 col-span-2 md:col-span-1 flex md:flex-col items-center md:items-start justify-between">
                <span className="text-[11px] text-[var(--brand)] font-semibold">الإجمالي القائم</span>
                <span className="font-bold text-[var(--brand)] tabular-nums md:mt-0.5">{formatMoney(agingData?.buckets.total || 0, curr, ctx.lang)}</span>
              </div>
            </div>

            {(agingData?.parties || []).length > 0 && (
              <div className="divide-y divide-[var(--border)]">
                {(agingData?.parties || []).map((row) => (
                  <div key={row.partyId} className="py-2.5 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[var(--text)] truncate">{row.partyName}</span>
                      <span className="font-mono-num font-bold text-[var(--brand)] shrink-0">{formatMoney(row.total, curr, ctx.lang)}</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1 text-[10.5px] font-mono-num text-[var(--text-muted)]">
                      <span>0-30: {formatNum(row.current)}</span>
                      <span className="text-[var(--warning)]">31-60: {formatNum(row.d31_60)}</span>
                      <span className="text-[var(--warning)]">61-90: {formatNum(row.d61_90)}</span>
                      <span className="text-[var(--expense)] text-end">+90: {formatNum(row.d90_plus)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Desktop Report Documents Table */}
        <div className="hidden md:block orvex-table-wrap">
          <table className="orvex-table">
            <thead>
              <tr>
                <th>المرجع</th>
                <th>النوع</th>
                <th>الطرف / البيان</th>
                <th>التاريخ</th>
                <th>الحالة</th>
                <th className="text-end">الإجمالي</th>
              </tr>
            </thead>
            <tbody>
              {reportDocs.slice(0, 60).map((d) => (
                <tr key={d.id}>
                  <td className="font-mono-num font-bold text-[var(--brand)]">{d.code}</td>
                  <td><Chip tone="neutral" label={labelKind(d.kind, ctx.lang)} /></td>
                  <td className="font-bold text-[var(--text)]">{d.party_name || d.memo || 'عام'}</td>
                  <td dir="ltr" className="font-mono-num text-[var(--text-muted)]">{formatDateAr(d.date, ctx.lang)}</td>
                  <td><Chip tone={d.status === 'posted' ? 'income' : 'warning'} label={d.status === 'posted' ? 'مرحل' : d.status} /></td>
                  <td className="text-end font-mono-num font-bold text-[var(--text)]">{formatMoney(d.total, d.currency || curr, ctx.lang)}</td>
                </tr>
              ))}
              {reportDocs.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center text-xs text-[var(--text-muted)] py-6">لا توجد مستندات ضمن هذا التصنيف بعد.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="md:hidden space-y-2">
          {reportDocs.slice(0, 60).map((d) => (
            <div key={d.id} className={`${cardCls} p-3.5 flex items-start justify-between gap-2.5`}>
              <div className="min-w-0">
                <div className="font-bold text-[13px] text-[var(--text)] leading-snug truncate">{d.party_name || d.memo || 'عام'}</div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                  {d.code} · {labelKind(d.kind, ctx.lang)} · <span dir="ltr" className="inline-block">{formatDateAr(d.date, ctx.lang)}</span>
                </div>
              </div>
              <div className="text-end shrink-0">
                <div className="font-bold text-[13px] tabular-nums text-[var(--text)]">{formatMoney(d.total, d.currency || curr, ctx.lang)}</div>
                <div className="text-[11px] text-[var(--text-muted)]">{d.status}</div>
              </div>
            </div>
          ))}
          {reportDocs.length === 0 && (
            <div className={`${cardCls} p-5 text-center text-xs text-[var(--text-muted)]`}>لا توجد مستندات ضمن هذا التصنيف بعد.</div>
          )}
        </div>
      </div>
    );
  }

  // ==================== ORV-121..125 INSTALLMENTS ====================
  if (['ORV-121', 'ORV-122', 'ORV-123', 'ORV-124', 'ORV-125'].includes(sc)) {
    const eligDocs = ctx.docs.filter((d) => (d.kind === 'sale' || d.kind === 'pos') && d.remaining > 0 && d.status === 'posted');
    const plans = ctx.ops?.installments || [];
    const instTabs = [
      { id: 'ORV-121', label: ctx.lang === 'ar' ? 'خطط التقسيط' : 'Installment Plans', count: plans.length },
      ctx.can('ORV-124', 'edit') ? { id: 'ORV-124', label: ctx.lang === 'ar' ? 'سياسة التقسيط' : 'Policy' } : null,
    ].filter((x): x is NonNullable<typeof x> => Boolean(x));

    return (
      <div className="space-y-3">
        <ScreenHeader code={sc} lang={ctx.lang} />
        <SectionTabs tabs={instTabs} activeId={sc === 'ORV-124' ? 'ORV-124' : 'ORV-121'} onSelect={(id) => ctx.go(id)} />
        {sc === 'ORV-124' ? (
          <div className={`${cardCls} p-4 space-y-3`}>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الحد الأدنى للدفعة الأولى (%)</label>
              <input type="number" className={`${inputCls} font-mono-num`} value={instPolicyMinDown} onChange={(e) => setInstPolicyMinDown(Number(e.target.value))} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">أقصى عدد للأقساط</label>
              <input type="number" className={`${inputCls} font-mono-num`} value={instPolicyMaxCount} onChange={(e) => setInstPolicyMaxCount(Number(e.target.value))} />
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await apiFetch('/api/kv/installmentPolicy', {
                    method: 'POST',
                    body: JSON.stringify({ value: { minDownPct: instPolicyMinDown, maxCount: instPolicyMaxCount } }),
                  });
                  ctx.notify('تم حفظ سياسة التقسيط', 'ok');
                } catch (err) {
                  ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ السياسة', 'err');
                }
              }}
              className={`${btnPrimary} w-full`}
            >
              حفظ السياسة
            </button>
          </div>
        ) : (
          <>
            {ctx.can('ORV-121', 'add') && (
              <div className={`${cardCls} p-3.5 space-y-2.5`}>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الفاتورة الآجلة</label>
                  <select className={inputCls} value={instDocId} onChange={(e) => setInstDocId(e.target.value)}>
                    <option value="">اختر الفاتورة...</option>
                    {eligDocs.map((d) => (
                      <option key={d.id} value={d.id}>{d.code} — {d.party_name} (متبقي: {formatNum(d.remaining)})</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الدفعة المقدمة</label>
                    <input type="number" className={`${inputCls} font-mono-num`} value={instDown} onChange={(e) => setInstDown(Number(e.target.value))} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">عدد الأقساط</label>
                    <input type="number" className={`${inputCls} font-mono-num`} value={instCount} onChange={(e) => setInstCount(Number(e.target.value))} />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await apiFetch('/api/installments', {
                        method: 'POST',
                        body: JSON.stringify({ docId: instDocId, downPayment: instDown, count: instCount, freq: instFreq }),
                      });
                      await ctx.refreshAll();
                      ctx.notify('تم إنشاء جدول الأقساط', 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر الجدولة', 'err');
                    }
                  }}
                  className={`${btnPrimary} w-full`}
                >
                  جدولة الأقساط
                </button>
              </div>
            )}

            <div className="space-y-2.5">
              {plans.map((pl) => {
                const sched = JSON.parse(pl.schedule_json || '[]') as Array<{ id: string; no: number; due: string; amount: number; paid: number; status: string }>;
                return (
                  <div key={pl.id} className={`${cardCls} p-3.5 space-y-2.5`}>
                    <div className="font-bold text-[13px] text-[var(--text)]">
                      خطة عميل: {pl.party_name} · <span className="font-mono-num text-[var(--brand)]">{formatMoney(pl.total_amount, curr, ctx.lang)}</span>
                    </div>
                    <div className="space-y-2">
                      {sched.map((row) => (
                        <div key={row.id} className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-bold font-mono-num text-[var(--text)]">قسط #{row.no} · {row.due}</div>
                            <div className="text-[11px] text-[var(--text-muted)] mt-0.5 font-mono-num">
                              {formatMoney(row.amount, curr, ctx.lang)} · مدفوع: {formatNum(row.paid)}
                            </div>
                          </div>
                          {row.status !== 'paid' && ctx.can('ORV-121', 'post') && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await ctx.postDoc({
                                    kind: 'installment_payment',
                                    partyId: pl.party_id,
                                    planId: pl.id,
                                    scheduleId: row.id,
                                    amount: row.amount - (row.paid || 0),
                                  });
                                } catch (err) {
                                  ctx.notify(err instanceof Error ? err.message : 'تعذر سداد القسط', 'err');
                                }
                              }}
                              className={btnEmerald}
                            >
                              سداد
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
              {plans.length === 0 && <div className={`${cardCls} p-5 text-center text-xs text-[var(--text-muted)]`}>لا توجد خطط تقسيط مجدولة بعد.</div>}
            </div>
          </>
        )}
      </div>
    );
  }

  // ==================== ORV-126..129 FIXED ASSETS ====================
  if (['ORV-126', 'ORV-127', 'ORV-128', 'ORV-129'].includes(sc)) {
    const assets = ctx.ops?.assets || [];
    const activeDisposalAsset = assets.find((a) => a.id === dispAssetId);
    const activeDisposalBv = activeDisposalAsset ? Math.max(0, activeDisposalAsset.cost - activeDisposalAsset.accum) : 0;
    return (
      <div className="space-y-3">
        <ScreenHeader code={sc} lang={ctx.lang} actions={<PrintButton />} />
        {ctx.can('ORV-126', 'add') && (
          <div className={`${cardCls} p-3.5 space-y-2.5`}>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">اسم الأصل الثابت</label>
                <input className={inputCls} value={assetName} onChange={(e) => setAssetName(e.target.value)} placeholder="جهاز / مركبة" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">التصنيف</label>
                <input className={inputCls} value={assetCat} onChange={(e) => setAssetCat(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">التكلفة</label>
                <input type="number" className={`${inputCls} tabular-nums`} value={assetCost} onChange={(e) => setAssetCost(Number(e.target.value))} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">العمر (سنوات)</label>
                <input type="number" min={1} className={`${inputCls} tabular-nums`} value={assetLife} onChange={(e) => setAssetLife(Math.max(1, Number(e.target.value) || 1))} />
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await apiFetch('/api/assets', { method: 'POST', body: JSON.stringify({ name: assetName, category: assetCat, cost: assetCost, lifeYears: assetLife }) });
                  setAssetName('');
                  await ctx.refreshAll();
                  ctx.notify('تم شراء وإثبات الأصل الثابت محاسبياً', 'ok');
                } catch (err) {
                  ctx.notify(err instanceof Error ? err.message : 'تعذر الإضافة', 'err');
                }
              }}
              className={`${btnPrimary} w-full`}
            >
              <Landmark className="w-4 h-4" />
              <span>تسجيل أصل ثابت</span>
            </button>
          </div>
        )}

        {activeDisposalAsset && ctx.can('ORV-126', 'post') && (
          <div className={`${cardCls} p-4 border-[var(--expense)]/40 space-y-3`}>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-[13px] text-[var(--text)] truncate">استبعاد / بيع أصل: {activeDisposalAsset.name}</div>
                <div className="text-xs text-[var(--text-muted)]">
                  القيمة الدفترية: <strong className="tabular-nums text-[var(--text)]">{formatMoney(activeDisposalBv, curr, ctx.lang)}</strong>
                </div>
              </div>
              <button type="button" onClick={() => setDispAssetId('')} className={btnSecondary}>إلغاء</button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">سعر البيع الفعلي ({curr})</label>
              <input
                type="number"
                min={0}
                className={`${inputCls} tabular-nums`}
                value={dispPrice}
                onChange={(e) => setDispPrice(Number(e.target.value))}
              />
            </div>
            <div className="flex items-center justify-between text-xs font-medium text-[var(--text-muted)] tabular-nums">
              <span>ربح/خسارة التخارج</span>
              <strong className={dispPrice - activeDisposalBv >= 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}>{formatMoney(dispPrice - activeDisposalBv, curr, ctx.lang)}</strong>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await ctx.postDoc({
                    kind: 'asset_disposal',
                    assetId: activeDisposalAsset.id,
                    salePrice: Number(dispPrice || 0),
                    memo: `تخارج أصل: ${activeDisposalAsset.name}`,
                  });
                  setDispAssetId('');
                  setDispPrice(0);
                } catch (err) {
                  ctx.notify(err instanceof Error ? err.message : 'تعذر تنفيذ التخارج', 'err');
                }
              }}
              className={`${btnDanger} w-full`}
            >
              تأكيد التخارج والترحيل
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {assets.map((as) => {
            const bv = Math.max(0, as.cost - as.accum);
            const monthlyDep = Math.round((as.cost / Math.max(1, as.life_years * 12)) * 100) / 100;
            return (
              <div key={as.id} className={`${cardCls} p-3.5 space-y-2`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-[13px] text-[var(--text)] truncate">{as.name}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{as.category}</div>
                  </div>
                  <Chip tone={as.status === 'active' ? 'income' : 'neutral'} label={as.status === 'active' ? `نشط · ${as.life_years} س` : 'مُتخارج'} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-[var(--text-muted)]">
                  <span>التكلفة: {formatMoney(as.cost, curr, ctx.lang)}</span>
                  <span>مجمع: <strong className="text-[var(--warning)]">{formatMoney(as.accum, curr, ctx.lang)}</strong></span>
                  <span>الدفترية: <strong className="text-[var(--income)]">{formatMoney(bv, curr, ctx.lang)}</strong></span>
                </div>
                {as.status === 'active' && ctx.can('ORV-126', 'post') && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await ctx.postDoc({ kind: 'depreciation', assetId: as.id, amount: monthlyDep, memo: `إهلاك شهري: ${as.name}` });
                        } catch (err) {
                          ctx.notify(err instanceof Error ? err.message : 'تعذر ترحيل قسط الإهلاك', 'err');
                        }
                      }}
                      className={btnSecondary}
                    >
                      إهلاك ({formatNum(monthlyDep)})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDispAssetId(as.id);
                        setDispPrice(bv);
                      }}
                      className={btnDanger}
                    >
                      تخارج / بيع
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {assets.length === 0 && <div className={`${cardCls} md:col-span-2 p-5 text-center text-xs text-[var(--text-muted)]`}>لا توجد أصول ثابتة مسجلة.</div>}
        </div>
      </div>
    );
  }

  return null;
}
