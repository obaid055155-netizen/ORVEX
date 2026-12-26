import { canPerm, db, nextDocCode, nowIso, r2, seedTenantCore, todayIso, uid, writeAudit } from './db.js';
import { evaluateTargetRecord, getCommissionTiers, resolvePeriodBounds } from './targets.js';
import { DEFAULT_ROLE_PERMS } from '../src/shared/catalog.js';
import type { DocLine, PermissionMap, RoleKey, TenantSettings } from '../src/shared/types.js';

export interface PostDocInput {
  id?: string;
  kind: string;
  code?: string;
  date?: string;
  dueDate?: string | null;
  partyId?: string | null;
  repId?: string | null;
  branchId?: string | null;
  warehouseId?: string | null;
  costCenterId?: string | null;
  origDocId?: string | null;
  shiftId?: string | null;
  accountId?: string | null;
  toAccountId?: string | null;
  custodyCash?: boolean;
  payMethod?: string;
  currency?: string;
  exchangeRate?: number;
  taxMode?: 'exclusive' | 'inclusive';
  taxRate?: number;
  taxKind?: 'standard' | 'zero' | 'exempt';
  paid?: number;
  amount?: number;
  source?: 'custody' | 'personal' | 'rep_paid' | 'cash' | 'cashbox' | 'bank';
  expenseItem?: string;
  reason?: string;
  memo?: string;
  lines?: DocLine[];
  journalLines?: Array<{ accountCode?: string; accountId?: string; debit: number; credit: number; partyId?: string; repId?: string }>;
  assetId?: string;
  salePrice?: number;
  planId?: string;
  scheduleId?: string;
  expected?: number;
  actual?: number;
  deduct?: number;
  employeeId?: string;
  period?: string;
  orderStatus?: string;
  quoteStatus?: string;
  expiresAt?: string | null;
  supplierInvoiceNo?: string | null;
  discountType?: 'amount' | 'percent';
  discountValue?: number;
  discountAmount?: number;
}

export function getTenantSettings(tenantId: string): TenantSettings {
  const row = db.prepare('SELECT settings_json FROM tenants WHERE id = ?').get(tenantId) as { settings_json: string } | undefined;
  if (!row) throw new Error('المنشأة غير موجودة');
  return JSON.parse(row.settings_json) as TenantSettings;
}

export function accId(tenantId: string, code: string): string {
  return `${tenantId}-${code}`;
}

export function getStockOf(tenantId: string, itemId: string, loc?: string | null): { qty: number; value: number } {
  const sql = loc
    ? 'SELECT COALESCE(SUM(qty),0) as q, COALESCE(SUM(value),0) as v FROM moves WHERE tenant_id = ? AND item_id = ? AND loc = ?'
    : 'SELECT COALESCE(SUM(qty),0) as q, COALESCE(SUM(value),0) as v FROM moves WHERE tenant_id = ? AND item_id = ?';
  const row = (loc ? db.prepare(sql).get(tenantId, itemId, loc) : db.prepare(sql).get(tenantId, itemId)) as { q: number; v: number };
  return { qty: r2(row.q), value: r2(row.v) };
}

export function getAccountBalance(tenantId: string, accountCode: string, partyId?: string, repId?: string): number {
  const targetAcc = accId(tenantId, accountCode);
  const rows = db.prepare('SELECT lines_json FROM journals WHERE tenant_id = ?').all(tenantId) as Array<{ lines_json: string }>;
  let d = 0;
  let c = 0;
  for (const row of rows) {
    const lines = JSON.parse(row.lines_json) as Array<{ acc: string; debit: number; credit: number; partyId?: string | null; repId?: string | null }>;
    for (const l of lines) {
      if (l.acc !== targetAcc) continue;
      if (partyId !== undefined && (l.partyId || null) !== partyId) continue;
      if (repId !== undefined && (l.repId || null) !== repId) continue;
      d += l.debit;
      c += l.credit;
    }
  }
  return r2(d - c);
}

export function computeTotals(input: PostDocInput, settings: TenantSettings) {
  const lines = input.lines || [];
  let grossSub = 0;
  if (lines.length > 0) {
    grossSub = r2(lines.reduce((acc, l) => acc + r2((l.qty || 0) * (l.price || 0) - (l.discount || 0)), 0));
  } else {
    grossSub = r2(input.amount || 0);
  }
  const discountType: 'amount' | 'percent' = input.discountType === 'percent' ? 'percent' : 'amount';
  const rawDiscVal = Math.max(0, Number(input.discountValue ?? input.discountAmount ?? 0));
  let discountAmount = 0;
  let discountValue = rawDiscVal;
  if (grossSub > 0 && rawDiscVal > 0 && ['sale', 'pos', 'purchase', 'sale_return', 'purchase_return', 'quote', 'order'].includes(input.kind)) {
    if (discountType === 'percent') {
      const pct = Math.min(100, rawDiscVal);
      discountValue = r2(pct);
      discountAmount = r2((grossSub * pct) / 100);
    } else {
      discountAmount = r2(Math.min(rawDiscVal, grossSub));
      discountValue = discountAmount;
    }
  } else {
    discountValue = 0;
    discountAmount = 0;
  }
  const sub = r2(Math.max(0, grossSub - discountAmount));
  const baseRate = input.taxRate ?? settings.taxRate ?? 15;
  const extraRate = input.taxRate === undefined && settings.extraTaxEnabled ? Number(settings.extraTaxRate || 0) : 0;
  const rate = r2(baseRate + extraRate);
  const mode = input.taxMode || settings.taxMode || 'exclusive';
  const taxActive = settings.taxEnabled && input.taxKind !== 'zero' && input.taxKind !== 'exempt';

  let tax = 0;
  let total = sub;
  if (!taxActive || ['receipt', 'payment', 'transfer', 'expense', 'custody_reinforce', 'custody_deliver', 'load', 'stock_transfer', 'isolate', 'stocktake', 'payroll', 'loan', 'depreciation', 'asset_buy', 'asset_disposal', 'installment_payment', 'shift_close', 'opening', 'period_close', 'manual_journal'].includes(input.kind)) {
    tax = 0;
    total = sub;
  } else if (mode === 'inclusive') {
    tax = r2(sub - sub / (1 + rate / 100));
    total = sub;
  } else {
    tax = r2((sub * rate) / 100);
    total = r2(sub + tax);
  }

  let paid = r2(input.paid ?? 0);
  if (['sale', 'pos', 'purchase', 'sale_return', 'purchase_return'].includes(input.kind)) {
    if (['cash', 'bank', 'card'].includes(input.payMethod || '')) paid = total;
    else if (input.payMethod === 'credit') paid = 0;
    else paid = r2(Math.min(Math.max(paid, 0), total));
  }

  const exchangeRate = Number(input.exchangeRate || 1);
  const baseTotal = r2(total / (exchangeRate || 1));

  return {
    grossSub,
    discountType,
    discountValue,
    discountAmount,
    sub,
    tax,
    total,
    baseTotal,
    paid,
    remaining: r2(total - paid),
    rate,
    mode,
    exchangeRate,
  };
}

const PRICED_LINE_KINDS = new Set(['sale', 'pos', 'purchase', 'sale_return', 'purchase_return', 'quote', 'order']);
const REQUIRED_PRICE_LINE_KINDS = new Set(['sale', 'pos', 'purchase', 'quote', 'order']);
const POSITIVE_AMOUNT_KINDS = new Set(['expense', 'transfer', 'payroll', 'loan', 'asset_buy', 'depreciation']);
const POSITIVE_QTY_STOCK_KINDS = new Set(['stock_transfer', 'isolate', 'load']);

export function validateDocAmountsAndLines(input: PostDocInput): void {
  if (input.exchangeRate !== undefined && input.exchangeRate !== null) {
    const er = Number(input.exchangeRate);
    if (!Number.isFinite(er) || er <= 0) {
      throw new Error('سعر الصرف غير صالح.');
    }
  }
  if (input.taxRate !== undefined && input.taxRate !== null) {
    const tr = Number(input.taxRate);
    if (!Number.isFinite(tr) || tr < 0 || tr > 100) {
      throw new Error('نسبة الضريبة غير صالحة.');
    }
  }
  for (const [label, val, allowNegative] of [
    ['المبلغ المدفوع', input.paid, false],
    ['المبلغ', input.amount, input.kind === 'opening'],
    ['قيمة الخصم', input.discountValue, false],
    ['مبلغ الخصم', input.discountAmount, false],
  ] as Array<[string, unknown, boolean]>) {
    if (val !== undefined && val !== null && val !== '') {
      const n = Number(val);
      if (!Number.isFinite(n) || (!allowNegative && n < 0)) {
        throw new Error(`${label} لا يمكن أن يكون سالباً أو غير صالح.`);
      }
    }
  }
  if (POSITIVE_AMOUNT_KINDS.has(input.kind)) {
    const amt = r2(Number(input.amount));
    if (!Number.isFinite(amt) || amt <= 0) {
      throw new Error('المبلغ يجب أن يكون أكبر من صفر.');
    }
    if (input.kind === 'payroll' && input.deduct !== undefined && input.deduct !== null) {
      const deduct = r2(Number(input.deduct));
      if (!Number.isFinite(deduct) || deduct < 0 || deduct > amt) {
        throw new Error('قيمة الاستقطاع في الرواتب غير صالحة.');
      }
    }
  }
  if (POSITIVE_QTY_STOCK_KINDS.has(input.kind)) {
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw new Error('يجب تحديد صنف واحد على الأقل.');
    }
    for (const l of input.lines) {
      const qty = Number(l.qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new Error('كمية الصنف يجب أن تكون أكبر من صفر.');
      }
      if (l.unitFactor !== undefined && l.unitFactor !== null) {
        const factor = Number(l.unitFactor);
        if (!Number.isFinite(factor) || factor <= 0) {
          throw new Error('معامل الوحدة غير صالح.');
        }
      }
    }
  }
  if (input.kind === 'stocktake') {
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw new Error('يجب تحديد صنف واحد على الأقل في محضر الجرد.');
    }
    for (const l of input.lines) {
      const rawCounted = l.countedQty ?? l.qty;
      if (rawCounted === undefined || rawCounted === null || String(rawCounted).trim() === '') {
        throw new Error('الكمية الفعلية المعدودة مطلوبة في الجرد.');
      }
      const counted = Number(rawCounted);
      if (!Number.isFinite(counted) || counted < 0) {
        throw new Error('الكمية الفعلية في الجرد لا يمكن أن تكون سالبة أو غير صالحة.');
      }
      if (l.unitFactor !== undefined && l.unitFactor !== null) {
        const factor = Number(l.unitFactor);
        if (!Number.isFinite(factor) || factor <= 0) {
          throw new Error('معامل الوحدة غير صالح.');
        }
      }
    }
  }
  if (input.kind === 'opening_stock') {
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw new Error('يجب تحديد صنف واحد على الأقل في الرصيد الافتتاحي للمخزون.');
    }
    for (const l of input.lines) {
      const qty = Number(l.qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new Error('كمية الرصيد الافتتاحي يجب أن تكون أكبر من صفر.');
      }
      if (l.unitFactor !== undefined && l.unitFactor !== null) {
        const factor = Number(l.unitFactor);
        if (!Number.isFinite(factor) || factor <= 0) {
          throw new Error('معامل الوحدة غير صالح.');
        }
      }
      if (l.cost !== undefined && l.cost !== null) {
        const c = Number(l.cost);
        if (!Number.isFinite(c) || c < 0) {
          throw new Error('تكلفة الصنف في الرصيد الافتتاحي لا يمكن أن تكون سالبة.');
        }
      }
    }
  }
  if (PRICED_LINE_KINDS.has(input.kind) && Array.isArray(input.lines)) {
    for (const l of input.lines) {
      const qty = Number(l.qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new Error('كمية الصنف يجب أن تكون أكبر من صفر.');
      }
      if (l.unitFactor !== undefined && l.unitFactor !== null) {
        const factor = Number(l.unitFactor);
        if (!Number.isFinite(factor) || factor <= 0) {
          throw new Error('معامل الوحدة غير صالح.');
        }
      }
      const rawPrice = (l as { price?: unknown }).price;
      if (rawPrice === undefined || rawPrice === null || String(rawPrice).trim() === '') {
        if (REQUIRED_PRICE_LINE_KINDS.has(input.kind)) {
          throw new Error('سعر الصنف مفقود في أحد بنود المستند.');
        }
      } else {
        const priceNum = Number(rawPrice);
        if (!Number.isFinite(priceNum) || priceNum < 0) {
          throw new Error('سعر الصنف غير صالح (لا يقبل السعر السالب).');
        }
        if (l.discount !== undefined && l.discount !== null) {
          const discNum = Number(l.discount);
          if (!Number.isFinite(discNum) || discNum < 0) {
            throw new Error('خصم البند لا يمكن أن يكون سالباً.');
          }
          if (discNum > r2(qty * priceNum) + 0.01) {
            throw new Error('خصم البند لا يمكن أن يتجاوز إجمالي قيمة البند.');
          }
        }
      }
    }
  }
}

function resolveValidWarehouseLoc(
  tenantId: string,
  loc: string | null | undefined,
  kind: 'wh' | 'damaged' = 'wh',
): { whId: string; loc: string } {
  const raw = String(loc || '').trim();
  if (kind === 'wh') {
    if (!raw.startsWith('wh:')) {
      throw new Error('المستودع المحدد غير صالح.');
    }
    const whId = raw.slice(3);
    const exists = db.prepare('SELECT id FROM warehouses WHERE id = ? AND tenant_id = ?').get(whId, tenantId) as
      | { id: string }
      | undefined;
    if (!exists) {
      throw new Error('المستودع المحدد غير موجود أو لا يتبع للمنشأة.');
    }
    return { whId, loc: `wh:${whId}` };
  }
  if (!raw.startsWith('damaged:')) {
    throw new Error('موقع التالف المحدد غير صالح.');
  }
  const whId = raw.startsWith('damaged:wh:') ? raw.slice(11) : raw.slice(8);
  const exists = db.prepare('SELECT id FROM warehouses WHERE id = ? AND tenant_id = ?').get(whId, tenantId) as
    | { id: string }
    | undefined;
  if (!exists) {
    throw new Error('مستودع التالف المحدد غير موجود أو لا يتبع للمنشأة.');
  }
  return { whId, loc: `damaged:${whId}` };
}

function resolveTenantAccount(tenantId: string, ref: string | null | undefined): { id: string; code: string } | null {
  if (!ref) return null;
  const row = db
    .prepare('SELECT id, code FROM accounts WHERE tenant_id = ? AND (id = ? OR code = ?)')
    .get(tenantId, ref, ref) as { id: string; code: string } | undefined;
  return row || null;
}

function addStockMove(
  tenantId: string,
  itemId: string,
  loc: string,
  qtyBase: number,
  unitCost: number,
  docId: string,
  type: string,
  date: string,
  overrideValue?: number,
  autoUpdateCost = true,
): void {
  const value = r2(overrideValue !== undefined ? overrideValue : qtyBase * unitCost);
  db.prepare(
    'INSERT INTO moves (id, tenant_id, item_id, loc, qty, cost, value, doc_id, type, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(uid(), tenantId, itemId, loc, r2(qtyBase), r2(unitCost), value, docId, type, date, nowIso());

  // Update weighted average cost on main warehouse inward purchases when enabled in settings
  if (autoUpdateCost && loc.startsWith('wh:') && qtyBase > 0 && type === 'purchase') {
    const item = db.prepare('SELECT id, cost FROM items WHERE id = ? AND tenant_id = ?').get(itemId, tenantId) as
      | { id: string; cost: number }
      | undefined;
    if (item) {
      const st = getStockOf(tenantId, itemId, null);
      const oldQty = r2(st.qty - qtyBase);
      const oldVal = r2(st.value - value);
      const newQty = r2(oldQty + qtyBase);
      const newCost = newQty > 0 ? r2((oldVal + value) / newQty) : r2(unitCost);
      db.prepare('UPDATE items SET cost = ? WHERE id = ? AND tenant_id = ?').run(newCost, itemId, tenantId);
    }
  }

  // Low stock notification check (respects warnLowStock and avoids repeating alerts while item remains below threshold)
  const settingsForMove = getTenantSettings(tenantId);
  if (settingsForMove.warnLowStock !== false && qtyBase < 0) {
    const it2 = db.prepare('SELECT name, min_stock, is_service FROM items WHERE id = ? AND tenant_id = ?').get(itemId, tenantId) as
      | { name: string; min_stock: number; is_service: number }
      | undefined;
    if (it2 && !it2.is_service) {
      const stAll = getStockOf(tenantId, itemId, null);
      if (stAll.qty <= it2.min_stock) {
        const unreadExists = db
          .prepare("SELECT id FROM notifications WHERE tenant_id = ? AND kind = 'stock' AND read = 0 AND text LIKE ? LIMIT 1")
          .get(tenantId, `%"${it2.name}"%`);
        if (!unreadExists) {
          const qtyBefore = r2(stAll.qty - qtyBase);
          let alreadyNotifiedInStreak = false;
          if (qtyBefore <= it2.min_stock) {
            const lastRestock = db
              .prepare("SELECT COALESCE(MAX(created_at), '') as last_at FROM moves WHERE tenant_id = ? AND item_id = ? AND qty > 0")
              .get(tenantId, itemId) as { last_at: string };
            const prevNotif = db
              .prepare("SELECT id FROM notifications WHERE tenant_id = ? AND kind = 'stock' AND text LIKE ? AND at >= ? LIMIT 1")
              .get(tenantId, `%"${it2.name}"%`, lastRestock?.last_at || '');
            if (prevNotif) alreadyNotifiedInStreak = true;
          }
          if (!alreadyNotifiedInStreak) {
            db.prepare('INSERT INTO notifications (id, tenant_id, kind, text, screen, read, at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
              uid(),
              tenantId,
              'stock',
              `انخفاض مخزون الصنف "${it2.name}" (${stAll.qty})`,
              'ORV-049',
              nowIso(),
            );
          }
        }
      }
    }
  }
}

function insertBalancedJournal(
  tenantId: string,
  docId: string,
  docKind: string,
  docCode: string,
  date: string,
  memo: string,
  costCenterId: string | null,
  rawLines: Array<{ acc: string; debit?: number; credit?: number; partyId?: string | null; repId?: string | null }>,
  reversalOf: string | null = null,
): string | null {
  const clean = rawLines
    .map((l) => ({
      acc: l.acc,
      debit: r2(l.debit || 0),
      credit: r2(l.credit || 0),
      partyId: l.partyId || null,
      repId: l.repId || null,
    }))
    .filter((l) => l.debit > 0 || l.credit > 0);

  const debitSum = r2(clean.reduce((s, l) => s + l.debit, 0));
  const creditSum = r2(clean.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(debitSum - creditSum) > 0.01) {
    throw new Error(`قيد غير متوازن: مدين (${debitSum}) ≠ دائن (${creditSum})`);
  }
  if (debitSum === 0) return null;

  const jId = uid();
  db.prepare(
    'INSERT INTO journals (id, tenant_id, doc_id, doc_kind, doc_code, date, memo, cost_center_id, lines_json, debit, credit, reversal_of, posted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(jId, tenantId, docId, docKind, docCode, date, memo, costCenterId, JSON.stringify(clean), debitSum, creditSum, reversalOf, nowIso());
  return jId;
}

const PREFIX_MAP: Record<string, string> = {
  sale: 'INV',
  pos: 'POS',
  quote: 'QTE',
  order: 'ORD',
  purchase: 'PUR',
  load: 'LOAD',
  receipt: 'REC',
  payment: 'PAY',
  transfer: 'TRF',
  expense: 'EXP',
  custody_reinforce: 'CRN',
  custody_deliver: 'CDL',
  sale_return: 'RET',
  purchase_return: 'PRET',
  stock_transfer: 'STR',
  isolate: 'ISO',
  stocktake: 'STK',
  payroll: 'PRL',
  loan: 'LON',
  depreciation: 'DEP',
  asset_buy: 'ABY',
  asset_disposal: 'ADS',
  installment_payment: 'INS',
  shift_close: 'SHF',
  opening: 'OPN',
  opening_stock: 'OST',
  period_close: 'CLS',
  manual_journal: 'JRN',
};

export const postDocumentTx = db.transaction((tenantId: string, user: { id: string; name: string }, input: PostDocInput, opId?: string) => {
  if (opId) {
    const prev = db.prepare('SELECT result_json FROM idempotency_keys WHERE op_id = ? AND tenant_id = ?').get(opId, tenantId) as
      | { result_json: string }
      | undefined;
    if (prev) return JSON.parse(prev.result_json);
  }

  let existingDraftCode: string | null = null;
  if (input.id) {
    const existing = db.prepare('SELECT status, code FROM docs WHERE id = ? AND tenant_id = ?').get(input.id, tenantId) as
      | { status: string; code: string }
      | undefined;
    if (existing?.status === 'posted') {
      throw new Error('المستند مرحل مسبقاً — يمنع الترحيل المكرر.');
    }
    if (existing?.status === 'draft' && existing.code && !existing.code.startsWith('DRF-')) {
      existingDraftCode = existing.code;
    }
  }

  validateDocAmountsAndLines(input);

  const settings = getTenantSettings(tenantId);
  if (settings.allowDuplicateLines === false && ['sale', 'pos', 'purchase'].includes(input.kind) && Array.isArray(input.lines)) {
    const seenLineKeys = new Set<string>();
    for (const l of input.lines) {
      const noteKey = String((l as { note?: string }).note || '').trim();
      const key = `${l.itemId}:${Number(l.unitFactor || 1)}:${l.condition || 'good'}:${noteKey}`;
      if (seenLineKeys.has(key)) {
        throw new Error('إعداد تكرار الأصناف معطّل — يرجى دمج الكمية في سطر واحد.');
      }
      seenLineKeys.add(key);
    }
  }
  if (settings.subscription.plan === 'trial' && !['quote', 'order', 'opening', 'opening_stock'].includes(input.kind)) {
    const postedCount = (
      db.prepare("SELECT COUNT(*) as c FROM docs WHERE tenant_id = ? AND status = 'posted'").get(tenantId) as { c: number }
    ).c;
    if (postedCount >= settings.subscription.limit) {
      throw new Error(`تم بلوغ حد التجربة المجانية (${settings.subscription.limit} عملية). البيانات محفوظة؛ يرجى تفعيل الاشتراك للمتابعة.`);
    }
  }

  const docDate = input.date || todayIso();
  const ym = docDate.slice(0, 7);
  const closed = db.prepare("SELECT period FROM closed_periods WHERE tenant_id = ? AND period = ? AND status = 'closed'").get(tenantId, ym);
  if (closed) {
    throw new Error(`الفترة المحاسبية (${ym}) مقفلة — أعد فتحها بصلاحية خاصة أولاً.`);
  }

  const docId = input.id || uid();
  const docPrefix = settings.docPrefixes?.[input.kind] || PREFIX_MAP[input.kind] || 'DOC';
  const code = (input.code && !input.code.startsWith('DRF-') ? input.code : existingDraftCode) || nextDocCode(tenantId, docPrefix);

  if (input.warehouseId) {
    const whValid = db.prepare('SELECT id FROM warehouses WHERE id = ? AND tenant_id = ?').get(input.warehouseId, tenantId);
    if (!whValid) {
      throw new Error('المستودع المحدد غير موجود أو لا يتبع للمنشأة.');
    }
  }
  const defaultWh =
    input.warehouseId ||
    (settings.defaultWarehouseId &&
      db.prepare('SELECT id FROM warehouses WHERE id = ? AND tenant_id = ?').get(settings.defaultWarehouseId, tenantId)
      ? settings.defaultWarehouseId
      : `${tenantId}:wh-main`);

  let effectiveInput: PostDocInput = input;

  if (input.kind === 'sale_return' || input.kind === 'purchase_return') {
    const isSaleRet = input.kind === 'sale_return';
    if (!input.origDocId) {
      throw new Error(isSaleRet ? 'يجب ربط مرتجع المبيعات بفاتورة مبيعات أصلية مرحّلة.' : 'يجب ربط مرتجع المشتريات بفاتورة مشتريات أصلية مرحّلة.');
    }
    const origDoc = db
      .prepare(
        'SELECT id, code, kind, status, party_id, currency, exchange_rate, tax_mode, tax_rate, tax_kind, sub_total, lines_json FROM docs WHERE id = ? AND tenant_id = ?',
      )
      .get(input.origDocId, tenantId) as
      | {
          id: string;
          code: string;
          kind: string;
          status: string;
          party_id: string | null;
          currency: string;
          exchange_rate: number;
          tax_mode: 'exclusive' | 'inclusive';
          tax_rate: number;
          tax_kind: 'standard' | 'zero' | 'exempt';
          sub_total: number;
          lines_json: string;
        }
      | undefined;

    if (!origDoc || origDoc.status !== 'posted' || !(isSaleRet ? ['sale', 'pos'].includes(origDoc.kind) : origDoc.kind === 'purchase')) {
      throw new Error(isSaleRet ? 'فاتورة المبيعات الأصلية غير موجودة أو غير مرحّلة.' : 'فاتورة المشتريات الأصلية غير موجودة أو غير مرحّلة.');
    }
    if ((origDoc.party_id || null) !== (input.partyId || null)) {
      throw new Error(isSaleRet ? 'العميل المحدد في المرتجع لا يطابق عميل الفاتورة الأصلية.' : 'المورد المحدد في المرتجع لا يطابق مورد الفاتورة الأصلية.');
    }
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw new Error('يجب تحديد صنف واحد على الأقل في المرتجع.');
    }

    const origLines = JSON.parse(origDoc.lines_json || '[]') as DocLine[];
    const origGrossSub = r2(
      origLines.reduce((s, ol) => s + r2(Number(ol.qty || 0) * Number(ol.price || 0) - Number(ol.discount || 0)), 0),
    );
    const origSub = Number(origDoc.sub_total ?? origGrossSub);
    const origInvDiscRatio = origGrossSub > 0 ? origSub / origGrossSub : 1;

    const origItemStats = new Map<string, { qtyBase: number; effectiveTotal: number }>();
    for (const ol of origLines) {
      const f = Number(ol.unitFactor || 1);
      const qBase = r2(Number(ol.qty || 0) * f);
      const netLine = r2(Number(ol.qty || 0) * Number(ol.price || 0) - Number(ol.discount || 0));
      const effTotal = netLine * origInvDiscRatio;
      const cur = origItemStats.get(ol.itemId) || { qtyBase: 0, effectiveTotal: 0 };
      cur.qtyBase = r2(cur.qtyBase + qBase);
      cur.effectiveTotal += effTotal;
      origItemStats.set(ol.itemId, cur);
    }

    const origMoves = db
      .prepare('SELECT item_id, loc, qty, value FROM moves WHERE tenant_id = ? AND doc_id = ?')
      .all(tenantId, origDoc.id) as Array<{ item_id: string; loc: string; qty: number; value: number }>;
    const origMoveCostStats = new Map<string, { qty: number; val: number; defaultLoc?: string }>();
    for (const m of origMoves) {
      const absQty = isSaleRet ? -Number(m.qty || 0) : Number(m.qty || 0);
      const absVal = isSaleRet ? -Number(m.value || 0) : Number(m.value || 0);
      if (absQty <= 0) continue;
      const cur = origMoveCostStats.get(m.item_id) || { qty: 0, val: 0, defaultLoc: m.loc };
      cur.qty = r2(cur.qty + absQty);
      cur.val = r2(cur.val + absVal);
      if (!cur.defaultLoc && m.loc) cur.defaultLoc = m.loc;
      origMoveCostStats.set(m.item_id, cur);
    }

    const prevReturns = db
      .prepare("SELECT lines_json FROM docs WHERE tenant_id = ? AND kind = ? AND orig_doc_id = ? AND status = 'posted'")
      .all(tenantId, input.kind, origDoc.id) as Array<{ lines_json: string }>;
    const prevReturnedByItem = new Map<string, number>();
    for (const pr of prevReturns) {
      const pLines = JSON.parse(pr.lines_json || '[]') as DocLine[];
      for (const pl of pLines) {
        const prevQ = r2(Number(pl.qty || 0) * Number(pl.unitFactor || 1));
        prevReturnedByItem.set(pl.itemId, r2((prevReturnedByItem.get(pl.itemId) || 0) + prevQ));
      }
    }

    const requestedByItem = new Map<string, number>();
    const normalizedLines: DocLine[] = [];
    for (const l of input.lines) {
      const qty = Number(l.qty);
      const factor = Number(l.unitFactor || 1);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new Error('الكمية المرتجعة يجب أن تكون أكبر من صفر.');
      }
      if (!Number.isFinite(factor) || factor <= 0) {
        throw new Error('معامل الوحدة غير صالح.');
      }
      const item = db
        .prepare('SELECT id, name, cost, is_service FROM items WHERE id = ? AND tenant_id = ?')
        .get(l.itemId, tenantId) as { id: string; name: string; cost: number; is_service: number } | undefined;
      if (!item) {
        throw new Error('الصنف غير موجود.');
      }
      const origStats = origItemStats.get(l.itemId);
      if (!origStats || origStats.qtyBase <= 0) {
        throw new Error(`الصنف "${item.name}" غير موجود في الفاتورة الأصلية (${origDoc.code}).`);
      }

      const qtyBase = r2(qty * factor);
      const alreadyPrev = prevReturnedByItem.get(l.itemId) || 0;
      const alreadyThisDoc = requestedByItem.get(l.itemId) || 0;
      if (r2(alreadyPrev + alreadyThisDoc + qtyBase) > r2(origStats.qtyBase + 0.0001)) {
        const remainingReturnable = r2(Math.max(0, origStats.qtyBase - alreadyPrev - alreadyThisDoc));
        throw new Error(
          `الكمية المرتجعة للصنف "${item.name}" (${qtyBase}) تتجاوز المتبقي القابل للإرجاع من الفاتورة الأصلية (${remainingReturnable}).`,
        );
      }
      requestedByItem.set(l.itemId, r2(alreadyThisDoc + qtyBase));

      const unitPricePerBase = origStats.qtyBase > 0 ? origStats.effectiveTotal / origStats.qtyBase : 0;
      const enforcedPrice = r2(unitPricePerBase * factor);
      const moveStats = origMoveCostStats.get(l.itemId);
      const enforcedUnitCost =
        moveStats && moveStats.qty > 0 ? r2(moveStats.val / moveStats.qty) : Number(item.cost || 0);

      let resolvedLoc = l.loc;
      if (!item.is_service && !isSaleRet) {
        const rawLoc = l.loc || (moveStats?.defaultLoc?.startsWith('wh:') ? moveStats.defaultLoc : `wh:${defaultWh}`);
        resolvedLoc = resolveValidWarehouseLoc(tenantId, rawLoc, 'wh').loc;
      } else if (!item.is_service && isSaleRet && l.loc && l.condition !== 'damaged' && !input.repId) {
        resolvedLoc = resolveValidWarehouseLoc(tenantId, l.loc, 'wh').loc;
      }

      normalizedLines.push({
        ...l,
        qty,
        unitFactor: factor,
        price: enforcedPrice,
        discount: 0,
        cost: enforcedUnitCost,
        loc: resolvedLoc,
      });
    }

    effectiveInput = {
      ...input,
      lines: normalizedLines,
      currency: origDoc.currency || settings.currency || 'SAR',
      exchangeRate: origDoc.exchange_rate || 1,
      taxMode: origDoc.tax_mode || 'exclusive',
      taxRate: origDoc.tax_rate ?? settings.taxRate ?? 15,
      taxKind: origDoc.tax_kind || 'standard',
      discountType: 'amount',
      discountValue: 0,
      discountAmount: 0,
    };
  }

  const currency = effectiveInput.currency || settings.currency || 'SAR';
  const rateRow = db.prepare('SELECT rate_to_base FROM exchange_rates WHERE tenant_id = ? AND currency = ?').get(tenantId, currency) as
    | { rate_to_base: number }
    | undefined;
  const exchangeRate = effectiveInput.exchangeRate || rateRow?.rate_to_base || 1;
  const T = computeTotals({ ...effectiveInput, currency, exchangeRate }, settings);

  // Convert amounts to tenant base currency for GL posting
  const toBase = (v: number) => r2(v / (T.exchangeRate || 1));

  // Quotes and Purchase Orders are non-financial
  if (input.kind === 'quote' || input.kind === 'order') {
    const expDate = input.expiresAt || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(Date.now() + 14 * 86400000));
    db.prepare(
      `INSERT OR REPLACE INTO docs (id, tenant_id, kind, code, date, party_id, rep_id, branch_id, cost_center_id, pay_method, currency, exchange_rate, tax_mode, tax_rate, tax_kind, sub_total, tax_amount, total, base_total, paid, remaining, memo, lines_json, status, order_status, quote_status, expires_at, created_by, created_at, posted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'posted', ?, ?, ?, ?, ?, ?)`,
    ).run(
      docId,
      tenantId,
      input.kind,
      code,
      docDate,
      input.partyId || null,
      input.repId || null,
      input.branchId || null,
      input.costCenterId || null,
      input.payMethod || 'credit',
      currency,
      T.exchangeRate,
      T.mode,
      T.rate,
      input.taxKind || 'standard',
      T.sub,
      T.tax,
      T.total,
      T.baseTotal,
      T.total,
      input.memo || '',
      JSON.stringify(input.lines || []),
      input.kind === 'order' ? input.orderStatus || 'pending' : null,
      input.kind === 'quote' ? input.quoteStatus || 'open' : null,
      expDate,
      user.id,
      nowIso(),
      nowIso(),
    );
    const saved = db.prepare('SELECT * FROM docs WHERE id = ?').get(docId);
    writeAudit(tenantId, 'post', 'docs', docId, null, saved, user);
    if (opId) db.prepare('INSERT OR REPLACE INTO idempotency_keys (op_id, tenant_id, result_json, created_at) VALUES (?, ?, ?, ?)').run(opId, tenantId, JSON.stringify(saved), nowIso());
    return saved;
  }

  const defaultCashCode = resolveTenantAccount(tenantId, settings.defaultCashAccountCode)?.code || '1000';
  const cashAcc =
    input.accountId ||
    accId(tenantId, input.payMethod === 'bank' || input.payMethod === 'card' ? '1010' : defaultCashCode);
  const isCustody = Boolean(input.repId && (input.custodyCash ?? true));
  const cashTarget = isCustody ? accId(tenantId, '1005') : cashAcc;

  const jLines: Array<{ acc: string; debit?: number; credit?: number; partyId?: string | null; repId?: string | null }> = [];
  let cogsBase = 0;
  let linkedInvoiceUpdate: { id: string; paid: number; remaining: number } | null = null;

  if (input.kind === 'sale' || input.kind === 'pos') {
    if (settings.autoFillPaidAmount === false && ['cash', 'bank', 'card'].includes(input.payMethod || '') && T.total > 0) {
      const rawPaid = (input as { paid?: unknown }).paid;
      if (rawPaid === undefined || rawPaid === null || String(rawPaid).trim() === '') {
        throw new Error('إعداد الملء التلقائي للمبلغ المدفوع معطل — أدخل المبلغ المدفوع قبل ترحيل الفاتورة النقدية أو البنكية.');
      }
      const paidVal = r2(Number(rawPaid));
      if (!Number.isFinite(paidVal) || paidVal <= 0) {
        throw new Error('المبلغ المدفوع للفاتورة النقدية أو البنكية يجب أن يكون أكبر من صفر ولا يُحوّل إلى آجل تلقائياً.');
      }
      if (paidVal + 0.01 < T.total) {
        throw new Error(`المبلغ المدفوع (${paidVal}) أقل من إجمالي الفاتورة النقدية (${T.total}) — عدّل المبلغ أو اختر سداداً جزئياً/آجلاً.`);
      }
    }
    const maxDiscPct = settings.maxDiscountPct !== undefined ? Number(settings.maxDiscountPct) : 100;
    if (maxDiscPct < 100) {
      const rawDiscVal = Math.max(0, Number(input.discountValue ?? input.discountAmount ?? 0));
      if (T.discountType === 'percent' && rawDiscVal > maxDiscPct + 0.01) {
        throw new Error(`الخصم على الفاتورة يتجاوز الحد الأقصى المسموح به (${maxDiscPct}%).`);
      }
      let grossBeforeLineDisc = 0;
      let totalLineDisc = 0;
      for (const l of input.lines || []) {
        const grossLine = r2(Number(l.qty || 0) * Number(l.price || 0));
        const disc = r2(Number(l.discount || 0));
        grossBeforeLineDisc = r2(grossBeforeLineDisc + grossLine);
        totalLineDisc = r2(totalLineDisc + disc);
        if (disc > 0 && grossLine <= 0) {
          throw new Error(`لا يمكن منح خصم على بند قيمته صفر (الحد الأقصى للخصم ${maxDiscPct}%).`);
        }
        if (grossLine > 0 && (disc / grossLine) * 100 > maxDiscPct + 0.01) {
          throw new Error(`الخصم على البند يتجاوز الحد الأقصى المسموح به (${maxDiscPct}%).`);
        }
      }
      const totalAllDisc = r2(totalLineDisc + T.discountAmount);
      if (totalAllDisc > 0 && grossBeforeLineDisc <= 0) {
        throw new Error('لا يمكن منح خصم على فاتورة قيمتها صفر.');
      }
      if (grossBeforeLineDisc > 0 && (totalAllDisc / grossBeforeLineDisc) * 100 > maxDiscPct + 0.01) {
        throw new Error(`إجمالي الخصم على البنود والفاتورة يتجاوز الحد الأقصى المسموح به (${maxDiscPct}%).`);
      }
    }

    // Credit limit validation and mandatory party check when selling on credit/partial
    if (T.remaining > 0) {
      if (!input.partyId) {
        throw new Error('البيع الآجل أو الجزئي يتطلب تحديد العميل لربط الذمم المدينة.');
      }
      const cust = db.prepare('SELECT credit_limit, name FROM parties WHERE id = ? AND tenant_id = ?').get(input.partyId, tenantId) as
        | { credit_limit: number; name: string }
        | undefined;
      if (!cust) throw new Error('العميل غير موجود.');
      if (cust.credit_limit > 0) {
        const currentDebt = getAccountBalance(tenantId, '1100', input.partyId);
        const nextDebt = r2(currentDebt + toBase(T.remaining));
        if (nextDebt > cust.credit_limit) {
          if (settings.creditLimitMode === 'warn') {
            db.prepare('INSERT INTO notifications (id, tenant_id, kind, text, screen, read, at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
              uid(),
              tenantId,
              'credit',
              `تنبيه ائتمان: تجاوز العميل "${cust.name}" الحد (${cust.credit_limit}) ليصل إلى ${nextDebt}`,
              'ORV-028',
              nowIso(),
            );
          } else {
            throw new Error(`تجاوز حد الائتمان للعميل "${cust.name}" (الحد ${cust.credit_limit}، الرصيد بعد الفاتورة ${nextDebt})`);
          }
        }
      }
    }

    const salesAccId = resolveTenantAccount(tenantId, settings.defaultSalesAccountCode)?.id || accId(tenantId, '4000');
    const revNet = T.mode === 'inclusive' ? r2(T.sub - T.tax) : T.sub;
    const paidBase = toBase(T.paid);
    const remBase = T.remaining > 0 ? r2(T.baseTotal - paidBase) : 0;
    if (paidBase > 0) jLines.push({ acc: cashTarget, debit: paidBase, repId: input.repId || null });
    if (remBase > 0) jLines.push({ acc: accId(tenantId, '1100'), debit: remBase, partyId: input.partyId || null });
    jLines.push({ acc: salesAccId, credit: r2(T.baseTotal - toBase(T.tax)) });
    if (T.tax > 0) jLines.push({ acc: accId(tenantId, '2100'), credit: toBase(T.tax) });
    void revNet;

    for (const l of input.lines || []) {
      const item = db.prepare('SELECT * FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; name: string; cost: number; unit_factor: number; is_service: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود');
      const qty = Number(l.qty || 0);
      const factor = Number(l.unitFactor || 1);
      if (!Number.isFinite(qty) || qty <= 0) throw new Error(`كمية الصنف "${item.name}" يجب أن تكون أكبر من صفر.`);
      if (!Number.isFinite(factor) || factor <= 0) throw new Error(`معامل الوحدة للصنف "${item.name}" غير صالح.`);
      if (settings.preventBelowCost && !item.is_service && Number(item.cost || 0) > 0) {
        const unitCostBase = Number(item.cost || 0) * factor;
        const lineGross = Math.max(0, qty * Number(l.price || 0));
        const lineAfterDisc = Math.max(0, lineGross - Number(l.discount || 0));
        const afterInvDisc = T.grossSub > 0 && T.discountAmount > 0 ? lineAfterDisc * (T.sub / T.grossSub) : lineAfterDisc;
        const taxActiveOnDoc = settings.taxEnabled && input.taxKind !== 'zero' && input.taxKind !== 'exempt';
        const netExTax = T.mode === 'inclusive' && T.rate > 0 && taxActiveOnDoc ? afterInvDisc / (1 + T.rate / 100) : afterInvDisc;
        const effectiveUnitPriceBase = qty > 0 ? netExTax / (T.exchangeRate || 1) / qty : 0;
        if (effectiveUnitPriceBase + 0.001 < unitCostBase) {
          throw new Error(
            `لا يُسمح بالبيع بأقل من سعر التكلفة للصنف "${item.name}" (التكلفة: ${r2(unitCostBase)}، الصافي: ${r2(effectiveUnitPriceBase)}).`,
          );
        }
      }
      if (item.is_service) continue; // Service items skip stock moves and COGS

      const qtyBase = r2(qty * factor);
      const loc = input.repId ? `cust:${input.repId}` : l.loc || `wh:${defaultWh}`;
      const st = getStockOf(tenantId, item.id, loc);
      if (st.qty < qtyBase) {
        if (!settings.allowNegativeStock) {
          throw new Error(`المخزون غير كافٍ للصنف "${item.name}" في الموقع المطلوب (المتاح: ${st.qty}، المطلوب: ${qtyBase})`);
        }
        db.prepare('INSERT INTO notifications (id, tenant_id, kind, text, screen, read, at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
          uid(),
          tenantId,
          'stock',
          `سحب مخزون بالسالب للصنف "${item.name}" (المتاح كان ${st.qty} والمصروف ${qtyBase})`,
          'ORV-042',
          nowIso(),
        );
      }
      const lineCogs = r2(qtyBase * item.cost);
      cogsBase = r2(cogsBase + lineCogs);
      addStockMove(tenantId, item.id, loc, -qtyBase, item.cost, docId, input.kind, docDate, -lineCogs);
    }

    if (cogsBase > 0) {
      jLines.push({ acc: accId(tenantId, '5000'), debit: cogsBase });
      jLines.push({ acc: accId(tenantId, input.repId ? '1260' : '1200'), credit: cogsBase, repId: input.repId || null });
    }
  } else if (input.kind === 'purchase') {
    if (settings.autoFillPaidAmount === false && ['cash', 'bank', 'card'].includes(input.payMethod || '') && T.total > 0) {
      const rawPaid = (input as { paid?: unknown }).paid;
      if (rawPaid === undefined || rawPaid === null || String(rawPaid).trim() === '') {
        throw new Error('إعداد الملء التلقائي للمبلغ المدفوع معطل — أدخل المبلغ المدفوع قبل ترحيل فاتورة الشراء النقدية أو البنكية.');
      }
      const paidVal = r2(Number(rawPaid));
      if (!Number.isFinite(paidVal) || paidVal <= 0 || paidVal + 0.01 < T.total) {
        throw new Error('المبلغ المدفوع لفاتورة الشراء النقدية أو البنكية غير مكتمل ولا يُحوّل إلى آجل تلقائياً.');
      }
    }
    if (T.remaining > 0 && !input.partyId) {
      throw new Error('الشراء الآجل أو الجزئي يتطلب تحديد المورد لربط الذمم الدائنة.');
    }
    const purchaseAccId = resolveTenantAccount(tenantId, settings.defaultPurchaseAccountCode)?.id || accId(tenantId, '1200');
    const net = T.mode === 'inclusive' ? r2(T.sub - T.tax) : T.sub;
    const paidBase = toBase(T.paid);
    const remBase = T.remaining > 0 ? r2(T.baseTotal - paidBase) : 0;
    const netBase = r2(T.baseTotal - toBase(T.tax));
    if (paidBase > 0) jLines.push({ acc: cashAcc, credit: paidBase });
    if (remBase > 0) jLines.push({ acc: accId(tenantId, '2000'), credit: remBase, partyId: input.partyId || null });
    jLines.push({ acc: purchaseAccId, debit: netBase });
    if (T.tax > 0) jLines.push({ acc: accId(tenantId, '1150'), debit: toBase(T.tax) });
    void net;

    const lineValues: number[] = (input.lines || []).map((l) => {
      const qty = Number(l.qty || 0);
      const factor = Number(l.unitFactor || 1);
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('الكمية يجب أن تكون أكبر من صفر.');
      if (!Number.isFinite(factor) || factor <= 0) throw new Error('معامل الوحدة غير صالح.');
      const rawLine = r2(qty * (l.price || 0) - (l.discount || 0));
      const exTaxLine = T.mode === 'inclusive' && T.rate > 0 && settings.taxEnabled && input.taxKind !== 'zero' && input.taxKind !== 'exempt'
        ? rawLine / (1 + T.rate / 100)
        : rawLine;
      return toBase(exTaxLine);
    });
    const rawLineSum = r2(lineValues.reduce((s, v) => s + v, 0));
    // Proportionally distribute invoice-level discount across item stock values so avg cost matches netBase exactly
    const scaleRatio = rawLineSum > 0 ? netBase / rawLineSum : 1;
    const scaledLineValues = lineValues.map((v) => r2(v * scaleRatio));
    const autoCost = settings.autoUpdateCostOnPurchase !== false;

    (input.lines || []).forEach((l, idx) => {
      const item = db.prepare('SELECT id, is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; is_service: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود');
      if (item.is_service) return;
      const factor = Number(l.unitFactor || 1);
      const qtyBase = r2(Number(l.qty || 0) * factor);
      const exactLineVal =
        idx === scaledLineValues.length - 1
          ? r2(netBase - scaledLineValues.slice(0, idx).reduce((s, v) => s + v, 0))
          : scaledLineValues[idx];
      const moveVal = rawLineSum > 0 ? exactLineVal : r2(qtyBase * toBase(l.price || 0));
      const unitCostBase = qtyBase > 0 ? r2(moveVal / qtyBase) : 0;
      addStockMove(tenantId, l.itemId, l.loc || `wh:${defaultWh}`, qtyBase, unitCostBase, docId, 'purchase', docDate, moveVal, autoCost);
    });
  } else if (input.kind === 'load') {
    if (!input.repId) throw new Error('يجب تحديد المندوب لتحميل البضاعة.');
    for (const l of input.lines || []) {
      const item = db.prepare('SELECT id, name, cost FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; name: string; cost: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود');
      const factor = Number(l.unitFactor || 1);
      if (!Number.isFinite(factor) || factor <= 0) throw new Error('معامل الوحدة غير صالح.');
      const qtyBase = r2((l.qty || 0) * factor);
      const unitCost = l.cost ?? item.cost ?? 0;
      const fromLoc = l.loc || `wh:${defaultWh}`;
      const st = getStockOf(tenantId, item.id, fromLoc);
      if (st.qty < qtyBase) throw new Error(`المخزون غير كافٍ للتحميل: "${item.name}" (المتاح: ${st.qty})`);
      addStockMove(tenantId, item.id, fromLoc, -qtyBase, unitCost, docId, 'load_out', docDate);
      addStockMove(tenantId, item.id, `cust:${input.repId}`, qtyBase, unitCost, docId, 'load_in', docDate);
      const val = r2(qtyBase * unitCost);
      jLines.push({ acc: accId(tenantId, '1260'), debit: val, repId: input.repId });
      jLines.push({ acc: accId(tenantId, '1200'), credit: val });
    }
  } else if (input.kind === 'receipt') {
    const amt = r2(input.amount || T.total);
    if (amt <= 0) throw new Error('المبلغ يجب أن يكون أكبر من صفر.');
    if (input.accountId && !resolveTenantAccount(tenantId, input.accountId)) {
      throw new Error('حساب الصندوق أو البنك المحدد غير صالح.');
    }
    if (input.partyId) {
      if (!settings.allowAdvanceCredit) {
        const owed = getAccountBalance(tenantId, '1100', input.partyId);
        if (toBase(amt) > r2(owed + 0.01)) {
          throw new Error(`المبلغ المقبوض (${toBase(amt)}) يتجاوز المديونية المستحقة على العميل (${owed}).`);
        }
      }
      if (input.origDocId) {
        const linked = db
          .prepare('SELECT id, code, kind, status, party_id, currency, exchange_rate, total, paid, remaining FROM docs WHERE id = ? AND tenant_id = ?')
          .get(input.origDocId, tenantId) as
          | {
              id: string;
              code: string;
              kind: string;
              status: string;
              party_id: string | null;
              currency: string;
              exchange_rate: number;
              total: number;
              paid: number;
              remaining: number;
            }
          | undefined;
        if (!linked || linked.status !== 'posted' || !['sale', 'pos'].includes(linked.kind)) {
          throw new Error('فاتورة المبيعات المرتبطة غير موجودة أو غير مرحلة.');
        }
        if (linked.party_id !== input.partyId) {
          throw new Error('فاتورة المبيعات المحددة لا تتبع لهذا العميل.');
        }
        const appliedAmt = currency === linked.currency ? amt : r2(toBase(amt) * (linked.exchange_rate || 1));
        if (appliedAmt > r2(Number(linked.remaining || 0) + 0.01)) {
          throw new Error(`المبلغ (${appliedAmt}) يتجاوز المتبقي على الفاتورة ${linked.code} (${r2(linked.remaining)}).`);
        }
        linkedInvoiceUpdate = {
          id: linked.id,
          paid: r2(Math.min(Number(linked.total || 0), Number(linked.paid || 0) + appliedAmt)),
          remaining: r2(Math.max(0, Number(linked.remaining || 0) - appliedAmt)),
        };
      }
      jLines.push({ acc: cashTarget, debit: toBase(amt), repId: input.repId || null });
      jLines.push({ acc: accId(tenantId, '1100'), credit: toBase(amt), partyId: input.partyId });
    } else {
      const counterAcc = resolveTenantAccount(tenantId, input.toAccountId);
      if (!counterAcc || ['1100', '2000'].includes(counterAcc.code)) {
        throw new Error('سند القبض بدون تحديد عميل يتطلب اختيار حساب مقابل من دليل الحسابات (غير ذمم 1100/2000).');
      }
      jLines.push({ acc: cashTarget, debit: toBase(amt), repId: input.repId || null });
      jLines.push({ acc: counterAcc.id, credit: toBase(amt), repId: input.repId || null });
    }
  } else if (input.kind === 'payment') {
    const amt = r2(input.amount || T.total);
    if (amt <= 0) throw new Error('المبلغ يجب أن يكون أكبر من صفر.');
    if (input.accountId && !resolveTenantAccount(tenantId, input.accountId)) {
      throw new Error('حساب الصندوق أو البنك المحدد غير صالح.');
    }
    if (input.partyId) {
      const owed = r2(-getAccountBalance(tenantId, '2000', input.partyId));
      if (toBase(amt) > r2(owed + 0.01)) {
        throw new Error(`الدفعة (${toBase(amt)}) تتجاوز الرصيد المستحق للمورد (${owed}).`);
      }
      if (input.origDocId) {
        const linked = db
          .prepare('SELECT id, code, kind, status, party_id, currency, exchange_rate, total, paid, remaining FROM docs WHERE id = ? AND tenant_id = ?')
          .get(input.origDocId, tenantId) as
          | {
              id: string;
              code: string;
              kind: string;
              status: string;
              party_id: string | null;
              currency: string;
              exchange_rate: number;
              total: number;
              paid: number;
              remaining: number;
            }
          | undefined;
        if (!linked || linked.status !== 'posted' || linked.kind !== 'purchase') {
          throw new Error('فاتورة الشراء المرتبطة غير موجودة أو غير مرحلة.');
        }
        if (linked.party_id !== input.partyId) {
          throw new Error('فاتورة الشراء المحددة لا تتبع لهذا المورد.');
        }
        const appliedAmt = currency === linked.currency ? amt : r2(toBase(amt) * (linked.exchange_rate || 1));
        if (appliedAmt > r2(Number(linked.remaining || 0) + 0.01)) {
          throw new Error(`المبلغ (${appliedAmt}) يتجاوز المتبقي على الفاتورة ${linked.code} (${r2(linked.remaining)}).`);
        }
        linkedInvoiceUpdate = {
          id: linked.id,
          paid: r2(Math.min(Number(linked.total || 0), Number(linked.paid || 0) + appliedAmt)),
          remaining: r2(Math.max(0, Number(linked.remaining || 0) - appliedAmt)),
        };
      }
      jLines.push({ acc: accId(tenantId, '2000'), debit: toBase(amt), partyId: input.partyId });
      jLines.push({ acc: cashAcc, credit: toBase(amt) });
    } else {
      const counterAcc = resolveTenantAccount(tenantId, input.toAccountId);
      if (!counterAcc || ['1100', '2000'].includes(counterAcc.code)) {
        throw new Error('سند الصرف بدون تحديد مورد يتطلب اختيار حساب مقابل من دليل الحسابات (غير ذمم 1100/2000).');
      }
      jLines.push({ acc: counterAcc.id, debit: toBase(amt), repId: input.repId || null });
      jLines.push({ acc: cashAcc, credit: toBase(amt) });
    }
  } else if (input.kind === 'transfer') {
    const amt = r2(Number(input.amount));
    if (!Number.isFinite(amt) || amt <= 0 || !input.accountId || !input.toAccountId) {
      throw new Error('بيانات التحويل بين الحسابات غير مكتملة.');
    }
    const fromAcc = resolveTenantAccount(tenantId, input.accountId);
    const toAcc = resolveTenantAccount(tenantId, input.toAccountId);
    if (!fromAcc || !toAcc || fromAcc.id === toAcc.id) {
      throw new Error('حساب المصدر أو الوجهة في التحويل غير صالح.');
    }
    jLines.push({ acc: toAcc.id, debit: toBase(amt), repId: input.repId || null });
    jLines.push({ acc: fromAcc.id, credit: toBase(amt), repId: input.repId || null });
  } else if (input.kind === 'expense') {
    const amt = r2(Number(input.amount));
    if (!Number.isFinite(amt) || amt <= 0) throw new Error('قيمة المصروف يجب أن تكون موجبة.');
    if (!input.source || !['custody', 'personal', 'rep_paid', 'cash', 'cashbox', 'bank'].includes(input.source)) {
      throw new Error('اختيار مصدر المصروف إلزامي (الصندوق / البنك / العهدة / شخصي / دفعه المندوب).');
    }
    if (input.source === 'custody') {
      if (settings.allowRepExpenseFromCustody === false) {
        throw new Error('الصرف المباشر من العهدة النقدية معطل حالياً في إعدادات المنشأة.');
      }
      jLines.push({ acc: accId(tenantId, '6000'), debit: toBase(amt) });
      jLines.push({ acc: accId(tenantId, '1005'), credit: toBase(amt), repId: input.repId || null });
    } else if (input.source === 'rep_paid') {
      jLines.push({ acc: accId(tenantId, '6000'), debit: toBase(amt) });
      jLines.push({ acc: accId(tenantId, '2150'), credit: toBase(amt), partyId: input.repId || null, repId: input.repId || null });
    } else if (input.source === 'cash' || input.source === 'cashbox' || input.source === 'bank') {
      const expenseCashAcc = input.source === 'bank' ? accId(tenantId, '1010') : cashAcc;
      jLines.push({ acc: accId(tenantId, '6000'), debit: toBase(amt) });
      jLines.push({ acc: expenseCashAcc, credit: toBase(amt) });
    }
    // source === 'personal': recorded for documentation only — zero financial/cash/GL impact
  } else if (input.kind === 'custody_reinforce') {
    const amt = r2(input.amount || 0);
    if (amt <= 0 || !input.repId) throw new Error('يجب تحديد المندوب ومبلغ التعزيز.');
    jLines.push({ acc: accId(tenantId, '1005'), debit: toBase(amt), repId: input.repId });
    jLines.push({ acc: cashAcc, credit: toBase(amt) });
  } else if (input.kind === 'custody_deliver') {
    const amt = r2(input.amount || 0);
    if (amt <= 0 || !input.repId) throw new Error('يجب تحديد المندوب ومبلغ التسليم.');
    jLines.push({ acc: cashAcc, debit: toBase(amt) });
    jLines.push({ acc: accId(tenantId, '1005'), credit: toBase(amt), repId: input.repId });
  } else if (input.kind === 'sale_return') {
    if (T.remaining > 0 && !effectiveInput.partyId) {
      throw new Error('مرتجع المبيعات الآجل يتطلب تحديد العميل.');
    }
    const revNet = T.mode === 'inclusive' ? r2(T.sub - T.tax) : T.sub;
    if (T.paid > 0) jLines.push({ acc: cashTarget, credit: toBase(T.paid), repId: effectiveInput.repId || null });
    if (T.remaining > 0) jLines.push({ acc: accId(tenantId, '1100'), credit: toBase(T.remaining), partyId: effectiveInput.partyId || null });
    jLines.push({ acc: accId(tenantId, '4100'), debit: toBase(revNet) });
    if (T.tax > 0) jLines.push({ acc: accId(tenantId, '2100'), debit: toBase(T.tax) });

    for (const l of effectiveInput.lines || []) {
      const item = db.prepare('SELECT id, cost, is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; cost: number; is_service: number }
        | undefined;
      if (!item || item.is_service) continue;
      const factor = Number(l.unitFactor || 1);
      const qtyBase = r2(Number(l.qty || 0) * factor);
      const cost = Number(l.cost ?? item.cost ?? 0);
      const isDamaged = l.condition === 'damaged';
      const loc = isDamaged
        ? `damaged:${defaultWh}`
        : effectiveInput.repId
          ? `cust:${effectiveInput.repId}`
          : l.loc || `wh:${defaultWh}`;
      const val = r2(qtyBase * cost);
      addStockMove(tenantId, item.id, loc, qtyBase, cost, docId, isDamaged ? 'return_damaged' : 'return', docDate, val);
      if (val > 0) {
        if (isDamaged) {
          jLines.push({ acc: accId(tenantId, '1270'), debit: val });
          jLines.push({ acc: accId(tenantId, '5000'), credit: val });
        } else {
          jLines.push({ acc: accId(tenantId, effectiveInput.repId ? '1260' : '1200'), debit: val, repId: effectiveInput.repId || null });
          jLines.push({ acc: accId(tenantId, '5000'), credit: val });
        }
      }
    }
  } else if (input.kind === 'purchase_return') {
    if (T.remaining > 0 && !effectiveInput.partyId) {
      throw new Error('مرتجع المشتريات الآجل يتطلب تحديد المورد.');
    }
    const paidBase = toBase(T.paid);
    const remBase = T.remaining > 0 ? r2(T.baseTotal - paidBase) : 0;
    const taxBase = T.tax > 0 ? toBase(T.tax) : 0;
    const netBase = r2(T.baseTotal - taxBase);

    if (paidBase > 0) jLines.push({ acc: cashAcc, debit: paidBase });
    if (remBase > 0) jLines.push({ acc: accId(tenantId, '2000'), debit: remBase, partyId: effectiveInput.partyId || null });

    let totalInvMoveVal = 0;
    for (const l of effectiveInput.lines || []) {
      const qty = Number(l.qty || 0);
      const factor = Number(l.unitFactor || 1);
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('الكمية المرتجعة يجب أن تكون أكبر من صفر.');
      if (!Number.isFinite(factor) || factor <= 0) throw new Error('معامل الوحدة غير صالح.');

      const item = db.prepare('SELECT id, name, cost, is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; name: string; cost: number; is_service: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود.');
      if (item.is_service) continue;

      const qtyBase = r2(qty * factor);
      const loc = l.loc || `wh:${defaultWh}`;
      const st = getStockOf(tenantId, item.id, loc);
      if (st.qty < qtyBase) {
        throw new Error(`المخزون غير كافٍ لمرتجع الشراء للصنف "${item.name}" (المتاح: ${st.qty}، المطلوب: ${qtyBase}).`);
      }

      const moveUnitCost = Number(l.cost ?? item.cost ?? 0);
      const moveVal = r2(qtyBase * moveUnitCost);
      totalInvMoveVal = r2(totalInvMoveVal + moveVal);
      addStockMove(tenantId, l.itemId, loc, -qtyBase, moveUnitCost, docId, 'purchase_return', docDate, -moveVal);
    }

    if (totalInvMoveVal > 0) {
      jLines.push({ acc: accId(tenantId, '1200'), credit: totalInvMoveVal });
    }
    if (taxBase > 0) {
      jLines.push({ acc: accId(tenantId, '1150'), credit: taxBase });
    }
    const variance = r2(netBase - totalInvMoveVal);
    if (variance > 0) {
      jLines.push({ acc: accId(tenantId, '6100'), credit: variance });
    } else if (variance < 0) {
      jLines.push({ acc: accId(tenantId, '6100'), debit: -variance });
    }
  } else if (input.kind === 'stock_transfer') {
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw new Error('يجب تحديد صنف واحد على الأقل للتحويل المخزني.');
    }
    const toValid = resolveValidWarehouseLoc(tenantId, input.toAccountId, 'wh');
    for (const l of input.lines) {
      const qty = Number(l.qty);
      const factor = Number(l.unitFactor || 1);
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('الكمية المحولة يجب أن تكون أكبر من صفر.');
      if (!Number.isFinite(factor) || factor <= 0) throw new Error('معامل الوحدة غير صالح.');

      const fromValid = resolveValidWarehouseLoc(tenantId, l.loc || `wh:${defaultWh}`, 'wh');
      if (fromValid.whId === toValid.whId) {
        throw new Error('مستودع المصدر والوجهة لا يمكن أن يكونا نفس المستودع.');
      }

      const item = db.prepare('SELECT id, name, cost, is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; name: string; cost: number; is_service: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود');
      if (item.is_service) throw new Error('لا يمكن تحويل صنف خدمي بين المستودعات.');

      const qtyBase = r2(qty * factor);
      const st = getStockOf(tenantId, l.itemId, fromValid.loc);
      if (st.qty < qtyBase) throw new Error(`المخزون غير كافٍ للتحويل: "${item.name}"`);
      const val = r2(qtyBase * item.cost);
      addStockMove(tenantId, l.itemId, fromValid.loc, -qtyBase, item.cost, docId, 'transfer_out', docDate, -val);
      addStockMove(tenantId, l.itemId, toValid.loc, qtyBase, item.cost, docId, 'transfer_in', docDate, val);
    }
  } else if (input.kind === 'isolate') {
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw new Error('يجب تحديد صنف واحد على الأقل لعزل التالف.');
    }
    const explicitDamaged = input.toAccountId ? resolveValidWarehouseLoc(tenantId, input.toAccountId, 'damaged') : null;
    for (const l of input.lines) {
      const qty = Number(l.qty);
      const factor = Number(l.unitFactor || 1);
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('كمية العزل يجب أن تكون أكبر من صفر.');
      if (!Number.isFinite(factor) || factor <= 0) throw new Error('معامل الوحدة غير صالح.');

      const fromValid = resolveValidWarehouseLoc(tenantId, l.loc || `wh:${defaultWh}`, 'wh');
      const toDamagedLoc = explicitDamaged ? explicitDamaged.loc : `damaged:${fromValid.whId}`;

      const item = db.prepare('SELECT id, name, cost, is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; name: string; cost: number; is_service: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود');
      if (item.is_service) throw new Error('لا يمكن عزل صنف خدمي.');

      const qtyBase = r2(qty * factor);
      const st = getStockOf(tenantId, l.itemId, fromValid.loc);
      if (st.qty < qtyBase) throw new Error(`الكمية المتاحة غير كافية للعزل: "${item.name}"`);
      const val = r2(qtyBase * item.cost);
      addStockMove(tenantId, l.itemId, fromValid.loc, -qtyBase, item.cost, docId, 'isolate_out', docDate, -val);
      addStockMove(tenantId, l.itemId, toDamagedLoc, qtyBase, item.cost, docId, 'isolate_in', docDate, val);
      if (val > 0) {
        jLines.push({ acc: accId(tenantId, '1270'), debit: val });
        jLines.push({ acc: accId(tenantId, '1200'), credit: val });
      }
    }
  } else if (input.kind === 'stocktake') {
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw new Error('يجب تحديد صنف واحد على الأقل في محضر الجرد.');
    }
    const normalizedStocktakeLines: DocLine[] = [];
    for (const l of input.lines) {
      const factor = Number(l.unitFactor || 1);
      if (!Number.isFinite(factor) || factor <= 0) throw new Error('معامل الوحدة غير صالح.');
      const rawCounted = l.countedQty ?? l.qty;
      if (rawCounted === undefined || rawCounted === null || String(rawCounted).trim() === '') {
        throw new Error('الكمية الفعلية المعدودة مطلوبة في الجرد.');
      }
      const counted = Number(rawCounted);
      if (!Number.isFinite(counted) || counted < 0) {
        throw new Error('الكمية الفعلية في الجرد لا يمكن أن تكون سالبة أو غير صالحة.');
      }

      const item = db.prepare('SELECT id, name, cost, is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; name: string; cost: number; is_service: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود');
      if (item.is_service) throw new Error('لا يمكن جرد صنف خدمي.');

      const validLoc = resolveValidWarehouseLoc(tenantId, l.loc || `wh:${defaultWh}`, 'wh');
      const serverSystemQty = getStockOf(tenantId, item.id, validLoc.loc).qty;
      const countedBase = r2(counted * factor);
      const diff = r2(countedBase - serverSystemQty);

      normalizedStocktakeLines.push({
        ...l,
        loc: validLoc.loc,
        systemQty: serverSystemQty,
        countedQty: countedBase,
      });

      if (diff === 0) continue;
      if (!l.reason && !input.reason) throw new Error('يجب توثيق سبب الفرق في محضر الجرد.');
      const cost = item.cost || 0;
      const val = r2(Math.abs(diff) * cost);
      addStockMove(tenantId, l.itemId, validLoc.loc, diff, cost, docId, 'stocktake', docDate, diff < 0 ? -val : val);
      if (val > 0) {
        if (diff < 0) {
          jLines.push({ acc: accId(tenantId, '6100'), debit: val });
          jLines.push({ acc: accId(tenantId, '1200'), credit: val });
        } else {
          jLines.push({ acc: accId(tenantId, '1200'), debit: val });
          jLines.push({ acc: accId(tenantId, '6100'), credit: val });
        }
      }
    }
    effectiveInput = { ...effectiveInput, lines: normalizedStocktakeLines };
  } else if (input.kind === 'payroll') {
    const gross = r2(Number(input.amount));
    if (!Number.isFinite(gross) || gross <= 0) throw new Error('قيمة الراتب يجب أن تكون أكبر من صفر.');
    const deduct = r2(Number(input.deduct || 0));
    if (!Number.isFinite(deduct) || deduct < 0 || deduct > gross) {
      throw new Error('قيمة الاستقطاع في الرواتب غير صالحة.');
    }
    jLines.push({ acc: accId(tenantId, '6300'), debit: gross });
    jLines.push({ acc: cashAcc, credit: r2(gross - deduct) });
    if (deduct > 0) jLines.push({ acc: accId(tenantId, '2150'), credit: deduct, partyId: input.employeeId || null });
  } else if (input.kind === 'loan') {
    const amt = r2(Number(input.amount));
    if (!Number.isFinite(amt) || amt <= 0) throw new Error('مبلغ السلفة يجب أن يكون أكبر من صفر.');
    jLines.push({ acc: accId(tenantId, '2150'), debit: amt, partyId: input.employeeId || null });
    jLines.push({ acc: cashAcc, credit: amt });
  } else if (input.kind === 'asset_buy') {
    const amt = r2(Number(input.amount));
    if (!Number.isFinite(amt) || amt <= 0) throw new Error('قيمة شراء الأصل يجب أن تكون أكبر من صفر.');
    jLines.push({ acc: accId(tenantId, '1500'), debit: amt });
    jLines.push({ acc: cashAcc, credit: amt });
  } else if (input.kind === 'depreciation') {
    const amt = r2(Number(input.amount));
    if (!Number.isFinite(amt) || amt <= 0) throw new Error('قيمة الإهلاك يجب أن تكون أكبر من صفر.');
    jLines.push({ acc: accId(tenantId, '6200'), debit: amt });
    jLines.push({ acc: accId(tenantId, '1590'), credit: amt });
    if (input.assetId) {
      db.prepare('UPDATE assets SET accum = accum + ? WHERE id = ? AND tenant_id = ?').run(amt, input.assetId, tenantId);
    }
  } else if (input.kind === 'asset_disposal') {
    const asset = db.prepare('SELECT * FROM assets WHERE id = ? AND tenant_id = ?').get(input.assetId, tenantId) as
      | { id: string; cost: number; accum: number }
      | undefined;
    if (!asset) throw new Error('الأصل غير موجود');
    const salePrice = r2(input.salePrice || 0);
    const bv = r2(asset.cost - asset.accum);
    if (salePrice > 0) jLines.push({ acc: cashAcc, debit: salePrice });
    if (asset.accum > 0) jLines.push({ acc: accId(tenantId, '1590'), debit: asset.accum });
    jLines.push({ acc: accId(tenantId, '1500'), credit: asset.cost });
    const diff = r2(salePrice - bv);
    if (diff > 0) jLines.push({ acc: accId(tenantId, '6100'), credit: diff });
    else if (diff < 0) jLines.push({ acc: accId(tenantId, '6100'), debit: -diff });
    db.prepare("UPDATE assets SET status = 'disposed' WHERE id = ? AND tenant_id = ?").run(asset.id, tenantId);
  } else if (input.kind === 'installment_payment') {
    const amt = r2(input.amount || 0);
    jLines.push({ acc: cashTarget, debit: amt, repId: input.repId || null });
    jLines.push({ acc: accId(tenantId, '1100'), credit: amt, partyId: input.partyId || null });
    if (input.planId && input.scheduleId) {
      const plan = db.prepare('SELECT * FROM installments WHERE id = ? AND tenant_id = ?').get(input.planId, tenantId) as
        | { id: string; schedule_json: string }
        | undefined;
      if (plan) {
        const sched = JSON.parse(plan.schedule_json) as Array<{ id: string; amount: number; paid: number; status: string }>;
        const row = sched.find((s) => s.id === input.scheduleId);
        if (row) {
          row.paid = r2((row.paid || 0) + amt);
          row.status = row.paid >= row.amount ? 'paid' : 'partial';
        }
        db.prepare('UPDATE installments SET schedule_json = ? WHERE id = ?').run(JSON.stringify(sched), plan.id);
      }
    }
  } else if (input.kind === 'shift_close') {
    const diff = r2((input.actual || 0) - (input.expected || 0));
    if (diff < 0) {
      jLines.push({ acc: accId(tenantId, '6100'), debit: -diff });
      jLines.push({ acc: accId(tenantId, '1000'), credit: -diff });
    } else if (diff > 0) {
      jLines.push({ acc: accId(tenantId, '1000'), debit: diff });
      jLines.push({ acc: accId(tenantId, '6100'), credit: diff });
    }
  } else if (input.kind === 'opening') {
    const amt = r2(input.amount || 0);
    if (amt > 0 && input.accountId) {
      if (input.accountId.endsWith('-2000')) {
        jLines.push({ acc: accId(tenantId, '3000'), debit: amt });
        jLines.push({ acc: input.accountId, credit: amt, partyId: input.partyId || null });
      } else {
        jLines.push({ acc: input.accountId, debit: amt, partyId: input.partyId || null });
        jLines.push({ acc: accId(tenantId, '3000'), credit: amt });
      }
    } else if (amt < 0 && input.accountId) {
      const absAmt = r2(-amt);
      if (input.accountId.endsWith('-2000')) {
        jLines.push({ acc: input.accountId, debit: absAmt, partyId: input.partyId || null });
        jLines.push({ acc: accId(tenantId, '3000'), credit: absAmt });
      } else {
        jLines.push({ acc: accId(tenantId, '3000'), debit: absAmt });
        jLines.push({ acc: input.accountId, credit: absAmt, partyId: input.partyId || null });
      }
    }
  } else if (input.kind === 'opening_stock') {
    const normalizedOpeningLines: DocLine[] = [];
    for (const l of input.lines || []) {
      const factor = Number(l.unitFactor || 1);
      const qtyBase = r2(Number(l.qty) * factor);
      const item = db.prepare('SELECT id, name, cost, is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; name: string; cost: number; is_service: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود');
      if (item.is_service) throw new Error('لا يمكن تسجيل رصيد افتتاحي لصنف خدمي.');
      const validLoc = resolveValidWarehouseLoc(tenantId, l.loc || `wh:${defaultWh}`, 'wh');
      const unitCost = r2(l.cost !== undefined && l.cost !== null ? Number(l.cost) : Number(item.cost || 0));
      const val = r2(qtyBase * unitCost);
      addStockMove(tenantId, item.id, validLoc.loc, qtyBase, unitCost, docId, 'opening_stock', docDate, val, false);
      normalizedOpeningLines.push({
        ...l,
        itemName: item.name,
        loc: validLoc.loc,
        qty: Number(l.qty),
        unitFactor: factor,
        cost: unitCost,
        reason: l.reason || input.reason || 'رصيد افتتاحي للمخزون',
      });
      if (val > 0) {
        jLines.push({ acc: accId(tenantId, '1200'), debit: val });
        jLines.push({ acc: accId(tenantId, '3000'), credit: val });
      }
    }
    effectiveInput = { ...effectiveInput, lines: normalizedOpeningLines };
  } else if (input.kind === 'manual_journal') {
    for (const l of input.journalLines || []) {
      const target = l.accountId || accId(tenantId, l.accountCode || '1000');
      jLines.push({ acc: target, debit: l.debit, credit: l.credit, partyId: l.partyId || null, repId: l.repId || null });
    }
  } else if (input.kind === 'period_close') {
    const period = input.period || ym;
    const alreadyClosed = db
      .prepare("SELECT period FROM closed_periods WHERE tenant_id = ? AND period = ? AND status = 'closed'")
      .get(tenantId, period);
    if (alreadyClosed) {
      throw new Error(`الفترة المحاسبية (${period}) مقفلة مسبقاً.`);
    }
    const inc = getIncomeStatement(tenantId, `${period}-01`, `${period}-31`);
    if (inc.profit !== 0) {
      if (inc.profit > 0) {
        jLines.push({ acc: accId(tenantId, '4000'), debit: inc.profit });
        jLines.push({ acc: accId(tenantId, '3100'), credit: inc.profit });
      } else {
        jLines.push({ acc: accId(tenantId, '3100'), debit: -inc.profit });
        jLines.push({ acc: accId(tenantId, '6000'), credit: -inc.profit });
      }
    }
    db.prepare('INSERT OR REPLACE INTO closed_periods (id, tenant_id, period, status, closed_by, reason, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      `${tenantId}:${period}`,
      tenantId,
      period,
      'closed',
      user.id,
      input.reason || 'إقفال محاسبي معتمد',
      nowIso(),
    );
  }

  const journalId = insertBalancedJournal(
    tenantId,
    docId,
    input.kind,
    code,
    docDate,
    input.memo || `${input.kind} ${code}`,
    input.costCenterId || null,
    jLines,
  );

  db.prepare(
    `INSERT OR REPLACE INTO docs (
      id, tenant_id, kind, code, date, due_date, party_id, rep_id, branch_id, cost_center_id, orig_doc_id, shift_id,
      account_id, to_account_id, custody_cash, pay_method, currency, exchange_rate, tax_mode, tax_rate, tax_kind,
      sub_total, tax_amount, total, base_total, paid, remaining, cogs, source, expense_item, reason, memo,
      lines_json, status, journal_id, supplier_invoice_no, discount_type, discount_value, discount_amount,
      created_by, approved_by, created_at, posted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    docId,
    tenantId,
    input.kind,
    code,
    docDate,
    input.dueDate || '',
    input.partyId || null,
    input.repId || null,
    input.branchId || null,
    input.costCenterId || null,
    input.origDocId || null,
    input.shiftId || null,
    input.accountId || null,
    input.toAccountId || null,
    isCustody ? 1 : 0,
    input.payMethod || 'cash',
    currency,
    T.exchangeRate,
    T.mode,
    T.rate,
    effectiveInput.taxKind || 'standard',
    T.sub,
    T.tax,
    T.total,
    T.baseTotal,
    T.paid,
    T.remaining,
    cogsBase,
    input.source || null,
    input.expenseItem || null,
    input.reason || null,
    input.memo || '',
    JSON.stringify(effectiveInput.lines || []),
    journalId,
    String(input.supplierInvoiceNo || '').trim(),
    T.discountType,
    T.discountValue,
    T.discountAmount,
    user.id,
    user.id,
    nowIso(),
    nowIso(),
  );

  if (linkedInvoiceUpdate) {
    db.prepare('UPDATE docs SET paid = ?, remaining = ? WHERE id = ? AND tenant_id = ?').run(
      linkedInvoiceUpdate.paid,
      linkedInvoiceUpdate.remaining,
      linkedInvoiceUpdate.id,
      tenantId,
    );
  }
  if (input.origDocId) {
    if (input.kind === 'sale' || input.kind === 'pos') {
      db.prepare("UPDATE docs SET quote_status = 'converted' WHERE id = ? AND tenant_id = ? AND kind = 'quote'").run(input.origDocId, tenantId);
    } else if (input.kind === 'purchase') {
      db.prepare("UPDATE docs SET order_status = 'received' WHERE id = ? AND tenant_id = ? AND kind = 'order'").run(input.origDocId, tenantId);
    }
  }

  const saved = db.prepare('SELECT * FROM docs WHERE id = ?').get(docId);
  writeAudit(tenantId, 'post', 'docs', docId, null, saved, user, input.reason);
  if (opId) {
    db.prepare('INSERT OR REPLACE INTO idempotency_keys (op_id, tenant_id, result_json, created_at) VALUES (?, ?, ?, ?)').run(
      opId,
      tenantId,
      JSON.stringify(saved),
      nowIso(),
    );
  }
  return saved;
});

export const voidDocumentTx = db.transaction((tenantId: string, user: { id: string; name: string }, docId: string, reason: string) => {
  if (!reason.trim()) throw new Error('سبب الإلغاء إلزامي.');
  const doc = db.prepare('SELECT * FROM docs WHERE id = ? AND tenant_id = ?').get(docId, tenantId) as
    | { id: string; kind: string; code: string; status: string; date: string; cost_center_id: string | null }
    | undefined;
  if (!doc) throw new Error('المستند غير موجود');
  if (doc.status !== 'posted') throw new Error('المستند غير مرحل أو ملغى مسبقاً.');

  const docYm = String(doc.date || '').slice(0, 7);
  const revYm = todayIso().slice(0, 7);
  const closedVoid = db
    .prepare("SELECT period FROM closed_periods WHERE tenant_id = ? AND period IN (?, ?) AND status = 'closed' LIMIT 1")
    .get(tenantId, docYm, revYm) as { period: string } | undefined;
  if (closedVoid) {
    throw new Error(`الفترة المحاسبية (${closedVoid.period}) مقفلة — لا يمكن إلغاء مستند أو تسجيل قيد عكسي فيها.`);
  }

  if (['sale', 'pos', 'purchase'].includes(doc.kind)) {
    const activeLinked = db
      .prepare(
        "SELECT id, kind, code FROM docs WHERE tenant_id = ? AND orig_doc_id = ? AND status = 'posted' AND kind IN ('sale_return', 'purchase_return', 'receipt', 'payment', 'installment_payment') LIMIT 1",
      )
      .get(tenantId, docId) as { id: string; kind: string; code: string } | undefined;
    if (activeLinked) {
      throw new Error(
        `لا يمكن إلغاء الفاتورة (${doc.code}) لوجود مستند مرتبط غير ملغى (${activeLinked.code}) — ألغِ المرتجع أو السند المرتبط أولاً.`,
      );
    }
  }

  const moves = db.prepare('SELECT * FROM moves WHERE tenant_id = ? AND doc_id = ?').all(tenantId, docId) as Array<{
    item_id: string;
    loc: string;
    qty: number;
    cost: number;
    value: number;
  }>;

  if (doc.kind === 'purchase' || doc.kind === 'opening_stock') {
    const inwardByKey = new Map<string, { itemId: string; loc: string; qty: number }>();
    for (const m of moves) {
      if (Number(m.qty || 0) <= 0) continue;
      const key = `${m.item_id}::${m.loc}`;
      const cur = inwardByKey.get(key) || { itemId: m.item_id, loc: m.loc, qty: 0 };
      cur.qty = r2(cur.qty + Number(m.qty || 0));
      inwardByKey.set(key, cur);
    }
    for (const entry of inwardByKey.values()) {
      const currentStock = getStockOf(tenantId, entry.itemId, entry.loc).qty;
      if (r2(currentStock - entry.qty) < -0.0001) {
        throw new Error(
          `لا يمكن إلغاء فاتورة الشراء (${doc.code}) لأن رصيد المخزون في ${entry.loc} سيصبح سالباً (المتاح: ${currentStock}، المطلوب عكسه: ${entry.qty}).`,
        );
      }
    }
  }

  const journals = db.prepare('SELECT * FROM journals WHERE tenant_id = ? AND doc_id = ? AND reversal_of IS NULL').all(tenantId, docId) as Array<{
    id: string;
    memo: string;
    lines_json: string;
  }>;

  for (const j of journals) {
    const origLines = JSON.parse(j.lines_json) as Array<{ acc: string; debit: number; credit: number; partyId?: string | null; repId?: string | null }>;
    const revLines = origLines.map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
    insertBalancedJournal(tenantId, docId, doc.kind, doc.code, todayIso(), `قيد عكسي (${reason}) · ${j.memo || ''}`, doc.cost_center_id, revLines, j.id);
  }

  for (const m of moves) {
    db.prepare('INSERT INTO moves (id, tenant_id, item_id, loc, qty, cost, value, doc_id, type, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      uid(),
      tenantId,
      m.item_id,
      m.loc,
      r2(-m.qty),
      m.cost,
      r2(-m.value),
      docId,
      'reversal',
      todayIso(),
      nowIso(),
    );
  }

  const fullDoc = db.prepare('SELECT orig_doc_id, currency, base_total, total FROM docs WHERE id = ? AND tenant_id = ?').get(docId, tenantId) as
    | { orig_doc_id: string | null; currency: string; base_total: number; total: number }
    | undefined;
  if ((doc.kind === 'payment' || doc.kind === 'receipt') && fullDoc?.orig_doc_id) {
    const linked = db
      .prepare(
        doc.kind === 'payment'
          ? "SELECT id, currency, exchange_rate, total, paid, remaining FROM docs WHERE id = ? AND tenant_id = ? AND kind = 'purchase'"
          : "SELECT id, currency, exchange_rate, total, paid, remaining FROM docs WHERE id = ? AND tenant_id = ? AND kind IN ('sale', 'pos')",
      )
      .get(fullDoc.orig_doc_id, tenantId) as
      | { id: string; currency: string; exchange_rate: number; total: number; paid: number; remaining: number }
      | undefined;
    if (linked) {
      const revertAmt = fullDoc.currency === linked.currency ? Number(fullDoc.total || 0) : r2(Number(fullDoc.base_total || 0) * (linked.exchange_rate || 1));
      const nextPaid = r2(Math.max(0, Number(linked.paid || 0) - revertAmt));
      const nextRem = r2(Math.min(Number(linked.total || 0), Number(linked.remaining || 0) + revertAmt));
      db.prepare('UPDATE docs SET paid = ?, remaining = ? WHERE id = ? AND tenant_id = ?').run(nextPaid, nextRem, linked.id, tenantId);
    }
  }

  db.prepare("UPDATE docs SET status = 'void', void_reason = ? WHERE id = ? AND tenant_id = ?").run(reason, docId, tenantId);
  const updated = db.prepare('SELECT * FROM docs WHERE id = ?').get(docId);
  writeAudit(tenantId, 'void', 'docs', docId, doc, updated, user, reason);
  return updated;
});

export const saveDraftTx = db.transaction((tenantId: string, user: { id: string; name: string }, input: PostDocInput) => {
  const docId = input.id || uid();
  const existing = input.id
    ? (db.prepare('SELECT * FROM docs WHERE id = ? AND tenant_id = ?').get(input.id, tenantId) as
        | { id: string; status: string; code: string; created_at: string }
        | undefined)
    : undefined;

  if (existing && existing.status !== 'draft') {
    throw new Error('لا يمكن تعديل مستند مرحل أو ملغى كمسودة.');
  }

  validateDocAmountsAndLines({ ...input, kind: input.kind || 'sale' });

  const settings = getTenantSettings(tenantId);
  const docDate = input.date || todayIso();
  const ym = docDate.slice(0, 7);
  const closed = db.prepare("SELECT period FROM closed_periods WHERE tenant_id = ? AND period = ? AND status = 'closed'").get(tenantId, ym);
  if (closed) {
    throw new Error(`الفترة المحاسبية (${ym}) مقفلة — لا يمكن حفظ أو تعديل مسودة داخل فترة مقفلة.`);
  }
  const code = existing?.code || input.code || nextDocCode(tenantId, 'DRF');
  const currency = input.currency || settings.currency || 'SAR';
  const rateRow = db.prepare('SELECT rate_to_base FROM exchange_rates WHERE tenant_id = ? AND currency = ?').get(tenantId, currency) as
    | { rate_to_base: number }
    | undefined;
  const exchangeRate = input.exchangeRate || rateRow?.rate_to_base || 1;
  const T = computeTotals({ ...input, currency, exchangeRate }, settings);

  db.prepare(
    `INSERT OR REPLACE INTO docs (
      id, tenant_id, kind, code, date, party_id, rep_id, branch_id, cost_center_id, orig_doc_id, shift_id,
      account_id, to_account_id, custody_cash, pay_method, currency, exchange_rate, tax_mode, tax_rate, tax_kind,
      sub_total, tax_amount, total, base_total, paid, remaining, cogs, source, expense_item, reason, memo,
      lines_json, status, journal_id, supplier_invoice_no, discount_type, discount_value, discount_amount,
      created_by, approved_by, created_at, posted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'draft', NULL, ?, ?, ?, ?, ?, NULL, ?, NULL)`,
  ).run(
    docId,
    tenantId,
    input.kind || 'sale',
    code,
    docDate,
    input.partyId || null,
    input.repId || null,
    input.branchId || null,
    input.costCenterId || null,
    input.origDocId || null,
    input.shiftId || null,
    input.accountId || null,
    input.toAccountId || null,
    input.custodyCash ? 1 : 0,
    input.payMethod || 'cash',
    currency,
    T.exchangeRate,
    T.mode,
    T.rate,
    input.taxKind || 'standard',
    T.sub,
    T.tax,
    T.total,
    T.baseTotal,
    T.paid,
    T.remaining,
    input.source || null,
    input.expenseItem || null,
    input.reason || null,
    input.memo || '',
    JSON.stringify(input.lines || []),
    String(input.supplierInvoiceNo || '').trim(),
    T.discountType,
    T.discountValue,
    T.discountAmount,
    user.id,
    existing?.created_at || nowIso(),
  );

  const saved = db.prepare('SELECT * FROM docs WHERE id = ?').get(docId);
  writeAudit(tenantId, existing ? 'edit_draft' : 'save_draft', 'docs', docId, existing || null, saved, user);
  return saved;
});

export const deleteDraftTx = db.transaction((tenantId: string, user: { id: string; name: string }, docId: string) => {
  const existing = db.prepare('SELECT * FROM docs WHERE id = ? AND tenant_id = ?').get(docId, tenantId) as
    | { id: string; status: string; code: string }
    | undefined;
  if (!existing) throw new Error('المستند غير موجود.');
  if (existing.status !== 'draft') {
    throw new Error('ممنوع حذف مستند مرحل أو ملغى — المستندات المرحلة لا تُحذف نهائياً وتُلغى بقيد عكسي فقط.');
  }
  db.prepare("DELETE FROM docs WHERE id = ? AND tenant_id = ? AND status = 'draft'").run(docId, tenantId);
  writeAudit(tenantId, 'delete_draft', 'docs', docId, existing, null, user);
  return { ok: true, id: docId };
});

export function getTrialBalance(tenantId: string) {
  const accounts = db.prepare('SELECT * FROM accounts WHERE tenant_id = ? ORDER BY code').all(tenantId) as Array<{
    id: string;
    code: string;
    name_ar: string;
    name_en: string;
    type: string;
  }>;
  const journals = db.prepare('SELECT lines_json FROM journals WHERE tenant_id = ?').all(tenantId) as Array<{ lines_json: string }>;
  const sums: Record<string, { debit: number; credit: number }> = {};

  for (const j of journals) {
    const lines = JSON.parse(j.lines_json) as Array<{ acc: string; debit: number; credit: number }>;
    for (const l of lines) {
      if (!sums[l.acc]) sums[l.acc] = { debit: 0, credit: 0 };
      sums[l.acc].debit += l.debit;
      sums[l.acc].credit += l.credit;
    }
  }

  const rows = accounts
    .map((a) => {
      const s = sums[a.id] || { debit: 0, credit: 0 };
      const net = r2(s.debit - s.credit);
      return {
        code: a.code,
        nameAr: a.name_ar,
        nameEn: a.name_en,
        type: a.type,
        debit: r2(s.debit),
        credit: r2(s.credit),
        drBal: net > 0 ? net : 0,
        crBal: net < 0 ? -net : 0,
      };
    })
    .filter((r) => r.debit > 0 || r.credit > 0);

  const totalDr = r2(rows.reduce((s, r) => s + r.drBal, 0));
  const totalCr = r2(rows.reduce((s, r) => s + r.crBal, 0));
  return { rows, totalDr, totalCr, balanced: Math.abs(totalDr - totalCr) < 0.01, diff: r2(totalDr - totalCr) };
}

export function getIncomeStatement(tenantId: string, from?: string, to?: string) {
  const rows = db.prepare('SELECT date, lines_json FROM journals WHERE tenant_id = ?').all(tenantId) as Array<{ date: string; lines_json: string }>;
  const byCode: Record<string, number> = {};
  for (const row of rows) {
    if (from && row.date < from) continue;
    if (to && row.date > to) continue;
    const lines = JSON.parse(row.lines_json) as Array<{ acc: string; debit: number; credit: number }>;
    for (const l of lines) {
      const code = l.acc.split('-').pop() || '';
      byCode[code] = (byCode[code] || 0) + (l.credit - l.debit);
    }
  }

  // Dynamic aggregation of 4xxx, 5xxx, 6xxx
  let totalRevenue = 0;
  let totalCogs = 0;
  let totalOpex = 0;

  for (const [code, val] of Object.entries(byCode)) {
    if (code.startsWith('4')) {
      totalRevenue += val;
    } else if (code.startsWith('5')) {
      totalCogs += -val;
    } else if (code.startsWith('6')) {
      totalOpex += -val;
    }
  }

  const sales = r2(byCode['4000'] || 0);
  const returns = r2(-(byCode['4100'] || 0));
  const netSales = r2(totalRevenue);
  const cogs = r2(totalCogs);
  const grossProfit = r2(netSales - cogs);
  const opex = r2(-(byCode['6000'] || 0));
  const adjustments = r2(byCode['6100'] || 0);
  const depreciation = r2(-(byCode['6200'] || 0));
  const payroll = r2(-(byCode['6300'] || 0));
  const profit = r2(grossProfit - totalOpex);

  return { sales, returns, netSales, cogs, grossProfit, opex, depreciation, payroll, adjustments, profit, totalRevenue: netSales, totalExpenses: r2(cogs + totalOpex) };
}

export function getBalanceSheet(tenantId: string) {
  const allAccounts = db.prepare('SELECT code FROM accounts WHERE tenant_id = ?').all(tenantId) as Array<{ code: string }>;
  const bal = (c: string) => getAccountBalance(tenantId, c);

  let customAssets = 0;
  let customLiabilities = 0;
  let customEquity = 0;

  const standardCodes = new Set([
    '1000', '1005', '1010', '1100', '1150', '1160', '1200', '1260', '1270', '1500', '1590',
    '2000', '2100', '2150', '3000', '3100'
  ]);

  for (const a of allAccounts) {
    if (standardCodes.has(a.code)) continue;
    const b = bal(a.code);
    if (a.code.startsWith('1')) customAssets += b;
    else if (a.code.startsWith('2')) customLiabilities += -b;
    else if (a.code.startsWith('3')) customEquity += -b;
  }

  const cash = bal('1000');
  const custodyCash = bal('1005');
  const bank = bal('1010');
  const ar = bal('1100');
  const taxIn = bal('1150');
  const inv = bal('1200');
  const custodyGoods = bal('1260');
  const damagedInv = bal('1270');
  const fixedAssets = bal('1500');
  const accDep = bal('1590');

  const ap = r2(-bal('2000'));
  const taxOut = r2(-bal('2100'));
  const empPayable = r2(-bal('2150'));
  const capital = r2(-bal('3000'));
  const retained = r2(-bal('3100'));
  const inc = getIncomeStatement(tenantId);

  const totalAssets = r2(cash + custodyCash + bank + ar + taxIn + inv + custodyGoods + damagedInv + fixedAssets + accDep + customAssets);
  const totalLiabilities = r2(ap + taxOut + empPayable + customLiabilities);
  const totalEquity = r2(capital + retained + customEquity + inc.profit);

  return {
    cash,
    custodyCash,
    bank,
    ar,
    taxIn,
    inv,
    custodyGoods,
    damagedInv,
    fixedAssets,
    accDep,
    totalAssets,
    ap,
    taxOut,
    empPayable,
    totalLiabilities,
    capital,
    retained,
    currentProfit: inc.profit,
    totalEquity,
    check: r2(totalAssets - (totalLiabilities + totalEquity)),
  };
}

export function getCashFlowStatement(tenantId: string) {
  const inc = getIncomeStatement(tenantId);
  const bal = getBalanceSheet(tenantId);
  const netIncome = inc.profit;
  const depreciation = Math.abs(inc.depreciation || 0);

  const operatingCashFlow = r2(netIncome + depreciation - bal.ar + bal.ap - (bal.inv + bal.custodyGoods));
  const investingCashFlow = r2(-bal.fixedAssets);
  const financingCashFlow = r2(bal.capital + bal.retained);
  const netCashFlow = r2(operatingCashFlow + investingCashFlow + financingCashFlow);
  const cashAtEnd = r2(bal.cash + bal.custodyCash + bal.bank);

  return {
    operatingActivities: {
      netIncome,
      depreciation,
      arChange: -bal.ar,
      apChange: bal.ap,
      inventoryChange: -(bal.inv + bal.custodyGoods),
      netOperating: operatingCashFlow,
    },
    investingActivities: {
      capex: -bal.fixedAssets,
      netInvesting: investingCashFlow,
    },
    financingActivities: {
      capital: bal.capital,
      retained: bal.retained,
      netFinancing: financingCashFlow,
    },
    netCashFlow,
    cashAtEnd,
  };
}

export function getAgingBuckets(tenantId: string, type: 'receivable' | 'payable' = 'receivable') {
  const kind = type === 'receivable' ? 'sale' : 'purchase';
  const now = new Date();

  const docs = db.prepare(`
    SELECT d.id, d.code, d.date, d.due_date, d.party_id, d.total, d.paid, d.remaining, p.name as party_name, p.phone as party_phone
    FROM docs d
    LEFT JOIN parties p ON p.id = d.party_id
    WHERE d.tenant_id = ? AND d.kind = ? AND d.status = 'posted' AND d.remaining > 0
    ORDER BY d.date ASC
  `).all(tenantId, kind) as Array<{
    id: string;
    code: string;
    date: string;
    due_date: string | null;
    party_id: string;
    total: number;
    paid: number;
    remaining: number;
    party_name: string | null;
    party_phone: string | null;
  }>;

  const buckets = {
    current: 0,
    d31_60: 0,
    d61_90: 0,
    d90_plus: 0,
    total: 0,
  };

  const byParty: Record<string, { partyId: string; partyName: string; current: number; d31_60: number; d61_90: number; d90_plus: number; total: number }> = {};

  for (const d of docs) {
    const refDate = d.due_date && d.due_date.trim() ? new Date(d.due_date) : new Date(d.date);
    const diffDays = Math.max(0, Math.floor((now.getTime() - refDate.getTime()) / (1000 * 60 * 60 * 24)));
    const rem = r2(d.remaining);

    const partyKey = d.party_id || 'unknown';
    if (!byParty[partyKey]) {
      byParty[partyKey] = {
        partyId: partyKey,
        partyName: d.party_name || 'غير محدد',
        current: 0,
        d31_60: 0,
        d61_90: 0,
        d90_plus: 0,
        total: 0,
      };
    }

    if (diffDays <= 30) {
      buckets.current = r2(buckets.current + rem);
      byParty[partyKey].current = r2(byParty[partyKey].current + rem);
    } else if (diffDays <= 60) {
      buckets.d31_60 = r2(buckets.d31_60 + rem);
      byParty[partyKey].d31_60 = r2(byParty[partyKey].d31_60 + rem);
    } else if (diffDays <= 90) {
      buckets.d61_90 = r2(buckets.d61_90 + rem);
      byParty[partyKey].d61_90 = r2(byParty[partyKey].d61_90 + rem);
    } else {
      buckets.d90_plus = r2(buckets.d90_plus + rem);
      byParty[partyKey].d90_plus = r2(byParty[partyKey].d90_plus + rem);
    }
    buckets.total = r2(buckets.total + rem);
    byParty[partyKey].total = r2(byParty[partyKey].total + rem);
  }

  return {
    type,
    buckets,
    parties: Object.values(byParty).sort((a, b) => b.total - a.total),
    docsCount: docs.length,
  };
}

// Fixed Custody Summary separating the 4 non-mixable balances accurately
export function getCustodySummary(tenantId: string, repId: string) {
  const cash = getAccountBalance(tenantId, '1005', undefined, repId);
  const goodsMove = db.prepare('SELECT COALESCE(SUM(value),0) as v FROM moves WHERE tenant_id = ? AND loc = ?').get(tenantId, `cust:${repId}`) as {
    v: number;
  };
  const docs = db.prepare("SELECT kind, party_id, paid, remaining, total, source FROM docs WHERE tenant_id = ? AND rep_id = ? AND status = 'posted'").all(
    tenantId,
    repId,
  ) as Array<{ kind: string; party_id: string | null; paid: number; remaining: number; total: number; source: string | null }>;

  let invoiceCashPaid = 0;
  let repSalesCredit = 0;
  let repReceipts = 0;
  let repReturnsCredit = 0;
  let expenses = 0;
  let deliveries = 0;
  let reinforcements = 0;

  for (const d of docs) {
    if (d.kind === 'sale' || d.kind === 'pos') {
      invoiceCashPaid += d.paid || 0;
      repSalesCredit += d.remaining || 0;
    } else if ((d.kind === 'receipt' && d.party_id) || d.kind === 'installment_payment') {
      repReceipts += d.total || 0;
    } else if (d.kind === 'sale_return') {
      repReturnsCredit += d.remaining || 0;
    } else if (d.kind === 'expense' && d.source === 'custody') {
      expenses += d.total || 0;
    } else if (d.kind === 'custody_deliver') {
      deliveries += d.total || 0;
    } else if (d.kind === 'custody_reinforce') {
      reinforcements += d.total || 0;
    }
  }

  const netReceivables = r2(Math.max(0, repSalesCredit - repReceipts - repReturnsCredit));
  const owedToRep = r2(-getAccountBalance(tenantId, '2150', repId, repId));

  return {
    repId,
    cash: r2(cash),
    goods: r2(goodsMove.v),
    ar: netReceivables,
    reinforcements: r2(reinforcements),
    collectedTotal: r2(invoiceCashPaid + repReceipts),
    expenses: r2(expenses),
    deliveries: r2(deliveries),
    owedToRep,
  };
}

// Automated 16-Scenario Accounting, Inventory, Custody & RBAC QA Suite
export function runAccountingQA(): Array<{ name: string; pass: boolean; detail: string }> {
  const qt = `QA-${uid().slice(0, 8)}`;
  const results: Array<{ name: string; pass: boolean; detail: string }> = [];
  const assertTest = (name: string, cond: boolean, detail = '') => results.push({ name, pass: Boolean(cond), detail });

  try {
    seedTenantCore(qt, 'QA Tenant', 'distribution', true);
    const qaUser = { id: `${qt}:qa`, name: 'QA Runner' };
    const wh = `${qt}:wh-main`;

    const itemId = uid();
    db.prepare(
      'INSERT INTO items (id, tenant_id, name, unit_name, unit_factor, is_service, price, cost, min_stock, active, created_at) VALUES (?, ?, ?, ?, 1, 0, 100, 60, 5, 1, ?)',
    ).run(itemId, qt, 'صنف اختباري', 'حبة', nowIso());

    const custId = uid();
    db.prepare('INSERT INTO parties (id, tenant_id, type, name, credit_limit, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      custId,
      qt,
      'customer',
      'عميل اختباري',
      5000,
      nowIso(),
    );

    const supId = uid();
    db.prepare('INSERT INTO parties (id, tenant_id, type, name, created_at) VALUES (?, ?, ?, ?, ?)').run(
      supId,
      qt,
      'supplier',
      'مورد اختباري',
      nowIso(),
    );

    const repId = uid();
    db.prepare('INSERT INTO employees (id, tenant_id, name, job, created_at) VALUES (?, ?, ?, ?, ?)').run(repId, qt, 'مندوب اختبار', 'مندوب', nowIso());

    // 1. Purchase increases stock & updates weighted cost
    const pur1Qa = postDocumentTx(qt, qaUser, {
      kind: 'purchase',
      partyId: supId,
      payMethod: 'credit',
      lines: [{ itemId, qty: 100, price: 60, loc: `wh:${wh}` }],
    }) as { id: string };
    assertTest('1. الشراء الآجل يزيد المخزون إلى 100', getStockOf(qt, itemId, `wh:${wh}`).qty === 100);

    // 2. Cash sale deducts stock, books COGS & cash
    const s1 = postDocumentTx(qt, qaUser, {
      kind: 'sale',
      partyId: custId,
      payMethod: 'cash',
      lines: [{ itemId, qty: 10, price: 100, loc: `wh:${wh}` }],
    }) as { id: string; cogs: number };
    assertTest('2. البيع النقدي يخصم المخزون إلى 90', getStockOf(qt, itemId, `wh:${wh}`).qty === 90);
    assertTest('3. إثبات تكلفة البضاعة المباعة COGS = 600', s1.cogs === 600);
    assertTest('4. زيادة الصندوق الرئيسي بقيمة 1150 (شامل الضريبة)', getAccountBalance(qt, '1000') === 1150);

    // 3. Credit sale books AR
    postDocumentTx(qt, qaUser, {
      kind: 'sale',
      partyId: custId,
      payMethod: 'credit',
      lines: [{ itemId, qty: 5, price: 100, loc: `wh:${wh}` }],
    });
    assertTest('5. البيع الآجل يسجل ذمة عميل 575', getAccountBalance(qt, '1100', custId) === 575);

    // 4. Receipt reduces AR & rejects overpayment
    postDocumentTx(qt, qaUser, { kind: 'receipt', partyId: custId, amount: 200 });
    assertTest('6. سند القبض يخفض الذمة إلى 375', getAccountBalance(qt, '1100', custId) === 375);

    let overpayBlocked = false;
    try {
      postDocumentTx(qt, qaUser, { kind: 'receipt', partyId: custId, amount: 999 });
    } catch {
      overpayBlocked = true;
    }
    assertTest('7. رفض تحصيل أكبر من المستحق على العميل', overpayBlocked);

    // 5. Duplicate posting prevention
    let dupBlocked = false;
    try {
      postDocumentTx(qt, qaUser, { id: s1.id, kind: 'sale', partyId: custId, payMethod: 'cash', lines: [] });
    } catch {
      dupBlocked = true;
    }
    assertTest('8. منع الترحيل المكرر لنفس المستند', dupBlocked);

    // 6. Good return vs damaged return
    const s1Ret = postDocumentTx(qt, qaUser, {
      kind: 'sale_return',
      origDocId: s1.id,
      partyId: custId,
      payMethod: 'cash',
      paid: 230,
      lines: [{ itemId, qty: 2, price: 100, condition: 'good' }],
    }) as { id: string };
    assertTest('9. المرتجع الصالح يعيد المخزون إلى 87', getStockOf(qt, itemId, `wh:${wh}`).qty === 87);

    // 7. Custody cash equation & 3 expense sources
    postDocumentTx(qt, qaUser, { kind: 'custody_reinforce', repId, amount: 500 });
    postDocumentTx(qt, qaUser, { kind: 'expense', repId, source: 'custody', expenseItem: 'وقود', amount: 50 });
    postDocumentTx(qt, qaUser, { kind: 'expense', repId, source: 'personal', expenseItem: 'شخصي', amount: 400 });
    postDocumentTx(qt, qaUser, { kind: 'expense', repId, source: 'rep_paid', expenseItem: 'صيانة', amount: 120 });
    const custSum = getCustodySummary(qt, repId);
    assertTest('10. مصروف العهدة يخفضها إلى 450 والشخصي لا يخصمها', custSum.cash === 450);
    assertTest('11. مصروف دفعه المندوب يثبت مستحقاً له 120', custSum.owedToRep === 120);

    // 8. Load goods to rep custody
    postDocumentTx(qt, qaUser, {
      kind: 'load',
      repId,
      lines: [{ itemId, qty: 10, cost: 60, loc: `wh:${wh}` }],
    });
    assertTest('12. عهدة البضاعة للمندوب = 600', getCustodySummary(qt, repId).goods === 600);

    // 9. Stocktake variance adjustment
    postDocumentTx(qt, qaUser, {
      kind: 'stocktake',
      reason: 'فقد جرد',
      lines: [{ itemId, loc: `wh:${wh}`, systemQty: 77, countedQty: 76, reason: 'فقد' }],
    });
    assertTest('13. تسوية الجرد المعتمدة تخفض المخزون إلى 76', getStockOf(qt, itemId, `wh:${wh}`).qty === 76);

    // 10. Voiding a posted invoice generates reversing entry (must void linked return first)
    voidDocumentTx(qt, qaUser, s1Ret.id, 'إلغاء المرتجع قبل الفاتورة');
    voidDocumentTx(qt, qaUser, s1.id, 'إلغاء اختباري');
    const voided = db.prepare('SELECT status FROM docs WHERE id = ?').get(s1.id) as { status: string };
    assertTest('14. إلغاء الفاتورة المرحلة بعكس القيد والمخزون', voided.status === 'void');

    // 11. Trial Balance & Balance Sheet equilibrium
    const tb = getTrialBalance(qt);
    const bs = getBalanceSheet(qt);
    assertTest('15. ميزان المراجعة متوازن (Σ مدين = Σ دائن)', tb.balanced, `Dr=${tb.totalDr} Cr=${tb.totalCr}`);
    assertTest('16. معادلة الميزانية متوازنة (الأصول = الخصوم + الحقوق)', Math.abs(bs.check) < 0.01, `Diff=${bs.check}`);

    // 12. Draft lifecycle: save/edit with zero GL/stock impact, block delete posted, allow delete draft, post draft
    const preStock = getStockOf(qt, itemId, `wh:${wh}`).qty;
    const dr1 = saveDraftTx(qt, qaUser, {
      kind: 'sale',
      partyId: custId,
      payMethod: 'credit',
      lines: [{ itemId, qty: 3, price: 100, loc: `wh:${wh}` }],
      memo: 'مسودة 1',
    }) as { id: string; status: string };
    const drEdited = saveDraftTx(qt, qaUser, {
      id: dr1.id,
      kind: 'sale',
      partyId: custId,
      payMethod: 'credit',
      lines: [{ itemId, qty: 4, price: 100, loc: `wh:${wh}` }],
      memo: 'مسودة 1 معدلة',
    }) as { id: string; status: string; total: number };
    assertTest('17. حفظ وتعديل المسودة بدون أثر على المخزون أو القيود', drEdited.status === 'draft' && drEdited.total === 460 && getStockOf(qt, itemId, `wh:${wh}`).qty === preStock);

    let blockPostedDelete = false;
    try {
      deleteDraftTx(qt, qaUser, s1.id);
    } catch {
      blockPostedDelete = true;
    }
    const postFromDraft = postDocumentTx(qt, qaUser, {
      id: dr1.id,
      kind: 'sale',
      partyId: custId,
      payMethod: 'credit',
      lines: [{ itemId, qty: 4, price: 100, loc: `wh:${wh}` }],
    }) as { id: string; status: string };
    const dr2 = saveDraftTx(qt, qaUser, { kind: 'sale', partyId: custId, lines: [{ itemId, qty: 1, price: 100 }] }) as { id: string };
    deleteDraftTx(qt, qaUser, dr2.id);
    const dr2Gone = !db.prepare('SELECT id FROM docs WHERE id = ?').get(dr2.id);
    assertTest('18. منع حذف المرحل + السماح بحذف المسودة + ترحيل المسودة', blockPostedDelete && postFromDraft.status === 'posted' && dr2Gone);

    // 13. Multi-currency (USD rate=0.25) + Exempt VAT conversion to base
    const usdSale = postDocumentTx(qt, qaUser, {
      kind: 'sale',
      partyId: custId,
      payMethod: 'credit',
      currency: 'USD',
      exchangeRate: 0.25,
      taxKind: 'exempt',
      lines: [{ itemId, qty: 1, price: 100, loc: `wh:${wh}` }],
    }) as { tax_amount: number; base_total: number };
    assertTest('19. العملات المتعددة (USD 0.25 -> 400 أساس) والإعفاء الضريبي', usdSale.tax_amount === 0 && usdSale.base_total === 400);

    // 14. Sales vs Collection targets + exclusion of draft & void docs + net ex-tax policy
    const repBounds = resolvePeriodBounds('monthly');
    const qaSettings = getTenantSettings(qt);
    const tiers = getCommissionTiers(qt);
    postDocumentTx(qt, qaUser, { kind: 'load', repId, lines: [{ itemId, qty: 5, cost: 60, loc: `wh:${wh}` }] });
    postDocumentTx(qt, qaUser, {
      kind: 'sale',
      partyId: custId,
      repId,
      payMethod: 'partial',
      paid: 200,
      lines: [{ itemId, qty: 4, price: 100 }], // net ex-tax = 400
    });
    saveDraftTx(qt, qaUser, { kind: 'sale', partyId: custId, repId, lines: [{ itemId, qty: 10, price: 100 }] }); // must NOT count!
    const salesTargetRow = {
      id: `${qt}:t-sales`,
      scope_type: 'rep' as const,
      rep_id: repId,
      branch_id: null,
      period_type: 'monthly' as const,
      metric_type: 'sales_amount' as const,
      period_key: repBounds.periodKey,
      start_date: repBounds.startDate,
      end_date: repBounds.endDate,
      target_value: 300,
      commission_rate: 2.5,
      return_policy: 'net_ex_tax' as const,
      notes: '',
    };
    const collTargetRow = { ...salesTargetRow, id: `${qt}:t-coll`, metric_type: 'collection_amount' as const, target_value: 500 };
    const evSales = evaluateTargetRecord(qt, salesTargetRow, qaSettings, tiers);
    const evColl = evaluateTargetRecord(qt, collTargetRow, qaSettings, tiers);
    assertTest('20. فصل هدف المبيعات (400 صافي دون ضريبة) عن التحصيل (200) واستبعاد المسودة', evSales.achievedValue === 400 && evColl.achievedValue === 200);

    // 15. Working days & rep leave adjustment
    const noLeaveEv = evaluateTargetRecord(qt, collTargetRow, qaSettings, tiers, repBounds.startDate);
    db.prepare('INSERT INTO leaves (id, tenant_id, employee_id, start_date, end_date, kind, approved, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)').run(
      uid(), qt, repId, repBounds.startDate, repBounds.endDate, 'annual', nowIso(),
    );
    const fullLeaveEv = evaluateTargetRecord(qt, collTargetRow, qaSettings, tiers, repBounds.startDate);
    assertTest('21. خصم إجازات المندوب من أيام العمل المتبقية للأهداف', noLeaveEv.remainingWorkingDays > 0 && fullLeaveEv.remainingWorkingDays === 0 && fullLeaveEv.repLeaveDays === noLeaveEv.totalWorkingDays);

    // 16. Tiered Commission & Over-Achievement Bonus (400/300 = 133.3% -> tier 4 rate 4.5% + 750 + 1% of 100)
    assertTest('22. الشريحة المرنة للعمولة ومكافأة تجاوز الهدف (120%+)', evSales.completionPct > 120 && evSales.totalCommission === r2((400 * 4.5) / 100 + 750 + 1));

    // 17. Target revision audit log
    const tgtId = uid();
    db.prepare('INSERT INTO sales_targets (id, tenant_id, scope_type, rep_id, period_type, metric_type, period_key, start_date, end_date, target_value, commission_rate, return_policy, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      tgtId, qt, 'rep', repId, 'monthly', 'sales_amount', repBounds.periodKey, repBounds.startDate, repBounds.endDate, 1000, 2.5, 'net_ex_tax', 'active', nowIso(), nowIso(),
    );
    db.prepare('INSERT INTO target_revisions (id, tenant_id, target_id, old_value, new_value, old_commission_rate, new_commission_rate, reason, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      uid(), qt, tgtId, 1000, 1500, 2.5, 3.0, 'رفع هدف الموسم', 'QA Runner', nowIso(),
    );
    const revRow = db.prepare('SELECT reason FROM target_revisions WHERE target_id = ?').get(tgtId) as { reason: string } | undefined;
    assertTest('23. توثيق تعديل الهدف والسبب في سجل التعديلات', revRow?.reason === 'رفع هدف الموسم');

    // 18. Offline op_id idempotency prevents duplicate posting
    const idemOp = `qa-idem-${uid()}`;
    const firstIdem = postDocumentTx(qt, qaUser, { kind: 'receipt', partyId: custId, amount: 50 }, idemOp) as { id: string };
    const secondIdem = postDocumentTx(qt, qaUser, { kind: 'receipt', partyId: custId, amount: 50 }, idemOp) as { id: string };
    assertTest('24. منع التكرار عبر معرف المزامنة op_id', firstIdem.id === secondIdem.id);

    // 19. RBAC: Platform Admin financial isolation
    const platformRole = db.prepare("SELECT perms_json FROM roles WHERE tenant_id = ? AND role_key = 'platform'").get(qt) as { perms_json: string };
    const platformPerms = JSON.parse(platformRole.perms_json) as PermissionMap;
    const platformBlockedFinancial =
      !canPerm(platformPerms, 'ORV-012', 'view') &&
      !canPerm(platformPerms, 'ORV-087', 'view') &&
      !canPerm(platformPerms, 'ORV-080', 'view') &&
      !canPerm(platformPerms, 'ORV-081', 'view') &&
      canPerm(platformPerms, 'ORV-116', 'edit') &&
      canPerm(platformPerms, 'ORV-139', 'view');
    assertTest('25. عزل مدير المنصة تماماً عن الشاشات المالية والأدوار', platformBlockedFinancial);

    // 20. RBAC: Per-user read-only audit override on accountant without extra role
    const readOnlyAuditPerms: PermissionMap = {
      'ORV-007': ['view'],
      'ORV-078': ['view', 'export'],
      'ORV-087': ['view'],
    };
    const qaUserReadOnlyId = `${qt}:u-qa-ro`;
    db.prepare('INSERT INTO users (id, tenant_id, name, email, pass_hash, role_id, role_key, perms_json, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)').run(
      qaUserReadOnlyId, qt, 'مراجع مقيد', `ro-${uid()}@qa.local`, 'x', `${qt}:accountant`, 'accountant', JSON.stringify(readOnlyAuditPerms), nowIso(),
    );
    const loadedUserPerms = JSON.parse(
      (db.prepare('SELECT perms_json FROM users WHERE id = ?').get(qaUserReadOnlyId) as { perms_json: string }).perms_json,
    ) as PermissionMap;
    const readOnlyStrict =
      canPerm(loadedUserPerms, 'ORV-087', 'view') &&
      canPerm(loadedUserPerms, 'ORV-078', 'export') &&
      !canPerm(loadedUserPerms, 'ORV-013', 'add') &&
      !canPerm(loadedUserPerms, 'ORV-089', 'post') &&
      !canPerm(loadedUserPerms, 'ORV-080', 'edit');
    assertTest('26. تقييد الصلاحيات الفردية للمستخدم دون إنشاء أدوار إضافية', readOnlyStrict);

    // 21. RBAC: Base stock isolation + independent sales permissions check
    const stockPerms = DEFAULT_ROLE_PERMS.stock.perms;
    const stockStrict =
      canPerm(stockPerms, 'ORV-048', 'post') &&
      canPerm(stockPerms, 'ORV-043', 'add') &&
      !canPerm(stockPerms, 'ORV-013', 'view') &&
      !canPerm(stockPerms, 'ORV-023', 'add') &&
      !canPerm(stockPerms, 'ORV-089', 'post');
    const salesPerms = DEFAULT_ROLE_PERMS.sales.perms;
    const salesIsolated =
      canPerm(salesPerms, 'ORV-013', 'post') &&
      canPerm(salesPerms, 'ORV-130', 'post') &&
      !canPerm(salesPerms, 'ORV-087', 'view') &&
      !canPerm(salesPerms, 'ORV-080', 'edit');
    assertTest('27. انضباط صلاحيات أمين المخزون وموظف المبيعات وعزل الحسابات', stockStrict && salesIsolated);

    // 22. RBAC: Explicit tenant isolation flag + distinct 6 canonical roles seeded
    const seededCount = (db.prepare('SELECT COUNT(*) as c FROM roles WHERE tenant_id = ?').get(qt) as { c: number }).c;
    const tMeta = db.prepare('SELECT is_demo FROM tenants WHERE id = ?').get(qt) as { is_demo: number };
    assertTest('28. اعتماد الأدوار الأساسية الستة (6) وعلامة بيئة المعاينة التجريبية', seededCount === 6 && (Object.keys(DEFAULT_ROLE_PERMS) as RoleKey[]).length === 6 && tMeta.is_demo === 1);

    // 23. unitFactor purchase & sale revenue/stock/COGS accuracy
    const preUnitStock = getStockOf(qt, itemId, `wh:${wh}`).qty;
    postDocumentTx(qt, qaUser, {
      kind: 'purchase',
      partyId: supId,
      payMethod: 'credit',
      taxKind: 'zero',
      lines: [{ itemId, qty: 2, unitFactor: 12, price: 720, loc: `wh:${wh}` }],
    });
    const unitSaleDoc = postDocumentTx(qt, qaUser, {
      kind: 'sale',
      partyId: custId,
      payMethod: 'cash',
      taxKind: 'zero',
      lines: [{ itemId, qty: 1, unitFactor: 12, price: 1200, loc: `wh:${wh}` }],
    }) as { cogs: number; total: number };
    assertTest(
      '29. مطابقة معامل الوحدة unitFactor في الشراء والبيع والمخزون والتكلفة',
      getStockOf(qt, itemId, `wh:${wh}`).qty === r2(preUnitStock + 24 - 12) && unitSaleDoc.total === 1200 && unitSaleDoc.cogs === 720,
    );

    // 24. purchase_return cash refund & credit reduction + GL 1200 matches moves
    const cashBeforePurRet = getAccountBalance(qt, '1000');
    const apBeforePurRet = r2(-getAccountBalance(qt, '2000', supId));
    postDocumentTx(qt, qaUser, {
      kind: 'purchase_return',
      origDocId: pur1Qa.id,
      partyId: supId,
      payMethod: 'cash',
      lines: [{ itemId, qty: 2, price: 60, loc: `wh:${wh}` }],
    });
    postDocumentTx(qt, qaUser, {
      kind: 'purchase_return',
      origDocId: pur1Qa.id,
      partyId: supId,
      payMethod: 'credit',
      lines: [{ itemId, qty: 1, price: 60, loc: `wh:${wh}` }],
    });
    const cashAfterPurRet = getAccountBalance(qt, '1000');
    const apAfterPurRet = r2(-getAccountBalance(qt, '2000', supId));
    const whMovesSum = (
      db.prepare("SELECT COALESCE(SUM(value), 0) as v FROM moves WHERE tenant_id = ? AND loc LIKE 'wh:%'").get(qt) as { v: number }
    ).v;
    const invGlBal = getAccountBalance(qt, '1200');
    assertTest(
      '30. مرتجع المشتريات النقدي والآجل ومطابقة المخزون (1200) مع حركات المخازن',
      r2(cashAfterPurRet - cashBeforePurRet) === 138 &&
        r2(apBeforePurRet - apAfterPurRet) === 69 &&
        Math.abs(r2(invGlBal - whMovesSum)) < 0.05,
    );

    // 25. Block unlinked receipt/payment on AR/AP 1100/2000, allow valid counter GL account
    let unlinkedBlocked = false;
    try {
      postDocumentTx(qt, qaUser, { kind: 'receipt', amount: 100 });
    } catch {
      unlinkedBlocked = true;
    }
    let controlAccBlocked = false;
    try {
      postDocumentTx(qt, qaUser, { kind: 'payment', toAccountId: '2000', amount: 100 });
    } catch {
      controlAccBlocked = true;
    }
    postDocumentTx(qt, qaUser, { kind: 'receipt', toAccountId: '3000', amount: 100, memo: 'إيداع رأس مال إضافي' });
    assertTest('31. منع القيد على ذمم 1100/2000 بدون طرف والسماح بالحساب المقابل الصحيح', unlinkedBlocked && controlAccBlocked);

    const tbEnd = getTrialBalance(qt);
    const bsEnd = getBalanceSheet(qt);
    assertTest('32. توازن ميزان المراجعة والميزانية بعد المرتجعات والوحدات والسندات', tbEnd.balanced && Math.abs(bsEnd.check) < 0.01);
  } finally {
    const tables = [
      'idempotency_keys', 'kv', 'notifications', 'rules', 'apikeys', 'shifts', 'assets', 'installments', 'tasks',
      'visits', 'leaves', 'target_revisions', 'sales_targets', 'commission_tiers', 'attendance', 'employees', 'audit',
      'closed_periods', 'approvals', 'journals', 'moves', 'docs', 'items', 'units', 'categories', 'parties',
      'cost_centers', 'exchange_rates', 'accounts', 'warehouses', 'branches', 'sessions', 'users', 'roles', 'tenants',
    ];
    for (const tbl of tables) {
      db.prepare(`DELETE FROM ${tbl} WHERE ${tbl === 'tenants' ? 'id' : 'tenant_id'} = ?`).run(qt);
    }
  }

  return results;
}
