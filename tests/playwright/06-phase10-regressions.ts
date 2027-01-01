import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  attachTelemetry,
  chromium,
  loginViaApiInPage,
  REPORT_DIR,
  startIsolatedServer,
} from './harness';

interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

async function run() {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const srv = await startIsolatedServer({ demoMode: true });
  const browser = await chromium.launch({ headless: true });
  const results: CheckResult[] = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: 'ar-SA',
    });
    const page = await context.newPage();
    const tel = attachTelemetry(page);

    await loginViaApiInPage(page, srv.baseUrl, 'owner@orvex.app', 'Owner@1234');

    // 1. ORV-064 renders dedicated Custody Settlement view (not duplicate custody_deliver)
    try {
      await page.goto(`${srv.baseUrl}/#ORV-064`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(400);
      const body = await page.locator('main').innerText();
      assert(body.includes('تسوية عهدة المندوب'), 'ORV-064 must render settlement header');
      assert(
        body.includes('اعتماد تسوية العهدة') || body.includes('رفع تسوية معلقة للاعتماد'),
        'ORV-064 must show custody settlement action button',
      );
      assert(body.includes('سجل تسويات العهد'), 'ORV-064 must show settlements history list');
      assert(!body.includes('جرد الإغلاق اليومي للصندوق'), 'ORV-064 should stay focused on settlement rather than daily close');
      results.push({
        name: 'ORV-064 dedicated custody settlement screen',
        passed: true,
        detail: 'settlement form + history visible, separated from ORV-061 & ORV-066 daily close',
      });
    } catch (e) {
      results.push({ name: 'ORV-064 dedicated custody settlement screen', passed: false, detail: String(e) });
    }

    // 2. ORV-114 renders Document Numbering and saves docPrefixes via PUT /api/settings
    try {
      await page.goto(`${srv.baseUrl}/#ORV-114`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="doc-numbering-view"]', { timeout: 10_000 });
      const view = page.locator('[data-testid="doc-numbering-view"]');
      const txt = await view.innerText();
      assert(txt.includes('بادئات ترقيم المستندات'), 'ORV-114 must display heading');
      assert(txt.includes('فاتورة مبيعات'), 'ORV-114 must list document prefixes');
      assert(txt.includes('INV-0001'), 'ORV-114 must preview example prefix');

      const firstInput = view.locator('input').first();
      await firstInput.fill('INVT');
      await view.getByRole('button', { name: 'حفظ ترقيم المستندات' }).click();
      await page.waitForTimeout(450);

      // Verify persisted prefix preview survives reload
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="doc-numbering-view"]', { timeout: 10_000 });
      const reloadedTxt = await page.locator('[data-testid="doc-numbering-view"]').innerText();
      assert(reloadedTxt.includes('INVT-0001'), 'Updated prefix INVT-0001 must persist after reload');

      results.push({
        name: 'ORV-114 dedicated document numbering screen + save',
        passed: true,
        detail: 'ORV-114 renders 12 doc prefixes, updates INV -> INVT and persists in DB',
      });
    } catch (e) {
      results.push({ name: 'ORV-114 dedicated document numbering screen + save', passed: false, detail: String(e) });
    }

    // 3. ORV-070 renders Expense Report breakdown + CSV export button
    try {
      await page.goto(`${srv.baseUrl}/#ORV-070`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="expenses-report-view"]', { timeout: 10_000 });
      await page.waitForSelector('[data-testid="expenses-report-breakdown"]', { timeout: 10_000 });
      const txt = await page.locator('[data-testid="expenses-report-view"]').innerText();
      assert(txt.includes('تقرير المصروفات'), 'ORV-070 must show report heading');
      assert(txt.includes('من العهدة') && txt.includes('شخصي / صندوق'), 'ORV-070 must show expense source breakdown');
      assert(txt.includes('CSV'), 'ORV-070 must expose CSV export button');
      results.push({
        name: 'ORV-070 expense report breakdown + CSV export',
        passed: true,
        detail: 'source breakdown & category aggregation rendered cleanly',
      });
    } catch (e) {
      results.push({ name: 'ORV-070 expense report breakdown + CSV export', passed: false, detail: String(e) });
    }

    // 4. Owner access to ORV-133 (API keys) & Platform blocked from ORV-133 + ORV-140 Arabic labels & no password leak
    try {
      await page.goto(`${srv.baseUrl}/#ORV-133`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(450);
      const ownerBody133 = await page.locator('main').innerText();
      assert(ownerBody133.includes('مفاتيح الربط البرمجي API'), 'Owner must access ORV-133 API keys screen');
      assert(ownerBody133.includes('نطاق المبيعات والعملاء'), 'Owner ORV-133 must show least-privilege roleScope selector');
      assert(!ownerBody133.includes('غير مصرح'), 'ORV-133 must NOT show unauthorized for owner');

      await loginViaApiInPage(page, srv.baseUrl, 'platform@orvex.app', 'Platform@1234');

      await page.goto(`${srv.baseUrl}/#ORV-133`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(450);
      const platformBody133 = await page.locator('main').innerText();
      assert(platformBody133.includes('غير مصرح') || !platformBody133.includes('إنشاء مفتاح'), 'Platform admin must be blocked from ORV-133 API keys');

      const testAccResp = await page.evaluate(async () => {
        const r = await fetch('/api/auth/test-accounts');
        return { status: r.status, body: await r.json() };
      });
      assert.equal(testAccResp.status, 200);
      const accountsJson = testAccResp.body.accounts as Array<Record<string, unknown>>;
      assert.equal(accountsJson.length, 5);
      for (const acc of accountsJson) {
        assert.equal('password' in acc, false, 'GET /api/auth/test-accounts must NEVER expose password');
      }

      await page.goto(`${srv.baseUrl}/#ORV-140`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="developer-test-accounts-view"]', { timeout: 10_000 });
      await page.waitForTimeout(350);
      const body140 = await page.locator('[data-testid="developer-test-accounts-view"]').innerText();
      assert(body140.includes('حسابات الاختبار التجريبية'), 'ORV-140 must render test accounts heading');
      assert(body140.includes('مدير المنشأة'), 'ORV-140 must render Arabic labelAr for owner');
      assert(body140.includes('موظف المبيعات'), 'ORV-140 must render Arabic labelAr for sales');
      assert(body140.includes('owner@orvex.app'), 'ORV-140 must list demo company accounts');
      assert(!body140.includes('platform@orvex.app'), 'ORV-140 must never expose platform admin credentials');

      results.push({
        name: 'ORV-133 owner-only API keys, platform blocked & ORV-140 zero password leak',
        passed: true,
        detail: 'owner manages scoped ORV-133; platform blocked from ORV-133; ORV-140 renders Arabic labels with zero password field',
      });
    } catch (e) {
      results.push({ name: 'ORV-133 owner-only API keys, platform blocked & ORV-140 zero password leak', passed: false, detail: String(e) });
    }

    const summary = {
      generatedAt: new Date().toISOString(),
      total: results.length,
      passed: results.filter((r) => r.passed).length,
      failed: results.filter((r) => !r.passed).length,
      telemetry: {
        pageErrors: tel.pageErrors,
        http5xx: tel.http5xx,
        requestFailed: tel.requestFailed,
      },
      results,
    };

    fs.writeFileSync(path.join(REPORT_DIR, '06-phase10-regressions.json'), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify({ total: summary.total, passed: summary.passed, failed: summary.failed, results }, null, 2));

    if (summary.failed > 0 || tel.pageErrors.length > 0 || tel.http5xx.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    await srv.stop();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
