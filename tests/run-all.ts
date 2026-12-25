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
  const { hashToken, resolveEffectivePerms } = await import('../server/authPolicy.js');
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
  const { toggleCapabilityInPerms, DEFAULT_ROLE_PERMS } = await import('../src/shared/catalog.js');
  const { buildBusinessContext, buildGeminiMinimalPayload, getAssistantQuota } = await import('../server/assistant.js');
  const { ASSISTANT_HISTORY_PREFIX, clearAssistantHistoryStorage } = await import('../src/lib/api.js');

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
      assert.equal(invAfter.paid, 120);
      assert.equal(invAfter.remaining, 80);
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

      // Forgot/Reset Password Disabled (no 123456 override, no codeForDemo)
      const forgot = await api('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: branchASupervisorEmail },
      });
      assert.equal(forgot.status, 503, 'forgot-password must return 503 when no mail service is wired');
      assert.equal(forgot.data.codeForDemo, undefined, 'codeForDemo must never be returned');
      assert.equal(forgot.data.error, 'استعادة كلمة المرور غير متاحة حالياً، تواصل مع مسؤول المنشأة');

      const reset = await api('/api/auth/reset-password', {
        method: 'POST',
        body: {
          email: branchASupervisorEmail,
          code: '123456',
          newPassword: 'NewStrongPassword99!',
        },
      });
      assert.equal(reset.status, 503, 'reset-password with code 123456 must be rejected');

      const stillOldLogin = await api('/api/auth/login', {
        method: 'POST',
        body: { email: branchASupervisorEmail, password: 'Password123!' },
      });
      assert.equal(stillOldLogin.status, 200, 'Old password must remain active after rejected 123456 reset');

      const rejectedNewLogin = await api('/api/auth/login', {
        method: 'POST',
        body: { email: branchASupervisorEmail, password: 'NewStrongPassword99!' },
      });
      assert.equal(rejectedNewLogin.status, 401, 'New password from rejected reset must not work');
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
        body: { kind: 'expense', source: 'custody', expenseItem: 'وقود', amount: 200, payMethod: 'cash', date: todayStr },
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
      assert.equal(itemAfterPur.cost, 50, 'autoUpdateCostOnPurchase=false must preserve original item cost');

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

      // 17d. Registering with accountType: 'independent' sets settings.operationMode === 'solo' and roleKey === 'owner'
      const soloEmail = `solo-${Date.now()}@orvex.test`;
      const soloReg = await api('/api/auth/register', {
        method: 'POST',
        body: {
          name: 'متجر فردي مستقل',
          email: soloEmail,
          phone: '0557776655',
          password: 'SoloPass@123',
          accountType: 'independent',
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
      assert.equal(r2(sCreditAfter.paid), 150, 'Linked receipt must update customer invoice paid');
      assert.equal(r2(sCreditAfter.remaining), 250, 'Linked receipt must reduce customer invoice remaining');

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
        return r2(bal);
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
        return r2(bal);
      };
      const getItem = (id: string) =>
        db.prepare('SELECT cost FROM items WHERE id = ?').get(id) as { cost: number };
      const getItemQty = (id: string) =>
        (db.prepare('SELECT COALESCE(SUM(qty),0) as q FROM moves WHERE tenant_id = ? AND item_id = ?').get(tid, id) as { q: number }).q;
      const formatJournal = (journalId: string) => {
        const row = db.prepare('SELECT lines_json FROM journals WHERE id = ?').get(journalId) as { lines_json: string };
        return (JSON.parse(row.lines_json) as Array<{ acc: string; debit?: number; credit?: number }>).map((l) => ({
          acc: l.acc.replace(`${tid}-`, ''),
          debit: r2(l.debit || 0),
          credit: r2(l.credit || 0),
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
        const movesVal = r2(
          (db.prepare('SELECT COALESCE(SUM(value),0) as v FROM moves WHERE tenant_id = ?').get(tid) as { v: number }).v,
        );
        const js = db.prepare('SELECT lines_json FROM journals WHERE tenant_id = ?').all(tid) as Array<{ lines_json: string }>;
        let glInv = 0;
        for (const j of js) {
          for (const l of JSON.parse(j.lines_json) as Array<{ acc: string; debit?: number; credit?: number }>) {
            if (l.acc === `${tid}-1200` || l.acc === `${tid}-1260` || l.acc === `${tid}-1270`) {
              glInv += Number(l.debit || 0) - Number(l.credit || 0);
            }
          }
        }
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
      assert.equal(r2(sRet1Move.cost), 54, 'sale_return must use original sale COGS cost (54), not tampered cost or newer cost');
      assert.equal(r2(sRet1Move.value), 162);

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
      assert.equal(r2(saleAfterRec.paid), 150);
      assert.equal(r2(saleAfterRec.remaining), 350);

      assert.equal(
        (await api(`/api/docs/${sale1Id}/void`, { method: 'POST', token: tok, body: { reason: 'محاولة إلغاء غير مسموحة' } })).status,
        400,
        'Cannot void sale while linked return or receipt is active',
      );

      assert.equal((await api(`/api/docs/${rec1.data.doc.id}/void`, { method: 'POST', token: tok, body: { reason: 'عكس قبض' } })).status, 200);
      const saleAfterVoidRec = db.prepare('SELECT paid, remaining FROM docs WHERE id = ?').get(sale1Id) as { paid: number; remaining: number };
      assert.equal(r2(saleAfterVoidRec.paid), 0, 'Voiding linked receipt must revert sale paid to 0');
      assert.equal(r2(saleAfterVoidRec.remaining), 500, 'Voiding linked receipt must restore sale remaining to 500');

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
      // Create user U2 in same tenant
      const u2Email = `worker-${Date.now()}@orvex.test`;
      const passHash = await hashPassword('Worker123!');
      const u2Id = `usr_w_${Date.now()}`;
      db.prepare(`
        INSERT INTO users (id, tenant_id, name, email, pass_hash, role_key, role_id, active, created_at)
        VALUES (?, ?, 'عامل فحص', ?, ?, 'sales', 'sales', 1, ?)
      `).run(u2Id, tid, u2Email, passHash, nowIso());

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
