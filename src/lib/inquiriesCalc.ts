/**
 * Pure calculation helpers for InquiriesView (ORV-148).
 * Extracted so business filters, totals, and statement balances can be unit-tested in Node.
 */

export interface InquiryAccountLike {
  code: string;
  balance?: number;
}

export interface InquiryDocLike {
  id?: string;
  kind: string;
  status: string;
  date: string;
  party_id?: string | null;
  pay_method?: string;
  source?: string | null;
  total?: number;
  paid?: number;
  discount_amount?: number | null;
  lines_json?: string | null;
}

export function isCashBankAccountCode(code: string): boolean {
  const c = String(code || '').trim();
  return c === '1000' || c === '1005' || c === '1010' || c.startsWith('100') || c.startsWith('101');
}

export function computeCashAndBankBalance(accounts: InquiryAccountLike[]): number {
  return accounts
    .filter((a) => isCashBankAccountCode(a.code))
    .reduce((sum, a) => sum + Number(a.balance || 0), 0);
}

export function computeDocDiscountAmount(doc: InquiryDocLike): number {
  const invDisc = Number(doc.discount_amount || 0);
  if (invDisc > 0) return invDisc;
  try {
    const lines = JSON.parse(doc.lines_json || '[]') as Array<{ discount?: number }>;
    return lines.reduce((sum, l) => sum + Number(l.discount || 0), 0);
  } catch {
    return 0;
  }
}

export function labelPayMethodAr(method?: string): string {
  if (method === 'credit') return 'آجل';
  if (method === 'bank') return 'تحويل بنكي';
  if (method === 'card') return 'بطاقة / مدى';
  if (method === 'partial') return 'جزئي';
  return 'نقدي';
}

export function computeDocCashAmount(doc: InquiryDocLike): number {
  if (
    doc.kind === 'sale' ||
    doc.kind === 'pos' ||
    doc.kind === 'purchase' ||
    doc.kind === 'sale_return' ||
    doc.kind === 'purchase_return'
  ) {
    return Math.max(0, Number(doc.paid || 0));
  }
  return Math.max(0, Number(doc.total || 0));
}

export function isCashMovementIncluded(
  doc: InquiryDocLike,
  opts: { mode: 'all' | 'cash' | 'bank'; showIn: boolean; showOut: boolean },
  inKinds: Set<string>,
  outKinds: Set<string>,
): boolean {
  if (doc.status !== 'posted') return false;
  if (doc.kind === 'expense' && (doc.source === 'personal' || doc.source === 'rep_paid')) return false;
  if (doc.kind === 'transfer') return opts.showIn || opts.showOut;
  if (doc.pay_method === 'credit') return false;

  const isBankDoc =
    doc.pay_method === 'bank' ||
    doc.pay_method === 'card' ||
    (doc.kind === 'expense' && doc.source === 'bank');
  const isCashDoc =
    !isBankDoc && (doc.pay_method === 'cash' || doc.pay_method === 'partial' || !doc.pay_method);

  if (opts.mode === 'cash' && !isCashDoc) return false;
  if (opts.mode === 'bank' && !isBankDoc) return false;

  const isIn = inKinds.has(doc.kind);
  const isOut = outKinds.has(doc.kind);
  if (!opts.showIn && isIn) return false;
  if (!opts.showOut && isOut) return false;
  if (!isIn && !isOut) return false;

  return computeDocCashAmount(doc) > 0;
}

export function computePartyDocDelta(doc: InquiryDocLike, isSupplier: boolean): number {
  if (!isSupplier) {
    const isDebit = doc.kind === 'sale' || doc.kind === 'pos' || doc.kind === 'installment';
    const isCredit = doc.kind === 'receipt' || doc.kind === 'installment_payment' || doc.kind === 'sale_return';
    let delta = isDebit ? Number(doc.total || 0) : isCredit ? -Number(doc.total || 0) : 0;
    if ((doc.kind === 'sale' || doc.kind === 'pos') && Number(doc.paid || 0) > 0) {
      delta -= Number(doc.paid || 0);
    }
    if (doc.kind === 'sale_return' && Number(doc.paid || 0) > 0) {
      delta += Number(doc.paid || 0);
    }
    return delta;
  }
  const isCredit = doc.kind === 'purchase';
  const isDebit = doc.kind === 'payment' || doc.kind === 'purchase_return';
  let delta = isCredit ? Number(doc.total || 0) : isDebit ? -Number(doc.total || 0) : 0;
  if (doc.kind === 'purchase' && Number(doc.paid || 0) > 0) {
    delta -= Number(doc.paid || 0);
  }
  if (doc.kind === 'purchase_return' && Number(doc.paid || 0) > 0) {
    delta += Number(doc.paid || 0);
  }
  return delta;
}

export function computePartyOpeningAsOf(
  baseOpening: number,
  partyId: string,
  allDocs: InquiryDocLike[],
  dateFrom: string,
  isSupplier: boolean,
): number {
  if (!dateFrom) return Number(baseOpening || 0);
  let bal = Number(baseOpening || 0);
  for (const d of allDocs) {
    if (d.status !== 'posted' || d.party_id !== partyId) continue;
    const docDate = String(d.date || '').slice(0, 10);
    if (docDate && docDate < dateFrom) {
      bal += computePartyDocDelta(d, isSupplier);
    }
  }
  return bal;
}
