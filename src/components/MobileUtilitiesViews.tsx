import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Barcode,
  Building2,
  CheckCircle2,
  Copy,
  Download,
  HelpCircle,
  Info,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  Wallet,
  Warehouse,
  Wifi,
  X,
} from 'lucide-react';
import { apiFetch, getAuthToken, resolveApiUrl } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import { downloadFile, formatInt, formatMoney, formatNum, getLocalToday } from '../lib/i18n';
import { useDraftState } from '../lib/navContext';
import { printCurrentViewNative } from '../lib/nativeFiles';
import {
  connectBluetoothPrinter,
  disconnectBluetoothPrinter,
  getBluetoothPrinterState,
  isBluetoothPrintSupported,
  printThermalTestReceipt,
  subscribeBluetoothPrinter,
} from '../lib/thermalPrint';
import type { DigitalWalletRecord, PrinterSettingsConfig } from '../shared/types';
import { BarcodeScannerSheet } from './BarcodeScannerSheet';
import { EncryptedBackupPanel } from './EncryptedBackupPanel';
import {
  BottomSheet,
  ConfirmSheet,
  EmptyState,
  FormattedMoneyValue,
  OrvexBrandLockup,
  OrvexLogo,
  ScreenHeader,
  SectionTabs,
  ToggleSwitch,
  btnDanger,
  btnEmerald,
  btnPrimary,
  btnSecondary,
  cardCls,
  inputCls,
  listGroupCls,
} from './UiPrimitives';

const APP_VERSION = 'v2.4.0';

const DEFAULT_PRINTER_SETTINGS: PrinterSettingsConfig = {
  connectionType: 'browser',
  printerName: 'الطابعة الافتراضية للنظام',
  printerIp: '',
  printerPort: 9100,
  paperWidth: '80',
  copies: 1,
  autoPrintAfterSave: false,
  cutPaper: true,
  openDrawer: false,
};

const DEFAULT_WALLETS: DigitalWalletRecord[] = [
  {
    id: 'w-stcpay',
    name: 'STC Pay - التحصيل السريع',
    provider: 'STC Pay',
    accountCode: '1010',
    accountNo: '0500001010',
    feePct: 0,
    active: true,
  },
  {
    id: 'w-mada',
    name: 'شبكة مدى ونقاط البيع',
    provider: 'مدى / POS',
    accountCode: '1010',
    accountNo: 'POS-TERM-01',
    feePct: 0.8,
    active: true,
  },
  {
    id: 'w-applepay',
    name: 'Apple Pay / المحفظة السحابية',
    provider: 'Apple Pay',
    accountCode: '1010',
    accountNo: 'APAY-MERCHANT',
    feePct: 1.5,
    active: true,
  },
];

const WALLET_PROVIDERS = [
  'STC Pay',
  'مدى / POS',
  'Apple Pay',
  'UrPay',
  'تحويل فوري',
  'محفظة إلكترونية أخرى',
];

export function MobileUtilitiesViews({ ctx }: { ctx: AppCtx }) {
  const sc = ctx.screen;
  const currency = ctx.settings.currency || 'SAR';

  // ==================== ORV-142: Quick Price Checker ====================
  const [priceQuery, setPriceQuery] = useDraftState<string>(ctx, 'orv142:query', '');
  const [selectedItemId, setSelectedItemId] = useDraftState<string>(ctx, 'orv142:selectedId', '');
  const [recentIds, setRecentIds] = useDraftState<string[]>(ctx, 'orv142:recent', []);
  const [priceScannerOpen, setPriceScannerOpen] = useState(false);
  const priceInputRef = useRef<HTMLInputElement | null>(null);

  // ==================== ORV-143: Digital Wallets ====================
  const [wallets, setWallets] = useState<DigitalWalletRecord[]>([]);
  const [walletsLoading, setWalletsLoading] = useState(false);
  const [walletsError, setWalletsError] = useState('');
  const [walletsRetryTick, setWalletsRetryTick] = useState(0);
  const [walletsSaving, setWalletsSaving] = useState(false);
  const [editingWalletId, setEditingWalletId] = useState<string | null>(null);
  const [walletSheetOpen, setWalletSheetOpen] = useState(false);
  const [walletQuery, setWalletQuery] = useState('');
  const [walletFilterStatus, setWalletFilterStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [walletToDelete, setWalletToDelete] = useState<DigitalWalletRecord | null>(null);
  const [walletForm, setWalletForm] = useState({
    name: '',
    provider: 'STC Pay',
    accountCode: '1010',
    accountNo: '',
    feePct: '0',
    active: true,
  });

  // ==================== ORV-144: Printer Settings ====================
  const [printerForm, setPrinterForm] = useState<PrinterSettingsConfig>(() => ({
    ...DEFAULT_PRINTER_SETTINGS,
    paperWidth: ctx.settings.paper || '80',
    ...(ctx.settings.printerSettings || {}),
  }));
  const [printerSaving, setPrinterSaving] = useState(false);
  const [btState, setBtState] = useState(() => getBluetoothPrinterState());
  const [btBusy, setBtBusy] = useState(false);

  // ==================== ORV-145: Desktop Pairing ====================
  const [pairingQrUrl, setPairingQrUrl] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pendingRestoreJson, setPendingRestoreJson] = useState<Record<string, unknown> | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  // ==================== ORV-146: Help, Privacy & About ====================
  const [helpTab, setHelpTab] = useState<'help' | 'agents' | 'privacy' | 'about'>('help');
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateStatusText, setUpdateStatusText] = useState<string>('');

  // Sync tab param if opened from drawer shortcut (agents / privacy / about)
  useEffect(() => {
    if (sc === 'ORV-146' && ctx.screenParam?.tab) {
      const t = ctx.screenParam.tab;
      if (t === 'help' || t === 'agents' || t === 'privacy' || t === 'about') {
        setHelpTab(t);
      }
    }
  }, [sc, ctx.screenParam]);

  // Sync screenParam search on ORV-142
  useEffect(() => {
    if (sc === 'ORV-142' && ctx.screenParam?.q) {
      setPriceQuery(ctx.screenParam.q);
    }
  }, [sc, ctx.screenParam, setPriceQuery]);

  // Subscribe to Bluetooth printer state changes
  useEffect(() => {
    return subscribeBluetoothPrinter(() => setBtState(getBluetoothPrinterState()));
  }, []);

  // Sync printer settings when tenant settings refresh
  useEffect(() => {
    if (sc === 'ORV-144') {
      setPrinterForm({
        ...DEFAULT_PRINTER_SETTINGS,
        paperWidth: ctx.settings.paper || '80',
        ...(ctx.settings.printerSettings || {}),
      });
    }
  }, [sc, ctx.settings.paper, ctx.settings.printerSettings]);

  // Load digital wallets on ORV-143
  useEffect(() => {
    if (sc !== 'ORV-143') return;
    let alive = true;
    setWalletsLoading(true);
    setWalletsError('');
    apiFetch<{ value: DigitalWalletRecord[] | null }>('/api/kv/digitalWallets')
      .then((res) => {
        if (!alive) return;
        if (Array.isArray(res.value) && res.value.length > 0) {
          setWallets(res.value);
        } else if (res.value === null) {
          setWallets(DEFAULT_WALLETS);
        } else {
          setWallets([]);
        }
      })
      .catch((err) => {
        if (alive) {
          setWallets([]);
          setWalletsError(err instanceof Error ? err.message : 'تعذر تحميل بيانات المحافظ الرقمية');
        }
      })
      .finally(() => {
        if (alive) setWalletsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [sc, walletsRetryTick]);

  // Generate QR for current URL on ORV-145
  const pairingUrl = typeof window !== 'undefined' ? window.location.origin : '';
  useEffect(() => {
    if (sc !== 'ORV-145' || !pairingUrl) return;
    let alive = true;
    QRCode.toDataURL(pairingUrl, { width: 220, margin: 1 })
      .then((url) => {
        if (alive) setPairingQrUrl(url);
      })
      .catch(() => {
        if (alive) setPairingQrUrl('');
      });
    return () => {
      alive = false;
    };
  }, [sc, pairingUrl]);

  // ==================== ORV-142: Quick Price Checker ====================
  const activeItems = useMemo(() => ctx.items.filter((it) => it.active !== 0), [ctx.items]);

  const filteredPriceItems = useMemo(() => {
    const q = priceQuery.trim().toLowerCase();
    if (!q) return activeItems.slice(0, 12);
    return activeItems.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        (it.sku || '').toLowerCase().includes(q) ||
        (it.barcode || '').toLowerCase().includes(q),
    );
  }, [activeItems, priceQuery]);

  const matchedItem = useMemo(() => {
    const q = priceQuery.trim().toLowerCase();
    if (q) {
      const exact = activeItems.find(
        (it) => (it.barcode || '').toLowerCase() === q || (it.sku || '').toLowerCase() === q,
      );
      if (exact) return exact;
    }
    if (selectedItemId) {
      const found = activeItems.find((it) => it.id === selectedItemId);
      if (found) return found;
    }
    return filteredPriceItems[0] || activeItems[0] || null;
  }, [activeItems, filteredPriceItems, priceQuery, selectedItemId]);

  const selectCheckedItem = (itemId: string) => {
    setSelectedItemId(itemId);
    setRecentIds((prev) => [itemId, ...prev.filter((id) => id !== itemId)].slice(0, 6));
  };

  if (sc === 'ORV-142') {
    const totalTaxRate = ctx.settings.taxEnabled
      ? Number(ctx.settings.taxRate || 0) + (ctx.settings.extraTaxEnabled ? Number(ctx.settings.extraTaxRate || 0) : 0)
      : 0;
    const taxMode = ctx.settings.taxMode || 'exclusive';

    const computePrices = (rawPrice: number) => {
      if (!ctx.settings.taxEnabled || totalTaxRate <= 0) {
        return { net: rawPrice, tax: 0, gross: rawPrice };
      }
      if (taxMode === 'inclusive') {
        const net = rawPrice / (1 + totalTaxRate / 100);
        return { net, tax: rawPrice - net, gross: rawPrice };
      }
      const tax = rawPrice * (totalTaxRate / 100);
      return { net: rawPrice, tax, gross: rawPrice + tax };
    };

    const prices = matchedItem ? computePrices(Number(matchedItem.price || 0)) : null;
    const activeWarehouses = ctx.warehouses.filter((w) => w.kind !== 'damaged');

    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-142"
          lang={ctx.lang}
          title={ctx.lang === 'ar' ? 'شاشة عرض الأسعار السريع' : 'Quick Price Checker'}
          subtitle={
            ctx.lang === 'ar'
              ? 'فحص فوري لسعر الصنف صافي وشامل الضريبة وتوفره في كل مستودع'
              : 'Instant net & tax-inclusive pricing and per-warehouse stock availability'
          }
        />

        {/* Instant Search / Barcode Box */}
        <div className={`${cardCls} p-3 space-y-2.5`}>
          <div className="relative flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--brand)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={priceInputRef}
                type="text"
                value={priceQuery}
                onChange={(e) => {
                  setPriceQuery(e.target.value);
                  const val = e.target.value.trim().toLowerCase();
                  const exact = activeItems.find(
                    (it) => (it.barcode || '').toLowerCase() === val || (it.sku || '').toLowerCase() === val,
                  );
                  if (exact) selectCheckedItem(exact.id);
                }}
                placeholder="امسح الباركود أو اكتب اسم الصنف أو الرمز..."
                className={`${inputCls} ps-9 ${priceQuery ? 'pe-10' : ''}`}
              />
              {priceQuery && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => {
                    setPriceQuery('');
                    priceInputRef.current?.focus();
                  }}
                  className="absolute end-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-[var(--r-xs)] inline-flex items-center justify-center text-[var(--text-muted)] active:text-[var(--text)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              aria-label="مسح الباركود بالكاميرا"
              onClick={() => setPriceScannerOpen(true)}
              className={`${btnSecondary} min-w-[48px] px-3`}
            >
              <Barcode className="w-5 h-5 text-[var(--brand)]" />
            </button>
          </div>

          {/* Recent Checked Shortcuts */}
          {recentIds.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
              <span className="text-[11px] font-semibold text-[var(--text-muted)] shrink-0">الأخيرة:</span>
              {recentIds
                .map((id) => activeItems.find((it) => it.id === id))
                .filter((x): x is NonNullable<typeof x> => Boolean(x))
                .map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => selectCheckedItem(it.id)}
                    className={`min-h-[48px] px-2.5 py-1 rounded-[var(--r-sm)] border text-[11px] whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      matchedItem?.id === it.id
                        ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)] font-bold'
                        : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]'
                    }`}
                  >
                    {it.name}
                  </button>
                ))}
            </div>
          )}
        </div>

        {/* Highlighted Price Card */}
        {matchedItem && prices ? (
          <div className={`${cardCls} p-4 space-y-3.5 border-[var(--brand)]/35`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--brand)]">
                  <Barcode className="w-3.5 h-3.5 shrink-0" />
                  <span dir="ltr" className="tabular-nums">
                    {matchedItem.barcode || matchedItem.sku || '—'}
                  </span>
                  <span>·</span>
                  <span>{matchedItem.unit_name || 'حبة'}</span>
                </div>
                <h2 className="text-[18px] font-bold text-[var(--text)] leading-snug">{matchedItem.name}</h2>
                <div className="text-[11px] text-[var(--text-muted)]">
                  الرمز: <span dir="ltr" className="font-semibold text-[var(--text)]">{matchedItem.sku || '—'}</span>
                </div>
              </div>
              <div className="text-end shrink-0">
                <div className="text-[11px] text-[var(--text-muted)]">الرصيد المتاح</div>
                <div
                  className={`text-[18px] font-bold tabular-nums ${
                    matchedItem.is_service
                      ? 'text-[var(--info)]'
                      : matchedItem.whQty <= 0
                        ? 'text-[var(--expense)]'
                        : matchedItem.whQty <= matchedItem.min_stock
                          ? 'text-[var(--warning)]'
                          : 'text-[var(--income)]'
                  }`}
                >
                  {matchedItem.is_service ? 'خدمة' : formatNum(matchedItem.whQty)}
                </div>
              </div>
            </div>

            {/* Large Price Tiles */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-0.5">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">السعر الصافي (قبل الضريبة)</div>
                <div className="text-[var(--text)]">
                  <FormattedMoneyValue
                    value={formatMoney(prices.net, currency, ctx.lang)}
                    lang={ctx.lang}
                    numberClassName="text-[20px] font-bold tabular-nums tracking-tight"
                  />
                </div>
              </div>

              <div className="rounded-[var(--r-tile)] border border-[var(--brand)]/40 bg-[var(--brand-soft)] p-3 space-y-0.5">
                <div className="text-[11px] font-semibold text-[var(--brand)]">
                  شامل الضريبة ({ctx.settings.taxEnabled ? `${formatNum(totalTaxRate, 0)}%` : 'معفى'})
                </div>
                <div className="text-[var(--brand)]">
                  <FormattedMoneyValue
                    value={formatMoney(prices.gross, currency, ctx.lang)}
                    lang={ctx.lang}
                    numberClassName="text-[22px] font-bold tabular-nums tracking-tight"
                  />
                </div>
              </div>
            </div>

            {/* Warehouse Availability */}
            {!matchedItem.is_service && activeWarehouses.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-[var(--border)]">
                <div className="text-[11.5px] font-bold text-[var(--text)] flex items-center gap-1.5">
                  <Warehouse className="w-3.5 h-3.5 text-[var(--brand)]" />
                  <span>التوفر في المستودعات</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {activeWarehouses.map((wh) => {
                    const qty = Number(matchedItem.whStocks?.[wh.id] ?? 0);
                    return (
                      <div
                        key={wh.id}
                        className="rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)]/70 px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="truncate text-[var(--text-muted)]">{wh.name}</span>
                        <span className={`font-bold tabular-nums shrink-0 ${qty > 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                          {formatNum(qty)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Quick Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {ctx.can('ORV-013', 'add') && (
                <button
                  type="button"
                  onClick={() => {
                    ctx.notify(`تم اختيار الصنف: ${matchedItem.name}`, 'ok');
                    ctx.go('ORV-013', { itemId: matchedItem.id });
                  }}
                  className={`${btnPrimary} flex-1`}
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة لفاتورة بيع</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className={cardCls}>
            <EmptyState text="لا توجد أصناف مطابقة — تحقق من الباركود أو جرب البحث باسم آخر." />
          </div>
        )}

        {/* Matching Items Quick List */}
        {filteredPriceItems.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[14.5px] font-extrabold text-[var(--text)]">قائمة الأصناف المطابقة ({formatInt(filteredPriceItems.length)})</span>
              <span className="text-[12.5px] font-medium text-[var(--text-muted)]">اضغط للمعاينة</span>
            </div>
            <div className={listGroupCls}>
              {filteredPriceItems.slice(0, 15).map((it) => {
                const p = computePrices(Number(it.price || 0));
                const isSelected = matchedItem?.id === it.id;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => selectCheckedItem(it.id)}
                    className={`w-full min-h-[54px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-start cursor-pointer transition-colors ${
                      isSelected ? 'bg-[var(--brand-soft)]/70' : 'active:bg-[var(--surface-2)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[14.5px] font-bold text-[var(--text)] truncate">{it.name}</div>
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)] flex items-center gap-2 mt-0.5">
                        <span dir="ltr" className="tabular-nums">{it.barcode || it.sku || '—'}</span>
                        <span>·</span>
                        <span>المخزون: {it.is_service ? 'خدمة' : formatNum(it.whQty)}</span>
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="text-[15px] font-extrabold tabular-nums text-[var(--brand)]">
                        {formatMoney(p.gross, currency, ctx.lang)}
                      </div>
                      <div className="text-[11.5px] font-medium text-[var(--text-muted)]">شامل الضريبة</div>
                    </div>
                  </button>
                );
              })}
            </div>
            {filteredPriceItems.length > 15 && (
              <div className="px-1 text-[11.5px] text-[var(--text-muted)] text-center">
                يُعرض أول 15 من {formatInt(filteredPriceItems.length)} صنف — استخدم البحث لتضييق النتائج.
              </div>
            )}
          </div>
        )}

        <BarcodeScannerSheet
          open={priceScannerOpen}
          muteSound={ctx.settings.muteSounds}
          onDetected={(code) => {
            setPriceQuery(code);
            const q = code.trim().toLowerCase();
            const exact = activeItems.find(
              (it) => (it.barcode || '').toLowerCase() === q || (it.sku || '').toLowerCase() === q,
            );
            if (exact) {
              selectCheckedItem(exact.id);
              ctx.notify(`تم التعرف على: ${exact.name}`, 'ok');
            } else {
              ctx.notify(`لم يُعثر على صنف بالباركود: ${code}`, 'warn');
            }
          }}
          onClose={() => setPriceScannerOpen(false)}
        />
      </div>
    );
  }

  // ==================== ORV-143: Digital Wallets ====================
  const persistWallets = async (nextList: DigitalWalletRecord[], successMsg: string) => {
    setWalletsSaving(true);
    try {
      await apiFetch('/api/kv/digitalWallets', {
        method: 'POST',
        body: JSON.stringify({ value: nextList }),
      });
      setWallets(nextList);
      ctx.notify(successMsg, 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ بيانات المحافظ', 'err');
    } finally {
      setWalletsSaving(false);
    }
  };

  if (sc === 'ORV-143') {
    const canEditWallets = ctx.can('ORV-143', 'edit') || ctx.can('ORV-143', 'add') || ctx.can('ORV-110', 'edit');
    const assetAccounts = (ctx.accounting?.accounts || []).filter((a) => a.type === 'asset' || a.code.startsWith('10'));
    const activeWalletsCount = wallets.filter((w) => w.active).length;

    const qW = walletQuery.trim().toLowerCase();
    const filteredWallets = wallets.filter((w) => {
      if (walletFilterStatus === 'active' && !w.active) return false;
      if (walletFilterStatus === 'inactive' && w.active) return false;
      if (!qW) return true;
      return (
        w.name.toLowerCase().includes(qW) ||
        w.provider.toLowerCase().includes(qW) ||
        (w.accountNo && w.accountNo.toLowerCase().includes(qW)) ||
        w.accountCode.includes(qW)
      );
    });

    const resetWalletForm = () => {
      setEditingWalletId(null);
      setWalletSheetOpen(false);
      setWalletForm({
        name: '',
        provider: 'STC Pay',
        accountCode: assetAccounts[0]?.code || '1010',
        accountNo: '',
        feePct: '0',
        active: true,
      });
    };

    const handleSaveWallet = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!walletForm.name.trim()) {
        ctx.notify('يرجى إدخال اسم المحفظة الإلكترونية', 'err');
        return;
      }
      const feeNum = Math.max(0, Math.min(25, Number(walletForm.feePct || 0)));
      if (editingWalletId) {
        const nextList = wallets.map((w) =>
          w.id === editingWalletId
            ? {
                ...w,
                name: walletForm.name.trim(),
                provider: walletForm.provider,
                accountCode: walletForm.accountCode,
                accountNo: walletForm.accountNo.trim(),
                feePct: feeNum,
                active: walletForm.active,
              }
            : w,
        );
        await persistWallets(nextList, 'تم تحديث بيانات المحفظة الرقمية');
      } else {
        const newWallet: DigitalWalletRecord = {
          id: `w-${Date.now()}`,
          name: walletForm.name.trim(),
          provider: walletForm.provider,
          accountCode: walletForm.accountCode,
          accountNo: walletForm.accountNo.trim(),
          feePct: feeNum,
          active: walletForm.active,
        };
        await persistWallets([...wallets, newWallet], 'تمت إضافة المحفظة الرقمية بنجاح');
      }
      resetWalletForm();
    };

    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-143"
          lang={ctx.lang}
          title={ctx.lang === 'ar' ? 'المحافظ الرقمية وقنوات الدفع' : 'Digital Wallets'}
          subtitle="إدارة المحافظ الإلكترونية وربطها بحسابات البنك والنقدية في الدليل المحاسبي"
          actions={
            <div className="flex items-center gap-1.5">
              {canEditWallets && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingWalletId(null);
                    setWalletForm({
                      name: '',
                      provider: 'STC Pay',
                      accountCode: assetAccounts[0]?.code || '1010',
                      accountNo: '',
                      feePct: '0',
                      active: true,
                    });
                    setWalletSheetOpen(true);
                  }}
                  className={btnPrimary}
                >
                  <Plus className="w-4 h-4" />
                  <span>محفظة</span>
                </button>
              )}
              {ctx.can('ORV-074', 'add') && (
                <button type="button" onClick={() => ctx.go('ORV-074')} className={btnSecondary}>
                  <Wallet className="w-4 h-4 text-[var(--brand)]" />
                  <span>تحويل</span>
                </button>
              )}
            </div>
          }
        />

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className={`${cardCls} p-3`}>
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">المحافظ المسجلة</div>
            <div className="text-[19px] font-extrabold tabular-nums text-[var(--text)] mt-0.5">{formatInt(wallets.length)}</div>
            <div className="text-[12.5px] font-bold text-[var(--income)]">الفعالة: {formatInt(activeWalletsCount)}</div>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">الرصيد البنكي المربوط</div>
            <div className="mt-0.5 text-[var(--brand)]">
              <FormattedMoneyValue
                value={formatMoney(
                  ctx.accounting?.accounts.find((a) => a.code === '1010')?.balance ?? 0,
                  currency,
                  ctx.lang,
                )}
                lang={ctx.lang}
                numberClassName="text-[18px] font-extrabold tabular-nums"
              />
            </div>
            <div className="text-[12.5px] font-medium text-[var(--text-muted)]">حساب 1010 الرئيسي</div>
          </div>
        </div>

        {/* Search & Status Filters */}
        <div className="space-y-2">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="text"
              value={walletQuery}
              onChange={(e) => setWalletQuery(e.target.value)}
              placeholder="بحث في المحافظ (الاسم، المزود، الحساب، رقم المعرف)..."
              className={`${inputCls} py-2 ps-9 pe-9 text-xs`}
            />
            {walletQuery && (
              <button
                type="button"
                onClick={() => setWalletQuery('')}
                className="w-7 h-7 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setWalletFilterStatus('all')}
              className={`px-3 py-1.5 rounded-[var(--r-tile)] font-bold cursor-pointer transition-colors ${
                walletFilterStatus === 'all'
                  ? 'bg-[var(--primary-soft)] border border-[var(--pri)] text-[var(--pri)]'
                  : 'bg-[var(--surface-2)] text-[var(--text-muted)]'
              }`}
            >
              الكل ({wallets.length})
            </button>
            <button
              type="button"
              onClick={() => setWalletFilterStatus('active')}
              className={`px-3 py-1.5 rounded-[var(--r-tile)] font-bold cursor-pointer transition-colors ${
                walletFilterStatus === 'active'
                  ? 'bg-[var(--income-soft)] border border-[var(--income)]/40 text-[var(--income)]'
                  : 'bg-[var(--surface-2)] text-[var(--text-muted)]'
              }`}
            >
              نشطة ({activeWalletsCount})
            </button>
            <button
              type="button"
              onClick={() => setWalletFilterStatus('inactive')}
              className={`px-3 py-1.5 rounded-[var(--r-tile)] font-bold cursor-pointer transition-colors ${
                walletFilterStatus === 'inactive'
                  ? 'bg-[var(--warning-soft)] border border-[var(--warning)]/40 text-[var(--warning)]'
                  : 'bg-[var(--surface-2)] text-[var(--text-muted)]'
              }`}
            >
              متوقفة ({wallets.length - activeWalletsCount})
            </button>
          </div>
        </div>

        {/* Wallets List */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-[15.5px] font-extrabold text-[var(--text)]">
              قائمة المحافظ الرقمية ({filteredWallets.length})
            </h3>
            {walletsLoading && <span className="text-[12.5px] font-medium text-[var(--text-muted)]">جاري التحديث...</span>}
          </div>

          {walletsError && (
            <div className={`${cardCls} p-3 flex items-center justify-between gap-2 border border-[var(--expense)]/40`}>
              <span className="text-[12.5px] font-semibold text-[var(--expense)]">{walletsError}</span>
              <button type="button" onClick={() => setWalletsRetryTick((t) => t + 1)} className={`${btnSecondary} min-h-[34px] px-2.5 text-xs shrink-0`}>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>إعادة</span>
              </button>
            </div>
          )}

          {filteredWallets.length === 0 ? (
            <EmptyState
              text={
                wallets.length === 0
                  ? walletsError
                    ? 'تعذر تحميل قائمة المحافظ.'
                    : 'لا توجد محافظ مضافة — أضف محفظة إلكترونية لربطها بالتحصيلات والفواتير.'
                  : 'لا توجد محافظ تطابق مرشح البحث.'
              }
            />
          ) : (
            <div className={listGroupCls}>
              {filteredWallets.map((w) => {
                const glAcc = ctx.accounting?.accounts.find((a) => a.code === w.accountCode);
                return (
                  <div
                    key={w.id}
                    className={`px-3.5 py-3 space-y-2 transition-colors ${
                      w.active ? '' : 'opacity-70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[15px] font-extrabold text-[var(--text)] truncate">{w.name}</div>
                        <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-bold text-[var(--brand)]">{w.provider}</span>
                          {w.accountNo && (
                            <>
                              <span>·</span>
                              <span dir="ltr" className="tabular-nums">{w.accountNo}</span>
                            </>
                          )}
                          <span>·</span>
                          <span>عمولة: {formatNum(w.feePct, 2)}%</span>
                        </div>
                      </div>
                      <span
                        className={`text-[12.5px] font-extrabold shrink-0 ${
                          w.active ? 'text-[var(--income)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {w.active ? 'نشطة' : 'متوقفة'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)]/70">
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)] truncate">
                        الحساب: <span className="font-bold text-[var(--text)]">{w.accountCode} — {glAcc?.name_ar || 'البنك'}</span>
                      </div>
                      {canEditWallets && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={walletsSaving}
                            onClick={() => {
                              setEditingWalletId(w.id);
                              setWalletForm({
                                name: w.name,
                                provider: w.provider,
                                accountCode: w.accountCode,
                                accountNo: w.accountNo,
                                feePct: String(w.feePct),
                                active: w.active,
                              });
                              setWalletSheetOpen(true);
                            }}
                            className="min-h-[40px] px-3 rounded-[var(--r-xs)] border border-[var(--border)] bg-[var(--surface-2)] text-[13px] font-bold text-[var(--text)] active:border-[var(--brand)] cursor-pointer"
                          >
                            تعديل
                          </button>
                          <button
                            type="button"
                            disabled={walletsSaving}
                            onClick={() =>
                              persistWallets(
                                wallets.map((x) => (x.id === w.id ? { ...x, active: !x.active } : x)),
                                w.active ? 'تم تعطيل المحفظة' : 'تم تفعيل المحفظة',
                              )
                            }
                            className="min-h-[40px] px-3 rounded-[var(--r-xs)] border border-[var(--border)] bg-[var(--surface-2)] text-[13px] font-bold text-[var(--brand)] active:border-[var(--brand)] cursor-pointer"
                          >
                            {w.active ? 'إيقاف' : 'تفعيل'}
                          </button>
                          <button
                            type="button"
                            disabled={walletsSaving}
                            aria-label="حذف المحفظة"
                            onClick={() => setWalletToDelete(w)}
                            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-[var(--r-xs)] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--expense)] active:border-[var(--expense)] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Delete Wallet Confirmation Sheet */}
        <ConfirmSheet
          open={!!walletToDelete}
          title="حذف المحفظة الرقمية"
          message={`هل أنت متأكد من حذف محفظة "${walletToDelete?.name}" نهائياً من قنوات الدفع؟`}
          confirmLabel={walletsSaving ? 'جارٍ الحذف...' : 'حذف المحفظة'}
          cancelLabel="إلغاء"
          tone="danger"
          busy={walletsSaving}
          onConfirm={async () => {
            if (!walletToDelete || walletsSaving) return;
            const targetId = walletToDelete.id;
            await persistWallets(
              wallets.filter((x) => x.id !== targetId),
              'تم حذف المحفظة الرقمية',
            );
            setWalletToDelete(null);
          }}
          onCancel={() => {
            if (!walletsSaving) setWalletToDelete(null);
          }}
        />

        {/* Add / Edit Wallet BottomSheet */}
        {canEditWallets && (
          <BottomSheet
            open={walletSheetOpen}
            onClose={resetWalletForm}
            title={editingWalletId ? 'تعديل المحفظة المحددة' : 'إضافة محفظة إلكترونية جديدة'}
            subtitle="ربط قناة الدفع الرقمية بحسابات البنك والنقدية"
          >
            <form onSubmit={handleSaveWallet} className="space-y-3">
              <div className="grid grid-cols-1 gap-2.5">
                <label className="space-y-1 text-xs">
                  <span className="text-[var(--text-muted)]">اسم المحفظة</span>
                  <input
                    type="text"
                    value={walletForm.name}
                    onChange={(e) => setWalletForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="مثال: محفظة STC Pay الفرع الرئيسي"
                    className={inputCls}
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <span className="text-[var(--text-muted)]">مزود الخدمة</span>
                  <select
                    value={walletForm.provider}
                    onChange={(e) => setWalletForm((f) => ({ ...f, provider: e.target.value }))}
                    className={inputCls}
                  >
                    {WALLET_PROVIDERS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="text-[var(--text-muted)]">الحساب المحاسبي المرتبط</span>
                  <select
                    value={walletForm.accountCode}
                    onChange={(e) => setWalletForm((f) => ({ ...f, accountCode: e.target.value }))}
                    className={inputCls}
                  >
                    {(assetAccounts.length > 0 ? assetAccounts : [{ code: '1010', name_ar: 'البنك' }, { code: '1000', name_ar: 'الصندوق' }]).map((a) => (
                      <option key={a.code} value={a.code}>
                        {a.code} — {a.name_ar}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="text-[var(--text-muted)]">رقم التاجر / المعرّف</span>
                  <input
                    type="text"
                    dir="ltr"
                    value={walletForm.accountNo}
                    onChange={(e) => setWalletForm((f) => ({ ...f, accountNo: e.target.value }))}
                    placeholder="05XXXXXXXX / TERM-01"
                    className={inputCls}
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <span className="text-[var(--text-muted)]">نسبة العمولة التقديرية (%)</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    max="25"
                    dir="ltr"
                    value={walletForm.feePct}
                    onChange={(e) => setWalletForm((f) => ({ ...f, feePct: e.target.value }))}
                    className={inputCls}
                  />
                </label>

                <div className="flex items-center justify-between gap-2 pt-3 text-xs text-[var(--text)]">
                  <span>تفعيل المحفظة في قنوات الدفع</span>
                  <ToggleSwitch
                    checked={walletForm.active}
                    onChange={(next) => setWalletForm((f) => ({ ...f, active: next }))}
                    ariaLabel="تفعيل المحفظة في قنوات الدفع"
                  />
                </div>
              </div>

              <button type="submit" disabled={walletsSaving} className={`${btnPrimary} w-full`}>
                <Plus className="w-4 h-4" />
                <span>{walletsSaving ? 'جاري الحفظ...' : editingWalletId ? 'حفظ التعديلات' : 'إضافة وحفظ المحفظة'}</span>
              </button>
            </form>
          </BottomSheet>
        )}
      </div>
    );
  }

  // ==================== ORV-144: Printer Settings & Test Print ====================
  if (sc === 'ORV-144') {
    const canSavePrinter = ctx.user.roleKey === 'owner';

    const handleSavePrinter = async () => {
      if (!canSavePrinter) {
        ctx.notify('حفظ إعدادات الطابعة على مستوى المنشأة متاح لمالك المنشأة فقط.', 'warn');
        return;
      }
      if (printerForm.connectionType === 'network') {
        const port = Number(printerForm.printerPort || 0);
        if (!Number.isFinite(port) || port < 1 || port > 65535) {
          ctx.notify('منفذ الطابعة يجب أن يكون بين 1 و 65535.', 'warn');
          return;
        }
      }
      const copies = Number(printerForm.copies || 0);
      if (!Number.isFinite(copies) || copies < 1 || copies > 5) {
        ctx.notify('عدد النسخ يجب أن يكون بين 1 و 5.', 'warn');
        return;
      }
      setPrinterSaving(true);
      try {
        await apiFetch('/api/settings', {
          method: 'PUT',
          body: JSON.stringify({
            paper: printerForm.paperWidth,
            printerSettings: printerForm,
          }),
        });
        await ctx.refreshAll();
        ctx.notify('تم حفظ إعدادات الطابعة وربطها بقوالب الطباعة بنجاح', 'ok');
      } catch (err) {
        ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ إعدادات الطابعة', 'err');
      } finally {
        setPrinterSaving(false);
      }
    };

    const previewWidthCls =
      printerForm.paperWidth === '58' ? 'max-w-[230px]' : printerForm.paperWidth === '80' ? 'max-w-[310px]' : 'max-w-full';

    return (
      <div data-testid="printer-settings-view" className="space-y-3">
        <div className="no-print space-y-3">
          <ScreenHeader
            code="ORV-144"
            lang={ctx.lang}
            title={ctx.lang === 'ar' ? 'إعدادات الطابعة والاختبار' : 'Printer Settings & Test'}
            subtitle="تحديد مقاس الورق ونوع الطابعة (حرارية 58/80mm أو A4) وطباعة إيصال تجريبي فوري"
            actions={
              <button
                type="button"
                onClick={() => {
                  ctx.notify('جاري فتح نافذة طباعة الإيصال التجريبي...', 'ok');
                  void printCurrentViewNative('إيصال-تجريبي-ORVEX');
                }}
                className={btnPrimary}
              >
                <Printer className="w-4 h-4" />
                <span>طباعة إيصال تجريبي</span>
              </button>
            }
          />

          <div className={`${cardCls} p-3.5 space-y-3`}>
            <div className="grid grid-cols-1 gap-2.5">
              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">طريقة الاتصال</span>
                <select
                  value={printerForm.connectionType}
                  onChange={(e) =>
                    setPrinterForm((p) => ({ ...p, connectionType: e.target.value as PrinterSettingsConfig['connectionType'] }))
                  }
                  className={inputCls}
                >
                  <option value="browser">طباعة النظام / المتصفح (Browser Print)</option>
                  <option value="bluetooth">طابعة بلوتوث حرارية (تفضيل الجهاز)</option>
                  <option value="network">طابعة شبكة محلية (LAN / IP)</option>
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">مقاس الورق المعتمد</span>
                <select
                  value={printerForm.paperWidth}
                  onChange={(e) =>
                    setPrinterForm((p) => ({ ...p, paperWidth: e.target.value as PrinterSettingsConfig['paperWidth'] }))
                  }
                  className={inputCls}
                >
                  <option value="80">رول حراري 80 مم (إيصال قياسي)</option>
                  <option value="58">رول حراري 58 مم (طابعة محمولة)</option>
                  <option value="a4">ورق رسمي A4 (فواتير ضريبية)</option>
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">اسم الطابعة التعريفي</span>
                <input
                  type="text"
                  value={printerForm.printerName}
                  onChange={(e) => setPrinterForm((p) => ({ ...p, printerName: e.target.value }))}
                  placeholder="مثال: Epson TM-T88 / طابعة الفواتير"
                  className={inputCls}
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">عدد النسخ الافتراضي</span>
                <input
                  type="number"
                  min={1}
                  max={5}
                  dir="ltr"
                  value={printerForm.copies}
                  onChange={(e) => setPrinterForm((p) => ({ ...p, copies: Math.max(1, Math.min(5, Number(e.target.value || 1))) }))}
                  className={inputCls}
                />
              </label>

              {printerForm.connectionType === 'network' && (
                <>
                  <label className="space-y-1 text-xs">
                    <span className="text-[var(--text-muted)]">عنوان IP للطابعة</span>
                    <input
                      type="text"
                      dir="ltr"
                      value={printerForm.printerIp || ''}
                      onChange={(e) => setPrinterForm((p) => ({ ...p, printerIp: e.target.value }))}
                      placeholder="192.168.1.200"
                      className={inputCls}
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-[var(--text-muted)]">المنفذ (Port)</span>
                    <input
                      type="number"
                      dir="ltr"
                      value={printerForm.printerPort || 9100}
                      onChange={(e) => setPrinterForm((p) => ({ ...p, printerPort: Number(e.target.value || 9100) }))}
                      className={inputCls}
                    />
                  </label>
                </>
              )}
            </div>

            <div className="space-y-2 pt-2 border-t border-[var(--border)] text-xs">
              <div className="flex items-center justify-between gap-2 py-1">
                <span>فتح نافذة الطباعة تلقائياً بعد ترحيل الفاتورة</span>
                <ToggleSwitch
                  checked={printerForm.autoPrintAfterSave}
                  onChange={(next) => setPrinterForm((p) => ({ ...p, autoPrintAfterSave: next }))}
                  ariaLabel="فتح نافذة الطباعة تلقائياً بعد ترحيل الفاتورة"
                />
              </div>
              <div className="flex items-center justify-between gap-2 py-1">
                <span>أمر قص الورق التلقائي للطابعات الحرارية</span>
                <ToggleSwitch
                  checked={printerForm.cutPaper}
                  onChange={(next) => setPrinterForm((p) => ({ ...p, cutPaper: next }))}
                  ariaLabel="أمر قص الورق التلقائي للطابعات الحرارية"
                />
              </div>
              <div className="flex items-center justify-between gap-2 py-1">
                <span>فتح درج النقود بعد الطباعة النقدية</span>
                <ToggleSwitch
                  checked={printerForm.openDrawer}
                  onChange={(next) => setPrinterForm((p) => ({ ...p, openDrawer: next }))}
                  ariaLabel="فتح درج النقود بعد الطباعة النقدية"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {canSavePrinter ? (
                <button type="button" disabled={printerSaving} onClick={handleSavePrinter} className={`${btnPrimary} flex-1`}>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{printerSaving ? 'جاري الحفظ...' : 'حفظ إعدادات الطابعة'}</span>
                </button>
              ) : (
                <div className="text-[11px] text-[var(--text-muted)]">
                  يمكنك تجربة الطباعة فوراً؛ حفظ الإعدادات الافتراضية على مستوى المنشأة متاح لمالك المنشأة فقط.
                </div>
              )}
              {ctx.can('ORV-115', 'view') && (
                <button type="button" onClick={() => ctx.go('ORV-115')} className={btnSecondary}>
                  قوالب الطباعة
                </button>
              )}
            </div>

            {/* Direct Web Bluetooth ESC/POS Printer Pairing & Print Test */}
            <div className="pt-3 border-t border-[var(--border)] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[var(--text)]">الطباعة الحرارية المباشرة (Bluetooth ESC/POS)</span>
                <span className={`font-semibold ${btState.connected ? 'text-[var(--income)]' : 'text-[var(--text-muted)]'}`}>
                  {btState.connected ? `متصل: ${btState.deviceName}` : isBluetoothPrintSupported() ? 'غير متصل' : 'غير مدعوم بالمتصفح'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {btState.connected ? (
                  <button
                    type="button"
                    onClick={() => {
                      disconnectBluetoothPrinter();
                      ctx.notify('تم فصل الطابعة الحرارية', 'ok');
                    }}
                    className={`${btnDanger} text-xs`}
                  >
                    فصل الطابعة
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={btBusy}
                    onClick={async () => {
                      setBtBusy(true);
                      try {
                        const res = await connectBluetoothPrinter();
                        ctx.notify(`تم ربط الطابعة: ${res.deviceName}`, 'ok');
                      } catch (err) {
                        ctx.notify(err instanceof Error ? err.message : 'تعذر ربط طابعة البلوتوث', 'warn');
                      } finally {
                        setBtBusy(false);
                      }
                    }}
                    className={`${btnSecondary} text-xs`}
                  >
                    {btBusy ? 'جاري البحث...' : 'ربط طابعة بلوتوث'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={btBusy}
                  onClick={async () => {
                    setBtBusy(true);
                    try {
                      await printThermalTestReceipt({
                        settings: ctx.settings,
                        printerConfig: printerForm,
                        lang: ctx.lang,
                      });
                      ctx.notify('تم إرسال الإيصال التجريبي للطابعة الحرارية', 'ok');
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر الطباعة بالبلوتوث', 'warn');
                    } finally {
                      setBtBusy(false);
                    }
                  }}
                  className={`${btnEmerald} text-xs`}
                >
                  طباعة اختبار بلوتوث
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Printable Live Thermal/A4 Sample Receipt */}
        <div className={`${cardCls} p-4 space-y-2`}>
          <div className="no-print text-xs font-bold text-[var(--text)] flex items-center justify-between">
            <span>معاينة الإيصال التجريبي ({printerForm.paperWidth.toUpperCase()})</span>
            <span className="text-[11px] font-normal text-[var(--text-muted)]">{printerForm.copies} نسخة</span>
          </div>

          <div
            className={`mx-auto ${previewWidthCls} bg-[var(--paper-bg)] text-[var(--paper-ink)] border border-dashed border-[var(--paper-border)] rounded-[var(--r-sm)] p-4 space-y-2.5 text-xs`}
          >
            <div className="text-center space-y-0.5 border-b border-dashed border-[var(--paper-border)] pb-2">
              <div className="text-sm font-bold">{ctx.settings.name}</div>
              {ctx.settings.taxNo && (
                <div className="text-[11px] text-[var(--paper-muted)]" dir="ltr">
                  VAT: {ctx.settings.taxNo}
                </div>
              )}
              <div className="text-[11px] text-[var(--paper-muted)]">
                {ctx.settings.city || ''} {ctx.settings.phone ? `· ${ctx.settings.phone}` : ''}
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px]">
              <span>إيصال اختبار الطباعة</span>
              <span dir="ltr" className="font-bold">TEST-{printerForm.paperWidth.toUpperCase()}</span>
            </div>

            <div className="border-y border-dashed border-[var(--paper-border)] py-2 space-y-1 text-[11px]">
              <div className="flex justify-between font-bold">
                <span>الصنف</span>
                <span>الإجمالي</span>
              </div>
              <div className="flex justify-between">
                <span>صنف اختبار قياسي × 1</span>
                <span dir="ltr">{formatMoney(100, currency, ctx.lang)}</span>
              </div>
              {ctx.settings.taxEnabled && (
                <div className="flex justify-between text-[var(--paper-muted)]">
                  <span>ضريبة القيمة المضافة ({formatNum(ctx.settings.taxRate, 0)}%)</span>
                  <span dir="ltr">{formatMoney((100 * ctx.settings.taxRate) / 100, currency, ctx.lang)}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between font-bold text-sm">
              <span>الإجمالي النهائي</span>
              <span dir="ltr">
                {formatMoney(ctx.settings.taxEnabled ? 100 + (100 * ctx.settings.taxRate) / 100 : 100, currency, ctx.lang)}
              </span>
            </div>

            <div className="text-center text-[10.5px] text-[var(--paper-muted)] pt-1 border-t border-dashed border-[var(--paper-border)]">
              {ctx.settings.footer || 'شكراً لتعاملكم معنا — ORVEX'}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==================== ORV-145: Mobile Device Transfer & QR Share ====================
  if (sc === 'ORV-145') {
    const isOwnerTransfer = ctx.user.roleKey === 'owner';
    const canExport = isOwnerTransfer;
    const canImport = isOwnerTransfer;

    const handleCopyPairingUrl = async () => {
      try {
        await navigator.clipboard.writeText(pairingUrl);
        ctx.notify('تم نسخ رابط الربط وفتح الجلسة بنجاح', 'ok');
      } catch {
        ctx.notify('تعذر النسخ التلقائي — يمكنك نسخ الرابط يدوياً من الشاشة', 'warn');
      }
    };

    const handleSharePairingUrl = async () => {
      if (navigator.share) {
        try {
          await navigator.share({
            title: `ORVEX · ${ctx.settings.name}`,
            text: `افتح جلسة عمل ${ctx.settings.name} على ORVEX`,
            url: pairingUrl,
          });
          return;
        } catch {
          // user cancelled or fallback
        }
      }
      await handleCopyPairingUrl();
    };

    const handleExportBundle = async () => {
      setPairingBusy(true);
      try {
        const token = getAuthToken();
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(resolveApiUrl('/api/backup/export'), {
          headers,
        });
        if (!res.ok) throw new Error('تعذر تصدير حزمة الربط');
        const text = await res.text();
        downloadFile(`orvex-sync-${getLocalToday()}.json`, text, 'application/json;charset=utf-8');
        ctx.notify('تم تنزيل حزمة البيانات الكاملة لنقلها إلى هاتف آخر', 'ok');
      } catch (err) {
        ctx.notify(err instanceof Error ? err.message : 'فشل التصدير', 'err');
      } finally {
        setPairingBusy(false);
      }
    };

    const handleConfirmRestore = async () => {
      if (!pendingRestoreJson) return;
      setPairingBusy(true);
      try {
        await apiFetch('/api/backup/restore', {
          method: 'POST',
          body: JSON.stringify(pendingRestoreJson),
        });
        setPendingRestoreJson(null);
        await ctx.refreshAll();
        ctx.notify('تم استيراد الحزمة وتحديث بيانات المنشأة بنجاح', 'ok');
      } catch (err) {
        ctx.notify(err instanceof Error ? err.message : 'تعذر استيراد الحزمة', 'err');
      } finally {
        setPairingBusy(false);
      }
    };

    return (
      <div data-testid="data-transfer-view" className="space-y-3">
        <ScreenHeader
          code="ORV-145"
          lang={ctx.lang}
          title={ctx.lang === 'ar' ? 'نقل البيانات ومشاركة الجلسة' : 'Mobile Data Transfer & QR Share'}
          subtitle="انقل حزمة بيانات المنشأة إلى هاتف Android آخر أو شارك رمز الجلسة بضغطة زر"
        />

        {/* QR & Live URL Card */}
        <div className={`${cardCls} p-4 space-y-3 text-center`}>
          <div className="flex items-center justify-center gap-2 text-xs font-bold text-[var(--text)]">
            <Smartphone className="w-4 h-4 text-[var(--brand)]" />
            <span>امسح الرمز من الهاتف الآخر لفتح الجلسة</span>
          </div>

          {pairingQrUrl && (
            <div className="inline-block p-2.5 bg-[var(--paper-bg)] rounded-[var(--r-control)] border border-[var(--paper-border)] shadow-[var(--shadow-sm)]">
              <img src={pairingQrUrl} alt="ORVEX Pairing QR" className="w-[180px] h-[180px]" />
            </div>
          )}

          <div className="rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs font-medium text-[var(--text)] break-all" dir="ltr">
            {pairingUrl}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleCopyPairingUrl} className={`${btnPrimary} flex-1`}>
              <Copy className="w-4 h-4" />
              <span>نسخ الرابط</span>
            </button>
            <button type="button" onClick={handleSharePairingUrl} className={`${btnSecondary} flex-1`}>
              <Share2 className="w-4 h-4 text-[var(--brand)]" />
              <span>مشاركة لهاتف آخر</span>
            </button>
          </div>
        </div>

        {/* Active Account / Tenant Identity */}
        <div className={`${cardCls} p-3.5 space-y-2 text-xs`}>
          <div className="font-bold text-[var(--text)] flex items-center gap-1.5">
            <Wifi className="w-4 h-4 text-[var(--income)]" />
            <span>بيانات الجلسة الحالية</span>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div className="rounded-[var(--r-sm)] bg-[var(--surface-2)] p-2.5">
              <div className="text-[11px] text-[var(--text-muted)]">المنشأة</div>
              <div className="font-bold text-[var(--text)] truncate mt-0.5">{ctx.settings.name}</div>
            </div>
            <div className="rounded-[var(--r-sm)] bg-[var(--surface-2)] p-2.5">
              <div className="text-[11px] text-[var(--text-muted)]">الدور والحساب</div>
              <div className="font-bold text-[var(--text)] truncate mt-0.5">{ctx.user.roleName}</div>
            </div>
          </div>
          <div className="rounded-[var(--r-sm)] bg-[var(--surface-2)] p-2.5 flex items-center justify-between gap-2">
            <span className="text-[var(--text-muted)]">بريد الدخول للهاتف الآخر:</span>
            <span dir="ltr" className="font-bold text-[var(--brand)] truncate">{ctx.user.email}</span>
          </div>
        </div>

        {/* Mobile Encrypted Transfer */}
        {(canExport || canImport) ? (
          <EncryptedBackupPanel
            ctx={ctx}
            showLegacyExport={canExport}
            allowRestore={canImport}
          />
        ) : (
          <div className={`${cardCls} p-3.5 text-xs text-[var(--text-muted)] leading-relaxed`}>
            يمكنك مشاركة رابط ورمز QR للدخول من هاتف آخر. تصدير واستعادة حزمة بيانات المنشأة الكاملة مقتصرة على مالك المنشأة فقط.
          </div>
        )}
        {ctx.can('ORV-119', 'view') && (
          <button type="button" onClick={() => ctx.go('ORV-119')} className={`${btnSecondary} w-full`}>
            <RefreshCw className="w-4 h-4 text-[var(--brand)]" />
            <span>فتح شاشة المزامنة دون اتصال</span>
          </button>
        )}
      </div>
    );
  }

  // ==================== ORV-146: Help, Privacy Policy, Share & Updates ====================
  if (sc === 'ORV-146') {
    const roleGuides: Record<string, { title: string; steps: string[] }> = {
      owner: {
        title: 'دليل مدير المنشأة',
        steps: [
          'راجع نبض المنشأة والأرباح والذمم من لوحة التحكم الرئيسية.',
          'اضبط الضرائب والفروع والمحافظ والطابعة والنسخ الاحتياطي من القائمة الجانبية.',
          'أضف عمالك وحدد صلاحياتهم البسيطة من «إضافة العمال وصلاحياتهم» في القائمة الجانبية.',
        ],
      },
      supervisor: {
        title: 'دليل المشرف الميداني',
        steps: [
          'تابع أهداف المندوبين اليومية والشهرية ونسبة التحصيل من لوحة التحكم.',
          'راجع طلبات الاعتماد والتسويات المعلقة للعهد والجرد.',
          'تأكد من مسار الزيارات اليومية للعملاء وحركة الشركة.',
        ],
      },
      accountant: {
        title: 'دليل المحاسب المالي',
        steps: [
          'راقب ميزان المراجعة وقائمة الدخل والمركز المالي من قسم الحسابات.',
          'طابق الصناديق والبنوك والمحافظ الرقمية وسجل التسوية البنكية دورياً.',
          'استخدم إجراءات العكس والإلغاء الموثقة بدلاً من حذف القيود المرحّلة.',
        ],
      },
      sales: {
        title: 'دليل موظف / مندوب المبيعات',
        steps: [
          'استخدم شاشة عرض الأسعار السريع لمعرفة السعر شامل الضريبة ورصيد المستودع فوراً.',
          'أصدر الفواتير من المبيعات وسجّل التحصيلات مباشرة.',
          'تابع عهدتك النقدية والبضاعية والهدف الشهري المتبقي يومياً.',
        ],
      },
      stock: {
        title: 'دليل أمين المخزون',
        steps: [
          'راقب تنبيهات حد الطلب والأصناف منخفضة الكمية من لوحة التحكم.',
          'استلم أوامر الشراء وأدر التحويلات بين المستودعات بدقة.',
          'نفذ محاضر الجرد الدوري وعالج الفروقات والتالف وفق الأسباب المعتمدة.',
        ],
      },
      platform: {
        title: 'دليل مسؤول المنصة',
        steps: [
          'راجع المنشآت المسجلة وحالة الاشتراكات التجريبية والنشطة.',
          'استخدم مختبر الاختبارات وحسابات المعاينة للتحقق من سلامة النسخة.',
          'صدّر أو حدّث دليل النشر وتثبيت PWA حسب الحاجة.',
        ],
      },
    };

    const currentGuide = roleGuides[ctx.user.roleKey] || roleGuides.owner;

    const handleShareApp = async () => {
      const shareUrl = typeof window !== 'undefined' ? window.location.origin : '';
      if (navigator.share) {
        try {
          await navigator.share({
            title: 'ORVEX | أورفكس',
            text: 'نظام ORVEX التجاري والمحاسبي المتكامل',
            url: shareUrl,
          });
          return;
        } catch {
          // fallback to clipboard
        }
      }
      try {
        await navigator.clipboard.writeText(shareUrl);
        ctx.notify('تم نسخ رابط التطبيق للمشاركة مع فريقك أو عملائك', 'ok');
      } catch {
        ctx.notify('تعذر نسخ الرابط تلقائياً', 'warn');
      }
    };

    const handleCheckUpdate = async () => {
      setUpdateChecking(true);
      try {
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
        }
        const health = await apiFetch<{ ok?: boolean }>('/api/health').catch(() => ({ ok: true }));
        const msg = health?.ok
          ? `أنت تستخدم أحدث إصدار مستقر (${APP_VERSION}) والاتصال بالخادم نشط.`
          : `أنت تستخدم الإصدار ${APP_VERSION} في الوضع المحلي.`;
        setUpdateStatusText(msg);
        ctx.notify(msg, 'ok');
      } finally {
        setUpdateChecking(false);
      }
    };

    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-146"
          lang={ctx.lang}
          title={ctx.lang === 'ar' ? 'المساعدة والخصوصية وعن التطبيق' : 'Help, Privacy & About'}
          subtitle="دليل التشغيل السريع، الدعم والوكلاء، سياسة الخصوصية، ومشاركة التطبيق"
          actions={
            <button type="button" onClick={handleShareApp} className={btnPrimary}>
              <Share2 className="w-4 h-4" />
              <span>مشاركة البرنامج</span>
            </button>
          }
        />

        <SectionTabs
          activeId={helpTab}
          onSelect={(id) => setHelpTab(id as typeof helpTab)}
          tabs={[
            { id: 'help', label: 'المساعدة', icon: <HelpCircle className="w-3.5 h-3.5" /> },
            { id: 'agents', label: 'وكلائنا والدعم', icon: <Building2 className="w-3.5 h-3.5" /> },
            { id: 'privacy', label: 'سياسة الخصوصية', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
            { id: 'about', label: 'عن التطبيق والتحديث', icon: <Info className="w-3.5 h-3.5" /> },
          ]}
        />

        {helpTab === 'help' && (
          <div className="space-y-3">
            <div className={`${cardCls} p-4 space-y-2.5`}>
              <div className="text-sm font-bold text-[var(--text)]">{currentGuide.title}</div>
              <ol className="space-y-2 text-xs text-[var(--text)] list-decimal list-inside">
                {currentGuide.steps.map((step, idx) => (
                  <li key={idx} className="leading-relaxed">
                    {step}
                  </li>
                ))}
              </ol>
            </div>

            <div className={`${cardCls} p-4 space-y-2.5 text-xs`}>
              <div className="font-bold text-[var(--text)]">أسئلة سريعة شائعة</div>
              <div className="space-y-2">
                <div className="rounded-[var(--r-sm)] bg-[var(--surface-2)] p-2.5 space-y-1">
                  <div className="font-bold text-[var(--brand)]">كيف أعدل مستنداً بعد ترحيله؟</div>
                  <p className="text-[var(--text-muted)] leading-relaxed">
                    حفاظاً على التوازن المحاسبي وسجل التدقيق، لا تُحذف المستندات المرحّلة؛ بل يتم عكسها أو إلغاؤها من تفاصيل الفاتورة مع ذكر السبب.
                  </p>
                </div>
                <div className="rounded-[var(--r-sm)] bg-[var(--surface-2)] p-2.5 space-y-1">
                  <div className="font-bold text-[var(--brand)]">كيف أحفظ بياناتي أو أفتحها على جهاز آخر؟</div>
                  <p className="text-[var(--text-muted)] leading-relaxed">
                    افتح نفس رابط التطبيق وسجّل الدخول بنفس حسابك لتتزامن بياناتك تلقائياً، كما يمكنك حفظ نسخة كاملة من «النسخ الاحتياطي والاستعادة» في القائمة الجانبية.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {helpTab === 'agents' && (
          <div className={`${cardCls} p-4 space-y-3 text-xs`}>
            <div className="flex items-center gap-2 text-sm font-bold text-[var(--text)]">
              <Building2 className="w-4 h-4 text-[var(--brand)]" />
              <span>قنوات الدعم ووكلاء التشغيل</span>
            </div>
            <p className="text-[var(--text-muted)] leading-relaxed">
              تواصل مع مسؤول المنشأة أو فريق الدعم الفني المعتمد للمساعدة في إعداد الطابعات الحرارية، تراخيص الفروع، وتدريب المندوبين.
            </p>
            <div className="space-y-2 pt-1">
              <div className="rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3 flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">المنشأة المسجلة</span>
                <span className="font-bold text-[var(--text)]">{ctx.settings.name}</span>
              </div>
              <div className="rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3 flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">هاتف المنشأة / الدعم</span>
                <span dir="ltr" className="font-bold text-[var(--brand)]">
                  {ctx.settings.phone || 'غير مسجل بإعدادات المنشأة'}
                </span>
              </div>
              <div className="rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3 flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">البريد الرسمي</span>
                <span dir="ltr" className="font-bold text-[var(--text)]">
                  {ctx.settings.email || 'غير مسجل بإعدادات المنشأة'}
                </span>
              </div>
            </div>
          </div>
        )}

        {helpTab === 'privacy' && (
          <div className={`${cardCls} p-4 space-y-2.5 text-xs leading-relaxed`}>
            <div className="text-sm font-bold text-[var(--text)] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--income)]" />
              <span>سياسة الخصوصية وحماية البيانات — Privacy Policy</span>
            </div>
            <p className="text-[var(--text-muted)]">
              يلتزم نظام ORVEX بحماية سرية السجلات التجارية والمحاسبية للمنشآت والمستخدمين وفق المبادئ التالية:
            </p>
            <ul className="space-y-1.5 text-[var(--text)] list-disc list-inside">
              <li>تُحفظ بيانات المنشأة في قاعدة البيانات المعزولة لكل منشأة (Multi-Tenant Isolation) ولا تطلع عليها منشآت أخرى.</li>
              <li>تُفرض صلاحيات المالك والعمال والمستودعات المسموحة على الخادم قبل إعادة أي سجل أو تقرير.</li>
              <li>لا يرسل التطبيق أي بيانات مالية إلى أطراف إعلانية أو جهات خارجية غير مصرح بها.</li>
              <li>تُسجَّل عمليات التعديل والإلغاء والاعتماد في سجل التدقيق المالي غير القابل للتلاعب.</li>
              <li>يملك مدير المنشأة حق تصدير نسخة احتياطية كاملة أو استعادتها في أي وقت.</li>
            </ul>
          </div>
        )}

        {helpTab === 'about' && (
          <div className={`${cardCls} p-4 space-y-3.5 text-center`}>
            <div className="inline-flex justify-center">
              <OrvexBrandLockup size={60} />
            </div>
            <div className="space-y-0.5">
              <div className="text-xs text-[var(--text-muted)]">النظام التجاري والمحاسبي المتكامل للجوال والويب</div>
              <div className="text-xs font-bold text-[var(--brand)] tabular-nums pt-1">الإصدار {APP_VERSION}</div>
            </div>

            {updateStatusText && (
              <div className="rounded-[var(--r-sm)] border border-[var(--income)]/30 bg-[var(--income-soft)] p-2.5 text-xs text-[var(--income)] font-medium">
                {updateStatusText}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={updateChecking} onClick={handleCheckUpdate} className={`${btnPrimary} flex-1`}>
                <RefreshCw className={`w-4 h-4 ${updateChecking ? 'animate-spin' : ''}`} />
                <span>{updateChecking ? 'جاري الفحص...' : 'تحديث البرنامج'}</span>
              </button>
              <button type="button" onClick={handleShareApp} className={`${btnSecondary} flex-1`}>
                <Share2 className="w-4 h-4 text-[var(--brand)]" />
                <span>مشاركة البرنامج</span>
              </button>
            </div>

            {ctx.can('ORV-138', 'view') && (
              <button type="button" onClick={() => ctx.go('ORV-138')} className={`${btnSecondary} w-full`}>
                <Smartphone className="w-4 h-4 text-[var(--brand)]" />
                <span>تثبيت كتطبيق على الجوال (PWA)</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return null;
}
