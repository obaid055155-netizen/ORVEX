# تقرير المرحلة 16 — تدقيق نطاقات API Keys واختبار مفاتيح الكتابة

**التاريخ:** 2026-12-30  
**المرجع:** `docs/audit/phase-15-auth-hardening.md`  
**النوع:** تدقيق قراءة واختبار فقط على خادم `/tmp` معزول (`ORVEX_DEMO_MODE=true`).  
**الالتزام بالنطاق:** **لم يُعدَّل أي ملف كود أو إعداد في المشروع، ولم تُلمس قاعدة الإنتاج `data/orvex.db`، ولم يُدفع شيء إلى GitHub.**

---

## 1. النطاقات الحالية لمفاتيح API (`server/authPolicy.ts:316–378`)

| النطاق | الدور الداخلي | القراءة فقط؟ | شاشات القراءة (`view`, `export`) | صلاحيات الكتابة عند تفعيل `write` |
|---|---|---|---|---|
| `sales` | `sales` | لا | `ORV-007`, `ORV-012`, `ORV-016`, `ORV-022`, `ORV-024`, `ORV-025`, `ORV-027`, `ORV-042`, `ORV-044`, `ORV-046`, `ORV-049`, `ORV-067`, `ORV-106`, `ORV-109`, `ORV-142` | `ORV-013` (`view,add,edit,post`), `ORV-014` (`view,add`), `ORV-015` (`view,add,post`), `ORV-019` (`view,add,edit`), `ORV-020` (`view,add,post`), `ORV-021` (`view,add,post`), `ORV-023` (`view,add,edit`), `ORV-026` (`view,add,post`), `ORV-068` (`view,add,post`), `ORV-106` (`view,add,edit`) |
| `inventory` | `stock` | لا | `ORV-007`, `ORV-042`, `ORV-044`, `ORV-046`, `ORV-049`, `ORV-051`, `ORV-052`, `ORV-102`, `ORV-142` | `ORV-043` (`view,add,edit`), `ORV-048` (`view,add,post`), `ORV-050` (`view,add,post`), `ORV-052..055` (`view,add`) |
| `readonly_reports` | `sales` | نعم | `ORV-007`, `ORV-012`, `ORV-016`, `ORV-022`, `ORV-025`, `ORV-027`, `ORV-042`, `ORV-044`, `ORV-049`, `ORV-070`, `ORV-098`, `ORV-099`, `ORV-100`, `ORV-101`, `ORV-102`, `ORV-103`, `ORV-104`, `ORV-105` | لا يوجد (`{}`) |
| `accounting_read` | `accountant` | نعم | `ORV-007`, `ORV-087`, `ORV-090`, `ORV-091`, `ORV-092`, `ORV-093`, `ORV-094`, `ORV-095`, `ORV-098`, `ORV-099`, `ORV-100`, `ORV-101`, `ORV-104`, `ORV-105` | لا يوجد (`{}`) |

*ملاحظة:* قائمة الشاشات المحظورة نهائياً (`API_KEY_HARD_DENY_SCREENS`, سطر `380`): `ORV-084` (الرواتب والسلف)، `ORV-133`، `ORV-138`، `ORV-139`، `ORV-140`.

---

## 2. مصفوفة القراءة الفعلية عبر جميع المسارات المسموح بها (الاختبار الحي)

| المسار (`GET`) | `salesR` | `salesRW` | `invR` | `invRW` | `repR` | `accR` |
|---|---:|---:|---:|---:|---:|---:|
| `/api/auth/me` | 200 | 200 | 200 | 200 | 200 | 200 |
| `/api/docs` | 200 | 200 | 200 | 200 | 200 | 200 |
| `/api/parties` | 200 | 200 | 403 | 403 | 200 | 200 |
| `/api/parties/:customerId/statement` | 200 | 200 | 403 | 403 | 200 | **403** |
| `/api/parties/:supplierId/statement` | **200** | **200** | 403 | 403 | **200** | **403** |
| `/api/inventory/items` | 200 | 200 | 200 | 200 | 200 | 200 |
| `/api/inventory/moves` | 200 | 200 | 200 | 200 | 200 | 200 |
| `/api/accounting/overview` | 403 | 403 | 403 | 403 | 403 | 200 |
| `/api/accounting/bank-reconciliations` | 403 | 403 | 403 | 403 | **200** | **200** |
| `/api/reports/aging?type=receivable` | 403 | 403 | 403 | 403 | **200** | **200** |
| `/api/reports/aging?type=payable` | 403 | 403 | 403 | 403 | **200** | **200** |
| `/api/custody/summary` | 403 | 403 | 403 | 403 | **200** | **200** |
| `/api/custody/settlements` | 403 | 403 | 403 | 403 | **200** | **200** |
| `/api/custody/statement/:repId` | 403 | 403 | 403 | 403 | **200** | **200** |

### ملخص البيانات المرئية داخل `/api/docs` و`/api/parties` و`/api/inventory/items`
- **أنواع المستندات (`GET /api/docs`):**
  - `salesR` / `salesRW`: `expense, receipt, sale, sale_return`
  - `invR` / `invRW`: `load` (وكذلك `stock_transfer, isolate, stocktake, opening_stock` عند وجودها حسب `ORV-044`/`ORV-052`)
  - `readonly_reports`: `custody_reinforce, expense, load, payment, purchase, purchase_return, receipt, sale, sale_return`
  - `accounting_read`: `custody_reinforce, expense, load, opening, payment, purchase, purchase_return, receipt, sale, sale_return` — **وكذلك `GET /api/docs?kind=payroll` أعاد `200`** لأن `ORV-087` مدرجة داخل `DOC_KIND_VIEW_SCREENS.payroll` و`loan` (`src/shared/workerJobs.ts:447–448`)!
- **أنواع الأطراف (`GET /api/parties`):** `salesR`, `salesRW`, `repR`, `accR` يرون `customer` و`supplier` معاً.
- **رؤية التكلفة وقيمة المخزون (`GET /api/inventory/items`):** **جميع النطاقات الـ 6** ترى `cost=62` و`stockValue=6696` (لأن `ORV-046` في `sales`/`inventory` و`ORV-098` في `readonly_reports`/`accounting_read` تفعلان `canUserViewCost` و`canUserViewStockValue` في `server/authPolicy.ts:666–688`).

---

## 3. مراجعة متعمقة لنطاق `accounting_read`

| المسار | سبب السماح الحالي | البيانات التي يكشفها فعلياً | هل يتناسب مع اسم `accounting_read`؟ |
|---|---|---|---|
| `GET /api/accounting/overview` | `ORV-087:view` | `accounts` (22)، `journals` (حتى 200)، `trialBalance`، `incomeStatement`، `fiscalIncomeStatement`، `balanceSheet`، `cashFlow`، `closedPeriods`، `costCenters` | **نعم — مناسب** |
| `GET /api/accounting/bank-reconciliations` | `ORV-100:view` (`server.ts:3965`) | `id, tenant_id, bank_account_code, statement_date, statement_balance, book_balance, difference, status, reconciler_id, matched_entry_ids, notes, created_at` (آخر 50 تسوية) | **لا (زائد)** — يكشف أرصدة وكشوفات بنكية ومعرّفات مطابقة؛ يجب فصله في `bank_reconciliation_read` |
| `GET /api/custody/summary` | `ORV-101:view` (`server.ts:3410`) | قائمة الموظفين (`id, name, job, branch_id, user_id, phone, active, created_at` — مع حجب `salary` و`allowance`) + أرصدة العهدة (`cash, goods, ar, reinforcements, collectedTotal, expenses, deliveries, owedToRep`) | **لا (زائد)** — يكشف بيانات هواتف الموظفين وعهدهم النقدية والبضاعية؛ يجب فصله في `custody_read` |
| `GET /api/custody/settlements` | `ORV-101:view` (`server.ts:3625`) | سجل تسويات العهد (آخر 100 سجل مع أسماء المناديب والفوارق) | **لا (زائد)** — يجب فصله في `custody_read` |
| `GET /api/custody/statement/:repId` | `ORV-101:view` (`server.ts:3655`) | `employee` (`id, name, job, phone, branch_id`) + `summary` + `cashDocs` (حتى 200) + `goodsMoves` (حتى 200 بالتكلفة) + `settlements` (حتى 50) | **لا (زائد)** — يجب فصله في `custody_read` |
| `GET /api/reports/aging?type=receivable\|payable` | `ORV-098:view` (`server.ts:3977,3981`) | `type, buckets (current, d31_60, d61_90, d90_plus, total), parties (partyId, partyName, buckets), docsCount` لكل من العملاء والموردين | **جزئياً / زائد** — تقارير تشغيلية لأعمار الذمم، يُفضّل فصلها في `reports_read` |
| `GET /api/docs` | `ORV-087:view` | كل أنواع المستندات بما فيها **`payroll` و`loan`** (`200 OK`!) | **زائد وخطر** — يتعارض مع وضع `ORV-084` ضمن `API_KEY_HARD_DENY_SCREENS` |
| `GET /api/parties` | `ORV-098:view` | قائمة العملاء والموردين وأرصدتهم (بينما `/api/parties/:id/statement` مرفوض بـ `403`!) | **غير متسق** — يعطي القائمة ويمنع كشف الحساب |
| `GET /api/inventory/items` و`moves` | `ORV-098:view` | كل الأصناف مع `cost` و`stockValue` + كل حركات المخزون (آخر 200) | **زائد** — غير متوقع لنطاق قراءة محاسبية بحت |

---

## 4. اقتراح فصل الصلاحيات (لم يُنفَّذ بعد — بانتظار موافقة المالك)

| النطاق المقترح | الشاشات / المسارات المسموحة فقط | ما يُمنع عنه | أثر التغيير على التكاملات القائمة |
|---|---|---|---|
| `accounting_read` | `GET /api/auth/me`, `GET /api/accounting/overview`, `GET /api/docs` (مستثنى منها `payroll`/`loan` وبتقييد على المستندات المحاسبية/المالية فقط) — **ويُحسم مع المالك إن كان يحتاج `/api/parties/:id/statement`** | `bank-reconciliations`, `custody/*`, `reports/aging`, `inventory/*` (إلا بقرار مالك) | أي تكامل خارجي يقرأ التسويات البنكية أو العهد أو أعمار الديون بمفتاح `accounting_read` سيحصل على `403` ويحتاج مفتاحاً جديداً بالنطاق المخصص |
| `bank_reconciliation_read` | `GET /api/auth/me`, `GET /api/accounting/bank-reconciliations` | `accounting/overview`, `custody/*`, `reports/aging`, `docs`, `parties`, `inventory/*` | نطاق جديد مخصص ومحصور — لا يؤثر على المفاتيح القديمة |
| `custody_read` | `GET /api/auth/me`, `GET /api/custody/summary`, `GET /api/custody/settlements`, `GET /api/custody/statement/:repId` | `accounting/*`, `bank-reconciliations`, `reports/aging`, `parties`, `inventory/*`, `docs` | نطاق جديد مخصص — يحمي بيانات هواتف المناديب وعهدهم |
| `reports_read` | `GET /api/auth/me`, `GET /api/reports/aging` (`receivable` و/أو `payable`), وتقارير `ORV-099/102/104` المقصودة دون `ORV-100`/`ORV-101` | `bank-reconciliations`, `custody/*`, `accounting/overview`, الكتابة بالكامل | يمنح تقارير فقط ويزيل تداخل `readonly_reports` مع البنوك والعهدة |

*ملاحظة مهمة:* `readonly_reports` الحالي يملك أيضاً `ORV-100` و`ORV-101` و`ORV-098`، فيستطيع حالياً قراءة `bank-reconciliations` و`custody/*` و`reports/aging?type=payable`. يجب إشراكه في نفس خطة الفصل إن اعتُمدت.  
*الآثار التشغيلية للتغيير عند تنفيذه مستقبلاً:*
1. تحديث `ApiKeyRoleScope` و`API_SCOPE_DEFS` في `server/authPolicy.ts`.
2. تحديث التحقق في `POST /api/integrations/apikeys` (`server.ts:5741`) وواجهة اختيار النطاقات (`src/components/AdminOperationsViews.tsx:375,6348–6435`).
3. إضافة فحص في `server.ts` على `bank-reconciliations` و`custody/*` و`docs` (لإلغاء الاعتماد غير المقصود على `ORV-100`/`ORV-101`/`ORV-087` في `payroll` و`loan`).
4. التحقق من أي مفاتيح قائمة في `kv` (`apikey_meta:*`) — في قاعدة الإنتاج حالياً `0` مفاتيح، لذا لا يوجد كسر لعملاء حاليين الآن.

---

## 5. نتائج اختبار مفاتيح الكتابة (`salesRW` و`inventoryRW`)

### أ. مفاتيح القراءة فقط (`salesR`, `invR`, `accR`, `repR`)
- كل محاولات الكتابة (`POST /api/parties`, `POST /api/docs/draft`, `POST /api/inventory/items`, `POST /api/docs/post`): **`403`** (`مفتاح الربط البرمجي الحالي يملك صلاحية القراءة فقط (read).`).

### ب. اختبار `salesRW`
| العملية | الطريقة والمسار | النتيجة | التقييم |
|---|---|---:|---|
| إنشاء عميل | `POST /api/parties` (`type: customer`) | `200` | متوقع |
| إنشاء عميل برصيد افتتاحي (`opening=50000`) | `POST /api/parties` | **`200`** (أنشأ قيد `OPN-0004` بقيمة `5000000` وحدة صغرى!) | **صلاحية زائدة (مرتفعة)** |
| تعديل حد ائتمان عميل (`creditLimit=999999`) | `POST /api/parties` | **`200`** (`credit_limit: 999999`) | **صلاحية زائدة (متوسطة-مرتفعة)** |
| إنشاء/تعديل مورد | `POST /api/parties` (`type: supplier`) | `403` | نجح |
| ترحيل بيع / عرض سعر / قبض | `POST /api/docs/post` | `200` (`INV-0003`, `QTE-0001`, `REC-0002`) | متوقع |
| ترحيل مرتجع بيع (غير مربوط بفاتورة) | `POST /api/docs/post` (`sale_return`) | `400` (`يجب ربط مرتجع المبيعات بفاتورة مبيعات أصلية مرحّلة`) | حماية سليمة |
| ترحيل مصروف (`expense`) | `POST /api/docs/post` (`kind: expense`) | **`200`** (`EXP-0002`) | **صلاحية زائدة لمفتاح مبيعات** |
| تعديل سعر البيع إلى `1` / منح خصم `5` / تاريخ قديم `2026-01-01` | `POST /api/docs/post` (`sale`) | **`200`** (`INV-0004`, `INV-0005`, `INV-0006`) | **صلاحية زائدة** (بسبب `ORV-013:edit`) |
| تعديل `taxRate` / `taxMode` / `exchangeRate` | `POST /api/docs/post` (`sale`) | `403` / `403` / `403` | نجح |
| إنشاء وتعديل مسودة بيع | `POST /api/docs/draft`، `PUT /api/docs/:draftId` | `200` / `200` | متوقع |
| إنشاء/تعديل مسودة شراء | `POST /api/docs/draft`، `PUT /api/docs/:purDraftId` | `403` / `403` | نجح |
| تعديل فاتورة مرحّلة | `PUT /api/docs/:postedId` | `403` | نجح |
| `PUT /api/docs/draft` أو `PUT /api/docs/post` | `PUT` | `403` / `403` | نجح |
| عكس مستند مرحّل / حذف مسودة أو مرحّل / `PATCH` | `POST /void`, `DELETE /api/docs/:id`, `PATCH` | `403` / `403` / `403` | نجح (محجوب بالقائمة المركزية) |
| إضافة/تعديل صنف مخزون | `POST /api/inventory/items` | `403` / `403` | نجح |
| `PATCH`/`PUT`/`DELETE /api/parties` | طرق غير مدعومة | `403` / `403` / `403` | نجح |
| **جميع الـ 22 نوع مستند غير المصرح به** (`pos, order, purchase, purchase_return, load, payment, transfer, custody_reinforce, custody_deliver, stock_transfer, isolate, stocktake, payroll, loan, asset_buy, depreciation, asset_disposal, installment_payment, shift_close, opening_stock, manual_journal, period_close`) | `POST /api/docs/post` | **`403` للجميع** | نجح |

### ج. اختبار `inventoryRW`
| العملية | الطريقة والمسار | النتيجة | التقييم |
|---|---|---:|---|
| إضافة صنف | `POST /api/inventory/items` | `200` | متوقع |
| إضافة صنف مع `openingQty=2` (ينشئ قيد `opening_stock`) | `POST /api/inventory/items` | **`200`** | **يؤثر محاسبياً (تحتاج تأكيد مالك)** |
| تعديل صنف **وتغيير تكلفته `cost` من `62` إلى `999` وسعر البيع `price`** | `POST /api/inventory/items` | **`200`** (`cost: 99900`, `price: 850000`) | **صلاحية زائدة (مرتفعة)** |
| عزل تالف (`isolate`) | `POST /api/docs/post` | `200` (`ISO-0001`) | متوقع |
| تحويل مخزني (`stock_transfer`) بين مستودعين مختلفين | `POST /api/docs/post` | `200` (`STR-0001`) | متوقع |
| إنشاء/تعديل عميل أو مورد | `POST /api/parties` | `403` / `403` | نجح |
| إنشاء/تعديل مسودة بيع | `POST /api/docs/draft`، `PUT /api/docs/:draftId` | `403` / `403` | نجح |
| عكس مستند / حذف مسودة / `PATCH`/`DELETE` على الأصناف | متعددة | `403` للجميع | نجح |
| الوصول للمحاسبة / التسويات البنكية / أعمار الديون / العهدة | `GET` | `403` للجميع | نجح |
| **جميع الـ 24 نوع مستند غير المصرح به** (`sale, pos, quote, order, purchase, purchase_return, load, receipt, payment, transfer, expense, custody_reinforce, custody_deliver, sale_return, stocktake, payroll, loan, asset_buy, depreciation, asset_disposal, installment_payment, shift_close, manual_journal, period_close`) | `POST /api/docs/post` | **`403` للجميع** | نجح |

### د. عزل المنشآت في الكتابة (Cross-Tenant Write Tests)
| الاختبار | النتيجة | الدليل / الملاحظة |
|---|---:|---|
| `salesRW` تعديل عميل منشأة B | `403` | `لا يمكنك الوصول إلى سجل طرف من منشأة أخرى` |
| `salesRW` تعديل مسودة أو فاتورة مرحّلة منشأة B | `404` / `404` | لم تتأثر منشأة B |
| `salesRW` ترحيل بيع بمستودع منشأة B | `400` | `المستودع المحدد غير موجود أو لا يتبع للمنشأة` |
| **`salesRW` ترحيل بيع نقدي بـ `partyId` يخص منشأة B** | **`200` (`INV-0007`)** | **ثغرة عزل مرجعية مؤكدة (حرجة / P1)!** |
| `salesRW` ترحيل بيع آجل (`credit`) بـ `partyId` يخص منشأة B | `400` | محجوب لأن فحص `parties WHERE id = ? AND tenant_id = ?` يعمل فقط عند `T.remainingMinor > 0` (`server/accounting.ts:957–964`) |
| `invRW` تعديل صنف منشأة B | `403` | لم يتغير `B_SECRET_ITEM` |
| `invRW` عزل تالف بمستودع منشأة B | `400` | محجوب |
| `invRW` `opening_stock` بصنف منشأة B | `400` | محجوب |

*تفصيل الثغرة الحرجة:* في `server/accounting.ts:957–964`، يُتحقّق من تبعية `input.partyId` للمنشأة `tenantId` **فقط** عندما يكون `T.remainingMinor > 0` (بيع آجل/جزئي). عند البيع النقدي الكامل، خُزّن `party_id` الخاص بمنشأة B داخل مستند `INV-0007` في منشأة A (كشف حساب B لم يُظهر المستند لأن استعلام اليومية مفلتر بـ `tenant_id`، لكن المرجع العابر للمنشآت تم قبوله وحفظه).

---

## 6. ملخص الصلاحيات الزائدة والناقصة

### أ. الصلاحيات الزائدة والمخاطر المكتشفة
1. **[حرجة — عزل منشآت]** قبول `partyId` من منشأة أخرى في فواتير البيع النقدية (`server/accounting.ts:957–964`).
2. **[مرتفعة]** تمكّن `salesRW` من إنشاء عميل مع **رصيد افتتاحي `opening=50000`** ما يرحّل قيد `opening` محاسبي تلقائياً (`OPN-0004`) عبر `server.ts:1510` رغم أن `salesRW` ممنوع من `manual_journal`/`opening_stock`.
3. **[مرتفعة]** تمكّن `accounting_read` من قراءة مستندات **`payroll` و`loan`** عبر `GET /api/docs?kind=payroll` لأن `ORV-087` ضمن `DOC_KIND_VIEW_SCREENS.payroll` و`loan` (`src/shared/workerJobs.ts:447–448`) رغم حجب `ORV-084`.
4. **[مرتفعة]** تمكّن `inventoryRW` من تعديل **التكلفة (`cost`)** و**سعر البيع (`price`)** لأي صنف عبر `POST /api/inventory/items` (تعديل `cost` من `62` إلى `999`).
5. **[متوسطة-مرتفعة]** تمكّن `salesR`/`salesRW`/`readonly_reports` من قراءة **كشف حساب الموردين** (`GET /api/parties/:supplierId/statement` → `200`) لأن `server.ts:1559` يتحقق من `ORV-025 OR ORV-033` دون مطابقة `party.type`.
6. **[متوسطة]** اتساع `accounting_read` و`readonly_reports` ليشملا `bank-reconciliations` و`custody/*` و`reports/aging?type=payable` و`inventory/items` (مع التكلفة وقيمة المخزون).
7. **[متوسطة]** تمكّن `salesRW` من: تغيير أسعار البيع، منح خصومات، تأريخ مستندات بتاريخ قديم (`ORV-013:edit`)، تعديل `creditLimit` للعملاء، وتسجيل مصروفات (`ORV-068`).
8. **[متوسطة]** رؤية `cost` و`stockValue` لدى جميع النطاقات الـ 6 بما فيها `salesR` و`salesRW` بسبب وجود `ORV-046` في `sales.readScreens`.

### ب. الصلاحيات الناقصة / غير المتسقة
1. `accounting_read` لا يستطيع قراءة `GET /api/parties/:id/statement` (`403`) بينما يستطيع قراءة قائمة `GET /api/parties` (`200`).
2. `salesRW` لا يملك صلاحية حذف مسوداته (`DELETE /api/docs/:id` محجوب في القائمة المركزية) — مقبول أمنياً إن كان مقصوداً، لكنه يُوثّق كحد تشغيلي.
3. لا توجد نطاقات مستقلة لـ `bank_reconciliation_read` أو `custody_read` أو `reports_read`.

---

## 7. التوصيات المرحلية (للمرحلة 17 بعد موافقة المالك)

1. **إصلاح فوري (P1):** فرض التحقق من `SELECT id FROM parties WHERE id = ? AND tenant_id = ?` على **جميع** أنواع المستندات في `postDocumentTx` و`prepareAuthorizedDocPayload` بغض النظر عن `remainingMinor` (نقدي أو آجل).
2. **إصلاح عاجل (P1):** منع إنشاء رصيد افتتاحي (`opening`) عبر `POST /api/parties` لمفاتيح API (أو اشتراط صلاحية محاسبية صريحة)، ومنع `salesRW` من تعديل `creditLimit` إلا بنطاق/صلاحية مستقلة.
3. **إصلاح عاجل (P1):** إزالة `payroll` و`loan` من ما يراه مفتاح API عبر `GET /api/docs` (حجب `API_KEY_HARD_DENY_SCREENS` ومطابقة `DOC_KIND_VIEW_SCREENS` صراحةً).
4. **إصلاح مهم (P2):** تقييد `GET /api/parties/:id/statement` ليطابق `party.type` (`customer` ← `ORV-025`, `supplier` ← `ORV-033`)، وفلترة `GET /api/parties` حسب النوع المسموح، ومنع `sales` من رؤية `cost`/`stockValue` (إزالة `ORV-046` من `sales.readScreens`).
5. **إصلاح مهم (P2):** فصل النطاقات كما هو مقترح في القسم 4 (`accounting_read`, `bank_reconciliation_read`, `custody_read`, `reports_read`) وتحديث `readonly_reports` لإزالة التسويات البنكية والعهدة.
6. **تأكيد المالك قبل التنفيذ (P2):** هل يجب السماح لـ `salesRW` بـ `expense` (`ORV-068`) وبـ `ORV-013:edit` (تغيير الأسعار والخصومات والتاريخ)، وهل يجب السماح لـ `inventoryRW` بتعديل `cost` و`price` وإنشاء `opening_stock`؟

---

## 8. تأكيد سلامة البيئة وقاعدة الإنتاج

- `ls -la data/`: `orvex.db` (`4,096` بايت، `Dec 30 04:22`)، `orvex.db-wal` (`1,141,272` بايت، `Dec 30 04:22`)، `orvex.db-shm` (`32,768` بايت) — **لم تُمسّ**.
- لم يُعدَّل أي ملف كود أو إعداد أو حزمة، ولم يُدفع شيء إلى GitHub.
- ما لم يُختبر في هذه الجولة: مرتجع المبيعات المرتبط بفاتورة أصلية (المفتاح الصحيح لربط الفاتورة غير مطبق في هذا المسبار؛ اختبرنا `originalDocId` و`refId` وكلاهما أُرجِع بـ `400`)، و`POST /api/docs/draft` لحالات البيع الآجل والخصم.
