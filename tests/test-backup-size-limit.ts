import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  BACKUP_EXCEEDS_LIMIT_HEADER,
  BACKUP_LIMIT_HEADER,
  BACKUP_SIZE_HEADER,
  DEFAULT_JSON_LIMIT_BYTES,
  RESTORE_MAX_BYTES,
  formatExportExceedsLimitWarning,
  formatRestoreTooLargeMessage,
  getUtf8ByteLength,
} from '../src/shared/backupLimits.js';

let PORT = 3298;
let BASE_URL = `http://127.0.0.1:${PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orvex-backup-size-test-'));
const DB_PATH = path.join(TMP_DIR, 'test.sqlite');

let serverProc: ChildProcess | null = null;

function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Failed to pick free port'));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForServer(timeoutMs = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Test server did not start in time');
}

function startServer(): ChildProcess {
  const tsxBin = path.resolve('node_modules/.bin/tsx');
  return spawn(tsxBin, ['server.ts'], {
    cwd: path.resolve('.'),
    env: {
      ...process.env,
      PORT: String(PORT),
      ORVEX_DB_PATH: DB_PATH,
      ORVEX_DEMO_MODE: 'false',
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function stopServer(): Promise<void> {
  if (!serverProc) return;
  const proc = serverProc;
  serverProc = null;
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
    try {
      proc.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function api(
  urlPath: string,
  opts: { method?: string; token?: string; body?: unknown; rawBody?: string } = {},
): Promise<{ status: number; data: Record<string, any>; rawText: string; headers: Headers }> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'ORVEX',
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined || opts.rawBody !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.rawBody !== undefined ? opts.rawBody : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const rawText = await res.text();
  let data: Record<string, any> = {};
  try {
    data = rawText ? (JSON.parse(rawText) as Record<string, any>) : {};
  } catch {
    data = {};
  }
  return { status: res.status, data, rawText, headers: res.headers };
}

/**
 * Sends a request with a declared Content-Length (optionally without sending the full payload)
 * to prove the server rejects unauthenticated/unauthorized or oversized requests BEFORE reading the body.
 */
function rawJsonRequestEarlyStatus(
  urlPath: string,
  declaredLength: number,
  token?: string,
  sendSmallPrefix = true,
): Promise<{ status: number; data: Record<string, any>; bytesWritten: number }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string | number> = {
      'Content-Type': 'application/json',
      'Content-Length': declaredLength,
      'X-Requested-With': 'ORVEX',
      Connection: 'close',
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    let bytesWritten = 0;
    let settled = false;
    const req = http.request(
      {
        host: '127.0.0.1',
        port: PORT,
        path: urlPath,
        method: 'POST',
        agent: false,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          if (settled) return;
          settled = true;
          const text = Buffer.concat(chunks).toString('utf8');
          let data: Record<string, any> = {};
          try {
            data = text ? (JSON.parse(text) as Record<string, any>) : {};
          } catch {
            data = { raw: text };
          }
          req.destroy();
          resolve({ status: res.statusCode || 0, data, bytesWritten });
        });
      },
    );

    req.setTimeout(5000, () => {
      if (!settled) {
        settled = true;
        req.destroy();
        reject(new Error(`Timed out waiting for early response on ${urlPath} (Content-Length=${declaredLength})`));
      }
    });

    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    req.flushHeaders();
    if (sendSmallPrefix) {
      const prefix = Buffer.from('{"tables":{"parties":[]},"pad":"', 'utf8');
      bytesWritten += prefix.length;
      req.write(prefix);
    }
    // Intentionally do NOT write the remaining megabytes; server must respond early!
  });
}

function getTenantSnapshotMetrics(db: Database.Database, tenantId: string) {
  const count = (tbl: string) =>
    (db.prepare(`SELECT COUNT(*) as c FROM ${tbl} WHERE tenant_id = ?`).get(tenantId) as { c: number }).c;

  const journalTotals = db
    .prepare(
      `SELECT
        COALESCE(SUM(debit), 0) AS totalDebit,
        COALESCE(SUM(credit), 0) AS totalCredit
       FROM journals
       WHERE tenant_id = ?`,
    )
    .get(tenantId) as { totalDebit: number; totalCredit: number };

  const journalRows = db
    .prepare('SELECT lines_json FROM journals WHERE tenant_id = ?')
    .all(tenantId) as Array<{ lines_json: string }>;
  const accountMap = new Map<string, number>();
  for (const jr of journalRows) {
    const lines = JSON.parse(jr.lines_json || '[]') as Array<{ account?: string; debit?: number; credit?: number }>;
    for (const ln of lines) {
      const code = String(ln.account || '');
      const delta = Number(ln.debit || 0) - Number(ln.credit || 0);
      accountMap.set(code, (accountMap.get(code) || 0) + delta);
    }
  }
  const accountBalances = Array.from(accountMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([account_code, bal]) => ({ account_code, bal }));

  const partyTotals = db
    .prepare(
      `SELECT
        COALESCE(SUM(opening), 0) AS sumOpening,
        COALESCE(SUM(credit_limit), 0) AS sumCreditLimit
       FROM parties
       WHERE tenant_id = ?`,
    )
    .get(tenantId) as { sumOpening: number; sumCreditLimit: number };

  const docTotals = db
    .prepare(
      `SELECT
        COALESCE(SUM(total), 0) AS sumTotal,
        COALESCE(SUM(paid), 0) AS sumPaid,
        COALESCE(SUM(remaining), 0) AS sumRemaining
       FROM docs
       WHERE tenant_id = ?`,
    )
    .get(tenantId) as { sumTotal: number; sumPaid: number; sumRemaining: number };

  const itemTotals = db
    .prepare(
      `SELECT
        COALESCE(SUM(price), 0) AS sumPrice,
        COALESCE(SUM(cost), 0) AS sumCost
       FROM items
       WHERE tenant_id = ?`,
    )
    .get(tenantId) as { sumPrice: number; sumCost: number };

  return {
    counts: {
      parties: count('parties'),
      items: count('items'),
      docs: count('docs'),
      journals: count('journals'),
      moves: count('moves'),
    },
    journalTotals,
    accountBalances,
    partyTotals,
    docTotals,
    itemTotals,
  };
}

async function run(): Promise<void> {
  console.log('=== Running Backup Size Limit (50MB restore / 5MB default) & >5MB Round-Trip Tests ===');

  // 1. Unit checks for shared constants and Arabic messages
  assert.equal(DEFAULT_JSON_LIMIT_BYTES, 5 * 1024 * 1024);
  assert.equal(RESTORE_MAX_BYTES, 50 * 1024 * 1024);
  assert.equal(getUtf8ByteLength('abc'), 3);
  assert.equal(getUtf8ByteLength('أبج'), 6);
  assert.ok(formatRestoreTooLargeMessage(55 * 1024 * 1024).includes('50 ميجابايت'));
  assert.ok(formatExportExceedsLimitWarning(55 * 1024 * 1024).includes('يتجاوز الحد الأقصى'));
  console.log('✔ Shared constants, UTF-8 byte counter, and Arabic messages verified');

  PORT = await pickFreePort();
  BASE_URL = `http://127.0.0.1:${PORT}`;
  serverProc = startServer();
  serverProc.stderr?.on('data', (d) => process.stderr.write(`[test-server] ${d}`));
  let db: Database.Database | null = null;

  try {
    await waitForServer();

    // Register Tenant Owner & Worker
    const regOwner = await api('/api/auth/register', {
      method: 'POST',
      body: {
        name: 'مالك اختبار الحجم',
        companyName: 'شركة اختبار النسخ الكبير',
        email: 'owner-big@orvex.test',
        password: 'OwnerBigPassword!2026',
        currency: 'SAR',
        openingCash: 25000,
      },
    });
    assert.equal(regOwner.status, 201, `regOwner failed: ${JSON.stringify(regOwner.data)}`);
    const ownerToken = String(regOwner.data.token);
    const tenantId = String(regOwner.data.user.tenantId);

    const workerCreate = await api('/api/hr/users', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'موظف غير مالك',
        email: 'worker-big@orvex.test',
        password: 'WorkerBigPassword!2026',
        roleKey: 'sales',
        jobPreset: 'custom',
        jobTitle: 'موظف مبيعات',
        perms: {},
      },
    });
    assert.equal(workerCreate.status, 200);
    const workerLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'worker-big@orvex.test', password: 'WorkerBigPassword!2026' },
    });
    assert.equal(workerLogin.status, 200);
    const workerToken = String(workerLogin.data.token);

    // 2. Verify auth & owner permission are enforced BEFORE reading large bodies on BOTH restore routes
    const over5MbLen = 6 * 1024 * 1024;
    const over50MbLen = RESTORE_MAX_BYTES + 2 * 1024 * 1024;
    for (const restorePath of ['/api/backup/restore', '/api/snapshots/fake-snap-id/restore']) {
      // Unauthenticated -> 401 immediately without reading body
      const unauth50 = await rawJsonRequestEarlyStatus(restorePath, over50MbLen);
      assert.equal(unauth50.status, 401, `Unauthenticated ${restorePath} must return 401 before reading body`);

      const unauth6 = await rawJsonRequestEarlyStatus(restorePath, over5MbLen);
      assert.equal(unauth6.status, 401, `Unauthenticated ${restorePath} (6MB) must return 401 before reading body`);

      // Non-owner worker -> 403 immediately without reading body
      const worker50 = await rawJsonRequestEarlyStatus(restorePath, over50MbLen, workerToken);
      assert.equal(worker50.status, 403, `Non-owner ${restorePath} must return 403 before reading body`);

      // Authenticated owner over 50MB -> 413 immediately with clear Arabic message
      const ownerOver50 = await rawJsonRequestEarlyStatus(restorePath, over50MbLen, ownerToken);
      assert.equal(ownerOver50.status, 413, `Owner over 50MB on ${restorePath} must return 413`);
      assert.equal(ownerOver50.data.code, 'PAYLOAD_TOO_LARGE');
      assert.ok(
        String(ownerOver50.data.error || '').includes('50 ميجابايت'),
        `413 error must be clear Arabic with 50MB limit, got: ${JSON.stringify(ownerOver50.data)}`,
      );
    }
    console.log('✔ Both restore routes check auth/owner BEFORE reading body & return Arabic 413 over 50MB');

    // 3. Verify non-restore routes STILL enforce the 5MB limit with clear Arabic 413
    const standardOver5 = await rawJsonRequestEarlyStatus('/api/parties', over5MbLen, ownerToken);
    assert.equal(standardOver5.status, 413, 'Standard route /api/parties must reject >5MB with 413');
    assert.equal(standardOver5.data.code, 'PAYLOAD_TOO_LARGE');
    assert.ok(
      String(standardOver5.data.error || '').includes('5 ميجابايت'),
      `Non-restore 413 must mention 5MB limit in Arabic, got: ${JSON.stringify(standardOver5.data)}`,
    );

    const exportEncOver5 = await rawJsonRequestEarlyStatus('/api/backup/export-encrypted', over5MbLen, ownerToken);
    assert.equal(exportEncOver5.status, 413, 'Non-restore route /api/backup/export-encrypted must stay at 5MB');
    console.log('✔ Non-restore routes strictly keep the 5MB limit with Arabic 413 message');

    // 4. Seed realistic financial data + bulk records so the tenant backup is strictly > 5MB
    const cust = await api('/api/parties', {
      method: 'POST',
      token: ownerToken,
      body: { type: 'customer', name: 'عميل رئيسي كبير', creditLimit: 50000, opening: 1200.5 },
    });
    assert.equal(cust.status, 200);
    const custId = String(cust.data.party.id);

    const sup = await api('/api/parties', {
      method: 'POST',
      token: ownerToken,
      body: { type: 'supplier', name: 'مورد رئيسي كبير', creditLimit: 30000, opening: 0 },
    });
    assert.equal(sup.status, 200);
    const supId = String(sup.data.party.id);

    const item = await api('/api/inventory/items', {
      method: 'POST',
      token: ownerToken,
      body: { name: 'صنف رئيسي اختباري', price: 150.25, cost: 90.1 },
    });
    assert.equal(item.status, 200);
    const itemId = String(item.data.item.id);

    const purRes = await api('/api/docs/post', {
      method: 'POST',
      token: ownerToken,
      body: {
        kind: 'purchase',
        partyId: supId,
        payMethod: 'credit',
        taxKind: 'zero',
        lines: [{ itemId, qty: 20, price: 90.1, discount: 0 }],
      },
    });
    assert.equal(purRes.status, 200);

    const saleRes = await api('/api/docs/post', {
      method: 'POST',
      token: ownerToken,
      body: {
        kind: 'sale',
        partyId: custId,
        payMethod: 'credit',
        taxKind: 'zero',
        lines: [{ itemId, qty: 10, price: 150.25, discount: 0 }],
      },
    });
    assert.equal(saleRes.status, 200);

    const recRes = await api('/api/docs/post', {
      method: 'POST',
      token: ownerToken,
      body: { kind: 'receipt', partyId: custId, amount: 500.75, payMethod: 'cash' },
    });
    assert.equal(recRes.status, 200);

    // Insert bulk parties directly into SQLite to exceed 5MB JSON (approx ~6.5MB plain JSON, ~8.7MB encrypted)
    db = new Database(DB_PATH);
    const now = new Date().toISOString();
    const noteChunk = 'بيانات عميل مفصلة للاختبار الحقيقي لحجم النسخة الاحتياطية وتجاوز حد الخمسة ميجابايت. '.repeat(22);
    const insertParty = db.prepare(
      `INSERT INTO parties (id, tenant_id, type, name, phone, email, address, credit_limit, opening, active, created_at)
       VALUES (?, ?, 'customer', ?, ?, '', ?, ?, ?, 1, ?)`,
    );
    const insertBulk = db.transaction(() => {
      for (let i = 1; i <= 2200; i++) {
        insertParty.run(
          `${tenantId}-bulk-p-${i}`,
          tenantId,
          `عميل ضخم ${i}`,
          `0500${String(i).padStart(6, '0')}`,
          noteChunk,
          (i % 10) * 10000, // minor units (SAR * 100)
          (i % 5) * 2550,   // minor units (SAR * 100)
          now,
        );
      }
    });
    insertBulk();

    const baseline = getTenantSnapshotMetrics(db, tenantId);
    assert.equal(
      baseline.journalTotals.totalDebit,
      baseline.journalTotals.totalCredit,
      'Baseline trial balance must be strictly balanced',
    );
    db.close();
    db = null;

    // 5. Export plain backup (>5MB) and verify headers
    const plainExport = await api('/api/backup/export', { token: ownerToken });
    assert.equal(plainExport.status, 200);
    const plainBytes = Buffer.byteLength(plainExport.rawText, 'utf8');
    assert.ok(plainBytes > 5 * 1024 * 1024, `Expected plain backup > 5MB, got ${(plainBytes / (1024 * 1024)).toFixed(2)} MB`);
    assert.equal(Number(plainExport.headers.get(BACKUP_SIZE_HEADER)), plainBytes);
    assert.equal(Number(plainExport.headers.get(BACKUP_LIMIT_HEADER)), RESTORE_MAX_BYTES);
    assert.equal(plainExport.headers.get(BACKUP_EXCEEDS_LIMIT_HEADER), null);
    console.log(`✔ Plain backup exported: ${(plainBytes / (1024 * 1024)).toFixed(2)} MB (> 5 MB)`);

    // 6. Export encrypted backup (>5MB) and verify headers + size metadata
    const backupPw = 'BigBackupStrong#2026!';
    const encExport = await api('/api/backup/export-encrypted', {
      method: 'POST',
      token: ownerToken,
      body: { password: backupPw },
    });
    assert.equal(encExport.status, 200);
    const envelopeJson = JSON.stringify(encExport.data.envelope);
    const encBytes = Buffer.byteLength(envelopeJson, 'utf8');
    assert.ok(encBytes > plainBytes, 'Encrypted base64 envelope should be larger than plain JSON');
    assert.equal(encExport.data.sizeBytes, encBytes);
    assert.equal(encExport.data.exceedsRestoreLimit, false);
    assert.equal(Number(encExport.headers.get(BACKUP_SIZE_HEADER)), encBytes);
    console.log(`✔ Encrypted backup exported: ${(encBytes / (1024 * 1024)).toFixed(2)} MB (> 5 MB)`);

    // 7. Mutate live DB (add extra customer & extra invoice changing counts and balances)
    const extraCust = await api('/api/parties', {
      method: 'POST',
      token: ownerToken,
      body: { type: 'customer', name: 'عميل مضاف بعد النسخة الكبيرة', creditLimit: 9999, opening: 333 },
    });
    assert.equal(extraCust.status, 200);
    const extraCustId = String(extraCust.data.party.id);
    const extraSale = await api('/api/docs/post', {
      method: 'POST',
      token: ownerToken,
      body: {
        kind: 'sale',
        partyId: extraCustId,
        payMethod: 'credit',
        taxKind: 'zero',
        lines: [{ itemId, qty: 2, price: 150.25, discount: 0 }],
      },
    });
    assert.equal(extraSale.status, 200);

    // 8. Restore plain >5MB backup and verify exact counts & balances match baseline
    const plainRestore = await api('/api/backup/restore', {
      method: 'POST',
      token: ownerToken,
      rawBody: plainExport.rawText,
    });
    assert.equal(plainRestore.status, 200, `Plain >5MB restore failed: ${JSON.stringify(plainRestore.data)}`);
    assert.ok(plainRestore.data.restored >= baseline.counts.parties + baseline.counts.docs);

    db = new Database(DB_PATH);
    const afterPlain = getTenantSnapshotMetrics(db, tenantId);
    assert.deepEqual(afterPlain, baseline, 'Counts and ALL balances after plain >5MB restore must match baseline exactly');
    assert.equal(
      db.prepare('SELECT id FROM parties WHERE id = ?').get(extraCustId),
      undefined,
      'Extra customer added after backup must be removed after restore',
    );
    db.close();
    db = null;
    console.log('✔ Plain >5MB backup restored with EXACT matching counts & balances');

    // 9. Mutate again, restore encrypted >5MB backup, and verify exact counts & balances match baseline
    const extraCust2 = await api('/api/parties', {
      method: 'POST',
      token: ownerToken,
      body: { type: 'customer', name: 'عميل مضاف قبل الاستعادة المشفرة', creditLimit: 5000, opening: 100 },
    });
    assert.equal(extraCust2.status, 200);

    const encRestore = await api('/api/backup/restore', {
      method: 'POST',
      token: ownerToken,
      body: { envelope: encExport.data.envelope, password: backupPw },
    });
    assert.equal(encRestore.status, 200, `Encrypted >5MB restore failed: ${JSON.stringify(encRestore.data)}`);
    assert.equal(encRestore.data.isEncrypted, true);

    db = new Database(DB_PATH);
    const afterEnc = getTenantSnapshotMetrics(db, tenantId);
    assert.deepEqual(afterEnc, baseline, 'Counts and ALL balances after encrypted >5MB restore must match baseline exactly');
    assert.equal(
      db.prepare('SELECT id FROM parties WHERE id = ?').get(String(extraCust2.data.party.id)),
      undefined,
      'Extra customer added before encrypted restore must be removed',
    );
    db.close();
    db = null;
    console.log('✔ Encrypted >5MB backup restored with EXACT matching counts & balances');

    // 10. Verify export size warnings trigger when encrypted or plain export exceeds 50MB
    db = new Database(DB_PATH);
    const hugeNote = 'X'.repeat(1024 * 1024); // 1 MB ASCII
    const insHuge = db.prepare(
      `INSERT INTO parties (id, tenant_id, type, name, phone, email, address, credit_limit, opening, active, created_at)
       VALUES (?, ?, 'customer', ?, '', '', ?, 0, 0, 1, ?)`,
    );
    const insertHugeTx = db.transaction((from: number, to: number) => {
      for (let i = from; i <= to; i++) {
        insHuge.run(`${tenantId}-huge-${i}`, tenantId, `حجم-${i}`, hugeNote, now);
      }
    });
    // Plain ~40MB (already > 50MB once base64-encoded for encrypted export)
    insertHugeTx(1, 14);
    db.close();
    db = null;

    const hugeEncExport = await api('/api/backup/export-encrypted', {
      method: 'POST',
      token: ownerToken,
      body: { password: backupPw },
    });
    assert.equal(hugeEncExport.status, 200);
    assert.equal(hugeEncExport.data.exceedsRestoreLimit, true, 'Encrypted export >50MB must flag exceedsRestoreLimit=true');
    assert.equal(hugeEncExport.headers.get(BACKUP_EXCEEDS_LIMIT_HEADER), '1');
    assert.ok(String(hugeEncExport.data.sizeWarning || '').includes('يتجاوز الحد الأقصى'));
    assert.ok(String(hugeEncExport.data.warning || '').includes('نسيانها'));
    console.log(
      `✔ Encrypted export >50MB (${(Number(hugeEncExport.data.sizeBytes) / (1024 * 1024)).toFixed(2)} MB) returns size warning & header`,
    );

    db = new Database(DB_PATH);
    const insHuge2 = db.prepare(
      `INSERT INTO parties (id, tenant_id, type, name, phone, email, address, credit_limit, opening, active, created_at)
       VALUES (?, ?, 'customer', ?, '', '', ?, 0, 0, 1, ?)`,
    );
    db.transaction(() => {
      for (let i = 15; i <= 26; i++) {
        insHuge2.run(`${tenantId}-huge-${i}`, tenantId, `حجم-${i}`, hugeNote, now);
      }
    })();
    db.close();
    db = null;

    const hugeExport = await api('/api/backup/export', { token: ownerToken });
    assert.equal(hugeExport.status, 200);
    const hugeBytes = Buffer.byteLength(hugeExport.rawText, 'utf8');
    assert.ok(hugeBytes > RESTORE_MAX_BYTES, `Expected huge export > 50MB, got ${(hugeBytes / (1024 * 1024)).toFixed(2)} MB`);
    assert.equal(hugeExport.headers.get(BACKUP_EXCEEDS_LIMIT_HEADER), '1', 'Export >50MB must set X-Orvex-Backup-Exceeds-Limit: 1');
    assert.equal(Number(hugeExport.headers.get(BACKUP_SIZE_HEADER)), hugeBytes);
    assert.equal(Number(hugeExport.headers.get(BACKUP_LIMIT_HEADER)), RESTORE_MAX_BYTES);
    console.log(`✔ Plain export >50MB (${(hugeBytes / (1024 * 1024)).toFixed(2)} MB) correctly sets exceed-limit warning header`);

    console.log('=== ALL BACKUP SIZE LIMIT & >5MB ROUND-TRIP TESTS PASSED ===');
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
    await stopServer();
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
