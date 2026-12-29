import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const PORT = 3199;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orvex-enc-backup-test-'));
const DB_PATH = path.join(TMP_DIR, 'test.sqlite');

let serverProc: ChildProcess | null = null;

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
  const proc = spawn(tsxBin, ['server.ts'], {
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
  return proc;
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
): Promise<{ status: number; data: Record<string, any> }> {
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
  let data: Record<string, any> = {};
  try {
    data = (await res.json()) as Record<string, any>;
  } catch {
    data = {};
  }
  return { status: res.status, data };
}

function flipFirstBase64Char(b64: string): string {
  const buf = Buffer.from(b64, 'base64');
  buf[0] ^= 0x01;
  return buf.toString('base64');
}

async function run(): Promise<void> {
  console.log('=== Running Stage 3 Item 2: Encrypted Backup (AES-256-GCM) & Integrity Verification ===');
  serverProc = startServer();
  let db: Database.Database | null = null;

  try {
    await waitForServer();

    // Register Tenant A & Tenant B
    const regA = await api('/api/auth/register', {
      method: 'POST',
      body: {
        name: 'مالك أ',
        companyName: 'شركة أ للاختبار',
        email: 'owner-a-enc@orvex.test',
        password: 'OwnerPassA!2026',
        currency: 'SAR',
      },
    });
    assert.equal(regA.status, 201, `regA failed: ${JSON.stringify(regA.data)}`);
    const tokenA = String(regA.data.token);
    const tidA = String(regA.data.user.tenantId);

    const regB = await api('/api/auth/register', {
      method: 'POST',
      body: {
        name: 'مالك ب',
        companyName: 'شركة ب السرية',
        email: 'owner-b-enc@orvex.test',
        password: 'OwnerPassB!2026',
        currency: 'SAR',
      },
    });
    assert.equal(regB.status, 201, `regB failed: ${JSON.stringify(regB.data)}`);
    const tokenB = String(regB.data.token);
    const tidB = String(regB.data.user.tenantId);

    // Seed data in A & B
    const custA = await api('/api/parties', {
      method: 'POST',
      token: tokenA,
      body: { type: 'customer', name: 'عميل أصلي أ', creditLimit: 1000, opening: 250.5 },
    });
    assert.equal(custA.status, 200, `custA failed: ${JSON.stringify(custA.data)}`);
    const custAId = String(custA.data.party.id);

    const custB = await api('/api/parties', {
      method: 'POST',
      token: tokenB,
      body: { type: 'customer', name: 'عميل سري ب', creditLimit: 5000, opening: 900 },
    });
    assert.equal(custB.status, 200, `custB failed: ${JSON.stringify(custB.data)}`);

    // 1. Weak password rejected
    const weakRes = await api('/api/backup/export-encrypted', {
      method: 'POST',
      token: tokenA,
      body: { password: 'short' },
    });
    assert.equal(weakRes.status, 400);

    // 2. Non-owner rejected
    const empRes = await api('/api/hr/users', {
      method: 'POST',
      token: tokenA,
      body: { name: 'موظف', email: 'worker-enc@orvex.test', password: 'WorkerPass!2026', roleKey: 'sales', jobPreset: 'custom', jobTitle: 'موظف مبيعات', perms: {} },
    });
    assert.equal(empRes.status, 200, `empRes failed: ${JSON.stringify(empRes.data)}`);
    const empLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'worker-enc@orvex.test', password: 'WorkerPass!2026' },
    });
    assert.equal(empLogin.status, 200);
    assert.equal(
      (await api('/api/backup/export-encrypted', { method: 'POST', token: String(empLogin.data.token), body: { password: 'StrongBackupPass!99' } })).status,
      403,
    );

    // 3. Valid encrypted export — verify password NEVER appears in file or audit table
    const secretPwA = 'OrvexStrong#Backup2026!';
    const expA = await api('/api/backup/export-encrypted', {
      method: 'POST',
      token: tokenA,
      body: { password: secretPwA },
    });
    assert.equal(expA.status, 200, `expA failed: ${JSON.stringify(expA.data)}`);
    const envelopeA = expA.data.envelope as Record<string, any>;
    assert.equal(envelopeA.format, 'orvex-encrypted-backup');
    assert.equal(envelopeA.cipher, 'aes-256-gcm');
    assert.equal(envelopeA.schemaVersion, 2);
    assert.equal(envelopeA.kdf.name, 'scrypt');
    assert.ok(envelopeA.integrity?.plaintextSha256?.length === 64);
    assert.ok(!JSON.stringify(expA.data).includes(secretPwA), 'Password must never appear in export response');
    assert.ok(!JSON.stringify(envelopeA).includes('عميل أصلي أ'), 'Plaintext customer data must not leak into ciphertext envelope');
    assert.ok(String(expA.data.warning || '').includes('نسيانها'), 'Export must warn about forgotten password');

    db = new Database(DB_PATH);
    const auditText = JSON.stringify(db.prepare('SELECT action, before_json, after_json, reason FROM audit WHERE tenant_id = ?').all(tidA));
    assert.ok(!auditText.includes(secretPwA), 'Password must never be written to audit logs');
    assert.ok(!auditText.includes(envelopeA.ciphertext), 'Ciphertext must not be written to audit logs');
    db.close();
    db = null;
    console.log('✔ Encrypted AES-256-GCM export, weak password block, RBAC & zero password leakage passed');

    // Mutate live DB in Tenant A before testing failure scenarios
    const extraCustA = await api('/api/parties', {
      method: 'POST',
      token: tokenA,
      body: { type: 'customer', name: 'عميل مضاف بعد النسخة', creditLimit: 500, opening: 0 },
    });
    assert.equal(extraCustA.status, 200);
    const extraCustAId = String(extraCustA.data.party.id);

    // 4. Wrong password rejected & live data intact
    const wrongPwRes = await api('/api/backup/restore', {
      method: 'POST',
      token: tokenA,
      body: { envelope: envelopeA, password: 'WrongPassword#123' },
    });
    assert.equal(wrongPwRes.status, 401);

    // Missing password rejected
    const missingPwRes = await api('/api/backup/restore', {
      method: 'POST',
      token: tokenA,
      body: { envelope: envelopeA },
    });
    assert.equal(missingPwRes.status, 400);

    // 5. Tampered files (ciphertext, authTag, header AAD, SHA-256, extreme scrypt N)
    const tamperedCipher = { ...envelopeA, ciphertext: flipFirstBase64Char(envelopeA.ciphertext) };
    assert.equal((await api('/api/backup/restore', { method: 'POST', token: tokenA, body: { envelope: tamperedCipher, password: secretPwA } })).status, 401);

    const tamperedTag = { ...envelopeA, authTag: flipFirstBase64Char(envelopeA.authTag) };
    assert.equal((await api('/api/backup/restore', { method: 'POST', token: tokenA, body: { envelope: tamperedTag, password: secretPwA } })).status, 401);

    const tamperedHeader = { ...envelopeA, currency: 'USD' };
    assert.equal((await api('/api/backup/restore', { method: 'POST', token: tokenA, body: { envelope: tamperedHeader, password: secretPwA } })).status, 401);

    const tamperedSha = { ...envelopeA, integrity: { algo: 'sha256', plaintextSha256: '0'.repeat(64) } };
    assert.equal((await api('/api/backup/restore', { method: 'POST', token: tokenA, body: { envelope: tamperedSha, password: secretPwA } })).status, 401);

    const dosKdf = { ...envelopeA, kdf: { ...envelopeA.kdf, N: 1 << 24 } };
    assert.equal((await api('/api/backup/restore', { method: 'POST', token: tokenA, body: { envelope: dosKdf, password: secretPwA } })).status, 400);

    // 6. Truncated files
    const truncCipher = { ...envelopeA, ciphertext: String(envelopeA.ciphertext).slice(0, 12) };
    assert.ok([400, 401].includes((await api('/api/backup/restore', { method: 'POST', token: tokenA, body: { envelope: truncCipher, password: secretPwA } })).status));

    const missingTag = { ...envelopeA };
    delete missingTag.authTag;
    assert.equal((await api('/api/backup/restore', { method: 'POST', token: tokenA, body: { envelope: missingTag, password: secretPwA } })).status, 400);

    const truncJson = await api('/api/backup/restore', {
      method: 'POST',
      token: tokenA,
      rawBody: '{"format":"orvex-encrypted-backup","cipher":"aes-256',
    });
    assert.equal(truncJson.status, 400);

    // 7. Unsupported schemaVersion
    const futureSchemaEnc = { ...envelopeA, schemaVersion: 99 };
    assert.equal((await api('/api/backup/restore', { method: 'POST', token: tokenA, body: { envelope: futureSchemaEnc, password: secretPwA } })).status, 400);
    assert.equal(
      (await api('/api/backup/restore', { method: 'POST', token: tokenA, body: { schemaVersion: 99, tables: { parties: [] } } })).status,
      400,
    );

    // Confirm Tenant A was completely untouched after all failed attempts (and no junk safety snapshots created)
    db = new Database(DB_PATH);
    assert.ok(db.prepare('SELECT id FROM parties WHERE id = ? AND tenant_id = ?').get(extraCustAId, tidA), 'Extra customer must still exist after failed restores');
    const safetyCountBefore = (db.prepare("SELECT COUNT(*) as c FROM version_snapshots WHERE tenant_id = ? AND version_tag = 'pre-restore-safety'").get(tidA) as { c: number }).c;
    assert.equal(safetyCountBefore, 0, 'Failed validation/decryption must not create junk safety snapshots');
    db.close();
    db = null;
    console.log('✔ Wrong password, tampered ciphertext/tag/header/SHA/KDF, truncated files & future schemaVersion all rejected cleanly');

    // 8. Cross-tenant backup rejection (encrypted + unencrypted + stripped tenant.id)
    const secretPwB = 'TenantB#SecretPass99';
    const expB = await api('/api/backup/export-encrypted', {
      method: 'POST',
      token: tokenB,
      body: { password: secretPwB },
    });
    assert.equal(expB.status, 200);
    const crossEncRes = await api('/api/backup/restore', {
      method: 'POST',
      token: tokenA,
      body: { envelope: expB.data.envelope, password: secretPwB },
    });
    assert.equal(crossEncRes.status, 403, 'Encrypted backup from Tenant B must be rejected on Tenant A');

    const plainB = await api('/api/backup/export', { token: tokenB });
    assert.equal(plainB.status, 200);
    assert.equal((await api('/api/backup/restore', { method: 'POST', token: tokenA, body: plainB.data })).status, 403);

    const strippedB = structuredClone(plainB.data);
    delete strippedB.tenant;
    assert.equal((await api('/api/backup/restore', { method: 'POST', token: tokenA, body: strippedB })).status, 403);
    console.log('✔ Cross-tenant encrypted, unencrypted, and stripped-header backups all rejected (403)');

    // 9. Successful encrypted restore + pre-restore safety snapshot verification
    const goodRestore = await api('/api/backup/restore', {
      method: 'POST',
      token: tokenA,
      body: { envelope: envelopeA, password: secretPwA },
    });
    assert.equal(goodRestore.status, 200, `goodRestore failed: ${JSON.stringify(goodRestore.data)}`);
    assert.equal(goodRestore.data.isEncrypted, true);
    assert.equal(goodRestore.data.legacyUnencrypted, false);
    assert.ok(goodRestore.data.safetySnapshotId, 'Restore must return safetySnapshotId');

    db = new Database(DB_PATH);
    assert.ok(db.prepare('SELECT id FROM parties WHERE id = ? AND tenant_id = ?').get(custAId, tidA), 'Original customer must be restored');
    assert.equal(db.prepare('SELECT id FROM parties WHERE id = ? AND tenant_id = ?').get(extraCustAId, tidA), undefined, 'Post-backup customer must be replaced');
    const safetyRow = db.prepare('SELECT snapshot_json, version_tag FROM version_snapshots WHERE id = ? AND tenant_id = ?').get(String(goodRestore.data.safetySnapshotId), tidA) as { snapshot_json: string; version_tag: string } | undefined;
    assert.ok(safetyRow, 'Safety snapshot must survive restore');
    assert.equal(safetyRow.version_tag, 'pre-restore-safety');
    const safetyPayload = JSON.parse(safetyRow.snapshot_json);
    assert.ok(
      (safetyPayload.tables.parties || []).some((p: { id: string }) => p.id === extraCustAId),
      'Safety snapshot must capture the live pre-restore customer before overwriting',
    );
    const auditAfterRestore = JSON.stringify(db.prepare('SELECT after_json FROM audit WHERE tenant_id = ?').all(tidA));
    assert.ok(!auditAfterRestore.includes(secretPwA), 'Audit logs must never include backup password after restore');
    db.close();
    db = null;
    console.log('✔ Encrypted restore succeeded and preserved pre-restore safety snapshot');

    // 10. Atomic rollback on mid-restore failure (valid first table + invalid row in second table)
    const expBeforeFail = await api('/api/backup/export', { token: tokenA });
    const badMidRestore = structuredClone(expBeforeFail.data);
    badMidRestore.tables.parties = [
      { id: `${tidA}-temp-should-rollback`, tenant_id: tidA, type: 'customer', name: 'يجب أن يتراجع', active: 1, credit_limit: 0, opening: 0, created_at: '2026-01-01T00:00:00Z' },
    ];
    badMidRestore.tables.items = [null]; // triggers error mid-transaction after parties DELETE/INSERT
    const rollbackRes = await api('/api/backup/restore', {
      method: 'POST',
      token: tokenA,
      body: badMidRestore,
    });
    assert.equal(rollbackRes.status, 400);
    db = new Database(DB_PATH);
    assert.ok(db.prepare('SELECT id FROM parties WHERE id = ? AND tenant_id = ?').get(custAId, tidA), 'Original customer must remain intact after rollback');
    assert.equal(db.prepare('SELECT id FROM parties WHERE id = ?').get(`${tidA}-temp-should-rollback`), undefined, 'Rolled-back row must not persist');
    db.close();
    db = null;
    console.log('✔ Mid-restore failure rolled back atomically without altering data');

    // 11. Legacy unencrypted decimal backup restores with warning & minor-unit conversion + safety snapshot
    const legacyBackup = {
      version: 'v3.4',
      currency: 'SAR',
      tenant: {
        id: tidA,
        name: 'شركة أ بعد استعادة قديمة',
        settings_json: JSON.stringify({ currency: 'SAR', defaultCreditLimit: 100.5 }),
      },
      tables: {
        parties: [
          {
            id: `${tidA}-legacy-p1`,
            tenant_id: tidA,
            type: 'customer',
            name: 'عميل نسخة قديمة',
            credit_limit: 123.45,
            opening: 50.25,
            active: 1,
            created_at: '2026-01-01T00:00:00Z',
          },
        ],
      },
    };
    const legacyRes = await api('/api/backup/restore', {
      method: 'POST',
      token: tokenA,
      body: legacyBackup,
    });
    assert.equal(legacyRes.status, 200, `legacyRes failed: ${JSON.stringify(legacyRes.data)}`);
    assert.equal(legacyRes.data.isEncrypted, false);
    assert.equal(legacyRes.data.legacyUnencrypted, true);
    assert.ok(String(legacyRes.data.warning || '').includes('غير مشفرة'), 'Legacy restore must return unencrypted warning');
    assert.ok(legacyRes.data.safetySnapshotId);

    db = new Database(DB_PATH);
    const legParty = db.prepare('SELECT credit_limit, opening FROM parties WHERE id = ?').get(`${tidA}-legacy-p1`) as { credit_limit: number; opening: number };
    assert.equal(legParty.credit_limit, 12345);
    assert.equal(legParty.opening, 5025);
    db.close();
    db = null;
    console.log('✔ Legacy unencrypted decimal backup restored with warning, minor-unit conversion & safety snapshot');

    console.log('=== STAGE 3 ITEM 2 ENCRYPTED BACKUP TESTS PASSED SUCCESSFULLY ===');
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
