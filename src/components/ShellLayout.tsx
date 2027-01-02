import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  BarChart2,
  Bell,
  BookOpen,
  Boxes,
  Briefcase,
  Building2,
  Calendar,
  CheckCheck,
  ChevronDown,
  ClipboardCheck,
  CreditCard,
  Database,
  Download,
  FileBarChart2,
  FilePlus2,
  FileSearch,
  FileText,
  HelpCircle,
  Home,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Palette,
  Percent,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  ServerCog,
  Settings,
  Share2,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Sun,
  Target,
  TrendingUp,
  Truck,
  UserCog,
  Users,
  Wallet,
  Warehouse,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { AppCtx } from '../lib/appTypes';
import { getCustomersHubConfig } from '../lib/customersHub';
import { getCustodyHubConfig } from '../lib/custodyHub';
import { getEmployeesHubConfig } from '../lib/employeesHub';
import { getInventoryHubConfig } from '../lib/inventoryHub';
import { formatDateAr, formatNotificationText } from '../lib/i18n';
import {
  canOpenScreen,
  getModuleForScreen,
  getScreenDisplayName,
  useOrvexNav,
} from '../lib/navContext';
import { usePWAInstall } from '../lib/pwa';
import { useViewport } from '../lib/useViewport';
import { SCREENS } from '../shared/catalog';
import { GlobalSearchSheet } from './GlobalSearchSheet';
import { QuickAddSheet } from './QuickAddFab';
import { SmartAssistantSheet } from './SmartAssistantSheet';
import { BottomSheet, EmptyState, OrvexLogo, btnSecondary } from './UiPrimitives';

export function ShellLayout({
  ctx,
  children,
}: {
  ctx: AppCtx;
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>('sec-main');
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const pwa = usePWAInstall();

  useEffect(() => {
    const onScroll = () => setHeaderScrolled(window.scrollY > 10);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const currentScreenMeta = useMemo(() => SCREENS.find((s) => s.code === ctx.screen), [ctx.screen]);
  const activeModule = useMemo(() => getModuleForScreen(ctx.screen), [ctx.screen]);

  useEffect(() => {
    const openMenu = () => setSidebarOpen(true);
    window.addEventListener('orvex:open-menu', openMenu);
    return () => window.removeEventListener('orvex:open-menu', openMenu);
  }, []);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen]);

  const navCtx = useOrvexNav();
  const { keyboardOpen } = useViewport();
  const isFullscreenSales = ['ORV-013', 'ORV-014', 'ORV-015', 'ORV-037', 'ORV-089'].includes(ctx.screen);
  const hasBothReturnTypes = canOpenScreen('ORV-021', ctx.can) && canOpenScreen('ORV-039', ctx.can);
  const isReturnsHubScreen = ctx.screen === 'ORV-021' && ctx.screenParam?.returnsHub === '1' && hasBothReturnTypes;
  const isReturnsTypeScreen = (ctx.screen === 'ORV-021' && !isReturnsHubScreen) || ctx.screen === 'ORV-039';

  const customersCfg = getCustomersHubConfig(ctx.can);
  const isCustomersHubScreen =
    ctx.screen === customersCfg.hubEntryScreen && ctx.screenParam?.customersHub === '1' && customersCfg.hasHub;
  const isCustomersTypeScreen = (ctx.screen === 'ORV-022' && !isCustomersHubScreen) || ctx.screen === 'ORV-027';

  const hasBothSupplierTypes = canOpenScreen('ORV-030', ctx.can) && canOpenScreen('ORV-035', ctx.can);
  const isSuppliersHubScreen = ctx.screen === 'ORV-030' && ctx.screenParam?.suppliersHub === '1' && hasBothSupplierTypes;
  const isSuppliersTypeScreen = (ctx.screen === 'ORV-030' && !isSuppliersHubScreen) || ctx.screen === 'ORV-035';

  const custodyCfg = getCustodyHubConfig(ctx.can, ctx.settings, ctx.custodyList, ctx.user.repId);
  const isCustodyHubScreen =
    ctx.screen === custodyCfg.hubEntryScreen && ctx.screenParam?.custodyHub === '1' && custodyCfg.hasHub;
  const isCustodyTypeScreen =
    ['ORV-058', 'ORV-067', 'ORV-071'].includes(ctx.screen) && !isCustodyHubScreen;

  const inventoryCfg = getInventoryHubConfig(ctx.can, ctx.settings, ctx.warehouses.length);
  const isInventoryHubScreen =
    ctx.screen === inventoryCfg.hubEntryScreen && ctx.screenParam?.inventoryHub === '1' && inventoryCfg.hasHub;
  const isInventoryTypeScreen =
    ['ORV-042', 'ORV-049', 'ORV-050', 'ORV-051', 'ORV-052', 'ORV-053', 'ORV-054', 'ORV-055', 'ORV-056', 'ORV-057'].includes(ctx.screen) &&
    !isInventoryHubScreen;

  const employeesCfg = getEmployeesHubConfig(ctx.can);
  const isEmployeesHubScreen =
    ctx.screen === employeesCfg.hubEntryScreen && ctx.screenParam?.employeesHub === '1' && employeesCfg.hasHub;
  const isEmployeesTypeScreen =
    ['ORV-079', 'ORV-080'].includes(ctx.screen) && !isEmployeesHubScreen;

  const isFixedListViewport =
    isReturnsTypeScreen ||
    isCustomersTypeScreen ||
    isSuppliersTypeScreen ||
    isCustodyTypeScreen ||
    isInventoryTypeScreen ||
    isEmployeesTypeScreen;

  type SidebarItemDef = {
    id: string;
    code: string;
    label: string;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    badgeType?: 'notif' | 'sync';
  };

  type SidebarSectionDef = {
    id: string;
    title: string;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    items: SidebarItemDef[];
  };

  const sidebarSections = useMemo<SidebarSectionDef[]>(() => {
    const ar = ctx.lang === 'ar';

    const sections: SidebarSectionDef[] = [
      {
        id: 'sec-main',
        title: ar ? 'الرئيسية' : 'Main',
        icon: LayoutDashboard,
        items: [
          { id: 'main-dash', code: 'ORV-007', label: ar ? 'لوحة التحكم' : 'Dashboard', icon: Home },
          { id: 'main-inq', code: 'ORV-148', label: ar ? 'قسم الاستعلامات' : 'Inquiries', icon: FileSearch },
          { id: 'main-notif', code: 'ORV-010', label: ar ? 'الإشعارات والتنبيهات' : 'Notifications', icon: Bell, badgeType: 'notif' },
          { id: 'main-cal', code: 'ORV-011', label: ar ? 'التقويم والمهام' : 'Calendar & Tasks', icon: Calendar },
        ],
      },
      {
        id: 'sec-sales',
        title: ar ? 'المبيعات' : 'Sales',
        icon: ShoppingCart,
        items: [
          { id: 'sales-new', code: 'ORV-013', label: ar ? 'فاتورة بيع جديدة' : 'New Sale Invoice', icon: FilePlus2 },
          { id: 'sales-qte', code: 'ORV-019', label: ar ? 'عروض الأسعار' : 'Quotations', icon: FileText },
          { id: 'sales-prc', code: 'ORV-142', label: ar ? 'فحص السعر' : 'Price Check', icon: FileSearch },
        ],
      },
      {
        id: 'sec-customers',
        title: ar ? 'العملاء' : 'Customers',
        icon: Users,
        items: [
          { id: 'cust-list', code: 'ORV-022', label: ar ? 'العملاء' : 'Customers', icon: Users },
          { id: 'cust-inv', code: 'ORV-012', label: ar ? 'فواتير البيع' : 'Sales Invoices', icon: ShoppingCart },
          { id: 'cust-col', code: 'ORV-026', label: ar ? 'سند قبض' : 'Receipt Voucher', icon: CreditCard },
          { id: 'cust-stmt', code: 'ORV-025', label: ar ? 'كشف حساب عميل' : 'Customer Statement', icon: FileText },
          { id: 'cust-debt', code: 'ORV-027', label: ar ? 'ديون العملاء' : 'Customer Debts', icon: TrendingUp },
        ],
      },
      {
        id: 'sec-purchases',
        title: ar ? 'المشتريات' : 'Purchases',
        icon: ShoppingBag,
        items: [
          { id: 'pur-new', code: 'ORV-037', label: ar ? 'فاتورة شراء جديدة' : 'New Purchase Bill', icon: ShoppingBag },
          { id: 'pur-inv', code: 'ORV-036', label: ar ? 'فواتير الشراء' : 'Purchase Bills', icon: FileText },
        ],
      },
      {
        id: 'sec-suppliers',
        title: ar ? 'الموردون' : 'Suppliers',
        icon: Truck,
        items: [
          { id: 'sup-list', code: 'ORV-030', label: ar ? 'الموردون' : 'Suppliers', icon: Truck },
          { id: 'sup-pay', code: 'ORV-034', label: ar ? 'سند دفع' : 'Supplier Payment', icon: CreditCard },
          { id: 'sup-stmt', code: 'ORV-033', label: ar ? 'كشف حساب مورد' : 'Supplier Statement', icon: FileText },
          { id: 'sup-debt', code: 'ORV-035', label: ar ? 'ديون الموردين' : 'Supplier Debts', icon: TrendingUp },
        ],
      },
      {
        id: 'sec-returns',
        title: ar ? 'المرتجعات' : 'Returns',
        icon: RotateCcw,
        items: [
          { id: 'ret-sale', code: 'ORV-021', label: ar ? 'مرتجع المبيعات' : 'Sales Returns', icon: RotateCcw },
          { id: 'ret-pur', code: 'ORV-039', label: ar ? 'مرتجع المشتريات' : 'Purchase Returns', icon: RotateCcw },
        ],
      },
      {
        id: 'sec-inventory',
        title: ar ? 'المخزون' : 'Inventory',
        icon: Boxes,
        items: [
          { id: 'inv-prod', code: 'ORV-042', label: ar ? 'المنتجات' : 'Products', icon: Boxes },
          { id: 'inv-move', code: 'ORV-044', label: ar ? 'حركة المنتج' : 'Product Movement', icon: ArrowLeftRight },
          ...(ctx.settings.operationMode === 'solo' && ctx.warehouses.length <= 1
            ? []
            : [
                { id: 'inv-wh', code: 'ORV-046', label: ar ? 'المخازن والمستودعات' : 'Warehouses', icon: Warehouse },
                { id: 'inv-tr', code: 'ORV-048', label: ar ? 'التحويل وصرف المخزون' : 'Inventory Transfers', icon: ArrowLeftRight },
              ]),
          { id: 'inv-stk', code: 'ORV-052', label: ar ? 'الجرد' : 'Stocktake', icon: ClipboardCheck },
          { id: 'inv-low', code: 'ORV-049', label: ar ? 'نواقص المخزون' : 'Low Stock', icon: AlertTriangle },
          { id: 'inv-cat', code: 'ORV-045', label: ar ? 'التصنيفات والوحدات' : 'Categories & Units', icon: Boxes },
        ],
      },
      {
        id: 'sec-finance',
        title: ar ? 'الإدارة المالية' : 'Financial Management',
        icon: Wallet,
        items: [
          { id: 'fin-acc', code: 'ORV-087', label: ar ? 'المحاسبة' : 'Accounting', icon: BookOpen },
          { id: 'fin-jrn', code: 'ORV-090', label: ar ? 'دفتر اليومية' : 'Journal Ledger', icon: FileText },
          { id: 'fin-man', code: 'ORV-089', label: ar ? 'قيد يدوي' : 'Manual Entry', icon: FilePlus2 },
          { id: 'fin-cash', code: 'ORV-071', label: ar ? 'الصناديق والبنوك' : 'Cashboxes & Banks', icon: Landmark },
          { id: 'fin-close', code: 'ORV-066', label: ar ? 'الإغلاق اليومي' : 'Daily Close', icon: Shield },
          { id: 'fin-exp', code: 'ORV-067', label: ar ? 'المصروفات' : 'Expenses', icon: Receipt },
          { id: 'fin-cust', code: 'ORV-058', label: ar ? 'إدارة العهد' : 'Custody Management', icon: Briefcase },
          { id: 'fin-app', code: 'ORV-063', label: ar ? 'اعتمادات العهدة' : 'Custody Approvals', icon: CheckCheck },
          { id: 'fin-act', code: 'ORV-077', label: ar ? 'سجل حركة الشركة' : 'Company Activity', icon: Activity },
          { id: 'fin-aud', code: 'ORV-078', label: ar ? 'سجل التدقيق' : 'Audit Trail', icon: Shield },
        ],
      },
      {
        id: 'sec-hr',
        title: ar ? 'الموظفون' : 'Employees',
        icon: Users,
        items: [
          { id: 'hr-emp', code: 'ORV-079', label: ar ? 'قائمة الموظفين' : 'Employees List', icon: Users },
          { id: 'hr-wrk', code: 'ORV-080', label: ar ? 'المستخدمون والصلاحيات' : 'Users & Permissions', icon: UserCog },
          { id: 'hr-rol', code: 'ORV-081', label: ar ? 'الأدوار القياسية' : 'Core Roles', icon: Shield },
          { id: 'hr-rep', code: 'ORV-109', label: ar ? 'الأهداف' : 'Targets', icon: Target },
        ],
      },
      {
        id: 'sec-reports',
        title: ar ? 'التقارير' : 'Reports',
        icon: BarChart2,
        items: [
          { id: 'rep-hub', code: 'ORV-098', label: ar ? 'مركز التقارير' : 'Reports Center', icon: BarChart2 },
          { id: 'rep-sp', code: 'ORV-099', label: ar ? 'تقارير المبيعات والمشتريات' : 'Sales & Purchase Reports', icon: FileBarChart2 },
          { id: 'rep-age', code: 'ORV-100', label: ar ? 'تقرير أعمار الديون' : 'Debt Aging Report', icon: TrendingUp },
          { id: 'rep-inv', code: 'ORV-102', label: ar ? 'تقارير المخزون والجرد' : 'Inventory Reports', icon: Boxes },
          { id: 'rep-exp', code: 'ORV-101', label: ar ? 'تقارير العهد والمصروفات' : 'Custody & Expense Reports', icon: Receipt },
        ],
      },
      {
        id: 'sec-settings',
        title: ar ? 'الإعدادات' : 'Settings',
        icon: Settings,
        items: [
          { id: 'set-gen', code: 'ORV-110', label: ar ? 'الإعدادات' : 'Settings', icon: Settings },
          { id: 'set-tax', code: 'ORV-112', label: ar ? 'الضرائب' : 'Taxes', icon: Percent },
          { id: 'set-cur', code: 'ORV-113', label: ar ? 'العملات' : 'Currencies', icon: CreditCard },
          { id: 'set-num', code: 'ORV-114', label: ar ? 'ترقيم المستندات' : 'Document Numbering', icon: FileText },
          { id: 'set-br', code: 'ORV-111', label: ar ? 'الفروع' : 'Branches', icon: Building2 },
          { id: 'set-prt', code: 'ORV-144', label: ar ? 'الطباعة' : 'Printing', icon: Printer },
          { id: 'set-app', code: 'ORV-120', label: ar ? 'المظهر واللغة' : 'Theme & Language', icon: Palette },
          { id: 'set-sub', code: 'ORV-116', label: ar ? 'الاشتراك' : 'Subscription', icon: Shield },
          ...(ctx.user.roleKey === 'platform'
            ? [
                { id: 'set-and', code: 'ORV-138', label: ar ? 'النشر وAndroid / AAB' : 'Deploy & Android / AAB', icon: Smartphone },
                { id: 'set-qa', code: 'ORV-139', label: ar ? 'مختبر الاختبارات' : 'QA Test Lab', icon: ServerCog },
              ]
            : []),
        ],
      },
      {
        id: 'sec-backup-sync',
        title: ar ? 'النسخ والبيانات' : 'Backup & Data',
        icon: Database,
        items: [
          { id: 'set-bkp', code: 'ORV-117', label: ar ? 'النسخ الاحتياطي' : 'Backup', icon: Database },
          { id: 'set-syn', code: 'ORV-119', label: ar ? 'المزامنة والعمل بدون إنترنت' : 'Sync & Offline Mode', icon: RefreshCw, badgeType: 'sync' },
        ],
      },
      {
        id: 'sec-help',
        title: ar ? 'المساعدة' : 'Help',
        icon: HelpCircle,
        items: [
          { id: 'set-hlp', code: 'ORV-146', label: ar ? 'المساعدة' : 'Help', icon: HelpCircle },
          { id: 'set-upd', code: 'ORV-146', label: ar ? 'تحديث التطبيق' : 'App Update', icon: RefreshCw },
          { id: 'set-priv', code: 'ORV-146', label: ar ? 'سياسة الخصوصية' : 'Privacy Policy', icon: Shield },
          { id: 'set-share', code: 'ORV-146', label: ar ? 'مشاركة التطبيق' : 'Share App', icon: Share2 },
          { id: 'set-about', code: 'ORV-146', label: ar ? 'عن ORVEX' : 'About ORVEX', icon: HelpCircle },
        ],
      },
    ];

    return sections
      .map((sec) => ({
        ...sec,
        items: sec.items.filter((item) => canOpenScreen(item.code, ctx.can)),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [ctx]);

  // Automatically expand the category containing the currently active screen when opening the drawer
  useEffect(() => {
    if (!sidebarOpen) return;
    const match = sidebarSections.find((sec) => sec.items.some((item) => item.code === ctx.screen));
    if (match) setExpandedSectionId(match.id);
  }, [sidebarOpen, ctx.screen, sidebarSections]);

  const hasInlineSearch = useMemo(
    () =>
      new Set([
        'ORV-012',
        'ORV-036',
        'ORV-022',
        'ORV-027',
        'ORV-030',
        'ORV-035',
        'ORV-042',
        'ORV-049',
        'ORV-050',
        'ORV-051',
        'ORV-052',
        'ORV-054',
        'ORV-058',
        'ORV-067',
        'ORV-071',
        'ORV-079',
        'ORV-080',
      ]).has(ctx.screen),
    [ctx.screen],
  );

  const unreadCount = ctx.dashboard?.unreadNotifs?.length || 0;
  const pendingCount = ctx.outbox.filter((o) => o.status === 'pending').length;
  const conflictCount = ctx.outbox.filter((o) => o.status === 'conflict').length;
  const pendingOutbox = pendingCount + conflictCount;

  // Resolve outer slots for the bottom bar strictly from permitted screens
  const navSlots = useMemo(() => {
    if (ctx.user.roleKey === 'platform') {
      return {
        slot1: { code: 'ORV-007', label: ctx.lang === 'ar' ? 'الرئيسية' : 'Home', icon: Home, modId: 'dashboard' },
        slot2: { code: 'ORV-139', label: ctx.lang === 'ar' ? 'الاختبارات' : 'QA', icon: ServerCog, modId: 'settings' },
        slot4: { code: 'ORV-110', label: ctx.lang === 'ar' ? 'الإعدادات' : 'Settings', icon: Settings, modId: 'settings' },
      };
    }

    const slot1 = canOpenScreen('ORV-007', ctx.can)
      ? { code: 'ORV-007', label: ctx.lang === 'ar' ? 'الرئيسية' : 'Home', icon: Home, modId: 'dashboard' }
      : null;

    const salesCandidates = [
      { code: 'ORV-013', label: ctx.lang === 'ar' ? 'المبيعات' : 'Sales', icon: ShoppingCart, modId: 'sales' },
      { code: 'ORV-012', label: ctx.lang === 'ar' ? 'المبيعات' : 'Sales', icon: ShoppingCart, modId: 'sales' },
      { code: 'ORV-037', label: ctx.lang === 'ar' ? 'المشتريات' : 'Purchases', icon: ShoppingBag, modId: 'purchases' },
      { code: 'ORV-036', label: ctx.lang === 'ar' ? 'المشتريات' : 'Purchases', icon: ShoppingBag, modId: 'purchases' },
      { code: 'ORV-087', label: ctx.lang === 'ar' ? 'المحاسبة' : 'Accounting', icon: BookOpen, modId: 'accounting' },
      { code: 'ORV-042', label: ctx.lang === 'ar' ? 'المخزون' : 'Inventory', icon: Boxes, modId: 'inventory' },
      { code: 'ORV-067', label: ctx.lang === 'ar' ? 'المصروفات' : 'Expenses', icon: Receipt, modId: 'custody' },
      { code: 'ORV-063', label: ctx.lang === 'ar' ? 'الاعتمادات' : 'Approvals', icon: CheckCheck, modId: 'custody' },
    ];
    const slot2 = salesCandidates.find((c) => canOpenScreen(c.code, ctx.can)) || null;

    const isFieldRep = Boolean(ctx.user.repId) && !ctx.user.isIndependent;
    const rightCandidates = [
      ...(isFieldRep
        ? [{ code: 'ORV-058', label: ctx.lang === 'ar' ? 'العهدة' : 'Custody', icon: Briefcase, modId: 'custody' }]
        : []),
      { code: 'ORV-042', label: ctx.lang === 'ar' ? 'المخزون' : 'Inventory', icon: Boxes, modId: 'inventory' },
      { code: 'ORV-087', label: ctx.lang === 'ar' ? 'المحاسبة' : 'Accounting', icon: BookOpen, modId: 'accounting' },
      { code: 'ORV-022', label: ctx.lang === 'ar' ? 'العملاء' : 'Clients', icon: Users, modId: 'customers' },
      { code: 'ORV-098', label: ctx.lang === 'ar' ? 'التقارير' : 'Reports', icon: BarChart2, modId: 'reports' },
      { code: 'ORV-058', label: ctx.lang === 'ar' ? 'العهدة' : 'Custody', icon: Briefcase, modId: 'custody' },
    ];
    const slot4 = rightCandidates.find((c) => c.code !== slot2?.code && canOpenScreen(c.code, ctx.can)) || null;

    return { slot1, slot2, slot4 };
  }, [ctx]);

  const handleCenterFab = () => {
    if (ctx.user.roleKey === 'platform') {
      ctx.go('ORV-139');
      return;
    }
    setQuickAddOpen(true);
  };

  const BackIcon = ctx.lang === 'ar' ? ArrowRight : ArrowLeft;
  const subScreenLabel = isReturnsHubScreen
    ? ctx.lang === 'ar'
      ? 'المرتجعات'
      : 'Returns'
    : isCustomersHubScreen
        ? ctx.lang === 'ar'
          ? 'العملاء'
          : 'Customers'
        : isSuppliersHubScreen
          ? ctx.lang === 'ar'
            ? 'الموردون'
            : 'Suppliers'
          : isCustodyHubScreen
            ? ctx.lang === 'ar'
              ? 'العهد والمصروفات'
              : 'Custody & Expenses'
            : isInventoryHubScreen
              ? ctx.lang === 'ar'
                ? 'المخزون'
                : 'Inventory'
              : isEmployeesHubScreen
                ? ctx.lang === 'ar'
                  ? 'الموظفون'
                  : 'Employees'
                : getScreenDisplayName(ctx.screen, ctx.lang) || currentScreenMeta?.nameAr || ctx.screen;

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
          <OrvexLogo size={36} variant="plain" />
          <div className="min-w-0">
            <div className="font-bold text-[15.5px] text-[#1F1F1F] dark:text-[#E8EAED] leading-[1.35]">
              أورفكس <span className="opacity-40 font-medium">|</span>{' '}
              <span dir="ltr"><span className="text-[#00A88F]">O</span>RVE<span className="text-[#00A88F]">X</span></span>
            </div>
            <div className="text-[12.5px] font-medium text-[var(--mu)] leading-[1.4] truncate">{ctx.settings.name}</div>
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

      {/* Compact Sync Strip */}
      <div className="px-3.5 py-2.5 border-b border-[var(--bd)] flex items-center justify-between gap-2 shrink-0 bg-[var(--surface-2)]/50">
        <button
          type="button"
          onClick={async () => {
            try {
              await ctx.runSync();
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر المزامنة', 'err');
            }
          }}
          className={`flex-1 min-h-[44px] px-3 rounded-[12px] border text-[12px] font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-sm ${
            !ctx.online || conflictCount > 0
              ? 'border-[var(--error-bd)] bg-[var(--error-soft)] text-[var(--expense)]'
              : pendingCount > 0
                ? 'border-[var(--warning-bd)] bg-[var(--warning-soft)] text-[var(--wa)]'
                : 'border-[var(--bd)] bg-[var(--card)] text-[var(--ok)] active:border-[var(--ok)]'
          }`}
        >
          {ctx.online ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
          <span>
            {ctx.online
              ? conflictCount > 0
                ? `تعارض (${conflictCount}) · معلقة (${pendingCount})`
                : pendingCount > 0
                  ? `بانتظار المزامنة (${pendingCount})`
                  : 'متصل • مزامنة فورية'
              : 'دون اتصال'}
          </span>
        </button>

        {pwa.canPromptInstall && (
          <button
            type="button"
            onClick={() => pwa.install()}
            className="min-h-[44px] px-3 rounded-[12px] orvex-pri-grad text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 shadow-sm"
          >
            <Download className="w-4 h-4" />
            <span>تثبيت</span>
          </button>
        )}
      </div>

      {/* Organized Mobile Sidebar (11 Clean Categories, Single-Open Accordion, Permission-Filtered) */}
      <nav aria-label="القائمة الجانبية المنظمة" className="flex-1 overflow-y-auto px-3 py-2.5 space-y-1.5">
        {sidebarSections.map((section) => {
          const SecIcon = section.icon;
          const isOpen = expandedSectionId === section.id;
          const hasActiveItem = section.items.some((item) => ctx.screen === item.code);

          return (
            <div
              key={section.id}
              data-testid={`sidebar-section-${section.id}`}
              className={`rounded-[13px] border overflow-hidden transition-colors ${
                isOpen || hasActiveItem
                  ? 'border-[var(--pri)]/35 bg-[var(--surface-2)]/45'
                  : 'border-[var(--bd)]/75 bg-[var(--card)]'
              }`}
            >
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setExpandedSectionId((prev) => (prev === section.id ? null : section.id))}
                className={`w-full min-h-[46px] px-3 py-2 flex items-center justify-between gap-2 text-start cursor-pointer transition-colors ${
                  hasActiveItem && !isOpen ? 'bg-[var(--primary-soft)]/55' : 'active:bg-[var(--surface-2)]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-8 h-8 rounded-[10px] inline-flex items-center justify-center shrink-0 transition-colors ${
                      isOpen || hasActiveItem
                        ? 'orvex-pri-grad text-[var(--onpri)]'
                        : 'bg-[var(--surface-2)] text-[var(--pri)] border border-[var(--bd)]/70'
                    }`}
                  >
                    <SecIcon className="w-[17px] h-[17px]" strokeWidth={2} />
                  </span>
                  <span className="text-[14px] font-extrabold text-[var(--tx)] truncate">
                    {section.title}
                  </span>
                </span>
                <span className="flex items-center gap-2 shrink-0">
                  <span className="text-[11.5px] font-bold text-[var(--mu)] tabular-nums">
                    {section.items.length}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-[var(--mu)] transition-transform duration-150 ${isOpen ? 'rotate-180 text-[var(--pri)]' : ''}`}
                  />
                </span>
              </button>

              {isOpen && (
                <div className="px-2 pb-2 pt-1 space-y-1 border-t border-[var(--bd)]/60 bg-[var(--card)]">
                  {section.items.map((item) => {
                    const isActive = ctx.screen === item.code;
                    const ItemIcon = item.icon;
                    const badgeVal =
                      item.badgeType === 'notif'
                        ? unreadCount
                        : item.badgeType === 'sync'
                          ? pendingOutbox
                          : 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-nav-item={item.id}
                        data-nav-code={item.code}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => {
                          ctx.go(item.code);
                          setSidebarOpen(false);
                        }}
                        className={`w-full min-h-[42px] px-2.5 py-1.5 rounded-[10px] flex items-center gap-2.5 text-start cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-[var(--primary-soft)] text-[var(--pri)] font-extrabold border border-[var(--pri)]/30'
                            : 'text-[var(--tx)] font-semibold hover:bg-[var(--surface-2)] active:bg-[var(--surface-2)] border border-transparent'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-[8px] inline-flex items-center justify-center shrink-0 ${
                            isActive
                              ? 'bg-[var(--pri)] text-[var(--onpri)]'
                              : 'bg-[var(--surface-2)] text-[var(--mu)]'
                          }`}
                        >
                          <ItemIcon className="w-[15px] h-[15px]" strokeWidth={2} />
                        </span>
                        <span className="text-[13.5px] leading-snug truncate min-w-0 flex-1">
                          {item.label}
                        </span>
                        {badgeVal > 0 && (
                          <span
                            className={`min-w-[20px] h-5 px-1.5 rounded-full text-[10.5px] font-bold tabular-nums inline-flex items-center justify-center shrink-0 ${
                              item.badgeType === 'notif'
                                ? 'bg-[#DC4C46] text-white'
                                : 'bg-[var(--warning-soft)] text-[var(--wa)] border border-[var(--warning-bd)]'
                            }`}
                          >
                            {badgeVal}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Account Footer */}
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
            <div className="text-[14px] font-bold text-[var(--tx)] leading-snug truncate">{ctx.user.name}</div>
            <div className="text-[12px] text-[var(--pri)] font-bold leading-snug truncate">
              {ctx.user.roleKey === 'owner' ? 'مالك المنشأة' : ctx.user.roleName}
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-[12px] font-bold text-[var(--mu)] shrink-0">
            <span>الحساب</span>
            <LogOut className="w-4 h-4" />
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <div
      className={`flex flex-col items-center bg-[var(--bg)] text-[var(--tx)] ${
        isFullscreenSales || isFixedListViewport
          ? 'h-[var(--app-vvh,100dvh)] max-h-[var(--app-vvh,100dvh)] overflow-hidden'
          : 'min-h-[var(--app-vvh,100dvh)]'
      }`}
    >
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
      <div
        className={`relative flex-1 w-full max-w-[460px] flex flex-col bg-[var(--bg)] border-x border-[var(--bd)]/70 min-w-0 overflow-x-clip ${
          isFullscreenSales || isFixedListViewport ? 'min-h-0 h-full overflow-hidden' : 'min-h-[var(--app-vvh,100dvh)]'
        }`}
      >
        {/* Subtle top aqua accent ONLY on Home dashboard — bottom wave removed globally */}
        {!isFullscreenSales && ctx.screen === 'ORV-007' && !keyboardOpen && (
          <div className="pointer-events-none fixed inset-x-0 top-0 bottom-0 z-0 flex justify-center no-print overflow-hidden">
            <div className="relative w-full max-w-[460px] h-full">
              <svg
                viewBox="0 0 430 420"
                preserveAspectRatio="xMidYMin slice"
                aria-hidden="true"
                className="w-full h-[360px] opacity-95"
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
            </div>
          </div>
        )}

        {/* Mobile Top Header — auto-compacts when soft keyboard is open */}
        {!isFullscreenSales && (
          <header
          className={`sticky top-0 z-30 px-3.5 text-[var(--tx)] no-print transition-all duration-150 ${
            keyboardOpen ? 'pt-1 pb-1' : 'pt-[max(0.45rem,env(safe-area-inset-top))] pb-1.5'
          } ${
            ctx.screen !== 'ORV-007' || headerScrolled || keyboardOpen
              ? 'bg-[var(--bg)]/94 backdrop-blur-md border-b border-[var(--bd)]/55 shadow-[var(--shadow-sm)]'
              : 'bg-transparent'
          }`}
        >
            {ctx.screen !== 'ORV-007' ? (
              <div className={`${keyboardOpen ? 'min-h-[38px]' : 'min-h-[50px]'} flex items-center justify-between gap-2`}>
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    data-testid="topbar-back-btn"
                    onClick={() => ctx.goBack()}
                    aria-label={ctx.lang === 'ar' ? 'رجوع للشاشة السابقة' : 'Go back'}
                    title={
                      ctx.previousScreen
                        ? `${ctx.lang === 'ar' ? 'رجوع إلى' : 'Back to'}: ${navCtx?.previousTitle || getScreenDisplayName(ctx.previousScreen, ctx.lang)}`
                        : undefined
                    }
                    className={`${
                      keyboardOpen ? 'w-[34px] h-[34px] rounded-[10px]' : 'w-[42px] h-[44px] rounded-[13px]'
                    } inline-flex items-center justify-center bg-[var(--card)]/90 border border-[var(--bd)]/80 shadow-[var(--shadow-sm)] active:border-[var(--pri)] active:scale-95 text-[var(--tx)] shrink-0 cursor-pointer transition-all`}
                  >
                    <BackIcon className="w-[18px] h-[18px] text-[var(--pri)]" strokeWidth={2.2} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className={`${keyboardOpen ? 'text-[14.5px]' : 'text-[16.5px]'} font-extrabold text-[var(--tx)] truncate leading-[1.28]`}>
                      {subScreenLabel}
                    </div>
                    {!keyboardOpen && (
                      <div className="text-[12px] font-semibold text-[var(--mu)] truncate leading-[1.35]">
                        {ctx.settings.name}
                      </div>
                    )}
                  </div>
                </div>

                {!keyboardOpen && (
                  <div className="flex items-center gap-1 shrink-0">
                    {!hasInlineSearch && (
                      <button
                        type="button"
                        onClick={() => setSearchOpen(true)}
                        aria-label="بحث"
                        className="w-[42px] h-[44px] rounded-[13px] bg-[var(--card)]/90 border border-[var(--bd)]/80 shadow-[var(--shadow-sm)] inline-flex items-center justify-center text-[var(--tx)] active:border-[var(--pri)] active:scale-95 cursor-pointer transition-all"
                      >
                        <Search className="w-[18px] h-[18px]" strokeWidth={1.9} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setNotifOpen(true)}
                      aria-label="تنبيهات"
                      className="relative w-[42px] h-[44px] rounded-[13px] bg-[var(--card)]/90 border border-[var(--bd)]/80 shadow-[var(--shadow-sm)] inline-flex items-center justify-center text-[var(--tx)] active:border-[var(--pri)] active:scale-95 cursor-pointer transition-all"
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
                      className="w-[42px] h-[44px] rounded-[13px] bg-[var(--card)]/90 border border-[var(--bd)]/80 shadow-[var(--shadow-sm)] inline-flex items-center justify-center text-[var(--tx)] active:border-[var(--pri)] active:scale-95 cursor-pointer transition-all"
                    >
                      {ctx.dark ? <Sun className="w-[18px] h-[18px] text-[var(--gold)]" /> : <Moon className="w-[18px] h-[18px]" strokeWidth={1.9} />}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="min-h-[50px] flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setSidebarOpen(true)}
                    aria-label="القائمة والحساب والإعدادات"
                    className="w-[42px] h-[42px] inline-flex items-center justify-center rounded-[13px] bg-[var(--card)]/90 border border-[var(--bd)]/75 shadow-[var(--shadow-sm)] text-[var(--tx)] active:border-[var(--pri)] shrink-0 cursor-pointer transition-all"
                  >
                    <Menu className="w-[20px] h-[20px]" strokeWidth={2} />
                  </button>

                  <button
                    type="button"
                    onClick={() => setProfileOpen(true)}
                    className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden text-start cursor-pointer py-1"
                  >
                    <OrvexLogo size={30} variant="plain" logoDataUrl={ctx.settings.logoDataUrl} />
                    <div className="min-w-0 flex-1 overflow-hidden">
                      <div className="flex items-center gap-1 leading-none min-w-0 overflow-hidden">
                        <span className="font-extrabold text-[14px] text-[var(--tx)] tracking-tight shrink-0">ORVEX</span>
                        <span className="text-[11.5px] font-bold text-[var(--pri)] truncate">أورفكس</span>
                      </div>
                      <div className="text-[11.5px] font-semibold text-[var(--mu)] truncate leading-tight mt-0.5">
                        {ctx.settings.name || 'إدارة الأعمال'}
                      </div>
                    </div>
                  </button>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSearchOpen(true)}
                    aria-label="بحث"
                    className="w-[42px] h-[42px] rounded-[13px] bg-[var(--card)]/90 border border-[var(--bd)]/80 shadow-[var(--shadow-sm)] inline-flex items-center justify-center text-[var(--tx)] active:border-[var(--pri)] active:scale-95 cursor-pointer transition-all"
                  >
                    <Search className="w-[18px] h-[18px]" strokeWidth={2} />
                  </button>

                  <button
                    type="button"
                    onClick={() => setNotifOpen(true)}
                    aria-label="تنبيهات"
                    className="relative w-[42px] h-[42px] rounded-[13px] bg-[var(--card)]/90 border border-[var(--bd)]/80 shadow-[var(--shadow-sm)] inline-flex items-center justify-center text-[var(--tx)] active:border-[var(--pri)] active:scale-95 cursor-pointer transition-all"
                  >
                    <Bell className="w-[18px] h-[18px]" strokeWidth={2} />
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
                    className="w-[42px] h-[42px] rounded-[13px] bg-[var(--card)]/90 border border-[var(--bd)]/80 shadow-[var(--shadow-sm)] inline-flex items-center justify-center text-[var(--tx)] active:border-[var(--pri)] active:scale-95 cursor-pointer transition-all"
                  >
                    {ctx.dark ? <Sun className="w-[18px] h-[18px] text-[var(--gold)]" /> : <Moon className="w-[18px] h-[18px]" strokeWidth={2} />}
                  </button>
                </div>
              </div>
            )}
          </header>
        )}

        {conflictCount > 0 && ctx.screen !== 'ORV-119' && canOpenScreen('ORV-119', ctx.can) && (
          <div className="px-4 pt-2 no-print z-20 relative">
            <button
              type="button"
              onClick={() => ctx.go('ORV-119')}
              className="w-full text-start p-3 rounded-[12px] border border-[var(--error-bd)] bg-[var(--error-soft)] text-[var(--expense)] flex items-center justify-between gap-2 shadow-sm cursor-pointer active:opacity-85 transition-opacity"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0 text-[var(--expense)]" />
                <span className="text-[12px] font-bold truncate">
                  توجد {conflictCount} عملية متعارضة بحاجة لمراجعة أو تعديل
                </span>
              </div>
              <span className="text-[11px] font-bold underline shrink-0">معالجة</span>
            </button>
          </div>
        )}

          <main
            className={`relative z-10 flex-1 w-full min-w-0 ${
              isFullscreenSales
                ? 'min-h-0 flex flex-col overflow-hidden px-0 pt-0 pb-0'
                : isFixedListViewport
                  ? `min-h-0 flex flex-col overflow-hidden px-4 pt-2 ${
                      keyboardOpen ? 'pb-2' : 'pb-[calc(90px+env(safe-area-inset-bottom))]'
                    }`
                  : keyboardOpen
                    ? 'px-3.5 pt-1.5 pb-3'
                    : 'px-4 pt-2 pb-[calc(92px+env(safe-area-inset-bottom))]'
            }`}
          >
            {children}
          </main>
      </div>

      {/* 5-Item Mobile Bottom Navigation with Raised Center + FAB (hidden on fullscreen entry & while typing) */}
      {!isFullscreenSales && !keyboardOpen && (
        <nav
        aria-label="التنقل السفلي"
        className="fixed bottom-0 inset-x-0 z-40 max-w-[460px] mx-auto bg-[var(--card)] rounded-t-[24px] border-t border-x border-[var(--bd)]/80 shadow-[var(--shadow-sheet)] flex items-end justify-around px-2 pt-2 pb-[max(0.6rem,env(safe-area-inset-bottom))] no-print"
      >
        {/* 1. Home */}
        {navSlots.slot1 && (
          <button
            type="button"
            onClick={() => ctx.go(navSlots.slot1!.code)}
            className={`relative min-h-[52px] min-w-[62px] flex flex-col items-center justify-center gap-0.5 text-[12px] cursor-pointer transition-colors active:scale-95 ${
              activeModule.id === navSlots.slot1.modId ? 'text-[var(--pri)] font-bold' : 'text-[var(--mu)] font-semibold'
            }`}
          >
            <span
              className={`inline-flex items-center justify-center rounded-xl px-2.5 py-1 transition-colors ${
                activeModule.id === navSlots.slot1.modId ? 'bg-[var(--primary-soft)]' : ''
              }`}
            >
              <navSlots.slot1.icon className="w-[21px] h-[21px]" strokeWidth={activeModule.id === navSlots.slot1.modId ? 2.2 : 1.8} />
            </span>
            <span className="leading-tight">{navSlots.slot1.label}</span>
            {activeModule.id === navSlots.slot1.modId && (
              <span className="absolute -bottom-0.5 w-6 h-[3px] rounded-full bg-[var(--pri)]" aria-hidden="true" />
            )}
          </button>
        )}

        {/* 2. Sales / Primary Ops */}
        {navSlots.slot2 && (
          <button
            type="button"
            onClick={() => ctx.go(navSlots.slot2!.code)}
            className={`relative min-h-[52px] min-w-[62px] flex flex-col items-center justify-center gap-0.5 text-[12px] cursor-pointer transition-colors active:scale-95 ${
              activeModule.id === navSlots.slot2.modId ? 'text-[var(--pri)] font-bold' : 'text-[var(--mu)] font-semibold'
            }`}
          >
            <span
              className={`inline-flex items-center justify-center rounded-xl px-2.5 py-1 transition-colors ${
                activeModule.id === navSlots.slot2.modId ? 'bg-[var(--primary-soft)]' : ''
              }`}
            >
              <navSlots.slot2.icon className="w-[21px] h-[21px]" strokeWidth={activeModule.id === navSlots.slot2.modId ? 2.2 : 1.8} />
            </span>
            <span className="leading-tight">{navSlots.slot2.label}</span>
            {activeModule.id === navSlots.slot2.modId && (
              <span className="absolute -bottom-0.5 w-6 h-[3px] rounded-full bg-[var(--pri)]" aria-hidden="true" />
            )}
          </button>
        )}

        {/* 3. Raised Center Prominent + FAB (New Invoice / Quick Action) */}
        <button
          type="button"
          data-testid="quick-add-fab"
          aria-label={ctx.can('ORV-013', 'add') ? 'فاتورة جديدة' : 'إضافة سريعة'}
          onClick={handleCenterFab}
          className="orvex-nav-fab w-[62px] h-[62px] min-h-[62px] min-w-[62px] inline-flex items-center justify-center cursor-pointer active:scale-90 transition-transform shadow-lg -mt-3.5"
        >
          <Plus className="w-7 h-7" strokeWidth={2.4} />
        </button>

        {/* 4. Inventory / Custody / Accounting */}
        {navSlots.slot4 && (
          <button
            type="button"
            onClick={() => ctx.go(navSlots.slot4!.code)}
            className={`relative min-h-[52px] min-w-[62px] flex flex-col items-center justify-center gap-0.5 text-[12px] cursor-pointer transition-colors active:scale-95 ${
              activeModule.id === navSlots.slot4.modId && (ctx.user.roleKey !== 'platform' || ctx.screen === navSlots.slot4.code)
                ? 'text-[var(--pri)] font-bold'
                : 'text-[var(--mu)] font-semibold'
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
                className="w-[21px] h-[21px]"
                strokeWidth={activeModule.id === navSlots.slot4.modId && (ctx.user.roleKey !== 'platform' || ctx.screen === navSlots.slot4.code) ? 2.2 : 1.8}
              />
            </span>
            <span className="leading-tight">{navSlots.slot4.label}</span>
            {activeModule.id === navSlots.slot4.modId && (ctx.user.roleKey !== 'platform' || ctx.screen === navSlots.slot4.code) && (
              <span className="absolute -bottom-0.5 w-6 h-[3px] rounded-full bg-[var(--pri)]" aria-hidden="true" />
            )}
          </button>
        )}

        {/* 5. Smart AI Assistant */}
        <button
          type="button"
          data-testid="bottom-nav-assistant"
          onClick={() => {
            if (ctx.user.roleKey === 'platform') {
              ctx.notify('المساعد الذكي مخصص لحسابات المنشآت فقط.', 'warn');
              return;
            }
            setAssistantOpen(true);
          }}
          aria-label="المساعد الذكي"
          className={`relative min-h-[52px] min-w-[62px] flex flex-col items-center justify-center gap-0.5 text-[12px] cursor-pointer transition-colors active:scale-95 ${
            assistantOpen ? 'text-[var(--pri)] font-bold' : 'text-[var(--mu)] font-semibold active:text-[var(--pri)]'
          }`}
        >
          <span
            className={`inline-flex items-center justify-center rounded-xl px-2.5 py-1 transition-colors ${
              assistantOpen ? 'bg-[var(--primary-soft)]' : 'bg-[var(--primary-soft)]/55 text-[var(--pri)]'
            }`}
          >
            <Sparkles className="w-[21px] h-[21px]" strokeWidth={assistantOpen ? 2.2 : 1.9} />
          </span>
          <span className="whitespace-nowrap leading-tight">{ctx.lang === 'ar' ? 'المساعد الذكي' : 'Assistant'}</span>
        </button>
      </nav>
      )}

      <SmartAssistantSheet ctx={ctx} open={assistantOpen} onClose={() => setAssistantOpen(false)} />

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
            {canOpenScreen('ORV-010', ctx.can) && (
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
            )}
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
        <div className="rounded-[var(--r-card)] border border-[var(--bd)] bg-[var(--surface-2)]/40 divide-y divide-[var(--bd)] overflow-hidden">
          {(ctx.ops?.notifications || []).slice(0, 12).map((n) => {
            const targetScreen = n.screen || 'ORV-010';
            const canOpenTarget = canOpenScreen(targetScreen, ctx.can);
            return (
              <button
                key={n.id}
                type="button"
                disabled={!canOpenTarget}
                onClick={() => {
                  if (!canOpenTarget) return;
                  setNotifOpen(false);
                  ctx.go(targetScreen);
                }}
                className={`w-full text-start px-3.5 py-3 flex items-center justify-between gap-2.5 transition-colors ${
                  canOpenTarget ? 'active:bg-[var(--primary-soft)]/50 cursor-pointer' : 'cursor-default opacity-80'
                }`}
              >
                <div className="text-[14px] font-bold text-[var(--tx)] leading-snug min-w-0 flex-1">
                  {formatNotificationText(n.text)}
                </div>
                <div dir="ltr" className="text-[12px] font-medium text-[var(--mu)] tabular-nums shrink-0">
                  {formatDateAr(n.at, ctx.lang, true)}
                </div>
              </button>
            );
          })}
          {(ctx.ops?.notifications || []).length === 0 && (
            <div className="p-4">
              <EmptyState bare text="لا توجد إشعارات جديدة." />
            </div>
          )}
        </div>
      </BottomSheet>
    </div>
  );
}
