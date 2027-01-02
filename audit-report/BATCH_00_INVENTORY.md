# الدفعة 00: جرد المشروع بالكامل — ORVEX | أورفكس

> نوع التدقيق: اكتشاف وتوثيق وتحليل للقراءة فقط (لم يُعدَّل أي ملف تطبيق، ولم يُتخذ أي قرار معماري حول التقنية المستقبلية).

---

## 1. شجرة المشروع (المستبعد: `node_modules/`, `.git/`, `dist/`, `android/app/build/`, `android/.gradle/`, `.aistudio/`)

```text
/
├── .env.example
├── .github/workflows/android-debug-apk.yml
├── ORVEX_ANDROID_ROADMAP.md
├── ORVEX_COMPLETION_REPORT.md
├── ORVEX_PROGRESS.md
├── ORVEX_STAGE1_AUDIT.md
├── android/                                # مشروع Capacitor Android الفعلي (com.orvex.erp)
│   ├── app/
│   │   ├── build.gradle
│   │   ├── capacitor.build.gradle
│   │   ├── proguard-rules.pro
│   │   └── src/main/
│   │       ├── AndroidManifest.xml
│   │       └── java/com/orvex/erp/
│   │           ├── MainActivity.java       (12 سطراً)
│   │           └── OrvexPrintPlugin.java   (222 سطراً)
│   ├── capacitor-cordova-android-plugins/
│   ├── gradle/wrapper/
│   ├── gradlew / gradlew.bat
│   ├── settings.gradle
│   └── variables.gradle
├── bun.lock                                # ملف قفل مكرر مع package-lock.json
├── capacitor.config.ts
├── data/
│   ├── orvex.db                            (4.0K)
│   ├── orvex.db-shm                        (32K)
│   └── orvex.db-wal                        (1.1M)
├── docs/
│   ├── orvex-requirements-v1.md            (662 سطراً)
│   └── audit/                              (13 تقريراً سابقاً: phase-1 إلى phase-16)
├── index.html
├── litestream.yml
├── metadata.json
├── orvex-android/                          # هيكل Kotlin/Jetpack Compose غير مكتمل (com.orvex.app)
│   ├── build.gradle.kts                    (6 أسطر)
│   ├── settings.gradle.kts                 (17 سطراً)
│   └── app/
│       ├── build.gradle.kts                (86 سطراً)
│       └── src/main/
│           ├── AndroidManifest.xml         (30 سطراً)
│           └── java/com/orvex/app/
│               ├── MainActivity.kt         (31 سطراً)
│               ├── core/database/          (OrvexDao.kt, OrvexDatabase.kt, OrvexRepository.kt)
│               ├── core/model/             (Entities.kt)
│               ├── core/security/          (SecurityManager.kt)
│               ├── core/sync/              (SyncWorker.kt)
│               └── feature/                (accounting, dashboard, inventory, parties, sales, settings)
├── package.json
├── package-lock.json
├── public/
│   ├── assets/
│   │   ├── assistant-avatar.jpeg           (مستخدم في SmartAssistantSheet.tsx:281)
│   │   └── aistudio/                       (3 صور JPEG بحجم ~1.2MB — غير مستدعاة في الكود)
│   ├── icon.svg
│   ├── pwa-192x192.png
│   ├── pwa-512x512.png
│   └── pwa-maskable-512x512.png
├── scripts/
│   ├── check-backup-health.sh              (31 سطراً)
│   ├── create-platform-admin.ts            (75 سطراً)
│   └── litestream-restore.sh               (36 سطراً)
├── server.ts                               (10,467 سطراً)
├── server/                                 (15 ملفاً)
│   ├── accounting.ts                       (3,124)
│   ├── assistant.ts                        (3,753)
│   ├── authPolicy.ts                       (940)
│   ├── backupCrypto.ts                     (419)
│   ├── dashboardProjector.ts               (1,050)
│   ├── db.ts                               (1,479)
│   ├── money.ts                            (117)
│   ├── moneyHydration.ts                   (523)
│   ├── moneyMigration.ts                   (1,106)
│   ├── platformAdmin.ts                    (116)
│   ├── scans.ts                            (575)
│   ├── seed.ts                             (639)
│   ├── targets.ts                          (450)
│   ├── totp.ts                             (78)
│   └── zip.ts                              (187)
├── src/
│   ├── App.tsx                             (1,429)
│   ├── index.css
│   ├── main.tsx                            (78)
│   ├── theme/tokens.css
│   ├── components/                         (30 ملفاً — أكبرها AdminOperationsViews.tsx 9,866 سطراً)
│   ├── lib/                                (19 ملفاً)
│   └── shared/                             (6 ملفات)
├── tests/
│   ├── run-all.ts                          (11,193)
│   ├── verify-litestream-restore.ts        (997)
│   ├── test-backup-size-limit.ts           (630)
│   ├── test-encrypted-backup-stage3.ts     (411)
│   ├── test-security-phase3.ts             (131)
│   ├── test-stage2-audit.ts                (712)
│   ├── test-stage2-bugs.ts                 (458)
│   ├── test-stage2-migration.ts            (320)
│   ├── test-stage3-item3.ts                (293)
│   ├── test-xlsx-stage3.ts                 (151)
│   └── playwright/                         (9 ملفات: harness.ts + 01..08)
├── tsconfig.json
└── vite.config.ts
```

إجمالي أسطر الكود في ملفات المصدر والسكربتات والاختبارات المقيسة (`wc -l`): **109,917 سطراً** (لا يشمل ملفات `android/` و`orvex-android/` و`docs/`).

---

## 2. وظيفة كل مجلد وملف مهم

| المسار | عدد السطور | الوظيفة الفعلية |
|---|---:|---|
| `server.ts` | 10,467 | الخادم الكامل (Express): جميع مسارات `/api/*`، الوسيطات الأمنية، خدمة Vite في التطوير و`dist/` المضغوط في الإنتاج |
| `server/db.ts` | 1,479 | تهيئة SQLite (`better-sqlite3`)، المخطط، الترحيلات التلقائية، التشفير لكلمات المرور، سجل التدقيق `writeAudit` |
| `server/accounting.ts` | 3,124 | المحرك المحاسبي: حفظ المسودات، الترحيل، الإلغاء، القيود المزدوجة، المخزون، القوائم المالية، أعمار الديون، فحص الجودة `runAccountingQA` |
| `server/assistant.ts` | 3,753 | المساعد الذكي والخادم المرتبط بـ `@google/genai` (تحليل الأسئلة والأرصدة والفحوصات) |
| `server/authPolicy.ts` | 940 | سياسات الصلاحيات (`resolveEffectivePerms`)، عزل الفروع والمستودعات والمندوبين، قيود مفاتيح API، حجب الرواتب والتكلفة، حدود معدل الطلبات |
| `server/dashboardProjector.ts` | 1,050 | إسقاط وبناء بيانات لوحة العمل والمؤشرات |
| `server/money.ts` / `moneyHydration.ts` / `moneyMigration.ts` | 117 / 523 / 1,106 | حسابات الوحدات الصغرى (minor units) وتحويل/ترحيل البيانات المالية القديمة |
| `server/backupCrypto.ts` / `server/zip.ts` | 419 / 187 | تشفير النسخ الاحتياطية وبناء حزم ZIP |
| `server/scans.ts` / `server/targets.ts` / `server/totp.ts` / `server/seed.ts` | 575 / 450 / 78 / 639 | مسح الفواتير بالذكاء الاصطناعي، الأهداف والعمولات، التحقق الثنائي TOTP، البيانات الأولية |
| `server/platformAdmin.ts` | 116 | أداة إنشاء مدير المنصة (تُستدعى فقط من `scripts/create-platform-admin.ts` و`tests/run-all.ts`) |
| `src/App.tsx` | 1,429 | غلاف التطبيق الرئيسي وتوجيه الشاشات وإدارة الجلسة والحالة |
| `src/main.tsx` | 78 | نقطة دخول React مع `AppErrorBoundary` والخطوط المحلية (`Cairo`, `IBM Plex Sans Arabic`) |
| `src/shared/catalog.ts` | 1,167 | سجل الشاشات (`ORV-*`) والأدوار والأقسام |
| `src/shared/types.ts` / `workerJobs.ts` / `barcode.ts` / `zatca.ts` / `backupLimits.ts` | 549 / 457 / 347 / 88 / 55 | الأنواع المشتركة، صلاحيات عرض أنواع المستندات، الباركود، رمز الفاتورة الإلكترونية، حدود النسخ الاحتياطي |
| `src/components/*` | 30 ملفاً | جميع الشاشات والنوافذ (أضخمها `AdminOperationsViews.tsx` 9,866، `PartiesInventoryViews.tsx` 7,683، `AccountingReportsViews.tsx` 4,751، `CustodyCashExpensesViews.tsx` 4,362، `SalesPurchasesViews.tsx` 4,010) |
| `src/lib/*` | 19 ملفاً | العميل `api.ts`، العمل دون اتصال `offline.ts`، الطباعة الحرارية `thermalPrint.ts`، التصدير `exportPdfExcel.ts`، `nativeFiles.ts`، ملفات `*Hub.ts`، التنقل `navContext.tsx` |
| `scripts/` | 3 ملفات | تشغيل مدير المنصة، فحص صحة Litestream، استعادة Litestream |
| `tests/` | 19 ملفاً | `run-all.ts` + 8 اختبارات مراحل + `verify-litestream-restore.ts` + 9 ملفات Playwright |
| `android/` | — | مشروع Capacitor الفعلي مع `OrvexPrintPlugin.java` و`MainActivity.java` |
| `orvex-android/` | 17 ملفاً | هيكل أولي لـ Kotlin/Compose (غير مكتمل وغير مرتبط بالمشروع) |
| `docs/` | 14 ملفاً | متطلبات الإصدار الأول + تقارير تدقيق سابقة (`phase-1` إلى `phase-16`) |
| `.github/workflows/android-debug-apk.yml` | 79 سطراً | خط بناء GitHub Actions لـ APK التجريبي من مشروع Capacitor |

---

## 3. التقنيات المستخدمة حالياً (`package.json`, `vite.config.ts`, `capacitor.config.ts`, `litestream.yml`)

- **الواجهة الأمامية:** React `19.0.1`, Vite `8.3.0`, Tailwind CSS `4.3.3` (`@tailwindcss/vite`), `vite-plugin-pwa` `2.0.0`, `lucide-react` `0.546.0`, `@fontsource/cairo`, `@fontsource/ibm-plex-sans-arabic`.
- **الملحقات التشغيلية بالواجهة:** `@zxing/browser` & `@zxing/library` (الباركود)، `jspdf` `4.2.1`، `qrcode` `1.5.4`، `xlsx` `0.20.3` (مثبت عبر رابط CDN من SheetJS).
- **الخادم والبيانات:** Express `4.21.2`, `better-sqlite3` `13.2.0`, `@google/genai` `2.4.0`, TypeScript `7.0.2`, `tsx` `4.21.0`.
- **الجوال (النشط فعلياً):** Capacitor `9.2.1` (`@capacitor/android`, `@capacitor/core`, `@capacitor/cli`, `@capacitor/filesystem`, `@capacitor/share`) + إضافة Java أصلية `OrvexPrintPlugin.java` (`PrintManager`).
- **الجوال (هيكل أولي غير متصل):** `orvex-android/` (Kotlin + Jetpack Compose + Room + WorkManager + EncryptedSharedPreferences).
- **النسخ المستمر لقاعدة البيانات:** `litestream.yml` (تكرار SQLite إلى S3/R2، مزامنة كل 5 ثوانٍ، لقطة كل 24 ساعة، احتفاظ 168 ساعة، منفذ مقاييس `127.0.0.1:9095`).
- **PWA:** RTL عربي، `display: standalone`, `theme_color: #0D6E6E`, Workbox حد تخزين 6MB، استثناء `/api/` و`/docs/` من fallback.
- **ملاحظة:** يحتوي `android/app/src/main/AndroidManifest.xml` على `android:allowBackup="true"` و`android:usesCleartextTraffic="true"` (يُوثَّق أمنياً في الدفعة 19).

---

## 4. نقاط الدخول الرئيسية

1. **الويب:** `index.html` ← `src/main.tsx` (`AppErrorBoundary`) ← `src/App.tsx`.
2. **الخادم:** `npm run dev` / `npm start` ← `tsx server.ts` (يُشغِّل `startServer()` ما لم يُضبط `ORVEX_NO_LISTEN`).
3. **أداة CLI لمدير المنصة:** `npm run create-platform-admin` ← `scripts/create-platform-admin.ts` ← `server/platformAdmin.ts`.
4. **الاختبارات:** `npm test` ← `tsx tests/run-all.ts`؛ `npm run verify:litestream` ← `tsx tests/verify-litestream-restore.ts`.
5. **Android Capacitor:** `android/app/src/main/java/com/orvex/erp/MainActivity.java` (يسجل `OrvexPrintPlugin` ويعرض `dist/`).
6. **Android Native (هيكل أولي):** `orvex-android/app/src/main/java/com/orvex/app/MainActivity.kt` (يعرض بيانات ثابتة فقط دون ربط تنقل أو شبكة).

---

## 5. الملفات القديمة والمهجورة

- **`orvex-android/` بالكامل (17 ملفاً):** نموذج هيكلي أولي غير قابل للبناء كما هو ولا يحتوي منطقاً حقيقياً (مثال: `OrvexDatabase.kt` يذكر `// Daos will be added here` دون تعريف `orvexDao()`، و`SyncWorker.kt` يحذف عناصر outbox دون أي طلب شبكة وبقيمة `"default_tenant"` ثابتة، و`SalesScreen.kt` يعرض `#INV-001` بمبلغ `150.00 ر.س` ثابت، و`MainActivity.kt` يمرر `{}` فارغة لـ `DashboardScreen`، ولا يوجد `gradle/libs.versions.toml` ولا `gradlew`).
- **`public/assets/aistudio/` (3 صور JPEG ≈ 1.2MB):** لقطات شاشة غير مستدعاة في أي ملف كود مفحوص.
- **مستندات المراحل القديمة (`ORVEX_STAGE1_AUDIT.md`, `ORVEX_PROGRESS.md`, `ORVEX_COMPLETION_REPORT.md`, `ORVEX_ANDROID_ROADMAP.md`):** توثيق تاريخي لم يُعد التحقق منه تلقائياً، وبعض ما ورد في `ORVEX_COMPLETION_REPORT.md` يصف `orvex-android/` كـ "بنية جديدة" رغم كونها مجرد هيكل أولي غير مكتمل.

---

## 6. الملفات المكررة

- **ملفات قفل الحزم:** يوجد كلٌّ من `bun.lock` و`package-lock.json` في الجذر معاً.
- **مشروعان للأندرويد بمعرفين مختلفين:** `android/` (`com.orvex.erp` — Capacitor الفعلي) مقابل `orvex-android/` (`com.orvex.app` — هيكل Kotlin/Compose أولي).
- **تقارير تدقيق متداخلة:** `ORVEX_*.md` في الجذر مقابل 13 ملفاً في `docs/audit/phase-*.md`.
- **تداخل ملفات مساعدة (`*Hub.ts`):** `customersHub.ts`, `employeesHub.ts`, `inventoryHub.ts`, `custodyHub.ts` (سيُفحص التداخل التفصيلي في الدفعة 01).
- **تكرار `manifest`/`title`/معلومات التطبيق:** في `metadata.json` (`"Remix ORVEX | أورفكس"`), `index.html` (`"ORVEX | أورفكس — نظام المحاسبة وإدارة الأعمال"`), `vite.config.ts`, `capacitor.config.ts`.

---

## 7. الملفات التي لا يمكن تحديد وظيفتها الكاملة بعد (تحتاج تدقيق الدفعات اللاحقة)

- لا توجد ملفات مصدر مجهولة الهوية تماماً؛ كل ملف في `src/` و`server/` مستورد في التطبيق باستثناء `server/platformAdmin.ts` (المستورد من CLI والاختبارات عمداً).
- لم تُفحص تفاصيل الكود الميت أو الدوال المصدَّرة غير المستخدمة داخل الملفات الضخمة (`server.ts`, `AdminOperationsViews.tsx`, `PartiesInventoryViews.tsx`، إلخ) — ستُغطى في الدفعات 01–20.
- `data/orvex.db` + `orvex.db-wal` (1.1M): لم يُفحص محتواها بعد (سيُفحص مخططها للقراءة فقط في الدفعة 17).
- بقية شاشات `orvex-android/feature/*.kt` (مثل `AccountingScreen.kt`, `DashboardScreen.kt`, `InventoryScreen.kt`, `PartiesScreen.kt`, `SettingsScreen.kt`): لم تُقرأ أسطرها كاملةً لكن أحجامها 46–65 سطراً فقط.

---

## 8. العلاقة بين المشروع الرئيسي (الويب/Capacitor) ومشروع Android

- **الرابط الفعلي الإنتاجي:** `npm run build` يبني `dist/` من `src/`، ثم `npx cap sync android` (كما في `.github/workflows/android-debug-apk.yml`) ينسخ `dist/` إلى `android/`، ويحمّلها `MainActivity.java` مع تسجيل `OrvexPrintPlugin`.
- **الرابط غير الموجود:** `orvex-android/` **منفصل تماماً** عن المشروع الرئيسي؛ لا يستدعي أي API من `server.ts`، ولا يُستخدم في CI، ولا يطابق مخطط البيانات الفعلي (الذي يُفصَّل في الدفعة 17).

---

## 9. الأجزاء الموجودة فعلياً مقابل غير المنفذة (على مستوى الجرد فقط)

- **موجود فعلياً وموصول:** الخادم Express + SQLite، المحرك المحاسبي، نظام الصلاحيات وعزل المنشآت، واجهة React كاملة (30 مكوناً رئيسياً)، العمل دون اتصال (`offline.ts`)، المساعد الذكي (`assistant.ts` + `SmartAssistantSheet.tsx`)، التشفير للنسخ الاحتياطي، إعدادات Litestream، طباعة Android عبر `OrvexPrintPlugin.java`، حزمة اختبارات `tests/run-all.ts` + `playwright`.
- **غير منفَّذ / هيكلي فقط:** تطبيق Kotlin/Compose الأصلي (`orvex-android/`).
- **غير متحقق منه على مستوى التشغيل الفعلي في هذه الدفعة:** بناء APK الفعلي، عمل Litestream مع R2/S3، طباعة Bluetooth ESC/POS الفعلية، كاميرا الهاتف الفعلية، ومجموعة اختبارات Playwright.

---

## سجل الملفات المفحوصة مقابل غير المفحوصة (الدفعة 00)

- **مفحوصة بالكامل:** `package.json`, `metadata.json`, `tsconfig.json`, `vite.config.ts`, `capacitor.config.ts`, `litestream.yml`, `.env.example`, `index.html`, `src/main.tsx`, `.github/workflows/android-debug-apk.yml`, `android/app/build.gradle`, `android/app/src/main/AndroidManifest.xml`, `android/app/src/main/java/com/orvex/erp/MainActivity.java`, `android/app/src/main/java/com/orvex/erp/OrvexPrintPlugin.java`, `scripts/create-platform-admin.ts`, `scripts/check-backup-health.sh`, `scripts/litestream-restore.sh`, `ORVEX_ANDROID_ROADMAP.md`, `src/lib/{customersHub,employeesHub,inventoryHub,custodyHub}.ts`, `orvex-android/{app/build.gradle.kts,MainActivity.kt,OrvexDatabase.kt,OrvexDao.kt,OrvexRepository.kt,Entities.kt,SecurityManager.kt,SyncWorker.kt,SalesScreen.kt}`.
- **مفحوصة جزئياً:** `server.ts` (الأسطر 1–100 و10380–10467 فقط؛ يُفحص كاملاً في الدفعة 18).
- **مؤجلة للدفعات المخصصة:** جميع ملفات `src/components/*`, `src/shared/*`, بقية `src/lib/*`, بقية `server/*`, `tests/*`, ومحتوى `docs/*`.
