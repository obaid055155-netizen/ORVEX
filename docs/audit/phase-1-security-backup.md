# تقرير المرحلة الأولى: تأمين المشروع والنسخ الاحتياطي (ORVEX)

- **التاريخ (UTC):** 2026-12-30
- **الحالة:** مكتملة ومُتحقق منها (لم يتم تعديل أي ملف من ملفات التطبيق `src/` أو `server/` أو `android/` أو قاعدة البيانات الحية `data/`).

---

## 1. جرد الملفات والمجلدات والملفات المخفية والإعدادات

### أ) الملفات والمجلدات الرئيسية والمخفية
- **ملفات الإعدادات والجذر:** `package.json`, `package-lock.json`, `bun.lock`, `tsconfig.json`, `vite.config.ts`, `capacitor.config.ts`, `litestream.yml`, `index.html`, `metadata.json`, `server.ts`.
- **الملفات المخفية:**
  - `.env.example` (قالب متغيرات البيئة فقط، بدون أسرار فعلية؛ ولا يوجد ملف `.env` فعلي في مساحة العمل).
  - `.gitignore` (يستبعد `node_modules/`, `dist/`, `dev-dist/`, `data/`, `backups/`, `*.db`, `*.db-wal`, `*.db-shm`, `*.tar.gz`, `.env*`, `!.env.example`, `.aistudio/`, `*.apk`, `*.aab`, `*.jks`, `*.keystore`, `google-services.json`, `android/local.properties`).
  - `.github/workflows/android-debug-apk.yml` (بناء Debug APK عبر GitHub Actions دون أسرار مضمنة).
  - `.aistudio/` (مجلد بيانات المنصة الداخلي، مستبعد في `.gitignore`).
  - `android/.gitignore`, `android/app/.gitignore`, `android/local.properties` (`sdk.dir=/tmp/android-sdk`).
- **الأحجام الرئيسية:**
  - `src/`: `2.4M` | `server/`: `597K` | `server.ts`: `352K` | `tests/`: `514K` | `public/`: `1.3M` | `android/`: `5.5M` | `data/`: `1.2M` | `docs/`: `45K` | `scripts/`: `6.0K` | `.github/`: `2.0K` | `node_modules/`: `347M`.
- **فحص الأسرار ومفاتيح التوقيع:**
  - لا توجد ملفات `.env` أو `.jks` أو `.keystore` أو `google-services.json` أو `.apk`/`.aab` داخل المستودع.
  - لم يُعثر بالفحص النصي (`grep`) على مفاتيح `AIza...` أو `sk-...` أو مفاتيح خاصة (`PRIVATE KEY`) مضمنة في الكود.

---

## 2. فحص قاعدة البيانات SQLite وملفات WAL وSHM

- **المسار الفعلي:** `data/orvex.db` (`ORVEX_DB_PATH` الافتراضي).
- **أحجام الملفات الحية:**
  - `data/orvex.db`: `4,096` بايت (صفحة واحدة فقط قبل الدمج).
  - `data/orvex.db-wal`: `1,141,272` بايت (~1.14 ميجابايت — تحتوي فعلياً على الصفحات والترحيلات).
  - `data/orvex.db-shm`: `32,768` بايت.
- **نتيجة الفحص القرائي (`readonly: true`):**
  - `PRAGMA journal_mode` = `wal`
  - `PRAGMA page_size` = `4096` | `PRAGMA page_count` = `126` (~`516,096` بايت) | `PRAGMA freelist_count` = `0`
  - `PRAGMA integrity_check` = `ok`
  - `PRAGMA foreign_key_check` = `[]` (صفر أخطاء)
  - **عدد الجداول:** `48` جدولاً، مع `20` سجل ترحيل في `schema_migrations` (`v1` إلى `v20`).
  - **ملاحظة:** باقي الجداول الـ47 تحتوي حالياً على `0` صفوف (قاعدة مهيأة بالبنية فقط دون بيانات إنتاجية نشطة)، مع بقاء معظم صفحات البنية داخل `orvex.db-wal`. لذلك فإن نسخ `orvex.db` وحده يدوياً دون WAL أو دون SQLite Backup API يفقد محتوى القاعدة.

---

## 3. تقييم آليات النسخ الاحتياطي الموجودة داخل التطبيق

1. **ملف المشروع المضغوط (`GET /api/project/download-zip` في `server/zip.ts`):**
   - حجمه `1,835,031` بايت، ويضغط فقط `src/`, `server/`, `public/` + 9 ملفات جذر.
   - **لا يُعد نسخة كاملة:** يستبعد `android/`، `.github/`، `.gitignore`، `tests/`، `docs/`، `scripts/`، `litestream.yml`، `bun.lock`، وقاعدة البيانات `data/`.
2. **النسخة المشفرة داخل التطبيق (`POST /api/backup/export-encrypted` في `server.ts` + `server/backupCrypto.ts`):**
   - تصدر `34` جدولاً خاصاً بالمنشأة الواحدة (`SYSTEM_BACKUP_TABLES`) من أصل `48` جدولاً (تستبعد عن قصد جداول الجلسات والمستخدمين وسجل التدقيق والإشعارات والمستندات الممسوحة `scanned_docs` والحصص).
   - لذلك لا تغني عن النسخة الكاملة على مستوى المشروع والقاعدة.

---

## 4. النسخة الاحتياطية الكاملة المنشأة والتحقق منها

تم حفظ النسخة الاحتياطية الكاملة في المسار المستبعد من Git (`backups/phase1-20261229/`):

| الملف | الحجم | الوصف | البصمة (SHA-256) |
|---|---:|---|---|
| `backups/phase1-20261229/orvex-db-consistent.db` | `516,096` بايت (`126` صفحة) | نسخة متسقة من SQLite via Online Backup API (`better-sqlite3` `backup()`) شاملة محتوى WAL دون لمس `data/` | `c11aa7c5a2ae3732203946402beda69e053f54870f762b8ea4bc405bf5733a34` |
| `backups/phase1-20261229/orvex-code-complete.tar.gz` | `4,075,869` بايت | أرشيف كامل للكود والملفات المخفية و`android/` و`.github/` و`tests/` و`docs/` و`scripts/` (دون `node_modules/` و`data/` و`.aistudio/` و`android/.gradle/`) | `1d9c13b0851e4f5aee6e806c79ce8ead435b061f7eb15fc8648003ca25d21f21` |
| `backups/phase1-20261229/SHA256SUMS` | `182` بايت | بصمات التحقق من سلامة الملفين | — |

### نتائج اختبار الاستعادة في بيئة معزولة (`/tmp/orvex-phase1-verify/`)
- تحقق `sha256sum -c SHA256SUMS`: نجح (`OK` للملفين).
- فك ضغط `orvex-code-complete.tar.gz` في `/tmp/orvex-phase1-verify/app`: تحقق وجود جميع الملفات الأساسية والمخفية (`.env.example`, `.gitignore`, `.github/workflows/android-debug-apk.yml`, `android/app/build.gradle`, `OrvexPrintPlugin.java`, `capacitor.config.ts`, `litestream.yml`, `docs/`, `scripts/`, `tests/`, `src/`, `server.ts`).
- استعادة `orvex-db-consistent.db` إلى `/tmp/orvex-phase1-verify/app/data/orvex.db` وتشغيلها عبر `ORVEX_DB_PATH`:
  - `initSchema()` نجح دون أخطاء.
  - `PRAGMA integrity_check` = `ok` | `PRAGMA quick_check` = `ok` | `foreign_key_check` = `0`.
  - تطابق `48` جدولاً و`20` ترحيلاً بنسبة 100% مع القاعدة الأصلية.
  - اختبار كتابة وقراءة فعلي على النسخة المستعادة (`seedTenantCore('verify-tenant', ...)`) نجح وتم إنشاء `22` حساباً قياسياً.
  - تم تنظيف `/tmp/orvex-phase1-verify/` بعد التحقق مع إبقاء `data/orvex.db*` وخادم المعاينة (`http://127.0.0.1:3000/api/health` -> `200`) دون أي مساس.

---

## 5. ما تم وما لم يتم في هذه المرحلة
- **ما تم:** الجرد الكامل، فحص الأسرار و`.gitignore`، فحص SQLite/WAL/SHM، التحقق من قصور ZIP الداخلي و`export-encrypted` كنسخة شاملة، إنشاء النسخة الاحتياطية الكاملة المتسقة، اختبار استعادتها بالكامل في بيئة معزولة، وتوثيق التقرير في `docs/audit/phase-1-security-backup.md`.
- **ما لم يتم (بانتظار الانتقال للمرحلة الثانية):** فحص أدوات التطوير والاختبار والمحاكي/Playwright وGitHub وAndroid، وتشغيل الاختبارات (مؤجل للمرحلة الثانية وما بعدها وفق التوجيه بالتوقف عند المرحلة الأولى فقط في هذه الجولة).
