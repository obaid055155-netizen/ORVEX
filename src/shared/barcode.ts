/**
 * Pure TypeScript standard barcode encoder (zero DOM dependency).
 * Supports:
 * - EAN-13 (ISO/IEC 15420) for strictly valid 13-digit GS1 numbers (check digit verified).
 * - Code 128B (ISO/IEC 15417) for all printable ASCII codes (0x20..0x7E).
 *
 * Output contains exact module bits (true = dark bar, false = light space),
 * quiet zones, and run-length bar/space widths ready for crisp SVG or canvas rendering.
 */

export type StandardBarcodeFormat = 'EAN-13' | 'CODE-128';

export interface EncodedBarcode {
  ok: true;
  format: StandardBarcodeFormat;
  value: string;
  /** Module sequence without quiet zones (true = bar, false = space) */
  modules: boolean[];
  /** Quiet zone modules on each side */
  quietZone: number;
  /** Total module width including quiet zones */
  totalModules: number;
  /** Run-length bar/space widths starting with a dark bar (without quiet zones) */
  runs: Array<{ isBar: boolean; width: number }>;
}

export interface BarcodeEncodeError {
  ok: false;
  error: string;
  value: string;
}

export type BarcodeEncodeResult = EncodedBarcode | BarcodeEncodeError;

// ==================== EAN-13 (ISO/IEC 15420) ====================

const EAN_L_CODES = [
  '0001101', // 0
  '0011001', // 1
  '0010011', // 2
  '0111101', // 3
  '0100011', // 4
  '0110001', // 5
  '0101111', // 6
  '0111011', // 7
  '0110111', // 8
  '0001011', // 9
] as const;

const EAN_G_CODES = [
  '0100111', // 0
  '0110011', // 1
  '0011011', // 2
  '0100001', // 3
  '0011101', // 4
  '0111001', // 5
  '0000101', // 6
  '0010001', // 7
  '0001001', // 8
  '0010111', // 9
] as const;

const EAN_R_CODES = [
  '1110010', // 0
  '1100110', // 1
  '1101100', // 2
  '1000010', // 3
  '1011100', // 4
  '1001110', // 5
  '1010000', // 6
  '1000100', // 7
  '1001000', // 8
  '1110100', // 9
] as const;

// Parity patterns for the left 6 digits based on the 1st digit (0 = L, 1 = G)
const EAN_FIRST_DIGIT_PARITY = [
  '000000', // 0
  '001011', // 1
  '001101', // 2
  '001110', // 3
  '010011', // 4
  '011001', // 5
  '011100', // 6
  '010101', // 7
  '010110', // 8
  '011010', // 9
] as const;

export function computeEan13CheckDigit(digits12: string): number {
  if (!/^\d{12}$/.test(digits12)) {
    throw new Error('EAN-13 requires exactly 12 digits to compute the check digit');
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = digits12.charCodeAt(i) - 48;
    sum += i % 2 === 0 ? d : d * 3;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  const expected = computeEan13CheckDigit(code.slice(0, 12));
  return Number(code[12]) === expected;
}

// ==================== CODE 128 (ISO/IEC 15417) ====================

// Standard 107 Code 128 bar/space module-width patterns (values 0..106).
// Values 0..105 sum to 11 modules each; value 106 (STOP) sums to 13 modules.
const CODE128_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
] as const;

const CODE128_START_B = 104;
const CODE128_START_C = 105;
const CODE128_STOP = 106;

function modulesFromRuns(runs: Array<{ isBar: boolean; width: number }>): boolean[] {
  const modules: boolean[] = [];
  for (const r of runs) {
    for (let i = 0; i < r.width; i++) modules.push(r.isBar);
  }
  return modules;
}

function runsFromModules(modules: boolean[]): Array<{ isBar: boolean; width: number }> {
  const runs: Array<{ isBar: boolean; width: number }> = [];
  for (const m of modules) {
    const prev = runs[runs.length - 1];
    if (prev && prev.isBar === m) {
      prev.width += 1;
    } else {
      runs.push({ isBar: m, width: 1 });
    }
  }
  return runs;
}

function encodeEan13Modules(code: string): boolean[] {
  const firstDigit = code.charCodeAt(0) - 48;
  const parity = EAN_FIRST_DIGIT_PARITY[firstDigit];
  let bits = '101'; // Left guard
  for (let i = 1; i <= 6; i++) {
    const d = code.charCodeAt(i) - 48;
    bits += parity[i - 1] === '0' ? EAN_L_CODES[d] : EAN_G_CODES[d];
  }
  bits += '01010'; // Center guard
  for (let i = 7; i <= 12; i++) {
    const d = code.charCodeAt(i) - 48;
    bits += EAN_R_CODES[d];
  }
  bits += '101'; // Right guard
  return Array.from(bits, (ch) => ch === '1');
}

function encodeCode128Modules(code: string): boolean[] {
  const values: number[] = [];

  // Use compact Code 128C when the full value is an even-length string of digits (>= 6 digits)
  if (/^\d+$/.test(code) && code.length >= 6 && code.length % 2 === 0) {
    values.push(CODE128_START_C);
    for (let i = 0; i < code.length; i += 2) {
      values.push(Number(code.slice(i, i + 2)));
    }
  } else {
    values.push(CODE128_START_B);
    for (let i = 0; i < code.length; i++) {
      values.push(code.charCodeAt(i) - 32);
    }
  }

  let checksum = values[0];
  for (let i = 1; i < values.length; i++) {
    checksum += i * values[i];
  }
  values.push(checksum % 103);
  values.push(CODE128_STOP);

  const runs: Array<{ isBar: boolean; width: number }> = [];
  for (const v of values) {
    const pat = CODE128_PATTERNS[v];
    for (let i = 0; i < pat.length; i++) {
      runs.push({ isBar: i % 2 === 0, width: pat.charCodeAt(i) - 48 });
    }
  }
  return modulesFromRuns(runs);
}

/**
 * Encodes an item barcode using standard EAN-13 (when strictly valid 13-digit GS1)
 * or standard Code 128 (for any printable ASCII code).
 */
export function encodeStandardBarcode(rawCode: string): BarcodeEncodeResult {
  const value = String(rawCode || '').trim();
  if (!value) {
    return { ok: false, value: '', error: 'لا يوجد رمز باركود أو SKU لهذا الصنف.' };
  }
  if (!/^[\x20-\x7E]+$/.test(value)) {
    return {
      ok: false,
      value,
      error: 'الباركود القياسي يقبل أرقاماً وحروفاً إنجليزية ورموزاً قياسية فقط (ASCII).',
    };
  }
  if (value.length > 64) {
    return {
      ok: false,
      value,
      error: 'رمز الباركود طويل جداً (الحد الأقصى 64 حرفاً).',
    };
  }

  if (isValidEan13(value)) {
    const modules = encodeEan13Modules(value);
    const quietZone = 11;
    return {
      ok: true,
      format: 'EAN-13',
      value,
      modules,
      quietZone,
      totalModules: modules.length + quietZone * 2,
      runs: runsFromModules(modules),
    };
  }

  const modules = encodeCode128Modules(value);
  const quietZone = 10;
  return {
    ok: true,
    format: 'CODE-128',
    value,
    modules,
    quietZone,
    totalModules: modules.length + quietZone * 2,
    runs: runsFromModules(modules),
  };
}

/**
 * Builds crisp standalone SVG markup for printing/embedding a standard barcode.
 * Always uses pure white background and black bars for maximum scanner reliability.
 */
export function buildBarcodeSvgMarkup(
  encoded: EncodedBarcode,
  options?: { height?: number; modulePx?: number; showText?: boolean },
): string {
  const modulePx = Math.max(1, options?.modulePx ?? 2);
  const barH = Math.max(32, options?.height ?? 64);
  const showText = options?.showText !== false;
  const textH = showText ? 20 : 4;
  const width = encoded.totalModules * modulePx;
  const height = barH + textH + 6;

  let xMod = encoded.quietZone;
  const rects: string[] = [];
  for (const run of encoded.runs) {
    if (run.isBar) {
      rects.push(
        `<rect x="${xMod * modulePx}" y="4" width="${run.width * modulePx}" height="${barH}" fill="#000000" />`,
      );
    }
    xMod += run.width;
  }

  const safeVal = encoded.value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const textEl = showText
    ? `<text x="${width / 2}" y="${barH + 20}" text-anchor="middle" font-family="monospace" font-size="14" font-weight="700" fill="#000000" letter-spacing="1.2">${safeVal}</text>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" shape-rendering="crispEdges" role="img" aria-label="${encoded.format} ${safeVal}"><rect width="${width}" height="${height}" fill="#ffffff" />${rects.join('')}${textEl}</svg>`;
}

/**
 * Draws a crisp, scanner-readable barcode onto a 2D canvas using integer-aligned bars.
 */
export function drawBarcodeOnCanvas(
  ctx: CanvasRenderingContext2D,
  encoded: EncodedBarcode,
  x: number,
  y: number,
  maxWidth: number,
  barHeight: number,
): { drawnWidth: number; modulePx: number } {
  const modulePx = Math.max(1, Math.floor(maxWidth / encoded.totalModules));
  const drawnWidth = encoded.totalModules * modulePx;
  const startX = Math.round(x + (maxWidth - drawnWidth) / 2);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(startX, y, drawnWidth, barHeight);

  ctx.fillStyle = '#000000';
  let xMod = encoded.quietZone;
  for (const run of encoded.runs) {
    if (run.isBar) {
      ctx.fillRect(startX + xMod * modulePx, y, run.width * modulePx, barHeight);
    }
    xMod += run.width;
  }
  return { drawnWidth, modulePx };
}

/**
 * Renders an encoded barcode directly into a flat RGBA pixel buffer (useful for Node.js tests with ZXing).
 */
export function renderBarcodeToRgbaBuffer(
  encoded: EncodedBarcode,
  options?: { scale?: number; height?: number },
): { data: Uint8ClampedArray; width: number; height: number } {
  const scale = Math.max(2, options?.scale ?? 3);
  const height = Math.max(40, options?.height ?? 80);
  const width = encoded.totalModules * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255); // Pure white background (R=255,G=255,B=255,A=255)

  for (let m = 0; m < encoded.modules.length; m++) {
    if (!encoded.modules[m]) continue;
    const x0 = (encoded.quietZone + m) * scale;
    for (let y = 4; y < height - 4; y++) {
      for (let dx = 0; dx < scale; dx++) {
        const idx = (y * width + (x0 + dx)) * 4;
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 255;
      }
    }
  }
  return { data, width, height };
}
