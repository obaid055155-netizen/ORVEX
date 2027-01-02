import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, ShieldAlert } from 'lucide-react';
import { AccountingReportsViews } from './components/AccountingReportsViews';
import { AdminOperationsViews } from './components/AdminOperationsViews';
import { AuthViews } from './components/AuthViews';
import { CustodyCashExpensesViews } from './components/CustodyCashExpensesViews';
import { DashboardView, NotificationsCenterView } from './components/DashboardView';
import { DocumentShareSheet } from './components/DocumentShareSheet';
import { InquiriesView } from './components/InquiriesView';
import { MobileUtilitiesViews } from './components/MobileUtilitiesViews';
import { PartiesInventoryViews } from './components/PartiesInventoryViews';
import { RecurringTransactionsView } from './components/RecurringTransactionsView';
import { SalesPurchasesViews } from './components/SalesPurchasesViews';
import { SettingsCenterView } from './components/SettingsCenterView';
import { ShellLayout } from './components/ShellLayout';
import { TargetsPerformanceViews } from './components/TargetsPerformanceViews';
import { OrvexBrandLockup, OrvexLogo, btnDanger, btnPrimary, btnSecondary, cardCls, inputCls } from './components/UiPrimitives';
import {
  apiFetch,
  clearAssistantHistoryStorage,
  clearAuthToken,
  clearCachedSession,
  getAuthToken,
  getCachedSession,
  saveCachedSession,
  setAuthToken,
  syncPendingOutbox,
} from './lib/api';
import type { AccountingOverview, AppCtx, CustodySummaryRow, DashboardData, DocRow, ItemRow, OperationsBundle, PartyRow, TargetsBundle } from './lib/appTypes';
import { getCustomersHubConfig } from './lib/customersHub';
import { getCustodyHubConfig } from './lib/custodyHub';
import { getEmployeesHubConfig } from './lib/employeesHub';
import { getInventoryHubConfig } from './lib/inventoryHub';
import { setDisplayPrefs, type Lang } from './lib/i18n';
import {
  canOpenScreen,
  getFirstPermittedScreen,
  getModuleForScreen,
  getPermittedParentScreen,
  getScreenDisplayName,
  OrvexNavContext,
} from './lib/navContext';
import { clearCacheStore, listOutbox } from './lib/offline';
import { hasLocalPinEnabled, verifyLocalPin } from './lib/localPin';
import { initPWA, useOnlineStatus } from './lib/pwa';
import { isDeveloperOnlyScreen, isOwnerOnlyScreen } from './shared/catalog';
import type { OutboxItem, PermissionAction, TenantSettings, UserSession } from './shared/types';
import type { ThemeMode } from './lib/appTypes';

const THEME_STORAGE_KEY = 'orvex_theme_mode';

function readStoredThemeMode(): ThemeMode {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'auto') return raw;
  } catch {
    // Ignore storage access errors
  }
  return 'light';
}

function readScreenFromUrl(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const q = (params.get('screen') || '').trim().toUpperCase();
    if (/^ORV-\d{3}$/.test(q)) return q;
    const h = window.location.hash.replace(/^#\/?/, '').trim().toUpperCase();
    if (/^ORV-\d{3}$/.test(h)) return h;
  } catch {
    // Ignore URL errors in restricted environments
  }
  return 'ORV-007';
}

interface NavEntry {
  screen: string;
  param: Record<string, string> | null;
}

export default function App() {
  const online = useOnlineStatus();
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserSession | null>(null);
  const [settings, setSettings] = useState<TenantSettings | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [authScreen, setAuthScreen] = useState<'ORV-001' | 'ORV-002' | 'ORV-003' | 'ORV-005' | 'ORV-006'>('ORV-001');
  const [screen, setScreen] = useState<string>(() => readScreenFromUrl());
  const [screenParam, setScreenParam] = useState<Record<string, string> | null>(null);
  const [historyStack, setHistoryStack] = useState<NavEntry[]>([]);
  const draftStore = useRef<Record<string, unknown>>({});
  const postingDocRef = useRef<boolean>(false);
  const userRef = useRef<UserSession | null>(user);
  userRef.current = user;

  const [lang, setLang] = useState<Lang>('ar');
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => readStoredThemeMode());
  const [osPrefersDark, setOsPrefersDark] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });
  const dark = themeMode === 'dark' || (themeMode === 'auto' && osPrefersDark);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const setDark = useCallback(
    (nextDark: boolean) => {
      setThemeMode(nextDark ? 'dark' : 'light');
    },
    [setThemeMode],
  );

  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [parties, setParties] = useState<PartyRow[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [units, setUnits] = useState<Array<{ id: string; name: string; factor: number }>>([]);
  const [warehouses, setWarehouses] = useState<Array<{ id: string; name: string; kind: string }>>([]);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [custodyList, setCustodyList] = useState<CustodySummaryRow[]>([]);
  const [approvals, setApprovals] = useState<AppCtx['approvals']>([]);
  const [accounting, setAccounting] = useState<AccountingOverview | null>(null);
  const [ops, setOps] = useState<OperationsBundle | null>(null);
  const [opsError, setOpsError] = useState<string>('');
  const [canViewCost, setCanViewCost] = useState<boolean>(true);
  const [targetsBundle, setTargetsBundle] = useState<TargetsBundle | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'err' | 'warn' } | null>(null);
  const [appLocked, setAppLocked] = useState(false);
  const [pinEntry, setPinEntry] = useState('');
  const [pinError, setPinError] = useState('');
  const [forceOldPass, setForceOldPass] = useState('');
  const [forceNewPass, setForceNewPass] = useState('');
  const [forceConfirmPass, setForceConfirmPass] = useState('');
  const [forcePassError, setForcePassError] = useState('');
  const [forcePassBusy, setForcePassBusy] = useState(false);

  useEffect(() => {
    initPWA();
  }, []);

  useEffect(() => {
    if (!settings) return;
    setDisplayPrefs({
      dateFormat: settings.dateFormat,
      timeFormat: settings.timeFormat,
      decimalPrecision: settings.decimalPrecision,
    });
  }, [settings]);

  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setOsPrefersDark(e.matches);
    setOsPrefersDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.dataset.m = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      const bgVal = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
      if (bgVal) meta.setAttribute('content', bgVal);
    }
  }, [dark]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen, user?.id]);

  // Idle App Lock & Manual Lock Event Listener
  useEffect(() => {
    if (!user || !settings) return;
    const handleManualLock = () => {
      if (hasLocalPinEnabled(user.id)) {
        setPinEntry('');
        setPinError('');
        setAppLocked(true);
      }
    };
    window.addEventListener('orvex:lock', handleManualLock);

    const mins = Number(settings.appLockTimeoutMin || 0);
    if (mins <= 0) {
      return () => window.removeEventListener('orvex:lock', handleManualLock);
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const resetTimer = () => {
      if (timer) clearTimeout(timer);
      if (!hasLocalPinEnabled(user.id)) return;
      timer = setTimeout(() => {
        setPinEntry('');
        setPinError('');
        setAppLocked(true);
      }, mins * 60 * 1000);
    };

    resetTimer();
    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));

    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('orvex:lock', handleManualLock);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [user, settings]);

  const notify = useCallback((msg: string, tone: 'ok' | 'err' | 'warn' = 'ok') => {
    setToast({ msg, tone });
    setTimeout(() => setToast((curr) => (curr?.msg === msg ? null : curr)), 4200);
  }, []);

  const can = useCallback(
    (screenCode: string, action: PermissionAction = 'view'): boolean => {
      if (!user) return false;
      if (user.roleKey !== 'platform' && isDeveloperOnlyScreen(screenCode)) {
        return false;
      }
      if (user.roleKey !== 'owner' && user.roleKey !== 'platform' && isOwnerOnlyScreen(screenCode)) {
        return false;
      }
      const perms = user.perms || {};
      if (perms['*']?.includes('*' as never)) return true;
      const arr = perms[screenCode] as string[] | undefined;
      if (!arr) return false;
      return arr.includes('*') || arr.includes(action);
    },
    [user],
  );

  const navigateTo = useCallback(
    (code: string, param: Record<string, string> | null = null) => {
      const sameScreen = code === screen && JSON.stringify(param) === JSON.stringify(screenParam);
      if (sameScreen) return;
      setHistoryStack((prev) => [...prev.slice(-49), { screen, param: screenParam }]);
      setScreen(code);
      setScreenParam(param);
      try {
        window.history.pushState({ orvexScreen: code, orvexParam: param }, '', `#${code}`);
      } catch {
        // Ignore history restrictions in sandboxed environments
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [screen, screenParam],
  );

  const topHistoryEntry = historyStack.length > 0 ? historyStack[historyStack.length - 1] : null;

  const customersCfg = useMemo(() => getCustomersHubConfig(can), [can]);
  const isCustomersHub = screen === customersCfg.hubEntryScreen && screenParam?.customersHub === '1' && customersCfg.hasHub;
  const topIsCustomersHub =
    topHistoryEntry?.screen === customersCfg.hubEntryScreen && topHistoryEntry?.param?.customersHub === '1';

  const isReturnsHub = screen === 'ORV-021' && screenParam?.returnsHub === '1';
  const hasBothReturnTypes = canOpenScreen('ORV-021', can) && canOpenScreen('ORV-039', can);
  const isReturnsTypeScreen = (screen === 'ORV-021' && !isReturnsHub) || screen === 'ORV-039';
  const shouldBackToReturnsHub = isReturnsTypeScreen && hasBothReturnTypes;

  const isCustomersDirectEntry =
    ['ORV-022', 'ORV-027', 'ORV-028', 'ORV-029'].includes(screen) &&
    !isCustomersHub &&
    (!topHistoryEntry || topHistoryEntry.screen === 'ORV-007');
  const shouldBackToCustomersHub = customersCfg.hasHub && isCustomersDirectEntry;

  const isSuppliersHub = screen === 'ORV-030' && screenParam?.suppliersHub === '1';
  const hasBothSupplierTypes = canOpenScreen('ORV-030', can) && canOpenScreen('ORV-035', can);
  const isSuppliersTypeScreen = (screen === 'ORV-030' && !isSuppliersHub) || screen === 'ORV-035';
  const shouldBackToSuppliersHub = isSuppliersTypeScreen && hasBothSupplierTypes;

  const custodyCfg = useMemo(
    () => getCustodyHubConfig(can, settings, custodyList, user?.repId),
    [can, settings, custodyList, user?.repId],
  );
  const isCustodyHub = screen === custodyCfg.hubEntryScreen && screenParam?.custodyHub === '1' && custodyCfg.hasHub;

  const inventoryCfg = useMemo(
    () => getInventoryHubConfig(can, settings, warehouses.length),
    [can, settings, warehouses.length],
  );
  const isInventoryHub = screen === inventoryCfg.hubEntryScreen && screenParam?.inventoryHub === '1' && inventoryCfg.hasHub;

  const employeesCfg = useMemo(() => getEmployeesHubConfig(can), [can]);
  const isEmployeesHub = screen === employeesCfg.hubEntryScreen && screenParam?.employeesHub === '1' && employeesCfg.hasHub;

  const isCustodyDirectEntry =
    custodyCfg.allCodes.includes(screen) &&
    !isCustodyHub &&
    !topIsCustomersHub &&
    (!topHistoryEntry || topHistoryEntry.screen === 'ORV-007');
  const shouldBackToCustodyHub = custodyCfg.hasHub && isCustodyDirectEntry;

  const isInventoryDirectEntry =
    inventoryCfg.allCodes.includes(screen) &&
    !isInventoryHub &&
    (!topHistoryEntry || topHistoryEntry.screen === 'ORV-007');
  const shouldBackToInventoryHub = inventoryCfg.hasHub && isInventoryDirectEntry;

  const isEmployeesDirectEntry =
    employeesCfg.allCodes.includes(screen) &&
    !isEmployeesHub &&
    (!topHistoryEntry || topHistoryEntry.screen === 'ORV-007');
  const shouldBackToEmployeesHub = employeesCfg.hasHub && isEmployeesDirectEntry;

  const topIsReturnsHub =
    topHistoryEntry?.screen === 'ORV-021' && topHistoryEntry?.param?.returnsHub === '1';
  const topIsSuppliersHub =
    topHistoryEntry?.screen === 'ORV-030' && topHistoryEntry?.param?.suppliersHub === '1';
  const topIsCustodyHub =
    topHistoryEntry?.screen === custodyCfg.hubEntryScreen && topHistoryEntry?.param?.custodyHub === '1';
  const topIsInventoryHub =
    topHistoryEntry?.screen === inventoryCfg.hubEntryScreen && topHistoryEntry?.param?.inventoryHub === '1';
  const topIsEmployeesHub =
    topHistoryEntry?.screen === employeesCfg.hubEntryScreen && topHistoryEntry?.param?.employeesHub === '1';

  const pendingModuleHub: { code: string; param: Record<string, string> } | null =
    shouldBackToReturnsHub && !topIsReturnsHub
      ? { code: 'ORV-021', param: { returnsHub: '1' } }
      : shouldBackToCustomersHub && !topIsCustomersHub
        ? { code: customersCfg.hubEntryScreen, param: { customersHub: '1' } }
        : shouldBackToSuppliersHub && !topIsSuppliersHub
          ? { code: 'ORV-030', param: { suppliersHub: '1' } }
          : shouldBackToCustodyHub && !topIsCustodyHub
            ? { code: custodyCfg.hubEntryScreen, param: { custodyHub: '1' } }
            : shouldBackToInventoryHub && !topIsInventoryHub
              ? { code: inventoryCfg.hubEntryScreen, param: { inventoryHub: '1' } }
              : shouldBackToEmployeesHub && !topIsEmployeesHub
                ? { code: employeesCfg.hubEntryScreen, param: { employeesHub: '1' } }
                : null;

  const goBack = useCallback(() => {
    if (pendingModuleHub) {
      setScreen(pendingModuleHub.code);
      setScreenParam(pendingModuleHub.param);
      try {
        window.history.replaceState(
          { orvexScreen: pendingModuleHub.code, orvexParam: pendingModuleHub.param },
          '',
          `#${pendingModuleHub.code}`,
        );
      } catch {
        // Ignore history restrictions in sandboxed environments
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (historyStack.length > 0) {
      const prev = historyStack[historyStack.length - 1];
      setHistoryStack((s) => s.slice(0, -1));
      setScreen(prev.screen);
      setScreenParam(prev.param);
      try {
        window.history.replaceState({ orvexScreen: prev.screen, orvexParam: prev.param }, '', `#${prev.screen}`);
      } catch {
        // Ignore history restrictions in sandboxed environments
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const fallback = getPermittedParentScreen(screen, can);
    if (fallback && fallback !== screen) {
      setScreen(fallback);
      setScreenParam(null);
      try {
        window.history.replaceState({ orvexScreen: fallback, orvexParam: null }, '', `#${fallback}`);
      } catch {
        // Ignore history restrictions in sandboxed environments
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [historyStack, screen, can, pendingModuleHub]);

  // Keep browser & Android hardware back button (WebView & Capacitor) synced inside the app
  useEffect(() => {
    if (!user) return;
    const handlePopState = () => {
      if (pendingModuleHub) {
        setScreen(pendingModuleHub.code);
        setScreenParam(pendingModuleHub.param);
        try {
          window.history.pushState(
            { orvexScreen: pendingModuleHub.code, orvexParam: pendingModuleHub.param },
            '',
            `#${pendingModuleHub.code}`,
          );
        } catch {
          // Ignore history restrictions in sandboxed environments
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const nextHash = readScreenFromUrl();
      if (nextHash && nextHash !== screen) {
        const lastIdx = (() => {
          for (let i = historyStack.length - 1; i >= 0; i--) {
            if (historyStack[i].screen === nextHash) return i;
          }
          return -1;
        })();
        if (lastIdx >= 0) {
          const target = historyStack[lastIdx];
          setHistoryStack((s) => s.slice(0, lastIdx));
          setScreen(target.screen);
          setScreenParam(target.param);
        } else {
          setScreen(nextHash);
          setScreenParam(null);
        }
      } else {
        goBack();
      }
    };
    const handleHashChange = () => {
      const nextHash = readScreenFromUrl();
      if (nextHash && nextHash !== screen) {
        setScreen(nextHash);
        setScreenParam(null);
      }
    };
    const handleAndroidBack = (ev: Event) => {
      if (
        shouldBackToReturnsHub ||
        shouldBackToCustomersHub ||
        shouldBackToSuppliersHub ||
        shouldBackToCustodyHub ||
        shouldBackToInventoryHub ||
        shouldBackToEmployeesHub ||
        historyStack.length > 0 ||
        screen !== 'ORV-007'
      ) {
        ev.preventDefault();
        goBack();
      }
    };
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('hashchange', handleHashChange);
    document.addEventListener('backbutton', handleAndroidBack);

    const capApp = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            App?: {
              addListener?: (
                eventName: string,
                cb: () => void,
              ) => Promise<{ remove: () => void }> | { remove: () => void };
              exitApp?: () => void;
            };
          };
        };
      }
    ).Capacitor?.Plugins?.App;

    let capBackHandle: { remove: () => void } | null = null;
    if (capApp?.addListener) {
      const maybe = capApp.addListener('backButton', () => {
        if (
          shouldBackToReturnsHub ||
          shouldBackToCustomersHub ||
          shouldBackToSuppliersHub ||
          shouldBackToCustodyHub ||
          shouldBackToInventoryHub ||
          shouldBackToEmployeesHub ||
          historyStack.length > 0 ||
          screen !== 'ORV-007'
        ) {
          goBack();
        } else {
          capApp.exitApp?.();
        }
      });
      if (maybe && typeof (maybe as Promise<{ remove: () => void }>).then === 'function') {
        (maybe as Promise<{ remove: () => void }>).then((h) => {
          capBackHandle = h;
        }).catch(() => undefined);
      } else if (maybe && 'remove' in maybe) {
        capBackHandle = maybe as { remove: () => void };
      }
    }

    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('hashchange', handleHashChange);
      document.removeEventListener('backbutton', handleAndroidBack);
      capBackHandle?.remove();
    };
  }, [
    user,
    screen,
    historyStack,
    goBack,
    shouldBackToReturnsHub,
    shouldBackToCustomersHub,
    shouldBackToSuppliersHub,
    shouldBackToCustodyHub,
    shouldBackToInventoryHub,
    shouldBackToEmployeesHub,
    pendingModuleHub,
  ]);

  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const lastAuthCheckRef = useRef<number>(0);

  const refreshAll = useCallback(async () => {
    if (!user) return;
    if (refreshInFlightRef.current) return refreshInFlightRef.current;

    const run = async () => {
      const tId = user.tenantId;
      const uId = user.id;
      const ob = await listOutbox(tId, uId);
      setOutbox(ob);

      const shouldCheckAuth = online && Date.now() - lastAuthCheckRef.current > 30_000;
      const dashPromise = apiFetch<DashboardData>('/api/dashboard', { cacheKey: `dash:${tId}:${uId}` });
      const opsPromise = apiFetch<OperationsBundle>('/api/operations/bundle', { cacheKey: `ops:${tId}:${uId}` });
      const mePromise = shouldCheckAuth ? apiFetch<{ user: UserSession | null }>('/api/auth/me').catch(() => null) : Promise.resolve(null);
      if (shouldCheckAuth) lastAuthCheckRef.current = Date.now();

      const [dashRes, opsRes, meRes] = await Promise.allSettled([dashPromise, opsPromise, mePromise]);
    if (meRes.status === 'fulfilled' && meRes.value?.user && userRef.current) {
      const nextU = meRes.value.user;
      const curU = userRef.current;
      const changed =
        nextU.roleId !== curU.roleId ||
        nextU.roleKey !== curU.roleKey ||
        nextU.repId !== curU.repId ||
        nextU.branchId !== curU.branchId ||
        nextU.hasCustomPerms !== curU.hasCustomPerms ||
        Boolean(nextU.mustChangePassword) !== Boolean(curU.mustChangePassword) ||
        JSON.stringify(nextU.perms) !== JSON.stringify(curU.perms);
      if (changed) {
        setUser(nextU);
      }
    }
    if (dashRes.status === 'fulfilled') {
      setDashboard(dashRes.value);
      setSettings(dashRes.value.settings);
    }
    if (opsRes.status === 'fulfilled') {
      setOps(opsRes.value);
      setOpsError('');
    } else {
      const reason = opsRes.reason;
      setOpsError(reason instanceof Error ? reason.message : 'تعذر تحميل بيانات التشغيل والموظفين.');
    }

    // Platform Admin is blocked from tenant financial endpoints
    if (user.roleKey === 'platform') {
      setParties([]);
      setItems([]);
      setDocs([]);
      setCustodyList([]);
      setApprovals([]);
      setAccounting(null);
      setTargetsBundle(null);
      return;
    }

    const canParties =
      can('ORV-022', 'view') ||
      can('ORV-030', 'view') ||
      can('ORV-033', 'view') ||
      can('ORV-034', 'view') ||
      can('ORV-035', 'view') ||
      can('ORV-036', 'view') ||
      can('ORV-013', 'add') ||
      can('ORV-037', 'add') ||
      can('ORV-098', 'view') ||
      can('ORV-099', 'view') ||
      can('ORV-100', 'view') ||
      can('ORV-105', 'view') ||
      can('ORV-106', 'view') ||
      can('ORV-107', 'view') ||
      can('ORV-108', 'view') ||
      can('ORV-147', 'view') ||
      can('ORV-147', 'add');
    const canItems =
      can('ORV-042', 'view') ||
      can('ORV-013', 'add') ||
      can('ORV-037', 'add') ||
      can('ORV-062', 'add') ||
      can('ORV-062', 'view') ||
      can('ORV-052', 'view') ||
      can('ORV-098', 'view') ||
      can('ORV-099', 'view') ||
      can('ORV-102', 'view') ||
      can('ORV-105', 'view') ||
      can('ORV-147', 'view') ||
      can('ORV-147', 'add');
    const canDocs =
      can('ORV-012', 'view') ||
      can('ORV-036', 'view') ||
      can('ORV-067', 'view') ||
      can('ORV-068', 'view') ||
      can('ORV-070', 'view') ||
      can('ORV-027', 'view') ||
      can('ORV-071', 'view') ||
      can('ORV-084', 'view') ||
      can('ORV-087', 'view') ||
      can('ORV-088', 'view') ||
      can('ORV-090', 'view') ||
      can('ORV-098', 'view') ||
      can('ORV-099', 'view') ||
      can('ORV-100', 'view') ||
      can('ORV-101', 'view') ||
      can('ORV-102', 'view') ||
      can('ORV-104', 'view') ||
      can('ORV-105', 'view') ||
      can('ORV-126', 'view') ||
      can('ORV-127', 'view') ||
      can('ORV-128', 'view') ||
      can('ORV-129', 'view') ||
      can('ORV-058', 'view') ||
      can('ORV-059', 'view') ||
      can('ORV-060', 'view') ||
      can('ORV-061', 'view') ||
      can('ORV-062', 'view') ||
      can('ORV-064', 'view') ||
      can('ORV-065', 'view') ||
      can('ORV-066', 'view') ||
      can('ORV-048', 'view') ||
      can('ORV-052', 'view') ||
      can('ORV-077', 'view');
    const canCustody =
      can('ORV-058', 'view') ||
      can('ORV-059', 'view') ||
      can('ORV-059', 'add') ||
      can('ORV-060', 'view') ||
      can('ORV-060', 'add') ||
      can('ORV-061', 'view') ||
      can('ORV-061', 'add') ||
      can('ORV-062', 'view') ||
      can('ORV-062', 'add') ||
      can('ORV-063', 'view') ||
      can('ORV-064', 'view') ||
      can('ORV-064', 'add') ||
      can('ORV-065', 'view') ||
      can('ORV-066', 'view') ||
      can('ORV-066', 'add') ||
      can('ORV-101', 'view') ||
      can('ORV-105', 'view') ||
      can('ORV-007', 'view');
    const canApprovals =
      can('ORV-063', 'view') ||
      can('ORV-063', 'approve') ||
      can('ORV-058', 'view') ||
      can('ORV-064', 'view') ||
      can('ORV-066', 'view') ||
      can('ORV-007', 'view');
    const canTargets = can('ORV-109', 'view') || can('ORV-085', 'view') || can('ORV-086', 'view') || can('ORV-103', 'view') || can('ORV-105', 'view');

    const [partiesRes, itemsRes, docsRes, custRes, appRes, accRes, tgtRes] = await Promise.allSettled([
      canParties ? apiFetch<{ parties: PartyRow[] }>('/api/parties', { cacheKey: `parties:${tId}:${uId}` }) : Promise.resolve(null),
      canItems
        ? apiFetch<{ items: ItemRow[]; categories: typeof categories; units: typeof units; warehouses: typeof warehouses; canViewCost?: boolean }>('/api/inventory/items', {
            cacheKey: `items:${tId}:${uId}`,
          })
        : Promise.resolve(null),
      canDocs ? apiFetch<{ docs: DocRow[] }>('/api/docs', { cacheKey: `docs:${tId}:${uId}` }) : Promise.resolve(null),
      canCustody ? apiFetch<{ custody: CustodySummaryRow[] }>('/api/custody/summary', { cacheKey: `cust:${tId}:${uId}` }) : Promise.resolve(null),
      canApprovals ? apiFetch<{ approvals: AppCtx['approvals'] }>('/api/approvals', { cacheKey: `appr:${tId}:${uId}` }) : Promise.resolve(null),
      can('ORV-084', 'view') ||
      can('ORV-087', 'view') ||
      can('ORV-088', 'view') ||
      can('ORV-089', 'view') ||
      can('ORV-089', 'add') ||
      can('ORV-090', 'view') ||
      can('ORV-091', 'view') ||
      can('ORV-092', 'view') ||
      can('ORV-093', 'view') ||
      can('ORV-094', 'view') ||
      can('ORV-095', 'view') ||
      can('ORV-096', 'view') ||
      can('ORV-097', 'view') ||
      can('ORV-104', 'view') ||
      can('ORV-105', 'view') ||
      can('ORV-126', 'view') ||
      can('ORV-127', 'view') ||
      can('ORV-128', 'view') ||
      can('ORV-129', 'view') ||
      can('ORV-071', 'view') ||
      can('ORV-072', 'view') ||
      can('ORV-073', 'view') ||
      can('ORV-074', 'view') ||
      can('ORV-075', 'view') ||
      can('ORV-076', 'view')
        ? apiFetch<AccountingOverview>('/api/accounting/overview', { cacheKey: `acc:${tId}:${uId}` })
        : Promise.resolve(null),
      canTargets ? apiFetch<TargetsBundle>('/api/targets', { cacheKey: `tgt:${tId}:${uId}` }) : Promise.resolve(null),
    ]);

    const isAuthError = (reason: unknown): boolean => {
      const status = (reason as { status?: number } | null)?.status;
      if (status === 401 || status === 403) return true;
      const msg = reason instanceof Error ? reason.message : String(reason || '');
      return /\b(401|403)\b|غير مصرح|انتهت الجلسة/.test(msg);
    };

    if (partiesRes.status === 'fulfilled') {
      if (partiesRes.value) setParties(partiesRes.value.parties || []);
      else setParties([]);
    } else if (isAuthError(partiesRes.reason)) {
      setParties([]);
    }
    if (itemsRes.status === 'fulfilled') {
      if (itemsRes.value) {
        setItems(itemsRes.value.items || []);
        setCategories(itemsRes.value.categories || []);
        setUnits(itemsRes.value.units || []);
        setWarehouses(itemsRes.value.warehouses || []);
        setCanViewCost(itemsRes.value.canViewCost ?? true);
      } else {
        setItems([]);
        setCategories([]);
        setUnits([]);
        setWarehouses([]);
        setCanViewCost(false);
      }
    } else if (isAuthError(itemsRes.reason)) {
      setItems([]);
      setCategories([]);
      setUnits([]);
      setWarehouses([]);
      setCanViewCost(false);
    }
    if (docsRes.status === 'fulfilled') {
      if (docsRes.value) setDocs(docsRes.value.docs || []);
      else setDocs([]);
    } else if (isAuthError(docsRes.reason)) {
      setDocs([]);
    }
    if (custRes.status === 'fulfilled') {
      if (custRes.value) setCustodyList(custRes.value.custody || []);
      else setCustodyList([]);
    } else if (isAuthError(custRes.reason)) {
      setCustodyList([]);
    }
    if (appRes.status === 'fulfilled') {
      if (appRes.value) setApprovals(appRes.value.approvals || []);
      else setApprovals([]);
    } else if (isAuthError(appRes.reason)) {
      setApprovals([]);
    }
    if (accRes.status === 'fulfilled') {
      if (accRes.value) setAccounting(accRes.value);
      else setAccounting(null);
    } else if (isAuthError(accRes.reason)) {
      setAccounting(null);
    }
    if (tgtRes.status === 'fulfilled') {
      if (tgtRes.value) setTargetsBundle(tgtRes.value);
      else setTargetsBundle(null);
    } else if (isAuthError(tgtRes.reason)) {
      setTargetsBundle(null);
    }
    };

    const p = run().finally(() => {
      if (refreshInFlightRef.current === p) {
        refreshInFlightRef.current = null;
      }
    });
    refreshInFlightRef.current = p;
    return p;
  }, [user, online, can]);

  useEffect(() => {
    let active = true;
    (async () => {
      let loggedOut = false;
      try {
        loggedOut = window.sessionStorage.getItem('orvex_logged_out') === '1';
      } catch {
        loggedOut = false;
      }

      // Restore session from client storage for instant offline access
      const cached = getCachedSession();
      if (cached?.token && cached.user && !loggedOut) {
        if (!getAuthToken()) setAuthToken(cached.token);
        setUser(cached.user);
        if (cached.settings) setSettings(cached.settings);
      }

      try {
        const res = await apiFetch<{ user: UserSession | null; settings?: TenantSettings; demoMode?: boolean }>('/api/auth/me');
        if (!active) return;
        const isDemoEnabled = Boolean(res.demoMode);
        setDemoMode(isDemoEnabled);
        if (res.user) {
          lastAuthCheckRef.current = Date.now();
          setUser(res.user);
          if (res.settings) setSettings(res.settings);
          const currentTok = getAuthToken() || cached?.token;
          if (currentTok) {
            saveCachedSession({ token: currentTok, user: res.user, settings: res.settings });
          }
          return;
        }
        if (isDemoEnabled && !loggedOut) {
          const demo = await apiFetch<{ token: string; user: UserSession; settings: TenantSettings }>('/api/auth/demo-switch', {
            method: 'POST',
            body: JSON.stringify({ roleKey: 'owner' }),
          });
          if (!active) return;
          if (demo?.user) {
            lastAuthCheckRef.current = Date.now();
            setAuthToken(demo.token);
            setUser(demo.user);
            if (demo.settings) setSettings(demo.settings);
            saveCachedSession({ token: demo.token, user: demo.user, settings: demo.settings });
          }
        }
      } catch {
        // Fallback smoothly to cached session if available offline
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const scannedTenantRef = useRef<string>('');
  useEffect(() => {
    if (!user || !online || user.roleKey === 'platform') return;
    if (scannedTenantRef.current === `${user.tenantId}:${user.id}`) return;
    const timer = window.setTimeout(() => {
      scannedTenantRef.current = `${user.tenantId}:${user.id}`;
      apiFetch<{ created: number }>('/api/notifications/scan', { method: 'POST' })
        .then((res) => {
          if (res.created > 0) refreshAll();
        })
        .catch(() => undefined);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [user, online, refreshAll]);

  const runSync = useCallback(async () => {
    if (!user) return;
    try {
      if (online) {
        const res = await syncPendingOutbox(user.tenantId, user.id);
        if (res.synced > 0) notify(`تمت مزامنة ${res.synced} عملية معلقة بنجاح`, 'ok');
        if (res.conflicts > 0) notify(`يوجد ${res.conflicts} تعارض يحتاج مراجعة في ORV-119`, 'warn');
        if (res.blocked > 0) notify(`تم إيقاف ${res.blocked} عملية تابعة مؤقتاً بانتظار حل التعارضات في ORV-119`, 'warn');
        if (res.needsReview > 0) notify(`توجد ${res.needsReview} عملية قديمة بدون مستخدم مسجل وتحتاج مراجعتك في ORV-119`, 'warn');
      }
      setOutbox(await listOutbox(user.tenantId, user.id));
      await refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر مزامنة البيانات حالياً', 'warn');
    }
  }, [user, online, notify, refreshAll]);

  const lastBootSyncRef = useRef<string>('');
  useEffect(() => {
    if (!user || user.mustChangePassword) {
      lastBootSyncRef.current = '';
      return;
    }
    const syncKey = `${user.tenantId}:${user.id}:${online ? 1 : 0}`;
    if (lastBootSyncRef.current === syncKey) return;
    lastBootSyncRef.current = syncKey;
    if (online) {
      void runSync();
    } else {
      void refreshAll();
    }
  }, [user, online, runSync, refreshAll]);

  const postDoc = useCallback(
    async (payload: Record<string, unknown>, label?: string) => {
      if (!user) throw new Error('غير مسجل');
      if (postingDocRef.current) {
        return { error: 'جاري إرسال العملية بالفعل، يرجى الانتظار...' };
      }
      postingDocRef.current = true;
      try {
        const res = await apiFetch<Record<string, unknown>>('/api/docs/post', {
          method: 'POST',
          body: JSON.stringify(payload),
          tenantId: user.tenantId,
          userId: user.id,
          offlineLabel: label,
        });
        if (res.queuedOffline) {
          setOutbox(await listOutbox(user.tenantId, user.id));
          notify('تم حفظ العملية في طابور العمل دون اتصال وستتم مزامنتها تلقائياً', 'warn');
          return res;
        }
        if (res.pendingApproval) {
          await refreshAll();
          notify('تم إرسال العملية لمركز اعتمادات العهدة (ORV-063)', 'warn');
          return res;
        }
        await refreshAll();
        notify('تم اعتماد وترحيل المستند بنجاح', 'ok');
        return res;
      } finally {
        postingDocRef.current = false;
      }
    },
    [user, notify, refreshAll],
  );

  const saveDraft = useCallback(
    async (payload: Record<string, unknown>, draftId?: string) => {
      if (!user) throw new Error('غير مسجل');
      const res = await apiFetch<Record<string, unknown>>(draftId ? `/api/docs/${draftId}` : '/api/docs/draft', {
        method: draftId ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      });
      await refreshAll();
      notify(draftId ? 'تم تحديث المسودة (بدون أثر محاسبي)' : 'تم حفظ الفاتورة كمسودة قيد المراجعة', 'ok');
      return res;
    },
    [user, notify, refreshAll],
  );

  const deleteDraft = useCallback(
    async (docId: string) => {
      if (!user) throw new Error('غير مسجل');
      await apiFetch(`/api/docs/${docId}`, { method: 'DELETE' });
      await refreshAll();
      notify('تم حذف المسودة غير المرحلة بنجاح', 'ok');
    },
    [user, notify, refreshAll],
  );

  const switchAccount = useCallback(
    async (email: string, password: string) => {
      const resp = await apiFetch<{ token: string; user: UserSession; settings: TenantSettings }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      try {
        window.sessionStorage.removeItem('orvex_logged_out');
      } catch {
        // Ignore
      }
      setAuthToken(resp.token);
      saveCachedSession({ token: resp.token, user: resp.user, settings: resp.settings });
      draftStore.current = {};
      setHistoryStack([]);
      setUser(resp.user);
      setSettings(resp.settings);
      setScreen('ORV-007');
      setScreenParam(null);
      notify(`تم التبديل إلى: ${resp.user.roleName}`, 'ok');
    },
    [notify],
  );

  const resetDemo = useCallback(async () => {
    const resp = await apiFetch<{ token: string; user: UserSession; settings: TenantSettings }>('/api/auth/reset-demo', {
      method: 'POST',
    });
    setAuthToken(resp.token);
    saveCachedSession({ token: resp.token, user: resp.user, settings: resp.settings });
    draftStore.current = {};
    setHistoryStack([]);
    setUser(resp.user);
    setSettings(resp.settings);
    setScreen('ORV-007');
    setScreenParam(null);
    notify('تمت إعادة ضبط البيانات التجريبية بنجاح', 'ok');
  }, [notify]);

  const lockApp = useCallback(() => {
    if (!user) return;
    if (!hasLocalPinEnabled(user.id)) {
      notify('يرجى تعيين رمز قفل مكوّن من 4 أرقام أولاً من إعدادات الأمان.', 'warn');
      return;
    }
    setPinEntry('');
    setPinError('');
    setAppLocked(true);
  }, [user, notify]);

  const logout = useCallback(async () => {
    try {
      window.sessionStorage.setItem('orvex_logged_out', '1');
    } catch {
      // Ignore
    }
    const currentUserId = user?.id;
    const currentTenantId = user?.tenantId;
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    clearAuthToken();
    clearCachedSession();
    clearAssistantHistoryStorage(currentTenantId, currentUserId);
    if (currentUserId) {
      await clearCacheStore(currentUserId).catch(() => undefined);
    }
    draftStore.current = {};
    setHistoryStack([]);
    setAppLocked(false);
    setUser(null);
    setSettings(null);
    setAuthScreen('ORV-002');
  }, [user]);

  const previousCode = shouldBackToReturnsHub
    ? 'ORV-021'
    : shouldBackToCustomersHub
      ? customersCfg.hubEntryScreen
      : shouldBackToSuppliersHub
        ? 'ORV-030'
        : shouldBackToCustodyHub
          ? custodyCfg.hubEntryScreen
          : shouldBackToInventoryHub
            ? inventoryCfg.hubEntryScreen
            : shouldBackToEmployeesHub
              ? employeesCfg.hubEntryScreen
              : historyStack.length > 0
                ? historyStack[historyStack.length - 1].screen
                : getPermittedParentScreen(screen, can);
  const canGoBack =
    shouldBackToReturnsHub ||
    shouldBackToCustomersHub ||
    shouldBackToSuppliersHub ||
    shouldBackToCustodyHub ||
    shouldBackToInventoryHub ||
    shouldBackToEmployeesHub ||
    historyStack.length > 0 ||
    Boolean(previousCode && previousCode !== screen);

  const navCtxValue = useMemo(() => {
    const activeModule = getModuleForScreen(screen);
    const prevCode = previousCode;
    const prevTitle = shouldBackToReturnsHub
      ? lang === 'ar'
        ? 'المرتجعات'
        : 'Returns'
      : shouldBackToCustomersHub
          ? lang === 'ar'
            ? 'العملاء'
            : 'Customers'
          : shouldBackToSuppliersHub
            ? lang === 'ar'
              ? 'الموردون'
              : 'Suppliers'
            : shouldBackToCustodyHub
              ? lang === 'ar'
                ? 'العهد والمصروفات'
                : 'Custody & Expenses'
              : shouldBackToInventoryHub
                ? lang === 'ar'
                  ? 'المخزون'
                  : 'Inventory'
                : shouldBackToEmployeesHub
                  ? lang === 'ar'
                    ? 'الموظفون'
                    : 'Employees'
                  : prevCode
                    ? getScreenDisplayName(prevCode, lang)
                    : '';
    return {
      screen,
      canGoBack,
      previousCode: prevCode,
      previousTitle: prevTitle,
      activeModule,
      isSubScreen: screen !== 'ORV-007',
      goBack,
      go: navigateTo,
    };
  }, [
    screen,
    canGoBack,
    previousCode,
    shouldBackToReturnsHub,
    shouldBackToCustomersHub,
    shouldBackToSuppliersHub,
    shouldBackToCustodyHub,
    shouldBackToInventoryHub,
    shouldBackToEmployeesHub,
    lang,
    goBack,
    navigateTo,
  ]);

  if (booting) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[var(--bg)] text-[var(--text)] px-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <OrvexBrandLockup size={58} />
          <div className="text-xs text-[var(--text-muted)]">جاري تجهيز مساحة العمل...</div>
        </div>
      </div>
    );
  }

  if (!user || !settings) {
    return (
      <AuthViews
        authScreen={authScreen}
        setAuthScreen={setAuthScreen}
        dark={dark}
        setDark={setDark}
        demoMode={demoMode}
        onAuthenticated={(u, s) => {
          try {
            window.sessionStorage.removeItem('orvex_logged_out');
          } catch {
            // Ignore
          }
          const token = getAuthToken();
          if (token) {
            saveCachedSession({ token, user: u, settings: s });
          }
          draftStore.current = {};
          setHistoryStack([]);
          setUser(u);
          setSettings(s);
          setScreen('ORV-007');
          setScreenParam(null);
        }}
      />
    );
  }

  if (user.mustChangePassword) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[var(--bg)] text-[var(--text)] px-5 py-8">
        <div className={`${cardCls} w-full max-w-[400px] p-5 space-y-4`}>
          <div className="flex flex-col items-center text-center space-y-2">
            <OrvexLogo size={44} />
            <h1 className="text-[16px] font-extrabold text-[var(--text)]">تغيير كلمة المرور المؤقتة إلزامي</h1>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              حسابك ({user.email}) مفعّل بكلمة مرور مؤقتة. يجب تعيين كلمة مرور جديدة من 8 أحرف على الأقل قبل استخدام المنصة.
            </p>
          </div>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setForcePassError('');
              if (!forceOldPass || forceNewPass.length < 8) {
                setForcePassError('كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف.');
                return;
              }
              if (forceNewPass !== forceConfirmPass) {
                setForcePassError('تأكيد كلمة المرور الجديدة غير متطابق.');
                return;
              }
              setForcePassBusy(true);
              try {
                await apiFetch('/api/auth/change-password', {
                  method: 'POST',
                  body: JSON.stringify({ oldPassword: forceOldPass, newPassword: forceNewPass }),
                });
                const updatedUser: UserSession = { ...user, mustChangePassword: false };
                const tok = getAuthToken();
                if (tok) {
                  saveCachedSession({ token: tok, user: updatedUser, settings });
                }
                setForceOldPass('');
                setForceNewPass('');
                setForceConfirmPass('');
                setUser(updatedUser);
                notify('تم تحديث كلمة المرور وتفعيل الحساب بنجاح', 'ok');
              } catch (err) {
                setForcePassError(err instanceof Error ? err.message : 'تعذر تغيير كلمة المرور');
              } finally {
                setForcePassBusy(false);
              }
            }}
          >
            <input
              type="password"
              required
              autoFocus
              className={inputCls}
              value={forceOldPass}
              onChange={(e) => setForceOldPass(e.target.value)}
              placeholder="كلمة المرور المؤقتة الحالية"
            />
            <input
              type="password"
              required
              minLength={8}
              className={inputCls}
              value={forceNewPass}
              onChange={(e) => setForceNewPass(e.target.value)}
              placeholder="كلمة المرور الجديدة (8 أحرف فأكثر)"
            />
            <input
              type="password"
              required
              minLength={8}
              className={inputCls}
              value={forceConfirmPass}
              onChange={(e) => setForceConfirmPass(e.target.value)}
              placeholder="تأكيد كلمة المرور الجديدة"
            />
            {forcePassError && <div className="text-xs font-bold text-[var(--expense)]">{forcePassError}</div>}
            <button type="submit" disabled={forcePassBusy} className={`${btnPrimary} w-full`}>
              {forcePassBusy ? 'جاري التحديث...' : 'حفظ كلمة المرور والدخول'}
            </button>
          </form>
          <button type="button" onClick={() => void logout()} className={`${btnSecondary} w-full text-xs`}>
            تسجيل الخروج
          </button>
        </div>
      </div>
    );
  }

  const ctx: AppCtx = {
    user,
    settings,
    demoMode,
    lang,
    dark,
    themeMode,
    online,
    screen,
    screenParam,
    canGoBack,
    previousScreen: previousCode,
    draftStore,
    outbox,
    dashboard,
    parties,
    items,
    categories,
    units,
    warehouses,
    docs,
    custodyList,
    approvals,
    accounting,
    ops,
    opsError,
    canViewCost,
    targetsBundle,
    setLang,
    setDark,
    setThemeMode,
    go: navigateTo,
    goBack,
    can,
    notify,
    refreshAll,
    postDoc,
    saveDraft,
    deleteDraft,
    runSync,
    switchAccount,
    resetDemo,
    lockApp,
    logout,
  };

  function renderCurrentScreen(): React.ReactNode {
    if (!canOpenScreen(screen, can)) {
      const firstPermitted = getFirstPermittedScreen(can, screen);
      const canGoHome = screen !== 'ORV-007' && canOpenScreen('ORV-007', can);
      return (
        <div className={`${cardCls} p-5 text-center space-y-2.5`}>
          <ShieldAlert className="w-7 h-7 text-[var(--expense)] mx-auto" />
          <div className="font-bold text-[15px] text-[var(--text)]">غير مصرح بعرض هذه الشاشة</div>
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            {firstPermitted || canGoHome
              ? `دورك الحالي (${user?.roleName}) لا يملك صلاحية العرض على هذه الوحدة.`
              : `لا توجد صلاحيات مفعّلة لحسابك (${user?.roleName}) حالياً. تواصل مع مالك المنشأة لتفعيل الصلاحيات المطلوبة.`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1.5">
            {canGoBack && (
              <button type="button" onClick={() => ctx.goBack()} className={btnSecondary}>
                رجوع للشاشة السابقة
              </button>
            )}
            {canGoHome ? (
              <button type="button" onClick={() => ctx.go('ORV-007')} className={btnPrimary}>
                العودة إلى الرئيسية
              </button>
            ) : firstPermitted ? (
              <button type="button" onClick={() => ctx.go(firstPermitted)} className={btnPrimary}>
                فتح {getScreenDisplayName(firstPermitted, lang)}
              </button>
            ) : (
              <button type="button" onClick={() => void ctx.logout()} className={btnDanger}>
                تسجيل الخروج
              </button>
            )}
          </div>
        </div>
      );
    }

    if (screen === 'ORV-007') return <DashboardView ctx={ctx} />;
    if (screen === 'ORV-010') return <NotificationsCenterView ctx={ctx} />;
    if (['ORV-109', 'ORV-085', 'ORV-086', 'ORV-103'].includes(screen)) {
      return <TargetsPerformanceViews ctx={ctx} />;
    }

    if (['ORV-130', 'ORV-131', 'ORV-132'].includes(screen)) {
      return <SalesPurchasesViews ctx={{ ...ctx, screen: 'ORV-012' }} />;
    }
    const num = Number(screen.replace('ORV-', ''));
    if ((num >= 12 && num <= 21) || (num >= 36 && num <= 41) || screen === 'ORV-062') {
      return <SalesPurchasesViews ctx={ctx} />;
    }
    if ((num >= 22 && num <= 35) || (num >= 42 && num <= 57)) {
      return <PartiesInventoryViews ctx={ctx} />;
    }
    if (num >= 58 && num <= 76) {
      return <CustodyCashExpensesViews ctx={ctx} />;
    }
    if ((num >= 87 && num <= 105) || (num >= 126 && num <= 129)) {
      return <AccountingReportsViews ctx={ctx} />;
    }
    if (screen === 'ORV-110') {
      return <SettingsCenterView ctx={ctx} />;
    }
    if (['ORV-142', 'ORV-143', 'ORV-144', 'ORV-145', 'ORV-146'].includes(screen)) {
      return <MobileUtilitiesViews ctx={ctx} />;
    }
    if (screen === 'ORV-147') {
      return <RecurringTransactionsView ctx={ctx} />;
    }
    if (screen === 'ORV-148') {
      return <InquiriesView ctx={ctx} />;
    }
    return <AdminOperationsViews ctx={ctx} />;
  }

  return (
    <OrvexNavContext.Provider value={navCtxValue}>
      <ShellLayout ctx={ctx}>
        {toast && (
          <div
            role="status"
            className={`fixed bottom-[calc(76px+env(safe-area-inset-bottom))] inset-x-3.5 mx-auto max-w-[402px] z-50 rounded-[var(--r-control)] border px-4 py-3 text-[13px] font-bold shadow-[var(--shadow-lg)] no-print orvex-sheet-enter ${
              toast.tone === 'err'
                ? 'bg-[var(--error-solid)] text-[var(--on-error)] border-[var(--error-solid)]'
                : toast.tone === 'warn'
                  ? 'bg-[var(--warning-solid)] text-[var(--on-warning)] border-[var(--warning-solid)]'
                  : 'bg-[var(--success-solid)] text-[var(--on-success)] border-[var(--success-solid)]'
            }`}
          >
            {toast.msg}
          </div>
        )}
        {appLocked && (
          <div className="fixed inset-0 z-[70] bg-[var(--bg)]/95 backdrop-blur-md flex items-center justify-center p-5 no-print">
            <div className={`${cardCls} w-full max-w-[380px] p-5 space-y-4 text-center`}>
              <div className="w-12 h-12 rounded-[var(--r-control)] bg-[var(--primary-soft)] text-[var(--pri)] inline-flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h2 className="text-[16px] font-bold text-[var(--text)]">التطبيق مقفل</h2>
                <p className="text-xs text-[var(--text-muted)]">
                  أدخل رمز القفل السريع (PIN) لفتح حساب {user.name}
                </p>
              </div>
              <form
                className="space-y-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    const ok = await verifyLocalPin(user.id, pinEntry);
                    if (ok) {
                      setAppLocked(false);
                      setPinEntry('');
                      setPinError('');
                    } else {
                      setPinError('رمز القفل غير صحيح');
                    }
                  } catch {
                    setPinError('تعذر التحقق من رمز القفل');
                  }
                }}
              >
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  autoFocus
                  value={pinEntry}
                  onChange={(e) => {
                    setPinEntry(e.target.value.replace(/\D/g, ''));
                    setPinError('');
                  }}
                  placeholder="••••"
                  className={`${inputCls} text-center font-mono-num text-lg tracking-[0.4em]`}
                />
                {pinError && <div className="text-xs font-semibold text-[var(--expense)]">{pinError}</div>}
                <button type="submit" className={`${btnPrimary} w-full`}>
                  فتح التطبيق
                </button>
              </form>
              <button type="button" onClick={() => logout()} className={`${btnDanger} w-full text-xs`}>
                تسجيل الخروج
              </button>
            </div>
          </div>
        )}
        {renderCurrentScreen()}
        <DocumentShareSheet ctx={ctx} />
      </ShellLayout>
    </OrvexNavContext.Provider>
  );
}
