import { fromMinor, toMinor } from './money.js';

export function hydratePartyRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    ...(typeof row.credit_limit === 'number' ? { credit_limit: fromMinor(row.credit_limit, baseCurrency) } : {}),
    ...(typeof row.opening === 'number' ? { opening: fromMinor(row.opening, baseCurrency) } : {}),
  };
}

export function hydrateItemRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    ...(typeof row.price === 'number' ? { price: fromMinor(row.price, baseCurrency) } : {}),
    ...(typeof row.cost === 'number' ? { cost: fromMinor(row.cost, baseCurrency) } : {}),
  };
}

export function hydrateMoveRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    ...(typeof row.cost === 'number' ? { cost: fromMinor(row.cost, baseCurrency) } : {}),
    ...(typeof row.value === 'number' ? { value: fromMinor(row.value, baseCurrency) } : {}),
  };
}

export function hydrateDocLines(rawLines: unknown, docCurrency: string, baseCurrency: string): Array<Record<string, unknown>> {
  let lines: unknown[] = [];
  if (Array.isArray(rawLines)) {
    lines = rawLines;
  } else if (typeof rawLines === 'string' && rawLines.trim()) {
    try {
      const parsed = JSON.parse(rawLines);
      if (Array.isArray(parsed)) lines = parsed;
    } catch {
      lines = [];
    }
  }
  return lines.map((line) => {
    if (!line || typeof line !== 'object') return line as Record<string, unknown>;
    const l = { ...(line as Record<string, unknown>) };
    if (typeof l.price === 'number') l.price = fromMinor(l.price, docCurrency);
    if (typeof l.discount === 'number') l.discount = fromMinor(l.discount, docCurrency);
    if (typeof l.cost === 'number') l.cost = fromMinor(l.cost, baseCurrency);
    return l;
  });
}

export function dehydrateDocLines(rawLines: unknown, docCurrency: string, baseCurrency: string): Array<Record<string, unknown>> {
  if (!Array.isArray(rawLines)) return [];
  return rawLines.map((line) => {
    if (!line || typeof line !== 'object') return line as Record<string, unknown>;
    const l = { ...(line as Record<string, unknown>) };
    if (typeof l.price === 'number' && Number.isFinite(l.price)) l.price = toMinor(l.price, docCurrency);
    if (typeof l.discount === 'number' && Number.isFinite(l.discount)) l.discount = toMinor(l.discount, docCurrency);
    if (typeof l.cost === 'number' && Number.isFinite(l.cost)) l.cost = toMinor(l.cost, baseCurrency);
    return l;
  });
}

export function hydrateDocRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  const docCurr = typeof row.currency === 'string' && row.currency ? row.currency : baseCurrency;
  const out = { ...row } as Record<string, unknown>;
  if (typeof out.sub_total === 'number') out.sub_total = fromMinor(out.sub_total, docCurr);
  if (typeof out.tax_amount === 'number') out.tax_amount = fromMinor(out.tax_amount, docCurr);
  if (typeof out.total === 'number') out.total = fromMinor(out.total, docCurr);
  if (typeof out.paid === 'number') out.paid = fromMinor(out.paid, docCurr);
  if (typeof out.remaining === 'number') out.remaining = fromMinor(out.remaining, docCurr);
  if (typeof out.discount_amount === 'number') out.discount_amount = fromMinor(out.discount_amount, docCurr);
  if (out.discount_type !== 'percent' && typeof out.discount_value === 'number') {
    out.discount_value = fromMinor(out.discount_value, docCurr);
  }
  if (typeof out.base_total === 'number') out.base_total = fromMinor(out.base_total, baseCurrency);
  if (typeof out.cogs === 'number') out.cogs = fromMinor(out.cogs, baseCurrency);
  if (typeof out.lines_json === 'string') {
    out.lines_json = JSON.stringify(hydrateDocLines(out.lines_json, docCurr, baseCurrency));
  }
  return out as T;
}

export function hydrateJournalRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row } as Record<string, unknown>;
  if (typeof out.debit === 'number') out.debit = fromMinor(out.debit, baseCurrency);
  if (typeof out.credit === 'number') out.credit = fromMinor(out.credit, baseCurrency);
  if (typeof out.lines_json === 'string') {
    try {
      const lines = JSON.parse(out.lines_json || '[]') as Array<Record<string, unknown>>;
      out.lines_json = JSON.stringify(
        lines.map((l) => ({
          ...l,
          ...(typeof l.debit === 'number' ? { debit: fromMinor(l.debit, baseCurrency) } : {}),
          ...(typeof l.credit === 'number' ? { credit: fromMinor(l.credit, baseCurrency) } : {}),
        })),
      );
    } catch {
      // keep raw
    }
  }
  return out as T;
}

export function hydrateEmployeeRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    ...(typeof row.salary === 'number' ? { salary: fromMinor(row.salary, baseCurrency) } : {}),
    ...(typeof row.allowance === 'number' ? { allowance: fromMinor(row.allowance, baseCurrency) } : {}),
  };
}

export function hydrateAssetRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    ...(typeof row.cost === 'number' ? { cost: fromMinor(row.cost, baseCurrency) } : {}),
    ...(typeof row.accum === 'number' ? { accum: fromMinor(row.accum, baseCurrency) } : {}),
  };
}

export function hydrateShiftRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    ...(typeof row.opening === 'number' ? { opening: fromMinor(row.opening, baseCurrency) } : {}),
    ...(typeof row.expected === 'number' ? { expected: fromMinor(row.expected, baseCurrency) } : {}),
    ...(typeof row.actual === 'number' ? { actual: fromMinor(row.actual, baseCurrency) } : {}),
    ...(typeof row.diff === 'number' ? { diff: fromMinor(row.diff, baseCurrency) } : {}),
  };
}

export function hydrateInstallmentRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row } as Record<string, unknown>;
  if (typeof out.total_amount === 'number') out.total_amount = fromMinor(out.total_amount, baseCurrency);
  if (typeof out.down_payment === 'number') out.down_payment = fromMinor(out.down_payment, baseCurrency);
  if (typeof out.schedule_json === 'string') {
    try {
      const sched = JSON.parse(out.schedule_json || '[]') as Array<Record<string, unknown>>;
      out.schedule_json = JSON.stringify(
        sched.map((s) => ({
          ...s,
          ...(typeof s.amount === 'number' ? { amount: fromMinor(s.amount, baseCurrency) } : {}),
          ...(typeof s.paid === 'number' ? { paid: fromMinor(s.paid, baseCurrency) } : {}),
        })),
      );
    } catch {
      // keep raw
    }
  }
  return out as T;
}

export function hydratePayloadJson(rawPayload: unknown, docCurrency: string, baseCurrency: string): Record<string, unknown> {
  if (!rawPayload || typeof rawPayload !== 'object') return {};
  const p = { ...(rawPayload as Record<string, unknown>) };
  if (p.moneyUnit !== 'minor') return p;
  for (const k of ['amount', 'paid', 'expected', 'actual', 'salePrice', 'deduct', 'discountAmount']) {
    if (typeof p[k] === 'number') p[k] = fromMinor(p[k], docCurrency);
  }
  if (p.discountType !== 'percent' && typeof p.discountValue === 'number') {
    p.discountValue = fromMinor(p.discountValue, docCurrency);
  }
  for (const k of ['expectedCash', 'actualCash', 'cashVariance', 'expectedGoods', 'actualGoods', 'goodsVariance']) {
    if (typeof p[k] === 'number') p[k] = fromMinor(p[k], baseCurrency);
  }
  if (Array.isArray(p.lines)) {
    p.lines = hydrateDocLines(p.lines, docCurrency, baseCurrency);
  }
  delete p.moneyUnit;
  return p;
}

export function dehydratePayloadJson(rawPayload: unknown, docCurrency: string, baseCurrency: string): Record<string, unknown> {
  if (!rawPayload || typeof rawPayload !== 'object') return {};
  const p = { ...(rawPayload as Record<string, unknown>) };
  if (p.moneyUnit === 'minor') return p;
  for (const k of ['amount', 'paid', 'expected', 'actual', 'salePrice', 'deduct', 'discountAmount']) {
    if (typeof p[k] === 'number' && Number.isFinite(p[k])) p[k] = toMinor(p[k], docCurrency);
  }
  if (p.discountType !== 'percent' && typeof p.discountValue === 'number' && Number.isFinite(p.discountValue)) {
    p.discountValue = toMinor(p.discountValue, docCurrency);
  }
  for (const k of ['expectedCash', 'actualCash', 'cashVariance', 'expectedGoods', 'actualGoods', 'goodsVariance']) {
    if (typeof p[k] === 'number' && Number.isFinite(p[k])) p[k] = toMinor(p[k], baseCurrency);
  }
  if (Array.isArray(p.lines)) {
    p.lines = dehydrateDocLines(p.lines, docCurrency, baseCurrency);
  }
  p.moneyUnit = 'minor';
  return p;
}

export function hydrateApprovalRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row } as Record<string, unknown>;
  let docCurr = baseCurrency;
  if (typeof out.doc_payload_json === 'string') {
    try {
      const parsed = JSON.parse(out.doc_payload_json || '{}') as Record<string, unknown>;
      if (typeof parsed.currency === 'string' && parsed.currency) docCurr = parsed.currency;
      out.doc_payload_json = JSON.stringify(hydratePayloadJson(parsed, docCurr, baseCurrency));
    } catch {
      // keep raw
    }
  }
  if (typeof out.amount === 'number') out.amount = fromMinor(out.amount, docCurr);
  return out as T;
}

export function hydrateRecurringRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row } as Record<string, unknown>;
  if (typeof out.amount === 'number') out.amount = fromMinor(out.amount, baseCurrency);
  if (typeof out.lines_json === 'string') {
    out.lines_json = JSON.stringify(hydrateDocLines(out.lines_json, baseCurrency, baseCurrency));
  }
  return out as T;
}

const CUSTODY_MONEY_COLS = [
  'opening_cash',
  'cash_collected',
  'cash_delivered',
  'cash_expenses',
  'cash_expected',
  'cash_actual',
  'cash_variance',
  'opening_goods_val',
  'goods_loaded_val',
  'goods_sold_cost',
  'goods_returned_val',
  'goods_expected_val',
  'goods_actual_val',
  'goods_variance_val',
];

export function hydrateCustodySettlementRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row } as Record<string, unknown>;
  for (const col of CUSTODY_MONEY_COLS) {
    if (typeof out[col] === 'number') out[col] = fromMinor(out[col], baseCurrency);
  }
  return out as T;
}

export function hydrateDailyCloseRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    ...(typeof row.cash_actual === 'number' ? { cash_actual: fromMinor(row.cash_actual, baseCurrency) } : {}),
    ...(typeof row.cash_expected === 'number' ? { cash_expected: fromMinor(row.cash_expected, baseCurrency) } : {}),
    ...(typeof row.cash_variance === 'number' ? { cash_variance: fromMinor(row.cash_variance, baseCurrency) } : {}),
  };
}

export function hydrateBankReconcileRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    ...(typeof row.statement_balance === 'number' ? { statement_balance: fromMinor(row.statement_balance, baseCurrency) } : {}),
    ...(typeof row.book_balance === 'number' ? { book_balance: fromMinor(row.book_balance, baseCurrency) } : {}),
    ...(typeof row.difference === 'number' ? { difference: fromMinor(row.difference, baseCurrency) } : {}),
  };
}

export function hydrateCostHistoryRow<T extends Record<string, unknown>>(row: T, baseCurrency: string): T {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    ...(typeof row.previous_cost === 'number' ? { previous_cost: fromMinor(row.previous_cost, baseCurrency) } : {}),
    ...(typeof row.new_cost === 'number' ? { new_cost: fromMinor(row.new_cost, baseCurrency) } : {}),
  };
}

export function normalizeBackupTablesToMinor(
  tablesSource: Record<string, unknown>,
  baseCurrency: string,
  alreadyMinor: boolean,
): Record<string, unknown> {
  if (alreadyMinor) return tablesSource;
  const clone: Record<string, unknown> = { ...tablesSource };
  const mapTable = (name: string, fn: (row: Record<string, unknown>) => Record<string, unknown>) => {
    const arr = clone[name];
    if (!Array.isArray(arr)) return;
    clone[name] = arr.map((r) => (r && typeof r === 'object' ? fn({ ...(r as Record<string, unknown>) }) : r));
  };

  mapTable('parties', (r) => ({
    ...r,
    ...(typeof r.credit_limit === 'number' ? { credit_limit: toMinor(r.credit_limit, baseCurrency) } : {}),
    ...(typeof r.opening === 'number' ? { opening: toMinor(r.opening, baseCurrency) } : {}),
  }));
  mapTable('items', (r) => ({
    ...r,
    ...(typeof r.price === 'number' ? { price: toMinor(r.price, baseCurrency) } : {}),
    ...(typeof r.cost === 'number' ? { cost: toMinor(r.cost, baseCurrency) } : {}),
  }));
  mapTable('docs', (r) => {
    const dc = typeof r.currency === 'string' && r.currency ? r.currency : baseCurrency;
    const out = { ...r };
    for (const k of ['sub_total', 'tax_amount', 'total', 'paid', 'remaining', 'discount_amount']) {
      if (typeof out[k] === 'number') out[k] = toMinor(out[k], dc);
    }
    if (out.discount_type !== 'percent' && typeof out.discount_value === 'number') {
      out.discount_value = toMinor(out.discount_value, dc);
    }
    for (const k of ['base_total', 'cogs']) {
      if (typeof out[k] === 'number') out[k] = toMinor(out[k], baseCurrency);
    }
    if (typeof out.lines_json === 'string') {
      try {
        const parsed = JSON.parse(out.lines_json || '[]');
        if (Array.isArray(parsed)) out.lines_json = JSON.stringify(dehydrateDocLines(parsed, dc, baseCurrency));
      } catch {
        // ignore
      }
    }
    return out;
  });
  mapTable('moves', (r) => ({
    ...r,
    ...(typeof r.cost === 'number' ? { cost: toMinor(r.cost, baseCurrency) } : {}),
    ...(typeof r.value === 'number' ? { value: toMinor(r.value, baseCurrency) } : {}),
  }));
  mapTable('journals', (r) => {
    const out = { ...r };
    if (typeof out.debit === 'number') out.debit = toMinor(out.debit, baseCurrency);
    if (typeof out.credit === 'number') out.credit = toMinor(out.credit, baseCurrency);
    if (typeof out.lines_json === 'string') {
      try {
        const lines = JSON.parse(out.lines_json || '[]') as Array<Record<string, unknown>>;
        out.lines_json = JSON.stringify(
          lines.map((l) => ({
            ...l,
            ...(typeof l.debit === 'number' ? { debit: toMinor(l.debit, baseCurrency) } : {}),
            ...(typeof l.credit === 'number' ? { credit: toMinor(l.credit, baseCurrency) } : {}),
          })),
        );
      } catch {
        // ignore
      }
    }
    return out;
  });
  mapTable('approvals', (r) => {
    const out = { ...r };
    let docCurr = baseCurrency;
    if (typeof out.doc_payload_json === 'string') {
      try {
        const p = JSON.parse(out.doc_payload_json || '{}') as Record<string, unknown>;
        if (typeof p.currency === 'string' && p.currency) docCurr = p.currency;
        out.doc_payload_json = JSON.stringify(dehydratePayloadJson(p, docCurr, baseCurrency));
      } catch {
        // ignore
      }
    }
    if (typeof out.amount === 'number') out.amount = toMinor(out.amount, docCurr);
    return out;
  });
  mapTable('employees', (r) => ({
    ...r,
    ...(typeof r.salary === 'number' ? { salary: toMinor(r.salary, baseCurrency) } : {}),
    ...(typeof r.allowance === 'number' ? { allowance: toMinor(r.allowance, baseCurrency) } : {}),
  }));
  mapTable('assets', (r) => ({
    ...r,
    ...(typeof r.cost === 'number' ? { cost: toMinor(r.cost, baseCurrency) } : {}),
    ...(typeof r.accum === 'number' ? { accum: toMinor(r.accum, baseCurrency) } : {}),
  }));
  mapTable('shifts', (r) => ({
    ...r,
    ...(typeof r.opening === 'number' ? { opening: toMinor(r.opening, baseCurrency) } : {}),
    ...(typeof r.expected === 'number' ? { expected: toMinor(r.expected, baseCurrency) } : {}),
    ...(typeof r.actual === 'number' ? { actual: toMinor(r.actual, baseCurrency) } : {}),
    ...(typeof r.diff === 'number' ? { diff: toMinor(r.diff, baseCurrency) } : {}),
  }));
  mapTable('installments', (r) => {
    const out = { ...r };
    if (typeof out.total_amount === 'number') out.total_amount = toMinor(out.total_amount, baseCurrency);
    if (typeof out.down_payment === 'number') out.down_payment = toMinor(out.down_payment, baseCurrency);
    if (typeof out.schedule_json === 'string') {
      try {
        const sched = JSON.parse(out.schedule_json || '[]') as Array<Record<string, unknown>>;
        out.schedule_json = JSON.stringify(
          sched.map((s) => ({
            ...s,
            ...(typeof s.amount === 'number' ? { amount: toMinor(s.amount, baseCurrency) } : {}),
            ...(typeof s.paid === 'number' ? { paid: toMinor(s.paid, baseCurrency) } : {}),
          })),
        );
      } catch {
        // ignore
      }
    }
    return out;
  });
  mapTable('commission_tiers', (r) => ({
    ...r,
    ...(typeof r.bonus_fixed === 'number' ? { bonus_fixed: toMinor(r.bonus_fixed, baseCurrency) } : {}),
  }));
  mapTable('recurring_templates', (r) => {
    const out = { ...r };
    if (typeof out.amount === 'number') out.amount = toMinor(out.amount, baseCurrency);
    if (typeof out.lines_json === 'string') {
      try {
        const parsed = JSON.parse(out.lines_json || '[]');
        if (Array.isArray(parsed)) out.lines_json = JSON.stringify(dehydrateDocLines(parsed, baseCurrency, baseCurrency));
      } catch {
        // ignore
      }
    }
    return out;
  });
  mapTable('daily_closes', (r) => ({
    ...r,
    ...(typeof r.cash_actual === 'number' ? { cash_actual: toMinor(r.cash_actual, baseCurrency) } : {}),
    ...(typeof r.cash_expected === 'number' ? { cash_expected: toMinor(r.cash_expected, baseCurrency) } : {}),
    ...(typeof r.cash_variance === 'number' ? { cash_variance: toMinor(r.cash_variance, baseCurrency) } : {}),
  }));
  mapTable('custody_settlements', (r) => {
    const out = { ...r };
    for (const col of CUSTODY_MONEY_COLS) {
      if (typeof out[col] === 'number') out[col] = toMinor(out[col], baseCurrency);
    }
    return out;
  });
  mapTable('bank_reconciliations', (r) => ({
    ...r,
    ...(typeof r.statement_balance === 'number' ? { statement_balance: toMinor(r.statement_balance, baseCurrency) } : {}),
    ...(typeof r.book_balance === 'number' ? { book_balance: toMinor(r.book_balance, baseCurrency) } : {}),
    ...(typeof r.difference === 'number' ? { difference: toMinor(r.difference, baseCurrency) } : {}),
  }));
  mapTable('cost_history', (r) => ({
    ...r,
    ...(typeof r.previous_cost === 'number' ? { previous_cost: toMinor(r.previous_cost, baseCurrency) } : {}),
    ...(typeof r.new_cost === 'number' ? { new_cost: toMinor(r.new_cost, baseCurrency) } : {}),
  }));
  mapTable('rules', (r) => ({
    ...r,
    ...(r.kind === 'overdue_debt' && typeof r.threshold === 'number' ? { threshold: toMinor(r.threshold, baseCurrency) } : {}),
  }));
  const monetaryTargetIds = new Set<string>();
  if (Array.isArray(clone.sales_targets)) {
    for (const st of clone.sales_targets as Array<Record<string, unknown>>) {
      if (st && (st.metric_type === 'sales_amount' || st.metric_type === 'collection_amount') && typeof st.id === 'string') {
        monetaryTargetIds.add(st.id);
      }
    }
  }
  mapTable('sales_targets', (r) => ({
    ...r,
    ...((r.metric_type === 'sales_amount' || r.metric_type === 'collection_amount') && typeof r.target_value === 'number'
      ? { target_value: toMinor(r.target_value, baseCurrency) }
      : {}),
  }));
  mapTable('target_revisions', (r) => ({
    ...r,
    ...(typeof r.target_id === 'string' && monetaryTargetIds.has(r.target_id)
      ? {
          ...(typeof r.old_value === 'number' ? { old_value: toMinor(r.old_value, baseCurrency) } : {}),
          ...(typeof r.new_value === 'number' ? { new_value: toMinor(r.new_value, baseCurrency) } : {}),
        }
      : {}),
  }));
  mapTable('scanned_docs', (r) => {
    const curr = typeof r.currency === 'string' && r.currency ? r.currency : baseCurrency;
    const out = { ...r };
    for (const k of ['subtotal', 'tax_amount', 'total']) {
      if (typeof out[k] === 'number') out[k] = toMinor(out[k], curr);
    }
    if (typeof out.extracted_json === 'string') {
      try {
        const ext = JSON.parse(out.extracted_json || '{}') as Record<string, unknown>;
        if (typeof ext.subtotal === 'number') ext.subtotal = toMinor(ext.subtotal, curr);
        if (typeof ext.taxAmount === 'number') ext.taxAmount = toMinor(ext.taxAmount, curr);
        if (typeof ext.total === 'number') ext.total = toMinor(ext.total, curr);
        if (Array.isArray(ext.itemsSummary)) {
          ext.itemsSummary = ext.itemsSummary.map((it) => {
            if (!it || typeof it !== 'object') return it;
            const o = { ...(it as Record<string, unknown>) };
            if (typeof o.price === 'number') o.price = toMinor(o.price, curr);
            return o;
          });
        }
        out.extracted_json = JSON.stringify(ext);
      } catch {
        // ignore
      }
    }
    return out;
  });
  mapTable('price_batches', (r) => {
    const out = { ...r };
    if (out.mode === 'amount' && typeof out.amount === 'number') {
      out.amount = toMinor(out.amount, baseCurrency);
    }
    if (typeof out.items_json === 'string') {
      try {
        const itemsArr = JSON.parse(out.items_json || '[]') as Array<Record<string, unknown>>;
        if (Array.isArray(itemsArr)) {
          out.items_json = JSON.stringify(
            itemsArr.map((it) => ({
              ...it,
              ...(typeof it.oldValue === 'number' ? { oldValue: toMinor(it.oldValue, baseCurrency) } : {}),
              ...(typeof it.newValue === 'number' ? { newValue: toMinor(it.newValue, baseCurrency) } : {}),
            })),
          );
        }
      } catch {
        // ignore
      }
    }
    return out;
  });

  return clone;
}

