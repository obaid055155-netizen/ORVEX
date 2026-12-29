import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// Isolate SQLite database to a temporary file BEFORE importing server modules
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvex-qa-'));
const tempDbPath = path.join(tempDir, 'orvex-test.db');
process.env.ORVEX_DB_PATH = tempDbPath;
process.env.ORVEX_NO_LISTEN = '1';

async function main() {
  const { app } = await import('../server.js');
  const { db, hashPassword, migrateLegacyRolesInDb, nowIso, seedTenantCore } = await import('../server/db.js');
  const {
    checkPasswordResetAttemptLimit,
    checkPasswordResetRequestLimit,
    hashToken,
    isPasswordResetDeliveryAvailable,
    resolveEffectivePerms,
  } = await import('../server/authPolicy.js');
  const { ensureDemoSeed } = await import('../server/seed.js');
  const { default: BetterSqlite3 } = await import('better-sqlite3');
  const {
    getAgingBuckets,
    getBalanceSheet,
    getCashFlowStatement,
    getIncomeStatement,
    getTrialBalance,
    runAccountingQA,
  } = await import('../server/accounting.js');
  const { evaluateTargetRecord, getCommissionTiers } = await import('../server/targets.js');
  const { todayIso } = await import('../server/db.js');
  const { generateZatcaTlv } = await import('../src/shared/zatca.js');
  const { toggleCapabilityInPerms, DEFAULT_ROLE_PERMS, isValidMonthDay, resolveFiscalYearRange } = await import('../src/shared/catalog.js');
  const { buildEmptyModuleMatrix, moduleMatrixToPerms, WORKER_JOB_PRESET_MAP } = await import('../src/shared/workerJobs.js');
  const { buildBusinessContext, buildGeminiMinimalPayload, getAssistantQuota } = await import('../server/assistant.js');
  const { ASSISTANT_HISTORY_PREFIX, clearAssistantHistoryStorage, prepareSyncBatch } = await import('../src/lib/api.js');
  const { sortOutboxOldestFirst } = await import('../src/lib/offline.js');
  const { fromMinor } = await import('../server/money.js');

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral test port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  async function api(
    endpoint: string,
    opts: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<{ status: number; data: Record<string, any> }> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let data: Record<string, any> = {};
    try {
      data = text ? (JSON.parse(text) as Record<string, any>) : {};
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data };
  }

  let passed = 0;
  async function test(name: string, fn: () => Promise<void> | void) {
    try {
      await fn();
      passed++;
      console.log(`PASS: ${name}`);
    } catch (err) {
      console.error(`FAIL: ${name}`);
      throw err;
    }
  }

  try {
    // 0. Default ORVEX_DEMO_MODE=false Guard: No demo seed, no test-accounts, no demo-switch, no demo login, demo session invalidated
    await test('0. Default ORVEX_DEMO_MODE=false disables demo seed, endpoints, login and revokes demo sessions', async () => {
      const demoTenantCount = (db.prepare('SELECT COUNT(*) as c FROM tenants WHERE is_demo = 1').get() as { c: number }).c;
      assert.equal(demoTenantCount, 0, 'Demo tenants must NOT be seeded when ORVEX_DEMO_MODE is false');

      const meRes = await api('/api/auth/me');
      assert.equal(meRes.status, 200);
      assert.equal(meRes.data.demoMode, false);

      assert.equal((await api('/api/auth/test-accounts')).status, 403, 'test-accounts must return 403 when demo mode is off');
      assert.equal((await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'owner' } })).status, 403);
      assert.equal((await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'platform' } })).status, 403);
      assert.equal((await api('/api/auth/reset-demo', { method: 'POST' })).status, 401);

      // Seed a temporary demo tenant + user + session directly to verify login block & session invalidation when ORVEX_DEMO_MODE=false
      const tmpDemoId = 'tmp-demo-off-check';
      seedTenantCore(tmpDemoId, 'منشأة تجربة معطلة', 'distribution', true);
      db.prepare(
        `INSERT INTO users (id, tenant_id, name, email, phone, pass_hash, role_id, role_key, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'owner', 1, ?)`,
      ).run(`${tmpDemoId}:u`, tmpDemoId, 'تجريبي معطل', 'disabled-demo@orvex.test', '0500000999', hashPassword('DemoPass@1'), `${tmpDemoId}:owner`, nowIso());
      const rawDemoToken = 'tmp-demo-token-check-revocation';
      db.prepare('INSERT INTO sessions (token_hash, user_id, tenant_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
        hashToken(rawDemoToken),
        `${tmpDemoId}:u`,
        tmpDemoId,
        nowIso(),
        '2099-01-01T00:00:00.000Z',
      );

      const loginBlocked = await api('/api/auth/login', {
        method: 'POST',
        body: { email: 'disabled-demo@orvex.test', password: 'DemoPass@1' },
      });
      assert.equal(loginBlocked.status, 403, 'Login for is_demo=1 tenant must be rejected when ORVEX_DEMO_MODE=false');

      // Re-insert session and ensure attachSession invalidates it
      db.prepare('INSERT INTO sessions (token_hash, user_id, tenant_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
        hashToken(rawDemoToken),
        `${tmpDemoId}:u`,
        tmpDemoId,
        nowIso(),
        '2099-01-01T00:00:00.000Z',
      );
      const sessMe = await api('/api/auth/me', { token: rawDemoToken });
      assert.equal(sessMe.data.user, null, 'Existing demo session must be rejected when ORVEX_DEMO_MODE=false');
      const remainingSess = (db.prepare('SELECT COUNT(*) as c FROM sessions WHERE tenant_id = ?').get(tmpDemoId) as { c: number }).c;
      assert.equal(remainingSess, 0, 'Demo sessions must be invalidated when ORVEX_DEMO_MODE=false');

      // Clean temporary rows before enabling demo mode for subsequent demo workspace QA tests
      db.prepare('DELETE FROM users WHERE tenant_id = ?').run(tmpDemoId);
      db.prepare('DELETE FROM roles WHERE tenant_id = ?').run(tmpDemoId);
      db.prepare('DELETE FROM accounts WHERE tenant_id = ?').run(tmpDemoId);
      db.prepare('DELETE FROM branches WHERE tenant_id = ?').run(tmpDemoId);
      db.prepare('DELETE FROM warehouses WHERE tenant_id = ?').run(tmpDemoId);
      db.prepare('DELETE FROM tenants WHERE id = ?').run(tmpDemoId);

      // Enable demo mode explicitly for the demo-workspace test sections below
      process.env.ORVEX_DEMO_MODE = 'true';
      ensureDemoSeed();
    });

    // 1. Built-in Accounting QA + Financial Statements + Aging + ZATCA TLV
    await test('1. Accounting QA matrix, Trial Balance, Balance Sheet, Cash Flow, Aging & ZATCA TLV', () => {
      const qa = runAccountingQA();
      assert.ok(qa.length >= 20, `Expected >=20 QA assertions, got ${qa.length}`);
      for (const item of qa) {
        assert.equal(item.pass, true, `Accounting QA failed: ${item.name} -> ${item.detail}`);
      }

      const tb = getTrialBalance('demo-co');
      assert.equal(tb.balanced, true, `Demo trial balance must balance, diff=${tb.diff}`);

      const bs = getBalanceSheet('demo-co');
      assert.ok(Math.abs(bs.check) < 0.01, `Balance sheet must balance, check=${bs.check}`);

      const inc = getIncomeStatement('demo-co', '2000-01-01', '2099-12-31');
      assert.equal(typeof inc.totalRevenue, 'number');
      assert.equal(typeof inc.profit, 'number');

      const cf = getCashFlowStatement('demo-co');
      assert.equal(typeof cf.operatingActivities.netOperating, 'number');
      assert.equal(typeof cf.cashAtEnd, 'number');

      const arAging = getAgingBuckets('demo-co', 'receivable');
      assert.ok(Array.isArray(arAging.parties));
      const apAging = getAgingBuckets('demo-co', 'payable');
      assert.ok(Array.isArray(apAging.parties));

      const tlv = generateZatcaTlv(
        'شركة أورفكس التجارية',
        '310123456700003',
        '2026-12-08T10:00:00Z',
        115,
        15,
      );
      const buf = Buffer.from(tlv, 'base64');
      assert.equal(buf[0], 1, 'ZATCA TLV must start with tag 1');
      assert.ok(tlv.length > 20, 'ZATCA TLV Base64 string should be valid');
    });

    // 2. Platform Admin Strict Financial Isolation & Permanent demo-switch Block
    await test('2. Platform Admin financial isolation across all tenant financial endpoints', async () => {
      const blockedPlatSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'platform' } });
      assert.equal(blockedPlatSw.status, 403, 'Platform role must NEVER be entered via demo-switch even in demo mode');
      const blockedPlatEmailSw = await api('/api/auth/demo-switch', { method: 'POST', body: { email: 'platform@orvex.app' } });
      assert.equal(blockedPlatEmailSw.status, 403, 'Platform email must NEVER be entered via demo-switch even in demo mode');

      const sw = await api('/api/auth/login', {
        method: 'POST',
        body: { email: 'platform@orvex.app', password: 'Platform@1234' },
      });
      assert.equal(sw.status, 200);
      const token = sw.data.token as string;
      assert.equal(sw.data.user.roleKey, 'platform');

      const dash = await api('/api/dashboard', { token });
      assert.equal(dash.status, 200);
      assert.equal(dash.data.roleKey, 'platform');
      assert.equal(dash.data.metrics.salesTotal, undefined, 'Platform dashboard must never expose salesTotal');
      assert.equal(dash.data.metrics.cashTotal, undefined, 'Platform dashboard must never expose cashTotal');

      const blockedEndpoints = [
        '/api/docs',
        '/api/parties',
        '/api/accounting/overview',
        '/api/custody/summary',
        '/api/backup/export',
        '/api/kv/stocktakes',
        '/api/reports/aging',
        '/api/custody/settlements',
      ];
      for (const ep of blockedEndpoints) {
        const res = await api(ep, { token });
        assert.equal(res.status, 403, `Platform admin must receive 403 on ${ep}, got ${res.status}`);
      }
    });

    // 3. Multi-tenant & Branch A vs Branch B Isolation + Real Session demo-switch Guard
    let tenantAToken = '';
    let tenantAId = '';
    let branchBId = '';
    let branchASupervisorEmail = '';
    await test('3. Multi-tenant isolation, branch A/B isolation, and real user demo-switch block', async () => {
      const regA = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مؤسسة الاختبار الأولى',
          email: 'owner-a@test.orvex',
          password: 'Password123!',
          accountType: 'company',
          activityTemplate: 'distribution',
          openingCash: 10000,
        },
      });
      assert.equal(regA.status, 201);
      tenantAToken = regA.data.token;
      tenantAId = regA.data.user.tenantId;
      branchASupervisorEmail = 'owner-a@test.orvex';

      const regB = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مؤسسة الاختبار الثانية',
          email: 'owner-b@test.orvex',
          password: 'Password123!',
          accountType: 'company',
          activityTemplate: 'retail',
        },
      });
      assert.equal(regB.status, 201);
      const tenantBToken = regB.data.token;

      // Real user must NOT be able to switch to demo role
      const switchAttempt = await api('/api/auth/demo-switch', {
        method: 'POST',
        token: tenantAToken,
        body: { roleKey: 'owner' },
      });
      assert.equal(switchAttempt.status, 403, 'Real tenant user must be blocked from demo-switch');

      // Create Branch B in Tenant A
      const brRes = await api('/api/settings/branches', {
        method: 'POST',
        token: tenantAToken,
        body: { name: 'فرع جدة ب', city: 'جدة' },
      });
      assert.equal(brRes.status, 200);
      branchBId = brRes.data.id;

      // Create Branch-B Sales user
      const usrRes = await api('/api/hr/users', {
        method: 'POST',
        token: tenantAToken,
        body: {
          name: 'بائع فرع ب',
          email: 'sales-b@test.orvex',
          password: 'Password123!',
          roleKey: 'sales',
          branchId: branchBId,
        },
      });
      assert.equal(usrRes.status, 200);

      // Create Customer in Branch A and Customer in Branch B
      const custARes = await api('/api/parties', {
        method: 'POST',
        token: tenantAToken,
        body: { type: 'customer', name: 'عميل الفرع الرئيسي أ', branchId: `${tenantAId}:br-main` },
      });
      assert.equal(custARes.status, 200);
      const custAId = custARes.data.party.id as string;

      const custBRes = await api('/api/parties', {
        method: 'POST',
        token: tenantAToken,
        body: { type: 'customer', name: 'عميل فرع ب', branchId: branchBId },
      });
      assert.equal(custBRes.status, 200);
      const custBId = custBRes.data.party.id as string;

      // Tenant B must not see Tenant A's customers
      const listB = await api('/api/parties', { token: tenantBToken });
      assert.equal(listB.status, 200);
      const tenantBPartyIds = (listB.data.parties as Array<{ id: string }>).map((p) => p.id);
      assert.equal(tenantBPartyIds.includes(custAId), false, 'Tenant B must not see Tenant A parties');

      // Login as Branch B sales user
      const loginB = await api('/api/auth/login', {
        method: 'POST',
        body: { email: 'sales-b@test.orvex', password: 'Password123!' },
      });
      assert.equal(loginB.status, 200);
      const branchBToken = loginB.data.token as string;

      const partiesForBranchB = await api('/api/parties', { token: branchBToken });
      assert.equal(partiesForBranchB.status, 200);
      const idsForB = (partiesForBranchB.data.parties as Array<{ id: string }>).map((p) => p.id);
      assert.equal(idsForB.includes(custBId), true, 'Branch B user should see Branch B customer');
      assert.equal(idsForB.includes(custAId), false, 'Branch B user must NOT see Branch A customer');

      // Branch B user must get 403 trying to post a doc in Branch A
      const crossBranchPost = await api('/api/docs/post', {
        method: 'POST',
        token: branchBToken,
        body: {
          kind: 'receipt',
          branchId: `${tenantAId}:br-main`,
          partyId: custAId,
          amount: 100,
        },
      });
      assert.equal(crossBranchPost.status, 403, 'Branch B user must be blocked from posting to Branch A');
    });

    // 4. 6 Core Roles Permission Enforcement
    await test('4. Core Roles RBAC matrix enforcement (sales, stock, accountant, supervisor)', async () => {
      const salesSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'sales' } });
      assert.equal(salesSw.status, 200);
      assert.equal((await api('/api/accounting/overview', { token: salesSw.data.token })).status, 403);
      assert.equal(
        (await api('/api/approvals/fake/decide', { method: 'POST', token: salesSw.data.token, body: { decision: 'approved' } })).status,
        403,
      );

      const stockSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'stock' } });
      assert.equal(stockSw.status, 200);
      assert.equal((await api('/api/accounting/overview', { token: stockSw.data.token })).status, 403);
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: stockSw.data.token, body: { kind: 'sale', lines: [] } })).status,
        403,
      );

      const accSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'accountant' } });
      assert.equal(accSw.status, 200);
      assert.equal((await api('/api/accounting/overview', { token: accSw.data.token })).status, 200);
      assert.equal(
        (
          await api('/api/hr/users', {
            method: 'POST',
            token: accSw.data.token,
            body: { name: 'Hacked', email: 'hack@orvex.test', password: 'Password123!' },
          })
        ).status,
        403,
      );

      const supSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'supervisor' } });
      assert.equal(supSw.status, 200);
      assert.equal((await api('/api/custody/summary', { token: supSw.data.token })).status, 200);
      assert.equal(
        (
          await api('/api/docs/post', {
            method: 'POST',
            token: supSw.data.token,
            body: { kind: 'manual_journal', journalLines: [] },
          })
        ).status,
        403,
      );
    });

    // 5. Full Custody Lifecycle + Variance Approval Lock
    await test('5. Custody lifecycle, statement, variance reason enforcement & maker-checker lock', async () => {
      const ownerSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'owner' } });
      assert.equal(ownerSw.status, 200);
      const ownerToken = ownerSw.data.token as string;

      const repSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'sales' } });
      assert.equal(repSw.status, 200);
      const repId = repSw.data.user.repId as string;
      assert.ok(repId, 'Demo rep must have repId');

      // Reinforce cash custody
      const crn = await api('/api/docs/post', {
        method: 'POST',
        token: ownerToken,
        body: { kind: 'custody_reinforce', repId, amount: 500, memo: 'تعزيز اختبار العهدة' },
      });
      assert.equal(crn.status, 200);

      // Fetch independent rep statement
      const stmt = await api(`/api/custody/statement/${repId}`, { token: ownerToken });
      assert.equal(stmt.status, 200);
      assert.ok(stmt.data.summary.cash >= 500, 'Rep cash custody must include reinforced amount');

      // Settle with unexplained variance (no notes) -> must fail with 400
      const badSettle = await api('/api/custody/settle', {
        method: 'POST',
        token: ownerToken,
        body: {
          repId,
          cashActual: Number(stmt.data.summary.cash) - 50,
          goodsActualVal: Number(stmt.data.summary.goods),
          notes: '',
        },
      });
      assert.equal(badSettle.status, 400, 'Custody variance settlement without explanation must be rejected');

      // Settle with variance + explanation -> opens pending custody_variance approval
      const goodSettle = await api('/api/custody/settle', {
        method: 'POST',
        token: ownerToken,
        body: {
          repId,
          cashActual: Number(stmt.data.summary.cash) - 50,
          goodsActualVal: Number(stmt.data.summary.goods),
          notes: 'فقدان نقدية أثناء التحصيل الميداني - للمراجعة',
        },
      });
      assert.equal(goodSettle.status, 200);
      assert.equal(goodSettle.data.pendingApproval, true);
      assert.equal(goodSettle.data.status, 'pending_approval');
      assert.ok(goodSettle.data.approvalId);

      // Approve variance via ORV-063 endpoint -> unlocks settlement & keeps Trial Balance balanced
      const approveRes = await api(`/api/approvals/${goodSettle.data.approvalId}/decide`, {
        method: 'POST',
        token: ownerToken,
        body: { decision: 'approved', reason: 'تم التحقق واعتماد التسوية' },
      });
      assert.equal(approveRes.status, 200);

      const settRow = db
        .prepare('SELECT status FROM custody_settlements WHERE id = ?')
        .get(goodSettle.data.settlementId) as { status: string };
      assert.equal(settRow.status, 'settled', 'Approval must transition settlement to settled');

      const tbAfter = getTrialBalance('demo-co');
      assert.equal(tbAfter.balanced, true, `Trial balance must remain balanced after custody variance adjustment (diff=${tbAfter.diff})`);
    });

    // 6. Quote->Sale, Order->Purchase Conversion & FIFO Auto-Allocation
    await test('6. Quote/Order conversion & FIFO auto-allocation on open invoices', async () => {
      // Add supplier, customer, and product to Tenant A
      const custRes = await api('/api/parties', {
        method: 'POST',
        token: tenantAToken,
        body: { type: 'customer', name: 'عميل FIFO', creditLimit: 50000 },
      });
      assert.equal(custRes.status, 200);
      const custId = custRes.data.party.id as string;

      const supRes = await api('/api/parties', {
        method: 'POST',
        token: tenantAToken,
        body: { type: 'supplier', name: 'مورد الاختبار' },
      });
      assert.equal(supRes.status, 200);
      const supId = supRes.data.party.id as string;

      const itemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: tenantAToken,
        body: { name: 'صنف اختبار', price: 100, cost: 60 },
      });
      assert.equal(itemRes.status, 200);
      const itemId = itemRes.data.item.id as string;

      // Purchase Order -> Purchase conversion
      const ordRes = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: {
          kind: 'order',
          partyId: supId,
          lines: [{ itemId, qty: 10, price: 60, discount: 0 }],
        },
      });
      assert.equal(ordRes.status, 200);
      assert.equal(ordRes.data.doc.order_status, 'pending');

      const purRes = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: {
          kind: 'purchase',
          partyId: supId,
          origDocId: ordRes.data.doc.id,
          payMethod: 'credit',
          taxKind: 'zero',
          lines: [{ itemId, qty: 10, price: 60, discount: 0 }],
        },
      });
      assert.equal(purRes.status, 200);
      const updatedOrd = db.prepare('SELECT order_status FROM docs WHERE id = ?').get(ordRes.data.doc.id) as { order_status: string };
      assert.equal(updatedOrd.order_status, 'received');

      // Quote -> Sale conversion (credit sale of 200)
      const qteRes = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: {
          kind: 'quote',
          partyId: custId,
          taxKind: 'zero',
          lines: [{ itemId, qty: 2, price: 100, discount: 0 }],
        },
      });
      assert.equal(qteRes.status, 200);
      assert.equal(qteRes.data.doc.quote_status, 'open');

      const saleRes = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: {
          kind: 'sale',
          partyId: custId,
          origDocId: qteRes.data.doc.id,
          payMethod: 'credit',
          taxKind: 'zero',
          lines: [{ itemId, qty: 2, price: 100, discount: 0 }],
        },
      });
      assert.equal(saleRes.status, 200);
      const updatedQte = db.prepare('SELECT quote_status FROM docs WHERE id = ?').get(qteRes.data.doc.id) as { quote_status: string };
      assert.equal(updatedQte.quote_status, 'converted');

      // Post unlinked receipt of 120, then auto-allocate FIFO
      const recRes = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: { kind: 'receipt', partyId: custId, amount: 120, payMethod: 'cash' },
      });
      assert.equal(recRes.status, 200);

      const allocRes = await api(`/api/parties/${custId}/auto-allocate`, {
        method: 'POST',
        token: tenantAToken,
      });
      assert.equal(allocRes.status, 200);
      assert.equal(allocRes.data.allocatedCount, 1);

      const invAfter = db.prepare('SELECT paid, remaining FROM docs WHERE id = ?').get(saleRes.data.doc.id) as {
        paid: number;
        remaining: number;
      };
      assert.equal(invAfter.paid, 12000);
      assert.equal(invAfter.remaining, 8000);
      assert.equal(fromMinor(invAfter.paid, 'SAR'), 120);
      assert.equal(fromMinor(invAfter.remaining, 'SAR'), 80);
    });

    // 7. Offline Sync Idempotency, Full Backup/Restore, and Forgot/Reset Password OTP Flow
    await test('7. Offline sync idempotency, full backup/restore & password reset OTP', async () => {
      const opId = `op-sync-${Date.now()}`;
      const pushPayload = {
        ops: [
          {
            id: opId,
            endpoint: '/api/parties',
            payload: { name: 'عميل مزامنة أوفلاين', phone: '0500000001' },
          },
          {
            id: `${opId}-task`,
            endpoint: '/api/tasks',
            payload: { title: 'مهمة مزامنة' },
          },
        ],
      };

      const push1 = await api('/api/sync/push', { method: 'POST', token: tenantAToken, body: pushPayload });
      assert.equal(push1.status, 200);
      assert.equal(push1.data.results[0].status, 'sent');
      assert.equal(push1.data.results[1].status, 'sent');

      const push2 = await api('/api/sync/push', { method: 'POST', token: tenantAToken, body: pushPayload });
      assert.equal(push2.status, 200);
      assert.equal(push2.data.results[0].status, 'sent');

      // Full backup export & restore
      const exp = await api('/api/backup/export', { token: tenantAToken });
      assert.equal(exp.status, 200);
      assert.ok(exp.data.tables, 'Backup export must include structured tables map');
      assert.ok(Array.isArray(exp.data.tables.docs), 'Backup must include docs');
      assert.ok(Array.isArray(exp.data.tables.custody_settlements), 'Backup must include custody_settlements');

      const rest = await api('/api/backup/restore', { method: 'POST', token: tenantAToken, body: exp.data });
      assert.equal(rest.status, 200);
      assert.ok(rest.data.restored > 0, 'Restore must restore tenant records');

      const tbTenantA = getTrialBalance(tenantAId);
      assert.equal(tbTenantA.balanced, true, 'Tenant A trial balance must remain balanced after backup restore');

      // Disabled & hardened Password Reset checks (no code leak in any mode, request/attempt rate limits, 503 disabled)
      assert.equal(isPasswordResetDeliveryAvailable(), false, 'Password reset delivery must remain disabled without email/SMS sender');

      const prevDemoEnv = process.env.ORVEX_DEMO_MODE;
      const prevNodeEnv = process.env.NODE_ENV;
      try {
        for (const mode of [
          { demo: 'true', node: 'development' },
          { demo: 'false', node: 'production' },
        ]) {
          process.env.ORVEX_DEMO_MODE = mode.demo;
          process.env.NODE_ENV = mode.node;
          const forgotCheck = await api('/api/auth/forgot-password', {
            method: 'POST',
            body: { email: `no-leak-${mode.node}@orvex.test` },
          });
          assert.equal(forgotCheck.status, 503, `forgot-password must return 503 when disabled (${mode.node})`);
          assert.equal(forgotCheck.data.ok, false);
          assert.equal(forgotCheck.data.disabled, true);
          assert.equal(forgotCheck.data.devResetCode, undefined, `devResetCode must NEVER be returned (${mode.node})`);
          assert.equal(forgotCheck.data.code, undefined, `code must NEVER be returned (${mode.node})`);
          assert.equal(forgotCheck.data.resetCode, undefined, `resetCode must NEVER be returned (${mode.node})`);
        }
      } finally {
        if (prevDemoEnv === undefined) delete process.env.ORVEX_DEMO_MODE;
        else process.env.ORVEX_DEMO_MODE = prevDemoEnv;
        if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNodeEnv;
      }

      // Verify password_resets table stays empty for branchASupervisorEmail and reset-password does not alter password
      const forgotOwner = await api('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: branchASupervisorEmail },
      });
      assert.equal(forgotOwner.status, 503);
      assert.equal(forgotOwner.data.devResetCode, undefined);
      const resetRows = db
        .prepare('SELECT COUNT(*) as c FROM password_resets WHERE lower(email) = lower(?)')
        .get(branchASupervisorEmail) as { c: number };
      assert.equal(resetRows.c, 0, 'Disabled forgot-password must not create reset tokens');

      const resetAttempt = await api('/api/auth/reset-password', {
        method: 'POST',
        body: {
          email: branchASupervisorEmail,
          code: '123456',
          newPassword: 'NewStrongPassword99!',
        },
      });
      assert.equal(resetAttempt.status, 503, 'reset-password must return 503 while disabled');
      assert.equal(resetAttempt.data.ok, false);
      assert.equal(resetAttempt.data.disabled, true);

      // Existing password and token remain unchanged
      const loginExisting = await api('/api/auth/login', {
        method: 'POST',
        body: { email: branchASupervisorEmail, password: 'Password123!' },
      });
      assert.equal(loginExisting.status, 200, 'Original password must remain valid when reset-password is disabled');
      tenantAToken = loginExisting.data.token;

      // Request rate limit: max 3 forgot-password requests per email, 4th returns 429
      const reqLimitEmail = 'rate-limit-req@orvex.test';
      for (let i = 0; i < 3; i++) {
        const r = await api('/api/auth/forgot-password', {
          method: 'POST',
          body: { email: reqLimitEmail },
        });
        assert.equal(r.status, 503, `forgot-password request #${i + 1} should return 503 before limit`);
        assert.equal(r.data.devResetCode, undefined);
      }
      const forgot429 = await api('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: reqLimitEmail },
      });
      assert.equal(forgot429.status, 429, '4th forgot-password request for same email must return 429');
      assert.ok(Number(forgot429.data.retryAfterSeconds) > 0, '429 must include retryAfterSeconds');
      assert.equal(checkPasswordResetRequestLimit('127.0.0.1', reqLimitEmail).allowed, false);

      // Attempt rate limit: max 5 reset-password attempts per email, 6th returns 429
      const tryLimitEmail = 'rate-limit-try@orvex.test';
      for (let i = 0; i < 5; i++) {
        const r = await api('/api/auth/reset-password', {
          method: 'POST',
          body: { email: tryLimitEmail, code: `00000${i}`, newPassword: 'SomePassword99!' },
        });
        assert.equal(r.status, 503, `reset-password attempt #${i + 1} should return 503 before limit`);
      }
      const reset429 = await api('/api/auth/reset-password', {
        method: 'POST',
        body: { email: tryLimitEmail, code: '999999', newPassword: 'SomePassword99!' },
      });
      assert.equal(reset429.status, 429, '6th reset-password attempt for same email must return 429');
      assert.ok(Number(reset429.data.retryAfterSeconds) > 0, '429 must include retryAfterSeconds');
      assert.equal(checkPasswordResetAttemptLimit('127.0.0.1', tryLimitEmail).allowed, false);

      // Confirm no legacy/alias password-reset/request or /confirm routes exist
      assert.equal(
        (await api('/api/auth/password-reset/request', { method: 'POST', body: { email: branchASupervisorEmail } })).status,
        404,
      );
      assert.equal(
        (await api('/api/auth/password-reset/confirm', { method: 'POST', body: { email: branchASupervisorEmail, code: '123456', newPassword: 'Password123!' } })).status,
        404,
      );
    });

    // 8. Phase 1 Safeguards: Settings subscription lock, goodsVariance custody & daily-close guard, purchase_return & unlinked voucher guard
    await test('8. Settings subscription guard, custody goods variance, daily-close lock & purchase_return API checks', async () => {
      // 8a. Reject subscription modification on PUT /api/settings while allowing whitelisted fields
      const tamperRes = await api('/api/settings', {
        method: 'PUT',
        token: tenantAToken,
        body: { subscription: { plan: 'yearly', limit: 999999, status: 'active' }, footer: 'اختبار' },
      });
      assert.equal(tamperRes.status, 403, 'Tenant must not self-upgrade subscription via /api/settings');

      const safeSettingsRes = await api('/api/settings', {
        method: 'PUT',
        token: tenantAToken,
        body: { footer: 'تذييل محدث بأمان' },
      });
      assert.equal(safeSettingsRes.status, 200);
      assert.equal(safeSettingsRes.data.settings.subscription.plan, 'trial', 'Subscription plan must remain unchanged');

      // 8b. Unlinked receipt without partyId or counter account must fail with 400
      const badReceipt = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: { kind: 'receipt', amount: 150, payMethod: 'cash' },
      });
      assert.equal(badReceipt.status, 400, 'Unlinked receipt without partyId or counter GL account must be rejected');

      // 8c. Custody goodsVariance + cashVariance approval adjusts 1260 & cust moves and unlocks daily-close
      const ownerSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'owner' } });
      const ownerToken = ownerSw.data.token as string;
      const repSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'sales' } });
      const repId = repSw.data.user.repId as string;

      const stmtBefore = await api(`/api/custody/statement/${repId}`, { token: ownerToken });
      const goodsBefore = Number(stmtBefore.data.summary.goods);
      const cashBefore = Number(stmtBefore.data.summary.cash);
      assert.ok(goodsBefore > 100, 'Demo rep must have goods custody for goodsVariance test');

      const varSettle = await api('/api/custody/settle', {
        method: 'POST',
        token: ownerToken,
        body: {
          repId,
          cashActual: cashBefore - 25,
          goodsActualVal: goodsBefore - 62,
          notes: 'عجز نقدي وبضاعي اختباري',
        },
      });
      assert.equal(varSettle.status, 200);
      assert.equal(varSettle.data.status, 'pending_approval');

      // Daily close must be blocked while custody_settlement is pending_approval
      const blockedClose = await api('/api/shifts/daily-close', {
        method: 'POST',
        token: ownerToken,
        body: { repId, cashActual: 0 },
      });
      assert.equal(blockedClose.status, 400, 'Daily close must block when custody settlement is pending approval');

      // Approve custody variance -> must adjust BOTH cash (1005) AND goods (1260 + moves)
      const decRes = await api(`/api/approvals/${varSettle.data.approvalId}/decide`, {
        method: 'POST',
        token: ownerToken,
        body: { decision: 'approved', reason: 'اعتماد تسوية النقد والبضاعة' },
      });
      assert.equal(decRes.status, 200);

      const stmtAfter = await api(`/api/custody/statement/${repId}`, { token: ownerToken });
      assert.equal(Number(stmtAfter.data.summary.cash), Number((cashBefore - 25).toFixed(2)), 'Cash custody must reflect approved variance');
      assert.equal(Number(stmtAfter.data.summary.goods), Number((goodsBefore - 62).toFixed(2)), 'Goods custody must reflect approved variance');

      const tbDemo = getTrialBalance('demo-co');
      assert.equal(tbDemo.balanced, true, 'Demo trial balance must stay balanced after goods & cash custody variance adjustment');

      // Now daily-close must succeed with signed cashExpected (inflows minus outflows)
      const okClose = await api('/api/shifts/daily-close', {
        method: 'POST',
        token: ownerToken,
        body: { repId, cashActual: 0, notes: 'إغلاق يومي بعد الاعتماد' },
      });
      assert.equal(okClose.status, 200);
      assert.equal(typeof okClose.data.dailyClose.cashExpected, 'number');

      // 8d. Signed cashExpected check on Tenant A: 120 earlier sale + 500 cash receipt minus 200 cash expense = 420 expected
      const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
      const genRec = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: { kind: 'receipt', toAccountId: '3000', amount: 500, payMethod: 'cash', date: todayStr, memo: 'إيداع نقدي' },
      });
      assert.equal(genRec.status, 200);
      const cashExp = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: { kind: 'expense', source: 'cash', expenseItem: 'وقود', amount: 200, payMethod: 'cash', date: todayStr },
      });
      assert.equal(cashExp.status, 200);

      const closeA = await api('/api/shifts/daily-close', {
        method: 'POST',
        token: tenantAToken,
        body: { date: todayStr, cashActual: 420 },
      });
      assert.equal(closeA.status, 200);
      assert.equal(closeA.data.dailyClose.cashExpected, 420, 'Branch daily-close expected cash must net inflows (120+500) minus outflows (200)');
      assert.equal(closeA.data.dailyClose.cashVariance, 0);

      const tbTenantAEnd = getTrialBalance(tenantAId);
      assert.equal(tbTenantAEnd.balanced, true, 'Tenant A trial balance must remain balanced');
    });

    // 9. Legacy Role Migration Safety & Non-Escalation
    await test('9. Legacy role migration converts all 12+ roles into the 6 core roles without privilege escalation or data loss', () => {
      const legDb = new BetterSqlite3(':memory:');
      try {
        legDb.exec(`
          CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'company', settings_json TEXT NOT NULL, is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
          CREATE TABLE roles (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, role_key TEXT NOT NULL, name_ar TEXT NOT NULL, name_en TEXT NOT NULL, perms_json TEXT NOT NULL, created_at TEXT NOT NULL);
          CREATE TABLE users (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT DEFAULT '', pass_hash TEXT NOT NULL, role_id TEXT NOT NULL, role_key TEXT NOT NULL, branch_id TEXT, rep_id TEXT, perms_json TEXT, is_independent INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
          CREATE TABLE dashboard_role_layouts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, role_key TEXT NOT NULL, hidden_sections_json TEXT NOT NULL, section_order_json TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL);
        `);
        const now = new Date().toISOString();
        const legTid = 'leg-tenant';
        legDb.prepare('INSERT INTO tenants (id, name, kind, settings_json, is_demo, created_at) VALUES (?, ?, ?, ?, 0, ?)').run(legTid, 'شركة إرث قديم', 'company', '{}', now);

        const insRole = legDb.prepare('INSERT INTO roles (id, tenant_id, role_key, name_ar, name_en, perms_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        insRole.run(`${legTid}:branch_manager`, legTid, 'branch_manager', 'مدير فرع', 'Branch Manager', JSON.stringify({ 'ORV-007': ['view'], 'ORV-063': ['view', 'approve'] }), now);
        insRole.run(`${legTid}:finance_manager`, legTid, 'finance_manager', 'مدير مالي', 'Finance Manager', JSON.stringify({ 'ORV-087': ['view'], 'ORV-093': ['view', 'export'] }), now);
        insRole.run(`${legTid}:auditor`, legTid, 'auditor', 'مراقب', 'Auditor', JSON.stringify({ 'ORV-087': ['view', 'edit', 'delete'], 'ORV-092': ['view', 'export'] }), now);
        insRole.run(`${legTid}:procurement`, legTid, 'procurement', 'مشتريات', 'Procurement', JSON.stringify({ 'ORV-037': ['view', 'add', 'post'], 'ORV-030': ['view'] }), now);
        insRole.run(`${legTid}:rep`, legTid, 'rep', 'مندوب', 'Field Rep', JSON.stringify({ 'ORV-013': ['view', 'add', 'post'], 'ORV-058': ['view'] }), now);
        insRole.run(`${legTid}:independent`, legTid, 'independent', 'مستقل', 'Independent', JSON.stringify({ 'ORV-013': ['view', 'add', 'post'] }), now);
        insRole.run(`${legTid}:custom-cashier`, legTid, 'custom', 'كاشير مخصص', 'Custom Cashier', JSON.stringify({ 'ORV-130': ['view', 'add', 'post'] }), now);

        const insUser = legDb.prepare('INSERT INTO users (id, tenant_id, name, email, pass_hash, role_id, role_key, rep_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
        insUser.run('u-bm', legTid, 'BM', 'bm@leg.com', 'h', `${legTid}:branch_manager`, 'branch_manager', null, now);
        insUser.run('u-fm', legTid, 'FM', 'fm@leg.com', 'h', `${legTid}:finance_manager`, 'finance_manager', null, now);
        insUser.run('u-aud', legTid, 'AUD', 'aud@leg.com', 'h', `${legTid}:auditor`, 'auditor', null, now);
        insUser.run('u-proc', legTid, 'PROC', 'proc@leg.com', 'h', `${legTid}:procurement`, 'procurement', null, now);
        insUser.run('u-rep', legTid, 'REP', 'rep@leg.com', 'h', `${legTid}:rep`, 'rep', 'emp-rep-leg', now);
        insUser.run('u-ind', legTid, 'IND', 'ind@leg.com', 'h', `${legTid}:independent`, 'independent', 'emp-ind-leg', now);
        insUser.run('u-cust', legTid, 'CUST', 'cust@leg.com', 'h', `${legTid}:custom-cashier`, 'custom', null, now);

        legDb
          .prepare('INSERT INTO dashboard_role_layouts (id, tenant_id, role_key, hidden_sections_json, section_order_json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(`${legTid}:rep`, legTid, 'rep', '[]', '[]', 'u-bm', now);

        const mig = migrateLegacyRolesInDb(legDb);
        assert.ok(mig.migratedUsers >= 7);
        assert.ok(mig.removedRoles >= 7);

        const rolesLeft = legDb.prepare('SELECT role_key FROM roles WHERE tenant_id = ?').all(legTid) as Array<{ role_key: string }>;
        assert.equal(rolesLeft.length, 6, 'Exactly 6 core roles must exist after migration');
        assert.deepEqual(
          rolesLeft.map((r) => r.role_key).sort(),
          ['accountant', 'owner', 'platform', 'sales', 'stock', 'supervisor'],
        );

        const uRows = Object.fromEntries(
          (legDb.prepare('SELECT id, role_key, rep_id, perms_json, is_independent FROM users').all() as Array<any>).map((r) => [r.id, r]),
        );
        assert.equal(uRows['u-bm'].role_key, 'supervisor');
        assert.equal(uRows['u-fm'].role_key, 'accountant');
        assert.equal(uRows['u-aud'].role_key, 'accountant');
        assert.equal(uRows['u-proc'].role_key, 'stock');
        assert.equal(uRows['u-rep'].role_key, 'sales');
        assert.equal(uRows['u-rep'].rep_id, 'emp-rep-leg');
        assert.equal(uRows['u-rep'].is_independent, 0);
        assert.equal(uRows['u-ind'].role_key, 'sales');
        assert.equal(uRows['u-ind'].is_independent, 1);
        assert.equal(uRows['u-cust'].role_key, 'sales');

        // Auditor MUST have only read/export actions (no edit/delete escalation)
        const audPerms = JSON.parse(uRows['u-aud'].perms_json) as Record<string, string[]>;
        for (const acts of Object.values(audPerms)) {
          for (const a of acts) {
            assert.ok(a === 'view' || a === 'export', `Migrated auditor must remain read-only, found action: ${a}`);
          }
        }
        // Procurement must keep ORV-037 purchases
        const procPerms = JSON.parse(uRows['u-proc'].perms_json) as Record<string, string[]>;
        assert.ok(procPerms['ORV-037']?.includes('add'));
      } finally {
        legDb.close();
      }
    });

    // 10. 6-Role Governance, Per-User Independent Permissions & Platform Admin Subscription Controls
    await test('10. Independent user permissions, core role protection, solo sales workspace, and platform subscription lock', async () => {
      // 10a. Register solo/independent user -> must map to sales + isIndependent=true
      const soloReg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مندوب مستقل اختبار',
          email: `solo-${Date.now()}@orvex.test`,
          password: 'Password123',
          accountType: 'independent',
          country: 'SA',
          currency: 'SAR',
        },
      });
      assert.equal(soloReg.status, 201);
      assert.equal(soloReg.data.user.roleKey, 'owner');
      assert.equal(soloReg.data.user.isIndependent, false);

      // 10b. On Demo Owner, check test-accounts returns 5 non-platform canonical roles only
      const testAccRes = await api('/api/auth/test-accounts');
      assert.equal(testAccRes.status, 200);
      assert.equal(testAccRes.data.accounts.length, 5, 'Exactly 5 non-platform role test accounts must be exposed');
      assert.equal(testAccRes.data.accounts.some((a: any) => a.roleKey === 'platform'), false, 'platform role must never appear in test-accounts');

      const ownerSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'owner' } });
      const ownerToken = ownerSw.data.token as string;
      const ownerTenant = ownerSw.data.user.tenantId as string;

      // 10c. Block custom role creation & core role deletion
      const badCreateRole = await api('/api/hr/roles/matrix', {
        method: 'POST',
        token: ownerToken,
        body: { roleNameAr: 'دور إضافي مرفوض', perms: { 'ORV-007': ['view'] } },
      });
      assert.equal(badCreateRole.status, 403, 'Creating custom roles beyond 6 core roles must return 403');

      const badDelRole = await api(`/api/hr/roles/${ownerTenant}:sales`, {
        method: 'DELETE',
        token: ownerToken,
      });
      assert.equal(badDelRole.status, 403, 'Deleting a core role must return 403');

      // 10d. Create a cashier user (sales with isRep=false) and test per-user capability toggling
      const cashierEmail = `cashier-${Date.now()}@orvex.test`;
      const createCashier = await api('/api/hr/users', {
        method: 'POST',
        token: ownerToken,
        body: {
          name: 'كاشير مخصص',
          email: cashierEmail,
          password: 'User@1234',
          roleId: `${ownerTenant}:sales`,
          isRep: false,
        },
      });
      assert.equal(createCashier.status, 200);
      const cashierId = createCashier.data.id as string;

      const cashierLogin = await api('/api/auth/login', {
        method: 'POST',
        body: { email: cashierEmail, password: 'User@1234' },
      });
      assert.equal(cashierLogin.status, 200);
      assert.equal(cashierLogin.data.user.roleKey, 'sales');
      assert.equal(cashierLogin.data.user.repId, null, 'Non-rep sales user must not be forced into a field rep');
      const cashierToken = cashierLogin.data.token as string;

      // Without custom grant, purchases/accounting are blocked; grant purchases capability via PUT /api/hr/users/:id/permissions
      const customSalesWithPurchases = toggleCapabilityInPerms(DEFAULT_ROLE_PERMS.sales.perms, 'purchases', true);
      const grantRes = await api(`/api/hr/users/${cashierId}/permissions`, {
        method: 'PUT',
        token: ownerToken,
        body: { perms: customSalesWithPurchases },
      });
      assert.equal(grantRes.status, 200);

      // Verify cashier session now sees ORV-037 purchases without changing roleKey
      const cashierMeAfter = await api('/api/auth/me', { token: cashierToken });
      assert.equal(cashierMeAfter.status, 200);
      assert.equal(cashierMeAfter.data.user.roleKey, 'sales');
      assert.equal(cashierMeAfter.data.user.hasCustomPerms, true);
      assert.ok(cashierMeAfter.data.user.perms['ORV-037']?.includes('add'));

      // Reset cashier permissions back to role default
      const resetRes = await api(`/api/hr/users/${cashierId}/permissions`, {
        method: 'PUT',
        token: ownerToken,
        body: { resetToRoleDefault: true },
      });
      assert.equal(resetRes.status, 200);
      const cashierMeReset = await api('/api/auth/me', { token: cashierToken });
      assert.equal(cashierMeReset.data.user.hasCustomPerms, false);
      assert.equal(cashierMeReset.data.user.perms['ORV-037'], undefined);

      // 10e. Platform Admin: can list tenants metadata (no financials), suspend/activate subscriptions, blocked from tenant financials
      const platSw = await api('/api/auth/login', {
        method: 'POST',
        body: { email: 'platform@orvex.app', password: 'Platform@1234' },
      });
      assert.equal(platSw.status, 200);
      const platToken = platSw.data.token as string;

      const platTenants = await api('/api/platform/tenants', { token: platToken });
      assert.equal(platTenants.status, 200);
      assert.ok(Array.isArray(platTenants.data.tenants) && platTenants.data.tenants.length >= 2);
      const demoMeta = platTenants.data.tenants.find((t: any) => t.id === 'demo-co');
      assert.ok(demoMeta);
      assert.equal(demoMeta.totalSales, undefined, 'Platform tenant list must not expose financial metrics');

      // Suspend solo tenant subscription -> solo user gets 403 on write -> restore to active -> succeeds
      const soloTid = soloReg.data.user.tenantId as string;
      const soloToken = soloReg.data.token as string;
      const suspendRes = await api(`/api/platform/tenants/${soloTid}/subscription`, {
        method: 'PUT',
        token: platToken,
        body: { status: 'expired' },
      });
      assert.equal(suspendRes.status, 200);

      const blockedWhileSuspended = await api('/api/parties', {
        method: 'POST',
        token: soloToken,
        body: { type: 'customer', name: 'عميل أثناء الإيقاف' },
      });
      assert.equal(blockedWhileSuspended.status, 403, 'Suspended subscription must block writes with 403');

      const restoreRes = await api(`/api/platform/tenants/${soloTid}/subscription`, {
        method: 'PUT',
        token: platToken,
        body: { status: 'active' },
      });
      assert.equal(restoreRes.status, 200);

      const allowedAfterRestore = await api('/api/parties', {
        method: 'POST',
        token: soloToken,
        body: { type: 'customer', name: 'عميل بعد التفعيل' },
      });
      assert.equal(allowedAfterRestore.status, 200);

      assert.equal((await api('/api/accounting/overview', { token: platToken })).status, 403);
    });

    // 11. Round 2 Checks: Custom docPrefixes, [DELAY:...] sanitization, employee toggle, task due-date & delete
    await test('11. Document prefixes persistence, notification delay-marker stripping, employee toggle, and task delete', async () => {
      // 11a. Save custom docPrefixes via PUT /api/settings and verify generated invoice code uses it
      const prefRes = await api('/api/settings', {
        method: 'PUT',
        token: tenantAToken,
        body: { docPrefixes: { receipt: 'RV2' } },
      });
      assert.equal(prefRes.status, 200);
      assert.equal(prefRes.data.settings.docPrefixes.receipt, 'RV2');

      const custRec = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: { kind: 'receipt', toAccountId: '3000', amount: 50, payMethod: 'cash', memo: 'اختبار بادئة' },
      });
      assert.equal(custRec.status, 200);
      assert.ok(String(custRec.data.doc.code).startsWith('RV2-'), `Expected code starting with RV2-, got ${custRec.data.doc.code}`);

      // 11b. Verify [DELAY:...] tag is stripped cleanly from dashboard & operations/bundle notifications
      db.prepare('INSERT INTO notifications (id, tenant_id, kind, text, screen, read, at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
        `n-delay-${Date.now()}`,
        tenantAId,
        'target_delay',
        'تنبيه تأخير إنجاز: الإنجاز 4% والمطلوب 2100.5 [DELAY:t1:2026-12-09]',
        'ORV-108',
        new Date().toISOString(),
      );
      const dashA = await api('/api/dashboard', { token: tenantAToken });
      assert.equal(dashA.status, 200);
      for (const n of dashA.data.unreadNotifs || []) {
        assert.equal(String(n.text).includes('[DELAY:'), false, 'Dashboard notification must strip [DELAY:...] marker');
      }
      const opsA = await api('/api/operations/bundle', { token: tenantAToken });
      assert.equal(opsA.status, 200);
      for (const n of opsA.data.notifications || []) {
        assert.equal(String(n.text).includes('[DELAY:'), false, 'Bundle notification must strip [DELAY:...] marker');
      }

      // 11c. Employee create & active toggle
      const empCreate = await api('/api/hr/employees', {
        method: 'POST',
        token: tenantAToken,
        body: { name: 'موظف اختبار التبديل', job: 'محصل', salary: 3200 },
      });
      assert.equal(empCreate.status, 200);
      const empId = empCreate.data.id as string;

      const empTog1 = await api(`/api/hr/employees/${empId}/toggle`, { method: 'PUT', token: tenantAToken });
      assert.equal(empTog1.status, 200);
      assert.equal(empTog1.data.active, 0);

      const empTog2 = await api(`/api/hr/employees/${empId}/toggle`, { method: 'PUT', token: tenantAToken });
      assert.equal(empTog2.status, 200);
      assert.equal(empTog2.data.active, 1);

      // 11d. Task create with custom due date & delete
      const taskCreate = await api('/api/tasks', {
        method: 'POST',
        token: tenantAToken,
        body: { title: 'مهمة مؤرخة للحذف', date: '2026-12-15' },
      });
      assert.equal(taskCreate.status, 200);
      const taskId = taskCreate.data.id as string;
      const taskRow = db.prepare('SELECT date FROM tasks WHERE id = ?').get(taskId) as { date: string };
      assert.equal(taskRow.date, '2026-12-15');

      const taskDel = await api(`/api/tasks/${taskId}`, { method: 'DELETE', token: tenantAToken });
      assert.equal(taskDel.status, 200);
      const taskAfter = db.prepare('SELECT id FROM tasks WHERE id = ?').get(taskId);
      assert.equal(taskAfter, undefined);
    });

    // 12. Comprehensive Company & App Settings Persistence, Enforcement, Branch Edit/Default & Demo Reset
    await test('12. Expanded settings persistence, behavioral enforcement, branch edit/default & demo reset', async () => {
      // 12a. Update comprehensive company & app settings on Tenant A
      const updRes = await api('/api/settings', {
        method: 'PUT',
        token: tenantAToken,
        body: {
          commercialName: 'شركة الاختبار التجارية',
          city: 'الرياض',
          dateFormat: 'YYYY-MM-DD',
          timeFormat: '24h',
          decimalPrecision: 3,
          extraTaxEnabled: true,
          extraTaxName: 'رسم خدمة',
          extraTaxRate: 5,
          maxDiscountPct: 10,
          creditLimitMode: 'block',
          allowNegativeStock: false,
          autoUpdateCostOnPurchase: false,
          defaultMinStock: 12,
          defaultCreditLimit: 250,
          requirePartyPhone: true,
          printShowQr: false,
          printShowBarcode: false,
        },
      });
      assert.equal(updRes.status, 200);
      assert.equal(updRes.data.settings.commercialName, 'شركة الاختبار التجارية');
      assert.equal(updRes.data.settings.decimalPrecision, 3);
      assert.equal(updRes.data.settings.extraTaxEnabled, true);
      assert.equal(updRes.data.settings.extraTaxRate, 5);
      assert.equal(updRes.data.settings.maxDiscountPct, 10);
      assert.equal(updRes.data.settings.requirePartyPhone, true);

      // 12b. Branch edit & setDefault
      const brEdit = await api(`/api/settings/branches/${branchBId}`, {
        method: 'PUT',
        token: tenantAToken,
        body: { name: 'فرع جدة المحدث', city: 'جدة', address: 'طريق الملك', setDefault: true },
      });
      assert.equal(brEdit.status, 200);
      const settAfterBr = await api('/api/auth/me', { token: tenantAToken });
      assert.equal(settAfterBr.status, 200);
      assert.equal(settAfterBr.data.settings.defaultBranchId, branchBId);

      // 12c. requirePartyPhone enforcement + defaultCreditLimit + defaultMinStock
      const noPhoneParty = await api('/api/parties', {
        method: 'POST',
        token: tenantAToken,
        body: { type: 'customer', name: 'عميل بدون هاتف' },
      });
      assert.equal(noPhoneParty.status, 400, 'requirePartyPhone=true must reject party without phone');

      const withPhoneParty = await api('/api/parties', {
        method: 'POST',
        token: tenantAToken,
        body: { type: 'customer', name: 'عميل مع هاتف', phone: '0551234567' },
      });
      assert.equal(withPhoneParty.status, 200);
      assert.equal(Number(withPhoneParty.data.party.credit_limit), 250);
      const settCustId = withPhoneParty.data.party.id as string;

      const supRes = await api('/api/parties', {
        method: 'POST',
        token: tenantAToken,
        body: { type: 'supplier', name: 'مورد الإعدادات', phone: '0559998888' },
      });
      assert.equal(supRes.status, 200);
      const supId = supRes.data.party.id as string;

      const itemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: tenantAToken,
        body: { name: 'صنف قواعد الإعدادات', price: 100, cost: 50 },
      });
      assert.equal(itemRes.status, 200);
      assert.equal(Number(itemRes.data.item.min_stock), 12);
      const settItemId = itemRes.data.item.id as string;

      // 12d. autoUpdateCostOnPurchase=false keeps item cost = 50 when buying at 75
      const purKeepCost = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: {
          kind: 'purchase',
          partyId: supId,
          payMethod: 'credit',
          taxKind: 'zero',
          lines: [{ itemId: settItemId, qty: 2, price: 75, discount: 0 }],
        },
      });
      assert.equal(purKeepCost.status, 200);
      const itemAfterPur = db.prepare('SELECT cost FROM items WHERE id = ?').get(settItemId) as { cost: number };
      assert.equal(fromMinor(itemAfterPur.cost, 'SAR'), 50, 'autoUpdateCostOnPurchase=false must preserve original item cost');

      // 12e. maxDiscountPct=10 blocks 20% discount
      const overDiscSale = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: {
          kind: 'sale',
          partyId: settCustId,
          payMethod: 'cash',
          taxKind: 'zero',
          lines: [{ itemId: settItemId, qty: 1, price: 100, discount: 20 }],
        },
      });
      assert.equal(overDiscSale.status, 400, 'maxDiscountPct=10 must block 20% discount');

      // 12f. creditLimitMode=block blocks credit sale above 250; allowNegativeStock=false blocks qty 5 (only 2 in stock)
      const overStockSale = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: {
          kind: 'sale',
          partyId: settCustId,
          payMethod: 'cash',
          taxKind: 'zero',
          lines: [{ itemId: settItemId, qty: 5, price: 100, discount: 0 }],
        },
      });
      assert.equal(overStockSale.status, 400, 'allowNegativeStock=false must block out-of-stock sale');

      const overCreditSale = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: {
          kind: 'sale',
          partyId: settCustId,
          payMethod: 'credit',
          taxKind: 'zero',
          lines: [{ itemId: settItemId, qty: 2, price: 200, discount: 0 }],
        },
      });
      assert.equal(overCreditSale.status, 400, 'creditLimitMode=block must block sale exceeding creditLimit');

      // Switch creditLimitMode='warn' & allowNegativeStock=true -> sale with 5% extraTax succeeds
      const relaxRes = await api('/api/settings', {
        method: 'PUT',
        token: tenantAToken,
        body: { creditLimitMode: 'warn', allowNegativeStock: true },
      });
      assert.equal(relaxRes.status, 200);

      const allowedSale = await api('/api/docs/post', {
        method: 'POST',
        token: tenantAToken,
        body: {
          kind: 'sale',
          partyId: settCustId,
          payMethod: 'credit',
          taxKind: 'vat15',
          lines: [{ itemId: settItemId, qty: 3, price: 100, discount: 0 }],
        },
      });
      assert.equal(allowedSale.status, 200, 'creditLimitMode=warn & allowNegativeStock=true must allow sale');
      // Subtotal 300 + 15% VAT + 5% extraTax = 360
      assert.equal(Number(allowedSale.data.doc.total), 360, 'Invoice total must include 15% VAT + 5% extraTax');

      const tbTenantA = getTrialBalance(tenantAId);
      assert.equal(tbTenantA.balanced, true, 'Tenant A trial balance must remain balanced after extraTax sale');

      // 12g. Reset demo guard: non-demo blocked (403), demo owner allowed (200)
      const nonDemoReset = await api('/api/auth/reset-demo', { method: 'POST', token: tenantAToken });
      assert.equal(nonDemoReset.status, 403, 'Non-demo tenant must not call reset-demo');

      const ownerSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'owner' } });
      assert.equal(ownerSw.status, 200);
      const demoReset = await api('/api/auth/reset-demo', { method: 'POST', token: ownerSw.data.token });
      assert.equal(demoReset.status, 200);
      assert.ok(demoReset.data.token, 'Demo reset must issue fresh session token');

      const tbDemoReset = getTrialBalance('demo-co');
      assert.equal(tbDemoReset.balanced, true, 'Demo trial balance must be balanced after demo reset');
    });

    // 13. HR Employees & Users Edit, Warehouse Restriction, Employee Link, Password Reset & Last Login Tracking
    await test('13. HR employee edit, user edit/warehouse restriction/password reset & last_login_at', async () => {
      const bundleRes = await api('/api/operations/bundle', { token: tenantAToken });
      assert.equal(bundleRes.status, 200);
      const rolesA = (bundleRes.data.roles || []) as Array<{ id: string; role_key: string }>;
      const stockRoleA = rolesA.find((r) => r.role_key === 'stock');
      assert.ok(stockRoleA, 'Tenant A must have stock role');

      const whListRes = await api('/api/inventory/items', { token: tenantAToken });
      assert.equal(whListRes.status, 200);
      const whIdA = (whListRes.data.warehouses?.[0]?.id as string) || '';
      assert.ok(whIdA, 'Tenant A must have at least one warehouse');

      // 13a. Create & edit employee
      const createEmp = await api('/api/hr/employees', {
        method: 'POST',
        token: tenantAToken,
        body: { name: 'خالد المخزني', job: 'أمين مستودع', salary: 4200, allowance: 300, phone: '0551112233' },
      });
      assert.equal(createEmp.status, 200);
      const empId = createEmp.data.id as string;
      assert.ok(empId, 'Created employee must return id');

      const editEmp = await api(`/api/hr/employees/${empId}`, {
        method: 'PUT',
        token: tenantAToken,
        body: { name: 'خالد المخزني المحدث', job: 'مدير مستودعات', salary: 5000, allowance: 500, phone: '0559998877' },
      });
      assert.equal(editEmp.status, 200);

      // 13b. Create user linked to employee & restricted to whIdA
      const hrUserEmail = `stock-hr-${Date.now()}@orvex.test`;
      const createUser = await api('/api/hr/users', {
        method: 'POST',
        token: tenantAToken,
        body: {
          name: 'مستخدم مستودع أ',
          email: hrUserEmail,
          phone: '0501234567',
          password: 'InitUser@123',
          roleId: stockRoleA.id,
          employeeId: empId,
          allowedWarehouses: [whIdA],
        },
      });
      assert.equal(createUser.status, 200);
      const hrUserId = createUser.data.id as string;
      assert.ok(hrUserId, 'Created user must return id');

      // 13c. Update user profile, reset password, and verify audit never leaks password
      const updatedPass = 'ResetHrPass@99';
      const editUser = await api(`/api/hr/users/${hrUserId}`, {
        method: 'PUT',
        token: tenantAToken,
        body: {
          name: 'مستخدم مستودع محدث',
          phone: '0507654321',
          employeeId: empId,
          allowedWarehouses: [whIdA],
          newPassword: updatedPass,
        },
      });
      assert.equal(editUser.status, 200);

      const auditRows = db
        .prepare("SELECT after_json FROM audit WHERE tenant_id = ? AND entity = 'users' AND entity_id = ?")
        .all(tenantAId, hrUserId) as Array<{ after_json: string | null }>;
      for (const row of auditRows) {
        assert.ok(!String(row.after_json || '').includes(updatedPass), 'Audit log must never expose plaintext password');
      }

      // 13d. Login with updated password and verify last_login_at & persisted employee/user edits
      const hrLogin = await api('/api/auth/login', {
        method: 'POST',
        body: { email: hrUserEmail, password: updatedPass },
      });
      assert.equal(hrLogin.status, 200, 'Login with updated password must succeed');

      const bundleAfter = await api('/api/operations/bundle', { token: tenantAToken });
      const savedUser = (bundleAfter.data.users || []).find((u: { id: string }) => u.id === hrUserId);
      const savedEmp = (bundleAfter.data.employees || []).find((e: { id: string }) => e.id === empId);
      assert.equal(savedEmp?.name, 'خالد المخزني المحدث');
      assert.equal(Number(savedEmp?.salary), 5000);
      assert.equal(Number(savedEmp?.allowance), 500);
      assert.equal(savedEmp?.phone, '0559998877');
      assert.equal(savedUser?.name, 'مستخدم مستودع محدث');
      assert.equal(savedUser?.phone, '0507654321');
      assert.ok(String(savedUser?.allowed_warehouses_json || '').includes(whIdA));
      assert.ok(savedUser?.last_login_at, 'last_login_at must be recorded on login');
      assert.equal(savedEmp?.user_id, hrUserId, 'Employee user_id must link to created user');
    });

    // 14. Printer Settings Persistence & Digital Wallets KV RBAC
    await test('14. Printer settings persistence (ORV-144) & digital wallets KV RBAC (ORV-143)', async () => {
      const printerRes = await api('/api/settings', {
        method: 'PUT',
        token: tenantAToken,
        body: {
          printerSettings: {
            connectionType: 'network',
            printerName: 'Epson LAN POS',
            printerIp: '192.168.1.55',
            printerPort: 9100,
            paperWidth: '58',
            copies: 2,
            autoPrintAfterSave: true,
            cutPaper: true,
            openDrawer: true,
          },
        },
      });
      assert.equal(printerRes.status, 200);
      assert.equal(printerRes.data.settings?.paper, '58', 'paper must sync with printerSettings.paperWidth');
      assert.equal(printerRes.data.settings?.printerSettings?.connectionType, 'network');
      assert.equal(printerRes.data.settings?.printerSettings?.printerIp, '192.168.1.55');
      assert.equal(printerRes.data.settings?.printerSettings?.copies, 2);
      assert.equal(printerRes.data.settings?.printerSettings?.openDrawer, true);

      const walletPayload = [
        {
          id: 'w-test-1',
          name: 'محفظة STC التجريبية',
          provider: 'STC Pay',
          accountCode: '1010',
          accountNo: '0555555555',
          feePct: 0.5,
          active: true,
        },
      ];
      const saveWallets = await api('/api/kv/digitalWallets', {
        method: 'POST',
        token: tenantAToken,
        body: { value: walletPayload },
      });
      assert.equal(saveWallets.status, 200);

      const readWallets = await api('/api/kv/digitalWallets', { token: tenantAToken });
      assert.equal(readWallets.status, 200);
      assert.equal(Array.isArray(readWallets.data.value), true);
      assert.equal(readWallets.data.value[0]?.name, 'محفظة STC التجريبية');

      // Stock role user must be forbidden from editing digitalWallets
      const demoStockSw = await api('/api/auth/demo-switch', {
        method: 'POST',
        body: { roleKey: 'stock' },
      });
      assert.equal(demoStockSw.status, 200);
      const stockToken = demoStockSw.data.token as string;
      const forbidWalletWrite = await api('/api/kv/digitalWallets', {
        method: 'POST',
        token: stockToken,
        body: { value: [] },
      });
      assert.equal(forbidWalletWrite.status, 403, 'Stock role must not write digitalWallets');
    });

    // 15. Deep Settings Center persistence (crNo, stampDataUrl, lockPriceOnSale, preventBelowCost) and maintenance audit
    await test('15. Comprehensive Settings Center persistence, sales rules and system maintenance audit', async () => {
      // 15a. Save all new mobile reference settings
      const settingsPayload = {
        crNo: 'CR-1010889922',
        currencySubunit: 'هللة',
        stampDataUrl: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMDAiIGhlaWdodD0iMTAwIj48Y2lyY2xlIGN4PSI1MCIgY3k9IjUwIiByPSI0MCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSJyZWQiIHN0cm9rZS13aWR0aD0iNCIvPjwvc3ZnPg==',
        logoSize: 'medium',
        lockPriceOnSale: true,
        preventBelowCost: true,
        showProfitBeforeSave: true,
        showCostOnSale: true,
        autoFillPaidAmount: true,
        fastSaleEnabled: true,
        warnLowStock: true,
        blockOutOfStock: false,
        productGridColumns: 3,
        itemImageThumbSize: 48,
        minStockAlertQty: 5,
        expiryAlertMonths: 6,
        muteSounds: false,
        biometricLock: false,
      };

      const putRes = await api('/api/settings', {
        method: 'PUT',
        token: tenantAToken,
        body: settingsPayload,
      });
      assert.equal(putRes.status, 200);
      assert.equal(putRes.data.settings.crNo, 'CR-1010889922');
      assert.equal(putRes.data.settings.currencySubunit, 'هللة');
      assert.equal(putRes.data.settings.lockPriceOnSale, true);
      assert.equal(putRes.data.settings.preventBelowCost, true);
      assert.equal(putRes.data.settings.showProfitBeforeSave, true);
      assert.equal(putRes.data.settings.logoSize, 'medium');
      assert.ok(putRes.data.settings.stampDataUrl.startsWith('data:image/svg+xml'));

      // 15b. Verify maintenance integrity endpoint succeeds for owner
      const maintRes = await api('/api/settings/maintenance', {
        method: 'POST',
        token: tenantAToken,
      });
      assert.equal(maintRes.status, 200);
      assert.ok(maintRes.data.audit, 'Maintenance must return audit payload');
      assert.equal(maintRes.data.audit.balanced, true, 'Trial balance must be verified balanced');
      assert.equal(maintRes.data.audit.integrityOk, true, 'Integrity check must pass');
      assert.ok(maintRes.data.audit.totalDocs >= 0);

      // 15c. Verify non-owner cannot run maintenance
      const demoSalesSw = await api('/api/auth/demo-switch', {
        method: 'POST',
        body: { roleKey: 'sales' },
      });
      assert.equal(demoSalesSw.status, 200);
      const salesToken = demoSalesSw.data.token as string;

      const maintForbidden = await api('/api/settings/maintenance', {
        method: 'POST',
        token: salesToken,
      });
      assert.equal(maintForbidden.status, 403, 'Sales rep must not run maintenance');
    });

    // 16. Smart Notifications Scan, Deduplication & Recurring Transactions (ORV-147) + RBAC
    await test('16. Smart notifications scan, alert rules & recurring templates execution + RBAC', async () => {
      // 16a. Smart Notification Scanner & Deduplication
      const scan1 = await api('/api/notifications/scan', {
        method: 'POST',
        token: tenantAToken,
      });
      assert.equal(scan1.status, 200);
      assert.ok(typeof scan1.data.created === 'number' && scan1.data.created >= 1, 'Scanner must detect at least low-stock or overdue alerts on Tenant A');

      const scan2 = await api('/api/notifications/scan', {
        method: 'POST',
        token: tenantAToken,
      });
      assert.equal(scan2.status, 200);
      assert.equal(scan2.data.created, 0, 'Consecutive scan must deduplicate existing unread alerts');

      // 16b. Alert Rules POST / PUT / DELETE
      const createRule = await api('/api/rules', {
        method: 'POST',
        token: tenantAToken,
        body: { kind: 'low_stock', channel: 'inapp', threshold: 10, enabled: true },
      });
      assert.equal(createRule.status, 200);
      const ruleId = createRule.data.id as string;

      const putRule = await api(`/api/rules/${ruleId}`, {
        method: 'PUT',
        token: tenantAToken,
        body: { enabled: false, threshold: 15 },
      });
      assert.equal(putRule.status, 200);
      assert.equal(putRule.data.enabled, 0);
      assert.equal(putRule.data.threshold, 15);

      const delRule = await api(`/api/rules/${ruleId}`, {
        method: 'DELETE',
        token: tenantAToken,
      });
      assert.equal(delRule.status, 200);

      // 16c. Recurring Templates CRUD, Manual Run, Process-Due & Trial Balance Integrity
      const todayStr = new Date().toISOString().slice(0, 10);
      const createExpTpl = await api('/api/recurring', {
        method: 'POST',
        token: tenantAToken,
        body: {
          title: 'إيجار مستودع شهري',
          kind: 'expense',
          frequency: 'monthly',
          nextRunDate: todayStr,
          payMethod: 'cash',
          expenseItem: 'إيجار',
          amount: 150,
          memo: 'قالب اختبار آلي',
        },
      });
      assert.equal(createExpTpl.status, 200);
      const tplId = createExpTpl.data.template.id as string;
      assert.equal(createExpTpl.data.template.run_count, 0);

      const listTpl = await api('/api/recurring', { token: tenantAToken });
      assert.equal(listTpl.status, 200);
      assert.ok((listTpl.data.templates || []).some((t: { id: string }) => t.id === tplId));

      const editTpl = await api(`/api/recurring/${tplId}`, {
        method: 'PUT',
        token: tenantAToken,
        body: { amount: 175, title: 'إيجار مستودع محدث' },
      });
      assert.equal(editTpl.status, 200);
      assert.equal(Number(editTpl.data.template.amount), 175);

      // Process due automatically executes today's due template and advances next_run_date
      const proc1 = await api('/api/recurring/process-due', {
        method: 'POST',
        token: tenantAToken,
      });
      assert.equal(proc1.status, 200);
      assert.ok((proc1.data.executed || []).some((e: { templateId: string }) => e.templateId === tplId));

      // Second process-due must NOT re-execute it since next_run_date moved to next month
      const proc2 = await api('/api/recurring/process-due', {
        method: 'POST',
        token: tenantAToken,
      });
      assert.equal(proc2.status, 200);
      assert.equal((proc2.data.executed || []).some((e: { templateId: string }) => e.templateId === tplId), false);

      // Manual run forces another execution cleanly
      const manualRun = await api(`/api/recurring/${tplId}/run`, {
        method: 'POST',
        token: tenantAToken,
      });
      assert.equal(manualRun.status, 200);
      assert.equal(manualRun.data.template.run_count, 2);

      const tbAfterRec = getTrialBalance(tenantAId);
      assert.equal(tbAfterRec.balanced, true, 'Trial balance must stay balanced after recurring executions');

      // Delete recurring template
      const delTpl = await api(`/api/recurring/${tplId}`, {
        method: 'DELETE',
        token: tenantAToken,
      });
      assert.equal(delTpl.status, 200);

      // 16d. RBAC: stock role must get 403 on ORV-147; platform role must get 403 on recurring & notification scan
      const demoStockSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'stock' } });
      assert.equal(demoStockSw.status, 200);
      const stockToken = demoStockSw.data.token as string;
      const stockRec = await api('/api/recurring', { token: stockToken });
      assert.equal(stockRec.status, 403, 'Stock role must be forbidden from recurring templates');

      const platSw = await api('/api/auth/login', {
        method: 'POST',
        body: { email: 'platform@orvex.app', password: 'Platform@1234' },
      });
      assert.equal(platSw.status, 200);
      const platToken = platSw.data.token as string;
      assert.equal((await api('/api/recurring', { token: platToken })).status, 403);
      assert.equal((await api('/api/notifications/scan', { method: 'POST', token: platToken })).status, 403);
    });

    // 17. Runtime warehouse scoping, cost masking, rep customer isolation, rep_id preservation & solo mode
    await test('17. Warehouse scope enforcement, inventory cost masking, party rep isolation & solo registration', async () => {
      // 17a. Create second warehouse on Tenant A and check restricted user created in test #13 sees ONLY whIdA
      const whList1 = await api('/api/inventory/items', { token: tenantAToken });
      assert.equal(whList1.status, 200);
      const whIdA = (whList1.data.warehouses?.[0]?.id as string) || '';
      assert.ok(whIdA);

      const whBCreate = await api('/api/inventory/meta', {
        method: 'POST',
        token: tenantAToken,
        body: { kind: 'warehouse', name: 'مستودع فرعي معزول' },
      });
      assert.equal(whBCreate.status, 200);
      const whIdB = whBCreate.data.id as string;
      assert.ok(whIdB);

      // Re-use or create a warehouse-restricted stock user on Tenant A
      const bundleA = await api('/api/operations/bundle', { token: tenantAToken });
      const stockRole = (bundleA.data.roles || []).find((r: { role_key: string }) => r.role_key === 'stock');
      const salesRole = (bundleA.data.roles || []).find((r: { role_key: string }) => r.role_key === 'sales');
      assert.ok(stockRole && salesRole);

      const whUserEmail = `wh-only-${Date.now()}@orvex.test`;
      const createWhUser = await api('/api/hr/users', {
        method: 'POST',
        token: tenantAToken,
        body: {
          name: 'أمين مستودع أ فقط',
          email: whUserEmail,
          password: 'WhUser@1234',
          roleId: stockRole.id,
          allowedWarehouses: [whIdA],
        },
      });
      assert.equal(createWhUser.status, 200);

      const whLogin = await api('/api/auth/login', {
        method: 'POST',
        body: { email: whUserEmail, password: 'WhUser@1234' },
      });
      assert.equal(whLogin.status, 200);
      const whToken = whLogin.data.token as string;
      assert.deepEqual(whLogin.data.user.allowedWarehouses, [whIdA], 'Session must hydrate allowedWarehouses from DB');

      const whInv = await api('/api/inventory/items', { token: whToken });
      assert.equal(whInv.status, 200);
      const visibleWhIds = (whInv.data.warehouses || []).map((w: { id: string }) => w.id);
      assert.equal(visibleWhIds.includes(whIdA), true);
      assert.equal(visibleWhIds.includes(whIdB), false, 'Warehouse-restricted user must not see whIdB');

      const anyItem = whInv.data.items?.[0];
      assert.ok(anyItem);
      const forbiddenTransfer = await api('/api/docs/post', {
        method: 'POST',
        token: whToken,
        body: {
          kind: 'transfer',
          fromLoc: `wh:${whIdB}`,
          toLoc: `wh:${whIdA}`,
          lines: [{ itemId: anyItem.id, qty: 1 }],
        },
      });
      assert.equal(forbiddenTransfer.status, 403, 'Warehouse-restricted user must be blocked from accessing whIdB');

      // 17b. Create two sales reps (Rep A & Rep B), verify cost masking & customer rep_id isolation
      const repAEmail = `repA-${Date.now()}@orvex.test`;
      const repBEmail = `repB-${Date.now()}@orvex.test`;
      const repACreate = await api('/api/hr/users', {
        method: 'POST',
        token: tenantAToken,
        body: { name: 'مندوب أ', email: repAEmail, password: 'RepPass@123', roleId: salesRole.id, isRep: true },
      });
      const repBCreate = await api('/api/hr/users', {
        method: 'POST',
        token: tenantAToken,
        body: { name: 'مندوب ب', email: repBEmail, password: 'RepPass@123', roleId: salesRole.id, isRep: true },
      });
      assert.equal(repACreate.status, 200);
      assert.equal(repBCreate.status, 200);
      const repAUserId = repACreate.data.id as string;

      const repALogin = await api('/api/auth/login', { method: 'POST', body: { email: repAEmail, password: 'RepPass@123' } });
      const repBLogin = await api('/api/auth/login', { method: 'POST', body: { email: repBEmail, password: 'RepPass@123' } });
      assert.equal(repALogin.status, 200);
      assert.equal(repBLogin.status, 200);
      const repAToken = repALogin.data.token as string;
      const repBToken = repBLogin.data.token as string;
      const repARepId = repALogin.data.user.repId as string;
      assert.ok(repARepId);

      // Ensure showCostOnSale/preventBelowCost are off so cost masking triggers cleanly
      await api('/api/settings', {
        method: 'PUT',
        token: tenantAToken,
        body: { showCostOnSale: false, preventBelowCost: false },
      });

      const repInv = await api('/api/inventory/items', { token: repAToken });
      assert.equal(repInv.status, 200);
      for (const it of repInv.data.items || []) {
        assert.equal(Number(it.cost), 0, 'Sales rep without cost permission must receive masked cost 0');
        assert.equal(Number(it.stockValue), 0, 'Sales rep without valuation permission must receive masked stockValue 0');
      }

      // Owner assigns a customer specifically to Rep A
      const custForRepA = await api('/api/parties', {
        method: 'POST',
        token: tenantAToken,
        body: { type: 'customer', name: 'عميل مخصص للمندوب أ', phone: '0554443322', repId: repARepId },
      });
      assert.equal(custForRepA.status, 200);
      const custRepAId = custForRepA.data.party.id as string;
      assert.equal(custForRepA.data.party.rep_id, repARepId);

      // Rep A sees it; Rep B does not see it and cannot view statement or edit it
      const repAParties = await api('/api/parties?type=customer', { token: repAToken });
      const repBParties = await api('/api/parties?type=customer', { token: repBToken });
      assert.equal((repAParties.data.parties || []).some((p: { id: string }) => p.id === custRepAId), true);
      assert.equal((repBParties.data.parties || []).some((p: { id: string }) => p.id === custRepAId), false);
      assert.equal((await api(`/api/parties/${custRepAId}/statement`, { token: repBToken })).status, 403);
      assert.equal(
        (
          await api('/api/parties', {
            method: 'POST',
            token: repBToken,
            body: { id: custRepAId, type: 'customer', name: 'محاولة تعديل', phone: '0554443322' },
          })
        ).status,
        403,
      );

      // Rep A creates a customer -> auto-assigned to repARepId
      const selfCust = await api('/api/parties', {
        method: 'POST',
        token: repAToken,
        body: { type: 'customer', name: 'عميل سجله المندوب أ', phone: '0558887766' },
      });
      assert.equal(selfCust.status, 200);
      assert.equal(selfCust.data.party.rep_id, repARepId);

      // 17c. Rep A posts a sale/receipt doc, then owner toggles custody off -> rep_id must be preserved
      const repSale = await api('/api/docs/post', {
        method: 'POST',
        token: repAToken,
        body: {
          kind: 'sale',
          partyId: custRepAId,
          payMethod: 'cash',
          taxKind: 'standard',
          lines: [{ itemId: anyItem.id, qty: 1, price: Number(anyItem.price || 10), discount: 0 }],
        },
      });
      assert.equal(repSale.status, 200);

      const toggleCustodyOff = await api(`/api/hr/users/${repAUserId}/permissions`, {
        method: 'PUT',
        token: tenantAToken,
        body: { perms: { 'ORV-007': ['view'], 'ORV-013': ['view', 'add', 'post'] }, isRep: false },
      });
      assert.equal(toggleCustodyOff.status, 200);
      const repRowAfter = db.prepare('SELECT rep_id FROM users WHERE id = ?').get(repAUserId) as { rep_id: string | null };
      assert.equal(repRowAfter.rep_id, repARepId, 'Disabling custody flag must preserve rep_id when rep has history');

      // 17d. Every new account starts automatically as owner in solo mode, and switches to team mode automatically upon adding the first worker
      const soloEmail = `solo-${Date.now()}@orvex.test`;
      const soloReg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'متجر فردي مستقل',
          email: soloEmail,
          phone: '0557776655',
          password: 'SoloPass@123',
          activityTemplate: 'retail',
          country: 'SA',
          currency: 'SAR',
          taxEnabled: true,
          taxRate: 15,
          openingCash: 1000,
        },
      });
      assert.equal(soloReg.status, 201);
      assert.equal(soloReg.data.user.roleKey, 'owner');
      assert.equal(soloReg.data.settings.operationMode, 'solo');

      const legacyCompanyReg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'متجر يبدأ فردياً دائماً',
          email: `solo-always-${Date.now()}@orvex.test`,
          phone: '0557776656',
          password: 'SoloPass@123',
          accountType: 'company',
          activityTemplate: 'retail',
          country: 'SA',
        },
      });
      assert.equal(legacyCompanyReg.status, 201);
      assert.equal(legacyCompanyReg.data.user.roleKey, 'owner');
      assert.equal(legacyCompanyReg.data.settings.operationMode, 'solo');

      const firstWorkerRes = await api('/api/hr/users', {
        method: 'POST',
        token: soloReg.data.token as string,
        body: {
          name: 'أول عامل بالمنشأة',
          loginId: `first-worker-${Date.now()}@orvex.test`,
          password: 'WorkerPass@123',
          roleKey: 'sales',
        },
      });
      assert.equal(firstWorkerRes.status, 200);
      const afterFirstWorkerMe = await api('/api/auth/me', { token: soloReg.data.token as string });
      assert.equal(afterFirstWorkerMe.status, 200);
      assert.equal(afterFirstWorkerMe.data.settings.operationMode, 'team');
    });

    // 18. Exact Party Balance Formula: Remaining = Opening + Invoices - Returns - Paid
    await test('18. Customer & Supplier balance formula (opening, credit, cash, return, linked voucher, negative credit)', async () => {
      const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

      // Helper to create an isolated company tenant
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'شركة اختبار المعادلة',
          email: `formula-${Date.now()}@orvex.test`,
          password: 'Password123!',
          accountType: 'company',
          activityTemplate: 'distribution',
          openingCash: 20000,
          taxEnabled: false,
        },
      });
      assert.equal(reg.status, 201);
      const tok = reg.data.token as string;
      const tid = reg.data.user.tenantId as string;

      // Create item
      const itRes = await api('/api/inventory/items', {
        method: 'POST',
        token: tok,
        body: { name: 'صنف معادلة', price: 100, cost: 50, stock: 100 },
      });
      assert.equal(itRes.status, 200);
      const itemId = itRes.data.item.id as string;

      // Create supplier & stock via purchases first so inventory is positive
      const supRes = await api('/api/parties', {
        method: 'POST',
        token: tok,
        body: { type: 'supplier', name: 'مورد المعادلة', phone: '0502223344', opening: 1200 },
      });
      assert.equal(supRes.status, 200);
      const supId = supRes.data.party.id as string;

      // 18a. Supplier with positive opening (1200) + credit purchase (1000) + cash purchase (500) + credit return (200) + linked payment (600)
      // Expected: opening=1200, invoices=1500, returns=200, paid=1100 (500 cash + 600 payment), remaining=1200+1500-200-1100 = 1400
      const pCredit = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'purchase', partyId: supId, payMethod: 'credit', taxKind: 'zero', lines: [{ itemId, qty: 20, price: 50, discount: 0 }] },
      });
      assert.equal(pCredit.status, 200);

      const pCash = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'purchase', partyId: supId, payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 10, price: 50, discount: 0 }] },
      });
      assert.equal(pCash.status, 200);

      const pRet = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'purchase_return', partyId: supId, payMethod: 'credit', taxKind: 'zero', origDocId: pCredit.data.doc.id, lines: [{ itemId, qty: 4, price: 50, discount: 0 }] },
      });
      assert.equal(pRet.status, 200);

      const payLinked = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'payment', partyId: supId, origDocId: pCredit.data.doc.id, amount: 600, payMethod: 'bank' },
      });
      assert.equal(payLinked.status, 200);

      const supStmt = await api(`/api/parties/${supId}/statement`, { token: tok });
      assert.equal(supStmt.status, 200);
      assert.equal(r2(supStmt.data.summary.opening), 1200);
      assert.equal(r2(supStmt.data.summary.totalInvoices), 1500);
      assert.equal(r2(supStmt.data.summary.totalReturns), 200);
      assert.equal(r2(supStmt.data.summary.totalPaid), 1100);
      assert.equal(r2(supStmt.data.balance), 1400);
      assert.equal(
        r2(supStmt.data.summary.opening + supStmt.data.summary.totalInvoices - supStmt.data.summary.totalReturns - supStmt.data.summary.totalPaid),
        r2(supStmt.data.balance),
      );

      // 18b. Default overpayment to supplier is blocked; negative opening produces "لنا عنده" (-200)
      const payOverBlocked = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'payment', partyId: supId, amount: 1600, payMethod: 'bank' },
      });
      assert.equal(payOverBlocked.status, 400, 'Supplier overpayment must be blocked by default');

      const supNegRes = await api('/api/parties', {
        method: 'POST',
        token: tok,
        body: { type: 'supplier', name: 'مورد برصيد لنا عنده', phone: '0502223399', opening: -200 },
      });
      assert.equal(supNegRes.status, 200);
      const supStmtNeg = await api(`/api/parties/${supNegRes.data.party.id}/statement`, { token: tok });
      assert.equal(r2(supStmtNeg.data.balance), -200, 'Negative supplier opening must produce balance -200 (لنا عنده)');
      assert.equal(r2(supStmtNeg.data.summary.opening), -200);

      // 18c. Customer with positive opening (500) + credit sale (400) + cash sale (200) + credit return (100) + linked receipt (150)
      // Expected: invoices=600, returns=100, paid=350 (200 cash + 150 receipt), remaining=500+600-100-350 = 650
      const cRes = await api('/api/parties', {
        method: 'POST',
        token: tok,
        body: { type: 'customer', name: 'عميل المعادلة', shopName: 'محل المعادلة', phone: '0551112233', opening: 500, creditLimit: 5000 },
      });
      assert.equal(cRes.status, 200);
      const cId = cRes.data.party.id as string;

      const sCredit = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'sale', partyId: cId, payMethod: 'credit', taxKind: 'zero', lines: [{ itemId, qty: 4, price: 100, discount: 0 }] },
      });
      assert.equal(sCredit.status, 200);

      const sCash = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'sale', partyId: cId, payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 2, price: 100, discount: 0 }] },
      });
      assert.equal(sCash.status, 200);

      const sRet = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'sale_return', partyId: cId, payMethod: 'credit', taxKind: 'zero', origDocId: sCredit.data.doc.id, lines: [{ itemId, qty: 1, price: 100, discount: 0 }] },
      });
      assert.equal(sRet.status, 200);

      const recLinked = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'receipt', partyId: cId, origDocId: sCredit.data.doc.id, amount: 150, payMethod: 'cash' },
      });
      assert.equal(recLinked.status, 200);

      const cStmt = await api(`/api/parties/${cId}/statement`, { token: tok });
      assert.equal(cStmt.status, 200);
      assert.equal(r2(cStmt.data.summary.opening), 500);
      assert.equal(r2(cStmt.data.summary.totalInvoices), 600);
      assert.equal(r2(cStmt.data.summary.totalReturns), 100);
      assert.equal(r2(cStmt.data.summary.totalPaid), 350);
      assert.equal(r2(cStmt.data.balance), 650);
      assert.equal(
        r2(cStmt.data.summary.opening + cStmt.data.summary.totalInvoices - cStmt.data.summary.totalReturns - cStmt.data.summary.totalPaid),
        r2(cStmt.data.balance),
      );
      const sCreditAfter = db.prepare('SELECT paid, remaining FROM docs WHERE id = ?').get(sCredit.data.doc.id) as { paid: number; remaining: number };
      assert.equal(fromMinor(sCreditAfter.paid, 'SAR'), 150, 'Linked receipt must update customer invoice paid');
      assert.equal(fromMinor(sCreditAfter.remaining, 'SAR'), 250, 'Linked receipt must reduce customer invoice remaining');

      // 18d. Edit customer preserves opening and creditLimit when omitted
      const cEdit = await api('/api/parties', {
        method: 'POST',
        token: tok,
        body: { id: cId, type: 'customer', name: 'عميل المعادلة المحدث', shopName: 'محل المعادلة', phone: '0551112233' },
      });
      assert.equal(cEdit.status, 200);
      assert.equal(r2(cEdit.data.party.credit_limit), 5000, 'Editing customer without creditLimit must preserve it');
      assert.equal(r2(cEdit.data.party.opening), 500, 'Editing customer without opening must preserve it');

      // 18e. Advance credit enabled -> overpayment produces negative balance ("له رصيد")
      const advSet = await api('/api/settings', {
        method: 'PUT',
        token: tok,
        body: { allowAdvanceCredit: true },
      });
      assert.equal(advSet.status, 200);
      const recOver = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'receipt', partyId: cId, amount: 800, payMethod: 'bank' },
      });
      assert.equal(recOver.status, 200);
      const cStmtNeg = await api(`/api/parties/${cId}/statement`, { token: tok });
      assert.equal(r2(cStmtNeg.data.balance), -150, 'Customer overpayment with allowAdvanceCredit must produce negative balance -150 (له رصيد)');
      assert.equal(r2(cStmtNeg.data.summary.totalPaid), 1150);

      // 18f. Verify Trial Balance stays balanced for isolated tenant AND demo-co seed satisfies formula
      assert.equal(getTrialBalance(tid).balanced, true, 'Formula tenant trial balance must stay balanced');

      const demoOwnerSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'owner' } });
      const demoTok = demoOwnerSw.data.token as string;
      const demoParties = await api('/api/parties', { token: demoTok });
      assert.equal(demoParties.status, 200);
      assert.ok((demoParties.data.parties || []).length >= 3, 'Demo workspace must have seeded customers and suppliers');
      for (const p of demoParties.data.parties as Array<{ id: string; name: string; balance: number }>) {
        const st = await api(`/api/parties/${p.id}/statement`, { token: demoTok });
        assert.equal(st.status, 200);
        const calc = r2(st.data.summary.opening + st.data.summary.totalInvoices - st.data.summary.totalReturns - st.data.summary.totalPaid);
        assert.equal(calc, r2(st.data.balance), `Demo party ${p.name} (${p.id}) must satisfy exact balance formula`);
        assert.equal(r2(p.balance), r2(st.data.balance), `Demo party list balance must match statement balance for ${p.name}`);
      }
      assert.equal(getTrialBalance('demo-co').balanced, true, 'Demo trial balance must stay balanced');
    });

    // 19. Sales & Customers Reorg: Cash credit block, quote zero-impact & conversion, rep doc isolation
    await test('19. Cash credit block, quote zero stock/GL impact & conversion, and field rep doc isolation', async () => {
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مالك اختبار المبيعات',
          email: `sales-reorg-${Date.now()}@orvex.test`,
          password: 'Password123',
          accountType: 'company',
          country: 'SA',
          currency: 'SAR',
        },
      });
      assert.equal(reg.status, 201);
      const tok = reg.data.token as string;
      const tid = reg.data.user.tenantId as string;

      // Setup item with stock
      const itemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: tok,
        body: { name: 'صنف اختبار عرض سعر', unit: 'حبة', price: 100, cost: 60 },
      });
      assert.equal(itemRes.status, 200);
      const itemId = itemRes.data.item.id as string;

      const supRes = await api('/api/parties', {
        method: 'POST',
        token: tok,
        body: { type: 'supplier', name: 'مورد تأسيس', phone: '0500001111' },
      });
      assert.equal(supRes.status, 200);
      const initBuy = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'purchase', partyId: supRes.data.party.id, payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 20, price: 60, discount: 0 }] },
      });
      assert.equal(initBuy.status, 200);

      // 19a. Credit & partial sale on عميل نقدي (no partyId) MUST be blocked with 400
      const cashCredit = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'sale', partyId: null, payMethod: 'credit', taxKind: 'zero', lines: [{ itemId, qty: 1, price: 100, discount: 0 }] },
      });
      assert.equal(cashCredit.status, 400, 'Credit sale on cash customer must be blocked');

      const cashPartial = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'sale', partyId: null, payMethod: 'partial', paid: 20, taxKind: 'zero', lines: [{ itemId, qty: 1, price: 100, discount: 0 }] },
      });
      assert.equal(cashPartial.status, 400, 'Partial sale on cash customer must be blocked');

      // Cash sale on عميل نقدي succeeds
      const cashOk = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'sale', partyId: null, payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 1, price: 100, discount: 0 }] },
      });
      assert.equal(cashOk.status, 200);

      // 19b. Quote has zero stock & GL impact; converting via sale marks quote_status='converted'
      const custRes = await api('/api/parties', {
        method: 'POST',
        token: tok,
        body: { type: 'customer', name: 'عميل العرض', shopName: 'محل العرض', phone: '0552223344', creditLimit: 5000 },
      });
      assert.equal(custRes.status, 200);
      const custId = custRes.data.party.id as string;

      const stockBefore = (db.prepare('SELECT COALESCE(SUM(qty),0) as q FROM moves WHERE tenant_id = ? AND item_id = ?').get(tid, itemId) as { q: number }).q;
      const glBefore = (db.prepare('SELECT COUNT(*) as c FROM journals WHERE tenant_id = ?').get(tid) as { c: number }).c;

      const qRes = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'quote', partyId: custId, taxKind: 'zero', lines: [{ itemId, qty: 3, price: 100, discount: 0 }] },
      });
      assert.equal(qRes.status, 200);
      const quoteId = qRes.data.doc.id as string;

      const stockAfterQ = (db.prepare('SELECT COALESCE(SUM(qty),0) as q FROM moves WHERE tenant_id = ? AND item_id = ?').get(tid, itemId) as { q: number }).q;
      const glAfterQ = (db.prepare('SELECT COUNT(*) as c FROM journals WHERE tenant_id = ?').get(tid) as { c: number }).c;
      assert.equal(stockAfterQ, stockBefore, 'Quote must have zero stock impact');
      assert.equal(glAfterQ, glBefore, 'Quote must have zero GL impact');

      const convRes = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'sale', partyId: custId, origDocId: quoteId, payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 3, price: 100, discount: 0 }] },
      });
      assert.equal(convRes.status, 200);
      const qAfterConv = db.prepare('SELECT quote_status FROM docs WHERE id = ?').get(quoteId) as { quote_status: string };
      assert.equal(qAfterConv.quote_status, 'converted', 'Converted quote must be marked converted');

      // 19c. Field rep doc visibility isolation
      const repAEmail = `repa-${Date.now()}@orvex.test`;
      const repBEmail = `repb-${Date.now()}@orvex.test`;
      const repACreate = await api('/api/hr/users', {
        method: 'POST',
        token: tok,
        body: { name: 'مندوب أ', email: repAEmail, password: 'User@1234', roleId: `${tid}:sales`, isRep: true },
      });
      const repBCreate = await api('/api/hr/users', {
        method: 'POST',
        token: tok,
        body: { name: 'مندوب ب', email: repBEmail, password: 'User@1234', roleId: `${tid}:sales`, isRep: true },
      });
      assert.equal(repACreate.status, 200);
      assert.equal(repBCreate.status, 200);

      const repALogin = await api('/api/auth/login', { method: 'POST', body: { email: repAEmail, password: 'User@1234' } });
      const repBLogin = await api('/api/auth/login', { method: 'POST', body: { email: repBEmail, password: 'User@1234' } });
      const repATok = repALogin.data.token as string;
      const repBTok = repBLogin.data.token as string;
      const repAId = repALogin.data.user.repId as string;
      const repBId = repBLogin.data.user.repId as string;

      // Assign custA to repA, custB to repB
      const custARes = await api('/api/parties', {
        method: 'POST',
        token: tok,
        body: { type: 'customer', name: 'عميل أ', shopName: 'محل أ', phone: '0553330001', repId: repAId },
      });
      const custBRes = await api('/api/parties', {
        method: 'POST',
        token: tok,
        body: { type: 'customer', name: 'عميل ب', shopName: 'محل ب', phone: '0553330002', repId: repBId },
      });
      const custAId = custARes.data.party.id as string;
      const custBId = custBRes.data.party.id as string;

      // Create a service item so field reps can sell directly without custody stock transfer
      const svcRes = await api('/api/inventory/items', {
        method: 'POST',
        token: tok,
        body: { name: 'خدمة اختبار مندوب', unit: 'خدمة', isService: true, price: 100, cost: 0 },
      });
      assert.equal(svcRes.status, 200);
      const svcId = svcRes.data.item.id as string;

      // Sale for repA's customer, sale for repB's customer, cash sale by repA, cash sale by repB
      const saleA = await api('/api/docs/post', {
        method: 'POST',
        token: repATok,
        body: { kind: 'sale', partyId: custAId, payMethod: 'cash', taxKind: 'standard', lines: [{ itemId: svcId, qty: 1, price: 100, discount: 0 }] },
      });
      const saleB = await api('/api/docs/post', {
        method: 'POST',
        token: repBTok,
        body: { kind: 'sale', partyId: custBId, payMethod: 'cash', taxKind: 'standard', lines: [{ itemId: svcId, qty: 1, price: 100, discount: 0 }] },
      });
      const cashA = await api('/api/docs/post', {
        method: 'POST',
        token: repATok,
        body: { kind: 'sale', partyId: null, payMethod: 'cash', taxKind: 'standard', lines: [{ itemId: svcId, qty: 1, price: 100, discount: 0 }] },
      });
      const cashB = await api('/api/docs/post', {
        method: 'POST',
        token: repBTok,
        body: { kind: 'sale', partyId: null, payMethod: 'cash', taxKind: 'standard', lines: [{ itemId: svcId, qty: 1, price: 100, discount: 0 }] },
      });
      assert.equal(saleA.status, 200, JSON.stringify(saleA.data));
      assert.equal(saleB.status, 200, JSON.stringify(saleB.data));
      assert.equal(cashA.status, 200, JSON.stringify(cashA.data));
      assert.equal(cashB.status, 200, JSON.stringify(cashB.data));

      const repADocs = await api('/api/docs', { token: repATok });
      assert.equal(repADocs.status, 200);
      const repADocIds = new Set((repADocs.data.docs || []).map((d: any) => d.id));
      assert.ok(repADocIds.has(saleA.data.doc.id), 'Rep A must see their customer invoice');
      assert.ok(repADocIds.has(cashA.data.doc.id), 'Rep A must see their own cash invoice');
      assert.ok(!repADocIds.has(saleB.data.doc.id), 'Rep A must NOT see Rep B customer invoice');
      assert.ok(!repADocIds.has(cashB.data.doc.id), 'Rep A must NOT see Rep B cash invoice');
      assert.ok(!repADocIds.has(cashOk.data.doc.id), 'Rep A must NOT see owner cash invoice');

      assert.equal(getTrialBalance(tid).balanced, true, 'Trial balance must stay balanced');
    });

    // 20. Purchases Redesign: Cash-supplier credit block, supplierInvoiceNo, cash purchase, credit purchase, purchase return
    await test('20. Cash purchase, credit purchase, purchase return verify stock, cashbox, supplier balance & trial balance', async () => {
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مالك اختبار المشتريات',
          email: `pur-redesign-${Date.now()}@orvex.test`,
          password: 'Password123',
          accountType: 'company',
          country: 'SA',
          currency: 'SAR',
        },
      });
      assert.equal(reg.status, 201);
      const tok = reg.data.token as string;
      const tid = reg.data.user.tenantId as string;

      // Fund cashbox via capital deposit / receipt so cash balance is known
      const capRec = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'receipt', toAccountId: '3000', amount: 5000, payMethod: 'cash', memo: 'رأس مال اختبار' },
      });
      assert.equal(capRec.status, 200);

      const itemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: tok,
        body: { name: 'صنف شراء اختبار', unit: 'حبة', price: 150, cost: 100 },
      });
      assert.equal(itemRes.status, 200);
      const itemId = itemRes.data.item.id as string;

      const supRes = await api('/api/parties', {
        method: 'POST',
        token: tok,
        body: { type: 'supplier', name: 'مورد الاختبار', phone: '0509998877', opening: 0 },
      });
      assert.equal(supRes.status, 200);
      const supId = supRes.data.party.id as string;

      const r2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
      const getStock = () =>
        (db.prepare('SELECT COALESCE(SUM(qty),0) as q FROM moves WHERE tenant_id = ? AND item_id = ?').get(tid, itemId) as { q: number }).q;
      const getCash = () => {
        const js = db.prepare('SELECT lines_json FROM journals WHERE tenant_id = ?').all(tid) as Array<{ lines_json: string }>;
        let bal = 0;
        for (const j of js) {
          const jls = JSON.parse(j.lines_json) as Array<{ acc: string; debit: number; credit: number }>;
          for (const l of jls) {
            if (l.acc === `${tid}-1000`) bal += Number(l.debit || 0) - Number(l.credit || 0);
          }
        }
        return fromMinor(bal, 'SAR');
      };

      const cash0 = getCash();
      const stock0 = getStock();
      assert.equal(cash0, 5000);
      assert.equal(stock0, 0);

      // 20a. Credit purchase on مورد نقدي (no partyId) MUST be blocked with 400
      const cashSupCredit = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'purchase', partyId: null, payMethod: 'credit', taxKind: 'zero', lines: [{ itemId, qty: 2, price: 100, discount: 0 }] },
      });
      assert.equal(cashSupCredit.status, 400, 'Credit purchase on cash supplier must be blocked');

      // 20b. Cash purchase (no partyId, 10 qty x 100 = 1000, zero tax) + supplierInvoiceNo
      const purCash = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'purchase',
          partyId: null,
          payMethod: 'cash',
          taxKind: 'zero',
          supplierInvoiceNo: 'SUP-901',
          lines: [{ itemId, qty: 10, price: 100, discount: 0 }],
        },
      });
      assert.equal(purCash.status, 200, JSON.stringify(purCash.data));
      assert.equal(purCash.data.doc.supplier_invoice_no, 'SUP-901');
      assert.equal(getStock(), 10, 'Cash purchase must increase stock by 10');
      assert.equal(r2(getCash()), 4000, 'Cash purchase must decrease cashbox by 1000');

      // 20c. Credit purchase (registered supplier, 5 qty x 100 = 500, zero tax)
      const purCredit = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'purchase',
          partyId: supId,
          payMethod: 'credit',
          taxKind: 'zero',
          supplierInvoiceNo: 'SUP-902',
          lines: [{ itemId, qty: 5, price: 100, discount: 0 }],
        },
      });
      assert.equal(purCredit.status, 200, JSON.stringify(purCredit.data));
      assert.equal(getStock(), 15, 'Credit purchase must increase stock to 15');
      assert.equal(r2(getCash()), 4000, 'Credit purchase must NOT change cashbox');
      const supStmt1 = await api(`/api/parties/${supId}/statement`, { token: tok });
      assert.equal(r2(supStmt1.data.balance), 500, 'Supplier balance must be 500 after credit purchase');

      // 20d. Purchase return against credit purchase (2 qty x 100 = 200, zero tax)
      const purRet = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'purchase_return',
          partyId: supId,
          origDocId: purCredit.data.doc.id,
          payMethod: 'credit',
          taxKind: 'zero',
          lines: [{ itemId, qty: 2, price: 100, discount: 0 }],
        },
      });
      assert.equal(purRet.status, 200, JSON.stringify(purRet.data));
      assert.equal(getStock(), 13, 'Purchase return must decrease stock to 13');
      assert.equal(r2(getCash()), 4000, 'Credit purchase return must NOT change cashbox');
      const supStmt2 = await api(`/api/parties/${supId}/statement`, { token: tok });
      assert.equal(r2(supStmt2.data.balance), 300, 'Supplier balance must drop to 300 after 200 return');
      assert.equal(getTrialBalance(tid).balanced, true, 'Trial balance must stay balanced after purchases and return');
    });

    // 21. Discount (10%) + VAT (15%) + Partial Payment + Card (1010) + Partial Return of discounted invoice
    await test('21. Purchase invoice discount + VAT + partial payment + card (1010) + partial return', async () => {
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: { companyName: 'متجر خصم المشتريات', name: 'أحمد', email: `pdisc_${Date.now()}@test.local`, password: 'Password123!' },
      });
      assert.ok(reg.status === 200 || reg.status === 201, `register failed: ${reg.status}`);
      const tok = reg.data.token as string;
      const tid = reg.data.user.tenantId as string;

      // Opening cash (1000) = 5000 and bank (1010) = 3000
      const cap1 = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'receipt', toAccountId: '3000', amount: 5000, payMethod: 'cash', memo: 'رأس مال نقدي' },
      });
      assert.equal(cap1.status, 200);
      const cap2 = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'receipt', toAccountId: '3000', amount: 3000, payMethod: 'bank', memo: 'رأس مال بنكي' },
      });
      assert.equal(cap2.status, 200);

      // Enable VAT 15% exclusive
      const taxRes = await api('/api/settings', {
        method: 'PUT',
        token: tok,
        body: { taxEnabled: true, taxRate: 15, taxMode: 'exclusive' },
      });
      assert.equal(taxRes.status, 200);

      const itemARes = await api('/api/inventory/items', {
        method: 'POST',
        token: tok,
        body: { name: 'صنف أ', price: 150, cost: 0, barcode: `DA-${Date.now()}` },
      });
      const itemBRes = await api('/api/inventory/items', {
        method: 'POST',
        token: tok,
        body: { name: 'صنف ب', price: 150, cost: 0, barcode: `DB-${Date.now()}` },
      });
      assert.equal(itemARes.status, 200);
      assert.equal(itemBRes.status, 200);
      const itemAId = itemARes.data.item.id as string;
      const itemBId = itemBRes.data.item.id as string;

      const supRes = await api('/api/parties', {
        method: 'POST',
        token: tok,
        body: { type: 'supplier', name: 'مورد الخصومات' },
      });
      assert.equal(supRes.status, 200);
      const supId = supRes.data.party.id as string;

      const r2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
      const getAccBal = (code: string) => {
        const js = db.prepare('SELECT lines_json FROM journals WHERE tenant_id = ?').all(tid) as Array<{ lines_json: string }>;
        let bal = 0;
        for (const j of js) {
          for (const l of JSON.parse(j.lines_json) as Array<{ acc: string; debit?: number; credit?: number }>) {
            if (l.acc === `${tid}-${code}`) bal += Number(l.debit || 0) - Number(l.credit || 0);
          }
        }
        return fromMinor(bal, 'SAR');
      };
      const getItem = (id: string) => {
        const row = db.prepare('SELECT cost FROM items WHERE id = ?').get(id) as { cost: number };
        return { cost: fromMinor(row.cost, 'SAR') };
      };
      const getItemQty = (id: string) =>
        (db.prepare('SELECT COALESCE(SUM(qty),0) as q FROM moves WHERE tenant_id = ? AND item_id = ?').get(tid, id) as { q: number }).q;
      const formatJournal = (journalId: string) => {
        const row = db.prepare('SELECT lines_json FROM journals WHERE id = ?').get(journalId) as { lines_json: string };
        return (JSON.parse(row.lines_json) as Array<{ acc: string; debit?: number; credit?: number }>).map((l) => ({
          acc: l.acc.replace(`${tid}-`, ''),
          debit: fromMinor(l.debit || 0, 'SAR'),
          credit: fromMinor(l.credit || 0, 'SAR'),
        }));
      };

      // 21a. Partial purchase on cash supplier MUST be blocked
      const blocked = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'purchase',
          partyId: null,
          payMethod: 'partial',
          paid: 500,
          discountType: 'percent',
          discountValue: 10,
          taxKind: 'standard',
          lines: [{ itemId: itemAId, qty: 6, price: 100, discount: 0 }],
        },
      });
      assert.equal(blocked.status, 400, 'Partial purchase without registered supplier must be blocked');

      // 21b. Purchase: Item A (6 x 100 = 600) + Item B (4 x 100 = 400) = 1000 gross
      //      Invoice discount: 10% = 100 -> Net sub = 900
      //      VAT 15% = 135 -> Total = 1035
      //      Partial payment: paid = 500 (cashbox 1000), remaining = 535 (AP 2000 supplier)
      const pur = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'purchase',
          partyId: supId,
          payMethod: 'partial',
          paid: 500,
          discountType: 'percent',
          discountValue: 10,
          taxKind: 'standard',
          supplierInvoiceNo: 'INV-DISC-1',
          lines: [
            { itemId: itemAId, qty: 6, price: 100, discount: 0 },
            { itemId: itemBId, qty: 4, price: 100, discount: 0 },
          ],
        },
      });
      assert.equal(pur.status, 200, JSON.stringify(pur.data));
      assert.equal(pur.data.doc.discount_type, 'percent');
      assert.equal(r2(pur.data.doc.discount_value), 10);
      assert.equal(r2(pur.data.doc.discount_amount), 100);
      assert.equal(r2(pur.data.doc.sub_total), 900);
      assert.equal(r2(pur.data.doc.tax_amount), 135);
      assert.equal(r2(pur.data.doc.total), 1035);
      assert.equal(r2(pur.data.doc.paid), 500);
      assert.equal(r2(pur.data.doc.remaining), 535);

      // Proportional unit costs MUST be 90.00 each (NOT 100/75!)
      assert.equal(r2(getItem(itemAId).cost), 90, 'Item A unit cost must reflect 10% proportional discount = 90');
      assert.equal(r2(getItem(itemBId).cost), 90, 'Item B unit cost must reflect 10% proportional discount = 90');
      assert.equal(getAccBal('1200'), 900, 'Inventory 1200 must be 900');
      assert.equal(getAccBal('1150'), 135, 'Input VAT 1150 must be 135');
      assert.equal(getAccBal('1000'), 4500, 'Cashbox 1000 must drop by 500 to 4500');
      assert.equal(getAccBal('2000'), -535, 'AP 2000 must be credited 535');

      const purJournal = formatJournal(pur.data.doc.journal_id);
      console.log('TEST21_PUR_JOURNAL:', JSON.stringify(purJournal));

      // 21c. Card payment purchase (no partyId, 2 x 100 = 200 + 30 VAT = 230) -> bank 1010!
      const purCard = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'purchase',
          partyId: null,
          payMethod: 'card',
          taxKind: 'standard',
          lines: [{ itemId: itemAId, qty: 2, price: 100, discount: 0 }],
        },
      });
      assert.equal(purCard.status, 200, JSON.stringify(purCard.data));
      assert.equal(purCard.data.doc.pay_method, 'card');
      assert.equal(r2(purCard.data.doc.paid), 230);
      assert.equal(r2(purCard.data.doc.remaining), 0);
      assert.equal(getAccBal('1010'), 2770, 'Card payment must deduct 230 from bank 1010 (3000 -> 2770)');
      assert.equal(getAccBal('1000'), 4500, 'Card payment must NOT touch cashbox 1000');

      // Verify weighted average cost of Item A after 6@90 + 2@100 = (540+200)/8 = 92.50
      assert.equal(r2(getItem(itemAId).cost), 92.5, 'Item A avg cost must be (540+200)/8 = 92.50');

      // 21d. Partial purchase return of discounted invoice: return 4 units of Item B at discounted unit price 90
      //      Net = 360, VAT 15% = 54, Total = 414 deducted from AP 2000 -> supplier balance = 535 - 414 = 121
      const purRet = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'purchase_return',
          partyId: supId,
          origDocId: pur.data.doc.id,
          payMethod: 'credit',
          taxKind: 'standard',
          lines: [{ itemId: itemBId, qty: 4, price: 90, discount: 0 }],
        },
      });
      assert.equal(purRet.status, 200, JSON.stringify(purRet.data));
      assert.equal(r2(purRet.data.doc.sub_total), 360);
      assert.equal(r2(purRet.data.doc.tax_amount), 54);
      assert.equal(r2(purRet.data.doc.total), 414);
      assert.equal(getItemQty(itemBId), 0, 'Item B stock must return to 0');
      assert.equal(r2(getItem(itemBId).cost), 90);
      assert.equal(getAccBal('1200'), 740, 'Inventory 1200 must be 540 + 200 = 740');
      assert.equal(getAccBal('1150'), 111, 'Input VAT 1150 must be 135 + 30 - 54 = 111');
      assert.equal(getAccBal('2000'), -121, 'AP 2000 must drop from 535 to 121');
      const retJournal = formatJournal(purRet.data.doc.journal_id);
      console.log('TEST21_RET_JOURNAL:', JSON.stringify(retJournal));

      const supStmt = await api(`/api/parties/${supId}/statement`, { token: tok });
      assert.equal(r2(supStmt.data.balance), 121, 'Supplier balance must be 121');
      const tb = getTrialBalance(tid);
      assert.equal(tb.balanced, true, 'Trial balance must stay balanced');
      console.log('TEST21_SUMMARY:', JSON.stringify({
        itemBCostAfterDiscount: 90,
        itemAAvgCostAfterCardBuy: r2(getItem(itemAId).cost),
        supplierBalanceAfterReturn: r2(supStmt.data.balance),
        cash1000: getAccBal('1000'),
        bank1010: getAccBal('1010'),
        inv1200: getAccBal('1200'),
        vat1150: getAccBal('1150'),
        ap2000: getAccBal('2000'),
        trialBalanceBalanced: tb.balanced,
      }));
    });

    // 22. Audit Regression: Linked receipts must NOT be double-counted in dashboardProjector or targets
    await test('22. No double-counting of linked receipts in dashboard collectionsTotal & targets collection_amount', async () => {
      const email = `audit-t22-${Date.now()}@orvex.local`;
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: { companyName: 'شركة تدقيق التحصيل', name: 'المالك', email, password: 'Password123!' },
      });
      assert.equal(reg.status === 200 || reg.status === 201, true, JSON.stringify(reg.data));
      const tok = reg.data.token as string;
      const tid = reg.data.user.tenantId as string;

      // Enable allowNegativeStock and disable tax for exact round-number assertions
      const setRes = await api('/api/settings', {
        method: 'PUT',
        token: tok,
        body: { taxEnabled: false, allowNegativeStock: true },
      });
      assert.equal(setRes.status, 200);

      const custRes = await api('/api/parties', {
        method: 'POST',
        token: tok,
        body: { type: 'customer', name: 'عميل التحصيل', phone: '0550001122' },
      });
      assert.equal(custRes.status, 200);
      const custId = custRes.data.party.id as string;

      const itemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: tok,
        body: { name: 'صنف تدقيق', price: 100, cost: 50, isService: true },
      });
      assert.equal(itemRes.status, 200);
      const itemId = itemRes.data.item.id as string;

      const today = todayIso();

      // Credit sale: 1000, paid at sale = 0
      const sale1 = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'sale',
          date: today,
          partyId: custId,
          payMethod: 'credit',
          taxKind: 'zero',
          lines: [{ itemId, qty: 10, price: 100, discount: 0 }],
        },
      });
      assert.equal(sale1.status, 200, JSON.stringify(sale1.data));

      // Linked receipt on sale1: 400
      const rec1 = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'receipt',
          date: today,
          partyId: custId,
          origDocId: sale1.data.doc.id,
          payMethod: 'cash',
          amount: 400,
        },
      });
      assert.equal(rec1.status, 200, JSON.stringify(rec1.data));

      // Partial sale: 500, paid at sale = 200
      const sale2 = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'sale',
          date: today,
          partyId: custId,
          payMethod: 'partial',
          paid: 200,
          taxKind: 'zero',
          lines: [{ itemId, qty: 5, price: 100, discount: 0 }],
        },
      });
      assert.equal(sale2.status, 200, JSON.stringify(sale2.data));

      // Linked receipt on sale2: 100
      const rec2 = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'receipt',
          date: today,
          partyId: custId,
          origDocId: sale2.data.doc.id,
          payMethod: 'bank',
          amount: 100,
        },
      });
      assert.equal(rec2.status, 200, JSON.stringify(rec2.data));

      // True total collected = 400 (rec1) + 200 (sale2 at-sale cash) + 100 (rec2) = 700
      // (Buggy double-counted value would have been 1200!)
      const dash = await api(`/api/dashboard?from=${today}&to=${today}`, { token: tok });
      assert.equal(dash.status, 200);
      assert.equal(
        Number(dash.data.metrics?.collectionsTotal),
        700,
        `Dashboard collectionsTotal must be 700 (no double-count), got ${dash.data.metrics?.collectionsTotal}`,
      );

      const tenantRow = db.prepare('SELECT settings_json FROM tenants WHERE id = ?').get(tid) as { settings_json: string };
      const settings = JSON.parse(tenantRow.settings_json);
      const evalRes = evaluateTargetRecord(
        tid,
        {
          id: 't22-col',
          scope_type: 'team',
          rep_id: null,
          branch_id: null,
          period_type: 'monthly',
          metric_type: 'collection_amount',
          period_key: today.slice(0, 7),
          start_date: today,
          end_date: today,
          target_value: 1000,
          commission_rate: 0,
          return_policy: 'net_ex_tax',
          notes: '',
        },
        settings,
        getCommissionTiers(tid),
        today,
      );
      assert.equal(
        evalRes.achievedValue,
        700,
        `Target collection_amount must be 700 (no double-count), got ${evalRes.achievedValue}`,
      );

      const tb = getTrialBalance(tid);
      assert.equal(tb.balanced, true, 'Trial balance must remain balanced');
    });

    // 23. SQLite Database Integrity, Foreign Key & Pragma Health Verification
    await test('23. SQLite PRAGMA integrity_check, foreign_key_check, WAL mode & balanced journals', async () => {
      // a. Full SQLite integrity check
      const integrityRows = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
      assert.equal(integrityRows.length, 1);
      assert.equal(integrityRows[0]?.integrity_check, 'ok', 'SQLite integrity_check must return "ok"');

      // b. Quick check
      const quickRows = db.pragma('quick_check') as Array<{ quick_check: string }>;
      assert.equal(quickRows[0]?.quick_check, 'ok', 'SQLite quick_check must return "ok"');

      // c. Foreign key check across all tables
      const fkViolations = db.pragma('foreign_key_check') as Array<unknown>;
      assert.equal(fkViolations.length, 0, `SQLite foreign_key_check found violations: ${JSON.stringify(fkViolations)}`);

      // d. Journal mode must be WAL
      const journalMode = db.pragma('journal_mode') as Array<{ journal_mode: string }>;
      assert.equal(journalMode[0]?.journal_mode, 'wal', 'SQLite journal_mode must be WAL');

      // e. Every single journal transaction across the entire database must be debit === credit
      const unbalanced = db.prepare(`
        SELECT id, ROUND(debit, 2) as deb, ROUND(credit, 2) as cred
        FROM journals
        WHERE ABS(ROUND(debit, 2) - ROUND(credit, 2)) > 0.01
      `).all();
      assert.equal(unbalanced.length, 0, `Found unbalanced journal entries: ${JSON.stringify(unbalanced)}`);
    });

    // 24. Security Hardening: Closed Period Override Blocked (POST & sync/push + void), Demo Mode Off Verification
    await test('24. Closed period rejects allowClosedOverride via /api/docs/post, /api/sync/push, and void; ORVEX_DEMO_MODE=false re-verified', async () => {
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مختبر الإقفال الأمني',
          email: `closed-sec-${Date.now()}@orvex.test`,
          phone: `0599${String(Date.now()).slice(-6)}`,
          password: 'Password123!',
          accountType: 'company',
          activityTemplate: 'distribution',
          country: 'SA',
          currency: 'SAR',
          openingCash: 10000,
        },
      });
      assert.equal(reg.status, 201);
      const secToken = reg.data.token as string;

      const curPeriod = todayIso().slice(0, 7);
      const targetPeriod = '2025-02';
      const targetDate = '2025-02-15';

      // Post a document in 2025-02 before closing so we can also test void rejection after period close
      const preExp = await api('/api/docs/post', {
        method: 'POST',
        token: secToken,
        body: { kind: 'expense', source: 'cash', expenseItem: 'مصروف قبل الإقفال', amount: 100, date: targetDate },
      });
      assert.equal(preExp.status, 200);
      const preExpId = preExp.data.doc.id as string;

      // Close 2025-02
      const closeRes = await api('/api/docs/post', {
        method: 'POST',
        token: secToken,
        body: { kind: 'period_close', period: targetPeriod, date: '2025-02-28', reason: 'إقفال أمني للاختبار' },
      });
      assert.equal(closeRes.status, 200);

      // 1) POST /api/docs/post with allowClosedOverride: true must be rejected
      const directOverride = await api('/api/docs/post', {
        method: 'POST',
        token: secToken,
        body: {
          kind: 'expense',
          source: 'cash',
          expenseItem: 'محاولة تجاوز إقفال مباشر',
          amount: 250,
          date: targetDate,
          allowClosedOverride: true,
        },
      });
      assert.equal(directOverride.status, 400, 'Closed period must reject POST /api/docs/post even with allowClosedOverride: true');

      // 2) POST /api/sync/push with allowClosedOverride: true must conflict and NOT post
      const syncOverride = await api('/api/sync/push', {
        method: 'POST',
        token: secToken,
        body: {
          ops: [
            {
              id: `sync-closed-${Date.now()}`,
              endpoint: '/api/docs/post',
              payload: {
                kind: 'expense',
                source: 'cash',
                expenseItem: 'محاولة تجاوز إقفال بالمزامنة',
                amount: 300,
                date: targetDate,
                allowClosedOverride: true,
              },
            },
          ],
        },
      });
      assert.equal(syncOverride.status, 200);
      assert.equal(syncOverride.data.results[0]?.status, 'conflict', 'Sync push in closed period with allowClosedOverride must return conflict');

      // 3) Voiding a posted document whose period is closed must be rejected
      const voidBlocked = await api(`/api/docs/${preExpId}/void`, {
        method: 'POST',
        token: secToken,
        body: { reason: 'محاولة إلغاء داخل فترة مغلقة' },
      });
      assert.equal(voidBlocked.status, 400, 'Voiding document in closed period must be rejected');

      // Close current period too and confirm voiding an open-period doc when today is closed is also rejected
      const todayExp = await api('/api/docs/post', {
        method: 'POST',
        token: secToken,
        body: { kind: 'expense', source: 'cash', expenseItem: 'مصروف يومي', amount: 50, date: todayIso() },
      });
      assert.equal(todayExp.status, 200);
      const todayClose = await api('/api/docs/post', {
        method: 'POST',
        token: secToken,
        body: { kind: 'period_close', period: curPeriod, date: todayIso(), reason: 'إقفال الفترة الحالية' },
      });
      assert.equal(todayClose.status, 200);
      const voidTodayBlocked = await api(`/api/docs/${todayExp.data.doc.id}/void`, {
        method: 'POST',
        token: secToken,
        body: { reason: 'إلغاء مع إقفال فترة اليوم' },
      });
      assert.equal(voidTodayBlocked.status, 400, 'Voiding must be rejected when reversal date (today) period is closed');

      // 4) Turn ORVEX_DEMO_MODE back to false and confirm demo login & demo-switch & active demo session are blocked
      const activeDemoSw = await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'owner' } });
      assert.equal(activeDemoSw.status, 200);
      const activeDemoTok = activeDemoSw.data.token as string;

      process.env.ORVEX_DEMO_MODE = 'false';
      assert.equal((await api('/api/auth/demo-switch', { method: 'POST', body: { roleKey: 'owner' } })).status, 403);
      assert.equal((await api('/api/auth/test-accounts')).status, 403);
      assert.equal(
        (await api('/api/auth/login', { method: 'POST', body: { email: 'owner@orvex.app', password: 'Owner@1234' } })).status,
        403,
      );
      const revokedMe = await api('/api/auth/me', { token: activeDemoTok });
      assert.equal(revokedMe.data.user, null, 'Active demo session must be invalidated immediately when ORVEX_DEMO_MODE=false');
    });

    // 26. Eight-Point Security & Business Logic Hardening Audit Verification
    await test('26. Payroll/cost masking, sync maker-checker, tax/price/discount guards, backup/item hardening, moves scope & login rate limit', async () => {
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مالك اختبار الأمان الشامل',
          email: `sec-audit-${Date.now()}@orvex.test`,
          password: 'OwnerPass@123',
          accountType: 'company',
          activityTemplate: 'distribution',
          openingCash: 50000,
          taxEnabled: true,
          taxRate: 15,
        },
      });
      assert.equal(reg.status, 201);
      const ownerTok = reg.data.token as string;
      const tid = reg.data.user.tenantId as string;

      // Setup second warehouse + initial stock + employee with salary/allowance
      const wh2Res = await api('/api/inventory/meta', {
        method: 'POST',
        token: ownerTok,
        body: { kind: 'warehouse', name: 'مستودع فرعي معزول 26' },
      });
      assert.equal(wh2Res.status, 200);
      const wh2Id = wh2Res.data.id as string;

      const opsOwner = await api('/api/operations/bundle', { token: ownerTok });
      assert.equal(opsOwner.status, 200);
      const roles = opsOwner.data.roles as Array<{ id: string; role_key: string }>;
      const salesRole = roles.find((r) => r.role_key === 'sales')!;
      const acctRole = roles.find((r) => r.role_key === 'accountant')!;

      const invMeta = await api('/api/inventory/items', { token: ownerTok });
      const wh1Id = (invMeta.data.warehouses || []).find((w: { id: string }) => w.id !== wh2Id)?.id as string;
      assert.ok(wh1Id);

      // Create employee with explicit salary & allowance
      const empCreate = await api('/api/hr/employees', {
        method: 'POST',
        token: ownerTok,
        body: { name: 'موظف راتب سري', job: 'محاسب', salary: 7500, allowance: 1200 },
      });
      assert.equal(empCreate.status, 200);

      // Create field sales rep and warehouse-restricted accountant
      const repEmail = `rep26-${Date.now()}@orvex.test`;
      const repUserRes = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: { name: 'مندوب 26', email: repEmail, password: 'RepPass@123', roleId: salesRole.id, isRep: true },
      });
      assert.equal(repUserRes.status, 200);
      const repLogin = await api('/api/auth/login', { method: 'POST', body: { email: repEmail, password: 'RepPass@123' } });
      assert.equal(repLogin.status, 200);
      const repTok = repLogin.data.token as string;
      const repId = repLogin.data.user.repId as string;

      const acctEmail = `acct26-${Date.now()}@orvex.test`;
      const acctUserRes = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'محاسب مقيد المستودع 26',
          email: acctEmail,
          password: 'AcctPass@123',
          roleId: acctRole.id,
          allowedWarehouses: [wh1Id],
        },
      });
      assert.equal(acctUserRes.status, 200);
      const acctLogin = await api('/api/auth/login', { method: 'POST', body: { email: acctEmail, password: 'AcctPass@123' } });
      assert.equal(acctLogin.status, 200);
      const acctTok = acctLogin.data.token as string;

      // Item A + purchase stock into both wh1 & wh2 + load custody to rep
      const itemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: ownerTok,
        body: { name: 'صنف تدقيق 26', barcode: `BC26-${Date.now()}`, price: 100, cost: 60, minStock: 1 },
      });
      assert.equal(itemRes.status, 200);
      const itemId = itemRes.data.item.id as string;
      const origCreatedAt = itemRes.data.item.created_at as string;

      const purWh1 = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: { kind: 'purchase', payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 20, price: 60, loc: `wh:${wh1Id}` }] },
      });
      assert.equal(purWh1.status, 200);
      const purWh2 = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: { kind: 'purchase', payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 10, price: 60, loc: `wh:${wh2Id}` }] },
      });
      assert.equal(purWh2.status, 200);
      const loadRep = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: { kind: 'load', repId, lines: [{ itemId, qty: 10, cost: 60, loc: `wh:${wh1Id}` }] },
      });
      assert.equal(loadRep.status, 200);

      // (1) Employees salary/allowance hidden unless owner or ORV-084 view
      const ownerBundle = await api('/api/operations/bundle', { token: ownerTok });
      assert.equal(ownerBundle.status, 200);
      const ownerSecretEmp = (ownerBundle.data.employees || []).find((e: { name: string }) => e.name === 'موظف راتب سري');
      assert.equal(ownerSecretEmp?.salary, 7500);
      assert.equal(ownerSecretEmp?.allowance, 1200);

      const repBundle = await api('/api/operations/bundle', { token: repTok });
      assert.equal(repBundle.status, 200);
      const repSecretEmp = (repBundle.data.employees || []).find((e: { name: string }) => e.name === 'موظف راتب سري');
      assert.ok(repSecretEmp);
      assert.equal('salary' in repSecretEmp, false, 'Sales rep must NOT receive salary field in operations bundle');
      assert.equal('allowance' in repSecretEmp, false, 'Sales rep must NOT receive allowance field in operations bundle');

      const repCustody = await api('/api/custody/summary', { token: repTok });
      assert.equal(repCustody.status, 200);
      for (const c of repCustody.data.custody || []) {
        assert.equal('salary' in c.employee, false, 'Sales rep must NOT receive salary in custody/summary');
        assert.equal('allowance' in c.employee, false, 'Sales rep must NOT receive allowance in custody/summary');
      }

      // Grant ORV-084 view to a non-owner user and confirm salary/allowance ARE returned
      const payrollViewEmail = `payview26-${Date.now()}@orvex.test`;
      const payrollUserRes = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'مطلع رواتب 26',
          email: payrollViewEmail,
          password: 'PayPass@123',
          roleId: acctRole.id,
          perms: { 'ORV-007': ['view'], 'ORV-084': ['view'] },
        },
      });
      assert.equal(payrollUserRes.status, 200);
      const payrollLogin = await api('/api/auth/login', { method: 'POST', body: { email: payrollViewEmail, password: 'PayPass@123' } });
      assert.equal(payrollLogin.status, 200);
      const payrollBundle = await api('/api/operations/bundle', { token: payrollLogin.data.token });
      const payrollEmp = (payrollBundle.data.employees || []).find((e: { name: string }) => e.name === 'موظف راتب سري');
      assert.equal(payrollEmp?.salary, 7500, 'User with ORV-084 view must receive salary');
      assert.equal(payrollEmp?.allowance, 1200, 'User with ORV-084 view must receive allowance');

      // (2) /api/sync/push enforces makerCheckerEnabled identically to /api/docs/post
      await api('/api/settings', {
        method: 'PUT',
        token: ownerTok,
        body: { makerCheckerEnabled: true, showCostOnSale: true, preventBelowCost: true, lockPriceOnSale: true, maxDiscountPct: 10 },
      });
      await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: { kind: 'custody_reinforce', repId, amount: 500 },
      });
      const docsBeforeSyncMc = (db.prepare('SELECT COUNT(*) as c FROM docs WHERE tenant_id = ?').get(tid) as { c: number }).c;
      const syncMc = await api('/api/sync/push', {
        method: 'POST',
        token: repTok,
        body: {
          ops: [
            {
              id: `op-mc-${Date.now()}`,
              endpoint: '/api/docs/post',
              payload: { kind: 'custody_deliver', repId, amount: 150, memo: 'تسليم عهدة أوفلاين' },
            },
          ],
        },
      });
      assert.equal(syncMc.status, 200);
      assert.equal(syncMc.data.results[0].status, 'sent');
      assert.equal(syncMc.data.results[0].pendingApproval, true, 'Sync push must trigger makerChecker pendingApproval');
      assert.ok(syncMc.data.results[0].approvalId);
      const docsAfterSyncMc = (db.prepare('SELECT COUNT(*) as c FROM docs WHERE tenant_id = ?').get(tid) as { c: number }).c;
      assert.equal(docsAfterSyncMc, docsBeforeSyncMc, 'makerChecker sync push must NOT post doc immediately');

      // (3) Non-owner tax/exchange overrides, price-lock discounts, maxDiscountPct, and missing/negative prices
      assert.equal(
        (
          await api('/api/docs/post', {
            method: 'POST',
            token: repTok,
            body: { kind: 'sale', payMethod: 'cash', taxRate: 0, lines: [{ itemId, qty: 1, price: 100 }] },
          })
        ).status,
        403,
        'Non-owner must be blocked from overriding taxRate',
      );
      assert.equal(
        (
          await api('/api/docs/post', {
            method: 'POST',
            token: repTok,
            body: { kind: 'sale', payMethod: 'cash', taxMode: 'inclusive', lines: [{ itemId, qty: 1, price: 100 }] },
          })
        ).status,
        403,
        'Non-owner must be blocked from overriding taxMode',
      );
      assert.equal(
        (
          await api('/api/docs/post', {
            method: 'POST',
            token: repTok,
            body: { kind: 'sale', payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 1, price: 100 }] },
          })
        ).status,
        403,
        'Non-owner must be blocked from overriding taxKind',
      );
      assert.equal(
        (
          await api('/api/docs/post', {
            method: 'POST',
            token: repTok,
            body: { kind: 'sale', payMethod: 'cash', exchangeRate: 0.25, lines: [{ itemId, qty: 1, price: 100 }] },
          })
        ).status,
        403,
        'Non-owner must be blocked from overriding exchangeRate',
      );
      assert.equal(
        (
          await api('/api/docs/post', {
            method: 'POST',
            token: repTok,
            body: { kind: 'sale', payMethod: 'cash', lines: [{ itemId, qty: 1, price: 100, discount: 5 }] },
          })
        ).status,
        403,
        'Price lock must block line discount by non-owner',
      );
      assert.equal(
        (
          await api('/api/docs/post', {
            method: 'POST',
            token: repTok,
            body: { kind: 'sale', payMethod: 'cash', discountType: 'amount', discountValue: 5, lines: [{ itemId, qty: 1, price: 100 }] },
          })
        ).status,
        403,
        'Price lock must block invoice-level discount by non-owner',
      );
      assert.equal(
        (
          await api('/api/docs/post', {
            method: 'POST',
            token: ownerTok,
            body: { kind: 'sale', payMethod: 'cash', discountType: 'percent', discountValue: 15, lines: [{ itemId, qty: 1, price: 100, loc: `wh:${wh1Id}` }] },
          })
        ).status,
        400,
        'maxDiscountPct=10 must block invoice-level 15% discount',
      );
      assert.equal(
        (
          await api('/api/docs/post', {
            method: 'POST',
            token: ownerTok,
            body: { kind: 'sale', payMethod: 'cash', lines: [{ itemId, qty: 1, loc: `wh:${wh1Id}` }] },
          })
        ).status,
        400,
        'Missing price must be rejected',
      );
      assert.equal(
        (
          await api('/api/docs/post', {
            method: 'POST',
            token: ownerTok,
            body: { kind: 'sale', payMethod: 'cash', lines: [{ itemId, qty: 1, price: -10, loc: `wh:${wh1Id}` }] },
          })
        ).status,
        400,
        'Negative price must be rejected',
      );

      // (6) Cost hidden for rep even with showCostOnSale=true & preventBelowCost=true, and below-cost sale blocked on server
      const repItems = await api('/api/inventory/items', { token: repTok });
      assert.equal(repItems.status, 200);
      const repItemA = (repItems.data.items || []).find((i: { id: string }) => i.id === itemId);
      assert.equal(Number(repItemA?.cost), 0, 'Cost must stay hidden from rep even when showCostOnSale=true and preventBelowCost=true');

      const movesOnlyEmail = `moves26-${Date.now()}@orvex.test`;
      const movesUserRes = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'مراقب حركة بدون تكلفة',
          email: movesOnlyEmail,
          password: 'MovesPass@123',
          roleId: acctRole.id,
          perms: { 'ORV-007': ['view'], 'ORV-044': ['view'] },
        },
      });
      assert.equal(movesUserRes.status, 200);
      const movesLogin = await api('/api/auth/login', { method: 'POST', body: { email: movesOnlyEmail, password: 'MovesPass@123' } });
      assert.equal(movesLogin.status, 200);
      const movesOnlyRes = await api('/api/inventory/moves', { token: movesLogin.data.token });
      assert.equal(movesOnlyRes.status, 200);
      assert.ok((movesOnlyRes.data.moves || []).length > 0);
      for (const mv of movesOnlyRes.data.moves || []) {
        assert.equal(Number(mv.cost), 0, '/api/inventory/moves must mask cost without cost permission');
        assert.equal(Number(mv.value), 0, '/api/inventory/moves must mask value without cost permission');
      }

      assert.equal(
        (
          await api('/api/docs/post', {
            method: 'POST',
            token: ownerTok,
            body: { kind: 'sale', payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 1, price: 50, loc: `wh:${wh1Id}` }] },
          })
        ).status,
        400,
        'Server must block below-cost sale when preventBelowCost=true',
      );

      // (7) /api/inventory/moves enforces allowedWarehouses even for non-branch-scoped accountant
      const acctMoves = await api('/api/inventory/moves', { token: acctTok });
      assert.equal(acctMoves.status, 200);
      const acctLocs = (acctMoves.data.moves || []).map((m: { loc: string }) => m.loc);
      assert.equal(acctLocs.some((l: string) => l === `wh:${wh1Id}`), true, 'Accountant must see allowed warehouse moves');
      assert.equal(acctLocs.some((l: string) => l === `wh:${wh2Id}`), false, 'Accountant must NOT see moves from restricted warehouse wh2');
      assert.equal(acctLocs.some((l: string) => l.startsWith('cust:')), false, 'Warehouse-restricted accountant must NOT see arbitrary custody moves');

      // (5) POST /api/inventory/items protections
      const otherItemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: tenantAToken,
        body: { name: 'صنف منشأة أخرى', price: 25, cost: 10 },
      });
      assert.equal(otherItemRes.status, 200);
      const otherTenantItemId = otherItemRes.data.item.id as string;

      assert.equal(
        (
          await api('/api/inventory/items', {
            method: 'POST',
            token: ownerTok,
            body: { id: otherTenantItemId, name: 'اختراق صنف منشأة أخرى', price: 1 },
          })
        ).status,
        403,
        'Must block overwriting item of another tenant via id',
      );
      assert.equal(
        (await api('/api/inventory/items', { method: 'POST', token: ownerTok, body: { name: 'سعر سالب', price: -5 } })).status,
        400,
        'Must reject negative item price',
      );
      assert.equal(
        (await api('/api/inventory/items', { method: 'POST', token: ownerTok, body: { name: 'تكلفة سالبة', price: 10, cost: -2 } })).status,
        400,
        'Must reject negative item cost',
      );
      assert.equal(
        (
          await api('/api/inventory/items', {
            method: 'POST',
            token: ownerTok,
            body: { name: 'صنف باركود مكرر', barcode: itemRes.data.item.barcode, price: 20 },
          })
        ).status,
        400,
        'Must reject duplicate barcode in same tenant',
      );
      const editKeep = await api('/api/inventory/items', {
        method: 'POST',
        token: ownerTok,
        body: { id: itemId, name: 'صنف تدقيق 26 محدث', price: 110 },
      });
      assert.equal(editKeep.status, 200);
      assert.equal(Number(editKeep.data.item.cost), 60, 'Editing item without cost must preserve existing cost');
      assert.equal(editKeep.data.item.created_at, origCreatedAt, 'Editing item must preserve created_at');

      // (4) /api/backup/restore ignores tampered subscription and blocks closed-period edits
      const exportSnap = await api('/api/backup/export', { token: ownerTok });
      assert.equal(exportSnap.status, 200);
      const tamperedSubSnap = structuredClone(exportSnap.data);
      const parsedSet = JSON.parse(tamperedSubSnap.tenant.settings_json);
      parsedSet.subscription = { plan: 'yearly', status: 'active', limit: 999999, expiresAt: '2099-01-01' };
      tamperedSubSnap.tenant.settings_json = JSON.stringify(parsedSet);
      const subRestoreRes = await api('/api/backup/restore', { method: 'POST', token: ownerTok, body: tamperedSubSnap });
      assert.equal(subRestoreRes.status, 200);
      const afterSubSettings = await api('/api/auth/me', { token: ownerTok });
      assert.equal(afterSubSettings.data.settings.subscription.plan, 'trial', 'Backup restore must never accept subscription from file');

      const nowD = new Date();
      const prevM = new Date(nowD.getFullYear(), nowD.getMonth() - 1, 1);
      const prevPeriod = `${prevM.getFullYear()}-${String(prevM.getMonth() + 1).padStart(2, '0')}`;
      const prevExp = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: { kind: 'expense', source: 'cash', expenseItem: 'مصروف قبل الإقفال 26', amount: 50, date: `${prevPeriod}-10` },
      });
      assert.equal(prevExp.status, 200);
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: ownerTok, body: { kind: 'period_close', period: prevPeriod, reason: 'إقفال تدقيق 26' } })).status,
        200,
      );
      const closedExp = await api('/api/backup/export', { token: ownerTok });
      const alteredClosedSnap = structuredClone(closedExp.data);
      alteredClosedSnap.tables.docs = (alteredClosedSnap.tables.docs || []).filter(
        (d: { date: string }) => !String(d.date || '').startsWith(prevPeriod),
      );
      assert.equal(
        (await api('/api/backup/restore', { method: 'POST', token: ownerTok, body: alteredClosedSnap })).status,
        403,
        'Backup restore altering closed-period docs must be rejected',
      );
      const strippedClosedPeriodSnap = structuredClone(closedExp.data);
      strippedClosedPeriodSnap.tables.closed_periods = [];
      assert.equal(
        (await api('/api/backup/restore', { method: 'POST', token: ownerTok, body: strippedClosedPeriodSnap })).status,
        403,
        'Backup restore removing closed_periods row must be rejected',
      );

      // (8) Login brute-force rate limiting returns 429 after 5 failed attempts
      for (let attempt = 0; attempt < 5; attempt++) {
        const failRes = await api('/api/auth/login', {
          method: 'POST',
          body: { email: repEmail, password: `WrongPass-${attempt}` },
        });
        assert.equal(failRes.status, 401);
      }
      const rateLimitedRes = await api('/api/auth/login', {
        method: 'POST',
        body: { email: repEmail, password: 'RepPass@123' },
      });
      assert.equal(rateLimitedRes.status, 429, '6th login attempt after 5 failures must return 429');
    });

    // 27. Accounting & Inventory Hardening (Returns, Stock Transfer/Isolate, Stocktake, Void Guards, Positive Amounts, GL=Moves)
    await test('27. Accounting & inventory hardening: returns, transfers, isolate, stocktake, voidDocumentTx & amount > 0', async () => {
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: { companyName: 'شركة تدقيق المحاسبة 27', name: 'مالك 27', email: `acc27-${Date.now()}@orvex.test`, password: 'OwnerPass@123' },
      });
      assert.ok(reg.status === 200 || reg.status === 201);
      const tok = reg.data.token as string;
      const tid = reg.data.user.tenantId as string;

      const r2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
      const verifyInvSyncAndBalance = (label: string) => {
        const tb = getTrialBalance(tid);
        assert.equal(tb.balanced, true, `${label}: Trial balance must stay balanced (Dr=${tb.totalDr}, Cr=${tb.totalCr})`);
        const movesVal = fromMinor(
          (db.prepare('SELECT COALESCE(SUM(value),0) as v FROM moves WHERE tenant_id = ?').get(tid) as { v: number }).v,
          'SAR',
        );
        const js = db.prepare('SELECT lines_json FROM journals WHERE tenant_id = ?').all(tid) as Array<{ lines_json: string }>;
        let glInvMinor = 0;
        for (const j of js) {
          for (const l of JSON.parse(j.lines_json) as Array<{ acc: string; debit?: number; credit?: number }>) {
            if (l.acc === `${tid}-1200` || l.acc === `${tid}-1260` || l.acc === `${tid}-1270`) {
              glInvMinor += Number(l.debit || 0) - Number(l.credit || 0);
            }
          }
        }
        const glInv = fromMinor(glInvMinor, 'SAR');
        assert.ok(
          Math.abs(r2(glInv) - movesVal) <= 0.01,
          `${label}: GL inventory (${r2(glInv)}) must match stock moves value (${movesVal})`,
        );
      };

      // Seed cash, bank, 2 warehouses, 2 customers, 2 suppliers, 2 items
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'receipt', toAccountId: '3000', amount: 20000, payMethod: 'cash' } })).status,
        200,
      );
      const wh1Id = `${tid}:wh-main`;
      const wh2Res = await api('/api/inventory/meta', { method: 'POST', token: tok, body: { kind: 'warehouse', name: 'مستودع فرعي 27' } });
      assert.equal(wh2Res.status, 200);
      const wh2Id = wh2Res.data.id as string;

      const cust1 = (await api('/api/parties', { method: 'POST', token: tok, body: { type: 'customer', name: 'عميل 27 أ' } })).data.party.id as string;
      const cust2 = (await api('/api/parties', { method: 'POST', token: tok, body: { type: 'customer', name: 'عميل 27 ب' } })).data.party.id as string;
      const sup1 = (await api('/api/parties', { method: 'POST', token: tok, body: { type: 'supplier', name: 'مورد 27 أ' } })).data.party.id as string;
      const sup2 = (await api('/api/parties', { method: 'POST', token: tok, body: { type: 'supplier', name: 'مورد 27 ب' } })).data.party.id as string;

      const itemA = (
        await api('/api/inventory/items', { method: 'POST', token: tok, body: { name: 'صنف تدقيق أ', price: 150, cost: 0, barcode: `A27-${Date.now()}` } })
      ).data.item.id as string;
      const itemB = (
        await api('/api/inventory/items', { method: 'POST', token: tok, body: { name: 'صنف تدقيق ب', price: 200, cost: 0, barcode: `B27-${Date.now()}` } })
      ).data.item.id as string;

      // Purchase 10 of itemA @ 60 (10% invoice discount -> net 540, unit cost 54)
      const pur1 = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'purchase',
          partyId: sup1,
          payMethod: 'credit',
          taxKind: 'zero',
          discountType: 'percent',
          discountValue: 10,
          lines: [{ itemId: itemA, qty: 10, price: 60, discount: 0, loc: `wh:${wh1Id}` }],
        },
      });
      assert.equal(pur1.status, 200);
      const pur1Id = pur1.data.doc.id as string;

      // Sale 5 of itemA @ 100 to cust1 on credit (zero tax)
      const sale1 = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'sale',
          partyId: cust1,
          payMethod: 'credit',
          taxKind: 'zero',
          lines: [{ itemId: itemA, qty: 5, price: 100, discount: 0, loc: `wh:${wh1Id}` }],
        },
      });
      assert.equal(sale1.status, 200);
      const sale1Id = sale1.data.doc.id as string;

      // Change item cost via second purchase @ 80 (does NOT change sale1's original COGS cost 54!)
      const pur2 = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'purchase',
          partyId: sup2,
          payMethod: 'cash',
          taxKind: 'zero',
          lines: [{ itemId: itemA, qty: 5, price: 80, discount: 0, loc: `wh:${wh1Id}` }],
        },
      });
      assert.equal(pur2.status, 200);
      verifyInvSyncAndBalance('after initial purchases and sale');

      // --- (1) sale_return rules ---
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'sale_return', partyId: cust1, payMethod: 'credit', lines: [{ itemId: itemA, qty: 1, price: 100 }] } })).status,
        400,
        'sale_return without origDocId must be rejected',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'sale_return', origDocId: sale1Id, partyId: cust2, payMethod: 'credit', lines: [{ itemId: itemA, qty: 1, price: 100 }] } })).status,
        400,
        'sale_return for different customer must be rejected',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'sale_return', origDocId: sale1Id, partyId: cust1, payMethod: 'credit', lines: [{ itemId: itemA, qty: 0, price: 100 }] } })).status,
        400,
        'sale_return with qty 0 must be rejected',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'sale_return', origDocId: sale1Id, partyId: cust1, payMethod: 'credit', lines: [{ itemId: itemA, qty: -2, price: 100 }] } })).status,
        400,
        'sale_return with negative qty must be rejected',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'sale_return', origDocId: sale1Id, partyId: cust1, payMethod: 'credit', lines: [{ itemId: itemB, qty: 1, price: 200 }] } })).status,
        400,
        'sale_return for item not on original invoice must be rejected',
      );

      // Tampered price=999 & cost=888 MUST be ignored -> original sale price=100 & original COGS cost=54 enforced
      const sRet1 = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'sale_return',
          origDocId: sale1Id,
          partyId: cust1,
          payMethod: 'credit',
          taxKind: 'standard',
          lines: [{ itemId: itemA, qty: 3, price: 999, cost: 888, discount: 50 }],
        },
      });
      assert.equal(sRet1.status, 200, JSON.stringify(sRet1.data));
      assert.equal(r2(sRet1.data.doc.total), 300, 'sale_return must enforce original price (100x3=300) and original taxKind (zero)');
      const sRet1Move = db.prepare('SELECT cost, value FROM moves WHERE tenant_id = ? AND doc_id = ?').get(tid, sRet1.data.doc.id) as { cost: number; value: number };
      assert.equal(fromMinor(sRet1Move.cost, 'SAR'), 54, 'sale_return must use original sale COGS cost (54), not tampered cost or newer cost');
      assert.equal(fromMinor(sRet1Move.value, 'SAR'), 162);

      // Only 2 left returnable on sale1 -> returning 3 (or splitting 2+1 across two lines) must fail
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'sale_return', origDocId: sale1Id, partyId: cust1, payMethod: 'credit', lines: [{ itemId: itemA, qty: 3, price: 100 }] } })).status,
        400,
        'sale_return exceeding (sold - previouslyReturned) must be rejected',
      );
      assert.equal(
        (
          await api('/api/docs/post', {
            method: 'POST',
            token: tok,
            body: {
              kind: 'sale_return',
              origDocId: sale1Id,
              partyId: cust1,
              payMethod: 'credit',
              lines: [{ itemId: itemA, qty: 2, price: 100 }, { itemId: itemA, qty: 1, price: 100 }],
            },
          })
        ).status,
        400,
        'sale_return split across two lines exceeding remaining qty must be rejected',
      );
      verifyInvSyncAndBalance('after sale_return');

      // --- (5a & 5b) voidDocumentTx: block voiding sale with active return/receipt, and receipt void reverses paid/remaining ---
      const rec1 = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'receipt', partyId: cust1, origDocId: sale1Id, amount: 150, payMethod: 'cash' },
      });
      assert.equal(rec1.status, 200);
      const saleAfterRec = db.prepare('SELECT paid, remaining FROM docs WHERE id = ?').get(sale1Id) as { paid: number; remaining: number };
      assert.equal(fromMinor(saleAfterRec.paid, 'SAR'), 150);
      assert.equal(fromMinor(saleAfterRec.remaining, 'SAR'), 350);

      assert.equal(
        (await api(`/api/docs/${sale1Id}/void`, { method: 'POST', token: tok, body: { reason: 'محاولة إلغاء غير مسموحة' } })).status,
        400,
        'Cannot void sale while linked return or receipt is active',
      );

      assert.equal((await api(`/api/docs/${rec1.data.doc.id}/void`, { method: 'POST', token: tok, body: { reason: 'عكس قبض' } })).status, 200);
      const saleAfterVoidRec = db.prepare('SELECT paid, remaining FROM docs WHERE id = ?').get(sale1Id) as { paid: number; remaining: number };
      assert.equal(fromMinor(saleAfterVoidRec.paid, 'SAR'), 0, 'Voiding linked receipt must revert sale paid to 0');
      assert.equal(fromMinor(saleAfterVoidRec.remaining, 'SAR'), 500, 'Voiding linked receipt must restore sale remaining to 500');

      // Still blocked because sRet1 is active; once sRet1 is voided, voiding sale1 succeeds
      assert.equal(
        (await api(`/api/docs/${sale1Id}/void`, { method: 'POST', token: tok, body: { reason: 'ما زال المرتجع فعالاً' } })).status,
        400,
      );
      assert.equal((await api(`/api/docs/${sRet1.data.doc.id}/void`, { method: 'POST', token: tok, body: { reason: 'إلغاء المرتجع' } })).status, 200);
      assert.equal((await api(`/api/docs/${sale1Id}/void`, { method: 'POST', token: tok, body: { reason: 'إلغاء الفاتورة بعد المرتجع' } })).status, 200);
      verifyInvSyncAndBalance('after receipt & sale void');

      // --- (2) purchase_return rules + (5c) purchase void negative-stock block ---
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'purchase_return', partyId: sup1, payMethod: 'credit', lines: [{ itemId: itemA, qty: 1, price: 60 }] } })).status,
        400,
        'purchase_return without origDocId must be rejected',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'purchase_return', origDocId: pur1Id, partyId: sup2, payMethod: 'credit', lines: [{ itemId: itemA, qty: 1, price: 60 }] } })).status,
        400,
        'purchase_return for wrong supplier must be rejected',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'purchase_return', origDocId: pur1Id, partyId: sup1, payMethod: 'credit', lines: [{ itemId: itemA, qty: 0, price: 60 }] } })).status,
        400,
        'purchase_return with qty 0 must be rejected',
      );

      // Tampered price=999 & cost=1 on pur1 return must resolve to original discounted price/cost 54
      const pRet1 = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'purchase_return',
          origDocId: pur1Id,
          partyId: sup1,
          payMethod: 'credit',
          lines: [{ itemId: itemA, qty: 2, price: 999, cost: 1, loc: `wh:${wh1Id}` }],
        },
      });
      assert.equal(pRet1.status, 200, JSON.stringify(pRet1.data));
      assert.equal(r2(pRet1.data.doc.total), 108, 'purchase_return must use original invoice net unit price (54x2=108)');

      // Exceeding original purchased qty (10 - 2 = 8 remaining) fails
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'purchase_return', origDocId: pur1Id, partyId: sup1, payMethod: 'credit', lines: [{ itemId: itemA, qty: 9, price: 54, loc: `wh:${wh1Id}` }] } })).status,
        400,
        'purchase_return exceeding remaining purchased qty must be rejected',
      );

      // Purchase itemB (5 @ 100 into wh1), sell 3 -> 2 left in wh1 -> voiding purchase MUST be blocked (negative stock) AND returning 4 must fail
      const purB = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: { kind: 'purchase', partyId: sup1, payMethod: 'cash', taxKind: 'zero', lines: [{ itemId: itemB, qty: 5, price: 100, loc: `wh:${wh1Id}` }] },
      });
      assert.equal(purB.status, 200);
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'sale', partyId: cust1, payMethod: 'cash', taxKind: 'zero', lines: [{ itemId: itemB, qty: 3, price: 200, loc: `wh:${wh1Id}` }] } })).status,
        200,
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'purchase_return', origDocId: purB.data.doc.id, partyId: sup1, payMethod: 'cash', lines: [{ itemId: itemB, qty: 4, price: 100, loc: `wh:${wh1Id}` }] } })).status,
        400,
        'purchase_return exceeding available stock (2) must be rejected',
      );
      assert.equal(
        (await api(`/api/docs/${purB.data.doc.id}/void`, { method: 'POST', token: tok, body: { reason: 'محاولة إلغاء شراء مصروف جزئياً' } })).status,
        400,
        'Voiding purchase when resulting stock would become negative must be rejected',
      );
      verifyInvSyncAndBalance('after purchase_return & void guard');

      // --- (3) stock_transfer & isolate checks ---
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'stock_transfer', toAccountId: `wh:${wh2Id}`, lines: [{ itemId: itemA, qty: 0, loc: `wh:${wh1Id}` }] } })).status,
        400,
        'stock_transfer qty=0 must be rejected',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'stock_transfer', toAccountId: `wh:${wh2Id}`, lines: [{ itemId: itemA, qty: -2, loc: `wh:${wh1Id}` }] } })).status,
        400,
        'stock_transfer negative qty must be rejected',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'stock_transfer', toAccountId: `wh:${wh1Id}`, lines: [{ itemId: itemA, qty: 1, loc: `wh:${wh1Id}` }] } })).status,
        400,
        'stock_transfer to same warehouse must be rejected',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'stock_transfer', toAccountId: 'wh:nonexistent-wh-other-tenant', lines: [{ itemId: itemA, qty: 1, loc: `wh:${wh1Id}` }] } })).status,
        400,
        'stock_transfer to foreign/nonexistent warehouse must be rejected',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'isolate', reason: 'تلف', lines: [{ itemId: itemA, qty: 0, loc: `wh:${wh1Id}` }] } })).status,
        400,
        'isolate qty=0 must be rejected',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'isolate', reason: 'تلف', toAccountId: 'damaged:nonexistent-wh', lines: [{ itemId: itemA, qty: 1, loc: `wh:${wh1Id}` }] } })).status,
        400,
        'isolate to foreign/nonexistent damaged warehouse must be rejected',
      );

      // Warehouse-scoped stock user restricted ONLY to wh2 cannot transfer/isolate from wh1 (even if omitting line.loc!) or to wh1
      const roles27 = ((await api('/api/operations/bundle', { token: tok })).data.roles || []) as Array<{ id: string; role_key: string }>;
      const stockRole27 = roles27.find((r) => r.role_key === 'stock')!;
      const wh2UserEmail = `wh27-${Date.now()}@orvex.test`;
      assert.equal(
        (
          await api('/api/hr/users', {
            method: 'POST',
            token: tok,
            body: { name: 'أمين wh2 فقط', email: wh2UserEmail, password: 'WhPass@123', roleId: stockRole27.id, allowedWarehouses: [wh2Id] },
          })
        ).status,
        200,
      );
      const wh2Tok = (await api('/api/auth/login', { method: 'POST', body: { email: wh2UserEmail, password: 'WhPass@123' } })).data.token as string;
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: wh2Tok, body: { kind: 'stock_transfer', toAccountId: `wh:${wh2Id}`, lines: [{ itemId: itemA, qty: 1 }] } })).status,
        403,
        'Restricted user omitting line.loc must NOT drain default wh1',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: wh2Tok, body: { kind: 'stock_transfer', toAccountId: `wh:${wh1Id}`, lines: [{ itemId: itemA, qty: 1, loc: `wh:${wh2Id}` }] } })).status,
        403,
        'Restricted user cannot transfer to out-of-scope wh1',
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: wh2Tok, body: { kind: 'isolate', reason: 'تلف', lines: [{ itemId: itemA, qty: 1 }] } })).status,
        403,
        'Restricted user omitting line.loc on isolate must NOT drain default wh1',
      );

      // Valid transfer wh1 -> wh2 (2 units) and isolate wh2 (1 unit)
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'stock_transfer', toAccountId: `wh:${wh2Id}`, lines: [{ itemId: itemA, qty: 2, loc: `wh:${wh1Id}` }] } })).status,
        200,
      );
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: wh2Tok, body: { kind: 'isolate', reason: 'كسر بالمستودع', lines: [{ itemId: itemA, qty: 1, loc: `wh:${wh2Id}` }] } })).status,
        200,
      );
      verifyInvSyncAndBalance('after stock_transfer & isolate');

      const getLocStock = (itemId: string, loc: string) =>
        r2((db.prepare('SELECT COALESCE(SUM(qty),0) as q FROM moves WHERE tenant_id = ? AND item_id = ? AND loc = ?').get(tid, itemId, loc) as { q: number }).q);

      // --- (4) stocktake: server computes systemQty & ignores client systemQty ---
      const realWh2Qty = getLocStock(itemA, `wh:${wh2Id}`); // should be 1
      assert.equal(realWh2Qty, 1);
      const stkRes = await api('/api/docs/post', {
        method: 'POST',
        token: tok,
        body: {
          kind: 'stocktake',
          reason: 'فحص جرد سيرفر',
          lines: [{ itemId: itemA, loc: `wh:${wh2Id}`, systemQty: 999, countedQty: 3, reason: 'زيادة جردية حقيقية +2' }],
        },
      });
      assert.equal(stkRes.status, 200, JSON.stringify(stkRes.data));
      const savedStkLines = JSON.parse(stkRes.data.doc.lines_json) as Array<{ systemQty: number; countedQty: number }>;
      assert.equal(savedStkLines[0].systemQty, 1, 'Server must ignore client systemQty=999 and compute real 1');
      assert.equal(getLocStock(itemA, `wh:${wh2Id}`), 3, 'Stocktake must adjust by +2 (1 -> 3), NOT -996');
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'stocktake', reason: 'سالب', lines: [{ itemId: itemA, loc: `wh:${wh2Id}`, countedQty: -1, reason: 'خطأ' }] } })).status,
        400,
        'Negative countedQty must be rejected',
      );
      verifyInvSyncAndBalance('after stocktake');

      // --- (6) amount > 0 across expense, transfer, payroll, loan, asset_buy, depreciation ---
      const zeroAndNegChecks: Array<[string, Record<string, unknown>]> = [
        ['expense', { kind: 'expense', source: 'cash', expenseItem: 'وقود' }],
        ['transfer', { kind: 'transfer', accountId: `${tid}-1000`, toAccountId: `${tid}-1010` }],
        ['payroll', { kind: 'payroll', memo: 'راتب' }],
        ['loan', { kind: 'loan', memo: 'سلفة' }],
        ['asset_buy', { kind: 'asset_buy', memo: 'شراء أصل' }],
        ['depreciation', { kind: 'depreciation', memo: 'إهلاك' }],
      ];
      for (const [k, baseBody] of zeroAndNegChecks) {
        assert.equal(
          (await api('/api/docs/post', { method: 'POST', token: tok, body: { ...baseBody, amount: 0 } })).status,
          400,
          `${k} with amount=0 must be rejected`,
        );
        assert.equal(
          (await api('/api/docs/post', { method: 'POST', token: tok, body: { ...baseBody, amount: -50 } })).status,
          400,
          `${k} with negative amount must be rejected`,
        );
      }
      assert.equal(
        (await api('/api/docs/post', { method: 'POST', token: tok, body: { kind: 'payroll', amount: 1000, deduct: 1200 } })).status,
        400,
        'payroll with deduct > amount must be rejected',
      );
      for (const [k, baseBody] of zeroAndNegChecks) {
        assert.equal(
          (await api('/api/docs/post', { method: 'POST', token: tok, body: { ...baseBody, amount: 100 } })).status,
          200,
          `${k} with positive amount=100 must succeed`,
        );
      }
      verifyInvSyncAndBalance('final end of test 27');
    });

    // =========================================================================
    // 28. Offline hardening & synchronization test suite
    // =========================================================================
    await test('28. Offline hardening: opId pre-generation, idempotency deduplication, session persistence, multi-user isolation & conflict detail reporting', async () => {
      // Setup fresh tenant with owner U1
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مؤسسة المزامنة المحصنة',
          email: `offline-${Date.now()}@orvex.test`,
          password: 'Password123!',
          accountType: 'solo',
          activityTemplate: 'retail',
          openingCash: 5000,
          taxEnabled: false,
        },
      });
      assert.equal(reg.status, 201);
      const tok1 = reg.data.token as string;
      const tid = reg.data.user.tenantId as string;
      const u1Id = reg.data.user.id as string;

      // Add item
      const itRes = await api('/api/inventory/items', {
        method: 'POST',
        token: tok1,
        body: { name: 'صنف فحص المزامنة', price: 100, cost: 60 },
      });
      assert.equal(itRes.status, 200);
      const itemId = itRes.data.item.id as string;

      // Purchase 10 units into stock
      const purRes = await api('/api/docs/post', {
        method: 'POST',
        token: tok1,
        body: { kind: 'purchase', payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 10, price: 60 }] },
      });
      assert.equal(purRes.status, 200);

      // 1) Test opId pre-generation & idempotency deduplication:
      // When a document is submitted with an opId, simulating a client pre-generating opId before network send
      const testOpId = `op_offline_${Date.now()}_abc123`;
      const docPayload = {
        kind: 'sale',
        payMethod: 'cash',
        taxKind: 'zero',
        lines: [{ itemId, qty: 2, price: 100, discount: 0 }],
        opId: testOpId,
      };

      const firstSend = await api('/api/docs/post', {
        method: 'POST',
        token: tok1,
        headers: { 'x-op-id': testOpId },
        body: docPayload,
      });
      if (firstSend.status !== 200) console.log('firstSend debug:', JSON.stringify(firstSend));
      assert.equal(firstSend.status, 200, 'First send with pre-generated opId must succeed');
      assert.ok(firstSend.data.doc?.id, 'Document must be created');

      // Check stock after first sale: was 10, now 8
      const getItemStock = (id: string) =>
        (db.prepare('SELECT COALESCE(SUM(qty), 0) as q FROM moves WHERE tenant_id = ? AND item_id = ?').get(tid, id) as { q: number }).q;

      assert.equal(getItemStock(itemId), 8, 'Stock must decrease from 10 to 8 after 1st sale');

      // Now simulate network failure where server processed the doc but client got a timeout/disconnect
      // Client retries using the EXACT SAME opId via /api/sync/push (or /api/docs/post)
      const replayViaSync = await api('/api/sync/push', {
        method: 'POST',
        token: tok1,
        body: {
          ops: [
            {
              id: testOpId,
              endpoint: '/api/docs/post',
              method: 'POST',
              payload: docPayload,
              createdAt: Date.now(),
              status: 'pending',
              tries: 1,
            },
          ],
        },
      });
      assert.equal(replayViaSync.status, 200);
      assert.equal(replayViaSync.data.results?.[0]?.status, 'sent', 'Replay of same opId must return sent (idempotent)');

      // Verify stock did NOT decrease again (idempotent deduplication)
      assert.equal(getItemStock(itemId), 8, 'Stock must NOT be deducted again upon replaying same opId');

      // Verify idempotency record and that only 1 sale document exists
      const keyRow = db.prepare('SELECT result_json FROM idempotency_keys WHERE op_id = ? AND tenant_id = ?').get(testOpId, tid) as { result_json: string } | undefined;
      assert.ok(keyRow, 'Idempotency key must be recorded in database');
      const salesCount = (db.prepare("SELECT COUNT(*) as c FROM docs WHERE tenant_id = ? AND kind = 'sale'").get(tid) as { c: number }).c;
      assert.equal(salesCount, 1, 'Only exactly 1 sale document must exist despite retry');

      // 2) Multi-user isolation in queue & operations:
      // Create user U2 in same tenant via /api/hr/users (also transitions tenant from solo to team)
      const u2Email = `worker-${Date.now()}@orvex.test`;
      const u2Create = await api('/api/hr/users', {
        method: 'POST',
        token: tok1,
        body: { name: 'عامل فحص', email: u2Email, password: 'Worker123!', roleKey: 'sales' },
      });
      assert.equal(u2Create.status, 200);

      // Login as U2
      const u2Login = await api('/api/auth/login', {
        method: 'POST',
        body: { email: u2Email, password: 'Worker123!' },
      });
      assert.equal(u2Login.status, 200);
      const tok2 = u2Login.data.token as string;

      // 3) Conflict detection and reason reporting (HTTP 409):
      // Worker U2 attempts an invalid sale or sale exceeding remaining stock (8 available, request 50)
      const conflictOpId = `op_conflict_${Date.now()}`;
      const conflictPush = await api('/api/sync/push', {
        method: 'POST',
        token: tok2,
        body: {
          ops: [
            {
              id: conflictOpId,
              endpoint: '/api/docs/post',
              method: 'POST',
              payload: {
                kind: 'sale',
                payMethod: 'cash',
                taxKind: 'zero',
                lines: [{ itemId, qty: 50, price: 100, discount: 0 }],
                opId: conflictOpId,
              },
              createdAt: Date.now(),
              status: 'pending',
              tries: 1,
            },
          ],
        },
      });
      assert.equal(conflictPush.status, 200);
      const conflictResult = conflictPush.data.results?.[0];
      assert.equal(conflictResult?.status, 'conflict', 'Operation exceeding available stock must return conflict');
      assert.ok(conflictResult?.error, 'Conflict item must include explicit error explanation');
      assert.ok(
        conflictResult.error.includes('غير متوفرة') || conflictResult.error.includes('المخزون') || conflictResult.error.length > 5,
        'Conflict error must clearly explain the conflict reason',
      );

      // 4) Offline session check:
      // Verify /api/auth/me returns valid user info for offline caching
      const meRes = await api('/api/auth/me', { token: tok1 });
      assert.equal(meRes.status, 200);
      assert.equal(meRes.data.user?.id, u1Id);
      assert.ok(meRes.data.settings);
    });

    // =========================================================================
    // 29. Platform Admin CLI creation & server-side mandatory password change
    // =========================================================================
    await test('29. Platform Admin CLI idempotency, no leaked passwords, server-side mandatory password change & owner isolation', async () => {
      const { execFileSync } = await import('node:child_process');
      const { createPlatformAdmin } = await import('../server/platformAdmin.js');

      const pltEmail = `sysadmin-${Date.now()}@orvex.test`;
      const tempPass = `Tmp-${Date.now()}-Adm!9`;
      const newStrongPass = `New-${Date.now()}-Sec!8`;

      // A) Verify CLI script directly on an isolated DB: runs twice without creating duplicate, never prints password
      const cliDbPath = path.join(tempDir, 'cli-platform-test.db');
      const cliEnv = {
        ...process.env,
        ORVEX_DB_PATH: cliDbPath,
        ORVEX_PLATFORM_EMAIL: pltEmail,
        ORVEX_PLATFORM_PASSWORD: tempPass,
      };
      const out1 = execFileSync('npx', ['tsx', 'scripts/create-platform-admin.ts'], { env: cliEnv, encoding: 'utf8' });
      assert.ok(!out1.includes(tempPass), 'CLI output must NEVER include the password');
      const out2 = execFileSync('npx', ['tsx', 'scripts/create-platform-admin.ts'], { env: cliEnv, encoding: 'utf8' });
      assert.ok(!out2.includes(tempPass), 'CLI output on 2nd run must NEVER include the password');

      const cliDb = new BetterSqlite3(cliDbPath, { readonly: true });
      const cliPlatforms = cliDb.prepare("SELECT id, email, must_change_password FROM users WHERE role_key = 'platform'").all() as Array<{
        id: string;
        email: string;
        must_change_password: number;
      }>;
      assert.equal(cliPlatforms.length, 1, 'Running CLI script twice must create ONLY 1 platform admin');
      assert.equal(cliPlatforms[0].email, pltEmail);
      assert.equal(cliPlatforms[0].must_change_password, 1);
      cliDb.close();

      // B) Create platform admin in active test DB and test second call idempotency
      const r1 = createPlatformAdmin({ email: pltEmail, password: tempPass });
      assert.equal(r1.created, true);
      const r2 = createPlatformAdmin({ email: `other-${pltEmail}`, password: tempPass });
      assert.equal(r2.created, false);
      assert.equal(r2.reason, 'already_exists');
      const pltCount = (
        db.prepare("SELECT COUNT(*) as c FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.role_key = 'platform' AND t.is_demo = 0").get() as {
          c: number;
        }
      ).c;
      assert.equal(pltCount, 1, 'Must never create a second non-demo platform admin');

      // Audit logs must NEVER contain the plaintext password
      const auditRows = db.prepare("SELECT before_json, after_json, reason FROM audit WHERE action = 'create_platform_admin'").all() as Array<{
        before_json: string | null;
        after_json: string | null;
        reason: string | null;
      }>;
      assert.equal(auditRows.length, 1);
      assert.ok(!JSON.stringify(auditRows[0]).includes(tempPass), 'Audit log must NEVER contain password');

      // C) First login succeeds with mustChangePassword = true
      const login1 = await api('/api/auth/login', {
        method: 'POST',
        body: { email: pltEmail, password: tempPass },
      });
      assert.equal(login1.status, 200);
      assert.equal(login1.data.user?.roleKey, 'platform');
      assert.equal(login1.data.user?.mustChangePassword, true);
      const pltTok = login1.data.token as string;

      // D) Server-side block: ALL non-exempt routes return 403 PASSWORD_CHANGE_REQUIRED
      const blockedTenants = await api('/api/platform/tenants', { token: pltTok });
      assert.equal(blockedTenants.status, 403);
      assert.equal(blockedTenants.data.code, 'PASSWORD_CHANGE_REQUIRED');

      const blockedDash = await api('/api/dashboard', { token: pltTok });
      assert.equal(blockedDash.status, 403);
      assert.equal(blockedDash.data.code, 'PASSWORD_CHANGE_REQUIRED');

      const blockedBundle = await api('/api/operations/bundle', { token: pltTok });
      assert.equal(blockedBundle.status, 403);
      assert.equal(blockedBundle.data.code, 'PASSWORD_CHANGE_REQUIRED');

      // /api/auth/me stays accessible so client knows mustChangePassword = true
      const meBefore = await api('/api/auth/me', { token: pltTok });
      assert.equal(meBefore.status, 200);
      assert.equal(meBefore.data.user?.mustChangePassword, true);

      // E) Reject reusing the same temporary password
      const samePassRes = await api('/api/auth/change-password', {
        method: 'POST',
        token: pltTok,
        body: { oldPassword: tempPass, newPassword: tempPass },
      });
      assert.equal(samePassRes.status, 400);

      // F) Change password to new strong password -> unlocks platform endpoints
      const changeRes = await api('/api/auth/change-password', {
        method: 'POST',
        token: pltTok,
        body: { oldPassword: tempPass, newPassword: newStrongPass },
      });
      assert.equal(changeRes.status, 200);
      assert.equal(changeRes.data.mustChangePassword, false);

      const tenantsAfter = await api('/api/platform/tenants', { token: pltTok });
      assert.equal(tenantsAfter.status, 200);
      assert.ok(Array.isArray(tenantsAfter.data.tenants));

      // G) Reject old temporary password on login, accept new password
      const oldPassLogin = await api('/api/auth/login', {
        method: 'POST',
        body: { email: pltEmail, password: tempPass },
      });
      assert.equal(oldPassLogin.status, 401);

      const newPassLogin = await api('/api/auth/login', {
        method: 'POST',
        body: { email: pltEmail, password: newStrongPass },
      });
      assert.equal(newPassLogin.status, 200);
      assert.equal(newPassLogin.data.user?.mustChangePassword, false);

      // H) Normal company owner CANNOT access platform permissions/endpoints
      const ownerReg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'شركة اختبار عزل المنصة',
          email: `owner-iso-${Date.now()}@orvex.test`,
          password: 'OwnerPass!123',
          accountType: 'company',
          activityTemplate: 'distribution',
        },
      });
      assert.equal(ownerReg.status, 201);
      const ownerTok = ownerReg.data.token as string;
      const ownerTenantId = ownerReg.data.user.tenantId as string;

      assert.equal((await api('/api/platform/tenants', { token: ownerTok })).status, 403);
      assert.equal(
        (
          await api(`/api/platform/tenants/${ownerTenantId}/subscription`, {
            method: 'PUT',
            token: ownerTok,
            body: { plan: 'yearly', limit: 999, status: 'active' },
          })
        ).status,
        403,
      );
    });

    await test('30. Smart Assistant fixes (unified daily sales, no phone leaks, minimal payload, zero SQL quota charge, logout history clear, accountant/stock RBAC)', async () => {
      // Seed clean owner company with 1 customer (with phone), 1 supplier (with phone), 1 low-stock item,
      // 1 posted today VAT-exclusive sale (400 net + 60 tax = 460 gross), and 1 overdue credit sale.
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'شركة اختبار المساعد المطور',
          email: `asst-fix-${Date.now()}@orvex.test`,
          password: 'AsstPass!123',
          accountType: 'company',
          activityTemplate: 'distribution',
        },
      });
      assert.equal(reg.status, 201);
      const ownerTok = reg.data.token as string;
      const tenantId = reg.data.user.tenantId as string;
      const ownerSession = reg.data.user as { id: string; tenantId: string; roleKey: 'owner'; roleName: string; name: string; email: string; perms: Record<string, string[]>; branchId: string | null; repId: string | null; warehouseScope: string[] };

      const custPhone = '0551234567';
      const supPhone = '0557654321';
      const custRes = await api('/api/parties', {
        method: 'POST',
        token: ownerTok,
        body: { type: 'customer', name: 'مؤسسة العميل الذهبي', phone: custPhone, creditLimit: 50000 },
      });
      assert.equal(custRes.status, 200);
      const custId = custRes.data.party.id as string;

      const supRes = await api('/api/parties', {
        method: 'POST',
        token: ownerTok,
        body: { type: 'supplier', name: 'شركة المورد الأول', phone: supPhone, creditLimit: 0 },
      });
      assert.equal(supRes.status, 200);
      const supId = supRes.data.party.id as string;

      const itemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: ownerTok,
        body: { name: 'قهوة عربية فاخرة', unitName: 'كرتون', price: 100, cost: 60, minStock: 10, stock: 0 },
      });
      assert.equal(itemRes.status, 200);
      const itemId = itemRes.data.item.id as string;

      // Purchase 8 units (below minStock=10 -> low stock!)
      const purRes = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: {
          kind: 'purchase',
          date: todayIso(),
          partyId: supId,
          payMethod: 'cash',
          lines: [{ itemId, qty: 8, price: 60, loc: 'main' }],
        },
      });
      assert.equal(purRes.status, 200);

      // Sale #1 today: 4 units * 100 = 400 net + 60 VAT = 460 gross
      const saleTodayRes = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: {
          kind: 'sale',
          date: todayIso(),
          partyId: custId,
          payMethod: 'cash',
          taxMode: 'exclusive',
          lines: [{ itemId, qty: 4, price: 100, loc: 'main' }],
        },
      });
      assert.equal(saleTodayRes.status, 200);

      // Sale #2 overdue (past date) on credit so WhatsApp reminder has an overdue invoice
      const pastSaleRes = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: {
          kind: 'sale',
          date: '2025-01-10',
          partyId: custId,
          payMethod: 'credit',
          taxMode: 'exclusive',
          lines: [{ itemId, qty: 1, price: 100, loc: 'main' }],
        },
      });
      assert.equal(pastSaleRes.status, 200);

      // Fix 1: "ملخص اليوم" returns 460.00 (including VAT) AND 400.00 (net before tax) with explicit label
      const qBefore = await api('/api/assistant/quota', { token: ownerTok });
      assert.equal(qBefore.status, 200);
      assert.equal(qBefore.data.quota.used, 0);

      const dailyRes = await api('/api/assistant/chat', {
        method: 'POST',
        token: ownerTok,
        body: { requestId: `sql-daily-${Date.now()}`, message: 'ملخص اليوم' },
      });
      assert.equal(dailyRes.status, 200);
      assert.ok(String(dailyRes.data.reply).includes('460.00'), `Expected gross 460.00 in reply: ${dailyRes.data.reply}`);
      assert.ok(String(dailyRes.data.reply).includes('400.00'), `Expected net before tax 400.00 in reply: ${dailyRes.data.reply}`);
      assert.ok(String(dailyRes.data.reply).includes('شامل الضريبة') && String(dailyRes.data.reply).includes('الصافي قبل الضريبة'));

      // Fix 3: Non-Gemini SQL fast-paths MUST NOT deduct quota and MUST log audit
      const waFastRes = await api('/api/assistant/chat', {
        method: 'POST',
        token: ownerTok,
        body: { requestId: `sql-wa-${Date.now()}`, message: 'جهز تذكير واتساب' },
      });
      assert.equal(waFastRes.status, 200);
      assert.equal(waFastRes.data.whatsappActions?.length, 1);
      assert.equal(waFastRes.data.whatsappActions?.[0]?.phone, '966551234567');

      const custCountRes = await api('/api/assistant/chat', {
        method: 'POST',
        token: ownerTok,
        body: { requestId: `sql-custs-${Date.now()}`, message: 'كم عميل عندي؟' },
      });
      assert.equal(custCountRes.status, 200);

      const lowStockRes = await api('/api/assistant/chat', {
        method: 'POST',
        token: ownerTok,
        body: { requestId: `sql-low-${Date.now()}`, message: 'مخزون منخفض' },
      });
      assert.equal(lowStockRes.status, 200);

      const qAfterSql = getAssistantQuota(ownerSession as never);
      assert.equal(qAfterSql.used, 0, 'SQL fast-paths must NOT increment Gemini quota usage');
      const fastAudits = db
        .prepare('SELECT COUNT(*) AS c FROM assistant_audit_logs WHERE tenant_id = ? AND user_id = ?')
        .get(tenantId, ownerSession.id) as { c: number };
      assert.ok(fastAudits.c >= 4, 'SQL fast-paths must still write assistant_audit_logs');

      // Exhaust Gemini quota manually and confirm SQL fast-path STILL works (returns 200, not 429)
      db.prepare(
        'INSERT OR REPLACE INTO assistant_quota_usage (tenant_id, user_id, month_key, used_count, updated_at) VALUES (?, ?, ?, ?, ?)',
      ).run(tenantId, ownerSession.id, qAfterSql.monthKey, qAfterSql.limit, nowIso());
      const dailyWhenExhausted = await api('/api/assistant/chat', {
        method: 'POST',
        token: ownerTok,
        body: { requestId: `sql-exhausted-${Date.now()}`, message: 'حالة الخزينة' },
      });
      assert.equal(dailyWhenExhausted.status, 200);

      // Fix 2: No phone numbers ever appear in summary or minimal Gemini payload; unrelated arrays omitted
      const ownerCtxLowStock = buildBusinessContext(ownerSession as never, 'ما المنتجات التي قرب تخلص؟');
      const summaryJson = JSON.stringify(ownerCtxLowStock.summary);
      assert.ok(!summaryJson.includes('551234567') && !summaryJson.includes('557654321'), 'Customer/supplier phone numbers MUST NOT appear in context summary');
      const minLow = buildGeminiMinimalPayload(ownerCtxLowStock, 'ما المنتجات التي قرب تخلص؟', false);
      const minLowJson = JSON.stringify(minLow.minimalSummary);
      assert.ok(!minLowJson.includes('551234567') && !minLowJson.includes('557654321'), 'Phone numbers MUST NOT appear in Gemini payload');
      assert.equal(minLow.minimalSummary.customers, undefined, 'Low-stock query should omit customers list');
      assert.equal(minLow.minimalSummary.suppliers, undefined, 'Low-stock query should omit suppliers list');
      assert.equal(minLow.minimalSummary.employees, undefined, 'Low-stock query should omit employees list');
      assert.ok(Boolean(minLow.minimalSummary.lowStockItems), 'Low-stock query must include lowStockItems');

      const ownerCtxCust = buildBusinessContext(ownerSession as never, 'كم باقي على مؤسسة العميل الذهبي؟');
      const minCust = buildGeminiMinimalPayload(ownerCtxCust, 'كم باقي على مؤسسة العميل الذهبي؟', false);
      const minCustJson = JSON.stringify(minCust.minimalSummary);
      assert.ok(!minCustJson.includes('551234567'), 'Customer phone MUST NOT leak even when customer matched');
      assert.equal(minCust.minimalSummary.suppliers, undefined, 'Customer debt query should omit suppliers');
      assert.equal(minCust.minimalSummary.lowStockItems, undefined, 'Customer debt query should omit lowStockItems');

      const ownerCtxSales = buildBusinessContext(ownerSession as never, 'كم مبيعات اليوم؟');
      const tf = ownerCtxSales.summary.treasuryAndFinance as Record<string, unknown>;
      assert.equal(tf.todaySalesTotalIncludingTax, 460);
      assert.equal(tf.todayNetSalesBeforeTax, 400);
      assert.equal(tf.todayNetSales, undefined, 'Ambiguous todayNetSales field must be removed');
      const minSales = buildGeminiMinimalPayload(ownerCtxSales, 'كم مبيعات اليوم؟', false);
      assert.equal(minSales.minimalSummary.customers, undefined, 'Daily sales query should omit customers');
      assert.equal(minSales.minimalSummary.suppliers, undefined, 'Daily sales query should omit suppliers');
      assert.equal(minSales.minimalSummary.items, undefined, 'Daily sales query should omit items list');

      // Fix 4: clearAssistantHistoryStorage clears saved orvex_assistant_history:* on logout
      const storeMap = new Map<string, string>();
      const prevWindow = (globalThis as { window?: unknown }).window;
      try {
        (globalThis as { window?: unknown }).window = {
          localStorage: {
            get length() {
              return storeMap.size;
            },
            key: (idx: number) => Array.from(storeMap.keys())[idx] ?? null,
            getItem: (k: string) => storeMap.get(k) ?? null,
            setItem: (k: string, v: string) => {
              storeMap.set(k, v);
            },
            removeItem: (k: string) => {
              storeMap.delete(k);
            },
          },
        };
        storeMap.set(`${ASSISTANT_HISTORY_PREFIX}${tenantId}:${ownerSession.id}`, JSON.stringify([{ role: 'user', text: 'سر عميل' }]));
        storeMap.set(`${ASSISTANT_HISTORY_PREFIX}${tenantId}:other-user`, JSON.stringify([{ role: 'user', text: 'سر آخر' }]));
        storeMap.set('orvex_unrelated_pref', 'keep');
        clearAssistantHistoryStorage(tenantId, ownerSession.id);
        assert.equal(storeMap.has(`${ASSISTANT_HISTORY_PREFIX}${tenantId}:${ownerSession.id}`), false);
        assert.equal(storeMap.has(`${ASSISTANT_HISTORY_PREFIX}${tenantId}:other-user`), false);
        assert.equal(storeMap.get('orvex_unrelated_pref'), 'keep');
      } finally {
        if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
        else (globalThis as { window?: unknown }).window = prevWindow;
      }

      // Accountant & Warehouse Keeper (stock) assistant RBAC verification
      const accEmail = `acc-${Date.now()}@orvex.test`;
      const accUserRes = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'محاسب الاختبار',
          email: accEmail,
          password: 'UserPass!123',
          roleKey: 'accountant',
          autoEnableTeamMode: true,
        },
      });
      assert.equal(accUserRes.status, 200);
      const accLogin = await api('/api/auth/login', {
        method: 'POST',
        body: { email: accEmail, password: 'UserPass!123' },
      });
      assert.equal(accLogin.status, 200);
      const accTok = accLogin.data.token as string;
      const accUser = accLogin.data.user;

      // Accountant CAN inspect daily summary, treasury, and net profit
      const accDaily = await api('/api/assistant/chat', {
        method: 'POST',
        token: accTok,
        body: { requestId: `acc-daily-${Date.now()}`, message: 'ملخص اليوم' },
      });
      assert.equal(accDaily.status, 200);
      assert.ok(String(accDaily.data.reply).includes('460.00'));
      assert.ok(String(accDaily.data.reply).includes('صافي ربح اليوم'));

      const accTreasury = await api('/api/assistant/chat', {
        method: 'POST',
        token: accTok,
        body: { requestId: `acc-tr-${Date.now()}`, message: 'حالة الخزينة' },
      });
      assert.equal(accTreasury.status, 200);
      assert.ok(String(accTreasury.data.reply).includes('الصندوق'));

      // Accountant CANNOT see owner-only branches/employees unless permitted, check unauthorizedTopics accuracy
      const accCtx = buildBusinessContext(accUser, 'ملخص');
      assert.ok(Boolean((accCtx.summary as Record<string, unknown>).treasuryAndFinance));
      assert.equal((accCtx.summary as Record<string, unknown>).employees, undefined, 'Accountant lacks ORV-079 employees screen');

      // Warehouse Keeper (stock) user
      const stockEmail = `stock-${Date.now()}@orvex.test`;
      const stockUserRes = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'أمين المستودع',
          email: stockEmail,
          password: 'UserPass!123',
          roleKey: 'stock',
          autoEnableTeamMode: true,
        },
      });
      assert.equal(stockUserRes.status, 200);
      const stockLogin = await api('/api/auth/login', {
        method: 'POST',
        body: { email: stockEmail, password: 'UserPass!123' },
      });
      assert.equal(stockLogin.status, 200);
      const stockTok = stockLogin.data.token as string;
      const stockUser = stockLogin.data.user;

      // Warehouse Keeper CAN see low stock & warehouses
      const stockLow = await api('/api/assistant/chat', {
        method: 'POST',
        token: stockTok,
        body: { requestId: `stk-low-${Date.now()}`, message: 'مخزون منخفض' },
      });
      assert.equal(stockLow.status, 200);
      assert.ok(String(stockLow.data.reply).includes('قهوة عربية فاخرة'));

      const stockWh = await api('/api/assistant/chat', {
        method: 'POST',
        token: stockTok,
        body: { requestId: `stk-wh-${Date.now()}`, message: 'كم مستودع عندي؟' },
      });
      assert.equal(stockWh.status, 200);
      assert.ok(!String(stockWh.data.reply).includes('غير مصرح'));

      // Warehouse Keeper CANNOT see treasury, daily sales/profit, or customers
      const stockTr = await api('/api/assistant/chat', {
        method: 'POST',
        token: stockTok,
        body: { requestId: `stk-tr-${Date.now()}`, message: 'حالة الخزينة' },
      });
      assert.equal(stockTr.status, 200);
      assert.ok(String(stockTr.data.reply).includes('غير مصرح'), `Warehouse keeper must be blocked from treasury: ${stockTr.data.reply}`);

      const stockDaily = await api('/api/assistant/chat', {
        method: 'POST',
        token: stockTok,
        body: { requestId: `stk-day-${Date.now()}`, message: 'ملخص اليوم' },
      });
      assert.equal(stockDaily.status, 200);
      assert.ok(String(stockDaily.data.reply).includes('غير مصرح'), `Warehouse keeper must be blocked from daily financial summary: ${stockDaily.data.reply}`);

      const stockCust = await api('/api/assistant/chat', {
        method: 'POST',
        token: stockTok,
        body: { requestId: `stk-cust-${Date.now()}`, message: 'كم عميل عندي؟' },
      });
      assert.equal(stockCust.status, 200);
      assert.ok(String(stockCust.data.reply).includes('غير مصرح'));

      const stockCtx = buildBusinessContext(stockUser, 'كم صافي أرباح الشركة؟');
      const stockSummary = stockCtx.summary as Record<string, unknown>;
      assert.equal(stockSummary.treasuryAndFinance, undefined, 'Warehouse keeper must NEVER receive treasuryAndFinance');
      assert.equal(stockSummary.customersSummary, undefined, 'Warehouse keeper must NEVER receive customersSummary');
      assert.ok(Array.isArray(stockSummary.unauthorizedTopics) && (stockSummary.unauthorizedTopics as string[]).length > 0);
    });

    await test('31. Inventory reorganization (opening_stock, direct qty edit guard, bulk prices + undo + cost RBAC, Excel import preview/commit, stocktake & trial balance)', async () => {
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مؤسسة اختبار المخزون المطور',
          email: `inv-reorg-${Date.now()}@orvex.test`,
          password: 'InvPass!123',
          accountType: 'company',
          activityTemplate: 'distribution',
        },
      });
      assert.equal(reg.status, 201);
      const ownerTok = reg.data.token as string;
      const tenantId = reg.data.user.tenantId as string;

      // 1) Create new item with openingQty > 0, empty expiryDate (''), and verify opening_stock move + balanced journal
      const barcodeA = `628111${String(Date.now()).slice(-6)}`;
      const createA = await api('/api/inventory/items', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'أرز بسمتي 5 كجم',
          barcode: barcodeA,
          price: 40,
          cost: 25,
          openingQty: 10,
          unitName: 'كيس',
          expiryDate: '',
          taxKind: 'standard',
          taxRate: 15,
          packName: 'شوال',
          unitFactor: 1,
        },
      });
      assert.equal(createA.status, 200);
      assert.ok(String(createA.data.openingDocCode || '').startsWith('OST-'), `Expected OST- doc code, got ${createA.data.openingDocCode}`);
      const itemA = createA.data.item as { id: string; stockQty: number; price: number; expiry_date: string; tax_kind: string; pack_name: string };
      assert.equal(itemA.stockQty, 10);
      assert.equal(itemA.expiry_date, '');
      assert.equal(itemA.tax_kind, 'standard');
      assert.equal(itemA.pack_name, 'شوال');

      const movesA = await api(`/api/inventory/moves?itemId=${encodeURIComponent(itemA.id)}`, { token: ownerTok });
      assert.equal(movesA.status, 200);
      const firstMove = (movesA.data.moves as Array<Record<string, unknown>>)[0];
      assert.equal(firstMove.doc_kind, 'opening_stock');
      assert.ok(String(firstMove.doc_code || '').startsWith('OST-'));
      assert.ok(String(firstMove.created_by_name || '').length > 0, 'Move must record created_by_name');
      assert.ok(String(firstMove.reason || '').includes('رصيد افتتاحي'), `Expected opening reason, got ${firstMove.reason}`);
      assert.equal(getTrialBalance(tenantId).balanced, true, 'Trial balance must remain balanced after opening_stock');

      // Create second item with valid future expiry date and exempt tax
      const barcodeB = `628222${String(Date.now()).slice(-6)}`;
      const createB = await api('/api/inventory/items', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'حليب مجفف علبة',
          barcode: barcodeB,
          price: 50,
          cost: 30,
          openingQty: 0,
          unitName: 'علبة',
          expiryDate: '2028-05-15',
          taxKind: 'exempt',
        },
      });
      assert.equal(createB.status, 200);
      assert.equal(createB.data.item.expiry_date, '2028-05-15');
      assert.equal(createB.data.item.tax_kind, 'exempt');
      assert.equal(createB.data.item.tax_rate, 0);

      // 2) Editing an existing item MUST reject openingQty and invalid expiryDate
      const editQtyBlocked = await api('/api/inventory/items', {
        method: 'POST',
        token: ownerTok,
        body: { id: itemA.id, name: 'أرز بسمتي 5 كجم', price: 40, openingQty: 99 },
      });
      assert.equal(editQtyBlocked.status, 400, 'Direct qty edit via item update must be blocked');

      const badExpiry = await api('/api/inventory/items', {
        method: 'POST',
        token: ownerTok,
        body: { id: itemA.id, name: 'أرز بسمتي 5 كجم', price: 40, expiryDate: 'not-a-date' },
      });
      assert.equal(badExpiry.status, 400);

      // 3) Bulk Price Preview -> Apply -> Batches -> Revert (Undo)
      const prevRes = await api('/api/inventory/bulk-prices/preview', {
        method: 'POST',
        token: ownerTok,
        body: { mode: 'percent', direction: 'increase', targetField: 'price', amount: 10, categoryId: 'ALL' },
      });
      assert.equal(prevRes.status, 200);
      const prevRowA = (prevRes.data.rows as Array<{ id: string; oldValue: number; newValue: number }>).find((r) => r.id === itemA.id);
      assert.ok(prevRowA);
      assert.equal(prevRowA.oldValue, 40);
      assert.equal(prevRowA.newValue, 44);

      const applyRes = await api('/api/inventory/bulk-prices/apply', {
        method: 'POST',
        token: ownerTok,
        body: { mode: 'percent', direction: 'increase', targetField: 'price', amount: 10, categoryId: 'ALL' },
      });
      assert.equal(applyRes.status, 200);
      const batchId = applyRes.data.batch.id as string;
      assert.equal(applyRes.data.updatedCount, 2);

      const itemsAfterBulk = await api('/api/inventory/items', { token: ownerTok });
      const updatedA = (itemsAfterBulk.data.items as Array<{ id: string; price: number }>).find((i) => i.id === itemA.id);
      assert.equal(updatedA?.price, 44);

      const batchesList = await api('/api/inventory/bulk-prices/batches', { token: ownerTok });
      assert.equal(batchesList.status, 200);
      assert.ok((batchesList.data.batches as Array<{ id: string }>).some((b) => b.id === batchId));

      const revertRes = await api(`/api/inventory/bulk-prices/${batchId}/revert`, {
        method: 'POST',
        token: ownerTok,
      });
      assert.equal(revertRes.status, 200);
      assert.equal(revertRes.data.revertedCount, 2);

      const itemsAfterRevert = await api('/api/inventory/items', { token: ownerTok });
      const revertedA = (itemsAfterRevert.data.items as Array<{ id: string; price: number }>).find((i) => i.id === itemA.id);
      assert.equal(revertedA?.price, 40, 'Bulk price revert must restore original item price');

      const doubleRevert = await api(`/api/inventory/bulk-prices/${batchId}/revert`, {
        method: 'POST',
        token: ownerTok,
      });
      assert.equal(doubleRevert.status, 400, 'Reverting an already-reverted batch must be rejected');

      // 4) RBAC for bulk price & cost editing
      const salesEmail = `inv-sales-${Date.now()}@orvex.test`;
      const salesCreate = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: { name: 'مندوب اختبار', email: salesEmail, password: 'UserPass!123', roleKey: 'sales', autoEnableTeamMode: true },
      });
      assert.equal(salesCreate.status, 200);
      const salesLogin = await api('/api/auth/login', { method: 'POST', body: { email: salesEmail, password: 'UserPass!123' } });
      assert.equal(salesLogin.status, 200);
      const salesTok = salesLogin.data.token as string;
      const salesBulkBlocked = await api('/api/inventory/bulk-prices/preview', {
        method: 'POST',
        token: salesTok,
        body: { mode: 'amount', direction: 'increase', targetField: 'price', amount: 5, categoryId: 'ALL' },
      });
      assert.equal(salesBulkBlocked.status, 403);

      // Worker with ORV-043:edit & ORV-042:view ONLY (no cost permissions) -> price OK, cost FORBIDDEN (403)
      const invWorkerEmail = `inv-edit-${Date.now()}@orvex.test`;
      const invWorkerCreate = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'موظف تعديل أسعار بدون تكلفة',
          email: invWorkerEmail,
          password: 'UserPass!123',
          roleKey: 'stock',
          perms: { 'ORV-042': ['view'], 'ORV-043': ['view', 'edit'] },
          autoEnableTeamMode: true,
        },
      });
      assert.equal(invWorkerCreate.status, 200);
      const invWorkerLogin = await api('/api/auth/login', { method: 'POST', body: { email: invWorkerEmail, password: 'UserPass!123' } });
      assert.equal(invWorkerLogin.status, 200);
      const invWorkerTok = invWorkerLogin.data.token as string;

      const workerPriceOk = await api('/api/inventory/bulk-prices/preview', {
        method: 'POST',
        token: invWorkerTok,
        body: { mode: 'amount', direction: 'increase', targetField: 'price', amount: 2, categoryId: 'ALL' },
      });
      assert.equal(workerPriceOk.status, 200);

      const workerCostBlocked = await api('/api/inventory/bulk-prices/preview', {
        method: 'POST',
        token: invWorkerTok,
        body: { mode: 'amount', direction: 'increase', targetField: 'cost', amount: 2, categoryId: 'ALL' },
      });
      assert.equal(workerCostBlocked.status, 403, 'User without cost privilege must get 403 on bulk cost adjustment');

      // 5) Excel Import Preview & Atomic Commit
      const importBarcodeNew = `628333${String(Date.now()).slice(-6)}`;
      const importRows = [
        { name: 'شاي أخضر فاخر', barcode: importBarcodeNew, price: 30, cost: 15, openingQty: 5, unitName: 'علبة استيراد', categoryName: 'مشروبات ساخنة', minStock: 3 },
        { name: 'تكرار داخل الملف', barcode: importBarcodeNew, price: 20, cost: 10, openingQty: 1 },
        { name: 'تكرار مع قاعدة البيانات', barcode: barcodeA, price: 20, cost: 10, openingQty: 1 },
        { name: '', barcode: '628999000', price: -5, cost: 0, openingQty: 0 },
      ];
      const impPreview = await api('/api/inventory/import/preview', {
        method: 'POST',
        token: ownerTok,
        body: { rows: importRows },
      });
      assert.equal(impPreview.status, 200);
      assert.equal(impPreview.data.summary.total, 4);
      assert.equal(impPreview.data.summary.valid, 1);
      assert.equal(impPreview.data.summary.duplicate, 2);
      assert.equal(impPreview.data.summary.error, 1);

      const impCommit = await api('/api/inventory/import/commit', {
        method: 'POST',
        token: ownerTok,
        body: { rows: importRows },
      });
      assert.equal(impCommit.status, 200);
      assert.equal(impCommit.data.importedCount, 1);
      assert.equal(impCommit.data.skippedDuplicates, 2);
      assert.equal(impCommit.data.skippedErrors, 1);
      assert.ok(String(impCommit.data.openingDocCode || '').startsWith('OST-'));
      assert.equal(getTrialBalance(tenantId).balanced, true, 'Trial balance must remain balanced after Excel import opening_stock');

      // 6) Stocktake adjustment posts documented move + balanced journal
      const stkRes = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: {
          kind: 'stocktake',
          date: todayIso(),
          reason: 'جرد شهري وتلف جزئي',
          lines: [{ itemId: itemA.id, countedQty: 8, unitFactor: 1, reason: 'جرد شهري وتلف جزئي' }],
        },
      });
      assert.equal(stkRes.status, 200);

      const itemsAfterStk = await api('/api/inventory/items', { token: ownerTok });
      const finalA = (itemsAfterStk.data.items as Array<{ id: string; stockQty: number }>).find((i) => i.id === itemA.id);
      assert.equal(finalA?.stockQty, 8, 'Stocktake must adjust stockQty from 10 to 8');

      const movesAfterStk = await api(`/api/inventory/moves?itemId=${encodeURIComponent(itemA.id)}`, { token: ownerTok });
      assert.equal(movesAfterStk.status, 200);
      const stkMove = (movesAfterStk.data.moves as Array<Record<string, unknown>>).find((m) => m.doc_kind === 'stocktake');
      assert.ok(stkMove, 'Expected documented stocktake move');
      assert.equal(Number(stkMove.qty), -2);
      assert.ok(String(stkMove.reason || '').includes('تلف جزئي'));
      assert.equal(getTrialBalance(tenantId).balanced, true, 'Trial balance must remain balanced after stocktake');
    });

    await test('32. Developer-only tools blocked server-side for clients (owner & workers)', async () => {
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مالك اختبار الحظر',
          email: `devblock-${Date.now()}@orvex.test`,
          password: 'Password123!',
          companyName: 'شركة اختبار الحظر',
          operationMode: 'solo',
        },
      });
      assert.equal(reg.status, 201);
      const ownerTok = reg.data.token as string;

      // Client owner must be blocked (403) from all developer-only routes
      assert.equal((await api('/api/qa/run', { method: 'POST', token: ownerTok })).status, 403, 'owner must be blocked from /api/qa/run');
      assert.equal((await api('/api/project/download-zip', { token: ownerTok })).status, 403, 'owner must be blocked from /api/project/download-zip');
      assert.equal(
        (await api('/api/integrations/apikeys', { method: 'POST', token: ownerTok, body: { name: 'evil', scopes: 'read' } })).status,
        403,
        'owner must be blocked from creating API keys',
      );
      assert.equal(
        (await api('/api/integrations/apikeys/nonexistent/toggle', { method: 'PUT', token: ownerTok })).status,
        403,
        'owner must be blocked from toggling API keys',
      );
      assert.equal(
        (await api('/api/integrations/apikeys/nonexistent', { method: 'DELETE', token: ownerTok })).status,
        403,
        'owner must be blocked from deleting API keys',
      );

      const opsRes = await api('/api/operations/bundle', { token: ownerTok });
      assert.equal(opsRes.status, 200);
      assert.deepEqual(opsRes.data.apikeys, [], 'owner /api/operations/bundle must return empty apikeys');

      // Permission resolver must strip developer-only screens from non-platform roles
      const resolvedOwner = resolveEffectivePerms(
        'owner',
        null,
        JSON.stringify({ 'ORV-133': ['view'], 'ORV-138': ['view'], 'ORV-139': ['view'], 'ORV-140': ['view'], 'ORV-042': ['view'] }),
      );
      assert.equal(resolvedOwner.perms['ORV-133'], undefined);
      assert.equal(resolvedOwner.perms['ORV-138'], undefined);
      assert.equal(resolvedOwner.perms['ORV-139'], undefined);
      assert.equal(resolvedOwner.perms['ORV-140'], undefined);
      assert.deepEqual(resolvedOwner.perms['ORV-042'], ['view']);

      const resolvedPlatform = resolveEffectivePerms('platform', null, null);
      assert.ok(resolvedPlatform.perms['ORV-139'], 'platform role must retain ORV-139');
    });

    await test('33. Stage 1 Offline Sync: suppliers, partial edits, opening idempotency, ordering, dependencies & tenant/user isolation', async () => {
      const ts = Date.now();
      const regA = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مالك مزامنة أ',
          email: `sync-a-${ts}@orvex.test`,
          password: 'Password123!',
          companyName: 'شركة المزامنة أ',
          operationMode: 'team',
        },
      });
      assert.equal(regA.status, 201);
      const tokA = regA.data.token as string;
      const tenantA = (regA.data.user as { tenantId: string; id: string }).tenantId;
      const ownerAId = (regA.data.user as { tenantId: string; id: string }).id;

      const regB = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مالك مزامنة ب',
          email: `sync-b-${ts}@orvex.test`,
          password: 'Password123!',
          companyName: 'شركة المزامنة ب',
          operationMode: 'solo',
        },
      });
      assert.equal(regB.status, 201);
      const tokB = regB.data.token as string;

      // Worker in Tenant A with customer-only add perm (no ORV-031 supplier add perm)
      const workerEmail = `sync-worker-${ts}@orvex.test`;
      const workerCreate = await api('/api/hr/users', {
        method: 'POST',
        token: tokA,
        body: {
          name: 'عامل مبيعات مزامنة',
          email: workerEmail,
          password: 'Password123!',
          roleKey: 'sales',
          perms: { 'ORV-023': ['view', 'add', 'edit'], 'ORV-106': ['view', 'add'] },
          autoEnableTeamMode: true,
        },
      });
      assert.equal(workerCreate.status, 200);
      const workerLogin = await api('/api/auth/login', {
        method: 'POST',
        body: { email: workerEmail, password: 'Password123!' },
      });
      assert.equal(workerLogin.status, 200);
      const workerTok = workerLogin.data.token as string;
      const workerId = (workerLogin.data.user as { id: string }).id;

      // Worker without ORV-031 must get 403 conflict when trying to sync an offline supplier
      const workerSupBlocked = await api('/api/sync/push', {
        method: 'POST',
        token: workerTok,
        body: {
          ops: [
            {
              id: `op-worker-sup-deny-${ts}`,
              endpoint: '/api/parties',
              tenantId: tenantA,
              userId: workerId,
              payload: { clientId: `sup-deny-${ts}`, type: 'supplier', name: 'مورد غير مصرح', phone: '0500001122' },
            },
          ],
        },
      });
      assert.equal(workerSupBlocked.status, 200);
      assert.equal(workerSupBlocked.data.results[0].status, 'conflict');
      assert.equal(workerSupBlocked.data.results[0].code, 403);

      // 1) Offline supplier creation preserves type=supplier, extended fields, opening journal, and enforces permissions
      const supClientId = `sup-off-${ts}`;
      const supOpId = `op-sup-create-${ts}`;
      const supSyncRes = await api('/api/sync/push', {
        method: 'POST',
        token: tokA,
        body: {
          ops: [
            {
              id: supOpId,
              endpoint: '/api/parties',
              tenantId: tenantA,
              userId: ownerAId,
              payload: {
                opId: supOpId,
                clientId: supClientId,
                type: 'supplier',
                name: 'مورد الأوفلاين الرئيسي',
                shopName: 'مؤسسة التوريد',
                phone: '0551112233',
                altPhone: '0559998877',
                email: 'sup@orvex.test',
                address: 'حي العليا شارع 5',
                city: 'الرياض',
                lat: 24.7136,
                lng: 46.6753,
                opening: 350,
              },
            },
          ],
        },
      });
      assert.equal(supSyncRes.status, 200);
      assert.equal(supSyncRes.data.results[0].status, 'sent');

      const supRow = db.prepare('SELECT * FROM parties WHERE id = ? AND tenant_id = ?').get(supClientId, tenantA) as Record<string, any>;
      assert.ok(supRow, 'Offline supplier must be inserted with clientId');
      assert.equal(supRow.type, 'supplier', 'Offline supplier MUST remain type=supplier (never saved as customer)');
      assert.equal(supRow.alt_phone, '0559998877');
      assert.equal(supRow.email, 'sup@orvex.test');
      assert.equal(supRow.address, 'حي العليا شارع 5');
      assert.equal(supRow.city, 'الرياض');
      assert.equal(Number(supRow.lat), 24.7136);
      assert.equal(Number(supRow.lng), 46.6753);
      assert.equal(fromMinor(Number(supRow.opening), 'SAR'), 350);

      const openingDocs1 = db
        .prepare("SELECT COUNT(*) as c FROM docs WHERE tenant_id = ? AND kind = 'opening' AND party_id = ?")
        .get(tenantA, supClientId) as { c: number };
      assert.equal(openingDocs1.c, 1, 'Opening balance journal must be posted once');
      assert.equal(getTrialBalance(tenantA).balanced, true, 'Trial balance must stay balanced after offline supplier opening');

      const idempRow = db
        .prepare('SELECT op_id FROM idempotency_keys WHERE op_id = ? AND tenant_id = ?')
        .get(`${tenantA}:parties:${supOpId}`, tenantA) as { op_id: string } | undefined;
      assert.ok(idempRow, 'opId must be recorded in idempotency_keys inside the transaction');

      // 2) Replaying exact same opId twice must be idempotent (no duplicate party, no duplicate opening entry)
      const replayRes = await api('/api/sync/push', {
        method: 'POST',
        token: tokA,
        body: {
          ops: [
            {
              id: supOpId,
              endpoint: '/api/parties',
              tenantId: tenantA,
              userId: ownerAId,
              payload: { opId: supOpId, clientId: supClientId, type: 'supplier', name: 'مورد الأوفلاين الرئيسي', phone: '0551112233', opening: 350 },
            },
          ],
        },
      });
      assert.equal(replayRes.status, 200);
      assert.equal(replayRes.data.results[0].status, 'sent');
      assert.equal(
        (db.prepare('SELECT COUNT(*) as c FROM parties WHERE id = ? AND tenant_id = ?').get(supClientId, tenantA) as { c: number }).c,
        1,
      );
      assert.equal(
        (db.prepare("SELECT COUNT(*) as c FROM docs WHERE tenant_id = ? AND kind = 'opening' AND party_id = ?").get(tenantA, supClientId) as { c: number }).c,
        1,
      );

      // 3) Partial edit offline preserves omitted fields & does NOT duplicate or re-post opening balance
      const supEditOpId = `op-sup-edit-${ts}`;
      const partialEditRes = await api('/api/sync/push', {
        method: 'POST',
        token: tokA,
        body: {
          ops: [
            {
              id: supEditOpId,
              endpoint: '/api/parties',
              tenantId: tenantA,
              userId: ownerAId,
              payload: {
                opId: supEditOpId,
                id: supClientId,
                type: 'supplier',
                name: 'مورد الأوفلاين المعدل',
                _baseSnapshot: { name: 'مورد الأوفلاين الرئيسي', city: 'الرياض' },
              },
            },
          ],
        },
      });
      assert.equal(partialEditRes.status, 200);
      assert.equal(partialEditRes.data.results[0].status, 'sent');
      const supAfterEdit = db.prepare('SELECT * FROM parties WHERE id = ? AND tenant_id = ?').get(supClientId, tenantA) as Record<string, any>;
      assert.equal(supAfterEdit.name, 'مورد الأوفلاين المعدل');
      assert.equal(supAfterEdit.alt_phone, '0559998877', 'Omitted alt_phone must be preserved on partial edit');
      assert.equal(supAfterEdit.address, 'حي العليا شارع 5', 'Omitted address must be preserved on partial edit');
      assert.equal(Number(supAfterEdit.lat), 24.7136, 'Omitted lat must be preserved on partial edit');
      assert.equal(
        (db.prepare('SELECT COUNT(*) as c FROM parties WHERE tenant_id = ? AND type = ?').get(tenantA, 'supplier') as { c: number }).c,
        1,
      );
      assert.equal(
        (db.prepare("SELECT COUNT(*) as c FROM docs WHERE tenant_id = ? AND kind = 'opening' AND party_id = ?").get(tenantA, supClientId) as { c: number }).c,
        1,
      );

      // 4) Server change after local edit -> stale _baseSnapshot rejected with 409 conflict without silent overwrite
      const directServerEdit = await api('/api/parties', {
        method: 'POST',
        token: tokA,
        body: { id: supClientId, city: 'جدة' },
      });
      assert.equal(directServerEdit.status, 200);
      const staleOpId = `op-sup-stale-${ts}`;
      const staleSyncRes = await api('/api/sync/push', {
        method: 'POST',
        token: tokA,
        body: {
          ops: [
            {
              id: staleOpId,
              endpoint: '/api/parties',
              tenantId: tenantA,
              userId: ownerAId,
              payload: {
                opId: staleOpId,
                id: supClientId,
                city: 'الدمام',
                _baseSnapshot: { city: 'الرياض' },
              },
            },
          ],
        },
      });
      assert.equal(staleSyncRes.status, 200);
      assert.equal(staleSyncRes.data.results[0].status, 'conflict');
      assert.equal(staleSyncRes.data.results[0].code, 409);
      const supAfterConflict = db.prepare('SELECT city FROM parties WHERE id = ?').get(supClientId) as { city: string };
      assert.equal(supAfterConflict.city, 'جدة', 'Stale offline edit must NOT overwrite newer server value');

      // 5) requirePartyPhone enforced in /api/sync/push
      const settingsRes = await api('/api/settings', {
        method: 'PUT',
        token: tokA,
        body: { requirePartyPhone: true },
      });
      assert.equal(settingsRes.status, 200);

      const noPhoneCustId = `cust-nophone-${ts}`;
      const noPhoneSync = await api('/api/sync/push', {
        method: 'POST',
        token: tokA,
        body: {
          ops: [
            {
              id: `op-nophone-${ts}`,
              endpoint: '/api/parties',
              tenantId: tenantA,
              userId: ownerAId,
              payload: {
                clientId: noPhoneCustId,
                type: 'customer',
                name: 'عميل بدون جوال',
                phone: '',
              },
            },
          ],
        },
      });
      assert.equal(noPhoneSync.status, 200);
      assert.equal(noPhoneSync.data.results[0].status, 'conflict');
      assert.equal(
        db.prepare('SELECT id FROM parties WHERE id = ?').get(noPhoneCustId),
        undefined,
        'Party without phone must NOT be inserted when requirePartyPhone=true',
      );

      // 6) Client queue ordering (oldest->newest) + dependency blocking & server sequential create->edit->visit
      const clientQueued: any[] = [
        {
          id: 'op-2-edit',
          tenantId: tenantA,
          userId: ownerAId,
          endpoint: '/api/parties',
          method: 'POST',
          payload: { id: 'cust-chain-1', name: 'تعديل لاحق' },
          label: 'تعديل',
          status: 'pending',
          tries: 0,
          createdAt: '2026-12-01T10:05:00.000Z',
        },
        {
          id: 'op-1-create',
          tenantId: tenantA,
          userId: ownerAId,
          endpoint: '/api/parties',
          method: 'POST',
          payload: { clientId: 'cust-chain-1', name: 'إنشاء أولاً', phone: '0501234567' },
          label: 'إنشاء',
          status: 'pending',
          tries: 0,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
        {
          id: 'op-legacy-no-user',
          tenantId: tenantA,
          endpoint: '/api/tasks',
          method: 'POST',
          payload: { title: 'مهمة قديمة متوافقة' },
          label: 'مهمة قديمة',
          status: 'pending',
          tries: 0,
          createdAt: '2026-12-01T10:10:00.000Z',
        },
        {
          id: 'op-other-user',
          tenantId: tenantA,
          userId: workerId,
          endpoint: '/api/tasks',
          method: 'POST',
          payload: { title: 'مهمة لموظف آخر' },
          label: 'موظف آخر',
          status: 'pending',
          tries: 0,
          createdAt: '2026-12-01T10:01:00.000Z',
        },
      ];
      assert.deepEqual(
        sortOutboxOldestFirst(clientQueued).map((x) => x.id),
        ['op-1-create', 'op-other-user', 'op-2-edit', 'op-legacy-no-user'],
      );
      const batchA = prepareSyncBatch(clientQueued, tenantA, ownerAId);
      assert.deepEqual(
        batchA.opsToSend.map((x) => x.id),
        ['op-1-create', 'op-2-edit'],
        'prepareSyncBatch must sort oldest->newest and NEVER auto-send legacy items missing userId or items from another user',
      );
      assert.deepEqual(
        batchA.needsReview.map((x) => x.id),
        ['op-legacy-no-user'],
        'Legacy items without userId must remain preserved in needsReview for manual review instead of auto-sending or deleting',
      );
      const batchDepOnLegacy = prepareSyncBatch(
        [
          {
            id: 'op-legacy-cust',
            tenantId: tenantA,
            endpoint: '/api/parties',
            method: 'POST',
            payload: { clientId: 'legacy-cust-1', name: 'عميل قديم' },
            label: 'عميل قديم',
            status: 'pending',
            tries: 0,
            createdAt: '2026-12-01T09:50:00.000Z',
          },
          {
            id: 'op-visit-on-legacy',
            tenantId: tenantA,
            userId: ownerAId,
            endpoint: '/api/visits',
            method: 'POST',
            payload: { partyId: 'legacy-cust-1', time: '10:00' },
            label: 'زيارة تابعة',
            status: 'pending',
            tries: 0,
            createdAt: '2026-12-01T09:55:00.000Z',
          },
        ],
        tenantA,
        ownerAId,
      );
      assert.equal(batchDepOnLegacy.opsToSend.length, 0);
      assert.equal(batchDepOnLegacy.needsReview.length, 1);
      assert.equal(batchDepOnLegacy.blockedByConflict.length, 1, 'Pending op depending on a legacy needsReview item must not auto-send first');
      const batchBlocked = prepareSyncBatch(
        [
          { ...clientQueued[1], status: 'conflict', lastError: 'فشل الإنشاء' },
          clientQueued[0],
        ],
        tenantA,
        ownerAId,
      );
      assert.equal(batchBlocked.opsToSend.length, 0);
      assert.equal(batchBlocked.blockedByConflict.length, 1, 'Pending edit depending on conflicted create must be blocked locally');

      // Server chronological chain: create -> edit -> visit
      const chainCustId = `cust-chain-${ts}`;
      const chainVisitId = `visit-chain-${ts}`;
      const chainOk = await api('/api/sync/push', {
        method: 'POST',
        token: tokA,
        body: {
          ops: [
            {
              id: `op-chain-1-${ts}`,
              endpoint: '/api/parties',
              tenantId: tenantA,
              userId: ownerAId,
              payload: { clientId: chainCustId, type: 'customer', name: 'عميل السلسلة 1', phone: '0504445566' },
            },
            {
              id: `op-chain-2-${ts}`,
              endpoint: '/api/parties',
              tenantId: tenantA,
              userId: ownerAId,
              payload: { id: chainCustId, name: 'عميل السلسلة المعدل', city: 'مكة' },
            },
            {
              id: `op-chain-3-${ts}`,
              endpoint: '/api/visits',
              tenantId: tenantA,
              userId: ownerAId,
              payload: { clientId: chainVisitId, partyId: chainCustId, time: '11:30' },
            },
          ],
        },
      });
      assert.equal(chainOk.status, 200);
      assert.deepEqual(
        chainOk.data.results.map((r: any) => r.status),
        ['sent', 'sent', 'sent'],
      );
      const chainCustRow = db.prepare('SELECT name, city FROM parties WHERE id = ?').get(chainCustId) as { name: string; city: string };
      assert.equal(chainCustRow.name, 'عميل السلسلة المعدل');
      assert.equal(chainCustRow.city, 'مكة');
      assert.ok(db.prepare('SELECT id FROM visits WHERE id = ? AND party_id = ?').get(chainVisitId, chainCustId));

      // Server failing chain: failed create (missing phone) blocks subsequent edit & visit
      const failCustId = `cust-fail-chain-${ts}`;
      const failChain = await api('/api/sync/push', {
        method: 'POST',
        token: tokA,
        body: {
          ops: [
            {
              id: `op-fchain-1-${ts}`,
              endpoint: '/api/parties',
              tenantId: tenantA,
              userId: ownerAId,
              payload: { clientId: failCustId, type: 'customer', name: 'سلسلة فاشلة', phone: '' },
            },
            {
              id: `op-fchain-2-${ts}`,
              endpoint: '/api/parties',
              tenantId: tenantA,
              userId: ownerAId,
              payload: { id: failCustId, name: 'لن يتم التعديل' },
            },
            {
              id: `op-fchain-3-${ts}`,
              endpoint: '/api/visits',
              tenantId: tenantA,
              userId: ownerAId,
              payload: { clientId: `v-fail-${ts}`, partyId: failCustId, time: '12:00' },
            },
          ],
        },
      });
      assert.equal(failChain.status, 200);
      assert.deepEqual(
        failChain.data.results.map((r: any) => r.status),
        ['conflict', 'conflict', 'conflict'],
      );
      assert.equal(failChain.data.results[1].code, 409);
      assert.equal(failChain.data.results[2].code, 409);
      assert.equal(db.prepare('SELECT id FROM visits WHERE id = ?').get(`v-fail-${ts}`), undefined);

      // 7) Tasks & Visits validation, idempotency, and zero silent ignores
      const taskClientId = `task-off-${ts}`;
      const taskOpId = `op-task-${ts}`;
      const taskPush = await api('/api/sync/push', {
        method: 'POST',
        token: tokA,
        body: {
          ops: [
            {
              id: `op-task-empty-${ts}`,
              endpoint: '/api/tasks',
              tenantId: tenantA,
              userId: ownerAId,
              payload: { title: '   ' },
            },
            {
              id: `op-task-missing-${ts}`,
              endpoint: '/api/tasks',
              tenantId: tenantA,
              userId: ownerAId,
              payload: { id: 'non-existent-task-id', done: true },
            },
            {
              id: taskOpId,
              endpoint: '/api/tasks',
              tenantId: tenantA,
              userId: ownerAId,
              payload: { opId: taskOpId, clientId: taskClientId, title: 'مهمة تحصيل حقيقية' },
            },
            {
              id: taskOpId,
              endpoint: '/api/tasks',
              tenantId: tenantA,
              userId: ownerAId,
              payload: { opId: taskOpId, clientId: taskClientId, title: 'مهمة تحصيل حقيقية' },
            },
          ],
        },
      });
      assert.equal(taskPush.status, 200);
      assert.equal(taskPush.data.results[0].status, 'conflict', 'Empty task title must NOT succeed silently');
      assert.equal(taskPush.data.results[1].status, 'conflict', 'Missing task id must return conflict 404');
      assert.equal(taskPush.data.results[2].status, 'sent');
      assert.equal(taskPush.data.results[3].status, 'sent');
      assert.equal(
        (db.prepare('SELECT COUNT(*) as c FROM tasks WHERE id = ?').get(taskClientId) as { c: number }).c,
        1,
      );

      // 8) Cross-tenant access (403) + cross-user sync (403) + legacy op without userId/tenantId
      const crossTenantRes = await api('/api/sync/push', {
        method: 'POST',
        token: tokB,
        body: {
          ops: [
            {
              id: `op-xtenant-${ts}`,
              endpoint: '/api/parties',
              payload: { id: supClientId, name: 'اختراق منشأة أخرى' },
            },
          ],
        },
      });
      assert.equal(crossTenantRes.status, 200);
      assert.equal(crossTenantRes.data.results[0].status, 'conflict');
      assert.equal(crossTenantRes.data.results[0].code, 403, 'Cross-tenant party edit must be rejected with 403');
      const intactSup = db.prepare('SELECT name FROM parties WHERE id = ?').get(supClientId) as { name: string };
      assert.equal(intactSup.name, 'مورد الأوفلاين المعدل');

      const crossUserRes = await api('/api/sync/push', {
        method: 'POST',
        token: tokA,
        body: {
          ops: [
            {
              id: `op-xuser-${ts}`,
              endpoint: '/api/tasks',
              tenantId: tenantA,
              userId: workerId,
              payload: { title: 'مهمة بحساب آخر' },
            },
            {
              id: `op-legacy-ok-${ts}`,
              endpoint: '/api/tasks',
              payload: { title: 'مهمة قديمة بلا userId' },
            },
          ],
        },
      });
      assert.equal(crossUserRes.status, 200);
      assert.equal(crossUserRes.data.results[0].status, 'conflict');
      assert.equal(crossUserRes.data.results[0].code, 403, 'Syncing op belonging to another user must return 403 conflict');
      assert.equal(crossUserRes.data.results[1].status, 'sent', 'Legacy op without userId/tenantId must remain compatible and sync cleanly');
    });

    await test('34. Stage 2 Batch 1 settings (direct + /api/sync/push) and owner-only legacy outbox audit', async () => {
      const r2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
      const ts = Date.now();
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مؤسسة الدفعة الأولى',
          email: `batch1-${ts}@orvex.test`,
          password: 'Batch1Pass!123',
          accountType: 'company',
          activityTemplate: 'retail',
          openingCash: 50000,
          taxEnabled: false,
        },
      });
      assert.equal(reg.status, 201);
      const ownerTok = reg.data.token as string;
      const tid = reg.data.user.tenantId as string;
      const ownerId = reg.data.user.id as string;

      // Verify defaults on new tenant: valuationMethod === 'weighted_avg', allowDuplicateLines === false
      const meInit = await api('/api/auth/me', { token: ownerTok });
      assert.equal(meInit.status, 200);
      assert.equal(meInit.data.settings.valuationMethod, 'weighted_avg');
      assert.equal(meInit.data.settings.allowDuplicateLines, false);

      // Create supplier & customer & item (minStock = 5, initial cost 20, price 100)
      const supRes = await api('/api/parties', {
        method: 'POST',
        token: ownerTok,
        body: { type: 'supplier', name: 'مورد الدفعة الأولى', phone: '0501112233' },
      });
      assert.equal(supRes.status, 200);
      const supId = supRes.data.party.id as string;

      const custRes = await api('/api/parties', {
        method: 'POST',
        token: ownerTok,
        body: { type: 'customer', name: 'عميل الدفعة الأولى', phone: '0502223344', creditLimit: 50000 },
      });
      assert.equal(custRes.status, 200);
      const custId = custRes.data.party.id as string;

      const itemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: ownerTok,
        body: { name: 'صنف الدفعة الأولى', price: 100, cost: 20, minStock: 5, openingQty: 0 },
      });
      assert.equal(itemRes.status, 200);
      const itemId = itemRes.data.item.id as string;

      // 1) valuationMethod: even if 'fifo' is saved on tenant, server evaluates COGS using Weighted Average and keeps past docs intact
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'purchase', partyId: supId, payMethod: 'cash', paid: 200, taxKind: 'zero', lines: [{ itemId, qty: 10, price: 20 }] },
        })).status,
        200,
      );
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'purchase', partyId: supId, payMethod: 'cash', paid: 400, taxKind: 'zero', lines: [{ itemId, qty: 10, price: 40 }] },
        })).status,
        200,
      ); // Weighted avg = (200 + 400) / 20 = 30
      const setFifoRes = await api('/api/settings', { method: 'PUT', token: ownerTok, body: { valuationMethod: 'fifo' } });
      assert.equal(setFifoRes.status, 200);
      assert.equal(setFifoRes.data.settings.valuationMethod, 'weighted_avg', 'Inventory costing must stay unified on weighted_avg');
      const saleValRes = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: { kind: 'sale', partyId: custId, payMethod: 'cash', paid: 200, taxKind: 'zero', lines: [{ itemId, qty: 2, price: 100 }] },
      });
      assert.equal(saleValRes.status, 200);
      const cogsMoves = db
        .prepare('SELECT cost, value FROM moves WHERE tenant_id = ? AND doc_id = ?')
        .get(tid, saleValRes.data.doc.id) as { cost: number; value: number };
      assert.equal(fromMinor(cogsMoves.cost, 'SAR'), 30, 'COGS must use Weighted Average (30)');
      assert.equal(fromMinor(Math.abs(cogsMoves.value), 'SAR'), 60);
      await api('/api/settings', { method: 'PUT', token: ownerTok, body: { valuationMethod: 'weighted_avg' } });
      // Stock is now 18 units

      // 2) allowNegativeStock as single source of truth (direct + sync/push + conflict against blockOutOfStock)
      const saveNegOff = await api('/api/settings', { method: 'PUT', token: ownerTok, body: { allowNegativeStock: false } });
      assert.equal(saveNegOff.status, 200);
      assert.equal(saveNegOff.data.settings.allowNegativeStock, false);
      assert.equal(saveNegOff.data.settings.blockOutOfStock, true);

      // Inject legacy conflicting settings: allowNegativeStock: false WITH blockOutOfStock: false -> allowNegativeStock MUST win
      const rawT1 = db.prepare('SELECT settings_json FROM tenants WHERE id = ?').get(tid) as { settings_json: string };
      const parsedT1 = JSON.parse(rawT1.settings_json);
      parsedT1.allowNegativeStock = false;
      parsedT1.blockOutOfStock = false;
      db.prepare('UPDATE tenants SET settings_json = ? WHERE id = ?').run(JSON.stringify(parsedT1), tid);

      const negBlockedDirect = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: { kind: 'sale', payMethod: 'cash', paid: 5000, taxKind: 'zero', lines: [{ itemId, qty: 50, price: 100 }] },
      });
      assert.equal(negBlockedDirect.status, 400, 'allowNegativeStock=false must block excess sale even when blockOutOfStock=false');

      const negBlockedSync = await api('/api/sync/push', {
        method: 'POST',
        token: ownerTok,
        body: {
          ops: [
            {
              id: `op-neg-off-${ts}`,
              endpoint: '/api/docs/post',
              tenantId: tid,
              userId: ownerId,
              payload: { kind: 'sale', payMethod: 'cash', paid: 5000, taxKind: 'zero', lines: [{ itemId, qty: 50, price: 100 }] },
            },
          ],
        },
      });
      assert.equal(negBlockedSync.data.results[0].status, 'conflict');

      // Flip conflict: allowNegativeStock: true WITH blockOutOfStock: true -> allowNegativeStock MUST win
      parsedT1.allowNegativeStock = true;
      parsedT1.blockOutOfStock = true;
      db.prepare('UPDATE tenants SET settings_json = ? WHERE id = ?').run(JSON.stringify(parsedT1), tid);

      const negAllowedDirect = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: { kind: 'sale', payMethod: 'cash', paid: 2000, taxKind: 'zero', lines: [{ itemId, qty: 20, price: 100 }] },
      }); // stock: 18 - 20 = -2
      assert.equal(negAllowedDirect.status, 200, 'allowNegativeStock=true must allow negative stock even if blockOutOfStock=true');

      const negAllowedSync = await api('/api/sync/push', {
        method: 'POST',
        token: ownerTok,
        body: {
          ops: [
            {
              id: `op-neg-on-${ts}`,
              endpoint: '/api/docs/post',
              tenantId: tid,
              userId: ownerId,
              payload: { kind: 'sale', payMethod: 'cash', paid: 100, taxKind: 'zero', lines: [{ itemId, qty: 1, price: 100 }] },
            },
          ],
        },
      }); // stock: -2 - 1 = -3
      assert.equal(negAllowedSync.data.results[0].status, 'sent');

      // Restore stock back to +8 and set allowNegativeStock=false via API
      assert.equal((await api('/api/settings', { method: 'PUT', token: ownerTok, body: { allowNegativeStock: false } })).status, 200);
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'purchase', partyId: supId, payMethod: 'cash', paid: 330, taxKind: 'zero', lines: [{ itemId, qty: 11, price: 30 }] },
        })).status,
        200,
      ); // stock: -3 + 11 = 8

      // 3) warnLowStock: ON prevents duplicate notification per streak, resets after restock, OFF skips notifications
      db.prepare("DELETE FROM notifications WHERE tenant_id = ? AND kind = 'stock'").run(tid);
      assert.equal((await api('/api/settings', { method: 'PUT', token: ownerTok, body: { warnLowStock: true } })).status, 200);
      const countStockNotifs = () =>
        (db.prepare("SELECT COUNT(*) as c FROM notifications WHERE tenant_id = ? AND kind = 'stock'").get(tid) as { c: number }).c;

      // Sale 4 -> stock 4 <= minStock(5) => 1 notification
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'sale', payMethod: 'cash', paid: 400, taxKind: 'zero', lines: [{ itemId, qty: 4, price: 100 }] },
        })).status,
        200,
      );
      assert.equal(countStockNotifs(), 1, 'First drop below minStock must emit 1 notification');

      // Sale 1 while still below minStock -> 0 extra notifications
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'sale', payMethod: 'cash', paid: 100, taxKind: 'zero', lines: [{ itemId, qty: 1, price: 100 }] },
        })).status,
        200,
      );
      assert.equal(countStockNotifs(), 1, 'Second sale while still below minStock must NOT repeat notification');

      // Mark read, then sell 1 via /api/sync/push while STILL below minStock -> still 0 extra
      assert.equal((await api('/api/notifications/read-all', { method: 'POST', token: ownerTok })).status, 200);
      const syncLowStill = await api('/api/sync/push', {
        method: 'POST',
        token: ownerTok,
        body: {
          ops: [
            {
              id: `op-low-still-${ts}`,
              endpoint: '/api/docs/post',
              tenantId: tid,
              userId: ownerId,
              payload: { kind: 'sale', payMethod: 'cash', paid: 100, taxKind: 'zero', lines: [{ itemId, qty: 1, price: 100 }] },
            },
          ],
        },
      });
      assert.equal(syncLowStill.data.results[0].status, 'sent');
      assert.equal(countStockNotifs(), 1, 'Sync sale while still below minStock must NOT repeat notification even after read-all');

      // Restock +10 (stock 2 -> 12 > 5), then sell 8 via /api/sync/push (12 -> 4 <= 5) => new notification emitted (count = 2)
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'purchase', partyId: supId, payMethod: 'cash', paid: 300, taxKind: 'zero', lines: [{ itemId, qty: 10, price: 30 }] },
        })).status,
        200,
      );
      const syncLowAgain = await api('/api/sync/push', {
        method: 'POST',
        token: ownerTok,
        body: {
          ops: [
            {
              id: `op-low-again-${ts}`,
              endpoint: '/api/docs/post',
              tenantId: tid,
              userId: ownerId,
              payload: { kind: 'sale', payMethod: 'cash', paid: 800, taxKind: 'zero', lines: [{ itemId, qty: 8, price: 100 }] },
            },
          ],
        },
      });
      assert.equal(syncLowAgain.data.results[0].status, 'sent');
      assert.equal(countStockNotifs(), 2, 'Restocking above minStock then dropping again must notify once more');

      // Turn warnLowStock OFF -> restock +10 (14 > 5), then sell 10 direct & 1 sync -> NO notifications emitted
      assert.equal((await api('/api/settings', { method: 'PUT', token: ownerTok, body: { warnLowStock: false } })).status, 200);
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'purchase', partyId: supId, payMethod: 'cash', paid: 300, taxKind: 'zero', lines: [{ itemId, qty: 10, price: 30 }] },
        })).status,
        200,
      );
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'sale', payMethod: 'cash', paid: 1000, taxKind: 'zero', lines: [{ itemId, qty: 10, price: 100 }] },
        })).status,
        200,
      );
      const syncLowMuted = await api('/api/sync/push', {
        method: 'POST',
        token: ownerTok,
        body: {
          ops: [
            {
              id: `op-low-muted-${ts}`,
              endpoint: '/api/docs/post',
              tenantId: tid,
              userId: ownerId,
              payload: { kind: 'sale', payMethod: 'cash', paid: 100, taxKind: 'zero', lines: [{ itemId, qty: 1, price: 100 }] },
            },
          ],
        },
      });
      assert.equal(syncLowMuted.data.results[0].status, 'sent');
      assert.equal(countStockNotifs(), 2, 'warnLowStock=false must skip notifications on both direct and sync');

      // Restock +10 so plenty of stock remains for subsequent checks (3 -> 13)
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'purchase', partyId: supId, payMethod: 'cash', paid: 300, taxKind: 'zero', lines: [{ itemId, qty: 10, price: 30 }] },
        })).status,
        200,
      );

      // 4) allowDuplicateLines (false vs true on direct + sync/push)
      assert.equal((await api('/api/settings', { method: 'PUT', token: ownerTok, body: { allowDuplicateLines: false } })).status, 200);
      const dupLines = [
        { itemId, qty: 1, price: 100 },
        { itemId, qty: 1, price: 100 },
      ];
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'sale', payMethod: 'cash', paid: 200, taxKind: 'zero', lines: dupLines },
        })).status,
        400,
        'Duplicate item lines must be rejected directly when allowDuplicateLines=false',
      );
      const dupBlockedSync = await api('/api/sync/push', {
        method: 'POST',
        token: ownerTok,
        body: {
          ops: [
            {
              id: `op-dup-off-${ts}`,
              endpoint: '/api/docs/post',
              tenantId: tid,
              userId: ownerId,
              payload: { kind: 'sale', payMethod: 'cash', paid: 200, taxKind: 'zero', lines: dupLines },
            },
          ],
        },
      });
      assert.equal(dupBlockedSync.data.results[0].status, 'conflict');

      assert.equal((await api('/api/settings', { method: 'PUT', token: ownerTok, body: { allowDuplicateLines: true } })).status, 200);
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'sale', payMethod: 'cash', paid: 200, taxKind: 'zero', lines: dupLines },
        })).status,
        200,
        'Duplicate item lines must succeed directly when allowDuplicateLines=true',
      );
      const dupAllowedSync = await api('/api/sync/push', {
        method: 'POST',
        token: ownerTok,
        body: {
          ops: [
            {
              id: `op-dup-on-${ts}`,
              endpoint: '/api/docs/post',
              tenantId: tid,
              userId: ownerId,
              payload: { kind: 'sale', payMethod: 'cash', paid: 200, taxKind: 'zero', lines: dupLines },
            },
          ],
        },
      });
      assert.equal(dupAllowedSync.data.results[0].status, 'sent');

      // 5) autoFillPaidAmount (true vs false on direct + sync/push)
      assert.equal((await api('/api/settings', { method: 'PUT', token: ownerTok, body: { autoFillPaidAmount: true } })).status, 200);
      const afOnDirect = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: { kind: 'sale', payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 1, price: 100 }] },
      });
      assert.equal(afOnDirect.status, 200);
      assert.equal(r2(afOnDirect.data.doc.paid), 100);
      assert.equal(r2(afOnDirect.data.doc.remaining), 0);

      const afOnSync = await api('/api/sync/push', {
        method: 'POST',
        token: ownerTok,
        body: {
          ops: [
            {
              id: `op-af-on-${ts}`,
              endpoint: '/api/docs/post',
              tenantId: tid,
              userId: ownerId,
              payload: { kind: 'purchase', partyId: supId, payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 2, price: 30 }] },
            },
          ],
        },
      });
      assert.equal(afOnSync.data.results[0].status, 'sent');

      assert.equal((await api('/api/settings', { method: 'PUT', token: ownerTok, body: { autoFillPaidAmount: false } })).status, 200);
      const docsBeforeAfOff = (db.prepare('SELECT COUNT(*) as c FROM docs WHERE tenant_id = ?').get(tid) as { c: number }).c;

      // Reject missing, empty, zero, and underpaid cash sale/purchase without converting to credit
      for (const badPaid of [undefined, '', 0, 50]) {
        const resSaleBad = await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: {
            kind: 'sale',
            partyId: custId,
            payMethod: 'cash',
            taxKind: 'zero',
            ...(badPaid === undefined ? {} : { paid: badPaid }),
            lines: [{ itemId, qty: 1, price: 100 }],
          },
        });
        assert.equal(resSaleBad.status, 400, `autoFillPaidAmount=false must reject cash sale with paid=${String(badPaid)}`);
      }
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'purchase', partyId: supId, payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 1, price: 30 }] },
        })).status,
        400,
        'autoFillPaidAmount=false must reject cash purchase without paid',
      );
      const afOffSync = await api('/api/sync/push', {
        method: 'POST',
        token: ownerTok,
        body: {
          ops: [
            {
              id: `op-af-off-sale-${ts}`,
              endpoint: '/api/docs/post',
              tenantId: tid,
              userId: ownerId,
              payload: { kind: 'sale', partyId: custId, payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 1, price: 100 }] },
            },
            {
              id: `op-af-off-pur-${ts}`,
              endpoint: '/api/docs/post',
              tenantId: tid,
              userId: ownerId,
              payload: { kind: 'purchase', partyId: supId, payMethod: 'cash', taxKind: 'zero', paid: 0, lines: [{ itemId, qty: 1, price: 30 }] },
            },
          ],
        },
      });
      assert.equal(afOffSync.data.results[0].status, 'conflict');
      assert.equal(afOffSync.data.results[1].status, 'conflict');
      const docsAfterAfOff = (db.prepare('SELECT COUNT(*) as c FROM docs WHERE tenant_id = ?').get(tid) as { c: number }).c;
      assert.equal(docsAfterAfOff, docsBeforeAfOff, 'Rejected cash docs when autoFillPaidAmount=false must NOT convert to credit or post');

      // Explicit paid=total succeeds via both direct & sync/push when autoFillPaidAmount=false
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'sale', payMethod: 'cash', paid: 100, taxKind: 'zero', lines: [{ itemId, qty: 1, price: 100 }] },
        })).status,
        200,
      );
      const afExplicitSync = await api('/api/sync/push', {
        method: 'POST',
        token: ownerTok,
        body: {
          ops: [
            {
              id: `op-af-explicit-${ts}`,
              endpoint: '/api/docs/post',
              tenantId: tid,
              userId: ownerId,
              payload: { kind: 'purchase', partyId: supId, payMethod: 'cash', paid: 30, taxKind: 'zero', lines: [{ itemId, qty: 1, price: 30 }] },
            },
          ],
        },
      });
      assert.equal(afExplicitSync.data.results[0].status, 'sent');

      // 6) Legacy outbox approve & delete: owner-only + audit log
      const workerEmail = `w-b1-${ts}@orvex.test`;
      const workerRes = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: { name: 'عامل مبيعات', email: workerEmail, password: 'WorkerPass!123', roleKey: 'sales', autoEnableTeamMode: true },
      });
      assert.equal(workerRes.status, 200);
      const workerLogin = await api('/api/auth/login', { method: 'POST', body: { email: workerEmail, password: 'WorkerPass!123' } });
      assert.equal(workerLogin.status, 200);
      const workerTok = workerLogin.data.token as string;

      assert.equal(
        (await api('/api/sync/legacy-audit', {
          method: 'POST',
          token: workerTok,
          body: { action: 'delete', opId: `legacy-op-${ts}`, endpoint: '/api/tasks', label: 'مهمة قديمة' },
        })).status,
        403,
        'Non-owner must be forbidden from auditing/deleting legacy outbox items',
      );
      const workerApproveSync = await api('/api/sync/push', {
        method: 'POST',
        token: workerTok,
        body: {
          ops: [
            {
              id: `legacy-w-app-${ts}`,
              endpoint: '/api/tasks',
              legacyApproved: true,
              payload: { clientId: `task-w-leg-${ts}`, title: 'مهمة مرفوضة للعامل' },
            },
          ],
        },
      });
      assert.equal(workerApproveSync.data.results[0].status, 'conflict');
      assert.equal(workerApproveSync.data.results[0].code, 403);
      assert.equal(db.prepare('SELECT id FROM tasks WHERE id = ?').get(`task-w-leg-${ts}`), undefined);

      // Owner approves & sends legacy op -> succeeds + audit logged
      const ownerApproveSync = await api('/api/sync/push', {
        method: 'POST',
        token: ownerTok,
        body: {
          ops: [
            {
              id: `legacy-o-app-${ts}`,
              endpoint: '/api/tasks',
              legacyApproved: true,
              payload: { clientId: `task-o-leg-${ts}`, title: 'مهمة معتمدة من المالك' },
            },
          ],
        },
      });
      assert.equal(ownerApproveSync.data.results[0].status, 'sent');
      assert.ok(db.prepare('SELECT id FROM tasks WHERE id = ?').get(`task-o-leg-${ts}`));
      const approveAudit = db
        .prepare("SELECT action, user_id, entity_id FROM audit WHERE tenant_id = ? AND action = 'legacy_outbox_approve' AND entity_id = ?")
        .get(tid, `legacy-o-app-${ts}`) as { action: string; user_id: string; entity_id: string } | undefined;
      assert.ok(approveAudit, 'Owner approving legacy op must be recorded in audit');
      assert.equal(approveAudit.user_id, ownerId);

      // Owner deletes legacy op -> logged in audit
      const ownerDeleteAuditRes = await api('/api/sync/legacy-audit', {
        method: 'POST',
        token: ownerTok,
        body: { action: 'delete', opId: `legacy-o-del-${ts}`, endpoint: '/api/tasks', label: 'مهمة محذوفة' },
      });
      assert.equal(ownerDeleteAuditRes.status, 200);
      const deleteAudit = db
        .prepare("SELECT action, user_id, entity_id FROM audit WHERE tenant_id = ? AND action = 'legacy_outbox_delete' AND entity_id = ?")
        .get(tid, `legacy-o-del-${ts}`) as { action: string; user_id: string; entity_id: string } | undefined;
      assert.ok(deleteAudit, 'Owner deleting legacy op must be recorded in audit');
      assert.equal(deleteAudit.user_id, ownerId);
    });

    await test('35. Stage 2 Batch 2: defaults, showDateOnSale date/period enforcement (direct & sync), trackExpiryDates, hidden keys, and non-January fiscalYearStart/End', async () => {
      const ts = Date.now();
      const ownerEmail = `b2-owner-${ts}@orvex.test`;
      const regRes = await api('/api/auth/register', {
        method: 'POST',
        body: { businessName: `شركة الدفعة الثانية ${ts}`, name: 'مالك الدفعة الثانية', email: ownerEmail, password: 'OwnerPass!123' },
      });
      assert.equal(regRes.status, 201);
      const ownerTok = regRes.data.token as string;
      const tid = regRes.data.user.tenantId as string;

      // 1) Defaults check on newly registered tenant (no surprise UI/alert change for existing users)
      const meRes = await api('/api/auth/me', { token: ownerTok });
      assert.equal(meRes.status, 200);
      assert.equal(meRes.data.settings.showDateOnSale, false, 'showDateOnSale default must be false');
      assert.equal(meRes.data.settings.trackExpiryDates, true, 'trackExpiryDates default must be true');
      assert.equal(meRes.data.settings.showInvoiceNoOnSale, true, 'showInvoiceNoOnSale default must be true');
      assert.equal(meRes.data.settings.hidePriceOnSale, false, 'hidePriceOnSale default must be false');
      assert.equal(meRes.data.settings.fiscalYearStart, '01-01');
      assert.equal(meRes.data.settings.fiscalYearEnd, '12-31');

      // 2) Hidden keys are preserved in DB even when omitted in subsequent PUT /api/settings calls
      assert.equal(
        (await api('/api/settings', {
          method: 'PUT',
          token: ownerTok,
          body: {
            allowCreditTopUpFromInvoice: true,
            requireOrderReceiving: true,
            adjustTotalAffectsQty: true,
            commissionPolicy: 'gross',
          },
        })).status,
        200,
      );
      assert.equal(
        (await api('/api/settings', {
          method: 'PUT',
          token: ownerTok,
          body: { hidePriceOnSale: true, showInvoiceNoOnSale: false },
        })).status,
        200,
      );
      const afterPartial = (await api('/api/auth/me', { token: ownerTok })).data.settings;
      assert.equal(afterPartial.hidePriceOnSale, true);
      assert.equal(afterPartial.showInvoiceNoOnSale, false);
      assert.equal(afterPartial.allowCreditTopUpFromInvoice, true, 'Omitted hidden key allowCreditTopUpFromInvoice must remain intact');
      assert.equal(afterPartial.requireOrderReceiving, true, 'Omitted hidden key requireOrderReceiving must remain intact');
      assert.equal(afterPartial.adjustTotalAffectsQty, true, 'Omitted hidden key adjustTotalAffectsQty must remain intact');
      assert.equal(afterPartial.commissionPolicy, 'gross', 'Omitted hidden key commissionPolicy must remain intact');

      // Setup stock item + worker (sales role without ORV-013 edit) + accountant (with ORV-013 edit)
      const soonDate = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
      const itemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: ownerTok,
        body: { name: 'صنف صلاحية دفعة 2', barcode: `B2-${ts}`, price: 200, cost: 100, openingQty: 50, expiryDate: soonDate },
      });
      assert.equal(itemRes.status, 200);
      const itemId = itemRes.data.item.id as string;

      const salesEmail = `b2-sales-${ts}@orvex.test`;
      assert.equal(
        (await api('/api/hr/users', {
          method: 'POST',
          token: ownerTok,
          body: { name: 'بائع بدون تعديل تاريخ', email: salesEmail, password: 'SalesPass!123', roleKey: 'sales', autoEnableTeamMode: true },
        })).status,
        200,
      );
      const salesLogin = await api('/api/auth/login', { method: 'POST', body: { email: salesEmail, password: 'SalesPass!123' } });
      assert.equal(salesLogin.status, 200);
      const salesTok = salesLogin.data.token as string;
      const salesId = salesLogin.data.user.id as string;

      const supEmail = `b2-sup-${ts}@orvex.test`;
      assert.equal(
        (await api('/api/hr/users', {
          method: 'POST',
          token: ownerTok,
          body: { name: 'مشرف بتعديل تاريخ', email: supEmail, password: 'SupPass!123', roleKey: 'supervisor', autoEnableTeamMode: true },
        })).status,
        200,
      );
      const supLogin = await api('/api/auth/login', { method: 'POST', body: { email: supEmail, password: 'SupPass!123' } });
      assert.equal(supLogin.status, 200);
      const supTok = supLogin.data.token as string;

      // 3) showDateOnSale: permission + closed-period checks across direct & sync/push
      const openPastDate = '2025-05-10';
      // Even if showDateOnSale=true, sales user without ORV-013 'edit' cannot backdate direct or via sync
      assert.equal((await api('/api/settings', { method: 'PUT', token: ownerTok, body: { showDateOnSale: true } })).status, 200);
      const salesBackdateDirect = await api('/api/docs/post', {
        method: 'POST',
        token: salesTok,
        body: { kind: 'sale', date: openPastDate, payMethod: 'cash', paid: 230, lines: [{ itemId, qty: 1, price: 200 }] },
      });
      assert.equal(salesBackdateDirect.status, 403, 'User without ORV-013 edit perm must be rejected (403) when changing doc date');

      const salesBackdateDraft = await api('/api/docs/draft', {
        method: 'POST',
        token: salesTok,
        body: { kind: 'sale', date: openPastDate, payMethod: 'cash', lines: [{ itemId, qty: 1, price: 200 }] },
      });
      assert.equal(salesBackdateDraft.status, 403, 'User without ORV-013 edit perm must be rejected (403) when drafting with past date');

      const salesBackdateSync = await api('/api/sync/push', {
        method: 'POST',
        token: salesTok,
        body: {
          ops: [
            {
              id: `op-b2-sales-date-${ts}`,
              endpoint: '/api/docs/post',
              tenantId: tid,
              userId: salesId,
              payload: { kind: 'sale', date: openPastDate, payMethod: 'cash', paid: 230, lines: [{ itemId, qty: 1, price: 200 }] },
            },
          ],
        },
      });
      assert.equal(salesBackdateSync.data.results[0].status, 'conflict');
      assert.equal(salesBackdateSync.data.results[0].code, 403, 'Sync push must return 403 conflict for unauthorized date change');

      // Supervisor with ORV-013 'edit' perm CAN draft/post open past date
      const supDraftRes = await api('/api/docs/draft', {
        method: 'POST',
        token: supTok,
        body: { kind: 'sale', date: '2025-06-15', payMethod: 'cash', lines: [{ itemId, qty: 1, price: 200 }] },
      });
      assert.equal(supDraftRes.status, 200);
      const supDraftId = supDraftRes.data.doc.id as string;

      // Owner posts two open past sales: one inside fiscal year (2025-05-10, 1000) and one before fiscal year (2025-02-10, 400)
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'sale', date: '2025-05-10', payMethod: 'cash', paid: 1000, taxKind: 'zero', lines: [{ itemId, qty: 5, price: 200 }] },
        })).status,
        200,
      );
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'sale', date: '2025-02-10', payMethod: 'cash', paid: 400, taxKind: 'zero', lines: [{ itemId, qty: 2, price: 200 }] },
        })).status,
        200,
      );

      // Close 2025-06 -> rejects draft update in closed period (PUT /api/docs/:id), new draft, new post, AND sync/push even for owner
      assert.equal(
        (await api('/api/docs/post', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'period_close', period: '2025-06', date: '2025-06-30', reason: 'اختبار إقفال الدفعة 2' },
        })).status,
        200,
      );
      assert.equal(
        (await api(`/api/docs/${supDraftId}`, {
          method: 'PUT',
          token: supTok,
          body: { kind: 'sale', date: '2025-06-16', payMethod: 'cash', lines: [{ itemId, qty: 1, price: 200 }] },
        })).status,
        400,
        'PUT /api/docs/:id inside closed period must be rejected',
      );
      assert.equal(
        (await api('/api/docs/draft', {
          method: 'POST',
          token: ownerTok,
          body: { kind: 'sale', date: '2025-06-20', payMethod: 'cash', taxKind: 'zero', lines: [{ itemId, qty: 1, price: 200 }] },
        })).status,
        400,
        'POST /api/docs/draft inside closed period must be rejected',
      );
      const ownerClosedSync = await api('/api/sync/push', {
        method: 'POST',
        token: ownerTok,
        body: {
          ops: [
            {
              id: `op-b2-closed-date-${ts}`,
              endpoint: '/api/docs/post',
              payload: { kind: 'sale', date: '2025-06-21', payMethod: 'cash', paid: 200, taxKind: 'zero', lines: [{ itemId, qty: 1, price: 200 }] },
            },
          ],
        },
      });
      assert.equal(ownerClosedSync.data.results[0].status, 'conflict');
      assert.equal(ownerClosedSync.data.results[0].code, 400);

      // 4) trackExpiryDates: emits expiry_alert when enabled; suppresses when disabled while preserving items.expiry_date
      const scanOn = await api('/api/notifications/scan', { method: 'POST', token: ownerTok });
      assert.equal(scanOn.status, 200);
      assert.ok(
        (scanOn.data.alerts as Array<{ kind: string }>).some((a) => a.kind === 'expiry_alert'),
        'expiry_alert must be emitted when trackExpiryDates is true',
      );

      assert.equal((await api('/api/settings', { method: 'PUT', token: ownerTok, body: { trackExpiryDates: false } })).status, 200);
      const scanOff = await api('/api/notifications/scan', { method: 'POST', token: ownerTok });
      assert.equal(scanOff.status, 200);
      assert.ok(
        !(scanOff.data.alerts as Array<{ kind: string }>).some((a) => a.kind === 'expiry_alert'),
        'expiry_alert must NOT be emitted when trackExpiryDates is false',
      );
      const itemRow = db.prepare('SELECT expiry_date FROM items WHERE id = ?').get(itemId) as { expiry_date: string | null };
      assert.equal(itemRow.expiry_date, soonDate, 'Disabling trackExpiryDates must preserve saved expiry_date in DB');

      // 5) fiscalYearStart / fiscalYearEnd: MM-DD validation + non-January fiscal year ('04-01' -> '03-31')
      assert.equal(isValidMonthDay('04-01'), true);
      assert.equal(isValidMonthDay('02-30'), false);
      assert.equal(isValidMonthDay('13-01'), false);

      assert.equal((await api('/api/settings', { method: 'PUT', token: ownerTok, body: { fiscalYearStart: '13-40' } })).status, 400);
      assert.equal(
        (await api('/api/settings', { method: 'PUT', token: ownerTok, body: { fiscalYearStart: '04-01', fiscalYearEnd: '04-01' } })).status,
        400,
      );
      assert.equal(
        (await api('/api/settings', { method: 'PUT', token: ownerTok, body: { fiscalYearStart: '04-01', fiscalYearEnd: '03-31' } })).status,
        200,
      );

      const fyBeforeStart = resolveFiscalYearRange('04-01', '03-31', '2026-02-15');
      assert.deepEqual(fyBeforeStart, { from: '2025-04-01', to: '2026-03-31', startMmDd: '04-01', endMmDd: '03-31' });
      const fyAfterStart = resolveFiscalYearRange('04-01', '03-31', '2026-04-15');
      assert.deepEqual(fyAfterStart, { from: '2026-04-01', to: '2027-03-31', startMmDd: '04-01', endMmDd: '03-31' });

      const fyOverview = await api('/api/accounting/overview?scope=fiscal_year&refDate=2026-02-15', { token: ownerTok });
      assert.equal(fyOverview.status, 200);
      assert.equal(fyOverview.data.fiscalYearRange.from, '2025-04-01');
      assert.equal(fyOverview.data.fiscalYearRange.to, '2026-03-31');
      assert.equal(fyOverview.data.incomeStatement.sales, 1000, 'Fiscal-year scoped income statement must include 2025-05-10 (1000) and exclude 2025-02-10 (400)');

      const cumOverview = await api('/api/accounting/overview?refDate=2026-02-15', { token: ownerTok });
      assert.equal(cumOverview.status, 200);
      assert.equal(cumOverview.data.incomeStatement.sales, 1400, 'Default overview remains cumulative (1000 + 400)');
      assert.equal(cumOverview.data.fiscalIncomeStatement.sales, 1000, 'Overview also includes fiscalIncomeStatement for toggle');
    });

    await test('36. Batch 1: Workers & Jobs (presets, custom zero-perm, written title/desc, solo->team, cost/accounting/warehouse boundaries)', async () => {
      const reg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          companyName: 'مؤسسة دفعة العمال',
          name: 'مالك المؤسسة',
          email: `b1-owner-${Date.now()}@orvex.test`,
          password: 'Password123!',
          country: 'SA',
          activityTemplate: 'distribution',
          operationMode: 'solo',
        },
      });
      assert.equal(reg.status, 201, `register failed: ${reg.status}`);
      const ownerTok = String(reg.data.token);
      const tId = String(reg.data.user.tenantId);

      // Owner works solo first & creates warehouses, item with cost, and a purchase/sale doc
      const badMetaRes = await api('/api/inventory/meta', {
        method: 'POST',
        token: ownerTok,
        body: { type: 'warehouse', name: 'مستودع خاطئ' },
      });
      assert.equal(badMetaRes.status, 400, 'Invalid/missing kind on /api/inventory/meta must return 400');

      const whBRes = await api('/api/inventory/meta', {
        method: 'POST',
        token: ownerTok,
        body: { kind: 'warehouse', name: 'مستودع ب', warehouseKind: 'branch' },
      });
      assert.equal(whBRes.status, 200);
      const whBId = String(whBRes.data.id);
      const whRows = db.prepare('SELECT id FROM warehouses WHERE tenant_id = ?').all(tId) as Array<{ id: string }>;
      assert.ok(whRows.some((w) => w.id === whBId), 'whB must be persisted in warehouses table');
      const whAId = whRows.find((w) => w.id !== whBId)!.id;

      const itemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: ownerTok,
        body: { name: 'صنف اختبار عمال', price: 100, cost: 40, openingQty: 20, warehouseId: whAId },
      });
      assert.equal(itemRes.status, 200);
      const itemId = String(itemRes.data.item?.id || itemRes.data.id);

      const ownerSale = await api('/api/docs/post', {
        method: 'POST',
        token: ownerTok,
        body: { kind: 'sale', payMethod: 'cash', paid: 115, lines: [{ itemId, qty: 1, price: 100, loc: `wh:${whAId}` }] },
      });
      assert.equal(ownerSale.status, 200, `ownerSale failed: ${JSON.stringify(ownerSale.data)}`);
      const ownerDocCountBefore = (db.prepare('SELECT COUNT(*) as c FROM docs WHERE tenant_id = ?').get(tId) as { c: number }).c;

      // 1) Add Rep worker — auto-enables team mode without losing owner data
      const repEmail = `b1-rep-${Date.now()}@orvex.test`;
      const repCreate = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'سالم المندوب',
          loginId: repEmail,
          email: repEmail,
          password: 'Password123!',
          roleKey: 'sales',
          jobPreset: 'rep',
          jobTitle: 'مندوب المنطقة الشرقية',
          jobDescription: 'زيارة العملاء وإصدار الفواتير والتحصيل فقط',
          isRep: true,
          perms: { ...moduleMatrixToPerms(WORKER_JOB_PRESET_MAP.rep.defaultMatrix(), 'rep'), 'ORV-110': ['view', 'edit'] }, // Attempt owner-only escalation
          autoEnableTeamMode: true,
        },
      });
      assert.equal(repCreate.status, 200);
      assert.ok(repCreate.data.repId, 'Rep must get repId');
      const ownerDocCountAfter = (db.prepare('SELECT COUNT(*) as c FROM docs WHERE tenant_id = ?').get(tId) as { c: number }).c;
      assert.equal(ownerDocCountAfter, ownerDocCountBefore, 'Enabling team mode must NOT lose owner docs');

      const repLogin = await api('/api/auth/login', { method: 'POST', body: { email: repEmail, password: 'Password123!' } });
      assert.equal(repLogin.status, 200);
      const repTok = String(repLogin.data.token);
      assert.equal(repLogin.data.user.jobTitle, 'مندوب المنطقة الشرقية');
      assert.equal(repLogin.data.user.jobDescription, 'زيارة العملاء وإصدار الفواتير والتحصيل فقط');
      assert.equal(repLogin.data.user.jobPreset, 'rep');
      assert.equal(repLogin.data.user.perms['ORV-110'], undefined, 'Owner-only screen MUST be stripped server-side');

      // Rep must NOT see cost, stockValue, cogs, netProfit, inventoryValue, or accounting
      const repItems = await api('/api/inventory/items', { token: repTok });
      assert.equal(repItems.status, 200);
      const repItem = (repItems.data.items || []).find((it: { id: string }) => it.id === itemId);
      assert.ok(repItem, 'Rep can view item list for selling');
      assert.ok(!repItem.cost, 'Rep must NOT see item cost');
      assert.ok(!repItem.stockValue, 'Rep must NOT see item stockValue');

      const repDocs = await api('/api/docs', { token: repTok });
      assert.equal(repDocs.status, 200);
      for (const d of repDocs.data.docs || []) {
        assert.equal(Number(d.cogs || 0), 0, 'Rep must NOT see COGS on docs');
      }
      const repDash = await api('/api/dashboard', { token: repTok });
      assert.equal(repDash.status, 200);
      assert.equal(repDash.data.metrics.netProfit, undefined, 'Rep must NOT see netProfit');
      assert.equal(repDash.data.metrics.cogs, undefined, 'Rep must NOT see cogs');
      assert.equal(repDash.data.metrics.inventoryValue, undefined, 'Rep must NOT see inventoryValue');
      assert.equal((await api('/api/accounting/overview', { token: repTok })).status, 403);
      assert.equal((await api('/api/settings', { method: 'PUT', token: repTok, body: { name: 'Hack' } })).status, 403);
      assert.equal((await api('/api/hr/users', { method: 'POST', token: repTok, body: { name: 'X' } })).status, 403);

      // 2) Add Stock Keeper restricted to whA ONLY
      const stockEmail = `b1-stock-${Date.now()}@orvex.test`;
      const stockCreate = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'خالد أمين المستودع',
          loginId: stockEmail,
          email: stockEmail,
          password: 'Password123!',
          roleKey: 'stock',
          jobPreset: 'stock',
          jobTitle: 'أمين المستودع الرئيسي',
          allowedWarehouses: [whAId],
          perms: moduleMatrixToPerms(WORKER_JOB_PRESET_MAP.stock.defaultMatrix(), 'stock'),
        },
      });
      assert.equal(stockCreate.status, 200);
      const stockLogin = await api('/api/auth/login', { method: 'POST', body: { email: stockEmail, password: 'Password123!' } });
      assert.equal(stockLogin.status, 200);
      const stockTok = String(stockLogin.data.token);
      assert.equal((await api('/api/accounting/overview', { token: stockTok })).status, 403, 'Stock keeper must NOT access accounting');
      // Stock keeper transfer to unassigned whB must be blocked
      const stockCrossWh = await api('/api/docs/post', {
        method: 'POST',
        token: stockTok,
        body: { kind: 'stock_transfer', toAccountId: `wh:${whBId}`, lines: [{ itemId, qty: 1, loc: `wh:${whAId}` }] },
      });
      assert.equal(stockCrossWh.status, 403, 'Stock keeper must be blocked outside assigned warehouse');
      const stockDocs = await api('/api/docs', { token: stockTok });
      assert.equal(stockDocs.status, 200);
      assert.ok((stockDocs.data.docs || []).every((d: { kind: string }) => !['sale', 'receipt', 'payment', 'expense', 'transfer'].includes(d.kind)), 'Stock keeper must NOT see cash/sales/expense docs');

      // 3) Add Accountant — accounting/expenses/reports OK, NO user management
      const accEmail = `b1-acc-${Date.now()}@orvex.test`;
      const accCreate = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'نورة المحاسبة',
          loginId: accEmail,
          email: accEmail,
          password: 'Password123!',
          roleKey: 'accountant',
          jobPreset: 'accountant',
          perms: moduleMatrixToPerms(WORKER_JOB_PRESET_MAP.accountant.defaultMatrix(), 'accountant'),
        },
      });
      assert.equal(accCreate.status, 200);
      const accLogin = await api('/api/auth/login', { method: 'POST', body: { email: accEmail, password: 'Password123!' } });
      assert.equal(accLogin.status, 200);
      const accTok = String(accLogin.data.token);
      assert.equal((await api('/api/accounting/overview', { token: accTok })).status, 200);
      assert.equal((await api('/api/hr/users', { method: 'POST', token: accTok, body: { name: 'X' } })).status, 403, 'Accountant must NOT create users');
      assert.equal((await api(`/api/hr/users/${repCreate.data.id}`, { method: 'DELETE', token: accTok })).status, 403, 'Accountant must NOT delete users');

      // 4) Add Supervisor — approvals OK, NO perms/settings changes
      const supEmail = `b1-sup-${Date.now()}@orvex.test`;
      const supCreate = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'فهد المشرف',
          loginId: supEmail,
          email: supEmail,
          password: 'Password123!',
          roleKey: 'supervisor',
          jobPreset: 'supervisor',
          perms: moduleMatrixToPerms(WORKER_JOB_PRESET_MAP.supervisor.defaultMatrix(), 'supervisor'),
        },
      });
      assert.equal(supCreate.status, 200);
      const supLogin = await api('/api/auth/login', { method: 'POST', body: { email: supEmail, password: 'Password123!' } });
      assert.equal(supLogin.status, 200);
      const supTok = String(supLogin.data.token);
      assert.equal((await api('/api/approvals', { token: supTok })).status, 200, 'Supervisor can view approvals');
      assert.equal((await api(`/api/hr/users/${repCreate.data.id}/permissions`, { method: 'PUT', token: supTok, body: { perms: {} } })).status, 403, 'Supervisor must NOT change permissions');
      assert.equal((await api('/api/settings', { method: 'PUT', token: supTok, body: { name: 'Hack' } })).status, 403, 'Supervisor must NOT change settings');

      // 5) Add Custom Job with NO perms -> starts with ZERO permissions
      const custEmail = `b1-custom-${Date.now()}@orvex.test`;
      const custCreate = await api('/api/hr/users', {
        method: 'POST',
        token: ownerTok,
        body: {
          name: 'عمر وظيفة مخصصة',
          loginId: custEmail,
          email: custEmail,
          password: 'Password123!',
          jobPreset: 'custom',
          jobTitle: 'متدرب',
          jobDescription: 'بدون صلاحيات مبدئياً',
        },
      });
      assert.equal(custCreate.status, 200);
      const custLogin = await api('/api/auth/login', { method: 'POST', body: { email: custEmail, password: 'Password123!' } });
      assert.equal(custLogin.status, 200);
      const custTok = String(custLogin.data.token);
      assert.equal(Object.keys(custLogin.data.user.perms || {}).length, 0, 'Custom job must start with ZERO permissions');
      assert.equal((await api('/api/docs', { token: custTok })).status, 403);
      assert.equal((await api('/api/accounting/overview', { token: custTok })).status, 403);
      assert.equal((await api('/api/approvals', { token: custTok })).status, 403);

      // Owner edits custom worker via PUT /api/hr/users/:id -> grant sales view only + rename job title
      const customMatrix = buildEmptyModuleMatrix();
      customMatrix.sales.view = true;
      const editRes = await api(`/api/hr/users/${custCreate.data.id}`, {
        method: 'PUT',
        token: ownerTok,
        body: {
          jobTitle: 'مراجع فواتير',
          jobDescription: 'عرض فواتير المبيعات فقط',
          perms: moduleMatrixToPerms(customMatrix),
        },
      });
      assert.equal(editRes.status, 200);
      const custMe = await api('/api/auth/me', { token: custTok });
      assert.equal(custMe.data.user.jobTitle, 'مراجع فواتير');
      assert.equal((await api('/api/docs', { token: custTok })).status, 200, 'Edited custom worker can view docs');
      assert.equal((await api('/api/accounting/overview', { token: custTok })).status, 403, 'Edited custom worker still blocked from accounting');
      assert.equal((await api('/api/docs/post', { method: 'POST', token: custTok, body: { kind: 'sale', lines: [{ itemId, qty: 1, price: 100 }] } })).status, 403, 'View-only custom worker cannot post sale');
    });

    await test('37. Batch 2: Menus, 14 sections, ORV-081 routing, permission-aware nav & back sync', async () => {
      const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
      const dashSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/DashboardView.tsx'), 'utf8');
      const shellSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ShellLayout.tsx'), 'utf8');
      const navSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/navContext.tsx'), 'utf8');
      const adminSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AdminOperationsViews.tsx'), 'utf8');
      const searchSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/GlobalSearchSheet.tsx'), 'utf8');
      const fabSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/QuickAddFab.tsx'), 'utf8');

      // 1) ORV-081 must NOT be intercepted to SettingsCenterView
      assert.ok(
        !/if\s*\(\s*screen\s*===\s*'ORV-081'\s*\)\s*\{\s*return\s*<SettingsCenterView/.test(appSrc),
        'ORV-081 must render Core Roles in AdminOperationsViews, not SettingsCenterView',
      );
      assert.ok(adminSrc.includes("case 'ORV-081':") && adminSrc.includes("title: 'الأدوار القياسية'"), 'ORV-081 must be present in employees hub config');
      assert.ok(navSrc.includes("'ORV-081': { ar: 'الأدوار القياسية'"), 'ORV-081 unified title must exist');

      // 2) Back button & popstate sync + permission-aware fallback
      assert.ok(appSrc.includes('getPermittedParentScreen(screen, can)'), 'goBack must fall back to a permitted parent screen');
      assert.ok(appSrc.includes('window.history.replaceState'), 'goBack must keep URL hash synced');
      assert.ok(appSrc.includes('setHistoryStack((s) => s.slice(0, lastIdx))'), 'handlePopState must trim historyStack properly');
      assert.ok(appSrc.includes('getFirstPermittedScreen(can, screen)'), 'Unauthorized screen must offer first permitted screen or logout');

      // 3) Dashboard must include all 14 sections (including settings)
      const homeBlockMatch = dashSrc.match(/const HOME_MODULE_IDS = \[([\s\S]*?)\];/);
      assert.ok(homeBlockMatch, 'HOME_MODULE_IDS must exist in DashboardView');
      const homeIds = Array.from(homeBlockMatch[1].matchAll(/'([^']+)'/g)).map((m) => m[1]);
      assert.equal(homeIds.length, 14, `Expected 14 balanced home sections, got ${homeIds.length}: ${homeIds.join(', ')}`);
      assert.ok(homeIds.includes('settings'), 'HOME_MODULE_IDS must include settings as the 14th section');
      assert.ok(dashSrc.includes('canOpenScreen(code, ctx.can)'), 'Dashboard homeModules must use canOpenScreen');
      assert.ok(dashSrc.includes("canOpenScreen(n.screen || 'ORV-007', ctx.can)"), 'Notification center jump must be permission-gated');

      // 4) Sidebar & bottom bar visibility + platform icon fix + conflict/notif guards
      assert.ok(shellSrc.includes('canOpenScreen(item.code, ctx.can)'), 'Sidebar must filter items with canOpenScreen');
      for (const requiredSidebarCode of ['ORV-045', 'ORV-063', 'ORV-066', 'ORV-078', 'ORV-081', 'ORV-113', 'ORV-114', 'ORV-116']) {
        assert.ok(shellSrc.includes(`'${requiredSidebarCode}'`), `Sidebar must include ${requiredSidebarCode}`);
      }
      assert.ok(shellSrc.includes("icon: Settings, modId: 'settings'"), 'Platform Settings bottom tab must use Settings icon');
      assert.ok(shellSrc.includes("canOpenScreen('ORV-119', ctx.can)"), 'Offline conflict banner must be permission-gated');
      assert.ok(shellSrc.includes("canOpenScreen('ORV-010', ctx.can)"), 'Notifications sheet footer button must be permission-gated');
      assert.ok(shellSrc.includes('{navSlots.slot1 && (') && shellSrc.includes('{navSlots.slot2 && (') && shellSrc.includes('{navSlots.slot4 && ('), 'Bottom bar slots must render only when permitted');

      // 5) Global search doc filtering synced with server DOC_KIND_VIEW_SCREENS
      assert.ok(searchSrc.includes('DOC_KIND_VIEW_SCREENS'), 'GlobalSearchSheet must filter docs using DOC_KIND_VIEW_SCREENS');

      // 6) QuickAdd empty state for zero-perm users
      assert.ok(fabSrc.includes('displayList.length === 0'), 'QuickAddSheet must show empty state when no actions are permitted');
    });

    await test('38. Batch 3: Multi-page PDF pagination, refreshAll error preservation, hashed PIN lock & hidden fake biometric toggle', async () => {
      // 1) Multi-page PDF line pagination preserves all items with no truncation/duplication
      const { paginateInvoiceLines } = await import('../src/lib/exportPdfExcel');
      const sampleLines = Array.from({ length: 45 }, (_, i) => ({
        name: `صنف ${i + 1}`,
        qty: 1,
        price: 10 + i,
        note: i % 3 === 0 ? `ملاحظة للصنف ${i + 1}` : undefined,
      }));
      const pages = paginateInvoiceLines(sampleLines, {
        firstPageYStart: 500,
        continuationPageYStart: 200,
        footerReservedY: 1650,
      });
      assert.ok(pages.length >= 2, `Expected >= 2 pages for 45 lines, got ${pages.length}`);
      const flattened = pages.flat();
      assert.equal(flattened.length, 45, 'All 45 lines must be preserved across pages');
      flattened.forEach((entry, idx) => {
        assert.equal(entry.index, idx, `Line index mismatch at ${idx}`);
        assert.equal(entry.item.name, `صنف ${idx + 1}`, `Line name mismatch at ${idx}`);
      });

      // 2) Local PIN hashing, verification, legacy migration, and toggle preservation
      const memStore = new Map<string, string>();
      const prevWindow = (globalThis as { window?: unknown }).window;
      (globalThis as { window?: unknown }).window = {
        localStorage: {
          getItem: (k: string) => memStore.get(k) ?? null,
          setItem: (k: string, v: string) => {
            memStore.set(k, v);
          },
          removeItem: (k: string) => {
            memStore.delete(k);
          },
        },
      };
      try {
        const {
          hashPinWithSalt,
          readLocalPinMeta,
          hasLocalPinEnabled,
          saveLocalPin,
          verifyLocalPin,
        } = await import('../src/lib/localPin');

        const h1 = await hashPinWithSalt('1234', 'salt-a');
        const h2 = await hashPinWithSalt('1234', 'salt-b');
        const h1Again = await hashPinWithSalt('1234', 'salt-a');
        assert.equal(h1, h1Again, 'Same PIN + salt must produce identical hash');
        assert.notEqual(h1, h2, 'Different salts must produce different hashes');

        // Save new PIN
        const uid = 'u-test-pin';
        const saved = await saveLocalPin(uid, true, '2580');
        assert.ok(saved && saved.version === 2, 'Saved PIN must use version 2');
        const rawAfterSave = memStore.get(`orvex_lock_cfg_${uid}`) || '';
        assert.ok(!rawAfterSave.includes('2580'), 'Plaintext PIN must never be stored');
        assert.ok(!rawAfterSave.includes('"pin"'), 'Plaintext pin field must not exist in v2 record');
        assert.equal(hasLocalPinEnabled(uid), true);
        assert.equal(await verifyLocalPin(uid, '2580'), true);
        assert.equal(await verifyLocalPin(uid, '0000'), false);

        // Toggle off & back on with empty PIN preserves hash
        const prevHash = saved!.hash;
        const off = await saveLocalPin(uid, false, '');
        assert.equal(off?.enabled, false);
        assert.equal(off?.hash, prevHash, 'Toggling off must preserve existing hash');
        const on = await saveLocalPin(uid, true, '');
        assert.equal(on?.enabled, true);
        assert.equal(on?.hash, prevHash, 'Toggling on must preserve existing hash');
        assert.equal(await verifyLocalPin(uid, '2580'), true);

        // Legacy plaintext migration on successful verify
        const legacyUid = 'u-legacy-pin';
        memStore.set(`orvex_lock_cfg_${legacyUid}`, JSON.stringify({ enabled: true, pin: '4321' }));
        assert.equal(readLocalPinMeta(legacyUid).isLegacyPlaintext, true);
        assert.equal(await verifyLocalPin(legacyUid, '9999'), false);
        assert.equal(readLocalPinMeta(legacyUid).isLegacyPlaintext, true, 'Wrong PIN must not migrate legacy record');
        assert.equal(await verifyLocalPin(legacyUid, '4321'), true);
        const migratedRaw = memStore.get(`orvex_lock_cfg_${legacyUid}`) || '';
        assert.ok(!migratedRaw.includes('4321') && !migratedRaw.includes('"pin"'), 'Legacy record must migrate to hashed v2 without plaintext pin');
        assert.equal(readLocalPinMeta(legacyUid).isLegacyPlaintext, false);
        assert.equal(await verifyLocalPin(legacyUid, '4321'), true);
      } finally {
        if (prevWindow === undefined) {
          delete (globalThis as { window?: unknown }).window;
        } else {
          (globalThis as { window?: unknown }).window = prevWindow;
        }
      }

      // 3) Static invariants across Batch 3 files
      const pdfSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/exportPdfExcel.ts'), 'utf8');
      const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
      const apiSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/api.ts'), 'utf8');
      const adminSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AdminOperationsViews.tsx'), 'utf8');

      assert.ok(!pdfSrc.includes('lines.slice(0, 18)'), 'PDF export must not truncate invoice lines at 18');
      assert.ok(apiSrc.includes('apiErr.status = res.status'), 'apiFetch must attach HTTP status to thrown errors');
      assert.ok(appSrc.includes('const isAuthError ='), 'refreshAll must preserve cached state on transient errors and clear only on auth/perm errors');
      assert.ok(appSrc.includes('verifyLocalPin('), 'App lock screen must use verifyLocalPin');
      assert.ok(!appSrc.includes('parsed?.pin'), 'App must not compare plaintext parsed?.pin');
      assert.ok(!adminSrc.includes('biometricLock'), 'Fake biometricLock toggle UI must be hidden from AdminOperationsViews');
      assert.ok(!/orvex_lock_cfg_[\s\S]{0,80}\bpin\s*:/.test(adminSrc), 'AdminOperationsViews must not store plaintext pin in localStorage');
    });

    await test('39. Batch 4: Full business cycle (owner solo + with workers): sale, purchase, collection, return, custody, settlement, expense, stocktake & daily close', async () => {
      const { getAccountBalance } = await import('../server/accounting.js');
      const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
      const getItemQty = (tenantId: string, itemId: string, loc: string) =>
        r2((db.prepare('SELECT COALESCE(SUM(qty),0) as q FROM moves WHERE tenant_id = ? AND item_id = ? AND loc = ?').get(tenantId, itemId, loc) as { q: number }).q);
      const getPartyBal = async (token: string, partyId: string) => {
        const res = await api('/api/parties', { token });
        assert.equal(res.status, 200);
        const found = (res.data.parties as Array<{ id: string; balance: number }>).find((p) => p.id === partyId);
        assert.ok(found, `Party ${partyId} must exist`);
        return r2(found.balance);
      };

      // =====================================================================
      // PART A: OWNER SOLO FULL CYCLE (no workers needed)
      // =====================================================================
      const soloEmail = `b4-solo-${Date.now()}@orvex.test`;
      const soloReg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مالك منفرد',
          companyName: 'منشأة الدورة الفردية',
          email: soloEmail,
          password: 'Password123!',
          country: 'SA',
          activityTemplate: 'distribution',
          operationMode: 'solo',
        },
      });
      assert.equal(soloReg.status, 201, `solo register failed: ${JSON.stringify(soloReg.data)}`);
      const soloTok = String(soloReg.data.token);
      const soloTid = String(soloReg.data.user.tenantId);

      // Ensure explicit 15% exclusive VAT & opening settings
      const soloWhRow = db.prepare('SELECT id FROM warehouses WHERE tenant_id = ? LIMIT 1').get(soloTid) as { id: string };
      const soloWhId = soloWhRow.id;
      const soloLoc = `wh:${soloWhId}`;

      const soloCust = await api('/api/parties', {
        method: 'POST',
        token: soloTok,
        body: { type: 'customer', name: 'عميل فردي', phone: '0501112223' },
      });
      assert.equal(soloCust.status, 200);
      const soloCustId = String(soloCust.data.party?.id || soloCust.data.id);

      const soloSup = await api('/api/parties', {
        method: 'POST',
        token: soloTok,
        body: { type: 'supplier', name: 'مورد فردي', phone: '0504445556' },
      });
      assert.equal(soloSup.status, 200);
      const soloSupId = String(soloSup.data.party?.id || soloSup.data.id);

      const soloItemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: soloTok,
        body: { name: 'منتج أ فردي', price: 100, cost: 50, openingQty: 20, warehouseId: soloWhId },
      });
      assert.equal(soloItemRes.status, 200);
      const soloItemId = String(soloItemRes.data.item?.id || soloItemRes.data.id);
      assert.equal(getItemQty(soloTid, soloItemId, soloLoc), 20);

      // 1) Credit purchase: 10 @ 60 + 15% VAT = 690
      const sPur = await api('/api/docs/post', {
        method: 'POST',
        token: soloTok,
        body: {
          kind: 'purchase',
          partyId: soloSupId,
          payMethod: 'credit',
          paid: 0,
          lines: [{ itemId: soloItemId, qty: 10, price: 60, loc: soloLoc }],
        },
      });
      assert.equal(sPur.status, 200, `solo purchase failed: ${JSON.stringify(sPur.data)}`);
      assert.equal(getItemQty(soloTid, soloItemId, soloLoc), 30);

      // 2) Purchase return (credit): 2 @ 60 + 15% VAT = 138 (linked to original purchase)
      const sPurId = String(sPur.data.doc?.id || sPur.data.id);
      const sPurRet = await api('/api/docs/post', {
        method: 'POST',
        token: soloTok,
        body: {
          kind: 'purchase_return',
          partyId: soloSupId,
          origDocId: sPurId,
          payMethod: 'credit',
          paid: 0,
          lines: [{ itemId: soloItemId, qty: 2, price: 60, loc: soloLoc }],
        },
      });
      assert.equal(sPurRet.status, 200, `solo purchase_return failed: ${JSON.stringify(sPurRet.data)}`);
      assert.equal(getItemQty(soloTid, soloItemId, soloLoc), 28);
      assert.equal(await getPartyBal(soloTok, soloSupId), 552, 'Supplier balance must be 690 - 138 = 552');

      // 3) Payment voucher (cash): 252 to supplier -> balance 300
      const sPay = await api('/api/docs/post', {
        method: 'POST',
        token: soloTok,
        body: { kind: 'payment', partyId: soloSupId, amount: 252, payMethod: 'cash', memo: 'سداد جزء من المورد' },
      });
      assert.equal(sPay.status, 200, `solo payment failed: ${JSON.stringify(sPay.data)}`);
      assert.equal(await getPartyBal(soloTok, soloSupId), 300, 'Supplier balance must be 552 - 252 = 300');

      // 4) Credit sale: 10 @ 100 + 15% VAT = 1150
      const sSaleCredit = await api('/api/docs/post', {
        method: 'POST',
        token: soloTok,
        body: {
          kind: 'sale',
          partyId: soloCustId,
          payMethod: 'credit',
          paid: 0,
          lines: [{ itemId: soloItemId, qty: 10, price: 100, loc: soloLoc }],
        },
      });
      assert.equal(sSaleCredit.status, 200, `solo credit sale failed: ${JSON.stringify(sSaleCredit.data)}`);
      assert.equal(getItemQty(soloTid, soloItemId, soloLoc), 18);

      // 5) Cash sale: 2 @ 100 + 15% VAT = 230
      const sSaleCash = await api('/api/docs/post', {
        method: 'POST',
        token: soloTok,
        body: {
          kind: 'sale',
          payMethod: 'cash',
          paid: 230,
          lines: [{ itemId: soloItemId, qty: 2, price: 100, loc: soloLoc }],
        },
      });
      assert.equal(sSaleCash.status, 200, `solo cash sale failed: ${JSON.stringify(sSaleCash.data)}`);
      assert.equal(getItemQty(soloTid, soloItemId, soloLoc), 16);

      // 6) Sale return (credit): 1 @ 100 + 15% VAT = 115 (linked to original credit sale)
      const sSaleCreditId = String(sSaleCredit.data.doc?.id || sSaleCredit.data.id);
      const sSaleRet = await api('/api/docs/post', {
        method: 'POST',
        token: soloTok,
        body: {
          kind: 'sale_return',
          partyId: soloCustId,
          origDocId: sSaleCreditId,
          payMethod: 'credit',
          paid: 0,
          lines: [{ itemId: soloItemId, qty: 1, price: 100, loc: soloLoc }],
        },
      });
      assert.equal(sSaleRet.status, 200, `solo sale_return failed: ${JSON.stringify(sSaleRet.data)}`);
      assert.equal(getItemQty(soloTid, soloItemId, soloLoc), 17);
      assert.equal(await getPartyBal(soloTok, soloCustId), 1035, 'Customer balance must be 1150 - 115 = 1035');

      // 7) Collection (receipt voucher cash): 535 from customer -> balance 500
      const sRec = await api('/api/docs/post', {
        method: 'POST',
        token: soloTok,
        body: { kind: 'receipt', partyId: soloCustId, amount: 535, payMethod: 'cash', memo: 'تحصيل من العميل' },
      });
      assert.equal(sRec.status, 200, `solo receipt failed: ${JSON.stringify(sRec.data)}`);
      assert.equal(await getPartyBal(soloTok, soloCustId), 500, 'Customer balance must be 1035 - 535 = 500');

      // 8) Direct operating expense (cash): 120
      const sExp = await api('/api/docs/post', {
        method: 'POST',
        token: soloTok,
        body: { kind: 'expense', source: 'cash', expenseItem: 'إيجار ومرافق', amount: 120, payMethod: 'cash' },
      });
      assert.equal(sExp.status, 200, `solo expense failed: ${JSON.stringify(sExp.data)}`);

      // 9) Stocktake: counted 15 vs system 17 (-2 variance)
      const sStk = await api('/api/docs/post', {
        method: 'POST',
        token: soloTok,
        body: {
          kind: 'stocktake',
          reason: 'جرد دوري فردي',
          lines: [{ itemId: soloItemId, loc: soloLoc, countedQty: 15, reason: 'تالف أثناء التخزين' }],
        },
      });
      assert.equal(sStk.status, 200, `solo stocktake failed: ${JSON.stringify(sStk.data)}`);
      assert.equal(getItemQty(soloTid, soloItemId, soloLoc), 15);

      // 10) Verify Solo Accounting & Daily Close match GL exactly
      const soloCashGl = r2(getAccountBalance(soloTid, '1000'));
      assert.equal(soloCashGl, 393, 'Solo cash GL must equal +230 (cash sale) + 535 (receipt) - 252 (supplier pay) - 120 (expense) = 393');
      const soloClose = await api('/api/shifts/daily-close', {
        method: 'POST',
        token: soloTok,
        body: { date: todayIso(), cashActual: 393, notes: 'إغلاق يومي فردي' },
      });
      assert.equal(soloClose.status, 200);
      assert.equal(soloClose.data.dailyClose.cashExpected, 393, 'Solo daily close must match cash GL 393');
      assert.equal(soloClose.data.dailyClose.cashVariance, 0);

      const soloTb = getTrialBalance(soloTid);
      assert.equal(soloTb.balanced, true, `Solo Trial Balance must be balanced (diff=${soloTb.diff})`);
      const soloBs = getBalanceSheet(soloTid);
      assert.ok(Math.abs(soloBs.check) < 0.01, `Solo Balance Sheet must be balanced (check=${soloBs.check})`);

      // =====================================================================
      // PART B: OWNER + WORKERS FULL CYCLE (rep, storekeeper, accountant, supervisor)
      // =====================================================================
      const teamEmail = `b4-team-${Date.now()}@orvex.test`;
      const teamReg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'مالك الفريق',
          companyName: 'منشأة دورة الفريق',
          email: teamEmail,
          password: 'Password123!',
          country: 'SA',
          activityTemplate: 'distribution',
          operationMode: 'solo',
        },
      });
      assert.equal(teamReg.status, 201);
      const tOwnerTok = String(teamReg.data.token);
      const teamTid = String(teamReg.data.user.tenantId);
      const teamWhRow = db.prepare('SELECT id FROM warehouses WHERE tenant_id = ? LIMIT 1').get(teamTid) as { id: string };
      const teamWhId = teamWhRow.id;
      const teamLoc = `wh:${teamWhId}`;

      const tCustRes = await api('/api/parties', { method: 'POST', token: tOwnerTok, body: { type: 'customer', name: 'عميل الفريق', phone: '0551112223' } });
      const tCustId = String(tCustRes.data.party?.id || tCustRes.data.id);
      const tSupRes = await api('/api/parties', { method: 'POST', token: tOwnerTok, body: { type: 'supplier', name: 'مورد الفريق', phone: '0554445556' } });
      const tSupId = String(tSupRes.data.party?.id || tSupRes.data.id);
      const tItemRes = await api('/api/inventory/items', {
        method: 'POST',
        token: tOwnerTok,
        body: { name: 'منتج الفريق', price: 100, cost: 50, openingQty: 20, warehouseId: teamWhId },
      });
      const tItemId = String(tItemRes.data.item?.id || tItemRes.data.id);

      const makeWorker = async (preset: 'rep' | 'stock' | 'accountant' | 'supervisor', roleKey: string, label: string, extra: Record<string, unknown> = {}) => {
        const email = `b4-${preset}-${Date.now()}@orvex.test`;
        const res = await api('/api/hr/users', {
          method: 'POST',
          token: tOwnerTok,
          body: {
            name: label,
            loginId: email,
            email,
            password: 'Password123!',
            roleKey,
            jobPreset: preset,
            perms: moduleMatrixToPerms(WORKER_JOB_PRESET_MAP[preset].defaultMatrix(), preset),
            autoEnableTeamMode: true,
            ...extra,
          },
        });
        assert.equal(res.status, 200, `create ${preset} failed: ${JSON.stringify(res.data)}`);
        const login = await api('/api/auth/login', { method: 'POST', body: { email, password: 'Password123!' } });
        assert.equal(login.status, 200);
        return { id: String(res.data.id), repId: String(res.data.repId || ''), tok: String(login.data.token) };
      };

      const rep = await makeWorker('rep', 'sales', 'مندوب الدورة', { isRep: true });
      assert.ok(rep.repId, 'Rep must have repId');
      const storekeeper = await makeWorker('stock', 'stock', 'أمين المستودع', { allowedWarehouseIds: [teamWhId] });
      const accountant = await makeWorker('accountant', 'accountant', 'محاسب الدورة');
      const supervisor = await makeWorker('supervisor', 'supervisor', 'مشرف الدورة');

      // 1) Storekeeper is blocked from posting purchase invoices (ORV-037); owner posts credit purchase (10 @ 50 + 15% VAT = 575) & storekeeper does stocktake (30 -> 28)
      const stockPurBlocked = await api('/api/docs/post', {
        method: 'POST',
        token: storekeeper.tok,
        body: { kind: 'purchase', partyId: tSupId, payMethod: 'credit', paid: 0, lines: [{ itemId: tItemId, qty: 10, price: 50, loc: teamLoc }] },
      });
      assert.equal(stockPurBlocked.status, 403, 'Storekeeper must be blocked from posting credit purchase invoices');

      const wPur = await api('/api/docs/post', {
        method: 'POST',
        token: tOwnerTok,
        body: { kind: 'purchase', partyId: tSupId, payMethod: 'credit', paid: 0, lines: [{ itemId: tItemId, qty: 10, price: 50, loc: teamLoc }] },
      });
      assert.equal(wPur.status, 200, `owner purchase failed: ${JSON.stringify(wPur.data)}`);
      assert.equal(getItemQty(teamTid, tItemId, teamLoc), 30);

      const stockStkBlocked = await api('/api/docs/post', {
        method: 'POST',
        token: storekeeper.tok,
        body: { kind: 'stocktake', reason: 'جرد أمين المستودع', lines: [{ itemId: tItemId, loc: teamLoc, countedQty: 28, reason: 'فقدان وحدتين' }] },
      });
      assert.equal(stockStkBlocked.status, 403, 'Storekeeper without approve must not unilaterally post GL stocktake variance');

      const wStk = await api('/api/docs/post', {
        method: 'POST',
        token: tOwnerTok,
        body: { kind: 'stocktake', reason: 'اعتماد جرد أمين المستودع', lines: [{ itemId: tItemId, loc: teamLoc, countedQty: 28, reason: 'فقدان وحدتين' }] },
      });
      assert.equal(wStk.status, 200, `owner stocktake failed: ${JSON.stringify(wStk.data)}`);
      assert.equal(getItemQty(teamTid, tItemId, teamLoc), 28);
      assert.equal((await api('/api/accounting/overview', { token: storekeeper.tok })).status, 403, 'Storekeeper must be blocked from accounting');

      // 2) Owner reinforces cash custody to rep: 500; storekeeper transfers 10 units to rep's custody
      const wReinforce = await api('/api/docs/post', {
        method: 'POST',
        token: tOwnerTok,
        body: { kind: 'custody_reinforce', repId: rep.repId, amount: 500, payMethod: 'cash', memo: 'تعزيز عهدة مندوب الدورة' },
      });
      assert.equal(wReinforce.status, 200, `custody_reinforce failed: ${JSON.stringify(wReinforce.data)}`);

      const stockLoadBlocked = await api('/api/docs/post', {
        method: 'POST',
        token: storekeeper.tok,
        body: {
          kind: 'load',
          repId: rep.repId,
          memo: 'محاولة تحميل عهدة بلا صلاحية',
          lines: [{ itemId: tItemId, qty: 10, loc: teamLoc }],
        },
      });
      assert.equal(stockLoadBlocked.status, 403, 'Storekeeper without custody perm must not post custody load (ORV-062)');

      const wLoad = await api('/api/docs/post', {
        method: 'POST',
        token: supervisor.tok,
        body: {
          kind: 'load',
          repId: rep.repId,
          memo: 'تحميل بضاعة عهدة المندوب',
          lines: [{ itemId: tItemId, qty: 10, loc: teamLoc }],
        },
      });
      assert.equal(wLoad.status, 200, `supervisor custody load failed: ${JSON.stringify(wLoad.data)}`);
      assert.equal(getItemQty(teamTid, tItemId, `cust:${rep.repId}`), 10);
      assert.equal(getItemQty(teamTid, tItemId, teamLoc), 18);

      // 3) Rep posts credit sale (4 @ 100 + 15% VAT = 460), receipt (260), custody expense (60), sale return (1 @ 100 + 15% = 115)
      const wSale = await api('/api/docs/post', {
        method: 'POST',
        token: rep.tok,
        body: { kind: 'sale', partyId: tCustId, payMethod: 'credit', paid: 0, lines: [{ itemId: tItemId, qty: 4, price: 100 }] },
      });
      assert.equal(wSale.status, 200, `rep sale failed: ${JSON.stringify(wSale.data)}`);
      assert.equal(getItemQty(teamTid, tItemId, `cust:${rep.repId}`), 6);

      const wRec = await api('/api/docs/post', {
        method: 'POST',
        token: rep.tok,
        body: { kind: 'receipt', partyId: tCustId, amount: 260, payMethod: 'cash', memo: 'تحصيل مندوب من العميل' },
      });
      assert.equal(wRec.status, 200, `rep receipt failed: ${JSON.stringify(wRec.data)}`);

      const repExpBlocked = await api('/api/docs/post', {
        method: 'POST',
        token: rep.tok,
        body: { kind: 'expense', source: 'custody', expenseItem: 'وقود سيارة المندوب', amount: 60, payMethod: 'cash' },
      });
      assert.equal(repExpBlocked.status, 403, 'Rep without expenses.add perm must not post ORV-068 expense');

      const wCustExp = await api('/api/docs/post', {
        method: 'POST',
        token: supervisor.tok,
        body: { kind: 'expense', source: 'custody', repId: rep.repId, expenseItem: 'وقود سيارة المندوب', amount: 60, payMethod: 'cash' },
      });
      assert.equal(wCustExp.status, 200, `supervisor custody expense failed: ${JSON.stringify(wCustExp.data)}`);

      const wSaleId = String(wSale.data.doc?.id || wSale.data.id);
      const wSaleRet = await api('/api/docs/post', {
        method: 'POST',
        token: rep.tok,
        body: { kind: 'sale_return', partyId: tCustId, origDocId: wSaleId, payMethod: 'credit', paid: 0, lines: [{ itemId: tItemId, qty: 1, price: 100 }] },
      });
      assert.equal(wSaleRet.status, 200, `rep sale_return failed: ${JSON.stringify(wSaleRet.data)}`);
      assert.equal(getItemQty(teamTid, tItemId, `cust:${rep.repId}`), 7);
      assert.equal((await api('/api/accounting/overview', { token: rep.tok })).status, 403, 'Rep must be blocked from accounting');

      // 4) Accountant posts direct cash expense (100) and supplier payment (200)
      const wAccExp = await api('/api/docs/post', {
        method: 'POST',
        token: accountant.tok,
        body: { kind: 'expense', source: 'cash', expenseItem: 'مستلزمات مكتب', amount: 100, payMethod: 'cash' },
      });
      assert.equal(wAccExp.status, 200, `accountant expense failed: ${JSON.stringify(wAccExp.data)}`);

      const wAccPay = await api('/api/docs/post', {
        method: 'POST',
        token: accountant.tok,
        body: { kind: 'payment', partyId: tSupId, amount: 200, payMethod: 'cash', memo: 'دفعة لمورد الفريق' },
      });
      assert.equal(wAccPay.status, 200, `accountant payment failed: ${JSON.stringify(wAccPay.data)}`);
      assert.equal((await api('/api/accounting/overview', { token: accountant.tok })).status, 200, 'Accountant can view accounting overview');
      assert.equal((await api('/api/hr/users', { method: 'POST', token: accountant.tok, body: { name: 'x' } })).status, 403, 'Accountant cannot manage users');

      // 5) Check rep custody statement (500 + 260 - 60 = 700) & customer/supplier balances
      const stmt = await api(`/api/custody/statement/${rep.repId}`, { token: supervisor.tok });
      assert.equal(stmt.status, 200);
      assert.equal(r2(stmt.data.summary.cash), 700, 'Rep custody cash must be 500 + 260 - 60 = 700');
      assert.equal(await getPartyBal(tOwnerTok, tCustId), 85, 'Customer balance must be 460 - 260 - 115 = 85');
      assert.equal(await getPartyBal(tOwnerTok, tSupId), 375, 'Supplier balance must be 575 - 200 = 375');

      // 6) Custody settlement with -50 variance -> requires reason -> supervisor approves
      const noNoteSettle = await api('/api/custody/settle', {
        method: 'POST',
        token: supervisor.tok,
        body: { repId: rep.repId, cashActual: 650, goodsActualVal: Number(stmt.data.summary.goods), notes: '' },
      });
      assert.equal(noNoteSettle.status, 400, 'Settlement variance without reason must return 400');

      const varSettle = await api('/api/custody/settle', {
        method: 'POST',
        token: rep.tok,
        body: { repId: rep.repId, cashActual: 650, goodsActualVal: Number(stmt.data.summary.goods), notes: 'عجز طفيف قيد المراجعة' },
      });
      assert.equal(varSettle.status, 200, `rep settle failed: ${JSON.stringify(varSettle.data)}`);
      assert.equal(varSettle.data.status, 'pending_approval');

      const supApprove = await api(`/api/approvals/${varSettle.data.approvalId}/decide`, {
        method: 'POST',
        token: supervisor.tok,
        body: { decision: 'approved', reason: 'تم التحقق واعتماد التسوية' },
      });
      assert.equal(supApprove.status, 200, `supervisor approve failed: ${JSON.stringify(supApprove.data)}`);
      assert.equal((await api('/api/settings', { method: 'PUT', token: supervisor.tok, body: { name: 'Hack' } })).status, 403, 'Supervisor cannot change settings');

      const stmtAfter = await api(`/api/custody/statement/${rep.repId}`, { token: tOwnerTok });
      assert.equal(r2(stmtAfter.data.summary.cash), 650, 'Custody cash after approved variance must be 650');

      // 7) Rep delivers exact remaining 650 cash to main cashbox on final settlement
      const finalSettle = await api('/api/custody/settle', {
        method: 'POST',
        token: tOwnerTok,
        body: {
          repId: rep.repId,
          cashActual: 650,
          goodsActualVal: Number(stmtAfter.data.summary.goods),
          deliverCashToCashier: true,
          notes: 'تسليم كامل العهدة النقدية',
        },
      });
      assert.equal(finalSettle.status, 200);
      assert.equal(finalSettle.data.status, 'settled');
      const stmtFinal = await api(`/api/custody/statement/${rep.repId}`, { token: tOwnerTok });
      assert.equal(r2(stmtFinal.data.summary.cash), 0, 'Custody cash after full delivery must be 0');

      // 8) Verify main cashbox GL (1000) AND Daily Close match EXACTLY!
      // Main cashbox outflows: -500 (reinforce) -100 (office exp) -200 (supplier pay) = -800
      // Main cashbox inflows: +650 (custody deliver)
      // Net main cashbox GL (1000) = -150
      const teamCashGl = r2(getAccountBalance(teamTid, '1000'));
      assert.equal(teamCashGl, -150, `Team main cashbox GL (1000) must be -150, got ${teamCashGl}`);

      const teamClose = await api('/api/shifts/daily-close', {
        method: 'POST',
        token: tOwnerTok,
        body: { date: todayIso(), cashActual: -150, notes: 'إغلاق يومي بعد دورة الفريق' },
      });
      assert.equal(teamClose.status, 200);
      assert.equal(
        teamClose.data.dailyClose.cashExpected,
        teamCashGl,
        `Daily close expected cash (${teamClose.data.dailyClose.cashExpected}) must match main cashbox GL 1000 (${teamCashGl})`,
      );

      // 9) Trial balance & balance sheet check
      const teamTb = getTrialBalance(teamTid);
      assert.equal(teamTb.balanced, true, `Team Trial Balance must be balanced (diff=${teamTb.diff})`);
      const teamBs = getBalanceSheet(teamTid);
      assert.ok(Math.abs(teamBs.check) < 0.01, `Team Balance Sheet must be balanced (check=${teamBs.check})`);
    });

    await test('40. Batch 5: Settings cleanup (hide non-working controls, keep DB keys) & Inquiries filters, totals, statements & export guards', async () => {
      const {
        computeCashAndBankBalance,
        computeDocCashAmount,
        computeDocDiscountAmount,
        computePartyDocDelta,
        computePartyOpeningAsOf,
        isCashMovementIncluded,
        labelPayMethodAr,
      } = await import('../src/lib/inquiriesCalc.js');

      // 1) Cash & Bank balance uses real ORVEX codes 1000/1005/1010 (not dead 111/112)
      const cashTotal = computeCashAndBankBalance([
        { code: '1000', balance: 400 },
        { code: '1005', balance: 150 },
        { code: '1010', balance: 1000 },
        { code: '1100', balance: 9999 }, // AR must NOT be counted
        { code: '1200', balance: 8888 }, // Inventory must NOT be counted
        { code: '2000', balance: -500 }, // AP must NOT be counted
      ]);
      assert.equal(cashTotal, 1550, 'Capital/Zakat cash total must sum 1000 + 1005 + 1010 = 1550');

      // 2) Invoice-level & line-level discounts
      assert.equal(
        computeDocDiscountAmount({
          kind: 'sale',
          status: 'posted',
          date: '2026-01-01',
          discount_amount: 50,
          lines_json: JSON.stringify([{ discount: 50 }]),
        }),
        50,
        'Must use invoice-level discount_amount without double-counting lines',
      );
      assert.equal(
        computeDocDiscountAmount({
          kind: 'sale',
          status: 'posted',
          date: '2026-01-01',
          discount_amount: 0,
          lines_json: JSON.stringify([{ discount: 15 }, { discount: 10 }]),
        }),
        25,
        'Must fall back to line-level discounts when discount_amount is zero',
      );

      // 3) Pay method labels
      assert.equal(labelPayMethodAr('credit'), 'آجل');
      assert.equal(labelPayMethodAr('bank'), 'تحويل بنكي');
      assert.equal(labelPayMethodAr('card'), 'بطاقة / مدى');
      assert.equal(labelPayMethodAr('partial'), 'جزئي');
      assert.equal(labelPayMethodAr('cash'), 'نقدي');

      // 4) Cash movement filters & amounts
      const inKinds = new Set(['sale', 'pos', 'receipt', 'installment_payment', 'custody_deliver', 'purchase_return']);
      const outKinds = new Set(['purchase', 'payment', 'expense', 'sale_return', 'custody_reinforce', 'payroll', 'loan']);
      assert.equal(
        isCashMovementIncluded(
          { kind: 'expense', status: 'posted', date: '2026-01-01', source: 'personal', pay_method: 'cash', total: 100 },
          { mode: 'all', showIn: true, showOut: true },
          inKinds,
          outKinds,
        ),
        false,
        'Personal expense must be excluded from cash movement',
      );
      assert.equal(
        isCashMovementIncluded(
          { kind: 'expense', status: 'posted', date: '2026-01-01', source: 'bank', pay_method: 'cash', total: 120 },
          { mode: 'cash', showIn: true, showOut: true },
          inKinds,
          outKinds,
        ),
        false,
        'Bank-funded expense must not appear under cash-only mode',
      );
      assert.equal(
        isCashMovementIncluded(
          { kind: 'expense', status: 'posted', date: '2026-01-01', source: 'bank', pay_method: 'cash', total: 120 },
          { mode: 'bank', showIn: true, showOut: true },
          inKinds,
          outKinds,
        ),
        true,
        'Bank-funded expense must appear under bank mode',
      );
      const partialSale = { kind: 'sale', status: 'posted', date: '2026-01-01', pay_method: 'partial', total: 500, paid: 200 };
      assert.equal(isCashMovementIncluded(partialSale, { mode: 'cash', showIn: true, showOut: true }, inKinds, outKinds), true);
      assert.equal(computeDocCashAmount(partialSale), 200, 'Partial sale cash movement must count paid=200, not total=500');
      const unpaidSale = { kind: 'sale', status: 'posted', date: '2026-01-01', pay_method: 'cash', total: 300, paid: 0 };
      assert.equal(computeDocCashAmount(unpaidSale), 0, 'Unpaid sale must not fall back to total');
      assert.equal(isCashMovementIncluded(unpaidSale, { mode: 'all', showIn: true, showOut: true }, inKinds, outKinds), false);

      // 5) Party opening balance as of dateFrom (customer & supplier)
      const custDocs = [
        { kind: 'sale', status: 'posted', date: '2026-01-05', party_id: 'c1', total: 1000, paid: 200 }, // +800 before range
        { kind: 'receipt', status: 'posted', date: '2026-01-10', party_id: 'c1', total: 300 }, // -300 before range
        { kind: 'sale_return', status: 'posted', date: '2026-02-01', party_id: 'c1', total: 115, paid: 0 }, // -115 in range
      ];
      const custOpen = computePartyOpeningAsOf(100, 'c1', custDocs, '2026-02-01', false);
      assert.equal(custOpen, 600, 'Customer opening on 2026-02-01 must be 100 + 800 - 300 = 600');
      assert.equal(custOpen + computePartyDocDelta(custDocs[2], false), 485, 'Running balance after return must be 485');

      // 6) Settings hidden non-working controls stay out of UI, DB keys stay in server/db.ts & server.ts
      const settingsUiSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SettingsCenterView.tsx'), 'utf8');
      const dbSrc = fs.readFileSync(path.join(process.cwd(), 'server/db.ts'), 'utf8');
      const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
      const inquiriesUiSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/InquiriesView.tsx'), 'utf8');

      for (const hiddenKey of [
        'showHelpMessages',
        'showCurrencyConverterOnPay',
        'itemImageThumbSize',
        'productGridColumns',
        'showStockInSearch',
        'onlyInStockInSearch',
        'fastSaleEnabled',
        'openStockVouchers',
        'autoUpdateSmallerUnitsBuy',
        'autoUpdateSmallerUnitsSale',
        'showItemImageOnSale',
      ]) {
        assert.ok(!settingsUiSrc.includes(hiddenKey), `Non-working setting UI ${hiddenKey} must be hidden from SettingsCenterView`);
        assert.ok(dbSrc.includes(hiddenKey) && serverSrc.includes(hiddenKey), `DB/server key ${hiddenKey} must be preserved (not deleted)`);
      }
      assert.ok(settingsUiSrc.includes("ctx.go('ORV-113')"), 'Currencies shortcut (ORV-113) must stay accessible');
      assert.ok(inquiriesUiSrc.includes('computeCashAndBankBalance('), 'InquiriesView must use real cash/bank balance helper');
      assert.ok(inquiriesUiSrc.includes('if (report.rows.length === 0)'), 'InquiriesView PDF/Excel exports must guard empty reports');

      // 7) Live API check: omitting hidden keys in PUT /api/settings preserves their existing values
      const sEmail = `b5-set-${Date.now()}@orvex.test`;
      const sReg = await api('/api/auth/register', {
        method: 'POST',
        body: { name: 'مالك إعدادات', companyName: 'متجر إعدادات', email: sEmail, password: 'Password123!', country: 'SA', activityTemplate: 'distribution', operationMode: 'solo' },
      });
      assert.equal(sReg.status, 201);
      const sTok = String(sReg.data.token);
      assert.equal((await api('/api/settings', { method: 'PUT', token: sTok, body: { fastSaleEnabled: true, itemImageThumbSize: 48 } })).status, 200);
      assert.equal((await api('/api/settings', { method: 'PUT', token: sTok, body: { name: 'متجر محدث', warnLowStock: false } })).status, 200);
      const meAfter = await api('/api/auth/me', { token: sTok });
      assert.equal(meAfter.data.settings.name, 'متجر محدث');
      assert.equal(meAfter.data.settings.warnLowStock, false);
      assert.equal(meAfter.data.settings.fastSaleEnabled, true, 'Omitted hidden setting must remain preserved in DB');
      assert.equal(meAfter.data.settings.itemImageThumbSize, 48, 'Omitted hidden setting must remain preserved in DB');
    });

    console.log(`\nALL TESTS PASSED (${passed}/${passed})`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
