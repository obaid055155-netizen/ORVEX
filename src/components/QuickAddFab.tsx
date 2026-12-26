import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Barcode,
  CalendarClock,
  Check,
  FilePlus2,
  PackagePlus,
  Receipt,
  RotateCcw,
  Settings2,
  ShoppingBag,
  UserPlus,
  Wallet,
} from 'lucide-react';
import type { AppCtx } from '../lib/appTypes';
import type { PermissionAction } from '../shared/types';
import { BottomSheet, btnSecondary } from './UiPrimitives';

interface ShortcutDef {
  id: string;
  screen: string;
  action: PermissionAction;
  label: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: 'brand' | 'income' | 'expense' | 'secondary' | 'warning' | 'info' | 'gold';
}

const ALL_SHORTCUTS: ShortcutDef[] = [
  {
    id: 'sale',
    screen: 'ORV-013',
    action: 'add',
    label: 'فاتورة جديدة',
    sub: 'إنشاء فاتورة بيع جديدة',
    icon: FilePlus2,
    tone: 'brand',
  },
  {
    id: 'sales_return',
    screen: 'ORV-021',
    action: 'add',
    label: 'مرتجع مبيعات',
    sub: 'تسجيل مرتجع مرتبط بفاتورة',
    icon: RotateCcw,
    tone: 'expense',
  },
  {
    id: 'receipt',
    screen: 'ORV-026',
    action: 'add',
    label: 'سند قبض',
    sub: 'قبض دفعة من عميل',
    icon: ArrowDownLeft,
    tone: 'income',
  },
  {
    id: 'expense',
    screen: 'ORV-068',
    action: 'add',
    label: 'تسجيل مصروف',
    sub: 'صرف مصروف تشغيلي أو عهدة',
    icon: Receipt,
    tone: 'warning',
  },
  {
    id: 'custody',
    screen: 'ORV-058',
    action: 'view',
    label: 'العهدة',
    sub: 'متابعة النقدية وبضاعة العهدة',
    icon: Wallet,
    tone: 'info',
  },
  {
    id: 'purchase',
    screen: 'ORV-037',
    action: 'add',
    label: 'فاتورة مشتريات',
    sub: 'إدخال مشتريات وتوريد',
    icon: ShoppingBag,
    tone: 'secondary',
  },
  {
    id: 'customer',
    screen: 'ORV-023',
    action: 'add',
    label: 'إضافة عميل',
    sub: 'تسجيل عميل جديد في الدليل',
    icon: UserPlus,
    tone: 'brand',
  },
  {
    id: 'item',
    screen: 'ORV-043',
    action: 'add',
    label: 'إضافة صنف',
    sub: 'تعريف صنف وباركود جديد',
    icon: PackagePlus,
    tone: 'secondary',
  },
  {
    id: 'pricecheck',
    screen: 'ORV-142',
    action: 'view',
    label: 'فحص سعر بالباركود',
    sub: 'معرفة السعر وتوفر المستودع',
    icon: Barcode,
    tone: 'gold',
  },
  {
    id: 'recurring',
    screen: 'ORV-147',
    action: 'view',
    label: 'الفواتير المتكررة',
    sub: 'إدارة المجدول والمصروفات الدورية',
    icon: CalendarClock,
    tone: 'brand',
  },
  {
    id: 'payment',
    screen: 'ORV-034',
    action: 'add',
    label: 'سند دفع لمورد',
    sub: 'تسجيل دفعة لمورد',
    icon: ArrowUpRight,
    tone: 'warning',
  },
];

const DEFAULT_PINNED = ['sale', 'sales_return', 'receipt', 'expense', 'custody', 'purchase'];

function storageKey(userId: string): string {
  return `orvex_quick_fab_v2_${userId}`;
}

export function QuickAddSheet({
  ctx,
  open,
  onClose,
}: {
  ctx: AppCtx;
  open: boolean;
  onClose: () => void;
}) {
  const [customizing, setCustomizing] = useState(false);
  const [pinnedIds, setPinnedIds] = useState<string[]>(DEFAULT_PINNED);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey(ctx.user.id));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const valid = parsed.map(String).filter((id) => ALL_SHORTCUTS.some((s) => s.id === id));
          if (valid.length > 0) {
            setPinnedIds(valid);
            return;
          }
        }
      }
    } catch {
      // Fallback cleanly to default
    }
    setPinnedIds(DEFAULT_PINNED);
  }, [ctx.user.id]);

  const permittedShortcuts = useMemo(() => {
    return ALL_SHORTCUTS.filter((s) => ctx.can(s.screen, s.action));
  }, [ctx]);

  const visiblePinned = permittedShortcuts.filter((s) => pinnedIds.includes(s.id));
  const displayList = customizing
    ? permittedShortcuts
    : visiblePinned.length > 0
      ? visiblePinned
      : permittedShortcuts.slice(0, 6);

  const togglePin = (id: string) => {
    setPinnedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      const safeNext = next.length > 0 ? next : [id];
      try {
        window.localStorage.setItem(storageKey(ctx.user.id), JSON.stringify(safeNext));
      } catch {
        // Ignore storage errors
      }
      return safeNext;
    });
  };

  const toneCls = (tone: ShortcutDef['tone']) => {
    if (tone === 'income') return 'bg-[var(--success-soft)] text-[var(--ok)]';
    if (tone === 'expense') return 'bg-[var(--error-soft)] text-[var(--er)]';
    if (tone === 'secondary') return 'bg-[var(--secondary-soft)] text-[var(--ok)]';
    if (tone === 'warning') return 'bg-[var(--warning-soft)] text-[var(--wa)]';
    if (tone === 'info') return 'bg-[var(--info-soft)] text-[var(--info)]';
    if (tone === 'gold') return 'bg-[var(--accent-soft)] text-[var(--accent)]';
    return 'bg-[var(--primary-soft)] text-[var(--pri)]';
  };

  return (
    <BottomSheet
      open={open}
      title={customizing ? 'تخصيص اختصارات الإضافة' : 'الإجراءات السريعة'}
      subtitle={
        customizing
          ? 'اختر الاختصارات التي تظهر لك في القائمة السريعة'
          : 'ابدأ عملية جديدة بضغطة واحدة حسب صلاحياتك'
      }
      onClose={onClose}
      footer={
        <div className="w-full flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setCustomizing((v) => !v)}
            className={`${btnSecondary} flex-1 text-xs`}
          >
            <Settings2 className="w-4 h-4 text-[var(--pri)]" />
            <span>{customizing ? 'تم التخصيص' : 'تخصيص الاختصارات'}</span>
          </button>
          <button type="button" onClick={onClose} className={`${btnSecondary} text-xs`}>
            إغلاق
          </button>
        </div>
      }
    >
      {displayList.length === 0 ? (
        <div className="p-4 text-center text-[13px] font-medium text-[var(--mu)]">
          لا توجد اختصارات إضافة مفعّلة لصلاحيات حسابك حالياً.
        </div>
      ) : (
      <div className="grid grid-cols-2 gap-3">
        {displayList.map((item, idx) => {
          const Icon = item.icon;
          const isPinned = pinnedIds.includes(item.id);
          const isOddLast = displayList.length % 2 === 1 && idx === displayList.length - 1;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (customizing) {
                  togglePin(item.id);
                } else {
                  onClose();
                  ctx.go(item.screen);
                }
              }}
              className={`relative p-3 rounded-[14px] border text-start cursor-pointer transition-all hover:border-[var(--pri)] active:scale-[0.97] shadow-[var(--shadow-sm)] min-w-0 ${
                isOddLast
                  ? 'col-span-2 flex items-center justify-between gap-2.5 min-h-[64px]'
                  : 'flex flex-col justify-between gap-2 min-h-[92px]'
              } ${
                customizing && isPinned
                  ? 'border-[var(--pri)] bg-[var(--primary-soft)]/50'
                  : 'border-[var(--bd)] bg-[var(--card)] active:border-[var(--pri)]'
              }`}
            >
              <div className={`flex items-center gap-2 min-w-0 ${isOddLast ? 'flex-1' : 'justify-between'}`}>
                <span className={`w-10 h-10 rounded-[12px] inline-flex items-center justify-center shrink-0 ${toneCls(item.tone)}`}>
                  <Icon className="w-5 h-5" />
                </span>
                {isOddLast && (
                  <div className="min-w-0 flex-1">
                    <div className="text-[14.5px] font-bold text-[var(--tx)] leading-snug truncate">{item.label}</div>
                    <div className="text-[12px] font-medium text-[var(--mu)] leading-snug mt-0.5 truncate">{item.sub}</div>
                  </div>
                )}
                {customizing && (
                  <span
                    className={`w-6 h-6 rounded-full inline-flex items-center justify-center text-[11px] font-bold shrink-0 ${
                      isPinned
                        ? 'orvex-pri-grad text-white'
                        : 'border border-[var(--border-strong)] bg-[var(--card)]'
                    }`}
                  >
                    {isPinned ? <Check className="w-3.5 h-3.5" /> : ''}
                  </span>
                )}
              </div>
              {!isOddLast && (
                <div>
                  <div className="text-[14.5px] font-bold text-[var(--tx)] leading-snug">{item.label}</div>
                  <div className="text-[12.5px] font-medium text-[var(--mu)] leading-snug mt-0.5">{item.sub}</div>
                </div>
              )}
            </button>
          );
        })}
      </div>
      )}
    </BottomSheet>
  );
}
