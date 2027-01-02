# الدفعة 01: خريطة التنقل والشاشات — ORVEX | أورفكس

> نوع التدقيق: قراءة فقط. المصادر المفحوصة مباشرةً: `src/shared/catalog.ts`, `src/lib/navContext.tsx`, `src/lib/moduleGroups.ts`, `src/components/ShellLayout.tsx`, `src/App.tsx`, `src/components/QuickAddFab.tsx`, `src/lib/{customersHub,employeesHub,inventoryHub,custodyHub}.ts`, وفحص نقاط المعالجة في `AuthViews.tsx`, `DashboardView.tsx`, `SalesPurchasesViews.tsx`, `PartiesInventoryViews.tsx`, `CustodyCashExpensesViews.tsx`, `AccountingReportsViews.tsx`, `TargetsPerformanceViews.tsx`, `SettingsCenterView.tsx`, `MobileUtilitiesViews.tsx`, `RecurringTransactionsView.tsx`, `InquiriesView.tsx`, `AdminOperationsViews.tsx`.

---

## 1. ملخص الأعداد الحقيقية للشاشات

| المقياس | العدد الفعلي | الدليل |
|---|---:|---|
| إجمالي الشاشات المعرَّفة في `SCREENS` | **143** | `src/shared/catalog.ts:101-244` (`RAW_120`: 1–120 = 120 شاشة، `RAW_20`: 126–148 = 23 شاشة) |
| أرقام مفقودة / مقفوزة | **5** (`ORV-121`..`ORV-125`) | `src/shared/catalog.ts:220-222` (فجوة ترقيم) |
| شاشات مدمجة / غير مستقلة داخل مكون الهيكل | **2** (`ORV-008`, `ORV-009`) | تُنفَّذ داخل `ShellLayout.tsx` فقط، ولا يوجد معالج مستقل في `App.tsx` |
| شاشات مُحوَّلة صامتاً إلى شاشة أخرى (كاشير قديم) | **3** (`ORV-130`, `ORV-131`, `ORV-132`) | `src/App.tsx:1322-1324` تُحوَّل جميعها إلى `ORV-012` |
| شاشات غير مرتبطة بقوائم التنقل الرئيسية | **9** (`ORV-004`, `ORV-133`, `ORV-134`, `ORV-135`, `ORV-136`, `ORV-137`, `ORV-140`, `ORV-141`, `ORV-143`, `ORV-145` — فعلياً **10**) | لا روابط لها في `ShellLayout.tsx` ولا `MODULE_NAV_CONFIGS` (تُفصل أدناه) |
| مكونات ملفات العرض الفعلية للشاشات | **13** | `AuthViews`, `DashboardView`, `SalesPurchasesViews`, `PartiesInventoryViews`, `CustodyCashExpensesViews`, `AccountingReportsViews`, `TargetsPerformanceViews`, `SettingsCenterView`, `MobileUtilitiesViews`, `RecurringTransactionsView`, `InquiriesView`, `AdminOperationsViews` + `SalesInvoiceScreen`/`PurchaseInvoiceScreen` |

---

## 2. مخالفات وتعارضات تنقل حرجة مكتشفة

1. **مخالفة قاعدة النافذة الجانبية الدائمة (`ShellLayout.tsx:180-354, 543-651`):**
   - القاعدة: *النافذة الجانبية فقط لـ الإعدادات، النسخ والمزامنة، المساعدة (قائمة أسطر تحت بعض دون بطاقات تنفتح).*
   - الواقع في الكود: **13 قسماً قابلاً للطي (Accordion)** بداخلها عشرات الروابط (`الرئيسية`, `المبيعات`, `العملاء`, `المشتريات`, `الموردون`, `المرتجعات`, `المخزون`, `الإدارة المالية`, `الموظفون`, `التقارير`, `الإعدادات`, `النسخ والبيانات`, `المساعدة`) رغم أن التعليق البرمجي في السطر 543 يقول `11 Clean Categories`.
2. **5 عناصر مساعدة في النافذة الجانبية تفتح نفس التبويب الافتراضي (`ShellLayout.tsx:339-343` مقابل `MobileUtilitiesViews.tsx:167`):**
   - `المساعدة`, `تحديث التطبيق`, `سياسة الخصوصية`, `مشاركة التطبيق`, `عن ORVEX` تستدعي جميعاً `ctx.go('ORV-146')` **دون تمرير `screenParam.tab`**، بينما `MobileUtilitiesViews.tsx:167` ينتظر `ctx.screenParam?.tab`.
3. **خطأ تسمية صريح في `moduleGroups.ts:367`:**
   - الكود `ORV-075` عنوانه في `catalog.ts:175` *"حركة الحساب (Account Ledger)"* بينما في `moduleGroups.ts:367` مكتوب **`"تحويل بين الحسابات (Account Transfer)"`** (وهي في الواقع `ORV-074`).
4. **تعدد مصادر التنقل (تكرار وعدم اتساق):**
   - أربعة سجلات منفصلة للتنقل: `ORVEX_MENU_MODULES` (`navContext.tsx:94`), `MODULE_NAV_CONFIGS` (`moduleGroups.ts:103`), `sidebarSections` (`ShellLayout.tsx:180`), بالإضافة إلى ملفات `*Hub.ts` الأربعة (`customersHub.ts`, `employeesHub.ts`, `inventoryHub.ts`, `custodyHub.ts`).
5. **سقوط `ORV-008` و`ORV-009` إلى `AdminOperationsViews`:**
   - إذا فُتح الرابط `#ORV-008` أو `#ORV-009`، لا يوجد شرط لهما في `App.tsx` فيصلان إلى `AdminOperationsViews` كـ fallback افتراضي (السطر 1350).
6. **توجيه `ORV-130`/`131`/`132` (POS والورديات):**
   - لا تزال موجودة في `catalog.ts:226-228` وفي `PERMISSION_CAPABILITIES` (`id: 'pos'`, السطر 526) وفي `DEFAULT_ROLE_PERMS`، لكن `App.tsx:1322` يعيد توجيهها صامتاً إلى `ORV-012` (فواتير البيع). ملاحظة: يجب **عدم** حذف نوع `pos` ولا بياناته القديمة التزاماً بقواعد ORVEX.

---

## 3. شجرة التنقل الكاملة

### أ) ما قبل تسجيل الدخول (`AuthViews.tsx`)
```text
AuthViews (ORV-001 الترحيب)
├── ابدأ ← ORV-003 (إنشاء حساب جديد) ← ORV-005 (معالج إعداد النشاط والأرصدة) ← الدخول إلى ORV-007
├── تسجيل الدخول ← ORV-002 (تسجيل الدخول والتحقق) ← ORV-007
└── نسيت كلمة المرور ← ORV-006 (استعادة كلمة المرور) ← ORV-002
[غير مرتبط]: ORV-004 (اختيار نوع الحساب) غير موجود في نوع authScreen في App.tsx:86 ولا AuthViews.tsx:29
```

### ب) الغلاف الرئيسي (`ShellLayout.tsx`)
```text
ShellLayout
├── الشريط العلوي:
│   ├── (في الرئيسية ORV-007): زر القائمة الجانبية | شعار/اسم المنشأة (يفتح نافذة الحساب/الخروج) | بحث عام (GlobalSearchSheet) | تنبيهات (BottomSheet ← ORV-010) | تبديل نهاري/ليلي
│   └── (في الشاشات الفرعية): زر رجوع ذكي (goBack/pendingModuleHub) | العنوان | بحث عام (إن لم تكن الشاشة فيها بحث داخلي) | تنبيهات | نهاري/ليلي
├── شريط تعارضات المزامنة (يظهر عند conflictCount > 0) ← ORV-119
├── الشريط السفلي الثابت (5 خانات، يُخفى في شاشات الإدخال الكامل ORV-013/014/015/037/089 وعند فتح الكيبورد):
│   ├── خانة 1: الرئيسية (ORV-007)
│   ├── خانة 2 (ديناميكية حسب الصلاحية): ORV-013 → ORV-012 → ORV-037 → ORV-036 → ORV-087 → ORV-042 → ORV-067 → ORV-063 (أو ORV-139 لمسؤول المنصة)
│   ├── خانة 3 (زر + بارز): QuickAddSheet (11 اختصاراً قابلة للتخصيص محلياً: ORV-013, 021, 026, 068, 058, 037, 023, 043, 142, 147, 034)
│   ├── خانة 4 (ديناميكية): لمندوب الميدان ORV-058، أو أول متاح من: ORV-042, 087, 022, 098, 058 (أو ORV-110 لمسؤول المنصة)
│   └── خانة 5: المساعد الذكي (SmartAssistantSheet — يُمنع لـ platform)
└── القائمة الجانبية (13 قسماً قابلاً للطي — مخالفة لقاعدة الصفوف المسطحة الثلاثة)
    ├── 1. الرئيسية: ORV-007, ORV-148, ORV-010, ORV-011
    ├── 2. المبيعات: ORV-013, ORV-019, ORV-142
    ├── 3. العملاء: ORV-022, ORV-012, ORV-026, ORV-025, ORV-027
    ├── 4. المشتريات: ORV-037, ORV-036
    ├── 5. الموردون: ORV-030, ORV-034, ORV-033, ORV-035
    ├── 6. المرتجعات: ORV-021, ORV-039
    ├── 7. المخزون: ORV-042, ORV-044, (ORV-046, ORV-048 في وضع الفريق/تعدد المستودعات), ORV-052, ORV-049, ORV-045
    ├── 8. الإدارة المالية: ORV-087, ORV-090, ORV-089, ORV-071, ORV-066, ORV-067, ORV-058, ORV-063, ORV-077, ORV-078
    ├── 9. الموظفون: ORV-079, ORV-080, ORV-081, ORV-109
    ├── 10. التقارير: ORV-098, ORV-099, ORV-100, ORV-102, ORV-101
    ├── 11. الإعدادات: ORV-110, ORV-112, ORV-113, ORV-114, ORV-111, ORV-144, ORV-120, ORV-116 (+ ORV-138, ORV-139 لـ platform)
    ├── 12. النسخ والبيانات: ORV-117, ORV-119
    └── 13. المساعدة: 5 صفوف جميعها تستدعي ORV-146 دون tab
```

### ج) مراكز الوحدات الفرعية (`ModuleInternalNav` / `*Hub.ts`)
- تُعرض في `DashboardView.tsx`, `AccountingReportsViews.tsx`, `SettingsCenterView.tsx`, `TargetsPerformanceViews.tsx`، مع مراكز تنقل خاصة (`returnsHub`, `customersHub`, `suppliersHub`, `custodyHub`, `inventoryHub`, `employeesHub`) يعود إليها زر الرجوع `pendingModuleHub` في `App.tsx:335-348`.

---

## 4. جدول الشاشات الكامل (`ORV-001` إلى `ORV-148`)

ملاحظة الأعمدة:
- **الأدوار الافتراضية** من `DEFAULT_ROLE_PERMS` في `catalog.ts:321-406` (`O`=owner, `S`=supervisor, `A`=accountant, `Sa`=sales, `St`=stock, `P`=platform; `OWNER_ONLY` يشمل `O` و`P` فقط إلا ما يخص المطور `DEV_ONLY`: `ORV-138..140`).
- **الحالة:** `✅` منفذة ومرتبطة، `⚠️` جزئية/مدمجة/مشكلة تنقل، `🔒` غير مرتبطة بالقوائم، `♻️` محوَّلة أو مكررة، `🔍` غير متحقق تفصيلاً بعد (سيُدقَّق بعمق في دفعة الوحدة).

| الرمز | الاسم العربي | الاسم البرمجي | الملف المعالج (السطر) | القسم | طريقة الوصول | الأدوار | مكررة/مرتبطة/قديمة | الحالة |
|---|---|---|---|---|---|---|---|---|
| ORV-001 | الترحيب | Welcome | `AuthViews.tsx:245` | التأسيس | قبل الدخول (افتراضي) | الجميع | — | 🔍 |
| ORV-002 | تسجيل الدخول والتحقق | Sign In | `AuthViews.tsx` | التأسيس | من ORV-001 / الخروج | الجميع | — | 🔍 |
| ORV-003 | إنشاء حساب جديد | Create Account | `AuthViews.tsx` | التأسيس | من ORV-001 | الجميع | — | 🔍 |
| ORV-004 | اختيار نوع الحساب | Account Type | — (غير موجود) | التأسيس | غير مرتبط | — | غير مرتبطة/مفقودة | ❌ |
| ORV-005 | معالج إعداد النشاط والأرصدة | Setup & Opening Balances | `AuthViews.tsx` | التأسيس | بعد ORV-003 | مستخدم جديد | — | 🔍 |
| ORV-006 | استعادة كلمة المرور | Recover Password | `AuthViews.tsx` | التأسيس | من ORV-002 | الجميع | — | 🔍 |
| ORV-007 | لوحة التحكم | Home Dashboard | `DashboardView.tsx:250` | الرئيسية | شريط سفلي / قائمة / افتراضي | الجميع | — | 🔍 |
| ORV-008 | القائمة الجانبية | Side Menu | `ShellLayout.tsx:180` | الهيكل | زر القائمة بالرأس | الجميع | مكون هيكل، يسقط إلى AdminOperations إن فُتح مباشرة | ⚠️ |
| ORV-009 | القائمة السفلية | Bottom Navigation | `ShellLayout.tsx:916` | الهيكل | ثابت أسفل الشاشة | الجميع | مكون هيكل، يسقط إلى AdminOperations إن فُتح مباشرة | ⚠️ |
| ORV-010 | مركز الإشعارات | Notifications Center | `DashboardView.tsx:2034` | الرئيسية | جرس التنبيهات / قائمة | الجميع | — | 🔍 |
| ORV-011 | التقويم والمهام | Calendar & Tasks | `AdminOperationsViews.tsx:728` | الميدان/الرئيسية | قائمة / تبويب الزيارات | O,S,A,Sa | مدمجة في تبويبات ORV-106 | 🔍 |
| ORV-012 | فواتير البيع | Sales Invoices | `SalesPurchasesViews.tsx:784` | المبيعات/العملاء | قائمة العملاء / hub | O,S,A,Sa | تستقبل تحويل POS القديم | 🔍 |
| ORV-013 | فاتورة بيع جديدة | New Sale Invoice | `SalesPurchasesViews.tsx:1269` (`SalesInvoiceScreen`) | المبيعات | شريط سفلي / FAB / قائمة | O,S,A,Sa | إدخال ملء الشاشة | 🔍 |
| ORV-014 | بنود الفاتورة والباركود | Invoice Lines | `SalesPurchasesViews.tsx:1269` | المبيعات | مدمجة في ORV-013 | O,S,A,Sa | مدمجة وليست مستقلة | ⚠️ |
| ORV-015 | طريقة السداد والمبالغ | Payment & Settlement | `SalesPurchasesViews.tsx:1269` | المبيعات | مدمجة في ORV-013 | O,S,A,Sa | مدمجة وليست مستقلة | ⚠️ |
| ORV-016 | تفاصيل الفاتورة | Invoice Details | `SalesPurchasesViews.tsx:2351` | المبيعات | فتح فاتورة من القوائم/الاستعلام | O,S,A,Sa | — | 🔍 |
| ORV-017 | طباعة ومشاركة الفاتورة | Print & Share | `SalesPurchasesViews.tsx:2351` + `DocumentShareSheet` | المبيعات | مدمجة في ORV-016 | O,S,A,Sa | مدمجة في ORV-016 | ⚠️ |
| ORV-018 | إلغاء وتعديل الفواتير | Void & Reversal | `SalesPurchasesViews.tsx:2351` | المبيعات | مدمجة في ORV-016 | O,A (حسب الصلاحية) | مدمجة في ORV-016 | ⚠️ |
| ORV-019 | عروض الأسعار | Quotations | `SalesPurchasesViews.tsx:2899` | المبيعات | قائمة / hub | O,S,A,Sa | — | 🔍 |
| ORV-020 | تحويل عرض السعر لفاتورة | Convert Quote | `SalesPurchasesViews.tsx:2899` | المبيعات | من ORV-019 إلى ORV-013 | O,S,A,Sa | مدمجة في ORV-019 | ⚠️ |
| ORV-021 | مرتجع مبيعات | Sales Return | `SalesPurchasesViews.tsx:3381` | المرتجعات | قائمة / FAB / hub | O,S,A,Sa | — | 🔍 |
| ORV-022 | قائمة العملاء | Customers | `PartiesInventoryViews.tsx:1897` | العملاء | قائمة / شريط سفلي | O,S,A,Sa | — | 🔍 |
| ORV-023 | إضافة / تعديل عميل | Add/Edit Customer | `PartiesInventoryViews.tsx:2913` | العملاء | من ORV-022 / FAB | O,S,A,Sa | — | 🔍 |
| ORV-024 | ملف العميل الشامل | Customer Profile | `PartiesInventoryViews.tsx:2951` | العملاء | من ORV-022 | O,S,A,Sa | — | 🔍 |
| ORV-025 | كشف حساب العميل | Customer Statement | `PartiesInventoryViews.tsx:3701` | العملاء | قائمة / ORV-024 | O,S,A,Sa | — | 🔍 |
| ORV-026 | سند قبض | Receipt Voucher | `PartiesInventoryViews.tsx:4191` | العملاء | قائمة / FAB / ORV-024 | O,S,A,Sa | — | 🔍 |
| ORV-027 | التحصيلات والمتأخرات | Collections & Overdue | `PartiesInventoryViews.tsx:4364` | العملاء | قائمة / hub | O,S,A,Sa | — | 🔍 |
| ORV-028 | المجموعات وحدود الائتمان | Groups & Limits | `PartiesInventoryViews.tsx:1841` | العملاء | hub العملاء | O,A | — | 🔍 |
| ORV-029 | إعادة تخصيص الدفعات | Reallocate Payments | `PartiesInventoryViews.tsx:4217` | العملاء | hub العملاء | O,A | — | 🔍 |
| ORV-030 | قائمة الموردين | Suppliers | `PartiesInventoryViews.tsx:1897` | الموردون | قائمة / hub | O,A | — | 🔍 |
| ORV-031 | إضافة / تعديل مورد | Add/Edit Supplier | `PartiesInventoryViews.tsx:2913` | الموردون | من ORV-030 | O,A | — | 🔍 |
| ORV-032 | ملف المورد الشامل | Supplier Profile | `PartiesInventoryViews.tsx:3382` | الموردون | من ORV-030 | O,A | — | 🔍 |
| ORV-033 | كشف حساب المورد | Supplier Statement | `PartiesInventoryViews.tsx:3701` | الموردون | قائمة / ORV-032 | O,A | — | 🔍 |
| ORV-034 | سند دفع لمورد | Supplier Payment | `PartiesInventoryViews.tsx:4191` | الموردون | قائمة / FAB / ORV-032 | O,A | — | 🔍 |
| ORV-035 | أعمار المستحقات | Payables Aging | `PartiesInventoryViews.tsx:4747` | الموردون | قائمة / hub | O,A | — | 🔍 |
| ORV-036 | قائمة فواتير الشراء | Purchase Bills | `SalesPurchasesViews.tsx:784` | المشتريات | قائمة / hub | O,S,A | — | 🔍 |
| ORV-037 | فاتورة شراء جديدة | New Purchase Bill | `SalesPurchasesViews.tsx:1232` (`PurchaseInvoiceScreen`) | المشتريات | قائمة / FAB | O,A | إدخال ملء الشاشة | 🔍 |
| ORV-038 | استلام البضاعة | Receive Goods | `SalesPurchasesViews.tsx:1309` | المشتريات | hub المشتريات / من ORV-041 | O,S,A,St | — | 🔍 |
| ORV-039 | مرتجع شراء | Purchase Return | `SalesPurchasesViews.tsx:3381` | المرتجعات | قائمة / hub | O,A | — | 🔍 |
| ORV-040 | متوسط التكلفة | Weighted Avg Cost | `SalesPurchasesViews.tsx:3842` | المشتريات | hub المشتريات | O,A | — | 🔍 |
| ORV-041 | طلبات الشراء | Purchase Orders | `SalesPurchasesViews.tsx:2899` | المشتريات | hub المشتريات | O,S,A,St | — | 🔍 |
| ORV-042 | أرصدة الأصناف | Products & Stock | `PartiesInventoryViews.tsx:5364` | المخزون | قائمة / شريط سفلي | O,S,A,Sa,St | — | 🔍 |
| ORV-043 | إضافة / تعديل صنف | Add/Edit Product | `PartiesInventoryViews.tsx:6181` | المخزون | من ORV-042 / FAB | O,S,A,St | — | 🔍 |
| ORV-044 | حركة الصنف | Item Movements | `PartiesInventoryViews.tsx:6389` | المخزون | قائمة / من الصنف | O,S,A,St | — | 🔍 |
| ORV-045 | التصنيفات والوحدات | Categories & Units | `PartiesInventoryViews.tsx:6451` | المخزون | قائمة / hub | O,A,St | — | 🔍 |
| ORV-046 | المخازن والمستودعات | Warehouses | `PartiesInventoryViews.tsx:6451` | المخزون | قائمة (وضع فريق/تعدد) | O,S,A,St | مخفية في الوضع الفردي بمستودع واحد | 🔍 |
| ORV-047 | الباركود والملصقات | Barcodes & Labels | `PartiesInventoryViews.tsx:6210` | المخزون | hub المخزون | O,S,A,Sa,St | — | 🔍 |
| ORV-048 | صرف وتحويل المخزون | Stock Issue & Transfer | `PartiesInventoryViews.tsx:6576` | المخزون | قائمة (وضع فريق/تعدد) | O,S,A,St | مخفية في الوضع الفردي بمستودع واحد | 🔍 |
| ORV-049 | تنبيهات الحدود وإعادة الطلب | Reorder Alerts | `PartiesInventoryViews.tsx:5364` | المخزون | قائمة / hub / إشعارات | O,S,A,St | — | 🔍 |
| ORV-050 | المحجوز والتالف والمنتهي | Reserved/Damaged/Expired | `PartiesInventoryViews.tsx:5364` | المخزون | hub المخزون | O,S,A,St | — | 🔍 |
| ORV-051 | تقييم المخزون | Inventory Valuation | `PartiesInventoryViews.tsx:5364` | المخزون | hub المخزون | O,A | — | 🔍 |
| ORV-052 | محاضر الجرد | Stocktake Records | `PartiesInventoryViews.tsx:6990` | الجرد | قائمة / hub | O,S,A,St | — | 🔍 |
| ORV-053 | بدء جرد جديد | Start Stocktake | `PartiesInventoryViews.tsx:6990` | الجرد | تبويب داخل ORV-052 | O,S,A,St | مدمجة مع ORV-052 | ⚠️ |
| ORV-054 | العد الفعلي | Physical Count | `PartiesInventoryViews.tsx:6958` | الجرد | من ORV-052 | O,S,A,St | — | 🔍 |
| ORV-055 | الفروقات والأسباب | Variances & Reasons | `PartiesInventoryViews.tsx:6761` | الجرد | تبويب داخل الجرد | O,S,A,St | — | 🔍 |
| ORV-056 | اعتماد تسوية الجرد | Approve Stocktake | `PartiesInventoryViews.tsx:6958` | الجرد | مدمجة مع ORV-055 | O,S,A | مدمجة في تبويب الفروقات | ⚠️ |
| ORV-057 | تقارير الجرد | Stocktake Reports | `PartiesInventoryViews.tsx:7142` | الجرد/التقارير | تبويب داخل الجرد | O,A | — | 🔍 |
| ORV-058 | العهدة — الرصيد التفصيلي | Custody Balance | `CustodyCashExpensesViews.tsx:525` | العهد | قائمة / FAB / شريط سفلي | O,S,A,Sa | مخفية بالوضع الفردي دون عهد | 🔍 |
| ORV-059 | تعزيز العهدة | Fund Custody | `CustodyCashExpensesViews.tsx:691` | العهد | من ORV-058 | O,S,A | — | 🔍 |
| ORV-060 | مصروفات العهدة | Custody Expenses | `CustodyCashExpensesViews.tsx:818` | العهد | من ORV-058 | O,S,A,Sa | — | 🔍 |
| ORV-061 | تسليم المبلغ للإدارة | Handover Cash | `CustodyCashExpensesViews.tsx:691` | العهد | من ORV-058 | O,S,A,Sa | — | 🔍 |
| ORV-062 | العهدة البضاعية | Goods Custody | `SalesPurchasesViews.tsx:1904` | العهد | من ORV-058 | O,S,A,Sa,St | تعيش في ملف المبيعات/المشتريات! | ⚠️ |
| ORV-063 | مركز اعتمادات العهدة | Custody Approvals | `CustodyCashExpensesViews.tsx:528` | العهد | قائمة / hub / إشعارات | O,S,A | — | 🔍 |
| ORV-064 | تسوية العهدة | Settle Custody | `CustodyCashExpensesViews.tsx:1004` | العهد | من ORV-058 | O,A | — | 🔍 |
| ORV-065 | كشف حساب العهدة | Custody Statement | `CustodyCashExpensesViews.tsx:1004` | العهد | hub / ORV-058 | O,S,A,Sa | — | 🔍 |
| ORV-066 | الإغلاق اليومي | Daily Close | `CustodyCashExpensesViews.tsx:1004` | العهد/الصناديق | قائمة / hub | O,S,A | — | 🔍 |
| ORV-067 | قائمة المصروفات | Expenses List | `CustodyCashExpensesViews.tsx:2062` | المصروفات | قائمة / hub | O,S,A,Sa | — | 🔍 |
| ORV-068 | إدخال مصروف | New Expense | `CustodyCashExpensesViews.tsx:2076` | المصروفات | FAB / ORV-067 | O,S,A,Sa | — | 🔍 |
| ORV-069 | بنود المصروفات | Expense Categories | `CustodyCashExpensesViews.tsx:2274` | المصروفات | hub | O,A | — | 🔍 |
| ORV-070 | تقرير المصروفات | Expense Report | `CustodyCashExpensesViews.tsx:2495` | المصروفات/التقارير | من ORV-067 | O,A | — | 🔍 |
| ORV-071 | الصندوق والبنوك | Cash & Banks | `CustodyCashExpensesViews.tsx:2973` | المالية | قائمة / hub | O,A | — | 🔍 |
| ORV-072 | سند قبض نقدي/بنكي | Cash/Bank Receipt | `CustodyCashExpensesViews.tsx:2987` | المالية | من ORV-071 | O,A | — | 🔍 |
| ORV-073 | سند صرف عام | Cash/Bank Payment | `CustodyCashExpensesViews.tsx:2987` | المالية | من ORV-071 | O,A | — | 🔍 |
| ORV-074 | التحويل بين الحسابات | Account Transfer | `CustodyCashExpensesViews.tsx:2987` | المالية | من ORV-071 | O,A | — | 🔍 |
| ORV-075 | حركة الحساب | Account Ledger | `CustodyCashExpensesViews.tsx:3610` | المالية | من ORV-071 | O,A | خطأ تسمية في `moduleGroups.ts:367` | ⚠️ |
| ORV-076 | التسوية البنكية | Bank Reconciliation | `CustodyCashExpensesViews.tsx:3331` | المالية | hub الصناديق | O,A | — | 🔍 |
| ORV-077 | سجل حركة الشركة | Company Activity Log | `AdminOperationsViews.tsx:2082` | الرقابة | قائمة | O,S,A | — | 🔍 |
| ORV-078 | سجل التدقيق | Audit Trail | `AdminOperationsViews.tsx:2472` | الرقابة | قائمة / ORV-077 | O,A | — | 🔍 |
| ORV-079 | الموظفون | Employees | `AdminOperationsViews.tsx:2789` | الموارد | قائمة / hub | OWNER_ONLY | — | 🔍 |
| ORV-080 | المستخدمون | Users | `AdminOperationsViews.tsx:3334` | الموارد | قائمة / hub | OWNER_ONLY | — | 🔍 |
| ORV-081 | الأدوار | Core Roles | `AdminOperationsViews.tsx:2904` | الموارد | قائمة / hub | OWNER_ONLY | — | 🔍 |
| ORV-082 | مصفوفة الصلاحيات | Permissions Matrix | `AdminOperationsViews.tsx:3000` | الموارد | من ORV-080/hub | OWNER_ONLY | — | 🔍 |
| ORV-083 | الحضور والانصراف | Attendance | `AdminOperationsViews.tsx:4310` | الموارد | hub الموظفين | O,S,A,Sa | — | 🔍 |
| ORV-084 | الرواتب والسلف | Payroll & Advances | `AdminOperationsViews.tsx:4659` | الموارد | hub الموظفين | O,A | — | 🔍 |
| ORV-085 | العمولات | Commissions | `TargetsPerformanceViews.tsx:26` | الأهداف | hub الأهداف | O,S,A,Sa | — | 🔍 |
| ORV-086 | تقارير الأداء | Performance Reports | `TargetsPerformanceViews.tsx:26` | الأهداف | hub الأهداف | O,S,A | — | 🔍 |
| ORV-087 | المركز المحاسبي | Accounting Hub | `AccountingReportsViews.tsx:360` | المحاسبة | قائمة / شريط سفلي | O,A | — | 🔍 |
| ORV-088 | دليل الحسابات | Chart of Accounts | `AccountingReportsViews.tsx:425` | المحاسبة | hub المحاسبة | O,A | — | 🔍 |
| ORV-089 | إضافة قيد يومية | Manual Journal Entry | `AccountingReportsViews.tsx:735` | المحاسبة | قائمة / hub | O,A | إدخال ملء الشاشة | 🔍 |
| ORV-090 | دفتر اليومية | General Journal | `AccountingReportsViews.tsx:898` | المحاسبة | قائمة / hub | O,A | — | 🔍 |
| ORV-091 | دفتر الأستاذ العام | General Ledger | `AccountingReportsViews.tsx:1143` | المحاسبة | hub المحاسبة | O,A | — | 🔍 |
| ORV-092 | ميزان المراجعة | Trial Balance | `AccountingReportsViews.tsx:1342` | المحاسبة | hub المحاسبة | O,A | — | 🔍 |
| ORV-093 | قائمة الدخل | Income Statement | `AccountingReportsViews.tsx:1555` | المحاسبة | hub المحاسبة | O,A | — | 🔍 |
| ORV-094 | قائمة المركز المالي | Balance Sheet | `AccountingReportsViews.tsx:1555` | المحاسبة | hub المحاسبة | O,A | — | 🔍 |
| ORV-095 | قائمة التدفقات النقدية | Cash Flow | `AccountingReportsViews.tsx:1555` | المحاسبة | hub المحاسبة | O,A | — | 🔍 |
| ORV-096 | مراكز التكلفة | Cost Centers | `AccountingReportsViews.tsx:1994` | المحاسبة | من المحاسبة | O,A | — | 🔍 |
| ORV-097 | إقفال الفترات المحاسبية | Period Closing | `AccountingReportsViews.tsx:1993` | المحاسبة | hub المحاسبة | O,A | — | 🔍 |
| ORV-098 | مركز التقارير | Reports Center | `AccountingReportsViews.tsx:2456` | التقارير | قائمة / شريط سفلي | O,S,A | — | 🔍 |
| ORV-099 | تقرير المبيعات والمشتريات | Sales & Purchases Rpt | `AccountingReportsViews.tsx:3056` | التقارير | قائمة / hub | O,S,A | — | 🔍 |
| ORV-100 | تقرير التحصيلات والديون | Debt Aging | `AccountingReportsViews.tsx:3127` | التقارير | قائمة / hub | O,S,A | — | 🔍 |
| ORV-101 | تقرير العهدة والمصروفات | Custody & Exp Rpt | `AccountingReportsViews.tsx:3217` | التقارير | قائمة / hub | O,S,A | — | 🔍 |
| ORV-102 | تقرير المخزون والجرد | Inventory Rpt | `AccountingReportsViews.tsx:3312` | التقارير | قائمة / hub | O,S,A,St | — | 🔍 |
| ORV-103 | تقرير الأهداف والعمولات | Targets Report | `TargetsPerformanceViews.tsx:26` | الأهداف/التقارير | hub الأهداف | O,S,A | — | 🔍 |
| ORV-104 | تقرير الأرباح والتسويات | Profit & Adjustments | `AccountingReportsViews.tsx:3375` | التقارير | hub التقارير | O,A | — | 🔍 |
| ORV-105 | التصدير والمشاركة | Export & Share | `AccountingReportsViews.tsx:3572` | التقارير | hub التقارير | O,A | — | 🔍 |
| ORV-106 | خطة السير والزيارات | Routes & Visits | `AdminOperationsViews.tsx:728` | الميدان | hub العهد/العملاء | O,S,A,Sa | — | 🔍 |
| ORV-107 | تفاصيل الزيارة | Visit Details | `AdminOperationsViews.tsx:1050` | الميدان | من ORV-106 | O,S,A,Sa | — | 🔍 |
| ORV-108 | خريطة الاتجاهات | Directions Map | `AdminOperationsViews.tsx:1265` | الميدان | من ORV-106/107 | O,S,A,Sa | — | 🔍 |
| ORV-109 | الهدف الشهري والعمولة | Monthly Target | `TargetsPerformanceViews.tsx:26` | الأهداف | قائمة الموظفين | O,S,A,Sa | — | 🔍 |
| ORV-110 | الإعدادات العامة | General Settings | `SettingsCenterView.tsx:43` | الإعدادات | قائمة | OWNER_ONLY | واجهة مبسطة جديدة | 🔍 |
| ORV-111 | المنشأة والفروع | Branches | `AdminOperationsViews.tsx:5516` | الإعدادات | قائمة | OWNER_ONLY | — | 🔍 |
| ORV-112 | إعدادات الضرائب | Tax Settings | `AdminOperationsViews.tsx:5790` | الإعدادات | قائمة | OWNER_ONLY | — | 🔍 |
| ORV-113 | العملات وأسعار الصرف | Currencies | `AdminOperationsViews.tsx:5971` | الإعدادات | قائمة | OWNER_ONLY | — | 🔍 |
| ORV-114 | ترقيم المستندات | Numbering | `AdminOperationsViews.tsx:6126` | الإعدادات | قائمة | OWNER_ONLY | — | 🔍 |
| ORV-115 | قوالب الطباعة | Print Templates | `AdminOperationsViews.tsx:6241` | الإعدادات | غير مربوط مباشرة بالقائمة الجانبية (تستخدم ORV-144) | OWNER_ONLY | تداخل مع ORV-144 | ♻️ |
| ORV-116 | الاشتراك والباقات | Subscription | `AdminOperationsViews.tsx:6432` | الإعدادات | قائمة | OWNER_ONLY + P | — | 🔍 |
| ORV-117 | النسخ الاحتياطي والاستعادة | Backup & Restore | `AdminOperationsViews.tsx:6626` | النسخ | قائمة | OWNER_ONLY | — | 🔍 |
| ORV-118 | الاستيراد والتصدير | Import & Export | `AdminOperationsViews.tsx:6626` | النسخ | مدمجة مع ORV-117 | OWNER_ONLY | مدمجة مع ORV-117 | ⚠️ |
| ORV-119 | العمل دون اتصال والمزامنة | Offline & Sync | `AdminOperationsViews.tsx:6896` | النسخ | قائمة / شريط التعارض | OWNER_ONLY + P | — | 🔍 |
| ORV-120 | الحساب والخصوصية واللغة | Account/Theme/Lang | `AdminOperationsViews.tsx:7272` | الإعدادات | قائمة | OWNER_ONLY + P | — | 🔍 |
| ORV-126 | سجل الأصول الثابتة | Fixed Assets | `AccountingReportsViews.tsx:3705` | المحاسبة | hub المحاسبة | O,A | — | 🔍 |
| ORV-127 | قيد الإهلاك الدوري | Depreciation | `AccountingReportsViews.tsx:3705` | المحاسبة | تبويب داخل ORV-126 | O,A | مدمجة | ⚠️ |
| ORV-128 | بيع أو إعدام أصل | Asset Disposal | `AccountingReportsViews.tsx:3705` | المحاسبة | تبويب داخل ORV-126 | O,A | مدمجة | ⚠️ |
| ORV-129 | تقرير الأصول | Assets Report | `AccountingReportsViews.tsx:3705` | التقارير/المحاسبة | تبويب داخل ORV-126 | O,A | مدمجة | ⚠️ |
| ORV-130 | نقطة البيع POS | Mobile POS | محوّلة إلى `ORV-012` (`App.tsx:1322`) | قديم | عبر URL فقط | O,S,A,Sa | قديمة/محوّلة صامتاً | ♻️ |
| ORV-131 | وردية الصندوق | Cashier Shift | محوّلة إلى `ORV-012` (`App.tsx:1322`) | قديم | عبر URL فقط | O,S,A,Sa | قديمة/محوّلة صامتاً | ♻️ |
| ORV-132 | تقرير الورديات | Shifts Report | محوّلة إلى `ORV-012` (`App.tsx:1322`) | قديم | عبر URL فقط | O,S,A | قديمة/محوّلة صامتاً | ♻️ |
| ORV-133 | مفاتيح API | API Keys | `AdminOperationsViews.tsx:8965` | التكاملات | غير مرتبط بالقوائم | OWNER_ONLY | غير مرتبطة بالتنقل | 🔒 |
| ORV-134 | واتساب والبريد | WhatsApp & Email | `AdminOperationsViews.tsx:8965` | التكاملات | غير مرتبط بالقوائم | OWNER_ONLY | غير مرتبطة بالتنقل | 🔒 |
| ORV-135 | سجل التكاملات | Integrations Log | `AdminOperationsViews.tsx:8965` | التكاملات | غير مرتبط بالقوائم | OWNER_ONLY | غير مرتبطة بالتنقل | 🔒 |
| ORV-136 | قواعد التنبيهات | Alert Rules | `AdminOperationsViews.tsx:8965` | التكاملات | غير مرتبط بالقوائم | OWNER_ONLY | غير مرتبطة بالتنقل | 🔒 |
| ORV-137 | مركز القنوات | Channels Center | `AdminOperationsViews.tsx:8965` | التكاملات | غير مرتبط بالقوائم | OWNER_ONLY | غير مرتبطة بالتنقل | 🔒 |
| ORV-138 | النشر وAndroid / AAB | Deploy & Android | `AdminOperationsViews.tsx:9624` | المطور | قائمة `platform` فقط | DEV_ONLY (P) | — | 🔍 |
| ORV-139 | مختبر الاختبارات | QA Test Lab | `AdminOperationsViews.tsx:9708` | المطور | قائمة `platform` فقط / شريط سفلي | DEV_ONLY (P) | — | 🔍 |
| ORV-140 | حسابات الاختبار والتسليم | Test Accounts | `AdminOperationsViews.tsx:9774` | المطور | غير مرتبط بالقوائم | DEV_ONLY (P) | غير مرتبطة بالتنقل | 🔒 |
| ORV-141 | الوحدات الإدارية والمالية | Admin & Finance Hub | `AdminOperationsViews.tsx:1964` | الإدارة | غير مرتبط بالقوائم | OWNER_ONLY | غير مرتبطة بالتنقل | 🔒 |
| ORV-142 | عرض الأسعار السريع | Quick Price Checker | `MobileUtilitiesViews.tsx:280` | المبيعات | قائمة / FAB / hub | O,S,A,Sa,St | — | 🔍 |
| ORV-143 | المحافظ الرقمية | Digital Wallets | `MobileUtilitiesViews.tsx:580` | الإعدادات/المالية | غير مرتبط بالقوائم | OWNER_ONLY | غير مرتبطة بالتنقل | 🔒 |
| ORV-144 | إعدادات الطابعة والاختبار | Printer Settings | `MobileUtilitiesViews.tsx` | الإعدادات | قائمة | OWNER_ONLY | تداخل مع ORV-115 | ♻️ |
| ORV-145 | نقل البيانات ومشاركة الجلسة | Mobile Data Transfer | `MobileUtilitiesViews.tsx:1334` | الإعدادات | غير مرتبط بالقوائم | OWNER_ONLY | غير مرتبطة بالتنقل | 🔒 |
| ORV-146 | المساعدة والخصوصية وعن التطبيق | Help, Privacy & About | `MobileUtilitiesViews.tsx` | المساعدة | 5 صفوف في القائمة الجانبية (دون tab) | OWNER_ONLY + P | 5 صفوف تفتح نفس التبويب | ⚠️ |
| ORV-147 | الفواتير والمصروفات المتكررة | Recurring Transactions | `RecurringTransactionsView.tsx:53` | المصروفات/المحاسبة | FAB / hub | O,S,A | — | 🔍 |
| ORV-148 | قسم الاستعلامات | Inquiries Center | `InquiriesView.tsx:157` | الاستعلامات | قائمة الرئيسية | O,S,A,Sa,St | أُصلح في الدفعة السابقة | ✅ (تُفحص تفصيلاً في 12) |

> ملاحظة: الشاشات `ORV-110..120`, `ORV-143..146` كلها ضمن `OWNER_ONLY_SCREENS` (`catalog.ts:287-292`) — مما يعني أن **الموظف العادي (غير المالك) لا يملك صلاحية فتح `ORV-120` (الحساب واللغة والمظهر) ولا `ORV-146` (المساعدة)** رغم أن وصف `ORV-120` و`ORV-146` في `RAW_120/RAW_20` يقول *"صاحب الحساب"* و*"جميع الأدوار"*! هذا تناقض صلاحيات جوهري سيُفحص مجدداً في الدفعتين 14 و19.

---

## سجل الملفات المفحوصة (الدفعة 01)
- **مفحوصة بالكامل:** `src/shared/catalog.ts`, `src/lib/navContext.tsx`, `src/lib/moduleGroups.ts`, `src/components/ShellLayout.tsx`, `src/App.tsx`, `src/components/QuickAddFab.tsx`, `src/lib/{customersHub,employeesHub,inventoryHub,custodyHub}.ts`.
- **مفحوصة عبر grep لفهرسة مواقع المعالجات:** `AuthViews.tsx`, `DashboardView.tsx`, `SalesPurchasesViews.tsx`, `PartiesInventoryViews.tsx`, `CustodyCashExpensesViews.tsx`, `AccountingReportsViews.tsx`, `TargetsPerformanceViews.tsx`, `SettingsCenterView.tsx`, `MobileUtilitiesViews.tsx`, `RecurringTransactionsView.tsx`, `InquiriesView.tsx`, `AdminOperationsViews.tsx`.
