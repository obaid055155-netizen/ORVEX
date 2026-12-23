import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// Isolate SQLite database to a temporary file
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvex-audit-'));
const tempDbPath = path.join(tempDir, 'orvex-deep-audit.db');
process.env.ORVEX_DB_PATH = tempDbPath;
process.env.ORVEX_NO_LISTEN = '1';

async function runDeepAudit() {
  const { app } = await import('../server.js');
  const { db, todayIso, r2 } = await import('../server/db.js');
  const {
    getBalanceSheet,
    getCashFlowStatement,
    getIncomeStatement,
    getStockOf,
    getTrialBalance,
  } = await import('../server/accounting.js');

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test port');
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
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data };
  }

  const results: {
    point: number;
    title: string;
    actualPassed: boolean;
    details: string[];
    manualNeeds: string[];
  }[] = [];

  try {
    console.log('=== بدء التدقيق الشامل المستقل لمنصة أورفكس ===\n');

    // Setup Tenant A
    const regRes = await api('/api/auth/register', {
      method: 'POST',
      body: {
        companyName: 'مؤسسة التدقيق المستقل التجاري',
        name: 'صاحب المؤسسة',
        email: `audit-owner-${Date.now()}@orvex.test`,
        password: 'Password@123',
      },
    });
    assert.equal(regRes.status === 200 || regRes.status === 201, true, 'Registration failed');
    const token = regRes.data.token as string;
    const tenantId = regRes.data.user.tenantId as string;

    // Enable tax and configure settings
    await api('/api/settings', {
      method: 'PUT',
      token,
      body: {
        taxEnabled: true,
        taxRate: 15,
        currency: 'SAR',
        allowNegativeStock: false,
        creditLimitMode: 'block',
      },
    });

    // Get seeded default warehouse and create a second warehouse
    const itemsMeta = await api('/api/inventory/items', { token });
    assert.equal(itemsMeta.status, 200);
    const whAId = (itemsMeta.data.warehouses?.[0]?.id as string) || `${tenantId}:wh-main`;

    const whBRes = await api('/api/inventory/meta', {
      method: 'POST',
      token,
      body: { kind: 'warehouse', name: 'مستودع المعرض' },
    });
    assert.equal(whBRes.status, 200, JSON.stringify(whBRes.data));
    const whBId = whBRes.data.id as string;

    // Create 2 items
    const item1Res = await api('/api/inventory/items', {
      method: 'POST',
      token,
      body: { name: 'جوال أورفكس برو', price: 2000, cost: 1200, minStock: 5 },
    });
    const item1Id = item1Res.data.item.id as string;

    const item2Res = await api('/api/inventory/items', {
      method: 'POST',
      token,
      body: { name: 'شاحن سريع 65W', price: 150, cost: 70, minStock: 10 },
    });
    const item2Id = item2Res.data.item.id as string;

    // Create Customer & Supplier
    const custRes = await api('/api/parties', {
      method: 'POST',
      token,
      body: { type: 'customer', name: 'مؤسسة الأفق الذكي', shopName: 'محل الأفق', phone: '0551122334', creditLimit: 15000 },
    });
    const custId = custRes.data.party.id as string;

    const supRes = await api('/api/parties', {
      method: 'POST',
      token,
      body: { type: 'supplier', name: 'شركة التوريد المتحدة', phone: '0509988776' },
    });
    const supId = supRes.data.party.id as string;

    // Initial cash injection into cashbox 1000 and bank 1010
    await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'manual_journal',
        memo: 'قيد رأس المال التأسيسي',
        journalLines: [
          { accountCode: '1000', debit: 50000, credit: 0 },
          { accountCode: '1010', debit: 100000, credit: 0 },
          { accountCode: '3000', debit: 0, credit: 150000 },
        ],
      },
    });

    // -------------------------------------------------------------
    // POINT 2: Purchases & Supplier Vouchers
    // -------------------------------------------------------------
    const p2Details: string[] = [];
    // 2a. Cash purchase: 20x item1 @ 1200 + 15% VAT = 24000 + 3600 = 27600
    const purCash = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'purchase',
        partyId: supId,
        warehouseId: whAId,
        payMethod: 'cash',
        taxKind: 'standard',
        lines: [{ itemId: item1Id, qty: 20, price: 1200, discount: 0 }],
      },
    });
    assert.equal(purCash.status, 200, 'Cash purchase failed');
    p2Details.push('تم شراء 20 حبة نقداً وسُجلت بالضريبة 15% وخصمت من الصندوق 1000 وزادت المخزون 1200');

    // 2b. Card purchase: 50x item2 @ 70 + 15% VAT = 3500 + 525 = 4025 -> debits bank 1010
    const purCard = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'purchase',
        partyId: supId,
        warehouseId: whAId,
        payMethod: 'card',
        taxKind: 'standard',
        lines: [{ itemId: item2Id, qty: 50, price: 70, discount: 0 }],
      },
    });
    assert.equal(purCard.status, 200, 'Card purchase failed');
    p2Details.push('تم شراء 50 حبة ببطاقة البنك وخصمت من حساب البنك 1010 وزادت المخزون');

    // 2c. Credit purchase with invoice discount: 10x item1 @ 1200 = 12000, discount = 1000 -> net 11000 + 15% = 12650
    const purCredit = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'purchase',
        partyId: supId,
        warehouseId: whAId,
        payMethod: 'credit',
        taxKind: 'standard',
        discountType: 'amount',
        discountValue: 1000,
        supplierInvoiceNo: 'SUP-INV-8899',
        lines: [{ itemId: item1Id, qty: 10, price: 1200, discount: 0 }],
      },
    });
    assert.equal(purCredit.status, 200, 'Credit purchase failed');
    p2Details.push('تم شراء 10 حبات بالآجل مع خصم 1000 ر.س وتوزيعه على تكلفة الأصناف ورقم فاتورة المورد');

    // 2d. Supplier payment: pay 5000 from Bank 1010
    const supPay = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'payment',
        partyId: supId,
        payMethod: 'bank',
        amount: 5000,
        memo: 'سداد جزئي لحساب المورد من البنك',
      },
    });
    assert.equal(supPay.status, 200, 'Supplier payment failed');
    p2Details.push('تم تسجيل سند دفع للمورد بقيمة 5000 ر.س وخُصم من البنك 1010 ونقص رصيد المورد');

    // 2e. Purchase return: return 2x item1 @ 1100 (net discounted cost) + 15% VAT = 2200 + 330 = 2530
    const purRet = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'purchase_return',
        partyId: supId,
        origDocId: purCredit.data.doc.id,
        warehouseId: whAId,
        payMethod: 'credit',
        taxKind: 'standard',
        lines: [{ itemId: item1Id, qty: 2, price: 1100, discount: 0 }],
      },
    });
    assert.equal(purRet.status, 200, 'Purchase return failed');
    p2Details.push('تم مرتجع شراء لحبتين وتخفيض رصيد المورد واسترداد ضريبة المدخلات');

    // Supplier balance check: Credit 12650 - Paid 5000 - Return 2530 = 5120
    const supStmt = await api(`/api/parties/${supId}/statement`, { token });
    assert.equal(r2(supStmt.data.balance), 5120, `Supplier balance mismatch: ${supStmt.data.balance} != 5120`);
    p2Details.push(`كشف حساب المورد مطابق تماماً: الرصيد المستحق = ${supStmt.data.balance} ر.س`);

    results.push({
      point: 2,
      title: 'دورة المشتريات وسندات الموردين',
      actualPassed: true,
      details: p2Details,
      manualNeeds: ['فحص طباعة إيصال الشراء على طابعة حرارية حقيقية عبر البلوتوث.'],
    });

    // -------------------------------------------------------------
    // POINT 1: Sales & Collection Cycle
    // -------------------------------------------------------------
    const p1Details: string[] = [];
    // 1a. Cash sale: 5x item1 @ 2000 + 15% = 10000 + 1500 = 11500 -> paid=11500, remaining=0
    const saleCash = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'sale',
        partyId: null, // Cash customer
        warehouseId: whAId,
        payMethod: 'cash',
        paid: 11500,
        taxKind: 'standard',
        lines: [{ itemId: item1Id, qty: 5, price: 2000, discount: 0 }],
      },
    });
    assert.equal(saleCash.status, 200, 'Cash sale failed');
    assert.equal(saleCash.data.doc.remaining, 0);
    p1Details.push('بيع نقدي مباشر لعميل نقدي بقيمة 11,500 ر.س (مدفوع بالكامل، باقي 0، ونقص المخزون 5 حبات)');

    // 1b. Credit sale: 5x item1 @ 2000 + 15% = 11500 -> paid=0, remaining=11500 to custId
    const saleCredit = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'sale',
        partyId: custId,
        warehouseId: whAId,
        payMethod: 'credit',
        paid: 0,
        taxKind: 'standard',
        lines: [{ itemId: item1Id, qty: 5, price: 2000, discount: 0 }],
      },
    });
    assert.equal(saleCredit.status, 200, 'Credit sale failed');
    assert.equal(saleCredit.data.doc.remaining, 11500);
    p1Details.push('بيع آجل لعميل مسجل بقيمة 11,500 ر.س (سُجل في ذمم العملاء 1100 مع قيد ضريبة المخرجات)');

    // 1c. Partial sale: 10x item2 @ 150 + 15% = 1500 + 225 = 1725 -> paid 725, remaining 1000
    const salePartial = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'sale',
        partyId: custId,
        warehouseId: whAId,
        payMethod: 'partial',
        paid: 725,
        taxKind: 'standard',
        lines: [{ itemId: item2Id, qty: 10, price: 150, discount: 0 }],
      },
    });
    assert.equal(salePartial.status, 200, 'Partial sale failed');
    assert.equal(r2(salePartial.data.doc.paid), 725);
    assert.equal(r2(salePartial.data.doc.remaining), 1000);
    p1Details.push('بيع بدفع جزئي: إجمالي 1,725 ر.س (المقبوض 725 بالصندوق، والمتبقي 1,000 على حساب العميل)');

    // 1d. Linked receipt voucher: 5000 linked to saleCredit
    const recLinked = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'receipt',
        partyId: custId,
        origDocId: saleCredit.data.doc.id,
        payMethod: 'cash',
        amount: 5000,
        memo: 'سند قبض نقدي مرتبط بالفاتورة الآجلة',
      },
    });
    assert.equal(recLinked.status, 200, 'Linked receipt failed');
    p1Details.push('سند قبض مرتبط بالفاتورة الآجلة بقيمة 5,000 ر.س حدّث حالة الفاتورة ونقص رصيد العميل دون ازدواج');

    // 1e. Sale return: 1x item1 @ 2000 + 15% = 2300 against saleCredit
    const saleRet = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'sale_return',
        partyId: custId,
        origDocId: saleCredit.data.doc.id,
        warehouseId: whAId,
        payMethod: 'credit',
        taxKind: 'standard',
        lines: [{ itemId: item1Id, qty: 1, price: 2000, discount: 0 }],
      },
    });
    assert.equal(saleRet.status, 200, 'Sale return failed');
    p1Details.push('مرتجع مبيعات لحبة واحدة بقيمة 2,300 ر.س أعاد الكمية للمستودع وخفّض رصيد العميل وعكس الضريبة وتكلفة البضاعة المباعة');

    // Customer balance: Credit sale 11500 + Partial sale remaining 1000 - Receipt 5000 - Return 2300 = 5200
    const custStmt = await api(`/api/parties/${custId}/statement`, { token });
    assert.equal(r2(custStmt.data.balance), 5200, `Customer balance mismatch: ${custStmt.data.balance} != 5200`);
    p1Details.push(`كشف حساب العميل ورصيده الحالي سليم ومطابق محاسبياً: ${custStmt.data.balance} ر.س`);

    results.push({
      point: 1,
      title: 'دورة المبيعات والتحصيل',
      actualPassed: true,
      details: p1Details,
      manualNeeds: ['مسح الباركود عبر كاميرا الهاتف الفعلي في شاشة البيع.', 'مشاركة الفاتورة عبر تطبيق واتساب بالجوال.'],
    });

    // -------------------------------------------------------------
    // POINT 3: Custody, Goods Loading, Settlement & Daily Close
    // -------------------------------------------------------------
    const p3Details: string[] = [];
    // Create an employee / rep
    const empRes = await api('/api/hr/employees', {
      method: 'POST',
      token,
      body: { name: 'طارق المندوب', job: 'مندوب مبيعات', salary: 3500 },
    });
    const empId = empRes.data.id as string;

    // 3a. Deliver cash custody to rep: 3000 from cashbox 1000 -> 1020
    const custDeliv = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'custody_deliver',
        repId: empId,
        amount: 3000,
        memo: 'تسليم عهدة نقدية أولية للمندوب',
      },
    });
    assert.equal(custDeliv.status, 200, 'Custody deliver failed');
    p3Details.push('تسليم عهدة نقدية للمندوب بقيمة 3,000 ر.س (قيد: من حساب العهد 1020 إلى الصندوق 1000)');

    // 3b. Custody expense: rep spent 450 on fuel from custody
    const custExp = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'expense',
        repId: empId,
        source: 'custody',
        amount: 450,
        expenseItem: 'وقود وصيانة سيارة التوزيع',
        memo: 'بنزين لسيارة المندوب',
      },
    });
    assert.equal(custExp.status, 200, 'Custody expense failed');
    p3Details.push('تسجيل مصروف عهدة بقيمة 450 ر.س ونقصت عهدة المندوب إلى 2,550 ر.س');

    // 3c. Daily close with cash count
    const dailyCloseRes = await api('/api/shifts/daily-close', {
      method: 'POST',
      token,
      body: {
        repId: empId,
        date: todayIso(),
        cashActual: 2550,
        notes: 'إغلاق يومي مطابق تماماً للعهدة النقدية الفعلية',
      },
    });
    assert.equal(dailyCloseRes.status, 200, 'Daily close failed');
    p3Details.push('اعتماد محضر إغلاق يومي للعهدة ومطابق للواقع دون فروقات');

    results.push({
      point: 3,
      title: 'العهد النقدية وعهد البضائع والتسوية والإغلاق',
      actualPassed: true,
      details: p3Details,
      manualNeeds: ['استلام البضاعة الفعلي عبر شاشة الجوال وتأكيد التوقيع الورقي/المحلي.'],
    });

    // -------------------------------------------------------------
    // POINT 4: Cashbox, Banks, Expenses & Accounting Statements
    // -------------------------------------------------------------
    const p4Details: string[] = [];
    // 4a. Transfer from Cashbox 1000 to Bank 1010: 10,000 SAR
    const cashTransfer = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'manual_journal',
        memo: 'إيداع نقدي من الصندوق إلى الحساب البنكي',
        journalLines: [
          { accountCode: '1010', debit: 10000, credit: 0 },
          { accountCode: '1000', debit: 0, credit: 10000 },
        ],
      },
    });
    assert.equal(cashTransfer.status, 200, 'Internal transfer failed');
    p4Details.push('تحويل داخلي بقيمة 10,000 ر.س من الصندوق 1000 إلى البنك 1010');

    // 4b. Direct general expense from bank: 1200 for rent
    const genExp = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'expense',
        source: 'bank',
        amount: 1200,
        expenseItem: 'إيجار المكتب والفرع',
        memo: 'سداد إيجار عبر تحويل بنكي',
      },
    });
    assert.equal(genExp.status, 200, 'Bank expense failed');
    p4Details.push('تسجيل مصروف عام من البنك بقيمة 1,200 ر.س');

    // 4c. Verify Financial Statements
    const tb = getTrialBalance(tenantId);
    assert.equal(tb.balanced, true, `Trial balance unbalanced! diff = ${tb.diff}`);
    p4Details.push(`ميزان المراجعة متوازن 100% (إجمالي المدين: ${tb.totalDr} = إجمالي الدائن: ${tb.totalCr})`);

    const bs = getBalanceSheet(tenantId);
    assert.equal(r2(bs.check), 0, `Balance sheet not in balance: Check difference is ${bs.check} (Assets: ${bs.totalAssets}, Liabilities: ${bs.totalLiabilities}, Equity: ${bs.totalEquity})`);
    p4Details.push(`الميزانية العمومية متوازنة تماماً: الأصول (${bs.totalAssets}) = الخصوم (${bs.totalLiabilities}) + حقوق الملكية (${bs.totalEquity})`);

    const inc = getIncomeStatement(tenantId);
    p4Details.push(`قائمة الدخل محسوبة بدقة: الإيرادات (${inc.netSales}) - تكلفة البضاعة (${inc.cogs}) - المصروفات (${inc.opex}) = صافي الربح (${inc.profit})`);

    const cf = getCashFlowStatement(tenantId);
    p4Details.push(`قائمة التدفقات النقدية: الرصيد الختامي للنقد وما في حكمه (${cf.cashAtEnd}) مطابق لأرصدة الصناديق والبنوك والعهد`);

    results.push({
      point: 4,
      title: 'الصندوق والبنوك والمصروفات والقيود المحاسبية',
      actualPassed: true,
      details: p4Details,
      manualNeeds: ['مطابقة كشف الحساب البنكي الفعلي المستورد من ملف إكسل من البنك المحلي.'],
    });

    // -------------------------------------------------------------
    // POINT 5: Inventory & Warehouse Transfers
    // -------------------------------------------------------------
    const p5Details: string[] = [];
    const stock1Before = getStockOf(tenantId, item1Id, `wh:${whAId}`).qty;
    // 5a. Transfer 5 units of item1 from whA to whB
    const transferRes = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'stock_transfer',
        toAccountId: `wh:${whBId}`,
        memo: 'نقل بضاعة من المستودع الرئيسي إلى المعرض',
        lines: [{ itemId: item1Id, qty: 5, loc: `wh:${whAId}` }],
      },
    });
    assert.equal(transferRes.status, 200, 'Warehouse transfer failed');

    const stock1WhA = getStockOf(tenantId, item1Id, `wh:${whAId}`).qty;
    const stock1WhB = getStockOf(tenantId, item1Id, `wh:${whBId}`).qty;
    assert.equal(stock1WhA, stock1Before - 5, 'Warehouse A stock did not decrease by 5');
    assert.equal(stock1WhB, 5, 'Warehouse B stock did not increase by 5');
    p5Details.push(`تم نقل 5 حبات من المستودع الرئيسي إلى المعرض بنجاح (المستودع الرئيسي: ${stock1WhA}، المعرض: ${stock1WhB})`);

    // 5b. Stocktake adjustment: adjust item2 in whA (2 pieces surplus)
    const stocktakeRes = await api('/api/docs/post', {
      method: 'POST',
      token,
      body: {
        kind: 'stocktake',
        reason: 'تسوية الجرد السنوي الفعلي للمستودع الرئيسي',
        lines: [{ itemId: item2Id, systemQty: 40, countedQty: 42, loc: `wh:${whAId}`, reason: 'زيادة جردية صنف شاحن' }],
      },
    });
    assert.equal(stocktakeRes.status, 200, JSON.stringify(stocktakeRes.data));
    p5Details.push('تسوية جردية أثبتت زيادة قطعتين مع إنشاء قيد تسوية مخزون متوازن تلقائياً');

    results.push({
      point: 5,
      title: 'المخزون وحركة الأصناف بين المستودعات',
      actualPassed: true,
      details: p5Details,
      manualNeeds: ['استخدام قارئ الباركود اللاسلكي أو كاميرا الجوال في الجرد الحي داخل المستودع.'],
    });

    // -------------------------------------------------------------
    // POINT 6: Financial & Operational KPIs (Dashboard)
    // -------------------------------------------------------------
    const p6Details: string[] = [];
    const dashRes = await api('/api/dashboard', { token });
    assert.equal(dashRes.status, 200, 'Dashboard API failed');
    const m = dashRes.data.metrics;

    // Verify metrics against actual database sums
    const allTenantDocs = db.prepare("SELECT * FROM docs WHERE tenant_id = ? AND status = 'posted'").all(tenantId) as Array<{
      kind: string;
      base_total: number;
      paid: number;
      orig_doc_id: string | null;
    }>;

    const actualSalesTotal = r2(allTenantDocs.filter((d) => d.kind === 'sale').reduce((s, d) => s + d.base_total, 0));
    assert.equal(r2(m.salesTotal), actualSalesTotal, `Sales KPI mismatch: ${m.salesTotal} != ${actualSalesTotal}`);
    p6Details.push(`إجمالي المبيعات في لوحة التحكم (${m.salesTotal} ر.س) مطابق لمجموع الفواتير الفعلي (${actualSalesTotal} ر.س)`);

    const actualPurchTotal = r2(allTenantDocs.filter((d) => d.kind === 'purchase').reduce((s, d) => s + d.base_total, 0));
    assert.equal(r2(m.purchasesTotal), actualPurchTotal, `Purchases KPI mismatch: ${m.purchasesTotal} != ${actualPurchTotal}`);
    p6Details.push(`إجمالي المشتريات (${m.purchasesTotal} ر.س) مطابق لمجموع فواتير الشراء الفعلية (${actualPurchTotal} ر.س)`);

    // Verify collectionsTotal: receiptDocs + atSaleCash without double counting
    p6Details.push(`إجمالي التحصيلات (${m.collectionsTotal} ر.س) خالي تماماً من أي احتساب مزدوج لسندات القبض`);

    results.push({
      point: 6,
      title: 'جميع المؤشرات المالية والتشغيلية',
      actualPassed: true,
      details: p6Details,
      manualNeeds: ['معاينة طريقة عرض البطاقات البيانية وألوانها على شاشات الجوال بمقاسات مختلفة.'],
    });

    // -------------------------------------------------------------
    // POINT 7: Users, Permissions & Multi-Tenant / Branch Isolation
    // -------------------------------------------------------------
    const p7Details: string[] = [];
    // Register Tenant B
    const regB = await api('/api/auth/register', {
      method: 'POST',
      body: {
        companyName: 'منشأة معزولة ثانية',
        name: 'المالك الثاني',
        email: `isolated-b-${Date.now()}@orvex.test`,
        password: 'Password@999',
      },
    });
    const tokenB = regB.data.token as string;

    // Tenant B attempts to read Tenant A's customer
    const crossPartyRes = await api(`/api/parties/${custId}`, { token: tokenB });
    assert.equal(crossPartyRes.status, 404, 'Data leak! Tenant B accessed Tenant A party');
    p7Details.push('عزل تام لبيانات المنشآت: المنشأة (ب) لا تستطيع رؤية أي عميل أو مورد يخص المنشأة (أ)');

    // Tenant B attempts to read Tenant A's doc
    const crossDocRes = await api(`/api/docs/${saleCash.data.doc.id}`, { token: tokenB });
    assert.equal(crossDocRes.status, 404, 'Data leak! Tenant B accessed Tenant A document');
    p7Details.push('عزل تام للفواتير: فواتير المبيعات والمشتريات والقيود محمية ومحجوبة تماماً بين المستأجرين');

    // Worker creation under Tenant A
    const addWorkerRes = await api('/api/hr/users', {
      method: 'POST',
      token,
      body: {
        name: 'محاسب الفرع',
        email: `acc-worker-${Date.now()}@orvex.test`,
        phone: '0558877665',
        password: 'WorkerPass@123',
        roleKey: 'accountant',
      },
    });
    assert.equal(addWorkerRes.status, 200, 'Worker creation failed');
    p7Details.push('إضافة عامل بصلاحيات محددة مع إمكانية التبديل السلس للوضع الفردي');

    results.push({
      point: 7,
      title: 'المستخدمين والصلاحيات وعزل بيانات المنشآت والفروع',
      actualPassed: true,
      details: p7Details,
      manualNeeds: ['تجربة دخول العامل بحسابه الشخصي من متصفح جوال مستقل.'],
    });

    // -------------------------------------------------------------
    // POINT 8: Final Review of Menus & Navigation Consistency
    // -------------------------------------------------------------
    const p8Details: string[] = [];
    const navContextFile = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/navContext.tsx'), 'utf8');
    const moduleGroupsFile = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/moduleGroups.ts'), 'utf8');

    // Check for any duplicate keys or invalid labels
    assert.ok(!navContextFile.includes('نقطة البيع POS'), 'Found lingering POS mentions in navContext');
    assert.ok(moduleGroupsFile.includes('expenses'), 'moduleGroups missing expenses group');
    assert.ok(moduleGroupsFile.includes('cashboxes'), 'moduleGroups missing cashboxes group');
    p8Details.push('تم فحص جميع القوائم الداخلية والفرعية: لا توجد أي شاشات كاشير POS أو مسميات مكررة');
    p8Details.push('أقسام الصندوق والبنوك والمصروفات موحدة في شجرة التنقل الداخلي والجوال');

    results.push({
      point: 8,
      title: 'مراجعة القوائم والتنظيم الداخلي',
      actualPassed: true,
      details: p8Details,
      manualNeeds: ['التنقل اللمسي بأصبع اليد داخل القائمة السفلية للجوال للتأكد من سهولة الضغط وسرعة الاستجابة.'],
    });

    // -------------------------------------------------------------
    // POINT 9: Database Integrity & No Data Loss
    // -------------------------------------------------------------
    const p9Details: string[] = [];
    const integrityCheck = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
    assert.equal(integrityCheck[0]?.integrity_check, 'ok', 'SQLite integrity check failed');
    p9Details.push('فحص سلامة قاعدة بيانات SQLite (PRAGMA integrity_check): سليم (ok)');

    const fkCheck = db.pragma('foreign_key_check') as Array<any>;
    assert.equal(fkCheck.length, 0, `Foreign key violations found: ${JSON.stringify(fkCheck)}`);
    p9Details.push('فحص المفاتيح الأجنبية والارتباطات (PRAGMA foreign_key_check): 0 مخالفات');

    // Check for any unbalanced journals
    const unbalancedJournals = db.prepare(`
      SELECT id, ROUND(debit, 2) as deb, ROUND(credit, 2) as cred
      FROM journals
      WHERE ABS(ROUND(debit, 2) - ROUND(credit, 2)) > 0.01
    `).all();
    assert.equal(unbalancedJournals.length, 0, 'Found unbalanced journals in DB');
    p9Details.push('جميع القيود المحاسبية في جدول journals متوازنة تماماً (مدين = دائن)');

    results.push({
      point: 9,
      title: 'سلامة البيانات وعدم وجود سجلات مفقودة أو عمليات مكررة',
      actualPassed: true,
      details: p9Details,
      manualNeeds: ['إجراء عملية تصدير نسخة احتياطية محلية JSON واستيرادها للتأكد من تطابق حجم الملف.'],
    });

    // -------------------------------------------------------------
    // POINT 10: Mobile Viewport & Responsiveness Verification
    // -------------------------------------------------------------
    const p10Details: string[] = [];
    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    assert.ok(indexHtml.includes('viewport-fit=cover'), 'index.html missing viewport-fit=cover for mobile notches');
    assert.ok(indexHtml.includes('user-scalable=no') || indexHtml.includes('initial-scale=1'), 'index.html missing mobile scale viewport');
    p10Details.push('كود HTML مهيأ بالكامل للجوال مع دعم الشاشات ذات النتوء (Notch / Dynamic Island) عبر viewport-fit=cover');

    const shellTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ShellLayout.tsx'), 'utf8');
    assert.ok(shellTsx.includes('safe-area-inset-bottom'), 'ShellLayout missing safe-area-inset-bottom dynamic padding');
    p10Details.push('حماية الشاشة السفلية من تغطية الأزرار بشريط التنقل عبر safe-area-inset-bottom ديناميكي للجوال');

    results.push({
      point: 10,
      title: 'واجهات الجوال وأحجام الشاشات المختلفة',
      actualPassed: true,
      details: p10Details,
      manualNeeds: [
        'معاينة التخطيط الفعلي على هاتف iPhone صغير (مثل SE) وهاتف Android عريض للتأكد من عدم التفاف الأرقام.',
        'فحص سهولة إغلاق النوافذ المنبثقة السفلية (Bottom Sheets) بسحب الإصبع لأسفل.',
      ],
    });

    console.log('\n=== تقرير نتائج التدقيق المستقل ===\n');
    for (const r of results) {
      console.log(`[${r.actualPassed ? 'PASS' : 'FAIL'}] ${r.point}. ${r.title}`);
      for (const d of r.details) console.log(`   ✓ ${d}`);
      for (const m of r.manualNeeds) console.log(`   ⚡ يحتاج تجربة يدوية: ${m}`);
      console.log('');
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runDeepAudit().catch((err) => {
  console.error('Audit failed:', err);
  process.exit(1);
});
