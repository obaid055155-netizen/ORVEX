import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const LITESTREAM_BIN = process.env.LITESTREAM_BIN || '/tmp/litestream-bin/litestream';

function getArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function r2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// ============================================================================
// CHILD PHASES (each runs in its own isolated Node process with ORVEX_DB_PATH)
// ============================================================================

async function phaseCheckCurrentCopy() {
  process.env.ORVEX_NO_LISTEN = '1';
  process.env.ORVEX_DEMO_MODE = 'false';
  const { app } = await import('../server.js');
  void app;
  const { db } = await import('../server/db.js');
  const integrity = db.pragma('integrity_check', { simple: true });
  assert.equal(integrity, 'ok', 'Current DB copy integrity check must pass');
  const mig16 = db.prepare('SELECT version, name FROM schema_migrations WHERE version = 16').get() as
    | { version: number; name: string }
    | undefined;
  assert.equal(mig16?.version, 16, 'Current DB copy must be at schema migration 16');
  const cols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  assert.ok(cols.some((c) => c.name === 'must_change_password'), 'users.must_change_password column must exist');
  db.close();
  console.log('PHASE_1A_OK');
}

async function phaseVerifyMigration16() {
  process.env.ORVEX_NO_LISTEN = '1';
  process.env.ORVEX_DEMO_MODE = 'false';

  const countsPath = getArg('before-json')!;
  const before = JSON.parse(fs.readFileSync(countsPath, 'utf8')) as {
    counts: Record<string, number>;
    arBalance: number;
    apBalance: number;
    cashBalance: number;
    stockQty: number;
  };

  const { app } = await import('../server.js');
  const { db } = await import('../server/db.js');
  const { getAccountBalance, getStockOf, getTrialBalance } = await import('../server/accounting.js');

  const integrity = db.pragma('integrity_check', { simple: true });
  assert.equal(integrity, 'ok', 'Migrated pre-v16 DB integrity check failed');

  const mig16 = db.prepare('SELECT version, name FROM schema_migrations WHERE version = 16').get() as
    | { version: number; name: string }
    | undefined;
  assert.equal(mig16?.version, 16, 'Migration 16 must be applied');
  assert.equal(mig16?.name, 'add_users_must_change_password');

  const users = db
    .prepare('SELECT id, email, role_key, must_change_password FROM users WHERE tenant_id = ? ORDER BY email')
    .all('legacy-co') as Array<{ id: string; email: string; role_key: string; must_change_password: number }>;
  assert.equal(users.length, 2);
  for (const u of users) {
    assert.equal(u.must_change_password, 0, `Legacy user ${u.email} must have must_change_password = 0`);
  }

  for (const [tbl, expectedCount] of Object.entries(before.counts)) {
    const actual = (db.prepare(`SELECT COUNT(*) as c FROM ${tbl}`).get() as { c: number }).c;
    assert.equal(actual, expectedCount, `Table ${tbl} row count changed after Migration 16`);
  }

  const afterAr = getAccountBalance('legacy-co', '1100', 'legacy-cust-1');
  const afterAp = r2(-getAccountBalance('legacy-co', '2000', 'legacy-sup-1'));
  const afterCash = getAccountBalance('legacy-co', '1000');
  const afterStock = getStockOf('legacy-co', 'legacy-item-1').qty;
  const tb = getTrialBalance('legacy-co');
  assert.equal(afterAr, before.arBalance, 'Customer AR changed after Migration 16');
  assert.equal(afterAp, before.apBalance, 'Supplier AP changed after Migration 16');
  assert.equal(afterCash, before.cashBalance, 'Cashbox balance changed after Migration 16');
  assert.equal(afterStock, before.stockQty, 'Inventory qty changed after Migration 16');
  assert.equal(tb.balanced, true, 'Trial balance unbalanced after Migration 16');

  // Boot HTTP server in-memory and test actual login for legacy owner and legacy worker
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  try {
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral server');
    const base = `http://127.0.0.1:${addr.port}`;

    for (const creds of [
      { email: 'legacy-owner@orvex.local', password: 'LegacyOwner#2026', role: 'owner' },
      { email: 'legacy-worker@orvex.local', password: 'LegacyWorker#2026', role: 'sales' },
    ]) {
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: creds.email, password: creds.password }),
      });
      assert.equal(loginRes.status, 200, `Legacy user ${creds.email} must login cleanly`);
      const loginData = (await loginRes.json()) as { token: string; user: { roleKey: string; mustChangePassword?: boolean } };
      assert.equal(loginData.user.roleKey, creds.role);
      assert.equal(loginData.user.mustChangePassword, false, `Legacy user ${creds.email} must not be forced to change password`);

      const bundleRes = await fetch(`${base}/api/operations/bundle`, {
        headers: { Authorization: `Bearer ${loginData.token}` },
      });
      assert.equal(bundleRes.status, 200, `Legacy user ${creds.email} must load operations bundle normally`);
    }
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    db.close();
  }
  console.log('PHASE_1B_OK');
}

async function createHttpHelper(app: any) {
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');
  const base = `http://127.0.0.1:${addr.port}`;
  const call = async (endpoint: string, opts: { method?: string; token?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await fetch(`${base}${endpoint}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    return { status: res.status, data };
  };
  return { srv, call, close: () => new Promise<void>((resolve) => srv.close(() => resolve())) };
}

async function phaseSeedLiveDb() {
  process.env.ORVEX_NO_LISTEN = '1';
  process.env.ORVEX_DEMO_MODE = 'false';

  const stateFile = getArg('state-file')!;
  const { app } = await import('../server.js');
  const { db, hashPassword, nowIso, todayIso } = await import('../server/db.js');
  const httpHelper = await createHttpHelper(app);

  try {
    const reg = await httpHelper.call('/api/auth/register', {
      method: 'POST',
      body: {
        name: 'مؤسسة التحقق التجاري',
        email: 'owner-live@orvex.local',
        password: 'LiveOwner#2026',
        accountType: 'company',
        activityTemplate: 'distribution',
        openingCash: 25000,
      },
    });
    assert.equal(reg.status, 201, `Register failed: ${JSON.stringify(reg.data)}`);
    const token = reg.data.token as string;
    const tenantId = reg.data.user.tenantId as string;

    // Add a worker account
    const workerRole = db.prepare("SELECT id FROM roles WHERE tenant_id = ? AND role_key = 'sales'").get(tenantId) as { id: string };
    const workerId = `${tenantId}:worker-1`;
    db.prepare(
      `INSERT INTO users (id, tenant_id, name, email, phone, pass_hash, role_id, role_key, active, must_change_password, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'sales', 1, 0, ?)`,
    ).run(workerId, tenantId, 'مندوب مبيعات', 'worker-live@orvex.local', '0551112233', hashPassword('LiveWorker#2026'), workerRole.id, nowIso());

    // Create 2 customers & 1 supplier
    const cust1Res = await httpHelper.call('/api/parties', {
      method: 'POST',
      token,
      body: { type: 'customer', name: 'متجر النخبة', phone: '0501001001', creditLimit: 50000 },
    });
    assert.equal(cust1Res.status, 200);
    const cust1Id = cust1Res.data.party.id as string;

    const cust2Res = await httpHelper.call('/api/parties', {
      method: 'POST',
      token,
      body: { type: 'customer', name: 'أسواق الخليج', phone: '0502002002', creditLimit: 50000 },
    });
    assert.equal(cust2Res.status, 200);
    const cust2Id = cust2Res.data.party.id as string;

    const sup1Res = await httpHelper.call('/api/parties', {
      method: 'POST',
      token,
      body: { type: 'supplier', name: 'مصنع الإمداد', phone: '0503003003' },
    });
    assert.equal(sup1Res.status, 200);
    const sup1Id = sup1Res.data.party.id as string;

    // Create 2 items
    const item1Res = await httpHelper.call('/api/inventory/items', {
      method: 'POST',
      token,
      body: { name: 'زيت محرك 5W30', sku: 'OIL-5W30', price: 80, cost: 50, unitName: 'عبوة' },
    });
    assert.equal(item1Res.status, 200);
    const item1Id = item1Res.data.item.id as string;

    const item2Res = await httpHelper.call('/api/inventory/items', {
      method: 'POST',
      token,
      body: { name: 'فلتر هواء أصلي', sku: 'FLT-100', price: 30, cost: 15, unitName: 'حبة' },
    });
    assert.equal(item2Res.status, 200);
    const item2Id = item2Res.data.item.id as string;

    const d = todayIso();

    // Purchase invoice (credit) -> builds inventory & supplier AP
    const pur = await httpHelper.call('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'purchase',
        date: d,
        partyId: sup1Id,
        payMethod: 'credit',
        lines: [
          { itemId: item1Id, itemName: 'زيت محرك 5W30', qty: 20, price: 50, unitFactor: 1 },
          { itemId: item2Id, itemName: 'فلتر هواء أصلي', qty: 30, price: 15, unitFactor: 1 },
        ],
      },
    });
    assert.equal(pur.status, 200, `Purchase failed: ${JSON.stringify(pur.data)}`);

    // Sale invoice 1 (partial cash + remaining AR)
    const sale1 = await httpHelper.call('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'sale',
        date: d,
        partyId: cust1Id,
        payMethod: 'partial',
        paid: 200,
        lines: [{ itemId: item1Id, itemName: 'زيت محرك 5W30', qty: 5, price: 80, unitFactor: 1 }],
      },
    });
    assert.equal(sale1.status, 200, `Sale 1 failed: ${JSON.stringify(sale1.data)}`);

    // Bank transfer (5000 from cashbox 1000 -> bank 1010)
    const tr = await httpHelper.call('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'transfer',
        date: d,
        amount: 5000,
        accountId: `${tenantId}-1000`,
        toAccountId: `${tenantId}-1010`,
        memo: 'إيداع بنكي أولي',
      },
    });
    assert.equal(tr.status, 200, `Transfer failed: ${JSON.stringify(tr.data)}`);

    fs.writeFileSync(
      stateFile,
      JSON.stringify({ tenantId, token, cust1Id, cust2Id, sup1Id, item1Id, item2Id }),
      'utf8',
    );
  } finally {
    await httpHelper.close();
    db.close();
  }
  console.log('PHASE_SEED_OK');
}

async function phaseLiveTransactions() {
  process.env.ORVEX_NO_LISTEN = '1';
  process.env.ORVEX_DEMO_MODE = 'false';

  const stateFile = getArg('state-file')!;
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as {
    tenantId: string;
    token: string;
    cust1Id: string;
    cust2Id: string;
    sup1Id: string;
    item1Id: string;
    item2Id: string;
  };

  const { app } = await import('../server.js');
  const { db, todayIso } = await import('../server/db.js');
  const httpHelper = await createHttpHelper(app);

  try {
    const d = todayIso();

    // Live transaction 1 while Litestream replicates: credit sale to cust2
    const sale2 = await httpHelper.call('/api/docs/post', {
      method: 'POST',
      token: state.token,
      body: {
        kind: 'sale',
        date: d,
        partyId: state.cust2Id,
        payMethod: 'credit',
        lines: [{ itemId: state.item2Id, itemName: 'فلتر هواء أصلي', qty: 4, price: 30, unitFactor: 1 }],
      },
    });
    assert.equal(sale2.status, 200, `Live sale 2 failed: ${JSON.stringify(sale2.data)}`);

    // Live transaction 2: receipt from cust1
    const rcpt = await httpHelper.call('/api/docs/post', {
      method: 'POST',
      token: state.token,
      body: {
        kind: 'receipt',
        date: d,
        partyId: state.cust1Id,
        amount: 150,
        payMethod: 'cash',
      },
    });
    assert.equal(rcpt.status, 200, `Live receipt failed: ${JSON.stringify(rcpt.data)}`);

    // Live transaction 3: payment to sup1
    const pay = await httpHelper.call('/api/docs/post', {
      method: 'POST',
      token: state.token,
      body: {
        kind: 'payment',
        date: d,
        partyId: state.sup1Id,
        amount: 500,
        payMethod: 'bank',
      },
    });
    assert.equal(pay.status, 200, `Live payment failed: ${JSON.stringify(pay.data)}`);

    // Live transaction 4: cash expense
    const exp = await httpHelper.call('/api/docs/post', {
      method: 'POST',
      token: state.token,
      body: {
        kind: 'expense',
        date: d,
        amount: 350,
        source: 'cash',
        expenseItem: 'وقود وصيانة',
      },
    });
    assert.equal(exp.status, 200, `Live expense failed: ${JSON.stringify(exp.data)}`);
  } finally {
    await httpHelper.close();
    db.close();
  }
  console.log('PHASE_LIVE_TX_OK');
}

function inspectDb(dbPath: string, state: { tenantId: string; cust1Id: string; cust2Id: string; sup1Id: string; item1Id: string; item2Id: string }) {
  const conn = new Database(dbPath, { readonly: true });
  try {
    const integrity = conn.pragma('integrity_check', { simple: true });
    const fkErrors = conn.pragma('foreign_key_check') as unknown[];
    const tables = ['tenants', 'users', 'parties', 'items', 'docs', 'moves', 'journals', 'audit', 'sessions', 'schema_migrations'];
    const counts: Record<string, number> = {};
    for (const t of tables) {
      counts[t] = (conn.prepare(`SELECT COUNT(*) as c FROM ${t}`).get() as { c: number }).c;
    }

    const journalRows = conn
      .prepare('SELECT id, lines_json FROM journals WHERE tenant_id = ?')
      .all(state.tenantId) as Array<{ id: string; lines_json: string }>;

    const acctSum = (code: string, partyId?: string) => {
      const target = `${state.tenantId}-${code}`;
      let bal = 0;
      for (const jr of journalRows) {
        const lines = JSON.parse(jr.lines_json) as Array<{ acc: string; debit: number; credit: number; partyId?: string | null }>;
        for (const l of lines) {
          if (l.acc !== target) continue;
          if (partyId !== undefined && (l.partyId || null) !== partyId) continue;
          bal += Number(l.debit || 0) - Number(l.credit || 0);
        }
      }
      return r2(bal);
    };

    const stockQty = (itemId: string) => {
      const row = conn
        .prepare('SELECT COALESCE(SUM(qty),0) as q, COALESCE(SUM(value),0) as v FROM moves WHERE tenant_id = ? AND item_id = ?')
        .get(state.tenantId, itemId) as { q: number; v: number };
      return { qty: r2(row.q), value: r2(row.v) };
    };

    let unbalancedJournals = 0;
    let totalDebit = 0;
    let totalCredit = 0;
    for (const jr of journalRows) {
      const lines = JSON.parse(jr.lines_json) as Array<{ debit: number; credit: number }>;
      let jd = 0;
      let jc = 0;
      for (const l of lines) {
        jd += Number(l.debit || 0);
        jc += Number(l.credit || 0);
      }
      if (Math.abs(jd - jc) > 0.01) unbalancedJournals++;
      totalDebit += jd;
      totalCredit += jc;
    }

    return {
      integrity,
      fkErrors,
      counts,
      balances: {
        cust1AR: acctSum('1100', state.cust1Id),
        cust2AR: acctSum('1100', state.cust2Id),
        sup1AP: r2(-acctSum('2000', state.sup1Id)),
        cash1000: acctSum('1000'),
        bank1010: acctSum('1010'),
      },
      stock: {
        item1: stockQty(state.item1Id),
        item2: stockQty(state.item2Id),
      },
      accounting: {
        journalCount: journalRows.length,
        unbalancedJournals,
        totalDebit: r2(totalDebit),
        totalCredit: r2(totalCredit),
        diff: r2(totalDebit - totalCredit),
      },
    };
  } finally {
    conn.close();
  }
}

// ============================================================================
// BUILD PRE-V16 POPULATED DATABASE FOR MIGRATION 16 VERIFICATION
// ============================================================================

async function createPopulatedPreV16Db(dbPath: string) {
  const { hashPassword, nowIso, seedTenantCore, uid } = await import('../server/db.js').then(() => {
    throw new Error('Must not import server/db before DB exists');
  }).catch(async () => {
    // Wait: use standalone crypto & pre-v16 SQLite DDL directly so we create a genuine pre-v16 schema WITHOUT must_change_password!
    const crypto = await import('node:crypto');
    return {
      hashPassword: (password: string) => {
        const salt = crypto.randomBytes(16).toString('hex');
        const derived = crypto.scryptSync(password, salt, 64).toString('hex');
        return `${salt}:${derived}`;
      },
      nowIso: () => '2026-10-01T10:00:00.000Z',
      seedTenantCore: null,
      uid: () => crypto.randomUUID(),
    };
  });
  void seedTenantCore;

  const conn = new Database(dbPath);
  conn.pragma('journal_mode = WAL');
  conn.pragma('foreign_keys = ON');

  // Create pre-v16 schema (notice: users table explicitly OMITS must_change_password!)
  conn.exec(`
    CREATE TABLE tenants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'company',
      settings_json TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE roles (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      role_key TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      perms_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT DEFAULT '',
      pass_hash TEXT NOT NULL,
      role_id TEXT NOT NULL,
      role_key TEXT NOT NULL,
      branch_id TEXT,
      rep_id TEXT,
      perms_json TEXT,
      allowed_warehouses_json TEXT,
      last_login_at TEXT,
      is_independent INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX idx_users_email ON users(lower(email));
    CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE branches (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, city TEXT DEFAULT '', address TEXT DEFAULT '', created_at TEXT NOT NULL);
    CREATE TABLE warehouses (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, branch_id TEXT, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'main', rep_id TEXT, created_at TEXT NOT NULL);
    CREATE TABLE accounts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, code TEXT NOT NULL, name_ar TEXT NOT NULL, name_en TEXT NOT NULL, type TEXT NOT NULL, UNIQUE(tenant_id, code));
    CREATE TABLE exchange_rates (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, currency TEXT NOT NULL, rate_to_base REAL NOT NULL, updated_at TEXT NOT NULL, UNIQUE(tenant_id, currency));
    CREATE TABLE cost_centers (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, code TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE parties (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, type TEXT NOT NULL, code TEXT DEFAULT '', entity_kind TEXT DEFAULT 'external', name TEXT NOT NULL, shop_name TEXT DEFAULT '', phone TEXT DEFAULT '', alt_phone TEXT DEFAULT '', email TEXT DEFAULT '', address TEXT DEFAULT '', city TEXT DEFAULT '', lat REAL, lng REAL, credit_limit REAL NOT NULL DEFAULT 0, group_name TEXT DEFAULT '', opening REAL NOT NULL DEFAULT 0, branch_id TEXT, rep_id TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE categories (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL);
    CREATE TABLE units (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, factor REAL NOT NULL DEFAULT 1);
    CREATE TABLE items (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, sku TEXT DEFAULT '', barcode TEXT DEFAULT '', category_id TEXT DEFAULT '', unit_id TEXT DEFAULT '', unit_name TEXT DEFAULT 'حبة', unit_factor REAL NOT NULL DEFAULT 1, is_service INTEGER NOT NULL DEFAULT 0, price REAL NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, min_stock REAL NOT NULL DEFAULT 5, expiry_date TEXT DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE docs (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL, date TEXT NOT NULL, due_date TEXT DEFAULT '',
      party_id TEXT, rep_id TEXT, branch_id TEXT, warehouse_id TEXT, cost_center_id TEXT, orig_doc_id TEXT, shift_id TEXT,
      account_id TEXT, to_account_id TEXT, custody_cash INTEGER NOT NULL DEFAULT 0, pay_method TEXT DEFAULT 'cash',
      currency TEXT NOT NULL DEFAULT 'SAR', exchange_rate REAL NOT NULL DEFAULT 1, tax_mode TEXT DEFAULT 'exclusive',
      tax_rate REAL NOT NULL DEFAULT 15, tax_kind TEXT DEFAULT 'standard', sub_total REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0, base_total REAL NOT NULL DEFAULT 0,
      paid REAL NOT NULL DEFAULT 0, remaining REAL NOT NULL DEFAULT 0, cogs REAL NOT NULL DEFAULT 0,
      source TEXT, expense_item TEXT, reason TEXT, memo TEXT, lines_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'draft', journal_id TEXT, created_by TEXT, approved_by TEXT, void_reason TEXT,
      order_status TEXT DEFAULT 'pending', quote_status TEXT DEFAULT 'open', expires_at INTEGER,
      supplier_invoice_no TEXT DEFAULT '', discount_type TEXT DEFAULT 'amount', discount_value REAL DEFAULT 0, discount_amount REAL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, posted_at TEXT, UNIQUE(tenant_id, kind, code)
    );
    CREATE TABLE moves (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, doc_id TEXT NOT NULL, date TEXT NOT NULL, item_id TEXT NOT NULL, loc TEXT NOT NULL, qty REAL NOT NULL, unit_cost REAL NOT NULL, value REAL NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE journals (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, doc_id TEXT, date TEXT NOT NULL, kind TEXT NOT NULL, memo TEXT, lines_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'posted', created_at TEXT NOT NULL);
    CREATE TABLE shifts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, rep_id TEXT NOT NULL, branch_id TEXT, opened_at TEXT NOT NULL, closed_at TEXT, open_cash REAL NOT NULL DEFAULT 0, expected_cash REAL NOT NULL DEFAULT 0, actual_cash REAL NOT NULL DEFAULT 0, variance REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open');
    CREATE TABLE approvals (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, doc_id TEXT NOT NULL, doc_kind TEXT NOT NULL, doc_code TEXT NOT NULL, reason TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, requested_by TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT, decision_note TEXT, created_at TEXT NOT NULL, decided_at TEXT);
    CREATE TABLE employees (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, role_title TEXT DEFAULT '', phone TEXT DEFAULT '', salary REAL NOT NULL DEFAULT 0, allowance REAL NOT NULL DEFAULT 0, advance_balance REAL NOT NULL DEFAULT 0, branch_id TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE assets (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, category TEXT DEFAULT 'معدات', cost REAL NOT NULL DEFAULT 0, salvage REAL NOT NULL DEFAULT 0, life_months INTEGER NOT NULL DEFAULT 60, acc_dep REAL NOT NULL DEFAULT 0, acquired_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL);
    CREATE TABLE installment_plans (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, doc_id TEXT NOT NULL, party_id TEXT NOT NULL, total REAL NOT NULL, paid REAL NOT NULL DEFAULT 0, schedules_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL);
    CREATE TABLE targets (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, rep_id TEXT NOT NULL, month TEXT NOT NULL, sales_target REAL NOT NULL DEFAULT 0, collection_target REAL NOT NULL DEFAULT 0, commission_pct REAL NOT NULL DEFAULT 2, achieved_sales REAL NOT NULL DEFAULT 0, achieved_collection REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE audit (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT, user_name TEXT, action TEXT NOT NULL, entity TEXT NOT NULL, entity_id TEXT, detail TEXT, created_at TEXT NOT NULL);
    CREATE TABLE kv (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, val_json TEXT NOT NULL);
    CREATE TABLE idempotency (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, op_id TEXT NOT NULL, doc_id TEXT, response_json TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(tenant_id, op_id));
    CREATE TABLE daily_closes (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, branch_id TEXT, rep_id TEXT, date TEXT NOT NULL, cash_actual REAL NOT NULL DEFAULT 0, cash_expected REAL NOT NULL DEFAULT 0, cash_variance REAL NOT NULL DEFAULT 0, goods_variance_count INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', opened_by TEXT, closed_by TEXT, approved_by TEXT, notes TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE custody_settlements (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, rep_id TEXT NOT NULL, branch_id TEXT, period_start TEXT NOT NULL, period_end TEXT NOT NULL, opening_cash REAL NOT NULL DEFAULT 0, cash_collected REAL NOT NULL DEFAULT 0, cash_delivered REAL NOT NULL DEFAULT 0, cash_expenses REAL NOT NULL DEFAULT 0, cash_expected REAL NOT NULL DEFAULT 0, cash_actual REAL NOT NULL DEFAULT 0, cash_variance REAL NOT NULL DEFAULT 0, opening_goods_val REAL NOT NULL DEFAULT 0, goods_loaded_val REAL NOT NULL DEFAULT 0, goods_sold_cost REAL NOT NULL DEFAULT 0, goods_returned_val REAL NOT NULL DEFAULT 0, goods_expected_val REAL NOT NULL DEFAULT 0, goods_actual_val REAL NOT NULL DEFAULT 0, goods_variance_val REAL NOT NULL DEFAULT 0, variance_reason TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', approval_id TEXT, settled_by TEXT NOT NULL, created_at TEXT NOT NULL, settled_at TEXT);
    CREATE TABLE bank_reconciliations (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, bank_account_code TEXT NOT NULL, statement_date TEXT NOT NULL, statement_balance REAL NOT NULL DEFAULT 0, book_balance REAL NOT NULL DEFAULT 0, difference REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft', reconciler_id TEXT, matched_entry_ids TEXT NOT NULL DEFAULT '[]', notes TEXT DEFAULT '', created_at TEXT NOT NULL);
    CREATE TABLE password_resets (id TEXT PRIMARY KEY, email TEXT NOT NULL, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE cost_history (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, item_id TEXT NOT NULL, previous_cost REAL NOT NULL, new_cost REAL NOT NULL, method TEXT NOT NULL DEFAULT 'weighted_avg', doc_id TEXT, reason TEXT DEFAULT '', created_at TEXT NOT NULL);
    CREATE TABLE recurring_templates (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'expense', frequency TEXT NOT NULL DEFAULT 'monthly', interval_days INTEGER NOT NULL DEFAULT 30, next_run_date TEXT NOT NULL, end_date TEXT DEFAULT '', last_run_date TEXT DEFAULT '', last_doc_id TEXT DEFAULT '', auto_post INTEGER NOT NULL DEFAULT 1, branch_id TEXT, party_id TEXT, rep_id TEXT, pay_method TEXT NOT NULL DEFAULT 'cash', source TEXT DEFAULT 'cash', expense_item TEXT DEFAULT '', amount REAL NOT NULL DEFAULT 0, lines_json TEXT NOT NULL DEFAULT '[]', memo TEXT DEFAULT '', active INTEGER NOT NULL DEFAULT 1, run_count INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE assistant_quota_usage (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, month_key TEXT NOT NULL, used_count INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, user_id, month_key));
    CREATE TABLE assistant_audit_logs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, branch_id TEXT, user_id TEXT NOT NULL, user_name TEXT NOT NULL DEFAULT '', role_key TEXT NOT NULL DEFAULT '', request_id TEXT, action_type TEXT NOT NULL, status TEXT NOT NULL, http_status INTEGER NOT NULL DEFAULT 200, duration_ms INTEGER NOT NULL DEFAULT 0, month_key TEXT NOT NULL, error_code TEXT DEFAULT '', created_at TEXT NOT NULL);
    CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL);
  `);

  const ts = nowIso();
  const migs = [
    [1, 'add_branch_and_warehouse_columns'],
    [2, 'create_daily_closes_table'],
    [3, 'create_custody_settlements_table'],
    [4, 'create_bank_reconciliations_table'],
    [5, 'create_password_resets_table'],
    [6, 'create_cost_history_table'],
    [7, 'add_docs_lifecycle_columns'],
    [8, 'consolidate_to_six_core_roles_and_user_perms'],
    [9, 'add_user_warehouse_and_login_columns'],
    [10, 'add_party_code_item_expiry_doc_due_date'],
    [11, 'create_recurring_templates_table'],
    [12, 'add_party_rep_id'],
    [13, 'add_docs_supplier_invoice_no'],
    [14, 'add_docs_invoice_discount'],
    [15, 'create_assistant_quota_and_audit_tables'],
  ] as const;
  for (const [v, n] of migs) {
    conn.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(v, n, Date.now());
  }

  const { DEFAULT_ROLE_PERMS, STANDARD_ACCOUNTS } = await import('../src/shared/catalog.js');
  const tId = 'legacy-co';
  conn.prepare('INSERT INTO tenants (id, name, kind, settings_json, is_demo, created_at) VALUES (?, ?, ?, ?, 0, ?)').run(
    tId,
    'منشأة قديمة ما قبل التحديث 16',
    'distribution',
    JSON.stringify({ companyName: 'منشأة قديمة', taxEnabled: true, taxRate: 15, taxMode: 'exclusive', currency: 'SAR' }),
    ts,
  );
  conn.prepare('INSERT INTO branches (id, tenant_id, name, created_at) VALUES (?, ?, ?, ?)').run(`${tId}:br-1`, tId, 'الفرع الرئيسي', ts);
  conn.prepare('INSERT INTO warehouses (id, tenant_id, branch_id, name, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    `${tId}:wh-1`,
    tId,
    `${tId}:br-1`,
    'المستودع الرئيسي',
    'main',
    ts,
  );
  for (const { code, nameAr, nameEn, type } of STANDARD_ACCOUNTS) {
    conn.prepare('INSERT INTO accounts (id, tenant_id, code, name_ar, name_en, type) VALUES (?, ?, ?, ?, ?, ?)').run(
      `${tId}-${code}`,
      tId,
      code,
      nameAr,
      nameEn,
      type,
    );
  }
  for (const rk of ['owner', 'sales'] as const) {
    conn.prepare('INSERT INTO roles (id, tenant_id, role_key, name_ar, name_en, perms_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      `${tId}:${rk}`,
      tId,
      rk,
      rk === 'owner' ? 'مالك المنشأة' : 'موظف مبيعات',
      rk,
      JSON.stringify(DEFAULT_ROLE_PERMS[rk]),
      ts,
    );
  }

  conn.prepare(
    `INSERT INTO users (id, tenant_id, name, email, phone, pass_hash, role_id, role_key, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'owner', 1, ?)`,
  ).run(`${tId}:u-owner`, tId, 'المالك القديم', 'legacy-owner@orvex.local', '0500000001', hashPassword('LegacyOwner#2026'), `${tId}:owner`, ts);

  conn.prepare(
    `INSERT INTO users (id, tenant_id, name, email, phone, pass_hash, role_id, role_key, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'sales', 1, ?)`,
  ).run(`${tId}:u-worker`, tId, 'العامل القديم', 'legacy-worker@orvex.local', '0500000002', hashPassword('LegacyWorker#2026'), `${tId}:sales`, ts);

  conn.prepare('INSERT INTO parties (id, tenant_id, type, code, name, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)').run(
    'legacy-cust-1',
    tId,
    'customer',
    'CUS-0001',
    'عميل قديم',
    ts,
  );
  conn.prepare('INSERT INTO parties (id, tenant_id, type, code, name, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)').run(
    'legacy-sup-1',
    tId,
    'supplier',
    'SUP-0001',
    'مورد قديم',
    ts,
  );
  conn.prepare('INSERT INTO items (id, tenant_id, name, sku, price, cost, active, created_at) VALUES (?, ?, ?, ?, 60, 40, 1, ?)').run(
    'legacy-item-1',
    tId,
    'صنف قديم',
    'LEG-1',
    ts,
  );

  // Seed opening cash (5000), posted purchase (10 * 40 = 400 on credit), posted sale (3 * 60 + 27 VAT = 207 on credit)
  const docOpenId = uid();
  conn.prepare(
    `INSERT INTO docs (id, tenant_id, kind, code, date, total, base_total, status, created_at, updated_at, posted_at)
     VALUES (?, ?, 'opening', 'OPN-0001', '2026-10-01', 5000, 5000, 'posted', ?, ?, ?)`,
  ).run(docOpenId, tId, ts, ts, ts);
  conn.prepare('INSERT INTO journals (id, tenant_id, doc_id, date, kind, memo, lines_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    uid(),
    tId,
    docOpenId,
    '2026-10-01',
    'opening',
    'رصيد افتتاحي',
    JSON.stringify([
      { acc: `${tId}-1000`, debit: 5000, credit: 0 },
      { acc: `${tId}-3000`, debit: 0, credit: 5000 },
    ]),
    'posted',
    ts,
  );

  const docPurId = uid();
  conn.prepare(
    `INSERT INTO docs (id, tenant_id, kind, code, date, party_id, warehouse_id, pay_method, sub_total, tax_amount, total, base_total, remaining, status, created_at, updated_at, posted_at)
     VALUES (?, ?, 'purchase', 'PUR-0001', '2026-10-01', 'legacy-sup-1', '${tId}:wh-1', 'credit', 400, 60, 460, 460, 460, 'posted', ?, ?, ?)`,
  ).run(docPurId, tId, ts, ts, ts);
  conn.prepare('INSERT INTO moves (id, tenant_id, doc_id, date, item_id, loc, qty, unit_cost, value, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    uid(),
    tId,
    docPurId,
    '2026-10-01',
    'legacy-item-1',
    'main',
    10,
    40,
    400,
    ts,
  );
  conn.prepare('INSERT INTO journals (id, tenant_id, doc_id, date, kind, memo, lines_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    uid(),
    tId,
    docPurId,
    '2026-10-01',
    'purchase',
    'فاتورة شراء قديمة',
    JSON.stringify([
      { acc: `${tId}-1200`, debit: 400, credit: 0 },
      { acc: `${tId}-1150`, debit: 60, credit: 0 },
      { acc: `${tId}-2000`, debit: 0, credit: 460, partyId: 'legacy-sup-1' },
    ]),
    'posted',
    ts,
  );

  const docSaleId = uid();
  conn.prepare(
    `INSERT INTO docs (id, tenant_id, kind, code, date, party_id, warehouse_id, pay_method, sub_total, tax_amount, total, base_total, remaining, cogs, status, created_at, updated_at, posted_at)
     VALUES (?, ?, 'sale', 'INV-0001', '2026-10-01', 'legacy-cust-1', '${tId}:wh-1', 'credit', 180, 27, 207, 207, 207, 120, 'posted', ?, ?, ?)`,
  ).run(docSaleId, tId, ts, ts, ts);
  conn.prepare('INSERT INTO moves (id, tenant_id, doc_id, date, item_id, loc, qty, unit_cost, value, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    uid(),
    tId,
    docSaleId,
    '2026-10-01',
    'legacy-item-1',
    'main',
    -3,
    40,
    -120,
    ts,
  );
  conn.prepare('INSERT INTO journals (id, tenant_id, doc_id, date, kind, memo, lines_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    uid(),
    tId,
    docSaleId,
    '2026-10-01',
    'sale',
    'فاتورة بيع قديمة',
    JSON.stringify([
      { acc: `${tId}-1100`, debit: 207, credit: 0, partyId: 'legacy-cust-1' },
      { acc: `${tId}-4000`, debit: 0, credit: 180 },
      { acc: `${tId}-2100`, debit: 0, credit: 27 },
      { acc: `${tId}-5000`, debit: 120, credit: 0 },
      { acc: `${tId}-1200`, debit: 0, credit: 120 },
    ]),
    'posted',
    ts,
  );

  const counts: Record<string, number> = {};
  for (const tbl of ['tenants', 'users', 'parties', 'items', 'docs', 'moves', 'journals']) {
    counts[tbl] = (conn.prepare(`SELECT COUNT(*) as c FROM ${tbl}`).get() as { c: number }).c;
  }
  conn.pragma('wal_checkpoint(TRUNCATE)');
  conn.close();

  return {
    counts,
    arBalance: 207,
    apBalance: 460,
    cashBalance: 5000,
    stockQty: 7,
  };
}

// ============================================================================
// ORCHESTRATOR
// ============================================================================

async function runOrchestrator() {
  assert.ok(fs.existsSync(LITESTREAM_BIN), `Litestream binary not found at ${LITESTREAM_BIN}`);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'orvex-step1-verify-'));
  let litestreamProc: ReturnType<typeof spawn> | null = null;

  try {
    // ------------------------------------------------------------------------
    // 1A: Verify Migration 16 on copy of current data/orvex.db
    // ------------------------------------------------------------------------
    const currentDbDir = path.join(tmpRoot, 'copy-current');
    fs.mkdirSync(currentDbDir, { recursive: true });
    for (const suffix of ['', '-wal', '-shm']) {
      const srcFile = path.resolve(process.cwd(), `data/orvex.db${suffix}`);
      if (fs.existsSync(srcFile)) {
        fs.copyFileSync(srcFile, path.join(currentDbDir, `orvex.db${suffix}`));
      }
    }
    execFileSync('npx', ['tsx', 'tests/verify-litestream-restore.ts', '--phase=check-current-copy'], {
      cwd: process.cwd(),
      env: { ...process.env, ORVEX_DB_PATH: path.join(currentDbDir, 'orvex.db') },
      stdio: 'inherit',
    });

    // ------------------------------------------------------------------------
    // 1B: Verify Migration 16 on populated pre-v16 DB copy
    // ------------------------------------------------------------------------
    const preV16Dir = path.join(tmpRoot, 'pre-v16');
    fs.mkdirSync(preV16Dir, { recursive: true });
    const preV16DbPath = path.join(preV16Dir, 'orvex.db');
    const preSummary = await createPopulatedPreV16Db(preV16DbPath);
    const beforeJsonPath = path.join(preV16Dir, 'before.json');
    fs.writeFileSync(beforeJsonPath, JSON.stringify(preSummary), 'utf8');

    execFileSync(
      'npx',
      ['tsx', 'tests/verify-litestream-restore.ts', '--phase=verify-migration-16', `--before-json=${beforeJsonPath}`],
      {
        cwd: process.cwd(),
        env: { ...process.env, ORVEX_DB_PATH: preV16DbPath },
        stdio: 'inherit',
      },
    );

    // ------------------------------------------------------------------------
    // 2: Validate production litestream.yml syntax with env vars (no secrets stored)
    // ------------------------------------------------------------------------
    const dbCheckOut = execFileSync(LITESTREAM_BIN, ['databases', '-config', path.resolve(process.cwd(), 'litestream.yml')], {
      env: {
        ...process.env,
        ORVEX_DB_PATH: '/var/lib/orvex/orvex.db',
        LITESTREAM_BUCKET: 'dummy-bucket',
        LITESTREAM_ENDPOINT: 'https://dummy-account.r2.cloudflarestorage.com',
        LITESTREAM_ACCESS_KEY_ID: 'dummy-key',
        LITESTREAM_SECRET_ACCESS_KEY: 'dummy-secret',
      },
      encoding: 'utf8',
    });
    assert.ok(dbCheckOut.includes('/var/lib/orvex/orvex.db') && dbCheckOut.includes('s3'), 'litestream.yml config check failed');

    // ------------------------------------------------------------------------
    // 3: Local Litestream replication + live transactions + restore + parity check
    // ------------------------------------------------------------------------
    const liveDir = path.join(tmpRoot, 'live');
    const replicaDir = path.join(tmpRoot, 'replica');
    const restoredDir = path.join(tmpRoot, 'restored');
    fs.mkdirSync(liveDir, { recursive: true });
    fs.mkdirSync(replicaDir, { recursive: true });
    fs.mkdirSync(restoredDir, { recursive: true });

    const sourceDbPath = path.join(liveDir, 'orvex.db');
    const stateFile = path.join(liveDir, 'state.json');

    execFileSync('npx', ['tsx', 'tests/verify-litestream-restore.ts', '--phase=seed-live-db', `--state-file=${stateFile}`], {
      cwd: process.cwd(),
      env: { ...process.env, ORVEX_DB_PATH: sourceDbPath },
      stdio: 'inherit',
    });

    const metricsPort = await getFreePort();
    const localYmlPath = path.join(tmpRoot, 'litestream-local.yml');
    fs.writeFileSync(
      localYmlPath,
      [
        `addr: "127.0.0.1:${metricsPort}"`,
        `snapshot:`,
        `  interval: 24h`,
        `  retention: 168h`,
        `dbs:`,
        `  - path: ${sourceDbPath}`,
        `    replica:`,
        `      type: file`,
        `      path: ${replicaDir}`,
        `      sync-interval: 1s`,
      ].join('\n'),
      'utf8',
    );

    litestreamProc = spawn(LITESTREAM_BIN, ['replicate', '-config', localYmlPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let litestreamLogs = '';
    litestreamProc.stdout?.on('data', (d) => {
      litestreamLogs += d.toString();
    });
    litestreamProc.stderr?.on('data', (d) => {
      litestreamLogs += d.toString();
    });

    // Wait for Litestream metrics endpoint to become healthy
    const metricsUrl = `http://127.0.0.1:${metricsPort}/metrics`;
    let metricsReady = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(metricsUrl);
        const body = await res.text();
        if (res.ok && body.includes('litestream_')) {
          metricsReady = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(metricsReady, `Litestream metrics endpoint failed to start. Logs:\n${litestreamLogs}`);

    // Execute additional live transactions while Litestream is replicating
    execFileSync('npx', ['tsx', 'tests/verify-litestream-restore.ts', '--phase=live-transactions', `--state-file=${stateFile}`], {
      cwd: process.cwd(),
      env: { ...process.env, ORVEX_DB_PATH: sourceDbPath },
      stdio: 'inherit',
    });

    // Run health check script against live Litestream metrics & WAL
    execFileSync('bash', ['scripts/check-backup-health.sh'], {
      cwd: process.cwd(),
      env: { ...process.env, LITESTREAM_METRICS_URL: metricsUrl, ORVEX_DB_PATH: sourceDbPath },
      stdio: 'inherit',
    });

    // Allow sync-interval (1s) + flush margin
    await new Promise((r) => setTimeout(r, 2500));

    // Gracefully stop Litestream
    await new Promise<void>((resolve) => {
      if (!litestreamProc) return resolve();
      litestreamProc.once('exit', () => resolve());
      litestreamProc.kill('SIGTERM');
      setTimeout(() => resolve(), 3000);
    });
    litestreamProc = null;

    // Verify replica files exist
    const replicaEntries = fs.readdirSync(replicaDir);
    assert.ok(replicaEntries.length > 0, 'Replica directory must contain Litestream LTX files');

    // Restore to brand-new SQLite database
    const restoredDbPath = path.join(restoredDir, 'orvex-restored.db');
    execFileSync(
      LITESTREAM_BIN,
      ['restore', '-config', localYmlPath, '-integrity-check', 'full', '-o', restoredDbPath, sourceDbPath],
      { stdio: 'inherit' },
    );
    assert.ok(fs.existsSync(restoredDbPath), 'Restored DB file must exist');

    // Compare source DB vs restored DB
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const srcReport = inspectDb(sourceDbPath, state);
    const dstReport = inspectDb(restoredDbPath, state);

    assert.equal(dstReport.integrity, 'ok', 'Restored DB integrity_check must be ok');
    assert.deepEqual(dstReport.fkErrors, [], 'Restored DB foreign_key_check must have 0 errors');
    assert.deepEqual(dstReport.counts, srcReport.counts, 'Table row counts differ between source and restored DB');
    assert.deepEqual(dstReport.balances, srcReport.balances, 'Account/Party/Cash balances differ between source and restored DB');
    assert.deepEqual(dstReport.stock, srcReport.stock, 'Inventory stock quantities/values differ between source and restored DB');
    assert.equal(dstReport.accounting.unbalancedJournals, 0, 'Restored DB has unbalanced journals');
    assert.equal(dstReport.accounting.diff, 0, 'Restored DB trial balance diff must be 0');
    assert.deepEqual(dstReport.accounting, srcReport.accounting, 'Accounting totals differ between source and restored DB');

    console.log('\n=== LITESTREAM RESTORE VERIFICATION SUMMARY ===');
    console.log('Migration 16 on current DB copy & populated pre-v16 DB copy: PASS');
    console.log('Source vs Restored Counts:', JSON.stringify(dstReport.counts));
    console.log('Source vs Restored Balances:', JSON.stringify(dstReport.balances));
    console.log('Source vs Restored Stock:', JSON.stringify(dstReport.stock));
    console.log('Restored Accounting Parity:', JSON.stringify(dstReport.accounting));
    console.log('VERIFICATION PASSED');
  } finally {
    if (litestreamProc) {
      litestreamProc.kill('SIGKILL');
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function main() {
  const phase = getArg('phase');
  if (phase === 'check-current-copy') {
    await phaseCheckCurrentCopy();
  } else if (phase === 'verify-migration-16') {
    await phaseVerifyMigration16();
  } else if (phase === 'seed-live-db') {
    await phaseSeedLiveDb();
  } else if (phase === 'live-transactions') {
    await phaseLiveTransactions();
  } else {
    await runOrchestrator();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
