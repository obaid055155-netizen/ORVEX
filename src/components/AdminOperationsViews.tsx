import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Banknote,
  BarChart3,
  Briefcase,
  Building2,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Fingerprint,
  FlaskConical,
  Globe,
  Hash,
  KeyRound,
  Layers,
  LocateFixed,
  Lock,
  MapPin,
  Moon,
  Navigation,
  Package,
  Pencil,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sliders,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Target,
  Trash2,
  TrendingUp,
  Upload,
  UserCog,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch, getAuthToken, resolveApiUrl } from '../lib/api';
import { readLocalPinMeta, saveLocalPin } from '../lib/localPin';
import { saveBlobToDevice } from '../lib/nativeFiles';
import type { AppCtx } from '../lib/appTypes';
import { getEmployeesHubConfig } from '../lib/employeesHub';
import { downloadFile, exportRowsCSV, formatDateAr, formatInt, formatMoney, formatNum, getLocalToday, labelKind } from '../lib/i18n';
import { extractOutboxCreatedRefs, extractOutboxDepRefs, removeOutboxItem, updateOutboxItem } from '../lib/offline';
import { usePWAInstall } from '../lib/pwa';
import {
  ARAB_COUNTRIES,
  CURRENCIES,
  DEFAULT_ROLE_PERMS,
  PERMISSION_CAPABILITIES,
  PERMISSION_MODULES,
  ROLE_CATALOG,
  SCREEN_MAP,
  SCREENS,
  isCapabilityEnabled,
  isOwnerOnlyScreen,
  toggleCapabilityInPerms,
} from '../shared/catalog';
import {
  BACKUP_EXCEEDS_LIMIT_HEADER,
  BACKUP_SIZE_HEADER,
  RESTORE_MAX_BYTES,
  formatExportExceedsLimitWarning,
  getUtf8ByteLength,
} from '../shared/backupLimits';
import type { OutboxItem, PermissionAction, PermissionMap, RoleKey, VersionSnapshotMeta } from '../shared/types';
import { EncryptedBackupPanel } from './EncryptedBackupPanel';
import { ACTION_LABELS_AR, RolePermissionsPreviewModal } from './RolePermissionHelpers';
import { TeamWorkersCard } from './TeamWorkersCard';
import {
  BottomSheet,
  ConfirmSheet,
  OrvexLogo,
  PrintButton,
  ScreenHeader,
  SectionTabs,
  ToggleSwitch,
  btnDanger,
  btnEmerald,
  btnPrimary,
  btnSecondary,
  cardCls,
  inputCls,
  listGroupCls,
} from './UiPrimitives';

const ACTIONS: PermissionAction[] = ['view', 'add', 'edit', 'delete', 'approve', 'post', 'void', 'export'];
const WORKDAY_LABELS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const AUDIT_ACTION_LABELS_AR: Record<string, string> = {
  add: 'إضافة سجل',
  edit: 'تعديل سجل',
  delete: 'حذف سجل',
  add_user: 'إضافة عامل',
  edit_user: 'تعديل بيانات عامل',
  delete_user: 'حذف حساب عامل',
  toggle_user: 'تفعيل/تعطيل عامل',
  assign_role: 'تغيير دور عامل',
  update_user_perms: 'تحديث صلاحيات عامل',
  update_matrix: 'تحديث مصفوفة الصلاحيات',
  update_settings: 'تحديث إعدادات المنشأة',
  update_dashboard_layout: 'تحديث تخطيط لوحة التحكم',
  data_maintenance: 'فحص وصيانة البيانات',
  create_apikey: 'إنشاء مفتاح ربط',
  toggle_apikey: 'تفعيل/تعطيل مفتاح ربط',
  delete_apikey: 'حذف مفتاح ربط',
  edit_branch: 'تعديل فرع',
  reopen_period: 'إعادة فتح فترة مالية',
  bulk_import: 'استيراد بيانات جماعي',
  post_doc: 'ترحيل مستند',
  void_doc: 'إلغاء مستند',
  reverse_doc: 'عكس مستند',
  export_backup: 'تصدير نسخة احتياطية',
  backup_restore: 'استعادة نسخة احتياطية',
  create_snapshot: 'إنشاء نسخة مستقرة',
  restore_snapshot: 'استعادة نسخة مستقرة',
  delete_snapshot: 'حذف نسخة مستقرة',
  custody_settle: 'تسوية عهدة',
  daily_close: 'إغلاق يومي',
  bank_reconcile: 'تسوية بنكية',
  save_draft: 'حفظ مسودة',
  delete_draft: 'حذف مسودة',
  add_leave: 'تسجيل إجازة',
  create_target: 'إنشاء هدف بيعي',
  revise_target: 'تعديل هدف بيعي',
  archive_target: 'أرشفة هدف بيعي',
  update_commission_tiers: 'تحديث شرائح العمولة',
  auto_allocate: 'توزيع تلقائي للدفعات',
  reallocate_payment: 'إعادة تخصيص دفعة',
  password_change: 'تغيير كلمة المرور',
  password_reset: 'إعادة تعيين كلمة المرور',
  approval_approved: 'اعتماد طلب',
  approval_rejected: 'رفض طلب',
  platform_subscription_update: 'تحديث اشتراك المنشأة',
};

const AUDIT_ENTITY_LABELS_AR: Record<string, string> = {
  users: 'حسابات العمال',
  employees: 'سجلات الموظفين',
  roles: 'الأدوار والصلاحيات',
  tenants: 'إعدادات المنشأة',
  branches: 'الفروع',
  accounts: 'دليل الحسابات',
  parties: 'العملاء والموردون',
  items: 'الأصناف والمخزون',
  docs: 'المستندات والفواتير',
  journals: 'القيود اليومية',
  apikeys: 'مفاتيح الربط',
  closed_periods: 'الفترات المالية',
  dashboard_role_layouts: 'لوحة التحكم',
  version_snapshots: 'النسخ المستقرة',
  leaves: 'الإجازات',
  sales_targets: 'الأهداف البيعية',
  approvals: 'الاعتمادات',
  daily_closes: 'الإغلاقات اليومية',
  custody_settlements: 'تسويات العهد',
  bank_reconciliations: 'التسويات البنكية',
  system: 'النظام',
};

const labelAuditAction = (action: string): string => AUDIT_ACTION_LABELS_AR[action] || action;
const labelAuditEntity = (entity: string): string => AUDIT_ENTITY_LABELS_AR[entity] || entity;

interface CompanyActivityEntry {
  id: string;
  category: 'sales' | 'collections' | 'purchases' | 'expenses' | 'custody' | 'inventory' | 'accounting' | 'audit';
  title: string;
  subtitle: string;
  actor: string;
  rawDate: string;
  sortTs: number;
  dateStr: string;
  docStatus?: string;
  branchId?: string | null;
  amount?: number;
  currency?: string;
  targetScreen: string;
  detailNote?: string;
}

export function AdminOperationsViews({ ctx }: { ctx: AppCtx }) {
  const sc = ctx.screen;
  const curr = ctx.settings.currency || 'SAR';
  const pwa = usePWAInstall();

  // Activity & Audit search & filters (ORV-077..078)
  const [auditQ, setAuditQ] = useState('');
  const [activityCategory, setActivityCategory] = useState<
    'all' | 'sales' | 'collections' | 'purchases' | 'expenses' | 'custody' | 'inventory' | 'accounting' | 'audit'
  >('all');
  const [actFrom, setActFrom] = useState('');
  const [actTo, setActTo] = useState('');
  const [actBranch, setActBranch] = useState('');
  const [actActor, setActActor] = useState('');
  const [actLimit, setActLimit] = useState(40);
  const [actAdvOpen, setActAdvOpen] = useState(false);
  const [selectedActivity, setSelectedActivity] = useState<CompanyActivityEntry | null>(null);
  const [auditActionFilter, setAuditActionFilter] = useState<string>('all');
  const [auditEntityFilter, setAuditEntityFilter] = useState<string>('all');
  const [auditLimit, setAuditLimit] = useState(80);
  const [selectedAudit, setSelectedAudit] = useState<NonNullable<NonNullable<AppCtx['ops']>['audit']>[number] | null>(null);

  // HR & Users & Matrix (ORV-079..086)
  const [empName, setEmpName] = useState('');
  const [empJob, setEmpJob] = useState('');
  const [empPhone, setEmpPhone] = useState('');
  const [empSalary, setEmpSalary] = useState(4000);
  const [empAllowance, setEmpAllowance] = useState(0);
  const [empBranchId, setEmpBranchId] = useState('');
  const [empSearch, setEmpSearch] = useState('');
  const [empBranchFilter, setEmpBranchFilter] = useState('');
  const [empStatusFilter, setEmpStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [empToggleBusyId, setEmpToggleBusyId] = useState<string | null>(null);
  const [editingEmp, setEditingEmp] = useState<NonNullable<NonNullable<AppCtx['ops']>['employees']>[number] | null>(null);
  const [editEmpName, setEditEmpName] = useState('');
  const [editEmpJob, setEditEmpJob] = useState('');
  const [editEmpPhone, setEditEmpPhone] = useState('');
  const [editEmpSalary, setEditEmpSalary] = useState(0);
  const [editEmpAllowance, setEditEmpAllowance] = useState(0);
  const [editEmpBranchId, setEditEmpBranchId] = useState('');
  const [empSaving, setEmpSaving] = useState(false);
  const [addEmpOpen, setAddEmpOpen] = useState(false);
  const [empFilterOpen, setEmpFilterOpen] = useState(false);
  const [userFilterOpen, setUserFilterOpen] = useState(false);

  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPhone, setUPhone] = useState('');
  const [uPass, setUPass] = useState('User@1234');
  const [uRoleId, setURoleId] = useState('');
  const [uBranchId, setUBranchId] = useState('');
  const [uEmployeeId, setUEmployeeId] = useState('');
  const [uAllowedWh, setUAllowedWh] = useState<string[]>([]);
  const [uIsRep, setUIsRep] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [userBranchFilter, setUserBranchFilter] = useState('');
  const [userBusyId, setUserBusyId] = useState<string | null>(null);
  const [advancedUserOpen, setAdvancedUserOpen] = useState(false);
  const [addUserError, setAddUserError] = useState('');
  const [addUserBusy, setAddUserBusy] = useState(false);
  const [addUserShowPass, setAddUserShowPass] = useState(false);
  const [editingUserInfo, setEditingUserInfo] = useState<NonNullable<AppCtx['ops']>['users'][number] | null>(null);
  const [editUName, setEditUName] = useState('');
  const [editUEmail, setEditUEmail] = useState('');
  const [editUPhone, setEditUPhone] = useState('');
  const [editUPass, setEditUPass] = useState('');
  const [editUEmpId, setEditUEmpId] = useState('');
  const [editUWhIds, setEditUWhIds] = useState<string[]>([]);
  const [userInfoSaving, setUserInfoSaving] = useState(false);
  const [editUserError, setEditUserError] = useState('');
  const [editUserShowPass, setEditUserShowPass] = useState(false);

  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [matrixPerms, setMatrixPerms] = useState<PermissionMap>({});
  const [matrixSearch, setMatrixSearch] = useState('');
  const [matrixSaving, setMatrixSaving] = useState(false);
  const [matrixDirty, setMatrixDirty] = useState(false);
  const [matrixSavedSnapshot, setMatrixSavedSnapshot] = useState('{}');
  const lastMatrixRoleRef = useRef<string>('');
  const matrixDirtyRef = useRef(false);
  matrixDirtyRef.current = matrixDirty;
  const [editingPermUser, setEditingPermUser] = useState<NonNullable<AppCtx['ops']>['users'][number] | null>(null);
  const [userPermDraft, setUserPermDraft] = useState<PermissionMap>({});
  const [userIsRepDraft, setUserIsRepDraft] = useState(false);
  const [permSaving, setPermSaving] = useState(false);
  const [deletingUser, setDeletingUser] = useState<NonNullable<AppCtx['ops']>['users'][number] | null>(null);
  const [deleteUserBusy, setDeleteUserBusy] = useState(false);
  const [showFinePermMatrix, setShowFinePermMatrix] = useState(false);
  const [permScreenSearch, setPermScreenSearch] = useState('');
  const [previewMatrixOpen, setPreviewMatrixOpen] = useState(false);
  const [previewCatalogRole, setPreviewCatalogRole] = useState<{ roleKey: RoleKey; nameAr: string; perms: PermissionMap } | null>(null);
  const [expandedModIds, setExpandedModIds] = useState<Record<string, boolean>>({ sales: true, customers: true });
  const [payEmpId, setPayEmpId] = useState('');
  const [payAmount, setPayAmount] = useState(4500);
  const [payDeduct, setPayDeduct] = useState(0);
  const [payMethodHr, setPayMethodHr] = useState<'cash' | 'bank'>('cash');
  const [payAccIdHr, setPayAccIdHr] = useState('');
  const [payDateHr, setPayDateHr] = useState(getLocalToday());
  const [payMemoHr, setPayMemoHr] = useState('');
  const [hrBusy, setHrBusy] = useState(false);
  const [hrSearch, setHrSearch] = useState('');
  const [hrKindFilter, setHrKindFilter] = useState<'all' | 'payroll' | 'loan'>('all');
  const [hrStatusFilter, setHrStatusFilter] = useState<'all' | 'posted' | 'void'>('all');
  const [pendingVoidHrDoc, setPendingVoidHrDoc] = useState<{ id: string; code: string; label: string } | null>(null);
  const [hrVoidReason, setHrVoidReason] = useState('');
  const [hrVoidBusy, setHrVoidBusy] = useState(false);
  const [attEmpId, setAttEmpId] = useState('');
  const [attSearch, setAttSearch] = useState('');
  const [attDateFilter, setAttDateFilter] = useState('');
  const [attStatusFilter, setAttStatusFilter] = useState<'all' | 'present' | 'late' | 'absent' | 'leave'>('all');
  const [attBusy, setAttBusy] = useState(false);
  const [editingAtt, setEditingAtt] = useState<{
    id: string;
    employeeId: string;
    empName: string;
    date: string;
    checkIn: string;
    checkOut: string;
    status: string;
  } | null>(null);
  const [attEditBusy, setAttEditBusy] = useState(false);

  // Visits, Tasks, Goals (ORV-011, ORV-106..109)
  const [vPartyId, setVPartyId] = useState(ctx.parties.find((p) => p.type === 'customer' && p.active !== 0)?.id || '');
  const [vDate, setVDate] = useState(getLocalToday());
  const [vTime, setVTime] = useState('10:00');
  const [vNotes, setVNotes] = useState('');
  const [visitSaving, setVisitSaving] = useState(false);
  const [visitSearch, setVisitSearch] = useState('');
  const [visitStatusFilter, setVisitStatusFilter] = useState<'all' | 'planned' | 'done' | 'cancelled'>('all');
  const [visitDateFilter, setVisitDateFilter] = useState('');
  const [visitReorderBusy, setVisitReorderBusy] = useState(false);
  const [visitActionBusyId, setVisitActionBusyId] = useState<string | null>(null);
  const [editingVisit, setEditingVisit] = useState<{
    id: string;
    partyId: string;
    partyName: string;
    date: string;
    time: string;
    status: string;
    result: string;
    notes: string;
    origStatus: string;
    origResult: string;
    origNotes: string;
  } | null>(null);
  const [pendingDeleteVisit, setPendingDeleteVisit] = useState<{ id: string; partyName: string } | null>(null);
  const [selectedVisitId, setSelectedVisitId] = useState('');
  const [detailDate, setDetailDate] = useState(getLocalToday());
  const [detailTime, setDetailTime] = useState('10:00');
  const [detailStatus, setDetailStatus] = useState<'planned' | 'done' | 'cancelled'>('planned');
  const [detailResult, setDetailResult] = useState('');
  const [detailNotes, setDetailNotes] = useState('');
  const [detailSaving, setDetailSaving] = useState(false);
  const [mapSearch, setMapSearch] = useState('');
  const [mapFilter, setMapFilter] = useState<'all' | 'with_coords' | 'missing_coords' | 'planned'>('all');
  const [editingCoordsParty, setEditingCoordsParty] = useState<{ id: string; name: string; lat: string; lng: string } | null>(null);
  const [coordsSaving, setCoordsSaving] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [visitNotesDraft, setVisitNotesDraft] = useState<Record<string, string>>({});
  const [tTitle, setTTitle] = useState('');
  const [tDate, setTDate] = useState(getLocalToday());
  const [tFilter, setTFilter] = useState<'all' | 'pending' | 'done'>('all');
  const [taskSaving, setTaskSaving] = useState(false);
  const [taskBusyId, setTaskBusyId] = useState<string | null>(null);
  const [goalVal, setGoalVal] = useState(ctx.settings.monthlyGoal || 50000);
  const [commRate, setCommRate] = useState(ctx.settings.commissionRate || 2.5);

  // Settings (ORV-110..120)
  const [sName, setSName] = useState(ctx.settings.name);
  const [sCommercialName, setSCommercialName] = useState(ctx.settings.commercialName || '');
  const [sActivityDesc, setSActivityDesc] = useState(ctx.settings.activityDescription || '');
  const [sPhone, setSPhone] = useState(ctx.settings.phone || '');
  const [sEmail, setSEmail] = useState(ctx.settings.email || '');
  const [sAddress, setSAddress] = useState(ctx.settings.address || '');
  const [sCity, setSCity] = useState(ctx.settings.city || '');
  const [sLogoDataUrl, setSLogoDataUrl] = useState(ctx.settings.logoDataUrl || '');
  const [sCountry, setSCountry] = useState(ctx.settings.country || 'SA');
  const [sCurrency, setSCurrency] = useState(ctx.settings.currency || 'SAR');
  const [sCurrencySubunit, setSCurrencySubunit] = useState(ctx.settings.currencySubunit || 'هللة');
  const [sTemplate, setSTemplate] = useState(ctx.settings.activityTemplate || 'distribution');
  const [sTaxNo, setSTaxNo] = useState(ctx.settings.taxNo);
  const [sTaxRate, setSTaxRate] = useState(ctx.settings.taxRate);
  const [sTaxEn, setSTaxEn] = useState(ctx.settings.taxEnabled);
  const [sTaxMode, setSTaxMode] = useState(ctx.settings.taxMode);
  const [sExtraTaxEn, setSExtraTaxEn] = useState(Boolean(ctx.settings.extraTaxEnabled));
  const [sExtraTaxName, setSExtraTaxName] = useState(ctx.settings.extraTaxName || 'رسم بلدي');
  const [sExtraTaxRate, setSExtraTaxRate] = useState(ctx.settings.extraTaxRate ?? 0);
  const [sFiscalStart, setSFiscalStart] = useState(ctx.settings.fiscalYearStart || '01-01');
  const [sFiscalEnd, setSFiscalEnd] = useState(ctx.settings.fiscalYearEnd || '12-31');
  const [sDefaultSalesAcc, setSDefaultSalesAcc] = useState(ctx.settings.defaultSalesAccountCode || '4000');
  const [sDefaultPurchaseAcc, setSDefaultPurchaseAcc] = useState(ctx.settings.defaultPurchaseAccountCode || '5000');
  const [sDefaultCashAcc, setSDefaultCashAcc] = useState(ctx.settings.defaultCashAccountCode || '1000');
  const [sDefaultBranchId, setSDefaultBranchId] = useState(ctx.settings.defaultBranchId || 'br-main');
  const [sDefaultWhId, setSDefaultWhId] = useState(ctx.settings.defaultWarehouseId || 'wh-main');
  const [sMakerChecker, setSMakerChecker] = useState(ctx.settings.makerCheckerEnabled);
  const [sAdvanceCredit, setSAdvanceCredit] = useState(ctx.settings.allowAdvanceCredit);
  const [sAllowNegStock, setSAllowNegStock] = useState(Boolean(ctx.settings.allowNegativeStock));
  const [sCreditLimitMode, setSCreditLimitMode] = useState<'block' | 'warn'>(ctx.settings.creditLimitMode || 'block');
  const [sMaxDiscountPct, setSMaxDiscountPct] = useState(ctx.settings.maxDiscountPct ?? 100);
  const [sDefaultSalePay, setSDefaultSalePay] = useState<'cash' | 'credit' | 'bank' | 'partial'>(ctx.settings.defaultSalePayMethod || 'cash');
  const [sDefaultPurchasePay, setSDefaultPurchasePay] = useState<'cash' | 'credit' | 'bank' | 'partial'>(ctx.settings.defaultPurchasePayMethod || 'cash');
  const [sAutoUpdateCost, setSAutoUpdateCost] = useState(ctx.settings.autoUpdateCostOnPurchase ?? true);
  const [sDefaultMinStock, setSDefaultMinStock] = useState(ctx.settings.defaultMinStock ?? 5);
  const [sTrackExpiry, setSTrackExpiry] = useState(ctx.settings.trackExpiryDates ?? true);
  const [sValuationMethod, setSValuationMethod] = useState<'weighted_avg'>('weighted_avg');
  const [legacyDeleteTarget, setLegacyDeleteTarget] = useState<OutboxItem | null>(null);
  const [sCustPrefix, setSCustPrefix] = useState(ctx.settings.customerCodePrefix || 'CUS');
  const [sSupPrefix, setSSupPrefix] = useState(ctx.settings.supplierCodePrefix || 'SUP');
  const [sPaymentTermsDays, setSPaymentTermsDays] = useState(ctx.settings.defaultPaymentTermsDays ?? 30);
  const [sDefaultCreditLimit, setSDefaultCreditLimit] = useState(ctx.settings.defaultCreditLimit ?? 5000);
  const [sRequirePartyPhone, setSRequirePartyPhone] = useState(Boolean(ctx.settings.requirePartyPhone));
  const [sAllowRepExpCustody, setSAllowRepExpCustody] = useState(ctx.settings.allowRepExpenseFromCustody ?? true);
  const [sTargetPolicy, setSTargetPolicy] = useState(
    ctx.settings.targetPolicy || {
      commissionOn: 'sales' as const,
      includeTax: false,
      deductReturns: true,
      overAchieveBonusPct: 0,
    },
  );
  const [sFooter, setSFooter] = useState(ctx.settings.footer);
  const [sVoucherFooter, setSVoucherFooter] = useState(ctx.settings.voucherFooter || '');
  const [sPrintNotes, setSPrintNotes] = useState(ctx.settings.printNotes || '');
  const [sPrintShowTaxNo, setSPrintShowTaxNo] = useState(ctx.settings.printShowTaxNo ?? true);
  const [sPrintShowDiscount, setSPrintShowDiscount] = useState(ctx.settings.printShowDiscount ?? true);
  const [sPrintShowBarcode, setSPrintShowBarcode] = useState(ctx.settings.printShowBarcode ?? true);
  const [sPrintShowQr, setSPrintShowQr] = useState(ctx.settings.printShowQr ?? true);
  const [sPaper, setSPaper] = useState<'a4' | '80' | '58'>(ctx.settings.paper || 'a4');
  const [sDateFormat, setSDateFormat] = useState<'YYYY/MM/DD' | 'DD/MM/YYYY' | 'YYYY-MM-DD'>(ctx.settings.dateFormat || 'YYYY/MM/DD');
  const [sTimeFormat, setSTimeFormat] = useState<'24h' | '12h'>(ctx.settings.timeFormat || '24h');
  const [sDecimalPrecision, setSDecimalPrecision] = useState<0 | 2 | 3>(ctx.settings.decimalPrecision ?? 2);
  const [sAppLockTimeoutMin, setSAppLockTimeoutMin] = useState(ctx.settings.appLockTimeoutMin ?? 0);
  const [appPinInput, setAppPinInput] = useState('');
  const [appPinConfigured, setAppPinConfigured] = useState(() => readLocalPinMeta(ctx.user.id).configured);
  const [appPinEnabled, setAppPinEnabled] = useState(() => readLocalPinMeta(ctx.user.id).enabled);
  const [resetDemoConfirmOpen, setResetDemoConfirmOpen] = useState(false);
  const [resetDemoBusy, setResetDemoBusy] = useState(false);
  const [sWorkDays, setSWorkDays] = useState<number[]>(ctx.settings.workDays || [0, 1, 2, 3, 4, 6]);
  const [sHolidaysStr, setSHolidaysStr] = useState((ctx.settings.holidays || []).join(', '));
  const [sDocPrefixes, setSDocPrefixes] = useState<Record<string, string>>(ctx.settings.docPrefixes || {});
  const [brName, setBrName] = useState('');
  const [brCity, setBrCity] = useState('');
  const [brAddress, setBrAddress] = useState('');
  const [branchSearch, setBranchSearch] = useState('');
  const [branchBusy, setBranchBusy] = useState(false);
  const [branchEditBusy, setBranchEditBusy] = useState(false);
  const [pendingDeleteBranch, setPendingDeleteBranch] = useState<{ id: string; name: string } | null>(null);
  const [branchDeleteBusy, setBranchDeleteBusy] = useState(false);
  const [editingBranch, setEditingBranch] = useState<{ id: string; name: string; city: string; address: string } | null>(null);
  const [exCurr, setExCurr] = useState('USD');
  const [exRate, setExRate] = useState(0.2667);
  const [exSearch, setExSearch] = useState('');
  const [exBusy, setExBusy] = useState(false);
  const [pendingDeleteExCurr, setPendingDeleteExCurr] = useState<string | null>(null);
  const [exDeleteBusy, setExDeleteBusy] = useState(false);
  const [docNumSaving, setDocNumSaving] = useState(false);
  const [printTemplateSaving, setPrintTemplateSaving] = useState(false);
  const [oldPass, setOldPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [passBusy, setPassBusy] = useState(false);
  const [prefsBusy, setPrefsBusy] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [csvImportEntity, setCsvImportEntity] = useState<'items' | 'customers'>('items');
  const [csvText, setCsvText] = useState('صنف مستورد 1,50,30\nصنف مستورد 2,85,55');
  const [csvImportBusy, setCsvImportBusy] = useState(false);
  const [outboxSearch, setOutboxSearch] = useState('');
  const [syncingNow, setSyncingNow] = useState(false);
  const [pendingDeleteOutbox, setPendingDeleteOutbox] = useState<OutboxItem | null>(null);
  const [outboxDeleteBusy, setOutboxDeleteBusy] = useState(false);
  const [settingsSearch, setSettingsSearch] = useState('');
  const [activeSettingsGroup, setActiveSettingsGroup] = useState<string | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsSaveError, setSettingsSaveError] = useState('');
  const [taxSaving, setTaxSaving] = useState(false);
  const [prefixSearch, setPrefixSearch] = useState('');

  // Integrations, Rules, QA, Test Accounts (ORV-133..140)
  const [apiKeyName, setApiKeyName] = useState('');
  const [apiKeyScopes, setApiKeyScopes] = useState<'read,write' | 'read'>('read');
  const [apiKeyRoleScope, setApiKeyRoleScope] = useState<'sales' | 'inventory' | 'readonly_reports' | 'accounting_read'>('sales');
  const [createdKey, setCreatedKey] = useState('');
  const [apiKeySearch, setApiKeySearch] = useState('');
  const [apiKeyStatusFilter, setApiKeyStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [apiKeyBusyId, setApiKeyBusyId] = useState<string | null>(null);
  const [apiKeyError, setApiKeyError] = useState('');
  const [editingApiKey, setEditingApiKey] = useState<{ id: string; name: string } | null>(null);
  const [editingApiKeyBusy, setEditingApiKeyBusy] = useState(false);
  const [waPhone, setWaPhone] = useState('966501234561');
  const [waMsg, setWaMsg] = useState('مرحباً، مرفق ملخص كشف الحساب من ORVEX.');
  const [ruleKind, setRuleKind] = useState('low_stock');
  const [ruleChannel, setRuleChannel] = useState('inapp');
  const [ruleThreshold, setRuleThreshold] = useState(5);
  const [ruleSearch, setRuleSearch] = useState('');
  const [ruleFilter, setRuleFilter] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [ruleBusyId, setRuleBusyId] = useState<string | null>(null);
  const [editingRule, setEditingRule] = useState<{ id: string; kind: string; channel: string; threshold: number } | null>(null);
  const [editingRuleBusy, setEditingRuleBusy] = useState(false);
  const [pendingDeleteRule, setPendingDeleteRule] = useState<{ id: string; label: string } | null>(null);
  const [ruleDeleteBusy, setRuleDeleteBusy] = useState(false);
  const [qaResults, setQaResults] = useState<{ results: Array<{ name: string; pass: boolean; detail: string }>; passed: number; total: number } | null>(null);
  const [qaRunning, setQaRunning] = useState(false);

  // Version Snapshots Archive (ORV-117)
  const [snapshots, setSnapshots] = useState<VersionSnapshotMeta[]>([]);
  const [snapLabel, setSnapLabel] = useState('نسخة مستقرة — v3.5');
  const [snapNotes, setSnapNotes] = useState('');
  const [snapSearch, setSnapSearch] = useState('');
  const [snapBusy, setSnapBusy] = useState(false);
  const [pendingDeleteTask, setPendingDeleteTask] = useState<{ id: string; title: string } | null>(null);
  const [pendingDeleteApiKey, setPendingDeleteApiKey] = useState<{ id: string; name: string } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [pendingSnapshotAction, setPendingSnapshotAction] = useState<{
    mode: 'restore' | 'delete';
    snap: VersionSnapshotMeta;
  } | null>(null);

  // Platform Admin Tenant & Subscription controls (ORV-116)
  const [platformTenants, setPlatformTenants] = useState<
    Array<{
      id: string;
      name: string;
      kind: string;
      activity_template: string;
      country: string;
      currency: string;
      is_demo: number;
      usersCount: number;
      created_at: string;
      subscription: { plan: 'trial' | 'monthly' | 'yearly'; limit: number; status: 'active' | 'expired' };
    }>
  >([]);
  const [platformBusyId, setPlatformBusyId] = useState<string | null>(null);
  const [platformSearch, setPlatformSearch] = useState('');
  const [platformStatusFilter, setPlatformStatusFilter] = useState<'all' | 'active' | 'expired'>('all');
  const [pendingToggleTenant, setPendingToggleTenant] = useState<{ id: string; name: string; nextStatus: 'active' | 'expired' } | null>(null);

  const loadSnapshots = async () => {
    if (ctx.user.roleKey !== 'owner' || !ctx.can('ORV-117', 'view')) return;
    try {
      const res = await apiFetch<{ snapshots: VersionSnapshotMeta[] }>('/api/snapshots');
      setSnapshots(res.snapshots || []);
    } catch {
      // Ignore if restricted
    }
  };

  const loadPlatformTenants = async () => {
    if (ctx.user.roleKey !== 'platform') return;
    try {
      const res = await apiFetch<{ tenants: typeof platformTenants }>('/api/platform/tenants');
      setPlatformTenants(res.tenants || []);
    } catch {
      // Ignore if restricted
    }
  };

  // Sync selectedRoleId and matrixPerms independently so user/branch form changes never wipe unsaved matrix edits.
  useEffect(() => {
    const assignable = (ctx.ops?.roles || []).filter((x) => x.role_key !== 'platform');
    if (assignable.length === 0) return;
    if (!selectedRoleId || !assignable.some((x) => x.id === selectedRoleId)) {
      setSelectedRoleId(assignable[0].id);
    }
  }, [selectedRoleId, ctx.ops?.roles]);

  useEffect(() => {
    const assignable = (ctx.ops?.roles || []).filter((x) => x.role_key !== 'platform');
    if (assignable.length === 0) return;
    const r = assignable.find((x) => x.id === selectedRoleId) || assignable[0];
    if (!r) return;
    const roleChanged = lastMatrixRoleRef.current !== r.id;
    if (!roleChanged && matrixDirtyRef.current) return;
    lastMatrixRoleRef.current = r.id;
    try {
      const parsed = JSON.parse(r.perms_json || '{}') as PermissionMap;
      const snap = JSON.stringify(parsed);
      setMatrixPerms(parsed);
      setMatrixSavedSnapshot(snap);
      setMatrixDirty(false);
    } catch {
      setMatrixPerms({});
      setMatrixSavedSnapshot('{}');
      setMatrixDirty(false);
    }
  }, [selectedRoleId, ctx.ops?.roles]);

  useEffect(() => {
    const assignable = (ctx.ops?.roles || []).filter((x) => x.role_key !== 'platform');
    if (assignable.length > 0 && (!uRoleId || !assignable.some((x) => x.id === uRoleId))) {
      const defRole = assignable.find((x) => x.role_key === 'sales') || assignable[0];
      if (defRole) setURoleId(defRole.id);
    }
    const brs = ctx.ops?.branches || [];
    if (brs.length > 0) {
      if (!uBranchId || !brs.some((b) => b.id === uBranchId)) {
        setUBranchId(ctx.user.branchId && brs.some((b) => b.id === ctx.user.branchId) ? ctx.user.branchId : brs[0].id);
      }
      if (!empBranchId || !brs.some((b) => b.id === empBranchId)) {
        setEmpBranchId(ctx.user.branchId && brs.some((b) => b.id === ctx.user.branchId) ? ctx.user.branchId : brs[0].id);
      }
    }
  }, [uRoleId, uBranchId, empBranchId, ctx.ops?.roles, ctx.ops?.branches, ctx.user.branchId]);

  useEffect(() => {
    const s = ctx.settings;
    setSName(s.name);
    setSCommercialName(s.commercialName || '');
    setSActivityDesc(s.activityDescription || '');
    setSPhone(s.phone || '');
    setSEmail(s.email || '');
    setSAddress(s.address || '');
    setSCity(s.city || '');
    setSLogoDataUrl(s.logoDataUrl || '');
    setSCountry(s.country || 'SA');
    setSCurrency(s.currency || 'SAR');
    setSCurrencySubunit(s.currencySubunit || 'هللة');
    setSTemplate(s.activityTemplate || 'distribution');
    setSTaxNo(s.taxNo);
    setSTaxRate(s.taxRate);
    setSTaxEn(s.taxEnabled);
    setSTaxMode(s.taxMode);
    setSExtraTaxEn(Boolean(s.extraTaxEnabled));
    setSExtraTaxName(s.extraTaxName || 'رسم بلدي');
    setSExtraTaxRate(s.extraTaxRate ?? 0);
    setSFiscalStart(s.fiscalYearStart || '01-01');
    setSFiscalEnd(s.fiscalYearEnd || '12-31');
    setSDefaultSalesAcc(s.defaultSalesAccountCode || '4000');
    setSDefaultPurchaseAcc(s.defaultPurchaseAccountCode || '5000');
    setSDefaultCashAcc(s.defaultCashAccountCode || '1000');
    setSDefaultBranchId(s.defaultBranchId || 'br-main');
    setSDefaultWhId(s.defaultWarehouseId || 'wh-main');
    setSMakerChecker(s.makerCheckerEnabled);
    setSAdvanceCredit(s.allowAdvanceCredit);
    setSAllowNegStock(Boolean(s.allowNegativeStock));
    setSCreditLimitMode(s.creditLimitMode || 'block');
    setSMaxDiscountPct(s.maxDiscountPct ?? 100);
    setSDefaultSalePay(s.defaultSalePayMethod || 'cash');
    setSDefaultPurchasePay(s.defaultPurchasePayMethod || 'cash');
    setSAutoUpdateCost(s.autoUpdateCostOnPurchase ?? true);
    setSDefaultMinStock(s.defaultMinStock ?? 5);
    setSTrackExpiry(s.trackExpiryDates ?? true);
    setSValuationMethod('weighted_avg');
    setSCustPrefix(s.customerCodePrefix || 'CUS');
    setSSupPrefix(s.supplierCodePrefix || 'SUP');
    setSPaymentTermsDays(s.defaultPaymentTermsDays ?? 30);
    setSDefaultCreditLimit(s.defaultCreditLimit ?? 5000);
    setSRequirePartyPhone(Boolean(s.requirePartyPhone));
    setSAllowRepExpCustody(s.allowRepExpenseFromCustody ?? true);
    setSTargetPolicy(
      s.targetPolicy || {
        commissionOn: 'sales',
        includeTax: false,
        deductReturns: true,
        overAchieveBonusPct: 0,
      },
    );
    setSFooter(s.footer);
    setSVoucherFooter(s.voucherFooter || '');
    setSPrintNotes(s.printNotes || '');
    setSPrintShowTaxNo(s.printShowTaxNo ?? true);
    setSPrintShowDiscount(s.printShowDiscount ?? true);
    setSPrintShowBarcode(s.printShowBarcode ?? true);
    setSPrintShowQr(s.printShowQr ?? true);
    setSPaper(s.paper || 'a4');
    setSDateFormat(s.dateFormat || 'YYYY/MM/DD');
    setSTimeFormat(s.timeFormat || '24h');
    setSDecimalPrecision(s.decimalPrecision ?? 2);
    setSAppLockTimeoutMin(s.appLockTimeoutMin ?? 0);
    setSWorkDays(s.workDays || [0, 1, 2, 3, 4, 6]);
    setSHolidaysStr((s.holidays || []).join(', '));
    setSDocPrefixes(s.docPrefixes || {});
  }, [ctx.settings]);

  useEffect(() => {
    if (sc === 'ORV-117') {
      loadSnapshots();
    }
    if (sc === 'ORV-116' && ctx.user.roleKey === 'platform') {
      loadPlatformTenants();
    }
  }, [sc, ctx.user.roleKey]);

  useEffect(() => {
    const activeCusts = ctx.parties.filter((p) => p.type === 'customer' && p.active !== 0);
    if (activeCusts.length > 0 && (!vPartyId || !activeCusts.some((p) => p.id === vPartyId))) {
      setVPartyId(activeCusts[0].id);
    }
  }, [ctx.parties, vPartyId]);

  useEffect(() => {
    const visitsList = ctx.ops?.visits || [];
    const paramVisitId = typeof ctx.screenParam?.visitId === 'string' ? ctx.screenParam.visitId : '';
    const paramPartyId = typeof ctx.screenParam?.partyId === 'string' ? ctx.screenParam.partyId : '';
    let nextId = selectedVisitId;
    if (paramVisitId && visitsList.some((v) => v.id === paramVisitId)) {
      nextId = paramVisitId;
    } else if (paramPartyId) {
      const byParty = visitsList.find((v) => v.party_id === paramPartyId);
      if (byParty) nextId = byParty.id;
    }
    if (!nextId || !visitsList.some((v) => v.id === nextId)) {
      nextId = visitsList[0]?.id || '';
    }
    if (nextId !== selectedVisitId) {
      setSelectedVisitId(nextId);
    }
  }, [ctx.ops?.visits, ctx.screenParam, selectedVisitId]);

  useEffect(() => {
    const visitsList = ctx.ops?.visits || [];
    const cur = visitsList.find((v) => v.id === selectedVisitId);
    if (!cur) return;
    setDetailDate(cur.date || getLocalToday());
    setDetailTime(cur.time || '10:00');
    setDetailStatus((cur.status === 'done' || cur.status === 'cancelled' ? cur.status : 'planned') as 'planned' | 'done' | 'cancelled');
    setDetailResult(cur.result || '');
    setDetailNotes(cur.notes || '');
  }, [selectedVisitId, ctx.ops?.visits]);

  // ==================== ORV-011 & ORV-106..109 VISITS, TASKS & DIRECTIONS ====================
  if (['ORV-011', 'ORV-106', 'ORV-107', 'ORV-108', 'ORV-109'].includes(sc)) {
    const visits = ctx.ops?.visits || [];
    const tasks = ctx.ops?.tasks || [];
    const activeCustomers = ctx.parties.filter((p) => p.type === 'customer' && p.active !== 0);
    const salesTotal = Number(ctx.dashboard?.metrics?.salesTotal || 0);
    const goal = ctx.settings.monthlyGoal || 50000;
    const pct = Math.min(100, Math.round((salesTotal / Math.max(1, goal)) * 100));

    const canAddVisit = ctx.can('ORV-106', 'add') || ctx.can('ORV-107', 'add');
    const canEditVisit = ctx.can('ORV-106', 'edit') || ctx.can('ORV-107', 'edit');
    const canDeleteVisit = ctx.can('ORV-106', 'delete') || ctx.can('ORV-107', 'delete');
    const canEditPartyCoords = ctx.can('ORV-023', 'edit');
    const canAddTask = ctx.can('ORV-011', 'add') || ctx.can('ORV-106', 'add') || ctx.can('ORV-106', 'edit');
    const canEditTask = ctx.can('ORV-011', 'edit') || ctx.can('ORV-106', 'edit');
    const canDeleteTask = ctx.can('ORV-011', 'delete') || ctx.can('ORV-106', 'delete');

    const visitTabs = [
      ctx.can('ORV-106', 'view') ? { id: 'ORV-106', label: 'خطة السير', count: visits.filter((v) => v.status === 'planned').length } : null,
      ctx.can('ORV-107', 'view') ? { id: 'ORV-107', label: 'تفاصيل الزيارة' } : null,
      ctx.can('ORV-108', 'view') ? { id: 'ORV-108', label: 'خريطة الاتجاهات' } : null,
      ctx.can('ORV-011', 'view') ? { id: 'ORV-011', label: 'المهام اليومية', count: tasks.filter((t) => !t.done).length } : null,
    ].filter((x): x is NonNullable<typeof x> => Boolean(x));

    const visitStatusLabel = (s: string) => (s === 'done' ? 'منجزة' : s === 'cancelled' ? 'ملغاة' : 'مخططة');
    const visitStatusBadge = (s: string) =>
      s === 'done'
        ? 'bg-[var(--income-soft)] text-[var(--income)]'
        : s === 'cancelled'
          ? 'bg-[var(--expense-soft)] text-[var(--expense)]'
          : 'bg-[var(--primary-soft)] text-[var(--brand)]';

    async function moveVisit(idx: number, dir: -1 | 1) {
      if (!canEditVisit || visitReorderBusy) return;
      const target = idx + dir;
      if (target < 0 || target >= visits.length) return;
      const copy = [...visits];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      setVisitReorderBusy(true);
      try {
        await apiFetch('/api/visits/reorder', { method: 'POST', body: JSON.stringify({ orderedIds: copy.map((v) => v.id) }) });
        await ctx.refreshAll();
      } catch (err) {
        ctx.notify(err instanceof Error ? err.message : 'تعذر إعادة ترتيب الزيارات', 'err');
      } finally {
        setVisitReorderBusy(false);
      }
    }

    const qV = visitSearch.trim().toLowerCase();
    const filteredVisits = visits.filter((v) => {
      if (visitStatusFilter !== 'all' && (v.status || 'planned') !== visitStatusFilter) return false;
      if (visitDateFilter && v.date !== visitDateFilter) return false;
      if (!qV) return true;
      return `${v.party_name || ''} ${v.party_shop_name || ''} ${v.party_city || ''} ${v.result || ''} ${v.notes || ''}`.toLowerCase().includes(qV);
    });
    const canReorderRows = canEditVisit && !qV && visitStatusFilter === 'all' && !visitDateFilter && visits.length > 1;

    const tasksSection = (
      <div className={`${cardCls} p-3.5 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-extrabold text-[15.5px] text-[var(--text)]">المهام اليومية</h2>
          <div className="flex gap-1 text-[12.5px] font-bold">
            {(
              [
                ['all', `الكل (${tasks.length})`],
                ['pending', `المعلقة (${tasks.filter((t) => !t.done).length})`],
                ['done', `المنجزة (${tasks.filter((t) => Boolean(t.done)).length})`],
              ] as const
            ).map(([fk, fl]) => (
              <button
                key={fk}
                type="button"
                onClick={() => setTFilter(fk)}
                className={`px-3 py-1.5 rounded-[var(--r-sm)] border cursor-pointer transition-colors ${
                  tFilter === fk
                    ? 'bg-[var(--primary-solid)] text-[var(--on-primary)] border-[var(--primary-solid)]'
                    : 'border-[var(--border)] text-[var(--text-muted)] bg-[var(--surface-2)]'
                }`}
              >
                {fl}
              </button>
            ))}
          </div>
        </div>
        {canAddTask && (
          <div className="space-y-2">
            <input className={inputCls} value={tTitle} onChange={(e) => setTTitle(e.target.value)} placeholder="أضف مهمة متابعة..." />
            <div className="flex gap-2">
              <input type="date" className={`${inputCls} flex-1 font-mono-num`} value={tDate} onChange={(e) => setTDate(e.target.value)} />
              <button
                type="button"
                disabled={taskSaving || !tTitle.trim()}
                onClick={async () => {
                  if (!tTitle.trim() || taskSaving) return;
                  setTaskSaving(true);
                  try {
                    const titleClean = tTitle.trim();
                    const clientId =
                      typeof crypto !== 'undefined' && 'randomUUID' in crypto
                        ? crypto.randomUUID()
                        : `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                    const res = await apiFetch<{ queuedOffline?: boolean }>('/api/tasks', {
                      method: 'POST',
                      tenantId: ctx.user.tenantId,
                      userId: ctx.user.id,
                      offlineLabel: `إضافة مهمة: ${titleClean}`,
                      body: JSON.stringify({ clientId, title: titleClean, date: tDate }),
                    });
                    setTTitle('');
                    await ctx.refreshAll();
                    ctx.notify(
                      res.queuedOffline ? 'تم حفظ المهمة محلياً بانتظار المزامنة' : 'تمت إضافة المهمة',
                      res.queuedOffline ? 'warn' : 'ok',
                    );
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر إضافة المهمة', 'err');
                  } finally {
                    setTaskSaving(false);
                  }
                }}
                className={`${btnPrimary} shrink-0 disabled:opacity-50`}
              >
                {taskSaving ? 'جاري الحفظ...' : 'إضافة'}
              </button>
            </div>
          </div>
        )}
        <div className={listGroupCls}>
          {tasks
            .filter((t) => (tFilter === 'pending' ? !t.done : tFilter === 'done' ? Boolean(t.done) : true))
            .map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                <label className={`flex items-center gap-2.5 min-w-0 flex-1 ${canEditTask ? 'cursor-pointer' : ''}`}>
                  <input
                    type="checkbox"
                    disabled={!canEditTask || taskBusyId === t.id}
                    checked={Boolean(t.done)}
                    className="accent-[var(--brand)] w-4 h-4 shrink-0"
                    onChange={async (e) => {
                      if (!canEditTask || taskBusyId === t.id) return;
                      setTaskBusyId(t.id);
                      try {
                        const nextDone = e.target.checked;
                        const res = await apiFetch<{ queuedOffline?: boolean }>('/api/tasks', {
                          method: 'POST',
                          tenantId: ctx.user.tenantId,
                          userId: ctx.user.id,
                          offlineLabel: `${nextDone ? 'إنجاز' : 'إعادة فتح'} مهمة: ${t.title}`,
                          body: JSON.stringify({
                            id: t.id,
                            done: nextDone,
                            _baseSnapshot: {
                              title: t.title,
                              date: t.date || '',
                              done: Boolean(t.done),
                            },
                          }),
                        });
                        await ctx.refreshAll();
                        if (res.queuedOffline) {
                          ctx.notify('تم حفظ حالة المهمة محلياً بانتظار المزامنة', 'warn');
                        }
                      } catch (err) {
                        ctx.notify(err instanceof Error ? err.message : 'تعذر تحديث المهمة', 'err');
                      } finally {
                        setTaskBusyId(null);
                      }
                    }}
                  />
                  <div className="min-w-0">
                    <div className={`text-[14.5px] font-bold ${t.done ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text)]'}`}>{t.title}</div>
                    {t.date && <div className="text-[12.5px] font-medium text-[var(--text-muted)]">{formatDateAr(t.date, ctx.lang)}</div>}
                  </div>
                </label>
                {canDeleteTask && (
                  <button
                    type="button"
                    onClick={() => setPendingDeleteTask({ id: t.id, title: t.title })}
                    className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-[var(--expense)] active:bg-[var(--expense-soft)] rounded-[var(--r-sm)] cursor-pointer shrink-0"
                    title="حذف المهمة"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          {tasks.filter((t) => (tFilter === 'pending' ? !t.done : tFilter === 'done' ? Boolean(t.done) : true)).length === 0 && (
            <div className="py-5 text-center text-[13.5px] font-medium text-[var(--text-muted)]">لا توجد مهام مطابقة.</div>
          )}
        </div>
      </div>
    );

    // Selected visit for ORV-107
    const activeVisit = visits.find((v) => v.id === selectedVisitId) || visits[0] || null;
    const activeParty = activeVisit ? ctx.parties.find((p) => p.id === activeVisit.party_id) || null : null;

    // Stops for ORV-108 Directions Map
    const qMap = mapSearch.trim().toLowerCase();
    const visitDerivedStops = visits.map((v, idx) => {
      const p = ctx.parties.find((x) => x.id === v.party_id);
      return {
        key: v.id,
        visitId: v.id,
        partyId: v.party_id,
        orderNo: idx + 1,
        name: v.party_shop_name || v.party_name || p?.shop_name || p?.name || 'عميل',
        contactName: v.party_name || p?.name || '',
        phone: v.party_phone || p?.phone || '',
        address: v.party_address || p?.address || '',
        city: v.party_city || p?.city || '',
        lat: v.lat ?? p?.lat ?? null,
        lng: v.lng ?? p?.lng ?? null,
        visitTime: v.time,
        visitDate: v.date,
        visitStatus: v.status || 'planned',
      };
    });
    const extraCustomers = activeCustomers
      .filter((p) => !visitDerivedStops.some((s) => s.partyId === p.id))
      .map((p, idx) => ({
        key: `party-${p.id}`,
        visitId: '',
        partyId: p.id,
        orderNo: visitDerivedStops.length + idx + 1,
        name: p.shop_name || p.name,
        contactName: p.name,
        phone: p.phone || '',
        address: p.address || '',
        city: p.city || '',
        lat: p.lat ?? null,
        lng: p.lng ?? null,
        visitTime: '',
        visitDate: '',
        visitStatus: 'customer',
      }));
    const allMapStops = [...visitDerivedStops, ...extraCustomers];
    const filteredMapStops = allMapStops.filter((s) => {
      const hasCoords = s.lat !== null && s.lng !== null && Number.isFinite(Number(s.lat)) && Number.isFinite(Number(s.lng));
      if (mapFilter === 'with_coords' && !hasCoords) return false;
      if (mapFilter === 'missing_coords' && hasCoords) return false;
      if (mapFilter === 'planned' && s.visitStatus !== 'planned') return false;
      if (!qMap) return true;
      return `${s.name} ${s.contactName} ${s.city} ${s.address} ${s.phone}`.toLowerCase().includes(qMap);
    });
    const plannedCoordsStops = visitDerivedStops.filter(
      (s) => s.visitStatus === 'planned' && s.lat !== null && s.lng !== null && Number.isFinite(Number(s.lat)) && Number.isFinite(Number(s.lng)),
    );
    const anyCoordsStops = filteredMapStops.filter(
      (s) => s.lat !== null && s.lng !== null && Number.isFinite(Number(s.lat)) && Number.isFinite(Number(s.lng)),
    );
    const routeStopsForMaps = plannedCoordsStops.length > 0 ? plannedCoordsStops : anyCoordsStops;
    const multiStopMapsHref =
      routeStopsForMaps.length >= 2
        ? `https://www.google.com/maps/dir/${routeStopsForMaps.slice(0, 8).map((s) => `${s.lat},${s.lng}`).join('/')}`
        : routeStopsForMaps.length === 1
          ? `https://www.google.com/maps/dir/?api=1&destination=${routeStopsForMaps[0].lat},${routeStopsForMaps[0].lng}`
          : '';

    return (
      <div className="space-y-3" data-screen-code={sc}>
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          subtitle={
            sc === 'ORV-107'
              ? 'تسجيل نتيجة الزيارة وتحديث الحالة والربط المباشر بالمبيعات والتحصيل'
              : sc === 'ORV-108'
                ? 'ترتيب محطات السير وعرض إحداثيات العملاء وفتح الاتجاهات عبر خرائط Google'
                : sc === 'ORV-011'
                  ? 'جدول المهام اليومية والزيارات الميدانية المجدولة'
                  : 'جدولة زيارات العملاء وترتيب خط السير وتوثيق النتائج'
          }
        />

        {sc !== 'ORV-109' && visitTabs.length > 1 && (
          <SectionTabs tabs={visitTabs} activeId={sc} onSelect={(id) => ctx.go(id)} />
        )}

        {ctx.opsError && !ctx.ops && (
          <div className={`${cardCls} p-3 flex items-center justify-between gap-2 no-print`}>
            <span className="text-[12.5px] font-semibold text-[var(--expense)]">{ctx.opsError}</span>
            <button type="button" onClick={() => void ctx.refreshAll()} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>إعادة المحاولة</span>
            </button>
          </div>
        )}

        {sc === 'ORV-109' ? (
          <div className={`${cardCls} p-4 space-y-3`}>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">الهدف الشهري للمبيعات</label>
                <input type="number" className={`${inputCls} font-mono-num`} value={goalVal} onChange={(e) => setGoalVal(Number(e.target.value))} />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">نسبة العمولة (%)</label>
                <input type="number" step="0.1" className={`${inputCls} font-mono-num`} value={commRate} onChange={(e) => setCommRate(Number(e.target.value))} />
              </div>
            </div>
            <div className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] text-xs space-y-1 text-[var(--text-muted)]">
              <div>المنجز الفعلي: <strong className="font-mono-num text-[var(--text)]">{formatMoney(salesTotal, curr, ctx.lang)}</strong> ({pct}%)</div>
              <div>العمولة المحتسبة: <strong className="font-mono-num text-[var(--income)]">{formatMoney((salesTotal * commRate) / 100, curr, ctx.lang)}</strong></div>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify({ monthlyGoal: goalVal, commissionRate: commRate }) });
                  await ctx.refreshAll();
                  ctx.notify('تم حفظ الهدف الشهري ونسبة العمولة', 'ok');
                } catch (err) {
                  ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ الهدف', 'err');
                }
              }}
              className={`${btnPrimary} w-full`}
            >
              حفظ الهدف
            </button>
          </div>
        ) : sc === 'ORV-107' ? (
          <div className="space-y-3" data-testid="visit-details-screen">
            {visits.length === 0 ? (
              <div className={`${cardCls} p-6 text-center space-y-3`}>
                <div className="text-[15px] font-extrabold text-[var(--text)]">لا توجد زيارات مسجلة لعرض تفاصيلها</div>
                <p className="text-[13px] text-[var(--text-muted)]">قم بجدولة زيارة عميل أولاً من خطة السير والزيارات.</p>
                {ctx.can('ORV-106', 'view') && (
                  <button type="button" onClick={() => ctx.go('ORV-106')} className={`${btnPrimary} mx-auto`}>
                    فتح خطة السير والزيارات
                  </button>
                )}
              </div>
            ) : activeVisit && (
              <>
                <div className={`${cardCls} p-3.5 space-y-2`}>
                  <label className="block text-[12px] font-bold text-[var(--text-muted)]">اختر الزيارة المطلوب متابعتها</label>
                  <select className={inputCls} value={activeVisit.id} onChange={(e) => setSelectedVisitId(e.target.value)}>
                    {visits.map((v) => (
                      <option key={v.id} value={v.id}>
                        {(v.party_shop_name || v.party_name)} — {formatDateAr(v.date, ctx.lang)} {v.time} ({visitStatusLabel(v.status)})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Customer Info & Quick Field Links */}
                <div className={`${cardCls} p-3.5 space-y-3`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[16px] font-extrabold text-[var(--text)] truncate">
                        {activeVisit.party_shop_name || activeVisit.party_name}
                      </div>
                      {activeVisit.party_shop_name && activeVisit.party_name && (
                        <div className="text-[12.5px] font-semibold text-[var(--text-muted)] truncate">{activeVisit.party_name}</div>
                      )}
                      <div className="text-[12.5px] text-[var(--text-muted)] mt-0.5 truncate">
                        {[activeVisit.party_city || activeParty?.city, activeVisit.party_address || activeParty?.address].filter(Boolean).join(' · ') || 'لا يوجد عنوان مسجل'}
                      </div>
                    </div>
                    <span className={`px-2.5 py-1 rounded-[var(--r-xs)] text-[11.5px] font-bold shrink-0 ${visitStatusBadge(activeVisit.status)}`}>
                      {visitStatusLabel(activeVisit.status)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {(activeVisit.party_phone || activeParty?.phone) && (
                      <a
                        href={`tel:${activeVisit.party_phone || activeParty?.phone}`}
                        className={`${btnSecondary} min-h-[42px] text-[12.5px] justify-center`}
                      >
                        <Phone className="w-4 h-4 text-[var(--brand)]" />
                        <span dir="ltr" className="font-mono-num">{activeVisit.party_phone || activeParty?.phone}</span>
                      </a>
                    )}
                    {((activeVisit.lat ?? activeParty?.lat) !== null && (activeVisit.lng ?? activeParty?.lng) !== null) && (
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${activeVisit.lat ?? activeParty?.lat},${activeVisit.lng ?? activeParty?.lng}`}
                        target="_blank"
                        rel="noreferrer"
                        className={`${btnSecondary} min-h-[42px] text-[12.5px] justify-center`}
                      >
                        <Navigation className="w-4 h-4 text-[var(--brand)]" />
                        <span>فتح الاتجاهات</span>
                      </a>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[var(--border)]">
                    {ctx.can('ORV-013', 'add') && (
                      <button type="button" onClick={() => ctx.go('ORV-013', { partyId: activeVisit.party_id })} className={`${btnPrimary} min-h-[44px] text-[12.5px]`}>
                        <ShoppingCart className="w-4 h-4" />
                        <span>إنشاء فاتورة بيع</span>
                      </button>
                    )}
                    {ctx.can('ORV-026', 'add') && (
                      <button type="button" onClick={() => ctx.go('ORV-026', { partyId: activeVisit.party_id })} className={`${btnEmerald} min-h-[44px] text-[12.5px]`}>
                        <Banknote className="w-4 h-4" />
                        <span>سند قبض</span>
                      </button>
                    )}
                    {ctx.can('ORV-024', 'view') && (
                      <button type="button" onClick={() => ctx.go('ORV-024', { partyId: activeVisit.party_id })} className={`${btnSecondary} min-h-[42px] text-[12.5px]`}>
                        <FileText className="w-4 h-4" />
                        <span>ملف العميل</span>
                      </button>
                    )}
                    {ctx.can('ORV-108', 'view') && (
                      <button type="button" onClick={() => ctx.go('ORV-108', { partyId: activeVisit.party_id })} className={`${btnSecondary} min-h-[42px] text-[12.5px]`}>
                        <MapPin className="w-4 h-4" />
                        <span>خريطة الجولة</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Visit Details Edit Form */}
                <div className={`${cardCls} p-3.5 space-y-3`}>
                  <h2 className="font-extrabold text-[14.5px] text-[var(--text)]">توثيق الزيارة والحالة</h2>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">التاريخ</label>
                      <input
                        disabled={!canEditVisit}
                        type="date"
                        className={`${inputCls} font-mono-num`}
                        value={detailDate}
                        onChange={(e) => setDetailDate(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">الوقت</label>
                      <input
                        disabled={!canEditVisit}
                        type="time"
                        className={`${inputCls} font-mono-num`}
                        value={detailTime}
                        onChange={(e) => setDetailTime(e.target.value)}
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">الحالة</label>
                      <select
                        disabled={!canEditVisit}
                        className={inputCls}
                        value={detailStatus}
                        onChange={(e) => setDetailStatus(e.target.value as 'planned' | 'done' | 'cancelled')}
                      >
                        <option value="planned">مخططة</option>
                        <option value="done">منجزة</option>
                        <option value="cancelled">ملغاة</option>
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">نتيجة الزيارة</label>
                      <input
                        disabled={!canEditVisit}
                        className={inputCls}
                        value={detailResult}
                        onChange={(e) => setDetailResult(e.target.value)}
                        placeholder="مثال: تم تسليم الطلب وتحصيل الدفعة / العميل غير متواجد"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">ملاحظات إضافية</label>
                      <input
                        disabled={!canEditVisit}
                        className={inputCls}
                        value={detailNotes}
                        onChange={(e) => setDetailNotes(e.target.value)}
                        placeholder="تفاصيل إضافية للمتابعة القادمة..."
                      />
                    </div>
                  </div>
                  {(canEditVisit || canDeleteVisit) && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {canEditVisit && (
                        <button
                          type="button"
                          disabled={detailSaving}
                          onClick={async () => {
                            if (detailSaving) return;
                            setDetailSaving(true);
                            try {
                              const res = await apiFetch<{ queuedOffline?: boolean }>('/api/visits', {
                                method: 'POST',
                                tenantId: ctx.user.tenantId,
                                userId: ctx.user.id,
                                offlineLabel: `تحديث تفاصيل زيارة: ${activeVisit.party_name}`,
                                body: JSON.stringify({
                                  id: activeVisit.id,
                                  date: detailDate,
                                  time: detailTime,
                                  status: detailStatus,
                                  result: detailResult.trim(),
                                  notes: detailNotes.trim(),
                                  _baseSnapshot: {
                                    status: activeVisit.status || 'planned',
                                    result: activeVisit.result || '',
                                    notes: activeVisit.notes || '',
                                  },
                                }),
                              });
                              await ctx.refreshAll();
                              ctx.notify(
                                res.queuedOffline ? 'تم حفظ التعديلات محلياً بانتظار المزامنة' : 'تم حفظ تفاصيل الزيارة بنجاح',
                                res.queuedOffline ? 'warn' : 'ok',
                              );
                            } catch (err) {
                              ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ تفاصيل الزيارة', 'err');
                            } finally {
                              setDetailSaving(false);
                            }
                          }}
                          className={`${btnPrimary} flex-1 disabled:opacity-50`}
                        >
                          {detailSaving ? 'جاري الحفظ...' : 'حفظ تفاصيل الزيارة'}
                        </button>
                      )}
                      {canDeleteVisit && (
                        <button
                          type="button"
                          disabled={detailSaving}
                          onClick={() => setPendingDeleteVisit({ id: activeVisit.id, partyName: activeVisit.party_shop_name || activeVisit.party_name })}
                          className={`${btnDanger} shrink-0 disabled:opacity-50`}
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>حذف</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        ) : sc === 'ORV-108' ? (
          <div className="space-y-3" data-testid="directions-map-screen">
            <div className="grid grid-cols-3 gap-2">
              <div className={`${cardCls} p-2.5 text-center`}>
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">إجمالي المحطات</div>
                <div className="font-mono-num text-[16px] font-extrabold text-[var(--text)] mt-0.5">{formatInt(allMapStops.length)}</div>
              </div>
              <div className={`${cardCls} p-2.5 text-center`}>
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">بإحداثيات GPS</div>
                <div className="font-mono-num text-[16px] font-extrabold text-[var(--income)] mt-0.5">
                  {formatInt(allMapStops.filter((s) => s.lat !== null && s.lng !== null).length)}
                </div>
              </div>
              <div className={`${cardCls} p-2.5 text-center`}>
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">مخططة اليوم</div>
                <div className="font-mono-num text-[16px] font-extrabold text-[var(--brand)] mt-0.5">
                  {formatInt(visitDerivedStops.filter((s) => s.visitStatus === 'planned').length)}
                </div>
              </div>
            </div>

            {multiStopMapsHref && (
              <a
                href={multiStopMapsHref}
                target="_blank"
                rel="noreferrer"
                className={`${btnPrimary} w-full justify-center`}
              >
                <Navigation className="w-4 h-4" />
                <span>فتح مسار الجولة الكامل في خرائط Google ({Math.min(8, routeStopsForMaps.length)})</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}

            <div className={`${cardCls} p-3 space-y-2 no-print`}>
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  className={`${inputCls} ps-9 ${mapSearch ? 'pe-9' : ''}`}
                  value={mapSearch}
                  onChange={(e) => setMapSearch(e.target.value)}
                  placeholder="بحث باسم العميل أو الحي أو المدينة..."
                />
                {mapSearch && (
                  <button
                    type="button"
                    aria-label="مسح البحث"
                    onClick={() => setMapSearch('')}
                    className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className="flex gap-1.5 flex-wrap">
                {(
                  [
                    ['all', 'الكل'],
                    ['planned', 'زيارات مخططة'],
                    ['with_coords', 'لديهم إحداثيات'],
                    ['missing_coords', 'بدون إحداثيات'],
                  ] as const
                ).map(([fid, flabel]) => (
                  <button
                    key={fid}
                    type="button"
                    onClick={() => setMapFilter(fid)}
                    className={`px-2.5 py-1.5 rounded-full text-[11.5px] font-bold cursor-pointer border ${
                      mapFilter === fid
                        ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                        : 'bg-[var(--card)] border-[var(--border)] text-[var(--text-muted)]'
                    }`}
                  >
                    {flabel}
                  </button>
                ))}
              </div>
            </div>

            <div className={listGroupCls}>
              {filteredMapStops.map((stop) => {
                const hasCoords = stop.lat !== null && stop.lng !== null && Number.isFinite(Number(stop.lat)) && Number.isFinite(Number(stop.lng));
                return (
                  <div key={stop.key} className="px-3.5 py-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono-num text-[12px] font-bold text-[var(--text-muted)] shrink-0">#{stop.orderNo}</span>
                          <span className="text-[14.5px] font-extrabold text-[var(--text)] truncate">{stop.name}</span>
                          {stop.visitId && (
                            <span className={`px-2 py-0.5 rounded-[var(--r-xs)] text-[11px] font-bold shrink-0 ${visitStatusBadge(stop.visitStatus)}`}>
                              {visitStatusLabel(stop.visitStatus)}
                            </span>
                          )}
                        </div>
                        <div className="text-[12.5px] text-[var(--text-muted)] mt-0.5 truncate">
                          {[stop.city, stop.address].filter(Boolean).join(' · ') || 'بدون عنوان'}
                          {stop.visitTime ? ` · ${stop.visitTime}` : ''}
                        </div>
                        <div className="text-[11.5px] font-mono-num text-[var(--text-muted)] mt-0.5" dir="ltr">
                          {hasCoords ? `${Number(stop.lat).toFixed(5)}, ${Number(stop.lng).toFixed(5)}` : 'الإحداثيات غير محددة'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {stop.phone && (
                          <a href={`tel:${stop.phone}`} className={`${btnSecondary} min-h-[38px] px-2.5 text-xs`} title="اتصال">
                            <Phone className="w-3.5 h-3.5" />
                          </a>
                        )}
                        {hasCoords && (
                          <a
                            href={`https://www.google.com/maps/dir/?api=1&destination=${stop.lat},${stop.lng}`}
                            target="_blank"
                            rel="noreferrer"
                            className={`${btnPrimary} min-h-[38px] px-2.5 text-xs`}
                          >
                            <Navigation className="w-3.5 h-3.5" />
                            <span>اتجاهات</span>
                          </a>
                        )}
                        {canEditPartyCoords && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditingCoordsParty({
                                id: stop.partyId,
                                name: stop.name,
                                lat: hasCoords ? String(stop.lat) : '',
                                lng: hasCoords ? String(stop.lng) : '',
                              })
                            }
                            className={`${btnSecondary} min-h-[38px] px-2.5 text-xs`}
                          >
                            <MapPin className="w-3.5 h-3.5" />
                            <span>{hasCoords ? 'تعديل الموقع' : 'تحديد الموقع'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {filteredMapStops.length === 0 && (
                <div className="py-6 text-center text-[13.5px] text-[var(--text-muted)]">لا توجد محطات أو عملاء مطابقون للتصفية.</div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {sc === 'ORV-011' && tasksSection}

            <div className={`${cardCls} p-3.5 space-y-3`}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold text-sm text-[var(--text)]">خطة السير والزيارات الميدانية</h2>
                <span className="text-[12px] font-bold text-[var(--text-muted)] font-mono-num">
                  {filteredVisits.length} / {visits.length}
                </span>
              </div>

              {canAddVisit && (
                <div className="space-y-2 p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)]/50 border border-[var(--border)]">
                  <select className={inputCls} value={vPartyId} onChange={(e) => setVPartyId(e.target.value)}>
                    {activeCustomers.length === 0 && <option value="">لا يوجد عملاء نشطون</option>}
                    {activeCustomers.map((p) => (
                      <option key={p.id} value={p.id}>{p.shop_name || p.name}</option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="relative">
                      <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
                      <input type="date" className={`${inputCls} ps-8 font-mono-num text-[13px]`} value={vDate} onChange={(e) => setVDate(e.target.value)} />
                    </div>
                    <input type="time" className={`${inputCls} font-mono-num text-[13px]`} value={vTime} onChange={(e) => setVTime(e.target.value)} />
                  </div>
                  <div className="flex gap-2">
                    <input
                      className={`${inputCls} flex-1 text-[13px]`}
                      value={vNotes}
                      onChange={(e) => setVNotes(e.target.value)}
                      placeholder="غرض الزيارة أو ملاحظة (اختياري)..."
                    />
                    <button
                      type="button"
                      disabled={visitSaving || !vPartyId}
                      onClick={async () => {
                        if (visitSaving || !vPartyId) {
                          if (!vPartyId) ctx.notify('اختر عميلاً لإضافة الزيارة.', 'warn');
                          return;
                        }
                        setVisitSaving(true);
                        try {
                          const partyLabel = ctx.parties.find((p) => p.id === vPartyId)?.name || 'عميل';
                          const clientId =
                            typeof crypto !== 'undefined' && 'randomUUID' in crypto
                              ? crypto.randomUUID()
                              : `visit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                          const res = await apiFetch<{ queuedOffline?: boolean }>('/api/visits', {
                            method: 'POST',
                            tenantId: ctx.user.tenantId,
                            userId: ctx.user.id,
                            offlineLabel: `إضافة زيارة: ${partyLabel}`,
                            body: JSON.stringify({ clientId, partyId: vPartyId, date: vDate, time: vTime, notes: vNotes.trim() }),
                          });
                          setVNotes('');
                          await ctx.refreshAll();
                          ctx.notify(
                            res.queuedOffline ? 'تم حفظ الزيارة محلياً بانتظار المزامنة' : 'تمت إضافة الزيارة',
                            res.queuedOffline ? 'warn' : 'ok',
                          );
                        } catch (err) {
                          ctx.notify(err instanceof Error ? err.message : 'تعذر إضافة الزيارة', 'err');
                        } finally {
                          setVisitSaving(false);
                        }
                      }}
                      className={`${btnPrimary} shrink-0 disabled:opacity-50`}
                    >
                      {visitSaving ? 'جاري الحفظ...' : 'إضافة زيارة'}
                    </button>
                  </div>
                </div>
              )}

              {/* Search & Status/Date Filters */}
              {visits.length > 0 && (
                <div className="space-y-2 no-print">
                  <div className="flex gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                      <input
                        className={`${inputCls} ps-9 ${visitSearch ? 'pe-9' : ''} text-[13px]`}
                        value={visitSearch}
                        onChange={(e) => setVisitSearch(e.target.value)}
                        placeholder="بحث بالعميل أو المدينة أو الملاحظة..."
                      />
                      {visitSearch && (
                        <button
                          type="button"
                          aria-label="مسح البحث"
                          onClick={() => setVisitSearch('')}
                          className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <input
                      type="date"
                      aria-label="تصفية بالتاريخ"
                      className={`${inputCls} w-36 font-mono-num text-[12px]`}
                      value={visitDateFilter}
                      onChange={(e) => setVisitDateFilter(e.target.value)}
                    />
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(
                      [
                        ['all', `الكل (${visits.length})`],
                        ['planned', `مخططة (${visits.filter((v) => (v.status || 'planned') === 'planned').length})`],
                        ['done', `منجزة (${visits.filter((v) => v.status === 'done').length})`],
                        ['cancelled', `ملغاة (${visits.filter((v) => v.status === 'cancelled').length})`],
                      ] as const
                    ).map(([stKey, stLabel]) => (
                      <button
                        key={stKey}
                        type="button"
                        onClick={() => setVisitStatusFilter(stKey)}
                        className={`px-2.5 py-1 rounded-full text-[11.5px] font-bold cursor-pointer border ${
                          visitStatusFilter === stKey
                            ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                            : 'bg-[var(--card)] border-[var(--border)] text-[var(--text-muted)]'
                        }`}
                      >
                        {stLabel}
                      </button>
                    ))}
                    {visitDateFilter && (
                      <button type="button" onClick={() => setVisitDateFilter('')} className="text-[11.5px] font-bold text-[var(--expense)] px-2 cursor-pointer">
                        مسح التاريخ
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="divide-y divide-[var(--border)]">
                {filteredVisits.map((v, i) => (
                  <div key={v.id} className="py-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[15px] font-bold text-[var(--text)]">
                            {v.party_shop_name || v.party_name}
                          </span>
                          <span className={`px-2 py-0.5 rounded-[var(--r-xs)] text-[11px] font-bold ${visitStatusBadge(v.status)}`}>
                            {visitStatusLabel(v.status)}
                          </span>
                        </div>
                        <div className="text-[12px] font-medium text-[var(--text-muted)] mt-0.5 font-mono-num">
                          {formatDateAr(v.date, ctx.lang)} · {v.time}
                          {v.party_city ? ` · ${v.party_city}` : ''}
                        </div>
                        {(v.result || v.notes) && (
                          <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 flex items-center gap-1">
                            {v.status === 'done' && <Check className="w-3.5 h-3.5 text-[var(--income)] shrink-0" />}
                            <span className="truncate">{v.result || v.notes}</span>
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {canReorderRows && (
                          <>
                            <button
                              type="button"
                              disabled={i === 0 || visitReorderBusy}
                              onClick={() => moveVisit(i, -1)}
                              className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[var(--r-sm)] border border-[var(--border)] text-[var(--text-muted)] active:bg-[var(--surface-2)] cursor-pointer disabled:opacity-40"
                              title="أعلى"
                            >
                              <ArrowUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={i === filteredVisits.length - 1 || visitReorderBusy}
                              onClick={() => moveVisit(i, 1)}
                              className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[var(--r-sm)] border border-[var(--border)] text-[var(--text-muted)] active:bg-[var(--surface-2)] cursor-pointer disabled:opacity-40"
                              title="أسفل"
                            >
                              <ArrowDown className="w-4 h-4" />
                            </button>
                          </>
                        )}
                        {ctx.can('ORV-107', 'view') && (
                          <button
                            type="button"
                            onClick={() => ctx.go('ORV-107', { visitId: v.id })}
                            className={`${btnSecondary} min-h-[36px] px-2.5 text-[12px]`}
                          >
                            تفاصيل
                          </button>
                        )}
                        {canEditVisit && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditingVisit({
                                id: v.id,
                                partyId: v.party_id,
                                partyName: v.party_shop_name || v.party_name,
                                date: v.date || getLocalToday(),
                                time: v.time || '10:00',
                                status: v.status || 'planned',
                                result: v.result || '',
                                notes: v.notes || '',
                                origStatus: v.status || 'planned',
                                origResult: v.result || '',
                                origNotes: v.notes || '',
                              })
                            }
                            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[var(--r-sm)] border border-[var(--border)] text-[var(--brand)] cursor-pointer"
                            title="تعديل الزيارة"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDeleteVisit && (
                          <button
                            type="button"
                            onClick={() => setPendingDeleteVisit({ id: v.id, partyName: v.party_shop_name || v.party_name })}
                            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[var(--r-sm)] border border-[var(--border)] text-[var(--expense)] cursor-pointer"
                            title="حذف الزيارة"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {v.lat && v.lng && (
                          <a href={`https://www.google.com/maps/dir/?api=1&destination=${v.lat},${v.lng}`} target="_blank" rel="noreferrer" className={`${btnSecondary} min-h-[36px] px-2 text-[12px]`}>
                            <MapPin className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    </div>
                    {canEditVisit && (v.status || 'planned') === 'planned' && (
                      <div className="flex items-center gap-2">
                        <input
                          className={`${inputCls} text-[13.5px] py-1.5 min-h-[42px] flex-1 min-w-0`}
                          value={visitNotesDraft[v.id] ?? ''}
                          onChange={(e) => setVisitNotesDraft((prev) => ({ ...prev, [v.id]: e.target.value }))}
                          placeholder="نتيجة / ملاحظة..."
                        />
                        <button
                          type="button"
                          disabled={visitActionBusyId === v.id}
                          onClick={async () => {
                            if (visitActionBusyId === v.id) return;
                            setVisitActionBusyId(v.id);
                            try {
                              const note = (visitNotesDraft[v.id] || '').trim() || 'تمت الزيارة';
                              const res = await apiFetch<{ queuedOffline?: boolean }>('/api/visits', {
                                method: 'POST',
                                tenantId: ctx.user.tenantId,
                                userId: ctx.user.id,
                                offlineLabel: `إتمام زيارة: ${v.party_name || v.id}`,
                                body: JSON.stringify({
                                  id: v.id,
                                  status: 'done',
                                  result: note,
                                  notes: note,
                                  _baseSnapshot: {
                                    status: v.status || 'planned',
                                    result: v.result || '',
                                    notes: v.notes || '',
                                  },
                                }),
                              });
                              setVisitNotesDraft((prev) => {
                                const next = { ...prev };
                                delete next[v.id];
                                return next;
                              });
                              await ctx.refreshAll();
                              ctx.notify(
                                res.queuedOffline ? 'تم حفظ إتمام الزيارة محلياً بانتظار المزامنة' : 'تم تسجيل إتمام الزيارة',
                                res.queuedOffline ? 'warn' : 'ok',
                              );
                            } catch (err) {
                              ctx.notify(err instanceof Error ? err.message : 'تعذر تسجيل الزيارة', 'err');
                            } finally {
                              setVisitActionBusyId(null);
                            }
                          }}
                          className={`${btnEmerald} min-h-[42px] px-3.5 text-[13px] shrink-0 disabled:opacity-50`}
                        >
                          {visitActionBusyId === v.id ? 'جاري الحفظ...' : 'إتمام'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {filteredVisits.length === 0 && (
                  <div className="py-5 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                    {visits.length === 0 ? 'لا توجد زيارات مجدولة اليوم.' : 'لا توجد زيارات مطابقة للبحث أو التصفية.'}
                  </div>
                )}
              </div>
            </div>

            {sc !== 'ORV-011' && tasksSection}
          </div>
        )}

        {/* Edit Visit Sheet */}
        <BottomSheet
          open={Boolean(editingVisit)}
          title="تعديل بيانات الزيارة"
          onClose={() => !visitSaving && setEditingVisit(null)}
          footer={
            editingVisit && (
              <div className="w-full grid grid-cols-2 gap-2">
                <button type="button" disabled={visitSaving} onClick={() => setEditingVisit(null)} className={btnSecondary}>إلغاء</button>
                <button
                  type="button"
                  disabled={visitSaving}
                  onClick={async () => {
                    if (!editingVisit || visitSaving) return;
                    setVisitSaving(true);
                    try {
                      await apiFetch('/api/visits', {
                        method: 'POST',
                        body: JSON.stringify({
                          id: editingVisit.id,
                          partyId: editingVisit.partyId,
                          date: editingVisit.date,
                          time: editingVisit.time,
                          status: editingVisit.status,
                          result: editingVisit.result.trim(),
                          notes: editingVisit.notes.trim(),
                          _baseSnapshot: {
                            status: editingVisit.origStatus,
                            result: editingVisit.origResult,
                            notes: editingVisit.origNotes,
                          },
                        }),
                      });
                      setEditingVisit(null);
                      await ctx.refreshAll();
                      ctx.notify('تم تحديث الزيارة بنجاح', 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر تعديل الزيارة', 'err');
                    } finally {
                      setVisitSaving(false);
                    }
                  }}
                  className={`${btnPrimary} disabled:opacity-50`}
                >
                  {visitSaving ? 'جاري الحفظ...' : 'حفظ التعديل'}
                </button>
              </div>
            )
          }
        >
          {editingVisit && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">العميل</label>
                <select className={inputCls} value={editingVisit.partyId} onChange={(e) => setEditingVisit({ ...editingVisit, partyId: e.target.value })}>
                  {activeCustomers.map((p) => (
                    <option key={p.id} value={p.id}>{p.shop_name || p.name}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold mb-1">التاريخ</label>
                  <input type="date" className={`${inputCls} font-mono-num`} value={editingVisit.date} onChange={(e) => setEditingVisit({ ...editingVisit, date: e.target.value })} />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">الوقت</label>
                  <input type="time" className={`${inputCls} font-mono-num`} value={editingVisit.time} onChange={(e) => setEditingVisit({ ...editingVisit, time: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">الحالة</label>
                <select className={inputCls} value={editingVisit.status} onChange={(e) => setEditingVisit({ ...editingVisit, status: e.target.value })}>
                  <option value="planned">مخططة</option>
                  <option value="done">منجزة</option>
                  <option value="cancelled">ملغاة</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">النتيجة</label>
                <input className={inputCls} value={editingVisit.result} onChange={(e) => setEditingVisit({ ...editingVisit, result: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">ملاحظات</label>
                <input className={inputCls} value={editingVisit.notes} onChange={(e) => setEditingVisit({ ...editingVisit, notes: e.target.value })} />
              </div>
            </div>
          )}
        </BottomSheet>

        {/* Edit Customer GPS Coordinates Sheet (ORV-108) */}
        <BottomSheet
          open={Boolean(editingCoordsParty)}
          title={`تحديد إحداثيات: ${editingCoordsParty?.name || ''}`}
          onClose={() => !coordsSaving && setEditingCoordsParty(null)}
          footer={
            editingCoordsParty && (
              <div className="w-full grid grid-cols-2 gap-2">
                <button type="button" disabled={coordsSaving} onClick={() => setEditingCoordsParty(null)} className={btnSecondary}>إلغاء</button>
                <button
                  type="button"
                  disabled={coordsSaving}
                  onClick={async () => {
                    if (!editingCoordsParty || coordsSaving) return;
                    const latNum = Number(editingCoordsParty.lat);
                    const lngNum = Number(editingCoordsParty.lng);
                    if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90 || !Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
                      ctx.notify('أدخل خط عرض (-90 إلى 90) وخط طول (-180 إلى 180) صحيحين.', 'warn');
                      return;
                    }
                    setCoordsSaving(true);
                    try {
                      await apiFetch('/api/parties', {
                        method: 'POST',
                        body: JSON.stringify({ id: editingCoordsParty.id, lat: latNum, lng: lngNum }),
                      });
                      setEditingCoordsParty(null);
                      await ctx.refreshAll();
                      ctx.notify('تم حفظ موقع العميل بنجاح', 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ الإحداثيات', 'err');
                    } finally {
                      setCoordsSaving(false);
                    }
                  }}
                  className={`${btnPrimary} disabled:opacity-50`}
                >
                  {coordsSaving ? 'جاري الحفظ...' : 'حفظ الموقع'}
                </button>
              </div>
            )
          }
        >
          {editingCoordsParty && (
            <div className="space-y-3">
              <button
                type="button"
                disabled={gpsLoading}
                onClick={() => {
                  if (typeof navigator === 'undefined' || !navigator.geolocation) {
                    ctx.notify('ميزة تحديد الموقع GPS غير مدعومة على هذا المتصفح.', 'warn');
                    return;
                  }
                  setGpsLoading(true);
                  navigator.geolocation.getCurrentPosition(
                    (pos) => {
                      setEditingCoordsParty((prev) =>
                        prev ? { ...prev, lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6) } : prev,
                      );
                      setGpsLoading(false);
                      ctx.notify('تم التقاط الإحداثيات الحالية بنجاح', 'ok');
                    },
                    () => {
                      setGpsLoading(false);
                      ctx.notify('تعذر التقاط الموقع تلقائياً. يرجى السماح بصلاحية الموقع أو إدخال الإحداثيات يدوياً.', 'err');
                    },
                    { enableHighAccuracy: true, timeout: 10000 },
                  );
                }}
                className={`${btnSecondary} w-full`}
              >
                <LocateFixed className="w-4 h-4 text-[var(--brand)]" />
                <span>{gpsLoading ? 'جاري التقاط موقعك...' : 'استخدام موقعي الحالي (GPS)'}</span>
              </button>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold mb-1">خط العرض (Latitude)</label>
                  <input
                    dir="ltr"
                    type="number"
                    step="any"
                    className={`${inputCls} font-mono-num`}
                    value={editingCoordsParty.lat}
                    onChange={(e) => setEditingCoordsParty({ ...editingCoordsParty, lat: e.target.value })}
                    placeholder="24.7136"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">خط الطول (Longitude)</label>
                  <input
                    dir="ltr"
                    type="number"
                    step="any"
                    className={`${inputCls} font-mono-num`}
                    value={editingCoordsParty.lng}
                    onChange={(e) => setEditingCoordsParty({ ...editingCoordsParty, lng: e.target.value })}
                    placeholder="46.6753"
                  />
                </div>
              </div>
            </div>
          )}
        </BottomSheet>

        <ConfirmSheet
          open={Boolean(pendingDeleteVisit)}
          title="تأكيد حذف الزيارة"
          message={`هل أنت متأكد من حذف زيارة (${pendingDeleteVisit?.partyName || ''})؟`}
          confirmLabel="حذف الزيارة"
          cancelLabel="تراجع"
          tone="danger"
          busy={deleteBusy}
          onCancel={() => setPendingDeleteVisit(null)}
          onConfirm={async () => {
            if (!pendingDeleteVisit) return;
            setDeleteBusy(true);
            try {
              await apiFetch(`/api/visits/${pendingDeleteVisit.id}`, { method: 'DELETE' });
              setPendingDeleteVisit(null);
              await ctx.refreshAll();
              ctx.notify('تم حذف الزيارة بنجاح', 'ok');
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر حذف الزيارة', 'err');
            } finally {
              setDeleteBusy(false);
            }
          }}
        />

        <ConfirmSheet
          open={Boolean(pendingDeleteTask)}
          title="تأكيد حذف المهمة"
          message={`هل أنت متأكد من حذف المهمة (${pendingDeleteTask?.title || ''})؟`}
          confirmLabel="حذف المهمة"
          cancelLabel="تراجع"
          tone="danger"
          busy={deleteBusy}
          onCancel={() => setPendingDeleteTask(null)}
          onConfirm={async () => {
            if (!pendingDeleteTask) return;
            setDeleteBusy(true);
            try {
              await apiFetch(`/api/tasks/${pendingDeleteTask.id}`, { method: 'DELETE' });
              setPendingDeleteTask(null);
              await ctx.refreshAll();
              ctx.notify('تم حذف المهمة', 'ok');
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر حذف المهمة', 'err');
            } finally {
              setDeleteBusy(false);
            }
          }}
        />
      </div>
    );
  }

  // ==================== ORV-141 ADMINISTRATIVE & FINANCE UNITS HUB ====================
  if (sc === 'ORV-141') {
    const cashAndBank = Number(ctx.accounting?.balanceSheet?.cash || 0) + Number(ctx.accounting?.balanceSheet?.bank || 0) || Number(ctx.dashboard?.metrics?.cashTotal || 0);
    const bankBal = Number(ctx.accounting?.balanceSheet?.bank || 0);
    const unitCards = [
      {
        code: 'ORV-071',
        title: 'الصناديق والبنوك',
        value: formatMoney(cashAndBank, curr, ctx.lang),
        caption: 'أرصدة الصناديق والحسابات البنكية والتحويلات',
        tone: 'income' as const,
        icon: <Wallet className="w-5 h-5" />,
      },
      {
        code: 'ORV-076',
        title: 'التسوية البنكية',
        value: bankBal > 0 ? formatMoney(bankBal, curr, ctx.lang) : 'مطابقة فورية',
        caption: 'مطابقة كشف البنك مع رصيد الدفاتر',
        tone: 'brand' as const,
        icon: <Banknote className="w-5 h-5" />,
      },
      {
        code: 'ORV-109',
        title: 'المندوبون والأهداف',
        value: `${ctx.targetsBundle?.targets?.length || 0} هدف نشط`,
        caption: 'الأهداف الشهرية والعمولات والمطلوب يومياً',
        tone: 'gold' as const,
        icon: <Target className="w-5 h-5" />,
      },
      {
        code: 'ORV-106',
        title: 'خطة السير والزيارات',
        value: `${ctx.ops?.visits?.length || 0} زيارة`,
        caption: 'جدولة وتنفيذ زيارات المندوبين الميدانية',
        tone: 'info' as const,
        icon: <MapPin className="w-5 h-5" />,
      },
      {
        code: 'ORV-085',
        title: 'العمولات والأداء',
        value: `${ctx.settings.commissionRate || 2.5}%`,
        caption: 'احتساب العمولات ومقارنة إنجاز الفريق',
        tone: 'income' as const,
        icon: <TrendingUp className="w-5 h-5" />,
      },
      {
        code: 'ORV-126',
        title: 'الأصول الثابتة',
        value: `${ctx.ops?.assets?.length || 0} أصل`,
        caption: 'سجل الأصول الثابتة والإهلاك الدوري',
        tone: 'warning' as const,
        icon: <Building2 className="w-5 h-5" />,
      },
      {
        code: 'ORV-096',
        title: 'مراكز التكلفة',
        value: `${ctx.accounting?.costCenters?.length || ctx.ops?.branches?.length || 0} مركز`,
        caption: 'توزيع التكاليف والإيرادات على الفروع',
        tone: 'info' as const,
        icon: <Layers className="w-5 h-5" />,
      },
      {
        code: 'ORV-098',
        title: 'مركز التقارير',
        value: 'تقارير شاملة',
        caption: 'تقارير المبيعات والأرباح والضرائب وأعمار الديون',
        tone: 'brand' as const,
        icon: <BarChart3 className="w-5 h-5" />,
      },
      {
        code: 'ORV-097',
        title: 'إقفال الفترات',
        value: `${ctx.accounting?.closedPeriods?.length || 0} فترة مقفلة`,
        caption: 'مراجعة وإقفال الفترات المحاسبية بأمان',
        tone: 'neutral' as const,
        icon: <Lock className="w-5 h-5" />,
      },
    ].filter((u) => ctx.can(u.code, 'view'));

    const DirChevron = ctx.lang === 'ar' ? ChevronLeft : ChevronRight;
    return (
      <div className="space-y-3" data-screen-code="ORV-141">
        <ScreenHeader
          code="ORV-141"
          title="الوحدات الإدارية والمالية"
          subtitle="روابط مباشرة للصناديق والبنوك، المندوبين والأهداف، الأصول، مراكز التكلفة، والتقارير"
          lang={ctx.lang}
        />

        <div className={listGroupCls} data-testid="admin-finance-units-grid">
          {unitCards.map((u) => (
            <button
              key={u.code}
              type="button"
              data-testid={`admin-unit-card-${u.code}`}
              onClick={() => ctx.go(u.code)}
              className="w-full min-h-[60px] px-3.5 py-3 text-start flex items-center justify-between gap-3 active:bg-[var(--surface-2)]/60 cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-10 h-10 rounded-[var(--r-tile)] bg-[var(--surface-2)] text-[var(--brand)] inline-flex items-center justify-center shrink-0">
                  {u.icon}
                </span>
                <div className="min-w-0">
                  <div className="text-[15px] font-extrabold text-[var(--text)] leading-snug">{u.title}</div>
                  <div className="text-[12.5px] font-medium text-[var(--text-muted)] leading-snug mt-0.5">{u.caption}</div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[14px] font-extrabold tabular-nums text-[var(--brand)]">{u.value}</span>
                <DirChevron className="w-4 h-4 text-[var(--text-muted)]" />
              </div>
            </button>
          ))}
        </div>
      </div>
    );
  }

  // ==================== ORV-077 COMPANY ACTIVITY HUB ====================
  if (sc === 'ORV-077') {
    const docsList = ctx.docs || [];
    const auditList = ctx.ops?.audit || [];
    const empsList = ctx.ops?.employees || [];
    const branchesList = ctx.ops?.branches || [];

    const resolveDocCategory = (k: string): CompanyActivityEntry['category'] => {
      if (['receipt', 'installment_payment', 'collection'].includes(k)) return 'collections';
      if (['purchase', 'purchase_return', 'order', 'payment'].includes(k)) return 'purchases';
      if (k === 'expense') return 'expenses';
      if (['custody_reinforce', 'custody_deliver', 'load', 'custody_goods'].includes(k)) return 'custody';
      if (['stock_transfer', 'transfer', 'stocktake', 'isolate', 'damage'].includes(k)) return 'inventory';
      if (['manual_journal', 'depreciation', 'asset_buy', 'asset_disposal', 'shift_close', 'opening', 'period_close', 'payroll', 'loan'].includes(k)) {
        return 'accounting';
      }
      return 'sales';
    };

    const resolveDocTarget = (k: string, cat: CompanyActivityEntry['category']): string => {
      if (k === 'payment') return 'ORV-034';
      if (k === 'sale_return') return 'ORV-021';
      if (k === 'purchase_return') return 'ORV-039';
      if (k === 'payroll' || k === 'loan') return 'ORV-084';
      if (cat === 'collections') return 'ORV-027';
      if (cat === 'purchases') return 'ORV-036';
      if (cat === 'expenses') return 'ORV-067';
      if (cat === 'custody') return 'ORV-058';
      if (cat === 'inventory') return 'ORV-044';
      if (cat === 'accounting') return 'ORV-090';
      return 'ORV-012';
    };

    const parseSortTs = (val?: string | null): number => {
      if (!val) return 0;
      const ms = Date.parse(val);
      return Number.isFinite(ms) ? ms : 0;
    };

    const docEntries: CompanyActivityEntry[] = docsList.map((d) => {
      const k = d.kind || '';
      const cat = resolveDocCategory(k);
      const targetScreen = resolveDocTarget(k, cat);
      const repEmp = d.rep_id ? empsList.find((e) => e.id === d.rep_id) : null;
      const partyEmp = !repEmp && d.party_id ? empsList.find((e) => e.id === d.party_id) : null;
      const actorName = repEmp?.name || (d.rep_id ? 'مندوب المبيعات' : 'الإدارة التشغيلية');
      const rawDate = (d.date || d.posted_at || d.created_at || '').slice(0, 10);
      const tsSource = d.posted_at || d.created_at || d.date;
      return {
        id: `doc-${d.id}`,
        category: cat,
        title: `${labelKind(d.kind, ctx.lang)} · ${d.code}`,
        subtitle: d.party_name || partyEmp?.name || d.memo || (d.status === 'draft' ? 'مسودة غير مرحلة' : 'عملية معتمدة'),
        actor: actorName,
        rawDate,
        sortTs: parseSortTs(tsSource),
        dateStr: formatDateAr(d.posted_at || d.date || d.created_at, ctx.lang),
        docStatus: d.status,
        branchId: d.branch_id || null,
        amount: d.total,
        currency: d.currency || curr,
        targetScreen,
        detailNote: d.memo || d.reason || undefined,
      };
    });

    const auditEntries: CompanyActivityEntry[] = auditList.map((a) => ({
      id: `aud-${a.id}`,
      category: 'audit',
      title: `${labelAuditAction(a.action)} · ${labelAuditEntity(a.entity)}`,
      subtitle: a.reason || `تم بواسطة ${a.user_name}`,
      actor: a.user_name,
      rawDate: (a.at || '').slice(0, 10),
      sortTs: parseSortTs(a.at),
      dateStr: `${formatDateAr(a.at, ctx.lang)} ${a.at.slice(11, 16)}`,
      targetScreen: 'ORV-078',
      detailNote: a.reason || undefined,
    }));

    const mergedFeed = [...docEntries, ...auditEntries].sort((a, b) => b.sortTs - a.sortTs);
    const actorsList = Array.from(new Set(mergedFeed.map((item) => item.actor).filter(Boolean)));
    const q = auditQ.trim().toLowerCase();
    const filteredFeed = mergedFeed.filter((item) => {
      if (activityCategory !== 'all' && item.category !== activityCategory) return false;
      if (actFrom && item.rawDate && item.rawDate < actFrom) return false;
      if (actTo && item.rawDate && item.rawDate > actTo) return false;
      if (actBranch && item.branchId !== actBranch) return false;
      if (actActor && item.actor !== actActor) return false;
      if (!q) return true;
      return `${item.title} ${item.subtitle} ${item.actor} ${item.detailNote || ''}`.toLowerCase().includes(q);
    });
    const totalValueFiltered = filteredFeed.reduce((s, item) => s + Number(item.amount || 0), 0);
    const isActivityLoading = !ctx.ops && docsList.length === 0;

    const subMenus = [
      { code: 'ORV-012', title: 'حركة المبيعات', icon: <ShoppingCart className="w-4 h-4" /> },
      { code: 'ORV-027', title: 'حركة التحصيل', icon: <Banknote className="w-4 h-4" /> },
      { code: 'ORV-036', title: 'حركة المشتريات', icon: <ShoppingBag className="w-4 h-4" /> },
      { code: 'ORV-067', title: 'المصروفات', icon: <Wallet className="w-4 h-4" /> },
      { code: 'ORV-058', title: 'حركة العهد', icon: <Briefcase className="w-4 h-4" /> },
      { code: 'ORV-044', title: 'حركة المخزون', icon: <Package className="w-4 h-4" /> },
      { code: 'ORV-078', title: 'سجل التدقيق', icon: <ClipboardCheck className="w-4 h-4" /> },
    ].filter((s) => ctx.can(s.code, 'view'));

    const categories: Array<{ id: typeof activityCategory; label: string }> = [
      { id: 'all', label: `الكل (${mergedFeed.length})` },
      { id: 'sales', label: 'المبيعات' },
      { id: 'collections', label: 'التحصيل' },
      { id: 'purchases', label: 'المشتريات' },
      { id: 'expenses', label: 'المصروفات' },
      { id: 'custody', label: 'العهد' },
      { id: 'inventory', label: 'المخزون' },
      { id: 'accounting', label: 'المحاسبة' },
      { id: 'audit', label: 'التدقيق' },
    ];

    const hasActiveFilters = Boolean(auditQ || actFrom || actTo || actBranch || actActor || activityCategory !== 'all');

    return (
      <div className="space-y-3" data-screen-code="ORV-077">
        <ScreenHeader
          code="ORV-077"
          title="سجل حركة الشركة"
          subtitle="متابعة العمليات اليومية والتدفق الزمني عبر جميع الأقسام"
          lang={ctx.lang}
          actions={<PrintButton />}
        />

        {/* Compact Quick-Jump Strip */}
        {subMenus.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5" aria-label="روابط سريعة">
            {subMenus.map((s) => (
              <button
                key={s.code}
                type="button"
                data-testid={`company-activity-sub-${s.code}`}
                onClick={() => ctx.go(s.code)}
                className="inline-flex items-center gap-1.5 min-h-[48px] px-3 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface)] active:border-[var(--brand)] text-xs font-semibold text-[var(--text)] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <span className="text-[var(--brand)]">{s.icon}</span>
                <span>{s.title}</span>
              </button>
            ))}
          </div>
        )}

        {/* KPI Summary */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className={`${cardCls} p-3`}>
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">العمليات المطابقة</div>
            <div className="font-extrabold text-[18px] tabular-nums text-[var(--text)] mt-0.5">{formatInt(filteredFeed.length)}</div>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">إجمالي القيم المالية</div>
            <div className="font-extrabold text-[18px] tabular-nums text-[var(--brand)] mt-0.5">{formatMoney(totalValueFiltered, curr, ctx.lang)}</div>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className={`${cardCls} p-3.5 space-y-2.5`}>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setActivityCategory(cat.id);
                  setActLimit(40);
                }}
                className={`min-h-[48px] px-3 rounded-[var(--r-sm)] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activityCategory === cat.id
                    ? 'bg-[var(--primary-solid)] text-[var(--on-primary)]'
                    : 'bg-[var(--surface-2)] text-[var(--text-muted)] active:text-[var(--text)] border border-[var(--border)]'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                className={`${inputCls} ps-9 ${auditQ ? 'pe-10' : ''}`}
                value={auditQ}
                onChange={(e) => setAuditQ(e.target.value)}
                placeholder="بحث في الحركات، الفواتير، العملاء، المنفذين..."
              />
              {auditQ && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setAuditQ('')}
                  className="absolute end-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-[var(--r-xs)] inline-flex items-center justify-center text-[var(--text-muted)] active:text-[var(--text)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setActAdvOpen((v) => !v)}
              className={`${btnSecondary} shrink-0 px-3 text-xs ${actAdvOpen || actFrom || actTo || actBranch || actActor ? 'border-[var(--brand)] text-[var(--brand)]' : ''}`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>تصفية{(actFrom || actTo || actBranch || actActor) ? ' •' : ''}</span>
            </button>
          </div>
          {(actAdvOpen || Boolean(actFrom || actTo || actBranch || actActor)) && (
            <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--border)]">
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">من تاريخ</label>
                <input type="date" className={inputCls} value={actFrom} onChange={(e) => setActFrom(e.target.value)} />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">إلى تاريخ</label>
                <input type="date" className={inputCls} value={actTo} onChange={(e) => setActTo(e.target.value)} />
              </div>
              {branchesList.length > 1 && (
                <div className="col-span-2 space-y-1">
                  <select className={inputCls} value={actBranch} onChange={(e) => setActBranch(e.target.value)} aria-label="تصفية بالفرع">
                    <option value="">كل الفروع</option>
                    {branchesList.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                  {actBranch && (
                    <div className="text-[11px] text-[var(--text-muted)]">
                      ملاحظة: سجلات التدقيق الإدارية عامة على مستوى المنشأة ولا تظهر عند التصفية بفرع محدد.
                    </div>
                  )}
                </div>
              )}
              <select
                className={`${inputCls} col-span-2`}
                value={actActor}
                onChange={(e) => setActActor(e.target.value)}
                aria-label="تصفية بالمنفذ"
              >
                <option value="">كل المنفذين / الموظفين</option>
                {actorsList.map((actor) => (
                  <option key={actor} value={actor}>
                    {actor}
                  </option>
                ))}
              </select>
            </div>
          )}
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setAuditQ('');
                setActivityCategory('all');
                setActFrom('');
                setActTo('');
                setActBranch('');
                setActActor('');
                setActLimit(40);
                setActAdvOpen(false);
              }}
              className={`${btnSecondary} w-full text-xs`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>مسح التصفية</span>
            </button>
          )}
        </div>

        {/* Interactive Unified Activity Timeline */}
        <div className={listGroupCls} data-testid="company-activity-feed">
          {ctx.opsError && !ctx.ops ? (
            <div className="p-5 text-center space-y-2.5">
              <div className="text-[13.5px] font-semibold text-[var(--expense)]">{ctx.opsError}</div>
              <button type="button" onClick={() => void ctx.refreshAll()} className={btnSecondary}>
                <RefreshCw className="w-4 h-4" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          ) : isActivityLoading ? (
            <div className="p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">جاري تحميل سجل الحركة...</div>
          ) : (
            <>
              {filteredFeed.slice(0, actLimit).map((item) => {
                const amountColor =
                  item.docStatus === 'void'
                    ? 'text-[var(--text-muted)] line-through'
                    : item.category === 'expenses' || item.category === 'purchases'
                      ? 'text-[var(--expense)]'
                      : item.category === 'custody' || item.category === 'inventory'
                        ? 'text-[var(--brand)]'
                        : 'text-[var(--income)]';
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedActivity(item)}
                    className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-start active:bg-[var(--surface-2)]/70 cursor-pointer transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <Activity className="w-4 h-4 text-[var(--brand)] shrink-0" />
                        <span className="text-[14.5px] font-bold text-[var(--text)] leading-snug truncate">{item.title}</span>
                        {item.docStatus && item.docStatus !== 'posted' && (
                          <span className={`text-[11px] font-bold shrink-0 ${item.docStatus === 'void' ? 'text-[var(--expense)]' : 'text-[var(--warning)]'}`}>
                            {item.docStatus === 'draft' ? 'مسودة' : item.docStatus === 'void' ? 'ملغى/معكوس' : item.docStatus}
                          </span>
                        )}
                      </div>
                      <div className="text-[13px] font-medium text-[var(--text-muted)] leading-snug truncate">{item.subtitle}</div>
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)] flex flex-wrap items-center gap-1.5">
                        <span>{item.actor}</span>
                        <span>·</span>
                        <span dir="ltr" className="tabular-nums">{item.dateStr}</span>
                      </div>
                    </div>
                    {typeof item.amount === 'number' && (
                      <div className={`text-end shrink-0 font-extrabold text-[15px] tabular-nums ${amountColor}`}>
                        {formatMoney(item.amount, item.currency || curr, ctx.lang)}
                      </div>
                    )}
                  </button>
                );
              })}
              {filteredFeed.length === 0 && (
                <div className="p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">لا توجد حركات مطابقة للبحث أو التصنيف المحدد.</div>
              )}
            </>
          )}
        </div>

        {filteredFeed.length > actLimit && (
          <button type="button" onClick={() => setActLimit((n) => n + 40)} className={`${btnSecondary} w-full text-xs`}>
            عرض المزيد ({filteredFeed.length - actLimit} متبقية)
          </button>
        )}

        <BottomSheet
          open={Boolean(selectedActivity)}
          onClose={() => setSelectedActivity(null)}
          title={selectedActivity?.title || 'تفاصيل الحركة'}
          subtitle={selectedActivity?.subtitle}
        >
          {selectedActivity && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="text-[11px] text-[var(--text-muted)]">المنفذ</div>
                  <div className="font-bold mt-0.5 text-[var(--text)]">{selectedActivity.actor}</div>
                </div>
                <div className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="text-[11px] text-[var(--text-muted)]">التاريخ</div>
                  <div dir="ltr" className="font-bold tabular-nums mt-0.5 text-end text-[var(--text)]">{selectedActivity.dateStr}</div>
                </div>
              </div>
              {typeof selectedActivity.amount === 'number' && (
                <div className="p-3 rounded-[var(--r-tile)] bg-[var(--brand-soft)] border border-[var(--brand)]/25 flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text)]">القيمة المالية</span>
                  <span className="font-bold text-base tabular-nums text-[var(--brand)]">
                    {formatMoney(selectedActivity.amount, selectedActivity.currency || curr, ctx.lang)}
                  </span>
                </div>
              )}
              {selectedActivity.detailNote && (
                <div className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] text-xs text-[var(--text-muted)]">
                  {selectedActivity.detailNote}
                </div>
              )}
              {ctx.can(selectedActivity.targetScreen, 'view') && (
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedActivity.targetScreen;
                    setSelectedActivity(null);
                    ctx.go(target);
                  }}
                  className={`${btnPrimary} w-full`}
                >
                  الانتقال إلى القسم المختص
                </button>
              )}
            </div>
          )}
        </BottomSheet>
      </div>
    );
  }

  // ==================== ORV-078 AUDIT TRAIL ====================
  if (sc === 'ORV-078') {
    const rawAudit = ctx.ops?.audit || [];
    const isAuditLoading = !ctx.ops;
    const actionOptions: Array<{ id: string; label: string; actions?: string[] }> = [
      { id: 'all', label: 'الكل' },
      { id: 'post', label: 'ترحيل وإغلاق', actions: ['post_doc', 'daily_close', 'bank_reconcile', 'custody_settle', 'save_draft'] },
      { id: 'void', label: 'عكس/إلغاء/حذف', actions: ['void_doc', 'reverse_doc', 'delete', 'delete_user', 'delete_apikey', 'delete_draft', 'delete_snapshot'] },
      { id: 'create', label: 'إضافة', actions: ['add', 'add_user', 'create_apikey', 'create_target', 'create_snapshot', 'add_leave'] },
      {
        id: 'update',
        label: 'تعديل وصلاحيات',
        actions: [
          'edit',
          'edit_user',
          'edit_branch',
          'update_matrix',
          'update_user_perms',
          'assign_role',
          'toggle_user',
          'toggle_apikey',
          'update_settings',
          'update_dashboard_layout',
          'update_commission_tiers',
          'password_change',
          'password_reset',
          'reopen_period',
          'revise_target',
          'archive_target',
        ],
      },
      { id: 'approve', label: 'اعتماد/رفض', actions: ['approval_approved', 'approval_rejected'] },
    ];
    const entityOptions = Array.from(new Set(rawAudit.map((a) => a.entity).filter(Boolean))).sort();
    const parseAuditObj = (raw: string | null): Record<string, unknown> | null => {
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const clean: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (k.toLowerCase().includes('password')) continue;
            clean[k] = v;
          }
          return clean;
        }
        return null;
      } catch {
        return null;
      }
    };

    const selectedGroup = actionOptions.find((o) => o.id === auditActionFilter);
    const rows = rawAudit.filter((a) => {
      if (auditActionFilter !== 'all') {
        if (selectedGroup?.actions) {
          if (!selectedGroup.actions.includes(a.action)) return false;
        } else if (a.action !== auditActionFilter) {
          return false;
        }
      }
      if (auditEntityFilter !== 'all' && a.entity !== auditEntityFilter) return false;
      const dStr = (a.at || '').slice(0, 10);
      if (actFrom && dStr < actFrom) return false;
      if (actTo && dStr > actTo) return false;
      if (!auditQ.trim()) return true;
      const q = auditQ.trim().toLowerCase();
      return `${a.action} ${labelAuditAction(a.action)} ${a.entity} ${labelAuditEntity(a.entity)} ${a.user_name} ${a.reason || ''}`
        .toLowerCase()
        .includes(q);
    });
    const hasAuditFilters = Boolean(auditActionFilter !== 'all' || auditEntityFilter !== 'all' || actFrom || actTo || auditQ.trim());

    const beforeParsed = selectedAudit ? parseAuditObj(selectedAudit.before_json) : null;
    const afterParsed = selectedAudit ? parseAuditObj(selectedAudit.after_json) : null;
    const diffKeys = Array.from(new Set([...Object.keys(beforeParsed || {}), ...Object.keys(afterParsed || {})]));

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <div className="flex items-center gap-2">
              {ctx.can('ORV-077', 'view') && (
                <button type="button" onClick={() => ctx.go('ORV-077')} className={btnSecondary}>
                  حركة الشركة
                </button>
              )}
              <PrintButton />
            </div>
          }
        />
        <div className={`${cardCls} p-3.5 space-y-2.5`}>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {actionOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setAuditActionFilter(opt.id);
                  setAuditLimit(80);
                }}
                className={`min-h-[48px] px-3 rounded-[var(--r-sm)] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  auditActionFilter === opt.id
                    ? 'bg-[var(--primary-solid)] text-[var(--on-primary)]'
                    : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--border)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                className={`${inputCls} ps-9 ${auditQ ? 'pe-10' : ''}`}
                value={auditQ}
                onChange={(e) => {
                  setAuditQ(e.target.value);
                  setAuditLimit(80);
                }}
                placeholder="بحث في العمليات، المستخدمين، الأسباب..."
              />
              {auditQ && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => {
                    setAuditQ('');
                    setAuditLimit(80);
                  }}
                  className="absolute end-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-[var(--r-xs)] inline-flex items-center justify-center text-[var(--text-muted)] active:text-[var(--text)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setActAdvOpen((v) => !v)}
              className={`${btnSecondary} shrink-0 px-3 text-xs ${actAdvOpen || actFrom || actTo || auditEntityFilter !== 'all' ? 'border-[var(--brand)] text-[var(--brand)]' : ''}`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>تصفية{(actFrom || actTo || auditEntityFilter !== 'all') ? ' •' : ''}</span>
            </button>
          </div>
          {(actAdvOpen || Boolean(actFrom || actTo || auditEntityFilter !== 'all')) && (
            <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--border)]">
              <select
                className={`${inputCls} col-span-2`}
                value={auditEntityFilter}
                onChange={(e) => {
                  setAuditEntityFilter(e.target.value);
                  setAuditLimit(80);
                }}
                aria-label="تصفية حسب القسم"
              >
                <option value="all">كل الأقسام والسجلات</option>
                {entityOptions.map((ent) => (
                  <option key={ent} value={ent}>
                    {labelAuditEntity(ent)}
                  </option>
                ))}
              </select>
              <input
                type="date"
                className={inputCls}
                value={actFrom}
                onChange={(e) => {
                  setActFrom(e.target.value);
                  setAuditLimit(80);
                }}
                aria-label="من تاريخ"
              />
              <input
                type="date"
                className={inputCls}
                value={actTo}
                onChange={(e) => {
                  setActTo(e.target.value);
                  setAuditLimit(80);
                }}
                aria-label="إلى تاريخ"
              />
            </div>
          )}
          {hasAuditFilters && (
            <button
              type="button"
              onClick={() => {
                setAuditActionFilter('all');
                setAuditEntityFilter('all');
                setActFrom('');
                setActTo('');
                setAuditQ('');
                setAuditLimit(80);
                setActAdvOpen(false);
              }}
              className={`${btnSecondary} w-full text-xs`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>مسح التصفية</span>
            </button>
          )}
        </div>

        <div className={listGroupCls}>
          {ctx.opsError && !ctx.ops ? (
            <div className="p-5 text-center space-y-2.5">
              <div className="text-[13.5px] font-semibold text-[var(--expense)]">{ctx.opsError}</div>
              <button type="button" onClick={() => void ctx.refreshAll()} className={btnSecondary}>
                <RefreshCw className="w-4 h-4" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          ) : isAuditLoading ? (
            <div className="p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">جاري تحميل سجل التدقيق...</div>
          ) : (
            <>
              {rows.slice(0, auditLimit).map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setSelectedAudit(a)}
                  className="w-full px-3.5 py-3 space-y-1 text-start active:bg-[var(--surface-2)]/70 cursor-pointer transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14.5px] font-bold text-[var(--text)]">{a.user_name}</span>
                    <span className="text-[12.5px] font-medium text-[var(--text-muted)] tabular-nums" dir="ltr">{formatDateAr(a.at, ctx.lang)} {a.at.slice(11, 16)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[13px] text-[var(--brand)] font-bold">
                      <span>{labelAuditAction(a.action)}</span>
                      <span className="text-[var(--text-muted)]">·</span>
                      <span className="text-[var(--text)]">{labelAuditEntity(a.entity)}</span>
                    </div>
                    <span className="text-[12.5px] font-semibold text-[var(--text-muted)]">التفاصيل ›</span>
                  </div>
                  {a.reason && <div className="text-[12.5px] font-medium text-[var(--text-muted)]">{a.reason}</div>}
                </button>
              ))}
              {rows.length === 0 && <div className="p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">لا توجد سجلات تدقيق مطابقة.</div>}
            </>
          )}
        </div>

        {rows.length > auditLimit && (
          <button type="button" onClick={() => setAuditLimit((n) => n + 80)} className={`${btnSecondary} w-full text-xs`}>
            عرض المزيد ({rows.length - auditLimit} متبقية)
          </button>
        )}

        <BottomSheet
          open={Boolean(selectedAudit)}
          onClose={() => setSelectedAudit(null)}
          title={selectedAudit ? `تفاصيل: ${labelAuditAction(selectedAudit.action)}` : ''}
          subtitle={selectedAudit ? `${labelAuditEntity(selectedAudit.entity)} · ${selectedAudit.user_name}` : undefined}
        >
          {selectedAudit && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="text-[11px] text-[var(--text-muted)]">المنفذ</div>
                  <div className="font-bold mt-0.5 text-[var(--text)]">{selectedAudit.user_name}</div>
                </div>
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="text-[11px] text-[var(--text-muted)]">الوقت</div>
                  <div dir="ltr" className="font-bold tabular-nums mt-0.5 text-end text-[var(--text)]">
                    {formatDateAr(selectedAudit.at, ctx.lang)} {selectedAudit.at.slice(11, 16)}
                  </div>
                </div>
              </div>
              {selectedAudit.reason && (
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)]">
                  <span className="text-[var(--text-muted)]">السبب: </span>
                  {selectedAudit.reason}
                </div>
              )}
              {diffKeys.length > 0 ? (
                <div className="border border-[var(--border)] rounded-[var(--r-tile)] divide-y divide-[var(--border)] max-h-72 overflow-y-auto">
                  {diffKeys.slice(0, 30).map((key) => {
                    const bVal = beforeParsed?.[key];
                    const aVal = afterParsed?.[key];
                    const changed = beforeParsed && afterParsed && JSON.stringify(bVal) !== JSON.stringify(aVal);
                    const fmt = (v: unknown) =>
                      v === undefined || v === null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v);
                    return (
                      <div key={key} className={`p-2.5 space-y-1 ${changed ? 'bg-[var(--brand-soft)]/50' : ''}`}>
                        <div className="font-mono-num font-bold text-[11px] text-[var(--brand)]">{key}</div>
                        {beforeParsed && (
                          <div className="text-[11px] text-[var(--text-muted)] break-all">
                            <span>قبل: </span>
                            <span>{fmt(bVal)}</span>
                          </div>
                        )}
                        {afterParsed && (
                          <div className="text-[11px] text-[var(--text)] break-all">
                            <span>بعد: </span>
                            <span>{fmt(aVal)}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] text-[var(--text-muted)]">لا توجد تفاصيل حقول مسجلة لهذه الحركة.</div>
              )}
            </div>
          )}
        </BottomSheet>
      </div>
    );
  }

  // ==================== ORV-079..086 HR, USERS, ROLES, PERMISSION MATRIX, PAYROLL ====================
  if (['ORV-079', 'ORV-080', 'ORV-081', 'ORV-082', 'ORV-083', 'ORV-084', 'ORV-085', 'ORV-086'].includes(sc)) {
    const employeesCfg = getEmployeesHubConfig(ctx.can);
    const DirChevron = ctx.lang === 'en' ? ChevronRight : ChevronLeft;
    const isEmployeesHub =
      sc === employeesCfg.hubEntryScreen && ctx.screenParam?.employeesHub === '1' && employeesCfg.hasHub;

    if (isEmployeesHub) {
      const empCount = ctx.ops?.employees?.length || 0;
      const usrCount = ctx.ops?.users?.length || 0;
      const todayKey = getLocalToday();
      const todayPresent = (ctx.ops?.attendance || []).filter((a) => a.date === todayKey).length;
      const getEmpHubMeta = (code: string) => {
        switch (code) {
          case 'ORV-079':
            return {
              title: 'الموظفون',
              subtitle: `${empCount} موظف`,
              icon: Users,
              toneCls: 'bg-[var(--brand-soft)] border-[var(--brand)]/25 text-[var(--brand)]',
            };
          case 'ORV-080':
            return {
              title: 'المستخدمون والصلاحيات',
              subtitle: `${usrCount} مستخدم`,
              icon: UserCog,
              toneCls: 'bg-[var(--income-soft)] border-[var(--income)]/25 text-[var(--income)]',
            };
          case 'ORV-081':
            return {
              title: 'الأدوار القياسية',
              subtitle: '6 أدوار قياسية ثابتة',
              icon: Shield,
              toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--brand)]',
            };
          case 'ORV-083':
            return {
              title: 'الحضور والانصراف',
              subtitle: `${todayPresent} حضور اليوم`,
              icon: ClipboardCheck,
              toneCls: 'bg-[var(--income-soft)] border-[var(--income)]/25 text-[var(--income)]',
            };
          case 'ORV-084':
            return {
              title: 'الرواتب والسلف',
              subtitle: 'مسيرات الرواتب والسلف المرحلة',
              icon: Banknote,
              toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--brand)]',
            };
          case 'ORV-082':
          default:
            return {
              title: 'الصلاحيات التفصيلية',
              subtitle: 'مصفوفة صلاحيات الأدوار',
              icon: Sliders,
              toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
            };
        }
      };

      return (
        <div className="flex flex-col gap-3 pt-1" data-testid="employees-hub-view">
          {employeesCfg.visibleCodes.map((code) => {
            const meta = getEmpHubMeta(code);
            const RowIcon = meta.icon;
            return (
              <button
                key={code}
                type="button"
                data-testid={`employees-hub-${code}`}
                onClick={() => ctx.go(code)}
                className={`${cardCls} w-full px-4 py-5 flex items-center justify-between gap-3.5 text-start cursor-pointer select-none active:scale-[0.99] active:border-[var(--pri)] hover:border-[var(--pri)]/45 transition-all`}
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <span className={`w-12 h-12 rounded-2xl border inline-flex items-center justify-center shrink-0 ${meta.toneCls}`}>
                    <RowIcon className="w-6 h-6" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[16.5px] font-extrabold text-[var(--tx)] leading-snug truncate">
                      {meta.title}
                    </div>
                    {meta.subtitle && (
                      <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums mt-0.5 truncate">
                        {meta.subtitle}
                      </div>
                    )}
                  </div>
                </div>
                <DirChevron className="w-5 h-5 text-[var(--mu)] shrink-0" />
              </button>
            );
          })}

        </div>
      );
    }

    const tenantRoles = (ctx.ops?.roles || []).filter((r) => r.role_key !== 'platform');
    const getEmpLoanBalance = (empId: string): number => {
      let bal = 0;
      for (const j of ctx.accounting?.journals || []) {
        if (j.doc_kind !== 'loan' && j.doc_kind !== 'payroll') continue;
        try {
          const lines = JSON.parse(j.lines_json) as Array<{ acc: string; debit?: number; credit?: number; partyId?: string | null }>;
          for (const l of lines) {
            if (l.partyId === empId && (l.acc.endsWith('-2150') || l.acc.endsWith(':2150'))) {
              bal += Number(l.debit || 0) - Number(l.credit || 0);
            }
          }
        } catch {
          // ignore malformed lines
        }
      }
      return Math.round(bal * 100) / 100;
    };

    if (sc === 'ORV-081') {
      const roleCounts = (ctx.ops?.users || []).reduce<Record<string, number>>((accMap, usr) => {
        accMap[usr.role_key] = (accMap[usr.role_key] || 0) + 1;
        return accMap;
      }, {});
      const roleOrder: RoleKey[] = ['owner', 'supervisor', 'accountant', 'sales', 'stock', 'platform'];

      if (!ctx.ops) {
        return (
          <div className="space-y-3">
            <ScreenHeader code="ORV-081" lang={ctx.lang} />
            <div className={`${cardCls} p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]`}>جاري تحميل الأدوار القياسية...</div>
          </div>
        );
      }

      return (
        <div className="space-y-3">
          <ScreenHeader code="ORV-081" lang={ctx.lang} />

          <div className={`${cardCls} p-3.5 text-xs text-[var(--text-muted)] leading-relaxed`}>
            يعتمد ORVEX ستة أدوار قياسية ثابتة غير قابلة للتكرار، مع عزل مالي صارم لدور مسؤول المنصة وإمكانية تخصيص صلاحيات كل مستخدم على حدة من شاشة المستخدمين.
          </div>

          <div className="space-y-2.5">
            {roleOrder.map((rk) => {
              const meta = ROLE_CATALOG[rk];
              const dbRole = (ctx.ops?.roles || []).find((r) => r.role_key === rk);
              let resolvedPerms: PermissionMap = DEFAULT_ROLE_PERMS[rk]?.perms || {};
              if (dbRole?.perms_json) {
                try {
                  resolvedPerms = JSON.parse(dbRole.perms_json) as PermissionMap;
                } catch {
                  // fallback
                }
              }
              const usersCount = roleCounts[rk] || 0;
              return (
                <div key={rk} className={`${cardCls} p-3.5 space-y-2.5`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-[var(--text)]">{meta.nameAr}</span>
                    <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-[var(--r-tile)] bg-[var(--brand-soft)] text-[var(--brand)] shrink-0">
                      {rk === 'platform' ? 'خارج المنشأة' : `${usersCount} مستخدم`}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-muted)] leading-relaxed">{meta.descAr}</p>
                  <div className="space-y-1 text-[11px]">
                    <div className="text-[var(--income)] flex items-center gap-1">
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>{meta.allowedAr.slice(0, 2).join(' · ')}</span>
                    </div>
                    <div className="text-[var(--expense)] flex items-center gap-1">
                      <X className="w-3.5 h-3.5 shrink-0" />
                      <span>{meta.restrictedAr.slice(0, 2).join(' · ')}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border)]">
                    <button
                      type="button"
                      onClick={() => setPreviewCatalogRole({ roleKey: rk, nameAr: meta.nameAr, perms: resolvedPerms })}
                      className={`${btnSecondary} flex-1 text-xs`}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>معاينة الصلاحيات</span>
                    </button>
                    {rk !== 'platform' && dbRole && ctx.can('ORV-082', 'view') && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRoleId(dbRole.id);
                          ctx.go('ORV-082');
                        }}
                        className={`${btnPrimary} flex-1 text-xs`}
                      >
                        تعديل المصفوفة
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {previewCatalogRole && (
            <RolePermissionsPreviewModal
              open={Boolean(previewCatalogRole)}
              roleKey={previewCatalogRole.roleKey}
              roleName={previewCatalogRole.nameAr}
              perms={previewCatalogRole.perms}
              onClose={() => setPreviewCatalogRole(null)}
            />
          )}
        </div>
      );
    }

    if (sc === 'ORV-082') {
      if (!ctx.ops) {
        return (
          <div className="space-y-3">
            <ScreenHeader code={sc} lang={ctx.lang} />
            <div className={`${cardCls} p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]`}>جاري تحميل مصفوفة الصلاحيات...</div>
          </div>
        );
      }

      const currentRole = tenantRoles.find((r) => r.id === selectedRoleId) || tenantRoles[0];
      const isWild = Boolean(matrixPerms['*']?.includes('*' as never));
      const isOwnerRoleSelected = currentRole?.role_key === 'owner';
      const matrixQ = matrixSearch.trim().toLowerCase();

      const updateMatrix = (updater: (prev: PermissionMap) => PermissionMap) => {
        setMatrixPerms((prev) => {
          const next = updater(prev);
          setMatrixDirty(JSON.stringify(next) !== matrixSavedSnapshot);
          return next;
        });
      };

      const toggleModuleAction = (screenCodes: string[], act: PermissionAction, checked: boolean) => {
        updateMatrix((prev) => {
          const nextMap: PermissionMap = { ...prev };
          for (const code of screenCodes) {
            if (!isOwnerRoleSelected && isOwnerOnlyScreen(code)) continue;
            const set = new Set((nextMap[code] || []) as PermissionAction[]);
            if (checked) {
              set.add(act);
              if (act !== 'view') set.add('view');
            } else if (act === 'view') {
              set.clear();
            } else {
              set.delete(act);
            }
            if (set.size > 0) nextMap[code] = Array.from(set);
            else delete nextMap[code];
          }
          return nextMap;
        });
      };

      const visibleModules = PERMISSION_MODULES.map((mod) => {
        const modScreens = mod.screens
          .map((code) => SCREEN_MAP[code])
          .filter(Boolean)
          .filter((s) => isOwnerRoleSelected || !isOwnerOnlyScreen(s.code))
          .filter((s) => {
            if (!matrixQ) return true;
            return `${s.code} ${s.nameAr} ${mod.nameAr}`.toLowerCase().includes(matrixQ);
          });
        return { mod, modScreens };
      }).filter((entry) => entry.modScreens.length > 0);

      return (
        <div className="space-y-3">
          <ScreenHeader
            code={sc}
            lang={ctx.lang}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {currentRole && (
                  <button type="button" onClick={() => setPreviewMatrixOpen(true)} className={btnSecondary}>
                    <Eye className="w-4 h-4" />
                    <span>معاينة</span>
                  </button>
                )}
                {ctx.can('ORV-082', 'edit') && (
                  <button
                    type="button"
                    data-testid="save-role-matrix-btn"
                    disabled={isWild || matrixSaving || !currentRole}
                    onClick={async () => {
                      if (!currentRole || isWild) return;
                      setMatrixSaving(true);
                      try {
                        await apiFetch('/api/hr/roles/matrix', {
                          method: 'POST',
                          body: JSON.stringify({
                            roleId: currentRole.id,
                            perms: matrixPerms,
                          }),
                        });
                        setMatrixSavedSnapshot(JSON.stringify(matrixPerms));
                        setMatrixDirty(false);
                        await ctx.refreshAll();
                        ctx.notify('تم حفظ مصفوفة الصلاحيات في الخادم', 'ok');
                      } catch (err) {
                        ctx.notify(err instanceof Error ? err.message : 'تعذر الحفظ', 'err');
                      } finally {
                        setMatrixSaving(false);
                      }
                    }}
                    className={btnPrimary}
                  >
                    {matrixSaving ? 'جارٍ الحفظ...' : 'حفظ الصلاحيات'}
                  </button>
                )}
              </div>
            }
          />

          <div className={`${cardCls} p-3.5 space-y-2.5 text-xs`}>
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-[var(--text-muted)]">الدور الوظيفي المحدد</label>
              <select
                value={selectedRoleId}
                onChange={(e) => {
                  setSelectedRoleId(e.target.value);
                  setMatrixDirty(false);
                }}
                className={inputCls}
              >
                {tenantRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name_ar}
                  </option>
                ))}
              </select>
            </div>
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                className={`${inputCls} ps-9 ${matrixSearch ? 'pe-10' : ''}`}
                value={matrixSearch}
                onChange={(e) => setMatrixSearch(e.target.value)}
                placeholder="بحث عن شاشة أو قسم (مثال: المبيعات أو ORV-012)..."
              />
              {matrixSearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setMatrixSearch('')}
                  className="absolute end-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-[var(--r-xs)] inline-flex items-center justify-center text-[var(--text-muted)] active:text-[var(--text)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="pt-1 space-y-1">
              <div className="font-bold text-sm text-[var(--text)]">هيكل الأدوار الستة المعتمدة في ORVEX</div>
              <p className="text-[var(--text-muted)] leading-relaxed">
                تضم المنشأة 5 أدوار تشغيلية ثابتة بينما يظل مسؤول المنصة معزولاً فنياً. لتخصيص صلاحيات موظف بعينه انتقل إلى شاشة المستخدمين.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {ctx.can('ORV-080', 'view') && (
                <button type="button" onClick={() => ctx.go('ORV-080')} className={`${btnSecondary} flex-1 text-xs`}>
                  <Sliders className="w-4 h-4" />
                  <span>تخصيص صلاحيات المستخدمين</span>
                </button>
              )}
              {!isWild && currentRole && ctx.can('ORV-082', 'edit') && (
                <button
                  type="button"
                  onClick={() => {
                    const defPerms = DEFAULT_ROLE_PERMS[currentRole.role_key as RoleKey]?.perms || {};
                    const cloned = JSON.parse(JSON.stringify(defPerms)) as PermissionMap;
                    setMatrixPerms(cloned);
                    setMatrixDirty(JSON.stringify(cloned) !== matrixSavedSnapshot);
                    ctx.notify('تم تحميل الافتراضي للدور — اضغط "حفظ الصلاحيات" للتأكيد', 'ok');
                  }}
                  className={`${btnSecondary} text-xs shrink-0`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>استعادة الافتراضي</span>
                </button>
              )}
            </div>
          </div>

          {matrixDirty && !isWild && (
            <div className="p-3 rounded-[var(--r-tile)] text-xs font-semibold text-[var(--warning)] bg-[var(--warning-soft)]/70 border border-[var(--warning)]/35 flex items-center justify-between gap-2">
              <span>لديك تعديلات غير محفوظة على مصفوفة الصلاحيات.</span>
              <button
                type="button"
                onClick={() => {
                  try {
                    setMatrixPerms(JSON.parse(matrixSavedSnapshot) as PermissionMap);
                  } catch {
                    setMatrixPerms({});
                  }
                  setMatrixDirty(false);
                }}
                className="underline cursor-pointer shrink-0"
              >
                تراجع
              </button>
            </div>
          )}

          {/* Module-grouped 8-Action Matrix */}
          <div className="space-y-2.5">
            {isWild && (
              <div className="p-3 rounded-[var(--r-tile)] text-xs text-[var(--brand)] bg-[var(--brand-soft)] border border-[var(--brand)]/30">
                دور مدير المنشأة يملك الصلاحيات الكاملة داخل منشأته؛ لضبط صلاحيات الأدوار الأخرى اختر الدور المطلوب من القائمة أعلاه.
              </div>
            )}

            {visibleModules.map(({ mod, modScreens }) => {
              const isOpen = Boolean(matrixQ) || Boolean(expandedModIds[mod.id]);
              const modCodes = modScreens.map((s) => s.code);
              return (
                <div key={mod.id} className={`${cardCls} overflow-hidden`}>
                  <div className="p-3 bg-[var(--surface-2)] border-b border-[var(--border)] space-y-2.5">
                    <button
                      type="button"
                      onClick={() => setExpandedModIds((prev) => ({ ...prev, [mod.id]: !prev[mod.id] }))}
                      className="w-full flex items-center justify-between gap-2 text-start font-bold text-sm text-[var(--text)] cursor-pointer"
                    >
                      <span>{mod.nameAr}</span>
                      <span className="text-xs font-mono-num font-normal text-[var(--text-muted)]">({modScreens.length})</span>
                    </button>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {ACTIONS.map((act) => {
                        const allChecked =
                          isWild ||
                          modScreens.every((s) => {
                            const arr = (matrixPerms[s.code] || []) as string[];
                            return arr.includes('*') || arr.includes(act);
                          });
                        const someChecked =
                          !allChecked &&
                          modScreens.some((s) => {
                            const arr = (matrixPerms[s.code] || []) as string[];
                            return arr.includes('*') || arr.includes(act);
                          });
                        return (
                          <label
                            key={act}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-[var(--r-sm)] border text-[11px] font-medium cursor-pointer select-none ${
                              allChecked
                                ? 'border-[var(--brand)]/60 bg-[var(--brand-soft)] text-[var(--brand)]'
                                : someChecked
                                  ? 'border-[var(--accent-gold)]/60 bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                                  : 'border-[var(--border)] text-[var(--text-muted)] bg-[var(--surface)]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={isWild || !ctx.can('ORV-082', 'edit')}
                              checked={allChecked}
                              onChange={(e) => toggleModuleAction(modCodes, act, e.target.checked)}
                              className="accent-[var(--brand)]"
                            />
                            <span>{ACTION_LABELS_AR[act]}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {isOpen && (
                    <div className="divide-y divide-[var(--border)]">
                      {modScreens.map((s) => {
                        const arr = (matrixPerms[s.code] || []) as string[];
                        return (
                          <div key={s.code} className="p-3 space-y-2 text-xs">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono-num font-bold text-[var(--brand)]">{s.code}</span>
                              <span className="font-semibold text-[var(--text)]">{s.nameAr}</span>
                            </div>
                            <div className="grid grid-cols-4 gap-1.5">
                              {ACTIONS.map((act) => {
                                const checked = isWild || arr.includes('*') || arr.includes(act);
                                return (
                                  <label
                                    key={act}
                                    className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-[var(--r-xs)] border text-[11px] cursor-pointer ${
                                      checked
                                        ? 'border-[var(--brand)]/40 bg-[var(--brand-soft)]/50 text-[var(--text)]'
                                        : 'border-[var(--border)] text-[var(--text-muted)]'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      disabled={isWild || !ctx.can('ORV-082', 'edit')}
                                      checked={checked}
                                      aria-label={`${s.nameAr} - ${ACTION_LABELS_AR[act]}`}
                                      onChange={(e) => {
                                        const next = new Set(arr);
                                        if (e.target.checked) {
                                          next.add(act);
                                          if (act !== 'view') next.add('view');
                                        } else if (act === 'view') {
                                          next.clear();
                                        } else {
                                          next.delete(act);
                                        }
                                        updateMatrix((p) => {
                                          const copy = { ...p };
                                          if (next.size > 0) copy[s.code] = Array.from(next) as PermissionAction[];
                                          else delete copy[s.code];
                                          return copy;
                                        });
                                      }}
                                      className="w-3.5 h-3.5 accent-[var(--brand)] cursor-pointer shrink-0"
                                    />
                                    <span className="truncate">{ACTION_LABELS_AR[act]}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {visibleModules.length === 0 && (
              <div className={`${cardCls} p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]`}>
                لا توجد شاشات مطابقة للبحث.
              </div>
            )}
          </div>

          {currentRole && (
            <RolePermissionsPreviewModal
              open={previewMatrixOpen}
              roleKey={(currentRole.role_key in ROLE_CATALOG ? currentRole.role_key : 'sales') as RoleKey}
              roleName={currentRole.name_ar}
              perms={matrixPerms}
              onClose={() => setPreviewMatrixOpen(false)}
            />
          )}
        </div>
      );
    }

    if (sc === 'ORV-080') {
      if (!ctx.ops) {
        return (
          <div className="space-y-3" data-testid="employees-users-list">
            <ScreenHeader code="ORV-080" lang={ctx.lang} />
            <div className={`${cardCls} p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]`}>جاري تحميل قائمة المستخدمين...</div>
          </div>
        );
      }

      if (ctx.user.roleKey !== 'owner') {
        return (
          <div className="space-y-3" data-testid="employees-users-list">
            <ScreenHeader code="ORV-080" lang={ctx.lang} />
            <div className={`${cardCls} p-5 text-center space-y-2`}>
              <Lock className="w-6 h-6 text-[var(--warning)] mx-auto" />
              <div className="text-sm font-bold text-[var(--text)]">إدارة المستخدمين مقتصرة على مالك المنشأة</div>
              <div className="text-xs text-[var(--text-muted)]">لا يملك حسابك صلاحية الاطلاع على قائمة المستخدمين أو تعديل صلاحياتهم.</div>
            </div>
          </div>
        );
      }

      const branchesList = ctx.ops?.branches || [];
      const selectedNewRole = tenantRoles.find((r) => r.id === uRoleId);
      const isSalesNewRole = selectedNewRole?.role_key === 'sales';

      const resolveUserPermsMap = (usr: NonNullable<AppCtx['ops']>['users'][number]): PermissionMap => {
        if (usr.perms_json) {
          try {
            return JSON.parse(usr.perms_json) as PermissionMap;
          } catch {
            // fallback to role perms
          }
        }
        const roleRow = (ctx.ops?.roles || []).find((r) => r.id === usr.role_id || r.role_key === usr.role_key);
        if (roleRow?.perms_json) {
          try {
            return JSON.parse(roleRow.perms_json) as PermissionMap;
          } catch {
            // fallback
          }
        }
        return DEFAULT_ROLE_PERMS[usr.role_key]?.perms || {};
      };

      const openUserPermEditor = (usr: NonNullable<AppCtx['ops']>['users'][number]) => {
        setEditingPermUser(usr);
        setUserPermDraft(resolveUserPermsMap(usr));
        setUserIsRepDraft(Boolean(usr.rep_id) && !usr.is_independent);
        setShowFinePermMatrix(false);
        setPermScreenSearch('');
      };

      const openUserInfoEditor = (usr: NonNullable<AppCtx['ops']>['users'][number]) => {
        const linkedEmp = (ctx.ops?.employees || []).find((e) => e.user_id === usr.id || (usr.rep_id && e.id === usr.rep_id));
        let parsedWh: string[] = [];
        if (usr.allowed_warehouses_json) {
          try {
            const arr = JSON.parse(usr.allowed_warehouses_json);
            if (Array.isArray(arr)) parsedWh = arr.map((x) => String(x));
          } catch {
            // ignore
          }
        }
        setEditingUserInfo(usr);
        setEditUName(usr.name);
        setEditUEmail(usr.email);
        setEditUPhone(usr.phone || '');
        setEditUPass('');
        setEditUEmpId(linkedEmp?.id || '');
        setEditUWhIds(parsedWh);
        setEditUserError('');
        setEditUserShowPass(false);
      };

      const activeUserFilterCount =
        (userRoleFilter ? 1 : 0) + (userStatusFilter !== 'all' ? 1 : 0) + (userBranchFilter ? 1 : 0);

      const filteredUsers = (ctx.ops?.users || []).filter((usr) => {
        if (userRoleFilter && usr.role_key !== userRoleFilter) return false;
        if (userStatusFilter === 'active' && !usr.active) return false;
        if (userStatusFilter === 'inactive' && usr.active) return false;
        if (userBranchFilter && usr.branch_id !== userBranchFilter) return false;
        const q = userSearch.trim().toLowerCase();
        if (!q) return true;
        return `${usr.name} ${usr.email} ${usr.phone || ''}`.toLowerCase().includes(q);
      });

      const ownerCount = (ctx.ops?.users || []).filter((x) => x.role_key === 'owner').length;
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

      return (
        <div className="flex flex-col h-full min-h-0 gap-2.5" data-testid="employees-users-list">
          <div className="shrink-0 flex items-center justify-between gap-2 px-1">
            <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums truncate min-w-0">
              {filteredUsers.length} مستخدم · {(ctx.ops?.users || []).filter((u) => u.active).length} نشط
            </div>
            {ctx.can('ORV-081', 'view') && (
              <button
                type="button"
                onClick={() => ctx.go('ORV-081')}
                className={`${btnSecondary} shrink-0 min-h-[36px] px-3 text-[12.5px] font-extrabold`}
              >
                <Shield className="w-4 h-4 text-[var(--brand)]" />
                <span>الأدوار</span>
              </button>
            )}
          </div>

          <div className="shrink-0 flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                className={`${inputCls} min-h-[44px] ps-9 ${userSearch ? 'pe-9' : ''}`}
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="بحث بالاسم أو البريد..."
              />
              {userSearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setUserSearch('')}
                  className="absolute end-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-[var(--r-xs)] inline-flex items-center justify-center text-[var(--text-muted)] active:text-[var(--text)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setUserFilterOpen(true)}
              aria-label="تصفية"
              className={`shrink-0 min-h-[44px] px-3 rounded-[var(--r-btn)] border inline-flex items-center gap-1.5 text-[13px] font-extrabold cursor-pointer transition-colors ${
                activeUserFilterCount > 0
                  ? 'bg-[var(--brand-soft)] border-[var(--brand)] text-[var(--brand)]'
                  : 'bg-[var(--card)] border-[var(--bd)] text-[var(--tx)]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>تصفية{activeUserFilterCount > 0 ? ` (${activeUserFilterCount})` : ''}</span>
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5 space-y-2.5">
            {ctx.user.roleKey === 'owner' && <TeamWorkersCard ctx={ctx} />}

          <BottomSheet
            open={advancedUserOpen}
            onClose={() => {
              setAdvancedUserOpen(false);
              setAddUserError('');
            }}
            title="إضافة مستخدم مخصص"
            subtitle="تعيين دور مخصص وفرع وتقييد مستودعات"
          >
            <div className="space-y-2.5">
              {addUserError && (
                <div className="p-2.5 rounded-[var(--r-sm)] bg-[var(--expense-soft)] border border-[var(--expense)]/30 text-xs font-semibold text-[var(--expense)]">
                  {addUserError}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <input className={inputCls} value={uName} onChange={(e) => { setUName(e.target.value); setAddUserError(''); }} placeholder="الاسم *" />
                <input className={inputCls} dir="ltr" value={uPhone} onChange={(e) => setUPhone(e.target.value)} placeholder="الجوال (اختياري)" />
                <input className={inputCls} dir="ltr" type="email" value={uEmail} onChange={(e) => { setUEmail(e.target.value); setAddUserError(''); }} placeholder="البريد الإلكتروني *" />
                <div className="relative">
                  <input
                    className={`${inputCls} pe-10`}
                    dir="ltr"
                    type={addUserShowPass ? 'text' : 'password'}
                    value={uPass}
                    onChange={(e) => { setUPass(e.target.value); setAddUserError(''); }}
                    placeholder="كلمة المرور *"
                  />
                  <button
                    type="button"
                    aria-label={addUserShowPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    onClick={() => setAddUserShowPass((v) => !v)}
                    className="absolute inset-y-0 end-0 w-9 inline-flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
                  >
                    {addUserShowPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <select className={inputCls} value={uRoleId} onChange={(e) => setURoleId(e.target.value)} aria-label="الدور">
                  {tenantRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name_ar}
                    </option>
                  ))}
                </select>
                <select className={inputCls} value={uBranchId} onChange={(e) => setUBranchId(e.target.value)} aria-label="الفرع">
                  {branchesList.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                {(ctx.ops?.employees || []).length > 0 && (
                  <select className={`${inputCls} col-span-2`} value={uEmployeeId} onChange={(e) => setUEmployeeId(e.target.value)} aria-label="ربط بملف موظف">
                    <option value="">ربط بملف موظف (اختياري)</option>
                    {(ctx.ops?.employees || []).map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name} · {emp.job}
                      </option>
                    ))}
                  </select>
                )}
                {ctx.warehouses.length > 0 && (
                  <div className="col-span-2 space-y-1.5 pt-1">
                    <div className="text-[11px] font-semibold text-[var(--text-muted)]">تقييد المستودعات (اختياري — اتركه فارغاً للسماح بالكل)</div>
                    <div className="flex flex-wrap gap-1.5">
                      {ctx.warehouses.map((wh) => {
                        const active = uAllowedWh.includes(wh.id);
                        return (
                          <button
                            key={wh.id}
                            type="button"
                            onClick={() =>
                              setUAllowedWh((prev) => (prev.includes(wh.id) ? prev.filter((x) => x !== wh.id) : [...prev, wh.id]))
                            }
                            className={`min-h-[48px] px-2.5 rounded-[var(--r-sm)] text-[11px] font-semibold border cursor-pointer ${
                              active
                                ? 'bg-[var(--primary-solid)] text-[var(--on-primary)] border-[var(--primary-solid)]'
                                : 'bg-[var(--surface-2)] text-[var(--text-muted)] border-[var(--border)]'
                            }`}
                          >
                            {wh.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  disabled={addUserBusy}
                  onClick={async () => {
                    const cleanName = uName.trim();
                    const cleanEmail = uEmail.trim();
                    if (!cleanName) {
                      setAddUserError('أدخل اسم المستخدم.');
                      return;
                    }
                    if (!cleanEmail || !emailRegex.test(cleanEmail)) {
                      setAddUserError('أدخل بريداً إلكترونياً صالحاً.');
                      return;
                    }
                    if (uPass.length < 6) {
                      setAddUserError('كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
                      return;
                    }
                    setAddUserError('');
                    setAddUserBusy(true);
                    try {
                      await apiFetch('/api/hr/users', {
                        method: 'POST',
                        body: JSON.stringify({
                          name: cleanName,
                          email: cleanEmail,
                          phone: uPhone.trim(),
                          password: uPass,
                          roleId: uRoleId,
                          branchId: uBranchId,
                          employeeId: uEmployeeId || undefined,
                          allowedWarehouses: uAllowedWh,
                          isRep: isSalesNewRole ? uIsRep : false,
                        }),
                      });
                      setUName('');
                      setUEmail('');
                      setUPhone('');
                      setUEmployeeId('');
                      setUAllowedWh([]);
                      setUIsRep(false);
                      setAddUserError('');
                      setAdvancedUserOpen(false);
                      await ctx.refreshAll();
                      ctx.notify('تم إضافة المستخدم وتعيين فرعه وصلاحياته', 'ok');
                    } catch (err) {
                      const msg = err instanceof Error ? err.message : 'تعذر الإضافة';
                      setAddUserError(msg);
                      ctx.notify(msg, 'err');
                    } finally {
                      setAddUserBusy(false);
                    }
                  }}
                  className={`${btnPrimary} col-span-2`}
                >
                  {addUserBusy ? 'جارٍ الإضافة...' : 'إضافة مستخدم'}
                </button>
              </div>
              {isSalesNewRole && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-muted)] cursor-pointer">
                  <input type="checkbox" checked={uIsRep} onChange={(e) => setUIsRep(e.target.checked)} className="accent-[var(--brand)]" />
                  <span>ربط كمندوب بعهدة ميدانية (عند تركه غير محدد يعمل كموظف مبيعات دون تقييد عهدة)</span>
                </label>
              )}
            </div>
          </BottomSheet>

          <BottomSheet
            open={userFilterOpen}
            onClose={() => setUserFilterOpen(false)}
            title="تصفية المستخدمين"
            footer={
              <button type="button" onClick={() => setUserFilterOpen(false)} className={`${btnPrimary} w-full`}>
                عرض النتائج ({filteredUsers.length})
              </button>
            }
          >
            <div className="space-y-3">
              <div>
                <label className="block text-[12.5px] font-bold text-[var(--mu)] mb-1.5">الدور الوظيفي</label>
                <select className={inputCls} value={userRoleFilter} onChange={(e) => setUserRoleFilter(e.target.value)} aria-label="تصفية بالدور">
                  <option value="">كل الأدوار</option>
                  {Object.entries(ROLE_CATALOG).map(([rk, meta]) => (
                    <option key={rk} value={rk}>
                      {meta.nameAr}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12.5px] font-bold text-[var(--mu)] mb-1.5">حالة الحساب</label>
                <select
                  className={inputCls}
                  value={userStatusFilter}
                  onChange={(e) => setUserStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                  aria-label="تصفية بالحالة"
                >
                  <option value="all">الكل</option>
                  <option value="active">نشط فقط</option>
                  <option value="inactive">معطل فقط</option>
                </select>
              </div>
              {branchesList.length > 1 && (
                <div>
                  <label className="block text-[12.5px] font-bold text-[var(--mu)] mb-1.5">الفرع</label>
                  <select className={inputCls} value={userBranchFilter} onChange={(e) => setUserBranchFilter(e.target.value)} aria-label="تصفية بالفرع">
                    <option value="">كل الفروع</option>
                    {branchesList.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {activeUserFilterCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setUserRoleFilter('');
                    setUserStatusFilter('all');
                    setUserBranchFilter('');
                  }}
                  className={`${btnSecondary} w-full`}
                >
                  مسح كل التصفيات
                </button>
              )}
            </div>
          </BottomSheet>

          <div className={listGroupCls}>
            {filteredUsers.map((usr) => {
              const effectiveMap = resolveUserPermsMap(usr);
              const activeCaps = PERMISSION_CAPABILITIES.filter((cap) => isCapabilityEnabled(effectiveMap, cap.id)).map((cap) => cap.nameAr.replace('صلاحية ', ''));
              const hasCustom = Boolean(usr.perms_json);
              const isRepUser = Boolean(usr.rep_id) && !usr.is_independent;
              const linkedEmp = (ctx.ops?.employees || []).find((e) => e.user_id === usr.id || (usr.rep_id && e.id === usr.rep_id));
              let whCount = 0;
              if (usr.allowed_warehouses_json) {
                try {
                  const arr = JSON.parse(usr.allowed_warehouses_json);
                  if (Array.isArray(arr)) whCount = arr.length;
                } catch {
                  // ignore
                }
              }
              return (
                <div key={usr.id} className="px-3.5 py-3 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[15px] font-extrabold text-[var(--text)]">{usr.name}</div>
                      <div className="font-mono-num text-[12.5px] font-medium text-[var(--text-muted)] break-all">
                        {usr.email}
                        {usr.phone ? ` · ${usr.phone}` : ''}
                      </div>
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 flex flex-wrap items-center gap-1.5">
                        {isRepUser && <span className="text-[var(--brand)] font-bold">مندوب عهدة</span>}
                        {linkedEmp && <span>الموظف: {linkedEmp.name}</span>}
                        {whCount > 0 && <span>مقيد بـ {whCount} مستودع</span>}
                        {usr.last_login_at && (
                          <span dir="ltr" className="tabular-nums">
                            آخر دخول: {formatDateAr(usr.last_login_at, ctx.lang)} {usr.last_login_at.slice(11, 16)}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className={`text-[12.5px] font-extrabold shrink-0 ${usr.active ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                      {usr.active ? 'نشط' : 'معطل'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">الدور الأساسي</div>
                      <select
                        className={`${inputCls} py-1.5 min-h-[44px] text-[13px]`}
                        value={usr.role_id}
                        disabled={usr.id === ctx.user.id || usr.role_key === 'platform' || userBusyId === usr.id || !ctx.can('ORV-080', 'edit')}
                        onChange={async (e) => {
                          const nextRoleId = e.target.value;
                          setUserBusyId(usr.id);
                          try {
                            await apiFetch(`/api/hr/users/${usr.id}/role`, {
                              method: 'PUT',
                              body: JSON.stringify({ roleId: nextRoleId }),
                            });
                            await ctx.refreshAll();
                            ctx.notify(
                              usr.perms_json
                                ? 'تم تحديث الدور وإعادة ضبط الصلاحيات المخصصة لافتراضي الدور الجديد'
                                : 'تم تحديث دور المستخدم',
                              'ok',
                            );
                          } catch (err) {
                            ctx.notify(err instanceof Error ? err.message : 'تعذر تعديل الدور', 'err');
                          } finally {
                            setUserBusyId(null);
                          }
                        }}
                      >
                        {tenantRoles.map((r) => (
                          <option key={r.id} value={r.id}>{r.name_ar}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <div className="text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">الفرع</div>
                      <select
                        className={`${inputCls} py-1.5 min-h-[44px] text-[13px]`}
                        value={usr.branch_id || branchesList[0]?.id || ''}
                        disabled={usr.id === ctx.user.id || usr.role_key === 'platform' || userBusyId === usr.id || !ctx.can('ORV-080', 'edit')}
                        onChange={async (e) => {
                          const nextBranchId = e.target.value;
                          setUserBusyId(usr.id);
                          try {
                            await apiFetch(`/api/hr/users/${usr.id}/role`, {
                              method: 'PUT',
                              body: JSON.stringify({ branchId: nextBranchId }),
                            });
                            await ctx.refreshAll();
                            ctx.notify('تم تحديث فرع المستخدم', 'ok');
                          } catch (err) {
                            ctx.notify(err instanceof Error ? err.message : 'تعذر تعديل الفرع', 'err');
                          } finally {
                            setUserBusyId(null);
                          }
                        }}
                      >
                        {branchesList.map((b) => (
                          <option key={b.id} value={b.id}>{b.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="px-3 py-2 rounded-[var(--r-tile)] bg-[var(--surface-2)]/70">
                    <div className="text-[13px] font-bold text-[var(--brand)]">
                      {hasCustom ? 'صلاحيات مخصصة للمستخدم' : 'افتراضي الدور'}
                    </div>
                    <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 leading-snug">
                      {usr.role_key === 'owner'
                        ? 'صلاحيات المنشأة الكاملة'
                        : activeCaps.slice(0, 3).join(' · ') || 'عرض أساسي'}
                      {usr.role_key !== 'owner' && activeCaps.length > 3 ? ` (+${activeCaps.length - 3})` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {usr.role_key !== 'platform' && ctx.can('ORV-080', 'edit') && (
                      <button
                        type="button"
                        data-testid={`edit-user-${usr.id}`}
                        onClick={() => openUserInfoEditor(usr)}
                        className={`${btnSecondary} min-h-[40px] px-3 text-[13px]`}
                      >
                        تعديل الحساب
                      </button>
                    )}
                    {usr.role_key !== 'platform' && ctx.can('ORV-080', 'edit') && (
                      <button
                        type="button"
                        data-testid={`customize-perms-${usr.id}`}
                        onClick={() => openUserPermEditor(usr)}
                        className={`${btnSecondary} min-h-[40px] flex-1 px-3 text-[13px]`}
                      >
                        <Sliders className="w-3.5 h-3.5" />
                        <span>تخصيص الصلاحيات</span>
                      </button>
                    )}
                    {usr.role_key !== 'platform' && ctx.can('ORV-080', 'edit') && (
                      <button
                        type="button"
                        disabled={usr.id === ctx.user.id || userBusyId === usr.id}
                        onClick={async () => {
                          setUserBusyId(usr.id);
                          try {
                            await apiFetch(`/api/hr/users/${usr.id}/toggle`, { method: 'PUT' });
                            await ctx.refreshAll();
                            ctx.notify(usr.active ? 'تم تعطيل حساب العامل وإنهاء جلساته النشطة' : 'تم إعادة تفعيل حساب العامل', 'ok');
                          } catch (err) {
                            ctx.notify(err instanceof Error ? err.message : 'تعذر التبديل', 'err');
                          } finally {
                            setUserBusyId(null);
                          }
                        }}
                        className={`${btnSecondary} min-h-[40px] px-3 text-[13px]`}
                      >
                        {userBusyId === usr.id ? 'جارٍ...' : usr.active ? 'تعطيل' : 'تفعيل'}
                      </button>
                    )}
                    {usr.role_key !== 'platform' &&
                      ctx.can('ORV-080', 'delete') &&
                      !(usr.role_key === 'owner' && ownerCount <= 1) &&
                      usr.id !== ctx.user.id && (
                        <button
                          type="button"
                          data-testid={`delete-user-${usr.id}`}
                          disabled={userBusyId === usr.id}
                          onClick={() => setDeletingUser(usr)}
                          className={`${btnDanger} min-h-[40px] px-3 text-[13px]`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>حذف</span>
                        </button>
                      )}
                  </div>
                </div>
              );
            })}
            {filteredUsers.length === 0 && (
              <div className="p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">لا يوجد مستخدمون مطابقون للبحث.</div>
            )}
          </div>
          </div>

          <div className="shrink-0 pt-1">
            <button
              type="button"
              onClick={() => setAdvancedUserOpen(true)}
              className={`${btnPrimary} w-full min-h-[48px] text-[15px] font-extrabold`}
            >
              <Plus className="w-5 h-5" />
              <span>إضافة مستخدم مخصص</span>
            </button>
          </div>

          <BottomSheet
            open={Boolean(editingUserInfo)}
            onClose={() => setEditingUserInfo(null)}
            title={editingUserInfo ? `تعديل حساب: ${editingUserInfo.name}` : ''}
            subtitle="تحديث البيانات، ربط الموظف، تقييد المستودعات، أو تعيين كلمة مرور"
            footer={
              editingUserInfo && (
                <div className="w-full flex items-center justify-end gap-2">
                  <button type="button" onClick={() => setEditingUserInfo(null)} className={btnSecondary}>
                    إلغاء
                  </button>
                  <button
                    type="button"
                    data-testid="save-user-info-btn"
                    disabled={userInfoSaving}
                    onClick={async () => {
                      const cleanName = editUName.trim();
                      const cleanEmail = editUEmail.trim();
                      if (!cleanName) {
                        setEditUserError('اسم المستخدم مطلوب.');
                        return;
                      }
                      if (!cleanEmail || !emailRegex.test(cleanEmail)) {
                        setEditUserError('أدخل بريداً إلكترونياً صالحاً.');
                        return;
                      }
                      if (editUPass.trim() && editUPass.trim().length < 6) {
                        setEditUserError('كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.');
                        return;
                      }
                      setEditUserError('');
                      setUserInfoSaving(true);
                      try {
                        await apiFetch(`/api/hr/users/${editingUserInfo.id}`, {
                          method: 'PUT',
                          body: JSON.stringify({
                            name: cleanName,
                            email: cleanEmail,
                            phone: editUPhone.trim(),
                            employeeId: editUEmpId || null,
                            allowedWarehouses: editUWhIds,
                            newPassword: editUPass.trim() ? editUPass.trim() : undefined,
                          }),
                        });
                        await ctx.refreshAll();
                        setEditingUserInfo(null);
                        ctx.notify('تم تحديث بيانات المستخدم بنجاح', 'ok');
                      } catch (err) {
                        const msg = err instanceof Error ? err.message : 'تعذر التحديث';
                        setEditUserError(msg);
                        ctx.notify(msg, 'err');
                      } finally {
                        setUserInfoSaving(false);
                      }
                    }}
                    className={btnPrimary}
                  >
                    {userInfoSaving ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}
                  </button>
                </div>
              )
            }
          >
            {editingUserInfo && (
              <div className="space-y-3 text-xs">
                {editUserError && (
                  <div className="p-2.5 rounded-[var(--r-sm)] bg-[var(--expense-soft)] border border-[var(--expense)]/30 text-xs font-semibold text-[var(--expense)]">
                    {editUserError}
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الاسم *</label>
                  <input className={inputCls} value={editUName} onChange={(e) => { setEditUName(e.target.value); setEditUserError(''); }} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">البريد الإلكتروني *</label>
                    <input dir="ltr" type="email" className={inputCls} value={editUEmail} onChange={(e) => { setEditUEmail(e.target.value); setEditUserError(''); }} />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الجوال</label>
                    <input dir="ltr" className={inputCls} value={editUPhone} onChange={(e) => setEditUPhone(e.target.value)} />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">كلمة مرور جديدة (اتركه فارغاً للإبقاء على الحالية)</label>
                  <div className="relative">
                    <input
                      type={editUserShowPass ? 'text' : 'password'}
                      dir="ltr"
                      className={`${inputCls} pe-10`}
                      value={editUPass}
                      onChange={(e) => { setEditUPass(e.target.value); setEditUserError(''); }}
                      placeholder="6 أحرف على الأقل عند التغيير"
                    />
                    <button
                      type="button"
                      aria-label={editUserShowPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      onClick={() => setEditUserShowPass((v) => !v)}
                      className="absolute inset-y-0 end-0 w-10 inline-flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
                    >
                      {editUserShowPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-1">
                    تغيير كلمة المرور ينهي جميع جلسات المستخدم النشطة فوراً.
                  </div>
                </div>
                {(ctx.ops?.employees || []).length > 0 && (
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الربط بملف الموظف</label>
                    <select className={inputCls} value={editUEmpId} onChange={(e) => setEditUEmpId(e.target.value)}>
                      <option value="">بدون ربط بموظف</option>
                      {(ctx.ops?.employees || []).map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.name} · {emp.job}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {ctx.warehouses.length > 0 && (
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)]">
                      المستودعات المصرح بها (اتركها غير محددة للسماح بكل المستودعات)
                    </label>
                    <div className="space-y-1.5">
                      {ctx.warehouses.map((wh) => {
                        const checked = editUWhIds.includes(wh.id);
                        return (
                          <label
                            key={wh.id}
                            className={`p-2.5 rounded-[var(--r-tile)] border flex items-center justify-between gap-2 cursor-pointer ${
                              checked ? 'border-[var(--brand)] bg-[var(--brand-soft)]' : 'border-[var(--border)]'
                            }`}
                          >
                            <span className="font-semibold text-[var(--text)]">{wh.name}</span>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setEditUWhIds((prev) =>
                                  e.target.checked ? [...prev, wh.id] : prev.filter((id) => id !== wh.id),
                                )
                              }
                              className="w-4 h-4 accent-[var(--brand)]"
                            />
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </BottomSheet>

          {/* Per-User Independent Permissions Sheet */}
          <BottomSheet
            open={Boolean(editingPermUser)}
            wide
            title={editingPermUser ? `تخصيص صلاحيات: ${editingPermUser.name}` : ''}
            subtitle={editingPermUser ? `الدور الأساسي: ${ROLE_CATALOG[editingPermUser.role_key]?.nameAr || editingPermUser.role_key}` : undefined}
            onClose={() => setEditingPermUser(null)}
            footer={
              editingPermUser && (
                <div className="w-full flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={permSaving}
                    onClick={async () => {
                      setPermSaving(true);
                      try {
                        await apiFetch(`/api/hr/users/${editingPermUser.id}/permissions`, {
                          method: 'PUT',
                          body: JSON.stringify({ resetToRoleDefault: true }),
                        });
                        await ctx.refreshAll();
                        setEditingPermUser(null);
                        ctx.notify('تمت استعادة الصلاحيات الافتراضية للدور', 'ok');
                      } catch (err) {
                        ctx.notify(err instanceof Error ? err.message : 'تعذر الاستعادة', 'err');
                      } finally {
                        setPermSaving(false);
                      }
                    }}
                    className={btnSecondary}
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>استعادة الافتراضي للدور</span>
                  </button>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => setEditingPermUser(null)} className={btnSecondary}>
                      إلغاء
                    </button>
                    <button
                      type="button"
                      data-testid="save-user-perms-btn"
                      disabled={permSaving}
                      onClick={async () => {
                        setPermSaving(true);
                        try {
                          await apiFetch(`/api/hr/users/${editingPermUser.id}/permissions`, {
                            method: 'PUT',
                            body: JSON.stringify({
                              perms: userPermDraft,
                              isRep: editingPermUser.role_key === 'sales' ? userIsRepDraft : undefined,
                            }),
                          });
                          await ctx.refreshAll();
                          setEditingPermUser(null);
                          ctx.notify('تم حفظ الصلاحيات المخصصة للمستخدم', 'ok');
                        } catch (err) {
                          ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ الصلاحيات', 'err');
                        } finally {
                          setPermSaving(false);
                        }
                      }}
                      className={btnPrimary}
                    >
                      حفظ الصلاحيات
                    </button>
                  </div>
                </div>
              )
            }
          >
            {editingPermUser && (
              <div className="space-y-3.5">
                {editingPermUser.role_key === 'sales' && (
                  <label className="flex items-center justify-between gap-3 p-3 rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)] cursor-pointer">
                    <div>
                      <div className="font-bold text-sm text-[var(--text)]">ربط كمندوب بعهدة ميدانية</div>
                      <div className="text-xs text-[var(--text-muted)]">
                        عند التفعيل يرتبط المستخدم بسجل مندوب وعهدة نقدية وبضاعية معزولة؛ عند التعطيل يعمل كموظف مبيعات عام.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={userIsRepDraft}
                      onChange={(e) => setUserIsRepDraft(e.target.checked)}
                      className="w-4 h-4 accent-[var(--brand)] shrink-0"
                    />
                  </label>
                )}

                <div className="space-y-2">
                  <div className="text-xs font-bold text-[var(--text-muted)]">
                    صلاحيات العامل (مفاتيح تشغيل / إيقاف)
                  </div>
                  <div className="space-y-2">
                    {PERMISSION_CAPABILITIES.filter(
                      (cap) => editingPermUser.role_key === 'owner' || cap.id !== 'hr_admin',
                    ).map((cap) => {
                      const enabled = isCapabilityEnabled(userPermDraft, cap.id);
                      return (
                        <button
                          key={cap.id}
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          data-testid={`user-cap-${cap.id}`}
                          onClick={() => setUserPermDraft((prev) => toggleCapabilityInPerms(prev, cap.id, !enabled))}
                          className={`w-full min-h-[56px] p-3 rounded-[var(--r-tile)] border flex items-center justify-between gap-3 text-start cursor-pointer transition-colors ${
                            enabled
                              ? 'border-[var(--brand)] bg-[var(--brand-soft)]'
                              : 'border-[var(--border)] bg-[var(--surface)]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-xs text-[var(--text)]">{cap.nameAr}</div>
                            <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-relaxed">{cap.descAr}</div>
                          </div>
                          <span
                            className={`relative w-12 h-7 rounded-full shrink-0 transition-colors border ${
                              enabled
                                ? 'bg-[var(--primary-solid)] border-[var(--primary-solid)]'
                                : 'bg-[var(--surface-2)] border-[var(--border)]'
                            }`}
                          >
                            <span
                              className={`absolute top-[3px] w-5 h-5 rounded-full bg-[var(--on-primary)] shadow-[var(--shadow-sm)] transition-all ${
                                enabled ? 'start-[23px]' : 'start-[3px]'
                              }`}
                            />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-2 border-t border-[var(--border)] space-y-2">
                  <button
                    type="button"
                    onClick={() => setShowFinePermMatrix((v) => !v)}
                    className="min-h-[48px] text-xs font-bold text-[var(--brand)] cursor-pointer"
                  >
                    {showFinePermMatrix ? 'إخفاء الصلاحيات التفصيلية حسب الشاشة' : 'عرض/تعديل الصلاحيات التفصيلية حسب الشاشة والعملية'}
                  </button>

                  {showFinePermMatrix && (
                    <div className="space-y-2">
                      <div className="relative">
                        <Search className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          className={`${inputCls} ps-9 ${permScreenSearch ? 'pe-10' : ''}`}
                          value={permScreenSearch}
                          onChange={(e) => setPermScreenSearch(e.target.value)}
                          placeholder="بحث عن شاشة (مثال: المبيعات أو ORV-012)..."
                        />
                        {permScreenSearch && (
                          <button
                            type="button"
                            aria-label="مسح البحث"
                            onClick={() => setPermScreenSearch('')}
                            className="absolute end-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-[var(--r-xs)] inline-flex items-center justify-center text-[var(--text-muted)] active:text-[var(--text)] cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      <div className="max-h-72 overflow-y-auto border border-[var(--border)] rounded-[var(--r-tile)] divide-y divide-[var(--border)]">
                        {SCREENS.filter((s) => {
                          if (s.id < 7) return false;
                          if (editingPermUser.role_key !== 'owner' && isOwnerOnlyScreen(s.code)) return false;
                          const q = permScreenSearch.trim().toLowerCase();
                          if (!q) return true;
                          return `${s.code} ${s.nameAr}`.toLowerCase().includes(q);
                        }).map((s) => {
                          const isWildUser = Boolean(userPermDraft['*']?.includes('*' as never));
                          const arr = (userPermDraft[s.code] || []) as string[];
                          return (
                            <div key={s.code} className="p-2.5 space-y-2 text-xs">
                              <div className="min-w-0">
                                <span className="font-mono-num text-[var(--brand)] me-1.5">{s.code}</span>
                                <span className="font-medium text-[var(--text)]">{s.nameAr}</span>
                              </div>
                              <div className="grid grid-cols-4 gap-1.5">
                                {(['view', 'add', 'edit', 'delete', 'approve', 'post', 'void', 'export'] as PermissionAction[]).map((act) => {
                                  const checked = isWildUser || arr.includes('*') || arr.includes(act);
                                  return (
                                    <label key={act} className="inline-flex items-center gap-1 cursor-pointer text-[11px] text-[var(--text-muted)]">
                                      <input
                                        type="checkbox"
                                        disabled={isWildUser}
                                        checked={checked}
                                        onChange={(e) => {
                                          const next = new Set(arr);
                                          if (e.target.checked) {
                                            next.add(act);
                                            if (act !== 'view') next.add('view');
                                          } else if (act === 'view') {
                                            next.clear();
                                          } else {
                                            next.delete(act);
                                          }
                                          setUserPermDraft((p) => {
                                            const copy = { ...p };
                                            if (next.size > 0) copy[s.code] = Array.from(next) as PermissionAction[];
                                            else delete copy[s.code];
                                            return copy;
                                          });
                                        }}
                                        className="accent-[var(--brand)]"
                                      />
                                      <span>{ACTION_LABELS_AR[act]}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </BottomSheet>

          <ConfirmSheet
            open={Boolean(deletingUser)}
            title="حذف حساب العامل"
            message={
              deletingUser
                ? `سيتم حذف حساب "${deletingUser.name}" وإنهاء جلساته فوراً، مع الإبقاء على الفواتير والقيود السابقة دون مساس. هل أنت متأكد؟`
                : ''
            }
            confirmLabel={deleteUserBusy ? 'جارٍ الحذف...' : 'نعم، حذف الحساب'}
            cancelLabel="إلغاء"
            tone="danger"
            busy={deleteUserBusy}
            onConfirm={async () => {
              if (!deletingUser) return;
              setDeleteUserBusy(true);
              try {
                await apiFetch(`/api/hr/users/${deletingUser.id}`, { method: 'DELETE' });
                setDeletingUser(null);
                await ctx.refreshAll();
                ctx.notify('تم حذف حساب العامل وتسجيل العملية في سجل النشاط', 'ok');
              } catch (err) {
                ctx.notify(err instanceof Error ? err.message : 'تعذر حذف الحساب', 'err');
              } finally {
                setDeleteUserBusy(false);
              }
            }}
            onCancel={() => setDeletingUser(null)}
          />
        </div>
      );
    }

    if (sc === 'ORV-083') {
      const employeesList = ctx.ops?.employees || [];
      const activeEmployees = employeesList.filter((e) => e.active);
      const attendanceList = ctx.ops?.attendance || [];
      const todayKey = getLocalToday();
      const todayAtt = attendanceList.filter((a) => a.date === todayKey);
      const presentCount = todayAtt.length;
      const checkedOutCount = todayAtt.filter((a) => Boolean(a.check_out)).length;
      const canChooseOtherEmp = !(Boolean(ctx.user.repId) && !ctx.user.isIndependent);
      const resolvedAttEmpId =
        attEmpId && (!canChooseOtherEmp || activeEmployees.some((e) => e.id === attEmpId))
          ? attEmpId
          : ctx.user.repId || activeEmployees[0]?.id || '';
      const canRecordAtt = ctx.can('ORV-083', 'add');
      const canEditAtt = ctx.can('ORV-083', 'edit');
      const ATT_STATUS_LABELS: Record<string, string> = {
        present: 'حاضر',
        late: 'متأخر',
        absent: 'غائب',
        leave: 'إجازة',
      };
      const qAtt = attSearch.trim().toLowerCase();
      const filteredAttendance = attendanceList.filter((at) => {
        if (attDateFilter && at.date !== attDateFilter) return false;
        if (attStatusFilter !== 'all' && (at.status || 'present') !== attStatusFilter) return false;
        if (!qAtt) return true;
        const empName = employeesList.find((e) => e.id === at.employee_id)?.name || at.employee_id;
        return `${empName} ${at.date} ${ATT_STATUS_LABELS[at.status || 'present'] || at.status}`.toLowerCase().includes(qAtt);
      });

      return (
        <div className="space-y-3">
          <ScreenHeader
            code="ORV-083"
            lang={ctx.lang}
            actions={
              <div className="flex items-center gap-1.5 no-print">
                {ctx.can('ORV-083', 'export') && (
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsCSV(
                        'orvex-attendance.csv',
                        ['الموظف', 'التاريخ', 'الدخول', 'الخروج', 'الحالة'],
                        filteredAttendance.map((at) => [
                          employeesList.find((e) => e.id === at.employee_id)?.name || at.employee_id,
                          at.date,
                          at.check_in,
                          at.check_out || '',
                          ATT_STATUS_LABELS[at.status || 'present'] || at.status,
                        ]),
                      )
                    }
                    className={btnSecondary}
                  >
                    <FileSpreadsheet className="w-4 h-4 text-[var(--pri)]" />
                    <span>CSV</span>
                  </button>
                )}
                <PrintButton />
              </div>
            }
          />

          {ctx.opsError && !ctx.ops && (
            <div className={`${cardCls} p-3 flex items-center justify-between gap-2 border border-[var(--expense)]/40 no-print`}>
              <span className="text-[12.5px] font-semibold text-[var(--expense)]">{ctx.opsError}</span>
              <button type="button" onClick={() => void ctx.refreshAll()} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>إعادة</span>
              </button>
            </div>
          )}

          {canRecordAtt && (
            <div className={`${cardCls} p-3.5 space-y-2.5`}>
              {canChooseOtherEmp && (
                activeEmployees.length > 0 ? (
                  <select className={inputCls} value={resolvedAttEmpId} onChange={(e) => setAttEmpId(e.target.value)} aria-label="اختر الموظف">
                    {activeEmployees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="text-[12.5px] font-semibold text-[var(--warning)]">لا يوجد موظفون نشطون لتسجيل الحضور.</div>
                )
              )}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={attBusy || !resolvedAttEmpId}
                  onClick={async () => {
                    if (!resolvedAttEmpId || attBusy) return;
                    setAttBusy(true);
                    try {
                      const clientId =
                        typeof crypto !== 'undefined' && 'randomUUID' in crypto
                          ? crypto.randomUUID()
                          : `att-in-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                      const res = await apiFetch<{ queuedOffline?: boolean }>('/api/hr/attendance', {
                        method: 'POST',
                        tenantId: ctx.user.tenantId,
                        userId: ctx.user.id,
                        offlineLabel: 'تسجيل حضور',
                        body: JSON.stringify({ clientId, employeeId: resolvedAttEmpId, action: 'in' }),
                      });
                      await ctx.refreshAll();
                      ctx.notify(
                        res.queuedOffline ? 'تم حفظ تسجيل الحضور محلياً بانتظار المزامنة' : 'تم تسجيل الحضور',
                        res.queuedOffline ? 'warn' : 'ok',
                      );
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر تسجيل الحضور', 'err');
                    } finally {
                      setAttBusy(false);
                    }
                  }}
                  className={`${btnEmerald} w-full disabled:opacity-50`}
                >
                  {attBusy ? 'جارٍ...' : 'تسجيل حضور'}
                </button>
                <button
                  type="button"
                  disabled={attBusy || !resolvedAttEmpId}
                  onClick={async () => {
                    if (!resolvedAttEmpId || attBusy) return;
                    setAttBusy(true);
                    try {
                      const clientId =
                        typeof crypto !== 'undefined' && 'randomUUID' in crypto
                          ? crypto.randomUUID()
                          : `att-out-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                      const res = await apiFetch<{ queuedOffline?: boolean }>('/api/hr/attendance', {
                        method: 'POST',
                        tenantId: ctx.user.tenantId,
                        userId: ctx.user.id,
                        offlineLabel: 'تسجيل انصراف',
                        body: JSON.stringify({ clientId, employeeId: resolvedAttEmpId, action: 'out' }),
                      });
                      await ctx.refreshAll();
                      ctx.notify(
                        res.queuedOffline ? 'تم حفظ تسجيل الانصراف محلياً بانتظار المزامنة' : 'تم تسجيل الانصراف',
                        res.queuedOffline ? 'warn' : 'ok',
                      );
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر تسجيل الانصراف', 'err');
                    } finally {
                      setAttBusy(false);
                    }
                  }}
                  className={`${btnSecondary} w-full disabled:opacity-50`}
                >
                  {attBusy ? 'جارٍ...' : 'تسجيل انصراف'}
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <div className={`${cardCls} p-3`}>
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">حضور اليوم</div>
              <div className="font-extrabold text-[18px] tabular-nums text-[var(--income)] mt-0.5">{presentCount}</div>
            </div>
            <div className={`${cardCls} p-3`}>
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">مسجل انصراف</div>
              <div className="font-extrabold text-[18px] tabular-nums text-[var(--brand)] mt-0.5">{checkedOutCount}</div>
            </div>
            <div className={`${cardCls} p-3`}>
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">إجمالي السجلات</div>
              <div className="font-extrabold text-[18px] tabular-nums text-[var(--text)] mt-0.5">{filteredAttendance.length}</div>
            </div>
          </div>

          <div className={`${cardCls} p-3 space-y-2 no-print`}>
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                className={`${inputCls} ps-9 ${attSearch ? 'pe-9' : ''}`}
                value={attSearch}
                onChange={(e) => setAttSearch(e.target.value)}
                placeholder="بحث باسم الموظف أو التاريخ..."
              />
              {attSearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setAttSearch('')}
                  className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="date" className={inputCls} value={attDateFilter} onChange={(e) => setAttDateFilter(e.target.value)} aria-label="تصفية بالتاريخ" />
              <select
                className={inputCls}
                value={attStatusFilter}
                onChange={(e) => setAttStatusFilter(e.target.value as 'all' | 'present' | 'late' | 'absent' | 'leave')}
                aria-label="تصفية بالحالة"
              >
                <option value="all">كل الحالات</option>
                <option value="present">حاضر</option>
                <option value="late">متأخر</option>
                <option value="absent">غائب</option>
                <option value="leave">إجازة</option>
              </select>
            </div>
            {(attSearch || attDateFilter || attStatusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setAttSearch('');
                  setAttDateFilter('');
                  setAttStatusFilter('all');
                }}
                className={`${btnSecondary} w-full text-xs`}
              >
                مسح التصفية
              </button>
            )}
          </div>

          <div className={listGroupCls}>
            {filteredAttendance.map((at) => {
              const empObj = employeesList.find((e) => e.id === at.employee_id);
              const empLabel = empObj?.name || at.employee_id;
              const st = at.status || 'present';
              return (
                <div key={at.id} className="px-3.5 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-[15px] text-[var(--text)] truncate">{empLabel}</span>
                      <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded-[6px] shrink-0 ${st === 'present' ? 'bg-[var(--success-soft)] text-[var(--income)]' : st === 'late' ? 'bg-[var(--warning-soft)] text-[var(--warning)]' : 'bg-[var(--expense-soft)] text-[var(--expense)]'}`}>
                        {ATT_STATUS_LABELS[st] || st}
                      </span>
                    </div>
                    <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5">{formatDateAr(at.date, ctx.lang)}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-end tabular-nums text-[13px]">
                      <div className="text-[var(--income)] font-bold">دخول: {at.check_in}</div>
                      <div className="font-medium text-[var(--text-muted)]">خروج: {at.check_out || '—'}</div>
                    </div>
                    {canEditAtt && (
                      <button
                        type="button"
                        aria-label={`تعديل حضور ${empLabel}`}
                        onClick={() =>
                          setEditingAtt({
                            id: at.id,
                            employeeId: at.employee_id,
                            empName: empLabel,
                            date: at.date,
                            checkIn: at.check_in || '',
                            checkOut: at.check_out || '',
                            status: st,
                          })
                        }
                        className="w-8 h-8 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] text-[var(--brand)] inline-flex items-center justify-center cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredAttendance.length === 0 && (
              <div className="p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                {attendanceList.length === 0 ? 'لا توجد سجلات حضور بعد.' : 'لا توجد سجلات مطابقة للبحث أو التصفية.'}
              </div>
            )}
          </div>

          <BottomSheet
            open={Boolean(editingAtt)}
            onClose={() => !attEditBusy && setEditingAtt(null)}
            title={editingAtt ? `تعديل سجل: ${editingAtt.empName}` : ''}
            subtitle={editingAtt ? formatDateAr(editingAtt.date, ctx.lang) : undefined}
          >
            {editingAtt && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">وقت الدخول</label>
                    <input
                      type="time"
                      className={`${inputCls} font-mono-num`}
                      value={editingAtt.checkIn}
                      onChange={(e) => setEditingAtt({ ...editingAtt, checkIn: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">وقت الخروج</label>
                    <input
                      type="time"
                      className={`${inputCls} font-mono-num`}
                      value={editingAtt.checkOut}
                      onChange={(e) => setEditingAtt({ ...editingAtt, checkOut: e.target.value })}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-muted)] mb-1">الحالة</label>
                  <select className={inputCls} value={editingAtt.status} onChange={(e) => setEditingAtt({ ...editingAtt, status: e.target.value })}>
                    <option value="present">حاضر</option>
                    <option value="late">متأخر</option>
                    <option value="absent">غائب</option>
                    <option value="leave">إجازة</option>
                  </select>
                </div>
                <button
                  type="button"
                  disabled={attEditBusy}
                  onClick={async () => {
                    if (!editingAtt || attEditBusy) return;
                    setAttEditBusy(true);
                    try {
                      await apiFetch(`/api/hr/attendance/${editingAtt.id}`, {
                        method: 'PUT',
                        body: JSON.stringify({
                          checkIn: editingAtt.checkIn,
                          checkOut: editingAtt.checkOut || null,
                          status: editingAtt.status,
                        }),
                      });
                      setEditingAtt(null);
                      await ctx.refreshAll();
                      ctx.notify('تم تحديث سجل الحضور', 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر تعديل سجل الحضور', 'err');
                    } finally {
                      setAttEditBusy(false);
                    }
                  }}
                  className={`${btnPrimary} w-full disabled:opacity-50`}
                >
                  {attEditBusy ? 'جاري الحفظ...' : 'حفظ التعديل'}
                </button>
              </div>
            )}
          </BottomSheet>
        </div>
      );
    }

    if (sc === 'ORV-084') {
      const hrEmployees = ctx.ops?.employees || [];
      const activeHrEmployees = hrEmployees.filter((e) => e.active);
      const hrDocs = ctx.docs.filter((d) => ['payroll', 'loan'].includes(d.kind));
      const totalPayrollPosted = hrDocs.filter((d) => d.kind === 'payroll' && d.status === 'posted').reduce((s, d) => s + Number(d.total || 0), 0);
      const totalLoansPosted = hrDocs.filter((d) => d.kind === 'loan' && d.status === 'posted').reduce((s, d) => s + Number(d.total || 0), 0);
      const selectedEmp = hrEmployees.find((e) => e.id === payEmpId) || null;
      const selectedEmpLoan = selectedEmp ? getEmpLoanBalance(selectedEmp.id) : 0;
      const cashBankAccounts = (ctx.accounting?.accounts || []).filter(
        (a) => (a.code.startsWith('100') || a.code.startsWith('101')) && a.code !== '1005',
      );
      const selectedPayAcc = cashBankAccounts.find((a) => a.id === payAccIdHr) || null;
      const effectivePayMethod: 'cash' | 'bank' = selectedPayAcc
        ? selectedPayAcc.code.startsWith('101')
          ? 'bank'
          : 'cash'
        : payMethodHr;
      const canPostHr = ctx.can('ORV-084', 'post') || ctx.can('ORV-084', 'add');
      const canVoidHr = ctx.can('ORV-084', 'void') || ctx.can('ORV-018', 'void');
      const qHr = hrSearch.trim().toLowerCase();
      const filteredHrDocs = hrDocs.filter((d) => {
        if (hrKindFilter !== 'all' && d.kind !== hrKindFilter) return false;
        if (hrStatusFilter !== 'all' && d.status !== hrStatusFilter) return false;
        if (!qHr) return true;
        const empName = hrEmployees.find((e) => e.id === d.party_id)?.name || '';
        return `${empName} ${d.code} ${d.memo || ''} ${labelKind(d.kind, ctx.lang)}`.toLowerCase().includes(qHr);
      });

      return (
        <div className="space-y-3">
          <ScreenHeader
            code="ORV-084"
            lang={ctx.lang}
            actions={
              <div className="flex items-center gap-1.5 no-print">
                {ctx.can('ORV-084', 'export') && (
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsCSV(
                        'orvex-payroll-loans.csv',
                        ['الرمز', 'التاريخ', 'النوع', 'الموظف', 'المبلغ', 'طريقة الصرف', 'الحالة', 'البيان'],
                        filteredHrDocs.map((d) => [
                          d.code,
                          d.date,
                          labelKind(d.kind, ctx.lang),
                          hrEmployees.find((e) => e.id === d.party_id)?.name || d.memo || '',
                          d.total,
                          d.pay_method === 'bank' ? 'تحويل بنكي' : 'صندوق',
                          d.status === 'void' ? 'ملغى' : 'مرحّل',
                          d.memo || '',
                        ]),
                      )
                    }
                    className={btnSecondary}
                  >
                    <FileSpreadsheet className="w-4 h-4 text-[var(--pri)]" />
                    <span>CSV</span>
                  </button>
                )}
                <PrintButton />
              </div>
            }
          />

          {ctx.opsError && !ctx.ops && (
            <div className={`${cardCls} p-3 flex items-center justify-between gap-2 border border-[var(--expense)]/40 no-print`}>
              <span className="text-[12.5px] font-semibold text-[var(--expense)]">{ctx.opsError}</span>
              <button type="button" onClick={() => void ctx.refreshAll()} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>إعادة</span>
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div className={`${cardCls} p-3.5`}>
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">إجمالي الرواتب المصروفة</div>
              <div className="font-extrabold text-[18px] tabular-nums text-[var(--brand)] mt-0.5">{formatMoney(totalPayrollPosted, curr, ctx.lang)}</div>
            </div>
            <div className={`${cardCls} p-3.5`}>
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">إجمالي السلف المصروفة</div>
              <div className="font-extrabold text-[18px] tabular-nums text-[var(--warning)] mt-0.5">{formatMoney(totalLoansPosted, curr, ctx.lang)}</div>
            </div>
          </div>

          {canPostHr && (
            <div className={`${cardCls} p-3.5 space-y-3`}>
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">الموظف</label>
                <select
                  className={inputCls}
                  value={payEmpId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setPayEmpId(id);
                    const emp = hrEmployees.find((x) => x.id === id);
                    if (emp) {
                      setPayAmount(Number(emp.salary || 0) + Number(emp.allowance || 0));
                      const loanBal = getEmpLoanBalance(emp.id);
                      setPayDeduct(loanBal > 0 ? loanBal : 0);
                    }
                  }}
                >
                  <option value="">اختر الموظف...</option>
                  {activeHrEmployees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name} (راتب: {formatNum(e.salary)}
                      {e.allowance ? ` + بدلات ${formatNum(e.allowance)}` : ''})
                    </option>
                  ))}
                </select>
              </div>
              {selectedEmp && (
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] text-[11px] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)]">
                    الراتب: <strong className="text-[var(--text)] tabular-nums">{formatMoney(selectedEmp.salary, curr, ctx.lang)}</strong>
                    {selectedEmp.allowance ? (
                      <>
                        {' · '}البدلات: <strong className="text-[var(--text)] tabular-nums">{formatMoney(selectedEmp.allowance, curr, ctx.lang)}</strong>
                      </>
                    ) : null}
                  </span>
                  <span className={selectedEmpLoan > 0 ? 'text-[var(--warning)] font-bold tabular-nums' : 'text-[var(--income)] font-semibold'}>
                    {selectedEmpLoan > 0 ? `سلفة قائمة: ${formatMoney(selectedEmpLoan, curr, ctx.lang)}` : 'لا توجد سلف قائمة'}
                  </span>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">المبلغ الإجمالي</label>
                  <input type="number" min="0" step="any" className={`${inputCls} tabular-nums`} value={payAmount} onChange={(e) => setPayAmount(Number(e.target.value))} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">استقطاع سلف</label>
                  <input type="number" min="0" step="any" className={`${inputCls} tabular-nums`} value={payDeduct} onChange={(e) => setPayDeduct(Number(e.target.value))} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">تاريخ الصرف</label>
                  <input type="date" className={`${inputCls} font-mono-num`} value={payDateHr} onChange={(e) => setPayDateHr(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">حساب الصرف</label>
                  {cashBankAccounts.length > 0 ? (
                    <select
                      className={inputCls}
                      value={payAccIdHr}
                      onChange={(e) => {
                        const accIdVal = e.target.value;
                        setPayAccIdHr(accIdVal);
                        const found = cashBankAccounts.find((a) => a.id === accIdVal);
                        if (found) setPayMethodHr(found.code.startsWith('101') ? 'bank' : 'cash');
                      }}
                    >
                      <option value="">{payMethodHr === 'bank' ? 'تحويل بنكي — الافتراضي (1010)' : 'نقداً — الصندوق (1000)'}</option>
                      {cashBankAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name_ar} ({formatMoney(a.balance, curr, ctx.lang)})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <select className={inputCls} value={payMethodHr} onChange={(e) => setPayMethodHr(e.target.value as 'cash' | 'bank')}>
                      <option value="cash">نقداً — الصندوق الرئيسي (1000)</option>
                      <option value="bank">تحويل بنكي — البنك (1010)</option>
                    </select>
                  )}
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">ملاحظة / بيان الصرف</label>
                <input className={inputCls} value={payMemoHr} onChange={(e) => setPayMemoHr(e.target.value)} placeholder="بيان اختياري..." />
              </div>
              {payDeduct > payAmount && (
                <div className="text-[12px] font-bold text-[var(--expense)]">قيمة استقطاع السلفة تتجاوز إجمالي مبلغ الراتب.</div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={hrBusy}
                  onClick={async () => {
                    if (hrBusy) return;
                    if (!payEmpId) {
                      ctx.notify('يرجى اختيار الموظف أولاً', 'warn');
                      return;
                    }
                    if (!Number.isFinite(payAmount) || payAmount <= 0) {
                      ctx.notify('أدخل مبلغاً موجباً لصرف الراتب', 'warn');
                      return;
                    }
                    if (!Number.isFinite(payDeduct) || payDeduct < 0 || payDeduct > payAmount) {
                      ctx.notify('استقطاع السلفة يجب أن يكون بين 0 وإجمالي الراتب', 'warn');
                      return;
                    }
                    setHrBusy(true);
                    try {
                      const res = await ctx.postDoc({
                        kind: 'payroll',
                        employeeId: payEmpId,
                        partyId: payEmpId,
                        date: payDateHr || getLocalToday(),
                        amount: payAmount,
                        deduct: payDeduct,
                        payMethod: effectivePayMethod,
                        ...(payAccIdHr ? { accountId: payAccIdHr } : {}),
                        memo: payMemoHr.trim() || `مسير راتب: ${selectedEmp?.name || payEmpId}`,
                      });
                      if (!res || (res as { error?: string }).error) {
                        if ((res as { error?: string })?.error) ctx.notify(String((res as { error: string }).error), 'err');
                        return;
                      }
                      setPayDeduct(0);
                      setPayMemoHr('');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر صرف مسير الراتب', 'err');
                    } finally {
                      setHrBusy(false);
                    }
                  }}
                  className={`${btnPrimary} w-full text-xs disabled:opacity-50`}
                >
                  {hrBusy ? 'جارٍ...' : 'صرف مسير راتب'}
                </button>
                <button
                  type="button"
                  disabled={hrBusy}
                  onClick={async () => {
                    if (hrBusy) return;
                    if (!payEmpId) {
                      ctx.notify('يرجى اختيار الموظف أولاً', 'warn');
                      return;
                    }
                    if (!Number.isFinite(payAmount) || payAmount <= 0) {
                      ctx.notify('أدخل مبلغاً موجباً للسلفة', 'warn');
                      return;
                    }
                    setHrBusy(true);
                    try {
                      const res = await ctx.postDoc({
                        kind: 'loan',
                        employeeId: payEmpId,
                        partyId: payEmpId,
                        date: payDateHr || getLocalToday(),
                        amount: payAmount,
                        payMethod: effectivePayMethod,
                        ...(payAccIdHr ? { accountId: payAccIdHr } : {}),
                        memo: payMemoHr.trim() || `سلفة موظف: ${selectedEmp?.name || payEmpId}`,
                      });
                      if (!res || (res as { error?: string }).error) {
                        if ((res as { error?: string })?.error) ctx.notify(String((res as { error: string }).error), 'err');
                        return;
                      }
                      setPayMemoHr('');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر صرف السلفة', 'err');
                    } finally {
                      setHrBusy(false);
                    }
                  }}
                  className={`${btnSecondary} w-full text-xs disabled:opacity-50`}
                >
                  {hrBusy ? 'جارٍ...' : 'صرف سلفة موظف'}
                </button>
              </div>
            </div>
          )}

          <div className={`${cardCls} p-3 space-y-2 no-print`}>
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                className={`${inputCls} ps-9 ${hrSearch ? 'pe-9' : ''}`}
                value={hrSearch}
                onChange={(e) => setHrSearch(e.target.value)}
                placeholder="بحث بالموظف أو رقم المستند أو البيان..."
              />
              {hrSearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setHrSearch('')}
                  className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select className={inputCls} value={hrKindFilter} onChange={(e) => setHrKindFilter(e.target.value as 'all' | 'payroll' | 'loan')} aria-label="تصفية بالنوع">
                <option value="all">الرواتب والسلف</option>
                <option value="payroll">مسيرات الرواتب</option>
                <option value="loan">السلف فقط</option>
              </select>
              <select className={inputCls} value={hrStatusFilter} onChange={(e) => setHrStatusFilter(e.target.value as 'all' | 'posted' | 'void')} aria-label="تصفية بالحالة">
                <option value="all">كل الحالات</option>
                <option value="posted">مرحّل</option>
                <option value="void">ملغى</option>
              </select>
            </div>
          </div>

          <div className={listGroupCls}>
            {filteredHrDocs.map((d) => {
              const empObj = hrEmployees.find((e) => e.id === d.party_id);
              const canOpenDoc = ctx.can('ORV-016', 'view');
              return (
                <div key={d.id} className="px-3.5 py-3 flex items-center justify-between gap-2.5">
                  <div
                    onClick={canOpenDoc ? () => ctx.go('ORV-016', { docId: d.id }) : undefined}
                    className={`min-w-0 flex-1 ${canOpenDoc ? 'cursor-pointer' : ''}`}
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-[15px] text-[var(--text)] truncate">
                        {empObj?.name || d.memo || d.code} · {labelKind(d.kind, ctx.lang)}
                      </span>
                      {d.status === 'void' && (
                        <span className="text-[10.5px] font-bold px-1.5 py-0.5 rounded-[6px] bg-[var(--expense-soft)] text-[var(--expense)]">
                          ملغى
                        </span>
                      )}
                    </div>
                    <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 tabular-nums truncate">
                      {d.code} · {formatDateAr(d.date, ctx.lang)} · {d.pay_method === 'bank' ? 'تحويل بنكي (1010)' : 'صندوق (1000)'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className={`font-extrabold text-[15px] tabular-nums ${d.status === 'void' ? 'text-[var(--text-muted)] line-through' : 'text-[var(--brand)]'}`}>
                      {formatMoney(d.total, curr, ctx.lang)}
                    </div>
                    {d.status === 'posted' && canVoidHr && (
                      <button
                        type="button"
                        onClick={() => {
                          setHrVoidReason('');
                          setPendingVoidHrDoc({ id: d.id, code: d.code, label: `${labelKind(d.kind, ctx.lang)} ${d.code}` });
                        }}
                        className="h-8 px-2.5 rounded-[var(--r-tile)] bg-[var(--expense-soft)] border border-[var(--expense)]/25 text-[var(--expense)] text-[11.5px] font-bold cursor-pointer"
                      >
                        عكس
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredHrDocs.length === 0 && (
              <div className="p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                {hrDocs.length === 0 ? 'لا توجد مسيرات رواتب أو سلف مرحلة بعد.' : 'لا توجد مستندات مطابقة للبحث أو التصفية.'}
              </div>
            )}
          </div>

          <ConfirmSheet
            open={Boolean(pendingVoidHrDoc)}
            title="تأكيد عكس وإلغاء المستند"
            message={`سيتم عكس القيد المحاسبي لمستند (${pendingVoidHrDoc?.label || ''}) وتسجيل قيد عكسي دون حذف المستند الأصلي.`}
            confirmLabel="عكس المستند"
            tone="danger"
            busy={hrVoidBusy}
            onCancel={() => {
              if (!hrVoidBusy) {
                setPendingVoidHrDoc(null);
                setHrVoidReason('');
              }
            }}
            onConfirm={async () => {
              if (!pendingVoidHrDoc || hrVoidBusy) return;
              if (!hrVoidReason.trim()) {
                ctx.notify('سبب العكس / الإلغاء إلزامي للتدقيق.', 'warn');
                return;
              }
              setHrVoidBusy(true);
              try {
                await apiFetch(`/api/docs/${pendingVoidHrDoc.id}/void`, {
                  method: 'POST',
                  body: JSON.stringify({ reason: hrVoidReason.trim() }),
                });
                setPendingVoidHrDoc(null);
                setHrVoidReason('');
                await ctx.refreshAll();
                ctx.notify('تم عكس القيد المحاسبي للمستند بنجاح', 'ok');
              } catch (err) {
                ctx.notify(err instanceof Error ? err.message : 'تعذر عكس المستند', 'err');
              } finally {
                setHrVoidBusy(false);
              }
            }}
          >
            <input
              className={`${inputCls} mt-2.5`}
              value={hrVoidReason}
              onChange={(e) => setHrVoidReason(e.target.value)}
              placeholder="سبب العكس أو الإلغاء (إلزامي)..."
            />
          </ConfirmSheet>
        </div>
      );
    }

    const branchesList = ctx.ops?.branches || [];
    const branchNameOf = (id?: string | null) => branchesList.find((b) => b.id === id)?.name || 'المركز الرئيسي';
    const canSeeSalary = ctx.user.roleKey === 'owner' || ctx.can('ORV-084', 'view');
    const toggleEmployeeActive = async (empId: string) => {
      if (empToggleBusyId) return;
      setEmpToggleBusyId(empId);
      try {
        await apiFetch(`/api/hr/employees/${empId}/toggle`, { method: 'PUT' });
        await ctx.refreshAll();
        ctx.notify('تم تحديث حالة الموظف', 'ok');
      } catch (err) {
        ctx.notify(err instanceof Error ? err.message : 'تعذر تعديل الحالة', 'err');
      } finally {
        setEmpToggleBusyId(null);
      }
    };

    const openEmployeeEditor = (emp: NonNullable<NonNullable<AppCtx['ops']>['employees']>[number]) => {
      setEditingEmp(emp);
      setEditEmpName(emp.name);
      setEditEmpJob(emp.job || '');
      setEditEmpPhone(emp.phone || '');
      setEditEmpSalary(Number(emp.salary || 0));
      setEditEmpAllowance(Number(emp.allowance || 0));
      setEditEmpBranchId(emp.branch_id || branchesList[0]?.id || '');
    };

    const filteredEmployees = (ctx.ops?.employees || []).filter((e) => {
      if (empBranchFilter && e.branch_id !== empBranchFilter) return false;
      if (empStatusFilter === 'active' && !e.active) return false;
      if (empStatusFilter === 'inactive' && e.active) return false;
      const q = empSearch.trim().toLowerCase();
      if (!q) return true;
      return `${e.name} ${e.job} ${e.phone || ''}`.toLowerCase().includes(q);
    });

    return (
      <div className="flex flex-col h-full min-h-0 gap-2.5" data-testid="employees-list-view">
        {ctx.opsError && !ctx.ops && (
          <div className={`${cardCls} p-3 flex items-center justify-between gap-2 border border-[var(--expense)]/40 no-print`}>
            <span className="text-[12.5px] font-semibold text-[var(--expense)]">{ctx.opsError}</span>
            <button type="button" onClick={() => void ctx.refreshAll()} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>إعادة</span>
            </button>
          </div>
        )}

        <div className="shrink-0 flex items-center justify-between gap-2 px-1">
          <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums truncate min-w-0">
            {filteredEmployees.length} موظف · {(ctx.ops?.employees || []).filter((e) => e.active).length} نشط
          </div>
          {ctx.user.roleKey === 'owner' && ctx.can('ORV-080', 'add') && (
            <button
              type="button"
              onClick={() => ctx.go('ORV-080', { action: 'add' })}
              className={`${btnSecondary} shrink-0 min-h-[36px] px-3 text-[12.5px] font-extrabold`}
            >
              <Plus className="w-4 h-4 text-[var(--brand)]" />
              <span>إضافة عامل</span>
            </button>
          )}
        </div>

        <div className="shrink-0 flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              className={`${inputCls} min-h-[44px] py-1.5 ps-9 ${empSearch ? 'pe-9' : ''} text-[14px]`}
              value={empSearch}
              onChange={(e) => setEmpSearch(e.target.value)}
              placeholder="بحث بالاسم أو المسمى أو الجوال..."
            />
            {empSearch && (
              <button
                type="button"
                aria-label="مسح البحث"
                onClick={() => setEmpSearch('')}
                className="w-8 h-8 inline-flex items-center justify-center rounded-full text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setEmpFilterOpen(true)}
            aria-label="تصفية"
            className={`shrink-0 min-h-[44px] px-3 rounded-[var(--r-btn)] border inline-flex items-center gap-1.5 text-[13px] font-extrabold cursor-pointer transition-colors ${
              empBranchFilter || empStatusFilter !== 'all'
                ? 'bg-[var(--brand-soft)] border-[var(--brand)] text-[var(--brand)]'
                : 'bg-[var(--card)] border-[var(--bd)] text-[var(--tx)]'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>تصفية</span>
          </button>
        </div>

        <BottomSheet
          open={empFilterOpen}
          onClose={() => setEmpFilterOpen(false)}
          title="تصفية الموظفين"
          footer={
            <button type="button" onClick={() => setEmpFilterOpen(false)} className={`${btnPrimary} w-full`}>
              عرض النتائج ({filteredEmployees.length})
            </button>
          }
        >
          <div className="space-y-3">
            <div>
              <label className="block text-[12.5px] font-bold text-[var(--mu)] mb-1.5">الحالة</label>
              <select
                className={inputCls}
                value={empStatusFilter}
                onChange={(e) => setEmpStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                aria-label="تصفية بالحالة"
              >
                <option value="all">الكل</option>
                <option value="active">نشط فقط</option>
                <option value="inactive">معطل فقط</option>
              </select>
            </div>
            <div>
              <label className="block text-[12.5px] font-bold text-[var(--mu)] mb-1.5">الفرع</label>
              <select
                className={inputCls}
                value={empBranchFilter}
                onChange={(e) => setEmpBranchFilter(e.target.value)}
                aria-label="تصفية بالفرع"
              >
                <option value="">كل الفروع</option>
                {branchesList.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            {(empBranchFilter || empStatusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setEmpBranchFilter('');
                  setEmpStatusFilter('all');
                }}
                className={`${btnSecondary} w-full`}
              >
                مسح التصفية
              </button>
            )}
          </div>
        </BottomSheet>

        <BottomSheet
          open={addEmpOpen}
          onClose={() => !empSaving && setAddEmpOpen(false)}
          title="إضافة موظف جديد"
          footer={
            <div className="w-full flex items-center justify-end gap-2">
              <button type="button" disabled={empSaving} onClick={() => setAddEmpOpen(false)} className={btnSecondary}>
                إلغاء
              </button>
              <button
                type="button"
                disabled={empSaving}
                onClick={async () => {
                  const cleanName = empName.trim();
                  if (!cleanName) {
                    ctx.notify('اسم الموظف مطلوب', 'warn');
                    return;
                  }
                  if (!Number.isFinite(empSalary) || empSalary < 0 || !Number.isFinite(empAllowance) || empAllowance < 0) {
                    ctx.notify('الراتب والبدلات يجب أن تكون أرقاماً غير سالبة', 'warn');
                    return;
                  }
                  setEmpSaving(true);
                  try {
                    await apiFetch('/api/hr/employees', {
                      method: 'POST',
                      body: JSON.stringify({
                        name: cleanName,
                        job: empJob.trim() || 'موظف',
                        phone: empPhone.trim(),
                        salary: empSalary,
                        allowance: empAllowance,
                        branchId: empBranchId || branchesList[0]?.id || '',
                      }),
                    });
                    setEmpName('');
                    setEmpJob('');
                    setEmpPhone('');
                    setEmpAllowance(0);
                    setAddEmpOpen(false);
                    await ctx.refreshAll();
                    ctx.notify('تمت إضافة الموظف', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر إضافة الموظف', 'err');
                  } finally {
                    setEmpSaving(false);
                  }
                }}
                className={`${btnPrimary} disabled:opacity-50`}
              >
                {empSaving ? 'جاري الحفظ...' : 'حفظ الموظف'}
              </button>
            </div>
          }
        >
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">اسم الموظف</label>
              <input className={inputCls} value={empName} onChange={(e) => setEmpName(e.target.value)} placeholder="الاسم الكامل" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">رقم الجوال</label>
              <input className={inputCls} value={empPhone} onChange={(e) => setEmpPhone(e.target.value)} placeholder="05xxxxxxxx" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المسمى الوظيفي</label>
              <input className={inputCls} value={empJob} onChange={(e) => setEmpJob(e.target.value)} placeholder="مندوب / محاسب" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الفرع</label>
              <select className={inputCls} value={empBranchId || branchesList[0]?.id || ''} onChange={(e) => setEmpBranchId(e.target.value)} aria-label="فرع الموظف">
                {branchesList.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الراتب الأساسي</label>
              <input type="number" min="0" step="any" className={`${inputCls} tabular-nums`} value={empSalary} onChange={(e) => setEmpSalary(Number(e.target.value))} />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">البدلات الشهرية</label>
              <input type="number" min="0" step="any" className={`${inputCls} tabular-nums`} value={empAllowance} onChange={(e) => setEmpAllowance(Number(e.target.value))} />
            </div>
          </div>
        </BottomSheet>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5">
        <div className={listGroupCls}>
          {filteredEmployees.map((e) => {
            const linkedAccount = (ctx.ops?.users || []).find((u) => u.id === e.user_id || u.rep_id === e.id);
            const loanBal = getEmpLoanBalance(e.id);
            const isToggling = empToggleBusyId === e.id;
            return (
              <div key={e.id} className="px-3.5 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span className="font-extrabold text-[15px] text-[var(--text)] truncate">{e.name}</span>
                    <span
                      className={`text-[11px] font-bold px-1.5 py-0.5 rounded-[6px] shrink-0 ${
                        e.active ? 'bg-[var(--success-soft)] text-[var(--income)]' : 'bg-[var(--expense-soft)] text-[var(--expense)]'
                      }`}
                    >
                      {e.active ? 'نشط' : 'معطل'}
                    </span>
                  </div>
                  {canSeeSalary && (
                    <div className="text-[15px] tabular-nums font-extrabold text-[var(--brand)] shrink-0">
                      {formatMoney(Number(e.salary || 0) + Number(e.allowance || 0), curr, ctx.lang)}
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-[12.5px] font-medium text-[var(--text-muted)] leading-snug">
                      {e.job} · {branchNameOf(e.branch_id)}
                      {e.phone ? ` · ${e.phone}` : ''}
                    </div>
                    {(linkedAccount || loanBal > 0) && (
                      <div className="text-[12px] font-medium text-[var(--text-muted)] flex flex-wrap items-center gap-1.5">
                        {linkedAccount && <span className="text-[var(--brand)] truncate">{linkedAccount.email}</span>}
                        {loanBal > 0 && (
                          <span className="text-[var(--warning)] font-bold tabular-nums shrink-0">
                            سلفة: {formatMoney(loanBal, curr, ctx.lang)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  {ctx.can('ORV-079', 'edit') && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        data-testid={`edit-emp-${e.id}`}
                        onClick={() => openEmployeeEditor(e)}
                        className="inline-flex items-center justify-center h-[34px] px-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] font-bold text-[12px] hover:border-[var(--brand)]/50 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                      >
                        تعديل
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(empToggleBusyId)}
                        onClick={() => void toggleEmployeeActive(e.id)}
                        className="inline-flex items-center justify-center h-[34px] px-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] font-bold text-[12px] hover:border-[var(--brand)]/50 active:scale-95 transition-all cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        {isToggling ? '...' : e.active ? 'تعطيل' : 'تفعيل'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {filteredEmployees.length === 0 && (
            <div className="p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">لا يوجد موظفون مطابقون للبحث.</div>
          )}
        </div>
        </div>

        {ctx.can('ORV-079', 'add') && (
          <div className="shrink-0 pt-1">
            <button
              type="button"
              onClick={() => {
                if (!empBranchId && branchesList[0]?.id) setEmpBranchId(branchesList[0].id);
                setAddEmpOpen(true);
              }}
              className={`${btnPrimary} w-full min-h-[48px] text-[15px] font-extrabold`}
            >
              <Plus className="w-5 h-5" />
              <span>إضافة موظف</span>
            </button>
          </div>
        )}

        <BottomSheet
          open={Boolean(editingEmp)}
          onClose={() => !empSaving && setEditingEmp(null)}
          title={editingEmp ? `تعديل ملف الموظف: ${editingEmp.name}` : ''}
          footer={
            editingEmp && (
              <div className="w-full flex items-center justify-end gap-2">
                <button type="button" disabled={empSaving} onClick={() => setEditingEmp(null)} className={btnSecondary}>
                  إلغاء
                </button>
                <button
                  type="button"
                  data-testid="save-emp-edit-btn"
                  disabled={empSaving}
                  onClick={async () => {
                    const cleanName = editEmpName.trim();
                    if (!cleanName) {
                      ctx.notify('اسم الموظف مطلوب', 'warn');
                      return;
                    }
                    if (!Number.isFinite(editEmpSalary) || editEmpSalary < 0 || !Number.isFinite(editEmpAllowance) || editEmpAllowance < 0) {
                      ctx.notify('الراتب والبدلات يجب أن تكون أرقاماً غير سالبة', 'warn');
                      return;
                    }
                    setEmpSaving(true);
                    try {
                      await apiFetch(`/api/hr/employees/${editingEmp.id}`, {
                        method: 'PUT',
                        body: JSON.stringify({
                          name: cleanName,
                          job: editEmpJob.trim() || 'موظف',
                          phone: editEmpPhone.trim(),
                          salary: editEmpSalary,
                          allowance: editEmpAllowance,
                          branchId: editEmpBranchId,
                        }),
                      });
                      await ctx.refreshAll();
                      setEditingEmp(null);
                      ctx.notify('تم تحديث بيانات الموظف', 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر التعديل', 'err');
                    } finally {
                      setEmpSaving(false);
                    }
                  }}
                  className={`${btnPrimary} disabled:opacity-50`}
                >
                  {empSaving ? 'جاري الحفظ...' : 'حفظ التعديلات'}
                </button>
              </div>
            )
          }
        >
          {editingEmp && (
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">اسم الموظف</label>
                <input className={inputCls} value={editEmpName} onChange={(e) => setEditEmpName(e.target.value)} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المسمى الوظيفي</label>
                  <input className={inputCls} value={editEmpJob} onChange={(e) => setEditEmpJob(e.target.value)} />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">رقم الجوال</label>
                  <input className={inputCls} value={editEmpPhone} onChange={(e) => setEditEmpPhone(e.target.value)} />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الراتب الأساسي</label>
                  <input type="number" min="0" step="any" className={`${inputCls} tabular-nums`} value={editEmpSalary} onChange={(e) => setEditEmpSalary(Number(e.target.value))} />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">البدلات</label>
                  <input type="number" min="0" step="any" className={`${inputCls} tabular-nums`} value={editEmpAllowance} onChange={(e) => setEditEmpAllowance(Number(e.target.value))} />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الفرع</label>
                <select className={inputCls} value={editEmpBranchId} onChange={(e) => setEditEmpBranchId(e.target.value)}>
                  {branchesList.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </BottomSheet>
      </div>
    );
  }

  // ==================== ORV-110..120 SETTINGS, SUBSCRIPTION, BACKUP, SYNC, PRIVACY ====================
  if (['ORV-110', 'ORV-111', 'ORV-112', 'ORV-113', 'ORV-114', 'ORV-115', 'ORV-116', 'ORV-117', 'ORV-118', 'ORV-119', 'ORV-120'].includes(sc)) {
    const settingsTabs = [
      { id: 'ORV-110', label: 'الإعدادات العامة' },
      { id: 'ORV-111', label: 'الفروع' },
      { id: 'ORV-112', label: 'الضرائب والترقيم' },
      { id: 'ORV-113', label: 'أسعار الصرف' },
      { id: 'ORV-115', label: 'قوالب الطباعة' },
      { id: 'ORV-116', label: 'الاشتراك' },
      { id: 'ORV-117', label: 'النسخ المستقرة' },
      { id: 'ORV-119', label: 'طابور المزامنة' },
      { id: 'ORV-120', label: 'الأمان والمظهر' },
    ].filter((t) => ctx.can(t.id) && (ctx.user.roleKey !== 'platform' || ['ORV-116', 'ORV-120'].includes(t.id)));
    void settingsTabs;

    const DOC_PREFIX_CONFIG: Array<{ kind: string; labelAr: string; defaultPrefix: string }> = [
      { kind: 'sale', labelAr: 'فاتورة مبيعات', defaultPrefix: 'INV' },
      { kind: 'quote', labelAr: 'عرض سعر', defaultPrefix: 'QTE' },
      { kind: 'order', labelAr: 'أمر شراء', defaultPrefix: 'ORD' },
      { kind: 'purchase', labelAr: 'فاتورة مشتريات', defaultPrefix: 'PUR' },
      { kind: 'sale_return', labelAr: 'مرتجع مبيعات', defaultPrefix: 'RET' },
      { kind: 'purchase_return', labelAr: 'مرتجع مشتريات', defaultPrefix: 'PRET' },
      { kind: 'receipt', labelAr: 'سند قبض', defaultPrefix: 'REC' },
      { kind: 'payment', labelAr: 'سند صرف', defaultPrefix: 'PAY' },
      { kind: 'transfer', labelAr: 'تحويل بين الحسابات', defaultPrefix: 'TRF' },
      { kind: 'expense', labelAr: 'سند مصروف', defaultPrefix: 'EXP' },
      { kind: 'stocktake', labelAr: 'محضر جرد', defaultPrefix: 'STK' },
      { kind: 'manual_journal', labelAr: 'قيد يومية يدوي', defaultPrefix: 'JRN' },
    ];

    if (sc === 'ORV-111') {
      const isOwner = ctx.user.roleKey === 'owner';
      const canAddBranch = isOwner && ctx.can('ORV-111', 'add');
      const canEditBranch = isOwner && ctx.can('ORV-111', 'edit');
      const canDeleteBranch = isOwner && (ctx.can('ORV-111', 'delete') || ctx.can('ORV-111', 'edit'));
      const defBranchId = ctx.settings.defaultBranchId || 'br-main';
      const allBranches = ctx.ops?.branches || [];
      const bq = branchSearch.trim().toLowerCase();
      const filteredBranches = allBranches.filter((b) => {
        if (!bq) return true;
        return `${b.name || ''} ${b.city || ''} ${b.address || ''}`.toLowerCase().includes(bq);
      });
      return (
        <div className="space-y-3" data-testid="branches-view">
          <ScreenHeader code="ORV-111" lang={ctx.lang} />
          {!isOwner && (
            <div className={`${cardCls} px-3.5 py-2.5 text-xs font-medium text-[var(--warn)]`}>
              إدارة الفروع وإضافة أو حذف المواقع متاحة لمالك المنشأة فقط. العرض الحالي للقراءة فقط.
            </div>
          )}
          {canAddBranch && (
            <div className={`${cardCls} p-3.5 space-y-2.5`}>
              <div className="text-xs font-bold text-[var(--text)]">إضافة فرع جديد</div>
              <input
                className={inputCls}
                value={brName}
                onChange={(e) => setBrName(e.target.value)}
                placeholder="اسم الفرع *"
              />
              <input
                className={inputCls}
                value={brCity}
                onChange={(e) => setBrCity(e.target.value)}
                placeholder="المدينة"
              />
              <input
                className={inputCls}
                value={brAddress}
                onChange={(e) => setBrAddress(e.target.value)}
                placeholder="العنوان التفصيلي (اختياري)"
              />
              <button
                type="button"
                disabled={branchBusy}
                onClick={async () => {
                  if (branchBusy) return;
                  if (!brName.trim()) {
                    ctx.notify('يرجى إدخال اسم الفرع أولاً.', 'warn');
                    return;
                  }
                  setBranchBusy(true);
                  try {
                    await apiFetch('/api/settings/branches', {
                      method: 'POST',
                      body: JSON.stringify({ name: brName.trim(), city: brCity.trim(), address: brAddress.trim() }),
                    });
                    setBrName('');
                    setBrCity('');
                    setBrAddress('');
                    await ctx.refreshAll();
                    ctx.notify('تمت إضافة الفرع بنجاح', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر إضافة الفرع', 'err');
                  } finally {
                    setBranchBusy(false);
                  }
                }}
                className={`${btnPrimary} w-full disabled:opacity-50`}
              >
                {branchBusy ? 'جارٍ الإضافة...' : 'إضافة فرع جديد'}
              </button>
            </div>
          )}

          <div className={`${cardCls} p-2.5`}>
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                className={`${inputCls} pr-9 pl-9`}
                value={branchSearch}
                onChange={(e) => setBranchSearch(e.target.value)}
                placeholder="بحث باسم الفرع أو المدينة أو العنوان..."
              />
              {branchSearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setBranchSearch('')}
                  className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-[var(--r-xs)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {filteredBranches.length === 0 ? (
            <div className={`${cardCls} p-6 text-center text-sm text-[var(--text-muted)]`}>
              {bq ? 'لا توجد فروع مطابقة لعبارة البحث.' : 'لا توجد فروع مسجلة بعد.'}
            </div>
          ) : (
            <div className={listGroupCls}>
              {filteredBranches.map((b) => {
                const isDef = b.id === defBranchId;
                return (
                  <div key={b.id} className="px-3.5 py-3 space-y-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[15px] font-extrabold text-[var(--text)]">{b.name}</span>
                        {isDef && (
                          <span className="text-[12px] font-bold px-2 py-0.5 rounded-[var(--r-xs)] bg-[var(--brand-soft)] text-[var(--brand)]">
                            الفرع الافتراضي
                          </span>
                        )}
                      </div>
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5">
                        {[b.city, b.address].filter(Boolean).join(' · ') || 'بدون مدينة محددة'}
                      </div>
                    </div>
                    {(canEditBranch || (canDeleteBranch && !isDef)) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!isDef && canEditBranch && (
                          <button
                            type="button"
                            disabled={branchEditBusy}
                            onClick={async () => {
                              if (branchEditBusy) return;
                              setBranchEditBusy(true);
                              try {
                                await apiFetch(`/api/settings/branches/${b.id}`, {
                                  method: 'PUT',
                                  body: JSON.stringify({ name: b.name, city: b.city, address: b.address, setDefault: true }),
                                });
                                await ctx.refreshAll();
                                ctx.notify(`تم تعيين (${b.name}) كفرع افتراضي`, 'ok');
                              } catch (err) {
                                ctx.notify(err instanceof Error ? err.message : 'تعذر التعيين', 'err');
                              } finally {
                                setBranchEditBusy(false);
                              }
                            }}
                            className={`${btnSecondary} min-h-[44px] px-2.5 text-xs disabled:opacity-50`}
                          >
                            تعيين كافتراضي
                          </button>
                        )}
                        {canEditBranch && (
                          <button
                            type="button"
                            onClick={() => setEditingBranch({ id: b.id, name: b.name, city: b.city || '', address: b.address || '' })}
                            className={`${btnSecondary} min-h-[44px] px-2.5 text-xs`}
                          >
                            تعديل
                          </button>
                        )}
                        {canDeleteBranch && !isDef && allBranches.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setPendingDeleteBranch({ id: b.id, name: b.name })}
                            className={`${btnDanger} min-h-[44px] px-2.5 text-xs`}
                          >
                            حذف
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <BottomSheet
            open={Boolean(editingBranch)}
            title="تعديل بيانات الفرع"
            onClose={() => { if (!branchEditBusy) setEditingBranch(null); }}
            footer={
              editingBranch && (
                <div className="w-full grid grid-cols-2 gap-2">
                  <button type="button" disabled={branchEditBusy} onClick={() => setEditingBranch(null)} className={`${btnSecondary} disabled:opacity-50`}>إلغاء</button>
                  <button
                    type="button"
                    disabled={branchEditBusy}
                    onClick={async () => {
                      if (branchEditBusy) return;
                      if (!editingBranch.name.trim()) {
                        ctx.notify('اسم الفرع لا يمكن أن يكون فارغاً.', 'warn');
                        return;
                      }
                      setBranchEditBusy(true);
                      try {
                        await apiFetch(`/api/settings/branches/${editingBranch.id}`, {
                          method: 'PUT',
                          body: JSON.stringify({
                            name: editingBranch.name.trim(),
                            city: editingBranch.city.trim(),
                            address: editingBranch.address.trim(),
                          }),
                        });
                        setEditingBranch(null);
                        await ctx.refreshAll();
                        ctx.notify('تم تحديث بيانات الفرع بنجاح', 'ok');
                      } catch (err) {
                        ctx.notify(err instanceof Error ? err.message : 'تعذر التحديث', 'err');
                      } finally {
                        setBranchEditBusy(false);
                      }
                    }}
                    className={`${btnPrimary} disabled:opacity-50`}
                  >
                    {branchEditBusy ? 'جارٍ الحفظ...' : 'حفظ التعديل'}
                  </button>
                </div>
              )
            }
          >
            {editingBranch && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">اسم الفرع *</label>
                  <input
                    className={inputCls}
                    value={editingBranch.name}
                    onChange={(e) => setEditingBranch({ ...editingBranch, name: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">المدينة</label>
                  <input
                    className={inputCls}
                    value={editingBranch.city}
                    onChange={(e) => setEditingBranch({ ...editingBranch, city: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">العنوان</label>
                  <input
                    className={inputCls}
                    value={editingBranch.address}
                    onChange={(e) => setEditingBranch({ ...editingBranch, address: e.target.value })}
                  />
                </div>
              </div>
            )}
          </BottomSheet>

          <ConfirmSheet
            open={Boolean(pendingDeleteBranch)}
            title="تأكيد حذف الفرع"
            message={`هل أنت متأكد من حذف الفرع (${pendingDeleteBranch?.name || ''})؟ لن يُسمح بالحذف إذا كان مرتبطاً بمستخدمين أو موظفين أو مستودعات أو مستندات.`}
            confirmLabel={branchDeleteBusy ? 'جارٍ الحذف...' : 'حذف الفرع'}
            cancelLabel="تراجع"
            tone="danger"
            busy={branchDeleteBusy}
            onCancel={() => { if (!branchDeleteBusy) setPendingDeleteBranch(null); }}
            onConfirm={async () => {
              if (!pendingDeleteBranch || branchDeleteBusy) return;
              setBranchDeleteBusy(true);
              try {
                await apiFetch(`/api/settings/branches/${pendingDeleteBranch.id}`, { method: 'DELETE' });
                setPendingDeleteBranch(null);
                await ctx.refreshAll();
                ctx.notify('تم حذف الفرع بنجاح', 'ok');
              } catch (err) {
                ctx.notify(err instanceof Error ? err.message : 'تعذر حذف الفرع', 'err');
              } finally {
                setBranchDeleteBusy(false);
              }
            }}
          />
        </div>
      );
    }

    if (sc === 'ORV-112') {
      const isOwner = ctx.user.roleKey === 'owner';
      const pq = prefixSearch.trim().toLowerCase();
      const filteredPrefixes = DOC_PREFIX_CONFIG.filter((cfg) => {
        if (!pq) return true;
        const currVal = sDocPrefixes[cfg.kind] ?? cfg.defaultPrefix;
        return `${cfg.labelAr} ${cfg.kind} ${cfg.defaultPrefix} ${currVal}`.toLowerCase().includes(pq);
      });
      return (
        <div className="space-y-3" data-testid="tax-prefixes-view">
          <ScreenHeader
            code="ORV-112"
            lang={ctx.lang}
            actions={
              <button type="button" onClick={() => ctx.go('ORV-113')} className={btnSecondary}>
                أسعار الصرف
              </button>
            }
          />
          {!isOwner && (
            <div className={`${cardCls} px-3.5 py-2.5 text-xs font-medium text-[var(--warn)]`}>
              تعديل الضرائب وبادئات الترقيم متاح لمالك المنشأة فقط. العرض الحالي للقراءة فقط.
            </div>
          )}
          <div className="space-y-3">
            <div className={`${cardCls} p-3.5 space-y-3`}>
              <h2 className="font-bold text-sm text-[var(--text)]">العملة الأساسية وضريبة القيمة المضافة</h2>
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">العملة الأساسية للمنشأة</label>
                <select className={inputCls} disabled={!isOwner} value={sCurrency} onChange={(e) => setSCurrency(e.target.value)}>
                  {CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.nameAr}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">أجزاء العملة</label>
                <input
                  className={inputCls}
                  disabled={!isOwner}
                  value={sCurrencySubunit}
                  onChange={(e) => setSCurrencySubunit(e.target.value)}
                  placeholder="هللة / فلس / قرش"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">الرقم الضريبي للمنشأة</label>
                <input className={`${inputCls} tabular-nums`} disabled={!isOwner} value={sTaxNo} onChange={(e) => setSTaxNo(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">نسبة الضريبة (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  disabled={!isOwner}
                  className={`${inputCls} tabular-nums`}
                  value={sTaxRate}
                  onChange={(e) => setSTaxRate(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">نمط الاحتساب</label>
                <select className={inputCls} disabled={!isOwner} value={sTaxMode} onChange={(e) => setSTaxMode(e.target.value as 'exclusive' | 'inclusive')}>
                  <option value="exclusive">غير شامل الضريبة</option>
                  <option value="inclusive">شامل الضريبة</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--text)] pt-1">
                <span>تفعيل الضريبة تلقائياً على الفواتير</span>
                <ToggleSwitch disabled={!isOwner} checked={sTaxEn} onChange={setSTaxEn} ariaLabel="تفعيل الضريبة تلقائياً على الفواتير" />
              </div>
            </div>

            <div className={`${cardCls} p-3.5 space-y-3`}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold text-sm text-[var(--text)]">بادئات ترقيم المستندات</h2>
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => setSDocPrefixes({})}
                    className={`${btnSecondary} min-h-[44px] px-2.5 text-xs`}
                  >
                    استعادة الافتراضي
                  </button>
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                تتحكم هذه البادئات بالرمز التسلسلي التلقائي لكل فاتورة أو سند عند الترحيل (أحرف إنجليزية أو أرقام حتى 8 خانات).
              </p>
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  className={`${inputCls} pr-9 pl-9`}
                  value={prefixSearch}
                  onChange={(e) => setPrefixSearch(e.target.value)}
                  placeholder="بحث باسم المستند أو البادئة..."
                />
                {prefixSearch && (
                  <button
                    type="button"
                    aria-label="مسح البحث"
                    onClick={() => setPrefixSearch('')}
                    className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-[var(--r-xs)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {filteredPrefixes.length === 0 ? (
                  <div className="text-xs text-center text-[var(--text-muted)] py-4">
                    لا توجد بادئات مطابقة لعبارة البحث.
                  </div>
                ) : (
                  filteredPrefixes.map((cfg) => (
                    <div key={cfg.kind} className="flex items-center justify-between gap-2 p-2.5 rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)]/40">
                      <span className="text-xs font-medium text-[var(--text)]">{cfg.labelAr}</span>
                      <input
                        className={`${inputCls} w-24 text-center tabular-nums uppercase py-1.5 min-h-[44px]`}
                        maxLength={8}
                        dir="ltr"
                        disabled={!isOwner}
                        value={sDocPrefixes[cfg.kind] ?? cfg.defaultPrefix}
                        onChange={(e) =>
                          setSDocPrefixes((prev) => ({
                            ...prev,
                            [cfg.kind]: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 8),
                          }))
                        }
                      />
                    </div>
                  ))
                )}
              </div>
              {isOwner && (
                <button
                  type="button"
                  disabled={taxSaving}
                  onClick={async () => {
                    if (taxSaving) return;
                    if (!Number.isFinite(sTaxRate) || sTaxRate < 0 || sTaxRate > 100) {
                      ctx.notify('نسبة الضريبة يجب أن تكون بين 0 و 100.', 'warn');
                      return;
                    }
                    setTaxSaving(true);
                    try {
                      await apiFetch('/api/settings', {
                        method: 'PUT',
                        body: JSON.stringify({
                          currency: sCurrency,
                          currencySubunit: sCurrencySubunit.trim(),
                          taxNo: sTaxNo.trim(),
                          taxRate: sTaxRate,
                          taxEnabled: sTaxEn,
                          taxMode: sTaxMode,
                          docPrefixes: sDocPrefixes,
                        }),
                      });
                      await ctx.refreshAll();
                      ctx.notify('تم حفظ إعدادات الضريبة والعملات وبادئات الترقيم', 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر الحفظ', 'err');
                    } finally {
                      setTaxSaving(false);
                    }
                  }}
                  className={`${btnPrimary} w-full disabled:opacity-50`}
                >
                  {taxSaving ? 'جارٍ الحفظ...' : 'حفظ الضرائب والترقيم'}
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    if (sc === 'ORV-113') {
      const isOwner = ctx.user.roleKey === 'owner';
      const exq = exSearch.trim().toLowerCase();
      const filteredRates = (ctx.ops?.exchangeRates || []).filter((r) => {
        if (!exq) return true;
        return r.currency.toLowerCase().includes(exq);
      });
      return (
        <div className="space-y-3" data-testid="exchange-rates-view">
          <ScreenHeader code="ORV-113" lang={ctx.lang} />
          {!isOwner && (
            <div className={`${cardCls} px-3.5 py-2.5 text-xs font-medium text-[var(--warn)]`}>
              تعديل أو حذف أسعار الصرف متاح لمالك المنشأة فقط. العرض الحالي للقراءة فقط.
            </div>
          )}
          <div className={`${cardCls} p-3.5 space-y-2.5`}>
            <div className="text-xs text-[var(--text-muted)]">
              العملة الأساسية للمنشأة: <strong className="font-mono-num text-[var(--text)]">{ctx.settings.currency || 'SAR'}</strong>
            </div>
            {isOwner && (
              <>
                <select className={inputCls} value={exCurr} onChange={(e) => setExCurr(e.target.value)}>
                  {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.nameAr}</option>)}
                </select>
                <input
                  type="number"
                  step="any"
                  min="0.000001"
                  className={`${inputCls} font-mono-num`}
                  value={exRate}
                  onChange={(e) => setExRate(Number(e.target.value))}
                  placeholder="سعر الصرف مقابل العملة الأساسية"
                />
                <button
                  type="button"
                  disabled={exBusy}
                  onClick={async () => {
                    if (exBusy) return;
                    if (!Number.isFinite(exRate) || exRate <= 0 || exRate > 1_000_000) {
                      ctx.notify('سعر الصرف يجب أن يكون رقماً موجباً أكبر من الصفر.', 'warn');
                      return;
                    }
                    setExBusy(true);
                    try {
                      await apiFetch('/api/settings/exchange-rates', {
                        method: 'POST',
                        body: JSON.stringify({ currency: exCurr, rateToBase: exRate }),
                      });
                      await ctx.refreshAll();
                      ctx.notify('تم تحديث سعر الصرف', 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ سعر الصرف', 'err');
                    } finally {
                      setExBusy(false);
                    }
                  }}
                  className={`${btnPrimary} w-full disabled:opacity-50`}
                >
                  {exBusy ? 'جارٍ الحفظ...' : 'حفظ السعر'}
                </button>
              </>
            )}
          </div>

          <div className={`${cardCls} p-2.5`}>
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                className={`${inputCls} pr-9 pl-9`}
                value={exSearch}
                onChange={(e) => setExSearch(e.target.value)}
                placeholder="بحث برمز العملة (مثل USD)..."
              />
              {exSearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setExSearch('')}
                  className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-[var(--r-xs)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div className={listGroupCls}>
            {filteredRates.map((r) => (
              <div key={r.id} className="px-3.5 py-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono-num font-extrabold text-[15px] text-[var(--text)]">{r.currency}</div>
                  <div className="font-mono-num text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5">آخر تحديث: {formatDateAr(r.updated_at, ctx.lang)}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="font-mono-num font-extrabold text-[16px] text-[var(--brand)]">{r.rate_to_base}</div>
                  {isOwner && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setExCurr(r.currency);
                          setExRate(Number(r.rate_to_base));
                        }}
                        className={`${btnSecondary} min-h-[40px] px-2.5 text-xs`}
                      >
                        تعديل
                      </button>
                      <button
                        type="button"
                        aria-label={`حذف سعر ${r.currency}`}
                        onClick={() => setPendingDeleteExCurr(r.currency)}
                        className={`${btnDanger} min-h-[40px] px-2.5`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
            {filteredRates.length === 0 && (
              <div className="p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                {exq ? 'لا توجد عملات مطابقة لعبارة البحث.' : 'لا توجد أسعار صرف مضافة بعد.'}
              </div>
            )}
          </div>

          <ConfirmSheet
            open={Boolean(pendingDeleteExCurr)}
            title="تأكيد حذف سعر الصرف"
            message={`هل أنت متأكد من حذف سعر صرف العملة (${pendingDeleteExCurr || ''})؟`}
            confirmLabel={exDeleteBusy ? 'جارٍ الحذف...' : 'حذف'}
            cancelLabel="تراجع"
            tone="danger"
            busy={exDeleteBusy}
            onCancel={() => { if (!exDeleteBusy) setPendingDeleteExCurr(null); }}
            onConfirm={async () => {
              if (!pendingDeleteExCurr || exDeleteBusy) return;
              setExDeleteBusy(true);
              try {
                await apiFetch(`/api/settings/exchange-rates/${pendingDeleteExCurr}`, { method: 'DELETE' });
                setPendingDeleteExCurr(null);
                await ctx.refreshAll();
                ctx.notify('تم حذف سعر الصرف بنجاح', 'ok');
              } catch (err) {
                ctx.notify(err instanceof Error ? err.message : 'تعذر حذف سعر الصرف', 'err');
              } finally {
                setExDeleteBusy(false);
              }
            }}
          />
        </div>
      );
    }

    if (sc === 'ORV-114') {
      const isOwner = ctx.user.roleKey === 'owner';
      const canEditDocNum = isOwner && ctx.can('ORV-114', 'edit');
      const pq = prefixSearch.trim().toLowerCase();
      const filteredDocPrefixes = DOC_PREFIX_CONFIG.filter((cfg) => {
        if (!pq) return true;
        const currVal = sDocPrefixes[cfg.kind] ?? cfg.defaultPrefix;
        return `${cfg.labelAr} ${cfg.kind} ${cfg.defaultPrefix} ${currVal}`.toLowerCase().includes(pq);
      });
      return (
        <div className="space-y-3" data-testid="doc-numbering-view">
          <ScreenHeader
            code="ORV-114"
            lang={ctx.lang}
            actions={
              canEditDocNum ? (
                <button type="button" onClick={() => setSDocPrefixes({})} className={`${btnSecondary} min-h-[42px] px-3 text-xs`}>
                  استعادة الافتراضي
                </button>
              ) : undefined
            }
          />
          {!isOwner && (
            <div className={`${cardCls} px-3.5 py-2.5 text-xs font-medium text-[var(--warn)]`}>
              تعديل بادئات ترقيم المستندات متاح لمالك المنشأة فقط. العرض الحالي للقراءة فقط.
            </div>
          )}
          <div className={`${cardCls} p-3.5 space-y-3`}>
            <div>
              <h2 className="font-bold text-sm text-[var(--text)]">بادئات ترقيم المستندات والسجلات</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
                اضبط بادئة الترقيم التسلسلي لكل مستند داخل المنشأة (أحرف إنجليزية أو أرقام حتى 8 خانات).
              </p>
            </div>
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                className={`${inputCls} pr-9 pl-9`}
                value={prefixSearch}
                onChange={(e) => setPrefixSearch(e.target.value)}
                placeholder="بحث باسم المستند أو البادئة..."
              />
              {prefixSearch && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setPrefixSearch('')}
                  className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-[var(--r-xs)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="space-y-2">
              {filteredDocPrefixes.length === 0 ? (
                <div className="py-5 text-center text-xs text-[var(--text-muted)]">لا توجد بادئات مطابقة لعبارة البحث.</div>
              ) : (
                filteredDocPrefixes.map((cfg) => {
                  const prefixVal = sDocPrefixes[cfg.kind] ?? cfg.defaultPrefix;
                  return (
                    <div key={cfg.kind} className="flex items-center justify-between gap-2 p-2.5 rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)]/40">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--text)]">{cfg.labelAr}</div>
                        <div className="text-[11px] font-mono-num text-[var(--text-muted)]" dir="ltr">
                          مثال: {prefixVal || cfg.defaultPrefix}-0001
                        </div>
                      </div>
                      <input
                        className={`${inputCls} w-24 text-center tabular-nums uppercase py-1.5 min-h-[44px]`}
                        maxLength={8}
                        dir="ltr"
                        disabled={!canEditDocNum}
                        value={prefixVal}
                        onChange={(e) =>
                          setSDocPrefixes((prev) => ({
                            ...prev,
                            [cfg.kind]: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 8),
                          }))
                        }
                      />
                    </div>
                  );
                })
              )}
            </div>
            {canEditDocNum && (
              <button
                type="button"
                disabled={docNumSaving}
                onClick={async () => {
                  if (docNumSaving) return;
                  setDocNumSaving(true);
                  try {
                    await apiFetch('/api/settings', {
                      method: 'PUT',
                      body: JSON.stringify({ docPrefixes: sDocPrefixes }),
                    });
                    await ctx.refreshAll();
                    ctx.notify('تم حفظ إعدادات ترقيم المستندات بنجاح', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ إعدادات الترقيم', 'err');
                  } finally {
                    setDocNumSaving(false);
                  }
                }}
                className={`${btnPrimary} w-full disabled:opacity-50`}
              >
                {docNumSaving ? 'جارٍ الحفظ...' : 'حفظ ترقيم المستندات'}
              </button>
            )}
          </div>
        </div>
      );
    }

    if (sc === 'ORV-115') {
      const isOwner = ctx.user.roleKey === 'owner';
      const canEditPrintTpl = isOwner && ctx.can('ORV-115', 'edit');
      const paperOptions: Array<{ id: '58' | '80' | 'a4'; title: string; badge: string; desc: string }> = [
        { id: '58', title: 'حراري 58mm', badge: '58 مم', desc: 'طابعات البلوتوث الجيبية المدمجة للمندوبين والفواتير المتنقلة' },
        { id: '80', title: 'حراري 80mm', badge: '80 مم', desc: 'طابعات الإيصالات الحرارية القياسية في نقاط البيع' },
        { id: 'a4', title: 'ورق A4', badge: 'A4', desc: 'الفواتير الرسمية وعروض الأسعار وكشوف الحساب الكاملة' },
      ];
      return (
        <div className="space-y-3" data-testid="print-templates-view">
          <ScreenHeader
            code="ORV-115"
            lang={ctx.lang}
            title="قوالب الطباعة وحجم الورق"
            subtitle="اختيار المقاس الافتراضي للفواتير الحرارية (58mm / 80mm) أو ورق A4 وتذييل الطباعة"
          />
          {!isOwner && (
            <div className={`${cardCls} px-3.5 py-2.5 text-xs font-medium text-[var(--warn)]`}>
              تعديل قوالب الطباعة وتذييل الفواتير متاح لمالك المنشأة فقط. العرض الحالي للقراءة فقط.
            </div>
          )}
          <div className="space-y-3">
            <div className={`${cardCls} p-3.5 space-y-3`}>
              <div className="flex items-center gap-2 font-bold text-sm text-[var(--text)]">
                <Printer className="w-4 h-4 text-[var(--brand)]" />
                <span>اختر مقاس ورق الطباعة الافتراضي</span>
              </div>
              <div className="grid grid-cols-1 gap-2">
                {paperOptions.map((opt) => {
                  const active = sPaper === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!canEditPrintTpl}
                      data-testid={`paper-option-${opt.id}`}
                      onClick={() => setSPaper(opt.id)}
                      className={`w-full p-3 rounded-[var(--r-tile)] border text-start cursor-pointer transition-all space-y-1 disabled:opacity-70 ${
                        active
                          ? 'border-[var(--brand)] bg-[var(--brand-soft)] shadow-[var(--shadow-sm)]'
                          : 'border-[var(--border)] bg-[var(--surface-2)] active:border-[var(--brand)]/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-[var(--text)]">{opt.title}</span>
                        <span
                          className={`text-[11px] font-mono-num font-bold px-2 py-0.5 rounded-[var(--r-sm)] ${
                            active ? 'bg-[var(--primary-solid)] text-[var(--on-primary)]' : 'bg-[var(--surface)] text-[var(--text-muted)]'
                          }`}
                        >
                          {opt.badge}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] leading-snug">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-2.5 pt-2 border-t border-[var(--border)]">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">الرقم الضريبي الظاهر في الفاتورة</label>
                  <input className={`${inputCls} font-mono-num`} disabled={!canEditPrintTpl} value={sTaxNo} onChange={(e) => setSTaxNo(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">تذييل الفاتورة ورسالة الشكر</label>
                  <input className={inputCls} disabled={!canEditPrintTpl} value={sFooter} onChange={(e) => setSFooter(e.target.value)} placeholder="شكراً لتعاملكم معنا" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">تذييل سندات القبض والصرف وكشوف الحساب</label>
                  <input className={inputCls} disabled={!canEditPrintTpl} value={sVoucherFooter} onChange={(e) => setSVoucherFooter(e.target.value)} placeholder="يعتمد هذا السند كإثبات استلام رسمي" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">ملاحظات وشروط أسفل الفاتورة</label>
                  <input className={inputCls} disabled={!canEditPrintTpl} value={sPrintNotes} onChange={(e) => setSPrintNotes(e.target.value)} placeholder="البضاعة المباعة ترد وتستبدل خلال 7 أيام..." />
                </div>
                <div className="grid grid-cols-1 gap-2 pt-1 text-xs">
                  <div className="flex items-center justify-between gap-2 p-2 rounded-[var(--r-sm)] bg-[var(--surface-2)]/40 border border-[var(--bd)] text-[var(--text)]">
                    <span>إظهار الرقم الضريبي</span>
                    <ToggleSwitch disabled={!canEditPrintTpl} checked={sPrintShowTaxNo} onChange={setSPrintShowTaxNo} ariaLabel="إظهار الرقم الضريبي" />
                  </div>
                  <div className="flex items-center justify-between gap-2 p-2 rounded-[var(--r-sm)] bg-[var(--surface-2)]/40 border border-[var(--bd)] text-[var(--text)]">
                    <span>إظهار عمود الخصم</span>
                    <ToggleSwitch disabled={!canEditPrintTpl} checked={sPrintShowDiscount} onChange={setSPrintShowDiscount} ariaLabel="إظهار عمود الخصم" />
                  </div>
                  <div className="flex items-center justify-between gap-2 p-2 rounded-[var(--r-sm)] bg-[var(--surface-2)]/40 border border-[var(--bd)] text-[var(--text)]">
                    <span>إظهار الباركود</span>
                    <ToggleSwitch disabled={!canEditPrintTpl} checked={sPrintShowBarcode} onChange={setSPrintShowBarcode} ariaLabel="إظهار الباركود" />
                  </div>
                  <div className="flex items-center justify-between gap-2 p-2 rounded-[var(--r-sm)] bg-[var(--surface-2)]/40 border border-[var(--bd)] text-[var(--text)]">
                    <span>إظهار رمز QR</span>
                    <ToggleSwitch disabled={!canEditPrintTpl} checked={sPrintShowQr} onChange={setSPrintShowQr} ariaLabel="إظهار رمز QR" />
                  </div>
                </div>
              </div>

              <div className={`grid ${canEditPrintTpl ? 'grid-cols-2' : 'grid-cols-1'} gap-2 pt-1`}>
                {canEditPrintTpl && (
                  <button
                    type="button"
                    disabled={printTemplateSaving}
                    data-testid="save-print-template-btn"
                    onClick={async () => {
                      if (printTemplateSaving) return;
                      setPrintTemplateSaving(true);
                      try {
                        await apiFetch('/api/settings', {
                          method: 'PUT',
                          body: JSON.stringify({
                            paper: sPaper,
                            footer: sFooter.trim(),
                            voucherFooter: sVoucherFooter.trim(),
                            printNotes: sPrintNotes.trim(),
                            printShowTaxNo: sPrintShowTaxNo,
                            printShowDiscount: sPrintShowDiscount,
                            printShowBarcode: sPrintShowBarcode,
                            printShowQr: sPrintShowQr,
                            taxNo: sTaxNo.trim(),
                          }),
                        });
                        await ctx.refreshAll();
                        ctx.notify(`تم حفظ قالب الطباعة (${sPaper === 'a4' ? 'A4' : `${sPaper}mm`}) بنجاح`, 'ok');
                      } catch (err) {
                        ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ القالب', 'err');
                      } finally {
                        setPrintTemplateSaving(false);
                      }
                    }}
                    className={`${btnPrimary} w-full text-xs disabled:opacity-50`}
                  >
                    {printTemplateSaving ? 'جارٍ الحفظ...' : 'حفظ القالب'}
                  </button>
                )}
                <PrintButton label="اختبار الطباعة" />
              </div>
            </div>

            <div className={`${cardCls} p-3.5 space-y-2.5`}>
              <div className="text-xs font-bold text-[var(--text-muted)]">
                معاينة حية لمقاس الفاتورة ({sPaper === 'a4' ? 'A4 الرسمي' : `حراري ${sPaper}mm`})
              </div>
              <div
                className={`mx-auto rounded-[var(--r-tile)] border border-[var(--border-strong)] bg-[var(--surface-2)] transition-all ${
                  sPaper === '58' ? 'max-w-[230px] p-3 text-[11px]' : sPaper === '80' ? 'max-w-[300px] p-3.5 text-xs' : 'w-full p-4 text-xs'
                }`}
              >
                <div className="flex items-center gap-2 pb-2.5 border-b border-[var(--border)]">
                  {Boolean(sLogoDataUrl && sLogoDataUrl.startsWith('data:image/')) && (
                    <img
                      src={sLogoDataUrl}
                      alt="شعار المنشأة"
                      style={{ width: sPaper === '58' ? 24 : 30, height: sPaper === '58' ? 24 : 30 }}
                      className="rounded-[var(--r-tile)] object-cover border border-[var(--bd)] bg-[var(--card)] shrink-0 shadow-[var(--shadow-sm)]"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="font-bold text-[var(--text)]">{sCommercialName || sName || ctx.settings.name}</div>
                    {sPrintShowTaxNo && (
                      <div className="text-[10px] font-mono-num text-[var(--text-muted)]">الرقم الضريبي: {sTaxNo || '—'}</div>
                    )}
                  </div>
                </div>
                <div className="py-2 space-y-1 border-b border-[var(--border)] font-mono-num">
                  <div className="flex justify-between">
                    <span>فاتورة مبيعات #INV-101</span>
                    <span>{formatDateAr(getLocalToday(), ctx.lang)}</span>
                  </div>
                  <div className="flex justify-between text-[var(--text-muted)]">
                    <span>صنف تجريبي × 2 {sPrintShowDiscount ? '(خصم 0)' : ''}</span>
                    <span>{formatMoney(150, curr, ctx.lang)}</span>
                  </div>
                </div>
                <div className="pt-2 flex justify-between font-bold text-[var(--brand)] font-mono-num">
                  <span>الإجمالي شامل الضريبة</span>
                  <span>{formatMoney(172.5, curr, ctx.lang)}</span>
                </div>
                {sPrintNotes && (
                  <div className="mt-2 p-1.5 rounded-[var(--r-xs)] bg-[var(--surface)] text-[10px] text-[var(--text-muted)]">
                    {sPrintNotes}
                  </div>
                )}
                <div className="mt-2.5 pt-2 border-t border-dashed border-[var(--border-strong)] text-center text-[10px] text-[var(--text-muted)]">
                  {sFooter || 'شكراً لتعاملكم معنا'}
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (sc === 'ORV-116') {
      if (ctx.user.roleKey === 'platform') {
        const updateSub = async (tenantId: string, patch: { plan?: 'trial' | 'monthly' | 'yearly'; limit?: number; status?: 'active' | 'expired' }) => {
          setPlatformBusyId(tenantId);
          try {
            await apiFetch(`/api/platform/tenants/${tenantId}/subscription`, {
              method: 'PUT',
              body: JSON.stringify(patch),
            });
            await loadPlatformTenants();
            ctx.notify('تم تحديث اشتراك المنشأة بنجاح', 'ok');
          } catch (err) {
            ctx.notify(err instanceof Error ? err.message : 'تعذر تحديث الاشتراك', 'err');
          } finally {
            setPlatformBusyId(null);
          }
        };
        const ptq = platformSearch.trim().toLowerCase();
        const filteredTenants = platformTenants.filter((t) => {
          if (platformStatusFilter !== 'all' && t.subscription.status !== platformStatusFilter) return false;
          if (!ptq) return true;
          return `${t.name} ${t.id} ${t.kind} ${t.currency || ''}`.toLowerCase().includes(ptq);
        });

        return (
          <div className="space-y-3" data-testid="platform-subscriptions-view">
            <ScreenHeader
              code="ORV-116"
              lang={ctx.lang}
              title="إدارة المنشآت والاشتراكات"
              subtitle="تفعيل وإيقاف الحسابات وضبط الباقات وحدود التجربة دون الاطلاع على البيانات المالية"
              actions={
                <button type="button" onClick={() => loadPlatformTenants()} className={btnSecondary}>
                  <RefreshCw className="w-4 h-4" />
                  <span>تحديث</span>
                </button>
              }
            />
            <div className={`${cardCls} p-2.5 space-y-2`}>
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  className={`${inputCls} pr-9 pl-9`}
                  value={platformSearch}
                  onChange={(e) => setPlatformSearch(e.target.value)}
                  placeholder="بحث باسم المنشأة أو المعرف..."
                />
                {platformSearch && (
                  <button
                    type="button"
                    aria-label="مسح البحث"
                    onClick={() => setPlatformSearch('')}
                    className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-[var(--r-xs)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'all', label: `الكل (${platformTenants.length})` },
                    { id: 'active', label: `مفعّل (${platformTenants.filter((t) => t.subscription.status === 'active').length})` },
                    { id: 'expired', label: `موقوف (${platformTenants.filter((t) => t.subscription.status === 'expired').length})` },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setPlatformStatusFilter(chip.id)}
                    className={`min-h-[36px] px-3 rounded-[var(--r-xs)] text-xs font-bold border transition-all ${
                      platformStatusFilter === chip.id
                        ? 'bg-[var(--primary-solid)] text-[var(--on-primary)] border-[var(--primary-solid)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-muted)] border-[var(--border)]'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>
            <div className={listGroupCls}>
              {filteredTenants.map((t) => {
                const busy = platformBusyId === t.id;
                const isPlatformSelf = t.id === ctx.user.tenantId;
                return (
                  <div key={t.id} className="px-3.5 py-3 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-extrabold text-[15px] text-[var(--text)]">{t.name}</div>
                        <div className="font-mono-num text-[12.5px] font-medium text-[var(--text-muted)]">{t.id} · {t.kind} · {t.currency || 'SAR'}</div>
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-[var(--r-tile)] text-[12.5px] font-bold shrink-0 ${t.subscription.status === 'active' ? 'bg-[var(--income-soft)] text-[var(--income)]' : 'bg-[var(--expense-soft)] text-[var(--expense)]'}`}>
                        {t.subscription.status === 'active' ? 'مفعّل' : 'موقوف'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="font-medium text-[var(--text-muted)]">المستخدمون: <strong className="font-mono-num text-[var(--text)]">{formatInt(t.usersCount)}</strong></span>
                      <span className="font-semibold text-[var(--text-muted)] font-mono-num">
                        {t.subscription.plan === 'trial' ? `حد ${t.subscription.limit} عملية` : 'مفتوح'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 pt-0.5">
                      <select
                        disabled={busy || isPlatformSelf}
                        className={`${inputCls} py-1.5 min-h-[44px] text-[13px] flex-1`}
                        value={t.subscription.plan}
                        onChange={(e) => updateSub(t.id, { plan: e.target.value as 'trial' | 'monthly' | 'yearly' })}
                      >
                        <option value="trial">تجريبي (trial)</option>
                        <option value="monthly">شهري مفتوح</option>
                        <option value="yearly">سنوي مفتوح</option>
                      </select>
                      {!isPlatformSelf && (
                        <button
                          type="button"
                          disabled={busy}
                          data-testid={`toggle-tenant-${t.id}`}
                          onClick={() =>
                            t.subscription.status === 'active'
                              ? setPendingToggleTenant({ id: t.id, name: t.name, nextStatus: 'expired' })
                              : void updateSub(t.id, { status: 'active' })
                          }
                          className={`${t.subscription.status === 'active' ? btnDanger : btnEmerald} min-h-[44px] px-3.5 text-[13px] shrink-0`}
                        >
                          {t.subscription.status === 'active' ? 'إيقاف' : 'تفعيل'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              {filteredTenants.length === 0 && (
                <div className="p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                  {ptq || platformStatusFilter !== 'all' ? 'لا توجد منشآت مطابقة للتصفية.' : 'لا توجد منشآت مسجلة حالياً.'}
                </div>
              )}
            </div>
            <ConfirmSheet
              open={Boolean(pendingToggleTenant)}
              title="تأكيد إيقاف المنشأة"
              message={`هل أنت متأكد من إيقاف اشتراك المنشأة (${pendingToggleTenant?.name || ''})؟ سيتم منع العمليات الجديدة حتى إعادة التفعيل.`}
              confirmLabel="إيقاف الاشتراك"
              cancelLabel="تراجع"
              tone="danger"
              busy={Boolean(platformBusyId)}
              onCancel={() => { if (!platformBusyId) setPendingToggleTenant(null); }}
              onConfirm={async () => {
                if (!pendingToggleTenant) return;
                await updateSub(pendingToggleTenant.id, { status: pendingToggleTenant.nextStatus });
                setPendingToggleTenant(null);
              }}
            />
          </div>
        );
      }

      const sub = ctx.settings.subscription;
      const postedCount = ctx.dashboard?.postedCount || 0;
      const limitLabel = sub.plan === 'trial' ? `${postedCount} / ${sub.limit}` : `${postedCount} (مفتوح)`;
      return (
        <div className="space-y-3" data-testid="subscription-view">
          <ScreenHeader code="ORV-116" lang={ctx.lang} />
          <div className={`${cardCls} p-4 space-y-3`}>
            <div className="flex items-center justify-between gap-2">
              <div className="font-bold text-base text-[var(--text)]">
                الخطة الحالية:{' '}
                {sub.plan === 'trial'
                  ? `التجربة المجانية (${sub.limit} عملية)`
                  : sub.plan === 'monthly'
                    ? 'الباقة الشهرية المفتوحة'
                    : 'الباقة السنوية المفتوحة'}
              </div>
              <span
                className={`text-xs font-bold shrink-0 ${
                  sub.status === 'active'
                    ? 'text-[var(--income)]'
                    : 'text-[var(--expense)]'
                }`}
              >
                {sub.status === 'active' ? 'مفعّل' : 'موقوف'}
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              عدد العمليات المرحلة حتى الآن: <strong className="font-mono-num text-[var(--text)]">{limitLabel}</strong>
            </p>
            <div className="rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)] p-3 text-xs text-[var(--text-muted)] leading-relaxed">
              تتم إدارة الباقات وتفعيل الحسابات وتعديل حدود العمليات حصرياً عبر <strong className="text-[var(--text)]">مسؤول المنصة</strong> لضمان حوكمة الاشتراكات؛ ولا يمكن ترقية الباقة من إعدادات المنشأة.
            </div>
          </div>
        </div>
      );
    }

    if (sc === 'ORV-117' || sc === 'ORV-118') {
      const isOwner = ctx.user.roleKey === 'owner';
      const sq = snapSearch.trim().toLowerCase();
      const filteredSnapshots = snapshots.filter((snap) => {
        if (!sq) return true;
        return `${snap.label} ${snap.versionTag} ${snap.notes || ''} ${snap.createdBy || ''}`.toLowerCase().includes(sq);
      });
      return (
        <div className="space-y-3" data-testid="backup-import-view">
          <ScreenHeader code={sc} lang={ctx.lang} />
          {!isOwner && ctx.user.roleKey !== 'platform' && (
            <div className={`${cardCls} px-3.5 py-2.5 text-xs font-medium text-[var(--warn)]`}>
              النسخ الاحتياطي والاستعادة والاستيراد الجماعي متاحة لمالك المنشأة فقط.
            </div>
          )}

          {/* Stable Version Snapshots Archive & Atomic Restore */}
          {ctx.user.roleKey !== 'platform' && isOwner && (
            <div className={`${cardCls} p-3.5 space-y-3`}>
              <div>
                <h2 className="font-bold text-sm flex items-center gap-2 text-[var(--text)]">
                  <Archive className="w-4 h-4 text-[var(--brand)]" />
                  <span>أرشفة واستعادة الإصدارات المستقرة</span>
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                  احفظ لقطة موثقة كاملة لبيانات المنشأة والقيود والصلاحيات قبل أي تعديل كبير مع إمكانية الاستعادة الذرية أو التنزيل في أي وقت.
                </p>
              </div>

              {ctx.can('ORV-117', 'add') && (
                <div className="space-y-2.5 p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">اسم النسخة المستقرة</label>
                    <input
                      data-testid="snapshot-label-input"
                      className={inputCls}
                      value={snapLabel}
                      onChange={(e) => setSnapLabel(e.target.value)}
                      placeholder="مثال: إغلاق الربع الأول المستقر"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">ملاحظات الإصدار (اختياري)</label>
                    <input
                      className={inputCls}
                      value={snapNotes}
                      onChange={(e) => setSnapNotes(e.target.value)}
                      placeholder="وصف التغييرات أو نقطة الاستعادة..."
                    />
                  </div>
                  <button
                    type="button"
                    data-testid="create-snapshot-btn"
                    disabled={snapBusy}
                    onClick={async () => {
                      if (snapBusy) return;
                      if (!snapLabel.trim()) {
                        ctx.notify('يرجى إدخال اسم النسخة المستقرة', 'warn');
                        return;
                      }
                      setSnapBusy(true);
                      try {
                        await apiFetch('/api/snapshots', {
                          method: 'POST',
                          body: JSON.stringify({ label: snapLabel.trim(), versionTag: 'v3.5', notes: snapNotes.trim() }),
                        });
                        setSnapNotes('');
                        await loadSnapshots();
                        ctx.notify('تم حفظ أرشفة النسخة المستقرة بنجاح', 'ok');
                      } catch (err) {
                        ctx.notify(err instanceof Error ? err.message : 'تعذر الحفظ', 'err');
                      } finally {
                        setSnapBusy(false);
                      }
                    }}
                    className={`${btnPrimary} w-full disabled:opacity-50`}
                  >
                    <Plus className="w-4 h-4" />
                    <span>{snapBusy ? 'جارٍ الأرشفة...' : 'أرشفة لقطة مستقرة'}</span>
                  </button>
                </div>
              )}

              {snapshots.length > 0 && (
                <div className="relative">
                  <Search className="w-4 h-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    className={`${inputCls} pr-9 pl-9`}
                    value={snapSearch}
                    onChange={(e) => setSnapSearch(e.target.value)}
                    placeholder="بحث باسم اللقطة أو الملاحظات..."
                  />
                  {snapSearch && (
                    <button
                      type="button"
                      aria-label="مسح البحث"
                      onClick={() => setSnapSearch('')}
                      className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-[var(--r-xs)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}

              <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-[var(--r-tile)]">
                {filteredSnapshots.map((snap) => (
                  <div key={snap.id} data-testid={`snapshot-row-${snap.id}`} className="p-3 space-y-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-sm text-[var(--text)]">{snap.label}</span>
                        <span className="font-mono-num text-xs text-[var(--brand)]">· {snap.versionTag}</span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5 font-mono-num">
                        {formatDateAr(snap.createdAt, ctx.lang)} {snap.createdAt.slice(11, 16)} · بواسطة {snap.createdBy} · {snap.statsSummary?.docs || 0} مستند · {snap.statsSummary?.parties || 0} طرف · {snap.statsSummary?.items || 0} صنف
                      </div>
                      {snap.notes && <div className="text-xs text-[var(--text-muted)] mt-1">{snap.notes}</div>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {ctx.can('ORV-117', 'export') && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const headers = new Headers({ 'X-Requested-With': 'ORVEX' });
                              const token = getAuthToken();
                              if (token) headers.set('Authorization', `Bearer ${token}`);
                              const res = await fetch(resolveApiUrl(`/api/snapshots/${snap.id}/download`), { headers, credentials: 'include' });
                              if (!res.ok) throw new Error('تعذر تنزيل اللقطة');
                              const txt = await res.text();
                              const headerBytes = Number(res.headers.get(BACKUP_SIZE_HEADER) || 0);
                              const actualBytes = Math.max(Number.isFinite(headerBytes) ? headerBytes : 0, getUtf8ByteLength(txt));
                              downloadFile(`orvex-snapshot-${snap.versionTag}.json`, txt, 'application/json');
                              if (res.headers.get(BACKUP_EXCEEDS_LIMIT_HEADER) === '1' || actualBytes > RESTORE_MAX_BYTES) {
                                ctx.notify(formatExportExceedsLimitWarning(actualBytes), 'warn');
                              }
                            } catch (err) {
                              ctx.notify(err instanceof Error ? err.message : 'تعذر تنزيل اللقطة', 'err');
                            }
                          }}
                          className={`${btnSecondary} min-h-[44px] px-2.5 text-xs`}
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>تنزيل</span>
                        </button>
                      )}
                      {ctx.can('ORV-117', 'edit') && (
                        <button
                          type="button"
                          data-testid={`restore-snapshot-btn-${snap.id}`}
                          disabled={snapBusy}
                          onClick={() => setPendingSnapshotAction({ mode: 'restore', snap })}
                          className={`${btnEmerald} min-h-[44px] px-2.5 text-xs flex-1`}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>استعادة</span>
                        </button>
                      )}
                      {ctx.can('ORV-117', 'delete') && (
                        <button
                          type="button"
                          disabled={snapBusy}
                          onClick={() => setPendingSnapshotAction({ mode: 'delete', snap })}
                          className={`${btnDanger} min-h-[44px] px-2.5`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {filteredSnapshots.length === 0 && (
                  <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                    {sq ? 'لا توجد لقطات مطابقة لعبارة البحث.' : 'لا توجد لقطات مؤرشفة بعد. أنشئ أول نسخة مستقرة لحماية بياناتك قبل التحديثات.'}
                  </div>
                )}
              </div>
            </div>
          )}

          <ConfirmSheet
            open={Boolean(pendingSnapshotAction)}
            title={pendingSnapshotAction?.mode === 'restore' ? 'تأكيد استعادة النسخة الاحتياطية' : 'تأكيد حذف اللقطة'}
            message={
              pendingSnapshotAction?.mode === 'restore'
                ? `سيتم استرجاع بيانات المنشأة إلى حالة اللقطة (${pendingSnapshotAction.snap.label}). تأكد من رغبتك بالاستمرار.`
                : `هل تريد حذف اللقطة (${pendingSnapshotAction?.snap.label || ''}) من الأرشيف نهائياً؟`
            }
            confirmLabel={pendingSnapshotAction?.mode === 'restore' ? 'استعادة الآن' : 'حذف اللقطة'}
            tone={pendingSnapshotAction?.mode === 'restore' ? 'warning' : 'danger'}
            busy={snapBusy}
            onCancel={() => { if (!snapBusy) setPendingSnapshotAction(null); }}
            onConfirm={async () => {
              if (!pendingSnapshotAction || snapBusy) return;
              const { mode, snap } = pendingSnapshotAction;
              setSnapBusy(true);
              try {
                if (mode === 'restore') {
                  const res = await apiFetch<{ ok: boolean; restoredRows: number }>(`/api/snapshots/${snap.id}/restore`, { method: 'POST' });
                  await ctx.refreshAll();
                  ctx.notify(`تمت استعادة النسخة (${snap.label}) · ${res.restoredRows} سجل`, 'ok');
                } else {
                  await apiFetch(`/api/snapshots/${snap.id}`, { method: 'DELETE' });
                  await loadSnapshots();
                  ctx.notify('تم حذف اللقطة من الأرشيف', 'ok');
                }
                setPendingSnapshotAction(null);
              } catch (err) {
                ctx.notify(err instanceof Error ? err.message : mode === 'restore' ? 'تعذر الاستعادة' : 'تعذر حذف اللقطة', 'err');
              } finally {
                setSnapBusy(false);
              }
            }}
          />

          <EncryptedBackupPanel ctx={ctx} onRestored={() => void loadSnapshots()} />

          {isOwner && (
            <div className={`${cardCls} p-3.5 space-y-3`}>
              <div className="space-y-2.5">
                <div className="font-bold text-sm text-[var(--text)]">
                  {csvImportEntity === 'items'
                    ? 'استيراد جماعي سريع (CSV: الاسم,السعر,التكلفة)'
                    : 'استيراد جماعي سريع (CSV: الاسم,الهاتف,المدينة)'}
                </div>
                <select className={inputCls} value={csvImportEntity} onChange={(e) => setCsvImportEntity(e.target.value as 'items' | 'customers')}>
                  <option value="items">أصناف</option>
                  <option value="customers">عملاء</option>
                </select>
                <textarea rows={4} className={`${inputCls} font-mono-num text-xs`} value={csvText} onChange={(e) => setCsvText(e.target.value)} />
                <button
                  type="button"
                  disabled={csvImportBusy}
                  onClick={async () => {
                    if (csvImportBusy) return;
                    const rows = csvText
                      .split('\n')
                      .map((l) => l.split(',').map((s) => s.trim()))
                      .filter((a) => a[0])
                      .map((a) => (csvImportEntity === 'items' ? { name: a[0], price: Number(a[1] || 0), cost: Number(a[2] || 0) } : { name: a[0], phone: a[1] || '', city: a[2] || '' }));
                    if (rows.length === 0) {
                      ctx.notify('يرجى إدخال سطر واحد على الأقل للاستيراد.', 'warn');
                      return;
                    }
                    setCsvImportBusy(true);
                    try {
                      const res = await apiFetch<{ imported: number; skippedDuplicates?: number }>('/api/import/bulk', {
                        method: 'POST',
                        body: JSON.stringify({ entity: csvImportEntity, rows }),
                      });
                      await ctx.refreshAll();
                      const skipNote = res.skippedDuplicates ? ` (تم تخطي ${res.skippedDuplicates} مكرر)` : '';
                      ctx.notify(`تم استيراد ${res.imported} سجل بنجاح${skipNote}`, 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر الاستيراد الجماعي', 'err');
                    } finally {
                      setCsvImportBusy(false);
                    }
                  }}
                  className={`${btnEmerald} w-full disabled:opacity-50`}
                >
                  {csvImportBusy ? 'جارٍ الاستيراد...' : 'تنفيذ الاستيراد الجماعي'}
                </button>
              </div>
            </div>
          )}
        </div>
      );
    }

    if (sc === 'ORV-119') {
      const oq = outboxSearch.trim().toLowerCase();
      const matchOutbox = (o: OutboxItem) =>
        !oq || `${o.label || ''} ${o.endpoint || ''} ${o.lastError || ''}`.toLowerCase().includes(oq);
      const allPendingChronological = [...ctx.outbox.filter((o) => o.status === 'pending')].sort((a, b) =>
        String(a.createdAt || '').localeCompare(String(b.createdAt || '')),
      );
      const needsReviewItems = allPendingChronological.filter((o) => (!o.userId || !o.tenantId) && matchOutbox(o));
      const pendingItems = allPendingChronological.filter((o) => Boolean(o.userId) && Boolean(o.tenantId) && matchOutbox(o));
      const conflictItems = ctx.outbox.filter((o) => o.status === 'conflict' && matchOutbox(o));
      const totalReview = allPendingChronological.filter((o) => !o.userId || !o.tenantId).length;
      const totalPending = allPendingChronological.filter((o) => Boolean(o.userId) && Boolean(o.tenantId)).length;
      const totalConflict = ctx.outbox.filter((o) => o.status === 'conflict').length;
      const blockedRefs = new Set<string>();
      for (const c of ctx.outbox.filter((o) => o.status === 'conflict')) {
        extractOutboxCreatedRefs(c).forEach((r) => blockedRefs.add(r));
      }
      for (const r of allPendingChronological.filter((o) => !o.userId || !o.tenantId)) {
        extractOutboxCreatedRefs(r).forEach((ref) => blockedRefs.add(ref));
      }
      const blockedPendingIds = new Set<string>();
      for (const p of allPendingChronological.filter((o) => Boolean(o.userId) && Boolean(o.tenantId))) {
        if (extractOutboxDepRefs(p).some((d) => blockedRefs.has(d))) {
          blockedPendingIds.add(p.id);
          extractOutboxCreatedRefs(p).forEach((r) => blockedRefs.add(r));
        }
      }

      return (
        <div className="space-y-3" data-testid="sync-queue-view">
          <ScreenHeader
            code="ORV-119"
            lang={ctx.lang}
            actions={
              <button
                type="button"
                disabled={syncingNow}
                onClick={async () => {
                  if (syncingNow) return;
                  setSyncingNow(true);
                  try {
                    await ctx.runSync();
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر المزامنة', 'err');
                  } finally {
                    setSyncingNow(false);
                  }
                }}
                className={`${btnPrimary} disabled:opacity-50`}
              >
                <RefreshCw className={`w-4 h-4 ${syncingNow ? 'animate-spin' : ''}`} />
                <span>{syncingNow ? 'جارٍ المزامنة...' : 'مزامنة الآن'}</span>
              </button>
            }
          />
          <div className={`${cardCls} p-3.5 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border)] text-xs">
              <div className="text-[var(--text-muted)]">
                الاتصال: <strong className={ctx.online ? 'text-[var(--income)]' : 'text-[var(--warning)]'}>{ctx.online ? 'متصل بالخادم' : 'دون اتصال'}</strong>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {totalReview > 0 && (
                  <span className="px-2 py-0.5 rounded-[var(--r-xs)] bg-[var(--warning-soft)] text-[var(--wa)] font-bold font-mono-num">
                    للمراجعة: {totalReview}
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-[var(--r-xs)] bg-[var(--warning-soft)] text-[var(--wa)] font-bold font-mono-num">
                  معلقة: {totalPending}
                </span>
                <span className="px-2 py-0.5 rounded-[var(--r-xs)] bg-[var(--error-soft)] text-[var(--expense)] font-bold font-mono-num">
                  متعارضة: {totalConflict}
                </span>
              </div>
            </div>

            {ctx.outbox.length > 0 && (
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  className={`${inputCls} pr-9 pl-9`}
                  value={outboxSearch}
                  onChange={(e) => setOutboxSearch(e.target.value)}
                  placeholder="بحث في العمليات المعلقة أو المتعارضة..."
                />
                {outboxSearch && (
                  <button
                    type="button"
                    aria-label="مسح البحث"
                    onClick={() => setOutboxSearch('')}
                    className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-[var(--r-xs)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}

            {needsReviewItems.length > 0 && (() => {
              const isOwnerUser = ctx.user.roleKey === 'owner';
              return (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-[var(--wa)] flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>عمليات قديمة بدون مستخدم مسجل ({needsReviewItems.length}) — للمراجعة فقط:</span>
                  </div>
                  <div className="p-2.5 rounded-[8px] border border-[var(--warning-bd)] bg-[var(--warning-soft)]/30 text-[11.5px] text-[var(--text-muted)] leading-relaxed">
                    {isOwnerUser
                      ? 'هذه العمليات محفوظة قبل ربط الطابور بالمستخدم، لذلك لا تُرسل تلقائياً. بصفتك مالك المنشأة يمكنك مراجعتها واعتماد إرسالها أو حذفها مع التسجيل في سجل التدقيق.'
                      : 'هذه العمليات محفوظة قبل ربط الطابور بالمستخدم، ولن تُرسل تلقائياً. اعتماد أو حذف العمليات القديمة متاح لمالك المنشأة فقط.'}
                  </div>
                  {needsReviewItems.map((o) => (
                    <div key={o.id} className="p-3 rounded-[var(--r-tile)] border border-[var(--warning-bd)] bg-[var(--warning-soft)]/20 text-xs space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-[var(--text)] text-[13px]">{o.label}</div>
                          <div className="font-mono-num text-[11px] text-[var(--text-muted)] mt-0.5">
                            {o.endpoint}
                            {o.createdAt ? ` · ${formatDateAr(o.createdAt.slice(0, 10), ctx.lang)}` : ''}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-[var(--warning-soft)] text-[var(--wa)] shrink-0">
                          تحتاج مراجعة
                        </span>
                      </div>
                      {isOwnerUser ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await updateOutboxItem({
                                  ...o,
                                  tenantId: ctx.user.tenantId,
                                  userId: ctx.user.id,
                                  legacyApproved: true,
                                  payload: { ...o.payload, userId: ctx.user.id },
                                });
                                await ctx.runSync();
                              } catch (err) {
                                ctx.notify(err instanceof Error ? err.message : 'تعذر اعتماد العملية', 'err');
                              }
                            }}
                            className={`${btnPrimary} min-h-[44px] px-3 text-xs`}
                          >
                            اعتماد وإرسال بحسابي الحالي
                          </button>
                          <button
                            type="button"
                            onClick={() => setLegacyDeleteTarget(o)}
                            className={`${btnDanger} min-h-[44px] px-3 text-xs`}
                          >
                            حذف
                          </button>
                        </div>
                      ) : (
                        <div className="text-[11.5px] font-semibold text-[var(--wa)]">
                          اعتماد أو حذف هذه العملية متاح لمالك المنشأة فقط.
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              );
            })()}

            {conflictItems.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-[var(--expense)] flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  <span>العمليات المتعارضة ({conflictItems.length}) — تتطلب تدخلاً:</span>
                </div>
                {conflictItems.map((o) => (
                  <div key={o.id} className="p-3 rounded-[var(--r-tile)] border border-[var(--error-bd)] bg-[var(--error-soft)]/35 text-xs space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-[var(--text)] text-[13px]">{o.label}</div>
                        <div className="text-[11px] text-[var(--text-muted)] font-mono-num mt-0.5">
                          معرّف العملية: {o.id.slice(0, 16)}...
                          {o.createdAt ? ` · ${formatDateAr(o.createdAt.slice(0, 10), ctx.lang)}` : ''}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-[var(--expense)] text-white shrink-0">
                        تعارض
                      </span>
                    </div>

                    <div className="p-2.5 rounded-[8px] border border-[var(--error-bd)] bg-[var(--surface-1)] text-[var(--expense)] text-[12px] leading-relaxed">
                      <span className="font-bold">سبب التعارض: </span>
                      <span>{o.lastError || 'حدث تعارض في التحقق من الشروط أو البيانات المعتمدة على الخادم.'}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await updateOutboxItem({ ...o, status: 'pending', lastError: undefined });
                            await ctx.runSync();
                          } catch (err) {
                            ctx.notify(err instanceof Error ? err.message : 'تعذر إعادة المحاولة', 'err');
                          }
                        }}
                        className={`${btnPrimary} min-h-[44px] px-3 text-xs`}
                      >
                        إعادة المحاولة
                      </button>
                      {o.endpoint === '/api/docs/post' && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await ctx.saveDraft(o.payload);
                              await removeOutboxItem(o.id);
                              await ctx.refreshAll();
                              ctx.go('ORV-012');
                            } catch (err) {
                              ctx.notify(err instanceof Error ? err.message : 'تعذر التحويل لمسودة', 'err');
                            }
                          }}
                          className={`${btnSecondary} min-h-[44px] px-3 text-xs`}
                        >
                          تحويل إلى مسودة للمراجعة
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPendingDeleteOutbox(o)}
                        className={`${btnDanger} min-h-[44px] px-3 text-xs`}
                      >
                        إلغاء وحذف
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {pendingItems.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="text-xs font-bold text-[var(--wa)]">
                  العمليات المعلقة بانتظار المزامنة ({pendingItems.length} — مرتبة من الأقدم للأحدث):
                </div>
                {pendingItems.map((o) => {
                  const isBlocked = blockedPendingIds.has(o.id);
                  return (
                    <div key={o.id} className="p-3 rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)]/40 text-xs space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-[var(--text)]">{o.label}</div>
                          <div className="font-mono-num text-[11px] text-[var(--text-muted)] mt-0.5">
                            {o.endpoint} · محاولات: {o.tries || 0}
                            {o.createdAt ? ` · ${formatDateAr(o.createdAt.slice(0, 10), ctx.lang)}` : ''}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold shrink-0 ${
                            isBlocked ? 'bg-[var(--error-soft)] text-[var(--expense)]' : 'bg-[var(--warning-soft)] text-[var(--wa)]'
                          }`}
                        >
                          {isBlocked ? 'متوقفة على تعارض' : 'معلقة'}
                        </span>
                      </div>

                      {isBlocked && (
                        <div className="text-[11.5px] text-[var(--expense)] font-semibold">
                          تعتمد على عملية متعارضة أو بانتظار المراجعة — لن تُرسل قبل حسمها.
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        {!isBlocked && (
                          <button
                            type="button"
                            disabled={syncingNow}
                            onClick={async () => {
                              if (syncingNow) return;
                              setSyncingNow(true);
                              try {
                                await ctx.runSync();
                              } catch (err) {
                                ctx.notify(err instanceof Error ? err.message : 'تعذر إرسال العملية', 'err');
                              } finally {
                                setSyncingNow(false);
                              }
                            }}
                            className={`${btnPrimary} min-h-[44px] px-3 text-xs disabled:opacity-50`}
                          >
                            إرسال الآن
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPendingDeleteOutbox(o)}
                          className={`${btnDanger} min-h-[44px] px-3 text-xs`}
                        >
                          حذف
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {ctx.outbox.length === 0 && (
              <div className="text-xs text-[var(--text-muted)] py-6 text-center">
                طابور المزامنة فارغ — جميع العمليات مرحّلة ومتزامنة بالكامل.
              </div>
            )}
            {ctx.outbox.length > 0 && needsReviewItems.length === 0 && conflictItems.length === 0 && pendingItems.length === 0 && (
              <div className="text-xs text-[var(--text-muted)] py-6 text-center">
                لا توجد عمليات مطابقة لعبارة البحث.
              </div>
            )}
          </div>
          <ConfirmSheet
            open={Boolean(pendingDeleteOutbox)}
            title="تأكيد إزالة العملية من الطابور"
            message={`هل أنت متأكد من حذف العملية (${pendingDeleteOutbox?.label || ''}) من طابور المزامنة؟ لن تُرسل للخادم بعد الحذف.`}
            confirmLabel={outboxDeleteBusy ? 'جارٍ الحذف...' : 'حذف من الطابور'}
            cancelLabel="تراجع"
            tone="danger"
            busy={outboxDeleteBusy}
            onCancel={() => { if (!outboxDeleteBusy) setPendingDeleteOutbox(null); }}
            onConfirm={async () => {
              if (!pendingDeleteOutbox || outboxDeleteBusy) return;
              setOutboxDeleteBusy(true);
              try {
                await removeOutboxItem(pendingDeleteOutbox.id);
                setPendingDeleteOutbox(null);
                await ctx.refreshAll();
                ctx.notify('تمت إزالة العملية من الطابور', 'ok');
              } catch (err) {
                ctx.notify(err instanceof Error ? err.message : 'تعذر إزالة العملية', 'err');
              } finally {
                setOutboxDeleteBusy(false);
              }
            }}
          />
          <ConfirmSheet
            open={Boolean(legacyDeleteTarget)}
            title="تأكيد حذف عملية قديمة"
            message={
              legacyDeleteTarget
                ? `هل أنت متأكد من حذف العملية القديمة "${legacyDeleteTarget.label}"؟ سيتم تسجيل الحذف في سجل التدقيق ولا يمكن التراجع عنه.`
                : ''
            }
            confirmLabel="تأكيد الحذف وتسجيله"
            tone="danger"
            onCancel={() => setLegacyDeleteTarget(null)}
            onConfirm={async () => {
              if (!legacyDeleteTarget) return;
              const target = legacyDeleteTarget;
              try {
                await apiFetch('/api/sync/legacy-audit', {
                  method: 'POST',
                  body: JSON.stringify({
                    action: 'delete',
                    opId: target.id,
                    endpoint: target.endpoint,
                    label: target.label,
                  }),
                });
                await removeOutboxItem(target.id);
                setLegacyDeleteTarget(null);
                await ctx.refreshAll();
                ctx.notify('تم حذف العملية القديمة وتسجيلها في سجل التدقيق', 'ok');
              } catch (err) {
                ctx.notify(err instanceof Error ? err.message : 'يتطلب الحذف اتصالاً بالخادم لتسجيله في سجل التدقيق', 'err');
              }
            }}
          />
        </div>
      );
    }

    if (sc === 'ORV-120') {
      const isOwner = ctx.user.roleKey === 'owner';
      const canEditAppPrefs = isOwner && ctx.can('ORV-110', 'edit');
      const saveAppPin = async () => {
        if (pinBusy) return;
        setPinBusy(true);
        try {
          const saved = await saveLocalPin(ctx.user.id, appPinEnabled, appPinInput);
          setAppPinConfigured(Boolean(saved));
          setAppPinInput('');
          ctx.notify(appPinEnabled ? 'تم تشفير وحفظ رمز قفل الجهاز بنجاح' : 'تم إيقاف قفل التطبيق السريع', 'ok');
        } catch (err) {
          ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ إعدادات القفل محلياً', 'err');
        } finally {
          setPinBusy(false);
        }
      };

      return (
        <div className="space-y-3" data-testid="account-prefs-view">
          <ScreenHeader code="ORV-120" lang={ctx.lang} />

          <div className={`${cardCls} p-4 space-y-4`}>
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-[var(--tx)]">
                <span>المظهر العام للتطبيق</span>
                <span className="text-[11px] font-normal text-[var(--mu)]">الافتراضي: فاتح</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-[var(--r-control)] bg-[var(--surface-2)] border border-[var(--bd)]">
                {(
                  [
                    { id: 'light', label: 'فاتح', Icon: Sun },
                    { id: 'dark', label: 'داكن', Icon: Moon },
                    { id: 'auto', label: 'تلقائي', Icon: Smartphone },
                  ] as const
                ).map(({ id, label, Icon }) => {
                  const selected = ctx.themeMode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => ctx.setThemeMode(id)}
                      className={`min-h-[48px] px-2 rounded-[var(--r-sm)] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        selected
                          ? 'bg-[var(--card)] text-[var(--pri)] shadow-[var(--shadow-sm)] border border-[var(--bd)]'
                          : 'text-[var(--mu)] active:text-[var(--tx)]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => ctx.setLang(ctx.lang === 'ar' ? 'en' : 'ar')} className={`${btnSecondary} w-full text-xs`}>تبديل اللغة ({ctx.lang.toUpperCase()})</button>
              <button type="button" onClick={() => ctx.logout()} className={`${btnDanger} w-full`}>تسجيل الخروج</button>
            </div>

            {ctx.user.roleKey !== 'platform' && (
              <div className="pt-3 border-t border-[var(--border)] space-y-2.5">
                <div className="font-bold text-sm text-[var(--text)]">تنسيق التاريخ والوقت والأرقام</div>
                {!isOwner && (
                  <div className="text-[11.5px] font-medium text-[var(--warn)]">تعديل تنسيق المنشأة متاح للمالك فقط.</div>
                )}
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">صيغة التاريخ</label>
                    <select
                      className={inputCls}
                      disabled={!canEditAppPrefs}
                      value={sDateFormat}
                      onChange={(e) => setSDateFormat(e.target.value as typeof sDateFormat)}
                    >
                      <option value="YYYY/MM/DD">YYYY/MM/DD</option>
                      <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                      <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">نظام الوقت</label>
                    <select
                      className={inputCls}
                      disabled={!canEditAppPrefs}
                      value={sTimeFormat}
                      onChange={(e) => setSTimeFormat(e.target.value as typeof sTimeFormat)}
                    >
                      <option value="24h">24 ساعة</option>
                      <option value="12h">12 ساعة</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">الكسور العشرية</label>
                    <select
                      className={inputCls}
                      disabled={!canEditAppPrefs}
                      value={sDecimalPrecision}
                      onChange={(e) => setSDecimalPrecision(Number(e.target.value) as 0 | 2 | 3)}
                    >
                      <option value={0}>0 خانات</option>
                      <option value={2}>2 خانات</option>
                      <option value={3}>3 خانات</option>
                    </select>
                  </div>
                </div>
                {canEditAppPrefs && (
                  <button
                    type="button"
                    disabled={prefsBusy}
                    onClick={async () => {
                      if (prefsBusy) return;
                      setPrefsBusy(true);
                      try {
                        await apiFetch('/api/settings', {
                          method: 'PUT',
                          body: JSON.stringify({
                            dateFormat: sDateFormat,
                            timeFormat: sTimeFormat,
                            decimalPrecision: sDecimalPrecision,
                            appLockTimeoutMin: sAppLockTimeoutMin,
                          }),
                        });
                        await ctx.refreshAll();
                        ctx.notify('تم حفظ تفضيلات التنسيق والوقت', 'ok');
                      } catch (err) {
                        ctx.notify(err instanceof Error ? err.message : 'تعذر الحفظ', 'err');
                      } finally {
                        setPrefsBusy(false);
                      }
                    }}
                    className={`${btnPrimary} w-full text-xs disabled:opacity-50`}
                  >
                    {prefsBusy ? 'جارٍ الحفظ...' : 'حفظ تنسيق العرض'}
                  </button>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-[var(--border)] space-y-2.5">
              <div className="font-bold text-sm text-[var(--text)]">قفل الشاشة السريع لهذا الجهاز (PIN)</div>
              <p className="text-[11px] text-[var(--mu)] leading-relaxed">
                يُحفظ رمز القفل مشفّراً محلياً (SHA-256) لحماية الواجهة على هذا الجهاز فقط، ولا يُغني عن كلمة مرور الحساب على الخادم.
                {appPinConfigured ? ' · يوجد رمز قفل محفوظ حالياً.' : ''}
              </p>
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--text)]">
                <span>تفعيل قفل الشاشة برمز مرور سريع لهذا الجهاز</span>
                <ToggleSwitch checked={appPinEnabled} onChange={setAppPinEnabled} ariaLabel="تفعيل قفل الشاشة برمز مرور سريع لهذا الجهاز" />
              </div>
              <div className="grid grid-cols-1 gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={appPinInput}
                  onChange={(e) => setAppPinInput(e.target.value.replace(/\D/g, ''))}
                  placeholder="رمز PIN (4-8 أرقام)"
                  className={`${inputCls} font-mono-num text-center`}
                />
                <select
                  className={inputCls}
                  disabled={!canEditAppPrefs}
                  value={sAppLockTimeoutMin}
                  onChange={(e) => setSAppLockTimeoutMin(Number(e.target.value))}
                >
                  <option value={0}>بدون قفل تلقائي</option>
                  <option value={5}>قفل بعد 5 دقائق</option>
                  <option value={15}>قفل بعد 15 دقيقة</option>
                  <option value={30}>قفل بعد 30 دقيقة</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" disabled={pinBusy} onClick={saveAppPin} className={`${btnPrimary} w-full text-xs disabled:opacity-50`}>
                  {pinBusy ? 'جارٍ الحفظ...' : 'حفظ القفل السريع'}
                </button>
                <button type="button" onClick={() => ctx.lockApp()} className={`${btnSecondary} w-full text-xs`}>
                  قفل التطبيق الآن
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-[var(--border)] space-y-2.5">
              <div className="font-bold text-sm text-[var(--text)]">تغيير كلمة المرور</div>
              <input type="password" className={inputCls} value={oldPass} onChange={(e) => setOldPass(e.target.value)} placeholder="كلمة المرور الحالية" />
              <input type="password" className={inputCls} value={newPass} onChange={(e) => setNewPass(e.target.value)} placeholder="كلمة المرور الجديدة (6 أحرف فأكثر)" />
              <button
                type="button"
                disabled={passBusy}
                onClick={async () => {
                  if (passBusy) return;
                  if (!oldPass || !newPass) {
                    ctx.notify('يرجى إدخال كلمة المرور الحالية والجديدة.', 'warn');
                    return;
                  }
                  if (newPass.length < 6) {
                    ctx.notify('كلمة المرور الجديدة يجب أن لا تقل عن 6 أحرف.', 'warn');
                    return;
                  }
                  setPassBusy(true);
                  try {
                    await apiFetch('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ oldPassword: oldPass, newPassword: newPass }) });
                    setOldPass('');
                    setNewPass('');
                    ctx.notify('تم تحديث كلمة المرور', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر التغيير', 'err');
                  } finally {
                    setPassBusy(false);
                  }
                }}
                className={`${btnPrimary} w-full disabled:opacity-50`}
              >
                {passBusy ? 'جارٍ التحديث...' : 'تحديث كلمة المرور'}
              </button>
            </div>

            {ctx.user.isDemo && Boolean(ctx.demoMode) && canEditAppPrefs && (
              <div className="pt-3 border-t border-[var(--border)] space-y-2">
                <div className="font-bold text-sm text-[var(--expense)]">إعادة ضبط البيئة التجريبية</div>
                <p className="text-xs text-[var(--text-muted)]">
                  استعادة البيانات التجريبية الأصلية كاملةً وإلغاء جميع الفواتير والتعديلات المضافة أثناء التجربة.
                </p>
                <button
                  type="button"
                  onClick={() => setResetDemoConfirmOpen(true)}
                  className={`${btnDanger} w-full text-xs`}
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>إعادة ضبط البيانات التجريبية</span>
                </button>
              </div>
            )}
          </div>

          <ConfirmSheet
            open={resetDemoConfirmOpen}
            title="إعادة ضبط البيانات التجريبية"
            message="سيتم مسح كافة العمليات والتعديلات الحالية واستعادة بيانات التجربة الافتراضية من الصفر. هل تريد المتابعة؟"
            confirmLabel="نعم، إعادة الضبط الآن"
            tone="danger"
            busy={resetDemoBusy}
            onCancel={() => { if (!resetDemoBusy) setResetDemoConfirmOpen(false); }}
            onConfirm={async () => {
              if (resetDemoBusy) return;
              setResetDemoBusy(true);
              try {
                await ctx.resetDemo();
                setResetDemoConfirmOpen(false);
              } catch (err) {
                ctx.notify(err instanceof Error ? err.message : 'تعذر إعادة الضبط', 'err');
              } finally {
                setResetDemoBusy(false);
              }
            }}
          />
        </div>
      );
    }

    // ORV-110 / ORV-114 — 13-Group Organized Tenant Settings Center
    const canEditSettings = ctx.can('ORV-110', 'edit') && ctx.user.roleKey !== 'platform';
    const DirChevron = ctx.lang === 'ar' ? ChevronLeft : ChevronRight;
    const BackArrow = ctx.lang === 'ar' ? ArrowRight : ArrowLeft;

    const saveTenantPatch = async (patch: Record<string, unknown>, successMsg: string) => {
      if (!canEditSettings) {
        setSettingsSaveError('لا تملك صلاحية تعديل إعدادات المنشأة الحساسة.');
        ctx.notify('لا تملك صلاحية تعديل إعدادات المنشأة', 'err');
        return;
      }
      setSettingsSaving(true);
      setSettingsSaveError('');
      try {
        await apiFetch('/api/settings', {
          method: 'PUT',
          body: JSON.stringify(patch),
        });
        await ctx.refreshAll();
        ctx.notify(successMsg, 'ok');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'تعذر حفظ الإعدادات';
        setSettingsSaveError(msg);
        ctx.notify(msg, 'err');
      } finally {
        setSettingsSaving(false);
      }
    };

    const SETTINGS_GROUPS: Array<{
      id: string;
      num: number;
      title: string;
      desc: string;
      keywords: string;
      sensitive?: boolean;
      permitted: boolean;
      icon: React.ReactNode;
      links?: Array<{ code: string; label: string; desc: string }>;
    }> = [
      {
        id: 'basic',
        num: 1,
        title: 'البيانات الأساسية للمنشأة',
        desc: 'اسم المنشأة، الدولة، ونوع النشاط التجاري',
        keywords: 'اسم منشأة دولة نشاط قالب',
        sensitive: true,
        permitted: ctx.can('ORV-110', 'view'),
        icon: <Building2 className="w-4 h-4" />,
      },
      {
        id: 'branding_print',
        num: 2,
        title: 'الهوية والشعار وبيانات الفواتير',
        desc: 'تذييل الفواتير وقوالب الطباعة (58/80/A4)',
        keywords: 'شعار هوية فاتورة طباعة حراري تذييل',
        sensitive: false,
        permitted: ctx.can('ORV-110', 'view') || ctx.can('ORV-115', 'view'),
        icon: <Printer className="w-4 h-4" />,
        links: [{ code: 'ORV-115', label: 'قوالب الطباعة ومقاس الورق', desc: 'معاينة واختيار 58mm / 80mm / A4' }],
      },
      {
        id: 'branches_warehouses',
        num: 3,
        title: 'الفروع والمستودعات',
        desc: 'إدارة الفروع والمخازن ونطاقات العمل',
        keywords: 'فرع فروع مستودع مخزن مخازن',
        sensitive: true,
        permitted: ctx.can('ORV-111', 'view') || ctx.can('ORV-046', 'view'),
        icon: <MapPin className="w-4 h-4" />,
        links: [
          { code: 'ORV-111', label: 'إدارة الفروع', desc: 'إضافة وعرض فروع المنشأة' },
          { code: 'ORV-046', label: 'المستودعات والمخازن', desc: 'المستودعات الرئيسية والفرعية' },
        ],
      },
      {
        id: 'currency_tax',
        num: 4,
        title: 'العملة والضرائب والإعدادات المالية',
        desc: 'العملة الأساسية، الضريبة، وأسعار الصرف',
        keywords: 'عملة ضريبة رقم ضريبي صرف مالية',
        sensitive: true,
        permitted: ctx.can('ORV-110', 'view') || ctx.can('ORV-112', 'view') || ctx.can('ORV-113', 'view'),
        icon: <Banknote className="w-4 h-4" />,
        links: [{ code: 'ORV-113', label: 'أسعار صرف العملات', desc: 'تحديث أسعار الصرف مقابل العملة الأساسية' }],
      },
      {
        id: 'sales_settings',
        num: 5,
        title: 'إعدادات المبيعات والفواتير',
        desc: 'التحصيل المقدم والفواتير وعروض الأسعار',
        keywords: 'مبيعات فواتير خصم تحصيل مقدم',
        sensitive: true,
        permitted: ctx.can('ORV-012', 'view'),
        icon: <ShoppingCart className="w-4 h-4" />,
        links: [
          { code: 'ORV-012', label: 'سجل فواتير المبيعات', desc: 'مراجعة الفواتير المعتمدة والمسودات' },
          { code: 'ORV-013', label: 'فاتورة بيع جديدة', desc: 'إنشاء فاتورة مبيعات قياسية' },
        ],
      },
      {
        id: 'purchases_settings',
        num: 6,
        title: 'إعدادات المشتريات',
        desc: 'أوامر وفواتير الشراء ومتوسط التكلفة',
        keywords: 'مشتريات توريد طلب شراء تكلفة',
        sensitive: true,
        permitted: ctx.can('ORV-036', 'view'),
        icon: <ShoppingBag className="w-4 h-4" />,
        links: [
          { code: 'ORV-036', label: 'فواتير الشراء', desc: 'إدارة المشتريات والتوريد' },
          { code: 'ORV-041', label: 'طلبات الشراء', desc: 'متابعة طلبات التوريد' },
        ],
      },
      {
        id: 'inventory_settings',
        num: 7,
        title: 'إعدادات المخزون والأصناف والوحدات',
        desc: 'التصنيفات، وحدات القياس، وتنبيهات حد الطلب',
        keywords: 'مخزون اصناف وحدات قياس باركود جرد حد طلب',
        sensitive: false,
        permitted: ctx.can('ORV-042', 'view') || ctx.can('ORV-045', 'view'),
        icon: <Package className="w-4 h-4" />,
        links: [
          { code: 'ORV-045', label: 'التصنيفات والوحدات', desc: 'تنظيم تصنيفات الأصناف ومعامل التحويل' },
          { code: 'ORV-049', label: 'نواقص المخزون', desc: 'الأصناف القريبة من النفاد' },
        ],
      },
      {
        id: 'parties_settings',
        num: 8,
        title: 'العملاء والموردون',
        desc: 'حدود الائتمان وملفات العملاء والموردين',
        keywords: 'عملاء موردون ائتمان حد مديونية',
        sensitive: true,
        permitted: ctx.can('ORV-028', 'view') || ctx.can('ORV-030', 'view'),
        icon: <Users className="w-4 h-4" />,
        links: [
          { code: 'ORV-028', label: 'الأرصدة وحدود الائتمان', desc: 'سقوف البيع الآجل وتصنيف العملاء' },
          { code: 'ORV-030', label: 'قائمة الموردين', desc: 'شروط السداد ومستحقات الموردين' },
        ],
      },
      {
        id: 'users_roles_settings',
        num: 9,
        title: 'فريق العمل والصلاحيات',
        desc: 'إضافة العمال، حسابات الدخول، ومصفوفة الصلاحيات',
        keywords: 'عمال مستخدمين صلاحيات موظفين مصفوفة',
        sensitive: true,
        permitted: ctx.can('ORV-080', 'view') || ctx.can('ORV-082', 'view'),
        icon: <ShieldCheck className="w-4 h-4" />,
        links: [
          { code: 'ORV-080', label: 'المستخدمون والصلاحيات', desc: 'إدارة حسابات الدخول وصلاحيات الفريق' },
        ],
      },
      {
        id: 'custody_cash_settings',
        num: 10,
        title: 'العهدة والصندوق',
        desc: 'سياسة الاعتماد الثنائي، الإغلاق، والصناديق',
        keywords: 'عهدة صندوق بنك اعتماد maker checker اغلاق',
        sensitive: true,
        permitted: ctx.can('ORV-058', 'view') || ctx.can('ORV-071', 'view'),
        icon: <Briefcase className="w-4 h-4" />,
        links: [
          { code: 'ORV-063', label: 'اعتمادات العهدة المعلقة', desc: 'اعتماد أو رفض تسويات وحركات العهد' },
          { code: 'ORV-066', label: 'الإغلاق اليومي', desc: 'مطابقة النقد اليومي وإغلاق الوردية' },
          { code: 'ORV-071', label: 'الصناديق والبنوك', desc: 'الحسابات النقدية والبنكية' },
        ],
      },
      {
        id: 'numbering_settings',
        num: 11,
        title: 'ترقيم المستندات والتسلسلات',
        desc: 'بادئات الفواتير والسندات والقيود',
        keywords: 'ترقيم تسلسل بادئة فاتورة سند قيد',
        sensitive: true,
        permitted: ctx.can('ORV-112', 'view') || ctx.can('ORV-110', 'view'),
        icon: <Hash className="w-4 h-4" />,
        links: [{ code: 'ORV-112', label: 'بادئات ترقيم المستندات', desc: 'تخصيص البادئات التسلسلية لكل نوع مستند' }],
      },
      {
        id: 'backup_sync_settings',
        num: 12,
        title: 'النسخ الاحتياطي والمزامنة',
        desc: 'النسخ المستقرة، الاستيراد، والمزامنة دون اتصال',
        keywords: 'نسخ احتياطي استعادة مزامنة اوفلاين تصدير',
        sensitive: true,
        permitted: ctx.can('ORV-117', 'view') || ctx.can('ORV-119', 'view'),
        icon: <Archive className="w-4 h-4" />,
        links: [
          { code: 'ORV-117', label: 'النسخ الاحتياطي', desc: 'حفظ نقطة استعادة كاملة أو تصدير JSON' },
          { code: 'ORV-119', label: 'العمل بدون إنترنت', desc: 'إدارة العمليات المعلقة والتعارضات' },
        ],
      },
      {
        id: 'system_theme_settings',
        num: 13,
        title: 'اللغة والمظهر وإعدادات النظام',
        desc: 'العربية/الإنجليزية، الفاتح/الداكن، أيام العمل، والاشتراك',
        keywords: 'لغة مظهر داكن فاتح كلمة مرور اشتراك نظام تقويم',
        sensitive: false,
        permitted: true,
        icon: <Globe className="w-4 h-4" />,
        links: [
          { code: 'ORV-120', label: 'اللغة والمظهر وكلمة المرور', desc: 'تبديل اللغة والمظهر وتغيير كلمة المرور' },
          { code: 'ORV-116', label: 'الاشتراك والباقة', desc: 'حالة الاشتراك وحدود العمليات' },
        ],
      },
    ];

    const visibleGroups = SETTINGS_GROUPS.filter((g) => {
      if (!g.permitted) return false;
      const q = settingsSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        g.desc.toLowerCase().includes(q) ||
        g.keywords.toLowerCase().includes(q)
      );
    });

    const selectedGroup = activeSettingsGroup
      ? SETTINGS_GROUPS.find((g) => g.id === activeSettingsGroup) || null
      : null;

    return (
      <div className="space-y-3" data-screen-code={sc}>
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          title={selectedGroup ? selectedGroup.title : 'إعدادات المنشأة'}
          subtitle={selectedGroup ? selectedGroup.desc : 'مركز إعدادات المنشأة'}
        />

        {!selectedGroup ? (
          <>
            {/* Search Box */}
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--brand)] absolute top-3 start-3.5 pointer-events-none" />
              <input
                value={settingsSearch}
                onChange={(e) => setSettingsSearch(e.target.value)}
                placeholder="ابحث في إعدادات المنشأة (الضريبة، الفروع، الطباعة، النسخ...)"
                className={`${inputCls} ps-10`}
              />
            </div>

            {/* 13 Organized Settings Groups */}
            <div
              data-testid="settings-13-groups"
              className={listGroupCls}
            >
              {visibleGroups.map((grp) => {
                const locked = grp.sensitive && !canEditSettings;
                return (
                  <button
                    key={grp.id}
                    type="button"
                    data-testid={`settings-group-${grp.id}`}
                    onClick={() => {
                      setSettingsSaveError('');
                      setActiveSettingsGroup(grp.id);
                    }}
                    className="w-full min-h-[60px] px-3.5 py-3 text-start flex items-center justify-between gap-3 active:bg-[var(--surface-2)]/60 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-10 h-10 rounded-[var(--r-tile)] bg-[var(--surface-2)] text-[var(--brand)] inline-flex items-center justify-center shrink-0">
                        {grp.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[15px] font-extrabold text-[var(--text)] leading-snug">
                          <span className="text-[var(--brand)] tabular-nums me-1">{grp.num}.</span>
                          {grp.title}
                        </div>
                        <div className="text-[12.5px] font-medium text-[var(--text-muted)] leading-snug mt-0.5">{grp.desc}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {locked && (
                        <span
                          title="إعداد حساس — للعرض فقط حسب صلاحياتك"
                          className="w-6 h-6 rounded-[var(--r-xs)] bg-[var(--warning-soft)] text-[var(--warning)] inline-flex items-center justify-center"
                        >
                          <Lock className="w-3.5 h-3.5" />
                        </span>
                      )}
                      <DirChevron className="w-4 h-4 text-[var(--text-muted)]" />
                    </div>
                  </button>
                );
              })}

              {visibleGroups.length === 0 && (
                <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                  لا توجد مجموعات إعدادات مطابقة لبحثك.
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setActiveSettingsGroup(null)}
              className={`${btnSecondary} min-h-[48px] text-xs`}
            >
              <BackArrow className="w-4 h-4 text-[var(--brand)]" />
              <span>العودة إلى المجموعات (13)</span>
            </button>

            {selectedGroup.sensitive && !canEditSettings && (
              <div className="p-3 rounded-[var(--r-tile)] border border-[var(--warning)]/35 bg-[var(--warning-soft)] flex items-center gap-2 text-xs text-[var(--warning)]">
                <Lock className="w-4 h-4 shrink-0" />
                <span>هذا القسم محمي: يمكنك الاطلاع على الإعدادات فقط دون تعديلها وفق صلاحيات دورك.</span>
              </div>
            )}

            {settingsSaveError && (
              <div className="p-3 rounded-[var(--r-tile)] border border-[var(--expense)]/40 bg-[var(--expense-soft)] text-xs text-[var(--expense)] font-semibold">
                {settingsSaveError}
              </div>
            )}

            {/* Group 1: Basic Tenant Info & Address/Contact */}
            {selectedGroup.id === 'basic' && (
              <div className={`${cardCls} p-4 space-y-3`}>
                <div>
                  <label className="block text-xs font-medium mb-1">اسم المنشأة الرسمي</label>
                  <input className={inputCls} disabled={!canEditSettings} value={sName} onChange={(e) => setSName(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">الاسم التجاري (في الفواتير)</label>
                  <input className={inputCls} disabled={!canEditSettings} value={sCommercialName} onChange={(e) => setSCommercialName(e.target.value)} placeholder="اختياري — يظهر في الترويسة" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">قالب النشاط التجاري</label>
                  <select
                    className={inputCls}
                    disabled={!canEditSettings}
                    value={sTemplate}
                    onChange={(e) => setSTemplate(e.target.value as typeof sTemplate)}
                  >
                    <option value="distribution">توزيع ومندوبون وسلاسل إمداد</option>
                    <option value="retail">تجارة التجزئة</option>
                    <option value="services">خدمات ومشاريع</option>
                    <option value="enterprise">مؤسسة شاملة</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">وصف النشاط التجاري</label>
                  <input className={inputCls} disabled={!canEditSettings} value={sActivityDesc} onChange={(e) => setSActivityDesc(e.target.value)} placeholder="تجارة الجملة والتوزيع / التجزئة..." />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium mb-1">الدولة</label>
                    <select
                      className={inputCls}
                      disabled={!canEditSettings}
                      value={sCountry}
                      onChange={(e) => {
                        const code = e.target.value;
                        setSCountry(code);
                        const found = ARAB_COUNTRIES.find((c) => c.code === code);
                        if (found) {
                          setSCurrency(found.currency);
                          setSTaxEn(found.defaultTaxEnabled);
                          setSTaxRate(found.defaultTaxRate);
                        }
                      }}
                    >
                      {ARAB_COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.nameAr} ({c.currency})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">المدينة</label>
                    <input className={inputCls} disabled={!canEditSettings} value={sCity} onChange={(e) => setSCity(e.target.value)} placeholder="اختياري" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">العنوان الوطني / التفصيلي</label>
                  <input className={inputCls} disabled={!canEditSettings} value={sAddress} onChange={(e) => setSAddress(e.target.value)} placeholder="الحي، الشارع، رقم المبنى" />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium mb-1">هاتف المنشأة</label>
                    <input className={`${inputCls} font-mono-num`} disabled={!canEditSettings} value={sPhone} onChange={(e) => setSPhone(e.target.value)} placeholder="05xxxxxxxx" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">البريد الإلكتروني</label>
                    <input type="email" className={`${inputCls} font-mono-num`} disabled={!canEditSettings} value={sEmail} onChange={(e) => setSEmail(e.target.value)} placeholder="info@company.com" />
                  </div>
                </div>
                {canEditSettings && (
                  <button
                    type="button"
                    disabled={settingsSaving}
                    onClick={() => {
                      if (!sName.trim()) {
                        setSettingsSaveError('يرجى إدخال اسم المنشأة.');
                        return;
                      }
                      const countryObj = ARAB_COUNTRIES.find((c) => c.code === sCountry);
                      saveTenantPatch(
                        {
                          name: sName.trim(),
                          commercialName: sCommercialName.trim(),
                          activityDescription: sActivityDesc.trim(),
                          country: sCountry,
                          city: sCity.trim(),
                          address: sAddress.trim(),
                          phone: sPhone.trim(),
                          email: sEmail.trim(),
                          currency: sCurrency,
                          tz: countryObj?.tz || ctx.settings.tz,
                          activityTemplate: sTemplate,
                        },
                        'تم حفظ البيانات الأساسية ومعلومات التواصل',
                      );
                    }}
                    className={`${btnPrimary} w-full`}
                  >
                    {settingsSaving ? 'جاري الحفظ...' : 'حفظ البيانات الأساسية'}
                  </button>
                )}
              </div>
            )}

            {/* Group 2: Branding, Logo Upload, Paper & Print Visibility */}
            {selectedGroup.id === 'branding_print' && (
              <div className={`${cardCls} p-4 space-y-3`}>
                <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-[var(--border)]">
                  <div className="flex items-center gap-3 min-w-0">
                    <OrvexLogo size={42} logoDataUrl={sLogoDataUrl} />
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-[var(--text)]">{sCommercialName || sName || ctx.settings.name}</div>
                      <div className="text-xs text-[var(--text-muted)]">الرقم الضريبي: {sTaxNo || 'غير محدد'}</div>
                    </div>
                  </div>
                  {canEditSettings && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <label className={`${btnSecondary} min-h-[48px] px-2.5 text-xs cursor-pointer`}>
                        <Upload className="w-3.5 h-3.5" />
                        <span>رفع شعار</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file) return;
                            if (!file.type.startsWith('image/')) {
                              ctx.notify('يرجى اختيار ملف صورة صالح للشعار.', 'err');
                              return;
                            }
                            const reader = new FileReader();
                            reader.onerror = () => {
                              ctx.notify('تعذر قراءة ملف الشعار.', 'err');
                            };
                            reader.onload = () => {
                              const img = new Image();
                              img.onerror = () => {
                                ctx.notify('ملف الصورة تالف أو غير مدعوم.', 'err');
                              };
                              img.onload = () => {
                                const maxDim = 256;
                                const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                                const canvas = document.createElement('canvas');
                                canvas.width = Math.max(1, Math.round(img.width * scale));
                                canvas.height = Math.max(1, Math.round(img.height * scale));
                                const c2d = canvas.getContext('2d');
                                if (c2d) {
                                  c2d.drawImage(img, 0, 0, canvas.width, canvas.height);
                                  setSLogoDataUrl(canvas.toDataURL('image/png'));
                                }
                              };
                              img.src = String(reader.result || '');
                            };
                            reader.readAsDataURL(file);
                          }}
                        />
                      </label>
                      {sLogoDataUrl && (
                        <button
                          type="button"
                          onClick={() => setSLogoDataUrl('')}
                          className={`${btnDanger} min-h-[48px] px-2.5 text-xs`}
                        >
                          حذف
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">مقاس الورق الافتراضي للطباعة</label>
                  <select
                    className={inputCls}
                    disabled={!canEditSettings}
                    value={sPaper}
                    onChange={(e) => setSPaper(e.target.value as 'a4' | '80' | '58')}
                  >
                    <option value="a4">ورق رسمي A4</option>
                    <option value="80">طابعة حرارية 80mm</option>
                    <option value="58">طابعة حرارية جيبية 58mm</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">تذييل الفواتير ورسالة الشكر</label>
                  <input className={inputCls} disabled={!canEditSettings} value={sFooter} onChange={(e) => setSFooter(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">تذييل السندات وكشوف الحساب</label>
                  <input className={inputCls} disabled={!canEditSettings} value={sVoucherFooter} onChange={(e) => setSVoucherFooter(e.target.value)} placeholder="يعتمد هذا المستند كإشعار مالي رسمي" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">ملاحظات وشروط الفاتورة</label>
                  <input className={inputCls} disabled={!canEditSettings} value={sPrintNotes} onChange={(e) => setSPrintNotes(e.target.value)} placeholder="البضاعة المباعة ترد خلال 7 أيام وفق الشروط..." />
                </div>

                <div className="grid grid-cols-1 gap-2 text-xs pt-1">
                  <div className="flex items-center justify-between gap-2 p-2 rounded-[var(--r-sm)] bg-[var(--surface-2)]/40 border border-[var(--bd)]">
                    <span>إظهار الرقم الضريبي</span>
                    <ToggleSwitch disabled={!canEditSettings} checked={sPrintShowTaxNo} onChange={setSPrintShowTaxNo} ariaLabel="إظهار الرقم الضريبي" />
                  </div>
                  <div className="flex items-center justify-between gap-2 p-2 rounded-[var(--r-sm)] bg-[var(--surface-2)]/40 border border-[var(--bd)]">
                    <span>إظهار الخصم</span>
                    <ToggleSwitch disabled={!canEditSettings} checked={sPrintShowDiscount} onChange={setSPrintShowDiscount} ariaLabel="إظهار الخصم" />
                  </div>
                  <div className="flex items-center justify-between gap-2 p-2 rounded-[var(--r-sm)] bg-[var(--surface-2)]/40 border border-[var(--bd)]">
                    <span>إظهار الباركود</span>
                    <ToggleSwitch disabled={!canEditSettings} checked={sPrintShowBarcode} onChange={setSPrintShowBarcode} ariaLabel="إظهار الباركود" />
                  </div>
                  <div className="flex items-center justify-between gap-2 p-2 rounded-[var(--r-sm)] bg-[var(--surface-2)]/40 border border-[var(--bd)]">
                    <span>إظهار رمز QR</span>
                    <ToggleSwitch disabled={!canEditSettings} checked={sPrintShowQr} onChange={setSPrintShowQr} ariaLabel="إظهار رمز QR" />
                  </div>
                </div>

                {canEditSettings && (
                  <button
                    type="button"
                    disabled={settingsSaving}
                    onClick={() =>
                      saveTenantPatch(
                        {
                          logoDataUrl: sLogoDataUrl,
                          paper: sPaper,
                          footer: sFooter,
                          voucherFooter: sVoucherFooter,
                          printNotes: sPrintNotes,
                          printShowTaxNo: sPrintShowTaxNo,
                          printShowDiscount: sPrintShowDiscount,
                          printShowBarcode: sPrintShowBarcode,
                          printShowQr: sPrintShowQr,
                        },
                        'تم حفظ إعدادات الهوية والطباعة',
                      )
                    }
                    className={`${btnPrimary} w-full`}
                  >
                    {settingsSaving ? 'جاري الحفظ...' : 'حفظ الهوية وقوالب الطباعة'}
                  </button>
                )}
              </div>
            )}

            {/* Group 3: Branches & Warehouses Defaults */}
            {selectedGroup.id === 'branches_warehouses' && (
              <div className={`${cardCls} p-4 space-y-3`}>
                <div>
                  <label className="block text-xs font-medium mb-1">الفرع الافتراضي للعمليات</label>
                  <select
                    className={inputCls}
                    disabled={!canEditSettings}
                    value={sDefaultBranchId}
                    onChange={(e) => setSDefaultBranchId(e.target.value)}
                  >
                    {(ctx.ops?.branches || []).map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} {b.city ? `— ${b.city}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">المستودع الافتراضي للصرف والتوريد</label>
                  <select
                    className={inputCls}
                    disabled={!canEditSettings}
                    value={sDefaultWhId}
                    onChange={(e) => setSDefaultWhId(e.target.value)}
                  >
                    {ctx.warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>
                {canEditSettings && (
                  <button
                    type="button"
                    disabled={settingsSaving}
                    onClick={() =>
                      saveTenantPatch(
                        { defaultBranchId: sDefaultBranchId, defaultWarehouseId: sDefaultWhId },
                        'تم حفظ الفرع والمستودع الافتراضي',
                      )
                    }
                    className={`${btnPrimary} w-full`}
                  >
                    {settingsSaving ? 'جاري الحفظ...' : 'حفظ الافتراضيات'}
                  </button>
                )}
              </div>
            )}

            {/* Group 4: Currency, Taxes, Fiscal Year & Default Accounts */}
            {selectedGroup.id === 'currency_tax' && (
              <div className={`${cardCls} p-4 space-y-3`}>
                <div>
                  <label className="block text-xs font-medium mb-1">العملة الأساسية</label>
                  <select className={inputCls} disabled={!canEditSettings} value={sCurrency} onChange={(e) => setSCurrency(e.target.value)}>
                    {CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} — {c.nameAr}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium mb-1">بداية السنة المالية (MM-DD)</label>
                    <input className={`${inputCls} font-mono-num`} disabled={!canEditSettings} value={sFiscalStart} onChange={(e) => setSFiscalStart(e.target.value)} placeholder="01-01" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">نهاية السنة المالية (MM-DD)</label>
                    <input className={`${inputCls} font-mono-num`} disabled={!canEditSettings} value={sFiscalEnd} onChange={(e) => setSFiscalEnd(e.target.value)} placeholder="12-31" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">الرقم الضريبي</label>
                  <input className={`${inputCls} font-mono-num`} disabled={!canEditSettings} value={sTaxNo} onChange={(e) => setSTaxNo(e.target.value)} />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium mb-1">نسبة الضريبة (%)</label>
                    <input
                      type="number"
                      className={`${inputCls} font-mono-num`}
                      disabled={!canEditSettings}
                      value={sTaxRate}
                      onChange={(e) => setSTaxRate(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">نمط الاحتساب</label>
                    <select
                      className={inputCls}
                      disabled={!canEditSettings}
                      value={sTaxMode}
                      onChange={(e) => setSTaxMode(e.target.value as 'exclusive' | 'inclusive')}
                    >
                      <option value="exclusive">غير شامل الضريبة</option>
                      <option value="inclusive">شامل الضريبة</option>
                    </select>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span>تفعيل الضريبة تلقائياً على الفواتير</span>
                  <ToggleSwitch disabled={!canEditSettings} checked={sTaxEn} onChange={setSTaxEn} ariaLabel="تفعيل الضريبة تلقائياً على الفواتير" />
                </div>

                <div className="pt-2 border-t border-[var(--border)] space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    <span>تفعيل ضريبة / رسم إضافي (مثل رسم بلدي أو انتقائي)</span>
                    <ToggleSwitch disabled={!canEditSettings} checked={sExtraTaxEn} onChange={setSExtraTaxEn} ariaLabel="تفعيل ضريبة أو رسم إضافي" />
                  </div>
                  {sExtraTaxEn && (
                    <div className="grid grid-cols-2 gap-2">
                      <input className={inputCls} disabled={!canEditSettings} value={sExtraTaxName} onChange={(e) => setSExtraTaxName(e.target.value)} placeholder="اسم الضريبة الإضافية" />
                      <input type="number" step="any" className={`${inputCls} font-mono-num`} disabled={!canEditSettings} value={sExtraTaxRate} onChange={(e) => setSExtraTaxRate(Number(e.target.value))} placeholder="النسبة %" />
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-[var(--border)] space-y-2">
                  <div className="text-xs font-bold text-[var(--text)]">أكواد الحسابات الافتراضية للقيود</div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10.5px] text-[var(--text-muted)] mb-1">حساب المبيعات</label>
                      <input className={`${inputCls} font-mono-num text-center`} disabled={!canEditSettings} value={sDefaultSalesAcc} onChange={(e) => setSDefaultSalesAcc(e.target.value)} />
                    </div>
                    <div>
                      <label className="block text-[10.5px] text-[var(--text-muted)] mb-1">حساب المشتريات</label>
                      <input className={`${inputCls} font-mono-num text-center`} disabled={!canEditSettings} value={sDefaultPurchaseAcc} onChange={(e) => setSDefaultPurchaseAcc(e.target.value)} />
                    </div>
                    <div>
                      <label className="block text-[10.5px] text-[var(--text-muted)] mb-1">الصندوق الافتراضي</label>
                      <input className={`${inputCls} font-mono-num text-center`} disabled={!canEditSettings} value={sDefaultCashAcc} onChange={(e) => setSDefaultCashAcc(e.target.value)} />
                    </div>
                  </div>
                </div>

                {canEditSettings && (
                  <button
                    type="button"
                    disabled={settingsSaving}
                    onClick={() => {
                      const fyPattern = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
                      if (!fyPattern.test(sFiscalStart.trim()) || !fyPattern.test(sFiscalEnd.trim()) || sFiscalStart.trim() === sFiscalEnd.trim()) {
                        setSettingsSaveError('أدخل بداية ونهاية السنة المالية بصيغة MM-DD صحيحة ومختلفة (مثل 01-01 و 12-31 أو 04-01 و 03-31).');
                        return;
                      }
                      if (sTaxRate < 0 || sTaxRate > 100 || sExtraTaxRate < 0 || sExtraTaxRate > 100) {
                        setSettingsSaveError('نسب الضرائب يجب أن تكون بين 0 و 100.');
                        return;
                      }
                      saveTenantPatch(
                        {
                          currency: sCurrency,
                          fiscalYearStart: sFiscalStart.trim(),
                          fiscalYearEnd: sFiscalEnd.trim(),
                          taxNo: sTaxNo,
                          taxRate: sTaxRate,
                          taxEnabled: sTaxEn,
                          taxMode: sTaxMode,
                          extraTaxEnabled: sExtraTaxEn,
                          extraTaxName: sExtraTaxName,
                          extraTaxRate: sExtraTaxRate,
                          defaultSalesAccountCode: sDefaultSalesAcc,
                          defaultPurchaseAccountCode: sDefaultPurchaseAcc,
                          defaultCashAccountCode: sDefaultCashAcc,
                        },
                        'تم حفظ الإعدادات المالية والضرائب',
                      );
                    }}
                    className={`${btnPrimary} w-full`}
                  >
                    {settingsSaving ? 'جاري الحفظ...' : 'حفظ الإعدادات المالية'}
                  </button>
                )}
              </div>
            )}

            {/* Group 5: Sales & Invoices Settings */}
            {selectedGroup.id === 'sales_settings' && (
              <div className={`${cardCls} p-4 space-y-3`}>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium mb-1">طريقة السداد الافتراضية</label>
                    <select
                      className={inputCls}
                      disabled={!canEditSettings}
                      value={sDefaultSalePay}
                      onChange={(e) => setSDefaultSalePay(e.target.value as typeof sDefaultSalePay)}
                    >
                      <option value="cash">نقدي كامل</option>
                      <option value="bank">تحويل / شبكة</option>
                      <option value="credit">آجل</option>
                      <option value="partial">سداد جزئي</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">أقصى نسبة خصم (%)</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      className={`${inputCls} font-mono-num`}
                      disabled={!canEditSettings}
                      value={sMaxDiscountPct}
                      onChange={(e) => setSMaxDiscountPct(Number(e.target.value))}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">سلوك تجاوز الحد الائتماني للعميل</label>
                  <select
                    className={inputCls}
                    disabled={!canEditSettings}
                    value={sCreditLimitMode}
                    onChange={(e) => setSCreditLimitMode(e.target.value as 'block' | 'warn')}
                  >
                    <option value="block">منع الترحيل عند تجاوز الحد (صارم)</option>
                    <option value="warn">تنبيه إداري فقط مع السماح بالترحيل</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span>السماح بتحصيل دفعة مقدمة أعلى من المديونية الحالية</span>
                  <ToggleSwitch disabled={!canEditSettings} checked={sAdvanceCredit} onChange={setSAdvanceCredit} ariaLabel="السماح بتحصيل دفعة مقدمة أعلى من المديونية الحالية" />
                </div>
                {canEditSettings && (
                  <button
                    type="button"
                    disabled={settingsSaving}
                    onClick={() =>
                      saveTenantPatch(
                        {
                          allowAdvanceCredit: sAdvanceCredit,
                          creditLimitMode: sCreditLimitMode,
                          maxDiscountPct: Math.max(0, Math.min(100, sMaxDiscountPct)),
                          defaultSalePayMethod: sDefaultSalePay,
                        },
                        'تم حفظ سياسات المبيعات والفواتير',
                      )
                    }
                    className={`${btnPrimary} w-full`}
                  >
                    {settingsSaving ? 'جاري الحفظ...' : 'حفظ سياسات المبيعات'}
                  </button>
                )}
              </div>
            )}

            {/* Group 6: Purchases Settings */}
            {selectedGroup.id === 'purchases_settings' && (
              <div className={`${cardCls} p-4 space-y-3`}>
                <div>
                  <label className="block text-xs font-medium mb-1">طريقة سداد المشتريات الافتراضية</label>
                  <select
                    className={inputCls}
                    disabled={!canEditSettings}
                    value={sDefaultPurchasePay}
                    onChange={(e) => setSDefaultPurchasePay(e.target.value as typeof sDefaultPurchasePay)}
                  >
                    <option value="cash">نقدي كامل</option>
                    <option value="bank">تحويل بنكي</option>
                    <option value="credit">آجل للمورد</option>
                    <option value="partial">سداد جزئي</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span>تحديث متوسط التكلفة المرجح للصنف تلقائياً عند الشراء</span>
                  <ToggleSwitch disabled={!canEditSettings} checked={sAutoUpdateCost} onChange={setSAutoUpdateCost} ariaLabel="تحديث متوسط التكلفة المرجح للصنف تلقائياً عند الشراء" />
                </div>
                {canEditSettings && (
                  <button
                    type="button"
                    disabled={settingsSaving}
                    onClick={() =>
                      saveTenantPatch(
                        {
                          defaultPurchasePayMethod: sDefaultPurchasePay,
                          autoUpdateCostOnPurchase: sAutoUpdateCost,
                        },
                        'تم حفظ إعدادات المشتريات والتوريد',
                      )
                    }
                    className={`${btnPrimary} w-full`}
                  >
                    {settingsSaving ? 'جاري الحفظ...' : 'حفظ إعدادات المشتريات'}
                  </button>
                )}
              </div>
            )}

            {/* Group 7: Inventory Settings */}
            {selectedGroup.id === 'inventory_settings' && (
              <div className={`${cardCls} p-4 space-y-3`}>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium mb-1">طريقة تقييم المخزون</label>
                    <div className="px-3 py-2 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] text-xs font-bold text-[var(--text)]">
                      {sValuationMethod === 'weighted_avg' ? 'المتوسط المرجح المتحرك (Weighted Average)' : 'المتوسط المرجح المتحرك (Weighted Average)'}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">الحد الأدنى الافتراضي للطلب</label>
                    <input
                      type="number"
                      min={0}
                      className={`${inputCls} font-mono-num`}
                      disabled={!canEditSettings}
                      value={sDefaultMinStock}
                      onChange={(e) => setSDefaultMinStock(Number(e.target.value))}
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span>السماح بالبيع مع رصيد مخزني سالب (تجاوز نفاد المخزون)</span>
                    <ToggleSwitch disabled={!canEditSettings} checked={sAllowNegStock} onChange={setSAllowNegStock} ariaLabel="السماح بالبيع مع رصيد مخزني سالب" />
                  </div>
                  {ctx.settings.blockOutOfStock !== undefined &&
                    ctx.settings.blockOutOfStock === Boolean(ctx.settings.allowNegativeStock) && (
                      <div className="text-[11px] text-[var(--wa)]">
                        تعارض محفوظ سابقاً مع القيمة القديمة (blockOutOfStock)؛ المصدر المعتمد حالياً هو (allowNegativeStock).
                      </div>
                    )}
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span>تفعيل تتبع تواريخ الصلاحية للأصناف (على مستوى الصنف فقط)</span>
                  <ToggleSwitch disabled={!canEditSettings} checked={sTrackExpiry} onChange={setSTrackExpiry} ariaLabel="تفعيل تتبع تواريخ الصلاحية للأصناف" />
                </div>
                {canEditSettings && (
                  <button
                    type="button"
                    disabled={settingsSaving}
                    onClick={() =>
                      saveTenantPatch(
                        {
                          defaultMinStock: Math.max(0, sDefaultMinStock),
                          allowNegativeStock: sAllowNegStock,
                          trackExpiryDates: sTrackExpiry,
                        },
                        'تم حفظ إعدادات المخزون والأصناف',
                      )
                    }
                    className={`${btnPrimary} w-full`}
                  >
                    {settingsSaving ? 'جاري الحفظ...' : 'حفظ إعدادات المخزون'}
                  </button>
                )}
              </div>
            )}

            {/* Group 8: Customers & Suppliers Settings */}
            {selectedGroup.id === 'parties_settings' && (
              <div className={`${cardCls} p-4 space-y-3`}>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium mb-1">بادئة ترميز العملاء</label>
                    <input className={`${inputCls} font-mono-num uppercase`} dir="ltr" disabled={!canEditSettings} value={sCustPrefix} onChange={(e) => setSCustPrefix(e.target.value.toUpperCase())} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">بادئة ترميز الموردين</label>
                    <input className={`${inputCls} font-mono-num uppercase`} dir="ltr" disabled={!canEditSettings} value={sSupPrefix} onChange={(e) => setSSupPrefix(e.target.value.toUpperCase())} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium mb-1">الحد الائتماني الافتراضي</label>
                    <input type="number" min={0} className={`${inputCls} font-mono-num`} disabled={!canEditSettings} value={sDefaultCreditLimit} onChange={(e) => setSDefaultCreditLimit(Number(e.target.value))} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">مدة السداد الافتراضية (أيام)</label>
                    <input type="number" min={0} className={`${inputCls} font-mono-num`} disabled={!canEditSettings} value={sPaymentTermsDays} onChange={(e) => setSPaymentTermsDays(Number(e.target.value))} />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span>إلزام إدخال رقم الجوال عند إنشاء عميل أو مورد جديد</span>
                  <ToggleSwitch disabled={!canEditSettings} checked={sRequirePartyPhone} onChange={setSRequirePartyPhone} ariaLabel="إلزام إدخال رقم الجوال عند إنشاء عميل أو مورد جديد" />
                </div>
                {canEditSettings && (
                  <button
                    type="button"
                    disabled={settingsSaving}
                    onClick={() =>
                      saveTenantPatch(
                        {
                          customerCodePrefix: sCustPrefix.trim() || 'CUS',
                          supplierCodePrefix: sSupPrefix.trim() || 'SUP',
                          defaultCreditLimit: Math.max(0, sDefaultCreditLimit),
                          defaultPaymentTermsDays: Math.max(0, sPaymentTermsDays),
                          requirePartyPhone: sRequirePartyPhone,
                        },
                        'تم حفظ إعدادات العملاء والموردين',
                      )
                    }
                    className={`${btnPrimary} w-full`}
                  >
                    {settingsSaving ? 'جاري الحفظ...' : 'حفظ إعدادات الأطراف'}
                  </button>
                )}
              </div>
            )}

            {/* Group 9: Users, Roles & Security Session Settings */}
            {selectedGroup.id === 'users_roles_settings' && (
              <div className={`${cardCls} p-4 space-y-3`}>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                    <div className="text-[var(--text-muted)]">المستخدمون النشطون</div>
                    <div className="font-bold text-base tabular-nums text-[var(--brand)] mt-0.5">
                      {(ctx.ops?.users || []).filter((u) => u.active).length}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                    <div className="text-[var(--text-muted)]">الوضع التشغيلي</div>
                    <div className="font-bold text-base tabular-nums text-[var(--income)] mt-0.5">
                      {(ctx.ops?.users || []).filter((u) => u.role_key !== 'owner' && u.role_key !== 'platform').length > 0 ? 'المالك + العمال' : 'المالك فقط'}
                    </div>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">القفل التلقائي عند الخمول (دقائق)</label>
                  <select
                    className={inputCls}
                    disabled={!canEditSettings}
                    value={sAppLockTimeoutMin}
                    onChange={(e) => setSAppLockTimeoutMin(Number(e.target.value))}
                  >
                    <option value={0}>معطّل (لا يقفل تلقائياً)</option>
                    <option value={5}>بعد 5 دقائق خمول</option>
                    <option value={15}>بعد 15 دقيقة خمول</option>
                    <option value={30}>بعد 30 دقيقة خمول</option>
                  </select>
                </div>
                {canEditSettings && (
                  <button
                    type="button"
                    disabled={settingsSaving}
                    onClick={() =>
                      saveTenantPatch(
                        { appLockTimeoutMin: sAppLockTimeoutMin },
                        'تم حفظ مهلة القفل التلقائي للجلسة',
                      )
                    }
                    className={`${btnPrimary} w-full`}
                  >
                    {settingsSaving ? 'جاري الحفظ...' : 'حفظ سياسة الأمان والجلسة'}
                  </button>
                )}
              </div>
            )}

            {/* Group 10: Custody, Cash & Rep Target Policy */}
            {selectedGroup.id === 'custody_cash_settings' && (
              <div className={`${cardCls} p-4 space-y-3`}>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span>تفعيل الاعتماد الثنائي (Maker-Checker) للعهدة والجرد</span>
                  <ToggleSwitch disabled={!canEditSettings} checked={sMakerChecker} onChange={setSMakerChecker} ariaLabel="تفعيل الاعتماد الثنائي للعهدة والجرد" />
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span>السماح للمندوب بتسجيل مصروفات مباشرة من عهدته النقدية</span>
                  <ToggleSwitch disabled={!canEditSettings} checked={sAllowRepExpCustody} onChange={setSAllowRepExpCustody} ariaLabel="السماح للمندوب بتسجيل مصروفات مباشرة من عهدته النقدية" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">كود الصندوق الافتراضي</label>
                  <input className={`${inputCls} font-mono-num`} disabled={!canEditSettings} value={sDefaultCashAcc} onChange={(e) => setSDefaultCashAcc(e.target.value)} />
                </div>
                <div className="pt-2 border-t border-[var(--border)] space-y-2">
                  <div className="text-xs font-bold text-[var(--text)]">سياسة الأهداف والعمولات للمندوبين</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-[var(--text-muted)] mb-1">احتساب العمولة على</label>
                      <select
                        className={inputCls}
                        disabled={!canEditSettings}
                        value={sTargetPolicy.commissionOn}
                        onChange={(e) =>
                          setSTargetPolicy({
                            ...sTargetPolicy,
                            commissionOn: e.target.value as 'sales' | 'collection',
                          })
                        }
                      >
                        <option value="sales">إجمالي المبيعات</option>
                        <option value="collection">التحصيلات النقدية</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--text-muted)] mb-1">مكافأة تجاوز الهدف (%)</label>
                      <input
                        type="number"
                        step="0.1"
                        className={`${inputCls} font-mono-num`}
                        disabled={!canEditSettings}
                        value={sTargetPolicy.overAchieveBonusPct}
                        onChange={(e) => setSTargetPolicy({ ...sTargetPolicy, overAchieveBonusPct: Number(e.target.value) })}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-2 text-xs">
                    <div className="flex items-center justify-between gap-2 p-2 rounded-[var(--r-sm)] bg-[var(--surface-2)]/40 border border-[var(--bd)]">
                      <span>شامل الضريبة</span>
                      <ToggleSwitch
                        disabled={!canEditSettings}
                        checked={sTargetPolicy.includeTax}
                        onChange={(next) => setSTargetPolicy({ ...sTargetPolicy, includeTax: next })}
                        ariaLabel="شامل الضريبة"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 p-2 rounded-[var(--r-sm)] bg-[var(--surface-2)]/40 border border-[var(--bd)]">
                      <span>خصم المرتجعات</span>
                      <ToggleSwitch
                        disabled={!canEditSettings}
                        checked={sTargetPolicy.deductReturns}
                        onChange={(next) => setSTargetPolicy({ ...sTargetPolicy, deductReturns: next })}
                        ariaLabel="خصم المرتجعات"
                      />
                    </div>
                  </div>
                </div>
                {canEditSettings && (
                  <button
                    type="button"
                    disabled={settingsSaving}
                    onClick={() =>
                      saveTenantPatch(
                        {
                          makerCheckerEnabled: sMakerChecker,
                          allowRepExpenseFromCustody: sAllowRepExpCustody,
                          defaultCashAccountCode: sDefaultCashAcc,
                          targetPolicy: sTargetPolicy,
                        },
                        'تم حفظ سياسات العهدة والصندوق والعمولات',
                      )
                    }
                    className={`${btnPrimary} w-full`}
                  >
                    {settingsSaving ? 'جاري الحفظ...' : 'حفظ سياسة العهدة والصندوق'}
                  </button>
                )}
              </div>
            )}

            {/* Group 11: Document Numbering Prefixes */}
            {selectedGroup.id === 'numbering_settings' && (
              <div className={`${cardCls} p-4 space-y-3`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[var(--text)]">بادئات ترقيم المستندات</div>
                  {canEditSettings && (
                    <button type="button" onClick={() => setSDocPrefixes({})} className={`${btnSecondary} min-h-[48px] px-2.5 text-xs`}>
                      استعادة الافتراضي
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { kind: 'sale', labelAr: 'فاتورة مبيعات', defaultPrefix: 'INV' },
                    { kind: 'purchase', labelAr: 'فاتورة شراء', defaultPrefix: 'PUR' },
                    { kind: 'receipt', labelAr: 'سند قبض', defaultPrefix: 'REC' },
                    { kind: 'payment', labelAr: 'سند صرف', defaultPrefix: 'PAY' },
                    { kind: 'expense', labelAr: 'مصروف', defaultPrefix: 'EXP' },
                  ].map((cfg) => (
                    <div key={cfg.kind} className="p-2 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)]/40 space-y-1">
                      <label className="block text-[11px] font-medium text-[var(--text-muted)]">{cfg.labelAr}</label>
                      <input
                        className={`${inputCls} min-h-[48px] text-center font-mono-num uppercase`}
                        dir="ltr"
                        maxLength={8}
                        disabled={!canEditSettings}
                        value={sDocPrefixes[cfg.kind] ?? cfg.defaultPrefix}
                        onChange={(e) =>
                          setSDocPrefixes((prev) => ({
                            ...prev,
                            [cfg.kind]: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 8),
                          }))
                        }
                      />
                    </div>
                  ))}
                </div>
                {canEditSettings && (
                  <button
                    type="button"
                    disabled={settingsSaving}
                    onClick={() => saveTenantPatch({ docPrefixes: sDocPrefixes }, 'تم حفظ بادئات الترقيم بنجاح')}
                    className={`${btnPrimary} w-full`}
                  >
                    {settingsSaving ? 'جاري الحفظ...' : 'حفظ بادئات الترقيم'}
                  </button>
                )}
              </div>
            )}

            {/* Group 12: Backup, Sync & Demo Reset */}
            {selectedGroup.id === 'backup_sync_settings' && (
              <div className="space-y-2.5">
                <div className={`${cardCls} px-4 py-2.5 text-xs text-[var(--text-muted)]`}>
                  العمليات المحلية المعلقة بالطابور: <strong className="font-mono-num text-[var(--text)]">{ctx.outbox.length}</strong>
                </div>
                <EncryptedBackupPanel ctx={ctx} allowRestore={false} />
                {ctx.user.isDemo && Boolean(ctx.demoMode) && canEditSettings && (
                  <button
                    type="button"
                    onClick={() => setResetDemoConfirmOpen(true)}
                    className={`${btnDanger} w-full text-xs`}
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>إعادة ضبط البيانات التجريبية</span>
                  </button>
                )}
              </div>
            )}

            {/* Group 13: System, Theme, Formatting, App Lock & Calendar */}
            {selectedGroup.id === 'system_theme_settings' && (
              <div className={`${cardCls} p-4 space-y-4`}>
                <div className="space-y-2">
                  <div className="text-xs font-bold text-[var(--tx)]">المظهر (فاتح / داكن / تلقائي)</div>
                  <div className="grid grid-cols-3 gap-1.5 p-1 rounded-[var(--r-control)] bg-[var(--surface-2)] border border-[var(--bd)]">
                    {(
                      [
                        { id: 'light', label: 'فاتح', Icon: Sun },
                        { id: 'dark', label: 'داكن', Icon: Moon },
                        { id: 'auto', label: 'تلقائي', Icon: Smartphone },
                      ] as const
                    ).map(({ id, label, Icon }) => {
                      const selected = ctx.themeMode === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => ctx.setThemeMode(id)}
                          className={`min-h-[48px] px-2 rounded-[var(--r-sm)] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                            selected
                              ? 'bg-[var(--card)] text-[var(--pri)] shadow-[var(--shadow-sm)] border border-[var(--bd)]'
                              : 'text-[var(--mu)] active:text-[var(--tx)]'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <button type="button" onClick={() => ctx.setLang(ctx.lang === 'ar' ? 'en' : 'ar')} className={`${btnSecondary} w-full text-xs`}>
                  <Globe className="w-4 h-4 text-[var(--brand)]" />
                  <span>{ctx.lang === 'ar' ? 'الإنجليزية (EN)' : 'العربية (AR)'}</span>
                </button>

                {ctx.user.roleKey !== 'platform' && (
                  <div className="pt-3 border-t border-[var(--border)] space-y-2.5">
                    <div className="text-xs font-bold text-[var(--text)]">تنسيق التاريخ والوقت والأرقام</div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10.5px] text-[var(--text-muted)] mb-1">التاريخ</label>
                        <select
                          className={inputCls}
                          disabled={!canEditSettings}
                          value={sDateFormat}
                          onChange={(e) => setSDateFormat(e.target.value as typeof sDateFormat)}
                        >
                          <option value="YYYY/MM/DD">YYYY/MM/DD</option>
                          <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                          <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-[var(--text-muted)] mb-1">الوقت</label>
                        <select
                          className={inputCls}
                          disabled={!canEditSettings}
                          value={sTimeFormat}
                          onChange={(e) => setSTimeFormat(e.target.value as typeof sTimeFormat)}
                        >
                          <option value="24h">24 ساعة</option>
                          <option value="12h">12 ساعة</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-[var(--text-muted)] mb-1">الكسور</label>
                        <select
                          className={inputCls}
                          disabled={!canEditSettings}
                          value={sDecimalPrecision}
                          onChange={(e) => setSDecimalPrecision(Number(e.target.value) as 0 | 2 | 3)}
                        >
                          <option value={0}>0</option>
                          <option value={2}>2</option>
                          <option value={3}>3</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}

                <div className="pt-3 border-t border-[var(--border)] space-y-2">
                  <div className="text-xs font-bold text-[var(--text)]">قفل التطبيق السريع (PIN)</div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span>تفعيل القفل السريع برمز مرور</span>
                    <ToggleSwitch checked={appPinEnabled} onChange={setAppPinEnabled} ariaLabel="تفعيل القفل السريع برمز مرور" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      value={appPinInput}
                      onChange={(e) => setAppPinInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="رمز 4-8 أرقام"
                      className={`${inputCls} font-mono-num text-center`}
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const saved = await saveLocalPin(ctx.user.id, appPinEnabled, appPinInput);
                          setAppPinConfigured(Boolean(saved));
                          setAppPinInput('');
                          ctx.notify(appPinEnabled ? 'تم تشفير وحفظ رمز قفل الجهاز' : 'تم تعطيل رمز القفل', 'ok');
                        } catch (err) {
                          ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ رمز القفل محلياً', 'err');
                        }
                      }}
                      className={`${btnSecondary} w-full text-xs`}
                    >
                      حفظ PIN
                    </button>
                  </div>
                  <button type="button" onClick={() => ctx.lockApp()} className={`${btnSecondary} w-full text-xs`}>
                    <Lock className="w-3.5 h-3.5" />
                    <span>قفل التطبيق الآن</span>
                  </button>
                </div>

                {canEditSettings && (
                  <div className="pt-3 border-t border-[var(--border)] space-y-3">
                    <div className="text-xs font-bold text-[var(--text)]">أيام العمل الرسمية والعطل</div>
                    <div className="flex flex-wrap gap-1.5">
                      {WORKDAY_LABELS.map((lbl, dayIdx) => {
                        const active = sWorkDays.includes(dayIdx);
                        return (
                          <label
                            key={dayIdx}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--r-sm)] border text-xs cursor-pointer ${
                              active ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)] font-semibold' : 'border-[var(--border-strong)]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={active}
                              onChange={(e) => {
                                const set = new Set(sWorkDays);
                                if (e.target.checked) set.add(dayIdx);
                                else set.delete(dayIdx);
                                setSWorkDays(Array.from(set).sort((a, b) => a - b));
                              }}
                            />
                            <span>{lbl}</span>
                          </label>
                        );
                      })}
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">العطل الرسمية (YYYY-MM-DD مفصولة بفاصلة)</label>
                      <input
                        className={`${inputCls} font-mono-num text-xs`}
                        value={sHolidaysStr}
                        onChange={(e) => setSHolidaysStr(e.target.value)}
                        placeholder="2026-09-23, 2026-03-30"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={settingsSaving}
                      onClick={() => {
                        const holidays = sHolidaysStr
                          .split(',')
                          .map((x) => x.trim())
                          .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x));
                        saveTenantPatch(
                          {
                            dateFormat: sDateFormat,
                            timeFormat: sTimeFormat,
                            decimalPrecision: sDecimalPrecision,
                            workDays: sWorkDays,
                            holidays,
                          },
                          'تم حفظ تفضيلات النظام والتنسيق والتقويم',
                        );
                      }}
                      className={`${btnPrimary} w-full`}
                    >
                      {settingsSaving ? 'جاري الحفظ...' : 'حفظ إعدادات النظام والتقويم'}
                    </button>
                  </div>
                )}

                {ctx.user.isDemo && Boolean(ctx.demoMode) && canEditSettings && (
                  <div className="pt-3 border-t border-[var(--border)]">
                    <button
                      type="button"
                      onClick={() => setResetDemoConfirmOpen(true)}
                      className={`${btnDanger} w-full text-xs`}
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>إعادة ضبط البيانات التجريبية</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Direct Linked Screens for this Group */}
            {selectedGroup.links && selectedGroup.links.length > 0 && (
              <div className={listGroupCls}>
                {selectedGroup.links
                  .filter((lnk) => ctx.can(lnk.code, 'view'))
                  .map((lnk) => (
                    <button
                      key={lnk.code}
                      type="button"
                      onClick={() => ctx.go(lnk.code)}
                      className="w-full min-h-[56px] px-3.5 py-3 text-start flex items-center justify-between gap-3 active:bg-[var(--surface-2)]/60 cursor-pointer transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-[15px] font-bold text-[var(--text)] leading-snug">{lnk.label}</div>
                        <div className="text-[12.5px] font-medium text-[var(--text-muted)] leading-snug mt-0.5">{lnk.desc}</div>
                      </div>
                      <DirChevron className="w-4 h-4 text-[var(--brand)] shrink-0" />
                    </button>
                  ))}
              </div>
            )}
          </div>
        )}

        <ConfirmSheet
          open={resetDemoConfirmOpen}
          title="إعادة ضبط البيانات التجريبية"
          message="سيتم مسح كافة العمليات والتعديلات الحالية واستعادة بيانات التجربة الافتراضية من الصفر. هل تريد المتابعة؟"
          confirmLabel="نعم، إعادة الضبط الآن"
          tone="danger"
          busy={resetDemoBusy}
          onCancel={() => setResetDemoConfirmOpen(false)}
          onConfirm={async () => {
            setResetDemoBusy(true);
            try {
              await ctx.resetDemo();
              setResetDemoConfirmOpen(false);
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر إعادة الضبط', 'err');
            } finally {
              setResetDemoBusy(false);
            }
          }}
        />
      </div>
    );
  }

  // ==================== ORV-133..137 INTEGRATIONS & SMART ALERTS ====================
  if (['ORV-133', 'ORV-134', 'ORV-135', 'ORV-136', 'ORV-137'].includes(sc)) {
    const allApiKeys = ctx.ops?.apikeys || [];
    const filteredApiKeys = allApiKeys.filter((k) => {
      if (apiKeyStatusFilter === 'active' && !k.active) return false;
      if (apiKeyStatusFilter === 'inactive' && k.active) return false;
      const q = apiKeySearch.trim().toLowerCase();
      if (!q) return true;
      return `${k.name} ${k.key_prefix} ${k.role_scope || ''} ${k.scopes || ''}`.toLowerCase().includes(q);
    });
    const isOwner = ctx.user.roleKey === 'owner';

    return (
      <div className="space-y-3">
        <ScreenHeader code={sc} lang={ctx.lang} />
        <div className="space-y-3">
          <div className={`${cardCls} p-3.5 space-y-3`}>
            <h2 className="font-bold text-sm flex items-center gap-2 text-[var(--text)]"><KeyRound className="w-4 h-4 text-[var(--brand)]" /><span>مفاتيح الربط البرمجي API</span></h2>
            {!isOwner ? (
              <div className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] text-xs text-[var(--text-muted)]">
                إدارة مفاتيح الربط البرمجي مقتصرة على مالك المنشأة.
              </div>
            ) : !ctx.ops ? (
              ctx.opsError ? (
                <div className="py-4 text-center space-y-2">
                  <div className="text-[13px] font-semibold text-[var(--expense)]">{ctx.opsError}</div>
                  <button type="button" onClick={() => void ctx.refreshAll()} className={btnSecondary}>
                    <RefreshCw className="w-4 h-4" />
                    <span>إعادة المحاولة</span>
                  </button>
                </div>
              ) : (
                <div className="py-5 text-center text-[13.5px] font-medium text-[var(--text-muted)]">جاري تحميل مفاتيح الربط...</div>
              )
            ) : (
              <>
                {ctx.can('ORV-133', 'add') && (
                  <div className="space-y-2">
                    {apiKeyError && (
                      <div className="p-2.5 rounded-[var(--r-sm)] bg-[var(--expense-soft)] border border-[var(--expense)]/30 text-xs font-semibold text-[var(--expense)]">
                        {apiKeyError}
                      </div>
                    )}
                    <input
                      className={inputCls}
                      value={apiKeyName}
                      onChange={(e) => {
                        setApiKeyName(e.target.value);
                        setApiKeyError('');
                      }}
                      placeholder="اسم التكامل الخارجي *"
                      maxLength={120}
                    />
                    <div className="grid grid-cols-1 gap-2">
                      <select
                        className={inputCls}
                        value={apiKeyRoleScope}
                        onChange={(e) => {
                          const nextScope = e.target.value as 'sales' | 'inventory' | 'readonly_reports' | 'accounting_read';
                          setApiKeyRoleScope(nextScope);
                          if (nextScope === 'readonly_reports' || nextScope === 'accounting_read') {
                            setApiKeyScopes('read');
                          }
                        }}
                      >
                        <option value="sales">نطاق المبيعات والعملاء (بدون محاسبة)</option>
                        <option value="inventory">نطاق المخزون والأصناف</option>
                        <option value="readonly_reports">تقارير عامة (قراءة فقط)</option>
                        <option value="accounting_read">قراءة محاسبية (قراءة فقط)</option>
                      </select>
                      <div className="flex gap-2">
                        <select
                          className={`${inputCls} flex-1`}
                          value={apiKeyRoleScope === 'readonly_reports' || apiKeyRoleScope === 'accounting_read' ? 'read' : apiKeyScopes}
                          disabled={apiKeyRoleScope === 'readonly_reports' || apiKeyRoleScope === 'accounting_read'}
                          onChange={(e) => setApiKeyScopes(e.target.value as 'read,write' | 'read')}
                        >
                          <option value="read">قراءة فقط (read)</option>
                          <option value="read,write">قراءة وكتابة (read,write)</option>
                        </select>
                        <button
                          type="button"
                          disabled={apiKeyBusyId === 'new'}
                          onClick={async () => {
                            const cleanName = apiKeyName.trim();
                            if (!cleanName) {
                              setApiKeyError('أدخل اسماً واضحاً لمفتاح الربط الخارجي.');
                              return;
                            }
                            setApiKeyError('');
                            setApiKeyBusyId('new');
                            try {
                              const effectiveScopes =
                                apiKeyRoleScope === 'readonly_reports' || apiKeyRoleScope === 'accounting_read' ? 'read' : apiKeyScopes;
                              const res = await apiFetch<{ plainKeyOnce: string }>('/api/integrations/apikeys', {
                                method: 'POST',
                                body: JSON.stringify({
                                  name: cleanName,
                                  scopes: effectiveScopes,
                                  roleScope: apiKeyRoleScope,
                                }),
                              });
                              setCreatedKey(res.plainKeyOnce);
                              setApiKeyName('');
                              await ctx.refreshAll();
                              ctx.notify('تم توليد مفتاح الربط بنجاح', 'ok');
                            } catch (err) {
                              const msg = err instanceof Error ? err.message : 'تعذر إنشاء المفتاح';
                              setApiKeyError(msg);
                              ctx.notify(msg, 'err');
                            } finally {
                              setApiKeyBusyId(null);
                            }
                          }}
                          className={`${btnPrimary} shrink-0`}
                        >
                          {apiKeyBusyId === 'new' ? 'جارٍ الإنشاء...' : 'إنشاء مفتاح'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {createdKey && (
                  <div className="p-3 rounded-[var(--r-tile)] bg-[var(--income-soft)] text-[var(--income)] border border-[var(--income)]/25 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-mono-num text-xs break-all">
                        المفتاح (يظهر مرة واحدة ولن يُعرض مجدداً): {createdKey}
                      </div>
                      <button
                        type="button"
                        aria-label="إغلاق رسالة المفتاح"
                        onClick={() => setCreatedKey('')}
                        className="w-7 h-7 rounded-[var(--r-xs)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard?.writeText(createdKey);
                          ctx.notify('تم نسخ المفتاح', 'ok');
                        } catch {
                          ctx.notify('تعذر النسخ التلقائي — انسخ المفتاح يدوياً', 'err');
                        }
                      }}
                      className={`${btnSecondary} min-h-[36px] px-3 text-xs`}
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>نسخ المفتاح</span>
                    </button>
                  </div>
                )}

                {allApiKeys.length > 0 && (
                  <div className="flex items-center gap-2 pt-1 border-t border-[var(--border)]">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        className={`${inputCls} ps-9 ${apiKeySearch ? 'pe-10' : ''}`}
                        value={apiKeySearch}
                        onChange={(e) => setApiKeySearch(e.target.value)}
                        placeholder="بحث في مفاتيح الربط..."
                      />
                      {apiKeySearch && (
                        <button
                          type="button"
                          aria-label="مسح البحث"
                          onClick={() => setApiKeySearch('')}
                          className="absolute end-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-[var(--r-xs)] inline-flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <select
                      className={`${inputCls} w-28 shrink-0`}
                      value={apiKeyStatusFilter}
                      onChange={(e) => setApiKeyStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                      aria-label="تصفية بحالة المفتاح"
                    >
                      <option value="all">الكل</option>
                      <option value="active">نشط</option>
                      <option value="inactive">معطل</option>
                    </select>
                  </div>
                )}

                <div className="divide-y divide-[var(--border)]">
                  {filteredApiKeys.map((k) => {
                    const scopeLabel =
                      k.role_scope === 'sales'
                        ? 'مبيعات'
                        : k.role_scope === 'inventory'
                          ? 'مخزون'
                          : k.role_scope === 'readonly_reports'
                            ? 'تقارير قراءة'
                            : k.role_scope === 'accounting_read'
                              ? 'محاسبة قراءة'
                              : 'غير صالح';
                    const isBusy = apiKeyBusyId === k.id;
                    return (
                      <div key={k.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[14.5px] font-bold text-[var(--text)] truncate">{k.name}</div>
                          <div className="font-mono-num text-[12.5px] font-medium text-[var(--text-muted)] break-all">
                            {k.key_prefix}•••• · {scopeLabel} · {k.scopes} ·{' '}
                            <span className={k.active ? 'text-[var(--income)] font-bold' : 'text-[var(--expense)] font-bold'}>
                              {k.active ? 'نشط' : 'معطل'}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {ctx.can('ORV-133', 'edit') && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                aria-label={`تعديل اسم مفتاح ${k.name}`}
                                onClick={() => setEditingApiKey({ id: k.id, name: k.name || '' })}
                                className={`${btnSecondary} min-h-[40px] px-2.5`}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={async () => {
                                  setApiKeyBusyId(k.id);
                                  try {
                                    await apiFetch(`/api/integrations/apikeys/${k.id}/toggle`, { method: 'PUT' });
                                    await ctx.refreshAll();
                                    ctx.notify(k.active ? 'تم تعطيل مفتاح الربط' : 'تم تفعيل مفتاح الربط', 'ok');
                                  } catch (err) {
                                    ctx.notify(err instanceof Error ? err.message : 'تعذر تحديث حالة المفتاح', 'err');
                                  } finally {
                                    setApiKeyBusyId(null);
                                  }
                                }}
                                className={`${btnSecondary} min-h-[40px] px-3 text-[13px]`}
                              >
                                {isBusy ? 'جارٍ...' : k.active ? 'تعطيل' : 'تفعيل'}
                              </button>
                            </>
                          )}
                          {ctx.can('ORV-133', 'delete') && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setPendingDeleteApiKey({ id: k.id, name: k.name || k.id })}
                              className={`${btnDanger} min-h-[40px] px-3`}
                              title="حذف مفتاح الربط"
                              aria-label={`حذف مفتاح ${k.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {filteredApiKeys.length === 0 && (
                    <div className="py-4 text-center text-[13.5px] font-medium text-[var(--text-muted)]">
                      {allApiKeys.length === 0 ? 'لا توجد مفاتيح ربط برمجي مضافة.' : 'لا توجد مفاتيح مطابقة للبحث أو التصفية.'}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {ctx.user.roleKey !== 'platform' && (ctx.can('ORV-134', 'view') || ctx.can('ORV-135', 'view') || ctx.can('ORV-134', 'add')) && (
          <div className={`${cardCls} p-3.5 space-y-2.5`}>
            <h2 className="font-extrabold text-[15px] text-[var(--text)]">مشاركة واتساب والبريد المباشرة</h2>
            <input className={`${inputCls} font-mono-num`} value={waPhone} onChange={(e) => setWaPhone(e.target.value)} placeholder="9665xxxxxxxx" />
            <textarea rows={2} className={inputCls} value={waMsg} onChange={(e) => setWaMsg(e.target.value)} />
            <div className="grid grid-cols-2 gap-2">
              <a href={`https://wa.me/${waPhone}?text=${encodeURIComponent(waMsg)}`} target="_blank" rel="noreferrer" className={`${btnEmerald} w-full text-[13.5px]`}>
                <ExternalLink className="w-4 h-4" />
                <span>فتح في واتساب</span>
              </a>
              <a href={`mailto:?subject=${encodeURIComponent('مستند ORVEX')}&body=${encodeURIComponent(waMsg)}`} className={`${btnSecondary} w-full text-[13.5px]`}>
                <span>إرسال بريد</span>
              </a>
            </div>
          </div>
          )}
        </div>

        {ctx.user.roleKey !== 'platform' && (ctx.can('ORV-136', 'view') || ctx.can('ORV-137', 'view') || ctx.can('ORV-136', 'add')) && (() => {
          const allRules = ctx.ops?.rules || [];
          const kindLabels: Record<string, string> = {
            low_stock: 'انخفاض مخزون',
            overdue_debt: 'تجاوز أجل مديونية',
            approval_pending: 'اعتماد عهدة معلق',
          };
          const channelLabels: Record<string, string> = {
            inapp: 'داخل التطبيق',
            whatsapp: 'واتساب',
            email: 'بريد إلكتروني',
          };
          const filteredRules = allRules.filter((r) => {
            if (ruleFilter === 'enabled' && !r.enabled) return false;
            if (ruleFilter === 'disabled' && r.enabled) return false;
            const q = ruleSearch.trim().toLowerCase();
            if (!q) return true;
            const text = `${kindLabels[r.kind] || r.kind} ${channelLabels[r.channel] || r.channel} ${r.threshold}`.toLowerCase();
            return text.includes(q);
          });
          const channelStats = [
            { id: 'inapp', label: 'داخل التطبيق', count: allRules.filter((r) => r.channel === 'inapp' && r.enabled).length, status: 'نشط تلقائياً' },
            { id: 'whatsapp', label: 'واتساب', count: allRules.filter((r) => r.channel === 'whatsapp' && r.enabled).length, status: 'مشاركة يدوية بالرابط' },
            { id: 'email', label: 'بريد إلكتروني', count: allRules.filter((r) => r.channel === 'email' && r.enabled).length, status: 'مشاركة يدوية بالبريد' },
          ];
          return (
            <div data-testid="alert-rules-view" className="space-y-3">
              {/* ORV-137 Channels Summary */}
              <div data-testid="notification-channels-view" className={`${cardCls} p-3.5 space-y-2.5`}>
                <h2 className="font-extrabold text-[15px] text-[var(--text)]">مركز قنوات التنبيه</h2>
                <div className="divide-y divide-[var(--border)]">
                  {channelStats.map((ch) => (
                    <div key={ch.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-bold text-[var(--text)]">{ch.label}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{ch.status}</div>
                      </div>
                      <span className="font-mono-num font-bold text-[var(--brand)] shrink-0">
                        {ch.count} قاعدة مفعّلة
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* ORV-136 Alert Rules CRUD */}
              <div className={`${cardCls} p-3.5 space-y-3`}>
                <h2 className="font-extrabold text-[15px] text-[var(--text)]">قواعد التنبيهات الذكية</h2>
                {!isOwner ? (
                  <div className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] text-xs text-[var(--text-muted)]">
                    إضافة أو تعديل أو حذف قواعد التنبيه مقتصرة على مالك المنشأة.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2">
                    <div className="grid grid-cols-2 gap-2">
                      <select className={inputCls} value={ruleKind} onChange={(e) => setRuleKind(e.target.value)} aria-label="نوع التنبيه">
                        <option value="low_stock">انخفاض مخزون</option>
                        <option value="overdue_debt">تجاوز أجل مديونية</option>
                        <option value="approval_pending">اعتماد عهدة معلق</option>
                      </select>
                      <select className={inputCls} value={ruleChannel} onChange={(e) => setRuleChannel(e.target.value)} aria-label="قناة التنبيه">
                        <option value="inapp">داخل التطبيق</option>
                        <option value="whatsapp">واتساب</option>
                        <option value="email">بريد إلكتروني</option>
                      </select>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min={0}
                        className={`${inputCls} flex-1 font-mono-num`}
                        value={ruleThreshold}
                        onChange={(e) => setRuleThreshold(Number(e.target.value))}
                        placeholder="الحد"
                        aria-label="حد التنبيه"
                      />
                      <button
                        type="button"
                        disabled={ruleBusyId === 'new'}
                        onClick={async () => {
                          if (!Number.isFinite(ruleThreshold) || ruleThreshold < 0) {
                            ctx.notify('الحد يجب أن يكون رقماً غير سالب.', 'warn');
                            return;
                          }
                          setRuleBusyId('new');
                          try {
                            await apiFetch('/api/rules', {
                              method: 'POST',
                              body: JSON.stringify({ kind: ruleKind, channel: ruleChannel, threshold: ruleThreshold }),
                            });
                            await ctx.refreshAll();
                            ctx.notify('تم حفظ قاعدة التنبيه', 'ok');
                          } catch (err) {
                            ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ القاعدة', 'err');
                          } finally {
                            setRuleBusyId(null);
                          }
                        }}
                        className={`${btnPrimary} shrink-0`}
                      >
                        {ruleBusyId === 'new' ? 'جارٍ...' : 'إضافة قاعدة'}
                      </button>
                    </div>
                  </div>
                )}

                {allRules.length > 0 && (
                  <div className="flex items-center gap-2 pt-2 border-t border-[var(--border)]">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        className={`${inputCls} ps-9 ${ruleSearch ? 'pe-10' : ''}`}
                        value={ruleSearch}
                        onChange={(e) => setRuleSearch(e.target.value)}
                        placeholder="بحث في القواعد..."
                      />
                      {ruleSearch && (
                        <button
                          type="button"
                          aria-label="مسح بحث القواعد"
                          onClick={() => setRuleSearch('')}
                          className="absolute end-1.5 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <select
                      className={`${inputCls} w-28 shrink-0`}
                      value={ruleFilter}
                      onChange={(e) => setRuleFilter(e.target.value as 'all' | 'enabled' | 'disabled')}
                      aria-label="تصفية بحالة القاعدة"
                    >
                      <option value="all">الكل</option>
                      <option value="enabled">مفعّلة</option>
                      <option value="disabled">معطّلة</option>
                    </select>
                  </div>
                )}

                <div className="divide-y divide-[var(--border)]">
                  {filteredRules.map((r) => {
                    const label = `${kindLabels[r.kind] || r.kind} · ${channelLabels[r.channel] || r.channel}`;
                    const busy = ruleBusyId === r.id;
                    return (
                      <div key={r.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-bold text-[var(--text)] truncate">{kindLabels[r.kind] || r.kind}</div>
                          <div className="text-[12px] text-[var(--text-muted)] font-mono-num">
                            {channelLabels[r.channel] || r.channel} · الحد: {r.threshold} ·{' '}
                            <span className={r.enabled ? 'text-[var(--income)] font-bold' : 'text-[var(--expense)] font-bold'}>
                              {r.enabled ? 'مفعّلة' : 'معطّلة'}
                            </span>
                          </div>
                        </div>
                        {isOwner && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`تعديل قاعدة ${label}`}
                              onClick={() => setEditingRule({ id: r.id, kind: r.kind, channel: r.channel, threshold: r.threshold })}
                              className={`${btnSecondary} min-h-[40px] px-2.5`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setRuleBusyId(r.id);
                                try {
                                  await apiFetch(`/api/rules/${r.id}`, {
                                    method: 'PUT',
                                    body: JSON.stringify({ enabled: !r.enabled }),
                                  });
                                  await ctx.refreshAll();
                                  ctx.notify(r.enabled ? 'تم تعطيل قاعدة التنبيه' : 'تم تفعيل قاعدة التنبيه', 'ok');
                                } catch (err) {
                                  ctx.notify(err instanceof Error ? err.message : 'تعذر تحديث القاعدة', 'err');
                                } finally {
                                  setRuleBusyId(null);
                                }
                              }}
                              className={`${btnSecondary} min-h-[40px] px-2.5 text-[12px]`}
                            >
                              {busy ? '...' : r.enabled ? 'تعطيل' : 'تفعيل'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`حذف قاعدة ${label}`}
                              onClick={() => setPendingDeleteRule({ id: r.id, label })}
                              className={`${btnDanger} min-h-[40px] px-2.5`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {filteredRules.length === 0 && (
                    <div className="py-4 text-center text-[13px] text-[var(--text-muted)]">
                      {allRules.length === 0 ? 'لا توجد قواعد تنبيه مضافة بعد.' : 'لا توجد قواعد مطابقة للبحث أو التصفية.'}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })()}
        <BottomSheet
          open={Boolean(editingRule)}
          onClose={() => !editingRuleBusy && setEditingRule(null)}
          title="تعديل قاعدة التنبيه"
        >
          {editingRule && (
            <div className="space-y-3">
              <select className={inputCls} value={editingRule.kind} onChange={(e) => setEditingRule({ ...editingRule, kind: e.target.value })}>
                <option value="low_stock">انخفاض مخزون</option>
                <option value="overdue_debt">تجاوز أجل مديونية</option>
                <option value="approval_pending">اعتماد عهدة معلق</option>
              </select>
              <select className={inputCls} value={editingRule.channel} onChange={(e) => setEditingRule({ ...editingRule, channel: e.target.value })}>
                <option value="inapp">داخل التطبيق</option>
                <option value="whatsapp">واتساب</option>
                <option value="email">بريد إلكتروني</option>
              </select>
              <input
                type="number"
                min={0}
                className={`${inputCls} font-mono-num`}
                value={editingRule.threshold}
                onChange={(e) => setEditingRule({ ...editingRule, threshold: Number(e.target.value) })}
                placeholder="الحد"
              />
              <button
                type="button"
                disabled={editingRuleBusy}
                onClick={async () => {
                  if (!Number.isFinite(editingRule.threshold) || editingRule.threshold < 0) {
                    ctx.notify('الحد يجب أن يكون رقماً غير سالب.', 'warn');
                    return;
                  }
                  setEditingRuleBusy(true);
                  try {
                    await apiFetch(`/api/rules/${editingRule.id}`, {
                      method: 'PUT',
                      body: JSON.stringify({
                        kind: editingRule.kind,
                        channel: editingRule.channel,
                        threshold: editingRule.threshold,
                      }),
                    });
                    setEditingRule(null);
                    await ctx.refreshAll();
                    ctx.notify('تم تحديث قاعدة التنبيه', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر تحديث القاعدة', 'err');
                  } finally {
                    setEditingRuleBusy(false);
                  }
                }}
                className={`${btnPrimary} w-full disabled:opacity-50`}
              >
                {editingRuleBusy ? 'جاري الحفظ...' : 'حفظ التعديلات'}
              </button>
            </div>
          )}
        </BottomSheet>
        <ConfirmSheet
          open={Boolean(pendingDeleteRule)}
          title="تأكيد حذف قاعدة التنبيه"
          message={`هل تريد حذف قاعدة التنبيه (${pendingDeleteRule?.label || ''})؟`}
          confirmLabel={ruleDeleteBusy ? 'جارٍ الحذف...' : 'حذف القاعدة'}
          cancelLabel="تراجع"
          tone="danger"
          busy={ruleDeleteBusy}
          onCancel={() => !ruleDeleteBusy && setPendingDeleteRule(null)}
          onConfirm={async () => {
            if (!pendingDeleteRule) return;
            setRuleDeleteBusy(true);
            try {
              await apiFetch(`/api/rules/${pendingDeleteRule.id}`, { method: 'DELETE' });
              setPendingDeleteRule(null);
              await ctx.refreshAll();
              ctx.notify('تم حذف قاعدة التنبيه بنجاح', 'ok');
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر حذف القاعدة', 'err');
            } finally {
              setRuleDeleteBusy(false);
            }
          }}
        />
        <BottomSheet
          open={Boolean(editingApiKey)}
          onClose={() => !editingApiKeyBusy && setEditingApiKey(null)}
          title="تعديل اسم مفتاح الربط"
        >
          {editingApiKey && (
            <div className="space-y-3">
              <input
                className={inputCls}
                value={editingApiKey.name}
                onChange={(e) => setEditingApiKey({ ...editingApiKey, name: e.target.value })}
                placeholder="اسم مفتاح الربط"
                maxLength={120}
              />
              <button
                type="button"
                disabled={editingApiKeyBusy}
                onClick={async () => {
                  const clean = editingApiKey.name.trim();
                  if (!clean) {
                    ctx.notify('اسم مفتاح الربط مطلوب', 'warn');
                    return;
                  }
                  setEditingApiKeyBusy(true);
                  try {
                    await apiFetch(`/api/integrations/apikeys/${editingApiKey.id}`, {
                      method: 'PUT',
                      body: JSON.stringify({ name: clean }),
                    });
                    setEditingApiKey(null);
                    await ctx.refreshAll();
                    ctx.notify('تم تحديث اسم مفتاح الربط', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر تحديث اسم المفتاح', 'err');
                  } finally {
                    setEditingApiKeyBusy(false);
                  }
                }}
                className={`${btnPrimary} w-full disabled:opacity-50`}
              >
                {editingApiKeyBusy ? 'جاري الحفظ...' : 'حفظ الاسم'}
              </button>
            </div>
          )}
        </BottomSheet>
        <ConfirmSheet
          open={Boolean(pendingDeleteApiKey)}
          title="تأكيد حذف مفتاح الربط"
          message={`هل أنت متأكد من حذف وإلغاء مفتاح الربط (${pendingDeleteApiKey?.name || ''}) نهائياً؟ ستتوقف جميع التطبيقات المرتبطة به.`}
          confirmLabel={deleteBusy ? 'جارٍ الحذف...' : 'حذف المفتاح'}
          cancelLabel="تراجع"
          tone="danger"
          busy={deleteBusy}
          onCancel={() => setPendingDeleteApiKey(null)}
          onConfirm={async () => {
            if (!pendingDeleteApiKey) return;
            setDeleteBusy(true);
            try {
              await apiFetch(`/api/integrations/apikeys/${pendingDeleteApiKey.id}`, { method: 'DELETE' });
              setPendingDeleteApiKey(null);
              await ctx.refreshAll();
              ctx.notify('تم حذف مفتاح الربط بنجاح', 'ok');
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر حذف المفتاح', 'err');
            } finally {
              setDeleteBusy(false);
            }
          }}
        />
      </div>
    );
  }

  // ==================== ORV-138 DEPLOY, DOCS & ANDROID ====================
  if (sc === 'ORV-138') {
    async function handleDownloadProjectZip() {
      try {
        const headers = new Headers({ 'X-Requested-With': 'ORVEX' });
        const token = getAuthToken();
        if (token) headers.set('Authorization', `Bearer ${token}`);
        const res = await fetch(resolveApiUrl('/api/project/download-zip'), { headers, credentials: 'include' });
        if (!res.ok) {
          throw new Error(`تعذر تجهيز حزمة المشروع (${res.status})`);
        }
        const blob = await res.blob();
        const result = await saveBlobToDevice(blob, 'orvex-unified-app.zip', {
          title: 'orvex-unified-app.zip',
          shareAfter: true,
        });
        if (result === 'error') {
          throw new Error('تعذر حفظ أو مشاركة حزمة المشروع على الجهاز');
        }
        if (result !== 'cancelled') {
          ctx.notify('تم تجهيز ملف المشروع الكامل (orvex-unified-app.zip)', 'ok');
        }
      } catch (err) {
        ctx.notify(err instanceof Error ? err.message : 'تعذر تنزيل المشروع', 'err');
      }
    }

    return (
      <div className="space-y-3">
        <ScreenHeader code="ORV-138" lang={ctx.lang} />
        <div className="space-y-3">
          <div className={`${cardCls} min-w-0 p-3.5 space-y-3`}>
            <div>
              <h2 className="font-extrabold text-[15.5px] flex items-center gap-2 text-[var(--text)]">
                <Download className="w-4 h-4 text-[var(--brand)]" />
                <span>تنزيل حزمة المشروع الكاملة والوثائق المرجعية</span>
              </h2>
              <p className="text-[13.5px] font-medium text-[var(--text-muted)] mt-1 leading-relaxed">
                نزّل الكود المصدري الكامل للتطبيق الموحد مع قاعدة البيانات والخادم ودليل التشغيل والمشاركة بصيغة ZIP جاهزة للتشغيل الفوري.
              </p>
              <div className="flex flex-wrap gap-2 mt-3">
                <button type="button" data-testid="download-project-zip-btn" onClick={handleDownloadProjectZip} className={`${btnPrimary} w-full`}>
                  <Download className="w-4 h-4" />
                  <span>تنزيل المشروع الكامل (ZIP)</span>
                </button>
                {ctx.can('ORV-117', 'view') && ctx.user.roleKey !== 'platform' && (
                  <button type="button" onClick={() => ctx.go('ORV-117')} className={`${btnSecondary} w-full text-[13.5px]`}>
                    <Archive className="w-4 h-4 text-[var(--brand)]" />
                    <span>الإصدارات المستقرة</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className={`${cardCls} min-w-0 p-3.5 space-y-2.5`}>
            <h2 className="font-extrabold text-[15.5px] flex items-center gap-2 text-[var(--text)]"><Smartphone className="w-4 h-4 text-[var(--income)]" /><span>التشغيل والمشاركة وتجهيز Android (Capacitor)</span></h2>
            <p className="text-[13.5px] font-medium text-[var(--text-muted)] leading-relaxed">
              تطبيق الجوال مهيأ كـ PWA كامل مع Service Worker وملف <code>capacitor.config.ts</code>. بعد فك ضغط ملف <code>orvex-unified-app.zip</code> يمكنك تشغيله محلياً أو تغليفه لمتجر Google Play:
            </p>
            {pwa.canPromptInstall && (
              <button type="button" onClick={() => pwa.install()} className={`${btnEmerald} w-full`}>تثبيت التطبيق الآن (PWA)</button>
            )}
            <pre className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-[12px] font-mono-num overflow-x-auto max-w-full" dir="ltr">
{`# 1. تشغيل التطبيق محلياً
npm install
npm run dev

# 2. بناء النسخة الإنتاجية وتجهيز Android (APK / AAB)
npm run build
npx cap add android
npx cap sync android
cd android && ./gradlew assembleRelease bundleRelease`}
            </pre>
            <div className="text-[13px] font-medium text-[var(--text-muted)] leading-relaxed space-y-1">
              <div>• رابط المعاينة المباشرة للتجربة الفورية على الجوال متاح عبر الخادم المباشر.</div>
              <div>• يتضمن الأرشيف ملف <code>README_RUN_AND_SHARE.md</code> لشرح خطوات التشغيل بالتفصيل.</div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==================== ORV-139 AUTOMATED QA LAB ====================
  if (sc === 'ORV-139') {
    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-139"
          lang={ctx.lang}
          actions={
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={qaRunning}
                onClick={async () => {
                  setQaRunning(true);
                  try {
                    const res = await apiFetch<{ results: Array<{ name: string; pass: boolean; detail: string }>; passed: number; total: number }>('/api/qa/run', { method: 'POST' });
                    setQaResults(res);
                    ctx.notify(`اكتمل الفحص: ${res.passed} من ${res.total} ناجح`, res.passed === res.total ? 'ok' : 'warn');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر تشغيل الاختبارات', 'err');
                  } finally {
                    setQaRunning(false);
                  }
                }}
                className={btnPrimary}
              >
                <FlaskConical className="w-4 h-4" />
                <span>{qaRunning ? 'جاري الفحص (28)...' : 'تشغيل الاختبارات (28)'}</span>
              </button>
            </div>
          }
        />

        {qaResults ? (
          <div className={`${cardCls} p-3.5 space-y-3`}>
            <div className="font-extrabold text-[15px] flex items-center gap-2 text-[var(--text)]">
              <ShieldCheck className={`w-5 h-5 ${qaResults.passed === qaResults.total ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`} />
              <span>النتيجة: {qaResults.passed} / {qaResults.total} اختبار محاسبي وأمني ناجح</span>
            </div>
            <div className="divide-y divide-[var(--border)]">
              {qaResults.results.map((r, i) => (
                <div key={i} className="py-2.5 flex items-center justify-between gap-2 text-[13.5px]">
                  <span className="font-semibold text-[var(--text)]">{r.name}</span>
                  <span className={`font-bold shrink-0 inline-flex items-center gap-1 ${r.pass ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                    {r.pass ? (
                      <>
                        <Check className="w-4 h-4 shrink-0" />
                        <span>PASS</span>
                      </>
                    ) : (
                      `FAIL (${r.detail})`
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className={`${cardCls} p-6 text-center text-[13.5px] font-medium text-[var(--text-muted)] leading-relaxed`}>
            اضغط على زر "تشغيل الاختبارات (28)" لاختبار القيود، المخزون، المرتجعات الصالحة والتالفة، العهد، الترحيل المكرر، وتوازن الميزان فعلياً.
          </div>
        )}
      </div>
    );
  }

  // ==================== ORV-140 TEST & HANDOVER ACCOUNTS ====================
  if (sc === 'ORV-140') {
    return <DeveloperTestAccountsView ctx={ctx} />;
  }

  return null;
}

function DeveloperTestAccountsView({ ctx }: { ctx: AppCtx }) {
  const [accounts, setAccounts] = useState<Array<{ email: string; roleKey: string; labelAr: string; labelEn?: string; taglineAr?: string; descAr?: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [disabledMsg, setDisabledMsg] = useState<string | null>(null);

  const loadAccounts = useCallback(() => {
    setLoading(true);
    setDisabledMsg(null);
    apiFetch<{ accounts: Array<{ email: string; roleKey: string; labelAr: string; labelEn?: string; taglineAr?: string; descAr?: string }> }>('/api/auth/test-accounts')
      .then((res) => {
        setAccounts(res.accounts || []);
        setDisabledMsg(null);
      })
      .catch((err: unknown) => {
        setAccounts([]);
        setDisabledMsg(err instanceof Error ? err.message : 'حسابات المعاينة التجريبية معطّلة في هذه البيئة.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  return (
    <div className="space-y-3" data-testid="developer-test-accounts-view">
      <ScreenHeader code="ORV-140" lang={ctx.lang} />
      <div className={`${cardCls} p-3.5 space-y-2`}>
        <div className="flex items-center gap-2 font-extrabold text-[14.5px] text-[var(--text)]">
          <Users className="w-4 h-4 text-[var(--brand)]" />
          <span>حسابات الاختبار التجريبية ({ctx.demoMode ? 'الوضع التجريبي مفعّل' : 'الوضع الإنتاجي'})</span>
        </div>
        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
          يعرض هذا الدليل الحسابات التجريبية المعتمدة للمنشأة الافتراضية (5 أدوار تشغيلية، ويُحجب حساب مسؤول المنصة وكلمات المرور تماماً).
        </p>
      </div>

      {loading ? (
        <div className={`${cardCls} p-6 text-center text-xs text-[var(--text-muted)]`}>جاري تحميل قائمة الحسابات...</div>
      ) : disabledMsg ? (
        <div className={`${cardCls} p-4 space-y-3`}>
          <div className="text-xs text-[var(--warning)] font-semibold leading-relaxed">{disabledMsg}</div>
          <button type="button" onClick={loadAccounts} className={`${btnSecondary} min-h-[40px] px-3 text-xs`}>
            <RefreshCw className="w-3.5 h-3.5" />
            <span>إعادة المحاولة</span>
          </button>
        </div>
      ) : accounts.length === 0 ? (
        <div className={`${cardCls} p-6 text-center text-xs text-[var(--text-muted)]`}>لا توجد حسابات اختبار متاحة حالياً.</div>
      ) : (
        <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
          {accounts.map((acc) => (
            <div key={acc.email} className="px-3.5 py-3 flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div className="text-[14px] font-bold text-[var(--text)]">{acc.labelAr || acc.roleKey}</div>
                <div className="text-[12.5px] font-mono-num text-[var(--brand)] truncate" dir="ltr">
                  {acc.email}
                </div>
                {(acc.taglineAr || acc.descAr) && (
                  <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5 leading-relaxed">{acc.descAr || acc.taglineAr}</div>
                )}
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard?.writeText(acc.email);
                    ctx.notify(`تم نسخ البريد: ${acc.email}`, 'ok');
                  } catch {
                    ctx.notify(acc.email, 'ok');
                  }
                }}
                className={`${btnSecondary} min-h-[40px] px-3 text-xs shrink-0`}
              >
                <Copy className="w-3.5 h-3.5" />
                <span>نسخ</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
