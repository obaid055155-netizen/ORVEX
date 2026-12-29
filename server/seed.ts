import { postDocumentTx, saveDraftTx } from './accounting.js';
import { isDemoModeEnabled } from './authPolicy.js';
import { db, hashPassword, nowIso, seedTenantCore, todayIso, uid } from './db.js';
import { toMinor } from './money.js';
import { resolvePeriodBounds } from './targets.js';
import { DEFAULT_ROLE_PERMS, INDEPENDENT_SALES_PERMS, ROLE_CATALOG } from '../src/shared/catalog.js';
import type { RoleKey } from '../src/shared/types.js';

export interface DemoAccountInfo {
  roleKey: RoleKey;
  labelAr: string;
  labelEn: string;
  email: string;
  password: string;
  taglineAr: string;
  descAr: string;
}

export const TEST_ACCOUNTS: DemoAccountInfo[] = [
  { roleKey: 'owner', labelAr: ROLE_CATALOG.owner.nameAr, labelEn: 'Company Owner', email: 'owner@orvex.app', password: 'Owner@1234', taglineAr: ROLE_CATALOG.owner.taglineAr, descAr: ROLE_CATALOG.owner.descAr },
  { roleKey: 'supervisor', labelAr: ROLE_CATALOG.supervisor.nameAr, labelEn: 'Supervisor', email: 'supervisor@orvex.app', password: 'Super@1234', taglineAr: ROLE_CATALOG.supervisor.taglineAr, descAr: ROLE_CATALOG.supervisor.descAr },
  { roleKey: 'accountant', labelAr: ROLE_CATALOG.accountant.nameAr, labelEn: 'Accountant', email: 'accountant@orvex.app', password: 'Account@1234', taglineAr: ROLE_CATALOG.accountant.taglineAr, descAr: ROLE_CATALOG.accountant.descAr },
  { roleKey: 'sales', labelAr: ROLE_CATALOG.sales.nameAr, labelEn: 'Sales Staff', email: 'sales@orvex.app', password: 'Sales@1234', taglineAr: ROLE_CATALOG.sales.taglineAr, descAr: ROLE_CATALOG.sales.descAr },
  { roleKey: 'stock', labelAr: ROLE_CATALOG.stock.nameAr, labelEn: 'Inventory Keeper', email: 'stock@orvex.app', password: 'Stock@1234', taglineAr: ROLE_CATALOG.stock.taglineAr, descAr: ROLE_CATALOG.stock.descAr },
  { roleKey: 'platform', labelAr: ROLE_CATALOG.platform.nameAr, labelEn: 'Platform Admin', email: 'platform@orvex.app', password: 'Platform@1234', taglineAr: ROLE_CATALOG.platform.taglineAr, descAr: ROLE_CATALOG.platform.descAr },
];

export function ensureDemoSeed(): void {
  if (!isDemoModeEnabled()) return;
  const demoTenant = 'demo-co';
  const soloTenant = 'solo-rep';

  const existing = db.prepare('SELECT id FROM tenants WHERE id = ?').get(demoTenant);
  if (!existing) {
    seedTenantCore(demoTenant, 'شركة النخبة للتجارة والتوزيع (تجريبي)', 'distribution', true);
    seedTenantCore(soloTenant, 'مساحة المندوب المستقل — سامي الحربي (تجريبي)', 'distribution', true);

  const empRepId = `${demoTenant}:emp-rep1`;
  const empSalesId = `${demoTenant}:emp-sales1`;
  db.prepare('INSERT OR IGNORE INTO employees (id, tenant_id, name, job, branch_id, salary, allowance, phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    empRepId,
    demoTenant,
    'خالد العمري',
    'مندوب مبيعات ميداني',
    `${demoTenant}:br-main`,
    toMinor(4500, 'SAR'),
    toMinor(800, 'SAR'),
    '0551002001',
    nowIso(),
  );
  db.prepare('INSERT OR IGNORE INTO employees (id, tenant_id, name, job, branch_id, salary, allowance, phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    empSalesId,
    demoTenant,
    'سارة القحطاني',
    'أخصائية مبيعات',
    `${demoTenant}:br-main`,
    toMinor(5200, 'SAR'),
    toMinor(500, 'SAR'),
    '0551002002',
    nowIso(),
  );

  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, tenant_id, name, email, phone, pass_hash, role_id, role_key, branch_id, rep_id, perms_json, is_independent, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
  );

  for (const acc of TEST_ACCOUNTS) {
    const uId = `${demoTenant}:u-${acc.roleKey}`;
    const rId = `${demoTenant}:${acc.roleKey}`;
    const repRef = acc.roleKey === 'sales' ? empRepId : null;
    insertUser.run(uId, demoTenant, acc.labelAr, acc.email, '', hashPassword(acc.password), rId, acc.roleKey, `${demoTenant}:br-main`, repRef, null, 0, nowIso());
  }

  // Seed demo business data for demo-co
  const wh = `${demoTenant}:wh-main`;
  const cat1 = `${demoTenant}:cat-1`;
  const cat2 = `${demoTenant}:cat-2`;
  const cat3 = `${demoTenant}:cat-3`;

  const items = [
    { id: `${demoTenant}:it-1`, name: 'أرز بسمتي فاخر 10 كجم', barcode: '6281000100011', cat: cat1, unit: 'كيس', factor: 1, srv: 0, price: 85, cost: 62, min: 15 },
    { id: `${demoTenant}:it-2`, name: 'زيت زيتون بكر 1 لتر', barcode: '6281000100028', cat: cat1, unit: 'كرتون (12)', factor: 12, srv: 0, price: 32, cost: 22, min: 20 },
    { id: `${demoTenant}:it-3`, name: 'مياه معدنية عبوة 330 مل', barcode: '6281000100035', cat: cat2, unit: 'حبة', factor: 1, srv: 0, price: 1.5, cost: 0.9, min: 100 },
    { id: `${demoTenant}:it-4`, name: 'قهوة عربية محمصة 500 جم', barcode: '6281000100042', cat: cat2, unit: 'حبة', factor: 1, srv: 0, price: 48, cost: 31, min: 12 },
    { id: `${demoTenant}:it-5`, name: 'خدمة توصيل وصيانة مبردات', barcode: 'SRV-001', cat: cat3, unit: 'خدمة', factor: 1, srv: 1, price: 150, cost: 0, min: 0 },
  ];
  for (const it of items) {
    db.prepare(
      'INSERT OR IGNORE INTO items (id, tenant_id, name, sku, barcode, category_id, unit_name, unit_factor, is_service, price, cost, min_stock, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
    ).run(it.id, demoTenant, it.name, it.barcode, it.barcode, it.cat, it.unit, it.factor, it.srv, toMinor(it.price, 'SAR'), toMinor(it.cost, 'SAR'), it.min, nowIso());
  }

  const cust1 = `${demoTenant}:p-c1`;
  const cust2 = `${demoTenant}:p-c2`;
  const sup1 = `${demoTenant}:p-s1`;
  db.prepare(
    'INSERT OR IGNORE INTO parties (id, tenant_id, type, entity_kind, name, shop_name, phone, address, city, lat, lng, credit_limit, group_name, opening, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(cust1, demoTenant, 'customer', 'external', 'فهد السبيعي', 'أسواق الروضة المركزي', '0501234561', 'حي الروضة', 'الرياض', 24.745, 46.772, toMinor(25000, 'SAR'), 'جملة', toMinor(500, 'SAR'), nowIso());
  db.prepare(
    'INSERT OR IGNORE INTO parties (id, tenant_id, type, entity_kind, name, shop_name, phone, address, city, lat, lng, credit_limit, group_name, opening, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(cust2, demoTenant, 'customer', 'external', 'ماجد الشمري', 'تموينات الأمل', '0501234562', 'حي الياسمين', 'الرياض', 24.819, 46.647, toMinor(10000, 'SAR'), 'تجزئة', 0, nowIso());
  db.prepare(
    'INSERT OR IGNORE INTO parties (id, tenant_id, type, entity_kind, name, shop_name, phone, address, city, credit_limit, group_name, opening, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(sup1, demoTenant, 'supplier', 'external', 'مؤسسة الإمداد الوطنية', 'مستودعات الإمداد', '0114008800', 'المدينة الصناعية', 'الرياض', 0, 'موردون رئيسيون', toMinor(1200, 'SAR'), nowIso());

  const adminActor = { id: `${demoTenant}:u-owner`, name: 'مسؤول المنشأة' };

  // Opening Capital 150,000 into Main Cash
  postDocumentTx(demoTenant, adminActor, {
    kind: 'opening',
    accountId: `${demoTenant}-1000`,
    amount: 150000,
    memo: 'رصيد افتتاحي للنقدية ورأس المال',
  });

  // Opening balances for cust1 (+500 receivable) and sup1 (+1200 payable)
  postDocumentTx(demoTenant, adminActor, {
    kind: 'opening',
    accountId: `${demoTenant}-1100`,
    partyId: cust1,
    amount: 500,
    memo: 'رصيد سابق مستحق على أسواق الروضة المركزي',
  });
  postDocumentTx(demoTenant, adminActor, {
    kind: 'opening',
    accountId: `${demoTenant}-2000`,
    partyId: sup1,
    amount: 1200,
    memo: 'رصيد سابق مستحق لمؤسسة الإمداد الوطنية',
  });

  // Purchase stock (credit) + Purchase return (credit) + Bank payment
  const seedPurchase = postDocumentTx(demoTenant, adminActor, {
    kind: 'purchase',
    partyId: sup1,
    payMethod: 'credit',
    lines: [
      { itemId: `${demoTenant}:it-1`, qty: 120, price: 62, loc: `wh:${wh}` },
      { itemId: `${demoTenant}:it-2`, qty: 120, price: 22, loc: `wh:${wh}` },
      { itemId: `${demoTenant}:it-3`, qty: 600, price: 0.9, loc: `wh:${wh}` },
      { itemId: `${demoTenant}:it-4`, qty: 80, price: 31, loc: `wh:${wh}` },
    ],
    memo: 'توريد بضاعة أول المدة',
  }) as { id: string };
  postDocumentTx(demoTenant, adminActor, {
    kind: 'purchase_return',
    origDocId: seedPurchase.id,
    partyId: sup1,
    payMethod: 'credit',
    lines: [{ itemId: `${demoTenant}:it-1`, qty: 2, price: 62, loc: `wh:${wh}` }],
    memo: 'مرتجع توريد تالف العبوة',
  });
  postDocumentTx(demoTenant, adminActor, {
    kind: 'payment',
    partyId: sup1,
    payMethod: 'bank',
    amount: 3000,
    memo: 'دفعة بنكية أولى للمورد',
  });

  // Load custody goods for rep
  postDocumentTx(demoTenant, adminActor, {
    kind: 'load',
    repId: empRepId,
    lines: [
      { itemId: `${demoTenant}:it-1`, qty: 20, cost: 62, loc: `wh:${wh}` },
      { itemId: `${demoTenant}:it-4`, qty: 15, cost: 31, loc: `wh:${wh}` },
    ],
    memo: 'تحميل بضاعة عهدة المندوب خالد',
  });

  // Reinforce rep custody cash
  postDocumentTx(demoTenant, adminActor, {
    kind: 'custody_reinforce',
    repId: empRepId,
    amount: 2000,
    memo: 'عهدة تشغيلية افتتاحية للمندوب',
  });

  // Partial sale + credit sale return + receipt voucher for cust1
  const seedSale = postDocumentTx(demoTenant, adminActor, {
    kind: 'sale',
    partyId: cust1,
    repId: empRepId,
    custodyCash: true,
    payMethod: 'partial',
    paid: 800,
    lines: [
      { itemId: `${demoTenant}:it-1`, qty: 10, price: 85 },
      { itemId: `${demoTenant}:it-4`, qty: 5, price: 48 },
    ],
    memo: 'فاتورة بيع جزئي — عهدة المندوب',
  }) as { id: string };
  postDocumentTx(demoTenant, adminActor, {
    kind: 'sale_return',
    origDocId: seedSale.id,
    partyId: cust1,
    repId: empRepId,
    payMethod: 'credit',
    lines: [{ itemId: `${demoTenant}:it-4`, qty: 2, price: 48 }],
    memo: 'مرتجع مبيعات من العميل',
  });
  postDocumentTx(demoTenant, adminActor, {
    kind: 'receipt',
    partyId: cust1,
    repId: empRepId,
    custodyCash: true,
    payMethod: 'cash',
    amount: 200,
    memo: 'سند قبض دفعة من الحساب',
  });

  // Cash sale from main warehouse for cust2
  postDocumentTx(demoTenant, adminActor, {
    kind: 'sale',
    partyId: cust2,
    payMethod: 'cash',
    lines: [
      { itemId: `${demoTenant}:it-2`, qty: 10, price: 32, loc: `wh:${wh}` },
      { itemId: `${demoTenant}:it-5`, qty: 1, price: 150, loc: `wh:${wh}` },
    ],
    memo: 'فاتورة مبيعات وخدمة نقدية',
  });

  // Custody expense
  postDocumentTx(demoTenant, adminActor, {
    kind: 'expense',
    repId: empRepId,
    source: 'custody',
    expenseItem: 'وقود',
    amount: 140,
    memo: 'وقود سيارة التوزيع',
  });

  // Visits & Tasks
  db.prepare('INSERT OR IGNORE INTO visits (id, tenant_id, party_id, rep_id, date, time, status, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    uid(),
    demoTenant,
    cust1,
    empRepId,
    todayIso(),
    '09:30',
    'planned',
    0,
    nowIso(),
  );
  db.prepare('INSERT OR IGNORE INTO visits (id, tenant_id, party_id, rep_id, date, time, status, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    uid(),
    demoTenant,
    cust2,
    empRepId,
    todayIso(),
    '11:00',
    'planned',
    1,
    nowIso(),
  );
  db.prepare('INSERT OR IGNORE INTO tasks (id, tenant_id, title, date, done, rep_id, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)').run(
    uid(),
    demoTenant,
    'مراجعة تحصيل أسواق الروضة',
    todayIso(),
    empRepId,
    nowIso(),
  );

  // Fixed Asset & POS Shift
  db.prepare('INSERT OR IGNORE INTO assets (id, tenant_id, name, category, cost, life_years, method, accum, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    uid(),
    demoTenant,
    'سيارة توزيع مبردة — هيونداي',
    'مركبات',
    toMinor(96000, 'SAR'),
    5,
    'straight',
    toMinor(4800, 'SAR'),
    'active',
    nowIso(),
  );
  db.prepare('INSERT OR IGNORE INTO shifts (id, tenant_id, code, user_id, opening, expected, status, opened_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    uid(),
    demoTenant,
    'SHF-0001',
    `${demoTenant}:u-sales`,
    toMinor(500, 'SAR'),
    toMinor(500, 'SAR'),
    'open',
    nowIso(),
  );

  // Sample Recurring Templates (idempotent by deterministic IDs)
  db.prepare(
    `INSERT OR IGNORE INTO recurring_templates
     (id, tenant_id, title, kind, frequency, interval_days, next_run_date, end_date, auto_post, branch_id, party_id, pay_method, source, expense_item, amount, lines_json, memo, active, run_count, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '', 1, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
  ).run(
    `${demoTenant}:rec-rent`,
    demoTenant,
    'إيجار المستودع والمعرض الشهري',
    'expense',
    'monthly',
    30,
    todayIso(),
    `${demoTenant}:br-main`,
    null,
    'bank',
    'cash',
    'إيجار',
    toMinor(3500, 'SAR'),
    '[]',
    'استحقاق إيجار شهري مجدول',
    `${demoTenant}:u-owner`,
    nowIso(),
    nowIso(),
  );
  db.prepare(
    `INSERT OR IGNORE INTO recurring_templates
     (id, tenant_id, title, kind, frequency, interval_days, next_run_date, end_date, auto_post, branch_id, party_id, pay_method, source, expense_item, amount, lines_json, memo, active, run_count, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '', 0, ?, ?, ?, '', '', ?, ?, ?, 1, 0, ?, ?, ?)`,
  ).run(
    `${demoTenant}:rec-supply-weekly`,
    demoTenant,
    'توريد أسبوعي — أسواق الروضة',
    'sale',
    'weekly',
    7,
    todayIso(),
    `${demoTenant}:br-main`,
    cust1,
    'credit',
    toMinor(900, 'SAR'),
    JSON.stringify([{ itemId: `${demoTenant}:it-1`, qty: 10, unitFactor: 1, unitName: 'كرتون', price: toMinor(90, 'SAR'), discount: 0 }]),
    'فاتورة توريد أسبوعية متكررة',
    `${demoTenant}:u-owner`,
    nowIso(),
    nowIso(),
  );

  // Seed a simple independent rep workspace too (roleKey = sales + is_independent = 1)
  db.prepare('INSERT OR IGNORE INTO employees (id, tenant_id, name, job, branch_id, salary, phone, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)').run(
    `${soloTenant}:emp-solo`,
    soloTenant,
    'سامي الحربي',
    'مندوب مستقل',
    `${soloTenant}:br-main`,
    '0559990001',
    nowIso(),
  );
  insertUser.run(
    `${soloTenant}:u-independent`,
    soloTenant,
    'سامي الحربي (مندوب مستقل)',
    'solo@orvex.app',
    '',
    hashPassword('Solo@1234'),
    `${soloTenant}:sales`,
    'sales',
    `${soloTenant}:br-main`,
    `${soloTenant}:emp-solo`,
    JSON.stringify(INDEPENDENT_SALES_PERMS),
    1,
    nowIso(),
  );
  const soloActor = { id: `${soloTenant}:u-independent`, name: 'سامي الحربي' };
  const soloItem = `${soloTenant}:it-1`;
  db.prepare('INSERT OR IGNORE INTO items (id, tenant_id, name, barcode, unit_name, unit_factor, is_service, price, cost, min_stock, active, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?, 5, 1, ?)').run(
    soloItem,
    soloTenant,
    'صنف توزيع مستقل',
    '6289000100011',
    'حبة',
    toMinor(45, 'SAR'),
    toMinor(30, 'SAR'),
    nowIso(),
  );
  const soloCust = `${soloTenant}:p-c1`;
  db.prepare('INSERT OR IGNORE INTO parties (id, tenant_id, type, name, shop_name, phone, credit_limit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    soloCust,
    soloTenant,
    'customer',
    'بقالة السلام',
    'بقالة السلام',
    '0508887766',
    toMinor(5000, 'SAR'),
    nowIso(),
  );
  postDocumentTx(soloTenant, soloActor, {
    kind: 'opening',
    accountId: `${soloTenant}-1005`,
    amount: 5000,
    memo: 'رصيد عهدة افتتاحي',
  });
  }

  // Idempotent upgrades for existing or freshly seeded databases
  seedTenantCore(demoTenant, 'شركة النخبة للتجارة والتوزيع (تجريبي)', 'distribution', true);
  seedTenantCore(soloTenant, 'مساحة المندوب المستقل — سامي الحربي (تجريبي)', 'distribution', true);

  // Sync standard built-in 6 core role definitions
  for (const rk of Object.keys(DEFAULT_ROLE_PERMS) as RoleKey[]) {
    const def = DEFAULT_ROLE_PERMS[rk];
    for (const tId of [demoTenant, soloTenant]) {
      db.prepare('UPDATE roles SET name_ar = ?, name_en = ?, perms_json = ? WHERE id = ? AND role_key = ?').run(
        def.nameAr,
        def.nameEn,
        JSON.stringify(def.perms),
        `${tId}:${rk}`,
        rk,
      );
    }
  }

  const upsertDemoUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, tenant_id, name, email, phone, pass_hash, role_id, role_key, branch_id, rep_id, perms_json, is_independent, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
  );
  for (const acc of TEST_ACCOUNTS) {
    const uId = `${demoTenant}:u-${acc.roleKey}`;
    const rId = `${demoTenant}:${acc.roleKey}`;
    const repRef = acc.roleKey === 'sales' ? `${demoTenant}:emp-rep1` : null;
    upsertDemoUser.run(uId, demoTenant, acc.labelAr, acc.email, '', hashPassword(acc.password), rId, acc.roleKey, `${demoTenant}:br-main`, repRef, null, 0, nowIso());
  }
  // Ensure sales@orvex.app is linked to emp-rep1 so sales/custody/targets flows work cleanly
  db.prepare("UPDATE users SET rep_id = ? WHERE id = ? AND (rep_id IS NULL OR rep_id = '')").run(
    `${demoTenant}:emp-rep1`,
    `${demoTenant}:u-sales`,
  );
  // Ensure solo-rep workspace user exists cleanly
  upsertDemoUser.run(
    `${soloTenant}:u-independent`,
    soloTenant,
    'سامي الحربي (مندوب مستقل)',
    'solo@orvex.app',
    '',
    hashPassword('Solo@1234'),
    `${soloTenant}:sales`,
    'sales',
    `${soloTenant}:br-main`,
    `${soloTenant}:emp-solo`,
    JSON.stringify(INDEPENDENT_SALES_PERMS),
    1,
    nowIso(),
  );

  const demoTargetCount = (db.prepare('SELECT COUNT(*) as c FROM sales_targets WHERE tenant_id = ?').get(demoTenant) as { c: number }).c;
  if (demoTargetCount === 0) {
    const mBounds = resolvePeriodBounds('monthly');
    const yBounds = resolvePeriodBounds('yearly');
    const insertTarget = db.prepare(
      `INSERT INTO sales_targets (id, tenant_id, scope_type, rep_id, branch_id, period_type, metric_type, period_key, start_date, end_date, target_value, commission_rate, return_policy, status, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
    );
    insertTarget.run(
      `${demoTenant}:tgt-rep-sales`,
      demoTenant,
      'rep',
      `${demoTenant}:emp-rep1`,
      `${demoTenant}:br-main`,
      'monthly',
      'sales_amount',
      mBounds.periodKey,
      mBounds.startDate,
      mBounds.endDate,
      toMinor(25000, 'SAR'),
      2.5,
      'net_ex_tax',
      'هدف المبيعات الشهري للمندوب خالد العمري (صافي بعد المرتجع ودون الضريبة)',
      `${demoTenant}:u-owner`,
      nowIso(),
      nowIso(),
    );
    insertTarget.run(
      `${demoTenant}:tgt-rep-coll`,
      demoTenant,
      'rep',
      `${demoTenant}:emp-rep1`,
      `${demoTenant}:br-main`,
      'monthly',
      'collection_amount',
      mBounds.periodKey,
      mBounds.startDate,
      mBounds.endDate,
      toMinor(15000, 'SAR'),
      1.5,
      'net_ex_tax',
      'هدف التحصيل النقدي الشهري للمندوب خالد العمري',
      `${demoTenant}:u-owner`,
      nowIso(),
      nowIso(),
    );
    insertTarget.run(
      `${demoTenant}:tgt-sales-emp`,
      demoTenant,
      'rep',
      `${demoTenant}:emp-sales1`,
      `${demoTenant}:br-main`,
      'monthly',
      'sales_amount',
      mBounds.periodKey,
      mBounds.startDate,
      mBounds.endDate,
      toMinor(40000, 'SAR'),
      2.5,
      'net_ex_tax',
      'هدف المبيعات الشهري — سارة القحطاني',
      `${demoTenant}:u-owner`,
      nowIso(),
      nowIso(),
    );
    insertTarget.run(
      `${demoTenant}:tgt-team-yearly`,
      demoTenant,
      'team',
      null,
      `${demoTenant}:br-main`,
      'yearly',
      'sales_amount',
      yBounds.periodKey,
      yBounds.startDate,
      yBounds.endDate,
      toMinor(450000, 'SAR'),
      3.0,
      'net_ex_tax',
      'الهدف السنوي لفريق التوزيع والمبيعات',
      `${demoTenant}:u-owner`,
      nowIso(),
      nowIso(),
    );
  }

  const leaveCount = (db.prepare('SELECT COUNT(*) as c FROM leaves WHERE tenant_id = ?').get(demoTenant) as { c: number }).c;
  if (leaveCount === 0) {
    const mBounds = resolvePeriodBounds('monthly');
    const leaveDay = `${mBounds.periodKey}-27`;
    db.prepare('INSERT INTO leaves (id, tenant_id, employee_id, start_date, end_date, kind, approved, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)').run(
      `${demoTenant}:lv-1`,
      demoTenant,
      `${demoTenant}:emp-rep1`,
      leaveDay,
      leaveDay,
      'annual',
      'إجازة مجدولة يوم واحد — تُخصم من أيام العمل المتبقية للهدف',
      nowIso(),
    );
  }

  const soloTargetCount = (db.prepare('SELECT COUNT(*) as c FROM sales_targets WHERE tenant_id = ?').get(soloTenant) as { c: number }).c;
  if (soloTargetCount === 0) {
    const mBounds = resolvePeriodBounds('monthly');
    db.prepare(
      `INSERT INTO sales_targets (id, tenant_id, scope_type, rep_id, branch_id, period_type, metric_type, period_key, start_date, end_date, target_value, commission_rate, return_policy, status, notes, created_by, created_at, updated_at)
       VALUES (?, ?, 'rep', ?, ?, 'monthly', 'sales_amount', ?, ?, ?, ?, 3.0, 'net_ex_tax', 'active', ?, ?, ?, ?)`,
    ).run(
      `${soloTenant}:tgt-solo`,
      soloTenant,
      `${soloTenant}:emp-solo`,
      `${soloTenant}:br-main`,
      mBounds.periodKey,
      mBounds.startDate,
      mBounds.endDate,
      toMinor(18000, 'SAR'),
      'هدفي الشخصي الشهري للمندوب المستقل',
      `${soloTenant}:u-independent`,
      nowIso(),
      nowIso(),
    );
  }

  const draftCount = (db.prepare("SELECT COUNT(*) as c FROM docs WHERE tenant_id = ? AND status = 'draft'").get(demoTenant) as { c: number }).c;
  if (draftCount === 0) {
    saveDraftTx(demoTenant, { id: `${demoTenant}:u-owner`, name: 'مسؤول المنشأة' }, {
      kind: 'sale',
      partyId: `${demoTenant}:p-c2`,
      repId: `${demoTenant}:emp-rep1`,
      payMethod: 'credit',
      lines: [{ itemId: `${demoTenant}:it-1`, qty: 4, price: 85, unitFactor: 1, unitName: 'كيس' }],
      memo: 'مسودة فاتورة مبيعات قيد المراجعة — لا تؤثر على القيود أو المخزون حتى الترحيل',
    });
  }
}

export function resetDemoWorkspace(): void {
  if (!isDemoModeEnabled()) {
    throw new Error('الوضع التجريبي معطّل.');
  }
  const demoTenants = ['demo-co', 'solo-rep'];
  const tablesWithTenant = [
    'version_snapshots',
    'dashboard_role_layouts',
    'leaves',
    'commission_tiers',
    'target_revisions',
    'sales_targets',
    'idempotency_keys',
    'kv',
    'notifications',
    'rules',
    'apikeys',
    'shifts',
    'assets',
    'installments',
    'tasks',
    'visits',
    'attendance',
    'employees',
    'audit',
    'closed_periods',
    'approvals',
    'journals',
    'moves',
    'docs',
    'items',
    'units',
    'categories',
    'parties',
    'cost_centers',
    'exchange_rates',
    'accounts',
    'warehouses',
    'branches',
    'bank_reconciliations',
    'custody_settlements',
    'daily_closes',
    'cost_history',
    'users',
    'roles',
  ];
  const tx = db.transaction(() => {
    for (const tId of demoTenants) {
      db.prepare('DELETE FROM sessions WHERE tenant_id = ?').run(tId);
      for (const tbl of tablesWithTenant) {
        db.prepare(`DELETE FROM ${tbl} WHERE tenant_id = ?`).run(tId);
      }
      db.prepare('DELETE FROM tenants WHERE id = ?').run(tId);
    }
    ensureDemoSeed();
  });
  tx();
}

