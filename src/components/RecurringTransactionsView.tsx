import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import { formatDateAr, formatInt, formatMoney, getLocalToday } from '../lib/i18n';
import type { RecurringFrequency, RecurringTemplateKind, RecurringTemplateRow } from '../shared/types';
import {
  BottomSheet,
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
  listGroupCls,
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
  const [loadError, setLoadError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [processingDue, setProcessingDue] = useState(false);
  const [kindFilter, setKindFilter] = useState<'all' | RecurringTemplateKind>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'due' | 'paused'>('all');
  const [recSearch, setRecSearch] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RecurringTemplateRow | null>(null);

  const today = getLocalToday();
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
  const [endDate, setEndDate] = useState('');
  const [autoPost, setAutoPost] = useState(true);
  const [partyId, setPartyId] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'bank' | 'credit'>('bank');
  const [expenseItem, setExpenseItem] = useState('');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState<TemplateLine[]>([]);
  const [pickerItemId, setPickerItemId] = useState('');

  const activeItems = useMemo(() => ctx.items.filter((it) => it.active !== 0), [ctx.items]);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await apiFetch<{ templates: RecurringTemplateRow[] }>('/api/recurring');
      setTemplates(res.templates || []);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تحميل العمليات المتكررة';
      setLoadError(msg);
      ctx.notify(msg, 'err');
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
    setEndDate('');
    setAutoPost(true);
    if (p.prefillPayMethod && ['cash', 'bank', 'credit'].includes(p.prefillPayMethod)) {
      const pm = p.prefillPayMethod as 'cash' | 'bank' | 'credit';
      setPayMethod(pk === 'expense' && pm === 'credit' ? 'bank' : pm);
    } else {
      setPayMethod('bank');
    }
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
    setPickerItemId(activeItems[0]?.id || '');
    setSheetOpen(true);
  }, [ctx.screenParam, today, activeItems]);

  const openNewForm = () => {
    setEditingId(null);
    setTitle('');
    setKind('expense');
    setFrequency('monthly');
    setNextRunDate(today);
    setEndDate('');
    setAutoPost(true);
    setPartyId('');
    setPayMethod('bank');
    setExpenseItem('');
    setAmount('');
    setMemo('');
    setLines([]);
    setPickerItemId(activeItems[0]?.id || '');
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
    setEndDate(row.end_date || '');
    setAutoPost(row.auto_post !== 0);
    setPartyId(row.party_id || '');
    setPayMethod((row.pay_method || 'bank') as 'cash' | 'bank' | 'credit');
    setExpenseItem(row.expense_item || '');
    setAmount(row.amount ? String(row.amount) : '');
    setMemo(row.memo || '');
    setLines(parsedLines);
    setPickerItemId(activeItems[0]?.id || '');
    setSheetOpen(true);
  };

  const addPickerLine = () => {
    const it = activeItems.find((x) => x.id === (pickerItemId || activeItems[0]?.id));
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
    if (!nextRunDate) {
      ctx.notify('يرجى تحديد تاريخ التشغيل القادم', 'err');
      return;
    }
    if (endDate && endDate < nextRunDate) {
      ctx.notify('تاريخ الانتهاء يجب أن يكون مساوياً أو بعد تاريخ التشغيل القادم', 'err');
      return;
    }
    if (kind === 'expense' && Number(amount) <= 0) {
      ctx.notify('يرجى إدخال مبلغ صحيح للمصروف المتكرر', 'err');
      return;
    }
    if (kind !== 'expense') {
      if (payMethod === 'credit' && !partyId) {
        ctx.notify(kind === 'purchase' ? 'الشراء الآجل يتطلب تحديد المورد' : 'البيع الآجل يتطلب تحديد العميل', 'err');
        return;
      }
      if (lines.length === 0) {
        ctx.notify('أضف صنفاً واحداً على الأقل للفاتورة المتكررة', 'err');
        return;
      }
    }

    const body =
      kind === 'expense'
        ? {
            title: title.trim(),
            kind,
            frequency,
            nextRunDate,
            endDate: endDate || '',
            autoPost,
            source: payMethod === 'bank' ? 'bank' : 'cashbox',
            expenseItem: expenseItem.trim() || title.trim(),
            amount: Number(amount),
            payMethod: payMethod === 'credit' ? 'cash' : payMethod,
            memo: memo.trim() || title.trim(),
          }
        : {
            title: title.trim(),
            kind,
            frequency,
            nextRunDate,
            endDate: endDate || '',
            autoPost,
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
      const res = await apiFetch<{
        dueCount?: number;
        executed: number | Array<{ templateId: string; title: string; docId: string; code: string }>;
        errors?: Array<{ templateId: string; title: string; error: string }>;
      }>('/api/recurring/process-due', { method: 'POST' });
      const executedCount = Array.isArray(res.executed) ? res.executed.length : Number(res.executed || 0);
      const errorsCount = Array.isArray(res.errors) ? res.errors.length : 0;
      if (executedCount > 0) {
        ctx.notify(
          errorsCount > 0
            ? `تم تنفيذ ${executedCount} عملية مستحقة وتعذّر ${errorsCount} عملية`
            : `تم تنفيذ وترحيل ${executedCount} عملية مستحقة بنجاح`,
          errorsCount > 0 ? 'warn' : 'ok',
        );
        await Promise.all([loadTemplates(), ctx.refreshAll()]);
      } else if (errorsCount > 0 && res.errors) {
        ctx.notify(`تعذر تنفيذ (${res.errors[0].title}): ${res.errors[0].error}`, 'err');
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
  const dueCount = templates.filter((t) => t.active === 1 && t.next_run_date <= today && (!t.end_date || t.end_date >= today)).length;
  const qRec = recSearch.trim().toLowerCase();
  const filtered = templates.filter((t) => {
    if (kindFilter !== 'all' && t.kind !== kindFilter) return false;
    const isDue = t.active === 1 && t.next_run_date <= today;
    if (statusFilter === 'active' && t.active !== 1) return false;
    if (statusFilter === 'paused' && t.active !== 0) return false;
    if (statusFilter === 'due' && !isDue) return false;
    if (qRec) {
      const linkedParty = t.party_id ? ctx.parties.find((p) => p.id === t.party_id) : null;
      const haystack = `${t.title} ${t.expense_item || ''} ${t.memo || ''} ${linkedParty?.name || ''} ${linkedParty?.shop_name || ''}`.toLowerCase();
      if (!haystack.includes(qRec)) return false;
    }
    return true;
  });

  const partyOptions = ctx.parties.filter(
    (p) => p.active !== 0 && (kind === 'purchase' ? p.type === 'supplier' : p.type === 'customer'),
  );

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
      <div className={`${cardCls} grid grid-cols-3 divide-x divide-[var(--border)] text-center py-2.5 px-1`}>
        <div className="px-1.5">
          <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">الإجمالي</div>
          <div className="text-[17px] font-extrabold tabular-nums text-[var(--text)] mt-0.5">{formatInt(templates.length)}</div>
        </div>
        <div className="px-1.5">
          <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">النشطة</div>
          <div className="text-[17px] font-extrabold tabular-nums text-[var(--income)] mt-0.5">{formatInt(activeCount)}</div>
        </div>
        <div className="px-1.5">
          <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">مستحقة اليوم</div>
          <div className={`text-[17px] font-extrabold tabular-nums mt-0.5 ${dueCount > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>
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

      <div className={`${cardCls} p-3 space-y-2 no-print`}>
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
          <input
            type="text"
            value={recSearch}
            onChange={(e) => setRecSearch(e.target.value)}
            placeholder="بحث بالعنوان، البند، العميل أو المورد..."
            className={`${inputCls} ps-9 ${recSearch ? 'pe-10' : ''}`}
          />
          {recSearch && (
            <button
              type="button"
              aria-label="مسح البحث"
              onClick={() => setRecSearch('')}
              className="w-9 h-9 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'all' as const, label: 'جميع الحالات' },
            { id: 'active' as const, label: 'نشط' },
            { id: 'due' as const, label: 'مستحق الآن' },
            { id: 'paused' as const, label: 'متوقف' },
          ].map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setStatusFilter(st.id)}
              className={`px-2.5 py-1 rounded-[var(--r-chip)] text-[11.5px] font-bold cursor-pointer ${
                statusFilter === st.id
                  ? 'orvex-pri-grad text-[var(--onpri)]'
                  : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--border)]'
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className={`${cardCls} p-5 text-center text-[14px] font-medium text-[var(--text-muted)]`}>جاري تحميل الجداول المتكررة...</div>
      ) : loadError ? (
        <div className={`${cardCls} p-5 text-center space-y-2.5`}>
          <div className="text-[14px] font-semibold text-[var(--expense)]">{loadError}</div>
          <button type="button" onClick={loadTemplates} className={btnSecondary}>
            <RefreshCw className="w-4 h-4" />
            <span>إعادة المحاولة</span>
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          text={
            templates.length === 0
              ? 'لا توجد عمليات متكررة في هذا التصنيف — يمكنك جدولة إيجار شهري أو فاتورة توريد دورية بضغطة واحدة.'
              : 'لا توجد نتائج مطابقة للبحث أو التصفية الحالية.'
          }
          action={
            canAdd && templates.length === 0 ? (
              <button type="button" onClick={openNewForm} className={btnPrimary}>
                <Plus className="w-4 h-4" />
                <span>إضافة عملية متكررة</span>
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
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
            const isRowBusy = busyId === tpl.id;

            return (
              <div key={tpl.id} className={`px-3.5 py-3 space-y-2 ${tpl.active ? '' : 'opacity-75'}`}>
                <div className="flex items-center justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <CalendarClock className="w-4 h-4 text-[var(--brand)] shrink-0" />
                      <span className="text-[15.5px] font-bold text-[var(--text)] truncate">{tpl.title}</span>
                      <span className={`text-[12px] font-bold shrink-0 ${!tpl.active ? 'text-[var(--text-muted)]' : isDue ? 'text-[var(--warning)]' : 'text-[var(--income)]'}`}>
                        · {!tpl.active ? 'متوقف' : isDue ? 'مستحق الآن' : 'نشط'}
                      </span>
                    </div>
                    <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 truncate">
                      {KIND_LABELS[tpl.kind]} · {FREQ_LABELS[tpl.frequency]}
                      {linkedParty ? ` · ${linkedParty.shop_name || linkedParty.name}` : ''}
                      {' · '}القادم {formatDateAr(tpl.next_run_date, ctx.lang)} ({formatInt(tpl.run_count)} مرة)
                      {tpl.end_date ? ` · ينتهي ${formatDateAr(tpl.end_date, ctx.lang)}` : ''}
                      {tpl.kind !== 'expense' ? (tpl.auto_post ? ' · ترحيل آلي' : ' · مسودة آلية') : ''}
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className="text-[15.5px] font-extrabold tabular-nums text-[var(--brand)]">
                      {formatMoney(estAmount, currency, ctx.lang)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {canPost && (
                    <button
                      type="button"
                      disabled={isRowBusy}
                      onClick={() => handleRunNow(tpl)}
                      className={`${btnPrimary} flex-1 min-h-[40px] px-2.5 text-[12.5px] whitespace-nowrap`}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isRowBusy ? 'animate-spin' : ''}`} />
                      <span>{isRowBusy ? 'جاري التنفيذ...' : 'تشغيل الآن'}</span>
                    </button>
                  )}
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() => handleToggleActive(tpl)}
                        className={`${btnSecondary} min-h-[40px] px-2.5 text-[12.5px] whitespace-nowrap`}
                      >
                        {tpl.active ? <Pause className="w-3.5 h-3.5 shrink-0" /> : <Play className="w-3.5 h-3.5 shrink-0" />}
                        <span>{tpl.active ? 'إيقاف' : 'تفعيل'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() => openEditForm(tpl)}
                        className={`${btnSecondary} min-h-[40px] px-2.5 text-[12.5px] whitespace-nowrap`}
                      >
                        تعديل
                      </button>
                    </>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      disabled={isRowBusy}
                      aria-label="حذف القالب المتكرر"
                      onClick={() => setDeleteTarget(tpl)}
                      className={`${btnDanger} min-h-[40px] px-2.5 shrink-0`}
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
        subtitle="سيتم توليد المستند آلياً عند التشغيل اليدوي أو عند معالجة المستحقات"
        onClose={() => busyId !== 'saving' && setSheetOpen(false)}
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
                disabled={Boolean(editingId)}
                onChange={(e) => {
                  const nextK = e.target.value as RecurringTemplateKind;
                  setKind(nextK);
                  setPartyId('');
                  if (nextK === 'expense' && payMethod === 'credit') setPayMethod('bank');
                }}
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
                <option value="quarterly">ربع سنوياً</option>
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
              <span className="font-semibold text-[var(--text-muted)]">تاريخ الانتهاء (اختياري)</span>
              <input
                type="date"
                dir="ltr"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className={inputCls}
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2 items-end">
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

            {kind !== 'expense' && (
              <label className="flex items-center gap-2 min-h-[44px] px-3 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] text-xs font-semibold text-[var(--text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoPost}
                  onChange={(e) => setAutoPost(e.target.checked)}
                  className="w-4 h-4 accent-[var(--brand)]"
                />
                <span>ترحيل فوري عند الاستحقاق</span>
              </label>
            )}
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
                  {kind === 'purchase' ? 'المورد' : 'العميل'} {payMethod === 'credit' ? '(إلزامي للآجل)' : ''}
                </span>
                <select value={partyId} onChange={(e) => setPartyId(e.target.value)} className={inputCls}>
                  <option value="">{kind === 'purchase' ? 'مورد نقدي' : 'بدون عميل'}</option>
                  {partyOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.shop_name || p.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-end gap-2">
                <label className="flex-1 space-y-1 text-xs">
                  <span className="font-semibold text-[var(--text-muted)]">إضافة صنف</span>
                  <select
                    value={pickerItemId || activeItems[0]?.id || ''}
                    onChange={(e) => setPickerItemId(e.target.value)}
                    className={inputCls}
                  >
                    {activeItems.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name} ({formatMoney(kind === 'purchase' ? it.cost : it.price, currency, ctx.lang)})
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" onClick={addPickerLine} disabled={activeItems.length === 0} className={btnSecondary}>
                  <Plus className="w-4 h-4 text-[var(--brand)]" />
                  <span>إضافة</span>
                </button>
              </div>

              {lines.length > 0 && (
                <div className="space-y-1.5">
                  {lines.map((l, idx) => (
                    <div
                      key={l.itemId}
                      className="rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--text)] truncate flex-1">{l.name}</span>
                        <span className="tabular-nums font-bold text-[var(--brand)] shrink-0">
                          {formatMoney(l.qty * l.price, currency, ctx.lang)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1.5">
                        <label className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                          <span>الكمية</span>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            dir="ltr"
                            value={l.qty}
                            onChange={(e) => {
                              const q = Math.max(1, Number(e.target.value || 1));
                              setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, qty: q } : x)));
                            }}
                            className="w-16 min-h-[38px] rounded-[var(--r-xs)] border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-center tabular-nums"
                          />
                        </label>
                        <label className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                          <span>السعر</span>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            dir="ltr"
                            value={l.price}
                            onChange={(e) => {
                              const pr = Math.max(0, Number(e.target.value || 0));
                              setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, price: pr } : x)));
                            }}
                            className="w-24 min-h-[38px] rounded-[var(--r-xs)] border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-center tabular-nums"
                          />
                        </label>
                        <button
                          type="button"
                          aria-label="حذف البند"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center text-[var(--expense)] cursor-pointer"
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

