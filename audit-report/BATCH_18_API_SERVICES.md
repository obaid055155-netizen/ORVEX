# الدفعة 18: تدقيق واجهات API والخدمات الخلفية (ORVEX API Services & Endpoints Audit)

تاريخ التدقيق: 2027-01-01  
نطاق التدقيق: فحص شامل وهندسي لجميع مسارات واجهات التطبيق البرمجية (145 نقطة نهاية في `server.ts`)، وسائط المصادقة والتحقق (Middlewares)، الصلاحيات الدقيقة (`requirePerm`, `requireAnyPerm`, `forbidPlatformFinancial`)، ضوابط عزل الفروع والمندوبين، أكواد الاستجابة ومعالجة الأخطاء، وحماية المعاملات الحساسة.  
طبيعة التدقيق: **قراءة وتحليل كود فقط (Read-Only)** دون أي تعديل تطبيقي أو كتابة على قاعدة البيانات.

---

## 1. المعمارية الأمنية لطبقة الوسائط (Middleware Pipeline)

تخضع جميع استدعاءات API في الخادم إلى سلسلة وسائط متسلسلة صارمة:

```
Request 
  ──> CORS & Body Parsing (JSON / URL-encoded)
  ──> requireAuth (فحص Bearer Session Token والتحقق من صلاحية الجلسة)
  ──> forbidPlatformFinancial (حظر حساب مدير المنصة العام من الاطلاع على المعاملات المالية الخاصة بالمنشآت)
  ──> requireActiveSubscription (التحقق من حالة اشتراك المنشأة وصلاحية الباقة)
  ──> requirePerm / requireAnyPerm (التحقق من صلاحية المستخدم على كود الشاشة ونوع الإجراء: view, add, edit, delete, post, void, approve, export)
  ──> Branch & Rep Scoping (عزل الفروع والمندوبين: branchFilterSql, isFieldRepUser)
  ──> Controller Execution & Atomic DB Transaction
  ──> writeAudit (توثيق العملية في سجل التدقيق غير القابل للتعديل)
  ──> JSON Response
```

---

## 2. تصنيف وجرد نقاط النهاية (Endpoints Catalog - 145 Endpoints)

### 2.1 المصادقة والأمان والحسابات (`/api/auth/*`):
- `GET /api/auth/me`: جلب بيانات المستخدم الحالي، الدور، الفرع، والمنشأة.
- `POST /api/auth/login`: تسجيل الدخول (التحقق بـ bcrypt + التحقق من TOTP إن كان مفعلاً).
- `POST /api/auth/logout`: إنهاء الجلسة وإبطال الـ Token في جدول `sessions`.
- `POST /api/auth/demo-switch`: تبديل الحسابات التجريبية السريعة للتجربة.
- `POST /api/auth/register`: تسجيل منشأة جديدة وتأسيس الحسابات والدليل الافتراضي.
- `POST /api/auth/change-password`: تغيير كلمة المرور للمستخدم النشط.
- `POST /api/auth/forgot-password` & `POST /api/auth/reset-password`: دورة استعادة كلمة المرور عبر الرموز المؤقتة.
- `GET /api/auth/2fa/status`: استعلام حالة التحقق بخطوتين.
- `POST /api/auth/2fa/setup`, `verify-and-enable`, `disable`: إعداد وتفعيل وإلغاء مصادقة Authenticator TOTP.

### 2.2 لوحة المؤشرات والنبض المالي (`/api/dashboard/*`):
- `GET /api/dashboard`: إحصائيات المبيعات، النقدية، المصروفات، والديون حسب دور المستخدم وفرعه.
- `GET /api/dashboard/layout`: جلب تخطيط بطاقات اللوحة المخصص لدور المستخدم.
- `PUT /api/dashboard/layout`: تعديل وترتيب بطاقات لوحة التحكم وحفظها بجدول `dashboard_role_layouts`.

### 2.3 العملاء والموردون (`/api/parties/*`):
- `GET /api/parties`: قائمة العملاء والموردين مع الأرصدة والمديونيات مع الفلترة بالفرع.
- `POST /api/parties`: إنشاء جهة تعامل جديدة (عميل أو مورد) مع الرصيد الافتتاحي وسقف الائتمان.
- `PUT /api/parties/:id`: تعديل بيانات العميل/المورد.
- `DELETE /api/parties/:id`: تعطيل أو حذف جهة التعامل (بشرط عدم وجود حركات محاسبية سابقة).
- `GET /api/parties/:id/statement`: كشف الحساب التفصيلي مع حساب رصيد أول المدة التراكمي.

### 2.4 المخزون والأصناف والمستودعات (`/api/inventory/*`):
- `GET /api/inventory/items`: قائمة الأصناف والكميات في المستودعات وأسعار البيع والتكلفة المرجحة.
- `POST /api/inventory/items`: إنشاء صنف جديد (باركود، تكلفة، سعر بيع، وحدات قياس).
- `PUT /api/inventory/items/:id`: تعديل الصنف.
- `DELETE /api/inventory/items/:id`: حذف الصنف إذا لم تكن له حركات مخزنية.
- `GET /api/inventory/meta`: جلب التصنيفات والمستودعات ووحدات القياس التابعة للمنشأة.
- `POST /api/inventory/bulk-prices/preview` & `apply`: تعديل الأسعار الجماعي بالنسبة المئوية.
- `POST /api/inventory/bulk-prices/:id/revert`: التراجع عن دفعة تعديل أسعار سابقة.
- `POST /api/inventory/import/preview` & `commit`: استيراد الأصناف الجماعي من ملفات Excel.

### 2.5 المستندات والفواتير والقيود (`/api/docs/*`):
- `GET /api/docs`: استعلام المستندات مع دعم الفلاتر المتقدمة (النوع، الحالة، التاريخ، الفرع، المندوب).
- `POST /api/docs/post`: ترحيل المستندات المحاسبية الذرية (بيع، شراء، مردود، قبض، صرف، تحويل، إهلاك).
- `POST /api/docs/:id/void`: إلغاء المستند مع إنشاء القيد المحاسبي العكسي وإرجاع المخزون.
- `POST /api/docs/draft`: حفظ مسودة فاتورة مؤقتة.
- `PUT /api/docs/:id`: تعديل مسودة مستند قبل الترحيل.
- `DELETE /api/docs/:id`: حذف مسودة مستند.
- `POST /api/docs/reallocate`: إعادة تخصيص سندات القبض والدفعات على الفواتير الآجلة.

### 2.6 العهد النقدية والعينية والورديات (`/api/custody/*`, `/api/shifts/*`):
- `GET /api/custody/summary`: ملخص العهد النقدية والعينية لجميع المندوبين أو مندوب محدد.
- `GET /api/custody/statement/:repId`: كشف حركة العهدة التفصيلي للمندوب مع الحركات النقدية والمخزنية.
- `GET /api/custody/settlements`: سجل تسويات العهد السابقة والمعلقة.
- `POST /api/custody/settle`: اعتماد تسوية العهدة وحساب الفروقات النقدية والعينية.
- `POST /api/shifts/daily-close`: إغلاق اليومية المالي والورديات ومطابقة النقد الفعلي مع الدفتري.

### 2.7 المحاسبة والقوائم المالية والتقارير (`/api/accounting/*`, `/api/reports/*`):
- `GET /api/accounting/overview`: المركز المحاسبي ومؤشرات التوازن.
- `GET /api/accounting/accounts`: دليل الحسابات وأرصدة الأستاذ العام.
- `POST /api/accounting/accounts`: إضافة حساب فرعي في شجرة الحسابات.
- `GET /api/accounting/trial-balance`: ميزان المراجعة بالمجاميع والأرصدة.
- `GET /api/accounting/income-statement`: قائمة الدخل وصافي الربح والخسارة للفترة.
- `GET /api/accounting/balance-sheet`: الميزانية العمومية والمركز المالي والموقف الضريبي.
- `GET /api/accounting/cash-flow`: قائمة التدفقات النقدية التشغيلية والاستثمارية والتمويلية.
- `POST /api/accounting/bank-reconcile`: حفظ محضر التسوية والمطابقة البنكية.
- `GET /api/reports/summary`: ملخص التقارير الشاملة للمبيعات والمشتريات والمصروفات والأرباح.

### 2.8 الموارد البشرية والرواتب والأهداف والزيارات:
- `GET` & `POST /api/hr/employees`: إدارة سجلات الموظفين والرواتب.
- `GET` & `POST /api/hr/attendance`: تسجيل الحضور والانصراف وإحداثيات GPS.
- `GET` & `POST /api/hr/leaves`: تسجيل واعتماد الإجازات.
- `GET` & `POST /api/payroll`: إصدار مسير الرواتب وصرف السلف واستقطاعاتها.
- `GET` & `POST /api/targets`: أهداف المبيعات ونسب الإنجاز.
- `GET` & `POST /api/targets/tiers`: شرائح العمولات ومكافآت التجاوز.
- `GET`, `POST`, `PUT /api/visits`: خطط السير والزيارات الميدانية للمندوبين.

### 2.9 المساعد الذكي والمسح الضوئي (`/api/assistant/*`, `/api/scans/*`):
- `POST /api/assistant/chat`: محادثة المساعد الذكي واستدعاء Gemini وإرجاع الردود والمسودات.
- `GET /api/assistant/quota`: استعلام الحصة الشهرية والاستهلاك المتبقي.
- `GET /api/assistant/audit-logs`: سجل عمليات واستعلامات المساعد الذكي.
- `GET` & `POST /api/scans`: رفع واستخراج وأرشفة الفواتير الممسوحة ضوئياً.

### 2.10 النسخ الاحتياطي والإعدادات والمتكررة:
- `GET /api/backup/export`: تصدير نسخة احتياطية مفتوحة بصيغة JSON.
- `POST /api/backup/export-encrypted`: تصدير نسخة احتياطية مشفرة بـ AES-256-GCM.
- `POST /api/backup/restore`: استعادة نسخة احتياطية مع إنشاء Snapshot تلقائي مسبق.
- `GET`, `POST`, `PUT`, `DELETE /api/recurring`: إدارة وتشغيل العمليات المتكررة والمجدولة.
- `POST /api/recurring/process-due`: تشغيل الجداول المستحقة لتاريخ اليوم.
- `POST /api/notifications/scan` & `read-all`: مسح التنبيهات الذكية وتحديث حالتها.

---

## 3. مصفوفة الصلاحيات وتدقيق العزل والأمان (RBAC Matrix)

| المسار البرمجي | الصلاحية المفروضة بالخادم | قيود الوصول والعزل | كود الرفض عند المنع |
|---|---|---|:---:|
| `/api/docs/post` | `requirePerm(sc, 'post')` | عزل المنشأة + قفل الفترات المقفلة | `403 Forbidden` / `400 Closed Period` |
| `/api/docs/:id/void` | `requirePerm(sc, 'void')` | منع إلغاء مستندات الفترات المقفلة | `403 Forbidden` / `400 Closed Period` |
| `/api/accounting/*` | `requirePerm('ORV-087'..'097', 'view')` | حظر موظفي الميدان والمستودع بالكامل | `403 Forbidden` |
| `/api/parties` | `requireAnyPerm(...)` | عزل الفروع + عزل عملاء المندوب | `403 Forbidden` |
| `/api/custody/settle` | `requireAnyPerm(['ORV-058', 'ORV-064'])` | إلزامية الملاحظات عند الفارق ومنع اليومية | `400 Bad Request` |
| `/api/backup/restore` | حكر على دور `owner` | التحقق من تطابق `tenant_id` المشفر | `403 Forbidden` |
| `/api/assistant/chat` | `requireAuth` + `requireActiveSubscription` | عزل الصلاحيات ومنع تخمين الأرقام والحصص | `429 Quota` / `403 Forbidden` |

---

## 4. الثغرات الهندسية والعيوب المرصودة (Gaps & Findings)

1. **طول الملف المصدري لطبقة السيرفر (Monolithic server.ts):**
   - ملف `server.ts` يبلغ 10,468 سطراً ويجمع 145 مساراً داخل ملف واحد؛ ورغم وضوح تنظيمه وسلامته المنطقية، إلا أن توزيعه المستقبلي إلى وحدات توجيه مستقلة (Express Routers: `authRoutes`, `docRoutes`, `accountingRoutes`) سيعزز قابلية الصيانة دون تغيير أي سلوك.
2. **غياب تحديد معدل الطلبات العام للمسارات الحساسة (Global Rate Limiter on Login/Register):**
   - يوجد Rate Limiter خاص بالمساعد الذكي (`assistant_quota_usage`)، ولكن لا يوجد `express-rate-limit` على مسارات تسجيل الدخول `/api/auth/login` لمنع محاولات التخمين المكثفة (Brute Force Protection).
3. **توحيد صيغة الاستجابة عند الخطأ (Uniform Error Envelope):**
   - معظم المسارات ترجع `{ error: string }`، وبعضها يرجع `{ ok: false, error: string }`، وبعضها يرجع كود الخطأ في حقل `code`. توحيد الغلاف لجميع الاستجابات سيجعل معالجة الأخطاء في الواجهة أكثر اتساقاً.

---

## 5. خلاصة الدفعة 18
طبقة واجهات برمجة التطبيقات (API) في ORVEX متكاملة وتضم 145 نقطة نهاية تغطي كافة متطلبات النظام المؤسسي، ومحمية بحزمة وسائط متعددة الطبقات تضمن التحقق من هوية المستخدم، سريان اشتراكه، حظر مدير المنصة عن الأسرار المالية، وعزل كل منشأة وفرع ومندوب في جميع عمليات الاستعلام والكتابة.
