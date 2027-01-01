import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ClipboardList,
  Clock,
  Edit3,
  FileText,
  Menu,
  MessageCircle,
  Mic,
  MicOff,
  Minus,
  PackagePlus,
  Plus,
  Printer,
  RotateCcw,
  Save,
  ScanBarcode,
  Search,
  Send,
  Share2,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx, DocRow, ItemRow, PartyRow } from '../lib/appTypes';
import { openDocShare } from '../lib/docShareBus';
import { printInvoiceHtml } from '../lib/exportPdfExcel';
import { formatDateAr, formatMoney, formatNum, getLocalToday, labelPayMethod } from '../lib/i18n';
import { useViewport } from '../lib/useViewport';
import { buildInvoiceWhatsAppText } from '../lib/whatsapp';
import { BarcodeScannerSheet } from './BarcodeScannerSheet';
import { EntryScreenLayout } from './EntryScreenLayout';
import { BottomSheet, ConfirmSheet, EmptyState, btnEmerald, btnPrimary, btnSecondary, inputCls } from './UiPrimitives';
import type { SalesDraftLine } from './SalesInvoiceScreen';

interface PurchaseInvoiceScreenProps {
  ctx: AppCtx;
  partyId: string;
  setPartyId: React.Dispatch<React.SetStateAction<string>>;
  docDate: string;
  setDocDate: React.Dispatch<React.SetStateAction<string>>;
  supplierInvoiceNo: string;
  setSupplierInvoiceNo: React.Dispatch<React.SetStateAction<string>>;
  discountType: 'amount' | 'percent';
  setDiscountType: React.Dispatch<React.SetStateAction<'amount' | 'percent'>>;
  discountValue: number;
  setDiscountValue: React.Dispatch<React.SetStateAction<number>>;
  payMethod: 'cash' | 'credit' | 'bank' | 'card' | 'partial';
  setPayMethod: React.Dispatch<React.SetStateAction<'cash' | 'credit' | 'bank' | 'card' | 'partial'>>;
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

type ModalPayMode = 'cash' | 'bank' | 'card' | 'credit';

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function PurchaseInvoiceScreen({
  ctx,
  partyId,
  setPartyId,
  docDate,
  setDocDate,
  supplierInvoiceNo,
  setSupplierInvoiceNo,
  discountType,
  setDiscountType,
  discountValue,
  setDiscountValue,
  payMethod,
  setPayMethod,
  paidAmount,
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
}: PurchaseInvoiceScreenProps) {
  const { keyboardOpen } = useViewport();
  const curr = currency || ctx.settings.currency || 'SAR';
  const suppliers = useMemo(() => ctx.parties.filter((p) => p.type === 'supplier'), [ctx.parties]);
  const selectedSupplier = useMemo(() => suppliers.find((p) => p.id === partyId) || null, [suppliers, partyId]);

  const draftPurchases = useMemo(
    () => ctx.docs.filter((d) => d.kind === 'purchase' && d.status === 'draft'),
    [ctx.docs],
  );
  const postedPurchases = useMemo(
    () => ctx.docs.filter((d) => d.kind === 'purchase' && d.status === 'posted').slice(0, 40),
    [ctx.docs],
  );
  const purchaseOrders = useMemo(
    () => ctx.docs.filter((d) => d.kind === 'order'),
    [ctx.docs],
  );
  const linkedOrder = useMemo(
    () => (origDocId ? purchaseOrders.find((o) => o.id === origDocId) || null : null),
    [origDocId, purchaseOrders],
  );

  // Locate cash (1000) and bank (1010) account IDs for partial payments
  const bankAccId = useMemo(() => {
    const found = (ctx.accounting?.accounts || []).find((a) => a.code === '1010');
    return found?.id || null;
  }, [ctx.accounting?.accounts]);
  const cashAccId = useMemo(() => {
    const defaultCode = ctx.settings.defaultCashAccountCode || '1000';
    const accs = ctx.accounting?.accounts || [];
    const found = accs.find((a) => a.code === defaultCode) || accs.find((a) => a.code === '1000');
    return found?.id || null;
  }, [ctx.accounting?.accounts, ctx.settings.defaultCashAccountCode]);

  // Auto invoice number preview
  const nextAutoNo = useMemo(() => {
    if (editingDraftId) {
      const existing = ctx.docs.find((d) => d.id === editingDraftId);
      if (existing?.code) return existing.code;
    }
    const prefix = ctx.settings.docPrefixes?.purchase || 'PUR';
    const seq = ctx.docs.filter((d) => d.kind === 'purchase' && d.status !== 'draft').length + 1;
    return `${prefix}-${String(seq).padStart(4, '0')}`;
  }, [ctx.docs, ctx.settings.docPrefixes, editingDraftId]);

  // Local UI state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [voiceActive, setVoiceActive] = useState(false);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  // Modals / Sheets
  const [menuOpen, setMenuOpen] = useState(false);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [modalPayMode, setModalPayMode] = useState<ModalPayMode>('cash');
  const [paidInput, setPaidInput] = useState('');
  const [paidManuallyEdited, setPaidManuallyEdited] = useState(false);
  const [discInput, setDiscInput] = useState('');
  const [supplierSearch, setSupplierSearch] = useState('');
  const [supplierListOpen, setSupplierListOpen] = useState(false);
  const [addSupplierOpen, setAddSupplierOpen] = useState(false);
  const [newSupName, setNewSupName] = useState('');
  const [newSupPhone, setNewSupPhone] = useState('');
  const [newSupTaxNo, setNewSupTaxNo] = useState('');
  const [savingSupplier, setSavingSupplier] = useState(false);

  const [editingLineIdx, setEditingLineIdx] = useState<number | null>(null);
  const [editCost, setEditCost] = useState('');
  const [editQty, setEditQty] = useState('');
  const [editDiscount, setEditDiscount] = useState('');
  const [pendingOpen, setPendingOpen] = useState(false);
  const [reprintOpen, setReprintOpen] = useState(false);
  const [editPickOpen, setEditPickOpen] = useState(false);
  const [importOrderOpen, setImportOrderOpen] = useState(false);
  const [quickItemOpen, setQuickItemOpen] = useState(false);
  const [newItemName, setNewItemName] = useState('');
  const [newItemBarcode, setNewItemBarcode] = useState('');
  const [newItemUnit, setNewItemUnit] = useState('حبة');
  const [newItemCost, setNewItemCost] = useState('');
  const [newItemPrice, setNewItemPrice] = useState('');
  const [savingItem, setSavingItem] = useState(false);
  const [savedDoc, setSavedDoc] = useState<DocRow | null>(null);
  const [deletingDraftId, setDeletingDraftId] = useState<string | null>(null);
  const [pendingDeleteDraft, setPendingDeleteDraft] = useState<{ id: string; code: string } | null>(null);

  // Ensure fresh new invoice starts on local device date (Saudi/device timezone)
  useEffect(() => {
    if (!editingDraftId && lines.length === 0) {
      setDocDate(getLocalToday());
    }
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Totals calculation matching server computeTotals exactly (including invoice discount)
  const totals = useMemo(() => {
    const grossSub = round2(lines.reduce((s, l) => s + Number(l.qty || 0) * Number(l.price || 0) - Number(l.discount || 0), 0));
    const qtySum = round2(lines.reduce((s, l) => s + Number(l.qty || 0), 0));
    const rawVal = Math.max(0, Number(discountValue || 0));
    let discountAmount = 0;
    if (grossSub > 0 && rawVal > 0) {
      if (discountType === 'percent') {
        discountAmount = round2((grossSub * Math.min(100, rawVal)) / 100);
      } else {
        discountAmount = round2(Math.min(rawVal, grossSub));
      }
    }
    const sub = round2(Math.max(0, grossSub - discountAmount));
    const rate = !ctx.settings.taxEnabled || taxKind === 'zero' || taxKind === 'exempt' ? 0 : Number(ctx.settings.taxRate ?? 15);
    let tax = 0;
    let total = sub;
    if (rate > 0) {
      if (taxMode === 'inclusive') {
        tax = round2(sub - sub / (1 + rate / 100));
        total = sub;
      } else {
        tax = round2((sub * rate) / 100);
        total = round2(sub + tax);
      }
    }
    return { grossSub, discountAmount, sub, tax, total, qtySum, rate };
  }, [lines, discountType, discountValue, ctx.settings.taxEnabled, ctx.settings.taxRate, taxKind, taxMode]);

  // Keep paid amount auto-synced in the Save modal when user hasn't manually overridden it and autoFillPaidAmount is enabled
  useEffect(() => {
    if (!saveModalOpen || paidManuallyEdited) return;
    if (modalPayMode === 'credit') {
      setPaidInput('0');
      setPaidAmount(0);
    } else if (ctx.settings.autoFillPaidAmount === false) {
      setPaidInput('');
      setPaidAmount(0);
    } else {
      setPaidInput(totals.total.toFixed(2));
      setPaidAmount(totals.total);
    }
  }, [saveModalOpen, modalPayMode, totals.total, paidManuallyEdited, setPaidAmount, ctx.settings.autoFillPaidAmount]);

  const numericPaid = useMemo(() => {
    const p = Number(paidInput);
    if (!Number.isFinite(p) || p < 0) return 0;
    return round2(Math.min(p, totals.total));
  }, [paidInput, totals.total]);

  const remainingAmount = useMemo(() => round2(Math.max(0, totals.total - numericPaid)), [totals.total, numericPaid]);
  const isPartialNow = numericPaid > 0 && remainingAmount > 0;
  const creditBlockedOnCashSupplier = remainingAmount > 0 && !partyId;

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ctx.items.slice(0, 12);
    return ctx.items
      .filter((it) => {
        const name = (it.name || '').toLowerCase();
        const barcode = (it.barcode || '').toLowerCase();
        const sku = (it.sku || '').toLowerCase();
        return name.includes(q) || barcode.includes(q) || sku.includes(q);
      })
      .slice(0, 20);
  }, [ctx.items, searchQuery]);

  const filteredSuppliers = useMemo(() => {
    const q = supplierSearch.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter(
      (s) =>
        (s.name || '').toLowerCase().includes(q) ||
        (s.shop_name || '').toLowerCase().includes(q) ||
        (s.phone || '').toLowerCase().includes(q),
    );
  }, [suppliers, supplierSearch]);

  const addItemLine = (item: ItemRow) => {
    const unitCost = round2(Number(item.cost || 0) > 0 ? Number(item.cost) : Number(item.price || 0));
    const allowDup = Boolean(ctx.settings.allowDuplicateLines);
    setLines((prev) => {
      const idx = allowDup ? -1 : prev.findIndex((l) => l.itemId === item.id && Number(l.unitFactor || 1) === 1);
      if (idx >= 0) {
        const next = [...prev];
        const row = next[idx];
        const newQty = round2(Number(row.qty || 0) + 1);
        next[idx] = {
          ...row,
          qty: newQty,
          total: round2(newQty * Number(row.price || 0) - Number(row.discount || 0)),
        };
        return next;
      }
      return [
        ...prev,
        {
          itemId: item.id,
          name: item.name,
          itemName: item.name,
          barcode: item.barcode || '',
          qty: 1,
          unitFactor: 1,
          unitName: item.unit_name || 'حبة',
          price: unitCost,
          discount: 0,
          condition: 'good',
          total: unitCost,
        },
      ];
    });
    setSearchQuery('');
    setSearchFocused(false);
  };

  const handleBarcodeMatch = (codeRaw: string) => {
    const code = codeRaw.trim();
    if (!code) return false;
    const match = ctx.items.find(
      (it) =>
        (it.barcode || '').trim().toLowerCase() === code.toLowerCase() ||
        (it.sku || '').trim().toLowerCase() === code.toLowerCase(),
    );
    if (match) {
      addItemLine(match);
      ctx.notify(`تمت إضافة: ${match.name}`, 'ok');
      return true;
    }
    ctx.notify('لم يُعثر على صنف بهذا الباركود', 'warn');
    return false;
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    const exactBarcode = ctx.items.find(
      (it) => (it.barcode || '').trim().toLowerCase() === q.toLowerCase() || (it.sku || '').trim().toLowerCase() === q.toLowerCase(),
    );
    if (exactBarcode) {
      addItemLine(exactBarcode);
      return;
    }
    if (filteredItems.length === 1) {
      addItemLine(filteredItems[0]);
    }
  };

  const toggleVoiceSearch = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      ctx.notify('البحث الصوتي غير مدعوم في هذا المتصفح', 'warn');
      return;
    }
    if (voiceActive && recognitionRef.current) {
      recognitionRef.current.stop();
      setVoiceActive(false);
      return;
    }
    const rec = new SR();
    rec.lang = 'ar-SA';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const spoken = ev.results?.[0]?.[0]?.transcript?.trim() || '';
      if (spoken) {
        setSearchQuery(spoken);
        setSearchFocused(true);
      }
    };
    rec.onerror = () => setVoiceActive(false);
    rec.onend = () => setVoiceActive(false);
    recognitionRef.current = rec;
    setVoiceActive(true);
    try {
      rec.start();
    } catch {
      setVoiceActive(false);
    }
  };

  const openEditLine = (idx: number) => {
    const row = lines[idx];
    if (!row) return;
    setEditingLineIdx(idx);
    setEditCost(String(row.price ?? 0));
    setEditQty(String(row.qty ?? 1));
    setEditDiscount(String(row.discount ?? 0));
  };

  const saveEditedLine = () => {
    if (editingLineIdx === null) return;
    const cost = Math.max(0, Number(editCost) || 0);
    const qty = Math.max(0.01, Number(editQty) || 1);
    const disc = Math.max(0, Number(editDiscount) || 0);
    setLines((prev) => {
      const next = [...prev];
      const cur = next[editingLineIdx];
      if (!cur) return prev;
      next[editingLineIdx] = {
        ...cur,
        price: round2(cost),
        qty: round2(qty),
        discount: round2(disc),
        total: round2(Math.max(0, qty * cost - disc)),
      };
      return next;
    });
    setEditingLineIdx(null);
  };

  const removeLine = (idx: number) => {
    setLines((prev) => prev.filter((_, i) => i !== idx));
    if (editingLineIdx === idx) setEditingLineIdx(null);
  };

  const resetInvoice = () => {
    setLines([]);
    setPartyId('');
    setSupplierInvoiceNo('');
    setDiscountType('amount');
    setDiscountValue(0);
    setDiscInput('');
    setPaidInput('');
    setPaidAmount(0);
    setPaidManuallyEdited(false);
    setModalPayMode('cash');
    setPayMethod('cash');
    setMemo('');
    setEditingDraftId(null);
    setOrigDocId?.('');
    setDocDate(getLocalToday());
  };

  const openSaveModal = () => {
    if (lines.length === 0) {
      ctx.notify('أضف صنفاً واحداً على الأقل قبل الحفظ', 'warn');
      return;
    }
    const initMode: ModalPayMode =
      payMethod === 'bank' ? 'bank' : payMethod === 'card' ? 'card' : payMethod === 'credit' ? 'credit' : 'cash';
    setModalPayMode(initMode);
    if (payMethod === 'partial' && paidAmount > 0 && paidAmount < totals.total) {
      setPaidManuallyEdited(true);
      setPaidInput(round2(paidAmount).toFixed(2));
    } else if (initMode === 'credit') {
      setPaidManuallyEdited(false);
      setPaidInput('0');
    } else if (ctx.settings.autoFillPaidAmount === false) {
      setPaidManuallyEdited(false);
      setPaidInput('');
    } else {
      setPaidManuallyEdited(false);
      setPaidInput(totals.total.toFixed(2));
    }
    setDiscInput(discountValue > 0 ? String(discountValue) : '');
    setSupplierSearch(selectedSupplier ? selectedSupplier.shop_name || selectedSupplier.name : '');
    setSupplierListOpen(false);
    setSaveModalOpen(true);
  };

  const handleSelectModalPayMode = (mode: ModalPayMode) => {
    setModalPayMode(mode);
    setPaidManuallyEdited(false);
    if (mode === 'credit') {
      setPaidInput('0');
      setPaidAmount(0);
      setPayMethod('credit');
    } else if (ctx.settings.autoFillPaidAmount === false) {
      setPaidInput('');
      setPaidAmount(0);
      setPayMethod(mode);
    } else {
      setPaidInput(totals.total.toFixed(2));
      setPaidAmount(totals.total);
      setPayMethod(mode);
    }
  };

  const handleDiscountInputChange = (raw: string) => {
    setDiscInput(raw);
    const val = Math.max(0, Number(raw) || 0);
    setDiscountValue(discountType === 'percent' ? Math.min(100, val) : val);
  };

  const handleToggleDiscountType = (nextType: 'amount' | 'percent') => {
    if (nextType === discountType) return;
    setDiscountType(nextType);
    const curVal = Math.max(0, Number(discInput) || 0);
    if (nextType === 'percent' && curVal > 100) {
      setDiscInput('100');
      setDiscountValue(100);
    } else {
      setDiscountValue(curVal);
    }
  };

  const buildPayload = () => {
    const resolvedPayMethod: 'cash' | 'bank' | 'card' | 'credit' | 'partial' =
      remainingAmount === 0
        ? modalPayMode === 'credit'
          ? 'cash'
          : modalPayMode
        : numericPaid === 0
          ? 'credit'
          : 'partial';

    // Link bank 1010 for transfer/card (including paid portion of partial payment when transfer/card was selected)
    const isBankBacked = modalPayMode === 'bank' || modalPayMode === 'card';
    const accountId =
      resolvedPayMethod === 'credit'
        ? null
        : isBankBacked
          ? bankAccId
          : cashAccId;

    return {
      id: editingDraftId || undefined,
      kind: 'purchase',
      date: docDate || getLocalToday(),
      partyId: partyId || null,
      supplierInvoiceNo: supplierInvoiceNo.trim(),
      payMethod: resolvedPayMethod,
      paid: resolvedPayMethod === 'partial' ? numericPaid : resolvedPayMethod === 'credit' ? 0 : numericPaid,
      accountId,
      currency: curr,
      exchangeRate,
      taxMode,
      taxKind,
      discountType,
      discountValue: round2(Number(discountValue || 0)),
      discountAmount: totals.discountAmount,
      origDocId: origDocId || null,
      memo: memo.trim(),
      lines: lines.map((l) => ({
        itemId: l.itemId,
        name: l.name || l.itemName || '',
        barcode: l.barcode || '',
        qty: Number(l.qty || 1),
        unitFactor: Number(l.unitFactor || 1),
        unitName: l.unitName || 'حبة',
        price: Number(l.price || 0),
        discount: Number(l.discount || 0),
        condition: l.condition || 'good',
      })),
    };
  };

  const handleSaveDraft = async () => {
    if (submitting) return;
    if (lines.length === 0) {
      ctx.notify('أضف صنفاً واحداً على الأقل لتعليق الفاتورة', 'warn');
      return;
    }
    setSubmitting(true);
    try {
      const payload = buildPayload();
      const draftRes = await apiFetch<{ doc: DocRow }>(
        editingDraftId ? `/api/docs/${editingDraftId}` : '/api/docs/draft',
        {
          method: editingDraftId ? 'PUT' : 'POST',
          body: JSON.stringify(payload),
        },
      );
      await ctx.refreshAll();
      setSaveModalOpen(false);
      ctx.notify(`تم تعليق الفاتورة (${draftRes.doc.code})`, 'ok');
      resetInvoice();
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تعليق الفاتورة', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePostPurchase = async () => {
    if (submitting) return;
    if (lines.length === 0) {
      ctx.notify('أضف صنفاً واحداً على الأقل قبل المتابعة', 'warn');
      return;
    }
    if (ctx.settings.autoFillPaidAmount === false && modalPayMode !== 'credit') {
      if (paidInput.trim() === '' || (totals.total > 0 && numericPaid <= 0)) {
        ctx.notify('أدخل المبلغ المدفوع قبل الحفظ — لا يُرحّل الدفع النقدي بمبلغ فارغ', 'warn');
        return;
      }
    }
    if (creditBlockedOnCashSupplier) {
      ctx.notify('وجود باقٍ أو دفع آجل يتطلب اختيار مورد مسجل', 'warn');
      return;
    }
    setSubmitting(true);
    try {
      const payload = buildPayload();
      const res = (await ctx.postDoc(payload)) as {
        doc?: DocRow;
        error?: string;
        pendingApproval?: boolean;
        queuedOffline?: boolean;
      } | null;
      if (res?.error) {
        ctx.notify(res.error, 'warn');
        return;
      }
      setSaveModalOpen(false);
      if (res?.pendingApproval || res?.queuedOffline) {
        resetInvoice();
        return;
      }
      if (res?.doc) {
        setSavedDoc(res.doc);
        ctx.notify(`تم حفظ فاتورة الشراء ${res.doc.code}`, 'ok');
      } else {
        resetInvoice();
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ فاتورة الشراء', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const loadDraftIntoComposer = (d: DocRow) => {
    try {
      const parsed = JSON.parse(d.lines_json || '[]') as SalesDraftLine[];
      setLines(
        parsed.map((l) => ({
          ...l,
          qty: Number(l.qty || 1),
          price: Number(l.price || 0),
          discount: Number(l.discount || 0),
          unitFactor: Number(l.unitFactor || 1),
          unitName: l.unitName || 'حبة',
          condition: l.condition || 'good',
          total: round2(Number(l.qty || 1) * Number(l.price || 0) - Number(l.discount || 0)),
        })),
      );
    } catch {
      setLines([]);
    }
    setEditingDraftId(d.id);
    setOrigDocId?.(d.orig_doc_id || '');
    setPartyId(d.party_id || '');
    setDocDate(d.date || getLocalToday());
    setSupplierInvoiceNo(d.supplier_invoice_no || '');
    setDiscountType(d.discount_type === 'percent' ? 'percent' : 'amount');
    setDiscountValue(Number(d.discount_value || 0));
    setDiscInput(Number(d.discount_value || 0) > 0 ? String(d.discount_value) : '');
    const pm = (d.pay_method as 'cash' | 'bank' | 'card' | 'credit' | 'partial') || 'cash';
    setPayMethod(pm);
    if (pm === 'partial') {
      setPaidAmount(Number(d.paid || 0));
    }
    setMemo(d.memo || '');
    setPendingOpen(false);
    setEditPickOpen(false);
    ctx.notify(`تم تحميل المسودة ${d.code} للتعديل`, 'ok');
  };

  const handleDeleteDraft = async (id: string) => {
    setDeletingDraftId(id);
    try {
      await ctx.deleteDraft(id);
      if (editingDraftId === id) resetInvoice();
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر حذف المسودة', 'err');
    } finally {
      setDeletingDraftId(null);
    }
  };

  const importFromOrder = (order: DocRow) => {
    try {
      const parsed = JSON.parse(order.lines_json || '[]') as SalesDraftLine[];
      setLines(
        parsed.map((l) => ({
          ...l,
          qty: Number(l.qty || 1),
          price: Number(l.price || 0),
          discount: Number(l.discount || 0),
          unitFactor: Number(l.unitFactor || 1),
          unitName: l.unitName || 'حبة',
          condition: 'good',
          total: round2(Number(l.qty || 1) * Number(l.price || 0) - Number(l.discount || 0)),
        })),
      );
      setPartyId(order.party_id || '');
      setOrigDocId?.(order.id);
      setMemo(`استيراد من طلب شراء ${order.code}`);
      setImportOrderOpen(false);
      ctx.notify(`تم استيراد أصناف طلب الشراء ${order.code}`, 'ok');
    } catch {
      ctx.notify('تعذر قراءة بنود طلب الشراء', 'err');
    }
  };

  const handleQuickAddItem = async () => {
    if (!newItemName.trim()) {
      ctx.notify('أدخل اسم المنتج أولاً', 'warn');
      return;
    }
    setSavingItem(true);
    try {
      const res = await apiFetch<{ item: ItemRow }>('/api/inventory/items', {
        method: 'POST',
        body: JSON.stringify({
          name: newItemName.trim(),
          barcode: newItemBarcode.trim(),
          unitName: newItemUnit.trim() || 'حبة',
          cost: Math.max(0, Number(newItemCost) || 0),
          price: Math.max(0, Number(newItemPrice) || Number(newItemCost) || 0),
        }),
      });
      await ctx.refreshAll();
      if (res.item) addItemLine(res.item);
      setQuickItemOpen(false);
      setNewItemName('');
      setNewItemBarcode('');
      setNewItemUnit('حبة');
      setNewItemCost('');
      setNewItemPrice('');
      ctx.notify('تمت إضافة المنتج وإدراجه في الفاتورة', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر إضافة المنتج', 'err');
    } finally {
      setSavingItem(false);
    }
  };

  const handleQuickAddSupplier = async () => {
    if (!newSupName.trim()) {
      ctx.notify('أدخل اسم المورد أولاً', 'warn');
      return;
    }
    setSavingSupplier(true);
    try {
      const clientId =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `sup-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const res = await apiFetch<{ party?: PartyRow; id?: string; queuedOffline?: boolean }>('/api/parties', {
        method: 'POST',
        tenantId: ctx.user.tenantId,
        userId: ctx.user.id,
        offlineLabel: `إضافة مورد: ${newSupName.trim()}`,
        body: JSON.stringify({
          clientId,
          type: 'supplier',
          name: newSupName.trim(),
          shopName: newSupName.trim(),
          phone: newSupPhone.trim(),
          taxNo: newSupTaxNo.trim(),
        }),
      });
      await ctx.refreshAll();
      const createdId = res.party?.id || res.id || (res.queuedOffline ? clientId : undefined);
      if (createdId) {
        setPartyId(createdId);
        setSupplierSearch(newSupName.trim());
      }
      setAddSupplierOpen(false);
      setSupplierListOpen(false);
      setNewSupName('');
      setNewSupPhone('');
      setNewSupTaxNo('');
      ctx.notify(
        res.queuedOffline
          ? 'تم حفظ المورد محلياً في طابور المزامنة وربطه بالفاتورة'
          : 'تمت إضافة المورد وربطه بالفاتورة',
        res.queuedOffline ? 'warn' : 'ok',
      );
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر إضافة المورد', 'err');
    } finally {
      setSavingSupplier(false);
    }
  };

  const handlePrintDoc = async (d: DocRow) => {
    try {
      const party = d.party_id ? ctx.parties.find((p) => p.id === d.party_id) || null : null;
      const ok = await printInvoiceHtml({ doc: d, settings: ctx.settings, party, lang: ctx.lang });
      if (!ok) {
        ctx.notify('إذا لم تظهر نافذة الطباعة اضغط «مشاركة» لتنزيل PDF', 'warn');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر فتح الطباعة', 'err');
    }
  };

  const handleShareWhatsApp = (d: DocRow) => {
    const party = d.party_id ? ctx.parties.find((p) => p.id === d.party_id) || null : null;
    openDocShare(d, party);
  };

  // ==================== RENDER (Unified EntryScreenLayout 100dvh) ====================
  return (
    <EntryScreenLayout
      header={
        <div
          className={`flex items-center justify-between px-3 bg-[var(--surface)] border-b border-[var(--border)] transition-all duration-150 ${
            keyboardOpen ? 'py-1' : 'py-2 pt-[max(0.5rem,env(safe-area-inset-top))]'
          }`}
        >
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="قائمة المشتريات"
            className={`relative rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-center text-[var(--text)] active:scale-95 transition ${
              keyboardOpen ? 'w-8 h-8' : 'w-10 h-10'
            }`}
          >
            <Menu className={keyboardOpen ? 'w-4 h-4' : 'w-5 h-5'} />
            {draftPurchases.length > 0 && (
              <span className="absolute -top-1 -end-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--warning)] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                {draftPurchases.length}
              </span>
            )}
          </button>

          <div className="text-center min-w-0">
            <h1 className={`${keyboardOpen ? 'text-[14.5px]' : 'text-[17px]'} font-bold text-[var(--text)] leading-tight truncate`}>
              {editingDraftId ? 'تعديل مسودة شراء' : 'المشتريات'}
            </h1>
          </div>

          <button
            type="button"
            onClick={() => ctx.goBack()}
            aria-label="رجوع"
            className={`rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-center text-[var(--text)] active:scale-95 transition ${
              keyboardOpen ? 'w-8 h-8' : 'w-10 h-10'
            }`}
          >
            <ChevronLeft className={keyboardOpen ? 'w-4 h-4' : 'w-5 h-5'} />
          </button>
        </div>
      }
      metaRow={
        <div
          className={`flex items-center gap-1.5 px-3 bg-[var(--surface)] border-b border-[var(--border)] transition-all duration-150 ${
            keyboardOpen ? 'py-1' : 'py-1.5'
          }`}
        >
          <div
            className={`flex-1 min-w-0 flex items-center justify-between gap-1.5 px-2 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border)] ${
              keyboardOpen ? 'h-7' : 'h-9'
            }`}
          >
            <span className={`${keyboardOpen ? 'text-[10px]' : 'text-[11px]'} font-semibold text-[var(--text-muted)] shrink-0`}>
              {keyboardOpen ? '#' : 'رقم الفاتورة'}
            </span>
            <span className={`${keyboardOpen ? 'text-[11px]' : 'text-[12.5px]'} font-bold font-mono-num text-[var(--brand)] truncate`}>
              {nextAutoNo}
            </span>
          </div>

          <label
            className={`flex-1 min-w-0 flex items-center justify-between gap-1 px-2 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border)] ${
              keyboardOpen ? 'h-7' : 'h-9'
            }`}
          >
            {!keyboardOpen && <span className="text-[11px] font-semibold text-[var(--text-muted)] shrink-0">التاريخ</span>}
            <input
              type="date"
              value={docDate}
              onChange={(e) => setDocDate(e.target.value)}
              className={`bg-transparent font-mono-num font-semibold text-[var(--text)] outline-none w-full min-w-0 ${
                keyboardOpen ? 'text-[11px] text-center' : 'text-[12px] text-end'
              }`}
            />
          </label>
        </div>
      }
      toolbar={
        <div className={`relative px-3 bg-[var(--surface)] border-b border-[var(--border)] ${keyboardOpen ? 'py-1.5' : 'py-2'}`}>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              aria-label="مسح الباركود"
              className={`${keyboardOpen ? 'w-9 h-9' : 'w-10 h-10'} shrink-0 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-center text-[var(--brand)] active:scale-95 transition`}
            >
              <ScanBarcode className={keyboardOpen ? 'w-4 h-4' : 'w-5 h-5'} />
            </button>

            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                onKeyDown={handleSearchKeyDown}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchFocused(true);
                }}
                placeholder="ابحث عن منتج أو باركود"
                className={`w-full ${keyboardOpen ? 'h-9' : 'h-10'} ps-8 pe-7 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] text-[13px] text-[var(--text)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--brand)]`}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 -translate-y-1/2 end-2 text-[var(--text-muted)]"
                  aria-label="مسح البحث"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={toggleVoiceSearch}
              aria-label="بحث صوتي"
              className={`${keyboardOpen ? 'w-9 h-9' : 'w-10 h-10'} shrink-0 rounded-[var(--r-sm)] border flex items-center justify-center active:scale-95 transition ${
                voiceActive
                  ? 'border-[var(--expense)] bg-[var(--expense)]/15 text-[var(--expense)]'
                  : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]'
              }`}
            >
              {voiceActive ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={openSaveModal}
              aria-label="حفظ الفاتورة"
              className={`${keyboardOpen ? 'h-9 px-2.5' : 'h-10 px-3'} shrink-0 rounded-[var(--r-sm)] bg-[var(--brand)] text-white text-[13px] font-bold flex items-center gap-1.5 shadow-sm active:scale-95 transition`}
            >
              <Save className="w-4 h-4" />
              <span>حفظ</span>
            </button>
          </div>

          {/* Live Search Results Dropdown */}
          {searchFocused && filteredItems.length > 0 && (
            <div className="absolute left-3 right-3 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface)] shadow-xl divide-y divide-[var(--border)]">
              {filteredItems.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    addItemLine(it);
                  }}
                  className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-start hover:bg-[var(--surface-2)] active:bg-[var(--primary-soft)]"
                >
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-[var(--text)] truncate">{it.name}</div>
                    <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                      {it.barcode || it.sku || 'بدون باركود'} · المتاح: {formatNum(it.stockQty ?? 0, 2)}
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className="text-[12.5px] font-bold font-mono-num text-[var(--brand)]">
                      {formatMoney(Number(it.cost || it.price || 0), curr, ctx.lang)}
                    </div>
                    <div className="text-[10.5px] text-[var(--text-muted)]">تكلفة الشراء</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      }
      tableHeader={
        <div>
          {linkedOrder?.order_status === 'received' && (
            <div className="px-3 py-2 bg-[var(--primary-soft)] border-b border-[var(--brand)]/25 text-[11.5px] font-semibold text-[var(--brand)]">
              مرتبط بطلب شراء مستلم ({linkedOrder.code}) — سيُسجَّل دين المورد ويُقفل حساب البضاعة المستلمة غير المفوترة دون إضافة المخزون مرة ثانية.
            </div>
          )}
          <div className={`grid grid-cols-[1.8fr_0.9fr_0.75fr_1fr] gap-1 px-3 ${keyboardOpen ? 'py-1' : 'py-2'} bg-[var(--surface-2)] border-b border-[var(--border)] text-[11.5px] font-bold text-[var(--text-muted)]`}>
            <div className="text-start">المنتج</div>
            <div className="text-center">التكلفة</div>
            <div className="text-center">الكمية</div>
            <div className="text-end">الإجمالي</div>
          </div>
        </div>
      }
      bodyClassName="px-3 pb-2"
      footer={
        <div className={`px-3 ${keyboardOpen ? 'py-1.5' : 'py-2'} flex items-center justify-between gap-3`}>
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="text-[12px] font-bold text-[var(--text-muted)] shrink-0">الإجمالي</span>
            <div className={`flex-1 min-w-0 ${keyboardOpen ? 'h-8' : 'h-9'} px-3 rounded-[var(--r-sm)] bg-[var(--primary-soft)] border border-[var(--brand)]/25 flex items-center justify-center`}>
              <span className={`${keyboardOpen ? 'text-[14.5px]' : 'text-[15.5px]'} font-bold font-mono-num text-[var(--brand)] truncate`}>
                {formatNum(totals.total, 2)}
              </span>
              <span className="text-[11px] font-semibold text-[var(--text-muted)] ms-1 shrink-0">
                {curr === 'SAR' ? 'ر.س' : curr}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[12px] font-bold text-[var(--text-muted)]">ع.ق</span>
            <div className={`min-w-[54px] ${keyboardOpen ? 'h-8' : 'h-9'} px-2.5 rounded-[var(--r-sm)] bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-center`}>
              <span className="text-[14px] font-bold font-mono-num text-[var(--text)]">{formatNum(totals.qtySum, 2)}</span>
            </div>
          </div>
        </div>
      }
    >
      {lines.length === 0 ? (
        <div className={`h-full flex flex-col items-center justify-center text-center px-6 ${keyboardOpen ? 'py-4' : 'min-h-[220px] py-10'}`}>
          {!keyboardOpen && (
            <div className="w-12 h-12 rounded-2xl bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-center mb-3 text-[var(--text-muted)]">
              <ScanBarcode className="w-6 h-6" />
            </div>
          )}
          <p className="text-[13.5px] font-semibold text-[var(--text)]">ابدأ بإضافة الأصناف</p>
          <p className="text-[12px] text-[var(--text-muted)] mt-1">
            امسح الباركود أو ابحث عن المنتج بالاسم أو المايك ثم اضغط «حفظ»
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[var(--border)] bg-[var(--surface)] border border-[var(--border)] rounded-[var(--r-sm)] mt-2 overflow-hidden">
          {lines.map((line, idx) => {
            const lineNet = round2(Number(line.qty || 0) * Number(line.price || 0) - Number(line.discount || 0));
            return (
              <div
                key={`${line.itemId}-${idx}`}
                onClick={() => openEditLine(idx)}
                className="grid grid-cols-[1.8fr_0.9fr_0.75fr_1fr] gap-1 px-3 py-2.5 items-center active:bg-[var(--primary-soft)] cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-[var(--text)] truncate leading-snug">
                    {line.name || line.itemName || 'صنف'}
                  </div>
                  {Number(line.discount || 0) > 0 && (
                    <div className="text-[10.5px] text-[var(--expense)] font-mono-num">
                      خصم: {formatNum(line.discount, 2)}
                    </div>
                  )}
                </div>
                <div className="text-center text-[12.5px] font-mono-num text-[var(--text)]">
                  {formatNum(line.price, 2)}
                </div>
                <div className="text-center text-[12.5px] font-mono-num font-bold text-[var(--brand)]">
                  {formatNum(line.qty, 2)}
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  <span className="text-[12.5px] font-bold font-mono-num text-[var(--text)]">
                    {formatNum(lineNet, 2)}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeLine(idx);
                    }}
                    aria-label="حذف السطر"
                    className="p-1 text-[var(--expense)]/80 hover:text-[var(--expense)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ==================== SAVE & PAYMENT MODAL (Matches Image 2) ==================== */}
      <BottomSheet
        open={saveModalOpen}
        onClose={() => setSaveModalOpen(false)}
        title="إتمام وحفظ فاتورة الشراء"
      >
        <div className="space-y-3 pb-2">
          {/* Payment Methods: نقدي | تحويل | بطاقة | آجل */}
          <div>
            <div className="text-[12px] font-bold text-[var(--text-muted)] mb-1.5">طريقة الدفع</div>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'cash', label: 'نقدي' },
                  { id: 'bank', label: 'تحويل' },
                  { id: 'card', label: 'بطاقة' },
                  { id: 'credit', label: 'آجل' },
                ] as const
              ).map((m) => {
                const active = modalPayMode === m.id && !isPartialNow;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleSelectModalPayMode(m.id)}
                    className={`h-10 rounded-[var(--r-sm)] border text-[13px] font-bold transition ${
                      active
                        ? 'bg-[var(--brand)] border-[var(--brand)] text-white shadow-sm'
                        : 'bg-[var(--surface-2)] border-[var(--border)] text-[var(--text)]'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
            {(modalPayMode === 'bank' || modalPayMode === 'card') && (
              <div className="text-[11px] text-[var(--text-muted)] mt-1">
                تُسحب الدفعة من حساب البنك (1010){modalPayMode === 'card' ? ' — بطاقة مدى/شبكة' : ' — تحويل بنكي'}.
              </div>
            )}
            {isPartialNow && (
              <div className="text-[11px] font-semibold text-[var(--brand)] mt-1">
                دفع جزئي: المدفوع يُسحب من {modalPayMode === 'bank' || modalPayMode === 'card' ? 'البنك (1010)' : 'الصندوق (1000)'}، والباقي يُضاف لرصيد المورد.
              </div>
            )}
          </div>

          {/* Total / Paid / Remaining */}
          <div className="space-y-2 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)]/60 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold text-[var(--text-muted)]">الإجمالي</span>
              <div className="w-[62%] h-10 px-3 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface)] flex items-center justify-between">
                <span className="text-[15px] font-bold font-mono-num text-[var(--text)]">{formatNum(totals.total, 2)}</span>
                <span className="text-[11px] text-[var(--text-muted)]">{curr === 'SAR' ? 'ر.س' : curr}</span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold text-[var(--text-muted)]">المدفوع</span>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                max={totals.total}
                value={paidInput}
                onChange={(e) => {
                  setPaidManuallyEdited(true);
                  setPaidInput(e.target.value);
                  setPaidAmount(Math.max(0, Number(e.target.value) || 0));
                }}
                className="w-[62%] h-10 px-3 rounded-[var(--r-sm)] border border-[var(--brand)]/50 bg-[var(--surface)] text-[15px] font-bold font-mono-num text-[var(--text)] text-end outline-none focus:border-[var(--brand)]"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold text-[var(--text-muted)]">الباقي</span>
              <div className={`w-[62%] h-10 px-3 rounded-[var(--r-sm)] border flex items-center justify-between ${
                remainingAmount > 0
                  ? 'border-[var(--expense)]/40 bg-[var(--expense)]/10 text-[var(--expense)]'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--income)]'
              }`}>
                <span className="text-[15px] font-bold font-mono-num">{formatNum(remainingAmount, 2)}</span>
                <span className="text-[11px] opacity-80">{curr === 'SAR' ? 'ر.س' : curr}</span>
              </div>
            </div>
          </div>

          {/* Discount (% / amount) + Tax */}
          <div className="grid grid-cols-[1.25fr_0.9fr] gap-2">
            <div>
              <div className="text-[11.5px] font-bold text-[var(--text-muted)] mb-1">الخصم</div>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  placeholder="0"
                  value={discInput}
                  onChange={(e) => handleDiscountInputChange(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface)] text-[14px] font-mono-num font-bold text-[var(--text)] outline-none focus:border-[var(--brand)]"
                />
                <button
                  type="button"
                  onClick={() => handleToggleDiscountType(discountType === 'percent' ? 'amount' : 'percent')}
                  className="h-10 px-2.5 shrink-0 rounded-[var(--r-sm)] border border-[var(--brand)]/40 bg-[var(--primary-soft)] text-[var(--brand)] text-[12px] font-bold"
                  title="تبديل بين نسبة مئوية ومبلغ ثابت"
                >
                  {discountType === 'percent' ? '%' : 'ر.س'}
                </button>
              </div>
              {totals.discountAmount > 0 && (
                <div className="text-[10.5px] text-[var(--expense)] font-mono-num mt-0.5">
                  قيمة الخصم: -{formatNum(totals.discountAmount, 2)}
                </div>
              )}
            </div>

            <div>
              <div className="text-[11.5px] font-bold text-[var(--text-muted)] mb-1">
                الضريبة ({formatNum(totals.rate, 0)}%)
              </div>
              <div className="h-10 px-2.5 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-end">
                <span className="text-[14px] font-mono-num font-bold text-[var(--text)]">{formatNum(totals.tax, 2)}</span>
              </div>
            </div>
          </div>

          {/* Supplier picker + quick Add Supplier */}
          <div className="relative">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[12px] font-bold text-[var(--text-muted)]">حفظ الفاتورة لحساب مورد</span>
              <button
                type="button"
                onClick={() => setAddSupplierOpen(true)}
                className="inline-flex items-center gap-1 text-[11.5px] font-bold text-[var(--brand)]"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>إضافة مورد جديد</span>
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={supplierSearch}
                onFocus={() => setSupplierListOpen(true)}
                onChange={(e) => {
                  setSupplierSearch(e.target.value);
                  setSupplierListOpen(true);
                  if (!e.target.value.trim()) setPartyId('');
                }}
                placeholder="مورد نقدي (أو ابحث عن مورد)"
                className={`${inputCls} h-10 flex-1 text-[13px]`}
              />
              {partyId && (
                <button
                  type="button"
                  onClick={() => {
                    setPartyId('');
                    setSupplierSearch('');
                  }}
                  className="h-10 px-2.5 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] text-[11.5px] font-semibold text-[var(--text-muted)]"
                >
                  نقدي
                </button>
              )}
            </div>

            {supplierListOpen && (
              <div className="mt-1 max-h-40 overflow-y-auto rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface)] shadow-lg divide-y divide-[var(--border)]">
                <button
                  type="button"
                  onClick={() => {
                    setPartyId('');
                    setSupplierSearch('');
                    setSupplierListOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-start text-[13px] font-semibold ${
                    !partyId ? 'bg-[var(--primary-soft)] text-[var(--brand)]' : 'text-[var(--text)]'
                  }`}
                >
                  مورد نقدي (دفع كامل فقط)
                </button>
                {filteredSuppliers.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setPartyId(s.id);
                      setSupplierSearch(s.shop_name || s.name);
                      setSupplierListOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-start flex items-center justify-between gap-2 ${
                      partyId === s.id ? 'bg-[var(--primary-soft)] text-[var(--brand)]' : 'text-[var(--text)]'
                    }`}
                  >
                    <span className="text-[13px] font-semibold truncate">
                      {s.shop_name || s.name}
                      {Number(s.active ?? 1) === 0 ? ' (معطل)' : ''}
                    </span>
                    {s.phone && <span className="text-[11px] font-mono-num text-[var(--text-muted)]">{s.phone}</span>}
                  </button>
                ))}
              </div>
            )}

            {creditBlockedOnCashSupplier && (
              <div className="mt-1.5 rounded-[var(--r-sm)] border border-[var(--expense)]/40 bg-[var(--expense)]/10 px-2.5 py-2 text-[11.5px] font-semibold text-[var(--expense)]">
                أي مبلغ متبقٍ ({formatNum(remainingAmount, 2)}) يتطلب اختيار مورد مسجل لإضافته إلى رصيده.
              </div>
            )}
          </div>

          {/* Supplier Invoice No (optional) & Note */}
          <div className="grid grid-cols-1 gap-2">
            <input
              type="text"
              value={supplierInvoiceNo}
              onChange={(e) => setSupplierInvoiceNo(e.target.value)}
              placeholder="رقم فاتورة المورد (اختياري)"
              className={`${inputCls} h-10 text-[13px]`}
            />
            <input
              type="text"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="ملاحظة للفاتورة (اختياري)"
              className={`${inputCls} h-10 text-[13px]`}
            />
          </div>

          {/* Actions: متابعة | تعليق الفاتورة | تراجع */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              disabled={submitting || creditBlockedOnCashSupplier}
              onClick={handlePostPurchase}
              className={`${btnPrimary} h-11 text-[14px] font-bold justify-center disabled:opacity-50`}
            >
              {submitting ? 'جارٍ الحفظ...' : 'متابعة'}
            </button>
            <button
              type="button"
              onClick={() => setSaveModalOpen(false)}
              className={`${btnSecondary} h-11 text-[14px] font-bold justify-center`}
            >
              تراجع
            </button>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={handleSaveDraft}
            className="w-full h-10 rounded-[var(--r-sm)] border border-[var(--warning)]/50 bg-[var(--warning)]/10 text-[var(--warning)] text-[13px] font-bold flex items-center justify-center gap-1.5"
          >
            <Clock className="w-4 h-4" />
            <span>تعليق الفاتورة (حفظ كمسودة)</span>
          </button>
        </div>
      </BottomSheet>

      {/* ==================== QUICK ADD SUPPLIER SHEET ==================== */}
      <BottomSheet open={addSupplierOpen} onClose={() => setAddSupplierOpen(false)} title="إضافة مورد جديد">
        <div className="space-y-3 pb-2">
          <div>
            <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">اسم المورد أو المؤسسة *</label>
            <input
              value={newSupName}
              onChange={(e) => setNewSupName(e.target.value)}
              placeholder="مثال: مؤسسة الإمداد الحديثة"
              className={inputCls}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">الجوال</label>
              <input
                value={newSupPhone}
                onChange={(e) => setNewSupPhone(e.target.value)}
                placeholder="05xxxxxxxx"
                className={`${inputCls} font-mono-num`}
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">الرقم الضريبي</label>
              <input
                value={newSupTaxNo}
                onChange={(e) => setNewSupTaxNo(e.target.value)}
                placeholder="300..."
                className={`${inputCls} font-mono-num`}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={savingSupplier} onClick={handleQuickAddSupplier} className={`${btnPrimary} justify-center`}>
              {savingSupplier ? 'جارٍ الإضافة...' : 'حفظ واختيار المورد'}
            </button>
            <button type="button" onClick={() => setAddSupplierOpen(false)} className={`${btnSecondary} justify-center`}>
              إلغاء
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* ==================== MENU SHEET (Exact 6 items per Image 3 — NO إذن صرف) ==================== */}
      <BottomSheet open={menuOpen} onClose={() => setMenuOpen(false)} title="خيارات المشتريات">
        <div className="divide-y divide-[var(--border)] -mx-1">
          {[
            {
              icon: PackagePlus,
              label: 'إضافة منتج جديد',
              desc: 'إضافة صنف وإدراجه فوراً في الفاتورة',
              onClick: () => {
                setMenuOpen(false);
                setQuickItemOpen(true);
              },
            },
            {
              icon: Printer,
              label: 'إعادة طباعة فاتورة',
              desc: 'اختيار فاتورة مشتريات مرحّلة للطباعة',
              onClick: () => {
                setMenuOpen(false);
                setReprintOpen(true);
              },
            },
            {
              icon: Edit3,
              label: 'تعديل فاتورة مشتريات',
              desc: 'تعديل المسودات مباشرة أو تصحيح المرحّلة بمرتجع/إلغاء موثق',
              onClick: () => {
                setMenuOpen(false);
                setEditPickOpen(true);
              },
            },
            {
              icon: ClipboardList,
              label: 'استيراد من طلب شراء',
              desc: 'تحويل بنود طلب شراء إلى هذه الفاتورة',
              onClick: () => {
                setMenuOpen(false);
                setImportOrderOpen(true);
              },
            },
            {
              icon: RotateCcw,
              label: 'مرتجع شراء',
              desc: 'فتح شاشة مرتجعات المشتريات',
              onClick: () => {
                setMenuOpen(false);
                ctx.go('ORV-039');
              },
            },
            {
              icon: Clock,
              label: `الفواتير المعلقة (${draftPurchases.length})`,
              desc: 'استئناف أو ترحيل أو حذف المسودات المعلقة',
              onClick: () => {
                setMenuOpen(false);
                setPendingOpen(true);
              },
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                className="w-full px-2 py-3 flex items-center gap-3 text-start active:bg-[var(--surface-2)]"
              >
                <span className="w-9 h-9 rounded-[var(--r-sm)] bg-[var(--primary-soft)] text-[var(--brand)] flex items-center justify-center shrink-0">
                  <Icon className="w-4.5 h-4.5" />
                </span>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-bold text-[var(--text)]">{item.label}</div>
                  <div className="text-[11.5px] text-[var(--text-muted)]">{item.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </BottomSheet>

      {/* ==================== EDIT LINE SHEET ==================== */}
      <BottomSheet
        open={editingLineIdx !== null}
        onClose={() => setEditingLineIdx(null)}
        title={editingLineIdx !== null ? lines[editingLineIdx]?.name || 'تعديل الصنف' : 'تعديل الصنف'}
      >
        <div className="space-y-3 pb-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">التكلفة</label>
              <input
                type="number"
                inputMode="decimal"
                value={editCost}
                onChange={(e) => setEditCost(e.target.value)}
                className={`${inputCls} font-mono-num`}
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">الكمية</label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setEditQty(String(Math.max(1, round2((Number(editQty) || 1) - 1))))}
                  className="w-10 h-10 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-center"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <input
                  type="number"
                  inputMode="decimal"
                  value={editQty}
                  onChange={(e) => setEditQty(e.target.value)}
                  className={`${inputCls} font-mono-num text-center`}
                />
                <button
                  type="button"
                  onClick={() => setEditQty(String(round2((Number(editQty) || 0) + 1)))}
                  className="w-10 h-10 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-center"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">خصم السطر (اختياري)</label>
            <input
              type="number"
              inputMode="decimal"
              value={editDiscount}
              onChange={(e) => setEditDiscount(e.target.value)}
              className={`${inputCls} font-mono-num`}
            />
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={saveEditedLine} className={`${btnPrimary} flex-1 justify-center`}>
              تحديث السطر
            </button>
            <button
              type="button"
              onClick={() => editingLineIdx !== null && removeLine(editingLineIdx)}
              className="px-4 rounded-[var(--r-sm)] border border-[var(--expense)]/40 bg-[var(--expense)]/10 text-[var(--expense)] font-bold text-[13px]"
            >
              حذف
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* ==================== QUICK ADD ITEM SHEET ==================== */}
      <BottomSheet open={quickItemOpen} onClose={() => setQuickItemOpen(false)} title="إضافة منتج جديد">
        <div className="space-y-3 pb-2">
          <div>
            <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">اسم المنتج *</label>
            <input
              value={newItemName}
              onChange={(e) => setNewItemName(e.target.value)}
              placeholder="مثال: كرتون مياه 330 مل"
              className={inputCls}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">الباركود</label>
              <input value={newItemBarcode} onChange={(e) => setNewItemBarcode(e.target.value)} className={`${inputCls} font-mono-num`} />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">الوحدة</label>
              <input value={newItemUnit} onChange={(e) => setNewItemUnit(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">سعر الشراء (التكلفة)</label>
              <input type="number" inputMode="decimal" value={newItemCost} onChange={(e) => setNewItemCost(e.target.value)} className={`${inputCls} font-mono-num`} />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">سعر البيع</label>
              <input type="number" inputMode="decimal" value={newItemPrice} onChange={(e) => setNewItemPrice(e.target.value)} className={`${inputCls} font-mono-num`} />
            </div>
          </div>
          <button type="button" disabled={savingItem} onClick={handleQuickAddItem} className={`${btnPrimary} w-full justify-center`}>
            {savingItem ? 'جارٍ الإضافة...' : 'حفظ وإدراج في الفاتورة'}
          </button>
        </div>
      </BottomSheet>

      {/* ==================== PENDING DRAFTS SHEET ==================== */}
      <BottomSheet open={pendingOpen} onClose={() => setPendingOpen(false)} title="الفواتير المعلقة">
        {draftPurchases.length === 0 ? (
          <EmptyState text="لا توجد فواتير شراء معلّقة. يمكنك تعليق أي فاتورة من نافذة الحفظ." />
        ) : (
          <div className="space-y-2 pb-2">
            {draftPurchases.map((d) => (
              <div key={d.id} className="rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[13px] font-bold font-mono-num text-[var(--brand)]">{d.code}</div>
                  <div className="text-[12px] text-[var(--text)] truncate">{d.party_name || 'مورد نقدي'}</div>
                  <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                    {formatDateAr(d.date, ctx.lang)} · {formatMoney(d.total, d.currency || curr, ctx.lang)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button type="button" onClick={() => loadDraftIntoComposer(d)} className="px-3 h-8 rounded-[var(--r-sm)] bg-[var(--brand)] text-white text-[12px] font-bold">
                    تعديل
                  </button>
                  <button
                    type="button"
                    disabled={deletingDraftId === d.id}
                    onClick={() => setPendingDeleteDraft({ id: d.id, code: d.code })}
                    className="w-8 h-8 rounded-[var(--r-sm)] border border-[var(--expense)]/40 bg-[var(--expense)]/10 text-[var(--expense)] flex items-center justify-center cursor-pointer"
                    aria-label="حذف"
                    title="حذف المسودة"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <ConfirmSheet
          open={Boolean(pendingDeleteDraft)}
          title="تأكيد حذف مسودة الشراء"
          message={`هل أنت متأكد من حذف مسودة فاتورة الشراء (${pendingDeleteDraft?.code || ''})؟ لن يؤثر الحذف على الأرصدة المحاسبية لأنها غير مرحلة.`}
          confirmLabel="حذف المسودة"
          cancelLabel="تراجع"
          tone="danger"
          busy={Boolean(pendingDeleteDraft && deletingDraftId === pendingDeleteDraft.id)}
          onCancel={() => setPendingDeleteDraft(null)}
          onConfirm={async () => {
            if (!pendingDeleteDraft) return;
            const id = pendingDeleteDraft.id;
            setPendingDeleteDraft(null);
            await handleDeleteDraft(id);
          }}
        />
      </BottomSheet>

      {/* ==================== REPRINT SHEET ==================== */}
      <BottomSheet open={reprintOpen} onClose={() => setReprintOpen(false)} title="إعادة طباعة فاتورة شراء">
        {postedPurchases.length === 0 ? (
          <EmptyState text="لا توجد فواتير شراء مرحّلة" />
        ) : (
          <div className="space-y-2 pb-2 max-h-[60vh] overflow-y-auto">
            {postedPurchases.map((d) => (
              <div key={d.id} className="rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[13px] font-bold font-mono-num text-[var(--brand)]">{d.code}</div>
                  <div className="text-[12px] text-[var(--text)] truncate">{d.party_name || 'مورد نقدي'}</div>
                  <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                    {formatDateAr(d.date, ctx.lang)} · {formatMoney(d.total, d.currency || curr, ctx.lang)} · {labelPayMethod(d.pay_method)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReprintOpen(false);
                    handlePrintDoc(d);
                  }}
                  className="px-3 h-8 rounded-[var(--r-sm)] bg-[var(--brand)] text-white text-[12px] font-bold flex items-center gap-1"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </BottomSheet>

      {/* ==================== EDIT PURCHASE SHEET (Drafts direct, Posted via return/void) ==================== */}
      <BottomSheet open={editPickOpen} onClose={() => setEditPickOpen(false)} title="تعديل فاتورة مشتريات">
        <div className="space-y-3 pb-2 max-h-[65vh] overflow-y-auto">
          {draftPurchases.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[12px] font-bold text-[var(--warning)]">مسودات قابلة للتعديل المباشر</div>
              {draftPurchases.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => loadDraftIntoComposer(d)}
                  className="w-full rounded-[var(--r-sm)] border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-2.5 flex items-center justify-between text-start"
                >
                  <div>
                    <div className="text-[13px] font-bold font-mono-num text-[var(--text)]">{d.code}</div>
                    <div className="text-[11.5px] text-[var(--text-muted)]">{d.party_name || 'مورد نقدي'}</div>
                  </div>
                  <span className="text-[12px] font-bold text-[var(--warning)]">فتح للتعديل</span>
                </button>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="text-[12px] font-bold text-[var(--text-muted)]">فواتير مرحّلة (التصحيح بمرتجع أو إلغاء موثق)</div>
            {postedPurchases.slice(0, 15).map((d) => (
              <div key={d.id} className="rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[13px] font-bold font-mono-num text-[var(--brand)]">{d.code}</div>
                  <div className="text-[11.5px] text-[var(--text-muted)] truncate">
                    {d.party_name || 'مورد نقدي'} · {formatMoney(d.total, d.currency || curr, ctx.lang)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setEditPickOpen(false);
                      ctx.go('ORV-039', { returnDocId: d.id });
                    }}
                    className="px-2.5 h-8 rounded-[var(--r-sm)] border border-[var(--brand)]/40 text-[var(--brand)] text-[11.5px] font-bold"
                  >
                    مرتجع
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditPickOpen(false);
                      ctx.go('ORV-016', { docId: d.id });
                    }}
                    className="px-2.5 h-8 rounded-[var(--r-sm)] border border-[var(--border)] text-[var(--text)] text-[11.5px] font-bold"
                  >
                    عرض/إلغاء
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </BottomSheet>

      {/* ==================== IMPORT FROM PURCHASE ORDER (ORV-041) ==================== */}
      <BottomSheet open={importOrderOpen} onClose={() => setImportOrderOpen(false)} title="استيراد من طلب شراء">
        {purchaseOrders.length === 0 ? (
          <EmptyState
            text="لا توجد طلبات شراء"
            action={
              <button
                type="button"
                onClick={() => {
                  setImportOrderOpen(false);
                  ctx.go('ORV-041');
                }}
                className={btnSecondary}
              >
                فتح طلبات الشراء
              </button>
            }
          />
        ) : (
          <div className="space-y-2 pb-2 max-h-[60vh] overflow-y-auto">
            {purchaseOrders.map((o) => {
              const isInvoiced = o.order_status === 'invoiced';
              const isReceived = o.order_status === 'received';
              return (
                <button
                  key={o.id}
                  type="button"
                  disabled={isInvoiced}
                  onClick={() => importFromOrder(o)}
                  className={`w-full rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-3 flex items-center justify-between text-start ${
                    isInvoiced ? 'opacity-60 cursor-not-allowed' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[13px] font-bold font-mono-num text-[var(--brand)]">{o.code}</div>
                    <div className="text-[12px] text-[var(--text)] truncate">{o.party_name || 'مورد نقدي'}</div>
                    <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                      {formatDateAr(o.date, ctx.lang)} · {formatMoney(o.total, o.currency || curr, ctx.lang)}
                    </div>
                  </div>
                  <span
                    className={`px-3 h-8 rounded-[var(--r-sm)] text-[12px] font-bold flex items-center shrink-0 ${
                      isInvoiced
                        ? 'bg-[var(--income-soft)] text-[var(--ok)]'
                        : isReceived
                          ? 'bg-[var(--brand)] text-white'
                          : 'bg-[var(--brand)] text-white'
                    }`}
                  >
                    {isInvoiced ? 'تمت الفوترة' : isReceived ? 'فوترة (مستلم)' : 'استيراد'}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </BottomSheet>

      {/* ==================== BARCODE SCANNER ==================== */}
      <BarcodeScannerSheet
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(code) => {
          handleBarcodeMatch(code);
          setScannerOpen(false);
        }}
      />

      {/* ==================== POST-SAVE SUCCESS MODAL ==================== */}
      <BottomSheet
        open={Boolean(savedDoc)}
        onClose={() => {
          setSavedDoc(null);
          resetInvoice();
        }}
        title="تم حفظ فاتورة الشراء"
      >
        {savedDoc && (
          <div className="space-y-3 pb-2 text-center">
            <div className="w-12 h-12 rounded-full bg-[var(--income)]/15 text-[var(--income)] flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <div>
              <div className="text-[16px] font-bold font-mono-num text-[var(--brand)]">{savedDoc.code}</div>
              <div className="text-[12.5px] text-[var(--text-muted)] mt-0.5">
                {savedDoc.party_name || 'مورد نقدي'} · {labelPayMethod(savedDoc.pay_method)}
              </div>
              <div className="text-[19px] font-bold font-mono-num text-[var(--text)] mt-1">
                {formatMoney(savedDoc.total, savedDoc.currency || curr, ctx.lang)}
              </div>
              {Number(savedDoc.discount_amount || 0) > 0 && (
                <div className="text-[12px] text-[var(--expense)] font-mono-num mt-0.5">
                  شاملة خصم: -{formatMoney(Number(savedDoc.discount_amount || 0), savedDoc.currency || curr, ctx.lang)}
                </div>
              )}
              <div className="text-[12px] text-[var(--text-muted)] font-mono-num mt-0.5">
                المدفوع: {formatNum(savedDoc.paid, 2)} · المتبقي: {formatNum(savedDoc.remaining, 2)}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => handlePrintDoc(savedDoc)} className={`${btnSecondary} justify-center gap-1.5`}>
                <Printer className="w-4 h-4" />
                <span>طباعة</span>
              </button>
              <button type="button" onClick={() => handleShareWhatsApp(savedDoc)} className={`${btnEmerald} justify-center gap-1.5`}>
                <Share2 className="w-4 h-4" />
                <span>مشاركة</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setSavedDoc(null);
                resetInvoice();
              }}
              className={`${btnPrimary} w-full justify-center gap-1.5`}
            >
              <Send className="w-4 h-4" />
              <span>فاتورة شراء جديدة</span>
            </button>
          </div>
        )}
      </BottomSheet>
    </EntryScreenLayout>
  );
}
