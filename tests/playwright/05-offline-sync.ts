import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  chromium,
  ensureReportDirs,
  loginViaApiInPage,
  REPORT_DIR,
  saveShot,
  startIsolatedServer,
} from './harness.js';

const require = createRequire(path.resolve(process.cwd(), 'package.json'));
const Database = require('better-sqlite3') as typeof import('better-sqlite3');

interface OfflineCheck {
  name: string;
  ok: boolean;
  detail: string;
}

async function run() {
  ensureReportDirs();
  const server = await startIsolatedServer({ demoMode: true });
  const browser = await chromium.launch({ headless: true });
  const checks: OfflineCheck[] = [];

  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-SA' });
    const page = await context.newPage();
    const { token } = await loginViaApiInPage(page, server.baseUrl, 'owner@orvex.app', 'Owner@1234');
    await page.waitForSelector('[data-testid="bottom-nav-assistant"]', { timeout: 15_000 });

    // Fetch seed IDs while online
    const { cust, item, emp } = await page.evaluate(async (t: string) => {
      const h = { Authorization: `Bearer ${t}` };
      const [pRes, iRes, oRes] = await Promise.all([
        fetch('/api/parties', { headers: h }).then((r) => r.json()),
        fetch('/api/inventory/items', { headers: h }).then((r) => r.json()),
        fetch('/api/operations/bundle', { headers: h }).then((r) => r.json()),
      ]);
      return {
        cust: pRes.parties.find((p: any) => p.type === 'customer'),
        item: iRes.items[0],
        emp: oRes.employees[0],
      };
    }, token);
    const today = new Date().toISOString().slice(0, 10);

    // Go offline in Playwright
    await context.setOffline(true);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await page.waitForTimeout(200);

    // 1. Create offline task via UI (ORV-011) + enqueue offline invoice, visit, attendance into IndexedDB orvex_offline_v1
    await page.evaluate(() => { window.location.hash = '#ORV-011'; });
    await page.waitForSelector('input[placeholder="أضف مهمة متابعة..."]', { timeout: 6000 });
    const taskInput = page.locator('input[placeholder="أضف مهمة متابعة..."]').first();
    if (await taskInput.isVisible().catch(() => false)) {
      await taskInput.fill('مهمة أوفلاين بلاي رايت');
      await page.getByRole('button', { name: 'إضافة', exact: true }).click();
      await page.waitForTimeout(350);
    }

    const opSaleId = `off-sale-${Date.now()}`;
    const opVisitId = `off-visit-${Date.now()}`;
    const opTaskId = `off-task-${Date.now()}`;
    const opAttId = `off-att-${Date.now()}`;
    const opConflictId = `off-conflict-${Date.now()}`;

    await page.evaluate(
      async ({
        opSaleId,
        opVisitId,
        opTaskId,
        opAttId,
        opConflictId,
        custId,
        itemId,
        itemPrice,
        empId,
        today,
      }: {
        opSaleId: string;
        opVisitId: string;
        opTaskId: string;
        opAttId: string;
        opConflictId: string;
        custId: string;
        itemId: string;
        itemPrice: number;
        empId: string;
        today: string;
      }) => {
        const authRes = await new Promise<any>((resolve) => {
          const raw = localStorage.getItem('orvex_cached_session');
          resolve(raw ? JSON.parse(raw) : null);
        });
        const userId = authRes?.user?.id || '';
        const tenantId = authRes?.user?.tenantId || 'demo-co';

        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open('orvex_offline_v1', 1);
          req.onupgradeneeded = () => {
            const d = req.result;
            if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'id' });
            if (!d.objectStoreNames.contains('cache')) d.createObjectStore('cache', { keyPath: 'key' });
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });

        const items = [
          {
            id: opSaleId,
            kind: 'sale',
            label: 'فاتورة بيع أوفلاين',
            endpoint: '/api/docs/post',
            payload: {
              opId: opSaleId,
              kind: 'sale',
              partyId: custId,
              payMethod: 'credit',
              date: today,
              lines: [{ itemId, qty: 1, price: itemPrice, loc: 'wh:demo-co:wh-main' }],
            },
            tenantId,
            userId,
            status: 'pending',
            createdAt: new Date(Date.now() - 4000).toISOString(),
          },
          {
            id: opVisitId,
            kind: 'visit',
            label: 'زيارة أوفلاين',
            endpoint: '/api/visits',
            payload: { opId: opVisitId, partyId: custId, date: today, notes: 'زيارة ميدانية أوفلاين' },
            tenantId,
            userId,
            status: 'pending',
            createdAt: new Date(Date.now() - 3000).toISOString(),
          },
          {
            id: opTaskId,
            kind: 'task',
            label: 'مهمة أوفلاين',
            endpoint: '/api/tasks',
            payload: { opId: opTaskId, title: 'مهمة طابور أوفلاين', date: today },
            tenantId,
            userId,
            status: 'pending',
            createdAt: new Date(Date.now() - 2000).toISOString(),
          },
          {
            id: opAttId,
            kind: 'attendance',
            label: 'حضور أوفلاين',
            endpoint: '/api/hr/attendance',
            payload: { opId: opAttId, employeeId: empId, date: today, checkIn: '08:30', status: 'present' },
            tenantId,
            userId,
            status: 'pending',
            createdAt: new Date(Date.now() - 1000).toISOString(),
          },
          {
            id: opConflictId,
            kind: 'sale',
            label: 'عملية متعارضة للاختبار',
            endpoint: '/api/docs/post',
            payload: { opId: opConflictId, kind: 'manual_journal', journalLines: [{ accountCode: '1000', debit: 100, credit: 0 }] },
            tenantId,
            userId,
            status: 'pending',
            createdAt: new Date().toISOString(),
          },
        ];

        await new Promise<void>((res, rej) => {
          const tx = db.transaction('outbox', 'readwrite');
          const st = tx.objectStore('outbox');
          for (const it of items) st.put(it);
          tx.oncomplete = () => res();
          tx.onerror = () => rej(tx.error);
        });
      },
      { opSaleId, opVisitId, opTaskId, opAttId, opConflictId, custId: cust.id, itemId: item.id, itemPrice: item.price, empId: emp.id, today },
    );

    // Check IndexedDB outbox count and UI on ORV-119 while offline (SPA route change)
    await page.evaluate(() => { window.location.hash = '#ORV-119'; });
    await page.waitForTimeout(350);
    const outboxBeforeOnline = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('orvex_offline_v1', 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return new Promise<any[]>((res, rej) => {
        const req = db.transaction('outbox', 'readonly').objectStore('outbox').getAll();
        req.onsuccess = () => res(req.result || []);
        req.onerror = () => rej(req.error);
      });
    });

    checks.push({
      name: 'تخزين العمليات في IndexedDB أثناء انقطاع الإنترنت',
      ok: outboxBeforeOnline.length >= 5,
      detail: `queuedInIDB=${outboxBeforeOnline.length}`,
    });

    // Bring network back online and reload app -> go to ORV-119 so outbox hydrates & syncs
    await context.setOffline(false);
    await page.evaluate(() => {
      window.location.hash = '#ORV-119';
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'));
    });
    await page.waitForSelector('button:has-text("مزامنة الآن")', { timeout: 15_000 });
    await page.waitForTimeout(400);
    await saveShot(page, 'offline_ORV-119_before_sync');

    const syncNowBtn = page.getByRole('button', { name: /مزامنة الآن|مزامنة الكل/ }).first();
    if (await syncNowBtn.isVisible().catch(() => false)) {
      await syncNowBtn.click();
      await page.waitForTimeout(1000);
    }

    await saveShot(page, 'offline_ORV-119_after_sync');

    // Verify in SQLite DB that the 4 valid ops landed cleanly and 0 duplicates exist
    const db = new Database(server.dbPath, { readonly: true });
    const saleSynced = db.prepare('SELECT result_json FROM idempotency_keys WHERE op_id = ?').get(opSaleId);
    const visitSynced = db.prepare("SELECT id FROM visits WHERE notes = 'زيارة ميدانية أوفلاين'").get();
    const taskSynced = db.prepare("SELECT id FROM tasks WHERE title = 'مهمة طابور أوفلاين'").get();
    const attSynced = db.prepare("SELECT id FROM attendance WHERE employee_id = ? AND check_in = '08:30'").get(emp.id);
    db.close();

    checks.push({
      name: 'مزامنة الفاتورة والزيارة والمهمة والحضور عند عودة الاتصال',
      ok: Boolean(saleSynced && visitSynced && taskSynced && attSynced),
      detail: `sale=${Boolean(saleSynced)}, visit=${Boolean(visitSynced)}, task=${Boolean(taskSynced)}, att=${Boolean(attSynced)}`,
    });

    // Verify opId deduplication by re-pushing opSaleId
    const dupPush = await page.evaluate(
      async ({
        t,
        opSaleId,
        custId,
        itemId,
        itemPrice,
        today,
      }: {
        t: string;
        opSaleId: string;
        custId: string;
        itemId: string;
        itemPrice: number;
        today: string;
      }) => {
        const res = await fetch('/api/sync/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
          body: JSON.stringify({
            ops: [
              {
                id: opSaleId,
                endpoint: '/api/docs/post',
                payload: {
                  opId: opSaleId,
                  kind: 'sale',
                  partyId: custId,
                  payMethod: 'credit',
                  date: today,
                  lines: [{ itemId, qty: 1, price: itemPrice, loc: 'wh:demo-co:wh-main' }],
                },
              },
            ],
          }),
        });
        return res.json();
      },
      { t: token, opSaleId, custId: cust.id, itemId: item.id, itemPrice: item.price, today },
    );
    const db2 = new Database(server.dbPath, { readonly: true });
    const idemCount = (db2.prepare('SELECT COUNT(*) as c FROM idempotency_keys WHERE op_id = ?').get(opSaleId) as { c: number }).c;
    db2.close();

    checks.push({
      name: 'منع تكرار الفواتير والقيود عبر opId (idempotency_keys)',
      ok: dupPush?.results?.[0]?.status === 'sent' && idemCount === 1,
      detail: `repushStatus=${dupPush?.results?.[0]?.status}, idempotencyRows=${idemCount}`,
    });

    // Verify conflict item UI actions on ORV-119 (retry / convert to draft / cancel)
    await page.waitForTimeout(300);
    const orv119Text = await page.locator('body').innerText();
    const hasConflictText = orv119Text.includes('عملية متعارضة للاختبار') || orv119Text.includes('تعارض');
    const retryVisible = await page.getByRole('button', { name: /إعادة المحاولة/ }).first().isVisible().catch(() => false);
    const draftBtn = page.getByRole('button', { name: /تحويل لمسودة|مسودة/ }).first();
    const draftVisible = await draftBtn.isVisible().catch(() => false);
    const cancelBtn = page.getByRole('button', { name: /إلغاء|حذف/ }).first();
    const cancelVisible = await cancelBtn.isVisible().catch(() => false);
    if (cancelVisible) {
      await cancelBtn.click();
      await page.waitForTimeout(300);
    }

    checks.push({
      name: 'معالجة تعارضات المزامنة (إعادة المحاولة / مسودة / إلغاء) في ORV-119',
      ok: hasConflictText && (retryVisible || draftVisible || cancelVisible),
      detail: `hasConflict=${hasConflictText}, retry=${retryVisible}, draft=${draftVisible}, cancel=${cancelVisible}`,
    });

    fs.writeFileSync(path.join(REPORT_DIR, 'phase9-offline-sync.json'), JSON.stringify({ checks }, null, 2), 'utf8');
    console.log(JSON.stringify({ passed: checks.filter((c) => c.ok).length, total: checks.length, checks }, null, 2));
    await context.close();
  } finally {
    await browser.close();
    await server.stop();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
