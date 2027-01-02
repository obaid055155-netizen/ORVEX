import type { MutableRefObject } from 'react';
import type { Lang } from './i18n';
import type {
  CommissionTier,
  DashboardProjection,
  LeaveRow,
  OutboxItem,
  PermissionAction,
  RoleKey,
  TargetEvaluation,
  TargetRevisionRow,
  TenantSettings,
  UserSession,
} from '../shared/types';

export interface AccountRow {
  id: string;
  code: string;
  name_ar: string;
  name_en: string;
  type: string;
  balance: number;
}

export interface PartyRow {
  id: string;
  tenant_id: string;
  type: 'customer' | 'supplier';
  code?: string;
  entity_kind: string;
  name: string;
  shop_name: string;
  phone: string;
  alt_phone: string;
  email: string;
  address: string;
  city: string;
  lat: number | null;
  lng: number | null;
  credit_limit: number;
  group_name: string;
  opening: number;
  branch_id?: string | null;
  rep_id?: string | null;
  active: number;
  balance: number;
  created_at: string;
}

export interface ItemRow {
  id: string;
  tenant_id: string;
  name: string;
  sku: string;
  barcode: string;
  category_id: string;
  unit_id: string;
  unit_name: string;
  unit_factor: number;
  is_service: number;
  price: number;
  cost: number;
  min_stock: number;
  expiry_date?: string | null;
  tax_kind?: 'standard' | 'zero' | 'exempt' | string | null;
  tax_rate?: number | null;
  pack_name?: string | null;
  image_data?: string | null;
  active: number;
  stockQty: number;
  whQty: number;
  damagedQty: number;
  stockValue: number;
  whStocks?: Record<string, number>;
}

export interface DocRow {
  id: string;
  tenant_id: string;
  kind: string;
  code: string;
  date: string;
  due_date?: string | null;
  party_id: string | null;
  party_name: string | null;
  party_shop_name?: string | null;
  supplier_invoice_no?: string | null;
  rep_id: string | null;
  branch_id: string | null;
  warehouse_id?: string | null;
  cost_center_id: string | null;
  orig_doc_id: string | null;
  shift_id: string | null;
  account_id: string | null;
  to_account_id: string | null;
  custody_cash: number;
  pay_method: string;
  currency: string;
  exchange_rate: number;
  tax_mode: string;
  tax_rate: number;
  tax_kind: string;
  sub_total: number;
  discount_type?: 'amount' | 'percent' | null;
  discount_value?: number | null;
  discount_amount?: number | null;
  tax_amount: number;
  total: number;
  base_total: number;
  paid: number;
  remaining: number;
  cogs: number;
  source: string | null;
  expense_item: string | null;
  reason: string | null;
  memo: string | null;
  lines_json: string;
  status: string;
  order_status?: string | null;
  quote_status?: string | null;
  expires_at?: string | null;
  void_reason: string | null;
  created_at: string;
  posted_at: string | null;
}

export interface CustodySummaryRow {
  employee: { id: string; name: string; job: string; salary?: number; allowance?: number; phone?: string };
  repId: string;
  cash: number;
  goods: number;
  ar: number;
  reinforcements: number;
  collectedTotal: number;
  expenses: number;
  deliveries: number;
  owedToRep: number;
}

export interface OperationsBundle {
  users: Array<{
    id: string;
    name: string;
    email: string;
    phone: string;
    role_id: string;
    role_key: RoleKey;
    job_title?: string | null;
    job_description?: string | null;
    job_preset?: string | null;
    branch_id: string;
    rep_id: string | null;
    perms_json?: string | null;
    allowed_warehouses_json?: string | null;
    last_login_at?: string | null;
    is_independent?: number;
    active: number;
  }>;
  roles: Array<{ id: string; role_key: RoleKey; name_ar: string; name_en: string; perms_json: string }>;
  branches: Array<{ id: string; name: string; city: string; address: string }>;
  notifications: Array<{ id: string; kind: string; text: string; screen: string; read: number; at: string }>;
  employees?: Array<{ id: string; name: string; job: string; salary: number; allowance: number; phone: string; branch_id?: string | null; user_id?: string | null; active: number }>;
  attendance?: Array<{ id: string; employee_id: string; date: string; check_in: string; check_out: string | null; status: string }>;
  visits?: Array<{
    id: string;
    party_id: string;
    party_name: string;
    party_shop_name?: string | null;
    party_phone?: string | null;
    party_address?: string | null;
    party_city?: string | null;
    rep_id: string | null;
    date: string;
    time: string;
    status: string;
    result: string;
    notes: string;
    sort_order: number;
    lat: number | null;
    lng: number | null;
  }>;
  tasks?: Array<{ id: string; title: string; date: string; done: number; rep_id: string | null }>;
  assets?: Array<{ id: string; name: string; category: string; cost: number; life_years: number; method: string; accum: number; status: string; created_at: string }>;
  shifts?: Array<{ id: string; code: string; opening: number; expected: number; actual: number; diff: number; status: string; opened_at: string; closed_at: string | null }>;
  audit?: Array<{ id: string; action: string; entity: string; entity_id: string; before_json: string | null; after_json: string | null; reason: string | null; user_name: string; at: string }>;
  apikeys?: Array<{ id: string; name: string; key_prefix: string; scopes: string; role_scope?: string; active: number; created_at: string }>;
  rules?: Array<{ id: string; kind: string; channel: string; threshold: number; enabled: number }>;
  exchangeRates?: Array<{ id: string; currency: string; rate_to_base: number; updated_at: string }>;
  restricted?: boolean;
}

export interface TargetsBundle {
  targets: TargetEvaluation[];
  tiers: CommissionTier[];
  revisions: TargetRevisionRow[];
  leaves: LeaveRow[];
}

export interface DashboardData {
  roleKey: RoleKey;
  settings: TenantSettings;
  postedCount: number;
  unreadNotifs: Array<{ id: string; kind: string; text: string; screen: string; read: number; at: string }>;
  pendingApprovals?: number;
  custody?: CustodySummaryRow | null;
  chartDays?: Array<{ date: string; total: number }>;
  targetSummary?: { targets: TargetEvaluation[]; tiers: CommissionTier[] };
  tenants?: Array<{ id: string; name: string; kind: string; is_demo: number; created_at: string }>;
  metrics: Record<string, number | boolean>;
  roleProjection?: DashboardProjection;
}

export interface CashFlowStatementData {
  period?: { from: string | null; to: string | null };
  cashAtStart: number;
  operatingActivities: {
    netIncome: number;
    depreciation: number;
    arChange: number;
    apChange: number;
    inventoryChange: number;
    otherWorkingCapital?: number;
    netOperating: number;
  };
  investingActivities: { capex: number; netInvesting: number };
  financingActivities: { capital: number; retained: number; netFinancing: number };
  netCashFlow: number;
  cashAtEnd: number;
}

export interface PaginatedDocsResponse {
  docs: DocRow[];
  pagination?: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  summary?: {
    postedTotal: number;
    postedCount: number;
    draftsCount: number;
    unpaidCount: number;
    voidCount: number;
  };
}

export interface ReportsSummaryData {
  filters: {
    from: string | null;
    to: string | null;
    partyId: string | null;
    employeeId: string | null;
    source: string | null;
    expenseItem: string | null;
    q: string | null;
  };
  counts: {
    totalDocs: number;
    postedDocs: number;
    salesCount: number;
    saleReturnsCount: number;
    purchasesCount: number;
    purchaseReturnsCount: number;
    receiptsCount: number;
    paymentsCount: number;
    expensesCount: number;
    openInvoicesCount: number;
  };
  totals: {
    salesTotal: number;
    salesPaid: number;
    salesRem: number;
    saleReturnsTotal: number;
    netSales: number;
    cogs: number;
    purchasesTotal: number;
    purchasesPaid: number;
    purchasesRem: number;
    purchaseReturnsTotal: number;
    netPurchases: number;
    receiptsTotal: number;
    paymentsTotal: number;
    expensesTotal: number;
    expensesBySource: { custody: number; personal: number; rep_paid: number; cashbox: number };
    payrollTotal: number;
    repSalesTotal: number;
    periodPostedResult: number;
  };
  expensesByItem: Array<{ label: string; count: number; total: number }>;
}

export interface AccountingOverview {
  accounts: AccountRow[];
  journals: Array<{ id: string; doc_id: string; doc_kind: string; doc_code: string; doc_status?: string | null; cost_center_id?: string | null; date: string; memo: string; lines_json: string; debit: number; credit: number; reversal_of: string | null; posted_at: string }>;
  trialBalance: { rows: Array<{ code: string; nameAr: string; nameEn: string; type: string; debit: number; credit: number; drBal: number; crBal: number }>; totalDr: number; totalCr: number; balanced: boolean; diff: number };
  incomeStatement: { sales: number; returns: number; otherRevenue?: number; netSales: number; cogs: number; grossProfit: number; opex: number; depreciation: number; payroll: number; adjustments: number; otherOpex?: number; profit: number };
  fiscalYearRange?: { from: string; to: string; startMmDd: string; endMmDd: string };
  fiscalIncomeStatement?: { sales: number; returns: number; otherRevenue?: number; netSales: number; cogs: number; grossProfit: number; opex: number; depreciation: number; payroll: number; adjustments: number; otherOpex?: number; profit: number };
  balanceSheet: Record<string, number>;
  cashFlow?: CashFlowStatementData;
  fiscalCashFlow?: CashFlowStatementData;
  closedPeriods: Array<{ id: string; period: string; status: string; reason: string; closed_at: string }>;
  costCenters: Array<{ id: string; name: string; code: string; active: number }>;
}

export type ThemeMode = 'light' | 'dark' | 'auto';

export interface AppCtx {
  user: UserSession;
  settings: TenantSettings;
  demoMode?: boolean;
  lang: Lang;
  dark: boolean;
  themeMode: ThemeMode;
  online: boolean;
  screen: string;
  screenParam: Record<string, string> | null;
  canGoBack: boolean;
  previousScreen: string | null;
  draftStore: MutableRefObject<Record<string, unknown>>;
  outbox: OutboxItem[];
  dashboard: DashboardData | null;
  parties: PartyRow[];
  items: ItemRow[];
  categories: Array<{ id: string; name: string }>;
  units: Array<{ id: string; name: string; factor: number }>;
  warehouses: Array<{ id: string; name: string; kind: string; branch_id?: string | null }>;
  docs: DocRow[];
  custodyList: CustodySummaryRow[];
  approvals: Array<{ id: string; kind: string; summary: string; amount: number; requested_by_name: string; status: string; reviewed_by: string | null; review_reason: string | null; created_at: string }>;
  accounting: AccountingOverview | null;
  ops: OperationsBundle | null;
  opsError?: string;
  canViewCost?: boolean;
  targetsBundle: TargetsBundle | null;
  setLang: (l: Lang) => void;
  setDark: (d: boolean) => void;
  setThemeMode: (mode: ThemeMode) => void;
  go: (screenCode: string, param?: Record<string, string> | null) => void;
  goBack: () => void;
  can: (screenCode: string, action?: PermissionAction) => boolean;
  notify: (msg: string, tone?: 'ok' | 'err' | 'warn') => void;
  refreshAll: () => Promise<void>;
  postDoc: (payload: Record<string, unknown>, label?: string) => Promise<Record<string, unknown>>;
  saveDraft: (payload: Record<string, unknown>, draftId?: string) => Promise<Record<string, unknown>>;
  deleteDraft: (docId: string) => Promise<void>;
  runSync: () => Promise<void>;
  switchAccount: (email: string, password: string) => Promise<void>;
  resetDemo: () => Promise<void>;
  lockApp: () => void;
  logout: () => Promise<void>;
}
