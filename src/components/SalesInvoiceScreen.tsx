import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  FileText,
  Grid2x2,
  MapPin,
  Menu,
  MessageCircle,
  MessageSquareText,
  Minus,
  Plus,
  Printer,
  ScanBarcode,
  Search,
  Send,
  Share2,
  Tag,
  Trash2,
  User,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import type { AppCtx, DocRow, ItemRow } from '../lib/appTypes';
import { formatDateAr, formatMoney, formatNum, getLocalDateOffset, getLocalToday, tafqeetArabic } from '../lib/i18n';
import { useViewport } from '../lib/useViewport';
import { openDocShare } from '../lib/docShareBus';
import { printInvoiceHtml } from '../lib/exportPdfExcel';
import { buildInvoiceWhatsAppText } from '../lib/whatsapp';
import { BarcodeScannerSheet } from './BarcodeScannerSheet';
import { EntryScreenLayout } from './EntryScreenLayout';

export interface SalesDraftLine {
  itemId: string;
  name?: string;
  itemName?: string;
  barcode?: string;
  note?: string;
  qty: number;
  unitFactor: number;
  unitName: string;
  price: number;
  discount: number;
  discountType?: 'amount' | 'percent';
  discountInput?: number;
  priceTier?: 1 | 2 | 3;
  total?: number;
  condition: 'good' | 'damaged';
}

type CheckoutMethod = 'cash' | 'credit' | 'card' | 'cheque' | 'quote';

interface SalesInvoiceScreenProps {
  mode?: 'sale' | 'purchase';
  ctx: AppCtx;
  partyId: string;
  setPartyId: React.Dispatch<React.SetStateAction<string>>;
  repId: string;
  docDate: string;
  setDocDate?: React.Dispatch<React.SetStateAction<string>>;
  payMethod: 'cash' | 'credit' | 'bank' | 'partial';
  setPayMethod: React.Dispatch<React.SetStateAction<'cash' | 'credit' | 'bank' | 'partial'>>;
  paidAmount: number;
  setPaidAmount: React.Dispatch<React.SetStateAction<number>>;
  currency: string;
  exchangeRate: number;
  taxMode: 'exclusive' | 'inclusive';
  taxKind: 'standard' | 'zero' | 'exempt';
  memo: string;
  setMemo: React.Dispatch<React.SetStateAction<string>>;
  lines: SalesDraftLine[];
  setLines: React.Dispatch<React.SetStateAction<SalesDraftLine[]>>;
  editingDraftId: string | null;
  setEditingDraftId: React.Dispatch<React.SetStateAction<string | null>>;
  origDocId?: string;
  setOrigDocId?: React.Dispatch<React.SetStateAction<string>>;
  submitting: boolean;
  setSubmitting: React.Dispatch<React.SetStateAction<boolean>>;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function fmtCleanNum(n: number): string {
  return String(round2(n));
}

function safeParseLines(json?: string | null): SalesDraftLine[] {
  try {
    const parsed = JSON.parse(json || '[]');
    return Array.isArray(parsed) ? (parsed as SalesDraftLine[]) : [];
  } catch {
    return [];
  }
}

function resolveLineName(l: SalesDraftLine, items: ItemRow[]): string {
  const it = items.find((x) => x.id === l.itemId);
  return (l.name || l.itemName || it?.name || '').trim() || 'صنف';
}

function resolveLineBarcode(l: SalesDraftLine, items: ItemRow[]): string {
  const it = items.find((x) => x.id === l.itemId);
  return (l.barcode || it?.barcode || it?.sku || '').trim();
}

export function SalesInvoiceScreen({
  mode = 'sale',
  ctx,
  partyId,
  setPartyId,
  repId,
  docDate,
  setDocDate,
  payMethod,
  setPayMethod,
  setPaidAmount,
  currency,
  exchangeRate,
  taxMode,
  taxKind,
  memo,
  setMemo,
  lines,
  setLines,
  editingDraftId,
  setEditingDraftId,
  origDocId,
  setOrigDocId,
  submitting,
  setSubmitting,
}: SalesInvoiceScreenProps) {
  const { keyboardOpen } = useViewport();
  const isPurchase = mode === 'purchase';
  const showDateOnSale = !isPurchase && ctx.settings.showDateOnSale === true;
  const canEditDocDate = ctx.user.roleKey === 'owner' || ctx.can('ORV-013', 'edit');
  const showInvoiceNo = isPurchase || ctx.settings.showInvoiceNoOnSale !== false;
  const hidePrice = !isPurchase && Boolean(ctx.settings.hidePriceOnSale);
  const effectiveDocDate = !isPurchase && !showDateOnSale && !editingDraftId ? getLocalToday() : docDate;
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Search & quick-add controls
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [camOpen, setCamOpen] = useState(false);
  const [itemPickerOpen, setItemPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerCatId, setPickerCatId] = useState('all');

  // Quick quantity keypad
  const [qtyPadOpen, setQtyPadOpen] = useState(false);
  const [qtyPadValue, setQtyPadValue] = useState('1');
  const [pendingQty, setPendingQty] = useState<number>(1);
  const [qtyPadTarget, setQtyPadTarget] = useState<'next' | 'last'>('last');

  // Checkout ("حاسب") modal state — never auto-select cash or credit
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutMethod, setCheckoutMethod] = useState<CheckoutMethod | null>(null);
  const [checkoutError, setCheckoutError] = useState<string>('');
  const [invDiscountType, setInvDiscountType] = useState<'percent' | 'amount'>('percent');
  const [invDiscountInput, setInvDiscountInput] = useState<string>('0');
  const [paidInputStr, setPaidInputStr] = useState<string>('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [partyPickerOpen, setPartyPickerOpen] = useState(false);
  const [partyPickerSearch, setPartyPickerSearch] = useState('');
  const [locLoading, setLocLoading] = useState(false);

  // Item Edit modal state (Screenshot 7)
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editPrice, setEditPrice] = useState<string>('0');
  const [editTier, setEditTier] = useState<1 | 2 | 3>(1);
  const [editQty, setEditQty] = useState<string>('1');
  const [editUnitFactor, setEditUnitFactor] = useState<number>(1);
  const [editUnitName, setEditUnitName] = useState<string>('حبة');
  const [editDiscType, setEditDiscType] = useState<'amount' | 'percent'>('amount');
  const [editDiscInput, setEditDiscInput] = useState<string>('0');
  const [editNote, setEditNote] = useState<string>('');
  const [noteCamOpen, setNoteCamOpen] = useState(false);

  // Sales-only clean utilities: pending drafts sheet, quick price check, post-save modal
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [confirmDeleteDraft, setConfirmDeleteDraft] = useState<DocRow | null>(null);
  const [deletingDraftId, setDeletingDraftId] = useState<string | null>(null);
  const [priceCheckOpen, setPriceCheckOpen] = useState(false);
  const [priceCheckQuery, setPriceCheckQuery] = useState('');
  const [priceCheckCamOpen, setPriceCheckCamOpen] = useState(false);
  const warnedLowStockRef = useRef<Set<string>>(new Set());
  const [savedDoc, setSavedDoc] = useState<DocRow | null>(null);
  const [savedKindLabel, setSavedKindLabel] = useState<string>('فاتورة مبيعات');
  const sharingDoc = false;

  const pendingSalesDrafts = useMemo(
    () =>
      ctx.docs.filter((d) =>
        isPurchase
          ? d.kind === 'purchase' && d.status === 'draft'
          : ['sale', 'pos'].includes(d.kind) && d.status === 'draft',
      ),
    [ctx.docs, isPurchase],
  );

  const priceCheckMatches = useMemo(() => {
    const q = priceCheckQuery.trim().toLowerCase();
    const activeItems = ctx.items.filter((it) => it.active !== 0);
    if (!q) return activeItems.slice(0, 12);
    return activeItems
      .filter(
        (it) =>
          (it.name || '').toLowerCase().includes(q) ||
          (it.barcode || '').toLowerCase().includes(q) ||
          (it.sku || '').toLowerCase().includes(q),
      )
      .slice(0, 20);
  }, [ctx.items, priceCheckQuery]);

  const parties = useMemo(
    () => ctx.parties.filter((p) => p.type === (isPurchase ? 'supplier' : 'customer')),
    [ctx.parties, isPurchase],
  );
  const selectedParty = useMemo(() => parties.find((p) => p.id === partyId) || null, [parties, partyId]);
  const quickPickerParties = useMemo(() => {
    const q = partyPickerSearch.trim().toLowerCase();
    if (!q) return parties;
    return parties.filter(
      (p) =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.shop_name || '').toLowerCase().includes(q) ||
        (p.phone || '').includes(q),
    );
  }, [parties, partyPickerSearch]);

  // Sequential invoice number
  const invoiceNumberLabel = useMemo(() => {
    if (editingDraftId) {
      const existing = ctx.docs.find((d) => d.id === editingDraftId);
      if (existing?.code) return existing.code;
    }
    const targetDocs = ctx.docs.filter((d) => (isPurchase ? d.kind === 'purchase' : ['sale', 'pos'].includes(d.kind)));
    let maxNum = 0;
    for (const d of targetDocs) {
      const m = String(d.code || '').match(/(\d+)$/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    return String(maxNum > 0 ? maxNum + 1 : targetDocs.length + 1);
  }, [ctx.docs, editingDraftId, isPurchase]);

  // Effective tax rate
  const effectiveTaxRate = useMemo(() => {
    if (!ctx.settings.taxEnabled || taxKind !== 'standard') return 0;
    const base = Number(ctx.settings.taxRate || 0);
    const extra = ctx.settings.extraTaxEnabled ? Number(ctx.settings.extraTaxRate || 0) : 0;
    return base + extra;
  }, [ctx.settings.taxEnabled, ctx.settings.taxRate, ctx.settings.extraTaxEnabled, ctx.settings.extraTaxRate, taxKind]);

  // Line-level totals and invoice totals
  const rawSubTotal = useMemo(
    () => round2(lines.reduce((s, l) => s + Math.max(0, Number(l.qty || 0) * Number(l.price || 0) - Number(l.discount || 0)), 0)),
    [lines],
  );

  const totalQty = useMemo(() => round2(lines.reduce((s, l) => s + Number(l.qty || 0), 0)), [lines]);

  const rawTotal = useMemo(() => {
    if (effectiveTaxRate <= 0) return rawSubTotal;
    if (taxMode === 'inclusive') return rawSubTotal;
    return round2(rawSubTotal + (rawSubTotal * effectiveTaxRate) / 100);
  }, [rawSubTotal, effectiveTaxRate, taxMode]);

  const invDiscountVal = Math.max(0, parseFloat(invDiscountInput) || 0);
  const invDiscountSubAmount = useMemo(() => {
    if (invDiscountVal <= 0 || rawSubTotal <= 0) return 0;
    const computed = invDiscountType === 'percent' ? (rawSubTotal * Math.min(100, invDiscountVal)) / 100 : invDiscountVal;
    return round2(Math.min(rawSubTotal, computed));
  }, [invDiscountType, invDiscountVal, rawSubTotal]);

  const finalSubTotal = useMemo(() => round2(Math.max(0, rawSubTotal - invDiscountSubAmount)), [rawSubTotal, invDiscountSubAmount]);

  const finalTaxAmount = useMemo(() => {
    if (effectiveTaxRate <= 0) return 0;
    if (taxMode === 'inclusive') return round2(finalSubTotal - finalSubTotal / (1 + effectiveTaxRate / 100));
    return round2((finalSubTotal * effectiveTaxRate) / 100);
  }, [finalSubTotal, effectiveTaxRate, taxMode]);

  const finalTotal = useMemo(() => {
    if (effectiveTaxRate <= 0 || taxMode === 'inclusive') return finalSubTotal;
    return round2(finalSubTotal + finalTaxAmount);
  }, [finalSubTotal, finalTaxAmount, effectiveTaxRate, taxMode]);

  const paidNum = Math.max(0, parseFloat(paidInputStr) || 0);
  const changeOrRemaining = useMemo(() => round2(paidNum - finalTotal), [paidNum, finalTotal]);

  const currencyLabel = useMemo(() => {
    if (currency === 'SAR') return 'ريال';
    if (currency === 'YER') return 'ريال';
    if (currency === 'AED') return 'درهم';
    if (currency === 'USD') return 'دولار';
    return currency;
  }, [currency]);

  // Sync party search text when partyId changes
  useEffect(() => {
    if (partyId) {
      const p = parties.find((x) => x.id === partyId);
      if (p) setCustomerSearch(p.name);
      else setCustomerSearch('');
    }
  }, [partyId, parties]);

  // Search suggestions for live instant search
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return ctx.items
      .filter((it) => {
        if (!it.active && it.active !== undefined) return false;
        return (
          (it.name || '').toLowerCase().includes(q) ||
          (it.barcode || '').toLowerCase().includes(q) ||
          (it.sku || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 8);
  }, [ctx.items, searchQuery]);

  // Picker modal items
  const pickerItems = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return ctx.items.filter((it) => {
      if (it.active === 0) return false;
      if (pickerCatId !== 'all' && it.category_id !== pickerCatId) return false;
      if (!q) return true;
      return (
        (it.name || '').toLowerCase().includes(q) ||
        (it.barcode || '').toLowerCase().includes(q) ||
        (it.sku || '').toLowerCase().includes(q)
      );
    });
  }, [ctx.items, pickerSearch, pickerCatId]);

  const filteredParties = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return parties.slice(0, 8);
    return parties
      .filter((p) => (p.name || '').toLowerCase().includes(q) || (p.phone || '').includes(q) || (p.shop_name || '').toLowerCase().includes(q))
      .slice(0, 8);
  }, [parties, customerSearch]);

  // Add item helper
  function addItem(it: ItemRow, qtyToAdd?: number) {
    const addQty = qtyToAdd && qtyToAdd > 0 ? qtyToAdd : pendingQty > 0 ? pendingQty : 1;
    const defaultFactor = Number(it.unit_factor || 1) > 0 ? Number(it.unit_factor || 1) : 1;
    const baseVal = isPurchase ? Number(it.cost || 0) : Number(it.price || 0);
    const unitPrice = round2(baseVal * defaultFactor);
    const allowDup = Boolean(ctx.settings.allowDuplicateLines);

    const prevItemBaseQty = lines
      .filter((l) => l.itemId === it.id)
      .reduce((s, l) => s + Number(l.qty || 0) * Number(l.unitFactor || 1), 0);
    const nextItemBaseQty = round2(prevItemBaseQty + addQty * defaultFactor);
    if (!isPurchase && ctx.settings.warnLowStock !== false && !it.is_service) {
      const remainingQty = round2(Number(it.stockQty || 0) - nextItemBaseQty);
      const minThreshold = Number(it.min_stock ?? ctx.settings.minStockAlertQty ?? 5);
      if (remainingQty <= minThreshold && !warnedLowStockRef.current.has(it.id)) {
        warnedLowStockRef.current.add(it.id);
        ctx.notify(`تنبيه انخفاض المخزون: "${it.name}" (المتبقي بعد الفاتورة: ${formatNum(remainingQty)})`, 'warn');
      }
    }

    setLines((prev) => {
      const idx = allowDup ? -1 : prev.findIndex((l) => l.itemId === it.id && l.unitFactor === defaultFactor && !l.note);
      if (idx >= 0) {
        const copy = [...prev];
        const nextQty = round2(copy[idx].qty + addQty);
        const gross = round2(nextQty * copy[idx].price);
        const nextDisc =
          copy[idx].discountType === 'percent'
            ? round2((gross * Math.min(100, Number(copy[idx].discountInput || 0))) / 100)
            : Math.min(gross, Number(copy[idx].discount || 0));
        copy[idx] = {
          ...copy[idx],
          name: it.name,
          itemName: it.name,
          barcode: it.barcode || it.sku || '',
          qty: nextQty,
          discount: nextDisc,
          total: round2(Math.max(0, gross - nextDisc)),
        };
        return copy;
      }
      return [
        ...prev,
        {
          itemId: it.id,
          name: it.name,
          itemName: it.name,
          barcode: it.barcode || it.sku || '',
          note: '',
          qty: addQty,
          unitFactor: defaultFactor,
          unitName: it.unit_name || 'حبة',
          price: unitPrice,
          discount: 0,
          discountType: 'amount',
          discountInput: 0,
          priceTier: 1,
          total: round2(addQty * unitPrice),
          condition: 'good',
        },
      ];
    });
    if (pendingQty !== 1) setPendingQty(1);
    setSearchQuery('');
    setSearchFocused(false);
  }

  function handleSearchSubmit() {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return;
    const activeItems = ctx.items.filter((i) => i.active !== 0);
    const exact =
      activeItems.find((i) => (i.barcode || '').toLowerCase() === q || (i.sku || '').toLowerCase() === q) ||
      activeItems.find((i) => (i.name || '').toLowerCase() === q) ||
      searchMatches[0];
    if (!exact) {
      ctx.notify(`لم يتم العثور على منتج مطابق لـ "${searchQuery.trim()}"`, 'warn');
      return;
    }
    addItem(exact);
    ctx.notify(`تمت إضافة: ${exact.name}`, 'ok');
  }

  function openCheckout() {
    if (lines.length === 0) {
      ctx.notify('أضف صنفاً واحداً على الأقل قبل المحاسبة.', 'warn');
      return;
    }
    setCheckoutMethod(null);
    setCheckoutError('');
    setInvDiscountType('percent');
    setInvDiscountInput('0');
    setPaidInputStr('');
    if (partyId) {
      const p = parties.find((x) => x.id === partyId);
      setCustomerSearch(p?.name || '');
    } else {
      setCustomerSearch('');
    }
    setCustomerDropdownOpen(false);
    setCheckoutOpen(true);
  }

  // Keep paid input aligned when checkout method or invoice discount changes
  function selectCheckoutMethod(m: CheckoutMethod) {
    setCheckoutMethod(m);
    setCheckoutError('');
    if (m === 'credit' || m === 'quote') {
      setPaidInputStr('0');
    } else if (ctx.settings.autoFillPaidAmount === false) {
      setPaidInputStr('');
    } else {
      setPaidInputStr(finalTotal.toFixed(2));
    }
  }

  function handleInvDiscountChange(nextValStr: string, nextType: 'percent' | 'amount') {
    setInvDiscountInput(nextValStr);
    setInvDiscountType(nextType);
    const val = Math.max(0, parseFloat(nextValStr) || 0);
    const dAmt =
      val <= 0 || rawSubTotal <= 0
        ? 0
        : round2(Math.min(rawSubTotal, nextType === 'percent' ? (rawSubTotal * Math.min(100, val)) / 100 : val));
    const subAfter = round2(Math.max(0, rawSubTotal - dAmt));
    const totAfter =
      effectiveTaxRate <= 0 || taxMode === 'inclusive'
        ? subAfter
        : round2(subAfter + (subAfter * effectiveTaxRate) / 100);
    if (ctx.settings.autoFillPaidAmount !== false && (checkoutMethod === 'cash' || checkoutMethod === 'card' || checkoutMethod === 'cheque')) {
      setPaidInputStr(totAfter.toFixed(2));
    }
  }

  // Open Item Edit Modal (Screenshot 7)
  function openItemEditor(idx: number) {
    const l = lines[idx];
    if (!l) return;
    setEditingIdx(idx);
    setEditPrice(String(l.price));
    setEditTier(l.priceTier || 1);
    setEditQty(String(l.qty));
    setEditUnitFactor(Number(l.unitFactor || 1) > 0 ? Number(l.unitFactor || 1) : 1);
    setEditUnitName(l.unitName || 'حبة');
    setEditDiscType(l.discountType || 'amount');
    setEditDiscInput(String(l.discountInput !== undefined ? l.discountInput : l.discount || 0));
    setEditNote(l.note || '');
  }

  const editingLine = editingIdx !== null ? lines[editingIdx] || null : null;
  const editingItem = editingLine ? ctx.items.find((x) => x.id === editingLine.itemId) || null : null;
  const priceLocked =
    !isPurchase && ctx.user.roleKey !== 'owner' && (Boolean(ctx.settings.lockPriceOnSale) || !ctx.can(ctx.screen, 'edit'));
  const canCreateQuote = isPurchase ? ctx.can('ORV-041', 'add') : ctx.can('ORV-019', 'add');
  const canPostInvoice = ctx.can(isPurchase ? 'ORV-037' : 'ORV-013', 'post');

  const unitOptions = useMemo(() => {
    const list: Array<{ name: string; factor: number }> = [{ name: 'حبة', factor: 1 }];
    if (editingItem?.unit_name && Number(editingItem.unit_factor || 1) > 0) {
      const f = Number(editingItem.unit_factor || 1);
      if (!list.some((u) => u.name === editingItem.unit_name && u.factor === f)) {
        list.push({ name: editingItem.unit_name, factor: f });
      }
    }
    for (const u of ctx.units || []) {
      const f = Number(u.factor || 1);
      if (f > 0 && !list.some((x) => x.name === u.name && x.factor === f)) {
        list.push({ name: u.name, factor: f });
      }
    }
    if (editingLine?.unitName && Number(editingLine.unitFactor || 1) > 0) {
      const f = Number(editingLine.unitFactor || 1);
      if (!list.some((x) => x.name === editingLine.unitName && x.factor === f)) {
        list.push({ name: editingLine.unitName, factor: f });
      }
    }
    return list;
  }, [ctx.units, editingItem, editingLine]);

  // Live preview calculations for Item Edit Modal
  const editPriceNum = Math.max(0, parseFloat(editPrice) || 0);
  const editQtyNum = Math.max(0, parseFloat(editQty) || 0);
  const editDiscValNum = priceLocked ? 0 : Math.max(0, parseFloat(editDiscInput) || 0);
  const editGross = round2(editQtyNum * editPriceNum);
  const editDiscAmount = priceLocked
    ? round2(Number(editingLine?.discount || 0))
    : editDiscType === 'percent'
      ? round2((editGross * Math.min(100, editDiscValNum)) / 100)
      : round2(Math.min(editGross, editDiscValNum));
  const editLineTotal = round2(Math.max(0, editGross - editDiscAmount));

  function applyPriceTier(tier: 1 | 2 | 3) {
    if (priceLocked || !editingLine) return;
    setEditTier(tier);
    const factor = editUnitFactor > 0 ? editUnitFactor : 1;
    const baseVal = editingItem ? Number(isPurchase ? editingItem.cost || 0 : editingItem.price || 0) : editingLine.price;
    const basePrice = editingItem ? round2(baseVal * factor) : editingLine.price;
    const mult = tier === 1 ? 1 : tier === 2 ? 0.95 : 0.9;
    setEditPrice(String(round2(basePrice * mult)));
  }

  function handleEditUnitChange(nextName: string, nextFactor: number) {
    const safeFactor = nextFactor > 0 ? nextFactor : 1;
    setEditUnitName(nextName);
    setEditUnitFactor(safeFactor);
    if (editingItem) {
      const baseVal = Number(isPurchase ? editingItem.cost || 0 : editingItem.price || 0);
      const mult = priceLocked ? 1 : editTier === 1 ? 1 : editTier === 2 ? 0.95 : 0.9;
      setEditPrice(String(round2(baseVal * safeFactor * mult)));
    }
  }

  function saveItemEdit() {
    if (editingIdx === null || !editingLine) return;
    if (editQtyNum <= 0) {
      ctx.notify('الكمية يجب أن تكون أكبر من صفر.', 'warn');
      return;
    }
    const resolvedName = resolveLineName(editingLine, ctx.items);
    const resolvedBarcode = resolveLineBarcode(editingLine, ctx.items);
    setLines((prev) =>
      prev.map((row, idx) =>
        idx === editingIdx
          ? {
              ...row,
              name: resolvedName,
              itemName: resolvedName,
              barcode: resolvedBarcode,
              price: priceLocked ? row.price : round2(editPriceNum),
              priceTier: priceLocked ? row.priceTier || 1 : editTier,
              unitFactor: editUnitFactor,
              unitName: editUnitName,
              qty: round2(editQtyNum),
              discount: priceLocked ? row.discount : editDiscAmount,
              discountType: priceLocked ? row.discountType || 'amount' : editDiscType,
              discountInput: priceLocked ? row.discountInput : editDiscValNum,
              note: editNote.trim(),
              total: priceLocked
                ? round2(Math.max(0, round2(editQtyNum) * row.price - Number(row.discount || 0)))
                : editLineTotal,
            }
          : row,
      ),
    );
    setEditingIdx(null);
  }

  function removeLine(idx: number) {
    setLines((prev) => prev.filter((_, i) => i !== idx));
    if (editingIdx === idx) setEditingIdx(null);
  }

  function captureCustomerLocation() {
    if (!navigator.geolocation) {
      ctx.notify('المتصفح لا يدعم تحديد الموقع الجغرافي.', 'warn');
      return;
    }
    setLocLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = `${pos.coords.latitude.toFixed(5)},${pos.coords.longitude.toFixed(5)}`;
        const locTag = `الموقع: https://maps.google.com/?q=${coords}`;
        setMemo((prev) => (prev.includes('maps.google.com') ? prev : prev.trim() ? `${prev.trim()} | ${locTag}` : locTag));
        ctx.notify('تم إرفاق رابط الموقع مع ملاحظات الفاتورة.', 'ok');
        setLocLoading(false);
      },
      () => {
        ctx.notify('تعذر تحديد الموقع، يرجى تفعيل GPS أو منح الإذن.', 'warn');
        setLocLoading(false);
      },
      { timeout: 8000 },
    );
  }

  // Open Quick Quantity Pad
  function openQtyPad() {
    if (lines.length > 0) {
      setQtyPadTarget('last');
      setQtyPadValue(String(lines[lines.length - 1].qty));
    } else {
      setQtyPadTarget('next');
      setQtyPadValue(String(pendingQty));
    }
    setQtyPadOpen(true);
  }

  function applyQtyPad() {
    const val = Math.max(0.01, parseFloat(qtyPadValue) || 1);
    if (qtyPadTarget === 'last' && lines.length > 0) {
      setLines((prev) =>
        prev.map((row, i) => {
          if (i !== prev.length - 1) return row;
          const gross = round2(val * row.price);
          const nextDisc =
            row.discountType === 'percent'
              ? round2((gross * Math.min(100, Number(row.discountInput || 0))) / 100)
              : Math.min(gross, Number(row.discount || 0));
          return { ...row, qty: round2(val), discount: nextDisc, total: round2(Math.max(0, gross - nextDisc)) };
        }),
      );
      ctx.notify(`تم تحديث كمية آخر صنف إلى ${val}`, 'ok');
    } else {
      setPendingQty(round2(val));
      ctx.notify(`الكمية القادمة: ${val}`, 'ok');
    }
    setQtyPadOpen(false);
  }

  // Post Invoice from Checkout modal
  async function handleCheckoutSubmit() {
    if (lines.length === 0) {
      ctx.notify('أضف صنفاً واحداً على الأقل.', 'warn');
      return;
    }
    if (!checkoutMethod) {
      setCheckoutError('اختر طريقة الدفع');
      ctx.notify('اختر طريقة الدفع', 'warn');
      return;
    }

    const isQuoteOrOrder = checkoutMethod === 'quote';
    if (isQuoteOrOrder && !canCreateQuote) {
      const msg = isPurchase ? 'ليست لديك صلاحية إنشاء طلب شراء' : 'ليست لديك صلاحية إنشاء عرض سعر';
      setCheckoutError(msg);
      ctx.notify(msg, 'err');
      return;
    }
    if (!isQuoteOrOrder && !canPostInvoice) {
      const msg = 'ليست لديك صلاحية ترحيل الفاتورة — يمكنك حفظها كمعلقة';
      setCheckoutError(msg);
      ctx.notify(msg, 'err');
      return;
    }

    let effectivePartyId: string | null = partyId || null;

    // Try matching typed party name if partyId not explicitly picked
    if (!effectivePartyId && customerSearch.trim()) {
      const q = customerSearch.trim().toLowerCase();
      const matched = parties.find((c) => c.active !== 0 && (c.name || '').toLowerCase() === q);
      if (matched) effectivePartyId = matched.id;
    }

    if (effectivePartyId) {
      const chosen = parties.find((c) => c.id === effectivePartyId);
      if (chosen && chosen.active === 0) {
        const msg = isPurchase ? 'هذا المورد معطل — اختر مورداً نشطاً' : 'هذا العميل معطل — اختر عميلاً نشطاً';
        setCheckoutError(msg);
        ctx.notify(msg, 'warn');
        return;
      }
    }

    if (!isQuoteOrOrder && checkoutMethod === 'credit' && !effectivePartyId) {
      const msg = isPurchase ? 'اختر المورد للشراء الآجل' : 'اختر العميل للبيع الآجل';
      setCheckoutError(msg);
      ctx.notify(msg, 'warn');
      return;
    }
    setCheckoutError('');

    // Build enriched lines and distribute invoice-level discount proportionally for exact accounting balance
    const baseLines = lines.map((l) => {
      const resolvedName = resolveLineName(l, ctx.items);
      const resolvedBarcode = resolveLineBarcode(l, ctx.items);
      const lineNetBeforeInv = round2(Math.max(0, Number(l.qty || 0) * Number(l.price || 0) - Number(l.discount || 0)));
      return { ...l, name: resolvedName, itemName: resolvedName, barcode: resolvedBarcode, _net: lineNetBeforeInv };
    });

    let remainingInvDisc = invDiscountSubAmount;
    const enrichedLines = baseLines.map((l, idx) => {
      let extraDisc = 0;
      if (invDiscountSubAmount > 0 && rawSubTotal > 0) {
        if (idx === baseLines.length - 1) {
          extraDisc = round2(Math.min(l._net, remainingInvDisc));
        } else {
          extraDisc = round2(Math.min(l._net, (l._net / rawSubTotal) * invDiscountSubAmount));
          remainingInvDisc = round2(Math.max(0, remainingInvDisc - extraDisc));
        }
      }
      const totalDisc = round2(Number(l.discount || 0) + extraDisc);
      const lineTotal = round2(Math.max(0, Number(l.qty || 0) * Number(l.price || 0) - totalDisc));
      const { _net: _unused, ...cleanLine } = l;
      void _unused;
      return {
        ...cleanLine,
        discount: totalDisc,
        total: lineTotal,
      };
    });

    // Validate max discount and preventBelowCost settings on sales only
    if (!isQuoteOrOrder && !isPurchase) {
      const maxDiscPct = Number(ctx.settings.maxDiscountPct ?? 100);
      if (maxDiscPct < 100) {
        for (const l of enrichedLines) {
          const gross = Math.max(0, Number(l.qty || 0) * Number(l.price || 0));
          const pct = gross > 0 ? (Number(l.discount || 0) / gross) * 100 : 0;
          if (pct > maxDiscPct + 0.01) {
            ctx.notify(`تجاوز الخصم الحد المسموح به في إعدادات المبيعات (${maxDiscPct}%)`, 'err');
            return;
          }
        }
      }
      if (!ctx.settings.allowNegativeStock && !repId) {
        const reqByItem = new Map<string, number>();
        for (const l of enrichedLines) {
          reqByItem.set(l.itemId, round2((reqByItem.get(l.itemId) || 0) + Number(l.qty || 0) * Number(l.unitFactor || 1)));
        }
        for (const [id, reqQty] of reqByItem.entries()) {
          const it = ctx.items.find((x) => x.id === id);
          if (it && !it.is_service && reqQty > Number(it.stockQty || 0) + 0.0001) {
            const msg = `المخزون غير كافٍ للصنف "${it.name}" (المتاح: ${formatNum(it.stockQty || 0)}، المطلوب: ${formatNum(reqQty)})`;
            setCheckoutError(msg);
            ctx.notify(msg, 'err');
            return;
          }
        }
      }
      if (ctx.settings.preventBelowCost) {
        for (const l of enrichedLines) {
          const it = ctx.items.find((x) => x.id === l.itemId);
          if (it && !it.is_service && Number(it.cost || 0) > 0) {
            const unitCost = Number(it.cost || 0) * (Number(l.unitFactor) || 1);
            const effectiveUnitPrice =
              Number(l.price || 0) - (Number(l.qty) > 0 ? Number(l.discount || 0) / Number(l.qty) : 0);
            if (effectiveUnitPrice < unitCost) {
              ctx.notify(`لا يُسمح بالبيع بأقل من سعر التكلفة للصنف (${it.name}).`, 'err');
              return;
            }
          }
        }
      }
    }

    const autoFillPaid = ctx.settings.autoFillPaidAmount !== false;
    if (!isQuoteOrOrder && checkoutMethod !== 'credit' && !autoFillPaid) {
      if (paidInputStr.trim() === '') {
        const msg = 'أدخل المبلغ المدفوع قبل الاعتماد';
        setCheckoutError(msg);
        ctx.notify(msg, 'warn');
        return;
      }
      if (finalTotal > 0 && paidNum <= 0) {
        const msg = 'المبلغ المدفوع يجب أن يكون أكبر من صفر ولا يُحوّل إلى آجل تلقائياً';
        setCheckoutError(msg);
        ctx.notify(msg, 'warn');
        return;
      }
    }

    // Resolve backend-compatible payMethod & paid amount
    let backendPayMethod: 'cash' | 'credit' | 'bank' | 'partial' = 'cash';
    let effectivePaid = finalTotal;
    const effectivePaidInput = paidInputStr.trim() === '' && checkoutMethod !== 'credit' ? (autoFillPaid ? finalTotal : 0) : paidNum;

    if (checkoutMethod === 'credit') {
      if (paidNum > 0 && paidNum < finalTotal) {
        backendPayMethod = 'partial';
        effectivePaid = round2(paidNum);
      } else if (paidNum >= finalTotal && finalTotal > 0) {
        backendPayMethod = 'cash';
        effectivePaid = finalTotal;
      } else {
        backendPayMethod = 'credit';
        effectivePaid = 0;
      }
    } else if (checkoutMethod === 'card' || checkoutMethod === 'cheque') {
      if (effectivePaidInput > 0 && effectivePaidInput < finalTotal) {
        backendPayMethod = 'partial';
        effectivePaid = round2(effectivePaidInput);
      } else {
        backendPayMethod = 'bank';
        effectivePaid = finalTotal;
      }
    } else if (checkoutMethod === 'cash') {
      if (effectivePaidInput > 0 && effectivePaidInput < finalTotal) {
        backendPayMethod = 'partial';
        effectivePaid = round2(effectivePaidInput);
      } else {
        backendPayMethod = 'cash';
        effectivePaid = finalTotal;
      }
    }

    if (!isQuoteOrOrder && (backendPayMethod === 'credit' || backendPayMethod === 'partial') && !effectivePartyId) {
      const msg = isPurchase ? 'اختر المورد للشراء الآجل' : 'اختر العميل للبيع الآجل';
      setCheckoutError(msg);
      ctx.notify(msg, 'warn');
      return;
    }

    // Keep memo informative without duplicating tags
    const memoParts: string[] = [];
    if (memo.trim()) memoParts.push(memo.trim());
    if (checkoutMethod === 'cheque' && !memo.includes('شيك')) memoParts.push('طريقة الدفع: شيك');
    if (checkoutMethod === 'card' && !memo.includes('بطاقة')) memoParts.push('طريقة الدفع: بطاقة');
    if (!effectivePartyId && customerSearch.trim() && !memo.includes(customerSearch.trim())) {
      memoParts.push(`${isPurchase ? 'المورد' : 'العميل'}: ${customerSearch.trim()}`);
    }
    if (invDiscountSubAmount > 0) {
      memoParts.push(
        `خصم الفاتورة: ${invDiscountType === 'percent' ? `${invDiscountVal}%` : `${invDiscountSubAmount} ${currencyLabel}`}`,
      );
    }
    const finalMemo = memoParts.join(' · ');

    setPayMethod(backendPayMethod);
    setPaidAmount(effectivePaid);
    setSubmitting(true);
    try {
      const targetKind = isQuoteOrOrder ? (isPurchase ? 'order' : 'quote') : isPurchase ? 'purchase' : 'sale';
      const actionLabel = isQuoteOrOrder
        ? isPurchase
          ? 'طلب شراء'
          : 'عرض سعر'
        : isPurchase
          ? 'فاتورة شراء'
          : 'فاتورة مبيعات';
      const res = await ctx.postDoc(
        {
          id: editingDraftId || undefined,
          kind: targetKind,
          date: effectiveDocDate,
          partyId: effectivePartyId,
          repId: repId || null,
          shiftId: null,
          payMethod: isQuoteOrOrder ? 'credit' : backendPayMethod,
          paid: isQuoteOrOrder ? 0 : effectivePaid,
          currency,
          exchangeRate,
          taxMode,
          taxKind,
          memo: finalMemo,
          origDocId: origDocId || null,
          expiresAt: isQuoteOrOrder ? getLocalDateOffset(14) : undefined,
          lines: enrichedLines,
        },
        `${actionLabel} (${formatMoney(finalTotal, currency, ctx.lang)})`,
      );
      if (res?.error) {
        setCheckoutError(String(res.error));
        ctx.notify(String(res.error), 'err');
        return;
      }
      setCheckoutOpen(false);
      setEditingDraftId(null);
      setOrigDocId?.('');
      setDocDate?.(getLocalToday());
      setLines([]);
      setMemo('');
      setPartyId('');
      setCustomerSearch('');
      setInvDiscountInput('0');
      warnedLowStockRef.current.clear();
      if (res?.pendingApproval || res?.queuedOffline) {
        ctx.go(isQuoteOrOrder ? (isPurchase ? 'ORV-041' : 'ORV-019') : isPurchase ? 'ORV-036' : 'ORV-012');
        return;
      }
      const docObj = res.doc as DocRow | undefined;
      if (!isPurchase && docObj?.id) {
        setSavedKindLabel(isQuoteOrOrder ? 'عرض سعر' : 'فاتورة مبيعات');
        setSavedDoc({ ...docObj, lines_json: docObj.lines_json || JSON.stringify(enrichedLines) });
      } else if (docObj?.id) {
        ctx.go('ORV-016', { docId: docObj.id });
      } else {
        ctx.go(isQuoteOrOrder ? (isPurchase ? 'ORV-041' : 'ORV-019') : isPurchase ? 'ORV-036' : 'ORV-012');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'فشل حفظ الفاتورة', 'err');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveAsDraft() {
    if (lines.length === 0) {
      ctx.notify('أضف صنفاً واحداً على الأقل لحفظ الفاتورة كمعلقة.', 'warn');
      return;
    }
    const enrichedLines = lines.map((l) => {
      const it = ctx.items.find((x) => x.id === l.itemId);
      const resolvedName = l.name || l.itemName || it?.name || l.itemId || 'صنف';
      const lineTotal = Math.max(0, Number(l.qty || 0) * Number(l.price || 0) - Number(l.discount || 0));
      return { ...l, name: resolvedName, itemName: resolvedName, barcode: l.barcode || it?.barcode || '', total: lineTotal };
    });
    setSubmitting(true);
    try {
      await ctx.saveDraft(
        {
          kind: isPurchase ? 'purchase' : 'sale',
          date: effectiveDocDate,
          partyId: partyId || null,
          repId: repId || null,
          payMethod,
          paid: paidNum > 0 ? paidNum : 0,
          currency,
          exchangeRate,
          taxMode,
          taxKind,
          origDocId: origDocId || null,
          discountType: invDiscountSubAmount > 0 ? invDiscountType : undefined,
          discountValue: invDiscountSubAmount > 0 ? invDiscountVal : undefined,
          discountAmount: invDiscountSubAmount > 0 ? invDiscountSubAmount : undefined,
          memo,
          lines: enrichedLines,
        },
        editingDraftId || undefined,
      );
      setCheckoutOpen(false);
      setEditingDraftId(null);
      setOrigDocId?.('');
      setDocDate?.(getLocalToday());
      setLines([]);
      setMemo('');
      setPartyId('');
      setCustomerSearch('');
      setInvDiscountInput('0');
      ctx.notify('تم حفظ الفاتورة في المعلقة بنجاح', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'فشل حفظ المسودة', 'err');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleQuickQuoteSave() {
    if (!canCreateQuote) {
      ctx.notify('ليست لديك صلاحية إنشاء عرض سعر.', 'err');
      return;
    }
    if (lines.length === 0) {
      ctx.notify('أضف صنفاً واحداً على الأقل لحفظ عرض السعر.', 'warn');
      return;
    }
    const enrichedLines = lines.map((l) => {
      const it = ctx.items.find((x) => x.id === l.itemId);
      const resolvedName = l.name || l.itemName || it?.name || l.itemId || 'صنف';
      const lineTotal = Math.max(0, Number(l.qty || 0) * Number(l.price || 0) - Number(l.discount || 0));
      return { ...l, name: resolvedName, itemName: resolvedName, barcode: l.barcode || it?.barcode || '', total: lineTotal };
    });
    setSubmitting(true);
    try {
      const res = await ctx.postDoc(
        {
          kind: 'quote',
          date: effectiveDocDate,
          partyId: partyId || null,
          repId: repId || null,
          payMethod: 'credit',
          paid: 0,
          currency,
          exchangeRate,
          taxMode,
          taxKind,
          memo: memo.trim() || (customerSearch.trim() ? `العميل: ${customerSearch.trim()}` : ''),
          expiresAt: getLocalDateOffset(14),
          lines: enrichedLines,
        },
        `عرض سعر (${formatMoney(finalTotal, currency, ctx.lang)})`,
      );
      if (res?.error) {
        ctx.notify(String(res.error), 'err');
        return;
      }
      setCheckoutOpen(false);
      setEditingDraftId(null);
      setOrigDocId?.('');
      setDocDate?.(getLocalToday());
      setLines([]);
      setMemo('');
      setPartyId('');
      setCustomerSearch('');
      setInvDiscountInput('0');
      if (res?.pendingApproval || res?.queuedOffline) {
        ctx.go('ORV-019');
        return;
      }
      const docObj = res.doc as DocRow | undefined;
      if (docObj?.id) {
        setSavedKindLabel('عرض سعر');
        setSavedDoc({ ...docObj, lines_json: docObj.lines_json || JSON.stringify(enrichedLines) });
      }
      ctx.notify('تم حفظ عرض السعر بدون أثر على المخزون أو الحسابات', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'فشل حفظ عرض السعر', 'err');
    } finally {
      setSubmitting(false);
    }
  }

  function loadDraftIntoComposer(d: DocRow) {
    const parsed = safeParseLines(d.lines_json);
    if (parsed.length === 0) {
      ctx.notify('تعذر تحميل بنود المسودة', 'err');
      return;
    }
    setLines(parsed.map((x) => ({ ...x, discount: Number(x.discount || 0), condition: x.condition || 'good' })));
    setPartyId(d.party_id || '');
    setCustomerSearch(d.party_name || '');
    setMemo(d.memo || '');
    setDocDate?.(d.date || getLocalToday());
    if (d.pay_method === 'cash' || d.pay_method === 'credit' || d.pay_method === 'bank' || d.pay_method === 'partial') {
      setPayMethod(d.pay_method);
    }
    setPaidAmount(Number(d.paid || 0));
    if (d.orig_doc_id) setOrigDocId?.(d.orig_doc_id);
    else setOrigDocId?.('');
    setEditingDraftId(d.id);
    setDraftsOpen(false);
    ctx.notify(`تم فتح المسودة ${d.code} للتعديل`, 'ok');
  }

  async function postDraftNow(d: DocRow) {
    if (!canPostInvoice) {
      ctx.notify('ليست لديك صلاحية ترحيل الفاتورة.', 'err');
      return;
    }
    const parsed = safeParseLines(d.lines_json);
    if (parsed.length === 0) {
      ctx.notify('المسودة لا تحتوي على بنود صالحة للترحيل.', 'warn');
      return;
    }
    setSubmitting(true);
    try {
      const res = await ctx.postDoc(
        {
          id: d.id,
          kind: d.kind,
          date: d.date,
          partyId: d.party_id || null,
          repId: d.rep_id || repId || null,
          warehouseId: d.warehouse_id || undefined,
          origDocId: d.orig_doc_id || null,
          payMethod: (d.pay_method || 'cash') as 'cash' | 'credit' | 'bank' | 'partial',
          paid: Number(d.paid || 0),
          currency: d.currency || currency,
          exchangeRate: Number(d.exchange_rate || exchangeRate),
          taxMode: (d.tax_mode || taxMode) as 'exclusive' | 'inclusive',
          taxKind: (d.tax_kind || taxKind) as 'standard' | 'zero' | 'exempt',
          discountType: d.discount_type || undefined,
          discountValue: d.discount_value != null ? Number(d.discount_value) : undefined,
          discountAmount: d.discount_amount != null ? Number(d.discount_amount) : undefined,
          memo: d.memo || '',
          lines: parsed,
        },
        `ترحيل ${d.code}`,
      );
      if (res?.error) {
        ctx.notify(String(res.error), 'err');
        return;
      }
      setDraftsOpen(false);
      if (res?.pendingApproval || res?.queuedOffline) return;
      const docObj = res.doc as DocRow | undefined;
      if (docObj?.id && !isPurchase) {
        setSavedKindLabel('فاتورة مبيعات');
        setSavedDoc({ ...docObj, lines_json: docObj.lines_json || d.lines_json });
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر ترحيل المسودة', 'err');
    } finally {
      setSubmitting(false);
    }
  }

  function handleShareSavedDoc(d: DocRow) {
    const p = d.party_id ? ctx.parties.find((x) => x.id === d.party_id) || null : null;
    openDocShare(d, p);
  }

  return (
    <EntryScreenLayout
      header={
        <div
          dir="rtl"
          className={`bg-[var(--card)] border-b border-[var(--bd)] ${keyboardOpen ? 'pt-0.5' : 'pt-[env(safe-area-inset-top)]'} shadow-[var(--shadow-sm)]`}
        >
          <div className={`${keyboardOpen ? 'h-[40px]' : 'h-[50px]'} px-2 flex items-center justify-between gap-2 transition-all duration-150`}>
            {/* Right: Back */}
            <button
              type="button"
              aria-label="رجوع"
              onClick={() => ctx.goBack()}
              className={`${keyboardOpen ? 'w-9 h-9' : 'w-10 h-10'} rounded-[var(--r-sm)] inline-flex items-center justify-center text-[var(--pri)] active:bg-[var(--surface-2)] cursor-pointer shrink-0`}
            >
              <ChevronRight className={keyboardOpen ? 'w-5 h-5' : 'w-6 h-6'} strokeWidth={2.4} />
            </button>

            {/* Center: Title */}
            <h1 className={`${keyboardOpen ? 'text-[15px]' : 'text-[17.5px]'} font-bold text-[var(--tx)] tracking-tight truncate`}>
              {isPurchase
                ? origDocId
                  ? 'فوترة طلب شراء'
                  : 'فاتورة شراء جديدة'
                : origDocId && Array.isArray(ctx?.docs) && ctx.docs.find((d) => d && d.id === origDocId)?.kind === 'quote'
                  ? 'تحويل عرض سعر لفاتورة'
                  : origDocId
                    ? 'فاتورة بيع مرتبطة'
                    : 'فاتورة بيع جديدة'}
            </h1>

            {/* Left: Menu (≡) */}
            <button
              type="button"
              aria-label="القائمة"
              onClick={() => window.dispatchEvent(new CustomEvent('orvex:open-menu'))}
              className={`${keyboardOpen ? 'w-9 h-9' : 'w-10 h-10'} rounded-[var(--r-sm)] inline-flex items-center justify-center text-[var(--tx)] active:bg-[var(--surface-2)] cursor-pointer shrink-0`}
            >
              <Menu className={keyboardOpen ? 'w-5 h-5' : 'w-6 h-6'} strokeWidth={2.2} />
            </button>
          </div>
        </div>
      }
      metaRow={
        <div className="bg-[var(--surface-2)] border-b border-[var(--bd)]">
          {/* Compact Invoice Number + Customer Picker + Sales Quick Buttons (معلقة / فحص السعر) */}
          <div dir="rtl" className={`flex items-center gap-1.5 px-2.5 ${keyboardOpen ? 'py-1' : 'py-1.5'}`}>
            {showInvoiceNo && (
              <div className={`${keyboardOpen ? 'h-7 px-1.5 text-[11px]' : 'h-9 px-2 text-[12px]'} rounded-[var(--r-sm)] bg-[var(--card)] border border-[var(--bd)] inline-flex items-center gap-0.5 font-bold text-[var(--pri)] tabular-nums shrink-0`}>
                <span className="text-[var(--mu)] font-semibold">#</span>
                <span>{invoiceNumberLabel}</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setPartyPickerSearch('');
                setPartyPickerOpen(true);
              }}
              className={`flex-1 min-w-0 ${keyboardOpen ? 'h-7 px-2 text-[11.5px]' : 'h-9 px-2.5 text-[12.5px]'} rounded-[var(--r-sm)] border flex items-center justify-between gap-1 font-bold cursor-pointer transition-colors ${
                selectedParty
                  ? 'bg-[var(--primary-soft)] border-[var(--pri)]/45 text-[var(--pri)]'
                  : 'bg-[var(--card)] border-[var(--border-strong)] text-[var(--tx)]'
              }`}
            >
            <span className="inline-flex items-center gap-1 min-w-0">
              <User className="w-3.5 h-3.5 shrink-0 opacity-80" />
              <span className="truncate">
                {selectedParty ? selectedParty.shop_name || selectedParty.name : isPurchase ? 'مورد نقدي' : 'بدون عميل'}
              </span>
            </span>
            <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" />
          </button>
          {!isPurchase && (
            <>
              <button
                type="button"
                aria-label="فواتير معلقة"
                onClick={() => setDraftsOpen(true)}
                className={`h-9 px-2 rounded-[var(--r-sm)] border inline-flex items-center gap-1 text-[11.5px] font-bold shrink-0 cursor-pointer transition-colors ${
                  pendingSalesDrafts.length > 0
                    ? 'bg-[var(--warning-soft)] border-[var(--warning)]/40 text-[var(--warning)]'
                    : 'bg-[var(--card)] border-[var(--bd)] text-[var(--mu)]'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>معلقة</span>
                {pendingSalesDrafts.length > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--warning)] text-white text-[10.5px] font-extrabold inline-flex items-center justify-center tabular-nums">
                    {pendingSalesDrafts.length}
                  </span>
                )}
              </button>
              {!hidePrice && (
                <button
                  type="button"
                  aria-label="فحص السعر السريع"
                  title="فحص السعر"
                  onClick={() => {
                    setPriceCheckQuery('');
                    setPriceCheckOpen(true);
                  }}
                  className="w-9 h-9 rounded-[var(--r-sm)] bg-[var(--card)] border border-[var(--bd)] text-[var(--pri)] inline-flex items-center justify-center shrink-0 cursor-pointer active:bg-[var(--primary-soft)]"
                >
                  <Tag className="w-4 h-4" />
                </button>
              )}
            </>
          )}
        </div>
        {showDateOnSale && (
          <div dir="rtl" className="px-2.5 pb-1.5 flex items-center justify-between gap-2 text-[12px]">
            <label className="font-bold text-[var(--mu)] shrink-0">تاريخ الفاتورة</label>
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                aria-label="تاريخ الفاتورة"
                disabled={!canEditDocDate}
                value={effectiveDocDate}
                onChange={(e) => setDocDate?.(e.target.value)}
                className="h-8 px-2 rounded-[var(--r-xs)] bg-[var(--card)] border border-[var(--bd)] text-[12px] font-bold text-[var(--tx)] font-mono-num disabled:opacity-60"
              />
              {!canEditDocDate && <span className="text-[11px] text-[var(--mu)]">للقراءة فقط</span>}
            </div>
          </div>
        )}
        {editingDraftId && (
          <div dir="rtl" className="px-3 py-1.5 bg-[var(--warning-soft)] border-t border-[var(--warning)]/30 flex items-center justify-between gap-2 text-[12px]">
            <span className="font-bold text-[var(--warning)]">تعديل فاتورة معلقة</span>
            <button
              type="button"
              onClick={() => {
                setEditingDraftId(null);
                setDocDate?.(getLocalToday());
                setLines([]);
                setMemo('');
                setPartyId('');
              }}
              className="font-bold text-[var(--warning)] underline cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        )}
        {origDocId && (
          <div dir="rtl" className="px-3 py-1.5 bg-[var(--primary-soft)] border-t border-[var(--pri)]/25 flex items-center justify-between gap-2 text-[12px]">
            <span className="font-bold text-[var(--pri)]">
              {isPurchase
                ? 'فوترة طلب شراء مستلم'
                : ctx.docs.find((d) => d.id === origDocId)?.kind === 'quote'
                  ? 'تحويل عرض سعر إلى فاتورة بيع'
                  : 'مرتبط بمستند أصلي'}
            </span>
            <button
              type="button"
              onClick={() => {
                setOrigDocId?.('');
              }}
              className="font-bold text-[var(--pri)] underline cursor-pointer"
            >
              إلغاء الربط
            </button>
          </div>
        )}
        </div>
      }
      toolbar={
        <div dir="rtl" className={`px-2.5 ${keyboardOpen ? 'py-1.5' : 'py-2'} bg-[var(--card)] border-b border-[var(--bd)] flex items-center gap-1.5`}>
          {/* 1. Barcode Camera Scan */}
          <button
            type="button"
            aria-label="مسح الباركود بالكاميرا"
            onClick={() => setCamOpen(true)}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] active:border-[var(--pri)] active:bg-[var(--primary-soft)] inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <ScanBarcode className="w-5 h-5" />
          </button>

          {/* 2. Product Catalog / Quick Items List */}
          <button
            type="button"
            aria-label="قائمة الأصناف"
            onClick={() => {
              setPickerSearch('');
              setPickerCatId('all');
              setItemPickerOpen(true);
            }}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[12px] bg-[var(--accent-soft)] border border-[var(--accent)]/30 text-[var(--accent)] active:scale-95 inline-flex items-center justify-center shrink-0 cursor-pointer transition-transform"
          >
            <BookOpen className="w-5 h-5" />
          </button>

          {/* 3. Instant Search Input */}
          <div className="relative flex-1 min-w-0">
            <input
              ref={searchInputRef}
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSearchSubmit();
                }
              }}
              placeholder="بحث صنف..."
              className="w-full h-11 px-3 bg-[var(--surface-2)]/80 border-b-2 border-[var(--pri)] rounded-t-[10px] text-[13px] text-[var(--tx)] placeholder:text-[var(--mu)] focus:outline-none focus:bg-[var(--card)] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="مسح البحث"
                onClick={() => setSearchQuery('')}
                className="w-7 h-7 inline-flex items-center justify-center text-[var(--mu)] absolute left-1.5 top-2 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            {/* Instant Dropdown Results */}
            {searchFocused && searchQuery.trim().length > 0 && (
              <div className="absolute top-[46px] inset-x-0 z-40 rounded-[var(--r-control)] bg-[var(--card)] border border-[var(--border-strong)] shadow-[var(--shadow-drawer)] max-h-[260px] overflow-y-auto divide-y divide-[var(--bd)]">
                {searchMatches.map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      addItem(it);
                    }}
                    className="w-full min-h-[48px] px-3.5 py-2.5 text-start flex items-center justify-between gap-2 active:bg-[var(--primary-soft)] cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[14px] font-bold text-[var(--tx)] truncate">{it.name}</div>
                      <div className="text-[12px] font-medium text-[var(--mu)] tabular-nums truncate">
                        {it.barcode || it.sku || 'بدون باركود'} · متاح: {formatNum(it.stockQty)}
                      </div>
                    </div>
                    {!hidePrice && (
                      <div className="text-[14px] font-extrabold text-[var(--pri)] tabular-nums shrink-0">
                        {formatNum(isPurchase ? it.cost : it.price)} {currencyLabel}
                      </div>
                    )}
                  </button>
                ))}
                {searchMatches.length === 0 && (
                  <div className="px-3 py-3 text-center text-[13px] font-medium text-[var(--mu)]">
                    لا توجد أصناف مطابقة
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 4. Quick Quantity Button (1-2-3-4 grid style) */}
          <button
            type="button"
            aria-label="تحديد الكمية السريع"
            onClick={openQtyPad}
            className={`relative w-11 h-11 min-w-[44px] min-h-[44px] rounded-[12px] border inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
              pendingQty !== 1
                ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                : 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)] active:border-[var(--pri)]'
            }`}
          >
            <Grid2x2 className="w-5 h-5" />
            {pendingQty !== 1 && (
              <span className="absolute -top-1.5 -left-1.5 min-w-[19px] h-[19px] px-1 rounded-full bg-[var(--pri)] text-[var(--onpri)] text-[10.5px] font-bold tabular-nums flex items-center justify-center shadow-sm">
                {pendingQty}
              </span>
            )}
          </button>

          {/* 5. Prominent Checkout Button "حاسب" (Far Left) */}
          <button
            type="button"
            onClick={openCheckout}
            className="h-11 px-3.5 rounded-[12px] orvex-pri-grad text-[13.5px] font-extrabold inline-flex items-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-transform shadow-[var(--shadow-button)]"
          >
            <Wallet className="w-4 h-4 shrink-0" />
            <span>حاسب</span>
          </button>
        </div>
      }
      tableHeader={
        <div
          dir="rtl"
          className={`grid ${hidePrice ? 'grid-cols-[minmax(0,1fr)_58px_30px]' : 'grid-cols-[minmax(0,1fr)_58px_48px_64px_30px]'} gap-1 px-2 ${keyboardOpen ? 'py-1' : 'py-1.5'} bg-[var(--surface-2)] border-b border-[var(--bd)] text-[12px] font-bold text-[var(--mu)] items-center`}
        >
          <div className="text-start pe-1">المنتج</div>
          {!hidePrice && <div className="text-center">السعر</div>}
          <div className="text-center">الكمية</div>
          {!hidePrice && <div className="text-center">الإجمالي</div>}
          <div className="text-center" aria-hidden="true" />
        </div>
      }
      bodyClassName="divide-y divide-[var(--bd)]"
      footer={
        <div dir="rtl">
          <div className={`px-3 ${keyboardOpen ? 'py-1.5' : 'py-2'} flex items-center justify-between gap-2.5`}>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-label="لوحة الأرقام والكمية"
                onClick={openQtyPad}
                className={`${keyboardOpen ? 'w-8 h-8' : 'w-9 h-9'} rounded-[10px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--pri)] inline-flex items-center justify-center active:bg-[var(--primary-soft)] cursor-pointer shrink-0 transition-colors`}
              >
                <Calculator className="w-4 h-4" />
              </button>
              {!hidePrice && (
                <div className="text-[12px] font-bold text-[var(--tx)] leading-tight whitespace-nowrap">
                  {effectiveTaxRate > 0 ? 'الإجمالي + TAX' : 'الإجمالي'}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={openCheckout}
              className={`flex-1 min-w-0 ${keyboardOpen ? 'h-10' : 'h-12'} px-3 rounded-[13px] orvex-pri-grad flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition-transform shadow-[var(--shadow-button)]`}
            >
              {hidePrice ? (
                <span className="text-[15px] font-extrabold leading-none truncate">إتمام الفاتورة</span>
              ) : (
                <>
                  <span className={`${keyboardOpen ? 'text-[18px]' : 'text-[21px]'} font-extrabold tabular-nums leading-none truncate`}>
                    {rawTotal.toFixed(2)}
                  </span>
                  <span className="text-[12.5px] font-bold opacity-95 shrink-0">{currencyLabel}</span>
                </>
              )}
            </button>

            <div className="flex items-center gap-1 shrink-0">
              <span className="text-[12px] font-bold text-[var(--tx)]">ع.ق</span>
              <div className={`min-w-[46px] ${keyboardOpen ? 'h-8' : 'h-10'} px-2 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border-strong)] flex items-center justify-center text-[13.5px] font-bold tabular-nums text-[var(--pri)]`}>
                {fmtCleanNum(totalQty)}
              </div>
            </div>
          </div>
          {!keyboardOpen && !hidePrice && (
            <div className="px-3.5 py-1 bg-[var(--surface-2)] border-t border-[var(--bd)] text-[12px] font-semibold text-[var(--mu)] truncate text-start">
              {rawTotal > 0 ? tafqeetArabic(rawTotal, currency) : `فقط صفر ${currencyLabel} لا غير.`}
            </div>
          )}
        </div>
      }
    >
      {lines.map((l, idx) => {
          const itemName = resolveLineName(l, ctx.items);
          const itemBarcode = resolveLineBarcode(l, ctx.items);
          const rowNet = round2(Math.max(0, Number(l.qty || 0) * Number(l.price || 0) - Number(l.discount || 0)));

          return (
            <div
              key={`${l.itemId}-${idx}`}
              dir="rtl"
              role="button"
              tabIndex={0}
              onClick={() => openItemEditor(idx)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openItemEditor(idx);
                }
              }}
              className={`grid ${hidePrice ? 'grid-cols-[minmax(0,1fr)_58px_30px]' : 'grid-cols-[minmax(0,1fr)_58px_48px_64px_30px]'} gap-1 px-2 py-2.5 bg-[var(--card)] active:bg-[var(--primary-soft)]/55 items-center cursor-pointer transition-colors`}
            >
              {/* المنتج + الباركود + ملاحظة السطر */}
              <div className="min-w-0 pe-1">
                <div className="text-[12px] font-medium text-[var(--mu)] tabular-nums truncate leading-tight">
                  ({idx + 1}) {itemBarcode || '—'}
                </div>
                <div className="text-[14px] font-bold text-[var(--tx)] leading-snug truncate mt-0.5">
                  {itemName}
                </div>
                {l.note && (
                  <div className="text-[12px] font-semibold text-[var(--pri)] truncate mt-0.5">
                    {l.note}
                  </div>
                )}
              </div>

              {/* السعر */}
              {!hidePrice && (
                <div className="h-9 rounded-[var(--r-xs)] border border-[var(--bd)] bg-[var(--surface-2)]/70 flex items-center justify-center text-[13px] font-bold tabular-nums text-[var(--tx)]">
                  {fmtCleanNum(l.price)}
                </div>
              )}

              {/* الكمية */}
              <div className="h-9 rounded-[var(--r-xs)] border border-[var(--bd)] bg-[var(--surface-2)]/70 flex items-center justify-center text-[13px] font-bold tabular-nums text-[var(--tx)]">
                {fmtCleanNum(l.qty)}
              </div>

              {/* الإجمالي */}
              {!hidePrice && (
                <div className="h-9 rounded-[var(--r-xs)] border border-[var(--pri)]/25 bg-[var(--primary-soft)] flex items-center justify-center text-[13px] font-extrabold tabular-nums text-[var(--pri)]">
                  {fmtCleanNum(rowNet)}
                </div>
              )}

              {/* حذف السطر */}
              <button
                type="button"
                aria-label="حذف السطر"
                onClick={(e) => {
                  e.stopPropagation();
                  removeLine(idx);
                }}
                className="w-7 h-9 rounded-[var(--r-xs)] inline-flex items-center justify-center text-[var(--er)] active:bg-[var(--error-soft)] cursor-pointer shrink-0"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          );
        })}

        {lines.length === 0 && (
          <div className={`${keyboardOpen ? 'py-6' : 'py-14'} px-6 text-center space-y-2`}>
            {!keyboardOpen && (
              <div className="w-12 h-12 mx-auto rounded-2xl bg-[var(--primary-soft)] text-[var(--pri)] inline-flex items-center justify-center">
                <Search className="w-6 h-6" />
              </div>
            )}
            <div className="text-[13.5px] font-semibold text-[var(--tx)]">الفاتورة فارغة</div>
            <div className="text-[12px] text-[var(--mu)]">
              ابحث عن منتج، أو استخدم الكاميرا، أو اضغط على أيقونة الأصناف لإضافتها.
            </div>
          </div>
        )}

      {/* ==================== 5. CHECKOUT MODAL "حاسب" (Screenshots 5 & 6) ==================== */}
      {checkoutOpen && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-3 bg-[var(--backdrop)] backdrop-blur-[1.5px]"
          style={{ height: 'var(--app-vvh, 100dvh)' }}
          onClick={() => !submitting && setCheckoutOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[440px] max-h-[calc(var(--app-vvh,100dvh)-0.5rem)] flex flex-col rounded-t-[20px] sm:rounded-[var(--r-card)] bg-[var(--card)] border border-[var(--border-strong)] shadow-[var(--shadow-drawer)] overflow-hidden orvex-sheet-enter"
          >
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3.5">
            {/* Payment Method (Horizontally Scrollable Radio Options) */}
            <div className="space-y-1.5">
              <div className="text-[12px] font-bold text-[var(--mu)]">طريقة الدفع</div>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {(
                  [
                    { key: 'cash', label: 'نقداً' },
                    { key: 'credit', label: 'آجل' },
                    { key: 'card', label: 'بطاقة' },
                    { key: 'cheque', label: 'شيك' },
                    ...(canCreateQuote ? [{ key: 'quote' as CheckoutMethod, label: isPurchase ? 'طلب شراء' : 'عرض سعر' }] : []),
                  ] as Array<{ key: CheckoutMethod; label: string }>
                ).map((opt) => {
                  const active = checkoutMethod === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => selectCheckoutMethod(opt.key)}
                      className={`h-10 px-3 rounded-[var(--r-sm)] border inline-flex items-center gap-2 text-[13px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        active
                          ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                          : 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded-full border-2 inline-flex items-center justify-center shrink-0 ${
                          active ? 'border-[var(--pri)]' : 'border-[var(--mu)]/60'
                        }`}
                      >
                        {active && <span className="w-2 h-2 rounded-full bg-[var(--pri)]" />}
                      </span>
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* الإجمالي */}
            <div className="grid grid-cols-12 items-center gap-2">
              <label className="col-span-3 text-[13px] font-bold text-[var(--tx)]">الإجمالي</label>
              <div className="col-span-9 h-11 px-3 rounded-[var(--r-sm)] bg-[var(--primary-soft)] border border-[var(--pri)]/35 flex items-center justify-center font-extrabold text-[18px] text-[var(--pri)] tabular-nums">
                {finalTotal.toFixed(2)}
              </div>
            </div>

            {/* مدفوع */}
            <div className="grid grid-cols-12 items-center gap-2">
              <label className="col-span-3 text-[13px] font-bold text-[var(--tx)]">مدفوع</label>
              <div className="col-span-9">
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={0}
                  disabled={checkoutMethod === 'quote'}
                  value={paidInputStr}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setPaidInputStr(e.target.value)}
                  className="w-full h-11 px-3 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border-strong)] text-center font-bold text-[17px] text-[var(--tx)] tabular-nums focus:outline-none focus:border-[var(--pri)] disabled:opacity-60"
                />
              </div>
            </div>

            {/* الخصم (% أو مبلغ ثابت) + الباقي */}
            <div className="grid grid-cols-12 items-center gap-2">
              <label className="col-span-2 text-[13px] font-bold text-[var(--tx)]">الخصم</label>
              <div className="col-span-5 flex items-center gap-1">
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={0}
                  disabled={priceLocked}
                  value={invDiscountInput}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => handleInvDiscountChange(e.target.value, invDiscountType)}
                  className="w-full min-w-0 h-11 px-2 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border-strong)] text-center font-bold text-[15px] text-[var(--tx)] tabular-nums focus:outline-none focus:border-[var(--pri)] disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={priceLocked}
                  title="تبديل بين نسبة % ومبلغ ثابت"
                  onClick={() => handleInvDiscountChange(invDiscountInput, invDiscountType === 'percent' ? 'amount' : 'percent')}
                  className="h-11 min-w-[40px] px-2 rounded-[var(--r-sm)] border border-[var(--pri)]/40 bg-[var(--primary-soft)] text-[var(--pri)] font-bold text-[13px] cursor-pointer shrink-0 disabled:opacity-50"
                >
                  {invDiscountType === 'percent' ? '%' : currencyLabel}
                </button>
              </div>
              <div className="col-span-5 flex items-center gap-1.5">
                <span className="text-[12px] font-bold text-[var(--tx)] shrink-0">الباقي</span>
                <div
                  className={`flex-1 min-w-0 h-11 px-2 rounded-[var(--r-sm)] border flex items-center justify-center font-bold text-[14.5px] tabular-nums ${
                    changeOrRemaining < 0
                      ? 'bg-[var(--error-soft)] border-[var(--er)]/35 text-[var(--er)]'
                      : 'bg-[var(--success-soft)] border-[var(--ok)]/35 text-[var(--ok)]'
                  }`}
                >
                  {Math.abs(changeOrRemaining).toFixed(2)}
                </div>
              </div>
            </div>

            {invDiscountType === 'percent' && invDiscountVal > 100 && (
              <div className="text-[12px] font-semibold text-[var(--wa)] text-center bg-[var(--warning-soft)] rounded-[var(--r-xs)] py-1 px-2">
                تم تثبيت نسبة الخصم عند الحد الأقصى 100%.
              </div>
            )}
            {invDiscountSubAmount > 0 && (
              <div className="text-[12.5px] font-semibold text-[var(--pri)] text-center bg-[var(--primary-soft)]/60 rounded-[var(--r-xs)] py-1.5 px-2 tabular-nums">
                قيمة الخصم المخصومة: {invDiscountSubAmount.toFixed(2)} {currencyLabel}
              </div>
            )}
            {checkoutMethod === 'credit' && paidNum >= finalTotal && finalTotal > 0 && (
              <div className="text-[12px] font-semibold text-[var(--pri)] text-center bg-[var(--primary-soft)]/60 rounded-[var(--r-xs)] py-1.5 px-2">
                تم إدخال كامل المبلغ — ستُسجّل الفاتورة كنقدية تلقائياً.
              </div>
            )}

            {/* حفظ الفاتورة لحساب عميل / مورد */}
            <div className="space-y-2 pt-2 border-t border-[var(--bd)]">
              <div className="text-[13.5px] font-bold text-[var(--tx)]">
                {isPurchase ? 'حفظ الفاتورة لحساب مورد' : 'حفظ الفاتورة لحساب عميل'}
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    value={customerSearch}
                    onFocus={() => setCustomerDropdownOpen(true)}
                    onBlur={() => setTimeout(() => setCustomerDropdownOpen(false), 180)}
                    onChange={(e) => {
                      setCustomerSearch(e.target.value);
                      setPartyId('');
                      setCustomerDropdownOpen(true);
                    }}
                    placeholder={isPurchase ? 'ابحث عن مورد أو اكتب اسم' : 'ابحث عن عميل أو اكتب اسم'}
                    className="w-full h-11 pe-3 ps-9 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border-strong)] text-[14px] text-[var(--tx)] placeholder:text-[var(--mu)] focus:outline-none focus:border-[var(--pri)]"
                  />
                  {(customerSearch || partyId) && (
                    <button
                      type="button"
                      aria-label="مسح العميل"
                      onClick={() => {
                        setPartyId('');
                        setCustomerSearch('');
                        setCustomerDropdownOpen(false);
                      }}
                      className="w-7 h-7 inline-flex items-center justify-center rounded-full text-[var(--mu)] hover:bg-[var(--card)] absolute start-1.5 top-2 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  {customerDropdownOpen && filteredParties.length > 0 && (
                    <div className="mt-1.5 rounded-[var(--r-sm)] bg-[var(--card)] border border-[var(--border-strong)] shadow-[var(--shadow-drawer)] max-h-[160px] overflow-y-auto divide-y divide-[var(--bd)]">
                      {filteredParties.map((c) => {
                        const isDisabled = c.active === 0;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            disabled={isDisabled}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              if (isDisabled) return;
                              setPartyId(c.id);
                              setCustomerSearch(c.name);
                              setCustomerDropdownOpen(false);
                              setCheckoutError('');
                            }}
                            className="w-full px-3 py-2.5 text-start flex items-center justify-between gap-2 active:bg-[var(--primary-soft)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <span className="text-[13.5px] font-bold text-[var(--tx)] truncate">
                              {c.name}
                              {isDisabled ? ' — معطل' : ''}
                            </span>
                            {c.phone && <span className="text-[12px] font-medium text-[var(--mu)] tabular-nums shrink-0">{c.phone}</span>}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Location Pin Button */}
                <button
                  type="button"
                  aria-label="تحديد الموقع"
                  disabled={locLoading}
                  onClick={captureCustomerLocation}
                  className="w-11 h-11 rounded-[var(--r-sm)] bg-[var(--success-soft)] border border-[var(--ok)]/35 text-[var(--ok)] inline-flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform disabled:opacity-60"
                >
                  <MapPin className="w-5 h-5" />
                </button>
              </div>

              {selectedParty && (
                <div className="px-3 py-2 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--bd)] text-[12px] flex items-center justify-between gap-2">
                  <span className="text-[var(--mu)] font-semibold">
                    رصيد {isPurchase ? 'المورد' : 'العميل'} الحالي:
                  </span>
                  <span className="font-extrabold text-[var(--tx)] tabular-nums">
                    {formatMoney(selectedParty.balance || 0, currency, ctx.lang)}
                  </span>
                </div>
              )}
              {!isPurchase &&
                selectedParty &&
                checkoutMethod === 'credit' &&
                Number(selectedParty.credit_limit || 0) > 0 &&
                round2(Number(selectedParty.balance || 0) + Math.max(0, finalTotal - paidNum)) > Number(selectedParty.credit_limit || 0) && (
                  <div className="px-3 py-2 rounded-[var(--r-sm)] bg-[var(--warning-soft)] border border-[var(--warning)]/35 text-[12px] font-bold text-[var(--warning)] tabular-nums">
                    تنبيه: يتجاوز الرصيد بعد الفاتورة الحد الائتماني ({formatMoney(selectedParty.credit_limit, currency, ctx.lang)})
                  </div>
                )}

              {/* Invoice Note */}
              <input
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="ابحث أو اكتب ملاحظة للفاتورة"
                className="w-full h-11 px-3 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border-strong)] text-[13px] text-[var(--tx)] placeholder:text-[var(--mu)] focus:outline-none focus:border-[var(--pri)]"
              />
            </div>

            {checkoutMethod === 'quote' && (
              <div className="px-3 py-2 rounded-[var(--r-sm)] bg-[var(--primary-soft)] border border-[var(--pri)]/30 text-[12.5px] font-bold text-[var(--pri)]">
                عرض سعر فقط — لا يؤثر على المخزون أو الحسابات.
              </div>
            )}
            </div>

            {/* Pinned Bottom Actions — always visible */}
            <div className="shrink-0 px-4 pt-2.5 pb-[max(0.85rem,env(safe-area-inset-bottom))] bg-[var(--card)] border-t border-[var(--bd)] space-y-2">
              {checkoutError && (
                <div className="px-3 py-2 rounded-[var(--r-sm)] bg-[var(--error-soft)] border border-[var(--er)]/35 text-[13px] font-bold text-[var(--er)]">
                  {checkoutError}
                </div>
              )}
              {!checkoutError && !isPurchase && !partyId && checkoutMethod === 'credit' && (
                <div className="px-3 py-2 rounded-[var(--r-sm)] bg-[var(--error-soft)] border border-[var(--er)]/35 text-[13px] font-bold text-[var(--er)]">
                  اختر العميل للبيع الآجل
                </div>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setCheckoutOpen(false)}
                  className="h-11 px-4 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--mu)] font-bold text-[13px] cursor-pointer active:bg-[var(--surface-hover)] shrink-0"
                >
                  تراجع
                </button>
                <button
                  type="button"
                  disabled={submitting || (checkoutMethod === 'quote' ? !canCreateQuote : !canPostInvoice)}
                  onClick={handleCheckoutSubmit}
                  className="flex-1 h-11 px-5 rounded-[var(--r-sm)] orvex-pri-grad font-bold text-[14.5px] cursor-pointer disabled:opacity-45"
                >
                  {submitting
                    ? 'جاري الحفظ...'
                    : checkoutMethod === 'quote'
                      ? isPurchase
                        ? 'حفظ كطلب شراء'
                        : 'حفظ كعرض سعر'
                      : !canPostInvoice
                        ? 'لا تملك صلاحية الترحيل'
                        : 'اعتماد وحفظ'}
                </button>
              </div>
              {!isPurchase && checkoutMethod !== 'quote' && (
                <div className={`grid gap-2 ${canCreateQuote ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  {canCreateQuote && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleQuickQuoteSave}
                      className="h-10 px-3 rounded-[var(--r-sm)] bg-[var(--primary-soft)] border border-[var(--pri)]/30 text-[var(--pri)] font-bold text-[12.5px] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <FileText className="w-4 h-4" />
                      <span>حفظ كعرض سعر</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleSaveAsDraft}
                    className="h-10 px-3 rounded-[var(--r-sm)] bg-[var(--warning-soft)] border border-[var(--warning)]/35 text-[var(--warning)] font-bold text-[12.5px] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Clock className="w-4 h-4" />
                    <span>{editingDraftId ? 'تحديث المعلقة' : 'حفظ كمعلقة'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== 6. ITEM EDIT MODAL (Screenshot 7) ==================== */}
      {editingLine && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-[var(--backdrop)] backdrop-blur-[1.5px]"
          onClick={() => setEditingIdx(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[420px] max-h-[90dvh] overflow-y-auto rounded-[var(--r-card)] bg-[var(--card)] border border-[var(--border-strong)] shadow-[var(--shadow-drawer)] p-4 space-y-3 orvex-sheet-enter"
          >
            {/* Header: Item Name */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--bd)]">
              <h2 className="text-[16px] font-bold text-[var(--tx)] truncate">
                {resolveLineName(editingLine, ctx.items)}
              </h2>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setEditingIdx(null)}
                className="w-8 h-8 rounded-[var(--r-xs)] text-[var(--mu)] inline-flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* سعر الشراء / البيع + مستويات التسعير 1، 2، 3 */}
            {!hidePrice && (
              <div className="grid grid-cols-12 items-center gap-2">
                <label className="col-span-3 text-[12.5px] font-bold text-[var(--tx)]">
                  {isPurchase ? 'سعر الشراء' : 'سعر البيع'}
                </label>
                <div className="col-span-4 flex items-center gap-1">
                  {([1, 2, 3] as const).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      disabled={priceLocked}
                      onClick={() => applyPriceTier(tier)}
                      className={`flex-1 h-10 rounded-[var(--r-xs)] border font-bold text-[13px] cursor-pointer transition-colors disabled:opacity-50 ${
                        editTier === tier
                          ? 'orvex-pri-grad border-[var(--pri)]'
                          : 'bg-[var(--surface-2)] border-[var(--border-strong)] text-[var(--tx)]'
                      }`}
                    >
                      {tier}
                    </button>
                  ))}
                </div>
                <div className="col-span-5">
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    disabled={priceLocked}
                    value={editPrice}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setEditPrice(e.target.value)}
                    className="w-full h-10 px-2 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border-strong)] text-center font-bold text-[15px] text-[var(--tx)] tabular-nums focus:outline-none focus:border-[var(--pri)] disabled:opacity-60"
                  />
                </div>
              </div>
            )}

            {/* الكمية + الإجمالي التلقائي */}
            <div className="grid grid-cols-12 items-center gap-2">
              <label className="col-span-3 text-[12.5px] font-bold text-[var(--tx)]">الكمية</label>
              <div className={hidePrice ? 'col-span-9' : 'col-span-4'}>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={0.01}
                  value={editQty}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setEditQty(e.target.value)}
                  className="w-full h-10 px-2 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border-strong)] text-center font-bold text-[15px] text-[var(--tx)] tabular-nums focus:outline-none focus:border-[var(--pri)]"
                />
              </div>
              {!hidePrice && (
                <div className="col-span-5 h-10 px-2 rounded-[var(--r-sm)] bg-[var(--primary-soft)] border border-[var(--pri)]/30 flex items-center justify-center font-bold text-[15px] text-[var(--pri)] tabular-nums">
                  {fmtCleanNum(editLineTotal)}
                </div>
              )}
            </div>

            {/* الوحدة */}
            <div className="grid grid-cols-12 items-center gap-2">
              <label className="col-span-3 text-[12.5px] font-bold text-[var(--tx)]">الوحدة</label>
              <div className="col-span-9">
                <select
                  aria-label="الوحدة"
                  value={`${editUnitName}|${editUnitFactor}`}
                  onChange={(e) => {
                    const [uName, uFac] = e.target.value.split('|');
                    handleEditUnitChange(uName || 'حبة', Number(uFac) || 1);
                  }}
                  className="w-full h-10 px-2.5 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border-strong)] text-[13px] font-bold text-[var(--tx)] focus:outline-none focus:border-[var(--pri)]"
                >
                  {unitOptions.map((u) => (
                    <option key={`${u.name}|${u.factor}`} value={`${u.name}|${u.factor}`}>
                      {u.name} (×{u.factor})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* الخصم + زر التبديل مبلغ ثابت / نسبة % */}
            <div className="grid grid-cols-12 items-center gap-2">
              <label className="col-span-3 text-[12.5px] font-bold text-[var(--tx)]">الخصم</label>
              <div className="col-span-4">
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={0}
                  disabled={priceLocked}
                  value={editDiscInput}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setEditDiscInput(e.target.value)}
                  className="w-full h-10 px-2 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border-strong)] text-center font-bold text-[15px] text-[var(--tx)] tabular-nums focus:outline-none focus:border-[var(--pri)] disabled:opacity-60"
                />
              </div>
              <div className="col-span-5">
                <button
                  type="button"
                  disabled={priceLocked}
                  onClick={() => setEditDiscType((t) => (t === 'percent' ? 'amount' : 'percent'))}
                  className="w-full h-10 px-2.5 rounded-[var(--r-sm)] border border-[var(--pri)]/35 bg-[var(--primary-soft)] text-[var(--pri)] font-bold text-[12.5px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <span>{editDiscType === 'percent' ? 'نسبة %' : `مبلغ (${currencyLabel})`}</span>
                </button>
              </div>
            </div>
            {priceLocked && (
              <div className="text-[11.5px] font-semibold text-[var(--mu)]">
                تم قفل تعديل السعر والخصم وفق صلاحيات البيع.
              </div>
            )}

            {/* ملاحظة للمنتج تظهر في الفاتورة + مسح باركود */}
            <div className="space-y-1.5 pt-1">
              <label className="block text-[12px] font-bold text-[var(--tx)]">
                ملاحظة للمنتج تظهر في الفاتورة
              </label>
              <div className="flex items-center gap-1.5">
                <div className="w-9 h-10 rounded-[var(--r-xs)] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--pri)] inline-flex items-center justify-center shrink-0">
                  <MessageSquareText className="w-4 h-4" />
                </div>
                <input
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="مثلاً: اللون | الرقم التسلسلي | الحجم"
                  className="flex-1 min-w-0 h-10 px-2.5 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border-strong)] text-[12.5px] text-[var(--tx)] placeholder:text-[var(--mu)] focus:outline-none focus:border-[var(--pri)]"
                />
                <button
                  type="button"
                  aria-label="مسح باركود للملاحظة"
                  onClick={() => setNoteCamOpen(true)}
                  className="w-10 h-10 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border-strong)] text-[var(--tx)] active:border-[var(--pri)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <ScanBarcode className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* الكمية المتوفرة */}
            <div className="grid grid-cols-12 items-center gap-2 pt-1">
              <span className="col-span-5 text-[12.5px] font-bold text-[var(--mu)]">الكمية المتوفرة</span>
              <div className="col-span-7 h-9 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--bd)] flex items-center justify-center font-bold text-[14px] text-[var(--tx)] tabular-nums">
                {editingItem?.is_service ? 'خدمة' : formatNum(editingItem?.stockQty ?? 0)}
              </div>
            </div>
            {!isPurchase &&
              !ctx.settings.allowNegativeStock &&
              !repId &&
              editingItem &&
              !editingItem.is_service &&
              editQtyNum * editUnitFactor > Number(editingItem.stockQty || 0) + 0.0001 && (
                <div className="px-2.5 py-1.5 rounded-[var(--r-xs)] bg-[var(--error-soft)] border border-[var(--er)]/30 text-[12px] font-bold text-[var(--er)] tabular-nums">
                  الكمية المطلوبة ({formatNum(editQtyNum * editUnitFactor)}) تتجاوز المتاح ({formatNum(editingItem.stockQty || 0)}).
                </div>
              )}

            {/* إلغاء المنتج من القائمة */}
            <button
              type="button"
              onClick={() => editingIdx !== null && removeLine(editingIdx)}
              className="w-full h-10 rounded-[var(--r-sm)] bg-[var(--error-soft)] border border-[var(--er)]/30 text-[var(--er)] font-bold text-[13px] inline-flex items-center justify-center gap-2 cursor-pointer active:opacity-80"
            >
              <XCircle className="w-4 h-4" />
              <span>إلغاء المنتج من القائمة</span>
            </button>

            {/* Bottom Buttons: متابعة / تراجع */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[var(--bd)]">
              <button
                type="button"
                onClick={() => setEditingIdx(null)}
                className="h-11 px-5 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--mu)] font-bold text-[13.5px] cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="button"
                onClick={saveItemEdit}
                className="h-11 px-6 rounded-[var(--r-sm)] orvex-pri-grad font-bold text-[14px] cursor-pointer"
              >
                متابعة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 7. QUICK ITEM PICKER SHEET ==================== */}
      {itemPickerOpen && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--backdrop)] backdrop-blur-[1px]"
          onClick={() => setItemPickerOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[460px] h-[82dvh] rounded-t-[24px] bg-[var(--card)] border-t border-x border-[var(--border-strong)] shadow-[var(--shadow-drawer)] flex flex-col orvex-sheet-enter"
          >
            <div className="p-3.5 border-b border-[var(--bd)] space-y-2.5 shrink-0">
              <div className="flex items-center justify-between">
                <h2 className="text-[15.5px] font-bold text-[var(--tx)]">قائمة الأصناف</h2>
                <button
                  type="button"
                  aria-label="إغلاق"
                  onClick={() => setItemPickerOpen(false)}
                  className="w-9 h-9 rounded-[var(--r-sm)] bg-[var(--surface-2)] text-[var(--mu)] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--mu)] absolute top-3 right-3 pointer-events-none" />
                <input
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="بحث باسم الصنف أو الباركود..."
                  className="w-full h-10 pr-9 pl-3 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--bd)] text-[13px] text-[var(--tx)] focus:outline-none focus:border-[var(--pri)]"
                />
              </div>
              {ctx.categories.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setPickerCatId('all')}
                    className={`h-8 px-3 rounded-[var(--r-xs)] text-[12.5px] font-bold whitespace-nowrap cursor-pointer ${
                      pickerCatId === 'all' ? 'orvex-pri-grad' : 'bg-[var(--surface-2)] text-[var(--mu)]'
                    }`}
                  >
                    الكل
                  </button>
                  {ctx.categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setPickerCatId(cat.id)}
                      className={`h-8 px-3 rounded-[var(--r-xs)] text-[12.5px] font-bold whitespace-nowrap cursor-pointer ${
                        pickerCatId === cat.id ? 'orvex-pri-grad' : 'bg-[var(--surface-2)] text-[var(--mu)]'
                      }`}
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3 grid grid-cols-2 gap-2 content-start pb-[max(1rem,env(safe-area-inset-bottom))]">
              {pickerItems.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => {
                    addItem(it);
                    ctx.notify(`تمت إضافة: ${it.name}`, 'ok');
                  }}
                  className="p-2.5 rounded-[var(--r-sm)] bg-[var(--surface-2)]/70 border border-[var(--bd)] active:border-[var(--pri)] active:bg-[var(--primary-soft)] text-start flex flex-col justify-between gap-1.5 cursor-pointer transition-colors"
                >
                  <div>
                    <div className="text-[13.5px] font-bold text-[var(--tx)] leading-snug line-clamp-2">{it.name}</div>
                    <div className="text-[12px] font-medium text-[var(--mu)] tabular-nums mt-0.5 truncate">
                      {it.barcode || it.sku || '—'}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-1 pt-1 border-t border-[var(--bd)]/70">
                    {!hidePrice && (
                      <span className="text-[13.5px] font-extrabold text-[var(--pri)] tabular-nums">
                        {formatNum(isPurchase ? it.cost : it.price)} {currencyLabel}
                      </span>
                    )}
                    <span className="text-[12px] font-semibold text-[var(--mu)] tabular-nums">
                      {it.is_service ? 'خدمة' : formatNum(it.stockQty)}
                    </span>
                  </div>
                </button>
              ))}
              {pickerItems.length === 0 && (
                <div className="col-span-2 py-12 text-center text-[14px] font-medium text-[var(--mu)]">
                  لا توجد أصناف مطابقة للبحث
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== 8. QUICK QUANTITY KEYPAD MODAL ==================== */}
      {qtyPadOpen && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--backdrop)] backdrop-blur-[1px]"
          onClick={() => setQtyPadOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[320px] rounded-[var(--r-card)] bg-[var(--card)] border border-[var(--border-strong)] shadow-[var(--shadow-drawer)] p-4 space-y-3 orvex-sheet-enter"
          >
            <div className="flex items-center justify-between">
              <div className="text-[15px] font-bold text-[var(--tx)]">
                {qtyPadTarget === 'last' && lines.length > 0 ? 'تعديل كمية آخر صنف' : 'تحديد الكمية القادمة'}
              </div>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setQtyPadOpen(false)}
                className="w-8 h-8 rounded-[var(--r-xs)] text-[var(--mu)] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {lines.length > 0 && (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setQtyPadTarget('last')}
                  className={`h-8 rounded-[var(--r-xs)] text-[12.5px] font-bold cursor-pointer ${
                    qtyPadTarget === 'last' ? 'orvex-pri-grad' : 'bg-[var(--surface-2)] text-[var(--mu)]'
                  }`}
                >
                  آخر صنف
                </button>
                <button
                  type="button"
                  onClick={() => setQtyPadTarget('next')}
                  className={`h-8 rounded-[var(--r-xs)] text-[12.5px] font-bold cursor-pointer ${
                    qtyPadTarget === 'next' ? 'orvex-pri-grad' : 'bg-[var(--surface-2)] text-[var(--mu)]'
                  }`}
                >
                  للصنف القادم
                </button>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="إنقاص"
                onClick={() => setQtyPadValue((v) => String(Math.max(0.5, round2((parseFloat(v) || 1) - 1))))}
                className="w-11 h-11 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--bd)] inline-flex items-center justify-center cursor-pointer"
              >
                <Minus className="w-4 h-4" />
              </button>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min={0.01}
                value={qtyPadValue}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setQtyPadValue(e.target.value)}
                className="flex-1 h-11 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--pri)] text-center font-extrabold text-[19px] text-[var(--pri)] tabular-nums focus:outline-none"
              />
              <button
                type="button"
                aria-label="زيادة"
                onClick={() => setQtyPadValue((v) => String(round2((parseFloat(v) || 0) + 1)))}
                className="w-11 h-11 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--bd)] inline-flex items-center justify-center cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            <div dir="ltr" className="grid grid-cols-3 gap-1.5">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '12', '.5'].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setQtyPadValue(n === '.5' ? '0.5' : n)}
                  className="h-10 rounded-[var(--r-xs)] bg-[var(--surface-2)] border border-[var(--bd)] active:bg-[var(--primary-soft)] font-bold text-[14px] text-[var(--tx)] tabular-nums cursor-pointer"
                >
                  {n}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setQtyPadOpen(false)}
                className="flex-1 h-10 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--mu)] font-bold text-[13px] cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={applyQtyPad}
                className="flex-1 h-10 rounded-[var(--r-sm)] orvex-pri-grad font-bold text-[13px] cursor-pointer"
              >
                تطبيق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 9. BARCODE SCANNERS ==================== */}
      <BarcodeScannerSheet
        open={camOpen}
        muteSound={ctx.settings.muteSounds}
        onDetected={(code) => {
          const q = code.trim().toLowerCase();
          const found = ctx.items.find(
            (it) => it.active !== 0 && ((it.barcode || '').toLowerCase() === q || (it.sku || '').toLowerCase() === q),
          );
          if (found) {
            addItem(found);
            ctx.notify(`تمت إضافة: ${found.name}`, 'ok');
          } else {
            setSearchQuery(code);
            ctx.notify(`لم يُعثر على صنف بالباركود: ${code}`, 'warn');
          }
        }}
        onClose={() => setCamOpen(false)}
      />

      <BarcodeScannerSheet
        open={noteCamOpen}
        muteSound={ctx.settings.muteSounds}
        onDetected={(code) => {
          const clean = code.trim();
          if (clean) {
            setEditNote((prev) => (prev.trim() ? `${prev.trim()} | ${clean}` : clean));
          }
        }}
        onClose={() => setNoteCamOpen(false)}
      />

      {/* ==================== 10. QUICK PARTY PICKER SHEET ==================== */}
      {partyPickerOpen && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--backdrop)] backdrop-blur-[1px]"
          onClick={() => setPartyPickerOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[460px] h-[72dvh] rounded-t-[24px] bg-[var(--card)] border-t border-x border-[var(--border-strong)] shadow-[var(--shadow-drawer)] flex flex-col orvex-sheet-enter"
          >
            <div className="p-3.5 border-b border-[var(--bd)] space-y-2.5 shrink-0">
              <div className="flex items-center justify-between">
                <h2 className="text-[15.5px] font-bold text-[var(--tx)]">{isPurchase ? 'اختيار المورد' : 'اختيار العميل'}</h2>
                <button
                  type="button"
                  aria-label="إغلاق"
                  onClick={() => setPartyPickerOpen(false)}
                  className="w-9 h-9 rounded-[var(--r-sm)] bg-[var(--surface-2)] text-[var(--mu)] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--mu)] absolute top-3 right-3 pointer-events-none" />
                <input
                  value={partyPickerSearch}
                  onChange={(e) => setPartyPickerSearch(e.target.value)}
                  placeholder={isPurchase ? 'ابحث باسم المورد أو الجوال...' : 'ابحث باسم العميل أو المحل أو الجوال...'}
                  className="w-full h-10 pr-9 pl-8 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--bd)] text-[13px] text-[var(--tx)] focus:outline-none focus:border-[var(--pri)]"
                />
                {partyPickerSearch && (
                  <button
                    type="button"
                    aria-label="مسح"
                    onClick={() => setPartyPickerSearch('')}
                    className="w-7 h-7 inline-flex items-center justify-center text-[var(--mu)] absolute left-1.5 top-1.5 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <div className="rounded-[var(--r-card)] bg-[var(--card)] border border-[var(--bd)] divide-y divide-[var(--bd)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => {
                    setPartyId('');
                    setCustomerSearch('');
                    setPartyPickerOpen(false);
                  }}
                  className={`w-full px-3.5 py-3 text-start flex items-center justify-between cursor-pointer transition-colors ${
                    !partyId
                      ? 'bg-[var(--primary-soft)] text-[var(--pri)]'
                      : 'bg-[var(--card)] text-[var(--tx)] active:bg-[var(--primary-soft)]/50'
                  }`}
                >
                  <span className="text-[14.5px] font-bold">{isPurchase ? 'مورد نقدي (عام)' : 'بدون عميل'}</span>
                  {!partyId && <span className="text-[12.5px] font-extrabold">محدد</span>}
                </button>

                {quickPickerParties.map((p) => {
                  const active = partyId === p.id;
                  const isDisabled = p.active === 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={isDisabled}
                      onClick={() => {
                        if (isDisabled) return;
                        setPartyId(p.id);
                        setCustomerSearch(p.name);
                        setPartyPickerOpen(false);
                      }}
                      className={`w-full px-3.5 py-3 text-start flex items-center justify-between gap-2.5 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                        active
                          ? 'bg-[var(--primary-soft)]'
                          : 'bg-[var(--card)] active:bg-[var(--primary-soft)]/50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[14.5px] font-bold text-[var(--tx)] truncate">
                          {p.shop_name || p.name}
                          {isDisabled ? ' — معطل' : ''}
                        </div>
                        <div className="text-[12.5px] font-medium text-[var(--mu)] truncate mt-0.5">
                          {p.shop_name && p.shop_name !== p.name ? `${p.name} · ` : ''}
                          {p.phone || 'بدون جوال'}
                        </div>
                      </div>
                      <div className="text-end shrink-0">
                        <div className="text-[14px] font-extrabold tabular-nums text-[var(--pri)]">
                          {formatMoney(p.balance, currency, ctx.lang)}
                        </div>
                      </div>
                    </button>
                  );
                })}

                {quickPickerParties.length === 0 && (
                  <div className="py-10 text-center text-[14px] font-medium text-[var(--mu)]">لا توجد نتائج مطابقة</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 9. PENDING DRAFTS SHEET ("معلقة") ==================== */}
      {draftsOpen && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--backdrop)] backdrop-blur-[1.5px]"
          onClick={() => setDraftsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[460px] max-h-[82dvh] rounded-t-[20px] bg-[var(--card)] border-t border-[var(--border-strong)] shadow-[var(--shadow-drawer)] flex flex-col overflow-hidden orvex-sheet-enter"
          >
            <div className="px-4 py-3 border-b border-[var(--bd)] flex items-center justify-between">
              <div className="font-extrabold text-[16px] text-[var(--tx)]">
                فواتير معلقة ({pendingSalesDrafts.length})
              </div>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setDraftsOpen(false)}
                className="w-9 h-9 rounded-full inline-flex items-center justify-center text-[var(--mu)] hover:bg-[var(--surface-2)] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              {pendingSalesDrafts.length === 0 ? (
                <div className="py-10 text-center text-[13.5px] font-medium text-[var(--mu)]">
                  لا توجد فواتير معلقة حالياً.
                </div>
              ) : (
                pendingSalesDrafts.map((d) => (
                  <div key={d.id} className="rounded-[14px] bg-[var(--surface-2)] border border-[var(--bd)] p-3 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-[14.5px] text-[var(--tx)] truncate">
                          {d.party_shop_name || d.party_name || 'بدون عميل'}
                        </div>
                        <div className="text-[12px] font-medium text-[var(--mu)] tabular-nums mt-0.5">
                          {d.code} · {formatDateAr(d.date, ctx.lang)}
                        </div>
                      </div>
                      <div className="font-extrabold text-[15px] text-[var(--pri)] tabular-nums shrink-0">
                        {formatMoney(d.total, d.currency || currency, ctx.lang)}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => loadDraftIntoComposer(d)}
                        className="h-9 rounded-[10px] bg-[var(--card)] border border-[var(--bd)] text-[var(--tx)] text-[12.5px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>تعديل</span>
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => postDraftNow(d)}
                        className="h-9 rounded-[10px] orvex-pri-grad text-[12.5px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>ترحيل</span>
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => setConfirmDeleteDraft(d)}
                        className="h-9 rounded-[10px] bg-[var(--error-soft)] border border-[var(--er)]/25 text-[var(--er)] text-[12.5px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirm delete pending draft */}
      {confirmDeleteDraft && (
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[var(--backdrop)] backdrop-blur-[1.5px]"
          onClick={() => !deletingDraftId && setConfirmDeleteDraft(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[360px] rounded-[16px] bg-[var(--card)] border border-[var(--border-strong)] shadow-[var(--shadow-drawer)] p-4 space-y-3"
          >
            <div className="font-extrabold text-[15.5px] text-[var(--tx)]">حذف الفاتورة المعلقة؟</div>
            <div className="text-[13px] text-[var(--mu)]">
              سيتم حذف ({confirmDeleteDraft.code}) نهائياً دون أي أثر على المخزون أو الحسابات.
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={Boolean(deletingDraftId)}
                onClick={() => setConfirmDeleteDraft(null)}
                className="flex-1 h-10 rounded-[10px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] font-bold text-[13px] cursor-pointer disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={Boolean(deletingDraftId)}
                onClick={async () => {
                  const target = confirmDeleteDraft;
                  if (deletingDraftId) return;
                  setDeletingDraftId(target.id);
                  try {
                    await ctx.deleteDraft(target.id);
                    if (editingDraftId === target.id) setEditingDraftId(null);
                    setConfirmDeleteDraft(null);
                    ctx.notify('تم حذف الفاتورة المعلقة', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر حذف المسودة', 'err');
                  } finally {
                    setDeletingDraftId(null);
                  }
                }}
                className="flex-1 h-10 rounded-[10px] bg-[var(--er)] text-white font-bold text-[13px] cursor-pointer disabled:opacity-50"
              >
                {deletingDraftId ? '...' : 'حذف'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 10. QUICK PRICE CHECK SHEET ==================== */}
      {priceCheckOpen && !hidePrice && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--backdrop)] backdrop-blur-[1.5px]"
          onClick={() => setPriceCheckOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[460px] max-h-[82dvh] rounded-t-[20px] bg-[var(--card)] border-t border-[var(--border-strong)] shadow-[var(--shadow-drawer)] flex flex-col overflow-hidden orvex-sheet-enter"
          >
            <div className="px-4 py-3 border-b border-[var(--bd)] flex items-center justify-between">
              <div className="font-extrabold text-[16px] text-[var(--tx)] inline-flex items-center gap-2">
                <Tag className="w-4 h-4 text-[var(--pri)]" />
                <span>فحص السعر السريع</span>
              </div>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setPriceCheckOpen(false)}
                className="w-9 h-9 rounded-full inline-flex items-center justify-center text-[var(--mu)] hover:bg-[var(--surface-2)] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 border-b border-[var(--bd)] flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[var(--mu)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  autoFocus
                  value={priceCheckQuery}
                  onChange={(e) => setPriceCheckQuery(e.target.value)}
                  placeholder="ابحث بالاسم أو الباركود"
                  className="w-full h-11 ps-9 pe-3 rounded-[10px] bg-[var(--surface-2)] border border-[var(--bd)] text-[14px] text-[var(--tx)] focus:outline-none focus:border-[var(--pri)]"
                />
              </div>
              <button
                type="button"
                aria-label="مسح الباركود"
                onClick={() => setPriceCheckCamOpen(true)}
                className="w-11 h-11 rounded-[10px] bg-[var(--primary-soft)] border border-[var(--pri)]/30 text-[var(--pri)] inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <ScanBarcode className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-[var(--bd)]">
              {priceCheckMatches.map((it) => (
                <div key={it.id} className="px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-[14.5px] text-[var(--tx)] truncate">{it.name}</div>
                    <div className="text-[12px] text-[var(--mu)] tabular-nums mt-0.5">
                      {it.barcode || it.sku || 'بدون باركود'} · المتاح: {formatNum(it.stockQty || 0)}
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className="font-extrabold text-[16px] text-[var(--pri)] tabular-nums">
                      {formatMoney(it.price || 0, currency, ctx.lang)}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        addItem(it);
                        setPriceCheckOpen(false);
                      }}
                      className="text-[11.5px] font-bold text-[var(--income)] underline cursor-pointer mt-0.5"
                    >
                      إضافة للفاتورة
                    </button>
                  </div>
                </div>
              ))}
              {priceCheckMatches.length === 0 && (
                <div className="py-10 text-center text-[13.5px] text-[var(--mu)]">لا يوجد صنف مطابق</div>
              )}
            </div>
          </div>
        </div>
      )}

      <BarcodeScannerSheet
        open={priceCheckCamOpen}
        title="مسح باركود لفحص السعر"
        onClose={() => setPriceCheckCamOpen(false)}
        onDetected={(code) => {
          setPriceCheckQuery(code);
          setPriceCheckCamOpen(false);
        }}
      />

      {/* ==================== 11. POST-SAVE SUCCESS SHEET (Print / Share / New Invoice) ==================== */}
      {savedDoc && (
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[var(--backdrop)] backdrop-blur-[1.5px]"
          style={{ height: 'var(--app-vvh, 100dvh)' }}
          onClick={() => {
            if (sharingDoc) return;
            setSavedDoc(null);
            setTimeout(() => searchInputRef.current?.focus(), 80);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[380px] max-h-[calc(var(--app-vvh,100dvh)-1.5rem)] overflow-y-auto rounded-[18px] bg-[var(--card)] border border-[var(--border-strong)] shadow-[var(--shadow-drawer)] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 text-center orvex-sheet-enter"
          >
            <div className="w-12 h-12 mx-auto rounded-full bg-[var(--success-soft)] text-[var(--ok)] inline-flex items-center justify-center">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <div className="font-extrabold text-[17px] text-[var(--tx)]">تم حفظ {savedKindLabel}</div>
              <div className="text-[13px] font-semibold text-[var(--mu)] tabular-nums">
                {savedDoc.code}
                {savedDoc.party_shop_name || savedDoc.party_name ? ` · ${savedDoc.party_shop_name || savedDoc.party_name}` : ''}
              </div>
              <div className="text-[22px] font-extrabold text-[var(--pri)] tabular-nums pt-1">
                {formatMoney(savedDoc.total, savedDoc.currency || currency, ctx.lang)}
              </div>
              {savedDoc.kind === 'quote' && (
                <div className="text-[11.5px] font-bold text-[var(--mu)]">
                  بدون أثر على المخزون أو الحسابات
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  const p = savedDoc.party_id ? ctx.parties.find((x) => x.id === savedDoc.party_id) || null : null;
                  printInvoiceHtml({ doc: savedDoc, settings: ctx.settings, party: p, lang: ctx.lang }).catch(() =>
                    ctx.notify('تعذر فتح الطباعة — استخدم زر مشاركة لتنزيل PDF', 'warn'),
                  );
                }}
                className="h-11 rounded-[12px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] font-bold text-[13.5px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4 text-[var(--pri)]" />
                <span>طباعة</span>
              </button>
              <button
                type="button"
                disabled={sharingDoc}
                onClick={() => handleShareSavedDoc(savedDoc)}
                className="h-11 rounded-[12px] bg-[var(--success-soft)] border border-[var(--ok)]/30 text-[var(--ok)] font-bold text-[13.5px] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Share2 className="w-4 h-4" />
                <span>{sharingDoc ? 'جاري التجهيز...' : 'مشاركة'}</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setSavedDoc(null);
                setTimeout(() => searchInputRef.current?.focus(), 80);
              }}
              className="w-full h-12 rounded-[12px] orvex-pri-grad font-extrabold text-[15px] inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>فاتورة جديدة</span>
            </button>
          </div>
        </div>
      )}
    </EntryScreenLayout>
  );
}
