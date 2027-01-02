import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Barcode,
  Bluetooth,
  CalendarClock,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  CreditCard,
  Edit3,
  Eye,
  FileText,
  MessageCircle,
  Minus,
  MoreHorizontal,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Share2,
  ShoppingBag,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import QRCode from 'qrcode';
import { apiFetch } from '../lib/api';
import type { AppCtx, DocRow, PaginatedDocsResponse } from '../lib/appTypes';
import { openDocShare } from '../lib/docShareBus';
import { exportInvoicePDF, printInvoiceHtml, shareInvoicePDF } from '../lib/exportPdfExcel';
import { formatDateAr, formatMoney, formatNum, getLocalDateOffset, getLocalToday, labelKind, labelPayMethod } from '../lib/i18n';
import { useDraftState } from '../lib/navContext';
import { printThermalReceipt } from '../lib/thermalPrint';
import { buildInvoiceWhatsAppText } from '../lib/whatsapp';
import { CURRENCIES } from '../shared/catalog';
import { generateZatcaTlv, normalizeZatcaTimestamp } from '../shared/zatca';
import { BarcodeScannerSheet } from './BarcodeScannerSheet';
import { WhatsAppShareSheet } from './WhatsAppShareSheet';
import {
  BottomSheet,
  ConfirmSheet,
  EmptyState,
  OrvexLogo,
  PrintButton,
  ScreenHeader,
  SectionTabs,
  btnDanger,
  btnEmerald,
  btnPrimary,
  btnSecondary,
  cardCls,
  inputCls,
  listGroupCls,
} from './UiPrimitives';

import { SalesInvoiceScreen, type SalesDraftLine } from './SalesInvoiceScreen';
import { PurchaseInvoiceScreen } from './PurchaseInvoiceScreen';

type DraftLine = SalesDraftLine;

function safeParseLines(json?: string | null): DraftLine[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as DraftLine[]) : [];
  } catch {
    return [];
  }
}

export function SalesPurchasesViews({ ctx }: { ctx: AppCtx }) {
  const sc = ctx.screen;
  const curr = ctx.settings.currency || 'SAR';
  const [search, setSearch] = useDraftState(ctx, 'sales_search', '');
  const [statusFilter, setStatusFilter] = useDraftState(ctx, 'sales_status_filter', 'all');
  const [sortBy, setSortBy] = useDraftState(ctx, 'sales_sort_by', 'newest');
  const [dateFrom, setDateFrom] = useDraftState(ctx, 'sales_date_from', '');
  const [dateTo, setDateTo] = useDraftState(ctx, 'sales_date_to', '');
  const [listPage, setListPage] = useState(1);
  const [listReloadNonce, setListReloadNonce] = useState(0);
  const [pagedDocsRes, setPagedDocsRes] = useState<PaginatedDocsResponse | null>(null);
  const [pagedLoading, setPagedLoading] = useState(false);
  const [pagedError, setPagedError] = useState('');
  const [postingDraftId, setPostingDraftId] = useState('');

  // ORV-038 Purchase Receiving state
  const [receiveTab, setReceiveTab] = useState<'orders' | 'invoices' | 'direct'>('orders');
  const [receiveWhId, setReceiveWhId] = useState<string>('');
  const [receiveOrderId, setReceiveOrderId] = useState<string>('');
  const [receiveBusyId, setReceiveBusyId] = useState<string>('');
  const [receiveDocsList, setReceiveDocsList] = useState<DocRow[] | null>(null);
  const [receiveLoading, setReceiveLoading] = useState(false);
  const [receiveError, setReceiveError] = useState('');
  const [receiveSearch, setReceiveSearch] = useState('');
  const [receiveStatusFilter, setReceiveStatusFilter] = useState<'all' | 'pending' | 'received' | 'invoiced'>('all');
  const [receiveCamOpen, setReceiveCamOpen] = useState(false);

  // ORV-041 Purchase Orders state
  const [poSearch, setPoSearch] = useState('');
  const [poStatusFilter, setPoStatusFilter] = useState<'all' | 'pending' | 'received' | 'invoiced' | 'void'>('all');
  const [poItemSearch, setPoItemSearch] = useState('');
  const [pendingVoidPo, setPendingVoidPo] = useState<{ id: string; code: string } | null>(null);
  const [poVoidReason, setPoVoidReason] = useState('');

  // ORV-039 / ORV-021 Return extras
  const [retPayFilter, setRetPayFilter] = useState<'all' | 'cash' | 'bank' | 'credit' | 'void'>('all');
  const [retWarehouseId, setRetWarehouseId] = useState('');

  // ORV-040 Weighted Average Cost state
  const [avgCostSearch, setAvgCostSearch] = useState('');
  const [avgCostCatFilter, setAvgCostCatFilter] = useState('all');
  const [avgCostStockFilter, setAvgCostStockFilter] = useState<'all' | 'in_stock' | 'zero_cost'>('all');
  const [avgCostSort, setAvgCostSort] = useState<'value_desc' | 'cost_desc' | 'qty_desc' | 'name'>('value_desc');

  // One-shot screenParam prefill refs so background refreshes never overwrite edits
  const appliedQuoteIdRef = useRef<string>('');
  const appliedReturnIdRef = useRef<string>('');
  const appliedOrderIdRef = useRef<string>('');
  const appliedItemIdRef = useRef<string>('');

  // Confirmation dialogs & invoice action sheets
  const [pendingDeleteDraft, setPendingDeleteDraft] = useState<{ id: string; code: string } | null>(null);
  const [pendingVoidDoc, setPendingVoidDoc] = useState<{ id: string; code: string } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [composerCamOpen, setComposerCamOpen] = useState(false);
  const [waOpen, setWaOpen] = useState(false);
  const [btPrinting, setBtPrinting] = useState(false);
  const [docMoreOpen, setDocMoreOpen] = useState(false);
  const [quoteCreateOpen, setQuoteCreateOpen] = useState(false);

  // Active document inspector (ORV-016/017/018)
  const selectedDocId = ctx.screenParam?.docId || ctx.docs.find((d) => ['sale', 'pos', 'purchase', 'quote'].includes(d.kind))?.id || '';
  const selectedDoc = ctx.docs.find((d) => d.id === selectedDocId) || null;
  const [voidReason, setVoidReason] = useDraftState(ctx, 'doc_void_reason', '');
  const [paperSize, setPaperSize] = useDraftState<'a4' | '80' | '58'>(ctx, 'doc_paper_size', ctx.settings.paper || 'a4');

  // Composer state (ORV-013/014/015, ORV-019, ORV-037, ORV-038, ORV-041)
  const [partyId, setPartyId] = useDraftState(ctx, 'composer_party_id', '');
  const [repId, setRepId] = useDraftState(ctx, 'composer_rep_id', ctx.user.repId || '');
  const [docDate, setDocDate] = useDraftState(ctx, 'composer_doc_date', getLocalToday());
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useDraftState(ctx, 'composer_supplier_invoice_no', '');
  const [discountType, setDiscountType] = useDraftState<'amount' | 'percent'>(ctx, 'composer_discount_type', 'amount');
  const [discountValue, setDiscountValue] = useDraftState<number>(ctx, 'composer_discount_value', 0);
  const [payMethod, setPayMethod] = useDraftState<'cash' | 'credit' | 'bank' | 'card' | 'partial'>(ctx, 'composer_pay_method', 'cash');
  const [paidAmount, setPaidAmount] = useDraftState(ctx, 'composer_paid_amount', 0);
  const [currency, setCurrency] = useDraftState(ctx, 'composer_currency', curr);
  const [taxMode, setTaxMode] = useDraftState<'exclusive' | 'inclusive'>(ctx, 'composer_tax_mode', ctx.settings.taxMode || 'exclusive');
  const [taxKind, setTaxKind] = useDraftState<'standard' | 'zero' | 'exempt'>(ctx, 'composer_tax_kind', 'standard');
  const [memo, setMemo] = useDraftState(ctx, 'composer_memo', '');
  const [barcodeInput, setBarcodeInput] = useDraftState(ctx, 'composer_barcode', '');
  const [lines, setLines] = useDraftState<DraftLine[]>(ctx, 'composer_lines', []);
  const [editingDraftId, setEditingDraftId] = useDraftState<string | null>(ctx, 'composer_editing_draft_id', null);
  const [submitting, setSubmitting] = useState(false);

  // Return / Conversion state (ORV-021 / ORV-039 / ORV-019 / ORV-041)
  const [origDocId, setOrigDocId] = useDraftState(ctx, 'return_orig_doc_id', '');
  const [returnReason, setReturnReason] = useDraftState(ctx, 'return_reason', '');
  const [returnCreateOpen, setReturnCreateOpen] = useState(false);
  const [retSearch, setRetSearch] = useDraftState(ctx, 'returns_search', '');
  const [quoteExpiresAt, setQuoteExpiresAt] = useDraftState(
    ctx,
    'quote_expires_at',
    getLocalDateOffset(14),
  );
  const [zatcaQrDataUrl, setZatcaQrDataUrl] = useState<string>('');

  const zatcaTlv = useMemo(() => {
    const cleanTax = (ctx.settings.taxNo || '').trim();
    if (!selectedDoc || !ctx.settings.taxEnabled || cleanTax.length < 9 || ctx.settings.printShowQr === false) return '';
    const isTaxSaleDoc = ['sale', 'pos', 'sale_return'].includes(selectedDoc.kind);
    const isTaxPurchaseDoc =
      ['purchase', 'purchase_return'].includes(selectedDoc.kind) &&
      Number(selectedDoc.tax_amount || 0) > 0;
    if (!isTaxSaleDoc && !isTaxPurchaseDoc) return '';
    return generateZatcaTlv(
      ctx.settings.commercialName || ctx.settings.name || 'ORVEX',
      cleanTax,
      normalizeZatcaTimestamp(selectedDoc.posted_at || selectedDoc.created_at || selectedDoc.date),
      selectedDoc.total,
      selectedDoc.tax_amount,
    );
  }, [selectedDoc, ctx.settings.commercialName, ctx.settings.name, ctx.settings.taxNo, ctx.settings.taxEnabled, ctx.settings.printShowQr]);

  useEffect(() => {
    if (!zatcaTlv || !['ORV-016', 'ORV-017', 'ORV-018'].includes(sc)) {
      setZatcaQrDataUrl('');
      return;
    }
    QRCode.toDataURL(zatcaTlv, { width: 120, margin: 1 })
      .then((url) => setZatcaQrDataUrl(url))
      .catch(() => setZatcaQrDataUrl(''));
  }, [zatcaTlv, sc]);

  const customers = ctx.parties.filter((p) => p.type === 'customer');
  const suppliers = ctx.parties.filter((p) => p.type === 'supplier');
  const employees = ctx.ops?.employees || [];

  const rateObj = ctx.ops?.exchangeRates?.find((r) => r.currency === currency);
  const exchangeRate = rateObj?.rate_to_base || CURRENCIES.find((c) => c.code === currency)?.defaultRate || 1;

  // Top sub-tabs for Sales domain (excluding actions already in the top header bar)
  const salesTabs = useMemo(
    () =>
      [
        { id: 'ORV-012', label: 'فواتير المبيعات' },
        { id: 'ORV-019', label: 'عروض الأسعار' },
      ].filter((t) => ctx.can(t.id, 'view')),
    [ctx],
  );

  const purchasesTabs = useMemo(
    () =>
      [
        { id: 'ORV-036', label: 'فواتير الشراء' },
        { id: 'ORV-041', label: 'طلبات الشراء' },
        { id: 'ORV-038', label: 'استلام البضاعة' },
        { id: 'ORV-040', label: 'متوسط التكلفة' },
      ].filter((t) => ctx.can(t.id, 'view')),
    [ctx],
  );

  useEffect(() => {
    if (lines.length === 0 && !editingDraftId) {
      if (sc === 'ORV-037') {
        setPayMethod(ctx.settings.defaultPurchasePayMethod || 'cash');
      } else if (sc === 'ORV-013') {
        setPayMethod(ctx.settings.defaultSalePayMethod || 'cash');
      }
    }
  }, [sc, lines.length, editingDraftId, ctx.settings.defaultPurchasePayMethod, ctx.settings.defaultSalePayMethod, setPayMethod]);

  const computeReturnLinesFromOrig = (inv: DocRow): DraftLine[] => {
    const parsed = safeParseLines(inv.lines_json);
    const invDisc = Number(inv.discount_amount || 0);
    const grossBeforeDisc = Number(inv.sub_total || 0) + invDisc;
    const netFactor = invDisc > 0 && grossBeforeDisc > 0 ? Number(inv.sub_total || 0) / grossBeforeDisc : 1;
    const prevRets = ctx.docs.filter(
      (d) =>
        d.status === 'posted' &&
        d.orig_doc_id === inv.id &&
        d.kind === (inv.kind === 'purchase' ? 'purchase_return' : 'sale_return'),
    );
    const returnedByItem = new Map<string, number>();
    for (const pr of prevRets) {
      for (const pl of safeParseLines(pr.lines_json)) {
        const qb = Number(pl.qty || 0) * Number(pl.unitFactor || 1);
        returnedByItem.set(pl.itemId, (returnedByItem.get(pl.itemId) || 0) + qb);
      }
    }
    const result: DraftLine[] = [];
    for (const x of parsed) {
      const f = Number(x.unitFactor || 1) > 0 ? Number(x.unitFactor || 1) : 1;
      const origQtyBase = Number(x.qty || 0) * f;
      const prevQtyBase = returnedByItem.get(x.itemId) || 0;
      const availBase = Math.max(0, origQtyBase - prevQtyBase);
      if (availBase <= 0.0001) continue;
      const deductBase = Math.min(origQtyBase, availBase);
      returnedByItem.set(x.itemId, Math.max(0, prevQtyBase - (origQtyBase - deductBase)));
      const remQty = Math.round((deductBase / f) * 1000) / 1000;
      const lineNetUnit =
        invDisc > 0 && Number(x.qty || 0) > 0
          ? Math.round((((Number(x.qty || 0) * Number(x.price || 0) - Number(x.discount || 0)) * netFactor) / Number(x.qty || 1)) * 100) / 100
          : Number(x.price || 0);
      result.push({
        ...x,
        qty: remQty,
        price: invDisc > 0 ? lineNetUnit : Number(x.price || 0),
        discount: invDisc > 0 ? 0 : Number(x.discount || 0),
        condition: 'good',
      });
    }
    return result;
  };

  // Prefill quote -> sale conversion in ORV-013 via screenParam.quoteId (once per quoteId)
  useEffect(() => {
    const qId = ctx.screenParam?.quoteId;
    if (sc !== 'ORV-013' || !qId) {
      if (sc !== 'ORV-013') appliedQuoteIdRef.current = '';
      return;
    }
    if (appliedQuoteIdRef.current === qId) return;
    const q = ctx.docs.find((d) => d.id === qId && d.kind === 'quote');
    if (q) {
      appliedQuoteIdRef.current = qId;
      const parsed = safeParseLines(q.lines_json);
      if (parsed.length === 0 && q.lines_json && q.lines_json !== '[]') {
        ctx.notify('تعذر تحميل بنود عرض السعر', 'err');
        return;
      }
      setOrigDocId(q.id);
      setEditingDraftId(null);
      setPartyId(q.party_id || '');
      setMemo(q.memo || '');
      setLines(parsed.map((x) => ({ ...x, discount: Number(x.discount || 0), condition: 'good' })));
    }
  }, [sc, ctx.screenParam?.quoteId, ctx.docs, setOrigDocId, setEditingDraftId, setPartyId, setMemo, setLines, ctx]);

  // Prefill item in ORV-013 from ORV-142 quick price checker via screenParam.itemId (once per itemId)
  useEffect(() => {
    const preItemId = ctx.screenParam?.itemId;
    if (sc !== 'ORV-013' || !preItemId) {
      if (sc !== 'ORV-013') appliedItemIdRef.current = '';
      return;
    }
    if (appliedItemIdRef.current === preItemId) return;
    const it = ctx.items.find((x) => x.id === preItemId && x.active !== 0);
    if (it) {
      appliedItemIdRef.current = preItemId;
      addItemToLines(it.id, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sc, ctx.screenParam?.itemId, ctx.items]);

  // Prefill PO receiving in ORV-038 via screenParam.orderId (once per orderId)
  useEffect(() => {
    const oId = ctx.screenParam?.orderId;
    if (sc !== 'ORV-038' || !oId) {
      if (sc !== 'ORV-038') appliedOrderIdRef.current = '';
      return;
    }
    if (appliedOrderIdRef.current === oId) return;
    const sourceDocs = receiveDocsList ?? ctx.docs;
    const ord = sourceDocs.find((d) => d.id === oId && d.kind === 'order' && d.status === 'posted');
    if (ord && ord.order_status !== 'received' && ord.order_status !== 'invoiced') {
      appliedOrderIdRef.current = oId;
      const parsed = safeParseLines(ord.lines_json);
      setReceiveTab('orders');
      setReceiveOrderId(ord.id);
      setPartyId(ord.party_id || '');
      setMemo(`استلام طلب شراء ${ord.code}`);
      setLines(parsed.map((x) => ({ ...x, discount: Number(x.discount || 0), condition: 'good' })));
    }
  }, [sc, ctx.screenParam?.orderId, receiveDocsList, ctx.docs, setPartyId, setMemo, setLines]);

  const retHubFlag = ctx.screenParam?.returnsHub === '1' ? 'hub' : '';
  useEffect(() => {
    if (sc === 'ORV-021' || sc === 'ORV-039') {
      setRetSearch('');
      setRetPayFilter('all');
    }
  }, [sc, retHubFlag, setRetSearch]);

  // Prefill return modal in ORV-021 / ORV-039 via screenParam.returnDocId (once per returnDocId)
  useEffect(() => {
    const retId = ctx.screenParam?.returnDocId;
    if ((sc !== 'ORV-021' && sc !== 'ORV-039') || !retId) {
      if (sc !== 'ORV-021' && sc !== 'ORV-039') appliedReturnIdRef.current = '';
      return;
    }
    if (appliedReturnIdRef.current === retId) return;
    const isPurRet = sc === 'ORV-039' || (!ctx.can('ORV-021', 'view') && ctx.can('ORV-039', 'view'));
    const inv = ctx.docs.find((d) =>
      d.id === retId &&
      d.status === 'posted' &&
      (isPurRet ? d.kind === 'purchase' : ['sale', 'pos'].includes(d.kind)),
    );
    if (inv) {
      appliedReturnIdRef.current = retId;
      const computed = computeReturnLinesFromOrig(inv);
      setOrigDocId(inv.id);
      setPartyId(inv.party_id || '');
      setDocDate(getLocalToday());
      setRetWarehouseId(inv.warehouse_id || '');
      setLines(computed);
      setReturnReason('');
      setReturnCreateOpen(true);
      if (computed.length === 0) {
        ctx.notify('تم إرجاع كامل كميات هذه الفاتورة مسبقاً.', 'warn');
      }
    }
  }, [sc, ctx.screenParam?.returnDocId, ctx.docs, setOrigDocId, setPartyId, setDocDate, setLines, setReturnReason, ctx]);

  useEffect(() => {
    setListPage(1);
  }, [sc, search, statusFilter, sortBy, dateFrom, dateTo]);

  useEffect(() => {
    if (sc !== 'ORV-012' && sc !== 'ORV-036') return;
    if (!ctx.online) {
      setPagedDocsRes(null);
      return;
    }
    let cancelled = false;
    const isPur = sc === 'ORV-036';
    const qs = new URLSearchParams({
      paginated: '1',
      kinds: isPur ? 'purchase' : 'sale,pos',
      page: String(listPage),
      pageSize: '25',
      status: statusFilter,
      sort: sortBy,
    });
    if (dateFrom) qs.set('from', dateFrom);
    if (dateTo) qs.set('to', dateTo);
    if (search.trim()) qs.set('q', search.trim());

    const timer = setTimeout(() => {
      setPagedLoading(true);
      setPagedError('');
      apiFetch<PaginatedDocsResponse>(`/api/docs?${qs.toString()}`)
        .then((res) => {
          if (!cancelled) setPagedDocsRes(res);
        })
        .catch((err) => {
          if (!cancelled) {
            setPagedDocsRes(null);
            setPagedError(err instanceof Error ? err.message : 'تعذر تحميل قائمة الفواتير من الخادم.');
          }
        })
        .finally(() => {
          if (!cancelled) setPagedLoading(false);
        });
    }, search.trim() ? 180 : 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [sc, listPage, statusFilter, sortBy, dateFrom, dateTo, search, listReloadNonce, ctx.online, ctx.docs.length]);

  useEffect(() => {
    if (sc !== 'ORV-038') {
      setReceiveDocsList(null);
      setReceiveError('');
      return;
    }
    if (!ctx.online) {
      setReceiveLoading(false);
      return;
    }
    let cancelled = false;
    setReceiveLoading(true);
    setReceiveError('');
    apiFetch<PaginatedDocsResponse>('/api/docs?paginated=1&kinds=order,purchase&page=1&pageSize=100&sort=newest')
      .then((res) => {
        if (!cancelled) setReceiveDocsList(res.docs || []);
      })
      .catch((err) => {
        if (!cancelled) {
          setReceiveDocsList(null);
          setReceiveError(err instanceof Error ? err.message : 'تعذر تحميل طلبات وفواتير الشراء من الخادم.');
        }
      })
      .finally(() => {
        if (!cancelled) setReceiveLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sc, listReloadNonce, ctx.online, ctx.docs.length]);

  const totals = useMemo(() => {
    const sub = lines.reduce((s, l) => s + Math.max(0, l.qty * l.price - l.discount), 0);
    const extraRate =
      ctx.settings.taxEnabled && taxKind === 'standard' && ctx.settings.extraTaxEnabled
        ? Number(ctx.settings.extraTaxRate || 0)
        : 0;
    const rate = (ctx.settings.taxEnabled && taxKind === 'standard' ? ctx.settings.taxRate : 0) + extraRate;
    let tax = 0;
    let total = sub;
    if (rate > 0) {
      if (taxMode === 'inclusive') {
        tax = sub - sub / (1 + rate / 100);
        total = sub;
      } else {
        tax = (sub * rate) / 100;
        total = sub + tax;
      }
    }
    const paid =
      payMethod === 'cash' || payMethod === 'bank' || payMethod === 'card'
        ? total
        : payMethod === 'credit'
          ? 0
          : Math.min(paidAmount, total);
    const remaining = Math.max(0, total - paid);
    return {
      sub: Math.round(sub * 100) / 100,
      tax: Math.round(tax * 100) / 100,
      total: Math.round(total * 100) / 100,
      paid: Math.round(paid * 100) / 100,
      remaining: Math.round(remaining * 100) / 100,
    };
  }, [
    lines,
    ctx.settings.taxEnabled,
    ctx.settings.taxRate,
    ctx.settings.extraTaxEnabled,
    ctx.settings.extraTaxRate,
    taxKind,
    taxMode,
    payMethod,
    paidAmount,
  ]);

  function addItemToLines(itemId: string, useCost = false) {
    const it = ctx.items.find((x) => x.id === itemId);
    if (!it) return;
    const defaultFactor = Number(it.unit_factor || 1) > 0 ? Number(it.unit_factor || 1) : 1;
    const baseUnitVal = useCost ? it.cost : it.price;
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.itemId === it.id && l.unitFactor === defaultFactor);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], qty: copy[idx].qty + 1 };
        return copy;
      }
      return [
        ...prev,
        {
          itemId: it.id,
          name: it.name,
          itemName: it.name,
          barcode: it.barcode || '',
          qty: 1,
          unitFactor: defaultFactor,
          unitName: it.unit_name || 'حبة',
          price: Math.round(baseUnitVal * defaultFactor * 100) / 100,
          discount: 0,
          condition: 'good',
        },
      ];
    });
  }

  function updateLineUnit(idx: number, factor: number, useCost: boolean) {
    setLines((prev) =>
      prev.map((row, rIdx) => {
        if (rIdx !== idx) return row;
        const it = ctx.items.find((x) => x.id === row.itemId);
        const u = ctx.units.find((x) => x.factor === factor);
        const baseUnitVal = it ? (useCost ? it.cost : it.price) : row.unitFactor > 0 ? row.price / row.unitFactor : row.price;
        const unitLabel = factor === 1 ? 'حبة' : u?.name || (it && it.unit_factor === factor ? it.unit_name : row.unitName);
        return {
          ...row,
          unitFactor: factor,
          unitName: unitLabel,
          price: Math.round(baseUnitVal * factor * 100) / 100,
        };
      }),
    );
  }

  function stepLineQty(idx: number, delta: number) {
    setLines((prev) =>
      prev
        .map((r, i) => (i === idx ? { ...r, qty: Math.max(0, Math.round((r.qty + delta) * 100) / 100) } : r))
        .filter((r) => r.qty > 0),
    );
  }

  function handleBarcodeAdd(useCost = false) {
    const q = barcodeInput.trim();
    if (!q) return;
    const found = ctx.items.find((i) => i.barcode === q || i.sku === q || i.name.includes(q));
    if (!found) {
      ctx.notify(`لم يتم العثور على صنف بالباركود "${q}"`, 'warn');
      return;
    }
    addItemToLines(found.id, useCost);
    setBarcodeInput('');
  }

  function loadDraftToComposer(doc: DocRow) {
    try {
      const parsed = JSON.parse(doc.lines_json || '[]') as DraftLine[];
      setEditingDraftId(doc.id);
      setPartyId(doc.party_id || '');
      setRepId(doc.rep_id || ctx.user.repId || '');
      setDocDate(doc.date || getLocalToday());
      setPayMethod((doc.pay_method as 'cash' | 'credit' | 'bank' | 'card' | 'partial') || 'cash');
      setPaidAmount(Number(doc.paid || 0));
      setCurrency(doc.currency || curr);
      setTaxMode((doc.tax_mode as 'exclusive' | 'inclusive') || ctx.settings.taxMode || 'exclusive');
      setTaxKind((doc.tax_kind as 'standard' | 'zero' | 'exempt') || 'standard');
      setMemo(doc.memo || '');
      setLines(
        parsed.map((l) => {
          const it = ctx.items.find((x) => x.id === l.itemId);
          const resolvedName = (l.name || l.itemName || it?.name || '').trim() || 'صنف';
          return {
            itemId: l.itemId,
            name: resolvedName,
            itemName: resolvedName,
            barcode: l.barcode || it?.barcode || it?.sku || '',
            note: l.note || '',
            qty: Number(l.qty || 1),
            unitFactor: Number(l.unitFactor || 1),
            unitName: l.unitName || 'حبة',
            price: Number(l.price || 0),
            discount: Number(l.discount || 0),
            discountType: l.discountType || 'amount',
            discountInput: l.discountInput !== undefined ? Number(l.discountInput) : Number(l.discount || 0),
            priceTier: l.priceTier || 1,
            total: l.total,
            condition: l.condition || 'good',
          };
        }),
      );
      ctx.go(doc.kind === 'purchase' ? 'ORV-037' : 'ORV-013');
    } catch {
      ctx.notify('تعذر تحميل بنود المسودة', 'err');
    }
  }

  async function submitDraft(kind: string) {
    if (lines.length === 0) {
      ctx.notify('أضف صنفاً واحداً على الأقل لحفظ المسودة.', 'warn');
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
          kind,
          date: docDate,
          partyId: partyId || null,
          repId: repId || null,
          shiftId: null,
          payMethod,
          paid: totals.paid,
          currency,
          exchangeRate,
          taxMode,
          taxKind,
          memo,
          lines: enrichedLines,
        },
        editingDraftId || undefined,
      );
      setEditingDraftId(null);
      setLines([]);
      setMemo('');
      ctx.go(kind === 'purchase' ? 'ORV-036' : 'ORV-012');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'فشل حفظ المسودة', 'err');
    } finally {
      setSubmitting(false);
    }
  }

  async function submitDoc(kind: string, overridePayMethod?: 'cash' | 'bank'): Promise<boolean> {
    if (lines.length === 0) {
      ctx.notify('أضف صنفاً واحداً على الأقل.', 'warn');
      return false;
    }
    for (const l of lines) {
      if (!Number.isFinite(Number(l.qty)) || Number(l.qty) <= 0) {
        ctx.notify('الكمية يجب أن تكون أكبر من صفر لجميع الأصناف.', 'warn');
        return false;
      }
      if (!Number.isFinite(Number(l.price)) || Number(l.price) < 0) {
        ctx.notify('السعر أو التكلفة غير صالحة.', 'warn');
        return false;
      }
    }
    if ((kind === 'sale_return' || kind === 'purchase_return') && !origDocId) {
      ctx.notify(kind === 'purchase_return' ? 'اختر فاتورة الشراء الأصلية أولاً.' : 'اختر فاتورة البيع الأصلية أولاً.', 'warn');
      return false;
    }
    if ((kind === 'sale_return' || kind === 'purchase_return') && (payMethod === 'credit' || payMethod === 'partial') && !partyId) {
      ctx.notify(kind === 'purchase_return' ? 'المرتجع الآجل يتطلب فاتورة مرتبطة بمورد.' : 'المرتجع الآجل يتطلب فاتورة مرتبطة بعميل.', 'warn');
      return false;
    }
    const maxDiscPct = Number(ctx.settings.maxDiscountPct ?? 100);
    if ((kind === 'sale' || kind === 'pos') && maxDiscPct < 100) {
      for (const l of lines) {
        const gross = Math.max(0, Number(l.qty || 0) * Number(l.price || 0));
        const pct = gross > 0 ? (Number(l.discount || 0) / gross) * 100 : 0;
        if (pct > maxDiscPct + 0.01) {
          ctx.notify(`تجاوز الخصم الحد المسموح به في إعدادات المبيعات (${maxDiscPct}%)`, 'err');
          return false;
        }
      }
    }
    if ((kind === 'sale' || kind === 'pos') && ctx.settings.preventBelowCost) {
      for (const l of lines) {
        const it = ctx.items.find((x) => x.id === l.itemId);
        if (it && !it.is_service && Number(it.cost || 0) > 0) {
          const unitCost = Number(it.cost || 0) * (Number(l.unitFactor) || 1);
          const effectiveLinePrice = Number(l.price || 0) - (Number(l.qty) > 0 ? Number(l.discount || 0) / Number(l.qty) : 0);
          if (effectiveLinePrice < unitCost) {
            ctx.notify(`لا يُسمح بالبيع بأقل من سعر التكلفة للصنف (${it.name}). سعر التكلفة: ${unitCost} والمحدد: ${effectiveLinePrice}`, 'err');
            return false;
          }
        }
      }
    }
    const effectivePay = overridePayMethod || payMethod;
    const effectivePaid = effectivePay === 'cash' || effectivePay === 'bank' ? totals.total : totals.paid;
    const enrichedLines = lines.map((l) => {
      const it = ctx.items.find((x) => x.id === l.itemId);
      const resolvedName = l.name || l.itemName || it?.name || l.itemId || 'صنف';
      const lineTotal = Math.max(0, Number(l.qty || 0) * Number(l.price || 0) - Number(l.discount || 0));
      const locVal =
        kind === 'purchase_return' && retWarehouseId
          ? `wh:${retWarehouseId}`
          : (l as DraftLine & { loc?: string }).loc;
      return {
        ...l,
        name: resolvedName,
        itemName: resolvedName,
        barcode: l.barcode || it?.barcode || '',
        total: lineTotal,
        ...(locVal ? { loc: locVal } : {}),
      };
    });
    if (kind === 'load' && !repId) {
      ctx.notify('يجب تحديد المندوب المستلم للعهدة البضاعية', 'warn');
      return false;
    }
    if (kind === 'load' && enrichedLines.length === 0) {
      ctx.notify('يجب إضافة صنف واحد على الأقل للتحميل', 'warn');
      return false;
    }
    setSubmitting(true);
    try {
      const res = (await ctx.postDoc(
        {
          id: editingDraftId || undefined,
          kind,
          date: docDate,
          partyId: partyId || null,
          repId: repId || null,
          shiftId: null,
          warehouseId: kind === 'purchase_return' && retWarehouseId ? retWarehouseId : undefined,
          payMethod: kind === 'order' || kind === 'quote' ? 'credit' : effectivePay,
          paid: kind === 'order' || kind === 'quote' ? 0 : effectivePaid,
          currency,
          exchangeRate,
          taxMode,
          taxKind,
          memo,
          reason: returnReason,
          origDocId: origDocId || null,
          expiresAt: kind === 'quote' || kind === 'order' ? quoteExpiresAt : undefined,
          lines: enrichedLines,
        },
        `${labelKind(kind, ctx.lang)} (${formatMoney(totals.total, currency, ctx.lang)})`,
      )) as { doc?: { id?: string }; error?: string; pendingApproval?: boolean; queuedOffline?: boolean } | null;
      if (res?.error) {
        ctx.notify(res.error, 'warn');
        return false;
      }
      setEditingDraftId(null);
      setOrigDocId('');
      setLines([]);
      setMemo('');
      setReturnReason('');
      setRetWarehouseId('');
      const docObj = res?.doc;
      if (kind === 'sale_return' || kind === 'purchase_return') {
        setReturnCreateOpen(false);
      } else if (docObj?.id && (kind === 'sale' || kind === 'pos')) {
        ctx.go('ORV-016', { docId: docObj.id });
      } else if (kind === 'purchase') {
        ctx.go('ORV-036');
      } else if (kind === 'quote') {
        ctx.go('ORV-019');
      } else if (kind === 'load') {
        ctx.notify('تم اعتماد وترحيل سند تحميل العهدة البضاعية بنجاح', 'ok');
        ctx.go('ORV-058');
      }
      return true;
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'فشل الترحيل', 'err');
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  // ==================== ORV-012 SALES LIST / ORV-036 PURCHASES LIST ====================
  if (sc === 'ORV-012' || sc === 'ORV-036') {
    const isPur = sc === 'ORV-036';
    const rawList = ctx.docs.filter((d) => (isPur ? d.kind === 'purchase' : ['sale', 'pos'].includes(d.kind)));
    const dateFiltered = rawList.filter((d) => {
      if (dateFrom && d.date < dateFrom) return false;
      if (dateTo && d.date > dateTo) return false;
      return true;
    });
    const list = dateFiltered.filter((d) => {
      if (statusFilter === 'unpaid') {
        if (d.status !== 'posted' || Number(d.remaining || 0) <= 0.005) return false;
      } else if (statusFilter !== 'all' && d.status !== statusFilter) {
        return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          d.code.toLowerCase().includes(q) ||
          (d.supplier_invoice_no || '').toLowerCase().includes(q) ||
          (d.party_name || '').toLowerCase().includes(q) ||
          (d.party_shop_name || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
    const localSortedList = [...list].sort((a, b) => {
      if (sortBy === 'oldest') return new Date(a.date).getTime() - new Date(b.date).getTime();
      if (sortBy === 'amount_desc') return Number(b.total) - Number(a.total);
      if (sortBy === 'amount_asc') return Number(a.total) - Number(b.total);
      return new Date(b.date).getTime() - new Date(a.date).getTime();
    });
    const useServerPaging = Boolean(ctx.online && pagedDocsRes?.pagination);
    const sortedList = useServerPaging && pagedDocsRes ? pagedDocsRes.docs : localSortedList;
    const postedSum =
      useServerPaging && pagedDocsRes?.summary
        ? pagedDocsRes.summary.postedTotal
        : dateFiltered.filter((d) => d.status === 'posted').reduce((s, d) => s + Number(d.total || 0), 0);
    const draftsCount =
      useServerPaging && pagedDocsRes?.summary
        ? pagedDocsRes.summary.draftsCount
        : rawList.filter((d) => d.status === 'draft').length;
    const paginationInfo = useServerPaging ? pagedDocsRes?.pagination : undefined;

    const shareInvoiceWhatsApp = (d: DocRow) => {
      const p = d.party_id ? ctx.parties.find((x) => x.id === d.party_id) || null : null;
      const docLines = safeParseLines(d.lines_json);
      openDocShare({ ...d, lines_json: JSON.stringify(docLines) }, p);
    };

    return (
      <div className="space-y-3">
        {isPur ? (
          <div className={`${cardCls} p-3.5 flex items-center justify-between gap-3`}>
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-[var(--mu)]">
                إجمالي مشتريات الفترة
              </div>
              <div className="text-[22px] font-extrabold tabular-nums text-[var(--brand)] leading-tight mt-0.5">
                {formatMoney(postedSum, curr, ctx.lang)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => ctx.go('ORV-030')}
              className={`${btnSecondary} min-h-[40px] px-3 text-[13px] shrink-0`}
            >
              الموردون
            </button>
          </div>
        ) : (
          /* Clean All Invoices Period Total Card (accessed via Customers -> المزيد -> كل الفواتير) */
          <div className={`${cardCls} p-3.5 flex items-center justify-between gap-3`}>
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-[var(--mu)]">
                إجمالي مبيعات الفترة
              </div>
              <div className="text-[22px] font-extrabold tabular-nums text-[var(--brand)] leading-tight mt-0.5">
                {formatMoney(postedSum, curr, ctx.lang)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => ctx.go('ORV-022')}
              className={`${btnSecondary} min-h-[40px] px-3 text-[13px] shrink-0`}
            >
              العملاء
            </button>
          </div>
        )}

        {/* Compact Search, Date Range & Filter Toolbar */}
        <div className={`${cardCls} p-2.5 flex flex-col gap-2`}>
          <div className="flex items-center gap-2 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isPur ? 'بحث بالرقم أو المورد' : 'بحث بالرقم أو العميل'}
                className={`${inputCls} min-h-[40px] py-1.5 ps-9 pe-9 text-[13px]`}
              />
              {search && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setSearch('')}
                  className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <select
              aria-label="ترتيب الفواتير"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className={`${inputCls} !w-auto min-w-[104px] max-w-[128px] min-h-[40px] py-1.5 px-2.5 text-[12.5px] font-bold shrink-0`}
            >
              <option value="newest">الأحدث</option>
              <option value="oldest">الأقدم</option>
              <option value="amount_desc">الأعلى مبلغاً</option>
              <option value="amount_asc">الأقل مبلغاً</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11.5px] font-semibold text-[var(--mu)] space-y-1">
              <span>من تاريخ</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className={`${inputCls} min-h-[38px] py-1 px-2 text-[12.5px] tabular-nums`}
              />
            </label>
            <label className="text-[11.5px] font-semibold text-[var(--mu)] space-y-1">
              <span>إلى تاريخ</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className={`${inputCls} min-h-[38px] py-1 px-2 text-[12.5px] tabular-nums`}
              />
            </label>
          </div>

          <div className={`grid gap-1.5 ${draftsCount > 0 || statusFilter === 'draft' ? 'grid-cols-4' : 'grid-cols-3'}`}>
            {[
              { k: 'all', l: 'الكل' },
              { k: 'unpaid', l: 'غير المسددة' },
              { k: 'void', l: 'ملغاة' },
              ...(draftsCount > 0 || statusFilter === 'draft' ? [{ k: 'draft', l: `معلقة (${draftsCount})` }] : []),
            ].map((st) => (
              <button
                key={st.k}
                type="button"
                onClick={() => setStatusFilter(st.k)}
                className={`min-h-[36px] px-1.5 rounded-xl text-[12px] font-bold cursor-pointer transition-colors whitespace-nowrap truncate ${
                  statusFilter === st.k
                    ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold shadow-[var(--shadow-sm)]'
                    : 'bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)] border border-[var(--bd)]/60'
                }`}
              >
                {st.l}
              </button>
            ))}
          </div>

          {dateFrom && dateTo && dateFrom > dateTo && (
            <div className="text-[11.5px] font-bold text-[var(--expense)] bg-[var(--expense-soft)] px-2.5 py-1.5 rounded-[var(--r-sm)]">
              تاريخ البداية بعد تاريخ النهاية — عدّل النطاق الزمني لعرض النتائج.
            </div>
          )}

          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
              className="text-[12px] font-bold text-[var(--pri)] text-start cursor-pointer"
            >
              مسح فلتر التاريخ
            </button>
          )}
        </div>

        {pagedLoading && (
          <div className="px-3 py-2 rounded-[var(--r-sm)] bg-[var(--surface-2)] text-[12px] font-semibold text-[var(--mu)]">
            جاري تحديث قائمة الفواتير...
          </div>
        )}
        {pagedError && (
          <div className="px-3 py-2 rounded-[var(--r-sm)] bg-[var(--expense-soft)] border border-[var(--expense)]/30 text-[12px] font-semibold text-[var(--expense)] flex items-center justify-between gap-2">
            <span>{pagedError}</span>
            <button
              type="button"
              onClick={() => setListReloadNonce((n) => n + 1)}
              className="underline font-bold cursor-pointer shrink-0"
            >
              إعادة المحاولة
            </button>
          </div>
        )}

        {/* Invoice List */}
        {sortedList.length === 0 ? (
          <EmptyState
            text="لا توجد فواتير مطابقة للبحث."
            action={
              isPur && ctx.can('ORV-037', 'add') ? (
                <button type="button" onClick={() => ctx.go('ORV-037')} className={btnPrimary}>
                  <Plus className="w-4 h-4" />
                  <span>فاتورة شراء جديدة</span>
                </button>
              ) : !isPur && ctx.can('ORV-013', 'add') ? (
                <button type="button" onClick={() => ctx.go('ORV-013')} className={btnPrimary}>
                  <Plus className="w-4 h-4" />
                  <span>فاتورة بيع جديدة</span>
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-2.5">
            {sortedList.map((d) => {
              const isDraft = d.status === 'draft';
              const isVoid = d.status === 'void';
              const statusText = isVoid ? 'ملغاة' : isDraft ? 'معلقة' : Number(d.remaining || 0) > 0.005 ? 'غير مسددة' : 'مسددة';
              const statusColor = isVoid
                ? 'text-[var(--er)]'
                : isDraft || Number(d.remaining || 0) > 0.005
                  ? 'text-[var(--wa)]'
                  : 'text-[var(--ok)]';
              return (
                <div
                  key={d.id}
                  onClick={() => {
                    if (!isDraft) ctx.go('ORV-016', { docId: d.id });
                  }}
                  className={`${cardCls} p-3.5 space-y-2.5 ${!isDraft ? 'cursor-pointer' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-[15px] text-[var(--tx)] leading-snug truncate">
                          {d.party_shop_name || d.party_name || (isPur ? 'مورد نقدي' : 'مبيعات بدون عميل')}
                        </span>
                        <span className={`text-[12px] font-bold shrink-0 ${statusColor}`}>
                          · {statusText}
                        </span>
                      </div>
                      <div className="text-[12px] font-medium text-[var(--mu)] tabular-nums mt-0.5 truncate">
                        {d.code} · {formatDateAr(d.date, ctx.lang)} · {labelPayMethod(d.pay_method)}
                      </div>
                    </div>

                    <div className="text-end shrink-0">
                      <div className="font-extrabold text-[15.5px] text-[var(--tx)] tabular-nums leading-tight">
                        {formatMoney(d.total, d.currency || curr, ctx.lang)}
                      </div>
                      {Number(d.remaining || 0) > 0.005 && !isVoid && (
                        <div className="text-[12px] font-bold text-[var(--wa)] tabular-nums mt-0.5">
                          متبقي: {formatNum(d.remaining)}
                        </div>
                      )}
                    </div>
                  </div>

                  {!isDraft && (
                    <div
                      className={`grid gap-1.5 pt-2 border-t border-[var(--bd)]/70 ${isPur ? 'grid-cols-3' : 'grid-cols-4'}`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => ctx.go('ORV-016', { docId: d.id })}
                        className="min-h-[38px] px-1 rounded-[10px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--tx)] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer active:scale-95"
                      >
                        <Eye className="w-3.5 h-3.5 shrink-0" />
                        <span>عرض</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const docLines = safeParseLines(d.lines_json);
                          const p = d.party_id ? ctx.parties.find((x) => x.id === d.party_id) || null : null;
                          printInvoiceHtml({ doc: { ...d, lines_json: JSON.stringify(docLines) }, settings: ctx.settings, party: p, lang: ctx.lang }).catch(() =>
                            ctx.notify('تعذر فتح الطباعة — اضغط مشاركة لتنزيل PDF', 'warn'),
                          );
                        }}
                        className="min-h-[38px] px-1 rounded-[10px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--pri)] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer active:scale-95"
                      >
                        <Printer className="w-3.5 h-3.5 shrink-0" />
                        <span>طباعة</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => shareInvoiceWhatsApp(d)}
                        className="min-h-[38px] px-1 rounded-[10px] bg-[var(--income-soft)] border border-[var(--ok)]/25 text-[var(--ok)] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer active:scale-95"
                      >
                        <Share2 className="w-3.5 h-3.5 shrink-0" />
                        <span>مشاركة</span>
                      </button>
                      {!isVoid && ctx.can(isPur ? 'ORV-039' : 'ORV-021', 'add') && (
                        <button
                          type="button"
                          onClick={() => ctx.go(isPur ? 'ORV-039' : 'ORV-021', { returnDocId: d.id })}
                          className="min-h-[38px] px-1 rounded-[10px] bg-[var(--expense-soft)] border border-[var(--er)]/25 text-[var(--er)] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer active:scale-95"
                        >
                          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                          <span>مرتجع</span>
                        </button>
                      )}
                    </div>
                  )}

                  {isDraft && (
                    <div
                      className="flex items-center gap-2 mt-2 pt-2 border-t border-[var(--bd)]/70"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {ctx.can(isPur ? 'ORV-037' : 'ORV-013', 'edit') && (
                        <button type="button" onClick={() => loadDraftToComposer(d)} className={`${btnSecondary} min-h-[40px] py-1.5 flex-1 text-[13px]`}>
                          <Edit3 className="w-4 h-4" />
                          <span>تعديل</span>
                        </button>
                      )}
                      {ctx.can(isPur ? 'ORV-037' : 'ORV-013', 'post') && (
                        <button
                          type="button"
                          disabled={postingDraftId === d.id}
                          onClick={async () => {
                            if (postingDraftId) return;
                            setPostingDraftId(d.id);
                            try {
                              const parsed = safeParseLines(d.lines_json);
                              const res = (await ctx.postDoc({
                                id: d.id,
                                kind: d.kind,
                                date: d.date,
                                partyId: d.party_id || null,
                                repId: d.rep_id || null,
                                shiftId: d.shift_id || null,
                                warehouseId: d.warehouse_id || undefined,
                                origDocId: d.orig_doc_id || null,
                                supplierInvoiceNo: d.supplier_invoice_no || undefined,
                                discountType: d.discount_type || undefined,
                                discountValue: Number(d.discount_value || 0),
                                discountAmount: Number(d.discount_amount || 0),
                                payMethod: d.pay_method,
                                paid: d.paid,
                                currency: d.currency,
                                exchangeRate: d.exchange_rate,
                                taxMode: d.tax_mode,
                                taxKind: d.tax_kind,
                                memo: d.memo,
                                lines: parsed,
                              })) as { error?: string } | null;
                              if (res?.error) {
                                ctx.notify(res.error, 'warn');
                                return;
                              }
                              setListReloadNonce((n) => n + 1);
                            } catch (err) {
                              ctx.notify(err instanceof Error ? err.message : 'تعذر ترحيل المسودة', 'err');
                            } finally {
                              setPostingDraftId('');
                            }
                          }}
                          className={`${btnEmerald} min-h-[40px] py-1.5 flex-1 text-[13px] disabled:opacity-50`}
                        >
                          {postingDraftId === d.id ? 'جاري الترحيل...' : 'ترحيل'}
                        </button>
                      )}
                      {ctx.can(isPur ? 'ORV-037' : 'ORV-013', 'delete') && (
                        <button
                          type="button"
                          aria-label={`حذف المسودة ${d.code}`}
                          onClick={() => setPendingDeleteDraft({ id: d.id, code: d.code })}
                          className="w-10 h-10 rounded-[11px] bg-[var(--error-soft)] text-[var(--er)] border border-[var(--er)]/20 inline-flex items-center justify-center shrink-0 cursor-pointer active:scale-95"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {paginationInfo && paginationInfo.totalPages > 1 && (
          <div className={`${cardCls} p-2.5 flex items-center justify-between gap-2`} data-testid="docs-pagination">
            <button
              type="button"
              disabled={pagedLoading || paginationInfo.page <= 1}
              onClick={() => setListPage((p) => Math.max(1, p - 1))}
              className={`${btnSecondary} min-h-[38px] px-3 text-[12.5px] disabled:opacity-45`}
            >
              <ChevronRight className="w-4 h-4" />
              <span>السابق</span>
            </button>
            <div className="text-[12px] font-bold text-[var(--mu)] tabular-nums text-center">
              صفحة {paginationInfo.page} من {paginationInfo.totalPages} · {paginationInfo.total} فاتورة
            </div>
            <button
              type="button"
              disabled={pagedLoading || !paginationInfo.hasMore}
              onClick={() => setListPage((p) => Math.min(paginationInfo.totalPages, p + 1))}
              className={`${btnSecondary} min-h-[38px] px-3 text-[12.5px] disabled:opacity-45`}
            >
              <span>التالي</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>
        )}

        <ConfirmSheet
          open={Boolean(pendingDeleteDraft)}
          title="تأكيد حذف المسودة"
          message={`هل تريد حذف المسودة (${pendingDeleteDraft?.code || ''})؟ لن يؤثر ذلك على الحسابات لأنها غير مرحلة.`}
          confirmLabel="حذف المسودة"
          tone="danger"
          busy={confirmBusy}
          onCancel={() => setPendingDeleteDraft(null)}
          onConfirm={async () => {
            if (!pendingDeleteDraft) return;
            setConfirmBusy(true);
            try {
              await ctx.deleteDraft(pendingDeleteDraft.id);
              setPendingDeleteDraft(null);
              setListReloadNonce((n) => n + 1);
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر حذف المسودة', 'err');
            } finally {
              setConfirmBusy(false);
            }
          }}
        />
      </div>
    );
  }

  // ==================== ORV-037 REDESIGNED PURCHASE INVOICE ====================
  if (sc === 'ORV-037') {
    return (
      <PurchaseInvoiceScreen
        ctx={ctx}
        partyId={partyId}
        setPartyId={setPartyId}
        docDate={docDate}
        setDocDate={setDocDate}
        supplierInvoiceNo={supplierInvoiceNo}
        setSupplierInvoiceNo={setSupplierInvoiceNo}
        discountType={discountType}
        setDiscountType={setDiscountType}
        discountValue={discountValue}
        setDiscountValue={setDiscountValue}
        payMethod={payMethod}
        setPayMethod={setPayMethod}
        paidAmount={paidAmount}
        setPaidAmount={setPaidAmount}
        currency={currency}
        exchangeRate={exchangeRate}
        taxMode={taxMode}
        taxKind={taxKind}
        memo={memo}
        setMemo={setMemo}
        lines={lines}
        setLines={setLines}
        editingDraftId={editingDraftId}
        setEditingDraftId={setEditingDraftId}
        origDocId={origDocId}
        setOrigDocId={setOrigDocId}
        submitting={submitting}
        setSubmitting={setSubmitting}
      />
    );
  }

  // ==================== ORV-013 / ORV-014 / ORV-015 REDESIGNED SALES INVOICE ====================
  if (['ORV-013', 'ORV-014', 'ORV-015'].includes(sc)) {
    const salesPayMethod: 'cash' | 'credit' | 'bank' | 'partial' = payMethod === 'card' ? 'bank' : payMethod;
    const setSalesPayMethod: React.Dispatch<React.SetStateAction<'cash' | 'credit' | 'bank' | 'partial'>> = (val) => {
      setPayMethod((prev) => {
        const cur: 'cash' | 'credit' | 'bank' | 'partial' = prev === 'card' ? 'bank' : prev;
        return typeof val === 'function' ? val(cur) : val;
      });
    };
    return (
      <SalesInvoiceScreen
        mode="sale"
        ctx={ctx}
        partyId={partyId}
        setPartyId={setPartyId}
        repId={repId}
        docDate={docDate}
        setDocDate={setDocDate}
        payMethod={salesPayMethod}
        setPayMethod={setSalesPayMethod}
        paidAmount={paidAmount}
        setPaidAmount={setPaidAmount}
        currency={currency}
        exchangeRate={exchangeRate}
        taxMode={taxMode}
        taxKind={taxKind}
        memo={memo}
        setMemo={setMemo}
        lines={lines}
        setLines={setLines}
        editingDraftId={editingDraftId}
        setEditingDraftId={setEditingDraftId}
        origDocId={origDocId}
        setOrigDocId={setOrigDocId}
        submitting={submitting}
        setSubmitting={setSubmitting}
      />
    );
  }

  // ==================== ORV-038 PURCHASE GOODS RECEIVING ====================
  if (sc === 'ORV-038') {
    const activeWarehouses = ctx.warehouses.filter((w) => w.kind !== 'damaged');
    const defaultWhId =
      (ctx.settings.defaultWarehouseId && activeWarehouses.some((w) => w.id === ctx.settings.defaultWarehouseId)
        ? ctx.settings.defaultWarehouseId
        : activeWarehouses[0]?.id) || '';
    const effectiveWhId =
      receiveWhId && activeWarehouses.some((w) => w.id === receiveWhId) ? receiveWhId : defaultWhId;

    const sourceDocs = receiveDocsList ?? ctx.docs;
    const rq = receiveSearch.trim().toLowerCase();
    const allPurchaseOrders = sourceDocs.filter((d) => d.kind === 'order' && d.status === 'posted');
    const purchaseOrders = allPurchaseOrders.filter((ord) => {
      const st = ord.order_status === 'invoiced' ? 'invoiced' : ord.order_status === 'received' ? 'received' : 'pending';
      if (receiveStatusFilter !== 'all' && st !== receiveStatusFilter) return false;
      if (!rq) return true;
      return (
        ord.code.toLowerCase().includes(rq) ||
        (ord.party_name || '').toLowerCase().includes(rq) ||
        (ord.party_shop_name || '').toLowerCase().includes(rq)
      );
    });
    const allPostedPurchases = sourceDocs.filter((d) => d.kind === 'purchase' && d.status === 'posted');
    const postedPurchases = allPostedPurchases.filter((inv) => {
      const confirmed = inv.order_status === 'received';
      if (receiveStatusFilter === 'pending' && confirmed) return false;
      if ((receiveStatusFilter === 'received' || receiveStatusFilter === 'invoiced') && !confirmed) return false;
      if (!rq) return true;
      return (
        inv.code.toLowerCase().includes(rq) ||
        (inv.party_name || '').toLowerCase().includes(rq) ||
        (inv.party_shop_name || '').toLowerCase().includes(rq) ||
        (inv.supplier_invoice_no || '').toLowerCase().includes(rq)
      );
    });
    const activeReceiveOrder = receiveOrderId ? allPurchaseOrders.find((o) => o.id === receiveOrderId) || null : null;

    const submitPurchaseReceive = async () => {
      if (lines.length === 0) {
        ctx.notify('أضف صنفاً واحداً على الأقل للاستلام.', 'warn');
        return;
      }
      if (!effectiveWhId) {
        ctx.notify('اختر المستودع المستلم أولاً.', 'err');
        return;
      }
      for (const l of lines) {
        if (!Number.isFinite(Number(l.qty)) || Number(l.qty) <= 0) {
          ctx.notify('الكمية المستلمة يجب أن تكون أكبر من صفر لجميع الأصناف.', 'warn');
          return;
        }
        if (!Number.isFinite(Number(l.price)) || Number(l.price) < 0) {
          ctx.notify('تكلفة الوحدة غير صالحة.', 'warn');
          return;
        }
      }
      const effectivePaid = payMethod === 'cash' || payMethod === 'bank' || payMethod === 'card' ? totals.total : totals.paid;
      const enrichedLines = lines.map((l) => {
        const it = ctx.items.find((x) => x.id === l.itemId);
        const resolvedName = l.name || l.itemName || it?.name || l.itemId || 'صنف';
        const lineTotal = Math.max(0, Number(l.qty || 0) * Number(l.price || 0) - Number(l.discount || 0));
        return {
          ...l,
          name: resolvedName,
          itemName: resolvedName,
          barcode: l.barcode || it?.barcode || '',
          loc: `wh:${effectiveWhId}`,
          total: lineTotal,
        };
      });
      setSubmitting(true);
      try {
        if (receiveOrderId) {
          await apiFetch(`/api/docs/${receiveOrderId}/receive`, {
            method: 'POST',
            body: JSON.stringify({
              warehouseId: effectiveWhId,
              date: docDate,
              memo: memo || 'استلام بضاعة من طلب شراء',
              lines: enrichedLines,
            }),
          });
          await ctx.refreshAll();
          setReceiveOrderId('');
          setLines([]);
          setMemo('');
          setListReloadNonce((n) => n + 1);
          ctx.notify('تم استلام البضاعة للمستودع (بانتظار فاتورة المورد)', 'ok');
        } else {
          if ((payMethod === 'credit' || payMethod === 'partial') && !partyId) {
            ctx.notify('الاستلام الآجل أو الجزئي يتطلب تحديد المورد.', 'warn');
            return;
          }
          const res = (await ctx.postDoc(
            {
              kind: 'purchase',
              date: docDate,
              partyId: partyId || null,
              warehouseId: effectiveWhId,
              payMethod,
              paid: effectivePaid,
              currency,
              exchangeRate,
              taxMode,
              taxKind,
              origDocId: null,
              memo: memo || 'استلام مشتريات للمستودع',
              lines: enrichedLines,
            },
            `استلام مشتريات (${formatMoney(totals.total, currency, ctx.lang)})`,
          )) as { error?: string; pendingApproval?: boolean; queuedOffline?: boolean } | null;
          if (res?.error) {
            ctx.notify(res.error, 'warn');
            return;
          }
          setLines([]);
          setMemo('');
          setListReloadNonce((n) => n + 1);
        }
      } catch (err) {
        ctx.notify(err instanceof Error ? err.message : 'تعذر اعتماد الاستلام', 'err');
      } finally {
        setSubmitting(false);
      }
    };

    const confirmInvoiceReceiveOnly = async (doc: DocRow) => {
      if (!effectiveWhId) {
        ctx.notify('اختر المستودع المستلم أولاً.', 'warn');
        return;
      }
      setReceiveBusyId(doc.id);
      try {
        await apiFetch(`/api/docs/${doc.id}/receive`, {
          method: 'POST',
          body: JSON.stringify({ warehouseId: effectiveWhId }),
        });
        await ctx.refreshAll();
        setListReloadNonce((n) => n + 1);
        ctx.notify('تم توثيق استلام فاتورة الشراء دون تكرار إضافة المخزون', 'ok');
      } catch (err) {
        ctx.notify(err instanceof Error ? err.message : 'تعذر توثيق الاستلام', 'err');
      } finally {
        setReceiveBusyId('');
      }
    };

    return (
      <div className="space-y-3" data-testid="purchase-receiving-view">
        <ScreenHeader
          code="ORV-038"
          lang={ctx.lang}
          title="استلام البضاعة — المشتريات"
          subtitle="استلام طلبات وفواتير الشراء للمستودع دون تكرار إضافة المخزون"
          actions={
            <button type="button" onClick={() => ctx.go('ORV-036')} className={btnSecondary}>
              فواتير الشراء
            </button>
          }
        />

        <SectionTabs tabs={purchasesTabs} activeId="ORV-038" onSelect={(id) => ctx.go(id)} />

        <div className={`${cardCls} p-3 space-y-2.5`}>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { id: 'orders' as const, label: `طلبات الشراء (${allPurchaseOrders.length})` },
              { id: 'invoices' as const, label: `فواتير الشراء (${allPostedPurchases.length})` },
              { id: 'direct' as const, label: 'استلام جديد' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setReceiveTab(t.id);
                  if (t.id === 'direct') {
                    setReceiveOrderId('');
                  }
                  if (t.id === 'invoices' && receiveStatusFilter === 'invoiced') {
                    setReceiveStatusFilter('all');
                  }
                }}
                className={`min-h-[38px] px-1.5 rounded-xl text-[11.5px] font-bold cursor-pointer truncate ${
                  receiveTab === t.id
                    ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold shadow-[var(--shadow-sm)]'
                    : 'bg-[var(--surface-2)] text-[var(--mu)] border border-[var(--bd)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المستودع المستلم</label>
            <select
              aria-label="المستودع المستلم"
              className={inputCls}
              value={effectiveWhId}
              onChange={(e) => setReceiveWhId(e.target.value)}
            >
              {activeWarehouses.length === 0 && <option value="">لا توجد مستودعات نشطة</option>}
              {activeWarehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>

          {receiveTab !== 'direct' && (
            <div className="space-y-2 pt-1 border-t border-[var(--bd)]/70">
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  value={receiveSearch}
                  onChange={(e) => setReceiveSearch(e.target.value)}
                  placeholder="بحث برقم المستند أو اسم المورد..."
                  className={`${inputCls} min-h-[38px] py-1.5 ps-9 pe-9 text-[12.5px]`}
                />
                {receiveSearch && (
                  <button
                    type="button"
                    aria-label="مسح البحث"
                    onClick={() => setReceiveSearch('')}
                    className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className={`grid gap-1.5 ${receiveTab === 'orders' ? 'grid-cols-4' : 'grid-cols-3'}`}>
                {(receiveTab === 'orders'
                  ? [
                      { k: 'all' as const, l: 'الكل' },
                      { k: 'pending' as const, l: 'بانتظار' },
                      { k: 'received' as const, l: 'مستلم' },
                      { k: 'invoiced' as const, l: 'مفوتر' },
                    ]
                  : [
                      { k: 'all' as const, l: 'الكل' },
                      { k: 'pending' as const, l: 'غير موثق' },
                      { k: 'received' as const, l: 'موثق' },
                    ]
                ).map((st) => (
                  <button
                    key={st.k}
                    type="button"
                    onClick={() => setReceiveStatusFilter(st.k)}
                    className={`min-h-[34px] px-1 rounded-xl text-[11.5px] font-bold cursor-pointer truncate ${
                      receiveStatusFilter === st.k
                        ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold'
                        : 'bg-[var(--surface-2)] text-[var(--mu)] border border-[var(--bd)]'
                    }`}
                  >
                    {st.l}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {receiveLoading && (
          <div className="px-3 py-2 rounded-[var(--r-sm)] bg-[var(--surface-2)] text-[12px] font-semibold text-[var(--mu)]">
            جاري تحديث قائمة الاستلام...
          </div>
        )}
        {receiveError && (
          <div className="px-3 py-2 rounded-[var(--r-sm)] bg-[var(--expense-soft)] border border-[var(--expense)]/30 text-[12px] font-semibold text-[var(--expense)] flex items-center justify-between gap-2">
            <span>{receiveError}</span>
            <button
              type="button"
              onClick={() => setListReloadNonce((n) => n + 1)}
              className="underline font-bold cursor-pointer shrink-0"
            >
              إعادة المحاولة
            </button>
          </div>
        )}

        {receiveTab === 'orders' && (
          <div className="space-y-2.5">
            {purchaseOrders.length === 0 ? (
              <EmptyState
                text={receiveSearch || receiveStatusFilter !== 'all' ? 'لا توجد طلبات مطابقة للبحث أو التصفية.' : 'لا توجد طلبات شراء مسجلة حالياً.'}
                action={
                  <button type="button" onClick={() => setReceiveTab('direct')} className={btnPrimary}>
                    تسجيل استلام مشتريات جديد
                  </button>
                }
              />
            ) : (
              <div className={listGroupCls}>
                {purchaseOrders.map((ord) => {
                  const isInvoiced = ord.order_status === 'invoiced';
                  const isReceived = ord.order_status === 'received' || isInvoiced;
                  return (
                    <div key={ord.id} className="px-3.5 py-3 flex items-center justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-[14.5px] text-[var(--tx)] truncate">{ord.party_name || 'مورد عام'}</span>
                          <span className={`text-[11.5px] font-bold shrink-0 ${isReceived ? 'text-[var(--ok)]' : 'text-[var(--wa)]'}`}>
                            · {isInvoiced ? 'مستلم ومفوتر' : isReceived ? 'تم الاستلام' : 'بانتظار الاستلام'}
                          </span>
                        </div>
                        <div className="text-[12px] text-[var(--mu)] tabular-nums mt-0.5 truncate">
                          {ord.code} · {formatDateAr(ord.date, ctx.lang)} · {formatMoney(ord.total, ord.currency || curr, ctx.lang)}
                        </div>
                      </div>
                      {!isReceived ? (
                        ctx.can('ORV-038', 'post') ? (
                          <button
                            type="button"
                            onClick={() => {
                              const parsed = safeParseLines(ord.lines_json);
                              setReceiveOrderId(ord.id);
                              setPartyId(ord.party_id || '');
                              setMemo(`استلام طلب شراء ${ord.code}`);
                              setLines(parsed.map((x) => ({ ...x, discount: Number(x.discount || 0), condition: 'good' })));
                            }}
                            className={`${btnEmerald} min-h-[36px] px-3 text-[12px] shrink-0`}
                          >
                            تحضير الاستلام
                          </button>
                        ) : null
                      ) : !isInvoiced && ctx.can('ORV-037', 'add') ? (
                        <button
                          type="button"
                          onClick={() => {
                            const parsed = safeParseLines(ord.lines_json);
                            setEditingDraftId(null);
                            setOrigDocId(ord.id);
                            setPartyId(ord.party_id || '');
                            setMemo(`فوترة طلب شراء ${ord.code}`);
                            setLines(parsed.map((x) => ({ ...x, discount: Number(x.discount || 0), condition: 'good' })));
                            ctx.go('ORV-037');
                          }}
                          className={`${btnPrimary} min-h-[36px] px-3 text-[12px] shrink-0`}
                        >
                          فوترة الآن
                        </button>
                      ) : (
                        <span className="text-[11.5px] font-bold text-[var(--ok)] shrink-0">
                          {isInvoiced ? 'مفوتر بالكامل' : 'مستلم — بانتظار الفاتورة'}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {receiveTab === 'invoices' && (
          <div className="space-y-2.5">
            <div className="px-3 py-2.5 rounded-[var(--r-tile)] bg-[var(--primary-soft)] border border-[var(--brand)]/25 text-[12px] font-semibold text-[var(--brand)]">
              فواتير الشراء المرحّلة تضيف الكميات للمخزون تلقائياً عند الترحيل؛ تأكيد الاستلام هنا يوثّق التسليم دون تكرار إضافة المخزون.
            </div>
            {postedPurchases.length === 0 ? (
              <EmptyState text={receiveSearch || receiveStatusFilter !== 'all' ? 'لا توجد فواتير مطابقة للبحث أو التصفية.' : 'لا توجد فواتير شراء مرحّلة.'} />
            ) : (
              <div className={listGroupCls}>
                {postedPurchases.map((inv) => {
                  const confirmed = inv.order_status === 'received';
                  return (
                    <div key={inv.id} className="px-3.5 py-3 flex items-center justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-[14.5px] text-[var(--tx)] truncate">{inv.party_name || 'مورد نقدي'}</span>
                          <span className={`text-[11.5px] font-bold shrink-0 ${confirmed ? 'text-[var(--ok)]' : 'text-[var(--brand)]'}`}>
                            · {confirmed ? 'مؤكد الاستلام' : 'أُضيف للمخزون بالفاتورة'}
                          </span>
                        </div>
                        <div className="text-[12px] text-[var(--mu)] tabular-nums mt-0.5 truncate">
                          {inv.code} · {formatDateAr(inv.date, ctx.lang)} · {formatMoney(inv.total, inv.currency || curr, ctx.lang)}
                        </div>
                      </div>
                      {confirmed ? (
                        <span className="text-[11.5px] font-bold text-[var(--ok)] shrink-0 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          موثق
                        </span>
                      ) : ctx.can('ORV-038', 'post') ? (
                        <button
                          type="button"
                          disabled={receiveBusyId === inv.id}
                          onClick={() => confirmInvoiceReceiveOnly(inv)}
                          className={`${btnSecondary} min-h-[36px] px-2.5 text-[12px] shrink-0`}
                        >
                          {receiveBusyId === inv.id ? 'جاري التوثيق...' : 'تأكيد استلام (توثيق)'}
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {(receiveTab === 'direct' || (receiveTab === 'orders' && Boolean(receiveOrderId))) && (
          <div className="space-y-3">
            {receiveOrderId && (
              <div className="px-3 py-2.5 rounded-[var(--r-tile)] bg-[var(--income-soft)] border border-[var(--ok)]/30 text-xs flex items-center justify-between gap-2">
                <span className="font-bold text-[var(--ok)]">
                  استلام بنود طلب الشراء {activeReceiveOrder ? `(${activeReceiveOrder.code})` : ''} — يُضاف المخزون مرة واحدة
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setReceiveOrderId('');
                    setLines([]);
                    setMemo('');
                  }}
                  className="text-[var(--ok)] font-bold underline cursor-pointer shrink-0"
                >
                  إلغاء
                </button>
              </div>
            )}

            <div className={`${cardCls} p-3.5 grid grid-cols-1 gap-2.5`}>
              <div>
                <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">المورد</label>
                <select
                  className={inputCls}
                  value={partyId}
                  disabled={Boolean(receiveOrderId)}
                  onChange={(e) => setPartyId(e.target.value)}
                >
                  <option value="">مورد نقدي عام</option>
                  {suppliers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.shop_name ? `(${p.shop_name})` : ''}{p.active === 0 ? ' — معطل' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className={`grid gap-2 ${receiveOrderId ? 'grid-cols-1' : 'grid-cols-2'}`}>
                <div>
                  <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">التاريخ</label>
                  <input
                    type="date"
                    className={`${inputCls} font-mono-num`}
                    disabled={ctx.user.roleKey !== 'owner' && !ctx.can('ORV-038', 'edit')}
                    value={docDate}
                    onChange={(e) => setDocDate(e.target.value)}
                  />
                </div>
                {!receiveOrderId && (
                  <div>
                    <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">طريقة السداد</label>
                    <select className={inputCls} value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}>
                      <option value="credit">آجل</option>
                      <option value="cash">نقدي</option>
                      <option value="bank">تحويل / شبكة</option>
                      <option value="partial">جزئي</option>
                    </select>
                  </div>
                )}
              </div>
              {!receiveOrderId && payMethod === 'partial' && (
                <div>
                  <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">المبلغ المدفوع</label>
                  <input type="number" min={0} step="any" className={`${inputCls} font-mono-num`} value={paidAmount} onChange={(e) => setPaidAmount(Number(e.target.value))} />
                </div>
              )}
              <div>
                <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">ملاحظات الاستلام</label>
                <input className={inputCls} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="بيان اختياري..." />
              </div>
            </div>

            {receiveTab === 'direct' && (
              <div className={`${cardCls} p-3.5 space-y-2`}>
                <div className="flex gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Barcode className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                    <input
                      value={barcodeInput}
                      onChange={(e) => setBarcodeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleBarcodeAdd(true);
                        }
                      }}
                      placeholder="امسح الباركود أو اسم الصنف..."
                      className={`${inputCls} ps-9`}
                    />
                  </div>
                  <button type="button" onClick={() => handleBarcodeAdd(true)} className={btnSecondary}>
                    إضافة
                  </button>
                  <button
                    type="button"
                    aria-label="مسح باركود بالكاميرا"
                    onClick={() => setReceiveCamOpen(true)}
                    className={`${btnSecondary} min-w-[44px] px-3`}
                  >
                    <Camera className="w-4 h-4 text-[var(--brand)]" />
                  </button>
                </div>
                <select value="" onChange={(e) => e.target.value && addItemToLines(e.target.value, true)} className={inputCls}>
                  <option value="">+ إضافة صنف للاستلام...</option>
                  {ctx.items.filter((it) => !it.is_service && it.active !== 0).map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name} — متاح {formatNum(it.stockQty)} ({formatMoney(it.cost, curr, ctx.lang)})
                    </option>
                  ))}
                </select>
                <BarcodeScannerSheet
                  open={receiveCamOpen}
                  muteSound={ctx.settings.muteSounds}
                  onDetected={(code) => {
                    const q = code.trim().toLowerCase();
                    const found = ctx.items.find(
                      (it) => !it.is_service && it.active !== 0 && ((it.barcode || '').toLowerCase() === q || (it.sku || '').toLowerCase() === q),
                    );
                    if (found) {
                      addItemToLines(found.id, true);
                      ctx.notify(`تمت إضافة: ${found.name}`, 'ok');
                    } else {
                      setBarcodeInput(code);
                      ctx.notify(`لم يُعثر على صنف مخزني بالباركود: ${code}`, 'warn');
                    }
                  }}
                  onClose={() => setReceiveCamOpen(false)}
                />
              </div>
            )}

            {lines.length > 0 && (
              <div className={`${cardCls} p-3.5 space-y-2.5`}>
                {lines.map((l, idx) => {
                  const it = ctx.items.find((x) => x.id === l.itemId);
                  return (
                    <div key={`${l.itemId}-${idx}`} className="p-2.5 rounded-[var(--r-tile)] border border-[var(--bd)] bg-[var(--surface-2)]/60 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[13.5px] text-[var(--tx)] truncate">{it?.name || l.name || l.itemId}</span>
                        <button
                          type="button"
                          aria-label="حذف البند"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="w-8 h-8 rounded-[var(--r-sm)] bg-[var(--expense-soft)] text-[var(--expense)] inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-[var(--mu)] mb-1">الكمية المستلمة</label>
                          <input
                            type="number"
                            min={0.01}
                            step="any"
                            className={`${inputCls} font-mono-num text-center`}
                            value={l.qty}
                            onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: Number(e.target.value) } : r)))}
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[var(--mu)] mb-1">تكلفة الوحدة</label>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            className={`${inputCls} font-mono-num text-center`}
                            value={l.price}
                            onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, price: Number(e.target.value) } : r)))}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div className="flex items-center justify-between pt-2 border-t border-[var(--bd)] text-sm font-bold">
                  <span>إجمالي الاستلام</span>
                  <span className="font-mono-num text-[var(--brand)]">{formatMoney(totals.total, currency, ctx.lang)}</span>
                </div>
                {ctx.can('ORV-038', 'post') && (
                  <button type="button" disabled={submitting} onClick={submitPurchaseReceive} className={`${btnPrimary} w-full`}>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{submitting ? 'جاري الاستلام...' : 'اعتماد استلام البضاعة للمستودع'}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // ==================== ORV-062 CUSTODY LOAD COMPOSER ====================
  if (sc === 'ORV-062') {
    const isPurchase = false;
    const isLoad = true;
    const partiesList = customers;

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          title={editingDraftId ? 'تعديل مسودة تحميل عهدة' : 'تحميل بضاعة عهدة'}
          actions={
            <button type="button" onClick={() => ctx.go('ORV-058')} className={btnSecondary}>
              أرصدة العهد
            </button>
          }
        />

        {isPurchase ? (
          <SectionTabs tabs={purchasesTabs} activeId="ORV-037" onSelect={(id) => ctx.go(id)} />
        ) : !isLoad ? (
          <SectionTabs tabs={salesTabs} activeId="ORV-013" onSelect={(id) => ctx.go(id)} />
        ) : null}

        {editingDraftId && (
          <div className="px-3 py-2.5 rounded-[var(--r-tile)] bg-[var(--warning-soft)] border border-[var(--warning)]/35 text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[var(--warning)]">
              وضع تحرير المسودة: عدّل الأصناف والأسعار ثم احفظ أو رحّل.
            </span>
            <button
              type="button"
              onClick={() => {
                setEditingDraftId(null);
                setLines([]);
                setMemo('');
              }}
              className="text-[var(--warning)] font-semibold underline cursor-pointer"
            >
              إلغاء التحرير
            </button>
          </div>
        )}

        <div className="space-y-3">
          {/* Main Column: Metadata + Item Picker + Lines */}
          <div className="space-y-3">
            {/* Invoice Header Metadata */}
            <div className={`${cardCls} p-3.5 grid grid-cols-1 gap-2.5`}>
              {!isLoad && (
                <div>
                  <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">{isPurchase ? 'المورد' : 'العميل'}</label>
                  <select className={inputCls} value={partyId} onChange={(e) => setPartyId(e.target.value)}>
                    <option value="">{isPurchase ? 'مورد نقدي عام' : 'بدون عميل'}</option>
                    {partiesList.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.shop_name ? `(${p.shop_name})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {(isLoad || !isPurchase) && (
                <div>
                  <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">
                    {isLoad ? 'المندوب المستلم للعهدة (إلزامي)' : 'المندوب / المخزن'}
                  </label>
                  <select
                    className={inputCls}
                    value={repId}
                    disabled={Boolean(ctx.user.repId) && !ctx.user.isIndependent}
                    onChange={(e) => setRepId(e.target.value)}
                  >
                    <option value="">{isLoad ? '-- اختر المندوب المستلم للعهدة --' : 'المستودع الرئيسي'}</option>
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        عهدة: {e.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">التاريخ</label>
                <input type="date" className={`${inputCls} font-mono-num`} value={docDate} onChange={(e) => setDocDate(e.target.value)} />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">العملة</label>
                <select className={inputCls} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                  {CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.symbol}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Barcode & Item Picker */}
            <div className={`${cardCls} p-3.5 space-y-3`}>
              <div className="flex flex-col gap-2">
                <div className="flex gap-2 flex-1 min-w-0">
                  <div className="relative flex-1 min-w-0">
                    <Barcode className="w-4 h-4 text-[var(--text-muted)] absolute top-3.5 start-3 pointer-events-none" />
                    <input
                      value={barcodeInput}
                      onChange={(e) => setBarcodeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleBarcodeAdd(isPurchase || isLoad);
                        }
                      }}
                      placeholder="امسح أو أدخل الباركود أو اسم الصنف..."
                      className={`${inputCls} ps-9`}
                    />
                  </div>
                  <button type="button" onClick={() => handleBarcodeAdd(isPurchase || isLoad)} className={btnSecondary}>
                    إضافة
                  </button>
                  <button
                    type="button"
                    aria-label="مسح باركود بالكاميرا"
                    onClick={() => setComposerCamOpen(true)}
                    className={`${btnSecondary} min-w-[44px] px-3`}
                  >
                    <Camera className="w-4 h-4 text-[var(--brand)]" />
                  </button>
                </div>
                <select
                  value=""
                  onChange={(e) => e.target.value && addItemToLines(e.target.value, isPurchase || isLoad)}
                  className={inputCls}
                >
                  <option value="">+ اختيار صنف أو خدمة...</option>
                  {ctx.items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name} — {it.is_service ? 'خدمة' : `متاح ${it.stockQty}`} ({formatMoney(isPurchase ? it.cost : it.price, curr, ctx.lang)})
                    </option>
                  ))}
                </select>
              </div>
              <BarcodeScannerSheet
                open={composerCamOpen}
                muteSound={ctx.settings.muteSounds}
                onDetected={(code) => {
                  const q = code.trim().toLowerCase();
                  const found = ctx.items.find(
                    (it) => (it.barcode || '').toLowerCase() === q || (it.sku || '').toLowerCase() === q,
                  );
                  if (found) {
                    addItemToLines(found.id, isPurchase || isLoad);
                    ctx.notify(`تمت إضافة: ${found.name}`, 'ok');
                  } else {
                    setBarcodeInput(code);
                    ctx.notify(`لم يُعثر على صنف بالباركود: ${code}`, 'warn');
                  }
                }}
                onClose={() => setComposerCamOpen(false)}
              />

              {/* Line Items with Fast Quantity Stepper */}
              <div className="space-y-2.5">
                {lines.map((l, idx) => {
                  const it = ctx.items.find((x) => x.id === l.itemId);
                  const rowTotal = Math.max(0, l.qty * l.price - l.discount);
                  const priceLocked =
                    !isPurchase && !isLoad && ctx.user.roleKey !== 'owner' && (Boolean(ctx.settings.lockPriceOnSale) || !ctx.can(ctx.screen, 'edit'));
                  return (
                    <div key={`${l.itemId}-${idx}`} className="p-3 rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)]/50 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-[13.5px] text-[var(--text)] leading-snug">
                            {it?.name || l.itemId}
                            {it?.is_service ? <span className="text-[11px] text-[var(--brand)] ms-1">(خدمة)</span> : null}
                          </div>
                          {it && !it.is_service && (
                            <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">
                              المتاح بالمخزون: {formatNum(it.stockQty)} {it.unit_name}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          aria-label="حذف السطر"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="w-9 h-9 inline-flex items-center justify-center text-[var(--expense)] bg-[var(--expense-soft)] hover:bg-[var(--expense)]/15 rounded-[var(--r-sm)] cursor-pointer shrink-0 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2 items-end">
                        <div>
                          <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الوحدة</label>
                          <select
                            className={`${inputCls} text-xs`}
                            value={l.unitFactor}
                            onChange={(e) => updateLineUnit(idx, Number(e.target.value), isPurchase || isLoad)}
                          >
                            <option value={1}>حبة (×1)</option>
                            {ctx.units
                              .filter((u) => u.factor !== 1)
                              .map((u) => (
                                <option key={u.id} value={u.factor}>
                                  {u.name} (×{u.factor})
                                </option>
                              ))}
                            {it && it.unit_factor > 1 && !ctx.units.some((u) => u.factor === it.unit_factor) && (
                              <option value={it.unit_factor}>
                                {it.unit_name} (×{it.unit_factor})
                              </option>
                            )}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الكمية</label>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label="إنقاص الكمية"
                              onClick={() => stepLineQty(idx, -1)}
                              className="w-10 h-11 rounded-[var(--r-sm)] border border-[var(--border-strong)] bg-[var(--card)] text-[var(--text)] hover:border-[var(--primary)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <input
                              type="number"
                              min={0.01}
                              step="any"
                              className={`${inputCls} text-center font-mono-num px-1.5`}
                              value={l.qty}
                              onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: Number(e.target.value) } : r)))}
                            />
                            <button
                              type="button"
                              aria-label="زيادة الكمية"
                              onClick={() => stepLineQty(idx, 1)}
                              className="w-10 h-11 rounded-[var(--r-sm)] border border-[var(--border-strong)] bg-[var(--card)] text-[var(--text)] hover:border-[var(--primary)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                              {isPurchase || isLoad ? 'التكلفة' : 'السعر'}
                              {!isPurchase && !isLoad && ctx.settings.showCostOnSale && it?.cost ? (
                                <span className="ms-1 text-[10px] text-[var(--brand)] font-mono-num" title="سعر التكلفة">
                                  (ت: {formatNum(Number(it.cost) * (l.unitFactor || 1))})
                                </span>
                              ) : null}
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              disabled={priceLocked}
                              title={priceLocked ? 'تعديل السعر غير متاح حسب الإعدادات أو الصلاحيات' : ''}
                              className={`${inputCls} text-center font-mono-num ${
                                priceLocked ? 'opacity-70 cursor-not-allowed bg-[var(--surface-2)]' : ''
                              }`}
                              value={l.price}
                              onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, price: Number(e.target.value) } : r)))}
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الخصم</label>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              className={`${inputCls} text-center font-mono-num`}
                              value={l.discount}
                              onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, discount: Number(e.target.value) } : r)))}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs pt-2 border-t border-[var(--border)]">
                        <span className="text-[var(--text-muted)]">صافي البند</span>
                        <span className="font-mono-num font-bold text-[13.5px] text-[var(--brand)]">{formatMoney(rowTotal, currency, ctx.lang)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {lines.length === 0 && (
                <div className="py-8 text-center text-xs text-[var(--text-muted)] rounded-[var(--r-tile)] border border-dashed border-[var(--border-strong)]">
                  <ShoppingBag className="w-6 h-6 mx-auto mb-1.5 text-[var(--brand)]/60" />
                  اختر أصنافاً من القائمة أو امسح الباركود لإضافتها للفاتورة.
                </div>
              )}
            </div>
          </div>

          {/* Payment & Tax Summary Panel */}
          <div className={`${cardCls} p-4 space-y-3`}>
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
              <h2 className="font-bold text-[14.5px] text-[var(--text)] flex items-center gap-1.5">
                <CreditCard className="w-4 h-4 text-[var(--brand)]" />
                <span>السداد والضريبة والترحيل</span>
              </h2>
              <span className="text-[11px] font-semibold text-[var(--text-muted)] tabular-nums">{lines.length} بنود</span>
            </div>

            {!isLoad && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">نمط الضريبة</label>
                    <select className={inputCls} value={taxMode} onChange={(e) => setTaxMode(e.target.value as 'exclusive' | 'inclusive')}>
                      <option value="exclusive">غير شامل</option>
                      <option value="inclusive">شامل الضريبة</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">خضوع البند</label>
                    <select className={inputCls} value={taxKind} onChange={(e) => setTaxKind(e.target.value as 'standard' | 'zero' | 'exempt')}>
                      <option value="standard">قياسية ({ctx.settings.taxRate}%)</option>
                      <option value="zero">صفري (0%)</option>
                      <option value="exempt">معفى</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">طريقة السداد</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { k: 'cash', l: 'نقدي كامل' },
                      { k: 'bank', l: 'تحويل / شبكة' },
                      { k: 'credit', l: 'آجل بالكامل' },
                      { k: 'partial', l: 'سداد جزئي' },
                    ].map((pm) => (
                      <button
                        key={pm.k}
                        type="button"
                        onClick={() => setPayMethod(pm.k as typeof payMethod)}
                        className={`min-h-[42px] px-2.5 rounded-[var(--r-sm)] border text-xs font-semibold cursor-pointer transition-colors ${
                          payMethod === pm.k
                            ? 'border-[var(--pri)] orvex-pri-grad font-bold'
                            : 'border-[var(--border-strong)] bg-[var(--surface-2)] text-[var(--text)] hover:border-[var(--brand)]'
                        }`}
                      >
                        {pm.l}
                      </button>
                    ))}
                  </div>
                </div>

                {payMethod === 'partial' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المبلغ المدفوع الآن</label>
                    <input
                      type="number"
                      className={`${inputCls} font-mono-num`}
                      value={paidAmount}
                      onChange={(e) => setPaidAmount(Number(e.target.value))}
                    />
                  </div>
                )}

                {(payMethod === 'credit' || payMethod === 'partial') && (
                  <div className="text-[11px] text-[var(--text-muted)] bg-[var(--surface-2)] border border-[var(--border)] rounded-[var(--r-sm)] px-2.5 py-1.5 tabular-nums">
                    شروط السداد الافتراضية: استحقاق خلال {ctx.settings.defaultPaymentTermsDays ?? 30} يوماً
                  </div>
                )}
              </>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">ملاحظات المستند</label>
              <input className={inputCls} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="بيان اختياري..." />
            </div>

            <div className="p-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">المجموع الفرعي</span>
                <span className="font-mono-num font-semibold">{formatMoney(totals.sub, currency, ctx.lang)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">الضريبة</span>
                <span className="font-mono-num font-semibold">{formatMoney(totals.tax, currency, ctx.lang)}</span>
              </div>
              <div className="flex justify-between items-center text-[15px] font-bold pt-2 border-t border-[var(--border)]">
                <span>الإجمالي النهائي</span>
                <span className="font-mono-num text-[17px] text-[var(--brand)]">{formatMoney(totals.total, currency, ctx.lang)}</span>
              </div>
              {!isLoad && (
                <div className="flex justify-between text-[11px] text-[var(--text-muted)] font-mono-num pt-0.5">
                  <span>المدفوع: {formatNum(totals.paid)}</span>
                  <span className={totals.remaining > 0 ? 'text-[var(--warning)] font-semibold' : ''}>المتبقي ذمة: {formatNum(totals.remaining)}</span>
                </div>
              )}
              {!isPurchase && !isLoad && Boolean(ctx.settings.showProfitBeforeSave) && (
                <div className="flex justify-between text-xs py-1.5 px-2.5 mt-1 rounded-[var(--r-sm)] bg-[var(--income-soft)] text-[var(--income)] font-semibold border border-[var(--income)]/20">
                  <span>هامش الربح المتوقع</span>
                  <span className="font-mono-num">
                    {(() => {
                      const estProfit = lines.reduce((acc, l) => {
                        const it = ctx.items.find((x) => x.id === l.itemId);
                        const cost = (Number(it?.cost) || 0) * (Number(l.unitFactor) || 1);
                        const netPrice = Number(l.price || 0) - (Number(l.qty) > 0 ? Number(l.discount || 0) / Number(l.qty) : 0);
                        return acc + (netPrice - cost) * Number(l.qty || 0);
                      }, 0);
                      const pct = totals.sub > 0 ? Math.round((estProfit / totals.sub) * 100) : 0;
                      return `${formatMoney(estProfit, currency, ctx.lang)} (${pct}%)`;
                    })()}
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => submitDoc(isPurchase ? 'purchase' : isLoad ? 'load' : 'sale')}
                className={`${btnPrimary} w-full`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{submitting ? 'جاري الترحيل...' : isPurchase ? 'اعتماد فاتورة الشراء' : isLoad ? 'اعتماد تحميل العهدة' : 'اعتماد وترحيل الفاتورة'}</span>
              </button>
              {!isLoad && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => submitDraft(isPurchase ? 'purchase' : 'sale')}
                  className={`${btnSecondary} w-full`}
                >
                  <Save className="w-4 h-4" />
                  <span>{editingDraftId ? 'تحديث المسودة (بدون أثر مالي)' : 'حفظ كمسودة قيد المراجعة'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==================== ORV-016 / ORV-017 / ORV-018 DOCUMENT DETAIL, PRINT, VOID ====================
  if (sc === 'ORV-016' || sc === 'ORV-017' || sc === 'ORV-018') {
    const doc = selectedDoc;
    if (!doc) {
      return (
        <EmptyState
          text="لا يوجد مستند محدد للعرض."
          action={
            <button type="button" onClick={() => ctx.go('ORV-012')} className={btnPrimary}>
              فتح المبيعات
            </button>
          }
        />
      );
    }
    const docLines = safeParseLines(doc.lines_json);
    const resolvedDocLines = docLines.map((l) => {
      const it = ctx.items.find((x) => x.id === l.itemId);
      const resolvedName = l.name || l.itemName || it?.name || l.itemId || 'صنف';
      const resolvedBarcode = l.barcode || it?.barcode || '';
      const lineNet = l.total ?? Math.max(0, Number(l.qty || 0) * Number(l.price || 0) - Number(l.discount || 0));
      return { ...l, name: resolvedName, itemName: resolvedName, barcode: resolvedBarcode, total: lineNet };
    });
    const enrichedDoc: DocRow = { ...doc, lines_json: JSON.stringify(resolvedDocLines) };

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          title={`تفاصيل المستند ${doc.code}`}
          actions={
            <div className="grid grid-cols-3 gap-1.5 w-full no-print">
              <button
                type="button"
                onClick={() => {
                  const p = doc.party_id ? ctx.parties.find((x) => x.id === doc.party_id) || null : null;
                  printInvoiceHtml({ doc: enrichedDoc, settings: ctx.settings, party: p, lang: ctx.lang }).catch(() =>
                    exportInvoicePDF({ doc: enrichedDoc, settings: ctx.settings, party: p, lang: ctx.lang }),
                  );
                }}
                className={`${btnPrimary} min-h-[44px] px-2 text-xs`}
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span>طباعة</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const p = doc.party_id ? ctx.parties.find((x) => x.id === doc.party_id) || null : null;
                  openDocShare(enrichedDoc, p);
                }}
                className={`${btnEmerald} min-h-[44px] px-2 text-xs`}
              >
                <Share2 className="w-4 h-4 shrink-0" />
                <span>مشاركة</span>
              </button>
              <button
                type="button"
                onClick={() => setDocMoreOpen(true)}
                className={`${btnSecondary} min-h-[44px] px-2 text-xs`}
              >
                <MoreHorizontal className="w-4 h-4 shrink-0" />
                <span>المزيد</span>
              </button>
            </div>
          }
        />

        <div className={`${cardCls} mx-auto ${paperSize === '58' ? 'max-w-[260px] p-3 text-xs' : paperSize === '80' ? 'max-w-[340px] p-3.5 text-xs' : 'w-full p-4'}`}>
          <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-[var(--border)] pb-3 mb-3">
            <div className="flex items-center gap-2">
              {Boolean(ctx.settings.logoDataUrl && ctx.settings.logoDataUrl.startsWith('data:image/')) && (
                <img
                  src={ctx.settings.logoDataUrl}
                  alt="شعار المنشأة"
                  style={{ width: paperSize === '58' ? 28 : 34, height: paperSize === '58' ? 28 : 34 }}
                  className="rounded-[var(--r-tile)] object-cover border border-[var(--bd)] bg-[var(--card)] shrink-0 shadow-[var(--shadow-sm)]"
                />
              )}
              <div>
                <div className={`font-bold ${paperSize === '58' ? 'text-xs' : 'text-[15px]'} text-[var(--text)]`}>
                  {ctx.settings.commercialName || ctx.settings.name}
                </div>
                {(ctx.settings.city || ctx.settings.address || ctx.settings.phone) && (
                  <div className="text-[10.5px] text-[var(--text-muted)] tabular-nums">
                    {[ctx.settings.city, ctx.settings.address, ctx.settings.phone].filter(Boolean).join(' · ')}
                  </div>
                )}
                {ctx.settings.printShowTaxNo !== false && Boolean(ctx.settings.taxNo?.trim()) && (
                  <div className="text-[11px] text-[var(--text-muted)]">الرقم الضريبي: <span className="font-mono-num">{ctx.settings.taxNo.trim()}</span></div>
                )}
                {Boolean(ctx.settings.crNo?.trim()) && (
                  <div className="text-[11px] text-[var(--text-muted)]">السجل التجاري: <span className="font-mono-num">{(ctx.settings.crNo || '').trim()}</span></div>
                )}
              </div>
            </div>
            <div className="text-end">
              <div className="font-mono-num font-bold text-sm text-[var(--brand)]">{doc.code}</div>
              <div className="text-[11px] text-[var(--text-muted)]">{labelKind(doc.kind, ctx.lang)} · {formatDateAr(doc.date, ctx.lang)}</div>
              <div className={`text-[11px] font-bold mt-0.5 ${doc.status === 'void' ? 'text-[var(--expense)]' : doc.status === 'draft' ? 'text-[var(--warning)]' : 'text-[var(--income)]'}`}>
                {doc.status === 'void'
                  ? doc.void_reason?.trim()
                    ? `ملغاة (${doc.void_reason})`
                    : 'ملغاة'
                  : doc.status === 'draft'
                    ? 'مسودة غير مرحلة (بدون أثر مالي)'
                    : 'مستند مرحل معتمد'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 text-xs mb-3 p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
            <div>
              الطرف:{' '}
              <strong>
                {doc.party_name || (doc.kind.startsWith('purchase') ? 'مورد نقدي' : 'بدون عميل (نقدي)')}
              </strong>
            </div>
            <div>
              السداد: <strong>{labelPayMethod(doc.pay_method)}</strong> · العملة: <strong className="font-mono-num">{doc.currency}</strong>
              {doc.supplier_invoice_no ? (
                <span> · فاتورة المورد: <strong className="font-mono-num">{doc.supplier_invoice_no}</strong></span>
              ) : null}
            </div>
          </div>

          {docLines.length > 0 && (
            <div className="space-y-2 mb-3">
              <div className="text-[11px] font-semibold text-[var(--text-muted)] px-0.5">بنود الفاتورة ({docLines.length})</div>
              <div className="space-y-2">
                {resolvedDocLines.map((l, i) => {
                  const lineNet = l.total ?? l.qty * l.price - (l.discount || 0);
                  return (
                    <div
                      key={i}
                      className="rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)]/50 p-2.5 space-y-1.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--text)] leading-snug">
                            {l.name} <span className="text-[11px] font-normal text-[var(--text-muted)]">({l.unitName || 'حبة'})</span>
                          </div>
                          {ctx.settings.printShowBarcode !== false && l.barcode && (
                            <div className="text-[10.5px] font-mono-num text-[var(--text-muted)]">{l.barcode}</div>
                          )}
                          {l.note && (
                            <div className="text-[10.5px] text-[var(--brand)] mt-0.5">{l.note}</div>
                          )}
                        </div>
                        <div className="font-mono-num font-bold text-[var(--brand)] shrink-0">
                          {formatNum(lineNet)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[var(--text-muted)] font-mono-num pt-1 border-t border-[var(--border)]/60">
                        <span>الكمية: {l.qty}</span>
                        <span>السعر: {formatNum(l.price)}</span>
                        {ctx.settings.printShowDiscount !== false && (l.discount || 0) > 0 && (
                          <span>الخصم: {formatNum(l.discount || 0)}</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="border-t border-[var(--border)] pt-3 space-y-1.5 text-xs">
            {Number(doc.discount_amount || 0) > 0 ? (
              <>
                <div className="flex justify-between">
                  <span>المجموع قبل الخصم</span>
                  <span className="font-mono-num">{formatMoney(Number(doc.sub_total || 0) + Number(doc.discount_amount || 0), doc.currency, ctx.lang)}</span>
                </div>
                <div className="flex justify-between text-[var(--expense)]">
                  <span>
                    الخصم{doc.discount_type === 'percent' && Number(doc.discount_value || 0) > 0 ? ` (${formatNum(doc.discount_value || 0, 2)}%)` : ''}
                  </span>
                  <span className="font-mono-num">-{formatMoney(Number(doc.discount_amount || 0), doc.currency, ctx.lang)}</span>
                </div>
                <div className="flex justify-between">
                  <span>الصافي بعد الخصم</span>
                  <span className="font-mono-num">{formatMoney(doc.sub_total, doc.currency, ctx.lang)}</span>
                </div>
              </>
            ) : (
              <div className="flex justify-between"><span>المجموع الفرعي</span><span className="font-mono-num">{formatMoney(doc.sub_total, doc.currency, ctx.lang)}</span></div>
            )}
            <div className="flex justify-between"><span>الضريبة ({doc.tax_rate}%)</span><span className="font-mono-num">{formatMoney(doc.tax_amount, doc.currency, ctx.lang)}</span></div>
            <div className="flex justify-between items-center font-bold text-[15px] pt-2 pb-1 px-2.5 rounded-[var(--r-sm)] bg-[var(--primary-soft)]">
              <span>الإجمالي النهائي</span>
              <span className="font-mono-num text-[var(--brand)]">{formatMoney(doc.total, doc.currency, ctx.lang)}</span>
            </div>
            <div className="flex justify-between text-[11px] text-[var(--text-muted)] font-mono-num pt-0.5"><span>المدفوع: {formatNum(doc.paid)}</span><span>المتبقي: {formatNum(doc.remaining)}</span></div>
          </div>

          {(ctx.settings.bankName || ctx.settings.bankAccountName || ctx.settings.bankAccountNo || ctx.settings.bankIban) && (
            <div className="mt-3 p-3 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)]/70 space-y-1.5 text-[11.5px]">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-1">
                <span className="font-bold text-[var(--text)]">بيانات التحويل البنكي</span>
                {(ctx.settings.bankIban || ctx.settings.bankAccountNo) && (
                  <button
                    type="button"
                    onClick={() => {
                      const text = ctx.settings.bankIban || ctx.settings.bankAccountNo || '';
                      navigator.clipboard?.writeText(text).then(
                        () => ctx.notify('تم نسخ الرقم البنكي', 'ok'),
                        () => ctx.notify('تعذر النسخ التلقائي', 'warn'),
                      );
                    }}
                    className="no-print inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--brand)] cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>نسخ</span>
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 gap-y-1 text-[var(--text)]">
                {ctx.settings.bankName && (
                  <div>
                    <span className="text-[var(--text-muted)]">البنك: </span>
                    <span className="font-semibold">{ctx.settings.bankName}</span>
                  </div>
                )}
                {ctx.settings.bankAccountName && (
                  <div>
                    <span className="text-[var(--text-muted)]">المستفيد: </span>
                    <span className="font-semibold">{ctx.settings.bankAccountName}</span>
                  </div>
                )}
                {ctx.settings.bankAccountNo && (
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-[var(--text-muted)]">رقم الحساب:</span>
                    <span dir="ltr" className="font-mono-num font-bold select-all">{ctx.settings.bankAccountNo}</span>
                  </div>
                )}
                {ctx.settings.bankIban && (
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-[var(--text-muted)]">الآيبان (IBAN):</span>
                    <span dir="ltr" className="font-mono-num font-bold select-all">{ctx.settings.bankIban}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {ctx.settings.printNotes && (
            <div className="mt-3 p-2.5 rounded-[var(--r-sm)] bg-[var(--surface-2)] text-[11px] text-[var(--text-muted)]">
              {ctx.settings.printNotes}
            </div>
          )}

          <div className="mt-4 pt-3 border-t border-dashed border-[var(--border-strong)] text-[11px] text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 min-w-0 flex-1">
              <div className="font-semibold text-[var(--text)]">{ctx.settings.footer}</div>
              {ctx.settings.printShowQr !== false && zatcaTlv && (
                <div className="font-mono-num text-[10px] break-all opacity-80">ZATCA TLV: {zatcaTlv}</div>
              )}
            </div>
            {ctx.settings.stampDataUrl && (
              <div className="p-1 border border-dashed border-[var(--border-strong)] rounded-[var(--r-sm)] text-center shrink-0 bg-[var(--paper-bg)]/80">
                <img
                  src={ctx.settings.stampDataUrl}
                  alt="الختم والتوقيع الرسمي"
                  className="h-12 max-w-[110px] object-contain block mx-auto"
                />
                <span className="text-[9px] text-[var(--text-muted)] block">الختم / التوقيع المعتمد</span>
              </div>
            )}
            {ctx.settings.printShowQr !== false && zatcaQrDataUrl && (
              <div className="p-1.5 bg-[var(--surface-2)] rounded-[var(--r-sm)] border border-[var(--border)] shrink-0">
                <img src={zatcaQrDataUrl} alt={`ZATCA QR ${doc.code}`} className={`${paperSize === '58' ? 'w-16 h-16' : 'w-20 h-20'} block`} />
              </div>
            )}
          </div>
        </div>

        {doc.status === 'posted' && ctx.can('ORV-018', 'void') && (
          <div className={`${cardCls} p-3.5 no-print space-y-2`}>
            <h3 className="font-bold text-xs text-[var(--expense)]">إلغاء موثق بقيد عكسي (لا يتم الحذف الصامت)</h3>
            <div className="flex flex-wrap gap-2">
              <input
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="سبب الإلغاء الإلزامي..."
                className={`${inputCls} flex-1 min-w-0`}
              />
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => {
                  if (!voidReason.trim()) {
                    ctx.notify('يرجى كتابة سبب الإلغاء الإلزامي أولاً', 'warn');
                    return;
                  }
                  setPendingVoidDoc({ id: doc.id, code: doc.code });
                }}
                className={`${btnDanger} disabled:opacity-50`}
              >
                <XCircle className="w-4 h-4" />
                <span>إلغاء عكسي</span>
              </button>
            </div>
          </div>
        )}

        <ConfirmSheet
          open={Boolean(pendingVoidDoc)}
          title="تأكيد الإلغاء بقيد عكسي"
          message={`سيتم إلغاء المستند (${pendingVoidDoc?.code || ''}) وإنشاء قيد محاسبي ومخزني عكسي موثق. السبب: ${voidReason}`}
          confirmLabel="اعتماد الإلغاء العكسي"
          tone="danger"
          busy={confirmBusy}
          onCancel={() => setPendingVoidDoc(null)}
          onConfirm={async () => {
            if (!pendingVoidDoc) return;
            if (!voidReason.trim()) {
              ctx.notify('يرجى كتابة سبب الإلغاء الإلزامي أولاً', 'warn');
              return;
            }
            setConfirmBusy(true);
            try {
              await apiFetch(`/api/docs/${pendingVoidDoc.id}/void`, { method: 'POST', body: JSON.stringify({ reason: voidReason.trim() }) });
              setVoidReason('');
              setPendingVoidDoc(null);
              await ctx.refreshAll();
              ctx.notify('تم إلغاء المستند وإنشاء القيد العكسي بنجاح', 'ok');
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : 'تعذر الإلغاء', 'err');
            } finally {
              setConfirmBusy(false);
            }
          }}
        />

        <BottomSheet
          open={docMoreOpen}
          title={`خيارات المستند ${doc.code}`}
          subtitle="الطباعة والمقاس والمرتجع والجدولة"
          onClose={() => setDocMoreOpen(false)}
        >
          <div className="space-y-3">
            <div>
              <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1.5">مقاس الورق للطباعة</label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { k: 'a4', l: 'A4 رسمي' },
                    { k: '80', l: 'حراري 80mm' },
                    { k: '58', l: 'حراري 58mm' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.k}
                    type="button"
                    onClick={() => setPaperSize(opt.k)}
                    className={`min-h-[42px] px-2 rounded-[var(--r-sm)] text-xs font-bold border cursor-pointer ${
                      paperSize === opt.k ? 'orvex-pri-grad border-[var(--pri)]' : 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]'
                    }`}
                  >
                    {opt.l}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  const p = doc.party_id ? ctx.parties.find((x) => x.id === doc.party_id) || null : null;
                  setDocMoreOpen(false);
                  printInvoiceHtml({ doc: enrichedDoc, settings: ctx.settings, party: p, lang: ctx.lang }).catch(() =>
                    exportInvoicePDF({ doc: enrichedDoc, settings: ctx.settings, party: p, lang: ctx.lang }),
                  );
                }}
                className={`${btnSecondary} w-full`}
              >
                <Printer className="w-4 h-4 text-[var(--pri)]" />
                <span>طباعة A4</span>
              </button>
              <button
                type="button"
                disabled={btPrinting}
                onClick={async () => {
                  setBtPrinting(true);
                  try {
                    const p = ctx.parties.find((x) => x.id === doc.party_id);
                    await printThermalReceipt({
                      doc: enrichedDoc,
                      settings: ctx.settings,
                      party: p,
                      printerConfig: { paperWidth: paperSize },
                      lang: ctx.lang,
                    });
                    ctx.notify('تمت الطباعة الحرارية عبر البلوتوث بنجاح', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر الطباعة بالبلوتوث', 'warn');
                  } finally {
                    setBtPrinting(false);
                  }
                }}
                className={`${btnSecondary} w-full`}
              >
                <Bluetooth className="w-4 h-4 text-[var(--brand)]" />
                <span>{btPrinting ? 'جاري...' : 'طابعة بلوتوث'}</span>
              </button>
            </div>

            {['sale', 'pos', 'sale_return'].includes(doc.kind) ? (
              <button
                type="button"
                onClick={() => {
                  const p = doc.party_id ? ctx.parties.find((x) => x.id === doc.party_id) || null : null;
                  setDocMoreOpen(false);
                  void shareInvoicePDF({ doc: enrichedDoc, settings: ctx.settings, party: p, lang: ctx.lang }).catch((err) =>
                    ctx.notify(err instanceof Error ? err.message : 'تعذر مشاركة ملف PDF', 'err'),
                  );
                }}
                className={`${btnSecondary} w-full`}
              >
                <Share2 className="w-4 h-4 text-[var(--income)]" />
                <span>إرسال</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setDocMoreOpen(false);
                  setWaOpen(true);
                }}
                className={`${btnSecondary} w-full`}
              >
                <MessageCircle className="w-4 h-4 text-[var(--income)]" />
                <span>إرسال نص واتساب</span>
              </button>
            )}

            {doc.status === 'draft' && ['sale', 'purchase'].includes(doc.kind) && ctx.can(doc.kind === 'purchase' ? 'ORV-037' : 'ORV-013', 'add') && (
              <button
                type="button"
                onClick={() => {
                  setDocMoreOpen(false);
                  loadDraftToComposer(doc);
                }}
                className={`${btnSecondary} w-full`}
              >
                <Edit3 className="w-4 h-4 text-[var(--pri)]" />
                <span>تعديل المسودة ومتابعة الترحيل</span>
              </button>
            )}

            {doc.status === 'posted' && ctx.can('ORV-021', 'add') && ['sale', 'pos'].includes(doc.kind) && (
              <button
                type="button"
                onClick={() => {
                  setDocMoreOpen(false);
                  ctx.go('ORV-021', { returnDocId: doc.id });
                }}
                className={`${btnSecondary} w-full`}
              >
                <RotateCcw className="w-4 h-4 text-[var(--warning)]" />
                <span>إنشاء مرتجع مبيعات من هذه الفاتورة</span>
              </button>
            )}

            {doc.status === 'posted' && ctx.can('ORV-039', 'add') && doc.kind === 'purchase' && (
              <button
                type="button"
                onClick={() => {
                  setDocMoreOpen(false);
                  ctx.go('ORV-039', { returnDocId: doc.id });
                }}
                className={`${btnSecondary} w-full`}
              >
                <RotateCcw className="w-4 h-4 text-[var(--warning)]" />
                <span>إنشاء مرتجع مشتريات من هذه الفاتورة</span>
              </button>
            )}

            {ctx.can('ORV-147', 'add') && ['sale', 'pos', 'purchase'].includes(doc.kind) && (
              <button
                type="button"
                onClick={() => {
                  setDocMoreOpen(false);
                  const prefillLines = docLines.map((l) => {
                    const it = ctx.items.find((x) => x.id === l.itemId);
                    return { itemId: l.itemId, name: it?.name || l.itemId, qty: l.qty, price: l.price };
                  });
                  ctx.go('ORV-147', {
                    prefillKind: doc.kind === 'purchase' ? 'purchase' : 'sale',
                    prefillTitle: `تكرار ${doc.party_name || doc.code}`,
                    prefillPartyId: doc.party_id || '',
                    prefillMemo: doc.memo || '',
                    prefillLines: JSON.stringify(prefillLines),
                  });
                }}
                className={`${btnSecondary} w-full`}
              >
                <CalendarClock className="w-4 h-4 text-[var(--brand)]" />
                <span>جدولة الفاتورة كعملية متكررة</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setDocMoreOpen(false);
                const backScreen =
                  doc.kind === 'purchase'
                    ? 'ORV-036'
                    : doc.kind === 'purchase_return'
                      ? 'ORV-039'
                      : doc.kind === 'sale_return'
                        ? 'ORV-021'
                        : doc.kind === 'quote'
                          ? 'ORV-019'
                          : doc.kind === 'order'
                            ? 'ORV-041'
                            : 'ORV-012';
                ctx.go(backScreen);
              }}
              className={`${btnSecondary} w-full`}
            >
              العودة إلى سجل الفواتير
            </button>
          </div>
        </BottomSheet>

        {(() => {
          const docParty = ctx.parties.find((p) => p.id === doc.party_id) || null;
          return (
            <WhatsAppShareSheet
              open={waOpen}
              title={`إرسال ${labelKind(doc.kind, ctx.lang)} (${doc.code})`}
              defaultPhone={docParty?.phone || ''}
              defaultMessage={buildInvoiceWhatsAppText(enrichedDoc, ctx.settings, docParty, ctx.lang)}
              countryCode={ctx.settings.country}
              onNotify={ctx.notify}
              onClose={() => setWaOpen(false)}
            />
          );
        })()}
      </div>
    );
  }

  // ==================== ORV-019 / ORV-020 / ORV-041 QUOTES & ORDERS ====================
  if (sc === 'ORV-019' || sc === 'ORV-020' || sc === 'ORV-041') {
    const isOrder = sc === 'ORV-041';
    const targetKind = isOrder ? 'order' : 'quote';
    const rawTargetList = ctx.docs.filter((d) => d.kind === targetKind);
    const pq = poSearch.trim().toLowerCase();
    const list = rawTargetList
      .filter((q) => {
        const isVoid = q.status === 'void';
        const st = isOrder ? (isVoid ? 'void' : q.order_status || 'pending') : isVoid ? 'void' : q.quote_status || 'open';
        if (poStatusFilter !== 'all') {
          if (poStatusFilter === 'pending' && st !== 'pending' && st !== 'open') return false;
          if (poStatusFilter === 'received' && st !== 'received') return false;
          if (poStatusFilter === 'invoiced' && st !== 'invoiced' && st !== 'converted') return false;
          if (poStatusFilter === 'void' && !isVoid) return false;
        }
        if (!pq) return true;
        return (
          q.code.toLowerCase().includes(pq) ||
          (q.party_name || '').toLowerCase().includes(pq) ||
          (q.party_shop_name || '').toLowerCase().includes(pq) ||
          (q.memo || '').toLowerCase().includes(pq)
        );
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    const activeTotal = rawTargetList.filter((d) => d.status !== 'void').reduce((s, d) => s + Number(d.total || 0), 0);
    const pendingCount = rawTargetList.filter((d) =>
      d.status === 'posted' && (isOrder ? !d.order_status || d.order_status === 'pending' : d.quote_status !== 'converted'),
    ).length;

    const poMatches = poItemSearch.trim()
      ? ctx.items
          .filter((it) => {
            if (it.active === 0) return false;
            const s = poItemSearch.trim().toLowerCase();
            return (
              (it.name || '').toLowerCase().includes(s) ||
              (it.barcode || '').toLowerCase().includes(s) ||
              (it.sku || '').toLowerCase().includes(s)
            );
          })
          .slice(0, 6)
      : [];

    const canCreateTarget = isOrder ? ctx.can('ORV-041', 'add') : ctx.can('ORV-019', 'add');

    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => ctx.go(isOrder ? 'ORV-036' : 'ORV-022')}
            className={`${btnSecondary} min-h-[40px] px-3 text-[13px]`}
          >
            {isOrder ? 'المشتريات' : 'العملاء'}
          </button>
          {canCreateTarget && (
            <button
              type="button"
              onClick={() => {
                if (isOrder) {
                  setEditingDraftId(null);
                  setOrigDocId('');
                  setPartyId('');
                  setMemo('');
                  setLines([]);
                  setDocDate(getLocalToday());
                  setQuoteExpiresAt(getLocalDateOffset(14));
                  setPoItemSearch('');
                  setQuoteCreateOpen(true);
                } else {
                  ctx.go('ORV-013');
                }
              }}
              className={`${btnPrimary} min-h-[40px] px-3.5 text-[13px]`}
            >
              <Plus className="w-4 h-4" />
              <span>{isOrder ? 'طلب شراء جديد' : 'عرض سعر جديد'}</span>
            </button>
          )}
        </div>
        {isOrder && <SectionTabs tabs={purchasesTabs} activeId="ORV-041" onSelect={(id) => ctx.go(id)} />}
        {!isOrder && salesTabs.length > 1 && <SectionTabs tabs={salesTabs} activeId="ORV-019" onSelect={(id) => ctx.go(id)} />}

        {/* Summary + Search + Status Filter */}
        <div className={`${cardCls} p-3 space-y-2.5`}>
          <div className="flex items-center justify-between gap-2 text-[12px]">
            <span className="font-semibold text-[var(--mu)]">
              {isOrder ? 'طلبات قيد الانتظار' : 'عروض مفتوحة'}: <strong className="text-[var(--tx)] tabular-nums">{pendingCount}</strong>
            </span>
            <span className="font-bold text-[var(--brand)] tabular-nums">
              الإجمالي: {formatMoney(activeTotal, curr, ctx.lang)}
            </span>
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              value={poSearch}
              onChange={(e) => setPoSearch(e.target.value)}
              placeholder={isOrder ? 'بحث برقم الطلب أو المورد...' : 'بحث برقم العرض أو العميل...'}
              className={`${inputCls} min-h-[38px] py-1.5 ps-9 pe-9 text-[12.5px]`}
            />
            {poSearch && (
              <button
                type="button"
                aria-label="مسح البحث"
                onClick={() => setPoSearch('')}
                className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className={`grid gap-1.5 ${isOrder ? 'grid-cols-5' : 'grid-cols-4'}`}>
            {(isOrder
              ? [
                  { k: 'all' as const, l: 'الكل' },
                  { k: 'pending' as const, l: 'انتظار' },
                  { k: 'received' as const, l: 'مستلم' },
                  { k: 'invoiced' as const, l: 'مفوتر' },
                  { k: 'void' as const, l: 'ملغى' },
                ]
              : [
                  { k: 'all' as const, l: 'الكل' },
                  { k: 'pending' as const, l: 'مفتوح' },
                  { k: 'invoiced' as const, l: 'محول' },
                  { k: 'void' as const, l: 'ملغى' },
                ]
            ).map((f) => (
              <button
                key={f.k}
                type="button"
                onClick={() => setPoStatusFilter(f.k)}
                className={`min-h-[34px] px-1 rounded-xl text-[11.5px] font-bold cursor-pointer truncate ${
                  poStatusFilter === f.k
                    ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold'
                    : 'bg-[var(--surface-2)] text-[var(--mu)] border border-[var(--bd)]'
                }`}
              >
                {f.l}
              </button>
            ))}
          </div>
        </div>

        {list.length === 0 ? (
          <EmptyState text={poSearch || poStatusFilter !== 'all' ? 'لا توجد سجلات مطابقة للبحث أو التصفية.' : 'لا توجد سجلات محفوظة.'} />
        ) : (
          <div className={listGroupCls}>
            {list.map((q) => {
              const isVoid = q.status === 'void';
              const st = isOrder ? q.order_status || 'pending' : q.quote_status || 'open';
              const isInvoiced = isOrder && st === 'invoiced';
              const isReceivedPendingInvoice = isOrder && st === 'received';
              const converted = isOrder ? isInvoiced : st === 'converted';
              const isExpiredQuote = !isOrder && !isVoid && !converted && Boolean(q.expires_at && q.expires_at < getLocalToday());
              const statusLabel = isVoid
                ? 'ملغى'
                : isOrder
                  ? isInvoiced
                    ? 'تمت الفوترة'
                    : isReceivedPendingInvoice
                      ? 'مستلم — بانتظار الفاتورة'
                      : 'قيد الانتظار'
                  : st === 'converted'
                    ? 'تم التحويل'
                    : isExpiredQuote
                      ? 'منتهي الصلاحية'
                      : 'مفتوح';
              return (
                <div key={q.id} className="px-3.5 py-3 space-y-2">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-[15px] text-[var(--tx)] truncate">{q.party_name || 'عام'}</span>
                        <span
                          className={`text-[12px] font-bold shrink-0 ${
                            isVoid || isExpiredQuote ? 'text-[var(--er)]' : converted ? 'text-[var(--ok)]' : isReceivedPendingInvoice ? 'text-[var(--brand)]' : 'text-[var(--wa)]'
                          }`}
                        >
                          · {statusLabel}
                        </span>
                      </div>
                      <div className="text-[12px] font-medium tabular-nums text-[var(--mu)] mt-0.5 truncate">
                        {q.code} · {formatDateAr(q.date, ctx.lang)}
                        {q.expires_at ? ` · ينتهي ${formatDateAr(q.expires_at, ctx.lang)}` : ''}
                      </div>
                    </div>
                    <div className="font-extrabold text-[14.5px] text-[var(--tx)] tabular-nums amt shrink-0">
                      {formatMoney(q.total, q.currency || curr, ctx.lang)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-[var(--bd)]/60">
                    <button
                      type="button"
                      aria-label={`طباعة ${q.code}`}
                      onClick={() => {
                        const p = q.party_id ? ctx.parties.find((x) => x.id === q.party_id) || null : null;
                        printInvoiceHtml({ doc: { ...q, lines_json: JSON.stringify(safeParseLines(q.lines_json)) }, settings: ctx.settings, party: p, lang: ctx.lang }).catch(() =>
                          ctx.notify('تعذر فتح الطباعة — اضغط مشاركة لتنزيل PDF', 'warn'),
                        );
                      }}
                      className="min-h-[34px] px-2.5 rounded-[10px] bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--pri)] inline-flex items-center gap-1 text-[11.5px] font-bold cursor-pointer active:scale-95"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>طباعة</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`مشاركة ${q.code}`}
                      onClick={() => {
                        const p = q.party_id ? ctx.parties.find((x) => x.id === q.party_id) || null : null;
                        openDocShare({ ...q, lines_json: JSON.stringify(safeParseLines(q.lines_json)) }, p);
                      }}
                      className="min-h-[34px] px-2.5 rounded-[10px] bg-[var(--income-soft)] border border-[var(--ok)]/25 text-[var(--ok)] inline-flex items-center gap-1 text-[11.5px] font-bold cursor-pointer active:scale-95"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>مشاركة</span>
                    </button>
                    {!isVoid && isOrder && !isReceivedPendingInvoice && !isInvoiced && ctx.can('ORV-038', 'post') && (
                      <button
                        type="button"
                        onClick={() => ctx.go('ORV-038', { orderId: q.id })}
                        className={`${btnEmerald} min-h-[34px] px-2.5 text-[11.5px]`}
                      >
                        استلام
                      </button>
                    )}
                    {!isVoid && (isOrder ? !isInvoiced && ctx.can('ORV-037', 'add') : ctx.can('ORV-013', 'add')) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!isOrder) {
                            ctx.go('ORV-013', { quoteId: q.id });
                            return;
                          }
                          const parsed = safeParseLines(q.lines_json);
                          setEditingDraftId(null);
                          setOrigDocId(q.id);
                          setPartyId(q.party_id || '');
                          setMemo(`فوترة طلب شراء ${q.code}`);
                          setLines(parsed.map((x) => ({ ...x, discount: Number(x.discount || 0), condition: 'good' })));
                          ctx.go('ORV-037');
                        }}
                        className={`${converted ? btnSecondary : isReceivedPendingInvoice ? btnPrimary : btnSecondary} min-h-[34px] px-2.5 text-[11.5px]`}
                      >
                        {isOrder ? (isReceivedPendingInvoice ? 'فوترة' : 'تحويل لفاتورة') : converted ? 'تكرار' : 'تحويل لفاتورة'}
                      </button>
                    )}
                    {!isVoid && (isOrder ? !isReceivedPendingInvoice && !isInvoiced : !converted) && ctx.can('ORV-018', 'void') && (
                      <button
                        type="button"
                        onClick={() => {
                          setPoVoidReason('');
                          setPendingVoidPo({ id: q.id, code: q.code });
                        }}
                        className="min-h-[34px] px-2.5 rounded-[10px] bg-[var(--expense-soft)] border border-[var(--er)]/25 text-[var(--er)] inline-flex items-center gap-1 text-[11.5px] font-bold cursor-pointer ms-auto"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>إلغاء</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <ConfirmSheet
          open={Boolean(pendingVoidPo)}
          title={`${isOrder ? 'إلغاء طلب الشراء' : 'إلغاء عرض السعر'} (${pendingVoidPo?.code || ''})`}
          message={
            isOrder
              ? 'سيتم توثيق إلغاء الطلب في سجل التدقيق ولن يمكن استلامه أو فوترته.'
              : 'سيتم توثيق إلغاء عرض السعر في سجل التدقيق ولن يمكن تحويله إلى فاتورة.'
          }
          confirmLabel="تأكيد الإلغاء"
          tone="danger"
          busy={confirmBusy}
          onCancel={() => setPendingVoidPo(null)}
          onConfirm={async () => {
            if (!pendingVoidPo) return;
            if (!poVoidReason.trim()) {
              ctx.notify(isOrder ? 'يرجى كتابة سبب إلغاء الطلب.' : 'يرجى كتابة سبب إلغاء عرض السعر.', 'warn');
              return;
            }
            setConfirmBusy(true);
            try {
              await apiFetch(`/api/docs/${pendingVoidPo.id}/void`, {
                method: 'POST',
                body: JSON.stringify({ reason: poVoidReason.trim() }),
              });
              setPendingVoidPo(null);
              setPoVoidReason('');
              await ctx.refreshAll();
              ctx.notify(isOrder ? 'تم إلغاء طلب الشراء وتوثيقه.' : 'تم إلغاء عرض السعر وتوثيقه.', 'ok');
            } catch (err) {
              ctx.notify(err instanceof Error ? err.message : isOrder ? 'تعذر إلغاء طلب الشراء' : 'تعذر إلغاء عرض السعر', 'err');
            } finally {
              setConfirmBusy(false);
            }
          }}
        >
          <input
            value={poVoidReason}
            onChange={(e) => setPoVoidReason(e.target.value)}
            placeholder={isOrder ? 'سبب إلغاء الطلب (إلزامي)...' : 'سبب إلغاء عرض السعر (إلزامي)...'}
            className={inputCls}
          />
        </ConfirmSheet>

        <BottomSheet
          open={quoteCreateOpen}
          title={isOrder ? 'إنشاء طلب شراء جديد' : 'إنشاء عرض سعر جديد'}
          subtitle="مستند غير مالي حتى يتم تحويله لفاتورة"
          onClose={() => setQuoteCreateOpen(false)}
          wide
          footer={
            <>
              <button type="button" onClick={() => setQuoteCreateOpen(false)} className={btnSecondary}>إلغاء</button>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  const ok = await submitDoc(targetKind);
                  if (ok) {
                    setPoItemSearch('');
                    setQuoteCreateOpen(false);
                  }
                }}
                className={btnPrimary}
              >
                {submitting ? 'جاري الحفظ...' : `حفظ (${formatMoney(totals.total, currency, ctx.lang)})`}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">{isOrder ? 'المورد' : 'العميل'}</label>
                <select className={inputCls} value={partyId} onChange={(e) => setPartyId(e.target.value)}>
                  <option value="">اختر {isOrder ? 'المورد' : 'العميل'}...</option>
                  {(isOrder ? suppliers : customers).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.shop_name || p.name}{p.active === 0 ? ' — معطل' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">تاريخ الطلب</label>
                  <input
                    type="date"
                    className={`${inputCls} font-mono-num`}
                    value={docDate}
                    disabled={ctx.user.roleKey !== 'owner' && !ctx.can(isOrder ? 'ORV-041' : 'ORV-019', 'edit')}
                    onChange={(e) => setDocDate(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">تاريخ الانتهاء</label>
                  <input
                    type="date"
                    aria-label="تاريخ الصلاحية"
                    className={`${inputCls} font-mono-num`}
                    value={quoteExpiresAt}
                    onChange={(e) => setQuoteExpiresAt(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold text-[var(--text-muted)]">إضافة صنف</label>
              <input
                type="text"
                value={poItemSearch}
                onChange={(e) => setPoItemSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && poMatches.length > 0) {
                    e.preventDefault();
                    addItemToLines(poMatches[0].id, isOrder);
                    setPoItemSearch('');
                  }
                }}
                placeholder="ابحث بالاسم أو الباركود ثم اضغط لإضافة الصنف..."
                className={inputCls}
              />
              {poMatches.length > 0 && (
                <div className="rounded-[var(--r-sm)] border border-[var(--bd)] bg-[var(--card)] divide-y divide-[var(--bd)] max-h-[160px] overflow-y-auto">
                  {poMatches.map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => {
                        addItemToLines(it.id, isOrder);
                        setPoItemSearch('');
                      }}
                      className="w-full px-3 py-2 text-start flex items-center justify-between gap-2 hover:bg-[var(--primary-soft)] cursor-pointer text-xs"
                    >
                      <span className="font-bold text-[var(--tx)] truncate">{it.name}</span>
                      <span className="font-mono-num text-[var(--brand)] shrink-0">
                        {formatMoney(isOrder ? it.cost : it.price, curr, ctx.lang)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <select value="" onChange={(e) => e.target.value && addItemToLines(e.target.value, isOrder)} className={inputCls}>
                <option value="">+ اختر صنفاً من القائمة</option>
                {ctx.items.filter((it) => it.active !== 0).map((it) => (
                  <option key={it.id} value={it.id}>{it.name}</option>
                ))}
              </select>
            </div>

            {lines.length > 0 && (
              <div className="space-y-2">
                {lines.map((l, idx) => (
                  <div key={`${l.itemId}-${idx}`} className="p-2.5 rounded-[var(--r-sm)] border border-[var(--bd)] bg-[var(--surface-2)]/60 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-[var(--tx)] truncate">{ctx.items.find((i) => i.id === l.itemId)?.name || l.name}</div>
                      <button
                        type="button"
                        aria-label="حذف الصنف"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="w-7 h-7 rounded-[var(--r-xs)] text-[var(--er)] inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10.5px] text-[var(--mu)] mb-0.5">الكمية</label>
                        <div className="flex items-center gap-1">
                          <button type="button" onClick={() => stepLineQty(idx, -1)} className="w-8 h-9 rounded-[var(--r-xs)] bg-[var(--card)] border border-[var(--bd)] inline-flex items-center justify-center cursor-pointer">
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="number"
                            min={0.01}
                            step="any"
                            className={`${inputCls} min-h-[36px] text-center font-mono-num px-1 text-xs`}
                            value={l.qty}
                            onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: Number(e.target.value) } : r)))}
                          />
                          <button type="button" onClick={() => stepLineQty(idx, 1)} className="w-8 h-9 rounded-[var(--r-xs)] bg-[var(--card)] border border-[var(--bd)] inline-flex items-center justify-center cursor-pointer">
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-[var(--mu)] mb-0.5">{isOrder ? 'التكلفة التقديرية' : 'السعر'}</label>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          className={`${inputCls} min-h-[36px] text-center font-mono-num px-1.5 text-xs`}
                          value={l.price}
                          onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, price: Number(e.target.value) } : r)))}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">ملاحظات</label>
              <input className={inputCls} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="ملاحظات اختيارية للطلب..." />
            </div>
          </div>
        </BottomSheet>
      </div>
    );
  }

  // ==================== ORV-021 / ORV-039 RETURNS HUB & TYPE PAGES ====================
  if (sc === 'ORV-021' || sc === 'ORV-039') {
    const canSalesRet = ctx.can('ORV-021', 'view');
    const canPurRet = ctx.can('ORV-039', 'view');
    const isReturnsHub = ctx.screenParam?.returnsHub === '1' && canSalesRet && canPurRet;

    const allReturns = ctx.docs.filter((d) => d.kind === 'sale_return' || d.kind === 'purchase_return');
    const saleReturns = allReturns.filter((d) => d.kind === 'sale_return');
    const purReturns = allReturns.filter((d) => d.kind === 'purchase_return');
    const saleRetTotal = saleReturns.filter((d) => d.status === 'posted').reduce((s, d) => s + Number(d.total || 0), 0);
    const purRetTotal = purReturns.filter((d) => d.status === 'posted').reduce((s, d) => s + Number(d.total || 0), 0);

    const DirChevron = ctx.lang === 'ar' ? ChevronLeft : ChevronRight;

    if (isReturnsHub) {
      return (
        <div className="flex flex-col gap-3 pt-1" data-testid="returns-hub-view">
          <button
            type="button"
            data-testid="returns-hub-sales-btn"
            onClick={() => ctx.go('ORV-021')}
            className={`${cardCls} w-full px-4 py-5 flex items-center justify-between gap-3.5 text-start cursor-pointer select-none active:scale-[0.99] active:border-[var(--pri)] hover:border-[var(--pri)]/45 transition-all`}
          >
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              <span className="w-12 h-12 rounded-2xl bg-[var(--error-soft)] border border-[var(--error-bd)] text-[var(--er)] inline-flex items-center justify-center shrink-0">
                <RotateCcw className="w-6 h-6" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[16.5px] font-extrabold text-[var(--tx)] leading-snug truncate">
                  مرتجع المبيعات
                </div>
                <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                  {saleReturns.length} مرتجع · {formatMoney(saleRetTotal, curr, ctx.lang)}
                </div>
              </div>
            </div>
            <DirChevron className="w-5 h-5 text-[var(--mu)] shrink-0" />
          </button>

          <button
            type="button"
            data-testid="returns-hub-purchases-btn"
            onClick={() => ctx.go('ORV-039')}
            className={`${cardCls} w-full px-4 py-5 flex items-center justify-between gap-3.5 text-start cursor-pointer select-none active:scale-[0.99] active:border-[var(--pri)] hover:border-[var(--pri)]/45 transition-all`}
          >
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              <span className="w-12 h-12 rounded-2xl bg-[var(--warning-soft)] border border-[var(--wa)]/30 text-[var(--wa)] inline-flex items-center justify-center shrink-0">
                <RotateCcw className="w-6 h-6" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[16.5px] font-extrabold text-[var(--tx)] leading-snug truncate">
                  مرتجع المشتريات
                </div>
                <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                  {purReturns.length} مرتجع · {formatMoney(purRetTotal, curr, ctx.lang)}
                </div>
              </div>
            </div>
            <DirChevron className="w-5 h-5 text-[var(--mu)] shrink-0" />
          </button>
        </div>
      );
    }

    const isPurRetScreen = sc === 'ORV-039' || (!canSalesRet && canPurRet);
    const pageReturnKind: 'sale_return' | 'purchase_return' = isPurRetScreen ? 'purchase_return' : 'sale_return';
    const typeScreenCode = isPurRetScreen ? 'ORV-039' : 'ORV-021';
    const typeTitle = isPurRetScreen ? 'مرتجع المشتريات' : 'مرتجع المبيعات';
    const typeReturns = isPurRetScreen ? purReturns : saleReturns;
    const typeRetTotal = isPurRetScreen ? purRetTotal : saleRetTotal;
    const activeWarehouses = ctx.warehouses.filter((w) => w.kind !== 'damaged');

    const filteredReturns = typeReturns
      .filter((d) => {
        if (retPayFilter === 'void' && d.status !== 'void') return false;
        if (retPayFilter !== 'all' && retPayFilter !== 'void') {
          if (d.status === 'void') return false;
          if (retPayFilter === 'bank' && d.pay_method !== 'bank' && d.pay_method !== 'card') return false;
          if (retPayFilter !== 'bank' && d.pay_method !== retPayFilter) return false;
        }
        const q = retSearch.trim().toLowerCase();
        if (!q) return true;
        return (
          d.code.toLowerCase().includes(q) ||
          (d.party_name || '').toLowerCase().includes(q) ||
          (d.memo || '').toLowerCase().includes(q) ||
          (d.reason || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    const eligDocs = ctx.docs.filter(
      (d) => (isPurRetScreen ? d.kind === 'purchase' : d.kind === 'sale' || d.kind === 'pos') && d.status === 'posted',
    );

    const openReturnCreator = () => {
      setOrigDocId('');
      setPartyId('');
      setLines([]);
      setReturnReason('');
      setRetWarehouseId('');
      setDocDate(getLocalToday());
      setPayMethod('cash');
      setReturnCreateOpen(true);
    };

    return (
      <div className="flex-1 min-h-0 flex flex-col gap-2.5" data-testid="returns-module-view">
        {/* Top Fixed Header: Type Title, Single-Line Count & Total, and Type Search */}
        <div className="shrink-0 space-y-2">
          <div className="px-0.5">
            <h1 className="text-[18px] font-extrabold text-[var(--tx)] leading-tight truncate">
              {typeTitle}
            </h1>
            <p className="text-[13px] font-semibold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
              {typeReturns.filter((d) => d.status === 'posted').length} مرتجع مرحّل · {formatMoney(typeRetTotal, curr, ctx.lang)}
            </p>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              value={retSearch}
              onChange={(e) => setRetSearch(e.target.value)}
              placeholder={isPurRetScreen ? 'بحث برقم المرتجع أو اسم المورد...' : 'بحث برقم المرتجع أو اسم العميل...'}
              className={`${inputCls} min-h-[42px] py-2 ps-9 pe-9 text-[13.5px] bg-[var(--card)]`}
            />
            {retSearch && (
              <button
                type="button"
                aria-label="مسح البحث"
                onClick={() => setRetSearch('')}
                className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-5 gap-1">
            {[
              { k: 'all' as const, l: 'الكل' },
              { k: 'cash' as const, l: 'نقدي' },
              { k: 'bank' as const, l: 'بنكي' },
              { k: 'credit' as const, l: 'آجل' },
              { k: 'void' as const, l: 'ملغى' },
            ].map((f) => (
              <button
                key={f.k}
                type="button"
                onClick={() => setRetPayFilter(f.k)}
                className={`min-h-[34px] px-1 rounded-xl text-[11.5px] font-bold cursor-pointer truncate ${
                  retPayFilter === f.k
                    ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold'
                    : 'bg-[var(--card)] text-[var(--mu)] border border-[var(--bd)]'
                }`}
              >
                {f.l}
              </button>
            ))}
          </div>
        </div>

        {/* Independent Scrollable Returns List */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5">
          {filteredReturns.length === 0 ? (
            <EmptyState
              text={
                retSearch || retPayFilter !== 'all'
                  ? 'لا توجد مرتجعات مطابقة للبحث أو التصفية.'
                  : isPurRetScreen
                    ? 'لا توجد مرتجعات مشتريات مسجلة بعد.'
                    : 'لا توجد مرتجعات مبيعات مسجلة بعد.'
              }
            />
          ) : (
            <div className={listGroupCls}>
              {filteredReturns.map((d) => {
                const isVoid = d.status === 'void';
                return (
                  <div
                    key={d.id}
                    onClick={() => ctx.go('ORV-016', { docId: d.id })}
                    className="px-3.5 py-3 flex items-center justify-between gap-2.5 cursor-pointer hover:bg-[var(--surface-2)]/35 active:bg-[var(--surface-2)]/70 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-[15px] text-[var(--tx)] leading-snug truncate">
                          {d.party_name || (isPurRetScreen ? 'مورد نقدي' : 'بدون عميل')}
                        </span>
                        {isVoid && <span className="text-[11px] font-bold text-[var(--er)] shrink-0">· ملغى</span>}
                      </div>
                      <div className="text-[12.5px] font-medium text-[var(--mu)] tabular-nums mt-0.5 truncate">
                        {d.code} · {formatDateAr(d.date, ctx.lang)}
                        {d.reason || d.memo ? ` · ${d.reason || d.memo}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <div className="text-end">
                        <div className={`font-extrabold text-[15px] tabular-nums amt leading-tight ${isVoid ? 'text-[var(--mu)] line-through' : 'text-[var(--tx)]'}`}>
                          {formatMoney(d.total, d.currency || curr, ctx.lang)}
                        </div>
                        <div className="text-[11.5px] font-semibold text-[var(--mu)] mt-0.5">
                          {d.pay_method === 'credit' ? 'خصم آجل' : d.pay_method === 'bank' ? 'رد بنكي' : 'رد نقدي'}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`طباعة ${d.code}`}
                        onClick={() => {
                          const docLines = safeParseLines(d.lines_json);
                          const p = d.party_id ? ctx.parties.find((x) => x.id === d.party_id) || null : null;
                          printInvoiceHtml({ doc: { ...d, lines_json: JSON.stringify(docLines) }, settings: ctx.settings, party: p, lang: ctx.lang }).catch(() =>
                            exportInvoicePDF({ doc: { ...d, lines_json: JSON.stringify(docLines) }, settings: ctx.settings, party: p, lang: ctx.lang }),
                          );
                        }}
                        className="w-9 h-9 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--pri)] hover:bg-[var(--primary-soft)] active:scale-95 inline-flex items-center justify-center shrink-0 cursor-pointer transition-all"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`مشاركة ${d.code}`}
                        onClick={() => {
                          const docLines = safeParseLines(d.lines_json);
                          const p = d.party_id ? ctx.parties.find((x) => x.id === d.party_id) || null : null;
                          openDocShare({ ...d, lines_json: JSON.stringify(docLines) }, p);
                        }}
                        className="w-9 h-9 rounded-xl bg-[var(--income-soft)] border border-[var(--ok)]/25 text-[var(--ok)] active:scale-95 inline-flex items-center justify-center shrink-0 cursor-pointer transition-all"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Fixed Create Return Button Right Above Bottom Bar */}
        {ctx.can(typeScreenCode, 'add') && (
          <div className="shrink-0 pt-1">
            <button
              type="button"
              data-testid="new-return-btn"
              onClick={openReturnCreator}
              className={`${btnPrimary} w-full min-h-[48px] text-[14.5px] font-extrabold shadow-[var(--shadow-md)]`}
            >
              <Plus className="w-4 h-4" />
              <span>تسجيل مرتجع</span>
            </button>
          </div>
        )}

        {/* Integrated Return Creator BottomSheet (Locked to Current Page Type) */}
        <BottomSheet
          open={returnCreateOpen}
          onClose={() => setReturnCreateOpen(false)}
          title={isPurRetScreen ? 'تسجيل مرتجع مشتريات' : 'تسجيل مرتجع مبيعات'}
          subtitle="مرتبط بالفاتورة الأصلية مع تسوية المخزون والحسابات"
          wide
          footer={
            <div className="w-full flex items-center gap-2">
              <button type="button" onClick={() => setReturnCreateOpen(false)} className={btnSecondary}>
                إلغاء
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  const ok = await submitDoc(pageReturnKind);
                  if (ok) setReturnCreateOpen(false);
                }}
                className={`${btnPrimary} flex-1`}
              >
                {submitting ? 'جاري الاعتماد...' : `اعتماد المرتجع (${formatMoney(totals.total, curr, ctx.lang)})`}
              </button>
            </div>
          }
        >
          <div className="space-y-3">
            <div>
              <label className="block text-[11.5px] font-semibold text-[var(--mu)] mb-1">
                {isPurRetScreen ? 'فاتورة الشراء الأصلية' : 'فاتورة البيع الأصلية'}
              </label>
              <select
                className={inputCls}
                value={origDocId}
                onChange={(e) => {
                  const found = eligDocs.find((x) => x.id === e.target.value);
                  setOrigDocId(e.target.value);
                  if (found) {
                    const computed = computeReturnLinesFromOrig(found);
                    setPartyId(found.party_id || '');
                    setRetWarehouseId(found.warehouse_id || '');
                    setLines(computed);
                    if (computed.length === 0) {
                      ctx.notify('تم إرجاع كامل كميات هذه الفاتورة مسبقاً.', 'warn');
                    }
                  } else {
                    setPartyId('');
                    setRetWarehouseId('');
                    setLines([]);
                  }
                }}
              >
                <option value="">اختر الفاتورة...</option>
                {eligDocs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} — {d.party_name || 'نقدي'} ({formatMoney(d.total, d.currency || curr, ctx.lang)})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11.5px] font-semibold text-[var(--mu)] mb-1">تاريخ المرتجع</label>
                <input
                  type="date"
                  className={`${inputCls} font-mono-num`}
                  disabled={ctx.user.roleKey !== 'owner' && !ctx.can(typeScreenCode, 'edit')}
                  value={docDate}
                  onChange={(e) => setDocDate(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-[var(--mu)] mb-1">تسوية المبلغ</label>
                <select className={inputCls} value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}>
                  <option value="cash">رد نقدي</option>
                  <option value="bank">رد بنكي</option>
                  <option value="credit">خصم آجل</option>
                </select>
              </div>
            </div>

            <div className={`grid gap-2 ${isPurRetScreen && activeWarehouses.length > 0 ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {isPurRetScreen && activeWarehouses.length > 0 && (
                <div>
                  <label className="block text-[11.5px] font-semibold text-[var(--mu)] mb-1">المستودع المرتجع منه</label>
                  <select className={inputCls} value={retWarehouseId} onChange={(e) => setRetWarehouseId(e.target.value)}>
                    <option value="">افتراضي الفاتورة</option>
                    {activeWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>{w.name}</option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-[11.5px] font-semibold text-[var(--mu)] mb-1">سبب المرتجع</label>
                <input className={inputCls} value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="تلف / غير مطابق" />
              </div>
            </div>

            {origDocId && lines.length === 0 && (
              <div className="px-3 py-2.5 rounded-[var(--r-sm)] bg-[var(--warning-soft)] border border-[var(--wa)]/30 text-xs font-bold text-[var(--wa)]">
                لا توجد كميات متبقية قابلة للإرجاع من هذه الفاتورة.
              </div>
            )}

            {lines.length > 0 && (() => {
              const origDocObj = origDocId ? eligDocs.find((d) => d.id === origDocId) : undefined;
              const maxQtyByItem = new Map<string, number>();
              if (origDocObj) {
                for (const cl of computeReturnLinesFromOrig(origDocObj)) {
                  maxQtyByItem.set(cl.itemId, (maxQtyByItem.get(cl.itemId) || 0) + Number(cl.qty || 0));
                }
              }
              return (
              <div className="space-y-2">
                {lines.map((l, idx) => {
                  const maxQty = maxQtyByItem.get(l.itemId);
                  return (
                  <div key={idx} className="p-2.5 rounded-xl border border-[var(--bd)] bg-[var(--surface-2)]/50 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-xs text-[var(--tx)] truncate">
                          {ctx.items.find((i) => i.id === l.itemId)?.name || l.name || l.itemId}
                        </div>
                        {maxQty !== undefined && (
                          <div className="text-[10.5px] text-[var(--mu)] tabular-nums">
                            الحد الأقصى للإرجاع: {formatNum(maxQty)}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        aria-label="إزالة الصنف من المرتجع"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="w-8 h-8 rounded-lg text-[var(--er)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 items-end">
                      <div>
                        <label className="block text-[10.5px] text-[var(--mu)] mb-1">الكمية المرتجعة</label>
                        <div className="flex items-center gap-1">
                          <button type="button" onClick={() => stepLineQty(idx, -1)} className="w-9 h-10 rounded-lg bg-[var(--card)] border border-[var(--bd)] inline-flex items-center justify-center cursor-pointer">
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="number"
                            min={0.01}
                            max={maxQty}
                            step="any"
                            className={`${inputCls} min-h-[40px] text-center font-mono-num px-1`}
                            value={l.qty}
                            onChange={(e) => {
                              const raw = Number(e.target.value);
                              const nextQty = Number.isFinite(raw) ? (maxQty !== undefined ? Math.min(raw, maxQty) : raw) : 0;
                              setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: nextQty } : r)));
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (maxQty !== undefined && l.qty + 1 > maxQty + 0.0001) {
                                ctx.notify(`الحد الأقصى القابل للإرجاع هو ${formatNum(maxQty)}.`, 'warn');
                                return;
                              }
                              stepLineQty(idx, 1);
                            }}
                            className="w-9 h-10 rounded-lg bg-[var(--card)] border border-[var(--bd)] inline-flex items-center justify-center cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      {!isPurRetScreen && (
                        <div>
                          <label className="block text-[10.5px] text-[var(--mu)] mb-1">الحالة</label>
                          <select
                            className={`${inputCls} min-h-[40px] text-xs`}
                            value={l.condition}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, condition: e.target.value as 'good' | 'damaged' } : r)),
                              )
                            }
                          >
                            <option value="good">صالح للمخزن</option>
                            <option value="damaged">تالف (1270)</option>
                          </select>
                        </div>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
              );
            })()}
          </div>
        </BottomSheet>
      </div>
    );
  }

  // ==================== ORV-040 WEIGHTED AVERAGE COST ====================
  if (sc === 'ORV-040') {
    const canViewCostUI =
      ctx.user.roleKey === 'owner' ||
      ctx.can('ORV-036', 'view') ||
      ctx.can('ORV-037', 'add') ||
      ctx.can('ORV-046', 'view') ||
      ctx.can('ORV-087', 'view') ||
      ctx.can('ORV-093', 'view') ||
      ctx.can('ORV-098', 'view');

    const stockItems = ctx.items.filter((i) => !i.is_service);
    const aq = avgCostSearch.trim().toLowerCase();
    const filteredItems = stockItems
      .filter((it) => {
        if (avgCostCatFilter !== 'all' && it.category_id !== avgCostCatFilter) return false;
        if (avgCostStockFilter === 'in_stock' && Number(it.stockQty || 0) <= 0) return false;
        if (avgCostStockFilter === 'zero_cost' && Number(it.cost || 0) > 0) return false;
        if (!aq) return true;
        return (
          (it.name || '').toLowerCase().includes(aq) ||
          (it.sku || '').toLowerCase().includes(aq) ||
          (it.barcode || '').toLowerCase().includes(aq)
        );
      })
      .sort((a, b) => {
        if (avgCostSort === 'cost_desc') return Number(b.cost || 0) - Number(a.cost || 0);
        if (avgCostSort === 'qty_desc') return Number(b.stockQty || 0) - Number(a.stockQty || 0);
        if (avgCostSort === 'name') return (a.name || '').localeCompare(b.name || '', 'ar');
        return Number(b.stockValue || 0) - Number(a.stockValue || 0);
      });

    const totalVal = filteredItems.reduce((s, i) => s + Number(i.stockValue || 0), 0);
    const totalUnits = filteredItems.reduce((s, i) => s + Number(i.stockQty || 0), 0);
    const zeroCostCount = stockItems.filter((i) => Number(i.cost || 0) <= 0).length;

    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-040"
          lang={ctx.lang}
          subtitle={`${stockItems.length} صنف مخزني · ${canViewCostUI ? `إجمالي التقييم ${formatMoney(totalVal, curr, ctx.lang)}` : 'التكلفة محجوبة حسب الصلاحية'}`}
        />
        <SectionTabs tabs={purchasesTabs} activeId="ORV-040" onSelect={(id) => ctx.go(id)} />

        {!canViewCostUI && (
          <div className="px-3 py-2.5 rounded-[var(--r-tile)] bg-[var(--warning-soft)] border border-[var(--wa)]/30 text-[12px] font-bold text-[var(--wa)]">
            بيانات التكلفة وقيمة المخزون مخفية حسب صلاحيات حسابك.
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          <div className={`${cardCls} p-2.5 text-center`}>
            <div className="text-[11px] font-semibold text-[var(--mu)]">إجمالي الوحدات</div>
            <div className="text-[15px] font-extrabold font-mono-num text-[var(--tx)] mt-0.5">{formatNum(totalUnits)}</div>
          </div>
          <div className={`${cardCls} p-2.5 text-center`}>
            <div className="text-[11px] font-semibold text-[var(--mu)]">قيمة المخزون</div>
            <div className="text-[14px] font-extrabold font-mono-num text-[var(--brand)] mt-0.5 truncate">
              {canViewCostUI ? formatMoney(totalVal, curr, ctx.lang) : '—'}
            </div>
          </div>
          <div className={`${cardCls} p-2.5 text-center`}>
            <div className="text-[11px] font-semibold text-[var(--mu)]">بدون تكلفة</div>
            <div className={`text-[15px] font-extrabold font-mono-num mt-0.5 ${zeroCostCount > 0 ? 'text-[var(--wa)]' : 'text-[var(--ok)]'}`}>
              {canViewCostUI ? zeroCostCount : '—'}
            </div>
          </div>
        </div>

        <div className={`${cardCls} p-2.5 space-y-2`}>
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              value={avgCostSearch}
              onChange={(e) => setAvgCostSearch(e.target.value)}
              placeholder="بحث باسم الصنف أو الباركود..."
              className={`${inputCls} min-h-[38px] py-1.5 ps-9 pe-9 text-[12.5px]`}
            />
            {avgCostSearch && (
              <button
                type="button"
                aria-label="مسح البحث"
                onClick={() => setAvgCostSearch('')}
                className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="التصنيف"
              value={avgCostCatFilter}
              onChange={(e) => setAvgCostCatFilter(e.target.value)}
              className={`${inputCls} min-h-[36px] text-[12px]`}
            >
              <option value="all">كل التصنيفات</option>
              {ctx.categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <select
              aria-label="ترتيب الأصناف"
              value={avgCostSort}
              onChange={(e) => setAvgCostSort(e.target.value as typeof avgCostSort)}
              className={`${inputCls} min-h-[36px] text-[12px]`}
            >
              <option value="value_desc">الأعلى قيمة</option>
              <option value="cost_desc">الأعلى تكلفة</option>
              <option value="qty_desc">الأكثر رصيداً</option>
              <option value="name">حسب الاسم</option>
            </select>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { k: 'all' as const, l: 'الكل' },
              { k: 'in_stock' as const, l: 'برصيد متاح' },
              { k: 'zero_cost' as const, l: 'بدون تكلفة' },
            ].map((f) => (
              <button
                key={f.k}
                type="button"
                onClick={() => setAvgCostStockFilter(f.k)}
                className={`min-h-[32px] px-1 rounded-xl text-[11.5px] font-bold cursor-pointer truncate ${
                  avgCostStockFilter === f.k
                    ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold'
                    : 'bg-[var(--surface-2)] text-[var(--mu)] border border-[var(--bd)]'
                }`}
              >
                {f.l}
              </button>
            ))}
          </div>
        </div>

        {filteredItems.length === 0 ? (
          <EmptyState text="لا توجد أصناف مطابقة للبحث أو التصفية." />
        ) : (
          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {filteredItems.map((it) => (
              <div
                key={it.id}
                onClick={() => {
                  if (ctx.can('ORV-044', 'view')) ctx.go('ORV-044', { itemId: it.id });
                }}
                className={`px-3.5 py-3 flex items-center justify-between gap-2.5 ${ctx.can('ORV-044', 'view') ? 'cursor-pointer active:bg-[var(--surface-2)]/60' : ''}`}
              >
                <div className="min-w-0">
                  <div className="font-bold text-[14.5px] text-[var(--text)] truncate">{it.name}</div>
                  <div className="text-[12.5px] font-medium font-mono-num text-[var(--text-muted)] mt-0.5">
                    الرصيد: {formatNum(it.stockQty)} · التكلفة: {canViewCostUI ? formatMoney(it.cost, curr, ctx.lang) : '—'}
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <div className="text-[12px] font-semibold text-[var(--text-muted)]">القيمة</div>
                  <div className="font-mono-num font-extrabold text-[14.5px] text-[var(--brand)]">
                    {canViewCostUI ? formatMoney(it.stockValue, curr, ctx.lang) : '—'}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return <EmptyState text={`الشاشة جاهزة عبر القوائم المرتبطة.`} />;
}
