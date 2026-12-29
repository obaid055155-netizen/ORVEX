import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ZXing from '@zxing/library';
const {
  BarcodeFormat,
  BinaryBitmap,
  Code128Reader,
  DecodeHintType,
  EAN13Reader,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} = ZXing;
type DecodeHintTypeKey = ZXing.DecodeHintType;
import {
  buildBarcodeSvgMarkup,
  computeEan13CheckDigit,
  encodeStandardBarcode,
  isValidEan13,
  renderBarcodeToRgbaBuffer,
} from '../src/shared/barcode';
import {
  buildBarcodeLabelHtml,
  buildInvoiceHtml,
  isTaxInvoiceKindForQr,
} from '../src/lib/exportPdfExcel';
import type { DocRow } from '../src/lib/appTypes';
import type { TenantSettings } from '../src/shared/types';

function decodeRgbaBarcode(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  reader: InstanceType<typeof EAN13Reader> | InstanceType<typeof Code128Reader> | InstanceType<typeof MultiFormatReader>,
  hints?: Map<DecodeHintTypeKey, unknown>,
): string {
  // ZXing RGBLuminanceSource expects Int32Array 0xAARRGGBB or luminance Uint8ClampedArray
  const lum = new Uint8ClampedArray(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    lum[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  const source = new RGBLuminanceSource(lum, width, height);
  const bitmap = new BinaryBitmap(new HybridBinarizer(source));
  const result = reader.decode(bitmap, hints);
  return result.getText();
}

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

// 1. EAN-13 validation and check-digit calculation
check('EAN-13 check digit & validation', () => {
  assert.equal(computeEan13CheckDigit('628100010001'), 1);
  assert.equal(isValidEan13('6281000100011'), true);
  assert.equal(isValidEan13('6281000100012'), false); // wrong check digit
  assert.equal(isValidEan13('628100010001'), false); // 12 digits
  assert.equal(isValidEan13('ABC1000100011'), false); // non-digit
});

// 2. ZXing round-trip decoding for valid EAN-13 barcodes
const eanSamples = [
  '6281000100011',
  '6281000100028',
  '6281000100035',
  '6281000100042',
  '4006381333931',
  '5901234123457',
];
const eanReader = new EAN13Reader();
const multiReader = new MultiFormatReader();
const multiHints = new Map<DecodeHintTypeKey, unknown>([
  [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.CODE_128]],
  [DecodeHintType.TRY_HARDER, true],
]);

for (const code of eanSamples) {
  check(`EAN-13 round-trip decode: ${code}`, () => {
    const encoded = encodeStandardBarcode(code);
    assert.equal(encoded.ok, true);
    if (!encoded.ok) return;
    assert.equal(encoded.format, 'EAN-13');
    const img = renderBarcodeToRgbaBuffer(encoded, { scale: 3, height: 90 });
    assert.equal(decodeRgbaBarcode(img.data, img.width, img.height, eanReader), code);
    assert.equal(decodeRgbaBarcode(img.data, img.width, img.height, multiReader, multiHints), code);
    const svg = buildBarcodeSvgMarkup(encoded);
    assert.match(svg, /fill="#ffffff"/);
    assert.match(svg, /fill="#000000"/);
    assert.match(svg, /shape-rendering="crispEdges"/);
  });
}

// 3. ZXing round-trip decoding for Code 128 (fallback for invalid EAN-13, even digits 128C, ASCII SKUs 128B)
const code128Samples = [
  '6281000100012', // 13 digits with wrong EAN-13 check digit -> Code 128
  '123456789012', // even-length digits -> Code 128C
  '123456', // short even digits -> Code 128C
  '12345', // odd digits -> Code 128B
  'SRV-001',
  'ORVEX-SKU-42/A',
  'ITEM_2026#9',
];
const code128Reader = new Code128Reader();

for (const code of code128Samples) {
  check(`Code 128 round-trip decode: ${code}`, () => {
    const encoded = encodeStandardBarcode(code);
    assert.equal(encoded.ok, true);
    if (!encoded.ok) return;
    assert.equal(encoded.format, 'CODE-128');
    const img = renderBarcodeToRgbaBuffer(encoded, { scale: 3, height: 90 });
    assert.equal(decodeRgbaBarcode(img.data, img.width, img.height, code128Reader), code);
    assert.equal(decodeRgbaBarcode(img.data, img.width, img.height, multiReader, multiHints), code);
  });
}

// 4. Reject non-ASCII (Arabic) and empty codes cleanly in Arabic
check('Rejects empty and Arabic barcode inputs with Arabic message', () => {
  const emptyRes = encodeStandardBarcode('   ');
  assert.equal(emptyRes.ok, false);
  const arRes = encodeStandardBarcode('صنف-١٢٣');
  assert.equal(arRes.ok, false);
  if (!arRes.ok) {
    assert.match(arRes.error, /ASCII/);
  }
});

// 5. Barcode label HTML uses Arabic RTL + escapes untrusted text
check('Barcode label HTML escapes XSS and includes standard SVG', () => {
  const html = buildBarcodeLabelHtml({
    orgName: 'متجر <الخير>',
    itemName: 'قهوة عربية',
    code: '6281000100011',
    priceText: '25.00 ر.س',
  });
  assert.match(html, /dir="rtl"/);
  assert.match(html, /IBM Plex Sans Arabic/);
  assert.match(html, /EAN-13/);
  assert.match(html, /&lt;الخير&gt;/);
  assert.doesNotMatch(html, /<الخير>/);
});

// 6. Never put tax ZATCA QR on quotes (`quote`) or orders (`order`)
const baseSettings: TenantSettings = {
  name: 'مؤسسة الاختبار',
  taxEnabled: true,
  taxRate: 15,
  taxNo: '300123456700003',
  printShowQr: true,
  currency: 'SAR',
  lang: 'ar',
} as TenantSettings;

const makeDoc = (kind: DocRow['kind'], taxAmount = 15): DocRow =>
  ({
    id: `doc-${kind}`,
    code: `${kind.toUpperCase()}-1`,
    kind,
    date: '2026-12-01',
    status: 'posted',
    pay_method: 'cash',
    sub_total: 100,
    discount_amount: 0,
    tax_rate: 15,
    tax_amount: taxAmount,
    total: 100 + taxAmount,
    paid: 100 + taxAmount,
    remaining: 0,
    currency: 'SAR',
    lines_json: JSON.stringify([{ name: 'منتج تجريبي', qty: 1, price: 100, total: 100 }]),
    memo: '',
  }) as DocRow;

check('Tax ZATCA QR rules strictly exclude quote and order', () => {
  assert.equal(isTaxInvoiceKindForQr(makeDoc('quote'), baseSettings), false);
  assert.equal(isTaxInvoiceKindForQr(makeDoc('order'), baseSettings), false);
  assert.equal(isTaxInvoiceKindForQr(makeDoc('sale'), baseSettings), true);
  assert.equal(isTaxInvoiceKindForQr(makeDoc('pos'), baseSettings), true);
  assert.equal(isTaxInvoiceKindForQr(makeDoc('sale_return'), baseSettings), true);
  assert.equal(isTaxInvoiceKindForQr(makeDoc('purchase', 15), baseSettings), true);
  assert.equal(isTaxInvoiceKindForQr(makeDoc('purchase', 0), baseSettings), false);
  assert.equal(
    isTaxInvoiceKindForQr(makeDoc('sale'), { ...baseSettings, printShowQr: false }),
    false,
  );

  // Even if someone passes qrDataUrl directly to buildInvoiceHtml for a quote, it must be stripped
  const quoteHtml = buildInvoiceHtml({
    doc: makeDoc('quote'),
    settings: baseSettings,
    qrDataUrl: 'data:image/png;base64,FAKEQRDATA',
  });
  assert.doesNotMatch(quoteHtml, /ZATCA QR|FAKEQRDATA|رمز الفاتورة الإلكترونية/);

  // Sale invoice keeps QR when provided
  const saleHtml = buildInvoiceHtml({
    doc: makeDoc('sale'),
    settings: baseSettings,
    qrDataUrl: 'data:image/png;base64,VALIDQRDATA',
  });
  assert.match(saleHtml, /ZATCA QR/);
  assert.match(saleHtml, /VALIDQRDATA/);
});

// 7. No direct window.print(), <a download>, .save(), or XLSX.writeFile() outside src/lib/nativeFiles.ts
check('No direct window.print / createElement("a") / pdf.save / XLSX.writeFile outside nativeFiles.ts', () => {
  const srcRoot = path.resolve('src');
  const offenders: string[] = [];

  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        const rel = path.relative(process.cwd(), full).replace(/\\/g, '/');
        if (rel === 'src/lib/nativeFiles.ts') continue;
        const content = fs.readFileSync(full, 'utf8');
        const patterns: Array<[string, RegExp]> = [
          ['window.print(', /\bwindow\.print\s*\(/],
          ['createElement("a")', /createElement\(\s*['"]a['"]\s*\)/],
          ['.save(', /\b(?:pdf|doc)\.save\s*\(/],
          ['XLSX.writeFile(', /XLSX\.writeFile\s*\(/],
        ];
        for (const [label, rx] of patterns) {
          if (rx.test(content)) {
            offenders.push(`${rel}: ${label}`);
          }
        }
      }
    }
  }
  walk(srcRoot);
  assert.deepEqual(offenders, [], `Found disallowed direct browser print/download calls:\n${offenders.join('\n')}`);
});

// 8. Native Android print plugin & registration
check('Android OrvexPrintPlugin uses PrintManager and is registered in MainActivity', () => {
  const pluginSrc = fs.readFileSync('android/app/src/main/java/com/orvex/erp/OrvexPrintPlugin.java', 'utf8');
  assert.match(pluginSrc, /@CapacitorPlugin\(name = "OrvexPrint"\)/);
  assert.match(pluginSrc, /PrintManager/);
  assert.match(pluginSrc, /public void printHtml/);
  assert.match(pluginSrc, /public void printPdf/);

  const mainSrc = fs.readFileSync('android/app/src/main/java/com/orvex/erp/MainActivity.java', 'utf8');
  assert.match(mainSrc, /registerPlugin\(OrvexPrintPlugin\.class\)/);
});

// 9. GitHub Actions workflow & .gitignore hardening
check('GitHub Actions debug APK workflow has JDK 21 and zero secrets', () => {
  const wf = fs.readFileSync('.github/workflows/android-debug-apk.yml', 'utf8');
  assert.match(wf, /java-version:\s*'21'/);
  assert.match(wf, /permissions:\s*\n\s*contents:\s*read/);
  assert.match(wf, /npx cap sync android/);
  assert.match(wf, /\.\/gradlew assembleDebug/);
  assert.match(wf, /android\/app\/build\/outputs\/apk\/debug\/app-debug\.apk/);
  assert.doesNotMatch(wf, /secrets\./i);
  assert.doesNotMatch(wf, /AKIA|AIza|sk-|ghp_|-----BEGIN/i);

  const rootIgnore = fs.readFileSync('.gitignore', 'utf8');
  assert.match(rootIgnore, /^\*\.apk$/m);
  assert.match(rootIgnore, /^\*\.keystore$/m);
  assert.match(rootIgnore, /^google-services\.json$/m);

  const androidIgnore = fs.readFileSync('android/.gitignore', 'utf8');
  assert.match(androidIgnore, /^\*\.jks$/m);
  assert.match(androidIgnore, /^\*\.keystore$/m);
  assert.match(androidIgnore, /^google-services\.json$/m);
});

// 10. Arabic font weights imported for offline PDF rendering
check('IBM Plex Sans Arabic weights 400/500/600/700 are imported in src/main.tsx', () => {
  const mainTsx = fs.readFileSync('src/main.tsx', 'utf8');
  for (const w of ['400', '500', '600', '700']) {
    assert.match(mainTsx, new RegExp(`@fontsource/ibm-plex-sans-arabic/${w}\\.css`));
  }
});

// 11. SalesPurchasesViews does not compute ZATCA TLV for quotes
check('SalesPurchasesViews gates ZATCA TLV away from quote/order', () => {
  const spv = fs.readFileSync('src/components/SalesPurchasesViews.tsx', 'utf8');
  assert.match(spv, /const isTaxSaleDoc = \['sale', 'pos', 'sale_return'\]\.includes\(selectedDoc\.kind\);/);
  assert.match(spv, /ctx\.settings\.printShowQr !== false && zatcaTlv &&/);
});

console.log(`\nALL ${passed} ITEM 3 CHECKS PASSED.`);
