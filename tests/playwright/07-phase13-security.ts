import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { chromium, loginViaApiInPage, REPORT_DIR, startIsolatedServer } from './harness';

interface CheckRecord {
  id: number;
  name: string;
  passed: boolean;
  evidence: string;
}

async function reqJson(
  baseUrl: string,
  endpoint: string,
  opts: {
    method?: string;
    token?: string;
    apiKey?: string;
    cookie?: string;
    body?: unknown;
  } = {},
): Promise<{ status: number; data: Record<string, unknown>; setCookie: string | null; rawText: string }> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.apiKey) headers['X-API-Key'] = opts.apiKey;
  if (opts.cookie) {
    headers.Cookie = opts.cookie;
    headers['X-Requested-With'] = 'ORVEX';
  }
  const resp = await fetch(`${baseUrl}${endpoint}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const rawText = await resp.text();
  let data: Record<string, unknown> = {};
  try {
    data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
  } catch {
    data = { raw: rawText };
  }
  const setCookie = resp.headers.get('set-cookie');
  return { status: resp.status, data, setCookie, rawText };
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

async function run() {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const results: CheckRecord[] = [];
  const srvDemo = await startIsolatedServer({ demoMode: true });
  const srvProd = await startIsolatedServer({ demoMode: false });

  try {
    const record = (id: number, name: string, passed: boolean, evidence: string) => {
      results.push({ id, name, passed, evidence });
    };

    // Login demo users
    const platformLogin = await reqJson(srvDemo.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'platform@orvex.app', password: 'Platform@1234' },
    });
    assert.equal(platformLogin.status, 200);
    const platformToken = String(platformLogin.data.token);
    const platformCookie = String(platformLogin.setCookie || '').split(';')[0];

    const ownerLogin = await reqJson(srvDemo.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'owner@orvex.app', password: 'Owner@1234' },
    });
    assert.equal(ownerLogin.status, 200);
    const ownerToken = String(ownerLogin.data.token);
    const demoTenantId = String((ownerLogin.data.user as { tenantId: string }).tenantId);

    const salesLogin = await reqJson(srvDemo.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'sales@orvex.app', password: 'Sales@1234' },
    });
    assert.equal(salesLogin.status, 200);
    const salesToken = String(salesLogin.data.token);

    const accountantLogin = await reqJson(srvDemo.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'accountant@orvex.app', password: 'Account@1234' },
    });
    assert.equal(accountantLogin.status, 200);
    const accountantToken = String(accountantLogin.data.token);

    // Register Tenant B (non-demo real tenant)
    const regB = await reqJson(srvDemo.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'مالك شركة ب',
        email: `tenantb-${Date.now()}@orvex.test`,
        password: 'Password123!',
        companyName: 'شركة ب المعزولة',
        operationMode: 'solo',
      },
    });
    assert.equal(regB.status, 201);
    const ownerBToken = String(regB.data.token);
    const tenantBId = String((regB.data.user as { tenantId: string }).tenantId);

    // Create a party in Tenant B so we can test cross-tenant ID access
    const createPartyB = await reqJson(srvDemo.baseUrl, '/api/parties', {
      method: 'POST',
      token: ownerBToken,
      body: { type: 'customer', name: 'عميل سري للشركة ب', phone: '0599999999' },
    });
    assert.equal(createPartyB.status, 200);
    const partyBId = String(createPartyB.data.id || (createPartyB.data.party as { id?: string } | undefined)?.id || '');

    // Check 1: platform creating/listing/toggling/deleting API keys -> 403
    const pCreate = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', {
      method: 'POST',
      token: platformToken,
      body: { name: 'platform-evil', scopes: 'read', roleScope: 'sales' },
    });
    const pList = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', { token: platformToken });
    const pDocs = await reqJson(srvDemo.baseUrl, '/api/docs', { token: platformToken });
    const pAcc = await reqJson(srvDemo.baseUrl, '/api/accounting/overview', { token: platformToken });
    const pNotif = await reqJson(srvDemo.baseUrl, '/api/notifications/read-all', { method: 'POST', token: platformToken });
    record(
      1,
      'platform blocked from creating/listing API keys and financial routes',
      pCreate.status === 403 && pList.status === 403 && pDocs.status === 403 && pAcc.status === 403 && pNotif.status === 403,
      `POST /apikeys=${pCreate.status}, GET /apikeys=${pList.status}, GET /docs=${pDocs.status}, GET /accounting=${pAcc.status}, POST /notif=${pNotif.status}`,
    );

    // Create valid owner API keys for demo-co (sales read, sales write, inventory read, accounting_read)
    const badScope = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', {
      method: 'POST',
      token: ownerToken,
      body: { name: 'escalate', scopes: 'read,write', roleScope: 'platform' },
    });
    const badScopeOwner = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', {
      method: 'POST',
      token: ownerToken,
      body: { name: 'escalate2', scopes: 'read,write', roleScope: 'owner' },
    });

    const salesKeyCreate = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', {
      method: 'POST',
      token: ownerToken,
      body: { name: 'ERP Sales Read', scopes: 'read', roleScope: 'sales' },
    });
    assert.equal(salesKeyCreate.status, 200);
    const salesKeyId = String(salesKeyCreate.data.id);
    const salesPlainKey = String(salesKeyCreate.data.plainKeyOnce);

    const accReadKeyCreate = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', {
      method: 'POST',
      token: ownerToken,
      body: { name: 'BI Accounting Read', scopes: 'read,write', roleScope: 'accounting_read' },
    });
    assert.equal(accReadKeyCreate.status, 200);
    const accReadKeyId = String(accReadKeyCreate.data.id);
    const accReadPlainKey = String(accReadKeyCreate.data.plainKeyOnce);
    const accReadScopes = String(accReadKeyCreate.data.scopes);

    // Check 2: platform session using a tenant API key -> 403 (dual-auth rejected) AND API key blocked on /api/platform/*
    const pWithXKey = await reqJson(srvDemo.baseUrl, '/api/docs', { cookie: platformCookie, apiKey: salesPlainKey });
    const pWithBearerKey = await reqJson(srvDemo.baseUrl, '/api/docs', {
      cookie: platformCookie,
      token: salesPlainKey,
    });
    const keyOnPlatformTenants = await reqJson(srvDemo.baseUrl, '/api/platform/tenants', { apiKey: salesPlainKey });
    const keyOnQa = await reqJson(srvDemo.baseUrl, '/api/qa/run', { method: 'POST', apiKey: salesPlainKey });
    const keyOnApiKeys = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', { apiKey: salesPlainKey });
    const keyCreateApiKey = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', {
      method: 'POST',
      apiKey: salesPlainKey,
      body: { name: 'self-mint', scopes: 'read', roleScope: 'sales' },
    });
    record(
      2,
      'platform cannot use tenant API key and API key cannot access platform/apikey admin routes',
      pWithXKey.status === 403 &&
        pWithBearerKey.status === 403 &&
        keyOnPlatformTenants.status === 403 &&
        keyOnQa.status === 403 &&
        keyOnApiKeys.status === 403 &&
        keyCreateApiKey.status === 403 &&
        badScope.status === 400 &&
        badScopeOwner.status === 400,
      `platform+x-api-key=${pWithXKey.status}, platform+bearerKey=${pWithBearerKey.status}, key->platform/tenants=${keyOnPlatformTenants.status}, key->qa=${keyOnQa.status}, key->GET/POST apikeys=${keyOnApiKeys.status}/${keyCreateApiKey.status}, invalidScopes=${badScope.status}/${badScopeOwner.status}`,
    );

    // Check 3: Tenant A key accessing Tenant B data -> isolated (no Tenant B data leaked, mutations rejected 403/404)
    const keyADocs = await reqJson(srvDemo.baseUrl, '/api/docs', { apiKey: salesPlainKey });
    const keyAParties = await reqJson(srvDemo.baseUrl, '/api/parties', { apiKey: salesPlainKey });
    const keyATargetBParty = partyBId
      ? await reqJson(srvDemo.baseUrl, `/api/parties/${partyBId}`, { apiKey: salesPlainKey })
      : { status: 404, rawText: '' };
    const tenantBKeyOnA = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', {
      method: 'DELETE',
      token: ownerBToken,
      body: undefined,
    });
    const deleteAKeyFromB = await reqJson(srvDemo.baseUrl, `/api/integrations/apikeys/${salesKeyId}`, {
      method: 'DELETE',
      token: ownerBToken,
    });
    const toggleAKeyFromB = await reqJson(srvDemo.baseUrl, `/api/integrations/apikeys/${salesKeyId}/toggle`, {
      method: 'PUT',
      token: ownerBToken,
    });
    const leakedB = keyAParties.rawText.includes('عميل سري للشركة ب') || keyADocs.rawText.includes(tenantBId);
    record(
      3,
      'Tenant A API key isolated from Tenant B & Tenant B cannot toggle/delete Tenant A key',
      !leakedB &&
        (keyATargetBParty.status === 403 || keyATargetBParty.status === 404) &&
        deleteAKeyFromB.status === 404 &&
        toggleAKeyFromB.status === 404,
      `leakedB=${leakedB}, targetBParty=${keyATargetBParty.status}, deleteFromB=${deleteAKeyFromB.status}, toggleFromB=${toggleAKeyFromB.status}, tenantBListGuard=${tenantBKeyOnA.status}`,
    );

    // Check 4: sales API key blocked on accounting, backup, settings, HR, and write mutations
    const salesAccOverview = await reqJson(srvDemo.baseUrl, '/api/accounting/overview', { apiKey: salesPlainKey });
    const salesAccAccount = await reqJson(srvDemo.baseUrl, '/api/accounting/accounts', {
      method: 'POST',
      apiKey: salesPlainKey,
      body: { code: '9999', name: 'Evil', type: 'asset' },
    });
    const salesCustody = await reqJson(srvDemo.baseUrl, '/api/custody/summary', { apiKey: salesPlainKey });
    const salesBackup = await reqJson(srvDemo.baseUrl, '/api/backup/export', { apiKey: salesPlainKey });
    const salesSettingsPut = await reqJson(srvDemo.baseUrl, '/api/settings', {
      method: 'PUT',
      apiKey: salesPlainKey,
      body: { companyName: 'Hacked' },
    });
    const salesDocsPost = await reqJson(srvDemo.baseUrl, '/api/docs/post', {
      method: 'POST',
      apiKey: salesPlainKey,
      body: { type: 'sale' },
    });
    const salesHrUser = await reqJson(srvDemo.baseUrl, '/api/hr/users', {
      method: 'POST',
      apiKey: salesPlainKey,
      body: { name: 'evil' },
    });
    const salesApprovals = await reqJson(srvDemo.baseUrl, '/api/approvals', { apiKey: salesPlainKey });
    const salesReportsAging = await reqJson(srvDemo.baseUrl, '/api/reports/aging', { apiKey: salesPlainKey });
    record(
      4,
      'sales API key blocked from accounting, custody, approvals, aging, backup, settings, HR, and writes',
      salesAccOverview.status === 403 &&
        salesAccAccount.status === 403 &&
        salesCustody.status === 403 &&
        salesApprovals.status === 403 &&
        salesReportsAging.status === 403 &&
        salesBackup.status === 403 &&
        salesSettingsPut.status === 403 &&
        salesDocsPost.status === 403 &&
        salesHrUser.status === 403,
      `accounting/overview=${salesAccOverview.status}, accounting/accounts=${salesAccAccount.status}, custody=${salesCustody.status}, approvals=${salesApprovals.status}, aging=${salesReportsAging.status}, backup=${salesBackup.status}, settings=${salesSettingsPut.status}, docs/post=${salesDocsPost.status}, hr/users=${salesHrUser.status}`,
    );

    // Check 5: Disabled API key -> rejected immediately (401)
    const disableRes = await reqJson(srvDemo.baseUrl, `/api/integrations/apikeys/${salesKeyId}/toggle`, {
      method: 'PUT',
      token: ownerToken,
    });
    const afterDisableDocs = await reqJson(srvDemo.baseUrl, '/api/docs', { apiKey: salesPlainKey });
    const afterDisableParties = await reqJson(srvDemo.baseUrl, '/api/parties', { apiKey: salesPlainKey });
    const reenableRes = await reqJson(srvDemo.baseUrl, `/api/integrations/apikeys/${salesKeyId}/toggle`, {
      method: 'PUT',
      token: ownerToken,
    });
    record(
      5,
      'Disabled API key rejected immediately across API routes',
      disableRes.status === 200 &&
        disableRes.data.active === 0 &&
        afterDisableDocs.status === 401 &&
        afterDisableParties.status === 401 &&
        reenableRes.status === 200,
      `toggleOff=${disableRes.status}(active=${disableRes.data.active}), docs=${afterDisableDocs.status}, parties=${afterDisableParties.status}`,
    );

    // Check 6: Deleted API key -> rejected immediately (401) & metadata deleted from kv
    const deleteRes = await reqJson(srvDemo.baseUrl, `/api/integrations/apikeys/${salesKeyId}`, {
      method: 'DELETE',
      token: ownerToken,
    });
    const afterDeleteDocs = await reqJson(srvDemo.baseUrl, '/api/docs', { apiKey: salesPlainKey });
    const checkDb = new Database(srvDemo.dbPath, { readonly: true });
    const kvLeft = checkDb.prepare('SELECT id FROM kv WHERE id = ?').get(`apikey_meta:${salesKeyId}`);
    checkDb.close();
    record(
      6,
      'Deleted API key rejected immediately and kv metadata purged',
      deleteRes.status === 200 && afterDeleteDocs.status === 401 && !kvLeft,
      `delete=${deleteRes.status}, docs=${afterDeleteDocs.status}, kvMetaRemaining=${Boolean(kvLeft)}`,
    );

    // Check 7: Normal users (sales, accountant) blocked from creating/listing API keys -> 403
    const sCreate = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', {
      method: 'POST',
      token: salesToken,
      body: { name: 'sales-evil', scopes: 'read', roleScope: 'sales' },
    });
    const aCreate = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', {
      method: 'POST',
      token: accountantToken,
      body: { name: 'acc-evil', scopes: 'read', roleScope: 'accounting_read' },
    });
    const sList = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', { token: salesToken });
    const aList = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', { token: accountantToken });
    record(
      7,
      'Non-owner workers (sales, accountant) blocked from managing API keys',
      sCreate.status === 403 && aCreate.status === 403 && sList.status === 403 && aList.status === 403,
      `sales POST/GET=${sCreate.status}/${sList.status}, accountant POST/GET=${aCreate.status}/${aList.status}`,
    );

    // Check 8: Owner creates scoped key within their tenant -> works strictly within granted scope; no key_hash/secret exposed in list
    const accKeyOverview = await reqJson(srvDemo.baseUrl, '/api/accounting/overview', { apiKey: accReadPlainKey });
    const accKeyWrite = await reqJson(srvDemo.baseUrl, '/api/accounting/accounts', {
      method: 'POST',
      apiKey: accReadPlainKey,
      body: { code: '9998', name: 'ReadOnlyTest', type: 'asset' },
    });
    const ownerKeysList = await reqJson(srvDemo.baseUrl, '/api/integrations/apikeys', { token: ownerToken });
    const listRaw = ownerKeysList.rawText;
    const ownerKeyListed = (ownerKeysList.data.apikeys as Array<Record<string, unknown>>).find((k) => k.id === accReadKeyId);

    // Legacy rogue key without apikey_meta in kv (simulating pre-Phase-13 leaked platform key) MUST fail closed!
    const rogueKey = `orvex_live_${crypto.randomBytes(18).toString('hex')}`;
    const rwDb = new Database(srvDemo.dbPath);
    rwDb
      .prepare('INSERT INTO apikeys (id, tenant_id, name, key_prefix, key_hash, scopes, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
      .run('rogue-pre-p13', demoTenantId, 'Rogue Pre-P13', rogueKey.slice(0, 16), hashToken(rogueKey), 'read,write', new Date().toISOString());
    rwDb.close();
    const rogueAttempt = await reqJson(srvDemo.baseUrl, '/api/docs', { apiKey: rogueKey });

    record(
      8,
      'Owner accounting_read key works read-only, forces read scope, hides secrets, and legacy unbound keys fail closed',
      accReadScopes === 'read' &&
        accKeyOverview.status === 200 &&
        accKeyWrite.status === 403 &&
        ownerKeyListed !== undefined &&
        !listRaw.includes('key_hash') &&
        !listRaw.includes(accReadPlainKey) &&
        rogueAttempt.status === 401,
      `forcedScope=${accReadScopes}, accounting/overview=${accKeyOverview.status}, accounting/write=${accKeyWrite.status}, secretOrHashLeaked=${listRaw.includes('key_hash') || listRaw.includes(accReadPlainKey)}, rogueKey=${rogueAttempt.status}`,
    );

    // Check 9: ORV-140 /api/auth/test-accounts contains NO password in demoMode=true and returns 403 in demoMode=false
    const taDemo = await reqJson(srvDemo.baseUrl, '/api/auth/test-accounts');
    const taProd = await reqJson(srvProd.baseUrl, '/api/auth/test-accounts');
    const prodDemoLogin = await reqJson(srvProd.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'owner@orvex.app', password: 'Owner@1234' },
    });
    const prodDemoSwitch = await reqJson(srvProd.baseUrl, '/api/auth/demo-switch', {
      method: 'POST',
      body: { roleKey: 'owner' },
    });
    const demoAccounts = (taDemo.data.accounts || []) as Array<Record<string, unknown>>;
    const hasPasswordField = demoAccounts.some((a) => 'password' in a) || taDemo.rawText.includes('Owner@1234') || taDemo.rawText.includes('Platform@1234');
    const hasPlatform = demoAccounts.some((a) => a.roleKey === 'platform') || taDemo.rawText.includes('platform@orvex.app');
    const hasArabicLabels = demoAccounts.length === 5 && demoAccounts.every((a) => typeof a.labelAr === 'string' && String(a.labelAr).length > 2);

    // Verify ORV-140 browser rendering in demoMode=true
    const browser = await chromium.launch({ headless: true });
    let uiOk = false;
    let uiDetail = '';
    try {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-SA' });
      const page = await ctx.newPage();
      await loginViaApiInPage(page, srvDemo.baseUrl, 'platform@orvex.app', 'Platform@1234');
      await page.goto(`${srvDemo.baseUrl}/#ORV-140`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="developer-test-accounts-view"]', { timeout: 10_000 });
      await page.waitForTimeout(300);
      const txt140 = await page.locator('[data-testid="developer-test-accounts-view"]').innerText();
      uiOk =
        txt140.includes('مدير المنشأة') &&
        txt140.includes('موظف المبيعات') &&
        !txt140.includes('platform@orvex.app') &&
        !txt140.includes('Owner@1234');
      uiDetail = `hasOwnerAr=${txt140.includes('مدير المنشأة')}, hasSalesAr=${txt140.includes('موظف المبيعات')}, leakedPlatform=${txt140.includes('platform@orvex.app')}`;
    } finally {
      await browser.close();
    }

    record(
      9,
      'ORV-140 zero password leak in demoMode=true & disabled in demoMode=false',
      taDemo.status === 200 &&
        !hasPasswordField &&
        !hasPlatform &&
        hasArabicLabels &&
        taProd.status === 403 &&
        prodDemoLogin.status === 401 &&
        prodDemoSwitch.status === 403 &&
        uiOk,
      `demoStatus=${taDemo.status}, hasPassword=${hasPasswordField}, hasPlatform=${hasPlatform}, hasArabic=${hasArabicLabels}, prodTestAcc=${taProd.status}, prodDemoLogin=${prodDemoLogin.status}, prodDemoSwitch=${prodDemoSwitch.status}, ui(${uiDetail})`,
    );

    // Check 10: SQLite integrity_check on isolated test DBs
    const demoDb = new Database(srvDemo.dbPath, { readonly: true });
    const demoIntegrity = demoDb.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    const demoFk = demoDb.prepare('PRAGMA foreign_key_check').all();
    demoDb.close();

    const prodDb = new Database(srvProd.dbPath, { readonly: true });
    const prodIntegrity = prodDb.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    prodDb.close();

    record(
      10,
      'Isolated test SQLite databases pass integrity_check & foreign_key_check',
      demoIntegrity.integrity_check === 'ok' && demoFk.length === 0 && prodIntegrity.integrity_check === 'ok',
      `demoIntegrity=${demoIntegrity.integrity_check}, demoFk=${demoFk.length}, prodIntegrity=${prodIntegrity.integrity_check}`,
    );

    const summary = {
      generatedAt: new Date().toISOString(),
      total: results.length,
      passed: results.filter((r) => r.passed).length,
      failed: results.filter((r) => !r.passed).length,
      results,
    };
    fs.writeFileSync(path.join(REPORT_DIR, '07-phase13-security.json'), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
    if (summary.failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await srvDemo.stop();
    await srvProd.stop();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
