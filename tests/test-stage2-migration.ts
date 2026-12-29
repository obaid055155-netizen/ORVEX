import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  backupSqliteDb,
  captureVerificationSnapshots,
  compareBeforeAfterMinorMigration,
  migrateDbToMinorUnits,
  restoreSqliteBackup,
  verifySqliteBackupMatch,
} from '../server/moneyMigration.js';

function createLegacySchemaOnDb(db: Database.Database): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'company', settings_json TEXT NOT NULL, is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, code TEXT NOT NULL, name_ar TEXT NOT NULL, name_en TEXT NOT NULL, type TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS parties (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, type TEXT NOT NULL, code TEXT DEFAULT '', entity_kind TEXT DEFAULT 'external', name TEXT NOT NULL, phone TEXT DEFAULT '', credit_limit REAL NOT NULL DEFAULT 0, opening REAL NOT NULL DEFAULT 0, branch_id TEXT, rep_id TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, sku TEXT DEFAULT '', unit_name TEXT DEFAULT 'حبة', unit_factor REAL NOT NULL DEFAULT 1, is_service INTEGER NOT NULL DEFAULT 0, price REAL NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, min_stock REAL NOT NULL DEFAULT 5, tax_rate REAL NOT NULL DEFAULT 15, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS docs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL, date TEXT NOT NULL, due_date TEXT DEFAULT '', party_id TEXT, rep_id TEXT, branch_id TEXT, warehouse_id TEXT, pay_method TEXT DEFAULT 'cash', currency TEXT NOT NULL DEFAULT 'SAR', exchange_rate REAL NOT NULL DEFAULT 1, tax_mode TEXT DEFAULT 'exclusive', tax_rate REAL NOT NULL DEFAULT 15, tax_kind TEXT DEFAULT 'standard', sub_total REAL NOT NULL DEFAULT 0, tax_amount REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0, base_total REAL NOT NULL DEFAULT 0, paid REAL NOT NULL DEFAULT 0, remaining REAL NOT NULL DEFAULT 0, cogs REAL NOT NULL DEFAULT 0, discount_type TEXT DEFAULT 'amount', discount_value REAL DEFAULT 0, discount_amount REAL DEFAULT 0, lines_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft', journal_id TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS moves (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, item_id TEXT NOT NULL, loc TEXT NOT NULL, qty REAL NOT NULL, cost REAL NOT NULL, value REAL NOT NULL, doc_id TEXT NOT NULL, type TEXT NOT NULL, date TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS journals (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, doc_id TEXT NOT NULL, doc_kind TEXT NOT NULL, doc_code TEXT NOT NULL, date TEXT NOT NULL, memo TEXT, lines_json TEXT NOT NULL, debit REAL NOT NULL, credit REAL NOT NULL, posted_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, kind TEXT NOT NULL, doc_payload_json TEXT NOT NULL, summary TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, requested_by TEXT NOT NULL, requested_by_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS employees (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, job TEXT DEFAULT '', salary REAL NOT NULL DEFAULT 0, allowance REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS installments (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, doc_id TEXT NOT NULL, party_id TEXT NOT NULL, total_amount REAL NOT NULL, down_payment REAL NOT NULL DEFAULT 0, schedule_json TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, cost REAL NOT NULL DEFAULT 0, life_years REAL NOT NULL DEFAULT 5, accum REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS shifts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, code TEXT NOT NULL, opening REAL NOT NULL DEFAULT 0, expected REAL NOT NULL DEFAULT 0, actual REAL NOT NULL DEFAULT 0, diff REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', opened_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rules (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, kind TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'inapp', threshold REAL NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS scanned_docs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL, doc_date TEXT NOT NULL, subtotal REAL NOT NULL DEFAULT 0, tax_amount REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'SAR', extracted_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sales_targets (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, metric_type TEXT NOT NULL, target_value REAL NOT NULL DEFAULT 0, commission_rate REAL NOT NULL DEFAULT 2.5, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS target_revisions (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, target_id TEXT NOT NULL, old_value REAL NOT NULL, new_value REAL NOT NULL, old_commission_rate REAL NOT NULL, new_commission_rate REAL NOT NULL, reason TEXT NOT NULL, changed_by TEXT NOT NULL, changed_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS commission_tiers (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, min_pct REAL NOT NULL, max_pct REAL NOT NULL, rate_pct REAL NOT NULL, bonus_fixed REAL NOT NULL DEFAULT 0, bonus_rate_pct REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS recurring_templates (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, lines_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS daily_closes (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, date TEXT NOT NULL, cash_actual REAL NOT NULL DEFAULT 0, cash_expected REAL NOT NULL DEFAULT 0, cash_variance REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS custody_settlements (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, rep_id TEXT NOT NULL, opening_cash REAL NOT NULL DEFAULT 0, cash_collected REAL NOT NULL DEFAULT 0, cash_delivered REAL NOT NULL DEFAULT 0, cash_expenses REAL NOT NULL DEFAULT 0, cash_expected REAL NOT NULL DEFAULT 0, cash_actual REAL NOT NULL DEFAULT 0, cash_variance REAL NOT NULL DEFAULT 0, opening_goods_val REAL NOT NULL DEFAULT 0, goods_loaded_val REAL NOT NULL DEFAULT 0, goods_sold_cost REAL NOT NULL DEFAULT 0, goods_returned_val REAL NOT NULL DEFAULT 0, goods_expected_val REAL NOT NULL DEFAULT 0, goods_actual_val REAL NOT NULL DEFAULT 0, goods_variance_val REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bank_reconciliations (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, statement_balance REAL NOT NULL DEFAULT 0, book_balance REAL NOT NULL DEFAULT 0, difference REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cost_history (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, item_id TEXT NOT NULL, previous_cost REAL NOT NULL, new_cost REAL NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS price_batches (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, mode TEXT NOT NULL, amount REAL NOT NULL, items_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
  `);
}

function seedMultiCurrencyLegacyData(db: Database.Database): void {
  const now = '2026-12-01T10:00:00.000Z';
  const insAcc = db.prepare('INSERT INTO accounts (id, tenant_id, code, name_ar, name_en, type) VALUES (?, ?, ?, ?, ?, ?)');
  const seedAccounts = (tid: string) => {
    const defs: Array<[string, string, string]> = [
      ['1000', 'الصندوق', 'asset'],
      ['1010', 'البنك', 'asset'],
      ['1100', 'ذمم العملاء', 'asset'],
      ['1200', 'المخزون', 'asset'],
      ['1300', 'ضريبة مدخلات', 'asset'],
      ['2000', 'ذمم الموردين', 'liability'],
      ['2100', 'ضريبة مخرجات', 'liability'],
      ['3000', 'رأس المال', 'equity'],
      ['4000', 'المبيعات', 'income'],
      ['5000', 'تكلفة المبيعات', 'expense'],
      ['6000', 'مصروفات', 'expense'],
    ];
    for (const [c, ar, type] of defs) insAcc.run(`${tid}-${c}`, tid, c, ar, c, type);
  };

  // --- Tenant 1: SAR (2 decimals) ---
  const tSar = 't-sar';
  db.prepare('INSERT INTO tenants (id, name, settings_json, created_at) VALUES (?, ?, ?, ?)').run(
    tSar,
    'منشأة اختبار ريال',
    JSON.stringify({ currency: 'SAR', defaultCreditLimit: 5000.5, monthlyGoal: 50000.25, valuationMethod: 'fifo' }),
    now,
  );
  seedAccounts(tSar);
  db.prepare('INSERT INTO parties (id, tenant_id, type, name, credit_limit, opening, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'c-sar-1', tSar, 'customer', 'عميل ريال', 2500.75, 100.25, now,
  );
  db.prepare('INSERT INTO parties (id, tenant_id, type, name, credit_limit, opening, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    's-sar-1', tSar, 'supplier', 'مورد ريال', 0, 0, now,
  );
  db.prepare('INSERT INTO items (id, tenant_id, name, unit_factor, price, cost, min_stock, tax_rate, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'it-sar-1', tSar, 'صنف ريال', 1.5, 45.75, 30.25, 3.5, 15, now,
  );
  // Purchase: 10 units @ 30.25 = 302.50, VAT 15% = 45.38, total = 347.88 (cash paid)
  db.prepare(
    'INSERT INTO docs (id, tenant_id, kind, code, date, party_id, currency, exchange_rate, tax_rate, sub_total, tax_amount, total, base_total, paid, remaining, cogs, discount_type, discount_value, discount_amount, lines_json, status, journal_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    'd-sar-pur', tSar, 'purchase', 'PUR-001', '2026-12-01', 's-sar-1', 'SAR', 1, 15, 302.5, 45.38, 347.88, 347.88, 347.88, 0, 0, 'amount', 0, 0,
    JSON.stringify([{ itemId: 'it-sar-1', qty: 10, unitFactor: 1, price: 30.25, discount: 0 }]),
    'posted', 'j-sar-pur', now,
  );
  db.prepare('INSERT INTO moves (id, tenant_id, item_id, loc, qty, cost, value, doc_id, type, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'm-sar-1', tSar, 'it-sar-1', 'wh:main', 10, 30.25, 302.5, 'd-sar-pur', 'purchase', '2026-12-01', now,
  );
  db.prepare('INSERT INTO journals (id, tenant_id, doc_id, doc_kind, doc_code, date, memo, lines_json, debit, credit, posted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'j-sar-pur', tSar, 'd-sar-pur', 'purchase', 'PUR-001', '2026-12-01', 'شراء',
    JSON.stringify([
      { acc: `${tSar}-1200`, debit: 302.5, credit: 0 },
      { acc: `${tSar}-1300`, debit: 45.38, credit: 0 },
      { acc: `${tSar}-1000`, debit: 0, credit: 347.88 },
    ]),
    347.88, 347.88, now,
  );
  // Credit Sale: 2.5 units @ 45.75 = 114.38, 10% doc discount = 11.44 -> sub = 102.94, VAT 15% = 15.44 -> total = 118.38, COGS = 2.5 * 30.25 = 75.63
  db.prepare(
    'INSERT INTO docs (id, tenant_id, kind, code, date, party_id, currency, exchange_rate, tax_rate, sub_total, tax_amount, total, base_total, paid, remaining, cogs, discount_type, discount_value, discount_amount, lines_json, status, journal_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    'd-sar-sale', tSar, 'sale', 'INV-001', '2026-12-02', 'c-sar-1', 'SAR', 1, 15, 102.94, 15.44, 118.38, 118.38, 18.38, 100, 75.63, 'percent', 10, 11.44,
    JSON.stringify([{ itemId: 'it-sar-1', qty: 2.5, unitFactor: 1, price: 45.75, discount: 0, cost: 30.25 }]),
    'posted', 'j-sar-sale', now,
  );
  db.prepare('INSERT INTO moves (id, tenant_id, item_id, loc, qty, cost, value, doc_id, type, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'm-sar-2', tSar, 'it-sar-1', 'wh:main', -2.5, 30.25, -75.63, 'd-sar-sale', 'sale', '2026-12-02', now,
  );
  db.prepare('INSERT INTO journals (id, tenant_id, doc_id, doc_kind, doc_code, date, memo, lines_json, debit, credit, posted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'j-sar-sale', tSar, 'd-sar-sale', 'sale', 'INV-001', '2026-12-02', 'بيع',
    JSON.stringify([
      { acc: `${tSar}-1000`, debit: 18.38, credit: 0 },
      { acc: `${tSar}-1100`, debit: 100, credit: 0, partyId: 'c-sar-1' },
      { acc: `${tSar}-4000`, debit: 0, credit: 102.94 },
      { acc: `${tSar}-2100`, debit: 0, credit: 15.44 },
      { acc: `${tSar}-5000`, debit: 75.63, credit: 0 },
      { acc: `${tSar}-1200`, debit: 0, credit: 75.63 },
    ]),
    194.01, 194.01, now,
  );
  // Supplementary tables for SAR
  db.prepare('INSERT INTO approvals VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'app-1', tSar, 'sale', JSON.stringify({ kind: 'sale', amount: 25.5, paid: 10.25, lines: [{ itemId: 'it-sar-1', qty: 1, price: 25.5, discount: 0 }] }),
    'موافقة', 25.5, 'u-1', 'أحمد', 'pending', now,
  );
  db.prepare('INSERT INTO employees VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('emp-1', tSar, 'سالم', 'محاسب', 4500.5, 500.25, 1, now);
  db.prepare('INSERT INTO installments VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    'ins-1', tSar, 'd-sar-sale', 'c-sar-1', 118.38, 18.38, JSON.stringify([{ id: 's1', amount: 50, paid: 0, status: 'pending' }]), now,
  );
  db.prepare('INSERT INTO assets VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('as-1', tSar, 'سيارة', 60000.5, 5, 1200.25, 'active', now);
  db.prepare('INSERT INTO shifts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run('sh-1', tSar, 'SH-1', 100.5, 250.5, 250, -0.5, 'closed', now);
  db.prepare('INSERT INTO rules VALUES (?, ?, ?, ?, ?, ?)').run('r-1', tSar, 'low_stock', 'inapp', 5, 1);
  db.prepare('INSERT INTO rules VALUES (?, ?, ?, ?, ?, ?)').run('r-2', tSar, 'overdue_debt', 'inapp', 1500.5, 1);
  db.prepare('INSERT INTO scanned_docs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'sc-1', tSar, 'سكان', 'purchase', '2026-12-01', 100.5, 15.08, 115.58, 'SAR',
    JSON.stringify({ subtotal: 100.5, taxAmount: 15.08, total: 115.58, itemsSummary: [{ name: 'أ', qty: 2, price: 50.25 }] }), now,
  );
  db.prepare('INSERT INTO sales_targets VALUES (?, ?, ?, ?, ?, ?)').run('tg-mon', tSar, 'sales_amount', 25000.75, 2.5, now);
  db.prepare('INSERT INTO sales_targets VALUES (?, ?, ?, ?, ?, ?)').run('tg-qty', tSar, 'item_qty', 500, 1.5, now);
  db.prepare('INSERT INTO target_revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run('tr-1', tSar, 'tg-mon', 20000.5, 25000.75, 2.5, 2.5, 'تعديل', 'u1', now);
  db.prepare('INSERT INTO target_revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run('tr-2', tSar, 'tg-qty', 400, 500, 1.5, 1.5, 'تعديل', 'u1', now);
  db.prepare('INSERT INTO commission_tiers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run('ct-1', tSar, 'ذهبي', 100, 200, 5, 250.5, 1, 1);
  db.prepare('INSERT INTO recurring_templates VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'rt-1', tSar, 'إيجار', 'expense', 2500.5, JSON.stringify([{ itemId: 'it-sar-1', qty: 2, price: 45.75, discount: 1.5 }]), now,
  );
  db.prepare('INSERT INTO daily_closes VALUES (?, ?, ?, ?, ?, ?, ?)').run('dc-1', tSar, '2026-12-01', 350.25, 350.5, -0.25, now);
  db.prepare('INSERT INTO custody_settlements VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'cs-1', tSar, 'rep-1', 100, 200.5, 150, 20.25, 130.25, 130.25, 0, 500, 250, 100, 50, 600, 600, 0, now,
  );
  db.prepare('INSERT INTO bank_reconciliations VALUES (?, ?, ?, ?, ?, ?)').run('br-1', tSar, 1200.75, 1200.5, 0.25, now);
  db.prepare('INSERT INTO cost_history VALUES (?, ?, ?, ?, ?, ?)').run('ch-1', tSar, 'it-sar-1', 29.5, 30.25, now);
  db.prepare('INSERT INTO price_batches VALUES (?, ?, ?, ?, ?, ?)').run(
    'pb-1', tSar, 'amount', 5.5, JSON.stringify([{ itemId: 'it-sar-1', oldValue: 40.25, newValue: 45.75 }]), now,
  );
  db.prepare('INSERT INTO price_batches VALUES (?, ?, ?, ?, ?, ?)').run(
    'pb-2', tSar, 'percent', 10, JSON.stringify([{ itemId: 'it-sar-1', oldValue: 40, newValue: 44 }]), now,
  );

  // --- Tenant 2: KWD (3 decimals) ---
  const tKwd = 't-kwd';
  db.prepare('INSERT INTO tenants (id, name, settings_json, created_at) VALUES (?, ?, ?, ?)').run(
    tKwd,
    'منشأة اختبار دينار',
    JSON.stringify({ currency: 'KWD', defaultCreditLimit: 1200.375, monthlyGoal: 15000.125, valuationMethod: 'fifo' }),
    now,
  );
  seedAccounts(tKwd);
  db.prepare('INSERT INTO parties (id, tenant_id, type, name, credit_limit, opening, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'c-kwd-1', tKwd, 'customer', 'عميل كويتي', 500.25, 0, now,
  );
  db.prepare('INSERT INTO items (id, tenant_id, name, unit_factor, price, cost, min_stock, tax_rate, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'it-kwd-1', tKwd, 'صنف كويتي', 1, 12.345, 8.125, 2, 0, now,
  );
  db.prepare(
    'INSERT INTO docs (id, tenant_id, kind, code, date, party_id, currency, exchange_rate, tax_rate, sub_total, tax_amount, total, base_total, paid, remaining, cogs, discount_type, discount_value, discount_amount, lines_json, status, journal_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    'd-kwd-pur', tKwd, 'purchase', 'PUR-001', '2026-12-01', null, 'KWD', 1, 0, 81.25, 0, 81.25, 81.25, 81.25, 0, 0, 'amount', 0, 0,
    JSON.stringify([{ itemId: 'it-kwd-1', qty: 10, unitFactor: 1, price: 8.125, discount: 0 }]),
    'posted', 'j-kwd-pur', now,
  );
  db.prepare('INSERT INTO moves (id, tenant_id, item_id, loc, qty, cost, value, doc_id, type, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'm-kwd-1', tKwd, 'it-kwd-1', 'wh:main', 10, 8.125, 81.25, 'd-kwd-pur', 'purchase', '2026-12-01', now,
  );
  db.prepare('INSERT INTO journals (id, tenant_id, doc_id, doc_kind, doc_code, date, memo, lines_json, debit, credit, posted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'j-kwd-pur', tKwd, 'd-kwd-pur', 'purchase', 'PUR-001', '2026-12-01', 'شراء دينار',
    JSON.stringify([
      { acc: `${tKwd}-1200`, debit: 81.25, credit: 0 },
      { acc: `${tKwd}-1000`, debit: 0, credit: 81.25 },
    ]),
    81.25, 81.25, now,
  );
  // Sale 3 qty * 12.345 KWD = 37.035 KWD, COGS = 3 * 8.125 = 24.375 KWD
  db.prepare(
    'INSERT INTO docs (id, tenant_id, kind, code, date, party_id, currency, exchange_rate, tax_rate, sub_total, tax_amount, total, base_total, paid, remaining, cogs, discount_type, discount_value, discount_amount, lines_json, status, journal_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    'd-kwd-sale', tKwd, 'sale', 'INV-001', '2026-12-02', 'c-kwd-1', 'KWD', 1, 0, 37.035, 0, 37.035, 37.035, 0, 37.035, 24.375, 'amount', 0, 0,
    JSON.stringify([{ itemId: 'it-kwd-1', qty: 3, unitFactor: 1, price: 12.345, discount: 0, cost: 8.125 }]),
    'posted', 'j-kwd-sale', now,
  );
  db.prepare('INSERT INTO moves (id, tenant_id, item_id, loc, qty, cost, value, doc_id, type, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'm-kwd-2', tKwd, 'it-kwd-1', 'wh:main', -3, 8.125, -24.375, 'd-kwd-sale', 'sale', '2026-12-02', now,
  );
  db.prepare('INSERT INTO journals (id, tenant_id, doc_id, doc_kind, doc_code, date, memo, lines_json, debit, credit, posted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'j-kwd-sale', tKwd, 'd-kwd-sale', 'sale', 'INV-001', '2026-12-02', 'بيع دينار',
    JSON.stringify([
      { acc: `${tKwd}-1100`, debit: 37.035, credit: 0, partyId: 'c-kwd-1' },
      { acc: `${tKwd}-4000`, debit: 0, credit: 37.035 },
      { acc: `${tKwd}-5000`, debit: 24.375, credit: 0 },
      { acc: `${tKwd}-1200`, debit: 0, credit: 24.375 },
    ]),
    61.41, 61.41, now,
  );
}

async function run(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvex-stage2-mig-'));
  try {
    // Part A: Backup & Restore proof on a populated multi-currency DB (SAR + KWD)
    const legacyPath = path.join(tmpDir, 'legacy.db');
    const backupPath = path.join(tmpDir, 'backup.db');
    const restoredPath = path.join(tmpDir, 'restored.db');
    const copyMigPath = path.join(tmpDir, 'migrated-copy.db');

    const legacyDb = new Database(legacyPath);
    createLegacySchemaOnDb(legacyDb);
    seedMultiCurrencyLegacyData(legacyDb);

    // Step 1: Backup & Restore exact match proof
    await backupSqliteDb(legacyDb, backupPath);
    await restoreSqliteBackup(backupPath, restoredPath);
    const restoredDb = new Database(restoredPath, { readonly: true });
    const matchRes = verifySqliteBackupMatch(legacyDb, restoredDb);
    assert.equal(matchRes.ok, true, `Backup restore mismatch: ${matchRes.mismatchDetail}`);
    assert.equal(matchRes.integrityCheck, 'ok');
    assert.equal(matchRes.foreignKeyViolations, 0);
    console.log(`[PASS] Step 1 Backup & Restore match verified (${matchRes.tablesChecked} tables, ${matchRes.rowsChecked} rows)`);

    // Step 2: Copy-first migration
    const beforeSnaps = captureVerificationSnapshots(legacyDb, 'major');
    await restoreSqliteBackup(backupPath, copyMigPath);
    const copyDb = new Database(copyMigPath);
    const migRes = migrateDbToMinorUnits(copyDb);
    assert.equal(migRes.skipped, false);
    assert.equal(migRes.tenantsProcessed, 2);

    // Step 3: Compare before vs after
    const cmp = compareBeforeAfterMinorMigration(beforeSnaps, copyDb);
    assert.equal(cmp.ok, true, `Pre/post migration diffs found:\n${cmp.diffs.join('\n')}`);
    assert.equal(cmp.tenantsCompared, 2);

    // Verify exact minor integer representations for SAR (2 decimals) & KWD (3 decimals)
    const sarDoc = copyDb.prepare("SELECT sub_total, tax_amount, total, discount_type, discount_value, discount_amount FROM docs WHERE id = 'd-sar-sale'").get() as Record<string, unknown>;
    assert.equal(sarDoc.sub_total, 10294);
    assert.equal(sarDoc.tax_amount, 1544);
    assert.equal(sarDoc.total, 11838);
    assert.equal(sarDoc.discount_type, 'percent');
    assert.equal(sarDoc.discount_value, 10, 'Percent discount must NOT be scaled');
    assert.equal(sarDoc.discount_amount, 1144);

    const kwdItem = copyDb.prepare("SELECT price, cost, min_stock FROM items WHERE id = 'it-kwd-1'").get() as Record<string, unknown>;
    assert.equal(kwdItem.price, 12345, 'KWD 12.345 -> 12345 fils (3 decimals)');
    assert.equal(kwdItem.cost, 8125, 'KWD 8.125 -> 8125 fils (3 decimals)');
    assert.equal(kwdItem.min_stock, 2, 'min_stock must NOT be scaled');

    const kwdDoc = copyDb.prepare("SELECT total, cogs FROM docs WHERE id = 'd-kwd-sale'").get() as Record<string, unknown>;
    assert.equal(kwdDoc.total, 37035);
    assert.equal(kwdDoc.cogs, 24375);

    const sarItem = copyDb.prepare("SELECT unit_factor, min_stock, tax_rate FROM items WHERE id = 'it-sar-1'").get() as Record<string, unknown>;
    assert.equal(sarItem.unit_factor, 1.5);
    assert.equal(sarItem.min_stock, 3.5);
    assert.equal(sarItem.tax_rate, 15);

    const qtyTarget = copyDb.prepare("SELECT target_value FROM sales_targets WHERE id = 'tg-qty'").get() as { target_value: number };
    assert.equal(qtyTarget.target_value, 500, 'Non-monetary target_value (item_qty) must NOT be scaled');
    const monTarget = copyDb.prepare("SELECT target_value FROM sales_targets WHERE id = 'tg-mon'").get() as { target_value: number };
    assert.equal(monTarget.target_value, 2500075, 'Monetary target_value (sales_amount) scaled to minor units');

    const qtyRule = copyDb.prepare("SELECT threshold FROM rules WHERE id = 'r-1'").get() as { threshold: number };
    assert.equal(qtyRule.threshold, 5, 'low_stock rule threshold must NOT be scaled');
    const debtRule = copyDb.prepare("SELECT threshold FROM rules WHERE id = 'r-2'").get() as { threshold: number };
    assert.equal(debtRule.threshold, 150050, 'overdue_debt rule threshold scaled to minor units');

    const pctBatch = copyDb.prepare("SELECT amount, items_json FROM price_batches WHERE id = 'pb-2'").get() as { amount: number; items_json: string };
    assert.equal(pctBatch.amount, 10, 'Percent batch amount untouched');
    const pctItems = JSON.parse(pctBatch.items_json) as Array<{ oldValue: number; newValue: number }>;
    assert.equal(pctItems[0].oldValue, 4000);
    assert.equal(pctItems[0].newValue, 4400);

    const kwdTenantSettings = JSON.parse(
      (copyDb.prepare("SELECT settings_json FROM tenants WHERE id = 't-kwd'").get() as { settings_json: string }).settings_json,
    ) as Record<string, unknown>;
    assert.equal(kwdTenantSettings.valuationMethod, 'weighted_avg', 'Legacy fifo normalized to weighted_avg');
    assert.equal(kwdTenantSettings.defaultCreditLimit, 1200375);
    assert.equal(kwdTenantSettings.moneyUnit, 'minor');

    // Idempotency check
    const migRes2 = migrateDbToMinorUnits(copyDb);
    assert.equal(migRes2.skipped, true, 'Second run of migration must skip cleanly');

    console.log('[PASS] Steps 2 & 3 Copy-first minor-unit migration & zero-discrepancy comparison gate passed:');
    console.log(JSON.stringify(cmp.details, null, 2));

    restoredDb.close();
    copyDb.close();
    legacyDb.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
