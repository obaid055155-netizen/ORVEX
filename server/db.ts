import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CORE_ROLE_KEYS,
  CURRENCIES,
  DEFAULT_ROLE_PERMS,
  INDEPENDENT_SALES_PERMS,
  LEGACY_ROLE_MIGRATION_PRESETS,
  LEGACY_ROLE_TO_CORE_MAP,
  STANDARD_ACCOUNTS,
  inferCoreRoleFromPerms,
} from '../src/shared/catalog.js';
import type { AnyRoleKey, LegacyRoleKey, PermissionAction, PermissionMap, RoleKey, TenantSettings } from '../src/shared/types.js';
import { fromMinor, toMinor } from './money.js';
import { migrateDbToMinorUnits } from './moneyMigration.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = process.env.ORVEX_DB_PATH ? path.resolve(process.env.ORVEX_DB_PATH) : path.join(DATA_DIR, 'orvex.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function uid(): string {
  return crypto.randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayIso(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
}

export function r2(n: number | string | null | undefined): number {
  const num = Number(n ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'company',
      settings_json TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      role_key TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      perms_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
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
      must_change_password INTEGER NOT NULL DEFAULT 0,
      two_factor_secret TEXT DEFAULT '',
      two_factor_enabled INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(lower(email));

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      city TEXT DEFAULT '',
      address TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      branch_id TEXT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'main',
      rep_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      code TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      type TEXT NOT NULL,
      UNIQUE(tenant_id, code)
    );

    CREATE TABLE IF NOT EXISTS exchange_rates (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      currency TEXT NOT NULL,
      rate_to_base REAL NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, currency)
    );

    CREATE TABLE IF NOT EXISTS cost_centers (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS parties (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      type TEXT NOT NULL,
      code TEXT DEFAULT '',
      entity_kind TEXT DEFAULT 'external',
      name TEXT NOT NULL,
      shop_name TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      alt_phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      address TEXT DEFAULT '',
      city TEXT DEFAULT '',
      lat REAL,
      lng REAL,
      credit_limit REAL NOT NULL DEFAULT 0,
      group_name TEXT DEFAULT '',
      opening REAL NOT NULL DEFAULT 0,
      branch_id TEXT,
      rep_id TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS units (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      factor REAL NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      sku TEXT DEFAULT '',
      barcode TEXT DEFAULT '',
      category_id TEXT DEFAULT '',
      unit_id TEXT DEFAULT '',
      unit_name TEXT DEFAULT 'حبة',
      unit_factor REAL NOT NULL DEFAULT 1,
      is_service INTEGER NOT NULL DEFAULT 0,
      price REAL NOT NULL DEFAULT 0,
      cost REAL NOT NULL DEFAULT 0,
      min_stock REAL NOT NULL DEFAULT 5,
      expiry_date TEXT DEFAULT '',
      tax_kind TEXT DEFAULT 'standard',
      tax_rate REAL NOT NULL DEFAULT 15,
      pack_name TEXT DEFAULT '',
      image_data TEXT DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS docs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      code TEXT NOT NULL,
      date TEXT NOT NULL,
      due_date TEXT DEFAULT '',
      party_id TEXT,
      rep_id TEXT,
      branch_id TEXT,
      warehouse_id TEXT,
      cost_center_id TEXT,
      orig_doc_id TEXT,
      shift_id TEXT,
      account_id TEXT,
      to_account_id TEXT,
      custody_cash INTEGER NOT NULL DEFAULT 0,
      pay_method TEXT DEFAULT 'cash',
      currency TEXT NOT NULL DEFAULT 'SAR',
      exchange_rate REAL NOT NULL DEFAULT 1,
      tax_mode TEXT DEFAULT 'exclusive',
      tax_rate REAL NOT NULL DEFAULT 15,
      tax_kind TEXT DEFAULT 'standard',
      sub_total REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      base_total REAL NOT NULL DEFAULT 0,
      paid REAL NOT NULL DEFAULT 0,
      remaining REAL NOT NULL DEFAULT 0,
      cogs REAL NOT NULL DEFAULT 0,
      source TEXT,
      expense_item TEXT,
      reason TEXT,
      memo TEXT,
      lines_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'draft',
      journal_id TEXT,
      created_by TEXT,
      approved_by TEXT,
      void_reason TEXT,
      created_at TEXT NOT NULL,
      posted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_docs_tenant_date ON docs(tenant_id, date);

    CREATE TABLE IF NOT EXISTS moves (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      loc TEXT NOT NULL,
      qty REAL NOT NULL,
      cost REAL NOT NULL,
      value REAL NOT NULL,
      doc_id TEXT NOT NULL,
      type TEXT NOT NULL,
      date TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_moves_tenant_item ON moves(tenant_id, item_id);

    CREATE TABLE IF NOT EXISTS journals (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      doc_id TEXT NOT NULL,
      doc_kind TEXT NOT NULL,
      doc_code TEXT NOT NULL,
      date TEXT NOT NULL,
      memo TEXT,
      cost_center_id TEXT,
      lines_json TEXT NOT NULL,
      debit REAL NOT NULL,
      credit REAL NOT NULL,
      reversal_of TEXT,
      posted_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_journals_tenant_date ON journals(tenant_id, date);

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      doc_payload_json TEXT NOT NULL,
      summary TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      requested_by TEXT NOT NULL,
      requested_by_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      reviewed_by TEXT,
      review_reason TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS closed_periods (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      period TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'closed',
      closed_by TEXT,
      reason TEXT,
      closed_at TEXT NOT NULL,
      UNIQUE(tenant_id, period)
    );

    CREATE TABLE IF NOT EXISTS audit (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT,
      reason TEXT,
      user_id TEXT,
      user_name TEXT,
      at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      job TEXT DEFAULT '',
      branch_id TEXT,
      user_id TEXT,
      salary REAL NOT NULL DEFAULT 0,
      allowance REAL NOT NULL DEFAULT 0,
      phone TEXT DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      date TEXT NOT NULL,
      check_in TEXT,
      check_out TEXT,
      status TEXT NOT NULL DEFAULT 'present'
    );

    CREATE TABLE IF NOT EXISTS visits (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      party_id TEXT NOT NULL,
      rep_id TEXT,
      date TEXT NOT NULL,
      time TEXT DEFAULT '09:00',
      status TEXT NOT NULL DEFAULT 'planned',
      result TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      title TEXT NOT NULL,
      date TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      rep_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS installments (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      doc_id TEXT NOT NULL,
      party_id TEXT NOT NULL,
      total_amount REAL NOT NULL,
      down_payment REAL NOT NULL DEFAULT 0,
      schedule_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT DEFAULT 'معدات',
      cost REAL NOT NULL DEFAULT 0,
      life_years REAL NOT NULL DEFAULT 5,
      method TEXT NOT NULL DEFAULT 'straight',
      accum REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shifts (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      code TEXT NOT NULL,
      user_id TEXT,
      branch_id TEXT,
      opening REAL NOT NULL DEFAULT 0,
      expected REAL NOT NULL DEFAULT 0,
      actual REAL NOT NULL DEFAULT 0,
      diff REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open',
      opened_at TEXT NOT NULL,
      closed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS apikeys (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL,
      scopes TEXT DEFAULT 'read',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rules (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'inapp',
      threshold REAL NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      screen TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0,
      at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scanned_docs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT 'main',
      created_by TEXT NOT NULL,
      created_by_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'archive',
      doc_id TEXT,
      doc_code TEXT,
      vendor_or_party TEXT NOT NULL DEFAULT '',
      invoice_number TEXT NOT NULL DEFAULT '',
      doc_date TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'SAR',
      mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
      file_base64 TEXT NOT NULL,
      extracted_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_scanned_docs_tenant ON scanned_docs(tenant_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_scanned_docs_cat ON scanned_docs(tenant_id, category);

    CREATE TABLE IF NOT EXISTS kv (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      val_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      op_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sales_targets (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      scope_type TEXT NOT NULL DEFAULT 'rep',
      rep_id TEXT,
      branch_id TEXT,
      period_type TEXT NOT NULL DEFAULT 'monthly',
      metric_type TEXT NOT NULL DEFAULT 'sales_amount',
      period_key TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      target_value REAL NOT NULL DEFAULT 0,
      commission_rate REAL NOT NULL DEFAULT 2.5,
      return_policy TEXT NOT NULL DEFAULT 'net_ex_tax',
      status TEXT NOT NULL DEFAULT 'active',
      notes TEXT DEFAULT '',
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_targets_tenant_period ON sales_targets(tenant_id, period_type, start_date);

    CREATE TABLE IF NOT EXISTS target_revisions (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      old_value REAL NOT NULL,
      new_value REAL NOT NULL,
      old_commission_rate REAL NOT NULL,
      new_commission_rate REAL NOT NULL,
      reason TEXT NOT NULL,
      changed_by TEXT NOT NULL,
      changed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS commission_tiers (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      min_pct REAL NOT NULL,
      max_pct REAL NOT NULL,
      rate_pct REAL NOT NULL,
      bonus_fixed REAL NOT NULL DEFAULT 0,
      bonus_rate_pct REAL NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS leaves (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'annual',
      approved INTEGER NOT NULL DEFAULT 1,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dashboard_role_layouts (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      role_key TEXT NOT NULL,
      hidden_sections_json TEXT NOT NULL DEFAULT '[]',
      section_order_json TEXT NOT NULL DEFAULT '[]',
      updated_by TEXT DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(tenant_id, role_key)
    );

    CREATE TABLE IF NOT EXISTS version_snapshots (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      label TEXT NOT NULL,
      version_tag TEXT NOT NULL DEFAULT 'v3.5',
      notes TEXT DEFAULT '',
      stats_json TEXT NOT NULL DEFAULT '{}',
      snapshot_json TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recurring_templates (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      title TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'expense',
      frequency TEXT NOT NULL DEFAULT 'monthly',
      interval_days INTEGER NOT NULL DEFAULT 30,
      next_run_date TEXT NOT NULL,
      end_date TEXT DEFAULT '',
      last_run_date TEXT DEFAULT '',
      last_doc_id TEXT DEFAULT '',
      auto_post INTEGER NOT NULL DEFAULT 1,
      branch_id TEXT,
      party_id TEXT,
      rep_id TEXT,
      pay_method TEXT NOT NULL DEFAULT 'cash',
      source TEXT DEFAULT 'cash',
      expense_item TEXT DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      lines_json TEXT NOT NULL DEFAULT '[]',
      memo TEXT DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      run_count INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_recurring_tenant_next ON recurring_templates(tenant_id, active, next_run_date);
  `);

  runMigrations();
}

export function ensureColumn(table: string, col: string, def: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  }
}

export function runMigrations(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const applied = new Set<number>(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map((r) => r.version),
  );

  const migrations: Array<{ version: number; name: string; run: () => void }> = [
    {
      version: 1,
      name: 'add_branch_and_warehouse_columns',
      run: () => {
        ensureColumn('parties', 'branch_id', 'TEXT');
        ensureColumn('docs', 'warehouse_id', 'TEXT');
        ensureColumn('shifts', 'branch_id', 'TEXT');
      },
    },
    {
      version: 2,
      name: 'create_daily_closes_table',
      run: () => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS daily_closes (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            branch_id TEXT,
            rep_id TEXT,
            date TEXT NOT NULL,
            cash_actual REAL NOT NULL DEFAULT 0,
            cash_expected REAL NOT NULL DEFAULT 0,
            cash_variance REAL NOT NULL DEFAULT 0,
            goods_variance_count INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'open',
            opened_by TEXT,
            closed_by TEXT,
            approved_by TEXT,
            notes TEXT DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_daily_closes_tenant_date ON daily_closes(tenant_id, date);
        `);
      },
    },
    {
      version: 3,
      name: 'create_custody_settlements_table',
      run: () => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS custody_settlements (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            rep_id TEXT NOT NULL,
            branch_id TEXT,
            period_start TEXT NOT NULL,
            period_end TEXT NOT NULL,
            opening_cash REAL NOT NULL DEFAULT 0,
            cash_collected REAL NOT NULL DEFAULT 0,
            cash_delivered REAL NOT NULL DEFAULT 0,
            cash_expenses REAL NOT NULL DEFAULT 0,
            cash_expected REAL NOT NULL DEFAULT 0,
            cash_actual REAL NOT NULL DEFAULT 0,
            cash_variance REAL NOT NULL DEFAULT 0,
            opening_goods_val REAL NOT NULL DEFAULT 0,
            goods_loaded_val REAL NOT NULL DEFAULT 0,
            goods_sold_cost REAL NOT NULL DEFAULT 0,
            goods_returned_val REAL NOT NULL DEFAULT 0,
            goods_expected_val REAL NOT NULL DEFAULT 0,
            goods_actual_val REAL NOT NULL DEFAULT 0,
            goods_variance_val REAL NOT NULL DEFAULT 0,
            variance_reason TEXT DEFAULT '',
            status TEXT NOT NULL DEFAULT 'draft',
            approval_id TEXT,
            settled_by TEXT NOT NULL,
            created_at TEXT NOT NULL,
            settled_at TEXT
          );
          CREATE INDEX IF NOT EXISTS idx_custody_settlements_rep ON custody_settlements(tenant_id, rep_id);
        `);
      },
    },
    {
      version: 4,
      name: 'create_bank_reconciliations_table',
      run: () => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS bank_reconciliations (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            bank_account_code TEXT NOT NULL,
            statement_date TEXT NOT NULL,
            statement_balance REAL NOT NULL DEFAULT 0,
            book_balance REAL NOT NULL DEFAULT 0,
            difference REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'draft',
            reconciler_id TEXT,
            matched_entry_ids TEXT NOT NULL DEFAULT '[]',
            notes TEXT DEFAULT '',
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_bank_reconciliations_tenant ON bank_reconciliations(tenant_id, statement_date);
        `);
      },
    },
    {
      version: 5,
      name: 'create_password_resets_table',
      run: () => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS password_resets (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL,
            code_hash TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            used INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_password_resets_email ON password_resets(email);
        `);
      },
    },
    {
      version: 6,
      name: 'create_cost_history_table',
      run: () => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS cost_history (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            item_id TEXT NOT NULL,
            previous_cost REAL NOT NULL,
            new_cost REAL NOT NULL,
            method TEXT NOT NULL DEFAULT 'weighted_avg',
            doc_id TEXT,
            reason TEXT DEFAULT '',
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_cost_history_item ON cost_history(tenant_id, item_id);
        `);
      },
    },
    {
      version: 7,
      name: 'add_docs_lifecycle_columns',
      run: () => {
        ensureColumn('docs', 'order_status', "TEXT DEFAULT 'pending'");
        ensureColumn('docs', 'quote_status', "TEXT DEFAULT 'open'");
        ensureColumn('docs', 'expires_at', 'INTEGER');
      },
    },
    {
      version: 8,
      name: 'consolidate_to_six_core_roles_and_user_perms',
      run: () => {
        migrateLegacyRolesInDb();
      },
    },
    {
      version: 9,
      name: 'add_user_warehouse_and_login_columns',
      run: () => {
        ensureColumn('users', 'allowed_warehouses_json', 'TEXT');
        ensureColumn('users', 'last_login_at', 'TEXT');
      },
    },
    {
      version: 10,
      name: 'add_party_code_item_expiry_doc_due_date',
      run: () => {
        ensureColumn('parties', 'code', "TEXT DEFAULT ''");
        ensureColumn('items', 'expiry_date', "TEXT DEFAULT ''");
        ensureColumn('docs', 'due_date', "TEXT DEFAULT ''");
        const tenants = db.prepare('SELECT id, settings_json FROM tenants').all() as Array<{ id: string; settings_json: string }>;
        for (const t of tenants) {
          let custPref = 'CUS';
          let supPref = 'SUP';
          try {
            const parsed = JSON.parse(t.settings_json || '{}') as Partial<TenantSettings>;
            if (parsed.customerCodePrefix) custPref = parsed.customerCodePrefix;
            if (parsed.supplierCodePrefix) supPref = parsed.supplierCodePrefix;
          } catch {
            // ignore
          }
          const rows = db
            .prepare("SELECT id, type, code FROM parties WHERE tenant_id = ? ORDER BY created_at ASC, id ASC")
            .all(t.id) as Array<{ id: string; type: string; code: string | null }>;
          let cSeq = 0;
          let sSeq = 0;
          for (const r of rows) {
            if (r.code && r.code.trim()) continue;
            if (r.type === 'supplier') {
              sSeq += 1;
              db.prepare('UPDATE parties SET code = ? WHERE id = ?').run(`${supPref}-${String(sSeq).padStart(4, '0')}`, r.id);
            } else {
              cSeq += 1;
              db.prepare('UPDATE parties SET code = ? WHERE id = ?').run(`${custPref}-${String(cSeq).padStart(4, '0')}`, r.id);
            }
          }
          if (cSeq > 0) {
            db.prepare('INSERT OR REPLACE INTO kv (id, tenant_id, val_json) VALUES (?, ?, ?)').run(
              `party_seq:${t.id}:${custPref}`,
              t.id,
              JSON.stringify({ n: cSeq }),
            );
          }
          if (sSeq > 0) {
            db.prepare('INSERT OR REPLACE INTO kv (id, tenant_id, val_json) VALUES (?, ?, ?)').run(
              `party_seq:${t.id}:${supPref}`,
              t.id,
              JSON.stringify({ n: sSeq }),
            );
          }
        }
      },
    },
    {
      version: 11,
      name: 'create_recurring_templates_table',
      run: () => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS recurring_templates (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            title TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT 'expense',
            frequency TEXT NOT NULL DEFAULT 'monthly',
            interval_days INTEGER NOT NULL DEFAULT 30,
            next_run_date TEXT NOT NULL,
            end_date TEXT DEFAULT '',
            last_run_date TEXT DEFAULT '',
            last_doc_id TEXT DEFAULT '',
            auto_post INTEGER NOT NULL DEFAULT 1,
            branch_id TEXT,
            party_id TEXT,
            rep_id TEXT,
            pay_method TEXT NOT NULL DEFAULT 'cash',
            source TEXT DEFAULT 'cash',
            expense_item TEXT DEFAULT '',
            amount REAL NOT NULL DEFAULT 0,
            lines_json TEXT NOT NULL DEFAULT '[]',
            memo TEXT DEFAULT '',
            active INTEGER NOT NULL DEFAULT 1,
            run_count INTEGER NOT NULL DEFAULT 0,
            created_by TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_recurring_tenant_next ON recurring_templates(tenant_id, active, next_run_date);
        `);
      },
    },
    {
      version: 12,
      name: 'add_party_rep_id',
      run: () => {
        ensureColumn('parties', 'rep_id', 'TEXT');
      },
    },
    {
      version: 13,
      name: 'add_docs_supplier_invoice_no',
      run: () => {
        ensureColumn('docs', 'supplier_invoice_no', "TEXT DEFAULT ''");
      },
    },
    {
      version: 14,
      name: 'add_docs_invoice_discount',
      run: () => {
        ensureColumn('docs', 'discount_type', "TEXT DEFAULT 'amount'");
        ensureColumn('docs', 'discount_value', 'REAL DEFAULT 0');
        ensureColumn('docs', 'discount_amount', 'REAL DEFAULT 0');
      },
    },
    {
      version: 15,
      name: 'create_assistant_quota_and_audit_tables',
      run: () => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS assistant_quota_usage (
            tenant_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            month_key TEXT NOT NULL,
            used_count INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (tenant_id, user_id, month_key)
          );
          CREATE INDEX IF NOT EXISTS idx_assistant_quota_month ON assistant_quota_usage(tenant_id, month_key);

          CREATE TABLE IF NOT EXISTS assistant_audit_logs (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            branch_id TEXT,
            user_id TEXT NOT NULL,
            user_name TEXT NOT NULL DEFAULT '',
            role_key TEXT NOT NULL DEFAULT '',
            request_id TEXT,
            action_type TEXT NOT NULL,
            status TEXT NOT NULL,
            http_status INTEGER NOT NULL DEFAULT 200,
            duration_ms INTEGER NOT NULL DEFAULT 0,
            month_key TEXT NOT NULL,
            error_code TEXT DEFAULT '',
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_assistant_audit_tenant_at ON assistant_audit_logs(tenant_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_assistant_audit_tenant_branch ON assistant_audit_logs(tenant_id, branch_id, created_at DESC);
          CREATE UNIQUE INDEX IF NOT EXISTS idx_assistant_audit_req_uniq
            ON assistant_audit_logs(tenant_id, user_id, request_id)
            WHERE request_id IS NOT NULL AND request_id != '';
        `);
      },
    },
    {
      version: 16,
      name: 'add_users_must_change_password',
      run: () => {
        ensureColumn('users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
      },
    },
    {
      version: 17,
      name: 'add_inventory_item_fields_and_price_batches',
      run: () => {
        ensureColumn('items', 'tax_kind', "TEXT DEFAULT 'standard'");
        ensureColumn('items', 'tax_rate', 'REAL NOT NULL DEFAULT 15');
        ensureColumn('items', 'pack_name', "TEXT DEFAULT ''");
        ensureColumn('items', 'image_data', "TEXT DEFAULT ''");
        db.exec(`
          CREATE TABLE IF NOT EXISTS price_batches (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            mode TEXT NOT NULL,
            direction TEXT NOT NULL,
            target_field TEXT NOT NULL,
            amount REAL NOT NULL,
            category_id TEXT DEFAULT '',
            summary_json TEXT NOT NULL DEFAULT '{}',
            items_json TEXT NOT NULL DEFAULT '[]',
            reverted_at TEXT DEFAULT '',
            reverted_by TEXT DEFAULT '',
            created_by TEXT NOT NULL,
            created_by_name TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_price_batches_tenant ON price_batches(tenant_id, created_at DESC);
        `);
      },
    },
    {
      version: 18,
      name: 'add_users_job_title_and_description',
      run: () => {
        ensureColumn('users', 'job_title', "TEXT DEFAULT ''");
        ensureColumn('users', 'job_description', "TEXT DEFAULT ''");
        ensureColumn('users', 'job_preset', "TEXT DEFAULT ''");
      },
    },
    {
      version: 19,
      name: 'add_users_2fa_columns',
      run: () => {
        ensureColumn('users', 'two_factor_secret', "TEXT DEFAULT ''");
        ensureColumn('users', 'two_factor_enabled', 'INTEGER NOT NULL DEFAULT 0');
      },
    },
  ];

  for (const m of migrations) {
    if (!applied.has(m.version)) {
      const tx = db.transaction(() => {
        m.run();
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          m.version,
          m.name,
          Date.now(),
        );
      });
      tx();
    }
  }

  migrateDbToMinorUnits(db);
}

function sanitizeReadOnlyAuditorPerms(rawPerms: PermissionMap | null): PermissionMap {
  if (!rawPerms || typeof rawPerms !== 'object') {
    return LEGACY_ROLE_MIGRATION_PRESETS.auditor;
  }
  const clean: PermissionMap = {};
  for (const [sc, acts] of Object.entries(rawPerms)) {
    if (!/^ORV-\d{3}$/.test(sc) || !Array.isArray(acts)) continue;
    const allowedActs = acts.filter((a): a is PermissionAction => a === 'view' || a === 'export' || (sc === 'ORV-120' && a === 'edit'));
    if (allowedActs.length > 0) clean[sc] = Array.from(new Set(allowedActs));
  }
  if (!clean['ORV-007']) clean['ORV-007'] = ['view'];
  if (!clean['ORV-008']) clean['ORV-008'] = ['view'];
  return clean;
}

export function migrateLegacyRolesInDb(targetDb: Database.Database = db): {
  migratedUsers: number;
  removedRoles: number;
} {
  const ensureColOnDb = (table: string, col: string, def: string) => {
    const cols = targetDb.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) {
      targetDb.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    }
  };
  ensureColOnDb('users', 'perms_json', 'TEXT');
  ensureColOnDb('users', 'is_independent', 'INTEGER NOT NULL DEFAULT 0');

  const coreSet = new Set<string>(CORE_ROLE_KEYS);
  const now = nowIso();

  const runTx = targetDb.transaction(() => {
    const tenants = targetDb.prepare('SELECT id FROM tenants').all() as Array<{ id: string }>;
    const insertCoreRole = targetDb.prepare(
      'INSERT OR IGNORE INTO roles (id, tenant_id, role_key, name_ar, name_en, perms_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const t of tenants) {
      for (const rk of CORE_ROLE_KEYS) {
        const def = DEFAULT_ROLE_PERMS[rk];
        insertCoreRole.run(`${t.id}:${rk}`, t.id, rk, def.nameAr, def.nameEn, JSON.stringify(def.perms), now);
      }
      // Enforce platform admin immutability during migration
      targetDb
        .prepare("UPDATE roles SET name_ar = ?, name_en = ?, perms_json = ? WHERE tenant_id = ? AND role_key = 'platform'")
        .run(
          DEFAULT_ROLE_PERMS.platform.nameAr,
          DEFAULT_ROLE_PERMS.platform.nameEn,
          JSON.stringify(DEFAULT_ROLE_PERMS.platform.perms),
          t.id,
        );
    }

    const users = targetDb
      .prepare('SELECT id, tenant_id, role_id, role_key, perms_json, is_independent FROM users')
      .all() as Array<{
      id: string;
      tenant_id: string;
      role_id: string;
      role_key: string;
      perms_json: string | null;
      is_independent: number;
    }>;

    let migratedUsers = 0;
    const updateUser = targetDb.prepare(
      'UPDATE users SET role_id = ?, role_key = ?, perms_json = ?, is_independent = ? WHERE id = ?',
    );

    for (const u of users) {
      const oldKey = (u.role_key || 'sales') as AnyRoleKey;
      const expectedCoreRoleId = `${u.tenant_id}:${oldKey}`;
      const isAlreadyCore = coreSet.has(oldKey) && u.role_id === expectedCoreRoleId;

      if (oldKey === 'platform') {
        updateUser.run(`${u.tenant_id}:platform`, 'platform', null, 0, u.id);
        continue;
      }

      if (isAlreadyCore) {
        continue;
      }

      const oldRoleRow = targetDb
        .prepare('SELECT perms_json FROM roles WHERE id = ? AND tenant_id = ?')
        .get(u.role_id, u.tenant_id) as { perms_json: string } | undefined;

      let parsedOldPerms: PermissionMap | null = null;
      if (oldRoleRow?.perms_json) {
        try {
          parsedOldPerms = JSON.parse(oldRoleRow.perms_json) as PermissionMap;
        } catch {
          parsedOldPerms = null;
        }
      }

      let nextKey: RoleKey;
      if (oldKey === 'custom') {
        nextKey = inferCoreRoleFromPerms(parsedOldPerms || {});
      } else if (!coreSet.has(oldKey)) {
        nextKey = LEGACY_ROLE_TO_CORE_MAP[oldKey as LegacyRoleKey] || 'sales';
      } else {
        nextKey = oldKey as RoleKey;
      }
      if (nextKey === 'platform') nextKey = 'owner';

      let nextPermsJson: string | null = u.perms_json;
      let nextIndependent = Number(u.is_independent || 0);

      if (!nextPermsJson) {
        if (oldKey === 'auditor') {
          nextPermsJson = JSON.stringify(sanitizeReadOnlyAuditorPerms(parsedOldPerms));
        } else if (oldKey === 'independent') {
          nextIndependent = 1;
          nextPermsJson = JSON.stringify(parsedOldPerms || INDEPENDENT_SALES_PERMS);
        } else if (oldKey === 'procurement') {
          nextPermsJson = JSON.stringify(parsedOldPerms || LEGACY_ROLE_MIGRATION_PRESETS.procurement);
        } else if (oldKey === 'branch_manager') {
          nextPermsJson = JSON.stringify(parsedOldPerms || LEGACY_ROLE_MIGRATION_PRESETS.branch_manager);
        } else if (oldKey === 'custom') {
          nextPermsJson = JSON.stringify(parsedOldPerms || DEFAULT_ROLE_PERMS[nextKey].perms);
        }
      } else if (oldKey === 'independent') {
        nextIndependent = 1;
      }

      updateUser.run(`${u.tenant_id}:${nextKey}`, nextKey, nextPermsJson, nextIndependent, u.id);
      migratedUsers += 1;
    }

    // Migrate dashboard_role_layouts referencing legacy role keys
    const legacyLayouts = targetDb
      .prepare("SELECT * FROM dashboard_role_layouts WHERE role_key NOT IN ('owner', 'supervisor', 'accountant', 'sales', 'stock', 'platform')")
      .all() as Array<{
      id: string;
      tenant_id: string;
      role_key: string;
      hidden_sections_json: string;
      section_order_json: string;
      updated_by: string;
      updated_at: string;
    }>;
    for (const l of legacyLayouts) {
      const mapped = LEGACY_ROLE_TO_CORE_MAP[l.role_key as LegacyRoleKey] || 'sales';
      targetDb
        .prepare(
          'INSERT OR IGNORE INTO dashboard_role_layouts (id, tenant_id, role_key, hidden_sections_json, section_order_json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(`${l.tenant_id}:${mapped}`, l.tenant_id, mapped, l.hidden_sections_json, l.section_order_json, l.updated_by, l.updated_at);
    }
    targetDb
      .prepare("DELETE FROM dashboard_role_layouts WHERE role_key NOT IN ('owner', 'supervisor', 'accountant', 'sales', 'stock', 'platform')")
      .run();

    const delRes = targetDb
      .prepare("DELETE FROM roles WHERE role_key NOT IN ('owner', 'supervisor', 'accountant', 'sales', 'stock', 'platform')")
      .run();

    return { migratedUsers, removedRoles: Number(delRes.changes || 0) };
  });

  return runTx();
}

export function defaultSettings(name: string, template: TenantSettings['activityTemplate'] = 'distribution'): TenantSettings {
  return {
    name,
    commercialName: name,
    activityDescription: '',
    phone: '',
    email: '',
    address: '',
    city: '',
    logoDataUrl: '',
    activityTemplate: template,
    country: 'SA',
    currency: 'SAR',
    tz: 'Asia/Riyadh',
    lang: 'ar',
    dateFormat: 'YYYY/MM/DD',
    timeFormat: '24h',
    decimalPrecision: 2,
    appLockTimeoutMin: 0,
    defaultBranchId: '',
    defaultWarehouseId: '',
    fiscalYearStart: '01-01',
    fiscalYearEnd: '12-31',
    defaultSalesAccountCode: '4000',
    defaultPurchaseAccountCode: '1200',
    defaultCashAccountCode: '1000',
    taxEnabled: true,
    taxRate: 15,
    taxMode: 'exclusive',
    taxNo: '',
    extraTaxEnabled: false,
    extraTaxName: 'رسوم إضافية',
    extraTaxRate: 0,
    paper: 'a4',
    footer: 'شكراً لتعاملكم معنا — ORVEX',
    voucherFooter: 'مستند معتمد من النظام المالي — ORVEX',
    printNotes: '',
    printShowTaxNo: true,
    printShowDiscount: true,
    printShowBarcode: true,
    printShowQr: true,
    allowAdvanceCredit: false,
    allowNegativeStock: false,
    creditLimitMode: 'block',
    maxDiscountPct: 100,
    defaultSalePayMethod: 'cash',
    defaultPurchasePayMethod: 'credit',
    requireOrderReceiving: false,
    autoUpdateCostOnPurchase: true,
    defaultMinStock: 5,
    trackExpiryDates: true,
    valuationMethod: 'weighted_avg',
    customerCodePrefix: 'CUS',
    supplierCodePrefix: 'SUP',
    defaultPaymentTermsDays: 30,
    defaultCreditLimit: 5000,
    requirePartyPhone: false,
    makerCheckerEnabled: true,
    operationMode: 'team',
    allowRepExpenseFromCustody: true,
    commissionPolicy: 'net',
    monthlyGoal: 50000,
    commissionRate: 2.5,
    workDays: [0, 1, 2, 3, 4, 6],
    holidays: [],
    targetPolicy: {
      includeTax: false,
      deductReturns: true,
      commissionOn: 'sales',
      overAchieveBonusPct: 1,
    },
    crNo: '',
    currencySubunit: 'هللة',
    stampDataUrl: '',
    logoSize: 'original',
    lockPriceOnSale: false,
    hidePriceOnSale: false,
    showCostOnSale: false,
    preventBelowCost: false,
    showDateOnSale: false,
    showInvoiceNoOnSale: true,
    autoFillPaidAmount: true,
    allowCreditTopUpFromInvoice: false,
    showStockInSearch: true,
    onlyInStockInSearch: false,
    fastSaleEnabled: false,
    adjustTotalAffectsQty: false,
    showProfitBeforeSave: true,
    openStockVouchers: false,
    autoUpdateSmallerUnitsBuy: true,
    autoUpdateSmallerUnitsSale: true,
    showItemImageOnSale: false,
    itemImageThumbSize: 32,
    productGridColumns: 3,
    showCurrencyConverterOnPay: false,
    allowDuplicateLines: false,
    warnLowStock: true,
    blockOutOfStock: false,
    expiryAlertMonths: 3,
    minStockAlertQty: 5,
    showHelpMessages: true,
    muteSounds: false,
    biometricLock: false,
    appPinLock: '',
    printerSettings: {
      connectionType: 'browser',
      printerName: 'الطابعة الافتراضية للنظام',
      printerIp: '',
      printerPort: 9100,
      paperWidth: '80',
      copies: 1,
      autoPrintAfterSave: false,
      cutPaper: true,
      openDrawer: false,
    },
    subscription: {
      plan: 'trial',
      limit: 40,
      status: 'active',
    },
  };
}

export function hydrateTenantSettingsFromDb(rawJson: string | null | undefined, fallbackName = 'ORVEX'): TenantSettings {
  const base = defaultSettings(fallbackName);
  if (!rawJson) return base;
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    return base;
  }
  const merged = { ...base, ...parsed } as TenantSettings & { moneyUnit?: string };
  const curr = (merged.currency || 'SAR').toUpperCase();
  if (parsed.moneyUnit === 'minor') {
    if (typeof parsed.defaultCreditLimit === 'number') {
      merged.defaultCreditLimit = fromMinor(parsed.defaultCreditLimit, curr);
    }
    if (typeof parsed.monthlyGoal === 'number') {
      merged.monthlyGoal = fromMinor(parsed.monthlyGoal, curr);
    }
  }
  merged.valuationMethod = 'weighted_avg';
  delete merged.moneyUnit;
  return merged;
}

export function dehydrateTenantSettingsForDb(settings: TenantSettings): string {
  const curr = (settings.currency || 'SAR').toUpperCase();
  const payload: Record<string, unknown> = {
    ...settings,
    valuationMethod: 'weighted_avg',
    defaultCreditLimit: toMinor(settings.defaultCreditLimit ?? 5000, curr),
    monthlyGoal: toMinor(settings.monthlyGoal ?? 50000, curr),
    moneyUnit: 'minor',
  };
  return JSON.stringify(payload);
}

export function getTenantCurrency(tenantId: string): string {
  const row = db.prepare('SELECT settings_json FROM tenants WHERE id = ?').get(tenantId) as { settings_json: string } | undefined;
  if (!row) return 'SAR';
  try {
    const parsed = JSON.parse(row.settings_json || '{}') as { currency?: string };
    return (parsed.currency || 'SAR').trim().toUpperCase();
  } catch {
    return 'SAR';
  }
}

export function seedTenantCore(tenantId: string, name: string, template: TenantSettings['activityTemplate'] = 'distribution', isDemo = false): void {
  const exists = db.prepare('SELECT id FROM tenants WHERE id = ?').get(tenantId);
  if (!exists) {
    const def = defaultSettings(name, template);
    def.defaultBranchId = `${tenantId}:br-main`;
    def.defaultWarehouseId = `${tenantId}:wh-main`;
    db.prepare('INSERT INTO tenants (id, name, kind, settings_json, is_demo, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      tenantId,
      name,
      template === 'distribution' ? 'company' : template,
      dehydrateTenantSettingsForDb(def),
      isDemo ? 1 : 0,
      nowIso(),
    );
  }

  const insertRole = db.prepare(
    'INSERT OR IGNORE INTO roles (id, tenant_id, role_key, name_ar, name_en, perms_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  (Object.keys(DEFAULT_ROLE_PERMS) as RoleKey[]).forEach((rk) => {
    const def = DEFAULT_ROLE_PERMS[rk];
    insertRole.run(`${tenantId}:${rk}`, tenantId, rk, def.nameAr, def.nameEn, JSON.stringify(def.perms), nowIso());
  });

  const insertAcc = db.prepare(
    'INSERT OR IGNORE INTO accounts (id, tenant_id, code, name_ar, name_en, type) VALUES (?, ?, ?, ?, ?, ?)',
  );
  STANDARD_ACCOUNTS.forEach((a) => {
    insertAcc.run(`${tenantId}-${a.code}`, tenantId, a.code, a.nameAr, a.nameEn, a.type);
  });

  const insertRate = db.prepare(
    'INSERT OR IGNORE INTO exchange_rates (id, tenant_id, currency, rate_to_base, updated_at) VALUES (?, ?, ?, ?, ?)',
  );
  CURRENCIES.forEach((c) => {
    insertRate.run(`${tenantId}:${c.code}`, tenantId, c.code, c.defaultRate, nowIso());
  });

  const branchCount = (db.prepare('SELECT COUNT(*) as c FROM branches WHERE tenant_id = ?').get(tenantId) as { c: number }).c;
  if (branchCount === 0) {
    const branchId = `${tenantId}:br-main`;
    db.prepare('INSERT INTO branches (id, tenant_id, name, city, address, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      branchId,
      tenantId,
      'الفرع الرئيسي',
      '',
      '',
      nowIso(),
    );
    db.prepare('INSERT INTO warehouses (id, tenant_id, branch_id, name, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      `${tenantId}:wh-main`,
      tenantId,
      branchId,
      'المستودع الرئيسي',
      'main',
      nowIso(),
    );
    db.prepare('INSERT INTO warehouses (id, tenant_id, branch_id, name, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      `${tenantId}:wh-damaged`,
      tenantId,
      branchId,
      'مستودع التالف والمنتهي',
      'damaged',
      nowIso(),
    );
  }

  const catCount = (db.prepare('SELECT COUNT(*) as c FROM categories WHERE tenant_id = ?').get(tenantId) as { c: number }).c;
  if (catCount === 0) {
    db.prepare('INSERT INTO categories (id, tenant_id, name) VALUES (?, ?, ?)').run(`${tenantId}:cat-1`, tenantId, 'مواد غذائية');
    db.prepare('INSERT INTO categories (id, tenant_id, name) VALUES (?, ?, ?)').run(`${tenantId}:cat-2`, tenantId, 'مشروبات');
    db.prepare('INSERT INTO categories (id, tenant_id, name) VALUES (?, ?, ?)').run(`${tenantId}:cat-3`, tenantId, 'خدمات وصيانة');
    db.prepare('INSERT INTO units (id, tenant_id, name, factor) VALUES (?, ?, ?, ?)').run(`${tenantId}:u-1`, tenantId, 'حبة', 1);
    db.prepare('INSERT INTO units (id, tenant_id, name, factor) VALUES (?, ?, ?, ?)').run(`${tenantId}:u-12`, tenantId, 'كرتون (12)', 12);
    db.prepare('INSERT INTO units (id, tenant_id, name, factor) VALUES (?, ?, ?, ?)').run(`${tenantId}:u-srv`, tenantId, 'خدمة', 1);
    db.prepare('INSERT INTO kv (id, tenant_id, val_json) VALUES (?, ?, ?)').run(
      `expItems:${tenantId}`,
      tenantId,
      JSON.stringify(['وقود', 'صيانة', 'ضيافة', 'إيجار', 'اتصالات']),
    );
    db.prepare('INSERT INTO kv (id, tenant_id, val_json) VALUES (?, ?, ?)').run(
      `stockReasons:${tenantId}`,
      tenantId,
      JSON.stringify(['تالف', 'منتهي الصلاحية', 'خطأ عد', 'فقد']),
    );
  }

  const tierCount = (db.prepare('SELECT COUNT(*) as c FROM commission_tiers WHERE tenant_id = ?').get(tenantId) as { c: number }).c;
  if (tierCount === 0) {
    const baseCurr = getTenantCurrency(tenantId);
    const insertTier = db.prepare(
      'INSERT INTO commission_tiers (id, tenant_id, name, min_pct, max_pct, rate_pct, bonus_fixed, bonus_rate_pct, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)',
    );
    insertTier.run(`${tenantId}:tier-1`, tenantId, 'الشريحة التمهيدية (أقل من 80%)', 0, 79.99, 1.5, 0, 0);
    insertTier.run(`${tenantId}:tier-2`, tenantId, 'الشريحة الأساسية (80% – 99.9%)', 80, 99.99, 2.5, 0, 0);
    insertTier.run(`${tenantId}:tier-3`, tenantId, 'شريحة تحقيق الهدف (100% – 119.9%)', 100, 119.99, 3.5, toMinor(250, baseCurr), 0.5);
    insertTier.run(`${tenantId}:tier-4`, tenantId, 'شريحة التميز والتجاوز (120%+)', 120, 9999, 4.5, toMinor(750, baseCurr), 1.0);
  }
}

export function canPerm(perms: PermissionMap, screenCode: string, action: PermissionAction): boolean {
  if (perms['*']?.includes('*' as never)) return true;
  const list = perms[screenCode] as string[] | undefined;
  if (!list) return false;
  return list.includes('*') || list.includes(action);
}

export function nextDocCode(tenantId: string, prefix: string): string {
  const key = `seq:${tenantId}:${prefix}`;
  const row = db.prepare('SELECT val_json FROM kv WHERE id = ?').get(key) as { val_json: string } | undefined;
  const current = row ? Number(JSON.parse(row.val_json).n || 0) : 0;
  const next = current + 1;
  db.prepare('INSERT OR REPLACE INTO kv (id, tenant_id, val_json) VALUES (?, ?, ?)').run(key, tenantId, JSON.stringify({ n: next }));
  return `${prefix}-${String(next).padStart(4, '0')}`;
}

export function writeAudit(
  tenantId: string,
  action: string,
  entity: string,
  entityId: string,
  beforeObj: unknown,
  afterObj: unknown,
  user?: { id?: string; name?: string } | null,
  reason?: string,
): void {
  db.prepare(
    'INSERT INTO audit (id, tenant_id, action, entity, entity_id, before_json, after_json, reason, user_id, user_name, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    uid(),
    tenantId,
    action,
    entity,
    entityId,
    beforeObj ? JSON.stringify(beforeObj) : null,
    afterObj ? JSON.stringify(afterObj) : null,
    reason || null,
    user?.id || null,
    user?.name || 'النظام',
    nowIso(),
  );
}
