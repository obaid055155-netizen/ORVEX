# تقرير المرحلة 13 — الإصلاحات الأمنية الحرجة P0 وإصلاح ORV-140

**التاريخ:** 2026-12-29  
**الحالة:** مكتمل بنجاح — جميع الاختبارات الأمنية والانحدارية نجحت دون تعديل قاعدة الإنتاج `data/orvex.db`.

---

## 1. النسخة الاحتياطية قبل التعديل

أُنشئت نسخة مستقلة بعد تعديلات المرحلة العاشرة في المجلد `backups/phase13-20261229/`:

| الملف | الحجم | التحقق |
|---|---|---|
| `orvex-db-consistent.db` | `516,096` بايت (SQLite Online Backup API) | `PRAGMA integrity_check = ok`، `PRAGMA foreign_key_check = []`، 48 جدولاً، 20 ترحيلاً، `SHA256: OK` |
| `orvex-code-complete.tar.gz` | `4,125,042` بايت | `SHA256: OK` |
| `SHA256SUMS` | — | أُعيد التحقق بعد انتهاء الاختبارات: كلا الملفين `OK` |

حالة قاعدة الإنتاج `data/orvex.db` بعد التنفيذ:
- لم يُجرَ أي ترحيل مخطط أو كتابة أو اختبار عليها (`Dec 30 04:22`، `4096` بايت).
- `PRAGMA integrity_check = ok`، `PRAGMA foreign_key_check = []`، عدد مفاتيح `apikeys = 0`.

---

## 2. السبب الجذري للثغرات

### أ. ثغرة عزل `platform` ومفاتيح API (`P0`)
1. مسارات إدارة مفاتيح API (`/api/integrations/apikeys`) كانت محمية بـ `requirePlatformAdmin` بدلاً من `forbidPlatformFinancial` + `requireOwnerOnly`.
2. أُضيفت `ORV-133` خطأً في المرحلة العاشرة إلى صلاحيات دور `platform`، ما سمح لـ `platform@orvex.app` بإنشاء مفتاح API داخل `demo-co`.
3. `buildApiKeySession` كان يمنح أي مفتاح نشط جلسة بصلاحيات `API_READ_SCREENS` كاملة، شاملة شاشات المحاسبة (`ORV-087..095`) والخزينة والبنوك (`ORV-071..075`) والعهد (`ORV-058..065`)، دون التحقق من المنشئ أو النطاق.
4. `attachSession` لم يكن يرفض تعارض المصادقة المزدوجة عند إرسال جلسة `platform` مع `X-API-Key` أو `Bearer orvex_live_...`.
5. وُجد ثقب ثانوي اكتُشف أثناء الاختبار الأمني (`07-phase13-security.ts`):
   - `/api/custody/summary` و`/api/approvals` كانا يسمحان بالدخول عبر صلاحية `ORV-007` (لوحة التحكم)، ما سمح لمفتاح `sales` بقراءتهما.
   - `/api/reports/aging` كان يسمح لمفتاح `sales` بقراءة تقرير أعمار الديون عبر `ORV-022`.

### ب. مشاكل `ORV-140` وكشف كلمات المرور
1. `GET /api/auth/test-accounts` كان يُرجع حقل `password` في استجابة JSON عند `ORVEX_DEMO_MODE=true`.
2. مكون `DeveloperTestAccountsView` (`ORV-140`) كان يقرأ `roleAr` و`note` بدلاً من `labelAr` و`taglineAr`/`descAr`، فظهرت أسماء الأدوار فارغة.
3. وصف `ORV-140` في `src/shared/catalog.ts` كان يشير إلى `"الحسابات التسعة"` بدلاً من الأدوار الستة.
4. `src/components/AuthViews.tsx` كان يضع `'Owner@1234'` كقيمة افتراضية لحالة حقل كلمة المرور في المتصفح عند تفعيل الوضع التجريبي.

---

## 3. الملفات المعدّلة والإصلاحات المطبقة

| الملف | التعديل |
|---|---|
| `src/shared/catalog.ts` | إزالة `ORV-133` من `DEVELOPER_ONLY_SCREENS` ومن `DEFAULT_ROLE_PERMS.platform.perms` (إبقاؤها ضمن `OWNER_ONLY_SCREENS` فقط)، وتحديث وصف `ORV-140` إلى `"عرض واختبار الأدوار الستة التجريبية"`. |
| `server/authPolicy.ts` | استبدال `API_READ_SCREENS`/`API_WRITE_PERMS` بنطاقات أقل صلاحية (`sales`, `inventory`, `readonly_reports`, `accounting_read`)؛ ربط كل مفتاح بـ `apikey_meta:<id>` في جدول `kv` (دون أي ترحيل على قاعدة الإنتاج!) مع **إغلاق آمن (Fail-Closed)** إذا فُقد الربط أو كان المنشئ معطلاً أو ليس `owner` لتلك المنشأة؛ تقاطع الصلاحيات فعلياً مع صلاحيات المنشئ الحية في القاعدة مع قائمة حظر صلبة لـ `OWNER_ONLY_SCREENS` و`DEVELOPER_ONLY_SCREENS` و`ORV-084`. |
| `server.ts` | • رفض المصادقة المزدوجة (`platform` cookie + `X-API-Key` أو `Bearer orvex_live_...`) بـ `403`.<br>• إضافة `rejectApiKeyAuth` ومنع مفاتيح API من استدعاء `/api/platform/*` و`/api/qa/run` وإدارة مفاتيح API.<br>• نقل `/api/integrations/apikeys` (`GET`/`POST`/`PUT /toggle`/`DELETE`) إلى `forbidPlatformFinancial` + `requireOwnerOnly` + `rejectApiKeyAuth` مع حفظ/حذف `apikey_meta:<id>` في معاملة واحدة وإرجاع `plainKeyOnce` مرة واحدة فقط دون كشف `key_hash`.<br>• إتاحة بيانات وصف مفاتيح API في `/api/operations/bundle` للمالك `owner` فقط (`[]` لغيره).<br>• إضافة `forbidPlatformFinancial` على `POST /api/notifications/read-all`.<br>• إزالة `ORV-007` من حراسة `/api/approvals` و`/api/custody/summary`، وتقييد `/api/reports/aging` لمفاتيح API بصلاحية `ORV-098` ولذمم الموردين (`payable`) بصلاحية `ORV-098`/`ORV-030`.<br>• حذف `password` نهائياً من استجابة `GET /api/auth/test-accounts`. |
| `src/lib/appTypes.ts` | إضافة الحقل الاختياري `role_scope` إلى نوع `apikeys`. |
| `src/components/AdminOperationsViews.tsx` | • في `ORV-133`: إضافة اختيار النطاق (`roleScope`) بوضع افتراضي `sales` وقراءة فقط، وتعطيل `write` للنطاقات المقروءة فقط، وزر نسخ للمفتاح المعروض مرة واحدة، وعرض النطاق بالعربية.<br>• في `ORV-140`: قراءة وعرض `labelAr` و`taglineAr`/`descAr` و`email` دون أي كلمة مرور. |
| `src/components/AuthViews.tsx` | تغيير القيمة الافتراضية لحقل كلمة المرور من `demoMode ? 'Owner@1234' : ''` إلى `''`. |
| `tests/run-all.ts` | تحديث Test 10b للتحقق من غياب `password`، وتحديث Test 32 للسياسة الجديدة (المالك يدير مفاتيح منشأته، و`platform` مرفوض من `ORV-133`). |
| `tests/playwright/01-screens-and-responsive.ts` | إزالة `ORV-133` من `DEV_SCREENS` لفحصها تحت دور `owner`. |
| `tests/playwright/06-phase10-regressions.ts` | التحقق من عمل `ORV-133` للمالك وحجبها عن `platform`، وظهور الأسماء العربية في `ORV-140` وعدم وجود `password` في الشبكة. |
| `tests/playwright/07-phase13-security.ts` | حزمة اختبارات أمنية جديدة تغطي المتطلبات العشرة الإلزامية على قواعد `/tmp` معزولة (`demoMode=true` و`demoMode=false`). |

---

## 4. نتائج الاختبارات الفعلية وإثبات رفض الطلبات غير المصرح بها

| الفحص / الحزمة | النتيجة | الدليل |
|---|---|---|
| `compile_applet` (`npm run build`) | نجح | `Build succeeded` |
| `lint_applet` (`tsc --noEmit`) | نجح | خروج `0` دون أخطاء |
| `tests/playwright/07-phase13-security.ts` | **10/10 نجح** | • `platform`: `POST /apikeys=403`, `GET /apikeys=403`, `GET /docs=403`, `GET /accounting=403`, `POST /notif=403`<br>• مصادقة مزدوجة: `platform+x-api-key=403`, `platform+bearerKey=403`, `key->platform/tenants=403`, `key->qa=403`, `key->GET/POST apikeys=403/403`, `invalidScopes=400/400`<br>• عزل المنشآت: `leakedB=false`, `targetBParty=404`, `deleteFromB=404`, `toggleFromB=404`<br>• مفتاح `sales`: `accounting/overview=403`, `accounting/accounts=403`, `custody=403`, `approvals=403`, `aging=403`, `backup=403`, `settings=403`, `docs/post=403`, `hr/users=403`<br>• مفتاح معطل: `toggleOff=200(active=0)`, `docs=401`, `parties=401`<br>• مفتاح محذوف: `delete=200`, `docs=401`, `kvMetaRemaining=false`<br>• موظفون (`sales`, `accountant`): `POST/GET apikeys=403/403`<br>• مفتاح `accounting_read` للمالك: `forcedScope=read`, `accounting/overview=200`, `accounting/write=403`, `secretOrHashLeaked=false`, ومفتاح قديم بلا `apikey_meta`: `401`<br>• `ORV-140` / `test-accounts`: `demoStatus=200`, `hasPassword=false`, `hasPlatform=false`, `hasArabic=true`, `prodTestAcc=403`, `prodDemoLogin=401`, `prodDemoSwitch=403`<br>• سلامة قواعد الاختبار: `demoIntegrity=ok`, `demoFk=0`, `prodIntegrity=ok` |
| `npm test` (`tests/run-all.ts`) | **40/40 نجح** | يشمل Test 0, 2, 3, 4, 10b, 32 وغيرها |
| `tests/test-stage3-item3.ts` | **22/22 نجح** | جميع فحوص الباركود وZATCA والطباعة |
| `tests/playwright/06-phase10-regressions.ts` | **4/4 نجح** | `ORV-064`, `ORV-114`, `ORV-070`, `ORV-133`/`ORV-140` |
| `tests/playwright/04-rbac-tenant-isolation.ts` | **11/11 نجح** | جميع الأدوار الستة وعزل المنشآت وIndexedDB |
| `tests/playwright/02-functional-e2e.ts` | **15/15 نجح** | `pageErrors: []`, `http5xx: []` |
| `tests/playwright/03-accounting-inventory.ts` | **8/8 نجح** | توازن القيد المزدوج، متوسط التكلفة، إغلاق الفترة، الأصول |
| `tests/playwright/05-offline-sync.ts` | **4/4 نجح** | IndexedDB والمزامنة ومنع التكرار والتعارضات |
| `tests/playwright/01-screens-and-responsive.ts` | **554 فحصاً / 142 شاشة** | `overflowScreens: []`, `blockedNavCount: 0`, `badRtlCount: 0`, `errors5xxOrPageErrs: []` |

ملاحظة: عند تشغيل `03-accounting-inventory.ts` بالتوازي مع 3 خوادم Playwright أخرى في نفس اللحظة حدث خطأ فتح مؤقت `SQLITE_CANTOPEN`، وأُعيد تشغيله منفرداً فنجح **8/8**.

---

## 5. ما لم يُختبر أو بقي من ملاحظات خارج نطاق المرحلة 13

- **Android (لم يُعدَّل في هذه المرحلة حسب التعليمات):**
  - أصول `android/app/src/main/assets/public/` قديمة وتحتاج `npx cap sync` قبل أي بناء APK/AAB لاحق.
  - `AndroidManifest.xml` لا يزال يحتوي على `usesCleartextTraffic="true"` ويُوصى بمراجعته للإنتاج.
  - مسار التوقيع وبناء حزمة `AAB` للنشر غير مُعد بعد.
- **ملاحظات واجهة طفيفة قائمة سابقاً:**
  - `ORV-147` على مقاس `360x740` يُسجّل اقتصاص زر واحد (`clippedButtonsScreens: ["ORV-147@360x740"]`).
  - `ORV-004` مستبعدة لأنها أُزيلت عمداً من `AuthViews.tsx` (لذا الفحص يغطي 142 شاشة من أصل 143).
- **اختبارات يدوية لم تُنفذ:** التثبيت الفعلي على جهاز Android حقيقي، أو الطباعة الحرارية المباشرة، أو الرفع إلى GitHub.
