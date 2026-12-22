import React, { useMemo } from 'react';
import { Ban, CheckCircle2, Lock } from 'lucide-react';
import { DEFAULT_ROLE_PERMS, PERMISSION_MODULES, ROLE_CATALOG } from '../shared/catalog';
import type { PermissionAction, PermissionMap, RoleKey } from '../shared/types';
import { BottomSheet, btnSecondary } from './UiPrimitives';

export const ACTION_LABELS_AR: Record<PermissionAction, string> = {
  view: 'عرض',
  add: 'إضافة',
  edit: 'تعديل',
  delete: 'حذف',
  approve: 'اعتماد',
  post: 'ترحيل',
  void: 'إلغاء',
  export: 'تصدير',
};

function summarizeModuleAccess(perms: PermissionMap) {
  const isWild = Boolean(perms['*']?.includes('*' as never));
  return PERMISSION_MODULES.map((mod) => {
    const actionSet = new Set<PermissionAction>();
    const activeScreens: string[] = [];
    for (const code of mod.screens) {
      if (isWild) {
        (['view', 'add', 'edit', 'delete', 'approve', 'post', 'void', 'export'] as PermissionAction[]).forEach((a) => actionSet.add(a));
        activeScreens.push(code);
        continue;
      }
      const list = perms[code] as PermissionAction[] | undefined;
      if (list && list.length > 0) {
        activeScreens.push(code);
        list.forEach((a) => actionSet.add(a));
      }
    }
    return {
      mod,
      actions: Array.from(actionSet),
      screenCount: activeScreens.length,
      totalScreens: mod.screens.length,
      allowed: activeScreens.length > 0,
    };
  });
}

export function RolePermissionsPreviewModal({
  open,
  roleKey,
  roleName,
  perms,
  onClose,
}: {
  open: boolean;
  roleKey: RoleKey;
  roleName?: string;
  perms?: PermissionMap;
  onClose: () => void;
}) {
  const meta = ROLE_CATALOG[roleKey] || ROLE_CATALOG.sales;
  const effectivePerms = perms || DEFAULT_ROLE_PERMS[roleKey]?.perms || {};
  const moduleRows = useMemo(() => summarizeModuleAccess(effectivePerms), [effectivePerms]);
  const allowedModules = moduleRows.filter((r) => r.allowed);
  const blockedModules = moduleRows.filter((r) => !r.allowed);

  return (
    <BottomSheet
      open={open}
      wide
      title={`معاينة الصلاحيات: ${roleName || meta.nameAr}`}
      subtitle={meta.taglineAr}
      onClose={onClose}
      footer={
        <div className="w-full flex justify-end">
          <button type="button" onClick={onClose} className={btnSecondary}>
            إغلاق
          </button>
        </div>
      }
    >
      <div className="space-y-3.5">
        <p className="text-[13.5px] font-medium text-[var(--text-muted)] leading-relaxed">{meta.descAr}</p>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-[var(--r-control)] border border-[var(--income)]/30 bg-[var(--income-soft)] p-3 space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-[13.5px] text-[var(--income)]">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>الصلاحيات المتاحة</span>
            </div>
            <ul className="space-y-1 text-[13px] font-medium text-[var(--text)] leading-relaxed">
              {meta.allowedAr.map((line, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <span className="text-[var(--income)] mt-0.5">-</span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-[var(--r-control)] border border-[var(--expense)]/30 bg-[var(--expense-soft)] p-3 space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-[13.5px] text-[var(--expense)]">
              <Lock className="w-4 h-4 shrink-0" />
              <span>الصلاحيات المحجوبة</span>
            </div>
            <ul className="space-y-1 text-[13px] font-medium text-[var(--text)] leading-relaxed">
              {meta.restrictedAr.map((line, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <span className="text-[var(--expense)] mt-0.5">-</span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="space-y-2">
          <div className="text-[13px] font-bold text-[var(--text-muted)]">
            تفصيل الوحدات ({allowedModules.length} متاحة / {blockedModules.length} محجوبة)
          </div>
          <div className="rounded-[var(--r-card)] border border-[var(--border)] bg-[var(--card)] divide-y divide-[var(--border)] overflow-hidden">
            {moduleRows.map((row) => (
              <div
                key={row.mod.id}
                className={`px-3.5 py-2.5 ${
                  row.allowed ? 'bg-[var(--card)]' : 'bg-[var(--surface-2)]/65 opacity-80'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-bold text-[13.5px] text-[var(--text)]">
                  <span className="leading-snug truncate">{row.mod.nameAr}</span>
                  {row.allowed ? (
                    <span className="text-[12.5px] font-semibold font-mono-num text-[var(--income)] shrink-0">
                      {row.screenCount}/{row.totalScreens} شاشة
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[var(--expense)] shrink-0">
                      <Ban className="w-3.5 h-3.5" />
                      <span>ممنوع</span>
                    </span>
                  )}
                </div>
                {row.allowed && (
                  <div className="mt-0.5 text-[12px] font-medium text-[var(--text-muted)] leading-relaxed">
                    الإجراءات: {row.actions.map((a) => ACTION_LABELS_AR[a] || a).join(' · ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </BottomSheet>
  );
}
