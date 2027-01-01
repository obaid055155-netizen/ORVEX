# تقرير المرحلة 10 — الإصلاحات الآمنة واختبارات التراجع (ORVEX)

**التاريخ:** 2026-12-29  
**الحالة:** مكتملة ومُتحقق منها (بناء نظيف + `tsc --noEmit` دون أخطاء + اجتياز جميع اختبارات الوحدة وPlaywright).

---

## 1. ملخص تصنيف الملاحظات (`P0` – `P3`)

| الأولوية | البند / الشاشة | التشخيص الدقيق | الإجراء المتخذ |
|---|---|---|---|
| **P0** | — | لم تُرصد أي أخطاء محاسبية أو أمنية حرجة (`unbalanced=0`، عزل المنشآت والصلاحيات سليم على الخادم) | لا يوجد |
| **P1** | `ORV-064` (`تسوية العهدة`) | في `src/components/CustodyCashExpensesViews.tsx` كانت `ORV-064` تعرض نموذج `custody_deliver` المكرر من `ORV-061`، بينما لم يُستدعَ كشف التسويات لـ `ORV-064` | فُصلت `ORV-064` لعرض نموذج **تسوية عهدة المندوب** (`/api/custody/settle` + `/api/custody/settlements`) وإظهار محضر التسوية وسجل التسويات دون إخفاء `ORV-066` اليومي |
| **P1** | `ORV-114` (`ترقيم المستندات`) | في `src/components/AdminOperationsViews.tsx` غاب فرع `ORV-114` فكانت الشاشة تسقط إلى نموذج الإعدادات العامة المتعدد | أُضيفت شاشة مخصصة لـ `ORV-114` (`data-testid="doc-numbering-view"`) لإدارة بادئات الترقيم الـ 12 مع معاينة رقم مثال وحفظ عبر `PUT /api/settings` |
| **P1** | `ORV-133` (`مفاتيح API`) | `ORV-133` مصنّفة للمطور فقط في `DEVELOPER_ONLY_SCREENS` ومحمية بـ `requirePlatformAdmin` في `server.ts`، لكنها كانت غائبة من `DEFAULT_ROLE_PERMS.platform.perms` في `src/shared/catalog.ts` فكانت تظهر عبارة `غير مصرح` حتى لـ `platform@orvex.app`؛ كما كانت تعرض بطاقة قواعد تنبيهات المنشأة | أُضيفت `'ORV-133': ['view', 'add', 'edit', 'delete']` لدور `platform`، وأُخفيت بطاقات التنبيهات/واتساب الخاصة بالمنشآت عندما يكون الدور `platform` |
| **P1** | `ORV-140` (`حسابات الاختبار والتسليم`) | كان فرع `ORV-140` غير مكتوب في نهاية `AdminOperationsViews.tsx` ويعود `null` (`textLen: 0`) | أُضيف مكون `DeveloperTestAccountsView` يعرض `/api/auth/test-accounts` مع بيان حالة الوضع التجريبي ونسخ البريد، دون كشف حساب `platform` أو كلمات المرور |
| **P2** | `ORV-070` (`تقرير المصروفات`) | كانت تطابق شاشة القائمة `ORV-067` فقط دون ملخص تحليلي حسب البند أو المصدر | أُضيف عنوان `"تقرير المصروفات"` وبطاقة توزيع حسب المصدر (من العهدة / شخصي / دفع مندوب) والبنود مع زر تصدير `CSV` |
| **P2** | `src/App.tsx` (`boot` token) | استدعاء `setAuthToken(cached.token)` عند الإقلاع كان يمكن أن يكتب فوق رمز أحدث في `localStorage` | أصبح يستدعي `setAuthToken(cached.token)` فقط عند غياب `getAuthToken()` |
| **P2** | فحص الأنواع في اختبارات Playwright | فشل `npm run lint` (`tsc --noEmit`) بسبب غياب حزمة `playwright` من `node_modules` المحلية وبعض معاملات `page.evaluate` غير المصرح بنوعها | صُرّحت أنواع محلية داخل `tests/playwright/harness.ts` و`01..05` فأصبح `npm run lint` ينجح بصفر أخطاء |
| **P3** | `ORV-147@360x740` | في فحص التجاوب، زران متجاوران في ترويسة `ORV-147` قد يتلامسان مع حافة 360px بأجزاء البكسل دون وجود تمرير أفقي عام (`overflowScreens: []`) | موثّق كتحسين شكلي طفيف لاحق (`P3`) |

---

## 2. الملفات المعدّلة في المرحلة 10

- `src/shared/catalog.ts`
- `src/App.tsx`
- `src/components/CustodyCashExpensesViews.tsx`
- `src/components/AdminOperationsViews.tsx`
- `tests/playwright/harness.ts`
- `tests/playwright/01-screens-and-responsive.ts`
- `tests/playwright/02-functional-e2e.ts`
- `tests/playwright/03-accounting-inventory.ts`
- `tests/playwright/05-offline-sync.ts`
- `tests/playwright/06-phase10-regressions.ts` (ملف اختبار تراجع جديد لـ Playwright)

---

## 3. تنبيهات وقرارات تخص المالك (لم تُعدّل دون موافقة صريحة)

1. **النافذة الجانبية (`src/components/ShellLayout.tsx`):** وفق قواعد المالك، يجب أن تقتصر النافذة الجانبية على (الإعدادات، النسخ والمزامنة، المساعدة) كقائمة أسطر تحت بعض دون بطاقات تنفتح؛ الوضع الحالي يحتوي 13 مجموعة قابلة للطي. لم تُحذف أي روابط حرصاً على قاعدة عدم حذف الوظائف قبل موافقة المالك.
2. **تبويبات الإعدادات (`src/components/SettingsCenterView.tsx` / `ORV-110`):** القاعدة تنص على تبويبَي `"المبيعات"` و`"عام"` فقط، بينما الواجهة الحالية تعرض تبويبات مثل `"كل الإعدادات"` و`"قواعد المبيعات"` و`"المظهر"`. نوصي باعتماد المالك توحيد المسميات قبل التغيير.
3. **استعادة كلمة المرور (`ORV-006` / `server.ts:1013`):** معطّلة عمداً على الخادم (`503 disabled: true`) لعدم ربط مزود بريد أو SMS لإرسال رمز التحقق بشكل آمن؛ إعادتها تتطلب ربط مزود إرسال فعلي يقرره المالك.

---

## 4. نتائج الاختبارات والبناء بعد آخر تعديل (مُنفّذة فعلياً)

- `compile_applet`: **نجح** (`Build succeeded - the applet is compiled`).
- `lint_applet` (`tsc --noEmit`): **نجح (0 أخطاء)**.
- `npm run build` (`vite build` + PWA): **نجح** (`✓ built in 2.78s`, `dist/sw.js`).
- `npm test` (`npx tsx tests/run-all.ts`): **40 / 40 PASSED**.
- `npx tsx tests/test-stage3-item3.ts`: **22 / 22 PASSED**.
- `npx tsx tests/playwright/06-phase10-regressions.ts`: **4 / 4 PASSED** (`ORV-064`, `ORV-114` + حفظ البادئات في DB، `ORV-070`, و`ORV-133`/`ORV-140` لدور `platform`, `pageErrors: []`, `http5xx: []`).
- `npx tsx tests/playwright/02-functional-e2e.ts`: **15 / 15 PASSED**.
- `npx tsx tests/playwright/03-accounting-inventory.ts`: **8 / 8 PASSED**.
- `npx tsx tests/playwright/04-rbac-tenant-isolation.ts`: **11 / 11 PASSED**.
- `npx tsx tests/playwright/05-offline-sync.ts`: **4 / 4 PASSED**.
- `npx tsx tests/playwright/01-screens-and-responsive.ts`: **551 فحصاً عبر 142 شاشة**، `notRenderedOn390Light: []`، `overflowScreens: []`، `badRtlCount: 0`، `blockedNavCount: 0`، `errors5xxOrPageErrs: []`، وتقييمات `ORV-064`, `ORV-070`, `ORV-114`, `ORV-133`, `ORV-140` جميعها `rendered: true`, `unauthorizedMsg: false`, `clippedButtonsCount: 0`.
