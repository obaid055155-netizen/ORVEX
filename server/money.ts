export const THREE_DECIMAL_CURRENCIES = new Set(['KWD', 'BHD', 'OMR', 'JOD', 'TND', 'LYD']);

export function getCurrencyDecimals(currency?: string | null): 2 | 3 {
  const code = String(currency || 'SAR').trim().toUpperCase();
  return THREE_DECIMAL_CURRENCIES.has(code) ? 3 : 2;
}

export function getCurrencyScale(currency?: string | null): 100 | 1000 {
  return getCurrencyDecimals(currency) === 3 ? 1000 : 100;
}

export function toMinor(amount: unknown, currency?: string | null): number {
  const n = Number(amount);
  if (!Number.isFinite(n)) return 0;
  const scale = getCurrencyScale(currency);
  const rounded = Math.round(n * scale);
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function fromMinor(minor: unknown, currency?: string | null): number {
  const n = Number(minor);
  if (!Number.isFinite(n)) return 0;
  const decimals = getCurrencyDecimals(currency);
  const scale = decimals === 3 ? 1000 : 100;
  const val = Number((Math.round(n) / scale).toFixed(decimals));
  return Object.is(val, -0) ? 0 : val;
}

export function roundQty(qty: unknown): number {
  const n = Number(qty);
  if (!Number.isFinite(n)) return 0;
  const val = Math.round((n + Number.EPSILON) * 10000) / 10000;
  return Object.is(val, -0) ? 0 : val;
}

export function roundMoneyMajor(amount: unknown, currency?: string | null): number {
  return fromMinor(toMinor(amount, currency), currency);
}

export function mulDivRound(num: number, mul: number, div: number): number {
  if (!Number.isFinite(num) || !Number.isFinite(mul) || !Number.isFinite(div) || div === 0) return 0;
  const val = Math.round((num * mul) / div);
  return Object.is(val, -0) ? 0 : val;
}

export function percentOfMinor(minor: number, pct: number): number {
  if (!Number.isFinite(minor) || !Number.isFinite(pct) || minor === 0 || pct === 0) return 0;
  const val = Math.round((minor * pct) / 100);
  return Object.is(val, -0) ? 0 : val;
}

export function lineTotalMinor(qty: number, unitPriceMinor: number, unitFactor = 1): number {
  if (!Number.isFinite(qty) || !Number.isFinite(unitPriceMinor)) return 0;
  const factor = Number.isFinite(unitFactor) && unitFactor > 0 ? unitFactor : 1;
  const val = Math.round(qty * factor * unitPriceMinor);
  return Object.is(val, -0) ? 0 : val;
}

export function convertMinorForeignToBase(
  foreignMinor: number,
  exchangeRate: number,
  docCurrency?: string | null,
  baseCurrency?: string | null,
): number {
  const rate = Number(exchangeRate);
  if (!Number.isFinite(foreignMinor) || foreignMinor === 0) return 0;
  const scaleDoc = docCurrency ? getCurrencyScale(docCurrency) : 100;
  const scaleBase = baseCurrency ? getCurrencyScale(baseCurrency) : scaleDoc;
  if ((!Number.isFinite(rate) || rate <= 0 || rate === 1) && scaleDoc === scaleBase) {
    return Math.round(foreignMinor);
  }
  const safeRate = !Number.isFinite(rate) || rate <= 0 ? 1 : rate;
  const val = Math.round((foreignMinor * scaleBase) / (scaleDoc * safeRate));
  return Object.is(val, -0) ? 0 : val;
}

export function convertMinorBaseToForeign(
  baseMinor: number,
  exchangeRate: number,
  docCurrency?: string | null,
  baseCurrency?: string | null,
): number {
  const rate = Number(exchangeRate);
  if (!Number.isFinite(baseMinor) || baseMinor === 0) return 0;
  const scaleDoc = docCurrency ? getCurrencyScale(docCurrency) : 100;
  const scaleBase = baseCurrency ? getCurrencyScale(baseCurrency) : scaleDoc;
  if ((!Number.isFinite(rate) || rate <= 0 || rate === 1) && scaleDoc === scaleBase) {
    return Math.round(baseMinor);
  }
  const safeRate = !Number.isFinite(rate) || rate <= 0 ? 1 : rate;
  const val = Math.round((baseMinor * scaleDoc * safeRate) / scaleBase);
  return Object.is(val, -0) ? 0 : val;
}

export function allocateMinorProportionally(totalMinor: number, weights: number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const target = Math.round(totalMinor);
  const sumW = weights.reduce((a, b) => a + Math.max(0, b), 0);
  if (sumW <= 0) {
    const out = new Array(n).fill(0);
    out[n - 1] = target;
    return out;
  }
  const out: number[] = [];
  let allocated = 0;
  for (let i = 0; i < n; i++) {
    if (i === n - 1) {
      out.push(target - allocated);
    } else {
      const share = Math.round((target * Math.max(0, weights[i])) / sumW);
      out.push(share);
      allocated += share;
    }
  }
  return out;
}
