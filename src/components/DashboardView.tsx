import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BadgePercent,
  Banknote,
  BarChart2,
  Bell,
  BookOpen,
  Boxes,
  Building2,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  Coins,
  CreditCard,
  Eye,
  EyeOff,
  FilePlus2,
  FileWarning,
  HandCoins,
  Layers,
  Landmark,
  LockKeyhole,
  MoreHorizontal,
  PackagePlus,
  ReceiptText,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Target,
  TrendingUp,
  Truck,
  UserCheck,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import { currencySymbol, formatDateAr, formatInt, formatMoney, formatNotificationText, formatNum, labelKind } from '../lib/i18n';
import { ORVEX_MENU_MODULES, type MainMenuModuleDef } from '../lib/navContext';
import { ROLE_CATALOG } from '../shared/catalog';
import type { DashboardRoleLayout, DashboardSectionId, RoleKey } from '../shared/types';
import {
  BottomSheet,
  Chip,
  EmptyState,
  FormattedMoneyValue,
  ModuleCard,
  ProgressBar,
  QuickAction,
  SectionTabs,
  type SemanticTone,
  btnPrimary,
  btnSecondary,
  cardCls,
  inputCls,
} from './UiPrimitives';
import { SmartAnalyticsPanel } from './SmartAnalyticsPanel';

const HOME_MODULE_IDS = [
  'sales',
  'purchases',
  'customers',
  'suppliers',
  'inventory',
  'custody',
  'accounting',
];

const DEFAULT_ORDER: DashboardSectionId[] = [
  'daily_summary',
  'core_modules',
  'recent_activity',
  'trial_quota',
];

const SECTION_LABELS: Record<string, { title: string; desc: string }> = {
  core_modules: {
    title: 'الأقسام',
    desc: 'الوصول السريع للأقسام المعتمدة حسب صلاحياتك',
  },
  daily_summary: {
    title: 'الملخص اليومي والمؤشرات',
    desc: 'مبيعات اليوم وأهم المؤشرات المالية والرقابية',
  },
  recent_activity: {
    title: 'آخر العمليات والتفاصيل',
    desc: 'الأداء والأهداف وآخر الفواتير والسندات المرحلة',
  },
};

const MODULE_TINT_VAR: Record<string, string> = {
  sales: '--cat-sales',
  customers: '--cat-customers',
  suppliers: '--cat-purchases',
  purchases: '--cat-purchases',
  inventory: '--cat-inventory',
  accounting: '--cat-accounting',
  reports: '--cat-reports',
  custody: '--cat-custody',
  users_roles: '--cat-users',
  company_activity: '--cat-activity',
  settings: '--cat-settings',
};

const MODULE_UNIQUE_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  sales: Store,
  customers: UserCheck,
  suppliers: Truck,
  purchases: ShoppingBag,
  inventory: Boxes,
  accounting: BookOpen,
  reports: BarChart2,
  custody: Coins,
  users_roles: ShieldCheck,
  company_activity: Activity,
};

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function getModuleSemanticTone(tone: MainMenuModuleDef['accentTone'], modId?: string): SemanticTone {
  if (modId === 'sales' || modId === 'accounting') return 'income';
  if (modId === 'purchases' || modId === 'suppliers') return 'warning';
  if (modId === 'custody') return 'gold';
  if (modId === 'inventory') return 'secondary';
  if (modId === 'customers' || modId === 'reports') return 'brand';
  if (modId === 'users_roles' || modId === 'company_activity') return 'info';
  if (modId === 'settings') return 'neutral';
  if (tone === 'gold') return 'gold';
  if (tone === 'debt') return 'expense';
  return 'brand';
}

function getQuickActionVisual(screen: string, tone: string): { icon: React.ReactNode; tone: SemanticTone } {
  if (screen === 'ORV-013') return { icon: <FilePlus2 className="w-6 h-6" />, tone: 'brand' };
  if (screen === 'ORV-026' || screen === 'ORV-072') return { icon: <HandCoins className="w-6 h-6" />, tone: 'income' };
  if (screen === 'ORV-068') return { icon: <ReceiptText className="w-6 h-6" />, tone: 'expense' };
  if (screen === 'ORV-023') return { icon: <UserPlus className="w-6 h-6" />, tone: 'info' };
  if (screen === 'ORV-037') return { icon: <PackagePlus className="w-6 h-6" />, tone: 'warning' };
  if (screen === 'ORV-052' || screen === 'ORV-053') return { icon: <ClipboardCheck className="w-6 h-6" />, tone: 'secondary' };
  if (screen === 'ORV-021') return { icon: <RotateCcw className="w-6 h-6" />, tone: 'expense' };
  if (screen === 'ORV-066') return { icon: <LockKeyhole className="w-6 h-6" />, tone: 'neutral' };
  if (screen === 'ORV-089') return { icon: <Calculator className="w-6 h-6" />, tone: 'info' };
  if (['ORV-058', 'ORV-063', 'ORV-109'].includes(screen)) return { icon: <Target className="w-6 h-6" />, tone: 'gold' };
  if (tone === 'primary' || tone === 'emerald') return { icon: <BadgePercent className="w-6 h-6" />, tone: 'brand' };
  return { icon: <Layers className="w-6 h-6" />, tone: 'info' };
}

function getKpiIcon(key: string): React.ReactNode {
  switch (key) {
    case 'profit':
      return (
        <svg viewBox="0 0 24 24" className="w-[21px] h-[21px]" fill="none" aria-hidden="true">
          <path d="M4 11.5L9.5 6.5L13 9.5L19.5 3.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M15.5 3.5H19.5V7.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="4" y="16" width="3.2" height="4.5" rx="1" fill="currentColor" opacity="0.7" />
          <rect x="9.5" y="13.5" width="3.2" height="7" rx="1" fill="currentColor" opacity="0.85" />
          <rect x="15" y="10.5" width="3.2" height="10" rx="1" fill="currentColor" />
        </svg>
      );
    case 'custody':
      return (
        <svg viewBox="0 0 24 24" className="w-[21px] h-[21px]" fill="none" aria-hidden="true">
          <rect x="4" y="4.5" width="13.5" height="15" rx="2.5" stroke="currentColor" strokeWidth="1.9" />
          <path d="M7.5 9H13.5M7.5 12.5H11.5M7.5 16H11.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <rect x="13" y="11" width="7" height="5" rx="1.5" fill="var(--info-soft)" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="15.7" cy="13.5" r="0.9" fill="currentColor" />
        </svg>
      );
    case 'ar':
      return (
        <svg viewBox="0 0 24 24" className="w-[21px] h-[21px]" fill="none" aria-hidden="true">
          <path
            d="M10.35 4.25C11.08 2.98 12.92 2.98 13.65 4.25L20.55 16.2C21.28 17.47 20.36 19.05 18.9 19.05H5.1C3.64 19.05 2.72 17.47 3.45 16.2L10.35 4.25Z"
            fill="currentColor"
          />
          <path d="M12 8.7V13.1" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" />
          <circle cx="12" cy="15.8" r="1.15" fill="#FFFFFF" />
        </svg>
      );
    case 'expenses':
      return (
        <svg viewBox="0 0 24 24" className="w-[21px] h-[21px]" fill="none" aria-hidden="true">
          <path
            d="M12 2.6L19.8 7.1V16.9L12 21.4L4.2 16.9V7.1L12 2.6Z"
            fill="currentColor"
          />
          <path d="M8.5 9.2L12 12L15.5 9.2M12 12V16.5" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'collections':
      return <HandCoins className="w-5 h-5" />;
    case 'purchases':
      return <Truck className="w-5 h-5" />;
    case 'inv':
      return <Boxes className="w-5 h-5" />;
    case 'ap':
      return <CreditCard className="w-5 h-5" />;
    case 'cash':
      return <Landmark className="w-5 h-5" />;
    default:
      return <BarChart2 className="w-5 h-5" />;
  }
}

export function DashboardView({ ctx }: { ctx: AppCtx }) {
  const maskStorageKey = `orvex_hide_amounts:${ctx.user.tenantId}:${ctx.user.id}`;
  const hiddenStorageKey = `orvex_dash_hidden:${ctx.user.tenantId}:${ctx.user.id}`;
  const orderStorageKey = `orvex_dash_order:${ctx.user.tenantId}:${ctx.user.id}`;
  const pulseCollapsedKey = `orvex_pulse_collapsed:${ctx.user.tenantId}:${ctx.user.id}`;
  const pulseMaskedKeysKey = `orvex_pulse_masked_keys:${ctx.user.tenantId}:${ctx.user.id}`;

  const [numbersMasked, setNumbersMasked] = useState<boolean>(() =>
    readJsonStorage<boolean>(maskStorageKey, false),
  );
  const [pulseCollapsed, setPulseCollapsed] = useState<boolean>(() =>
    readJsonStorage<boolean>(pulseCollapsedKey, false),
  );
  const [pulseTab, setPulseTab] = useState<'metrics' | 'perf' | 'todo'>('metrics');
  const [maskedMetricKeys, setMaskedMetricKeys] = useState<Record<string, boolean>>(() =>
    readJsonStorage<Record<string, boolean>>(pulseMaskedKeysKey, {}),
  );
  const [userHidden, setUserHidden] = useState<Record<string, boolean>>(() =>
    readJsonStorage<Record<string, boolean>>(hiddenStorageKey, {}),
  );
  const [userOrder, setUserOrder] = useState<string[]>(() =>
    readJsonStorage<string[]>(orderStorageKey, []),
  );
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [allMetricsOpen, setAllMetricsOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsTab, setDetailsTab] = useState<'activity' | 'performance' | 'followup'>('activity');
  const [showAllTargets, setShowAllTargets] = useState(false);
  const [showAllActivities, setShowAllActivities] = useState(false);

  // Module Internal Sub-Menu Sheet State
  const [activeSubMenuMod, setActiveSubMenuMod] = useState<MainMenuModuleDef | null>(null);

  // Layout Customizer Modal State
  const [customizerOpen, setCustomizerOpen] = useState(false);
  const [customTab, setCustomTab] = useState<'personal' | 'admin'>('personal');
  const canAdminCustomize = ctx.user.roleKey !== 'platform' && (ctx.can('ORV-082', 'edit') || ctx.can('ORV-110', 'edit'));
  const [adminTargetRole, setAdminTargetRole] = useState<RoleKey>('sales');
  const [adminLayoutDraft, setAdminLayoutDraft] = useState<DashboardRoleLayout>({
    roleKey: 'sales',
    hiddenSections: [],
    sectionOrder: [...DEFAULT_ORDER],
  });
  const [savingAdminLayout, setSavingAdminLayout] = useState(false);

  useEffect(() => {
    setNumbersMasked(readJsonStorage<boolean>(maskStorageKey, false));
    setPulseCollapsed(readJsonStorage<boolean>(pulseCollapsedKey, false));
    setMaskedMetricKeys(readJsonStorage<Record<string, boolean>>(pulseMaskedKeysKey, {}));
    setUserHidden(readJsonStorage<Record<string, boolean>>(hiddenStorageKey, {}));
    setUserOrder(readJsonStorage<string[]>(orderStorageKey, []));
  }, [maskStorageKey, pulseCollapsedKey, pulseMaskedKeysKey, hiddenStorageKey, orderStorageKey]);

  const toggleGlobalMask = () => {
    setNumbersMasked((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(maskStorageKey, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
  };

  const togglePulseCollapsed = () => {
    setPulseCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(pulseCollapsedKey, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
  };

  const toggleMetricMask = (key: string) => {
    setMaskedMetricKeys((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem(pulseMaskedKeysKey, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
  };

  useEffect(() => {
    if (!customizerOpen || customTab !== 'admin' || !canAdminCustomize) return;
    apiFetch<{ layout: DashboardRoleLayout }>(`/api/dashboard/layout?roleKey=${adminTargetRole}`)
      .then((res) => {
        if (res.layout) setAdminLayoutDraft(res.layout);
      })
      .catch(() => undefined);
  }, [customizerOpen, customTab, adminTargetRole, canAdminCustomize]);

  const dash = ctx.dashboard;
  const proj = dash?.roleProjection;
  const m = (dash?.metrics || {}) as Record<string, number | boolean>;
  const curr = ctx.settings.currency || 'SAR';
  const rk = ctx.user.roleKey;
  const DirChevron = ctx.lang === 'ar' ? ChevronLeft : ChevronRight;

  const isSectionCollapsed = (sectionId: string): boolean => {
    if (Object.prototype.hasOwnProperty.call(userHidden, sectionId)) {
      return Boolean(userHidden[sectionId]);
    }
    if (proj?.adminLayout?.hiddenSections?.includes(sectionId)) {
      return true;
    }
    return false;
  };

  const toggleSection = (sectionId: string) => {
    setUserHidden((prev) => {
      const currentlyCollapsed = isSectionCollapsed(sectionId);
      const next = { ...prev, [sectionId]: !currentlyCollapsed };
      try {
        window.localStorage.setItem(hiddenStorageKey, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
  };

  const restoreAllSections = () => {
    const next: Record<string, boolean> = {};
    for (const id of DEFAULT_ORDER) next[id] = false;
    setUserHidden(next);
    setUserOrder([]);
    try {
      window.localStorage.setItem(hiddenStorageKey, JSON.stringify(next));
      window.localStorage.removeItem(orderStorageKey);
    } catch {
      // Ignore quota errors
    }
  };

  const effectiveOrder = useMemo(() => {
    const base = userOrder.length > 0 ? userOrder : DEFAULT_ORDER;
    const valid = base.filter((s) => DEFAULT_ORDER.includes(s as DashboardSectionId) && s !== 'trial_quota');
    const missing = DEFAULT_ORDER.filter((s) => s !== 'trial_quota' && !valid.includes(s));
    return [...valid, ...missing] as DashboardSectionId[];
  }, [userOrder]);

  const movePersonalSection = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= effectiveOrder.length) return;
    const next = [...effectiveOrder];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    setUserOrder(next);
    try {
      window.localStorage.setItem(orderStorageKey, JSON.stringify(next));
    } catch {
      // Ignore
    }
  };

  const moveAdminSection = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= adminLayoutDraft.sectionOrder.length) return;
    const next = [...adminLayoutDraft.sectionOrder];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    setAdminLayoutDraft((prev) => ({ ...prev, sectionOrder: next }));
  };

  // Permitted Canonical Main Sections
  const homeModules = useMemo(() => {
    const isSolo = ctx.settings.operationMode === 'solo';
    const targetIds = rk === 'platform' ? ['settings'] : HOME_MODULE_IDS;
    return targetIds
      .filter((id) => !(isSolo && id === 'users_roles'))
      .map((id) => ORVEX_MENU_MODULES.find((mod) => mod.id === id))
      .filter((mod): mod is MainMenuModuleDef => Boolean(mod))
      .filter((mod) => mod.screenCodes.some((code) => ctx.can(code, 'view')))
      .map((mod) => {
        const permittedSubItems = mod.subItems.filter((s) => ctx.can(s.code, 'view'));
        const entryScreen = ctx.can(mod.defaultScreen, 'view')
          ? mod.defaultScreen
          : permittedSubItems[0]?.code || mod.screenCodes.find((c) => ctx.can(c, 'view')) || mod.defaultScreen;
        return { mod, entryScreen, permittedSubItems };
      });
  }, [rk, ctx]);

  // Quick Actions
  const quickActions = useMemo(() => {
    const base = proj?.quickActions || [];
    if (rk === 'platform') return base;

    const full8Candidates = [
      { id: 'qa-sale', label: 'فاتورة بيع', screen: 'ORV-013', tone: 'primary' as const, action: 'add' as const },
      { id: 'qa-rcp', label: 'سند قبض', screen: 'ORV-026', tone: 'emerald' as const, action: 'add' as const },
      { id: 'qa-exp', label: 'مصروف', screen: 'ORV-068', tone: 'secondary' as const, action: 'add' as const },
      { id: 'qa-cust', label: 'عميل جديد', screen: 'ORV-023', tone: 'secondary' as const, action: 'add' as const },
      { id: 'qa-pur', label: 'فاتورة شراء', screen: 'ORV-037', tone: 'secondary' as const, action: 'add' as const },
      { id: 'qa-stk', label: 'جرد مخزون', screen: 'ORV-052', tone: 'secondary' as const, action: 'view' as const },
      { id: 'qa-close', label: 'إغلاق يومي', screen: 'ORV-066', tone: 'secondary' as const, action: 'view' as const },
    ];

    if (rk === 'owner' || (rk === 'sales' && ctx.user.isIndependent)) {
      return full8Candidates.filter((q) => ctx.can(q.screen, q.action) || ctx.can(q.screen, 'view'));
    }

    const merged = [...base];
    for (const extra of full8Candidates) {
      if (merged.length >= 8) break;
      if (!merged.some((b) => b.screen === extra.screen) && (ctx.can(extra.screen, extra.action) || ctx.can(extra.screen, 'view'))) {
        merged.push({ id: extra.id, label: extra.label, screen: extra.screen, tone: extra.tone });
      }
    }
    return merged.filter((qa) => {
      const actionType = ['ORV-013', 'ORV-026', 'ORV-068', 'ORV-037', 'ORV-089', 'ORV-019', 'ORV-023', 'ORV-021'].includes(qa.screen)
        ? 'add'
        : 'view';
      return ctx.can(qa.screen, actionType) || ctx.can(qa.screen, 'view');
    });
  }, [proj?.quickActions, rk, ctx]);

  const kpis = proj?.kpis || [];
  const tasksList = proj?.tasks || [];
  const unreadNotifs = dash?.unreadNotifs || [];
  const chartPoints = proj?.chartConfig?.points || [];
  const maxPointVal = Math.max(1, ...chartPoints.map((p) => p.value));
  const targetsList = dash?.targetSummary?.targets || [];
  const postedCount = dash?.postedCount ?? 0;
  const trialLimit = ctx.settings.subscription?.limit || 40;
  const trialPct = Math.min(100, Math.round((postedCount / trialLimit) * 100));

  const currSym = currencySymbol(curr, ctx.lang);

  // Complete Daily Summary Metrics for ORVEX PULSE (exact permission-scoped fields from server)
  const dailySummaryMetrics = useMemo(() => {
    type PulseTile = {
      key: string;
      label: string;
      numText: string;
      unitText?: string;
      tone: SemanticTone;
      screen?: string;
    };

    if (rk === 'platform') {
      return kpis.map((k): PulseTile => ({
        key: k.key,
        label: k.label,
        numText: k.value,
        tone: (k.tone === 'emerald' ? 'income' : k.tone === 'amber' ? 'warning' : 'brand') as SemanticTone,
        screen: k.screen,
      }));
    }

    const items: PulseTile[] = [];

    if (ctx.can('ORV-012', 'view') && typeof m.invoicesCount === 'number') {
      items.push({
        key: 'invoices',
        label: 'عدد الفواتير',
        numText: formatInt(Number(m.invoicesCount || 0)),
        tone: 'neutral',
        screen: 'ORV-012',
      });
    }
    if (ctx.can('ORV-012', 'view') && typeof m.salesTotal === 'number') {
      items.push({
        key: 'sales',
        label: 'صافي المبيعات',
        numText: formatNum(Number(m.salesTotal || 0)),
        unitText: currSym,
        tone: 'income',
        screen: 'ORV-012',
      });
    }
    if (ctx.can('ORV-036', 'view') && typeof m.purchasesTotal === 'number') {
      items.push({
        key: 'purchases',
        label: 'المشتريات',
        numText: formatNum(Number(m.purchasesTotal || 0)),
        unitText: currSym,
        tone: 'warning',
        screen: 'ORV-036',
      });
    }
    if (ctx.can('ORV-027', 'view') && typeof m.collectionsTotal === 'number') {
      items.push({
        key: 'collections',
        label: 'التحصيلات',
        numText: formatNum(Number(m.collectionsTotal || 0)),
        unitText: currSym,
        tone: 'income',
        screen: 'ORV-027',
      });
    }
    if (ctx.can('ORV-022', 'view') && typeof m.receivablesTotal === 'number') {
      items.push({
        key: 'ar',
        label: 'المديونيات',
        numText: formatNum(Number(m.receivablesTotal || 0)),
        unitText: currSym,
        tone: 'warning',
        screen: 'ORV-022',
      });
    }
    if (ctx.can('ORV-067', 'view') && typeof m.expensesTotal === 'number') {
      items.push({
        key: 'expenses',
        label: 'المصروفات',
        numText: formatNum(Number(m.expensesTotal || 0)),
        unitText: currSym,
        tone: 'expense',
        screen: 'ORV-067',
      });
    }
    if (ctx.can('ORV-046', 'view') && typeof m.inventoryValue === 'number') {
      items.push({
        key: 'inv',
        label: 'المخزون بالتكلفة',
        numText: formatNum(Number(m.inventoryValue || 0)),
        unitText: currSym,
        tone: 'neutral',
        screen: 'ORV-046',
      });
    }
    if (ctx.can('ORV-093', 'view') && typeof m.cogs === 'number') {
      items.push({
        key: 'cogs',
        label: 'تكلفة البضاعة',
        numText: formatNum(Number(m.cogs || 0)),
        unitText: currSym,
        tone: 'neutral',
        screen: 'ORV-093',
      });
    }
    if (ctx.can('ORV-093', 'view') && typeof m.netProfit === 'number') {
      items.push({
        key: 'profit',
        label: 'صافي الربح',
        numText: formatNum(Number(m.netProfit || 0)),
        unitText: currSym,
        tone: Number(m.netProfit || 0) >= 0 ? 'income' : 'expense',
        screen: 'ORV-093',
      });
    }
    if (ctx.can('ORV-058', 'view') && (typeof dash?.custody?.cash === 'number' || typeof m.custodyCashTotal === 'number')) {
      const custodyCash = Number(dash?.custody?.cash ?? m.custodyCashTotal ?? 0);
      items.push({
        key: 'custody',
        label: 'نقدية العهدة',
        numText: formatNum(custodyCash),
        unitText: currSym,
        tone: 'warning',
        screen: 'ORV-058',
      });
    }
    if (typeof m.taxDue === 'number' && (ctx.can('ORV-094', 'view') || ctx.can('ORV-093', 'view') || rk === 'owner')) {
      const taxVal = Number(m.taxDue || 0);
      items.push({
        key: 'tax',
        label: 'الضريبة المستحقة',
        numText: formatNum(taxVal),
        unitText: currSym,
        tone: taxVal > 0 ? 'warning' : taxVal < 0 ? 'brand' : 'neutral',
        screen: ctx.can('ORV-094', 'view') ? 'ORV-094' : 'ORV-093',
      });
    }

    if (items.length === 0) {
      return kpis.map((k): PulseTile => ({
        key: k.key,
        label: k.label,
        numText: k.value,
        tone: (k.tone === 'emerald' ? 'income' : k.tone === 'amber' ? 'warning' : k.tone === 'rose' ? 'expense' : 'neutral') as SemanticTone,
        screen: k.screen,
      }));
    }

    return items;
  }, [rk, kpis, ctx, m, currSym, dash?.custody?.cash]);

  // All Role KPI Metrics (full list available in "كل المؤشرات" sheet)
  const pulseMetrics = useMemo(() => {
    return dailySummaryMetrics.map((item) => ({
      key: item.key,
      label: item.label,
      value: item.unitText ? `${item.numText} ${item.unitText}` : item.numText,
      isCount: !item.unitText && item.key === 'invoices',
      tone: item.tone,
      screen: item.screen,
    }));
  }, [dailySummaryMetrics]);

  // Single urgent alert banner ONLY when critical items exist
  const urgentTask = useMemo(() => {
    const critical = tasksList.find((t) => t.severity === 'danger' || t.kind === 'approval' || t.kind === 'low_stock');
    return critical || null;
  }, [tasksList]);

  const followUpItems = useMemo(() => {
    return [
      ...tasksList.map((t) => ({
        id: `t-${t.id}`,
        title: formatNotificationText(t.title),
        detail: formatNotificationText(t.detail),
        tone: (t.severity === 'danger' ? 'expense' : t.severity === 'warn' ? 'warning' : 'brand') as SemanticTone,
        screen: t.screen,
        param: t.param,
      })),
      ...unreadNotifs.slice(0, 3).map((n) => ({
        id: `n-${n.id}`,
        title: formatNotificationText(n.text),
        detail: formatDateAr(n.at, ctx.lang),
        tone: (n.kind === 'low_stock' ? 'expense' : n.kind === 'approval' || n.kind === 'custody' ? 'gold' : 'brand') as SemanticTone,
        screen: n.screen || 'ORV-010',
        param: undefined,
      })),
    ].slice(0, 5);
  }, [tasksList, unreadNotifs, ctx.lang]);

  const topQuickActions = quickActions.slice(0, 4);
  const myRepTarget = rk === 'sales' && targetsList.length > 0 ? targetsList[0] : null;

  let peakIdx = -1;
  let peakVal = 0;
  chartPoints.forEach((p, idx) => {
    if (p.value > peakVal) {
      peakVal = p.value;
      peakIdx = idx;
    }
  });

  const renderSection = (sectionId: DashboardSectionId) => {
    // 1. ORVEX PULSE · الملخص اليومي (Collapsible + Global & Per-Metric Eye Toggles + 3 Tabs)
    if (sectionId === 'daily_summary') {
      if (isSectionCollapsed('daily_summary')) return null;

      const valueToneClass = (tone: SemanticTone) => {
        if (tone === 'income') return 'text-[var(--ok)]';
        if (tone === 'expense') return 'text-[var(--er)]';
        if (tone === 'warning') return 'text-[var(--wa)]';
        if (tone === 'brand') return 'text-[var(--pri)]';
        return 'text-[var(--tx)]';
      };

      const isBalanced = typeof m.trialBalanced === 'boolean' ? m.trialBalanced : null;

      return (
        <section key="daily_summary" data-testid="orvex-pulse" aria-label="الملخص اليومي" className="space-y-3">
          <div className={`${cardCls} overflow-hidden`}>
            {/* Header Row */}
            <div className={`px-3.5 py-3 flex items-center justify-between gap-2 ${pulseCollapsed ? '' : 'border-b border-[var(--bd)]/75'}`}>
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-[10px] bg-[var(--primary-soft)] text-[var(--pri)] inline-flex items-center justify-center shrink-0">
                  <Activity className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-extrabold text-[var(--tx)] leading-[1.25] truncate">
                    الملخص اليومي · ORVEX PULSE
                  </div>
                  <div className="flex items-center gap-1 text-[11px] font-bold leading-[1.3] mt-0.5">
                    {rk === 'platform' ? (
                      <span className="text-[var(--pri)]">• إدارة المنصة</span>
                    ) : isBalanced === true ? (
                      <span className="text-[var(--ok)]">• متوازن ✓</span>
                    ) : isBalanced === false ? (
                      <span className="text-[var(--wa)]">• مراجعة التوازن</span>
                    ) : (
                      <span className="text-[var(--mu)] truncate">{ctx.settings.name}</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-testid="pulse-global-eye"
                  onClick={toggleGlobalMask}
                  aria-label={numbersMasked ? 'إظهار جميع الأرقام' : 'إخفاء جميع الأرقام'}
                  title={numbersMasked ? 'إظهار جميع الأرقام' : 'إخفاء جميع الأرقام'}
                  className={`w-8 h-8 rounded-full border inline-flex items-center justify-center cursor-pointer transition-colors ${
                    numbersMasked
                      ? 'bg-[var(--primary-soft)] border-[var(--pri)]/40 text-[var(--pri)]'
                      : 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--mu)] hover:text-[var(--tx)]'
                  }`}
                >
                  {numbersMasked ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>

                <button
                  type="button"
                  data-testid="pulse-collapse-toggle"
                  onClick={togglePulseCollapsed}
                  aria-expanded={!pulseCollapsed}
                  className="h-8 px-2.5 rounded-full border border-[var(--bd)] bg-[var(--surface-2)] text-[11.5px] font-bold text-[var(--tx)] hover:border-[var(--pri)] inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <span>{pulseCollapsed ? 'إظهار' : 'إخفاء'}</span>
                  {pulseCollapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            {!pulseCollapsed && (
              <div className="p-3 space-y-3">
                {/* 3-Tab Segmented Switcher */}
                <div
                  role="tablist"
                  aria-label="أقسام الملخص اليومي"
                  className="grid grid-cols-3 gap-1 p-1 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)]/65"
                >
                  {[
                    { id: 'metrics' as const, label: 'المؤشرات' },
                    { id: 'perf' as const, label: 'الأداء والأهداف' },
                    { id: 'todo' as const, label: `للمتابعة (${followUpItems.length})` },
                  ].map((tab) => {
                    const active = pulseTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-testid={`pulse-tab-${tab.id}`}
                        onClick={() => setPulseTab(tab.id)}
                        className={`h-9 px-1.5 rounded-[9px] text-[11.5px] leading-tight truncate cursor-pointer transition-all ${
                          active
                            ? 'bg-[var(--card)] text-[var(--pri)] font-extrabold border border-[var(--bd)] shadow-sm'
                            : 'text-[var(--mu)] font-semibold hover:text-[var(--tx)] border border-transparent'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                {/* Tab 1: المؤشرات (3-Column Grid with Individual Eye Toggle per Tile) */}
                {pulseTab === 'metrics' && (
                  dailySummaryMetrics.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[var(--mu)]">لا توجد مؤشرات متاحة حالياً.</div>
                  ) : (
                    <div className="grid grid-cols-3 gap-2">
                      {dailySummaryMetrics.map((pm) => {
                        const isMasked = numbersMasked || Boolean(maskedMetricKeys[pm.key]);
                        const canNav = Boolean(pm.screen && ctx.can(pm.screen, 'view'));
                        return (
                          <div
                            key={pm.key}
                            data-testid={`pulse-metric-${pm.key}`}
                            onClick={() => canNav && pm.screen && ctx.go(pm.screen)}
                            role={canNav ? 'button' : undefined}
                            tabIndex={canNav ? 0 : undefined}
                            onKeyDown={(e) => {
                              if (canNav && pm.screen && (e.key === 'Enter' || e.key === ' ')) {
                                e.preventDefault();
                                ctx.go(pm.screen);
                              }
                            }}
                            className={`rounded-[12px] bg-[var(--surface-2)]/75 border border-[var(--bd)]/80 px-2 py-2.5 flex flex-col justify-between gap-2 min-h-[82px] min-w-0 transition-all ${
                              canNav ? 'cursor-pointer hover:border-[var(--pri)] active:scale-[0.98]' : ''
                            }`}
                          >
                            <div className="text-[10.5px] font-bold text-[var(--mu)] leading-[1.25] truncate text-start">
                              {pm.label}
                            </div>

                            <div className="flex items-end justify-between gap-1 min-w-0">
                              <div className="min-w-0 flex-1 text-start">
                                <div
                                  dir="ltr"
                                  style={{ unicodeBidi: 'isolate' }}
                                  className={`text-[12.5px] font-extrabold tabular-nums leading-[1.15] truncate ${
                                    isMasked ? 'text-[var(--mu)] tracking-widest' : valueToneClass(pm.tone)
                                  }`}
                                >
                                  {isMasked ? '••••' : pm.numText}
                                </div>
                                {pm.unitText && !isMasked && (
                                  <div className="text-[9.5px] font-semibold text-[var(--mu)] leading-none mt-0.5 truncate">
                                    {pm.unitText}
                                  </div>
                                )}
                              </div>

                              <button
                                type="button"
                                data-testid={`pulse-tile-eye-${pm.key}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleMetricMask(pm.key);
                                }}
                                aria-label={isMasked ? `إظهار ${pm.label}` : `إخفاء ${pm.label}`}
                                className={`w-6 h-6 rounded-full shrink-0 inline-flex items-center justify-center cursor-pointer transition-colors ${
                                  isMasked
                                    ? 'text-[var(--pri)] bg-[var(--primary-soft)]'
                                    : 'text-[var(--mu)] hover:text-[var(--tx)] hover:bg-[var(--card)]'
                                }`}
                              >
                                {isMasked ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )
                )}

                {/* Tab 2: الأداء والأهداف */}
                {pulseTab === 'perf' && (
                  <div className="space-y-3 pt-0.5">
                    {proj?.chartConfig?.enabled && chartPoints.length > 0 && (
                      <div>
                        <div className="flex items-center justify-between text-[11.5px] mb-2">
                          <span className="font-bold text-[var(--tx)]">{proj.chartConfig.title}</span>
                          <span className="text-[var(--mu)]">{proj.chartConfig.subtitle}</span>
                        </div>
                        <div className="h-24 flex items-end gap-1.5 pt-3 border-b border-[var(--bd)]">
                          {chartPoints.map((d, idx) => {
                            const isPositive = d.value > 0;
                            const isPeak = idx === peakIdx && peakVal > 0;
                            const hPct = isPositive ? Math.max(8, Math.round((d.value / maxPointVal) * 100)) : 0;
                            return (
                              <div key={d.label} className="flex-1 flex flex-col items-center gap-1 h-full justify-end min-w-0">
                                {isPeak && !numbersMasked ? (
                                  <span dir="ltr" className="tabular-nums leading-none text-[9.5px] font-bold text-[var(--pri)]">
                                    {Math.round(d.value).toLocaleString('en-US')}
                                  </span>
                                ) : (
                                  <span className="h-[9.5px]" aria-hidden="true" />
                                )}
                                {isPositive ? (
                                  <div
                                    style={{ height: `${hPct}%` }}
                                    className={`w-full max-w-7 rounded-t-[var(--r-xs)] ${isPeak ? 'bg-[var(--pri)]' : 'bg-[var(--pri)]/45'}`}
                                  />
                                ) : (
                                  <div className="w-full max-w-7 h-[2px] rounded-full bg-[var(--border-strong)]" />
                                )}
                              </div>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-1.5 pt-1">
                          {chartPoints.map((d, idx) => (
                            <div
                              key={d.label}
                              dir="ltr"
                              className={`flex-1 text-center text-[9.5px] tabular-nums truncate ${
                                idx === peakIdx && peakVal > 0 ? 'font-bold text-[var(--pri)]' : 'text-[var(--mu)]'
                              }`}
                            >
                              {d.label}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {targetsList.length > 0 ? (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between text-[12px]">
                          <span className="font-bold text-[var(--tx)] flex items-center gap-1.5">
                            <Target className="w-3.5 h-3.5 text-[var(--pri)]" />
                            <span>الأهداف البيعية</span>
                          </span>
                          {ctx.can('ORV-109', 'view') && (
                            <button
                              type="button"
                              onClick={() => ctx.go('ORV-109')}
                              className="text-[11px] font-bold text-[var(--pri)] cursor-pointer"
                            >
                              عرض التفاصيل
                            </button>
                          )}
                        </div>
                        <div className="space-y-2">
                          {targetsList.slice(0, 3).map((t) => {
                            const pct = Math.max(0, Math.round(t.completionPct * 10) / 10);
                            const tone: SemanticTone = pct < 10 ? 'expense' : pct < 50 ? 'warning' : pct < 80 ? 'gold' : 'income';
                            return (
                              <div key={t.id} className="rounded-[10px] bg-[var(--surface-2)]/70 border border-[var(--bd)]/70 p-2.5 space-y-1.5">
                                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                                  <span className="font-bold text-[var(--tx)] truncate">{t.repName}</span>
                                  <span dir="ltr" className="font-extrabold tabular-nums text-[var(--pri)] shrink-0">{pct}%</span>
                                </div>
                                <ProgressBar pct={pct} tone={tone} heightClass="h-1.5" />
                                <div className="flex items-center justify-between text-[10.5px] text-[var(--mu)] tabular-nums">
                                  <span>
                                    {numbersMasked ? '•••• / ••••' : `${formatMoney(t.achievedValue, curr, ctx.lang)} / ${formatMoney(t.targetValue, curr, ctx.lang)}`}
                                  </span>
                                  <span>متبقي {t.remainingWorkingDays} يوم</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : !(proj?.chartConfig?.enabled && chartPoints.length > 0) ? (
                      <div className="py-6 text-center text-xs text-[var(--mu)]">
                        لا توجد بيانات أداء أو أهداف محددة حالياً.
                      </div>
                    ) : null}
                  </div>
                )}

                {/* Tab 3: للمتابعة */}
                {pulseTab === 'todo' && (
                  <div className="space-y-2">
                    {followUpItems.length === 0 ? (
                      <div className="py-6 text-center text-xs text-[var(--mu)]">
                        لا توجد عمليات معلقة تحتاج للمتابعة حالياً.
                      </div>
                    ) : (
                      <div className="divide-y divide-[var(--bd)] rounded-[12px] border border-[var(--bd)]/80 bg-[var(--surface-2)]/55 overflow-hidden">
                        {followUpItems.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => ctx.can(item.screen, 'view') && ctx.go(item.screen, item.param || null)}
                            className="w-full min-h-[50px] px-3 py-2.5 text-start flex items-center justify-between gap-2 active:bg-[var(--surface-2)] transition-colors cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="text-[12px] font-bold text-[var(--tx)] leading-snug">{item.title}</div>
                              <div className="text-[10.5px] text-[var(--mu)] leading-snug mt-0.5">{item.detail}</div>
                            </div>
                            <DirChevron className="w-4 h-4 text-[var(--mu)] shrink-0" />
                          </button>
                        ))}
                      </div>
                    )}
                    {ctx.can('ORV-010', 'view') && (
                      <div className="flex justify-end pt-0.5">
                        <button
                          type="button"
                          onClick={() => ctx.go('ORV-010')}
                          className="text-[11.5px] font-bold text-[var(--pri)] cursor-pointer"
                        >
                          فتح مركز الإشعارات ({unreadNotifs.length})
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Sales Rep Personal Target Strip (only for Sales Rep role) */}
          {myRepTarget && (
            <div className={`${cardCls} p-3.5 space-y-2`}>
              <div className="flex items-center justify-between gap-2 text-[12.5px]">
                <span className="font-bold text-[var(--tx)] flex items-center gap-1.5">
                  <Target className="w-4 h-4 text-[var(--pri)]" />
                  <span>الهدف الشهري للمندوب</span>
                </span>
                <span dir="ltr" className="font-semibold tabular-nums text-[var(--pri)]">
                  {Math.round(myRepTarget.completionPct * 10) / 10}%
                </span>
              </div>
              <ProgressBar
                pct={myRepTarget.completionPct}
                tone={myRepTarget.completionPct >= 80 ? 'income' : myRepTarget.completionPct >= 40 ? 'warning' : 'expense'}
                heightClass="h-2"
              />
              <div className="grid grid-cols-3 gap-2 text-[11px] pt-0.5">
                <div>
                  <span className="text-[var(--mu)] block">المحقق</span>
                  <span className="font-bold tabular-nums text-[var(--ok)] amt">
                    {formatMoney(myRepTarget.achievedValue, curr, ctx.lang)}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--mu)] block">المتبقي</span>
                  <span className="font-bold tabular-nums text-[var(--wa)] amt">
                    {formatMoney(Math.max(0, myRepTarget.targetValue - myRepTarget.achievedValue), curr, ctx.lang)}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--mu)] block">المطلوب يومياً</span>
                  <span className="font-bold tabular-nums text-[var(--tx)] amt">
                    {formatMoney(myRepTarget.requiredDaily || 0, curr, ctx.lang)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Soft Mint Bottom Banner Card ("إدارة أعمالك أسهل وأذكى") */}
          {pulseMetrics.length > 0 && (
            <button
              type="button"
              onClick={() => setAllMetricsOpen(true)}
              className="orvex-banner-card w-full px-4 py-3.5 flex items-center justify-between gap-3 text-start cursor-pointer active:scale-[0.99] transition-transform overflow-hidden"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-[15.5px] font-bold leading-[1.35] text-[var(--banner-tx)]">
                  إدارة أعمالك أسهل وأذكى
                </div>
                <div className="text-[11.5px] font-medium opacity-80 leading-[1.45] truncate">
                  مع أورفكس .. كل شيء في مكان واحد
                </div>
                <div className="pt-1">
                  <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--petrol)] text-white text-[12px] font-semibold shadow-sm">
                    <span>عرض التفاصيل</span>
                    <DirChevron className="w-3.5 h-3.5" />
                  </span>
                </div>
              </div>

              <svg
                width="104"
                height="78"
                viewBox="0 0 104 78"
                aria-hidden="true"
                className="shrink-0"
              >
                <path d="M8 58 L46 38 L96 54 L58 74 Z" fill="rgba(14,124,123,0.10)" />
                <g transform="rotate(-12 64 42)">
                  <rect x="42" y="18" width="44" height="44" rx="7" fill="var(--card)" stroke="var(--border-strong)" strokeWidth="1.2" />
                  <line x1="50" y1="28" x2="78" y2="28" stroke="#168C87" strokeOpacity="0.45" strokeWidth="2.8" strokeLinecap="round" />
                  <line x1="50" y1="36" x2="75" y2="36" stroke="#168C87" strokeOpacity="0.28" strokeWidth="2.8" strokeLinecap="round" />
                  <line x1="50" y1="44" x2="70" y2="44" stroke="#168C87" strokeOpacity="0.22" strokeWidth="2.8" strokeLinecap="round" />
                  <line x1="50" y1="52" x2="64" y2="52" stroke="#168C87" strokeOpacity="0.16" strokeWidth="2.8" strokeLinecap="round" />
                </g>
                <rect x="14" y="34" width="8.5" height="24" rx="2.5" fill="#26ABA5" />
                <rect x="25.5" y="23" width="8.5" height="35" rx="2.5" fill="#108986" />
                <rect x="37" y="12" width="8.5" height="46" rx="2.5" fill="#065054" />
                <path d="M10 58 H54" stroke="#9CC9C4" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          )}
        </section>
      );
    }

    // 2. Category Section Cards (2-column compact grid with 20% tinted unique icons)
    if (sectionId === 'core_modules') {
      if (homeModules.length === 0 || isSectionCollapsed('core_modules')) return null;
      return (
        <section key="core_modules" aria-label="الأقسام" className="space-y-3 pt-1">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="text-[20px] font-semibold text-[var(--tx)] leading-[1.35]">الأقسام</h2>
            <span className="text-[12px] font-normal text-[var(--mu)] tabular-nums">{homeModules.length} أقسام</span>
          </div>

          <div
            data-testid="core-modules-grid"
            className={`grid gap-3 items-stretch auto-rows-fr ${homeModules.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}
          >
            {homeModules.map(({ mod, entryScreen, permittedSubItems }, idx) => {
              const Icon = MODULE_UNIQUE_ICON[mod.id] || mod.icon;
              const tone = getModuleSemanticTone(mod.accentTone, mod.id);
              const catCssVar = MODULE_TINT_VAR[mod.id] || '--pri';
              return (
                <div
                  key={mod.id}
                  style={{ animationDelay: `${idx * 22}ms` }}
                  className="orvex-card-enter h-full"
                >
                  <ModuleCard
                    testId={`core-module-card-${mod.id}`}
                    menuTriggerTestId={`module-menu-trigger-${mod.id}`}
                    title={ctx.lang === 'ar' ? mod.nameAr : mod.nameEn}
                    caption={ctx.lang === 'ar' ? mod.shortDescAr : mod.shortDescEn}
                    icon={<Icon className="w-5 h-5" />}
                    tone={tone}
                    catCssVar={catCssVar}
                    lang={ctx.lang}
                    compactTile
                    hasSubMenu={permittedSubItems.length > 0}
                    onOpen={() => ctx.go(entryScreen)}
                    onOpenMenu={() => setActiveSubMenuMod(mod)}
                  />
                </div>
              );
            })}
          </div>
        </section>
      );
    }

    // 3. Collapsible Activity, Performance & Follow-up Group (keeps Home clean & concise)
    if (sectionId === 'recent_activity') {
      if (isSectionCollapsed('recent_activity')) return null;

      if (rk === 'platform') {
        return (
          <section key="recent_activity" className={`${cardCls} overflow-hidden`}>
            <div className="px-4 py-3 border-b border-[var(--bd)] flex items-center justify-between">
              <h2 className="text-[14px] font-bold text-[var(--tx)]">المنشآت المسجلة</h2>
              <span className="text-[12px] text-[var(--mu)] tabular-nums">{(dash?.tenants || []).length} منشأة</span>
            </div>
            {(dash?.tenants || []).length === 0 ? (
              <div className="p-4 text-center text-xs text-[var(--mu)]">لا توجد منشآت مسجلة حالياً.</div>
            ) : (
              <div className="divide-y divide-[var(--bd)]">
                {(dash?.tenants || []).slice(0, 6).map((t) => (
                  <div key={t.id} className="px-4 py-3 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 flex items-center gap-2.5">
                      <Building2 className="w-4 h-4 text-[var(--pri)] shrink-0" />
                      <div className="min-w-0">
                        <div className="font-bold text-[var(--tx)]">{t.name}</div>
                        <div className="text-[11px] text-[var(--mu)]">{t.kind}</div>
                      </div>
                    </div>
                    <span dir="ltr" className="tabular-nums text-[11px] text-[var(--mu)]">
                      {formatDateAr(t.created_at, ctx.lang)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      }

      const itemsList = proj?.recentActivities || [];
      const visibleActivities = showAllActivities ? itemsList : itemsList.slice(0, 4);

      return (
        <section key="recent_activity" className={`${cardCls} overflow-hidden`}>
          <button
            type="button"
            onClick={() => setDetailsOpen((v) => !v)}
            className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-2 text-start cursor-pointer active:bg-[var(--surface-2)]/60 transition-colors"
          >
            <div className="min-w-0">
              <div className="text-[16px] font-semibold text-[var(--tx)] leading-[1.4]">آخر العمليات والأداء</div>
              <div className="text-[12px] font-normal text-[var(--mu)] leading-[1.45]">
                {itemsList.length} عملية · {followUpItems.length} تنبيه متابعة
              </div>
            </div>
            <span className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--pri)] shrink-0">
              <span>{detailsOpen ? 'إخفاء' : 'عرض'}</span>
              {detailsOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          </button>

          {detailsOpen && (
            <div className="border-t border-[var(--bd)]">
              <div className="px-3 pt-2.5 pb-1">
                <SectionTabs
                  activeId={detailsTab}
                  onSelect={(id) => setDetailsTab(id as typeof detailsTab)}
                  tabs={[
                    { id: 'activity', label: 'العمليات', count: itemsList.length },
                    { id: 'performance', label: 'الأداء والأهداف' },
                    { id: 'followup', label: 'المتابعة', count: followUpItems.length },
                  ]}
                />
              </div>

              {detailsTab === 'activity' && (
                <div>
                  {itemsList.length === 0 ? (
                    <div className="p-5 text-center text-xs text-[var(--mu)]">لا توجد عمليات مسجلة حتى الآن.</div>
                  ) : (
                    <div className="divide-y divide-[var(--bd)]" data-testid="recent-activity-list">
                      {visibleActivities.map((act) => {
                        const allowed = ctx.can(act.screen, 'view');
                        const parts = act.subtitle.split(' · ');
                        const kindStr = labelKind(parts[0] || '', ctx.lang);
                        const restSub = parts.slice(1).join(' · ');
                        return (
                          <button
                            key={act.id}
                            type="button"
                            disabled={!allowed}
                            onClick={() => allowed && ctx.go(act.screen, act.param || null)}
                            className="w-full min-h-[52px] px-4 py-2.5 flex items-center justify-between gap-3 active:bg-[var(--surface-2)]/60 cursor-pointer text-start transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="text-[13px] font-bold text-[var(--tx)] leading-snug">{act.title}</div>
                              <div className="text-[11px] text-[var(--mu)] mt-0.5 leading-snug flex flex-wrap items-center gap-1.5">
                                <span>
                                  {kindStr}
                                  {restSub ? ` · ${restSub}` : ''}
                                </span>
                                <span>·</span>
                                <span dir="ltr" className="tabular-nums">
                                  {formatDateAr(act.at, ctx.lang)}
                                </span>
                              </div>
                            </div>
                            {typeof act.amount === 'number' && (
                              <span className="text-[var(--ok)] shrink-0 amt">
                                <FormattedMoneyValue
                                  value={formatMoney(act.amount, act.currency || curr, ctx.lang)}
                                  lang={ctx.lang}
                                  numberClassName="text-[13.5px] font-bold tabular-nums"
                                />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="px-4 py-2.5 border-t border-[var(--bd)] bg-[var(--surface-2)]/40 flex items-center justify-between gap-2">
                    {itemsList.length > 4 && (
                      <button
                        type="button"
                        data-testid="toggle-activity-all"
                        onClick={() => setShowAllActivities((v) => !v)}
                        className="text-[12px] font-bold text-[var(--pri)] cursor-pointer min-h-[48px] inline-flex items-center"
                      >
                        {showAllActivities ? 'عرض أقل' : `عرض الكل (${itemsList.length})`}
                      </button>
                    )}
                    {ctx.can('ORV-077', 'view') && (
                      <button
                        type="button"
                        onClick={() => ctx.go('ORV-077')}
                        className="text-[12px] font-bold text-[var(--pri)] cursor-pointer min-h-[48px] inline-flex items-center ms-auto"
                      >
                        سجل الحركة الكامل
                      </button>
                    )}
                  </div>
                </div>
              )}

              {detailsTab === 'performance' && (
                <div className="p-3.5 space-y-3">
                  {proj?.chartConfig?.enabled && chartPoints.length > 0 && (
                    <div>
                      <div className="flex items-center justify-between text-[11.5px] mb-2">
                        <span className="font-bold text-[var(--tx)]">{proj.chartConfig.title}</span>
                        <span className="text-[var(--mu)]">{proj.chartConfig.subtitle}</span>
                      </div>
                      <div className="h-28 flex items-end gap-2 pt-4 border-b border-[var(--bd)]">
                        {chartPoints.map((d, idx) => {
                          const isPositive = d.value > 0;
                          const isPeak = idx === peakIdx && peakVal > 0;
                          const hPct = isPositive ? Math.max(8, Math.round((d.value / maxPointVal) * 100)) : 0;
                          return (
                            <div key={d.label} className="flex-1 flex flex-col items-center gap-1 h-full justify-end min-w-0">
                              {isPeak ? (
                                <span dir="ltr" className="tabular-nums leading-none text-[10px] font-bold text-[var(--pri)] amt">
                                  {Math.round(d.value).toLocaleString('en-US')}
                                </span>
                              ) : (
                                <span className="h-[10px]" aria-hidden="true" />
                              )}
                              {isPositive ? (
                                <div
                                  style={{ height: `${hPct}%` }}
                                  className={`w-full max-w-8 rounded-t-[var(--r-xs)] ${isPeak ? 'bg-[var(--pri)]' : 'bg-[var(--pri)]/45'}`}
                                />
                              ) : (
                                <div className="w-full max-w-8 h-[2px] rounded-[var(--r-chip)] bg-[var(--border-strong)]" />
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex items-center gap-2 pt-1.5">
                        {chartPoints.map((d, idx) => (
                          <div
                            key={d.label}
                            dir="ltr"
                            className={`flex-1 text-center text-[10px] tabular-nums ${
                              idx === peakIdx && peakVal > 0 ? 'font-bold text-[var(--pri)]' : 'text-[var(--mu)]'
                            }`}
                          >
                            {d.label}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {proj?.showTargetsSection && ctx.can('ORV-109', 'view') && (
                    <div className="pt-2 border-t border-[var(--bd)] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[12.5px] font-bold text-[var(--tx)]">الأهداف البيعية</span>
                        <button
                          type="button"
                          onClick={() => ctx.go('ORV-109')}
                          className="text-[11.5px] font-bold text-[var(--pri)] cursor-pointer min-h-[48px] inline-flex items-center"
                        >
                          تفاصيل الأهداف
                        </button>
                      </div>
                      {targetsList.length === 0 ? (
                        <div className="text-xs text-[var(--mu)] py-2">لا توجد أهداف بيعية محددة حالياً.</div>
                      ) : (
                        <div className="divide-y divide-[var(--bd)]">
                          {(showAllTargets ? targetsList : targetsList.slice(0, 3)).map((t) => {
                            const pct = Math.max(0, Math.round(t.completionPct * 10) / 10);
                            const tone: SemanticTone = pct < 10 ? 'expense' : pct < 50 ? 'warning' : pct < 80 ? 'gold' : 'income';
                            return (
                              <div key={t.id} className="py-2 first:pt-0 last:pb-0 space-y-1">
                                <div className="flex items-center justify-between gap-2 text-[12px]">
                                  <span className="font-bold text-[var(--tx)]">{t.repName}</span>
                                  <span dir="ltr" className="font-bold tabular-nums text-[var(--pri)]">{pct}%</span>
                                </div>
                                <ProgressBar pct={pct} tone={tone} heightClass="h-1.5" />
                                <div className="flex items-center justify-between text-[11px] text-[var(--mu)] tabular-nums amt">
                                  <span>
                                    {formatMoney(t.achievedValue, curr, ctx.lang)} / {formatMoney(t.targetValue, curr, ctx.lang)}
                                  </span>
                                  <span>متبقي {t.remainingWorkingDays} يوم</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {targetsList.length > 3 && (
                        <button
                          type="button"
                          onClick={() => setShowAllTargets((v) => !v)}
                          className="w-full text-center text-[11.5px] font-bold text-[var(--pri)] py-1 cursor-pointer min-h-[48px]"
                        >
                          {showAllTargets ? 'عرض أقل' : `عرض الكل (${targetsList.length})`}
                        </button>
                      )}
                    </div>
                  )}

                  {(ctx.can('ORV-098', 'view') || ctx.can('ORV-099', 'view')) && (
                    <div className="pt-2 border-t border-[var(--bd)]">
                      <SmartAnalyticsPanel ctx={ctx} compact />
                    </div>
                  )}
                </div>
              )}

              {detailsTab === 'followup' && (
                <div>
                  {followUpItems.length === 0 ? (
                    <div className="p-5 text-center text-xs text-[var(--mu)]">
                      لا توجد عمليات معلقة تحتاج للمتابعة حالياً.
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--bd)]">
                      {followUpItems.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => ctx.can(item.screen, 'view') && ctx.go(item.screen, item.param || null)}
                          className="w-full min-h-[52px] px-4 py-2.5 text-start flex items-center justify-between gap-2.5 active:bg-[var(--surface-2)]/60 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-bold text-[var(--tx)] leading-snug">{item.title}</div>
                            <div className="text-[11px] text-[var(--mu)] leading-snug mt-0.5">{item.detail}</div>
                          </div>
                          <DirChevron className="w-4 h-4 text-[var(--mu)] shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                  {ctx.can('ORV-010', 'view') && (
                    <div className="px-4 py-2 border-t border-[var(--bd)] bg-[var(--surface-2)]/40 flex justify-end">
                      <button
                        type="button"
                        onClick={() => ctx.go('ORV-010')}
                        className="text-[12px] font-bold text-[var(--pri)] cursor-pointer min-h-[48px] inline-flex items-center"
                      >
                        فتح مركز الإشعارات ({unreadNotifs.length})
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      );
    }

    return null;
  };

  return (
    <div className={`space-y-3 min-w-0 ${numbersMasked ? 'amt-hidden' : ''}`} data-screen-code="ORV-007">
      {/* 1. Clean Greeting Header */}
      <div className="px-0.5 pt-0.5">
        <div className="min-w-0">
          <h1 className="text-[23px] font-bold tracking-tight text-[var(--tx)] leading-[1.3]">
            {rk === 'platform' ? 'الإدارة التقنية للمنصة' : `مرحباً، ${ctx.user.name}`}
          </h1>
          <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-[var(--mu)] mt-0.5 leading-[1.45]">
            <span>{ctx.user.roleName}</span>
            <span aria-hidden="true">•</span>
            <span>
              {rk === 'platform'
                ? 'منصة أورفكس'
                : typeof m.trialBalanced === 'boolean'
                  ? m.trialBalanced
                    ? 'الحالة متوازنة'
                    : 'تحتاج مراجعة التوازن'
                  : ctx.settings.name}
            </span>
            {typeof m.trialBalanced === 'boolean' && m.trialBalanced && (
              <CheckCircle2 className="w-4 h-4 text-[var(--ok)] shrink-0" />
            )}
          </div>
        </div>
      </div>

      {/* 2. Soft Emerald Alert Strip */}
      {urgentTask && ctx.can(urgentTask.screen, 'view') && (
        <button
          type="button"
          onClick={() => ctx.go(urgentTask.screen, urgentTask.param || null)}
          className="orvex-alert-bar w-full min-h-[44px] px-3.5 py-2 flex items-center gap-2.5 text-start text-[13.5px] font-semibold cursor-pointer active:scale-[0.99] transition-transform"
        >
          <AlertTriangle className="w-[19px] h-[19px] text-[var(--alert-icon)] shrink-0" strokeWidth={2} />
          <span className="leading-[1.4] flex-1 truncate">{formatNotificationText(urgentTask.title)}</span>
          <DirChevron className="w-4 h-4 text-[var(--tx)]/65 shrink-0" />
        </button>
      )}

      {rk === 'platform' && (
        <div className="orvex-alert-bar px-3.5 py-2.5 flex items-center gap-2 text-[12.5px] font-bold">
          <LockKeyhole className="w-4 h-4 shrink-0" />
          <span>عزل مالي تام مفعّل على الخادم لحماية بيانات المنشآت.</span>
        </div>
      )}

      {/* 3. Hero Card & 2x2 KPIs */}
      {renderSection('daily_summary')}

      {/* 4. Category Cards & Collapsible Activity */}
      <div className="space-y-3 min-w-0">
        {effectiveOrder
          .filter((s) => s !== 'daily_summary')
          .map((secId) => renderSection(secId))}
      </div>

      {/* 6. Trial Quota Footer */}
      {ctx.settings.subscription?.plan === 'trial' && rk !== 'platform' && (
        <section
          data-testid="dash-section-trial_quota"
          aria-label="الباقة المجانية"
          className={`${cardCls} p-3.5 space-y-2`}
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[var(--tx)]">الباقة المجانية</span>
            <span className="tabular-nums font-bold text-[var(--pri)]">
              <span dir="ltr">{trialPct}%</span> · {postedCount} / {trialLimit}
            </span>
          </div>
          <ProgressBar
            pct={trialPct}
            tone={trialPct >= 90 ? 'expense' : 'brand'}
            heightClass="h-1.5"
            testId="trial-quota-fill"
          />
          <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--mu)]">
            <span className="tabular-nums">متبقي {Math.max(0, trialLimit - postedCount)} عملية</span>
            {ctx.can('ORV-116', 'view') && (
              <button
                type="button"
                onClick={() => ctx.go('ORV-116')}
                className="font-bold text-[var(--pri)] cursor-pointer min-h-[48px] inline-flex items-center"
              >
                تفاصيل الباقة
              </button>
            )}
          </div>
        </section>
      )}

      {/* More Quick Actions BottomSheet */}
      <BottomSheet
        open={moreActionsOpen}
        onClose={() => setMoreActionsOpen(false)}
        title="المزيد من الإجراءات"
        subtitle="الوصول السريع للعمليات حسب صلاحياتك"
      >
        <div className="grid grid-cols-4 gap-3 pt-1">
          {quickActions.map((qa, idx) => {
            const vis = getQuickActionVisual(qa.screen || '', qa.tone || 'secondary');
            return (
              <QuickAction
                key={qa.id}
                label={qa.label}
                icon={vis.icon}
                tone={vis.tone}
                delayMs={idx * 15}
                onClick={() => {
                  setMoreActionsOpen(false);
                  if (qa.screen) ctx.go(qa.screen);
                }}
              />
            );
          })}
        </div>
      </BottomSheet>

      {/* All Pulse Metrics Sheet */}
      <BottomSheet
        open={allMetricsOpen}
        onClose={() => setAllMetricsOpen(false)}
        title="جميع المؤشرات المالية والتشغيلية"
        subtitle="أرقام فعلية محسوبة من السجلات المرحلة"
      >
        <div className={`grid grid-cols-2 gap-3 ${numbersMasked ? 'amt-hidden' : ''}`}>
          {pulseMetrics.map((pm) => {
            const colorCls =
              pm.tone === 'income'
                ? 'text-[var(--ok)]'
                : pm.tone === 'expense'
                  ? 'text-[var(--er)]'
                  : pm.tone === 'warning'
                    ? 'text-[var(--wa)]'
                    : 'text-[var(--tx)]';
            const canNav = Boolean(pm.screen && ctx.can(pm.screen, 'view'));
            return (
              <button
                key={pm.key}
                type="button"
                disabled={!canNav}
                onClick={() => {
                  setAllMetricsOpen(false);
                  if (pm.screen) ctx.go(pm.screen);
                }}
                className={`${cardCls} p-3.5 text-start flex flex-col justify-between gap-2 min-h-[84px] ${
                  canNav ? 'cursor-pointer active:border-[var(--pri)]' : 'cursor-default'
                }`}
              >
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--mu)]">
                  <span className={colorCls}>{getKpiIcon(pm.key)}</span>
                  <span className="truncate">{pm.label}</span>
                </div>
                <div className={`amt ${colorCls}`}>
                  {pm.isCount ? (
                    <span dir="ltr" style={{ unicodeBidi: 'isolate' }} className="text-[21px] font-bold tabular-nums leading-[1.2]">{pm.value}</span>
                  ) : (
                    <FormattedMoneyValue
                      value={pm.value}
                      lang={ctx.lang}
                      numberClassName="text-[21px] font-bold tabular-nums leading-[1.2]"
                      unitClassName="text-[12px] font-medium text-[var(--mu)]"
                    />
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </BottomSheet>

      {/* Clean Grouped Sub-Menu BottomSheet */}
      <BottomSheet
        open={Boolean(activeSubMenuMod)}
        onClose={() => setActiveSubMenuMod(null)}
        title={activeSubMenuMod ? (ctx.lang === 'ar' ? activeSubMenuMod.nameAr : activeSubMenuMod.nameEn) : ''}
        subtitle={activeSubMenuMod ? (ctx.lang === 'ar' ? activeSubMenuMod.shortDescAr : activeSubMenuMod.shortDescEn) : undefined}
      >
        {activeSubMenuMod && (
          <div
            data-testid="module-submenu-list"
            className="divide-y divide-[var(--bd)] border border-[var(--bd)] rounded-[var(--r-control)] overflow-hidden bg-[var(--card)]"
          >
            {activeSubMenuMod.subItems
              .filter((sub) => ctx.can(sub.code, 'view'))
              .map((sub) => {
                const SubIcon = MODULE_UNIQUE_ICON[activeSubMenuMod.id] || activeSubMenuMod.icon;
                const catCssVar = MODULE_TINT_VAR[activeSubMenuMod.id] || '--pri';
                return (
                  <button
                    key={`${sub.code}-${sub.labelAr}`}
                    type="button"
                    onClick={() => {
                      setActiveSubMenuMod(null);
                      ctx.go(sub.code);
                    }}
                    className="w-full min-h-[54px] px-3.5 py-2.5 text-start flex items-center justify-between gap-3 active:bg-[var(--surface-2)] cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        style={{ '--cat-tint': `var(${catCssVar})` } as React.CSSProperties}
                        className="w-9 h-9 orvex-cat-icon inline-flex items-center justify-center shrink-0"
                      >
                        <SubIcon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="font-bold text-[13px] text-[var(--tx)] leading-snug">
                          {ctx.lang === 'ar' ? sub.labelAr : sub.labelEn}
                        </div>
                        <div className="text-[11px] text-[var(--mu)] leading-snug mt-0.5">{sub.descAr}</div>
                      </div>
                    </div>
                    <DirChevron className="w-4 h-4 text-[var(--mu)] shrink-0" />
                  </button>
                );
              })}
          </div>
        )}
      </BottomSheet>

      {/* Dashboard Customizer Modal */}
      <BottomSheet
        open={customizerOpen}
        onClose={() => setCustomizerOpen(false)}
        wide
        title="تخصيص الصفحة الرئيسية"
        subtitle="إظهار وإخفاء الأقسام وفق صلاحياتك"
      >
        <div className="space-y-4">
          {canAdminCustomize && (
            <div className="flex flex-wrap gap-2 border-b border-[var(--bd)] pb-3">
              <button
                type="button"
                onClick={() => setCustomTab('personal')}
                className={customTab === 'personal' ? btnPrimary : btnSecondary}
              >
                تفضيلاتي
              </button>
              <button
                type="button"
                data-testid="admin-role-layout-tab"
                onClick={() => setCustomTab('admin')}
                className={customTab === 'admin' ? btnPrimary : btnSecondary}
              >
                قوالب الأدوار
              </button>
            </div>
          )}

          {customTab === 'personal' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-[var(--mu)]">
                <span>رتّب أو أخفِ العناصر في شاشتك الرئيسية.</span>
                <button
                  type="button"
                  onClick={restoreAllSections}
                  className="inline-flex items-center gap-1 text-[var(--pri)] font-bold cursor-pointer min-h-[48px]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>الافتراضي</span>
                </button>
              </div>
              <div className="divide-y divide-[var(--bd)] border border-[var(--bd)] rounded-[var(--r-control)] overflow-hidden">
                {effectiveOrder.map((secId, idx) => {
                  const meta = SECTION_LABELS[secId] || { title: secId, desc: '' };
                  const collapsed = isSectionCollapsed(secId);
                  return (
                    <div key={secId} className="p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-sm text-[var(--tx)] leading-snug">{meta.title}</div>
                        <div className="text-xs text-[var(--mu)] leading-snug">{meta.desc}</div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => movePersonalSection(idx, -1)}
                          disabled={idx === 0}
                          aria-label="تحريك للأعلى"
                          className="min-w-[48px] min-h-[48px] inline-flex items-center justify-center rounded-[var(--r-sm)] border border-[var(--bd)] disabled:opacity-40 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => movePersonalSection(idx, 1)}
                          disabled={idx === effectiveOrder.length - 1}
                          aria-label="تحريك للأسفل"
                          className="min-w-[48px] min-h-[48px] inline-flex items-center justify-center rounded-[var(--r-sm)] border border-[var(--bd)] disabled:opacity-40 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleSection(secId)}
                          className={`min-h-[48px] px-2.5 rounded-[var(--r-sm)] border text-xs font-bold cursor-pointer ${
                            collapsed
                              ? 'border-[var(--bd)] text-[var(--mu)]'
                              : 'border-[var(--pri)] bg-[var(--primary-soft)] text-[var(--pri)]'
                          }`}
                        >
                          {collapsed ? 'مخفي' : 'ظاهر'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold mb-1">اختر الدور:</label>
                <select
                  className={inputCls}
                  value={adminTargetRole}
                  onChange={(e) => setAdminTargetRole(e.target.value as RoleKey)}
                >
                  {(Object.keys(ROLE_CATALOG) as RoleKey[])
                    .filter((k) => k !== 'platform')
                    .map((k) => (
                      <option key={k} value={k}>
                        {ROLE_CATALOG[k].nameAr} — {ROLE_CATALOG[k].taglineAr}
                      </option>
                    ))}
                </select>
              </div>

              <div className="divide-y divide-[var(--bd)] border border-[var(--bd)] rounded-[var(--r-control)] overflow-hidden">
                {adminLayoutDraft.sectionOrder.map((secId, idx) => {
                  const meta = SECTION_LABELS[secId] || { title: secId, desc: '' };
                  const hidden = adminLayoutDraft.hiddenSections.includes(secId);
                  return (
                    <div key={secId} className="p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-sm text-[var(--tx)] leading-snug">{meta.title}</div>
                        <div className="text-xs text-[var(--mu)] leading-snug">{meta.desc}</div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveAdminSection(idx, -1)}
                          disabled={idx === 0}
                          className="min-w-[48px] min-h-[48px] inline-flex items-center justify-center rounded-[var(--r-sm)] border border-[var(--bd)] disabled:opacity-40 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveAdminSection(idx, 1)}
                          disabled={idx === adminLayoutDraft.sectionOrder.length - 1}
                          className="min-w-[48px] min-h-[48px] inline-flex items-center justify-center rounded-[var(--r-sm)] border border-[var(--bd)] disabled:opacity-40 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setAdminLayoutDraft((prev) => ({
                              ...prev,
                              hiddenSections: hidden
                                ? prev.hiddenSections.filter((s) => s !== secId)
                                : [...prev.hiddenSections, secId],
                            }))
                          }
                          className={`min-h-[48px] px-2.5 rounded-[var(--r-sm)] border text-xs font-bold cursor-pointer ${
                            hidden
                              ? 'border-[var(--bd)] text-[var(--mu)]'
                              : 'border-[var(--pri)] bg-[var(--primary-soft)] text-[var(--pri)]'
                          }`}
                        >
                          {hidden ? 'مخفي افتراضياً' : 'ظاهر افتراضياً'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  data-testid="save-admin-role-layout-btn"
                  disabled={savingAdminLayout}
                  onClick={async () => {
                    setSavingAdminLayout(true);
                    try {
                      await apiFetch('/api/dashboard/layout', {
                        method: 'PUT',
                        body: JSON.stringify({
                          roleKey: adminTargetRole,
                          hiddenSections: adminLayoutDraft.hiddenSections,
                          sectionOrder: adminLayoutDraft.sectionOrder,
                        }),
                      });
                      await ctx.refreshAll();
                      ctx.notify(`تم حفظ قالب لوحة التحكم لدور (${ROLE_CATALOG[adminTargetRole].nameAr})`, 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر الحفظ', 'err');
                    } finally {
                      setSavingAdminLayout(false);
                    }
                  }}
                  className={btnPrimary}
                >
                  حفظ التخطيط الافتراضي للدور
                </button>
              </div>
            </div>
          )}
        </div>
      </BottomSheet>
    </div>
  );
}

export function NotificationsCenterView({ ctx }: { ctx: AppCtx }) {
  const list = ctx.ops?.notifications || [];
  const rules = ctx.ops?.rules || [];
  const [catFilter, setCatFilter] = useState<'all' | 'stock' | 'debt' | 'approvals' | 'recurring'>('all');
  const [scanning, setScanning] = useState(false);
  const [ruleBusyId, setRuleBusyId] = useState<string | null>(null);
  const [browserPerm, setBrowserPerm] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );

  const classifyNotif = (n: { kind: string; screen: string; text: string }) => {
    const k = `${n.kind} ${n.screen} ${n.text}`.toLowerCase();
    if (k.includes('stock') || k.includes('expiry') || k.includes('orv-042') || k.includes('orv-051') || k.includes('مخزون') || k.includes('صلاحية')) {
      return 'stock';
    }
    if (k.includes('debt') || k.includes('overdue') || k.includes('orv-027') || k.includes('استحقاق') || k.includes('متأخر')) {
      return 'debt';
    }
    if (k.includes('recurring') || k.includes('orv-147') || k.includes('متكرر')) {
      return 'recurring';
    }
    if (k.includes('approval') || k.includes('custody') || k.includes('orv-063') || k.includes('اعتماد') || k.includes('عهدة')) {
      return 'approvals';
    }
    return 'other';
  };

  const filtered = useMemo(() => {
    if (catFilter === 'all') return list;
    return list.filter((n) => classifyNotif(n) === catFilter);
  }, [list, catFilter]);

  async function markAll() {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    await ctx.refreshAll();
    ctx.notify('تم تعليم جميع التنبيهات كمقروءة', 'ok');
  }

  async function scanNow() {
    setScanning(true);
    try {
      const res = await apiFetch<{ created: number }>('/api/notifications/scan', { method: 'POST' });
      await ctx.refreshAll();
      if (res.created > 0) {
        ctx.notify(`تم رصد ${res.created} تنبيه ذكي جديد`, 'warn');
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification('ORVEX · تنبيه ذكي', {
            body: `يوجد ${res.created} تنبيه ذكي جديد يحتاج متابعتك.`,
          });
        }
      } else {
        ctx.notify('لا توجد تنبيهات ذكية جديدة — كل المؤشرات سليمة', 'ok');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر فحص التنبيهات', 'err');
    } finally {
      setScanning(false);
    }
  }

  async function enableBrowserAlerts() {
    if (typeof Notification === 'undefined') {
      ctx.notify('المتصفح الحالي لا يدعم إشعارات النظام المباشرة.', 'warn');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setBrowserPerm(perm);
      if (perm === 'granted') {
        ctx.notify('تم تفعيل إشعارات الجهاز التلقائية بنجاح', 'ok');
      } else {
        ctx.notify('لم يتم منح صلاحية إشعارات المتصفح', 'warn');
      }
    } catch {
      ctx.notify('تعذر طلب صلاحية الإشعارات', 'warn');
    }
  }

  async function toggleRule(r: { id: string; enabled: number }) {
    setRuleBusyId(r.id);
    try {
      await apiFetch(`/api/rules/${r.id}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !r.enabled }),
      });
      await ctx.refreshAll();
      ctx.notify(r.enabled ? 'تم إيقاف قاعدة التنبيه' : 'تم تفعيل قاعدة التنبيه', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تحديث القاعدة', 'err');
    } finally {
      setRuleBusyId(null);
    }
  }

  const ruleLabel = (kind: string) => {
    if (kind === 'low_stock') return 'تنبيه انخفاض ونفاد المخزون';
    if (kind === 'overdue_debt') return 'تنبيه الفواتير والذمم المتأخرة';
    if (kind === 'expiry_soon') return 'تنبيه قرب انتهاء الصلاحية';
    if (kind === 'recurring_due') return 'تنبيه العمليات المتكررة المستحقة';
    return kind;
  };

  return (
    <div className="space-y-3" data-screen-code="ORV-010">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--bd)]">
        <div>
          <h1 className="text-[24px] font-bold text-[var(--tx)] leading-[1.3]">مركز الإشعارات والتنبيهات الذكية</h1>
          <p className="text-[13px] font-normal text-[var(--mu)] mt-0.5 leading-[1.5]">رصد آلي للمخزون والصلاحية والديون المتأخرة والاعتمادات</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 w-full">
          {ctx.user.roleKey !== 'platform' && (
            <button type="button" disabled={scanning} onClick={scanNow} className={`${btnPrimary} flex-1 text-xs`}>
              <ShieldAlert className="w-4 h-4" />
              <span>{scanning ? 'جاري الفحص...' : 'فحص التنبيهات الذكية'}</span>
            </button>
          )}
          <button type="button" onClick={markAll} className={`${btnSecondary} text-xs`}>
            تعليم الكل كمقروء
          </button>
        </div>
      </div>

      <SectionTabs
        tabs={[
          { id: 'all', label: 'الكل', count: list.length },
          { id: 'stock', label: 'المخزون والصلاحية', count: list.filter((n) => classifyNotif(n) === 'stock').length },
          { id: 'debt', label: 'الديون المتأخرة', count: list.filter((n) => classifyNotif(n) === 'debt').length },
          { id: 'approvals', label: 'الاعتمادات والعهد', count: list.filter((n) => classifyNotif(n) === 'approvals').length },
          { id: 'recurring', label: 'المتكررة', count: list.filter((n) => classifyNotif(n) === 'recurring').length },
        ]}
        activeId={catFilter}
        onSelect={(id) => setCatFilter(id as typeof catFilter)}
      />

      {browserPerm !== 'unsupported' && browserPerm !== 'granted' && (
        <div className={`${cardCls} p-3.5 flex items-center justify-between gap-2 text-xs`}>
          <div className="min-w-0">
            <div className="font-bold text-[var(--tx)]">إشعارات الجوال الفورية</div>
            <div className="text-[11px] text-[var(--mu)]">فعّل الإشعارات لاستلام تنبيهات المخزون والديون تلقائياً</div>
          </div>
          <button type="button" onClick={enableBrowserAlerts} className={`${btnSecondary} text-xs shrink-0`}>
            تفعيل
          </button>
        </div>
      )}

      <div className={`${cardCls} divide-y divide-[var(--bd)] overflow-hidden`}>
        {filtered.map((n) => {
          const cat = classifyNotif(n);
          const prioTone =
            n.kind.includes('out') || n.kind.includes('overdue')
              ? 'expense'
              : n.kind.includes('low') || n.kind.includes('expiry') || n.kind.includes('recurring')
                ? 'warning'
                : 'info';
          return (
            <div key={n.id} className="p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                {n.read ? (
                  <Bell className="w-4 h-4 mt-0.5 shrink-0 text-[var(--mu)]" />
                ) : (
                  <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-[var(--wa)]" />
                )}
                <div className="min-w-0 space-y-1">
                  <div className={`text-[13px] leading-snug ${n.read ? 'text-[var(--mu)]' : 'font-bold text-[var(--tx)]'}`}>
                    {formatNotificationText(n.text)}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Chip
                      tone={prioTone}
                      label={cat === 'stock' ? 'مخزون' : cat === 'debt' ? 'مديونية' : cat === 'recurring' ? 'متكرر' : cat === 'approvals' ? 'اعتماد' : 'تنبيه'}
                    />
                    <span dir="ltr" className="text-[11px] text-[var(--mu)] tabular-nums">
                      {formatDateAr(n.at, ctx.lang, true)}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => ctx.go(n.screen || 'ORV-007')}
                className={`${btnSecondary} min-h-[48px] px-3 text-xs shrink-0`}
              >
                عرض
              </button>
            </div>
          );
        })}
        {filtered.length === 0 && <EmptyState bare text="لا توجد تنبيهات مطابقة في هذا التصنيف." />}
      </div>

      {ctx.user.roleKey === 'owner' && rules.length > 0 && (
        <div className={`${cardCls} p-3.5 space-y-2.5`}>
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold text-[var(--tx)]">قواعد التنبيه التلقائي (للمالك)</h2>
            <Chip tone="brand" label={`${rules.filter((r) => r.enabled).length} مفعّلة`} />
          </div>
          <div className="space-y-2">
            {rules.map((r) => (
              <div
                key={r.id}
                className="rounded-[var(--r-control)] border border-[var(--bd)] bg-[var(--surface-2)]/60 p-2.5 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-[var(--tx)]">{ruleLabel(r.kind)}</div>
                  <div className="text-[11px] text-[var(--mu)]">الحد: {r.threshold}</div>
                </div>
                <button
                  type="button"
                  disabled={ruleBusyId === r.id}
                  onClick={() => toggleRule(r)}
                  className={`${r.enabled ? btnPrimary : btnSecondary} min-h-[48px] px-3 text-xs`}
                >
                  {r.enabled ? 'مفعّل' : 'متوقف'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
