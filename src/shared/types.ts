export type RoleKey =
  | 'owner'
  | 'supervisor'
  | 'accountant'
  | 'sales'
  | 'stock'
  | 'platform';

export type LegacyRoleKey =
  | 'branch_manager'
  | 'finance_manager'
  | 'auditor'
  | 'procurement'
  | 'rep'
  | 'independent'
  | 'custom';

export type AnyRoleKey = RoleKey | LegacyRoleKey;

export type PermissionCapabilityId =
  | 'pos'
  | 'custody'
  | 'collections'
  | 'purchases'
  | 'approvals'
  | 'reports'
  | 'customers'
  | 'warehouses'
  | 'sales_ops'
  | 'expenses'
  | 'accounting'
  | 'edit_prices'
  | 'hr_admin';

export interface PermissionCapabilityMeta {
  id: PermissionCapabilityId;
  nameAr: string;
  nameEn: string;
  descAr: string;
  isFeatured?: boolean;
  grants: PermissionMap;
}

export type PermissionAction =
  | 'view'
  | 'add'
  | 'edit'
  | 'delete'
  | 'approve'
  | 'post'
  | 'void'
  | 'export';

export type PermissionMap = Record<string, PermissionAction[] | ['*']>;

export interface RoleCatalogMeta {
  key: RoleKey;
  order: number;
  nameAr: string;
  nameEn: string;
  taglineAr: string;
  descAr: string;
  tone: 'indigo' | 'emerald' | 'amber' | 'slate';
  isCore?: boolean;
  isPlatform?: boolean;
  isSolo?: boolean;
  allowedAr: string[];
  restrictedAr: string[];
}

export interface PermissionModuleGroup {
  id: string;
  nameAr: string;
  nameEn: string;
  screens: string[];
}

export type ScreenType =
  | 'auth'
  | 'wizard'
  | 'dash'
  | 'list'
  | 'form'
  | 'doc'
  | 'pay'
  | 'statement'
  | 'tabs'
  | 'approvals'
  | 'matrix'
  | 'hub'
  | 'ledger'
  | 'chart'
  | 'route'
  | 'settings';

export interface ScreenMeta {
  id: number;
  code: string;
  group: string;
  nameAr: string;
  nameEn: string;
  type: ScreenType;
  goalAr: string;
  itemsAr: string;
  buttonsAr: string;
  permsAr: string;
  origin: 'approved' | 'extended';
}

export interface GroupMeta {
  id: string;
  letter: string;
  nameAr: string;
  nameEn: string;
  descAr: string;
}

export interface UserSession {
  id: string;
  tenantId: string;
  isDemo?: boolean;
  isIndependent?: boolean;
  hasCustomPerms?: boolean;
  name: string;
  email: string;
  phone?: string;
  roleId: string;
  roleKey: RoleKey;
  roleName: string;
  jobTitle?: string;
  jobDescription?: string;
  jobPreset?: string;
  branchId?: string | null;
  repId?: string | null;
  allowedWarehouses?: string[];
  mustChangePassword?: boolean;
  twoFactorEnabled?: boolean;
  perms: PermissionMap;
}

export type TargetPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';
export type TargetMetric = 'sales_amount' | 'collection_amount' | 'invoice_count' | 'customer_count' | 'item_qty';
export type TargetScope = 'rep' | 'team' | 'branch';
export type TargetReturnPolicy = 'net_ex_tax' | 'gross_with_tax' | 'gross_ex_tax';

export interface TargetPolicySettings {
  includeTax: boolean;
  deductReturns: boolean;
  commissionOn: 'sales' | 'collection';
  overAchieveBonusPct: number;
}

export interface TenantSettings {
  name: string;
  commercialName?: string;
  activityDescription?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  logoDataUrl?: string;
  activityTemplate: 'retail' | 'distribution' | 'services' | 'enterprise';
  operationMode?: 'solo' | 'team';
  country: string;
  currency: string;
  tz: string;
  lang: 'ar' | 'en';
  dateFormat?: 'YYYY/MM/DD' | 'DD/MM/YYYY' | 'YYYY-MM-DD';
  timeFormat?: '24h' | '12h';
  decimalPrecision?: 0 | 2 | 3;
  appLockTimeoutMin?: number;
  defaultBranchId?: string;
  defaultWarehouseId?: string;
  fiscalYearStart?: string;
  fiscalYearEnd?: string;
  defaultSalesAccountCode?: string;
  defaultPurchaseAccountCode?: string;
  defaultCashAccountCode?: string;
  taxEnabled: boolean;
  taxRate: number;
  taxMode: 'exclusive' | 'inclusive';
  taxNo: string;
  extraTaxEnabled?: boolean;
  extraTaxName?: string;
  extraTaxRate?: number;
  paper: 'a4' | '80' | '58';
  footer: string;
  voucherFooter?: string;
  printNotes?: string;
  printShowTaxNo?: boolean;
  printShowDiscount?: boolean;
  printShowBarcode?: boolean;
  printShowQr?: boolean;
  allowAdvanceCredit: boolean;
  allowNegativeStock?: boolean;
  creditLimitMode?: 'block' | 'warn';
  maxDiscountPct?: number;
  defaultSalePayMethod?: 'cash' | 'credit' | 'bank' | 'partial';
  defaultPurchasePayMethod?: 'cash' | 'credit' | 'bank' | 'partial';
  requireOrderReceiving?: boolean;
  autoUpdateCostOnPurchase?: boolean;
  defaultMinStock?: number;
  trackExpiryDates?: boolean;
  valuationMethod?: 'weighted_avg' | 'fifo';
  customerCodePrefix?: string;
  supplierCodePrefix?: string;
  defaultPaymentTermsDays?: number;
  defaultCreditLimit?: number;
  requirePartyPhone?: boolean;
  makerCheckerEnabled: boolean;
  allowRepExpenseFromCustody?: boolean;
  commissionPolicy: 'net' | 'gross';
  monthlyGoal: number;
  commissionRate: number;
  workDays?: number[];
  holidays?: string[];
  targetPolicy?: TargetPolicySettings;
  crNo?: string;
  bankName?: string;
  bankAccountName?: string;
  bankAccountNo?: string;
  bankIban?: string;
  currencySubunit?: string;
  stampDataUrl?: string;
  logoSize?: 'original' | 'small' | 'medium' | 'large';
  lockPriceOnSale?: boolean;
  hidePriceOnSale?: boolean;
  showCostOnSale?: boolean;
  preventBelowCost?: boolean;
  showDateOnSale?: boolean;
  showInvoiceNoOnSale?: boolean;
  autoFillPaidAmount?: boolean;
  allowCreditTopUpFromInvoice?: boolean;
  showStockInSearch?: boolean;
  onlyInStockInSearch?: boolean;
  fastSaleEnabled?: boolean;
  adjustTotalAffectsQty?: boolean;
  showProfitBeforeSave?: boolean;
  openStockVouchers?: boolean;
  autoUpdateSmallerUnitsBuy?: boolean;
  autoUpdateSmallerUnitsSale?: boolean;
  showItemImageOnSale?: boolean;
  itemImageThumbSize?: 32 | 48 | 64;
  productGridColumns?: 2 | 3 | 4;
  showCurrencyConverterOnPay?: boolean;
  allowDuplicateLines?: boolean;
  warnLowStock?: boolean;
  blockOutOfStock?: boolean;
  expiryAlertMonths?: number;
  minStockAlertQty?: number;
  showHelpMessages?: boolean;
  muteSounds?: boolean;
  biometricLock?: boolean;
  appPinLock?: string;
  docPrefixes?: Record<string, string>;
  printerSettings?: PrinterSettingsConfig;
  subscription: {
    plan: 'trial' | 'monthly' | 'yearly';
    limit: number;
    status: 'active' | 'expired';
  };
}

export interface PrinterSettingsConfig {
  connectionType: 'browser' | 'bluetooth' | 'network';
  printerName: string;
  printerIp?: string;
  printerPort?: number;
  paperWidth: '58' | '80' | 'a4';
  copies: number;
  autoPrintAfterSave: boolean;
  cutPaper: boolean;
  openDrawer: boolean;
}

export interface DigitalWalletRecord {
  id: string;
  name: string;
  provider: string;
  accountCode: string;
  accountNo: string;
  feePct: number;
  active: boolean;
}

export interface CommissionTier {
  id: string;
  name: string;
  minPct: number;
  maxPct: number;
  ratePct: number;
  bonusFixed: number;
  bonusRatePct: number;
  active: boolean;
}

export interface TargetEvaluation {
  id: string;
  scopeType: TargetScope;
  repId: string | null;
  repName: string;
  branchId: string | null;
  periodType: TargetPeriod;
  metricType: TargetMetric;
  periodKey: string;
  startDate: string;
  endDate: string;
  targetValue: number;
  achievedValue: number;
  returnsDeducted: number;
  remainingValue: number;
  surplusValue: number;
  completionPct: number;
  totalWorkingDays: number;
  elapsedWorkingDays: number;
  remainingWorkingDays: number;
  repLeaveDays: number;
  requiredDaily: number;
  actualDailyAvg: number;
  paceStatus: 'ahead' | 'on_track' | 'behind';
  forecastValue: number;
  commissionRate: number;
  matchedTierName: string;
  baseCommission: number;
  overAchieveBonus: number;
  totalCommission: number;
  returnPolicy: TargetReturnPolicy;
  notes: string;
}

export interface TargetRevisionRow {
  id: string;
  targetId: string;
  oldValue: number;
  newValue: number;
  oldCommissionRate: number;
  newCommissionRate: number;
  reason: string;
  changedBy: string;
  changedAt: string;
}

export interface LeaveRow {
  id: string;
  employeeId: string;
  employeeName?: string;
  startDate: string;
  endDate: string;
  kind: string;
  approved: number;
  notes: string;
  createdAt: string;
}

export interface Party {
  id: string;
  tenantId: string;
  type: 'customer' | 'supplier';
  entityKind?: 'external' | 'owner_entity';
  name: string;
  shopName?: string;
  phone?: string;
  altPhone?: string;
  email?: string;
  address?: string;
  city?: string;
  lat?: number | null;
  lng?: number | null;
  creditLimit: number;
  groupName?: string;
  opening: number;
  active: boolean;
  createdAt: string;
}

export interface Item {
  id: string;
  tenantId: string;
  name: string;
  sku?: string;
  barcode?: string;
  categoryId?: string;
  unitId?: string;
  unitName?: string;
  unitFactor: number;
  isService: boolean;
  price: number;
  cost: number;
  minStock: number;
  expiryDate?: string;
  active: boolean;
}

export interface DocLine {
  itemId: string;
  itemName?: string;
  qty?: number;
  unitFactor?: number;
  unitName?: string;
  price?: number;
  cost?: number;
  discount?: number;
  loc?: string;
  condition?: 'good' | 'damaged';
  systemQty?: number;
  countedQty?: number;
  reason?: string;
}

export interface OutboxItem {
  id: string;
  tenantId: string;
  userId?: string;
  legacyApproved?: boolean;
  endpoint: string;
  method: 'POST' | 'PUT' | 'DELETE';
  payload: Record<string, unknown>;
  label: string;
  status: 'pending' | 'sent' | 'conflict';
  tries: number;
  lastError?: string;
  createdAt: string;
}

export type DashboardSectionId =
  | 'daily_summary'
  | 'core_modules'
  | 'secondary_modules'
  | 'tasks_alerts'
  | 'liquidity_summary'
  | 'sales_chart'
  | 'targets_progress'
  | 'recent_activity'
  | 'trial_quota';

export interface DashboardRoleLayout {
  roleKey: RoleKey;
  hiddenSections: string[];
  sectionOrder: string[];
  updatedBy?: string;
  updatedAt?: string;
}

export interface DashboardKpiItem {
  key: string;
  label: string;
  value: string;
  sub?: string;
  tone: 'default' | 'indigo' | 'emerald' | 'amber' | 'rose';
  screen?: string;
}

export interface DashboardQuickAction {
  id: string;
  label: string;
  screen: string;
  tone?: 'primary' | 'secondary' | 'emerald';
}

export interface DashboardTaskItem {
  id: string;
  kind: 'draft' | 'approval' | 'low_stock' | 'visit' | 'overdue' | 'audit' | 'custody' | 'sync' | 'purchase' | 'period';
  title: string;
  detail: string;
  count?: number;
  severity: 'info' | 'warn' | 'danger';
  screen: string;
  param?: Record<string, string>;
}

export interface DashboardActivityItem {
  id: string;
  title: string;
  subtitle: string;
  at: string;
  amount?: number;
  currency?: string;
  screen: string;
  param?: Record<string, string>;
}

export interface DashboardProjection {
  roleKey: RoleKey;
  focusTitle: string;
  focusSubtitle: string;
  kpis: DashboardKpiItem[];
  quickActions: DashboardQuickAction[];
  tasks: DashboardTaskItem[];
  recentActivities: DashboardActivityItem[];
  moduleStats: Record<string, { metricLabel: string; metricValue: string; subLabel: string }>;
  chartConfig: {
    enabled: boolean;
    title: string;
    subtitle: string;
    points: Array<{ label: string; value: number }>;
  };
  showLiquidityStrip: boolean;
  showTargetsSection: boolean;
  adminLayout: DashboardRoleLayout;
}

export interface VersionSnapshotMeta {
  id: string;
  label: string;
  versionTag: string;
  notes: string;
  statsSummary: {
    parties: number;
    items: number;
    docs: number;
    journals: number;
    roles: number;
  };
  createdBy: string;
  createdAt: string;
}

export type RecurringFrequency = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';
export type RecurringTemplateKind = 'sale' | 'purchase' | 'expense';

export interface RecurringTemplateRow {
  id: string;
  tenant_id: string;
  title: string;
  kind: RecurringTemplateKind;
  frequency: RecurringFrequency;
  interval_days: number;
  next_run_date: string;
  end_date: string;
  last_run_date: string;
  last_doc_id: string;
  auto_post: number;
  branch_id: string | null;
  party_id: string | null;
  rep_id: string | null;
  pay_method: string;
  source: string;
  expense_item: string;
  amount: number;
  lines_json: string;
  memo: string;
  active: number;
  run_count: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}


