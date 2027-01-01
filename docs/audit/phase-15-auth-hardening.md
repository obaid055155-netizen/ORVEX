# تقرير المرحلة 15 — الإصلاح النهائي لثغرات المصادقة P1 وP2

**التاريخ:** 2026-12-30  
**المرجع:** `docs/audit/phase-14-independent-security-verification.md`  
**النطاق:** إصلاح أمني محدود النطاق لإغلاق ثغرتي المصادقة المزدوجة (**P1**) واتساع مسارات مفاتيح API (**P2**) دون إعادة بناء المشروع أو تغيير بنيته أو المساس بقاعدة الإنتاج `data/orvex.db`.  
**الحكم النهائي:** **تم إغلاق P1 وP2 بالكامل والتحقق منهما بالاختبار الحي عبر جميع الحزم.**

---

## 1. النسخة الاحتياطية قبل التعديل والتحقق منها

- **المسار:** `backups/phase15-pre-fix-20261230/`
- **الملفات (نظيفة دون أي ملفات `-wal` أو `-shm` جانبية):**
  - `orvex-db-consistent.db` (`516,096` بايت)
  - `orvex-code-complete.tar.gz` (`4,140,303` بايت)
  - `SHA256SUMS` (`182` بايت)
- **نتيجة التحقق:**
  - `sha256sum -c SHA256SUMS`:
    - `orvex-db-consistent.db: OK`
    - `orvex-code-complete.tar.gz: OK`
  - فحص نسخة مؤقتة من قاعدة النسخة الاحتياطية (`/tmp/p15_bkp_check.db`):
    - `PRAGMA integrity_check`: `ok`
    - `PRAGMA foreign_key_check`: `[]`
    - عدد الجداول: `48`، وسجلات `schema_migrations`: `20`.

---

## 2. السبب الجذري للثغرات

1. **ثغرة P1 — المصادقة المزدوجة والتبديل الصامت:**  
   في `server.ts` داخل `attachSession` كان فحص التعارض يكتفي بمقارنة مفتاح API مع `cookies.orvex_sid` فقط، ولا يتحقق من وجود ترويسة `Authorization: Bearer <token>` أو ترويسات متعارضة/فارغة/مشوهة أو اختلاف `Bearer` عن `Cookie`؛ فكان الخادم يتجاهل `platformToken` أو `ownerAToken` ويمرر الطلب صامتاً بهوية مفتاح API.
2. **ثغرة P2 — غياب قائمة سماح مركزية لمفاتيح API:**  
   كان تقييد مفاتيح API يعتمد على استدعاء `rejectApiKeyAuth` يدوياً داخل كل مسار، فسقطت **8 مسارات** (`/api/operations/bundle`, `/api/scans`, `/api/targets`, `/api/assistant/quota`, `/api/assistant/chat`, `/api/notifications/read-all`, `/api/notifications/scan`, `/api/sync/push`) وأصبح أي مفتاح API قادراً على استدعائها.
3. **خلل جانبي اكتُشف أثناء الاختبار الشامل (ترويسة `Bearer` فارغة):**  
   بعد تفعيل رفض ترويسات `Authorization` الفارغة أو غير الصالحة بـ `403`، كشف الاختبار عن موضعين كانا يرسلان `Authorization: Bearer ` بقيمة فارغة عند غياب رمز جلسة:
   - عميل فعلي في `src/components/MobileUtilitiesViews.tsx:1228` (`handleExportBundle`).
   - دالة مساعدة في اختبار `tests/playwright/04-rbac-tenant-isolation.ts:46` (`callApi`).

---

## 3. الملفات المعدّلة ونطاق الأسطر

| الملف | الأسطر | التغيير المنفذ |
|---|---|---|
| `server/authPolicy.ts` | `474–592` | إضافة `AuthSourceResult` ودالة `detectAndValidateAuthSources` المركزية، وإضافة قائمة السماح `API_KEY_ALLOWED_ROUTES` (17 قاعدة) ودالة `isApiKeyRouteAllowed` (رفض افتراضي Deny-by-Default). |
| `server.ts` | `44–62` (استيرادات)، `272–315` (`attachSession` و`PUBLIC_AUTH_SESSION_RESET_PATHS`)، `409–422` (حارس مسارات مفاتيح API) | ربط كشف التعارضات ورفضها بـ `403` دون أي fallback صامت، وفحص `isApiKeyRouteAllowed` قبل أي استعلام لمفتاح API وداخل حارس الصلاحيات (دفاع بالعمق). |
| `src/components/MobileUtilitiesViews.tsx` | `1227–1232` | عدم إرسال ترويسة `Authorization` إذا كان `getAuthToken()` فارغاً أثناء تصدير حزمة الربط. |
| `tests/playwright/04-rbac-tenant-isolation.ts` | `43–51` | عدم إرسال ترويسة `Authorization` إذا كان `token` فارغاً في `callApi` (طلب التسجيل غير المصادَق). |
| `tests/playwright/08-phase15-auth-hardening.ts` | ملف جديد (`390` سطراً) | اختبارات هجومية إلزامية لـ P1 وP2 وعدم التراجع (`23` اختباراً، منها مصفوفة `98` مساراً × ترويستين = `196` طلباً). |

*ملاحظة:* لم تُعدّل أي بنية بيانات، ولم يُمس `server/authPolicy.ts` لإضعاف قواعد الرفض.

---

## 4. آلية الإصلاح

### أ. إصلاح P1 — `detectAndValidateAuthSources` (`server/authPolicy.ts:485–552`)
- يرفض بـ **`403`** دون أي fallback صامت كل الحالات التالية:
  - تعدد ترويسات `X-API-Key` أو `Authorization`.
  - ترويسة `X-API-Key` فارغة أو غير صالحة.
  - أي جمع بين `X-API-Key` وأي ترويسة `Authorization` (سواء `platform` أو مالك أو عامل أو مفتاح آخر أو ترويسة غير صالحة).
  - أي جمع بين `X-API-Key` أو `Bearer orvex_live_` وأي جلسة `Cookie` (`orvex_sid`).
  - ترويسة `Authorization` بصيغة غير `Bearer` أو برمز `Bearer` فارغ.
  - اختلاف `Bearer` عن `Cookie` في الطلبات العادية.
- **الاستثناءات الضيقة للمتصفح العادي فقط:**
  - إذا تطابق `Bearer` (ليس مفتاح API) مع `Cookie` (نفس رمز الجلسة)، يُقبل الطلب طبيعياً (`200`).
  - على مسارات `PUBLIC_AUTH_SESSION_RESET_PATHS` (`/auth/login`, `/auth/register`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`) يُسمح بتجاهل تعارض `Bearer`/`Cookie` غير المتعلق بمفاتيح API لتجنب قفل المستخدم من تسجيل الدخول برمز قديم، بينما **يستمر رفض أي مفتاح API متعارض بـ `403`**.

### ب. إصلاح P2 — `API_KEY_ALLOWED_ROUTES` و`isApiKeyRouteAllowed` (`server/authPolicy.ts:564–592`)
- سياسة **Deny-by-Default**: أي طلب يحمل `X-API-Key` أو `Bearer orvex_live_` على أي مسار/طريقة خارج القائمة يُرفض فوراً بـ **`403`** حتى قبل البحث عن المفتاح في قاعدة البيانات (بما في ذلك المفاتيح غير المعروفة).
- يرفض `isApiKeyRouteAllowed` أيضاً أي مسار يحتوي `\0` أو `\\` أو `..` أو ترميز `%2f` / `%5c` / `%2e` ويُوحّد الشرطات المائلة النهائية (`trailing slashes`).
- أُعيد الفحص داخل حارس مفاتيح API (`server.ts:409–422`) كطبقة دفاع بالعمق.

---

## 5. نتائج الاختبارات الهجومية: قبل (المرحلة 14) مقابل بعد (المرحلة 15)

| السيناريو الهجومي | قبل (المرحلة 14) | بعد (المرحلة 15) |
|---|---|---|
| `Authorization: Bearer <platformToken>` + `X-API-Key: <tenantKey>` (`/api/docs`) | `200` (ثغرة P1) | **`403`** (`leaked=false`) |
| `Authorization: Bearer <platformToken>` + `X-API-Key: <tenantKey>` (`/api/inventory/items`) | `200` (ثغرة P1) | **`403`** (`leaked=false`) |
| `Authorization: Bearer <platformToken>` + `X-API-Key: <accounting_read>` (`/api/accounting/overview`) | `200` (ثغرة P1) | **`403`** (`leaked=false`) |
| `Authorization: Bearer <ownerA>` + `X-API-Key: <tenantB>` (`/api/docs`, `/api/parties`) | `200` (تبديل صامت) | **`403`** (`leaked=false`) |
| `Cookie <ownerA>` + `X-API-Key: <tenantB>` (`/api/docs`, `/api/parties`) | مرفوض/غير موحد | **`403`** (`leaked=false`) |
| `Cookie <platform>` + `X-API-Key` أو `Bearer orvex_live_` | `403` | **`403`** |
| `ownerA Bearer` + `tenantA API key` / مفتاحان مختلفان / مصدر أول غير صالح + مصدر ثانٍ صالح | غير مفحوص مركزياً | **`403`** (جميع الحالات 1–18 في `P1-1..P1-18`) |
| `Authorization: Basic ...` أو `X-API-Key` فارغ + `Bearer` | غير موحد | **`403`** |
| متصفح عادي: نفس الجلسة في `Bearer` و`Cookie` | `200` | **`200`** (`P1-BROWSER`) |
| المسارات الـ 8 المكشوفة سابقاً بمفتاح API (`operations/bundle`, `scans`, `targets`, `assistant/quota`, `assistant/chat`, `notifications/read-all`, `notifications/scan`, `sync/push`) | `200` (ثغرة P2) | **`403`** لكل من `X-API-Key` و`Bearer orvex_live_` |
| `GET /api/operations/bundle` بمفتاح غير معروف (`orvex_live_nonexistent_xyz`) | `401` / مسار مفتوح | **`403`** (`P2-DENY-INVALID`) |
| جلسات `Cookie` العادية على نفس المسارات التشغيلية | `200` | **`200`** (`P2-COOKIE-OK`) |

---

## 6. جدول المسارات المسموح بها لمفاتيح API مقابل المسارات المحجوبة

### أ. المسارات المسموح بها فقط (`API_KEY_ALLOWED_ROUTES` — 17 قاعدة)
*تخضع أيضاً لصلاحيات النطاق (`sales` / `inventory` / `readonly_reports` / `accounting_read`) ونمط القراءة/الكتابة (`read` / `write`) وعزل المنشأة:*

| # | الطريقة | المسار |
|---:|---|---|
| 1 | `GET` | `/api/auth/me` |
| 2 | `GET` | `/api/docs` |
| 3 | `POST` | `/api/docs/post` |
| 4 | `POST` | `/api/docs/draft` |
| 5 | `PUT` | `/api/docs/:id` (مع استثناء `post` و`draft`) |
| 6 | `GET` | `/api/parties` |
| 7 | `POST` | `/api/parties` |
| 8 | `GET` | `/api/parties/:id/statement` |
| 9 | `GET` | `/api/inventory/items` |
| 10 | `POST` | `/api/inventory/items` |
| 11 | `GET` | `/api/inventory/moves` |
| 12 | `GET` | `/api/accounting/overview` |
| 13 | `GET` | `/api/accounting/bank-reconciliations` |
| 14 | `GET` | `/api/reports/aging` |
| 15 | `GET` | `/api/custody/summary` |
| 16 | `GET` | `/api/custody/settlements` |
| 17 | `GET` | `/api/custody/statement/:repId` |

### ب. المسارات المحجوبة والمختبرة عملياً (`98` مساراً × ترويستين = `196` طلباً، جميعها `403`)
- **المسارات الـ 8 من تقرير المرحلة 14 (14 تركيبة طريقة/مسار):**  
  `GET /api/operations/bundle`, `GET/POST/DELETE /api/scans`, `GET/POST/PUT/DELETE /api/targets` و`PUT /api/targets/tiers`, `GET /api/assistant/quota`, `POST /api/assistant/chat`, `POST /api/notifications/read-all`, `POST /api/notifications/scan`, `POST /api/sync/push`.
- **بقية وحدات النظام:**  
  لوحة التحكم (`dashboard`, `dashboard/layout`)، الاعتمادات (`approvals`)، تسوية العهد (`custody/settle`)، الورديات والإقفال اليومي (`shifts/*`)، تعديلات المحاسبة (`bank-reconcile`, `cost-centers`, `reopen-period`, `accounts`)، إلغاء/حذف المستندات و`PUT /api/docs/post|draft`، تسعير واستيراد المخزون (`bulk-prices/*`, `import/*`, `meta`)، تخصيصات الأطراف وقراءة طرف مباشر، الموارد البشرية والأدوار (`hr/*`)، الزيارات والمهام والأصول، الإعدادات والفروع وأسعار الصرف، إدارة مفاتيح API (`integrations/apikeys*`)، النسخ الاحتياطي والاستعادة والمزامنة (`backup/*`, `sync/legacy-audit`)، مساحات `kv/*` (بما فيها `digitalWallets`, `docNumbering`, `apikey_meta:*`)، القواعد (`rules`), الاستيراد المجمع، اللقطات (`snapshots`), مسارات المنصة (`platform/*`, `qa/run`, `project/download-zip`)، الفواتير المتكررة (`recurring/*`)، فحوص المساعد (`assistant/audit`, `assistant/check-duplicate`)، حسابات الاختبار والتبديل وتغيير كلمة المرور و2FA، بالإضافة إلى اختبارات الشرطة المائلة النهائية واجتياز المسار (`trailing slash` و`%2f..%2f`).

---

## 7. نتائج عدم التراجع والبناء والاختبارات الشاملة

| الفحص / الحزمة | النتيجة | ملاحظات |
|---|---|---|
| `compile_applet` (`npm run build`) | **نجح** | بعد آخر تعديل (`MobileUtilitiesViews.tsx`) |
| `lint_applet` (`tsc --noEmit`) | **نجح** | بعد آخر تعديل (`MobileUtilitiesViews.tsx`) |
| `tests/playwright/08-phase15-auth-hardening.ts` | **23/23 نجح** | `P1-1..18` = `403`، `P1-BROWSER` = `200`، `P2-MATRIX` = `196/196` `403`، `P2-DENY-INVALID` = `403`، `P2-COOKIE-OK` = `200`، `NR-1` = نجح |
| `tests/playwright/07-phase13-security.ts` | **10/10 نجح** | — |
| `npm test` (`tests/run-all.ts`) | **40/40 نجح** | — |
| `tests/test-stage3-item3.ts` | **22/22 نجح** | — |
| `tests/playwright/06-phase10-regressions.ts` | **4/4 نجح** | — |
| `tests/playwright/04-rbac-tenant-isolation.ts` | **11/11 نجح** | أُصلح `callApi` الفارغ في السطر 46 وأُعيد الاختبار فنجح بالكامل (`regB=201`, `createPartyB=200`, `leakedInList=false`, `crossTenantStatement=404`) |
| `tests/playwright/03-accounting-inventory.ts` | **8/8 نجح** | بعد آخر بناء |
| `tests/playwright/02-functional-e2e.ts` | **15/15 نجح** | `pageErrors: []`, `http5xx: []` |
| `tests/playwright/05-offline-sync.ts` | **4/4 نجح** | — |
| `tests/playwright/01-screens-and-responsive.ts` | **554/554 فحص / 142 شاشة** | `overflowScreens: []`, `blockedNavCount: 0`, `badRtlCount: 0`, `errors5xxOrPageErrs: []`، ملاحظة سابقة فقط: `ORV-147@360x740` زر مقصوص |

*ملاحظة توثيقية:* الحزم `08`, `07`, `npm test`, `test-stage3-item3`, `06`, `02`, `05` نُفّذت على نفس كود الخادم الحالي (`server.ts` و`server/authPolicy.ts` لم يتغيرا بعدها)؛ أما `compile_applet`, `lint_applet`, `04`, `03`, `01` فنُفّذت بعد التعديل الجراحي في `MobileUtilitiesViews.tsx:1227–1232` و`04-rbac-tenant-isolation.ts:43–51`.

---

## 8. تأكيد سلامة قاعدة الإنتاج `data/orvex.db`

- `ls -la data/`: `orvex.db` (`4,096` بايت، `Dec 30 04:22`)، `orvex.db-wal` (`1,141,272` بايت، `Dec 30 04:22`)، `orvex.db-shm` (`32,768` بايت، `Dec 30 06:02`).
- فحص للقراءة فقط (`readonly: true`):
  - `PRAGMA integrity_check`: `ok`
  - `PRAGMA foreign_key_check`: `[]`
  - `tenants`: `0`، `users`: `0`، `sessions`: `0`، `apikeys`: `0`، `schema_migrations`: `20`
  - إجمالي الجداول: `48`.
- لم تُجرَ أي ترحيلات أو كتابات أو بيانات تجريبية على `data/orvex.db`.

---

## 9. المخاطر المتبقية وما لم يُختبر

1. **نطاق `accounting_read`:** ما زال يمنح قراءة لـ `bank-reconciliations` و`custody/*` و`reports/aging`؛ يُنصح بتأكيد المالك ما إذا كان ذلك مقصوداً ضمن عقد الربط المحاسبي.
2. **Android (خارج نطاق هذه المرحلة):** لم يُبنَ APK/AAB ولم تُحدَّث الأصول القديمة في `android/`، وما زال `usesCleartextTraffic="true"` وغياب مفتاح التوقيع قائمين.
3. **الواجهة والاستجابة:** ملاحظة سابقة غير أمنية في `01-screens-and-responsive.ts`: زر مقصوص في `ORV-147@360x740`. و`ORV-004` محذوفة عمداً (تقرير الـ 142 شاشة).
4. **اختبارات غير منفذة:**
   - لم يُدفع الكود إلى GitHub ولم تُنفّذ أي عملية نشر أو ترحيل على الإنتاج.
   - لم يُختبر التطبيق على أجهزة جوال فعلية أو طابعات حرارية.
   - لم تُختبر كل الحالات الفرعية لـ `POST`/`PUT` على المبيعات/المشتريات/المخزون بمفاتيح `salesRW` و`inventoryRW`.
