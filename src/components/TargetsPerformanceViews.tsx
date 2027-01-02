import { useEffect, useMemo, useState } from 'react';
import { Award, CalendarOff, ChevronDown, Edit3, FileSpreadsheet, FileText, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import { exportReportTablePDF, exportRowsXLSX } from '../lib/exportPdfExcel';
import { exportRowsCSV, formatDateAr, formatInt, formatMoney, formatNum, getLocalToday } from '../lib/i18n';
import type { CommissionTier, TargetEvaluation, TargetMetric, TargetPeriod, TargetReturnPolicy, TargetScope } from '../shared/types';
import { ConfirmSheet, Modal, PrintButton, ScreenHeader, SectionTabs, btnDanger, btnEmerald, btnPrimary, btnSecondary, cardCls, inputCls, listGroupCls } from './UiPrimitives';
import { ModuleInternalNav } from './ModuleInternalNav';

const METRIC_LABELS: Record<TargetMetric, string> = {
  sales_amount: 'قيمة المبيعات',
  collection_amount: 'قيمة التحصيل النقدي',
  invoice_count: 'عدد الفواتير',
  customer_count: 'عدد العملاء المخدومين',
  item_qty: 'كمية الأصناف المباعة',
};

const PERIOD_LABELS: Record<TargetPeriod, string> = {
  daily: 'يومي',
  weekly: 'أسبوعي',
  monthly: 'شهري',
  yearly: 'سنوي',
};

export function TargetsPerformanceViews({ ctx }: { ctx: AppCtx }) {
  const sc = ctx.screen;
  const curr = ctx.settings.currency || 'SAR';
  const bundle = ctx.targetsBundle;
  const targets = bundle?.targets || ctx.dashboard?.targetSummary?.targets || [];
  const tiers = bundle?.tiers || ctx.dashboard?.targetSummary?.tiers || [];
  const revisions = bundle?.revisions || [];
  const leaves = bundle?.leaves || [];
  const branches = useMemo(() => ctx.ops?.branches || [], [ctx.ops?.branches]);
  const activeEmployees = useMemo(
    () => (ctx.ops?.employees || []).filter((e) => e.active !== 0),
    [ctx.ops?.employees],
  );

  // Create Target form
  const [createOpen, setCreateOpen] = useState(false);
  const [scopeType, setScopeType] = useState<TargetScope>('rep');
  const [repId, setRepId] = useState(activeEmployees[0]?.id || ctx.user.repId || '');
  const [branchId, setBranchId] = useState(ctx.user.branchId || branches[0]?.id || '');
  const [periodType, setPeriodType] = useState<TargetPeriod>('monthly');
  const [metricType, setMetricType] = useState<TargetMetric>('sales_amount');
  const [targetValue, setTargetValue] = useState(30000);
  const [commissionRate, setCommissionRate] = useState(2.5);
  const [returnPolicy, setReturnPolicy] = useState<TargetReturnPolicy>('net_ex_tax');
  const [notes, setNotes] = useState('');
  const [creatingTarget, setCreatingTarget] = useState(false);

  // Revise Target modal
  const [editingTarget, setEditingTarget] = useState<TargetEvaluation | null>(null);
  const [revValue, setRevValue] = useState(0);
  const [revRate, setRevRate] = useState(2.5);
  const [revReason, setRevReason] = useState('');
  const [savingRevision, setSavingRevision] = useState(false);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [archiveBusy, setArchiveBusy] = useState(false);

  // Leave form
  const [leaveEmpId, setLeaveEmpId] = useState(activeEmployees[0]?.id || ctx.user.repId || '');
  const [leaveStart, setLeaveStart] = useState(getLocalToday());
  const [leaveEnd, setLeaveEnd] = useState(getLocalToday());
  const [leaveKind, setLeaveKind] = useState('annual');
  const [savingLeave, setSavingLeave] = useState(false);
  const [targetSearch, setTargetSearch] = useState('');
  const [paceFilter, setPaceFilter] = useState<'all' | 'behind' | 'on_track' | 'ahead'>('all');
  const [expandedTargets, setExpandedTargets] = useState<Record<string, boolean>>({});
  const [showLeaves, setShowLeaves] = useState(false);
  const [showLeaveForm, setShowLeaveForm] = useState(false);
  const [showRevisions, setShowRevisions] = useState(false);

  // Commission Tiers editor & Reports filters
  const [editTiers, setEditTiers] = useState<CommissionTier[]>(tiers);
  const [savingTiers, setSavingTiers] = useState(false);
  const [tierTargetSearch, setTierTargetSearch] = useState('');
  const [tierCommFilter, setTierCommFilter] = useState<'all' | 'earned' | 'zero'>('all');
  const [reportSearch, setReportSearch] = useState('');
  const [reportPeriodFilter, setReportPeriodFilter] = useState<'all' | TargetPeriod>('all');
  const [reportPaceFilter, setReportPaceFilter] = useState<'all' | 'ahead' | 'on_track' | 'behind'>('all');
  const [reportMetricFilter, setReportMetricFilter] = useState<'all' | TargetMetric>('all');
  const [reportSortBy, setReportSortBy] = useState<'completion_desc' | 'commission_desc' | 'achieved_desc'>('completion_desc');

  useEffect(() => {
    if (tiers.length > 0) setEditTiers(tiers);
  }, [tiers]);

  useEffect(() => {
    if (activeEmployees.length > 0) {
      if (!repId || !activeEmployees.some((e) => e.id === repId)) {
        setRepId(activeEmployees[0].id);
      }
      if (!leaveEmpId || !activeEmployees.some((e) => e.id === leaveEmpId)) {
        setLeaveEmpId(activeEmployees[0].id);
      }
    }
    if (branches.length > 0 && (!branchId || !branches.some((b) => b.id === branchId))) {
      setBranchId(ctx.user.branchId && branches.some((b) => b.id === ctx.user.branchId) ? ctx.user.branchId : branches[0].id);
    }
  }, [activeEmployees, branches, repId, leaveEmpId, branchId, ctx.user.branchId]);

  const canCreateTargets = ctx.can('ORV-109', 'add') || ctx.can('ORV-109', 'edit');
  const canManageTargets = ctx.can('ORV-109', 'edit');
  const canArchiveTargets = ctx.can('ORV-109', 'delete') || ctx.can('ORV-109', 'edit');
  const canApproveTiers = ctx.can('ORV-085', 'approve');
  const isMonetary = (m: TargetMetric) => m === 'sales_amount' || m === 'collection_amount';
  const fmtMetric = (val: number, m: TargetMetric) => (isMonetary(m) ? formatMoney(val, curr, ctx.lang) : formatNum(val));

  const targetTabs = [
    { id: 'ORV-109', label: ctx.lang === 'ar' ? 'الأهداف البيعية' : 'Sales Targets', count: targets.length },
    ctx.can('ORV-085', 'view') ? { id: 'ORV-085', label: ctx.lang === 'ar' ? 'شرائح العمولات' : 'Commission Tiers', count: tiers.length } : null,
    ctx.can('ORV-086', 'view') ? { id: 'ORV-086', label: ctx.lang === 'ar' ? 'مقارنة الأداء' : 'Comparison' } : null,
    ctx.can('ORV-103', 'view') ? { id: 'ORV-103', label: ctx.lang === 'ar' ? 'تقرير الأهداف والعمولات' : 'Targets Report' } : null,
  ].filter((x): x is NonNullable<typeof x> => Boolean(x));

  async function handleCreateTarget() {
    if (creatingTarget) return;
    if (scopeType === 'rep' && !repId) {
      ctx.notify('يرجى اختيار المندوب أو الموظف أولاً.', 'warn');
      return;
    }
    if (scopeType === 'branch' && !branchId) {
      ctx.notify('يرجى اختيار الفرع المستهدف أولاً.', 'warn');
      return;
    }
    if (!Number.isFinite(targetValue) || targetValue <= 0) {
      ctx.notify('قيمة الهدف المستهدف يجب أن تكون أكبر من صفر.', 'warn');
      return;
    }
    if (!Number.isFinite(commissionRate) || commissionRate < 0 || commissionRate > 100) {
      ctx.notify('نسبة العمولة يجب أن تكون بين 0 و 100%.', 'warn');
      return;
    }
    setCreatingTarget(true);
    try {
      await apiFetch('/api/targets', {
        method: 'POST',
        body: JSON.stringify({
          scopeType,
          repId: scopeType === 'rep' ? repId : null,
          branchId: scopeType === 'branch' ? branchId : undefined,
          periodType,
          metricType,
          targetValue: Number(targetValue),
          commissionRate: Number(commissionRate),
          returnPolicy,
          notes: notes.trim(),
        }),
      });
      setCreateOpen(false);
      setNotes('');
      await ctx.refreshAll();
      ctx.notify('تم اعتماد الهدف الجديد بنجاح', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر إنشاء الهدف', 'err');
    } finally {
      setCreatingTarget(false);
    }
  }

  async function handleSaveRevision() {
    if (!editingTarget || savingRevision) return;
    if (!Number.isFinite(revValue) || revValue <= 0) {
      ctx.notify('قيمة الهدف الجديدة يجب أن تكون أكبر من صفر.', 'warn');
      return;
    }
    if (!Number.isFinite(revRate) || revRate < 0 || revRate > 100) {
      ctx.notify('نسبة العمولة يجب أن تكون بين 0 و 100%.', 'warn');
      return;
    }
    if (!revReason.trim()) {
      ctx.notify('سبب التعديل إلزامي لتوثيقه في سجل المراجعة.', 'warn');
      return;
    }
    setSavingRevision(true);
    try {
      await apiFetch(`/api/targets/${editingTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          targetValue: Number(revValue),
          commissionRate: Number(revRate),
          reason: revReason.trim(),
        }),
      });
      setEditingTarget(null);
      setRevReason('');
      await ctx.refreshAll();
      ctx.notify('تم تحديث الهدف وتوثيق السبب في سجل المراجعة', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تعديل الهدف', 'err');
    } finally {
      setSavingRevision(false);
    }
  }

  async function handleSaveLeave() {
    if (savingLeave) return;
    if (!leaveEmpId) {
      ctx.notify('يرجى اختيار الموظف أولاً.', 'warn');
      return;
    }
    if (!leaveStart || !leaveEnd || leaveEnd < leaveStart) {
      ctx.notify('تاريخ نهاية الإجازة يجب أن يكون مساوياً لتاريخ البداية أو بعده.', 'warn');
      return;
    }
    setSavingLeave(true);
    try {
      await apiFetch('/api/hr/leaves', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: leaveEmpId,
          startDate: leaveStart,
          endDate: leaveEnd,
          kind: leaveKind,
        }),
      });
      setShowLeaveForm(false);
      await ctx.refreshAll();
      ctx.notify('تم تسجيل الإجازة وخصمها تلقائياً من أيام العمل المتبقية للأهداف', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تسجيل الإجازة', 'err');
    } finally {
      setSavingLeave(false);
    }
  }

  async function handleSaveTiers() {
    if (savingTiers) return;
    if (editTiers.length === 0) {
      ctx.notify('أضف شريحة عمولة واحدة على الأقل قبل الحفظ.', 'warn');
      return;
    }
    for (let i = 0; i < editTiers.length; i += 1) {
      const t = editTiers[i];
      if (!String(t.name || '').trim()) {
        ctx.notify(`أدخل اسماً للشريحة رقم ${i + 1}.`, 'warn');
        return;
      }
      if (!Number.isFinite(t.minPct) || t.minPct < 0 || !Number.isFinite(t.maxPct) || t.maxPct < t.minPct) {
        ctx.notify(`نطاق النسبة غير صحيح في الشريحة "${t.name}".`, 'warn');
        return;
      }
      if (!Number.isFinite(t.ratePct) || t.ratePct < 0 || !Number.isFinite(t.bonusFixed) || t.bonusFixed < 0 || !Number.isFinite(t.bonusRatePct) || t.bonusRatePct < 0) {
        ctx.notify(`النسب والمكافآت يجب أن تكون أرقاماً غير سالبة في الشريحة "${t.name}".`, 'warn');
        return;
      }
    }
    setSavingTiers(true);
    try {
      await apiFetch('/api/targets/tiers', {
        method: 'PUT',
        body: JSON.stringify({
          tiers: editTiers.map((t) => ({
            ...t,
            name: t.name.trim(),
            minPct: Number(t.minPct),
            maxPct: Number(t.maxPct),
            ratePct: Number(t.ratePct),
            bonusFixed: Number(t.bonusFixed || 0),
            bonusRatePct: Number(t.bonusRatePct || 0),
          })),
        }),
      });
      await ctx.refreshAll();
      ctx.notify('تم حفظ شرائح العمولات ومكافآت التجاوز بنجاح', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ الشرائح', 'err');
    } finally {
      setSavingTiers(false);
    }
  }

  // ==================== ORV-085 FLEXIBLE COMMISSION TIERS ====================
  if (sc === 'ORV-085') {
    const qTier = tierTargetSearch.trim().toLowerCase();
    const filteredTierTargets = targets.filter((t) => {
      if (tierCommFilter === 'earned' && t.totalCommission <= 0) return false;
      if (tierCommFilter === 'zero' && t.totalCommission > 0) return false;
      if (!qTier) return true;
      return `${t.repName} ${METRIC_LABELS[t.metricType]} ${t.matchedTierName}`.toLowerCase().includes(qTier);
    });
    const totalEarned = filteredTierTargets.reduce((s, t) => s + t.totalCommission, 0);
    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-085"
          lang={ctx.lang}
          subtitle="احتساب العمولات حسب شرائح الإنجاز المرنة ومكافأة تجاوز الهدف (صافي بعد المرتجع)"
          actions={
            <div className="flex items-center gap-1.5 no-print">
              {ctx.can('ORV-085', 'export') && (
                <button
                  type="button"
                  onClick={() =>
                    exportRowsCSV(
                      'orvex-commissions-breakdown.csv',
                      ['المندوب', 'المؤشر', 'الشريحة', 'الإنجاز %', 'النسبة %', 'العمولة الأساسية', 'مكافأة التجاوز', 'الإجمالي'],
                      filteredTierTargets.map((t) => [
                        t.repName,
                        METRIC_LABELS[t.metricType],
                        t.matchedTierName,
                        `${t.completionPct}%`,
                        t.commissionRate,
                        t.baseCommission,
                        t.overAchieveBonus,
                        t.totalCommission,
                      ]),
                    )
                  }
                  className={btnSecondary}
                >
                  <FileSpreadsheet className="w-4 h-4 text-[var(--pri)]" />
                  <span>CSV</span>
                </button>
              )}
              <PrintButton />
            </div>
          }
        />
        <SectionTabs tabs={targetTabs} activeId="ORV-085" onSelect={(id) => ctx.go(id)} />

        {!bundle && (
          <div className={`${cardCls} p-3 flex items-center justify-between gap-2 no-print`}>
            <span className="text-[12.5px] font-semibold text-[var(--text-muted)]">جاري تحميل بيانات العمولات أو تعذر تحديثها...</span>
            <button type="button" onClick={() => void ctx.refreshAll()} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>تحديث</span>
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <div className={`${cardCls} p-3.5 col-span-2 flex items-center justify-between gap-2`}>
            <div className="text-[13.5px] font-semibold text-[var(--text-muted)]">إجمالي العمولات المستحقة حالياً</div>
            <div className="text-[17px] font-extrabold font-mono-num text-[var(--income)]">{formatMoney(totalEarned, curr, ctx.lang)}</div>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">أهداف خاضعة للعمولة</div>
            <div className="text-[17px] font-extrabold font-mono-num text-[var(--brand)] mt-0.5">{formatInt(targets.filter((t) => isMonetary(t.metricType)).length)}</div>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">الشرائح النشطة</div>
            <div className="text-[17px] font-extrabold font-mono-num text-[var(--text)] mt-0.5">{formatInt(tiers.length)}</div>
          </div>
        </div>

        <div className={`${listGroupCls}`}>
          <div className="px-3.5 py-2.5 bg-[var(--surface-2)]/50 space-y-2">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-[var(--brand)] shrink-0" />
              <h2 className="font-extrabold text-[15px] text-[var(--text)]">تفصيل العمولات المستحقة حسب الأهداف</h2>
            </div>
            {targets.length > 0 && (
              <div className="space-y-2 no-print">
                <div className="relative">
                  <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                  <input
                    className={`${inputCls} min-h-[38px] py-1 ps-9 ${tierTargetSearch ? 'pe-9' : ''} text-[13px]`}
                    value={tierTargetSearch}
                    onChange={(e) => setTierTargetSearch(e.target.value)}
                    placeholder="بحث باسم المندوب أو الشريحة..."
                  />
                  {tierTargetSearch && (
                    <button
                      type="button"
                      aria-label="مسح البحث"
                      onClick={() => setTierTargetSearch('')}
                      className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <div className="flex gap-1.5 flex-wrap">
                  {[
                    { id: 'all' as const, label: `الكل (${targets.length})` },
                    { id: 'earned' as const, label: `مستحقة (${targets.filter((t) => t.totalCommission > 0).length})` },
                    { id: 'zero' as const, label: `بلا عمولة (${targets.filter((t) => t.totalCommission <= 0).length})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTierCommFilter(f.id)}
                      className={`px-2.5 py-1 rounded-full text-[11.5px] font-bold cursor-pointer border ${
                        tierCommFilter === f.id
                          ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                          : 'bg-[var(--card)] border-[var(--border)] text-[var(--text-muted)]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="divide-y divide-[var(--border)]">
            {filteredTierTargets.map((t) => (
              <div key={t.id} className="px-3.5 py-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-[14.5px] text-[var(--text)] truncate">{t.repName}</div>
                  <span className="font-mono-num text-[15px] font-extrabold text-[var(--income)] shrink-0">{formatMoney(t.totalCommission, curr, ctx.lang)}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[12.5px] font-medium text-[var(--text-muted)]">
                  <span className="truncate">
                    {METRIC_LABELS[t.metricType]} · {t.matchedTierName} ({t.commissionRate}%)
                  </span>
                  <strong className="font-mono-num font-bold text-[var(--text)] shrink-0">إنجاز {t.completionPct}%</strong>
                </div>
                <div className="flex items-center justify-between text-[12.5px] font-medium font-mono-num text-[var(--text-muted)]">
                  <span>أساسية: {formatMoney(t.baseCommission, curr, ctx.lang)}</span>
                  <span className="font-semibold text-[var(--income)]">مكافأة تجاوز: {formatMoney(t.overAchieveBonus, curr, ctx.lang)}</span>
                </div>
              </div>
            ))}
            {filteredTierTargets.length === 0 && (
              <div className="py-5 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                {targets.length === 0 ? 'لا توجد أهداف مسجلة لاحتساب العمولات.' : 'لا توجد عمولات مطابقة للبحث أو التصفية.'}
              </div>
            )}
          </div>
        </div>

        <div className={`${cardCls} p-4 space-y-3`}>
          <div className="space-y-2">
            <div>
              <h3 className="font-extrabold text-[15px] text-[var(--text)]">مصفوفة شرائح العمولات ومكافآت التجاوز</h3>
              <p className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 leading-snug">
                تتغير نسبة العمولة تلقائياً عند انتقال المندوب لشريحة أعلى، مع مكافأة ثابتة وإضافية عند تجاوز 100%.
              </p>
            </div>
            {canApproveTiers && (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={savingTiers}
                  onClick={() =>
                    setEditTiers((p) => [...p, { id: '', name: 'شريحة جديدة', minPct: 100, maxPct: 150, ratePct: 3, bonusFixed: 0, bonusRatePct: 0.5, active: true }])
                  }
                  className={`${btnSecondary} disabled:opacity-50`}
                >
                  + شريحة
                </button>
                <button type="button" disabled={savingTiers} onClick={handleSaveTiers} className={`${btnPrimary} flex-1 disabled:opacity-50`}>
                  {savingTiers ? 'جاري الحفظ...' : 'حفظ واعتماد الشرائح'}
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2.5">
            {editTiers.map((tier, idx) => (
              <div key={`${tier.id}-${idx}`} className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] space-y-2 text-[13px]">
                <div className="flex items-center gap-2">
                  <input
                    disabled={!canApproveTiers}
                    className={`${inputCls} min-h-[48px] py-1 text-[13.5px] font-semibold flex-1`}
                    value={tier.name}
                    onChange={(e) => setEditTiers((p) => p.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
                    placeholder="اسم الشريحة"
                  />
                  {canApproveTiers && (
                    <button
                      type="button"
                      onClick={() => setEditTiers((p) => p.filter((_, i) => i !== idx))}
                      className="min-w-[48px] min-h-[48px] inline-flex items-center justify-center rounded-[var(--r-sm)] bg-[var(--expense-soft)] text-[var(--expense)] cursor-pointer shrink-0"
                      title="حذف الشريحة"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-0.5">من %</label>
                    <input
                      disabled={!canApproveTiers}
                      type="number"
                      className={`${inputCls} min-h-[48px] py-1 text-end font-mono-num text-[13.5px] font-bold`}
                      value={tier.minPct}
                      onChange={(e) => setEditTiers((p) => p.map((x, i) => (i === idx ? { ...x, minPct: Number(e.target.value) } : x)))}
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-0.5">إلى %</label>
                    <input
                      disabled={!canApproveTiers}
                      type="number"
                      className={`${inputCls} min-h-[48px] py-1 text-end font-mono-num text-[13.5px] font-bold`}
                      value={tier.maxPct}
                      onChange={(e) => setEditTiers((p) => p.map((x, i) => (i === idx ? { ...x, maxPct: Number(e.target.value) } : x)))}
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-0.5">العمولة %</label>
                    <input
                      disabled={!canApproveTiers}
                      type="number"
                      step="0.1"
                      className={`${inputCls} min-h-[48px] py-1 text-end font-mono-num text-[13.5px] font-bold`}
                      value={tier.ratePct}
                      onChange={(e) => setEditTiers((p) => p.map((x, i) => (i === idx ? { ...x, ratePct: Number(e.target.value) } : x)))}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-0.5">مكافأة ثابتة</label>
                    <input
                      disabled={!canApproveTiers}
                      type="number"
                      className={`${inputCls} min-h-[48px] py-1 text-end font-mono-num text-[13.5px] font-bold`}
                      value={tier.bonusFixed}
                      onChange={(e) => setEditTiers((p) => p.map((x, i) => (i === idx ? { ...x, bonusFixed: Number(e.target.value) } : x)))}
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-0.5">مكافأة الفائض %</label>
                    <input
                      disabled={!canApproveTiers}
                      type="number"
                      step="0.1"
                      className={`${inputCls} min-h-[48px] py-1 text-end font-mono-num text-[13.5px] font-bold`}
                      value={tier.bonusRatePct}
                      onChange={(e) => setEditTiers((p) => p.map((x, i) => (i === idx ? { ...x, bonusRatePct: Number(e.target.value) } : x)))}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ==================== ORV-086 / ORV-103 PERFORMANCE COMPARISON & TARGETS REPORT ====================
  if (sc === 'ORV-086' || sc === 'ORV-103') {
    const qRep = reportSearch.trim().toLowerCase();
    const filtered = targets.filter((t) => {
      if (reportPeriodFilter !== 'all' && t.periodType !== reportPeriodFilter) return false;
      if (reportPaceFilter !== 'all' && t.paceStatus !== reportPaceFilter) return false;
      if (reportMetricFilter !== 'all' && t.metricType !== reportMetricFilter) return false;
      if (!qRep) return true;
      return `${t.repName} ${METRIC_LABELS[t.metricType]} ${PERIOD_LABELS[t.periodType]} ${t.matchedTierName}`.toLowerCase().includes(qRep);
    });
    const sorted = [...filtered].sort((a, b) => {
      if (reportSortBy === 'commission_desc') return b.totalCommission - a.totalCommission || b.completionPct - a.completionPct;
      if (reportSortBy === 'achieved_desc') return b.achievedValue - a.achievedValue || b.completionPct - a.completionPct;
      return b.completionPct - a.completionPct;
    });
    const avgPct = sorted.length > 0 ? Math.round((sorted.reduce((s, t) => s + t.completionPct, 0) / sorted.length) * 10) / 10 : 0;
    const totalReportCommission = sorted.reduce((s, t) => s + t.totalCommission, 0);
    const aheadTotal = sorted.filter((t) => t.paceStatus === 'ahead').length;
    const paceLabel = (p: TargetEvaluation['paceStatus']) => (p === 'ahead' ? 'متقدم' : p === 'on_track' ? 'بالمسار' : 'متأخر');
    const paceBadgeCls = (p: TargetEvaluation['paceStatus']) =>
      p === 'ahead'
        ? 'bg-[var(--income-soft)] text-[var(--income)]'
        : p === 'behind'
          ? 'bg-[var(--expense-soft)] text-[var(--expense)]'
          : 'bg-[var(--primary-soft)] text-[var(--brand)]';

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          subtitle="مقارنة الأداء الفعلي للمندوبين والفرق مع التوقعات لنهاية الفترة وحساب العمولات"
          actions={
            <div className="flex flex-wrap gap-1.5 no-print">
              {ctx.can(sc, 'export') && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      exportReportTablePDF({
                        filename: 'orvex-targets-performance.pdf',
                        title: sc === 'ORV-103' ? 'تقرير الأهداف والعمولات' : 'مقارنة أداء المندوبين',
                        companyName: ctx.settings.commercialName || ctx.settings.name,
                        taxNo: ctx.settings.taxNo,
                        headers: ['#', 'المندوب', 'النوع', 'الهدف', 'المحقق', 'الإنجاز %', 'العمولة'],
                        rows: sorted.map((t, idx) => [
                          String(idx + 1),
                          t.repName,
                          `${METRIC_LABELS[t.metricType]} (${PERIOD_LABELS[t.periodType]})`,
                          fmtMetric(t.targetValue, t.metricType),
                          fmtMetric(t.achievedValue, t.metricType),
                          `${t.completionPct}%`,
                          formatMoney(t.totalCommission, curr, ctx.lang),
                        ]),
                        summaryPairs: [
                          { label: 'عدد الأهداف', value: String(sorted.length) },
                          { label: 'متوسط الإنجاز', value: `${avgPct}%` },
                          { label: 'إجمالي العمولات', value: formatMoney(totalReportCommission, curr, ctx.lang) },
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
                      exportRowsXLSX(
                        'orvex-targets-performance.xlsx',
                        'تقرير الأهداف والعمولات',
                        ['المندوب', 'النوع', 'الفترة', 'الهدف', 'المحقق', 'المتبقي', 'الإنجاز %', 'المطلوب يومياً', 'التوقع', 'الحالة', 'العمولة'],
                        sorted.map((t) => [
                          t.repName,
                          METRIC_LABELS[t.metricType],
                          PERIOD_LABELS[t.periodType],
                          t.targetValue,
                          t.achievedValue,
                          t.remainingValue,
                          t.completionPct,
                          t.requiredDaily,
                          t.forecastValue,
                          paceLabel(t.paceStatus),
                          t.totalCommission,
                        ]),
                        [ctx.settings.name, 'تقرير الأهداف والعمولات'],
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
                      exportRowsCSV(
                        'orvex-targets-performance.csv',
                        ['المندوب', 'النوع', 'الفترة', 'الهدف', 'المحقق', 'المتبقي', 'الإنجاز %', 'المطلوب يومياً', 'المتوسط اليومي', 'التوقع', 'الحالة', 'العمولة'],
                        sorted.map((t) => [
                          t.repName,
                          METRIC_LABELS[t.metricType],
                          PERIOD_LABELS[t.periodType],
                          t.targetValue,
                          t.achievedValue,
                          t.remainingValue,
                          `${t.completionPct}%`,
                          t.requiredDaily,
                          t.actualDailyAvg,
                          t.forecastValue,
                          paceLabel(t.paceStatus),
                          t.totalCommission,
                        ]),
                      )
                    }
                    className={btnSecondary}
                  >
                    <FileSpreadsheet className="w-4 h-4 text-[var(--pri)]" />
                    <span>CSV</span>
                  </button>
                </>
              )}
              <PrintButton />
            </div>
          }
        />
        <SectionTabs tabs={targetTabs} activeId={sc} onSelect={(id) => ctx.go(id)} />

        {!bundle && (
          <div className={`${cardCls} p-3 flex items-center justify-between gap-2 no-print`}>
            <span className="text-[12.5px] font-semibold text-[var(--text-muted)]">جاري تحميل بيانات الأهداف أو تعذر تحديثها...</span>
            <button type="button" onClick={() => void ctx.refreshAll()} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>تحديث</span>
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className={`${cardCls} p-3`}>
            <div className="text-[12px] font-semibold text-[var(--text-muted)]">عدد الأهداف</div>
            <div className="text-[16.5px] font-extrabold font-mono-num text-[var(--text)] mt-0.5">{formatInt(sorted.length)}</div>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="text-[12px] font-semibold text-[var(--text-muted)]">متوسط الإنجاز</div>
            <div className="text-[16.5px] font-extrabold font-mono-num text-[var(--brand)] mt-0.5">{avgPct}%</div>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="text-[12px] font-semibold text-[var(--text-muted)]">متقدمون على المسار</div>
            <div className="text-[16.5px] font-extrabold font-mono-num text-[var(--income)] mt-0.5">{formatInt(aheadTotal)}</div>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="text-[12px] font-semibold text-[var(--text-muted)]">إجمالي العمولات</div>
            <div className="text-[16.5px] font-extrabold font-mono-num text-[var(--income)] mt-0.5">{formatMoney(totalReportCommission, curr, ctx.lang)}</div>
          </div>
        </div>

        <div className={`${cardCls} p-3 space-y-2 no-print`}>
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              className={`${inputCls} ps-9 ${reportSearch ? 'pe-9' : ''}`}
              value={reportSearch}
              onChange={(e) => setReportSearch(e.target.value)}
              placeholder="بحث باسم المندوب أو المؤشر أو الشريحة..."
            />
            {reportSearch && (
              <button
                type="button"
                aria-label="مسح البحث"
                onClick={() => setReportSearch('')}
                className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <select className={inputCls} value={reportPeriodFilter} onChange={(e) => setReportPeriodFilter(e.target.value as 'all' | TargetPeriod)} aria-label="تصفية بالفترة">
              <option value="all">كل الفترات</option>
              <option value="daily">يومي</option>
              <option value="weekly">أسبوعي</option>
              <option value="monthly">شهري</option>
              <option value="yearly">سنوي</option>
            </select>
            <select className={inputCls} value={reportPaceFilter} onChange={(e) => setReportPaceFilter(e.target.value as 'all' | 'ahead' | 'on_track' | 'behind')} aria-label="تصفية بحالة المسار">
              <option value="all">كل حالات الأداء</option>
              <option value="ahead">متقدم</option>
              <option value="on_track">بالمسار</option>
              <option value="behind">متأخر</option>
            </select>
            <select className={inputCls} value={reportMetricFilter} onChange={(e) => setReportMetricFilter(e.target.value as 'all' | TargetMetric)} aria-label="تصفية بنوع المؤشر">
              <option value="all">كل المؤشرات</option>
              <option value="sales_amount">قيمة المبيعات</option>
              <option value="collection_amount">قيمة التحصيل النقدي</option>
              <option value="invoice_count">عدد الفواتير</option>
              <option value="customer_count">عدد العملاء المخدومين</option>
              <option value="item_qty">كمية الأصناف المباعة</option>
            </select>
            <select
              className={inputCls}
              value={reportSortBy}
              onChange={(e) => setReportSortBy(e.target.value as 'completion_desc' | 'commission_desc' | 'achieved_desc')}
              aria-label="ترتيب التقرير"
            >
              <option value="completion_desc">الترتيب: الأعلى إنجازاً %</option>
              <option value="commission_desc">الترتيب: الأعلى عمولة</option>
              <option value="achieved_desc">الترتيب: الأعلى تحقيقاً</option>
            </select>
          </div>
        </div>

        <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
          {sorted.map((t, i) => (
            <div key={t.id} className="px-3.5 py-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-bold text-[15.5px] text-[var(--text)] truncate">
                      <span className="font-mono-num text-[13px] text-[var(--text-muted)] me-1.5">#{i + 1}</span>
                      {t.repName}
                    </span>
                    <span className={`px-2 py-0.5 rounded-[var(--r-xs)] text-[11px] font-bold shrink-0 ${paceBadgeCls(t.paceStatus)}`}>
                      {paceLabel(t.paceStatus)}
                    </span>
                  </div>
                  <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 truncate">
                    {METRIC_LABELS[t.metricType]} ({PERIOD_LABELS[t.periodType]}) · {t.matchedTierName} · المحقق {fmtMetric(t.achievedValue, t.metricType)} / {fmtMetric(t.targetValue, t.metricType)}
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <div className="font-mono-num text-[15.5px] font-extrabold text-[var(--brand)]">{t.completionPct}%</div>
                  <div className="text-[12.5px] font-bold text-[var(--income)] font-mono-num">{formatMoney(t.totalCommission, curr, ctx.lang)}</div>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 text-[12.5px] font-medium font-mono-num text-[var(--text-muted)]">
                <span>المطلوب يومياً: <strong className="text-[var(--text)]">{fmtMetric(t.requiredDaily, t.metricType)}</strong></span>
                <span>المتوقع: <strong className="text-[var(--brand)]">{fmtMetric(t.forecastValue, t.metricType)}</strong></span>
                <span>المتبقي: <strong className="text-[var(--warning)]">{fmtMetric(t.remainingValue, t.metricType)}</strong></span>
              </div>
            </div>
          ))}
          {sorted.length === 0 && (
            <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">
              {targets.length === 0 ? 'لا توجد أهداف مسجلة للمقارنة.' : 'لا توجد أهداف مطابقة للبحث أو التصفية.'}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==================== ORV-109 FULL SALES & COLLECTION TARGETS DASHBOARD ====================
  return (
    <div className="space-y-3" data-screen-code="ORV-109">
      <ScreenHeader
        code="ORV-109"
        lang={ctx.lang}
        subtitle="تحديد الهدف ونسبة العمولة ومتابعة الإنجاز"
        actions={
          canCreateTargets && (
            <button type="button" onClick={() => setCreateOpen(true)} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              <span>تعيين هدف</span>
            </button>
          )
        }
      />
      <ModuleInternalNav
        ctx={ctx}
        moduleId="targets"
        activeScreen="ORV-109"
        mode="inline"
        metaByCode={{
          'ORV-109': `${targets.length} هدف`,
        }}
      />

      {!bundle && (
        <div className={`${cardCls} p-3 flex items-center justify-between gap-2 no-print`}>
          <span className="text-[12.5px] font-semibold text-[var(--text-muted)]">جاري تحميل بيانات الأهداف أو تعذر تحديثها...</span>
          <button type="button" onClick={() => void ctx.refreshAll()} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
            <RefreshCw className="w-3.5 h-3.5" />
            <span>تحديث</span>
          </button>
        </div>
      )}

      {(() => {
        const behindCount = targets.filter((t) => t.paceStatus === 'behind').length;
        const aheadCount = targets.filter((t) => t.paceStatus === 'ahead').length;
        const onTrackCount = targets.filter((t) => t.paceStatus === 'on_track').length;
        const paceRank = { behind: 0, on_track: 1, ahead: 2 };
        const qTgt = targetSearch.trim().toLowerCase();
        const visibleTargets = targets
          .filter((t) => {
            if (paceFilter !== 'all' && t.paceStatus !== paceFilter) return false;
            if (!qTgt) return true;
            return `${t.repName} ${METRIC_LABELS[t.metricType]} ${PERIOD_LABELS[t.periodType]} ${t.matchedTierName} ${t.notes || ''}`.toLowerCase().includes(qTgt);
          })
          .slice()
          .sort((a, b) => paceRank[a.paceStatus] - paceRank[b.paceStatus] || a.completionPct - b.completionPct);

        const achievedLabel = (m: TargetMetric) => {
          if (m === 'sales_amount') return 'المبيعات المحققة';
          if (m === 'collection_amount') return 'التحصيل المحقق';
          return `${METRIC_LABELS[m]} المحقق`;
        };

        return (
          <>
            {targets.length > 1 && (
              <div className="space-y-2 no-print">
                <div className="relative">
                  <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                  <input
                    className={`${inputCls} ps-9 ${targetSearch ? 'pe-9' : ''}`}
                    value={targetSearch}
                    onChange={(e) => setTargetSearch(e.target.value)}
                    placeholder="بحث باسم المندوب أو الفرع أو المؤشر..."
                  />
                  {targetSearch && (
                    <button
                      type="button"
                      aria-label="مسح البحث"
                      onClick={() => setTargetSearch('')}
                      className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { id: 'all' as const, label: `الكل (${targets.length})` },
                    { id: 'behind' as const, label: `متأخر (${behindCount})` },
                    { id: 'on_track' as const, label: `بالمسار (${onTrackCount})` },
                    { id: 'ahead' as const, label: `متقدم (${aheadCount})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setPaceFilter(f.id)}
                      className={`min-h-[38px] px-1.5 rounded-xl text-[11.5px] font-bold whitespace-nowrap truncate cursor-pointer transition-colors ${
                        paceFilter === f.id
                          ? 'orvex-pri-grad font-extrabold shadow-[var(--shadow-sm)]'
                          : 'bg-[var(--card)] text-[var(--mu)] border border-[var(--bd)]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {visibleTargets.length > 0 ? (
              <div className="space-y-3">
                {visibleTargets.map((t) => {
                  const barPct = Math.min(100, Math.round(t.completionPct));
                  const isExpanded = Boolean(expandedTargets[t.id]);
                  const hasSurplus = t.surplusValue > 0;
                  const pctColorCls =
                    t.paceStatus === 'ahead'
                      ? 'text-[var(--ok)]'
                      : t.paceStatus === 'behind'
                        ? 'text-[var(--er)]'
                        : 'text-[var(--gold)]';
                  const barColorCls =
                    t.paceStatus === 'ahead'
                      ? 'bg-[var(--ok)]'
                      : t.paceStatus === 'behind'
                        ? 'bg-[var(--er)]'
                        : 'bg-[var(--pri)]';
                  const cardTitle =
                    targets.length === 1 && (t.scopeType === 'branch' || t.scopeType === 'team')
                      ? t.metricType === 'sales_amount'
                        ? 'هدف المبيعات والعمولة'
                        : `هدف ${METRIC_LABELS[t.metricType]} والعمولة`
                      : t.repName;

                  return (
                    <section key={t.id} className={`${cardCls} p-4 space-y-3.5 min-w-0`}>
                      {/* Card Header */}
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="min-w-0">
                          <h2 className="text-[16.5px] font-extrabold text-[var(--tx)] leading-snug truncate">
                            {cardTitle}
                          </h2>
                          {!(targets.length === 1 && (t.scopeType === 'branch' || t.scopeType === 'team')) && (
                            <div className="text-[12.5px] font-semibold text-[var(--mu)] mt-0.5 truncate">
                              {METRIC_LABELS[t.metricType]} · {PERIOD_LABELS[t.periodType]}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setExpandedTargets((p) => ({ ...p, [t.id]: !p[t.id] }))}
                          className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-[10px] bg-[var(--surface-2)]/70 border border-[var(--bd)] text-[12px] font-bold text-[var(--mu)] hover:text-[var(--tx)] cursor-pointer shrink-0"
                        >
                          <span>{isExpanded ? 'أقل' : 'تفاصيل'}</span>
                          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                        </button>
                      </div>

                      {/* Clean 2x3 Metric Grid */}
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="rounded-[var(--r-tile)] bg-[var(--surface-2)]/55 border border-[var(--bd)] px-3.5 py-3 min-w-0">
                          <div className="text-[12px] font-semibold text-[var(--mu)] truncate">
                            الهدف {PERIOD_LABELS[t.periodType]}
                          </div>
                          <div className="font-mono-num text-[16.5px] font-extrabold text-[var(--tx)] mt-1 tabular-nums truncate">
                            {fmtMetric(t.targetValue, t.metricType)}
                          </div>
                        </div>

                        <div className="rounded-[var(--r-tile)] bg-[var(--surface-2)]/55 border border-[var(--bd)] px-3.5 py-3 min-w-0">
                          <div className="text-[12px] font-semibold text-[var(--mu)] truncate">
                            {achievedLabel(t.metricType)}
                          </div>
                          <div className="font-mono-num text-[16.5px] font-extrabold text-[var(--ok)] mt-1 tabular-nums truncate">
                            {fmtMetric(t.achievedValue, t.metricType)}
                          </div>
                        </div>

                        <div className="rounded-[var(--r-tile)] bg-[var(--surface-2)]/55 border border-[var(--bd)] px-3.5 py-3 min-w-0">
                          <div className="text-[12px] font-semibold text-[var(--mu)] truncate">نسبة الإنجاز</div>
                          <div className={`font-mono-num text-[16.5px] font-extrabold mt-1 tabular-nums ${pctColorCls}`}>
                            {t.completionPct}%
                          </div>
                        </div>

                        <div className="rounded-[var(--r-tile)] bg-[var(--surface-2)]/55 border border-[var(--bd)] px-3.5 py-3 min-w-0">
                          <div className="text-[12px] font-semibold text-[var(--mu)] truncate">
                            {hasSurplus ? 'فائض الهدف' : 'المتبقي للهدف'}
                          </div>
                          <div className={`font-mono-num text-[16.5px] font-extrabold mt-1 tabular-nums truncate ${hasSurplus ? 'text-[var(--ok)]' : 'text-[var(--tx)]'}`}>
                            {t.remainingValue <= 0 && !hasSurplus
                              ? 'مكتمل'
                              : fmtMetric(hasSurplus ? t.surplusValue : t.remainingValue, t.metricType)}
                          </div>
                        </div>

                        <div className="rounded-[var(--r-tile)] bg-[var(--surface-2)]/55 border border-[var(--bd)] px-3.5 py-3 min-w-0">
                          <div className="text-[12px] font-semibold text-[var(--mu)] truncate">
                            {t.remainingValue <= 0
                              ? 'حالة الهدف'
                              : t.remainingWorkingDays > 0
                                ? `المطلوب يومياً (${t.remainingWorkingDays} ${t.remainingWorkingDays === 1 ? 'يوم' : 'أيام'})`
                                : 'المطلوب يومياً'}
                          </div>
                          <div className={`font-mono-num text-[16.5px] font-extrabold mt-1 tabular-nums truncate ${t.remainingValue <= 0 ? 'text-[var(--ok)]' : 'text-[var(--tx)]'}`}>
                            {t.remainingValue <= 0
                              ? 'تم التحقيق'
                              : t.remainingWorkingDays > 0
                                ? fmtMetric(t.requiredDaily, t.metricType)
                                : 'انتهت الفترة'}
                          </div>
                        </div>

                        <div className="rounded-[var(--r-tile)] bg-[var(--surface-2)]/55 border border-[var(--bd)] px-3.5 py-3 min-w-0">
                          <div className="text-[12px] font-semibold text-[var(--mu)] truncate">
                            العمولة التقديرية ({t.commissionRate}%)
                          </div>
                          <div className="font-mono-num text-[16.5px] font-extrabold text-[var(--ok)] mt-1 tabular-nums truncate">
                            {formatMoney(t.totalCommission, curr, ctx.lang)}
                          </div>
                        </div>
                      </div>

                      {/* Progress Bar */}
                      <div className="w-full h-2 rounded-full bg-[var(--surface-2)] overflow-hidden">
                        <div
                          style={{ width: `${barPct}%` }}
                          className={`h-full rounded-full transition-all ${barColorCls}`}
                        />
                      </div>

                      {/* Expandable Extra Details */}
                      {isExpanded && (
                        <div className="grid grid-cols-2 gap-2.5 text-[12.5px] p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)]/45 border border-[var(--bd)]">
                          <div>
                            <div className="text-[var(--mu)] font-medium">المعدل اليومي الحالي</div>
                            <div className="font-mono-num font-bold text-[var(--tx)] mt-0.5 tabular-nums">
                              {fmtMetric(t.actualDailyAvg, t.metricType)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[var(--mu)] font-medium">التوقع بنهاية الفترة</div>
                            <div className="font-mono-num font-bold text-[var(--pri)] mt-0.5 tabular-nums">
                              {fmtMetric(t.forecastValue, t.metricType)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[var(--mu)] font-medium">الأيام المتبقية</div>
                            <div className="font-mono-num font-bold text-[var(--tx)] mt-0.5 tabular-nums">
                              {t.remainingWorkingDays} يوم عمل
                              {t.repLeaveDays > 0 && <span className="text-[var(--wa)] ms-1">(-{t.repLeaveDays})</span>}
                            </div>
                          </div>
                          <div>
                            <div className="text-[var(--mu)] font-medium">الشريحة</div>
                            <div className="font-bold text-[var(--tx)] mt-0.5 truncate">{t.matchedTierName}</div>
                          </div>
                          <div className="col-span-2 text-[12px] font-medium text-[var(--mu)] pt-2 border-t border-[var(--bd)]">
                            الفترة:{' '}
                            <span dir="ltr" className="font-mono-num">
                              {formatDateAr(t.startDate, ctx.lang)} → {formatDateAr(t.endDate, ctx.lang)}
                            </span>
                            {t.returnsDeducted > 0 ? ` · مرتجع مخصوم: ${fmtMetric(t.returnsDeducted, t.metricType)}` : ''}
                          </div>
                        </div>
                      )}

                      {/* Full-width Edit Target & Commission Button */}
                      {canManageTargets && (
                        <button
                          type="button"
                          data-testid={`target-edit-btn-${t.id}`}
                          onClick={() => {
                            setEditingTarget(t);
                            setRevValue(t.targetValue);
                            setRevRate(t.commissionRate);
                            setRevReason('');
                          }}
                          className="w-full min-h-[46px] px-4 rounded-[var(--r-control)] border border-[var(--gold)]/65 bg-[var(--gold)]/10 text-[var(--gold)] text-[14px] font-extrabold inline-flex items-center justify-center gap-2 hover:bg-[var(--gold)]/15 active:scale-[0.99] transition-all cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                          <span>تعديل الهدف والعمولة</span>
                        </button>
                      )}
                    </section>
                  );
                })}
              </div>
            ) : (
              <section className={`${cardCls} p-6 text-center space-y-3`}>
                <div className="text-[15.5px] font-extrabold text-[var(--tx)]">
                  {targets.length === 0 ? 'هدف المبيعات والعمولة' : 'لا توجد أهداف مطابقة للتصفية'}
                </div>
                <p className="text-[13.5px] font-medium text-[var(--mu)]">
                  {targets.length === 0
                    ? 'لم يتم تحديد هدف بعد. اضغط بالأسفل لتحديد الهدف الشهري ونسبة العمولة.'
                    : 'اختر تصفية أخرى لعرض الأهداف النشطة.'}
                </p>
                {targets.length === 0 && canCreateTargets && (
                  <button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    className="w-full min-h-[46px] px-4 rounded-[var(--r-control)] border border-[var(--gold)]/65 bg-[var(--gold)]/10 text-[var(--gold)] text-[14px] font-extrabold inline-flex items-center justify-center gap-2 hover:bg-[var(--gold)]/15 active:scale-[0.99] transition-all cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>تحديد الهدف والعمولة</span>
                  </button>
                )}
              </section>
            )}
          </>
        );
      })()}

      {/* Compact Collapsible Leaves & Revisions Log */}
      <div className="space-y-2.5">
        <div className={`${cardCls} p-3.5 min-w-0`}>
          <button
            type="button"
            onClick={() => setShowLeaves((v) => !v)}
            className="w-full flex items-center justify-between gap-2 cursor-pointer"
          >
            <h3 className="font-extrabold text-[14.5px] flex items-center gap-2 text-[var(--tx)]">
              <CalendarOff className="w-4 h-4 text-[var(--wa)]" />
              <span>إجازات المندوبين ({leaves.length})</span>
            </h3>
            <ChevronDown className={`w-4 h-4 text-[var(--mu)] transition-transform ${showLeaves ? 'rotate-180' : ''}`} />
          </button>
          {showLeaves && (
            <div className="space-y-2.5 mt-3 pt-2.5 border-t border-[var(--bd)]">
              {canManageTargets && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowLeaveForm((v) => !v)}
                    className={`${btnSecondary} min-h-[38px] px-3 py-1 text-[13px]`}
                  >
                    {showLeaveForm ? 'إخفاء النموذج' : '+ تسجيل إجازة'}
                  </button>
                </div>
              )}
              {canManageTargets && showLeaveForm && (
                <div className="space-y-2 pt-1">
                  <select className={inputCls} value={leaveEmpId} onChange={(e) => setLeaveEmpId(e.target.value)}>
                    {activeEmployees.length === 0 && <option value="">لا يوجد موظفون نشطون</option>}
                    {activeEmployees.map((emp) => (
                      <option key={emp.id} value={emp.id}>{emp.name}</option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="date" className={`${inputCls} font-mono-num text-[13px]`} value={leaveStart} onChange={(e) => setLeaveStart(e.target.value)} />
                    <input type="date" className={`${inputCls} font-mono-num text-[13px]`} value={leaveEnd} onChange={(e) => setLeaveEnd(e.target.value)} />
                  </div>
                  <div className="flex gap-2">
                    <select className={`${inputCls} flex-1`} value={leaveKind} onChange={(e) => setLeaveKind(e.target.value)}>
                      <option value="annual">إجازة سنوية</option>
                      <option value="sick">إجازة مرضية</option>
                      <option value="emergency">إجازة طارئة</option>
                      <option value="unpaid">بدون راتب</option>
                    </select>
                    <button type="button" disabled={savingLeave || activeEmployees.length === 0} onClick={handleSaveLeave} className={`${btnEmerald} shrink-0 disabled:opacity-50`}>
                      {savingLeave ? 'جاري الحفظ...' : 'حفظ الإجازة'}
                    </button>
                  </div>
                </div>
              )}
              {leaves.length > 0 ? (
                <div className="divide-y divide-[var(--bd)]">
                  {leaves.map((lv) => (
                    <div key={lv.id} className="py-2.5 flex items-center justify-between gap-2">
                      <span className="text-[14px] font-bold leading-snug text-[var(--tx)] truncate">{lv.employeeName} ({lv.kind})</span>
                      <span dir="ltr" className="font-mono-num text-[12.5px] font-semibold text-[var(--mu)] shrink-0">
                        {formatDateAr(lv.startDate, ctx.lang)} → {formatDateAr(lv.endDate, ctx.lang)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[var(--mu)] py-2 text-center text-[13px] font-medium">لا توجد إجازات مسجلة حالياً.</div>
              )}
            </div>
          )}
        </div>

        <div className={`${cardCls} p-3.5 min-w-0`}>
          <button
            type="button"
            onClick={() => setShowRevisions((v) => !v)}
            className="w-full flex items-center justify-between gap-2 cursor-pointer"
          >
            <h3 className="font-extrabold text-[14.5px] text-[var(--tx)]">سجل تعديلات الأهداف ({revisions.length})</h3>
            <ChevronDown className={`w-4 h-4 text-[var(--mu)] transition-transform ${showRevisions ? 'rotate-180' : ''}`} />
          </button>
          {showRevisions && (
            <div className="divide-y divide-[var(--bd)] mt-2.5 pt-1 border-t border-[var(--bd)]">
              {revisions.map((r) => (
                <div key={r.id} className="py-2.5 flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="text-[14px] font-bold text-[var(--tx)] truncate">{r.reason || r.changedBy}</div>
                    <div className="text-[12.5px] font-medium text-[var(--mu)] mt-0.5">
                      {r.changedBy} · <span className="font-mono-num" dir="ltr">{formatDateAr(r.changedAt, ctx.lang)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 font-mono-num text-[14px] shrink-0">
                    <span className="text-[var(--mu)] line-through">{formatNum(r.oldValue)}</span>
                    <span aria-hidden="true" className="text-[var(--mu)]">→</span>
                    <span className="font-extrabold text-[var(--pri)]">{formatNum(r.newValue)}</span>
                  </div>
                </div>
              ))}
              {revisions.length === 0 && (
                <div className="text-[var(--mu)] py-3 text-center text-[13px] font-medium">لم تُجرَ تعديلات على الأهداف حتى الآن.</div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Create Target Modal */}
      <Modal open={createOpen} title="تعيين هدف بيع أو تحصيل جديد" onClose={() => !creatingTarget && setCreateOpen(false)}>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <div className={scopeType === 'team' ? 'col-span-2' : ''}>
              <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">النطاق</label>
              <select className={inputCls} value={scopeType} onChange={(e) => setScopeType(e.target.value as TargetScope)}>
                <option value="rep">مندوب / موظف محدد</option>
                <option value="team">الفريق بالكامل</option>
                <option value="branch">فرع محدد</option>
              </select>
            </div>
            {scopeType === 'rep' && (
              <div>
                <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">المندوب / الموظف</label>
                <select className={inputCls} value={repId} onChange={(e) => setRepId(e.target.value)}>
                  {activeEmployees.length === 0 && <option value="">لا يوجد موظفون نشطون</option>}
                  {activeEmployees.map((e) => (
                    <option key={e.id} value={e.id}>{e.name}</option>
                  ))}
                </select>
              </div>
            )}
            {scopeType === 'branch' && (
              <div>
                <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">الفرع المستهدف</label>
                <select className={inputCls} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                  {branches.length === 0 && <option value="">الفرع الرئيسي</option>}
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">نوع المؤشر</label>
              <select className={inputCls} value={metricType} onChange={(e) => setMetricType(e.target.value as TargetMetric)}>
                <option value="sales_amount">قيمة المبيعات (منفصل)</option>
                <option value="collection_amount">قيمة التحصيل (منفصل)</option>
                <option value="invoice_count">عدد الفواتير</option>
                <option value="customer_count">عدد العملاء</option>
                <option value="item_qty">كمية الأصناف</option>
              </select>
            </div>
            <div>
              <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">الفترة الزمنية</label>
              <select className={inputCls} value={periodType} onChange={(e) => setPeriodType(e.target.value as TargetPeriod)}>
                <option value="daily">يومي</option>
                <option value="weekly">أسبوعي</option>
                <option value="monthly">شهري</option>
                <option value="yearly">سنوي</option>
              </select>
            </div>
            <div>
              <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">قيمة الهدف المستهدف</label>
              <input type="number" min={1} className={`${inputCls} font-mono-num`} value={targetValue} onChange={(e) => setTargetValue(Number(e.target.value))} />
            </div>
            <div>
              <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">نسبة العمولة (%)</label>
              <input type="number" min={0} max={100} step="0.1" className={`${inputCls} font-mono-num`} value={commissionRate} onChange={(e) => setCommissionRate(Number(e.target.value))} />
            </div>
          </div>
          <div>
            <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">سياسة احتساب المبيعات والمرتجعات</label>
            <select className={inputCls} value={returnPolicy} onChange={(e) => setReturnPolicy(e.target.value as TargetReturnPolicy)}>
              <option value="net_ex_tax">صافي المبيعات بعد المرتجع ودون الضريبة (الافتراضي المعتمد)</option>
              <option value="gross_ex_tax">إجمالي المبيعات دون الضريبة</option>
              <option value="gross_with_tax">إجمالي الفواتير شاملة الضريبة</option>
            </select>
          </div>
          <div>
            <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">ملاحظات</label>
            <input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="خطة توزيع الربع الحالي..." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" disabled={creatingTarget} onClick={() => setCreateOpen(false)} className={`${btnSecondary} disabled:opacity-50`}>إلغاء</button>
            <button type="button" disabled={creatingTarget} onClick={handleCreateTarget} className={`${btnPrimary} disabled:opacity-50`}>
              {creatingTarget ? 'جاري الحفظ...' : 'حفظ واعتماد الهدف'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Revise Target Modal */}
      <Modal open={Boolean(editingTarget)} title="تعديل الهدف بسبب موثق" onClose={() => !savingRevision && setEditingTarget(null)}>
        {editingTarget && (
          <div className="space-y-3">
            <div className="text-[15px] font-bold text-[var(--text)]">{editingTarget.repName} — {METRIC_LABELS[editingTarget.metricType]}</div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">قيمة الهدف الجديدة</label>
                <input type="number" min={1} className={`${inputCls} font-mono-num`} value={revValue} onChange={(e) => setRevValue(Number(e.target.value))} />
              </div>
              <div>
                <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">نسبة العمولة (%)</label>
                <input type="number" min={0} max={100} step="0.1" className={`${inputCls} font-mono-num`} value={revRate} onChange={(e) => setRevRate(Number(e.target.value))} />
              </div>
            </div>
            <div>
              <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">سبب التعديل (إلزامي للتدقيق)</label>
              <input className={inputCls} value={revReason} onChange={(e) => setRevReason(e.target.value)} placeholder="مثال: توسعة خط السير أو تعديل خطة الموسم" />
            </div>
            <div className="flex flex-wrap justify-between items-center gap-2 pt-2">
              {canArchiveTargets ? (
                <button
                  type="button"
                  disabled={savingRevision}
                  onClick={() => setConfirmArchiveOpen(true)}
                  className={`${btnDanger} disabled:opacity-50`}
                >
                  أرشفة الهدف
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button type="button" disabled={savingRevision} onClick={() => setEditingTarget(null)} className={`${btnSecondary} disabled:opacity-50`}>إلغاء</button>
                <button type="button" disabled={savingRevision} onClick={handleSaveRevision} className={`${btnPrimary} disabled:opacity-50`}>
                  {savingRevision ? 'جاري الاعتماد...' : 'اعتماد التعديل'}
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmSheet
        open={confirmArchiveOpen}
        title="تأكيد أرشفة الهدف البيعي"
        message="هل أنت متأكد من رغبتك في أرشفة هذا الهدف؟ سيتوقف احتساب الحوافز المرتبطة به مع بقاء السجلات التاريخية محفوظة."
        confirmLabel="أرشفة الهدف"
        cancelLabel="تراجع"
        tone="danger"
        busy={archiveBusy}
        onCancel={() => setConfirmArchiveOpen(false)}
        onConfirm={async () => {
          if (!editingTarget) return;
          setArchiveBusy(true);
          try {
            await apiFetch(`/api/targets/${editingTarget.id}`, { method: 'DELETE' });
            setConfirmArchiveOpen(false);
            setEditingTarget(null);
            await ctx.refreshAll();
            ctx.notify('تمت أرشفة الهدف بنجاح', 'ok');
          } catch (err) {
            ctx.notify(err instanceof Error ? err.message : 'تعذر أرشفة الهدف', 'err');
          } finally {
            setArchiveBusy(false);
          }
        }}
      />
    </div>
  );
}
