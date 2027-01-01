# تقرير المرحلة 11 — فحص الجوال وCapacitor وAndroid وبناء APK

**التاريخ:** 2026-12-29  
**نطاق الفحص:** قراءة وتدقيق كامل لملفات `capacitor.config.ts` و`android/` و`.github/workflows/android-debug-apk.yml` و`src/lib/nativeFiles.ts` و`src/lib/thermalPrint.ts` و`src/components/BarcodeScannerSheet.tsx` و`src/lib/exportPdfExcel.ts`، مقترنة بنتائج `npx tsx tests/test-stage3-item3.ts` (`22 / 22 PASSED`).

---

## 1. الحزم والإعدادات الأساسية لـ Capacitor

- **المعرّف والتسمية (`capacitor.config.ts`):**
  - `appId`: `com.orvex.erp`
  - `appName`: `ORVEX | أورفكس`
  - `webDir`: `dist`
  - `server.androidScheme`: `'https'`، و`android.allowMixedContent`: `false`، و`android.webContentsDebuggingEnabled`: `false`.
- **حزم Capacitor المثبّتة (`package.json`):**
  - `@capacitor/core`: `^9.2.1`
  - `@capacitor/cli`: `^9.2.1`
  - `@capacitor/android`: `^9.2.1`
  - `@capacitor/filesystem`: `^9.0.0`
  - `@capacitor/share`: `^9.0.3`
- **إعدادات Gradle (`android/variables.gradle` & `android/app/build.gradle`):**
  - `minSdkVersion = 24`، `compileSdkVersion = 35`، `targetSdkVersion = 35`
  - `versionCode = 1`، `versionName = "1.0"`

---

## 2. الإضافة الأصلية للطباعة ومشاركة الملفات

1. **`android/app/src/main/java/com/orvex/erp/OrvexPrintPlugin.java` + تسجيلها في `MainActivity.java`:**
   - إضافة `@CapacitorPlugin(name = "OrvexPrint")` مجانية تماماً تعتمد على `android.print.PrintManager` الرسمي.
   - توفر طريقتين:
     - `printHtml({ html, jobName })`: طباعة مستندات HTML عربية (`dir="rtl"`) عبر `WebView` مؤقت مع تعطيل JavaScript والوصول للملفات (`ws.setJavaScriptEnabled(false)`).
     - `printPdf({ uri, jobName })`: طباعة ملف PDF محلي (`content://` أو `file://`) مباشرة عبر `PrintDocumentAdapter`.
2. **الحفظ والمشاركة عبر Capacitor (`src/lib/nativeFiles.ts`):**
   - على الأندرويد/Capacitor (`isNativeCapacitor()`): تستخدم الدوال `saveBase64ToDevice`, `saveBlobToDevice`, `saveTextToDevice` كلاً من `@capacitor/filesystem` (`Directory.Cache` للمشاركة أو `Directory.Documents/ORVEX` للحفظ) و`@capacitor/share` للمشاركة مع تطبيقات الجوال.
   - **منع الاعتماد على `window.print` و`<a download>` داخل التطبيق الأصلي:** مُنفّذ ومُثبت برمجياً (`test-stage3-item3.ts` يتحقق من عدم وجود أي استدعاء مباشر لـ `window.print` أو `createElement('a')` أو `pdf.save` أو `XLSX.writeFile` خارج `nativeFiles.ts`).
3. **PDF والباركود العربي (`src/lib/exportPdfExcel.ts` و`src/shared/barcode.ts`):**
   - توليد PDF يتم برسم صفحات A4 على `HTMLCanvasElement` مع خط `IBM Plex Sans Arabic` (الأوزان `400/500/600/700` مضمّنة محلياً في `src/main.tsx`) وباتجاه RTL مضبوط، ثم التحويل إلى `jsPDF` (ما يضمن اتصال الحروف العربية ومنع تقطيعها).
   - الباركود القياسي (`EAN-13` للأرقام الصالحة و`Code 128`) تم التحقق من فك ترميزه العكسي بنسبة `100%` عبر `test-stage3-item3.ts`.
   - رمز الاستجابة الضريبي (`ZATCA TLV QR`) محجوب عن عروض الأسعار (`quote`) وأوامر الشراء (`order`).

---

## 3. الصلاحيات والكاميرا والبلوتوث في `AndroidManifest.xml`

- الصلاحيات المعرّفة (`android/app/src/main/AndroidManifest.xml`):
  - `INTERNET`، `CAMERA`، `VIBRATE`، `BLUETOOTH`، `BLUETOOTH_ADMIN`، `BLUETOOTH_CONNECT`، `BLUETOOTH_SCAN`.
  - ميزات اختيارية (`required="false"`): `camera`, `camera.autofocus`, `bluetooth` حتى لا يُحظر التثبيت على الأجهزة الخالية منها.
  - معرّف `FileProvider` (`android/app/src/main/res/xml/file_paths.xml`) لتمكين مشاركة الملفات من `cache-path` و`external-files-path`.
- **مسح الباركود (`src/components/BarcodeScannerSheet.tsx`):**
  - يستخدم `navigator.mediaDevices.getUserMedia` + `BarcodeDetector` عند توفره أو `@zxing/browser` كبديل متوافق مع تبديل الكاميرا والفلاش وإدخال يدوي احتياطي.
- **الطباعة الحرارية (`src/lib/thermalPrint.ts`):**
  - تستخدم `Web Bluetooth` (GATT + ESC/POS Raster) وهي تعمل على متصفح Chrome/PWA في أندرويد. على تطبيق APK الأصلي قد تختلف استجابة `navigator.bluetooth` حسب دعم WebView على الجهاز، بينما طباعة النظام عبر `OrvexPrint` ومشاركة PDF عبر `@capacitor/share` متاحان دائماً.
- **تنبيه أمني للمالك (`AndroidManifest.xml:10`):**
  - يوجد `android:usesCleartextTraffic="true"` لتسهيل الاختبار المحلي عبر HTTP؛ يُنصح بإزالته أو تقييده عبر `network_security_config.xml` قبل نشر نسخة الإنتاج على متجر Google Play والاكتفاء بـ HTTPS.

---

## 4. كيف يتصل تطبيق الجوال بالخادم؟ وبناء APK عبر GitHub Actions

1. **طريقة الاتصال بالخادم (`src/lib/api.ts:119-125`):**
   - كل طلبات API تمر عبر `resolveApiUrl(url)` التي تقرأ المتغير العام وقت البناء `VITE_API_BASE_URL`، وإلا تستخدم المسار النسبي على الويب.
   - في تطبيق APK المستضاف محلياً داخل `dist/` (`https://localhost`), يجب تمرير عنوان الخادم العام (مثال `https://api.yourdomain.com`) عبر `VITE_API_BASE_URL` عند بناء الأصول، ويُرسل رمز الجلسة عبر `Authorization: Bearer <token>`.
2. **ملف GitHub Actions (`.github/workflows/android-debug-apk.yml`):**
   - يبني `app-debug.apk` تلقائياً على `ubuntu-latest` بـ Node.js 22 + JDK 21 (Temurin) + Android SDK ثم `npm ci` -> `npm run build` -> `npx cap sync android` -> `./gradlew assembleDebug` ويرفع `orvex-debug-apk` كـ Artifact.
   - يقرأ فقط `github.event.inputs.api_base_url || vars.VITE_API_BASE_URL || ''` **دون أي أسرار أو كلمات مرور أو ملفات قاعدة بيانات**.

---

## 5. ما لم يُختبر في هذه البيئة (يتطلب بيئة بناء Android وجهازاً حقيقياً)

- **عدم توفر Android SDK / JDK / ADB في حاوية الاختبار:** تأكدنا من غياب `java` و`javac` و`gradle` و`adb` (`ANDROID_HOME=` فارغ). لذلك **لم يُشغّل `./gradlew assembleDebug` محلياً** ولم يُختبر تثبيت APK فعلياً على هاتف Android.
- **تجارب تتطلب جهاز Android حقيقياً:**
  1. فتح نافذة `PrintManager` الفعلية (`OrvexPrint.printHtml` و`printPdf`) والطباعة على طابعة أو حفظ PDF من النظام.
  2. نافذة نظام المشاركة الأصلية (`@capacitor/share` + `FileProvider`) لواتساب وتيليجرام والبريد.
  3. إذن الكاميرا الفعلي والفلاش ومسح الباركود على مستشعر كاميرا حقيقي، والاتصال بطابعة بلوتوث ESC/POS حقيقية.
