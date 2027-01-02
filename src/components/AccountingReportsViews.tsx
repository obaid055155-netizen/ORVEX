import React, { useEffect, useState } from 'react';
import { AlertTriangle, BookOpen, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, Clock, Download, FileSpreadsheet, FileText, Landmark, Layers, Lock, MoreHorizontal, Pencil, Plus, Printer, RefreshCw, Scale, Search, Share2, SlidersHorizontal, Trash2, TrendingUp, Unlock, Wallet, X, XCircle } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AccountingOverview, AccountRow, AppCtx, CashFlowStatementData, DocRow, PaginatedDocsResponse, ReportsSummaryData } from '../lib/appTypes';
import { exportReportTablePDF, exportRowsXLSX } from '../lib/exportPdfExcel';
import { downloadFile, exportRowsCSV, formatDateAr, formatMoney, formatNum, getLocalDateOffset, getLocalToday, labelKind } from '../lib/i18n';
import { useDraftState } from '../lib/navContext';
import { printCurrentViewNative } from '../lib/nativeFiles';
import { useViewport } from '../lib/useViewport';
import { EntryScreenLayout } from './EntryScreenLayout';
import { SmartAnalyticsPanel } from './SmartAnalyticsPanel';
import { BottomSheet, Chip, ConfirmSheet, EmptyState, PrintButton, ScreenHeader, SectionTabs, btnDanger, btnEmerald, btnPrimary, btnSecondary, cardCls, inputCls, listGroupCls } from './UiPrimitives';
import { ModuleInternalNav } from './ModuleInternalNav';

interface AgingReportData {
  type: 'receivable' | 'payable';
  buckets: { current: number; d31_60: number; d61_90: number; d90_plus: number; total: number };
  parties: Array<{ partyId: string; partyName: string; current: number; d31_60: number; d61_90: number; d90_plus: number; total: number }>;
  docsCount: number;
}

export function AccountingReportsViews({ ctx }: { ctx: AppCtx }) {
  const { keyboardOpen } = useViewport();
  const sc = ctx.screen;
  const curr = ctx.settings.currency || 'SAR';
  const acc = ctx.accounting;

  // Chart of accounts form (ORV-088)
  const [accCode, setAccCode] = useDraftState(ctx, 'acc_code', '');
  const [accNameAr, setAccNameAr] = useDraftState(ctx, 'acc_name_ar', '');
  const [accType, setAccType] = useDraftState(ctx, 'acc_type', 'expense');

  // Manual journal entry (ORV-089)
  const [jMemo, setJMemo] = useDraftState(ctx, 'journal_memo', '');
  const [jDate, setJDate] = useDraftState(ctx, 'journal_date', getLocalToday());
  const [jLines, setJLines] = useDraftState(ctx, 'journal_lines', [
    { accountCode: '1000', debit: 0, credit: 0 },
    { accountCode: '3000', debit: 0, credit: 0 },
  ]);

  // Ledger selector (ORV-091)
  const [ledgerAcc, setLedgerAcc] = useDraftState(ctx, 'ledger_acc', '1000');

  // Cost center & Period closing (ORV-096/097)
  const [ccName, setCcName] = useDraftState(ctx, 'cc_name', '');
  const [ccCode, setCcCode] = useDraftState(ctx, 'cc_code', '');
  const [periodStr, setPeriodStr] = useDraftState(ctx, 'period_str', getLocalToday().slice(0, 7));
  const [periodReason, setPeriodReason] = useDraftState(ctx, 'period_reason', '');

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
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [accQuery, setAccQuery] = useState('');
  const [accTypeFilter, setAccTypeFilter] = useState<'all' | 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'>('all');
  const [accSaving, setAccSaving] = useState(false);
  const [editingAccount, setEditingAccount] = useState<{ id: string; code: string; nameAr: string; nameEn: string } | null>(null);
  const [pendingDeleteAccount, setPendingDeleteAccount] = useState<AccountRow | null>(null);
  const [jSubmitting, setJSubmitting] = useState(false);
  const [jSearch, setJSearch] = useState('');
  const [jKindFilter, setJKindFilter] = useState('all');
  const [jFromDate, setJFromDate] = useState('');
  const [jToDate, setJToDate] = useState('');
  const [expandedJournalId, setExpandedJournalId] = useState<string | null>(null);
  const [pendingVoidJournal, setPendingVoidJournal] = useState<{ docId: string; code: string } | null>(null);
  const [jVoidReason, setJVoidReason] = useState('');
  const [jVoidBusy, setJVoidBusy] = useState(false);
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerFromDate, setLedgerFromDate] = useState('');
  const [ledgerToDate, setLedgerToDate] = useState('');
  const [tbSearch, setTbSearch] = useState('');
  const [tbTypeFilter, setTbTypeFilter] = useState<'all' | 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'>('all');
  const [exportMenuOpen, setExportMenuOpen] = useState<'tb' | 'stmt' | 'rep' | null>(null);
  const [repAdvOpen, setRepAdvOpen] = useState(false);
  const [addCostCenterOpen, setAddCostCenterOpen] = useState(false);
  const [ccSaving, setCcSaving] = useState(false);
  const [ccSearch, setCcSearch] = useState('');
  const [ccStatusFilter, setCcStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [editingCc, setEditingCc] = useState<{ id: string; name: string; code: string; active: number } | null>(null);
  const [pendingDeleteCc, setPendingDeleteCc] = useState<{ id: string; name: string; code: string } | null>(null);
  const [periodBusy, setPeriodBusy] = useState(false);
  const [periodSearch, setPeriodSearch] = useState('');
  const [periodFilter, setPeriodFilter] = useState<'all' | 'closed' | 'reopened'>('all');
  const [pendingPeriodAction, setPendingPeriodAction] = useState<{ mode: 'close' | 'reopen'; period: string } | null>(null);
  const [periodActionReason, setPeriodActionReason] = useState('');
  const [addAssetOpen, setAddAssetOpen] = useState(false);
  const [assetPayMethod, setAssetPayMethod] = useState<'cash' | 'bank'>('cash');
  const [assetBusy, setAssetBusy] = useState(false);
  const [assetSearch, setAssetSearch] = useState('');
  const [assetStatusFilter, setAssetStatusFilter] = useState<'all' | 'active' | 'disposed'>('all');
  const [editingAsset, setEditingAsset] = useState<{ id: string; name: string; category: string; lifeYears: number } | null>(null);
  const [incScope, setIncScope] = useState<'all' | 'fiscal_year'>('all');
  const [cfPreset, setCfPreset] = useState<'all' | 'month' | 'fiscal_year' | 'custom'>('all');
  const [cfFrom, setCfFrom] = useState(() => `${getLocalToday().slice(0, 7)}-01`);
  const [cfTo, setCfTo] = useState(() => getLocalToday());
  const [cfData, setCfData] = useState<CashFlowStatementData | null>(null);
  const [cfLoading, setCfLoading] = useState(false);
  const [cfError, setCfError] = useState('');
  const [cfRetryTick, setCfRetryTick] = useState(0);

  const [repSummary, setRepSummary] = useState<ReportsSummaryData | null>(null);
  const [repPage, setRepPage] = useState(1);
  const [repDocsPage, setRepDocsPage] = useState<PaginatedDocsResponse | null>(null);
  const [repSubKind, setRepSubKind] = useState<'all' | 'sale' | 'sale_return' | 'purchase' | 'purchase_return' | 'quote_order'>('all');
  const [repStatusFilter, setRepStatusFilter] = useState<'all' | 'posted' | 'unpaid' | 'draft' | 'void'>('all');
  const [repLoading, setRepLoading] = useState(false);
  const [repError, setRepError] = useState('');
  const [repRetryTick, setRepRetryTick] = useState(0);
  const [agingError, setAgingError] = useState('');
  const [agingRetryTick, setAgingRetryTick] = useState(0);
  const [invStatusFilter, setInvStatusFilter] = useState<'all' | 'low' | 'out' | 'ok'>('all');
  const [repPeriodAcc, setRepPeriodAcc] = useState<AccountingOverview | null>(null);
  const [repPeriodAccLoading, setRepPeriodAccLoading] = useState(false);
  const [repPeriodAccError, setRepPeriodAccError] = useState('');
  const [repPeriodRetryTick, setRepPeriodRetryTick] = useState(0);

  // Fixed Assets Extended State (ORV-127 / ORV-128 / ORV-129)
  const [depAssetId, setDepAssetId] = useDraftState(ctx, 'dep_asset_id', '');
  const [depAmount, setDepAmount] = useDraftState(ctx, 'dep_amount', 0);
  const [depDate, setDepDate] = useDraftState(ctx, 'dep_date', getLocalToday());
  const [depMemo, setDepMemo] = useDraftState(ctx, 'dep_memo', '');
  const [dispMode, setDispMode] = useState<'sale' | 'scrap'>('sale');
  const [dispPayMethod, setDispPayMethod] = useState<'cash' | 'bank'>('cash');
  const [dispDate, setDispDate] = useDraftState(ctx, 'disp_date', getLocalToday());
  const [dispReason, setDispReason] = useDraftState(ctx, 'disp_reason', '');
  const [pendingConfirmDisposal, setPendingConfirmDisposal] = useState<{
    assetId: string;
    name: string;
    salePrice: number;
    bv: number;
    payMethod: 'cash' | 'bank';
    date: string;
    reason: string;
    memo: string;
  } | null>(null);
  const [pendingVoidAssetDoc, setPendingVoidAssetDoc] = useState<{ docId: string; code: string; kindLabel: string } | null>(null);
  const [assetVoidReason, setAssetVoidReason] = useState('');
  const [assetExportMenuOpen, setAssetExportMenuOpen] = useState(false);

  useEffect(() => {
    if (sc !== 'ORV-095') return;
    if (!ctx.online) return;
    if (cfPreset === 'custom' && cfFrom && cfTo && cfFrom > cfTo) {
      setCfError('تاريخ البداية يجب أن يسبق تاريخ النهاية.');
      return;
    }
    const today = getLocalToday();
    const qs = new URLSearchParams();
    if (cfPreset === 'month') {
      qs.set('from', `${today.slice(0, 7)}-01`);
      qs.set('to', today);
    } else if (cfPreset === 'fiscal_year') {
      qs.set('scope', 'fiscal_year');
    } else if (cfPreset === 'custom') {
      if (cfFrom) qs.set('from', cfFrom);
      if (cfTo) qs.set('to', cfTo);
    }
    const url = qs.toString() ? `/api/accounting/overview?${qs.toString()}` : '/api/accounting/overview';
    let cancelled = false;
    setCfLoading(true);
    setCfError('');
    apiFetch<AccountingOverview>(url)
      .then((res) => {
        if (!cancelled && res?.cashFlow) setCfData(res.cashFlow);
      })
      .catch((err) => {
        if (!cancelled) setCfError(err instanceof Error ? err.message : 'تعذر تحديث قائمة التدفقات النقدية.');
      })
      .finally(() => {
        if (!cancelled) setCfLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sc, cfPreset, cfFrom, cfTo, cfRetryTick, ctx.online, ctx.docs.length]);

  useEffect(() => {
    setRepPage(1);
  }, [sc, repFromDate, repToDate, repPartyId, repEmployeeId, repWarehouseId, repSearch, repSubKind, repStatusFilter]);

  useEffect(() => {
    if (!['ORV-098', 'ORV-099', 'ORV-100', 'ORV-101', 'ORV-102', 'ORV-103', 'ORV-104', 'ORV-105'].includes(sc)) return;
    if (!ctx.online) return;
    let cancelled = false;
    setAgingError('');
    apiFetch<AgingReportData>(`/api/reports/aging?type=${agingType}`)
      .then((d) => {
        if (!cancelled) setAgingData(d);
      })
      .catch((err) => {
        if (!cancelled) {
          setAgingData(null);
          setAgingError(err instanceof Error ? err.message : 'تعذر تحميل تقرير أعمار الديون.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sc, agingType, agingRetryTick, ctx.online, ctx.docs.length]);

  useEffect(() => {
    if (!['ORV-098', 'ORV-099', 'ORV-100', 'ORV-101', 'ORV-102', 'ORV-103', 'ORV-104', 'ORV-105'].includes(sc)) return;
    if (!ctx.online) return;
    if (repFromDate && repToDate && repFromDate > repToDate) {
      setRepError('تاريخ البداية يجب أن يسبق تاريخ النهاية.');
      setRepLoading(false);
      return;
    }
    let cancelled = false;
    const sumQs = new URLSearchParams();
    if (repFromDate) sumQs.set('from', repFromDate);
    if (repToDate) sumQs.set('to', repToDate);
    if (repPartyId) sumQs.set('partyId', repPartyId);
    if (repEmployeeId) sumQs.set('employeeId', repEmployeeId);
    if (repWarehouseId) sumQs.set('warehouseId', repWarehouseId);
    if (repSearch.trim()) sumQs.set('q', repSearch.trim());

    const orv099Kinds =
      repSubKind === 'sale'
        ? 'sale,pos'
        : repSubKind === 'sale_return'
          ? 'sale_return'
          : repSubKind === 'purchase'
            ? 'purchase'
            : repSubKind === 'purchase_return'
              ? 'purchase_return'
              : repSubKind === 'quote_order'
                ? 'quote,order'
                : 'sale,pos,sale_return,purchase,purchase_return,quote,order';

    const tabKinds =
      sc === 'ORV-099'
        ? orv099Kinds
        : sc === 'ORV-101'
          ? 'expense,custody_reinforce,custody_deliver,load'
          : sc === 'ORV-102'
            ? 'stocktake,stock_transfer,transfer,isolate,purchase,sale,pos,sale_return,purchase_return'
            : sc === 'ORV-104'
              ? 'manual_journal,depreciation,asset_buy,asset_disposal,stocktake,period_close,payroll,loan'
              : '';

    const docQs = new URLSearchParams(sumQs);
    docQs.set('paginated', '1');
    docQs.set('page', String(repPage));
    docQs.set('pageSize', '50');
    if (repStatusFilter !== 'all') docQs.set('status', repStatusFilter);
    if (tabKinds) docQs.set('kinds', tabKinds);
    if (sc === 'ORV-100') docQs.set('kinds', 'receipt,payment,installment_payment,sale,pos,purchase');

    const t = setTimeout(() => {
      setRepLoading(true);
      setRepError('');
      Promise.allSettled([
        apiFetch<ReportsSummaryData>(`/api/reports/summary?${sumQs.toString()}`),
        apiFetch<PaginatedDocsResponse>(`/api/docs?${docQs.toString()}`),
      ])
        .then(([sumRes, docsRes]) => {
          if (cancelled) return;
          if (sumRes.status === 'fulfilled') setRepSummary(sumRes.value);
          if (docsRes.status === 'fulfilled') setRepDocsPage(docsRes.value);
          if (sumRes.status === 'rejected' && docsRes.status === 'rejected') {
            const reason = docsRes.reason || sumRes.reason;
            setRepError(reason instanceof Error ? reason.message : 'تعذر تحميل بيانات التقرير.');
          } else if (docsRes.status === 'rejected') {
            setRepError(docsRes.reason instanceof Error ? docsRes.reason.message : 'تعذر تحميل مستندات التقرير.');
          }
        })
        .finally(() => {
          if (!cancelled) setRepLoading(false);
        });
    }, repSearch ? 180 : 0);

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [
    sc,
    agingType,
    repFromDate,
    repToDate,
    repPartyId,
    repEmployeeId,
    repWarehouseId,
    repSearch,
    repSubKind,
    repStatusFilter,
    repPage,
    repRetryTick,
    ctx.online,
    ctx.docs.length,
  ]);

  useEffect(() => {
    if (sc !== 'ORV-104') return;
    if (!repFromDate && !repToDate) {
      setRepPeriodAcc(null);
      setRepPeriodAccError('');
      setRepPeriodAccLoading(false);
      return;
    }
    if (!ctx.online) return;
    if (repFromDate && repToDate && repFromDate > repToDate) {
      setRepPeriodAccError('تاريخ البداية يجب أن يسبق تاريخ النهاية.');
      setRepPeriodAccLoading(false);
      return;
    }
    const qs = new URLSearchParams();
    if (repFromDate) qs.set('from', repFromDate);
    if (repToDate) qs.set('to', repToDate);
    let cancelled = false;
    setRepPeriodAccLoading(true);
    setRepPeriodAccError('');
    apiFetch<AccountingOverview>(`/api/accounting/overview?${qs.toString()}`)
      .then((res) => {
        if (!cancelled) setRepPeriodAcc(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setRepPeriodAcc(null);
          setRepPeriodAccError(err instanceof Error ? err.message : 'تعذر تحميل ملخص الأرباح للفترة.');
        }
      })
      .finally(() => {
        if (!cancelled) setRepPeriodAccLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sc, repFromDate, repToDate, repPeriodRetryTick, ctx.online, ctx.docs.length]);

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
    ctx.can('ORV-096', 'view') ? { id: 'ORV-096', label: ctx.lang === 'ar' ? 'مراكز التكلفة' : 'Cost Centers' } : null,
    ctx.can('ORV-097', 'view') ? { id: 'ORV-097', label: ctx.lang === 'ar' ? 'إقفال الفترات' : 'Closing' } : null,
  ].filter((x): x is NonNullable<typeof x> => Boolean(x));

  if (sc === 'ORV-087') {
    return (
      <div className="space-y-3" data-testid="accounting-hub-grid">
        <ScreenHeader
          code="ORV-087"
          lang={ctx.lang}
          subtitle=""
          actions={
            <button type="button" onClick={() => void ctx.refreshAll()} className={btnSecondary} title="تحديث البيانات">
              <RefreshCw className="w-4 h-4" />
              <span>تحديث</span>
            </button>
          }
        />

        {!acc ? (
          <div className={`${cardCls} p-4 text-center space-y-2`}>
            <div className="text-[13.5px] font-semibold text-[var(--text-muted)]">جاري تحميل المركز المحاسبي...</div>
            <button type="button" onClick={() => void ctx.refreshAll()} className={btnSecondary}>
              <RefreshCw className="w-4 h-4" />
              <span>إعادة التحاولة</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            <div className={`${cardCls} p-2.5 text-center`}>
              <div className="text-[11px] font-semibold text-[var(--text-muted)] truncate">الأصول</div>
              <div className="text-[13px] font-extrabold font-mono-num text-[var(--brand)] mt-0.5">
                {formatMoney(acc.balanceSheet.totalAssets || 0, curr, ctx.lang)}
              </div>
            </div>
            <div className={`${cardCls} p-2.5 text-center`}>
              <div className="text-[11px] font-semibold text-[var(--text-muted)] truncate">صافي الربح</div>
              <div className={`text-[13px] font-extrabold font-mono-num mt-0.5 ${(acc.incomeStatement.profit || 0) >= 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                {formatMoney(acc.incomeStatement.profit || 0, curr, ctx.lang)}
              </div>
            </div>
            <div className={`${cardCls} p-2.5 text-center`}>
              <div className="text-[11px] font-semibold text-[var(--text-muted)] truncate">ميزان المراجعة</div>
              <div className={`text-[12.5px] font-extrabold mt-0.5 ${acc.trialBalance.balanced ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                {acc.trialBalance.balanced ? 'متوازن ✓' : 'غير متوازن !'}
              </div>
            </div>
          </div>
        )}

        <ModuleInternalNav
          ctx={ctx}
          moduleId="accounting"
          activeScreen="ORV-087"
          mode="hub"
          metaByCode={{
            'ORV-092': acc?.trialBalance.balanced ? 'متوازن ومطابق' : 'غير متوازن',
            'ORV-093': formatMoney(acc?.incomeStatement.profit || 0, curr, ctx.lang),
            'ORV-094': formatMoney(acc?.balanceSheet.totalAssets || 0, curr, ctx.lang),
            'ORV-095': formatMoney(acc?.cashFlow?.cashAtEnd || 0, curr, ctx.lang),
            'ORV-088': `${acc?.accounts.length || 0} حساب`,
            'ORV-090': `${acc?.journals.length || 0} قيد مرحّل`,
            'ORV-097': `${acc?.closedPeriods.length || 0} فترة مقفلة`,
          }}
        />
      </div>
    );
  }

  if (sc === 'ORV-088') {
    const ACCOUNT_TYPE_LABELS: Record<string, string> = {
      asset: 'أصل',
      liability: 'التزام',
      equity: 'حقوق ملكية',
      revenue: 'إيراد',
      expense: 'مصروف',
    };
    const CORE_ACC_CODES = new Set([
      '1000', '1005', '1010', '1100', '1150', '1200', '1260', '1270', '1500', '1590',
      '2000', '2100', '2150', '3000', '3100', '4000', '4100', '5000', '6000', '6100', '6200', '6300',
    ]);
    const qAcc = accQuery.trim().toLowerCase();
    const accList = (acc?.accounts || []).filter((a) => {
      if (accTypeFilter !== 'all' && a.type !== accTypeFilter) return false;
      if (!qAcc) return true;
      return a.name_ar.toLowerCase().includes(qAcc) || a.name_en.toLowerCase().includes(qAcc) || a.code.toLowerCase().includes(qAcc);
    });
    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-088"
          lang={ctx.lang}
          actions={
            <div className="flex items-center gap-1.5">
              {ctx.can('ORV-088', 'add') && (
                <button type="button" onClick={() => setAddAccountOpen(true)} className={btnPrimary}>
                  <Plus className="w-4 h-4" />
                  <span>حساب</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  exportRowsCSV(
                    'orvex-chart-of-accounts.csv',
                    ['الرمز', 'اسم الحساب', 'التصنيف', 'الرصيد'],
                    accList.map((a) => [a.code, a.name_ar, ACCOUNT_TYPE_LABELS[a.type] || a.type, a.balance]),
                  )
                }
                className={btnSecondary}
                title="تصدير CSV"
              >
                <FileSpreadsheet className="w-4 h-4 text-[var(--pri)]" />
                <span>CSV</span>
              </button>
              <PrintButton />
            </div>
          }
        />
        <SectionTabs tabs={accountingTabs} activeId="ORV-088" onSelect={(id) => ctx.go(id)} />

        <div className="relative">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
          <input
            className={`${inputCls} ps-9 ${accQuery ? 'pe-10' : ''}`}
            value={accQuery}
            onChange={(e) => setAccQuery(e.target.value)}
            placeholder="بحث باسم الحساب أو الرمز..."
          />
          {accQuery && (
            <button
              type="button"
              aria-label="مسح البحث"
              onClick={() => setAccQuery('')}
              className="w-9 h-9 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {[
            { k: 'all', l: 'الكل' },
            { k: 'asset', l: 'أصول' },
            { k: 'liability', l: 'التزامات' },
            { k: 'equity', l: 'حقوق ملكية' },
            { k: 'revenue', l: 'إيرادات' },
            { k: 'expense', l: 'مصروفات' },
          ].map((opt) => (
            <button
              key={opt.k}
              type="button"
              onClick={() => setAccTypeFilter(opt.k as typeof accTypeFilter)}
              className={`min-h-[34px] px-3 rounded-full text-[12px] font-bold whitespace-nowrap cursor-pointer border transition-colors ${
                accTypeFilter === opt.k
                  ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                  : 'bg-[var(--card)] border-[var(--border)] text-[var(--text-muted)]'
              }`}
            >
              {opt.l}
            </button>
          ))}
        </div>

        <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
          {accList.map((a) => {
            const isCore = CORE_ACC_CODES.has(a.code);
            return (
              <div
                key={a.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  setLedgerAcc(a.code);
                  ctx.go('ORV-091');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setLedgerAcc(a.code);
                    ctx.go('ORV-091');
                  }
                }}
                className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer hover:bg-[var(--surface-2)]/35 active:bg-[var(--surface-2)]/65 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-[15px] text-[var(--text)] truncate">{a.name_ar}</div>
                  <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 font-mono-num">
                    {a.code} · {ACCOUNT_TYPE_LABELS[a.type] || a.type}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="text-end">
                    <div className="font-mono-num font-extrabold text-[15px] text-[var(--brand)]">{formatMoney(a.balance, curr, ctx.lang)}</div>
                    <div className="text-[12px] font-semibold text-[var(--brand)] mt-0.5">كشف الأستاذ ›</div>
                  </div>
                  {ctx.can('ORV-088', 'edit') && (
                    <button
                      type="button"
                      aria-label={`تعديل ${a.name_ar}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingAccount({ id: a.id, code: a.code, nameAr: a.name_ar, nameEn: a.name_en || a.name_ar });
                      }}
                      className="w-8 h-8 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] text-[var(--brand)] inline-flex items-center justify-center cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {!isCore && ctx.can('ORV-088', 'delete') && (
                    <button
                      type="button"
                      aria-label={`حذف ${a.name_ar}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingDeleteAccount(a);
                      }}
                      className="w-8 h-8 rounded-[var(--r-tile)] bg-[var(--expense-soft)] border border-[var(--expense)]/20 text-[var(--expense)] inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {accList.length === 0 && (
            <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">لا توجد حسابات مطابقة للبحث أو التصفية.</div>
          )}
        </div>

        <BottomSheet
          open={addAccountOpen}
          onClose={() => !accSaving && setAddAccountOpen(false)}
          title="إضافة حساب للدليل"
        >
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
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
              disabled={accSaving}
              onClick={async () => {
                const cleanCode = accCode.trim();
                const cleanName = accNameAr.trim();
                if (!/^[A-Za-z0-9_-]{2,24}$/.test(cleanCode)) {
                  ctx.notify('رمز الحساب يجب أن يتكون من حرفين إلى 24 حرفاً/رقماً بالإنجليزية.', 'warn');
                  return;
                }
                if (!cleanName) {
                  ctx.notify('اسم الحساب مطلوب.', 'warn');
                  return;
                }
                setAccSaving(true);
                try {
                  await apiFetch('/api/accounting/accounts', {
                    method: 'POST',
                    body: JSON.stringify({ code: cleanCode, nameAr: cleanName, type: accType }),
                  });
                  setAccCode('');
                  setAccNameAr('');
                  setAddAccountOpen(false);
                  await ctx.refreshAll();
                  ctx.notify('تمت إضافة الحساب للدليل', 'ok');
                } catch (err) {
                  ctx.notify(err instanceof Error ? err.message : 'تعذر الإضافة', 'err');
                } finally {
                  setAccSaving(false);
                }
              }}
              className={`${btnPrimary} w-full disabled:opacity-50`}
            >
              {accSaving ? 'جاري الحفظ...' : 'إضافة حساب'}
            </button>
          </div>
        </BottomSheet>

        <BottomSheet
          open={Boolean(editingAccount)}
          onClose={() => !accSaving && setEditingAccount(null)}
          title={`تعديل الحساب (${editingAccount?.code || ''})`}
        >
          {editingAccount && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الاسم بالعربية</label>
                <input
                  className={inputCls}
                  value={editingAccount.nameAr}
                  onChange={(e) => setEditingAccount({ ...editingAccount, nameAr: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الاسم بالإنجليزية (اختياري)</label>
                <input
                  className={inputCls}
                  value={editingAccount.nameEn}
                  onChange={(e) => setEditingAccount({ ...editingAccount, nameEn: e.target.value })}
                />
              </div>
              <button
                type="button"
                disabled={accSaving}
                onClick={async () => {
                  if (!editingAccount.nameAr.trim()) {
                    ctx.notify('اسم الحساب مطلوب.', 'warn');
                    return;
                  }
                  setAccSaving(true);
                  try {
                    await apiFetch(`/api/accounting/accounts/${editingAccount.id}`, {
                      method: 'PUT',
                      body: JSON.stringify({
                        nameAr: editingAccount.nameAr.trim(),
                        nameEn: editingAccount.nameEn.trim() || editingAccount.nameAr.trim(),
                      }),
                    });
                    setEditingAccount(null);
                    await ctx.refreshAll();
                    ctx.notify('تم تحديث بيانات الحساب', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر تعديل الحساب', 'err');
                  } finally {
                    setAccSaving(false);
                  }
                }}
                className={`${btnPrimary} w-full disabled:opacity-50`}
              >
                {accSaving ? 'جاري الحفظ...' : 'حفظ التعديل'}
              </button>
            </div>
          )}
        </BottomSheet>

        <ConfirmSheet
          open={Boolean(pendingDeleteAccount)}
          title="حذف الحساب من الدليل"
          message={`هل تريد حذف الحساب "${pendingDeleteAccount?.name_ar || ''}" (${pendingDeleteAccount?.code || ''})؟ لا يمكن الحذف إذا كانت عليه قيود مرحّلة.`}
          confirmLabel="حذف الحساب"
          busy={accSaving}
          onCancel={() => setPendingDeleteAccount(null)}
          onConfirm={async () => {
            if (!pendingDeleteAccount) return;
            setAccSaving(true);
            try {
              await apiFetch(`/api/accounting/accounts/${pendingDeleteAccount.id}`, { method: 'DELETE' });
              setPendingDeleteAccount(null);
              await ctx.refreshAll();
              ctx.notify('تم حذف الحساب بنجاح', 'ok');
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر حذف الحساب', 'err');
            } finally {
              setAccSaving(false);
            }
          }}
        />
      </div>
    );
  }

  if (sc === 'ORV-089') {
    const dr = jLines.reduce((s, l) => s + Math.max(0, Number(l.debit || 0)), 0);
    const cr = jLines.reduce((s, l) => s + Math.max(0, Number(l.credit || 0)), 0);
    const nonZeroRows = jLines.filter((l) => Number(l.debit || 0) > 0 || Number(l.credit || 0) > 0).length;
    const hasMixedRow = jLines.some((l) => Number(l.debit || 0) > 0 && Number(l.credit || 0) > 0);
    const balanced = dr > 0 && nonZeroRows >= 2 && !hasMixedRow && Math.abs(dr - cr) < 0.01;
    const canPost = ctx.can('ORV-089', 'post') || ctx.can('ORV-089', 'add');
    return (
      <EntryScreenLayout
        header={
          <div className={`px-3 bg-[var(--card)] border-b border-[var(--bd)] ${keyboardOpen ? 'py-1.5' : 'py-2 pt-[max(0.5rem,env(safe-area-inset-top))]'}`}>
            <div className="flex items-center justify-between gap-2">
              <button type="button" onClick={() => ctx.go('ORV-087')} className={`${btnSecondary} ${keyboardOpen ? 'min-h-[34px] px-2.5 text-[12px]' : 'min-h-[40px] px-3 text-[13px]'}`}>
                رجوع
              </button>
              <h1 className={`${keyboardOpen ? 'text-[14.5px]' : 'text-[16.5px]'} font-extrabold text-[var(--tx)] truncate`}>قيد محاسبي يدوي</h1>
              <button
                type="button"
                onClick={() => setJLines((p) => [...p, { accountCode: acc?.accounts[0]?.code || '1000', debit: 0, credit: 0 }])}
                className={`${btnSecondary} ${keyboardOpen ? 'min-h-[34px] px-2 text-[12px]' : 'min-h-[40px] px-2.5 text-[13px]'}`}
              >
                <Plus className="w-4 h-4" />
                <span>سطر</span>
              </button>
            </div>
          </div>
        }
        metaRow={
          <div className={`px-3 bg-[var(--surface-2)] border-b border-[var(--bd)] grid grid-cols-2 gap-2 ${keyboardOpen ? 'py-1' : 'py-2'}`}>
            <input
              type="date"
              className={`${inputCls} font-mono-num ${keyboardOpen ? 'min-h-[34px] py-1 text-[12px]' : ''}`}
              value={jDate}
              onChange={(e) => setJDate(e.target.value)}
            />
            <input
              className={`${inputCls} ${keyboardOpen ? 'min-h-[34px] py-1 text-[12px]' : ''}`}
              value={jMemo}
              onChange={(e) => setJMemo(e.target.value)}
              placeholder="شرح القيد..."
            />
          </div>
        }
        bodyClassName="p-3 space-y-2.5"
        footer={
          <div className={`px-3 ${keyboardOpen ? 'py-1.5' : 'py-2.5'} space-y-2`}>
            <div className="flex items-center justify-between gap-2 text-[12.5px] font-mono-num text-[var(--text-muted)]">
              <span>مدين: <strong className="text-[var(--text)]">{formatNum(dr)}</strong></span>
              <span>دائن: <strong className="text-[var(--text)]">{formatNum(cr)}</strong></span>
              <span>
                الفرق: <strong className={balanced ? 'text-[var(--income)]' : 'text-[var(--expense)]'}>{formatNum(dr - cr)}</strong>
              </span>
            </div>
            {hasMixedRow && (
              <div className="text-[11.5px] font-bold text-[var(--expense)] flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>لا تضع مبلغاً في المدين والدائن معاً داخل السطر نفسه.</span>
              </div>
            )}
            {canPost && (
              <button
                type="button"
                disabled={!balanced || jSubmitting}
                onClick={async () => {
                  if (!balanced) {
                    ctx.notify('يجب أن يتساوى إجمالي المدين مع الدائن بسطرين بقيم موجبة على الأقل.', 'warn');
                    return;
                  }
                  setJSubmitting(true);
                  try {
                    const res = await ctx.postDoc({
                      kind: 'manual_journal',
                      date: jDate,
                      memo: jMemo.trim(),
                      amount: dr,
                      journalLines: jLines.map((l) => ({
                        accountCode: l.accountCode,
                        debit: Math.max(0, Number(l.debit || 0)),
                        credit: Math.max(0, Number(l.credit || 0)),
                      })),
                    });
                    if ((res as { error?: string } | null)?.error) {
                      ctx.notify(String((res as { error: string }).error), 'err');
                      return;
                    }
                    setJMemo('');
                    setJLines([
                      { accountCode: '1000', debit: 0, credit: 0 },
                      { accountCode: '3000', debit: 0, credit: 0 },
                    ]);
                    ctx.go('ORV-090');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر ترحيل القيد', 'err');
                  } finally {
                    setJSubmitting(false);
                  }
                }}
                className={`${btnPrimary} w-full disabled:opacity-50 ${keyboardOpen ? 'min-h-[40px] py-1.5' : 'min-h-[46px]'}`}
              >
                {jSubmitting ? 'جاري الترحيل...' : 'ترحيل القيد المتوازن'}
              </button>
            )}
          </div>
        }
      >
        {jLines.map((ln, idx) => (
          <div key={idx} className="p-2.5 rounded-[var(--r-tile)] bg-[var(--card)] border border-[var(--border)] space-y-2 shadow-[var(--shadow-sm)]">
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
                disabled={jLines.length <= 2}
                onClick={() => setJLines((p) => (p.length > 2 ? p.filter((_, i) => i !== idx) : p))}
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-[var(--expense)] bg-[var(--expense-soft)] rounded-[var(--r-sm)] cursor-pointer shrink-0 disabled:opacity-35 disabled:cursor-not-allowed"
                title={jLines.length <= 2 ? 'الحد الأدنى سطران' : 'حذف السطر'}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-0.5">مدين</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  className={`${inputCls} text-end font-mono-num`}
                  value={ln.debit}
                  onChange={(e) => {
                    const val = Math.max(0, Number(e.target.value) || 0);
                    setJLines((p) => p.map((r, i) => (i === idx ? { ...r, debit: val, ...(val > 0 ? { credit: 0 } : {}) } : r)));
                  }}
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-0.5">دائن</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  className={`${inputCls} text-end font-mono-num`}
                  value={ln.credit}
                  onChange={(e) => {
                    const val = Math.max(0, Number(e.target.value) || 0);
                    setJLines((p) => p.map((r, i) => (i === idx ? { ...r, credit: val, ...(val > 0 ? { debit: 0 } : {}) } : r)));
                  }}
                />
              </div>
            </div>
          </div>
        ))}
      </EntryScreenLayout>
    );
  }

  if (sc === 'ORV-090') {
    const accountNameById = new Map<string, { code: string; nameAr: string }>();
    for (const a of acc?.accounts || []) {
      accountNameById.set(a.id, { code: a.code, nameAr: a.name_ar });
      accountNameById.set(a.code, { code: a.code, nameAr: a.name_ar });
    }
    const resolveAccLabel = (accKey: string) => {
      const direct = accountNameById.get(accKey);
      if (direct) return `${direct.code} — ${direct.nameAr}`;
      const suffix = accKey.split('-').pop() || accKey;
      const bySuffix = accountNameById.get(suffix);
      return bySuffix ? `${bySuffix.code} — ${bySuffix.nameAr}` : accKey;
    };

    const allJournals = acc?.journals || [];
    const qJ = jSearch.trim().toLowerCase();
    const hasDateConflict = Boolean(jFromDate && jToDate && jFromDate > jToDate);
    const filteredJournals = allJournals.filter((j) => {
      if (jKindFilter !== 'all') {
        if (jKindFilter === 'reversed') {
          if (!j.reversal_of && j.doc_status !== 'void') return false;
        } else if (j.doc_kind !== jKindFilter) {
          return false;
        }
      }
      if (jFromDate && j.date < jFromDate) return false;
      if (jToDate && j.date > jToDate) return false;
      if (!qJ) return true;
      const hay = `${j.doc_code || ''} ${j.memo || ''} ${labelKind(j.doc_kind, ctx.lang)} ${j.lines_json || ''}`.toLowerCase();
      return hay.includes(qJ);
    });

    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-090"
          lang={ctx.lang}
          actions={
            <div className="flex items-center gap-1.5">
              {(ctx.can('ORV-089', 'add') || ctx.can('ORV-089', 'post')) && (
                <button type="button" onClick={() => ctx.go('ORV-089')} className={btnPrimary}>
                  <Plus className="w-4 h-4" />
                  <span>قيد</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  exportRowsCSV(
                    'orvex-journal-ledger.csv',
                    ['رمز المستند', 'التاريخ', 'النوع', 'البيان', 'المدين', 'الدائن', 'الحالة'],
                    filteredJournals.map((j) => [
                      j.doc_code,
                      j.date,
                      labelKind(j.doc_kind, ctx.lang),
                      j.memo || '',
                      j.debit,
                      j.credit,
                      j.reversal_of ? 'قيد عكسي' : j.doc_status === 'void' ? 'ملغى' : 'مرحّل',
                    ]),
                  )
                }
                className={btnSecondary}
                title="تصدير CSV"
              >
                <FileSpreadsheet className="w-4 h-4 text-[var(--pri)]" />
                <span>CSV</span>
              </button>
              <PrintButton />
            </div>
          }
        />
        <SectionTabs tabs={accountingTabs} activeId="ORV-090" onSelect={(id) => ctx.go(id)} />

        <div className={`${cardCls} p-3 space-y-2`}>
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              className={`${inputCls} ps-9 ${jSearch ? 'pe-9' : ''}`}
              value={jSearch}
              onChange={(e) => setJSearch(e.target.value)}
              placeholder="بحث برمز القيد أو الشرح أو رقم الحساب..."
            />
            {jSearch && (
              <button
                type="button"
                aria-label="مسح البحث"
                onClick={() => setJSearch('')}
                className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <select className={inputCls} value={jKindFilter} onChange={(e) => setJKindFilter(e.target.value)}>
              <option value="all">جميع الأنواع</option>
              <option value="manual_journal">قيد يومية يدوي</option>
              <option value="sale">مبيعات</option>
              <option value="purchase">مشتريات</option>
              <option value="receipt">سند قبض</option>
              <option value="payment">سند صرف</option>
              <option value="expense">مصروفات</option>
              <option value="reversed">قيود عكسية / ملغاة</option>
            </select>
            <input type="date" className={`${inputCls} font-mono-num`} value={jFromDate} onChange={(e) => setJFromDate(e.target.value)} title="من تاريخ" />
            <input type="date" className={`${inputCls} font-mono-num`} value={jToDate} onChange={(e) => setJToDate(e.target.value)} title="إلى تاريخ" />
          </div>
          {hasDateConflict && (
            <div className="text-[12px] font-bold text-[var(--warning)]">تاريخ البداية أكبر من تاريخ النهاية.</div>
          )}
        </div>

        <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
          {filteredJournals.map((j) => {
            const isExpanded = expandedJournalId === j.id;
            const isVoidOrReversal = Boolean(j.reversal_of) || j.doc_status === 'void';
            let parsedLines: Array<{ acc: string; debit: number; credit: number }> = [];
            try {
              parsedLines = JSON.parse(j.lines_json || '[]');
            } catch {
              parsedLines = [];
            }
            return (
              <div key={j.id} className={isVoidOrReversal ? 'bg-[var(--surface-2)]/30' : ''}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setExpandedJournalId(isExpanded ? null : j.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setExpandedJournalId(isExpanded ? null : j.id);
                    }
                  }}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer hover:bg-[var(--surface-2)]/35 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[14.5px] font-bold text-[var(--text)] leading-snug truncate">
                        {j.memo || labelKind(j.doc_kind, ctx.lang)}
                      </span>
                      {j.reversal_of && <Chip label="قيد عكسي" tone="warning" />}
                      {!j.reversal_of && j.doc_status === 'void' && <Chip label="ملغى" tone="expense" />}
                    </div>
                    <div className="text-[12.5px] font-medium font-mono-num text-[var(--text-muted)] mt-0.5 truncate">
                      {j.doc_code} · {labelKind(j.doc_kind, ctx.lang)} · <span dir="ltr">{formatDateAr(j.date, ctx.lang)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-end font-mono-num">
                      <div className="text-[14px] font-extrabold text-[var(--income)]">مدين {formatMoney(j.debit, curr, ctx.lang)}</div>
                      <div className="text-[12.5px] font-bold text-[var(--brand)] mt-0.5">دائن {formatMoney(j.credit, curr, ctx.lang)}</div>
                    </div>
                    <ChevronDown className={`w-4 h-4 text-[var(--text-muted)] transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                  </div>
                </div>

                {isExpanded && (
                  <div className="px-3.5 pb-3 pt-1 space-y-2 border-t border-[var(--border)]/60 bg-[var(--surface-2)]/20">
                    <div className="space-y-1">
                      {parsedLines.map((ln, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-2 text-[12px] py-1 border-b border-[var(--border)]/40 last:border-b-0">
                          <span className="font-semibold text-[var(--text)] truncate">{resolveAccLabel(ln.acc)}</span>
                          <div className="flex items-center gap-3 font-mono-num shrink-0">
                            <span className={ln.debit > 0 ? 'text-[var(--income)] font-bold' : 'text-[var(--text-muted)]'}>
                              م: {formatMoney(ln.debit || 0, curr, ctx.lang)}
                            </span>
                            <span className={ln.credit > 0 ? 'text-[var(--expense)] font-bold' : 'text-[var(--text-muted)]'}>
                              د: {formatMoney(ln.credit || 0, curr, ctx.lang)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                    {!j.reversal_of && j.doc_status !== 'void' && j.doc_id && ctx.can('ORV-018', 'void') && (
                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setJVoidReason('');
                            setPendingVoidJournal({ docId: j.doc_id, code: j.doc_code });
                          }}
                          className={`${btnDanger} min-h-[34px] px-3 text-[12px]`}
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>عكس القيد وإلغاء المستند</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {filteredJournals.length === 0 && (
            <EmptyState text={allJournals.length === 0 ? 'لا توجد قيود يومية مسجلة بعد.' : 'لا توجد قيود مطابقة للبحث أو التصفية.'} />
          )}
        </div>

        <ConfirmSheet
          open={Boolean(pendingVoidJournal)}
          title={`عكس القيد (${pendingVoidJournal?.code || ''})`}
          message="القيود المرحلة تُعكس بقيد عكسي متوازن ولا تُعدل أو تُحذف. يرجى إدخال سبب العكس:"
          confirmLabel="تأكيد عكس القيد"
          busy={jVoidBusy}
          onCancel={() => {
            setPendingVoidJournal(null);
            setJVoidReason('');
          }}
          onConfirm={async () => {
            if (!pendingVoidJournal) return;
            if (!jVoidReason.trim()) {
              ctx.notify('سبب العكس إلزامي.', 'warn');
              return;
            }
            setJVoidBusy(true);
            try {
              await apiFetch(`/api/docs/${pendingVoidJournal.docId}/void`, {
                method: 'POST',
                body: JSON.stringify({ reason: jVoidReason.trim() }),
              });
              setPendingVoidJournal(null);
              setJVoidReason('');
              await ctx.refreshAll();
              ctx.notify('تم تسجيل القيد العكسي بنجاح', 'ok');
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر عكس القيد', 'err');
            } finally {
              setJVoidBusy(false);
            }
          }}
        >
          <input
            className={`${inputCls} mt-2.5`}
            value={jVoidReason}
            onChange={(e) => setJVoidReason(e.target.value)}
            placeholder="سبب عكس القيد (إلزامي)..."
          />
        </ConfirmSheet>
      </div>
    );
  }

  if (sc === 'ORV-091') {
    const selectedLedgerAcc = (acc?.accounts || []).find((a) => a.code === ledgerAcc) || acc?.accounts?.[0];
    const effectiveLedgerCode = selectedLedgerAcc?.code || ledgerAcc;
    const isLedgerMatch = (rawAcc: string) =>
      rawAcc === selectedLedgerAcc?.id ||
      rawAcc === effectiveLedgerCode ||
      rawAcc.endsWith(`-${effectiveLedgerCode}`) ||
      rawAcc.endsWith(`:${effectiveLedgerCode}`);

    const hasDateConflict = Boolean(ledgerFromDate && ledgerToDate && ledgerFromDate > ledgerToDate);
    const qLedger = ledgerSearch.trim().toLowerCase();
    let openingBal = 0;
    let totalDr = 0;
    let totalCr = 0;
    let running = 0;
    const periodRows: Array<{
      key: string;
      date: string;
      docCode: string;
      memo: string;
      debit: number;
      credit: number;
      balance: number;
      isReversal: boolean;
      isVoid: boolean;
    }> = [];

    for (const j of (acc?.journals || []).slice().reverse()) {
      let lines: Array<{ acc: string; debit: number; credit: number }> = [];
      try {
        lines = JSON.parse(j.lines_json || '[]');
      } catch {
        lines = [];
      }
      const matched = lines.filter((l) => isLedgerMatch(String(l.acc || '')));
      for (let idx = 0; idx < matched.length; idx++) {
        const l = matched[idx];
        const dr = Number(l.debit || 0);
        const cr = Number(l.credit || 0);
        if (ledgerFromDate && j.date < ledgerFromDate) {
          openingBal = Math.round((openingBal + dr - cr) * 100) / 100;
          running = openingBal;
          continue;
        }
        if (ledgerToDate && j.date > ledgerToDate) continue;
        running = Math.round((running + dr - cr) * 100) / 100;
        totalDr = Math.round((totalDr + dr) * 100) / 100;
        totalCr = Math.round((totalCr + cr) * 100) / 100;
        periodRows.push({
          key: `${j.id}-${idx}`,
          date: j.date,
          docCode: j.doc_code,
          memo: j.memo,
          debit: dr,
          credit: cr,
          balance: running,
          isReversal: Boolean(j.reversal_of),
          isVoid: j.doc_status === 'void',
        });
      }
    }

    const rows = qLedger
      ? periodRows.filter((r) => `${r.docCode} ${r.memo || ''}`.toLowerCase().includes(qLedger))
      : periodRows;

    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-091"
          lang={ctx.lang}
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              {ctx.can('ORV-091', 'export') && (
                <button
                  type="button"
                  onClick={() =>
                    exportRowsCSV(
                      `orvex-ledger-${effectiveLedgerCode}.csv`,
                      ['التاريخ', 'المستند', 'البيان', 'مدين', 'دائن', 'الرصيد'],
                      rows.map((r) => [r.date, r.docCode, r.memo || '', r.debit, r.credit, r.balance]),
                    )
                  }
                  className={btnSecondary}
                  title="تصدير CSV"
                >
                  <Download className="w-4 h-4" />
                  <span>CSV</span>
                </button>
              )}
              <PrintButton />
            </div>
          }
        />
        <SectionTabs tabs={accountingTabs} activeId="ORV-091" onSelect={(id) => ctx.go(id)} />

        <div className={`${cardCls} p-3 space-y-2.5 no-print`}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select value={effectiveLedgerCode} onChange={(e) => setLedgerAcc(e.target.value)} className={inputCls}>
              {(acc?.accounts || []).map((a) => (
                <option key={a.id} value={a.code}>{a.code} — {a.name_ar}</option>
              ))}
            </select>
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                className={`${inputCls} ps-9 ${ledgerSearch ? 'pe-9' : ''}`}
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder="بحث برقم المستند أو البيان..."
              />
              {ledgerSearch && (
                <button
                  type="button"
                  onClick={() => setLedgerSearch('')}
                  className="absolute top-1/2 -translate-y-1/2 end-2.5 text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input type="date" className={`${inputCls} font-mono-num min-h-[38px] py-1`} value={ledgerFromDate} onChange={(e) => setLedgerFromDate(e.target.value)} />
            <input type="date" className={`${inputCls} font-mono-num min-h-[38px] py-1`} value={ledgerToDate} onChange={(e) => setLedgerToDate(e.target.value)} />
          </div>
          {hasDateConflict && (
            <div className="text-[11.5px] font-bold text-[var(--expense)] flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>تاريخ البداية أكبر من تاريخ النهاية.</span>
            </div>
          )}
          {(ledgerSearch || ledgerFromDate || ledgerToDate) && (
            <button
              type="button"
              onClick={() => {
                setLedgerSearch('');
                setLedgerFromDate('');
                setLedgerToDate('');
              }}
              className="text-[11.5px] font-bold text-[var(--brand)] hover:underline"
            >
              مسح عوامل التصفية
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className={`${cardCls} p-2.5 text-center`}>
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">{ledgerFromDate ? 'أول المدة' : 'إجمالي مدين'}</div>
            <div className="font-mono-num text-[13.5px] font-extrabold text-[var(--income)] mt-0.5">
              {formatMoney(ledgerFromDate ? openingBal : totalDr, curr, ctx.lang)}
            </div>
          </div>
          <div className={`${cardCls} p-2.5 text-center`}>
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">{ledgerFromDate ? 'حركة الفترة' : 'إجمالي دائن'}</div>
            <div className="font-mono-num text-[13.5px] font-extrabold text-[var(--expense)] mt-0.5">
              {formatMoney(ledgerFromDate ? Math.round((totalDr - totalCr) * 100) / 100 : totalCr, curr, ctx.lang)}
            </div>
          </div>
          <div className={`${cardCls} p-2.5 text-center`}>
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">الرصيد الختامي</div>
            <div className="font-mono-num text-[13.5px] font-extrabold text-[var(--brand)] mt-0.5">
              {formatMoney(running, curr, ctx.lang)}
            </div>
          </div>
        </div>

        <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
          {rows.map((r) => (
            <div key={r.key} className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 ${r.isVoid ? 'opacity-65' : ''}`}>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[14.5px] font-bold text-[var(--text)] leading-snug truncate">{r.memo || r.docCode}</span>
                  {r.isReversal && <Chip label="قيد عكسي" tone="warning" />}
                  {!r.isReversal && r.isVoid && <Chip label="ملغى" tone="expense" />}
                </div>
                <div className="text-[12.5px] font-medium font-mono-num text-[var(--text-muted)] mt-0.5 truncate">
                  {r.docCode} · <span dir="ltr" className="inline-block">{formatDateAr(r.date, ctx.lang)}</span>
                </div>
              </div>
              <div className="text-end font-mono-num shrink-0">
                <div className={`text-[13px] font-bold ${r.debit > 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                  {r.debit > 0 ? `مدين +${formatNum(r.debit)}` : `دائن -${formatNum(r.credit)}`}
                </div>
                <div className="text-[15px] font-extrabold text-[var(--brand)] mt-0.5">{formatMoney(r.balance, curr, ctx.lang)}</div>
              </div>
            </div>
          ))}
          {rows.length === 0 && (
            <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">
              {acc ? 'لا توجد قيود مطابقة على هذا الحساب.' : 'جاري تحميل دفتر الأستاذ العام...'}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (sc === 'ORV-092') {
    const tb = acc?.trialBalance;
    const qTb = tbSearch.trim().toLowerCase();
    const filteredTbRows = (tb?.rows || []).filter((r) => {
      if (tbTypeFilter !== 'all' && r.type !== tbTypeFilter) return false;
      if (qTb && !`${r.code} ${r.nameAr} ${r.nameEn}`.toLowerCase().includes(qTb)) return false;
      return true;
    });
    const tbTypeLabels: Record<string, string> = {
      all: 'الكل',
      asset: 'الأصول',
      liability: 'الالتزامات',
      equity: 'الملكية',
      revenue: 'الإيرادات',
      expense: 'المصروفات',
    };
    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-092"
          lang={ctx.lang}
          actions={
            <div className="flex items-center gap-1.5">
              {ctx.can('ORV-092', 'export') && (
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
                      rows: filteredTbRows.map((r) => [r.code, r.nameAr, formatNum(r.debit), formatNum(r.credit), formatNum(r.drBal), formatNum(r.crBal)]),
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
              )}
              <button
                type="button"
                aria-label="خيارات التصدير والطباعة"
                onClick={() => setExportMenuOpen('tb')}
                className={btnSecondary}
              >
                <MoreHorizontal className="w-4 h-4" />
                <span>تصدير</span>
              </button>
            </div>
          }
        />
        <BottomSheet
          open={exportMenuOpen === 'tb'}
          onClose={() => setExportMenuOpen(null)}
          title="تصدير وطباعة ميزان المراجعة"
        >
          <div className="space-y-2">
            {ctx.can('ORV-092', 'export') && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (tb) {
                      exportRowsXLSX(
                        'orvex-trial-balance.xlsx',
                        'ميزان المراجعة',
                        ['الرمز', 'الحساب', 'إجمالي مدين', 'إجمالي دائن', 'رصيد مدين', 'رصيد دائن'],
                        filteredTbRows.map((r) => [r.code, r.nameAr, r.debit, r.credit, r.drBal, r.crBal]),
                        [ctx.settings.name, 'تقرير ميزان المراجعة'],
                      );
                    }
                    setExportMenuOpen(null);
                  }}
                  className={`${btnEmerald} w-full justify-start`}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>تصدير جدول Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (tb) {
                      exportRowsCSV(
                        'orvex-trial-balance.csv',
                        ['الرمز', 'الحساب', 'إجمالي مدين', 'إجمالي دائن', 'رصيد مدين', 'رصيد دائن'],
                        filteredTbRows.map((r) => [r.code, r.nameAr, r.debit, r.credit, r.drBal, r.crBal]),
                      );
                    }
                    setExportMenuOpen(null);
                  }}
                  className={`${btnSecondary} w-full justify-start`}
                >
                  <Download className="w-4 h-4" />
                  <span>تصدير ملف CSV</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setExportMenuOpen(null);
                setTimeout(() => void printCurrentViewNative('ميزان-المراجعة'), 120);
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <Printer className="w-4 h-4" />
              <span>طباعة ميزان المراجعة</span>
            </button>
          </div>
        </BottomSheet>
        <SectionTabs tabs={accountingTabs} activeId="ORV-092" onSelect={(id) => ctx.go(id)} />

        <div className={`${cardCls} p-3 space-y-2 no-print`}>
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              className={`${inputCls} ps-9 ${tbSearch ? 'pe-9' : ''}`}
              value={tbSearch}
              onChange={(e) => setTbSearch(e.target.value)}
              placeholder="بحث برمز الحساب أو اسمه..."
            />
            {tbSearch && (
              <button
                type="button"
                onClick={() => setTbSearch('')}
                className="absolute top-1/2 -translate-y-1/2 end-2.5 text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(['all', 'asset', 'liability', 'equity', 'revenue', 'expense'] as const).map((tp) => (
              <button
                key={tp}
                type="button"
                onClick={() => setTbTypeFilter(tp)}
                className={`px-2.5 py-1 rounded-[var(--r-chip)] text-[11.5px] font-bold cursor-pointer ${
                  tbTypeFilter === tp ? 'orvex-pri-grad text-[var(--onpri)]' : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--border)]'
                }`}
              >
                {tbTypeLabels[tp]}
              </button>
            ))}
          </div>
        </div>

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

        <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
          {filteredTbRows.map((r) => (
            <div
              key={r.code}
              onClick={() => {
                if (ctx.can('ORV-091', 'view')) {
                  setLedgerAcc(r.code);
                  ctx.go('ORV-091');
                }
              }}
              className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 ${ctx.can('ORV-091', 'view') ? 'cursor-pointer hover:bg-[var(--surface-2)]/40' : ''}`}
            >
              <div className="min-w-0">
                <div className="font-bold text-[15px] text-[var(--text)] truncate">{r.nameAr}</div>
                <div className="text-[12px] font-medium font-mono-num text-[var(--text-muted)]">
                  {r.code} · مدين {formatNum(r.debit)} / دائن {formatNum(r.credit)}
                </div>
              </div>
              <div className="text-end font-mono-num shrink-0 space-y-0.5">
                {r.drBal > 0 && <div className="text-[14px] text-[var(--income)] font-extrabold">مدين {formatNum(r.drBal)}</div>}
                {r.crBal > 0 && <div className="text-[14px] text-[var(--brand)] font-extrabold">دائن {formatNum(r.crBal)}</div>}
              </div>
            </div>
          ))}
          {filteredTbRows.length === 0 && (
            <div className="p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
              {acc ? 'لا توجد حسابات مطابقة للبحث.' : 'جاري تحميل ميزان المراجعة...'}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (sc === 'ORV-093' || sc === 'ORV-094' || sc === 'ORV-095') {
    const inc = incScope === 'fiscal_year' && acc?.fiscalIncomeStatement ? acc.fiscalIncomeStatement : acc?.incomeStatement;
    const bs = acc?.balanceSheet;
    const activeCf =
      cfData ||
      (cfPreset === 'fiscal_year' && acc?.fiscalCashFlow ? acc.fiscalCashFlow : acc?.cashFlow);
    const buildIncomeExportRows = () => {
      if (!inc) return [] as Array<[string, number]>;
      const rows: Array<[string, number]> = [
        ['إيراد المبيعات (4000)', inc.sales],
        ['مردودات المبيعات (4100)', inc.returns],
      ];
      if (Math.abs(Number(inc.otherRevenue || 0)) > 0.001) {
        rows.push(['إيرادات أخرى', Number(inc.otherRevenue || 0)]);
      }
      rows.push(
        ['صافي المبيعات', inc.netSales],
        ['تكلفة البضاعة المباعة (5000)', inc.cogs],
        ['مجمل الربح', inc.grossProfit],
        ['مصروفات تشغيلية (6000)', inc.opex],
        ['الرواتب والعمولات (6300)', inc.payroll],
        ['الإهلاك (6200)', inc.depreciation],
        ['تسويات وفروقات (6100)', inc.adjustments],
      );
      if (Math.abs(Number(inc.otherOpex || 0)) > 0.001) {
        rows.push(['مصروفات أخرى مخصصة', Number(inc.otherOpex || 0)]);
      }
      rows.push(['صافي الربح المحاسبي', inc.profit]);
      return rows;
    };
    const buildBalanceSheetExportRows = () => {
      if (!bs) return [] as Array<[string, number]>;
      const rows: Array<[string, number]> = [
        ['الصندوق الرئيسي (1000)', bs.cash],
        ['عهدة المندوبين النقدية (1005)', bs.custodyCash || 0],
        ['البنك (1010)', bs.bank],
        ['ذمم العملاء (1100)', bs.ar],
        ['ضريبة المدخلات (1150)', bs.taxIn || 0],
        ['المخزون بالمستودعات (1200)', bs.inv],
        ['عهدة البضاعة (1260)', bs.custodyGoods || 0],
        ['مخزون تالف معزول (1270)', bs.damagedInv || 0],
        ['صافي الأصول الثابتة (1500 - 1590)', (bs.fixedAssets || 0) + (bs.accDep || 0)],
      ];
      if (Math.abs(Number(bs.customAssets || 0)) > 0.001) {
        rows.push(['أصول مخصصة أخرى', Number(bs.customAssets || 0)]);
      }
      rows.push(
        ['إجمالي الأصول', bs.totalAssets],
        ['ذمم الموردين (2000)', bs.ap],
        ['صافي ضريبة المخرجات (2100)', bs.taxOut || 0],
        ['مستحقات الموظفين والمندوبين (2150)', bs.empPayable || 0],
      );
      if (Math.abs(Number(bs.customLiabilities || 0)) > 0.001) {
        rows.push(['التزامات مخصصة أخرى', Number(bs.customLiabilities || 0)]);
      }
      rows.push(
        ['إجمالي الالتزامات', bs.totalLiabilities],
        ['رأس المال (3000)', bs.capital],
        ['الأرباح المرحلة (3100)', bs.retained || 0],
      );
      if (Math.abs(Number(bs.customEquity || 0)) > 0.001) {
        rows.push(['حقوق ملكية مخصصة', Number(bs.customEquity || 0)]);
      }
      rows.push(['صافي ربح الفترة', bs.currentProfit]);
      rows.push(['إجمالي الالتزامات وحقوق الملكية', bs.totalLiabilities + bs.totalEquity]);
      return rows;
    };
    const buildCashFlowExportRows = () => {
      if (!activeCf) return [] as Array<[string, number]>;
      return [
        ['رصيد النقدية أول المدة', activeCf.cashAtStart],
        ['صافي الربح المحاسبي للفترة', activeCf.operatingActivities.netIncome],
        ['مصروف الإهلاك غير النقدي', activeCf.operatingActivities.depreciation],
        ['التغير في ذمم العملاء (1100)', activeCf.operatingActivities.arChange],
        ['التغير في ذمم الموردين (2000)', activeCf.operatingActivities.apChange],
        ['التغير في المخزون وبضاعة العهدة', activeCf.operatingActivities.inventoryChange],
        ['التغير في الضرائب والمستحقات الأخرى', Number(activeCf.operatingActivities.otherWorkingCapital || 0)],
        ['صافي التدفق من الأنشطة التشغيلية', activeCf.operatingActivities.netOperating],
        ['صافي حركة الأصول الثابتة (1500 / 1590)', activeCf.investingActivities.capex],
        ['صافي التدفق الاستثماري', activeCf.investingActivities.netInvesting],
        ['حركة رأس المال المدفوع (3000)', activeCf.financingActivities.capital],
        ['حركة الأرباح المرحلة والملكية (3100)', activeCf.financingActivities.retained],
        ['صافي التدفق التمويلي', activeCf.financingActivities.netFinancing],
        ['صافي التدفق النقدي للفترة', activeCf.netCashFlow],
        ['رصيد النقدية آخر المدة', activeCf.cashAtEnd],
      ] as Array<[string, number]>;
    };

    const stmtTitle =
      sc === 'ORV-093'
        ? 'قائمة الدخل (الأرباح والخسائر)'
        : sc === 'ORV-094'
          ? 'قائمة المركز المالي'
          : 'قائمة التدفقات النقدية';

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <div className="flex items-center gap-1.5">
              {ctx.can(sc, 'export') && (
                <button
                  type="button"
                  onClick={() => {
                    if (sc === 'ORV-093' && inc) {
                      exportReportTablePDF({
                        filename: 'orvex-income-statement.pdf',
                        title: stmtTitle,
                        companyName: ctx.settings.commercialName || ctx.settings.name,
                        taxNo: ctx.settings.taxNo,
                        headers: ['البند المحاسبي', 'القيمة'],
                        rows: buildIncomeExportRows().map(([k, v]) => [k, formatMoney(v, curr, ctx.lang)]),
                        lang: ctx.lang,
                      });
                    } else if (sc === 'ORV-094' && bs) {
                      exportReportTablePDF({
                        filename: 'orvex-balance-sheet.pdf',
                        title: stmtTitle,
                        companyName: ctx.settings.commercialName || ctx.settings.name,
                        taxNo: ctx.settings.taxNo,
                        headers: ['البند', 'الرصيد'],
                        rows: buildBalanceSheetExportRows().map(([k, v]) => [k, formatMoney(v, curr, ctx.lang)]),
                        lang: ctx.lang,
                      });
                    } else if (sc === 'ORV-095' && activeCf) {
                      exportReportTablePDF({
                        filename: 'orvex-cashflow-statement.pdf',
                        title: stmtTitle,
                        companyName: ctx.settings.commercialName || ctx.settings.name,
                        taxNo: ctx.settings.taxNo,
                        headers: ['البند', 'القيمة'],
                        rows: buildCashFlowExportRows().map(([k, v]) => [k, formatMoney(v, curr, ctx.lang)]),
                        lang: ctx.lang,
                      });
                    }
                  }}
                  className={btnPrimary}
                >
                  <FileText className="w-4 h-4" />
                  <span>PDF</span>
                </button>
              )}
              <button
                type="button"
                aria-label="خيارات التصدير والطباعة"
                onClick={() => setExportMenuOpen('stmt')}
                className={btnSecondary}
              >
                <MoreHorizontal className="w-4 h-4" />
                <span>تصدير</span>
              </button>
            </div>
          }
        />
        <BottomSheet
          open={exportMenuOpen === 'stmt'}
          onClose={() => setExportMenuOpen(null)}
          title={`تصدير وطباعة ${stmtTitle}`}
        >
          <div className="space-y-2">
            {ctx.can(sc, 'export') && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (sc === 'ORV-093' && inc) {
                      exportRowsXLSX('orvex-income-statement.xlsx', 'قائمة الدخل', ['البند المحاسبي', 'القيمة'], buildIncomeExportRows());
                    } else if (sc === 'ORV-094' && bs) {
                      exportRowsXLSX('orvex-balance-sheet.xlsx', 'المركز المالي', ['البند', 'الرصيد'], buildBalanceSheetExportRows());
                    } else if (sc === 'ORV-095' && activeCf) {
                      exportRowsXLSX('orvex-cashflow-statement.xlsx', 'التدفقات النقدية', ['البند', 'القيمة'], buildCashFlowExportRows());
                    }
                    setExportMenuOpen(null);
                  }}
                  className={`${btnEmerald} w-full justify-start`}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>تصدير جدول Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (sc === 'ORV-093' && inc) {
                      exportRowsCSV('orvex-income-statement.csv', ['البند المحاسبي', 'القيمة'], buildIncomeExportRows());
                    } else if (sc === 'ORV-094' && bs) {
                      exportRowsCSV('orvex-balance-sheet.csv', ['البند', 'الرصيد'], buildBalanceSheetExportRows());
                    } else if (sc === 'ORV-095' && activeCf) {
                      exportRowsCSV('orvex-cashflow-statement.csv', ['البند', 'القيمة'], buildCashFlowExportRows());
                    }
                    setExportMenuOpen(null);
                  }}
                  className={`${btnSecondary} w-full justify-start`}
                >
                  <Download className="w-4 h-4" />
                  <span>تصدير ملف CSV</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setExportMenuOpen(null);
                setTimeout(() => void printCurrentViewNative('تقرير-محاسبي'), 120);
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <Printer className="w-4 h-4" />
              <span>طباعة التقرير</span>
            </button>
          </div>
        </BottomSheet>
        <SectionTabs tabs={accountingTabs} activeId={sc} onSelect={(id) => ctx.go(id)} />
        {sc === 'ORV-093' && !inc && (
          <div className={`${cardCls} p-6 text-center space-y-2`}>
            <div className="text-[13.5px] font-medium text-[var(--text-muted)]">تعذر تحميل بيانات قائمة الدخل حالياً.</div>
            <button type="button" onClick={() => void ctx.refreshAll()} className={btnSecondary}>إعادة المحاولة</button>
          </div>
        )}
        {sc === 'ORV-093' && inc && (
          <div className={`${cardCls} max-w-3xl p-4 space-y-2 text-[13px]`}>
            {acc?.fiscalYearRange && (
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-1 border-b border-[var(--border)]">
                <div className="inline-flex rounded-[10px] bg-[var(--surface-2)] p-0.5 border border-[var(--border)]">
                  <button
                    type="button"
                    onClick={() => setIncScope('all')}
                    className={`px-3 py-1 rounded-[8px] text-[12px] font-bold cursor-pointer ${
                      incScope === 'all' ? 'orvex-pri-grad text-[var(--onpri)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    تراكمي (الكل)
                  </button>
                  <button
                    type="button"
                    onClick={() => setIncScope('fiscal_year')}
                    className={`px-3 py-1 rounded-[8px] text-[12px] font-bold cursor-pointer ${
                      incScope === 'fiscal_year' ? 'orvex-pri-grad text-[var(--onpri)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    السنة المالية
                  </button>
                </div>
                <span className="text-[11.5px] font-mono-num text-[var(--text-muted)]">
                  {acc.fiscalYearRange.from} → {acc.fiscalYearRange.to}
                </span>
              </div>
            )}
            <div className="flex justify-between gap-2 py-1"><span>إيراد المبيعات (4000)</span><span className="font-mono-num font-semibold">{formatMoney(inc.sales, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 py-1 text-[var(--expense)]"><span>(-) مردودات المبيعات (4100)</span><span className="font-mono-num">{formatMoney(inc.returns, curr, ctx.lang)}</span></div>
            {Math.abs(Number(inc.otherRevenue || 0)) > 0.001 && (
              <div className="flex justify-between gap-2 py-1 text-[var(--income)]"><span>(+) إيرادات أخرى مخصصة</span><span className="font-mono-num">{formatMoney(Number(inc.otherRevenue || 0), curr, ctx.lang)}</span></div>
            )}
            <div className="flex justify-between gap-2 font-bold border-t border-[var(--border)] pt-2"><span>صافي المبيعات</span><span className="font-mono-num">{formatMoney(inc.netSales, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 py-1 text-[var(--expense)]"><span>(-) تكلفة البضاعة المباعة (5000)</span><span className="font-mono-num">{formatMoney(inc.cogs, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 font-bold border-t border-[var(--border)] pt-2"><span>مجمل الربح</span><span className="font-mono-num">{formatMoney(inc.grossProfit, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 py-1"><span>(-) مصروفات تشغيلية (6000)</span><span className="font-mono-num">{formatMoney(inc.opex, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 py-1"><span>(-) الرواتب والعمولات (6300)</span><span className="font-mono-num">{formatMoney(inc.payroll, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 py-1"><span>(-) الإهلاك (6200)</span><span className="font-mono-num">{formatMoney(inc.depreciation, curr, ctx.lang)}</span></div>
            <div className="flex justify-between gap-2 py-1"><span>(+/-) تسويات وفروقات (6100)</span><span className="font-mono-num">{formatMoney(inc.adjustments, curr, ctx.lang)}</span></div>
            {Math.abs(Number(inc.otherOpex || 0)) > 0.001 && (
              <div className="flex justify-between gap-2 py-1"><span>(-) مصروفات أخرى مخصصة</span><span className="font-mono-num">{formatMoney(Number(inc.otherOpex || 0), curr, ctx.lang)}</span></div>
            )}
            <div className={`flex justify-between gap-2 text-base font-bold rounded-[var(--r-tile)] p-3 mt-1 ${inc.profit >= 0 ? 'bg-[var(--income-soft)] text-[var(--income)]' : 'bg-[var(--expense-soft)] text-[var(--expense)]'}`}>
              <span>صافي الربح المحاسبي</span>
              <span className="font-mono-num">{formatMoney(inc.profit, curr, ctx.lang)}</span>
            </div>
          </div>
        )}

        {sc === 'ORV-094' && !bs && (
          <div className={`${cardCls} p-6 text-center space-y-2`}>
            <div className="text-[13.5px] font-medium text-[var(--text-muted)]">تعذر تحميل قائمة المركز المالي حالياً.</div>
            <button type="button" onClick={() => void ctx.refreshAll()} className={btnSecondary}>إعادة المحاولة</button>
          </div>
        )}
        {sc === 'ORV-094' && bs && (
          <div className="grid grid-cols-1 gap-3 items-start">
            <div className={`${cardCls} p-4 space-y-2 text-[13px]`}>
              <h3 className="font-bold text-sm mb-1.5 text-[var(--text)] pb-1.5 border-b border-[var(--border)]">الأصول</h3>
              <div className="flex justify-between gap-2 py-0.5"><span>الصندوق الرئيسي (1000)</span><span className="font-mono-num">{formatMoney(bs.cash, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>عهدة المندوبين النقدية (1005)</span><span className="font-mono-num">{formatMoney(bs.custodyCash, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>البنك (1010)</span><span className="font-mono-num">{formatMoney(bs.bank, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>ذمم العملاء (1100)</span><span className="font-mono-num">{formatMoney(bs.ar, curr, ctx.lang)}</span></div>
              {Math.abs(Number(bs.taxIn || 0)) > 0.001 && (
                <div className="flex justify-between gap-2 py-0.5"><span>ضريبة المدخلات المستردة (1150)</span><span className="font-mono-num">{formatMoney(bs.taxIn, curr, ctx.lang)}</span></div>
              )}
              <div className="flex justify-between gap-2 py-0.5"><span>المخزون بالمستودعات (1200)</span><span className="font-mono-num">{formatMoney(bs.inv, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>عهدة البضاعة (1260)</span><span className="font-mono-num">{formatMoney(bs.custodyGoods, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>مخزون تالف معزول (1270)</span><span className="font-mono-num">{formatMoney(bs.damagedInv, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>صافي الأصول الثابتة (1500 - 1590)</span><span className="font-mono-num">{formatMoney(bs.fixedAssets + bs.accDep, curr, ctx.lang)}</span></div>
              {Math.abs(Number(bs.customAssets || 0)) > 0.001 && (
                <div className="flex justify-between gap-2 py-0.5"><span>أصول مخصصة أخرى</span><span className="font-mono-num">{formatMoney(bs.customAssets, curr, ctx.lang)}</span></div>
              )}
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
              {Math.abs(Number(bs.customLiabilities || 0)) > 0.001 && (
                <div className="flex justify-between gap-2 py-0.5"><span>التزامات مخصصة أخرى</span><span className="font-mono-num">{formatMoney(bs.customLiabilities, curr, ctx.lang)}</span></div>
              )}
              <div className="flex justify-between gap-2 font-semibold border-t border-[var(--border)] pt-2"><span>إجمالي الالتزامات</span><span className="font-mono-num">{formatMoney(bs.totalLiabilities, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 pt-1.5"><span>رأس المال (3000)</span><span className="font-mono-num">{formatMoney(bs.capital, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 py-0.5"><span>الأرباح المرحلة (3100)</span><span className="font-mono-num">{formatMoney(bs.retained, curr, ctx.lang)}</span></div>
              {Math.abs(Number(bs.customEquity || 0)) > 0.001 && (
                <div className="flex justify-between gap-2 py-0.5"><span>حقوق ملكية مخصصة</span><span className="font-mono-num">{formatMoney(bs.customEquity, curr, ctx.lang)}</span></div>
              )}
              <div className="flex justify-between gap-2 py-0.5"><span>صافي ربح الفترة</span><span className="font-mono-num">{formatMoney(bs.currentProfit, curr, ctx.lang)}</span></div>
              <div className="flex justify-between gap-2 font-bold text-sm rounded-[var(--r-tile)] bg-[var(--income-soft)] text-[var(--income)] p-3 mt-1">
                <span>الالتزامات + حقوق الملكية (فرق: {bs.check})</span>
                <span className="font-mono-num">{formatMoney(bs.totalLiabilities + bs.totalEquity, curr, ctx.lang)}</span>
              </div>
            </div>
          </div>
        )}

        {sc === 'ORV-095' && (() => {
          const cf = activeCf;
          const today = getLocalToday();
          const activePeriodLabel =
            cfPreset === 'month'
              ? `${today.slice(0, 7)}-01 → ${today}`
              : cfPreset === 'fiscal_year' && acc?.fiscalYearRange
                ? `${acc.fiscalYearRange.from} → ${acc.fiscalYearRange.to}`
                : cfPreset === 'custom'
                  ? `${cfFrom || 'البداية'} → ${cfTo || 'الآن'}`
                  : 'كامل الفترة المتاحة';
          const otherWc = Number(cf?.operatingActivities.otherWorkingCapital || 0);
          return (
            <div className="space-y-3" data-testid="cashflow-report-view">
              <div className={`${cardCls} p-3 space-y-2.5 no-print`}>
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { id: 'all' as const, label: 'كل الفترات' },
                    { id: 'month' as const, label: 'هذا الشهر' },
                    { id: 'fiscal_year' as const, label: 'السنة المالية' },
                    { id: 'custom' as const, label: 'مخصص' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCfPreset(opt.id)}
                      className={`min-h-[36px] px-1.5 rounded-xl text-[12px] font-bold cursor-pointer truncate ${
                        cfPreset === opt.id
                          ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold shadow-[var(--shadow-sm)]'
                          : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--border)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {cfPreset === 'custom' && (
                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--border)]">
                    <label className="text-[11px] font-semibold text-[var(--text-muted)] space-y-1">
                      <span>من تاريخ</span>
                      <input type="date" value={cfFrom} onChange={(e) => setCfFrom(e.target.value)} className={`${inputCls} font-mono-num min-h-[38px] py-1`} />
                    </label>
                    <label className="text-[11px] font-semibold text-[var(--text-muted)] space-y-1">
                      <span>إلى تاريخ</span>
                      <input type="date" value={cfTo} onChange={(e) => setCfTo(e.target.value)} className={`${inputCls} font-mono-num min-h-[38px] py-1`} />
                    </label>
                  </div>
                )}
                {cfError && (
                  <div className="flex items-center justify-between gap-2 text-[11.5px] font-bold text-[var(--expense)] bg-[var(--expense-soft)] px-2.5 py-1.5 rounded-lg">
                    <span className="flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {cfError}</span>
                    <button type="button" onClick={() => setCfRetryTick((t) => t + 1)} className="underline shrink-0">إعادة</button>
                  </div>
                )}
                <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--text-muted)] pt-0.5">
                  <span>نطاق التدفقات النقدية:</span>
                  <span className="font-mono-num font-bold text-[var(--text)]">{cfLoading ? 'جاري التحديث...' : activePeriodLabel}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 items-start">
                <div className={`${cardCls} p-3.5 flex items-center justify-between gap-2 border-[var(--brand)]/25 bg-[var(--surface-2)]`}>
                  <span className="font-bold text-[13.5px] text-[var(--text)]">رصيد النقدية أول المدة</span>
                  <span className="font-mono-num font-extrabold text-[15px] text-[var(--brand)]" data-testid="cashflow-opening">
                    {formatMoney(cf?.cashAtStart || 0, curr, ctx.lang)}
                  </span>
                </div>

                <div className={`${cardCls} p-4 space-y-2 text-[13px]`}>
                  <h3 className="font-bold text-sm text-[var(--text)] mb-1.5 pb-1.5 border-b border-[var(--border)]">الأنشطة التشغيلية (حركة الفترة)</h3>
                  <div className="flex justify-between gap-2"><span>صافي الربح المحاسبي للفترة</span><span className="font-mono-num">{formatMoney(cf?.operatingActivities.netIncome || 0, curr, ctx.lang)}</span></div>
                  <div className="flex justify-between gap-2"><span>(+) مصروف الإهلاك غير النقدي</span><span className="font-mono-num text-[var(--income)]">{formatMoney(cf?.operatingActivities.depreciation || 0, curr, ctx.lang)}</span></div>
                  <div className="flex justify-between gap-2"><span>التغير في ذمم العملاء (1100)</span><span className="font-mono-num">{formatMoney(cf?.operatingActivities.arChange || 0, curr, ctx.lang)}</span></div>
                  <div className="flex justify-between gap-2"><span>التغير في ذمم الموردين (2000)</span><span className="font-mono-num">{formatMoney(cf?.operatingActivities.apChange || 0, curr, ctx.lang)}</span></div>
                  <div className="flex justify-between gap-2"><span>التغير في المخزون وبضاعة العهدة</span><span className="font-mono-num">{formatMoney(cf?.operatingActivities.inventoryChange || 0, curr, ctx.lang)}</span></div>
                  {Math.abs(otherWc) > 0.001 && (
                    <div className="flex justify-between gap-2"><span>التغير في الضرائب والمستحقات الأخرى</span><span className="font-mono-num">{formatMoney(otherWc, curr, ctx.lang)}</span></div>
                  )}
                  <div className="flex justify-between gap-2 font-bold rounded-[var(--r-tile)] bg-[var(--primary-soft)] text-[var(--brand)] p-3 mt-1">
                    <span>صافي التدفق من الأنشطة التشغيلية</span>
                    <span className="font-mono-num">{formatMoney(cf?.operatingActivities.netOperating || 0, curr, ctx.lang)}</span>
                  </div>
                </div>

                <div className={`${cardCls} p-4 space-y-2 text-[13px]`}>
                  <h3 className="font-bold text-sm text-[var(--text)] mb-1.5 pb-1.5 border-b border-[var(--border)]">الأنشطة الاستثمارية والتمويلية</h3>
                  <div className="flex justify-between gap-2"><span>صافي حركة الأصول الثابتة (1500 / 1590)</span><span className="font-mono-num text-[var(--expense)]">{formatMoney(cf?.investingActivities.capex || 0, curr, ctx.lang)}</span></div>
                  <div className="flex justify-between gap-2 font-semibold border-b border-[var(--border)] pb-2">
                    <span>صافي التدفق الاستثماري</span>
                    <span className="font-mono-num">{formatMoney(cf?.investingActivities.netInvesting || 0, curr, ctx.lang)}</span>
                  </div>
                  <div className="flex justify-between gap-2"><span>حركة رأس المال المدفوع (3000)</span><span className="font-mono-num">{formatMoney(cf?.financingActivities.capital || 0, curr, ctx.lang)}</span></div>
                  <div className="flex justify-between gap-2"><span>حركة الأرباح المرحلة والملكية (3100)</span><span className="font-mono-num">{formatMoney(cf?.financingActivities.retained || 0, curr, ctx.lang)}</span></div>
                  <div className="flex justify-between gap-2 font-semibold border-b border-[var(--border)] pb-2">
                    <span>صافي التدفق التمويلي</span>
                    <span className="font-mono-num">{formatMoney(cf?.financingActivities.netFinancing || 0, curr, ctx.lang)}</span>
                  </div>
                  <div className="flex justify-between gap-2 font-bold">
                    <span>صافي التدفق النقدي للفترة</span>
                    <span className="font-mono-num" data-testid="cashflow-net">{formatMoney(cf?.netCashFlow || 0, curr, ctx.lang)}</span>
                  </div>
                  <div className="flex justify-between gap-2 font-bold text-sm rounded-[var(--r-tile)] bg-[var(--primary-soft)] text-[var(--brand)] p-3 mt-1">
                    <span>رصيد النقدية آخر المدة (صندوق + عهدة + بنك)</span>
                    <span className="font-mono-num" data-testid="cashflow-closing">{formatMoney(cf?.cashAtEnd || 0, curr, ctx.lang)}</span>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    );
  }

  if (sc === 'ORV-096' || sc === 'ORV-097') {
    if (sc === 'ORV-096') {
      const qCc = ccSearch.trim().toLowerCase();
      const filteredCcs = (acc?.costCenters || []).filter((c) => {
        if (ccStatusFilter === 'active' && !c.active) return false;
        if (ccStatusFilter === 'inactive' && c.active) return false;
        if (qCc && !`${c.name} ${c.code}`.toLowerCase().includes(qCc)) return false;
        return true;
      });
      return (
        <div className="space-y-3">
          <ScreenHeader
            code="ORV-096"
            lang={ctx.lang}
            actions={
              ctx.can('ORV-096', 'add') ? (
                <button type="button" onClick={() => setAddCostCenterOpen(true)} className={btnPrimary}>
                  <Plus className="w-4 h-4" />
                  <span>مركز</span>
                </button>
              ) : undefined
            }
          />
          <SectionTabs tabs={accountingTabs} activeId="ORV-096" onSelect={(id) => ctx.go(id)} />

          <div className={`${cardCls} p-3 space-y-2`}>
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                className={`${inputCls} ps-9 ${ccSearch ? 'pe-9' : ''}`}
                value={ccSearch}
                onChange={(e) => setCcSearch(e.target.value)}
                placeholder="بحث باسم أو رمز مركز التكلفة..."
              />
              {ccSearch && (
                <button
                  type="button"
                  onClick={() => setCcSearch('')}
                  className="absolute top-1/2 -translate-y-1/2 end-2.5 text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'all' as const, label: 'الكل' },
                { id: 'active' as const, label: 'نشط' },
                { id: 'inactive' as const, label: 'معطل' },
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setCcStatusFilter(st.id)}
                  className={`px-2.5 py-1 rounded-[var(--r-chip)] text-[11.5px] font-bold cursor-pointer ${
                    ccStatusFilter === st.id ? 'orvex-pri-grad text-[var(--onpri)]' : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--border)]'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {filteredCcs.map((c) => {
              const linkedCount = (acc?.journals || []).filter((j) => j.cost_center_id === c.id).length;
              return (
                <div key={c.id} className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 ${!c.active ? 'opacity-65' : ''}`}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-bold text-[14.5px] text-[var(--text)] truncate">{c.name}</span>
                      {!c.active && <Chip label="معطل" tone="neutral" />}
                    </div>
                    <div className="text-[12px] font-medium font-mono-num text-[var(--text-muted)] mt-0.5">
                      {c.code} · {linkedCount} قيد مرتبط
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {ctx.can('ORV-096', 'edit') && (
                      <>
                        <button
                          type="button"
                          disabled={ccSaving}
                          onClick={async () => {
                            if (ccSaving) return;
                            setCcSaving(true);
                            try {
                              await apiFetch(`/api/accounting/cost-centers/${c.id}`, {
                                method: 'PUT',
                                body: JSON.stringify({ active: c.active ? 0 : 1 }),
                              });
                              await ctx.refreshAll();
                              ctx.notify(c.active ? 'تم تعطيل مركز التكلفة' : 'تم تفعيل مركز التكلفة', 'ok');
                            } catch (err) {
                              ctx.notify(err instanceof Error ? err.message : 'تعذر تغيير الحالة', 'err');
                            } finally {
                              setCcSaving(false);
                            }
                          }}
                          className={`${btnSecondary} min-h-[34px] px-2 text-[11.5px]`}
                        >
                          {c.active ? 'تعطيل' : 'تفعيل'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCc({ id: c.id, name: c.name, code: c.code, active: c.active })}
                          className="p-2 rounded-lg hover:bg-[var(--surface-2)] text-[var(--text-muted)]"
                          title="تعديل"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                      </>
                    )}
                    {ctx.can('ORV-096', 'delete') && (
                      <button
                        type="button"
                        onClick={() => setPendingDeleteCc({ id: c.id, name: c.name, code: c.code })}
                        className="p-2 rounded-lg hover:bg-[var(--expense-soft)] text-[var(--expense)]"
                        title="حذف"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredCcs.length === 0 && (
              <div className="p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">لا توجد مراكز تكلفة مطابقة.</div>
            )}
          </div>

          <BottomSheet
            open={addCostCenterOpen}
            onClose={() => !ccSaving && setAddCostCenterOpen(false)}
            title="إضافة مركز تكلفة"
          >
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <input className={`${inputCls} col-span-2`} value={ccName} onChange={(e) => setCcName(e.target.value)} placeholder="اسم مركز التكلفة (إلزامي)..." />
                <input className={`${inputCls} font-mono-num`} value={ccCode} onChange={(e) => setCcCode(e.target.value)} placeholder="الرمز" />
              </div>
              <button
                type="button"
                disabled={ccSaving}
                onClick={async () => {
                  if (ccSaving) return;
                  if (!ccName.trim()) {
                    ctx.notify('اسم مركز التكلفة مطلوب', 'err');
                    return;
                  }
                  setCcSaving(true);
                  try {
                    await apiFetch('/api/accounting/cost-centers', {
                      method: 'POST',
                      body: JSON.stringify({ name: ccName.trim(), code: ccCode.trim() || undefined }),
                    });
                    setCcName('');
                    setCcCode('');
                    setAddCostCenterOpen(false);
                    await ctx.refreshAll();
                    ctx.notify('تم إضافة مركز التكلفة', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر إضافة مركز التكلفة', 'err');
                  } finally {
                    setCcSaving(false);
                  }
                }}
                className={`${btnPrimary} w-full`}
              >
                {ccSaving ? 'جاري الحفظ...' : 'إضافة مركز تكلفة'}
              </button>
            </div>
          </BottomSheet>

          <BottomSheet
            open={Boolean(editingCc)}
            onClose={() => !ccSaving && setEditingCc(null)}
            title={`تعديل مركز التكلفة (${editingCc?.code || ''})`}
          >
            {editingCc && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <input
                    className={`${inputCls} col-span-2`}
                    value={editingCc.name}
                    onChange={(e) => setEditingCc({ ...editingCc, name: e.target.value })}
                    placeholder="الاسم..."
                  />
                  <input
                    className={`${inputCls} font-mono-num`}
                    value={editingCc.code}
                    onChange={(e) => setEditingCc({ ...editingCc, code: e.target.value })}
                    placeholder="الرمز"
                  />
                </div>
                <button
                  type="button"
                  disabled={ccSaving}
                  onClick={async () => {
                    if (ccSaving) return;
                    if (!editingCc.name.trim() || !editingCc.code.trim()) {
                      ctx.notify('اسم ورمز مركز التكلفة مطلوبان', 'err');
                      return;
                    }
                    setCcSaving(true);
                    try {
                      await apiFetch(`/api/accounting/cost-centers/${editingCc.id}`, {
                        method: 'PUT',
                        body: JSON.stringify({ name: editingCc.name.trim(), code: editingCc.code.trim() }),
                      });
                      setEditingCc(null);
                      await ctx.refreshAll();
                      ctx.notify('تم تحديث مركز التكلفة', 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر تحديث مركز التكلفة', 'err');
                    } finally {
                      setCcSaving(false);
                    }
                  }}
                  className={`${btnPrimary} w-full`}
                >
                  {ccSaving ? 'جاري الحفظ...' : 'حفظ التعديل'}
                </button>
              </div>
            )}
          </BottomSheet>

          <ConfirmSheet
            open={Boolean(pendingDeleteCc)}
            onCancel={() => {
              if (!ccSaving) setPendingDeleteCc(null);
            }}
            title={`حذف مركز التكلفة (${pendingDeleteCc?.name || ''})`}
            message="سيتم حذف مركز التكلفة نهائياً إذا لم يكن مرتبطاً بأي مستندات أو قيود مرحّلة."
            confirmLabel="حذف المركز"
            busy={ccSaving}
            onConfirm={async () => {
              if (!pendingDeleteCc || ccSaving) return;
              setCcSaving(true);
              try {
                await apiFetch(`/api/accounting/cost-centers/${pendingDeleteCc.id}`, { method: 'DELETE' });
                setPendingDeleteCc(null);
                await ctx.refreshAll();
                ctx.notify('تم حذف مركز التكلفة', 'ok');
              } catch (err) {
                ctx.notify(err instanceof Error ? err.message : 'تعذر حذف مركز التكلفة', 'err');
              } finally {
                setCcSaving(false);
              }
            }}
          />
        </div>
      );
    }

    const qPeriod = periodSearch.trim().toLowerCase();
    const filteredPeriods = (acc?.closedPeriods || []).filter((p) => {
      if (periodFilter !== 'all' && p.status !== periodFilter) return false;
      if (qPeriod && !`${p.period} ${p.reason || ''}`.toLowerCase().includes(qPeriod)) return false;
      return true;
    });
    const isValidPeriodFmt = /^\d{4}-(0[1-9]|1[0-2])$/.test(periodStr.trim());

    return (
      <div className="space-y-3">
        <ScreenHeader code="ORV-097" lang={ctx.lang} />
        <SectionTabs tabs={accountingTabs} activeId="ORV-097" onSelect={(id) => ctx.go(id)} />
        {acc?.fiscalYearRange && (
          <div className={`${cardCls} px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs`}>
            <span className="font-bold text-[var(--text-muted)]">نطاق السنة المالية الحالية</span>
            <span className="font-mono-num font-extrabold text-[var(--brand)]">
              {acc.fiscalYearRange.from} → {acc.fiscalYearRange.to}
            </span>
          </div>
        )}
        <div className={`${cardCls} p-4 space-y-3`}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الفترة (YYYY-MM)</label>
              <input
                type="month"
                className={`${inputCls} font-mono-num`}
                value={isValidPeriodFmt ? periodStr.trim() : ''}
                onChange={(e) => setPeriodStr(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الملاحظة / السبب (إلزامي لإعادة الفتح)</label>
              <input className={inputCls} value={periodReason} onChange={(e) => setPeriodReason(e.target.value)} placeholder="مراجعة ختامية" />
            </div>
          </div>
          {!isValidPeriodFmt && (
            <div className="text-[11.5px] font-bold text-[var(--expense)]">اختر شهراً صحيحاً بصيغة YYYY-MM.</div>
          )}
          {ctx.can('ORV-097', 'approve') && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={periodBusy || !isValidPeriodFmt}
                onClick={() => {
                  if (!isValidPeriodFmt) return;
                  setPeriodActionReason(periodReason.trim());
                  setPendingPeriodAction({ mode: 'close', period: periodStr.trim() });
                }}
                className={btnPrimary}
              >
                <Lock className="w-4 h-4" />
                <span>إقفال الفترة</span>
              </button>
              <button
                type="button"
                disabled={periodBusy || !isValidPeriodFmt}
                onClick={() => {
                  if (!isValidPeriodFmt) return;
                  setPeriodActionReason(periodReason.trim());
                  setPendingPeriodAction({ mode: 'reopen', period: periodStr.trim() });
                }}
                className={btnDanger}
              >
                <Unlock className="w-4 h-4" />
                <span>إعادة فتح</span>
              </button>
            </div>
          )}
        </div>

        <div className={`${cardCls} p-4 space-y-2.5`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-[13px] text-[var(--text)]">سجل الفترات المقفلة والمعاد فتحها</h3>
            <div className="flex gap-1">
              {[
                { id: 'all' as const, label: 'الكل' },
                { id: 'closed' as const, label: 'مقفلة' },
                { id: 'reopened' as const, label: 'معاد فتحها' },
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setPeriodFilter(st.id)}
                  className={`px-2 py-0.5 rounded-[var(--r-chip)] text-[11px] font-bold cursor-pointer ${
                    periodFilter === st.id ? 'orvex-pri-grad text-[var(--onpri)]' : 'bg-[var(--surface-2)] text-[var(--text-muted)]'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              className={`${inputCls} ps-9 ${periodSearch ? 'pe-9' : ''}`}
              value={periodSearch}
              onChange={(e) => setPeriodSearch(e.target.value)}
              placeholder="بحث بالفترة أو السبب..."
            />
            {periodSearch && (
              <button
                type="button"
                onClick={() => setPeriodSearch('')}
                className="absolute top-1/2 -translate-y-1/2 end-2.5 text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <ul className="divide-y divide-[var(--border)] text-xs">
            {filteredPeriods.map((p) => (
              <li key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono-num font-bold text-[var(--text)]">{p.period}</span>
                    <Chip label={p.status === 'closed' ? 'مقفلة' : 'معاد فتحها'} tone={p.status === 'closed' ? 'expense' : 'income'} />
                  </div>
                  <div className="text-[11.5px] text-[var(--text-muted)] truncate mt-0.5">
                    {p.reason || '—'} · <span dir="ltr">{formatDateAr(String(p.closed_at || '').slice(0, 10), ctx.lang)}</span>
                  </div>
                </div>
                {p.status === 'closed' && ctx.can('ORV-097', 'approve') && (
                  <button
                    type="button"
                    onClick={() => {
                      setPeriodStr(p.period);
                      setPeriodActionReason('');
                      setPendingPeriodAction({ mode: 'reopen', period: p.period });
                    }}
                    className={`${btnSecondary} min-h-[32px] px-2.5 text-[11px] shrink-0`}
                  >
                    إعادة فتح
                  </button>
                )}
              </li>
            ))}
            {filteredPeriods.length === 0 && <li className="py-3 text-center text-xs text-[var(--text-muted)]">لا توجد فترات مطابقة.</li>}
          </ul>
        </div>

        <ConfirmSheet
          open={Boolean(pendingPeriodAction)}
          onCancel={() => {
            if (!periodBusy) setPendingPeriodAction(null);
          }}
          title={
            pendingPeriodAction?.mode === 'close'
              ? `إقفال الفترة المحاسبية (${pendingPeriodAction?.period})`
              : `إعادة فتح الفترة المحاسبية (${pendingPeriodAction?.period})`
          }
          message={
            pendingPeriodAction?.mode === 'close'
              ? 'سيتم ترحيل صافي الإيرادات والمصروفات إلى الأرباح المرحلة (3100) ومنع أي ترحيل أو إلغاء داخل هذه الفترة.'
              : 'أدخل سبب إعادة فتح الفترة (إلزامي ويُسجل في سجل التدقيق الأمني).'
          }
          confirmLabel={pendingPeriodAction?.mode === 'close' ? 'تأكيد الإقفال' : 'تأكيد إعادة الفتح'}
          busy={periodBusy}
          onConfirm={async () => {
            if (!pendingPeriodAction || periodBusy) return;
            if (pendingPeriodAction.mode === 'reopen' && !periodActionReason.trim()) {
              ctx.notify('سبب إعادة فتح الفترة إلزامي', 'err');
              return;
            }
            setPeriodBusy(true);
            try {
              if (pendingPeriodAction.mode === 'close') {
                const res = await ctx.postDoc({
                  kind: 'period_close',
                  period: pendingPeriodAction.period,
                  reason: periodActionReason.trim() || 'إقفال محاسبي معتمد',
                });
                if (res && !res.error) {
                  setPendingPeriodAction(null);
                  setPeriodActionReason('');
                }
              } else {
                await apiFetch('/api/accounting/reopen-period', {
                  method: 'POST',
                  body: JSON.stringify({ period: pendingPeriodAction.period, reason: periodActionReason.trim() }),
                });
                setPendingPeriodAction(null);
                setPeriodActionReason('');
                await ctx.refreshAll();
                ctx.notify('تمت إعادة فتح الفترة وتوثيق السبب في التدقيق', 'ok');
              }
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر تنفيذ العملية على الفترة المحاسبية', 'err');
            } finally {
              setPeriodBusy(false);
            }
          }}
        >
          <input
            className={`${inputCls} mt-2.5`}
            value={periodActionReason}
            onChange={(e) => setPeriodActionReason(e.target.value)}
            placeholder={pendingPeriodAction?.mode === 'reopen' ? 'سبب إعادة الفتح (إلزامي)...' : 'سبب أو ملاحظة الإقفال (اختياري)...'}
          />
        </ConfirmSheet>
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
      { id: 'ORV-105', label: ctx.lang === 'ar' ? 'التصدير والمشاركة' : 'Export & Share' },
    ];

    const todayStr = getLocalToday();
    const monthStartStr = `${todayStr.slice(0, 7)}-01`;
    const last30Str = getLocalDateOffset(-30);

    const fallbackReportDocs = ctx.docs.filter((d) => {
      if (sc === 'ORV-099') {
        const subAllowed =
          repSubKind === 'sale'
            ? ['sale', 'pos']
            : repSubKind === 'sale_return'
              ? ['sale_return']
              : repSubKind === 'purchase'
                ? ['purchase']
                : repSubKind === 'purchase_return'
                  ? ['purchase_return']
                  : repSubKind === 'quote_order'
                    ? ['quote', 'order']
                    : ['sale', 'pos', 'sale_return', 'purchase', 'purchase_return', 'quote', 'order'];
        if (!subAllowed.includes(d.kind)) return false;
      }
      if (sc === 'ORV-100' && !(['receipt', 'payment', 'installment_payment'].includes(d.kind) || d.remaining > 0)) return false;
      if (sc === 'ORV-101' && !['expense', 'custody_reinforce', 'custody_deliver', 'load'].includes(d.kind)) return false;
      if (sc === 'ORV-102' && !['stocktake', 'stock_transfer', 'transfer', 'isolate', 'purchase', 'sale', 'pos', 'sale_return', 'purchase_return'].includes(d.kind)) return false;
      if (sc === 'ORV-104' && !['manual_journal', 'depreciation', 'asset_buy', 'asset_disposal', 'stocktake', 'period_close', 'payroll', 'loan'].includes(d.kind)) return false;

      if (repStatusFilter === 'unpaid' && !(d.status === 'posted' && Number(d.remaining || 0) > 0)) return false;
      if (repStatusFilter !== 'all' && repStatusFilter !== 'unpaid' && d.status !== repStatusFilter) return false;
      if (repFromDate && d.date < repFromDate) return false;
      if (repToDate && d.date > repToDate) return false;
      if (repPartyId && d.party_id !== repPartyId) return false;
      if (repEmployeeId && d.rep_id !== repEmployeeId && d.party_id !== repEmployeeId) return false;
      if (repWarehouseId && d.warehouse_id !== repWarehouseId) return false;
      if (repSearch.trim()) {
        const q = repSearch.trim().toLowerCase();
        const text = `${d.code} ${d.party_name || ''} ${d.memo || ''} ${d.expense_item || ''} ${labelKind(d.kind, ctx.lang)}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });

    const reportDocs: DocRow[] = repDocsPage?.docs || fallbackReportDocs;
    const reportDocsTotal = repDocsPage?.pagination?.total ?? fallbackReportDocs.length;
    const reportTotalPages = repDocsPage?.pagination?.totalPages ?? 1;

    const postedFallbackDocs = fallbackReportDocs.filter((d) => d.status === 'posted');
    const sumByKinds = (kinds: string[]) => postedFallbackDocs.filter((d) => kinds.includes(d.kind)).reduce((s, d) => s + Number(d.total || 0), 0);
    const totalSalesDoc = repSummary ? repSummary.totals.salesTotal : sumByKinds(['sale', 'pos']);
    const totalSaleRetDoc = repSummary ? repSummary.totals.saleReturnsTotal : sumByKinds(['sale_return']);
    const totalPurchaseDoc = repSummary ? repSummary.totals.purchasesTotal : sumByKinds(['purchase']);
    const totalPurRetDoc = repSummary ? repSummary.totals.purchaseReturnsTotal : sumByKinds(['purchase_return']);
    const totalReceiptsDoc = repSummary ? repSummary.totals.receiptsTotal : sumByKinds(['receipt', 'installment_payment']);
    const totalPaymentsDoc = repSummary ? repSummary.totals.paymentsTotal : sumByKinds(['payment']);
    const totalExpensesDoc = repSummary ? repSummary.totals.expensesTotal : sumByKinds(['expense']);
    const openInvoicesCount = repSummary ? repSummary.counts.openInvoicesCount : ctx.docs.filter((d) => d.remaining > 0 && d.status === 'posted').length;

    const qRepSearch = repSearch.trim().toLowerCase();
    const filteredCustodyList = ctx.custodyList.filter((c) => {
      if (repEmployeeId && c.repId !== repEmployeeId) return false;
      if (qRepSearch && !`${c.employee.name} ${c.employee.phone || ''}`.toLowerCase().includes(qRepSearch)) return false;
      return true;
    });
    const totalCustodyCash = filteredCustodyList.reduce((s, c) => s + Number(c.cash || 0), 0);
    const totalCustodyGoods = filteredCustodyList.reduce((s, c) => s + Number(c.goods || 0), 0);
    const totalOwedToReps = filteredCustodyList.reduce((s, c) => s + Number(c.owedToRep || 0), 0);

    const filteredAgingParties = (agingData?.parties || []).filter((row) => {
      if (repPartyId && row.partyId !== repPartyId) return false;
      if (qRepSearch && !row.partyName.toLowerCase().includes(qRepSearch)) return false;
      return true;
    });
    const overdueReceivables = Number(agingData?.buckets.d31_60 || 0) + Number(agingData?.buckets.d61_90 || 0) + Number(agingData?.buckets.d90_plus || 0);

    // Expense breakdown by item & source (ORV-101) - computed from ALL server expenses
    let expenseByItem: Array<[string, number]> = [];
    let expenseBySource: Array<[string, number]> = [];
    if (repSummary) {
      expenseByItem = repSummary.expensesByItem.map((x) => [x.label, x.total]);
      const srcEntries: Array<[string, number]> = [];
      if (repSummary.totals.expensesBySource.custody > 0) srcEntries.push(['عهدة المندوب', repSummary.totals.expensesBySource.custody]);
      if (repSummary.totals.expensesBySource.personal > 0) srcEntries.push(['مصروف شخصي', repSummary.totals.expensesBySource.personal]);
      if (repSummary.totals.expensesBySource.rep_paid > 0) srcEntries.push(['دفعه المندوب (مستحق له)', repSummary.totals.expensesBySource.rep_paid]);
      if (repSummary.totals.expensesBySource.cashbox > 0) srcEntries.push(['الصندوق / البنك', repSummary.totals.expensesBySource.cashbox]);
      expenseBySource = srcEntries.sort((a, b) => b[1] - a[1]);
    } else {
      const expenseDocs = postedFallbackDocs.filter((d) => d.kind === 'expense');
      const expenseByItemMap = new Map<string, number>();
      const expenseBySourceMap = new Map<string, number>();
      for (const ed of expenseDocs) {
        const itemLabel = ed.expense_item || ed.memo || 'مصروف عام';
        expenseByItemMap.set(itemLabel, (expenseByItemMap.get(itemLabel) || 0) + Number(ed.total || 0));
        const srcLabel =
          ed.source === 'custody'
            ? 'عهدة المندوب'
            : ed.source === 'personal'
              ? 'مصروف شخصي'
              : ed.source === 'rep_paid'
                ? 'دفعه المندوب (مستحق له)'
                : 'الصندوق / البنك';
        expenseBySourceMap.set(srcLabel, (expenseBySourceMap.get(srcLabel) || 0) + Number(ed.total || 0));
      }
      expenseByItem = Array.from(expenseByItemMap.entries()).sort((a, b) => b[1] - a[1]);
      expenseBySource = Array.from(expenseBySourceMap.entries()).sort((a, b) => b[1] - a[1]);
    }

    // Inventory & Stocktake analytics (ORV-102)
    const canShowCost =
      ctx.canViewCost ??
      (ctx.can('ORV-036', 'view') ||
        ctx.can('ORV-046', 'view') ||
        ctx.can('ORV-051', 'view') ||
        ctx.can('ORV-087', 'view') ||
        ctx.can('ORV-093', 'view') ||
        ctx.can('ORV-098', 'view'));
    const qInv = repSearch.trim().toLowerCase();
    const inventoryBaseRows = ctx.items
      .filter((it) => it.is_service === 0)
      .filter((it) => !qInv || `${it.name} ${it.sku} ${it.barcode}`.toLowerCase().includes(qInv))
      .map((it) => {
        const qty = repWarehouseId ? Number(it.whStocks?.[repWarehouseId] || 0) : Number(it.stockQty || 0);
        const costVal = canShowCost ? qty * Number(it.cost || 0) : 0;
        const retailVal = qty * Number(it.price || 0);
        return { item: it, qty, costVal, retailVal };
      });
    const invTotalCostVal = canShowCost ? inventoryBaseRows.reduce((s, r) => s + r.costVal, 0) : 0;
    const invTotalRetailVal = inventoryBaseRows.reduce((s, r) => s + r.retailVal, 0);
    const invLowStockRows = inventoryBaseRows.filter((r) => r.qty > 0 && r.qty <= Number(r.item.min_stock || 0));
    const invOutOfStockCount = inventoryBaseRows.filter((r) => r.qty <= 0).length;
    const invDamagedQty = inventoryBaseRows.reduce((s, r) => s + Number(r.item.damagedQty || 0), 0);
    const inventoryRows = inventoryBaseRows.filter((r) => {
      if (sc !== 'ORV-102' || invStatusFilter === 'all') return true;
      if (invStatusFilter === 'out') return r.qty <= 0;
      if (invStatusFilter === 'low') return r.qty > 0 && r.qty <= Number(r.item.min_stock || 0);
      return r.qty > Number(r.item.min_stock || 0);
    });

    const effectiveAcc = sc === 'ORV-104' && (repFromDate || repToDate) ? repPeriodAcc : acc;

    const targetsList = ctx.targetsBundle?.targets || ctx.dashboard?.targetSummary?.targets || [];
    const avgTargetPct =
      targetsList.length > 0
        ? Math.round((targetsList.reduce((s, t) => s + Number(t.completionPct || 0), 0) / targetsList.length) * 10) / 10
        : 0;

    const hasReportFilters = Boolean(
      repFromDate ||
        repToDate ||
        repPartyId ||
        repEmployeeId ||
        repWarehouseId ||
        repSearch ||
        repSubKind !== 'all' ||
        repStatusFilter !== 'all' ||
        invStatusFilter !== 'all',
    );

    const advFiltersCount = [repFromDate, repToDate, repPartyId, repEmployeeId, repWarehouseId].filter(Boolean).length;

    const pdfSummaryPairs =
      sc === 'ORV-099'
        ? [
            { label: 'عدد المستندات', value: String(reportDocsTotal) },
            { label: 'إجمالي المبيعات', value: formatMoney(totalSalesDoc, curr, ctx.lang) },
            { label: 'إجمالي المشتريات', value: formatMoney(totalPurchaseDoc, curr, ctx.lang) },
          ]
        : sc === 'ORV-100'
          ? [
              { label: 'إجمالي التحصيلات', value: formatMoney(totalReceiptsDoc, curr, ctx.lang) },
              { label: 'سندات الصرف', value: formatMoney(totalPaymentsDoc, curr, ctx.lang) },
              { label: 'إجمالي أعمار الديون', value: formatMoney(agingData?.buckets.total || 0, curr, ctx.lang) },
            ]
          : sc === 'ORV-101'
            ? [
                { label: 'إجمالي المصروفات', value: formatMoney(totalExpensesDoc, curr, ctx.lang) },
                { label: 'العهد النقدية', value: formatMoney(totalCustodyCash, curr, ctx.lang) },
                { label: 'مستحقات المندوبين', value: formatMoney(totalOwedToReps, curr, ctx.lang) },
              ]
            : sc === 'ORV-104' && effectiveAcc?.incomeStatement
              ? [
                  { label: 'مجمل الربح', value: formatMoney(effectiveAcc.incomeStatement.grossProfit, curr, ctx.lang) },
                  { label: 'التسويات (6100)', value: formatMoney(effectiveAcc.incomeStatement.adjustments, curr, ctx.lang) },
                  { label: 'الإهلاك (6200)', value: formatMoney(effectiveAcc.incomeStatement.depreciation, curr, ctx.lang) },
                  { label: 'صافي الربح المحاسبي', value: formatMoney(effectiveAcc.incomeStatement.profit, curr, ctx.lang) },
                ]
              : [
                  { label: 'عدد المستندات', value: String(reportDocsTotal) },
                  { label: 'المبيعات', value: formatMoney(totalSalesDoc, curr, ctx.lang) },
                  { label: 'المصروفات', value: formatMoney(totalExpensesDoc, curr, ctx.lang) },
                ];

    const buildShareSummaryText = () => {
      const lines = [
        `ملخص تقارير ${ctx.settings.commercialName || ctx.settings.name}`,
        repFromDate || repToDate ? `الفترة: ${repFromDate || 'البداية'} → ${repToDate || todayStr}` : 'الفترة: الكل',
        `المبيعات: ${formatMoney(totalSalesDoc, curr, ctx.lang)} · المشتريات: ${formatMoney(totalPurchaseDoc, curr, ctx.lang)}`,
        `التحصيلات: ${formatMoney(totalReceiptsDoc, curr, ctx.lang)} · المصروفات: ${formatMoney(totalExpensesDoc, curr, ctx.lang)}`,
      ];
      if (effectiveAcc?.incomeStatement) {
        lines.push(`صافي الربح المحاسبي: ${formatMoney(effectiveAcc.incomeStatement.profit, curr, ctx.lang)}`);
      }
      if (agingData?.buckets) {
        lines.push(`إجمالي أعمار الديون: ${formatMoney(agingData.buckets.total, curr, ctx.lang)}`);
      }
      return lines.join('\n');
    };

    const handleNativeShareSummary = async () => {
      const text = buildShareSummaryText();
      const title = ctx.settings.commercialName || ctx.settings.name || 'ORVEX';
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
          await navigator.share({ title, text });
          return;
        } catch (err) {
          if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') return;
        }
      }
      try {
        await navigator.clipboard?.writeText(text);
        ctx.notify('تم نسخ ملخص التقرير للمشاركة', 'ok');
      } catch {
        ctx.notify('تعذرت المشاركة التلقائية — يمكنك تصدير PDF أو استخدام مشاركة واتساب', 'warn');
      }
    };

    const labelRepDocStatus = (s: string) =>
      s === 'posted' ? 'مرحل' : s === 'draft' ? 'مسودة' : s === 'void' ? 'ملغى' : s;

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <div className="flex items-center gap-1.5 no-print">
              {ctx.can(sc, 'export') && (
                <button
                  type="button"
                  onClick={() =>
                    sc === 'ORV-102'
                      ? exportReportTablePDF({
                          filename: 'orvex-inventory-valuation.pdf',
                          title: 'تقرير تقييم المخزون والجرد',
                          companyName: ctx.settings.commercialName || ctx.settings.name,
                          taxNo: ctx.settings.taxNo,
                          headers: canShowCost
                            ? ['الكود', 'الصنف', 'الكمية', 'التكلفة', 'قيمة التكلفة']
                            : ['الكود', 'الصنف', 'الكمية', 'سعر البيع', 'القيمة البيعية'],
                          rows: inventoryRows.map((r) =>
                            canShowCost
                              ? [
                                  r.item.sku || '—',
                                  r.item.name,
                                  formatNum(r.qty, 0),
                                  formatMoney(r.item.cost, curr, ctx.lang),
                                  formatMoney(r.costVal, curr, ctx.lang),
                                ]
                              : [
                                  r.item.sku || '—',
                                  r.item.name,
                                  formatNum(r.qty, 0),
                                  formatMoney(r.item.price, curr, ctx.lang),
                                  formatMoney(r.retailVal, curr, ctx.lang),
                                ],
                          ),
                          summaryPairs: canShowCost
                            ? [
                                { label: 'الأصناف', value: String(inventoryRows.length) },
                                { label: 'تكلفة المخزون', value: formatMoney(invTotalCostVal, curr, ctx.lang) },
                                { label: 'القيمة البيعية', value: formatMoney(invTotalRetailVal, curr, ctx.lang) },
                              ]
                            : [
                                { label: 'الأصناف', value: String(inventoryRows.length) },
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
                          summaryPairs: pdfSummaryPairs,
                          lang: ctx.lang,
                        })
                  }
                  className={btnPrimary}
                >
                  <FileText className="w-4 h-4" />
                  <span>PDF</span>
                </button>
              )}
              <button
                type="button"
                aria-label="خيارات التصدير والطباعة"
                onClick={() => setExportMenuOpen('rep')}
                className={btnSecondary}
              >
                <MoreHorizontal className="w-4 h-4" />
                <span>تصدير</span>
              </button>
            </div>
          }
        />
        <BottomSheet
          open={exportMenuOpen === 'rep'}
          onClose={() => setExportMenuOpen(null)}
          title="تصدير وطباعة التقرير"
        >
          <div className="space-y-2">
            {ctx.can(sc, 'export') && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (sc === 'ORV-102') {
                      exportRowsXLSX(
                        'orvex-inventory-valuation.xlsx',
                        'تقييم المخزون',
                        canShowCost
                          ? ['الكود', 'الصنف', 'الكمية', 'سعر التكلفة', 'قيمة التكلفة', 'سعر البيع', 'القيمة البيعية', 'الحد الأدنى']
                          : ['الكود', 'الصنف', 'الكمية', 'سعر البيع', 'القيمة البيعية', 'الحد الأدنى'],
                        inventoryRows.map((r) =>
                          canShowCost
                            ? [r.item.sku, r.item.name, r.qty, r.item.cost, r.costVal, r.item.price, r.retailVal, r.item.min_stock]
                            : [r.item.sku, r.item.name, r.qty, r.item.price, r.retailVal, r.item.min_stock],
                        ),
                        [ctx.settings.name, 'تقرير المخزون والجرد'],
                      );
                    } else {
                      exportRowsXLSX(
                        `orvex-${sc.toLowerCase()}-report.xlsx`,
                        reportTabs.find((t) => t.id === sc)?.label || 'تقرير',
                        ['الرمز', 'التاريخ', 'النوع', 'الطرف', 'الإجمالي', 'المدفوع', 'المتبقي', 'الحالة'],
                        reportDocs.map((d) => [d.code, d.date, labelKind(d.kind, ctx.lang), d.party_name || '', d.total, d.paid, d.remaining, d.status]),
                        [ctx.settings.name, reportTabs.find((t) => t.id === sc)?.label || 'تقرير'],
                      );
                    }
                    setExportMenuOpen(null);
                  }}
                  className={`${btnEmerald} w-full justify-start`}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>تصدير Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (sc === 'ORV-102') {
                      exportRowsCSV(
                        'orvex-inventory-valuation.csv',
                        canShowCost
                          ? ['الكود', 'الصنف', 'الكمية', 'سعر التكلفة', 'قيمة التكلفة', 'سعر البيع', 'القيمة البيعية', 'الحد الأدنى', 'التالف']
                          : ['الكود', 'الصنف', 'الكمية', 'سعر البيع', 'القيمة البيعية', 'الحد الأدنى', 'التالف'],
                        inventoryRows.map((r) =>
                          canShowCost
                            ? [r.item.sku, r.item.name, r.qty, r.item.cost, r.costVal, r.item.price, r.retailVal, r.item.min_stock, r.item.damagedQty]
                            : [r.item.sku, r.item.name, r.qty, r.item.price, r.retailVal, r.item.min_stock, r.item.damagedQty],
                        ),
                      );
                    } else {
                      exportRowsCSV(
                        `orvex-${sc.toLowerCase()}-report.csv`,
                        ['الرمز', 'التاريخ', 'النوع', 'الطرف', 'الإجمالي', 'المدفوع', 'المتبقي', 'الحالة'],
                        reportDocs.map((d) => [d.code, d.date, labelKind(d.kind, ctx.lang), d.party_name || '', d.total, d.paid, d.remaining, d.status]),
                      );
                    }
                    setExportMenuOpen(null);
                  }}
                  className={`${btnSecondary} w-full justify-start`}
                >
                  <Download className="w-4 h-4" />
                  <span>تصدير ملف CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    downloadFile(
                      'orvex-report.json',
                      JSON.stringify(
                        {
                          screen: sc,
                          filters: { repFromDate, repToDate, repPartyId, repEmployeeId, repWarehouseId },
                          docs: reportDocs,
                          inventoryValuation:
                            sc === 'ORV-102'
                              ? inventoryRows.map((r) =>
                                  canShowCost
                                    ? r
                                    : {
                                        item: { ...r.item, cost: undefined, stockValue: undefined },
                                        qty: r.qty,
                                        retailVal: r.retailVal,
                                      },
                                )
                              : undefined,
                          trialBalance: acc?.trialBalance,
                          income: effectiveAcc?.incomeStatement,
                          cashFlow: effectiveAcc?.cashFlow,
                          aging: agingData,
                          custody: ctx.custodyList,
                        },
                        null,
                        2,
                      ),
                      'application/json',
                    );
                    setExportMenuOpen(null);
                  }}
                  className={`${btnSecondary} w-full justify-start`}
                >
                  <Download className="w-4 h-4" />
                  <span>تصدير حزمة JSON</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setExportMenuOpen(null);
                setTimeout(() => void printCurrentViewNative('تقرير-ORVEX'), 120);
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <Printer className="w-4 h-4" />
              <span>طباعة التقرير</span>
            </button>
          </div>
        </BottomSheet>
        <ModuleInternalNav
          ctx={ctx}
          moduleId="reports"
          activeScreen={sc}
          mode={sc === 'ORV-098' ? 'hub' : 'strip'}
          metaByCode={{
            'ORV-099': formatMoney(repSummary ? repSummary.totals.salesTotal : Number(ctx.dashboard?.metrics?.salesTotal || 0), curr, ctx.lang),
            'ORV-100': formatMoney(agingData?.buckets.total || 0, curr, ctx.lang),
            'ORV-101': formatMoney(repSummary ? repSummary.totals.expensesTotal : Number(ctx.dashboard?.metrics?.expensesTotal || 0), curr, ctx.lang),
            'ORV-102': canShowCost ? formatMoney(invTotalCostVal, curr, ctx.lang) : `${inventoryBaseRows.length} صنف`,
            'ORV-104': formatMoney(acc?.incomeStatement.profit || 0, curr, ctx.lang),
            'ORV-103': targetsList.length > 0 ? `${avgTargetPct}% إنجاز (${targetsList.length})` : undefined,
          }}
        />

        {/* Compact Mobile-First Filters Panel */}
        <div className={`${cardCls} p-2.5 space-y-2 no-print`}>
          <div className="grid grid-cols-4 gap-1.5">
            {[
              { id: 'all', label: 'كل الفترات', from: '', to: '' },
              { id: 'today', label: 'اليوم', from: todayStr, to: todayStr },
              { id: 'month', label: 'هذا الشهر', from: monthStartStr, to: todayStr },
              { id: 'last30', label: '30 يوماً', from: last30Str, to: todayStr },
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
                  className={`min-h-[38px] px-1.5 rounded-xl text-[12px] font-bold whitespace-nowrap truncate cursor-pointer ${
                    active ? 'orvex-pri-grad font-extrabold shadow-[var(--shadow-sm)]' : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--border)]'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                className={`${inputCls} min-h-[40px] py-1.5 ps-9 ${repSearch ? 'pe-10' : ''} text-[13px]`}
                value={repSearch}
                onChange={(e) => setRepSearch(e.target.value)}
                placeholder="بحث برمز المستند أو الصنف..."
              />
              {repSearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setRepSearch('')}
                  className="w-9 h-9 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setRepAdvOpen((v) => !v)}
              className={`${repAdvOpen || advFiltersCount > 0 ? btnPrimary : btnSecondary} shrink-0 px-3`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>{advFiltersCount > 0 ? `تصفية (${advFiltersCount})` : 'تصفية'}</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${repAdvOpen ? 'rotate-180' : ''}`} />
            </button>
          </div>

          {repAdvOpen && (
            <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-[var(--border)]">
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">من تاريخ</label>
                <input type="date" className={inputCls} value={repFromDate} onChange={(e) => setRepFromDate(e.target.value)} />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">إلى تاريخ</label>
                <input type="date" className={inputCls} value={repToDate} onChange={(e) => setRepToDate(e.target.value)} />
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
                <select className={`${inputCls} col-span-2`} value={repWarehouseId} onChange={(e) => setRepWarehouseId(e.target.value)} aria-label="تصفية بالمستودع">
                  <option value="">كل المستودعات</option>
                  {ctx.warehouses.map((wh) => (
                    <option key={wh.id} value={wh.id}>
                      {wh.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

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
                setRepSubKind('all');
                setRepStatusFilter('all');
                setInvStatusFilter('all');
              }}
              className={`${btnSecondary} w-full text-xs`}
            >
              إعادة ضبط الفلاتر
            </button>
          )}
        </div>

        {repError && (
          <div className={`${cardCls} p-3 flex items-center justify-between gap-2 border border-[var(--expense)]/40 no-print`}>
            <span className="text-[12.5px] font-semibold text-[var(--expense)]">{repError}</span>
            <button type="button" onClick={() => setRepRetryTick((t) => t + 1)} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>إعادة المحاولة</span>
            </button>
          </div>
        )}

        {repLoading && !repError && (
          <div className={`${cardCls} px-3.5 py-2 text-[12px] font-semibold text-[var(--text-muted)] text-center no-print`}>
            جاري تحديث بيانات التقرير...
          </div>
        )}

        {/* Specific Analytics Strip per Tab */}
        {sc === 'ORV-099' && (
          <div className="space-y-2.5">
            <div className={`${cardCls} p-3.5 grid grid-cols-2 gap-2`}>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">إجمالي المبيعات ونقاط البيع</div>
                <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--income)]">{formatMoney(totalSalesDoc, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">مردودات المبيعات</div>
                <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--expense)]">{formatMoney(totalSaleRetDoc, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">إجمالي المشتريات</div>
                <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--brand)]">{formatMoney(totalPurchaseDoc, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">مردودات المشتريات</div>
                <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--warning)]">{formatMoney(totalPurRetDoc, curr, ctx.lang)}</div>
              </div>
            </div>

            <div className={`${cardCls} p-2.5 space-y-2 no-print`}>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'all' as const, label: 'كل الفواتير' },
                  { id: 'sale' as const, label: 'المبيعات' },
                  { id: 'sale_return' as const, label: 'مرتجع مبيعات' },
                  { id: 'purchase' as const, label: 'المشتريات' },
                  { id: 'purchase_return' as const, label: 'مرتجع مشتريات' },
                  { id: 'quote_order' as const, label: 'عروض وطلبات' },
                ].map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    onClick={() => setRepSubKind(k.id)}
                    className={`px-2.5 py-1 rounded-[var(--r-chip)] text-[11.5px] font-bold cursor-pointer ${
                      repSubKind === k.id
                        ? 'orvex-pri-grad text-[var(--onpri)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--border)]'
                    }`}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'all' as const, label: 'كل الحالات' },
                  { id: 'posted' as const, label: 'مرحل' },
                  { id: 'unpaid' as const, label: 'غير مسدد' },
                  { id: 'draft' as const, label: 'مسودة' },
                  { id: 'void' as const, label: 'ملغى' },
                ].map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setRepStatusFilter(st.id)}
                    className={`px-2.5 py-1 rounded-[var(--r-chip)] text-[11.5px] font-bold cursor-pointer ${
                      repStatusFilter === st.id
                        ? 'bg-[var(--text)] text-[var(--surface)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--border)]'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {sc === 'ORV-100' && (
          <div className={`${cardCls} p-3.5 grid grid-cols-2 gap-2`}>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">إجمالي التحصيلات وسندات القبض</div>
              <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--income)]">{formatMoney(totalReceiptsDoc, curr, ctx.lang)}</div>
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">سندات الصرف للموردين</div>
              <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--expense)]">{formatMoney(totalPaymentsDoc, curr, ctx.lang)}</div>
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">ذمم متجاوزة 30 يوماً</div>
              <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--warning)]">{formatMoney(overdueReceivables, curr, ctx.lang)}</div>
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">فواتير ذات متبقي مفتوح</div>
              <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--text)]">{openInvoicesCount}</div>
            </div>
          </div>
        )}

        {sc === 'ORV-101' && (
          <div className={`${cardCls} p-3.5 space-y-3`}>
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">إجمالي العهد النقدية (1005)</div>
                <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--brand)]">{formatMoney(totalCustodyCash, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">بضاعة العهدة بالتكلفة (1260)</div>
                <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--income)]">{formatMoney(totalCustodyGoods, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">إجمالي المصروفات</div>
                <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--expense)]">{formatMoney(totalExpensesDoc, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">مستحقات للمندوبين (2150)</div>
                <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--warning)]">{formatMoney(totalOwedToReps, curr, ctx.lang)}</div>
              </div>
            </div>

            {expenseByItem.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[var(--border)]">
                <div className="text-[14px] font-extrabold text-[var(--text)]">تحليل المصروفات حسب البند والمصدر</div>
                {expenseBySource.length > 0 && (
                  <div className="flex flex-wrap gap-2 text-[12.5px]">
                    {expenseBySource.map(([src, amt]) => (
                      <div key={src} className="px-2.5 py-1.5 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border)] tabular-nums">
                        <span className="text-[var(--text-muted)] font-medium">{src}: </span>
                        <span className="font-bold text-[var(--expense)]">{formatMoney(amt, curr, ctx.lang)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="divide-y divide-[var(--border)]">
                  {expenseByItem.slice(0, 8).map(([itemLabel, amt]) => (
                    <div key={itemLabel} className="py-2.5 flex items-center justify-between gap-2">
                      <span className="text-[14.5px] font-semibold text-[var(--text)] truncate">{itemLabel}</span>
                      <span className="text-[14.5px] font-extrabold tabular-nums text-[var(--expense)] shrink-0">{formatMoney(amt, curr, ctx.lang)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {ctx.custodyList.length > 0 && (
              <div className="divide-y divide-[var(--border)] pt-2 border-t border-[var(--border)]">
                {filteredCustodyList.map((c) => (
                  <div key={c.repId} className="py-2.5 flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="text-[14.5px] font-bold text-[var(--text)] truncate">{c.employee.name}</div>
                      <div className="text-[12.5px] font-medium font-mono-num text-[var(--text-muted)] mt-0.5 truncate">
                        بضاعة: {formatMoney(c.goods, curr, ctx.lang)} · مصروف: <span className="text-[var(--expense)] font-semibold">{formatMoney(c.expenses, curr, ctx.lang)}</span>
                      </div>
                    </div>
                    <div className="text-end shrink-0 font-mono-num">
                      <div className="text-[14.5px] font-extrabold text-[var(--brand)]">{formatMoney(c.cash, curr, ctx.lang)}</div>
                      <div className="text-[12px] font-semibold text-[var(--text-muted)]">له: {formatMoney(c.owedToRep, curr, ctx.lang)}</div>
                    </div>
                  </div>
                ))}
                {filteredCustodyList.length === 0 && (
                  <div className="py-4 text-center text-[13px] font-medium text-[var(--text-muted)]">لا توجد عهد مناديب مطابقة للتصفية الحالية.</div>
                )}
              </div>
            )}
          </div>
        )}

        {sc === 'ORV-102' && (
          <div className="space-y-3" data-testid="inventory-report-panel">
            <div className={`${cardCls} p-2.5 space-y-2 no-print`}>
              {ctx.warehouses.length > 0 && (
                <select
                  className={inputCls}
                  value={repWarehouseId}
                  onChange={(e) => setRepWarehouseId(e.target.value)}
                  aria-label="المستودع في تقرير المخزون"
                >
                  <option value="">كل المستودعات</option>
                  {ctx.warehouses.map((wh) => (
                    <option key={wh.id} value={wh.id}>
                      {wh.name}
                    </option>
                  ))}
                </select>
              )}
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'all' as const, label: `الكل (${inventoryBaseRows.length})` },
                  { id: 'low' as const, label: `منخفض (${invLowStockRows.length})` },
                  { id: 'out' as const, label: `نافد (${invOutOfStockCount})` },
                  { id: 'ok' as const, label: 'متوفر' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setInvStatusFilter(opt.id)}
                    className={`px-2.5 py-1 rounded-[var(--r-chip)] text-[11.5px] font-bold cursor-pointer ${
                      invStatusFilter === opt.id
                        ? 'orvex-pri-grad text-[var(--onpri)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--border)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className={`${cardCls} p-3.5 grid grid-cols-2 gap-2`}>
              {canShowCost && (
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">قيمة المخزون بالتكلفة</div>
                  <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--brand)]">{formatMoney(invTotalCostVal, curr, ctx.lang)}</div>
                </div>
              )}
              <div className={`p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] ${!canShowCost ? 'col-span-2' : ''}`}>
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">القيمة البيعية المتوقعة</div>
                <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--income)]">{formatMoney(invTotalRetailVal, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">أصناف حد الطلب / نفدت</div>
                <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--warning)]">
                  {invLowStockRows.length} منخفض · {invOutOfStockCount} نافد
                </div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">كميات التالف والمعزول</div>
                <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--expense)]">{formatNum(invDamagedQty)}</div>
              </div>
            </div>

            <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
              {inventoryRows.map(({ item, qty, costVal, retailVal }) => {
                const isOut = qty <= 0;
                const isLow = qty > 0 && qty <= Number(item.min_stock || 0);
                return (
                  <div key={item.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="font-bold text-[15px] text-[var(--text)] truncate">{item.name}</div>
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 tabular-nums truncate">
                        {item.sku} · {item.unit_name || 'وحدة'} · حد {formatNum(item.min_stock)}
                        {item.damagedQty > 0 ? ` · تالف ${formatNum(item.damagedQty)}` : ''}
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className={`text-[14.5px] font-extrabold tabular-nums ${isOut ? 'text-[var(--expense)]' : isLow ? 'text-[var(--warning)]' : 'text-[var(--text)]'}`}>
                        {formatNum(qty)} {item.unit_name || ''}
                      </div>
                      <div className="text-[12.5px] text-[var(--brand)] font-bold tabular-nums">
                        {formatMoney(canShowCost ? costVal : retailVal, curr, ctx.lang)}
                      </div>
                    </div>
                  </div>
                );
              })}
              {inventoryRows.length === 0 && (
                <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">لا توجد أصناف مخزنية مطابقة للتصفية.</div>
              )}
            </div>
          </div>
        )}

        {sc === 'ORV-104' && (
          <div className="space-y-2.5" data-testid="profits-adjustments-panel">
            {repPeriodAccError && (
              <div className={`${cardCls} p-3 flex items-center justify-between gap-2 border border-[var(--expense)]/40 no-print`}>
                <span className="text-[12.5px] font-semibold text-[var(--expense)]">{repPeriodAccError}</span>
                <button type="button" onClick={() => setRepPeriodRetryTick((t) => t + 1)} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>إعادة</span>
                </button>
              </div>
            )}
            {repPeriodAccLoading && (
              <div className={`${cardCls} px-3.5 py-2 text-[12px] font-semibold text-[var(--text-muted)] text-center no-print`}>
                جاري احتساب الأرباح والتسويات للفترة المحددة...
              </div>
            )}
            {effectiveAcc?.incomeStatement ? (
              <div className={`${cardCls} p-3.5 space-y-3`}>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                    <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">صافي المبيعات</div>
                    <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--text)]">{formatMoney(effectiveAcc.incomeStatement.netSales, curr, ctx.lang)}</div>
                  </div>
                  <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                    <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">تكلفة المبيعات (COGS)</div>
                    <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--warning)]">{formatMoney(effectiveAcc.incomeStatement.cogs, curr, ctx.lang)}</div>
                  </div>
                  <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                    <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">مجمل الربح</div>
                    <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--brand)]">{formatMoney(effectiveAcc.incomeStatement.grossProfit, curr, ctx.lang)}</div>
                  </div>
                  <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                    <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">صافي الربح المحاسبي</div>
                    <div className={`font-extrabold text-[15.5px] tabular-nums mt-0.5 ${effectiveAcc.incomeStatement.profit >= 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                      {formatMoney(effectiveAcc.incomeStatement.profit, curr, ctx.lang)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                    <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">الإهلاك المحاسبي (6200)</div>
                    <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--warning)]">{formatMoney(effectiveAcc.incomeStatement.depreciation, curr, ctx.lang)}</div>
                  </div>
                  <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                    <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">التسويات والفروقات (6100)</div>
                    <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--text)]">{formatMoney(effectiveAcc.incomeStatement.adjustments, curr, ctx.lang)}</div>
                  </div>
                  <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                    <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">المصروفات التشغيلية</div>
                    <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--expense)]">{formatMoney(effectiveAcc.incomeStatement.opex, curr, ctx.lang)}</div>
                  </div>
                  <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                    <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">الرواتب والأجور (6300)</div>
                    <div className="font-extrabold text-[15.5px] tabular-nums mt-0.5 text-[var(--text)]">{formatMoney(effectiveAcc.incomeStatement.payroll, curr, ctx.lang)}</div>
                  </div>
                </div>
              </div>
            ) : !repPeriodAccLoading ? (
              <div className={`${cardCls} p-4 text-center text-[13px] font-medium text-[var(--text-muted)]`}>
                بيانات قائمة الدخل غير متاحة لهذه الفترة أو تتطلب صلاحية الاطلاع المحاسبي.
              </div>
            ) : null}
          </div>
        )}

        {sc === 'ORV-105' && (
          <div className={`${cardCls} p-3.5 space-y-3`} data-testid="export-share-hub-panel">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-extrabold text-[15px] text-[var(--text)]">مركز التصدير والمشاركة الفورية</h3>
                <p className="text-[12px] font-medium text-[var(--text-muted)] mt-0.5">
                  تصدير ومشاركة التقارير المفلترة المتاحة لصلاحياتك بصيغ PDF وExcel وCSV وJSON.
                </p>
              </div>
            </div>

            {!ctx.can('ORV-105', 'export') ? (
              <div className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] text-[12.5px] font-semibold text-[var(--text-muted)]">
                صلاحيتك الحالية تقتصر على العرض دون التصدير. يمكنك استعراض المستندات والملخصات أدناه.
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      exportReportTablePDF({
                        filename: 'orvex-comprehensive-report.pdf',
                        title: 'التقرير الشامل للمنشأة',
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
                        summaryPairs: pdfSummaryPairs,
                        lang: ctx.lang,
                      })
                    }
                    className={`${btnPrimary} w-full`}
                  >
                    <FileText className="w-4 h-4" />
                    <span>تصدير المستندات PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsXLSX(
                        'orvex-comprehensive-report.xlsx',
                        'المستندات المفلترة',
                        ['الرمز', 'التاريخ', 'النوع', 'الطرف', 'الإجمالي', 'المدفوع', 'المتبقي', 'الحالة'],
                        reportDocs.map((d) => [d.code, d.date, labelKind(d.kind, ctx.lang), d.party_name || '', d.total, d.paid, d.remaining, d.status]),
                        [ctx.settings.name, 'مركز التصدير والمشاركة'],
                      )
                    }
                    className={`${btnEmerald} w-full`}
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>تصدير Excel (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsCSV(
                        'orvex-filtered-docs.csv',
                        ['الرمز', 'التاريخ', 'النوع', 'الطرف', 'الإجمالي', 'المدفوع', 'المتبقي', 'الحالة'],
                        reportDocs.map((d) => [d.code, d.date, labelKind(d.kind, ctx.lang), d.party_name || '', d.total, d.paid, d.remaining, d.status]),
                      )
                    }
                    className={`${btnSecondary} w-full`}
                  >
                    <Download className="w-4 h-4" />
                    <span>المستندات CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadFile(
                        'orvex-export-bundle.json',
                        JSON.stringify(
                          {
                            exportedAt: new Date().toISOString(),
                            filters: { repFromDate, repToDate, repPartyId, repEmployeeId, repWarehouseId },
                            docs: reportDocs,
                            aging: ctx.can('ORV-100', 'view') ? agingData : undefined,
                            custody: ctx.can('ORV-101', 'view') ? filteredCustodyList : undefined,
                            inventory: ctx.can('ORV-102', 'view')
                              ? inventoryRows.map((r) => (canShowCost ? r : { sku: r.item.sku, name: r.item.name, qty: r.qty, retailVal: r.retailVal }))
                              : undefined,
                            incomeStatement: acc?.incomeStatement,
                          },
                          null,
                          2,
                        ),
                        'application/json',
                      )
                    }
                    className={`${btnSecondary} w-full`}
                  >
                    <Download className="w-4 h-4" />
                    <span>حزمة JSON الشاملة</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--border)]">
                  {ctx.can('ORV-100', 'view') && agingData && (
                    <button
                      type="button"
                      onClick={() =>
                        exportRowsCSV(
                          `orvex-aging-${agingType}.csv`,
                          ['الطرف', '0-30 يوم', '31-60 يوم', '61-90 يوم', '+90 يوم', 'الإجمالي'],
                          filteredAgingParties.map((r) => [r.partyName, r.current, r.d31_60, r.d61_90, r.d90_plus, r.total]),
                        )
                      }
                      className={`${btnSecondary} w-full text-xs`}
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>أعمار الديون CSV</span>
                    </button>
                  )}
                  {ctx.can('ORV-101', 'view') && filteredCustodyList.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        exportRowsCSV(
                          'orvex-custody-summary.csv',
                          ['المندوب', 'العهدة النقدية', 'بضاعة العهدة', 'المصروفات', 'مستحق للمندوب'],
                          filteredCustodyList.map((c) => [c.employee.name, c.cash, c.goods, c.expenses, c.owedToRep]),
                        )
                      }
                      className={`${btnSecondary} w-full text-xs`}
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>ملخص العهد CSV</span>
                    </button>
                  )}
                  {ctx.can('ORV-102', 'view') && inventoryRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        exportRowsCSV(
                          'orvex-inventory-valuation.csv',
                          canShowCost
                            ? ['الكود', 'الصنف', 'الكمية', 'سعر التكلفة', 'قيمة التكلفة', 'سعر البيع', 'القيمة البيعية']
                            : ['الكود', 'الصنف', 'الكمية', 'سعر البيع', 'القيمة البيعية'],
                          inventoryRows.map((r) =>
                            canShowCost
                              ? [r.item.sku, r.item.name, r.qty, r.item.cost, r.costVal, r.item.price, r.retailVal]
                              : [r.item.sku, r.item.name, r.qty, r.item.price, r.retailVal],
                          ),
                        )
                      }
                      className={`${btnSecondary} w-full text-xs`}
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>تقييم المخزون CSV</span>
                    </button>
                  )}
                  {(ctx.can('ORV-092', 'view') || ctx.can('ORV-093', 'view') || ctx.can('ORV-104', 'view')) && acc?.trialBalance && (
                    <button
                      type="button"
                      onClick={() =>
                        exportRowsCSV(
                          'orvex-trial-balance.csv',
                          ['الرمز', 'الحساب', 'النوع', 'مدين', 'دائن', 'رصيد مدين', 'رصيد دائن'],
                          acc.trialBalance.rows.map((r) => [r.code, r.nameAr, r.type, r.debit, r.credit, r.drBal, r.crBal]),
                        )
                      }
                      className={`${btnSecondary} w-full text-xs`}
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>ميزان المراجعة CSV</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--border)]">
                  <button type="button" onClick={() => void handleNativeShareSummary()} className={`${btnPrimary} w-full`}>
                    <Share2 className="w-4 h-4" />
                    <span>مشاركة الملخص</span>
                  </button>
                  <button type="button" onClick={() => void printCurrentViewNative('مركز-التصدير-ORVEX')} className={`${btnSecondary} w-full`}>
                    <Printer className="w-4 h-4" />
                    <span>طباعة التقرير</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {['ORV-098', 'ORV-099', 'ORV-104'].includes(sc) && (
          <SmartAnalyticsPanel ctx={ctx} />
        )}

        {/* Debt Aging Panel */}
        {(sc === 'ORV-098' || sc === 'ORV-100' || !['ORV-099', 'ORV-101', 'ORV-102', 'ORV-104', 'ORV-105'].includes(sc)) && (
          <div className={`${cardCls} p-4 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-extrabold text-[15px] text-[var(--text)]">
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

            {agingError && (
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--expense)]/40 flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-semibold text-[var(--expense)]">{agingError}</span>
                <button type="button" onClick={() => setAgingRetryTick((t) => t + 1)} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>إعادة</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">0–30 يوماً</div>
                <div className="font-extrabold text-[14.5px] mt-0.5 tabular-nums text-[var(--text)]">{formatMoney(agingData?.buckets.current || 0, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">31–60 يوماً</div>
                <div className="font-extrabold text-[14.5px] mt-0.5 text-[var(--warning)] tabular-nums">{formatMoney(agingData?.buckets.d31_60 || 0, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">61–90 يوماً</div>
                <div className="font-extrabold text-[14.5px] mt-0.5 text-[var(--warning)] tabular-nums">{formatMoney(agingData?.buckets.d61_90 || 0, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">+90 يوماً</div>
                <div className="font-extrabold text-[14.5px] mt-0.5 text-[var(--expense)] tabular-nums">{formatMoney(agingData?.buckets.d90_plus || 0, curr, ctx.lang)}</div>
              </div>
              <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--primary-soft)] border border-[var(--brand)]/25 col-span-2 flex items-center justify-between">
                <span className="text-[12.5px] text-[var(--brand)] font-bold">الإجمالي القائم</span>
                <span className="font-extrabold text-[15px] text-[var(--brand)] tabular-nums">{formatMoney(agingData?.buckets.total || 0, curr, ctx.lang)}</span>
              </div>
            </div>

            {(agingData?.parties || []).length > 0 && (
              <div className="divide-y divide-[var(--border)]">
                {filteredAgingParties.map((row) => (
                  <div key={row.partyId} className="py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[14.5px] text-[var(--text)] truncate">{row.partyName}</span>
                      <span className="font-mono-num text-[14.5px] font-extrabold text-[var(--brand)] shrink-0">{formatMoney(row.total, curr, ctx.lang)}</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1 text-[12px] font-semibold font-mono-num text-[var(--text-muted)]">
                      <span>0-30: {formatNum(row.current)}</span>
                      <span className="text-[var(--warning)]">31-60: {formatNum(row.d31_60)}</span>
                      <span className="text-[var(--warning)]">61-90: {formatNum(row.d61_90)}</span>
                      <span className="text-[var(--expense)] text-end">+90: {formatNum(row.d90_plus)}</span>
                    </div>
                  </div>
                ))}
                {filteredAgingParties.length === 0 && (
                  <div className="py-4 text-center text-[13px] font-medium text-[var(--text-muted)]">لا توجد ذمم أطراف مطابقة للتصفية الحالية.</div>
                )}
              </div>
            )}
          </div>
        )}

        <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
          {reportDocs.map((d) => {
            const canOpenDoc = ctx.can('ORV-016', 'view');
            return (
              <div
                key={d.id}
                onClick={canOpenDoc ? () => ctx.go('ORV-016', { docId: d.id }) : undefined}
                className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 ${canOpenDoc ? 'cursor-pointer hover:bg-[var(--surface-2)]/60' : ''}`}
              >
                <div className="min-w-0">
                  <div className="font-bold text-[15px] text-[var(--text)] leading-snug truncate">{d.party_name || d.memo || 'عام'}</div>
                  <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 tabular-nums truncate">
                    {d.code} · {labelKind(d.kind, ctx.lang)} · <span dir="ltr" className="inline-block">{formatDateAr(d.date, ctx.lang)}</span>
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <div className="font-extrabold text-[15px] tabular-nums text-[var(--text)]">{formatMoney(d.total, d.currency || curr, ctx.lang)}</div>
                  <div className={`text-[12px] font-semibold ${d.status === 'void' ? 'text-[var(--expense)]' : d.status === 'draft' ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>
                    {labelRepDocStatus(d.status)}
                    {d.status === 'posted' && Number(d.remaining || 0) > 0 ? ` · متبقي ${formatNum(d.remaining)}` : ''}
                  </div>
                </div>
              </div>
            );
          })}
          {reportDocs.length === 0 && (
            <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">لا توجد مستندات ضمن هذا التصنيف بعد.</div>
          )}
        </div>

        {reportTotalPages > 1 && (
          <div className={`${cardCls} p-2.5 flex items-center justify-between gap-2 no-print`}>
            <button
              type="button"
              disabled={repPage <= 1}
              onClick={() => setRepPage((p) => Math.max(1, p - 1))}
              className={`${btnSecondary} min-h-[36px] px-3 text-[12.5px] disabled:opacity-45`}
            >
              <ChevronRight className="w-4 h-4" />
              <span>السابق</span>
            </button>
            <div className="text-[12px] font-bold text-[var(--text-muted)] tabular-nums">
              صفحة {repPage} من {reportTotalPages} ({reportDocsTotal} مستند)
            </div>
            <button
              type="button"
              disabled={repPage >= reportTotalPages}
              onClick={() => setRepPage((p) => Math.min(reportTotalPages, p + 1))}
              className={`${btnSecondary} min-h-[36px] px-3 text-[12.5px] disabled:opacity-45`}
            >
              <span>التالي</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    );
  }

  // ==================== ORV-126..129 FIXED ASSETS ====================
  if (['ORV-126', 'ORV-127', 'ORV-128', 'ORV-129'].includes(sc)) {
    const allAssets = ctx.ops?.assets || [];
    const activeAssetsList = allAssets.filter((a) => a.status === 'active');
    const qAsset = assetSearch.trim().toLowerCase();
    const assets = allAssets.filter((as) => {
      if (assetStatusFilter !== 'all' && as.status !== assetStatusFilter) return false;
      if (qAsset && !`${as.name} ${as.category}`.toLowerCase().includes(qAsset)) return false;
      return true;
    });
    const activeAssetsCount = activeAssetsList.length;
    const totalAssetsCost = activeAssetsList.reduce((s, a) => s + Number(a.cost || 0), 0);
    const totalAssetsAccum = activeAssetsList.reduce((s, a) => s + Number(a.accum || 0), 0);
    const totalAssetsBv = activeAssetsList.reduce((s, a) => s + Math.max(0, Number(a.cost || 0) - Number(a.accum || 0)), 0);
    const activeDisposalAsset = allAssets.find((a) => a.id === dispAssetId);
    const activeDisposalBv = activeDisposalAsset ? Math.max(0, activeDisposalAsset.cost - activeDisposalAsset.accum) : 0;
    const canDepreciate = ctx.can('ORV-127', 'post');
    const canDispose = ctx.can('ORV-128', 'post');
    const canVoidAssetDoc = ctx.can('ORV-018', 'void');
    const canExportReport = ctx.can('ORV-129', 'export');

    const assetTabs = [
      ctx.can('ORV-126', 'view') ? { id: 'ORV-126', label: 'سجل الأصول', count: allAssets.length } : null,
      ctx.can('ORV-127', 'view') || canDepreciate ? { id: 'ORV-127', label: 'قيد الإهلاك' } : null,
      ctx.can('ORV-128', 'view') || canDispose ? { id: 'ORV-128', label: 'بيع وإعدام' } : null,
      ctx.can('ORV-129', 'view') ? { id: 'ORV-129', label: 'تقرير الأصول' } : null,
    ].filter((x): x is NonNullable<typeof x> => Boolean(x));

    const depreciableAssets = activeAssetsList.filter((a) => Math.max(0, a.cost - a.accum) > 0);
    const selectedDepAsset = depreciableAssets.find((a) => a.id === depAssetId) || depreciableAssets[0] || null;
    const selectedDepBv = selectedDepAsset ? Math.max(0, selectedDepAsset.cost - selectedDepAsset.accum) : 0;
    const suggestedDepMonthly = selectedDepAsset
      ? Math.min(selectedDepBv, Math.round((selectedDepAsset.cost / Math.max(1, selectedDepAsset.life_years * 12)) * 100) / 100)
      : 0;
    const suggestedDepYearly = selectedDepAsset
      ? Math.min(selectedDepBv, Math.round((selectedDepAsset.cost / Math.max(1, selectedDepAsset.life_years)) * 100) / 100)
      : 0;

    const selectedFormDisposalAsset = activeAssetsList.find((a) => a.id === dispAssetId) || activeAssetsList[0] || null;
    const selectedFormDisposalBv = selectedFormDisposalAsset ? Math.max(0, selectedFormDisposalAsset.cost - selectedFormDisposalAsset.accum) : 0;
    const effectiveDispPrice = dispMode === 'scrap' ? 0 : Math.max(0, Number(dispPrice || 0));

    const depHistoryDocs = ctx.docs.filter((d) => d.kind === 'depreciation');
    const disposalHistoryDocs = ctx.docs.filter((d) => d.kind === 'asset_disposal');

    // Category Breakdown (ORV-129)
    const categoryStats = Array.from(
      assets
        .reduce((map, a) => {
          const cat = a.category || 'أخرى';
          const cur = map.get(cat) || { category: cat, count: 0, activeCount: 0, cost: 0, accum: 0, bv: 0 };
          cur.count += 1;
          if (a.status === 'active') {
            cur.activeCount += 1;
            cur.cost += Number(a.cost || 0);
            cur.accum += Number(a.accum || 0);
            cur.bv += Math.max(0, Number(a.cost || 0) - Number(a.accum || 0));
          }
          map.set(cat, cur);
          return map;
        }, new Map<string, { category: string; count: number; activeCount: number; cost: number; accum: number; bv: number }>())
        .values(),
    );

    const handleExportAssetsPDF = () => {
      exportReportTablePDF({
        filename: 'orvex-fixed-assets-report.pdf',
        title: 'تقرير الأصول الثابتة ومجمع الإهلاك',
        companyName: ctx.settings.commercialName || ctx.settings.name,
        taxNo: ctx.settings.taxNo,
        headers: ['الأصل', 'التصنيف', 'التكلفة', 'مجمع الإهلاك', 'صافي الدفترية', 'الحالة'],
        rows: assets.map((a) => [
          a.name,
          a.category,
          formatMoney(a.cost, curr, ctx.lang),
          formatMoney(a.accum, curr, ctx.lang),
          formatMoney(Math.max(0, a.cost - a.accum), curr, ctx.lang),
          a.status === 'active' ? 'نشط' : 'مُتخارج',
        ]),
        summaryPairs: [
          { label: 'الأصول النشطة', value: String(activeAssetsCount) },
          { label: 'التكلفة الدفترية', value: formatMoney(totalAssetsCost, curr, ctx.lang) },
          { label: 'مجمع الإهلاك', value: formatMoney(totalAssetsAccum, curr, ctx.lang) },
          { label: 'صافي القيمة الدفترية', value: formatMoney(totalAssetsBv, curr, ctx.lang) },
        ],
        lang: ctx.lang,
      });
    };

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <div className="flex items-center gap-1.5 no-print">
              {ctx.can('ORV-126', 'add') && (
                <button type="button" onClick={() => setAddAssetOpen(true)} className={btnPrimary}>
                  <Plus className="w-4 h-4" />
                  <span>أصل</span>
                </button>
              )}
              {sc === 'ORV-129' && canExportReport && (
                <>
                  <button type="button" onClick={handleExportAssetsPDF} className={btnSecondary}>
                    <FileText className="w-4 h-4" />
                    <span>PDF</span>
                  </button>
                  <button type="button" onClick={() => setAssetExportMenuOpen(true)} className={btnSecondary}>
                    <MoreHorizontal className="w-4 h-4" />
                  </button>
                </>
              )}
              <PrintButton />
            </div>
          }
        />

        {assetTabs.length > 1 && <SectionTabs tabs={assetTabs} activeId={sc} onSelect={(id) => ctx.go(id)} />}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className={`${cardCls} p-2.5 text-center`}>
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">الأصول النشطة</div>
            <div className="font-mono-num text-[15px] font-extrabold text-[var(--text)] mt-0.5">{activeAssetsCount}</div>
          </div>
          <div className={`${cardCls} p-2.5 text-center`}>
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">التكلفة الدفترية</div>
            <div className="font-mono-num text-[13px] font-extrabold text-[var(--brand)] mt-0.5">{formatMoney(totalAssetsCost, curr, ctx.lang)}</div>
          </div>
          <div className={`${cardCls} p-2.5 text-center`}>
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">مجمع الإهلاك</div>
            <div className="font-mono-num text-[13px] font-extrabold text-[var(--warning)] mt-0.5">{formatMoney(totalAssetsAccum, curr, ctx.lang)}</div>
          </div>
          <div className={`${cardCls} p-2.5 text-center`}>
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">صافي القيمة</div>
            <div className="font-mono-num text-[13px] font-extrabold text-[var(--income)] mt-0.5">{formatMoney(totalAssetsBv, curr, ctx.lang)}</div>
          </div>
        </div>

        {/* Dedicated ORV-127 Depreciation Entry + History */}
        {sc === 'ORV-127' && (
          <div className="space-y-3">
            {canDepreciate && (
              <div className={`${cardCls} p-3.5 space-y-3 no-print`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[14.5px] font-extrabold text-[var(--text)]">إثبات قيد إهلاك دوري</h3>
                  {selectedDepAsset && (
                    <span className="text-[12px] font-bold text-[var(--income)] tabular-nums">
                      المتبقي: {formatMoney(selectedDepBv, curr, ctx.lang)}
                    </span>
                  )}
                </div>
                {depreciableAssets.length === 0 ? (
                  <div className="text-[13px] text-[var(--text-muted)] py-2">لا توجد أصول نشطة متبقٍ فيها رصيد قابل للإهلاك.</div>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الأصل الثابت</label>
                      <select
                        className={inputCls}
                        value={selectedDepAsset?.id || ''}
                        onChange={(e) => {
                          const id = e.target.value;
                          setDepAssetId(id);
                          const a = depreciableAssets.find((x) => x.id === id);
                          if (a) {
                            const bv = Math.max(0, a.cost - a.accum);
                            const m = Math.min(bv, Math.round((a.cost / Math.max(1, a.life_years * 12)) * 100) / 100);
                            setDepAmount(m);
                          }
                        }}
                      >
                        {depreciableAssets.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({a.category}) · متبقي {formatMoney(Math.max(0, a.cost - a.accum), curr, ctx.lang)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDepAmount(suggestedDepMonthly)}
                        className={`${btnSecondary} min-h-[34px] px-2.5 text-[11.5px]`}
                      >
                        قسط شهري ({formatNum(suggestedDepMonthly)})
                      </button>
                      <button
                        type="button"
                        onClick={() => setDepAmount(suggestedDepYearly)}
                        className={`${btnSecondary} min-h-[34px] px-2.5 text-[11.5px]`}
                      >
                        قسط سنوي ({formatNum(suggestedDepYearly)})
                      </button>
                      <button
                        type="button"
                        onClick={() => setDepAmount(selectedDepBv)}
                        className={`${btnSecondary} min-h-[34px] px-2.5 text-[11.5px]`}
                      >
                        كامل المتبقي ({formatNum(selectedDepBv)})
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">قيمة الإهلاك ({curr})</label>
                        <input
                          type="number"
                          min={0.01}
                          max={selectedDepBv}
                          step="0.01"
                          dir="ltr"
                          className={`${inputCls} tabular-nums`}
                          value={depAmount || suggestedDepMonthly}
                          onChange={(e) => setDepAmount(Number(e.target.value))}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">تاريخ القيد</label>
                        <input type="date" dir="ltr" className={inputCls} value={depDate} onChange={(e) => setDepDate(e.target.value)} />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">البيان</label>
                      <input
                        className={inputCls}
                        value={depMemo}
                        onChange={(e) => setDepMemo(e.target.value)}
                        placeholder={selectedDepAsset ? `قيد إهلاك: ${selectedDepAsset.name}` : 'بيان قيد الإهلاك'}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={assetBusy || !selectedDepAsset}
                      onClick={async () => {
                        if (!selectedDepAsset || assetBusy) return;
                        const amt = Number(depAmount || suggestedDepMonthly);
                        if (!Number.isFinite(amt) || amt <= 0) {
                          ctx.notify('قيمة الإهلاك يجب أن تكون أكبر من صفر', 'err');
                          return;
                        }
                        if (amt > selectedDepBv) {
                          ctx.notify('قيمة الإهلاك تتجاوز القيمة الدفترية المتبقية للأصل', 'err');
                          return;
                        }
                        setAssetBusy(true);
                        try {
                          const res = await ctx.postDoc({
                            kind: 'depreciation',
                            assetId: selectedDepAsset.id,
                            amount: amt,
                            date: depDate || getLocalToday(),
                            memo: depMemo.trim() || `قيد إهلاك: ${selectedDepAsset.name}`,
                          });
                          if (res && !res.error) {
                            setDepAmount(0);
                            setDepMemo('');
                          }
                        } catch (err) {
                          ctx.notify(err instanceof Error ? err.message : 'تعذر ترحيل قيد الإهلاك', 'err');
                        } finally {
                          setAssetBusy(false);
                        }
                      }}
                      className={`${btnPrimary} w-full`}
                    >
                      {assetBusy ? 'جاري الترحيل...' : 'ترحيل قيد الإهلاك (6200 → 1590)'}
                    </button>
                  </>
                )}
              </div>
            )}

            <div className={`${cardCls} p-3.5 space-y-2`}>
              <div className="flex items-center justify-between">
                <h3 className="text-[14px] font-extrabold text-[var(--text)]">سجل قيود الإهلاك</h3>
                <span className="text-[12px] font-bold text-[var(--text-muted)] tabular-nums">{depHistoryDocs.length}</span>
              </div>
              {depHistoryDocs.length === 0 ? (
                <div className="text-[13px] text-[var(--text-muted)] py-2 text-center">لم تُسجل قيود إهلاك بعد.</div>
              ) : (
                <div className="divide-y divide-[var(--border)]">
                  {depHistoryDocs.slice(0, 30).map((d) => (
                    <div key={d.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[14px] font-bold text-[var(--text)] truncate">{d.memo || 'قيد إهلاك أصل'}</div>
                        <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
                          {d.code} · {formatDateAr(d.date, ctx.lang)} · {d.status === 'void' ? 'ملغى / معكوس' : 'مرحل'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono-num text-[14px] font-extrabold text-[var(--warning)]">{formatMoney(d.total, d.currency || curr, ctx.lang)}</span>
                        {canVoidAssetDoc && d.status === 'posted' && (
                          <button
                            type="button"
                            onClick={() => {
                              setAssetVoidReason('');
                              setPendingVoidAssetDoc({ docId: d.id, code: d.code, kindLabel: 'قيد إهلاك' });
                            }}
                            className={`${btnDanger} min-h-[34px] px-2.5 text-[11.5px] no-print`}
                          >
                            عكس
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Dedicated ORV-128 Asset Disposal Form + History */}
        {sc === 'ORV-128' && (
          <div className="space-y-3">
            {canDispose && (
              <div className={`${cardCls} p-3.5 space-y-3 no-print`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[14.5px] font-extrabold text-[var(--text)]">بيع أو إعدام أصل ثابت</h3>
                  {selectedFormDisposalAsset && (
                    <span className="text-[12px] font-bold text-[var(--brand)] tabular-nums">
                      الدفترية: {formatMoney(selectedFormDisposalBv, curr, ctx.lang)}
                    </span>
                  )}
                </div>
                {activeAssetsList.length === 0 ? (
                  <div className="text-[13px] text-[var(--text-muted)] py-2">لا توجد أصول نشطة متاحة للبيع أو الإعدام.</div>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الأصل المراد التخارج منه</label>
                      <select
                        className={inputCls}
                        value={selectedFormDisposalAsset?.id || ''}
                        onChange={(e) => {
                          const id = e.target.value;
                          setDispAssetId(id);
                          const a = activeAssetsList.find((x) => x.id === id);
                          if (a && dispMode === 'sale') setDispPrice(Math.max(0, a.cost - a.accum));
                        }}
                      >
                        {activeAssetsList.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({a.category}) · الدفترية {formatMoney(Math.max(0, a.cost - a.accum), curr, ctx.lang)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setDispMode('sale');
                          setDispPrice(selectedFormDisposalBv);
                        }}
                        className={dispMode === 'sale' ? btnPrimary : btnSecondary}
                      >
                        بيع بمقابل
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDispMode('scrap');
                          setDispPrice(0);
                        }}
                        className={dispMode === 'scrap' ? btnDanger : btnSecondary}
                      >
                        إعدام / تخريد (صفر)
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">
                          {dispMode === 'scrap' ? 'قيمة الاستبعاد' : `سعر البيع (${curr})`}
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          dir="ltr"
                          disabled={dispMode === 'scrap'}
                          className={`${inputCls} tabular-nums`}
                          value={effectiveDispPrice}
                          onChange={(e) => setDispPrice(Number(e.target.value))}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">حساب التحصيل</label>
                        <select
                          className={inputCls}
                          disabled={dispMode === 'scrap' || effectiveDispPrice <= 0}
                          value={dispPayMethod}
                          onChange={(e) => setDispPayMethod(e.target.value === 'bank' ? 'bank' : 'cash')}
                        >
                          <option value="cash">الصندوق الرئيسي (1000)</option>
                          <option value="bank">الحساب البنكي (1010)</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">تاريخ التخارج</label>
                        <input type="date" dir="ltr" className={inputCls} value={dispDate} onChange={(e) => setDispDate(e.target.value)} />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">سبب البيع / الإعدام (إلزامي)</label>
                        <input
                          className={inputCls}
                          value={dispReason}
                          onChange={(e) => setDispReason(e.target.value)}
                          placeholder="مثال: بيع، تلف، تقادم"
                        />
                      </div>
                    </div>
                    {selectedFormDisposalAsset && (
                      <div className="flex items-center justify-between text-xs font-semibold p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] tabular-nums">
                        <span>{effectiveDispPrice - selectedFormDisposalBv >= 0 ? 'ربح رأسمالي متوقع' : 'خسارة تخارج متوقعة'}</span>
                        <strong className={effectiveDispPrice - selectedFormDisposalBv >= 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}>
                          {formatMoney(effectiveDispPrice - selectedFormDisposalBv, curr, ctx.lang)}
                        </strong>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={assetBusy || !selectedFormDisposalAsset}
                      onClick={() => {
                        if (!selectedFormDisposalAsset) return;
                        if (effectiveDispPrice < 0) {
                          ctx.notify('سعر البيع لا يمكن أن يكون سالباً', 'err');
                          return;
                        }
                        if (!dispReason.trim()) {
                          ctx.notify('يرجى إدخال سبب البيع أو الإعدام', 'err');
                          return;
                        }
                        setPendingConfirmDisposal({
                          assetId: selectedFormDisposalAsset.id,
                          name: selectedFormDisposalAsset.name,
                          salePrice: effectiveDispPrice,
                          bv: selectedFormDisposalBv,
                          payMethod: dispPayMethod,
                          date: dispDate || getLocalToday(),
                          reason: dispReason.trim(),
                          memo: `${dispMode === 'scrap' ? 'إعدام أصل' : 'بيع أصل'}: ${selectedFormDisposalAsset.name} — ${dispReason.trim()}`,
                        });
                      }}
                      className={`${btnDanger} w-full`}
                    >
                      {assetBusy ? 'جاري التنفيذ...' : dispMode === 'scrap' ? 'تأكيد إعدام الأصل' : 'تأكيد بيع الأصل وترحيل القيد'}
                    </button>
                  </>
                )}
              </div>
            )}

            <div className={`${cardCls} p-3.5 space-y-2`}>
              <div className="flex items-center justify-between">
                <h3 className="text-[14px] font-extrabold text-[var(--text)]">سجل عمليات البيع والإعدام</h3>
                <span className="text-[12px] font-bold text-[var(--text-muted)] tabular-nums">{disposalHistoryDocs.length}</span>
              </div>
              {disposalHistoryDocs.length === 0 ? (
                <div className="text-[13px] text-[var(--text-muted)] py-2 text-center">لم تُسجل عمليات بيع أو إعدام للأصول بعد.</div>
              ) : (
                <div className="divide-y divide-[var(--border)]">
                  {disposalHistoryDocs.slice(0, 30).map((d) => (
                    <div key={d.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[14px] font-bold text-[var(--text)] truncate">{d.memo || 'تخارج أصل ثابت'}</div>
                        <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
                          {d.code} · {formatDateAr(d.date, ctx.lang)} · {d.status === 'void' ? 'ملغى / مُستعاد' : 'مرحل'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono-num text-[14px] font-extrabold text-[var(--brand)]">{formatMoney(d.total, d.currency || curr, ctx.lang)}</span>
                        {canVoidAssetDoc && d.status === 'posted' && (
                          <button
                            type="button"
                            onClick={() => {
                              setAssetVoidReason('');
                              setPendingVoidAssetDoc({ docId: d.id, code: d.code, kindLabel: 'تخارج أصل' });
                            }}
                            className={`${btnDanger} min-h-[34px] px-2.5 text-[11.5px] no-print`}
                          >
                            عكس
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Category Breakdown on ORV-129 */}
        {sc === 'ORV-129' && categoryStats.length > 0 && (
          <div className={`${cardCls} p-3.5 space-y-2`}>
            <h3 className="text-[14px] font-extrabold text-[var(--text)]">ملخص الأصول حسب التصنيف</h3>
            <div className="divide-y divide-[var(--border)]">
              {categoryStats.map((cat) => (
                <div key={cat.category} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-[var(--text)] truncate">
                      {cat.category} ({cat.activeCount} نشط / {cat.count} إجمالي)
                    </div>
                    <div className="text-[11.5px] text-[var(--text-muted)] tabular-nums">
                      التكلفة {formatMoney(cat.cost, curr, ctx.lang)} · مجمع {formatMoney(cat.accum, curr, ctx.lang)}
                    </div>
                  </div>
                  <div className="font-mono-num font-extrabold text-[13.5px] text-[var(--income)] shrink-0">
                    {formatMoney(cat.bv, curr, ctx.lang)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className={`${cardCls} p-3 space-y-2 no-print`}>
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              className={`${inputCls} ps-9 ${assetSearch ? 'pe-9' : ''}`}
              value={assetSearch}
              onChange={(e) => setAssetSearch(e.target.value)}
              placeholder="بحث باسم الأصل أو التصنيف..."
            />
            {assetSearch && (
              <button
                type="button"
                aria-label="مسح البحث"
                onClick={() => setAssetSearch('')}
                className="absolute top-1/2 -translate-y-1/2 end-2.5 text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'all' as const, label: 'الكل' },
              { id: 'active' as const, label: 'نشطة' },
              { id: 'disposed' as const, label: 'مُتخارج منها' },
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setAssetStatusFilter(st.id)}
                className={`px-2.5 py-1 rounded-[var(--r-chip)] text-[11.5px] font-bold cursor-pointer ${
                  assetStatusFilter === st.id ? 'orvex-pri-grad text-[var(--onpri)]' : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--border)]'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>

        <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
          {assets.map((as) => {
            const bv = Math.max(0, as.cost - as.accum);
            const rawMonthly = Math.round((as.cost / Math.max(1, as.life_years * 12)) * 100) / 100;
            const monthlyDep = Math.min(bv, rawMonthly);
            return (
              <div key={as.id} className={`px-3.5 py-3 space-y-2 ${as.status !== 'active' ? 'opacity-70' : ''}`}>
                <div className="flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-bold text-[15.5px] text-[var(--text)] truncate">{as.name}</span>
                      <Chip
                        label={as.status === 'active' ? `نشط · ${as.life_years} س` : 'مُتخارج'}
                        tone={as.status === 'active' ? 'income' : 'neutral'}
                      />
                    </div>
                    <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 tabular-nums truncate">
                      {as.category} · تكلفة {formatMoney(as.cost, curr, ctx.lang)} · مجمع {formatMoney(as.accum, curr, ctx.lang)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="text-end">
                      <div className="text-[15px] font-extrabold tabular-nums text-[var(--income)]">{formatMoney(bv, curr, ctx.lang)}</div>
                      <div className="text-[12px] font-semibold text-[var(--text-muted)]">الدفترية</div>
                    </div>
                    {ctx.can('ORV-126', 'edit') && (
                      <button
                        type="button"
                        onClick={() => setEditingAsset({ id: as.id, name: as.name, category: as.category, lifeYears: as.life_years })}
                        className="p-2 rounded-lg hover:bg-[var(--surface-2)] text-[var(--text-muted)] no-print"
                        title="تعديل بيانات الأصل"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                {as.status === 'active' && (canDepreciate || canDispose) && (
                  <div className="grid grid-cols-2 gap-2 no-print">
                    {canDepreciate && (
                      <button
                        type="button"
                        disabled={assetBusy || bv <= 0}
                        onClick={async () => {
                          if (assetBusy || monthlyDep <= 0) return;
                          setAssetBusy(true);
                          try {
                            await ctx.postDoc({ kind: 'depreciation', assetId: as.id, amount: monthlyDep, memo: `إهلاك شهري: ${as.name}` });
                          } catch (err) {
                            ctx.notify(err instanceof Error ? err.message : 'تعذر ترحيل قسط الإهلاك', 'err');
                          } finally {
                            setAssetBusy(false);
                          }
                        }}
                        className={`${btnSecondary} min-h-[40px] text-[13px]`}
                      >
                        {bv <= 0 ? 'مُهلك بالكامل' : `إهلاك (${formatNum(monthlyDep)})`}
                      </button>
                    )}
                    {canDispose && (
                      <button
                        type="button"
                        disabled={assetBusy}
                        onClick={() => {
                          setDispAssetId(as.id);
                          setDispMode('sale');
                          setDispPrice(bv);
                          setDispReason('');
                        }}
                        className={`${btnDanger} min-h-[40px] text-[13px]`}
                      >
                        تخارج / بيع
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {assets.length === 0 && (
            <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">
              {allAssets.length === 0 ? 'لا توجد أصول ثابتة مسجلة.' : 'لا توجد أصول مطابقة للبحث.'}
            </div>
          )}
        </div>

        {/* Export BottomSheet for ORV-129 */}
        <BottomSheet
          open={assetExportMenuOpen}
          onClose={() => setAssetExportMenuOpen(false)}
          title="تصدير تقرير الأصول الثابتة"
        >
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                handleExportAssetsPDF();
                setAssetExportMenuOpen(false);
              }}
              className={`${btnPrimary} w-full justify-start`}
            >
              <FileText className="w-4 h-4" />
              <span>تصدير PDF</span>
            </button>
            <button
              type="button"
              onClick={() => {
                exportRowsXLSX(
                  'orvex-fixed-assets-report.xlsx',
                  'الأصول الثابتة',
                  ['الأصل', 'التصنيف', 'التكلفة', 'العمر الإنتاجي', 'مجمع الإهلاك', 'صافي القيمة الدفترية', 'الحالة'],
                  assets.map((a) => [
                    a.name,
                    a.category,
                    a.cost,
                    a.life_years,
                    a.accum,
                    Math.max(0, a.cost - a.accum),
                    a.status === 'active' ? 'نشط' : 'مُتخارج',
                  ]),
                  [ctx.settings.name, 'تقرير الأصول الثابتة'],
                );
                setAssetExportMenuOpen(false);
              }}
              className={`${btnEmerald} w-full justify-start`}
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>تصدير Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                exportRowsCSV(
                  'orvex-fixed-assets-report.csv',
                  ['الأصل', 'التصنيف', 'التكلفة', 'العمر الإنتاجي', 'مجمع الإهلاك', 'صافي القيمة الدفترية', 'الحالة'],
                  assets.map((a) => [
                    a.name,
                    a.category,
                    a.cost,
                    a.life_years,
                    a.accum,
                    Math.max(0, a.cost - a.accum),
                    a.status === 'active' ? 'نشط' : 'مُتخارج',
                  ]),
                );
                setAssetExportMenuOpen(false);
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <Download className="w-4 h-4" />
              <span>تصدير CSV</span>
            </button>
          </div>
        </BottomSheet>

        <BottomSheet
          open={addAssetOpen}
          onClose={() => !assetBusy && setAddAssetOpen(false)}
          title="تسجيل أصل ثابت جديد"
        >
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">اسم الأصل الثابت (إلزامي)</label>
                <input className={inputCls} value={assetName} onChange={(e) => setAssetName(e.target.value)} placeholder="جهاز / مركبة" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">التصنيف</label>
                <input className={inputCls} value={assetCat} onChange={(e) => setAssetCat(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">التكلفة (إلزامي)</label>
                <input type="number" min={0} step="0.01" className={`${inputCls} tabular-nums`} value={assetCost} onChange={(e) => setAssetCost(Number(e.target.value))} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">العمر (سنوات)</label>
                <input type="number" min={1} max={100} className={`${inputCls} tabular-nums`} value={assetLife} onChange={(e) => setAssetLife(Math.max(1, Number(e.target.value) || 1))} />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">حساب الدفع</label>
              <select className={inputCls} value={assetPayMethod} onChange={(e) => setAssetPayMethod(e.target.value === 'bank' ? 'bank' : 'cash')}>
                <option value="cash">الصندوق الرئيسي (1000)</option>
                <option value="bank">الحساب البنكي (1010)</option>
              </select>
            </div>
            <button
              type="button"
              disabled={assetBusy}
              onClick={async () => {
                if (assetBusy) return;
                if (!assetName.trim() || !Number.isFinite(assetCost) || assetCost <= 0) {
                  ctx.notify('اسم الأصل وتكلفته الموجبة مطلوبان', 'err');
                  return;
                }
                setAssetBusy(true);
                try {
                  await apiFetch('/api/assets', {
                    method: 'POST',
                    body: JSON.stringify({
                      name: assetName.trim(),
                      category: assetCat.trim() || 'معدات',
                      cost: assetCost,
                      lifeYears: Math.max(1, Math.round(assetLife || 5)),
                      payMethod: assetPayMethod,
                    }),
                  });
                  setAssetName('');
                  setAssetCost(0);
                  setAddAssetOpen(false);
                  await ctx.refreshAll();
                  ctx.notify('تم شراء وإثبات الأصل الثابت محاسبياً', 'ok');
                } catch (err) {
                  ctx.notify(err instanceof Error ? err.message : 'تعذر الإضافة', 'err');
                } finally {
                  setAssetBusy(false);
                }
              }}
              className={`${btnPrimary} w-full`}
            >
              <Landmark className="w-4 h-4" />
              <span>{assetBusy ? 'جاري التسجيل...' : 'تسجيل أصل ثابت'}</span>
            </button>
          </div>
        </BottomSheet>

        <BottomSheet
          open={Boolean(editingAsset)}
          onClose={() => !assetBusy && setEditingAsset(null)}
          title="تعديل بيانات الأصل الثابت"
        >
          {editingAsset && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">اسم الأصل الثابت</label>
                <input
                  className={inputCls}
                  value={editingAsset.name}
                  onChange={(e) => setEditingAsset({ ...editingAsset, name: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">التصنيف</label>
                  <input
                    className={inputCls}
                    value={editingAsset.category}
                    onChange={(e) => setEditingAsset({ ...editingAsset, category: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">العمر الإنتاجي (سنوات)</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    className={`${inputCls} tabular-nums`}
                    value={editingAsset.lifeYears}
                    onChange={(e) => setEditingAsset({ ...editingAsset, lifeYears: Math.max(1, Number(e.target.value) || 1) })}
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={assetBusy}
                onClick={async () => {
                  if (assetBusy) return;
                  if (!editingAsset.name.trim() || !editingAsset.category.trim()) {
                    ctx.notify('اسم الأصل وتصنيفه مطلوبان', 'err');
                    return;
                  }
                  setAssetBusy(true);
                  try {
                    await apiFetch(`/api/assets/${editingAsset.id}`, {
                      method: 'PUT',
                      body: JSON.stringify({
                        name: editingAsset.name.trim(),
                        category: editingAsset.category.trim(),
                        lifeYears: Math.max(1, Math.round(editingAsset.lifeYears || 1)),
                      }),
                    });
                    setEditingAsset(null);
                    await ctx.refreshAll();
                    ctx.notify('تم تحديث بيانات الأصل', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر تعديل الأصل', 'err');
                  } finally {
                    setAssetBusy(false);
                  }
                }}
                className={`${btnPrimary} w-full`}
              >
                {assetBusy ? 'جاري الحفظ...' : 'حفظ التعديل'}
              </button>
            </div>
          )}
        </BottomSheet>

        {/* Inline Row Disposal BottomSheet (ORV-126 / ORV-128) */}
        <BottomSheet
          open={Boolean(activeDisposalAsset && canDispose && sc !== 'ORV-128')}
          onClose={() => !assetBusy && setDispAssetId('')}
          title={activeDisposalAsset ? `تخارج أصل: ${activeDisposalAsset.name}` : ''}
          subtitle={`القيمة الدفترية: ${formatMoney(activeDisposalBv, curr, ctx.lang)}`}
        >
          {activeDisposalAsset && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDispMode('sale');
                    setDispPrice(activeDisposalBv);
                  }}
                  className={dispMode === 'sale' ? btnPrimary : btnSecondary}
                >
                  بيع بمقابل
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDispMode('scrap');
                    setDispPrice(0);
                  }}
                  className={dispMode === 'scrap' ? btnDanger : btnSecondary}
                >
                  إعدام / تخريد
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">سعر البيع الفعلي ({curr})</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    disabled={dispMode === 'scrap'}
                    className={`${inputCls} tabular-nums`}
                    value={dispMode === 'scrap' ? 0 : dispPrice}
                    onChange={(e) => setDispPrice(Number(e.target.value))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">حساب التحصيل</label>
                  <select
                    className={inputCls}
                    disabled={dispMode === 'scrap' || dispPrice <= 0}
                    value={dispPayMethod}
                    onChange={(e) => setDispPayMethod(e.target.value === 'bank' ? 'bank' : 'cash')}
                  >
                    <option value="cash">الصندوق الرئيسي (1000)</option>
                    <option value="bank">الحساب البنكي (1010)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">سبب البيع أو الإعدام (إلزامي)</label>
                <input
                  className={inputCls}
                  value={dispReason}
                  onChange={(e) => setDispReason(e.target.value)}
                  placeholder="مثال: بيع، تلف، تقادم"
                />
              </div>
              <div className="flex items-center justify-between text-xs font-medium text-[var(--text-muted)] tabular-nums p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)]">
                <span>ربح/خسارة التخارج</span>
                <strong className={(dispMode === 'scrap' ? 0 : dispPrice) - activeDisposalBv >= 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}>
                  {formatMoney((dispMode === 'scrap' ? 0 : dispPrice) - activeDisposalBv, curr, ctx.lang)}
                </strong>
              </div>
              <button
                type="button"
                disabled={assetBusy || (dispMode === 'sale' && dispPrice < 0)}
                onClick={() => {
                  const finalPrice = dispMode === 'scrap' ? 0 : Number(dispPrice || 0);
                  if (assetBusy || finalPrice < 0) return;
                  if (!dispReason.trim()) {
                    ctx.notify('يرجى إدخال سبب التخارج أو البيع', 'err');
                    return;
                  }
                  setPendingConfirmDisposal({
                    assetId: activeDisposalAsset.id,
                    name: activeDisposalAsset.name,
                    salePrice: finalPrice,
                    bv: activeDisposalBv,
                    payMethod: dispPayMethod,
                    date: dispDate || getLocalToday(),
                    reason: dispReason.trim(),
                    memo: `${dispMode === 'scrap' ? 'إعدام أصل' : 'بيع أصل'}: ${activeDisposalAsset.name} — ${dispReason.trim()}`,
                  });
                }}
                className={`${btnDanger} w-full`}
              >
                {assetBusy ? 'جاري التنفيذ...' : 'متابعة وتأكيد التخارج'}
              </button>
            </div>
          )}
        </BottomSheet>

        {/* Confirm Asset Disposal */}
        <ConfirmSheet
          open={Boolean(pendingConfirmDisposal)}
          title="تأكيد التخارج من الأصل"
          message={
            pendingConfirmDisposal
              ? `هل تريد تأكيد ${pendingConfirmDisposal.salePrice === 0 ? 'إعدام' : 'بيع'} الأصل "${pendingConfirmDisposal.name}" بقيمة ${formatMoney(pendingConfirmDisposal.salePrice, curr, ctx.lang)}؟ السبب: ${pendingConfirmDisposal.reason}`
              : ''
          }
          confirmLabel="تأكيد وترحيل القيد"
          tone="danger"
          busy={assetBusy}
          onConfirm={async () => {
            if (!pendingConfirmDisposal || assetBusy) return;
            setAssetBusy(true);
            try {
              const res = await ctx.postDoc({
                kind: 'asset_disposal',
                assetId: pendingConfirmDisposal.assetId,
                salePrice: pendingConfirmDisposal.salePrice,
                payMethod: pendingConfirmDisposal.payMethod,
                date: pendingConfirmDisposal.date,
                reason: pendingConfirmDisposal.reason,
                memo: pendingConfirmDisposal.memo,
              });
              if (res && !res.error) {
                setDispAssetId('');
                setDispPrice(0);
                setDispReason('');
                setPendingConfirmDisposal(null);
              }
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر تنفيذ التخارج', 'err');
            } finally {
              setAssetBusy(false);
            }
          }}
          onCancel={() => !assetBusy && setPendingConfirmDisposal(null)}
        />

        {/* Void Depreciation / Disposal Reversal Sheet */}
        <BottomSheet
          open={Boolean(pendingVoidAssetDoc)}
          onClose={() => !assetBusy && setPendingVoidAssetDoc(null)}
          title={pendingVoidAssetDoc ? `عكس ${pendingVoidAssetDoc.kindLabel} (${pendingVoidAssetDoc.code})` : ''}
          subtitle="سيتم إنشاء قيد عكسي كامل وإعادة تحديث رصيد الأصل دون حذف السجل"
        >
          <div className="space-y-3">
            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[var(--text-muted)]">سبب الإلغاء / العكس (إلزامي)</span>
              <input
                className={inputCls}
                value={assetVoidReason}
                onChange={(e) => setAssetVoidReason(e.target.value)}
                placeholder="مثال: إدخال مبلغ خاطئ / خطأ في اختيار الأصل"
              />
            </label>
            <button
              type="button"
              disabled={assetBusy || !assetVoidReason.trim()}
              onClick={async () => {
                if (!pendingVoidAssetDoc || !assetVoidReason.trim() || assetBusy) return;
                setAssetBusy(true);
                try {
                  await apiFetch(`/api/docs/${pendingVoidAssetDoc.docId}/void`, {
                    method: 'POST',
                    body: JSON.stringify({ reason: assetVoidReason.trim() }),
                  });
                  setPendingVoidAssetDoc(null);
                  setAssetVoidReason('');
                  await ctx.refreshAll();
                  ctx.notify('تم تسجيل القيد العكسي وتحديث رصيد الأصل بنجاح', 'ok');
                } catch (err) {
                  ctx.notify(err instanceof Error ? err.message : 'تعذر عكس المستند', 'err');
                } finally {
                  setAssetBusy(false);
                }
              }}
              className={`${btnDanger} w-full`}
            >
              {assetBusy ? 'جاري العكس...' : 'تأكيد العكس المحاسبي'}
            </button>
          </div>
        </BottomSheet>
      </div>
    );
  }

  return null;
}
