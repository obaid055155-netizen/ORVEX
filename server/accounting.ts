import {
  canPerm,
  db,
  getTenantCurrency,
  hydrateTenantSettingsFromDb,
  nextDocCode,
  nowIso,
  r2,
  seedTenantCore,
  todayIso,
  uid,
  writeAudit,
} from './db.js';
import {
  allocateMinorProportionally,
  convertMinorBaseToForeign,
  convertMinorForeignToBase,
  fromMinor,
  getCurrencyScale,
  lineTotalMinor,
  mulDivRound,
  percentOfMinor,
  roundQty,
  toMinor,
} from './money.js';
import { dehydrateDocLines, hydrateDocLines, hydrateDocRow } from './moneyHydration.js';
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
  const row = db.prepare('SELECT name, settings_json FROM tenants WHERE id = ?').get(tenantId) as
    | { name: string; settings_json: string }
    | undefined;
  if (!row) throw new Error('المنشأة غير موجودة');
  return hydrateTenantSettingsFromDb(row.settings_json, row.name);
}

export function accId(tenantId: string, code: string): string {
  return `${tenantId}-${code}`;
}

export function getStockOfMinor(tenantId: string, itemId: string, loc?: string | null): { qty: number; valueMinor: number } {
  const sql = loc
    ? 'SELECT COALESCE(SUM(qty),0) as q, COALESCE(SUM(value),0) as v FROM moves WHERE tenant_id = ? AND item_id = ? AND loc = ?'
    : 'SELECT COALESCE(SUM(qty),0) as q, COALESCE(SUM(value),0) as v FROM moves WHERE tenant_id = ? AND item_id = ?';
  const row = (loc ? db.prepare(sql).get(tenantId, itemId, loc) : db.prepare(sql).get(tenantId, itemId)) as { q: number; v: number };
  return { qty: roundQty(row.q), valueMinor: Math.round(Number(row.v || 0)) };
}

export function getStockOf(tenantId: string, itemId: string, loc?: string | null): { qty: number; value: number } {
  const baseCurrency = getTenantCurrency(tenantId);
  const st = getStockOfMinor(tenantId, itemId, loc);
  return { qty: st.qty, value: fromMinor(st.valueMinor, baseCurrency) };
}

export function getAccountBalanceMinor(tenantId: string, accountCode: string, partyId?: string, repId?: string): number {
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
      d += Math.round(Number(l.debit || 0));
      c += Math.round(Number(l.credit || 0));
    }
  }
  return d - c;
}

export function getAccountBalance(tenantId: string, accountCode: string, partyId?: string, repId?: string): number {
  const baseCurrency = getTenantCurrency(tenantId);
  return fromMinor(getAccountBalanceMinor(tenantId, accountCode, partyId, repId), baseCurrency);
}

export interface ComputedTotalsMinor {
  docCurrency: string;
  baseCurrency: string;
  grossSubMinor: number;
  discountType: 'amount' | 'percent';
  discountValueStored: number;
  discountAmountMinor: number;
  subMinor: number;
  taxMinor: number;
  totalMinor: number;
  baseTotalMinor: number;
  paidMinor: number;
  remainingMinor: number;
  rate: number;
  mode: 'exclusive' | 'inclusive';
  exchangeRate: number;
}

export function computeTotalsMinor(input: PostDocInput, settings: TenantSettings): ComputedTotalsMinor {
  const baseCurrency = (settings.currency || 'SAR').toUpperCase();
  const docCurrency = (input.currency || baseCurrency).toUpperCase();
  const lines = input.lines || [];

  let grossSubMinor = 0;
  if (lines.length > 0) {
    grossSubMinor = lines.reduce((acc, l) => {
      const qty = Number(l.qty || 0);
      const priceMinor = toMinor(l.price || 0, docCurrency);
      const discMinor = toMinor(l.discount || 0, docCurrency);
      return acc + Math.max(0, lineTotalMinor(qty, priceMinor, 1) - discMinor);
    }, 0);
  } else if (input.kind === 'asset_disposal') {
    grossSubMinor = toMinor(input.salePrice ?? input.amount ?? 0, docCurrency);
  } else {
    grossSubMinor = toMinor(input.amount || 0, docCurrency);
  }

  const discountType: 'amount' | 'percent' = input.discountType === 'percent' ? 'percent' : 'amount';
  const rawDiscVal = Math.max(0, Number(input.discountValue ?? input.discountAmount ?? 0));
  let discountAmountMinor = 0;
  let discountValueStored = 0;
  if (grossSubMinor > 0 && rawDiscVal > 0 && ['sale', 'pos', 'purchase', 'sale_return', 'purchase_return', 'quote', 'order'].includes(input.kind)) {
    if (discountType === 'percent') {
      const pct = Math.min(100, rawDiscVal);
      discountValueStored = r2(pct);
      discountAmountMinor = percentOfMinor(grossSubMinor, pct);
    } else {
      discountAmountMinor = Math.min(toMinor(rawDiscVal, docCurrency), grossSubMinor);
      discountValueStored = discountAmountMinor;
    }
  }

  const subMinor = Math.max(0, grossSubMinor - discountAmountMinor);
  const baseRate = input.taxRate ?? settings.taxRate ?? 15;
  const extraRate = input.taxRate === undefined && settings.extraTaxEnabled ? Number(settings.extraTaxRate || 0) : 0;
  const rate = r2(baseRate + extraRate);
  const mode: 'exclusive' | 'inclusive' = input.taxMode || settings.taxMode || 'exclusive';
  const taxActive = Boolean(settings.taxEnabled) && input.taxKind !== 'zero' && input.taxKind !== 'exempt';

  let taxMinor = 0;
  let totalMinor = subMinor;
  if (
    !taxActive ||
    [
      'receipt',
      'payment',
      'transfer',
      'expense',
      'custody_reinforce',
      'custody_deliver',
      'load',
      'purchase_receipt',
      'stock_transfer',
      'isolate',
      'stocktake',
      'payroll',
      'loan',
      'depreciation',
      'asset_buy',
      'asset_disposal',
      'installment_payment',
      'shift_close',
      'opening',
      'period_close',
      'manual_journal',
    ].includes(input.kind)
  ) {
    taxMinor = 0;
    totalMinor = subMinor;
  } else if (mode === 'inclusive') {
    taxMinor = rate > 0 ? Math.max(0, subMinor - Math.round(subMinor / (1 + rate / 100))) : 0;
    totalMinor = subMinor;
  } else {
    taxMinor = percentOfMinor(subMinor, rate);
    totalMinor = subMinor + taxMinor;
  }

  let paidMinor = toMinor(input.paid ?? 0, docCurrency);
  if (['sale', 'pos', 'purchase', 'sale_return', 'purchase_return'].includes(input.kind)) {
    if (['cash', 'bank', 'card'].includes(input.payMethod || '')) paidMinor = totalMinor;
    else if (input.payMethod === 'credit') paidMinor = 0;
    else paidMinor = Math.min(Math.max(paidMinor, 0), totalMinor);
  }

  const exchangeRate = Number(input.exchangeRate || 1);
  const baseTotalMinor = convertMinorForeignToBase(totalMinor, exchangeRate, docCurrency, baseCurrency);

  return {
    docCurrency,
    baseCurrency,
    grossSubMinor,
    discountType,
    discountValueStored,
    discountAmountMinor,
    subMinor,
    taxMinor,
    totalMinor,
    baseTotalMinor,
    paidMinor,
    remainingMinor: totalMinor - paidMinor,
    rate,
    mode,
    exchangeRate,
  };
}

export function computeTotals(input: PostDocInput, settings: TenantSettings) {
  const m = computeTotalsMinor(input, settings);
  return {
    grossSub: fromMinor(m.grossSubMinor, m.docCurrency),
    discountType: m.discountType,
    discountValue: m.discountType === 'percent' ? m.discountValueStored : fromMinor(m.discountValueStored, m.docCurrency),
    discountAmount: fromMinor(m.discountAmountMinor, m.docCurrency),
    sub: fromMinor(m.subMinor, m.docCurrency),
    tax: fromMinor(m.taxMinor, m.docCurrency),
    total: fromMinor(m.totalMinor, m.docCurrency),
    baseTotal: fromMinor(m.baseTotalMinor, m.baseCurrency),
    paid: fromMinor(m.paidMinor, m.docCurrency),
    remaining: fromMinor(m.remainingMinor, m.docCurrency),
    rate: m.rate,
    mode: m.mode,
    exchangeRate: m.exchangeRate,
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
    const amt = Number(input.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw new Error('المبلغ يجب أن يكون أكبر من صفر.');
    }
    if (input.kind === 'payroll' && input.deduct !== undefined && input.deduct !== null) {
      const deduct = Number(input.deduct);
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
          if (discNum > qty * priceNum + 0.001) {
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
    const whId = raw.startsWith('wh:') ? raw.slice(3) : raw;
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

function ensureGrirAccount(tenantId: string): string {
  const id = accId(tenantId, '2050');
  db.prepare(
    "INSERT OR IGNORE INTO accounts (id, tenant_id, code, name_ar, name_en, type) VALUES (?, ?, '2050', 'بضاعة مستلمة غير مفوترة', 'Goods Received Not Invoiced', 'liability')",
  ).run(id, tenantId);
  return id;
}

function recomputeItemWeightedAvgCostMinor(
  tenantId: string,
  itemId: string,
  fallbackCostMinor?: number,
): void {
  const item = db.prepare('SELECT id, cost, is_service FROM items WHERE id = ? AND tenant_id = ?').get(itemId, tenantId) as
    | { id: string; cost: number; is_service: number }
    | undefined;
  if (!item || item.is_service) return;
  const st = getStockOfMinor(tenantId, itemId, null);
  let nextCostMinor = Math.round(Number(item.cost || 0));
  if (st.qty > 0 && st.valueMinor >= 0) {
    nextCostMinor = Math.max(0, Math.round(st.valueMinor / st.qty));
  } else if (fallbackCostMinor !== undefined) {
    nextCostMinor = Math.max(0, Math.round(fallbackCostMinor));
  } else {
    const latestMove = db
      .prepare(
        `SELECT m.cost FROM moves m
         INNER JOIN docs d ON d.id = m.doc_id
         WHERE m.tenant_id = ? AND m.item_id = ? AND m.type IN ('purchase', 'purchase_receipt', 'opening_stock') AND m.qty > 0 AND d.status = 'posted'
         ORDER BY m.created_at DESC LIMIT 1`,
      )
      .get(tenantId, itemId) as { cost: number } | undefined;
    if (latestMove) {
      nextCostMinor = Math.max(0, Math.round(Number(latestMove.cost || 0)));
    }
  }
  db.prepare('UPDATE items SET cost = ? WHERE id = ? AND tenant_id = ?').run(nextCostMinor, itemId, tenantId);
}

function addStockMoveMinor(
  tenantId: string,
  itemId: string,
  loc: string,
  qtyBase: number,
  unitCostMinor: number,
  docId: string,
  type: string,
  date: string,
  overrideValueMinor?: number,
  autoUpdateCost = true,
): void {
  const cleanQty = roundQty(qtyBase);
  const cleanUnitCostMinor = Math.max(0, Math.round(unitCostMinor));
  const valueMinor = Math.round(overrideValueMinor !== undefined ? overrideValueMinor : cleanQty * cleanUnitCostMinor);
  db.prepare(
    'INSERT INTO moves (id, tenant_id, item_id, loc, qty, cost, value, doc_id, type, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(uid(), tenantId, itemId, loc, cleanQty, cleanUnitCostMinor, valueMinor, docId, type, date, nowIso());

  // Weighted average cost on main warehouse inward (purchase, opening_stock) and outward purchase_return
  if (
    autoUpdateCost &&
    loc.startsWith('wh:') &&
    ((cleanQty > 0 && (type === 'purchase' || type === 'purchase_receipt' || type === 'opening_stock')) || (cleanQty < 0 && type === 'purchase_return'))
  ) {
    recomputeItemWeightedAvgCostMinor(tenantId, itemId, cleanQty > 0 ? cleanUnitCostMinor : undefined);
  }

  // Low stock notification check (respects warnLowStock and avoids repeating alerts while item remains below threshold)
  const settingsForMove = getTenantSettings(tenantId);
  if (settingsForMove.warnLowStock !== false && cleanQty < 0) {
    const it2 = db.prepare('SELECT name, min_stock, is_service FROM items WHERE id = ? AND tenant_id = ?').get(itemId, tenantId) as
      | { name: string; min_stock: number; is_service: number }
      | undefined;
    if (it2 && !it2.is_service) {
      const stAll = getStockOfMinor(tenantId, itemId, null);
      if (stAll.qty <= it2.min_stock) {
        const unreadExists = db
          .prepare("SELECT id FROM notifications WHERE tenant_id = ? AND kind = 'stock' AND read = 0 AND text LIKE ? LIMIT 1")
          .get(tenantId, `%"${it2.name}"%`);
        if (!unreadExists) {
          const qtyBefore = roundQty(stAll.qty - cleanQty);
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
      debit: Math.round(Number(l.debit || 0)),
      credit: Math.round(Number(l.credit || 0)),
      partyId: l.partyId || null,
      repId: l.repId || null,
    }))
    .filter((l) => l.debit > 0 || l.credit > 0);

  const debitSum = clean.reduce((s, l) => s + l.debit, 0);
  const creditSum = clean.reduce((s, l) => s + l.credit, 0);
  if (debitSum !== creditSum) {
    throw new Error(`قيد غير متوازن بأصغر وحدة: مدين (${debitSum}) ≠ دائن (${creditSum})`);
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
  purchase_receipt: 'GRN',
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

    const baseCurr = (settings.currency || 'SAR').toUpperCase();
    const origCurr = (origDoc.currency || baseCurr).toUpperCase();
    const origLines = hydrateDocLines(origDoc.lines_json || '[]', origCurr, baseCurr) as unknown as DocLine[];
    const origGrossSubMinor = origLines.reduce(
      (s, ol) => s + Math.max(0, lineTotalMinor(Number(ol.qty || 0), toMinor(ol.price || 0, origCurr), 1) - toMinor(ol.discount || 0, origCurr)),
      0,
    );
    const origSubMinor = Math.round(Number(origDoc.sub_total ?? origGrossSubMinor));
    const origInvDiscRatio = origGrossSubMinor > 0 ? origSubMinor / origGrossSubMinor : 1;

    const origItemStats = new Map<string, { qtyBase: number; effectiveTotalMinor: number }>();
    for (const ol of origLines) {
      const f = Number(ol.unitFactor || 1);
      const qBase = roundQty(Number(ol.qty || 0) * f);
      const netLineMinor = Math.max(0, lineTotalMinor(Number(ol.qty || 0), toMinor(ol.price || 0, origCurr), 1) - toMinor(ol.discount || 0, origCurr));
      const effTotalMinor = netLineMinor * origInvDiscRatio;
      const cur = origItemStats.get(ol.itemId) || { qtyBase: 0, effectiveTotalMinor: 0 };
      cur.qtyBase = roundQty(cur.qtyBase + qBase);
      cur.effectiveTotalMinor += effTotalMinor;
      origItemStats.set(ol.itemId, cur);
    }

    const origMoves = db
      .prepare('SELECT item_id, loc, qty, value FROM moves WHERE tenant_id = ? AND doc_id = ?')
      .all(tenantId, origDoc.id) as Array<{ item_id: string; loc: string; qty: number; value: number }>;
    const origMoveCostStats = new Map<string, { qty: number; valMinor: number; defaultLoc?: string }>();
    for (const m of origMoves) {
      const absQty = isSaleRet ? -Number(m.qty || 0) : Number(m.qty || 0);
      const absValMinor = isSaleRet ? -Math.round(Number(m.value || 0)) : Math.round(Number(m.value || 0));
      if (absQty <= 0) continue;
      const cur = origMoveCostStats.get(m.item_id) || { qty: 0, valMinor: 0, defaultLoc: m.loc };
      cur.qty = roundQty(cur.qty + absQty);
      cur.valMinor += absValMinor;
      if (!cur.defaultLoc && m.loc) cur.defaultLoc = m.loc;
      origMoveCostStats.set(m.item_id, cur);
    }

    const prevReturns = db
      .prepare("SELECT lines_json FROM docs WHERE tenant_id = ? AND kind = ? AND orig_doc_id = ? AND status = 'posted'")
      .all(tenantId, input.kind, origDoc.id) as Array<{ lines_json: string }>;
    const prevReturnedByItem = new Map<string, number>();
    for (const pr of prevReturns) {
      const pLines = hydrateDocLines(pr.lines_json || '[]', origCurr, baseCurr) as unknown as DocLine[];
      for (const pl of pLines) {
        const prevQ = roundQty(Number(pl.qty || 0) * Number(pl.unitFactor || 1));
        prevReturnedByItem.set(pl.itemId, roundQty((prevReturnedByItem.get(pl.itemId) || 0) + prevQ));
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

      const qtyBase = roundQty(qty * factor);
      const alreadyPrev = prevReturnedByItem.get(l.itemId) || 0;
      const alreadyThisDoc = requestedByItem.get(l.itemId) || 0;
      if (alreadyPrev + alreadyThisDoc + qtyBase > origStats.qtyBase + 0.0001) {
        const remainingReturnable = roundQty(Math.max(0, origStats.qtyBase - alreadyPrev - alreadyThisDoc));
        throw new Error(
          `الكمية المرتجعة للصنف "${item.name}" (${qtyBase}) تتجاوز المتبقي القابل للإرجاع من الفاتورة الأصلية (${remainingReturnable}).`,
        );
      }
      requestedByItem.set(l.itemId, roundQty(alreadyThisDoc + qtyBase));

      const unitPriceMinorPerBase = origStats.qtyBase > 0 ? origStats.effectiveTotalMinor / origStats.qtyBase : 0;
      const enforcedPrice = fromMinor(Math.round(unitPriceMinorPerBase * factor), origCurr);
      const moveStats = origMoveCostStats.get(l.itemId);
      const enforcedUnitCostMinor =
        moveStats && moveStats.qty > 0 ? Math.max(0, Math.round(moveStats.valMinor / moveStats.qty)) : Math.round(Number(item.cost || 0));
      const enforcedUnitCost = fromMinor(enforcedUnitCostMinor, baseCurr);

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
      currency: origCurr,
      exchangeRate: origDoc.exchange_rate || 1,
      taxMode: origDoc.tax_mode || 'exclusive',
      taxRate: origDoc.tax_rate ?? settings.taxRate ?? 15,
      taxKind: origDoc.tax_kind || 'standard',
      discountType: 'amount',
      discountValue: 0,
      discountAmount: 0,
    };
  }

  if (['sale', 'pos'].includes(input.kind) && input.origDocId) {
    const origQuote = db
      .prepare('SELECT id, code, kind, status, party_id FROM docs WHERE id = ? AND tenant_id = ?')
      .get(input.origDocId, tenantId) as
      | { id: string; code: string; kind: string; status: string; party_id: string | null }
      | undefined;
    if (!origQuote || origQuote.kind !== 'quote') {
      throw new Error('عرض السعر المرجعي غير موجود أو لا يتبع للمنشأة.');
    }
    if (origQuote.status !== 'posted') {
      throw new Error(`عرض السعر (${origQuote.code}) ملغى أو غير مرحّل — لا يمكن تحويله إلى فاتورة.`);
    }
  }

  const baseCurrency = (settings.currency || 'SAR').toUpperCase();
  const currency = (effectiveInput.currency || baseCurrency).toUpperCase();
  const rateRow = db.prepare('SELECT rate_to_base FROM exchange_rates WHERE tenant_id = ? AND currency = ?').get(tenantId, currency) as
    | { rate_to_base: number }
    | undefined;
  const exchangeRate = effectiveInput.exchangeRate || rateRow?.rate_to_base || 1;
  const T = computeTotalsMinor({ ...effectiveInput, currency, exchangeRate }, settings);

  // Convert doc-currency minor units to tenant base-currency minor units for GL posting
  const toBaseMinor = (minorVal: number) => convertMinorForeignToBase(minorVal, T.exchangeRate, currency, baseCurrency);
  const effectiveWarehouseId = input.warehouseId || defaultWh;

  // Quotes and Purchase Orders are non-financial
  if (input.kind === 'quote' || input.kind === 'order') {
    const expDate = input.expiresAt || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(Date.now() + 14 * 86400000));
    const storedLines = dehydrateDocLines(input.lines || [], currency, baseCurrency);
    db.prepare(
      `INSERT OR REPLACE INTO docs (id, tenant_id, kind, code, date, due_date, party_id, rep_id, branch_id, warehouse_id, cost_center_id, pay_method, currency, exchange_rate, tax_mode, tax_rate, tax_kind, sub_total, tax_amount, total, base_total, paid, remaining, memo, lines_json, status, order_status, quote_status, expires_at, created_by, created_at, posted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'posted', ?, ?, ?, ?, ?, ?)`,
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
      effectiveWarehouseId,
      input.costCenterId || null,
      input.payMethod || 'credit',
      currency,
      T.exchangeRate,
      T.mode,
      T.rate,
      input.taxKind || 'standard',
      T.subMinor,
      T.taxMinor,
      T.totalMinor,
      T.baseTotalMinor,
      T.totalMinor,
      input.memo || '',
      JSON.stringify(storedLines),
      input.kind === 'order' ? input.orderStatus || 'pending' : null,
      input.kind === 'quote' ? input.quoteStatus || 'open' : null,
      expDate,
      user.id,
      nowIso(),
      nowIso(),
    );
    const savedRaw = db.prepare('SELECT * FROM docs WHERE id = ?').get(docId) as Record<string, unknown>;
    const saved = hydrateDocRow(savedRaw, baseCurrency);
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
  let cogsBaseMinor = 0;
  let linkedInvoiceUpdate: { id: string; paid: number; remaining: number } | null = null;

  if (input.kind === 'sale' || input.kind === 'pos') {
    if (settings.autoFillPaidAmount === false && ['cash', 'bank', 'card'].includes(input.payMethod || '') && T.totalMinor > 0) {
      const rawPaid = (input as { paid?: unknown }).paid;
      if (rawPaid === undefined || rawPaid === null || String(rawPaid).trim() === '') {
        throw new Error('إعداد الملء التلقائي للمبلغ المدفوع معطل — أدخل المبلغ المدفوع قبل ترحيل الفاتورة النقدية أو البنكية.');
      }
      const paidVal = Number(rawPaid);
      const paidValMinor = toMinor(paidVal, currency);
      if (!Number.isFinite(paidVal) || paidValMinor <= 0) {
        throw new Error('المبلغ المدفوع للفاتورة النقدية أو البنكية يجب أن يكون أكبر من صفر ولا يُحوّل إلى آجل تلقائياً.');
      }
      if (paidValMinor < T.totalMinor) {
        throw new Error(`المبلغ المدفوع (${fromMinor(paidValMinor, currency)}) أقل من إجمالي الفاتورة النقدية (${fromMinor(T.totalMinor, currency)}) — عدّل المبلغ أو اختر سداداً جزئياً/آجلاً.`);
      }
    }
    const maxDiscPct = settings.maxDiscountPct !== undefined ? Number(settings.maxDiscountPct) : 100;
    if (maxDiscPct < 100) {
      const rawDiscVal = Math.max(0, Number(input.discountValue ?? input.discountAmount ?? 0));
      if (T.discountType === 'percent' && rawDiscVal > maxDiscPct + 0.01) {
        throw new Error(`الخصم على الفاتورة يتجاوز الحد الأقصى المسموح به (${maxDiscPct}%).`);
      }
      let grossBeforeLineDiscMinor = 0;
      let totalLineDiscMinor = 0;
      for (const l of input.lines || []) {
        const grossLineMinor = lineTotalMinor(Number(l.qty || 0), toMinor(l.price || 0, currency), 1);
        const discMinor = toMinor(l.discount || 0, currency);
        grossBeforeLineDiscMinor += grossLineMinor;
        totalLineDiscMinor += discMinor;
        if (discMinor > 0 && grossLineMinor <= 0) {
          throw new Error(`لا يمكن منح خصم على بند قيمته صفر (الحد الأقصى للخصم ${maxDiscPct}%).`);
        }
        if (grossLineMinor > 0 && (discMinor / grossLineMinor) * 100 > maxDiscPct + 0.01) {
          throw new Error(`الخصم على البند يتجاوز الحد الأقصى المسموح به (${maxDiscPct}%).`);
        }
      }
      const totalAllDiscMinor = totalLineDiscMinor + T.discountAmountMinor;
      if (totalAllDiscMinor > 0 && grossBeforeLineDiscMinor <= 0) {
        throw new Error('لا يمكن منح خصم على فاتورة قيمتها صفر.');
      }
      if (grossBeforeLineDiscMinor > 0 && (totalAllDiscMinor / grossBeforeLineDiscMinor) * 100 > maxDiscPct + 0.01) {
        throw new Error(`إجمالي الخصم على البنود والفاتورة يتجاوز الحد الأقصى المسموح به (${maxDiscPct}%).`);
      }
    }

    // Credit limit validation and mandatory party check when selling on credit/partial
    if (T.remainingMinor > 0) {
      if (!input.partyId) {
        throw new Error('البيع الآجل أو الجزئي يتطلب تحديد العميل لربط الذمم المدينة.');
      }
      const cust = db.prepare('SELECT credit_limit, name FROM parties WHERE id = ? AND tenant_id = ?').get(input.partyId, tenantId) as
        | { credit_limit: number; name: string }
        | undefined;
      if (!cust) throw new Error('العميل غير موجود.');
      const creditLimitMinor = Math.round(Number(cust.credit_limit || 0));
      if (creditLimitMinor > 0) {
        const currentDebtMinor = getAccountBalanceMinor(tenantId, '1100', input.partyId);
        const nextDebtMinor = currentDebtMinor + toBaseMinor(T.remainingMinor);
        if (nextDebtMinor > creditLimitMinor) {
          const limitMajor = fromMinor(creditLimitMinor, baseCurrency);
          const nextMajor = fromMinor(nextDebtMinor, baseCurrency);
          if (settings.creditLimitMode === 'warn') {
            db.prepare('INSERT INTO notifications (id, tenant_id, kind, text, screen, read, at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
              uid(),
              tenantId,
              'credit',
              `تنبيه ائتمان: تجاوز العميل "${cust.name}" الحد (${limitMajor}) ليصل إلى ${nextMajor}`,
              'ORV-028',
              nowIso(),
            );
          } else {
            throw new Error(`تجاوز حد الائتمان للعميل "${cust.name}" (الحد ${limitMajor}، الرصيد بعد الفاتورة ${nextMajor})`);
          }
        }
      }
    }

    const salesAccId = resolveTenantAccount(tenantId, settings.defaultSalesAccountCode)?.id || accId(tenantId, '4000');
    const paidBaseMinor = toBaseMinor(T.paidMinor);
    const remBaseMinor = T.remainingMinor > 0 ? T.baseTotalMinor - paidBaseMinor : 0;
    const taxBaseMinor = toBaseMinor(T.taxMinor);
    const revBaseMinor = T.baseTotalMinor - taxBaseMinor;
    if (paidBaseMinor > 0) jLines.push({ acc: cashTarget, debit: paidBaseMinor, repId: input.repId || null });
    if (remBaseMinor > 0) jLines.push({ acc: accId(tenantId, '1100'), debit: remBaseMinor, partyId: input.partyId || null });
    jLines.push({ acc: salesAccId, credit: revBaseMinor });
    if (taxBaseMinor > 0) jLines.push({ acc: accId(tenantId, '2100'), credit: taxBaseMinor });

    for (const l of input.lines || []) {
      const item = db.prepare('SELECT * FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; name: string; cost: number; unit_factor: number; is_service: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود');
      const qty = Number(l.qty || 0);
      const factor = Number(l.unitFactor || 1);
      if (!Number.isFinite(qty) || qty <= 0) throw new Error(`كمية الصنف "${item.name}" يجب أن تكون أكبر من صفر.`);
      if (!Number.isFinite(factor) || factor <= 0) throw new Error(`معامل الوحدة للصنف "${item.name}" غير صالح.`);
      const itemCostMinor = Math.round(Number(item.cost || 0));
      if (settings.preventBelowCost && !item.is_service && itemCostMinor > 0) {
        const unitCostBaseMinor = Math.round(itemCostMinor * factor);
        const lineGrossMinor = lineTotalMinor(qty, toMinor(l.price || 0, currency), 1);
        const lineAfterDiscMinor = Math.max(0, lineGrossMinor - toMinor(l.discount || 0, currency));
        const afterInvDiscMinor =
          T.grossSubMinor > 0 && T.discountAmountMinor > 0
            ? Math.round((lineAfterDiscMinor * T.subMinor) / T.grossSubMinor)
            : lineAfterDiscMinor;
        const taxActiveOnDoc = settings.taxEnabled && input.taxKind !== 'zero' && input.taxKind !== 'exempt';
        const netExTaxMinor =
          T.mode === 'inclusive' && T.rate > 0 && taxActiveOnDoc ? Math.round(afterInvDiscMinor / (1 + T.rate / 100)) : afterInvDiscMinor;
        const netExTaxBaseMinor = toBaseMinor(netExTaxMinor);
        const effectiveUnitPriceBaseMinor = qty > 0 ? netExTaxBaseMinor / qty : 0;
        if (effectiveUnitPriceBaseMinor + 0.5 < unitCostBaseMinor) {
          throw new Error(
            `لا يُسمح بالبيع بأقل من سعر التكلفة للصنف "${item.name}" (التكلفة: ${fromMinor(unitCostBaseMinor, baseCurrency)}، الصافي: ${fromMinor(Math.round(effectiveUnitPriceBaseMinor), baseCurrency)}).`,
          );
        }
      }
      if (item.is_service) continue; // Service items skip stock moves and COGS

      const qtyBase = roundQty(qty * factor);
      const loc = input.repId ? `cust:${input.repId}` : l.loc || `wh:${defaultWh}`;
      const st = getStockOfMinor(tenantId, item.id, loc);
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
      const lineCogsMinor = Math.round(qtyBase * itemCostMinor);
      cogsBaseMinor += lineCogsMinor;
      addStockMoveMinor(tenantId, item.id, loc, -qtyBase, itemCostMinor, docId, input.kind, docDate, -lineCogsMinor);
    }

    if (cogsBaseMinor > 0) {
      jLines.push({ acc: accId(tenantId, '5000'), debit: cogsBaseMinor });
      jLines.push({ acc: accId(tenantId, input.repId ? '1260' : '1200'), credit: cogsBaseMinor, repId: input.repId || null });
    }
  } else if (input.kind === 'purchase_receipt') {
    if (!input.origDocId) {
      throw new Error('استلام البضاعة بدون فاتورة مورد يتطلب ربطه بطلب شراء.');
    }
    const origDoc = db
      .prepare('SELECT id, code, kind, status, order_status, party_id FROM docs WHERE id = ? AND tenant_id = ?')
      .get(input.origDocId, tenantId) as
      | { id: string; code: string; kind: string; status: string; order_status: string | null; party_id: string | null }
      | undefined;
    if (!origDoc) {
      throw new Error('طلب الشراء المحدد غير موجود أو لا يتبع للمنشأة.');
    }
    if (origDoc.kind !== 'order') {
      throw new Error('إذن الاستلام المخزني يرتبط بطلب شراء فقط.');
    }
    if (origDoc.status !== 'posted') {
      throw new Error('لا يمكن استلام طلب شراء ملغى أو غير مرحّل.');
    }
    if (origDoc.order_status === 'received' || origDoc.order_status === 'invoiced') {
      throw new Error('تم استلام طلب الشراء هذا مسبقاً — يمنع تكرار إضافة الكمية للمخزون.');
    }
    const existingReceipt = db
      .prepare("SELECT id, code FROM docs WHERE tenant_id = ? AND orig_doc_id = ? AND kind IN ('purchase_receipt', 'purchase') AND status = 'posted' LIMIT 1")
      .get(tenantId, origDoc.id) as { id: string; code: string } | undefined;
    if (existingReceipt) {
      throw new Error(`تم استلام أو فوترة هذا الطلب مسبقاً (${existingReceipt.code}) — يمنع تكرار إضافة الكمية للمخزون.`);
    }
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw new Error('أضف صنفاً واحداً على الأقل للاستلام.');
    }
    const grirAccId = ensureGrirAccount(tenantId);
    const invAccId = resolveTenantAccount(tenantId, settings.defaultPurchaseAccountCode)?.id || accId(tenantId, '1200');
    const netBaseMinor = T.baseTotalMinor;
    const lineValuesMinor: number[] = (input.lines || []).map((l) => {
      const qty = Number(l.qty || 0);
      const factor = Number(l.unitFactor || 1);
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('الكمية يجب أن تكون أكبر من صفر.');
      if (!Number.isFinite(factor) || factor <= 0) throw new Error('معامل الوحدة غير صالح.');
      const rawLineMinor = Math.max(0, lineTotalMinor(qty, toMinor(l.price || 0, currency), 1) - toMinor(l.discount || 0, currency));
      return toBaseMinor(rawLineMinor);
    });
    const rawLineSumMinor = lineValuesMinor.reduce((s, v) => s + v, 0);
    const allocatedLineValues = allocateMinorProportionally(netBaseMinor, lineValuesMinor);
    const autoCost = settings.autoUpdateCostOnPurchase !== false;

    if (netBaseMinor > 0) {
      jLines.push({ acc: invAccId, debit: netBaseMinor });
      jLines.push({ acc: grirAccId, credit: netBaseMinor, partyId: input.partyId || origDoc.party_id || null });
    }

    (input.lines || []).forEach((l, idx) => {
      const item = db.prepare('SELECT id, is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; is_service: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود');
      if (item.is_service) return;
      const factor = Number(l.unitFactor || 1);
      const qtyBase = roundQty(Number(l.qty || 0) * factor);
      const moveValMinor =
        rawLineSumMinor > 0 ? allocatedLineValues[idx] : Math.round(qtyBase * toBaseMinor(toMinor(l.price || 0, currency)));
      const unitCostBaseMinor = qtyBase > 0 ? Math.round(moveValMinor / qtyBase) : 0;
      addStockMoveMinor(tenantId, l.itemId, l.loc || `wh:${defaultWh}`, qtyBase, unitCostBaseMinor, docId, 'purchase_receipt', docDate, moveValMinor, autoCost);
    });
  } else if (input.kind === 'purchase') {
    let linkedReceiptDoc: { id: string; code: string; base_total: number } | undefined;
    if (input.origDocId) {
      const origDoc = db
        .prepare('SELECT id, kind, status, order_status FROM docs WHERE id = ? AND tenant_id = ?')
        .get(input.origDocId, tenantId) as
        | { id: string; kind: string; status: string; order_status: string | null }
        | undefined;
      if (!origDoc) {
        throw new Error('المستند الأصلي المحدد غير موجود أو لا يتبع للمنشأة.');
      }
      if (origDoc.kind === 'purchase') {
        throw new Error('فاتورة الشراء أضافت الكمية للمخزون مسبقاً — لا يجوز تكرار إضافتها؛ استخدم تأكيد الاستلام التوثيقي.');
      }
      if (origDoc.kind === 'order') {
        if (origDoc.status === 'void') {
          throw new Error('لا يمكن فوترة أو استلام طلب شراء ملغى.');
        }
        const alreadyPostedPurchase = db
          .prepare("SELECT id, code FROM docs WHERE tenant_id = ? AND orig_doc_id = ? AND kind = 'purchase' AND status = 'posted'")
          .get(tenantId, origDoc.id) as { id: string; code: string } | undefined;
        if (alreadyPostedPurchase) {
          throw new Error(`تم فوترة طلب الشراء هذا مسبقاً (${alreadyPostedPurchase.code}) — يمنع فوترة نفس الطلب مرتين.`);
        }
        linkedReceiptDoc = db
          .prepare("SELECT id, code, base_total FROM docs WHERE tenant_id = ? AND orig_doc_id = ? AND kind = 'purchase_receipt' AND status = 'posted' LIMIT 1")
          .get(tenantId, origDoc.id) as { id: string; code: string; base_total: number } | undefined;
        if (!linkedReceiptDoc && (origDoc.order_status === 'received' || origDoc.order_status === 'invoiced')) {
          throw new Error('تم استلام وفوترة طلب الشراء هذا مسبقاً — يمنع تكرار إضافة الكمية للمخزون أو الدين.');
        }
      }
    }
    if (settings.autoFillPaidAmount === false && ['cash', 'bank', 'card'].includes(input.payMethod || '') && T.totalMinor > 0) {
      const rawPaid = (input as { paid?: unknown }).paid;
      if (rawPaid === undefined || rawPaid === null || String(rawPaid).trim() === '') {
        throw new Error('إعداد الملء التلقائي للمبلغ المدفوع معطل — أدخل المبلغ المدفوع قبل ترحيل فاتورة الشراء النقدية أو البنكية.');
      }
      const paidVal = Number(rawPaid);
      const paidValMinor = toMinor(paidVal, currency);
      if (!Number.isFinite(paidVal) || paidValMinor <= 0 || paidValMinor < T.totalMinor) {
        throw new Error('المبلغ المدفوع لفاتورة الشراء النقدية أو البنكية غير مكتمل ولا يُحوّل إلى آجل تلقائياً.');
      }
    }
    if (T.remainingMinor > 0 && !input.partyId) {
      throw new Error('الشراء الآجل أو الجزئي يتطلب تحديد المورد لربط الذمم الدائنة.');
    }
    const purchaseAccId = resolveTenantAccount(tenantId, settings.defaultPurchaseAccountCode)?.id || accId(tenantId, '1200');
    const paidBaseMinor = toBaseMinor(T.paidMinor);
    const remBaseMinor = T.remainingMinor > 0 ? T.baseTotalMinor - paidBaseMinor : 0;
    const taxBaseMinor = toBaseMinor(T.taxMinor);
    const netBaseMinor = T.baseTotalMinor - taxBaseMinor;
    if (paidBaseMinor > 0) jLines.push({ acc: cashAcc, credit: paidBaseMinor });
    if (remBaseMinor > 0) jLines.push({ acc: accId(tenantId, '2000'), credit: remBaseMinor, partyId: input.partyId || null });
    if (taxBaseMinor > 0) jLines.push({ acc: accId(tenantId, '1150'), debit: taxBaseMinor });

    if (linkedReceiptDoc) {
      // Invoice arriving AFTER goods receipt: clear GR/IR (2050) -> AP (2000), NEVER re-add stock!
      const grirAccId = ensureGrirAccount(tenantId);
      const grirBaseMinor = Math.round(Number(linkedReceiptDoc.base_total || 0));
      if (grirBaseMinor > 0) {
        jLines.push({ acc: grirAccId, debit: grirBaseMinor, partyId: input.partyId || null });
      }
      const varianceMinor = netBaseMinor - grirBaseMinor;
      if (varianceMinor > 0) {
        jLines.push({ acc: purchaseAccId, debit: varianceMinor });
      } else if (varianceMinor < 0) {
        jLines.push({ acc: purchaseAccId, credit: -varianceMinor });
      }
    } else {
      jLines.push({ acc: purchaseAccId, debit: netBaseMinor });

      const lineValuesMinor: number[] = (input.lines || []).map((l) => {
        const qty = Number(l.qty || 0);
        const factor = Number(l.unitFactor || 1);
        if (!Number.isFinite(qty) || qty <= 0) throw new Error('الكمية يجب أن تكون أكبر من صفر.');
        if (!Number.isFinite(factor) || factor <= 0) throw new Error('معامل الوحدة غير صالح.');
        const rawLineMinor = Math.max(0, lineTotalMinor(qty, toMinor(l.price || 0, currency), 1) - toMinor(l.discount || 0, currency));
        const exTaxLineMinor =
          T.mode === 'inclusive' && T.rate > 0 && settings.taxEnabled && input.taxKind !== 'zero' && input.taxKind !== 'exempt'
            ? Math.round(rawLineMinor / (1 + T.rate / 100))
            : rawLineMinor;
        return toBaseMinor(exTaxLineMinor);
      });
      const rawLineSumMinor = lineValuesMinor.reduce((s, v) => s + v, 0);
      // Proportionally distribute netBaseMinor across lines without rounding drift
      const allocatedLineValues = allocateMinorProportionally(netBaseMinor, lineValuesMinor);
      const autoCost = settings.autoUpdateCostOnPurchase !== false;

      (input.lines || []).forEach((l, idx) => {
        const item = db.prepare('SELECT id, is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
          | { id: string; is_service: number }
          | undefined;
        if (!item) throw new Error('الصنف غير موجود');
        if (item.is_service) return;
        const factor = Number(l.unitFactor || 1);
        const qtyBase = roundQty(Number(l.qty || 0) * factor);
        const moveValMinor =
          rawLineSumMinor > 0 ? allocatedLineValues[idx] : Math.round(qtyBase * toBaseMinor(toMinor(l.price || 0, currency)));
        const unitCostBaseMinor = qtyBase > 0 ? Math.round(moveValMinor / qtyBase) : 0;
        addStockMoveMinor(tenantId, l.itemId, l.loc || `wh:${defaultWh}`, qtyBase, unitCostBaseMinor, docId, 'purchase', docDate, moveValMinor, autoCost);
      });
    }
  } else if (input.kind === 'load') {
    if (!input.repId) throw new Error('يجب تحديد المندوب لتحميل البضاعة.');
    for (const l of input.lines || []) {
      const item = db.prepare('SELECT id, name, cost FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; name: string; cost: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود');
      const factor = Number(l.unitFactor || 1);
      if (!Number.isFinite(factor) || factor <= 0) throw new Error('معامل الوحدة غير صالح.');
      const qtyBase = roundQty((l.qty || 0) * factor);
      const unitCostMinor = l.cost !== undefined && l.cost !== null ? toMinor(l.cost, baseCurrency) : Math.round(Number(item.cost || 0));
      const fromLoc = l.loc || `wh:${defaultWh}`;
      const st = getStockOfMinor(tenantId, item.id, fromLoc);
      if (st.qty < qtyBase) throw new Error(`المخزون غير كافٍ للتحميل: "${item.name}" (المتاح: ${st.qty})`);
      const valMinor = Math.round(qtyBase * unitCostMinor);
      addStockMoveMinor(tenantId, item.id, fromLoc, -qtyBase, unitCostMinor, docId, 'load_out', docDate, -valMinor);
      addStockMoveMinor(tenantId, item.id, `cust:${input.repId}`, qtyBase, unitCostMinor, docId, 'load_in', docDate, valMinor);
      jLines.push({ acc: accId(tenantId, '1260'), debit: valMinor, repId: input.repId });
      jLines.push({ acc: accId(tenantId, '1200'), credit: valMinor });
    }
  } else if (input.kind === 'receipt') {
    const amtMinor = input.amount !== undefined && input.amount !== null ? toMinor(input.amount, currency) : T.totalMinor;
    const amtBaseMinor = toBaseMinor(amtMinor);
    if (amtMinor <= 0) throw new Error('المبلغ يجب أن يكون أكبر من صفر.');
    if (input.accountId && !resolveTenantAccount(tenantId, input.accountId)) {
      throw new Error('حساب الصندوق أو البنك المحدد غير صالح.');
    }
    if (input.partyId) {
      if (!settings.allowAdvanceCredit) {
        const owedMinor = getAccountBalanceMinor(tenantId, '1100', input.partyId);
        if (amtBaseMinor > owedMinor) {
          throw new Error(
            `المبلغ المقبوض (${fromMinor(amtBaseMinor, baseCurrency)}) يتجاوز المديونية المستحقة على العميل (${fromMinor(owedMinor, baseCurrency)}).`,
          );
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
        const linkedCurr = (linked.currency || baseCurrency).toUpperCase();
        const appliedAmtMinor =
          currency === linkedCurr ? amtMinor : convertMinorBaseToForeign(amtBaseMinor, linked.exchange_rate || 1, linkedCurr, baseCurrency);
        const linkedRemMinor = Math.round(Number(linked.remaining || 0));
        if (appliedAmtMinor > linkedRemMinor) {
          throw new Error(
            `المبلغ (${fromMinor(appliedAmtMinor, linkedCurr)}) يتجاوز المتبقي على الفاتورة ${linked.code} (${fromMinor(linkedRemMinor, linkedCurr)}).`,
          );
        }
        linkedInvoiceUpdate = {
          id: linked.id,
          paid: Math.min(Math.round(Number(linked.total || 0)), Math.round(Number(linked.paid || 0)) + appliedAmtMinor),
          remaining: Math.max(0, linkedRemMinor - appliedAmtMinor),
        };
      }
      jLines.push({ acc: cashTarget, debit: amtBaseMinor, repId: input.repId || null });
      jLines.push({ acc: accId(tenantId, '1100'), credit: amtBaseMinor, partyId: input.partyId });
    } else {
      const counterAcc = resolveTenantAccount(tenantId, input.toAccountId);
      if (!counterAcc || ['1100', '2000'].includes(counterAcc.code)) {
        throw new Error('سند القبض بدون تحديد عميل يتطلب اختيار حساب مقابل من دليل الحسابات (غير ذمم 1100/2000).');
      }
      jLines.push({ acc: cashTarget, debit: amtBaseMinor, repId: input.repId || null });
      jLines.push({ acc: counterAcc.id, credit: amtBaseMinor, repId: input.repId || null });
    }
  } else if (input.kind === 'payment') {
    const amtMinor = input.amount !== undefined && input.amount !== null ? toMinor(input.amount, currency) : T.totalMinor;
    const amtBaseMinor = toBaseMinor(amtMinor);
    if (amtMinor <= 0) throw new Error('المبلغ يجب أن يكون أكبر من صفر.');
    if (input.accountId && !resolveTenantAccount(tenantId, input.accountId)) {
      throw new Error('حساب الصندوق أو البنك المحدد غير صالح.');
    }
    if (input.partyId) {
      const owedMinor = -getAccountBalanceMinor(tenantId, '2000', input.partyId);
      if (amtBaseMinor > owedMinor) {
        throw new Error(
          `الدفعة (${fromMinor(amtBaseMinor, baseCurrency)}) تتجاوز الرصيد المستحق للمورد (${fromMinor(owedMinor, baseCurrency)}).`,
        );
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
        const linkedCurr = (linked.currency || baseCurrency).toUpperCase();
        const appliedAmtMinor =
          currency === linkedCurr ? amtMinor : convertMinorBaseToForeign(amtBaseMinor, linked.exchange_rate || 1, linkedCurr, baseCurrency);
        const linkedRemMinor = Math.round(Number(linked.remaining || 0));
        if (appliedAmtMinor > linkedRemMinor) {
          throw new Error(
            `المبلغ (${fromMinor(appliedAmtMinor, linkedCurr)}) يتجاوز المتبقي على الفاتورة ${linked.code} (${fromMinor(linkedRemMinor, linkedCurr)}).`,
          );
        }
        linkedInvoiceUpdate = {
          id: linked.id,
          paid: Math.min(Math.round(Number(linked.total || 0)), Math.round(Number(linked.paid || 0)) + appliedAmtMinor),
          remaining: Math.max(0, linkedRemMinor - appliedAmtMinor),
        };
      }
      jLines.push({ acc: accId(tenantId, '2000'), debit: amtBaseMinor, partyId: input.partyId });
      jLines.push({ acc: cashAcc, credit: amtBaseMinor });
    } else {
      const counterAcc = resolveTenantAccount(tenantId, input.toAccountId);
      if (!counterAcc || ['1100', '2000'].includes(counterAcc.code)) {
        throw new Error('سند الصرف بدون تحديد مورد يتطلب اختيار حساب مقابل من دليل الحسابات (غير ذمم 1100/2000).');
      }
      jLines.push({ acc: counterAcc.id, debit: amtBaseMinor, repId: input.repId || null });
      jLines.push({ acc: cashAcc, credit: amtBaseMinor });
    }
  } else if (input.kind === 'transfer') {
    const amtNum = Number(input.amount);
    const amtMinor = toMinor(amtNum, currency);
    if (!Number.isFinite(amtNum) || amtMinor <= 0 || !input.accountId || !input.toAccountId) {
      throw new Error('بيانات التحويل بين الحسابات غير مكتملة.');
    }
    const fromAcc = resolveTenantAccount(tenantId, input.accountId);
    const toAcc = resolveTenantAccount(tenantId, input.toAccountId);
    if (!fromAcc || !toAcc || fromAcc.id === toAcc.id) {
      throw new Error('حساب المصدر أو الوجهة في التحويل غير صالح.');
    }
    const amtBaseMinor = toBaseMinor(amtMinor);
    jLines.push({ acc: toAcc.id, debit: amtBaseMinor, repId: input.repId || null });
    jLines.push({ acc: fromAcc.id, credit: amtBaseMinor, repId: input.repId || null });
  } else if (input.kind === 'expense') {
    const amtNum = Number(input.amount);
    const amtMinor = toMinor(amtNum, currency);
    if (!Number.isFinite(amtNum) || amtMinor <= 0) throw new Error('قيمة المصروف يجب أن تكون موجبة.');
    if (!input.source || !['custody', 'personal', 'rep_paid', 'cash', 'cashbox', 'bank'].includes(input.source)) {
      throw new Error('اختيار مصدر المصروف إلزامي (الصندوق / البنك / العهدة / شخصي / دفعه المندوب).');
    }
    const amtBaseMinor = toBaseMinor(amtMinor);
    if (input.source === 'custody') {
      if (settings.allowRepExpenseFromCustody === false) {
        throw new Error('الصرف المباشر من العهدة النقدية معطل حالياً في إعدادات المنشأة.');
      }
      jLines.push({ acc: accId(tenantId, '6000'), debit: amtBaseMinor });
      jLines.push({ acc: accId(tenantId, '1005'), credit: amtBaseMinor, repId: input.repId || null });
    } else if (input.source === 'rep_paid') {
      jLines.push({ acc: accId(tenantId, '6000'), debit: amtBaseMinor });
      jLines.push({ acc: accId(tenantId, '2150'), credit: amtBaseMinor, partyId: input.repId || null, repId: input.repId || null });
    } else if (input.source === 'cash' || input.source === 'cashbox' || input.source === 'bank') {
      const expenseCashAcc = input.source === 'bank' ? accId(tenantId, '1010') : cashAcc;
      jLines.push({ acc: accId(tenantId, '6000'), debit: amtBaseMinor });
      jLines.push({ acc: expenseCashAcc, credit: amtBaseMinor });
    }
    // source === 'personal': recorded for documentation only — zero financial/cash/GL impact
  } else if (input.kind === 'custody_reinforce') {
    const amtMinor = toMinor(input.amount || 0, currency);
    if (amtMinor <= 0 || !input.repId) throw new Error('يجب تحديد المندوب ومبلغ التعزيز.');
    const amtBaseMinor = toBaseMinor(amtMinor);
    jLines.push({ acc: accId(tenantId, '1005'), debit: amtBaseMinor, repId: input.repId });
    jLines.push({ acc: cashAcc, credit: amtBaseMinor });
  } else if (input.kind === 'custody_deliver') {
    const amtMinor = toMinor(input.amount || 0, currency);
    if (amtMinor <= 0 || !input.repId) throw new Error('يجب تحديد المندوب ومبلغ التسليم.');
    const amtBaseMinor = toBaseMinor(amtMinor);
    jLines.push({ acc: cashAcc, debit: amtBaseMinor });
    jLines.push({ acc: accId(tenantId, '1005'), credit: amtBaseMinor, repId: input.repId });
  } else if (input.kind === 'sale_return') {
    if (T.remainingMinor > 0 && !effectiveInput.partyId) {
      throw new Error('مرتجع المبيعات الآجل يتطلب تحديد العميل.');
    }
    const paidBaseMinor = toBaseMinor(T.paidMinor);
    const remBaseMinor = T.remainingMinor > 0 ? T.baseTotalMinor - paidBaseMinor : 0;
    const taxBaseMinor = toBaseMinor(T.taxMinor);
    const revBaseMinor = T.baseTotalMinor - taxBaseMinor;
    if (paidBaseMinor > 0) jLines.push({ acc: cashTarget, credit: paidBaseMinor, repId: effectiveInput.repId || null });
    if (remBaseMinor > 0) jLines.push({ acc: accId(tenantId, '1100'), credit: remBaseMinor, partyId: effectiveInput.partyId || null });
    jLines.push({ acc: accId(tenantId, '4100'), debit: revBaseMinor });
    if (taxBaseMinor > 0) jLines.push({ acc: accId(tenantId, '2100'), debit: taxBaseMinor });

    for (const l of effectiveInput.lines || []) {
      const item = db.prepare('SELECT id, cost, is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; cost: number; is_service: number }
        | undefined;
      if (!item || item.is_service) continue;
      const factor = Number(l.unitFactor || 1);
      const qtyBase = roundQty(Number(l.qty || 0) * factor);
      const costMinor = l.cost !== undefined && l.cost !== null ? toMinor(l.cost, baseCurrency) : Math.round(Number(item.cost || 0));
      const isDamaged = l.condition === 'damaged';
      const loc = isDamaged
        ? `damaged:${defaultWh}`
        : effectiveInput.repId
          ? `cust:${effectiveInput.repId}`
          : l.loc || `wh:${defaultWh}`;
      const valMinor = Math.round(qtyBase * costMinor);
      addStockMoveMinor(tenantId, item.id, loc, qtyBase, costMinor, docId, isDamaged ? 'return_damaged' : 'return', docDate, valMinor);
      if (valMinor > 0) {
        if (isDamaged) {
          jLines.push({ acc: accId(tenantId, '1270'), debit: valMinor });
          jLines.push({ acc: accId(tenantId, '5000'), credit: valMinor });
        } else {
          jLines.push({ acc: accId(tenantId, effectiveInput.repId ? '1260' : '1200'), debit: valMinor, repId: effectiveInput.repId || null });
          jLines.push({ acc: accId(tenantId, '5000'), credit: valMinor });
        }
      }
    }
  } else if (input.kind === 'purchase_return') {
    if (T.remainingMinor > 0 && !effectiveInput.partyId) {
      throw new Error('مرتجع المشتريات الآجل يتطلب تحديد المورد.');
    }
    const paidBaseMinor = toBaseMinor(T.paidMinor);
    const remBaseMinor = T.remainingMinor > 0 ? T.baseTotalMinor - paidBaseMinor : 0;
    const taxBaseMinor = T.taxMinor > 0 ? toBaseMinor(T.taxMinor) : 0;
    const netBaseMinor = T.baseTotalMinor - taxBaseMinor;

    if (paidBaseMinor > 0) jLines.push({ acc: cashAcc, debit: paidBaseMinor });
    if (remBaseMinor > 0) jLines.push({ acc: accId(tenantId, '2000'), debit: remBaseMinor, partyId: effectiveInput.partyId || null });

    let totalInvMoveValMinor = 0;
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

      const qtyBase = roundQty(qty * factor);
      const loc = l.loc || `wh:${defaultWh}`;
      const st = getStockOfMinor(tenantId, item.id, loc);
      if (st.qty < qtyBase) {
        throw new Error(`المخزون غير كافٍ لمرتجع الشراء للصنف "${item.name}" (المتاح: ${st.qty}، المطلوب: ${qtyBase}).`);
      }

      const moveUnitCostMinor = l.cost !== undefined && l.cost !== null ? toMinor(l.cost, baseCurrency) : Math.round(Number(item.cost || 0));
      const moveValMinor = Math.round(qtyBase * moveUnitCostMinor);
      totalInvMoveValMinor += moveValMinor;
      addStockMoveMinor(tenantId, l.itemId, loc, -qtyBase, moveUnitCostMinor, docId, 'purchase_return', docDate, -moveValMinor, true);
    }

    if (totalInvMoveValMinor > 0) {
      jLines.push({ acc: accId(tenantId, '1200'), credit: totalInvMoveValMinor });
    }
    if (taxBaseMinor > 0) {
      jLines.push({ acc: accId(tenantId, '1150'), credit: taxBaseMinor });
    }
    const varianceMinor = netBaseMinor - totalInvMoveValMinor;
    if (varianceMinor > 0) {
      jLines.push({ acc: accId(tenantId, '6100'), credit: varianceMinor });
    } else if (varianceMinor < 0) {
      jLines.push({ acc: accId(tenantId, '6100'), debit: -varianceMinor });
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

      const qtyBase = roundQty(qty * factor);
      const st = getStockOfMinor(tenantId, l.itemId, fromValid.loc);
      if (roundQty(st.qty) < qtyBase) {
        throw new Error(`المخزون غير كافٍ للتحويل: "${item.name}" (المتاح في المخزن المصدر: ${roundQty(st.qty)}، المطلوب: ${qtyBase})`);
      }
      const costMinor = Math.round(Number(item.cost || 0));
      const valMinor = Math.round(qtyBase * costMinor);
      addStockMoveMinor(tenantId, l.itemId, fromValid.loc, -qtyBase, costMinor, docId, 'transfer_out', docDate, -valMinor);
      addStockMoveMinor(tenantId, l.itemId, toValid.loc, qtyBase, costMinor, docId, 'transfer_in', docDate, valMinor);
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
      const fromWhMeta = db.prepare('SELECT kind FROM warehouses WHERE id = ? AND tenant_id = ?').get(fromValid.whId, tenantId) as { kind: string } | undefined;
      if (fromWhMeta?.kind === 'damaged') {
        throw new Error('لا يمكن عزل كميات من مستودع التالف نفسه.');
      }
      const toDamagedLoc = explicitDamaged ? explicitDamaged.loc : `damaged:${fromValid.whId}`;

      const item = db.prepare('SELECT id, name, cost, is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; name: string; cost: number; is_service: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود');
      if (item.is_service) throw new Error('لا يمكن عزل صنف خدمي.');

      const qtyBase = roundQty(qty * factor);
      const st = getStockOfMinor(tenantId, l.itemId, fromValid.loc);
      if (st.qty < qtyBase) throw new Error(`الكمية المتاحة غير كافية للعزل: "${item.name}"`);
      const costMinor = Math.round(Number(item.cost || 0));
      const valMinor = Math.round(qtyBase * costMinor);
      addStockMoveMinor(tenantId, l.itemId, fromValid.loc, -qtyBase, costMinor, docId, 'isolate_out', docDate, -valMinor);
      addStockMoveMinor(tenantId, l.itemId, toDamagedLoc, qtyBase, costMinor, docId, 'isolate_in', docDate, valMinor);
      if (valMinor > 0) {
        jLines.push({ acc: accId(tenantId, '1270'), debit: valMinor });
        jLines.push({ acc: accId(tenantId, '1200'), credit: valMinor });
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
      const serverSystemQty = getStockOfMinor(tenantId, item.id, validLoc.loc).qty;
      const countedBase = roundQty(counted * factor);
      const diff = roundQty(countedBase - serverSystemQty);

      normalizedStocktakeLines.push({
        ...l,
        loc: validLoc.loc,
        systemQty: serverSystemQty,
        countedQty: countedBase,
      });

      if (diff === 0) continue;
      if (!l.reason && !input.reason) throw new Error('يجب توثيق سبب الفرق في محضر الجرد.');
      const costMinor = Math.round(Number(item.cost || 0));
      const valMinor = Math.round(Math.abs(diff) * costMinor);
      addStockMoveMinor(tenantId, l.itemId, validLoc.loc, diff, costMinor, docId, 'stocktake', docDate, diff < 0 ? -valMinor : valMinor);
      if (valMinor > 0) {
        if (diff < 0) {
          jLines.push({ acc: accId(tenantId, '6100'), debit: valMinor });
          jLines.push({ acc: accId(tenantId, '1200'), credit: valMinor });
        } else {
          jLines.push({ acc: accId(tenantId, '1200'), debit: valMinor });
          jLines.push({ acc: accId(tenantId, '6100'), credit: valMinor });
        }
      }
    }
    effectiveInput = { ...effectiveInput, lines: normalizedStocktakeLines };
  } else if (input.kind === 'payroll') {
    const grossNum = Number(input.amount);
    const grossMinor = toBaseMinor(toMinor(grossNum, currency));
    if (!Number.isFinite(grossNum) || grossMinor <= 0) throw new Error('قيمة الراتب يجب أن تكون أكبر من صفر.');
    const deductNum = Number(input.deduct || 0);
    const deductMinor = toBaseMinor(toMinor(deductNum, currency));
    if (!Number.isFinite(deductNum) || deductMinor < 0 || deductMinor > grossMinor) {
      throw new Error('قيمة الاستقطاع في الرواتب غير صالحة.');
    }
    jLines.push({ acc: accId(tenantId, '6300'), debit: grossMinor });
    jLines.push({ acc: cashAcc, credit: grossMinor - deductMinor });
    if (deductMinor > 0) jLines.push({ acc: accId(tenantId, '2150'), credit: deductMinor, partyId: input.employeeId || null });
  } else if (input.kind === 'loan') {
    const amtNum = Number(input.amount);
    const amtMinor = toBaseMinor(toMinor(amtNum, currency));
    if (!Number.isFinite(amtNum) || amtMinor <= 0) throw new Error('مبلغ السلفة يجب أن يكون أكبر من صفر.');
    jLines.push({ acc: accId(tenantId, '2150'), debit: amtMinor, partyId: input.employeeId || null });
    jLines.push({ acc: cashAcc, credit: amtMinor });
  } else if (input.kind === 'asset_buy') {
    const amtNum = Number(input.amount);
    const amtMinor = toBaseMinor(toMinor(amtNum, currency));
    if (!Number.isFinite(amtNum) || amtMinor <= 0) throw new Error('قيمة شراء الأصل يجب أن تكون أكبر من صفر.');
    jLines.push({ acc: accId(tenantId, '1500'), debit: amtMinor });
    jLines.push({ acc: cashAcc, credit: amtMinor });
  } else if (input.kind === 'depreciation') {
    const amtNum = Number(input.amount);
    const amtMinor = toBaseMinor(toMinor(amtNum, currency));
    if (!Number.isFinite(amtNum) || amtMinor <= 0) throw new Error('قيمة الإهلاك يجب أن تكون أكبر من صفر.');
    if (input.assetId) {
      const asset = db.prepare('SELECT id, cost, accum, status FROM assets WHERE id = ? AND tenant_id = ?').get(input.assetId, tenantId) as
        | { id: string; cost: number; accum: number; status: string }
        | undefined;
      if (!asset) throw new Error('الأصل غير موجود.');
      if (asset.status === 'disposed') throw new Error('لا يمكن إثبات إهلاك لأصل تم التخارج منه.');
      const remainingBvMinor = Math.round(Number(asset.cost || 0)) - Math.round(Number(asset.accum || 0));
      if (remainingBvMinor <= 0) throw new Error('تم إهلاك هذا الأصل بالكامل مسبقاً.');
      if (amtMinor > remainingBvMinor) throw new Error('قيمة الإهلاك تتجاوز القيمة الدفترية المتبقية للأصل.');
      db.prepare('UPDATE assets SET accum = accum + ? WHERE id = ? AND tenant_id = ?').run(amtMinor, input.assetId, tenantId);
    }
    jLines.push({ acc: accId(tenantId, '6200'), debit: amtMinor });
    jLines.push({ acc: accId(tenantId, '1590'), credit: amtMinor });
  } else if (input.kind === 'asset_disposal') {
    const asset = db.prepare('SELECT * FROM assets WHERE id = ? AND tenant_id = ?').get(input.assetId, tenantId) as
      | { id: string; cost: number; accum: number; status?: string }
      | undefined;
    if (!asset) throw new Error('الأصل غير موجود');
    if (asset.status === 'disposed') throw new Error('تم التخارج من هذا الأصل مسبقاً.');
    const rawSalePrice = Number(input.salePrice || 0);
    if (!Number.isFinite(rawSalePrice) || rawSalePrice < 0) throw new Error('سعر بيع الأصل لا يمكن أن يكون سالباً.');
    const salePriceMinor = toBaseMinor(toMinor(rawSalePrice, currency));
    const assetCostMinor = Math.round(Number(asset.cost || 0));
    const assetAccumMinor = Math.round(Number(asset.accum || 0));
    const bvMinor = assetCostMinor - assetAccumMinor;
    if (salePriceMinor > 0) jLines.push({ acc: cashAcc, debit: salePriceMinor });
    if (assetAccumMinor > 0) jLines.push({ acc: accId(tenantId, '1590'), debit: assetAccumMinor });
    jLines.push({ acc: accId(tenantId, '1500'), credit: assetCostMinor });
    const diffMinor = salePriceMinor - bvMinor;
    if (diffMinor > 0) jLines.push({ acc: accId(tenantId, '6100'), credit: diffMinor });
    else if (diffMinor < 0) jLines.push({ acc: accId(tenantId, '6100'), debit: -diffMinor });
    db.prepare("UPDATE assets SET status = 'disposed' WHERE id = ? AND tenant_id = ?").run(asset.id, tenantId);
  } else if (input.kind === 'installment_payment') {
    const amtMinor = toBaseMinor(toMinor(input.amount || 0, currency));
    jLines.push({ acc: cashTarget, debit: amtMinor, repId: input.repId || null });
    jLines.push({ acc: accId(tenantId, '1100'), credit: amtMinor, partyId: input.partyId || null });
    if (input.planId && input.scheduleId) {
      const plan = db.prepare('SELECT * FROM installments WHERE id = ? AND tenant_id = ?').get(input.planId, tenantId) as
        | { id: string; schedule_json: string }
        | undefined;
      if (plan) {
        const sched = JSON.parse(plan.schedule_json) as Array<{ id: string; amount: number; paid: number; status: string }>;
        const row = sched.find((s) => s.id === input.scheduleId);
        if (row) {
          row.paid = Math.round(Number(row.paid || 0)) + amtMinor;
          row.status = row.paid >= Math.round(Number(row.amount || 0)) ? 'paid' : 'partial';
        }
        db.prepare('UPDATE installments SET schedule_json = ? WHERE id = ?').run(JSON.stringify(sched), plan.id);
      }
    }
  } else if (input.kind === 'shift_close') {
    const diffMinor = toBaseMinor(toMinor(input.actual || 0, currency)) - toBaseMinor(toMinor(input.expected || 0, currency));
    if (diffMinor < 0) {
      jLines.push({ acc: accId(tenantId, '6100'), debit: -diffMinor });
      jLines.push({ acc: accId(tenantId, '1000'), credit: -diffMinor });
    } else if (diffMinor > 0) {
      jLines.push({ acc: accId(tenantId, '1000'), debit: diffMinor });
      jLines.push({ acc: accId(tenantId, '6100'), credit: diffMinor });
    }
  } else if (input.kind === 'opening') {
    const amtMinor = toBaseMinor(toMinor(input.amount || 0, currency));
    if (amtMinor > 0 && input.accountId) {
      if (input.accountId.endsWith('-2000')) {
        jLines.push({ acc: accId(tenantId, '3000'), debit: amtMinor });
        jLines.push({ acc: input.accountId, credit: amtMinor, partyId: input.partyId || null });
      } else {
        jLines.push({ acc: input.accountId, debit: amtMinor, partyId: input.partyId || null });
        jLines.push({ acc: accId(tenantId, '3000'), credit: amtMinor });
      }
    } else if (amtMinor < 0 && input.accountId) {
      const absAmtMinor = -amtMinor;
      if (input.accountId.endsWith('-2000')) {
        jLines.push({ acc: input.accountId, debit: absAmtMinor, partyId: input.partyId || null });
        jLines.push({ acc: accId(tenantId, '3000'), credit: absAmtMinor });
      } else {
        jLines.push({ acc: accId(tenantId, '3000'), debit: absAmtMinor });
        jLines.push({ acc: input.accountId, credit: absAmtMinor, partyId: input.partyId || null });
      }
    }
  } else if (input.kind === 'opening_stock') {
    const normalizedOpeningLines: DocLine[] = [];
    for (const l of input.lines || []) {
      const factor = Number(l.unitFactor || 1);
      const qtyBase = roundQty(Number(l.qty) * factor);
      const item = db.prepare('SELECT id, name, cost, is_service FROM items WHERE id = ? AND tenant_id = ?').get(l.itemId, tenantId) as
        | { id: string; name: string; cost: number; is_service: number }
        | undefined;
      if (!item) throw new Error('الصنف غير موجود');
      if (item.is_service) throw new Error('لا يمكن تسجيل رصيد افتتاحي لصنف خدمي.');
      const validLoc = resolveValidWarehouseLoc(tenantId, l.loc || `wh:${defaultWh}`, 'wh');
      const unitCostMinor = l.cost !== undefined && l.cost !== null ? toMinor(l.cost, baseCurrency) : Math.round(Number(item.cost || 0));
      const valMinor = Math.round(qtyBase * unitCostMinor);
      addStockMoveMinor(tenantId, item.id, validLoc.loc, qtyBase, unitCostMinor, docId, 'opening_stock', docDate, valMinor, true);
      normalizedOpeningLines.push({
        ...l,
        itemName: item.name,
        loc: validLoc.loc,
        qty: Number(l.qty),
        unitFactor: factor,
        cost: fromMinor(unitCostMinor, baseCurrency),
        reason: l.reason || input.reason || 'رصيد افتتاحي للمخزون',
      });
      if (valMinor > 0) {
        jLines.push({ acc: accId(tenantId, '1200'), debit: valMinor });
        jLines.push({ acc: accId(tenantId, '3000'), credit: valMinor });
      }
    }
    effectiveInput = { ...effectiveInput, lines: normalizedOpeningLines };
  } else if (input.kind === 'manual_journal') {
    const rawJLines = Array.isArray(input.journalLines) ? input.journalLines : [];
    if (rawJLines.length < 2) {
      throw new Error('القيد المحاسبي اليدوي يتطلب سطرين على الأقل.');
    }
    for (const l of rawJLines) {
      const debitNum = Number(l.debit || 0);
      const creditNum = Number(l.credit || 0);
      if (!Number.isFinite(debitNum) || !Number.isFinite(creditNum) || debitNum < 0 || creditNum < 0) {
        throw new Error('قيم المدين والدائن في القيد اليدوي لا يمكن أن تكون سالبة أو غير صالحة.');
      }
      if (debitNum > 0 && creditNum > 0) {
        throw new Error('لا يمكن إدخال مبلغ مدين ودائن معاً في نفس سطر القيد.');
      }
      const accLookup = String(l.accountId || l.accountCode || '').trim();
      const targetAcc = accLookup ? resolveTenantAccount(tenantId, accLookup) : undefined;
      if (!targetAcc) {
        throw new Error(`الحساب المحدد (${accLookup || 'غير معروف'}) غير موجود في دليل حسابات المنشأة.`);
      }
      jLines.push({
        acc: targetAcc.id,
        debit: toMinor(debitNum, baseCurrency),
        credit: toMinor(creditNum, baseCurrency),
        partyId: l.partyId || null,
        repId: l.repId || null,
      });
    }
    if (jLines.filter((l) => Number(l.debit || 0) > 0 || Number(l.credit || 0) > 0).length < 2) {
      throw new Error('القيد المحاسبي اليدوي يتطلب سطرين بقيم غير صفرية على الأقل.');
    }
  } else if (input.kind === 'period_close') {
    const period = input.period || ym;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      throw new Error('صيغة الفترة المحاسبية غير صالحة (المطلوب YYYY-MM).');
    }
    const alreadyClosed = db
      .prepare("SELECT period FROM closed_periods WHERE tenant_id = ? AND period = ? AND status = 'closed'")
      .get(tenantId, period);
    if (alreadyClosed) {
      throw new Error(`الفترة المحاسبية (${period}) مقفلة مسبقاً.`);
    }
    const [py, pm] = period.split('-').map(Number);
    const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    const periodEnd = `${period}-${String(lastDay).padStart(2, '0')}`;

    const jRows = db
      .prepare('SELECT lines_json FROM journals WHERE tenant_id = ? AND date <= ?')
      .all(tenantId, periodEnd) as Array<{ lines_json: string }>;
    const tempNetByAcc = new Map<string, number>();
    for (const jr of jRows) {
      const lines = JSON.parse(jr.lines_json) as Array<{ acc: string; debit: number; credit: number }>;
      for (const l of lines) {
        const code = l.acc.split('-').pop() || '';
        if (!code.startsWith('4') && !code.startsWith('5') && !code.startsWith('6')) continue;
        const net = Math.round(Number(l.credit || 0)) - Math.round(Number(l.debit || 0));
        tempNetByAcc.set(l.acc, (tempNetByAcc.get(l.acc) || 0) + net);
      }
    }
    let totalNetProfitMinor = 0;
    for (const [acc, netMinor] of tempNetByAcc.entries()) {
      if (netMinor === 0) continue;
      if (netMinor > 0) {
        jLines.push({ acc, debit: netMinor });
      } else {
        jLines.push({ acc, credit: -netMinor });
      }
      totalNetProfitMinor += netMinor;
    }
    if (totalNetProfitMinor > 0) {
      jLines.push({ acc: accId(tenantId, '3100'), credit: totalNetProfitMinor });
    } else if (totalNetProfitMinor < 0) {
      jLines.push({ acc: accId(tenantId, '3100'), debit: -totalNetProfitMinor });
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

  const effectivePostDate =
    input.kind === 'period_close' && !input.date && input.period && /^\d{4}-(0[1-9]|1[0-2])$/.test(input.period)
      ? (() => {
          const [py, pm] = input.period.split('-').map(Number);
          return `${input.period}-${String(new Date(Date.UTC(py, pm, 0)).getUTCDate()).padStart(2, '0')}`;
        })()
      : docDate;

  const journalId = insertBalancedJournal(
    tenantId,
    docId,
    input.kind,
    code,
    effectivePostDate,
    input.memo || `${input.kind} ${code}`,
    input.costCenterId || null,
    jLines,
  );

  const storedLines = dehydrateDocLines(effectiveInput.lines || [], currency, baseCurrency);

  db.prepare(
    `INSERT OR REPLACE INTO docs (
      id, tenant_id, kind, code, date, due_date, party_id, rep_id, branch_id, warehouse_id, cost_center_id, orig_doc_id, shift_id,
      account_id, to_account_id, custody_cash, pay_method, currency, exchange_rate, tax_mode, tax_rate, tax_kind,
      sub_total, tax_amount, total, base_total, paid, remaining, cogs, source, expense_item, reason, memo,
      lines_json, status, journal_id, supplier_invoice_no, discount_type, discount_value, discount_amount,
      created_by, approved_by, created_at, posted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    docId,
    tenantId,
    input.kind,
    code,
    effectivePostDate,
    input.dueDate || '',
    input.partyId || null,
    input.repId || null,
    input.branchId || null,
    effectiveWarehouseId,
    input.costCenterId || null,
    input.origDocId || (input.kind === 'depreciation' || input.kind === 'asset_disposal' ? input.assetId || null : null),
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
    T.subMinor,
    T.taxMinor,
    T.totalMinor,
    T.baseTotalMinor,
    input.kind === 'purchase_receipt' ? 0 : T.paidMinor,
    input.kind === 'purchase_receipt' ? 0 : T.remainingMinor,
    cogsBaseMinor,
    input.source || null,
    input.expenseItem || null,
    input.reason || null,
    input.memo || '',
    JSON.stringify(storedLines),
    journalId,
    String(input.supplierInvoiceNo || '').trim(),
    T.discountType,
    T.discountValueStored,
    T.discountAmountMinor,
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
    } else if (input.kind === 'purchase_receipt') {
      db.prepare("UPDATE docs SET order_status = 'received' WHERE id = ? AND tenant_id = ? AND kind = 'order'").run(input.origDocId, tenantId);
    } else if (input.kind === 'purchase') {
      db.prepare("UPDATE docs SET order_status = 'invoiced' WHERE id = ? AND tenant_id = ? AND kind = 'order'").run(input.origDocId, tenantId);
    }
  }

  const savedRaw = db.prepare('SELECT * FROM docs WHERE id = ?').get(docId) as Record<string, unknown>;
  const saved = hydrateDocRow(savedRaw, baseCurrency);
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

  const baseCurrency = getTenantCurrency(tenantId);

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

  if (doc.kind === 'quote') {
    const linkedSale = db
      .prepare("SELECT code FROM docs WHERE tenant_id = ? AND orig_doc_id = ? AND status = 'posted' AND kind IN ('sale', 'pos') LIMIT 1")
      .get(tenantId, docId) as { code: string } | undefined;
    if (linkedSale) {
      throw new Error(
        `لا يمكن إلغاء عرض السعر (${doc.code}) لأنه محوّل إلى الفاتورة (${linkedSale.code}) — ألغِ الفاتورة أولاً.`,
      );
    }
  }

  if (doc.kind === 'depreciation') {
    const depRef = db.prepare('SELECT orig_doc_id FROM docs WHERE id = ? AND tenant_id = ?').get(docId, tenantId) as
      | { orig_doc_id: string | null }
      | undefined;
    if (depRef?.orig_doc_id) {
      const assetRow = db.prepare('SELECT status FROM assets WHERE id = ? AND tenant_id = ?').get(depRef.orig_doc_id, tenantId) as
        | { status: string }
        | undefined;
      if (assetRow?.status === 'disposed') {
        throw new Error('لا يمكن إلغاء قيد إهلاك لأصل تم التخارج منه — ألغِ مستند التخارج أولاً.');
      }
    }
  }

  const moves = db.prepare('SELECT * FROM moves WHERE tenant_id = ? AND doc_id = ?').all(tenantId, docId) as Array<{
    item_id: string;
    loc: string;
    qty: number;
    cost: number;
    value: number;
  }>;

  if (doc.kind === 'purchase_receipt') {
    const recRow = db.prepare('SELECT orig_doc_id FROM docs WHERE id = ? AND tenant_id = ?').get(docId, tenantId) as
      | { orig_doc_id: string | null }
      | undefined;
    if (recRow?.orig_doc_id) {
      const billed = db
        .prepare("SELECT code FROM docs WHERE tenant_id = ? AND orig_doc_id = ? AND kind = 'purchase' AND status = 'posted' LIMIT 1")
        .get(tenantId, recRow.orig_doc_id) as { code: string } | undefined;
      if (billed) {
        throw new Error(`لا يمكن إلغاء إذن الاستلام (${doc.code}) لأنه مفوتر بفاتورة الشراء (${billed.code}). ألغِ الفاتورة أولاً.`);
      }
    }
  }
  if (doc.kind === 'purchase' || doc.kind === 'purchase_receipt' || doc.kind === 'opening_stock') {
    const inwardByKey = new Map<string, { itemId: string; loc: string; qty: number }>();
    for (const m of moves) {
      if (Number(m.qty || 0) <= 0) continue;
      const key = `${m.item_id}::${m.loc}`;
      const cur = inwardByKey.get(key) || { itemId: m.item_id, loc: m.loc, qty: 0 };
      cur.qty = roundQty(cur.qty + Number(m.qty || 0));
      inwardByKey.set(key, cur);
    }
    for (const entry of inwardByKey.values()) {
      const currentStock = getStockOfMinor(tenantId, entry.itemId, entry.loc).qty;
      if (currentStock - entry.qty < -0.0001) {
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

  const affectedCostItems = new Set<string>();
  for (const m of moves) {
    if (m.loc.startsWith('wh:')) affectedCostItems.add(m.item_id);
    db.prepare('INSERT INTO moves (id, tenant_id, item_id, loc, qty, cost, value, doc_id, type, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      uid(),
      tenantId,
      m.item_id,
      m.loc,
      roundQty(-m.qty),
      Math.round(Number(m.cost || 0)),
      Math.round(-Number(m.value || 0)),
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
      const fullCurr = (fullDoc.currency || baseCurrency).toUpperCase();
      const linkedCurr = (linked.currency || baseCurrency).toUpperCase();
      const revertAmtMinor =
        fullCurr === linkedCurr
          ? Math.round(Number(fullDoc.total || 0))
          : convertMinorBaseToForeign(Math.round(Number(fullDoc.base_total || 0)), linked.exchange_rate || 1, linkedCurr, baseCurrency);
      const nextPaidMinor = Math.max(0, Math.round(Number(linked.paid || 0)) - revertAmtMinor);
      const nextRemMinor = Math.min(Math.round(Number(linked.total || 0)), Math.round(Number(linked.remaining || 0)) + revertAmtMinor);
      db.prepare('UPDATE docs SET paid = ?, remaining = ? WHERE id = ? AND tenant_id = ?').run(nextPaidMinor, nextRemMinor, linked.id, tenantId);
    }
  }

  db.prepare("UPDATE docs SET status = 'void', void_reason = ? WHERE id = ? AND tenant_id = ?").run(reason, docId, tenantId);

  if (doc.kind === 'depreciation' && fullDoc?.orig_doc_id) {
    const depMinor = Math.round(Number(fullDoc.base_total || fullDoc.total || 0));
    if (depMinor > 0) {
      db.prepare('UPDATE assets SET accum = MAX(0, accum - ?) WHERE id = ? AND tenant_id = ?').run(depMinor, fullDoc.orig_doc_id, tenantId);
    }
  }
  if (doc.kind === 'asset_disposal' && fullDoc?.orig_doc_id) {
    db.prepare("UPDATE assets SET status = 'active' WHERE id = ? AND tenant_id = ?").run(fullDoc.orig_doc_id, tenantId);
  }

  if (['purchase', 'purchase_receipt', 'opening_stock', 'purchase_return'].includes(doc.kind)) {
    for (const itemId of affectedCostItems) {
      recomputeItemWeightedAvgCostMinor(tenantId, itemId);
    }
  }

  const updatedRaw = db.prepare('SELECT * FROM docs WHERE id = ?').get(docId) as Record<string, unknown>;
  const updated = hydrateDocRow(updatedRaw, baseCurrency);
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
  const baseCurrency = (settings.currency || 'SAR').toUpperCase();
  const docDate = input.date || todayIso();
  const ym = docDate.slice(0, 7);
  const closed = db.prepare("SELECT period FROM closed_periods WHERE tenant_id = ? AND period = ? AND status = 'closed'").get(tenantId, ym);
  if (closed) {
    throw new Error(`الفترة المحاسبية (${ym}) مقفلة — لا يمكن حفظ أو تعديل مسودة داخل فترة مقفلة.`);
  }
  if (input.warehouseId) {
    const whValid = db.prepare('SELECT id FROM warehouses WHERE id = ? AND tenant_id = ?').get(input.warehouseId, tenantId);
    if (!whValid) {
      throw new Error('المستودع المحدد غير موجود أو لا يتبع للمنشأة.');
    }
  }
  const code = existing?.code || input.code || nextDocCode(tenantId, 'DRF');
  const currency = (input.currency || baseCurrency).toUpperCase();
  const rateRow = db.prepare('SELECT rate_to_base FROM exchange_rates WHERE tenant_id = ? AND currency = ?').get(tenantId, currency) as
    | { rate_to_base: number }
    | undefined;
  const exchangeRate = input.exchangeRate || rateRow?.rate_to_base || 1;
  const T = computeTotalsMinor({ ...input, currency, exchangeRate }, settings);
  const storedLines = dehydrateDocLines(input.lines || [], currency, baseCurrency);

  db.prepare(
    `INSERT OR REPLACE INTO docs (
      id, tenant_id, kind, code, date, due_date, party_id, rep_id, branch_id, warehouse_id, cost_center_id, orig_doc_id, shift_id,
      account_id, to_account_id, custody_cash, pay_method, currency, exchange_rate, tax_mode, tax_rate, tax_kind,
      sub_total, tax_amount, total, base_total, paid, remaining, cogs, source, expense_item, reason, memo,
      lines_json, status, journal_id, supplier_invoice_no, discount_type, discount_value, discount_amount,
      created_by, approved_by, created_at, posted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'draft', NULL, ?, ?, ?, ?, ?, NULL, ?, NULL)`,
  ).run(
    docId,
    tenantId,
    input.kind || 'sale',
    code,
    docDate,
    input.dueDate || '',
    input.partyId || null,
    input.repId || null,
    input.branchId || null,
    input.warehouseId || null,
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
    T.subMinor,
    T.taxMinor,
    T.totalMinor,
    T.baseTotalMinor,
    T.paidMinor,
    T.remainingMinor,
    input.source || null,
    input.expenseItem || null,
    input.reason || null,
    input.memo || '',
    JSON.stringify(storedLines),
    String(input.supplierInvoiceNo || '').trim(),
    T.discountType,
    T.discountValueStored,
    T.discountAmountMinor,
    user.id,
    existing?.created_at || nowIso(),
  );

  const savedRaw = db.prepare('SELECT * FROM docs WHERE id = ?').get(docId) as Record<string, unknown>;
  const saved = hydrateDocRow(savedRaw, baseCurrency);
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
  const baseCurrency = getTenantCurrency(tenantId);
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
      sums[l.acc].debit += Math.round(Number(l.debit || 0));
      sums[l.acc].credit += Math.round(Number(l.credit || 0));
    }
  }

  let totalDrMinor = 0;
  let totalCrMinor = 0;
  const rows = accounts
    .map((a) => {
      const s = sums[a.id] || { debit: 0, credit: 0 };
      const netMinor = s.debit - s.credit;
      const drBalMinor = netMinor > 0 ? netMinor : 0;
      const crBalMinor = netMinor < 0 ? -netMinor : 0;
      if (s.debit > 0 || s.credit > 0) {
        totalDrMinor += drBalMinor;
        totalCrMinor += crBalMinor;
      }
      return {
        code: a.code,
        nameAr: a.name_ar,
        nameEn: a.name_en,
        type: a.type,
        debit: fromMinor(s.debit, baseCurrency),
        credit: fromMinor(s.credit, baseCurrency),
        drBal: fromMinor(drBalMinor, baseCurrency),
        crBal: fromMinor(crBalMinor, baseCurrency),
      };
    })
    .filter((r) => r.debit > 0 || r.credit > 0);

  const totalDr = fromMinor(totalDrMinor, baseCurrency);
  const totalCr = fromMinor(totalCrMinor, baseCurrency);
  const diff = fromMinor(totalDrMinor - totalCrMinor, baseCurrency);
  return { rows, totalDr, totalCr, balanced: totalDrMinor === totalCrMinor, diff };
}

export function getIncomeStatement(
  tenantId: string,
  from?: string,
  to?: string,
  options?: { includeClosingEntries?: boolean },
) {
  const baseCurrency = getTenantCurrency(tenantId);
  const rows = options?.includeClosingEntries
    ? (db.prepare('SELECT date, lines_json FROM journals WHERE tenant_id = ?').all(tenantId) as Array<{ date: string; lines_json: string }>)
    : (db.prepare("SELECT date, lines_json FROM journals WHERE tenant_id = ? AND doc_kind != 'period_close'").all(tenantId) as Array<{ date: string; lines_json: string }>);
  const byCode: Record<string, number> = {};
  for (const row of rows) {
    if (from && row.date < from) continue;
    if (to && row.date > to) continue;
    const lines = JSON.parse(row.lines_json) as Array<{ acc: string; debit: number; credit: number }>;
    for (const l of lines) {
      const code = l.acc.split('-').pop() || '';
      const creditMinor = Math.round(Number(l.credit || 0));
      const debitMinor = Math.round(Number(l.debit || 0));
      byCode[code] = (byCode[code] || 0) + (creditMinor - debitMinor);
    }
  }

  let totalRevenueMinor = 0;
  let totalCogsMinor = 0;
  let totalOpexMinor = 0;

  for (const [code, val] of Object.entries(byCode)) {
    if (code.startsWith('4')) {
      totalRevenueMinor += val;
    } else if (code.startsWith('5')) {
      totalCogsMinor += -val;
    } else if (code.startsWith('6')) {
      totalOpexMinor += -val;
    }
  }

  const grossProfitMinor = totalRevenueMinor - totalCogsMinor;
  const profitMinor = grossProfitMinor - totalOpexMinor;

  const otherRevenueMinor = totalRevenueMinor - (byCode['4000'] || 0) - (byCode['4100'] || 0);
  const stdOpexMinor = -(byCode['6000'] || 0) - (byCode['6200'] || 0) - (byCode['6300'] || 0) - (byCode['6100'] || 0);
  const otherOpexMinor = totalOpexMinor - stdOpexMinor;

  return {
    sales: fromMinor(byCode['4000'] || 0, baseCurrency),
    returns: fromMinor(-(byCode['4100'] || 0), baseCurrency),
    otherRevenue: fromMinor(otherRevenueMinor, baseCurrency),
    netSales: fromMinor(totalRevenueMinor, baseCurrency),
    cogs: fromMinor(totalCogsMinor, baseCurrency),
    grossProfit: fromMinor(grossProfitMinor, baseCurrency),
    opex: fromMinor(-(byCode['6000'] || 0), baseCurrency),
    depreciation: fromMinor(-(byCode['6200'] || 0), baseCurrency),
    payroll: fromMinor(-(byCode['6300'] || 0), baseCurrency),
    adjustments: fromMinor(byCode['6100'] || 0, baseCurrency),
    otherOpex: fromMinor(otherOpexMinor, baseCurrency),
    profit: fromMinor(profitMinor, baseCurrency),
    totalRevenue: fromMinor(totalRevenueMinor, baseCurrency),
    totalExpenses: fromMinor(totalCogsMinor + totalOpexMinor, baseCurrency),
  };
}

export function getBalanceSheet(tenantId: string) {
  const baseCurrency = getTenantCurrency(tenantId);
  const allAccounts = db.prepare('SELECT code FROM accounts WHERE tenant_id = ?').all(tenantId) as Array<{ code: string }>;
  const balMinor = (c: string) => getAccountBalanceMinor(tenantId, c);

  let customAssetsMinor = 0;
  let customLiabilitiesMinor = 0;
  let customEquityMinor = 0;

  const standardCodes = new Set([
    '1000', '1005', '1010', '1100', '1150', '1160', '1200', '1260', '1270', '1500', '1590',
    '2000', '2100', '2150', '3000', '3100'
  ]);

  for (const a of allAccounts) {
    if (standardCodes.has(a.code)) continue;
    const b = balMinor(a.code);
    if (a.code.startsWith('1')) customAssetsMinor += b;
    else if (a.code.startsWith('2')) customLiabilitiesMinor += -b;
    else if (a.code.startsWith('3')) customEquityMinor += -b;
  }

  const cashMinor = balMinor('1000');
  const custodyCashMinor = balMinor('1005');
  const bankMinor = balMinor('1010');
  const arMinor = balMinor('1100');
  const taxInMinor = balMinor('1150');
  const invMinor = balMinor('1200');
  const custodyGoodsMinor = balMinor('1260');
  const damagedInvMinor = balMinor('1270');
  const fixedAssetsMinor = balMinor('1500');
  const accDepMinor = balMinor('1590');

  const apMinor = -balMinor('2000');
  const taxOutMinor = -balMinor('2100');
  const empPayableMinor = -balMinor('2150');
  const capitalMinor = -balMinor('3000');
  const retainedMinor = -balMinor('3100');
  const inc = getIncomeStatement(tenantId, undefined, undefined, { includeClosingEntries: true });
  const profitMinor = toMinor(inc.profit, baseCurrency);

  const totalAssetsMinor =
    cashMinor + custodyCashMinor + bankMinor + arMinor + taxInMinor + invMinor + custodyGoodsMinor + damagedInvMinor + fixedAssetsMinor + accDepMinor + customAssetsMinor;
  const totalLiabilitiesMinor = apMinor + taxOutMinor + empPayableMinor + customLiabilitiesMinor;
  const totalEquityMinor = capitalMinor + retainedMinor + customEquityMinor + profitMinor;

  return {
    cash: fromMinor(cashMinor, baseCurrency),
    custodyCash: fromMinor(custodyCashMinor, baseCurrency),
    bank: fromMinor(bankMinor, baseCurrency),
    ar: fromMinor(arMinor, baseCurrency),
    taxIn: fromMinor(taxInMinor, baseCurrency),
    inv: fromMinor(invMinor, baseCurrency),
    custodyGoods: fromMinor(custodyGoodsMinor, baseCurrency),
    damagedInv: fromMinor(damagedInvMinor, baseCurrency),
    fixedAssets: fromMinor(fixedAssetsMinor, baseCurrency),
    accDep: fromMinor(accDepMinor, baseCurrency),
    customAssets: fromMinor(customAssetsMinor, baseCurrency),
    totalAssets: fromMinor(totalAssetsMinor, baseCurrency),
    ap: fromMinor(apMinor, baseCurrency),
    taxOut: fromMinor(taxOutMinor, baseCurrency),
    empPayable: fromMinor(empPayableMinor, baseCurrency),
    customLiabilities: fromMinor(customLiabilitiesMinor, baseCurrency),
    totalLiabilities: fromMinor(totalLiabilitiesMinor, baseCurrency),
    capital: fromMinor(capitalMinor, baseCurrency),
    retained: fromMinor(retainedMinor, baseCurrency),
    customEquity: fromMinor(customEquityMinor, baseCurrency),
    currentProfit: inc.profit,
    totalEquity: fromMinor(totalEquityMinor, baseCurrency),
    check: fromMinor(totalAssetsMinor - (totalLiabilitiesMinor + totalEquityMinor), baseCurrency),
  };
}

export function getCashFlowStatement(tenantId: string, from?: string, to?: string) {
  const baseCurrency = getTenantCurrency(tenantId);
  const accRows = db.prepare('SELECT id, code FROM accounts WHERE tenant_id = ?').all(tenantId) as Array<{ id: string; code: string }>;
  const idToCode = new Map<string, string>();
  for (const a of accRows) idToCode.set(a.id, a.code);

  const journals = db
    .prepare('SELECT date, doc_kind, lines_json FROM journals WHERE tenant_id = ? ORDER BY date ASC, posted_at ASC')
    .all(tenantId) as Array<{ date: string; doc_kind: string; lines_json: string }>;

  let openingCashMinor = 0;
  let periodCashDeltaMinor = 0;
  let netIncomeMinor = 0;
  let depreciationMinor = 0;
  const periodDeltaByCode: Record<string, number> = {};

  for (const j of journals) {
    const jDate = String(j.date || '');
    const isBeforeStart = Boolean(from && jDate < from);
    const isAfterEnd = Boolean(to && jDate > to);
    const isInPeriod = !isBeforeStart && !isAfterEnd;
    if (!isBeforeStart && !isInPeriod) continue;

    const lines = JSON.parse(j.lines_json || '[]') as Array<{ acc: string; debit: number; credit: number }>;
    const isPeriodClose = j.doc_kind === 'period_close';

    for (const l of lines) {
      const code = idToCode.get(l.acc) || l.acc.split('-').pop() || '';
      const dr = Math.round(Number(l.debit || 0));
      const cr = Math.round(Number(l.credit || 0));
      const delta = dr - cr; // +debit / -credit

      if (code.startsWith('10')) {
        if (isBeforeStart) openingCashMinor += delta;
        else if (isInPeriod) periodCashDeltaMinor += delta;
        continue;
      }

      if (!isInPeriod) continue;
      // Year-end closing entries reclassify 4/5/6 -> 3100 with zero net or cash impact
      if (isPeriodClose) continue;

      periodDeltaByCode[code] = (periodDeltaByCode[code] || 0) + delta;

      if (code.startsWith('4') || code.startsWith('5') || code.startsWith('6')) {
        netIncomeMinor += cr - dr;
        if (code === '6200') {
          depreciationMinor += delta;
        }
      }
    }
  }

  const pDelta = (code: string) => periodDeltaByCode[code] || 0;
  const arChangeMinor = -pDelta('1100');
  const apChangeMinor = -pDelta('2000');
  const inventoryChangeMinor = -(pDelta('1200') + pDelta('1260') + pDelta('1270'));

  let otherWorkingCapitalDelta = 0;
  let otherEquityDelta = 0;
  for (const [code, delta] of Object.entries(periodDeltaByCode)) {
    if (
      code.startsWith('10') ||
      code === '1100' ||
      code === '1200' ||
      code === '1260' ||
      code === '1270' ||
      code === '1500' ||
      code === '1590' ||
      code === '2000'
    ) {
      continue;
    }
    if (code.startsWith('1') || code.startsWith('2')) {
      otherWorkingCapitalDelta += delta;
    } else if (code.startsWith('3') && code !== '3000' && code !== '3100') {
      otherEquityDelta += delta;
    }
  }
  const otherWorkingCapitalMinor = -otherWorkingCapitalDelta;

  const operatingMinor =
    netIncomeMinor +
    depreciationMinor +
    arChangeMinor +
    apChangeMinor +
    inventoryChangeMinor +
    otherWorkingCapitalMinor;

  // Negate fixed asset delta net of non-cash depreciation already added back in operating
  const capexMinor = -(pDelta('1500') + pDelta('1590') + depreciationMinor);
  const investingMinor = capexMinor;

  const capitalMinor = -pDelta('3000');
  const retainedMinor = -(pDelta('3100') + otherEquityDelta);
  const financingMinor = capitalMinor + retainedMinor;

  const netCashFlowMinor = operatingMinor + investingMinor + financingMinor;
  const cashAtEndMinor = openingCashMinor + periodCashDeltaMinor;

  return {
    period: { from: from || null, to: to || null },
    cashAtStart: fromMinor(openingCashMinor, baseCurrency),
    operatingActivities: {
      netIncome: fromMinor(netIncomeMinor, baseCurrency),
      depreciation: fromMinor(depreciationMinor, baseCurrency),
      arChange: fromMinor(arChangeMinor, baseCurrency),
      apChange: fromMinor(apChangeMinor, baseCurrency),
      inventoryChange: fromMinor(inventoryChangeMinor, baseCurrency),
      otherWorkingCapital: fromMinor(otherWorkingCapitalMinor, baseCurrency),
      netOperating: fromMinor(operatingMinor, baseCurrency),
    },
    investingActivities: {
      capex: fromMinor(capexMinor, baseCurrency),
      netInvesting: fromMinor(investingMinor, baseCurrency),
    },
    financingActivities: {
      capital: fromMinor(capitalMinor, baseCurrency),
      retained: fromMinor(retainedMinor, baseCurrency),
      netFinancing: fromMinor(financingMinor, baseCurrency),
    },
    netCashFlow: fromMinor(netCashFlowMinor, baseCurrency),
    cashAtEnd: fromMinor(cashAtEndMinor, baseCurrency),
  };
}

export function getAgingBuckets(
  tenantId: string,
  type: 'receivable' | 'payable' = 'receivable',
  opts?: { branchId?: string | null; repId?: string | null },
) {
  const baseCurrency = getTenantCurrency(tenantId);
  const now = new Date();

  let sql = `
    SELECT d.id, d.code, d.date, d.due_date, d.party_id, d.currency, d.exchange_rate, d.total, d.paid, d.remaining, p.name as party_name, p.phone as party_phone
    FROM docs d
    LEFT JOIN parties p ON p.id = d.party_id
    WHERE d.tenant_id = ? AND ${type === 'receivable' ? "d.kind IN ('sale', 'pos')" : "d.kind = 'purchase'"} AND d.status = 'posted' AND d.remaining > 0
  `;
  const params: unknown[] = [tenantId];
  if (opts?.branchId) {
    sql += ' AND (d.branch_id IS NULL OR d.branch_id = ?)';
    params.push(opts.branchId);
  }
  if (opts?.repId) {
    sql += ' AND ((d.party_id IS NOT NULL AND p.rep_id = ?) OR (d.rep_id = ? AND (d.party_id IS NULL OR p.rep_id IS NULL OR p.rep_id = ?)))';
    params.push(opts.repId, opts.repId, opts.repId);
  }
  sql += ' ORDER BY d.date ASC';

  const docs = db.prepare(sql).all(...params) as Array<{
    id: string;
    code: string;
    date: string;
    due_date: string | null;
    party_id: string;
    currency: string | null;
    exchange_rate: number | null;
    total: number;
    paid: number;
    remaining: number;
    party_name: string | null;
    party_phone: string | null;
  }>;

  const bucketsMinor = {
    current: 0,
    d31_60: 0,
    d61_90: 0,
    d90_plus: 0,
    total: 0,
  };

  const byPartyMinor: Record<string, { partyId: string; partyName: string; current: number; d31_60: number; d61_90: number; d90_plus: number; total: number }> = {};

  for (const d of docs) {
    const refDate = d.due_date && d.due_date.trim() ? new Date(d.due_date) : new Date(d.date);
    const diffDays = Math.max(0, Math.floor((now.getTime() - refDate.getTime()) / (1000 * 60 * 60 * 24)));
    const docCurr = d.currency || baseCurrency;
    const fx = Number(d.exchange_rate || 1) || 1;
    const remMinor = convertMinorForeignToBase(Math.round(Number(d.remaining || 0)), fx, docCurr, baseCurrency);

    const partyKey = d.party_id || 'unknown';
    if (!byPartyMinor[partyKey]) {
      byPartyMinor[partyKey] = {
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
      bucketsMinor.current += remMinor;
      byPartyMinor[partyKey].current += remMinor;
    } else if (diffDays <= 60) {
      bucketsMinor.d31_60 += remMinor;
      byPartyMinor[partyKey].d31_60 += remMinor;
    } else if (diffDays <= 90) {
      bucketsMinor.d61_90 += remMinor;
      byPartyMinor[partyKey].d61_90 += remMinor;
    } else {
      bucketsMinor.d90_plus += remMinor;
      byPartyMinor[partyKey].d90_plus += remMinor;
    }
    bucketsMinor.total += remMinor;
    byPartyMinor[partyKey].total += remMinor;
  }

  return {
    type,
    buckets: {
      current: fromMinor(bucketsMinor.current, baseCurrency),
      d31_60: fromMinor(bucketsMinor.d31_60, baseCurrency),
      d61_90: fromMinor(bucketsMinor.d61_90, baseCurrency),
      d90_plus: fromMinor(bucketsMinor.d90_plus, baseCurrency),
      total: fromMinor(bucketsMinor.total, baseCurrency),
    },
    parties: Object.values(byPartyMinor)
      .map((p) => ({
        partyId: p.partyId,
        partyName: p.partyName,
        current: fromMinor(p.current, baseCurrency),
        d31_60: fromMinor(p.d31_60, baseCurrency),
        d61_90: fromMinor(p.d61_90, baseCurrency),
        d90_plus: fromMinor(p.d90_plus, baseCurrency),
        total: fromMinor(p.total, baseCurrency),
      }))
      .sort((a, b) => b.total - a.total),
    docsCount: docs.length,
  };
}

// Fixed Custody Summary separating the 4 non-mixable balances accurately
export function getCustodySummary(tenantId: string, repId: string) {
  const baseCurrency = getTenantCurrency(tenantId);
  const cashMinor = getAccountBalanceMinor(tenantId, '1005', undefined, repId);
  const goodsMove = db.prepare('SELECT COALESCE(SUM(value),0) as v FROM moves WHERE tenant_id = ? AND loc = ?').get(tenantId, `cust:${repId}`) as {
    v: number;
  };
  const goodsMoveMinor = Math.round(Number(goodsMove.v || 0));
  const docs = db.prepare("SELECT kind, party_id, paid, remaining, total, source, currency, exchange_rate FROM docs WHERE tenant_id = ? AND rep_id = ? AND status = 'posted'").all(
    tenantId,
    repId,
  ) as Array<{ kind: string; party_id: string | null; paid: number; remaining: number; total: number; source: string | null; currency: string | null; exchange_rate: number | null }>;

  let invoiceCashPaidMinor = 0;
  let repSalesCreditMinor = 0;
  let repReceiptsMinor = 0;
  let repReturnsCreditMinor = 0;
  let expensesMinor = 0;
  let deliveriesMinor = 0;
  let reinforcementsMinor = 0;

  for (const d of docs) {
    const docCurr = d.currency || baseCurrency;
    const fx = Number(d.exchange_rate || 1) || 1;
    const paidBaseMinor = convertMinorForeignToBase(Math.round(Number(d.paid || 0)), fx, docCurr, baseCurrency);
    const remBaseMinor = convertMinorForeignToBase(Math.round(Number(d.remaining || 0)), fx, docCurr, baseCurrency);
    const totalBaseMinor = convertMinorForeignToBase(Math.round(Number(d.total || 0)), fx, docCurr, baseCurrency);

    if (d.kind === 'sale' || d.kind === 'pos') {
      invoiceCashPaidMinor += paidBaseMinor;
      repSalesCreditMinor += remBaseMinor;
    } else if ((d.kind === 'receipt' && d.party_id) || d.kind === 'installment_payment') {
      repReceiptsMinor += totalBaseMinor;
    } else if (d.kind === 'sale_return') {
      repReturnsCreditMinor += remBaseMinor;
    } else if (d.kind === 'expense' && d.source === 'custody') {
      expensesMinor += totalBaseMinor;
    } else if (d.kind === 'custody_deliver') {
      deliveriesMinor += totalBaseMinor;
    } else if (d.kind === 'custody_reinforce') {
      reinforcementsMinor += totalBaseMinor;
    }
  }

  const netReceivablesMinor = Math.max(0, repSalesCreditMinor - repReceiptsMinor - repReturnsCreditMinor);
  const owedToRepMinor = -getAccountBalanceMinor(tenantId, '2150', repId, repId);

  return {
    repId,
    cash: fromMinor(cashMinor, baseCurrency),
    goods: fromMinor(goodsMoveMinor, baseCurrency),
    ar: fromMinor(netReceivablesMinor, baseCurrency),
    reinforcements: fromMinor(reinforcementsMinor, baseCurrency),
    collectedTotal: fromMinor(invoiceCashPaidMinor + repReceiptsMinor, baseCurrency),
    expenses: fromMinor(expensesMinor, baseCurrency),
    deliveries: fromMinor(deliveriesMinor, baseCurrency),
    owedToRep: fromMinor(owedToRepMinor, baseCurrency),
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
      'INSERT INTO items (id, tenant_id, name, unit_name, unit_factor, is_service, price, cost, min_stock, active, created_at) VALUES (?, ?, ?, ?, 1, 0, ?, ?, 5, 1, ?)',
    ).run(itemId, qt, 'صنف اختباري', 'حبة', toMinor(100, 'SAR'), toMinor(60, 'SAR'), nowIso());

    const custId = uid();
    db.prepare('INSERT INTO parties (id, tenant_id, type, name, credit_limit, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      custId,
      qt,
      'customer',
      'عميل اختباري',
      toMinor(5000, 'SAR'),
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
      target_value: toMinor(300, 'SAR'),
      commission_rate: 2.5,
      return_policy: 'net_ex_tax' as const,
      notes: '',
    };
    const collTargetRow = { ...salesTargetRow, id: `${qt}:t-coll`, metric_type: 'collection_amount' as const, target_value: toMinor(500, 'SAR') };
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
      tgtId, qt, 'rep', repId, 'monthly', 'sales_amount', repBounds.periodKey, repBounds.startDate, repBounds.endDate, toMinor(1000, 'SAR'), 2.5, 'net_ex_tax', 'active', nowIso(), nowIso(),
    );
    db.prepare('INSERT INTO target_revisions (id, tenant_id, target_id, old_value, new_value, old_commission_rate, new_commission_rate, reason, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      uid(), qt, tgtId, toMinor(1000, 'SAR'), toMinor(1500, 'SAR'), 2.5, 3.0, 'رفع هدف الموسم', 'QA Runner', nowIso(),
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
    const whMovesSumRaw = (
      db.prepare("SELECT COALESCE(SUM(value), 0) as v FROM moves WHERE tenant_id = ? AND loc LIKE 'wh:%'").get(qt) as { v: number }
    ).v;
    const whMovesSum = fromMinor(whMovesSumRaw, 'SAR');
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
