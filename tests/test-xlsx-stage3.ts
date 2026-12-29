import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import {
  MAX_SPREADSHEET_FILE_BYTES,
  MAX_SPREADSHEET_IMPORT_ROWS,
  parseInventorySpreadsheetFile,
} from '../src/lib/exportPdfExcel.js';

function makeFile(data: Uint8Array | string, name: string): File {
  const blobPart: BlobPart = typeof data === 'string' ? data : new Uint8Array(data);
  return new File([blobPart], name, {
    type: name.endsWith('.csv')
      ? 'text/csv'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function buildArabicWorkbookBuffer(rows: Array<Array<string | number>>): Uint8Array {
  const aoa: Array<Array<string | number>> = [
    ['نموذج استيراد المنتجات — أورفكس'],
    [],
    [
      'اسم المنتج*',
      'الباركود',
      'سعر البيع*',
      'التكلفة',
      'الكمية الافتتاحية',
      'الوحدة',
      'العبوة الأعلى',
      'معامل العبوة',
      'حد الطلب',
      'تاريخ الانتهاء (YYYY-MM-DD)',
      'التصنيف',
      'نوع الضريبة (خاضع/صفري/معفى)',
      'نسبة الضريبة %',
      'صنف خدمي (نعم/لا)',
    ],
    ...rows,
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!views'] = [{ rightToLeft: true }];
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'نموذج_المنتجات');
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
}

async function run() {
  console.log('=== Running Stage 3 Item 1: SheetJS xlsx 0.20.3 & Upload Limits Verification ===');

  // 1. Confirm installed & locked version is 0.20.3 from official SheetJS CDN
  const installedPkg = JSON.parse(fs.readFileSync(path.resolve('node_modules/xlsx/package.json'), 'utf8')) as { version: string };
  assert.equal(installedPkg.version, '0.20.3', 'Installed xlsx version must be 0.20.3');
  const rootPkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as { dependencies: Record<string, string> };
  assert.equal(rootPkg.dependencies.xlsx, 'https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz');
  console.log('✔ Verified pinned xlsx 0.20.3 from official cdn.sheetjs.com');

  // 2. Test Arabic RTL XLSX export + disk round-trip + Arabic import parsing (incl. Arabic-Indic digits & tax kinds)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvex-xlsx-test-'));
  try {
    const sampleBuf = buildArabicWorkbookBuffer([
      ['مياه معدنية 330 مل', '٦٢٨١٠٠٠٠٠١٠٠١', '١٫٥٠', '٠٫٨٠', '٢٤', 'حبة', 'كرتون', '٢٤', '١٠', '', 'مشروبات', 'خاضع', '١٥', 'لا'],
      ['دواء معفى', '6281000001002', 45.25, 30.5, 8, 'علبة', '', 1, 2, '2027-06-30', 'صحة', 'معفى', 0, 'لا'],
      ['استشارة تركيب', '6281000001003', 150, 0, 0, 'خدمة', '', 1, 0, '', 'خدمات', 'صفري', 0, 'نعم'],
    ]);
    const outPath = path.join(tmpDir, 'arabic-export.xlsx');
    fs.writeFileSync(outPath, sampleBuf);
    const readBackBuf = fs.readFileSync(outPath);

    // Check RTL flag preserved in written workbook
    const wbCheck = XLSX.read(readBackBuf, { type: 'buffer', cellFormula: false, cellHTML: false });
    assert.equal(wbCheck.SheetNames[0], 'نموذج_المنتجات');
    assert.equal(wbCheck.Workbook?.Views?.[0]?.RTL, true, 'RTL workbook view flag must be preserved');

    // Run actual app parser
    const parsed = await parseInventorySpreadsheetFile(makeFile(new Uint8Array(readBackBuf), 'arabic-export.xlsx'));
    assert.equal(parsed.length, 3);
    assert.equal(parsed[0].name, 'مياه معدنية 330 مل');
    assert.equal(parsed[0].barcode, '6281000001001');
    assert.equal(parsed[0].price, '1.50');
    assert.equal(parsed[0].cost, '0.80');
    assert.equal(parsed[0].openingQty, '24');
    assert.equal(parsed[0].taxKind, 'standard');
    assert.equal(parsed[0].taxRate, '15');
    assert.equal(parsed[0].isService, 'لا');

    assert.equal(parsed[1].name, 'دواء معفى');
    assert.equal(parsed[1].taxKind, 'exempt');
    assert.equal(parsed[1].expiryDate, '2027-06-30');

    assert.equal(parsed[2].name, 'استشارة تركيب');
    assert.equal(parsed[2].taxKind, 'zero');
    assert.equal(parsed[2].isService, 'نعم');

    // 3. Test CSV Arabic UTF-8 import
    const csv = 'اسم المنتج*,الباركود,سعر البيع*,التكلفة,الكمية الافتتاحية\nقهوة عربية,6289990001112,35.5,20,10\n';
    const csvParsed = await parseInventorySpreadsheetFile(makeFile(csv, 'arabic.csv'));
    assert.equal(csvParsed.length, 1);
    assert.equal(csvParsed[0].name, 'قهوة عربية');
    assert.equal(csvParsed[0].price, '35.5');
    console.log('✔ Arabic RTL XLSX export/import & CSV UTF-8 import passed');

    // 4. Test upload guards: extension, empty, file size (> 2 MB), row count (> 500)
    await assert.rejects(
      () => parseInventorySpreadsheetFile(makeFile('hello', 'bad.txt')),
      /صيغة الملف غير مدعومة/,
    );
    await assert.rejects(
      () => parseInventorySpreadsheetFile(makeFile(new Uint8Array(0), 'empty.xlsx')),
      /فارغ/,
    );
    await assert.rejects(
      () => parseInventorySpreadsheetFile(makeFile(new Uint8Array(MAX_SPREADSHEET_FILE_BYTES + 1), 'huge.xlsx')),
      /2 ميجابايت/,
    );
    assert.equal(MAX_SPREADSHEET_IMPORT_ROWS, 500);

    // 500 rows -> OK
    const exact500 = Array.from({ length: 500 }, (_, i) => [`صنف ${i + 1}`, `628000${String(i).padStart(6, '0')}`, 10, 5, 1, 'حبة']);
    const buf500 = buildArabicWorkbookBuffer(exact500);
    const parsed500 = await parseInventorySpreadsheetFile(makeFile(buf500, 'ok500.xlsx'));
    assert.equal(parsed500.length, 500);

    // 501 rows -> REJECTED
    const over501 = Array.from({ length: 501 }, (_, i) => [`صنف ${i + 1}`, `628000${String(i).padStart(6, '0')}`, 10, 5, 1, 'حبة']);
    const buf501 = buildArabicWorkbookBuffer(over501);
    await assert.rejects(
      () => parseInventorySpreadsheetFile(makeFile(buf501, 'too-many.xlsx')),
      /500 منتج/,
    );
    console.log('✔ File extension, empty file, 2 MB size cap, and 500-row cap enforced');

    // 5. Prototype pollution smoke check
    const protoBuf = buildArabicWorkbookBuffer([['__proto__', '1', 10, 5, 1, 'حبة']]);
    await parseInventorySpreadsheetFile(makeFile(protoBuf, 'proto.xlsx'));
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    console.log('✔ Prototype pollution smoke check clean');

    console.log('=== STAGE 3 ITEM 1 XLSX TESTS PASSED SUCCESSFULLY ===');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
