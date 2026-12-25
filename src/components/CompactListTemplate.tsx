import React from 'react';
import { Search, X } from 'lucide-react';
import { inputCls } from './UiPrimitives';

/**
 * Compact unified mobile-first list template (Batch 3+):
 * - Bumped readable typography (clear medium/semibold weights, never thin or overly heavy)
 * - Zero nested boxes inside rows
 * - Slim single-line summary strip above the list
 * - Comfortable >=44px touch targets with one clear action per button
 */
export function CompactSummaryBar({
  label,
  value,
  valueClassName = 'text-[var(--tx)]',
  countText,
  action,
}: {
  label: string;
  value: string;
  valueClassName?: string;
  countText?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2.5 px-1 pb-2 border-b border-[var(--bd)]/80">
      <div className="flex items-baseline flex-wrap gap-x-2 gap-y-0.5 min-w-0">
        <span className="text-[14.5px] font-medium text-[var(--mu)]">{label}:</span>
        <span className={`text-[18.5px] font-semibold tabular-nums leading-snug ${valueClassName}`}>
          {value}
        </span>
        {countText && (
          <span className="text-[13.5px] font-medium text-[var(--mu)] tabular-nums">
            ({countText})
          </span>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function CompactSearchRow({
  value,
  onChange,
  placeholder,
  clearLabel = 'مسح البحث',
  action,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  clearLabel?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2">
      <div className="relative flex-1 min-w-0">
        <Search className="w-4 h-4 text-[var(--mu)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`${inputCls} min-h-[46px] py-2 ps-9 pe-9 text-[15.5px] font-medium`}
        />
        {value && (
          <button
            type="button"
            aria-label={clearLabel}
            onClick={() => onChange('')}
            className="w-10 h-10 inline-flex items-center justify-center rounded-full text-[var(--mu)] hover:bg-[var(--surface-2)] absolute top-1/2 -translate-y-1/2 end-0.5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function CompactListShell({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`bg-[var(--card)] border border-[var(--bd)] rounded-2xl divide-y divide-[var(--bd)]/75 overflow-hidden ${className}`}
    >
      {children}
    </div>
  );
}

export function CompactListRow({
  title,
  titleBadge,
  subtitle,
  subtitleClassName = 'text-[var(--mu)]',
  onOpen,
  action,
  muted = false,
}: {
  title: string;
  titleBadge?: React.ReactNode;
  subtitle: React.ReactNode;
  subtitleClassName?: string;
  onOpen: () => void;
  action?: React.ReactNode;
  muted?: boolean;
}) {
  return (
    <div
      className={`px-3.5 py-2.5 min-h-[64px] flex items-center justify-between gap-3 ${
        muted ? 'bg-[var(--surface-2)]/35' : ''
      }`}
    >
      <button
        type="button"
        onClick={onOpen}
        className="min-w-0 flex-1 min-h-[44px] flex flex-col justify-center text-start cursor-pointer active:opacity-75 transition-opacity"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[17px] font-semibold leading-snug text-[var(--tx)] truncate">
            {title}
          </span>
          {titleBadge}
        </div>
        <div className={`text-[14.5px] font-medium leading-snug tabular-nums mt-0.5 truncate ${subtitleClassName}`}>
          {subtitle}
        </div>
      </button>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
