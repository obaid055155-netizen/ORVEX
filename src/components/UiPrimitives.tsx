import React, { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  Inbox,
  Printer,
  X,
} from 'lucide-react';
import { SCREENS } from '../shared/catalog';
import { currencySymbol, type Lang } from '../lib/i18n';
import { useOrvexNav } from '../lib/navContext';

export const cardCls =
  'bg-[var(--card)] border border-[var(--bd)] rounded-2xl shadow-[var(--sh)]';

export const listGroupCls =
  'bg-[var(--card)] border border-[var(--bd)] rounded-2xl shadow-[var(--sh)] divide-y divide-[var(--bd)]/75 overflow-hidden';

export const listRowCls =
  'px-3.5 py-3 min-h-[58px] flex items-center justify-between gap-2.5 text-start transition-colors hover:bg-[var(--surface-2)]/35 active:bg-[var(--surface-2)]/70';

const CURRENCY_CODE_SET = new Set([
  'SAR',
  'AED',
  'KWD',
  'QAR',
  'BHD',
  'OMR',
  'EGP',
  'JOD',
  'USD',
  'EUR',
  'LBP',
  'IQD',
  'SYP',
  'YER',
  'SDG',
  'LYD',
  'TND',
  'DZD',
  'MAD',
  'MRU',
  'SOS',
  'DJF',
  'KMF',
]);

/**
 * Splits currency or unit suffix (e.g. "1,794.00 SAR" or "2,669.20 ر.س" or "5 صنف")
 * so numbers stay tabular-nums LTR and bold, while currency sits softly beside it.
 */
export function FormattedMoneyValue({
  value,
  lang = 'ar',
  numberClassName = 'text-[18px] font-extrabold tabular-nums tracking-tight leading-tight',
  unitClassName = 'text-[0.68em] font-semibold opacity-80 leading-none',
}: {
  value: string;
  lang?: Lang;
  numberClassName?: string;
  unitClassName?: string;
}) {
  const match = value
    .trim()
    .match(/^(.+?)\s+([A-Za-z]{3}|ر\.س|د\.إ|د\.ك|ج\.م|د\.أ|ل\.ل|د\.ع|ر\.ع|ر\.ق|د\.ب|د\.ت|د\.م|د\.ج|عميل|صنف|محضر|مورد)$/);
  if (!match) {
    return (
      <span dir="auto" className={`${numberClassName} tabular-nums`}>
        {value}
      </span>
    );
  }
  const rawUnit = match[2];
  const displayUnit = CURRENCY_CODE_SET.has(rawUnit.toUpperCase())
    ? currencySymbol(rawUnit.toUpperCase(), lang)
    : rawUnit;
  return (
    <span dir={lang === 'ar' ? 'rtl' : 'ltr'} className="inline-flex items-baseline flex-wrap gap-x-1.5">
      <span dir="ltr" style={{ unicodeBidi: 'isolate' }} className={`${numberClassName} tabular-nums`}>
        {match[1]}
      </span>
      <span className={unitClassName}>{displayUnit}</span>
    </span>
  );
}

export const inputCls =
  'w-full min-h-[46px] rounded-[13px] border border-[var(--border-strong)] bg-[var(--surface-2)] px-3.5 py-2.5 text-[15px] font-medium leading-[1.5] text-[var(--tx)] placeholder:text-[var(--mu)] focus:border-[var(--pri)] focus:bg-[var(--card)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)] transition-all duration-150';

export const btnPrimary =
  'inline-flex items-center justify-center gap-2 min-h-[46px] rounded-[13px] orvex-pri-grad active:scale-[0.98] text-[var(--onpri)] px-4 py-2.5 text-[14px] font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-all duration-150 shadow-[var(--shadow-sm)]';

export const btnSecondary =
  'inline-flex items-center justify-center gap-2 min-h-[46px] rounded-[13px] border border-[var(--border-strong)] bg-[var(--card)] hover:bg-[var(--surface-2)] active:bg-[var(--surface-2)] active:scale-[0.98] text-[var(--tx)] px-4 py-2.5 text-[14px] font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-all duration-150 shadow-[var(--shadow-sm)]';

export const btnDanger =
  'inline-flex items-center justify-center gap-2 min-h-[46px] rounded-[13px] bg-[var(--error-solid)] hover:bg-[var(--error-hover)] active:bg-[var(--error-hover)] active:scale-[0.98] text-[var(--on-error)] px-4 py-2.5 text-[14px] font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-all duration-150 shadow-[var(--shadow-sm)]';

export const btnEmerald =
  'inline-flex items-center justify-center gap-2 min-h-[46px] rounded-[13px] bg-[var(--success-solid)] hover:bg-[var(--success-hover)] active:bg-[var(--success-hover)] active:scale-[0.98] text-[var(--on-success)] px-4 py-2.5 text-[14px] font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-all duration-150 shadow-[var(--shadow-sm)]';

export const btnGold =
  'inline-flex items-center justify-center gap-2 min-h-[46px] rounded-[13px] bg-[var(--warning-solid)] hover:bg-[var(--warning-hover)] active:bg-[var(--warning-hover)] active:scale-[0.98] text-[var(--on-warning)] px-4 py-2.5 text-[14px] font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-all duration-150 shadow-[var(--shadow-sm)]';

export type SemanticTone = 'brand' | 'secondary' | 'income' | 'expense' | 'warning' | 'info' | 'gold' | 'neutral';

const TONE_COLOR_MAP: Record<SemanticTone, { text: string; bgSoft: string; bar: string }> = {
  brand: { text: 'text-[var(--pri)]', bgSoft: 'bg-[var(--primary-soft)]', bar: 'bg-[var(--pri)]' },
  secondary: { text: 'text-[var(--ok)]', bgSoft: 'bg-[var(--secondary-soft)]', bar: 'bg-[var(--success-solid)]' },
  income: { text: 'text-[var(--ok)]', bgSoft: 'bg-[var(--success-soft)]', bar: 'bg-[var(--success-solid)]' },
  expense: { text: 'text-[var(--er)]', bgSoft: 'bg-[var(--error-soft)]', bar: 'bg-[var(--error-solid)]' },
  warning: { text: 'text-[var(--wa)]', bgSoft: 'bg-[var(--warning-soft)]', bar: 'bg-[var(--warning-solid)]' },
  info: { text: 'text-[var(--info)]', bgSoft: 'bg-[var(--info-soft)]', bar: 'bg-[var(--info-solid)]' },
  gold: { text: 'text-[var(--accent)]', bgSoft: 'bg-[var(--accent-soft)]', bar: 'bg-[var(--accent-solid)]' },
  neutral: { text: 'text-[var(--mu)]', bgSoft: 'bg-[var(--neutral-soft)]', bar: 'bg-[var(--neutral)]' },
};

export function Card({
  children,
  className = '',
  padded = true,
}: {
  children: React.ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <div className={`${cardCls} ${padded ? 'p-3.5' : ''} ${className}`}>
      {children}
    </div>
  );
}

export function SectionHeader({
  title,
  subtitle,
  action,
  icon,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-2 min-w-0">
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        {icon && (
          <span className="w-9 h-9 rounded-[var(--r-tile)] bg-[var(--primary-soft)] text-[var(--pri)] inline-flex items-center justify-center shrink-0">
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="text-[20px] font-extrabold text-[var(--tx)] leading-[1.35]">{title}</h2>
          {subtitle && <p className="text-[13.5px] font-medium text-[var(--mu)] mt-0.5 leading-[1.5]">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function Chip({
  label,
  tone = 'neutral',
  className = '',
}: {
  label: string;
  tone?: SemanticTone;
  className?: string;
}) {
  const t = TONE_COLOR_MAP[tone];
  return (
    <span
      className={`inline-flex items-center justify-center rounded-[var(--r-chip)] px-2.5 py-0.5 text-[12.5px] font-semibold leading-[1.4] ${t.bgSoft} ${t.text} ${className}`}
    >
      {label}
    </span>
  );
}

export function ProgressBar({
  pct,
  tone = 'brand',
  heightClass = 'h-2',
  testId,
}: {
  pct: number;
  tone?: SemanticTone;
  heightClass?: string;
  testId?: string;
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  const t = TONE_COLOR_MAP[tone];
  return (
    <div className={`w-full ${heightClass} rounded-[var(--r-chip)] bg-[var(--surface-2)] border border-[var(--bd)] overflow-hidden`}>
      <div
        data-testid={testId}
        style={{ width: `${clamped}%` }}
        className={`h-full rounded-[var(--r-chip)] transition-all duration-300 ${t.bar}`}
      />
    </div>
  );
}

export function QuickAction({
  label,
  icon,
  tone = 'brand',
  onClick,
  delayMs = 0,
}: {
  label: string;
  icon: React.ReactNode;
  tone?: SemanticTone;
  onClick: () => void;
  delayMs?: number;
}) {
  const t = TONE_COLOR_MAP[tone];
  return (
    <button
      type="button"
      style={{ animationDelay: `${delayMs}ms` }}
      onClick={onClick}
      className="min-h-[48px] flex flex-col items-center justify-start gap-1.5 text-center cursor-pointer transition-transform duration-150 active:scale-[0.95] orvex-card-enter"
    >
      <span
        className={`w-12 h-12 rounded-[15px] bg-[var(--card)] border border-[var(--bd)] shadow-[var(--sh)] inline-flex items-center justify-center shrink-0 ${t.text}`}
      >
        {icon}
      </span>
      <span className="text-[12.5px] font-bold text-[var(--tx)] leading-[1.3]">{label}</span>
    </button>
  );
}

export function StatCard({
  label,
  value,
  sub,
  tone = 'brand',
  icon,
  masked = false,
  onToggleMask,
  onClick,
  lang = 'ar',
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: SemanticTone;
  icon?: React.ReactNode;
  masked?: boolean;
  onToggleMask?: () => void;
  onClick?: () => void;
  lang?: Lang;
}) {
  const t = TONE_COLOR_MAP[tone];
  return (
    <div
      className={`relative overflow-hidden ${cardCls} p-3.5 h-full min-h-[86px] flex flex-col justify-between gap-1.5 transition-transform active:scale-[0.98]`}
    >
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {icon && <span className={`shrink-0 ${t.text}`}>{icon}</span>}
          <span className="text-[13px] font-medium text-[var(--mu)] leading-[1.4] truncate">{label}</span>
        </div>
        {onToggleMask && (
          <button
            type="button"
            onClick={onToggleMask}
            aria-label="إظهار أو إخفاء القيمة"
            className="w-7 h-7 inline-flex items-center justify-center rounded-[var(--r-xs)] text-[var(--mu)] active:bg-[var(--surface-2)] cursor-pointer shrink-0 transition-colors"
          >
            {masked ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      <div onClick={onClick} className={`min-w-0 ${onClick ? 'cursor-pointer' : ''}`}>
        <div className={`min-w-0 amt ${t.text}`}>
          {masked ? (
            <span className="text-[20px] font-bold tracking-widest">••••••</span>
          ) : (
            <FormattedMoneyValue
              value={value}
              lang={lang}
              numberClassName="text-[22px] font-bold tabular-nums tracking-tight leading-[1.2]"
              unitClassName="text-[12px] font-medium text-[var(--mu)]"
            />
          )}
        </div>
      </div>

      {sub && <div className="text-[12.5px] font-medium leading-[1.45] text-[var(--mu)]">{sub}</div>}
    </div>
  );
}

export function ModuleCard({
  title,
  value,
  caption,
  icon,
  tone = 'brand',
  catCssVar,
  lang = 'ar',
  masked = false,
  hasSubMenu = false,
  compactHorizontal = false,
  compactTile = false,
  onOpen,
  onOpenMenu,
  testId,
  menuTriggerTestId,
  className = '',
}: {
  title: string;
  value?: string;
  caption?: string;
  icon: React.ReactNode;
  tone?: SemanticTone;
  catCssVar?: string;
  lang?: Lang;
  masked?: boolean;
  hasSubMenu?: boolean;
  compactHorizontal?: boolean;
  compactTile?: boolean;
  onOpen: () => void;
  onOpenMenu?: () => void;
  testId?: string;
  menuTriggerTestId?: string;
  className?: string;
}) {
  const t = TONE_COLOR_MAP[tone];
  const DirChevron = lang === 'ar' ? ChevronLeft : ChevronRight;
  const tintStyle = catCssVar ? ({ '--cat-tint': `var(${catCssVar})` } as React.CSSProperties) : undefined;

  if (compactTile) {
    return (
      <div
        role="button"
        tabIndex={0}
        data-testid={testId}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen();
          }
        }}
        style={tintStyle}
        className={`${cardCls} relative px-3 py-2.5 h-full min-h-[84px] min-w-0 flex flex-col justify-between gap-2 text-start cursor-pointer select-none active:border-[var(--pri)] active:scale-[0.98] transition-all duration-150 ${className}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className={`w-8 h-8 rounded-[10px] inline-flex items-center justify-center shrink-0 ${catCssVar ? 'orvex-cat-icon' : `${t.bgSoft} ${t.text}`}`}>
            {icon}
          </span>
          {hasSubMenu && onOpenMenu && (
            <button
              type="button"
              data-testid={menuTriggerTestId}
              onClick={(e) => {
                e.stopPropagation();
                onOpenMenu();
              }}
              aria-label={`قائمة ${title}`}
              className="w-8 h-8 rounded-[10px] text-[var(--mu)] hover:bg-[var(--surface-2)] active:bg-[var(--surface-2)] active:text-[var(--pri)] inline-flex items-center justify-center cursor-pointer transition-colors -me-1"
            >
              <DirChevron className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="min-w-0">
          <h3 className="text-[14.5px] font-bold text-[var(--tx)] leading-[1.3] truncate">{title}</h3>
          {caption && (
            <p className="text-[12px] text-[var(--mu)] font-medium leading-[1.35] mt-0.5 truncate">{caption}</p>
          )}
        </div>
      </div>
    );
  }

  if (compactHorizontal) {
    return (
      <div
        role="button"
        tabIndex={0}
        data-testid={testId}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen();
          }
        }}
        style={tintStyle}
        className={`${cardCls} px-3.5 py-2.5 h-full min-h-[60px] min-w-0 flex items-center justify-between gap-2.5 cursor-pointer select-none active:border-[var(--pri)] active:scale-[0.99] transition-all duration-150 ${className}`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1 text-start">
          <span className={`w-10 h-10 inline-flex items-center justify-center shrink-0 ${catCssVar ? 'orvex-cat-icon' : `${t.bgSoft} ${t.text} rounded-[var(--r-tile)]`}`}>
            {icon}
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-[16px] font-bold text-[var(--tx)] leading-[1.35]">{title}</h3>
            {caption && (
              <div className="text-[12.5px] font-medium text-[var(--mu)] leading-[1.45] mt-0.5">{masked ? '••••' : caption}</div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {value && (
            <span className={`text-[15px] font-bold tabular-nums amt ${t.text}`}>
              {masked ? '••••' : <FormattedMoneyValue value={value} lang={lang} numberClassName="text-[15px] font-bold tabular-nums" />}
            </span>
          )}
          {hasSubMenu && onOpenMenu ? (
            <button
              type="button"
              data-testid={menuTriggerTestId}
              onClick={(e) => {
                e.stopPropagation();
                onOpenMenu();
              }}
              aria-label={`قائمة ${title}`}
              className="w-8 h-8 rounded-[var(--r-sm)] bg-[var(--surface-2)] active:bg-[var(--primary-soft)] text-[var(--mu)] active:text-[var(--pri)] inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <DirChevron className="w-4 h-4" />
            </button>
          ) : (
            <DirChevron className="w-4 h-4 text-[var(--mu)] shrink-0" aria-hidden="true" />
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={testId}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      style={tintStyle}
      className={`${cardCls} p-3.5 h-full min-h-[82px] min-w-0 flex flex-col justify-between gap-2 cursor-pointer select-none active:border-[var(--pri)] active:scale-[0.98] transition-all duration-150 ${className}`}
    >
      <div className="flex items-start justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0 flex-1 text-start">
          <span className={`w-9 h-9 inline-flex items-center justify-center shrink-0 ${catCssVar ? 'orvex-cat-icon' : `${t.bgSoft} ${t.text} rounded-[var(--r-sm)]`}`}>
            {icon}
          </span>
          <h3 className="text-[16px] font-semibold text-[var(--tx)] leading-[1.35] min-w-0">{title}</h3>
        </div>

        {hasSubMenu && onOpenMenu ? (
          <button
            type="button"
            data-testid={menuTriggerTestId}
            onClick={(e) => {
              e.stopPropagation();
              onOpenMenu();
            }}
            aria-label={`قائمة ${title}`}
            className="w-8 h-8 rounded-[var(--r-xs)] bg-[var(--surface-2)] active:bg-[var(--primary-soft)] text-[var(--mu)] active:text-[var(--pri)] inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <DirChevron className="w-3.5 h-3.5" />
          </button>
        ) : (
          <DirChevron className="w-3.5 h-3.5 text-[var(--mu)] shrink-0 mt-1" aria-hidden="true" />
        )}
      </div>

      {(value || caption) && (
        <div className="text-start min-w-0 flex items-baseline justify-between gap-1.5">
          {value ? (
            <div className={`min-w-0 amt ${t.text}`}>
              {masked ? (
                <span className="text-[16px] font-bold tracking-widest">••••••</span>
              ) : (
                <FormattedMoneyValue
                  value={value}
                  lang={lang}
                  numberClassName="text-[16px] font-bold tabular-nums tracking-tight leading-tight"
                />
              )}
            </div>
          ) : (
            <span className="text-[12.5px] font-medium text-[var(--mu)] leading-[1.45]">{masked ? '••••' : caption}</span>
          )}
        </div>
      )}
    </div>
  );
}

export function AlertItem({
  title,
  detail,
  dateLabel,
  icon,
  tone = 'warning',
  disabled = false,
  onClick,
}: {
  title: string;
  detail: string;
  dateLabel?: string;
  icon: React.ReactNode;
  tone?: SemanticTone;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const t = TONE_COLOR_MAP[tone];
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`w-full min-h-[60px] p-3 rounded-[var(--r-control)] border border-[var(--bd)] bg-[var(--surface-2)] active:border-[var(--pri)] text-start min-w-0 flex items-start gap-2.5 transition-colors ${
        disabled ? 'opacity-70 cursor-default' : 'cursor-pointer active:scale-[0.98]'
      }`}
    >
      <span className={`w-8 h-8 rounded-[var(--r-sm)] inline-flex items-center justify-center shrink-0 ${t.bgSoft} ${t.text}`}>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2 min-w-0">
          <span className="font-bold text-[14px] text-[var(--tx)] leading-snug">{title}</span>
          {dateLabel && (
            <span dir="ltr" className="text-[12px] font-medium tabular-nums text-[var(--mu)] shrink-0">
              {dateLabel}
            </span>
          )}
        </div>
        <div className="text-[12.5px] font-medium text-[var(--mu)] mt-0.5 leading-snug">{detail}</div>
      </div>
    </button>
  );
}

/**
 * Official ORVEX Brand Logo SVG:
 * Full disc intersected by an X gap with the bottom sector highlighted in official brand orange,
 * paired cleanly with the light, wide-tracked ORVEX wordmark when requested.
 */
export function OrvexLogo({
  size = 36,
  showWordmark = false,
  logoDataUrl,
  variant = 'hero',
}: {
  size?: number;
  showWordmark?: boolean;
  logoDataUrl?: string;
  variant?: 'hero' | 'app' | 'plain';
}) {
  const rawUid = useId().replace(/:/g, '');
  const gradId = `orv_g_${rawUid}`;
  const sqId = `orv_s_${rawUid}`;
  const hasCustom = Boolean(logoDataUrl && logoDataUrl.startsWith('data:image/'));

  const svgNode = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className="shrink-0"
      aria-label="شعار أورفكس"
    >
      <defs>
        <linearGradient id={gradId} x1="0.15" y1="0.2" x2="0.85" y2="0.85">
          <stop offset="0%" stopColor="#1DB0A9" />
          <stop offset="55%" stopColor="#0E8884" />
          <stop offset="100%" stopColor="#086464" />
        </linearGradient>
        <linearGradient id={sqId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#26C2BA" />
          <stop offset="100%" stopColor="#129691" />
        </linearGradient>
      </defs>
      <path
        d="M11 33.5 L25.5 48 L53 16"
        fill="none"
        stroke={`url(#${gradId})`}
        strokeWidth="12.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M11 33.5 L25.5 48 L35.5 36.5"
        fill="none"
        stroke={`url(#${sqId})`}
        strokeWidth="12.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.94"
      />
    </svg>
  );

  const badgeNode = hasCustom ? (
    <img
      src={logoDataUrl}
      alt="شعار المنشأة"
      style={{ width: size, height: size }}
      className="rounded-[var(--r-tile)] object-cover border border-[var(--bd)] bg-[var(--card)] shrink-0 shadow-[var(--shadow-sm)]"
    />
  ) : variant === 'app' ? (
    <span
      style={{ width: size, height: size }}
      className="rounded-[var(--r-tile)] border border-[var(--bd)] bg-[var(--card)] inline-flex items-center justify-center shrink-0 shadow-[var(--shadow-sm)] p-1"
    >
      {svgNode}
    </span>
  ) : (
    <span
      style={{ width: size, height: size }}
      className="inline-flex items-center justify-center shrink-0"
    >
      {svgNode}
    </span>
  );

  return (
    <div className="inline-flex items-center gap-2 shrink-0">
      {badgeNode}
      {showWordmark && (
        <div className="min-w-0 leading-tight">
          <div className="font-semibold text-[15px] text-[var(--tx)] tracking-tight">
            ORVEX <span className="opacity-45 font-normal">|</span> أورفكس
          </div>
        </div>
      )}
    </div>
  );
}

export function ScreenHeader({
  code,
  lang,
  title: titleOverride,
  subtitle,
  actions,
  onBack,
  hideBack = false,
}: {
  code: string;
  lang: Lang;
  title?: string;
  subtitle?: string;
  actions?: React.ReactNode;
  onBack?: () => void;
  hideBack?: boolean;
}) {
  const nav = useOrvexNav();
  const meta = SCREENS.find((s) => s.code === code);
  const title = titleOverride || (meta ? (lang === 'ar' ? meta.nameAr : meta.nameEn) : code);
  const goal = subtitle !== undefined ? subtitle : meta?.goalAr || '';
  const hasUnifiedTopBar = Boolean(nav && code !== 'ORV-007');
  const showBack = !hideBack && !hasUnifiedTopBar && code !== 'ORV-007' && Boolean(onBack || nav?.canGoBack);
  const BackIcon = lang === 'ar' ? ArrowRight : ArrowLeft;
  const backDest = nav?.previousTitle ? `${lang === 'ar' ? 'رجوع إلى:' : 'Back to:'} ${nav.previousTitle}` : lang === 'ar' ? 'رجوع' : 'Back';

  if (hasUnifiedTopBar && !goal && !actions) {
    return null;
  }

  return (
    <div className={`flex flex-col gap-2 ${hasUnifiedTopBar ? 'mb-0.5' : 'mb-1.5'}`}>
      {!hasUnifiedTopBar && (
        <div className="min-w-0">
          {showBack && (
            <div className="mb-2 flex items-center gap-2 no-print">
              <button
                type="button"
                data-testid="screen-back-btn"
                onClick={() => (onBack ? onBack() : nav?.goBack())}
                className="inline-flex items-center gap-2 min-h-[44px] px-3.5 py-1.5 rounded-[12px] border border-[var(--bd)] bg-[var(--card)] shadow-[var(--shadow-sm)] active:border-[var(--pri)] text-[13px] font-bold text-[var(--tx)] whitespace-nowrap shrink-0 cursor-pointer transition-colors active:scale-95"
              >
                <BackIcon className="w-4 h-4 text-[var(--pri)]" strokeWidth={2.2} />
                <span>{lang === 'ar' ? 'رجوع' : 'Back'}</span>
                {nav?.previousTitle && (
                  <span className="text-[var(--mu)] font-medium text-[12px]">
                    · {nav.previousTitle}
                  </span>
                )}
              </button>
            </div>
          )}
          <h1 className="text-[25px] font-extrabold text-[var(--tx)] tracking-tight leading-[1.3] text-balance" title={backDest}>
            {title}
          </h1>
          {goal && <p className="text-[14px] font-medium text-[var(--mu)] mt-1 leading-[1.5]">{goal}</p>}
          {actions && <div className="flex flex-wrap items-center gap-2 shrink-0 pt-2">{actions}</div>}
        </div>
      )}
      {hasUnifiedTopBar && (goal || actions) && (
        <div className="rounded-2xl bg-[var(--card)]/90 border border-[var(--bd)] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-[var(--shadow-sm)]">
          {goal && (
            <p className="text-[12.5px] font-semibold text-[var(--mu)] leading-snug min-w-0 flex-1 tabular-nums">
              {goal}
            </p>
          )}
          {actions && (
            <div className="flex flex-wrap items-center gap-1.5 shrink-0 [&>button]:min-h-[40px] [&>button]:px-3.5 [&>button]:py-2 [&>button]:text-[13px] [&>div>button]:min-h-[40px] [&>div>button]:px-3.5 [&>div>button]:py-2 [&>div>button]:text-[13px]">
              {actions}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface SectionTabItem {
  id: string;
  label: string;
  count?: number;
  icon?: React.ReactNode;
}

export function SectionTabs({
  tabs,
  activeId,
  onSelect,
}: {
  tabs: SectionTabItem[];
  activeId: string;
  onSelect: (id: string) => void;
}) {
  if (tabs.length === 0) return null;
  return (
    <div className="no-print mb-1.5 w-full max-w-full min-w-0">
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1 w-full max-w-full min-w-0 px-0.5">
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelect(tab.id)}
              className={`inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-[12px] text-[13.5px] whitespace-nowrap shrink-0 transition-all duration-150 active:scale-[0.97] cursor-pointer shadow-[var(--shadow-sm)] ${
                active
                  ? 'orvex-pri-grad font-extrabold text-[var(--onpri)]'
                  : 'bg-[var(--card)] border border-[var(--bd)] text-[var(--tx)]/80 active:text-[var(--tx)] font-bold hover:border-[var(--pri)]/40'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && (
                <span className={`tabular-nums text-[12.5px] font-bold ${active ? 'opacity-90' : 'text-[var(--pri)]'}`}>
                  ({tab.count})
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export type MetricAccent = 'default' | 'mint' | 'emerald' | 'teal' | 'coral' | 'orange' | 'gold' | 'sky' | 'purple';

export function EyeMetricCard({
  label,
  value,
  sub,
  tone = 'default',
  accent,
  masked,
  onToggleMask,
  onClick,
  icon,
  progressPct,
  className = '',
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'default' | 'indigo' | 'emerald' | 'amber' | 'rose';
  accent?: MetricAccent;
  masked: boolean;
  onToggleMask: () => void;
  onClick?: () => void;
  icon?: React.ReactNode;
  progressPct?: number;
  className?: string;
}) {
  const resolvedAccent: MetricAccent =
    accent ||
    (tone === 'indigo'
      ? 'mint'
      : tone === 'emerald'
        ? 'emerald'
        : tone === 'amber'
          ? 'orange'
          : tone === 'rose'
            ? 'coral'
            : 'default');

  const semanticMap: Record<MetricAccent, SemanticTone> = {
    default: 'brand',
    mint: 'brand',
    emerald: 'income',
    teal: 'income',
    coral: 'expense',
    orange: 'warning',
    gold: 'gold',
    sky: 'info',
    purple: 'info',
  };

  const semantic = TONE_COLOR_MAP[semanticMap[resolvedAccent] || 'brand'];
  const barWidth = typeof progressPct === 'number' ? Math.max(8, Math.min(100, progressPct)) : 0;

  return (
    <div
      className={`relative overflow-hidden ${cardCls} p-3 h-full min-h-[86px] flex flex-col justify-between gap-1 transition-transform active:scale-[0.98] ${className}`}
    >
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        {icon ? (
          <span className={`w-7 h-7 rounded-[var(--r-xs)] bg-[var(--surface-2)] inline-flex items-center justify-center shrink-0 ${semantic.text}`}>
            {icon}
          </span>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={onToggleMask}
          aria-label="إظهار أو إخفاء القيمة"
          className="w-7 h-7 inline-flex items-center justify-center rounded-[var(--r-xs)] text-[var(--mu)] active:bg-[var(--surface-2)] cursor-pointer shrink-0 transition-colors"
        >
          {masked ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>
      </div>

      <div onClick={onClick} className={`min-w-0 space-y-0.5 ${onClick ? 'cursor-pointer' : ''}`}>
        <div className="text-[12.5px] font-semibold text-[var(--mu)] leading-snug min-w-0">{label}</div>
        <div className={`min-w-0 amt ${semantic.text}`}>
          {masked ? (
            <span className="text-[15.5px] font-extrabold tracking-widest">••••••</span>
          ) : (
            <FormattedMoneyValue
              value={value}
              numberClassName="text-[17px] font-extrabold tabular-nums tracking-tight leading-tight"
            />
          )}
        </div>
      </div>

      {sub ? (
        <div className="text-[12px] font-medium leading-snug text-[var(--mu)] min-w-0">{sub}</div>
      ) : (
        <div className="h-0.5" />
      )}

      {barWidth > 0 && (
        <div className="w-full h-[2px] rounded-[var(--r-chip)] bg-[var(--surface-2)] overflow-hidden">
          <div style={{ width: `${barWidth}%` }} className={`h-full rounded-[var(--r-chip)] ${semantic.bar} opacity-70`} />
        </div>
      )}
    </div>
  );
}

export function CollapsibleSection({
  id,
  title,
  subtitle,
  collapsed,
  onToggle,
  headerRight,
  bare = false,
  icon,
  children,
}: {
  id: string;
  title: string;
  subtitle?: string;
  collapsed: boolean;
  onToggle: () => void;
  headerRight?: React.ReactNode;
  bare?: boolean;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      data-testid={`dash-section-${id}`}
      data-collapsed={collapsed ? 'true' : 'false'}
      className={bare ? (collapsed ? `${cardCls} px-3.5 py-2.5` : 'space-y-2.5') : cardCls}
    >
      <div
        className={
          bare
            ? collapsed
              ? ''
              : 'px-0.5'
            : collapsed
              ? 'px-3.5 py-2.5'
              : 'px-3.5 pt-3 pb-2.5 border-b border-[var(--bd)]'
        }
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex items-start gap-2.5 flex-1">
            {icon && (
              <span className="w-8 h-8 rounded-[var(--r-sm)] bg-[var(--primary-soft)] text-[var(--pri)] inline-flex items-center justify-center shrink-0">
                {icon}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <h2 className="font-bold text-[20px] text-[var(--tx)] leading-[1.35]">{title}</h2>
              {!collapsed && subtitle && (
                <p className="text-[13px] font-medium text-[var(--mu)] mt-0.5 leading-[1.45]">{subtitle}</p>
              )}
            </div>
          </div>

          <button
            type="button"
            data-testid={`dash-toggle-${id}`}
            aria-expanded={!collapsed}
            aria-controls={`dash-body-${id}`}
            aria-label={collapsed ? `إظهار قسم ${title}` : `إخفاء قسم ${title}`}
            onClick={onToggle}
            title={collapsed ? `إظهار قسم ${title}` : `إخفاء قسم ${title}`}
            className="inline-flex items-center justify-center min-w-[48px] min-h-[48px] rounded-[var(--r-sm)] border border-[var(--bd)] bg-[var(--surface-2)] active:border-[var(--pri)] text-[var(--mu)] cursor-pointer transition-all active:scale-[0.97] shrink-0"
          >
            {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>

        {!collapsed && headerRight && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">{headerRight}</div>
        )}
      </div>

      <div
        id={`dash-body-${id}`}
        data-testid={`dash-body-${id}`}
        aria-hidden={collapsed}
        className={`grid transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none ${
          collapsed ? 'grid-rows-[0fr] opacity-0 pointer-events-none' : 'grid-rows-[1fr] opacity-100'
        }`}
      >
        <div className="overflow-hidden">
          <div className={bare ? '' : 'p-3.5'}>{children}</div>
        </div>
      </div>
    </section>
  );
}

/**
 * Responsive BottomSheet on mobile (Desert Sand card surface + 26px top radius + grip bar)
 */
export function BottomSheet({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-[var(--backdrop)] backdrop-blur-[2px] no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`w-full ${wide ? 'max-w-[460px]' : 'max-w-[440px]'} bg-[var(--card)] border-t border-x border-[var(--border-strong)] rounded-t-[var(--r-sheet)] shadow-[var(--shadow-sheet)] max-h-[min(90dvh,calc(var(--app-vvh,100dvh)-12px))] flex flex-col overflow-hidden orvex-sheet-enter`}
      >
        {/* Mobile Drag Handle */}
        <div className="flex justify-center pt-3 pb-1.5 shrink-0">
          <span className="w-12 h-1.5 rounded-full bg-[var(--bd)]" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-2.5 px-4 py-2.5 border-b border-[var(--bd)] shrink-0">
          <div className="min-w-0 pt-0.5">
            <h3 className="font-bold text-[17px] text-[var(--tx)] leading-[1.4]">{title}</h3>
            {subtitle && <p className="text-[13.5px] font-medium text-[var(--mu)] mt-0.5 leading-[1.5]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-[12px] text-[var(--mu)] hover:bg-[var(--surface-2)] active:bg-[var(--surface-2)] cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className={`p-4 overflow-y-auto flex-1 ${!footer ? 'pb-[max(1.25rem,env(safe-area-inset-bottom))]' : ''}`}>{children}</div>

        {/* Sticky Bottom Footer */}
        {footer && (
          <div className="shrink-0 sticky bottom-0 bg-[var(--card)]/98 backdrop-blur-md border-t border-[var(--bd)] px-4 py-3 pb-[max(0.85rem,env(safe-area-inset-bottom))] flex flex-wrap items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmSheet({
  open,
  title,
  message,
  confirmLabel = 'تأكيد',
  cancelLabel = 'إلغاء',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'brand' | 'warning';
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const confirmBtnCls =
    tone === 'danger' ? btnDanger : tone === 'warning' ? btnGold : btnPrimary;
  return (
    <BottomSheet
      open={open}
      title={title}
      onClose={busy ? () => undefined : onCancel}
      footer={
        <div className="w-full grid grid-cols-2 gap-2">
          <button type="button" disabled={busy} onClick={onCancel} className={`${btnSecondary} w-full`}>
            {cancelLabel}
          </button>
          <button type="button" disabled={busy} onClick={onConfirm} className={`${confirmBtnCls} w-full`}>
            {busy ? '...' : confirmLabel}
          </button>
        </div>
      }
    >
      <p className="text-[14px] font-medium text-[var(--mu)] leading-relaxed">{message}</p>
    </BottomSheet>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  wide = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <BottomSheet open={open} title={title} onClose={onClose} wide={wide}>
      {children}
    </BottomSheet>
  );
}

export function EmptyState({ text, action, bare = false }: { text: string; action?: React.ReactNode; bare?: boolean }) {
  return (
    <div className={`${bare ? '' : cardCls} p-6 text-center text-[15px] font-medium text-[var(--mu)] flex flex-col items-center gap-2.5`}>
      <span className="w-11 h-11 rounded-[var(--r-control)] bg-[var(--surface-2)] text-[var(--mu)] inline-flex items-center justify-center">
        <Inbox className="w-5 h-5" />
      </span>
      <p className="max-w-md leading-[1.6]">{text}</p>
      {action}
    </div>
  );
}

export function PrintButton({ label = 'طباعة / PDF' }: { label?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className={`${btnSecondary} no-print`}>
      <Printer className="w-4 h-4" />
      <span>{label}</span>
    </button>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-[var(--r-chip)] border transition-colors duration-150 disabled:opacity-50 ${
        checked
          ? 'bg-[var(--primary-solid)] border-[var(--primary-solid)]'
          : 'bg-[var(--surface-2)] border-[var(--border-strong)]'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-sm transition-transform duration-150 ${
          checked ? '-translate-x-5' : '-translate-x-0.5'
        }`}
      />
    </button>
  );
}
