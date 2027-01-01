import crypto from 'node:crypto';
import { canPerm, db } from './db.js';
import { DEFAULT_ROLE_PERMS, isDeveloperOnlyScreen, isOwnerOnlyScreen } from '../src/shared/catalog.js';
import type { PermissionAction, PermissionMap, RoleKey, UserSession } from '../src/shared/types.js';

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const BRANCH_SCOPED_ROLES = new Set<RoleKey>(['supervisor', 'sales', 'stock']);
const SANITIZED_ACTIONS = new Set<PermissionAction>(['view', 'add', 'edit', 'delete', 'approve', 'post', 'void', 'export']);

export function sanitizePermsInput(
  raw: PermissionMap,
  allowWildcard = false,
  stripOwnerOnly = false,
  stripDeveloperOnly = true,
): PermissionMap {
  const clean: PermissionMap = {};
  if (allowWildcard && raw?.['*']?.includes('*' as never)) {
    clean['*'] = ['*'];
  }
  for (const [code, acts] of Object.entries(raw || {})) {
    if (code === '*' || !/^ORV-\d{3}$/.test(code) || !Array.isArray(acts)) continue;
    if (stripOwnerOnly && isOwnerOnlyScreen(code)) continue;
    if (stripDeveloperOnly && isDeveloperOnlyScreen(code)) continue;
    const valid = acts.filter((a): a is PermissionAction => SANITIZED_ACTIONS.has(a as PermissionAction));
    if (valid.length > 0) clean[code] = Array.from(new Set(valid));
  }
  return clean;
}

export function resolveEffectivePerms(
  roleKey: RoleKey,
  rolePermsJson?: string | null,
  userPermsJson?: string | null,
): { perms: PermissionMap; hasCustomPerms: boolean } {
  if (roleKey === 'platform') {
    return { perms: DEFAULT_ROLE_PERMS.platform.perms, hasCustomPerms: false };
  }
  const stripOwnerOnly = roleKey !== 'owner';
  if (userPermsJson && userPermsJson.trim()) {
    try {
      const parsed = JSON.parse(userPermsJson) as PermissionMap;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { perms: sanitizePermsInput(parsed, roleKey === 'owner', stripOwnerOnly, true), hasCustomPerms: true };
      }
    } catch {
      // fall through to role defaults
    }
  }
  if (rolePermsJson && rolePermsJson.trim()) {
    try {
      const parsed = JSON.parse(rolePermsJson) as PermissionMap;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { perms: sanitizePermsInput(parsed, false, stripOwnerOnly, true), hasCustomPerms: false };
      }
    } catch {
      // fall through to catalog defaults
    }
  }
  const fallback = DEFAULT_ROLE_PERMS[roleKey]?.perms || {};
  return { perms: sanitizePermsInput(fallback, false, stripOwnerOnly, true), hasCustomPerms: false };
}

export function isFieldRepUser(u: Pick<UserSession, 'roleKey' | 'repId' | 'isIndependent'>): boolean {
  return u.roleKey === 'sales' && Boolean(u.repId) && !u.isIndependent;
}

export function isBranchScopedRole(
  u: Pick<UserSession, 'roleKey' | 'branchId' | 'tenantId' | 'isIndependent'> | RoleKey,
): boolean {
  if (typeof u === 'string') {
    return BRANCH_SCOPED_ROLES.has(u);
  }
  if (u.isIndependent || !u.branchId) return false;
  return BRANCH_SCOPED_ROLES.has(u.roleKey);
}

export function isMainBranchUser(u: Pick<UserSession, 'branchId' | 'tenantId'>): boolean {
  return !u.branchId || u.branchId === `${u.tenantId}:br-main`;
}

export function branchFilterSql(
  col: string,
  u: Pick<UserSession, 'roleKey' | 'branchId' | 'tenantId' | 'isIndependent'>,
): { clause: string; params: unknown[] } {
  if (!isBranchScopedRole(u)) return { clause: '', params: [] };
  if (isMainBranchUser(u)) {
    return { clause: ` AND (${col} = ? OR ${col} IS NULL)`, params: [u.branchId] };
  }
  return { clause: ` AND ${col} = ?`, params: [u.branchId] };
}

export function canAccessBranchRow(
  rowBranchId: string | null | undefined,
  u: Pick<UserSession, 'roleKey' | 'branchId' | 'tenantId' | 'isIndependent'>,
): boolean {
  if (!isBranchScopedRole(u)) return true;
  if (isMainBranchUser(u)) {
    return !rowBranchId || rowBranchId === u.branchId;
  }
  return rowBranchId === u.branchId;
}

export function parseAllowedWarehouses(raw: string | null | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map((x) => String(x)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function normalizeBranchRef(tenantId: string, ref: string | null | undefined): string | null {
  if (!ref) return null;
  const trimmed = String(ref).trim();
  if (!trimmed) return null;
  if (trimmed.includes(':')) return trimmed;
  const direct = db.prepare('SELECT id FROM branches WHERE id = ? AND tenant_id = ?').get(trimmed, tenantId) as { id: string } | undefined;
  if (direct) return direct.id;
  return `${tenantId}:${trimmed}`;
}

export function resolveTargetBranchId(
  u: Pick<UserSession, 'roleKey' | 'branchId' | 'tenantId' | 'isIndependent'>,
  requestedBranchId?: string | null,
  settingsDefaultBranchId?: string | null,
): string {
  const reqBr = requestedBranchId ? normalizeBranchRef(u.tenantId, requestedBranchId) || '' : '';
  if (isBranchScopedRole(u)) {
    if (reqBr && reqBr !== u.branchId) {
      const err = new Error('لا يمكنك تنفيذ عمليات خارج نطاق فرعك المعتمد.');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
    return u.branchId!;
  }
  if (reqBr) {
    const exists = db.prepare('SELECT id FROM branches WHERE id = ? AND tenant_id = ?').get(reqBr, u.tenantId) as { id: string } | undefined;
    if (!exists) {
      const err = new Error('الفرع المحدد غير موجود داخل هذه المنشأة.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
    return reqBr;
  }
  const settingsBr = normalizeBranchRef(u.tenantId, settingsDefaultBranchId);
  if (settingsBr) {
    const exists = db.prepare('SELECT id FROM branches WHERE id = ? AND tenant_id = ?').get(settingsBr, u.tenantId) as { id: string } | undefined;
    if (exists) return settingsBr;
  }
  return u.branchId || `${u.tenantId}:br-main`;
}

export function getBranchWarehouseIds(tenantId: string, branchId: string): string[] {
  const isMain = branchId === `${tenantId}:br-main`;
  const rows = isMain
    ? (db.prepare('SELECT id FROM warehouses WHERE tenant_id = ? AND (branch_id = ? OR branch_id IS NULL)').all(tenantId, branchId) as Array<{ id: string }>)
    : (db.prepare('SELECT id FROM warehouses WHERE tenant_id = ? AND branch_id = ?').all(tenantId, branchId) as Array<{ id: string }>);
  return rows.map((r) => r.id);
}

export function getUserWarehouseScopeIds(
  u: Pick<UserSession, 'roleKey' | 'branchId' | 'tenantId' | 'isIndependent' | 'allowedWarehouses'>,
): Set<string> | null {
  const explicitWh = u.roleKey !== 'owner' && Array.isArray(u.allowedWarehouses) && u.allowedWarehouses.length > 0
    ? new Set(u.allowedWarehouses)
    : null;
  if (!isBranchScopedRole(u)) {
    return explicitWh;
  }
  const branchWhIds = getBranchWarehouseIds(u.tenantId, u.branchId!);
  if (!explicitWh) return new Set(branchWhIds);
  const intersected = branchWhIds.filter((id) => explicitWh.has(id));
  return new Set(intersected);
}

export function extractWarehouseIdFromLoc(loc: string | null | undefined): string | null {
  if (!loc) return null;
  if (loc.startsWith('cust:')) return null;
  if (loc.startsWith('wh:')) return loc.slice(3);
  if (loc.startsWith('damaged:wh:')) return loc.slice(11);
  if (loc.startsWith('damaged:')) return loc.slice(8);
  return loc;
}

export function canAccessWarehouseLoc(
  loc: string | null | undefined,
  u: Pick<UserSession, 'roleKey' | 'branchId' | 'tenantId' | 'isIndependent' | 'allowedWarehouses'>,
): boolean {
  if (!loc) return true;
  if (loc.startsWith('cust:')) return true;
  const scopeIds = getUserWarehouseScopeIds(u);
  if (!scopeIds) return true;
  const whId = extractWarehouseIdFromLoc(loc);
  if (!whId) return true;
  return scopeIds.has(whId);
}

interface KvBucketPolicy {
  read: Array<[string, PermissionAction]>;
  write: Array<[string, PermissionAction]>;
}

const KV_BUCKET_POLICY: Record<string, KvBucketPolicy> = {
  expItems: {
    read: [['ORV-067', 'view'], ['ORV-068', 'view'], ['ORV-069', 'view'], ['ORV-060', 'view'], ['ORV-070', 'view']],
    write: [['ORV-069', 'edit'], ['ORV-069', 'add'], ['ORV-069', 'delete']],
  },
  stockReasons: {
    read: [['ORV-048', 'view'], ['ORV-050', 'view'], ['ORV-052', 'view'], ['ORV-055', 'view']],
    write: [['ORV-050', 'edit'], ['ORV-055', 'edit'], ['ORV-048', 'edit']],
  },
  stocktakes: {
    read: [['ORV-052', 'view'], ['ORV-053', 'view'], ['ORV-054', 'view'], ['ORV-055', 'view'], ['ORV-056', 'view'], ['ORV-057', 'view']],
    write: [['ORV-053', 'add'], ['ORV-054', 'add'], ['ORV-055', 'add'], ['ORV-055', 'edit'], ['ORV-056', 'approve']],
  },
  customerGroups: {
    read: [['ORV-022', 'view'], ['ORV-028', 'view']],
    write: [['ORV-028', 'edit'], ['ORV-028', 'add']],
  },
  docNumbering: {
    read: [['ORV-114', 'view']],
    write: [['ORV-114', 'edit']],
  },
  posSettings: {
    read: [['ORV-115', 'view'], ['ORV-130', 'view']],
    write: [['ORV-115', 'edit'], ['ORV-110', 'edit']],
  },
  digitalWallets: {
    read: [['ORV-143', 'view'], ['ORV-071', 'view'], ['ORV-110', 'view'], ['ORV-130', 'view'], ['ORV-013', 'view']],
    write: [['ORV-143', 'edit'], ['ORV-143', 'add'], ['ORV-071', 'edit'], ['ORV-110', 'edit']],
  },
};

export function validateKvBucketAccess(
  bucket: string,
  mode: 'read' | 'write',
  perms: PermissionMap,
): { ok: true } | { ok: false; status: number; error: string } {
  const policy = KV_BUCKET_POLICY[bucket];
  if (!policy) {
    return { ok: false, status: 400, error: `مساحة التخزين (${bucket}) غير مدعومة.` };
  }
  const checks = mode === 'read' ? policy.read : policy.write;
  const allowed = checks.some(([screen, act]) => canPerm(perms, screen, act));
  if (!allowed) {
    return { ok: false, status: 403, error: `لا تملك صلاحية (${mode === 'read' ? 'عرض' : 'تعديل'}) على ${bucket}.` };
  }
  return { ok: true };
}

export type ApiKeyRoleScope = 'sales' | 'inventory' | 'readonly_reports' | 'accounting_read';

export const ALLOWED_API_KEY_ROLE_SCOPES: ReadonlyArray<ApiKeyRoleScope> = [
  'sales',
  'inventory',
  'readonly_reports',
  'accounting_read',
];

export interface ApiKeyMetaRecord {
  keyId: string;
  tenantId: string;
  createdByUserId: string;
  roleScope: ApiKeyRoleScope;
  createdAt: string;
}

export function parseApiKeyRoleScope(raw: unknown): ApiKeyRoleScope {
  const normalized = String(raw || '').trim().toLowerCase();
  if (
    normalized === 'sales' ||
    normalized === 'inventory' ||
    normalized === 'readonly_reports' ||
    normalized === 'accounting_read'
  ) {
    return normalized;
  }
  return 'sales';
}

export function readApiKeyMeta(keyId: string, tenantId: string): ApiKeyMetaRecord | null {
  try {
    const row = db
      .prepare('SELECT val_json FROM kv WHERE id = ? AND tenant_id = ?')
      .get(`apikey_meta:${keyId}`, tenantId) as { val_json: string } | undefined;
    if (!row?.val_json) return null;
    const parsed = JSON.parse(row.val_json) as Partial<ApiKeyMetaRecord>;
    if (
      !parsed ||
      parsed.keyId !== keyId ||
      parsed.tenantId !== tenantId ||
      typeof parsed.createdByUserId !== 'string' ||
      !parsed.createdByUserId.trim()
    ) {
      return null;
    }
    if (!ALLOWED_API_KEY_ROLE_SCOPES.includes(parsed.roleScope as ApiKeyRoleScope)) {
      return null;
    }
    return {
      keyId: parsed.keyId,
      tenantId: parsed.tenantId,
      createdByUserId: parsed.createdByUserId,
      roleScope: parsed.roleScope as ApiKeyRoleScope,
      createdAt: String(parsed.createdAt || ''),
    };
  } catch {
    return null;
  }
}

const API_SCOPE_DEFS: Record<
  ApiKeyRoleScope,
  { roleKey: Exclude<RoleKey, 'platform' | 'owner'>; readOnly: boolean; readScreens: string[]; writePerms: PermissionMap }
> = {
  sales: {
    roleKey: 'sales',
    readOnly: false,
    readScreens: [
      'ORV-007', 'ORV-012', 'ORV-016', 'ORV-022', 'ORV-024', 'ORV-025', 'ORV-027',
      'ORV-042', 'ORV-044', 'ORV-046', 'ORV-049', 'ORV-067',
      'ORV-106', 'ORV-109', 'ORV-142',
    ],
    writePerms: {
      'ORV-013': ['view', 'add', 'edit', 'post'],
      'ORV-014': ['view', 'add'],
      'ORV-015': ['view', 'add', 'post'],
      'ORV-019': ['view', 'add', 'edit'],
      'ORV-020': ['view', 'add', 'post'],
      'ORV-021': ['view', 'add', 'post'],
      'ORV-023': ['view', 'add', 'edit'],
      'ORV-026': ['view', 'add', 'post'],
      'ORV-068': ['view', 'add', 'post'],
      'ORV-106': ['view', 'add', 'edit'],
    },
  },
  inventory: {
    roleKey: 'stock',
    readOnly: false,
    readScreens: [
      'ORV-007', 'ORV-042', 'ORV-044', 'ORV-046', 'ORV-049', 'ORV-051', 'ORV-052',
      'ORV-102', 'ORV-142',
    ],
    writePerms: {
      'ORV-043': ['view', 'add', 'edit'],
      'ORV-048': ['view', 'add', 'post'],
      'ORV-050': ['view', 'add', 'post'],
      'ORV-052': ['view', 'add'],
      'ORV-053': ['view', 'add'],
      'ORV-054': ['view', 'add'],
      'ORV-055': ['view', 'add'],
    },
  },
  readonly_reports: {
    roleKey: 'sales',
    readOnly: true,
    readScreens: [
      'ORV-007', 'ORV-012', 'ORV-016', 'ORV-022', 'ORV-025', 'ORV-027',
      'ORV-042', 'ORV-044', 'ORV-049', 'ORV-070',
      'ORV-098', 'ORV-099', 'ORV-100', 'ORV-101', 'ORV-102', 'ORV-103', 'ORV-104', 'ORV-105',
    ],
    writePerms: {},
  },
  accounting_read: {
    roleKey: 'accountant',
    readOnly: true,
    readScreens: [
      'ORV-007',
      'ORV-087', 'ORV-090', 'ORV-091', 'ORV-092', 'ORV-093', 'ORV-094', 'ORV-095',
      'ORV-098', 'ORV-099', 'ORV-100', 'ORV-101', 'ORV-104', 'ORV-105',
    ],
    writePerms: {},
  },
};

const API_KEY_HARD_DENY_SCREENS = new Set<string>(['ORV-084', 'ORV-133', 'ORV-138', 'ORV-139', 'ORV-140']);

export function isDemoModeEnabled(): boolean {
  return String(process.env.ORVEX_DEMO_MODE || 'false').trim().toLowerCase() === 'true';
}

export function buildApiKeySession(rawKey: string): { user: UserSession; scopes: Set<string>; roleScope: ApiKeyRoleScope } | null {
  if (!rawKey || !rawKey.startsWith('orvex_live_')) return null;

  const row = db
    .prepare('SELECT id, tenant_id, name, scopes, active FROM apikeys WHERE key_hash = ? AND active = 1')
    .get(hashToken(rawKey)) as
    | { id: string; tenant_id: string; name: string; scopes: string; active: number }
    | undefined;
  if (!row) return null;

  const tenant = db.prepare('SELECT id, is_demo FROM tenants WHERE id = ?').get(row.tenant_id) as
    | { id: string; is_demo: number }
    | undefined;
  if (!tenant) return null;
  if (tenant.is_demo && !isDemoModeEnabled()) return null;

  // Fail closed if metadata binding is missing, mismatched, or creator is inactive / not tenant owner
  const meta = readApiKeyMeta(row.id, row.tenant_id);
  if (!meta) return null;

  const creator = db
    .prepare('SELECT id, tenant_id, role_id, role_key, perms_json, active FROM users WHERE id = ? AND tenant_id = ? AND active = 1')
    .get(meta.createdByUserId, row.tenant_id) as
    | { id: string; tenant_id: string; role_id: string; role_key: RoleKey; perms_json?: string | null; active: number }
    | undefined;
  if (!creator || creator.role_key === 'platform' || creator.role_key !== 'owner') {
    return null;
  }

  const creatorRole = db
    .prepare('SELECT perms_json FROM roles WHERE id = ? AND tenant_id = ?')
    .get(creator.role_id, row.tenant_id) as { perms_json: string } | undefined;
  const { perms: creatorPerms } = resolveEffectivePerms(creator.role_key, creatorRole?.perms_json, creator.perms_json);

  const scopeDef = API_SCOPE_DEFS[meta.roleScope];
  const rawScopes = new Set(
    String(row.scopes || 'read')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s === 'read' || s === 'write'),
  );
  const effectiveScopes = new Set<string>(['read']);
  if (!scopeDef.readOnly && rawScopes.has('write')) {
    effectiveScopes.add('write');
  }

  // Strictly intersect scope permissions with creator's live DB permissions and hard denylists
  const perms: PermissionMap = {};
  const addAllowed = (screenCode: string, actions: PermissionAction[]) => {
    if (isOwnerOnlyScreen(screenCode) || isDeveloperOnlyScreen(screenCode) || API_KEY_HARD_DENY_SCREENS.has(screenCode)) {
      return;
    }
    const allowedActions = actions.filter((act) => canPerm(creatorPerms, screenCode, act));
    if (allowedActions.length === 0) return;
    const prev = (perms[screenCode] || []) as PermissionAction[];
    perms[screenCode] = Array.from(new Set([...prev, ...allowedActions])) as PermissionAction[];
  };

  for (const sc of scopeDef.readScreens) {
    addAllowed(sc, ['view', 'export']);
  }
  if (effectiveScopes.has('write')) {
    for (const [sc, acts] of Object.entries(scopeDef.writePerms)) {
      addAllowed(sc, (acts || []) as PermissionAction[]);
    }
  }

  return {
    scopes: effectiveScopes,
    roleScope: meta.roleScope,
    user: {
      id: `apikey:${row.id}`,
      tenantId: row.tenant_id,
      isDemo: Boolean(tenant.is_demo),
      hasCustomPerms: true,
      name: `API: ${row.name}`,
      email: `apikey+${row.id.slice(0, 8)}@orvex.local`,
      phone: '',
      roleId: `${row.tenant_id}:${scopeDef.roleKey}`,
      roleKey: scopeDef.roleKey,
      roleName: `مفتاح ربط (${row.name})`,
      branchId: null,
      repId: null,
      perms,
    },
  };
}

export type AuthSourceResult =
  | { kind: 'none' }
  | { kind: 'conflict'; error: string }
  | { kind: 'api_key'; apiKey: string }
  | { kind: 'session'; sessionToken: string; viaCookie: boolean };

/**
 * Centralized authentication source detector.
 * Rejects any conflicting or dual-auth request with 'conflict' (HTTP 403)
 * without silently choosing or falling back to another source.
 */
export function detectAndValidateAuthSources(
  headers: Record<string, string | string[] | undefined>,
  cookieSidRaw: string | undefined,
  options: { allowMismatchedSessionOnPublicAuth?: boolean } = {},
): AuthSourceResult {
  const rawXApiKey = headers['x-api-key'];
  const rawAuth = headers.authorization;

  if (Array.isArray(rawXApiKey)) {
    return { kind: 'conflict', error: 'تعدد ترويسات X-API-Key غير مسموح.' };
  }
  if (Array.isArray(rawAuth)) {
    return { kind: 'conflict', error: 'تعدد ترويسات Authorization غير مسموح.' };
  }

  const hasXApiKeyHeader = rawXApiKey !== undefined;
  const xApiKey = typeof rawXApiKey === 'string' ? rawXApiKey.trim() : '';

  const hasAuthHeader = rawAuth !== undefined && String(rawAuth).trim().length > 0;
  const authTrimmed = typeof rawAuth === 'string' ? rawAuth.trim() : '';
  const isBearer = authTrimmed.toLowerCase().startsWith('bearer ');
  const bearerValue = isBearer ? authTrimmed.slice(7).trim() : '';
  const bearerIsApiKey = isBearer && bearerValue.startsWith('orvex_live_');

  const cookieSid = typeof cookieSidRaw === 'string' ? cookieSidRaw.trim() : '';
  const hasCookieSid = cookieSid.length > 0;

  const hasAnyApiKey = hasXApiKeyHeader || bearerIsApiKey;

  if (hasAnyApiKey) {
    // Reject empty/malformed X-API-Key header combined with anything or alone if conflicting
    if (hasXApiKeyHeader && !xApiKey) {
      return { kind: 'conflict', error: 'ترويسة X-API-Key فارغة أو غير صالحة.' };
    }
    // Reject X-API-Key combined with ANY Authorization header (platform token, user token, another key, or invalid header)
    if (hasXApiKeyHeader && hasAuthHeader) {
      return { kind: 'conflict', error: 'لا يُسمح بالجمع بين ترويسة Authorization ومفتاح API في نفس الطلب.' };
    }
    // Reject ANY API key combined with a session cookie (platform, owner, worker, or stale cookie)
    if (hasCookieSid) {
      return { kind: 'conflict', error: 'لا يُسمح بالجمع بين جلسة متصفح (Cookie) ومفتاح API في نفس الطلب.' };
    }
    return { kind: 'api_key', apiKey: hasXApiKeyHeader ? xApiKey : bearerValue };
  }

  // No API key present — check Authorization vs Cookie session sources
  if (hasAuthHeader && !isBearer) {
    return { kind: 'conflict', error: 'صيغة ترويسة Authorization غير صالحة.' };
  }
  if (isBearer && !bearerValue) {
    return { kind: 'conflict', error: 'رمز Bearer فارغ أو غير صالح.' };
  }

  if (isBearer && hasCookieSid && bearerValue !== cookieSid) {
    if (options.allowMismatchedSessionOnPublicAuth) {
      return { kind: 'none' };
    }
    return { kind: 'conflict', error: 'لا يُسمح بالجمع بين رمزي مصادقة مختلفين (Bearer وCookie) في نفس الطلب.' };
  }

  if (isBearer) {
    return { kind: 'session', sessionToken: bearerValue, viaCookie: false };
  }
  if (hasCookieSid) {
    return { kind: 'session', sessionToken: cookieSid, viaCookie: true };
  }
  return { kind: 'none' };
}

export interface ApiKeyAllowedRouteRule {
  method: string;
  pattern: RegExp;
  label: string;
}

/**
 * Central deny-by-default allowlist for API keys (X-API-Key / Bearer orvex_live_).
 * Any route NOT matching an entry here MUST be rejected with HTTP 403.
 */
export const API_KEY_ALLOWED_ROUTES: ReadonlyArray<ApiKeyAllowedRouteRule> = [
  { method: 'GET', pattern: /^\/auth\/me$/, label: 'GET /api/auth/me' },
  { method: 'GET', pattern: /^\/docs$/, label: 'GET /api/docs' },
  { method: 'POST', pattern: /^\/docs\/post$/, label: 'POST /api/docs/post' },
  { method: 'POST', pattern: /^\/docs\/draft$/, label: 'POST /api/docs/draft' },
  { method: 'PUT', pattern: /^\/docs\/(?!post$|draft$)[^/]+$/, label: 'PUT /api/docs/:id' },
  { method: 'GET', pattern: /^\/parties$/, label: 'GET /api/parties' },
  { method: 'POST', pattern: /^\/parties$/, label: 'POST /api/parties' },
  { method: 'GET', pattern: /^\/parties\/[^/]+\/statement$/, label: 'GET /api/parties/:id/statement' },
  { method: 'GET', pattern: /^\/inventory\/items$/, label: 'GET /api/inventory/items' },
  { method: 'POST', pattern: /^\/inventory\/items$/, label: 'POST /api/inventory/items' },
  { method: 'GET', pattern: /^\/inventory\/moves$/, label: 'GET /api/inventory/moves' },
  { method: 'GET', pattern: /^\/accounting\/overview$/, label: 'GET /api/accounting/overview' },
  { method: 'GET', pattern: /^\/accounting\/bank-reconciliations$/, label: 'GET /api/accounting/bank-reconciliations' },
  { method: 'GET', pattern: /^\/reports\/aging$/, label: 'GET /api/reports/aging' },
  { method: 'GET', pattern: /^\/custody\/summary$/, label: 'GET /api/custody/summary' },
  { method: 'GET', pattern: /^\/custody\/settlements$/, label: 'GET /api/custody/settlements' },
  { method: 'GET', pattern: /^\/custody\/statement\/[^/]+$/, label: 'GET /api/custody/statement/:repId' },
];

export function isApiKeyRouteAllowed(method: string, reqPath: string): boolean {
  const upperMethod = String(method || '').toUpperCase();
  const raw = String(reqPath || '');
  if (!raw || raw.includes('\0') || raw.includes('\\') || raw.includes('..') || /%2f|%5c|%2e/i.test(raw)) {
    return false;
  }
  const normalized = raw.length > 1 ? raw.replace(/\/+$/, '') : raw;
  return API_KEY_ALLOWED_ROUTES.some((rule) => rule.method === upperMethod && rule.pattern.test(normalized));
}

export function getAllowedOrigin(origin: string | undefined): string | null {
  if (!origin) return null;
  const normalized = origin.trim();
  const staticAllowed = new Set<string>([
    'capacitor://localhost',
    'ionic://localhost',
    'http://localhost',
    'https://localhost',
    'http://localhost:3000',
    'http://localhost:5173',
    'http://127.0.0.1:3000',
  ]);
  if (staticAllowed.has(normalized)) return normalized;

  if (process.env.APP_URL) {
    try {
      const appOrigin = new URL(process.env.APP_URL).origin;
      if (normalized === appOrigin) return normalized;
    } catch {
      // ignore invalid APP_URL
    }
  }
  if (process.env.ALLOWED_ORIGINS) {
    const list = process.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
    if (list.includes(normalized)) return normalized;
  }
  return null;
}

export const DOC_POST_PERM_MAP: Record<string, [string, PermissionAction]> = {
  sale: ['ORV-013', 'post'],
  pos: ['ORV-130', 'post'],
  quote: ['ORV-019', 'add'],
  order: ['ORV-041', 'add'],
  purchase: ['ORV-037', 'post'],
  purchase_receipt: ['ORV-038', 'post'],
  load: ['ORV-062', 'post'],
  receipt: ['ORV-026', 'post'],
  payment: ['ORV-034', 'post'],
  transfer: ['ORV-074', 'post'],
  expense: ['ORV-068', 'post'],
  custody_reinforce: ['ORV-059', 'post'],
  custody_deliver: ['ORV-061', 'post'],
  sale_return: ['ORV-021', 'post'],
  purchase_return: ['ORV-039', 'post'],
  stock_transfer: ['ORV-048', 'post'],
  isolate: ['ORV-050', 'post'],
  stocktake: ['ORV-056', 'approve'],
  payroll: ['ORV-084', 'post'],
  loan: ['ORV-084', 'post'],
  asset_buy: ['ORV-126', 'post'],
  depreciation: ['ORV-127', 'post'],
  asset_disposal: ['ORV-128', 'post'],
  installment_payment: ['ORV-122', 'post'],
  shift_close: ['ORV-131', 'post'],
  opening_stock: ['ORV-043', 'add'],
  manual_journal: ['ORV-089', 'post'],
  period_close: ['ORV-097', 'approve'],
};

export function canViewEmployeePayroll(u: Pick<UserSession, 'roleKey' | 'perms'>): boolean {
  return u.roleKey === 'owner' || canPerm(u.perms, 'ORV-084', 'view');
}

export function stripEmployeePayrollFields<T extends Record<string, unknown>>(
  emp: T,
  canViewPayroll: boolean,
): T {
  if (canViewPayroll) return emp;
  const { salary: _s, allowance: _a, ...safe } = emp;
  return safe as T;
}

export function canUserViewCost(u: Pick<UserSession, 'roleKey' | 'perms'>): boolean {
  return (
    u.roleKey === 'owner' ||
    canPerm(u.perms, 'ORV-036', 'view') ||
    canPerm(u.perms, 'ORV-037', 'add') ||
    canPerm(u.perms, 'ORV-046', 'view') ||
    canPerm(u.perms, 'ORV-087', 'view') ||
    canPerm(u.perms, 'ORV-093', 'view') ||
    canPerm(u.perms, 'ORV-098', 'view')
  );
}

export function canUserViewStockValue(u: Pick<UserSession, 'roleKey' | 'perms'>): boolean {
  return (
    u.roleKey === 'owner' ||
    canPerm(u.perms, 'ORV-036', 'view') ||
    canPerm(u.perms, 'ORV-046', 'view') ||
    canPerm(u.perms, 'ORV-051', 'view') ||
    canPerm(u.perms, 'ORV-087', 'view') ||
    canPerm(u.perms, 'ORV-093', 'view') ||
    canPerm(u.perms, 'ORV-098', 'view')
  );
}

interface LoginAttemptBucket {
  count: number;
  firstAt: number;
  lockedUntil: number;
}

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES_PER_ACCOUNT = 5;
const MAX_LOGIN_FAILURES_PER_IP = 40;
const loginAccountBuckets = new Map<string, LoginAttemptBucket>();
const loginIpBuckets = new Map<string, LoginAttemptBucket>();

function pruneExpiredBuckets(map: Map<string, LoginAttemptBucket>, now: number): void {
  if (map.size < 1000) return;
  for (const [k, v] of map.entries()) {
    if (v.lockedUntil <= now && now - v.firstAt > LOGIN_WINDOW_MS) {
      map.delete(k);
    }
  }
}

function getBucketRetryAfter(bucket: LoginAttemptBucket | undefined, now: number): number {
  if (!bucket || bucket.lockedUntil <= now) return 0;
  return Math.max(1, Math.ceil((bucket.lockedUntil - now) / 1000));
}

function bumpBucket(
  map: Map<string, LoginAttemptBucket>,
  key: string,
  maxFailures: number,
  now: number,
): void {
  pruneExpiredBuckets(map, now);
  const existing = map.get(key);
  if (!existing || (existing.lockedUntil <= now && now - existing.firstAt > LOGIN_WINDOW_MS)) {
    map.set(key, { count: 1, firstAt: now, lockedUntil: maxFailures <= 1 ? now + LOGIN_LOCK_MS : 0 });
    return;
  }
  const nextCount = existing.count + 1;
  map.set(key, {
    count: nextCount,
    firstAt: existing.firstAt,
    lockedUntil: nextCount >= maxFailures ? now + LOGIN_LOCK_MS : existing.lockedUntil,
  });
}

function normalizeLoginRateKeys(ip: string, identifier: string): { ipKey: string; acctKey: string } {
  const cleanIp = String(ip || 'unknown').trim() || 'unknown';
  const cleanId = String(identifier || '').trim().toLowerCase();
  return {
    ipKey: cleanIp,
    acctKey: `${cleanIp}::${cleanId}`,
  };
}

export function checkLoginRateLimit(
  ip: string,
  identifier: string,
  now = Date.now(),
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  const { ipKey, acctKey } = normalizeLoginRateKeys(ip, identifier);
  const acctRetry = getBucketRetryAfter(loginAccountBuckets.get(acctKey), now);
  const ipRetry = getBucketRetryAfter(loginIpBuckets.get(ipKey), now);
  const retry = Math.max(acctRetry, ipRetry);
  if (retry > 0) {
    return { allowed: false, retryAfterSeconds: retry };
  }
  return { allowed: true };
}

export function recordLoginFailure(ip: string, identifier: string, now = Date.now()): void {
  const { ipKey, acctKey } = normalizeLoginRateKeys(ip, identifier);
  bumpBucket(loginAccountBuckets, acctKey, MAX_LOGIN_FAILURES_PER_ACCOUNT, now);
  bumpBucket(loginIpBuckets, ipKey, MAX_LOGIN_FAILURES_PER_IP, now);
}

export function clearLoginFailures(ip: string, identifier: string): void {
  const { ipKey, acctKey } = normalizeLoginRateKeys(ip, identifier);
  loginAccountBuckets.delete(acctKey);
  loginIpBuckets.delete(ipKey);
}

// ==================== PASSWORD RESET RATE LIMITING & DELIVERY GATE ====================
const RESET_WINDOW_MS = 15 * 60 * 1000;
const RESET_LOCK_MS = 15 * 60 * 1000;
const MAX_RESET_REQUESTS_PER_EMAIL = 3;
const MAX_RESET_REQUESTS_PER_IP = 20;
const MAX_RESET_ATTEMPTS_PER_EMAIL = 5;
const MAX_RESET_ATTEMPTS_PER_IP = 30;

const resetRequestEmailBuckets = new Map<string, LoginAttemptBucket>();
const resetRequestIpBuckets = new Map<string, LoginAttemptBucket>();
const resetAttemptEmailBuckets = new Map<string, LoginAttemptBucket>();
const resetAttemptAcctBuckets = new Map<string, LoginAttemptBucket>();
const resetAttemptIpBuckets = new Map<string, LoginAttemptBucket>();

function bumpResetBucket(
  map: Map<string, LoginAttemptBucket>,
  key: string,
  maxEvents: number,
  now: number,
): void {
  if (map.size >= 1000) {
    for (const [k, v] of map.entries()) {
      if (v.lockedUntil <= now && now - v.firstAt > RESET_WINDOW_MS) {
        map.delete(k);
      }
    }
  }
  const existing = map.get(key);
  if (!existing || (existing.lockedUntil <= now && now - existing.firstAt > RESET_WINDOW_MS)) {
    map.set(key, { count: 1, firstAt: now, lockedUntil: maxEvents <= 1 ? now + RESET_LOCK_MS : 0 });
    return;
  }
  const nextCount = existing.count + 1;
  map.set(key, {
    count: nextCount,
    firstAt: existing.firstAt,
    lockedUntil: nextCount >= maxEvents ? now + RESET_LOCK_MS : existing.lockedUntil,
  });
}

export function isPasswordResetDeliveryAvailable(): boolean {
  // No email or SMS delivery provider is configured yet; keep password reset disabled.
  return false;
}

export function checkPasswordResetRequestLimit(
  ip: string,
  email: string,
  now = Date.now(),
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  const { ipKey } = normalizeLoginRateKeys(ip, email);
  const cleanEmail = String(email || '').trim().toLowerCase();
  const emailRetry = cleanEmail ? getBucketRetryAfter(resetRequestEmailBuckets.get(cleanEmail), now) : 0;
  const ipRetry = getBucketRetryAfter(resetRequestIpBuckets.get(ipKey), now);
  const retry = Math.max(emailRetry, ipRetry);
  if (retry > 0) {
    return { allowed: false, retryAfterSeconds: retry };
  }
  return { allowed: true };
}

export function recordPasswordResetRequest(ip: string, email: string, now = Date.now()): void {
  const { ipKey } = normalizeLoginRateKeys(ip, email);
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail) {
    bumpResetBucket(resetRequestEmailBuckets, cleanEmail, MAX_RESET_REQUESTS_PER_EMAIL, now);
  }
  bumpResetBucket(resetRequestIpBuckets, ipKey, MAX_RESET_REQUESTS_PER_IP, now);
}

export function checkPasswordResetAttemptLimit(
  ip: string,
  email: string,
  now = Date.now(),
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  const { ipKey, acctKey } = normalizeLoginRateKeys(ip, email);
  const cleanEmail = String(email || '').trim().toLowerCase();
  const emailRetry = cleanEmail ? getBucketRetryAfter(resetAttemptEmailBuckets.get(cleanEmail), now) : 0;
  const acctRetry = cleanEmail ? getBucketRetryAfter(resetAttemptAcctBuckets.get(acctKey), now) : 0;
  const ipRetry = getBucketRetryAfter(resetAttemptIpBuckets.get(ipKey), now);
  const retry = Math.max(emailRetry, acctRetry, ipRetry);
  if (retry > 0) {
    return { allowed: false, retryAfterSeconds: retry };
  }
  return { allowed: true };
}

export function recordPasswordResetFailure(ip: string, email: string, now = Date.now()): void {
  const { ipKey, acctKey } = normalizeLoginRateKeys(ip, email);
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail) {
    bumpResetBucket(resetAttemptEmailBuckets, cleanEmail, MAX_RESET_ATTEMPTS_PER_EMAIL, now);
    bumpResetBucket(resetAttemptAcctBuckets, acctKey, MAX_RESET_ATTEMPTS_PER_EMAIL, now);
  }
  bumpResetBucket(resetAttemptIpBuckets, ipKey, MAX_RESET_ATTEMPTS_PER_IP, now);
}

export function clearPasswordResetFailures(ip: string, email: string): void {
  const { ipKey, acctKey } = normalizeLoginRateKeys(ip, email);
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail) {
    resetAttemptEmailBuckets.delete(cleanEmail);
    resetAttemptAcctBuckets.delete(acctKey);
  }
  resetAttemptIpBuckets.delete(ipKey);
}

// ==================== SMART API RATE LIMITING (DDoS & Brute-Force Protection) ====================
interface ApiRateBucket {
  count: number;
  resetAt: number;
}
const apiIpBuckets = new Map<string, ApiRateBucket>();

function pruneApiBuckets(now: number): void {
  if (apiIpBuckets.size < 2000) return;
  for (const [ip, b] of apiIpBuckets.entries()) {
    if (b.resetAt <= now) {
      apiIpBuckets.delete(ip);
    }
  }
}

export function checkApiRateLimit(
  reqPath: string,
  ip: string,
  now = Date.now(),
): { allowed: boolean; retryAfterSeconds: number } {
  pruneApiBuckets(now);
  const cleanIp = String(ip || 'unknown').trim() || 'unknown';

  // 1) Health check is never blocked
  if (reqPath === '/api/health') {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  // 2) Offline sync & queue push have ultra-high capacity so batch synchronizations never fail
  const isSyncEndpoint =
    reqPath.startsWith('/api/sync') ||
    reqPath.startsWith('/api/docs/post') ||
    reqPath.startsWith('/api/docs/draft');
  const isAuthEndpoint =
    reqPath.startsWith('/api/auth/login') ||
    reqPath.startsWith('/api/auth/register') ||
    reqPath.startsWith('/api/auth/forgot-password') ||
    reqPath.startsWith('/api/auth/reset-password') ||
    reqPath.startsWith('/api/auth/2fa');

  const windowMs = isAuthEndpoint ? 5 * 60 * 1000 : 60 * 1000;
  const maxRequests = isSyncEndpoint ? 2000 : isAuthEndpoint ? 500 : 2000;
  const bucketKey = `${cleanIp}::${isAuthEndpoint ? 'auth' : isSyncEndpoint ? 'sync' : 'api'}`;

  const existing = apiIpBuckets.get(bucketKey);
  if (!existing || now >= existing.resetAt) {
    apiIpBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  existing.count++;
  if (existing.count > maxRequests) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, retryAfterSeconds };
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

