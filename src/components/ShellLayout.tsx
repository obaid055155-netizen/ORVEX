import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  BookOpen,
  Boxes,
  Briefcase,
  Building2,
  CheckCheck,
  CreditCard,
  Database,
  Download,
  Globe,
  HelpCircle,
  Home,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  Palette,
  Percent,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ServerCog,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sun,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { AppCtx } from '../lib/appTypes';
import { formatDateAr, formatNotificationText } from '../lib/i18n';
import {
  MENU_SECTIONS,
  ORVEX_MENU_MODULES,
  getModuleForScreen,
  getScreenDisplayName,
} from '../lib/navContext';
import { usePWAInstall } from '../lib/pwa';
import { SCREENS } from '../shared/catalog';
import { GlobalSearchSheet } from './GlobalSearchSheet';
import { QuickAddSheet } from './QuickAddFab';
import { BottomSheet, EmptyState, OrvexLogo, btnSecondary } from './UiPrimitives';

export function ShellLayout({
  ctx,
  children,
}: {
  ctx: AppCtx;
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const pwa = usePWAInstall();

  const currentScreenMeta = useMemo(() => SCREENS.find((s) => s.code === ctx.screen), [ctx.screen]);
  const activeModule = useMemo(() => getModuleForScreen(ctx.screen), [ctx.screen]);

  useEffect(() => {
    const openMenu = () => setSidebarOpen(true);
    window.addEventListener('orvex:open-menu', openMenu);
    return () => window.removeEventListener('orvex:open-menu', openMenu);
  }, []);

  const isFullscreenSales = ['ORV-013', 'ORV-014', 'ORV-015', 'ORV-037'].includes(ctx.screen);

  const permittedScreens = useMemo(() => {
    return SCREENS.filter((s) => {
      if (s.id <= 6 || s.code === 'ORV-008' || s.code === 'ORV-009') return false;
      return ctx.can(s.code, 'view');
    });
  }, [ctx]);

  const operationalSections = useMemo(() => {
    const opsSectionIds = new Set(['commercial', 'parties_inventory', 'finance_control']);
    return MENU_SECTIONS.filter((sec) => opsSectionIds.has(sec.id))
      .map((sec) => {
        const modules = ORVEX_MENU_MODULES.filter((m) => m.section === sec.id && m.id !== 'dashboard')
          .map((mod) => {
            const modScreens = mod.screenCodes
              .map((code) => permittedScreens.find((s) => s.code === code))
              .filter((x): x is NonNullable<typeof x> => Boolean(x));
            return { mod, modScreens };
          })
          .filter((item) => item.modScreens.length > 0);
        return { sec, modules };
      })
      .filter((g) => g.modules.length > 0);
  }, [permittedScreens]);

  const sidebarGroups = useMemo(
    () =>
      [
        {
          id: 'settings_account',
          title: ctx.lang === 'ar' ? 'الإعدادات والحساب' : 'Settings & Account',
          items: [
            {
              id: 'settings',
              code: 'ORV-110',
              label: ctx.lang === 'ar' ? 'الإعدادات العامة' : 'General Settings',
              desc: ctx.lang === 'ar' ? 'المتجر، البنك، الشعار، والمبيعات' : 'Store, bank & sales rules',
              icon: Settings,
            },
            {
              id: 'company',
              code: 'ORV-111',
              label: ctx.lang === 'ar' ? 'الفروع والمستودعات' : 'Branches & Warehouses',
              desc: ctx.lang === 'ar' ? 'إضافة وإدارة الفروع والعناوين' : 'Branches & addresses',
              icon: Building2,
            },
            {
              id: 'team',
              code: ctx.can('ORV-080', 'view') ? 'ORV-080' : 'ORV-110',
              label: ctx.lang === 'ar' ? 'إضافة العمال وصلاحياتهم' : 'Team & Permissions',
              desc: ctx.lang === 'ar' ? 'حسابات العمال ومفاتيح الصلاحيات' : 'Workers & permission toggles',
              icon: ShieldCheck,
            },
            {
              id: 'tax',
              code: 'ORV-112',
              label: ctx.lang === 'ar' ? 'الضرائب والعملة والترقيم' : 'Tax, Currency & Numbers',
              desc: ctx.lang === 'ar' ? 'العملة، الضريبة، وتسلسل الفواتير' : 'VAT, currency & prefixes',
              icon: Percent,
            },
            {
              id: 'wallets',
              code: 'ORV-143',
              label: ctx.lang === 'ar' ? 'المحافظ الرقمية' : 'Digital Wallets',
              desc: ctx.lang === 'ar' ? 'مدى، STC Pay، وحسابات التحصيل' : 'STC Pay, Mada & wallets',
              icon: Wallet,
            },
            {
              id: 'printer',
              code: 'ORV-144',
              label: ctx.lang === 'ar' ? 'الطابعة وقوالب الطباعة' : 'Printer & Templates',
              desc: ctx.lang === 'ar' ? 'مقاس 58/80/A4 وطباعة تجريبية' : 'Thermal & A4 printing',
              icon: Printer,
            },
            {
              id: 'appearance',
              code: 'ORV-120',
              label: ctx.lang === 'ar' ? 'المظهر واللغة والأمان' : 'Appearance & Security',
              desc: ctx.lang === 'ar' ? 'الوضع، اللغة، التنسيق، وقفل PIN' : 'Theme, language & PIN lock',
              icon: Palette,
            },
            {
              id: 'subscription',
              code: 'ORV-116',
              label: ctx.lang === 'ar' ? 'الاشتراك والتفعيل' : 'Subscription & Plan',
              desc: ctx.lang === 'ar' ? 'حالة الباقة والتجديد' : 'Plan status & activation',
              icon: CreditCard,
            },
          ],
        },
        {
          id: 'backup_sync',
          title: ctx.lang === 'ar' ? 'النسخ الاحتياطي والمزامنة' : 'Backup & Sync',
          items: [
            {
              id: 'backup',
              code: 'ORV-117',
              label: ctx.lang === 'ar' ? 'النسخ الاحتياطي والاستعادة' : 'Backup & Restore',
              desc: ctx.lang === 'ar' ? 'حفظ واستعادة نسخة كاملة' : 'Export & restore data',
              icon: Database,
            },
            {
              id: 'sync',
              code: 'ORV-119',
              label: ctx.lang === 'ar' ? 'طابور المزامنة دون اتصال' : 'Offline Sync Queue',
              desc: ctx.lang === 'ar' ? 'متابعة العمليات المعلقة والتعارضات' : 'Pending queue & conflicts',
              icon: RefreshCw,
              badge: true,
            },
          ],
        },
        {
          id: 'help_support',
          title: ctx.lang === 'ar' ? 'المساعدة والدعم' : 'Help & Support',
          items: [
            {
              id: 'support',
              code: 'ORV-146',
              label: ctx.lang === 'ar' ? 'الدعم الفني والمساعدة' : 'Support & Help',
              desc: ctx.lang === 'ar' ? 'دليل الاستخدام، الخصوصية، والتحديث' : 'Help center & privacy',
              icon: HelpCircle,
            },
          ],
        },
      ]
        .map((group) => ({
          ...group,
          items: group.items.filter((item) => ctx.can(item.code, 'view')),
        }))
        .filter((group) => group.items.length > 0),
    [ctx],
  );

  const hasInlineSearch = useMemo(
    () => new Set(['ORV-012', 'ORV-036', 'ORV-022', 'ORV-030', 'ORV-042', 'ORV-067']).has(ctx.screen),
    [ctx.screen],
  );

  const unreadCount = ctx.dashboard?.unreadNotifs?.length || 0;
  const pendingOutbox = ctx.outbox.filter((o) => o.status === 'pending' || o.status === 'conflict').length;

  // Resolve 4 outer slots for the 5-item bottom bar (Slot 3 center is prominent + FAB)
  const navSlots = useMemo(() => {
    if (ctx.user.roleKey === 'platform') {
      return {
        slot1: { code: 'ORV-007', label: ctx.lang === 'ar' ? 'الرئيسية' : 'Home', icon: Home, modId: 'dashboard' },
        slot2: { code: 'ORV-139', label: ctx.lang === 'ar' ? 'الاختبارات' : 'QA', icon: ServerCog, modId: 'settings' },
        slot4: { code: 'ORV-110', label: ctx.lang === 'ar' ? 'الإعدادات' : 'Settings', icon: Users, modId: 'settings' },
      };
    }

    const salesTab = ctx.can('ORV-012', 'view')
      ? { code: 'ORV-012', label: ctx.lang === 'ar' ? 'المبيعات' : 'Sales', icon: ShoppingCart, modId: 'sales' }
      : ctx.can('ORV-036', 'view')
        ? { code: 'ORV-036', label: ctx.lang === 'ar' ? 'المشتريات' : 'Purchases', icon: ShoppingCart, modId: 'purchases' }
        : ctx.can('ORV-087', 'view')
          ? { code: 'ORV-087', label: ctx.lang === 'ar' ? 'المحاسبة' : 'Accounting', icon: BookOpen, modId: 'accounting' }
          : { code: 'ORV-042', label: ctx.lang === 'ar' ? 'المخزون' : 'Inventory', icon: Boxes, modId: 'inventory' };

    const isFieldRep = Boolean(ctx.user.repId) && !ctx.user.isIndependent;
    const rightTab = isFieldRep && ctx.can('ORV-058', 'view')
      ? { code: 'ORV-058', label: ctx.lang === 'ar' ? 'العهدة' : 'Custody', icon: Briefcase, modId: 'custody' }
      : ctx.can('ORV-042', 'view')
        ? { code: 'ORV-042', label: ctx.lang === 'ar' ? 'المخزون' : 'Inventory', icon: Boxes, modId: 'inventory' }
        : ctx.can('ORV-087', 'view')
          ? { code: 'ORV-087', label: ctx.lang === 'ar' ? 'المحاسبة' : 'Accounting', icon: BookOpen, modId: 'accounting' }
          : { code: 'ORV-022', label: ctx.lang === 'ar' ? 'العملاء' : 'Clients', icon: Users, modId: 'customers' };

    return {
      slot1: { code: 'ORV-007', label: ctx.lang === 'ar' ? 'الرئيسية' : 'Home', icon: Home, modId: 'dashboard' },
      slot2: salesTab,
      slot4: rightTab,
    };
  }, [ctx]);

  const handleCenterFab = () => {
    if (ctx.user.roleKey === 'platform') {
      ctx.go('ORV-139');
      return;
    }
    setQuickAddOpen(true);
  };

  const BackIcon = ctx.lang === 'ar' ? ArrowRight : ArrowLeft;
  const subScreenLabel = getScreenDisplayName(ctx.screen, ctx.lang) || currentScreenMeta?.nameAr || ctx.screen;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[var(--card)] text-[var(--tx)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      {/* Brand Lockup */}
      <div className="min-h-[60px] px-3.5 border-b border-[var(--bd)] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            ctx.go('ORV-007');
            setSidebarOpen(false);
          }}
          className="flex items-center gap-2.5 min-w-0 min-h-[48px] text-start cursor-pointer"
        >
          <OrvexLogo size={36} variant="plain" logoDataUrl={ctx.settings.logoDataUrl} />
          <div className="min-w-0">
            <div className="font-semibold text-[15px] text-[var(--tx)] leading-[1.35]">
              ORVEX <span className="opacity-40 font-normal">|</span> أورفكس
            </div>
            <div className="text-[12px] font-normal text-[var(--mu)] leading-[1.4] truncate">{ctx.settings.name}</div>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="إغلاق القائمة"
          className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-[var(--r-tile)] text-[var(--mu)] hover:bg-[var(--surface-2)] active:bg-[var(--surface-2)] cursor-pointer shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Quick Connection & Sync Status */}
      <div className="p-3 border-b border-[var(--bd)] space-y-2 shrink-0">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                await ctx.runSync();
              } catch (err) {
                ctx.notify(err instanceof Error ? err.message : 'تعذر المزامنة', 'err');
              }
            }}
            className={`flex-1 min-h-[48px] px-3 rounded-[var(--r-control)] border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              ctx.online
                ? 'border-[var(--bd)] bg-[var(--card)] text-[var(--ok)] active:border-[var(--ok)]'
                : 'border-[var(--warning-bd)] bg-[var(--warning-soft)] text-[var(--wa)]'
            }`}
          >
            {ctx.online ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
            <span>{ctx.online ? 'متصل • تحديث' : 'دون اتصال'}</span>
            {pendingOutbox > 0 && <span className="tabular-nums">({pendingOutbox})</span>}
          </button>

          {pwa.canPromptInstall && (
            <button
              type="button"
              onClick={() => pwa.install()}
              className="min-h-[48px] px-3 rounded-[var(--r-control)] orvex-pri-grad text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>تثبيت</span>
            </button>
          )}
        </div>
      </div>

      {/* Account & Settings Only — Organized into 3 Clean Groups */}
      <nav aria-label="الإعدادات والحساب" className="flex-1 overflow-y-auto px-3 py-2.5 space-y-3">
        {sidebarGroups.map((group, gIdx) => (
          <div key={group.id} className={gIdx > 0 ? 'pt-2.5 border-t border-[var(--bd)]/80 space-y-1' : 'space-y-1'}>
            <div className="px-2.5 pb-1 text-[11px] font-bold text-[var(--mu)]">
              {group.title}
            </div>
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = ctx.screen === item.code && !(item.id === 'team' && item.code === 'ORV-110');
              return (
                <button
                  key={item.id}
                  type="button"
                  data-nav-account={item.id}
                  onClick={() => {
                    ctx.go(item.code);
                    setSidebarOpen(false);
                  }}
                  className={`w-full min-h-[50px] px-2.5 py-2 rounded-[var(--r-control)] flex items-center gap-2.5 text-start cursor-pointer transition-all ${
                    isActive
                      ? 'orvex-pri-grad'
                      : 'text-[var(--tx)] active:bg-[var(--surface-2)]'
                  }`}
                >
                  <span
                    className={`w-9 h-9 rounded-[11px] inline-flex items-center justify-center shrink-0 ${
                      isActive ? 'bg-white/20 text-[var(--onpri)]' : 'bg-[var(--primary-soft)] text-[var(--pri)]'
                    }`}
                  >
                    <Icon className="w-[18px] h-[18px]" strokeWidth={1.9} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[13px] leading-snug ${isActive ? 'font-bold text-[var(--onpri)]' : 'font-semibold text-[var(--tx)]'}`}>
                      {item.label}
                    </span>
                    <span className={`block text-[10.5px] leading-snug truncate mt-0.5 ${isActive ? 'text-[var(--onpri)]/80' : 'text-[var(--mu)]'}`}>
                      {item.desc}
                    </span>
                  </span>
                  {'badge' in item && item.badge && pendingOutbox > 0 && (
                    <span
                      className={`min-w-[20px] h-5 px-1.5 rounded-full text-[10.5px] font-bold tabular-nums inline-flex items-center justify-center shrink-0 ${
                        isActive ? 'bg-white/25 text-[var(--onpri)]' : 'bg-[var(--warning-soft)] text-[var(--wa)] border border-[var(--warning-bd)]'
                      }`}
                    >
                      {pendingOutbox}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Account Footer (Clean — no role-switcher dropdown arrow) */}
      <div className="p-3 border-t border-[var(--bd)] shrink-0">
        <button
          type="button"
          onClick={() => {
            setProfileOpen(true);
            setSidebarOpen(false);
          }}
          className="w-full min-h-[48px] px-3 py-2 rounded-[var(--r-control)] bg-[var(--surface-2)] border border-[var(--bd)] active:border-[var(--pri)] flex items-center justify-between gap-2 text-start cursor-pointer transition-colors"
        >
          <div className="min-w-0">
            <div className="text-xs font-bold text-[var(--tx)] leading-snug truncate">{ctx.user.name}</div>
            <div className="text-[11px] text-[var(--pri)] font-bold leading-snug truncate">
              {ctx.user.roleKey === 'owner' ? 'مالك المنشأة' : ctx.user.roleName}
            </div>
          </div>
          <LogOut className="w-4 h-4 text-[var(--mu)] shrink-0" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh flex flex-col items-center bg-[var(--bg)] text-[var(--tx)]">
      {/* Mobile Slide-over Navigation Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 flex justify-center no-print">
          <div className="w-full max-w-[460px] flex h-full">
            <div className="w-[84%] max-w-[320px] h-full shadow-[var(--shadow-drawer)] border-e border-[var(--bd)]">
              {sidebarContent}
            </div>
            <div className="flex-1 bg-[var(--backdrop)] backdrop-blur-[1px]" onClick={() => setSidebarOpen(false)} />
          </div>
        </div>
      )}

      {/* Mobile App Frame (Android-only 460px centered column) */}
      <div className="relative flex-1 w-full max-w-[460px] min-h-dvh flex flex-col bg-[var(--bg)] border-x border-[var(--bd)]/70 min-w-0 overflow-x-clip">
        {/* Flowing Curved Aqua Ribbon Background Accents (matched to reference) */}
        <div className="pointer-events-none fixed inset-x-0 top-0 bottom-0 z-0 flex justify-center no-print overflow-hidden">
          <div className="relative w-full max-w-[460px] h-full">
            <svg
              viewBox="0 0 430 420"
              preserveAspectRatio="xMidYMin slice"
              aria-hidden="true"
              className="w-full h-[380px] opacity-95"
            >
              <path
                d="M-20 0 H450 V88 C360 150 230 92 118 158 C55 195 10 218 -20 205 Z"
                fill="var(--wave-1)"
              />
              <path
                d="M150 -10 C215 62 325 32 450 92 L450 -10 Z"
                fill="var(--wave-2)"
                opacity="0.55"
              />
              <path
                d="M-20 185 C45 215 105 245 195 232 C105 278 40 265 -20 245 Z"
                fill="var(--wave-3)"
                opacity="0.7"
              />
            </svg>
            <svg
              viewBox="0 0 430 140"
              preserveAspectRatio="xMidYMax slice"
              aria-hidden="true"
              className="absolute bottom-0 inset-x-0 w-full h-[130px] opacity-80"
            >
              <path
                d="M-20 140 L-20 92 C75 48 165 112 270 72 C345 45 405 64 450 42 L450 140 Z"
                fill="var(--wave-1)"
              />
            </svg>
          </div>
        </div>

        {/* Mobile Top Header */}
        {!isFullscreenSales && (
          <header
          className={`sticky top-0 z-30 pt-[max(0.45rem,env(safe-area-inset-top))] px-4 pb-1 text-[var(--tx)] no-print ${
            ctx.screen !== 'ORV-007' ? 'bg-[var(--bg)]/88 backdrop-blur-md' : 'bg-transparent'
          }`}
        >
            {ctx.screen !== 'ORV-007' ? (
              <div className="min-h-[48px] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    data-testid="topbar-back-btn"
                    onClick={() => ctx.goBack()}
                    aria-label={ctx.lang === 'ar' ? 'رجوع للشاشة السابقة' : 'Go back'}
                    title={
                      ctx.previousScreen
                        ? `${ctx.lang === 'ar' ? 'رجوع إلى' : 'Back to'}: ${getScreenDisplayName(ctx.previousScreen, ctx.lang)}`
                        : undefined
                    }
                    className="w-[42px] h-[42px] inline-flex items-center justify-center rounded-[13px] bg-[var(--card)] border border-[var(--bd)]/75 shadow-[var(--shadow-sm)] active:border-[var(--pri)] text-[var(--tx)] shrink-0 cursor-pointer transition-all"
                  >
                    <BackIcon className="w-4 h-4 text-[var(--pri)]" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="text-[15.5px] font-bold text-[var(--tx)] truncate leading-[1.3]">
                      {subScreenLabel}
                    </div>
                    <div className="text-[11.5px] font-medium text-[var(--mu)] truncate leading-[1.4]">
                      {ctx.settings.name}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {!hasInlineSearch && (
                    <button
                      type="button"
                      onClick={() => setSearchOpen(true)}
                      aria-label="بحث"
                      className="w-[42px] h-[42px] rounded-[13px] bg-[var(--card)] border border-[var(--bd)]/75 shadow-[var(--shadow-sm)] inline-flex items-center justify-center text-[var(--tx)] active:border-[var(--pri)] cursor-pointer transition-all"
                    >
                      <Search className="w-[18px] h-[18px]" strokeWidth={1.9} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setNotifOpen(true)}
                    aria-label="تنبيهات"
                    className="relative w-[42px] h-[42px] rounded-[13px] bg-[var(--card)] border border-[var(--bd)]/75 shadow-[var(--shadow-sm)] inline-flex items-center justify-center text-[var(--tx)] active:border-[var(--pri)] cursor-pointer transition-all"
                  >
                    <Bell className="w-[18px] h-[18px]" strokeWidth={1.9} />
                    {unreadCount > 0 && (
                      <span className="absolute -top-1.5 -left-1.5 min-w-[19px] h-[19px] px-1 rounded-full bg-[#DC4C46] text-white text-[10.5px] tabular-nums font-bold flex items-center justify-center shadow-sm">
                        {unreadCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => ctx.setDark(!ctx.dark)}
                    aria-label="تبديل الوضع فاتح/داكن"
                    className="w-[42px] h-[42px] rounded-[13px] bg-[var(--card)] border border-[var(--bd)]/75 shadow-[var(--shadow-sm)] inline-flex items-center justify-center text-[var(--tx)] active:border-[var(--pri)] cursor-pointer transition-all"
                  >
                    {ctx.dark ? <Sun className="w-[18px] h-[18px] text-[var(--gold)]" /> : <Moon className="w-[18px] h-[18px]" strokeWidth={1.9} />}
                  </button>
                </div>
              </div>
            ) : (
              <div className="min-h-[44px] flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  aria-label="القائمة والحساب والإعدادات"
                  className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-2xl text-[var(--tx)] active:bg-[var(--surface-2)] cursor-pointer transition-colors"
                >
                  <Menu className="w-[21px] h-[21px]" />
                </button>

                <button
                  type="button"
                  onClick={() => setProfileOpen(true)}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-2 text-[15px] font-semibold text-[var(--tx)] cursor-pointer"
                >
                  <span>أورفكس</span>
                  <span className="opacity-35 font-normal">|</span>
                  <span className="tracking-wide font-bold">ORVEX</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    ctx.go('ORV-007');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  aria-label="الرئيسية"
                  className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-2xl text-[var(--tx)] active:bg-[var(--surface-2)] cursor-pointer transition-colors"
                >
                  <Home className="w-[21px] h-[21px]" strokeWidth={1.8} />
                </button>
              </div>
            )}
          </header>
        )}

          <main
            className={`relative z-10 flex-1 w-full min-w-0 ${
              isFullscreenSales ? 'px-0 pt-0 pb-0' : 'px-4 pt-1 pb-[calc(112px+env(safe-area-inset-bottom))]'
            }`}
          >
            {ctx.screen === 'ORV-007' && (
              <div className="flex items-start justify-between gap-3 pt-1 pb-4 no-print">
                <button
                  type="button"
                  onClick={() => setProfileOpen(true)}
                  className="inline-flex flex-col items-start min-w-0 text-start cursor-pointer"
                >
                  <div className="inline-flex items-center gap-2.5 min-w-0">
                    <OrvexLogo size={46} variant="plain" logoDataUrl={ctx.settings.logoDataUrl} />
                    <div className="min-w-0 flex flex-col items-center">
                      <span className="font-extrabold text-[18px] text-[var(--tx)] tracking-tight leading-none">
                        ORVEX
                      </span>
                      <span className="font-bold text-[15px] text-[var(--tx)] leading-[1.2] mt-0.5">
                        أورفكس
                      </span>
                    </div>
                  </div>
                  <div className="text-[12px] font-medium text-[var(--mu)] truncate max-w-[205px] leading-[1.4] mt-1">
                    {ctx.settings.name || 'شريكك الذكي لإدارة أعمالك'}
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setSearchOpen(true)}
                    aria-label="بحث"
                    className="w-[42px] h-[42px] rounded-[13px] bg-[var(--card)] border border-[var(--bd)]/75 shadow-[var(--shadow-sm)] inline-flex items-center justify-center text-[var(--tx)] active:border-[var(--pri)] active:scale-95 cursor-pointer transition-all"
                  >
                    <Search className="w-[18px] h-[18px]" strokeWidth={1.9} />
                  </button>

                  <button
                    type="button"
                    onClick={() => setNotifOpen(true)}
                    aria-label="تنبيهات"
                    className="relative w-[42px] h-[42px] rounded-[13px] bg-[var(--card)] border border-[var(--bd)]/75 shadow-[var(--shadow-sm)] inline-flex items-center justify-center text-[var(--tx)] active:border-[var(--pri)] active:scale-95 cursor-pointer transition-all"
                  >
                    <Bell className="w-[18px] h-[18px]" strokeWidth={1.9} />
                    {unreadCount > 0 && (
                      <span className="absolute -top-1.5 -left-1.5 min-w-[19px] h-[19px] px-1 rounded-full bg-[#DC4C46] text-white text-[10.5px] tabular-nums font-bold flex items-center justify-center shadow-sm">
                        {unreadCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => ctx.setDark(!ctx.dark)}
                    aria-label="تبديل الوضع فاتح/داكن"
                    className="w-[42px] h-[42px] rounded-[13px] bg-[var(--card)] border border-[var(--bd)]/75 shadow-[var(--shadow-sm)] inline-flex items-center justify-center text-[var(--tx)] active:border-[var(--pri)] active:scale-95 cursor-pointer transition-all"
                  >
                    {ctx.dark ? <Sun className="w-[18px] h-[18px] text-[var(--gold)]" /> : <Moon className="w-[18px] h-[18px]" strokeWidth={1.9} />}
                  </button>
                </div>
              </div>
            )}
            {children}
          </main>
      </div>

      {/* 5-Item Mobile Bottom Navigation with Raised Center + FAB */}
      {!isFullscreenSales && (
        <nav
        aria-label="التنقل السفلي"
        className="fixed bottom-0 inset-x-0 z-40 max-w-[460px] mx-auto bg-[var(--card)] rounded-t-[24px] border-t border-x border-[var(--bd)]/65 shadow-[var(--shadow-sheet)] flex items-end justify-around px-2.5 pt-2 pb-[max(0.55rem,env(safe-area-inset-bottom))] no-print"
      >
        {/* 1. Home */}
        <button
          type="button"
          onClick={() => ctx.go(navSlots.slot1.code)}
          className={`relative min-h-[48px] min-w-[58px] flex flex-col items-center justify-center gap-0.5 text-[11.5px] cursor-pointer transition-colors ${
            activeModule.id === navSlots.slot1.modId ? 'text-[var(--pri)] font-bold' : 'text-[var(--mu)] font-medium'
          }`}
        >
          <span
            className={`inline-flex items-center justify-center rounded-xl px-2.5 py-1 transition-colors ${
              activeModule.id === navSlots.slot1.modId ? 'bg-[var(--primary-soft)]' : ''
            }`}
          >
            <navSlots.slot1.icon className="w-[20px] h-[20px]" strokeWidth={activeModule.id === navSlots.slot1.modId ? 2.1 : 1.75} />
          </span>
          <span>{navSlots.slot1.label}</span>
        </button>

        {/* 2. Sales / Primary Ops */}
        <button
          type="button"
          onClick={() => ctx.go(navSlots.slot2.code)}
          className={`relative min-h-[48px] min-w-[58px] flex flex-col items-center justify-center gap-0.5 text-[11.5px] cursor-pointer transition-colors ${
            activeModule.id === navSlots.slot2.modId ? 'text-[var(--pri)] font-bold' : 'text-[var(--mu)] font-medium'
          }`}
        >
          <span
            className={`inline-flex items-center justify-center rounded-xl px-2.5 py-1 transition-colors ${
              activeModule.id === navSlots.slot2.modId ? 'bg-[var(--primary-soft)]' : ''
            }`}
          >
            <navSlots.slot2.icon className="w-[20px] h-[20px]" strokeWidth={activeModule.id === navSlots.slot2.modId ? 2.1 : 1.75} />
          </span>
          <span>{navSlots.slot2.label}</span>
        </button>

        {/* 3. Raised Center Prominent + FAB (New Invoice / Quick Action) */}
        <button
          type="button"
          data-testid="quick-add-fab"
          aria-label={ctx.can('ORV-013', 'add') ? 'فاتورة جديدة' : 'إضافة سريعة'}
          onClick={handleCenterFab}
          className="orvex-nav-fab w-[62px] h-[62px] min-h-[62px] min-w-[62px] inline-flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
        >
          <Plus className="w-7 h-7" strokeWidth={2.3} />
        </button>

        {/* 4. Inventory / Custody / Accounting */}
        <button
          type="button"
          onClick={() => ctx.go(navSlots.slot4.code)}
          className={`relative min-h-[48px] min-w-[58px] flex flex-col items-center justify-center gap-0.5 text-[11.5px] cursor-pointer transition-colors ${
            activeModule.id === navSlots.slot4.modId && (ctx.user.roleKey !== 'platform' || ctx.screen === navSlots.slot4.code)
              ? 'text-[var(--pri)] font-bold'
              : 'text-[var(--mu)] font-medium'
          }`}
        >
          <span
            className={`inline-flex items-center justify-center rounded-xl px-2.5 py-1 transition-colors ${
              activeModule.id === navSlots.slot4.modId && (ctx.user.roleKey !== 'platform' || ctx.screen === navSlots.slot4.code)
                ? 'bg-[var(--primary-soft)]'
                : ''
            }`}
          >
            <navSlots.slot4.icon
              className="w-[20px] h-[20px]"
              strokeWidth={activeModule.id === navSlots.slot4.modId && (ctx.user.roleKey !== 'platform' || ctx.screen === navSlots.slot4.code) ? 2.1 : 1.75}
            />
          </span>
          <span>{navSlots.slot4.label}</span>
        </button>

        {/* 5. Sections Grid (Daily Operational Modules Only) */}
        <button
          type="button"
          onClick={() => setSectionsOpen(true)}
          aria-label="الأقسام التشغيلية اليومية"
          className={`relative min-h-[48px] min-w-[58px] flex flex-col items-center justify-center gap-0.5 text-[11.5px] cursor-pointer transition-colors ${
            sectionsOpen ? 'text-[var(--pri)] font-bold' : 'text-[var(--mu)] font-medium active:text-[var(--pri)]'
          }`}
        >
          <span className={`inline-flex items-center justify-center rounded-xl px-2.5 py-1 transition-colors ${sectionsOpen ? 'bg-[var(--primary-soft)]' : ''}`}>
            <LayoutGrid className="w-[20px] h-[20px]" strokeWidth={sectionsOpen ? 2.1 : 1.75} />
          </span>
          <span>{ctx.lang === 'ar' ? 'المزيد' : 'More'}</span>
        </button>
      </nav>
      )}

      {/* Daily Operational Sections Grid Sheet */}
      <BottomSheet
        open={sectionsOpen}
        title={ctx.lang === 'ar' ? 'الأقسام' : 'Sections'}
        subtitle={ctx.lang === 'ar' ? 'العمليات اليومية مرتبة حسب سير العمل' : 'Daily operations'}
        onClose={() => setSectionsOpen(false)}
      >
        <div className="space-y-4">
          {operationalSections.map(({ sec, modules }) => (
            <div key={sec.id} className="space-y-2">
              <div className="text-[11.5px] font-bold text-[var(--mu)] px-0.5">
                {ctx.lang === 'ar' ? sec.labelAr : sec.labelEn}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {modules.map(({ mod, modScreens }) => {
                  const Icon = mod.icon;
                  const targetCode = modScreens.some((s) => s.code === mod.defaultScreen)
                    ? mod.defaultScreen
                    : modScreens[0].code;
                  const isActive = activeModule.id === mod.id;
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      data-section-tile={mod.id}
                      onClick={() => {
                        ctx.go(targetCode);
                        setSectionsOpen(false);
                      }}
                      className={`p-3 rounded-[var(--r-control)] border text-start flex flex-col gap-2 cursor-pointer transition-all active:scale-[0.98] ${
                        isActive
                          ? 'bg-[var(--primary-soft)] border-[var(--pri)]/45'
                          : 'bg-[var(--surface-2)] border-[var(--bd)] active:border-[var(--pri)]'
                      }`}
                    >
                      <span
                        className={`w-10 h-10 rounded-[12px] inline-flex items-center justify-center shrink-0 ${
                          isActive ? 'orvex-pri-grad' : 'bg-[var(--card)] border border-[var(--bd)] text-[var(--pri)]'
                        }`}
                      >
                        <Icon className="w-[19px] h-[19px]" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13px] font-bold text-[var(--tx)] leading-snug">
                          {ctx.lang === 'ar' ? mod.nameAr : mod.nameEn}
                        </div>
                        <div className="text-[10.5px] text-[var(--mu)] leading-snug line-clamp-2 mt-0.5">
                          {ctx.lang === 'ar' ? mod.shortDescAr : mod.shortDescEn}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </BottomSheet>

      <QuickAddSheet ctx={ctx} open={quickAddOpen} onClose={() => setQuickAddOpen(false)} />

      <GlobalSearchSheet ctx={ctx} open={searchOpen} onClose={() => setSearchOpen(false)} />

      {/* Account & Quick Role Switcher Sheet */}
      <BottomSheet
        open={profileOpen}
        title={ctx.user.name}
        subtitle={`${ctx.user.roleName} · ${ctx.settings.name}`}
        onClose={() => setProfileOpen(false)}
        footer={
          <button
            type="button"
            onClick={() => {
              setProfileOpen(false);
              ctx.logout();
            }}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-[var(--r-control)] bg-[var(--error-solid)] active:bg-[var(--error-hover)] text-[var(--on-error)] px-4 py-2.5 text-sm font-bold cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>تسجيل الخروج</span>
          </button>
        }
      >
        <div className="space-y-3">
          <div className="text-xs text-[var(--mu)] leading-relaxed">
            مسجل الدخول بصلاحية: <strong className="text-[var(--tx)]">{ctx.user.roleKey === 'owner' ? 'مالك المنشأة' : ctx.user.roleName}</strong>.
            <br />
            جميع الإعدادات والمظهر واللغة وإدارة العمال موجودة في القائمة الجانبية.
          </div>
        </div>
      </BottomSheet>

      {/* Notifications Sheet */}
      <BottomSheet
        open={notifOpen}
        title="التنبيهات الحديثة"
        onClose={() => setNotifOpen(false)}
        footer={
          <div className="w-full flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setNotifOpen(false);
                ctx.go('ORV-010');
              }}
              className={btnSecondary}
            >
              فتح مركز الإشعارات
            </button>
            <button
              type="button"
              onClick={async () => {
                await ctx.runSync();
                setNotifOpen(false);
              }}
              className={btnSecondary}
            >
              <CheckCheck className="w-4 h-4 text-[var(--pri)]" />
              <span>تحديث</span>
            </button>
          </div>
        }
      >
        <div className="space-y-2">
          {(ctx.ops?.notifications || []).slice(0, 12).map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                setNotifOpen(false);
                ctx.go(n.screen || 'ORV-010');
              }}
              className="w-full text-start p-3 rounded-[var(--r-control)] border border-[var(--bd)] bg-[var(--surface-2)] active:border-[var(--pri)] cursor-pointer transition-colors"
            >
              <div className="text-sm font-bold text-[var(--tx)] leading-snug">
                {formatNotificationText(n.text)}
              </div>
              <div dir="ltr" className="text-[11px] text-[var(--mu)] tabular-nums mt-1 text-end">
                {formatDateAr(n.at, ctx.lang, true)}
              </div>
            </button>
          ))}
          {(ctx.ops?.notifications || []).length === 0 && (
            <EmptyState bare text="لا توجد إشعارات جديدة." />
          )}
        </div>
      </BottomSheet>
    </div>
  );
}
