import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fromMinor, getCurrencyDecimals, roundQty, toMinor } from './money.js';

export const MINOR_UNITS_MIGRATION_VERSION = 20;
export const MINOR_UNITS_MIGRATION_NAME = 'convert_money_to_smallest_integer_units';

export interface BackupVerifyResult {
  ok: boolean;
  integrityCheck: string;
  foreignKeyViolations: number;
  tablesChecked: number;
  rowsChecked: number;
  mismatchDetail?: string;
}

export async function backupSqliteDb(sourceDb: Database.Database, destPath: string): Promise<{ destPath: string; bytes: number }> {
  const absDest = path.resolve(destPath);
  fs.mkdirSync(path.dirname(absDest), { recursive: true });
  if (fs.existsSync(absDest)) fs.unlinkSync(absDest);
  for (const suffix of ['-wal', '-shm']) {
    if (fs.existsSync(absDest + suffix)) fs.unlinkSync(absDest + suffix);
  }
  await sourceDb.backup(absDest);
  const stat = fs.statSync(absDest);
  return { destPath: absDest, bytes: stat.size };
}

export async function restoreSqliteBackup(backupPath: string, targetPath: string): Promise<{ targetPath: string; bytes: number }> {
  const absBackup = path.resolve(backupPath);
  const absTarget = path.resolve(targetPath);
  if (!fs.existsSync(absBackup)) {
    throw new Error(`Backup file not found: ${absBackup}`);
  }
  fs.mkdirSync(path.dirname(absTarget), { recursive: true });
  if (fs.existsSync(absTarget)) fs.unlinkSync(absTarget);
  for (const suffix of ['-wal', '-shm']) {
    if (fs.existsSync(absTarget + suffix)) fs.unlinkSync(absTarget + suffix);
  }
  const backupDb = new Database(absBackup, { readonly: true });
  try {
    await backupDb.backup(absTarget);
  } finally {
    backupDb.close();
  }
  const stat = fs.statSync(absTarget);
  return { targetPath: absTarget, bytes: stat.size };
}

function getAllUserTables(conn: Database.Database): string[] {
  const rows = conn
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC")
    .all() as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

function canonicalizeValue(v: unknown): string {
  if (v === null) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (Buffer.isBuffer(v)) return `buf:${v.toString('hex')}`;
  return JSON.stringify(v);
}

function canonicalizeRow(row: Record<string, unknown>, keys: string[]): string {
  return keys.map((k) => `${k}=${canonicalizeValue(row[k])}`).join('|');
}

export function verifySqliteBackupMatch(sourceDb: Database.Database, restoredDb: Database.Database): BackupVerifyResult {
  const integrityRow = restoredDb.prepare('PRAGMA integrity_check').get() as { integrity_check: string } | undefined;
  const integrityCheck = String(integrityRow?.integrity_check || 'unknown');
  if (integrityCheck !== 'ok') {
    return {
      ok: false,
      integrityCheck,
      foreignKeyViolations: 0,
      tablesChecked: 0,
      rowsChecked: 0,
      mismatchDetail: `integrity_check failed: ${integrityCheck}`,
    };
  }

  const fkRows = restoredDb.prepare('PRAGMA foreign_key_check').all() as Array<unknown>;
  if (fkRows.length > 0) {
    return {
      ok: false,
      integrityCheck,
      foreignKeyViolations: fkRows.length,
      tablesChecked: 0,
      rowsChecked: 0,
      mismatchDetail: `foreign_key_check failed with ${fkRows.length} violations`,
    };
  }

  const srcTables = getAllUserTables(sourceDb);
  const dstTables = getAllUserTables(restoredDb);
  if (JSON.stringify(srcTables) !== JSON.stringify(dstTables)) {
    return {
      ok: false,
      integrityCheck,
      foreignKeyViolations: 0,
      tablesChecked: 0,
      rowsChecked: 0,
      mismatchDetail: `Table list mismatch: source=[${srcTables.join(',')}] vs restored=[${dstTables.join(',')}]`,
    };
  }

  let rowsChecked = 0;
  for (const tbl of srcTables) {
    const srcRows = sourceDb.prepare(`SELECT * FROM "${tbl}"`).all() as Array<Record<string, unknown>>;
    const dstRows = restoredDb.prepare(`SELECT * FROM "${tbl}"`).all() as Array<Record<string, unknown>>;
    if (srcRows.length !== dstRows.length) {
      return {
        ok: false,
        integrityCheck,
        foreignKeyViolations: 0,
        tablesChecked: srcTables.length,
        rowsChecked,
        mismatchDetail: `Row count mismatch in ${tbl}: source=${srcRows.length} vs restored=${dstRows.length}`,
      };
    }
    if (srcRows.length === 0) continue;
    const keys = Object.keys(srcRows[0]).sort();
    const srcCanon = srcRows.map((r) => canonicalizeRow(r, keys)).sort();
    const dstCanon = dstRows.map((r) => canonicalizeRow(r, keys)).sort();
    for (let i = 0; i < srcCanon.length; i++) {
      if (srcCanon[i] !== dstCanon[i]) {
        return {
          ok: false,
          integrityCheck,
          foreignKeyViolations: 0,
          tablesChecked: srcTables.length,
          rowsChecked,
          mismatchDetail: `Row content mismatch in ${tbl} at sorted index ${i}`,
        };
      }
      rowsChecked++;
    }
  }

  return {
    ok: true,
    integrityCheck,
    foreignKeyViolations: 0,
    tablesChecked: srcTables.length,
    rowsChecked,
  };
}

function tableExists(conn: Database.Database, table: string): boolean {
  return Boolean(conn.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
}

function columnExists(conn: Database.Database, table: string, col: string): boolean {
  if (!tableExists(conn, table)) return false;
  const cols = conn.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === col);
}

export function buildTenantCurrencyMap(conn: Database.Database): Map<string, string> {
  const map = new Map<string, string>();
  if (!tableExists(conn, 'tenants')) return map;
  const rows = conn.prepare('SELECT id, settings_json FROM tenants').all() as Array<{ id: string; settings_json: string }>;
  for (const r of rows) {
    let curr = 'SAR';
    try {
      const parsed = JSON.parse(r.settings_json || '{}') as { currency?: string };
      if (parsed.currency) curr = String(parsed.currency).trim().toUpperCase();
    } catch {
      curr = 'SAR';
    }
    map.set(r.id, curr);
  }
  return map;
}

function scalePayloadJsonFields(
  raw: Record<string, unknown>,
  docCurr: string,
  baseCurr: string,
): Record<string, unknown> {
  const out = { ...raw };
  if (out.moneyUnit === 'minor') return out;

  for (const k of ['amount', 'paid', 'expected', 'actual', 'salePrice', 'deduct', 'discountAmount']) {
    if (typeof out[k] === 'number' && Number.isFinite(out[k])) {
      out[k] = toMinor(out[k], docCurr);
    }
  }
  if (out.discountType !== 'percent' && typeof out.discountValue === 'number' && Number.isFinite(out.discountValue)) {
    out.discountValue = toMinor(out.discountValue, docCurr);
  }
  for (const k of [
    'expectedCash',
    'actualCash',
    'cashVariance',
    'expectedGoods',
    'actualGoods',
    'goodsVariance',
  ]) {
    if (typeof out[k] === 'number' && Number.isFinite(out[k])) {
      out[k] = toMinor(out[k], baseCurr);
    }
  }
  if (Array.isArray(out.lines)) {
    out.lines = out.lines.map((line) => {
      if (!line || typeof line !== 'object') return line;
      const l = { ...(line as Record<string, unknown>) };
      if (typeof l.price === 'number' && Number.isFinite(l.price)) l.price = toMinor(l.price, docCurr);
      if (typeof l.discount === 'number' && Number.isFinite(l.discount)) l.discount = toMinor(l.discount, docCurr);
      if (typeof l.cost === 'number' && Number.isFinite(l.cost)) l.cost = toMinor(l.cost, baseCurr);
      return l;
    });
  }
  out.moneyUnit = 'minor';
  return out;
}

export function migrateDbToMinorUnits(targetDb: Database.Database): { skipped: boolean; tenantsProcessed: number } {
  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const already = targetDb
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(MINOR_UNITS_MIGRATION_VERSION);
  if (already) {
    return { skipped: true, tenantsProcessed: 0 };
  }

  const tx = targetDb.transaction(() => {
    const tenantCurr = buildTenantCurrencyMap(targetDb);
    const getBaseCurr = (tid: string) => tenantCurr.get(tid) || 'SAR';

    // 1. tenants.settings_json
    const tenantRows = targetDb.prepare('SELECT id, settings_json FROM tenants').all() as Array<{ id: string; settings_json: string }>;
    for (const t of tenantRows) {
      let s: Record<string, unknown> = {};
      try {
        s = JSON.parse(t.settings_json || '{}') as Record<string, unknown>;
      } catch {
        s = {};
      }
      const curr = typeof s.currency === 'string' && s.currency ? s.currency.toUpperCase() : 'SAR';
      if (s.moneyUnit !== 'minor') {
        if (typeof s.defaultCreditLimit === 'number') s.defaultCreditLimit = toMinor(s.defaultCreditLimit, curr);
        if (typeof s.monthlyGoal === 'number') s.monthlyGoal = toMinor(s.monthlyGoal, curr);
        s.moneyUnit = 'minor';
      }
      if (s.valuationMethod === 'fifo' || !s.valuationMethod) {
        s.valuationMethod = 'weighted_avg';
      }
      targetDb.prepare('UPDATE tenants SET settings_json = ? WHERE id = ?').run(JSON.stringify(s), t.id);
    }

    // 2. parties
    const partyRows = targetDb.prepare('SELECT id, tenant_id, credit_limit, opening FROM parties').all() as Array<{
      id: string;
      tenant_id: string;
      credit_limit: number;
      opening: number;
    }>;
    const updParty = targetDb.prepare('UPDATE parties SET credit_limit = ?, opening = ? WHERE id = ?');
    for (const p of partyRows) {
      const curr = getBaseCurr(p.tenant_id);
      updParty.run(toMinor(p.credit_limit, curr), toMinor(p.opening, curr), p.id);
    }

    // 3. items (price, cost in tenant base currency; min_stock, unit_factor, tax_rate untouched)
    const itemRows = targetDb.prepare('SELECT id, tenant_id, price, cost FROM items').all() as Array<{
      id: string;
      tenant_id: string;
      price: number;
      cost: number;
    }>;
    const updItem = targetDb.prepare('UPDATE items SET price = ?, cost = ? WHERE id = ?');
    for (const it of itemRows) {
      const curr = getBaseCurr(it.tenant_id);
      updItem.run(toMinor(it.price, curr), toMinor(it.cost, curr), it.id);
    }

    // 4. docs + lines_json
    const hasDiscCols = columnExists(targetDb, 'docs', 'discount_type');
    const docRows = targetDb
      .prepare(
        hasDiscCols
          ? 'SELECT id, tenant_id, currency, sub_total, tax_amount, total, base_total, paid, remaining, cogs, discount_type, discount_value, discount_amount, lines_json FROM docs'
          : 'SELECT id, tenant_id, currency, sub_total, tax_amount, total, base_total, paid, remaining, cogs, lines_json FROM docs',
      )
      .all() as Array<{
      id: string;
      tenant_id: string;
      currency: string;
      sub_total: number;
      tax_amount: number;
      total: number;
      base_total: number;
      paid: number;
      remaining: number;
      cogs: number;
      discount_type?: string;
      discount_value?: number;
      discount_amount?: number;
      lines_json: string;
    }>;
    const updDoc = hasDiscCols
      ? targetDb.prepare(
          'UPDATE docs SET sub_total = ?, tax_amount = ?, total = ?, base_total = ?, paid = ?, remaining = ?, cogs = ?, discount_value = ?, discount_amount = ?, lines_json = ? WHERE id = ?',
        )
      : targetDb.prepare(
          'UPDATE docs SET sub_total = ?, tax_amount = ?, total = ?, base_total = ?, paid = ?, remaining = ?, cogs = ?, lines_json = ? WHERE id = ?',
        );

    for (const d of docRows) {
      const baseCurr = getBaseCurr(d.tenant_id);
      const docCurr = d.currency || baseCurr;
      let lines: Array<Record<string, unknown>> = [];
      try {
        lines = JSON.parse(d.lines_json || '[]') as Array<Record<string, unknown>>;
      } catch {
        lines = [];
      }
      const nextLines = lines.map((line) => {
        if (!line || typeof line !== 'object') return line;
        const l = { ...line };
        if (typeof l.price === 'number' && Number.isFinite(l.price)) l.price = toMinor(l.price, docCurr);
        if (typeof l.discount === 'number' && Number.isFinite(l.discount)) l.discount = toMinor(l.discount, docCurr);
        if (typeof l.cost === 'number' && Number.isFinite(l.cost)) l.cost = toMinor(l.cost, baseCurr);
        return l;
      });
      const subM = toMinor(d.sub_total, docCurr);
      const taxM = toMinor(d.tax_amount, docCurr);
      const totM = toMinor(d.total, docCurr);
      const baseM = toMinor(d.base_total, baseCurr);
      const paidM = toMinor(d.paid, docCurr);
      const remM = toMinor(d.remaining, docCurr);
      const cogsM = toMinor(d.cogs, baseCurr);
      const linesStr = JSON.stringify(nextLines);
      if (hasDiscCols) {
        const discAmtM = toMinor(d.discount_amount || 0, docCurr);
        const discValM = d.discount_type === 'percent' ? Number(d.discount_value || 0) : toMinor(d.discount_value || 0, docCurr);
        updDoc.run(subM, taxM, totM, baseM, paidM, remM, cogsM, discValM, discAmtM, linesStr, d.id);
      } else {
        updDoc.run(subM, taxM, totM, baseM, paidM, remM, cogsM, linesStr, d.id);
      }
    }

    // 5. moves (qty untouched; cost, value in base currency)
    const moveRows = targetDb.prepare('SELECT id, tenant_id, cost, value FROM moves').all() as Array<{
      id: string;
      tenant_id: string;
      cost: number;
      value: number;
    }>;
    const updMove = targetDb.prepare('UPDATE moves SET cost = ?, value = ? WHERE id = ?');
    for (const m of moveRows) {
      const curr = getBaseCurr(m.tenant_id);
      updMove.run(toMinor(m.cost, curr), toMinor(m.value, curr), m.id);
    }

    // 6. journals + lines_json (always in tenant base currency)
    const jRows = targetDb.prepare('SELECT id, tenant_id, debit, credit, lines_json FROM journals').all() as Array<{
      id: string;
      tenant_id: string;
      debit: number;
      credit: number;
      lines_json: string;
    }>;
    const updJournal = targetDb.prepare('UPDATE journals SET debit = ?, credit = ?, lines_json = ? WHERE id = ?');
    for (const j of jRows) {
      const curr = getBaseCurr(j.tenant_id);
      let jLines: Array<Record<string, unknown>> = [];
      try {
        jLines = JSON.parse(j.lines_json || '[]') as Array<Record<string, unknown>>;
      } catch {
        jLines = [];
      }
      const nextJLines = jLines.map((jl) => ({
        ...jl,
        debit: toMinor(jl.debit || 0, curr),
        credit: toMinor(jl.credit || 0, curr),
      }));
      const drSum = nextJLines.reduce((s, l) => s + Number(l.debit || 0), 0);
      const crSum = nextJLines.reduce((s, l) => s + Number(l.credit || 0), 0);
      updJournal.run(drSum, crSum, JSON.stringify(nextJLines), j.id);
    }

    // 7. approvals
    const appRows = targetDb.prepare('SELECT id, tenant_id, kind, amount, doc_payload_json FROM approvals').all() as Array<{
      id: string;
      tenant_id: string;
      kind: string;
      amount: number;
      doc_payload_json: string;
    }>;
    const updApp = targetDb.prepare('UPDATE approvals SET amount = ?, doc_payload_json = ? WHERE id = ?');
    for (const a of appRows) {
      const baseCurr = getBaseCurr(a.tenant_id);
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(a.doc_payload_json || '{}') as Record<string, unknown>;
      } catch {
        payload = {};
      }
      const docCurr = typeof payload.currency === 'string' && payload.currency ? payload.currency : baseCurr;
      const nextPayload = scalePayloadJsonFields(payload, docCurr, baseCurr);
      updApp.run(toMinor(a.amount, docCurr), JSON.stringify(nextPayload), a.id);
    }

    // 8. employees
    const empRows = targetDb.prepare('SELECT id, tenant_id, salary, allowance FROM employees').all() as Array<{
      id: string;
      tenant_id: string;
      salary: number;
      allowance: number;
    }>;
    const updEmp = targetDb.prepare('UPDATE employees SET salary = ?, allowance = ? WHERE id = ?');
    for (const e of empRows) {
      const curr = getBaseCurr(e.tenant_id);
      updEmp.run(toMinor(e.salary, curr), toMinor(e.allowance, curr), e.id);
    }

    // 9. installments
    const instRows = targetDb.prepare('SELECT id, tenant_id, total_amount, down_payment, schedule_json FROM installments').all() as Array<{
      id: string;
      tenant_id: string;
      total_amount: number;
      down_payment: number;
      schedule_json: string;
    }>;
    const updInst = targetDb.prepare('UPDATE installments SET total_amount = ?, down_payment = ?, schedule_json = ? WHERE id = ?');
    for (const ins of instRows) {
      const curr = getBaseCurr(ins.tenant_id);
      let sched: Array<Record<string, unknown>> = [];
      try {
        sched = JSON.parse(ins.schedule_json || '[]') as Array<Record<string, unknown>>;
      } catch {
        sched = [];
      }
      const nextSched = sched.map((row) => ({
        ...row,
        ...(typeof row.amount === 'number' ? { amount: toMinor(row.amount, curr) } : {}),
        ...(typeof row.paid === 'number' ? { paid: toMinor(row.paid, curr) } : {}),
      }));
      updInst.run(toMinor(ins.total_amount, curr), toMinor(ins.down_payment, curr), JSON.stringify(nextSched), ins.id);
    }

    // 10. assets (cost, accum monetary; life_years untouched)
    const assetRows = targetDb.prepare('SELECT id, tenant_id, cost, accum FROM assets').all() as Array<{
      id: string;
      tenant_id: string;
      cost: number;
      accum: number;
    }>;
    const updAsset = targetDb.prepare('UPDATE assets SET cost = ?, accum = ? WHERE id = ?');
    for (const as of assetRows) {
      const curr = getBaseCurr(as.tenant_id);
      updAsset.run(toMinor(as.cost, curr), toMinor(as.accum, curr), as.id);
    }

    // 11. shifts
    const shiftRows = targetDb.prepare('SELECT id, tenant_id, opening, expected, actual, diff FROM shifts').all() as Array<{
      id: string;
      tenant_id: string;
      opening: number;
      expected: number;
      actual: number;
      diff: number;
    }>;
    const updShift = targetDb.prepare('UPDATE shifts SET opening = ?, expected = ?, actual = ?, diff = ? WHERE id = ?');
    for (const sh of shiftRows) {
      const curr = getBaseCurr(sh.tenant_id);
      updShift.run(toMinor(sh.opening, curr), toMinor(sh.expected, curr), toMinor(sh.actual, curr), toMinor(sh.diff, curr), sh.id);
    }

    // 12. rules (only overdue_debt threshold is monetary; low_stock is qty)
    const ruleRows = targetDb.prepare('SELECT id, tenant_id, kind, threshold FROM rules').all() as Array<{
      id: string;
      tenant_id: string;
      kind: string;
      threshold: number;
    }>;
    const updRule = targetDb.prepare('UPDATE rules SET threshold = ? WHERE id = ?');
    for (const r of ruleRows) {
      if (r.kind === 'overdue_debt') {
        updRule.run(toMinor(r.threshold, getBaseCurr(r.tenant_id)), r.id);
      }
    }

    // 13. scanned_docs
    if (tableExists(targetDb, 'scanned_docs')) {
      const scanRows = targetDb.prepare('SELECT id, tenant_id, currency, subtotal, tax_amount, total, extracted_json FROM scanned_docs').all() as Array<{
        id: string;
        tenant_id: string;
        currency: string;
        subtotal: number;
        tax_amount: number;
        total: number;
        extracted_json: string;
      }>;
      const updScan = targetDb.prepare('UPDATE scanned_docs SET subtotal = ?, tax_amount = ?, total = ?, extracted_json = ? WHERE id = ?');
      for (const sc of scanRows) {
        const curr = sc.currency || getBaseCurr(sc.tenant_id);
        let ext: Record<string, unknown> = {};
        try {
          ext = JSON.parse(sc.extracted_json || '{}') as Record<string, unknown>;
        } catch {
          ext = {};
        }
        if (typeof ext.subtotal === 'number') ext.subtotal = toMinor(ext.subtotal, curr);
        if (typeof ext.taxAmount === 'number') ext.taxAmount = toMinor(ext.taxAmount, curr);
        if (typeof ext.total === 'number') ext.total = toMinor(ext.total, curr);
        if (Array.isArray(ext.itemsSummary)) {
          ext.itemsSummary = ext.itemsSummary.map((it) => {
            if (!it || typeof it !== 'object') return it;
            const o = { ...(it as Record<string, unknown>) };
            if (typeof o.price === 'number') o.price = toMinor(o.price, curr);
            return o;
          });
        }
        updScan.run(toMinor(sc.subtotal, curr), toMinor(sc.tax_amount, curr), toMinor(sc.total, curr), JSON.stringify(ext), sc.id);
      }
    }

    // 14. sales_targets & target_revisions (ONLY when metric_type is monetary: sales_amount / collection_amount)
    if (tableExists(targetDb, 'sales_targets')) {
      const tRows = targetDb.prepare('SELECT id, tenant_id, metric_type, target_value FROM sales_targets').all() as Array<{
        id: string;
        tenant_id: string;
        metric_type: string;
        target_value: number;
      }>;
      const metricByTargetId = new Map<string, { tenantId: string; isMonetary: boolean }>();
      const updTarget = targetDb.prepare('UPDATE sales_targets SET target_value = ? WHERE id = ?');
      for (const st of tRows) {
        const isMon = st.metric_type === 'sales_amount' || st.metric_type === 'collection_amount';
        metricByTargetId.set(st.id, { tenantId: st.tenant_id, isMonetary: isMon });
        if (isMon) {
          updTarget.run(toMinor(st.target_value, getBaseCurr(st.tenant_id)), st.id);
        }
      }
      if (tableExists(targetDb, 'target_revisions')) {
        const revRows = targetDb.prepare('SELECT id, tenant_id, target_id, old_value, new_value FROM target_revisions').all() as Array<{
          id: string;
          tenant_id: string;
          target_id: string;
          old_value: number;
          new_value: number;
        }>;
        const updRev = targetDb.prepare('UPDATE target_revisions SET old_value = ?, new_value = ? WHERE id = ?');
        for (const rv of revRows) {
          const meta = metricByTargetId.get(rv.target_id);
          if (meta?.isMonetary) {
            const curr = getBaseCurr(rv.tenant_id);
            updRev.run(toMinor(rv.old_value, curr), toMinor(rv.new_value, curr), rv.id);
          }
        }
      }
    }

    // 15. commission_tiers (bonus_fixed is monetary; min_pct/max_pct/rate_pct/bonus_rate_pct untouched)
    if (tableExists(targetDb, 'commission_tiers')) {
      const ctRows = targetDb.prepare('SELECT id, tenant_id, bonus_fixed FROM commission_tiers').all() as Array<{
        id: string;
        tenant_id: string;
        bonus_fixed: number;
      }>;
      const updCt = targetDb.prepare('UPDATE commission_tiers SET bonus_fixed = ? WHERE id = ?');
      for (const ct of ctRows) {
        updCt.run(toMinor(ct.bonus_fixed, getBaseCurr(ct.tenant_id)), ct.id);
      }
    }

    // 16. recurring_templates
    if (tableExists(targetDb, 'recurring_templates')) {
      const rtRows = targetDb.prepare('SELECT id, tenant_id, amount, lines_json FROM recurring_templates').all() as Array<{
        id: string;
        tenant_id: string;
        amount: number;
        lines_json: string;
      }>;
      const updRt = targetDb.prepare('UPDATE recurring_templates SET amount = ?, lines_json = ? WHERE id = ?');
      for (const rt of rtRows) {
        const curr = getBaseCurr(rt.tenant_id);
        let lines: Array<Record<string, unknown>> = [];
        try {
          lines = JSON.parse(rt.lines_json || '[]') as Array<Record<string, unknown>>;
        } catch {
          lines = [];
        }
        const nextLines = lines.map((line) => {
          if (!line || typeof line !== 'object') return line;
          const l = { ...line };
          if (typeof l.price === 'number') l.price = toMinor(l.price, curr);
          if (typeof l.discount === 'number') l.discount = toMinor(l.discount, curr);
          if (typeof l.cost === 'number') l.cost = toMinor(l.cost, curr);
          return l;
        });
        updRt.run(toMinor(rt.amount, curr), JSON.stringify(nextLines), rt.id);
      }
    }

    // 17. daily_closes
    if (tableExists(targetDb, 'daily_closes')) {
      const dcRows = targetDb.prepare('SELECT id, tenant_id, cash_actual, cash_expected, cash_variance FROM daily_closes').all() as Array<{
        id: string;
        tenant_id: string;
        cash_actual: number;
        cash_expected: number;
        cash_variance: number;
      }>;
      const updDc = targetDb.prepare('UPDATE daily_closes SET cash_actual = ?, cash_expected = ?, cash_variance = ? WHERE id = ?');
      for (const dc of dcRows) {
        const curr = getBaseCurr(dc.tenant_id);
        updDc.run(toMinor(dc.cash_actual, curr), toMinor(dc.cash_expected, curr), toMinor(dc.cash_variance, curr), dc.id);
      }
    }

    // 18. custody_settlements
    if (tableExists(targetDb, 'custody_settlements')) {
      const csCols = [
        'opening_cash',
        'cash_collected',
        'cash_delivered',
        'cash_expenses',
        'cash_expected',
        'cash_actual',
        'cash_variance',
        'opening_goods_val',
        'goods_loaded_val',
        'goods_sold_cost',
        'goods_returned_val',
        'goods_expected_val',
        'goods_actual_val',
        'goods_variance_val',
      ];
      const csRows = targetDb.prepare(`SELECT id, tenant_id, ${csCols.join(', ')} FROM custody_settlements`).all() as Array<
        Record<string, unknown> & { id: string; tenant_id: string }
      >;
      const updCs = targetDb.prepare(
        `UPDATE custody_settlements SET ${csCols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
      );
      for (const cs of csRows) {
        const curr = getBaseCurr(cs.tenant_id);
        updCs.run(...csCols.map((c) => toMinor(cs[c], curr)), cs.id);
      }
    }

    // 19. bank_reconciliations
    if (tableExists(targetDb, 'bank_reconciliations')) {
      const brRows = targetDb.prepare('SELECT id, tenant_id, statement_balance, book_balance, difference FROM bank_reconciliations').all() as Array<{
        id: string;
        tenant_id: string;
        statement_balance: number;
        book_balance: number;
        difference: number;
      }>;
      const updBr = targetDb.prepare('UPDATE bank_reconciliations SET statement_balance = ?, book_balance = ?, difference = ? WHERE id = ?');
      for (const br of brRows) {
        const curr = getBaseCurr(br.tenant_id);
        updBr.run(toMinor(br.statement_balance, curr), toMinor(br.book_balance, curr), toMinor(br.difference, curr), br.id);
      }
    }

    // 20. cost_history
    if (tableExists(targetDb, 'cost_history')) {
      const chRows = targetDb.prepare('SELECT id, tenant_id, previous_cost, new_cost FROM cost_history').all() as Array<{
        id: string;
        tenant_id: string;
        previous_cost: number;
        new_cost: number;
      }>;
      const updCh = targetDb.prepare('UPDATE cost_history SET previous_cost = ?, new_cost = ? WHERE id = ?');
      for (const ch of chRows) {
        const curr = getBaseCurr(ch.tenant_id);
        updCh.run(toMinor(ch.previous_cost, curr), toMinor(ch.new_cost, curr), ch.id);
      }
    }

    // 21. price_batches (amount monetary only if mode === 'amount'; items_json oldValue/newValue always monetary)
    if (tableExists(targetDb, 'price_batches')) {
      const pbRows = targetDb.prepare('SELECT id, tenant_id, mode, amount, items_json FROM price_batches').all() as Array<{
        id: string;
        tenant_id: string;
        mode: string;
        amount: number;
        items_json: string;
      }>;
      const updPb = targetDb.prepare('UPDATE price_batches SET amount = ?, items_json = ? WHERE id = ?');
      for (const pb of pbRows) {
        const curr = getBaseCurr(pb.tenant_id);
        const nextAmt = pb.mode === 'amount' ? toMinor(pb.amount, curr) : pb.amount;
        let itemsArr: Array<Record<string, unknown>> = [];
        try {
          itemsArr = JSON.parse(pb.items_json || '[]') as Array<Record<string, unknown>>;
        } catch {
          itemsArr = [];
        }
        const nextItems = itemsArr.map((it) => ({
          ...it,
          ...(typeof it.oldValue === 'number' ? { oldValue: toMinor(it.oldValue, curr) } : {}),
          ...(typeof it.newValue === 'number' ? { newValue: toMinor(it.newValue, curr) } : {}),
        }));
        updPb.run(nextAmt, JSON.stringify(nextItems), pb.id);
      }
    }

    targetDb
      .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
      .run(MINOR_UNITS_MIGRATION_VERSION, MINOR_UNITS_MIGRATION_NAME, Date.now());

    return tenantRows.length;
  });

  const tenantsProcessed = tx();
  return { skipped: false, tenantsProcessed };
}

export interface TenantVerificationSnapshot {
  tenantId: string;
  currency: string;
  decimals: 2 | 3;
  docsTotals: {
    count: number;
    subTotalSum: number;
    taxSum: number;
    totalSum: number;
    baseTotalSum: number;
    paidSum: number;
    remainingSum: number;
    cogsSum: number;
  };
  partyBalances: Record<string, number>;
  accountBalances: Record<string, number>;
  trialBalance: {
    totalDebit: number;
    totalCredit: number;
    diff: number;
    balanced: boolean;
  };
  inventory: {
    items: Record<string, { qty: number; value: number; unitPrice: number; unitCost: number }>;
    totalQty: number;
    totalValue: number;
  };
  nonMonetaryInvariants: {
    docsQtySum: number;
    taxRatesChecksum: number;
    exchangeRatesChecksum: number;
    itemFactorsAndMinStockChecksum: number;
  };
}

function normVal(val: number, mode: 'major' | 'minor', curr: string): number {
  if (mode === 'minor') return fromMinor(val, curr);
  const d = getCurrencyDecimals(curr);
  const factor = d === 3 ? 1000 : 100;
  const v = Math.round((Number(val || 0) + Number.EPSILON) * factor) / factor;
  return Object.is(v, -0) ? 0 : v;
}

export function captureVerificationSnapshots(conn: Database.Database, mode: 'major' | 'minor'): Record<string, TenantVerificationSnapshot> {
  const out: Record<string, TenantVerificationSnapshot> = {};
  const tenantRows = conn.prepare('SELECT id, settings_json FROM tenants ORDER BY id ASC').all() as Array<{ id: string; settings_json: string }>;

  for (const t of tenantRows) {
    let curr = 'SAR';
    try {
      const s = JSON.parse(t.settings_json || '{}') as { currency?: string };
      if (s.currency) curr = String(s.currency).trim().toUpperCase();
    } catch {
      curr = 'SAR';
    }
    const decimals = getCurrencyDecimals(curr);
    const scale = decimals === 3 ? 1000 : 100;
    const roundBase = (x: number) => Math.round((x + Number.EPSILON) * scale) / scale;

    const docs = conn.prepare('SELECT id, currency, exchange_rate, tax_rate, sub_total, tax_amount, total, base_total, paid, remaining, cogs, lines_json FROM docs WHERE tenant_id = ?').all(t.id) as Array<{
      id: string;
      currency: string;
      exchange_rate: number;
      tax_rate: number;
      sub_total: number;
      tax_amount: number;
      total: number;
      base_total: number;
      paid: number;
      remaining: number;
      cogs: number;
      lines_json: string;
    }>;

    let subTotalSum = 0;
    let taxSum = 0;
    let totalSum = 0;
    let baseTotalSum = 0;
    let paidSum = 0;
    let remainingSum = 0;
    let cogsSum = 0;
    let docsQtySum = 0;
    let taxRatesChecksum = 0;
    let exchangeRatesChecksum = 0;

    for (const d of docs) {
      const dc = d.currency || curr;
      subTotalSum = roundBase(subTotalSum + normVal(d.sub_total, mode, dc));
      taxSum = roundBase(taxSum + normVal(d.tax_amount, mode, dc));
      totalSum = roundBase(totalSum + normVal(d.total, mode, dc));
      baseTotalSum = roundBase(baseTotalSum + normVal(d.base_total, mode, curr));
      paidSum = roundBase(paidSum + normVal(d.paid, mode, dc));
      remainingSum = roundBase(remainingSum + normVal(d.remaining, mode, dc));
      cogsSum = roundBase(cogsSum + normVal(d.cogs, mode, curr));
      taxRatesChecksum = roundQty(taxRatesChecksum + Number(d.tax_rate || 0));
      exchangeRatesChecksum = roundQty(exchangeRatesChecksum + Number(d.exchange_rate || 0));
      try {
        const lines = JSON.parse(d.lines_json || '[]') as Array<{ qty?: number }>;
        for (const l of lines) docsQtySum = roundQty(docsQtySum + Number(l.qty || 0));
      } catch {
        // ignore
      }
    }

    const accounts = conn.prepare('SELECT id, code, type FROM accounts WHERE tenant_id = ?').all(t.id) as Array<{ id: string; code: string; type: string }>;
    const accTypeById = new Map(accounts.map((a) => [a.id, a.type]));
    const accCodeById = new Map(accounts.map((a) => [a.id, a.code]));
    const drByAcc = new Map<string, number>();
    const crByAcc = new Map<string, number>();
    const partyBalances: Record<string, number> = {};

    const journals = conn.prepare('SELECT lines_json FROM journals WHERE tenant_id = ?').all(t.id) as Array<{ lines_json: string }>;
    let totalDebit = 0;
    let totalCredit = 0;

    for (const j of journals) {
      const lines = JSON.parse(j.lines_json || '[]') as Array<{ acc: string; debit: number; credit: number; partyId?: string | null }>;
      for (const l of lines) {
        const dVal = normVal(l.debit || 0, mode, curr);
        const cVal = normVal(l.credit || 0, mode, curr);
        totalDebit = roundBase(totalDebit + dVal);
        totalCredit = roundBase(totalCredit + cVal);
        drByAcc.set(l.acc, roundBase((drByAcc.get(l.acc) || 0) + dVal));
        crByAcc.set(l.acc, roundBase((crByAcc.get(l.acc) || 0) + cVal));
        if (l.partyId) {
          const code = accCodeById.get(l.acc) || '';
          const delta = code === '2000' ? cVal - dVal : dVal - cVal;
          partyBalances[l.partyId] = roundBase((partyBalances[l.partyId] || 0) + delta);
        }
      }
    }

    const accountBalances: Record<string, number> = {};
    for (const a of accounts) {
      const dr = drByAcc.get(a.id) || 0;
      const cr = crByAcc.get(a.id) || 0;
      const isDebitNormal = a.type === 'asset' || a.type === 'expense';
      accountBalances[a.code] = roundBase(isDebitNormal ? dr - cr : cr - dr);
    }

    const items = conn.prepare('SELECT id, price, cost, unit_factor, min_stock FROM items WHERE tenant_id = ? ORDER BY id ASC').all(t.id) as Array<{
      id: string;
      price: number;
      cost: number;
      unit_factor: number;
      min_stock: number;
    }>;
    const moves = conn.prepare('SELECT item_id, qty, value FROM moves WHERE tenant_id = ?').all(t.id) as Array<{
      item_id: string;
      qty: number;
      value: number;
    }>;

    const qtyByItem = new Map<string, number>();
    const valByItem = new Map<string, number>();
    for (const m of moves) {
      qtyByItem.set(m.item_id, roundQty((qtyByItem.get(m.item_id) || 0) + Number(m.qty || 0)));
      valByItem.set(m.item_id, roundBase((valByItem.get(m.item_id) || 0) + normVal(m.value || 0, mode, curr)));
    }

    const itemStats: Record<string, { qty: number; value: number; unitPrice: number; unitCost: number }> = {};
    let totalQty = 0;
    let totalValue = 0;
    let itemFactorsAndMinStockChecksum = 0;
    for (const it of items) {
      const q = qtyByItem.get(it.id) || 0;
      const v = valByItem.get(it.id) || 0;
      totalQty = roundQty(totalQty + q);
      totalValue = roundBase(totalValue + v);
      itemFactorsAndMinStockChecksum = roundQty(itemFactorsAndMinStockChecksum + Number(it.unit_factor || 1) + Number(it.min_stock || 0));
      itemStats[it.id] = {
        qty: q,
        value: v,
        unitPrice: normVal(it.price, mode, curr),
        unitCost: normVal(it.cost, mode, curr),
      };
    }

    const diff = roundBase(Math.abs(totalDebit - totalCredit));
    out[t.id] = {
      tenantId: t.id,
      currency: curr,
      decimals,
      docsTotals: {
        count: docs.length,
        subTotalSum,
        taxSum,
        totalSum,
        baseTotalSum,
        paidSum,
        remainingSum,
        cogsSum,
      },
      partyBalances,
      accountBalances,
      trialBalance: {
        totalDebit,
        totalCredit,
        diff,
        balanced: diff <= 0.001,
      },
      inventory: {
        items: itemStats,
        totalQty,
        totalValue,
      },
      nonMonetaryInvariants: {
        docsQtySum,
        taxRatesChecksum,
        exchangeRatesChecksum,
        itemFactorsAndMinStockChecksum,
      },
    };
  }
  return out;
}

export function assertAllMonetaryColumnsAreIntegers(conn: Database.Database): void {
  const checkIntCols = (table: string, cols: string[], where = '') => {
    if (!tableExists(conn, table)) return;
    const sql = `SELECT id, ${cols.join(', ')} FROM ${table}${where ? ` WHERE ${where}` : ''}`;
    const rows = conn.prepare(sql).all() as Array<Record<string, unknown> & { id: string }>;
    for (const r of rows) {
      for (const c of cols) {
        const val = r[c];
        if (typeof val !== 'number' || !Number.isInteger(val)) {
          throw new Error(`Non-integer monetary value in ${table}.${c} (id=${r.id}): ${String(val)}`);
        }
      }
    }
  };

  checkIntCols('parties', ['credit_limit', 'opening']);
  checkIntCols('items', ['price', 'cost']);
  checkIntCols('docs', ['sub_total', 'tax_amount', 'total', 'base_total', 'paid', 'remaining', 'cogs', 'discount_amount']);
  checkIntCols('moves', ['cost', 'value']);
  checkIntCols('journals', ['debit', 'credit']);
  checkIntCols('approvals', ['amount']);
  checkIntCols('employees', ['salary', 'allowance']);
  checkIntCols('installments', ['total_amount', 'down_payment']);
  checkIntCols('assets', ['cost', 'accum']);
  checkIntCols('shifts', ['opening', 'expected', 'actual', 'diff']);
  checkIntCols('scanned_docs', ['subtotal', 'tax_amount', 'total']);
  checkIntCols('commission_tiers', ['bonus_fixed']);
  checkIntCols('recurring_templates', ['amount']);
  checkIntCols('daily_closes', ['cash_actual', 'cash_expected', 'cash_variance']);
  checkIntCols('bank_reconciliations', ['statement_balance', 'book_balance', 'difference']);
  checkIntCols('cost_history', ['previous_cost', 'new_cost']);
  checkIntCols('rules', ['threshold'], "kind = 'overdue_debt'");
  checkIntCols('sales_targets', ['target_value'], "metric_type IN ('sales_amount', 'collection_amount')");

  // Check JSON lines inside docs & journals
  const docRows = conn.prepare('SELECT id, lines_json FROM docs').all() as Array<{ id: string; lines_json: string }>;
  for (const d of docRows) {
    const lines = JSON.parse(d.lines_json || '[]') as Array<Record<string, unknown>>;
    for (const l of lines) {
      for (const k of ['price', 'cost', 'discount']) {
        if (typeof l[k] === 'number' && !Number.isInteger(l[k])) {
          throw new Error(`Non-integer in docs.lines_json.${k} (id=${d.id}): ${String(l[k])}`);
        }
      }
    }
  }
  const jRows = conn.prepare('SELECT id, lines_json FROM journals').all() as Array<{ id: string; lines_json: string }>;
  for (const j of jRows) {
    const lines = JSON.parse(j.lines_json || '[]') as Array<Record<string, unknown>>;
    for (const l of lines) {
      for (const k of ['debit', 'credit']) {
        if (typeof l[k] === 'number' && !Number.isInteger(l[k])) {
          throw new Error(`Non-integer in journals.lines_json.${k} (id=${j.id}): ${String(l[k])}`);
        }
      }
    }
  }
}

export interface MigrationComparisonReport {
  ok: boolean;
  tenantsCompared: number;
  diffs: string[];
  details: Array<{
    tenantId: string;
    currency: string;
    decimals: 2 | 3;
    docsTotalBefore: number;
    docsTotalAfter: number;
    trialDebitBefore: number;
    trialDebitAfter: number;
    trialCreditBefore: number;
    trialCreditAfter: number;
    inventoryQtyBefore: number;
    inventoryQtyAfter: number;
    inventoryValueBefore: number;
    inventoryValueAfter: number;
    partiesChecked: number;
    accountsChecked: number;
  }>;
}

export function compareBeforeAfterMinorMigration(
  beforeSnaps: Record<string, TenantVerificationSnapshot>,
  afterDb: Database.Database,
): MigrationComparisonReport {
  assertAllMonetaryColumnsAreIntegers(afterDb);
  const afterSnaps = captureVerificationSnapshots(afterDb, 'minor');
  const diffs: string[] = [];
  const details: MigrationComparisonReport['details'] = [];

  const beforeKeys = Object.keys(beforeSnaps).sort();
  const afterKeys = Object.keys(afterSnaps).sort();
  if (JSON.stringify(beforeKeys) !== JSON.stringify(afterKeys)) {
    diffs.push(`Tenant keys changed: before=[${beforeKeys.join(',')}] after=[${afterKeys.join(',')}]`);
  }

  for (const tid of beforeKeys) {
    const b = beforeSnaps[tid];
    const a = afterSnaps[tid];
    if (!a) continue;

    for (const k of ['count', 'subTotalSum', 'taxSum', 'totalSum', 'baseTotalSum', 'paidSum', 'remainingSum', 'cogsSum'] as const) {
      if (b.docsTotals[k] !== a.docsTotals[k]) {
        diffs.push(`[${tid}] docsTotals.${k} mismatch: before=${b.docsTotals[k]} after=${a.docsTotals[k]}`);
      }
    }
    if (!a.trialBalance.balanced || b.trialBalance.totalDebit !== a.trialBalance.totalDebit || b.trialBalance.totalCredit !== a.trialBalance.totalCredit) {
      diffs.push(
        `[${tid}] trialBalance mismatch: before=(${b.trialBalance.totalDebit}/${b.trialBalance.totalCredit}) after=(${a.trialBalance.totalDebit}/${a.trialBalance.totalCredit}, balanced=${a.trialBalance.balanced})`,
      );
    }
    for (const pid of Object.keys(b.partyBalances)) {
      if (b.partyBalances[pid] !== (a.partyBalances[pid] ?? 0)) {
        diffs.push(`[${tid}] partyBalance[${pid}] mismatch: before=${b.partyBalances[pid]} after=${a.partyBalances[pid]}`);
      }
    }
    for (const code of Object.keys(b.accountBalances)) {
      if (b.accountBalances[code] !== (a.accountBalances[code] ?? 0)) {
        diffs.push(`[${tid}] accountBalance[${code}] mismatch: before=${b.accountBalances[code]} after=${a.accountBalances[code]}`);
      }
    }
    if (b.inventory.totalQty !== a.inventory.totalQty || b.inventory.totalValue !== a.inventory.totalValue) {
      diffs.push(
        `[${tid}] inventory total mismatch: before=(qty=${b.inventory.totalQty}, val=${b.inventory.totalValue}) after=(qty=${a.inventory.totalQty}, val=${a.inventory.totalValue})`,
      );
    }
    for (const itemId of Object.keys(b.inventory.items)) {
      const bi = b.inventory.items[itemId];
      const ai = a.inventory.items[itemId];
      if (!ai || bi.qty !== ai.qty || bi.value !== ai.value || bi.unitPrice !== ai.unitPrice || bi.unitCost !== ai.unitCost) {
        diffs.push(`[${tid}] item[${itemId}] mismatch: before=${JSON.stringify(bi)} after=${JSON.stringify(ai)}`);
      }
    }
    for (const invKey of ['docsQtySum', 'taxRatesChecksum', 'exchangeRatesChecksum', 'itemFactorsAndMinStockChecksum'] as const) {
      if (b.nonMonetaryInvariants[invKey] !== a.nonMonetaryInvariants[invKey]) {
        diffs.push(`[${tid}] nonMonetary.${invKey} modified unexpectedly: before=${b.nonMonetaryInvariants[invKey]} after=${a.nonMonetaryInvariants[invKey]}`);
      }
    }

    details.push({
      tenantId: tid,
      currency: b.currency,
      decimals: b.decimals,
      docsTotalBefore: b.docsTotals.totalSum,
      docsTotalAfter: a.docsTotals.totalSum,
      trialDebitBefore: b.trialBalance.totalDebit,
      trialDebitAfter: a.trialBalance.totalDebit,
      trialCreditBefore: b.trialBalance.totalCredit,
      trialCreditAfter: a.trialBalance.totalCredit,
      inventoryQtyBefore: b.inventory.totalQty,
      inventoryQtyAfter: a.inventory.totalQty,
      inventoryValueBefore: b.inventory.totalValue,
      inventoryValueAfter: a.inventory.totalValue,
      partiesChecked: Object.keys(b.partyBalances).length,
      accountsChecked: Object.keys(b.accountBalances).length,
    });
  }

  return {
    ok: diffs.length === 0,
    tenantsCompared: details.length,
    diffs,
    details,
  };
}
