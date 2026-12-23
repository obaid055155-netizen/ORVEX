import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Grid2X2 } from 'lucide-react';
import type { AppCtx } from '../lib/appTypes';
import {
  findGroupForScreen,
  MODULE_NAV_CONFIGS,
  type ModuleGroupId,
  type ModuleNavGroup,
  type ModuleNavItem,
  type NavTone,
} from '../lib/moduleGroups';
import { BottomSheet } from './UiPrimitives';

const TONE_VAR: Record<NavTone, string> = {
  pri: '--pri',
  emerald: '--ok',
  gold: '--wa',
  teal: '--pri',
  debt: '--er',
  neutral: '--info',
};

interface ModuleInternalNavProps {
  ctx: AppCtx;
  moduleId: ModuleGroupId;
  activeScreen: string;
  /**
   * hub    → render ALL logical groups immediately as uniform 2-col rounded-2xl cards (Accounting, Reports, Settings, Notifications).
   * inline → render a sleek single-row horizontal rail for primary tabs + "الكل" BottomSheet trigger (keeps records above the fold).
   * strip  → compact single-row bar on deep sub-screens that opens a grouped 2-col BottomSheet navigator.
   */
  mode?: 'hub' | 'inline' | 'strip';
  /** Optional live counters/labels per screen code (e.g. `{ 'ORV-092': 'متوازن ومطابق' }`) */
  metaByCode?: Record<string, string | number | undefined>;
  /** Optional override for heading shown above the hub */
  headingAr?: string;
  headingEn?: string;
}

export function ModuleInternalNav({
  ctx,
  moduleId,
  activeScreen,
  mode = 'inline',
  metaByCode,
  headingAr,
  headingEn,
}: ModuleInternalNavProps) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const config = MODULE_NAV_CONFIGS[moduleId];
  const isAr = ctx.lang === 'ar';
  const DirChevron = isAr ? ChevronLeft : ChevronRight;

  const visibleGroups = useMemo(() => {
    return config.groups
      .map((g) => ({
        ...g,
        items: g.items.filter((item) =>
          item.requireAdd
            ? ctx.can(item.code, 'add') || ctx.can(item.code, 'view')
            : ctx.can(item.code, 'view'),
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [config, ctx]);

  if (visibleGroups.length === 0) return null;

  const primaryGroup =
    visibleGroups.find((g) => g.id === config.primaryGroupId) || visibleGroups[0];
  const totalCount = visibleGroups.reduce((acc, g) => acc + g.items.length, 0);
  const secondaryCount = Math.max(0, totalCount - primaryGroup.items.length);

  const renderTile = (item: ModuleNavItem, inSheet = false) => {
    const Icon = item.icon;
    const active = item.code === activeScreen;
    const meta = metaByCode?.[item.code];
    const hasMeta = meta !== undefined && meta !== null && String(meta).trim() !== '';
    const tintVar = TONE_VAR[item.tone || 'pri'];
    const subText = hasMeta ? String(meta) : isAr ? item.descAr : undefined;

    return (
      <button
        key={`${item.code}-${item.labelAr}`}
        type="button"
        data-testid={`nav-tile-${moduleId}-${item.code}`}
        onClick={() => {
          if (inSheet) setSheetOpen(false);
          ctx.go(item.code);
        }}
        aria-current={active ? 'page' : undefined}
        className={`rounded-2xl border px-3 py-3 text-start flex flex-col justify-between gap-2.5 min-h-[104px] min-w-0 cursor-pointer select-none transition-all active:scale-[0.98] ${
          active
            ? 'bg-[var(--primary-soft)]/60 border-[var(--pri)] ring-1 ring-[var(--pri)]/25 shadow-[var(--sh)]'
            : 'bg-[var(--card)] border-[var(--bd)] shadow-[var(--sh)] hover:border-[var(--pri)]/45 active:border-[var(--pri)]'
        }`}
      >
        <div className="flex items-start justify-between gap-2 w-full">
          <span
            style={
              active
                ? undefined
                : {
                    backgroundColor: `color-mix(in srgb, var(${tintVar}) 15%, var(--surface-2))`,
                    color: `var(${tintVar})`,
                  }
            }
            className={`w-9 h-9 rounded-xl border inline-flex items-center justify-center shrink-0 ${
              active
                ? 'bg-[var(--pri)] text-[var(--onpri)] border-[var(--pri)]'
                : 'border-[var(--bd)]/60'
            }`}
          >
            <Icon className="w-[18px] h-[18px]" />
          </span>
          <DirChevron className={`w-4 h-4 shrink-0 mt-1 ${active ? 'text-[var(--pri)]' : 'text-[var(--mu)]/70'}`} />
        </div>

        <div className="min-w-0 w-full">
          <div className={`text-[13.5px] font-extrabold leading-[1.3] truncate ${active ? 'text-[var(--pri)]' : 'text-[var(--tx)]'}`}>
            {isAr ? item.labelAr : item.labelEn}
          </div>
          {subText && (
            <div className={`text-[11.5px] font-medium tabular-nums truncate mt-0.5 leading-[1.35] ${hasMeta ? 'text-[var(--pri)] font-semibold' : 'text-[var(--mu)]'}`}>
              {subText}
            </div>
          )}
        </div>
      </button>
    );
  };

  const renderGroup = (group: ModuleNavGroup, showTitle: boolean, inSheet = false) => (
    <div key={group.id} className="space-y-2" data-testid={`nav-group-${moduleId}-${group.id}`}>
      {showTitle && (
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[13.5px] font-extrabold text-[var(--tx)]">
            {isAr ? group.labelAr : group.labelEn}
          </span>
          <span className="text-[11.5px] font-bold text-[var(--mu)] tabular-nums">
            {group.items.length} {isAr ? 'أقسام' : 'items'}
          </span>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2.5">
        {group.items.map((item) => renderTile(item, inSheet))}
      </div>
    </div>
  );

  const allSectionsSheet = (
    <BottomSheet
      open={sheetOpen}
      onClose={() => setSheetOpen(false)}
      title={isAr ? config.titleAr : config.titleEn}
      subtitle={isAr ? `${totalCount} قسماً مرتباً في مجموعات` : `${totalCount} organized sections`}
    >
      <div className="space-y-4">
        {visibleGroups.map((g) => renderGroup(g, true, true))}
      </div>
    </BottomSheet>
  );

  // Compact sub-screen navigation bar + BottomSheet switcher
  if (mode === 'strip') {
    const matched = findGroupForScreen(moduleId, activeScreen);
    const activeLabel = matched.item
      ? isAr
        ? matched.item.labelAr
        : matched.item.labelEn
      : isAr
        ? config.titleAr
        : config.titleEn;
    const activeGroupLabel = matched.group
      ? isAr
        ? matched.group.labelAr
        : matched.group.labelEn
      : undefined;

    return (
      <>
        <div
          className="no-print flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-[var(--card)] border border-[var(--bd)] shadow-[var(--shadow-sm)]"
          data-testid={`module-internal-nav-${moduleId}`}
        >
          <div className="min-w-0 flex-1">
            {activeGroupLabel && (
              <div className="text-[11px] font-bold text-[var(--mu)] truncate leading-tight">
                {activeGroupLabel}
              </div>
            )}
            <div className="text-[13.5px] font-extrabold text-[var(--tx)] truncate leading-snug">
              {activeLabel}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-[var(--primary-soft)] text-[var(--pri)] text-[12.5px] font-extrabold shrink-0 cursor-pointer active:scale-95 transition-all"
          >
            <Grid2X2 className="w-4 h-4" />
            <span>{isAr ? `أقسام القسم (${totalCount})` : `Sections (${totalCount})`}</span>
          </button>
        </div>
        {allSectionsSheet}
      </>
    );
  }

  // Full grouped hub mode (Accounting, Reports, Settings, Notifications) — unified with Home 2-col card aesthetic
  if (mode === 'hub') {
    return (
      <section
        className="no-print space-y-3.5"
        data-testid={`module-internal-nav-${moduleId}`}
      >
        {(headingAr || headingEn) && (
          <div className="flex items-center justify-between px-0.5">
            <h3 className="text-[16px] font-extrabold text-[var(--tx)]">
              {isAr ? headingAr : headingEn}
            </h3>
            <span className="text-[12px] font-bold text-[var(--mu)] tabular-nums">
              {totalCount} {isAr ? 'أقسام' : 'items'}
            </span>
          </div>
        )}
        <div className="space-y-4">
          {visibleGroups.map((g) => renderGroup(g, true, false))}
        </div>
      </section>
    );
  }

  // Compact horizontal scrollable rail + "الأقسام" sheet trigger (keeps KPIs & records right above the fold)
  return (
    <section
      className="no-print"
      data-testid={`module-internal-nav-${moduleId}`}
    >
      <div
        className="flex items-center gap-1.5"
        data-testid={`nav-group-${moduleId}-${primaryGroup.id}`}
      >
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 min-w-0 flex-1">
          {primaryGroup.items.map((item) => {
            const Icon = item.icon;
            const active = item.code === activeScreen;
            const tintVar = TONE_VAR[item.tone || 'pri'];
            const meta = metaByCode?.[item.code];
            const countNum = meta !== undefined && meta !== null ? String(meta).match(/^\d+/)?.[0] : undefined;

            return (
              <button
                key={`${item.code}-${item.labelAr}`}
                type="button"
                data-testid={`nav-tile-${moduleId}-${item.code}`}
                onClick={() => ctx.go(item.code)}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border text-[12.5px] whitespace-nowrap shrink-0 cursor-pointer transition-all active:scale-95 ${
                  active
                    ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)] font-extrabold shadow-[var(--shadow-sm)]'
                    : 'bg-[var(--card)] border-[var(--bd)] text-[var(--tx)]/85 font-bold hover:border-[var(--pri)]/45'
                }`}
              >
                <span
                  style={active ? undefined : { color: `var(${tintVar})` }}
                  className="inline-flex items-center justify-center shrink-0"
                >
                  <Icon className="w-3.5 h-3.5" />
                </span>
                <span>{isAr ? item.labelAr : item.labelEn}</span>
                {countNum !== undefined && (
                  <span className={`text-[11px] tabular-nums font-extrabold ${active ? 'text-[var(--pri)]' : 'text-[var(--mu)]'}`}>
                    ({countNum})
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {(secondaryCount > 0 || visibleGroups.length > 1) && (
          <button
            type="button"
            data-testid={`nav-toggle-${moduleId}`}
            onClick={() => setSheetOpen(true)}
            aria-label={isAr ? 'عرض جميع أقسام القسم' : 'Show all module sections'}
            className="inline-flex items-center gap-1 min-h-[40px] px-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] hover:border-[var(--pri)]/45 active:scale-95 text-[12px] font-extrabold whitespace-nowrap shrink-0 cursor-pointer transition-all"
          >
            <Grid2X2 className="w-3.5 h-3.5 text-[var(--pri)] shrink-0" />
            <span>{isAr ? 'الكل' : 'All'}</span>
            <span className="text-[11px] font-bold text-[var(--pri)] tabular-nums">({totalCount})</span>
          </button>
        )}
      </div>

      {allSectionsSheet}
    </section>
  );
}
