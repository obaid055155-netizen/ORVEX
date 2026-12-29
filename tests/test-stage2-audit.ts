import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { fromMinor, toMinor } from '../server/money.js';
import { normalizeBackupTablesToMinor } from '../server/moneyHydration.js';
import { migrateDbToMinorUnits } from '../server/moneyMigration.js';

const PORT = 3198;
const RUN_ID = Date.now();
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orvex-stage2-audit-'));
const DB_PATH = path.join(TMP_DIR, 'audit.db');

async function waitForServer(timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE_URL}/api/health`);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not start in time');
}

async function api(
  urlPath: string,
  opts: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

function startServer(): ChildProcess {
  return spawn(path.resolve('node_modules/.bin/tsx'), ['server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      ORVEX_DEMO_MODE: 'false',
      ORVEX_DB_PATH: DB_PATH,
      ORVEX_PLATFORM_ADMIN_EMAIL: `platform-audit-${RUN_ID}@orvex.test`,
      ORVEX_PLATFORM_ADMIN_PASSWORD: 'PlatformPass123!',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function stopServer(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    proc.kill('SIGTERM');
  });
}

async function run() {
  console.log('=== Running Stage 2 Security, Restore & Restart Idempotency Audit ===');

  // --- PART 3 (pure DB restart idempotency first, also verifies KWD & SAR) ---
  console.log('1. Testing repeated startup migration idempotency (SAR 2-dec & KWD 3-dec)...');
  const restartDbPath = path.join(TMP_DIR, 'restart.db');
  const initRestartDb = new Database(restartDbPath);
  initRestartDb.exec(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT, settings_json TEXT);
    CREATE TABLE parties (id TEXT PRIMARY KEY, tenant_id TEXT, credit_limit REAL, opening REAL);
    CREATE TABLE items (id TEXT PRIMARY KEY, tenant_id TEXT, price REAL, cost REAL);
    CREATE TABLE docs (id TEXT PRIMARY KEY, tenant_id TEXT, currency TEXT, sub_total REAL, tax_amount REAL, total REAL, base_total REAL, paid REAL, remaining REAL, cogs REAL, discount_type TEXT, discount_value REAL, discount_amount REAL, lines_json TEXT);
    CREATE TABLE moves (id TEXT PRIMARY KEY, tenant_id TEXT, cost REAL, value REAL);
    CREATE TABLE journals (id TEXT PRIMARY KEY, tenant_id TEXT, debit REAL, credit REAL, lines_json TEXT);
    CREATE TABLE approvals (id TEXT PRIMARY KEY, tenant_id TEXT, kind TEXT, amount REAL, doc_payload_json TEXT);
    CREATE TABLE employees (id TEXT PRIMARY KEY, tenant_id TEXT, salary REAL, allowance REAL);
    CREATE TABLE installments (id TEXT PRIMARY KEY, tenant_id TEXT, total_amount REAL, down_payment REAL, schedule_json TEXT);
    CREATE TABLE assets (id TEXT PRIMARY KEY, tenant_id TEXT, cost REAL, accum REAL);
    CREATE TABLE shifts (id TEXT PRIMARY KEY, tenant_id TEXT, opening REAL, expected REAL, actual REAL, diff REAL);
    CREATE TABLE rules (id TEXT PRIMARY KEY, tenant_id TEXT, kind TEXT, threshold REAL);
  `);
  initRestartDb.prepare('INSERT INTO tenants VALUES (?, ?, ?)').run(
    't-sar',
    'منشأة ريال',
    JSON.stringify({ currency: 'SAR', defaultCreditLimit: 1250.5, monthlyGoal: 9000.25 }),
  );
  initRestartDb.prepare('INSERT INTO tenants VALUES (?, ?, ?)').run(
    't-kwd',
    'منشأة دينار',
    JSON.stringify({ currency: 'KWD', defaultCreditLimit: 300.125, monthlyGoal: 1500.625 }),
  );
  initRestartDb.prepare('INSERT INTO parties VALUES (?, ?, ?, ?)').run('p-sar', 't-sar', 500.75, 100.25);
  initRestartDb.prepare('INSERT INTO parties VALUES (?, ?, ?, ?)').run('p-kwd', 't-kwd', 200.375, 50.125);
  initRestartDb.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('i-sar', 't-sar', 49.95, 22.4);
  initRestartDb.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run('i-kwd', 't-kwd', 12.345, 7.875);
  initRestartDb
    .prepare('INSERT INTO docs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('d-sar', 't-sar', 'SAR', 100, 15, 115, 115, 50.5, 64.5, 44.8, 'percent', 10, 10, JSON.stringify([{ price: 49.95, cost: 22.4, qty: 2 }]));
  initRestartDb
    .prepare('INSERT INTO docs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('d-kwd', 't-kwd', 'KWD', 12.345, 0, 12.345, 12.345, 5.125, 7.22, 7.875, 'amount', 1.25, 1.25, JSON.stringify([{ price: 12.345, cost: 7.875, qty: 1 }]));
  initRestartDb.prepare('INSERT INTO moves VALUES (?, ?, ?, ?)').run('m-sar', 't-sar', 22.4, 44.8);
  initRestartDb.prepare('INSERT INTO moves VALUES (?, ?, ?, ?)').run('m-kwd', 't-kwd', 7.875, 7.875);
  initRestartDb.prepare('INSERT INTO journals VALUES (?, ?, ?, ?, ?)').run(
    'j-sar',
    't-sar',
    115,
    115,
    JSON.stringify([{ acc: '1100', debit: 115, credit: 0 }, { acc: '4000', debit: 0, credit: 115 }]),
  );
  initRestartDb.prepare('INSERT INTO journals VALUES (?, ?, ?, ?, ?)').run(
    'j-kwd',
    't-kwd',
    12.345,
    12.345,
    JSON.stringify([{ acc: '1100', debit: 12.345, credit: 0 }, { acc: '4000', debit: 0, credit: 12.345 }]),
  );
  initRestartDb.prepare('INSERT INTO rules VALUES (?, ?, ?, ?)').run('r-low', 't-sar', 'low_stock', 5);
  initRestartDb.prepare('INSERT INTO rules VALUES (?, ?, ?, ?)').run('r-debt', 't-sar', 'overdue_debt', 250.5);

  const firstRun = migrateDbToMinorUnits(initRestartDb);
  assert.equal(firstRun.skipped, false);
  const snapAfterFirst = {
    tenants: initRestartDb.prepare('SELECT * FROM tenants ORDER BY id').all(),
    parties: initRestartDb.prepare('SELECT * FROM parties ORDER BY id').all(),
    items: initRestartDb.prepare('SELECT * FROM items ORDER BY id').all(),
    docs: initRestartDb.prepare('SELECT * FROM docs ORDER BY id').all(),
    moves: initRestartDb.prepare('SELECT * FROM moves ORDER BY id').all(),
    journals: initRestartDb.prepare('SELECT * FROM journals ORDER BY id').all(),
    rules: initRestartDb.prepare('SELECT * FROM rules ORDER BY id').all(),
  };
  assert.equal((snapAfterFirst.items[1] as any).price, 4995);
  assert.equal((snapAfterFirst.items[0] as any).price, 12345);
  initRestartDb.close();

  // Simulate server restart #2 and #3 on the exact same DB file
  for (let i = 0; i < 2; i++) {
    const reopened = new Database(restartDbPath);
    const resRun = migrateDbToMinorUnits(reopened);
    assert.equal(resRun.skipped, true, `Restart #${i + 2} must skip migration`);
    assert.equal(resRun.tenantsProcessed, 0);
    const snapAfter = {
      tenants: reopened.prepare('SELECT * FROM tenants ORDER BY id').all(),
      parties: reopened.prepare('SELECT * FROM parties ORDER BY id').all(),
      items: reopened.prepare('SELECT * FROM items ORDER BY id').all(),
      docs: reopened.prepare('SELECT * FROM docs ORDER BY id').all(),
      moves: reopened.prepare('SELECT * FROM moves ORDER BY id').all(),
      journals: reopened.prepare('SELECT * FROM journals ORDER BY id').all(),
      rules: reopened.prepare('SELECT * FROM rules ORDER BY id').all(),
    };
    assert.deepEqual(snapAfter, snapAfterFirst, `Restart #${i + 2} must NOT alter any monetary values`);
    reopened.close();
  }
  console.log('✔ Migration runs exactly once and stays identical across repeated restarts.');

  // --- PART 2: Legacy backup normalization unit test for KWD (3 decimals) & extra tables ---
  console.log('2. Testing legacy decimal backup normalization (KWD 3-dec, scanned_docs, price_batches)...');
  const legacyKwdNorm = normalizeBackupTablesToMinor(
    {
      items: [{ id: 'k1', price: 12.345, cost: 7.125 }],
      scanned_docs: [
        {
          id: 'sc1',
          currency: 'KWD',
          subtotal: 10.5,
          tax_amount: 0,
          total: 10.5,
          extracted_json: JSON.stringify({ subtotal: 10.5, taxAmount: 0, total: 10.5, itemsSummary: [{ name: 'صنف', price: 5.25, qty: 2 }] }),
        },
      ],
      price_batches: [
        {
          id: 'pb1',
          mode: 'amount',
          amount: 1.25,
          items_json: JSON.stringify([{ itemId: 'k1', oldValue: 12.345, newValue: 13.595 }]),
        },
      ],
    },
    'KWD',
    false,
  ) as any;
  assert.equal(legacyKwdNorm.items[0].price, 12345);
  assert.equal(legacyKwdNorm.items[0].cost, 7125);
  assert.equal(legacyKwdNorm.scanned_docs[0].total, 10500);
  assert.equal(JSON.parse(legacyKwdNorm.scanned_docs[0].extracted_json).itemsSummary[0].price, 5250);
  assert.equal(legacyKwdNorm.price_batches[0].amount, 1250);
  assert.equal(JSON.parse(legacyKwdNorm.price_batches[0].items_json)[0].newValue, 13595);

  // Confirm alreadyMinor=true NEVER multiplies again
  const minorAgain = normalizeBackupTablesToMinor(legacyKwdNorm, 'KWD', true) as any;
  assert.equal(minorAgain.items[0].price, 12345);
  assert.equal(minorAgain.scanned_docs[0].total, 10500);
  assert.equal(minorAgain.price_batches[0].amount, 1250);
  console.log('✔ Legacy KWD decimal backup normalization & minor-unit idempotency passed.');

  // --- LIVE SERVER TESTS (RBAC, Tenant Isolation, Legacy Backup Restore, Restart) ---
  let srv = startServer();
  let db: Database.Database | null = null;
  try {
    await waitForServer();

    // Register Tenant A & Tenant B
    const regA = await api('/api/auth/register', {
      method: 'POST',
      body: {
        companyName: 'شركة أ للاختبار',
        name: 'مالك أ',
        email: 'owner-a@audit.test',
        password: 'Password123!',
        country: 'SA',
        activityTemplate: 'distribution',
        operationMode: 'team',
      },
    });
    assert.equal(regA.status, 201);
    const tokenA = String(regA.data.token);
    const tidA = String(regA.data.user.tenantId);

    const regB = await api('/api/auth/register', {
      method: 'POST',
      body: {
        companyName: 'شركة ب للاختبار',
        name: 'مالك ب',
        email: 'owner-b@audit.test',
        password: 'Password123!',
        country: 'SA',
        activityTemplate: 'distribution',
        operationMode: 'team',
      },
    });
    assert.equal(regB.status, 201);
    const tokenB = String(regB.data.token);
    const tidB = String(regB.data.user.tenantId);

    // Create zero-perm employee, view-only employee, rep1, rep2, and accountant in Tenant A
    const createUser = async (name: string, email: string, roleKey: string, extra: Record<string, unknown> = {}) => {
      const r = await api('/api/hr/users', {
        method: 'POST',
        token: tokenA,
        body: { name, email, password: 'Password123!', roleKey, ...extra },
      });
      assert.equal(r.status, 200, `create user ${email} failed: ${JSON.stringify(r.data)}`);
      const login = await api('/api/auth/login', { method: 'POST', body: { email, password: 'Password123!' } });
      assert.equal(login.status, 200, `login ${email} failed`);
      return { token: String(login.data.token), id: String(login.data.user.id), repId: login.data.user.repId as string | null };
    };

    const empZero = await createUser('بلا صلاحيات', 'zero@audit.test', 'sales', { jobPreset: 'custom', jobTitle: 'عامل بلا صلاحيات', perms: {} });
    const empViewOnly = await createUser('مشاهدة فقط', 'view@audit.test', 'sales', {
      jobPreset: 'custom',
      jobTitle: 'مشاهدة فقط',
      perms: { 'ORV-058': ['view'], 'ORV-066': ['view'], 'ORV-076': ['view'], 'ORV-029': ['view'] },
    });
    const rep1 = await createUser('مندوب 1', 'rep1@audit.test', 'sales', { isRep: true });
    const rep2 = await createUser('مندوب 2', 'rep2@audit.test', 'sales', { isRep: true });
    const acct = await createUser('محاسب', 'acct@audit.test', 'accountant');

    // Create customer & items in A and B
    const custARes = await api('/api/parties', {
      method: 'POST',
      token: tokenA,
      body: { type: 'customer', name: 'عميل أ سري', phone: '0501111111', opening: 0, creditLimit: 5000 },
    });
    assert.equal(custARes.status, 200);
    const custAId = String(custARes.data.party?.id || custARes.data.id);

    const custBRes = await api('/api/parties', {
      method: 'POST',
      token: tokenB,
      body: { type: 'customer', name: 'عميل ب سري', phone: '0502222222', opening: 0, creditLimit: 5000 },
    });
    assert.equal(custBRes.status, 200);
    const custBId = String(custBRes.data.party?.id || custBRes.data.id);

    const itemARes = await api('/api/inventory/items', {
      method: 'POST',
      token: tokenA,
      body: { name: 'صنف أ', price: 100, cost: 40, openingQty: 10 },
    });
    assert.equal(itemARes.status, 200);
    const itemAId = String(itemARes.data.item?.id || itemARes.data.id);

    // Post a sale & receipt in Tenant A
    const invA = await api('/api/docs/post', {
      method: 'POST',
      token: tokenA,
      body: { kind: 'sale', partyId: custAId, payMethod: 'credit', paid: 0, taxKind: 'zero', lines: [{ itemId: itemAId, qty: 2, price: 100 }] },
    });
    assert.equal(invA.status, 200, `invA failed: ${JSON.stringify(invA.data)}`);
    const invAId = String(invA.data.doc.id);

    const recA = await api('/api/docs/post', {
      method: 'POST',
      token: tokenA,
      body: { kind: 'receipt', partyId: custAId, amount: 100, payMethod: 'cash', memo: 'قبض أ' },
    });
    assert.equal(recA.status, 200, `recA failed: ${JSON.stringify(recA.data)}`);
    const recAId = String(recA.data.doc.id);

    // --- PART 1: RBAC & Tenant Isolation Tests ---
    console.log('3. Testing RBAC & cross-tenant isolation across settlement, reallocation, import, assistant & restore...');

    // Custody settle: zero-perm & view-only rejected (403); rep1 trying rep2 rejected (403); Tenant B rejected (404)
    assert.equal((await api('/api/custody/settle', { method: 'POST', token: empZero.token, body: { repId: rep1.repId } })).status, 403);
    assert.equal((await api('/api/custody/settle', { method: 'POST', token: empViewOnly.token, body: { repId: rep1.repId } })).status, 403);
    assert.equal((await api('/api/custody/settle', { method: 'POST', token: rep1.token, body: { repId: rep2.repId } })).status, 403);
    assert.equal((await api('/api/custody/settle', { method: 'POST', token: tokenB, body: { repId: rep1.repId } })).status, 404);
    assert.equal((await api(`/api/custody/statement/${rep1.repId}`, { token: tokenB })).status, 404);

    // Daily close: zero-perm & view-only rejected (403); rep1 trying rep2 rejected (403)
    assert.equal((await api('/api/shifts/daily-close', { method: 'POST', token: empZero.token, body: { cashActual: 0 } })).status, 403);
    assert.equal((await api('/api/shifts/daily-close', { method: 'POST', token: empViewOnly.token, body: { cashActual: 0 } })).status, 403);
    assert.equal((await api('/api/shifts/daily-close', { method: 'POST', token: rep1.token, body: { repId: rep2.repId, cashActual: 0 } })).status, 403);

    // Bank reconcile: zero-perm & view-only rejected (403); invalid account rejected (404); NaN rejected (400)
    assert.equal((await api('/api/accounting/bank-reconcile', { method: 'POST', token: empZero.token, body: { bankAccountCode: '1010', statementBalance: 0 } })).status, 403);
    assert.equal((await api('/api/accounting/bank-reconcile', { method: 'POST', token: empViewOnly.token, body: { bankAccountCode: '1010', statementBalance: 0 } })).status, 403);
    assert.equal((await api('/api/accounting/bank-reconcile', { method: 'POST', token: acct.token, body: { bankAccountCode: '9999', statementBalance: 0 } })).status, 404);
    assert.equal((await api('/api/accounting/bank-reconcile', { method: 'POST', token: acct.token, body: { bankAccountCode: '1010', statementBalance: 'not-a-number' } })).status, 400);

    // Reallocate & auto-allocate: zero-perm & view-only rejected (403); Tenant B rejected (404)
    assert.equal((await api('/api/parties/reallocate', { method: 'POST', token: empZero.token, body: { receiptId: recAId, toInvoice: invAId, reason: 'اختبار' } })).status, 403);
    assert.equal((await api('/api/parties/reallocate', { method: 'POST', token: empViewOnly.token, body: { receiptId: recAId, toInvoice: invAId, reason: 'اختبار' } })).status, 403);
    assert.equal((await api('/api/parties/reallocate', { method: 'POST', token: tokenB, body: { receiptId: recAId, toInvoice: invAId, reason: 'اختراق' } })).status, 404);
    assert.equal((await api(`/api/parties/${custAId}/auto-allocate`, { method: 'POST', token: empZero.token })).status, 403);
    assert.equal((await api(`/api/parties/${custAId}/auto-allocate`, { method: 'POST', token: empViewOnly.token })).status, 403);
    assert.equal((await api(`/api/parties/${custAId}/auto-allocate`, { method: 'POST', token: tokenB })).status, 404);

    // Bulk import: non-owners (zero-perm, accountant) rejected (403)
    assert.equal((await api('/api/import/bulk', { method: 'POST', token: empZero.token, body: { entity: 'items', rows: [{ name: 'خارق', price: 10 }] } })).status, 403);
    assert.equal((await api('/api/import/bulk', { method: 'POST', token: acct.token, body: { entity: 'items', rows: [{ name: 'محاسب', price: 10 }] } })).status, 403);

    // Smart Assistant: unauthenticated (401), zero-perm audit (403), zero-perm chat isolated, duplicate check isolated
    assert.equal((await api('/api/assistant/chat', { method: 'POST', body: { message: 'كم المبيعات اليوم؟' } })).status, 401);
    assert.equal((await api('/api/assistant/audit', { token: empZero.token })).status, 403);
    assert.equal((await api('/api/assistant/audit', { token: tokenB })).status, 200);
    const dupRes = await api('/api/assistant/check-duplicate', {
      method: 'POST',
      token: tokenB,
      body: { kind: 'sale', invoiceNumber: String(invA.data.doc.code), date: String(invA.data.doc.date), total: 200 },
    });
    assert.equal(dupRes.status, 200);
    assert.equal((dupRes.data.duplicates as unknown[]).length, 0, 'Tenant B must NOT see Tenant A duplicate candidates');

    const zeroChat = await api('/api/assistant/chat', {
      method: 'POST',
      token: empZero.token,
      body: { message: 'كم مبيعات اليوم؟' },
    });
    assert.equal(zeroChat.status, 200);
    assert.ok(!String(zeroChat.data.reply || '').includes('عميل أ سري'), 'Zero-perm user must not receive restricted party names');
    assert.ok(!String(zeroChat.data.reply || '').includes('عميل ب سري'), 'Tenant A user must never see Tenant B party names');
    assert.ok(!String(zeroChat.data.reply || '').includes('200'), 'Zero-perm user must not see Tenant A sales total (200)');

    // Platform admin blocked on financial + assistant routes
    const platEmail = `platform-audit-${RUN_ID}@orvex.test`;
    const platPass = 'PlatformPass123!';
    execFileSync(path.resolve('node_modules/.bin/tsx'), ['scripts/create-platform-admin.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        ORVEX_DB_PATH: DB_PATH,
        ORVEX_PLATFORM_EMAIL: platEmail,
        ORVEX_PLATFORM_PASSWORD: platPass,
      },
      stdio: 'ignore',
    });
    const platDb = new Database(DB_PATH);
    platDb.prepare("UPDATE users SET must_change_password = 0 WHERE email = ?").run(platEmail);
    platDb.close();
    const platLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: platEmail, password: platPass },
    });
    assert.equal(platLogin.status, 200);
    const platToken = String(platLogin.data.token);
    assert.equal((await api('/api/assistant/chat', { method: 'POST', token: platToken, body: { message: 'المبيعات' } })).status, 403);
    assert.equal((await api('/api/assistant/quota', { token: platToken })).status, 403);
    assert.equal((await api('/api/custody/settle', { method: 'POST', token: platToken, body: { repId: rep1.repId } })).status, 403);
    assert.equal((await api('/api/import/bulk', { method: 'POST', token: platToken, body: { entity: 'items', rows: [{ name: 'x', price: 1 }] } })).status, 403);

    // Cross-tenant PK collision in /api/backup/restore must be rejected (403) and keep Tenant B intact
    const maliciousBackup = {
      version: 'v3.5',
      moneyUnit: 'minor',
      currency: 'SAR',
      tables: {
        parties: [{ id: custBId, tenant_id: tidA, type: 'customer', name: 'تم الاختراق', active: 1, credit_limit: 0, opening: 0 }],
      },
    };
    const collisionRes = await api('/api/backup/restore', { method: 'POST', token: tokenA, body: maliciousBackup });
    assert.equal(collisionRes.status, 403, 'Cross-tenant primary key collision on backup restore must be rejected with 403');
    db = new Database(DB_PATH);
    const custBRow = db.prepare('SELECT tenant_id, name FROM parties WHERE id = ?').get(custBId) as { tenant_id: string; name: string };
    assert.equal(custBRow.tenant_id, tidB);
    assert.equal(custBRow.name, 'عميل ب سري');
    db.close();
    db = null;

    // Account type validation
    assert.equal((await api('/api/accounting/accounts', { method: 'POST', token: acct.token, body: { code: '7777', nameAr: 'خطأ', type: 'bogus' } })).status, 400);

    console.log('✔ All RBAC, branch/rep scope, cross-tenant PK collision, and assistant isolation tests passed.');

    // --- PART 2b: Restore OLD DECIMAL backup via /api/backup/restore + closed-period snapshot guard ---
    console.log('4. Testing legacy decimal backup restore via /api/backup/restore & snapshot closed-period guard...');
    const regC = await api('/api/auth/register', {
      method: 'POST',
      body: {
        companyName: 'شركة استعادة قديمة',
        name: 'مالك ج',
        email: 'owner-c@audit.test',
        password: 'Password123!',
        country: 'SA',
        activityTemplate: 'distribution',
        operationMode: 'solo',
      },
    });
    assert.equal(regC.status, 201);
    const tokenC = String(regC.data.token);
    const tidC = String(regC.data.user.tenantId);

    const legacyExport = {
      version: 'v3.4', // NO moneyUnit field -> old decimal backup!
      currency: 'SAR',
      tenant: {
        id: tidC,
        name: 'شركة استعادة قديمة',
        settings_json: JSON.stringify({ currency: 'SAR', defaultCreditLimit: 2500.5, monthlyGoal: 12000.75 }),
      },
      tables: {
        parties: [
          {
            id: `${tidC}-p1`,
            tenant_id: tidC,
            type: 'customer',
            entity_kind: 'external',
            code: 'CUS-0001',
            name: 'عميل قديم',
            credit_limit: 500.25,
            opening: 120.5,
            active: 1,
            created_at: '2026-01-01T00:00:00Z',
          },
        ],
        items: [
          {
            id: `${tidC}-i1`,
            tenant_id: tidC,
            name: 'صنف قديم',
            sku: 'OLD-1',
            barcode: '628000000001',
            unit_name: 'حبة',
            unit_factor: 1,
            is_service: 0,
            price: 49.95,
            cost: 22.4,
            min_stock: 5,
            active: 1,
            created_at: '2026-01-01T00:00:00Z',
          },
        ],
        docs: [
          {
            id: `${tidC}-d1`,
            tenant_id: tidC,
            kind: 'sale',
            code: 'SAL-0001',
            date: '2026-01-10',
            party_id: `${tidC}-p1`,
            pay_method: 'partial',
            currency: 'SAR',
            exchange_rate: 1,
            tax_mode: 'exclusive',
            tax_rate: 15,
            tax_kind: 'standard',
            sub_total: 99.9,
            tax_amount: 14.99,
            total: 114.89,
            base_total: 114.89,
            paid: 50.25,
            remaining: 64.64,
            cogs: 44.8,
            discount_type: 'percent',
            discount_value: 10,
            discount_amount: 11.1,
            lines_json: JSON.stringify([{ itemId: `${tidC}-i1`, qty: 2, price: 49.95, cost: 22.4, discount: 5.55 }]),
            status: 'posted',
            created_at: '2026-01-10T00:00:00Z',
            posted_at: '2026-01-10T00:00:00Z',
          },
        ],
        moves: [
          {
            id: `${tidC}-m1`,
            tenant_id: tidC,
            item_id: `${tidC}-i1`,
            loc: `wh:${tidC}:wh-main`,
            qty: 3.5,
            cost: 22.4,
            value: 78.4,
            doc_id: `${tidC}-d1`,
            type: 'opening_stock',
            date: '2026-01-01',
            created_at: '2026-01-01T00:00:00Z',
          },
        ],
        journals: [
          {
            id: `${tidC}-j1`,
            tenant_id: tidC,
            doc_id: `${tidC}-d1`,
            doc_kind: 'sale',
            doc_code: 'SAL-0001',
            date: '2026-01-10',
            lines_json: JSON.stringify([
              { acc: `${tidC}-1100`, debit: 114.89, credit: 0 },
              { acc: `${tidC}-4000`, debit: 0, credit: 114.89 },
            ]),
            debit: 114.89,
            credit: 114.89,
            posted_at: '2026-01-10T00:00:00Z',
          },
        ],
        rules: [
          { id: `${tidC}-r1`, tenant_id: tidC, kind: 'low_stock', channel: 'inapp', threshold: 5, enabled: 1 },
          { id: `${tidC}-r2`, tenant_id: tidC, kind: 'overdue_debt', channel: 'inapp', threshold: 300.5, enabled: 1 },
        ],
        sales_targets: [
          {
            id: `${tidC}-st1`,
            tenant_id: tidC,
            scope_type: 'company',
            period_type: 'monthly',
            period_key: '2026-01',
            start_date: '2026-01-01',
            end_date: '2026-01-31',
            metric_type: 'sales_amount',
            target_value: 5000.5,
            status: 'active',
            created_by: 'u',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
          {
            id: `${tidC}-st2`,
            tenant_id: tidC,
            scope_type: 'company',
            period_type: 'monthly',
            period_key: '2026-01',
            start_date: '2026-01-01',
            end_date: '2026-01-31',
            metric_type: 'invoices_count',
            target_value: 15,
            status: 'active',
            created_by: 'u',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
        ],
      },
    };

    const restLegacy = await api('/api/backup/restore', { method: 'POST', token: tokenC, body: legacyExport });
    assert.equal(restLegacy.status, 200, `legacy restore failed: ${JSON.stringify(restLegacy.data)}`);

    db = new Database(DB_PATH);
    const checkLegacyState = () => {
      const p = db!.prepare('SELECT credit_limit, opening FROM parties WHERE id = ?').get(`${tidC}-p1`) as any;
      assert.equal(p.credit_limit, 50025);
      assert.equal(p.opening, 12050);

      const it = db!.prepare('SELECT price, cost, min_stock, unit_factor FROM items WHERE id = ?').get(`${tidC}-i1`) as any;
      assert.equal(it.price, 4995);
      assert.equal(it.cost, 2240);
      assert.equal(it.min_stock, 5);
      assert.equal(it.unit_factor, 1);

      const d = db!.prepare('SELECT sub_total, tax_amount, total, paid, remaining, cogs, tax_rate, discount_type, discount_value, discount_amount, lines_json FROM docs WHERE id = ?').get(`${tidC}-d1`) as any;
      assert.equal(d.sub_total, 9990);
      assert.equal(d.tax_amount, 1499);
      assert.equal(d.total, 11489);
      assert.equal(d.paid, 5025);
      assert.equal(d.remaining, 6464);
      assert.equal(d.cogs, 4480);
      assert.equal(d.tax_rate, 15, 'tax_rate must NOT be scaled');
      assert.equal(d.discount_value, 10, 'percent discount_value must NOT be scaled');
      assert.equal(d.discount_amount, 1110);
      const dLines = JSON.parse(d.lines_json);
      assert.equal(dLines[0].qty, 2);
      assert.equal(dLines[0].price, 4995);
      assert.equal(dLines[0].cost, 2240);
      assert.equal(dLines[0].discount, 555);

      const m = db!.prepare('SELECT qty, cost, value FROM moves WHERE id = ?').get(`${tidC}-m1`) as any;
      assert.equal(m.qty, 3.5, 'qty must NOT be scaled');
      assert.equal(m.cost, 2240);
      assert.equal(m.value, 7840);

      const j = db!.prepare('SELECT debit, credit FROM journals WHERE id = ?').get(`${tidC}-j1`) as any;
      assert.equal(j.debit, 11489);
      assert.equal(j.credit, 11489);

      const rLow = db!.prepare('SELECT threshold FROM rules WHERE id = ?').get(`${tidC}-r1`) as any;
      const rDebt = db!.prepare('SELECT threshold FROM rules WHERE id = ?').get(`${tidC}-r2`) as any;
      assert.equal(rLow.threshold, 5, 'low_stock qty threshold must NOT be scaled');
      assert.equal(rDebt.threshold, 30050, 'overdue_debt threshold must be scaled');

      const stAmt = db!.prepare('SELECT target_value FROM sales_targets WHERE id = ?').get(`${tidC}-st1`) as any;
      const stCnt = db!.prepare('SELECT target_value FROM sales_targets WHERE id = ?').get(`${tidC}-st2`) as any;
      assert.equal(stAmt.target_value, 500050);
      assert.equal(stCnt.target_value, 15, 'invoices_count target must NOT be scaled');

      const tRow = db!.prepare('SELECT settings_json FROM tenants WHERE id = ?').get(tidC) as { settings_json: string };
      const sJson = JSON.parse(tRow.settings_json);
      assert.equal(sJson.defaultCreditLimit, 250050);
      assert.equal(sJson.monthlyGoal, 1200075);
      assert.equal(sJson.moneyUnit, 'minor');
    };
    checkLegacyState();
    db.close();
    db = null;

    // Re-export (now moneyUnit: 'minor') and restore again -> must NOT double multiply
    const reExp = await api('/api/backup/export', { token: tokenC });
    assert.equal(reExp.status, 200);
    assert.equal(reExp.data.moneyUnit, 'minor');
    const reRest = await api('/api/backup/restore', { method: 'POST', token: tokenC, body: reExp.data });
    assert.equal(reRest.status, 200);

    db = new Database(DB_PATH);
    checkLegacyState();
    db.close();
    db = null;

    // Snapshot restore closed-period guard
    const snapBeforeClose = await api('/api/snapshots', {
      method: 'POST',
      token: tokenC,
      body: { label: 'قبل الإقفال' },
    });
    assert.equal(snapBeforeClose.status, 201);
    const snapId = String(snapBeforeClose.data.snapshot.id);

    const closeRes = await api('/api/docs/post', {
      method: 'POST',
      token: tokenC,
      body: { kind: 'period_close', period: '2026-01', reason: 'إقفال شهر يناير' },
    });
    assert.equal(closeRes.status, 200);

    const blockedSnapRestore = await api(`/api/snapshots/${snapId}/restore`, { method: 'POST', token: tokenC });
    assert.equal(blockedSnapRestore.status, 403, 'Snapshot restore must NOT overwrite or reopen a closed accounting period');

    // Restart live server and verify Tenant C amounts remain identical!
    await stopServer(srv);
    srv = startServer();
    await waitForServer();

    const loginCAfter = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'owner-c@audit.test', password: 'Password123!' },
    });
    assert.equal(loginCAfter.status, 200);
    assert.equal(fromMinor(toMinor(49.95, 'SAR'), 'SAR'), 49.95);
    const itemsCAfter = await api('/api/inventory/items', { token: String(loginCAfter.data.token) });
    assert.equal(itemsCAfter.status, 200);
    const restoredItem = (itemsCAfter.data.items as Array<{ id: string; price: number; cost: number }>).find((x) => x.id === `${tidC}-i1`);
    assert.ok(restoredItem);
    assert.equal(restoredItem.price, 49.95, 'Item price must remain 49.95 after server restart');
    assert.equal(restoredItem.cost, 22.4, 'Item cost must remain 22.4 after server restart');

    console.log('✔ Legacy decimal backup restore, minor re-restore, snapshot closed-period guard, and live server restart passed.');
    console.log('=== ALL STAGE 2 AUDIT TESTS PASSED SUCCESSFULLY ===');
  } finally {
    if (db) db.close();
    await stopServer(srv);
    await new Promise((r) => setTimeout(r, 150));
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
