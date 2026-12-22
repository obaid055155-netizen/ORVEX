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

  // Toggles for Tab 1 (All Settings)
  const [sWarnLowStock, setSWarnLowStock] = useState(ctx.settings.warnLowStock ?? true);
  const [sBlockOutOfStock, setSBlockOutOfStock] = useState(Boolean(ctx.settings.blockOutOfStock));
  const [sAllowDuplicateLines, setSAllowDuplicateLines] = useState(ctx.settings.allowDuplicateLines ?? true);
  const [sAllowAdvanceCredit, setSAllowAdvanceCredit] = useState(Boolean(ctx.settings.allowAdvanceCredit));
  const [sHidePriceOnSale, setSHidePriceOnSale] = useState(Boolean(ctx.settings.hidePriceOnSale));
  const [sItemImageThumbSize, setSItemImageThumbSize] = useState<32 | 48 | 64>(ctx.settings.itemImageThumbSize || 32);
  const [sProductGridColumns, setSProductGridColumns] = useState<2 | 3 | 4>(ctx.settings.productGridColumns || 3);
  const [sShowCurrencyConverter, setSShowCurrencyConverter] = useState(Boolean(ctx.settings.showCurrencyConverterOnPay));
  const [sExpiryAlertMonths, setSExpiryAlertMonths] = useState<number>(ctx.settings.expiryAlertMonths ?? 3);
  const [sMinStockAlertQty, setSMinStockAlertQty] = useState<number>(ctx.settings.minStockAlertQty ?? 5);
  const [sShowHelpMessages, setSShowHelpMessages] = useState(ctx.settings.showHelpMessages ?? true);
  const [sMuteSounds, setSMuteSounds] = useState(Boolean(ctx.settings.muteSounds));

  // Toggles for Tab 2 (Sales Settings)
  const [sLockPriceOnSale, setSLockPriceOnSale] = useState(Boolean(ctx.settings.lockPriceOnSale));
  const [sShowCostOnSale, setSShowCostOnSale] = useState(Boolean(ctx.settings.showCostOnSale));
  const [sPreventBelowCost, setSPreventBelowCost] = useState(Boolean(ctx.settings.preventBelowCost));
  const [sShowDateOnSale, setSShowDateOnSale] = useState(ctx.settings.showDateOnSale ?? true);
  const [sShowInvoiceNoOnSale, setSShowInvoiceNoOnSale] = useState(ctx.settings.showInvoiceNoOnSale ?? true);
  const [sAutoFillPaidAmount, setSAutoFillPaidAmount] = useState(ctx.settings.autoFillPaidAmount ?? true);
  const [sAllowCreditTopUp, setSAllowCreditTopUp] = useState(Boolean(ctx.settings.allowCreditTopUpFromInvoice));
  const [sShowStockInSearch, setSShowStockInSearch] = useState(ctx.settings.showStockInSearch ?? true);
  const [sOnlyInStockInSearch, setSOnlyInStockInSearch] = useState(Boolean(ctx.settings.onlyInStockInSearch));
  const [sFastSaleEnabled, setSFastSaleEnabled] = useState(Boolean(ctx.settings.fastSaleEnabled));
  const [sAdjustTotalAffectsQty, setSAdjustTotalAffectsQty] = useState(Boolean(ctx.settings.adjustTotalAffectsQty));
  const [sShowProfitBeforeSave, setSShowProfitBeforeSave] = useState(ctx.settings.showProfitBeforeSave ?? true);
  const [sOpenStockVouchers, setSOpenStockVouchers] = useState(Boolean(ctx.settings.openStockVouchers));
  const [sAutoUpdateSmallerBuy, setSAutoUpdateSmallerBuy] = useState(ctx.settings.autoUpdateSmallerUnitsBuy ?? true);
  const [sAutoUpdateSmallerSale, setSAutoUpdateSmallerSale] = useState(ctx.settings.autoUpdateSmallerUnitsSale ?? true);
  const [sShowItemImageOnSale, setSShowItemImageOnSale] = useState(Boolean(ctx.settings.showItemImageOnSale));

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
    setSBlockOutOfStock(Boolean(ctx.settings.blockOutOfStock));
    setSAllowDuplicateLines(ctx.settings.allowDuplicateLines ?? true);
    setSAllowAdvanceCredit(Boolean(ctx.settings.allowAdvanceCredit));
    setSHidePriceOnSale(Boolean(ctx.settings.hidePriceOnSale));
    setSItemImageThumbSize(ctx.settings.itemImageThumbSize || 32);
    setSProductGridColumns(ctx.settings.productGridColumns || 3);
    setSShowCurrencyConverter(Boolean(ctx.settings.showCurrencyConverterOnPay));
    setSExpiryAlertMonths(ctx.settings.expiryAlertMonths ?? 3);
    setSMinStockAlertQty(ctx.settings.minStockAlertQty ?? 5);
    setSShowHelpMessages(ctx.settings.showHelpMessages ?? true);
    setSMuteSounds(Boolean(ctx.settings.muteSounds));

    setSLockPriceOnSale(Boolean(ctx.settings.lockPriceOnSale));
    setSShowCostOnSale(Boolean(ctx.settings.showCostOnSale));
    setSPreventBelowCost(Boolean(ctx.settings.preventBelowCost));
    setSShowDateOnSale(ctx.settings.showDateOnSale ?? true);
    setSShowInvoiceNoOnSale(ctx.settings.showInvoiceNoOnSale ?? true);
    setSAutoFillPaidAmount(ctx.settings.autoFillPaidAmount ?? true);
    setSAllowCreditTopUp(Boolean(ctx.settings.allowCreditTopUpFromInvoice));
    setSShowStockInSearch(ctx.settings.showStockInSearch ?? true);
    setSOnlyInStockInSearch(Boolean(ctx.settings.onlyInStockInSearch));
    setSFastSaleEnabled(Boolean(ctx.settings.fastSaleEnabled));
    setSAdjustTotalAffectsQty(Boolean(ctx.settings.adjustTotalAffectsQty));
    setSShowProfitBeforeSave(ctx.settings.showProfitBeforeSave ?? true);
    setSOpenStockVouchers(Boolean(ctx.settings.openStockVouchers));
    setSAutoUpdateSmallerBuy(ctx.settings.autoUpdateSmallerUnitsBuy ?? true);
    setSAutoUpdateSmallerSale(ctx.settings.autoUpdateSmallerUnitsSale ?? true);
    setSShowItemImageOnSale(Boolean(ctx.settings.showItemImageOnSale));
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
        email: sEmail.trim(),
        crNo: sCrNo.trim(),
        bankName: sBankName.trim(),
        bankAccountName: sBankAccountName.trim(),
        bankAccountNo: sBankAccountNo.trim(),
        bankIban: sBankIban.trim().toUpperCase(),
        logoDataUrl: sLogoDataUrl,
        logoSize: sLogoSize,
        stampDataUrl: sStampDataUrl,
        warnLowStock: sWarnLowStock,
        blockOutOfStock: sBlockOutOfStock,
        allowNegativeStock: !sBlockOutOfStock,
        allowDuplicateLines: sAllowDuplicateLines,
        allowAdvanceCredit: sAllowAdvanceCredit,
        hidePriceOnSale: sHidePriceOnSale,
        itemImageThumbSize: sItemImageThumbSize,
        productGridColumns: sProductGridColumns,
        showCurrencyConverterOnPay: sShowCurrencyConverter,
        expiryAlertMonths: sExpiryAlertMonths,
        minStockAlertQty: sMinStockAlertQty,
        showHelpMessages: sShowHelpMessages,
        muteSounds: sMuteSounds,
        lockPriceOnSale: sLockPriceOnSale,
        showCostOnSale: sShowCostOnSale,
        preventBelowCost: sPreventBelowCost,
        showDateOnSale: sShowDateOnSale,
        showInvoiceNoOnSale: sShowInvoiceNoOnSale,
        autoFillPaidAmount: sAutoFillPaidAmount,
        allowCreditTopUpFromInvoice: sAllowCreditTopUp,
        showStockInSearch: sShowStockInSearch,
        onlyInStockInSearch: sOnlyInStockInSearch,
        fastSaleEnabled: sFastSaleEnabled,
        adjustTotalAffectsQty: sAdjustTotalAffectsQty,
        showProfitBeforeSave: sShowProfitBeforeSave,
        openStockVouchers: sOpenStockVouchers,
        autoUpdateSmallerUnitsBuy: sAutoUpdateSmallerBuy,
        autoUpdateSmallerUnitsSale: sAutoUpdateSmallerSale,
        showItemImageOnSale: sShowItemImageOnSale,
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

      {/* Clean 2-Tab Bar (ORVEX tokens) */}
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
          كل الإعدادات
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
          قواعد المبيعات
        </button>
      </div>

      {/* ==================== TAB 1: كل الإعدادات (Screenshots 1, 4, 2) ==================== */}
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

            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1 text-xs col-span-2">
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

              <label className="space-y-1 text-xs col-span-2">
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

              <label className="space-y-1 text-xs col-span-2">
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

              <label className="space-y-1 text-xs">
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

              <label className="space-y-1 text-xs">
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

              <label className="space-y-1 text-xs col-span-2">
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

            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1 text-xs">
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

              <label className="space-y-1 text-xs">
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

              <label className="space-y-1 text-xs col-span-2">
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

              <label className="space-y-1 text-xs col-span-2">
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
                  تنبيه نفاد عند {sMinStockAlertQty} · {sProductGridColumns} أعمدة · {sAllowAdvanceCredit ? 'الآجل مسموح' : 'نقدي فقط'}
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

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span>منع البيع في حال نفاذ المخزون</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sBlockOutOfStock}
                  onChange={setSBlockOutOfStock}
                  ariaLabel="منع البيع في حال نفاذ المخزون"
                />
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
                <span>عدم السماح بعرض السعر</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sHidePriceOnSale}
                  onChange={setSHidePriceOnSale}
                  ariaLabel="عدم السماح بعرض السعر"
                />
              </div>

              <div className="flex items-center justify-between gap-2 px-4 py-3">
                <div className="flex items-center gap-2.5 flex-1 min-w-0">
                  <ToggleSwitch
                    disabled={!canEditSettings}
                    checked={sShowCurrencyConverter}
                    onChange={setSShowCurrencyConverter}
                    ariaLabel="اظهار محول العملات اثناء الدفع"
                  />
                  <span>اظهار محول العملات اثناء الدفع</span>
                </div>
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-113')}
                  className={`${btnSecondary} min-h-[40px] px-3 text-[13px] shrink-0`}
                >
                  اضافه عمله
                </button>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-[var(--border)] space-y-3 text-[13.5px]">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="font-semibold text-[var(--text-muted)]">حجم صورة المنتج</span>
                  <select
                    disabled={!canEditSettings}
                    value={sItemImageThumbSize}
                    onChange={(e) => setSItemImageThumbSize(Number(e.target.value) as 32 | 48 | 64)}
                    className={inputCls}
                  >
                    <option value={32}>32 بكسل</option>
                    <option value={48}>48 بكسل</option>
                    <option value={64}>64 بكسل</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-semibold text-[var(--text-muted)]">أعمدة عرض المنتجات</span>
                  <select
                    disabled={!canEditSettings}
                    value={sProductGridColumns}
                    onChange={(e) => setSProductGridColumns(Number(e.target.value) as 2 | 3 | 4)}
                    className={inputCls}
                  >
                    <option value={2}>عمودان (2)</option>
                    <option value={3}>3 أعمدة</option>
                    <option value={4}>4 أعمدة</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="font-semibold text-[var(--text-muted)]">التنبيه قبل الانتهاء بـ</span>
                  <div className="relative">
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

                <label className="space-y-1">
                  <span className="font-semibold text-[var(--text-muted)]">التنبيه عند وصول المنتج الى</span>
                  <div className="relative">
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
                <span>اظهار رسائل المساعدة والإرشادات</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sShowHelpMessages}
                  onChange={setSShowHelpMessages}
                  ariaLabel="اظهار رسائل المساعدة والإرشادات"
                />
              </div>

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
                <button
                  type="button"
                  disabled={maintenanceBusy}
                  onClick={handleRunMaintenance}
                  className={`${btnPrimary} min-h-[44px] px-3.5 text-[13.5px] shrink-0`}
                >
                  <RefreshCw className={`w-4 h-4 ${maintenanceBusy ? 'animate-spin' : ''}`} />
                  <span>{maintenanceBusy ? 'جاري الفحص...' : 'معالجة'}</span>
                </button>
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
                <span className="text-[var(--text)]">عدم السماح بعرض السعر</span>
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

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">السماح بالاضافه للرصيد من شاشه المبيعات والمشتريات</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sAllowCreditTopUp}
                  onChange={setSAllowCreditTopUp}
                  ariaLabel="السماح بالاضافه للرصيد من شاشه المبيعات والمشتريات"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">السماح بالبيع السريع</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sFastSaleEnabled}
                  onChange={setSFastSaleEnabled}
                  ariaLabel="السماح بالبيع السريع"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">تعديل المبلغ الاجمالي يوثر على الكميه</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sAdjustTotalAffectsQty}
                  onChange={setSAdjustTotalAffectsQty}
                  ariaLabel="تعديل المبلغ الاجمالي يوثر على الكميه"
                />
              </div>

              <div className="flex items-center justify-between gap-2 px-4 py-3">
                <div className="flex items-center gap-2.5 flex-1 min-w-0">
                  <ToggleSwitch
                    disabled={!canEditSettings}
                    checked={sShowCurrencyConverter}
                    onChange={setSShowCurrencyConverter}
                    ariaLabel="اظهار محول العملات اثناء الدفع"
                  />
                  <span>اظهار محول العملات اثناء الدفع</span>
                </div>
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-113')}
                  className={`${btnSecondary} min-h-[40px] px-3 text-[13px] shrink-0`}
                >
                  اضافه عمله
                </button>
              </div>
            </div>
          </div>

          {/* Group 3: البحث والمخزون والوحدات */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[15px] font-extrabold text-[var(--text)]">
                <Package className="w-4 h-4 text-[var(--brand)]" />
                <span>البحث والمخزون والوحدات</span>
              </span>
              <span className="text-[12.5px] font-medium text-[var(--text-muted)]">عرض الأصناف والعبوات</span>
            </div>

            <div className={`${listGroupCls} text-[14px] font-semibold`}>
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">اظهار الكميه في قائمه البحث في المبيعات</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sShowStockInSearch}
                  onChange={setSShowStockInSearch}
                  ariaLabel="اظهار الكميه في قائمه البحث في المبيعات"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">اظهار المنتجات الباقي لها مخزون فقط</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sOnlyInStockInSearch}
                  onChange={setSOnlyInStockInSearch}
                  ariaLabel="اظهار المنتجات الباقي لها مخزون فقط"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">فتح إذن الصرف والاستلام المخزني</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sOpenStockVouchers}
                  onChange={setSOpenStockVouchers}
                  ariaLabel="فتح إذن الصرف والاستلام المخزني"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">اظهار صوره المنتج في شاشه البيع-الشراء</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sShowItemImageOnSale}
                  onChange={setSShowItemImageOnSale}
                  ariaLabel="اظهار صوره المنتج في شاشه البيع-الشراء"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">تغيير اسعار العبوات الأصغر اليا عند تغيير سعر الشراء للعبوة الاعلى</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sAutoUpdateSmallerBuy}
                  onChange={setSAutoUpdateSmallerBuy}
                  ariaLabel="تغيير اسعار العبوات الأصغر اليا عند تغيير سعر الشراء للعبوة الاعلى"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-[var(--text)]">تغيير اسعار العبوات الأصغر اليا عند تغيير سعرالبيع للعبوة الاعلى</span>
                <ToggleSwitch
                  disabled={!canEditSettings}
                  checked={sAutoUpdateSmallerSale}
                  onChange={setSAutoUpdateSmallerSale}
                  ariaLabel="تغيير اسعار العبوات الأصغر اليا عند تغيير سعرالبيع للعبوة الاعلى"
                />
              </div>

              <div className="grid grid-cols-1 gap-2.5 p-4 text-[13.5px]">
                <label className="space-y-1">
                  <span className="font-semibold text-[var(--text-muted)]">حجم صوره المنتج في قائمة العرض</span>
                  <select
                    disabled={!canEditSettings}
                    value={sItemImageThumbSize}
                    onChange={(e) => setSItemImageThumbSize(Number(e.target.value) as 32 | 48 | 64)}
                    className={inputCls}
                  >
                    <option value={32}>32 بكسل</option>
                    <option value={48}>48 بكسل</option>
                    <option value={64}>64 بكسل</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-semibold text-[var(--text-muted)]">عدد الاعمده في قائمه عرض المنتجات</span>
                  <select
                    disabled={!canEditSettings}
                    value={sProductGridColumns}
                    onChange={(e) => setSProductGridColumns(Number(e.target.value) as 2 | 3 | 4)}
                    className={inputCls}
                  >
                    <option value={2}>عمودان (2)</option>
                    <option value={3}>3 أعمدة</option>
                    <option value={4}>4 أعمدة</option>
                  </select>
                </label>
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
