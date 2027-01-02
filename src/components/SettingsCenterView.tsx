import { useEffect, useState } from 'react';
import {
  Banknote,
  Building2,
  CheckCircle2,
  ChevronDown,
  Image as ImageIcon,
  Package,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Sliders,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import { ARAB_COUNTRIES } from '../shared/catalog';
import type { TenantSettings } from '../shared/types';
import {
  OrvexLogo,
  ScreenHeader,
  ToggleSwitch,
  btnPrimary,
  btnSecondary,
  cardCls,
  inputCls,
  listGroupCls,
} from './UiPrimitives';
import { ModuleInternalNav } from './ModuleInternalNav';

interface MaintenanceStats {
  itemCount: number;
  moveCount: number;
  docCount: number;
  journalCount: number;
  partyCount: number;
  trialBalanceBalanced: boolean;
  trialBalanceDiff: number;
}

export function SettingsCenterView({ ctx }: { ctx: AppCtx }) {
  const canEditSettings = ctx.user.roleKey === 'owner';
  const [activeTab, setActiveTab] = useState<'all' | 'sales'>('all');
  const [openSection, setOpenSection] = useState<'identity' | 'bank' | 'branding' | 'inventory' | 'maintenance' | null>('identity');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [maintenanceBusy, setMaintenanceBusy] = useState(false);
  const [maintenanceStats, setMaintenanceStats] = useState<MaintenanceStats | null>(null);

  // Form State initialized from ctx.settings
  const [sName, setSName] = useState(ctx.settings.name);
  const [sCommercialName, setSCommercialName] = useState(ctx.settings.commercialName || '');
  const [sActivityDesc, setSActivityDesc] = useState(ctx.settings.activityDescription || '');
  const [sCountry, setSCountry] = useState(ctx.settings.country || 'SA');
  const [sAddress, setSAddress] = useState(ctx.settings.address || '');
  const [sPhone, setSPhone] = useState(ctx.settings.phone || '');
  const [sEmail, setSEmail] = useState(ctx.settings.email || '');
  const [sCrNo, setSCrNo] = useState(ctx.settings.crNo || '1010000001');
  const [sBankName, setSBankName] = useState(ctx.settings.bankName || '');
  const [sBankAccountName, setSBankAccountName] = useState(ctx.settings.bankAccountName || '');
  const [sBankAccountNo, setSBankAccountNo] = useState(ctx.settings.bankAccountNo || '');
  const [sBankIban, setSBankIban] = useState(ctx.settings.bankIban || '');
  const [sLogoDataUrl, setSLogoDataUrl] = useState(ctx.settings.logoDataUrl || '');
  const [sLogoSize, setSLogoSize] = useState<'original' | 'small' | 'medium' | 'large'>(ctx.settings.logoSize || 'original');
  const [sStampDataUrl, setSStampDataUrl] = useState(ctx.settings.stampDataUrl || '');

  // Toggles for Tab 1 (All Settings — only live, wired controls are rendered; DB keys for hidden settings remain untouched)
  const [sWarnLowStock, setSWarnLowStock] = useState(ctx.settings.warnLowStock ?? true);
  const [sAllowNegStock, setSAllowNegStock] = useState(Boolean(ctx.settings.allowNegativeStock));
  const [sAllowDuplicateLines, setSAllowDuplicateLines] = useState(Boolean(ctx.settings.allowDuplicateLines));
  const [sAllowAdvanceCredit, setSAllowAdvanceCredit] = useState(Boolean(ctx.settings.allowAdvanceCredit));
  const [sHidePriceOnSale, setSHidePriceOnSale] = useState(Boolean(ctx.settings.hidePriceOnSale));
  const [sExpiryAlertMonths, setSExpiryAlertMonths] = useState<number>(ctx.settings.expiryAlertMonths ?? 3);
  const [sMinStockAlertQty, setSMinStockAlertQty] = useState<number>(ctx.settings.minStockAlertQty ?? 5);
  const [sMuteSounds, setSMuteSounds] = useState(Boolean(ctx.settings.muteSounds));

  // Toggles for Tab 2 (Sales Settings — only live, wired controls are rendered)
  const [sLockPriceOnSale, setSLockPriceOnSale] = useState(Boolean(ctx.settings.lockPriceOnSale));
  const [sShowCostOnSale, setSShowCostOnSale] = useState(Boolean(ctx.settings.showCostOnSale));
  const [sPreventBelowCost, setSPreventBelowCost] = useState(Boolean(ctx.settings.preventBelowCost));
  const [sShowDateOnSale, setSShowDateOnSale] = useState(Boolean(ctx.settings.showDateOnSale));
  const [sShowInvoiceNoOnSale, setSShowInvoiceNoOnSale] = useState(ctx.settings.showInvoiceNoOnSale ?? true);
  const [sAutoFillPaidAmount, setSAutoFillPaidAmount] = useState(ctx.settings.autoFillPaidAmount ?? true);
  const [sShowProfitBeforeSave, setSShowProfitBeforeSave] = useState(ctx.settings.showProfitBeforeSave ?? true);

  // Sync state if settings refresh
  useEffect(() => {
    setSName(ctx.settings.name);
    setSCommercialName(ctx.settings.commercialName || '');
    setSActivityDesc(ctx.settings.activityDescription || '');
    setSCountry(ctx.settings.country || 'SA');
    setSAddress(ctx.settings.address || '');
    setSPhone(ctx.settings.phone || '');
    setSEmail(ctx.settings.email || '');
    setSCrNo(ctx.settings.crNo || '1010000001');
    setSBankName(ctx.settings.bankName || '');
    setSBankAccountName(ctx.settings.bankAccountName || '');
    setSBankAccountNo(ctx.settings.bankAccountNo || '');
    setSBankIban(ctx.settings.bankIban || '');
    setSLogoDataUrl(ctx.settings.logoDataUrl || '');
    setSLogoSize(ctx.settings.logoSize || 'original');
    setSStampDataUrl(ctx.settings.stampDataUrl || '');

    setSWarnLowStock(ctx.settings.warnLowStock ?? true);
    setSAllowNegStock(Boolean(ctx.settings.allowNegativeStock));
    setSAllowDuplicateLines(Boolean(ctx.settings.allowDuplicateLines));
    setSAllowAdvanceCredit(Boolean(ctx.settings.allowAdvanceCredit));
    setSHidePriceOnSale(Boolean(ctx.settings.hidePriceOnSale));
    setSExpiryAlertMonths(ctx.settings.expiryAlertMonths ?? 3);
    setSMinStockAlertQty(ctx.settings.minStockAlertQty ?? 5);
    setSMuteSounds(Boolean(ctx.settings.muteSounds));

    setSLockPriceOnSale(Boolean(ctx.settings.lockPriceOnSale));
    setSShowCostOnSale(Boolean(ctx.settings.showCostOnSale));
    setSPreventBelowCost(Boolean(ctx.settings.preventBelowCost));
    setSShowDateOnSale(Boolean(ctx.settings.showDateOnSale));
    setSShowInvoiceNoOnSale(ctx.settings.showInvoiceNoOnSale ?? true);
    setSAutoFillPaidAmount(ctx.settings.autoFillPaidAmount ?? true);
    setSShowProfitBeforeSave(ctx.settings.showProfitBeforeSave ?? true);
  }, [ctx.settings]);

  const handleSaveAll = async () => {
    if (!canEditSettings) {
      ctx.notify('لا تملك صلاحية تعديل إعدادات المنشأة', 'err');
      return;
    }
    if (!sName.trim()) {
      setSaveError('اسم المتجر / المنشأة مطلوب.');
      ctx.notify('يرجى إدخال اسم المتجر أولاً', 'warn');
      return;
    }
    const cleanEmail = sEmail.trim();
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setSaveError('صيغة البريد الإلكتروني غير صحيحة.');
      ctx.notify('يرجى إدخال بريد إلكتروني صحيح', 'warn');
      return;
    }
    const cleanExpiryMonths = Math.round(Number(sExpiryAlertMonths));
    if (!Number.isFinite(cleanExpiryMonths) || cleanExpiryMonths < 1 || cleanExpiryMonths > 36) {
      setSaveError('عدد شهور تنبيه الانتهاء يجب أن يكون بين 1 و 36 شهراً.');
      ctx.notify('عدد شهور تنبيه الانتهاء يجب أن يكون بين 1 و 36', 'warn');
      return;
    }
    const cleanMinAlertQty = Number(sMinStockAlertQty);
    if (!Number.isFinite(cleanMinAlertQty) || cleanMinAlertQty < 0) {
      setSaveError('حد تنبيه نقص المخزون يجب أن يكون صفراً أو أكبر.');
      ctx.notify('حد تنبيه نقص المخزون لا يمكن أن يكون سالباً', 'warn');
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      const payload: Partial<TenantSettings> = {
        name: sName.trim(),
        commercialName: sCommercialName.trim() || sName.trim(),
        activityDescription: sActivityDesc.trim(),
        country: sCountry,
        address: sAddress.trim(),
        phone: sPhone.trim(),
        email: cleanEmail,
        crNo: sCrNo.trim(),
        bankName: sBankName.trim(),
        bankAccountName: sBankAccountName.trim(),
        bankAccountNo: sBankAccountNo.trim(),
        bankIban: sBankIban.trim().toUpperCase(),
        logoDataUrl: sLogoDataUrl,
        logoSize: sLogoSize,
        stampDataUrl: sStampDataUrl,
        warnLowStock: sWarnLowStock,
        allowNegativeStock: sAllowNegStock,
        allowDuplicateLines: sAllowDuplicateLines,
        allowAdvanceCredit: sAllowAdvanceCredit,
        hidePriceOnSale: sHidePriceOnSale,
        expiryAlertMonths: cleanExpiryMonths,
        minStockAlertQty: cleanMinAlertQty,
        muteSounds: sMuteSounds,
        lockPriceOnSale: sLockPriceOnSale,
        showCostOnSale: sShowCostOnSale,
        preventBelowCost: sPreventBelowCost,
        showDateOnSale: sShowDateOnSale,
        showInvoiceNoOnSale: sShowInvoiceNoOnSale,
        autoFillPaidAmount: sAutoFillPaidAmount,
        showProfitBeforeSave: sShowProfitBeforeSave,
      };

      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });

      await ctx.refreshAll();
      ctx.notify('تم حفظ وتطبيق كافة إعدادات المنشأة والمبيعات بنجاح', 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر حفظ الإعدادات';
      setSaveError(msg);
      ctx.notify(msg, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleRunMaintenance = async () => {
    setMaintenanceBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: string; stats: MaintenanceStats }>('/api/settings/maintenance', {
        method: 'POST',
      });
      setMaintenanceStats(res.stats);
      ctx.notify(res.message || 'تمت معالجة البيانات ومطابقة القيود والمخزون بنجاح', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر إجراء معالجة البيانات', 'err');
    } finally {
      setMaintenanceBusy(false);
    }
  };

  const handleImageUpload = (file: File, onDone: (dataUrl: string) => void) => {
    if (!file.type.startsWith('image/')) {
      ctx.notify('يرجى اختيار ملف صورة صالح (PNG / JPEG / WebP).', 'err');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => {
      ctx.notify('تعذر قراءة ملف الصورة المختار.', 'err');
    };
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => {
        ctx.notify('ملف الصورة تالف أو غير مدعوم.', 'err');
      };
      img.onload = () => {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const c2d = canvas.getContext('2d');
        if (c2d) {
          c2d.drawImage(img, 0, 0, canvas.width, canvas.height);
          onDone(canvas.toDataURL('image/png'));
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-3 pb-20">
      {/* Top Header */}
      <ScreenHeader
        code="ORV-110"
        lang={ctx.lang}
        title={ctx.lang === 'ar' ? 'الإعدادات' : 'Settings'}
        subtitle="بيانات المتجر، الحساب البنكي، الشعار، وقواعد المبيعات والمخزون"
      />

      {saveError && (
        <div className="p-3 rounded-[var(--r-tile)] border border-[var(--expense)]/40 bg-[var(--expense-soft)] text-xs text-[var(--expense)] font-semibold flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{saveError}</span>
        </div>
      )}

      {/* Clean 2-Tab Bar: عام & المبيعات */}
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-[var(--r-control)] bg-[var(--surface-2)] border border-[var(--bd)]">
        <button
          type="button"
          onClick={() => setActiveTab('all')}
          className={`min-h-[46px] px-3 rounded-[var(--r-sm)] text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'all'
              ? 'orvex-pri-grad shadow-[var(--shadow-sm)]'
              : 'text-[var(--mu)] active:text-[var(--tx)]'
          }`}
        >
          عام
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('sales')}
          className={`min-h-[46px] px-3 rounded-[var(--r-sm)] text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'sales'
              ? 'orvex-pri-grad shadow-[var(--shadow-sm)]'
              : 'text-[var(--mu)] active:text-[var(--tx)]'
          }`}
        >
          المبيعات
        </button>
      </div>

      {/* ==================== TAB 1: عام ==================== */}
      {activeTab === 'all' && (
        <div className="space-y-3">
          {/* Horizontal 2-Column Settings Sections Grid */}
          <div className="grid grid-cols-2 gap-2" data-testid="settings-sections-grid">
            {(
              [
                { id: 'identity' as const, label: 'بيانات المتجر', sub: sName || 'الهوية والعنوان', Icon: Building2 },
                { id: 'bank' as const, label: 'الحساب البنكي', sub: sBankName || 'للفواتير وPDF', Icon: Banknote },
                { id: 'branding' as const, label: 'الشعار والختم', sub: sLogoDataUrl || sStampDataUrl ? 'مرفوع' : 'طباعة رسمية', Icon: ImageIcon },
                { id: 'inventory' as const, label: 'قواعد المخزون', sub: `تنبيه عند ${sMinStockAlertQty}`, Icon: Sliders },
                { id: 'maintenance' as const, label: 'التفضيلات والصيانة', sub: 'الأصوات والمطابقة', Icon: ShieldCheck },
              ]
            ).map((sec, idx, arr) => {
              const SecIcon = sec.Icon;
              const active = (openSection || 'identity') === sec.id;
              const isOddLast = arr.length % 2 === 1 && idx === arr.length - 1;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setOpenSection(sec.id)}
                  className={`min-h-[58px] px-3 py-2.5 rounded-[14px] border text-start flex items-center gap-2 cursor-pointer transition-all active:scale-[0.98] min-w-0 ${
                    isOddLast ? 'col-span-2' : ''
                  } ${
                    active
                      ? 'border-[var(--brand)] bg-[var(--primary-soft)]/70 shadow-[var(--shadow-sm)]'
                      : 'border-[var(--bd)] bg-[var(--card)] hover:border-[var(--brand)]/40'
                  }`}
                >
                  <span
                    className={`w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 ${
                      active ? 'orvex-pri-grad text-white' : 'bg-[var(--surface-2)] text-[var(--brand)]'
                    }`}
                  >
                    <SecIcon className="w-[18px] h-[18px]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] font-extrabold text-[var(--text)] leading-tight truncate">{sec.label}</span>
                    <span className="block text-[11.5px] font-medium text-[var(--text-muted)] leading-tight truncate mt-0.5">{sec.sub}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="space-y-3">
          {/* Identity Card (Tax/Currency/Decimal live in ORV-112, Theme/Lang/PIN live in ORV-120, Team lives in ORV-080) */}
          {(openSection === 'identity' || openSection === null) && (
          <div className={`${cardCls} overflow-hidden`}>
            <div className="px-4 py-3 flex items-center gap-2.5">
              <Building2 className="w-5 h-5 text-[var(--brand)] shrink-0" />
              <div className="min-w-0">
                <div className="text-[15px] font-extrabold text-[var(--text)]">بيانات المتجر والهوية</div>
                <div className="text-[12.5px] font-medium text-[var(--text-muted)] truncate">{sName || 'تظهر على الفواتير'}</div>
              </div>
            </div>

            {(openSection === 'identity' || openSection === null) && (
            <div className="px-4 pb-4 pt-3 border-t border-[var(--border)]">
            <div className="space-y-2.5">
              <label className="block space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">الدولة</span>
                <select
                  disabled={!canEditSettings}
                  value={sCountry}
                  onChange={(e) => setSCountry(e.target.value)}
                  className={inputCls}
                >
                  {ARAB_COUNTRIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.nameAr} ({c.currency})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">اسم المتجر</span>
                <input
                  disabled={!canEditSettings}
                  type="text"
                  value={sName}
                  onChange={(e) => {
                    setSName(e.target.value);
                    if (!sCommercialName) setSCommercialName(e.target.value);
                  }}
                  placeholder="اسم المتجر / الشركة"
                  className={inputCls}
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">العنوان</span>
                <input
                  disabled={!canEditSettings}
                  type="text"
                  value={sAddress}
                  onChange={(e) => setSAddress(e.target.value)}
                  placeholder="المدينة، الحي، الشارع"
                  className={inputCls}
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">رقم الهاتف</span>
                <input
                  disabled={!canEditSettings}
                  type="text"
                  dir="ltr"
                  value={sPhone}
                  onChange={(e) => setSPhone(e.target.value)}
                  placeholder="05XXXXXXXX"
                  className={inputCls}
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">رقم السجل التجاري</span>
                <input
                  disabled={!canEditSettings}
                  type="text"
                  dir="ltr"
                  value={sCrNo}
                  onChange={(e) => setSCrNo(e.target.value)}
                  placeholder="1010XXXXXX"
                  className={inputCls}
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">البريد الإلكتروني الرسمي للمنشأة</span>
                <input
                  disabled={!canEditSettings}
                  type="email"
                  dir="ltr"
                  value={sEmail}
                  onChange={(e) => setSEmail(e.target.value)}
                  placeholder="info@company.com"
                  className={inputCls}
                />
              </label>
            </div>
            </div>
            )}
          </div>
          )}

          {/* Bank Account Details for Invoices */}
          {openSection === 'bank' && (
          <div className={`${cardCls} overflow-hidden`}>
            <div className="px-4 py-3 flex items-center gap-2.5">
              <Banknote className="w-5 h-5 text-[var(--brand)] shrink-0" />
              <div className="min-w-0">
                <div className="text-[15px] font-extrabold text-[var(--text)]">بيانات الحساب البنكي للفواتير</div>
                <div className="text-[12.5px] font-medium text-[var(--text-muted)] truncate">{sBankName ? `${sBankName}${sBankIban ? ` · ${sBankIban.slice(0, 10)}...` : ''}` : 'تظهر تلقائياً على الفاتورة وPDF وواتساب'}</div>
              </div>
            </div>

            {openSection === 'bank' && (
            <div className="px-4 pb-4 pt-3 border-t border-[var(--border)]">
            <div className="space-y-2.5">
              <label className="block space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">اسم البنك</span>
                <input
                  disabled={!canEditSettings}
                  type="text"
                  value={sBankName}
                  onChange={(e) => setSBankName(e.target.value)}
                  placeholder="مثال: مصرف الراجحي"
                  className={inputCls}
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">اسم صاحب الحساب / المستفيد</span>
                <input
                  disabled={!canEditSettings}
                  type="text"
                  value={sBankAccountName}
                  onChange={(e) => setSBankAccountName(e.target.value)}
                  placeholder="اسم المؤسسة أو المالك"
                  className={inputCls}
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">رقم الحساب البنكي</span>
                <input
                  disabled={!canEditSettings}
                  type="text"
                  dir="ltr"
                  value={sBankAccountNo}
                  onChange={(e) => setSBankAccountNo(e.target.value)}
                  placeholder="0000 0000 0000 0000"
                  className={`${inputCls} font-mono-num`}
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">رقم الآيبان (IBAN)</span>
                <input
                  disabled={!canEditSettings}
                  type="text"
                  dir="ltr"
                  value={sBankIban}
                  onChange={(e) => setSBankIban(e.target.value.toUpperCase())}
                  placeholder="SA00 0000 0000 0000 0000 0000"
                  className={`${inputCls} font-mono-num`}
                />
              </label>
            </div>
            </div>
            )}
          </div>
          )}

          {/* Logo & Official Stamp Card */}
          {openSection === 'branding' && (
          <div className={`${cardCls} overflow-hidden`}>
            <div className="px-4 py-3 flex items-center gap-2.5">
              <ImageIcon className="w-5 h-5 text-[var(--brand)] shrink-0" />
              <div className="min-w-0">
                <div className="text-[15px] font-extrabold text-[var(--text)]">الشعار والختم والتوقيع الرسمي</div>
                <div className="text-[12.5px] font-medium text-[var(--text-muted)] truncate">
                  {sLogoDataUrl || sStampDataUrl ? `${sLogoDataUrl ? 'الشعار مرفوع' : 'بدون شعار'} · ${sStampDataUrl ? 'الختم مرفوع' : 'بدون ختم'}` : 'طباعة مباشرة على الفواتير'}
                </div>
              </div>
            </div>

            {openSection === 'branding' && (
            <div className="px-4 pb-4 pt-3 border-t border-[var(--border)] space-y-3.5">

            {/* Logo Row */}
            <div className="flex items-center justify-between gap-3 p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)]">
              <div className="flex items-center gap-2.5 min-w-0">
                <OrvexLogo size={44} logoDataUrl={sLogoDataUrl} />
                <div className="min-w-0">
                  <div className="text-[14px] font-bold text-[var(--text)]">صورة الشعار</div>
                  <div className="text-[12.5px] font-medium text-[var(--text-muted)] truncate">{sLogoDataUrl ? 'شعار معتمد' : 'لم يتم تحديد شعار'}</div>
                </div>
              </div>
              {canEditSettings && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <label className={`${btnSecondary} min-h-[48px] px-3 text-xs cursor-pointer`}>
                    <Upload className="w-3.5 h-3.5 text-[var(--brand)]" />
                    <span>تغيير</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleImageUpload(file, setSLogoDataUrl);
                      }}
                    />
                  </label>
                  {sLogoDataUrl && (
                    <button
                      type="button"
                      aria-label="حذف الشعار"
                      onClick={() => setSLogoDataUrl('')}
                      className="min-w-[48px] min-h-[48px] inline-flex items-center justify-center rounded-[var(--r-xs)] border border-[var(--border)] text-[var(--expense)] active:bg-[var(--surface)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Logo Size Selection */}
            <div className="grid grid-cols-2 gap-2 text-xs items-center">
              <span className="text-[var(--text-muted)]">حجم الشعار في الفاتورة</span>
              <select
                disabled={!canEditSettings}
                value={sLogoSize}
                onChange={(e) => setSLogoSize(e.target.value as typeof sLogoSize)}
                className={inputCls}
              >
                <option value="original">الحجم الاصلي</option>
                <option value="small">صغير (32px)</option>
                <option value="medium">متوسط (48px)</option>
                <option value="large">كبير (64px)</option>
              </select>
            </div>

            {/* Stamp / Signature Row */}
            <div className="flex items-center justify-between gap-3 p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-11 h-11 rounded-[var(--r-sm)] border border-[var(--paper-border)] bg-[var(--paper-bg)] flex items-center justify-center overflow-hidden shrink-0">
                  {sStampDataUrl ? (
                    <img src={sStampDataUrl} alt="الختم الرسمي" className="w-full h-full object-contain" />
                  ) : (
                    <ShieldCheck className="w-6 h-6 text-[var(--paper-muted)]" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-[14px] font-bold text-[var(--text)]">صورة الختم او التوقيع</div>
                  <div className="text-[12.5px] font-medium text-[var(--text-muted)] truncate">{sStampDataUrl ? 'ختم رسمي مرفوع' : 'يظهر أسفل الفواتير'}</div>
                </div>
              </div>
              {canEditSettings && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <label className={`${btnSecondary} min-h-[44px] px-3 text-[13px] cursor-pointer`}>
                    <Upload className="w-3.5 h-3.5 text-[var(--brand)]" />
                    <span>تغيير</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleImageUpload(file, setSStampDataUrl);
                      }}
                    />
                  </label>
                  {sStampDataUrl && (
                    <button
                      type="button"
                      aria-label="حذف الختم"
                      onClick={() => setSStampDataUrl('')}
                      className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-[var(--r-xs)] border border-[var(--border)] text-[var(--expense)] active:bg-[var(--surface)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
            </div>
            )}
          </div>
          )}

          {/* General Operational & Layout Rules Card */}
          {openSection === 'inventory' && (
          <div className={`${cardCls} overflow-hidden`}>
            <div className="px-4 py-3 flex items-center gap-2.5">
              <Sliders className="w-5 h-5 text-[var(--brand)] shrink-0" />
              <div className="min-w-0">
                <div className="text-[15px] font-extrabold text-[var(--text)]">قواعد المخزون وعرض المنتجات</div>
                <div className="text-[12.5px] font-medium text-[var(--text-muted)] truncate">
                  تنبيه نفاد عند {sMinStockAlertQty} · {sAllowAdvanceCredit ? 'الآجل مسموح' : 'نقدي فقط'}
                </div>
              </div>
            </div>

            {openSection === 'inventory' && (
            <div className="border-t border-[var(--border)]">
            <div className="divide-y divide-[var(--border)] text-[14px] font-semibold">
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span>التحذير حال نقص المخزون</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sWarnLowStock}
                  onChange={setSWarnLowStock}
                  ariaLabel="التحذير حال نقص المخزون"
                />
              </div>

              <div className="px-4 py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <span>السماح بالبيع مع رصيد مخزني سالب</span>
                  <ToggleSwitch
                    disabled={!canEditSettings}
                    checked={sAllowNegStock}
                    onChange={setSAllowNegStock}
                    ariaLabel="السماح بالبيع مع رصيد مخزني سالب"
                  />
                </div>
                {ctx.settings.blockOutOfStock !== undefined &&
                  ctx.settings.blockOutOfStock === Boolean(ctx.settings.allowNegativeStock) && (
                    <div className="text-[11.5px] font-medium text-[var(--wa)]">
                      ملاحظة: هناك تعارض محفوظ مسبقاً مع القيمة القديمة (blockOutOfStock)، والنظام يعتمد حالياً على (allowNegativeStock) دون تغيير تلقائي حتى تحفظ التعديل.
                    </div>
                  )}
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span>السماح بتكرار المنتج اثناء البيع</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sAllowDuplicateLines}
                  onChange={setSAllowDuplicateLines}
                  ariaLabel="السماح بتكرار المنتج اثناء البيع"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span>السماح بالبيع بالآجل</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sAllowAdvanceCredit}
                  onChange={setSAllowAdvanceCredit}
                  ariaLabel="السماح بالبيع بالآجل"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div>عدم السماح بعرض السعر</div>
                  <div className="text-[11px] font-normal text-[var(--text-muted)]">إخفاء عرض فقط في الواجهة وليس صلاحية أمنية على الخادم</div>
                </div>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sHidePriceOnSale}
                  onChange={setSHidePriceOnSale}
                  ariaLabel="عدم السماح بعرض السعر"
                />
              </div>

              <div className="flex items-center justify-between gap-2 px-4 py-3">
                <span className="text-[var(--text)]">العملات وأسعار الصرف</span>
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-113')}
                  className={`${btnSecondary} min-h-[40px] px-3 text-[13px] shrink-0`}
                >
                  إدارة العملات
                </button>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-[var(--border)] space-y-2.5 text-[13.5px]">
              <label className="flex items-center justify-between gap-3">
                <span className="font-semibold text-[var(--text-muted)]">التنبيه قبل الانتهاء بـ</span>
                <div className="relative w-36 shrink-0">
                  <input
                    disabled={!canEditSettings}
                    type="number"
                    min={1}
                    max={36}
                    dir="ltr"
                    value={sExpiryAlertMonths}
                    onChange={(e) => setSExpiryAlertMonths(Math.max(1, Number(e.target.value || 1)))}
                    className={`${inputCls} pe-14 font-mono-num`}
                    placeholder="اكتب عدد الشهور"
                  />
                  <span className="absolute end-3 top-1/2 -translate-y-1/2 text-[12.5px] font-semibold text-[var(--text-muted)] pointer-events-none">شهور</span>
                </div>
              </label>

              <label className="flex items-center justify-between gap-3">
                <span className="font-semibold text-[var(--text-muted)]">التنبيه عند وصول المنتج الى</span>
                <div className="relative w-36 shrink-0">
                  <input
                    disabled={!canEditSettings}
                    type="number"
                    min={0}
                    dir="ltr"
                    value={sMinStockAlertQty}
                    onChange={(e) => setSMinStockAlertQty(Math.max(0, Number(e.target.value || 0)))}
                    className={`${inputCls} pe-14 font-mono-num`}
                    placeholder="اكتب العدد"
                  />
                  <span className="absolute end-3 top-1/2 -translate-y-1/2 text-[12.5px] font-semibold text-[var(--text-muted)] pointer-events-none">وحدة</span>
                </div>
              </label>
            </div>
            </div>
            )}
          </div>
          )}

          {/* Preferences & Maintenance Card (PIN Lock / Biometric / Theme live in ORV-120) */}
          {openSection === 'maintenance' && (
          <div className={`${cardCls} overflow-hidden`}>
            <div className="px-4 py-3 flex items-center gap-2.5">
              <ShieldCheck className="w-5 h-5 text-[var(--brand)] shrink-0" />
              <div className="min-w-0">
                <div className="text-[15px] font-extrabold text-[var(--text)]">التفضيلات ومعالجة البيانات</div>
                <div className="text-[12.5px] font-medium text-[var(--text-muted)] truncate">
                  {sMuteSounds ? 'الأصوات مكتومة' : 'الأصوات مفعّلة'} · مطابقة القيود والمخزون
                </div>
              </div>
            </div>

            {openSection === 'maintenance' && (
            <div className="border-t border-[var(--border)]">
            <div className="divide-y divide-[var(--border)] text-[14px] font-semibold">
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span>اغلاق الاصوات (كتم التنبيهات الصوتية)</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sMuteSounds}
                  onChange={setSMuteSounds}
                  ariaLabel="اغلاق الاصوات"
                />
              </div>
            </div>

            {/* Data Maintenance Action */}
            <div className="p-4 border-t border-[var(--border)] bg-[var(--surface-2)]/40 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[14.5px] font-bold text-[var(--text)]">معالجة البيانات والمطابقة المحاسبية</div>
                  <div className="text-[12.5px] font-medium text-[var(--text-muted)]">
                    إعادة احتساب حركة المخزون وفحص توازن ميزان المراجعة وكشف أي انحراف
                  </div>
                </div>
                {canEditSettings && (
                  <button
                    type="button"
                    disabled={maintenanceBusy}
                    onClick={handleRunMaintenance}
                    className={`${btnPrimary} min-h-[44px] px-3.5 text-[13.5px] shrink-0 disabled:opacity-50`}
                  >
                    <RefreshCw className={`w-4 h-4 ${maintenanceBusy ? 'animate-spin' : ''}`} />
                    <span>{maintenanceBusy ? 'جاري الفحص...' : 'معالجة'}</span>
                  </button>
                )}
              </div>

              {maintenanceStats && (
                <div className="pt-2.5 border-t border-[var(--border)] text-[13px] space-y-1.5 text-[var(--text)]">
                  <div className="flex justify-between">
                    <span className="font-medium text-[var(--text-muted)]">الأصناف وحركات المخزون المفحوصة:</span>
                    <span className="font-bold tabular-nums">{maintenanceStats.itemCount} صنف · {maintenanceStats.moveCount} حركة</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-medium text-[var(--text-muted)]">القيود والمستندات المحاسبية:</span>
                    <span className="font-bold tabular-nums">{maintenanceStats.journalCount} قيد · {maintenanceStats.docCount} مستند</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-medium text-[var(--text-muted)]">حالة توازن ميزان المراجعة:</span>
                    <span className={`font-bold inline-flex items-center gap-1 ${maintenanceStats.trialBalanceBalanced ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                      {maintenanceStats.trialBalanceBalanced ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>متوازن ومطابق</span>
                        </>
                      ) : (
                        `غير متوازن (فرق ${maintenanceStats.trialBalanceDiff})`
                      )}
                    </span>
                  </div>
                </div>
              )}
            </div>
            </div>
            )}
          </div>
          )}
          </div>

          {/* Bottom Save Button */}
          {canEditSettings && (
            <div className="pt-2 pb-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveAll}
                className={`${btnPrimary} w-full min-h-[48px] text-[15px] shadow-[var(--shadow-md)]`}
              >
                <CheckCircle2 className="w-5 h-5" />
                <span>{saving ? 'جاري الحفظ...' : 'حفظ التعديلات'}</span>
              </button>
            </div>
          )}

          <div className="pt-2">
            <ModuleInternalNav
              ctx={ctx}
              moduleId="settings"
              activeScreen="ORV-110"
              mode="hub"
              headingAr="الأقسام والإعدادات المتقدمة"
              headingEn="Advanced Settings Sections"
            />
          </div>
        </div>
      )}

      {/* ==================== TAB 2: المبيعات ==================== */}
      {activeTab === 'sales' && (
        <div className="space-y-4">
          {/* Group 1: التسعير والربحية */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[15px] font-extrabold text-[var(--text)]">
                <ShoppingCart className="w-4 h-4 text-[var(--brand)]" />
                <span>التسعير والربحية</span>
              </span>
              <span className="text-[12.5px] font-medium text-[var(--text-muted)]">ضوابط الأسعار والتكلفة</span>
            </div>

            <div className={`${listGroupCls} text-[14px] font-semibold`}>
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[var(--text)]">عدم السماح بعرض السعر</div>
                  <div className="text-[11px] font-normal text-[var(--text-muted)]">إخفاء عرض فقط في الواجهة وليس صلاحية أمنية على الخادم</div>
                </div>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sHidePriceOnSale}
                  onChange={setSHidePriceOnSale}
                  ariaLabel="عدم السماح بعرض السعر"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">عدم السماح بتعديل السعر في المبيعات</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sLockPriceOnSale}
                  onChange={setSLockPriceOnSale}
                  ariaLabel="عدم السماح بتعديل السعر في المبيعات"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">اظهار سعر التكلفه في شاشه البيع</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sShowCostOnSale}
                  onChange={setSShowCostOnSale}
                  ariaLabel="اظهار سعر التكلفه في شاشه البيع"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">عدم السماح بالبيع باقل من التكلفه</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sPreventBelowCost}
                  onChange={setSPreventBelowCost}
                  ariaLabel="عدم السماح بالبيع باقل من التكلفه"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">عرض ربح الفاتورة قبل الحفظ</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sShowProfitBeforeSave}
                  onChange={setSShowProfitBeforeSave}
                  ariaLabel="عرض ربح الفاتورة قبل الحفظ"
                />
              </div>
            </div>
          </div>

          {/* Group 2: الفوترة والتحصيل السريع */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[15px] font-extrabold text-[var(--text)]">
                <Banknote className="w-4 h-4 text-[var(--brand)]" />
                <span>الفوترة والتحصيل السريع</span>
              </span>
              <span className="text-[12.5px] font-medium text-[var(--text-muted)]">عرض الحقول والدفع</span>
            </div>

            <div className={`${listGroupCls} text-[14px] font-semibold`}>
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">اظهار التاريخ في شاشة البيع</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sShowDateOnSale}
                  onChange={setSShowDateOnSale}
                  ariaLabel="اظهار التاريخ في شاشة البيع"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">اظهار رقم الفاتورة في شاشة البيع</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sShowInvoiceNoOnSale}
                  onChange={setSShowInvoiceNoOnSale}
                  ariaLabel="اظهار رقم الفاتورة في شاشة البيع"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">اظهار المبلغ المدفوع اليا في شاشه البيع-الشراء</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sAutoFillPaidAmount}
                  onChange={setSAutoFillPaidAmount}
                  ariaLabel="اظهار المبلغ المدفوع اليا في شاشه البيع-الشراء"
                />
              </div>

              <div className="flex items-center justify-between gap-2 px-4 py-3">
                <span className="text-[var(--text)]">العملات وأسعار الصرف</span>
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-113')}
                  className={`${btnSecondary} min-h-[40px] px-3 text-[13px] shrink-0`}
                >
                  إدارة العملات
                </button>
              </div>
            </div>
          </div>

          {/* Bottom Save Button */}
          {canEditSettings && (
            <div className="pt-2 pb-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveAll}
                className={`${btnPrimary} w-full min-h-[48px] text-[15px] shadow-[var(--shadow-md)]`}
              >
                <CheckCircle2 className="w-5 h-5" />
                <span>{saving ? 'جاري الحفظ...' : 'حفظ التعديلات'}</span>
              </button>
            </div>
          )}
        </div>
      )}

    </div>
  );
}
