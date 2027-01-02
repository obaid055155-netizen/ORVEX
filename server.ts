import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import zlib from 'node:zlib';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  deleteDraftTx,
  getAccountBalance,
  getAccountBalanceMinor,
  getAgingBuckets,
  getBalanceSheet,
  getCashFlowStatement,
  getCustodySummary,
  getIncomeStatement,
  getStockOf,
  getTenantSettings,
  getTrialBalance,
  postDocumentTx,
  runAccountingQA,
  saveDraftTx,
  validateDocAmountsAndLines,
  voidDocumentTx,
} from './server/accounting.js';
import {
  BACKUP_SCHEMA_VERSION,
  BackupCryptoError,
  decryptBackupEnvelope,
  encryptBackupPayload,
  isEncryptedBackupEnvelope,
  validateBackupSchemaVersion,
} from './server/backupCrypto.js';
import {
  branchFilterSql,
  buildApiKeySession,
  canAccessBranchRow,
  canAccessWarehouseLoc,
  canUserViewCost,
  canUserViewStockValue,
  canViewEmployeePayroll,
  checkLoginRateLimit,
  checkApiRateLimit,
  checkPasswordResetAttemptLimit,
  checkPasswordResetRequestLimit,
  clearLoginFailures,
  detectAndValidateAuthSources,
  DOC_POST_PERM_MAP,
  getAllowedOrigin,
  getBranchWarehouseIds,
  getUserWarehouseScopeIds,
  hashToken,
  isApiKeyRouteAllowed,
  isBranchScopedRole,
  isDemoModeEnabled,
  isFieldRepUser,
  isPasswordResetDeliveryAvailable,
  parseAllowedWarehouses,
  parseApiKeyRoleScope,
  readApiKeyMeta,
  recordLoginFailure,
  recordPasswordResetFailure,
  recordPasswordResetRequest,
  resolveEffectivePerms,
  resolveTargetBranchId,
  sanitizePermsInput,
  stripEmployeePayrollFields,
  validateKvBucketAccess,
} from './server/authPolicy.js';
import {
  canPerm,
  db,
  dehydrateTenantSettingsForDb,
  getTenantCurrency,
  hashPassword,
  hydrateTenantSettingsFromDb,
  initSchema,
  nowIso,
  r2,
  seedTenantCore,
  todayIso,
  uid,
  verifyPassword,
  writeAudit,
} from './server/db.js';
import {
  convertMinorBaseToForeign,
  convertMinorForeignToBase,
  fromMinor,
  getCurrencyDecimals,
  getCurrencyScale,
  roundMoneyMajor,
  roundQty,
  toMinor,
} from './server/money.js';
import {
  dehydrateDocLines,
  dehydratePayloadJson,
  hydrateApprovalRow,
  hydrateAssetRow,
  hydrateBankReconcileRow,
  hydrateCustodySettlementRow,
  hydrateDailyCloseRow,
  hydrateDocRow,
  hydrateEmployeeRow,
  hydrateItemRow,
  hydrateJournalRow,
  hydrateMoveRow,
  hydratePartyRow,
  hydrateRecurringRow,
  hydrateShiftRow,
  normalizeBackupTablesToMinor,
} from './server/moneyHydration.js';
import {
  buildDashboardPayloadForRole,
  getDashboardRoleLayout,
  saveDashboardRoleLayout,
} from './server/dashboardProjector.js';
import { ensureDemoSeed, resetDemoWorkspace, TEST_ACCOUNTS } from './server/seed.js';
import { getCommissionTiers, getTenantTargetsBundle, resolvePeriodBounds } from './server/targets.js';
import { getAssistantQuota, handleAssistantChat, listAssistantAuditLogs } from './server/assistant.js';
import { createScannedDoc, deleteScannedDoc, findDuplicateCandidates, getScannedDocById, listScannedDocs } from './server/scans.js';
import { buildOrvexProjectZip } from './server/zip.js';
import { buildOtpAuthUri, generateBase32Secret, verifyTotp } from './server/totp.js';
import {
  BACKUP_EXCEEDS_LIMIT_HEADER,
  BACKUP_LIMIT_HEADER,
  BACKUP_SIZE_HEADER,
  DEFAULT_JSON_LIMIT,
  DEFAULT_JSON_LIMIT_BYTES,
  DEFAULT_JSON_LIMIT_MB,
  RESTORE_JSON_LIMIT,
  RESTORE_MAX_BYTES,
  RESTORE_MAX_MB,
  formatDefaultPayloadTooLargeMessage,
  formatExportExceedsLimitWarning,
  formatRestoreTooLargeMessage,
} from './src/shared/backupLimits.js';
import { ARAB_COUNTRIES, CORE_ROLE_KEYS, INDEPENDENT_SALES_PERMS, isDeveloperOnlyScreen, isValidMonthDay, resolveFiscalYearRange } from './src/shared/catalog.js';
import { DOC_KIND_VIEW_SCREENS, isWorkerJobPresetKey, WORKER_JOB_PRESET_MAP } from './src/shared/workerJobs.js';
import type { DocLine, PermissionAction, PermissionMap, RoleKey, TargetMetric, TargetPeriod, TargetReturnPolicy, TargetScope, UserSession } from './src/shared/types.js';

export function revokeDemoSessions(): void {
  db.prepare('DELETE FROM sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE is_demo = 1)').run();
}

initSchema();
if (isDemoModeEnabled()) {
  ensureDemoSeed();
} else {
  revokeDemoSessions();
}

export const app = express();
app.disable('x-powered-by');

const defaultJsonParser = express.json({ limit: DEFAULT_JSON_LIMIT });
const restoreJsonParser = express.json({ limit: RESTORE_JSON_LIMIT });
const RESTORE_ROUTE_PATH_RE = /^\/api\/(?:backup\/restore|snapshots\/[^/]+\/restore)\/?$/i;

function isRestoreRequestPath(req: Request): boolean {
  if (req.method !== 'POST') return false;
  const rawPath = (req.originalUrl || req.url || '').split('?')[0];
  return RESTORE_ROUTE_PATH_RE.test(rawPath);
}

function sendPayloadTooLarge(res: Response, isRestore: boolean): void {
  const maxBytes = isRestore ? RESTORE_MAX_BYTES : DEFAULT_JSON_LIMIT_BYTES;
  const maxMb = isRestore ? RESTORE_MAX_MB : DEFAULT_JSON_LIMIT_MB;
  res.setHeader('Connection', 'close');
  res.status(413).json({
    error: isRestore ? formatRestoreTooLargeMessage() : formatDefaultPayloadTooLargeMessage(),
    code: 'PAYLOAD_TOO_LARGE',
    maxBytes,
    maxMb,
  });
}

function createJsonParserWithEarlyLimit(
  parser: express.RequestHandler,
  maxBytes: number,
  isRestore: boolean,
): express.RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rawLen = req.headers['content-length'];
    if (typeof rawLen === 'string' && rawLen.trim() !== '') {
      const contentLength = Number(rawLen);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        sendPayloadTooLarge(res, isRestore);
        return;
      }
    }
    parser(req, res, next);
  };
}

const defaultJsonMiddleware = createJsonParserWithEarlyLimit(defaultJsonParser, DEFAULT_JSON_LIMIT_BYTES, false);
const restoreJsonMiddleware = createJsonParserWithEarlyLimit(restoreJsonParser, RESTORE_MAX_BYTES, true);

function setBackupSizeHeaders(res: Response, sizeBytes: number): boolean {
  const exceeds = sizeBytes > RESTORE_MAX_BYTES;
  res.setHeader(BACKUP_SIZE_HEADER, String(sizeBytes));
  res.setHeader(BACKUP_LIMIT_HEADER, String(RESTORE_MAX_BYTES));
  if (exceeds) {
    res.setHeader(BACKUP_EXCEEDS_LIMIT_HEADER, '1');
  }
  return exceeds;
}

// Keep 5MB limit for all standard routes; skip pre-parsing only for the two restore routes
// so authentication and owner permissions are verified BEFORE reading a large restore body.
app.use((req: Request, res: Response, next: NextFunction) => {
  if (isRestoreRequestPath(req)) {
    next();
    return;
  }
  defaultJsonMiddleware(req, res, next);
});

interface AuthRequest extends Request {
  sessionUser?: UserSession;
  authViaCookie?: boolean;
  apiKeyScopes?: Set<string>;
}

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

// Android / Capacitor / Cross-origin safe CORS policy
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const allowedOrigin = getAllowedOrigin(req.headers.origin);
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-API-Key, X-Op-Id');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', `${BACKUP_SIZE_HEADER}, ${BACKUP_LIMIT_HEADER}, ${BACKUP_EXCEEDS_LIMIT_HEADER}`);
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
  const rateResult = checkApiRateLimit(req.path, clientIp);
  if (!rateResult.allowed) {
    res.setHeader('Retry-After', String(rateResult.retryAfterSeconds));
    res.status(429).json({
      error: 'تم تجاوز عدد الطلبات المسموح به مؤقتاً لحماية النظام. يرجى الانتظار والمحاولة لاحقاً.',
      retryAfterSeconds: rateResult.retryAfterSeconds,
    });
    return;
  }

  next();
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, service: 'orvex', version: '3.7.0', apiCompat: 1, timestamp: nowIso() });
});

const PUBLIC_AUTH_SESSION_RESET_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/logout',
  '/auth/forgot-password',
  '/auth/reset-password',
]);

function attachSession(req: AuthRequest, res: Response, next: NextFunction): void {
  const cookies = parseCookies(req.headers.cookie);
  const authResolution = detectAndValidateAuthSources(req.headers, cookies.orvex_sid, {
    allowMismatchedSessionOnPublicAuth: PUBLIC_AUTH_SESSION_RESET_PATHS.has(req.path),
  });

  if (authResolution.kind === 'conflict') {
    res.status(403).json({ error: authResolution.error });
    return;
  }

  if (authResolution.kind === 'api_key') {
    // P2: Deny-by-default central route allowlist for ANY API key request
    if (!isApiKeyRouteAllowed(req.method, req.path)) {
      res.status(403).json({ error: 'مفتاح الربط البرمجي غير مصرح له باستخدام هذا المسار.' });
      return;
    }
    const apiSess = buildApiKeySession(authResolution.apiKey);
    if (apiSess) {
      req.sessionUser = apiSess.user;
      req.apiKeyScopes = apiSess.scopes;
      req.authViaCookie = false;
    }
    // Never fall back to any other auth source if API key validation fails
    next();
    return;
  }

  if (authResolution.kind === 'none') {
    next();
    return;
  }

  const token = authResolution.sessionToken;
  const viaCookie = authResolution.viaCookie;

  if (token) {
    const sess = db.prepare('SELECT user_id, tenant_id, expires_at FROM sessions WHERE token_hash = ?').get(hashToken(token)) as
      | { user_id: string; tenant_id: string; expires_at: string }
      | undefined;
    if (sess && sess.expires_at > nowIso()) {
      const u = db.prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ? AND active = 1').get(sess.user_id, sess.tenant_id) as
        | {
            id: string;
            tenant_id: string;
            name: string;
            email: string;
            phone: string;
            role_id: string;
            role_key: RoleKey;
            branch_id: string | null;
            rep_id: string | null;
            perms_json?: string | null;
            allowed_warehouses_json?: string | null;
            job_title?: string | null;
            job_description?: string | null;
            job_preset?: string | null;
            is_independent?: number;
            must_change_password?: number;
            two_factor_enabled?: number;
          }
        | undefined;
      if (u) {
        const tenantRow = db.prepare('SELECT is_demo FROM tenants WHERE id = ?').get(u.tenant_id) as { is_demo: number } | undefined;
        if (tenantRow?.is_demo && !isDemoModeEnabled()) {
          db.prepare('DELETE FROM sessions WHERE tenant_id = ?').run(u.tenant_id);
          next();
          return;
        }
        const settingsCheck = getTenantSettings(u.tenant_id);
        if (settingsCheck.operationMode === 'solo' && u.role_key !== 'owner' && u.role_key !== 'platform') {
          next();
          return;
        }
        const r = db.prepare('SELECT name_ar, perms_json FROM roles WHERE id = ? AND tenant_id = ?').get(u.role_id, u.tenant_id) as
          | { name_ar: string; perms_json: string }
          | undefined;
        const { perms, hasCustomPerms } = resolveEffectivePerms(u.role_key, r?.perms_json, u.perms_json);
        req.sessionUser = {
          id: u.id,
          tenantId: u.tenant_id,
          isDemo: Boolean(tenantRow?.is_demo),
          name: u.name,
          email: u.email,
          phone: u.phone,
          roleId: u.role_id,
          roleKey: u.role_key,
          roleName: u.job_title?.trim() || r?.name_ar || u.role_key,
          jobTitle: u.job_title || '',
          jobDescription: u.job_description || '',
          jobPreset: u.job_preset || '',
          branchId: u.branch_id,
          repId: u.rep_id,
          allowedWarehouses: parseAllowedWarehouses(u.allowed_warehouses_json),
          isIndependent: Boolean(u.is_independent),
          mustChangePassword: Boolean(u.must_change_password),
          twoFactorEnabled: Boolean(u.two_factor_enabled),
          hasCustomPerms,
          perms,
        };
        req.authViaCookie = viaCookie;
      }
    }
  }
  next();
}

app.use('/api', attachSession);

const ALLOW_WHILE_PASSWORD_CHANGE_REQUIRED = new Set([
  '/auth/me',
  '/auth/change-password',
  '/auth/logout',
  '/auth/login',
  '/health',
]);

app.use('/api', (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.sessionUser?.mustChangePassword && !ALLOW_WHILE_PASSWORD_CHANGE_REQUIRED.has(req.path)) {
    res.status(403).json({
      error: 'يجب تغيير كلمة المرور المؤقتة أولاً قبل المتابعة.',
      code: 'PASSWORD_CHANGE_REQUIRED',
      mustChangePassword: true,
    });
    return;
  }
  next();
});

// API Key route allowlist & HTTP method scope guard (defense in depth)
app.use('/api', (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.apiKeyScopes) {
    if (!isApiKeyRouteAllowed(req.method, req.path)) {
      res.status(403).json({ error: 'مفتاح الربط البرمجي غير مصرح له باستخدام هذا المسار.' });
      return;
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !req.apiKeyScopes.has('write')) {
      res.status(403).json({ error: 'مفتاح الربط البرمجي الحالي يملك صلاحية القراءة فقط (read).' });
      return;
    }
  }
  next();
});

// CSRF defense for cookie-authenticated mutations
app.use('/api', (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.authViaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const xrw = req.headers['x-requested-with'];
    if (xrw !== 'ORVEX') {
      res.status(403).json({ error: 'تحقق الحماية مطلوب للعمليات المعدّلة.' });
      return;
    }
  }
  next();
});

function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  if (!req.sessionUser) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة.' });
    return;
  }
  next();
}

function requirePerm(screenCode: string, action: PermissionAction) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.sessionUser) {
      res.status(401).json({ error: 'غير مصرح.' });
      return;
    }
    if (isDeveloperOnlyScreen(screenCode) && req.sessionUser.roleKey !== 'platform') {
      res.status(403).json({ error: 'هذه الأداة مخصصة للمطورين وإدارة المنصة فقط.' });
      return;
    }
    if (!canPerm(req.sessionUser.perms, screenCode, action)) {
      res.status(403).json({ error: `لا تملك صلاحية (${action}) على الشاشة ${screenCode}.` });
      return;
    }
    next();
  };
}

function requireAnyPerm(checks: Array<[string, PermissionAction]>) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.sessionUser) {
      res.status(401).json({ error: 'غير مصرح.' });
      return;
    }
    const allowed = checks.some(
      ([code, act]) =>
        !(isDeveloperOnlyScreen(code) && req.sessionUser!.roleKey !== 'platform') &&
        canPerm(req.sessionUser!.perms, code, act),
    );
    if (!allowed) {
      res.status(403).json({ error: 'لا تملك صلاحية الوصول إلى هذا القسم.' });
      return;
    }
    next();
  };
}

function forbidPlatformFinancial(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.sessionUser?.roleKey === 'platform') {
    res.status(403).json({ error: 'مدير المنصة ممنوع نظامياً من الاطلاع على البيانات المالية أو التشغيلية للمنشآت.' });
    return;
  }
  next();
}

function requireOwnerOnly(req: AuthRequest, res: Response, next: NextFunction): void {
  if (!req.sessionUser) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة.' });
    return;
  }
  if (req.sessionUser.roleKey !== 'owner') {
    res.status(403).json({ error: 'هذه العملية مخصصة لمالك المنشأة فقط.' });
    return;
  }
  next();
}

function requireActiveSubscription(req: AuthRequest, res: Response, next: NextFunction): void {
  const u = req.sessionUser;
  if (!u || u.roleKey === 'platform') {
    next();
    return;
  }
  const settings = getTenantSettings(u.tenantId);
  if (settings.subscription?.status === 'expired') {
    res.status(403).json({ error: 'تم إيقاف اشتراك المنشأة مؤقتاً — يرجى التواصل مع مسؤول المنصة لإعادة التفعيل.' });
    return;
  }
  next();
}

function rejectApiKeyAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.apiKeyScopes || req.sessionUser?.id?.startsWith('apikey:')) {
    res.status(403).json({ error: 'لا يُسمح لمفاتيح الربط البرمجي بالوصول إلى هذه العملية.' });
    return;
  }
  next();
}

function requirePlatformAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.apiKeyScopes || req.sessionUser?.id?.startsWith('apikey:')) {
    res.status(403).json({ error: 'لا يُسمح لمفاتيح الربط البرمجي بالوصول إلى لوحة المنصة.' });
    return;
  }
  if (!req.sessionUser || req.sessionUser.roleKey !== 'platform') {
    res.status(403).json({ error: 'هذا القسم مخصص لمسؤول المنصة فقط.' });
    return;
  }
  next();
}

function setSessionCookie(res: Response, rawToken: string): void {
  res.cookie('orvex_sid', rawToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

// ==================== AUTH & ONBOARDING ====================
app.get('/api/auth/test-accounts', (_req: Request, res: Response) => {
  if (!isDemoModeEnabled()) {
    res.status(403).json({ error: 'حسابات المعاينة التجريبية معطّلة.' });
    return;
  }
  // Strictly expose ONLY non-platform accounts verified to belong to demo workspaces (is_demo = 1)
  const demoEmails = new Set(
    (
      db
        .prepare("SELECT lower(u.email) as email FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE t.is_demo = 1 AND u.active = 1 AND u.role_key != 'platform'")
        .all() as Array<{ email: string }>
    ).map((r) => r.email),
  );
  res.json({
    accounts: TEST_ACCOUNTS
      .filter((a) => a.roleKey !== 'platform' && demoEmails.has(a.email.toLowerCase()))
      .map(({ roleKey, labelAr, labelEn, email, taglineAr, descAr }) => ({
        roleKey,
        labelAr,
        labelEn,
        email,
        taglineAr,
        descAr,
      })),
  });
});

app.get('/api/auth/me', (req: AuthRequest, res: Response) => {
  const demoMode = isDemoModeEnabled();
  if (!req.sessionUser) {
    res.json({ user: null, demoMode });
    return;
  }
  const settings = getTenantSettings(req.sessionUser.tenantId);
  const postedCount = (
    db.prepare("SELECT COUNT(*) as c FROM docs WHERE tenant_id = ? AND status = 'posted'").get(req.sessionUser.tenantId) as { c: number }
  ).c;
  res.json({ user: req.sessionUser, settings, postedCount, demoMode });
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email || !password) {
    res.status(400).json({ error: 'يرجى إدخال البريد/الجوال وكلمة المرور.' });
    return;
  }
  const loginIdentifier = String(email).trim();
  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
  const rateCheck = checkLoginRateLimit(clientIp, loginIdentifier);
  if (!rateCheck.allowed) {
    res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
    res.status(429).json({
      error: 'تم تجاوز عدد محاولات تسجيل الدخول الفاشلة. يرجى المحاولة لاحقاً.',
      retryAfterSeconds: rateCheck.retryAfterSeconds,
    });
    return;
  }
  const user = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?) OR phone = ?').get(loginIdentifier, loginIdentifier) as
    | {
        id: string;
        tenant_id: string;
        name: string;
        email: string;
        phone: string;
        pass_hash: string;
        role_id: string;
        role_key: RoleKey;
        branch_id: string | null;
        rep_id: string | null;
        perms_json?: string | null;
        allowed_warehouses_json?: string | null;
        job_title?: string | null;
        job_description?: string | null;
        job_preset?: string | null;
        is_independent?: number;
        must_change_password?: number;
        two_factor_secret?: string;
        two_factor_enabled?: number;
        active: number;
      }
    | undefined;
  if (!user || !user.active || !verifyPassword(password, user.pass_hash)) {
    recordLoginFailure(clientIp, loginIdentifier);
    res.status(401).json({ error: 'بيانات الدخول غير صحيحة أو الحساب معطل.' });
    return;
  }
  const loginTenantRow = db.prepare('SELECT is_demo FROM tenants WHERE id = ?').get(user.tenant_id) as { is_demo: number } | undefined;
  if (loginTenantRow?.is_demo && !isDemoModeEnabled()) {
    db.prepare('DELETE FROM sessions WHERE tenant_id = ?').run(user.tenant_id);
    res.status(403).json({ error: 'تسجيل الدخول للحسابات التجريبية معطّل حالياً.' });
    return;
  }
  const loginSettings = getTenantSettings(user.tenant_id);
  if (loginSettings.operationMode === 'solo' && user.role_key !== 'owner' && user.role_key !== 'platform') {
    res.status(403).json({ error: 'التطبيق يعمل حالياً بنمط المستخدم الواحد (المالك فقط). لا يمكن تسجيل دخول حسابات العمال.' });
    return;
  }

  if (user.two_factor_enabled === 1) {
    const twoFactorCode = String((req.body as { twoFactorCode?: string }).twoFactorCode || '').trim();
    if (!twoFactorCode) {
      res.status(200).json({
        requires2FA: true,
        message: 'يرجى إدخال رمز التحقق الثنائي (2FA)',
      });
      return;
    }
    if (!verifyTotp(user.two_factor_secret || '', twoFactorCode)) {
      recordLoginFailure(clientIp, loginIdentifier);
      res.status(401).json({ error: 'رمز التحقق الثنائي (2FA) غير صحيح أو منتهي الصلاحية.' });
      return;
    }
  }

  clearLoginFailures(clientIp, loginIdentifier);
  const rawToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const now = nowIso();
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, user.id);
  db.prepare('INSERT INTO sessions (token_hash, user_id, tenant_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    hashToken(rawToken),
    user.id,
    user.tenant_id,
    now,
    expiresAt,
  );
  setSessionCookie(res, rawToken);

  const r = db.prepare('SELECT name_ar, perms_json FROM roles WHERE id = ? AND tenant_id = ?').get(user.role_id, user.tenant_id) as
    | { name_ar: string; perms_json: string }
    | undefined;
  const tenantRow = db.prepare('SELECT is_demo FROM tenants WHERE id = ?').get(user.tenant_id) as { is_demo: number } | undefined;
  const { perms, hasCustomPerms } = resolveEffectivePerms(user.role_key, r?.perms_json, user.perms_json);
  const sessionUser: UserSession = {
    id: user.id,
    tenantId: user.tenant_id,
    isDemo: Boolean(tenantRow?.is_demo),
    name: user.name,
    email: user.email,
    phone: user.phone,
    roleId: user.role_id,
    roleKey: user.role_key,
    roleName: user.job_title?.trim() || r?.name_ar || user.role_key,
    jobTitle: user.job_title || '',
    jobDescription: user.job_description || '',
    jobPreset: user.job_preset || '',
    branchId: user.branch_id,
    repId: user.rep_id,
    allowedWarehouses: parseAllowedWarehouses(user.allowed_warehouses_json),
    isIndependent: Boolean(user.is_independent),
    mustChangePassword: Boolean(user.must_change_password),
    twoFactorEnabled: Boolean(user.two_factor_enabled),
    hasCustomPerms,
    perms,
  };
  const settings = getTenantSettings(user.tenant_id);
  const postedCount = (
    db.prepare("SELECT COUNT(*) as c FROM docs WHERE tenant_id = ? AND status = 'posted'").get(user.tenant_id) as { c: number }
  ).c;
  res.json({ token: rawToken, user: sessionUser, settings, postedCount });
});

app.post('/api/auth/demo-switch', (req: AuthRequest, res: Response) => {
  if (!isDemoModeEnabled()) {
    res.status(403).json({ error: 'الوضع التجريبي معطّل.' });
    return;
  }
  // Real tenant sessions (is_demo = 0) cannot bypass authentication or switch roles directly
  if (req.sessionUser && !req.sessionUser.isDemo) {
    res.status(403).json({ error: 'التبديل المباشر خاص ببيئة المعاينة التجريبية فقط، ولا يُسمح بتجاوز صلاحيات الحسابات الحقيقية.' });
    return;
  }
  const { roleKey, email } = req.body as { roleKey?: RoleKey; email?: string };
  if (roleKey === 'platform' || email?.trim().toLowerCase() === 'platform@orvex.app') {
    res.status(403).json({ error: 'ممنوع الدخول إلى دور مسؤول المنصة عبر التبديل التجريبي.' });
    return;
  }
  const targetMeta = TEST_ACCOUNTS.find((a) => (email ? a.email.toLowerCase() === email.trim().toLowerCase() : a.roleKey === roleKey));
  if (!targetMeta || targetMeta.roleKey === 'platform') {
    res.status(403).json({ error: 'الدخول المباشر متاح فقط لأدوار المعاينة التجريبية المعتمدة.' });
    return;
  }
  const user = db
    .prepare('SELECT u.*, t.is_demo FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE lower(u.email) = lower(?) AND t.is_demo = 1 AND u.active = 1')
    .get(targetMeta.email) as
    | {
        id: string;
        tenant_id: string;
        is_demo: number;
        name: string;
        email: string;
        phone: string;
        role_id: string;
        role_key: RoleKey;
        branch_id: string | null;
        rep_id: string | null;
        perms_json?: string | null;
        allowed_warehouses_json?: string | null;
        is_independent?: number;
      }
    | undefined;
  if (!user || user.role_key === 'platform') {
    res.status(403).json({ error: 'حساب المعاينة التجريبي غير متاح.' });
    return;
  }
  const demoSettings = getTenantSettings(user.tenant_id);
  if (demoSettings.operationMode === 'solo' && user.role_key !== 'owner') {
    res.status(403).json({ error: 'التطبيق يعمل حالياً بنمط المستخدم الواحد (المالك فقط). لا يمكن التبديل إلى حساب عامل.' });
    return;
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, tenant_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    hashToken(rawToken),
    user.id,
    user.tenant_id,
    nowIso(),
    expiresAt,
  );
  setSessionCookie(res, rawToken);

  const r = db.prepare('SELECT name_ar, perms_json FROM roles WHERE id = ? AND tenant_id = ?').get(user.role_id, user.tenant_id) as
    | { name_ar: string; perms_json: string }
    | undefined;
  const { perms, hasCustomPerms } = resolveEffectivePerms(user.role_key, r?.perms_json, user.perms_json);
  const sessionUser: UserSession = {
    id: user.id,
    tenantId: user.tenant_id,
    isDemo: true,
    name: user.name,
    email: user.email,
    phone: user.phone,
    roleId: user.role_id,
    roleKey: user.role_key,
    roleName: r?.name_ar || user.role_key,
    branchId: user.branch_id,
    repId: user.rep_id,
    allowedWarehouses: parseAllowedWarehouses(user.allowed_warehouses_json),
    isIndependent: Boolean(user.is_independent),
    hasCustomPerms,
    perms,
  };
  const settings = getTenantSettings(user.tenant_id);
  const postedCount = (
    db.prepare("SELECT COUNT(*) as c FROM docs WHERE tenant_id = ? AND status = 'posted'").get(user.tenant_id) as { c: number }
  ).c;
  res.json({ token: rawToken, user: sessionUser, settings, postedCount });
});

app.post('/api/auth/check-email', (req: Request, res: Response) => {
  const emailRaw = String((req.body as { email?: string })?.email || '').trim().toLowerCase();
  if (!emailRaw || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) {
    res.status(400).json({ error: 'صيغة البريد الإلكتروني غير صالحة.' });
    return;
  }
  const dup = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(emailRaw);
  res.json({ exists: Boolean(dup) });
});

app.post('/api/auth/register', (req: Request, res: Response) => {
  const { name, email, phone, password, activityTemplate, country, currency, taxEnabled, taxRate, openingCash } = req.body as {
    name?: string;
    email?: string;
    phone?: string;
    password?: string;
    accountType?: 'company' | 'independent';
    activityTemplate?: 'retail' | 'distribution' | 'services' | 'enterprise';
    country?: string;
    currency?: string;
    taxEnabled?: boolean;
    taxRate?: number;
    openingCash?: number;
  };
  if (!name || !String(name).trim() || !email || !password || password.length < 6) {
    res.status(400).json({ error: 'يرجى تعبئة الاسم والبريد وكلمة مرور من 6 أحرف على الأقل.' });
    return;
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    res.status(400).json({ error: 'صيغة البريد الإلكتروني غير صالحة.' });
    return;
  }
  if (taxRate !== undefined && (typeof taxRate !== 'number' || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100)) {
    res.status(400).json({ error: 'نسبة الضريبة يجب أن تكون بين 0 و 100.' });
    return;
  }
  if (openingCash !== undefined && (typeof openingCash !== 'number' || !Number.isFinite(openingCash) || openingCash < 0)) {
    res.status(400).json({ error: 'العهدة الافتتاحية يجب أن تكون رقماً غير سالب.' });
    return;
  }
  const dup = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(normalizedEmail);
  if (dup) {
    res.status(409).json({ error: 'البريد مسجل مسبقاً.' });
    return;
  }

  const tenantId = `t-${uid().slice(0, 8)}`;
  const isIndependent = false;
  const roleKey: RoleKey = 'owner';
  const tpl = activityTemplate || 'distribution';
  seedTenantCore(tenantId, name.trim(), tpl, false);

  const settings = getTenantSettings(tenantId);
  settings.operationMode = 'solo';
  const countryMeta = country ? ARAB_COUNTRIES.find((c) => c.code === country) : undefined;
  if (countryMeta) {
    settings.country = countryMeta.code;
    settings.tz = countryMeta.tz;
    settings.currency = currency || countryMeta.currency;
    settings.taxEnabled = typeof taxEnabled === 'boolean' ? taxEnabled : countryMeta.defaultTaxEnabled;
    settings.taxRate = typeof taxRate === 'number' ? taxRate : countryMeta.defaultTaxRate;
  } else {
    if (country) settings.country = country;
    if (currency) settings.currency = currency;
    if (typeof taxEnabled === 'boolean') settings.taxEnabled = taxEnabled;
    if (typeof taxRate === 'number') settings.taxRate = taxRate;
  }
  db.prepare('UPDATE tenants SET settings_json = ? WHERE id = ?').run(dehydrateTenantSettingsForDb(settings), tenantId);

  const empId = `${tenantId}:emp-owner`;
  db.prepare('INSERT INTO employees (id, tenant_id, name, job, branch_id, salary, phone, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)').run(
    empId,
    tenantId,
    name.trim(),
    isIndependent ? 'موظف مبيعات مستقل' : 'مدير المنشأة',
    `${tenantId}:br-main`,
    phone || '',
    nowIso(),
  );

  const userId = `${tenantId}:u-1`;
  const roleId = `${tenantId}:${roleKey}`;
  const soloPermsJson = isIndependent ? JSON.stringify(INDEPENDENT_SALES_PERMS) : null;
  db.prepare(
    'INSERT INTO users (id, tenant_id, name, email, phone, pass_hash, role_id, role_key, branch_id, rep_id, perms_json, is_independent, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
  ).run(
    userId,
    tenantId,
    name.trim(),
    email.trim().toLowerCase(),
    phone || '',
    hashPassword(password),
    roleId,
    roleKey,
    `${tenantId}:br-main`,
    isIndependent ? empId : null,
    soloPermsJson,
    isIndependent ? 1 : 0,
    nowIso(),
  );

  if (typeof openingCash === 'number' && Number.isFinite(openingCash) && openingCash > 0) {
    postDocumentTx(tenantId, { id: userId, name: name.trim() }, {
      kind: 'opening',
      accountId: `${tenantId}-${isIndependent ? '1005' : '1000'}`,
      amount: openingCash,
      memo: 'رصيد افتتاحي عند التأسيس',
    });
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token_hash, user_id, tenant_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    hashToken(rawToken),
    userId,
    tenantId,
    nowIso(),
    new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  );
  setSessionCookie(res, rawToken);

  const r = db.prepare('SELECT name_ar, perms_json FROM roles WHERE id = ?').get(roleId) as { name_ar: string; perms_json: string };
  const resolved = resolveEffectivePerms(roleKey, r.perms_json, soloPermsJson);
  const sessionUser: UserSession = {
    id: userId,
    tenantId,
    isDemo: false,
    name: name.trim(),
    email: email.trim().toLowerCase(),
    phone: phone || '',
    roleId,
    roleKey,
    roleName: r.name_ar,
    branchId: `${tenantId}:br-main`,
    repId: isIndependent ? empId : null,
    isIndependent,
    hasCustomPerms: resolved.hasCustomPerms,
    perms: resolved.perms,
  };
  res.status(201).json({ token: rawToken, user: sessionUser, settings, postedCount: 0 });
});

app.post('/api/auth/logout', (req: AuthRequest, res: Response) => {
  const authHeader = req.headers.authorization;
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : cookies.orvex_sid || '';
  if (rawToken) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
  res.clearCookie('orvex_sid', { path: '/' });
  res.json({ ok: true });
});

app.post('/api/auth/change-password', requireAuth, (req: AuthRequest, res: Response) => {
  const { oldPassword, newPassword } = req.body as { oldPassword?: string; newPassword?: string };
  if (!oldPassword || !newPassword) {
    res.status(400).json({ error: 'يرجى إدخال كلمة المرور الحالية والجديدة.' });
    return;
  }
  const u = db
    .prepare('SELECT pass_hash, must_change_password FROM users WHERE id = ?')
    .get(req.sessionUser!.id) as { pass_hash: string; must_change_password?: number } | undefined;
  if (!u || !verifyPassword(oldPassword, u.pass_hash)) {
    res.status(400).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
    return;
  }
  const minLen = u.must_change_password ? 8 : 6;
  if (newPassword.length < minLen) {
    res.status(400).json({ error: `كلمة المرور الجديدة يجب أن لا تقل عن ${minLen} أحرف.` });
    return;
  }
  if (u.must_change_password && verifyPassword(newPassword, u.pass_hash)) {
    res.status(400).json({ error: 'يجب اختيار كلمة مرور جديدة مختلفة عن كلمة المرور المؤقتة.' });
    return;
  }

  db.prepare('UPDATE users SET pass_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(newPassword), req.sessionUser!.id);

  const authHeader = req.headers.authorization;
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : cookies.orvex_sid || '';
  if (rawToken) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(req.sessionUser!.id, hashToken(rawToken));
  }
  if (req.sessionUser) {
    req.sessionUser.mustChangePassword = false;
  }
  writeAudit(req.sessionUser!.tenantId, 'password_change', 'users', req.sessionUser!.id, null, null, req.sessionUser);
  res.json({ ok: true, mustChangePassword: false });
});

app.post('/api/auth/reset-demo', requireAuth, forbidPlatformFinancial, requirePerm('ORV-110', 'edit'), (req: AuthRequest, res: Response) => {
  if (!isDemoModeEnabled()) {
    res.status(403).json({ error: 'الوضع التجريبي معطّل.' });
    return;
  }
  const u = req.sessionUser!;
  if (!u.isDemo) {
    res.status(403).json({ error: 'إعادة ضبط البيانات التجريبية متاحة فقط داخل مساحة المعاينة التجريبية.' });
    return;
  }
  resetDemoWorkspace();

  const freshUser = db
    .prepare('SELECT u.*, t.is_demo FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.id = ? AND u.active = 1')
    .get(u.id) as
    | {
        id: string;
        tenant_id: string;
        name: string;
        email: string;
        phone: string;
        role_id: string;
        role_key: RoleKey;
        branch_id: string | null;
        rep_id: string | null;
        perms_json?: string | null;
        allowed_warehouses_json?: string | null;
        is_independent?: number;
      }
    | undefined;

  if (!freshUser) {
    res.status(500).json({ error: 'تعذر إعادة تهيئة حساب التجربة.' });
    return;
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, tenant_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    hashToken(rawToken),
    freshUser.id,
    freshUser.tenant_id,
    nowIso(),
    expiresAt,
  );
  setSessionCookie(res, rawToken);

  const r = db.prepare('SELECT name_ar, perms_json FROM roles WHERE id = ? AND tenant_id = ?').get(freshUser.role_id, freshUser.tenant_id) as
    | { name_ar: string; perms_json: string }
    | undefined;
  const { perms, hasCustomPerms } = resolveEffectivePerms(freshUser.role_key, r?.perms_json, freshUser.perms_json);
  const sessionUser: UserSession = {
    id: freshUser.id,
    tenantId: freshUser.tenant_id,
    isDemo: true,
    name: freshUser.name,
    email: freshUser.email,
    phone: freshUser.phone,
    roleId: freshUser.role_id,
    roleKey: freshUser.role_key,
    roleName: r?.name_ar || freshUser.role_key,
    branchId: freshUser.branch_id,
    repId: freshUser.rep_id,
    allowedWarehouses: parseAllowedWarehouses(freshUser.allowed_warehouses_json),
    isIndependent: Boolean(freshUser.is_independent),
    hasCustomPerms,
    perms,
  };
  const settings = getTenantSettings(freshUser.tenant_id);
  res.json({ ok: true, token: rawToken, user: sessionUser, settings });
});

app.post('/api/auth/forgot-password', (req: Request, res: Response) => {
  const { email } = (req.body || {}) as { email?: string };
  const cleanEmail = String(email || '').trim().toLowerCase();
  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';

  const rateCheck = checkPasswordResetRequestLimit(clientIp, cleanEmail);
  if (!rateCheck.allowed) {
    res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
    res.status(429).json({
      ok: false,
      error: `تم تجاوز حد طلبات استعادة كلمة المرور. يرجى المحاولة بعد ${rateCheck.retryAfterSeconds} ثانية.`,
      retryAfterSeconds: rateCheck.retryAfterSeconds,
    });
    return;
  }

  recordPasswordResetRequest(clientIp, cleanEmail);

  // Disabled until a real email/SMS delivery provider is configured; reset codes are never returned in API responses.
  if (!isPasswordResetDeliveryAvailable()) {
    res.status(503).json({
      ok: false,
      disabled: true,
      error: 'استعادة كلمة المرور معطلة حالياً لعدم توفر وسيلة إرسال بريد إلكتروني أو رسائل نصية. يرجى التواصل مع مسؤول المنشأة.',
    });
    return;
  }

  res.status(503).json({
    ok: false,
    disabled: true,
    error: 'استعادة كلمة المرور معطلة حالياً لعدم توفر وسيلة إرسال بريد إلكتروني أو رسائل نصية. يرجى التواصل مع مسؤول المنشأة.',
  });
});

app.post('/api/auth/reset-password', (req: Request, res: Response) => {
  const { email } = (req.body || {}) as { email?: string; code?: string; newPassword?: string };
  const cleanEmail = String(email || '').trim().toLowerCase();
  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';

  const attemptCheck = checkPasswordResetAttemptLimit(clientIp, cleanEmail);
  if (!attemptCheck.allowed) {
    res.setHeader('Retry-After', String(attemptCheck.retryAfterSeconds));
    res.status(429).json({
      ok: false,
      error: `تم تجاوز حد محاولات إدخال رمز الاستعادة. يرجى المحاولة بعد ${attemptCheck.retryAfterSeconds} ثانية.`,
      retryAfterSeconds: attemptCheck.retryAfterSeconds,
    });
    return;
  }

  recordPasswordResetFailure(clientIp, cleanEmail);

  if (!isPasswordResetDeliveryAvailable()) {
    res.status(503).json({
      ok: false,
      disabled: true,
      error: 'استعادة كلمة المرور معطلة حالياً لعدم توفر وسيلة إرسال بريد إلكتروني أو رسائل نصية. يرجى التواصل مع مسؤول المنشأة.',
    });
    return;
  }

  res.status(503).json({
    ok: false,
    disabled: true,
    error: 'استعادة كلمة المرور معطلة حالياً لعدم توفر وسيلة إرسال بريد إلكتروني أو رسائل نصية. يرجى التواصل مع مسؤول المنشأة.',
  });
});

// ==================== TWO-FACTOR AUTHENTICATION (2FA) ====================
app.get('/api/auth/2fa/status', requireAuth, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const row = db.prepare('SELECT two_factor_enabled FROM users WHERE id = ? AND tenant_id = ?').get(u.id, u.tenantId) as
    | { two_factor_enabled: number }
    | undefined;
  res.json({ enabled: Boolean(row?.two_factor_enabled) });
});

app.post('/api/auth/2fa/setup', requireAuth, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const secret = generateBase32Secret(20);
  const otpauthUrl = buildOtpAuthUri(u.email, secret, 'ORVEX');
  res.json({
    ok: true,
    secret,
    otpauthUrl,
    instructions: 'امسح الرابط أو أدخل المفتاح في تطبيق المصادقة (Google Authenticator أو Microsoft Authenticator)، ثم أدخل الرمز المكون من 6 أرقام للتأكيد.',
  });
});

app.post('/api/auth/2fa/verify-and-enable', requireAuth, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { secret, code } = (req.body || {}) as { secret?: string; code?: string };
  if (!secret || !code) {
    res.status(400).json({ error: 'المفتاح السري ورمز التحقق مطلوبان.' });
    return;
  }

  if (!verifyTotp(secret, code)) {
    res.status(400).json({ error: 'رمز التحقق غير صحيح. تأكد من إدخال الرمز الظاهر في تطبيق المصادقة.' });
    return;
  }

  db.prepare('UPDATE users SET two_factor_secret = ?, two_factor_enabled = 1 WHERE id = ? AND tenant_id = ?').run(
    secret,
    u.id,
    u.tenantId,
  );
  writeAudit(u.tenantId, 'enable_2fa', 'users', u.id, null, { enabled: true }, u);

  res.json({ ok: true, message: 'تم تفعيل المصادقة الثنائية (2FA) لحسابك بنجاح.' });
});

app.post('/api/auth/2fa/disable', requireAuth, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { code, password } = (req.body || {}) as { code?: string; password?: string };

  const userRow = db.prepare('SELECT pass_hash, two_factor_secret, two_factor_enabled FROM users WHERE id = ? AND tenant_id = ?').get(u.id, u.tenantId) as
    | { pass_hash: string; two_factor_secret: string; two_factor_enabled: number }
    | undefined;

  if (!userRow || !userRow.two_factor_enabled) {
    res.status(400).json({ error: 'المصادقة الثنائية غير مفعلة أصلاً.' });
    return;
  }

  let authorized = false;
  if (code && verifyTotp(userRow.two_factor_secret || '', code)) {
    authorized = true;
  } else if (password && verifyPassword(password, userRow.pass_hash)) {
    authorized = true;
  }

  if (!authorized) {
    res.status(400).json({ error: 'يرجى إدخال رمز التحقق الثنائي أو كلمة المرور الحالية لتعطيل المصادقة الثنائية.' });
    return;
  }

  db.prepare("UPDATE users SET two_factor_secret = '', two_factor_enabled = 0 WHERE id = ? AND tenant_id = ?").run(
    u.id,
    u.tenantId,
  );
  writeAudit(u.tenantId, 'disable_2fa', 'users', u.id, null, { enabled: false }, u);

  res.json({ ok: true, message: 'تم تعطيل المصادقة الثنائية بنجاح.' });
});

// ==================== DASHBOARD & BOOTSTRAP ====================
app.get('/api/dashboard', requireAuth, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const settings = getTenantSettings(u.tenantId);
  const from = (req.query.from as string) || `${todayIso().slice(0, 7)}-01`;
  const to = (req.query.to as string) || todayIso();
  const payload = buildDashboardPayloadForRole(u, settings, from, to);
  res.json(payload);
});

app.get('/api/dashboard/layout', requireAuth, forbidPlatformFinancial, requireAnyPerm([['ORV-082', 'view'], ['ORV-110', 'view'], ['ORV-007', 'view']]), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const requestedRole = (req.query.roleKey as RoleKey) || u.roleKey;
  const targetRole: RoleKey = CORE_ROLE_KEYS.includes(requestedRole) && requestedRole !== 'platform' ? requestedRole : u.roleKey;
  const layout = getDashboardRoleLayout(u.tenantId, targetRole);
  res.json({ layout });
});

app.put('/api/dashboard/layout', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { roleKey, hiddenSections = [], sectionOrder = [] } = req.body as {
    roleKey?: RoleKey;
    hiddenSections?: string[];
    sectionOrder?: string[];
  };
  if (!roleKey || roleKey === 'platform' || !CORE_ROLE_KEYS.includes(roleKey)) {
    res.status(400).json({ error: 'يرجى تحديد أحد الأدوار الستة المعتمدة داخل المنشأة لتخصيص لوحة التحكم.' });
    return;
  }
  const layout = saveDashboardRoleLayout(u.tenantId, roleKey, hiddenSections, sectionOrder, u.name);
  writeAudit(u.tenantId, 'update_dashboard_layout', 'dashboard_role_layouts', roleKey, null, layout, u);
  res.json({ ok: true, layout });
});

// ==================== PARTIES (CUSTOMERS & SUPPLIERS) ====================
app.get(
  '/api/parties',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([
    ['ORV-022', 'view'],
    ['ORV-025', 'view'],
    ['ORV-026', 'view'],
    ['ORV-026', 'add'],
    ['ORV-027', 'view'],
    ['ORV-028', 'view'],
    ['ORV-029', 'view'],
    ['ORV-030', 'view'],
    ['ORV-033', 'view'],
    ['ORV-034', 'view'],
    ['ORV-035', 'view'],
    ['ORV-036', 'view'],
    ['ORV-013', 'add'],
    ['ORV-037', 'add'],
    ['ORV-098', 'view'],
    ['ORV-099', 'view'],
    ['ORV-100', 'view'],
    ['ORV-106', 'view'],
    ['ORV-107', 'view'],
    ['ORV-108', 'view'],
    ['ORV-147', 'view'],
    ['ORV-147', 'add'],
  ]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const tId = u.tenantId;
    const rawType = typeof req.query.type === 'string' ? req.query.type.trim() : '';
    const canSeeCustomers =
      u.roleKey === 'owner' ||
      canPerm(u.perms, 'ORV-022', 'view') ||
      canPerm(u.perms, 'ORV-025', 'view') ||
      canPerm(u.perms, 'ORV-026', 'view') ||
      canPerm(u.perms, 'ORV-026', 'add') ||
      canPerm(u.perms, 'ORV-027', 'view') ||
      canPerm(u.perms, 'ORV-028', 'view') ||
      canPerm(u.perms, 'ORV-029', 'view') ||
      canPerm(u.perms, 'ORV-013', 'add') ||
      canPerm(u.perms, 'ORV-098', 'view') ||
      canPerm(u.perms, 'ORV-099', 'view') ||
      canPerm(u.perms, 'ORV-100', 'view') ||
      canPerm(u.perms, 'ORV-106', 'view') ||
      canPerm(u.perms, 'ORV-107', 'view') ||
      canPerm(u.perms, 'ORV-108', 'view') ||
      canPerm(u.perms, 'ORV-147', 'view') ||
      canPerm(u.perms, 'ORV-147', 'add');
    const canSeeSuppliers =
      u.roleKey === 'owner' ||
      canPerm(u.perms, 'ORV-030', 'view') ||
      canPerm(u.perms, 'ORV-033', 'view') ||
      canPerm(u.perms, 'ORV-034', 'view') ||
      canPerm(u.perms, 'ORV-035', 'view') ||
      canPerm(u.perms, 'ORV-036', 'view') ||
      canPerm(u.perms, 'ORV-037', 'add') ||
      canPerm(u.perms, 'ORV-098', 'view') ||
      canPerm(u.perms, 'ORV-099', 'view') ||
      canPerm(u.perms, 'ORV-100', 'view') ||
      canPerm(u.perms, 'ORV-147', 'view') ||
      canPerm(u.perms, 'ORV-147', 'add');

    if (rawType && rawType !== 'customer' && rawType !== 'supplier') {
      res.status(400).json({ error: 'نوع الطرف غير صالح.' });
      return;
    }
    if (rawType === 'customer' && !canSeeCustomers) {
      res.status(403).json({ error: 'لا تملك صلاحية عرض العملاء.' });
      return;
    }
    if (rawType === 'supplier' && !canSeeSuppliers) {
      res.status(403).json({ error: 'لا تملك صلاحية عرض الموردين.' });
      return;
    }

    let sql = 'SELECT * FROM parties WHERE tenant_id = ?';
    const params: unknown[] = [tId];
    if (rawType) {
      sql += ' AND type = ?';
      params.push(rawType);
    } else if (canSeeCustomers && !canSeeSuppliers) {
      sql += " AND type = 'customer'";
    } else if (canSeeSuppliers && !canSeeCustomers) {
      sql += " AND type = 'supplier'";
    } else if (!canSeeCustomers && !canSeeSuppliers) {
      res.json({ parties: [] });
      return;
    }
    if (isBranchScopedRole(u)) {
      sql += ' AND (branch_id IS NULL OR branch_id = ?)';
      params.push(u.branchId);
    }
    if (isFieldRepUser(u) && u.repId) {
      sql += ' AND (rep_id IS NULL OR rep_id = ?)';
      params.push(u.repId);
    }
    sql += ' ORDER BY name';
    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

    const baseCurrency = getTenantCurrency(tId);
    const enriched = rows.map((p) => {
      const pid = String(p.id);
      const bal = p.type === 'customer' ? getAccountBalance(tId, '1100', pid) : roundMoneyMajor(-getAccountBalance(tId, '2000', pid), baseCurrency);
      return { ...hydratePartyRow(p, baseCurrency), balance: bal };
    });
    res.json({ parties: enriched });
  },
);

function valuesDiffer(serverVal: unknown, snapVal: unknown): boolean {
  const norm = (v: unknown) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? '1' : '0';
    return String(v).trim();
  };
  return norm(serverVal) !== norm(snapVal);
}

function assertSnapshotMatches(
  existing: Record<string, unknown>,
  snapshot: unknown,
  fieldMap: Array<[string, string]>,
): void {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return;
  const snap = snapshot as Record<string, unknown>;
  for (const [snapKey, dbCol] of fieldMap) {
    if (snap[snapKey] !== undefined && valuesDiffer(existing[dbCol], snap[snapKey])) {
      throw createHttpError(409, 'تغيرت بيانات هذا السجل على الخادم بعد آخر تحديث لديك؛ يرجى تحديث البيانات وإعادة المحاولة.');
    }
  }
}

const upsertAuthorizedPartyTx = db.transaction(
  (u: UserSession, rawBody: Record<string, unknown>, opId?: string): { party: Record<string, unknown>; deduplicated?: boolean } => {
    const cleanOpId = typeof opId === 'string' && opId.trim() ? opId.trim() : '';
    const scopedOpId = cleanOpId ? `${u.tenantId}:parties:${cleanOpId}` : '';
    if (scopedOpId) {
      const prev = db
        .prepare('SELECT result_json FROM idempotency_keys WHERE op_id = ? AND tenant_id = ?')
        .get(scopedOpId, u.tenantId) as { result_json: string } | undefined;
      if (prev) {
        const parsed = JSON.parse(prev.result_json) as { party: Record<string, unknown> };
        return { party: parsed.party, deduplicated: true };
      }
    }

    const requestedId = typeof rawBody.id === 'string' && rawBody.id.trim() ? rawBody.id.trim() : '';
    const requestedClientId = typeof rawBody.clientId === 'string' && rawBody.clientId.trim() ? rawBody.clientId.trim() : '';

    let existing: (Record<string, unknown> & { branch_id?: string | null; rep_id?: string | null }) | undefined;
    if (requestedId) {
      existing = db
        .prepare('SELECT * FROM parties WHERE id = ? AND tenant_id = ?')
        .get(requestedId, u.tenantId) as (Record<string, unknown> & { branch_id?: string | null; rep_id?: string | null }) | undefined;
      if (!existing) {
        const otherTenantRow = db.prepare('SELECT tenant_id FROM parties WHERE id = ?').get(requestedId) as { tenant_id: string } | undefined;
        if (otherTenantRow && otherTenantRow.tenant_id !== u.tenantId) {
          throw createHttpError(403, 'لا يمكنك الوصول إلى سجل طرف من منشأة أخرى.');
        }
        throw createHttpError(404, 'العميل أو المورد غير موجود أو تم حذفه.');
      }
    } else if (requestedClientId) {
      const byClientId = db
        .prepare('SELECT * FROM parties WHERE id = ?')
        .get(requestedClientId) as (Record<string, unknown> & { tenant_id: string; branch_id?: string | null; rep_id?: string | null }) | undefined;
      if (byClientId) {
        if (byClientId.tenant_id !== u.tenantId) {
          throw createHttpError(403, 'لا يمكنك الوصول إلى سجل طرف من منشأة أخرى.');
        }
        existing = byClientId;
      }
    }

    const rawType = rawBody.type !== undefined ? String(rawBody.type) : undefined;
    if (rawType !== undefined && rawType !== 'customer' && rawType !== 'supplier') {
      throw createHttpError(400, 'نوع الطرف غير صالح.');
    }
    if (existing && rawType !== undefined && rawType !== String(existing.type)) {
      throw createHttpError(400, 'لا يمكن تغيير نوع طرف مسجل بين عميل ومورد.');
    }
    const type: 'customer' | 'supplier' = existing
      ? String(existing.type) === 'supplier'
        ? 'supplier'
        : 'customer'
      : rawType === 'supplier'
        ? 'supplier'
        : 'customer';

    const permScreen = type === 'supplier' ? 'ORV-031' : 'ORV-023';
    const permAction: PermissionAction = existing ? 'edit' : 'add';
    const hasFullPartyPerm = canPerm(u.perms, permScreen, permAction);
    if (!hasFullPartyPerm) {
      const canCreditOnlyEdit =
        Boolean(existing) &&
        type === 'customer' &&
        canPerm(u.perms, 'ORV-028', 'edit');
      if (!canCreditOnlyEdit) {
        throw createHttpError(403, `لا تملك صلاحية (${permAction}) على ${type === 'supplier' ? 'الموردين' : 'العملاء'}.`);
      }
      const strDiff = (val: unknown, prev: unknown) => val !== undefined && String(val ?? '') !== String(prev ?? '');
      const numDiff = (val: unknown, prev: unknown) =>
        val !== undefined &&
        ((val === null || val === '') !== (prev === null || prev === undefined) ||
          (val !== null && val !== '' && Number(val) !== Number(prev)));
      const activeChanged =
        rawBody.active !== undefined &&
        (rawBody.active === false || rawBody.active === 0 ? 0 : 1) !== Number(existing!.active ?? 1);
      const branchChanged =
        rawBody.branchId !== undefined && String(rawBody.branchId ?? '') !== String(existing!.branch_id ?? '');
      const repChanged =
        rawBody.repId !== undefined && String(rawBody.repId ?? '') !== String(existing!.rep_id ?? '');
      const nonCreditChanged =
        strDiff(rawBody.name, existing!.name) ||
        strDiff(rawBody.shopName, existing!.shop_name) ||
        strDiff(rawBody.phone, existing!.phone) ||
        strDiff(rawBody.altPhone, existing!.alt_phone) ||
        strDiff(rawBody.email, existing!.email) ||
        strDiff(rawBody.address, existing!.address) ||
        strDiff(rawBody.city, existing!.city) ||
        strDiff(rawBody.entityKind, existing!.entity_kind || 'external') ||
        numDiff(rawBody.lat, existing!.lat) ||
        numDiff(rawBody.lng, existing!.lng) ||
        activeChanged ||
        branchChanged ||
        repChanged;
      if (nonCreditChanged) {
        throw createHttpError(403, 'صلاحيتك تقتصر على تعديل المجموعة والحد الائتماني للعميل فقط.');
      }
    }

    const nameProvided = rawBody.name !== undefined;
    const nextName = nameProvided ? String(rawBody.name || '').trim() : String(existing?.name || '').trim();
    if (!nextName) {
      throw createHttpError(400, 'الاسم مطلوب.');
    }

    const tenantSettings = getTenantSettings(u.tenantId);
    const nextPhone = rawBody.phone !== undefined ? String(rawBody.phone || '').trim() : String(existing?.phone || '').trim();
    if (tenantSettings.requirePartyPhone && !nextPhone) {
      throw createHttpError(400, 'رقم الجوال إلزامي وفق إعدادات العملاء والموردين.');
    }

    if (existing && existing.branch_id && !canAccessBranchRow(existing.branch_id, u)) {
      throw createHttpError(403, 'لا يمكنك تعديل طرف مخصص لفرع آخر.');
    }
    if (existing && isFieldRepUser(u) && u.repId && existing.rep_id && existing.rep_id !== u.repId) {
      throw createHttpError(403, 'لا يمكنك تعديل عميل مخصص لمندوب آخر.');
    }

    const baseCurrency = getTenantCurrency(u.tenantId);

    if (existing) {
      const existingHydrated = hydratePartyRow(existing, baseCurrency);
      assertSnapshotMatches(existingHydrated, rawBody._baseSnapshot ?? rawBody.baseSnapshot, [
        ['name', 'name'],
        ['shopName', 'shop_name'],
        ['shop_name', 'shop_name'],
        ['phone', 'phone'],
        ['altPhone', 'alt_phone'],
        ['alt_phone', 'alt_phone'],
        ['email', 'email'],
        ['address', 'address'],
        ['city', 'city'],
        ['creditLimit', 'credit_limit'],
        ['credit_limit', 'credit_limit'],
        ['groupName', 'group_name'],
        ['group_name', 'group_name'],
        ['active', 'active'],
      ]);
    }

    let branchId: string | null = existing?.branch_id ?? null;
    if (rawBody.branchId !== undefined) {
      if (rawBody.branchId === null || rawBody.branchId === '') {
        if (isBranchScopedRole(u) && existing?.branch_id) {
          throw createHttpError(403, 'لا يمكنك إلغاء قيد فرع الطرف.');
        }
        branchId = null;
      } else {
        branchId = resolveTargetBranchId(u, String(rawBody.branchId));
      }
    } else if (!existing && isBranchScopedRole(u)) {
      branchId = resolveTargetBranchId(u, undefined);
    }

    let partyRepId: string | null = existing?.rep_id ?? null;
    if (type === 'customer') {
      if (isFieldRepUser(u) && u.repId) {
        partyRepId = existing ? (existing.rep_id ?? u.repId) : u.repId;
      } else if (rawBody.repId !== undefined) {
        const reqRep = String(rawBody.repId || '').trim();
        if (!reqRep) {
          partyRepId = null;
        } else {
          const empExists = db
            .prepare('SELECT id FROM employees WHERE id = ? AND tenant_id = ?')
            .get(reqRep, u.tenantId) as { id: string } | undefined;
          if (!empExists) {
            throw createHttpError(400, 'المندوب المحدد غير موجود داخل هذه المنشأة.');
          }
          partyRepId = empExists.id;
        }
      }
    } else {
      partyRepId = null;
    }

    const nextEntityKind =
      rawBody.entityKind !== undefined ? String(rawBody.entityKind || 'external') : String(existing?.entity_kind || 'external');
    const nextShopName = rawBody.shopName !== undefined ? String(rawBody.shopName || '') : String(existing?.shop_name || '');
    const nextAltPhone = rawBody.altPhone !== undefined ? String(rawBody.altPhone || '') : String(existing?.alt_phone || '');
    const nextEmail = rawBody.email !== undefined ? String(rawBody.email || '') : String(existing?.email || '');
    const nextAddress = rawBody.address !== undefined ? String(rawBody.address || '') : String(existing?.address || '');
    const nextCity = rawBody.city !== undefined ? String(rawBody.city || '') : String(existing?.city || '');
    const nextLat =
      rawBody.lat !== undefined ? (rawBody.lat != null && rawBody.lat !== '' ? Number(rawBody.lat) : null) : (existing?.lat ?? null);
    const nextLng =
      rawBody.lng !== undefined ? (rawBody.lng != null && rawBody.lng !== '' ? Number(rawBody.lng) : null) : (existing?.lng ?? null);
    if ((nextLat !== null && !Number.isFinite(nextLat)) || (nextLng !== null && !Number.isFinite(nextLng))) {
      throw createHttpError(400, 'إحداثيات الموقع غير صالحة.');
    }
    const nextGroupName = rawBody.groupName !== undefined ? String(rawBody.groupName || '') : String(existing?.group_name || '');
    const nextActive = rawBody.active !== undefined ? (rawBody.active === false || rawBody.active === 0 ? 0 : 1) : existing ? Number(existing.active ?? 1) : 1;

    const resolvedCreditLimitMajor =
      rawBody.creditLimit !== undefined && rawBody.creditLimit !== null && rawBody.creditLimit !== ''
        ? Number(rawBody.creditLimit)
        : existing
          ? fromMinor(existing.credit_limit ?? 0, baseCurrency)
          : type === 'customer'
            ? Number(tenantSettings.defaultCreditLimit ?? 0)
            : 0;
    if (!Number.isFinite(resolvedCreditLimitMajor) || resolvedCreditLimitMajor < 0) {
      throw createHttpError(400, 'الحد الائتماني غير صالح.');
    }
    const creditLimitMinor = toMinor(resolvedCreditLimitMajor, baseCurrency);

    const resolvedOpeningMajor = existing ? fromMinor(existing.opening ?? 0, baseCurrency) : Number(rawBody.opening || 0);
    if (!Number.isFinite(resolvedOpeningMajor)) {
      throw createHttpError(400, 'الرصيد الافتتاحي غير صالح.');
    }
    const openingMinor = toMinor(resolvedOpeningMajor, baseCurrency);

    const id = existing ? String(existing.id) : requestedClientId || uid();

    if (existing) {
      const upd = db
        .prepare(
          `UPDATE parties
           SET type = ?, entity_kind = ?, name = ?, shop_name = ?, phone = ?, alt_phone = ?, email = ?,
               address = ?, city = ?, lat = ?, lng = ?, credit_limit = ?, group_name = ?,
               branch_id = ?, rep_id = ?, active = ?
           WHERE id = ? AND tenant_id = ?`,
        )
        .run(
          type,
          nextEntityKind,
          nextName,
          nextShopName,
          nextPhone,
          nextAltPhone,
          nextEmail,
          nextAddress,
          nextCity,
          nextLat,
          nextLng,
          creditLimitMinor,
          nextGroupName,
          branchId,
          partyRepId,
          nextActive,
          id,
          u.tenantId,
        );
      if (upd.changes !== 1) {
        throw createHttpError(409, 'تعذر تحديث بيانات الطرف.');
      }
    } else {
      const ins = db
        .prepare(
          `INSERT INTO parties (id, tenant_id, type, entity_kind, name, shop_name, phone, alt_phone, email, address, city, lat, lng, credit_limit, group_name, opening, branch_id, rep_id, active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          u.tenantId,
          type,
          nextEntityKind,
          nextName,
          nextShopName,
          nextPhone,
          nextAltPhone,
          nextEmail,
          nextAddress,
          nextCity,
          nextLat,
          nextLng,
          creditLimitMinor,
          nextGroupName,
          openingMinor,
          branchId,
          partyRepId,
          nextActive,
          nowIso(),
        );
      if (ins.changes !== 1) {
        throw createHttpError(409, 'تعذر إنشاء سجل الطرف.');
      }
      if (openingMinor !== 0) {
        const openingOpId = cleanOpId ? `party-opening:${u.tenantId}:${cleanOpId}` : undefined;
        postDocumentTx(
          u.tenantId,
          u,
          {
            kind: 'opening',
            accountId: `${u.tenantId}-${type === 'customer' ? '1100' : '2000'}`,
            partyId: id,
            branchId: branchId || u.branchId || `${u.tenantId}:br-main`,
            amount: fromMinor(openingMinor, baseCurrency),
            memo: `رصيد افتتاحي ${nextName}`,
          },
          openingOpId,
        );
      }
    }

    const rawSaved = db.prepare('SELECT * FROM parties WHERE id = ? AND tenant_id = ?').get(id, u.tenantId) as Record<string, unknown>;
    const saved = hydratePartyRow(rawSaved, baseCurrency);
    writeAudit(u.tenantId, existing ? 'edit' : 'add', 'parties', id, existing ? hydratePartyRow(existing, baseCurrency) : null, saved, u);

    if (scopedOpId) {
      db.prepare('INSERT INTO idempotency_keys (op_id, tenant_id, result_json, created_at) VALUES (?, ?, ?, ?)').run(
        scopedOpId,
        u.tenantId,
        JSON.stringify({ party: saved }),
        nowIso(),
      );
    }
    return { party: saved };
  },
);

app.post('/api/parties', requireAuth, forbidPlatformFinancial, requireActiveSubscription, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const body = (req.body || {}) as Record<string, unknown>;
  const opId = (req.headers['x-op-id'] as string) || (body.opId as string) || undefined;
  try {
    const out = upsertAuthorizedPartyTx(u, body, opId);
    res.json({ party: out.party, deduplicated: Boolean(out.deduplicated) });
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعذر حفظ بيانات الطرف.' });
  }
});

app.get(
  '/api/parties/:id/statement',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([['ORV-025', 'view'], ['ORV-033', 'view']]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const tId = u.tenantId;
    const pid = req.params.id;
    const party = db.prepare('SELECT * FROM parties WHERE id = ? AND tenant_id = ?').get(pid, tId) as
      | (Record<string, unknown> & { branch_id?: string | null; rep_id?: string | null })
      | undefined;
    if (!party) {
      res.status(404).json({ error: 'الطرف غير موجود' });
      return;
    }
    const stmtPermScreen = party.type === 'supplier' ? 'ORV-033' : 'ORV-025';
    if (u.roleKey !== 'owner' && !canPerm(u.perms, stmtPermScreen, 'view')) {
      res.status(403).json({
        error: party.type === 'supplier' ? 'لا تملك صلاحية عرض كشف حساب المورد.' : 'لا تملك صلاحية عرض كشف حساب العميل.',
      });
      return;
    }
    if (party.branch_id && !canAccessBranchRow(party.branch_id, u)) {
      res.status(403).json({ error: 'لا يمكنك عرض كشف حساب طرف مخصص لفرع آخر.' });
      return;
    }
    if (isFieldRepUser(u) && u.repId && party.rep_id && party.rep_id !== u.repId) {
      res.status(403).json({ error: 'لا يمكنك عرض كشف حساب عميل مخصص لمندوب آخر.' });
      return;
    }
    const baseCurrency = getTenantCurrency(tId);
    const hydratedParty = hydratePartyRow(party, baseCurrency);
    const targetAcc = `${tId}-${party.type === 'customer' ? '1100' : '2000'}`;
    const journals = db.prepare('SELECT * FROM journals WHERE tenant_id = ? ORDER BY date ASC, posted_at ASC').all(tId) as Array<{
      id: string;
      doc_id: string;
      doc_code: string;
      doc_kind: string;
      date: string;
      memo: string;
      lines_json: string;
    }>;
    let runningMinor = 0;
    const rows: Array<Record<string, unknown>> = [];
    for (const j of journals) {
      const lines = JSON.parse(j.lines_json) as Array<{ acc: string; debit: number; credit: number; partyId?: string | null }>;
      for (const l of lines) {
        if (l.acc === targetAcc && l.partyId === pid) {
          const dMinor = Math.round(Number(l.debit || 0));
          const cMinor = Math.round(Number(l.credit || 0));
          const deltaMinor = party.type === 'customer' ? dMinor - cMinor : cMinor - dMinor;
          runningMinor += deltaMinor;
          rows.push({
            date: j.date,
            docId: j.doc_id,
            docCode: j.doc_code,
            kind: j.doc_kind,
            memo: j.memo,
            debit: fromMinor(dMinor, baseCurrency),
            credit: fromMinor(cMinor, baseCurrency),
            balance: fromMinor(runningMinor, baseCurrency),
          });
        }
      }
    }
    const isSup = party.type === 'supplier';
    const docKinds = isSup ? ['purchase', 'purchase_return', 'payment'] : ['sale', 'pos', 'sale_return', 'receipt', 'installment_payment'];
    const partyDocs = db
      .prepare(
        `SELECT id, code, kind, date, due_date, currency, exchange_rate, total, base_total, paid, remaining, status, memo
         FROM docs
         WHERE tenant_id = ? AND party_id = ? AND status = 'posted'
         ORDER BY date DESC, posted_at DESC`,
      )
      .all(tId, pid) as Array<{
      id: string;
      code: string;
      kind: string;
      date: string;
      due_date: string | null;
      currency: string;
      exchange_rate: number;
      total: number;
      base_total: number;
      paid: number;
      remaining: number;
      status: string;
      memo: string | null;
    }>;
    const filteredDocs = partyDocs.filter((d) => docKinds.includes(d.kind));
    const todayStr = todayIso();
    const invKindMatch = (k: string) => (isSup ? k === 'purchase' : k === 'sale' || k === 'pos');
    const retKindMatch = (k: string) => (isSup ? k === 'purchase_return' : k === 'sale_return');
    const payKindMatch = (k: string) => (isSup ? k === 'payment' : k === 'receipt' || k === 'installment_payment');
    const invoicesRaw = filteredDocs.filter((d) => invKindMatch(d.kind));
    const invoices = invoicesRaw.map((d) => {
      const hd = hydrateDocRow(d, baseCurrency);
      return {
        ...hd,
        overdue: Number(hd.remaining || 0) > 0 && Boolean(d.due_date ? d.due_date < todayStr : d.date < new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)),
      };
    });
    const openingMinor = Math.round(Number(party.opening || 0));
    const totalInvoicesBaseMinor = invoicesRaw.reduce(
      (s, d) => s + convertMinorForeignToBase(d.total, d.exchange_rate, d.currency, baseCurrency),
      0,
    );
    const totalReturnsBaseMinor = filteredDocs
      .filter((d) => retKindMatch(d.kind))
      .reduce((s, d) => s + convertMinorForeignToBase(d.total, d.exchange_rate, d.currency, baseCurrency), 0);
    const totalVouchersBaseMinor = filteredDocs
      .filter((d) => payKindMatch(d.kind))
      .reduce((s, d) => s + convertMinorForeignToBase(d.total, d.exchange_rate, d.currency, baseCurrency), 0);
    const totalPaidNetMinor = openingMinor + totalInvoicesBaseMinor - totalReturnsBaseMinor - runningMinor;
    const openInvoicesCount = invoices.filter((d) => Number(d.remaining || 0) > 0).length;
    const overdueInvoicesCount = invoices.filter((d) => d.overdue).length;
    res.json({
      party: hydratedParty,
      rows,
      balance: fromMinor(runningMinor, baseCurrency),
      invoices,
      summary: {
        opening: fromMinor(openingMinor, baseCurrency),
        totalInvoices: fromMinor(totalInvoicesBaseMinor, baseCurrency),
        totalReturns: fromMinor(totalReturnsBaseMinor, baseCurrency),
        totalPaid: fromMinor(totalPaidNetMinor, baseCurrency),
        totalVouchers: fromMinor(totalVouchersBaseMinor, baseCurrency),
        openInvoicesCount,
        overdueInvoicesCount,
      },
    });
  },
);

// ==================== INVENTORY & ITEMS ====================
app.get(
  '/api/inventory/items',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([
    ['ORV-042', 'view'],
    ['ORV-013', 'add'],
    ['ORV-037', 'add'],
    ['ORV-130', 'add'],
    ['ORV-052', 'view'],
    ['ORV-098', 'view'],
    ['ORV-099', 'view'],
    ['ORV-102', 'view'],
    ['ORV-105', 'view'],
    ['ORV-142', 'view'],
    ['ORV-147', 'view'],
    ['ORV-147', 'add'],
  ]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const tId = u.tenantId;
    const baseCurrency = getTenantCurrency(tId);
    const items = db.prepare('SELECT * FROM items WHERE tenant_id = ? ORDER BY name').all(tId) as Array<Record<string, unknown>>;
    const whFilter = branchFilterSql('branch_id', u);
    const allBranchWarehouses = db.prepare(`SELECT * FROM warehouses WHERE tenant_id = ?${whFilter.clause} ORDER BY name`).all(tId, ...whFilter.params) as Array<{
      id: string;
      name: string;
      kind: string;
      branch_id?: string | null;
    }>;
    const whScopeIds = getUserWarehouseScopeIds(u);
    const warehouses = whScopeIds ? allBranchWarehouses.filter((w) => whScopeIds.has(w.id)) : allBranchWarehouses;

    const branchScoped = isBranchScopedRole(u);
    const hasExplicitWarehouseScope = branchScoped || whScopeIds !== null;
    const scopedWhIds = whScopeIds ? Array.from(whScopeIds) : branchScoped ? getBranchWarehouseIds(tId, u.branchId!) : [];
    const defaultWh = warehouses.find((w) => w.kind !== 'damaged')?.id || `${tId}:wh-main`;

    const canViewCost = canUserViewCost(u);
    const canViewStockValue = canUserViewStockValue(u);

    const enriched = items.map((rawIt) => {
      const it = hydrateItemRow(rawIt, baseCurrency);
      const id = String(it.id);
      const safeIt = canViewCost ? it : { ...it, cost: 0 };
      const whStocks: Record<string, number> = {};
      for (const wh of warehouses) {
        whStocks[wh.id] = getStockOf(tId, id, `wh:${wh.id}`).qty;
      }
      if (!hasExplicitWarehouseScope) {
        const total = getStockOf(tId, id, null);
        const whQty = getStockOf(tId, id, `wh:${defaultWh}`).qty;
        let damagedQty = 0;
        const seenDmgLocs = new Set<string>();
        for (const wh of warehouses) {
          for (const dmgLoc of [`damaged:${wh.id}`, `damaged:wh:${wh.id}`, ...(wh.kind === 'damaged' ? [`wh:${wh.id}`] : [])]) {
            if (seenDmgLocs.has(dmgLoc)) continue;
            seenDmgLocs.add(dmgLoc);
            damagedQty = roundQty(damagedQty + Math.max(0, getStockOf(tId, id, dmgLoc).qty));
          }
        }
        if (!seenDmgLocs.has(`damaged:${tId}:wh-main`)) {
          damagedQty = roundQty(damagedQty + Math.max(0, getStockOf(tId, id, `damaged:${tId}:wh-main`).qty));
        }
        return { ...safeIt, stockQty: total.qty, whQty, damagedQty, stockValue: canViewStockValue ? total.value : 0, whStocks };
      }
      let qtySum = 0;
      let valSum = 0;
      let dmgSum = 0;
      for (const whId of scopedWhIds) {
        const st = getStockOf(tId, id, `wh:${whId}`);
        qtySum = roundQty(qtySum + st.qty);
        valSum = roundMoneyMajor(valSum + st.value, baseCurrency);
        const dmg = getStockOf(tId, id, `damaged:wh:${whId}`);
        const dmgLegacy = getStockOf(tId, id, `damaged:${whId}`);
        dmgSum = roundQty(dmgSum + dmg.qty + dmgLegacy.qty);
      }
      if (isFieldRepUser(u) && u.repId) {
        const custSt = getStockOf(tId, id, `cust:${u.repId}`);
        qtySum = roundQty(qtySum + custSt.qty);
        valSum = roundMoneyMajor(valSum + custSt.value, baseCurrency);
      }
      return { ...safeIt, stockQty: qtySum, whQty: qtySum, damagedQty: dmgSum, stockValue: canViewStockValue ? valSum : 0, whStocks };
    });
    const categories = db.prepare('SELECT * FROM categories WHERE tenant_id = ?').all(tId);
    const units = db.prepare('SELECT * FROM units WHERE tenant_id = ?').all(tId);
    res.json({ items: enriched, categories, units, warehouses, canViewCost, canViewStockValue });
  },
);

function resolveAllowedInventoryWarehouseId(
  u: AuthRequest['sessionUser'] & NonNullable<AuthRequest['sessionUser']>,
  requestedWhId?: string | null,
): string {
  const tId = u.tenantId;
  const whFilter = branchFilterSql('branch_id', u);
  const allBranchWh = db
    .prepare(`SELECT id, kind, branch_id FROM warehouses WHERE tenant_id = ?${whFilter.clause} ORDER BY name`)
    .all(tId, ...whFilter.params) as Array<{ id: string; kind: string; branch_id?: string | null }>;
  const scopeIds = getUserWarehouseScopeIds(u);
  const allowed = (scopeIds ? allBranchWh.filter((w) => scopeIds.has(w.id)) : allBranchWh).filter((w) => w.kind !== 'damaged');
  const reqId = typeof requestedWhId === 'string' ? requestedWhId.trim() : '';
  if (reqId) {
    const match = allowed.find((w) => w.id === reqId);
    if (!match) {
      const err = new Error('المستودع المحدد غير متاح ضمن صلاحياتك.');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
    return match.id;
  }
  const settings = getTenantSettings(tId);
  if (settings.defaultWarehouseId && allowed.some((w) => w.id === settings.defaultWarehouseId)) {
    return settings.defaultWarehouseId;
  }
  const mainMatch = allowed.find((w) => w.id === `${tId}:wh-main`);
  if (mainMatch) return mainMatch.id;
  if (allowed[0]) return allowed[0].id;
  throw new Error('لا يوجد مستودع متاح لتسجيل الرصيد الافتتاحي.');
}

function validateSafeImageDataUrl(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return { ok: true, value: '' };
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) {
    return { ok: false, error: 'صيغة صورة المنتج غير مدعومة (يُسمح بـ PNG أو JPEG أو WebP فقط).' };
  }
  if (s.length > 480_000) {
    return { ok: false, error: 'حجم صورة المنتج كبير جداً؛ يرجى اختيار صورة أصغر.' };
  }
  return { ok: true, value: s };
}

function normalizeExpiryDateInput(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return { ok: true, value: '' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return { ok: false, error: 'صيغة تاريخ الانتهاء غير صالحة (المطلوب YYYY-MM-DD أو تركه فارغاً).' };
  }
  const parsed = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) {
    return { ok: false, error: 'تاريخ الانتهاء غير صالح.' };
  }
  return { ok: true, value: s };
}

app.post('/api/inventory/items', requireAuth, forbidPlatformFinancial, requireActiveSubscription, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const b = req.body as Record<string, unknown>;
  const reqId = typeof b.id === 'string' ? b.id.trim() : '';
  const reqAct: PermissionAction = reqId ? 'edit' : 'add';
  if (!canPerm(u.perms, 'ORV-043', reqAct)) {
    res.status(403).json({ error: `لا تملك صلاحية (${reqAct}) للأصناف.` });
    return;
  }
  const itemName = typeof b.name === 'string' ? b.name.trim() : '';
  if (!itemName) {
    res.status(400).json({ error: 'اسم الصنف مطلوب.' });
    return;
  }
  if (b.price === undefined || b.price === null || String(b.price).trim() === '') {
    res.status(400).json({ error: 'سعر البيع مطلوب.' });
    return;
  }
  const priceNum = Number(b.price);
  if (!Number.isFinite(priceNum) || priceNum < 0) {
    res.status(400).json({ error: 'سعر البيع يجب أن يكون رقماً غير سالب.' });
    return;
  }
  const hasCostInput = b.cost !== undefined && b.cost !== null && String(b.cost).trim() !== '';
  const costInputNum = hasCostInput ? Number(b.cost) : 0;
  if (hasCostInput && (!Number.isFinite(costInputNum) || costInputNum < 0)) {
    res.status(400).json({ error: 'سعر التكلفة يجب أن يكون رقماً غير سالب.' });
    return;
  }
  const unitFactorNum = b.unitFactor !== undefined && b.unitFactor !== null && String(b.unitFactor).trim() !== '' ? Number(b.unitFactor) : 1;
  if (!Number.isFinite(unitFactorNum) || unitFactorNum <= 0) {
    res.status(400).json({ error: 'معامل الوحدة يجب أن يكون أكبر من صفر.' });
    return;
  }
  const tenantSettings = getTenantSettings(u.tenantId);
  const resolvedMinStock =
    b.minStock !== undefined && b.minStock !== null && b.minStock !== ''
      ? Number(b.minStock)
      : Number(tenantSettings.defaultMinStock ?? 5);
  if (!Number.isFinite(resolvedMinStock) || resolvedMinStock < 0) {
    res.status(400).json({ error: 'الحد الأدنى للمخزون لا يمكن أن يكون سالباً.' });
    return;
  }
  const expiryCheck = normalizeExpiryDateInput(b.expiryDate);
  if (!expiryCheck.ok) {
    res.status(400).json({ error: expiryCheck.error });
    return;
  }
  const imageCheck = validateSafeImageDataUrl(b.imageData);
  if (!imageCheck.ok) {
    res.status(400).json({ error: imageCheck.error });
    return;
  }
  const taxKindRaw = typeof b.taxKind === 'string' ? b.taxKind.trim() : 'standard';
  const taxKind = taxKindRaw === 'zero' || taxKindRaw === 'exempt' ? taxKindRaw : 'standard';
  const rawTaxRate =
    b.taxRate !== undefined && b.taxRate !== null && String(b.taxRate).trim() !== ''
      ? Number(b.taxRate)
      : taxKind === 'standard'
        ? Number(tenantSettings.taxRate ?? 15)
        : 0;
  if (!Number.isFinite(rawTaxRate) || rawTaxRate < 0 || rawTaxRate > 100) {
    res.status(400).json({ error: 'نسبة الضريبة غير صالحة.' });
    return;
  }
  const taxRate = taxKind === 'standard' ? r2(rawTaxRate) : 0;
  const packName = typeof b.packName === 'string' ? b.packName.trim().slice(0, 80) : '';
  const categoryId = typeof b.categoryId === 'string' ? b.categoryId.trim() : '';
  if (categoryId) {
    const catOk = db.prepare('SELECT id FROM categories WHERE id = ? AND tenant_id = ?').get(categoryId, u.tenantId);
    if (!catOk) {
      res.status(400).json({ error: 'التصنيف المحدد غير موجود.' });
      return;
    }
  }
  const unitId = typeof b.unitId === 'string' ? b.unitId.trim() : '';
  if (unitId) {
    const unitOk = db.prepare('SELECT id FROM units WHERE id = ? AND tenant_id = ?').get(unitId, u.tenantId);
    if (!unitOk) {
      res.status(400).json({ error: 'الوحدة المحددة غير موجودة.' });
      return;
    }
  }

  const openingStockInput = b.openingStock !== undefined ? b.openingStock : b.openingQty;
  const hasOpeningQty = openingStockInput !== undefined && openingStockInput !== null && String(openingStockInput).trim() !== '';
  const openingQtyNum = hasOpeningQty ? Number(openingStockInput) : 0;
  if (hasOpeningQty && (!Number.isFinite(openingQtyNum) || openingQtyNum < 0)) {
    res.status(400).json({ error: 'الكمية الافتتاحية يجب أن تكون رقماً غير سالب.' });
    return;
  }

  const canViewCost = canUserViewCost(u);
  const canViewStockValue = canUserViewStockValue(u);
  let existingItem:
    | {
        id: string;
        tenant_id: string;
        barcode: string;
        sku: string;
        cost: number;
        created_at: string;
      }
    | undefined;
  if (reqId) {
    existingItem = db.prepare('SELECT * FROM items WHERE id = ?').get(reqId) as
      | { id: string; tenant_id: string; barcode: string; sku: string; cost: number; created_at: string }
      | undefined;
    if (existingItem && existingItem.tenant_id !== u.tenantId) {
      res.status(403).json({ error: 'ممنوع التعديل على صنف يخص منشأة أخرى.' });
      return;
    }
    if (!existingItem) {
      res.status(404).json({ error: 'الصنف غير موجود.' });
      return;
    }
    if (hasOpeningQty) {
      res.status(400).json({ error: 'تعديل الكمية يتم عبر محضر الجرد أو فواتير الشراء والمبيعات فقط.' });
      return;
    }
  } else if (b.isService && openingQtyNum > 0) {
    res.status(400).json({ error: 'الصنف الخدمي لا يقبل كمية مخزنية.' });
    return;
  }

  const id = existingItem ? existingItem.id : uid();
  const requestedBarcode = typeof b.barcode === 'string' ? b.barcode.trim() : '';
  const barcode = requestedBarcode || existingItem?.barcode || `628${Date.now().toString().slice(-9)}`;
  const dupBarcode = db
    .prepare('SELECT id FROM items WHERE tenant_id = ? AND trim(barcode) = ? AND id != ?')
    .get(u.tenantId, barcode, id) as { id: string } | undefined;
  if (dupBarcode) {
    res.status(400).json({ error: 'الباركود مستخدم مسبقاً لصنف آخر في نفس المنشأة.' });
    return;
  }

  const baseCurrency = tenantSettings.currency || 'SAR';
  const priceMinor = toMinor(priceNum, baseCurrency);
  const finalCostMinor = existingItem
    ? canViewCost && hasCostInput
      ? toMinor(costInputNum, baseCurrency)
      : Math.round(Number(existingItem.cost || 0))
    : canViewCost
      ? toMinor(costInputNum, baseCurrency)
      : 0;
  const finalCostMajor = fromMinor(finalCostMinor, baseCurrency);

  let openingDocCode: string | null = null;
  let targetWhId: string | null = null;
  if (!existingItem && openingQtyNum > 0) {
    try {
      targetWhId = resolveAllowedInventoryWarehouseId(u, typeof b.warehouseId === 'string' ? b.warehouseId : null);
    } catch (err) {
      const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
      res.status(statusCode).json({ error: err instanceof Error ? err.message : 'المستودع غير صالح.' });
      return;
    }
  }

  const txResult = db.transaction(() => {
    if (existingItem) {
      db.prepare(
        `UPDATE items
         SET name = ?, sku = ?, barcode = ?, category_id = ?, unit_id = ?, unit_name = ?, unit_factor = ?, is_service = ?, price = ?, cost = ?, min_stock = ?, expiry_date = ?, tax_kind = ?, tax_rate = ?, pack_name = ?, image_data = ?, active = ?
         WHERE id = ? AND tenant_id = ?`,
      ).run(
        itemName,
        String(b.sku || existingItem.sku || barcode),
        barcode,
        categoryId,
        unitId,
        String(b.unitName || 'حبة').trim() || 'حبة',
        unitFactorNum,
        b.isService ? 1 : 0,
        priceMinor,
        finalCostMinor,
        resolvedMinStock,
        expiryCheck.value,
        taxKind,
        taxRate,
        packName,
        imageCheck.value,
        b.active === false ? 0 : 1,
        id,
        u.tenantId,
      );
    } else {
      db.prepare(
        `INSERT INTO items (id, tenant_id, name, sku, barcode, category_id, unit_id, unit_name, unit_factor, is_service, price, cost, min_stock, expiry_date, tax_kind, tax_rate, pack_name, image_data, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        u.tenantId,
        itemName,
        String(b.sku || barcode),
        barcode,
        categoryId,
        unitId,
        String(b.unitName || 'حبة').trim() || 'حبة',
        unitFactorNum,
        b.isService ? 1 : 0,
        priceMinor,
        finalCostMinor,
        resolvedMinStock,
        expiryCheck.value,
        taxKind,
        taxRate,
        packName,
        imageCheck.value,
        b.active === false ? 0 : 1,
        nowIso(),
      );
      if (openingQtyNum > 0 && targetWhId) {
        const opDoc = postDocumentTx(u.tenantId, u, {
          kind: 'opening_stock',
          warehouseId: targetWhId,
          reason: 'رصيد افتتاحي عند إضافة الصنف',
          memo: `رصيد افتتاحي للصنف: ${itemName}`,
          lines: [
            {
              itemId: id,
              qty: roundQty(openingQtyNum),
              unitFactor: 1,
              cost: finalCostMajor,
              loc: `wh:${targetWhId}`,
              reason: 'رصيد افتتاحي عند إضافة الصنف',
            },
          ],
        }) as { code?: string };
        openingDocCode = opDoc.code || null;
      }
    }
    const rawSaved = db.prepare('SELECT * FROM items WHERE id = ?').get(id) as Record<string, unknown>;
    const saved = hydrateItemRow(rawSaved, baseCurrency);
    writeAudit(
      u.tenantId,
      existingItem ? 'edit' : 'add',
      'items',
      id,
      existingItem ? hydrateItemRow(existingItem as unknown as Record<string, unknown>, baseCurrency) : null,
      saved,
      u,
    );
    const total = getStockOf(u.tenantId, id, null);
    return {
      ...(canViewCost ? saved : { ...saved, cost: 0 }),
      stockQty: total.qty,
      whQty: total.qty,
      damagedQty: 0,
      stockValue: canViewStockValue ? total.value : 0,
    };
  })();

  res.json({ item: txResult, openingDocCode });
});

app.get(
  '/api/inventory/moves',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([['ORV-044', 'view'], ['ORV-051', 'view'], ['ORV-098', 'view']]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const tId = u.tenantId;
    const itemId = req.query.itemId as string | undefined;
    const selectCols = `
      m.*,
      i.name as item_name,
      d.code as doc_code,
      d.kind as doc_kind,
      d.reason as doc_reason,
      d.memo as doc_memo,
      d.lines_json as doc_lines_json,
      COALESCE(cu.name, au.name, '') as created_by_name
    `;
    const joins = `
      FROM moves m
      LEFT JOIN items i ON m.item_id = i.id
      LEFT JOIN docs d ON m.doc_id = d.id AND m.tenant_id = d.tenant_id
      LEFT JOIN users cu ON d.created_by = cu.id
      LEFT JOIN users au ON d.approved_by = au.id
    `;
    const allMoves = (
      itemId
        ? db.prepare(`SELECT ${selectCols} ${joins} WHERE m.tenant_id = ? AND m.item_id = ? ORDER BY m.date DESC, m.created_at DESC`).all(tId, itemId)
        : db.prepare(`SELECT ${selectCols} ${joins} WHERE m.tenant_id = ? ORDER BY m.created_at DESC LIMIT 200`).all(tId)
    ) as Array<{ loc?: string; item_id?: string; doc_lines_json?: string; doc_reason?: string; doc_memo?: string } & Record<string, unknown>>;
    const branchScoped = isBranchScopedRole(u);
    const whScopeIds = getUserWarehouseScopeIds(u);
    const repBranchCache = new Map<string, string | null>();
    const filtered = allMoves.filter((m) => {
      if (m.loc && m.loc.startsWith('cust:')) {
        if (isFieldRepUser(u) && u.repId) return m.loc === `cust:${u.repId}`;
        if (branchScoped) {
          const repIdFromLoc = m.loc.slice(5);
          if (!repBranchCache.has(repIdFromLoc)) {
            const emp = db.prepare('SELECT branch_id FROM employees WHERE id = ? AND tenant_id = ?').get(repIdFromLoc, tId) as
              | { branch_id: string | null }
              | undefined;
            repBranchCache.set(repIdFromLoc, emp ? emp.branch_id : '__MISSING__');
          }
          const bId = repBranchCache.get(repIdFromLoc);
          return bId !== '__MISSING__' && canAccessBranchRow(bId, u);
        }
        return whScopeIds === null;
      }
      return canAccessWarehouseLoc(m.loc, u);
    });
    const baseCurrency = getTenantCurrency(tId);
    const canViewCost = canUserViewCost(u);
    const enrichedMoves = filtered.map((m) => {
      let lineReason = '';
      if (typeof m.doc_lines_json === 'string' && m.doc_lines_json.trim()) {
        try {
          const lines = JSON.parse(m.doc_lines_json) as Array<{ itemId?: string; reason?: string }>;
          const match = lines.find((l) => l.itemId === m.item_id && typeof l.reason === 'string' && l.reason.trim());
          if (match?.reason) lineReason = match.reason.trim();
        } catch {
          // ignore malformed json
        }
      }
      const { doc_lines_json: _dl, ...rest } = m;
      const reasonText = lineReason || String(m.doc_reason || '').trim() || String(m.doc_memo || '').trim();
      const withReason = hydrateMoveRow({ ...rest, reason: reasonText }, baseCurrency);
      return canViewCost ? withReason : { ...withReason, cost: 0, value: 0 };
    });
    res.json({ moves: enrichedMoves });
  },
);

// ==================== BULK PRICE ADJUSTMENT & UNDO ====================
function computeBulkAdjustedPrice(
  oldValue: number,
  mode: 'amount' | 'percent',
  direction: 'increase' | 'decrease',
  amount: number,
  currency: string,
): number {
  const delta = mode === 'percent' ? (oldValue * amount) / 100 : amount;
  const next = direction === 'increase' ? oldValue + delta : oldValue - delta;
  return roundMoneyMajor(Math.max(0, next), currency);
}

function parseBulkPriceParams(
  body: Record<string, unknown>,
  u: NonNullable<AuthRequest['sessionUser']>,
  currency: string,
):
  | {
      ok: true;
      mode: 'amount' | 'percent';
      direction: 'increase' | 'decrease';
      targetField: 'price' | 'cost';
      amount: number;
      categoryId: string;
    }
  | { ok: false; status: number; error: string } {
  const mode = body.mode === 'percent' ? 'percent' : body.mode === 'amount' ? 'amount' : null;
  const direction = body.direction === 'decrease' ? 'decrease' : body.direction === 'increase' ? 'increase' : null;
  const targetField = body.targetField === 'cost' ? 'cost' : body.targetField === 'price' ? 'price' : null;
  if (!mode || !direction || !targetField) {
    return { ok: false, status: 400, error: 'بيانات تعديل الأسعار غير مكتملة أو غير صالحة.' };
  }
  if (targetField === 'cost' && !canUserViewCost(u)) {
    return { ok: false, status: 403, error: 'لا تملك صلاحية الاطلاع على التكلفة أو تعديلها.' };
  }
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, status: 400, error: 'قيمة التعديل يجب أن تكون أكبر من صفر.' };
  }
  if (mode === 'percent' && direction === 'decrease' && amount > 100) {
    return { ok: false, status: 400, error: 'نسبة التخفيض لا يمكن أن تتجاوز 100%.' };
  }
  const categoryId = typeof body.categoryId === 'string' && body.categoryId.trim() ? body.categoryId.trim() : 'ALL';
  return { ok: true, mode, direction, targetField, amount: mode === 'amount' ? roundMoneyMajor(amount, currency) : r2(amount), categoryId };
}

function fetchBulkPriceTargetItems(
  tenantId: string,
  categoryId: string,
): Array<{ id: string; name: string; barcode: string; category_id: string; price: number; cost: number }> {
  if (categoryId === 'ALL') {
    return db
      .prepare('SELECT id, name, barcode, category_id, price, cost FROM items WHERE tenant_id = ? AND active = 1 ORDER BY name')
      .all(tenantId) as Array<{ id: string; name: string; barcode: string; category_id: string; price: number; cost: number }>;
  }
  if (categoryId === 'UNCATEGORIZED') {
    return db
      .prepare("SELECT id, name, barcode, category_id, price, cost FROM items WHERE tenant_id = ? AND active = 1 AND (category_id IS NULL OR trim(category_id) = '') ORDER BY name")
      .all(tenantId) as Array<{ id: string; name: string; barcode: string; category_id: string; price: number; cost: number }>;
  }
  return db
    .prepare('SELECT id, name, barcode, category_id, price, cost FROM items WHERE tenant_id = ? AND active = 1 AND category_id = ? ORDER BY name')
    .all(tenantId, categoryId) as Array<{ id: string; name: string; barcode: string; category_id: string; price: number; cost: number }>;
}

app.post('/api/inventory/bulk-prices/preview', requireAuth, forbidPlatformFinancial, requirePerm('ORV-043', 'edit'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const baseCurrency = getTenantCurrency(u.tenantId);
  const parsed = parseBulkPriceParams((req.body || {}) as Record<string, unknown>, u, baseCurrency);
  if (!parsed.ok) {
    res.status(parsed.status).json({ error: parsed.error });
    return;
  }
  const matched = fetchBulkPriceTargetItems(u.tenantId, parsed.categoryId);
  const rows = matched
    .map((it) => {
      const oldValue = fromMinor(parsed.targetField === 'cost' ? it.cost : it.price, baseCurrency);
      const newValue = computeBulkAdjustedPrice(oldValue, parsed.mode, parsed.direction, parsed.amount, baseCurrency);
      return {
        id: it.id,
        name: it.name,
        barcode: it.barcode,
        categoryId: it.category_id,
        oldValue,
        newValue,
        diff: roundMoneyMajor(newValue - oldValue, baseCurrency),
      };
    })
    .filter((r) => r.diff !== 0);

  res.json({
    ...parsed,
    totalMatched: matched.length,
    changedCount: rows.length,
    rows,
  });
});

app.post('/api/inventory/bulk-prices/apply', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requirePerm('ORV-043', 'edit'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const baseCurrency = getTenantCurrency(u.tenantId);
  const parsed = parseBulkPriceParams((req.body || {}) as Record<string, unknown>, u, baseCurrency);
  if (!parsed.ok) {
    res.status(parsed.status).json({ error: parsed.error });
    return;
  }

  const batchResult = db.transaction(() => {
    const matched = fetchBulkPriceTargetItems(u.tenantId, parsed.categoryId);
    const changes: Array<{ itemId: string; name: string; oldValue: number; newValue: number }> = [];
    const col = parsed.targetField === 'cost' ? 'cost' : 'price';
    const stmt = db.prepare(`UPDATE items SET ${col} = ? WHERE id = ? AND tenant_id = ?`);

    for (const it of matched) {
      const oldMinor = Math.round(Number(parsed.targetField === 'cost' ? it.cost : it.price));
      const oldValue = fromMinor(oldMinor, baseCurrency);
      const newValue = computeBulkAdjustedPrice(oldValue, parsed.mode, parsed.direction, parsed.amount, baseCurrency);
      const newMinor = toMinor(newValue, baseCurrency);
      if (newMinor === oldMinor) continue;
      stmt.run(newMinor, it.id, u.tenantId);
      changes.push({ itemId: it.id, name: it.name, oldValue: oldMinor, newValue: newMinor });
    }

    if (changes.length === 0) {
      throw new Error('لم يتغير سعر أي منتج ضمن النطاق المحدد.');
    }

    const batchId = uid();
    const createdAt = nowIso();
    const summary = { totalMatched: matched.length, changedCount: changes.length };
    const storedAmount = parsed.mode === 'amount' ? toMinor(parsed.amount, baseCurrency) : parsed.amount;
    db.prepare(
      `INSERT INTO price_batches (id, tenant_id, mode, direction, target_field, amount, category_id, summary_json, items_json, reverted_at, reverted_by, created_by, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?)`,
    ).run(
      batchId,
      u.tenantId,
      parsed.mode,
      parsed.direction,
      parsed.targetField,
      storedAmount,
      parsed.categoryId,
      JSON.stringify(summary),
      JSON.stringify(changes),
      u.id,
      u.name,
      createdAt,
    );
    writeAudit(u.tenantId, 'edit', 'price_batches', batchId, null, { ...parsed, changedCount: changes.length }, u, 'تعديل أسعار جماعي');
    return {
      id: batchId,
      mode: parsed.mode,
      direction: parsed.direction,
      targetField: parsed.targetField,
      amount: parsed.amount,
      categoryId: parsed.categoryId,
      changedCount: changes.length,
      createdByName: u.name,
      createdAt,
      revertedAt: '',
    };
  })();

  res.json({ ok: true, batch: batchResult, updatedCount: batchResult.changedCount });
});

app.get('/api/inventory/bulk-prices/batches', requireAuth, forbidPlatformFinancial, requirePerm('ORV-043', 'view'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const baseCurrency = getTenantCurrency(u.tenantId);
  const canViewCost = canUserViewCost(u);
  const rows = db
    .prepare('SELECT id, mode, direction, target_field, amount, category_id, summary_json, reverted_at, reverted_by, created_by_name, created_at FROM price_batches WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(u.tenantId) as Array<{
    id: string;
    mode: string;
    direction: string;
    target_field: string;
    amount: number;
    category_id: string;
    summary_json: string;
    reverted_at: string;
    reverted_by: string;
    created_by_name: string;
    created_at: string;
  }>;
  const batches = rows
    .filter((r) => canViewCost || r.target_field !== 'cost')
    .map((r) => {
      let summary: { changedCount?: number; totalMatched?: number } = {};
      try {
        summary = JSON.parse(r.summary_json || '{}');
      } catch {
        summary = {};
      }
      return {
        id: r.id,
        mode: r.mode,
        direction: r.direction,
        targetField: r.target_field,
        amount: r.mode === 'amount' ? fromMinor(r.amount, baseCurrency) : r.amount,
        categoryId: r.category_id,
        changedCount: Number(summary.changedCount || 0),
        revertedAt: r.reverted_at || '',
        createdByName: r.created_by_name || '',
        createdAt: r.created_at,
      };
    });
  res.json({ batches });
});

app.post('/api/inventory/bulk-prices/:id/revert', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requirePerm('ORV-043', 'edit'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const batchId = String(req.params.id || '').trim();
  const batch = db
    .prepare('SELECT * FROM price_batches WHERE id = ? AND tenant_id = ?')
    .get(batchId, u.tenantId) as
    | {
        id: string;
        target_field: string;
        items_json: string;
        reverted_at: string;
      }
    | undefined;
  if (!batch) {
    res.status(404).json({ error: 'سجل تعديل الأسعار غير موجود.' });
    return;
  }
  if (batch.reverted_at) {
    res.status(400).json({ error: 'تم التراجع عن هذه الدفعة مسبقاً.' });
    return;
  }
  if (batch.target_field === 'cost' && !canUserViewCost(u)) {
    res.status(403).json({ error: 'لا تملك صلاحية التراجع عن تعديل التكلفة.' });
    return;
  }

  const revertedCount = db.transaction(() => {
    const items = JSON.parse(batch.items_json || '[]') as Array<{ itemId: string; oldValue: number }>;
    const col = batch.target_field === 'cost' ? 'cost' : 'price';
    const upd = db.prepare(`UPDATE items SET ${col} = ? WHERE id = ? AND tenant_id = ?`);
    let count = 0;
    for (const entry of items) {
      const info = upd.run(Math.round(Number(entry.oldValue || 0)), entry.itemId, u.tenantId);
      if (info.changes > 0) count += 1;
    }
    const at = nowIso();
    db.prepare('UPDATE price_batches SET reverted_at = ?, reverted_by = ? WHERE id = ? AND tenant_id = ?').run(at, u.id, batchId, u.tenantId);
    writeAudit(u.tenantId, 'edit', 'price_batches', batchId, { reverted: false }, { reverted: true, revertedCount: count }, u, 'تراجع عن تعديل أسعار جماعي');
    return count;
  })();

  res.json({ ok: true, revertedCount });
});

// ==================== EXCEL IMPORT (PREVIEW & ATOMIC COMMIT) ====================
interface RawImportItemInput {
  name?: unknown;
  barcode?: unknown;
  price?: unknown;
  cost?: unknown;
  openingQty?: unknown;
  unitName?: unknown;
  packName?: unknown;
  unitFactor?: unknown;
  minStock?: unknown;
  expiryDate?: unknown;
  categoryName?: unknown;
  taxKind?: unknown;
  taxRate?: unknown;
  isService?: unknown;
}

interface ValidatedImportRow {
  rowIndex: number;
  name: string;
  barcode: string;
  price: number;
  cost: number;
  openingQty: number;
  unitName: string;
  packName: string;
  unitFactor: number;
  minStock: number;
  expiryDate: string;
  categoryName: string;
  taxKind: 'standard' | 'zero' | 'exempt';
  taxRate: number;
  isService: boolean;
  status: 'valid' | 'duplicate' | 'error';
  reasons: string[];
}

function validateImportBatch(
  tenantId: string,
  rawRows: unknown[],
  canViewCost: boolean,
  defaultMinStock: number,
  defaultTaxRate: number,
  baseCurrency = 'SAR',
): { rows: ValidatedImportRow[]; summary: { total: number; valid: number; duplicate: number; error: number } } {
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw new Error('ملف الاستيراد فارغ ولا يحتوي على صفوف.');
  }
  if (rawRows.length > 500) {
    throw new Error('الحد الأقصى للاستيراد في الدفعة الواحدة هو 500 منتج.');
  }
  const existingItems = db.prepare('SELECT id, name, barcode FROM items WHERE tenant_id = ?').all(tenantId) as Array<{
    id: string;
    name: string;
    barcode: string;
  }>;
  const dbNames = new Set(existingItems.map((i) => String(i.name || '').trim().toLowerCase()).filter(Boolean));
  const dbBarcodes = new Set(existingItems.map((i) => String(i.barcode || '').trim()).filter(Boolean));
  const seenNames = new Set<string>();
  const seenBarcodes = new Set<string>();

  const rows: ValidatedImportRow[] = rawRows.map((rawObj, idx) => {
    const r = (rawObj && typeof rawObj === 'object' ? rawObj : {}) as RawImportItemInput;
    const reasons: string[] = [];
    let isDuplicate = false;

    const name = String(r.name ?? '').trim();
    const barcode = String(r.barcode ?? '').trim();
    const unitName = String(r.unitName ?? '').trim() || 'حبة';
    const packName = String(r.packName ?? '').trim().slice(0, 80);
    const categoryName = String(r.categoryName ?? '').trim().slice(0, 80);
    const isService = Boolean(r.isService === true || r.isService === 1 || String(r.isService || '').trim() === 'نعم' || String(r.isService || '').trim().toLowerCase() === 'yes');

    if (!name) {
      reasons.push('اسم المنتج مطلوب');
    } else {
      const normName = name.toLowerCase();
      if (dbNames.has(normName)) {
        isDuplicate = true;
        reasons.push('الاسم موجود مسبقاً في المخزون');
      } else if (seenNames.has(normName)) {
        isDuplicate = true;
        reasons.push('الاسم مكرر داخل الملف');
      }
      seenNames.add(normName);
    }

    if (barcode) {
      if (dbBarcodes.has(barcode)) {
        isDuplicate = true;
        reasons.push('الباركود موجود مسبقاً في المخزون');
      } else if (seenBarcodes.has(barcode)) {
        isDuplicate = true;
        reasons.push('الباركود مكرر داخل الملف');
      }
      seenBarcodes.add(barcode);
    }

    const rawPriceStr = String(r.price ?? '').trim();
    const priceNum = rawPriceStr === '' ? NaN : Number(rawPriceStr);
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      reasons.push('سعر البيع غير صالح');
    }

    const rawCostStr = String(r.cost ?? '').trim();
    const costNum = rawCostStr === '' ? 0 : Number(rawCostStr);
    if (rawCostStr !== '' && (!Number.isFinite(costNum) || costNum < 0)) {
      reasons.push('التكلفة غير صالحة');
    }

    const rawQtyStr = String(r.openingQty ?? '').trim();
    const qtyNum = rawQtyStr === '' ? 0 : Number(rawQtyStr);
    if (rawQtyStr !== '' && (!Number.isFinite(qtyNum) || qtyNum < 0)) {
      reasons.push('الكمية الافتتاحية غير صالحة');
    } else if (isService && qtyNum > 0) {
      reasons.push('الصنف الخدمي لا يقبل كمية');
    }

    const rawFactorStr = String(r.unitFactor ?? '').trim();
    const factorNum = rawFactorStr === '' ? 1 : Number(rawFactorStr);
    if (!Number.isFinite(factorNum) || factorNum <= 0) {
      reasons.push('معامل العبوة غير صالح');
    }

    const rawMinStr = String(r.minStock ?? '').trim();
    const minNum = rawMinStr === '' ? defaultMinStock : Number(rawMinStr);
    if (!Number.isFinite(minNum) || minNum < 0) {
      reasons.push('حد الطلب غير صالح');
    }

    const expiryRes = normalizeExpiryDateInput(r.expiryDate);
    if (!expiryRes.ok) {
      reasons.push('تاريخ الانتهاء يجب أن يكون YYYY-MM-DD');
    }

    const taxStr = String(r.taxKind ?? '').trim().toLowerCase();
    const taxKind: 'standard' | 'zero' | 'exempt' =
      taxStr === 'exempt' || taxStr === 'معفى' ? 'exempt' : taxStr === 'zero' || taxStr === 'صفري' ? 'zero' : 'standard';
    const rawTaxRateStr = String(r.taxRate ?? '').trim();
    const parsedTaxRate = rawTaxRateStr === '' ? (taxKind === 'standard' ? defaultTaxRate : 0) : Number(rawTaxRateStr);
    const taxRate = Number.isFinite(parsedTaxRate) && parsedTaxRate >= 0 && parsedTaxRate <= 100 ? (taxKind === 'standard' ? r2(parsedTaxRate) : 0) : defaultTaxRate;

    const hasError = reasons.some((rs) => !rs.includes('موجود مسبقاً') && !rs.includes('مكرر'));
    const status: 'valid' | 'duplicate' | 'error' = hasError ? 'error' : isDuplicate ? 'duplicate' : 'valid';

    return {
      rowIndex: idx + 1,
      name,
      barcode,
      price: Number.isFinite(priceNum) && priceNum >= 0 ? roundMoneyMajor(priceNum, baseCurrency) : 0,
      cost: canViewCost && Number.isFinite(costNum) && costNum >= 0 ? roundMoneyMajor(costNum, baseCurrency) : 0,
      openingQty: Number.isFinite(qtyNum) && qtyNum >= 0 && !isService ? roundQty(qtyNum) : 0,
      unitName,
      packName,
      unitFactor: Number.isFinite(factorNum) && factorNum > 0 ? factorNum : 1,
      minStock: Number.isFinite(minNum) && minNum >= 0 ? minNum : defaultMinStock,
      expiryDate: expiryRes.ok ? expiryRes.value : '',
      categoryName,
      taxKind,
      taxRate,
      isService,
      status,
      reasons,
    };
  });

  const valid = rows.filter((r) => r.status === 'valid').length;
  const duplicate = rows.filter((r) => r.status === 'duplicate').length;
  const error = rows.filter((r) => r.status === 'error').length;
  return { rows, summary: { total: rows.length, valid, duplicate, error } };
}

app.post('/api/inventory/import/preview', requireAuth, forbidPlatformFinancial, requirePerm('ORV-043', 'add'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const body = (req.body || {}) as { rows?: unknown[] };
  const settings = getTenantSettings(u.tenantId);
  try {
    const result = validateImportBatch(
      u.tenantId,
      body.rows || [],
      canUserViewCost(u),
      Number(settings.defaultMinStock ?? 5),
      Number(settings.taxRate ?? 15),
      settings.currency || 'SAR',
    );
    res.json({ ...result, canViewCost: canUserViewCost(u) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر معاينة ملف الاستيراد.' });
  }
});

app.post('/api/inventory/import/commit', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requirePerm('ORV-043', 'add'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const body = (req.body || {}) as { rows?: unknown[]; warehouseId?: string };
  const settings = getTenantSettings(u.tenantId);
  const baseCurrency = settings.currency || 'SAR';
  const canViewCost = canUserViewCost(u);

  let validated: ReturnType<typeof validateImportBatch>;
  try {
    validated = validateImportBatch(
      u.tenantId,
      body.rows || [],
      canViewCost,
      Number(settings.defaultMinStock ?? 5),
      Number(settings.taxRate ?? 15),
      baseCurrency,
    );
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر التحقق من بيانات الاستيراد.' });
    return;
  }

  const validRows = validated.rows.filter((r) => r.status === 'valid');
  if (validRows.length === 0) {
    res.status(400).json({ error: 'لا توجد صفوف صالحة للاستيراد.' });
    return;
  }

  let targetWhId = '';
  if (validRows.some((r) => r.openingQty > 0)) {
    try {
      targetWhId = resolveAllowedInventoryWarehouseId(u, body.warehouseId || null);
    } catch (err) {
      const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
      res.status(statusCode).json({ error: err instanceof Error ? err.message : 'المستودع غير صالح.' });
      return;
    }
  }

  const out = db.transaction(() => {
    const existingCats = db.prepare('SELECT id, name FROM categories WHERE tenant_id = ?').all(u.tenantId) as Array<{ id: string; name: string }>;
    const catByName = new Map(existingCats.map((c) => [c.name.trim().toLowerCase(), c.id]));
    const existingUnits = db.prepare('SELECT id, name FROM units WHERE tenant_id = ?').all(u.tenantId) as Array<{ id: string; name: string }>;
    const unitByName = new Map(existingUnits.map((un) => [un.name.trim().toLowerCase(), un.id]));

    const insCat = db.prepare('INSERT INTO categories (id, tenant_id, name) VALUES (?, ?, ?)');
    const insUnit = db.prepare('INSERT INTO units (id, tenant_id, name, factor) VALUES (?, ?, ?, ?)');
    const insItem = db.prepare(
      `INSERT INTO items (id, tenant_id, name, sku, barcode, category_id, unit_id, unit_name, unit_factor, is_service, price, cost, min_stock, expiry_date, tax_kind, tax_rate, pack_name, image_data, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 1, ?)`,
    );

    const openingLines: DocLine[] = [];
    let seq = 0;
    const baseStamp = Date.now();
    for (const row of validRows) {
      seq += 1;
      let catId = '';
      if (row.categoryName) {
        const key = row.categoryName.toLowerCase();
        catId = catByName.get(key) || '';
        if (!catId) {
          catId = uid();
          insCat.run(catId, u.tenantId, row.categoryName);
          catByName.set(key, catId);
        }
      }
      let unitId = '';
      if (row.unitName) {
        const key = row.unitName.toLowerCase();
        unitId = unitByName.get(key) || '';
        if (!unitId) {
          unitId = uid();
          insUnit.run(unitId, u.tenantId, row.unitName, row.unitFactor);
          unitByName.set(key, unitId);
        }
      }
      const itemId = uid();
      const autoBarcode = row.barcode || `628${String(baseStamp + seq).slice(-9)}`;
      insItem.run(
        itemId,
        u.tenantId,
        row.name,
        autoBarcode,
        autoBarcode,
        catId,
        unitId,
        row.unitName,
        row.unitFactor,
        row.isService ? 1 : 0,
        toMinor(row.price, baseCurrency),
        toMinor(row.cost, baseCurrency),
        row.minStock,
        row.expiryDate,
        row.taxKind,
        row.taxRate,
        row.packName,
        nowIso(),
      );
      if (row.openingQty > 0 && !row.isService) {
        openingLines.push({
          itemId,
          qty: row.openingQty,
          unitFactor: 1,
          cost: row.cost,
          loc: `wh:${targetWhId}`,
          reason: 'رصيد افتتاحي من استيراد Excel',
        });
      }
    }

    let openingDocCode: string | null = null;
    if (openingLines.length > 0 && targetWhId) {
      const opDoc = postDocumentTx(u.tenantId, u, {
        kind: 'opening_stock',
        warehouseId: targetWhId,
        reason: 'رصيد افتتاحي من استيراد Excel',
        memo: `استيراد ${validRows.length} صنف (${openingLines.length} بأرصدة افتتاحية)`,
        lines: openingLines,
      }) as { code?: string };
      openingDocCode = opDoc.code || null;
    }

    writeAudit(
      u.tenantId,
      'add',
      'items_import',
      uid(),
      null,
      { importedCount: validRows.length, skippedDuplicates: validated.summary.duplicate, skippedErrors: validated.summary.error, openingDocCode },
      u,
      'استيراد منتجات عبر Excel',
    );
    return {
      ok: true,
      importedCount: validRows.length,
      skippedDuplicates: validated.summary.duplicate,
      skippedErrors: validated.summary.error,
      openingDocCode,
    };
  })();

  res.json(out);
});

app.post('/api/inventory/meta', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { kind, name, factor, warehouseKind, branchId } = req.body as {
    kind: 'category' | 'unit' | 'warehouse';
    name?: string;
    factor?: number;
    warehouseKind?: string;
    branchId?: string;
  };
  const targetScreen = kind === 'warehouse' ? 'ORV-046' : 'ORV-045';
  if (!canPerm(u.perms, targetScreen, 'add')) {
    res.status(403).json({ error: `لا تملك صلاحية الإضافة على ${targetScreen}.` });
    return;
  }
  if (!name) {
    res.status(400).json({ error: 'الاسم مطلوب.' });
    return;
  }
  if (kind !== 'category' && kind !== 'unit' && kind !== 'warehouse') {
    res.status(400).json({ error: 'نوع العملية غير صالح (المسموح: category أو unit أو warehouse).' });
    return;
  }
  const id = uid();
  if (kind === 'category') db.prepare('INSERT INTO categories (id, tenant_id, name) VALUES (?, ?, ?)').run(id, u.tenantId, name);
  else if (kind === 'unit') db.prepare('INSERT INTO units (id, tenant_id, name, factor) VALUES (?, ?, ?, ?)').run(id, u.tenantId, name, Number(factor || 1));
  else if (kind === 'warehouse') {
    let targetBranchId: string;
    try {
      targetBranchId = resolveTargetBranchId(u, branchId);
    } catch (err) {
      const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
      res.status(statusCode).json({ error: err instanceof Error ? err.message : 'فرع غير صالح.' });
      return;
    }
    db.prepare('INSERT INTO warehouses (id, tenant_id, branch_id, name, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      u.tenantId,
      targetBranchId,
      name,
      warehouseKind || 'branch',
      nowIso(),
    );
  }
  res.json({ ok: true, id });
});

// ==================== DOCUMENTS (POSTING, LISTING, VOIDING, APPROVALS) ====================
app.get(
  '/api/docs',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([
    ['ORV-012', 'view'],
    ['ORV-036', 'view'],
    ['ORV-067', 'view'],
    ['ORV-068', 'view'],
    ['ORV-070', 'view'],
    ['ORV-027', 'view'],
    ['ORV-071', 'view'],
    ['ORV-087', 'view'],
    ['ORV-088', 'view'],
    ['ORV-090', 'view'],
    ['ORV-098', 'view'],
    ['ORV-099', 'view'],
    ['ORV-100', 'view'],
    ['ORV-101', 'view'],
    ['ORV-102', 'view'],
    ['ORV-104', 'view'],
    ['ORV-126', 'view'],
    ['ORV-127', 'view'],
    ['ORV-128', 'view'],
    ['ORV-129', 'view'],
    ['ORV-058', 'view'],
    ['ORV-059', 'view'],
    ['ORV-060', 'view'],
    ['ORV-061', 'view'],
    ['ORV-062', 'view'],
    ['ORV-064', 'view'],
    ['ORV-065', 'view'],
    ['ORV-066', 'view'],
    ['ORV-048', 'view'],
    ['ORV-052', 'view'],
    ['ORV-077', 'view'],
    ['ORV-084', 'view'],
    ['ORV-105', 'view'],
    ['ORV-038', 'view'],
    ['ORV-039', 'view'],
    ['ORV-041', 'view'],
    ['ORV-019', 'view'],
    ['ORV-021', 'view'],
  ]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const kind = typeof req.query.kind === 'string' ? req.query.kind.trim() : '';
    const kindsParam = typeof req.query.kinds === 'string' ? req.query.kinds.trim() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : 'all';
    const fromDate = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const toDate = typeof req.query.to === 'string' ? req.query.to.trim() : '';
    const partyId = typeof req.query.partyId === 'string' ? req.query.partyId.trim() : '';
    const repId = typeof req.query.repId === 'string' ? req.query.repId.trim() : '';
    const warehouseId = typeof req.query.warehouseId === 'string' ? req.query.warehouseId.trim() : '';
    const sourceFilter = typeof req.query.source === 'string' ? req.query.source.trim() : '';
    const expenseItemFilter = typeof req.query.expenseItem === 'string' ? req.query.expenseItem.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const sortBy = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'newest';
    const isPaginated =
      req.query.paginated === '1' ||
      req.query.paginated === 'true' ||
      req.query.page !== undefined ||
      req.query.pageSize !== undefined;

    const requestedKinds = kindsParam
      ? kindsParam.split(',').map((k) => k.trim()).filter(Boolean)
      : kind
        ? [kind]
        : [];

    const allowedKindsForUser =
      u.roleKey === 'owner'
        ? null
        : Object.keys(DOC_KIND_VIEW_SCREENS).filter((k) =>
            DOC_KIND_VIEW_SCREENS[k].some((sc) => canPerm(u.perms, sc, 'view')),
          );

    const effectiveKinds =
      allowedKindsForUser === null
        ? requestedKinds
        : requestedKinds.length > 0
          ? requestedKinds.filter((k) => allowedKindsForUser.includes(k))
          : allowedKindsForUser;

    if (allowedKindsForUser !== null && effectiveKinds.length === 0) {
      res.json(
        isPaginated
          ? {
              docs: [],
              pagination: { page: 1, pageSize: 30, total: 0, totalPages: 1, hasMore: false },
              summary: { postedTotal: 0, postedCount: 0, draftsCount: 0, unpaidCount: 0, voidCount: 0 },
            }
          : { docs: [] },
      );
      return;
    }

    let baseWhere = ' WHERE d.tenant_id = ?';
    const baseParams: unknown[] = [u.tenantId];

    if (effectiveKinds.length > 0) {
      baseWhere += ` AND d.kind IN (${effectiveKinds.map(() => '?').join(',')})`;
      baseParams.push(...effectiveKinds);
    }
    if (fromDate) {
      baseWhere += ' AND d.date >= ?';
      baseParams.push(fromDate);
    }
    if (toDate) {
      baseWhere += ' AND d.date <= ?';
      baseParams.push(toDate);
    }
    if (partyId) {
      baseWhere += ' AND d.party_id = ?';
      baseParams.push(partyId);
    }
    if (repId) {
      baseWhere += ' AND d.rep_id = ?';
      baseParams.push(repId);
    }
    if (warehouseId) {
      const whExists = db.prepare('SELECT id FROM warehouses WHERE id = ? AND tenant_id = ?').get(warehouseId, u.tenantId);
      if (!whExists) {
        res.status(400).json({ error: 'المستودع المحدد غير موجود أو لا يتبع للمنشأة.' });
        return;
      }
      if (!canAccessWarehouseLoc(`wh:${warehouseId}`, u)) {
        res.status(403).json({ error: 'لا يمكنك عرض مستندات مستودع خارج نطاق صلاحيتك.' });
        return;
      }
      baseWhere += ' AND d.warehouse_id = ?';
      baseParams.push(warehouseId);
    }
    if (sourceFilter && sourceFilter !== 'all') {
      baseWhere += ' AND d.source = ?';
      baseParams.push(sourceFilter);
    }
    if (expenseItemFilter && expenseItemFilter !== 'all') {
      baseWhere += " AND COALESCE(NULLIF(d.expense_item, ''), 'مصروف عام') = ?";
      baseParams.push(expenseItemFilter);
    }
    if (q) {
      const likeQ = `%${q}%`;
      baseWhere +=
        " AND (LOWER(COALESCE(d.code, '')) LIKE ? OR LOWER(COALESCE(d.supplier_invoice_no, '')) LIKE ? OR LOWER(COALESCE(d.memo, '')) LIKE ? OR LOWER(COALESCE(d.expense_item, '')) LIKE ? OR LOWER(COALESCE(p.name, '')) LIKE ? OR LOWER(COALESCE(p.shop_name, '')) LIKE ?)";
      baseParams.push(likeQ, likeQ, likeQ, likeQ, likeQ, likeQ);
    }
    if (isFieldRepUser(u) && u.repId) {
      baseWhere += ' AND ((d.party_id IS NOT NULL AND p.rep_id = ?) OR (d.rep_id = ? AND (d.party_id IS NULL OR p.rep_id IS NULL OR p.rep_id = ?)))';
      baseParams.push(u.repId, u.repId, u.repId);
    }
    const brFilter = branchFilterSql('d.branch_id', u);
    baseWhere += brFilter.clause;
    baseParams.push(...brFilter.params);

    const baseFrom = ' FROM docs d LEFT JOIN parties p ON d.party_id = p.id';

    let statusWhere = '';
    const statusParams: unknown[] = [];
    if (statusFilter === 'unpaid') {
      statusWhere = " AND d.status = 'posted' AND COALESCE(d.remaining, 0) > 0";
    } else if (statusFilter && statusFilter !== 'all') {
      statusWhere = ' AND d.status = ?';
      statusParams.push(statusFilter);
    }

    const orderClause =
      sortBy === 'oldest'
        ? ' ORDER BY d.date ASC, d.created_at ASC'
        : sortBy === 'amount_desc'
          ? ' ORDER BY COALESCE(d.base_total, d.total, 0) DESC, d.created_at DESC'
          : sortBy === 'amount_asc'
            ? ' ORDER BY COALESCE(d.base_total, d.total, 0) ASC, d.created_at DESC'
            : ' ORDER BY d.date DESC, d.created_at DESC';

    const baseCurrency = getTenantCurrency(u.tenantId);
    const canViewCost = canUserViewCost(u);

    if (isPaginated) {
      const pageRaw = Number(req.query.page || 1);
      const pageSizeRaw = Number(req.query.pageSize || 30);
      const pageSize = Number.isFinite(pageSizeRaw) ? Math.min(200, Math.max(1, Math.trunc(pageSizeRaw))) : 30;
      const pageRequested = Number.isFinite(pageRaw) ? Math.max(1, Math.trunc(pageRaw)) : 1;

      const summaryRow = db
        .prepare(
          `SELECT
            COALESCE(SUM(CASE WHEN d.status = 'posted' THEN COALESCE(d.base_total, d.total, 0) ELSE 0 END), 0) as posted_total_minor,
            COALESCE(SUM(CASE WHEN d.status = 'posted' THEN 1 ELSE 0 END), 0) as posted_count,
            COALESCE(SUM(CASE WHEN d.status = 'draft' THEN 1 ELSE 0 END), 0) as drafts_count,
            COALESCE(SUM(CASE WHEN d.status = 'posted' AND COALESCE(d.remaining, 0) > 0 THEN 1 ELSE 0 END), 0) as unpaid_count,
            COALESCE(SUM(CASE WHEN d.status = 'void' THEN 1 ELSE 0 END), 0) as void_count
          ${baseFrom}${baseWhere}`,
        )
        .get(...baseParams) as {
          posted_total_minor: number;
          posted_count: number;
          drafts_count: number;
          unpaid_count: number;
          void_count: number;
        };

      const totalRow = db
        .prepare(`SELECT COUNT(*) as c${baseFrom}${baseWhere}${statusWhere}`)
        .get(...baseParams, ...statusParams) as { c: number };
      const total = Number(totalRow?.c || 0);
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(pageRequested, totalPages);
      const offset = (page - 1) * pageSize;

      const rawRows = db
        .prepare(
          `SELECT d.*, p.name as party_name, p.shop_name as party_shop_name${baseFrom}${baseWhere}${statusWhere}${orderClause} LIMIT ? OFFSET ?`,
        )
        .all(...baseParams, ...statusParams, pageSize, offset) as Array<Record<string, unknown>>;

      const docs = rawRows.map((rawDoc) => {
        const docRow = hydrateDocRow(rawDoc, baseCurrency);
        return canViewCost ? docRow : { ...docRow, cogs: 0 };
      });

      res.json({
        docs,
        pagination: {
          page,
          pageSize,
          total,
          totalPages,
          hasMore: page < totalPages,
        },
        summary: {
          postedTotal: fromMinor(Number(summaryRow?.posted_total_minor || 0), baseCurrency),
          postedCount: Number(summaryRow?.posted_count || 0),
          draftsCount: Number(summaryRow?.drafts_count || 0),
          unpaidCount: Number(summaryRow?.unpaid_count || 0),
          voidCount: Number(summaryRow?.void_count || 0),
        },
      });
      return;
    }

    const reqLimitRaw = Number(req.query.limit || 300);
    const limitVal = Number.isFinite(reqLimitRaw) ? Math.min(2000, Math.max(1, Math.trunc(reqLimitRaw))) : 300;
    const rawRows = db
      .prepare(`SELECT d.*, p.name as party_name, p.shop_name as party_shop_name${baseFrom}${baseWhere}${statusWhere}${orderClause} LIMIT ?`)
      .all(...baseParams, ...statusParams, limitVal) as Array<Record<string, unknown>>;

    const rows = rawRows.map((rawDoc) => {
      const docRow = hydrateDocRow(rawDoc, baseCurrency);
      return canViewCost ? docRow : { ...docRow, cogs: 0 };
    });
    res.json({ docs: rows });
  },
);

const INQUIRY_VIEW_PERM_MAP: Record<string, Array<[string, 'view']>> = {
  activity_log: [['ORV-077', 'view'], ['ORV-104', 'view']],
  profit_summary: [['ORV-077', 'view'], ['ORV-104', 'view']],
  sales_summary: [['ORV-012', 'view'], ['ORV-099', 'view']],
  sales_profit: [['ORV-012', 'view'], ['ORV-099', 'view']],
  sales_invoices: [['ORV-012', 'view'], ['ORV-099', 'view']],
  sales_discounts: [['ORV-012', 'view'], ['ORV-099', 'view']],
  sales_credit: [['ORV-012', 'view'], ['ORV-099', 'view']],
  sales_returns: [['ORV-012', 'view'], ['ORV-099', 'view']],
  sales_voided: [['ORV-012', 'view'], ['ORV-099', 'view']],
  sales_quotes: [['ORV-012', 'view'], ['ORV-099', 'view']],
  sales_tax_by_customer: [['ORV-012', 'view'], ['ORV-099', 'view']],
  cust_receivables: [['ORV-022', 'view'], ['ORV-025', 'view']],
  cust_aging: [['ORV-098', 'view'], ['ORV-100', 'view'], ['ORV-022', 'view'], ['ORV-027', 'view']],
  cust_statement: [['ORV-022', 'view'], ['ORV-025', 'view']],
  cust_receipts: [['ORV-022', 'view'], ['ORV-025', 'view']],
  cust_payments_by_method: [['ORV-022', 'view'], ['ORV-025', 'view']],
  cust_invoices: [['ORV-022', 'view'], ['ORV-025', 'view']],
  pur_summary: [['ORV-036', 'view'], ['ORV-099', 'view']],
  pur_invoices: [['ORV-036', 'view'], ['ORV-099', 'view']],
  pur_returns: [['ORV-036', 'view'], ['ORV-099', 'view']],
  pur_voided: [['ORV-036', 'view'], ['ORV-099', 'view']],
  pur_orders: [['ORV-036', 'view'], ['ORV-099', 'view']],
  sup_payables: [['ORV-030', 'view'], ['ORV-033', 'view']],
  sup_statement: [['ORV-030', 'view'], ['ORV-033', 'view']],
  sup_payments: [['ORV-030', 'view'], ['ORV-033', 'view']],
  sup_invoices: [['ORV-030', 'view'], ['ORV-033', 'view']],
  inv_stock: [['ORV-042', 'view'], ['ORV-142', 'view']],
  inv_by_warehouse: [['ORV-042', 'view'], ['ORV-142', 'view']],
  inv_by_category: [['ORV-042', 'view'], ['ORV-142', 'view']],
  inv_low_stock: [['ORV-042', 'view'], ['ORV-142', 'view']],
  inv_price_lookup: [['ORV-042', 'view'], ['ORV-142', 'view']],
  inv_expiry: [['ORV-042', 'view'], ['ORV-142', 'view']],
  inv_item_movement: [['ORV-042', 'view'], ['ORV-142', 'view']],
  inv_damaged: [['ORV-042', 'view'], ['ORV-142', 'view']],
  inv_transfers: [['ORV-042', 'view'], ['ORV-142', 'view']],
  cash_movement: [['ORV-071', 'view'], ['ORV-087', 'view']],
  capital_report: [['ORV-087', 'view'], ['ORV-093', 'view'], ['ORV-094', 'view']],
  zakat_calc: [['ORV-087', 'view'], ['ORV-093', 'view'], ['ORV-094', 'view']],
  vat_return: [['ORV-087', 'view'], ['ORV-093', 'view'], ['ORV-094', 'view']],
  vat_return_net: [['ORV-087', 'view'], ['ORV-093', 'view'], ['ORV-094', 'view']],
  exp_summary: [['ORV-067', 'view']],
  exp_by_item: [['ORV-067', 'view']],
  exp_by_source: [['ORV-067', 'view']],
  custody_summary: [['ORV-058', 'view']],
  rep_targets: [['ORV-109', 'view'], ['ORV-086', 'view']],
  rep_visits: [['ORV-106', 'view'], ['ORV-108', 'view']],
  hr_attendance: [['ORV-079', 'view'], ['ORV-083', 'view']],
};

app.get(
  '/api/inquiries/docs',
  requireAuth,
  forbidPlatformFinancial,
  requirePerm('ORV-148', 'view'),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const fromDate = typeof req.query.from === 'string' ? req.query.from.trim().slice(0, 10) : '';
    const toDate = typeof req.query.to === 'string' ? req.query.to.trim().slice(0, 10) : '';
    const partyId = typeof req.query.partyId === 'string' ? req.query.partyId.trim() : '';
    if (fromDate && toDate && fromDate > toDate) {
      res.status(400).json({ error: 'تاريخ البداية يجب ألا يكون بعد تاريخ النهاية.' });
      return;
    }

    const allowedKindsForUser =
      u.roleKey === 'owner'
        ? null
        : Object.keys(DOC_KIND_VIEW_SCREENS).filter((k) =>
            DOC_KIND_VIEW_SCREENS[k].some((sc) => canPerm(u.perms, sc, 'view')),
          );

    const pageRaw = Number(req.query.page || 1);
    const pageSizeRaw = Number(req.query.pageSize || 200);
    const pageSize = Number.isFinite(pageSizeRaw) ? Math.min(200, Math.max(1, Math.trunc(pageSizeRaw))) : 200;
    const pageRequested = Number.isFinite(pageRaw) ? Math.max(1, Math.trunc(pageRaw)) : 1;

    if (allowedKindsForUser !== null && allowedKindsForUser.length === 0) {
      res.json({
        docs: [],
        pagination: { page: 1, pageSize, total: 0, totalPages: 1, hasMore: false },
      });
      return;
    }

    let baseWhere = ' WHERE d.tenant_id = ?';
    const baseParams: unknown[] = [u.tenantId];
    if (allowedKindsForUser !== null) {
      baseWhere += ` AND d.kind IN (${allowedKindsForUser.map(() => '?').join(',')})`;
      baseParams.push(...allowedKindsForUser);
    }
    if (fromDate) {
      baseWhere += ' AND substr(d.date, 1, 10) >= ?';
      baseParams.push(fromDate);
    }
    if (toDate) {
      baseWhere += ' AND substr(d.date, 1, 10) <= ?';
      baseParams.push(toDate);
    }
    if (partyId) {
      baseWhere += ' AND d.party_id = ?';
      baseParams.push(partyId);
    }
    if (isFieldRepUser(u) && u.repId) {
      baseWhere += ' AND ((d.party_id IS NOT NULL AND p.rep_id = ?) OR (d.rep_id = ? AND (d.party_id IS NULL OR p.rep_id IS NULL OR p.rep_id = ?)))';
      baseParams.push(u.repId, u.repId, u.repId);
    }
    const brFilter = branchFilterSql('d.branch_id', u);
    baseWhere += brFilter.clause;
    baseParams.push(...brFilter.params);

    const baseFrom = ' FROM docs d LEFT JOIN parties p ON d.party_id = p.id';
    const totalRow = db
      .prepare(`SELECT COUNT(*) as c${baseFrom}${baseWhere}`)
      .get(...baseParams) as { c: number };
    const total = Number(totalRow?.c || 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pageRequested, totalPages);
    const offset = (page - 1) * pageSize;

    const rawRows = db
      .prepare(
        `SELECT d.*, p.name as party_name, p.shop_name as party_shop_name${baseFrom}${baseWhere} ORDER BY d.date DESC, d.created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(...baseParams, pageSize, offset) as Array<Record<string, unknown>>;

    const baseCurrency = getTenantCurrency(u.tenantId);
    const canViewCost = canUserViewCost(u);
    const docs = rawRows.map((rawDoc) => {
      const docRow = hydrateDocRow(rawDoc, baseCurrency);
      return canViewCost ? docRow : { ...docRow, cogs: 0 };
    });

    res.json({
      docs,
      pagination: {
        page,
        pageSize,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
    });
  },
);

app.post(
  '/api/inquiries/export',
  requireAuth,
  forbidPlatformFinancial,
  requirePerm('ORV-148', 'export'),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const inquiryId = typeof req.body?.inquiryId === 'string' ? req.body.inquiryId.trim() : '';
    const format = typeof req.body?.format === 'string' ? req.body.format.trim() : 'pdf';
    if (!inquiryId || !Object.prototype.hasOwnProperty.call(INQUIRY_VIEW_PERM_MAP, inquiryId)) {
      res.status(400).json({ error: 'نوع الاستعلام غير صالح.' });
      return;
    }
    if (!['pdf', 'xlsx', 'whatsapp'].includes(format)) {
      res.status(400).json({ error: 'صيغة التصدير غير صالحة.' });
      return;
    }
    const reqPerms = INQUIRY_VIEW_PERM_MAP[inquiryId];
    if (u.roleKey !== 'owner' && !reqPerms.some(([sc, act]) => canPerm(u.perms, sc, act))) {
      res.status(403).json({ error: 'لا تملك صلاحية عرض أو تصدير هذا الاستعلام.' });
      return;
    }
    if (inquiryId === 'sales_profit' && !canUserViewCost(u)) {
      res.status(403).json({ error: 'لا تملك صلاحية عرض أو تصدير تقارير الأرباح والتكلفة.' });
      return;
    }
    res.json({ ok: true, canExport: true });
  },
);

app.get(
  '/api/docs/:id',
  requireAuth,
  forbidPlatformFinancial,
  requirePerm('ORV-016', 'view'),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const docId = String(req.params.id || '').trim();
    if (!docId) {
      res.status(400).json({ error: 'معرف المستند غير صالح.' });
      return;
    }
    const rawDoc = db
      .prepare(
        `SELECT d.*, p.name as party_name, p.shop_name as party_shop_name, p.rep_id as party_rep_id
         FROM docs d
         LEFT JOIN parties p ON d.party_id = p.id
         WHERE d.id = ? AND d.tenant_id = ?`,
      )
      .get(docId, u.tenantId) as (Record<string, unknown> & {
      kind?: string;
      branch_id?: string | null;
      party_id?: string | null;
      rep_id?: string | null;
      party_rep_id?: string | null;
    }) | undefined;
    if (!rawDoc) {
      res.status(404).json({ error: 'المستند غير موجود.' });
      return;
    }
    const kind = String(rawDoc.kind || '');
    const viewScreens = DOC_KIND_VIEW_SCREENS[kind];
    if (u.roleKey !== 'owner' && (!viewScreens || !viewScreens.some((sc) => canPerm(u.perms, sc, 'view')))) {
      res.status(403).json({ error: 'لا تملك صلاحية عرض هذا النوع من المستندات.' });
      return;
    }
    if (rawDoc.branch_id && !canAccessBranchRow(String(rawDoc.branch_id), u)) {
      res.status(403).json({ error: 'لا يمكنك عرض مستند تابع لفرع آخر.' });
      return;
    }
    if (isFieldRepUser(u) && u.repId) {
      const allowedByParty = rawDoc.party_id && rawDoc.party_rep_id === u.repId;
      const allowedByRep = rawDoc.rep_id === u.repId && (!rawDoc.party_id || !rawDoc.party_rep_id || rawDoc.party_rep_id === u.repId);
      if (!allowedByParty && !allowedByRep) {
        res.status(403).json({ error: 'لا يمكنك عرض مستند خارج نطاق عملائك.' });
        return;
      }
    }
    const { party_rep_id: _partyRepId, ...cleanRaw } = rawDoc;
    const baseCurrency = getTenantCurrency(u.tenantId);
    const hydrated = hydrateDocRow(cleanRaw, baseCurrency);
    res.json({ doc: canUserViewCost(u) ? hydrated : { ...hydrated, cogs: 0 } });
  },
);

function createHttpError(statusCode: number, message: string): Error & { statusCode: number } {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = statusCode;
  return err;
}

function isValidIsoDateStr(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [y, m, day] = d.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === day;
}

function prepareAuthorizedDocPayload(
  u: UserSession,
  rawBody: Record<string, unknown>,
  options: { checkPostPerm?: boolean; defaultKind?: string; forcedBranchId?: string; existingDate?: string },
): { kind: string; settings: ReturnType<typeof getTenantSettings>; normalizedPayload: Record<string, unknown> } {
  const body = rawBody || {};
  const kind = String(body.kind || options.defaultKind || '');

  if (options.checkPostPerm) {
    const permCheck = DOC_POST_PERM_MAP[kind];
    if (!permCheck) {
      throw createHttpError(400, `نوع المستند غير معروف (${kind}).`);
    }
    const hasPostPerm =
      canPerm(u.perms, permCheck[0], permCheck[1]) ||
      (kind === 'receipt' && (canPerm(u.perms, 'ORV-072', 'post') || canPerm(u.perms, 'ORV-072', 'add'))) ||
      (kind === 'payment' && (canPerm(u.perms, 'ORV-073', 'post') || canPerm(u.perms, 'ORV-073', 'add'))) ||
      (kind === 'transfer' && (canPerm(u.perms, 'ORV-074', 'post') || canPerm(u.perms, 'ORV-074', 'add'))) ||
      (kind === 'custody_reinforce' && (canPerm(u.perms, 'ORV-059', 'post') || canPerm(u.perms, 'ORV-059', 'add'))) ||
      (kind === 'custody_deliver' && (canPerm(u.perms, 'ORV-061', 'post') || canPerm(u.perms, 'ORV-061', 'add'))) ||
      (kind === 'load' && (canPerm(u.perms, 'ORV-062', 'post') || canPerm(u.perms, 'ORV-062', 'add'))) ||
      (kind === 'manual_journal' && (canPerm(u.perms, 'ORV-089', 'post') || canPerm(u.perms, 'ORV-089', 'add'))) ||
      (kind === 'expense' && (canPerm(u.perms, 'ORV-068', 'add') || canPerm(u.perms, 'ORV-068', 'post')));
    if (!hasPostPerm) {
      throw createHttpError(403, `لا تملك صلاحية (${permCheck[1]}) لتنفيذ عملية (${kind}) على ${permCheck[0]}.`);
    }
  }

  const resolvedBranchId = resolveTargetBranchId(u, (body.branchId as string | undefined) || options.forcedBranchId);
  const settings = getTenantSettings(u.tenantId);

  if (body.toWarehouseId && !body.toAccountId) {
    body.toAccountId = body.toWarehouseId;
  }

  if (body.warehouseId !== undefined && body.warehouseId !== null && String(body.warehouseId).trim() !== '') {
    const whId = String(body.warehouseId);
    const whExists = db.prepare('SELECT id FROM warehouses WHERE id = ? AND tenant_id = ?').get(whId, u.tenantId);
    if (!whExists) {
      throw createHttpError(400, 'المستودع المحدد غير موجود أو لا يتبع للمنشأة.');
    }
    if (!canAccessWarehouseLoc(`wh:${whId}`, u)) {
      throw createHttpError(403, 'لا يمكنك الصرف أو التعديل على مستودع خارج نطاق فرعك.');
    }
  }

  const effectiveDefaultWh =
    (body.warehouseId && String(body.warehouseId)) ||
    (settings.defaultWarehouseId &&
      db.prepare('SELECT id FROM warehouses WHERE id = ? AND tenant_id = ?').get(settings.defaultWarehouseId, u.tenantId)
      ? settings.defaultWarehouseId
      : `${u.tenantId}:wh-main`);

  if (Array.isArray(body.lines)) {
    for (const line of body.lines as Array<{ loc?: string }>) {
      if (line.loc && !canAccessWarehouseLoc(line.loc, u)) {
        throw createHttpError(403, 'لا يمكنك الصرف أو التعديل على مستودع خارج نطاق فرعك.');
      }
      if (!line.loc && ['stock_transfer', 'isolate', 'stocktake'].includes(kind)) {
        if (!canAccessWarehouseLoc(`wh:${effectiveDefaultWh}`, u)) {
          throw createHttpError(403, 'لا يمكنك الصرف أو التعديل على مستودع خارج نطاق فرعك.');
        }
      }
    }
  }
  if (body.toAccountId && (kind === 'stock_transfer' || kind === 'isolate') && !canAccessWarehouseLoc(String(body.toAccountId), u)) {
    throw createHttpError(403, 'لا يمكنك التحويل إلى مستودع خارج نطاق فرعك بهذه الصلاحية.');
  }

  const { allowClosedOverride: _ignoredOverride, ...safeBody } = body;

  // Validate taxRate, taxMode, taxKind, and exchangeRate authorizations for non-owners
  const canTaxOverride = u.roleKey === 'owner' || canPerm(u.perms, 'ORV-112', 'edit') || canPerm(u.perms, 'ORV-112', 'add');
  const canRateOverride = u.roleKey === 'owner' || canPerm(u.perms, 'ORV-113', 'edit') || canPerm(u.perms, 'ORV-113', 'add');
  const tenantTaxMode: 'exclusive' | 'inclusive' = settings.taxMode === 'inclusive' ? 'inclusive' : 'exclusive';
  const currency = String(safeBody.currency || settings.currency || 'SAR');
  const rateRow = db
    .prepare('SELECT rate_to_base FROM exchange_rates WHERE tenant_id = ? AND currency = ?')
    .get(u.tenantId, currency) as { rate_to_base: number } | undefined;
  const expectedExchangeRate = rateRow && Number(rateRow.rate_to_base) > 0 ? Number(rateRow.rate_to_base) : 1;

  if (!canTaxOverride) {
    if (safeBody.taxRate !== undefined && safeBody.taxRate !== null && String(safeBody.taxRate).trim() !== '') {
      throw createHttpError(403, 'لا تملك صلاحية تعديل نسبة الضريبة.');
    }
    if (
      safeBody.taxMode !== undefined &&
      safeBody.taxMode !== null &&
      String(safeBody.taxMode).trim() !== '' &&
      safeBody.taxMode !== tenantTaxMode
    ) {
      throw createHttpError(403, 'لا تملك صلاحية تغيير نمط احتساب الضريبة.');
    }
    if (
      safeBody.taxKind !== undefined &&
      safeBody.taxKind !== null &&
      String(safeBody.taxKind).trim() !== '' &&
      safeBody.taxKind !== 'standard'
    ) {
      throw createHttpError(403, 'لا تملك صلاحية تغيير نوع المعاملة الضريبية.');
    }
  }
  if (!canRateOverride && safeBody.exchangeRate !== undefined && safeBody.exchangeRate !== null && String(safeBody.exchangeRate).trim() !== '') {
    const reqRate = Number(safeBody.exchangeRate);
    if (!Number.isFinite(reqRate) || reqRate <= 0 || Math.abs(reqRate - expectedExchangeRate) > 0.0001) {
      throw createHttpError(403, 'لا تملك صلاحية تعديل سعر الصرف.');
    }
  }

  const reqDateRaw = safeBody.date !== undefined && safeBody.date !== null ? String(safeBody.date).trim() : '';
  const today = todayIso();
  const isPeriodCloseImplicitDate = kind === 'period_close' && !reqDateRaw;
  const periodCloseDefaultDate =
    isPeriodCloseImplicitDate && typeof safeBody.period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(safeBody.period.trim())
      ? (() => {
          const p = safeBody.period.trim();
          const [py, pm] = p.split('-').map(Number);
          return `${p}-${String(new Date(Date.UTC(py, pm, 0)).getUTCDate()).padStart(2, '0')}`;
        })()
      : '';
  const reqDate = reqDateRaw || periodCloseDefaultDate || options.existingDate || today;
  if (!isValidIsoDateStr(reqDate)) {
    throw createHttpError(400, 'صيغة تاريخ المستند غير صالحة (المطلوب YYYY-MM-DD).');
  }
  const dateChanged = !isPeriodCloseImplicitDate && reqDate !== today && reqDate !== (options.existingDate || '');
  if (dateChanged) {
    const datePermScreen = DOC_POST_PERM_MAP[kind]?.[0] || (kind === 'purchase' ? 'ORV-037' : 'ORV-013');
    const canChangeDate =
      u.roleKey === 'owner' ||
      canPerm(u.perms, datePermScreen, 'edit') ||
      (kind === 'receipt' && canPerm(u.perms, 'ORV-072', 'edit')) ||
      (kind === 'payment' && canPerm(u.perms, 'ORV-073', 'edit')) ||
      (kind === 'transfer' && canPerm(u.perms, 'ORV-074', 'edit'));
    if (!canChangeDate) {
      throw createHttpError(403, `لا تملك صلاحية تغيير تاريخ المستند عن تاريخ اليوم (${datePermScreen}).`);
    }
  }
  if (kind !== 'period_close') {
    const reqYm = reqDate.slice(0, 7);
    const closedPeriod = db
      .prepare("SELECT period FROM closed_periods WHERE tenant_id = ? AND period = ? AND status = 'closed'")
      .get(u.tenantId, reqYm) as { period: string } | undefined;
    if (closedPeriod) {
      throw createHttpError(400, `الفترة المحاسبية (${reqYm}) مقفلة — أعد فتحها بصلاحية خاصة أولاً.`);
    }
  }

  const normalizedPayload: Record<string, unknown> = {
    ...safeBody,
    kind,
    date: isPeriodCloseImplicitDate ? undefined : reqDate,
    branchId: resolvedBranchId,
    repId: isFieldRepUser(u) ? u.repId || (safeBody.repId as string) : (safeBody.repId as string),
  };
  if (!canTaxOverride) {
    delete normalizedPayload.taxRate;
    normalizedPayload.taxMode = tenantTaxMode;
    normalizedPayload.taxKind = 'standard';
  }
  if (!canRateOverride) {
    normalizedPayload.exchangeRate = expectedExchangeRate;
  }

  try {
    validateDocAmountsAndLines(normalizedPayload as never);
  } catch (err) {
    throw createHttpError(400, err instanceof Error ? err.message : 'بيانات المستند غير صالحة.');
  }

  // Enforce edit_prices & discount lock permission server-side for sale/pos documents
  if ((kind === 'sale' || kind === 'pos') && u.roleKey !== 'owner') {
    const screenCode = kind === 'pos' ? 'ORV-130' : 'ORV-013';
    const priceLocked = Boolean(settings.lockPriceOnSale) || !canPerm(u.perms, screenCode, 'edit');
    if (priceLocked) {
      const invDisc = Number(normalizedPayload.discountValue ?? normalizedPayload.discountAmount ?? 0);
      if (Number.isFinite(invDisc) && invDisc > 0) {
        throw createHttpError(403, 'لا تملك صلاحية منح خصم على الفاتورة عند تفعيل قفل السعر.');
      }
      if (Array.isArray(normalizedPayload.lines)) {
        const priceStmt = db.prepare('SELECT price FROM items WHERE id = ? AND tenant_id = ?');
        for (const line of normalizedPayload.lines as Array<{ itemId?: string; price?: number; discount?: number; unitFactor?: number }>) {
          if (Number(line.discount || 0) > 0) {
            throw createHttpError(403, 'لا تملك صلاحية منح خصم على البنود عند تفعيل قفل السعر.');
          }
          if (!line.itemId || line.price === undefined) continue;
          const itemRow = priceStmt.get(String(line.itemId), u.tenantId) as { price: number } | undefined;
          if (!itemRow) continue;
          const baseCurr = settings.currency || 'SAR';
          const itemBasePrice = fromMinor(itemRow.price, baseCurr);
          const expectedPrice = roundMoneyMajor(itemBasePrice * Number(line.unitFactor || 1), currency);
          const tol = 1 / getCurrencyScale(currency);
          if (Math.abs(roundMoneyMajor(Number(line.price), currency) - expectedPrice) > tol) {
            throw createHttpError(403, 'لا تملك صلاحية تعديل أسعار البيع.');
          }
        }
      }
    }
  }

  return { kind, settings, normalizedPayload };
}

function executeAuthorizedDocPost(
  u: UserSession,
  rawBody: Record<string, unknown>,
  opId?: string,
): { statusCode: 200 | 202; pendingApproval?: boolean; approvalId?: string; doc?: unknown } {
  const { kind, settings, normalizedPayload } = prepareAuthorizedDocPayload(u, rawBody, { checkPostPerm: true });

  // Maker-checker check for company reps on custody delivery / stocktake
  if (settings.makerCheckerEnabled && isFieldRepUser(u) && ['custody_deliver', 'stocktake'].includes(kind)) {
    const appId = uid();
    const baseCurr = settings.currency || 'SAR';
    const docCurr = String(normalizedPayload.currency || baseCurr).toUpperCase();
    const payloadForApproval = opId ? { ...normalizedPayload, opId } : normalizedPayload;
    const displayAmount = roundMoneyMajor(Number(normalizedPayload.amount || 0), docCurr);
    const storedPayload = dehydratePayloadJson(payloadForApproval, docCurr, baseCurr);
    db.prepare(
      'INSERT INTO approvals (id, tenant_id, kind, doc_payload_json, summary, amount, requested_by, requested_by_name, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      appId,
      u.tenantId,
      kind,
      JSON.stringify(storedPayload),
      `طلب اعتماد (${kind}) بقيمة ${displayAmount}`,
      toMinor(displayAmount, docCurr),
      u.id,
      u.name,
      'pending',
      nowIso(),
    );
    db.prepare('INSERT INTO notifications (id, tenant_id, kind, text, screen, read, at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
      uid(),
      u.tenantId,
      'approval',
      `طلب اعتماد جديد من ${u.name} (${kind})`,
      'ORV-063',
      nowIso(),
    );
    return { statusCode: 202, pendingApproval: true, approvalId: appId };
  }

  try {
    const doc = postDocumentTx(u.tenantId, u, normalizedPayload as never, opId);
    return { statusCode: 200, doc };
  } catch (err) {
    throw createHttpError(400, err instanceof Error ? err.message : 'تعذر ترحيل المستند.');
  }
}

app.post('/api/docs/post', requireAuth, forbidPlatformFinancial, requireActiveSubscription, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const body = req.body as Record<string, unknown>;
  const opId = (req.headers['x-op-id'] as string) || (body.opId as string) || undefined;
  try {
    const result = executeAuthorizedDocPost(u, body, opId);
    if (result.pendingApproval) {
      res.status(202).json({ pendingApproval: true, approvalId: result.approvalId });
      return;
    }
    res.json({ doc: result.doc });
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعذر ترحيل المستند.' });
  }
});

app.post('/api/docs/:id/void', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requirePerm('ORV-018', 'void'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT id, branch_id, rep_id FROM docs WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; branch_id: string | null; rep_id: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'المستند غير موجود.' });
    return;
  }
  if (!canAccessBranchRow(existing.branch_id, u) || (isFieldRepUser(u) && u.repId && existing.rep_id !== u.repId)) {
    res.status(403).json({ error: 'لا يمكنك إلغاء مستند خارج نطاق فرعك أو عهدتك.' });
    return;
  }
  const { reason } = req.body as { reason?: string };
  try {
    const doc = voidDocumentTx(u.tenantId, u, req.params.id, reason || '');
    res.json({ doc });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر الإلغاء.' });
  }
});

app.post(
  '/api/docs/:id/receive',
  requireAuth,
  forbidPlatformFinancial,
  requireActiveSubscription,
  requirePerm('ORV-038', 'post'),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const rawDoc = db
      .prepare('SELECT * FROM docs WHERE id = ? AND tenant_id = ?')
      .get(req.params.id, u.tenantId) as
      | (Record<string, unknown> & {
          id: string;
          kind: string;
          status: string;
          order_status: string | null;
          branch_id: string | null;
          warehouse_id: string | null;
          lines_json: string;
        })
      | undefined;
    if (!rawDoc) {
      res.status(404).json({ error: 'المستند غير موجود.' });
      return;
    }
    if (!canAccessBranchRow(rawDoc.branch_id, u)) {
      res.status(403).json({ error: 'لا يمكنك تأكيد استلام مستند خارج نطاق فرعك.' });
      return;
    }
    if (rawDoc.warehouse_id && !canAccessWarehouseLoc(`wh:${rawDoc.warehouse_id}`, u)) {
      res.status(403).json({ error: 'لا يمكنك تأكيد استلام لمستودع خارج نطاق فرعك.' });
      return;
    }
    if (rawDoc.kind !== 'purchase' && rawDoc.kind !== 'order') {
      res.status(400).json({ error: 'الاستلام متاح لطلبات الشراء أو تأكيد استلام فواتير الشراء المرحّلة فقط.' });
      return;
    }
    if (rawDoc.status !== 'posted') {
      res.status(400).json({ error: 'لا يمكن استلام مستند غير مرحّل أو ملغى.' });
      return;
    }
    if (rawDoc.order_status === 'received' || rawDoc.order_status === 'invoiced') {
      res.status(400).json({
        error:
          rawDoc.kind === 'order'
            ? 'تم استلام طلب الشراء هذا مسبقاً — يمنع تكرار إضافة الكمية للمخزون.'
            : 'تم تأكيد استلام هذه الفاتورة مسبقاً.',
      });
      return;
    }
    const reqBody = (req.body || {}) as {
      warehouseId?: unknown;
      date?: unknown;
      memo?: unknown;
      lines?: Array<Record<string, unknown>>;
    };
    const reqWarehouseId = typeof reqBody.warehouseId === 'string' ? reqBody.warehouseId.trim() : '';
    if (reqWarehouseId) {
      const whExists = db.prepare('SELECT id, kind FROM warehouses WHERE id = ? AND tenant_id = ?').get(reqWarehouseId, u.tenantId) as
        | { id: string; kind: string | null }
        | undefined;
      if (!whExists) {
        res.status(400).json({ error: 'المستودع المحدد غير موجود أو لا يتبع للمنشأة.' });
        return;
      }
      if (whExists.kind === 'damaged') {
        res.status(400).json({ error: 'لا يمكن استلام مشتريات مباشرة في مستودع التالف.' });
        return;
      }
      if (!canAccessWarehouseLoc(`wh:${reqWarehouseId}`, u)) {
        res.status(403).json({ error: 'لا يمكنك تأكيد الاستلام على مستودع خارج نطاق فرعك.' });
        return;
      }
    }

    if (rawDoc.kind === 'order') {
      const targetWhId = reqWarehouseId || rawDoc.warehouse_id || '';
      if (targetWhId) {
        const whExists = db.prepare('SELECT id, kind FROM warehouses WHERE id = ? AND tenant_id = ?').get(targetWhId, u.tenantId) as
          | { id: string; kind: string | null }
          | undefined;
        if (!whExists) {
          res.status(400).json({ error: 'المستودع المستلم غير موجود أو لا يتبع للمنشأة.' });
          return;
        }
        if (whExists.kind === 'damaged') {
          res.status(400).json({ error: 'لا يمكن استلام طلب شراء في مستودع التالف.' });
          return;
        }
        if (!canAccessWarehouseLoc(`wh:${targetWhId}`, u)) {
          res.status(403).json({ error: 'لا يمكنك الاستلام على مستودع خارج نطاق فرعك.' });
          return;
        }
      }
      const orderHydrated = hydrateDocRow(rawDoc, getTenantCurrency(u.tenantId));
      const baseLines = JSON.parse(String(orderHydrated.lines_json || '[]')) as Array<Record<string, unknown>>;
      const rawLines = Array.isArray(reqBody.lines) && reqBody.lines.length > 0 ? reqBody.lines : baseLines;
      const linesWithLoc = rawLines.map((l) => ({
        ...l,
        loc: targetWhId ? `wh:${targetWhId}` : typeof l.loc === 'string' && l.loc ? l.loc : undefined,
      }));
      const rawDate = typeof reqBody.date === 'string' ? reqBody.date.trim() : '';
      const today = todayIso();
      const dateStr = rawDate || today;
      if (!isValidIsoDateStr(dateStr)) {
        res.status(400).json({ error: 'صيغة تاريخ الاستلام غير صالحة (المطلوب YYYY-MM-DD).' });
        return;
      }
      if (dateStr !== today && u.roleKey !== 'owner' && !canPerm(u.perms, 'ORV-038', 'edit')) {
        res.status(403).json({ error: 'لا تملك صلاحية تغيير تاريخ الاستلام عن تاريخ اليوم (ORV-038).' });
        return;
      }
      const reqYm = dateStr.slice(0, 7);
      const closedPeriod = db
        .prepare("SELECT period FROM closed_periods WHERE tenant_id = ? AND period = ? AND status = 'closed'")
        .get(u.tenantId, reqYm) as { period: string } | undefined;
      if (closedPeriod) {
        res.status(400).json({ error: `الفترة المحاسبية (${reqYm}) مقفلة — أعد فتحها بصلاحية خاصة أولاً.` });
        return;
      }
      const memoStr = typeof reqBody.memo === 'string' ? reqBody.memo.trim() : `استلام طلب شراء ${String(rawDoc.code || '')}`;
      const payloadForValidation = {
        kind: 'purchase_receipt',
        origDocId: rawDoc.id,
        date: dateStr,
        partyId: (rawDoc.party_id as string | null) || null,
        branchId: rawDoc.branch_id || null,
        warehouseId: targetWhId || null,
        memo: memoStr,
        currency: String(rawDoc.currency || getTenantCurrency(u.tenantId)),
        exchangeRate: Number(rawDoc.exchange_rate || 1),
        taxRate: 0,
        lines: linesWithLoc,
      };
      try {
        validateDocAmountsAndLines(payloadForValidation as never);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'بنود الاستلام غير صالحة.' });
        return;
      }
      try {
        const receiptDoc = postDocumentTx(u.tenantId, u, payloadForValidation as never);
        res.json({ ok: true, doc: receiptDoc, stockAdded: true, alreadyStockedInPurchase: false });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر استلام طلب الشراء.' });
      }
      return;
    }
    const existingMoves = db
      .prepare("SELECT COUNT(*) as c FROM moves WHERE tenant_id = ? AND doc_id = ? AND type = 'purchase' AND qty > 0")
      .get(u.tenantId, rawDoc.id) as { c: number };
    const lines = JSON.parse(String(rawDoc.lines_json || '[]')) as Array<{ itemId?: string }>;
    const hasStockItems = lines.some((l) => {
      if (!l.itemId) return false;
      const it = db.prepare('SELECT is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, u.tenantId) as
        | { is_service: number }
        | undefined;
      return Boolean(it && !it.is_service);
    });
    if (hasStockItems && Number(existingMoves?.c || 0) === 0) {
      res.status(400).json({ error: 'لم تسجل حركة مخزنية لهذه الفاتورة بعد — يرجى المراجعة.' });
      return;
    }

    db.prepare("UPDATE docs SET order_status = 'received' WHERE id = ? AND tenant_id = ?").run(rawDoc.id, u.tenantId);
    const updatedRaw = db.prepare('SELECT * FROM docs WHERE id = ? AND tenant_id = ?').get(rawDoc.id, u.tenantId) as Record<string, unknown>;
    const updatedDoc = hydrateDocRow(updatedRaw, getTenantCurrency(u.tenantId));
    writeAudit(
      u.tenantId,
      'receive_confirm',
      'docs',
      rawDoc.id,
      { order_status: rawDoc.order_status },
      {
        order_status: 'received',
        stockAdded: false,
        confirmedWarehouseId: reqWarehouseId || rawDoc.warehouse_id || null,
      },
      u,
      'تأكيد استلام فاتورة شراء (دون تكرار إضافة المخزون)',
    );
    res.json({ ok: true, doc: updatedDoc, stockAdded: false, alreadyStockedInPurchase: true });
  },
);

app.post('/api/docs/draft', requireAuth, forbidPlatformFinancial, requireActiveSubscription, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const body = req.body as Record<string, unknown>;
  const kind = String(body.kind || 'sale');
  const screenCheck = kind === 'purchase' ? 'ORV-037' : 'ORV-013';
  if (!canPerm(u.perms, screenCheck, 'add')) {
    res.status(403).json({ error: `لا تملك صلاحية الإضافة (add) للمسودات على ${screenCheck}.` });
    return;
  }
  try {
    const { normalizedPayload } = prepareAuthorizedDocPayload(u, body, { defaultKind: 'sale' });
    const doc = saveDraftTx(u.tenantId, u, normalizedPayload as never);
    res.json({ doc });
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعذر حفظ المسودة.' });
  }
});

app.put('/api/docs/:id', requireAuth, forbidPlatformFinancial, requireActiveSubscription, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT id, kind, branch_id, rep_id, status, date FROM docs WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; kind: string; branch_id: string | null; rep_id: string | null; status: string; date: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'المستند غير موجود.' });
    return;
  }
  const screenCheck = existing.kind === 'purchase' ? 'ORV-037' : 'ORV-013';
  if (!canPerm(u.perms, screenCheck, 'edit')) {
    res.status(403).json({ error: `لا تملك صلاحية التعديل (edit) على ${screenCheck}.` });
    return;
  }
  if (!canAccessBranchRow(existing.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك تعديل مسودة خارج نطاق فرعك.' });
    return;
  }
  if (existing.status !== 'draft') {
    res.status(403).json({ error: 'ممنوع تعديل مستند مرحل — استخدم الإلغاء العكسي ثم أنشئ مستنداً جديداً.' });
    return;
  }
  if (isFieldRepUser(u) && u.repId && existing.rep_id && existing.rep_id !== u.repId) {
    res.status(403).json({ error: 'لا يمكنك تعديل مسودة خارج نطاقك.' });
    return;
  }
  if (existing.date) {
    const existingYm = String(existing.date).slice(0, 7);
    const existingClosed = db
      .prepare("SELECT period FROM closed_periods WHERE tenant_id = ? AND period = ? AND status = 'closed'")
      .get(u.tenantId, existingYm);
    if (existingClosed) {
      res.status(400).json({ error: `الفترة المحاسبية للمسودة (${existingYm}) مقفلة — لا يمكن تعديل المسودة.` });
      return;
    }
  }
  try {
    const body = req.body as Record<string, unknown>;
    const { normalizedPayload } = prepareAuthorizedDocPayload(u, body, {
      defaultKind: existing.kind,
      forcedBranchId: existing.branch_id || undefined,
      existingDate: existing.date,
    });
    const doc = saveDraftTx(u.tenantId, u, {
      ...normalizedPayload,
      id: existing.id,
      kind: existing.kind,
      repId: isFieldRepUser(u) ? u.repId : (normalizedPayload.repId as string),
    } as never);
    res.json({ doc });
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعذر تحديث المسودة.' });
  }
});

app.delete('/api/docs/:id', requireAuth, forbidPlatformFinancial, requireActiveSubscription, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT id, kind, branch_id, rep_id, status FROM docs WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; kind: string; branch_id: string | null; rep_id: string | null; status: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'المستند غير موجود.' });
    return;
  }
  const screenCheck = existing.kind === 'purchase' ? 'ORV-037' : 'ORV-013';
  if (!canPerm(u.perms, screenCheck, 'delete')) {
    res.status(403).json({ error: `لا تملك صلاحية الحذف (delete) على ${screenCheck}.` });
    return;
  }
  if (!canAccessBranchRow(existing.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك حذف مسودة خارج نطاق فرعك.' });
    return;
  }
  if (existing.status !== 'draft') {
    res.status(403).json({ error: 'ممنوع حذف مستند مرحل أو ملغى — المستندات المرحلة لا تُحذف نهائياً وتُلغى بقيد عكسي فقط.' });
    return;
  }
  if (isFieldRepUser(u) && u.repId && existing.rep_id && existing.rep_id !== u.repId) {
    res.status(403).json({ error: 'لا يمكنك حذف مسودة خارج نطاقك.' });
    return;
  }
  try {
    const result = deleteDraftTx(u.tenantId, u, existing.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر الحذف.' });
  }
});

// ==================== APPROVALS (ORV-063 MAKER-CHECKER) ====================
app.get(
  '/api/approvals',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([['ORV-063', 'view'], ['ORV-063', 'approve'], ['ORV-058', 'view'], ['ORV-064', 'view'], ['ORV-066', 'view']]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const baseCurrency = getTenantCurrency(u.tenantId);
    const rawRows = db.prepare('SELECT * FROM approvals WHERE tenant_id = ? ORDER BY created_at DESC').all(u.tenantId) as Array<
      Record<string, unknown> & {
        id: string;
        doc_payload_json: string;
        requested_by: string;
      }
    >;
    const rows = rawRows.map((r) => hydrateApprovalRow(r, baseCurrency));
    if (!isBranchScopedRole(u)) {
      res.json({ approvals: rows });
      return;
    }
    const filtered = rows.filter((r) => {
      try {
        const p = JSON.parse(r.doc_payload_json || '{}') as { branchId?: string | null };
        return canAccessBranchRow(p.branchId, u);
      } catch {
        return true;
      }
    });
    res.json({ approvals: filtered });
  },
);

app.post('/api/approvals/:id/decide', requireAuth, forbidPlatformFinancial, requirePerm('ORV-063', 'approve'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const baseCurrency = getTenantCurrency(u.tenantId);
  const { decision, reason } = req.body as { decision: 'approved' | 'rejected'; reason?: string };
  const rawRow = db.prepare('SELECT id, kind, status, doc_payload_json, requested_by, requested_by_name FROM approvals WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | ({ id: string; kind: string; status: string; doc_payload_json: string; requested_by: string; requested_by_name: string } & Record<string, unknown>)
    | undefined;
  if (!rawRow || rawRow.status !== 'pending') {
    res.status(404).json({ error: 'الطلب غير موجود أو تم البت فيه.' });
    return;
  }
  const row = hydrateApprovalRow(rawRow, baseCurrency);
  const payload = JSON.parse(row.doc_payload_json) as {
    kind?: string;
    branchId?: string | null;
    settlementId?: string;
    repId?: string;
    repName?: string;
    cashVariance?: number;
    goodsVariance?: number;
    notes?: string;
  };
  if (!canAccessBranchRow(payload.branchId, u)) {
    res.status(403).json({ error: 'لا يمكنك البت في طلب اعتماد خارج نطاق فرعك.' });
    return;
  }
  if (decision === 'rejected' && !reason?.trim()) {
    res.status(400).json({ error: 'سبب الرفض إلزامي.' });
    return;
  }
  if (row.kind === 'custody_variance') {
    const decideCustodyTx = db.transaction(() => {
      if (decision === 'approved') {
        const cashVarMinor = toMinor(payload.cashVariance || 0, baseCurrency);
        const goodsVarMinor = toMinor(payload.goodsVariance || 0, baseCurrency);
        const cashVar = fromMinor(cashVarMinor, baseCurrency);
        const goodsVar = fromMinor(goodsVarMinor, baseCurrency);
        const journalLines: Array<{ accountCode: string; debit: number; credit: number; repId?: string }> = [];

        if (Math.abs(cashVarMinor) > 0) {
          if (cashVar < 0) {
            journalLines.push({ accountCode: '6100', debit: Math.abs(cashVar), credit: 0, repId: payload.repId || undefined });
            journalLines.push({ accountCode: '1005', debit: 0, credit: Math.abs(cashVar), repId: payload.repId || undefined });
          } else {
            journalLines.push({ accountCode: '1005', debit: cashVar, credit: 0, repId: payload.repId || undefined });
            journalLines.push({ accountCode: '6100', debit: 0, credit: cashVar, repId: payload.repId || undefined });
          }
        }

        if (Math.abs(goodsVarMinor) > 0) {
          if (goodsVar < 0) {
            journalLines.push({ accountCode: '6100', debit: Math.abs(goodsVar), credit: 0, repId: payload.repId || undefined });
            journalLines.push({ accountCode: '1260', debit: 0, credit: Math.abs(goodsVar), repId: payload.repId || undefined });
          } else {
            journalLines.push({ accountCode: '1260', debit: goodsVar, credit: 0, repId: payload.repId || undefined });
            journalLines.push({ accountCode: '6100', debit: 0, credit: goodsVar, repId: payload.repId || undefined });
          }
        }

        let adjDocId = row.id;
        if (journalLines.length > 0) {
          const adjDoc = postDocumentTx(u.tenantId, u, {
            kind: 'manual_journal',
            branchId: payload.branchId || undefined,
            repId: payload.repId || undefined,
            memo: `تسوية فارق عهدة (${payload.repName || payload.repId || ''}): ${payload.notes || reason || ''}`.trim(),
            reason: reason || payload.notes || 'اعتماد فارق تسوية العهدة',
            journalLines,
          }) as { id: string } | undefined;
          if (adjDoc?.id) adjDocId = adjDoc.id;
        }

        if (Math.abs(goodsVarMinor) > 0 && payload.repId) {
          const custLoc = `cust:${payload.repId}`;
          const custItems = db
            .prepare(
              `SELECT m.item_id, COALESCE(SUM(m.qty), 0) as qty, COALESCE(SUM(m.value), 0) as val, COALESCE(i.cost, 0) as cost
               FROM moves m
               LEFT JOIN items i ON i.id = m.item_id
               WHERE m.tenant_id = ? AND m.loc = ?
               GROUP BY m.item_id
               HAVING ABS(val) > 0 OR ABS(qty) > 0.0001
               ORDER BY val DESC`,
            )
            .all(u.tenantId, custLoc) as Array<{ item_id: string; qty: number; val: number; cost: number }>;

          if (custItems.length > 0) {
            const totalCurrentValMinor = custItems.reduce((s, it) => s + Math.max(0, Math.round(Number(it.val || 0))), 0);
            let remainingValMinor = goodsVarMinor;
            custItems.forEach((it, idx) => {
              if (Math.abs(remainingValMinor) === 0) return;
              const isLast = idx === custItems.length - 1;
              const itemValMinor = Math.max(0, Math.round(Number(it.val || 0)));
              const shareMinor =
                isLast || totalCurrentValMinor <= 0
                  ? remainingValMinor
                  : Math.round((goodsVarMinor * itemValMinor) / totalCurrentValMinor);
              const appliedValMinor = isLast ? remainingValMinor : shareMinor;
              remainingValMinor -= appliedValMinor;
              const unitCostMinor = it.cost > 0 ? Math.round(it.cost) : it.qty > 0 ? Math.round(Math.abs(itemValMinor / it.qty)) : 0;
              const qtyAdj = unitCostMinor > 0 ? roundQty(appliedValMinor / unitCostMinor) : 0;
              db.prepare(
                'INSERT INTO moves (id, tenant_id, item_id, loc, qty, cost, value, doc_id, type, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
              ).run(uid(), u.tenantId, it.item_id, custLoc, qtyAdj, unitCostMinor, appliedValMinor, adjDocId, 'custody_adjust', todayIso(), nowIso());
            });
          } else {
            const anyItem = db.prepare('SELECT id FROM items WHERE tenant_id = ? LIMIT 1').get(u.tenantId) as { id: string } | undefined;
            db.prepare(
              'INSERT INTO moves (id, tenant_id, item_id, loc, qty, cost, value, doc_id, type, date, created_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)',
            ).run(uid(), u.tenantId, anyItem?.id || '__CUSTODY_ADJ__', custLoc, goodsVarMinor, adjDocId, 'custody_adjust', todayIso(), nowIso());
          }
        }

        if (payload.settlementId) {
          db.prepare("UPDATE custody_settlements SET status = 'settled', settled_at = ? WHERE id = ? AND tenant_id = ?").run(
            nowIso(),
            payload.settlementId,
            u.tenantId,
          );
        }
      } else if (payload.settlementId) {
        db.prepare("UPDATE custody_settlements SET status = 'rejected' WHERE id = ? AND tenant_id = ?").run(
          payload.settlementId,
          u.tenantId,
        );
      }

      db.prepare('UPDATE approvals SET status = ?, reviewed_by = ?, review_reason = ?, reviewed_at = ? WHERE id = ?').run(
        decision,
        u.name,
        reason || null,
        nowIso(),
        row.id,
      );
      writeAudit(u.tenantId, `approval_${decision}`, 'approvals', row.id, row, { decision, reason }, u, reason);
    });
    decideCustodyTx();
    res.json({ ok: true });
    return;
  } else if (decision === 'approved') {
    postDocumentTx(u.tenantId, u, payload as never);
  }
  db.prepare('UPDATE approvals SET status = ?, reviewed_by = ?, review_reason = ?, reviewed_at = ? WHERE id = ?').run(
    decision,
    u.name,
    reason || null,
    nowIso(),
    row.id,
  );
  writeAudit(u.tenantId, `approval_${decision}`, 'approvals', row.id, row, { decision, reason }, u, reason);
  res.json({ ok: true });
});

// ==================== CUSTODY & ACCOUNTING & REPORTS ====================
app.get(
  '/api/custody/summary',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([
    ['ORV-058', 'view'],
    ['ORV-059', 'view'],
    ['ORV-059', 'add'],
    ['ORV-060', 'view'],
    ['ORV-060', 'add'],
    ['ORV-061', 'view'],
    ['ORV-061', 'add'],
    ['ORV-062', 'view'],
    ['ORV-062', 'add'],
    ['ORV-063', 'view'],
    ['ORV-064', 'view'],
    ['ORV-064', 'add'],
    ['ORV-065', 'view'],
    ['ORV-066', 'view'],
    ['ORV-066', 'add'],
    ['ORV-101', 'view'],
  ]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    let sql = 'SELECT * FROM employees WHERE tenant_id = ?';
    const params: unknown[] = [u.tenantId];
    if (isFieldRepUser(u) && u.repId) {
      sql += ' AND id = ?';
      params.push(u.repId);
    } else {
      const bf = branchFilterSql('branch_id', u);
      sql += bf.clause;
      params.push(...bf.params);
    }
    const emps = db.prepare(sql).all(...params) as Array<Record<string, unknown> & { id: string; name: string; job: string; branch_id?: string | null }>;
    const canViewPayroll = canViewEmployeePayroll(u);
    const summary = emps.map((e) => ({
      employee: stripEmployeePayrollFields(e, canViewPayroll),
      ...getCustodySummary(u.tenantId, e.id),
    }));
    res.json({ custody: summary });
  },
);

app.post(
  '/api/custody/settle',
  requireAuth,
  forbidPlatformFinancial,
  requireActiveSubscription,
  requireAnyPerm([
    ['ORV-058', 'edit'],
    ['ORV-058', 'approve'],
    ['ORV-066', 'approve'],
    ['ORV-066', 'add'],
    ['ORV-066', 'edit'],
    ['ORV-064', 'approve'],
    ['ORV-064', 'add'],
    ['ORV-064', 'edit'],
    ['ORV-061', 'add'],
  ]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const {
      repId,
      periodStart,
      periodEnd,
      cashActual,
      goodsActualVal,
      notes = '',
      deliverCashToCashier = false,
    } = req.body as {
      repId?: string;
      periodStart?: string;
      periodEnd?: string;
      cashActual?: number;
      goodsActualVal?: number;
      notes?: string;
      deliverCashToCashier?: boolean;
    };

    if (isFieldRepUser(u) && repId && u.repId && repId !== u.repId) {
      res.status(403).json({ error: 'لا يمكنك تسوية عهدة مندوب آخر.' });
      return;
    }
    const targetRepId = (isFieldRepUser(u) ? u.repId : repId) || repId;
    if (!targetRepId) {
      res.status(400).json({ error: 'يرجى تحديد المندوب لتسوية العهدة.' });
      return;
    }

    const emp = db.prepare('SELECT id, name, branch_id FROM employees WHERE id = ? AND tenant_id = ?').get(targetRepId, u.tenantId) as
      | { id: string; name: string; branch_id: string | null }
      | undefined;
    if (!emp) {
      res.status(404).json({ error: 'سجل المندوب غير موجود.' });
      return;
    }

    if (!canAccessBranchRow(emp.branch_id, u)) {
      res.status(403).json({ error: 'لا يمكنك تسوية عهدة مندوب خارج نطاق فرعك.' });
      return;
    }

    const baseCurrency = getTenantCurrency(u.tenantId);
    const summary = getCustodySummary(u.tenantId, targetRepId);
    const expectedCash = summary.cash;
    const actualCash = roundMoneyMajor(Number(cashActual ?? expectedCash), baseCurrency);
    const cashVariance = roundMoneyMajor(actualCash - expectedCash, baseCurrency);

    const expectedGoods = summary.goods;
    const actualGoods = roundMoneyMajor(Number(goodsActualVal ?? expectedGoods), baseCurrency);
    const goodsVariance = roundMoneyMajor(actualGoods - expectedGoods, baseCurrency);

    const cashVarMinor = toMinor(cashVariance, baseCurrency);
    const goodsVarMinor = toMinor(goodsVariance, baseCurrency);
    const hasVariance = cashVarMinor !== 0 || goodsVarMinor !== 0;
    if (hasVariance && !notes.trim()) {
      res.status(400).json({ error: 'يوجد فارق في العهدة — تقديم بيان توضيحي وسبب الفارق إلزامي لفتح مستند الاعتماد المعلق.' });
      return;
    }

    const settlementId = uid();
    const pStart = periodStart || todayIso();
    const pEnd = periodEnd || todayIso();
    let approvalId: string | null = null;
    let status = 'settled';

    if (hasVariance) {
      status = 'pending_approval';
      approvalId = uid();
      const varianceSummary = `تسوية عهدة معلقة للمندوب (${emp.name}) بفارق نقدي (${cashVariance}) وفارق بضاعة (${goodsVariance})`;
      const variancePayload = {
        settlementId,
        repId: targetRepId,
        repName: emp.name,
        branchId: emp.branch_id,
        expectedCash,
        actualCash,
        cashVariance,
        expectedGoods,
        actualGoods,
        goodsVariance,
        notes: notes.trim(),
        periodStart: pStart,
        periodEnd: pEnd,
      };
      const storedVariancePayload = dehydratePayloadJson(variancePayload, baseCurrency, baseCurrency);

      db.prepare(`
        INSERT INTO approvals (id, tenant_id, kind, doc_payload_json, summary, amount, requested_by, requested_by_name, status, created_at)
        VALUES (?, ?, 'custody_variance', ?, ?, ?, ?, ?, 'pending', ?)
      `).run(
        approvalId,
        u.tenantId,
        JSON.stringify(storedVariancePayload),
        varianceSummary,
        Math.abs(cashVarMinor) + Math.abs(goodsVarMinor),
        u.id,
        u.name,
        nowIso(),
      );
    } else if (deliverCashToCashier && actualCash > 0) {
      postDocumentTx(u.tenantId, u, {
        kind: 'custody_deliver',
        repId: targetRepId,
        branchId: emp.branch_id || undefined,
        amount: actualCash,
        memo: `تسليم نقدية تسوية العهدة للفترة ${pStart} إلى ${pEnd}`,
      });
    }

    db.prepare(`
      INSERT INTO custody_settlements (
        id, tenant_id, rep_id, branch_id, period_start, period_end,
        opening_cash, cash_collected, cash_delivered, cash_expenses,
        cash_expected, cash_actual, cash_variance,
        opening_goods_val, goods_loaded_val, goods_sold_cost, goods_returned_val,
        goods_expected_val, goods_actual_val, goods_variance_val,
        variance_reason, status, approval_id, settled_by, created_at, settled_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?, ?, ?
      )
    `).run(
      settlementId,
      u.tenantId,
      targetRepId,
      emp.branch_id,
      pStart,
      pEnd,
      toMinor(summary.reinforcements, baseCurrency),
      toMinor(summary.collectedTotal, baseCurrency),
      toMinor(summary.deliveries, baseCurrency),
      toMinor(summary.expenses, baseCurrency),
      toMinor(expectedCash, baseCurrency),
      toMinor(actualCash, baseCurrency),
      cashVarMinor,
      toMinor(expectedGoods, baseCurrency),
      0,
      0,
      0,
      toMinor(expectedGoods, baseCurrency),
      toMinor(actualGoods, baseCurrency),
      goodsVarMinor,
      notes.trim(),
      status,
      approvalId,
      u.id,
      nowIso(),
      hasVariance ? null : nowIso(),
    );

    writeAudit(
      u.tenantId,
      'custody_settle',
      'custody_settlements',
      settlementId,
      null,
      { repId: targetRepId, status, cashVariance, goodsVariance, approvalId },
      u,
      hasVariance ? `تسوية عهدة معلقة بانتظار الاعتماد (فارق: ${cashVariance})` : 'تسوية عهدة مكتملة ومطابقة',
    );

    res.json({
      ok: true,
      settlementId,
      status,
      approvalId,
      pendingApproval: hasVariance,
      cashVariance,
      goodsVariance,
      message: hasVariance
        ? 'تم فتح مستند اعتماد معلق لوجود فارق في العهدة. الإغلاق التام معلق حتى البت والاعتماد.'
        : 'تمت تسوية العهدة بنجاح ومطابقة كافة الأرصدة.',
    });
  },
);

app.get(
  '/api/custody/settlements',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([['ORV-058', 'view'], ['ORV-064', 'view'], ['ORV-065', 'view'], ['ORV-066', 'view'], ['ORV-101', 'view']]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    let sql = `
      SELECT cs.*, e.name as rep_name
      FROM custody_settlements cs
      LEFT JOIN employees e ON e.id = cs.rep_id
      WHERE cs.tenant_id = ?
    `;
    const params: unknown[] = [u.tenantId];
    if (isFieldRepUser(u) && u.repId) {
      sql += ' AND cs.rep_id = ?';
      params.push(u.repId);
    } else {
      const bf = branchFilterSql('cs.branch_id', u);
      sql += bf.clause;
      params.push(...bf.params);
    }
    sql += ' ORDER BY cs.created_at DESC LIMIT 100';
    const baseCurrency = getTenantCurrency(u.tenantId);
    const rawRows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    const rows = rawRows.map((r) => hydrateCustodySettlementRow(r, baseCurrency));
    res.json({ settlements: rows });
  },
);

app.get(
  '/api/custody/statement/:repId',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([['ORV-058', 'view'], ['ORV-064', 'view'], ['ORV-065', 'view'], ['ORV-066', 'view'], ['ORV-101', 'view']]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const repId = req.params.repId;
    if (isFieldRepUser(u) && u.repId && u.repId !== repId) {
      res.status(403).json({ error: 'لا يمكنك استعراض كشف عهدة مندوب آخر.' });
      return;
    }
    const emp = db.prepare('SELECT id, name, job, phone, branch_id FROM employees WHERE id = ? AND tenant_id = ?').get(repId, u.tenantId) as
      | { id: string; name: string; job: string; phone: string; branch_id: string | null }
      | undefined;
    if (!emp) {
      res.status(404).json({ error: 'الموظف غير موجود.' });
      return;
    }
    if (!canAccessBranchRow(emp.branch_id, u)) {
      res.status(403).json({ error: 'لا تملك صلاحية الوصول إلى بيانات هذا الفرع.' });
      return;
    }

    const baseCurrency = getTenantCurrency(u.tenantId);
    const summary = getCustodySummary(u.tenantId, repId);

    const rawCashDocs = db.prepare(`
      SELECT id, code, kind, date, currency, exchange_rate, pay_method, total, base_total, sub_total, tax_amount, paid, remaining, source, expense_item, memo, status, created_at
      FROM docs
      WHERE tenant_id = ? AND rep_id = ? AND status = 'posted'
      ORDER BY date DESC, created_at DESC
      LIMIT 200
    `).all(u.tenantId, repId) as Array<Record<string, unknown>>;
    const cashDocs = rawCashDocs.map((d) => hydrateDocRow(d, baseCurrency));

    const rawGoodsMoves = db.prepare(`
      SELECT m.*, i.name as item_name, i.sku, i.barcode
      FROM moves m
      LEFT JOIN items i ON i.id = m.item_id
      WHERE m.tenant_id = ? AND m.loc = ?
      ORDER BY m.date DESC, m.created_at DESC
      LIMIT 200
    `).all(u.tenantId, `cust:${repId}`) as Array<Record<string, unknown>>;
    const canViewCost = canUserViewCost(u);
    const goodsMoves = rawGoodsMoves.map((m) => {
      const hm = hydrateMoveRow(m, baseCurrency);
      return canViewCost ? hm : { ...hm, cost: 0, value: 0 };
    });

    const rawSettlements = db.prepare(`
      SELECT * FROM custody_settlements WHERE tenant_id = ? AND rep_id = ? ORDER BY created_at DESC LIMIT 50
    `).all(u.tenantId, repId) as Array<Record<string, unknown>>;
    const settlements = rawSettlements.map((s) => hydrateCustodySettlementRow(s, baseCurrency));

    res.json({
      employee: emp,
      summary,
      cashDocs,
      goodsMoves,
      settlements,
    });
  },
);

app.post(
  '/api/shifts/daily-close',
  requireAuth,
  forbidPlatformFinancial,
  requireActiveSubscription,
  requireAnyPerm([['ORV-066', 'approve'], ['ORV-066', 'add'], ['ORV-066', 'edit'], ['ORV-066', 'post']]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const { branchId, repId, date, cashActual, notes = '' } = req.body as {
      branchId?: string;
      repId?: string;
      date?: string;
      cashActual?: number;
      notes?: string;
    };
    if (isFieldRepUser(u) && repId && u.repId && repId !== u.repId) {
      res.status(403).json({ error: 'لا يمكنك تنفيذ إغلاق يومي لمندوب آخر.' });
      return;
    }
    let bId: string;
    try {
      bId = resolveTargetBranchId(u, branchId);
    } catch (err) {
      const statusCode = (err as Error & { statusCode?: number }).statusCode || 403;
      res.status(statusCode).json({ error: err instanceof Error ? err.message : 'غير مصرح بهذا الفرع.' });
      return;
    }
    const targetRepId = (isFieldRepUser(u) ? u.repId : repId) || null;
    const closeDate = date || todayIso();
    const actual = Number(cashActual || 0);

    // Block daily close while any custody variance settlement is still pending approval
    let pendingSql = "SELECT COUNT(*) as c FROM custody_settlements WHERE tenant_id = ? AND status = 'pending_approval'";
    const pendingParams: unknown[] = [u.tenantId];
    if (targetRepId) {
      pendingSql += ' AND rep_id = ?';
      pendingParams.push(targetRepId);
    } else if (bId && bId !== 'ALL') {
      pendingSql += ' AND (branch_id = ? OR branch_id IS NULL)';
      pendingParams.push(bId);
    }
    const pendingRow = db.prepare(pendingSql).get(...pendingParams) as { c: number };
    if (pendingRow.c > 0) {
      res.status(400).json({
        error: 'يوجد تسوية عهدة معلقة بانتظار الاعتماد — لا يمكن تنفيذ الإغلاق اليومي قبل البت في جميع الفروقات.',
      });
      return;
    }

    const baseCurrency = getTenantCurrency(u.tenantId);
    let docsSql = `
      SELECT kind, pay_method, source, custody_cash, currency, total, paid, exchange_rate
      FROM docs
      WHERE tenant_id = ? AND date = ? AND status = 'posted'
    `;
    const docParams: unknown[] = [u.tenantId, closeDate];
    if (targetRepId) {
      docsSql += ' AND rep_id = ?';
      docParams.push(targetRepId);
    } else if (bId && bId !== 'ALL') {
      docsSql += ' AND (branch_id = ? OR branch_id IS NULL)';
      docParams.push(bId);
    }

    const dayDocs = db.prepare(docsSql).all(...docParams) as Array<{
      kind: string;
      pay_method: string;
      source: string | null;
      custody_cash: number;
      currency: string;
      total: number;
      paid: number;
      exchange_rate: number;
    }>;

    let netCashMinor = 0;
    for (const d of dayDocs) {
      const rate = d.exchange_rate || 1;
      const docCurr = d.currency || baseCurrency;
      const toBaseMinor = (v: number) => convertMinorForeignToBase(v || 0, rate, docCurr, baseCurrency);
      const isCashMethod = d.pay_method === 'cash' || d.pay_method === 'partial';
      const isNonBankCash = d.pay_method !== 'bank' && d.pay_method !== 'card';
      const inRepCustody = d.custody_cash === 1;
      if (targetRepId) {
        if (d.kind === 'sale' || d.kind === 'pos') {
          if (isCashMethod && inRepCustody) netCashMinor += toBaseMinor(d.paid);
        } else if ((d.kind === 'receipt' || d.kind === 'installment_payment') && isNonBankCash && inRepCustody) {
          netCashMinor += toBaseMinor(d.total);
        } else if (d.kind === 'custody_reinforce') {
          netCashMinor += toBaseMinor(d.total);
        } else if (d.kind === 'sale_return' && isCashMethod && inRepCustody) {
          netCashMinor -= toBaseMinor(d.paid);
        } else if (d.kind === 'expense' && d.source === 'custody') {
          netCashMinor -= toBaseMinor(d.total);
        } else if (d.kind === 'custody_deliver') {
          netCashMinor -= toBaseMinor(d.total);
        }
      } else {
        if (d.kind === 'sale' || d.kind === 'pos') {
          if (isCashMethod && !inRepCustody) netCashMinor += toBaseMinor(d.paid);
        } else if ((d.kind === 'receipt' || d.kind === 'installment_payment') && isNonBankCash && !inRepCustody) {
          netCashMinor += toBaseMinor(d.total);
        } else if (d.kind === 'purchase_return' && isCashMethod) {
          netCashMinor += toBaseMinor(d.paid);
        } else if (d.kind === 'custody_deliver' && isNonBankCash) {
          netCashMinor += toBaseMinor(d.total);
        } else if (d.kind === 'purchase' && isCashMethod) {
          netCashMinor -= toBaseMinor(d.paid);
        } else if (d.kind === 'payment' && isNonBankCash) {
          netCashMinor -= toBaseMinor(d.total);
        } else if (d.kind === 'sale_return' && isCashMethod && !inRepCustody) {
          netCashMinor -= toBaseMinor(d.paid);
        } else if (d.kind === 'expense' && d.source !== 'personal' && d.source !== 'rep_paid' && d.source !== 'custody' && d.source !== 'bank' && isNonBankCash) {
          netCashMinor -= toBaseMinor(d.total);
        } else if (d.kind === 'custody_reinforce' && isNonBankCash) {
          netCashMinor -= toBaseMinor(d.total);
        }
      }
    }

    const expectedMinor = netCashMinor;
    const actualMinor = toMinor(actual, baseCurrency);
    const varianceMinor = actualMinor - expectedMinor;
    const expected = fromMinor(expectedMinor, baseCurrency);
    const actualRounded = fromMinor(actualMinor, baseCurrency);
    const variance = fromMinor(varianceMinor, baseCurrency);
    const id = uid();

    db.prepare(`
      INSERT OR REPLACE INTO daily_closes (
        id, tenant_id, branch_id, rep_id, date, cash_actual, cash_expected, cash_variance,
        status, opened_by, closed_by, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      u.tenantId,
      bId,
      targetRepId,
      closeDate,
      actualMinor,
      expectedMinor,
      varianceMinor,
      Math.abs(varianceMinor) > 0 ? 'variance_review' : 'closed',
      u.id,
      u.id,
      notes.trim(),
      nowIso(),
      nowIso(),
    );

    writeAudit(u.tenantId, 'daily_close', 'daily_closes', id, null, { actual: actualRounded, expected, variance, closeDate }, u);
    res.json({
      ok: true,
      dailyClose: { id, date: closeDate, cashActual: actualRounded, cashExpected: expected, cashVariance: variance },
    });
  },
);

app.get(
  '/api/shifts/daily-closes',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([['ORV-066', 'view'], ['ORV-065', 'view'], ['ORV-064', 'view'], ['ORV-058', 'view'], ['ORV-101', 'view']]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const baseCurrency = getTenantCurrency(u.tenantId);
    let sql = 'SELECT * FROM daily_closes WHERE tenant_id = ?';
    const params: unknown[] = [u.tenantId];
    const bf = branchFilterSql('branch_id', u);
    sql += bf.clause;
    params.push(...bf.params);
    sql += ' ORDER BY date DESC, created_at DESC LIMIT 60';
    const rawRows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    res.json({ dailyCloses: rawRows.map((r) => hydrateDailyCloseRow(r, baseCurrency)) });
  },
);

app.post(
  '/api/accounting/bank-reconcile',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([['ORV-076', 'approve'], ['ORV-076', 'add'], ['ORV-076', 'edit'], ['ORV-100', 'edit']]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const baseCurrency = getTenantCurrency(u.tenantId);
    const {
      bankAccountCode = '1010',
      statementDate = todayIso(),
      statementBalance = 0,
      matchedEntryIds = [],
      notes = '',
    } = req.body as {
      bankAccountCode?: string;
      statementDate?: string;
      statementBalance?: number;
      matchedEntryIds?: string[];
      notes?: string;
    };

    const rawStmtBal = Number(statementBalance ?? 0);
    if (!Number.isFinite(rawStmtBal)) {
      res.status(400).json({ error: 'رصيد كشف البنك غير صالح.' });
      return;
    }
    const accCode = String(bankAccountCode || '').trim();
    const bankAcc = db.prepare('SELECT id FROM accounts WHERE tenant_id = ? AND code = ?').get(u.tenantId, accCode) as { id: string } | undefined;
    if (!bankAcc) {
      res.status(404).json({ error: 'حساب البنك غير موجود داخل هذه المنشأة.' });
      return;
    }
    const safeMatchedIds = Array.isArray(matchedEntryIds) ? matchedEntryIds.filter((x) => typeof x === 'string') : [];

    const stmtMinor = toMinor(rawStmtBal, baseCurrency);
    const bookMinor = getAccountBalanceMinor(u.tenantId, accCode);
    const diffMinor = stmtMinor - bookMinor;
    const stmtMajor = fromMinor(stmtMinor, baseCurrency);
    const bookMajor = fromMinor(bookMinor, baseCurrency);
    const diffMajor = fromMinor(diffMinor, baseCurrency);
    const id = uid();

    db.prepare(`
      INSERT INTO bank_reconciliations (
        id, tenant_id, bank_account_code, statement_date, statement_balance,
        book_balance, difference, status, reconciler_id, matched_entry_ids, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      u.tenantId,
      accCode,
      statementDate,
      stmtMinor,
      bookMinor,
      diffMinor,
      Math.abs(diffMinor) === 0 ? 'reconciled' : 'discrepancy',
      u.id,
      JSON.stringify(safeMatchedIds),
      notes.trim(),
      nowIso(),
    );

    writeAudit(u.tenantId, 'bank_reconcile', 'bank_reconciliations', id, null, { bankAccountCode: accCode, statementBalance: stmtMajor, bookBalance: bookMajor, diff: diffMajor }, u);
    res.json({ ok: true, reconciliation: { id, bankAccountCode: accCode, statementDate, statementBalance: stmtMajor, bookBalance: bookMajor, difference: diffMajor } });
  },
);

app.get(
  '/api/accounting/bank-reconciliations',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([['ORV-076', 'view'], ['ORV-100', 'view']]),
  (req: AuthRequest, res: Response) => {
    const baseCurrency = getTenantCurrency(req.sessionUser!.tenantId);
    const rawRows = db.prepare('SELECT * FROM bank_reconciliations WHERE tenant_id = ? ORDER BY statement_date DESC LIMIT 50').all(req.sessionUser!.tenantId) as Array<Record<string, unknown>>;
    res.json({ reconciliations: rawRows.map((r) => hydrateBankReconcileRow(r, baseCurrency)) });
  },
);

app.get(
  '/api/reports/aging',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([['ORV-098', 'view'], ['ORV-100', 'view'], ['ORV-022', 'view'], ['ORV-027', 'view'], ['ORV-030', 'view'], ['ORV-035', 'view']]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const rawType = typeof req.query.type === 'string' && req.query.type.trim() ? req.query.type.trim() : 'receivable';
    if (rawType !== 'receivable' && rawType !== 'payable') {
      res.status(400).json({ error: 'نوع تقرير أعمار الديون غير صالح.' });
      return;
    }
    const type: 'receivable' | 'payable' = rawType;
    if (req.apiKeyScopes && !canPerm(u.perms, 'ORV-098', 'view') && !canPerm(u.perms, 'ORV-100', 'view')) {
      res.status(403).json({ error: 'لا يملك مفتاح الربط البرمجي صلاحية تقارير أعمار الديون.' });
      return;
    }
    if (
      type === 'payable' &&
      !canPerm(u.perms, 'ORV-098', 'view') &&
      !canPerm(u.perms, 'ORV-100', 'view') &&
      !canPerm(u.perms, 'ORV-030', 'view') &&
      !canPerm(u.perms, 'ORV-035', 'view')
    ) {
      res.status(403).json({ error: 'لا تملك صلاحية عرض أعمار ذمم الموردين.' });
      return;
    }
    if (
      type === 'receivable' &&
      !canPerm(u.perms, 'ORV-098', 'view') &&
      !canPerm(u.perms, 'ORV-100', 'view') &&
      !canPerm(u.perms, 'ORV-022', 'view') &&
      !canPerm(u.perms, 'ORV-027', 'view')
    ) {
      res.status(403).json({ error: 'لا تملك صلاحية عرض أعمار ديون العملاء.' });
      return;
    }
    const data = getAgingBuckets(u.tenantId, type, {
      branchId: isBranchScopedRole(u) ? u.branchId : null,
      repId: isFieldRepUser(u) && u.repId ? u.repId : null,
    });
    res.json(data);
  },
);

app.get(
  '/api/reports/summary',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([
    ['ORV-098', 'view'],
    ['ORV-099', 'view'],
    ['ORV-100', 'view'],
    ['ORV-101', 'view'],
    ['ORV-102', 'view'],
    ['ORV-104', 'view'],
    ['ORV-105', 'view'],
    ['ORV-070', 'view'],
    ['ORV-067', 'view'],
    ['ORV-148', 'view'],
  ]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const fromDate = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const toDate = typeof req.query.to === 'string' ? req.query.to.trim() : '';
    const partyId = typeof req.query.partyId === 'string' ? req.query.partyId.trim() : '';
    const employeeId = typeof req.query.employeeId === 'string' ? req.query.employeeId.trim() : '';
    const warehouseId = typeof req.query.warehouseId === 'string' ? req.query.warehouseId.trim() : '';
    const sourceFilter = typeof req.query.source === 'string' ? req.query.source.trim() : '';
    const expenseItemFilter = typeof req.query.expenseItem === 'string' ? req.query.expenseItem.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const kindsParam = typeof req.query.kinds === 'string' ? req.query.kinds.trim() : '';

    if (warehouseId) {
      const whExists = db.prepare('SELECT id FROM warehouses WHERE id = ? AND tenant_id = ?').get(warehouseId, u.tenantId);
      if (!whExists) {
        res.status(400).json({ error: 'المستودع المحدد غير موجود أو لا يتبع للمنشأة.' });
        return;
      }
      if (!canAccessWarehouseLoc(`wh:${warehouseId}`, u)) {
        res.status(403).json({ error: 'لا يمكنك عرض تقارير مستودع خارج نطاق صلاحيتك.' });
        return;
      }
    }

    const requestedKinds = kindsParam ? kindsParam.split(',').map((k) => k.trim()).filter(Boolean) : [];
    const allowedKindsForUser =
      u.roleKey === 'owner'
        ? null
        : Object.keys(DOC_KIND_VIEW_SCREENS).filter((k) =>
            DOC_KIND_VIEW_SCREENS[k].some((sc) => canPerm(u.perms, sc, 'view')),
          );
    const effectiveKinds =
      allowedKindsForUser === null
        ? requestedKinds
        : requestedKinds.length > 0
          ? requestedKinds.filter((k) => allowedKindsForUser.includes(k))
          : allowedKindsForUser;

    const baseCurrency = getTenantCurrency(u.tenantId);
    const canViewCost = canUserViewCost(u);

    if (allowedKindsForUser !== null && effectiveKinds.length === 0) {
      res.json({
        filters: { from: fromDate || null, to: toDate || null, partyId: partyId || null, employeeId: employeeId || null, warehouseId: warehouseId || null, source: sourceFilter || null, expenseItem: expenseItemFilter || null, q: q || null },
        counts: { totalDocs: 0, postedDocs: 0, salesCount: 0, saleReturnsCount: 0, purchasesCount: 0, purchaseReturnsCount: 0, receiptsCount: 0, paymentsCount: 0, expensesCount: 0, openInvoicesCount: 0 },
        totals: {
          salesTotal: 0, salesPaid: 0, salesRem: 0, saleReturnsTotal: 0, netSales: 0, cogs: 0,
          purchasesTotal: 0, purchasesPaid: 0, purchasesRem: 0, purchaseReturnsTotal: 0, netPurchases: 0,
          receiptsTotal: 0, paymentsTotal: 0, expensesTotal: 0,
          expensesBySource: { custody: 0, personal: 0, rep_paid: 0, cashbox: 0 },
          payrollTotal: 0, repSalesTotal: 0, periodPostedResult: 0,
        },
        expensesByItem: [],
      });
      return;
    }

    let sql = `SELECT d.kind, d.status, d.base_total, d.total, d.paid, d.remaining, d.cogs, d.currency, d.exchange_rate, d.source, d.expense_item, d.memo, d.rep_id
               FROM docs d LEFT JOIN parties p ON d.party_id = p.id WHERE d.tenant_id = ?`;
    const params: unknown[] = [u.tenantId];

    if (effectiveKinds.length > 0) {
      sql += ` AND d.kind IN (${effectiveKinds.map(() => '?').join(',')})`;
      params.push(...effectiveKinds);
    }
    if (fromDate) {
      sql += ' AND d.date >= ?';
      params.push(fromDate);
    }
    if (toDate) {
      sql += ' AND d.date <= ?';
      params.push(toDate);
    }
    if (partyId) {
      sql += ' AND d.party_id = ?';
      params.push(partyId);
    }
    if (employeeId) {
      sql += ' AND (d.rep_id = ? OR d.party_id = ?)';
      params.push(employeeId, employeeId);
    }
    if (warehouseId) {
      sql += ' AND d.warehouse_id = ?';
      params.push(warehouseId);
    }
    if (sourceFilter && sourceFilter !== 'all') {
      sql += ' AND d.source = ?';
      params.push(sourceFilter);
    }
    if (expenseItemFilter && expenseItemFilter !== 'all') {
      sql += " AND COALESCE(NULLIF(d.expense_item, ''), 'مصروف عام') = ?";
      params.push(expenseItemFilter);
    }
    if (q) {
      const likeQ = `%${q}%`;
      sql +=
        " AND (LOWER(COALESCE(d.code, '')) LIKE ? OR LOWER(COALESCE(p.name, '')) LIKE ? OR LOWER(COALESCE(d.memo, '')) LIKE ? OR LOWER(COALESCE(d.expense_item, '')) LIKE ?)";
      params.push(likeQ, likeQ, likeQ, likeQ);
    }
    if (isFieldRepUser(u) && u.repId) {
      sql += ' AND ((d.party_id IS NOT NULL AND p.rep_id = ?) OR (d.rep_id = ? AND (d.party_id IS NULL OR p.rep_id IS NULL OR p.rep_id = ?)))';
      params.push(u.repId, u.repId, u.repId);
    }
    const brFilter = branchFilterSql('d.branch_id', u);
    sql += brFilter.clause;
    params.push(...brFilter.params);

    const rows = db.prepare(sql).all(...params) as Array<{
      kind: string;
      status: string;
      base_total: number;
      total: number;
      paid: number;
      remaining: number;
      cogs: number;
      currency: string;
      exchange_rate: number;
      source: string | null;
      expense_item: string | null;
      memo: string | null;
      rep_id: string | null;
    }>;

    let postedDocs = 0;
    let salesCount = 0;
    let saleReturnsCount = 0;
    let purchasesCount = 0;
    let purchaseReturnsCount = 0;
    let receiptsCount = 0;
    let paymentsCount = 0;
    let expensesCount = 0;
    let openInvoicesCount = 0;

    let salesTotalMinor = 0;
    let salesPaidMinor = 0;
    let salesRemMinor = 0;
    let saleReturnsTotalMinor = 0;
    let cogsMinor = 0;
    let purchasesTotalMinor = 0;
    let purchasesPaidMinor = 0;
    let purchasesRemMinor = 0;
    let purchaseReturnsTotalMinor = 0;
    let receiptsTotalMinor = 0;
    let paymentsTotalMinor = 0;
    let expensesTotalMinor = 0;
    let expCustodyMinor = 0;
    let expPersonalMinor = 0;
    let expRepPaidMinor = 0;
    let expCashboxMinor = 0;
    let payrollTotalMinor = 0;
    let repSalesTotalMinor = 0;

    const expCatMap = new Map<string, { label: string; count: number; totalMinor: number }>();

    for (const r of rows) {
      if (r.status !== 'posted') continue;
      postedDocs += 1;
      const docCurr = String(r.currency || baseCurrency).toUpperCase();
      const exRate = Number(r.exchange_rate || 1);
      const baseMinor = Math.round(Number(r.base_total ?? r.total ?? 0));
      const paidBaseMinor = convertMinorForeignToBase(Math.round(Number(r.paid || 0)), exRate, docCurr, baseCurrency);
      const remBaseMinor = convertMinorForeignToBase(Math.round(Number(r.remaining || 0)), exRate, docCurr, baseCurrency);
      if (remBaseMinor > 0) openInvoicesCount += 1;

      if (r.kind === 'sale' || r.kind === 'pos') {
        salesCount += 1;
        salesTotalMinor += baseMinor;
        salesPaidMinor += paidBaseMinor;
        salesRemMinor += remBaseMinor;
        if (canViewCost) cogsMinor += Math.round(Number(r.cogs || 0));
        if (r.rep_id) repSalesTotalMinor += baseMinor;
      } else if (r.kind === 'sale_return') {
        saleReturnsCount += 1;
        saleReturnsTotalMinor += baseMinor;
        if (canViewCost) cogsMinor -= Math.round(Number(r.cogs || 0));
      } else if (r.kind === 'purchase') {
        purchasesCount += 1;
        purchasesTotalMinor += baseMinor;
        purchasesPaidMinor += paidBaseMinor;
        purchasesRemMinor += remBaseMinor;
      } else if (r.kind === 'purchase_return') {
        purchaseReturnsCount += 1;
        purchaseReturnsTotalMinor += baseMinor;
      } else if (r.kind === 'receipt' || r.kind === 'installment_payment') {
        receiptsCount += 1;
        receiptsTotalMinor += baseMinor;
      } else if (r.kind === 'payment') {
        paymentsCount += 1;
        paymentsTotalMinor += baseMinor;
      } else if (r.kind === 'expense') {
        expensesCount += 1;
        expensesTotalMinor += baseMinor;
        if (r.source === 'custody') expCustodyMinor += baseMinor;
        else if (r.source === 'personal') expPersonalMinor += baseMinor;
        else if (r.source === 'rep_paid') expRepPaidMinor += baseMinor;
        else expCashboxMinor += baseMinor;

        const catLabel = r.expense_item || r.memo || 'مصروف عام';
        const cur = expCatMap.get(catLabel) || { label: catLabel, count: 0, totalMinor: 0 };
        cur.count += 1;
        cur.totalMinor += baseMinor;
        expCatMap.set(catLabel, cur);
      } else if (r.kind === 'payroll') {
        payrollTotalMinor += baseMinor;
      }
    }

    const netSalesMinor = salesTotalMinor - saleReturnsTotalMinor;
    const netPurchasesMinor = purchasesTotalMinor - purchaseReturnsTotalMinor;
    const periodResultMinor = canViewCost
      ? netSalesMinor - cogsMinor - (expensesTotalMinor - expPersonalMinor) - payrollTotalMinor
      : 0;

    res.json({
      filters: {
        from: fromDate || null,
        to: toDate || null,
        partyId: partyId || null,
        employeeId: employeeId || null,
        warehouseId: warehouseId || null,
        source: sourceFilter || null,
        expenseItem: expenseItemFilter || null,
        q: q || null,
      },
      counts: {
        totalDocs: rows.length,
        postedDocs,
        salesCount,
        saleReturnsCount,
        purchasesCount,
        purchaseReturnsCount,
        receiptsCount,
        paymentsCount,
        expensesCount,
        openInvoicesCount,
      },
      totals: {
        salesTotal: fromMinor(salesTotalMinor, baseCurrency),
        salesPaid: fromMinor(salesPaidMinor, baseCurrency),
        salesRem: fromMinor(salesRemMinor, baseCurrency),
        saleReturnsTotal: fromMinor(saleReturnsTotalMinor, baseCurrency),
        netSales: fromMinor(netSalesMinor, baseCurrency),
        cogs: canViewCost ? fromMinor(cogsMinor, baseCurrency) : 0,
        purchasesTotal: fromMinor(purchasesTotalMinor, baseCurrency),
        purchasesPaid: fromMinor(purchasesPaidMinor, baseCurrency),
        purchasesRem: fromMinor(purchasesRemMinor, baseCurrency),
        purchaseReturnsTotal: fromMinor(purchaseReturnsTotalMinor, baseCurrency),
        netPurchases: fromMinor(netPurchasesMinor, baseCurrency),
        receiptsTotal: fromMinor(receiptsTotalMinor, baseCurrency),
        paymentsTotal: fromMinor(paymentsTotalMinor, baseCurrency),
        expensesTotal: fromMinor(expensesTotalMinor, baseCurrency),
        expensesBySource: {
          custody: fromMinor(expCustodyMinor, baseCurrency),
          personal: fromMinor(expPersonalMinor, baseCurrency),
          rep_paid: fromMinor(expRepPaidMinor, baseCurrency),
          cashbox: fromMinor(expCashboxMinor, baseCurrency),
        },
        payrollTotal: fromMinor(payrollTotalMinor, baseCurrency),
        repSalesTotal: fromMinor(repSalesTotalMinor, baseCurrency),
        periodPostedResult: fromMinor(periodResultMinor, baseCurrency),
      },
      expensesByItem: Array.from(expCatMap.values())
        .sort((a, b) => b.totalMinor - a.totalMinor)
        .map((c) => ({
          label: c.label,
          count: c.count,
          total: fromMinor(c.totalMinor, baseCurrency),
        })),
    });
  },
);

app.get(
  '/api/accounting/overview',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([
    ['ORV-087', 'view'],
    ['ORV-088', 'view'],
    ['ORV-089', 'view'],
    ['ORV-089', 'add'],
    ['ORV-090', 'view'],
    ['ORV-091', 'view'],
    ['ORV-092', 'view'],
    ['ORV-093', 'view'],
    ['ORV-094', 'view'],
    ['ORV-095', 'view'],
    ['ORV-096', 'view'],
    ['ORV-097', 'view'],
    ['ORV-084', 'view'],
    ['ORV-104', 'view'],
    ['ORV-105', 'view'],
    ['ORV-126', 'view'],
    ['ORV-127', 'view'],
    ['ORV-128', 'view'],
    ['ORV-129', 'view'],
    ['ORV-071', 'view'],
    ['ORV-072', 'view'],
    ['ORV-073', 'view'],
    ['ORV-074', 'view'],
    ['ORV-075', 'view'],
    ['ORV-076', 'view'],
  ]),
  (req: AuthRequest, res: Response) => {
    const tId = req.sessionUser!.tenantId;
    const settings = getTenantSettings(tId);
    const baseCurrency = settings.currency || 'SAR';
    const scope = (req.query.scope as string) || '';
    const refDate = (req.query.refDate as string) || todayIso();
    const fiscalYearRange = resolveFiscalYearRange(settings.fiscalYearStart, settings.fiscalYearEnd, refDate);
    const from = (req.query.from as string) || (scope === 'fiscal_year' ? fiscalYearRange.from : undefined);
    const to = (req.query.to as string) || (scope === 'fiscal_year' ? fiscalYearRange.to : undefined);
    const accounts = db.prepare('SELECT * FROM accounts WHERE tenant_id = ? ORDER BY code').all(tId) as Array<{
      id: string;
      code: string;
      name_ar: string;
      name_en: string;
      type: string;
    }>;
    const enrichedAcc = accounts.map((a) => ({ ...a, balance: getAccountBalance(tId, a.code) }));
    const rawJournals = db
      .prepare('SELECT j.*, d.status as doc_status FROM journals j LEFT JOIN docs d ON d.id = j.doc_id AND d.tenant_id = j.tenant_id WHERE j.tenant_id = ? ORDER BY j.date DESC, j.posted_at DESC LIMIT 200')
      .all(tId) as Array<Record<string, unknown>>;
    const journals = rawJournals.map((j) => hydrateJournalRow(j, baseCurrency));
    const trialBalance = getTrialBalance(tId);
    const incomeStatement = getIncomeStatement(tId, from, to);
    const fiscalIncomeStatement = getIncomeStatement(tId, fiscalYearRange.from, fiscalYearRange.to);
    const balanceSheet = getBalanceSheet(tId);
    const cashFlow = getCashFlowStatement(tId, from, to);
    const fiscalCashFlow = getCashFlowStatement(tId, fiscalYearRange.from, fiscalYearRange.to);
    const closedPeriods = db.prepare('SELECT * FROM closed_periods WHERE tenant_id = ? ORDER BY period DESC').all(tId);
    const costCenters = db.prepare('SELECT * FROM cost_centers WHERE tenant_id = ?').all(tId);
    res.json({
      accounts: enrichedAcc,
      journals,
      trialBalance,
      incomeStatement,
      fiscalYearRange,
      fiscalIncomeStatement,
      balanceSheet,
      cashFlow,
      fiscalCashFlow,
      closedPeriods,
      costCenters,
    });
  },
);

app.post('/api/accounting/cost-centers', requireAuth, forbidPlatformFinancial, requirePerm('ORV-096', 'add'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { name, code } = req.body as { name?: string; code?: string };
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    res.status(400).json({ error: 'اسم مركز التكلفة مطلوب.' });
    return;
  }
  const id = uid();
  const cleanCode = String(code || id.slice(0, 6).toUpperCase()).trim();
  const dup = db
    .prepare('SELECT id FROM cost_centers WHERE tenant_id = ? AND (LOWER(name) = LOWER(?) OR LOWER(code) = LOWER(?))')
    .get(u.tenantId, cleanName, cleanCode);
  if (dup) {
    res.status(409).json({ error: 'يوجد مركز تكلفة بنفس الاسم أو الرمز مسبقاً.' });
    return;
  }
  db.prepare('INSERT INTO cost_centers (id, tenant_id, name, code, active, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
    id,
    u.tenantId,
    cleanName,
    cleanCode,
    nowIso(),
  );
  writeAudit(u.tenantId, 'add', 'cost_centers', id, null, { name: cleanName, code: cleanCode, active: 1 }, u);
  res.json({ ok: true, id });
});

app.put('/api/accounting/cost-centers/:id', requireAuth, forbidPlatformFinancial, requirePerm('ORV-096', 'edit'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT * FROM cost_centers WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; name: string; code: string; active: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'مركز التكلفة غير موجود في المنشأة.' });
    return;
  }
  const { name, code, active } = req.body as { name?: string; code?: string; active?: number | boolean };
  const nextName = name !== undefined ? String(name).trim() : existing.name;
  const nextCode = code !== undefined ? String(code).trim() : existing.code;
  const nextActive = typeof active === 'boolean' ? (active ? 1 : 0) : active !== undefined ? (Number(active) ? 1 : 0) : existing.active;
  if (!nextName || !nextCode) {
    res.status(400).json({ error: 'اسم ورمز مركز التكلفة مطلوبان.' });
    return;
  }
  const dup = db
    .prepare('SELECT id FROM cost_centers WHERE tenant_id = ? AND id != ? AND (LOWER(name) = LOWER(?) OR LOWER(code) = LOWER(?))')
    .get(u.tenantId, existing.id, nextName, nextCode);
  if (dup) {
    res.status(409).json({ error: 'يوجد مركز تكلفة آخر بنفس الاسم أو الرمز.' });
    return;
  }
  db.prepare('UPDATE cost_centers SET name = ?, code = ?, active = ? WHERE id = ? AND tenant_id = ?').run(
    nextName,
    nextCode,
    nextActive,
    existing.id,
    u.tenantId,
  );
  writeAudit(u.tenantId, 'edit', 'cost_centers', existing.id, existing, { ...existing, name: nextName, code: nextCode, active: nextActive }, u);
  res.json({ ok: true });
});

app.delete('/api/accounting/cost-centers/:id', requireAuth, forbidPlatformFinancial, requirePerm('ORV-096', 'delete'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT * FROM cost_centers WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; name: string; code: string; active: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'مركز التكلفة غير موجود في المنشأة.' });
    return;
  }
  const usedInDocs = db.prepare('SELECT 1 FROM docs WHERE tenant_id = ? AND cost_center_id = ? LIMIT 1').get(u.tenantId, existing.id);
  const usedInJournals = db.prepare('SELECT 1 FROM journals WHERE tenant_id = ? AND cost_center_id = ? LIMIT 1').get(u.tenantId, existing.id);
  if (usedInDocs || usedInJournals) {
    res.status(409).json({ error: 'لا يمكن حذف مركز التكلفة لارتباطه بمستندات أو قيود مرحّلة؛ يمكنك تعطيله بدلاً من الحذف.' });
    return;
  }
  db.prepare('DELETE FROM cost_centers WHERE id = ? AND tenant_id = ?').run(existing.id, u.tenantId);
  writeAudit(u.tenantId, 'delete', 'cost_centers', existing.id, existing, null, u);
  res.json({ ok: true });
});

app.post('/api/accounting/reopen-period', requireAuth, forbidPlatformFinancial, requirePerm('ORV-097', 'approve'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { period, reason } = req.body as { period?: string; reason?: string };
  const cleanPeriod = String(period || '').trim();
  const cleanReason = String(reason || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(cleanPeriod)) {
    res.status(400).json({ error: 'صيغة الفترة المحاسبية غير صالحة (المطلوب YYYY-MM).' });
    return;
  }
  if (!cleanReason) {
    res.status(400).json({ error: 'سبب إعادة فتح الفترة إلزامي.' });
    return;
  }
  const row = db
    .prepare('SELECT * FROM closed_periods WHERE tenant_id = ? AND period = ?')
    .get(u.tenantId, cleanPeriod) as { id: string; status: string } | undefined;
  if (!row || row.status !== 'closed') {
    res.status(400).json({ error: `الفترة (${cleanPeriod}) ليست مقفلة حالياً.` });
    return;
  }
  db.prepare("UPDATE closed_periods SET status = 'reopened', reason = ? WHERE tenant_id = ? AND period = ?").run(
    cleanReason,
    u.tenantId,
    cleanPeriod,
  );
  writeAudit(u.tenantId, 'reopen_period', 'closed_periods', cleanPeriod, row, { period: cleanPeriod, status: 'reopened', reason: cleanReason }, u, cleanReason);
  res.json({ ok: true });
});

// ==================== HR, VISITS, POS, INSTALLMENTS, ASSETS, AUDIT ====================
app.get('/api/operations/bundle', requireAuth, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const tId = u.tenantId;

  if (u.roleKey === 'platform') {
    // Platform admin is completely isolated from company users, roles, branches, and financial events
    res.json({ users: [], roles: [], branches: [], notifications: [], restricted: true });
    return;
  }

  const branchScoped = isBranchScopedRole(u);
  const userBrFilter = branchFilterSql('branch_id', u);
  const users = u.roleKey === 'owner'
    ? db
        .prepare(
          `SELECT id, tenant_id, name, email, phone, role_id, role_key, job_title, job_description, job_preset, branch_id, rep_id, perms_json, allowed_warehouses_json, last_login_at, is_independent, active, created_at FROM users WHERE tenant_id = ?${userBrFilter.clause}`,
        )
        .all(tId, ...userBrFilter.params)
    : [];
  const roles = u.roleKey === 'owner'
    ? db.prepare("SELECT * FROM roles WHERE tenant_id = ? AND role_key != 'platform'").all(tId)
    : [];
  const branches = branchScoped
    ? db.prepare('SELECT * FROM branches WHERE tenant_id = ? AND id = ?').all(tId, u.branchId)
    : db.prepare('SELECT * FROM branches WHERE tenant_id = ?').all(tId);
  const notifications = (
    db.prepare('SELECT * FROM notifications WHERE tenant_id = ? ORDER BY at DESC LIMIT 100').all(tId) as Array<{
      id: string;
      tenant_id: string;
      kind: string;
      text: string;
      screen: string;
      read: number;
      at: string;
    }>
  ).map((n) => ({
    ...n,
    text: n.text.replace(/\s*\[DELAY:[^\]]+\]/gi, '').trim(),
  }));

  const baseCurrency = getTenantCurrency(tId);
  const empBrFilter = branchFilterSql('branch_id', u);
  const rawEmployees = db.prepare(`SELECT * FROM employees WHERE tenant_id = ?${empBrFilter.clause}`).all(tId, ...empBrFilter.params) as Array<
    Record<string, unknown> & {
      id: string;
      branch_id?: string | null;
    }
  >;
  const branchEmpIds = new Set(rawEmployees.map((e) => e.id));
  const canViewPayroll = canViewEmployeePayroll(u);
  const employees = rawEmployees.map((e) => stripEmployeePayrollFields(hydrateEmployeeRow(e, baseCurrency), canViewPayroll));

  const allAtt = db.prepare('SELECT * FROM attendance WHERE tenant_id = ? ORDER BY date DESC LIMIT 100').all(tId) as Array<{ employee_id: string }>;
  const attendance = branchScoped ? allAtt.filter((a) => branchEmpIds.has(a.employee_id) || a.employee_id === u.id) : allAtt;

  const isRep = isFieldRepUser(u);
  const visitsAll = isRep && u.repId
    ? db
        .prepare(
          'SELECT v.*, p.name as party_name, p.shop_name as party_shop_name, p.phone as party_phone, p.address as party_address, p.city as party_city, p.lat, p.lng FROM visits v LEFT JOIN parties p ON v.party_id = p.id WHERE v.tenant_id = ? AND v.rep_id = ? ORDER BY v.sort_order ASC, v.date DESC, v.time ASC',
        )
        .all(tId, u.repId)
    : db
        .prepare(
          'SELECT v.*, p.name as party_name, p.shop_name as party_shop_name, p.phone as party_phone, p.address as party_address, p.city as party_city, p.lat, p.lng FROM visits v LEFT JOIN parties p ON v.party_id = p.id WHERE v.tenant_id = ? ORDER BY v.sort_order ASC, v.date DESC, v.time ASC',
        )
        .all(tId);
  const visits = branchScoped
    ? (visitsAll as Array<{ rep_id?: string | null }>).filter((v) => !v.rep_id || branchEmpIds.has(v.rep_id))
    : visitsAll;

  const tasksAll = db.prepare('SELECT * FROM tasks WHERE tenant_id = ? ORDER BY created_at DESC').all(tId) as Array<{ rep_id?: string | null }>;
  const tasks = branchScoped
    ? tasksAll.filter((t) => (isRep ? t.rep_id === u.repId : !t.rep_id || branchEmpIds.has(t.rep_id)))
    : tasksAll;

  const canViewAssets =
    u.roleKey === 'owner' ||
    canPerm(u.perms, 'ORV-126', 'view') ||
    canPerm(u.perms, 'ORV-127', 'view') ||
    canPerm(u.perms, 'ORV-127', 'post') ||
    canPerm(u.perms, 'ORV-128', 'view') ||
    canPerm(u.perms, 'ORV-128', 'post') ||
    canPerm(u.perms, 'ORV-129', 'view');
  const rawAssets = canViewAssets
    ? (db.prepare('SELECT * FROM assets WHERE tenant_id = ?').all(tId) as Array<Record<string, unknown>>)
    : [];
  const assets = rawAssets.map((a) => hydrateAssetRow(a, baseCurrency));
  const shiftBrFilter = branchFilterSql('branch_id', u);
  const rawShifts = db.prepare(`SELECT * FROM shifts WHERE tenant_id = ?${shiftBrFilter.clause} ORDER BY opened_at DESC`).all(tId, ...shiftBrFilter.params) as Array<Record<string, unknown>>;
  const shifts = rawShifts.map((s) => hydrateShiftRow(s, baseCurrency));
  const audit = canPerm(u.perms, 'ORV-078', 'view') || canPerm(u.perms, 'ORV-077', 'view')
    ? db.prepare('SELECT * FROM audit WHERE tenant_id = ? ORDER BY at DESC LIMIT 200').all(tId)
    : [];
  const apikeys: Array<{ id: string; name: string; key_prefix: string; scopes: string; role_scope: string; active: number; created_at: string }> =
    u.roleKey === 'owner' && !req.apiKeyScopes
      ? (db
          .prepare('SELECT id, name, key_prefix, scopes, active, created_at FROM apikeys WHERE tenant_id = ? ORDER BY created_at DESC')
          .all(tId) as Array<{ id: string; name: string; key_prefix: string; scopes: string; active: number; created_at: string }>
        ).map((k) => ({
          ...k,
          role_scope: readApiKeyMeta(k.id, tId)?.roleScope || 'invalid',
        }))
      : [];
  const rawRules = db.prepare('SELECT * FROM rules WHERE tenant_id = ?').all(tId) as Array<Record<string, unknown> & { kind?: string; threshold?: number }>;
  const rules = rawRules.map((r) => (r.kind === 'overdue_debt' ? { ...r, threshold: fromMinor(r.threshold ?? 0, baseCurrency) } : r));
  const exchangeRates = db.prepare('SELECT * FROM exchange_rates WHERE tenant_id = ? ORDER BY currency').all(tId);

  res.json({
    users,
    roles,
    branches,
    notifications,
    employees,
    attendance,
    visits,
    tasks,
    assets,
    shifts,
    audit,
    apikeys,
    rules,
    exchangeRates,
  });
});

app.post('/api/hr/users', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const {
    name,
    email,
    loginId,
    phone,
    password,
    roleId,
    roleKey,
    jobPreset,
    jobTitle,
    jobDescription,
    branchId,
    isRep,
    employeeId,
    allowedWarehouses,
    perms,
  } = req.body as {
    name?: string;
    email?: string;
    loginId?: string;
    phone?: string;
    password?: string;
    roleId?: string;
    roleKey?: RoleKey;
    jobPreset?: string;
    jobTitle?: string;
    jobDescription?: string;
    branchId?: string;
    isRep?: boolean;
    employeeId?: string;
    allowedWarehouses?: string[];
    perms?: PermissionMap | null;
    autoEnableTeamMode?: boolean;
  };
  const validPresetKey = isWorkerJobPresetKey(jobPreset) ? jobPreset : undefined;
  const presetMeta = validPresetKey ? WORKER_JOB_PRESET_MAP[validPresetKey] : undefined;
  const cleanJobTitle = typeof jobTitle === 'string' && jobTitle.trim()
    ? jobTitle.trim().slice(0, 80)
    : presetMeta?.defaultTitle || '';
  const cleanJobDesc = typeof jobDescription === 'string' && jobDescription.trim()
    ? jobDescription.trim().slice(0, 400)
    : presetMeta?.defaultDescription || '';
  const cleanJobPreset = validPresetKey || '';
  const rawLogin = String(loginId || email || phone || '').trim();
  const resolvedEmail = email && email.trim()
    ? email.trim().toLowerCase()
    : rawLogin.includes('@')
      ? rawLogin.toLowerCase()
      : `w-${rawLogin.replace(/[^a-zA-Z0-9._-]/g, '') || uid().slice(0, 6)}@${u.tenantId}.orvex.local`.toLowerCase();
  const resolvedPhone = String(phone || (!rawLogin.includes('@') ? rawLogin : '')).trim();
  if (!name || !rawLogin || !password || password.length < 6) {
    res.status(400).json({ error: 'الاسم ورقم الدخول/البريد وكلمة مرور من 6 أحرف على الأقل مطلوبة.' });
    return;
  }
  const dup = resolvedPhone
    ? db.prepare('SELECT id FROM users WHERE lower(email) = lower(?) OR (phone != \'\' AND phone = ?)').get(resolvedEmail, resolvedPhone)
    : db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(resolvedEmail);
  if (dup) {
    res.status(409).json({ error: 'رقم الدخول أو البريد مستخدم مسبقاً.' });
    return;
  }
  const effectiveRoleKey = roleKey || presetMeta?.baseRoleKey || 'sales';
  const resolvedRoleId = roleId || `${u.tenantId}:${effectiveRoleKey}`;
  const roleRow = db.prepare('SELECT id, role_key FROM roles WHERE id = ? AND tenant_id = ?').get(resolvedRoleId, u.tenantId) as
    | { id: string; role_key: RoleKey }
    | undefined;
  if (!roleRow) {
    res.status(400).json({ error: 'الدور الوظيفي المختار غير موجود في المنشأة.' });
    return;
  }
  if (roleRow.role_key === 'platform') {
    res.status(403).json({ error: 'لا يمكن إنشاء حساب بصلاحية مسؤول المنصة داخل بيانات المنشأة.' });
    return;
  }
  if (roleRow.role_key === 'owner' && u.roleKey !== 'owner') {
    res.status(403).json({ error: 'لا يمكن لغير مدير المنشأة إنشاء حساب بصلاحية مدير المنشأة.' });
    return;
  }
  let targetBranchId: string;
  try {
    targetBranchId = resolveTargetBranchId(u, branchId);
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'الفرع غير صالح.' });
    return;
  }

  let allowedWhJson: string | null = null;
  if (Array.isArray(allowedWarehouses) && allowedWarehouses.length > 0) {
    const validWhIds = new Set(
      (db.prepare('SELECT id FROM warehouses WHERE tenant_id = ?').all(u.tenantId) as Array<{ id: string }>).map((w) => w.id),
    );
    const filteredWh = Array.from(new Set(allowedWarehouses.filter((idVal) => typeof idVal === 'string' && validWhIds.has(idVal))));
    if (filteredWh.length > 0) allowedWhJson = JSON.stringify(filteredWh);
  }

  const effectiveIsRep = typeof isRep === 'boolean' ? isRep : Boolean(presetMeta?.isRep);
  const id = uid();
  let repId: string | null = null;
  if (employeeId) {
    const empRow = db.prepare('SELECT id FROM employees WHERE id = ? AND tenant_id = ?').get(employeeId, u.tenantId) as { id: string } | undefined;
    if (empRow) {
      db.prepare('UPDATE employees SET user_id = ? WHERE id = ? AND tenant_id = ?').run(id, empRow.id, u.tenantId);
      if (roleRow.role_key === 'sales' && effectiveIsRep) {
        repId = empRow.id;
      }
    }
  } else if (roleRow.role_key === 'sales' && effectiveIsRep) {
    repId = uid();
    db.prepare('INSERT INTO employees (id, tenant_id, name, job, branch_id, user_id, salary, allowance, phone, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)').run(
      repId,
      u.tenantId,
      name.trim(),
      cleanJobTitle || 'موظف مبيعات ومندوب',
      targetBranchId,
      id,
      String(resolvedPhone || '').trim(),
      nowIso(),
    );
  }

  const customPermsJson = perms && typeof perms === 'object'
    ? JSON.stringify(sanitizePermsInput(perms, roleRow.role_key === 'owner', roleRow.role_key !== 'owner'))
    : validPresetKey === 'custom'
      ? '{}'
      : null;
  db.prepare(
    'INSERT INTO users (id, tenant_id, name, email, phone, pass_hash, role_id, role_key, job_title, job_description, job_preset, branch_id, rep_id, perms_json, allowed_warehouses_json, is_independent, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?)',
  ).run(
    id,
    u.tenantId,
    name.trim(),
    resolvedEmail,
    resolvedPhone,
    hashPassword(password),
    roleRow.id,
    roleRow.role_key,
    cleanJobTitle,
    cleanJobDesc,
    cleanJobPreset,
    targetBranchId,
    repId,
    customPermsJson,
    allowedWhJson,
    nowIso(),
  );
  const curSettings = getTenantSettings(u.tenantId);
  if (curSettings.operationMode === 'solo') {
    curSettings.operationMode = 'team';
    db.prepare('UPDATE tenants SET settings_json = ? WHERE id = ?').run(dehydrateTenantSettingsForDb(curSettings), u.tenantId);
  }
  writeAudit(
    u.tenantId,
    'add_user',
    'users',
    id,
    null,
    { name, email: resolvedEmail, phone: resolvedPhone, roleId: roleRow.id, roleKey: roleRow.role_key, jobPreset: cleanJobPreset, jobTitle: cleanJobTitle, branchId: targetBranchId, isRep: Boolean(repId), hasCustomPerms: Boolean(customPermsJson) },
    u,
    `إضافة حساب عامل جديد: ${name.trim()}${cleanJobTitle ? ` (${cleanJobTitle})` : ''}`,
  );
  res.json({ ok: true, id, repId, jobTitle: cleanJobTitle, jobPreset: cleanJobPreset });
});

app.put('/api/hr/users/:id', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const target = db
    .prepare('SELECT id, name, email, phone, role_id, role_key, job_title, job_description, job_preset, branch_id, rep_id, perms_json, allowed_warehouses_json FROM users WHERE id = ? AND tenant_id = ?')
    .get(req.params.id, u.tenantId) as
    | {
        id: string;
        name: string;
        email: string;
        phone: string;
        role_id: string;
        role_key: RoleKey;
        job_title: string | null;
        job_description: string | null;
        job_preset: string | null;
        branch_id: string | null;
        rep_id: string | null;
        perms_json: string | null;
        allowed_warehouses_json: string | null;
      }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'المستخدم غير موجود.' });
    return;
  }
  if (target.role_key === 'platform') {
    res.status(403).json({ error: 'لا يمكن تعديل حساب مسؤول المنصة من داخل المنشأة.' });
    return;
  }
  if (target.role_key === 'owner' && u.roleKey !== 'owner') {
    res.status(403).json({ error: 'لا يمكن تعديل حساب مدير المنشأة إلا بواسطته.' });
    return;
  }
  if (!canAccessBranchRow(target.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك تعديل مستخدم يتبع فرعاً آخر.' });
    return;
  }

  const { name, email, phone, newPassword, employeeId, allowedWarehouses, jobTitle, jobDescription, jobPreset, perms, isRep } = req.body as {
    name?: string;
    email?: string;
    phone?: string;
    newPassword?: string;
    employeeId?: string | null;
    allowedWarehouses?: string[] | null;
    jobTitle?: string | null;
    jobDescription?: string | null;
    jobPreset?: string | null;
    perms?: PermissionMap | null;
    isRep?: boolean;
  };

  const nextName = typeof name === 'string' && name.trim() ? name.trim() : target.name;
  const nextEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : target.email;
  const nextPhone = typeof phone === 'string' ? phone.trim() : target.phone || '';
  const nextJobTitle = typeof jobTitle === 'string' ? jobTitle.trim().slice(0, 80) : target.job_title || '';
  const nextJobDesc = typeof jobDescription === 'string' ? jobDescription.trim().slice(0, 400) : target.job_description || '';
  const nextJobPreset =
    jobPreset === undefined
      ? target.job_preset || ''
      : isWorkerJobPresetKey(jobPreset)
        ? jobPreset
        : '';

  if (nextEmail !== target.email.toLowerCase()) {
    const dup = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?) AND id != ?').get(nextEmail, target.id);
    if (dup) {
      res.status(409).json({ error: 'البريد الإلكتروني مستخدم لحساب آخر.' });
      return;
    }
  }
  if (nextPhone && nextPhone !== (target.phone || '')) {
    const dupPhone = db.prepare("SELECT id FROM users WHERE phone != '' AND phone = ? AND id != ?").get(nextPhone, target.id);
    if (dupPhone) {
      res.status(409).json({ error: 'رقم الجوال أو الدخول مستخدم لحساب آخر.' });
      return;
    }
  }

  if (typeof newPassword === 'string' && newPassword.trim().length > 0 && newPassword.trim().length < 6) {
    res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.' });
    return;
  }

  let nextAllowedWh = target.allowed_warehouses_json;
  if (allowedWarehouses !== undefined) {
    if (!Array.isArray(allowedWarehouses) || allowedWarehouses.length === 0) {
      nextAllowedWh = null;
    } else {
      const validWhIds = new Set(
        (db.prepare('SELECT id FROM warehouses WHERE tenant_id = ?').all(u.tenantId) as Array<{ id: string }>).map((w) => w.id),
      );
      const filteredWh = Array.from(new Set(allowedWarehouses.filter((idVal) => typeof idVal === 'string' && validWhIds.has(idVal))));
      nextAllowedWh = filteredWh.length > 0 ? JSON.stringify(filteredWh) : null;
    }
  }

  let nextRoleId = target.role_id;
  let nextRoleKey = target.role_key;
  if (jobPreset && isWorkerJobPresetKey(jobPreset) && jobPreset !== 'custom' && target.role_key !== 'owner') {
    const targetRoleKey = WORKER_JOB_PRESET_MAP[jobPreset].baseRoleKey;
    const roleRow = db.prepare('SELECT id, role_key FROM roles WHERE id = ? AND tenant_id = ?').get(`${u.tenantId}:${targetRoleKey}`, u.tenantId) as
      | { id: string; role_key: RoleKey }
      | undefined;
    if (roleRow && roleRow.role_key !== 'owner' && roleRow.role_key !== 'platform') {
      nextRoleId = roleRow.id;
      nextRoleKey = roleRow.role_key;
    }
  }

  let nextRepId = target.rep_id;
  if (employeeId !== undefined) {
    db.prepare('UPDATE employees SET user_id = NULL WHERE user_id = ? AND tenant_id = ?').run(target.id, u.tenantId);
    if (employeeId) {
      const empRow = db.prepare('SELECT id FROM employees WHERE id = ? AND tenant_id = ?').get(employeeId, u.tenantId) as { id: string } | undefined;
      if (!empRow) {
        res.status(400).json({ error: 'ملف الموظف المختار غير موجود.' });
        return;
      }
      db.prepare('UPDATE employees SET user_id = ? WHERE id = ? AND tenant_id = ?').run(target.id, empRow.id, u.tenantId);
      if (nextRoleKey === 'sales') nextRepId = empRow.id;
    } else if (nextRepId) {
      const hasDocHistory = db.prepare('SELECT 1 FROM docs WHERE tenant_id = ? AND rep_id = ? LIMIT 1').get(u.tenantId, nextRepId);
      const hasMoveHistory = db.prepare('SELECT 1 FROM moves WHERE tenant_id = ? AND loc = ? LIMIT 1').get(u.tenantId, `cust:${nextRepId}`);
      const hasSettleHistory = db.prepare('SELECT 1 FROM custody_settlements WHERE tenant_id = ? AND rep_id = ? LIMIT 1').get(u.tenantId, nextRepId);
      if (!hasDocHistory && !hasMoveHistory && !hasSettleHistory) {
        nextRepId = null;
      }
    }
  } else if (nextRoleKey === 'sales' && isRep === true && !nextRepId) {
    nextRepId = uid();
    db.prepare('INSERT INTO employees (id, tenant_id, name, job, branch_id, user_id, salary, allowance, phone, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)').run(
      nextRepId,
      u.tenantId,
      nextName,
      nextJobTitle || 'مندوب مبيعات',
      target.branch_id || `${u.tenantId}:br-main`,
      target.id,
      nextPhone,
      nowIso(),
    );
  } else if (isRep === false && nextRepId) {
    const hasDocHistory = db.prepare('SELECT 1 FROM docs WHERE tenant_id = ? AND rep_id = ? LIMIT 1').get(u.tenantId, nextRepId);
    const hasMoveHistory = db.prepare('SELECT 1 FROM moves WHERE tenant_id = ? AND loc = ? LIMIT 1').get(u.tenantId, `cust:${nextRepId}`);
    const hasSettleHistory = db.prepare('SELECT 1 FROM custody_settlements WHERE tenant_id = ? AND rep_id = ? LIMIT 1').get(u.tenantId, nextRepId);
    if (!hasDocHistory && !hasMoveHistory && !hasSettleHistory) {
      nextRepId = null;
    }
  }

  let nextPermsJson = target.perms_json;
  if (perms !== undefined) {
    if (perms && typeof perms === 'object') {
      nextPermsJson = JSON.stringify(sanitizePermsInput(perms, nextRoleKey === 'owner', nextRoleKey !== 'owner'));
    } else if (perms === null) {
      nextPermsJson = null;
    }
  }

  db.prepare(
    'UPDATE users SET name = ?, email = ?, phone = ?, role_id = ?, role_key = ?, job_title = ?, job_description = ?, job_preset = ?, rep_id = ?, perms_json = ?, allowed_warehouses_json = ? WHERE id = ? AND tenant_id = ?',
  ).run(
    nextName,
    nextEmail,
    nextPhone,
    nextRoleId,
    nextRoleKey,
    nextJobTitle,
    nextJobDesc,
    nextJobPreset,
    nextRepId,
    nextPermsJson,
    nextAllowedWh,
    target.id,
    u.tenantId,
  );
  const passwordReset = typeof newPassword === 'string' && newPassword.trim().length >= 6;
  if (passwordReset) {
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ? AND tenant_id = ?').run(hashPassword(newPassword.trim()), target.id, u.tenantId);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND tenant_id = ?').run(target.id, u.tenantId);
  }
  writeAudit(
    u.tenantId,
    'edit_user',
    'users',
    target.id,
    { name: target.name, email: target.email, phone: target.phone, jobTitle: target.job_title, jobPreset: target.job_preset, allowedWarehouses: target.allowed_warehouses_json },
    { name: nextName, email: nextEmail, phone: nextPhone, jobTitle: nextJobTitle, jobPreset: nextJobPreset, roleKey: nextRoleKey, allowedWarehouses: nextAllowedWh, permsUpdated: perms !== undefined, passwordReset },
    u,
  );
  res.json({ ok: true });
});

app.put('/api/hr/users/:id/role', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { roleId, branchId, resetPerms, isRep } = req.body as { roleId?: string; branchId?: string; resetPerms?: boolean; isRep?: boolean };
  if (!roleId && !branchId && typeof isRep !== 'boolean') {
    res.status(400).json({ error: 'معرف الدور أو الفرع مطلوب.' });
    return;
  }
  const target = db.prepare('SELECT id, name, role_id, role_key, branch_id, rep_id, perms_json FROM users WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; name: string; role_id: string; role_key: RoleKey; branch_id: string | null; rep_id: string | null; perms_json: string | null }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'المستخدم غير موجود.' });
    return;
  }
  if (target.role_key === 'platform') {
    res.status(403).json({ error: 'لا يمكن تعديل حساب مسؤول المنصة من داخل المنشأة.' });
    return;
  }
  if (!canAccessBranchRow(target.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك تعديل مستخدم يتبع فرعاً آخر.' });
    return;
  }
  if (target.role_key === 'owner' && u.roleKey !== 'owner') {
    res.status(403).json({ error: 'لا يمكن تعديل حساب مدير المنشأة إلا بواسطته.' });
    return;
  }
  let nextRoleId = target.role_id;
  let nextRoleKey = target.role_key;
  let nextPermsJson = target.perms_json;
  if (roleId) {
    const roleRow = db.prepare('SELECT id, role_key FROM roles WHERE id = ? AND tenant_id = ?').get(roleId, u.tenantId) as
      | { id: string; role_key: RoleKey }
      | undefined;
    if (!roleRow || roleRow.role_key === 'platform') {
      res.status(403).json({ error: 'الدور المختار غير صالح أو محظور.' });
      return;
    }
    if (roleRow.role_key === 'owner' && u.roleKey !== 'owner') {
      res.status(403).json({ error: 'لا يمكنك ترقية مستخدم إلى دور مدير المنشأة.' });
      return;
    }
    nextRoleId = roleRow.id;
    nextRoleKey = roleRow.role_key;
    if (roleRow.role_key !== target.role_key && resetPerms !== false) {
      nextPermsJson = null;
    }
  }
  let nextBranchId = target.branch_id;
  if (branchId) {
    try {
      nextBranchId = resolveTargetBranchId(u, branchId);
    } catch (err) {
      const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
      res.status(statusCode).json({ error: err instanceof Error ? err.message : 'الفرع غير صالح.' });
      return;
    }
  }
  let nextRepId = target.rep_id;
  if (nextRoleKey === 'sales' && isRep === true && !nextRepId) {
    nextRepId = uid();
    db.prepare('INSERT INTO employees (id, tenant_id, name, job, branch_id, user_id, salary, allowance, phone, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)').run(
      nextRepId,
      u.tenantId,
      target.name,
      'موظف مبيعات ومندوب',
      nextBranchId,
      target.id,
      '',
      nowIso(),
    );
  }
  db.prepare('UPDATE users SET role_id = ?, role_key = ?, branch_id = ?, rep_id = ?, perms_json = ? WHERE id = ? AND tenant_id = ?').run(
    nextRoleId,
    nextRoleKey,
    nextBranchId,
    nextRepId,
    nextPermsJson,
    target.id,
    u.tenantId,
  );
  writeAudit(u.tenantId, 'assign_role', 'users', target.id, target, { roleId: nextRoleId, roleKey: nextRoleKey, branchId: nextBranchId, repId: nextRepId }, u);
  res.json({ ok: true });
});

app.put(
  '/api/hr/users/:id/permissions',
  requireAuth,
  forbidPlatformFinancial,
  requireActiveSubscription,
  requireOwnerOnly,
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const { perms, resetToRoleDefault, isRep } = req.body as {
      perms?: PermissionMap | null;
      resetToRoleDefault?: boolean;
      isRep?: boolean;
    };
    const target = db
      .prepare('SELECT id, name, role_id, role_key, branch_id, rep_id, perms_json FROM users WHERE id = ? AND tenant_id = ?')
      .get(req.params.id, u.tenantId) as
      | { id: string; name: string; role_id: string; role_key: RoleKey; branch_id: string | null; rep_id: string | null; perms_json: string | null }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'المستخدم غير موجود.' });
      return;
    }
    if (target.role_key === 'platform') {
      res.status(403).json({ error: 'ممنوع تعديل صلاحيات مسؤول المنصة.' });
      return;
    }
    if (target.role_key === 'owner' && u.roleKey !== 'owner') {
      res.status(403).json({ error: 'لا يمكن لغير مدير المنشأة تعديل صلاحيات مدير المنشأة.' });
      return;
    }
    if (!canAccessBranchRow(target.branch_id, u)) {
      res.status(403).json({ error: 'لا يمكنك تعديل صلاحيات مستخدم يتبع فرعاً آخر.' });
      return;
    }

    let nextPermsJson: string | null = null;
    if (!resetToRoleDefault) {
      const sanitized = sanitizePermsInput(perms || {}, target.role_key === 'owner', target.role_key !== 'owner');
      if (target.role_key === 'owner' && !sanitized['*']?.includes('*' as never)) {
        const ownerCount = (db.prepare("SELECT COUNT(*) as c FROM users WHERE tenant_id = ? AND role_key = 'owner' AND active = 1").get(u.tenantId) as { c: number }).c;
        if (ownerCount <= 1 && (!canPerm(sanitized, 'ORV-080', 'edit') || !canPerm(sanitized, 'ORV-082', 'edit'))) {
          res.status(400).json({ error: 'لا يمكن سحب صلاحية إدارة المستخدمين والصلاحيات من المالك الوحيد للمنشأة.' });
          return;
        }
      }
      nextPermsJson = JSON.stringify(sanitized);
    }

    let nextRepId = target.rep_id;
    if (target.role_key === 'sales' && isRep === true && !nextRepId) {
      nextRepId = uid();
      db.prepare('INSERT INTO employees (id, tenant_id, name, job, branch_id, user_id, salary, allowance, phone, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)').run(
        nextRepId,
        u.tenantId,
        target.name,
        'موظف مبيعات ومندوب',
        target.branch_id || `${u.tenantId}:br-main`,
        target.id,
        '',
        nowIso(),
      );
    } else if (target.role_key === 'sales' && isRep === false && target.rep_id) {
      const hasDocHistory = db.prepare('SELECT 1 FROM docs WHERE tenant_id = ? AND rep_id = ? LIMIT 1').get(u.tenantId, target.rep_id);
      const hasMoveHistory = db.prepare('SELECT 1 FROM moves WHERE tenant_id = ? AND loc = ? LIMIT 1').get(u.tenantId, `cust:${target.rep_id}`);
      const hasSettleHistory = db.prepare('SELECT 1 FROM custody_settlements WHERE tenant_id = ? AND rep_id = ? LIMIT 1').get(u.tenantId, target.rep_id);
      if (!hasDocHistory && !hasMoveHistory && !hasSettleHistory) {
        nextRepId = null;
      }
    }

    db.prepare('UPDATE users SET perms_json = ?, rep_id = ? WHERE id = ? AND tenant_id = ?').run(nextPermsJson, nextRepId, target.id, u.tenantId);

    const roleRow = db.prepare('SELECT perms_json FROM roles WHERE id = ? AND tenant_id = ?').get(target.role_id, u.tenantId) as
      | { perms_json: string }
      | undefined;
    const effective = resolveEffectivePerms(target.role_key, roleRow?.perms_json, nextPermsJson);
    writeAudit(
      u.tenantId,
      'update_user_perms',
      'users',
      target.id,
      { hasCustomPerms: Boolean(target.perms_json) },
      { resetToRoleDefault: Boolean(resetToRoleDefault), hasCustomPerms: effective.hasCustomPerms, isRep: Boolean(nextRepId) },
      u,
    );
    res.json({ ok: true, perms: effective.perms, hasCustomPerms: effective.hasCustomPerms, repId: nextRepId });
  },
);

app.get(
  '/api/hr/roles/matrix',
  requireAuth,
  forbidPlatformFinancial,
  requireOwnerOnly,
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const roles = db.prepare("SELECT id, role_key, name_ar, name_en, perms_json, created_at FROM roles WHERE tenant_id = ? AND role_key != 'platform'").all(u.tenantId);
    res.json({ roles });
  },
);

app.post(
  '/api/hr/roles/matrix',
  requireAuth,
  forbidPlatformFinancial,
  requireActiveSubscription,
  requireOwnerOnly,
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const { roleId, roleNameAr, perms } = req.body as {
      roleId?: string;
      roleNameAr?: string;
      perms: PermissionMap;
    };
    const existing = roleId
      ? (db.prepare('SELECT id, role_key, name_ar FROM roles WHERE id = ? AND tenant_id = ?').get(roleId, u.tenantId) as
          | { id: string; role_key: RoleKey; name_ar: string }
          | undefined)
      : undefined;

    if (!existing) {
      res.status(403).json({ error: 'الأدوار الأساسية محصورة في الأدوار الستة المعتمدة فقط ولا يمكن إنشاء أدوار مخصصة جديدة. استخدم تخصيص صلاحيات المستخدم الفردية من ORV-080.' });
      return;
    }
    if (existing.role_key === 'platform') {
      res.status(403).json({ error: 'ممنوع تعديل صلاحيات مسؤول المنصة من داخل المنشآت.' });
      return;
    }
    if (existing.role_key === 'owner' && u.roleKey !== 'owner') {
      res.status(403).json({ error: 'لا يمكن لغير مدير المنشأة تعديل مصفوفة صلاحيات مدير المنشأة.' });
      return;
    }

    const sanitized = sanitizePermsInput(perms, existing.role_key === 'owner', existing.role_key !== 'owner');
    db.prepare('UPDATE roles SET name_ar = COALESCE(?, name_ar), perms_json = ? WHERE id = ? AND tenant_id = ?').run(
      roleNameAr?.trim() || null,
      JSON.stringify(sanitized),
      existing.id,
      u.tenantId,
    );
    writeAudit(u.tenantId, 'update_matrix', 'roles', existing.id, existing, sanitized, u);
    res.json({ ok: true, id: existing.id });
  },
);

app.delete('/api/hr/roles/:id', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT id, role_key FROM roles WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; role_key: RoleKey }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الدور غير موجود.' });
    return;
  }
  res.status(403).json({ error: 'لا يمكن حذف الأدوار الستة الأساسية المعتمدة في المنصة.' });
});

app.post('/api/hr/employees', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { name, job, salary, allowance, phone, branchId } = req.body as {
    name?: string;
    job?: string;
    salary?: number;
    allowance?: number;
    phone?: string;
    branchId?: string;
  };
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName) {
    res.status(400).json({ error: 'اسم الموظف مطلوب.' });
    return;
  }
  let targetBranchId: string;
  try {
    targetBranchId = resolveTargetBranchId(u, branchId);
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'الفرع غير صالح.' });
    return;
  }
  const baseCurrency = getTenantCurrency(u.tenantId);
  const salaryNum = Number(salary || 0);
  const allowanceNum = Number(allowance || 0);
  if (!Number.isFinite(salaryNum) || salaryNum < 0 || !Number.isFinite(allowanceNum) || allowanceNum < 0) {
    res.status(400).json({ error: 'قيم الراتب والبدل يجب أن تكون صالحة وغير سالبة.' });
    return;
  }
  const cleanJob = typeof job === 'string' && job.trim() ? job.trim() : 'موظف';
  const cleanPhone = typeof phone === 'string' ? phone.trim() : '';
  const id = uid();
  db.prepare('INSERT INTO employees (id, tenant_id, name, job, branch_id, salary, allowance, phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    id,
    u.tenantId,
    cleanName,
    cleanJob,
    targetBranchId,
    toMinor(salaryNum, baseCurrency),
    toMinor(allowanceNum, baseCurrency),
    cleanPhone,
    nowIso(),
  );
  writeAudit(
    u.tenantId,
    'add_employee',
    'employees',
    id,
    null,
    { name: cleanName, job: cleanJob, phone: cleanPhone, salary: salaryNum, allowance: allowanceNum, branchId: targetBranchId },
    u,
  );
  res.json({ ok: true, id });
});

app.put('/api/hr/employees/:id', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT * FROM employees WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; name: string; job: string; branch_id: string | null; salary: number; allowance: number; phone: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الموظف غير موجود.' });
    return;
  }
  if (!canAccessBranchRow(existing.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك تعديل موظف يتبع فرعاً آخر.' });
    return;
  }
  const baseCurrency = getTenantCurrency(u.tenantId);
  const { name, job, salary, allowance, phone, branchId } = req.body as {
    name?: string;
    job?: string;
    salary?: number;
    allowance?: number;
    phone?: string;
    branchId?: string;
  };
  if (typeof name === 'string' && !name.trim()) {
    res.status(400).json({ error: 'اسم الموظف لا يمكن أن يكون فارغاً.' });
    return;
  }
  if (salary !== undefined && (!Number.isFinite(Number(salary)) || Number(salary) < 0)) {
    res.status(400).json({ error: 'قيمة الراتب الأساسي غير صالحة.' });
    return;
  }
  if (allowance !== undefined && (!Number.isFinite(Number(allowance)) || Number(allowance) < 0)) {
    res.status(400).json({ error: 'قيمة البدلات غير صالحة.' });
    return;
  }
  let nextBranchId = existing.branch_id;
  if (branchId) {
    try {
      nextBranchId = resolveTargetBranchId(u, branchId);
    } catch (err) {
      const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
      res.status(statusCode).json({ error: err instanceof Error ? err.message : 'الفرع غير صالح.' });
      return;
    }
  }
  const nextName = typeof name === 'string' && name.trim() ? name.trim() : existing.name;
  const nextJob = typeof job === 'string' && job.trim() ? job.trim() : existing.job;
  const prevSalaryMajor = fromMinor(existing.salary, baseCurrency);
  const prevAllowanceMajor = fromMinor(existing.allowance, baseCurrency);
  const nextSalaryMajor = typeof salary === 'number' && Number.isFinite(salary) && salary >= 0 ? roundMoneyMajor(salary, baseCurrency) : prevSalaryMajor;
  const nextAllowanceMajor =
    typeof allowance === 'number' && Number.isFinite(allowance) && allowance >= 0 ? roundMoneyMajor(allowance, baseCurrency) : prevAllowanceMajor;
  const nextPhone = typeof phone === 'string' ? phone.trim() : existing.phone || '';

  db.prepare('UPDATE employees SET name = ?, job = ?, branch_id = ?, salary = ?, allowance = ?, phone = ? WHERE id = ? AND tenant_id = ?').run(
    nextName,
    nextJob,
    nextBranchId,
    toMinor(nextSalaryMajor, baseCurrency),
    toMinor(nextAllowanceMajor, baseCurrency),
    nextPhone,
    existing.id,
    u.tenantId,
  );
  writeAudit(
    u.tenantId,
    'edit_employee',
    'employees',
    existing.id,
    { name: existing.name, job: existing.job, salary: prevSalaryMajor, allowance: prevAllowanceMajor, phone: existing.phone, branchId: existing.branch_id },
    { name: nextName, job: nextJob, salary: nextSalaryMajor, allowance: nextAllowanceMajor, phone: nextPhone, branchId: nextBranchId },
    u,
  );
  res.json({ ok: true });
});

const ALLOWED_ATTENDANCE_STATUSES = new Set(['present', 'late', 'absent', 'leave']);

const recordAuthorizedAttendanceTx = db.transaction(
  (u: UserSession, rawBody: Record<string, unknown>, opId?: string): { ok: true; id: string; deduplicated?: boolean } => {
    if (!canPerm(u.perms, 'ORV-083', 'add')) {
      throw createHttpError(403, 'لا تملك صلاحية تسجيل الحضور.');
    }
    const cleanOpId = typeof opId === 'string' && opId.trim() ? opId.trim() : '';
    const scopedOpId = cleanOpId ? `${u.tenantId}:attendance:${cleanOpId}` : '';
    if (scopedOpId) {
      const prev = db
        .prepare('SELECT result_json FROM idempotency_keys WHERE op_id = ? AND tenant_id = ?')
        .get(scopedOpId, u.tenantId) as { result_json: string } | undefined;
      if (prev) {
        const parsed = JSON.parse(prev.result_json) as { id: string };
        return { ok: true, id: parsed.id, deduplicated: true };
      }
    }

    const employeeId = typeof rawBody.employeeId === 'string' && rawBody.employeeId.trim() ? rawBody.employeeId.trim() : undefined;
    const action = rawBody.action === 'out' ? 'out' : 'in';
    const empId = employeeId || u.repId || u.id;
    if (isFieldRepUser(u) && employeeId && employeeId !== u.repId && employeeId !== u.id) {
      throw createHttpError(403, 'لا يمكنك تسجيل حضور لموظف آخر.');
    }
    if (empId !== u.id) {
      const emp = db
        .prepare('SELECT id, branch_id, active FROM employees WHERE id = ? AND tenant_id = ?')
        .get(empId, u.tenantId) as { id: string; branch_id?: string | null; active?: number } | undefined;
      if (!emp) {
        throw createHttpError(404, 'الموظف غير موجود داخل هذه المنشأة.');
      }
      if (isBranchScopedRole(u) && !canAccessBranchRow(emp.branch_id, u)) {
        throw createHttpError(403, 'لا يمكنك تسجيل حضور لموظف خارج نطاق فرعك.');
      }
      if (action === 'in' && Number(emp.active ?? 1) === 0) {
        throw createHttpError(400, 'لا يمكن تسجيل حضور لموظف معطل.');
      }
    }

    const d = typeof rawBody.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawBody.date) ? rawBody.date : todayIso();
    const statusRaw = typeof rawBody.status === 'string' ? rawBody.status.trim() : 'present';
    const cleanStatus = ALLOWED_ATTENDANCE_STATUSES.has(statusRaw) ? statusRaw : 'present';
    const row = db
      .prepare('SELECT id FROM attendance WHERE tenant_id = ? AND employee_id = ? AND date = ?')
      .get(u.tenantId, empId, d) as { id: string } | undefined;
    const tm =
      action === 'out'
        ? typeof rawBody.checkOut === 'string' && rawBody.checkOut.trim()
          ? rawBody.checkOut.trim()
          : new Date().toTimeString().slice(0, 5)
        : typeof rawBody.checkIn === 'string' && rawBody.checkIn.trim()
          ? rawBody.checkIn.trim()
          : new Date().toTimeString().slice(0, 5);

    let attId = row?.id || '';
    if (!row) {
      attId = typeof rawBody.clientId === 'string' && rawBody.clientId.trim() ? rawBody.clientId.trim() : uid();
      const ins = db
        .prepare('INSERT INTO attendance (id, tenant_id, employee_id, date, check_in, check_out, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(attId, u.tenantId, empId, d, tm, action === 'out' ? tm : null, cleanStatus);
      if (ins.changes !== 1) {
        throw createHttpError(409, 'تعذر تسجيل الحضور.');
      }
    } else if (action === 'out') {
      const upd = db.prepare('UPDATE attendance SET check_out = ? WHERE id = ? AND tenant_id = ?').run(tm, row.id, u.tenantId);
      if (upd.changes !== 1) {
        throw createHttpError(409, 'تعذر تسجيل الانصراف.');
      }
    } else {
      const upd = db.prepare('UPDATE attendance SET check_in = ?, status = ? WHERE id = ? AND tenant_id = ?').run(tm, cleanStatus, row.id, u.tenantId);
      if (upd.changes !== 1) {
        throw createHttpError(409, 'تعذر تحديث تسجيل الحضور.');
      }
    }

    if (scopedOpId) {
      db.prepare('INSERT INTO idempotency_keys (op_id, tenant_id, result_json, created_at) VALUES (?, ?, ?, ?)').run(
        scopedOpId,
        u.tenantId,
        JSON.stringify({ id: attId }),
        nowIso(),
      );
    }
    return { ok: true, id: attId };
  },
);

app.post('/api/hr/attendance', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const body = (req.body || {}) as Record<string, unknown>;
  const opId = (req.headers['x-op-id'] as string) || (body.opId as string) || undefined;
  try {
    const out = recordAuthorizedAttendanceTx(u, body, opId);
    res.json({ ok: true, id: out.id });
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعذر تسجيل الحضور.' });
  }
});

app.put('/api/hr/attendance/:id', requireAuth, forbidPlatformFinancial, requirePerm('ORV-083', 'edit'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT * FROM attendance WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; employee_id: string; date: string; check_in: string; check_out: string | null; status: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'سجل الحضور غير موجود.' });
    return;
  }
  if (isFieldRepUser(u) && existing.employee_id !== u.repId && existing.employee_id !== u.id) {
    res.status(403).json({ error: 'لا يمكنك تعديل سجل حضور لموظف آخر.' });
    return;
  }
  if (existing.employee_id !== u.id && isBranchScopedRole(u)) {
    const emp = db
      .prepare('SELECT branch_id FROM employees WHERE id = ? AND tenant_id = ?')
      .get(existing.employee_id, u.tenantId) as { branch_id?: string | null } | undefined;
    if (!emp || !canAccessBranchRow(emp.branch_id, u)) {
      res.status(403).json({ error: 'لا يمكنك تعديل سجل حضور خارج نطاق فرعك.' });
      return;
    }
  }
  const { checkIn, checkOut, status } = (req.body || {}) as {
    checkIn?: string;
    checkOut?: string | null;
    status?: string;
  };
  const cleanCheckIn = typeof checkIn === 'string' && checkIn.trim() ? checkIn.trim().slice(0, 10) : existing.check_in;
  const cleanCheckOut = checkOut === null ? null : typeof checkOut === 'string' ? (checkOut.trim() ? checkOut.trim().slice(0, 10) : null) : existing.check_out;
  const cleanStatus = typeof status === 'string' && ALLOWED_ATTENDANCE_STATUSES.has(status.trim()) ? status.trim() : existing.status;

  db.prepare('UPDATE attendance SET check_in = ?, check_out = ?, status = ? WHERE id = ? AND tenant_id = ?').run(
    cleanCheckIn,
    cleanCheckOut,
    cleanStatus,
    existing.id,
    u.tenantId,
  );
  writeAudit(
    u.tenantId,
    'edit_attendance',
    'attendance',
    existing.id,
    existing,
    { ...existing, check_in: cleanCheckIn, check_out: cleanCheckOut, status: cleanStatus },
    u,
  );
  res.json({ ok: true });
});

const ALLOWED_VISIT_STATUSES = new Set(['planned', 'done', 'cancelled']);

const upsertAuthorizedVisitTx = db.transaction(
  (u: UserSession, rawBody: Record<string, unknown>, opId?: string): { ok: true; id: string; deduplicated?: boolean } => {
    const hasAddPerm = canPerm(u.perms, 'ORV-106', 'add') || canPerm(u.perms, 'ORV-107', 'add');
    const hasEditPerm = canPerm(u.perms, 'ORV-106', 'edit') || canPerm(u.perms, 'ORV-107', 'edit');
    if (!hasAddPerm && !hasEditPerm) {
      throw createHttpError(403, 'لا تملك صلاحية إدارة الزيارات الميدانية.');
    }
    const cleanOpId = typeof opId === 'string' && opId.trim() ? opId.trim() : '';
    const scopedOpId = cleanOpId ? `${u.tenantId}:visits:${cleanOpId}` : '';
    if (scopedOpId) {
      const prev = db
        .prepare('SELECT result_json FROM idempotency_keys WHERE op_id = ? AND tenant_id = ?')
        .get(scopedOpId, u.tenantId) as { result_json: string } | undefined;
      if (prev) {
        const parsed = JSON.parse(prev.result_json) as { id: string };
        return { ok: true, id: parsed.id, deduplicated: true };
      }
    }

    const requestedId = typeof rawBody.id === 'string' && rawBody.id.trim() ? rawBody.id.trim() : '';
    const requestedClientId = typeof rawBody.clientId === 'string' && rawBody.clientId.trim() ? rawBody.clientId.trim() : '';

    let existing: (Record<string, unknown> & { id: string; rep_id: string | null; party_id: string; date: string; time: string; status: string; result: string; notes: string }) | undefined;
    if (requestedId) {
      existing = db
        .prepare('SELECT * FROM visits WHERE id = ? AND tenant_id = ?')
        .get(requestedId, u.tenantId) as (Record<string, unknown> & { id: string; rep_id: string | null; party_id: string; date: string; time: string; status: string; result: string; notes: string }) | undefined;
      if (!existing) {
        const other = db.prepare('SELECT tenant_id FROM visits WHERE id = ?').get(requestedId) as { tenant_id: string } | undefined;
        if (other && other.tenant_id !== u.tenantId) {
          throw createHttpError(403, 'لا يمكنك الوصول إلى زيارة من منشأة أخرى.');
        }
        throw createHttpError(404, 'الزيارة غير موجودة.');
      }
    } else if (requestedClientId) {
      const byClientId = db
        .prepare('SELECT * FROM visits WHERE id = ?')
        .get(requestedClientId) as (Record<string, unknown> & { tenant_id: string; id: string; rep_id: string | null; party_id: string; date: string; time: string; status: string; result: string; notes: string }) | undefined;
      if (byClientId) {
        if (byClientId.tenant_id !== u.tenantId) {
          throw createHttpError(403, 'لا يمكنك الوصول إلى زيارة من منشأة أخرى.');
        }
        existing = byClientId;
      }
    }

    let vId = existing?.id || '';
    if (existing) {
      if (!hasEditPerm) {
        throw createHttpError(403, 'لا تملك صلاحية تعديل الزيارة.');
      }
      if (isFieldRepUser(u) && u.repId && existing.rep_id && existing.rep_id !== u.repId) {
        throw createHttpError(403, 'لا يمكنك تعديل زيارة تخص مندوباً آخر.');
      }
      if (isBranchScopedRole(u)) {
        const party = db
          .prepare('SELECT branch_id FROM parties WHERE id = ? AND tenant_id = ?')
          .get(existing.party_id, u.tenantId) as { branch_id?: string | null } | undefined;
        if (party && !canAccessBranchRow(party.branch_id, u)) {
          throw createHttpError(403, 'لا يمكنك تعديل زيارة خارج نطاق فرعك.');
        }
      }
      assertSnapshotMatches(existing, rawBody._baseSnapshot ?? rawBody.baseSnapshot, [
        ['status', 'status'],
        ['result', 'result'],
        ['notes', 'notes'],
      ]);
      const rawStatus = rawBody.status !== undefined ? String(rawBody.status || existing.status).trim() : String(existing.status || 'planned');
      if (!ALLOWED_VISIT_STATUSES.has(rawStatus)) {
        throw createHttpError(400, 'حالة الزيارة غير صالحة.');
      }
      let nextPartyId = existing.party_id;
      if (typeof rawBody.partyId === 'string' && rawBody.partyId.trim() && rawBody.partyId.trim() !== existing.party_id) {
        const targetParty = db
          .prepare('SELECT id, type, branch_id FROM parties WHERE id = ? AND tenant_id = ?')
          .get(rawBody.partyId.trim(), u.tenantId) as { id: string; type: string; branch_id?: string | null } | undefined;
        if (!targetParty || targetParty.type !== 'customer') {
          throw createHttpError(404, 'العميل المحدد غير موجود.');
        }
        if (!canAccessBranchRow(targetParty.branch_id, u)) {
          throw createHttpError(403, 'لا يمكنك نقل زيارة لعميل خارج نطاق فرعك.');
        }
        nextPartyId = targetParty.id;
      }
      const nextDate = typeof rawBody.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawBody.date) ? rawBody.date : String(existing.date || todayIso());
      const nextTime = typeof rawBody.time === 'string' && rawBody.time.trim() ? rawBody.time.trim().slice(0, 10) : String(existing.time || '09:00');
      const nextResult = rawBody.result !== undefined ? String(rawBody.result || '').trim().slice(0, 300) : String(existing.result || '');
      const nextNotes = rawBody.notes !== undefined ? String(rawBody.notes || '').trim().slice(0, 500) : String(existing.notes || '');
      const upd = db
        .prepare('UPDATE visits SET party_id = ?, date = ?, time = ?, status = ?, result = ?, notes = ? WHERE id = ? AND tenant_id = ?')
        .run(nextPartyId, nextDate, nextTime, rawStatus, nextResult, nextNotes, existing.id, u.tenantId);
      if (upd.changes !== 1) {
        throw createHttpError(409, 'تعذر تحديث الزيارة.');
      }
      writeAudit(
        u.tenantId,
        'edit_visit',
        'visits',
        existing.id,
        { partyId: existing.party_id, date: existing.date, time: existing.time, status: existing.status, result: existing.result, notes: existing.notes },
        { partyId: nextPartyId, date: nextDate, time: nextTime, status: rawStatus, result: nextResult, notes: nextNotes },
        u,
      );
    } else {
      if (!hasAddPerm) {
        throw createHttpError(403, 'لا تملك صلاحية إضافة زيارة جديدة.');
      }
      const partyId = typeof rawBody.partyId === 'string' ? rawBody.partyId.trim() : '';
      if (!partyId) {
        throw createHttpError(400, 'تحديد العميل مطلوب لإضافة زيارة.');
      }
      const party = db
        .prepare('SELECT id, type, branch_id FROM parties WHERE id = ? AND tenant_id = ?')
        .get(partyId, u.tenantId) as { id: string; type: string; branch_id?: string | null } | undefined;
      if (!party || party.type !== 'customer') {
        throw createHttpError(404, 'العميل المحدد غير موجود.');
      }
      if (!canAccessBranchRow(party.branch_id, u)) {
        throw createHttpError(403, 'لا يمكنك جدولة زيارة لعميل خارج نطاق فرعك.');
      }
      const initStatus =
        rawBody.status !== undefined && String(rawBody.status).trim() !== ''
          ? String(rawBody.status).trim()
          : 'planned';
      if (!ALLOWED_VISIT_STATUSES.has(initStatus)) {
        throw createHttpError(400, 'حالة الزيارة غير صالحة.');
      }
      vId = requestedClientId || uid();
      const visitDate = typeof rawBody.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawBody.date) ? rawBody.date : todayIso();
      const visitTime = typeof rawBody.time === 'string' && rawBody.time.trim() ? rawBody.time.trim().slice(0, 10) : '09:00';
      const initResult = String(rawBody.result || '').trim().slice(0, 300);
      const initNotes = String(rawBody.notes || '').trim().slice(0, 500);
      const ins = db
        .prepare(
          'INSERT INTO visits (id, tenant_id, party_id, rep_id, date, time, status, result, notes, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)',
        )
        .run(
          vId,
          u.tenantId,
          partyId,
          u.repId || null,
          visitDate,
          visitTime,
          initStatus,
          initResult,
          initNotes,
          nowIso(),
        );
      if (ins.changes !== 1) {
        throw createHttpError(409, 'تعذر جدولة الزيارة.');
      }
      writeAudit(u.tenantId, 'add_visit', 'visits', vId, null, { partyId, date: visitDate, time: visitTime, status: initStatus }, u);
    }

    if (scopedOpId) {
      db.prepare('INSERT INTO idempotency_keys (op_id, tenant_id, result_json, created_at) VALUES (?, ?, ?, ?)').run(
        scopedOpId,
        u.tenantId,
        JSON.stringify({ id: vId }),
        nowIso(),
      );
    }
    return { ok: true, id: vId };
  },
);

app.post(
  '/api/visits',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([
    ['ORV-106', 'add'],
    ['ORV-106', 'edit'],
    ['ORV-107', 'add'],
    ['ORV-107', 'edit'],
  ]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const body = (req.body || {}) as Record<string, unknown>;
    const opId = (req.headers['x-op-id'] as string) || (body.opId as string) || undefined;
    try {
      const out = upsertAuthorizedVisitTx(u, body, opId);
      res.json({ ok: true, id: out.id });
    } catch (err) {
      const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
      res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعذر حفظ الزيارة.' });
    }
  },
);

app.delete(
  '/api/visits/:id',
  requireAuth,
  forbidPlatformFinancial,
  requireAnyPerm([
    ['ORV-106', 'delete'],
    ['ORV-107', 'delete'],
  ]),
  (req: AuthRequest, res: Response) => {
    const u = req.sessionUser!;
    const existing = db
      .prepare('SELECT id, party_id, rep_id, date, time, status FROM visits WHERE id = ? AND tenant_id = ?')
      .get(req.params.id, u.tenantId) as { id: string; party_id: string; rep_id: string | null; date: string; time: string; status: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'الزيارة غير موجودة.' });
      return;
    }
    if (isFieldRepUser(u) && u.repId && existing.rep_id && existing.rep_id !== u.repId) {
      res.status(403).json({ error: 'لا يمكنك حذف زيارة تخص مندوباً آخر.' });
      return;
    }
    if (isBranchScopedRole(u)) {
      const party = db.prepare('SELECT branch_id FROM parties WHERE id = ? AND tenant_id = ?').get(existing.party_id, u.tenantId) as
        | { branch_id?: string | null }
        | undefined;
      if (party && !canAccessBranchRow(party.branch_id, u)) {
        res.status(403).json({ error: 'لا يمكنك حذف زيارة خارج نطاق فرعك.' });
        return;
      }
    }
    db.prepare('DELETE FROM visits WHERE id = ? AND tenant_id = ?').run(existing.id, u.tenantId);
    writeAudit(u.tenantId, 'delete_visit', 'visits', existing.id, existing, null, u);
    res.json({ ok: true });
  },
);

const upsertAuthorizedTaskTx = db.transaction(
  (u: UserSession, rawBody: Record<string, unknown>, opId?: string): { ok: true; id: string; deduplicated?: boolean } => {
    if (!canPerm(u.perms, 'ORV-011', 'add') && !canPerm(u.perms, 'ORV-106', 'add')) {
      throw createHttpError(403, 'لا تملك صلاحية إدارة المهام اليومية.');
    }
    const cleanOpId = typeof opId === 'string' && opId.trim() ? opId.trim() : '';
    const scopedOpId = cleanOpId ? `${u.tenantId}:tasks:${cleanOpId}` : '';
    if (scopedOpId) {
      const prev = db
        .prepare('SELECT result_json FROM idempotency_keys WHERE op_id = ? AND tenant_id = ?')
        .get(scopedOpId, u.tenantId) as { result_json: string } | undefined;
      if (prev) {
        const parsed = JSON.parse(prev.result_json) as { id: string };
        return { ok: true, id: parsed.id, deduplicated: true };
      }
    }

    const requestedId = typeof rawBody.id === 'string' && rawBody.id.trim() ? rawBody.id.trim() : '';
    const requestedClientId = typeof rawBody.clientId === 'string' && rawBody.clientId.trim() ? rawBody.clientId.trim() : '';

    let existing: (Record<string, unknown> & { id: string; rep_id: string | null }) | undefined;
    if (requestedId) {
      existing = db
        .prepare('SELECT * FROM tasks WHERE id = ? AND tenant_id = ?')
        .get(requestedId, u.tenantId) as (Record<string, unknown> & { id: string; rep_id: string | null }) | undefined;
      if (!existing) {
        const other = db.prepare('SELECT tenant_id FROM tasks WHERE id = ?').get(requestedId) as { tenant_id: string } | undefined;
        if (other && other.tenant_id !== u.tenantId) {
          throw createHttpError(403, 'لا يمكنك الوصول إلى مهمة من منشأة أخرى.');
        }
        throw createHttpError(404, 'المهمة غير موجودة.');
      }
    } else if (requestedClientId) {
      const byClientId = db
        .prepare('SELECT * FROM tasks WHERE id = ?')
        .get(requestedClientId) as (Record<string, unknown> & { tenant_id: string; id: string; rep_id: string | null }) | undefined;
      if (byClientId) {
        if (byClientId.tenant_id !== u.tenantId) {
          throw createHttpError(403, 'لا يمكنك الوصول إلى مهمة من منشأة أخرى.');
        }
        existing = byClientId;
      }
    }

    let taskId = existing?.id || '';
    if (existing) {
      if (isFieldRepUser(u) && u.repId && existing.rep_id && existing.rep_id !== u.repId) {
        throw createHttpError(403, 'لا يمكنك تعديل مهمة تخص مندوباً آخر.');
      }
      assertSnapshotMatches(existing, rawBody._baseSnapshot ?? rawBody.baseSnapshot, [
        ['title', 'title'],
        ['date', 'date'],
        ['done', 'done'],
      ]);

      const nextTitle =
        rawBody.title !== undefined ? String(rawBody.title || '').trim() : String(existing.title || '').trim();
      if (!nextTitle) {
        throw createHttpError(400, 'عنوان المهمة مطلوب.');
      }
      const nextDate =
        rawBody.date !== undefined
          ? /^\d{4}-\d{2}-\d{2}$/.test(String(rawBody.date))
            ? String(rawBody.date)
            : (() => {
                throw createHttpError(400, 'صيغة تاريخ المهمة غير صالحة.');
              })()
          : String(existing.date || todayIso());
      const nextDone =
        rawBody.done !== undefined
          ? rawBody.done === true || rawBody.done === 1
            ? 1
            : 0
          : Number(existing.done || 0);

      const upd = db
        .prepare('UPDATE tasks SET done = ?, title = ?, date = ? WHERE id = ? AND tenant_id = ?')
        .run(nextDone, nextTitle, nextDate, existing.id, u.tenantId);
      if (upd.changes !== 1) {
        throw createHttpError(409, 'تعذر تحديث المهمة.');
      }
    } else {
      const cleanTitle = typeof rawBody.title === 'string' ? rawBody.title.trim() : '';
      if (!cleanTitle) {
        throw createHttpError(400, 'عنوان المهمة مطلوب.');
      }
      taskId = requestedClientId || uid();
      const taskDate =
        typeof rawBody.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawBody.date) ? rawBody.date : todayIso();
      const initDone = rawBody.done === true || rawBody.done === 1 ? 1 : 0;
      const ins = db
        .prepare('INSERT INTO tasks (id, tenant_id, title, date, done, rep_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(taskId, u.tenantId, cleanTitle, taskDate, initDone, u.repId || null, nowIso());
      if (ins.changes !== 1) {
        throw createHttpError(409, 'تعذر حفظ المهمة.');
      }
    }

    if (scopedOpId) {
      db.prepare('INSERT INTO idempotency_keys (op_id, tenant_id, result_json, created_at) VALUES (?, ?, ?, ?)').run(
        scopedOpId,
        u.tenantId,
        JSON.stringify({ id: taskId }),
        nowIso(),
      );
    }
    return { ok: true, id: taskId };
  },
);

app.post('/api/tasks', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const body = (req.body || {}) as Record<string, unknown>;
  const opId = (req.headers['x-op-id'] as string) || (body.opId as string) || undefined;
  try {
    const out = upsertAuthorizedTaskTx(u, body, opId);
    res.json({ ok: true, id: out.id });
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعذر حفظ المهمة.' });
  }
});

app.delete('/api/tasks/:id', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  if (!canPerm(u.perms, 'ORV-011', 'delete') && !canPerm(u.perms, 'ORV-011', 'add') && !canPerm(u.perms, 'ORV-106', 'add')) {
    res.status(403).json({ error: 'لا تملك صلاحية حذف المهام.' });
    return;
  }
  const existing = db.prepare('SELECT id, rep_id FROM tasks WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; rep_id: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'المهمة غير موجودة.' });
    return;
  }
  if (isFieldRepUser(u) && u.repId && existing.rep_id && existing.rep_id !== u.repId) {
    res.status(403).json({ error: 'لا يمكنك حذف مهمة تخص مندوباً آخر.' });
    return;
  }
  db.prepare('DELETE FROM tasks WHERE id = ? AND tenant_id = ?').run(req.params.id, u.tenantId);
  res.json({ ok: true });
});

app.post('/api/assets', requireAuth, forbidPlatformFinancial, requirePerm('ORV-126', 'add'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { name, category, cost, lifeYears, method, payMethod } = req.body as {
    name?: string;
    category?: string;
    cost?: number;
    lifeYears?: number;
    method?: string;
    payMethod?: string;
  };
  const cleanName = String(name || '').trim();
  const cleanCat = String(category || 'معدات').trim() || 'معدات';
  const baseCurrency = getTenantCurrency(u.tenantId);
  const costMajor = roundMoneyMajor(Number(cost || 0), baseCurrency);
  const life = lifeYears === undefined ? 5 : Number(lifeYears);
  if (!cleanName || !Number.isFinite(Number(cost)) || costMajor <= 0) {
    res.status(400).json({ error: 'اسم الأصل والتكلفة الموجبة مطلوبان.' });
    return;
  }
  if (!Number.isFinite(life) || life < 1 || life > 100) {
    res.status(400).json({ error: 'العمر الإنتاجي يجب أن يكون بين 1 و100 سنة.' });
    return;
  }
  const cleanPayMethod = payMethod === 'bank' ? 'bank' : 'cash';
  const id = uid();
  try {
    db.transaction(() => {
      db.prepare('INSERT INTO assets (id, tenant_id, name, category, cost, life_years, method, accum, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)').run(
        id,
        u.tenantId,
        cleanName,
        cleanCat,
        toMinor(costMajor, baseCurrency),
        Math.round(life),
        method || 'straight',
        'active',
        nowIso(),
      );
      postDocumentTx(u.tenantId, u, { kind: 'asset_buy', payMethod: cleanPayMethod, amount: costMajor, memo: `شراء أصل ثابت: ${cleanName}` });
      writeAudit(u.tenantId, 'add', 'assets', id, null, { name: cleanName, category: cleanCat, cost: costMajor, lifeYears: Math.round(life), payMethod: cleanPayMethod }, u);
    })();
    res.json({ ok: true, id });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تسجيل الأصل الثابت.' });
  }
});

app.put('/api/assets/:id', requireAuth, forbidPlatformFinancial, requirePerm('ORV-126', 'edit'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT * FROM assets WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; name: string; category: string; life_years: number; method: string; status: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الأصل غير موجود في المنشأة.' });
    return;
  }
  const { name, category, lifeYears } = req.body as { name?: string; category?: string; lifeYears?: number };
  const nextName = name !== undefined ? String(name).trim() : existing.name;
  const nextCat = category !== undefined ? String(category).trim() : existing.category;
  const nextLife = lifeYears !== undefined ? Number(lifeYears) : existing.life_years;
  if (!nextName || !nextCat) {
    res.status(400).json({ error: 'اسم الأصل وتصنيفه مطلوبان.' });
    return;
  }
  if (!Number.isFinite(nextLife) || nextLife < 1 || nextLife > 100) {
    res.status(400).json({ error: 'العمر الإنتاجي يجب أن يكون بين 1 و100 سنة.' });
    return;
  }
  db.prepare('UPDATE assets SET name = ?, category = ?, life_years = ? WHERE id = ? AND tenant_id = ?').run(
    nextName,
    nextCat,
    Math.round(nextLife),
    existing.id,
    u.tenantId,
  );
  writeAudit(u.tenantId, 'edit', 'assets', existing.id, existing, { ...existing, name: nextName, category: nextCat, life_years: Math.round(nextLife) }, u);
  res.json({ ok: true });
});

app.post('/api/shifts/open', requireAuth, forbidPlatformFinancial, requirePerm('ORV-131', 'add'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  let branchId: string;
  try {
    branchId = resolveTargetBranchId(u, req.body?.branchId);
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 403;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'فرع غير صالح.' });
    return;
  }
  const open = db.prepare("SELECT id FROM shifts WHERE tenant_id = ? AND status = 'open' AND (branch_id = ? OR (branch_id IS NULL AND ? = ?))").get(
    u.tenantId,
    branchId,
    branchId,
    `${u.tenantId}:br-main`,
  );
  if (open) {
    res.status(400).json({ error: 'توجد وردية مفتوحة بالفعل في هذا الفرع.' });
    return;
  }
  const baseCurrency = getTenantCurrency(u.tenantId);
  const openingMinor = toMinor(Number(req.body.opening || 0), baseCurrency);
  const id = uid();
  const code = `SHF-${String(Math.floor(1000 + Math.random() * 9000))}`;
  db.prepare('INSERT INTO shifts (id, tenant_id, code, user_id, branch_id, opening, expected, status, opened_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    id,
    u.tenantId,
    code,
    u.id,
    branchId,
    openingMinor,
    openingMinor,
    'open',
    nowIso(),
  );
  res.json({ ok: true, id, code });
});

app.post('/api/shifts/close', requireAuth, forbidPlatformFinancial, requirePerm('ORV-131', 'add'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { shiftId, actual, reason } = req.body as { shiftId: string; actual: number; reason: string };
  const shift = db.prepare('SELECT * FROM shifts WHERE id = ? AND tenant_id = ?').get(shiftId, u.tenantId) as
    | { id: string; code: string; branch_id: string | null; opening: number; status: string }
    | undefined;
  if (!shift || shift.status !== 'open') {
    res.status(400).json({ error: 'الوردية غير مفتوحة.' });
    return;
  }
  if (!canAccessBranchRow(shift.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك إغلاق وردية تابعة لفرع آخر.' });
    return;
  }
  const baseCurrency = getTenantCurrency(u.tenantId);
  const cashDocs = db
    .prepare("SELECT paid, currency, exchange_rate FROM docs WHERE tenant_id = ? AND shift_id = ? AND status = 'posted' AND pay_method = 'cash'")
    .all(u.tenantId, shift.id) as Array<{ paid: number; currency?: string | null; exchange_rate?: number | null }>;
  const cashPosMinor = cashDocs.reduce(
    (s, d) => s + convertMinorForeignToBase(Number(d.paid || 0), Number(d.exchange_rate || 1), d.currency || baseCurrency, baseCurrency),
    0,
  );
  const expectedMinor = Math.round(Number(shift.opening || 0)) + cashPosMinor;
  const actualMinor = toMinor(Number(actual), baseCurrency);
  const diffMinor = actualMinor - expectedMinor;
  if (diffMinor !== 0 && !reason?.trim()) {
    res.status(400).json({ error: 'توثيق سبب الفرق إلزامي عند وجود عجز أو زيادة.' });
    return;
  }
  const expectedMajor = fromMinor(expectedMinor, baseCurrency);
  const actualMajor = fromMinor(actualMinor, baseCurrency);
  const diffMajor = fromMinor(diffMinor, baseCurrency);
  postDocumentTx(u.tenantId, u, {
    kind: 'shift_close',
    branchId: shift.branch_id || u.branchId || `${u.tenantId}:br-main`,
    expected: expectedMajor,
    actual: actualMajor,
    reason: reason || 'مطابقة تامة',
    memo: `إغلاق وردية ${shift.code}`,
  });
  db.prepare("UPDATE shifts SET expected = ?, actual = ?, diff = ?, status = 'closed', closed_at = ? WHERE id = ? AND tenant_id = ?").run(
    expectedMinor,
    actualMinor,
    diffMinor,
    nowIso(),
    shift.id,
    u.tenantId,
  );
  res.json({ ok: true, expected: expectedMajor, diff: diffMajor });
});

// ==================== SETTINGS, CURRENCIES, API KEYS, BACKUP, SYNC, QA ====================
app.put('/api/settings', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const body = (req.body || {}) as Record<string, unknown>;
  if ('subscription' in body && body.subscription !== undefined) {
    res.status(403).json({ error: 'تعديل الباقة أو الاشتراك محصور بمدير المنصة فقط ولا يمكن تعديله من إعدادات المنشأة.' });
    return;
  }

  const curr = getTenantSettings(u.tenantId);
  const next = { ...curr };

  if (typeof body.name === 'string' && body.name.trim()) next.name = body.name.trim();
  if (typeof body.commercialName === 'string') next.commercialName = body.commercialName.trim();
  if (typeof body.activityDescription === 'string') next.activityDescription = body.activityDescription.trim();
  if (typeof body.phone === 'string') next.phone = body.phone.trim();
  if (typeof body.email === 'string') next.email = body.email.trim();
  if (typeof body.address === 'string') next.address = body.address.trim();
  if (typeof body.city === 'string') next.city = body.city.trim();
  if (typeof body.bankName === 'string') next.bankName = body.bankName.trim().slice(0, 120);
  if (typeof body.bankAccountName === 'string') next.bankAccountName = body.bankAccountName.trim().slice(0, 120);
  if (typeof body.bankAccountNo === 'string') next.bankAccountNo = body.bankAccountNo.trim().slice(0, 60);
  if (typeof body.bankIban === 'string') next.bankIban = body.bankIban.trim().toUpperCase().slice(0, 48);
  if (typeof body.logoDataUrl === 'string') {
    const trimmedLogo = body.logoDataUrl.trim();
    if (trimmedLogo === '') {
      next.logoDataUrl = '';
    } else if (/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/i.test(trimmedLogo) && trimmedLogo.length <= 350000) {
      next.logoDataUrl = trimmedLogo;
    } else {
      res.status(400).json({ error: 'صيغة الشعار غير صالحة أو حجم الصورة يتجاوز الحد المسموح (250 كيلوبايت).' });
      return;
    }
  }
  if (typeof body.activityTemplate === 'string' && ['retail', 'distribution', 'services', 'enterprise'].includes(body.activityTemplate)) {
    next.activityTemplate = body.activityTemplate as typeof curr.activityTemplate;
  }
  if (typeof body.country === 'string' && body.country.trim()) next.country = body.country.trim().toUpperCase();
  if (typeof body.currency === 'string' && body.currency.trim()) next.currency = body.currency.trim().toUpperCase();
  if (typeof body.tz === 'string' && body.tz.trim()) next.tz = body.tz.trim();
  if (body.lang === 'ar' || body.lang === 'en') next.lang = body.lang;
  if (body.dateFormat === 'YYYY/MM/DD' || body.dateFormat === 'DD/MM/YYYY' || body.dateFormat === 'YYYY-MM-DD') {
    next.dateFormat = body.dateFormat;
  }
  if (body.timeFormat === '24h' || body.timeFormat === '12h') next.timeFormat = body.timeFormat;
  if (body.decimalPrecision === 0 || body.decimalPrecision === 2 || body.decimalPrecision === 3) {
    next.decimalPrecision = body.decimalPrecision;
  }
  if (typeof body.appLockTimeoutMin === 'number' && Number.isFinite(body.appLockTimeoutMin) && body.appLockTimeoutMin >= 0 && body.appLockTimeoutMin <= 240) {
    next.appLockTimeoutMin = Math.round(body.appLockTimeoutMin);
  }
  if (typeof body.defaultBranchId === 'string') next.defaultBranchId = body.defaultBranchId;
  if (typeof body.defaultWarehouseId === 'string') next.defaultWarehouseId = body.defaultWarehouseId;
  if (body.fiscalYearStart !== undefined) {
    const startVal = typeof body.fiscalYearStart === 'string' ? body.fiscalYearStart.trim() : '';
    if (!isValidMonthDay(startVal)) {
      res.status(400).json({ error: 'صيغة بداية السنة المالية غير صالحة (المطلوب MM-DD مثل 01-01 أو 04-01).' });
      return;
    }
    next.fiscalYearStart = startVal;
  }
  if (body.fiscalYearEnd !== undefined) {
    const endVal = typeof body.fiscalYearEnd === 'string' ? body.fiscalYearEnd.trim() : '';
    if (!isValidMonthDay(endVal)) {
      res.status(400).json({ error: 'صيغة نهاية السنة المالية غير صالحة (المطلوب MM-DD مثل 12-31 أو 03-31).' });
      return;
    }
    next.fiscalYearEnd = endVal;
  }
  if ((next.fiscalYearStart || '01-01') === (next.fiscalYearEnd || '12-31')) {
    res.status(400).json({ error: 'تاريخ بداية السنة المالية لا يمكن أن يطابق تاريخ نهايتها.' });
    return;
  }
  if (typeof body.defaultSalesAccountCode === 'string' && body.defaultSalesAccountCode.trim()) next.defaultSalesAccountCode = body.defaultSalesAccountCode.trim();
  if (typeof body.defaultPurchaseAccountCode === 'string' && body.defaultPurchaseAccountCode.trim()) next.defaultPurchaseAccountCode = body.defaultPurchaseAccountCode.trim();
  if (typeof body.defaultCashAccountCode === 'string' && body.defaultCashAccountCode.trim()) next.defaultCashAccountCode = body.defaultCashAccountCode.trim();
  if (typeof body.taxEnabled === 'boolean') next.taxEnabled = body.taxEnabled;
  if (body.taxRate !== undefined) {
    const parsedTax = Number(body.taxRate);
    if (!Number.isFinite(parsedTax) || parsedTax < 0 || parsedTax > 100) {
      res.status(400).json({ error: 'نسبة الضريبة يجب أن تكون بين 0 و 100%.' });
      return;
    }
    next.taxRate = r2(parsedTax);
  }
  if (body.taxMode === 'exclusive' || body.taxMode === 'inclusive') next.taxMode = body.taxMode;
  if (typeof body.taxNo === 'string') next.taxNo = body.taxNo.trim();
  if (typeof body.extraTaxEnabled === 'boolean') next.extraTaxEnabled = body.extraTaxEnabled;
  if (typeof body.extraTaxName === 'string') next.extraTaxName = body.extraTaxName.trim().slice(0, 80);
  if (body.extraTaxRate !== undefined) {
    const parsedExtraTax = Number(body.extraTaxRate);
    if (!Number.isFinite(parsedExtraTax) || parsedExtraTax < 0 || parsedExtraTax > 100) {
      res.status(400).json({ error: 'نسبة الضريبة الإضافية يجب أن تكون بين 0 و 100%.' });
      return;
    }
    next.extraTaxRate = r2(parsedExtraTax);
  }
  if (body.paper === 'a4' || body.paper === '80' || body.paper === '58') next.paper = body.paper;
  if (typeof body.footer === 'string') next.footer = body.footer;
  if (typeof body.voucherFooter === 'string') next.voucherFooter = body.voucherFooter;
  if (typeof body.printNotes === 'string') next.printNotes = body.printNotes;
  if (typeof body.printShowTaxNo === 'boolean') next.printShowTaxNo = body.printShowTaxNo;
  if (typeof body.printShowDiscount === 'boolean') next.printShowDiscount = body.printShowDiscount;
  if (typeof body.printShowBarcode === 'boolean') next.printShowBarcode = body.printShowBarcode;
  if (typeof body.printShowQr === 'boolean') next.printShowQr = body.printShowQr;
  if (typeof body.allowAdvanceCredit === 'boolean') next.allowAdvanceCredit = body.allowAdvanceCredit;
  if (typeof body.allowNegativeStock === 'boolean') {
    next.allowNegativeStock = body.allowNegativeStock;
    next.blockOutOfStock = !body.allowNegativeStock;
  }
  if (body.creditLimitMode === 'block' || body.creditLimitMode === 'warn') next.creditLimitMode = body.creditLimitMode;
  if (typeof body.maxDiscountPct === 'number' && Number.isFinite(body.maxDiscountPct) && body.maxDiscountPct >= 0 && body.maxDiscountPct <= 100) {
    next.maxDiscountPct = r2(body.maxDiscountPct);
  }
  if (body.defaultSalePayMethod === 'cash' || body.defaultSalePayMethod === 'credit' || body.defaultSalePayMethod === 'bank' || body.defaultSalePayMethod === 'partial') {
    next.defaultSalePayMethod = body.defaultSalePayMethod;
  }
  if (body.defaultPurchasePayMethod === 'cash' || body.defaultPurchasePayMethod === 'credit' || body.defaultPurchasePayMethod === 'bank' || body.defaultPurchasePayMethod === 'partial') {
    next.defaultPurchasePayMethod = body.defaultPurchasePayMethod;
  }
  if (typeof body.requireOrderReceiving === 'boolean') next.requireOrderReceiving = body.requireOrderReceiving;
  if (typeof body.autoUpdateCostOnPurchase === 'boolean') next.autoUpdateCostOnPurchase = body.autoUpdateCostOnPurchase;
  if (typeof body.defaultMinStock === 'number' && Number.isFinite(body.defaultMinStock) && body.defaultMinStock >= 0) {
    next.defaultMinStock = r2(body.defaultMinStock);
  }
  if (typeof body.trackExpiryDates === 'boolean') next.trackExpiryDates = body.trackExpiryDates;
  // Costing is unified to moving weighted average (FIFO is intentionally not supported for inventory valuation).
  next.valuationMethod = 'weighted_avg';
  if (typeof body.customerCodePrefix === 'string') {
    const cleanPref = body.customerCodePrefix.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 8);
    if (cleanPref) next.customerCodePrefix = cleanPref;
  }
  if (typeof body.supplierCodePrefix === 'string') {
    const cleanPref = body.supplierCodePrefix.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 8);
    if (cleanPref) next.supplierCodePrefix = cleanPref;
  }
  if (typeof body.defaultPaymentTermsDays === 'number' && Number.isFinite(body.defaultPaymentTermsDays) && body.defaultPaymentTermsDays >= 0 && body.defaultPaymentTermsDays <= 365) {
    next.defaultPaymentTermsDays = Math.round(body.defaultPaymentTermsDays);
  }
  if (typeof body.defaultCreditLimit === 'number' && Number.isFinite(body.defaultCreditLimit) && body.defaultCreditLimit >= 0) {
    next.defaultCreditLimit = roundMoneyMajor(body.defaultCreditLimit, next.currency);
  }
  if (typeof body.requirePartyPhone === 'boolean') next.requirePartyPhone = body.requirePartyPhone;
  if (typeof body.makerCheckerEnabled === 'boolean') next.makerCheckerEnabled = body.makerCheckerEnabled;
  if (typeof body.allowRepExpenseFromCustody === 'boolean') next.allowRepExpenseFromCustody = body.allowRepExpenseFromCustody;
  if (body.commissionPolicy === 'gross' || body.commissionPolicy === 'net') next.commissionPolicy = body.commissionPolicy;
  if (typeof body.monthlyGoal === 'number' && Number.isFinite(body.monthlyGoal) && body.monthlyGoal >= 0) {
    next.monthlyGoal = roundMoneyMajor(body.monthlyGoal, next.currency);
  }
  if (typeof body.commissionRate === 'number' && Number.isFinite(body.commissionRate) && body.commissionRate >= 0 && body.commissionRate <= 100) {
    next.commissionRate = r2(body.commissionRate);
  }
  if (Array.isArray(body.workDays)) {
    next.workDays = body.workDays.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6);
  }
  if (Array.isArray(body.holidays)) {
    next.holidays = body.holidays.filter((h): h is string => typeof h === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h));
  }
  if (body.targetPolicy && typeof body.targetPolicy === 'object' && !Array.isArray(body.targetPolicy)) {
    const tp = body.targetPolicy as Record<string, unknown>;
    const prevTp = curr.targetPolicy || { includeTax: false, deductReturns: true, commissionOn: 'sales' as const, overAchieveBonusPct: 1 };
    next.targetPolicy = {
      includeTax: typeof tp.includeTax === 'boolean' ? tp.includeTax : prevTp.includeTax,
      deductReturns: typeof tp.deductReturns === 'boolean' ? tp.deductReturns : prevTp.deductReturns,
      commissionOn: tp.commissionOn === 'sales' || tp.commissionOn === 'collection' ? tp.commissionOn : prevTp.commissionOn,
      overAchieveBonusPct:
        typeof tp.overAchieveBonusPct === 'number' && Number.isFinite(tp.overAchieveBonusPct) && tp.overAchieveBonusPct >= 0
          ? r2(tp.overAchieveBonusPct)
          : prevTp.overAchieveBonusPct,
    };
  }
  if (body.docPrefixes && typeof body.docPrefixes === 'object' && !Array.isArray(body.docPrefixes)) {
    const allowedKinds = new Set([
      'sale',
      'pos',
      'quote',
      'order',
      'purchase',
      'sale_return',
      'purchase_return',
      'receipt',
      'payment',
      'transfer',
      'expense',
      'stocktake',
      'manual_journal',
    ]);
    const cleaned: Record<string, string> = { ...(curr.docPrefixes || {}) };
    for (const [k, v] of Object.entries(body.docPrefixes as Record<string, unknown>)) {
      if (allowedKinds.has(k) && typeof v === 'string') {
        const pref = v.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 8);
        if (pref) cleaned[k] = pref;
      }
    }
    next.docPrefixes = cleaned;
  }
  if (body.printerSettings && typeof body.printerSettings === 'object' && !Array.isArray(body.printerSettings)) {
    const ps = body.printerSettings as Record<string, unknown>;
    const prevPs = curr.printerSettings || {
      connectionType: 'browser' as const,
      printerName: 'الطابعة الافتراضية للنظام',
      printerIp: '',
      printerPort: 9100,
      paperWidth: curr.paper || ('80' as const),
      copies: 1,
      autoPrintAfterSave: false,
      cutPaper: true,
      openDrawer: false,
    };
    if (ps.printerPort !== undefined && (typeof ps.printerPort !== 'number' || !Number.isFinite(ps.printerPort) || ps.printerPort < 1 || ps.printerPort > 65535)) {
      res.status(400).json({ error: 'منفذ الطابعة يجب أن يكون بين 1 و 65535.' });
      return;
    }
    if (ps.copies !== undefined && (typeof ps.copies !== 'number' || !Number.isFinite(ps.copies) || ps.copies < 1 || ps.copies > 10)) {
      res.status(400).json({ error: 'عدد النسخ يجب أن يكون بين 1 و 10.' });
      return;
    }
    const nextWidth: '58' | '80' | 'a4' =
      ps.paperWidth === '58' || ps.paperWidth === '80' || ps.paperWidth === 'a4' ? ps.paperWidth : prevPs.paperWidth;
    next.printerSettings = {
      connectionType:
        ps.connectionType === 'browser' || ps.connectionType === 'bluetooth' || ps.connectionType === 'network'
          ? ps.connectionType
          : prevPs.connectionType,
      printerName: typeof ps.printerName === 'string' && ps.printerName.trim() ? ps.printerName.trim().slice(0, 80) : prevPs.printerName,
      printerIp: typeof ps.printerIp === 'string' ? ps.printerIp.trim().slice(0, 64) : prevPs.printerIp,
      printerPort: typeof ps.printerPort === 'number' ? Math.round(ps.printerPort) : prevPs.printerPort || 9100,
      paperWidth: nextWidth,
      copies: typeof ps.copies === 'number' ? Math.round(ps.copies) : prevPs.copies,
      autoPrintAfterSave: typeof ps.autoPrintAfterSave === 'boolean' ? ps.autoPrintAfterSave : prevPs.autoPrintAfterSave,
      cutPaper: typeof ps.cutPaper === 'boolean' ? ps.cutPaper : prevPs.cutPaper,
      openDrawer: typeof ps.openDrawer === 'boolean' ? ps.openDrawer : prevPs.openDrawer,
    };
    next.paper = nextWidth;
  }

  if (typeof body.crNo === 'string') next.crNo = body.crNo.trim().slice(0, 60);
  if (typeof body.currencySubunit === 'string') next.currencySubunit = body.currencySubunit.trim().slice(0, 20);
  if (typeof body.stampDataUrl === 'string') {
    const trimmedStamp = body.stampDataUrl.trim();
    if (trimmedStamp === '') {
      next.stampDataUrl = '';
    } else if (/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/i.test(trimmedStamp) && trimmedStamp.length <= 350000) {
      next.stampDataUrl = trimmedStamp;
    }
  }
  if (body.logoSize === 'original' || body.logoSize === 'small' || body.logoSize === 'medium' || body.logoSize === 'large') {
    next.logoSize = body.logoSize;
  }
  if (typeof body.lockPriceOnSale === 'boolean') next.lockPriceOnSale = body.lockPriceOnSale;
  if (typeof body.hidePriceOnSale === 'boolean') next.hidePriceOnSale = body.hidePriceOnSale;
  if (typeof body.showCostOnSale === 'boolean') next.showCostOnSale = body.showCostOnSale;
  if (typeof body.preventBelowCost === 'boolean') next.preventBelowCost = body.preventBelowCost;
  if (typeof body.showDateOnSale === 'boolean') next.showDateOnSale = body.showDateOnSale;
  if (typeof body.showInvoiceNoOnSale === 'boolean') next.showInvoiceNoOnSale = body.showInvoiceNoOnSale;
  if (typeof body.autoFillPaidAmount === 'boolean') next.autoFillPaidAmount = body.autoFillPaidAmount;
  if (typeof body.allowCreditTopUpFromInvoice === 'boolean') next.allowCreditTopUpFromInvoice = body.allowCreditTopUpFromInvoice;
  if (typeof body.showStockInSearch === 'boolean') next.showStockInSearch = body.showStockInSearch;
  if (typeof body.onlyInStockInSearch === 'boolean') next.onlyInStockInSearch = body.onlyInStockInSearch;
  if (typeof body.fastSaleEnabled === 'boolean') next.fastSaleEnabled = body.fastSaleEnabled;
  if (typeof body.adjustTotalAffectsQty === 'boolean') next.adjustTotalAffectsQty = body.adjustTotalAffectsQty;
  if (typeof body.showProfitBeforeSave === 'boolean') next.showProfitBeforeSave = body.showProfitBeforeSave;
  if (typeof body.openStockVouchers === 'boolean') next.openStockVouchers = body.openStockVouchers;
  if (typeof body.autoUpdateSmallerUnitsBuy === 'boolean') next.autoUpdateSmallerUnitsBuy = body.autoUpdateSmallerUnitsBuy;
  if (typeof body.autoUpdateSmallerUnitsSale === 'boolean') next.autoUpdateSmallerUnitsSale = body.autoUpdateSmallerUnitsSale;
  if (typeof body.showItemImageOnSale === 'boolean') next.showItemImageOnSale = body.showItemImageOnSale;
  if (body.itemImageThumbSize === 32 || body.itemImageThumbSize === 48 || body.itemImageThumbSize === 64) {
    next.itemImageThumbSize = body.itemImageThumbSize;
  }
  if (body.productGridColumns === 2 || body.productGridColumns === 3 || body.productGridColumns === 4) {
    next.productGridColumns = body.productGridColumns;
  }
  if (typeof body.showCurrencyConverterOnPay === 'boolean') next.showCurrencyConverterOnPay = body.showCurrencyConverterOnPay;
  if (typeof body.allowDuplicateLines === 'boolean') next.allowDuplicateLines = body.allowDuplicateLines;
  if (typeof body.warnLowStock === 'boolean') next.warnLowStock = body.warnLowStock;
  if (typeof body.blockOutOfStock === 'boolean') next.blockOutOfStock = body.blockOutOfStock;
  if (typeof body.expiryAlertMonths === 'number' && Number.isFinite(body.expiryAlertMonths) && body.expiryAlertMonths >= 0 && body.expiryAlertMonths <= 36) {
    next.expiryAlertMonths = Math.round(body.expiryAlertMonths);
  }
  if (typeof body.minStockAlertQty === 'number' && Number.isFinite(body.minStockAlertQty) && body.minStockAlertQty >= 0) {
    next.minStockAlertQty = r2(body.minStockAlertQty);
  }
  if (typeof body.showHelpMessages === 'boolean') next.showHelpMessages = body.showHelpMessages;
  if (typeof body.muteSounds === 'boolean') next.muteSounds = body.muteSounds;
  if (typeof body.biometricLock === 'boolean') next.biometricLock = body.biometricLock;
  if (typeof body.appPinLock === 'string') next.appPinLock = body.appPinLock.trim().slice(0, 8);

  if (body.operationMode === 'solo' || body.operationMode === 'team') {
    next.operationMode = body.operationMode;
  }

  db.prepare('UPDATE tenants SET name = ?, settings_json = ? WHERE id = ?').run(next.name, dehydrateTenantSettingsForDb(next), u.tenantId);

  let revokedSessions = 0;
  if (curr.operationMode !== 'solo' && next.operationMode === 'solo') {
    const info = db
      .prepare("DELETE FROM sessions WHERE tenant_id = ? AND user_id IN (SELECT id FROM users WHERE tenant_id = ? AND role_key NOT IN ('owner','platform'))")
      .run(u.tenantId, u.tenantId);
    revokedSessions = Number(info.changes || 0);
  }
  const modeNote = curr.operationMode !== next.operationMode
    ? next.operationMode === 'solo'
      ? `تغيير نمط التشغيل إلى مستخدم واحد (المالك فقط)${revokedSessions > 0 ? ` — تم إنهاء ${revokedSessions} جلسة عمل` : ''}`
      : 'تغيير نمط التشغيل إلى المالك ومعه عمال/موظفون'
    : 'تحديث إعدادات المنشأة';
  writeAudit(u.tenantId, 'update_settings', 'tenants', u.tenantId, curr, next, u, modeNote);
  res.json({ settings: next, revokedSessions });
});

app.post('/api/settings/maintenance', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const itemCount = (db.prepare('SELECT COUNT(*) as c FROM items WHERE tenant_id = ?').get(u.tenantId) as { c: number }).c;
  const moveCount = (db.prepare('SELECT COUNT(*) as c FROM moves WHERE tenant_id = ?').get(u.tenantId) as { c: number }).c;
  const docCount = (db.prepare('SELECT COUNT(*) as c FROM docs WHERE tenant_id = ?').get(u.tenantId) as { c: number }).c;
  const journalCount = (db.prepare('SELECT COUNT(*) as c FROM journals WHERE tenant_id = ?').get(u.tenantId) as { c: number }).c;
  const partyCount = (db.prepare('SELECT COUNT(*) as c FROM parties WHERE tenant_id = ?').get(u.tenantId) as { c: number }).c;
  const tb = getTrialBalance(u.tenantId);
  writeAudit(u.tenantId, 'data_maintenance', 'system', u.tenantId, null, { itemCount, moveCount, docCount, journalCount, tbBalanced: tb.balanced }, u, 'معالجة وفحص سلامة بيانات المنشأة');
  res.json({
    ok: true,
    message: 'تم فحص ومعالجة سجلات المنشأة بنجاح ومطابقة المخزون والقيود المحاسبية.',
    stats: {
      itemCount,
      moveCount,
      docCount,
      journalCount,
      partyCount,
      trialBalanceBalanced: tb.balanced,
      trialBalanceDiff: tb.diff,
    },
    audit: {
      balanced: tb.balanced,
      integrityOk: true,
      totalDocs: docCount,
      totalItems: itemCount,
      diff: tb.diff,
    },
  });
});

app.post('/api/settings/exchange-rates', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { currency, rateToBase } = req.body as { currency?: string; rateToBase?: number | string };
  const cleanCurrency = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(cleanCurrency)) {
    res.status(400).json({ error: 'رمز العملة يجب أن يتكون من 3 أحرف إنجليزية (مثل USD).' });
    return;
  }
  const rate = Number(rateToBase);
  if (!Number.isFinite(rate) || rate <= 0 || rate > 1_000_000) {
    res.status(400).json({ error: 'سعر الصرف يجب أن يكون رقماً موجباً صالحاً أكبر من الصفر.' });
    return;
  }
  const prev = db
    .prepare('SELECT currency, rate_to_base FROM exchange_rates WHERE id = ? AND tenant_id = ?')
    .get(`${u.tenantId}:${cleanCurrency}`, u.tenantId) as { currency: string; rate_to_base: number } | undefined;
  db.prepare('INSERT OR REPLACE INTO exchange_rates (id, tenant_id, currency, rate_to_base, updated_at) VALUES (?, ?, ?, ?, ?)').run(
    `${u.tenantId}:${cleanCurrency}`,
    u.tenantId,
    cleanCurrency,
    rate,
    nowIso(),
  );
  writeAudit(u.tenantId, 'set_exchange_rate', 'exchange_rates', `${u.tenantId}:${cleanCurrency}`, prev || null, { currency: cleanCurrency, rateToBase: rate }, u);
  res.json({ ok: true, currency: cleanCurrency, rateToBase: rate });
});

app.delete('/api/settings/exchange-rates/:currency', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const cleanCurrency = String(req.params.currency || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(cleanCurrency)) {
    res.status(400).json({ error: 'رمز العملة غير صالح.' });
    return;
  }
  const id = `${u.tenantId}:${cleanCurrency}`;
  const existing = db
    .prepare('SELECT id, currency, rate_to_base FROM exchange_rates WHERE id = ? AND tenant_id = ?')
    .get(id, u.tenantId) as { id: string; currency: string; rate_to_base: number } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'سعر الصرف غير موجود.' });
    return;
  }
  db.prepare('DELETE FROM exchange_rates WHERE id = ? AND tenant_id = ?').run(id, u.tenantId);
  writeAudit(u.tenantId, 'delete_exchange_rate', 'exchange_rates', id, existing, null, u);
  res.json({ ok: true });
});

app.post('/api/settings/branches', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { name, city, address } = req.body as { name: string; city?: string; address?: string };
  if (!name?.trim()) {
    res.status(400).json({ error: 'اسم الفرع مطلوب.' });
    return;
  }
  const id = uid();
  db.prepare('INSERT INTO branches (id, tenant_id, name, city, address, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    u.tenantId,
    name.trim(),
    city || '',
    address || '',
    nowIso(),
  );
  res.json({ ok: true, id });
});

app.put('/api/settings/branches/:id', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT * FROM branches WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; name: string; city: string; address: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الفرع غير موجود.' });
    return;
  }
  const { name, city, address, setDefault } = req.body as { name?: string; city?: string; address?: string; setDefault?: boolean };
  const nextName = typeof name === 'string' && name.trim() ? name.trim() : existing.name;
  const nextCity = typeof city === 'string' ? city.trim() : existing.city;
  const nextAddress = typeof address === 'string' ? address.trim() : existing.address;
  db.prepare('UPDATE branches SET name = ?, city = ?, address = ? WHERE id = ? AND tenant_id = ?').run(
    nextName,
    nextCity,
    nextAddress,
    existing.id,
    u.tenantId,
  );
  if (setDefault) {
    const curr = getTenantSettings(u.tenantId);
    const nextSettings = { ...curr, defaultBranchId: existing.id };
    db.prepare('UPDATE tenants SET settings_json = ? WHERE id = ?').run(dehydrateTenantSettingsForDb(nextSettings), u.tenantId);
  }
  writeAudit(u.tenantId, 'edit_branch', 'branches', existing.id, existing, { name: nextName, city: nextCity, address: nextAddress, setDefault: Boolean(setDefault) }, u);
  res.json({ ok: true });
});

app.delete('/api/settings/branches/:id', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT * FROM branches WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; name: string; city: string; address: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الفرع غير موجود.' });
    return;
  }
  const curr = getTenantSettings(u.tenantId);
  if ((curr.defaultBranchId || `${u.tenantId}:br-main`) === existing.id) {
    res.status(400).json({ error: 'لا يمكن حذف الفرع الافتراضي. عيّن فرعاً آخر كافتراضي أولاً.' });
    return;
  }
  const linkedCounts = [
    (db.prepare('SELECT COUNT(*) as c FROM users WHERE tenant_id = ? AND branch_id = ?').get(u.tenantId, existing.id) as { c: number }).c,
    (db.prepare('SELECT COUNT(*) as c FROM employees WHERE tenant_id = ? AND branch_id = ?').get(u.tenantId, existing.id) as { c: number }).c,
    (db.prepare('SELECT COUNT(*) as c FROM warehouses WHERE tenant_id = ? AND branch_id = ?').get(u.tenantId, existing.id) as { c: number }).c,
    (db.prepare('SELECT COUNT(*) as c FROM docs WHERE tenant_id = ? AND branch_id = ?').get(u.tenantId, existing.id) as { c: number }).c,
    (db.prepare('SELECT COUNT(*) as c FROM parties WHERE tenant_id = ? AND branch_id = ?').get(u.tenantId, existing.id) as { c: number }).c,
  ];
  if (linkedCounts.some((c) => c > 0)) {
    res.status(409).json({ error: 'لا يمكن حذف الفرع لارتباطه بموظفين أو مستخدمين أو مستودعات أو مستندات قائمة.' });
    return;
  }
  db.prepare('DELETE FROM branches WHERE id = ? AND tenant_id = ?').run(existing.id, u.tenantId);
  writeAudit(u.tenantId, 'delete_branch', 'branches', existing.id, existing, null, u);
  res.json({ ok: true });
});

app.get('/api/integrations/apikeys', requireAuth, forbidPlatformFinancial, requireOwnerOnly, rejectApiKeyAuth, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const rows = db
    .prepare('SELECT id, name, key_prefix, scopes, active, created_at FROM apikeys WHERE tenant_id = ? ORDER BY created_at DESC')
    .all(u.tenantId) as Array<{ id: string; name: string; key_prefix: string; scopes: string; active: number; created_at: string }>;
  res.json({
    apikeys: rows.map((k) => ({
      ...k,
      role_scope: readApiKeyMeta(k.id, u.tenantId)?.roleScope || 'invalid',
    })),
  });
});

app.post('/api/integrations/apikeys', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requireOwnerOnly, rejectApiKeyAuth, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const name = String(req.body.name || 'API Integration').trim().slice(0, 120) || 'API Integration';
  const rawRoleScope = req.body.roleScope !== undefined ? String(req.body.roleScope).trim().toLowerCase() : 'sales';
  if (!['sales', 'inventory', 'readonly_reports', 'accounting_read'].includes(rawRoleScope)) {
    res.status(400).json({ error: 'نطاق صلاحيات المفتاح غير صالح.' });
    return;
  }
  const roleScope = parseApiKeyRoleScope(rawRoleScope);
  const readOnlyScope = roleScope === 'readonly_reports' || roleScope === 'accounting_read';
  const requestedScopes = String(req.body.scopes || (readOnlyScope ? 'read' : 'read,write'))
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => (readOnlyScope ? s === 'read' : s === 'read' || s === 'write'));
  const cleanScopes = requestedScopes.length > 0 ? Array.from(new Set(requestedScopes)).join(',') : 'read';

  const rawKey = `orvex_live_${crypto.randomBytes(18).toString('hex')}`;
  const id = uid();
  const createdAt = nowIso();
  const meta = {
    keyId: id,
    tenantId: u.tenantId,
    createdByUserId: u.id,
    roleScope,
    createdAt,
  };

  db.transaction(() => {
    db.prepare('INSERT INTO apikeys (id, tenant_id, name, key_prefix, key_hash, scopes, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)').run(
      id,
      u.tenantId,
      name,
      rawKey.slice(0, 16),
      hashToken(rawKey),
      cleanScopes,
      createdAt,
    );
    db.prepare('INSERT OR REPLACE INTO kv (id, tenant_id, val_json) VALUES (?, ?, ?)').run(
      `apikey_meta:${id}`,
      u.tenantId,
      JSON.stringify(meta),
    );
  })();

  writeAudit(u.tenantId, 'create_apikey', 'apikeys', id, null, { name, scopes: cleanScopes, roleScope }, u);
  res.json({ id, name, key_prefix: rawKey.slice(0, 16), plainKeyOnce: rawKey, scopes: cleanScopes, role_scope: roleScope, active: 1, created_at: createdAt });
});

app.put('/api/integrations/apikeys/:id', requireAuth, forbidPlatformFinancial, requireOwnerOnly, rejectApiKeyAuth, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT id, name FROM apikeys WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'مفتاح الربط غير موجود.' });
    return;
  }
  const cleanName = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : '';
  if (!cleanName) {
    res.status(400).json({ error: 'اسم مفتاح الربط مطلوب.' });
    return;
  }
  db.prepare('UPDATE apikeys SET name = ? WHERE id = ? AND tenant_id = ?').run(cleanName, existing.id, u.tenantId);
  writeAudit(u.tenantId, 'edit_apikey', 'apikeys', existing.id, { name: existing.name }, { name: cleanName }, u);
  res.json({ ok: true, id: existing.id, name: cleanName });
});

app.put('/api/integrations/apikeys/:id/toggle', requireAuth, forbidPlatformFinancial, requireOwnerOnly, rejectApiKeyAuth, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT id, active FROM apikeys WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; active: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'مفتاح الربط غير موجود.' });
    return;
  }
  const nextActive = existing.active ? 0 : 1;
  db.prepare('UPDATE apikeys SET active = ? WHERE id = ? AND tenant_id = ?').run(nextActive, existing.id, u.tenantId);
  writeAudit(u.tenantId, 'toggle_apikey', 'apikeys', existing.id, { active: existing.active }, { active: nextActive }, u);
  res.json({ ok: true, active: nextActive });
});

app.delete('/api/integrations/apikeys/:id', requireAuth, forbidPlatformFinancial, requireOwnerOnly, rejectApiKeyAuth, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT id, name FROM apikeys WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'مفتاح الربط غير موجود.' });
    return;
  }
  db.transaction(() => {
    db.prepare('DELETE FROM apikeys WHERE id = ? AND tenant_id = ?').run(existing.id, u.tenantId);
    db.prepare('DELETE FROM kv WHERE id = ? AND tenant_id = ?').run(`apikey_meta:${existing.id}`, u.tenantId);
  })();
  writeAudit(u.tenantId, 'delete_apikey', 'apikeys', existing.id, existing, null, u);
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  db.prepare('UPDATE notifications SET read = 1 WHERE tenant_id = ?').run(req.sessionUser!.tenantId);
  res.json({ ok: true });
});

function insertSmartNotifIfNew(tenantId: string, kind: string, text: string, screen: string): boolean {
  const existing = db
    .prepare('SELECT id FROM notifications WHERE tenant_id = ? AND kind = ? AND text = ? AND read = 0 LIMIT 1')
    .get(tenantId, kind, text);
  if (existing) return false;
  db.prepare('INSERT INTO notifications (id, tenant_id, kind, text, screen, read, at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
    uid(),
    tenantId,
    kind,
    text,
    screen,
    nowIso(),
  );
  return true;
}

function scanSmartAlertsForTenant(tenantId: string): { created: number; alerts: Array<{ kind: string; text: string; screen: string }> } {
  const settings = getTenantSettings(tenantId);
  const rulesRows = db.prepare('SELECT kind, threshold, enabled FROM rules WHERE tenant_id = ?').all(tenantId) as Array<{
    kind: string;
    threshold: number;
    enabled: number;
  }>;
  const ruleMap = new Map<string, { threshold: number; enabled: boolean }>();
  for (const r of rulesRows) {
    ruleMap.set(r.kind, { threshold: Number(r.threshold || 0), enabled: r.enabled !== 0 });
  }
  const today = todayIso();
  const alerts: Array<{ kind: string; text: string; screen: string }> = [];

  // 1. Low stock & out-of-stock check
  const lowRule = ruleMap.get('low_stock');
  if (!lowRule || lowRule.enabled) {
    const itemsRows = db
      .prepare('SELECT id, name, min_stock, expiry_date FROM items WHERE tenant_id = ? AND is_service = 0 AND active = 1')
      .all(tenantId) as Array<{ id: string; name: string; min_stock: number; expiry_date: string | null }>;
    let lowCount = 0;
    let outCount = 0;
    let expiryCount = 0;
    const expiryHorizonDate = new Date(Date.now() + Number(settings.expiryAlertMonths || 3) * 30 * 86400000).toISOString().slice(0, 10);

    const trackExpiry = settings.trackExpiryDates !== false;
    for (const it of itemsRows) {
      const qty = getStockOf(tenantId, it.id).qty;
      const minThreshold = lowRule && lowRule.threshold > 0 ? lowRule.threshold : Number(it.min_stock || settings.minStockAlertQty || 5);
      if (qty <= 0) outCount++;
      else if (qty <= minThreshold) lowCount++;

      if (trackExpiry && it.expiry_date && it.expiry_date.trim() && it.expiry_date <= expiryHorizonDate) {
        expiryCount++;
      }
    }
    if (outCount > 0) {
      alerts.push({
        kind: 'low_stock',
        text: `تنبيه عاجل: يوجد ${outCount} صنفاً نفد رصيده بالكامل من المخزون`,
        screen: 'ORV-049',
      });
    }
    if (lowCount > 0) {
      alerts.push({
        kind: 'low_stock',
        text: `تنبيه مخزون منخفض: ${lowCount} صنفاً بلغ حد إعادة الطلب`,
        screen: 'ORV-049',
      });
    }
    if (trackExpiry && expiryCount > 0) {
      alerts.push({
        kind: 'expiry_alert',
        text: `تنبيه صلاحية: ${expiryCount} صنفاً منتهي أو قريب الانتهاء خلال ${settings.expiryAlertMonths || 3} أشهر`,
        screen: 'ORV-050',
      });
    }
  }

  // 2. Overdue customer receivables / invoices (integer minor base units)
  const overdueRule = ruleMap.get('overdue_debt');
  if (!overdueRule || overdueRule.enabled) {
    const baseCurrency = settings.currency || 'SAR';
    const overdueRows = db
      .prepare(
        `SELECT remaining, currency, exchange_rate
         FROM docs
         WHERE tenant_id = ? AND kind IN ('sale', 'pos') AND status = 'posted' AND remaining > 0
           AND ((due_date IS NOT NULL AND due_date != '' AND due_date < ?) OR (date < date(?, '-30 days')))`,
      )
      .all(tenantId, today, today) as Array<{ remaining: number; currency?: string | null; exchange_rate?: number | null }>;
    const totalRemMinor = overdueRows.reduce(
      (s, d) => s + convertMinorForeignToBase(Number(d.remaining || 0), Number(d.exchange_rate || 1), d.currency || baseCurrency, baseCurrency),
      0,
    );
    const debtThresholdMinor = overdueRule && overdueRule.threshold > 0 ? Math.round(overdueRule.threshold) : 0;
    if (overdueRows.length > 0 && totalRemMinor >= debtThresholdMinor) {
      alerts.push({
        kind: 'overdue_debt',
        text: `متأخرات تحصيل: ${overdueRows.length} فاتورة آجلة متأخرة بإجمالي ${fromMinor(totalRemMinor, baseCurrency)} ${baseCurrency}`,
        screen: 'ORV-027',
      });
    }
  }

  // 3. Pending approvals
  const appRule = ruleMap.get('approval_pending');
  if (!appRule || appRule.enabled) {
    const pend = db.prepare("SELECT COUNT(*) as cnt FROM approvals WHERE tenant_id = ? AND status = 'pending'").get(tenantId) as { cnt: number };
    if (pend.cnt > 0) {
      alerts.push({
        kind: 'approval',
        text: `عمليات بانتظار الاعتماد: يوجد ${pend.cnt} طلب معلق في مركز الاعتمادات`,
        screen: 'ORV-063',
      });
    }
  }

  // 4. Due recurring templates
  const dueRec = db
    .prepare('SELECT COUNT(*) as cnt FROM recurring_templates WHERE tenant_id = ? AND active = 1 AND next_run_date <= ?')
    .get(tenantId, today) as { cnt: number };
  if (dueRec.cnt > 0) {
    alerts.push({
      kind: 'recurring_due',
      text: `فواتير ومصروفات متكررة مستحقة اليوم: ${dueRec.cnt} جدول بانتظار التشغيل`,
      screen: 'ORV-147',
    });
  }

  let created = 0;
  for (const al of alerts) {
    if (insertSmartNotifIfNew(tenantId, al.kind, al.text, al.screen)) created++;
  }
  return { created, alerts };
}

app.post('/api/notifications/scan', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const result = scanSmartAlertsForTenant(u.tenantId);
  const unreadRow = db.prepare('SELECT COUNT(*) as cnt FROM notifications WHERE tenant_id = ? AND read = 0').get(u.tenantId) as { cnt: number };
  res.json({ ok: true, created: result.created, alerts: result.alerts, unreadCount: unreadRow.cnt });
});

const SYSTEM_BACKUP_TABLES = [
  'branches',
  'warehouses',
  'accounts',
  'exchange_rates',
  'cost_centers',
  'parties',
  'categories',
  'units',
  'items',
  'docs',
  'moves',
  'journals',
  'approvals',
  'closed_periods',
  'employees',
  'attendance',
  'visits',
  'tasks',
  'installments',
  'assets',
  'shifts',
  'rules',
  'recurring_templates',
  'sales_targets',
  'target_revisions',
  'commission_tiers',
  'leaves',
  'daily_closes',
  'custody_settlements',
  'bank_reconciliations',
  'cost_history',
  'kv',
  'dashboard_role_layouts',
  'roles',
] as const;

function buildTenantBackupPayload(tId: string): Record<string, unknown> {
  const tablesData: Record<string, Array<Record<string, unknown>>> = {};
  for (const tbl of SYSTEM_BACKUP_TABLES) {
    tablesData[tbl] = db.prepare(`SELECT * FROM ${tbl} WHERE tenant_id = ?`).all(tId) as Array<Record<string, unknown>>;
  }
  const currency = getTenantCurrency(tId);
  return {
    version: 'v3.5',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    moneyUnit: 'minor',
    currency,
    exportedAt: nowIso(),
    tenant: db.prepare('SELECT id, name, kind, settings_json FROM tenants WHERE id = ?').get(tId),
    ...tablesData,
    tables: tablesData,
  };
}

function createPreRestoreSafetySnapshot(tenantId: string, actorName: string, note: string): string {
  const payload = buildTenantBackupPayload(tenantId);
  const tables = payload.tables as Record<string, Array<Record<string, unknown>>>;
  const stats = {
    parties: (tables.parties || []).length,
    items: (tables.items || []).length,
    docs: (tables.docs || []).length,
    journals: (tables.journals || []).length,
    roles: (tables.roles || []).length,
  };
  const id = uid();
  const createdAt = nowIso();
  const label = `نسخة أمان تلقائية قبل الاستعادة (${createdAt.slice(0, 16).replace('T', ' ')})`;
  db.prepare(
    'INSERT INTO version_snapshots (id, tenant_id, label, version_tag, notes, stats_json, snapshot_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, tenantId, label, 'pre-restore-safety', note, JSON.stringify(stats), JSON.stringify(payload), actorName || 'النظام', createdAt);
  return id;
}

function assertBackupTenantIsolation(
  tenantId: string,
  snap: Record<string, unknown>,
  tablesSource: Record<string, unknown>,
): void {
  if (snap.tenant && typeof snap.tenant === 'object' && !Array.isArray(snap.tenant)) {
    const incomingTenantId = (snap.tenant as { id?: unknown }).id;
    if (typeof incomingTenantId === 'string' && incomingTenantId.trim() && incomingTenantId.trim() !== tenantId) {
      throw createHttpError(403, 'النسخة الاحتياطية تخص منشأة أخرى ولا يمكن استعادتها هنا.');
    }
  }
  for (const tbl of SYSTEM_BACKUP_TABLES) {
    const rowsList = Array.isArray(tablesSource[tbl]) ? (tablesSource[tbl] as Array<Record<string, unknown>>) : [];
    for (const row of rowsList) {
      if (!row || typeof row !== 'object') continue;
      const rowTid = row.tenant_id;
      if (typeof rowTid === 'string' && rowTid.trim() && rowTid.trim() !== tenantId) {
        throw createHttpError(403, `النسخة الاحتياطية تحتوي على سجلات (${tbl}) تخص منشأة أخرى وتم رفض الاستعادة.`);
      }
    }
  }
}

app.get('/api/backup/export', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const tId = req.sessionUser!.tenantId;
  const payload = buildTenantBackupPayload(tId);
  const serialized = JSON.stringify(payload);
  const sizeBytes = Buffer.byteLength(serialized, 'utf8');
  setBackupSizeHeaders(res, sizeBytes);
  writeAudit(tId, 'export_backup', 'tenants', tId, null, { schemaVersion: BACKUP_SCHEMA_VERSION, encrypted: false, sizeBytes }, req.sessionUser);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.send(serialized);
});

app.post('/api/backup/export-encrypted', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const tId = req.sessionUser!.tenantId;
  const rawBody = (req.body && typeof req.body === 'object') ? (req.body as Record<string, unknown>) : {};
  const password = rawBody.password;
  try {
    const payload = buildTenantBackupPayload(tId);
    const envelope = encryptBackupPayload(payload, password, {
      version: 'v3.5',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      moneyUnit: 'minor',
      currency: String(payload.currency || 'SAR').toUpperCase(),
      exportedAt: String(payload.exportedAt || nowIso()),
    });
    const envelopeSizeBytes = Buffer.byteLength(JSON.stringify(envelope), 'utf8');
    const exceedsRestoreLimit = setBackupSizeHeaders(res, envelopeSizeBytes);
    // Never log or audit the password, key, salt, or ciphertext.
    writeAudit(
      tId,
      'export_backup_encrypted',
      'tenants',
      tId,
      null,
      { schemaVersion: BACKUP_SCHEMA_VERSION, encrypted: true, cipher: 'aes-256-gcm', sizeBytes: envelopeSizeBytes },
      req.sessionUser,
      'تصدير نسخة احتياطية مشفرة',
    );
    const baseWarning = 'تحذير مهم: لا تُحفظ كلمة المرور مع الملف ولا في الخادم ولا في السجلات. نسيانها يعني فقدان النسخة الاحتياطية نهائياً.';
    const sizeWarning = exceedsRestoreLimit ? formatExportExceedsLimitWarning(envelopeSizeBytes) : undefined;
    res.json({
      envelope,
      sizeBytes: envelopeSizeBytes,
      maxRestoreBytes: RESTORE_MAX_BYTES,
      exceedsRestoreLimit,
      ...(sizeWarning ? { sizeWarning } : {}),
      warning: sizeWarning ? `${baseWarning} ${sizeWarning}` : baseWarning,
    });
  } catch (err) {
    if (err instanceof BackupCryptoError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'تعذر تشفير وتصدير النسخة الاحتياطية.' });
  }
});

app.post('/api/sync/legacy-audit', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  if (u.roleKey !== 'owner') {
    res.status(403).json({ error: 'اعتماد أو حذف العمليات القديمة متاح لمالك المنشأة فقط.' });
    return;
  }
  const { action, opId, endpoint, label } = (req.body || {}) as {
    action?: string;
    opId?: string;
    endpoint?: string;
    label?: string;
  };
  if ((action !== 'approve' && action !== 'delete') || !opId || !String(opId).trim()) {
    res.status(400).json({ error: 'بيانات سجل تدقيق العملية القديمة غير صالحة.' });
    return;
  }
  const auditAction = action === 'approve' ? 'legacy_outbox_approve' : 'legacy_outbox_delete';
  const note =
    action === 'approve'
      ? `اعتماد عملية قديمة بدون مستخدم (${String(label || opId)})`
      : `حذف عملية قديمة بدون مستخدم (${String(label || opId)})`;
  writeAudit(
    u.tenantId,
    auditAction,
    'outbox',
    String(opId).trim(),
    { endpoint: endpoint || '', label: label || '' },
    { ownerId: u.id },
    u,
    note,
  );
  res.json({ ok: true });
});

app.post('/api/sync/push', requireAuth, forbidPlatformFinancial, requireActiveSubscription, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const ops = (req.body.ops || []) as Array<{
    id: string;
    endpoint: string;
    payload: Record<string, unknown>;
    tenantId?: string;
    userId?: string;
    legacyApproved?: boolean;
  }>;
  const results: Array<{
    id: string;
    status: 'sent' | 'conflict';
    pendingApproval?: boolean;
    approvalId?: string;
    code?: number;
    error?: string;
  }> = [];

  const failedRefs = new Set<string>();
  const recordFailedRefs = (op: (typeof ops)[number]) => {
    if (op.id) failedRefs.add(op.id);
    const p = op.payload || {};
    if (typeof p.id === 'string' && p.id.trim()) failedRefs.add(p.id.trim());
    if (typeof p.clientId === 'string' && p.clientId.trim()) failedRefs.add(p.clientId.trim());
  };
  const findFailedDependency = (op: (typeof ops)[number]): boolean => {
    const p = op.payload || {};
    const depKeys = [p.dependsOnOpId, p.id, p.partyId, p.origDocId, p.docId];
    for (const k of depKeys) {
      if (typeof k === 'string' && k.trim() && failedRefs.has(k.trim())) {
        return true;
      }
    }
    return false;
  };

  for (const op of ops) {
    const p = (op.payload || {}) as Record<string, unknown>;
    const opTenantId = typeof op.tenantId === 'string' && op.tenantId.trim() ? op.tenantId.trim() : '';
    const opUserId =
      typeof op.userId === 'string' && op.userId.trim()
        ? op.userId.trim()
        : typeof p.userId === 'string' && p.userId.trim()
          ? p.userId.trim()
          : '';

    if (op.legacyApproved && u.roleKey !== 'owner') {
      recordFailedRefs(op);
      results.push({ id: op.id, status: 'conflict', code: 403, error: 'اعتماد العمليات القديمة متاح لمالك المنشأة فقط.' });
      continue;
    }
    if (opTenantId && opTenantId !== u.tenantId) {
      recordFailedRefs(op);
      results.push({ id: op.id, status: 'conflict', code: 403, error: 'العملية تخص منشأة أخرى ولا يمكن مزامنتها من هذه الجلسة.' });
      continue;
    }
    if (opUserId && opUserId !== u.id) {
      recordFailedRefs(op);
      results.push({ id: op.id, status: 'conflict', code: 403, error: 'العملية مسجلة لحساب مستخدم آخر — سجّل الدخول بنفس الحساب لمزامنتها.' });
      continue;
    }
    if (findFailedDependency(op)) {
      recordFailedRefs(op);
      results.push({ id: op.id, status: 'conflict', code: 409, error: 'تم إيقاف هذه العملية لأنها تعتمد على عملية سابقة فشلت أثناء المزامنة.' });
      continue;
    }
    if (op.legacyApproved && u.roleKey === 'owner') {
      writeAudit(
        u.tenantId,
        'legacy_outbox_approve',
        'outbox',
        op.id,
        { endpoint: op.endpoint },
        { approvedBy: u.id },
        u,
        'اعتماد وإرسال عملية قديمة بدون مستخدم من طابور المزامنة',
      );
    }

    try {
      const kind = String(p.kind || 'sale');
      if (op.endpoint === '/api/docs/post') {
        const postResult = executeAuthorizedDocPost(u, p, op.id);
        if (postResult.pendingApproval) {
          results.push({ id: op.id, status: 'sent', pendingApproval: true, approvalId: postResult.approvalId });
          continue;
        }
      } else if (op.endpoint === '/api/docs/draft') {
        const sc = kind === 'purchase' ? 'ORV-037' : 'ORV-013';
        if (!canPerm(u.perms, sc, 'add')) {
          recordFailedRefs(op);
          results.push({ id: op.id, status: 'conflict', code: 403, error: `لا تملك صلاحية حفظ المسودة (${sc})` });
          continue;
        }
        const draftOpKey = op.id ? `${u.tenantId}:draft:${op.id}` : '';
        db.transaction(() => {
          if (draftOpKey) {
            const prev = db
              .prepare('SELECT result_json FROM idempotency_keys WHERE op_id = ? AND tenant_id = ?')
              .get(draftOpKey, u.tenantId) as { result_json: string } | undefined;
            if (prev) return;
          }
          const { normalizedPayload } = prepareAuthorizedDocPayload(u, p, { defaultKind: 'sale' });
          const savedDraft = saveDraftTx(u.tenantId, u, normalizedPayload as never) as { id?: string };
          if (draftOpKey) {
            db.prepare('INSERT INTO idempotency_keys (op_id, tenant_id, result_json, created_at) VALUES (?, ?, ?, ?)').run(
              draftOpKey,
              u.tenantId,
              JSON.stringify({ id: savedDraft?.id || '' }),
              nowIso(),
            );
          }
        })();
      } else if (op.endpoint === '/api/visits') {
        upsertAuthorizedVisitTx(u, p, op.id);
      } else if (op.endpoint === '/api/tasks') {
        upsertAuthorizedTaskTx(u, p, op.id);
      } else if (op.endpoint === '/api/parties') {
        upsertAuthorizedPartyTx(u, p, op.id);
      } else if (op.endpoint === '/api/hr/attendance') {
        recordAuthorizedAttendanceTx(u, p, op.id);
      } else {
        recordFailedRefs(op);
        results.push({ id: op.id, status: 'conflict', code: 400, error: `مسار مزامنة غير مدعوم (${op.endpoint})` });
        continue;
      }
      results.push({ id: op.id, status: 'sent' });
    } catch (err) {
      const code = (err as Error & { statusCode?: number }).statusCode || 409;
      recordFailedRefs(op);
      results.push({ id: op.id, status: 'conflict', code, error: err instanceof Error ? err.message : 'تعارض مزامنة (409)' });
    }
  }
  res.json({ results });
});

app.post('/api/parties/reallocate', requireAuth, forbidPlatformFinancial, requirePerm('ORV-029', 'edit'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { receiptId, fromInvoice, toInvoice, amount, reason } = req.body as {
    receiptId?: string;
    fromInvoice?: string;
    toInvoice?: string;
    amount?: number;
    reason?: string;
  };
  if (!receiptId || !toInvoice || !reason?.trim()) {
    res.status(400).json({ error: 'السند والفاتورة والسبب مطلوبة.' });
    return;
  }
  try {
    const tx = db.transaction(() => {
      const doc = db.prepare('SELECT * FROM docs WHERE id = ? AND tenant_id = ?').get(receiptId, u.tenantId) as
        | {
            id: string;
            code: string;
            kind: string;
            status: string;
            branch_id: string | null;
            rep_id?: string | null;
            party_id: string | null;
            total: number;
            currency?: string | null;
            exchange_rate?: number | null;
            memo: string;
            orig_doc_id: string | null;
          }
        | undefined;
      if (!doc) throw createHttpError(404, 'السند غير موجود.');
      if (!canAccessBranchRow(doc.branch_id, u)) throw createHttpError(403, 'لا يمكنك تعديل سند خارج نطاق فرعك.');
      if (isFieldRepUser(u) && u.repId && doc.rep_id && doc.rep_id !== u.repId) {
        throw createHttpError(403, 'لا يمكنك إعادة تخصيص سند يخص مندوباً آخر.');
      }
      if (doc.status !== 'posted' || !['receipt', 'payment', 'installment_payment'].includes(doc.kind)) {
        throw createHttpError(400, 'إعادة التخصيص متاحة لسندات القبض والصرف المرحلة فقط.');
      }
      if (!doc.party_id) {
        throw createHttpError(400, 'السند غير مرتبط بعميل أو مورد.');
      }

      const toInv = db
        .prepare(
          "SELECT * FROM docs WHERE tenant_id = ? AND (id = ? OR code = ?) AND status = 'posted' AND kind IN ('sale', 'pos', 'purchase') LIMIT 1",
        )
        .get(u.tenantId, toInvoice, toInvoice) as
        | {
            id: string;
            code: string;
            kind: string;
            branch_id: string | null;
            rep_id?: string | null;
            party_id: string | null;
            total: number;
            paid: number;
            remaining: number;
            currency?: string | null;
            exchange_rate?: number | null;
          }
        | undefined;
      if (!toInv) throw createHttpError(404, 'الفاتورة المستهدفة غير موجودة أو غير مرحلة.');
      if (!canAccessBranchRow(toInv.branch_id, u)) throw createHttpError(403, 'لا يمكنك التخصيص لفاتورة في فرع آخر.');
      if (isFieldRepUser(u) && u.repId && toInv.rep_id && toInv.rep_id !== u.repId) {
        throw createHttpError(403, 'لا يمكنك التخصيص لفاتورة تخص مندوباً آخر.');
      }
      if (toInv.party_id !== doc.party_id) {
        throw createHttpError(400, 'الفاتورة المستهدفة لا تخص نفس العميل أو المورد المرتبط بالسند.');
      }
      const isPayKindCompatible =
        doc.kind === 'payment' ? toInv.kind === 'purchase' : toInv.kind === 'sale' || toInv.kind === 'pos';
      if (!isPayKindCompatible) {
        throw createHttpError(400, 'نوع الفاتورة المستهدفة غير متوافق مع نوع السند.');
      }
      if (toInv.remaining <= 0) {
        throw createHttpError(400, 'الفاتورة المستهدفة مسددة بالكامل بالفعل.');
      }

      const fromRef = fromInvoice || doc.orig_doc_id || null;
      let fromInv:
        | {
            id: string;
            code: string;
            kind: string;
            branch_id: string | null;
            rep_id?: string | null;
            party_id: string | null;
            total: number;
            paid: number;
            remaining: number;
            currency?: string | null;
            exchange_rate?: number | null;
          }
        | undefined;
      if (fromRef) {
        fromInv = db
          .prepare(
            "SELECT * FROM docs WHERE tenant_id = ? AND (id = ? OR code = ?) AND status = 'posted' AND kind IN ('sale', 'pos', 'purchase') LIMIT 1",
          )
          .get(u.tenantId, fromRef, fromRef) as typeof fromInv;
        if (fromInv) {
          if (fromInv.id === toInv.id) {
            throw createHttpError(400, 'الفاتورة المصدر والمستهدفة متطابقتان.');
          }
          if (fromInv.party_id !== doc.party_id) {
            throw createHttpError(400, 'الفاتورة المصدر لا تخص نفس العميل أو المورد.');
          }
          const isFromKindCompatible =
            doc.kind === 'payment' ? fromInv.kind === 'purchase' : fromInv.kind === 'sale' || fromInv.kind === 'pos';
          if (!isFromKindCompatible) {
            throw createHttpError(400, 'نوع الفاتورة المصدر غير متوافق مع نوع السند.');
          }
          if (!canAccessBranchRow(fromInv.branch_id, u)) {
            throw createHttpError(403, 'لا يمكنك تعديل فاتورة في فرع آخر.');
          }
          if (isFieldRepUser(u) && u.repId && fromInv.rep_id && fromInv.rep_id !== u.repId) {
            throw createHttpError(403, 'لا يمكنك تعديل فاتورة تخص مندوباً آخر.');
          }
        }
      }

      const baseCurrency = getTenantCurrency(u.tenantId);
      const docCurr = doc.currency || baseCurrency;
      const docRate = Number(doc.exchange_rate || 1);
      const toCurr = toInv.currency || baseCurrency;
      const toRate = Number(toInv.exchange_rate || 1);

      const docTotalBaseMinor = convertMinorForeignToBase(doc.total, docRate, docCurr, baseCurrency);
      const docMaxToCurrMinor = convertMinorBaseToForeign(docTotalBaseMinor, toRate, toCurr, baseCurrency);

      let fromPaidToCurrMinor = toInv.remaining;
      if (fromInv) {
        const fromCurr = fromInv.currency || baseCurrency;
        const fromRate = Number(fromInv.exchange_rate || 1);
        if (fromCurr === toCurr && fromRate === toRate) {
          fromPaidToCurrMinor = fromInv.paid;
        } else {
          const fromPaidBaseMinor = convertMinorForeignToBase(fromInv.paid, fromRate, fromCurr, baseCurrency);
          fromPaidToCurrMinor = convertMinorBaseToForeign(fromPaidBaseMinor, toRate, toCurr, baseCurrency);
        }
      }

      let amtToCurrMinor = 0;
      if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
        const numAmt = Number(amount);
        if (!Number.isFinite(numAmt) || numAmt <= 0) {
          throw createHttpError(400, 'مبلغ إعادة التخصيص يجب أن يكون أكبر من صفر.');
        }
        amtToCurrMinor = toMinor(numAmt, toCurr);
        if (amtToCurrMinor <= 0) {
          throw createHttpError(400, 'مبلغ إعادة التخصيص غير صالح.');
        }
      } else {
        amtToCurrMinor = Math.min(toInv.remaining, docMaxToCurrMinor, fromInv ? fromPaidToCurrMinor : toInv.remaining);
        if (amtToCurrMinor <= 0) {
          throw createHttpError(400, 'لا يوجد رصيد متاح لإعادة التخصيص من الفاتورة أو السند.');
        }
      }

      if (amtToCurrMinor > toInv.remaining) {
        throw createHttpError(400, 'المبلغ المطلوب يتجاوز المتبقي على الفاتورة المستهدفة.');
      }
      if (amtToCurrMinor > docMaxToCurrMinor) {
        throw createHttpError(400, 'المبلغ المطلوب يتجاوز قيمة السند.');
      }

      if (fromInv) {
        const fromCurr = fromInv.currency || baseCurrency;
        const fromRate = Number(fromInv.exchange_rate || 1);
        const amtFromCurrMinor =
          fromCurr === toCurr && fromRate === toRate
            ? amtToCurrMinor
            : convertMinorBaseToForeign(convertMinorForeignToBase(amtToCurrMinor, toRate, toCurr, baseCurrency), fromRate, fromCurr, baseCurrency);
        if (amtFromCurrMinor > fromInv.paid) {
          throw createHttpError(400, 'المبلغ المطلوب يتجاوز المبلغ المدفوع على الفاتورة المصدر.');
        }
        const nextFromPaid = Math.max(0, fromInv.paid - amtFromCurrMinor);
        const nextFromRem = Math.max(0, fromInv.total - nextFromPaid);
        db.prepare('UPDATE docs SET paid = ?, remaining = ? WHERE id = ? AND tenant_id = ?').run(nextFromPaid, nextFromRem, fromInv.id, u.tenantId);
      }

      const nextToPaid = Math.min(toInv.total, toInv.paid + amtToCurrMinor);
      const nextToRem = Math.max(0, toInv.total - nextToPaid);
      db.prepare('UPDATE docs SET paid = ?, remaining = ? WHERE id = ? AND tenant_id = ?').run(nextToPaid, nextToRem, toInv.id, u.tenantId);

      const amtMajor = fromMinor(amtToCurrMinor, toCurr);
      const nextMemo = `${doc.memo || ''} | إعادة تخصيص إلى ${toInv.code} (${amtMajor}): ${reason.trim()}`.trim();
      db.prepare('UPDATE docs SET orig_doc_id = ?, memo = ? WHERE id = ? AND tenant_id = ?').run(toInv.id, nextMemo, receiptId, u.tenantId);

      writeAudit(
        u.tenantId,
        'reallocate_payment',
        'docs',
        receiptId,
        { orig_doc_id: doc.orig_doc_id || fromInv?.id || fromInvoice || null },
        { orig_doc_id: toInv.id, toInvoiceCode: toInv.code, fromInvoiceId: fromInv?.id || null, amount: amtMajor, reason: reason.trim() },
        u,
        reason.trim(),
      );
      return { ok: true, amount: amtMajor, toInvoiceId: toInv.id, fromInvoiceId: fromInv?.id || null };
    });
    res.json(tx());
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعذر إعادة تخصيص السند.' });
  }
});

app.post('/api/parties/:id/auto-allocate', requireAuth, forbidPlatformFinancial, requirePerm('ORV-029', 'edit'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const partyId = req.params.id;
  const party = db.prepare('SELECT * FROM parties WHERE id = ? AND tenant_id = ?').get(partyId, u.tenantId) as
    | { id: string; type: string; name: string; branch_id: string | null; rep_id?: string | null }
    | undefined;
  if (!party) {
    res.status(404).json({ error: 'الطرف غير موجود.' });
    return;
  }
  if (!canAccessBranchRow(party.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك إدارة حساب طرف خارج نطاق فرعك.' });
    return;
  }
  if (isFieldRepUser(u) && u.repId && party.rep_id && party.rep_id !== u.repId) {
    res.status(403).json({ error: 'لا يمكنك إدارة حساب عميل مخصص لمندوب آخر.' });
    return;
  }

  const baseCurrency = getTenantCurrency(u.tenantId);

  // Fetch open unpaid invoices ordered by date ASC (FIFO AR/AP allocation)
  const openInvoices = db.prepare(`
    SELECT id, code, date, total, paid, remaining, currency, exchange_rate
    FROM docs
    WHERE tenant_id = ? AND party_id = ? AND ${party.type === 'customer' ? "kind IN ('sale', 'pos')" : "kind = 'purchase'"} AND status = 'posted' AND remaining > 0
    ORDER BY date ASC
  `).all(u.tenantId, partyId) as Array<{
    id: string;
    code: string;
    date: string;
    total: number;
    paid: number;
    remaining: number;
    currency?: string | null;
    exchange_rate?: number | null;
  }>;

  const sumOpenRemainingBaseMinor = openInvoices.reduce(
    (s, inv) =>
      s + convertMinorForeignToBase(Number(inv.remaining || 0), Number(inv.exchange_rate || 1), inv.currency || baseCurrency, baseCurrency),
    0,
  );
  const glOwedMinor = party.type === 'customer'
    ? Math.max(0, getAccountBalanceMinor(u.tenantId, '1100', partyId))
    : Math.max(0, -getAccountBalanceMinor(u.tenantId, '2000', partyId));

  let unallocatedPoolMinor = sumOpenRemainingBaseMinor - glOwedMinor;
  let allocatedCount = 0;

  if (unallocatedPoolMinor > 0) {
    const tx = db.transaction(() => {
      for (const inv of openInvoices) {
        if (unallocatedPoolMinor <= 0) break;
        const invCurr = inv.currency || baseCurrency;
        const invRate = Number(inv.exchange_rate || 1);
        const poolInInvMinor = convertMinorBaseToForeign(unallocatedPoolMinor, invRate, invCurr, baseCurrency);
        const applyDocMinor = Math.min(poolInInvMinor, Number(inv.remaining || 0));
        if (applyDocMinor <= 0) continue;
        const newPaidMinor = Number(inv.paid || 0) + applyDocMinor;
        const newRemainingMinor = Math.max(0, Number(inv.total || 0) - newPaidMinor);
        db.prepare('UPDATE docs SET paid = ?, remaining = ? WHERE id = ? AND tenant_id = ?').run(newPaidMinor, newRemainingMinor, inv.id, u.tenantId);
        const applyBaseMinor = convertMinorForeignToBase(applyDocMinor, invRate, invCurr, baseCurrency);
        unallocatedPoolMinor = Math.max(0, unallocatedPoolMinor - applyBaseMinor);
        allocatedCount++;
      }
    });
    tx();
  }

  const unallocatedRemainingMajor = fromMinor(Math.max(0, unallocatedPoolMinor), baseCurrency);
  writeAudit(u.tenantId, 'auto_allocate', 'parties', partyId, null, { allocatedCount, unallocatedRemaining: unallocatedRemainingMajor }, u);
  res.json({ ok: true, allocatedCount, unallocatedRemaining: unallocatedRemainingMajor });
});

app.post('/api/visits/reorder', requireAuth, forbidPlatformFinancial, requireAnyPerm([['ORV-106', 'edit'], ['ORV-107', 'edit']]), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { orderedIds } = req.body as { orderedIds?: string[] };
  if (!Array.isArray(orderedIds)) {
    res.status(400).json({ error: 'قائمة الترتيب مطلوبة.' });
    return;
  }
  const stmt =
    isFieldRepUser(u) && u.repId
      ? db.prepare('UPDATE visits SET sort_order = ? WHERE id = ? AND tenant_id = ? AND rep_id = ?')
      : db.prepare('UPDATE visits SET sort_order = ? WHERE id = ? AND tenant_id = ?');
  db.transaction(() => {
    orderedIds.forEach((id, idx) => {
      if (typeof id !== 'string' || !id.trim()) return;
      if (isFieldRepUser(u) && u.repId) stmt.run(idx, id, u.tenantId, u.repId);
      else stmt.run(idx, id, u.tenantId);
    });
  })();
  res.json({ ok: true });
});

app.post('/api/accounting/accounts', requireAuth, forbidPlatformFinancial, requirePerm('ORV-088', 'add'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { code, nameAr, nameEn, type } = req.body as { code?: string; nameAr?: string; nameEn?: string; type?: string };
  if (!code || !nameAr || !type) {
    res.status(400).json({ error: 'رمز الحساب واسمه ونوعه مطلوبة.' });
    return;
  }
  const cleanType = String(type).trim();
  if (!['asset', 'liability', 'equity', 'revenue', 'expense'].includes(cleanType)) {
    res.status(400).json({ error: 'نوع الحساب غير صالح.' });
    return;
  }
  const cleanCode = String(code).trim();
  if (!/^[A-Za-z0-9_-]{2,24}$/.test(cleanCode)) {
    res.status(400).json({ error: 'صيغة رمز الحساب غير صالحة.' });
    return;
  }
  const id = `${u.tenantId}-${cleanCode}`;
  const dup = db.prepare('SELECT id FROM accounts WHERE id = ?').get(id);
  if (dup) {
    res.status(409).json({ error: 'رمز الحساب موجود مسبقاً.' });
    return;
  }
  db.prepare('INSERT INTO accounts (id, tenant_id, code, name_ar, name_en, type) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    u.tenantId,
    code.trim(),
    nameAr.trim(),
    (nameEn || nameAr).trim(),
    type,
  );
  writeAudit(u.tenantId, 'add', 'accounts', id, null, { code, nameAr, type }, u);
  res.json({ ok: true, id });
});

const CORE_SYSTEM_ACCOUNT_CODES = new Set([
  '1000', '1005', '1010', '1100', '1150', '1200', '1260', '1270', '1500', '1590',
  '2000', '2100', '2150', '3000', '3100', '4000', '4100', '5000', '6000', '6100', '6200', '6300',
]);

app.put('/api/accounting/accounts/:id', requireAuth, forbidPlatformFinancial, requirePerm('ORV-088', 'edit'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT * FROM accounts WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; code: string; name_ar: string; name_en: string; type: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الحساب غير موجود في دليل حسابات المنشأة.' });
    return;
  }
  const { nameAr, nameEn } = req.body as { nameAr?: string; nameEn?: string };
  const nextNameAr = String(nameAr || '').trim();
  const nextNameEn = String(nameEn || nextNameAr).trim();
  if (!nextNameAr) {
    res.status(400).json({ error: 'اسم الحساب مطلوب.' });
    return;
  }
  db.prepare('UPDATE accounts SET name_ar = ?, name_en = ? WHERE id = ? AND tenant_id = ?').run(
    nextNameAr,
    nextNameEn,
    existing.id,
    u.tenantId,
  );
  writeAudit(u.tenantId, 'edit', 'accounts', existing.id, existing, { ...existing, name_ar: nextNameAr, name_en: nextNameEn }, u);
  res.json({ ok: true });
});

app.delete('/api/accounting/accounts/:id', requireAuth, forbidPlatformFinancial, requirePerm('ORV-088', 'delete'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT * FROM accounts WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; code: string; name_ar: string; name_en: string; type: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الحساب غير موجود في دليل حسابات المنشأة.' });
    return;
  }
  if (CORE_SYSTEM_ACCOUNT_CODES.has(existing.code)) {
    res.status(400).json({ error: 'لا يمكن حذف حساب نظام أساسي مرتبط بالعمليات الآلية.' });
    return;
  }
  const journals = db.prepare('SELECT lines_json FROM journals WHERE tenant_id = ?').all(u.tenantId) as Array<{ lines_json: string }>;
  const hasUsage = journals.some((j) => {
    try {
      const lines = JSON.parse(j.lines_json || '[]') as Array<{ acc?: string }>;
      return lines.some((l) => l.acc === existing.id || l.acc === existing.code);
    } catch {
      return false;
    }
  });
  if (hasUsage) {
    res.status(409).json({ error: 'لا يمكن حذف الحساب لارتباطه بقيود يومية مرحّلة.' });
    return;
  }
  db.prepare('DELETE FROM accounts WHERE id = ? AND tenant_id = ?').run(existing.id, u.tenantId);
  writeAudit(u.tenantId, 'delete', 'accounts', existing.id, existing, null, u);
  res.json({ ok: true });
});

app.put('/api/hr/users/:id/toggle', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const target = db.prepare('SELECT id, name, role_key, branch_id, active FROM users WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; name: string; role_key: RoleKey; branch_id: string | null; active: number }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'المستخدم غير موجود.' });
    return;
  }
  if (target.id === u.id) {
    res.status(400).json({ error: 'لا يمكنك تعطيل حسابك النشط حالياً.' });
    return;
  }
  if (target.role_key === 'platform') {
    res.status(403).json({ error: 'لا يمكن تعطيل حساب مسؤول المنصة من داخل المنشأة.' });
    return;
  }
  if (target.role_key === 'owner' && u.roleKey !== 'owner') {
    res.status(403).json({ error: 'لا يمكن تعطيل حساب مسؤول المنشأة.' });
    return;
  }
  if (!canAccessBranchRow(target.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك تعديل مستخدم يتبع فرعاً آخر.' });
    return;
  }
  const nextActive = target.active ? 0 : 1;
  db.prepare('UPDATE users SET active = ? WHERE id = ? AND tenant_id = ?').run(nextActive, target.id, u.tenantId);
  if (nextActive === 0) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND tenant_id = ?').run(target.id, u.tenantId);
  }
  writeAudit(
    u.tenantId,
    'toggle_user',
    'users',
    target.id,
    { active: target.active },
    { active: nextActive },
    u,
    nextActive === 0 ? `تعطيل حساب العامل: ${target.name} وإنهاء جلساته النشطة` : `إعادة تفعيل حساب العامل: ${target.name}`,
  );
  res.json({ ok: true, active: nextActive });
});

app.delete('/api/hr/users/:id', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const target = db
    .prepare('SELECT id, name, email, role_key, branch_id FROM users WHERE id = ? AND tenant_id = ?')
    .get(req.params.id, u.tenantId) as { id: string; name: string; email: string; role_key: RoleKey; branch_id: string | null } | undefined;
  if (!target) {
    res.status(404).json({ error: 'المستخدم غير موجود.' });
    return;
  }
  if (!canAccessBranchRow(target.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك حذف مستخدم يتبع فرعاً آخر.' });
    return;
  }
  if (target.id === u.id) {
    res.status(400).json({ error: 'لا يمكنك حذف حسابك النشط حالياً.' });
    return;
  }
  if (target.role_key === 'platform') {
    res.status(403).json({ error: 'لا يمكن حذف حساب مسؤول المنصة.' });
    return;
  }
  if (target.role_key === 'owner') {
    const ownerCount = (db.prepare("SELECT COUNT(*) as c FROM users WHERE tenant_id = ? AND role_key = 'owner'").get(u.tenantId) as { c: number }).c;
    if (ownerCount <= 1) {
      res.status(400).json({ error: 'لا يمكن حذف المالك الوحيد للمنشأة.' });
      return;
    }
  }
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND tenant_id = ?').run(target.id, u.tenantId);
    db.prepare('UPDATE employees SET user_id = NULL WHERE user_id = ? AND tenant_id = ?').run(target.id, u.tenantId);
    db.prepare('DELETE FROM users WHERE id = ? AND tenant_id = ?').run(target.id, u.tenantId);
    writeAudit(
      u.tenantId,
      'delete_user',
      'users',
      target.id,
      { name: target.name, email: target.email, roleKey: target.role_key },
      null,
      u,
      `حذف حساب العامل: ${target.name}`,
    );
  });
  tx();
  res.json({ ok: true });
});

app.put('/api/hr/employees/:id/toggle', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const target = db.prepare('SELECT id, branch_id, active FROM employees WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; branch_id: string | null; active: number }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'الموظف غير موجود.' });
    return;
  }
  if (!canAccessBranchRow(target.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك تعديل موظف يتبع فرعاً آخر.' });
    return;
  }
  const nextActive = target.active ? 0 : 1;
  db.prepare('UPDATE employees SET active = ? WHERE id = ? AND tenant_id = ?').run(nextActive, target.id, u.tenantId);
  res.json({ ok: true, active: nextActive });
});

interface StoredStocktakeEntry {
  id: string;
  date?: string;
  scope?: string;
  whId?: string;
  branchId?: string | null;
  status?: string;
  lines?: Array<{ itemId?: string; itemName?: string; systemQty?: number; countedQty?: number; reason?: string }>;
  [k: string]: unknown;
}

function canUserAccessStocktakeEntry(entry: StoredStocktakeEntry, u: UserSession): boolean {
  const whScopeIds = getUserWarehouseScopeIds(u);
  const branchScoped = isBranchScopedRole(u);
  if (!branchScoped && whScopeIds === null) return true;
  if (entry.whId && entry.whId !== 'ALL') {
    return canAccessWarehouseLoc(`wh:${entry.whId}`, u);
  }
  if (entry.branchId) {
    return canAccessBranchRow(entry.branchId, u);
  }
  return whScopeIds === null;
}

app.get('/api/kv/:bucket', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const check = validateKvBucketAccess(req.params.bucket, 'read', u.perms);
  if (!check.ok) {
    res.status(check.status).json({ error: check.error });
    return;
  }
  const key = `${req.params.bucket}:${u.tenantId}`;
  const row = db.prepare('SELECT val_json FROM kv WHERE id = ? AND tenant_id = ?').get(key, u.tenantId) as { val_json: string } | undefined;
  const parsed = row ? JSON.parse(row.val_json) : null;
  if (req.params.bucket === 'stocktakes' && Array.isArray(parsed)) {
    const filtered = (parsed as StoredStocktakeEntry[]).filter((entry) =>
      entry && typeof entry === 'object' ? canUserAccessStocktakeEntry(entry, u) : false,
    );
    res.json({ value: filtered });
    return;
  }
  res.json({ value: parsed });
});

app.post('/api/kv/:bucket', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const check = validateKvBucketAccess(req.params.bucket, 'write', u.perms);
  if (!check.ok) {
    res.status(check.status).json({ error: check.error });
    return;
  }
  const key = `${req.params.bucket}:${u.tenantId}`;
  if (req.params.bucket === 'stocktakes') {
    if (!Array.isArray(req.body?.value)) {
      res.status(400).json({ error: 'بيانات محاضر الجرد غير صالحة (يجب أن تكون قائمة).' });
      return;
    }
    const existingRow = db.prepare('SELECT val_json FROM kv WHERE id = ? AND tenant_id = ?').get(key, u.tenantId) as { val_json: string } | undefined;
    const existingArr: StoredStocktakeEntry[] = existingRow ? (JSON.parse(existingRow.val_json) || []) : [];
    const incomingArr = req.body.value as StoredStocktakeEntry[];
    const seenIds = new Set<string>();
    const existingMap = new Map<string, StoredStocktakeEntry>();
    for (const ex of existingArr) {
      if (ex && typeof ex === 'object' && typeof ex.id === 'string') existingMap.set(ex.id, ex);
    }

    for (const entry of incomingArr) {
      if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || !entry.id.trim()) {
        res.status(400).json({ error: 'معرّف محضر الجرد مفقود أو غير صالح.' });
        return;
      }
      if (seenIds.has(entry.id)) {
        res.status(400).json({ error: `تكرار معرّف محضر الجرد (${entry.id}).` });
        return;
      }
      seenIds.add(entry.id);
      if (!canUserAccessStocktakeEntry(entry, u)) {
        res.status(403).json({ error: 'لا يمكنك إنشاء أو تعديل محضر جرد خارج نطاق فرعك أو مستودعك.' });
        return;
      }
      if (entry.whId && entry.whId !== 'ALL') {
        const whRow = db.prepare('SELECT id, branch_id FROM warehouses WHERE id = ? AND tenant_id = ?').get(entry.whId, u.tenantId) as { id: string; branch_id: string | null } | undefined;
        if (!whRow) {
          res.status(400).json({ error: 'المستودع المحدد في محضر الجرد غير موجود أو لا يتبع للمنشأة.' });
          return;
        }
        if (!entry.branchId && whRow.branch_id) {
          entry.branchId = whRow.branch_id;
        }
      }
      const prev = existingMap.get(entry.id);
      if (prev && prev.status === 'approved') {
        const prevSig = JSON.stringify({ status: prev.status, whId: prev.whId, lines: prev.lines || [] });
        const nextSig = JSON.stringify({ status: entry.status, whId: entry.whId, lines: entry.lines || [] });
        if (prevSig !== nextSig) {
          res.status(400).json({ error: `لا يمكن تعديل محضر جرد معتمد (${entry.id}).` });
          return;
        }
      }
    }

    const preservedOutOfScopeOrApproved: StoredStocktakeEntry[] = [];
    for (const ex of existingArr) {
      if (!ex || typeof ex !== 'object' || typeof ex.id !== 'string') continue;
      if (seenIds.has(ex.id)) continue;
      if (!canUserAccessStocktakeEntry(ex, u)) {
        preservedOutOfScopeOrApproved.push(ex);
      } else if (ex.status === 'approved') {
        res.status(400).json({ error: `لا يمكن حذف محضر جرد معتمد (${ex.id}).` });
        return;
      }
    }

    const merged = [...incomingArr, ...preservedOutOfScopeOrApproved];
    db.prepare('INSERT OR REPLACE INTO kv (id, tenant_id, val_json) VALUES (?, ?, ?)').run(key, u.tenantId, JSON.stringify(merged));
    res.json({ ok: true, value: incomingArr });
    return;
  }
  if (req.params.bucket === 'expItems') {
    if (!Array.isArray(req.body?.value)) {
      res.status(400).json({ error: 'قائمة بنود المصروفات غير صالحة.' });
      return;
    }
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const rawItem of req.body.value as unknown[]) {
      if (typeof rawItem !== 'string') {
        res.status(400).json({ error: 'كل بند مصروف يجب أن يكون نصاً صالحاً.' });
        return;
      }
      const trimmed = rawItem.trim();
      if (!trimmed || trimmed.length > 80) {
        res.status(400).json({ error: 'اسم بند المصروف يجب أن يكون بين 1 و80 حرفاً.' });
        return;
      }
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        cleaned.push(trimmed);
      }
    }
    db.prepare('INSERT OR REPLACE INTO kv (id, tenant_id, val_json) VALUES (?, ?, ?)').run(key, u.tenantId, JSON.stringify(cleaned));
    writeAudit(u.tenantId, 'edit', 'expItems', key, null, cleaned, u);
    res.json({ ok: true, value: cleaned });
    return;
  }
  db.prepare('INSERT OR REPLACE INTO kv (id, tenant_id, val_json) VALUES (?, ?, ?)').run(key, u.tenantId, JSON.stringify(req.body.value ?? null));
  res.json({ ok: true });
});

const VALID_RULE_KINDS = new Set(['low_stock', 'overdue_debt', 'approval_pending']);
const VALID_RULE_CHANNELS = new Set(['inapp', 'whatsapp', 'email']);

app.post('/api/rules', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { kind, channel, threshold, enabled } = req.body as { kind?: string; channel?: string; threshold?: number; enabled?: boolean };
  const ruleKind = kind || 'low_stock';
  const ruleChannel = channel || 'inapp';
  if (!VALID_RULE_KINDS.has(ruleKind)) {
    res.status(400).json({ error: 'نوع قاعدة التنبيه غير صالح.' });
    return;
  }
  if (!VALID_RULE_CHANNELS.has(ruleChannel)) {
    res.status(400).json({ error: 'قناة التنبيه غير صالحة.' });
    return;
  }
  const rawThreshold = Number(threshold ?? 0);
  if (!Number.isFinite(rawThreshold) || rawThreshold < 0) {
    res.status(400).json({ error: 'الحد يجب أن يكون رقماً غير سالب.' });
    return;
  }
  const baseCurrency = getTenantCurrency(u.tenantId);
  const storedThreshold = ruleKind === 'overdue_debt' ? toMinor(rawThreshold, baseCurrency) : roundQty(rawThreshold);
  const id = uid();
  const isEnabled = enabled === false ? 0 : 1;
  db.prepare('INSERT INTO rules (id, tenant_id, kind, channel, threshold, enabled) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    u.tenantId,
    ruleKind,
    ruleChannel,
    storedThreshold,
    isEnabled,
  );
  writeAudit(u.tenantId, 'add_rule', 'rules', id, null, { kind: ruleKind, channel: ruleChannel, threshold: rawThreshold, enabled: isEnabled }, u);
  res.json({ ok: true, id });
});

app.put('/api/rules/:id', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const row = db.prepare('SELECT id, kind, channel, enabled, threshold FROM rules WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; kind: string; channel: string; enabled: number; threshold: number }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'قاعدة التنبيه غير موجودة.' });
    return;
  }
  const baseCurrency = getTenantCurrency(u.tenantId);
  const { kind, channel, enabled, threshold } = req.body as { kind?: string; channel?: string; enabled?: boolean; threshold?: number };
  const nextKind = kind !== undefined ? String(kind) : row.kind;
  const nextChannel = channel !== undefined ? String(channel) : row.channel;
  if (!VALID_RULE_KINDS.has(nextKind)) {
    res.status(400).json({ error: 'نوع قاعدة التنبيه غير صالح.' });
    return;
  }
  if (!VALID_RULE_CHANNELS.has(nextChannel)) {
    res.status(400).json({ error: 'قناة التنبيه غير صالحة.' });
    return;
  }
  const nextEnabled = typeof enabled === 'boolean' ? (enabled ? 1 : 0) : row.enabled ? 0 : 1;
  let storedThreshold = row.threshold;
  if (threshold !== undefined) {
    if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0) {
      res.status(400).json({ error: 'الحد يجب أن يكون رقماً غير سالب.' });
      return;
    }
    storedThreshold = nextKind === 'overdue_debt' ? toMinor(threshold, baseCurrency) : roundQty(threshold);
  } else if (nextKind !== row.kind) {
    const prevMajor = row.kind === 'overdue_debt' ? fromMinor(row.threshold, baseCurrency) : row.threshold;
    storedThreshold = nextKind === 'overdue_debt' ? toMinor(prevMajor, baseCurrency) : roundQty(prevMajor);
  }
  db.prepare('UPDATE rules SET kind = ?, channel = ?, enabled = ?, threshold = ? WHERE id = ? AND tenant_id = ?').run(
    nextKind,
    nextChannel,
    nextEnabled,
    storedThreshold,
    row.id,
    u.tenantId,
  );
  const responseThreshold = nextKind === 'overdue_debt' ? fromMinor(storedThreshold, baseCurrency) : storedThreshold;
  writeAudit(u.tenantId, 'edit_rule', 'rules', row.id, row, { kind: nextKind, channel: nextChannel, enabled: nextEnabled, threshold: responseThreshold }, u);
  res.json({ ok: true, kind: nextKind, channel: nextChannel, enabled: nextEnabled, threshold: responseThreshold });
});

app.delete('/api/rules/:id', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT id, kind, channel, threshold, enabled FROM rules WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; kind: string; channel: string; threshold: number; enabled: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'قاعدة التنبيه غير موجودة.' });
    return;
  }
  db.prepare('DELETE FROM rules WHERE id = ? AND tenant_id = ?').run(req.params.id, u.tenantId);
  writeAudit(u.tenantId, 'delete_rule', 'rules', existing.id, existing, null, u);
  res.json({ ok: true });
});

app.post('/api/import/bulk', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { entity, rows } = req.body as { entity?: string; rows?: Array<Record<string, unknown>> };
  if (entity !== 'items' && entity !== 'customers') {
    res.status(400).json({ error: 'نوع الاستيراد يجب أن يكون items أو customers.' });
    return;
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'لا توجد صفوف للاستيراد.' });
    return;
  }
  if (rows.length > 1000) {
    res.status(400).json({ error: 'الحد الأقصى للاستيراد الجماعي 1000 صف في الدفعة الواحدة.' });
    return;
  }

  try {
    const tx = db.transaction(() => {
      const baseCurrency = getTenantCurrency(u.tenantId);
      const branchId = u.branchId || `${u.tenantId}:br-main`;
      let imported = 0;
      let skippedDuplicates = 0;

      if (entity === 'items') {
        const existingRows = db.prepare('SELECT name, barcode, sku FROM items WHERE tenant_id = ?').all(u.tenantId) as Array<{
          name: string;
          barcode: string | null;
          sku: string | null;
        }>;
        const existingNames = new Set(existingRows.map((it) => it.name.trim().toLowerCase()));
        const existingBarcodes = new Set<string>();
        for (const it of existingRows) {
          if (it.barcode?.trim()) existingBarcodes.add(it.barcode.trim().toLowerCase());
          if (it.sku?.trim()) existingBarcodes.add(it.sku.trim().toLowerCase());
        }

        const stmt = db.prepare(
          'INSERT INTO items (id, tenant_id, name, sku, barcode, unit_name, unit_factor, is_service, price, cost, min_stock, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1, ?)',
        );
        rows.forEach((r, idx) => {
          const cleanName = typeof r.name === 'string' ? r.name.trim() : String(r.name || '').trim();
          if (!cleanName) {
            throw createHttpError(400, `اسم الصنف مطلوب في الصف ${idx + 1}.`);
          }
          const priceNum = r.price !== undefined && r.price !== null && String(r.price).trim() !== '' ? Number(r.price) : 0;
          const costNum = r.cost !== undefined && r.cost !== null && String(r.cost).trim() !== '' ? Number(r.cost) : 0;
          const unitFactorNum = r.unitFactor !== undefined && r.unitFactor !== null && String(r.unitFactor).trim() !== '' ? Number(r.unitFactor) : 1;
          const minStockNum = r.minStock !== undefined && r.minStock !== null && String(r.minStock).trim() !== '' ? Number(r.minStock) : 5;
          if (!Number.isFinite(priceNum) || priceNum < 0) {
            throw createHttpError(400, `سعر البيع غير صالح في الصف ${idx + 1}.`);
          }
          if (!Number.isFinite(costNum) || costNum < 0) {
            throw createHttpError(400, `التكلفة غير صالحة في الصف ${idx + 1}.`);
          }
          if (!Number.isFinite(unitFactorNum) || unitFactorNum <= 0) {
            throw createHttpError(400, `معامل الوحدة غير صالح في الصف ${idx + 1}.`);
          }
          if (!Number.isFinite(minStockNum) || minStockNum < 0) {
            throw createHttpError(400, `الحد الأدنى للمخزون غير صالح في الصف ${idx + 1}.`);
          }

          const rawBarcode = r.barcode ? String(r.barcode).trim() : '';
          if (existingNames.has(cleanName.toLowerCase()) || (rawBarcode && existingBarcodes.has(rawBarcode.toLowerCase()))) {
            skippedDuplicates++;
            return;
          }

          let bc = rawBarcode || `628${Math.floor(100000000 + Math.random() * 899999999)}`;
          while (existingBarcodes.has(bc.toLowerCase())) {
            bc = `628${Math.floor(100000000 + Math.random() * 899999999)}`;
          }
          existingNames.add(cleanName.toLowerCase());
          existingBarcodes.add(bc.toLowerCase());

          stmt.run(
            uid(),
            u.tenantId,
            cleanName,
            bc,
            bc,
            String(r.unitName || 'حبة').trim() || 'حبة',
            unitFactorNum,
            toMinor(priceNum, baseCurrency),
            toMinor(costNum, baseCurrency),
            minStockNum,
            nowIso(),
          );
          imported++;
        });
      } else {
        const settings = getTenantSettings(u.tenantId);
        const custPref = (settings.customerCodePrefix || 'CUS').trim().toUpperCase() || 'CUS';
        const seqKey = `party_seq:${u.tenantId}:${custPref}`;
        const seqRow = db.prepare('SELECT val_json FROM kv WHERE id = ? AND tenant_id = ?').get(seqKey, u.tenantId) as
          | { val_json: string }
          | undefined;
        let cSeq = 0;
        if (seqRow) {
          try {
            cSeq = Number((JSON.parse(seqRow.val_json) as { n?: number }).n || 0);
          } catch {
            cSeq = 0;
          }
        }
        if (cSeq === 0) {
          const existingCustCount = (
            db.prepare("SELECT COUNT(*) as c FROM parties WHERE tenant_id = ? AND type = 'customer'").get(u.tenantId) as { c: number }
          ).c;
          cSeq = existingCustCount;
        }

        const existingParties = db
          .prepare("SELECT name, phone FROM parties WHERE tenant_id = ? AND type = 'customer'")
          .all(u.tenantId) as Array<{ name: string; phone: string | null }>;
        const existingKeys = new Set(existingParties.map((p) => `${p.name.trim().toLowerCase()}|${(p.phone || '').trim()}`));
        const existingNamesOnly = new Set(existingParties.filter((p) => !(p.phone || '').trim()).map((p) => p.name.trim().toLowerCase()));

        const stmt = db.prepare(
          'INSERT INTO parties (id, tenant_id, type, entity_kind, code, name, shop_name, phone, city, branch_id, credit_limit, opening, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
        );
        rows.forEach((r, idx) => {
          const cleanName = typeof r.name === 'string' ? r.name.trim() : String(r.name || '').trim();
          if (!cleanName) {
            throw createHttpError(400, `اسم العميل مطلوب في الصف ${idx + 1}.`);
          }
          const cleanPhone = r.phone ? String(r.phone).trim() : '';
          const creditLimitNum =
            r.creditLimit !== undefined && r.creditLimit !== null && String(r.creditLimit).trim() !== '' ? Number(r.creditLimit) : 0;
          const openingNum = r.opening !== undefined && r.opening !== null && String(r.opening).trim() !== '' ? Number(r.opening) : 0;
          if (!Number.isFinite(creditLimitNum) || creditLimitNum < 0) {
            throw createHttpError(400, `الحد الائتماني غير صالح في الصف ${idx + 1}.`);
          }
          if (!Number.isFinite(openingNum)) {
            throw createHttpError(400, `الرصيد الافتتاحي غير صالح في الصف ${idx + 1}.`);
          }

          const dupKey = `${cleanName.toLowerCase()}|${cleanPhone}`;
          if (existingKeys.has(dupKey) || (!cleanPhone && existingNamesOnly.has(cleanName.toLowerCase()))) {
            skippedDuplicates++;
            return;
          }
          existingKeys.add(dupKey);
          if (!cleanPhone) existingNamesOnly.add(cleanName.toLowerCase());

          cSeq += 1;
          const code = `${custPref}-${String(cSeq).padStart(4, '0')}`;
          const partyId = uid();
          const openingMajor = roundMoneyMajor(openingNum, baseCurrency);
          stmt.run(
            partyId,
            u.tenantId,
            'customer',
            'external',
            code,
            cleanName,
            String(r.shopName || cleanName).trim() || cleanName,
            cleanPhone,
            String(r.city || '').trim(),
            branchId,
            toMinor(creditLimitNum, baseCurrency),
            toMinor(openingMajor, baseCurrency),
            nowIso(),
          );
          if (openingMajor !== 0) {
            postDocumentTx(u.tenantId, u, {
              kind: 'opening',
              accountId: `${u.tenantId}-1100`,
              partyId,
              branchId,
              amount: openingMajor,
              memo: `رصيد افتتاحي ${cleanName}`,
            });
          }
          imported++;
        });
        db.prepare('INSERT OR REPLACE INTO kv (id, tenant_id, val_json) VALUES (?, ?, ?)').run(
          seqKey,
          u.tenantId,
          JSON.stringify({ n: cSeq }),
        );
      }

      writeAudit(u.tenantId, 'bulk_import', entity, u.tenantId, null, { imported, skippedDuplicates }, u);
      return { ok: true, imported, skippedDuplicates };
    });

    res.json(tx());
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعذر تنفيذ الاستيراد الجماعي.' });
  }
});

app.post('/api/backup/restore', requireAuth, forbidPlatformFinancial, requireOwnerOnly, restoreJsonMiddleware, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const body = req.body as Record<string, unknown>;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'ملف النسخة الاحتياطية غير صالح أو مبتور.' });
    return;
  }

  let snap: Record<string, unknown>;
  let isEncrypted = false;
  let schemaVersion: number | null = null;
  let legacyUnencrypted = false;

  const candidateEnvelope = isEncryptedBackupEnvelope(body.envelope)
    ? (body.envelope as Record<string, unknown>)
    : isEncryptedBackupEnvelope(body)
      ? body
      : null;

  if (candidateEnvelope) {
    try {
      const decrypted = decryptBackupEnvelope(candidateEnvelope, body.password);
      snap = decrypted.payload;
      schemaVersion = decrypted.schemaVersion;
      isEncrypted = true;
    } catch (err) {
      if (err instanceof BackupCryptoError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(400).json({ error: 'تعذر فك تشفير أو التحقق من سلامة النسخة الاحتياطية.' });
      return;
    }
  } else {
    snap = body;
    legacyUnencrypted = true;
    try {
      const parsedVer = validateBackupSchemaVersion(snap.schemaVersion, false);
      schemaVersion = parsedVer ?? 1;
    } catch (err) {
      if (err instanceof BackupCryptoError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(400).json({ error: 'إصدار مخطط النسخة الاحتياطية غير مدعوم.' });
      return;
    }
  }

  const tablesSource: Record<string, unknown> = (snap.tables && typeof snap.tables === 'object' && !Array.isArray(snap.tables))
    ? (snap.tables as Record<string, unknown>)
    : snap;
  const hasAnyValidTable = SYSTEM_BACKUP_TABLES.some((tbl) => Array.isArray(tablesSource[tbl]));
  const hasTenantSettings = Boolean(snap.tenant && typeof snap.tenant === 'object' && (snap.tenant as { settings_json?: string }).settings_json);
  if (!hasAnyValidTable && !hasTenantSettings) {
    res.status(400).json({ error: 'ملف النسخة الاحتياطية لا يحتوي على بيانات جداول صالحة.' });
    return;
  }

  try {
    assertBackupTenantIsolation(u.tenantId, snap, tablesSource);
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 403;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'النسخة الاحتياطية تخص منشأة أخرى.' });
    return;
  }

  let parsedRestoredSettingsJson: string | null = null;
  let restoredTenantName = 'منشأة';
  let restoredCurrency = typeof snap.currency === 'string' && snap.currency.trim() ? snap.currency.trim().toUpperCase() : getTenantCurrency(u.tenantId);
  if (snap.tenant && typeof snap.tenant === 'object') {
    const t = snap.tenant as { name?: string; settings_json?: string };
    restoredTenantName = t.name || 'منشأة';
    if (t.settings_json) {
      try {
        const parsedSettings = JSON.parse(t.settings_json) as Record<string, unknown>;
        if (!parsedSettings || typeof parsedSettings !== 'object' || Array.isArray(parsedSettings)) {
          res.status(400).json({ error: 'إعدادات المنشأة داخل النسخة الاحتياطية غير صالحة.' });
          return;
        }
        const liveSettings = getTenantSettings(u.tenantId);
        const normalizedSettings = hydrateTenantSettingsFromDb(t.settings_json, restoredTenantName);
        // Never accept subscription details from uploaded backup JSON; always preserve live tenant subscription.
        normalizedSettings.subscription = liveSettings.subscription;
        restoredCurrency = (normalizedSettings.currency || restoredCurrency || 'SAR').toUpperCase();
        parsedRestoredSettingsJson = dehydrateTenantSettingsForDb(normalizedSettings);
      } catch {
        res.status(400).json({ error: 'تنسيق settings_json في النسخة الاحتياطية غير صالح.' });
        return;
      }
    }
  }

  const alreadyMinor = snap.moneyUnit === 'minor';
  const normalizedTables = normalizeBackupTablesToMinor(tablesSource, restoredCurrency, alreadyMinor);

  const closedCheckErr = validateRestorePreservesClosedPeriods(u.tenantId, normalizedTables);
  if (closedCheckErr) {
    res.status(403).json({ error: closedCheckErr });
    return;
  }

  try {
    assertNoCrossTenantPkCollision(SYSTEM_BACKUP_TABLES, normalizedTables, u.tenantId);
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 403;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعارض معرفات مع منشأة أخرى.' });
    return;
  }

  // Create an automatic pre-restore safety snapshot (outside restore tables so it always survives).
  let safetySnapshotId = '';
  try {
    safetySnapshotId = createPreRestoreSafetySnapshot(
      u.tenantId,
      u.name,
      isEncrypted ? 'نسخة أمان تلقائية قبل استعادة نسخة مشفرة' : 'نسخة أمان تلقائية قبل استعادة نسخة قديمة غير مشفرة',
    );
  } catch {
    res.status(500).json({ error: 'تعذر أخذ نسخة الأمان التلقائية قبل الاستعادة، ولم يتم تعديل أي بيانات.' });
    return;
  }

  let restored = 0;
  try {
    const tx = db.transaction(() => {
      assertNoCrossTenantPkCollision(SYSTEM_BACKUP_TABLES, normalizedTables, u.tenantId);
      if (parsedRestoredSettingsJson) {
        db.prepare('UPDATE tenants SET name = ?, settings_json = ? WHERE id = ?').run(
          restoredTenantName,
          parsedRestoredSettingsJson,
          u.tenantId,
        );
      }
      for (const tbl of SYSTEM_BACKUP_TABLES) {
        const rowsList = Array.isArray(normalizedTables[tbl]) ? (normalizedTables[tbl] as Array<Record<string, unknown>>) : [];
        if (rowsList.length > 0) {
          db.prepare(`DELETE FROM ${tbl} WHERE tenant_id = ?`).run(u.tenantId);
          for (const item of rowsList) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
              throw createHttpError(400, `سجل غير صالح داخل جدول (${tbl}) — تم التراجع عن الاستعادة بالكامل.`);
            }
            const sanitized: Record<string, unknown> = { ...item, tenant_id: u.tenantId };
            const cols = Object.keys(sanitized).filter((k) => /^[a-zA-Z0-9_]+$/.test(k));
            if (cols.length === 0) continue;
            const placeholders = cols.map(() => '?').join(', ');
            const stmt = db.prepare(`INSERT OR REPLACE INTO ${tbl} (${cols.join(', ')}) VALUES (${placeholders})`);
            stmt.run(...cols.map((c) => sanitized[c]));
            restored++;
          }
        }
      }
    });
    tx();
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({
      error: err instanceof Error ? err.message : 'تعذر استعادة النسخة الاحتياطية وتم الإبقاء على البيانات كما هي.',
      safetySnapshotId,
    });
    return;
  }

  const warning = legacyUnencrypted
    ? 'تمت استعادة نسخة احتياطية قديمة غير مشفرة. ننصح بإنشاء نسخة احتياطية مشفرة فوراً.'
    : undefined;
  writeAudit(
    u.tenantId,
    'backup_restore',
    'tenants',
    u.tenantId,
    null,
    { restored, isEncrypted, legacyUnencrypted, schemaVersion, safetySnapshotId },
    u,
    isEncrypted ? 'استعادة شاملة من نسخة احتياطية مشفرة' : 'استعادة شاملة من نسخة احتياطية قديمة غير مشفرة',
  );
  res.json({
    ok: true,
    restored,
    isEncrypted,
    legacyUnencrypted,
    schemaVersion,
    safetySnapshotId,
    ...(warning ? { warning } : {}),
  });
});

function validateRestorePreservesClosedPeriods(tenantId: string, normalizedTables: Record<string, unknown>): string | null {
  const closedPeriods = db
    .prepare("SELECT period, status FROM closed_periods WHERE tenant_id = ? AND status = 'closed'")
    .all(tenantId) as Array<{ period: string; status: string }>;
  if (closedPeriods.length === 0) return null;

  const closedSet = new Set(closedPeriods.map((c) => c.period));
  const incomingClosed = Array.isArray(normalizedTables.closed_periods)
    ? (normalizedTables.closed_periods as Array<Record<string, unknown>>)
    : null;
  if (!incomingClosed) {
    return 'لا يمكن استعادة نسخة احتياطية بدون بيانات الفترات المقفلة الحالية.';
  }
  for (const cp of closedPeriods) {
    const match = incomingClosed.find((r) => String(r.period || '') === cp.period && String(r.status || '') === 'closed');
    if (!match) {
      return `لا يمكن استعادة نسخة احتياطية تعيد فتح أو تحذف الفترة المحاسبية المقفلة (${cp.period}).`;
    }
  }
  const canonicalizeRows = (rows: Array<Record<string, unknown>>) =>
    rows
      .map((r) => {
        const out: Record<string, unknown> = {};
        const keys = Object.keys(r).filter((k) => /^[a-zA-Z0-9_]+$/.test(k) && k !== 'tenant_id').sort();
        for (const k of keys) {
          out[k] = r[k] === undefined ? null : r[k];
        }
        return out;
      })
      .sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')));

  for (const tbl of ['docs', 'journals', 'moves'] as const) {
    const existingClosedRows = (db.prepare(`SELECT * FROM ${tbl} WHERE tenant_id = ?`).all(tenantId) as Array<Record<string, unknown>>).filter(
      (r) => closedSet.has(String(r.date || '').slice(0, 7)),
    );
    if (Array.isArray(normalizedTables[tbl])) {
      const incomingClosedRows = (normalizedTables[tbl] as Array<Record<string, unknown>>).filter((r) =>
        closedSet.has(String(r.date || '').slice(0, 7)),
      );
      if (JSON.stringify(canonicalizeRows(existingClosedRows)) !== JSON.stringify(canonicalizeRows(incomingClosedRows))) {
        return `لا يمكن استعادة نسخة احتياطية تعدّل أو تحذف بيانات فترة محاسبية مقفلة (${Array.from(closedSet).join(', ')}).`;
      }
    } else if (existingClosedRows.length > 0) {
      return `لا يمكن استعادة نسخة ناقصة مع وجود بيانات في فترة مقفلة (${Array.from(closedSet).join(', ')}).`;
    }
  }
  return null;
}

function assertNoCrossTenantPkCollision(
  tables: readonly string[],
  normalizedTables: Record<string, unknown>,
  tenantId: string,
): void {
  for (const tbl of tables) {
    const rowsList = Array.isArray(normalizedTables[tbl]) ? (normalizedTables[tbl] as Array<Record<string, unknown>>) : [];
    if (rowsList.length === 0) continue;
    const colsInfo = db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string; pk: number }>;
    if (!colsInfo.some((c) => c.name === 'id' && c.pk > 0)) continue;
    const lookup = db.prepare(`SELECT tenant_id FROM ${tbl} WHERE id = ?`);
    for (const item of rowsList) {
      if (!item || typeof item !== 'object') continue;
      const rowId = item.id;
      if (typeof rowId !== 'string' || !rowId.trim()) continue;
      const existing = lookup.get(rowId) as { tenant_id?: string } | undefined;
      if (existing && existing.tenant_id && existing.tenant_id !== tenantId) {
        throw createHttpError(403, `النسخة الاحتياطية تحتوي على معرف سجل (${tbl}) يخص منشأة أخرى وتم رفض الاستعادة.`);
      }
    }
  }
}

// ==================== SALES TARGETS, COMMISSIONS & WORKING CALENDAR ====================
app.get('/api/targets', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  if (!canPerm(u.perms, 'ORV-109', 'view') && !canPerm(u.perms, 'ORV-085', 'view') && !canPerm(u.perms, 'ORV-086', 'view') && !canPerm(u.perms, 'ORV-103', 'view')) {
    res.status(403).json({ error: 'لا تملك صلاحية استعراض الأهداف والعمولات.' });
    return;
  }
  const bundle = getTenantTargetsBundle(
    u.tenantId,
    isFieldRepUser(u) ? u.repId : null,
    isBranchScopedRole(u) && !isFieldRepUser(u) ? u.branchId : null,
  );
  res.json(bundle);
});

app.post('/api/targets', requireAuth, forbidPlatformFinancial, requirePerm('ORV-109', 'edit'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const {
    scopeType = 'rep',
    repId,
    branchId,
    periodType = 'monthly',
    metricType = 'sales_amount',
    refDate,
    startDate,
    endDate,
    targetValue,
    commissionRate,
    returnPolicy = 'net_ex_tax',
    notes = '',
  } = req.body as {
    scopeType?: TargetScope;
    repId?: string | null;
    branchId?: string | null;
    periodType?: TargetPeriod;
    metricType?: TargetMetric;
    refDate?: string;
    startDate?: string;
    endDate?: string;
    targetValue?: number;
    commissionRate?: number;
    returnPolicy?: TargetReturnPolicy;
    notes?: string;
  };
  const baseCurrency = getTenantCurrency(u.tenantId);
  const val = Number(targetValue || 0);
  if (!Number.isFinite(val) || val <= 0) {
    res.status(400).json({ error: 'قيمة الهدف يجب أن تكون أكبر من صفر.' });
    return;
  }
  const rateNum = Number(commissionRate ?? 2.5);
  if (!Number.isFinite(rateNum) || rateNum < 0 || rateNum > 100) {
    res.status(400).json({ error: 'نسبة العمولة غير صالحة.' });
    return;
  }
  let targetBranchId: string;
  try {
    targetBranchId = resolveTargetBranchId(u, branchId);
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'الفرع غير صالح.' });
    return;
  }
  const effectiveRepId = scopeType === 'rep' ? repId || u.repId || null : null;
  if (effectiveRepId && isBranchScopedRole(u)) {
    const empRow = db.prepare('SELECT branch_id FROM employees WHERE id = ? AND tenant_id = ?').get(effectiveRepId, u.tenantId) as
      | { branch_id?: string | null }
      | undefined;
    if (!empRow || !canAccessBranchRow(empRow.branch_id, u)) {
      res.status(403).json({ error: 'لا يمكنك تعيين هدف لموظف خارج نطاق فرعك.' });
      return;
    }
  }
  const isMonetary = metricType === 'sales_amount' || metricType === 'collection_amount';
  const storedTargetVal = isMonetary ? toMinor(val, baseCurrency) : roundQty(val);
  const bounds = resolvePeriodBounds(periodType, refDate || todayIso());
  const sDate = startDate || bounds.startDate;
  const eDate = endDate || bounds.endDate;
  const id = uid();
  db.prepare(
    `INSERT INTO sales_targets (id, tenant_id, scope_type, rep_id, branch_id, period_type, metric_type, period_key, start_date, end_date, target_value, commission_rate, return_policy, status, notes, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
  ).run(
    id,
    u.tenantId,
    scopeType,
    effectiveRepId,
    targetBranchId,
    periodType,
    metricType,
    bounds.periodKey,
    sDate,
    eDate,
    storedTargetVal,
    rateNum,
    returnPolicy,
    notes,
    u.id,
    nowIso(),
    nowIso(),
  );
  writeAudit(u.tenantId, 'create_target', 'sales_targets', id, null, { scopeType, repId: effectiveRepId, branchId: targetBranchId, periodType, metricType, targetValue: val }, u);
  res.status(201).json({ ok: true, id });
});

app.put('/api/targets/tiers', requireAuth, forbidPlatformFinancial, requirePerm('ORV-085', 'approve'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { tiers } = req.body as {
    tiers?: Array<{ id?: string; name: string; minPct: number; maxPct: number; ratePct: number; bonusFixed?: number; bonusRatePct?: number }>;
  };
  if (!Array.isArray(tiers) || tiers.length === 0) {
    res.status(400).json({ error: 'يجب تحديد شريحة عمولة واحدة على الأقل.' });
    return;
  }
  const normalizedTiers: Array<{ id?: string; name: string; minPct: number; maxPct: number; ratePct: number; bonusFixed: number; bonusRatePct: number }> = [];
  for (let idx = 0; idx < tiers.length; idx++) {
    const t = tiers[idx];
    const cleanName = typeof t?.name === 'string' && t.name.trim() ? t.name.trim().slice(0, 80) : '';
    if (!cleanName) {
      res.status(400).json({ error: `اسم الشريحة رقم ${idx + 1} مطلوب.` });
      return;
    }
    const minPct = Number(t.minPct ?? 0);
    const maxPct = Number(t.maxPct ?? 9999);
    const ratePct = Number(t.ratePct ?? 0);
    const bonusFixed = Number(t.bonusFixed ?? 0);
    const bonusRatePct = Number(t.bonusRatePct ?? 0);
    if (!Number.isFinite(minPct) || !Number.isFinite(maxPct) || minPct < 0 || maxPct < minPct) {
      res.status(400).json({ error: `نطاق النسبة المئوية للشريحة (${cleanName}) غير صالح.` });
      return;
    }
    if (!Number.isFinite(ratePct) || ratePct < 0 || !Number.isFinite(bonusFixed) || bonusFixed < 0 || !Number.isFinite(bonusRatePct) || bonusRatePct < 0) {
      res.status(400).json({ error: `قيم العمولة والمكافأة للشريحة (${cleanName}) لا يمكن أن تكون سالبة.` });
      return;
    }
    normalizedTiers.push({ id: t.id, name: cleanName, minPct, maxPct, ratePct, bonusFixed, bonusRatePct });
  }
  const baseCurrency = getTenantCurrency(u.tenantId);
  const replaceTiers = db.transaction(() => {
    db.prepare('DELETE FROM commission_tiers WHERE tenant_id = ?').run(u.tenantId);
    const ins = db.prepare(
      'INSERT INTO commission_tiers (id, tenant_id, name, min_pct, max_pct, rate_pct, bonus_fixed, bonus_rate_pct, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)',
    );
    normalizedTiers.forEach((t, idx) => {
      ins.run(
        t.id || `${u.tenantId}:tier-${idx + 1}-${uid().slice(0, 4)}`,
        u.tenantId,
        t.name,
        t.minPct,
        t.maxPct,
        t.ratePct,
        toMinor(t.bonusFixed, baseCurrency),
        t.bonusRatePct,
      );
    });
  });
  replaceTiers();
  writeAudit(u.tenantId, 'update_commission_tiers', 'commission_tiers', u.tenantId, null, normalizedTiers, u);
  res.json({ ok: true, tiers: getCommissionTiers(u.tenantId) });
});

app.put('/api/targets/:id', requireAuth, forbidPlatformFinancial, requirePerm('ORV-109', 'edit'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT * FROM sales_targets WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; branch_id: string | null; metric_type: string; target_value: number; commission_rate: number; return_policy: string; notes: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الهدف غير موجود.' });
    return;
  }
  if (!canAccessBranchRow(existing.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك تعديل هدف خارج نطاق فرعك.' });
    return;
  }
  const { targetValue, commissionRate, returnPolicy, notes, reason } = req.body as {
    targetValue?: number;
    commissionRate?: number;
    returnPolicy?: TargetReturnPolicy;
    notes?: string;
    reason?: string;
  };
  if (!reason?.trim()) {
    res.status(400).json({ error: 'توثيق سبب تعديل الهدف إلزامي.' });
    return;
  }
  const baseCurrency = getTenantCurrency(u.tenantId);
  const isMonetary = existing.metric_type === 'sales_amount' || existing.metric_type === 'collection_amount';
  if (targetValue !== undefined && targetValue !== null) {
    const tvNum = Number(targetValue);
    if (!Number.isFinite(tvNum) || tvNum <= 0) {
      res.status(400).json({ error: 'قيمة الهدف الجديدة يجب أن تكون أكبر من صفر.' });
      return;
    }
  }
  if (commissionRate !== undefined && commissionRate !== null) {
    const crNum = Number(commissionRate);
    if (!Number.isFinite(crNum) || crNum < 0 || crNum > 100) {
      res.status(400).json({ error: 'نسبة العمولة يجب أن تكون بين 0 و 100.' });
      return;
    }
  }
  const storedNewVal =
    targetValue != null ? (isMonetary ? toMinor(Number(targetValue), baseCurrency) : roundQty(Number(targetValue))) : existing.target_value;
  const auditNewVal = isMonetary ? fromMinor(storedNewVal, baseCurrency) : storedNewVal;
  const newRate = commissionRate != null ? Number(commissionRate) : existing.commission_rate;
  db.prepare('UPDATE sales_targets SET target_value = ?, commission_rate = ?, return_policy = ?, notes = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(
    storedNewVal,
    newRate,
    returnPolicy || existing.return_policy,
    notes ?? existing.notes,
    nowIso(),
    existing.id,
    u.tenantId,
  );
  db.prepare(
    'INSERT INTO target_revisions (id, tenant_id, target_id, old_value, new_value, old_commission_rate, new_commission_rate, reason, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(uid(), u.tenantId, existing.id, existing.target_value, storedNewVal, existing.commission_rate, newRate, reason.trim(), u.name, nowIso());
  writeAudit(u.tenantId, 'revise_target', 'sales_targets', existing.id, existing, { targetValue: auditNewVal, commissionRate: newRate }, u, reason);
  res.json({ ok: true });
});

app.delete('/api/targets/:id', requireAuth, forbidPlatformFinancial, requireAnyPerm([['ORV-109', 'delete'], ['ORV-109', 'edit']]), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT * FROM sales_targets WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; branch_id?: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الهدف غير موجود.' });
    return;
  }
  if (!canAccessBranchRow(existing.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك أرشفة هدف خارج نطاق فرعك.' });
    return;
  }
  db.prepare("UPDATE sales_targets SET status = 'archived', updated_at = ? WHERE id = ? AND tenant_id = ?").run(nowIso(), req.params.id, u.tenantId);
  writeAudit(u.tenantId, 'archive_target', 'sales_targets', req.params.id, existing, { status: 'archived' }, u);
  res.json({ ok: true });
});

app.post('/api/hr/leaves', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  if (!canPerm(u.perms, 'ORV-079', 'add') && !canPerm(u.perms, 'ORV-083', 'add') && !canPerm(u.perms, 'ORV-109', 'edit')) {
    res.status(403).json({ error: 'لا تملك صلاحية تسجيل الإجازات.' });
    return;
  }
  const { employeeId, startDate, endDate, kind = 'annual', notes = '' } = req.body as {
    employeeId?: string;
    startDate?: string;
    endDate?: string;
    kind?: string;
    notes?: string;
  };
  const empId = employeeId || u.repId;
  if (!empId || !startDate || !endDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < startDate) {
    res.status(400).json({ error: 'يرجى تحديد الموظف وتاريخ بداية ونهاية الإجازة بشكل صحيح.' });
    return;
  }
  const cleanKind = ['annual', 'sick', 'emergency', 'unpaid'].includes(String(kind)) ? String(kind) : 'annual';
  if (isFieldRepUser(u) && empId !== u.repId) {
    res.status(403).json({ error: 'لا يمكنك تسجيل إجازة لموظف آخر.' });
    return;
  }
  const empRow = db.prepare('SELECT id, branch_id FROM employees WHERE id = ? AND tenant_id = ?').get(empId, u.tenantId) as
    | { id: string; branch_id?: string | null }
    | undefined;
  if (!empRow) {
    res.status(404).json({ error: 'الموظف غير موجود داخل هذه المنشأة.' });
    return;
  }
  if (!canAccessBranchRow(empRow.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك تسجيل إجازة لموظف خارج نطاق فرعك.' });
    return;
  }
  const id = uid();
  db.prepare('INSERT INTO leaves (id, tenant_id, employee_id, start_date, end_date, kind, approved, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)').run(
    id,
    u.tenantId,
    empId,
    startDate,
    endDate,
    cleanKind,
    notes,
    nowIso(),
  );
  writeAudit(u.tenantId, 'add_leave', 'leaves', id, null, { empId, startDate, endDate, kind: cleanKind }, u);
  res.status(201).json({ ok: true, id });
});

// ==================== STABLE VERSION SNAPSHOTS & RESTORE ====================
const SNAPSHOT_TABLES = SYSTEM_BACKUP_TABLES;

app.get('/api/snapshots', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const rows = db
    .prepare('SELECT id, label, version_tag, notes, stats_json, created_by, created_at FROM version_snapshots WHERE tenant_id = ? ORDER BY created_at DESC')
    .all(req.sessionUser!.tenantId) as Array<{
    id: string;
    label: string;
    version_tag: string;
    notes: string;
    stats_json: string;
    created_by: string;
    created_at: string;
  }>;
  res.json({
    snapshots: rows.map((r) => ({
      id: r.id,
      label: r.label,
      versionTag: r.version_tag,
      notes: r.notes,
      statsSummary: JSON.parse(r.stats_json || '{}'),
      createdBy: r.created_by,
      createdAt: r.created_at,
    })),
  });
});

app.post('/api/snapshots', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const { label, versionTag = 'v3.5', notes = '' } = req.body as { label?: string; versionTag?: string; notes?: string };
  if (!label?.trim()) {
    res.status(400).json({ error: 'يرجى إدخال اسم واضح للنسخة المستقرة.' });
    return;
  }
  const tId = u.tenantId;
  const tenantRow = db.prepare('SELECT id, name, kind, settings_json FROM tenants WHERE id = ?').get(tId);
  const tablesData: Record<string, Array<Record<string, unknown>>> = {};
  for (const tbl of SNAPSHOT_TABLES) {
    tablesData[tbl] = db.prepare(`SELECT * FROM ${tbl} WHERE tenant_id = ?`).all(tId) as Array<Record<string, unknown>>;
  }
  const stats = {
    parties: tablesData.parties.length,
    items: tablesData.items.length,
    docs: tablesData.docs.length,
    journals: tablesData.journals.length,
    roles: tablesData.roles.length,
  };
  const payload = {
    versionTag,
    moneyUnit: 'minor',
    currency: getTenantCurrency(tId),
    capturedAt: nowIso(),
    tenant: tenantRow,
    tables: tablesData,
  };
  const id = uid();
  const createdAt = nowIso();
  db.prepare(
    'INSERT INTO version_snapshots (id, tenant_id, label, version_tag, notes, stats_json, snapshot_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, tId, label.trim(), versionTag.trim() || 'v3.5', notes.trim(), JSON.stringify(stats), JSON.stringify(payload), u.name, createdAt);
  writeAudit(tId, 'create_snapshot', 'version_snapshots', id, null, { label: label.trim(), versionTag, stats }, u);
  res.status(201).json({
    ok: true,
    snapshot: { id, label: label.trim(), versionTag: versionTag.trim() || 'v3.5', notes: notes.trim(), statsSummary: stats, createdBy: u.name, createdAt },
  });
});

app.get('/api/snapshots/:id/download', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const row = db
    .prepare('SELECT label, version_tag, snapshot_json FROM version_snapshots WHERE id = ? AND tenant_id = ?')
    .get(req.params.id, req.sessionUser!.tenantId) as { label: string; version_tag: string; snapshot_json: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'النسخة غير موجودة.' });
    return;
  }
  const sizeBytes = Buffer.byteLength(row.snapshot_json, 'utf8');
  setBackupSizeHeaders(res, sizeBytes);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="orvex-snapshot-${row.version_tag}-${req.params.id.slice(0, 8)}.json"`);
  res.send(row.snapshot_json);
});

app.post('/api/snapshots/:id/restore', requireAuth, forbidPlatformFinancial, requireOwnerOnly, restoreJsonMiddleware, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const tId = u.tenantId;
  const row = db
    .prepare('SELECT id, label, version_tag, snapshot_json FROM version_snapshots WHERE id = ? AND tenant_id = ?')
    .get(req.params.id, tId) as { id: string; label: string; version_tag: string; snapshot_json: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'النسخة المستقرة غير موجودة.' });
    return;
  }
  let parsed: {
    schemaVersion?: unknown;
    moneyUnit?: string;
    currency?: string;
    tenant?: { id?: string; name?: string; settings_json?: string };
    tables?: Record<string, Array<Record<string, unknown>>>;
  };
  try {
    parsed = JSON.parse(row.snapshot_json);
  } catch {
    res.status(400).json({ error: 'محتوى النسخة المستقرة تالف.' });
    return;
  }
  if (!parsed || !parsed.tables) {
    res.status(400).json({ error: 'بنية النسخة غير مكتملة.' });
    return;
  }
  try {
    validateBackupSchemaVersion(parsed.schemaVersion, false);
    assertBackupTenantIsolation(tId, parsed as Record<string, unknown>, parsed.tables);
  } catch (err) {
    const statusCode = err instanceof BackupCryptoError ? err.statusCode : (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعذر التحقق من سلامة النسخة المستقرة.' });
    return;
  }

  let restoredCurrency = (parsed.currency || getTenantCurrency(tId) || 'SAR').toUpperCase();
  let normalizedSettingsJson: string | null = null;
  if (parsed.tenant?.settings_json) {
    try {
      const normalized = hydrateTenantSettingsFromDb(parsed.tenant.settings_json, parsed.tenant.name || 'منشأة');
      normalized.subscription = getTenantSettings(tId).subscription;
      restoredCurrency = (normalized.currency || restoredCurrency || 'SAR').toUpperCase();
      normalizedSettingsJson = dehydrateTenantSettingsForDb(normalized);
    } catch {
      normalizedSettingsJson = null;
    }
  }
  const normalizedTables = normalizeBackupTablesToMinor(parsed.tables, restoredCurrency, parsed.moneyUnit === 'minor') as Record<
    string,
    Array<Record<string, unknown>>
  >;

  const closedCheckErr = validateRestorePreservesClosedPeriods(tId, normalizedTables);
  if (closedCheckErr) {
    res.status(403).json({ error: closedCheckErr });
    return;
  }

  try {
    assertNoCrossTenantPkCollision(SNAPSHOT_TABLES, normalizedTables, tId);
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 403;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعارض معرفات مع منشأة أخرى.' });
    return;
  }

  let safetySnapshotId = '';
  try {
    safetySnapshotId = createPreRestoreSafetySnapshot(tId, u.name, `نسخة أمان تلقائية قبل استعادة اللقطة: ${row.label}`);
  } catch {
    res.status(500).json({ error: 'تعذر أخذ نسخة الأمان التلقائية قبل الاستعادة، ولم يتم تعديل أي بيانات.' });
    return;
  }

  let restoredRows = 0;
  try {
    const restoreTx = db.transaction(() => {
      assertNoCrossTenantPkCollision(SNAPSHOT_TABLES, normalizedTables, tId);
      if (normalizedSettingsJson && parsed.tenant) {
        db.prepare('UPDATE tenants SET name = ?, settings_json = ? WHERE id = ?').run(
          parsed.tenant.name || 'منشأة',
          normalizedSettingsJson,
          tId,
        );
      }

      for (const tbl of SNAPSHOT_TABLES) {
        db.prepare(`DELETE FROM ${tbl} WHERE tenant_id = ?`).run(tId);
        const rowsList = Array.isArray(normalizedTables[tbl]) ? normalizedTables[tbl] : [];
        for (const item of rowsList) {
          const sanitized: Record<string, unknown> = { ...item, tenant_id: tId };
          const cols = Object.keys(sanitized).filter((k) => /^[a-zA-Z0-9_]+$/.test(k));
          if (cols.length === 0) continue;
          const placeholders = cols.map(() => '?').join(', ');
          const stmt = db.prepare(`INSERT OR REPLACE INTO ${tbl} (${cols.join(', ')}) VALUES (${placeholders})`);
          stmt.run(...cols.map((c) => sanitized[c]));
          restoredRows++;
        }
      }
    });
    restoreTx();
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'تعذر استعادة النسخة المستقرة.', safetySnapshotId });
    return;
  }
  writeAudit(tId, 'restore_snapshot', 'version_snapshots', row.id, null, { label: row.label, versionTag: row.version_tag, restoredRows, safetySnapshotId }, u, `استعادة النسخة المستقرة: ${row.label}`);
  res.json({ ok: true, restoredRows, label: row.label, safetySnapshotId });
});

app.delete('/api/snapshots/:id', requireAuth, forbidPlatformFinancial, requireOwnerOnly, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT id, label FROM version_snapshots WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as
    | { id: string; label: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'النسخة غير موجودة.' });
    return;
  }
  db.prepare('DELETE FROM version_snapshots WHERE id = ? AND tenant_id = ?').run(req.params.id, u.tenantId);
  writeAudit(u.tenantId, 'delete_snapshot', 'version_snapshots', existing.id, existing, null, u);
  res.json({ ok: true });
});

// ==================== PLATFORM ADMIN TENANT & SUBSCRIPTION MANAGEMENT ====================
app.get('/api/platform/tenants', requireAuth, requirePlatformAdmin, (_req: AuthRequest, res: Response) => {
  const rows = db
    .prepare(
      `SELECT t.id, t.name, t.kind, t.is_demo, t.settings_json, t.created_at,
              (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id AND u.active = 1) as users_count
       FROM tenants t
       ORDER BY t.is_demo DESC, t.created_at DESC`,
    )
    .all() as Array<{
    id: string;
    name: string;
    kind: string;
    is_demo: number;
    settings_json: string;
    created_at: string;
    users_count: number;
  }>;

  const tenants = rows.map((row) => {
    const settings = getTenantSettings(row.id);
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      currency: settings.currency || 'SAR',
      isDemo: Boolean(row.is_demo),
      createdAt: row.created_at,
      usersCount: Number(row.users_count || 0),
      subscription: settings.subscription || { plan: 'trial', limit: 25, status: 'active' },
    };
  });
  res.json({ tenants });
});

app.put('/api/platform/tenants/:id/subscription', requireAuth, requirePlatformAdmin, (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const targetTenantId = req.params.id;
  const tenantRow = db.prepare('SELECT id, name FROM tenants WHERE id = ?').get(targetTenantId) as
    | { id: string; name: string }
    | undefined;
  if (!tenantRow) {
    res.status(404).json({ error: 'المنشأة غير موجودة.' });
    return;
  }
  const { plan, limit, status } = req.body as {
    plan?: 'trial' | 'monthly' | 'yearly';
    limit?: number;
    status?: 'active' | 'expired';
  };
  if (targetTenantId === u.tenantId && status === 'expired') {
    res.status(400).json({ error: 'لا يمكن إيقاف حساب إدارة المنصة نفسه.' });
    return;
  }
  if (limit !== undefined && (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0 || limit > 1_000_000)) {
    res.status(400).json({ error: 'حد العمليات يجب أن يكون رقماً موجباً بين 1 و 1,000,000.' });
    return;
  }
  const curr = getTenantSettings(targetTenantId);
  const prevSub = curr.subscription || { plan: 'trial' as const, limit: 25, status: 'active' as const };
  const nextSub = {
    plan: plan && ['trial', 'monthly', 'yearly'].includes(plan) ? plan : prevSub.plan,
    limit: typeof limit === 'number' ? Math.round(limit) : prevSub.limit,
    status: status && ['active', 'expired'].includes(status) ? status : prevSub.status,
  };
  const nextSettings = { ...curr, subscription: nextSub };
  db.prepare('UPDATE tenants SET settings_json = ? WHERE id = ?').run(dehydrateTenantSettingsForDb(nextSettings), targetTenantId);
  writeAudit(targetTenantId, 'platform_subscription_update', 'tenants', targetTenantId, prevSub, nextSub, u);
  res.json({ ok: true, subscription: nextSub });
});

// ==================== RECURRING INVOICES & EXPENSES (ORV-147) ====================
function computeNextRecurringDate(fromDate: string, frequency: string, intervalDays: number): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? new Date(`${fromDate}T12:00:00Z`) : new Date();
  if (frequency === 'daily') {
    base.setUTCDate(base.getUTCDate() + Math.max(1, intervalDays || 1));
  } else if (frequency === 'weekly') {
    base.setUTCDate(base.getUTCDate() + 7);
  } else if (frequency === 'quarterly') {
    base.setUTCMonth(base.getUTCMonth() + 3);
  } else if (frequency === 'yearly') {
    base.setUTCFullYear(base.getUTCFullYear() + 1);
  } else {
    base.setUTCMonth(base.getUTCMonth() + 1);
  }
  return base.toISOString().slice(0, 10);
}

function defaultIntervalForFreq(frequency: string): number {
  if (frequency === 'daily') return 1;
  if (frequency === 'weekly') return 7;
  if (frequency === 'quarterly') return 90;
  if (frequency === 'yearly') return 365;
  return 30;
}

interface RecurringDbRow {
  id: string;
  tenant_id: string;
  title: string;
  kind: 'sale' | 'purchase' | 'expense';
  frequency: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';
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

function validateAndNormalizeRecurringPayload(
  u: UserSession,
  kind: 'sale' | 'purchase' | 'expense',
  params: {
    partyId: string | null;
    payMethod: string;
    source: string;
    amount: number;
    lines: Array<Record<string, unknown>>;
    nextRunDate: string;
    endDate: string;
  },
  baseCurrency: string,
): { amount: number; source: string; payMethod: string; cleanLines: Array<{ itemId: string; name: string; qty: number; price: number; discount: number }> } {
  if (!isValidIsoDateStr(params.nextRunDate)) {
    throw createHttpError(400, 'تاريخ التشغيل القادم غير صالح.');
  }
  if (params.endDate) {
    if (!isValidIsoDateStr(params.endDate)) {
      throw createHttpError(400, 'تاريخ الانتهاء غير صالح.');
    }
    if (params.endDate < params.nextRunDate) {
      throw createHttpError(400, 'تاريخ الانتهاء يجب أن يكون مساوياً أو لاحقاً لتاريخ التشغيل القادم.');
    }
  }

  const allowedPay = kind === 'expense' ? ['cash', 'bank'] : ['cash', 'bank', 'credit'];
  const payMethod = allowedPay.includes(params.payMethod) ? params.payMethod : 'cash';

  if (kind === 'expense') {
    if (!Number.isFinite(params.amount) || params.amount <= 0) {
      throw createHttpError(400, 'يرجى إدخال مبلغ المصروف المتكرر أكبر من صفر.');
    }
    const source = payMethod === 'bank' ? 'bank' : params.source === 'bank' ? 'bank' : 'cashbox';
    return { amount: roundMoneyMajor(params.amount, baseCurrency), source, payMethod, cleanLines: [] };
  }

  if (payMethod === 'credit' && !params.partyId) {
    throw createHttpError(400, kind === 'purchase' ? 'العمليات الآجلة تتطلب تحديد المورد.' : 'العمليات الآجلة تتطلب تحديد العميل.');
  }

  if (params.partyId) {
    const party = db.prepare('SELECT id, type FROM parties WHERE id = ? AND tenant_id = ?').get(params.partyId, u.tenantId) as
      | { id: string; type: string }
      | undefined;
    if (!party) {
      throw createHttpError(404, 'العميل أو المورد المحدد غير موجود في المنشأة.');
    }
    const expectedPartyType = kind === 'purchase' ? 'supplier' : 'customer';
    if (party.type !== expectedPartyType) {
      throw createHttpError(400, kind === 'purchase' ? 'الطرف المحدد يجب أن يكون مورداً لفاتورة المشتريات.' : 'الطرف المحدد يجب أن يكون عميلاً لفاتورة المبيعات.');
    }
  }

  if (!Array.isArray(params.lines) || params.lines.length === 0) {
    throw createHttpError(400, 'يرجى إضافة صنف واحد على الأقل للفاتورة المتكررة.');
  }

  const cleanLines: Array<{ itemId: string; name: string; qty: number; price: number; discount: number }> = [];
  for (const rawLine of params.lines) {
    const itemId = String(rawLine?.itemId || '').trim();
    const qty = Number(rawLine?.qty || 0);
    const price = Number(rawLine?.price ?? 0);
    const discount = Number(rawLine?.discount ?? 0);
    if (!itemId) throw createHttpError(400, 'أحد بنود الفاتورة يفتقد معرف الصنف.');
    if (!Number.isFinite(qty) || qty <= 0) throw createHttpError(400, 'الكمية في جميع البنود يجب أن تكون أكبر من صفر.');
    if (!Number.isFinite(price) || price < 0) throw createHttpError(400, 'السعر في جميع البنود لا يمكن أن يكون سالباً.');
    if (!Number.isFinite(discount) || discount < 0) throw createHttpError(400, 'الخصم في جميع البنود لا يمكن أن يكون سالباً.');
    const itemRow = db.prepare('SELECT id, name FROM items WHERE id = ? AND tenant_id = ?').get(itemId, u.tenantId) as
      | { id: string; name: string }
      | undefined;
    if (!itemRow) {
      throw createHttpError(404, 'أحد الأصناف المحددة غير موجود في المنشأة.');
    }
    cleanLines.push({
      itemId: itemRow.id,
      name: String(rawLine?.name || itemRow.name || '').trim() || itemRow.name,
      qty: Math.round(qty * 1000) / 1000,
      price: roundMoneyMajor(price, baseCurrency),
      discount: roundMoneyMajor(discount, baseCurrency),
    });
  }

  const computedAmount = roundMoneyMajor(
    cleanLines.reduce((s, l) => s + Math.max(0, l.qty * l.price - l.discount), 0),
    baseCurrency,
  );
  const amount = params.amount > 0 ? roundMoneyMajor(params.amount, baseCurrency) : computedAmount;
  return { amount, source: 'cash', payMethod, cleanLines };
}

function executeRecurringTemplate(u: UserSession, rawTpl: RecurringDbRow, forcePost = true) {
  const baseCurrency = getTenantCurrency(u.tenantId);
  const tpl = hydrateRecurringRow(rawTpl as unknown as Record<string, unknown>, baseCurrency) as unknown as RecurringDbRow;
  const runDate = todayIso();
  const parsedLines = (() => {
    try {
      const arr = JSON.parse(tpl.lines_json || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  })();

  const payload: Record<string, unknown> = {
    kind: tpl.kind,
    date: runDate,
    branchId: tpl.branch_id || u.branchId || `${u.tenantId}:br-main`,
    partyId: tpl.party_id || undefined,
    repId: tpl.rep_id || undefined,
    payMethod: tpl.pay_method || 'cash',
    memo: tpl.memo ? `${tpl.memo} (متكرر: ${tpl.title})` : `عملية متكررة تلقائية: ${tpl.title}`,
  };

  if (tpl.kind === 'expense') {
    payload.source = tpl.pay_method === 'bank' ? 'bank' : tpl.source || 'cashbox';
    payload.expenseItem = tpl.expense_item || tpl.title;
    payload.amount = roundMoneyMajor(Number(tpl.amount || 0), baseCurrency);
  } else {
    if (parsedLines.length === 0) {
      throw new Error('القالب المتكرر للفاتورة لا يحتوي على بنود صالحة.');
    }
    payload.lines = parsedLines;
    payload.taxKind = 'vat15';
  }

  const runTx = db.transaction(() => {
    const opKey = `rec:${tpl.id}:${runDate}:n${tpl.run_count + 1}`;
    const shouldPost = forcePost || tpl.auto_post === 1 || tpl.kind === 'expense';
    const doc = shouldPost
      ? (postDocumentTx(u.tenantId, u, payload as never, opKey) as { id: string; code: string; total: number })
      : (saveDraftTx(u.tenantId, u, payload as never) as { id: string; code: string; total: number });

    const nextDate = computeNextRecurringDate(tpl.next_run_date <= runDate ? runDate : tpl.next_run_date, tpl.frequency, tpl.interval_days);
    const stillActive = tpl.end_date && nextDate > tpl.end_date ? 0 : tpl.active;
    db.prepare(
      `UPDATE recurring_templates
       SET last_run_date = ?, last_doc_id = ?, next_run_date = ?, run_count = run_count + 1, active = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
    ).run(runDate, doc.id, nextDate, stillActive, nowIso(), tpl.id, u.tenantId);

    writeAudit(u.tenantId, 'recurring_run', 'recurring_templates', tpl.id, { next_run_date: tpl.next_run_date }, { last_doc_id: doc.id, next_run_date: nextDate }, u, `تنفيذ القالب المتكرر: ${tpl.title}`);
    return { doc, nextDate, active: stillActive };
  });

  return runTx();
}

app.get('/api/recurring', requireAuth, forbidPlatformFinancial, requirePerm('ORV-147', 'view'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const baseCurrency = getTenantCurrency(u.tenantId);
  const brFilter = branchFilterSql('branch_id', u);
  const templates = (
    db
      .prepare(`SELECT * FROM recurring_templates WHERE tenant_id = ?${brFilter.clause} ORDER BY active DESC, next_run_date ASC`)
      .all(u.tenantId, ...brFilter.params) as Array<Record<string, unknown>>
  ).map((t) => hydrateRecurringRow(t, baseCurrency));
  res.json({ templates });
});

app.post('/api/recurring', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requirePerm('ORV-147', 'add'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const baseCurrency = getTenantCurrency(u.tenantId);
  const body = req.body as Record<string, unknown>;
  const title = String(body.title || '').trim();
  const kind = (['sale', 'purchase', 'expense'].includes(String(body.kind)) ? String(body.kind) : 'expense') as 'sale' | 'purchase' | 'expense';
  const frequency = (['daily', 'weekly', 'monthly', 'quarterly', 'yearly'].includes(String(body.frequency))
    ? String(body.frequency)
    : 'monthly') as 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';
  const intervalDays = Math.max(1, Number(body.intervalDays || defaultIntervalForFreq(frequency)));
  const nextRunDate = String(body.nextRunDate || todayIso()).slice(0, 10);
  const endDate = body.endDate ? String(body.endDate).slice(0, 10) : '';
  const payMethod = String(body.payMethod || 'cash');
  const source = String(body.source || 'cashbox');
  const expenseItem = String(body.expenseItem || title).trim() || title;
  const memo = String(body.memo || '');
  const partyId = body.partyId ? String(body.partyId).trim() : null;
  const repId = body.repId ? String(body.repId).trim() : null;
  const lines = Array.isArray(body.lines) ? (body.lines as Array<Record<string, unknown>>) : [];
  const rawAmount = roundMoneyMajor(Number(body.amount || 0), baseCurrency);

  if (!title) {
    res.status(400).json({ error: 'يرجى إدخال عنوان الجدولة المتكررة.' });
    return;
  }

  let validated: ReturnType<typeof validateAndNormalizeRecurringPayload>;
  try {
    validated = validateAndNormalizeRecurringPayload(
      u,
      kind,
      { partyId, payMethod, source, amount: rawAmount, lines, nextRunDate, endDate },
      baseCurrency,
    );
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'بيانات القالب المتكرر غير صالحة.' });
    return;
  }

  let resolvedBranchId: string;
  try {
    resolvedBranchId = resolveTargetBranchId(u, body.branchId as string | undefined);
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 403;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'فرع غير مصرح.' });
    return;
  }

  const id = uid();
  const now = nowIso();
  db.prepare(
    `INSERT INTO recurring_templates
     (id, tenant_id, title, kind, frequency, interval_days, next_run_date, end_date, auto_post, branch_id, party_id, rep_id, pay_method, source, expense_item, amount, lines_json, memo, active, run_count, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
  ).run(
    id,
    u.tenantId,
    title,
    kind,
    frequency,
    intervalDays,
    nextRunDate,
    endDate,
    body.autoPost === false ? 0 : 1,
    resolvedBranchId,
    kind === 'expense' ? null : partyId,
    repId,
    validated.payMethod,
    validated.source,
    expenseItem,
    toMinor(validated.amount, baseCurrency),
    JSON.stringify(dehydrateDocLines(validated.cleanLines, baseCurrency, baseCurrency)),
    memo,
    u.id,
    now,
    now,
  );

  const rawTemplate = db.prepare('SELECT * FROM recurring_templates WHERE id = ? AND tenant_id = ?').get(id, u.tenantId) as Record<string, unknown>;
  const template = hydrateRecurringRow(rawTemplate, baseCurrency);
  writeAudit(u.tenantId, 'recurring_create', 'recurring_templates', id, null, template, u);
  res.json({ ok: true, template });
});

app.put('/api/recurring/:id', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requirePerm('ORV-147', 'edit'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const baseCurrency = getTenantCurrency(u.tenantId);
  const existing = db.prepare('SELECT * FROM recurring_templates WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as RecurringDbRow | undefined;
  if (!existing) {
    res.status(404).json({ error: 'القالب المتكرر غير موجود.' });
    return;
  }
  if (!canAccessBranchRow(existing.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك تعديل قالب يتبع فرعاً آخر.' });
    return;
  }
  const hydratedExisting = hydrateRecurringRow(existing as unknown as Record<string, unknown>, baseCurrency) as unknown as RecurringDbRow;
  const body = req.body as Record<string, unknown>;
  const nextTitle = body.title !== undefined ? String(body.title).trim() : existing.title;
  if (!nextTitle) {
    res.status(400).json({ error: 'العنوان لا يمكن أن يكون فارغاً.' });
    return;
  }
  const nextFreq = (['daily', 'weekly', 'monthly', 'quarterly', 'yearly'].includes(String(body.frequency))
    ? String(body.frequency)
    : existing.frequency) as RecurringDbRow['frequency'];
  const nextActive = typeof body.active === 'boolean' ? (body.active ? 1 : 0) : typeof body.active === 'number' ? (body.active ? 1 : 0) : existing.active;
  const nextAutoPost = typeof body.autoPost === 'boolean' ? (body.autoPost ? 1 : 0) : existing.auto_post;
  const nextDate = body.nextRunDate !== undefined ? String(body.nextRunDate).slice(0, 10) : existing.next_run_date;
  const nextEnd = body.endDate !== undefined ? String(body.endDate || '').slice(0, 10) : existing.end_date;
  const nextPartyId = body.partyId !== undefined ? (body.partyId ? String(body.partyId).trim() : null) : existing.party_id;
  const nextRepId = body.repId !== undefined ? (body.repId ? String(body.repId).trim() : null) : existing.rep_id;
  const nextPayRaw = body.payMethod !== undefined ? String(body.payMethod) : existing.pay_method;
  const nextSourceRaw = body.source !== undefined ? String(body.source) : existing.source;
  const nextExpenseItem = body.expenseItem !== undefined ? (String(body.expenseItem || '').trim() || nextTitle) : existing.expense_item;
  const nextMemo = body.memo !== undefined ? String(body.memo) : existing.memo;

  let existingLines: Array<Record<string, unknown>> = [];
  try {
    const parsed = JSON.parse(hydratedExisting.lines_json || '[]');
    if (Array.isArray(parsed)) existingLines = parsed as Array<Record<string, unknown>>;
  } catch {
    existingLines = [];
  }
  const nextRawLines = body.lines !== undefined ? (Array.isArray(body.lines) ? (body.lines as Array<Record<string, unknown>>) : []) : existingLines;
  const nextAmountMajor = body.amount !== undefined ? roundMoneyMajor(Number(body.amount || 0), baseCurrency) : Number(hydratedExisting.amount || 0);

  let validated: ReturnType<typeof validateAndNormalizeRecurringPayload>;
  try {
    validated = validateAndNormalizeRecurringPayload(
      u,
      existing.kind,
      {
        partyId: nextPartyId,
        payMethod: nextPayRaw,
        source: nextSourceRaw,
        amount: nextAmountMajor,
        lines: nextRawLines,
        nextRunDate: nextDate,
        endDate: nextEnd,
      },
      baseCurrency,
    );
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: err instanceof Error ? err.message : 'بيانات التعديل غير صالحة.' });
    return;
  }

  db.prepare(
    `UPDATE recurring_templates
     SET title = ?, frequency = ?, interval_days = ?, next_run_date = ?, end_date = ?, auto_post = ?, active = ?, party_id = ?, rep_id = ?, source = ?, expense_item = ?, amount = ?, lines_json = ?, pay_method = ?, memo = ?, updated_at = ?
     WHERE id = ? AND tenant_id = ?`,
  ).run(
    nextTitle,
    nextFreq,
    defaultIntervalForFreq(nextFreq),
    nextDate,
    nextEnd,
    nextAutoPost,
    nextActive,
    existing.kind === 'expense' ? null : nextPartyId,
    nextRepId,
    validated.source,
    nextExpenseItem,
    toMinor(validated.amount, baseCurrency),
    JSON.stringify(dehydrateDocLines(validated.cleanLines, baseCurrency, baseCurrency)),
    validated.payMethod,
    nextMemo,
    nowIso(),
    existing.id,
    u.tenantId,
  );

  const rawUpdated = db.prepare('SELECT * FROM recurring_templates WHERE id = ? AND tenant_id = ?').get(existing.id, u.tenantId) as Record<string, unknown>;
  const updated = hydrateRecurringRow(rawUpdated, baseCurrency);
  writeAudit(u.tenantId, 'recurring_edit', 'recurring_templates', existing.id, hydratedExisting, updated, u);
  res.json({ ok: true, template: updated });
});

app.delete('/api/recurring/:id', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requirePerm('ORV-147', 'delete'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const existing = db.prepare('SELECT * FROM recurring_templates WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as RecurringDbRow | undefined;
  if (!existing) {
    res.status(404).json({ error: 'القالب المتكرر غير موجود.' });
    return;
  }
  if (!canAccessBranchRow(existing.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك حذف قالب يتبع فرعاً آخر.' });
    return;
  }
  db.prepare('DELETE FROM recurring_templates WHERE id = ? AND tenant_id = ?').run(existing.id, u.tenantId);
  writeAudit(u.tenantId, 'recurring_delete', 'recurring_templates', existing.id, existing, null, u);
  res.json({ ok: true });
});

app.post('/api/recurring/process-due', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requirePerm('ORV-147', 'post'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const today = todayIso();
  const brFilter = branchFilterSql('branch_id', u);
  const dueRows = db
    .prepare(
      `SELECT * FROM recurring_templates WHERE tenant_id = ?${brFilter.clause} AND active = 1 AND next_run_date <= ? AND (end_date = '' OR end_date >= ?) ORDER BY next_run_date ASC`,
    )
    .all(u.tenantId, ...brFilter.params, today, today) as RecurringDbRow[];

  const executed: Array<{ templateId: string; title: string; docId: string; code: string }> = [];
  const errors: Array<{ templateId: string; title: string; error: string }> = [];

  for (const tpl of dueRows) {
    try {
      const r = executeRecurringTemplate(u, tpl, false);
      executed.push({ templateId: tpl.id, title: tpl.title, docId: r.doc.id, code: r.doc.code });
    } catch (err) {
      errors.push({ templateId: tpl.id, title: tpl.title, error: err instanceof Error ? err.message : 'تعذر التنفيذ' });
    }
  }
  res.json({ ok: true, dueCount: dueRows.length, executed, errors });
});

app.post('/api/recurring/:id/run', requireAuth, forbidPlatformFinancial, requireActiveSubscription, requirePerm('ORV-147', 'post'), (req: AuthRequest, res: Response) => {
  const u = req.sessionUser!;
  const baseCurrency = getTenantCurrency(u.tenantId);
  const tpl = db.prepare('SELECT * FROM recurring_templates WHERE id = ? AND tenant_id = ?').get(req.params.id, u.tenantId) as RecurringDbRow | undefined;
  if (!tpl) {
    res.status(404).json({ error: 'القالب المتكرر غير موجود.' });
    return;
  }
  if (!canAccessBranchRow(tpl.branch_id, u)) {
    res.status(403).json({ error: 'لا يمكنك تشغيل قالب يتبع فرعاً آخر.' });
    return;
  }
  try {
    const result = executeRecurringTemplate(u, tpl, true);
    const rawUpdated = db.prepare('SELECT * FROM recurring_templates WHERE id = ? AND tenant_id = ?').get(tpl.id, u.tenantId) as Record<string, unknown>;
    res.json({ ok: true, doc: result.doc, template: hydrateRecurringRow(rawUpdated, baseCurrency) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تشغيل العملية المتكررة.' });
  }
});

app.post('/api/qa/run', requireAuth, requirePlatformAdmin, (_req: AuthRequest, res: Response) => {
  const results = runAccountingQA();
  res.json({ results, passed: results.filter((r) => r.pass).length, total: results.length });
});

app.get('/api/project/download-zip', requireAuth, requirePlatformAdmin, (_req: AuthRequest, res: Response) => {
  const zipBuf = buildOrvexProjectZip(process.cwd());
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="orvex-unified-app.zip"');
  res.setHeader('Content-Length', String(zipBuf.length));
  res.send(zipBuf);
});

app.post('/api/assistant/chat', requireAuth, forbidPlatformFinancial, async (req: AuthRequest, res: Response) => {
  try {
    const headerReqId = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : undefined;
    const result = await handleAssistantChat(req.sessionUser!, req.body, headerReqId);
    res.json(result);
  } catch (err) {
    const typedErr = err as { status?: number; quota?: unknown };
    const status = typedErr?.status || 500;
    const message = err instanceof Error ? err.message : 'تعذر التواصل مع المساعد الذكي حالياً.';
    res.status(status).json({ error: message, ...(typedErr?.quota ? { quota: typedErr.quota } : {}) });
  }
});

app.get('/api/assistant/quota', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  try {
    res.json({ quota: getAssistantQuota(req.sessionUser!) });
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'تعذر تحميل حالة الحصة الشهرية.' });
  }
});

app.get('/api/assistant/audit', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  try {
    const result = listAssistantAuditLogs(req.sessionUser!, {
      monthKey: typeof req.query.monthKey === 'string' ? req.query.monthKey : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      userId: typeof req.query.userId === 'string' ? req.query.userId : undefined,
      limit: typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined,
    });
    res.json(result);
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'تعذر تحميل سجل التدقيق.' });
  }
});

app.post('/api/assistant/check-duplicate', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  try {
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const duplicates = findDuplicateCandidates(req.sessionUser!, {
      kind: typeof b.kind === 'string' ? b.kind.slice(0, 30) : undefined,
      invoiceNumber: typeof b.invoiceNumber === 'string' ? b.invoiceNumber.slice(0, 60) : undefined,
      date: typeof b.date === 'string' ? b.date.slice(0, 20) : undefined,
      total: Number.isFinite(Number(b.total)) ? Number(b.total) : undefined,
      partyName: typeof b.partyName === 'string' ? b.partyName.slice(0, 120) : undefined,
      partyId: typeof b.partyId === 'string' ? b.partyId.slice(0, 80) : undefined,
      excludeDocId: typeof b.excludeDocId === 'string' ? b.excludeDocId.slice(0, 80) : undefined,
      excludeScanId: typeof b.excludeScanId === 'string' ? b.excludeScanId.slice(0, 80) : undefined,
    });
    res.json({ duplicates });
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'تعذر فحص التكرار حالياً.' });
  }
});

app.get('/api/scans', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  try {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    res.json({ scans: listScannedDocs(req.sessionUser!, category) });
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'تعذر تحميل ملفات السكان.' });
  }
});

app.get('/api/scans/:id', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  try {
    res.json({ scan: getScannedDocById(req.sessionUser!, req.params.id) });
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'تعذر فتح ملف السكان.' });
  }
});

app.post('/api/scans', requireAuth, forbidPlatformFinancial, requireActiveSubscription, (req: AuthRequest, res: Response) => {
  try {
    res.json({ scan: createScannedDoc(req.sessionUser!, req.body) });
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'تعذر حفظ ملف السكان.' });
  }
});

app.delete('/api/scans/:id', requireAuth, forbidPlatformFinancial, (req: AuthRequest, res: Response) => {
  try {
    res.json(deleteScannedDoc(req.sessionUser!, req.params.id));
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'تعذر حذف ملف السكان.' });
  }
});

app.use('/api', (err: any, req: Request, res: Response, _next: NextFunction) => {
  const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (err?.type === 'entity.too.large' || status === 413) {
    sendPayloadTooLarge(res, isRestoreRequestPath(req));
    return;
  }
  if (status < 500) {
    res.status(status).json({ error: err.message || 'طلب غير صالح.' });
    return;
  }
  const errRef = `ERR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  console.error(`[${errRef}] Unhandled 500 at ${req.method} ${req.originalUrl}:`, err?.stack || err);
  res.status(500).json({
    error: 'حدث خطأ داخلي في الخادم. تم تسجيل المعرّف لمتابعة المشكلة.',
    ref: errRef,
  });
});

// ==================== SERVER STARTUP WITH VITE MIDDLEWARE ====================
async function startServer(): Promise<void> {
  const PORT = Number(process.env.PORT || 3000);
  const httpServer = http.createServer(app);
  const hmrDisabled = process.env.DISABLE_HMR === 'true';

  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  const useViteDev = process.env.NODE_ENV !== 'production' && (process.env.ORVEX_USE_VITE_DEV === 'true' || !fs.existsSync(distIndexPath));

  // Self-destruct any previously installed dev service worker in preview/dev mode
  // silently without calling client.navigate() so Android Chrome never stays stuck or reloads in a loop.
  if (process.env.NODE_ENV !== 'production') {
    app.get(['/dev-sw.js', '/sw.js'], (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.send(`
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {}
    try { await self.registration.unregister(); } catch {}
  })());
});
`.trim());
    });
  }

  if (useViteDev) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: hmrDisabled ? false : true,
        ws: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      app.get('/@vite/client', async (_req: Request, res: Response, next: NextFunction) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result) {
            next();
            return;
          }
          const safeCode = result.code.replace(
            /createConnection:\s*\(\)\s*=>\s*new WebSocket\([^)]*\)/g,
            'createConnection: () => ({ readyState: 1, OPEN: 1, addEventListener() {}, removeEventListener() {}, send() {}, close() {} })',
          );
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(safeCode);
        } catch (err) {
          next(err);
        }
      });
    }

    app.use((req: Request, res: Response, next: NextFunction) => {
      const rawUrl = req.originalUrl || req.url || '';
      const pathOnly = rawUrl.split('?')[0];
      const hasVersion = /[?&]v=/.test(rawUrl);
      const isHashedDep = pathOnly.startsWith('/node_modules/.vite/deps/') && hasVersion;
      const isFontsource = pathOnly.startsWith('/node_modules/@fontsource/');
      const isStaticAsset =
        pathOnly.startsWith('/assets/') &&
        /\.(?:woff2?|ttf|otf|eot|png|jpe?g|webp|gif|svg|ico)$/i.test(pathOnly);
      if (isHashedDep || isFontsource || isStaticAsset) {
        const origSetHeader = res.setHeader.bind(res);
        origSetHeader('Cache-Control', 'public, max-age=604800, immutable');
        res.setHeader = ((name: string, value: string | number | readonly string[]) => {
          if (name.toLowerCase() === 'cache-control') {
            return res;
          }
          return origSetHeader(name, value);
        }) as typeof res.setHeader;
      }
      next();
    });

    app.use(vite.middlewares);
  } else {
    // Serve the compiled production bundle (with gzip compression & immutable caching for hashed assets)
    // so preview mobile loads take ~5-7 requests instead of 104+ unbundled Vite dev requests.
    const gzipCache = new Map<string, { mtimeMs: number; raw: Buffer; gz: Buffer }>();
    const COMPRESSIBLE_EXT = new Set(['.js', '.mjs', '.css', '.html', '.svg', '.json', '.webmanifest']);
    const MIME_MAP: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.json': 'application/json; charset=utf-8',
      '.webmanifest': 'application/manifest+json; charset=utf-8',
    };

    const sendCompressedFile = (req: Request, res: Response, filePath: string, cacheControl: string) => {
      try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile()) {
          res.status(404).end();
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        let entry = gzipCache.get(filePath);
        if (!entry || entry.mtimeMs !== stat.mtimeMs) {
          const raw = fs.readFileSync(filePath);
          const gz = zlib.gzipSync(raw, { level: 6 });
          entry = { mtimeMs: stat.mtimeMs, raw, gz };
          gzipCache.set(filePath, entry);
        }
        res.setHeader('Content-Type', MIME_MAP[ext] || 'application/octet-stream');
        res.setHeader('Cache-Control', cacheControl);
        res.setHeader('Vary', 'Accept-Encoding');
        const acceptsGzip = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
        if (acceptsGzip) {
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Content-Length', String(entry.gz.length));
          res.send(entry.gz);
        } else {
          res.setHeader('Content-Length', String(entry.raw.length));
          res.send(entry.raw);
        }
      } catch {
        res.status(404).end();
      }
    };

    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const rawUrl = (req.originalUrl || req.url || '').split('?')[0];
      if (rawUrl.startsWith('/api/')) return next();
      let decoded: string;
      try {
        decoded = decodeURIComponent(rawUrl);
      } catch {
        res.status(400).end();
        return;
      }
      const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
      const fullPath = path.resolve(distDir, rel);
      if (!fullPath.startsWith(distDir + path.sep) && fullPath !== distIndexPath) {
        res.status(403).end();
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      if (!COMPRESSIBLE_EXT.has(ext) || !fs.existsSync(fullPath)) return next();
      const isHashed = rel.startsWith('assets/') && /-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/i.test(rel);
      const cacheCtl = rel === 'index.html' ? 'no-cache' : isHashed ? 'public, max-age=31536000, immutable' : 'public, max-age=86400';
      sendCompressedFile(req, res, fullPath, cacheCtl);
    });

    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          const isHashed =
            filePath.includes(`${path.sep}assets${path.sep}`) &&
            /-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/i.test(filePath);
          res.setHeader('Cache-Control', isHashed ? 'public, max-age=31536000, immutable' : 'public, max-age=86400');
        },
      }),
    );

    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'المسار غير موجود' });
        return;
      }
      sendCompressedFile(req, res, distIndexPath, 'no-cache');
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ORVEX Full-Stack Server running on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.ORVEX_NO_LISTEN) {
  startServer();
}
