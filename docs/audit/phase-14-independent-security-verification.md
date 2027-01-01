# تقرير المرحلة 14 — التحقق الأمني المستقل من إصلاحات المرحلة 13

**التاريخ:** 2026-12-29  
**النوع:** مراجعة أمنية مستقلة (قراءة واختبار فقط — صفر تعديلات على ملفات المشروع أو قاعدة الإنتاج أو الإعدادات أو الحزم).  
**الحكم النهائي:** **إغلاق جزئي — لا يُنصح بالانتقال إلى تجهيز Android التجريبي قبل إغلاق ثغرة المصادقة المزدوجة (`Bearer token` + `X-API-Key`) وتقييد المسارات التشغيلية الإضافية لمفاتيح API.**

---

## 1. مراجعة تقرير المرحلة 13 والنسخة الاحتياطية واختبار الاستعادة

### أ. التقرير `docs/audit/phase-13-security-fixes.md`
- موجود ومكتمل (90 سطراً)، يوضح النسخة الاحتياطية، السبب الجذري، الملفات المعدلة، نتائج الاختبارات، والملاحظات المتبقية.

### ب. التحقق من ملفات `backups/phase13-20261229/`
- `orvex-db-consistent.db` (`516,096` بايت) — `SHA256SUMS: OK`.
- `orvex-code-complete.tar.gz` (`4,125,042` بايت) — `SHA256SUMS: OK`.
- ملاحظة تنظيمية (منخفضة): يوجد بجانب النسخة ملفان مؤقتان `orvex-db-consistent.db-wal` (`0` بايت) و`orvex-db-consistent.db-shm` (`32,768` بايت) نتجا عن فتح الملف بوضع القراءة مع تفعيل WAL سابقاً، ولم يؤثرا على صحة النسخة.

### ج. اختبار الاستعادة الفعلي في بيئة معزولة (`/tmp/orvex-phase14-restore`)
- نُسخ `orvex-db-consistent.db` إلى `/tmp/orvex-phase14-restore/db/orvex.db` وفُك أرشيف `orvex-code-complete.tar.gz` إلى `/tmp/orvex-phase14-restore/code/`.
- **نتيجة قاعدة البيانات المستعادة:**
  - `PRAGMA integrity_check`: `ok`
  - `PRAGMA foreign_key_check`: `[]`
  - عدد الجداول: `48` جدولاً (شاملة `docs`, `journals`, `kv`, `apikeys`, `tenants`, `users`, `schema_migrations`)
  - جدول الترحيلات `schema_migrations`: `20` سجلاً (ملاحظة: فُحص الاسم الفعلي `schema_migrations` وليس `_migrations`).
  - عدد المنشآت / المستخدمين / مفاتيح API: `0 / 0 / 0` (مطابق لقاعدة الإنتاج الفارغة).
- **نتيجة أرشيف الكود المستعاد:** يحتوي `server.ts`, `server/`, `src/`, `android/`, `tests/`, `docs/`, `package.json`, `package-lock.json`, `bun.lock`, `capacitor.config.ts`, `vite.config.ts`, `tsconfig.json`, `index.html`, `public/`, `.env.example`, `.github/`.
- حُذف مجلد الاستعادة المؤقت `/tmp/orvex-phase14-restore` بعد التحقق.
- **الفرق بين سلامة النسخة واختبار استعادتها:** التحقق من `SHA256` و`integrity_check` يثبت أن الملفات لم تتلف بنيوياً ولم تُعدّل بعد الحفظ، بينما **اختبار الاستعادة الفعلي** يثبت أن الأرشيف قابل لفك الضغط، وملفات الكود الأساسية موجودة، وقاعدة البيانات المستعادة تُفتح فعلياً وتُقرأ جداولها وترحيلاتها وقيودها دون أخطاء. (لم يُجرَ تشغيل كامل لخادم Express فوق الكود المستعاد في `/tmp` بدون `node_modules`).
- **قاعدة الإنتاج `data/orvex.db`:** لم تُعدّل (`Dec 30 04:22`، `4096` بايت، `orvex.db-wal` بحجم `1,141,272` بايت، `integrity_check = ok`، `foreign_key_check = []`).

---

## 2. نتائج الاختبار العملي لثغرة مفاتيح API (على خوادم `/tmp` معزولة)

| السيناريو المختبر عملياً | النتيجة الفعلية | التقييم |
|---|---|---|
| `platform` يحاول إنشاء مفتاح API (`POST /api/integrations/apikeys`) | `403` | نجح |
| `owner` منشأة A ينشئ مفتاحاً داخل منشأته | `200` | نجح |
| `owner` منشأة B ينشئ مفتاحاً داخل منشأته | `200` | نجح |
| مفتاح منشأة A يقرأ عميل B (`GET /api/parties/:bId`) أو قائمة العملاء | `404`، `aLeaksB = false`، `aDocsCount = 6` | نجح |
| مفتاح منشأة B يقرأ عميل A (`GET /api/parties/:aId`) أو قائمة العملاء | `404`، `bLeaksA = false`، `bDocsCount = 0` | نجح |
| مفتاح A يقرأ كشف حساب B / مفتاح B يقرأ كشف حساب A | `404` / `404` | نجح |
| `owner` A يحاول حذف مفتاح B / `owner` B يحاول حذف مفتاح A | `404` / `404` | نجح |
| مفتاح معطّل عبر `X-API-Key` و`Bearer orvex_live_...` | `401` / `401` | نجح |
| مفتاح محذوف عبر `X-API-Key` | `401` | نجح |
| مفتاح قديم بلا `apikey_meta` في `kv` | `401` (Fail-Closed) | نجح |
| جلسة **Cookie** لـ `platform` + `X-API-Key` | `403` | نجح |
| جلسة **Cookie** لـ `platform` + `Bearer orvex_live_...` | `403` | نجح |
| **`Authorization: Bearer <platformToken>` + `X-API-Key: <tenantKey>`** | **`200` على `/api/docs` و`/api/inventory/items`، و`200` على `/api/accounting/overview` بمفتاح `accounting_read`!** | **فشل — ثغرة مؤكدة (مرتفعة / P1)** |
| **`Authorization: Bearer <ownerAToken>` + `X-API-Key: <tenantBKey>`** | **`200` (يُبدّل الجلسة صامتاً إلى مفتاح المنشأة B بدلاً من الرفض!)** | **فشل — ثغرة مصادقة مزدوجة (متوسطة-مرتفعة / P1)** |
| مفتاح `sales` يحاول الوصول إلى المحاسبة والعهدة والاعتمادات وأعمار الديون | جميعها `403` (انظر المصفوفة أدناه) | نجح |

**السبب الجذري للثغرة المؤكدة:** في `server.ts` داخل `attachSession`، عند وجود `presentedApiKey` (`X-API-Key` أو `Bearer orvex_live_...`) يتحقق الكود فقط من `cookies.orvex_sid` ولا يتحقق من وجود `Authorization: Bearer <sessionToken>` مختلف في نفس الطلب، لذا يتجاوز فحص دور `platform` إذا أُرسل رمز `platform` في ترويسة `Authorization` بالتزامن مع `X-API-Key`.

---

## 3. مراجعة شاملة عملية لمسارات API التي تقبل `X-API-Key` أو `Bearer orvex_live_`

*الاختبار نُفّذ فعلياً ضد خادم معزول بمفاتيح: `sales` قراءة، `sales` قراءة+كتابة، `Bearer sales` قراءة، `accounting_read` قراءة، و`inventory` قراءة.*

| المسار HTTP | نوع المصادقة المختبر | الصلاحية / السلوك الفعلي | `salesRead` | `salesRW` | `bearerSalesRead` | `accRead` | `invRead` |
|---|---|---|---:|---:|---:|---:|---:|
| `GET /api/docs` | `X-API-Key` / `Bearer` | مستندات مسموحة للنطاق | 200 | 200 | 200 | 200 | 200 |
| `GET /api/parties` | `X-API-Key` / `Bearer` | عملاء/موردون (محجوب عن `inventory`) | 200 | 200 | 200 | 200 | 403 |
| `GET /api/inventory/items` | `X-API-Key` / `Bearer` | أصناف المنشأة | 200 | 200 | 200 | 200 | 200 |
| `GET /api/accounting/overview` | `X-API-Key` / `Bearer` | `ORV-087:view` | 403 | 403 | 403 | 200 | 403 |
| `POST /api/accounting/accounts` | `X-API-Key` / `Bearer` | `ORV-088:add` + write | 403 | 403 | 403 | 403 | 403 |
| `GET /api/accounting/bank-reconciliations` | `X-API-Key` / `Bearer` | `ORV-076`/`ORV-100:view` | 403 | 403 | 403 | 200 | 403 |
| `POST /api/accounting/cost-centers` | `X-API-Key` / `Bearer` | `ORV-096:add` + write | 403 | 403 | 403 | 403 | 403 |
| `POST /api/accounting/reopen-period` | `X-API-Key` / `Bearer` | `ORV-097:approve` + write | 403 | 403 | 403 | 403 | 403 |
| `GET /api/custody/summary` | `X-API-Key` / `Bearer` | `ORV-058`/`065`/`101:view` | 403 | 403 | 403 | 200 | 403 |
| `GET /api/custody/settlements` | `X-API-Key` / `Bearer` | `ORV-058`/`066`/`101:view` | 403 | 403 | 403 | 200 | 403 |
| `GET /api/custody/statement/:repId` | `X-API-Key` / `Bearer` | `ORV-058`/`065`/`101:view` | 403 | 403 | 403 | 200 | 403 |
| `GET /api/approvals` | `X-API-Key` / `Bearer` | `ORV-063`/`058:view` | 403 | 403 | 403 | 403 | 403 |
| `GET /api/reports/aging?type=receivable` | `X-API-Key` / `Bearer` | `ORV-098:view` لمفاتيح API | 403 | 403 | 403 | 200 | 403 |
| `GET /api/reports/aging?type=payable` | `X-API-Key` / `Bearer` | `ORV-098:view` لمفاتيح API | 403 | 403 | 403 | 200 | 403 |
| `GET /api/shifts/daily-closes` | `X-API-Key` / `Bearer` | `ORV-066`/`065:view` | 403 | 403 | 403 | 403 | 403 |
| **`GET /api/operations/bundle`** | `X-API-Key` / `Bearer` | **بلا `rejectApiKeyAuth`** — سرّب `employees:2`, `assets:1`, `shifts:1` (`users:0`, `apikeys:0`) | **200** | **200** | **200** | **200** | **200** |
| **`GET /api/targets`** | `X-API-Key` / `Bearer` | بلا `rejectApiKeyAuth` | **200** | **200** | **200** | 403 | 403 |
| `GET /api/recurring` | `X-API-Key` / `Bearer` | `ORV-147:view` | 403 | 403 | 403 | 403 | 403 |
| **`GET /api/scans`** | `X-API-Key` / `Bearer` | **بلا `rejectApiKeyAuth`** | **200** | **200** | **200** | **200** | **200** |
| `GET /api/kv/apikey_meta:<id>` | `X-API-Key` / `Bearer` | مرفوض عبر قائمة `KV_BUCKET_POLICY` | 400 | 400 | 400 | 400 | 400 |
| `GET /api/kv/docNumbering` | `X-API-Key` / `Bearer` | `ORV-114:view` | 403 | 403 | 403 | 403 | 403 |
| **`GET /api/kv/digitalWallets`** | `X-API-Key` / `Bearer` | يُسمح لـ `salesRW` عبر `ORV-013:view` | 403 | **200** | 403 | 403 | 403 |
| **`GET /api/assistant/quota`** | `X-API-Key` / `Bearer` | **بلا `rejectApiKeyAuth`** | **200** | **200** | **200** | **200** | **200** |
| `GET /api/assistant/audit` | `X-API-Key` / `Bearer` | owner-only داخلياً | 403 | 403 | 403 | 403 | 403 |
| **`POST /api/assistant/chat`** | `X-API-Key` / `Bearer` | **بلا `rejectApiKeyAuth`** | 403 | **200** | 403 | 403 | 403 |
| **`POST /api/notifications/read-all`** | `X-API-Key` / `Bearer` | **بلا `rejectApiKeyAuth`** | 403 | **200** | 403 | 403 | 403 |
| **`POST /api/notifications/scan`** | `X-API-Key` / `Bearer` | **بلا `rejectApiKeyAuth`** | 403 | **200** | 403 | 403 | 403 |
| `POST /api/sync/legacy-audit` | `X-API-Key` / `Bearer` | owner-only داخلياً | 403 | 403 | 403 | 403 | 403 |
| **`POST /api/sync/push`** | `X-API-Key` / `Bearer` | **بلا `rejectApiKeyAuth`** | 403 | **200** | 403 | 403 | 403 |
| `GET /api/backup/export` | `X-API-Key` / `Bearer` | `requireOwnerOnly` | 403 | 403 | 403 | 403 | 403 |
| `PUT /api/settings` | `X-API-Key` / `Bearer` | `requireOwnerOnly` | 403 | 403 | 403 | 403 | 403 |
| `GET /api/snapshots` | `X-API-Key` / `Bearer` | `requireOwnerOnly` | 403 | 403 | 403 | 403 | 403 |
| `GET /api/hr/roles/matrix` | `X-API-Key` / `Bearer` | `requireOwnerOnly` | 403 | 403 | 403 | 403 | 403 |
| `POST /api/hr/users` | `X-API-Key` / `Bearer` | `requireOwnerOnly` | 403 | 403 | 403 | 403 | 403 |
| `POST /api/hr/leaves` | `X-API-Key` / `Bearer` | يرفض غياب موظف / write | 403 | 403 | 403 | 403 | 403 |
| `GET /api/integrations/apikeys` | `X-API-Key` / `Bearer` | `requireOwnerOnly` + `rejectApiKeyAuth` | 403 | 403 | 403 | 403 | 403 |
| `POST /api/integrations/apikeys` | `X-API-Key` / `Bearer` | `requireOwnerOnly` + `rejectApiKeyAuth` | 403 | 403 | 403 | 403 | 403 |
| `GET /api/platform/tenants` | `X-API-Key` / `Bearer` | `requirePlatformAdmin` | 403 | 403 | 403 | 403 | 403 |
| `POST /api/qa/run` | `X-API-Key` / `Bearer` | `requirePlatformAdmin` | 403 | 403 | 403 | 403 | 403 |
| `GET /api/project/download-zip` | `X-API-Key` / `Bearer` | `requirePlatformAdmin` | 403 | 403 | 403 | 403 | 403 |
| `GET /api/auth/me` | `X-API-Key` | يُرجع هوية المفتاح (`roleKey: sales`, `id: apikey:...`) | 200 | — | — | — | — |

---

## 4. مراجعة `ORV-140` وكلمات المرور

- **استجابة `GET /api/auth/test-accounts` (`demoMode=true`):** `200 OK`، المفاتيح: `["roleKey","labelAr","labelEn","email","taglineAr","descAr"]` فقط — **`hasPasswordField = false`**.
- **توافق أسماء الحقول مع `DeveloperTestAccountsView`:** متطابق 100% (`email`, `roleKey`, `labelAr`, `labelEn`, `taglineAr`, `descAr`).
- **الأدوار العربية:** يُرجع الخادم **5 أدوار تشغيلية عربية** (`مدير المنشأة`, `المشرف`, `المحاسب`, `موظف المبيعات`, `أمين المخزون`) ويحجب الدور السادس (`مسؤول المنصة / platform`) عمداً لأسباب أمنية، وهو ما توضحه واجهة `ORV-140` حرفياً.
- **الوضع الإنتاجي (`ORVEX_DEMO_MODE=false`):**
  - `GET /api/auth/test-accounts`: `403`
  - `POST /api/auth/login` بحساب `owner@orvex.app`: `401`
  - `POST /api/auth/demo-switch`: `403`
- **البحث عن كلمات مرور ثابتة:** لم يُعثر على أي كلمة مرور تجريبية ثابتة داخل `src/` أو `dist/` أو `server.ts`. الوحيدة الموجودة في `server/seed.ts:20-25` داخل `TEST_ACCOUNTS` ومقيّدة بشرط `if (!isDemoModeEnabled()) return;`.

---

## 5. إعادة تشغيل الاختبارات على الكود الحالي

| الحزمة | النتيجة المعاد تشغيلها |
|---|---|
| `npm test` (`tests/run-all.ts`) | **40/40 نجح** |
| `tests/playwright/07-phase13-security.ts` | **10/10 نجح** *(ملاحظة: لا يختبر بعد حالة `Bearer <platformToken>` + `X-API-Key`!)* |
| `tests/test-stage3-item3.ts` | **22/22 نجح** |
| `tests/playwright/06-phase10-regressions.ts` | **4/4 نجح** |
| `tests/playwright/04-rbac-tenant-isolation.ts` | **11/11 نجح** |
| `tests/playwright/03-accounting-inventory.ts` | **8/8 نجح** |
| `tests/playwright/05-offline-sync.ts` | **4/4 نجح** |
| **مسبار التحقق المستقل (Phase 14 Live Probe)** | **كشف ثغرة المصادقة المزدوجة عبر `Bearer + X-API-Key` وغياب `rejectApiKeyAuth` عن عدة مسارات** |

### ما تم فحصه نظرياً أو لم يُعد تشغيله في هذه الجولة
- لم يُعد تشغيل `01-screens-and-responsive.ts` و`02-functional-e2e.ts` في هذه الجولة (اكتفينا بنتائج المرحلة 13 لهما).
- لم يُشغّل خادم Express كامل فوق ملفات الكود المستعادة في `/tmp` (فُحص الأرشيف + سلامة SQLite وجداولها فقط).
- لم يُختبر كل مسار فرعي للـ `POST`/`PUT`/`DELETE` داخل المبيعات والمشتريات والمخزون بمفاتيح `salesRW`/`inventoryRW`.

---

## 6. الثغرات والملاحظات المتبقية حسب الخطورة

| الدرجة | الوصف | الدليل |
|---|---|---|
| **مرتفعة (P1)** | قبول المصادقة المزدوجة عند إرسال `Authorization: Bearer <platformToken>` مع `X-API-Key: <tenantKey>`، حيث يتجاهل `attachSession` ترويسة `Authorization` ويمرر طلب `platform` بهوية مفتاح المنشأة. وينطبق نفس الخلل على `Bearer <ownerA>` + `X-API-Key <tenantB>` (يُبدّل الجلسة صامتاً). | `dualPlatBearer_docs=200`, `dualPlatBearer_inv=200`, `dualPlatBearer_accKey_acc=200`, `dualOwnerBearerXKey=200` |
| **متوسطة (P2)** | غياب `rejectApiKeyAuth` عن `GET /api/operations/bundle`، ما يتيح لأي مفتاح API (`sales`/`inventory`) قراءة قوائم `employees` و`assets` و`shifts` (وإن كانت `users`/`apikeys`/`payroll` محجوبة). | `salesReadOpsLeak: { employees: 2, assets: 1, shifts: 1, users: 0, apikeys: 0 }` |
| **متوسطة (P2)** | غياب `rejectApiKeyAuth` عن `/api/scans` و`/api/assistant/quota` و`/api/assistant/chat` و`/api/notifications/read-all` و`/api/notifications/scan` و`/api/sync/push` و`/api/targets`، ما يوسع سطح تعرض مفاتيح API خارج نطاقها التشغيلي المقصود. | جميعها أعادت `200` في المصفوفة أعلاه |
| **منخفضة (P3)** | وجود ملفَي `-wal` (`0` بايت) و`-shm` داخل مجلد النسخة الاحتياطية `backups/phase13-20261229/`. | `ls -la backups/phase13-20261229/` |
| **منخفضة / معلومة** | نطاق `accounting_read` يعطي قراءة لـ `bank-reconciliations` و`custody/*` و`reports/aging`، ويحتاج تأكيداً من المالك إن كان مقصوداً. وملاحظات Android السابقة (`usesCleartextTraffic="true"`، أصول قديمة، غياب `AAB`/التوقيع) لم تُمس في هذه المرحلة. | المصفوفة أعلاه |

---

## 7. الحكم النهائي

**لا يُنصح بالانتقال مباشرةً إلى تجهيز Android التجريبي قبل إصلاح سريع ومحدد (Phase 14.1):**
1. تحديث `attachSession` لرفض أي طلب يجمع بين `X-API-Key` (أو `Bearer orvex_live_...`) وأي جلسة أخرى (`Cookie` أو `Authorization: Bearer <token>`) بـ **`403`** دائماً.
2. إضافة `rejectApiKeyAuth` على المسارات غير المخصصة لمفاتيح API (`/api/operations/bundle`, `/api/scans`, `/api/assistant/*`, `/api/notifications/*`, `/api/sync/*`, `/api/targets`).
3. إضافة فحوص تلك الحالات إلى `tests/playwright/07-phase13-security.ts` وإعادة التحقق، وبعدها يصبح الانتقال إلى تجهيز Android التجريبي آمناً تماماً.
