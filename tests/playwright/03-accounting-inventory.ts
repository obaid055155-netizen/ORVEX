import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { chromium, ensureReportDirs, loginViaApiInPage, REPORT_DIR, startIsolatedServer } from './harness.js';

const require = createRequire(path.resolve(process.cwd(), 'package.json'));
const Database = require('better-sqlite3') as typeof import('better-sqlite3');

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

async function run() {
  ensureReportDirs();
  const server = await startIsolatedServer({ demoMode: true });
  const browser = await chromium.launch({ headless: true });
  const checks: CheckResult[] = [];

  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-SA' });
    const page = await context.newPage();
    const { token } = await loginViaApiInPage(page, server.baseUrl, 'owner@orvex.app', 'Owner@1234');

    const api = async <T = any>(endpoint: string, method = 'GET', body?: unknown): Promise<{ status: number; data: T }> => {
      return page.evaluate(
        async ({ ep, m, b, t }: { ep: string; m: string; b: unknown; t: string }) => {
          const res = await fetch(ep, {
            method: m,
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
            body: b !== undefined ? JSON.stringify(b) : undefined,
          });
          const data = await res.json().catch(() => ({}));
          return { status: res.status, data };
        },
        { ep: endpoint, m: method, b: body, t: token },
      );
    };

    const getDb = () => new Database(server.dbPath, { readonly: true });

    // Snapshot BEFORE balances
    const beforeOverview = await api<{
      trialBalance: { rows: Array<{ code: string; debit: number; credit: number }>; totalDr: number; totalCr: number; balanced: boolean };
      balanceSheet: { totalAssets: number; totalLiabilities: number; totalEquity: number; check: number };
      incomeStatement: { totalRevenue: number; cogs: number; totalExpenses: number; profit: number };
    }>('/api/accounting/overview');
    const beforeItemsRes = await api<{ items: Array<{ id: string; name: string; price: number; cost: number; stockTotal: number }> }>('/api/inventory/items');
    const beforePartiesRes = await api<{ parties: Array<{ id: string; name: string; type: string; balance: number }> }>('/api/parties');

    const cust = beforePartiesRes.data.parties.find((p) => p.type === 'customer')!;
    const sup = beforePartiesRes.data.parties.find((p) => p.type === 'supplier')!;
    const item = beforeItemsRes.data.items[0]!;

    // 1. Check all existing journals balanced (debit === credit)
    {
      const db = getDb();
      const unbalanced = db.prepare('SELECT id, doc_code, debit, credit FROM journals WHERE tenant_id = ? AND ABS(debit - credit) > 0').all('demo-co');
      db.close();
      checks.push({
        name: 'توازن المدين والدائن في كافة القيود القائمة',
        ok: unbalanced.length === 0,
        detail: `unbalanced=${unbalanced.length}`,
      });
    }

    // 2. Reject unbalanced manual journal
    {
      const res = await api('/api/docs/post', 'POST', {
        kind: 'manual_journal',
        memo: 'قيد غير متوازن',
        journalLines: [
          { accountCode: '1000', debit: 500, credit: 0 },
          { accountCode: '4000', debit: 0, credit: 400 },
        ],
      });
      checks.push({
        name: 'رفض القيود غير المتوازنة',
        ok: res.status >= 400,
        detail: `status=${res.status}, err=${String((res.data as any)?.error || '')}`,
      });
    }

    // 3. No duplicate journals on repeated opId
    {
      const opId = `acct-idem-${Date.now()}`;
      const r1 = await api('/api/docs/post', 'POST', {
        kind: 'expense',
        source: 'cash',
        expenseItem: 'كهرباء',
        amount: 120,
        opId,
      });
      const r2 = await api('/api/docs/post', 'POST', {
        kind: 'expense',
        source: 'cash',
        expenseItem: 'كهرباء',
        amount: 120,
        opId,
      });
      const db = getDb();
      const expCount = (db.prepare("SELECT COUNT(*) as c FROM docs WHERE tenant_id = 'demo-co' AND expense_item = 'كهرباء'").get() as { c: number }).c;
      db.close();
      checks.push({
        name: 'عدم تكرار القيود والمستندات عند تكرار opId',
        ok: r1.status === 200 && r2.status === 200 && expCount === 1,
        detail: `r1=${r1.status}, r2=${r2.status}, docCount=${expCount}`,
      });
    }

    // 4. Weighted Average Cost + COGS verification + Supplier & Customer balances
    {
      // Create fresh item for clean deterministic math
      const created = await api<{ item: { id: string } }>('/api/inventory/items', 'POST', {
        name: 'صنف اختبار متوسط التكلفة',
        sku: `AVG-${Date.now()}`,
        price: 200,
        cost: 100,
        openingQty: 0,
        loc: 'wh:demo-co:wh-main',
      });
      const newItemId = created.data.item.id;
      // Buy 10 @ 100 (tax exempt via standard supplier credit)
      await api('/api/docs/post', 'POST', {
        kind: 'purchase',
        partyId: sup.id,
        payMethod: 'credit',
        taxKind: 'exempt',
        lines: [{ itemId: newItemId, qty: 10, price: 100, loc: 'wh:demo-co:wh-main' }],
        opId: `pur1-${Date.now()}`,
      });
      // Buy 10 @ 140 => Weighted Avg = (1000 + 1400) / 20 = 120
      await api('/api/docs/post', 'POST', {
        kind: 'purchase',
        partyId: sup.id,
        payMethod: 'credit',
        taxKind: 'exempt',
        lines: [{ itemId: newItemId, qty: 10, price: 140, loc: 'wh:demo-co:wh-main' }],
        opId: `pur2-${Date.now()}`,
      });
      // Sell 5 @ 200 credit => COGS should be 5 * 120 = 600, customer balance +1000 (exempt)
      const beforeCustBal = beforePartiesRes.data.parties.find((p) => p.id === cust.id)!.balance;
      const saleRes = await api<{ doc: { cogs: number; total: number } }>('/api/docs/post', 'POST', {
        kind: 'sale',
        partyId: cust.id,
        payMethod: 'credit',
        taxKind: 'exempt',
        lines: [{ itemId: newItemId, qty: 5, price: 200, loc: 'wh:demo-co:wh-main' }],
        opId: `sale-avg-${Date.now()}`,
      });
      const afterItemsRes = await api<{ items: Array<{ id: string; cost: number; stockQty: number }> }>('/api/inventory/items');
      const afterPartiesRes = await api<{ parties: Array<{ id: string; balance: number }> }>('/api/parties');
      const updatedItem = afterItemsRes.data.items.find((i) => i.id === newItemId)!;
      const stockTotal = Number(updatedItem.stockQty || 0);
      const afterCustBal = afterPartiesRes.data.parties.find((p) => p.id === cust.id)!.balance;
      checks.push({
        name: 'صحة متوسط التكلفة وتكلفة المبيعات COGS ورصيد العميل',
        ok:
          Math.abs(updatedItem.cost - 120) < 0.01 &&
          Math.abs(stockTotal - 15) < 0.001 &&
          Math.abs(saleRes.data.doc.cogs - 600) < 0.01 &&
          Math.abs(afterCustBal - beforeCustBal - 1000) < 0.01,
        detail: `avgCost=${updatedItem.cost}, stock=${stockTotal}, cogs=${saleRes.data.doc.cogs}, custDelta=${(afterCustBal - beforeCustBal).toFixed(2)}`,
      });

      // 5. Negative stock blocked when allowNegativeStock=false (cash sale avoids credit limit interception)
      await api('/api/settings', 'PUT', { allowNegativeStock: false });
      const negRes = await api('/api/docs/post', 'POST', {
        kind: 'sale',
        partyId: cust.id,
        payMethod: 'cash',
        lines: [{ itemId: newItemId, qty: 999, price: 200, loc: 'wh:demo-co:wh-main' }],
        opId: `neg-${Date.now()}`,
      });
      checks.push({
        name: 'منع المخزون السالب وفق إعدادات المنشأة',
        ok: negRes.status >= 400 && String((negRes.data as any)?.error || '').includes('مخزون'),
        detail: `status=${negRes.status}, msg=${String((negRes.data as any)?.error || '')}`,
      });
    }

    // 6. Trial Balance, Accounting Equation (Assets = Liabilities + Equity), Income Statement & Cash Flow + UI render
    {
      const afterOverview = await api<{
        trialBalance: { rows: Array<{ code: string; debit: number; credit: number }>; totalDr: number; totalCr: number; balanced: boolean };
        balanceSheet: { totalAssets: number; totalLiabilities: number; totalEquity: number; check: number };
        incomeStatement: { totalRevenue: number; cogs: number; totalExpenses: number; profit: number };
        cashFlow: { netCashFlow: number; cashAtEnd: number };
      }>('/api/accounting/overview');

      const tb = afterOverview.data.trialBalance;
      const totalDr = Number(tb.totalDr || 0);
      const totalCr = Number(tb.totalCr || 0);
      const bs = afterOverview.data.balanceSheet;
      const eqDiff = Math.abs(bs.totalAssets - (bs.totalLiabilities + bs.totalEquity));

      const db = getDb();
      const jSum = db.prepare('SELECT SUM(debit) as d, SUM(credit) as c FROM journals WHERE tenant_id = ?').get('demo-co') as { d: number; c: number };
      db.close();

      await page.evaluate(() => { window.location.hash = '#ORV-092'; });
      await page.waitForTimeout(300);
      const tbUi = await page.locator('body').innerText();

      checks.push({
        name: 'تطابق ميزان المراجعة ومعادلة الميزانية والأستاذ العام وقائمة الدخل والتدفقات',
        ok:
          tb.balanced &&
          Math.abs(totalDr - totalCr) < 0.02 &&
          eqDiff < 0.02 &&
          Math.abs(bs.check) < 0.02 &&
          jSum.d === jSum.c &&
          tbUi.includes('ميزان المراجعة'),
        detail: `TB_Dr=${totalDr.toFixed(2)}, TB_Cr=${totalCr.toFixed(2)}, Assets=${bs.totalAssets}, L+E=${bs.totalLiabilities + bs.totalEquity}, NetProfit=${afterOverview.data.incomeStatement.profit}, NetCash=${afterOverview.data.cashFlow.netCashFlow}`,
      });
    }

    // 7. Closed Accounting Period Enforcement
    {
      const periodRes = await api('/api/docs/post', 'POST', {
        kind: 'period_close',
        period: '2020-01',
        memo: 'إقفال اختباري لفترة قديمة',
      });
      const blockedRes = await api('/api/docs/post', 'POST', {
        kind: 'expense',
        date: '2020-01-15',
        source: 'cash',
        expenseItem: 'مغلق',
        amount: 50,
        allowClosedOverride: true,
      });
      checks.push({
        name: 'منع الترحيل داخل فترة محاسبية مقفلة حتى مع allowClosedOverride',
        ok: periodRes.status === 200 && blockedRes.status >= 400,
        detail: `periodClose=${periodRes.status}, postInClosed=${blockedRes.status}`,
      });
    }

    // 8. Fixed Asset Depreciation & Disposal
    {
      const assetRes = await api<{ id: string }>('/api/assets', 'POST', {
        name: 'معدة اختبار محاسبي',
        category: 'معدات',
        cost: 12000,
        lifeYears: 5,
        method: 'straight',
      });
      const depRes = await api('/api/docs/post', 'POST', {
        kind: 'depreciation',
        assetId: assetRes.data.id,
        amount: 200,
        memo: 'إهلاك شهري اختباري',
      });
      const dispRes = await api('/api/docs/post', 'POST', {
        kind: 'asset_disposal',
        assetId: assetRes.data.id,
        salePrice: 10000,
        payMethod: 'bank',
        memo: 'بيع وتخارج أصل',
      });
      const db = getDb();
      const assetRow = db.prepare('SELECT status, accum FROM assets WHERE id = ?').get(assetRes.data.id) as { status: string; accum: number } | undefined;
      const unbalancedAfter = db.prepare('SELECT COUNT(*) as c FROM journals WHERE tenant_id = ? AND ABS(debit - credit) > 0').get('demo-co') as { c: number };
      db.close();
      checks.push({
        name: 'صحة الإهلاك والتخارج من الأصول الثابتة وتوازن القيود',
        ok: assetRes.status === 200 && depRes.status === 200 && dispRes.status === 200 && assetRow?.status === 'disposed' && unbalancedAfter.c === 0,
        detail: `add=${assetRes.status}, dep=${depRes.status}, disp=${dispRes.status}, status=${assetRow?.status}, unbalanced=${unbalancedAfter.c}`,
      });
    }

    fs.writeFileSync(
      path.join(REPORT_DIR, 'phase7-accounting-inventory.json'),
      JSON.stringify({ before: beforeOverview.data.balanceSheet, checks }, null, 2),
      'utf8',
    );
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
