import type { ComponentType } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  BarChart2,
  Barcode,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  CheckCheck,
  ClipboardList,
  Clock,
  Coins,
  CreditCard,
  Database,
  Download,
  FileBarChart2,
  FilePlus2,
  FileSearch,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Hash,
  HelpCircle,
  Landmark,
  Layers,
  Lock,
  Package,
  Percent,
  Plus,
  Printer,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Route,
  Scale,
  ScanLine,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Target,
  TrendingUp,
  Truck,
  UserCheck,
  UserCog,
  Users,
  Wallet,
  Warehouse,
  WifiOff,
  Wrench,
} from 'lucide-react';

export type ModuleGroupId =
  | 'notifications'
  | 'sales'
  | 'purchases'
  | 'returns'
  | 'customers'
  | 'suppliers'
  | 'inventory'
  | 'custody'
  | 'expenses'
  | 'cashboxes'
  | 'accounting'
  | 'reports'
  | 'employees'
  | 'targets'
  | 'inquiries'
  | 'settings';

export type NavTone = 'pri' | 'emerald' | 'gold' | 'teal' | 'debt' | 'neutral';

export interface ModuleNavItem {
  code: string;
  labelAr: string;
  labelEn: string;
  descAr?: string;
  icon: ComponentType<{ className?: string }>;
  tone?: NavTone;
  /** Only check 'add' permission instead of 'view' when true */
  requireAdd?: boolean;
}

export interface ModuleNavGroup {
  id: string;
  labelAr: string;
  labelEn: string;
  items: ModuleNavItem[];
}

export interface ModuleNavConfig {
  id: ModuleGroupId;
  titleAr: string;
  titleEn: string;
  primaryGroupId: string;
  groups: ModuleNavGroup[];
}

export const MODULE_NAV_CONFIGS: Record<ModuleGroupId, ModuleNavConfig> = {
  inquiries: {
    id: 'inquiries',
    titleAr: 'قسم الاستعلامات السريع',
    titleEn: 'Quick Inquiries Center',
    primaryGroupId: 'inq-main',
    groups: [
      {
        id: 'inq-main',
        labelAr: 'أدوات الاستعلام الفوري',
        labelEn: 'Instant Lookup Tools',
        items: [
          { code: 'ORV-148', labelAr: 'الاستعلام الشامل', labelEn: 'Inquiries Hub', descAr: 'أرصدة، أسعار، فواتير، وصناديق', icon: FileSearch, tone: 'teal' },
          { code: 'ORV-142', labelAr: 'فحص السعر السريع', labelEn: 'Price Checker', descAr: 'السعر الصافي والشامل وتوفر المخزون', icon: Barcode, tone: 'pri' },
        ],
      },
    ],
  },
  notifications: {
    id: 'notifications',
    titleAr: 'التنبيهات والمتابعة السريعة',
    titleEn: 'Alerts & Quick Follow-up',
    primaryGroupId: 'notif-main',
    groups: [
      {
        id: 'notif-main',
        labelAr: 'مراكز التنبيه والمتابعة',
        labelEn: 'Alert & Action Centers',
        items: [
          { code: 'ORV-011', labelAr: 'التقويم والمهام', labelEn: 'Calendar & Tasks', descAr: 'المواعيد والمهام اليومية', icon: Calendar, tone: 'pri' },
          { code: 'ORV-027', labelAr: 'متأخرات العملاء', labelEn: 'Overdue Collections', descAr: 'الذمم المستحقة للتحصيل', icon: Clock, tone: 'debt' },
          { code: 'ORV-049', labelAr: 'تنبيهات إعادة الطلب', labelEn: 'Reorder Alerts', descAr: 'أصناف بلغت الحد الأدنى', icon: AlertTriangle, tone: 'gold' },
          { code: 'ORV-063', labelAr: 'اعتمادات العهدة', labelEn: 'Custody Approvals', descAr: 'طلبات بانتظار القرار', icon: CheckCheck, tone: 'teal' },
        ],
      },
    ],
  },

  sales: {
    id: 'sales',
    titleAr: 'المبيعات',
    titleEn: 'Sales',
    primaryGroupId: 'sales-core',
    groups: [
      {
        id: 'sales-core',
        labelAr: 'البيع السريع',
        labelEn: 'Quick Selling',
        items: [
          { code: 'ORV-013', labelAr: 'فاتورة بيع جديدة', labelEn: 'New Sale Invoice', descAr: 'بيع نقدي أو آجل أو عرض سعر', icon: FilePlus2, tone: 'emerald', requireAdd: true },
          { code: 'ORV-142', labelAr: 'فحص السعر السريع', labelEn: 'Quick Price Check', descAr: 'السعر وتوفر الصنف فوراً', icon: ScanLine, tone: 'teal' },
        ],
      },
      {
        id: 'sales-followup',
        labelAr: 'العملاء والتقارير',
        labelEn: 'Customers & Reports',
        items: [
          { code: 'ORV-022', labelAr: 'العملاء', labelEn: 'Customers & Invoices', descAr: 'بطاقات العملاء وفواتيرهم', icon: FileText, tone: 'pri' },
          { code: 'ORV-026', labelAr: 'سند قبض', labelEn: 'Receipt Voucher', descAr: 'قبض دفعة من عميل', icon: CreditCard, tone: 'emerald', requireAdd: true },
          { code: 'ORV-099', labelAr: 'تقرير المبيعات والمشتريات', labelEn: 'Sales Reports', descAr: 'ملخص المبيعات والفترات', icon: FileBarChart2, tone: 'gold' },
        ],
      },
    ],
  },

  purchases: {
    id: 'purchases',
    titleAr: 'أقسام المشتريات والتوريد',
    titleEn: 'Purchases Sections',
    primaryGroupId: 'purch-core',
    groups: [
      {
        id: 'purch-core',
        labelAr: 'فاتورة الشراء',
        labelEn: 'Purchase Entry',
        items: [
          { code: 'ORV-037', labelAr: 'فاتورة شراء جديدة', labelEn: 'New Purchase Bill', descAr: 'شراء نقدي أو تحويل أو آجل', icon: FilePlus2, tone: 'gold', requireAdd: true },
          { code: 'ORV-041', labelAr: 'طلبات الشراء', labelEn: 'Purchase Orders', descAr: 'متابعة الطلب حتى التحويل لفاتورة', icon: ClipboardList, tone: 'teal' },
          { code: 'ORV-038', labelAr: 'استلام البضاعة', labelEn: 'Receive Goods', descAr: 'تحميل بضاعة العهدة للمندوب', icon: Package, tone: 'emerald' },
        ],
      },
      {
        id: 'purch-adjust',
        labelAr: 'الموردون والسداد والتكلفة',
        labelEn: 'Suppliers, Payments & Cost',
        items: [
          { code: 'ORV-030', labelAr: 'الموردون', labelEn: 'Suppliers & Bills', descAr: 'بطاقات الموردين وكل فواتير الشراء', icon: Truck, tone: 'pri' },
          { code: 'ORV-034', labelAr: 'سند دفع', labelEn: 'Supplier Payment', descAr: 'سداد فاتورة أو دفعة', icon: CreditCard, tone: 'gold' },
          { code: 'ORV-040', labelAr: 'متوسط التكلفة', labelEn: 'Weighted Cost', descAr: 'احتساب التكلفة المرجحة', icon: Scale, tone: 'neutral' },
        ],
      },
    ],
  },

  returns: {
    id: 'returns',
    titleAr: 'أقسام المرتجعات',
    titleEn: 'Returns Sections',
    primaryGroupId: 'ret-core',
    groups: [
      {
        id: 'ret-core',
        labelAr: 'المرتجعات والتسويات',
        labelEn: 'Sales & Purchase Returns',
        items: [
          { code: 'ORV-021', labelAr: 'مرتجع المبيعات', labelEn: 'Sales Returns', descAr: 'مرتجع العملاء وصلاحية المخزون', icon: RotateCcw, tone: 'debt' },
          { code: 'ORV-039', labelAr: 'مرتجع المشتريات', labelEn: 'Purchase Returns', descAr: 'إرجاع أصناف للمورد وتعديل الرصيد', icon: RotateCcw, tone: 'gold' },
        ],
      },
    ],
  },

  customers: {
    id: 'customers',
    titleAr: 'العملاء',
    titleEn: 'Customers',
    primaryGroupId: 'cust-core',
    groups: [
      {
        id: 'cust-core',
        labelAr: 'العملاء وسندات القبض',
        labelEn: 'Customers & Receipts',
        items: [
          { code: 'ORV-022', labelAr: 'العملاء', labelEn: 'Customers', descAr: 'الأرصدة والبطاقات', icon: Users, tone: 'pri' },
          { code: 'ORV-026', labelAr: 'سند قبض', labelEn: 'Receipt Voucher', descAr: 'قبض دفعة من عميل', icon: FilePlus2, tone: 'emerald', requireAdd: true },
          { code: 'ORV-025', labelAr: 'كشف حساب', labelEn: 'Customer Statement', descAr: 'حركة مدين ودائن مفصلة', icon: FileText, tone: 'teal' },
        ],
      },
      {
        id: 'cust-control',
        labelAr: 'المزيد',
        labelEn: 'More',
        items: [
          { code: 'ORV-012', labelAr: 'كل الفواتير', labelEn: 'All Invoices', descAr: 'البحث برقم الفاتورة والتاريخ', icon: FileText, tone: 'pri' },
          { code: 'ORV-019', labelAr: 'كل العروض', labelEn: 'All Quotes', descAr: 'عروض الأسعار وتحويلها لفاتورة', icon: ClipboardList, tone: 'teal' },
          { code: 'ORV-100', labelAr: 'أعمار الديون', labelEn: 'Debt Aging', descAr: 'توزيع الديون حسب المدة', icon: BarChart2, tone: 'debt' },
          { code: 'ORV-028', labelAr: 'حدود الائتمان', labelEn: 'Groups & Limits', descAr: 'سقف الآجل وتصنيف العملاء', icon: Shield, tone: 'gold' },
          { code: 'ORV-029', labelAr: 'تخصيص الدفعات', labelEn: 'Allocate Payments', descAr: 'توزيع الدفعات على الفواتير', icon: ArrowLeftRight, tone: 'neutral' },
        ],
      },
    ],
  },

  suppliers: {
    id: 'suppliers',
    titleAr: 'الموردون',
    titleEn: 'Suppliers',
    primaryGroupId: 'sup-core',
    groups: [
      {
        id: 'sup-core',
        labelAr: 'الموردون وسندات الدفع',
        labelEn: 'Suppliers & Payments',
        items: [
          { code: 'ORV-030', labelAr: 'الموردون', labelEn: 'Suppliers', descAr: 'الأرصدة والبطاقات', icon: Truck, tone: 'pri' },
          { code: 'ORV-034', labelAr: 'سند دفع', labelEn: 'Supplier Payment', descAr: 'تسجيل دفعة وربطها', icon: CreditCard, tone: 'gold', requireAdd: true },
          { code: 'ORV-033', labelAr: 'كشف حساب', labelEn: 'Supplier Statement', descAr: 'الفواتير والسداد والرصيد', icon: FileText, tone: 'teal' },
          { code: 'ORV-035', labelAr: 'أعمار الديون', labelEn: 'Payables Aging', descAr: 'المتأخرات المستحقة للدفع', icon: Clock, tone: 'debt' },
        ],
      },
      {
        id: 'sup-related',
        labelAr: 'المزيد',
        labelEn: 'More',
        items: [
          { code: 'ORV-036', labelAr: 'كل فواتير الشراء', labelEn: 'All Purchase Bills', descAr: 'سجل فواتير الموردين والتاريخ', icon: ShoppingBag, tone: 'emerald' },
        ],
      },
    ],
  },

  inventory: {
    id: 'inventory',
    titleAr: 'أقسام المنتجات والمخزون والمستودعات',
    titleEn: 'Products, Inventory & Warehouses',
    primaryGroupId: 'inv-core',
    groups: [
      {
        id: 'inv-core',
        labelAr: 'الأصناف والأرصدة والحركة',
        labelEn: 'Products, Balances & Movements',
        items: [
          { code: 'ORV-042', labelAr: 'المنتجات والأرصدة', labelEn: 'Products & Stock', descAr: 'الكميات والأسعار والتكلفة', icon: Package, tone: 'pri' },
          { code: 'ORV-044', labelAr: 'حركة الصنف', labelEn: 'Stock Movements', descAr: 'سجل الدخول والخروج', icon: ArrowLeftRight, tone: 'teal' },
          { code: 'ORV-049', labelAr: 'تنبيهات إعادة الطلب', labelEn: 'Reorder Alerts', descAr: 'أصناف بلغت الحد الأدنى', icon: AlertTriangle, tone: 'debt' },
          { code: 'ORV-047', labelAr: 'الباركود والملصقات', labelEn: 'Barcodes & Labels', descAr: 'المسح والتوليد والطباعة', icon: Barcode, tone: 'neutral' },
          { code: 'ORV-142', labelAr: 'فحص السعر السريع', labelEn: 'Quick Price Check', descAr: 'السعر وتوفر الصنف فوراً', icon: ScanLine, tone: 'teal' },
        ],
      },
      {
        id: 'inv-warehouses',
        labelAr: 'المستودعات والتحويلات والتنظيم',
        labelEn: 'Warehouses & Transfers',
        items: [
          { code: 'ORV-046', labelAr: 'المخازن والمستودعات', labelEn: 'Warehouses', descAr: 'المستودعات وأرصدتها', icon: Warehouse, tone: 'emerald' },
          { code: 'ORV-048', labelAr: 'صرف وتحويل المخزون', labelEn: 'Transfers & Issue', descAr: 'نقل بين المستودعات', icon: ArrowLeftRight, tone: 'gold' },
          { code: 'ORV-050', labelAr: 'المحجوز والتالف', labelEn: 'Reserved & Damaged', descAr: 'عزل غير المتاح والمنتهي', icon: Archive, tone: 'debt' },
          { code: 'ORV-045', labelAr: 'التصنيفات والوحدات', labelEn: 'Categories & Units', descAr: 'الأقسام ووحدات القياس', icon: FolderTree, tone: 'teal' },
        ],
      },
      {
        id: 'inv-stocktake',
        labelAr: 'الجرد والتقييم والتقارير',
        labelEn: 'Stocktaking & Valuation',
        items: [
          { code: 'ORV-052', labelAr: 'محاضر الجرد', labelEn: 'Stocktake Records', descAr: 'إدارة الجرد الفعلي', icon: ClipboardList, tone: 'pri' },
          { code: 'ORV-055', labelAr: 'فروقات الجرد', labelEn: 'Stock Variances', descAr: 'العجز والزيادة وأسبابها', icon: Scale, tone: 'debt' },
          { code: 'ORV-051', labelAr: 'تقييم المخزون', labelEn: 'Valuation', descAr: 'القيمة بالتكلفة المرجحة', icon: TrendingUp, tone: 'emerald' },
          { code: 'ORV-102', labelAr: 'تقرير المخزون والجرد', labelEn: 'Inventory Report', descAr: 'ملخص وتصدير الأرصدة', icon: FileBarChart2, tone: 'gold' },
        ],
      },
    ],
  },

  custody: {
    id: 'custody',
    titleAr: 'أقسام إدارة العهد',
    titleEn: 'Custody Management Sections',
    primaryGroupId: 'cust-main',
    groups: [
      {
        id: 'cust-main',
        labelAr: 'العمليات الرئيسية للعهدة',
        labelEn: 'Core Custody Actions',
        items: [
          { code: 'ORV-058', labelAr: 'رصيد العهدة', labelEn: 'Custody Balance', descAr: 'النقد والبضاعة والمطابقة', icon: Wallet, tone: 'pri' },
          { code: 'ORV-066', labelAr: 'الإغلاق اليومي', labelEn: 'Daily Close', descAr: 'مطابقة النقد الفعلي', icon: Lock, tone: 'emerald' },
          { code: 'ORV-063', labelAr: 'اعتمادات العهدة', labelEn: 'Approvals Center', descAr: 'اعتماد أو رفض التسويات', icon: CheckCheck, tone: 'gold' },
          { code: 'ORV-065', labelAr: 'كشف حساب العهدة', labelEn: 'Custody Statement', descAr: 'الحركة الزمنية الكاملة', icon: FileText, tone: 'teal' },
        ],
      },
      {
        id: 'cust-linked',
        labelAr: 'المصروفات والسيولة والمتابعة',
        labelEn: 'Expenses, Cash & Routes',
        items: [
          { code: 'ORV-067', labelAr: 'سجل المصروفات', labelEn: 'Expenses', descAr: 'مصروفات العهدة والمنشأة', icon: ReceiptText, tone: 'debt' },
          { code: 'ORV-071', labelAr: 'الصندوق والبنوك', labelEn: 'Cash & Banks', descAr: 'أرصدة السيولة والتحويل', icon: Landmark, tone: 'emerald' },
          { code: 'ORV-106', labelAr: 'خطة السير والزيارات', labelEn: 'Routes & Visits', descAr: 'جدولة زيارات الميدان', icon: Route, tone: 'teal' },
          { code: 'ORV-101', labelAr: 'تقرير العهد والمصروفات', labelEn: 'Custody Report', descAr: 'ملخص الفترة والتصدير', icon: FileBarChart2, tone: 'gold' },
        ],
      },
    ],
  },

  expenses: {
    id: 'expenses',
    titleAr: 'أقسام المصروفات',
    titleEn: 'Expenses Sections',
    primaryGroupId: 'exp-main',
    groups: [
      {
        id: 'exp-main',
        labelAr: 'تسجيل وإدارة المصروفات',
        labelEn: 'Manage Expenses',
        items: [
          { code: 'ORV-067', labelAr: 'سجل المصروفات', labelEn: 'Expenses List', descAr: 'البحث والتصفية بالمصدر', icon: ReceiptText, tone: 'pri' },
          { code: 'ORV-068', labelAr: 'تسجيل مصروف جديد', labelEn: 'New Expense', descAr: 'صرف مباشر من صندوق أو عهدة', icon: Plus, tone: 'debt', requireAdd: true },
          { code: 'ORV-069', labelAr: 'بنود المصروفات', labelEn: 'Categories', descAr: 'تصنيف البنود والمراكز', icon: FolderTree, tone: 'teal' },
          { code: 'ORV-147', labelAr: 'المتكررة والمجدولة', labelEn: 'Recurring', descAr: 'تشغيل تلقائي شهري/أسبوعي', icon: RefreshCw, tone: 'gold' },
        ],
      },
      {
        id: 'exp-linked',
        labelAr: 'السيولة والتقارير المرتبطة',
        labelEn: 'Cash & Reports',
        items: [
          { code: 'ORV-071', labelAr: 'الصندوق والبنوك', labelEn: 'Cash & Banks', descAr: 'متابعة أرصدة الصرف', icon: Landmark, tone: 'emerald' },
          { code: 'ORV-101', labelAr: 'تقرير العهد والمصروفات', labelEn: 'Expenses Report', descAr: 'تحليل الصرف والتصدير', icon: FileBarChart2, tone: 'gold' },
        ],
      },
    ],
  },

  cashboxes: {
    id: 'cashboxes',
    titleAr: 'أقسام الصناديق والبنوك',
    titleEn: 'Cashboxes & Banks Sections',
    primaryGroupId: 'cash-main',
    groups: [
      {
        id: 'cash-main',
        labelAr: 'الأرصدة والتحويلات البنكية',
        labelEn: 'Balances & Transfers',
        items: [
          { code: 'ORV-071', labelAr: 'الصندوق والبنوك', labelEn: 'Cash & Banks', descAr: 'أرصدة السيولة الحالية', icon: Landmark, tone: 'pri' },
          { code: 'ORV-075', labelAr: 'تحويل بين الحسابات', labelEn: 'Account Transfer', descAr: 'بين صندوق وبنك أو خزينة', icon: ArrowLeftRight, tone: 'emerald' },
          { code: 'ORV-076', labelAr: 'التسوية البنكية', labelEn: 'Bank Reconciliation', descAr: 'مطابقة كشف البنك', icon: Scale, tone: 'teal' },
          { code: 'ORV-066', labelAr: 'الإغلاق اليومي', labelEn: 'Daily Close', descAr: 'مطابقة النقد الفعلي', icon: Lock, tone: 'gold' },
        ],
      },
      {
        id: 'cash-linked',
        labelAr: 'التدفقات والعهد المرتبطة',
        labelEn: 'Flows & Custody',
        items: [
          { code: 'ORV-095', labelAr: 'التدفقات النقدية', labelEn: 'Cash Flow', descAr: 'الداخل والخارج للفترة', icon: TrendingUp, tone: 'emerald' },
          { code: 'ORV-058', labelAr: 'رصيد العهدة', labelEn: 'Custody Balance', descAr: 'أرصدة عهد المندوبين', icon: Wallet, tone: 'gold' },
        ],
      },
    ],
  },

  accounting: {
    id: 'accounting',
    titleAr: 'أقسام المحاسبة والدفاتر',
    titleEn: 'Accounting Sections',
    primaryGroupId: 'acc-statements',
    groups: [
      {
        id: 'acc-statements',
        labelAr: 'القوائم والتقارير المالية',
        labelEn: 'Financial Statements',
        items: [
          { code: 'ORV-092', labelAr: 'ميزان المراجعة', labelEn: 'Trial Balance', descAr: 'المدين والدائن والتوازن', icon: Scale, tone: 'emerald' },
          { code: 'ORV-093', labelAr: 'قائمة الدخل', labelEn: 'Income Statement', descAr: 'الإيرادات وصافي الربح', icon: TrendingUp, tone: 'pri' },
          { code: 'ORV-094', labelAr: 'المركز المالي والضريبة', labelEn: 'Balance Sheet & Tax', descAr: 'الأصول والالتزامات والضريبة', icon: Landmark, tone: 'teal' },
          { code: 'ORV-095', labelAr: 'التدفقات النقدية', labelEn: 'Cash Flow', descAr: 'السيولة الداخلة والخارجة', icon: Wallet, tone: 'gold' },
        ],
      },
      {
        id: 'acc-books',
        labelAr: 'دليل الحسابات والدفاتر والقيود',
        labelEn: 'Accounts, Journals & Ledger',
        items: [
          { code: 'ORV-088', labelAr: 'دليل الحسابات', labelEn: 'Chart of Accounts', descAr: 'شجرة الحسابات والأرصدة', icon: Layers, tone: 'pri' },
          { code: 'ORV-090', labelAr: 'دفتر اليومية', labelEn: 'General Journal', descAr: 'كل القيود المرحّلة زمنياً', icon: ClipboardList, tone: 'teal' },
          { code: 'ORV-091', labelAr: 'دفتر الأستاذ العام', labelEn: 'General Ledger', descAr: 'حركة كل حساب متراكمة', icon: BookOpen, tone: 'emerald' },
          { code: 'ORV-089', labelAr: 'قيد يدوي جديد', labelEn: 'Manual Entry', descAr: 'مدين = دائن متوازن', icon: Plus, tone: 'gold', requireAdd: true },
        ],
      },
      {
        id: 'acc-closing',
        labelAr: 'الأصول والذمم والإقفال',
        labelEn: 'Assets, Aging & Closing',
        items: [
          { code: 'ORV-100', labelAr: 'أعمار الديون', labelEn: 'Debt Aging', descAr: 'الذمم والمتأخرات', icon: Clock, tone: 'debt' },
          { code: 'ORV-126', labelAr: 'الأصول الثابتة', labelEn: 'Fixed Assets', descAr: 'القيمة الدفترية والإهلاك', icon: Building2, tone: 'neutral' },
          { code: 'ORV-097', labelAr: 'إقفال الفترات', labelEn: 'Period Closing', descAr: 'ترحيل وإقفال الفترة', icon: Lock, tone: 'debt' },
        ],
      },
    ],
  },

  reports: {
    id: 'reports',
    titleAr: 'أقسام التقارير والتحليلات',
    titleEn: 'Reports & Analytics Sections',
    primaryGroupId: 'rep-finance',
    groups: [
      {
        id: 'rep-finance',
        labelAr: 'تقارير المبيعات والأرباح والديون',
        labelEn: 'Sales, Profit & Debt Reports',
        items: [
          { code: 'ORV-099', labelAr: 'تقرير المبيعات والمشتريات', labelEn: 'Sales & Purchases', descAr: 'الحركة حسب الفترة والمندوب', icon: ShoppingCart, tone: 'pri' },
          { code: 'ORV-104', labelAr: 'الأرباح والتسويات', labelEn: 'Profit & Adjustments', descAr: 'صافي الربح والمرتجعات', icon: TrendingUp, tone: 'emerald' },
          { code: 'ORV-100', labelAr: 'أعمار الديون', labelEn: 'Debt Aging', descAr: 'المحصل والمتأخر والآجل', icon: Clock, tone: 'debt' },
          { code: 'ORV-103', labelAr: 'تقرير الأهداف الشهري', labelEn: 'Targets Report', descAr: 'أداء الفريق للفترة', icon: Target, tone: 'gold' },
        ],
      },
      {
        id: 'rep-ops',
        labelAr: 'المخزون والعهد والتصدير',
        labelEn: 'Inventory, Custody & Export',
        items: [
          { code: 'ORV-102', labelAr: 'تقرير المخزون والجرد', labelEn: 'Inventory & Stocktake', descAr: 'الأرصدة والقيم والفروقات', icon: Package, tone: 'teal' },
          { code: 'ORV-101', labelAr: 'تقرير العهد والمصروفات', labelEn: 'Custody & Expenses', descAr: 'المصروفات والتسليمات', icon: ReceiptText, tone: 'gold' },
          { code: 'ORV-105', labelAr: 'التصدير والمشاركة', labelEn: 'Export & Share', descAr: 'PDF أو Excel أو CSV', icon: Download, tone: 'pri' },
        ],
      },
    ],
  },

  employees: {
    id: 'employees',
    titleAr: 'أقسام الموظفين وفريق العمل',
    titleEn: 'Employees & Team Sections',
    primaryGroupId: 'emp-core',
    groups: [
      {
        id: 'emp-core',
        labelAr: 'إدارة الفريق والرواتب',
        labelEn: 'Team & Payroll',
        items: [
          { code: 'ORV-079', labelAr: 'دليل الموظفين', labelEn: 'Employees Directory', descAr: 'ملفات الموظفين والفروع', icon: Users, tone: 'pri' },
          { code: 'ORV-080', labelAr: 'حسابات العمال', labelEn: 'Worker Accounts', descAr: 'إضافة عامل وصلاحياته', icon: UserCog, tone: 'emerald' },
          { code: 'ORV-083', labelAr: 'الحضور والانصراف', labelEn: 'Attendance', descAr: 'متابعة الدوام اليومي', icon: UserCheck, tone: 'teal' },
          { code: 'ORV-084', labelAr: 'الرواتب والسلف', labelEn: 'Payroll & Advances', descAr: 'المسير والسلف والخصم', icon: Coins, tone: 'gold' },
        ],
      },
      {
        id: 'emp-governance',
        labelAr: 'الصلاحيات والرقابة والأهداف',
        labelEn: 'Permissions & Performance',
        items: [
          { code: 'ORV-082', labelAr: 'مصفوفة الصلاحيات', labelEn: 'Permissions Matrix', descAr: 'تخصيص الوصول للشاشات', icon: Shield, tone: 'neutral' },
          { code: 'ORV-077', labelAr: 'سجل حركة الشركة', labelEn: 'Company Activity', descAr: 'من نفّذ كل عملية', icon: Activity, tone: 'teal' },
          { code: 'ORV-109', labelAr: 'أهداف المبيعات والتحصيل', labelEn: 'Sales Rep Targets', descAr: 'الإنجاز والعمولات', icon: Target, tone: 'gold' },
        ],
      },
    ],
  },

  targets: {
    id: 'targets',
    titleAr: 'أقسام المندوبين والأهداف والعمولات',
    titleEn: 'Sales Reps, Targets & Commissions',
    primaryGroupId: 'tgt-core',
    groups: [
      {
        id: 'tgt-core',
        labelAr: 'الأهداف والترتيب والعمولات',
        labelEn: 'Targets, Ranking & Commissions',
        items: [
          { code: 'ORV-109', labelAr: 'أهداف المبيعات والتحصيل', labelEn: 'Sales Targets', descAr: 'الإنجاز والمتأخر والمتبقي', icon: Target, tone: 'pri' },
          { code: 'ORV-086', labelAr: 'مقارنة الأداء والترتيب', labelEn: 'Performance Ranking', descAr: 'ترتيب المندوبين والتوقع', icon: TrendingUp, tone: 'emerald' },
          { code: 'ORV-085', labelAr: 'شرائح العمولات', labelEn: 'Commission Tiers', descAr: 'حساب العمولات والمكافآت', icon: Percent, tone: 'gold' },
          { code: 'ORV-103', labelAr: 'تقرير الأهداف الشهري', labelEn: 'Targets Report', descAr: 'تقرير الفترة وتصديره', icon: FileSpreadsheet, tone: 'teal' },
        ],
      },
      {
        id: 'tgt-field',
        labelAr: 'العمل الميداني والفريق',
        labelEn: 'Field & Team',
        items: [
          { code: 'ORV-106', labelAr: 'خطة السير والزيارات', labelEn: 'Routes & Visits', descAr: 'جدولة ومتابعة الزيارات', icon: Route, tone: 'teal' },
          { code: 'ORV-011', labelAr: 'التقويم والمهام', labelEn: 'Calendar & Tasks', descAr: 'المواعيد والمهام اليومية', icon: Calendar, tone: 'pri' },
          { code: 'ORV-079', labelAr: 'دليل الموظفين', labelEn: 'Employees', descAr: 'ملفات المندوبين والفريق', icon: Users, tone: 'neutral' },
        ],
      },
    ],
  },

  settings: {
    id: 'settings',
    titleAr: 'الأقسام والإعدادات المتقدمة',
    titleEn: 'Advanced Organization Settings',
    primaryGroupId: 'set-org',
    groups: [
      {
        id: 'set-org',
        labelAr: 'المنشأة والضريبة والترقيم',
        labelEn: 'Organization, Tax & Numbering',
        items: [
          { code: 'ORV-111', labelAr: 'الفروع والمواقع', labelEn: 'Branches', descAr: 'بيانات المنشأة وفروعها', icon: Building2, tone: 'pri' },
          { code: 'ORV-112', labelAr: 'إعدادات الضرائب', labelEn: 'Tax Settings', descAr: 'النسبة والرقم الضريبي', icon: Percent, tone: 'emerald' },
          { code: 'ORV-113', labelAr: 'العملات وأسعار الصرف', labelEn: 'Currencies', descAr: 'العملة الأساسية والتحويل', icon: Coins, tone: 'gold' },
          { code: 'ORV-114', labelAr: 'ترقيم المستندات', labelEn: 'Numbering', descAr: 'بادئات وتسلسل الفواتير', icon: Hash, tone: 'teal' },
        ],
      },
      {
        id: 'set-ops',
        labelAr: 'الطباعة والنسخ والمزامنة',
        labelEn: 'Printing, Backup & Sync',
        items: [
          { code: 'ORV-144', labelAr: 'إعدادات الطابعة', labelEn: 'Printer Setup', descAr: 'الحرارية واختبار الطباعة', icon: Printer, tone: 'pri' },
          { code: 'ORV-115', labelAr: 'قوالب الطباعة', labelEn: 'Print Templates', descAr: 'مقاس 58/80/A4 والتذييل', icon: FileText, tone: 'teal' },
          { code: 'ORV-117', labelAr: 'النسخ الاحتياطي', labelEn: 'Backup & Restore', descAr: 'حفظ واستعادة البيانات', icon: Database, tone: 'emerald' },
          { code: 'ORV-119', labelAr: 'العمل دون إنترنت', labelEn: 'Offline & Sync', descAr: 'طابور المزامنة والتعارضات', icon: WifiOff, tone: 'gold' },
        ],
      },
      {
        id: 'set-team',
        labelAr: 'الفريق والحساب والدعم',
        labelEn: 'Team, Account & Support',
        items: [
          { code: 'ORV-080', labelAr: 'حسابات العمال', labelEn: 'Worker Accounts', descAr: 'إضافة عامل وصلاحياته', icon: UserCog, tone: 'emerald' },
          { code: 'ORV-120', labelAr: 'الحساب واللغة والمظهر', labelEn: 'Account & Theme', descAr: 'اللغة والوضع الداكن والقفل', icon: Lock, tone: 'pri' },
          { code: 'ORV-082', labelAr: 'مصفوفة الصلاحيات', labelEn: 'Permissions Matrix', descAr: 'ضبط صلاحيات الفريق', icon: Shield, tone: 'neutral' },
          { code: 'ORV-146', labelAr: 'المساعدة وعن التطبيق', labelEn: 'Help & About', descAr: 'دليل التشغيل والخصوصية', icon: HelpCircle, tone: 'teal' },
        ],
      },
      {
        id: 'set-platform',
        labelAr: 'أدوات المنصة المتقدمة',
        labelEn: 'Platform Tools',
        items: [
          { code: 'ORV-138', labelAr: 'النشر وAndroid', labelEn: 'Android / AAB', descAr: 'إعدادات التطبيق والنشر', icon: Smartphone, tone: 'neutral' },
          { code: 'ORV-139', labelAr: 'مختبر الاختبارات', labelEn: 'QA Test Lab', descAr: 'فحص المحاسبة والأمان', icon: Wrench, tone: 'neutral' },
        ],
      },
    ],
  },
};

export function getModuleGroupConfig(moduleId: ModuleGroupId): ModuleNavConfig {
  return MODULE_NAV_CONFIGS[moduleId];
}

export function getMenuModuleGroupId(menuModuleId: string): ModuleGroupId | null {
  switch (menuModuleId) {
    case 'sales':
    case 'purchases':
    case 'returns':
    case 'customers':
    case 'suppliers':
    case 'inventory':
    case 'custody':
    case 'expenses':
    case 'cashboxes':
    case 'accounting':
    case 'reports':
    case 'employees':
    case 'targets':
    case 'inquiries':
    case 'settings':
      return menuModuleId;
    default:
      return null;
  }
}

export function findGroupForScreen(moduleId: ModuleGroupId, screenCode: string): {
  group: ModuleNavGroup | null;
  item: ModuleNavItem | null;
} {
  const cfg = MODULE_NAV_CONFIGS[moduleId];
  for (const group of cfg.groups) {
    const item = group.items.find((i) => i.code === screenCode);
    if (item) return { group, item };
  }
  return { group: null, item: null };
}
