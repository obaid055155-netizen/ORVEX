import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  Barcode,
  Boxes,
  CheckCircle2,
  ChevronLeft,
  ClipboardCheck,
  Download,
  FileBarChart2,
  FileSpreadsheet,
  FolderTree,
  History,
  PackagePlus,
  RotateCcw,
  Tag,
  TrendingUp,
  Upload,
  Warehouse,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import {
  downloadInventoryImportTemplateXLSX,
  parseInventorySpreadsheetFile,
  type ParsedInventoryImportRow,
} from '../lib/exportPdfExcel';
import { formatDateAr, formatMoney, formatNum } from '../lib/i18n';
import {
  BottomSheet,
  btnEmerald,
  btnPrimary,
  btnSecondary,
  cardCls,
  inputCls,
  listGroupCls,
} from './UiPrimitives';

export async function compressProductImageFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر قراءة الصورة المختارة.'));
      el.src = objectUrl;
    });
    const maxDim = 480;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round((img.width || maxDim) * scale));
    const h = Math.max(1, Math.round((img.height || maxDim) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذر معالجة الصورة.');
    ctx.drawImage(img, 0, 0, w, h);
    let dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    if (dataUrl.length > 420_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.58);
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface InventoryMenuHubProps {
  ctx: AppCtx;
  isSoloSingleWarehouse: boolean;
  canSeeCost: boolean;
  totalStockValue: number;
  curr: string;
  lowStockCount: number;
  expiringCount: number;
  onOpenProductsList: () => void;
  onOpenAddProduct: () => void;
  onOpenBulkPrices: () => void;
  onOpenExcelImport: () => void;
  onOpenExport: () => void;
}

export function InventoryMenuHub({
  ctx,
  isSoloSingleWarehouse,
  canSeeCost,
  totalStockValue,
  curr,
  lowStockCount,
  expiringCount,
  onOpenProductsList,
  onOpenAddProduct,
  onOpenBulkPrices,
  onOpenExcelImport,
  onOpenExport,
}: InventoryMenuHubProps) {
  const canEditItems = ctx.can('ORV-043', 'edit');
  const canAddItems = ctx.can('ORV-043', 'add');

  const menuItemCls =
    'w-full px-3.5 py-3.5 min-h-[58px] flex items-center justify-between gap-3 text-start bg-[var(--card)] hover:bg-[var(--surface-2)]/60 active:scale-[0.99] transition-all cursor-pointer';

  const sections: Array<{
    title: string;
    items: Array<{
      key: string;
      label: string;
      sub?: string;
      badge?: string;
      badgeTone?: 'er' | 'wa' | 'pri';
      icon: typeof ClipboardCheck;
      show: boolean;
      onClick: () => void;
    }>;
  }> = [
    {
      title: 'العمليات الأساسية',
      items: [
        {
          key: 'products-list',
          label: 'المنتجات',
          sub: `${ctx.items.length} منتج مسجل · بحث وباركود`,
          icon: Boxes,
          show: true,
          onClick: onOpenProductsList,
        },
        {
          key: 'stocktake',
          label: 'الجرد',
          sub: 'مطابقة كمية البرنامج مع الفعلية',
          icon: ClipboardCheck,
          show: ctx.can('ORV-052', 'view'),
          onClick: () => ctx.go('ORV-052'),
        },
        {
          key: 'cats-units',
          label: 'التصنيفات والوحدات',
          sub: `${ctx.categories.length} تصنيف · ${ctx.units.length} وحدة`,
          icon: FolderTree,
          show: ctx.can('ORV-045', 'view'),
          onClick: () => ctx.go('ORV-045'),
        },
      ],
    },
    {
      title: 'الأدوات السريعة',
      items: [
        {
          key: 'bulk-prices',
          label: 'تعديل الأسعار الجماعي',
          sub: 'زيادة أو تخفيض مع معاينة وتراجع',
          icon: Tag,
          show: canEditItems,
          onClick: onOpenBulkPrices,
        },
        {
          key: 'excel-import',
          label: 'استيراد Excel',
          sub: 'نموذج جاهز ومعاينة وكشف المكرر',
          icon: FileSpreadsheet,
          show: canAddItems,
          onClick: onOpenExcelImport,
        },
        {
          key: 'barcode-print',
          label: 'طباعة الباركود',
          sub: 'إنشاء وطباعة ملصقات الأسعار',
          icon: Barcode,
          show: ctx.can('ORV-047', 'view'),
          onClick: () => ctx.go('ORV-047'),
        },
        {
          key: 'export',
          label: 'تصدير PDF / Excel',
          sub: 'تنزيل قائمة المنتجات الحالية',
          icon: Download,
          show: true,
          onClick: onOpenExport,
        },
      ],
    },
    {
      title: 'المتابعة والتقارير',
      items: [
        {
          key: 'low-stock',
          label: 'نواقص المخزون',
          sub: 'أصناف تحتاج إعادة توفير',
          badge: lowStockCount > 0 ? String(lowStockCount) : undefined,
          badgeTone: 'er' as const,
          icon: AlertTriangle,
          show: ctx.can('ORV-049', 'view'),
          onClick: () => ctx.go('ORV-049'),
        },
        {
          key: 'damaged',
          label: 'عزل التالف والمنتهي',
          sub: expiringCount > 0 ? `${expiringCount} قريب الانتهاء أو منتهي` : 'عزل الكميات غير الصالحة للبيع',
          badge: expiringCount > 0 ? String(expiringCount) : undefined,
          badgeTone: 'wa' as const,
          icon: Archive,
          show: ctx.can('ORV-050', 'view'),
          onClick: () => ctx.go('ORV-050'),
        },
        {
          key: 'moves',
          label: 'حركة المنتج',
          sub: 'من نفّذ الحركة ومتى والسبب',
          icon: History,
          show: ctx.can('ORV-044', 'view'),
          onClick: () => ctx.go('ORV-044'),
        },
        {
          key: 'valuation',
          label: 'تقييم المخزون',
          sub: 'القيمة بالتكلفة المرجحة',
          icon: TrendingUp,
          show: ctx.can('ORV-051', 'view'),
          onClick: () => ctx.go('ORV-051'),
        },
        {
          key: 'reports',
          label: 'تقارير المخزون والجرد',
          sub: 'ملخص الأرصدة والتقييم والتدقيق',
          icon: FileBarChart2,
          show: ctx.can('ORV-102', 'view'),
          onClick: () => ctx.go('ORV-102'),
        },
      ],
    },
    {
      title: 'المستودعات والتحويلات',
      items: [
        {
          key: 'warehouses',
          label: 'المخازن والمستودعات',
          sub: `${ctx.warehouses.length} مستودع`,
          icon: Warehouse,
          show: !isSoloSingleWarehouse && ctx.can('ORV-046', 'view'),
          onClick: () => ctx.go('ORV-046'),
        },
        {
          key: 'transfers',
          label: 'التحويل بين المستودعات',
          sub: 'نقل كميات بين المخازن',
          icon: ArrowLeftRight,
          show: !isSoloSingleWarehouse && ctx.can('ORV-048', 'view'),
          onClick: () => ctx.go('ORV-048'),
        },
      ],
    },
  ];

  return (
    <div className="space-y-3.5" dir="rtl">
      {/* Unified KPI summary */}
      <div className={`${cardCls} grid ${canSeeCost ? 'grid-cols-3' : 'grid-cols-2'} divide-x divide-[var(--border)] text-center py-3 px-1`}>
        <div className="px-1.5">
          <div className="text-[12.5px] font-bold text-[var(--text-muted)]">المنتجات</div>
          <div className="text-[18px] font-extrabold tabular-nums text-[var(--text)] mt-0.5">{ctx.items.length}</div>
        </div>
        {canSeeCost && (
          <div className="px-1.5">
            <div className="text-[12.5px] font-bold text-[var(--text-muted)]">التقييم</div>
            <div className="text-[15.5px] font-extrabold tabular-nums text-[var(--brand)] mt-0.5 truncate amt">
              {formatMoney(totalStockValue, curr, ctx.lang)}
            </div>
          </div>
        )}
        <div className="px-1.5">
          <div className="text-[12.5px] font-bold text-[var(--text-muted)]">ناقص / منتهي</div>
          <div className={`text-[18px] font-extrabold tabular-nums mt-0.5 ${lowStockCount + expiringCount > 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
            {lowStockCount}
            {expiringCount > 0 ? ` / ${expiringCount}` : ''}
          </div>
        </div>
      </div>

      {/* Quick primary actions */}
      <div className={`grid ${canAddItems ? 'grid-cols-2' : 'grid-cols-1'} gap-2.5`}>
        <button
          type="button"
          onClick={onOpenProductsList}
          className={`${btnSecondary} min-h-[54px] justify-center gap-2 text-[14.5px] font-extrabold`}
        >
          <Boxes className="w-5 h-5 text-[var(--pri)]" />
          <span>المنتجات ({ctx.items.length})</span>
        </button>
        {canAddItems && (
          <button
            type="button"
            onClick={onOpenAddProduct}
            className={`${btnPrimary} min-h-[54px] justify-center gap-2 text-[14.5px] font-extrabold`}
          >
            <PackagePlus className="w-5 h-5" />
            <span>إضافة منتج</span>
          </button>
        )}
      </div>

      {/* Grouped in-page menu lists */}
      {sections.map((section) => {
        const visible = section.items.filter((x) => x.show);
        if (visible.length === 0) return null;
        return (
          <div key={section.title} className="space-y-1.5">
            <div className="px-1 text-[13px] font-extrabold text-[var(--text-muted)]">{section.title}</div>
            <div className={`${listGroupCls} divide-y divide-[var(--border)] overflow-hidden`}>
              {visible.map((item) => {
                const Icon = item.icon;
                return (
                  <button key={item.key} type="button" onClick={item.onClick} className={menuItemCls}>
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-10 h-10 rounded-xl bg-[var(--primary-soft)] text-[var(--pri)] inline-flex items-center justify-center shrink-0">
                        <Icon className="w-5 h-5" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[15px] font-extrabold text-[var(--tx)] truncate">{item.label}</div>
                        {item.sub && <div className="text-[12.5px] font-medium text-[var(--mu)] truncate">{item.sub}</div>}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {item.badge && (
                        <span
                          className={`px-2 py-0.5 rounded-lg text-[12px] font-extrabold tabular-nums ${
                            item.badgeTone === 'er'
                              ? 'bg-[var(--error-soft)] text-[var(--er)]'
                              : 'bg-[var(--warning-soft)] text-[var(--wa)]'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                      <ChevronLeft className="w-4 h-4 text-[var(--mu)]" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ==================== BULK PRICE ADJUSTMENT SHEET ====================

interface BulkPricePreviewRow {
  id: string;
  name: string;
  barcode: string;
  oldValue: number;
  newValue: number;
  diff: number;
}

interface BulkPriceBatchRow {
  id: string;
  mode: 'amount' | 'percent';
  direction: 'increase' | 'decrease';
  targetField: 'price' | 'cost';
  amount: number;
  categoryId: string;
  changedCount: number;
  revertedAt: string;
  createdByName: string;
  createdAt: string;
}

export function BulkPriceSheet({
  open,
  onClose,
  ctx,
  canSeeCost,
}: {
  open: boolean;
  onClose: () => void;
  ctx: AppCtx;
  canSeeCost: boolean;
}) {
  const curr = ctx.settings.currency || 'SAR';
  const [categoryId, setCategoryId] = useState('ALL');
  const [targetField, setTargetField] = useState<'price' | 'cost'>('price');
  const [direction, setDirection] = useState<'increase' | 'decrease'>('increase');
  const [mode, setMode] = useState<'percent' | 'amount'>('percent');
  const [amount, setAmount] = useState('');
  const [previewRows, setPreviewRows] = useState<BulkPricePreviewRow[] | null>(null);
  const [previewTotalMatched, setPreviewTotalMatched] = useState(0);
  const [batches, setBatches] = useState<BulkPriceBatchRow[]>([]);
  const [busy, setBusy] = useState(false);

  async function loadBatches() {
    try {
      const res = await apiFetch<{ batches: BulkPriceBatchRow[] }>('/api/inventory/bulk-prices/batches');
      setBatches(res.batches || []);
    } catch {
      // ignore load error
    }
  }

  useEffect(() => {
    if (open) {
      setPreviewRows(null);
      loadBatches();
    }
  }, [open]);

  useEffect(() => {
    setPreviewRows(null);
  }, [categoryId, targetField, direction, mode, amount]);

  async function handlePreview() {
    const val = Number(amount);
    if (!Number.isFinite(val) || val <= 0) {
      ctx.notify('أدخل قيمة أو نسبة أكبر من صفر للمعاينة.', 'warn');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{
        rows: BulkPricePreviewRow[];
        totalMatched: number;
        changedCount: number;
      }>('/api/inventory/bulk-prices/preview', {
        method: 'POST',
        body: JSON.stringify({ categoryId, targetField, direction, mode, amount: val }),
      });
      setPreviewRows(res.rows || []);
      setPreviewTotalMatched(res.totalMatched || 0);
      if ((res.rows || []).length === 0) {
        ctx.notify('لم تتغير أسعار أي منتجات بهذه القيم.', 'warn');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر معاينة الأسعار', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleApply() {
    const val = Number(amount);
    if (!Number.isFinite(val) || val <= 0) {
      ctx.notify('أدخل قيمة أو نسبة صالحة.', 'warn');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{ updatedCount: number }>('/api/inventory/bulk-prices/apply', {
        method: 'POST',
        body: JSON.stringify({ categoryId, targetField, direction, mode, amount: val }),
      });
      ctx.notify(`تم تحديث أسعار ${res.updatedCount} منتج بنجاح (يمكنك التراجع من السجل أسفل الشاشة)`, 'ok');
      setPreviewRows(null);
      setAmount('');
      await Promise.all([ctx.refreshAll(), loadBatches()]);
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تطبيق تعديل الأسعار', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevert(batchId: string) {
    setBusy(true);
    try {
      const res = await apiFetch<{ revertedCount: number }>(`/api/inventory/bulk-prices/${encodeURIComponent(batchId)}/revert`, {
        method: 'POST',
      });
      ctx.notify(`تم التراجع واسترجاع أسعار ${res.revertedCount} منتج`, 'ok');
      await Promise.all([ctx.refreshAll(), loadBatches()]);
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر التراجع عن الدفعة', 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      wide
      title="تعديل الأسعار الجماعي"
      subtitle="معاينة القديم والجديد قبل التنفيذ مع إمكانية التراجع"
      footer={
        <>
          <button type="button" onClick={onClose} className={btnSecondary}>
            إغلاق
          </button>
          <button
            type="button"
            disabled={busy || !previewRows || previewRows.length === 0}
            onClick={handleApply}
            className={`${btnEmerald} flex-1`}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>تنفيذ التعديل ({previewRows?.length || 0})</span>
          </button>
        </>
      }
    >
      <div className="space-y-3.5">
        <div className={`${cardCls} p-3.5 space-y-3`}>
          <div>
            <label className="block text-[13px] font-bold text-[var(--mu)] mb-1">نطاق المنتجات</label>
            <select className={inputCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="ALL">جميع المنتجات ({ctx.items.length})</option>
              <option value="UNCATEGORIZED">منتجات بدون تصنيف</option>
              {ctx.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  تصنيف: {c.name}
                </option>
              ))}
            </select>
          </div>

          {canSeeCost && (
            <div>
              <label className="block text-[13px] font-bold text-[var(--mu)] mb-1">الحقل المستهدف</label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { k: 'price' as const, l: 'سعر البيع' },
                  { k: 'cost' as const, l: 'سعر التكلفة' },
                ].map((opt) => (
                  <button
                    key={opt.k}
                    type="button"
                    onClick={() => setTargetField(opt.k)}
                    className={targetField === opt.k ? btnPrimary : btnSecondary}
                  >
                    {opt.l}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[13px] font-bold text-[var(--mu)] mb-1">الاتجاه</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setDirection('increase')}
                  className={`min-h-[44px] rounded-xl font-bold text-[13.5px] cursor-pointer border ${
                    direction === 'increase'
                      ? 'bg-[var(--success-soft)] border-[var(--ok)] text-[var(--ok)]'
                      : 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--mu)]'
                  }`}
                >
                  زيادة +
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('decrease')}
                  className={`min-h-[44px] rounded-xl font-bold text-[13.5px] cursor-pointer border ${
                    direction === 'decrease'
                      ? 'bg-[var(--error-soft)] border-[var(--er)] text-[var(--er)]'
                      : 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--mu)]'
                  }`}
                >
                  تخفيض -
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[13px] font-bold text-[var(--mu)] mb-1">الطريقة</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setMode('percent')}
                  className={`min-h-[44px] rounded-xl font-bold text-[13.5px] cursor-pointer border ${
                    mode === 'percent'
                      ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                      : 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--mu)]'
                  }`}
                >
                  نسبة %
                </button>
                <button
                  type="button"
                  onClick={() => setMode('amount')}
                  className={`min-h-[44px] rounded-xl font-bold text-[13.5px] cursor-pointer border ${
                    mode === 'amount'
                      ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                      : 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--mu)]'
                  }`}
                >
                  مبلغ ثابت
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-[13px] font-bold text-[var(--mu)] mb-1">
              {mode === 'percent' ? 'النسبة المئوية (%)' : `المبلغ (${curr})`}
            </label>
            <div className="flex gap-2">
              <input
                type="number"
                min="0"
                step="0.01"
                className={`${inputCls} tabular-nums flex-1`}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={mode === 'percent' ? 'مثال: 10' : 'مثال: 2.5'}
              />
              <button type="button" disabled={busy} onClick={handlePreview} className={btnPrimary}>
                معاينة الأسعار
              </button>
            </div>
          </div>
        </div>

        {previewRows !== null && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[14px] font-extrabold text-[var(--tx)]">معاينة التغيير</span>
              <span className="text-[12.5px] font-bold text-[var(--pri)] tabular-nums">
                {previewRows.length} من أصل {previewTotalMatched} منتج
              </span>
            </div>
            {previewRows.length > 0 ? (
              <div className={`${listGroupCls} divide-y divide-[var(--border)] max-h-[260px] overflow-y-auto`}>
                {previewRows.map((r) => (
                  <div key={r.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[14px] font-bold text-[var(--tx)] truncate">{r.name}</div>
                      <div className="text-[12px] font-medium text-[var(--mu)] tabular-nums">
                        القديم: {formatMoney(r.oldValue, curr, ctx.lang)} ← الجديد: {formatMoney(r.newValue, curr, ctx.lang)}
                      </div>
                    </div>
                    <span
                      className={`text-[13px] font-extrabold tabular-nums shrink-0 ${
                        r.diff >= 0 ? 'text-[var(--ok)]' : 'text-[var(--er)]'
                      }`}
                    >
                      {r.diff >= 0 ? `+${formatNum(r.diff)}` : formatNum(r.diff)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className={`${cardCls} p-4 text-center text-[13.5px] font-semibold text-[var(--mu)]`}>
                لم تتغير أي أسعار في هذا النطاق.
              </div>
            )}
          </div>
        )}

        {batches.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="text-[14px] font-extrabold text-[var(--tx)] px-1">سجل التعديلات السابقة (تراجع سريع)</div>
            <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
              {batches.slice(0, 6).map((b) => (
                <div key={b.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-bold text-[var(--tx)] truncate">
                      {b.direction === 'increase' ? 'زيادة' : 'تخفيض'} {b.amount}
                      {b.mode === 'percent' ? '%' : ` ${curr}`} على {b.targetField === 'cost' ? 'التكلفة' : 'سعر البيع'} ({b.changedCount} منتج)
                    </div>
                    <div className="text-[11.5px] font-medium text-[var(--mu)] truncate">
                      {b.createdByName || 'المستخدم'} · {formatDateAr(b.createdAt.slice(0, 10), ctx.lang)}
                    </div>
                  </div>
                  {b.revertedAt ? (
                    <span className="px-2.5 py-1 rounded-lg bg-[var(--surface-2)] text-[12px] font-bold text-[var(--mu)] shrink-0">
                      تم التراجع
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRevert(b.id)}
                      className="min-h-[38px] px-3 rounded-xl bg-[var(--warning-soft)] border border-[var(--wa)]/40 text-[var(--wa)] text-[12.5px] font-extrabold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>تراجع</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </BottomSheet>
  );
}

// ==================== EXCEL IMPORT SHEET ====================

interface ServerValidatedImportRow {
  rowIndex: number;
  name: string;
  barcode: string;
  price: number;
  cost: number;
  openingQty: number;
  unitName: string;
  categoryName: string;
  status: 'valid' | 'duplicate' | 'error';
  reasons: string[];
}

export function ExcelImportSheet({
  open,
  onClose,
  ctx,
  isSoloSingleWarehouse,
}: {
  open: boolean;
  onClose: () => void;
  ctx: AppCtx;
  isSoloSingleWarehouse: boolean;
}) {
  const curr = ctx.settings.currency || 'SAR';
  const [fileName, setFileName] = useState('');
  const [rawRows, setRawRows] = useState<ParsedInventoryImportRow[]>([]);
  const [preview, setPreview] = useState<{
    rows: ServerValidatedImportRow[];
    summary: { total: number; valid: number; duplicate: number; error: number };
    canViewCost: boolean;
  } | null>(null);
  const [warehouseId, setWarehouseId] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setFileName('');
      setRawRows([]);
      setPreview(null);
      setWarehouseId(ctx.settings.defaultWarehouseId || ctx.warehouses[0]?.id || '');
    }
  }, [open, ctx.settings.defaultWarehouseId, ctx.warehouses]);

  async function handleFileSelected(file: File | null) {
    if (!file) return;
    setBusy(true);
    try {
      const parsed = await parseInventorySpreadsheetFile(file);
      if (parsed.length === 0) {
        ctx.notify('الملف لا يحتوي على صفوف منتجات صالحة للقراءة.', 'warn');
        setBusy(false);
        return;
      }
      setFileName(file.name);
      setRawRows(parsed);
      const res = await apiFetch<{
        rows: ServerValidatedImportRow[];
        summary: { total: number; valid: number; duplicate: number; error: number };
        canViewCost: boolean;
      }>('/api/inventory/import/preview', {
        method: 'POST',
        body: JSON.stringify({ rows: parsed }),
      });
      setPreview(res);
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر قراءة ملف Excel', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleCommit() {
    if (!preview || preview.summary.valid === 0) return;
    setBusy(true);
    try {
      const res = await apiFetch<{
        importedCount: number;
        skippedDuplicates: number;
        skippedErrors: number;
        openingDocCode: string | null;
      }>('/api/inventory/import/commit', {
        method: 'POST',
        body: JSON.stringify({
          rows: rawRows,
          warehouseId: isSoloSingleWarehouse ? undefined : warehouseId || undefined,
        }),
      });
      await ctx.refreshAll();
      const docNote = res.openingDocCode ? ` (سند رصيد افتتاحي: ${res.openingDocCode})` : '';
      ctx.notify(`تم استيراد ${res.importedCount} منتج بنجاح${docNote}`, 'ok');
      onClose();
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر اعتماد الاستيراد', 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      wide
      title="استيراد المنتجات من Excel"
      subtitle="نزّل النموذج الجاهز ثم ارفع الملف للمعاينة وكشف الأخطاء والمكرر قبل الحفظ"
      footer={
        <>
          <button type="button" onClick={onClose} className={btnSecondary}>
            إلغاء
          </button>
          <button
            type="button"
            disabled={busy || !preview || preview.summary.valid === 0}
            onClick={handleCommit}
            className={`${btnEmerald} flex-1`}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>حفظ الصالح ({preview?.summary.valid || 0})</span>
          </button>
        </>
      }
    >
      <div className="space-y-3.5">
        <div className={`${cardCls} p-3.5 space-y-2.5`}>
          <div className="text-[13.5px] font-bold text-[var(--tx)]">1. تجهيز ورفع الملف (.xlsx / .xls / .csv)</div>
          <div className="text-[12px] text-[var(--mu)]">الحد الأقصى: 2 ميجابايت · حتى 500 صف في الدفعة الواحدة.</div>
          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => downloadInventoryImportTemplateXLSX()}
              className={`${btnSecondary} w-full`}
            >
              <Download className="w-4 h-4 text-[var(--pri)]" />
              <span>تحميل نموذج Excel الجاهز</span>
            </button>
            <label className={`${btnPrimary} w-full cursor-pointer`}>
              <Upload className="w-4 h-4" />
              <span>{busy ? 'جاري الفحص...' : fileName ? `تم اختيار: ${fileName}` : 'اختيار ملف للمعاينة'}</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => handleFileSelected(e.target.files?.[0] || null)}
              />
            </label>
          </div>

          {!isSoloSingleWarehouse && ctx.warehouses.length > 1 && (
            <div>
              <label className="block text-[12.5px] font-bold text-[var(--mu)] mb-1">مستودع الرصيد الافتتاحي</label>
              <select className={inputCls} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                {ctx.warehouses
                  .filter((w) => w.kind !== 'damaged')
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
              </select>
            </div>
          )}
        </div>

        {preview && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className={`${cardCls} p-2.5`}>
                <div className="text-[12px] font-bold text-[var(--mu)]">صالح للحفظ</div>
                <div className="text-[18px] font-extrabold text-[var(--ok)] tabular-nums">{preview.summary.valid}</div>
              </div>
              <div className={`${cardCls} p-2.5`}>
                <div className="text-[12px] font-bold text-[var(--mu)]">مكرر (يتخطى)</div>
                <div className="text-[18px] font-extrabold text-[var(--wa)] tabular-nums">{preview.summary.duplicate}</div>
              </div>
              <div className={`${cardCls} p-2.5`}>
                <div className="text-[12px] font-bold text-[var(--mu)]">أخطاء</div>
                <div className="text-[18px] font-extrabold text-[var(--er)] tabular-nums">{preview.summary.error}</div>
              </div>
            </div>

            <div className={`${listGroupCls} divide-y divide-[var(--border)] max-h-[290px] overflow-y-auto`}>
              {preview.rows.map((r) => (
                <div key={r.rowIndex} className="px-3.5 py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[12px] font-bold text-[var(--mu)] tabular-nums me-1.5">#{r.rowIndex}</span>
                      <span className="text-[14px] font-extrabold text-[var(--tx)]">{r.name || 'بدون اسم'}</span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[11.5px] font-extrabold shrink-0 ${
                        r.status === 'valid'
                          ? 'bg-[var(--success-soft)] text-[var(--ok)]'
                          : r.status === 'duplicate'
                            ? 'bg-[var(--warning-soft)] text-[var(--wa)]'
                            : 'bg-[var(--error-soft)] text-[var(--er)]'
                      }`}
                    >
                      {r.status === 'valid' ? 'صالح' : r.status === 'duplicate' ? 'مكرر' : 'خطأ'}
                    </span>
                  </div>
                  <div className="text-[12px] font-medium text-[var(--mu)] tabular-nums">
                    السعر: {formatMoney(r.price, curr, ctx.lang)} · الكمية: {formatNum(r.openingQty)} {r.unitName}
                    {r.barcode ? ` · ${r.barcode}` : ''}
                  </div>
                  {r.reasons.length > 0 && (
                    <div className="text-[12px] font-bold text-[var(--er)]">{r.reasons.join(' · ')}</div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
