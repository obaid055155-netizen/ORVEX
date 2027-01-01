import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { chromium, ensureReportDirs, loginViaApiInPage, REPORT_DIR, startIsolatedServer } from './harness.js';

const require = createRequire(path.resolve(process.cwd(), 'package.json'));
const Database = require('better-sqlite3') as typeof import('better-sqlite3');

interface RbacCheck {
  name: string;
  ok: boolean;
  detail: string;
}

const DEMO_USERS: Array<{ role: string; email: string; pass: string }> = [
  { role: 'owner', email: 'owner@orvex.app', pass: 'Owner@1234' },
  { role: 'supervisor', email: 'supervisor@orvex.app', pass: 'Super@1234' },
  { role: 'accountant', email: 'accountant@orvex.app', pass: 'Account@1234' },
  { role: 'sales', email: 'sales@orvex.app', pass: 'Sales@1234' },
  { role: 'stock', email: 'stock@orvex.app', pass: 'Stock@1234' },
  { role: 'platform', email: 'platform@orvex.app', pass: 'Platform@1234' },
];

async function run() {
  ensureReportDirs();
  const server = await startIsolatedServer({ demoMode: true });
  const browser = await chromium.launch({ headless: true });
  const checks: RbacCheck[] = [];

  try {
    const tokens: Record<string, string> = {};
    for (const u of DEMO_USERS) {
      const r = await fetch(`${server.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: u.email, password: u.pass }),
      });
      const j = (await r.json()) as { token?: string };
      if (!r.ok || !j.token) throw new Error(`Login failed for ${u.role}`);
      tokens[u.role] = j.token;
    }

    const callApi = async (token: string, endpoint: string, method = 'GET', body?: unknown) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${server.baseUrl}${endpoint}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };

    // 1. UI RBAC check across the 6 roles
    for (const u of DEMO_USERS) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-SA' });
      const page = await context.newPage();
      await loginViaApiInPage(page, server.baseUrl, u.email, u.pass);

      // Test ORV-110 (owner-only settings) & ORV-138 (platform-only) & ORV-087 (accounting)
      await page.evaluate(() => { window.location.hash = '#ORV-110'; });
      await page.waitForTimeout(200);
      const txt110 = await page.locator('body').innerText();
      const blocked110 = txt110.includes('غير مصرح');

      await page.evaluate(() => { window.location.hash = '#ORV-138'; });
      await page.waitForTimeout(200);
      const txt138 = await page.locator('body').innerText();
      const blocked138 = txt138.includes('غير مصرح');

      const expect110Blocked = u.role !== 'owner';
      const expect138Blocked = u.role !== 'platform';
      checks.push({
        name: `UI RBAC للدور ${u.role}`,
        ok: blocked110 === expect110Blocked && blocked138 === expect138Blocked,
        detail: `ORV-110_blocked=${blocked110} (exp ${expect110Blocked}), ORV-138_blocked=${blocked138} (exp ${expect138Blocked})`,
      });
      await context.close();
    }

    // 2. Direct API RBAC enforcement (not relying on hidden UI buttons)
    {
      const salesSettings = await callApi(tokens.sales, '/api/settings', 'PUT', { name: 'Hacked' });
      const stockSettings = await callApi(tokens.stock, '/api/settings', 'PUT', { name: 'Hacked' });
      const accAddUser = await callApi(tokens.accountant, '/api/hr/users', 'POST', { name: 'X', email: 'x@x.com', password: 'Password@1', roleKey: 'owner' });
      const salesAcc = await callApi(tokens.sales, '/api/accounting/overview');
      const stockBackup = await callApi(tokens.stock, '/api/backup/export');
      const supBackup = await callApi(tokens.supervisor, '/api/backup/export');
      checks.push({
        name: 'رفض العمليات غير المصرح بها على الخادم مباشرة (403)',
        ok:
          salesSettings.status === 403 &&
          stockSettings.status === 403 &&
          accAddUser.status === 403 &&
          salesAcc.status === 403 &&
          stockBackup.status === 403 &&
          supBackup.status === 403,
        detail: `salesSet=${salesSettings.status}, stockSet=${stockSettings.status}, accUser=${accAddUser.status}, salesAcc=${salesAcc.status}, stockBkp=${stockBackup.status}, supBkp=${supBackup.status}`,
      });
    }

    // 3. Platform Admin isolated from ALL tenant financial data
    {
      const pDash = await callApi(tokens.platform, '/api/dashboard');
      const pMetrics = (pDash.data as any)?.metrics || {};
      const hasNoTenantFinData =
        pDash.status === 200 &&
        (pDash.data as any)?.roleKey === 'platform' &&
        pMetrics.salesTotal === undefined &&
        pMetrics.netProfit === undefined &&
        pMetrics.receivablesTotal === undefined;
      const pDocs = await callApi(tokens.platform, '/api/docs');
      const pParties = await callApi(tokens.platform, '/api/parties');
      const pAcc = await callApi(tokens.platform, '/api/accounting/overview');
      const pBkp = await callApi(tokens.platform, '/api/backup/export');
      const pTenants = await callApi(tokens.platform, '/api/platform/tenants');
      checks.push({
        name: 'عزل مسؤول المنصة عن البيانات المالية للمنشآت (403)',
        ok:
          hasNoTenantFinData &&
          pDocs.status === 403 &&
          pParties.status === 403 &&
          pAcc.status === 403 &&
          pBkp.status === 403 &&
          pTenants.status === 200,
        detail: `dash=${pDash.status}(noFin=${hasNoTenantFinData}), docs=${pDocs.status}, parties=${pParties.status}, acc=${pAcc.status}, bkp=${pBkp.status}, tenants=${pTenants.status}`,
      });
    }

    // 4. Multi-tenant data isolation (register Tenant B and verify zero cross-tenant access)
    {
      const regB = await callApi('', '/api/auth/register', 'POST', {
        name: 'منشأة باء المعزولة',
        email: 'tenant-b@orvex-test.local',
        phone: '0552223344',
        password: 'TenantB@1234',
        activityTemplate: 'retail',
        country: 'SA',
        currency: 'SAR',
        taxEnabled: true,
        taxRate: 15,
        openingCash: 1000,
      });
      const tokenB = String((regB.data as any).token || '');
      const createPartyB = await callApi(tokenB, '/api/parties', 'POST', { name: 'عميل منشأة باء السري', type: 'customer' });
      const partyBId = String((createPartyB.data as any)?.party?.id || '');

      const ownerSeesPartyB = await callApi(tokens.owner, '/api/parties');
      const leakedInList = JSON.stringify(ownerSeesPartyB.data).includes('عميل منشأة باء السري');
      const ownerReadsBStatement = partyBId ? await callApi(tokens.owner, `/api/parties/${partyBId}/statement`) : { status: 0, data: {} };
      checks.push({
        name: 'عزل بيانات المنشآت عن بعضها على مستوى الاستعلام والوصول المباشر',
        ok: (regB.status === 200 || regB.status === 201) && Boolean(partyBId) && !leakedInList && ownerReadsBStatement.status >= 400,
        detail: `regB=${regB.status}, createPartyB=${createPartyB.status}, partyBId=${partyBId}, leakedInList=${leakedInList}, crossTenantStatement=${ownerReadsBStatement.status}`,
      });
    }

    // 5. Disabled user immediate rejection
    {
      const db = new Database(server.dbPath, { readonly: true });
      const salesRow = db.prepare("SELECT id FROM users WHERE lower(email) = 'sales@orvex.app'").get() as { id: string };
      db.close();
      const disableRes = await callApi(tokens.owner, `/api/hr/users/${salesRow.id}/toggle`, 'PUT', { active: false });
      const afterDisableMe = await callApi(tokens.sales, '/api/auth/me');
      const afterDisablePost = await callApi(tokens.sales, '/api/tasks', 'POST', { title: 'blocked', date: '2026-12-29' });
      checks.push({
        name: 'رفض جلسة المستخدم فوراً عند تعطيله',
        ok: disableRes.status === 200 && !(afterDisableMe.data as any)?.user && (afterDisablePost.status === 401 || afterDisablePost.status === 403),
        detail: `toggle=${disableRes.status}, meUser=${String((afterDisableMe.data as any)?.user)}, postWhileDisabled=${afterDisablePost.status}`,
      });
    }

    // 6. IndexedDB cache/outbox isolation on logout / user switch
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-SA' });
      const page = await context.newPage();
      await loginViaApiInPage(page, server.baseUrl, 'owner@orvex.app', 'Owner@1234');
      await page.waitForTimeout(300);

      // Seed an outbox entry owned by owner, then check listOutbox filtering logic in browser via IndexedDB
      const isoOk = await page.evaluate(async () => {
        const openReq = indexedDB.open('orvex_offline_v1', 1);
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          openReq.onupgradeneeded = () => {
            const d = openReq.result;
            if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'id' });
            if (!d.objectStoreNames.contains('cache')) d.createObjectStore('cache', { keyPath: 'key' });
          };
          openReq.onsuccess = () => resolve(openReq.result);
          openReq.onerror = () => reject(openReq.error);
        });
        await new Promise<void>((res, rej) => {
          const tx = db.transaction('outbox', 'readwrite');
          tx.objectStore('outbox').put({
            id: 'op-owner-secret',
            endpoint: '/api/tasks',
            payload: { title: 'Owner Secret Task', date: '2026-12-29' },
            tenantId: 'demo-co',
            userId: 'owner-user-id',
            status: 'pending',
            createdAt: new Date().toISOString(),
          });
          tx.oncomplete = () => res();
          tx.onerror = () => rej(tx.error);
        });
        return true;
      });

      // Switch session to accountant in same browser context & open ORV-119 (sync queue)
      await loginViaApiInPage(page, server.baseUrl, 'accountant@orvex.app', 'Account@1234');
      await page.evaluate(() => { window.location.hash = '#ORV-119'; });
      await page.waitForTimeout(300);
      const syncUiText = await page.locator('body').innerText();
      const isolatedInUi = !syncUiText.includes('Owner Secret Task') && !syncUiText.includes('op-owner-secret');

      checks.push({
        name: 'عزل IndexedDB وطابور المزامنة بين المستخدمين',
        ok: isoOk && isolatedInUi,
        detail: `isolatedInSyncUI=${isolatedInUi}`,
      });
      await context.close();
    }

    fs.writeFileSync(path.join(REPORT_DIR, 'phase8-rbac-isolation.json'), JSON.stringify({ checks }, null, 2), 'utf8');
    console.log(JSON.stringify({ passed: checks.filter((c) => c.ok).length, total: checks.length, checks }, null, 2));
  } finally {
    await browser.close();
    await server.stop();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
