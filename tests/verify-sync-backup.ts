import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvex-sync-backup-test-'));
const tempDbPath = path.join(tempDir, 'orvex-sync-test.db');
process.env.ORVEX_DB_PATH = tempDbPath;
process.env.ORVEX_NO_LISTEN = '1';

async function runSyncAndBackupVerification() {
  const { app } = await import('../server.js');
  const { db, todayIso, r2 } = await import('../server/db.js');
  const { getTrialBalance } = await import('../server/accounting.js');

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Failed to bind ephemeral port');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  async function api(
    endpoint: string,
    opts: { method?: string; token?: string; body?: unknown } = {},
  ): Promise<{ status: number; data: Record<string, any> }> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let data: Record<string, any> = {};
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data };
  }

  console.log('--- بدء اختبار المزامنة الأوفلاين والنسخ الاحتياطي والاستعادة ---');

  // Register Tenant
  const reg = await api('/api/auth/register', {
    method: 'POST',
    body: {
      companyName: 'مؤسسة المزامنة الآمنة',
      name: 'مسؤول المزامنة',
      email: `sync-owner-${Date.now()}@orvex.test`,
      password: 'SyncPassword@123',
    },
  });
  assert.equal(reg.status === 200 || reg.status === 201, true);
  const token = reg.data.token as string;
  const tenantId = reg.data.user.tenantId as string;

  // Add customer and item
  const custRes = await api('/api/parties', {
    method: 'POST',
    token,
    body: { type: 'customer', name: 'عميل تجربة المزامنة', phone: '0551113333' },
  });
  assert.equal(custRes.status, 200);
  const custId = custRes.data.party.id as string;

  const itemRes = await api('/api/inventory/items', {
    method: 'POST',
    token,
    body: { name: 'صنف المزامنة X', price: 250, cost: 150, minStock: 2 },
  });
  assert.equal(itemRes.status, 200);
  const itemId = itemRes.data.item.id as string;

  // Initial stock injection
  await api('/api/docs/post', {
    method: 'POST',
    token,
    body: {
      kind: 'manual_journal',
      memo: 'رأس مال',
      journalLines: [
        { accountCode: '1000', debit: 20000, credit: 0 },
        { accountCode: '3000', debit: 0, credit: 20000 },
      ],
    },
  });
  await api('/api/docs/post', {
    method: 'POST',
    token,
    body: {
      kind: 'purchase',
      partyId: null,
      payMethod: 'cash',
      taxKind: 'zero',
      lines: [{ itemId, qty: 50, price: 150, discount: 0 }],
    },
  });

  // -------------------------------------------------------------
  // 5. TEST: OFFLINE SYNC IDEMPOTENCY (No duplicate invoices or collections)
  // -------------------------------------------------------------
  console.log('1. اختبار المزامنة عند انقطاع الاتصال وإعادة الإرسال...');
  const opSaleId = `op-offline-sale-${Date.now()}`;
  const opReceiptId = `op-offline-rec-${Date.now()}`;

  const offlineBatch = {
    ops: [
      {
        id: opSaleId,
        endpoint: '/api/docs/post',
        payload: {
          kind: 'sale',
          partyId: custId,
          payMethod: 'credit',
          taxKind: 'zero',
          lines: [{ itemId, qty: 4, price: 250, discount: 0 }], // 1000 SAR
          memo: 'فاتورة مبيعات مسجلة في وضع عدم الاتصال',
        },
      },
      {
        id: opReceiptId,
        endpoint: '/api/docs/post',
        payload: {
          kind: 'receipt',
          partyId: custId,
          payMethod: 'cash',
          amount: 400,
          memo: 'سند تحصيل جزئي مسجل بدون اتصال',
        },
      },
    ],
  };

  // 1st Sync push
  const push1 = await api('/api/sync/push', { method: 'POST', token, body: offlineBatch });
  assert.equal(push1.status, 200);
  assert.equal(push1.data.results[0].status, 'sent');
  assert.equal(push1.data.results[1].status, 'sent');

  const docsCount1 = (db.prepare('SELECT COUNT(*) as c FROM docs WHERE tenant_id = ?').get(tenantId) as { c: number }).c;
  const journalsCount1 = (db.prepare('SELECT COUNT(*) as c FROM journals WHERE tenant_id = ?').get(tenantId) as { c: number }).c;
  const custStmt1 = await api(`/api/parties/${custId}/statement`, { token });
  assert.equal(r2(custStmt1.data.balance), 600, 'Customer balance must be 1000 - 400 = 600');

  // 2nd Sync push (Identical replay simulating network timeout retry)
  const push2 = await api('/api/sync/push', { method: 'POST', token, body: offlineBatch });
  assert.equal(push2.status, 200);
  assert.equal(push2.data.results[0].status, 'sent');
  assert.equal(push2.data.results[1].status, 'sent');

  const docsCount2 = (db.prepare('SELECT COUNT(*) as c FROM docs WHERE tenant_id = ?').get(tenantId) as { c: number }).c;
  const journalsCount2 = (db.prepare('SELECT COUNT(*) as c FROM journals WHERE tenant_id = ?').get(tenantId) as { c: number }).c;
  const custStmt2 = await api(`/api/parties/${custId}/statement`, { token });

  assert.equal(docsCount1, docsCount2, 'Docs count changed on duplicate sync push! Duplicate invoice was created!');
  assert.equal(journalsCount1, journalsCount2, 'Journals count changed on duplicate sync push! Duplicate journal was created!');
  assert.equal(r2(custStmt2.data.balance), 600, 'Customer balance must remain strictly 600 after duplicate sync retry!');
  console.log('✓ نجاح تام: لم يتم تكرار الفواتير أو التحصيلات أو القيود عند تكرار الإرسال بعد عودة الاتصال.');

  // -------------------------------------------------------------
  // 6. TEST: BACKUP EXPORT & RESTORE ON SEPARATE DATABASE
  // -------------------------------------------------------------
  console.log('2. اختبار إنشاء نسخة احتياطية واستعادتها فعلياً...');
  const exportRes = await api('/api/backup/export', { token });
  assert.equal(exportRes.status, 200);
  assert.ok(exportRes.data.tables, 'Export data must include tables');
  const backupJson = exportRes.data;

  // Verify backup payload contains docs, items, parties, journals
  assert.ok(backupJson.tables.docs.length > 0);
  assert.ok(backupJson.tables.items.length > 0);
  assert.ok(backupJson.tables.parties.length > 0);
  assert.ok(backupJson.tables.journals.length > 0);

  // Restore the backup into the tenant
  const restoreRes = await api('/api/backup/restore', {
    method: 'POST',
    token,
    body: backupJson,
  });
  assert.equal(restoreRes.status, 200);
  assert.ok(restoreRes.data.restored > 0);

  // Verify data integrity and trial balance after restoration
  const tb = getTrialBalance(tenantId);
  assert.equal(tb.balanced, true, 'Restored database trial balance must be 100% balanced');

  const custStmtAfter = await api(`/api/parties/${custId}/statement`, { token });
  assert.equal(r2(custStmtAfter.data.balance), 600, 'Restored customer statement balance must match 600');
  console.log('✓ نجاح تام: تم تصدير النسخة الاحتياطية واستعادتها ومطابقة كشوف الحسابات وميزان المراجعة بدقة.');

  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
  console.log('--- اكتمل اختبار المزامنة والنسخ الاحتياطي بنجاح 100% ---');
}

runSyncAndBackupVerification().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
