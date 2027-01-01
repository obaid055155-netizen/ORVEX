# تقرير المرحلة الثالثة: فحص المشروع وبنية الكود وخريطة الـ143 شاشة (ORVEX)

- **التاريخ (UTC):** 2026-12-30
- **الحالة:** مكتملة (تحليل شامل للكود الفعلي دون افتراضات من أسماء الملفات).

---

## 1. البنية المعمارية وتوزع الملفات

### أ) طبقة الخادم والقاعدة (`server.ts` و`server/`)
- **`server.ts` (8,239 سطراً):** خادم Express على المنفذ `3000` (أو `process.env.PORT`) يضم **125 مسار API** فعلياً، بالإضافة إلى دمج Vite في التطوير وخدمة `dist/` في الإنتاج.
- **`server/db.ts` (1,480 سطراً):** تهيئة SQLite في وضع `WAL` مع `foreign_keys = ON`، وإنشاء **48 جدولاً** وتنفيذ **20 ترحيباً/ترحيلاً (`schema_migrations` v1–v20)** وتطبيع الأدوار إلى 6 أدوار أساسية.
- **`server/money.ts` & `server/moneyHydration.ts`:** حسابات المبالغ بالوحدات الصغرى الصحيحة (`minor` — هللات/قروش) لتجنب أخطاء الفاصلة العائمة.
- **`server/accounting.ts` (2,802 سطراً):** المحرك المحاسبي والمخزني (`postDocTx`, `voidDocTx`, ميزان المراجعة، قائمة الدخل، الميزانية العمومية، أعمار الديون، متوسط التكلفة المرجح، العهدة، الإغلاق اليومي، إغلاق الفترات المحاسبية، الأصول الثابتة والإهلاك والتخارج، والاختبار المدمج `runAccountingQA`).
- **`server/authPolicy.ts`:** التحقق من الجلسات (`sha256` للتوكن)، حدود محاولات الدخول، عزل الفروع والمستودعات والمندوبين، وحماية الأدوار الخاصة بالمالك والمطور.
- **`server/totp.ts`:** مصادقة ثنائية RFC 6238 TOTP.
- **`server/dashboardProjector.ts`:** إسقاط مؤشرات لوحة التحكم والمهام حسب الدور والصلاحيات.
- **`server/targets.ts`:** حساب أهداف المبيعات والتحصيل وشرائح العمولات وسجل التعديلات.
- **`server/scans.ts`:** حفظ المستندات الممسوحة ضوئياً (`scanned_docs`) وكشف التكرار.
- **`server/assistant.ts` (3,754 سطراً):** المساعد الذكي متصل بـ`@google/genai` مع استعلامات خادم مقيدة بالمنشأة والصلاحيات (Read-only على القاعدة، كشف تكرار، الحصة الشهرية `assistant_quota_usage`، وسجل التدقيق `assistant_audit_logs`).
- **`server/backupCrypto.ts` & `server/zip.ts` & `server/platformAdmin.ts`:** تشفير النسخ بـ`AES-256-GCM + scrypt`، بناء ZIP المشروع، وأدوات مسؤول المنصة.

### ب) طبقة الواجهة (`src/`)
- **النقطة الرئيسية:** `src/App.tsx` (1,328 سطراً) + `src/lib/navContext.tsx` + `src/lib/api.ts` + `src/lib/offline.ts` (`orvex_offline_v1` على IndexedDB: مخزنا `outbox` و`cache`).
- **المكتبات المشتركة (`src/shared/`):** `catalog.ts` (143 شاشة، 24 عملة، 22 دولة عربية، شجرة الحسابات، الأدوار والمنظمات)، `types.ts`، `barcode.ts` (Code 128 + EAN-13)، `zatca.ts` (TLV QR للضرائب)، `backupLimits.ts` (حد 50MB للاستعادة)، `workerJobs.ts`.
- **الطباعة والتصدير والجوال (`src/lib/`):** `nativeFiles.ts` (تكامل Capacitor Filesystem / Share / `OrvexPrintPlugin`)، `exportPdfExcel.ts` (jsPDF بخط `IBM Plex Sans Arabic` + `xlsx 0.20.3`)، `thermalPrint.ts` (ESC/POS + Web Bluetooth/HTML)، `localPin.ts`.
- **مكونات الواجهة (`src/components/`):** 30 ملف مكون React تغطي كافة الشاشات.

---

## 2. قاعدة البيانات (48 جدولاً وعلاقاتها المنطقية)

- **الكيانات والوصول:** `tenants`, `roles`, `users`, `sessions`, `password_resets`, `branches`, `warehouses`, `cost_centers`, `dashboard_role_layouts`.
- **المحاسبة والمستندات:** `accounts`, `exchange_rates`, `parties`, `docs`, `journals`, `closed_periods`, `approvals`, `installments`, `bank_reconciliations`, `recurring_templates`, `assets`.
- **المخزون والتسعير:** `categories`, `units`, `items`, `moves`, `cost_history`, `price_batches`, `scanned_docs`.
- **المندوبين والموارد البشرية والأهداف:** `employees`, `attendance`, `leaves`, `visits`, `tasks`, `shifts`, `daily_closes`, `custody_settlements`, `sales_targets`, `target_revisions`, `commission_tiers`.
- **النظام والمساعد والتدقيق:** `apikeys`, `rules`, `notifications`, `audit`, `kv`, `idempotency_keys`, `version_snapshots`, `assistant_quota_usage`, `assistant_audit_logs`, `schema_migrations`.
- *عزل المنشآت:* كل جدول تشغيلي يحوي `tenant_id` وتُمرَّر تصفية `tenant_id = req.sessionUser.tenantId` على الخادم في جميع المسارات (باستثناء مسارات `/api/platform/*` المعزولة لدور `platform` دون وصول مالي).

---

## 3. خريطة الشاشات الـ143 بالملف والمكون ومسارات API

*(الفجوة `ORV-121..125` والمجموعة `g18` غير موجودة في `src/shared/catalog.ts`، ليصبح الإجمالي الفعلي 143 شاشة = `ORV-001..120` + `ORV-126..148`).*

| المجموعة | الشاشات | الملف والمكون الفعلي | مسارات API / الآلية الأساسية |
|---|---|---|---|
| **g1 المصادقة والتأسيس** | `ORV-001..006` | `src/components/AuthViews.tsx` (`ORV-004` غير موجود في النوع ولا يُعرض) | `POST /api/auth/login`, `POST /api/auth/register`, `GET /api/auth/test-accounts` (`ORV-006` يعرض رسالة تواصل مع المسؤول بدلاً من `/api/auth/forgot-password`) |
| **g2 الرئيسية والتنقل** | `ORV-007..011` | `ORV-007`: `DashboardView.tsx`؛ `ORV-008/009`: `ShellLayout.tsx`؛ `ORV-010/011`: `AdminOperationsViews.tsx` | `GET /api/dashboard`, `PUT /api/dashboard/layout`, `POST /api/notifications/scan`, `POST /api/notifications/read-all`, `POST /api/tasks`, `DELETE /api/tasks/:id` |
| **g3 المبيعات والفواتير** | `ORV-012..021` | `SalesPurchasesViews.tsx` + `SalesInvoiceScreen.tsx` (`014,015` داخل `013`؛ `017,018` داخل `016`؛ `020` داخل `019`) | `GET /api/docs`, `POST /api/docs/post`, `POST /api/docs/draft`, `PUT/DELETE /api/docs/:id`, `POST /api/docs/:id/void`, `POST /api/sync/push` |
| **g4 العملاء والتحصيل** | `ORV-022..029` | `PartiesInventoryViews.tsx` (`028` مدمج في `027`) + `InquiriesView.tsx` | `GET/POST /api/parties`, `GET /api/parties/:id/statement`, `POST /api/parties/reallocate`, `POST /api/parties/:id/auto-allocate`, `POST /api/docs/post` |
| **g5 الموردون** | `ORV-030..035` | `PartiesInventoryViews.tsx` | `GET/POST /api/parties`, `GET /api/parties/:id/statement`, `POST /api/docs/post` |
| **g6 المشتريات** | `ORV-036..041` | `SalesPurchasesViews.tsx` + `PurchaseInvoiceScreen.tsx` | `GET /api/docs`, `POST /api/docs/post`, `POST /api/docs/draft`, `POST /api/docs/:id/void` |
| **g7 المنتجات والمخزون** | `ORV-042..051` | `PartiesInventoryViews.tsx` + `InventoryToolsSheets.tsx` + `BarcodeScannerSheet.tsx` | `GET/POST /api/inventory/items`, `GET /api/inventory/moves`, `POST /api/inventory/meta`, `POST /api/inventory/bulk-prices/*`, `POST /api/inventory/import/*` |
| **g8 الجرد والمطابقة** | `ORV-052..057` | `PartiesInventoryViews.tsx` (مدمجة في محضر الجرد `ORV-052`) | `POST /api/docs/post` (نوع `stocktake`)، `GET /api/inventory/items` |
| **g9 العهد والاعتمادات والإغلاق** | `ORV-058..066` | `CustodyCashExpensesViews.tsx`؛ `ORV-062` -> `SalesPurchasesViews.tsx` (`038`)؛ **`ORV-064` مكرر كـ`custody_deliver` بدلاً من تسوية** | `GET /api/custody/summary`, `GET /api/custody/statement/:repId`, `POST /api/custody/settle`, `GET /api/custody/settlements`, `POST /api/approvals/:id/decide`, `POST /api/shifts/daily-close` |
| **g10 المصروفات والصناديق** | `ORV-067..076` | `CustodyCashExpensesViews.tsx` (`ORV-070` يفتح قائمة `ORV-067` دون رسم بياني مستقل) | `POST /api/docs/post`, `POST /api/accounting/bank-reconcile`, `GET /api/accounting/bank-reconciliations`, `GET /api/accounting/overview` |
| **g11 الحركة والتدقيق** | `ORV-077..078` | `AdminOperationsViews.tsx` | `GET /api/operations/bundle`, `GET /api/docs` |
| **g12 الموظفون والأدوار** | `ORV-079..084` | `AdminOperationsViews.tsx` + `TeamWorkersCard.tsx` + `RolePermissionHelpers.tsx` | `GET /api/operations/bundle`, `POST/PUT/DELETE /api/hr/users*`, `POST/PUT /api/hr/employees*`, `GET/POST/DELETE /api/hr/roles*`, `POST /api/hr/attendance`, `POST /api/hr/leaves` |
| **g13 الأداء والعمولات** | `ORV-085..086` | `TargetsPerformanceViews.tsx` | `GET/POST/PUT/DELETE /api/targets*` |
| **g14 المحاسبة والقيود** | `ORV-087..097` | `AccountingReportsViews.tsx` | `GET /api/accounting/overview`, `POST /api/accounting/accounts`, `POST /api/accounting/cost-centers`, `POST /api/accounting/reopen-period`, `POST /api/docs/post` |
| **g15 التقارير والتصدير** | `ORV-098..105` | `AccountingReportsViews.tsx` (`103` -> `TargetsPerformanceViews.tsx`؛ `105` يقع في `098`) | `GET /api/reports/aging`, `GET /api/accounting/overview`, `exportPdfExcel.ts`, `DocumentShareSheet.tsx` |
| **g16 المندوبون والزيارات** | `ORV-106..109` | `106..108`: `AdminOperationsViews.tsx` (`107,108` يعرضان قائمة `106` نفسها)؛ `109`: `TargetsPerformanceViews.tsx` | `POST /api/visits`, `POST /api/visits/reorder`, `GET/POST/PUT /api/targets*` |
| **g17 الإعدادات والنسخ والمزامنة** | `ORV-110..120` | `110`: `SettingsCenterView.tsx`؛ `111..120`: `AdminOperationsViews.tsx` + `EncryptedBackupPanel.tsx` (`114` بلا فرع خاص؛ `118` مدمجة في `117`) | `PUT /api/settings`, `POST /api/settings/branches*`, `POST /api/settings/exchange-rates`, `GET /api/backup/export`, `POST /api/backup/export-encrypted`, `POST /api/backup/restore`, `POST /api/sync/push`, `PUT /api/platform/tenants/:id/subscription` |
| **g19 الأصول الثابتة** | `ORV-126..129` | `AccountingReportsViews.tsx` (`127,128` نماذج منبثقة داخل `126`؛ `129` يعرض `126` مع زر طباعة) | `POST /api/assets`, `POST /api/docs/post` (`depreciation`, `asset_disposal`) |
| **g20 المحوّلة (إلغاء POS)** | `ORV-130..132` | `App.tsx:1220` يحولها صراحةً إلى `SalesPurchasesViews.tsx` (`ORV-012`) مع الإبقاء على نوع `pos` في القاعدة | `GET /api/docs`, `POST /api/shifts/open`, `POST /api/shifts/close` |
| **g21 التكاملات والمطور** | `ORV-133..136` | `AdminOperationsViews.tsx` (`135` يشترك في كتلة `133..137` دون جدول سجل تكاملات مستقل) | `POST/PUT/DELETE /api/integrations/apikeys*`, `POST/PUT/DELETE /api/rules*` |
| **g22 القنوات والأدوات والجديد** | `ORV-137..148` | `137..139,141`: `AdminOperationsViews.tsx` (**`ORV-140` يرجع `null`**)؛ `142..146`: `MobileUtilitiesViews.tsx`؛ `147`: `RecurringTransactionsView.tsx`؛ `148`: `InquiriesView.tsx` | `GET/POST/DELETE /api/snapshots*`, `GET /api/project/download-zip`, `POST /api/qa/run`, `GET/POST /api/kv/:bucket`, `GET/POST/PUT/DELETE /api/recurring*`, `GET /api/platform/tenants` |

---

## 4. ملاحظات معمارية ومخالفة قواعد المالك للمراجعة

1. **الشاشات المفقودة/غير المكتملة المكتشفة من الكود (بانتظار اختبار Playwright الفعلي في المراحل 4–10):**
   - `ORV-004` (`اختيار نوع الحساب`): مفقودة تماماً من `AuthViews.tsx`.
   - `ORV-006` (`استعادة كلمة المرور`): واجهة تعرض رسالة ثابتة فقط رغم وجود مسارات `/api/auth/forgot-password` و`/api/auth/reset-password` في `server.ts`.
   - `ORV-064` (`تسوية العهدة`): تعيد استخدام نموذج `custody_deliver` (`ORV-061`) بدلاً من تسوية العهدة الفعلية (`/api/custody/settle` الموجود في `ORV-066`).
   - `ORV-114` (`ترقيم المستندات`): بدون فرع خاص في `AdminOperationsViews.tsx:3404` فتسقط في شاشة الإعدادات العامة، بينما الحقول الفعلية في `ORV-112`.
   - `ORV-140` (`حسابات الاختبار والتسليم`): غير منفذة وترجع `null` (`AdminOperationsViews.tsx:6547`).
   - الشاشات الجزئية/المتداخلة: `ORV-070`, `ORV-105`, `ORV-107`, `ORV-108`, `ORV-118`, `ORV-129`, `ORV-135`, `ORV-137`.
2. **ملاحظات توافق قواعد المالك (للمراجعة دون تغيير غير مأذون):**
   - `ShellLayout.tsx`: القائمة الجانبية تضم 13 قسماً قابلاً للفتح (خلاف قاعدة قصر الجانبية على الإعدادات والنسخ والمزامنة والمساعدة كقائمة أسطر).
   - `SettingsCenterView.tsx` (`ORV-110`): عناوين التبويبين حالياً `"كل الإعدادات"` و`"قواعد المبيعات"` (المطلوب في القاعدة `"المبيعات"` و`"عام"`).

---

## 5. ما تم وما لم يتم
- **ما تم:** جرد جميع ملفات الخادم والواجهة، الجداول الـ48، مسارات API الـ125، وربط كل شاشة من الـ143 بالملف والمكون ومسارات API الفعلية.
- **ما لم يتم:** التشغيل الفعلي لاختبارات Playwright على الواجهات وعلى الـ143 شاشة، والفحوص الوظيفية والمحاسبية والأمنية والأوفلاين والإصلاحات.
- **الانتقال:** التقدم مباشرة إلى **المرحلة الخامسة والرابعة (إنشاء وتشغيل اختبارات Playwright وفحص الشاشات الـ143 فعلياً على المقاسات الثلاثة)** مع استخدام قاعدة بيانات معزولة (`/tmp/orvex-pw-test.db`) ومنفذ مستقل (`3100`).
