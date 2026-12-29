import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// Isolate SQLite database to a temporary file BEFORE importing server modules
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvex-stage2-bugs-'));
const tempDbPath = path.join(tempDir, 'orvex-stage2-bugs.db');
process.env.ORVEX_DB_PATH = tempDbPath;
process.env.ORVEX_NO_LISTEN = '1';
process.env.ORVEX_DEMO_MODE = 'false';

async function main() {
  const { app } = await import('../server.js');
  const { db } = await import('../server/db.js');
  const { getTrialBalance, getAccountBalanceMinor } = await import('../server/accounting.js');
  const { fromMinor, toMinor } = await import('../server/money.js');

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }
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
      data = text ? (JSON.parse(text) as Record<string, any>) : {};
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data };
  }

  try {
    console.log('=== Running Stage 2 Bug-Fix Verification Suite ===');

    // Setup SAR tenant
    const regSar = await api('/api/auth/register', {
      method: 'POST',
      body: {
        companyName: 'شركة اختبار المرحلة 2',
        name: 'مالك المرحلة 2',
        email: `stage2-${Date.now()}@orvex.test`,
        password: 'OwnerPass@123',
        openingCash: 50000,
      },
    });
    assert.ok(regSar.status === 200 || regSar.status === 201);
    const sarTok = regSar.data.token as string;
    const sarTid = regSar.data.user.tenantId as string;

    // 1. Minor-unit integer storage (SAR 2-decimal & KWD 3-decimal) + settings valuationMethod lock
    console.log('1. Testing minor-unit integer persistence (SAR 2-dec & KWD 3-dec) and weighted_avg lock...');
    const regKwd = await api('/api/auth/register', {
      method: 'POST',
      body: {
        companyName: 'شركة الكويت 3 منازل',
        name: 'مالك كويت',
        email: `kwd-${Date.now()}@orvex.test`,
        password: 'OwnerPass@123',
        currency: 'KWD',
        openingCash: 100.125,
      },
    });
    assert.ok(regKwd.status === 200 || regKwd.status === 201);
    const kwdTok = regKwd.data.token as string;
    const kwdTid = regKwd.data.user.tenantId as string;

    // Switch KWD settings currency explicitly to KWD and try forcing 'fifo' -> must stay 'weighted_avg'
    const putKwdSettings = await api('/api/settings', {
      method: 'PUT',
      token: kwdTok,
      body: { currency: 'KWD', valuationMethod: 'fifo', defaultCreditLimit: 250.375, monthlyGoal: 1500.5 },
    });
    assert.equal(putKwdSettings.status, 200);
    assert.equal(putKwdSettings.data.settings.currency, 'KWD');
    assert.equal(putKwdSettings.data.settings.valuationMethod, 'weighted_avg');
    assert.equal(putKwdSettings.data.settings.defaultCreditLimit, 250.375);

    const kwdItemRes = await api('/api/inventory/items', {
      method: 'POST',
      token: kwdTok,
      body: { name: 'صنف دينار', price: 12.345, cost: 5.678 },
    });
    assert.equal(kwdItemRes.status, 200);
    assert.equal(kwdItemRes.data.item.price, 12.345);
    assert.equal(kwdItemRes.data.item.cost, 5.678);
    const kwdItemRow = db.prepare('SELECT price, cost FROM items WHERE id = ?').get(kwdItemRes.data.item.id) as {
      price: number;
      cost: number;
    };
    assert.equal(kwdItemRow.price, 12345, 'KWD price must be stored as 3-decimal minor integer (fils)');
    assert.equal(kwdItemRow.cost, 5678, 'KWD cost must be stored as 3-decimal minor integer (fils)');
    assert.equal(toMinor(12.345, 'KWD'), 12345);
    assert.equal(fromMinor(12345, 'KWD'), 12.345);
    assert.equal(getTrialBalance(kwdTid).balanced, true);
    console.log('✔ Minor-unit storage (SAR/KWD) and weighted_avg lock passed.');

    // 2. due_date and warehouse_id persisted on drafts and posted docs (including quote/order)
    console.log('2. Testing due_date and warehouse_id persistence in saveDraftTx & postDocumentTx...');
    const cust1 = (await api('/api/parties', { method: 'POST', token: sarTok, body: { type: 'customer', name: 'عميل مستودع واستحقاق' } }))
      .data.party.id as string;
    const sup1 = (await api('/api/parties', { method: 'POST', token: sarTok, body: { type: 'supplier', name: 'مورد متوسط التكلفة' } }))
      .data.party.id as string;
    const wh2Res = await api('/api/inventory/meta', { method: 'POST', token: sarTok, body: { kind: 'warehouse', name: 'مستودع 2' } });
    assert.equal(wh2Res.status, 200);
    const wh2Id = wh2Res.data.id as string;

    const item1Res = await api('/api/inventory/items', {
      method: 'POST',
      token: sarTok,
      body: { name: 'صنف مسودات واستحقاق', price: 150, cost: 0 },
    });
    assert.equal(item1Res.status, 200);
    const item1Id = item1Res.data.item.id as string;

    const draftSale = await api('/api/docs/draft', {
      method: 'POST',
      token: sarTok,
      body: {
        kind: 'sale',
        partyId: cust1,
        dueDate: '2026-06-15',
        warehouseId: wh2Id,
        lines: [{ itemId: item1Id, qty: 2, price: 150 }],
      },
    });
    assert.equal(draftSale.status, 200);
    const draftRow = db.prepare('SELECT due_date, warehouse_id FROM docs WHERE id = ?').get(draftSale.data.doc.id) as {
      due_date: string;
      warehouse_id: string;
    };
    assert.equal(draftRow.due_date, '2026-06-15', 'Draft sale must persist due_date');
    assert.equal(draftRow.warehouse_id, wh2Id, 'Draft sale must persist warehouse_id');

    const quoteDoc = await api('/api/docs/post', {
      method: 'POST',
      token: sarTok,
      body: {
        kind: 'quote',
        partyId: cust1,
        dueDate: '2026-07-01',
        warehouseId: wh2Id,
        lines: [{ itemId: item1Id, qty: 1, price: 150 }],
      },
    });
    assert.equal(quoteDoc.status, 200);
    const quoteRow = db.prepare('SELECT due_date, warehouse_id FROM docs WHERE id = ?').get(quoteDoc.data.doc.id) as {
      due_date: string;
      warehouse_id: string;
    };
    assert.equal(quoteRow.due_date, '2026-07-01', 'Quote must persist due_date');
    assert.equal(quoteRow.warehouse_id, wh2Id, 'Quote must persist warehouse_id');
    console.log('✔ Draft & posted due_date / warehouse_id persistence passed.');

    // 3. Moving weighted-average cost recalculation across opening_stock, purchase, purchase_return, and void
    console.log('3. Testing weighted-average cost on opening_stock, purchase, purchase_return, and void...');
    const wItemId = (
      await api('/api/inventory/items', { method: 'POST', token: sarTok, body: { name: 'صنف متوسط متحرك', price: 120, cost: 0 } })
    ).data.item.id as string;

    // 3a. opening_stock: 10 units @ 20 => avg cost = 20
    const openStock = await api('/api/docs/post', {
      method: 'POST',
      token: sarTok,
      body: {
        kind: 'opening_stock',
        warehouseId: `${sarTid}:wh-main`,
        lines: [{ itemId: wItemId, qty: 10, price: 20, cost: 20, loc: `wh:${sarTid}:wh-main` }],
      },
    });
    assert.equal(openStock.status, 200);
    let wRow = db.prepare('SELECT cost FROM items WHERE id = ?').get(wItemId) as { cost: number };
    assert.equal(fromMinor(wRow.cost, 'SAR'), 20, 'opening_stock must initialize weighted-avg item cost');

    // 3b. purchase: 10 units @ 40 => avg cost = (200 + 400) / 20 = 30
    const purAvg = await api('/api/docs/post', {
      method: 'POST',
      token: sarTok,
      body: {
        kind: 'purchase',
        partyId: sup1,
        payMethod: 'credit',
        taxKind: 'zero',
        lines: [{ itemId: wItemId, qty: 10, price: 40, loc: `wh:${sarTid}:wh-main` }],
      },
    });
    assert.equal(purAvg.status, 200);
    wRow = db.prepare('SELECT cost FROM items WHERE id = ?').get(wItemId) as { cost: number };
    assert.equal(fromMinor(wRow.cost, 'SAR'), 30, 'purchase must update weighted-avg cost to 30');

    // 3c. purchase_return: 5 units of purAvg (@ 40) => stock = 15, val = 600 - 200 = 400 => avg = 400 / 15 = 26.67
    const pRet = await api('/api/docs/post', {
      method: 'POST',
      token: sarTok,
      body: {
        kind: 'purchase_return',
        origDocId: purAvg.data.doc.id,
        partyId: sup1,
        payMethod: 'credit',
        lines: [{ itemId: wItemId, qty: 5, price: 40, loc: `wh:${sarTid}:wh-main` }],
      },
    });
    assert.equal(pRet.status, 200);
    wRow = db.prepare('SELECT cost FROM items WHERE id = ?').get(wItemId) as { cost: number };
    assert.equal(fromMinor(wRow.cost, 'SAR'), 26.67, 'purchase_return must recalculate weighted-avg item cost (26.67)');

    // 3d. void pRet => stock back to 20, val = 600 => avg cost back to 30; void purAvg => avg cost back to 20
    assert.equal((await api(`/api/docs/${pRet.data.doc.id}/void`, { method: 'POST', token: sarTok, body: { reason: 'عكس مرتجع' } })).status, 200);
    wRow = db.prepare('SELECT cost FROM items WHERE id = ?').get(wItemId) as { cost: number };
    assert.equal(fromMinor(wRow.cost, 'SAR'), 30, 'voiding purchase_return must restore weighted-avg item cost to 30');

    assert.equal((await api(`/api/docs/${purAvg.data.doc.id}/void`, { method: 'POST', token: sarTok, body: { reason: 'عكس شراء' } })).status, 200);
    wRow = db.prepare('SELECT cost FROM items WHERE id = ?').get(wItemId) as { cost: number };
    assert.equal(fromMinor(wRow.cost, 'SAR'), 20, 'voiding purchase must recalculate weighted-avg item cost back to 20');
    assert.equal(getTrialBalance(sarTid).balanced, true);
    console.log('✔ Moving weighted-average cost across opening_stock/purchase/return/void passed.');

    // 4. period_close calendar month-end dates (leap Feb 29, non-leap Feb 28, Apr 30) & closing every 4xxx/5xxx/6xxx account
    console.log('4. Testing period_close month-end dates and individual P&L account closing to 3100...');
    // Post revenue & expense in Feb 2024 (leap year) across multiple P&L accounts
    const febSale = await api('/api/docs/post', {
      method: 'POST',
      token: sarTok,
      body: {
        kind: 'sale',
        date: '2024-02-15',
        partyId: cust1,
        payMethod: 'cash',
        taxKind: 'zero',
        lines: [{ itemId: wItemId, qty: 2, price: 100, loc: `wh:${sarTid}:wh-main` }],
      },
    });
    assert.equal(febSale.status, 200);

    const febExp = await api('/api/docs/post', {
      method: 'POST',
      token: sarTok,
      body: {
        kind: 'expense',
        date: '2024-02-20',
        source: 'cash',
        expenseItem: 'إيجار فبراير',
        amount: 55.25,
      },
    });
    assert.equal(febExp.status, 200);

    const closeLeap = await api('/api/docs/post', {
      method: 'POST',
      token: sarTok,
      body: { kind: 'period_close', period: '2024-02' },
    });
    assert.equal(closeLeap.status, 200, JSON.stringify(closeLeap.data));
    assert.equal(closeLeap.data.doc.date, '2024-02-29', 'Leap Feb must close on 2024-02-29');

    // Verify all individual 4xxx, 5xxx, 6xxx accounts closed cleanly to zero!
    const plAccounts = db
      .prepare("SELECT code FROM accounts WHERE tenant_id = ? AND (type IN ('revenue', 'expense') OR code LIKE '4%' OR code LIKE '5%' OR code LIKE '6%')")
      .all(sarTid) as Array<{ code: string }>;
    for (const acc of plAccounts) {
      const balMinor = getAccountBalanceMinor(sarTid, acc.code);
      assert.equal(balMinor, 0, `Account ${acc.code} must be zero after period_close (got ${balMinor})`);
    }
    const retainedMinor = getAccountBalanceMinor(sarTid, '3100');
    // Net profit = Sale(200) - COGS(40) - Expense(55.25) = 104.75 => credit balance -10475 in signed Dr-Cr
    assert.equal(-retainedMinor, toMinor(104.75, 'SAR'), '3100 retained earnings must reflect exact net profit (104.75)');

    // Non-leap Feb 2026 & April 2026 (zero P&L still verifies exact date calculation if non-empty; add 1 expense each)
    assert.equal(
      (await api('/api/docs/post', { method: 'POST', token: sarTok, body: { kind: 'expense', date: '2026-02-10', source: 'cash', amount: 10 } })).status,
      200,
    );
    const closeNonLeap = await api('/api/docs/post', { method: 'POST', token: sarTok, body: { kind: 'period_close', period: '2026-02' } });
    assert.equal(closeNonLeap.status, 200);
    assert.equal(closeNonLeap.data.doc.date, '2026-02-28', 'Non-leap Feb must close on 2026-02-28');

    assert.equal(
      (await api('/api/docs/post', { method: 'POST', token: sarTok, body: { kind: 'expense', date: '2026-04-10', source: 'cash', amount: 15 } })).status,
      200,
    );
    const closeApr = await api('/api/docs/post', { method: 'POST', token: sarTok, body: { kind: 'period_close', period: '2026-04' } });
    assert.equal(closeApr.status, 200);
    assert.equal(closeApr.data.doc.date, '2026-04-30', 'April must close on 2026-04-30');
    assert.equal(getTrialBalance(sarTid).balanced, true);
    console.log('✔ period_close month-end dates and individual P&L closing passed.');

    // 5. /api/parties/reallocate real paid/remaining update + validations
    console.log('5. Testing /api/parties/reallocate atomic paid/remaining updates & validation guards...');
    const custR = (await api('/api/parties', { method: 'POST', token: sarTok, body: { type: 'customer', name: 'عميل إعادة التخصيص' } }))
      .data.party.id as string;
    const otherCustR = (await api('/api/parties', { method: 'POST', token: sarTok, body: { type: 'customer', name: 'عميل آخر' } }))
      .data.party.id as string;

    const inv1 = await api('/api/docs/post', {
      method: 'POST',
      token: sarTok,
      body: {
        kind: 'sale',
        partyId: custR,
        payMethod: 'credit',
        taxKind: 'zero',
        lines: [{ itemId: wItemId, qty: 2, price: 100, loc: `wh:${sarTid}:wh-main` }],
      },
    });
    const inv2 = await api('/api/docs/post', {
      method: 'POST',
      token: sarTok,
      body: {
        kind: 'sale',
        partyId: custR,
        payMethod: 'credit',
        taxKind: 'zero',
        lines: [{ itemId: wItemId, qty: 3, price: 100, loc: `wh:${sarTid}:wh-main` }],
      },
    });
    const otherInv = await api('/api/docs/post', {
      method: 'POST',
      token: sarTok,
      body: {
        kind: 'sale',
        partyId: otherCustR,
        payMethod: 'credit',
        taxKind: 'zero',
        lines: [{ itemId: wItemId, qty: 1, price: 100, loc: `wh:${sarTid}:wh-main` }],
      },
    });
    assert.equal(inv1.status, 200);
    assert.equal(inv2.status, 200);
    assert.equal(otherInv.status, 200);

    const recR = await api('/api/docs/post', {
      method: 'POST',
      token: sarTok,
      body: { kind: 'receipt', partyId: custR, origDocId: inv1.data.doc.id, amount: 150, payMethod: 'cash' },
    });
    assert.equal(recR.status, 200);

    // Reject cross-customer reallocation
    const crossRealloc = await api('/api/parties/reallocate', {
      method: 'POST',
      token: sarTok,
      body: { receiptId: recR.data.doc.id, fromInvoice: inv1.data.doc.id, toInvoice: otherInv.data.doc.id, amount: 50, reason: 'خطأ' },
    });
    assert.equal(crossRealloc.status, 400, 'Reallocating to another party invoice must fail');

    // Reject exceeding receipt/source paid amount
    const overRealloc = await api('/api/parties/reallocate', {
      method: 'POST',
      token: sarTok,
      body: { receiptId: recR.data.doc.id, fromInvoice: inv1.data.doc.id, toInvoice: inv2.data.doc.id, amount: 200, reason: 'مبالغة' },
    });
    assert.equal(overRealloc.status, 400, 'Reallocating more than paid/receipt total must fail');

    // Valid reallocation: move 100 from inv1 to inv2 (inv1 paid: 150->50, inv2 paid: 0->100)
    const okRealloc = await api('/api/parties/reallocate', {
      method: 'POST',
      token: sarTok,
      body: { receiptId: recR.data.doc.id, fromInvoice: inv1.data.doc.id, toInvoice: inv2.data.doc.code, amount: 100, reason: 'تصحيح ربط الفاتورة' },
    });
    assert.equal(okRealloc.status, 200, JSON.stringify(okRealloc.data));

    const inv1After = db.prepare('SELECT paid, remaining FROM docs WHERE id = ?').get(inv1.data.doc.id) as { paid: number; remaining: number };
    const inv2After = db.prepare('SELECT paid, remaining, orig_doc_id FROM docs WHERE id = ?').get(inv2.data.doc.id) as { paid: number; remaining: number };
    assert.equal(fromMinor(inv1After.paid, 'SAR'), 50);
    assert.equal(fromMinor(inv1After.remaining, 'SAR'), 150);
    assert.equal(fromMinor(inv2After.paid, 'SAR'), 100);
    assert.equal(fromMinor(inv2After.remaining, 'SAR'), 200);
    console.log('✔ /api/parties/reallocate atomic update & validation guards passed.');

    // 6. /api/import/bulk atomic rollback, duplicate skip, minor units, CUS-xxxx code & GL opening
    console.log('6. Testing /api/import/bulk transaction rollback, duplicates, codes, minor units & opening GL...');
    const badBulk = await api('/api/import/bulk', {
      method: 'POST',
      token: sarTok,
      body: {
        entity: 'items',
        rows: [
          { name: 'صنف صحيح لن يُحفظ', price: 25, cost: 10, barcode: 'BULK-1' },
          { name: 'صنف تالف', price: -5, cost: 10, barcode: 'BULK-BAD' },
        ],
      },
    });
    assert.equal(badBulk.status, 400, 'Invalid bulk row must fail cleanly');
    const rolledBack = db.prepare("SELECT id FROM items WHERE tenant_id = ? AND name = 'صنف صحيح لن يُحفظ'").get(sarTid);
    assert.equal(rolledBack, undefined, 'Failed bulk batch must roll back atomically');

    const okBulkItems = await api('/api/import/bulk', {
      method: 'POST',
      token: sarTok,
      body: {
        entity: 'items',
        rows: [
          { name: 'صنف جماعي 1', price: 45.5, cost: 30.25, barcode: 'BLK-100' },
          { name: 'صنف جماعي 1', price: 45.5, cost: 30.25, barcode: 'BLK-100' }, // duplicate skipped
        ],
      },
    });
    assert.equal(okBulkItems.status, 200);
    assert.equal(okBulkItems.data.imported, 1);
    assert.equal(okBulkItems.data.skippedDuplicates, 1);
    const blkItemRow = db.prepare("SELECT price, cost FROM items WHERE tenant_id = ? AND barcode = 'BLK-100'").get(sarTid) as {
      price: number;
      cost: number;
    };
    assert.equal(blkItemRow.price, 4550);
    assert.equal(blkItemRow.cost, 3025);

    const okBulkCusts = await api('/api/import/bulk', {
      method: 'POST',
      token: sarTok,
      body: {
        entity: 'customers',
        rows: [
          { name: 'عميل مستورد 1', phone: '0501239991', creditLimit: 1000, opening: 250.5 },
          { name: 'عميل مستورد 1', phone: '0501239991', creditLimit: 1000, opening: 250.5 }, // duplicate skipped
        ],
      },
    });
    assert.equal(okBulkCusts.status, 200);
    assert.equal(okBulkCusts.data.imported, 1);
    assert.equal(okBulkCusts.data.skippedDuplicates, 1);
    const impCust = db
      .prepare("SELECT id, code, credit_limit, opening FROM parties WHERE tenant_id = ? AND phone = '0501239991'")
      .get(sarTid) as { id: string; code: string; credit_limit: number; opening: number };
    assert.ok(/^CUS-\d{4}$/.test(impCust.code), `Imported customer must receive CUS-xxxx code (got ${impCust.code})`);
    assert.equal(impCust.credit_limit, 100000);
    assert.equal(impCust.opening, 25050);
    assert.equal(getAccountBalanceMinor(sarTid, '1100', impCust.id), 25050, 'Imported customer opening must post to 1100 GL');
    assert.equal(getTrialBalance(sarTid).balanced, true, 'Trial balance must stay balanced after bulk customer opening');
    console.log('✔ /api/import/bulk atomic rollback, duplicates, CUS-xxxx, minor units & opening GL passed.');

    console.log('=== ALL STAGE 2 BUG-FIX TESTS PASSED SUCCESSFULLY ===');
  } finally {
    server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
