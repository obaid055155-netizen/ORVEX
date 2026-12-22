import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Grid2X2 } from 'lucide-react';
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

const TONE_CLASS: Record<NavTone, string> = {
  pri: 'bg-[var(--primary-soft)] text-[var(--pri)]',
  emerald: 'bg-[var(--success-soft)] text-[var(--income)]',
  gold: 'bg-[var(--gold-soft)] text-[var(--gold)]',
  teal: 'bg-[var(--primary-soft)] text-[var(--pri)]',
  debt: 'bg-[var(--expense-soft)] text-[var(--expense)]',
  neutral: 'bg-[var(--surface-2)] text-[var(--tx)]/80',
};

interface ModuleInternalNavProps {
  ctx: AppCtx;
  moduleId: ModuleGroupId;
  activeScreen: string;
  /**
   * hub    → render ALL logical groups immediately as 2-col grids (Accounting, Reports, Settings, Notifications).
   * inline → render the primary group as a compact 2-col grid + collapsible toggle for remaining groups.
   * strip  → compact single-row bar on sub-screens that opens a grouped 2-col BottomSheet navigator.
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
  const [expanded, setExpanded] = useState(false);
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
  const secondaryGroups = visibleGroups.filter((g) => g.id !== primaryGroup.id);
  const secondaryCount = secondaryGroups.reduce((acc, g) => acc + g.items.length, 0);

  const renderTile = (item: ModuleNavItem, isOddLast: boolean, inSheet = false) => {
    const Icon = item.icon;
    const active = item.code === activeScreen;
    const meta = metaByCode?.[item.code];
    const hasMeta = meta !== undefined && meta !== null && String(meta).trim() !== '';
    const toneCls = active
      ? 'bg-[var(--pri)] text-[var(--onpri)]'
      : TONE_CLASS[item.tone || 'pri'];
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
        className={`rounded-[14px] border p-2.5 text-start cursor-pointer transition-all active:scale-[0.98] min-w-0 ${
          active
            ? 'bg-[var(--primary-soft)]/70 border-[var(--pri)] ring-1 ring-[var(--pri)]/25 shadow-[var(--shadow-sm)]'
            : 'bg-[var(--card)] border-[var(--bd)] shadow-[var(--shadow-sm)] hover:border-[var(--pri)]/45 active:border-[var(--pri)]'
        } ${
          isOddLast
            ? 'col-span-2 flex items-center justify-between gap-2.5 min-h-[56px]'
            : mode === 'hub' || inSheet
              ? 'flex flex-col justify-between gap-2 min-h-[82px]'
              : 'flex items-center gap-2 min-h-[56px]'
        }`}
      >
        {isOddLast ? (
          <>
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <span className={`w-9 h-9 rounded-[11px] inline-flex items-center justify-center shrink-0 ${toneCls}`}>
                <Icon className="w-[18px] h-[18px]" />
              </span>
              <div className="min-w-0 flex-1">
                <div className={`text-[13.5px] font-extrabold leading-snug truncate ${active ? 'text-[var(--pri)]' : 'text-[var(--tx)]'}`}>
                  {isAr ? item.labelAr : item.labelEn}
                </div>
                {subText && (
                  <div className="text-[11.5px] font-semibold text-[var(--mu)] tabular-nums truncate mt-0.5">
                    {subText}
                  </div>
                )}
              </div>
            </div>
            <DirChevron className={`w-4 h-4 shrink-0 ${active ? 'text-[var(--pri)]' : 'text-[var(--mu)]'}`} />
          </>
        ) : mode === 'hub' || inSheet ? (
          <>
            <div className="flex items-center justify-between gap-2 w-full">
              <span className={`w-9 h-9 rounded-[11px] inline-flex items-center justify-center shrink-0 ${toneCls}`}>
                <Icon className="w-[18px] h-[18px]" />
              </span>
              <DirChevron className={`w-4 h-4 shrink-0 ${active ? 'text-[var(--pri)]' : 'text-[var(--mu)]'}`} />
            </div>
            <div className="min-w-0 w-full">
              <div className={`text-[13.5px] font-extrabold leading-snug line-clamp-1 ${active ? 'text-[var(--pri)]' : 'text-[var(--tx)]'}`}>
                {isAr ? item.labelAr : item.labelEn}
              </div>
              {subText && (
                <div className={`text-[11.5px] font-semibold tabular-nums truncate mt-0.5 ${hasMeta && !item.descAr ? 'text-[var(--pri)]' : 'text-[var(--mu)]'}`}>
                  {subText}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <span className={`w-9 h-9 rounded-[11px] inline-flex items-center justify-center shrink-0 ${toneCls}`}>
              <Icon className="w-[18px] h-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <div className={`text-[13px] font-extrabold leading-tight line-clamp-2 ${active ? 'text-[var(--pri)]' : 'text-[var(--tx)]'}`}>
                {isAr ? item.labelAr : item.labelEn}
              </div>
              {hasMeta && (
                <div className="text-[11px] font-bold text-[var(--pri)] tabular-nums truncate mt-0.5">
                  {String(meta)}
                </div>
              )}
            </div>
          </>
        )}
      </button>
    );
  };

  const renderGroup = (group: ModuleNavGroup, showTitle: boolean, inSheet = false) => (
    <div key={group.id} className="space-y-1.5" data-testid={`nav-group-${moduleId}-${group.id}`}>
      {showTitle && (
        <div className="flex items-center justify-between px-1">
          <span className="text-[12.5px] font-extrabold text-[var(--mu)]">
            {isAr ? group.labelAr : group.labelEn}
          </span>
          <span className="text-[11px] font-bold text-[var(--mu)] tabular-nums">{group.items.length}</span>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        {group.items.map((item, idx) =>
          renderTile(item, group.items.length % 2 === 1 && idx === group.items.length - 1, inSheet),
        )}
      </div>
    </div>
  );

  // Compact sub-screen navigation strip + BottomSheet switcher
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
          className="no-print flex items-center justify-between gap-2 px-3 py-2 rounded-[14px] bg-[var(--card)] border border-[var(--bd)] shadow-[var(--shadow-sm)]"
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
            className="inline-flex items-center gap-1.5 h-[36px] px-3 rounded-[10px] bg-[var(--primary-soft)] text-[var(--pri)] text-[12.5px] font-extrabold shrink-0 cursor-pointer active:scale-95 transition-all"
          >
            <Grid2X2 className="w-4 h-4" />
            <span>{isAr ? 'أقسام القسم' : 'Sections'}</span>
          </button>
        </div>

        <BottomSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          title={isAr ? config.titleAr : config.titleEn}
          subtitle={isAr ? 'أقسام ومهام مرتبة في مجموعات' : 'Organized module sections'}
        >
          <div className="space-y-3.5">
            {visibleGroups.map((g) => renderGroup(g, true, true))}
          </div>
        </BottomSheet>
      </>
    );
  }

  // Full grouped hub mode (Accounting, Reports, Settings, Notifications)
  if (mode === 'hub') {
    return (
      <section
        className="no-print space-y-3"
        data-testid={`module-internal-nav-${moduleId}`}
      >
        {(headingAr || headingEn) && (
          <div className="flex items-center justify-between px-1">
            <h3 className="text-[14px] font-extrabold text-[var(--tx)]">
              {isAr ? headingAr : headingEn}
            </h3>
            <span className="text-[11.5px] font-bold text-[var(--mu)] tabular-nums">
              {visibleGroups.reduce((s, g) => s + g.items.length, 0)} {isAr ? 'قسم' : 'items'}
            </span>
          </div>
        )}
        <div className="space-y-3">
          {visibleGroups.map((g) => renderGroup(g, true, false))}
        </div>
      </section>
    );
  }

  // Default inline mode: primary group immediately visible as 2-col grid + expandable secondary groups
  return (
    <section
      className="no-print space-y-2"
      data-testid={`module-internal-nav-${moduleId}`}
    >
      {renderGroup(primaryGroup, true, false)}

      {secondaryGroups.length > 0 && (
        <div className="space-y-2">
          <button
            type="button"
            data-testid={`nav-toggle-${moduleId}`}
            onClick={() => setExpanded((v) => !v)}
            className="w-full h-[40px] px-3 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] flex items-center justify-between text-[12.5px] font-extrabold text-[var(--tx)] hover:border-[var(--pri)]/45 active:scale-[0.99] transition-all cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <Grid2X2 className="w-4 h-4 text-[var(--pri)] shrink-0" />
              <span className="truncate">
                {expanded
                  ? isAr
                    ? 'إخفاء الأقسام الإضافية والمتقدمة'
                    : 'Hide extra & advanced sections'
                  : isAr
                    ? `أقسام إضافية ومتقدمة (${secondaryCount})`
                    : `Extra & advanced sections (${secondaryCount})`}
              </span>
            </span>
            <ChevronDown
              className={`w-4 h-4 text-[var(--mu)] shrink-0 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
            />
          </button>

          {expanded && (
            <div className="space-y-3 pt-0.5">
              {secondaryGroups.map((g) => renderGroup(g, true, false))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
