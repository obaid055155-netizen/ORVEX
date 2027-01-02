import { db, getTenantCurrency, nowIso, r2, todayIso, uid } from './db.js';
import { getTenantSettings } from './accounting.js';
import { convertMinorForeignToBase, fromMinor, roundMoneyMajor, roundQty } from './money.js';
import type {
  CommissionTier,
  LeaveRow,
  TargetEvaluation,
  TargetMetric,
  TargetPeriod,
  TargetReturnPolicy,
  TargetRevisionRow,
  TargetScope,
  TenantSettings,
} from '../src/shared/types.js';

export function resolvePeriodBounds(periodType: TargetPeriod, refDate = todayIso()): { periodKey: string; startDate: string; endDate: string } {
  const dt = new Date(`${refDate}T00:00:00Z`);
  if (periodType === 'daily') {
    return { periodKey: refDate, startDate: refDate, endDate: refDate };
  }
  if (periodType === 'weekly') {
    const day = dt.getUTCDay(); // 0 Sun .. 6 Sat
    const diffToSat = (day + 1) % 7;
    const start = new Date(dt);
    start.setUTCDate(dt.getUTCDate() - diffToSat);
    const end = new Date(start);
    end.setUTCDate(start.getUTCDate() + 6);
    const s = start.toISOString().slice(0, 10);
    const e = end.toISOString().slice(0, 10);
    return { periodKey: `${s}..${e}`, startDate: s, endDate: e };
  }
  if (periodType === 'yearly') {
    const y = refDate.slice(0, 4);
    return { periodKey: y, startDate: `${y}-01-01`, endDate: `${y}-12-31` };
  }
  // monthly
  const ym = refDate.slice(0, 7);
  const [yNum, mNum] = ym.split('-').map(Number);
  const lastDay = new Date(Date.UTC(yNum, mNum, 0)).getUTCDate();
  return { periodKey: ym, startDate: `${ym}-01`, endDate: `${ym}-${String(lastDay).padStart(2, '0')}` };
}

export function computeWorkingDaysStats(
  startDate: string,
  endDate: string,
  asOfDate: string,
  workDays: number[],
  holidays: string[],
  repLeaves: Array<{ start_date: string; end_date: string }>,
): { totalWorkingDays: number; elapsedWorkingDays: number; remainingWorkingDays: number; repLeaveDays: number } {
  const holidaySet = new Set(holidays);
  const isLeave = (iso: string) => repLeaves.some((lv) => iso >= lv.start_date && iso <= lv.end_date);

  let totalWorkingDays = 0;
  let elapsedWorkingDays = 0;
  let remainingWorkingDays = 0;
  let repLeaveDays = 0;

  const cur = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  while (cur <= end) {
    const iso = cur.toISOString().slice(0, 10);
    const dow = cur.getUTCDay();
    if (workDays.includes(dow) && !holidaySet.has(iso)) {
      if (isLeave(iso)) {
        repLeaveDays += 1;
      } else {
        totalWorkingDays += 1;
        if (iso <= asOfDate) elapsedWorkingDays += 1;
        if (iso >= asOfDate) remainingWorkingDays += 1;
      }
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
  }

  return { totalWorkingDays, elapsedWorkingDays, remainingWorkingDays, repLeaveDays };
}

export function getCommissionTiers(tenantId: string): CommissionTier[] {
  const baseCurrency = getTenantCurrency(tenantId);
  const rows = db
    .prepare('SELECT * FROM commission_tiers WHERE tenant_id = ? AND active = 1 ORDER BY min_pct ASC')
    .all(tenantId) as Array<{
    id: string;
    name: string;
    min_pct: number;
    max_pct: number;
    rate_pct: number;
    bonus_fixed: number;
    bonus_rate_pct: number;
    active: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    minPct: r.min_pct,
    maxPct: r.max_pct,
    ratePct: r.rate_pct,
    bonusFixed: fromMinor(Math.round(Number(r.bonus_fixed || 0)), baseCurrency),
    bonusRatePct: r.bonus_rate_pct,
    active: Boolean(r.active),
  }));
}

export function evaluateTargetRecord(
  tenantId: string,
  row: {
    id: string;
    scope_type: TargetScope;
    rep_id: string | null;
    branch_id: string | null;
    period_type: TargetPeriod;
    metric_type: TargetMetric;
    period_key: string;
    start_date: string;
    end_date: string;
    target_value: number;
    commission_rate: number;
    return_policy: TargetReturnPolicy;
    notes: string;
  },
  settings: TenantSettings,
  tiers: CommissionTier[],
  asOfDate = todayIso(),
): TargetEvaluation {
  const workDays = settings.workDays && settings.workDays.length > 0 ? settings.workDays : [0, 1, 2, 3, 4, 6];
  const holidays = settings.holidays || [];

  const repLeaves = row.rep_id
    ? (db
        .prepare('SELECT start_date, end_date FROM leaves WHERE tenant_id = ? AND employee_id = ? AND approved = 1')
        .all(tenantId, row.rep_id) as Array<{ start_date: string; end_date: string }>)
    : [];

  const wdStats = computeWorkingDaysStats(row.start_date, row.end_date, asOfDate, workDays, holidays, repLeaves);

  let sql = "SELECT * FROM docs WHERE tenant_id = ? AND status = 'posted' AND date >= ? AND date <= ?";
  const params: unknown[] = [tenantId, row.start_date, row.end_date];
  if (row.scope_type === 'rep' && row.rep_id) {
    sql += ' AND rep_id = ?';
    params.push(row.rep_id);
  } else if (row.scope_type === 'branch' && row.branch_id) {
    sql += ' AND branch_id = ?';
    params.push(row.branch_id);
  }

  const baseCurrency = settings.currency || getTenantCurrency(tenantId);
  const docs = db.prepare(sql).all(...params) as Array<{
    id: string;
    kind: string;
    party_id: string | null;
    currency: string | null;
    sub_total: number;
    tax_amount: number;
    total: number;
    base_total: number;
    paid: number;
    exchange_rate: number;
    tax_mode: string;
    lines_json: string;
  }>;

  let achievedValue = 0;
  let returnsDeducted = 0;

  const includeTax = row.return_policy === 'gross_with_tax';
  const deductReturns = row.return_policy !== 'gross_with_tax' && row.return_policy !== 'gross_ex_tax';

  const docAmountInBaseMinor = (d: (typeof docs)[number]): number => {
    const docCurr = d.currency || baseCurrency;
    const fx = Number(d.exchange_rate || 1) || 1;
    if (includeTax) {
      const baseTot = Math.round(Number(d.base_total || 0));
      if (baseTot !== 0) return baseTot;
      return convertMinorForeignToBase(Math.round(Number(d.total || 0)), fx, docCurr, baseCurrency);
    }
    const subMinor = Math.round(Number(d.sub_total || 0));
    const taxMinor = Math.round(Number(d.tax_amount || 0));
    const netLocalMinor = d.tax_mode === 'inclusive' ? subMinor - taxMinor : subMinor;
    return convertMinorForeignToBase(netLocalMinor, fx, docCurr, baseCurrency);
  };

  if (row.metric_type === 'sales_amount') {
    const grossSalesMinor = docs
      .filter((d) => d.kind === 'sale' || d.kind === 'pos')
      .reduce((s, d) => s + docAmountInBaseMinor(d), 0);
    const returnsAmtMinor = docs
      .filter((d) => d.kind === 'sale_return')
      .reduce((s, d) => s + docAmountInBaseMinor(d), 0);
    const returnsDeductedMinor = deductReturns ? returnsAmtMinor : 0;
    returnsDeducted = fromMinor(returnsDeductedMinor, baseCurrency);
    achievedValue = fromMinor(Math.max(0, grossSalesMinor - returnsDeductedMinor), baseCurrency);
  } else if (row.metric_type === 'collection_amount') {
    // Strictly cash/bank collections without double-counting receipts already linked into sale.paid
    const saleDocs = docs.filter((d) => d.kind === 'sale' || d.kind === 'pos');
    const linkedBySaleMinor = new Map<string, number>();
    if (saleDocs.length > 0) {
      const saleIds = saleDocs.map((d) => d.id);
      const placeholders = saleIds.map(() => '?').join(',');
      const linkedRows = db
        .prepare(
          `SELECT orig_doc_id, COALESCE(SUM(base_total), 0) as sum_base FROM docs WHERE tenant_id = ? AND status = 'posted' AND kind = 'receipt' AND orig_doc_id IN (${placeholders}) GROUP BY orig_doc_id`,
        )
        .all(tenantId, ...saleIds) as Array<{ orig_doc_id: string; sum_base: number }>;
      for (const lr of linkedRows) linkedBySaleMinor.set(lr.orig_doc_id, Math.round(Number(lr.sum_base || 0)));
    }
    const receiptsSumMinor = docs
      .filter((d) => d.kind === 'receipt' || d.kind === 'installment_payment')
      .reduce((s, d) => {
        const docCurr = d.currency || baseCurrency;
        const fx = Number(d.exchange_rate || 1) || 1;
        const baseTot = Math.round(Number(d.base_total || 0));
        return s + (baseTot !== 0 ? baseTot : convertMinorForeignToBase(Math.round(Number(d.total || 0)), fx, docCurr, baseCurrency));
      }, 0);
    const cashSalesSumMinor = saleDocs.reduce((s, d) => {
      const docCurr = d.currency || baseCurrency;
      const fx = Number(d.exchange_rate || 1) || 1;
      const paidBaseMinor = convertMinorForeignToBase(Math.round(Number(d.paid || 0)), fx, docCurr, baseCurrency);
      const linkedBaseMinor = linkedBySaleMinor.get(d.id) || 0;
      return s + Math.max(0, paidBaseMinor - linkedBaseMinor);
    }, 0);
    const cashReturnRefundsMinor = deductReturns
      ? docs
          .filter((d) => d.kind === 'sale_return')
          .reduce((s, d) => {
            const docCurr = d.currency || baseCurrency;
            const fx = Number(d.exchange_rate || 1) || 1;
            return s + convertMinorForeignToBase(Math.round(Number(d.paid || 0)), fx, docCurr, baseCurrency);
          }, 0)
      : 0;
    returnsDeducted = fromMinor(cashReturnRefundsMinor, baseCurrency);
    achievedValue = fromMinor(Math.max(0, receiptsSumMinor + cashSalesSumMinor - cashReturnRefundsMinor), baseCurrency);
  } else if (row.metric_type === 'invoice_count') {
    achievedValue = docs.filter((d) => d.kind === 'sale' || d.kind === 'pos').length;
  } else if (row.metric_type === 'customer_count') {
    const distinctParties = new Set(docs.filter((d) => (d.kind === 'sale' || d.kind === 'pos') && d.party_id).map((d) => d.party_id));
    achievedValue = distinctParties.size;
  } else if (row.metric_type === 'item_qty') {
    let qtySold = 0;
    let qtyRet = 0;
    for (const d of docs) {
      if (!['sale', 'pos', 'sale_return'].includes(d.kind)) continue;
      const lines = JSON.parse(d.lines_json || '[]') as Array<{ qty?: number; unitFactor?: number }>;
      const q = lines.reduce((s, l) => s + roundQty((l.qty || 0) * (l.unitFactor || 1)), 0);
      if (d.kind === 'sale_return') qtyRet = roundQty(qtyRet + q);
      else qtySold = roundQty(qtySold + q);
    }
    returnsDeducted = deductReturns ? roundQty(qtyRet) : 0;
    achievedValue = roundQty(Math.max(0, qtySold - returnsDeducted));
  }

  const monetary = row.metric_type === 'sales_amount' || row.metric_type === 'collection_amount';
  const targetValue = monetary ? fromMinor(Math.round(Number(row.target_value || 0)), baseCurrency) : roundQty(Number(row.target_value || 0));
  const remainingValue = monetary ? roundMoneyMajor(Math.max(0, targetValue - achievedValue), baseCurrency) : roundQty(Math.max(0, targetValue - achievedValue));
  const surplusValue = monetary ? roundMoneyMajor(Math.max(0, achievedValue - targetValue), baseCurrency) : roundQty(Math.max(0, achievedValue - targetValue));
  const completionPct = targetValue > 0 ? Math.round((achievedValue / targetValue) * 1000) / 10 : 0;

  const requiredDaily =
    wdStats.remainingWorkingDays > 0
      ? monetary
        ? roundMoneyMajor(remainingValue / wdStats.remainingWorkingDays, baseCurrency)
        : r2(remainingValue / wdStats.remainingWorkingDays)
      : remainingValue;
  const actualDailyAvg =
    wdStats.elapsedWorkingDays > 0
      ? monetary
        ? roundMoneyMajor(achievedValue / wdStats.elapsedWorkingDays, baseCurrency)
        : r2(achievedValue / wdStats.elapsedWorkingDays)
      : achievedValue;
  const forecastValue = monetary ? roundMoneyMajor(actualDailyAvg * wdStats.totalWorkingDays, baseCurrency) : r2(actualDailyAvg * wdStats.totalWorkingDays);

  const expectedPct = wdStats.totalWorkingDays > 0 ? (wdStats.elapsedWorkingDays / wdStats.totalWorkingDays) * 100 : 100;
  let paceStatus: 'ahead' | 'on_track' | 'behind' = 'on_track';
  if (achievedValue >= targetValue || completionPct >= expectedPct + 5) {
    paceStatus = 'ahead';
  } else if (completionPct < expectedPct - 8 && wdStats.elapsedWorkingDays > 0) {
    paceStatus = 'behind';
  }

  const matchedTier = tiers.find((t) => completionPct >= t.minPct && completionPct <= t.maxPct) || tiers[tiers.length - 1];
  const appliedRate = matchedTier ? matchedTier.ratePct : row.commission_rate || settings.commissionRate || 2.5;
  const tierName = matchedTier ? matchedTier.name : `نسبة ثابتة (${appliedRate}%)`;

  const baseCommission = monetary ? roundMoneyMajor((achievedValue * appliedRate) / 100, baseCurrency) : 0;
  const overAchieveBonus =
    surplusValue > 0 && monetary
      ? roundMoneyMajor((surplusValue * (matchedTier?.bonusRatePct || settings.targetPolicy?.overAchieveBonusPct || 0)) / 100 + (matchedTier?.bonusFixed || 0), baseCurrency)
      : completionPct >= 100 && matchedTier
        ? roundMoneyMajor(matchedTier.bonusFixed, baseCurrency)
        : 0;
  const totalCommission = roundMoneyMajor(baseCommission + overAchieveBonus, baseCurrency);

  let repName = row.scope_type === 'team' ? 'الفريق بالكامل' : 'الفرع الرئيسي';
  if (row.rep_id) {
    const emp = db.prepare('SELECT name FROM employees WHERE id = ? AND tenant_id = ?').get(row.rep_id, tenantId) as { name: string } | undefined;
    repName = emp?.name || row.rep_id;
  }

  return {
    id: row.id,
    scopeType: row.scope_type,
    repId: row.rep_id,
    repName,
    branchId: row.branch_id,
    periodType: row.period_type,
    metricType: row.metric_type,
    periodKey: row.period_key,
    startDate: row.start_date,
    endDate: row.end_date,
    targetValue,
    achievedValue,
    returnsDeducted,
    remainingValue,
    surplusValue,
    completionPct,
    totalWorkingDays: wdStats.totalWorkingDays,
    elapsedWorkingDays: wdStats.elapsedWorkingDays,
    remainingWorkingDays: wdStats.remainingWorkingDays,
    repLeaveDays: wdStats.repLeaveDays,
    requiredDaily,
    actualDailyAvg,
    paceStatus,
    forecastValue,
    commissionRate: appliedRate,
    matchedTierName: tierName,
    baseCommission,
    overAchieveBonus,
    totalCommission,
    returnPolicy: row.return_policy,
    notes: row.notes || '',
  };
}

export function getTenantTargetsBundle(tenantId: string, scopeRepId?: string | null, scopeBranchId?: string | null) {
  const settings = getTenantSettings(tenantId);
  const tiers = getCommissionTiers(tenantId);
  const targetWhere = scopeRepId
    ? "tenant_id = ? AND status = 'active' AND rep_id = ?"
    : scopeBranchId
      ? "tenant_id = ? AND status = 'active' AND branch_id = ?"
      : "tenant_id = ? AND status = 'active'";
  const targetParams = scopeRepId ? [tenantId, scopeRepId] : scopeBranchId ? [tenantId, scopeBranchId] : [tenantId];
  const rows = db
    .prepare(`SELECT * FROM sales_targets WHERE ${targetWhere} ORDER BY created_at DESC`)
    .all(...targetParams) as Array<{
    id: string;
    scope_type: TargetScope;
    rep_id: string | null;
    branch_id: string | null;
    period_type: TargetPeriod;
    metric_type: TargetMetric;
    period_key: string;
    start_date: string;
    end_date: string;
    target_value: number;
    commission_rate: number;
    return_policy: TargetReturnPolicy;
    notes: string;
  }>;

  const evaluations = rows.map((r) => evaluateTargetRecord(tenantId, r, settings, tiers));

  // Emit one daily delay alert if any active rep target is behind past 25% of elapsed working days
  const today = todayIso();
  for (const ev of evaluations) {
    if (ev.paceStatus === 'behind' && ev.totalWorkingDays > 0 && ev.elapsedWorkingDays / ev.totalWorkingDays >= 0.25) {
      const marker = `[DELAY:${ev.id}:${today}]`;
      const exists = db.prepare('SELECT id FROM notifications WHERE tenant_id = ? AND text LIKE ?').get(tenantId, `%${marker}%`);
      if (!exists) {
        db.prepare('INSERT INTO notifications (id, tenant_id, kind, text, screen, read, at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
          uid(),
          tenantId,
          'target_delay',
          `تنبيه هدف متأخر (${ev.repName}): تحقق ${r2(ev.completionPct)}% والمطلوب يومياً ${r2(ev.requiredDaily)} ${marker}`,
          'ORV-109',
          nowIso(),
        );
      }
    }
  }

  const baseCurrency = settings.currency || getTenantCurrency(tenantId);
  const revisionsSql = scopeRepId
    ? 'SELECT tr.*, st.metric_type FROM target_revisions tr INNER JOIN sales_targets st ON tr.target_id = st.id WHERE tr.tenant_id = ? AND st.rep_id = ? ORDER BY tr.changed_at DESC LIMIT 100'
    : scopeBranchId
      ? 'SELECT tr.*, st.metric_type FROM target_revisions tr INNER JOIN sales_targets st ON tr.target_id = st.id WHERE tr.tenant_id = ? AND st.branch_id = ? ORDER BY tr.changed_at DESC LIMIT 100'
      : 'SELECT tr.*, st.metric_type FROM target_revisions tr LEFT JOIN sales_targets st ON tr.target_id = st.id WHERE tr.tenant_id = ? ORDER BY tr.changed_at DESC LIMIT 100';
  const revisionsRaw = db
    .prepare(revisionsSql)
    .all(...(scopeRepId ? [tenantId, scopeRepId] : scopeBranchId ? [tenantId, scopeBranchId] : [tenantId])) as Array<{
    id: string;
    target_id: string;
    old_value: number;
    new_value: number;
    old_commission_rate: number;
    new_commission_rate: number;
    reason: string;
    changed_by: string;
    changed_at: string;
    metric_type: TargetMetric | null;
  }>;

  const revisions: TargetRevisionRow[] = revisionsRaw.map((x) => {
    const isMon = !x.metric_type || x.metric_type === 'sales_amount' || x.metric_type === 'collection_amount';
    return {
      id: x.id,
      targetId: x.target_id,
      oldValue: isMon ? fromMinor(Math.round(Number(x.old_value || 0)), baseCurrency) : x.old_value,
      newValue: isMon ? fromMinor(Math.round(Number(x.new_value || 0)), baseCurrency) : x.new_value,
      oldCommissionRate: x.old_commission_rate,
      newCommissionRate: x.new_commission_rate,
      reason: x.reason,
      changedBy: x.changed_by,
      changedAt: x.changed_at,
    };
  });

  const leavesSql = scopeRepId
    ? 'SELECT l.*, e.name as emp_name FROM leaves l LEFT JOIN employees e ON l.employee_id = e.id WHERE l.tenant_id = ? AND l.employee_id = ? ORDER BY l.start_date DESC'
    : scopeBranchId
      ? 'SELECT l.*, e.name as emp_name FROM leaves l INNER JOIN employees e ON l.employee_id = e.id WHERE l.tenant_id = ? AND e.branch_id = ? ORDER BY l.start_date DESC'
      : 'SELECT l.*, e.name as emp_name FROM leaves l LEFT JOIN employees e ON l.employee_id = e.id WHERE l.tenant_id = ? ORDER BY l.start_date DESC';
  const leavesRaw = db
    .prepare(leavesSql)
    .all(...(scopeRepId ? [tenantId, scopeRepId] : scopeBranchId ? [tenantId, scopeBranchId] : [tenantId])) as Array<{
    id: string;
    employee_id: string;
    emp_name: string | null;
    start_date: string;
    end_date: string;
    kind: string;
    approved: number;
    notes: string;
    created_at: string;
  }>;

  const leaves: LeaveRow[] = leavesRaw.map((l) => ({
    id: l.id,
    employeeId: l.employee_id,
    employeeName: l.emp_name || l.employee_id,
    startDate: l.start_date,
    endDate: l.end_date,
    kind: l.kind,
    approved: l.approved,
    notes: l.notes,
    createdAt: l.created_at,
  }));

  return { targets: evaluations, tiers, revisions, leaves };
}
