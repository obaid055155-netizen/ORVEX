import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { REPORT_DIR, startIsolatedServer } from './harness';

interface TestResult {
  id: string;
  group: 'P1' | 'P2' | 'NON_REGRESSION';
  name: string;
  passed: boolean;
  evidence: string;
}

async function req(
  baseUrl: string,
  endpoint: string,
  opts: {
    method?: string;
    token?: string;
    authRaw?: string;
    apiKey?: string;
    cookie?: string;
    body?: unknown;
    includeXrw?: boolean;
  } = {},
): Promise<{ status: number; data: Record<string, unknown>; text: string; setCookie: string | null }> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.authRaw !== undefined) headers.Authorization = opts.authRaw;
  else if (opts.token !== undefined) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.apiKey !== undefined) headers['X-API-Key'] = opts.apiKey;
  if (opts.cookie) {
    headers.Cookie = opts.cookie;
    if (opts.includeXrw !== false) headers['X-Requested-With'] = 'ORVEX';
  }
  const resp = await fetch(`${baseUrl}${endpoint}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await resp.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = { raw: text.slice(0, 120) };
  }
  return { status: resp.status, data, text, setCookie: resp.headers.get('set-cookie') };
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

async function run() {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const srv = await startIsolatedServer({ demoMode: true });
  const results: TestResult[] = [];
  const add = (id: string, group: TestResult['group'], name: string, passed: boolean, evidence: string) => {
    results.push({ id, group, name, passed, evidence });
  };

  try {
    // Setup accounts: platform, owner A (demo-co), owner B (registered tenant B)
    const platLogin = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'platform@orvex.app', password: 'Platform@1234' },
    });
    assert.equal(platLogin.status, 200);
    const platTok = String(platLogin.data.token);
    const platCookie = String(platLogin.setCookie || '').split(';')[0];

    const ownerALogin = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'owner@orvex.app', password: 'Owner@1234' },
    });
    assert.equal(ownerALogin.status, 200);
    const ownerATok = String(ownerALogin.data.token);
    const ownerACookie = String(ownerALogin.setCookie || '').split(';')[0];
    const tenantA = String((ownerALogin.data.user as { tenantId: string }).tenantId);

    const regB = await req(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'مالك ب',
        email: `p15-b-${Date.now()}@orvex.test`,
        password: 'Password123!',
        companyName: 'شركة ب',
        operationMode: 'solo',
      },
    });
    assert.equal(regB.status, 201);
    const ownerBTok = String(regB.data.token);
    const ownerBCookie = String(regB.setCookie || '').split(';')[0];

    const partyA = await req(srv.baseUrl, '/api/parties', {
      method: 'POST',
      token: ownerATok,
      body: { type: 'customer', name: 'P15_SECRET_A', phone: '0571234567' },
    });
    const partyAId = String(partyA.data.id || (partyA.data.party as { id?: string } | undefined)?.id || '');

    const partyB = await req(srv.baseUrl, '/api/parties', {
      method: 'POST',
      token: ownerBTok,
      body: { type: 'customer', name: 'P15_SECRET_B', phone: '0581234567' },
    });
    const partyBId = String(partyB.data.id || (partyB.data.party as { id?: string } | undefined)?.id || '');

    const kAReadRes = await req(srv.baseUrl, '/api/integrations/apikeys', {
      method: 'POST',
      token: ownerATok,
      body: { name: 'p15-sales-r', roleScope: 'sales', scopes: 'read' },
    });
    assert.equal(kAReadRes.status, 200);
    const keyARead = String(kAReadRes.data.plainKeyOnce);
    const keyAReadId = String(kAReadRes.data.id);

    const kARwRes = await req(srv.baseUrl, '/api/integrations/apikeys', {
      method: 'POST',
      token: ownerATok,
      body: { name: 'p15-sales-rw', roleScope: 'sales', scopes: 'read,write' },
    });
    assert.equal(kARwRes.status, 200);
    const keyARw = String(kARwRes.data.plainKeyOnce);

    const kAAccRes = await req(srv.baseUrl, '/api/integrations/apikeys', {
      method: 'POST',
      token: ownerATok,
      body: { name: 'p15-acc-r', roleScope: 'accounting_read', scopes: 'read' },
    });
    assert.equal(kAAccRes.status, 200);
    const keyAAcc = String(kAAccRes.data.plainKeyOnce);

    const kBRes = await req(srv.baseUrl, '/api/integrations/apikeys', {
      method: 'POST',
      token: ownerBTok,
      body: { name: 'p15-b-r', roleScope: 'sales', scopes: 'read' },
    });
    assert.equal(kBRes.status, 200);
    const keyB = String(kBRes.data.plainKeyOnce);

    // ==================== P1: DUAL-AUTH / CONFLICTING AUTH REJECTION ====================
    const p1Cases: Array<[string, string, Parameters<typeof req>[2]]> = [
      ['platform Bearer + tenant A sales API key (/api/docs)', '/api/docs', { token: platTok, apiKey: keyARead }],
      ['platform Bearer + tenant A sales API key (/api/inventory/items)', '/api/inventory/items', { token: platTok, apiKey: keyARead }],
      ['platform Bearer + tenant A accounting_read API key (/api/accounting/overview)', '/api/accounting/overview', { token: platTok, apiKey: keyAAcc }],
      ['owner A Bearer + tenant B API key (/api/docs)', '/api/docs', { token: ownerATok, apiKey: keyB }],
      ['owner A Bearer + tenant B API key (/api/parties)', '/api/parties', { token: ownerATok, apiKey: keyB }],
      ['owner A Cookie + tenant B API key (/api/docs)', '/api/docs', { cookie: ownerACookie, apiKey: keyB }],
      ['owner A Cookie + tenant B API key (/api/parties)', '/api/parties', { cookie: ownerACookie, apiKey: keyB }],
      ['platform Cookie + tenant A API key (X-API-Key)', '/api/docs', { cookie: platCookie, apiKey: keyARead }],
      ['platform Cookie + tenant A API key (Bearer orvex_live_)', '/api/docs', { cookie: platCookie, token: keyARead }],
      ['tenant A API key + owner A Bearer (same tenant mixed)', '/api/docs', { token: ownerATok, apiKey: keyARead }],
      ['tenant A API key + tenant B API key in Bearer', '/api/docs', { token: keyB, apiKey: keyARead }],
      ['tenant A API key + invalid Bearer token (no fallback)', '/api/docs', { token: 'invalid_expired_token', apiKey: keyARead }],
      ['invalid X-API-Key + valid owner A Bearer (no fallback)', '/api/docs', { token: ownerATok, apiKey: 'orvex_live_invalid_000' }],
      ['invalid X-API-Key + valid owner A Cookie (no fallback)', '/api/docs', { cookie: ownerACookie, apiKey: 'orvex_live_invalid_000' }],
      ['empty X-API-Key header + valid owner A Bearer', '/api/docs', { token: ownerATok, apiKey: '' }],
      ['conflicting owner A Bearer + owner B Cookie', '/api/parties', { token: ownerATok, cookie: ownerBCookie }],
      ['invalid Bearer + valid owner A Cookie (no fallback)', '/api/docs', { token: 'bad_token_123', cookie: ownerACookie }],
      ['malformed Authorization Basic header', '/api/docs', { authRaw: 'Basic dXNlcjpwYXNz' }],
    ];

    for (let i = 0; i < p1Cases.length; i++) {
      const [label, ep, opts] = p1Cases[i];
      const r = await req(srv.baseUrl, ep, opts);
      const leaked = r.text.includes('P15_SECRET_A') || r.text.includes('P15_SECRET_B');
      add(`P1-${i + 1}`, 'P1', label, r.status === 403 && !leaked, `status=${r.status}, leaked=${leaked}`);
    }

    // Same Bearer + matching Cookie (normal web browser request) MUST keep working (200)
    const sameSession = await req(srv.baseUrl, '/api/docs', { token: ownerATok, cookie: ownerACookie });
    add('P1-BROWSER', 'P1', 'Normal browser same Bearer + matching Cookie allowed', sameSession.status === 200, `status=${sameSession.status}`);

    // ==================== P2: CENTRAL API KEY ROUTE ALLOWLIST ====================
    const blockedRoutes: Array<[string, string, unknown?]> = [
      // All 8 explicitly reported routes
      ['GET', '/api/operations/bundle'],
      ['GET', '/api/scans'],
      ['POST', '/api/scans', { title: 'x' }],
      ['DELETE', '/api/scans/nonexistent'],
      ['GET', '/api/targets'],
      ['POST', '/api/targets', { target: 100 }],
      ['PUT', '/api/targets/tiers', { tiers: [] }],
      ['PUT', '/api/targets/nonexistent', { target: 100 }],
      ['DELETE', '/api/targets/nonexistent'],
      ['GET', '/api/assistant/quota'],
      ['POST', '/api/assistant/chat', { message: 'مرحبا' }],
      ['POST', '/api/notifications/read-all'],
      ['POST', '/api/notifications/scan'],
      ['POST', '/api/sync/push', { ops: [] }],
      // Additional non-allowlisted routes across all modules & methods
      ['GET', '/api/dashboard'],
      ['GET', '/api/dashboard/layout'],
      ['PUT', '/api/dashboard/layout', {}],
      ['GET', '/api/approvals'],
      ['POST', '/api/approvals/nonexistent/decide', { decision: 'approve' }],
      ['POST', '/api/custody/settle', {}],
      ['POST', '/api/shifts/daily-close', {}],
      ['GET', '/api/shifts/daily-closes'],
      ['POST', '/api/shifts/open', {}],
      ['POST', '/api/shifts/close', {}],
      ['POST', '/api/accounting/bank-reconcile', {}],
      ['POST', '/api/accounting/cost-centers', { name: 'x' }],
      ['POST', '/api/accounting/reopen-period', { period: '2026-01' }],
      ['POST', '/api/accounting/accounts', { code: '9999', name: 'x', type: 'asset' }],
      ['POST', '/api/docs/nonexistent/void', {}],
      ['DELETE', '/api/docs/nonexistent'],
      ['PUT', '/api/docs/post', {}],
      ['PUT', '/api/docs/draft', {}],
      ['POST', '/api/inventory/bulk-prices/preview', {}],
      ['POST', '/api/inventory/bulk-prices/apply', {}],
      ['GET', '/api/inventory/bulk-prices/batches'],
      ['POST', '/api/inventory/bulk-prices/nonexistent/revert', {}],
      ['POST', '/api/inventory/import/preview', {}],
      ['POST', '/api/inventory/import/commit', {}],
      ['POST', '/api/inventory/meta', {}],
      ['POST', '/api/parties/reallocate', {}],
      ['POST', '/api/parties/nonexistent/auto-allocate', {}],
      ['GET', '/api/parties/nonexistent'],
      ['POST', '/api/hr/users', {}],
      ['PUT', '/api/hr/users/nonexistent', {}],
      ['DELETE', '/api/hr/users/nonexistent'],
      ['GET', '/api/hr/roles/matrix'],
      ['POST', '/api/hr/roles/matrix', {}],
      ['DELETE', '/api/hr/roles/nonexistent'],
      ['POST', '/api/hr/employees', {}],
      ['PUT', '/api/hr/employees/nonexistent', {}],
      ['POST', '/api/hr/attendance', {}],
      ['POST', '/api/hr/leaves', {}],
      ['POST', '/api/visits', {}],
      ['POST', '/api/visits/reorder', {}],
      ['POST', '/api/tasks', {}],
      ['DELETE', '/api/tasks/nonexistent'],
      ['POST', '/api/assets', {}],
      ['PUT', '/api/settings', {}],
      ['POST', '/api/settings/maintenance', {}],
      ['POST', '/api/settings/exchange-rates', {}],
      ['POST', '/api/settings/branches', {}],
      ['PUT', '/api/settings/branches/nonexistent', {}],
      ['GET', '/api/integrations/apikeys'],
      ['POST', '/api/integrations/apikeys', { name: 'x' }],
      ['PUT', '/api/integrations/apikeys/nonexistent/toggle'],
      ['DELETE', '/api/integrations/apikeys/nonexistent'],
      ['GET', '/api/backup/export'],
      ['POST', '/api/backup/export-encrypted', { password: 'x' }],
      ['POST', '/api/backup/restore', {}],
      ['POST', '/api/sync/legacy-audit', {}],
      ['GET', '/api/kv/digitalWallets'],
      ['POST', '/api/kv/digitalWallets', {}],
      ['GET', '/api/kv/docNumbering'],
      ['GET', `/api/kv/apikey_meta:${keyAReadId}`],
      ['POST', '/api/rules', {}],
      ['PUT', '/api/rules/nonexistent', {}],
      ['DELETE', '/api/rules/nonexistent'],
      ['POST', '/api/import/bulk', {}],
      ['GET', '/api/snapshots'],
      ['POST', '/api/snapshots', {}],
      ['GET', '/api/platform/tenants'],
      ['PUT', '/api/platform/tenants/demo-co/subscription', {}],
      ['GET', '/api/recurring'],
      ['POST', '/api/recurring', {}],
      ['PUT', '/api/recurring/nonexistent', {}],
      ['DELETE', '/api/recurring/nonexistent'],
      ['POST', '/api/recurring/process-due', {}],
      ['POST', '/api/qa/run'],
      ['GET', '/api/project/download-zip'],
      ['GET', '/api/assistant/audit'],
      ['POST', '/api/assistant/check-duplicate', {}],
      ['GET', '/api/auth/test-accounts'],
      ['POST', '/api/auth/demo-switch', { roleKey: 'owner' }],
      ['POST', '/api/auth/change-password', {}],
      ['GET', '/api/auth/2fa/status'],
      // Trailing slash & traversal checks
      ['GET', '/api/operations/bundle/'],
      ['GET', '/api/scans/'],
      ['GET', '/api/docs%2f..%2foperations/bundle'],
    ];

    const p2Failures: string[] = [];
    for (const [method, route, body] of blockedRoutes) {
      const rXKey = await req(srv.baseUrl, route, { method, apiKey: keyARw, body });
      const rBearer = await req(srv.baseUrl, route, { method, token: keyARw, body });
      if (rXKey.status !== 403 || rBearer.status !== 403) {
        p2Failures.push(`${method} ${route}: xkey=${rXKey.status}, bearer=${rBearer.status}`);
      }
    }
    add(
      'P2-MATRIX',
      'P2',
      `All ${blockedRoutes.length} non-allowlisted routes rejected with 403 for both X-API-Key and Bearer orvex_live_`,
      p2Failures.length === 0,
      p2Failures.length === 0 ? `checked=${blockedRoutes.length} routes x 2 auth headers = ${blockedRoutes.length * 2} requests, all 403` : `FAILS: ${p2Failures.join('; ')}`,
    );

    // Ensure invalid API key on a disallowed route ALSO returns 403 (deny by default before lookup)
    const invalidOnBlocked = await req(srv.baseUrl, '/api/operations/bundle', { apiKey: 'orvex_live_nonexistent_xyz' });
    add('P2-DENY-INVALID', 'P2', 'Non-allowlisted route returns 403 even for unknown orvex_live_ key', invalidOnBlocked.status === 403, `status=${invalidOnBlocked.status}`);

    // Verify normal Cookie sessions still work on those 8 routes
    const cOps = await req(srv.baseUrl, '/api/operations/bundle', { cookie: ownerACookie });
    const cScans = await req(srv.baseUrl, '/api/scans', { cookie: ownerACookie });
    const cTargets = await req(srv.baseUrl, '/api/targets', { cookie: ownerACookie });
    const cQuota = await req(srv.baseUrl, '/api/assistant/quota', { cookie: ownerACookie });
    const cNotif = await req(srv.baseUrl, '/api/notifications/read-all', { method: 'POST', cookie: ownerACookie });
    const cScanNotif = await req(srv.baseUrl, '/api/notifications/scan', { method: 'POST', cookie: ownerACookie });
    const cSync = await req(srv.baseUrl, '/api/sync/push', { method: 'POST', cookie: ownerACookie, body: { ops: [] } });
    add(
      'P2-COOKIE-OK',
      'P2',
      'Normal Cookie sessions keep working on operational routes',
      cOps.status === 200 && cScans.status === 200 && cTargets.status === 200 && cQuota.status === 200 && cNotif.status === 200 && cScanNotif.status === 200 && cSync.status === 200,
      `ops=${cOps.status}, scans=${cScans.status}, targets=${cTargets.status}, quota=${cQuota.status}, readAll=${cNotif.status}, scan=${cScanNotif.status}, sync=${cSync.status}`,
    );

    // ==================== NON-REGRESSION CHECKS ====================
    const platCreate = await req(srv.baseUrl, '/api/integrations/apikeys', { method: 'POST', token: platTok, body: { name: 'evil' } });
    const aDocs = await req(srv.baseUrl, '/api/docs', { apiKey: keyARead });
    const aParties = await req(srv.baseUrl, '/api/parties', { apiKey: keyARead });
    const aInv = await req(srv.baseUrl, '/api/inventory/items', { apiKey: keyARead });
    const aStB = await req(srv.baseUrl, `/api/parties/${partyBId}/statement`, { apiKey: keyARead });
    const bStA = await req(srv.baseUrl, `/api/parties/${partyAId}/statement`, { apiKey: keyB });
    const aAcc = await req(srv.baseUrl, '/api/accounting/overview', { apiKey: keyARead });
    const accOk = await req(srv.baseUrl, '/api/accounting/overview', { apiKey: keyAAcc });

    // Disabled / deleted / legacy unbound key
    const tmpRes = await req(srv.baseUrl, '/api/integrations/apikeys', { method: 'POST', token: ownerATok, body: { name: 'tmp', roleScope: 'sales', scopes: 'read' } });
    const tmpKey = String(tmpRes.data.plainKeyOnce);
    const tmpId = String(tmpRes.data.id);
    await req(srv.baseUrl, `/api/integrations/apikeys/${tmpId}/toggle`, { method: 'PUT', token: ownerATok });
    const disRes = await req(srv.baseUrl, '/api/docs', { apiKey: tmpKey });
    await req(srv.baseUrl, `/api/integrations/apikeys/${tmpId}`, { method: 'DELETE', token: ownerATok });
    const delRes = await req(srv.baseUrl, '/api/docs', { apiKey: tmpKey });

    const rogueKey = `orvex_live_${crypto.randomBytes(18).toString('hex')}`;
    const rwDb = new Database(srv.dbPath);
    rwDb
      .prepare('INSERT INTO apikeys (id, tenant_id, name, key_prefix, key_hash, scopes, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
      .run('rogue-p15', tenantA, 'RogueP15', rogueKey.slice(0, 16), hashToken(rogueKey), 'read,write', new Date().toISOString());
    rwDb.close();
    const rogueRes = await req(srv.baseUrl, '/api/docs', { apiKey: rogueKey });

    const taRes = await req(srv.baseUrl, '/api/auth/test-accounts');
    const keysList = await req(srv.baseUrl, '/api/integrations/apikeys', { token: ownerATok });

    add(
      'NR-1',
      'NON_REGRESSION',
      'Owner scoped API keys work, mutual tenant isolation holds, sales blocked from accounting, platform blocked, revoked/legacy rejected, zero secret leaks',
      platCreate.status === 403 &&
        aDocs.status === 200 &&
        aParties.status === 200 &&
        !aParties.text.includes('P15_SECRET_B') &&
        aInv.status === 200 &&
        aStB.status === 404 &&
        bStA.status === 404 &&
        aAcc.status === 403 &&
        accOk.status === 200 &&
        disRes.status === 401 &&
        delRes.status === 401 &&
        rogueRes.status === 401 &&
        !taRes.text.includes('"password"') &&
        !keysList.text.includes('key_hash') &&
        !keysList.text.includes(keyARead),
      `platCreate=${platCreate.status}, aDocs=${aDocs.status}, aStB=${aStB.status}, bStA=${bStA.status}, salesAcc=${aAcc.status}, accRead=${accOk.status}, dis=${disRes.status}, del=${delRes.status}, rogue=${rogueRes.status}`,
    );

    const summary = {
      generatedAt: new Date().toISOString(),
      total: results.length,
      passed: results.filter((r) => r.passed).length,
      failed: results.filter((r) => !r.passed).length,
      results,
    };
    fs.writeFileSync(path.join(REPORT_DIR, '08-phase15-auth-hardening.json'), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
    if (summary.failed > 0) process.exitCode = 1;
  } finally {
    await srv.stop();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
