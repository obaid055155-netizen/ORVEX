import React, { useEffect, useState } from 'react';
import { Award, CalendarOff, Edit3, FileSpreadsheet, Plus, Target, Trash2, TrendingDown, TrendingUp } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import { exportRowsCSV, formatDateAr, formatInt, formatMoney, formatNum } from '../lib/i18n';
import type { CommissionTier, TargetEvaluation, TargetMetric, TargetPeriod, TargetReturnPolicy, TargetScope } from '../shared/types';
import { Modal, PrintButton, ScreenHeader, SectionTabs, btnDanger, btnEmerald, btnPrimary, btnSecondary, cardCls, inputCls } from './UiPrimitives';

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

const POLICY_LABELS: Record<TargetReturnPolicy, string> = {
  net_ex_tax: 'صافي بعد المرتجع ودون الضريبة',
  gross_ex_tax: 'إجمالي دون الضريبة ودون خصم المرتجع',
  gross_with_tax: 'إجمالي شامل الضريبة',
};

export function TargetsPerformanceViews({ ctx }: { ctx: AppCtx }) {
  const sc = ctx.screen;
  const curr = ctx.settings.currency || 'SAR';
  const bundle = ctx.targetsBundle;
  const targets = bundle?.targets || ctx.dashboard?.targetSummary?.targets || [];
  const tiers = bundle?.tiers || ctx.dashboard?.targetSummary?.tiers || [];
  const revisions = bundle?.revisions || [];
  const leaves = bundle?.leaves || [];
  const employees = ctx.ops?.employees || [];

  // Create Target form
  const [createOpen, setCreateOpen] = useState(false);
  const [scopeType, setScopeType] = useState<TargetScope>('rep');
  const [repId, setRepId] = useState(employees[0]?.id || ctx.user.repId || '');
  const [periodType, setPeriodType] = useState<TargetPeriod>('monthly');
  const [metricType, setMetricType] = useState<TargetMetric>('sales_amount');
  const [targetValue, setTargetValue] = useState(30000);
  const [commissionRate, setCommissionRate] = useState(2.5);
  const [returnPolicy, setReturnPolicy] = useState<TargetReturnPolicy>('net_ex_tax');
  const [notes, setNotes] = useState('');

  // Revise Target modal
  const [editingTarget, setEditingTarget] = useState<TargetEvaluation | null>(null);
  const [revValue, setRevValue] = useState(0);
  const [revRate, setRevRate] = useState(2.5);
  const [revReason, setRevReason] = useState('');

  // Leave form
  const [leaveEmpId, setLeaveEmpId] = useState(employees[0]?.id || ctx.user.repId || '');
  const [leaveStart, setLeaveStart] = useState(new Date().toISOString().slice(0, 10));
  const [leaveEnd, setLeaveEnd] = useState(new Date().toISOString().slice(0, 10));
  const [leaveKind, setLeaveKind] = useState('annual');

  // Commission Tiers editor
  const [editTiers, setEditTiers] = useState<CommissionTier[]>(tiers);
  useEffect(() => {
    if (tiers.length > 0) setEditTiers(tiers);
  }, [tiers]);

  const canManageTargets = ctx.can('ORV-109', 'edit');
  const canApproveTiers = ctx.can('ORV-085', 'approve');
  const isMonetary = (m: TargetMetric) => m === 'sales_amount' || m === 'collection_amount';
  const fmtMetric = (val: number, m: TargetMetric) => (isMonetary(m) ? formatMoney(val, curr, ctx.lang) : formatNum(val));

  const targetTabs = [
    { id: 'ORV-109', label: ctx.lang === 'ar' ? 'الأهداف البيعية' : 'Sales Targets', count: targets.length },
    ctx.can('ORV-085', 'view') ? { id: 'ORV-085', label: ctx.lang === 'ar' ? 'شرائح العمولات' : 'Commission Tiers', count: tiers.length } : null,
    ctx.can('ORV-086', 'view') ? { id: 'ORV-086', label: ctx.lang === 'ar' ? 'مقارنة الأداء' : 'Comparison' } : null,
  ].filter((x): x is NonNullable<typeof x> => Boolean(x));

  async function handleCreateTarget() {
    try {
      await apiFetch('/api/targets', {
        method: 'POST',
        body: JSON.stringify({
          scopeType,
          repId: scopeType === 'rep' ? repId : null,
          periodType,
          metricType,
          targetValue,
          commissionRate,
          returnPolicy,
          notes,
        }),
      });
      setCreateOpen(false);
      setNotes('');
      await ctx.refreshAll();
      ctx.notify('تم اعتماد الهدف الجديد بنجاح', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر إنشاء الهدف', 'err');
    }
  }

  async function handleSaveRevision() {
    if (!editingTarget) return;
    try {
      await apiFetch(`/api/targets/${editingTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          targetValue: revValue,
          commissionRate: revRate,
          reason: revReason,
        }),
      });
      setEditingTarget(null);
      setRevReason('');
      await ctx.refreshAll();
      ctx.notify('تم تحديث الهدف وتوثيق السبب في سجل المراجعة', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تعديل الهدف', 'err');
    }
  }

  async function handleSaveLeave() {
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
      await ctx.refreshAll();
      ctx.notify('تم تسجيل الإجازة وخصمها تلقائياً من أيام العمل المتبقية للأهداف', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تسجيل الإجازة', 'err');
    }
  }

  async function handleSaveTiers() {
    try {
      await apiFetch('/api/targets/tiers', {
        method: 'PUT',
        body: JSON.stringify({ tiers: editTiers }),
      });
      await ctx.refreshAll();
      ctx.notify('تم حفظ شرائح العمولات ومكافآت التجاوز بنجاح', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ الشرائح', 'err');
    }
  }

  const paceLabel = (pace: TargetEvaluation['paceStatus']) => {
    if (pace === 'ahead') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--income)]">
          <TrendingUp className="w-3.5 h-3.5 shrink-0" />
          <span>متقدم على الخطة</span>
        </span>
      );
    }
    if (pace === 'behind') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--expense)]">
          <TrendingDown className="w-3.5 h-3.5 shrink-0" />
          <span>متأخر عن الخطة</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--brand)]">
        <Target className="w-3.5 h-3.5 shrink-0" />
        <span>على المسار</span>
      </span>
    );
  };

  // ==================== ORV-085 FLEXIBLE COMMISSION TIERS ====================
  if (sc === 'ORV-085') {
    const totalEarned = targets.reduce((s, t) => s + t.totalCommission, 0);
    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-085"
          lang={ctx.lang}
          subtitle="احتساب العمولات حسب شرائح الإنجاز المرنة ومكافأة تجاوز الهدف (صافي بعد المرتجع)"
          actions={<PrintButton />}
        />
        <SectionTabs tabs={targetTabs} activeId="ORV-085" onSelect={(id) => ctx.go(id)} />

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
          <div className={`${cardCls} p-3.5 col-span-2 flex items-center justify-between gap-2`}>
            <div className="text-xs text-[var(--text-muted)]">إجمالي العمولات المستحقة حالياً</div>
            <div className="text-base font-bold font-mono-num text-[var(--income)]">{formatMoney(totalEarned, curr, ctx.lang)}</div>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="text-[11px] text-[var(--text-muted)]">أهداف خاضعة للعمولة</div>
            <div className="text-base font-bold font-mono-num text-[var(--brand)] mt-0.5">{formatInt(targets.filter((t) => isMonetary(t.metricType)).length)}</div>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="text-[11px] text-[var(--text-muted)]">الشرائح النشطة</div>
            <div className="text-base font-bold font-mono-num text-[var(--text)] mt-0.5">{formatInt(tiers.length)}</div>
          </div>
        </div>

        <div className={`${cardCls} p-3.5 space-y-2.5`}>
          <h2 className="font-bold text-[13px] flex items-center gap-2 text-[var(--text)]">
            <Award className="w-4 h-4 text-[var(--brand)] shrink-0" />
            <span>تفصيل العمولات المستحقة حسب الأهداف</span>
          </h2>
          <div className="divide-y divide-[var(--border)]">
            {targets.map((t) => (
              <div key={t.id} className="py-2.5 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-[13px] text-[var(--text)] truncate">{t.repName}</div>
                  <span className="font-mono-num text-[13px] font-bold text-[var(--income)] shrink-0">{formatMoney(t.totalCommission, curr, ctx.lang)}</span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                  {METRIC_LABELS[t.metricType]} · {t.matchedTierName} ({t.commissionRate}%) · إنجاز <strong className="font-mono-num text-[var(--text)]">{t.completionPct}%</strong>
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono-num text-[var(--text-muted)]">
                  <span>أساسية: {formatMoney(t.baseCommission, curr, ctx.lang)}</span>
                  <span className="text-[var(--income)]">مكافأة تجاوز: {formatMoney(t.overAchieveBonus, curr, ctx.lang)}</span>
                </div>
              </div>
            ))}
            {targets.length === 0 && (
              <div className="py-4 text-center text-xs text-[var(--text-muted)]">لا توجد أهداف مسجلة لاحتساب العمولات.</div>
            )}
          </div>
        </div>

        <div className={`${cardCls} p-4 space-y-3`}>
          <div className="space-y-2">
            <div>
              <h3 className="font-bold text-[13px] text-[var(--text)]">مصفوفة شرائح العمولات ومكافآت التجاوز</h3>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                تتغير نسبة العمولة تلقائياً عند انتقال المندوب لشريحة أعلى، مع مكافأة ثابتة وإضافية عند تجاوز 100%.
              </p>
            </div>
            {canApproveTiers && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setEditTiers((p) => [...p, { id: '', name: 'شريحة جديدة', minPct: 100, maxPct: 150, ratePct: 3, bonusFixed: 0, bonusRatePct: 0.5, active: true }])
                  }
                  className={btnSecondary}
                >
                  + شريحة
                </button>
                <button type="button" onClick={handleSaveTiers} className={`${btnPrimary} flex-1`}>
                  حفظ واعتماد الشرائح
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {editTiers.map((tier, idx) => (
              <div key={`${tier.id}-${idx}`} className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] space-y-2 text-xs">
                <div className="flex items-center gap-2">
                  <input
                    disabled={!canApproveTiers}
                    className={`${inputCls} min-h-[48px] py-1 text-xs flex-1`}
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
                    <label className="block text-[10.5px] text-[var(--text-muted)] mb-0.5">من %</label>
                    <input
                      disabled={!canApproveTiers}
                      type="number"
                      className={`${inputCls} min-h-[48px] py-1 text-end font-mono-num text-xs`}
                      value={tier.minPct}
                      onChange={(e) => setEditTiers((p) => p.map((x, i) => (i === idx ? { ...x, minPct: Number(e.target.value) } : x)))}
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-[var(--text-muted)] mb-0.5">إلى %</label>
                    <input
                      disabled={!canApproveTiers}
                      type="number"
                      className={`${inputCls} min-h-[48px] py-1 text-end font-mono-num text-xs`}
                      value={tier.maxPct}
                      onChange={(e) => setEditTiers((p) => p.map((x, i) => (i === idx ? { ...x, maxPct: Number(e.target.value) } : x)))}
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-[var(--text-muted)] mb-0.5">العمولة %</label>
                    <input
                      disabled={!canApproveTiers}
                      type="number"
                      step="0.1"
                      className={`${inputCls} min-h-[48px] py-1 text-end font-mono-num text-xs`}
                      value={tier.ratePct}
                      onChange={(e) => setEditTiers((p) => p.map((x, i) => (i === idx ? { ...x, ratePct: Number(e.target.value) } : x)))}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10.5px] text-[var(--text-muted)] mb-0.5">مكافأة ثابتة</label>
                    <input
                      disabled={!canApproveTiers}
                      type="number"
                      className={`${inputCls} min-h-[48px] py-1 text-end font-mono-num text-xs`}
                      value={tier.bonusFixed}
                      onChange={(e) => setEditTiers((p) => p.map((x, i) => (i === idx ? { ...x, bonusFixed: Number(e.target.value) } : x)))}
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-[var(--text-muted)] mb-0.5">مكافأة الفائض %</label>
                    <input
                      disabled={!canApproveTiers}
                      type="number"
                      step="0.1"
                      className={`${inputCls} min-h-[48px] py-1 text-end font-mono-num text-xs`}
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
    const sorted = [...targets].sort((a, b) => b.completionPct - a.completionPct);
    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          subtitle="مقارنة الأداء الفعلي للمندوبين والفرق مع التوقعات لنهاية الفترة وحساب العمولات"
          actions={
            <div className="flex flex-wrap gap-1.5">
              {ctx.can(sc, 'export') && (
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
                        t.paceStatus,
                        t.totalCommission,
                      ]),
                    )
                  }
                  className={btnPrimary}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>تصدير CSV</span>
                </button>
              )}
              <PrintButton />
            </div>
          }
        />
        <SectionTabs tabs={targetTabs} activeId="ORV-086" onSelect={(id) => ctx.go(id)} />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {sorted.map((t, i) => (
            <div key={t.id} className={`${cardCls} p-3.5 space-y-2`}>
              <div className="flex items-start justify-between gap-2">
                <div className="font-bold text-[13px] text-[var(--text)] min-w-0 truncate">
                  <span className="font-mono-num text-xs text-[var(--text-muted)] me-1.5">#{i + 1}</span>
                  {t.repName}
                </div>
                {paceLabel(t.paceStatus)}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] flex items-center justify-between gap-2">
                <span>{METRIC_LABELS[t.metricType]} ({PERIOD_LABELS[t.periodType]})</span>
                <span className="font-mono-num font-bold text-[var(--brand)]">إنجاز {t.completionPct}%</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono-num text-[var(--text-muted)] pt-1.5 border-t border-[var(--border)]">
                <div>المحقق: <strong className="text-[var(--text)]">{fmtMetric(t.achievedValue, t.metricType)}</strong> / {fmtMetric(t.targetValue, t.metricType)}</div>
                <div className="text-end">المتبقي: <strong className="text-[var(--warning)]">{fmtMetric(t.remainingValue, t.metricType)}</strong></div>
                <div>المطلوب يومياً: <strong className="text-[var(--text)]">{fmtMetric(t.requiredDaily, t.metricType)}</strong></div>
                <div className="text-end">العمولة: <strong className="text-[var(--income)]">{formatMoney(t.totalCommission, curr, ctx.lang)}</strong></div>
              </div>
            </div>
          ))}
          {sorted.length === 0 && <div className={`${cardCls} p-5 text-center text-xs text-[var(--text-muted)]`}>لا توجد أهداف مسجلة للمقارنة.</div>}
        </div>
      </div>
    );
  }

  // ==================== ORV-109 FULL SALES & COLLECTION TARGETS DASHBOARD ====================
  return (
    <div className="space-y-3">
      <ScreenHeader
        code="ORV-109"
        lang={ctx.lang}
        subtitle="أهداف المبيعات والتحصيل اليومية والشهرية والسنوية، حساب المطلوب يومياً، التوقع لنهاية الفترة، الإجازات والعمولات"
        actions={
          canManageTargets && (
            <button type="button" onClick={() => setCreateOpen(true)} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              <span>تعيين هدف جديد</span>
            </button>
          )
        }
      />
      <SectionTabs tabs={targetTabs} activeId="ORV-109" onSelect={(id) => ctx.go(id)} />

      {/* Evaluated Targets Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {targets.map((t) => {
          const barPct = Math.min(100, Math.round(t.completionPct));
          return (
            <div key={t.id} className={`${cardCls} p-3.5 space-y-3 min-w-0`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <span className="font-bold text-[var(--brand)]">{PERIOD_LABELS[t.periodType]}</span>
                    <span aria-hidden="true">·</span>
                    <span>{METRIC_LABELS[t.metricType]}</span>
                    <span aria-hidden="true">·</span>
                    <span dir="ltr" className="font-mono-num inline-block">{formatDateAr(t.startDate, ctx.lang)} → {formatDateAr(t.endDate, ctx.lang)}</span>
                  </div>
                  <h3 className="font-bold text-sm mt-0.5 text-[var(--text)] leading-snug">{t.repName}</h3>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {paceLabel(t.paceStatus)}
                  {canManageTargets && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTarget(t);
                        setRevValue(t.targetValue);
                        setRevRate(t.commissionRate);
                        setRevReason('');
                      }}
                      title="تعديل الهدف بسبب"
                      className="min-w-[48px] min-h-[48px] inline-flex items-center justify-center rounded-[var(--r-sm)] border border-[var(--border)] text-[var(--text-muted)] active:text-[var(--text)] active:bg-[var(--surface-2)] cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 text-[11px] mb-1 text-[var(--text-muted)]">
                  <span>نسبة الإنجاز ({POLICY_LABELS[t.returnPolicy]})</span>
                  <span className="font-mono-num font-bold text-xs text-[var(--brand)] shrink-0">{t.completionPct}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-[var(--surface-2)] overflow-hidden">
                  <div
                    style={{ width: `${barPct}%` }}
                    className={`h-full rounded-full transition-all ${
                      t.paceStatus === 'ahead' ? 'bg-[var(--income)]' : t.paceStatus === 'behind' ? 'bg-[var(--expense)]' : 'bg-[var(--brand)]'
                    }`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] min-w-0">
                  <div className="text-[11px] text-[var(--text-muted)] leading-snug">الهدف المحدد</div>
                  <div className="font-mono-num font-bold text-[13px] mt-0.5 text-[var(--text)]">{fmtMetric(t.targetValue, t.metricType)}</div>
                </div>
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] min-w-0">
                  <div className="text-[11px] text-[var(--text-muted)] leading-snug">المحقق الفعلي</div>
                  <div className="font-mono-num font-bold text-[13px] text-[var(--income)] mt-0.5">{fmtMetric(t.achievedValue, t.metricType)}</div>
                </div>
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] min-w-0">
                  <div className="text-[11px] text-[var(--text-muted)] leading-snug">{t.surplusValue > 0 ? 'فائض عن الهدف' : 'المتبقي للهدف'}</div>
                  <div className={`font-mono-num font-bold text-[13px] mt-0.5 ${t.surplusValue > 0 ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>
                    {fmtMetric(t.surplusValue > 0 ? t.surplusValue : t.remainingValue, t.metricType)}
                  </div>
                </div>
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] min-w-0">
                  <div className="text-[11px] text-[var(--text-muted)] leading-snug">أيام العمل المتبقية</div>
                  <div className="font-mono-num font-bold text-[13px] mt-0.5 text-[var(--text)]">
                    {t.remainingWorkingDays} يوم
                    {t.repLeaveDays > 0 && <span className="text-[10px] text-[var(--warning)] ms-1">(-{t.repLeaveDays})</span>}
                  </div>
                </div>
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] min-w-0">
                  <div className="text-[11px] text-[var(--text-muted)] leading-snug">المطلوب يومياً</div>
                  <div className="font-mono-num font-bold text-[13px] text-[var(--brand)] mt-0.5">{fmtMetric(t.requiredDaily, t.metricType)}</div>
                </div>
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] min-w-0">
                  <div className="text-[11px] text-[var(--text-muted)] leading-snug">متوسط اليوم الفعلي</div>
                  <div className="font-mono-num font-bold text-[13px] mt-0.5 text-[var(--text)]">{fmtMetric(t.actualDailyAvg, t.metricType)}</div>
                </div>
              </div>

              <div className="pt-2 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0 text-[var(--text-muted)]">
                  التوقع: <strong className="font-mono-num text-[var(--brand)]">{fmtMetric(t.forecastValue, t.metricType)}</strong>
                  {t.returnsDeducted > 0 && <span className="ms-1">(مرتجع: {fmtMetric(t.returnsDeducted, t.metricType)})</span>}
                </div>
                <div className="font-bold text-[var(--income)] shrink-0">
                  العمولة: <span className="font-mono-num">{formatMoney(t.totalCommission, curr, ctx.lang)}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {targets.length === 0 && (
        <div className={`${cardCls} p-6 text-center text-xs text-[var(--text-muted)]`}>
          لا توجد أهداف مفعلة بعد. استخدم زر "تعيين هدف جديد" لإضافة أهداف يومية أو شهرية أو سنوية.
        </div>
      )}

      {/* Rep Leaves & Revisions Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        <div className={`${cardCls} p-3.5 space-y-3 min-w-0`}>
          <h3 className="font-bold text-sm flex items-center gap-2 text-[var(--text)]">
            <CalendarOff className="w-4 h-4 text-[var(--warning)]" />
            <span>تقويم إجازات المندوبين</span>
          </h3>
          {canManageTargets && (
            <div className="space-y-2">
              <select className={inputCls} value={leaveEmpId} onChange={(e) => setLeaveEmpId(e.target.value)}>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>{emp.name}</option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input type="date" className={`${inputCls} font-mono-num text-xs`} value={leaveStart} onChange={(e) => setLeaveStart(e.target.value)} />
                <input type="date" className={`${inputCls} font-mono-num text-xs`} value={leaveEnd} onChange={(e) => setLeaveEnd(e.target.value)} />
              </div>
              <div className="flex gap-2">
                <select className={`${inputCls} flex-1`} value={leaveKind} onChange={(e) => setLeaveKind(e.target.value)}>
                  <option value="annual">إجازة سنوية</option>
                  <option value="sick">إجازة مرضية</option>
                  <option value="emergency">إجازة طارئة</option>
                </select>
                <button type="button" onClick={handleSaveLeave} className={`${btnEmerald} shrink-0`}>
                  تسجيل الإجازة
                </button>
              </div>
            </div>
          )}
          <div className="divide-y divide-[var(--border)] text-xs">
            {leaves.map((lv) => (
              <div key={lv.id} className="py-2 flex items-start justify-between gap-2">
                <span className="leading-snug text-[var(--text)]">{lv.employeeName} ({lv.kind})</span>
                <span dir="ltr" className="font-mono-num text-[var(--text-muted)] shrink-0">
                  {formatDateAr(lv.startDate, ctx.lang)} → {formatDateAr(lv.endDate, ctx.lang)}
                </span>
              </div>
            ))}
            {leaves.length === 0 && <div className="text-[var(--text-muted)] py-2">لا توجد إجازات مسجلة.</div>}
          </div>
        </div>

        <div className={`${cardCls} p-3.5 space-y-2.5 min-w-0`}>
          <h3 className="font-bold text-sm text-[var(--text)]">سجل تعديلات الأهداف الموثقة بالأسباب</h3>
          <div className="divide-y divide-[var(--border)]">
            {revisions.map((r) => (
              <div key={r.id} className="py-2.5 space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text)]">{r.changedBy}</span>
                  <span className="font-mono-num text-[11px] text-[var(--text-muted)]" dir="ltr">
                    {formatDateAr(r.changedAt, ctx.lang)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)] leading-snug">{r.reason}</span>
                  <div className="flex items-center gap-1.5 font-mono-num shrink-0">
                    <span className="text-[var(--text-muted)] line-through">{formatNum(r.oldValue)}</span>
                    <span aria-hidden="true" className="text-[var(--text-muted)]">→</span>
                    <span className="font-bold text-[var(--brand)]">{formatNum(r.newValue)}</span>
                  </div>
                </div>
              </div>
            ))}
            {revisions.length === 0 && (
              <div className="text-[var(--text-muted)] py-4 text-center text-xs">لم تُجرَ تعديلات على الأهداف حتى الآن.</div>
            )}
          </div>
        </div>
      </div>

      {/* Create Target Modal */}
      <Modal open={createOpen} title="تعيين هدف بيع أو تحصيل جديد" onClose={() => setCreateOpen(false)}>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <div className={scopeType === 'rep' ? '' : 'col-span-2'}>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">النطاق</label>
              <select className={inputCls} value={scopeType} onChange={(e) => setScopeType(e.target.value as TargetScope)}>
                <option value="rep">مندوب / موظف محدد</option>
                <option value="team">الفريق بالكامل</option>
                <option value="branch">الفرع الرئيسي</option>
              </select>
            </div>
            {scopeType === 'rep' && (
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">المندوب / الموظف</label>
                <select className={inputCls} value={repId} onChange={(e) => setRepId(e.target.value)}>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>{e.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">نوع المؤشر</label>
              <select className={inputCls} value={metricType} onChange={(e) => setMetricType(e.target.value as TargetMetric)}>
                <option value="sales_amount">قيمة المبيعات (منفصل)</option>
                <option value="collection_amount">قيمة التحصيل (منفصل)</option>
                <option value="invoice_count">عدد الفواتير</option>
                <option value="customer_count">عدد العملاء</option>
                <option value="item_qty">كمية الأصناف</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الفترة الزمنية</label>
              <select className={inputCls} value={periodType} onChange={(e) => setPeriodType(e.target.value as TargetPeriod)}>
                <option value="daily">يومي</option>
                <option value="weekly">أسبوعي</option>
                <option value="monthly">شهري</option>
                <option value="yearly">سنوي</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">قيمة الهدف المستهدف</label>
              <input type="number" className={`${inputCls} font-mono-num`} value={targetValue} onChange={(e) => setTargetValue(Number(e.target.value))} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">نسبة العمولة (%)</label>
              <input type="number" step="0.1" className={`${inputCls} font-mono-num`} value={commissionRate} onChange={(e) => setCommissionRate(Number(e.target.value))} />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">سياسة احتساب المبيعات والمرتجعات</label>
            <select className={inputCls} value={returnPolicy} onChange={(e) => setReturnPolicy(e.target.value as TargetReturnPolicy)}>
              <option value="net_ex_tax">صافي المبيعات بعد المرتجع ودون الضريبة (الافتراضي المعتمد)</option>
              <option value="gross_ex_tax">إجمالي المبيعات دون الضريبة</option>
              <option value="gross_with_tax">إجمالي الفواتير شاملة الضريبة</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">ملاحظات</label>
            <input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="خطة توزيع الربع الحالي..." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className={btnSecondary}>إلغاء</button>
            <button type="button" onClick={handleCreateTarget} className={btnPrimary}>حفظ واعتماد الهدف</button>
          </div>
        </div>
      </Modal>

      {/* Revise Target Modal */}
      <Modal open={Boolean(editingTarget)} title="تعديل الهدف بسبب موثق" onClose={() => setEditingTarget(null)}>
        {editingTarget && (
          <div className="space-y-3">
            <div className="text-sm font-bold text-[var(--text)]">{editingTarget.repName} — {METRIC_LABELS[editingTarget.metricType]}</div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">قيمة الهدف الجديدة</label>
                <input type="number" className={`${inputCls} font-mono-num`} value={revValue} onChange={(e) => setRevValue(Number(e.target.value))} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">نسبة العمولة (%)</label>
                <input type="number" step="0.1" className={`${inputCls} font-mono-num`} value={revRate} onChange={(e) => setRevRate(Number(e.target.value))} />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">سبب التعديل (إلزامي للتدقيق)</label>
              <input className={inputCls} value={revReason} onChange={(e) => setRevReason(e.target.value)} placeholder="مثال: توسعة خط السير أو تعديل خطة الموسم" />
            </div>
            <div className="flex flex-wrap justify-between items-center gap-2 pt-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiFetch(`/api/targets/${editingTarget.id}`, { method: 'DELETE' });
                    setEditingTarget(null);
                    await ctx.refreshAll();
                    ctx.notify('تمت أرشفة الهدف', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر أرشفة الهدف', 'err');
                  }
                }}
                className={btnDanger}
              >
                أرشفة الهدف
              </button>
              <div className="flex gap-2">
                <button type="button" onClick={() => setEditingTarget(null)} className={btnSecondary}>إلغاء</button>
                <button type="button" onClick={handleSaveRevision} className={btnPrimary}>اعتماد التعديل</button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
