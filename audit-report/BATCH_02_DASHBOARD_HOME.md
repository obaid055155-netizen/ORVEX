# الدفعة 02: تدقيق لوحة العمل والقائمة الرئيسية (`ORV-007` و`ORV-010`)

> **نوع التدقيق:** اكتشاف وتوثيق فقط (قراءة فقط — لم يُعدَّل أي ملف تطبيق).  
> **الوسوم المستخدمة:** `✅ يعمل` · `❌ لا يعمل` · `⚠️ ناقص` · `🔒 ممنوع الوصول` · `🔍 غير متحقق` · `♻️ مكرر`

## 1. الملفات المفحوصة في هذه الدفعة
- `/src/components/DashboardView.tsx` (2,271 سطراً) — `DashboardView` (`ORV-007`) و`NotificationsCenterView` (`ORV-010`).
- `/server/dashboardProjector.ts` (1,051 سطراً) — `buildDashboardPayloadForRole` و`getDashboardRoleLayout` و`saveDashboardRoleLayout`.
- `/src/components/SmartAnalyticsPanel.tsx` (1,086 سطراً) — التحليلات الذكية داخل تبويب الأداء والأهداف.
- مرجع متقاطع من الدفعة 01: `/src/components/ShellLayout.tsx`، `/src/components/QuickAddFab.tsx`، `/src/lib/moduleGroups.ts`.

### ملفات لم تُفحص تفصيلياً بعد ضمن هذه الدفعة (ستُفحص في دفعاتها)
- معالج `/api/reports/summary` في `/server.ts` (الدفعتان 12 و18) — مطلوب للتحقق النهائي من احتمال الازدواج الحسابي في `salesPaid` و`purchasesPaid`.
- `/server/scans.ts` ومصدر توليد صفوف جدول `notifications` (الدفعة 16).
- `/server/targets.ts` (الدفعة 13).

---

## 2. هيكل الصفحة الرئيسية `ORV-007` (`DashboardView.tsx`)

### أ) الترويسة العلوية (`DashboardView.tsx:524-550` في الجزء الأخير المعروض)
| العنصر | ما يعرضه | مصدر البيانات | عند الضغط | الصلاحيات | التحديث الحي | الحالة |
|---|---|---|---|---|---|---|
| عنوان الترحيب | `مرحباً، {name}` أو `الإدارة التقنية للمنصة` لدور `platform` | `ctx.user.name` و`ctx.user.roleKey` | غير تفاعلي | متاح للجميع | مع تغير الجلسة | `✅ يعمل` |
| حالة المنشأة / التوازن | اسم المنشأة + علامة ✓ إذا `trialBalanced` غير موجود أو `true` | `ctx.settings.name`, `dash.metrics.trialBalanced` | غير تفاعلي | يعتمد على توفر `trialBalanced` من الخادم | مع `refreshAll()` | `⚠️ ناقص` — يظهر ✓ أيضاً عندما لا يكون الحقل `trialBalanced` مرسَلاً أصلاً (أي يبدو "متوازناً" لمستخدم بلا صلاحية دفتر!) |
| زر `ترتيب` | فتح محرر تخصيص الشاشة الرئيسية | حالة محلية + `/api/dashboard/layout` | يفتح `BottomSheet` (`customizerOpen`) | تبويب "تفضيلاتي" للجميع، "قوالب الأدوار" لـ `canAdminCustomize` | يحفظ محلياً / `PUT /api/dashboard/layout` | `✅ يعمل` (مع عدم تطابق الأقسام الموضح أدناه) |

### ب) شريط التنبيه العاجل (`urgentTask`)
- يعرض أول مهمة عاجلة إذا كان `ctx.can(urgentTask.screen, 'view')`.
- ينتقل مباشرة إلى `urgentTask.screen` مع `urgentTask.param`.
- لدور `platform` يعرض شريطاً ثابتاً: *عزل مالي تام مفعّل على الخادم لحماية بيانات المنشآت.*
- الحالة: `✅ يعمل` (مع ملاحظة التحقق من عزل الإشعارات في الخادم أدناه).

### ج) بطاقة `ORVEX PULSE` — الملخص اليومي (`DashboardView.tsx:254-320, 682-1035`)
- **الحالة الافتراضية:** مطوية (`pulseCollapsed` افتراضياً `true` ومخزنة في `localStorage` تحت `orvex_pulse_collapsed:{tenantId}:{userId}`).
- **إخفاء الأرقام:** يدعم إخفاء عام (`numbersMasked`) وإخفاء لكل مؤشر (`pulseMaskedKeysKey`) في `localStorage`.
- **شرط عرض الضريبة (`DashboardView.tsx:606`):** `typeof m.taxDue === 'number' && (ctx.can('ORV-094','view') || ctx.can('ORV-093','view') || rk === 'owner')` — ينتقل إلى `ORV-094` أو `ORV-093`.
- **المؤشرات (`pulseMetrics`):** تُبنى من `dash.metrics` المصفى في الخادم (`server/dashboardProjector.ts:993-1020`).
- **الأزرار الفرعية داخل Pulse:**
  - `فتح مركز الإشعارات ({unreadNotifs.length})` ← ينتقل إلى `ORV-010` بشرط `ctx.can('ORV-010','view')`.
  - `عرض جميع المؤشرات` ← يفتح `BottomSheet` يعرض شبكة 2 أعمدة لكل `pulseMetrics` مع نقرة انتقال مشروطة بـ `ctx.can(pm.screen,'view')`.
- **شريط الهدف الشهري للمندوب (`myRepTarget`):** يظهر لدور المندوب مع `ProgressBar` (المحقق، المتبقي، المطلوب يومياً).
- **الحالة:** `✅ يعمل` من ناحية العرض، مع ملاحظة تسرب إشعارات غير مصفاة أدناه.

### د) شبكة الأقسام الرئيسية (`core_modules` / `HOME_MODULE_IDS`)
`DashboardView.tsx:74-89` يعرّف **14 قسماً**:
1. `sales` (المبيعات)
2. `purchases` (المشتريات)
3. `returns` (المرتجعات — يفتح `ORV-021` مع `returnsHub: '1'` إذا توفرت `ORV-021` و`ORV-039`)
4. `customers` (العملاء — `getCustomersHubConfig` ← `ORV-022` مع/بدون `customersHub: '1'`)
5. `suppliers` (الموردون — `ORV-030` مع `suppliersHub: '1'` إذا `ORV-030 && ORV-035`)
6. `inventory` (المخزون — `getInventoryHubConfig` مع/بدون `inventoryHub: '1'`)
7. `stocktake` (الجرد)
8. `custody` (العهد — `getCustodyHubConfig` مع/بدون `custodyHub: '1'`)
9. `accounting` (المحاسبة)
10. `reports` (التقارير)
11. `inquiries` (الاستعلامات)
12. `company_activity` (نشاط الشركة)
13. `employees` (الموظفون — `getEmployeesHubConfig`، يضم الأهداف داخله)
14. `settings` (الإعدادات — **مكرر** مع وجود الإعدادات في القائمة الجانبية `♻️ مكرر`).
- لدور `platform`: يُعرض `['settings']` فقط (`DashboardView.tsx:423`).
- كل بطاقة تحترم الصلاحيات عبر `homeModules` و`canOpenScreen`.
- الحالة: `✅ يعمل` (مع ملاحظة `settings` كمكرر بين الرئيسية والجانبية).

### هـ) قسم `آخر العمليات والأداء` (`recent_activity`)
يضم 3 تبويبات داخل `SectionTabs`:
1. **`العمليات`**: يعرض `proj.recentActivities` (أول 4 افتراضياً أو الكل بزر `toggle-activity-all`) + زر `سجل الحركة الكامل` (`ORV-077`).
   - النقر على عملية ينقل إلى `act.screen` فقط إذا `ctx.can(act.screen, 'view')`.
   - يعرض `act.amount` بالعملة (`act.currency || curr`).
2. **`الأداء والأهداف`**:
   - الرسم البياني العمودي (`proj.chartConfig.enabled && chartPoints.length > 0`).
   - الأهداف البيعية (`proj.showTargetsSection && ctx.can('ORV-109','view')`) — أول 3 أهداف أو الكل + زر `تفاصيل الأهداف` (`ORV-109`).
   - يضم `<SmartAnalyticsPanel ctx={ctx} compact />` إذا `ctx.can('ORV-098','view') || ctx.can('ORV-099','view')`.
3. **`المتابعة`**: يعرض `followUpItems` (مهام + أول 3 إشعارات غير مقروءة) + زر `فتح مركز الإشعارات` (`ORV-010`).
- لدور `platform`: يُستبدل بقائمة `المنشآت المسجلة` (حتى 6 منشآت بدون أي أرقام مالية).
- الحالة: `✅ يعمل` مع عيوب محاسبية وتنبيهات في `SmartAnalyticsPanel` و`unreadNotifs` (انظر القسم 4).

### و) تذييل الباقة المجانية (`trial_quota`)
- يظهر فقط إذا `ctx.settings.subscription?.plan === 'trial' && rk !== 'platform'`.
- يعرض النسبة والعمليات المستهلكة والمتبقية وزر `تفاصيل الباقة` (`ORV-116`).
- ملاحظة: `effectiveOrder` يستبعد `trial_quota` (`DashboardView.tsx:393-394`) لكنه يُرسم دائماً في الأسفل بشكل ثابت. الحالة: `✅ يعمل`.

### ز) النوافذ المنبثقة (`BottomSheet`) في الرئيسية
1. `المزيد من الإجراءات` (`moreActionsOpen`): شبكة 4 أعمدة من `quickActions`.
2. `جميع المؤشرات المالية والتشغيلية` (`allMetricsOpen`): شبكة 2 أعمدة من `pulseMetrics`.
3. القائمة الفرعية للقسم (`activeSubMenuMod`): تعتمد على `MODULE_NAV_CONFIGS` أو `subItems`.
4. محرر التخطيط (`customizerOpen`): تبويبا `تفضيلاتي` (حفظ في `localStorage`) و`قوالب الأدوار` (`PUT /api/dashboard/layout`).

---

## 3. مركز الإشعارات `ORV-010` (`NotificationsCenterView`, أسطر `2034-2270`)
| العنصر | السلوك الفعلي | نقطة API / المصدر | الحالة |
|---|---|---|---|
| زر `فحص التنبيهات الذكية` | مخفي عن `platform`، يستدعي الفحص ويطلق إشعار متصفح إذا مسموح | `POST /api/notifications/scan` | `✅ يعمل` (دقة الفحص ستُدقَّق في الدفعة 16) |
| زر `تعليم الكل كمقروء` | يعلّم جميع تنبيهات المنشأة كمقروءة ثم `refreshAll()` | `POST /api/notifications/read-all` | `⚠️ ناقص` — يؤثر على مستوى المنشأة وليس المستخدم فقط (التحقق في الدفعتين 16 و18) |
| `ModuleInternalNav` | روابط سريعة إلى `ORV-027`, `ORV-049`, `ORV-063` | `ctx.ops.notifications` | `✅ يعمل` |
| تبويبات التصنيف | الكل / المخزون والصلاحية / الديون المتأخرة / الاعتمادات والعهد / المتكررة | تصنيف نصي محلي `classifyNotif` (`2044-2059`) | `⚠️ ناقص` — يعتمد على مطابقة كلمات نصية في `kind+screen+text`؛ والتصنيف `'other'` لا يملك تبويباً مستقلاً إلا تحت "الكل" |
| تفعيل إشعارات الجهاز | يستدعي `Notification.requestPermission()` | Web Notification API | `⚠️ ناقص` — لا يعمل في Android WebView/Capacitor كإشعارات Push خلفية (لا يوجد FCM) |
| زر `عرض` على كل إشعار | ينقل إلى `n.screen || 'ORV-007'` بعد التحقق من `canOpenScreen` | محلي | `✅ يعمل` |
| قواعد التنبيه التلقائي (للمالك فقط) | تفعيل/إيقاف `low_stock`, `overdue_debt`, `expiry_soon`, `recurring_due` | `PUT /api/rules/:id` | `✅ يعمل` (العتبة `threshold` تُعرض فقط ولا يوجد حقل تعديل لها هنا) |

---

## 4. اختلاف لوحة العمل حسب الدور (`server/dashboardProjector.ts`)
| الدور | العنوان/التركيز | أهم KPIs | شريط السيولة | الأهداف |
|---|---|---|---|---|
| `platform` | الإدارة التقنية للمنصة | قائمة المنشآت فقط (عزل مالي كامل) | لا | لا |
| `owner` | لوحة المالك | مبيعات، صافي ربح، تحصيلات، مصروفات | حسب الصلاحية | حسب الصلاحية |
| `supervisor` | لوحة المشرف | مبيعات الفرع والفريق (مع مقارنة أهداف) | حسب الصلاحية | نعم |
| `auditor` | لوحة المدقق | صافي الربح المدقق، مراجعة التوازن | حسب الصلاحية | حسب الصلاحية |
| `accountant` | لوحة المحاسب | صافي الربح، الصندوق والبنوك، الذمم، توازن ميزان المراجعة | حسب الصلاحية | حسب الصلاحية |
| `sales` (مستقل) | التاجر/المندوب المستقل | مبيعات، تحصيلات، مصروفات، ربح تقديري | نعم (`905`–`893`) | نعم |
| `sales` (مندوب ميداني `isRep`) | لوحة موظف المبيعات والمندوب | مبيعاتي، العهدة النقدية، ذمم عملائي، المطلوب يومياً للهدف (أو المستحق للمندوب) | لا (`888`/`938`) | إذا `canSeeTargets` |
| `sales` (مبيعات مكتب) | لوحة المبيعات والفواتير | مبيعات، تحصيلات، عروض مفتوحة، ذمم العملاء | إذا `canSeeCash && canSeeLedger` | إذا `canSeeTargets` |
| `stock` | أمين المخزون والمستودعات | قيمة المخزون، حد الطلب، الأصناف النشطة، مشتريات (إن مصرح) أو تالف/معزول | لا (`988`) | لا (`989`) |

*جميع المفاتيح داخل `metrics` تُبنى بشكل انتقائي حسب الصلاحيات (`server/dashboardProjector.ts:993-1020`).*

---

## 5. الأخطاء والفجوات والمخاطر المكتشفة في الدفعة 02

1. **خطر أمني / تسرب بيانات عبر الأدوار (`server/dashboardProjector.ts:156-163`):**
   - `unreadNotifs` يستعلم `SELECT * FROM notifications WHERE tenant_id = ? AND read = 0 ORDER BY at DESC LIMIT 10` **دون تصفية حسب المستخدم أو الدور أو الفرع أو صلاحية الشاشة**. قد يرى موظف مخزون أو مندوب نصوص إشعارات تخص ديون عملاء أو اعتمادات عهد لا يحق له رؤيتها. (سيتأكد مصدر الإشعارات في الدفعة 16 و`/api/ops` في الدفعة 18.)
2. **احتمال ازدواج محاسبي في `SmartAnalyticsPanel.tsx:467-469`:**
   - بينما يعالج `server/dashboardProjector.ts:349-361` مشكلة ازدواجية سندات القبض المرتبطة بفواتير البيع عبر طرح `linkedReceiptsBySaleMinor` من `paid_base_minor`، فإن `SmartAnalyticsPanel.tsx:467` يحسب **الوارد** كـ `sumA.receiptsTotal + sumA.salesPaid` و**الصادر** كـ `sumA.paymentsTotal + sumA.purchasesPaid + sumA.expensesPaidCash`.
   - `🔍 غير متحقق بعد` إن كان `/api/reports/summary` (المستخدم عندما `srv` موجود) يطرح السندات المرتبطة أم لا — **لكن المسار البديل المحلي `summarizePostedRange` (`SmartAnalyticsPanel.tsx:83-141`) يجمع الاثنين فعلاً بدون طرح!** (ازدواج مؤكد في وضع الأوفلاين/الاحتياطي).
3. **خطأ حسابي في العملات المتعددة (`SmartAnalyticsPanel.tsx:109-111`):**
   - في `summarizePostedRange` الاحتياطي: `base` يستخدم `d.base_total || d.total` (بعملة الأساس)، بينما `paid` و`rem` يأخذان `d.paid` و`d.remaining` الخام بعملة المستند دون تحويل لسعر الصرف!
4. **خطأ دقة ربحية الأصناف (`SmartAnalyticsPanel.tsx:694-697`):**
   - يحسب تكلفة البضاعة المباعة لصنف عبر `qty * Number(itemObj?.cost || 0)` (سعر التكلفة الحالي للصنف) وليس التكلفة التاريخية المسجلة وقت ترحيل الفاتورة. أي تعديل لاحق لتكلفة الصنف يغيّر ربحية الـ30 يوماً الماضية بأثر رجعي.
5. **عدم تطابق أقسام تخصيص الرئيسية بين الخادم والواجهة:**
   - الخادم `server/dashboardProjector.ts:34-44` يعرّف **9 أقسام** في `DEFAULT_DASHBOARD_SECTION_ORDER`: `daily_summary`, `core_modules`, `secondary_modules`, `recent_activity`, `sales_chart`, `targets_progress`, `liquidity_summary`, `tasks_alerts`, `trial_quota`.
   - الواجهة `DashboardView.tsx:91-96` تعرّف **4 أقسام فقط** في `DEFAULT_ORDER` وتُسقط البقية عبر `.filter((s) => DEFAULT_ORDER.includes(...))` (`393`)، كما لا توجد تسميات في `SECTION_LABELS` (`98-111`) إلا لـ 3 منها فقط.
6. **عناصر الشريط الجانبي / العلوي / السفلي / البحث العام / تسجيل الخروج (مرجع متقاطع من الدفعة 01):**
   - سبق رصد مخالفة القائمة الجانبية في `ShellLayout.tsx` (13 قسماً قابلاً للطي بدل أسطر مسطحة للإعدادات والنسخ والمساعدة فقط).
   - ستُفحص آلية البحث العام `GlobalSearchSheet.tsx` في الدفعة 16 وزر تسجيل الخروج/الجلسة في الدفعة 19.
7. **إظهار أيقونة ✓ للتوازن لمن لا يملك صلاحية الدفتر (`DashboardView.tsx:533-535`):**
   - `(typeof m.trialBalanced !== 'boolean' || m.trialBalanced)` يعرض علامة الصح الخضراء حتى لو لم يرسل الخادم قيمة `trialBalanced`.
8. **تقريب الأرقام:**
   - `server/dashboardProjector.ts:68-73` يستخدم `getCurrencyDecimals(currency)` و`roundMoneyMajor` (دقيق للعملات ذات 3 خانات مثل الكويتي والعماني والبحريني).
9. **توحيد `pos` القديم:**
   - `server/dashboardProjector.ts:340` و`SmartAnalyticsPanel.tsx:113,683` يوحدان `kind === 'sale' || kind === 'pos'` بشكل صحيح.
