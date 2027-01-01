import type { PermissionAction, PermissionMap, RoleKey } from './types';
import { isDeveloperOnlyScreen, isOwnerOnlyScreen } from './catalog';

export type WorkerJobPresetKey = 'rep' | 'stock' | 'accountant' | 'supervisor' | 'custom';

export type WorkerSimpleAction = 'view' | 'add' | 'edit' | 'delete' | 'approve';

export interface WorkerActionFlags {
  view: boolean;
  add: boolean;
  edit: boolean;
  delete: boolean;
  approve: boolean;
}

export type WorkerModuleKey =
  | 'sales'
  | 'customers'
  | 'custody'
  | 'inventory'
  | 'receiving'
  | 'purchases'
  | 'expenses'
  | 'cashboxes'
  | 'accounting'
  | 'reports'
  | 'team'
  | 'approvals';

export type WorkerModuleMatrix = Record<WorkerModuleKey, WorkerActionFlags>;

export const WORKER_SIMPLE_ACTIONS: Array<{ key: WorkerSimpleAction; label: string }> = [
  { key: 'view', label: 'عرض' },
  { key: 'add', label: 'إضافة' },
  { key: 'edit', label: 'تعديل' },
  { key: 'delete', label: 'حذف' },
  { key: 'approve', label: 'اعتماد' },
];

export interface WorkerModuleDef {
  key: WorkerModuleKey;
  label: string;
  desc: string;
  /** Primary screens that represent viewing this module */
  viewScreens: string[];
  /** Screens granted when `add` is enabled */
  addScreens: string[];
  /** Screens granted `post` alongside `add` (for operational document posting) */
  postScreens?: string[];
  /** Screens granted when `edit` is enabled */
  editScreens: string[];
  /** Screens granted when `delete` is enabled (also grants `void` on invoice screens where relevant) */
  deleteScreens: string[];
  voidScreens?: string[];
  /** Screens granted when `approve` is enabled */
  approveScreens: string[];
  /** Screens granted `export` alongside `view` */
  exportScreens?: string[];
}

export const WORKER_PERM_MODULES: WorkerModuleDef[] = [
  {
    key: 'sales',
    label: 'المبيعات والفواتير',
    desc: 'إصدار وعرض فواتير المبيعات والعروض والمرتجعات',
    viewScreens: ['ORV-012', 'ORV-013', 'ORV-016', 'ORV-017', 'ORV-019', 'ORV-021', 'ORV-142'],
    addScreens: ['ORV-013', 'ORV-014', 'ORV-015', 'ORV-019', 'ORV-020', 'ORV-021'],
    postScreens: ['ORV-013', 'ORV-015', 'ORV-020', 'ORV-021'],
    editScreens: ['ORV-013', 'ORV-019'],
    deleteScreens: ['ORV-012', 'ORV-013', 'ORV-019'],
    voidScreens: ['ORV-018'],
    approveScreens: ['ORV-021'],
    exportScreens: ['ORV-012', 'ORV-016', 'ORV-017'],
  },
  {
    key: 'customers',
    label: 'العملاء والتحصيل',
    desc: 'قائمة العملاء وسندات القبض وكشف الحساب',
    viewScreens: ['ORV-022', 'ORV-024', 'ORV-025', 'ORV-027'],
    addScreens: ['ORV-023', 'ORV-026'],
    postScreens: ['ORV-026'],
    editScreens: ['ORV-023', 'ORV-029'],
    deleteScreens: ['ORV-023'],
    approveScreens: ['ORV-026'],
    exportScreens: ['ORV-022', 'ORV-025', 'ORV-027'],
  },
  {
    key: 'custody',
    label: 'العهدة والتسويات',
    desc: 'عهدة المندوب النقدية والبضاعية والتسليم والتحميل',
    viewScreens: ['ORV-058', 'ORV-065', 'ORV-066'],
    addScreens: ['ORV-059', 'ORV-060', 'ORV-061', 'ORV-062'],
    postScreens: ['ORV-059', 'ORV-060', 'ORV-061', 'ORV-062'],
    editScreens: ['ORV-058', 'ORV-060'],
    deleteScreens: ['ORV-060'],
    approveScreens: ['ORV-066', 'ORV-062'],
    exportScreens: ['ORV-065'],
  },
  {
    key: 'inventory',
    label: 'الأصناف والمخزون والجرد',
    desc: 'الأصناف، التحويلات المخزنية، العزل، والجرد',
    viewScreens: ['ORV-042', 'ORV-044', 'ORV-046', 'ORV-049', 'ORV-052', 'ORV-057'],
    addScreens: ['ORV-043', 'ORV-045', 'ORV-047', 'ORV-048', 'ORV-050', 'ORV-052', 'ORV-053', 'ORV-054', 'ORV-055'],
    postScreens: ['ORV-048', 'ORV-050'],
    editScreens: ['ORV-043', 'ORV-045', 'ORV-055'],
    deleteScreens: ['ORV-043', 'ORV-045'],
    approveScreens: ['ORV-048', 'ORV-050', 'ORV-056'],
    exportScreens: ['ORV-042', 'ORV-052', 'ORV-057'],
  },
  {
    key: 'receiving',
    label: 'الاستلام وأوامر التوريد',
    desc: 'استلام البضاعة ومراجعة أوامر الشراء الواردة',
    viewScreens: ['ORV-038', 'ORV-041'],
    addScreens: ['ORV-038', 'ORV-041'],
    postScreens: ['ORV-038'],
    editScreens: ['ORV-041'],
    deleteScreens: ['ORV-041'],
    approveScreens: ['ORV-041'],
  },
  {
    key: 'purchases',
    label: 'المشتريات والموردون',
    desc: 'فواتير الشراء والمرتجعات والموردون وسندات الصرف',
    viewScreens: ['ORV-030', 'ORV-032', 'ORV-033', 'ORV-035', 'ORV-036', 'ORV-039', 'ORV-040'],
    addScreens: ['ORV-031', 'ORV-034', 'ORV-037', 'ORV-039'],
    postScreens: ['ORV-034', 'ORV-037', 'ORV-039'],
    editScreens: ['ORV-031', 'ORV-037'],
    deleteScreens: ['ORV-031', 'ORV-037'],
    approveScreens: ['ORV-037', 'ORV-039'],
    exportScreens: ['ORV-030', 'ORV-033', 'ORV-035', 'ORV-036'],
  },
  {
    key: 'expenses',
    label: 'المصروفات',
    desc: 'تسجيل ومراجعة سندات المصروفات وبنودها',
    viewScreens: ['ORV-067', 'ORV-070'],
    addScreens: ['ORV-068'],
    postScreens: ['ORV-068'],
    editScreens: ['ORV-069'],
    deleteScreens: ['ORV-068', 'ORV-069'],
    approveScreens: ['ORV-068'],
    exportScreens: ['ORV-067', 'ORV-070'],
  },
  {
    key: 'cashboxes',
    label: 'الصناديق والبنوك والسندات',
    desc: 'أرصدة الصناديق والبنوك والتحويلات والتسوية البنكية',
    viewScreens: ['ORV-071', 'ORV-075', 'ORV-076'],
    addScreens: ['ORV-072', 'ORV-073', 'ORV-074'],
    postScreens: ['ORV-072', 'ORV-073', 'ORV-074'],
    editScreens: ['ORV-071', 'ORV-076'],
    deleteScreens: ['ORV-072', 'ORV-073'],
    approveScreens: ['ORV-076'],
    exportScreens: ['ORV-075'],
  },
  {
    key: 'accounting',
    label: 'المحاسبة والقيود والأصول',
    desc: 'دليل الحسابات، القيود اليومية، الفترات، والأصول الثابتة',
    viewScreens: ['ORV-087', 'ORV-088', 'ORV-090', 'ORV-091', 'ORV-092', 'ORV-096', 'ORV-097', 'ORV-126', 'ORV-127', 'ORV-128', 'ORV-129', 'ORV-147'],
    addScreens: ['ORV-088', 'ORV-089', 'ORV-096', 'ORV-126', 'ORV-127', 'ORV-128', 'ORV-147'],
    postScreens: ['ORV-089', 'ORV-126', 'ORV-127', 'ORV-128', 'ORV-147'],
    editScreens: ['ORV-088', 'ORV-089', 'ORV-096', 'ORV-147'],
    deleteScreens: ['ORV-089', 'ORV-147'],
    approveScreens: ['ORV-097'],
    exportScreens: ['ORV-090', 'ORV-091', 'ORV-092', 'ORV-129'],
  },
  {
    key: 'reports',
    label: 'التقارير والأرباح',
    desc: 'قائمة الدخل والميزانية والتدفق النقدي والتقارير التفصيلية',
    viewScreens: ['ORV-093', 'ORV-094', 'ORV-095', 'ORV-098', 'ORV-099', 'ORV-100', 'ORV-101', 'ORV-102', 'ORV-103', 'ORV-104', 'ORV-105', 'ORV-148'],
    addScreens: [],
    editScreens: [],
    deleteScreens: [],
    approveScreens: [],
    exportScreens: ['ORV-093', 'ORV-094', 'ORV-095', 'ORV-098', 'ORV-099', 'ORV-100', 'ORV-101', 'ORV-102', 'ORV-103', 'ORV-104', 'ORV-105'],
  },
  {
    key: 'team',
    label: 'متابعة الفريق والأهداف',
    desc: 'الزيارات الميدانية، المهام، الأهداف، الحضور، ومقارنة الأداء',
    viewScreens: ['ORV-106', 'ORV-107', 'ORV-108', 'ORV-109', 'ORV-083', 'ORV-085', 'ORV-086', 'ORV-077'],
    addScreens: ['ORV-106', 'ORV-107', 'ORV-109', 'ORV-083', 'ORV-011'],
    editScreens: ['ORV-106', 'ORV-107', 'ORV-109', 'ORV-083', 'ORV-011'],
    deleteScreens: ['ORV-106', 'ORV-109'],
    approveScreens: ['ORV-085'],
    exportScreens: ['ORV-086', 'ORV-103'],
  },
  {
    key: 'approvals',
    label: 'اعتماد طلبات الفريق',
    desc: 'استعراض طلبات الاعتماد والموافقة عليها أو رفضها',
    viewScreens: ['ORV-063'],
    addScreens: [],
    editScreens: [],
    deleteScreens: [],
    approveScreens: ['ORV-063'],
  },
];

export interface WorkerJobPresetMeta {
  key: WorkerJobPresetKey;
  label: string;
  baseRoleKey: Exclude<RoleKey, 'owner' | 'platform'>;
  isRep: boolean;
  defaultTitle: string;
  defaultDescription: string;
  boundaryNote: string;
  defaultMatrix: () => WorkerModuleMatrix;
}

export function buildEmptyModuleMatrix(): WorkerModuleMatrix {
  return {
    sales: { view: false, add: false, edit: false, delete: false, approve: false },
    customers: { view: false, add: false, edit: false, delete: false, approve: false },
    custody: { view: false, add: false, edit: false, delete: false, approve: false },
    inventory: { view: false, add: false, edit: false, delete: false, approve: false },
    receiving: { view: false, add: false, edit: false, delete: false, approve: false },
    purchases: { view: false, add: false, edit: false, delete: false, approve: false },
    expenses: { view: false, add: false, edit: false, delete: false, approve: false },
    cashboxes: { view: false, add: false, edit: false, delete: false, approve: false },
    accounting: { view: false, add: false, edit: false, delete: false, approve: false },
    reports: { view: false, add: false, edit: false, delete: false, approve: false },
    team: { view: false, add: false, edit: false, delete: false, approve: false },
    approvals: { view: false, add: false, edit: false, delete: false, approve: false },
  };
}

export const WORKER_JOB_PRESETS: WorkerJobPresetMeta[] = [
  {
    key: 'rep',
    label: 'المندوب',
    baseRoleKey: 'sales',
    isRep: true,
    defaultTitle: 'مندوب مبيعات',
    defaultDescription: 'تنفيذ المبيعات، إدارة عملائه المخصصين، التحصيل، ومتابعة عهدته فقط.',
    boundaryNote: 'لا يرى التكلفة أو الأرباح أو المحاسبة أو المشتريات أو الصناديق.',
    defaultMatrix: () => {
      const m = buildEmptyModuleMatrix();
      m.sales = { view: true, add: true, edit: false, delete: false, approve: false };
      m.customers = { view: true, add: true, edit: true, delete: false, approve: false };
      m.custody = { view: true, add: true, edit: false, delete: false, approve: false };
      m.team = { view: true, add: true, edit: true, delete: false, approve: false };
      return m;
    },
  },
  {
    key: 'stock',
    label: 'أمين المستودع',
    baseRoleKey: 'stock',
    isRep: false,
    defaultTitle: 'أمين مستودع',
    defaultDescription: 'إدارة الأصناف والاستلام والتحويل والجرد داخل مستودعاته المحددة فقط.',
    boundaryNote: 'لا يرى الصناديق أو الحسابات أو الأرباح، ومقيّد بمستودعاته المختارة.',
    defaultMatrix: () => {
      const m = buildEmptyModuleMatrix();
      m.inventory = { view: true, add: true, edit: true, delete: false, approve: false };
      m.receiving = { view: true, add: true, edit: false, delete: false, approve: false };
      return m;
    },
  },
  {
    key: 'accountant',
    label: 'المحاسب',
    baseRoleKey: 'accountant',
    isRep: false,
    defaultTitle: 'محاسب',
    defaultDescription: 'إدارة السندات والمصروفات والقيود اليومية والتقارير المالية.',
    boundaryNote: 'لا يدير المستخدمين أو الصلاحيات أو إعدادات المنشأة.',
    defaultMatrix: () => {
      const m = buildEmptyModuleMatrix();
      m.sales = { view: true, add: false, edit: false, delete: false, approve: false };
      m.customers = { view: true, add: true, edit: true, delete: false, approve: false };
      m.purchases = { view: true, add: true, edit: true, delete: false, approve: false };
      m.expenses = { view: true, add: true, edit: true, delete: false, approve: true };
      m.cashboxes = { view: true, add: true, edit: true, delete: false, approve: true };
      m.accounting = { view: true, add: true, edit: true, delete: false, approve: true };
      m.reports = { view: true, add: false, edit: false, delete: false, approve: false };
      return m;
    },
  },
  {
    key: 'supervisor',
    label: 'المشرف',
    baseRoleKey: 'supervisor',
    isRep: false,
    defaultTitle: 'مشرف فريق',
    defaultDescription: 'متابعة الفريق الميداني، اعتماد طلباتهم، ومراجعة تقارير الأداء والعمليات.',
    boundaryNote: 'لا يغيّر الصلاحيات أو إعدادات المنشأة أو يدير حسابات المستخدمين.',
    defaultMatrix: () => {
      const m = buildEmptyModuleMatrix();
      m.sales = { view: true, add: true, edit: true, delete: false, approve: true };
      m.customers = { view: true, add: true, edit: true, delete: false, approve: false };
      m.custody = { view: true, add: true, edit: true, delete: false, approve: true };
      m.inventory = { view: true, add: false, edit: false, delete: false, approve: true };
      m.expenses = { view: true, add: true, edit: false, delete: false, approve: true };
      m.reports = { view: true, add: false, edit: false, delete: false, approve: false };
      m.team = { view: true, add: true, edit: true, delete: false, approve: true };
      m.approvals = { view: true, add: false, edit: false, delete: false, approve: true };
      return m;
    },
  },
  {
    key: 'custom',
    label: 'وظيفة مخصصة',
    baseRoleKey: 'sales',
    isRep: false,
    defaultTitle: '',
    defaultDescription: '',
    boundaryNote: 'تبدأ بدون أي صلاحية — اختر فقط ما يحتاجه العامل.',
    defaultMatrix: () => buildEmptyModuleMatrix(),
  },
];

export const WORKER_JOB_PRESET_MAP: Record<WorkerJobPresetKey, WorkerJobPresetMeta> = {
  rep: WORKER_JOB_PRESETS[0],
  stock: WORKER_JOB_PRESETS[1],
  accountant: WORKER_JOB_PRESETS[2],
  supervisor: WORKER_JOB_PRESETS[3],
  custom: WORKER_JOB_PRESETS[4],
};

export function isWorkerJobPresetKey(val: unknown): val is WorkerJobPresetKey {
  return val === 'rep' || val === 'stock' || val === 'accountant' || val === 'supervisor' || val === 'custom';
}

export function moduleMatrixToPerms(matrix: WorkerModuleMatrix, presetKey?: WorkerJobPresetKey): PermissionMap {
  const perms: PermissionMap = {};
  const addActions = (code: string, actions: PermissionAction[]) => {
    if (isOwnerOnlyScreen(code) || isDeveloperOnlyScreen(code)) return;
    const prev = (perms[code] || []) as PermissionAction[];
    perms[code] = Array.from(new Set<PermissionAction>([...prev, ...actions]));
  };

  let hasAnyGrant = false;
  for (const mod of WORKER_PERM_MODULES) {
    const flags = matrix[mod.key];
    if (!flags) continue;
    if (flags.view || flags.add || flags.edit || flags.delete || flags.approve) {
      hasAnyGrant = true;
    }
    if (flags.view) {
      for (const sc of mod.viewScreens) addActions(sc, ['view']);
      for (const sc of mod.exportScreens || []) addActions(sc, ['view', 'export']);
    }
    if (flags.add) {
      for (const sc of mod.addScreens) addActions(sc, ['view', 'add']);
      for (const sc of mod.postScreens || []) addActions(sc, ['view', 'add', 'post']);
    }
    if (flags.edit) {
      for (const sc of mod.editScreens) addActions(sc, ['view', 'edit']);
    }
    if (flags.delete) {
      for (const sc of mod.deleteScreens) addActions(sc, ['view', 'delete']);
      for (const sc of mod.voidScreens || []) addActions(sc, ['view', 'void']);
    }
    if (flags.approve) {
      for (const sc of mod.approveScreens) addActions(sc, ['view', 'approve']);
    }
  }

  // Only grant dashboard/notifications & item browsing when worker has relevant grants
  if (hasAnyGrant) {
    addActions('ORV-007', ['view']);
    addActions('ORV-010', ['view']);
  }

  // Reps need read-only access to the item list to issue sales invoices (cost/stockValue remain masked on server!)
  if (presetKey === 'rep' && matrix.sales?.view && !perms['ORV-042']) {
    addActions('ORV-042', ['view']);
  }

  return perms;
}

export function permsToModuleMatrix(permsJson?: string | null | PermissionMap): WorkerModuleMatrix {
  let parsed: PermissionMap = {};
  if (typeof permsJson === 'string') {
    try {
      parsed = permsJson ? (JSON.parse(permsJson) as PermissionMap) : {};
    } catch {
      parsed = {};
    }
  } else if (permsJson && typeof permsJson === 'object') {
    parsed = permsJson;
  }

  const hasAct = (screens: string[], action: PermissionAction): boolean => {
    if (!screens || screens.length === 0) return false;
    return screens.some((sc) => {
      const list = parsed[sc] as string[] | undefined;
      return Boolean(list && (list.includes(action) || list.includes('*')));
    });
  };

  const matrix = buildEmptyModuleMatrix();
  for (const mod of WORKER_PERM_MODULES) {
    matrix[mod.key] = {
      view: hasAct(mod.viewScreens, 'view'),
      add: hasAct(mod.addScreens, 'add'),
      edit: hasAct(mod.editScreens, 'edit'),
      delete: hasAct(mod.deleteScreens, 'delete') || hasAct(mod.voidScreens || [], 'void'),
      approve: hasAct(mod.approveScreens, 'approve'),
    };
  }
  return matrix;
}

export function countGrantedModuleActions(matrix: WorkerModuleMatrix): number {
  let count = 0;
  for (const mod of WORKER_PERM_MODULES) {
    const f = matrix[mod.key];
    if (!f) continue;
    if (f.view) count++;
    if (f.add) count++;
    if (f.edit) count++;
    if (f.delete) count++;
    if (f.approve) count++;
  }
  return count;
}

/** Strict server-side doc-kind visibility check matching worker module grants */
export const DOC_KIND_VIEW_SCREENS: Record<string, string[]> = {
  sale: ['ORV-012', 'ORV-013', 'ORV-087', 'ORV-098', 'ORV-099'],
  pos: ['ORV-012', 'ORV-087', 'ORV-098', 'ORV-099'],
  quote: ['ORV-012', 'ORV-019', 'ORV-087', 'ORV-099'],
  sale_return: ['ORV-012', 'ORV-021', 'ORV-087', 'ORV-098', 'ORV-099'],
  receipt: ['ORV-012', 'ORV-025', 'ORV-026', 'ORV-027', 'ORV-071', 'ORV-075', 'ORV-087', 'ORV-100'],
  installment_payment: ['ORV-012', 'ORV-025', 'ORV-071', 'ORV-087', 'ORV-100'],
  purchase: ['ORV-036', 'ORV-037', 'ORV-038', 'ORV-087', 'ORV-098', 'ORV-099'],
  purchase_receipt: ['ORV-036', 'ORV-037', 'ORV-038', 'ORV-041', 'ORV-087', 'ORV-098', 'ORV-099'],
  purchase_return: ['ORV-036', 'ORV-039', 'ORV-087', 'ORV-098', 'ORV-099'],
  order: ['ORV-036', 'ORV-038', 'ORV-041', 'ORV-087', 'ORV-099'],
  payment: ['ORV-033', 'ORV-034', 'ORV-035', 'ORV-071', 'ORV-075', 'ORV-087', 'ORV-100'],
  expense: ['ORV-060', 'ORV-067', 'ORV-068', 'ORV-070', 'ORV-071', 'ORV-075', 'ORV-087', 'ORV-101'],
  transfer: ['ORV-071', 'ORV-074', 'ORV-075', 'ORV-087'],
  custody_reinforce: ['ORV-058', 'ORV-059', 'ORV-065', 'ORV-071', 'ORV-087', 'ORV-101'],
  custody_deliver: ['ORV-058', 'ORV-060', 'ORV-061', 'ORV-065', 'ORV-071', 'ORV-087', 'ORV-101'],
  load: ['ORV-058', 'ORV-062', 'ORV-065', 'ORV-048', 'ORV-052', 'ORV-087', 'ORV-102'],
  stock_transfer: ['ORV-044', 'ORV-048', 'ORV-052', 'ORV-087', 'ORV-102'],
  isolate: ['ORV-044', 'ORV-050', 'ORV-052', 'ORV-087', 'ORV-102'],
  stocktake: ['ORV-044', 'ORV-052', 'ORV-056', 'ORV-087', 'ORV-102'],
  opening_stock: ['ORV-043', 'ORV-044', 'ORV-046', 'ORV-087', 'ORV-102'],
  payroll: ['ORV-084', 'ORV-087', 'ORV-104'],
  loan: ['ORV-084', 'ORV-087', 'ORV-104'],
  asset_buy: ['ORV-126', 'ORV-129', 'ORV-087', 'ORV-104'],
  depreciation: ['ORV-126', 'ORV-127', 'ORV-129', 'ORV-087', 'ORV-104'],
  asset_disposal: ['ORV-126', 'ORV-128', 'ORV-129', 'ORV-087', 'ORV-104'],
  manual_journal: ['ORV-087', 'ORV-089', 'ORV-090', 'ORV-104'],
  period_close: ['ORV-087', 'ORV-097', 'ORV-104'],
  shift_close: ['ORV-066', 'ORV-071', 'ORV-076', 'ORV-087', 'ORV-131'],
  opening: ['ORV-087', 'ORV-088', 'ORV-090'],
};
