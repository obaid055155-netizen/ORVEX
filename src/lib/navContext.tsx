import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart2,
  Briefcase,
  ClipboardCheck,
  FileSearch,
  LayoutDashboard,
  Package,
  RotateCcw,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Target,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import type { AppCtx } from './appTypes';
import { SCREENS } from '../shared/catalog';

export type MenuSectionId = 'commercial' | 'stock' | 'finance' | 'management';
export type ModuleAccentTone = 'emerald' | 'gold' | 'debt' | 'teal' | 'neutral';

export interface ModuleSubMenuItem {
  code: string;
  labelAr: string;
  labelEn: string;
  descAr: string;
}

export interface MainMenuModuleDef {
  id: string;
  order: number;
  section: MenuSectionId;
  nameAr: string;
  nameEn: string;
  shortDescAr: string;
  shortDescEn: string;
  accentTone: ModuleAccentTone;
  defaultScreen: string;
  screenCodes: string[];
  subItems: ModuleSubMenuItem[];
  icon: React.ComponentType<{ className?: string }>;
}

export const MENU_SECTIONS: Array<{ id: MenuSectionId; labelAr: string; labelEn: string }> = [
  { id: 'commercial', labelAr: 'البيع والشراء', labelEn: 'Sales & Purchases' },
  { id: 'stock', labelAr: 'المخزون والمستودعات', labelEn: 'Inventory & Stock' },
  { id: 'finance', labelAr: 'المالية والرقابة', labelEn: 'Finance & Control' },
  { id: 'management', labelAr: 'الفريق والإدارة', labelEn: 'Team & Management' },
];

export const UNIFIED_SCREEN_TITLES: Record<string, { ar: string; en: string }> = {
  'ORV-012': { ar: 'فواتير البيع', en: 'Sales Invoices' },
  'ORV-013': { ar: 'فاتورة بيع جديدة', en: 'New Sale Invoice' },
  'ORV-019': { ar: 'عروض الأسعار', en: 'Quotations' },
  'ORV-020': { ar: 'عروض الأسعار', en: 'Quotations' },
  'ORV-021': { ar: 'مرتجع المبيعات', en: 'Sales Returns' },
  'ORV-027': { ar: 'ديون العملاء', en: 'Customer Debts' },
  'ORV-035': { ar: 'ديون الموردين', en: 'Supplier Debts' },
  'ORV-036': { ar: 'فواتير الشراء', en: 'Purchase Bills' },
  'ORV-037': { ar: 'فاتورة شراء جديدة', en: 'New Purchase Bill' },
  'ORV-039': { ar: 'مرتجع المشتريات', en: 'Purchase Returns' },
  'ORV-022': { ar: 'العملاء', en: 'Customers' },
  'ORV-024': { ar: 'صفحة العميل', en: 'Customer Page' },
  'ORV-030': { ar: 'الموردون', en: 'Suppliers' },
  'ORV-032': { ar: 'صفحة المورد', en: 'Supplier Page' },
  'ORV-042': { ar: 'المنتجات', en: 'Products' },
  'ORV-044': { ar: 'حركة المنتج', en: 'Product Movement' },
  'ORV-049': { ar: 'نواقص المخزون', en: 'Low Stock' },
  'ORV-052': { ar: 'الجرد', en: 'Stocktake' },
  'ORV-058': { ar: 'العهد والمصروفات', en: 'Custody & Expenses' },
  'ORV-079': { ar: 'الموظفون', en: 'Employees' },
  'ORV-080': { ar: 'المستخدمون والصلاحيات', en: 'Users & Permissions' },
  'ORV-081': { ar: 'الأدوار القياسية', en: 'Core Roles' },
  'ORV-082': { ar: 'المستخدمون والصلاحيات', en: 'Users & Permissions' },
  'ORV-087': { ar: 'المحاسبة', en: 'Accounting' },
  'ORV-089': { ar: 'قيد يدوي', en: 'Manual Entry' },
  'ORV-090': { ar: 'دفتر اليومية', en: 'Journal Ledger' },
  'ORV-094': { ar: 'المركز المالي والضريبة', en: 'Balance Sheet & Tax' },
  'ORV-098': { ar: 'التقارير والتحليلات', en: 'Reports & Analytics' },
  'ORV-100': { ar: 'تقرير أعمار الديون', en: 'Debt Aging Report' },
  'ORV-109': { ar: 'الأهداف', en: 'Targets' },
  'ORV-110': { ar: 'الإعدادات', en: 'Settings' },
  'ORV-115': { ar: 'الطباعة', en: 'Printing' },
  'ORV-117': { ar: 'النسخ الاحتياطي', en: 'Backup' },
  'ORV-119': { ar: 'العمل بدون إنترنت', en: 'Offline Mode' },
  'ORV-142': { ar: 'فحص السعر', en: 'Price Check' },
  'ORV-144': { ar: 'الطباعة', en: 'Printing' },
  'ORV-148': { ar: 'قسم الاستعلامات', en: 'Inquiries Center' },
};

export const ORVEX_MENU_MODULES: MainMenuModuleDef[] = [
  {
    id: 'dashboard',
    order: 0,
    section: 'commercial',
    nameAr: 'الرئيسية',
    nameEn: 'Home',
    shortDescAr: 'اللوحة والتنبيهات والمهام',
    shortDescEn: 'Dashboard, Alerts & Tasks',
    accentTone: 'emerald',
    defaultScreen: 'ORV-007',
    screenCodes: ['ORV-007', 'ORV-010', 'ORV-011'],
    subItems: [
      { code: 'ORV-007', labelAr: 'لوحة التحكم', labelEn: 'Home Dashboard', descAr: 'ملخص اليوم ومؤشرات الأداء وآخر العمليات' },
      { code: 'ORV-010', labelAr: 'مركز الإشعارات والتنبيهات', labelEn: 'Notifications Center', descAr: 'التنبيهات والمهام المعلقة والفواتير' },
      { code: 'ORV-011', labelAr: 'التقويم والمهام', labelEn: 'Calendar & Tasks', descAr: 'مواعيد الزيارات والاستحقاقات والمهام اليومية' },
    ],
    icon: LayoutDashboard,
  },

  // 1) العمليات التجارية
  {
    id: 'sales',
    order: 1,
    section: 'commercial',
    nameAr: 'المبيعات',
    nameEn: 'Sales',
    shortDescAr: 'فاتورة بيع جديدة',
    shortDescEn: 'New Sale Invoice',
    accentTone: 'emerald',
    defaultScreen: 'ORV-013',
    screenCodes: [
      'ORV-013', 'ORV-014', 'ORV-015', 'ORV-016', 'ORV-017', 'ORV-018',
      'ORV-019', 'ORV-020', 'ORV-142',
    ],
    subItems: [
      { code: 'ORV-013', labelAr: 'فاتورة بيع جديدة', labelEn: 'New Sale Invoice', descAr: 'بيع نقدي أو آجل أو عرض سعر' },
      { code: 'ORV-019', labelAr: 'عروض الأسعار', labelEn: 'Quotations', descAr: 'إعداد عرض سعر وتحويله لفاتورة' },
      { code: 'ORV-142', labelAr: 'فحص السعر', labelEn: 'Price Check', descAr: 'فحص السعر وتوفر الصنف فوراً' },
    ],
    icon: ShoppingCart,
  },
  {
    id: 'purchases',
    order: 2,
    section: 'commercial',
    nameAr: 'المشتريات',
    nameEn: 'Purchases',
    shortDescAr: 'فاتورة شراء جديدة وفواتير الشراء',
    shortDescEn: 'Purchase Bills & Orders',
    accentTone: 'gold',
    defaultScreen: 'ORV-037',
    screenCodes: ['ORV-037', 'ORV-036', 'ORV-041', 'ORV-038', 'ORV-040'],
    subItems: [
      { code: 'ORV-037', labelAr: 'فاتورة شراء جديدة', labelEn: 'New Purchase Bill', descAr: 'تسجيل شراء نقدي أو تحويل أو آجل' },
      { code: 'ORV-036', labelAr: 'فواتير الشراء', labelEn: 'Purchase Bills', descAr: 'سجل فواتير الشراء والبحث بالتاريخ والرقم' },
      { code: 'ORV-041', labelAr: 'طلبات الشراء والمتابعة', labelEn: 'Purchase Orders', descAr: 'متابعة طلبات الشراء حتى الاستلام' },
      { code: 'ORV-038', labelAr: 'استلام البضاعة', labelEn: 'Receive Goods', descAr: 'استلام بضاعة المشتريات للمستودع' },
      { code: 'ORV-040', labelAr: 'متوسط التكلفة', labelEn: 'Weighted Average Cost', descAr: 'احتساب المتوسط المرجح لتكلفة الأصناف' },
    ],
    icon: ShoppingBag,
  },
  {
    id: 'returns',
    order: 2.5,
    section: 'commercial',
    nameAr: 'المرتجعات',
    nameEn: 'Returns',
    shortDescAr: 'مرتجع المبيعات والمشتريات',
    shortDescEn: 'Sales & Purchase Returns',
    accentTone: 'debt',
    defaultScreen: 'ORV-021',
    screenCodes: ['ORV-021', 'ORV-039'],
    subItems: [
      { code: 'ORV-021', labelAr: 'مرتجع المبيعات', labelEn: 'Sales Returns', descAr: 'إرجاع مبيعات وتعديل رصيد العميل والمخزون' },
      { code: 'ORV-039', labelAr: 'مرتجع المشتريات', labelEn: 'Purchase Returns', descAr: 'إرجاع أصناف للمورد وتعديل الرصيد' },
    ],
    icon: RotateCcw,
  },
  {
    id: 'targets',
    order: 11,
    section: 'management',
    nameAr: 'الأهداف',
    nameEn: 'Targets',
    shortDescAr: 'أهداف المندوبين والعمولات',
    shortDescEn: 'Daily/monthly targets, behind pace, forecast, leaves & commissions',
    accentTone: 'gold',
    defaultScreen: 'ORV-109',
    screenCodes: ['ORV-109', 'ORV-085', 'ORV-086', 'ORV-103'],
    subItems: [
      { code: 'ORV-109', labelAr: 'الأهداف', labelEn: 'Targets', descAr: 'كم حقق، المتأخرون، المتبقي، والمطلوب يومياً والإجازات' },
      { code: 'ORV-086', labelAr: 'مقارنة الأداء والترتيب', labelEn: 'Performance Comparison', descAr: 'ترتيب المندوبين ومقارنة الإنجاز والتوقعات' },
      { code: 'ORV-085', labelAr: 'شرائح العمولات', labelEn: 'Commission Tiers', descAr: 'احتساب العمولات ومكافآت تجاوز الهدف' },
      { code: 'ORV-103', labelAr: 'تقرير الأهداف الشهري', labelEn: 'Targets Report', descAr: 'تقرير تفصيلي لأداء الفترة وتصدير النتائج' },
    ],
    icon: Target,
  },

  // العملاء والموردون (ضمن البيع والشراء)
  {
    id: 'customers',
    order: 3,
    section: 'commercial',
    nameAr: 'العملاء',
    nameEn: 'Customers',
    shortDescAr: 'العملاء والديون',
    shortDescEn: 'Customers & Debts',
    accentTone: 'teal',
    defaultScreen: 'ORV-022',
    screenCodes: ['ORV-022', 'ORV-023', 'ORV-024', 'ORV-025', 'ORV-026', 'ORV-027', 'ORV-028', 'ORV-029', 'ORV-012'],
    subItems: [
      { code: 'ORV-022', labelAr: 'العملاء', labelEn: 'Customers', descAr: 'الأرصدة ومبيعات بدون عميل وفواتير كل عميل' },
      { code: 'ORV-012', labelAr: 'فواتير البيع', labelEn: 'Sales Invoices', descAr: 'البحث برقم الفاتورة والتاريخ' },
      { code: 'ORV-026', labelAr: 'سند قبض', labelEn: 'Receipt Voucher', descAr: 'قبض دفعة من عميل وتخصيصها' },
      { code: 'ORV-025', labelAr: 'كشف حساب العميل', labelEn: 'Customer Statement', descAr: 'كشف حساب زمني مدين ودائن' },
      { code: 'ORV-027', labelAr: 'ديون العملاء', labelEn: 'Customer Debts', descAr: 'متابعة المتأخرات وأعمار الذمم' },
      { code: 'ORV-028', labelAr: 'المجموعات وحدود الائتمان', labelEn: 'Groups & Credit Limits', descAr: 'تصنيف العملاء وضبط سقف الآجل' },
      { code: 'ORV-029', labelAr: 'تخصيص الدفعات', labelEn: 'Allocate Payments', descAr: 'إعادة توزيع الدفعات بين الفواتير' },
    ],
    icon: Users,
  },
  {
    id: 'suppliers',
    order: 4,
    section: 'commercial',
    nameAr: 'الموردون',
    nameEn: 'Suppliers',
    shortDescAr: 'الموردون والديون',
    shortDescEn: 'Suppliers & Debts',
    accentTone: 'gold',
    defaultScreen: 'ORV-030',
    screenCodes: ['ORV-030', 'ORV-031', 'ORV-032', 'ORV-033', 'ORV-034', 'ORV-035'],
    subItems: [
      { code: 'ORV-030', labelAr: 'الموردون', labelEn: 'Suppliers', descAr: 'الأرصدة وسندات الدفع وكشوف الحساب' },
      { code: 'ORV-034', labelAr: 'سند دفع', labelEn: 'Supplier Payment', descAr: 'تسجيل دفعة وربطها بفاتورة أو حساب المورد' },
      { code: 'ORV-033', labelAr: 'كشف حساب المورد', labelEn: 'Supplier Statement', descAr: 'الفواتير والمدفوعات والمرتجعات والأرصدة' },
      { code: 'ORV-035', labelAr: 'ديون الموردين', labelEn: 'Supplier Debts', descAr: 'متابعة المستحقات المتأخرة للموردين' },
    ],
    icon: Truck,
  },

  // 2) المخزون والمستودعات
  {
    id: 'inventory',
    order: 5,
    section: 'stock',
    nameAr: 'المخزون',
    nameEn: 'Inventory',
    shortDescAr: 'المنتجات ونواقص المخزون والمستودعات',
    shortDescEn: 'Products, Low Stock & Warehouses',
    accentTone: 'teal',
    defaultScreen: 'ORV-042',
    screenCodes: [
      'ORV-042', 'ORV-043', 'ORV-044', 'ORV-045', 'ORV-046', 'ORV-047',
      'ORV-048', 'ORV-049', 'ORV-050', 'ORV-051',
    ],
    subItems: [
      { code: 'ORV-042', labelAr: 'المنتجات', labelEn: 'Products', descAr: 'عرض المنتجات والكميات والأسعار' },
      { code: 'ORV-046', labelAr: 'المخازن والمستودعات', labelEn: 'Warehouses', descAr: 'المخازن الرئيسية والفرعية وأرصدتها' },
      { code: 'ORV-048', labelAr: 'صرف وتحويل المخزون', labelEn: 'Stock Issue & Transfer', descAr: 'نقل وصرف وعزل الأصناف بين المستودعات' },
      { code: 'ORV-049', labelAr: 'نواقص المخزون', labelEn: 'Low Stock', descAr: 'الأصناف التي بلغت الحد الأدنى' },
      { code: 'ORV-047', labelAr: 'الباركود والملصقات', labelEn: 'Barcodes & Labels', descAr: 'مسح وتوليد وطباعة ملصقات الباركود' },
      { code: 'ORV-045', labelAr: 'التصنيفات والوحدات', labelEn: 'Categories & Units', descAr: 'إدارة التصنيفات ووحدات القياس والتحويل' },
      { code: 'ORV-044', labelAr: 'حركة المنتج', labelEn: 'Product Movement', descAr: 'سجل زمني لحركة كل منتج' },
      { code: 'ORV-050', labelAr: 'المحجوز والتالف والمنتهي', labelEn: 'Reserved, Damaged & Expired', descAr: 'عزل ومعالجة المخزون غير المتاح' },
      { code: 'ORV-051', labelAr: 'تقييم المخزون', labelEn: 'Inventory Valuation', descAr: 'قيمة المخزون بالتكلفة المرجحة' },
    ],
    icon: Package,
  },
  {
    id: 'stocktake',
    order: 5.5,
    section: 'stock',
    nameAr: 'الجرد',
    nameEn: 'Stocktake',
    shortDescAr: 'مطابقة كمية البرنامج مع الفعلية',
    shortDescEn: 'Physical count & variance review',
    accentTone: 'teal',
    defaultScreen: 'ORV-052',
    screenCodes: ['ORV-052', 'ORV-053', 'ORV-054', 'ORV-055', 'ORV-056'],
    subItems: [
      { code: 'ORV-052', labelAr: 'الجرد', labelEn: 'Stocktake', descAr: 'مطابقة كمية البرنامج مع الفعلية' },
      { code: 'ORV-053', labelAr: 'بدء جرد جديد', labelEn: 'Start Stocktake', descAr: 'إنشاء جرد فعلي وتحديد نطاقه' },
      { code: 'ORV-054', labelAr: 'العد الفعلي', labelEn: 'Physical Count', descAr: 'إدخال الكمية الفعلية ومقارنتها برصيد النظام' },
      { code: 'ORV-055', labelAr: 'الفروقات والأسباب', labelEn: 'Variances & Reasons', descAr: 'توثيق سبب كل فرق قبل رفع الاعتماد' },
      { code: 'ORV-056', labelAr: 'اعتماد تسوية الجرد', labelEn: 'Approve Stocktake', descAr: 'اعتماد المحضر وتطبيق التسوية' },
    ],
    icon: ClipboardCheck,
  },

  // 3) المالية والرقابة
  {
    id: 'custody',
    order: 6,
    section: 'finance',
    nameAr: 'العهد والمصروفات',
    nameEn: 'Custody & Expenses',
    shortDescAr: 'العهد والمصروفات والصندوق والإغلاق',
    shortDescEn: 'Custody, Expenses & Cash',
    accentTone: 'gold',
    defaultScreen: 'ORV-058',
    screenCodes: [
      'ORV-058', 'ORV-059', 'ORV-062', 'ORV-060', 'ORV-061', 'ORV-063', 'ORV-064', 'ORV-065', 'ORV-066',
      'ORV-067', 'ORV-068', 'ORV-069', 'ORV-147',
      'ORV-071', 'ORV-072', 'ORV-073', 'ORV-074', 'ORV-075', 'ORV-076',
      'ORV-106', 'ORV-107', 'ORV-108',
    ],
    subItems: [
      { code: 'ORV-058', labelAr: 'العهدة — الرصيد التفصيلي', labelEn: 'Custody Balance', descAr: 'النقدية والبضاعة والمصروفات والمطابقة' },
      { code: 'ORV-067', labelAr: 'سجل المصروفات', labelEn: 'Expenses List', descAr: 'سجل المصروفات والتصفية بالمصدر والبند' },
      { code: 'ORV-071', labelAr: 'الصندوق والبنوك', labelEn: 'Cash & Banks', descAr: 'أرصدة الصناديق والحسابات البنكية' },
      { code: 'ORV-066', labelAr: 'الإغلاق اليومي', labelEn: 'Daily Close', descAr: 'مطابقة النقد المتوقع مع الفعلي' },
      { code: 'ORV-063', labelAr: 'مركز اعتمادات العهدة', labelEn: 'Custody Approvals', descAr: 'اعتماد ورفض عمليات وتسويات العهد' },
      { code: 'ORV-065', labelAr: 'كشف حساب العهدة', labelEn: 'Custody Statement', descAr: 'الحركة الزمنية الكاملة للعهدة' },
      { code: 'ORV-069', labelAr: 'بنود المصروفات', labelEn: 'Expense Categories', descAr: 'إدارة تصنيفات وبنود المصروفات' },
      { code: 'ORV-147', labelAr: 'الفواتير والمصروفات المتكررة', labelEn: 'Recurring Transactions', descAr: 'جدولة وتشغيل الفواتير والمصروفات تلقائياً' },
      { code: 'ORV-106', labelAr: 'خطة السير والزيارات', labelEn: 'Routes & Visits', descAr: 'جدولة ومتابعة زيارات العملاء' },
    ],
    icon: Briefcase,
  },
  {
    id: 'accounting',
    order: 7,
    section: 'finance',
    nameAr: 'المحاسبة',
    nameEn: 'Accounting',
    shortDescAr: 'الدفاتر والقيود والقوائم المالية',
    shortDescEn: 'Trial Balance, Income, Balance Sheet & Ledger',
    accentTone: 'emerald',
    defaultScreen: 'ORV-087',
    screenCodes: [
      'ORV-087', 'ORV-092', 'ORV-093', 'ORV-094', 'ORV-095',
      'ORV-088', 'ORV-089', 'ORV-090', 'ORV-091', 'ORV-096', 'ORV-097',
      'ORV-126', 'ORV-127', 'ORV-128',
    ],
    subItems: [
      { code: 'ORV-087', labelAr: 'المحاسبة', labelEn: 'Accounting', descAr: 'نظرة شاملة على الدفاتر والتوازن' },
      { code: 'ORV-092', labelAr: 'ميزان المراجعة', labelEn: 'Trial Balance', descAr: 'إجمالي المدين والدائن وأرصدة الحسابات' },
      { code: 'ORV-093', labelAr: 'قائمة الدخل', labelEn: 'Income Statement', descAr: 'الإيرادات والتكاليف وصافي الربح' },
      { code: 'ORV-094', labelAr: 'المركز المالي والضريبة', labelEn: 'Balance Sheet & Tax', descAr: 'الأصول والالتزامات وصافي الضريبة' },
      { code: 'ORV-095', labelAr: 'قائمة التدفقات النقدية', labelEn: 'Cash Flow Statement', descAr: 'التدفقات التشغيلية الداخلة والخارجة' },
      { code: 'ORV-088', labelAr: 'دليل الحسابات', labelEn: 'Chart of Accounts', descAr: 'شجرة الحسابات المعتمدة والأرصدة' },
      { code: 'ORV-090', labelAr: 'دفتر اليومية', labelEn: 'General Journal', descAr: 'كل القيود مرتبة زمنياً' },
      { code: 'ORV-089', labelAr: 'قيد يدوي', labelEn: 'Manual Journal Entry', descAr: 'إنشاء قيود يومية يدوية متوازنة' },
      { code: 'ORV-091', labelAr: 'دفتر الأستاذ العام', labelEn: 'General Ledger', descAr: 'حركة كل حساب برصيد متراكم' },
      { code: 'ORV-097', labelAr: 'إقفال الفترات المحاسبية', labelEn: 'Period Closing', descAr: 'إقفال الفترات المالية وترحيل الأرصدة' },
      { code: 'ORV-126', labelAr: 'سجل الأصول الثابتة', labelEn: 'Fixed Assets', descAr: 'الأصول وقيمتها الدفترية ومجمع الإهلاك' },
    ],
    icon: Wallet,
  },
  {
    id: 'reports',
    order: 8,
    section: 'finance',
    nameAr: 'التقارير',
    nameEn: 'Reports',
    shortDescAr: 'تقارير المبيعات والأرباح والديون والمخزون',
    shortDescEn: 'Sales, Profit, Aging & Inventory Reports',
    accentTone: 'gold',
    defaultScreen: 'ORV-098',
    screenCodes: [
      'ORV-098', 'ORV-099', 'ORV-100', 'ORV-101', 'ORV-102', 'ORV-104', 'ORV-105',
      'ORV-057', 'ORV-070', 'ORV-129',
    ],
    subItems: [
      { code: 'ORV-098', labelAr: 'مركز التقارير والتصدير', labelEn: 'Reports Center', descAr: 'بوابة موحدة لجميع التقارير المالية والتشغيلية' },
      { code: 'ORV-099', labelAr: 'تقرير المبيعات والمشتريات', labelEn: 'Sales & Purchases Report', descAr: 'حركة البيع والشراء حسب الفترة والمندوب' },
      { code: 'ORV-100', labelAr: 'أعمار الديون والتحصيلات', labelEn: 'Debt Aging & Collections', descAr: 'المحصل والمتأخر وأعمار الديون' },
      { code: 'ORV-104', labelAr: 'تقرير الأرباح والتسويات', labelEn: 'Profit & Adjustments', descAr: 'صافي الربح وأثر التسويات والمرتجعات' },
      { code: 'ORV-101', labelAr: 'تقرير العهدة والمصروفات', labelEn: 'Custody & Expenses Report', descAr: 'حركة العهد ومصروفاتها وتسليماتها' },
      { code: 'ORV-102', labelAr: 'تقرير المخزون والجرد', labelEn: 'Inventory & Stocktake Report', descAr: 'الأرصدة والقيم والفروقات' },
      { code: 'ORV-105', labelAr: 'التصدير والمشاركة', labelEn: 'Export & Share', descAr: 'إخراج أي تقرير بصيغة PDF أو Excel أو CSV' },
    ],
    icon: BarChart2,
  },
  {
    id: 'company_activity',
    order: 9,
    section: 'finance',
    nameAr: 'حركة الشركة',
    nameEn: 'Company Activity',
    shortDescAr: 'سجل العمليات اليومية وسجل التدقيق',
    shortDescEn: 'Daily Activity Feed & Audit Trail',
    accentTone: 'teal',
    defaultScreen: 'ORV-077',
    screenCodes: ['ORV-077', 'ORV-078'],
    subItems: [
      { code: 'ORV-077', labelAr: 'سجل حركة الشركة', labelEn: 'Company Activity Log', descAr: 'سجل شامل لكل عمليات المنشأة ومنفذها' },
      { code: 'ORV-078', labelAr: 'سجل التدقيق', labelEn: 'Audit Trail', descAr: 'تفاصيل كل تعديل واعتماد وإلغاء قبل/بعد' },
    ],
    icon: Activity,
  },
  {
    id: 'inquiries',
    order: 9.5,
    section: 'finance',
    nameAr: 'الاستعلامات',
    nameEn: 'Inquiries',
    shortDescAr: 'فحص الأرصدة والأسعار والفواتير فوراً',
    shortDescEn: 'Instant balance, price & invoice lookup',
    accentTone: 'teal',
    defaultScreen: 'ORV-148',
    screenCodes: ['ORV-148'],
    subItems: [
      { code: 'ORV-148', labelAr: 'قسم الاستعلامات الشامل', labelEn: 'Inquiries Center', descAr: 'استعلام فوري عن العملاء والموردين والأصناف والفواتير والصناديق' },
    ],
    icon: FileSearch,
  },

  // 4) الفريق والإدارة
  {
    id: 'employees',
    order: 10,
    section: 'management',
    nameAr: 'الموظفون',
    nameEn: 'Employees',
    shortDescAr: 'قائمة الموظفين والمستخدمين والصلاحيات والأهداف',
    shortDescEn: 'Employees, Users, Permissions & Targets',
    accentTone: 'teal',
    defaultScreen: 'ORV-079',
    screenCodes: ['ORV-079', 'ORV-080', 'ORV-081', 'ORV-082', 'ORV-083', 'ORV-084', 'ORV-109'],
    subItems: [
      { code: 'ORV-079', labelAr: 'قائمة الموظفين', labelEn: 'Employees List', descAr: 'ملفات الموظفين والفروع والرواتب' },
      { code: 'ORV-080', labelAr: 'المستخدمون والصلاحيات', labelEn: 'Users & Permissions', descAr: 'إضافة المستخدمين وتحديد صلاحياتهم' },
      { code: 'ORV-109', labelAr: 'الأهداف', labelEn: 'Targets', descAr: 'أهداف المندوبين والعمولات والأداء' },
    ],
    icon: Users,
  },
  {
    id: 'settings',
    order: 12,
    section: 'management',
    nameAr: 'الإعدادات',
    nameEn: 'Settings',
    shortDescAr: 'إعدادات المنشأة والضرائب والطباعة والمزامنة',
    shortDescEn: 'Store, Tax & Printer Settings',
    accentTone: 'neutral',
    defaultScreen: 'ORV-110',
    screenCodes: [
      'ORV-110',
      'ORV-111', 'ORV-112', 'ORV-113', 'ORV-114',
      'ORV-143', 'ORV-144', 'ORV-115', 'ORV-116',
      'ORV-117', 'ORV-118', 'ORV-119', 'ORV-145', 'ORV-120',
      'ORV-134', 'ORV-135', 'ORV-136', 'ORV-137',
      'ORV-141', 'ORV-146',
    ],
    subItems: [
      { code: 'ORV-110', labelAr: 'الإعدادات العامة', labelEn: 'General Settings', descAr: 'بيانات المنشأة والحساب البنكي وقواعد البيع' },
      { code: 'ORV-111', labelAr: 'المنشأة والفروع', labelEn: 'Branches & Warehouses', descAr: 'إدارة بيانات المنشأة وفروعها' },
      { code: 'ORV-112', labelAr: 'إعدادات الضرائب', labelEn: 'Tax Settings', descAr: 'تفعيل ونسبة الضريبة والرقم الضريبي' },
      { code: 'ORV-113', labelAr: 'العملات وأسعار الصرف', labelEn: 'Currencies & Exchange Rates', descAr: 'العملة الأساسية وأسعار الصرف' },
      { code: 'ORV-114', labelAr: 'ترقيم المستندات', labelEn: 'Document Numbering', descAr: 'ضبط بادئات وتسلسل كل مستند' },
      { code: 'ORV-144', labelAr: 'الطباعة', labelEn: 'Printing', descAr: 'إعدادات الطابعة وقوالب 58/80/A4' },
      { code: 'ORV-117', labelAr: 'النسخ الاحتياطي', labelEn: 'Backup', descAr: 'إنشاء نسخ محلية واستعادتها' },
      { code: 'ORV-119', labelAr: 'العمل بدون إنترنت', labelEn: 'Offline Mode', descAr: 'طابور العمليات وحل التعارضات' },
      { code: 'ORV-120', labelAr: 'الحساب والخصوصية واللغة', labelEn: 'Account, Language & Theme', descAr: 'اللغة والمظهر وكلمة المرور والقفل' },
      { code: 'ORV-146', labelAr: 'المساعدة والخصوصية وعن التطبيق', labelEn: 'Help, Privacy & About', descAr: 'دليل التشغيل والخصوصية والتحديث' },
    ],
    icon: Settings,
  },
];

export function getModuleForScreen(code: string): MainMenuModuleDef {
  return ORVEX_MENU_MODULES.find((m) => m.screenCodes.includes(code)) || ORVEX_MENU_MODULES[0];
}

export const ADD_OR_VIEW_SCREENS = new Set<string>([
  'ORV-013',
  'ORV-023',
  'ORV-026',
  'ORV-034',
  'ORV-037',
  'ORV-043',
  'ORV-068',
  'ORV-089',
]);

export function canOpenScreen(
  code: string,
  canFn: (screenCode: string, action?: 'view' | 'add' | 'edit' | 'delete' | 'approve' | 'post' | 'void' | 'export') => boolean,
): boolean {
  if (ADD_OR_VIEW_SCREENS.has(code)) {
    return canFn(code, 'add') || canFn(code, 'view');
  }
  return canFn(code, 'view');
}

export function getPermittedParentScreen(
  code: string,
  canFn: (screenCode: string, action?: 'view' | 'add' | 'edit' | 'delete' | 'approve' | 'post' | 'void' | 'export') => boolean,
): string | null {
  if (code !== 'ORV-007') {
    const mod = getModuleForScreen(code);
    if (mod.defaultScreen !== code && canOpenScreen(mod.defaultScreen, canFn)) {
      return mod.defaultScreen;
    }
    const sibling = mod.screenCodes.find((c) => c !== code && canOpenScreen(c, canFn));
    if (sibling) return sibling;
  }
  if (code !== 'ORV-007' && canOpenScreen('ORV-007', canFn)) {
    return 'ORV-007';
  }
  return getFirstPermittedScreen(canFn, code);
}

export function getFirstPermittedScreen(
  canFn: (screenCode: string, action?: 'view' | 'add' | 'edit' | 'delete' | 'approve' | 'post' | 'void' | 'export') => boolean,
  excludeCode?: string,
): string | null {
  for (const mod of ORVEX_MENU_MODULES) {
    if (mod.defaultScreen !== excludeCode && canOpenScreen(mod.defaultScreen, canFn)) {
      return mod.defaultScreen;
    }
    for (const c of mod.screenCodes) {
      if (c !== excludeCode && canOpenScreen(c, canFn)) return c;
    }
  }
  return null;
}

export function getScreenDisplayName(code: string, lang: 'ar' | 'en'): string {
  const unified = UNIFIED_SCREEN_TITLES[code];
  if (unified) return lang === 'ar' ? unified.ar : unified.en;
  const sc = SCREENS.find((s) => s.code === code);
  if (!sc) return code;
  return lang === 'ar' ? sc.nameAr : sc.nameEn;
}

export interface OrvexNavContextValue {
  screen: string;
  canGoBack: boolean;
  previousCode: string | null;
  previousTitle: string;
  activeModule: MainMenuModuleDef;
  isSubScreen: boolean;
  goBack: () => void;
  go: (code: string, param?: Record<string, string> | null) => void;
}

export const OrvexNavContext = createContext<OrvexNavContextValue | null>(null);

export function useOrvexNav(): OrvexNavContextValue | null {
  return useContext(OrvexNavContext);
}

/**
 * Preserves form inputs, search queries, and filters across screen transitions
 * and Back navigation when modules unmount/remount.
 */
export function useDraftState<T>(
  ctx: AppCtx,
  key: string,
  initialValue: T | (() => T),
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const cacheKey = `${ctx.user.tenantId}:${ctx.user.id}:${key}`;
  const initialRef = useRef(initialValue);

  const [state, setState] = useState<T>(() => {
    const store = ctx.draftStore.current;
    if (Object.prototype.hasOwnProperty.call(store, cacheKey)) {
      return store[cacheKey] as T;
    }
    const init =
      typeof initialRef.current === 'function'
        ? (initialRef.current as () => T)()
        : initialRef.current;
    store[cacheKey] = init;
    return init;
  });

  useEffect(() => {
    ctx.draftStore.current[cacheKey] = state;
  }, [ctx, cacheKey, state]);

  return [state, setState];
}
