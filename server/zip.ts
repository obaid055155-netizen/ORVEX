import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const mins = date.getMinutes();
  const secs = Math.floor(date.getSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((mins & 0x3f) << 5) | (secs & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

export interface ZipEntryInput {
  name: string;
  data: Buffer;
}

/**
 * Pure-Node standard PKZIP builder (no external zip binary required).
 */
export function createZipBuffer(entries: ZipEntryInput[]): Buffer {
  const { dosTime, dosDate } = dosDateTime();
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const raw = entry.data;
    const crc = crc32(raw);

    const deflated = zlib.deflateRawSync(raw, { level: 6 });
    const useDeflate = deflated.length < raw.length;
    const compressed = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;

    // Local file header (30 bytes + filename)
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28); // extra len

    localChunks.push(local, nameBuf, compressed);

    // Central directory header (46 bytes + filename)
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8); // UTF-8
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30); // extra len
    central.writeUInt16LE(0, 32); // comment len
    central.writeUInt16LE(0, 34); // disk start
    central.writeUInt16LE(0, 36); // internal attrs
    central.writeUInt32LE(0, 38); // external attrs
    central.writeUInt32LE(offset, 42);

    centralChunks.push(central, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDir, eocd]);
}

const SKIP_DIRS = new Set(['node_modules', 'dist', 'dev-dist', 'data', '.git', '.playwright-cli', '.aistudio']);

function walkDir(baseDir: string, relRoot: string, out: ZipEntryInput[]): void {
  const fullDir = path.join(baseDir, relRoot);
  if (!fs.existsSync(fullDir)) return;
  const items = fs.readdirSync(fullDir, { withFileTypes: true });
  for (const item of items) {
    if (SKIP_DIRS.has(item.name) || item.name.endsWith('.sqlite') || item.name.endsWith('.sqlite-wal') || item.name.endsWith('.sqlite-shm')) {
      continue;
    }
    const relPath = relRoot ? `${relRoot}/${item.name}` : item.name;
    const absPath = path.join(baseDir, relPath);
    if (item.isDirectory()) {
      walkDir(baseDir, relPath, out);
    } else if (item.isFile()) {
      out.push({ name: `orvex-unified-app/${relPath}`, data: fs.readFileSync(absPath) });
    }
  }
}

export function buildOrvexProjectZip(rootDir: string): Buffer {
  const entries: ZipEntryInput[] = [];
  const rootFiles = [
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
    'capacitor.config.ts',
    'index.html',
    'metadata.json',
    'server.ts',
  ];

  for (const file of rootFiles) {
    const abs = path.join(rootDir, file);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      entries.push({ name: `orvex-unified-app/${file}`, data: fs.readFileSync(abs) });
    }
  }

  for (const folder of ['src', 'server', 'public']) {
    walkDir(rootDir, folder, entries);
  }

  const readme = `# ORVEX Unified Application | دليل تشغيل ومشاركة المشروع

## 1. التشغيل المحلي (كمبيوتر / شبكة محلية للجوال والتابلت)
1. تأكد من تثبيت **Node.js 20+**
2. فك ضغط هذا الملف وافتح مجلد \`orvex-unified-app\`
3. نفّذ الأوامر التالية:
\`\`\`bash
npm install
npm run dev
\`\`\`
4. افتح المتصفح على: \`http://localhost:3000\`
5. لفتح التطبيق من الجوال عبر نفس شبكة Wi-Fi: افتح عنوان جهازك المحلي مع المنفذ \`3000\`.

## 2. التشغيل الإنتاجي
\`\`\`bash
npm run build
npm start
\`\`\`

## 3. تثبيت كتطبيق PWA على الجوال والكمبيوتر
- من متصفح Chrome أو Edge أو Safari (iOS): اختر **إضافة إلى الشاشة الرئيسية / Install App** بعد فتح الرابط.

## 4. تجهيز حزمة Android (APK / AAB) للنشر على Google Play
على جهاز مزود بـ Android Studio / Android SDK وJDK 17+:
\`\`\`bash
npm run build
npx cap add android
npx cap sync android
cd android && ./gradlew assembleRelease bundleRelease
\`\`\`
- مخرج **APK**: \`android/app/build/outputs/apk/release/app-release.apk\`
- مخرج **AAB (للمتجر)**: \`android/app/build/outputs/bundle/release/app-release.aab\`
`;
  entries.push({ name: 'orvex-unified-app/README_RUN_AND_SHARE.md', data: Buffer.from(readme, 'utf8') });

  return createZipBuffer(entries);
}
