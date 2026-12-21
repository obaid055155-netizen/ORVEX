import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import { formatDateAr, formatInt, formatMoney } from '../lib/i18n';
import type { RecurringFrequency, RecurringTemplateKind, RecurringTemplateRow } from '../shared/types';
import {
  BottomSheet,
  Chip,
  ConfirmSheet,
  EmptyState,
  ScreenHeader,
  SectionTabs,
  btnDanger,
  btnEmerald,
  btnPrimary,
  btnSecondary,
  cardCls,
  inputCls,
} from './UiPrimitives';

const FREQ_LABELS: Record<RecurringFrequency, string> = {
  daily: 'يومياً',
  weekly: 'أسبوعياً',
  monthly: 'شهرياً',
  quarterly: 'ربع سنوياً',
  yearly: 'سنوياً',
};

const KIND_LABELS: Record<RecurringTemplateKind, string> = {
  sale: 'فاتورة مبيعات متكررة',
  purchase: 'فاتورة مشتريات متكررة',
  expense: 'مصروف متكرر',
};

interface TemplateLine {
  itemId: string;
  name: string;
  qty: number;
  price: number;
}

export function RecurringTransactionsView({ ctx }: { ctx: AppCtx }) {
  const [templates, setTemplates] = useState<RecurringTemplateRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [processingDue, setProcessingDue] = useState(false);
  const [kindFilter, setKindFilter] = useState<'all' | RecurringTemplateKind>('all');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RecurringTemplateRow | null>(null);

  const today = new Date().toISOString().slice(0, 10);
  const currency = ctx.settings.currency || 'SAR';
  const canAdd = ctx.can('ORV-147', 'add');
  const canEdit = ctx.can('ORV-147', 'edit');
  const canDelete = ctx.can('ORV-147', 'delete');
  const canPost = ctx.can('ORV-147', 'post') || canAdd;

  // Form State
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<RecurringTemplateKind>('expense');
  const [frequency, setFrequency] = useState<RecurringFrequency>('monthly');
  const [nextRunDate, setNextRunDate] = useState(today);
  const [partyId, setPartyId] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'bank' | 'credit'>('bank');
  const [expenseItem, setExpenseItem] = useState('');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState<TemplateLine[]>([]);
  const [pickerItemId, setPickerItemId] = useState('');

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ templates: RecurringTemplateRow[] }>('/api/recurring');
      setTemplates(res.templates || []);
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تحميل العمليات المتكررة', 'err');
    } finally {
      setLoading(false);
    }
  }, [ctx]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  // Support prefill from Sales (ORV-016) or Expenses (ORV-067/068)
  useEffect(() => {
    const p = ctx.screenParam;
    if (!p?.prefillKind) return;
    const pk = p.prefillKind as RecurringTemplateKind;
    if (!['sale', 'purchase', 'expense'].includes(pk)) return;
    setEditingId(null);
    setKind(pk);
    setTitle(p.prefillTitle || '');
    setPartyId(p.prefillPartyId || '');
    setAmount(p.prefillAmount || '');
    setExpenseItem(p.prefillExpenseItem || '');
    setMemo(p.prefillMemo || '');
    setFrequency('monthly');
    setNextRunDate(today);
    if (p.prefillLines) {
      try {
        const parsed = JSON.parse(p.prefillLines);
        if (Array.isArray(parsed)) setLines(parsed);
      } catch {
        setLines([]);
      }
    } else {
      setLines([]);
    }
    setSheetOpen(true);
  }, [ctx.screenParam, today]);

  const openNewForm = () => {
    setEditingId(null);
    setTitle('');
    setKind('expense');
    setFrequency('monthly');
    setNextRunDate(today);
    setPartyId('');
    setPayMethod('bank');
    setExpenseItem('');
    setAmount('');
    setMemo('');
    setLines([]);
    setPickerItemId(ctx.items[0]?.id || '');
    setSheetOpen(true);
  };

  const openEditForm = (row: RecurringTemplateRow) => {
    let parsedLines: TemplateLine[] = [];
    try {
      const p = JSON.parse(row.lines_json || '[]');
      if (Array.isArray(p)) parsedLines = p as TemplateLine[];
    } catch {
      parsedLines = [];
    }
    setEditingId(row.id);
    setTitle(row.title);
    setKind(row.kind);
    setFrequency(row.frequency);
    setNextRunDate(row.next_run_date || today);
    setPartyId(row.party_id || '');
    setPayMethod((row.pay_method || 'bank') as 'cash' | 'bank' | 'credit');
    setExpenseItem(row.expense_item || '');
    setAmount(row.amount ? String(row.amount) : '');
    setMemo(row.memo || '');
    setLines(parsedLines);
    setPickerItemId(ctx.items[0]?.id || '');
    setSheetOpen(true);
  };

  const addPickerLine = () => {
    const it = ctx.items.find((x) => x.id === (pickerItemId || ctx.items[0]?.id));
    if (!it) return;
    const unitPrice = kind === 'purchase' ? Number(it.cost || it.price || 0) : Number(it.price || 0);
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.itemId === it.id);
      if (idx >= 0) {
        return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + 1 } : l));
      }
      return [...prev, { itemId: it.id, name: it.name, qty: 1, price: unitPrice }];
    });
  };

  const linesTotal = useMemo(() => {
    return lines.reduce((s, l) => s + Number(l.qty || 0) * Number(l.price || 0), 0);
  }, [lines]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      ctx.notify('يرجى إدخال عنوان للعملية المتكررة', 'err');
      return;
    }
    if (kind === 'expense' && Number(amount) <= 0) {
      ctx.notify('يرجى إدخال مبلغ صحيح للمصروف المتكرر', 'err');
      return;
    }
    if (kind !== 'expense' && lines.length === 0) {
      ctx.notify('أضف صنفاً واحداً على الأقل للفاتورة المتكررة', 'err');
      return;
    }

    const body =
      kind === 'expense'
        ? {
            title: title.trim(),
            kind,
            frequency,
            nextRunDate,
            source: 'cashbox',
            expenseItem: expenseItem.trim() || title.trim(),
            amount: Number(amount),
            payMethod,
            memo: memo.trim() || title.trim(),
          }
        : {
            title: title.trim(),
            kind,
            frequency,
            nextRunDate,
            partyId: partyId || null,
            payMethod,
            amount: linesTotal,
            memo: memo.trim() || title.trim(),
            lines: lines.map((l) => ({ itemId: l.itemId, name: l.name, qty: l.qty, price: l.price, discount: 0 })),
          };

    try {
      setBusyId('saving');
      if (editingId) {
        await apiFetch(`/api/recurring/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(body),
        });
        ctx.notify('تم تحديث القالب المتكرر بنجاح', 'ok');
      } else {
        await apiFetch('/api/recurring', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        ctx.notify('تمت جدولة العملية المتكررة بنجاح', 'ok');
      }
      setSheetOpen(false);
      await loadTemplates();
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ القالب المتكرر', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleRunNow = async (tpl: RecurringTemplateRow) => {
    setBusyId(tpl.id);
    try {
      const res = await apiFetch<{ doc?: { code?: string } }>(`/api/recurring/${tpl.id}/run`, { method: 'POST' });
      ctx.notify(`تم توليد وترحيل المستند (${res.doc?.code || ''}) وتحديث الموعد القادم`, 'ok');
      await Promise.all([loadTemplates(), ctx.refreshAll()]);
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تنفيذ العملية الآن', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (tpl: RecurringTemplateRow) => {
    setBusyId(tpl.id);
    try {
      await apiFetch(`/api/recurring/${tpl.id}`, {
        method: 'PUT',
        body: JSON.stringify({ active: tpl.active ? 0 : 1 }),
      });
      ctx.notify(tpl.active ? 'تم إيقاف القالب مؤقتاً' : 'تم إعادة تفعيل القالب', 'ok');
      await loadTemplates();
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تحديث الحالة', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleProcessDue = async () => {
    setProcessingDue(true);
    try {
      const res = await apiFetch<{ executed: number }>('/api/recurring/process-due', { method: 'POST' });
      if (res.executed > 0) {
        ctx.notify(`تم تنفيذ وترحيل ${res.executed} عملية مستحقة بنجاح`, 'ok');
        await Promise.all([loadTemplates(), ctx.refreshAll()]);
      } else {
        ctx.notify('لا توجد عمليات متكررة مستحقة للتنفيذ اليوم', 'warn');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر معالجة المستحقات', 'err');
    } finally {
      setProcessingDue(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      await apiFetch(`/api/recurring/${deleteTarget.id}`, { method: 'DELETE' });
      ctx.notify('تم حذف القالب المتكرر', 'ok');
      setDeleteTarget(null);
      await loadTemplates();
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر الحذف', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const activeCount = templates.filter((t) => t.active === 1).length;
  const dueCount = templates.filter((t) => t.active === 1 && t.next_run_date <= today).length;
  const filtered = templates.filter((t) => kindFilter === 'all' || t.kind === kindFilter);

  const partyOptions = ctx.parties.filter((p) => (kind === 'purchase' ? p.type === 'supplier' : p.type === 'customer'));

  return (
    <div className="space-y-3">
      <ScreenHeader
        code="ORV-147"
        lang={ctx.lang}
        title="الفواتير والمصروفات المتكررة"
        subtitle="جدولة الإيجارات والفواتير الدورية وتوليدها تلقائياً عند الاستحقاق"
        actions={
          <div className="flex flex-wrap items-center gap-2 w-full">
            {canAdd && (
              <button type="button" onClick={openNewForm} className={`${btnPrimary} flex-1 text-xs`}>
                <Plus className="w-4 h-4" />
                <span>جدولة جديدة</span>
              </button>
            )}
            {canPost && (
              <button
                type="button"
                disabled={processingDue}
                onClick={handleProcessDue}
                className={`${btnEmerald} flex-1 text-xs`}
              >
                <Zap className="w-4 h-4" />
                <span>{processingDue ? 'جاري التنفيذ...' : `تنفيذ المستحق (${dueCount})`}</span>
              </button>
            )}
          </div>
        }
      />

      {/* Summary Strip */}
      <div className="grid grid-cols-3 gap-2">
        <div className={`${cardCls} p-2.5 text-center`}>
          <div className="text-[11px] text-[var(--text-muted)]">الإجمالي</div>
          <div className="text-[17px] font-bold tabular-nums text-[var(--text)]">{formatInt(templates.length)}</div>
        </div>
        <div className={`${cardCls} p-2.5 text-center`}>
          <div className="text-[11px] text-[var(--text-muted)]">النشطة</div>
          <div className="text-[17px] font-bold tabular-nums text-[var(--income)]">{formatInt(activeCount)}</div>
        </div>
        <div className={`${cardCls} p-2.5 text-center`}>
          <div className="text-[11px] text-[var(--text-muted)]">مستحقة اليوم</div>
          <div className={`text-[17px] font-bold tabular-nums ${dueCount > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>
            {formatInt(dueCount)}
          </div>
        </div>
      </div>

      <SectionTabs
        tabs={[
          { id: 'all', label: 'الكل', count: templates.length },
          { id: 'expense', label: 'مصروفات', count: templates.filter((t) => t.kind === 'expense').length },
          { id: 'sale', label: 'مبيعات', count: templates.filter((t) => t.kind === 'sale').length },
          { id: 'purchase', label: 'مشتريات', count: templates.filter((t) => t.kind === 'purchase').length },
        ]}
        activeId={kindFilter}
        onSelect={(id) => setKindFilter(id as typeof kindFilter)}
      />

      {loading ? (
        <div className={`${cardCls} p-5 text-center text-xs text-[var(--text-muted)]`}>جاري تحميل الجداول المتكررة...</div>
      ) : filtered.length === 0 ? (
        <EmptyState
          text="لا توجد عمليات متكررة في هذا التصنيف — يمكنك جدولة إيجار شهري أو فاتورة توريد دورية بضغطة واحدة."
          action={
            canAdd ? (
              <button type="button" onClick={openNewForm} className={btnPrimary}>
                <Plus className="w-4 h-4" />
                <span>إضافة عملية متكررة</span>
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {filtered.map((tpl) => {
            let parsedLines: TemplateLine[] = [];
            try {
              const p = JSON.parse(tpl.lines_json || '[]');
              if (Array.isArray(p)) parsedLines = p as TemplateLine[];
            } catch {
              parsedLines = [];
            }
            const estAmount =
              tpl.kind === 'expense'
                ? Number(tpl.amount || 0)
                : Number(tpl.amount || 0) || parsedLines.reduce((s, l) => s + Number(l.qty || 0) * Number(l.price || 0), 0);
            const linkedParty = tpl.party_id ? ctx.parties.find((p) => p.id === tpl.party_id) : null;
            const isDue = tpl.active === 1 && tpl.next_run_date <= today;

            return (
              <div key={tpl.id} className={`${cardCls} p-3 space-y-2.5 ${tpl.active ? '' : 'opacity-75'}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <CalendarClock className="w-4 h-4 text-[var(--brand)] shrink-0" />
                      <span className="text-[14px] font-bold text-[var(--text)]">{tpl.title}</span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap items-center gap-1.5">
                      <span>{KIND_LABELS[tpl.kind]}</span>
                      <span>·</span>
                      <span>{FREQ_LABELS[tpl.frequency]}</span>
                      {linkedParty && (
                        <>
                          <span>·</span>
                          <span>{linkedParty.shop_name || linkedParty.name}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="text-end shrink-0 space-y-1">
                    <div className="text-[14px] font-bold tabular-nums text-[var(--brand)]">
                      {formatMoney(estAmount, currency, ctx.lang)}
                    </div>
                    <Chip
                      tone={!tpl.active ? 'neutral' : isDue ? 'warning' : 'income'}
                      label={!tpl.active ? 'متوقف' : isDue ? 'مستحق الآن' : 'نشط'}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border)]">
                  <span>التشغيل القادم: {formatDateAr(tpl.next_run_date, ctx.lang)}</span>
                  <span>مرات التنفيذ: {formatInt(tpl.run_count)}</span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {canPost && (
                    <button
                      type="button"
                      disabled={busyId === tpl.id}
                      onClick={() => handleRunNow(tpl)}
                      className={`${btnPrimary} flex-1 min-h-[48px] text-xs`}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>تشغيل الآن</span>
                    </button>
                  )}
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        disabled={busyId === tpl.id}
                        onClick={() => handleToggleActive(tpl)}
                        className={`${btnSecondary} min-h-[48px] text-xs`}
                      >
                        {tpl.active ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        <span>{tpl.active ? 'إيقاف' : 'تفعيل'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditForm(tpl)}
                        className={`${btnSecondary} min-h-[48px] text-xs`}
                      >
                        تعديل
                      </button>
                    </>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      aria-label="حذف القالب المتكرر"
                      onClick={() => setDeleteTarget(tpl)}
                      className={`${btnDanger} min-h-[48px] px-3`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Sheet */}
      <BottomSheet
        open={sheetOpen}
        title={editingId ? 'تعديل العملية المتكررة' : 'إضافة فاتورة أو مصروف متكرر'}
        subtitle="سيتم توليد المستند آلياً مع الترحيل المحاسبي الكامل عند الاستحقاق"
        onClose={() => setSheetOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-3">
          <label className="block space-y-1 text-xs">
            <span className="font-semibold text-[var(--text-muted)]">عنوان الجدولة</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: إيجار المعرض الشهري / توريد أسبوعي"
              className={inputCls}
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[var(--text-muted)]">النوع</span>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as RecurringTemplateKind)}
                className={inputCls}
              >
                <option value="expense">مصروف متكرر</option>
                <option value="sale">فاتورة مبيعات</option>
                <option value="purchase">فاتورة مشتريات</option>
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[var(--text-muted)]">التكرار</span>
              <select
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as RecurringFrequency)}
                className={inputCls}
              >
                <option value="daily">يومياً</option>
                <option value="weekly">أسبوعياً</option>
                <option value="monthly">شهرياً</option>
                <option value="yearly">سنوياً</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[var(--text-muted)]">تاريخ التشغيل القادم</span>
              <input
                type="date"
                dir="ltr"
                value={nextRunDate}
                onChange={(e) => setNextRunDate(e.target.value)}
                className={inputCls}
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[var(--text-muted)]">طريقة الدفع</span>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as 'cash' | 'bank' | 'credit')}
                className={inputCls}
              >
                <option value="bank">تحويل بنكي</option>
                <option value="cash">نقدي (الصندوق)</option>
                {kind !== 'expense' && <option value="credit">آجل على الحساب</option>}
              </select>
            </label>
          </div>

          {kind === 'expense' ? (
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-[var(--text-muted)]">بند المصروف</span>
                <input
                  type="text"
                  value={expenseItem}
                  onChange={(e) => setExpenseItem(e.target.value)}
                  placeholder="إيجار / إنترنت / كهرباء"
                  className={inputCls}
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-[var(--text-muted)]">المبلغ ({currency})</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  dir="ltr"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className={inputCls}
                />
              </label>
            </div>
          ) : (
            <div className="space-y-2.5 pt-1 border-t border-[var(--border)]">
              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-[var(--text-muted)]">
                  {kind === 'purchase' ? 'المورد' : 'العميل'}
                </span>
                <select value={partyId} onChange={(e) => setPartyId(e.target.value)} className={inputCls}>
                  <option value="">{kind === 'purchase' ? 'مورد نقدي' : 'عميل نقدي'}</option>
                  {partyOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-end gap-2">
                <label className="flex-1 space-y-1 text-xs">
                  <span className="font-semibold text-[var(--text-muted)]">إضافة صنف</span>
                  <select
                    value={pickerItemId || ctx.items[0]?.id || ''}
                    onChange={(e) => setPickerItemId(e.target.value)}
                    className={inputCls}
                  >
                    {ctx.items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name} ({formatMoney(kind === 'purchase' ? it.cost : it.price, currency, ctx.lang)})
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" onClick={addPickerLine} className={btnSecondary}>
                  <Plus className="w-4 h-4 text-[var(--brand)]" />
                  <span>إضافة</span>
                </button>
              </div>

              {lines.length > 0 && (
                <div className="space-y-1.5">
                  {lines.map((l, idx) => (
                    <div
                      key={l.itemId}
                      className="rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-semibold text-[var(--text)] truncate flex-1">{l.name}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="number"
                          min="1"
                          dir="ltr"
                          value={l.qty}
                          onChange={(e) => {
                            const q = Math.max(1, Number(e.target.value || 1));
                            setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, qty: q } : x)));
                          }}
                          className="w-16 min-h-[48px] rounded-[var(--r-xs)] border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-center tabular-nums"
                        />
                        <span className="tabular-nums font-bold text-[var(--brand)]">
                          {formatMoney(l.qty * l.price, currency, ctx.lang)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="min-w-[48px] min-h-[48px] inline-flex items-center justify-center text-[var(--expense)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  <div className="flex justify-between text-xs font-bold pt-1">
                    <span>الإجمالي المتكرر</span>
                    <span className="text-[var(--brand)]">{formatMoney(linesTotal, currency, ctx.lang)}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          <label className="block space-y-1 text-xs">
            <span className="font-semibold text-[var(--text-muted)]">ملاحظة / بيان المستند</span>
            <input
              type="text"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="بيان اختياري يظهر في الفاتورة والقيد"
              className={inputCls}
            />
          </label>

          <button type="submit" disabled={busyId === 'saving'} className={`${btnPrimary} w-full`}>
            <span>{busyId === 'saving' ? 'جاري الحفظ...' : editingId ? 'حفظ التعديلات' : 'حفظ الجدولة المتكررة'}</span>
          </button>
        </form>
      </BottomSheet>

      <ConfirmSheet
        open={Boolean(deleteTarget)}
        title="حذف القالب المتكرر"
        message={`هل تريد حذف الجدولة المتكررة "${deleteTarget?.title || ''}"؟ لن تتأثر المستندات التي صدرت سابقاً.`}
        confirmLabel="حذف"
        tone="danger"
        busy={Boolean(deleteTarget && busyId === deleteTarget.id)}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
