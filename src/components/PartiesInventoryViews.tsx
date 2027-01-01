import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  ArrowRight,
  Barcode,
  Boxes,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  FileBarChart2,
  FileSpreadsheet,
  FileText,
  FolderTree,
  History,
  ImagePlus,
  MapPin,
  MessageCircle,
  Minus,
  MoreHorizontal,
  Package,
  PackagePlus,
  Phone,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  ScanBarcode,
  Search,
  Share2,
  ShieldAlert,
  SlidersHorizontal,
  Tag,
  Trash2,
  TrendingUp,
  Truck,
  UserPlus,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx, DocRow, ItemRow, PartyRow } from '../lib/appTypes';
import { openDocShare } from '../lib/docShareBus';
import { exportInvoicePDF, exportReportTablePDF, exportRowsXLSX, printBarcodeLabelHtml, printInvoiceHtml, shareBarcodeLabelPDF } from '../lib/exportPdfExcel';
import { formatDateAr, formatMoney, formatNum, getLocalDateOffset, getLocalToday, labelKind } from '../lib/i18n';
import { getCustomersHubConfig } from '../lib/customersHub';
import { getInventoryHubConfig } from '../lib/inventoryHub';
import { canOpenScreen, getScreenDisplayName, useDraftState } from '../lib/navContext';
import { buildDebtReminderWhatsAppText, buildInvoiceWhatsAppText, buildStatementWhatsAppText } from '../lib/whatsapp';
import { encodeStandardBarcode } from '../shared/barcode';
import { generateZatcaTlv } from '../shared/zatca';
import { BarcodeScannerSheet } from './BarcodeScannerSheet';
import {
  CompactListRow,
  CompactListShell,
} from './CompactListTemplate';
import {
  BulkPriceSheet,
  ExcelImportSheet,
  compressProductImageFile,
} from './InventoryToolsSheets';
import { WhatsAppShareSheet } from './WhatsAppShareSheet';
import {
  BottomSheet,
  Chip,
  ConfirmSheet,
  EmptyState,
  PrintButton,
  ScreenHeader,
  ToggleSwitch,
  btnDanger,
  btnEmerald,
  btnPrimary,
  btnSecondary,
  cardCls,
  inputCls,
  listGroupCls,
} from './UiPrimitives';

interface StocktakeDraft {
  id: string;
  date: string;
  scope: string;
  whId?: string;
  branchId?: string | null;
  status: 'counting' | 'review' | 'approved';
  createdBy?: string;
  approvedAt?: string;
  approvedBy?: string;
  approvedDocCode?: string;
  lines: Array<{ itemId: string; itemName: string; systemQty: number; countedQty: number; reason: string }>;
}

interface AgingPartyBucket {
  partyId: string;
  partyName: string;
  current: number;
  d31_60: number;
  d61_90: number;
  d90_plus: number;
  total: number;
}

export function PartiesInventoryViews({ ctx }: { ctx: AppCtx }) {
  const sc = ctx.screen;
  const curr = ctx.settings.currency || 'SAR';
  const [search, setSearch] = useDraftState(ctx, 'parties_inv_search', '');
  const [customerFilter, setCustomerFilter] = useDraftState<'all' | 'debt' | 'over' | 'inactive'>(ctx, 'customer_filter', 'all');
  const [custSortBy, setCustSortBy] = useDraftState<'default' | 'balance_desc' | 'balance_asc' | 'name'>(ctx, 'customer_sort', 'default');
  const [custFilterOpen, setCustFilterOpen] = useState(false);
  const [custDebtSearch, setCustDebtSearch] = useDraftState(ctx, 'cust_debt_search', '');
  const [custDebtBucketFilter, setCustDebtBucketFilter] = useDraftState<'all' | 'overdue30' | 'critical90' | 'current'>(ctx, 'cust_debt_bucket_filter', 'all');
  const [custDebtFilterOpen, setCustDebtFilterOpen] = useState(false);
  const [supplierFilter, setSupplierFilter] = useDraftState<'all' | 'due' | 'overdue' | 'inactive'>(ctx, 'supplier_filter', 'all');
  const [supSortBy, setSupSortBy] = useDraftState<'default' | 'balance_desc' | 'balance_asc' | 'name'>(ctx, 'supplier_sort', 'default');
  const [supFilterOpen, setSupFilterOpen] = useState(false);
  const [supDebtSearch, setSupDebtSearch] = useDraftState(ctx, 'sup_debt_search', '');
  const [supDebtBucketFilter, setSupDebtBucketFilter] = useDraftState<'all' | 'overdue30' | 'critical90' | 'current'>(ctx, 'sup_debt_bucket_filter', 'all');
  const [supDebtFilterOpen, setSupDebtFilterOpen] = useState(false);
  const [statementKindFilter, setStatementKindFilter] = useState<'all' | 'invoice' | 'payment' | 'return'>('all');
  const [custPageTab, setCustPageTab] = useState<'invoices' | 'quotes'>('invoices');
  const [custInvFilter, setCustInvFilter] = useState<'all' | 'unpaid' | 'void'>('all');
  const [inventoryFilter, setInventoryFilter] = useDraftState<'all' | 'low' | 'expiring' | 'service' | 'damaged'>(ctx, 'inventory_filter', 'all');

  // Sheets for smooth quick entry without stacking forms on list pages
  const [addCustomerOpen, setAddCustomerOpen] = useState(false);
  const [addSupplierOpen, setAddSupplierOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [editingPartyId, setEditingPartyId] = useState<string | null>(null);
  const [quickReceiptOpen, setQuickReceiptOpen] = useState(false);
  const [quickPayOpen, setQuickPayOpen] = useState(false);
  const [partyStatementOpen, setPartyStatementOpen] = useState(false);
  const [addItemOpen, setAddItemOpen] = useState(false);
  const [itemMovesOpen, setItemMovesOpen] = useState(false);
  const [partyAdvancedOpen, setPartyAdvancedOpen] = useState(false);
  const [statementMoreOpen, setStatementMoreOpen] = useState(false);
  const [itemAdvancedOpen, setItemAdvancedOpen] = useState(false);
  const [invMoreOpen, setInvMoreOpen] = useState(false);
  const [invFilterOpen, setInvFilterOpen] = useState(false);
  const [stkFilterOpen, setStkFilterOpen] = useState(false);
  const [isolateSheetOpen, setIsolateSheetOpen] = useState(false);
  const [isolateWhId, setIsolateWhId] = useState('');
  const [isolateSubmitting, setIsolateSubmitting] = useState(false);
  const [isolateError, setIsolateError] = useState('');
  const [damagedFilter, setDamagedFilter] = useState<'all' | 'damaged' | 'expired'>('all');
  const [valuationSort, setValuationSort] = useState<'value_desc' | 'value_asc' | 'qty_asc' | 'name'>('value_desc');
  const [valuationCatId, setValuationCatId] = useState<string>('ALL');
  const [bulkPriceOpen, setBulkPriceOpen] = useState(false);
  const [excelImportOpen, setExcelImportOpen] = useState(false);
  const [stocktakeCreateOpen, setStocktakeCreateOpen] = useState(false);
  const [stocktakeReviewOpen, setStocktakeReviewOpen] = useState(false);
  const [stkOnlyModified, setStkOnlyModified] = useState(false);
  const [stkSearch, setStkSearch] = useState('');
  const [stkListSearch, setStkListSearch] = useState('');
  const [stkStatusFilter, setStkStatusFilter] = useState<'all' | 'open' | 'approved'>('all');
  const [stkLoading, setStkLoading] = useState(false);
  const [stkError, setStkError] = useState('');
  const [stkSaving, setStkSaving] = useState(false);
  const [stkApproving, setStkApproving] = useState(false);
  const [stkToDelete, setStkToDelete] = useState<StocktakeDraft | null>(null);
  const [metaKindTab, setMetaKindTab] = useState<'category' | 'unit'>('category');

  // Party form & inspector
  const activePartyId = ctx.screenParam?.partyId || '';
  const [selectedPartyId, setSelectedPartyId] = useDraftState(ctx, 'selected_party_id', activePartyId || ctx.parties[0]?.id || '');
  const [statementData, setStatementData] = useState<{
    rows: Array<{ date: string; docId?: string; docCode: string; kind: string; memo: string; debit: number; credit: number; balance: number }>;
    balance: number;
    invoices?: Array<{ id: string; code: string; kind: string; date: string; due_date?: string | null; total: number; paid: number; remaining: number; overdue?: boolean }>;
    summary?: { opening?: number; totalInvoices: number; totalReturns: number; totalPaid: number; totalVouchers: number; openInvoicesCount: number; overdueInvoicesCount: number };
  } | null>(null);

  const [statementLoading, setStatementLoading] = useState(false);
  const [statementError, setStatementError] = useState('');
  const [statementReloadNonce, setStatementReloadNonce] = useState(0);
  const [partySaving, setPartySaving] = useState(false);
  const [pActive, setPActive] = useState(true);
  const [confirmToggleSupplier, setConfirmToggleSupplier] = useState<PartyRow | null>(null);
  const [toggleSupplierBusy, setToggleSupplierBusy] = useState(false);

  const [, setPType] = useDraftState<'customer' | 'supplier'>(ctx, 'party_type', sc.startsWith('ORV-03') ? 'supplier' : 'customer');
  const [pName, setPName] = useDraftState(ctx, 'party_name', '');
  const [pShop, setPShop] = useDraftState(ctx, 'party_shop', '');
  const [pPhone, setPPhone] = useDraftState(ctx, 'party_phone', '');
  const [pCity, setPCity] = useDraftState(ctx, 'party_city', '');
  const [pAddress, setPAddress] = useDraftState(ctx, 'party_address', '');
  const [pLat, setPLat] = useDraftState(ctx, 'party_lat', '');
  const [pLng, setPLng] = useDraftState(ctx, 'party_lng', '');
  const [pCredit, setPCredit] = useDraftState(ctx, 'party_credit', ctx.settings.defaultCreditLimit ?? 5000);
  const [pGroup, setPGroup] = useDraftState(ctx, 'party_group', 'عام');
  const [pEntityKind, setPEntityKind] = useDraftState<'external' | 'owner_entity'>(ctx, 'party_entity_kind', 'external');
  const [pOpening, setPOpening] = useDraftState(ctx, 'party_opening', 0);
  const [pRepId, setPRepId] = useDraftState(ctx, 'party_rep_id', '');

  // Voucher (ORV-026 / ORV-034 / ORV-029)
  const [vPartyId, setVPartyId] = useDraftState(ctx, 'voucher_party_id', '');
  const [vAmount, setVAmount] = useDraftState(ctx, 'voucher_amount', 0);
  const [vMethod, setVMethod] = useDraftState<'cash' | 'bank'>(ctx, 'voucher_method', 'cash');
  const [vAccountId, setVAccountId] = useDraftState(ctx, 'voucher_account_id', '');
  const [vOrigDocId, setVOrigDocId] = useDraftState(ctx, 'voucher_orig_doc_id', '');
  const [vMemo, setVMemo] = useDraftState(ctx, 'voucher_memo', '');
  const [vOpId, setVOpId] = useState(() => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `pay-${Date.now()}`));
  const [vSubmitting, setVSubmitting] = useState(false);
  const [reallocReceipt, setReallocReceipt] = useDraftState(ctx, 'realloc_receipt', '');
  const [reallocTargetInv, setReallocTargetInv] = useDraftState(ctx, 'realloc_inv', '');
  const [reallocAmount, setReallocAmount] = useDraftState(ctx, 'realloc_amount', '');
  const [reallocReason, setReallocReason] = useDraftState(ctx, 'realloc_reason', '');
  const [reallocBusy, setReallocBusy] = useState(false);
  const [allocBusyId, setAllocBusyId] = useState<string | null>(null);
  const [creditSaving, setCreditSaving] = useState(false);
  const [creditSearch, setCreditSearch] = useState('');
  const [creditFilter, setCreditFilter] = useState<'all' | 'debt' | 'over'>('all');

  // Inventory state
  const [itId, setItId] = useDraftState(ctx, 'item_id', '');
  const [itName, setItName] = useDraftState(ctx, 'item_name', '');
  const [itBarcode, setItBarcode] = useDraftState(ctx, 'item_barcode', '');
  const [itUnitId, setItUnitId] = useDraftState(ctx, 'item_unit_id', '');
  const [itUnit, setItUnit] = useDraftState(ctx, 'item_unit', 'حبة');
  const [itPackName, setItPackName] = useDraftState(ctx, 'item_pack_name', '');
  const [itFactor, setItFactor] = useDraftState(ctx, 'item_factor', 1);
  const [itIsService, setItIsService] = useDraftState(ctx, 'item_is_service', false);
  const [itPrice, setItPrice] = useDraftState(ctx, 'item_price', '');
  const [itCost, setItCost] = useDraftState(ctx, 'item_cost', '');
  const [itOpeningQty, setItOpeningQty] = useDraftState(ctx, 'item_opening_qty', '');
  const [itOpeningWhId, setItOpeningWhId] = useDraftState(ctx, 'item_opening_wh_id', '');
  const [itMin, setItMin] = useDraftState(ctx, 'item_min', ctx.settings.defaultMinStock ?? 5);
  const [itExpiryDate, setItExpiryDate] = useDraftState(ctx, 'item_expiry_date', '');
  const [itTaxKind, setItTaxKind] = useDraftState<'standard' | 'zero' | 'exempt'>(ctx, 'item_tax_kind', 'standard');
  const [itTaxRate, setItTaxRate] = useDraftState(ctx, 'item_tax_rate', String(ctx.settings.taxRate ?? 15));
  const [itCategoryId, setItCategoryId] = useDraftState(ctx, 'item_category_id', '');
  const [itImageData, setItImageData] = useState('');
  const [itSaving, setItSaving] = useState(false);
  const [selectedItemId, setSelectedItemId] = useDraftState(ctx, 'selected_item_id', ctx.items[0]?.id || '');
  const [itemMoves, setItemMoves] = useState<
    Array<{
      date: string;
      created_at?: string;
      type: string;
      loc: string;
      qty: number;
      value: number;
      doc_code?: string;
      doc_kind?: string;
      reason?: string;
      created_by_name?: string;
    }>
  >([]);
  const [metaName, setMetaName] = useDraftState(ctx, 'meta_name', '');
  const [metaFactor, setMetaFactor] = useDraftState(ctx, 'meta_factor', 1);
  const [moveItemId, setMoveItemId] = useDraftState(ctx, 'move_item_id', ctx.items[0]?.id || '');
  const [moveQty, setMoveQty] = useDraftState(ctx, 'move_qty', 1);
  const [moveReason, setMoveReason] = useDraftState(ctx, 'move_reason', 'تالف');
  const [fromLoc, setFromLoc] = useDraftState(ctx, 'move_from_loc', '');
  const [toLoc, setToLoc] = useDraftState(ctx, 'move_to_loc', '');

  // Stocktake drafts (ORV-052..057)
  const [stocktakes, setStocktakes] = useState<StocktakeDraft[]>([]);
  const [activeStkId, setActiveStkId] = useState('');
  const [selectedStkWhId, setSelectedStkWhId] = useState<string>('ALL');
  const [selectedStkCatId, setSelectedStkCatId] = useState<string>('ALL');

  const isSoloSingleWarehouse = ctx.settings.operationMode === 'solo' && ctx.warehouses.length <= 1;
  const inventoryCfg = useMemo(
    () => getInventoryHubConfig(ctx.can, ctx.settings, ctx.warehouses.length),
    [ctx.can, ctx.settings, ctx.warehouses.length],
  );
  const canSeeItemCost =
    ctx.user.roleKey === 'owner' ||
    ctx.can('ORV-036', 'view') ||
    ctx.can('ORV-037', 'add') ||
    ctx.can('ORV-046', 'view') ||
    ctx.can('ORV-051', 'view') ||
    ctx.can('ORV-087', 'view') ||
    ctx.can('ORV-093', 'view') ||
    ctx.can('ORV-098', 'view');

  // Aging & Credit Group Edit (ORV-027/028/035)
  const [agingByParty, setAgingByParty] = useState<Record<string, AgingPartyBucket>>({});
  const [agingLoading, setAgingLoading] = useState(false);
  const [agingError, setAgingError] = useState('');
  const [agingReloadNonce, setAgingReloadNonce] = useState(0);
  const [editingCreditParty, setEditingCreditParty] = useState<{ id: string; name: string; group: string; creditLimit: number } | null>(null);

  // Barcode scanner & WhatsApp sharing sheets
  const [scanQuery, setScanQuery] = useState('');
  const [labelItemId, setLabelItemId] = useState(ctx.items[0]?.id || '');
  const [scanMode, setScanMode] = useState<'label' | 'item_form' | 'inventory_search' | 'stocktake' | null>(null);
  const [waSheet, setWaSheet] = useState<{ open: boolean; title: string; phone: string; message: string }>({
    open: false,
    title: 'مشاركة عبر واتساب',
    phone: '',
    message: '',
  });

  const expectedPartyType: 'supplier' | 'customer' = ['ORV-030', 'ORV-031', 'ORV-032', 'ORV-033', 'ORV-034', 'ORV-035'].includes(sc) ? 'supplier' : 'customer';
  const effectiveParty: PartyRow | undefined =
    ctx.parties.find((p) => p.id === (activePartyId || selectedPartyId) && p.type === expectedPartyType) ||
    ctx.parties.find((p) => p.type === expectedPartyType);

  const todayStr = useMemo(() => getLocalToday(), []);
  const overdueCutoff = useMemo(() => getLocalDateOffset(-30), []);

  useEffect(() => {
    const isCashPartyPage = (sc === 'ORV-024' || sc === 'ORV-032') && activePartyId === '__cash__';
    if (!isCashPartyPage && (partyStatementOpen || sc === 'ORV-025' || sc === 'ORV-033' || sc === 'ORV-024' || sc === 'ORV-032') && effectiveParty?.id) {
      let cancelled = false;
      setStatementLoading(true);
      setStatementError('');
      apiFetch<{
        rows: Array<{ date: string; docId?: string; docCode: string; kind: string; memo: string; debit: number; credit: number; balance: number }>;
        balance: number;
        invoices?: Array<{ id: string; code: string; kind: string; date: string; due_date?: string | null; total: number; paid: number; remaining: number; overdue?: boolean }>;
        summary?: { opening?: number; totalInvoices: number; totalReturns: number; totalPaid: number; totalVouchers: number; openInvoicesCount: number; overdueInvoicesCount: number };
      }>(`/api/parties/${effectiveParty.id}/statement`)
        .then((d) => {
          if (!cancelled) setStatementData(d);
        })
        .catch((err) => {
          if (cancelled) return;
          const status = (err as { status?: number } | null)?.status;
          if (status === 403 || status === 404 || status === 401) {
            setStatementData(null);
            setStatementError(err instanceof Error ? err.message : 'تعذر تحميل كشف الحساب.');
            return;
          }
          // Offline fallback computed directly from cached docs only on network/offline failure
          if (ctx.online) {
            setStatementError(err instanceof Error ? err.message : 'تعذر تحديث كشف الحساب من الخادم.');
          }
          const isSupParty = effectiveParty.type === 'supplier';
          const docs = ctx.docs
            .filter((d) => d.party_id === effectiveParty.id && d.status === 'posted')
            .sort((a, b) => (a.date < b.date ? -1 : 1));
          let running = Number(effectiveParty.opening || 0);
          const rows = docs
            .filter((d) => (isSupParty ? ['purchase', 'purchase_return', 'payment'].includes(d.kind) : ['sale', 'pos', 'sale_return', 'receipt', 'installment_payment'].includes(d.kind)))
            .map((d) => {
              const isInv = isSupParty ? d.kind === 'purchase' : d.kind === 'sale' || d.kind === 'pos';
              const delta = isInv ? Number(d.remaining || 0) : -Number(d.total || 0);
              running = Math.round((running + delta) * 100) / 100;
              return {
                date: d.date,
                docId: d.id,
                docCode: d.code,
                kind: d.kind,
                memo: d.memo || '',
                debit: isSupParty ? (isInv ? 0 : Number(d.total || 0)) : isInv ? Number(d.total || 0) : 0,
                credit: isSupParty ? (isInv ? Number(d.total || 0) : 0) : isInv ? 0 : Number(d.total || 0),
                balance: running,
              };
            });
          const invs = docs
            .filter((d) => (isSupParty ? d.kind === 'purchase' : d.kind === 'sale' || d.kind === 'pos'))
            .map((d) => ({
              id: d.id,
              code: d.code,
              kind: d.kind,
              date: d.date,
              due_date: d.due_date,
              total: Number(d.total || 0),
              paid: Number(d.paid || 0),
              remaining: Number(d.remaining || 0),
              overdue: Number(d.remaining || 0) > 0.01 && Boolean(d.due_date ? d.due_date < todayStr : d.date < overdueCutoff),
            }));
          setStatementData({
            rows,
            balance: Number(effectiveParty.balance || running),
            invoices: invs,
            summary: {
              opening: Number(effectiveParty.opening || 0),
              totalInvoices: invs.reduce((s, d) => s + d.total, 0),
              totalReturns: docs.filter((d) => d.kind === (isSupParty ? 'purchase_return' : 'sale_return')).reduce((s, d) => s + Number(d.total || 0), 0),
              totalPaid: invs.reduce((s, d) => s + d.paid, 0),
              totalVouchers: docs.filter((d) => d.kind === (isSupParty ? 'payment' : 'receipt')).reduce((s, d) => s + Number(d.total || 0), 0),
              openInvoicesCount: invs.filter((d) => d.remaining > 0.01).length,
              overdueInvoicesCount: invs.filter((d) => d.overdue).length,
            },
          });
        })
        .finally(() => {
          if (!cancelled) setStatementLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [sc, partyStatementOpen, effectiveParty?.id, ctx.docs, ctx.online, todayStr, overdueCutoff, statementReloadNonce]);

  useEffect(() => {
    if (['ORV-027', 'ORV-028', 'ORV-035'].includes(sc)) {
      let cancelled = false;
      const aType = sc === 'ORV-035' ? 'payable' : 'receivable';
      setAgingLoading(true);
      setAgingError('');
      apiFetch<{ parties: AgingPartyBucket[] }>(`/api/reports/aging?type=${aType}`)
        .then((d) => {
          if (cancelled) return;
          const map: Record<string, AgingPartyBucket> = {};
          for (const row of d.parties || []) map[row.partyId] = row;
          setAgingByParty(map);
        })
        .catch((err) => {
          if (!cancelled) {
            setAgingError(err instanceof Error ? err.message : 'تعذر تحميل تقرير أعمار الديون من الخادم.');
          }
        })
        .finally(() => {
          if (!cancelled) setAgingLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [sc, ctx.docs.length, agingReloadNonce]);

  useEffect(() => {
    if ((itemMovesOpen || sc === 'ORV-044') && selectedItemId) {
      apiFetch<{
        moves: Array<{
          date: string;
          created_at?: string;
          type: string;
          loc: string;
          qty: number;
          value: number;
          doc_code?: string;
          doc_kind?: string;
          reason?: string;
          created_by_name?: string;
        }>;
      }>(`/api/inventory/moves?itemId=${encodeURIComponent(selectedItemId)}`)
        .then((d) => setItemMoves(d.moves || []))
        .catch(() => undefined);
    }
  }, [sc, itemMovesOpen, selectedItemId]);

  async function loadStocktakes() {
    setStkLoading(true);
    setStkError('');
    try {
      const d = await apiFetch<{ value: StocktakeDraft[] | null }>('/api/kv/stocktakes');
      const arr = Array.isArray(d.value) ? d.value : [];
      setStocktakes(arr);
      setActiveStkId((prev) => (prev && arr.some((x) => x.id === prev) ? prev : arr[0]?.id || ''));
    } catch (err) {
      setStkError(err instanceof Error ? err.message : 'تعذر تحميل محاضر الجرد.');
    } finally {
      setStkLoading(false);
    }
  }

  useEffect(() => {
    if (sc.startsWith('ORV-05') && Number(sc.slice(4)) >= 52) {
      loadStocktakes();
      if (sc === 'ORV-055') setStkOnlyModified(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sc]);

  function openDebtReminder(p: PartyRow) {
    const overdueDocs = ctx.docs.filter(
      (d) => d.party_id === p.id && d.status === 'posted' && (d.kind === 'sale' || d.kind === 'pos') && d.remaining > 0.01,
    );
    setWaSheet({
      open: true,
      title: `تذكير مديونية: ${p.shop_name || p.name}`,
      phone: p.phone || '',
      message: buildDebtReminderWhatsAppText(p, ctx.settings, overdueDocs, ctx.lang),
    });
  }

  function openPartyStatementWhatsApp(p: PartyRow) {
    const pDocs = ctx.docs
      .filter((d) => d.party_id === p.id && d.status === 'posted')
      .sort((a, b) => (a.date < b.date ? 1 : -1));
    setWaSheet({
      open: true,
      title: `مشاركة كشف حساب: ${p.shop_name || p.name}`,
      phone: p.phone || '',
      message: buildStatementWhatsAppText(p, ctx.settings, pDocs, ctx.lang),
    });
  }

  function handleBarcodeDetected(rawCode: string) {
    const code = rawCode.trim();
    if (!code) return;
    if (scanMode === 'item_form') {
      setItBarcode(code);
      ctx.notify(`تم التقاط الباركود: ${code}`, 'ok');
      return;
    }
    if (scanMode === 'inventory_search') {
      setSearch(code);
      ctx.notify(`تمت التصفية بالباركود: ${code}`, 'ok');
      return;
    }
    if (scanMode === 'stocktake') {
      const match = ctx.items.find((it) => it.barcode === code || it.sku === code);
      if (!match) {
        ctx.notify(`لم يتم العثور على صنف بالباركود: ${code}`, 'warn');
        return;
      }
      const targetId = activeStkId || stocktakes[0]?.id || '';
      const targetStk = stocktakes.find((s) => s.id === targetId);
      if (!targetStk) {
        ctx.notify('افتح محضر جرد أولاً قبل المسح.', 'warn');
        return;
      }
      if (targetStk.status === 'approved') {
        ctx.notify('هذا المحضر معتمد ولا يمكن تعديل الكميات فيه.', 'warn');
        return;
      }
      if (!targetStk.lines.some((l) => l.itemId === match.id)) {
        ctx.notify(`الصنف ${match.name} غير مدرج في محضر الجرد الحالي`, 'warn');
        return;
      }
      setStocktakes((prev) =>
        prev.map((s) =>
          s.id === targetId
            ? {
                ...s,
                lines: s.lines.map((ln) => (ln.itemId === match.id ? { ...ln, countedQty: Math.round((ln.countedQty + 1) * 100) / 100 } : ln)),
              }
            : s,
        ),
      );
      ctx.notify(`تم عد +1 للصنف: ${match.name}`, 'ok');
      return;
    }
    setScanQuery(code);
    const match = ctx.items.find((it) => it.barcode === code || it.sku === code);
    if (match) {
      setLabelItemId(match.id);
      ctx.notify(`تم قراءة الصنف: ${match.name}`, 'ok');
    } else {
      ctx.notify(`تم قراءة الرمز: ${code}`, 'warn');
    }
  }

  async function saveStocktakes(next: StocktakeDraft[]): Promise<boolean> {
    setStkSaving(true);
    setStkError('');
    try {
      await apiFetch('/api/kv/stocktakes', { method: 'POST', body: JSON.stringify({ value: next }) });
      setStocktakes(next);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر حفظ محاضر الجرد.';
      setStkError(msg);
      ctx.notify(msg, 'err');
      return false;
    } finally {
      setStkSaving(false);
    }
  }

  function openAddPartySheet(isSup: boolean) {
    setEditingPartyId(null);
    setPType(isSup ? 'supplier' : 'customer');
    setPName('');
    setPShop('');
    setPPhone('');
    setPCity('');
    setPAddress('');
    setPLat('');
    setPLng('');
    setPGroup(isSup ? 'موردون' : 'عام');
    setPEntityKind('external');
    setPOpening(0);
    setPRepId('');
    setPActive(true);
    setPCredit(isSup ? 0 : ctx.settings.defaultCreditLimit ?? 5000);
    setPartyAdvancedOpen(false);
    if (isSup) setAddSupplierOpen(true);
    else setAddCustomerOpen(true);
  }

  function openEditPartySheet(p: PartyRow) {
    const isSup = p.type === 'supplier';
    setEditingPartyId(p.id);
    setPType(p.type);
    setPName(p.name || '');
    setPShop(p.shop_name || '');
    setPPhone(p.phone || '');
    setPCity(p.city || '');
    setPAddress(p.address || '');
    setPLat(p.lat != null ? String(p.lat) : '');
    setPLng(p.lng != null ? String(p.lng) : '');
    setPGroup(p.group_name || (isSup ? 'موردون' : 'عام'));
    setPEntityKind((p.entity_kind as 'external' | 'owner_entity') || 'external');
    setPOpening(Number(p.opening || 0));
    setPRepId(p.rep_id || '');
    setPActive(Number(p.active ?? 1) !== 0);
    setPCredit(Number(p.credit_limit || 0));
    setPartyAdvancedOpen(false);
    if (isSup) setAddSupplierOpen(true);
    else setAddCustomerOpen(true);
  }

  async function saveParty(isSup: boolean, closeSheet?: () => void) {
    if (partySaving) return;
    if (!pName.trim()) {
      ctx.notify(isSup ? 'اسم المورد مطلوب.' : 'اسم العميل مطلوب.', 'warn');
      return;
    }
    if (ctx.settings.requirePartyPhone && !pPhone.trim()) {
      ctx.notify('رقم الجوال إلزامي وفق إعدادات المنشأة.', 'warn');
      return;
    }
    const existing = editingPartyId ? ctx.parties.find((x) => x.id === editingPartyId) : undefined;
    if (!editingPartyId && !Number.isFinite(Number(pOpening || 0))) {
      ctx.notify('الرصيد الافتتاحي غير صالح.', 'warn');
      return;
    }
    setPartySaving(true);
    try {
      const clientId =
        !editingPartyId
          ? typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `party-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
          : undefined;
      const baseSnapshot = existing
        ? {
            name: existing.name || '',
            shopName: existing.shop_name || '',
            phone: existing.phone || '',
            altPhone: existing.alt_phone || '',
            email: existing.email || '',
            address: existing.address || '',
            city: existing.city || '',
            creditLimit: Number(existing.credit_limit || 0),
            groupName: existing.group_name || '',
            active: Number(existing.active ?? 1),
          }
        : undefined;
      const res = await apiFetch<{ queuedOffline?: boolean }>('/api/parties', {
        method: 'POST',
        tenantId: ctx.user.tenantId,
        userId: ctx.user.id,
        offlineLabel: `${editingPartyId ? 'تعديل' : 'إضافة'} ${isSup ? 'مورد' : 'عميل'}: ${pName.trim()}`,
        body: JSON.stringify({
          id: editingPartyId || undefined,
          clientId,
          _baseSnapshot: baseSnapshot,
          type: isSup ? 'supplier' : 'customer',
          entityKind: pEntityKind,
          name: pName.trim(),
          shopName: pShop.trim(),
          phone: pPhone.trim(),
          altPhone: existing?.alt_phone || '',
          email: existing?.email || '',
          city: pCity.trim(),
          address: pAddress.trim(),
          lat: pLat,
          lng: pLng,
          creditLimit: isSup ? 0 : Number(pCredit || 0),
          groupName: pGroup,
          active: existing ? pActive : true,
          opening: editingPartyId ? Number(existing?.opening || 0) : Number(pOpening || 0),
          branchId: existing?.branch_id ?? undefined,
          repId: !isSup && pRepId ? pRepId : existing?.rep_id ?? null,
        }),
      });
      setEditingPartyId(null);
      setPName('');
      setPShop('');
      setPPhone('');
      setPCity('');
      setPAddress('');
      setPOpening(0);
      setPRepId('');
      setPActive(true);
      await ctx.refreshAll();
      ctx.notify(
        res.queuedOffline
          ? 'تم حفظ العملية في طابور المزامنة دون إنترنت وستُرسل تلقائياً عند توفر الشبكة'
          : 'تم حفظ البيانات بنجاح',
        res.queuedOffline ? 'warn' : 'ok',
      );
      if (closeSheet) {
        closeSheet();
      } else {
        ctx.go(isSup ? 'ORV-030' : 'ORV-022');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر الحفظ', 'err');
    } finally {
      setPartySaving(false);
    }
  }

  async function toggleSupplierActive(party: PartyRow) {
    if (toggleSupplierBusy) return;
    const isSup = party.type === 'supplier';
    const nextActive = Number(party.active ?? 1) === 0;
    setToggleSupplierBusy(true);
    try {
      await apiFetch('/api/parties', {
        method: 'POST',
        body: JSON.stringify({
          id: party.id,
          type: isSup ? 'supplier' : 'customer',
          active: nextActive,
          _baseSnapshot: {
            active: Number(party.active ?? 1),
          },
        }),
      });
      setConfirmToggleSupplier(null);
      await ctx.refreshAll();
      ctx.notify(
        nextActive
          ? isSup
            ? 'تم إعادة تفعيل المورد بنجاح'
            : 'تم إعادة تفعيل العميل بنجاح'
          : isSup
            ? 'تم تعطيل المورد مع حفظ كامل بياناته وسجلاته'
            : 'تم تعطيل العميل مع حفظ كامل بياناته وسجلاته',
        'ok',
      );
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : isSup ? 'تعذر تحديث حالة المورد' : 'تعذر تحديث حالة العميل', 'err');
    } finally {
      setToggleSupplierBusy(false);
    }
  }

  function openCustomerReceiptSheet(partyId: string, invoice?: { id: string; code: string; remaining: number }) {
    setVPartyId(partyId);
    setVOrigDocId(invoice?.id || '');
    setVAmount(invoice ? Number(invoice.remaining || 0) : 0);
    setVMemo(invoice ? `سند قبض فاتورة ${invoice.code}` : '');
    setVAccountId('');
    setVOpId(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `rec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    setQuickReceiptOpen(true);
  }

  function openSupplierPaySheet(partyId: string, invoice?: { id: string; code: string; remaining: number }) {
    setVPartyId(partyId);
    setVOrigDocId(invoice?.id || '');
    setVAmount(invoice ? Number(invoice.remaining || 0) : 0);
    setVMemo(invoice ? `سند دفع فاتورة شراء ${invoice.code}` : '');
    setVAccountId('');
    setVOpId(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    setQuickPayOpen(true);
  }

  async function saveVoucher(isSup: boolean, closeSheet?: () => void) {
    if (vSubmitting) return;
    if (!vPartyId) {
      ctx.notify(isSup ? 'يرجى اختيار المورد أولاً.' : 'يرجى اختيار العميل أولاً.', 'warn');
      return;
    }
    const amt = Number(vAmount || 0);
    if (!Number.isFinite(amt) || amt <= 0) {
      ctx.notify('يجب إدخال مبلغ أكبر من صفر.', 'warn');
      return;
    }
    const targetParty = ctx.parties.find((p) => p.id === vPartyId && p.type === (isSup ? 'supplier' : 'customer'));
    if (!targetParty) {
      ctx.notify(isSup ? 'الطرف المحدد ليس مورداً صالحاً. يرجى اختيار المورد.' : 'الطرف المحدد ليس عميلاً صالحاً. يرجى اختيار العميل.', 'warn');
      return;
    }
    if (vOrigDocId) {
      const inv = ctx.docs.find((d) => d.id === vOrigDocId && d.status === 'posted' && (isSup ? d.kind === 'purchase' : d.kind === 'sale' || d.kind === 'pos'));
      if (inv && amt > Number(inv.remaining || 0) + 0.01) {
        ctx.notify(`المبلغ يتجاوز المتبقي على الفاتورة ${inv.code} (${formatMoney(inv.remaining, curr, ctx.lang)})`, 'warn');
        return;
      }
    }
    if (isSup && targetParty && amt > Number(targetParty.balance || 0) + 0.01) {
      ctx.notify(`الدفعة تتجاوز الرصيد المستحق للمورد (${formatMoney(targetParty.balance, curr, ctx.lang)})`, 'warn');
      return;
    }
    setVSubmitting(true);
    try {
      const res = (await ctx.postDoc(
        {
          opId: vOpId,
          kind: isSup ? 'payment' : 'receipt',
          partyId: targetParty.id,
          origDocId: vOrigDocId ? vOrigDocId : null,
          repId: !isSup ? ctx.user.repId || null : null,
          accountId: vAccountId || undefined,
          amount: amt,
          payMethod: vMethod,
          memo: vMemo,
        },
        isSup ? `سند دفع للمورد ${targetParty?.shop_name || targetParty?.name || ''}` : `سند قبض من ${targetParty?.shop_name || targetParty?.name || ''}`,
      )) as { doc?: DocRow; error?: string; pendingApproval?: boolean; queuedOffline?: boolean } | null;
      if (res?.error) {
        ctx.notify(res.error, 'warn');
        return;
      }
      setVAmount(0);
      setVMemo('');
      setVOrigDocId('');
      setVAccountId('');
      setVOpId(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `vch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
      if (closeSheet) {
        closeSheet();
      } else {
        ctx.go(isSup ? 'ORV-030' : 'ORV-022');
      }
      if (!res?.pendingApproval && !res?.queuedOffline && res?.doc) {
        openDocShare(res.doc, targetParty);
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'فشل ترحيل السند', 'err');
    } finally {
      setVSubmitting(false);
    }
  }

  function openNewItemForm(openSheet = true) {
    setItId('');
    setItName('');
    setItBarcode('');
    setItUnitId(ctx.units[0]?.id || '');
    setItUnit(ctx.units[0]?.name || 'حبة');
    setItPackName('');
    setItFactor(1);
    setItIsService(false);
    setItPrice('');
    setItCost('');
    setItOpeningQty('');
    setItOpeningWhId(ctx.settings.defaultWarehouseId || ctx.warehouses.find((w) => w.kind !== 'damaged')?.id || '');
    setItMin(ctx.settings.defaultMinStock ?? 5);
    setItExpiryDate('');
    setItTaxKind('standard');
    setItTaxRate(String(ctx.settings.taxRate ?? 15));
    setItCategoryId('');
    setItImageData('');
    setItemAdvancedOpen(false);
    if (openSheet) setAddItemOpen(true);
  }

  function openEditItemForm(it: ItemRow, openSheet = true) {
    setItId(it.id);
    setItName(it.name || '');
    setItBarcode(it.barcode || '');
    setItUnitId(it.unit_id || '');
    setItUnit(it.unit_name || 'حبة');
    setItPackName(it.pack_name || '');
    setItFactor(Number(it.unit_factor || 1));
    setItIsService(Boolean(it.is_service));
    setItPrice(String(it.price ?? ''));
    setItCost(String(it.cost ?? ''));
    setItOpeningQty('');
    setItOpeningWhId('');
    setItMin(Number(it.min_stock ?? 5));
    setItExpiryDate(it.expiry_date || '');
    const tk = it.tax_kind === 'zero' || it.tax_kind === 'exempt' ? it.tax_kind : 'standard';
    setItTaxKind(tk);
    setItTaxRate(String(it.tax_rate ?? (tk === 'standard' ? ctx.settings.taxRate ?? 15 : 0)));
    setItCategoryId(it.category_id || '');
    setItImageData(it.image_data || '');
    setItemAdvancedOpen(false);
    if (openSheet) setAddItemOpen(true);
  }

  async function saveNewItem(closeSheet?: () => void) {
    if (itSaving) return;
    if (!String(itName || '').trim()) {
      ctx.notify('اسم المنتج مطلوب.', 'warn');
      return;
    }
    const priceNum = Number(itPrice);
    if (String(itPrice).trim() === '' || !Number.isFinite(priceNum) || priceNum < 0) {
      ctx.notify('أدخل سعر بيع صحيحاً.', 'warn');
      return;
    }
    setItSaving(true);
    try {
      const payload: Record<string, unknown> = {
        id: itId || undefined,
        name: String(itName).trim(),
        barcode: String(itBarcode || '').trim(),
        categoryId: itCategoryId || '',
        unitId: itUnitId || '',
        unitName: String(itUnit || 'حبة').trim() || 'حبة',
        packName: String(itPackName || '').trim(),
        unitFactor: Number(itFactor || 1),
        isService: itIsService,
        price: priceNum,
        minStock: Number(itMin ?? 5),
        expiryDate: String(itExpiryDate || '').trim(),
        taxKind: itTaxKind,
        taxRate: itTaxKind === 'standard' ? Number(itTaxRate || 0) : 0,
        imageData: itImageData || '',
      };
      if (canSeeItemCost && String(itCost).trim() !== '') {
        payload.cost = Number(itCost);
      }
      if (!itId && !itIsService && String(itOpeningQty).trim() !== '' && Number(itOpeningQty) > 0) {
        payload.openingQty = Number(itOpeningQty);
        if (!isSoloSingleWarehouse && itOpeningWhId) {
          payload.warehouseId = itOpeningWhId;
        }
      }
      const res = await apiFetch<{ item: ItemRow; openingDocCode?: string | null }>('/api/inventory/items', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      openNewItemForm(false);
      await ctx.refreshAll();
      const opNote = res.openingDocCode ? ` (سند رصيد افتتاحي: ${res.openingDocCode})` : '';
      ctx.notify(`تم حفظ المنتج بنجاح${opNote}`, 'ok');
      if (closeSheet) {
        closeSheet();
      } else {
        ctx.go('ORV-042');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ المنتج', 'err');
    } finally {
      setItSaving(false);
    }
  }

  // ==================== INVENTORY METRICS ====================
  const lowStockCount = useMemo(() => ctx.items.filter((i) => !i.is_service && i.stockQty <= i.min_stock).length, [ctx.items]);
  const soonExpiryCutoff = useMemo(
    () => getLocalDateOffset((Number(ctx.settings.expiryAlertMonths || 1) || 1) * 30),
    [ctx.settings.expiryAlertMonths],
  );
  const trackExpiryEnabled = ctx.settings.trackExpiryDates !== false;
  const expiringCount = useMemo(
    () => (trackExpiryEnabled ? ctx.items.filter((i) => Boolean(i.expiry_date) && String(i.expiry_date) <= soonExpiryCutoff).length : 0),
    [ctx.items, soonExpiryCutoff, trackExpiryEnabled],
  );

  function renderCustomerFormFields(isSup: boolean) {
    const isEditing = Boolean(editingPartyId);
    return (
      <div className="space-y-3">
        <div>
          <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">
            {isSup ? 'اسم المورد أو المؤسسة' : 'اسم العميل'}
          </label>
          <input className={inputCls} value={pName} onChange={(e) => setPName(e.target.value)} placeholder="الاسم الكامل" />
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">
              الجوال {ctx.settings.requirePartyPhone ? <span className="text-[var(--expense)]">(إلزامي)</span> : ''}
            </label>
            <input className={`${inputCls} tabular-nums`} value={pPhone} onChange={(e) => setPPhone(e.target.value)} placeholder="05xxxxxxxx" />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">اسم المحل / المنشأة</label>
            <input className={inputCls} value={pShop} onChange={(e) => setPShop(e.target.value)} placeholder="اختياري" />
          </div>
        </div>

        {!isSup && (
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">الحد الائتماني</label>
              <input
                type="number"
                min="0"
                step="1"
                className={`${inputCls} tabular-nums`}
                value={pCredit}
                onChange={(e) => setPCredit(Number(e.target.value))}
                placeholder="0 = بدون حد"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">المجموعة</label>
              <input className={inputCls} value={pGroup} onChange={(e) => setPGroup(e.target.value)} placeholder="عام" />
            </div>
          </div>
        )}

        <div>
          <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">رصيد سابق</label>
          <input
            type="number"
            disabled={isEditing}
            className={`${inputCls} tabular-nums disabled:opacity-60`}
            value={pOpening}
            onChange={(e) => setPOpening(Number(e.target.value))}
          />
        </div>

        <button
          type="button"
          onClick={() => setPartyAdvancedOpen((v) => !v)}
          className="w-full min-h-[44px] px-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-between text-[12.5px] font-bold text-[var(--text-muted)] cursor-pointer"
        >
          <span>خيارات إضافية</span>
          <ChevronDown className={`w-4 h-4 transition-transform ${partyAdvancedOpen ? 'rotate-180' : ''}`} />
        </button>

        {partyAdvancedOpen && (
          <div className="space-y-2.5 pt-1">
            <div>
              <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">المدينة والعنوان</label>
              <input className={inputCls} value={pCity} onChange={(e) => setPCity(e.target.value)} placeholder="اختياري" />
            </div>
            {!isSup ? (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">خط العرض</label>
                    <input className={`${inputCls} tabular-nums`} value={pLat} onChange={(e) => setPLat(e.target.value)} placeholder="24.7136" />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">خط الطول</label>
                    <input className={`${inputCls} tabular-nums`} value={pLng} onChange={(e) => setPLng(e.target.value)} placeholder="46.6753" />
                  </div>
                </div>
                {ctx.user.roleKey !== 'sales' && ctx.custodyList.length > 0 && (
                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">المندوب المسؤول</label>
                    <select className={inputCls} value={pRepId} onChange={(e) => setPRepId(e.target.value)}>
                      <option value="">عام (متاح للجميع)</option>
                      {ctx.custodyList.map((c) => (
                        <option key={c.repId} value={c.repId}>
                          {c.employee.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </>
            ) : (
              <div>
                <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">نوع الجهة</label>
                <select className={inputCls} value={pEntityKind} onChange={(e) => setPEntityKind(e.target.value as 'external' | 'owner_entity')}>
                  <option value="external">مورد خارجي</option>
                  <option value="owner_entity">جهة مالك / مصنع تابع</option>
                </select>
              </div>
            )}
            {isEditing && (
              <div className="pt-1 flex items-center justify-between gap-2 text-[13px] font-bold text-[var(--tx)]">
                <span>{isSup ? 'حالة المورد (نشط)' : 'حالة العميل (نشط)'}</span>
                <ToggleSwitch checked={pActive} onChange={setPActive} ariaLabel={isSup ? 'حالة المورد' : 'حالة العميل'} />
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  function renderVoucherFields(isSup: boolean) {
    const list = ctx.parties.filter((p) => p.type === (isSup ? 'supplier' : 'customer'));
    const validVPartyId = list.some((p) => p.id === vPartyId) ? vPartyId : '';
    const selectedParty = list.find((p) => p.id === validVPartyId);
    const openBills = validVPartyId
      ? ctx.docs
          .filter(
            (d) =>
              d.status === 'posted' &&
              d.party_id === validVPartyId &&
              Number(d.remaining || 0) > 0.01 &&
              (isSup ? d.kind === 'purchase' : d.kind === 'sale' || d.kind === 'pos'),
          )
          .sort((a, b) => ((a.due_date || a.date) < (b.due_date || b.date) ? -1 : 1))
      : [];
    const bal = Number(selectedParty?.balance || 0);
    const isNegBal = bal < -0.005;
    const cashBankAccounts = (ctx.accounting?.accounts || []).filter(
      (a) => a.code !== '1005' && (['1000', '1010', '1020'].includes(a.code) || a.code.startsWith('10')),
    );
    return (
      <div className="space-y-3">
        <div>
          <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">{isSup ? 'المورد' : 'العميل'}</label>
          <select
            className={inputCls}
            value={validVPartyId}
            onChange={(e) => {
              setVPartyId(e.target.value);
              setVOrigDocId('');
            }}
          >
            <option value="">اختر {isSup ? 'المورد' : 'العميل'}...</option>
            {list.map((p) => {
              const pBal = Number(p.balance || 0);
              const balText =
                pBal < -0.005
                  ? `${isSup ? 'لنا عنده' : 'له رصيد'}: ${formatMoney(Math.abs(pBal), curr, ctx.lang)}`
                  : `${isSup ? 'باقي له' : 'باقي'}: ${formatMoney(pBal, curr, ctx.lang)}`;
              return (
                <option key={p.id} value={p.id}>
                  {p.shop_name || p.name}{Number(p.active ?? 1) === 0 ? ' (معطل)' : ''} ({balText})
                </option>
              );
            })}
          </select>
        </div>

        {selectedParty && (
          <div className="rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] p-3 space-y-2.5">
            <div className="flex items-center justify-between text-[12.5px]">
              <span className="text-[var(--text-muted)] font-semibold">
                {isNegBal ? (isSup ? 'لنا عنده' : 'له رصيد') : isSup ? 'باقي له' : 'الباقي'}
              </span>
              <strong className={`tabular-nums text-[14px] ${isNegBal ? 'text-[var(--income)]' : 'text-[var(--brand)]'}`}>
                {formatMoney(Math.abs(bal), curr, ctx.lang)}
              </strong>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setVOrigDocId('')}
                className={`min-h-[40px] rounded-[var(--r-sm)] text-[12px] font-bold cursor-pointer whitespace-nowrap ${
                  !vOrigDocId ? 'orvex-pri-grad text-[var(--onpri)]' : 'bg-[var(--surface)] text-[var(--text-muted)] border border-[var(--border)]'
                }`}
              >
                على الحساب العام
              </button>
              <button
                type="button"
                disabled={openBills.length === 0}
                onClick={() => {
                  const first = openBills[0];
                  if (first) {
                    setVOrigDocId(first.id);
                    setVAmount(Number(first.remaining || 0));
                    if (!vMemo) setVMemo(isSup ? `سند دفع فاتورة شراء ${first.code}` : `سند قبض فاتورة ${first.code}`);
                  }
                }}
                className={`min-h-[40px] rounded-[var(--r-sm)] text-[12px] font-bold cursor-pointer whitespace-nowrap disabled:opacity-45 ${
                  vOrigDocId ? 'orvex-pri-grad text-[var(--onpri)]' : 'bg-[var(--surface)] text-[var(--text-muted)] border border-[var(--border)]'
                }`}
              >
                تخصيص لفاتورة ({openBills.length})
              </button>
            </div>

            {vOrigDocId && openBills.length > 0 && (
              <select
                className={inputCls}
                value={vOrigDocId}
                onChange={(e) => {
                  const id = e.target.value;
                  setVOrigDocId(id);
                  const found = openBills.find((b) => b.id === id);
                  if (found) {
                    setVAmount(Number(found.remaining || 0));
                    setVMemo(isSup ? `سند دفع فاتورة شراء ${found.code}` : `سند قبض فاتورة ${found.code}`);
                  }
                }}
              >
                {openBills.map((inv) => {
                  const isOver = Boolean(inv.due_date ? inv.due_date < todayStr : inv.date < overdueCutoff);
                  return (
                    <option key={inv.id} value={inv.id}>
                      {inv.code} · المتبقي {formatMoney(inv.remaining, curr, ctx.lang)} {isOver ? '(متأخرة)' : inv.due_date ? `(استحقاق ${inv.due_date})` : ''}
                    </option>
                  );
                })}
              </select>
            )}

            {ctx.can('ORV-029', 'edit') && openBills.length > 0 && (
              <button
                type="button"
                disabled={Boolean(allocBusyId)}
                onClick={async () => {
                  if (allocBusyId) return;
                  setAllocBusyId(selectedParty.id);
                  try {
                    const res = await apiFetch<{ allocatedCount: number }>(`/api/parties/${selectedParty.id}/auto-allocate`, { method: 'POST' });
                    await ctx.refreshAll();
                    ctx.notify(`تم تخصيص ${res.allocatedCount} فاتورة تلقائياً`, 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر التخصيص', 'err');
                  } finally {
                    setAllocBusyId(null);
                  }
                }}
                className="w-full min-h-[38px] rounded-[var(--r-sm)] bg-[var(--surface)] border border-[var(--border)] text-[12px] font-bold text-[var(--text)] cursor-pointer hover:border-[var(--pri)]/50 disabled:opacity-50"
              >
                {allocBusyId === selectedParty.id ? 'جاري التوزيع...' : 'توزيع تلقائي على الفواتير الأقدم'}
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">المبلغ</label>
            <input type="number" min="0" step="0.01" className={`${inputCls} tabular-nums`} value={vAmount || ''} placeholder="0.00" onChange={(e) => setVAmount(Number(e.target.value))} />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">طريقة الدفع</label>
            <select className={inputCls} value={vMethod} onChange={(e) => setVMethod(e.target.value as 'cash' | 'bank')}>
              <option value="cash">نقدي</option>
              <option value="bank">تحويل بنكي</option>
            </select>
          </div>
        </div>
        {isSup && cashBankAccounts.length > 0 && (
          <div>
            <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">الحساب الصادر</label>
            <select className={inputCls} value={vAccountId} onChange={(e) => setVAccountId(e.target.value)}>
              <option value="">تلقائي حسب طريقة الدفع</option>
              {cashBankAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name_ar} ({formatMoney(acc.balance, curr, ctx.lang)})
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="block text-[12px] font-semibold text-[var(--text-muted)] mb-1">البيان</label>
          <input className={inputCls} value={vMemo} onChange={(e) => setVMemo(e.target.value)} placeholder={isSup ? 'دفعة للمورد أو رقم الحوالة' : 'دفعة من الحساب'} />
        </div>
      </div>
    );
  }

  function renderItemFormFields() {
    const isEditingItem = Boolean(itId);
    const editingRow = isEditingItem ? ctx.items.find((x) => x.id === itId) : undefined;
    const handleImagePick = async (file: File | null) => {
      if (!file) return;
      try {
        const compressed = await compressProductImageFile(file);
        setItImageData(compressed);
      } catch (err) {
        ctx.notify(err instanceof Error ? err.message : 'تعذر تحميل الصورة', 'err');
      }
    };

    return (
      <div className="space-y-3">
        {/* الحقول الأساسية فقط */}
        <div>
          <label className="block text-[13px] font-bold text-[var(--text-muted)] mb-1">اسم المنتج *</label>
          <input className={inputCls} value={itName} onChange={(e) => setItName(e.target.value)} placeholder="مثال: مياه معدنية 330 مل" />
        </div>

        <div>
          <label className="block text-[13px] font-bold text-[var(--text-muted)] mb-1">الباركود</label>
          <div className="flex gap-2">
            <input className={`${inputCls} tabular-nums flex-1`} value={itBarcode} onChange={(e) => setItBarcode(e.target.value)} placeholder="628..." />
            <button
              type="button"
              onClick={() => setScanMode('item_form')}
              title="مسح باركود بالكاميرا"
              className={`${btnSecondary} shrink-0 px-3`}
            >
              <ScanBarcode className="w-4 h-4 text-[var(--brand)]" />
            </button>
            <button
              type="button"
              onClick={() => setItBarcode(`628${Date.now().toString().slice(-9)}`)}
              title="توليد باركود تلقائي"
              className={`${btnSecondary} shrink-0`}
            >
              <Barcode className="w-4 h-4" />
              <span>توليد</span>
            </button>
          </div>
        </div>

        <div className={`grid ${canSeeItemCost ? 'grid-cols-2' : 'grid-cols-1'} gap-2.5`}>
          <div>
            <label className="block text-[13px] font-bold text-[var(--text-muted)] mb-1">سعر البيع *</label>
            <input
              type="number"
              min="0"
              step="0.01"
              className={`${inputCls} tabular-nums`}
              value={itPrice}
              onChange={(e) => setItPrice(e.target.value)}
              placeholder="0.00"
            />
          </div>
          {canSeeItemCost && (
            <div>
              <label className="block text-[13px] font-bold text-[var(--text-muted)] mb-1">التكلفة</label>
              <input
                type="number"
                min="0"
                step="0.01"
                className={`${inputCls} tabular-nums`}
                value={itCost}
                onChange={(e) => setItCost(e.target.value)}
                placeholder="0.00"
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {!isEditingItem && !itIsService ? (
            <div>
              <label className="block text-[13px] font-bold text-[var(--text-muted)] mb-1">الكمية</label>
              <input
                type="number"
                min="0"
                step="0.01"
                className={`${inputCls} tabular-nums`}
                value={itOpeningQty}
                onChange={(e) => setItOpeningQty(e.target.value)}
                placeholder="0"
              />
            </div>
          ) : (
            <div>
              <label className="block text-[13px] font-bold text-[var(--text-muted)] mb-1">الرصيد الحالي</label>
              <div className={`${inputCls} bg-[var(--surface-2)]/70 text-[var(--text-muted)] flex items-center justify-between tabular-nums`}>
                <span>{itIsService ? 'صنف خدمي' : formatNum(editingRow?.stockQty ?? 0)}</span>
                <span className="text-[11px] font-semibold">عبر الجرد/الفواتير</span>
              </div>
            </div>
          )}

          <div>
            <label className="block text-[13px] font-bold text-[var(--text-muted)] mb-1">الوحدة</label>
            {ctx.units.length > 0 ? (
              <select
                className={inputCls}
                value={itUnitId || ''}
                onChange={(e) => {
                  const selected = ctx.units.find((u) => u.id === e.target.value);
                  setItUnitId(e.target.value);
                  if (selected) setItUnit(selected.name);
                }}
              >
                <option value="">{itUnit || 'حبة'}</option>
                {ctx.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            ) : (
              <input className={inputCls} value={itUnit} onChange={(e) => setItUnit(e.target.value)} placeholder="حبة" />
            )}
          </div>
        </div>

        {!isEditingItem && !itIsService && !isSoloSingleWarehouse && ctx.warehouses.length > 1 && Number(itOpeningQty || 0) > 0 && (
          <div>
            <label className="block text-[13px] font-bold text-[var(--text-muted)] mb-1">مستودع الرصيد الافتتاحي</label>
            <select className={inputCls} value={itOpeningWhId} onChange={(e) => setItOpeningWhId(e.target.value)}>
              {ctx.warehouses
                .filter((w) => w.kind !== 'damaged')
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
            </select>
          </div>
        )}

        {/* تفاصيل أكثر */}
        <button
          type="button"
          onClick={() => setItemAdvancedOpen((v) => !v)}
          className="w-full min-h-[46px] px-3.5 rounded-[13px] bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-between text-[14px] font-extrabold text-[var(--text)] cursor-pointer"
        >
          <span>تفاصيل أكثر (حد الطلب، الانتهاء، الضريبة، التصنيف، العبوة، الصورة)</span>
          <ChevronDown className={`w-4 h-4 transition-transform ${itemAdvancedOpen ? 'rotate-180' : ''}`} />
        </button>

        {itemAdvancedOpen && (
          <div className={`${cardCls} p-3.5 space-y-3`}>
            <div className={`grid ${trackExpiryEnabled ? 'grid-cols-2' : 'grid-cols-1'} gap-2.5`}>
              <div>
                <label className="block text-[12.5px] font-bold text-[var(--text-muted)] mb-1">حد الطلب (التنبيه)</label>
                <input type="number" min="0" className={`${inputCls} tabular-nums`} value={itMin} onChange={(e) => setItMin(Number(e.target.value))} />
              </div>
              {trackExpiryEnabled && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[12.5px] font-bold text-[var(--text-muted)]">تاريخ الانتهاء</label>
                    {itExpiryDate && (
                      <button
                        type="button"
                        onClick={() => setItExpiryDate('')}
                        className="text-[11.5px] font-bold text-[var(--expense)] cursor-pointer"
                      >
                        مسح
                      </button>
                    )}
                  </div>
                  <input
                    type="date"
                    className={`${inputCls} tabular-nums`}
                    value={itExpiryDate}
                    onChange={(e) => setItExpiryDate(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[12.5px] font-bold text-[var(--text-muted)] mb-1">الضريبة</label>
                <select
                  className={inputCls}
                  value={itTaxKind}
                  onChange={(e) => {
                    const next = e.target.value as 'standard' | 'zero' | 'exempt';
                    setItTaxKind(next);
                    if (next !== 'standard') setItTaxRate('0');
                    else if (Number(itTaxRate || 0) === 0) setItTaxRate(String(ctx.settings.taxRate ?? 15));
                  }}
                >
                  <option value="standard">خاضع للضريبة</option>
                  <option value="zero">صفري (0%)</option>
                  <option value="exempt">معفى</option>
                </select>
              </div>
              {itTaxKind === 'standard' ? (
                <div>
                  <label className="block text-[12.5px] font-bold text-[var(--text-muted)] mb-1">نسبة الضريبة %</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    className={`${inputCls} tabular-nums`}
                    value={itTaxRate}
                    onChange={(e) => setItTaxRate(e.target.value)}
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[12.5px] font-bold text-[var(--text-muted)] mb-1">التصنيف</label>
                  <select className={inputCls} value={itCategoryId} onChange={(e) => setItCategoryId(e.target.value)}>
                    <option value="">بدون تصنيف</option>
                    {ctx.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {itTaxKind === 'standard' && (
              <div>
                <label className="block text-[12.5px] font-bold text-[var(--text-muted)] mb-1">التصنيف</label>
                <select className={inputCls} value={itCategoryId} onChange={(e) => setItCategoryId(e.target.value)}>
                  <option value="">بدون تصنيف</option>
                  {ctx.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[12.5px] font-bold text-[var(--text-muted)] mb-1">العبوة الأعلى (اختياري)</label>
                <input
                  className={inputCls}
                  value={itPackName}
                  onChange={(e) => setItPackName(e.target.value)}
                  placeholder="مثال: كرتون / شدة"
                />
              </div>
              <div>
                <label className="block text-[12.5px] font-bold text-[var(--text-muted)] mb-1">كمية الوحدة بالعبوة</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  className={`${inputCls} tabular-nums`}
                  value={itFactor}
                  onChange={(e) => setItFactor(Number(e.target.value) || 1)}
                />
              </div>
            </div>

            {/* صورة المنتج */}
            <div className="space-y-2">
              <label className="block text-[12.5px] font-bold text-[var(--text-muted)]">صورة المنتج (اختياري)</label>
              {itImageData && (
                <div className="flex items-center gap-3 p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)]">
                  <img src={itImageData} alt="صورة المنتج" className="w-16 h-16 rounded-xl object-cover border border-[var(--border)] shrink-0" />
                  <button
                    type="button"
                    onClick={() => setItImageData('')}
                    className={`${btnSecondary} text-[var(--expense)]`}
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>إلغاء الصورة</span>
                  </button>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <label className={`${btnSecondary} cursor-pointer`}>
                  <Camera className="w-4 h-4 text-[var(--brand)]" />
                  <span>من الكاميرا</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => handleImagePick(e.target.files?.[0] || null)}
                  />
                </label>
                <label className={`${btnSecondary} cursor-pointer`}>
                  <ImagePlus className="w-4 h-4 text-[var(--income)]" />
                  <span>من الاستوديو</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleImagePick(e.target.files?.[0] || null)}
                  />
                </label>
              </div>
            </div>

            <div className="pt-1 flex items-center justify-between gap-2 text-[13.5px] font-bold text-[var(--tx)]">
              <span>صنف خدمي (بدون كمية مخزنية)</span>
              <ToggleSwitch checked={itIsService} onChange={setItIsService} ariaLabel="صنف خدمي (بدون كمية مخزنية)" />
            </div>
          </div>
        )}
      </div>
    );
  }

  const sharedSheets = (
    <>
      <BarcodeScannerSheet
        open={Boolean(scanMode)}
        muteSound={ctx.settings.muteSounds}
        onDetected={handleBarcodeDetected}
        onClose={() => setScanMode(null)}
      />
      <WhatsAppShareSheet
        open={waSheet.open}
        title={waSheet.title}
        defaultPhone={waSheet.phone}
        defaultMessage={waSheet.message}
        countryCode={ctx.settings.country || 'SA'}
        onNotify={ctx.notify}
        onClose={() => setWaSheet((prev) => ({ ...prev, open: false }))}
      />
      <BulkPriceSheet
        open={bulkPriceOpen}
        onClose={() => setBulkPriceOpen(false)}
        ctx={ctx}
        canSeeCost={canSeeItemCost}
      />
      <ExcelImportSheet
        open={excelImportOpen}
        onClose={() => setExcelImportOpen(false)}
        ctx={ctx}
        isSoloSingleWarehouse={isSoloSingleWarehouse}
      />
      <BottomSheet
        open={addItemOpen}
        title={itId ? 'تعديل المنتج' : 'إضافة منتج جديد'}
        subtitle={itId ? 'تعديل بيانات المنتج والأسعار' : 'أدخل البيانات الأساسية أولاً، والباقي تحت تفاصيل أكثر'}
        onClose={() => setAddItemOpen(false)}
        wide
        footer={
          <button
            type="button"
            disabled={itSaving}
            onClick={() => saveNewItem(() => setAddItemOpen(false))}
            className={`${btnPrimary} w-full min-h-[50px] text-[15px] font-extrabold`}
          >
            <CheckCircle2 className="w-5 h-5" />
            <span>{itSaving ? 'جاري الحفظ...' : itId ? 'حفظ التعديلات' : 'حفظ المنتج'}</span>
          </button>
        }
      >
        {renderItemFormFields()}
      </BottomSheet>
      <BottomSheet
        open={invMoreOpen}
        title="أدوات المخزون"
        subtitle={`${ctx.items.length} منتج`}
        onClose={() => setInvMoreOpen(false)}
      >
        <div className="space-y-2">
          {ctx.can('ORV-043', 'edit') && (
            <button
              type="button"
              onClick={() => {
                setInvMoreOpen(false);
                setBulkPriceOpen(true);
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <Tag className="w-4 h-4 text-[var(--brand)]" />
              <span>تعديل الأسعار الجماعي</span>
            </button>
          )}
          {ctx.can('ORV-043', 'add') && (
            <button
              type="button"
              onClick={() => {
                setInvMoreOpen(false);
                setExcelImportOpen(true);
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <FileSpreadsheet className="w-4 h-4 text-[var(--income)]" />
              <span>استيراد منتجات من Excel</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setInvMoreOpen(false);
              const exportTotal = ctx.items.reduce((s, i) => s + Number(i.stockValue || 0), 0);
              exportReportTablePDF({
                filename: 'orvex-inventory',
                title: 'تقرير المخزون والمنتجات',
                companyName: ctx.settings.commercialName || ctx.settings.name,
                taxNo: ctx.settings.taxNo,
                headers: canSeeItemCost
                  ? ['المنتج', 'الباركود', 'المتاح', 'التكلفة', 'القيمة']
                  : ['المنتج', 'الباركود', 'المتاح', 'سعر البيع'],
                rows: ctx.items.map((i) =>
                  canSeeItemCost
                    ? [
                        i.name,
                        i.barcode || '—',
                        i.is_service ? 'خدمة' : formatNum(i.stockQty),
                        formatNum(i.cost),
                        formatMoney(i.stockValue, curr, ctx.lang),
                      ]
                    : [
                        i.name,
                        i.barcode || '—',
                        i.is_service ? 'خدمة' : formatNum(i.stockQty),
                        formatMoney(i.price, curr, ctx.lang),
                      ],
                ),
                summaryPairs: canSeeItemCost
                  ? [{ label: 'إجمالي التقييم', value: formatMoney(exportTotal, curr, ctx.lang) }]
                  : [{ label: 'عدد المنتجات', value: String(ctx.items.length) }],
                lang: ctx.lang,
              }).catch((e) => ctx.notify(e instanceof Error ? e.message : 'تعذر التصدير', 'err'));
            }}
            className={`${btnSecondary} w-full justify-start`}
          >
            <FileText className="w-4 h-4 text-[var(--expense)]" />
            <span>تصدير تقرير PDF</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInvMoreOpen(false);
              exportRowsXLSX(
                'orvex-inventory',
                'المخزون_والمنتجات',
                canSeeItemCost
                  ? ['الاسم', 'الباركود', 'المتاح', 'التالف المعزول', 'التكلفة', 'القيمة']
                  : ['الاسم', 'الباركود', 'المتاح', 'سعر البيع', 'التالف المعزول'],
                ctx.items.map((i) =>
                  canSeeItemCost
                    ? [i.name, i.barcode, i.stockQty, i.damagedQty, i.cost, i.stockValue]
                    : [i.name, i.barcode, i.stockQty, i.price, i.damagedQty],
                ),
                [ctx.settings.commercialName || ctx.settings.name, `قائمة المخزون (${ctx.items.length} منتج)`],
              );
            }}
            className={`${btnSecondary} w-full justify-start`}
          >
            <FileSpreadsheet className="w-4 h-4 text-[var(--income)]" />
            <span>تصدير جدول Excel</span>
          </button>
          {ctx.can('ORV-047', 'view') && (
            <button
              type="button"
              onClick={() => {
                setInvMoreOpen(false);
                ctx.go('ORV-047');
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <Barcode className="w-4 h-4 text-[var(--brand)]" />
              <span>طباعة الباركود والملصقات</span>
            </button>
          )}
          {ctx.can('ORV-045', 'view') && (
            <button
              type="button"
              onClick={() => {
                setInvMoreOpen(false);
                ctx.go('ORV-045');
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <FolderTree className="w-4 h-4 text-[var(--brand)]" />
              <span>التصنيفات والوحدات</span>
            </button>
          )}
          {ctx.can('ORV-044', 'view') && (
            <button
              type="button"
              onClick={() => {
                setInvMoreOpen(false);
                ctx.go('ORV-044');
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <History className="w-4 h-4 text-[var(--brand)]" />
              <span>حركة المنتج</span>
            </button>
          )}
          {ctx.can('ORV-050', 'view') && (
            <button
              type="button"
              onClick={() => {
                setInvMoreOpen(false);
                ctx.go('ORV-050');
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <ShieldAlert className="w-4 h-4 text-[var(--expense)]" />
              <span>المحجوز والتالف والمنتهي</span>
            </button>
          )}
          {ctx.can('ORV-051', 'view') && (
            <button
              type="button"
              onClick={() => {
                setInvMoreOpen(false);
                ctx.go('ORV-051');
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <TrendingUp className="w-4 h-4 text-[var(--income)]" />
              <span>تقييم المخزون</span>
            </button>
          )}
          {!isSoloSingleWarehouse && ctx.can('ORV-046', 'view') && (
            <button
              type="button"
              onClick={() => {
                setInvMoreOpen(false);
                ctx.go('ORV-046');
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <Warehouse className="w-4 h-4 text-[var(--brand)]" />
              <span>المخازن والمستودعات</span>
            </button>
          )}
          {!isSoloSingleWarehouse && ctx.can('ORV-048', 'view') && (
            <button
              type="button"
              onClick={() => {
                setInvMoreOpen(false);
                ctx.go('ORV-048');
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <ArrowLeftRight className="w-4 h-4 text-[var(--brand)]" />
              <span>صرف وتحويل المخزون</span>
            </button>
          )}
        </div>
      </BottomSheet>
    </>
  );

  // ==================== CUSTOMERS HUB (ALL PERMITTED LISTS, NO MORE BUTTON) ====================
  {
    const customersCfg = getCustomersHubConfig(ctx.can);
    const isCustomersHub = sc === customersCfg.hubEntryScreen && ctx.screenParam?.customersHub === '1' && customersCfg.hasHub;
    if (isCustomersHub) {
      const round2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
      const customerParties = ctx.parties.filter((p) => p.type === 'customer');
      const totalCustBalance = round2(customerParties.reduce((s, p) => s + Number(p.balance || 0), 0));
      const totalIsNeg = totalCustBalance < -0.005;
      const debtorCustomers = customerParties.filter((p) => Number(p.balance || 0) > 0.005);
      const totalDebtorsSum = round2(debtorCustomers.reduce((s, p) => s + Number(p.balance || 0), 0));
      const saleInvoices = ctx.docs.filter((d) => (d.kind === 'sale' || d.kind === 'pos') && d.status !== 'void');
      const saleInvoicesTotal = round2(saleInvoices.reduce((s, d) => s + Number(d.total || 0), 0));
      const quotesList = ctx.docs.filter((d) => d.kind === 'quote' && d.status !== 'void');
      const quotesTotal = round2(quotesList.reduce((s, d) => s + Number(d.total || 0), 0));
      const DirChevron = ctx.lang === 'ar' ? ChevronLeft : ChevronRight;

      const getCustHubMeta = (code: string) => {
        switch (code) {
          case 'ORV-022':
            return {
              title: 'العملاء',
              subtitle: `${customerParties.length} عميل · ${totalIsNeg ? 'لهم رصيد' : 'الباقي'} ${formatMoney(Math.abs(totalCustBalance), curr, ctx.lang)}`,
              icon: Users,
              toneCls: 'bg-[var(--primary-soft)] border-[var(--pri)]/25 text-[var(--pri)]',
            };
          case 'ORV-027':
            return {
              title: 'ديون العملاء',
              subtitle: `${debtorCustomers.length} عميل · ${formatMoney(totalDebtorsSum, curr, ctx.lang)}`,
              icon: Clock,
              toneCls: 'bg-[var(--warning-soft)] border-[var(--wa)]/30 text-[var(--wa)]',
            };
          case 'ORV-012':
            return {
              title: 'فواتير البيع',
              subtitle: `${saleInvoices.length} فاتورة · ${formatMoney(saleInvoicesTotal, curr, ctx.lang)}`,
              icon: Receipt,
              toneCls: 'bg-[var(--income-soft)] border-[var(--income)]/25 text-[var(--income)]',
            };
          case 'ORV-019':
            return {
              title: 'عروض الأسعار',
              subtitle: `${quotesList.length} عرض · ${formatMoney(quotesTotal, curr, ctx.lang)}`,
              icon: FileText,
              toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--brand)]',
            };
          case 'ORV-106':
            return {
              title: 'خط السير',
              subtitle: 'خطة السير والزيارات الميدانية',
              icon: MapPin,
              toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--brand)]',
            };
          case 'ORV-028':
            return {
              title: 'المجموعات وحدود الائتمان',
              subtitle: 'تصنيف العملاء وسقف البيع الآجل',
              icon: SlidersHorizontal,
              toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
            };
          case 'ORV-029':
          default:
            return {
              title: 'تخصيص الدفعات',
              subtitle: 'إعادة توزيع الدفعات بين الفواتير',
              icon: ArrowLeftRight,
              toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
            };
        }
      };

      return (
        <div className="flex flex-col gap-3 pt-1" data-testid="customers-hub-view">
          {customersCfg.allCodes.map((code) => {
            const meta = getCustHubMeta(code);
            const RowIcon = meta.icon;
            return (
              <button
                key={code}
                type="button"
                data-testid={`customers-hub-${code}`}
                onClick={() => ctx.go(code)}
                className={`${cardCls} w-full px-4 py-5 flex items-center justify-between gap-3.5 text-start cursor-pointer select-none active:scale-[0.99] active:border-[var(--pri)] hover:border-[var(--pri)]/45 transition-all`}
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <span className={`w-12 h-12 rounded-2xl border inline-flex items-center justify-center shrink-0 ${meta.toneCls}`}>
                    <RowIcon className="w-6 h-6" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[16.5px] font-extrabold text-[var(--tx)] leading-snug truncate">
                      {meta.title}
                    </div>
                    {meta.subtitle && (
                      <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                        {meta.subtitle}
                      </div>
                    )}
                  </div>
                </div>
                <DirChevron className="w-5 h-5 text-[var(--mu)] shrink-0" />
              </button>
            );
          })}
        </div>
      );
    }
  }

  // ==================== ORV-022 / ORV-030 CUSTOMERS & SUPPLIERS LIST ====================
  if (sc === 'ORV-022' || sc === 'ORV-030') {
    const isSup = sc === 'ORV-030';
    const rawParties = ctx.parties.filter((p) => p.type === (isSup ? 'supplier' : 'customer'));
    const round2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

    const getPartyLedgerTotals = (p: PartyRow) => {
      const pDocs = ctx.docs.filter((d) => d.party_id === p.id && d.status === 'posted');
      const invoices = pDocs
        .filter((d) => (isSup ? d.kind === 'purchase' : d.kind === 'sale' || d.kind === 'pos'))
        .reduce((s, d) => s + Number(d.total || 0), 0);
      const returns = pDocs
        .filter((d) => (isSup ? d.kind === 'purchase_return' : d.kind === 'sale_return'))
        .reduce((s, d) => s + Number(d.total || 0), 0);
      const opening = round2(Number(p.opening || 0));
      const remaining = round2(Number(p.balance || 0));
      // الواصل = الرصيد السابق + الفواتير − المرتجعات − الباقي (يشمل المدفوع نقداً وقت الفاتورة والسندات اللاحقة دون تكرار)
      const paid = round2(opening + invoices - returns - remaining);
      return {
        opening,
        invoices: round2(invoices),
        returns: round2(returns),
        paid,
        remaining,
      };
    };

    const list = rawParties.filter((p) => {
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        (p.shop_name || '').toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        (p.city || '').toLowerCase().includes(q) ||
        String(p.code || '').toLowerCase().includes(q)
      );
    });

    const totalRemaining = round2(rawParties.reduce((s, p) => s + Number(p.balance || 0), 0));
    const totalIsNegative = totalRemaining < -0.005;
    const cashSalesDocs = !isSup
      ? ctx.docs.filter((d) => !d.party_id && (d.kind === 'sale' || d.kind === 'pos') && d.status === 'posted')
      : [];
    const cashSalesTotal = round2(cashSalesDocs.reduce((s, d) => s + Number(d.total || 0), 0));
    const showCashCard = !isSup && (!search.trim() || 'مبيعات بدون عميل'.includes(search.trim()) || 'بدون عميل'.includes(search.trim()) || 'نقدي'.includes(search.trim()));
    const cashPurDocs = isSup
      ? ctx.docs.filter((d) => !d.party_id && d.kind === 'purchase' && d.status === 'posted')
      : [];
    const cashPurTotal = round2(cashPurDocs.reduce((s, d) => s + Number(d.total || 0), 0));
    const showCashSupCard = isSup && (!search.trim() || 'مورد نقدي'.includes(search.trim()) || 'نقدي'.includes(search.trim()));
    const canAddParty = ctx.can(isSup ? 'ORV-031' : 'ORV-023', 'add');
    const canEditParty = ctx.can(isSup ? 'ORV-031' : 'ORV-023', 'edit');
    const canVoucher = ctx.can(isSup ? 'ORV-034' : 'ORV-026', 'add');

    const customerSheets = (
      <>
        {/* BottomSheet: Add / Edit Customer (ORV-023) */}
        <BottomSheet
          open={addCustomerOpen}
          title={editingPartyId ? 'بيانات العميل' : 'إضافة عميل جديد'}
          onClose={() => {
            setAddCustomerOpen(false);
            setEditingPartyId(null);
          }}
          wide
          footer={
            <>
              <button
                type="button"
                onClick={() => {
                  setAddCustomerOpen(false);
                  setEditingPartyId(null);
                }}
                className={btnSecondary}
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={partySaving}
                onClick={() => saveParty(false, () => setAddCustomerOpen(false))}
                className={`${btnPrimary} disabled:opacity-50`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{partySaving ? 'جاري الحفظ...' : 'حفظ العميل'}</span>
              </button>
            </>
          }
        >
          {renderCustomerFormFields(false)}
        </BottomSheet>

        {/* BottomSheet: سند قبض (ORV-026) */}
        <BottomSheet
          open={quickReceiptOpen}
          title="سند قبض"
          onClose={() => setQuickReceiptOpen(false)}
          footer={
            <>
              <button type="button" onClick={() => setQuickReceiptOpen(false)} className={btnSecondary}>
                إلغاء
              </button>
              <button
                type="button"
                disabled={vSubmitting}
                onClick={() => saveVoucher(false, () => setQuickReceiptOpen(false))}
                className={`${btnEmerald} disabled:opacity-50`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{vSubmitting ? 'جاري الحفظ...' : 'اعتماد سند القبض'}</span>
              </button>
            </>
          }
        >
          {renderVoucherFields(false)}
        </BottomSheet>

        {/* BottomSheet: Customer Statement Preview (ORV-025) */}
        <BottomSheet
          open={partyStatementOpen}
          title={effectiveParty ? `كشف حساب: ${effectiveParty.shop_name || effectiveParty.name}` : 'كشف حساب'}
          subtitle={effectiveParty ? `${effectiveParty.phone || ''}` : ''}
          onClose={() => setPartyStatementOpen(false)}
          wide
          footer={
            <>
              {effectiveParty && (
                <button
                  type="button"
                  onClick={() => openPartyStatementWhatsApp(effectiveParty)}
                  className={btnEmerald}
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>واتساب</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setPartyStatementOpen(false);
                  if (effectiveParty) ctx.go('ORV-025', { partyId: effectiveParty.id });
                }}
                className={btnPrimary}
              >
                كشف كامل وطباعة
              </button>
            </>
          }
        >
          <div className="space-y-3">
            {effectiveParty && (() => {
              const stBal = Number(statementData?.balance ?? effectiveParty.balance);
              const stOpening = Number(statementData?.summary?.opening ?? effectiveParty.opening ?? 0);
              const stInv = Number(statementData?.summary?.totalInvoices ?? 0);
              const stRet = Number(statementData?.summary?.totalReturns ?? 0);
              const stPaid = Number(statementData?.summary?.totalPaid ?? round2(stOpening + stInv - stRet - stBal));
              const isNeg = stBal < -0.005;
              return (
                <div className="rounded-[12px] bg-[var(--surface-2)] p-3 space-y-2">
                  <div className="grid grid-cols-3 divide-x divide-[var(--border)] text-center">
                    <div>
                      <div className="text-[11.5px] font-semibold text-[var(--text-muted)]">أخذ</div>
                      <div className="text-[13.5px] font-extrabold tabular-nums text-[var(--text)]">{formatMoney(stInv, curr, ctx.lang)}</div>
                    </div>
                    <div>
                      <div className="text-[11.5px] font-semibold text-[var(--text-muted)]">واصل</div>
                      <div className="text-[13.5px] font-extrabold tabular-nums text-[var(--income)]">{formatMoney(stPaid, curr, ctx.lang)}</div>
                    </div>
                    <div>
                      <div className="text-[11.5px] font-semibold text-[var(--text-muted)]">{isNeg ? 'له رصيد' : 'باقي'}</div>
                      <div className={`text-[13.5px] font-extrabold tabular-nums ${isNeg ? 'text-[var(--income)]' : 'text-[var(--brand)]'}`}>
                        {formatMoney(Math.abs(stBal), curr, ctx.lang)}
                      </div>
                    </div>
                  </div>
                  {(Math.abs(stOpening) > 0.005 || stRet > 0.005) && (
                    <div className="flex flex-wrap items-center justify-center gap-x-3 text-[11.5px] font-semibold text-[var(--text-muted)] tabular-nums">
                      {Math.abs(stOpening) > 0.005 && <span>رصيد سابق: {formatMoney(stOpening, curr, ctx.lang)}</span>}
                      {stRet > 0.005 && <span>مرتجع: {formatMoney(stRet, curr, ctx.lang)}</span>}
                    </div>
                  )}
                </div>
              );
            })()}
            {(statementData?.rows || []).map((r, i) => (
              <div key={i} className="p-3 rounded-[var(--r-tile)] border border-[var(--border)] flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[var(--text)] leading-snug">
                    {r.docCode} · {labelKind(r.kind, ctx.lang)}
                  </div>
                  <div className="text-xs text-[var(--text-muted)] leading-snug">
                    <span dir="ltr" className="font-mono-num inline-block">{formatDateAr(r.date, ctx.lang)}</span> · {r.memo || '—'}
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <div className="text-xs font-mono-num text-[var(--text-muted)]">
                    {r.debit > 0 ? `+${formatNum(r.debit)}` : `-${formatNum(r.credit)}`}
                  </div>
                  <div className="text-sm font-bold font-mono-num text-[var(--brand)]">
                    {formatMoney(r.balance, curr, ctx.lang)}
                  </div>
                </div>
              </div>
            ))}
            {(statementData?.rows || []).length === 0 && (
              <div className="py-5 text-center text-[12.5px] text-[var(--text-muted)]">لا توجد حركات مسجلة بعد.</div>
            )}
          </div>
        </BottomSheet>
      </>
    );

    if (!isSup) {
      const filteredCustList = list
        .filter((p) => {
          const rem = Number(p.balance || 0);
          const isInactive = Number(p.active ?? 1) === 0;
          if (customerFilter === 'inactive') return isInactive;
          if (customerFilter === 'debt') return rem > 0.005;
          if (customerFilter === 'over') return p.credit_limit > 0 && rem > p.credit_limit + 0.005;
          return !isInactive || Math.abs(rem) > 0.005;
        })
        .sort((a, b) => {
          if (custSortBy === 'balance_desc') return Number(b.balance || 0) - Number(a.balance || 0);
          if (custSortBy === 'balance_asc') return Number(a.balance || 0) - Number(b.balance || 0);
          if (custSortBy === 'name') return (a.shop_name || a.name).localeCompare(b.shop_name || b.name, 'ar');
          return 0;
        });

      const activeCustFilterCount = [
        customerFilter !== 'all',
        custSortBy !== 'default',
      ].filter(Boolean).length;

      return (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5" data-testid="customers-list-view">
          {/* Top Fixed Header: Title, Single-Line Summary, Quick Actions, Search + Filter */}
          <div className="shrink-0 space-y-2.5">
            <div className="flex items-start justify-between gap-2 px-0.5">
              <div className="min-w-0 flex-1">
                <h1 className="text-[18px] font-extrabold text-[var(--tx)] leading-tight truncate">
                  العملاء
                </h1>
                <p className="text-[13px] font-semibold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                  {filteredCustList.length} عميل · {totalIsNegative ? 'لهم رصيد' : 'إجمالي الباقي'} {formatMoney(Math.abs(totalRemaining), curr, ctx.lang)}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {canVoucher && (
                  <button
                    type="button"
                    data-testid="customers-header-receipt-btn"
                    onClick={() => {
                      const targetId = filteredCustList[0]?.id || rawParties.find((p) => Number(p.active ?? 1) !== 0)?.id || rawParties[0]?.id || '';
                      if (!targetId) {
                        ctx.notify('أضف عميلاً أولاً لتسجيل سند قبض.', 'warn');
                        return;
                      }
                      openCustomerReceiptSheet(targetId);
                    }}
                    className={`${btnEmerald} min-h-[38px] px-3 text-[12.5px] shrink-0`}
                  >
                    <Receipt className="w-4 h-4" />
                    <span>سند قبض</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMoreMenuOpen(true)}
                  className={`${btnSecondary} min-h-[38px] px-2.5 text-[12.5px] shrink-0`}
                  aria-label="المزيد"
                >
                  <MoreHorizontal className="w-4 h-4 text-[var(--text-muted)]" />
                  <span>المزيد</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 min-w-0">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث بالاسم، المحل، الجوال..."
                  className={`${inputCls} min-h-[42px] py-2 ps-9 pe-9 text-[13.5px] bg-[var(--card)]`}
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

              <button
                type="button"
                data-testid="customers-filter-btn"
                onClick={() => setCustFilterOpen(true)}
                className={`min-h-[42px] px-3 rounded-[var(--r-control)] border text-[13px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                  activeCustFilterCount > 0
                    ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                    : 'bg-[var(--card)] border-[var(--bd)] text-[var(--tx)] hover:border-[var(--pri)]/45'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>تصفية</span>
                {activeCustFilterCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--pri)] text-[var(--onpri)] text-[11px] font-extrabold inline-flex items-center justify-center tabular-nums">
                    {activeCustFilterCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Independent Scrollable List */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5">
            {showCashCard || filteredCustList.length > 0 ? (
              <CompactListShell>
                {showCashCard && (
                  <CompactListRow
                    muted
                    title="مبيعات بدون عميل"
                    titleBadge={
                      <span className="text-[13.5px] font-medium text-[var(--mu)] tabular-nums shrink-0">
                        ({cashSalesDocs.length})
                      </span>
                    }
                    subtitle={`مبيعات: ${formatMoney(cashSalesTotal, curr, ctx.lang)}`}
                    subtitleClassName="text-[var(--income)]"
                    onOpen={() => {
                      setCustPageTab('invoices');
                      setCustInvFilter('all');
                      ctx.go('ORV-024', { partyId: '__cash__' });
                    }}
                  />
                )}

                {filteredCustList.map((p) => {
                  const t = getPartyLedgerTotals(p);
                  const isNeg = t.remaining < -0.005;
                  const isOverLimit = p.credit_limit > 0 && t.remaining > p.credit_limit + 0.005;
                  const titleText = p.shop_name || p.name;
                  const balLabel = isNeg
                    ? `له رصيد: ${formatMoney(Math.abs(t.remaining), curr, ctx.lang)}`
                    : t.remaining > 0.005
                      ? `باقي: ${formatMoney(t.remaining, curr, ctx.lang)}`
                      : 'مسدد';
                  const balCls = isNeg
                    ? 'text-[var(--income)]'
                    : isOverLimit
                      ? 'text-[var(--expense)]'
                      : t.remaining > 0.005
                        ? 'text-[var(--warning)]'
                        : 'text-[var(--income)]';

                  const isInactive = Number(p.active ?? 1) === 0;
                  return (
                    <CompactListRow
                      key={p.id}
                      muted={isInactive}
                      title={titleText}
                      titleBadge={
                        isInactive ? (
                          <span className="text-[12px] font-semibold text-[var(--mu)] shrink-0">
                            · معطل
                          </span>
                        ) : isOverLimit ? (
                          <span className="text-[12.5px] font-semibold text-[var(--expense)] shrink-0">
                            · تجاوز الحد
                          </span>
                        ) : undefined
                      }
                      subtitle={balLabel}
                      subtitleClassName={balCls}
                      onOpen={() => {
                        setSelectedPartyId(p.id);
                        setCustPageTab('invoices');
                        setCustInvFilter('all');
                        ctx.go('ORV-024', { partyId: p.id });
                      }}
                      action={
                        canVoucher ? (
                          <button
                            type="button"
                            onClick={() => openCustomerReceiptSheet(p.id)}
                            className={`${btnEmerald} min-h-[44px] min-w-[68px] px-4 rounded-xl text-[15px] font-semibold whitespace-nowrap`}
                          >
                            قبض
                          </button>
                        ) : undefined
                      }
                    />
                  );
                })}
              </CompactListShell>
            ) : (
              <EmptyState text="لا يوجد عملاء مطابقون للبحث." />
            )}
          </div>

          {/* Fixed Primary CTA Above Bottom Bar */}
          {canAddParty && (
            <div className="shrink-0 pt-1">
              <button
                type="button"
                data-testid="new-customer-btn"
                onClick={() => openAddPartySheet(false)}
                className={`${btnPrimary} w-full min-h-[48px] text-[14.5px] font-extrabold shadow-[var(--shadow-md)]`}
              >
                <Plus className="w-4 h-4" />
                <span>إضافة عميل</span>
              </button>
            </div>
          )}

          {/* Customers Filter BottomSheet */}
          <BottomSheet
            open={custFilterOpen}
            onClose={() => setCustFilterOpen(false)}
            title="تصفية وترتيب العملاء"
            footer={
              <div className="w-full flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCustomerFilter('all');
                    setCustSortBy('default');
                  }}
                  className={btnSecondary}
                >
                  إعادة تعيين
                </button>
                <button
                  type="button"
                  onClick={() => setCustFilterOpen(false)}
                  className={`${btnPrimary} flex-1`}
                >
                  تطبيق
                </button>
              </div>
            }
          >
            <div className="space-y-3.5">
              <div>
                <div className="text-[12px] font-bold text-[var(--mu)] mb-1.5">حالة الرصيد</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { k: 'all', l: 'الكل' },
                    { k: 'debt', l: 'عليهم رصيد' },
                    { k: 'over', l: 'تجاوز الحد' },
                    { k: 'inactive', l: 'معطلين' },
                  ].map((st) => (
                    <button
                      key={st.k}
                      type="button"
                      onClick={() => setCustomerFilter(st.k as typeof customerFilter)}
                      className={`min-h-[38px] px-2 rounded-xl text-[12.5px] font-bold cursor-pointer transition-colors whitespace-nowrap truncate ${
                        customerFilter === st.k
                          ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold shadow-[var(--shadow-sm)]'
                          : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--bd)]/60'
                      }`}
                    >
                      {st.l}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[12px] font-bold text-[var(--mu)] mb-1.5">الترتيب</div>
                <select
                  aria-label="ترتيب العملاء"
                  value={custSortBy}
                  onChange={(e) => setCustSortBy(e.target.value as typeof custSortBy)}
                  className={inputCls}
                >
                  <option value="default">الافتراضي</option>
                  <option value="balance_desc">الأعلى مديونية</option>
                  <option value="balance_asc">الأقل مديونية</option>
                  <option value="name">الاسم</option>
                </select>
              </div>
            </div>
          </BottomSheet>

          {/* BottomSheet: قائمة المزيد */}
          <BottomSheet
            open={moreMenuOpen}
            title="خيارات العملاء"
            onClose={() => setMoreMenuOpen(false)}
          >
            <div className="space-y-2">
              {ctx.can('ORV-027', 'view') && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    ctx.go('ORV-027');
                  }}
                  className={`${btnSecondary} w-full justify-start min-h-[48px] text-[15px] font-semibold`}
                >
                  <ShieldAlert className="w-4 h-4 text-[var(--warning)]" />
                  <span>ديون العملاء</span>
                </button>
              )}

              {ctx.can('ORV-106', 'view') && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    ctx.go('ORV-106');
                  }}
                  className={`${btnSecondary} w-full justify-start min-h-[48px] text-[15px] font-semibold`}
                >
                  <MapPin className="w-4 h-4 text-[var(--brand)]" />
                  <span>خط السير</span>
                </button>
              )}

              {ctx.can('ORV-028', 'view') && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    ctx.go('ORV-028');
                  }}
                  className={`${btnSecondary} w-full justify-start min-h-[48px] text-[15px] font-semibold`}
                >
                  <Edit3 className="w-4 h-4 text-[var(--text-muted)]" />
                  <span>المجموعات وحدود الائتمان</span>
                </button>
              )}

              {ctx.can('ORV-029', 'view') && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    ctx.go('ORV-029');
                  }}
                  className={`${btnSecondary} w-full justify-start min-h-[48px] text-[15px] font-semibold`}
                >
                  <ArrowLeftRight className="w-4 h-4 text-[var(--text-muted)]" />
                  <span>تخصيص الدفعات</span>
                </button>
              )}
            </div>
          </BottomSheet>

          {customerSheets}
          {sharedSheets}
        </div>
      );
    }

    const canSupList = canOpenScreen('ORV-030', ctx.can);
    const canSupDebts = canOpenScreen('ORV-035', ctx.can);
    const isSuppliersHub = ctx.screenParam?.suppliersHub === '1' && canSupList && canSupDebts;
    const DirChevron = ctx.lang === 'ar' ? ChevronLeft : ChevronRight;

    const supplierSheets = (
      <>
        {/* BottomSheet: Add / Edit Supplier (ORV-031) */}
        <BottomSheet
          open={addSupplierOpen}
          title={editingPartyId ? 'تعديل بيانات المورد' : 'إضافة مورد جديد'}
          onClose={() => {
            setAddSupplierOpen(false);
            setEditingPartyId(null);
          }}
          wide
          footer={
            <>
              <button
                type="button"
                onClick={() => {
                  setAddSupplierOpen(false);
                  setEditingPartyId(null);
                }}
                className={btnSecondary}
              >
                إلغاء
              </button>
              <button type="button" disabled={partySaving} onClick={() => saveParty(true, () => setAddSupplierOpen(false))} className={`${btnPrimary} disabled:opacity-50`}>
                <CheckCircle2 className="w-4 h-4" />
                <span>{partySaving ? 'جاري الحفظ...' : 'حفظ المورد'}</span>
              </button>
            </>
          }
        >
          {renderCustomerFormFields(true)}
        </BottomSheet>

        {/* BottomSheet: سند دفع (ORV-034) */}
        <BottomSheet
          open={quickPayOpen}
          title="سند دفع"
          onClose={() => setQuickPayOpen(false)}
          footer={
            <>
              <button type="button" onClick={() => setQuickPayOpen(false)} className={btnSecondary}>
                إلغاء
              </button>
              <button
                type="button"
                disabled={vSubmitting}
                onClick={() => saveVoucher(true, () => setQuickPayOpen(false))}
                className={`${btnEmerald} disabled:opacity-50`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{vSubmitting ? 'جاري الحفظ...' : 'اعتماد سند الدفع'}</span>
              </button>
            </>
          }
        >
          {renderVoucherFields(true)}
        </BottomSheet>
      </>
    );

    if (isSuppliersHub) {
      const dueSuppliers = rawParties.filter((p) => Number(p.balance || 0) > 0.005);
      const totalDueSupSum = round2(dueSuppliers.reduce((s, p) => s + Number(p.balance || 0), 0));
      return (
        <div className="flex flex-col gap-3 pt-1" data-testid="suppliers-hub-view">
          <button
            type="button"
            data-testid="suppliers-hub-list-btn"
            onClick={() => ctx.go('ORV-030')}
            className={`${cardCls} w-full px-4 py-5 flex items-center justify-between gap-3.5 text-start cursor-pointer select-none active:scale-[0.99] active:border-[var(--pri)] hover:border-[var(--pri)]/45 transition-all`}
          >
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              <span className="w-12 h-12 rounded-2xl bg-[var(--primary-soft)] border border-[var(--pri)]/25 text-[var(--pri)] inline-flex items-center justify-center shrink-0">
                <Truck className="w-6 h-6" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[16.5px] font-extrabold text-[var(--tx)] leading-snug truncate">
                  الموردون
                </div>
                <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                  {rawParties.length} مورد · {totalIsNegative ? 'لنا عندهم' : 'الباقي لهم'} {formatMoney(Math.abs(totalRemaining), curr, ctx.lang)}
                </div>
              </div>
            </div>
            <DirChevron className="w-5 h-5 text-[var(--mu)] shrink-0" />
          </button>

          <button
            type="button"
            data-testid="suppliers-hub-debts-btn"
            onClick={() => ctx.go('ORV-035')}
            className={`${cardCls} w-full px-4 py-5 flex items-center justify-between gap-3.5 text-start cursor-pointer select-none active:scale-[0.99] active:border-[var(--pri)] hover:border-[var(--pri)]/45 transition-all`}
          >
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              <span className="w-12 h-12 rounded-2xl bg-[var(--warning-soft)] border border-[var(--wa)]/30 text-[var(--wa)] inline-flex items-center justify-center shrink-0">
                <Clock className="w-6 h-6" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[16.5px] font-extrabold text-[var(--tx)] leading-snug truncate">
                  الديون
                </div>
                <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                  {dueSuppliers.length} مورد · {formatMoney(totalDueSupSum, curr, ctx.lang)}
                </div>
              </div>
            </div>
            <DirChevron className="w-5 h-5 text-[var(--mu)] shrink-0" />
          </button>
        </div>
      );
    }

    const overdueSupplierIds = new Set(
      ctx.docs
        .filter(
          (d) =>
            d.party_id &&
            d.kind === 'purchase' &&
            d.status === 'posted' &&
            Number(d.remaining || 0) > 0.01 &&
            Boolean(d.due_date ? d.due_date < todayStr : d.date < overdueCutoff),
        )
        .map((d) => String(d.party_id)),
    );

    const filteredSupList = list
      .filter((p) => {
        const rem = Number(p.balance || 0);
        const isInactive = Number(p.active ?? 1) === 0;
        if (supplierFilter === 'inactive') return isInactive;
        if (supplierFilter === 'due') return rem > 0.005;
        if (supplierFilter === 'overdue') return overdueSupplierIds.has(p.id) && rem > 0.005;
        return !isInactive || Math.abs(rem) > 0.005;
      })
      .sort((a, b) => {
        if (supSortBy === 'balance_desc') return Number(b.balance || 0) - Number(a.balance || 0);
        if (supSortBy === 'balance_asc') return Number(a.balance || 0) - Number(b.balance || 0);
        if (supSortBy === 'name') return a.name.localeCompare(b.name, 'ar');
        return 0;
      });

    const activeSupFilterCount = [supplierFilter !== 'all', supSortBy !== 'default'].filter(Boolean).length;

    return (
      <div className="flex-1 min-h-0 flex flex-col gap-2.5" data-testid="suppliers-list-view">
        {/* Top Fixed Header: Title, Single-Line Summary, Quick Actions, Search + Filter */}
        <div className="shrink-0 space-y-2.5">
          <div className="flex items-start justify-between gap-2 px-0.5">
            <div className="min-w-0 flex-1">
              <h1 className="text-[18px] font-extrabold text-[var(--tx)] leading-tight truncate">
                الموردون
              </h1>
              <p className="text-[13px] font-semibold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                {filteredSupList.length} مورد · {totalIsNegative ? 'لنا عندهم' : 'إجمالي الباقي لهم'} {formatMoney(Math.abs(totalRemaining), curr, ctx.lang)}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {canVoucher && (
                <button
                  type="button"
                  data-testid="suppliers-header-pay-btn"
                  onClick={() => openSupplierPaySheet(filteredSupList[0]?.id || rawParties[0]?.id || '')}
                  className={`${btnEmerald} min-h-[38px] px-3 text-[12.5px] shrink-0`}
                >
                  <Receipt className="w-4 h-4" />
                  <span>سند دفع</span>
                </button>
              )}
              {(ctx.can('ORV-035', 'view') || ctx.can('ORV-036', 'view') || ctx.can('ORV-033', 'view')) && (
                <button
                  type="button"
                  onClick={() => setMoreMenuOpen(true)}
                  className={`${btnSecondary} min-h-[38px] px-2.5 text-[12.5px] shrink-0`}
                  aria-label="المزيد"
                >
                  <MoreHorizontal className="w-4 h-4 text-[var(--text-muted)]" />
                  <span>المزيد</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث بالاسم أو الجوال..."
                className={`${inputCls} min-h-[42px] py-2 ps-9 pe-9 text-[13.5px] bg-[var(--card)]`}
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

            <button
              type="button"
              data-testid="suppliers-filter-btn"
              onClick={() => setSupFilterOpen(true)}
              className={`min-h-[42px] px-3 rounded-[var(--r-control)] border text-[13px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                activeSupFilterCount > 0
                  ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                  : 'bg-[var(--card)] border-[var(--bd)] text-[var(--tx)] hover:border-[var(--pri)]/45'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>تصفية</span>
              {activeSupFilterCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--pri)] text-[var(--onpri)] text-[11px] font-extrabold inline-flex items-center justify-center tabular-nums">
                  {activeSupFilterCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Independent Scrollable List */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5">
          {showCashSupCard || filteredSupList.length > 0 ? (
            <CompactListShell>
              {showCashSupCard && (
                <CompactListRow
                  muted
                  title="مورد نقدي"
                  titleBadge={
                    <span className="text-[13.5px] font-medium text-[var(--mu)] tabular-nums shrink-0">
                      ({cashPurDocs.length})
                    </span>
                  }
                  subtitle={`مشتريات: ${formatMoney(cashPurTotal, curr, ctx.lang)}`}
                  subtitleClassName="text-[var(--brand)]"
                  onOpen={() => {
                    setCustInvFilter('all');
                    ctx.go('ORV-032', { partyId: '__cash__' });
                  }}
                />
              )}

              {filteredSupList.map((p) => {
                const t = getPartyLedgerTotals(p);
                const isNeg = t.remaining < -0.005;
                const isOverdue = overdueSupplierIds.has(p.id) && t.remaining > 0.005;
                const balLabel = isNeg
                  ? `لنا عنده: ${formatMoney(Math.abs(t.remaining), curr, ctx.lang)}`
                  : t.remaining > 0.005
                    ? `باقي له: ${formatMoney(t.remaining, curr, ctx.lang)}`
                    : 'مسدد';
                const balCls = isNeg
                  ? 'text-[var(--income)]'
                  : isOverdue
                    ? 'text-[var(--expense)]'
                    : t.remaining > 0.005
                      ? 'text-[var(--warning)]'
                      : 'text-[var(--income)]';

                return (
                  <CompactListRow
                    key={p.id}
                    muted={Number(p.active ?? 1) === 0}
                    title={p.name}
                    titleBadge={
                      Number(p.active ?? 1) === 0 ? (
                        <span className="text-[12px] font-semibold text-[var(--text-muted)] shrink-0">
                          · معطل
                        </span>
                      ) : isOverdue ? (
                        <span className="text-[12.5px] font-semibold text-[var(--expense)] shrink-0">
                          · متأخر
                        </span>
                      ) : undefined
                    }
                    subtitle={balLabel}
                    subtitleClassName={balCls}
                    onOpen={() => {
                      setSelectedPartyId(p.id);
                      setCustInvFilter('all');
                      ctx.go('ORV-032', { partyId: p.id });
                    }}
                    action={
                      canVoucher ? (
                        <button
                          type="button"
                          onClick={() => openSupplierPaySheet(p.id)}
                          className={`${btnEmerald} min-h-[44px] min-w-[68px] px-4 rounded-xl text-[15px] font-semibold whitespace-nowrap`}
                        >
                          دفع
                        </button>
                      ) : undefined
                    }
                  />
                );
              })}
            </CompactListShell>
          ) : (
            <EmptyState text="لا يوجد موردون مطابقون للبحث." />
          )}
        </div>

        {/* Fixed Primary CTA Above Bottom Bar */}
        {canAddParty && (
          <div className="shrink-0 pt-1">
            <button
              type="button"
              data-testid="new-supplier-btn"
              onClick={() => openAddPartySheet(true)}
              className={`${btnPrimary} w-full min-h-[48px] text-[14.5px] font-extrabold shadow-[var(--shadow-md)]`}
            >
              <Plus className="w-4 h-4" />
              <span>إضافة مورد</span>
            </button>
          </div>
        )}

        {/* Suppliers Filter BottomSheet */}
        <BottomSheet
          open={supFilterOpen}
          onClose={() => setSupFilterOpen(false)}
          title="تصفية وترتيب الموردين"
          footer={
            <div className="w-full flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSupplierFilter('all');
                  setSupSortBy('default');
                }}
                className={btnSecondary}
              >
                إعادة تعيين
              </button>
              <button
                type="button"
                onClick={() => setSupFilterOpen(false)}
                className={`${btnPrimary} flex-1`}
              >
                تطبيق
              </button>
            </div>
          }
        >
          <div className="space-y-3.5">
            <div>
              <div className="text-[12px] font-bold text-[var(--mu)] mb-1.5">حالة المستحقات</div>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  { k: 'all', l: 'النشطون' },
                  { k: 'due', l: 'لهم رصيد' },
                  { k: 'overdue', l: 'متأخر السداد' },
                  { k: 'inactive', l: 'المعطلون' },
                ].map((st) => (
                  <button
                    key={st.k}
                    type="button"
                    onClick={() => setSupplierFilter(st.k as typeof supplierFilter)}
                    className={`min-h-[38px] px-2 rounded-xl text-[12.5px] font-bold cursor-pointer transition-colors whitespace-nowrap truncate ${
                      supplierFilter === st.k
                        ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold shadow-[var(--shadow-sm)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--bd)]/60'
                    }`}
                  >
                    {st.l}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[12px] font-bold text-[var(--mu)] mb-1.5">الترتيب</div>
              <select
                aria-label="ترتيب الموردين"
                value={supSortBy}
                onChange={(e) => setSupSortBy(e.target.value as typeof supSortBy)}
                className={inputCls}
              >
                <option value="default">الافتراضي</option>
                <option value="balance_desc">الأعلى مستحقات</option>
                <option value="balance_asc">الأقل مستحقات</option>
                <option value="name">الاسم</option>
              </select>
            </div>
          </div>
        </BottomSheet>

        {/* BottomSheet: خيارات الموردين */}
        <BottomSheet
          open={moreMenuOpen}
          title="خيارات الموردين"
          onClose={() => setMoreMenuOpen(false)}
        >
          <div className="space-y-2">
            {ctx.can('ORV-035', 'view') && (
              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  ctx.go('ORV-035');
                }}
                className={`${btnSecondary} w-full justify-start min-h-[48px] text-[15px] font-semibold`}
              >
                <ShieldAlert className="w-4 h-4 text-[var(--warning)]" />
                <span>ديون الموردين</span>
              </button>
            )}

            {ctx.can('ORV-033', 'view') && (
              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  ctx.go('ORV-033', { partyId: filteredSupList[0]?.id || rawParties[0]?.id || '' });
                }}
                className={`${btnSecondary} w-full justify-start min-h-[48px] text-[15px] font-semibold`}
              >
                <FileText className="w-4 h-4 text-[var(--brand)]" />
                <span>كشف حساب مورد</span>
              </button>
            )}

            {ctx.can('ORV-036', 'view') && (
              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  ctx.go('ORV-036');
                }}
                className={`${btnSecondary} w-full justify-start min-h-[48px] text-[15px] font-semibold`}
              >
                <FileText className="w-4 h-4 text-[var(--brand)]" />
                <span>فواتير الشراء</span>
              </button>
            )}
          </div>
        </BottomSheet>

        {supplierSheets}
        {sharedSheets}
      </div>
    );
  }

  // ==================== ORV-023 / ORV-031 DIRECT ADD PARTY ====================
  if (sc === 'ORV-023' || sc === 'ORV-031') {
    const isSup = sc === 'ORV-031';
    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <button type="button" onClick={() => ctx.go(isSup ? 'ORV-030' : 'ORV-022')} className={btnSecondary}>
              {isSup ? 'قائمة الموردين' : 'قائمة العملاء'}
            </button>
          }
        />
        <div className={`${cardCls} p-3.5 space-y-3.5`}>
          {renderCustomerFormFields(isSup)}
          <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-[var(--border)]">
            <button type="button" disabled={partySaving} onClick={() => saveParty(isSup)} className={`${btnPrimary} flex-1 disabled:opacity-50`}>
              <CheckCircle2 className="w-4 h-4" />
              <span>{partySaving ? 'جاري الحفظ...' : 'حفظ البيانات'}</span>
            </button>
            {pLat && pLng && (
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${pLat},${pLng}`}
                target="_blank"
                rel="noreferrer"
                className={btnSecondary}
              >
                <MapPin className="w-4 h-4" />
                <span>خرائط Google</span>
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ==================== ORV-024 CUSTOMER PAGE (INVOICES & QUOTES) ====================
  if (sc === 'ORV-024') {
    const isCashCustomer = activePartyId === '__cash__';
    const customer = !isCashCustomer
      ? activePartyId
        ? ctx.parties.find((p) => p.id === activePartyId && p.type === 'customer')
        : ctx.parties.find((p) => p.id === selectedPartyId && p.type === 'customer') ||
          ctx.parties.find((p) => p.type === 'customer')
      : undefined;

    const round2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
    const customerInvoices = ctx.docs
      .filter((d) => {
        if (d.kind !== 'sale' && d.kind !== 'pos') return false;
        if (d.status === 'draft') return false;
        return isCashCustomer ? !d.party_id : d.party_id === customer?.id;
      })
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    const filteredInvoices = customerInvoices.filter((d) => {
      if (custInvFilter === 'unpaid') return d.status === 'posted' && Number(d.remaining || 0) > 0.01;
      if (custInvFilter === 'void') return d.status === 'void';
      return true;
    });

    const customerQuotes = !isCashCustomer && customer
      ? ctx.docs
          .filter((d) => d.kind === 'quote' && d.party_id === customer.id)
          .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      : [];

    const postedTotal = round2(customerInvoices.filter((d) => d.status === 'posted').reduce((s, d) => s + Number(d.total || 0), 0));
    const bal = customer ? round2(Number(customer.balance || 0)) : 0;
    const balIsNeg = bal < -0.005;
    const canViewInv = ctx.can('ORV-018', 'view') || ctx.can('ORV-012', 'view');
    const canReturn = ctx.can('ORV-021', 'add') || ctx.can('ORV-021', 'view');
    const canReceipt = ctx.can('ORV-026', 'add');
    const canEditCust = ctx.can('ORV-023', 'edit');

    const handleShareInvoice = (d: DocRow) => {
      const p = d.party_id ? ctx.parties.find((x) => x.id === d.party_id) || null : null;
      openDocShare(d, p);
    };

    const handlePrintInvoice = (d: DocRow) => {
      const p = d.party_id ? ctx.parties.find((x) => x.id === d.party_id) || null : null;
      printInvoiceHtml({ doc: d, settings: ctx.settings, party: p, lang: ctx.lang }).catch(() =>
        exportInvoicePDF({ doc: d, settings: ctx.settings, party: p, lang: ctx.lang }),
      );
    };

    return (
      <div className="space-y-3">
        {/* Top back bar */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => ctx.go('ORV-022')}
            className={`${btnSecondary} min-h-[40px] px-3 text-[13px]`}
          >
            العملاء
          </button>
          {!isCashCustomer && customer && canEditCust && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => openEditPartySheet(customer)}
                className={`${btnSecondary} min-h-[40px] px-3 text-[13px]`}
              >
                <Edit3 className="w-4 h-4" />
                <span>تعديل</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmToggleSupplier(customer)}
                className={`${btnSecondary} min-h-[40px] px-3 text-[13px] ${Number(customer.active ?? 1) === 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}
              >
                <span>{Number(customer.active ?? 1) === 0 ? 'تفعيل' : 'تعطيل'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Customer Summary Card */}
        {isCashCustomer ? (
          <div className={`${cardCls} px-4 py-3.5 flex items-center justify-between gap-3`}>
            <div className="min-w-0">
              <div className="font-extrabold text-[18px] text-[var(--text)]">مبيعات بدون عميل</div>
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)] mt-0.5 tabular-nums">
                {customerInvoices.filter((d) => d.status === 'posted').length} فاتورة نقدية
              </div>
            </div>
            <div className="text-end shrink-0">
              <div className="text-[12px] font-semibold text-[var(--text-muted)]">إجمالي المبيعات</div>
              <div className="text-[20px] font-extrabold text-[var(--income)] tabular-nums">
                {formatMoney(postedTotal, curr, ctx.lang)}
              </div>
            </div>
          </div>
        ) : customer ? (
          <div className={`${cardCls} p-4 space-y-3`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-extrabold text-[18px] text-[var(--text)] leading-snug truncate">
                  {customer.shop_name || customer.name}
                  {Number(customer.active ?? 1) === 0 && (
                    <span className="ms-1.5 text-[12px] font-bold text-[var(--expense)]">· معطل</span>
                  )}
                </div>
                <div className="text-[13px] font-medium text-[var(--text-muted)] mt-0.5 flex flex-wrap items-center gap-1.5">
                  {customer.shop_name && customer.shop_name !== customer.name && (
                    <span className="text-[var(--text)]/80 font-semibold">{customer.name}</span>
                  )}
                  {customer.shop_name && customer.shop_name !== customer.name && customer.phone && (
                    <span aria-hidden="true">·</span>
                  )}
                  {customer.phone && (
                    <a href={`tel:${customer.phone}`} className="inline-flex items-center gap-1 text-[var(--brand)] font-semibold tabular-nums">
                      <Phone className="w-3.5 h-3.5" />
                      <span>{customer.phone}</span>
                    </a>
                  )}
                </div>
              </div>
              <div className="text-end shrink-0">
                <div className="text-[12px] font-semibold text-[var(--text-muted)]">
                  {balIsNeg ? 'له رصيد' : 'باقي'}
                </div>
                <div className={`text-[20px] font-extrabold tabular-nums ${balIsNeg || bal <= 0.005 ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>
                  {formatMoney(Math.abs(bal), curr, ctx.lang)}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!canReceipt}
                onClick={() => openCustomerReceiptSheet(customer.id)}
                className={`${btnEmerald} min-h-[42px] text-[13px] disabled:opacity-45`}
              >
                <Receipt className="w-4 h-4" />
                <span>سند قبض</span>
              </button>
              {ctx.can('ORV-025', 'view') && (
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-025', { partyId: customer.id })}
                  className={`${btnSecondary} min-h-[42px] text-[13px]`}
                >
                  <FileText className="w-4 h-4 text-[var(--brand)]" />
                  <span>كشف حساب</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <EmptyState text="لم يتم العثور على العميل." />
        )}

        {/* Tabs: الفواتير / عروض الأسعار (for registered customer) */}
        {!isCashCustomer && customer && (
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-[12px] bg-[var(--surface-2)] border border-[var(--border)]">
            <button
              type="button"
              onClick={() => setCustPageTab('invoices')}
              className={`min-h-[40px] rounded-[9px] text-[13px] font-bold transition cursor-pointer ${
                custPageTab === 'invoices'
                  ? 'bg-[var(--surface)] text-[var(--brand)] shadow-sm'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              الفواتير ({customerInvoices.length})
            </button>
            <button
              type="button"
              onClick={() => setCustPageTab('quotes')}
              className={`min-h-[40px] rounded-[9px] text-[13px] font-bold transition cursor-pointer ${
                custPageTab === 'quotes'
                  ? 'bg-[var(--surface)] text-[var(--brand)] shadow-sm'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              عروض الأسعار ({customerQuotes.length})
            </button>
          </div>
        )}

        {/* INVOICES LIST */}
        {(isCashCustomer || custPageTab === 'invoices') && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'unpaid', label: 'غير المسددة' },
                  { id: 'void', label: 'ملغاة' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setCustInvFilter(f.id)}
                  className={`min-h-[38px] px-3.5 rounded-full text-[12.5px] font-bold border transition cursor-pointer ${
                    custInvFilter === f.id
                      ? 'bg-[var(--brand)] text-white border-[var(--brand)]'
                      : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredInvoices.length === 0 ? (
              <EmptyState text="لا توجد فواتير مطابقة." />
            ) : (
              <div className="space-y-2">
                {filteredInvoices.map((d) => {
                  const isVoid = d.status === 'void';
                  const isUnpaid = d.status === 'posted' && Number(d.remaining || 0) > 0.01;
                  return (
                    <div key={d.id} className={`${cardCls} p-3.5 space-y-2.5`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-extrabold text-[15px] text-[var(--text)] tabular-nums">{d.code}</span>
                            {isVoid && <span className="text-[11.5px] font-bold text-[var(--expense)]">· ملغاة</span>}
                            {!isVoid && isUnpaid && <span className="text-[11.5px] font-bold text-[var(--warning)]">· غير مسددة</span>}
                            {!isVoid && !isUnpaid && <span className="text-[11.5px] font-bold text-[var(--income)]">· مسددة</span>}
                          </div>
                          <div className="text-[12.5px] font-medium text-[var(--text-muted)] tabular-nums mt-0.5">
                            {formatDateAr(d.date, ctx.lang)}
                            {isUnpaid ? ` · متبقي ${formatMoney(d.remaining, d.currency || curr, ctx.lang)}` : ''}
                          </div>
                        </div>
                        <div className="font-extrabold text-[15.5px] text-[var(--text)] tabular-nums shrink-0">
                          {formatMoney(d.total, d.currency || curr, ctx.lang)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border)]">
                        {canViewInv && (
                          <button
                            type="button"
                            onClick={() => ctx.go('ORV-016', { docId: d.id })}
                            className="flex-1 min-w-[68px] min-h-[38px] px-2 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer active:scale-95"
                          >
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                            <span>عرض</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handlePrintInvoice(d)}
                          className="flex-1 min-w-[68px] min-h-[38px] px-2 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[var(--brand)] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer active:scale-95"
                        >
                          <Printer className="w-3.5 h-3.5 shrink-0" />
                          <span>طباعة</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleShareInvoice(d)}
                          className="flex-1 min-w-[68px] min-h-[38px] px-2 rounded-[10px] bg-[var(--income-soft)] border border-[var(--income)]/25 text-[var(--income)] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer active:scale-95"
                        >
                          <Share2 className="w-3.5 h-3.5 shrink-0" />
                          <span>مشاركة</span>
                        </button>
                        {!isVoid && canReturn && (
                          <button
                            type="button"
                            onClick={() => ctx.go('ORV-021', { returnDocId: d.id })}
                            className="flex-1 min-w-[68px] min-h-[38px] px-2 rounded-[10px] bg-[var(--expense-soft)] border border-[var(--expense)]/25 text-[var(--expense)] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer active:scale-95"
                          >
                            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                            <span>مرتجع</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* QUOTES LIST (for registered customer) */}
        {!isCashCustomer && customer && custPageTab === 'quotes' && (
          <div className="space-y-2">
            {customerQuotes.length === 0 ? (
              <EmptyState text="لا توجد عروض أسعار لهذا العميل." />
            ) : (
              customerQuotes.map((q) => {
                const isVoid = q.status === 'void';
                const converted = q.quote_status === 'converted';
                const isExpired = !isVoid && !converted && Boolean(q.expires_at && q.expires_at < todayStr);
                const statusLabel = isVoid ? 'ملغى' : converted ? 'تم التحويل' : isExpired ? 'منتهي' : 'مفتوح';
                const statusCls = isVoid
                  ? 'text-[var(--expense)]'
                  : converted
                    ? 'text-[var(--income)]'
                    : isExpired
                      ? 'text-[var(--expense)]'
                      : 'text-[var(--warning)]';
                return (
                  <div key={q.id} className={`${cardCls} p-3.5 flex items-center justify-between gap-2.5 ${isVoid ? 'opacity-70' : ''}`}>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-extrabold text-[15px] text-[var(--text)] tabular-nums">{q.code}</span>
                        <span className={`text-[12px] font-bold ${statusCls}`}>
                          · {statusLabel}
                        </span>
                      </div>
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)] tabular-nums mt-0.5">
                        {formatDateAr(q.date, ctx.lang)} · {formatMoney(q.total, q.currency || curr, ctx.lang)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        aria-label={`طباعة ${q.code}`}
                        onClick={() => handlePrintInvoice(q)}
                        className="w-9 h-9 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[var(--brand)] inline-flex items-center justify-center cursor-pointer active:scale-95"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`مشاركة ${q.code}`}
                        onClick={() => handleShareInvoice(q)}
                        className="w-9 h-9 rounded-[10px] bg-[var(--income-soft)] border border-[var(--income)]/25 text-[var(--income)] inline-flex items-center justify-center cursor-pointer active:scale-95"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>
                      {!isVoid && ctx.can('ORV-013', 'add') && (
                        <button
                          type="button"
                          onClick={() => ctx.go('ORV-013', { quoteId: q.id })}
                          className={`${converted ? btnSecondary : btnEmerald} min-h-[38px] px-2.5 text-[12px] shrink-0`}
                        >
                          {converted ? 'تكرار' : 'تحويل'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Inline sheets so تعديل / سند قبض / مشاركة work directly inside Customer Page */}
        <BottomSheet
          open={addCustomerOpen}
          title={editingPartyId ? 'بيانات العميل' : 'إضافة عميل جديد'}
          onClose={() => {
            setAddCustomerOpen(false);
            setEditingPartyId(null);
          }}
          wide
          footer={
            <>
              <button
                type="button"
                onClick={() => {
                  setAddCustomerOpen(false);
                  setEditingPartyId(null);
                }}
                className={btnSecondary}
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={partySaving}
                onClick={() => saveParty(false, () => setAddCustomerOpen(false))}
                className={`${btnPrimary} disabled:opacity-50`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{partySaving ? 'جاري الحفظ...' : 'حفظ العميل'}</span>
              </button>
            </>
          }
        >
          {renderCustomerFormFields(false)}
        </BottomSheet>

        <BottomSheet
          open={quickReceiptOpen}
          title="سند قبض"
          onClose={() => setQuickReceiptOpen(false)}
          footer={
            <>
              <button type="button" onClick={() => setQuickReceiptOpen(false)} className={btnSecondary}>
                إلغاء
              </button>
              <button
                type="button"
                disabled={vSubmitting}
                onClick={() => saveVoucher(false, () => setQuickReceiptOpen(false))}
                className={`${btnEmerald} disabled:opacity-50`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{vSubmitting ? 'جاري الحفظ...' : 'اعتماد سند القبض'}</span>
              </button>
            </>
          }
        >
          {renderVoucherFields(false)}
        </BottomSheet>

        <ConfirmSheet
          open={Boolean(confirmToggleSupplier)}
          title={Number(confirmToggleSupplier?.active ?? 1) === 0 ? 'تفعيل العميل' : 'تعطيل العميل'}
          message={
            Number(confirmToggleSupplier?.active ?? 1) === 0
              ? `هل تريد إعادة تفعيل العميل (${confirmToggleSupplier?.name || ''})؟`
              : `هل تريد تعطيل العميل (${confirmToggleSupplier?.name || ''})؟ لن تُحذف بياناته أو فواتيره ويمكنك تفعيله لاحقاً.`
          }
          confirmLabel={Number(confirmToggleSupplier?.active ?? 1) === 0 ? 'تفعيل' : 'تعطيل'}
          tone={Number(confirmToggleSupplier?.active ?? 1) === 0 ? 'brand' : 'danger'}
          busy={toggleSupplierBusy}
          onCancel={() => setConfirmToggleSupplier(null)}
          onConfirm={() => { if (confirmToggleSupplier) return toggleSupplierActive(confirmToggleSupplier); }}
        />

        {sharedSheets}
      </div>
    );
  }

  // ==================== ORV-032 SUPPLIER PAGE (PURCHASE INVOICES) ====================
  if (sc === 'ORV-032') {
    const isCashSupplier = activePartyId === '__cash__';
    const supplier = !isCashSupplier
      ? ctx.parties.find((p) => p.id === (activePartyId || selectedPartyId) && p.type === 'supplier') ||
        ctx.parties.find((p) => p.type === 'supplier')
      : undefined;

    const round2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
    const supInvoices = ctx.docs
      .filter((d) => {
        if (d.kind !== 'purchase') return false;
        if (d.status === 'draft') return false;
        return isCashSupplier ? !d.party_id : d.party_id === supplier?.id;
      })
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    const filteredInvoices = supInvoices.filter((d) => {
      if (custInvFilter === 'unpaid') return d.status === 'posted' && Number(d.remaining || 0) > 0.01;
      if (custInvFilter === 'void') return d.status === 'void';
      return true;
    });

    const postedTotal = round2(supInvoices.filter((d) => d.status === 'posted').reduce((s, d) => s + Number(d.total || 0), 0));
    const bal = supplier ? round2(Number(supplier.balance || 0)) : 0;
    const balIsNeg = bal < -0.005;
    const canViewInv = ctx.can('ORV-016', 'view') || ctx.can('ORV-036', 'view');
    const canReturn = ctx.can('ORV-039', 'add') || ctx.can('ORV-039', 'view');
    const canPay = ctx.can('ORV-034', 'add');
    const canEditSup = ctx.can('ORV-031', 'edit');

    const handlePrintPurchase = (d: DocRow) => {
      const p = d.party_id ? ctx.parties.find((x) => x.id === d.party_id) || null : null;
      printInvoiceHtml({ doc: d, settings: ctx.settings, party: p, lang: ctx.lang }).catch(() =>
        exportInvoicePDF({ doc: d, settings: ctx.settings, party: p, lang: ctx.lang }),
      );
    };

    const handleSharePurchase = (d: DocRow) => {
      const p = d.party_id ? ctx.parties.find((x) => x.id === d.party_id) || null : null;
      openDocShare(d, p);
    };

    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => ctx.go('ORV-030')}
            className={`${btnSecondary} min-h-[40px] px-3 text-[13px]`}
          >
            الموردون
          </button>
          {!isCashSupplier && supplier && canEditSup && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmToggleSupplier(supplier)}
                className={`${btnSecondary} min-h-[40px] px-3 text-[13px]`}
              >
                <Archive className="w-4 h-4" />
                <span>{Number(supplier.active ?? 1) === 0 ? 'تفعيل' : 'تعطيل'}</span>
              </button>
              <button
                type="button"
                onClick={() => openEditPartySheet(supplier)}
                className={`${btnSecondary} min-h-[40px] px-3 text-[13px]`}
              >
                <Edit3 className="w-4 h-4" />
                <span>تعديل</span>
              </button>
            </div>
          )}
        </div>

        {isCashSupplier ? (
          <div className={`${cardCls} px-4 py-3.5 flex items-center justify-between gap-3`}>
            <div className="min-w-0">
              <div className="font-extrabold text-[18px] text-[var(--text)]">مورد نقدي</div>
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)] mt-0.5 tabular-nums">
                {supInvoices.filter((d) => d.status === 'posted').length} فاتورة نقدية
              </div>
            </div>
            <div className="text-end shrink-0">
              <div className="text-[12px] font-semibold text-[var(--text-muted)]">إجمالي المشتريات</div>
              <div className="text-[20px] font-extrabold text-[var(--brand)] tabular-nums">
                {formatMoney(postedTotal, curr, ctx.lang)}
              </div>
            </div>
          </div>
        ) : supplier ? (
          <div className={`${cardCls} p-4 space-y-3`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className="font-extrabold text-[18px] text-[var(--text)] leading-snug truncate">
                    {supplier.name}
                  </div>
                  {Number(supplier.active ?? 1) === 0 && (
                    <span className="text-[11.5px] font-bold text-[var(--text-muted)] shrink-0">· معطل</span>
                  )}
                </div>
                {supplier.phone && (
                  <a href={`tel:${supplier.phone}`} className="inline-flex items-center gap-1 text-[13px] text-[var(--brand)] font-semibold tabular-nums mt-0.5">
                    <Phone className="w-3.5 h-3.5" />
                    <span>{supplier.phone}</span>
                  </a>
                )}
                {(supplier.city || supplier.address) && (
                  <div className="text-[12px] text-[var(--text-muted)] mt-0.5 truncate">
                    {[supplier.city, supplier.address].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>
              <div className="text-end shrink-0">
                <div className="text-[12px] font-semibold text-[var(--text-muted)]">
                  {balIsNeg ? 'لنا عنده' : 'باقي له'}
                </div>
                <div className={`text-[20px] font-extrabold tabular-nums ${balIsNeg || bal <= 0.005 ? 'text-[var(--income)]' : 'text-[var(--warning)]'}`}>
                  {formatMoney(Math.abs(bal), curr, ctx.lang)}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!canPay}
                onClick={() => openSupplierPaySheet(supplier.id)}
                className={`${btnEmerald} min-h-[42px] text-[13px] disabled:opacity-45`}
              >
                <Receipt className="w-4 h-4" />
                <span>سند دفع</span>
              </button>
              {ctx.can('ORV-033', 'view') ? (
                <button
                  type="button"
                  onClick={() => ctx.go('ORV-033', { partyId: supplier.id })}
                  className={`${btnSecondary} min-h-[42px] text-[13px]`}
                >
                  <FileText className="w-4 h-4 text-[var(--brand)]" />
                  <span>كشف حساب</span>
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <EmptyState text="لم يتم العثور على المورد." />
        )}

        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              { id: 'all', label: 'الكل' },
              { id: 'unpaid', label: 'غير المسددة' },
              { id: 'void', label: 'ملغاة' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setCustInvFilter(f.id)}
              className={`min-h-[38px] px-3.5 rounded-full text-[12.5px] font-bold border transition cursor-pointer ${
                custInvFilter === f.id
                  ? 'bg-[var(--brand)] text-white border-[var(--brand)]'
                  : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {filteredInvoices.length === 0 ? (
          <EmptyState text="لا توجد فواتير شراء مطابقة." />
        ) : (
          <div className="space-y-2">
            {filteredInvoices.map((d) => {
              const isVoid = d.status === 'void';
              const isUnpaid = d.status === 'posted' && Number(d.remaining || 0) > 0.01;
              return (
                <div key={d.id} className={`${cardCls} p-3.5 space-y-2.5`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-extrabold text-[15px] text-[var(--text)] tabular-nums">{d.code}</span>
                        {isVoid && <span className="text-[11.5px] font-bold text-[var(--expense)]">· ملغاة</span>}
                        {!isVoid && isUnpaid && <span className="text-[11.5px] font-bold text-[var(--warning)]">· غير مسددة</span>}
                        {!isVoid && !isUnpaid && <span className="text-[11.5px] font-bold text-[var(--income)]">· مسددة</span>}
                      </div>
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)] tabular-nums mt-0.5">
                        {formatDateAr(d.date, ctx.lang)}
                        {d.supplier_invoice_no ? ` · مورد: ${d.supplier_invoice_no}` : ''}
                        {isUnpaid ? ` · متبقي ${formatMoney(d.remaining, d.currency || curr, ctx.lang)}` : ''}
                      </div>
                    </div>
                    <div className="font-extrabold text-[15.5px] text-[var(--text)] tabular-nums shrink-0">
                      {formatMoney(d.total, d.currency || curr, ctx.lang)}
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-[var(--border)]">
                    {canViewInv && (
                      <button
                        type="button"
                        onClick={() => ctx.go('ORV-016', { docId: d.id })}
                        className="min-h-[38px] px-1 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer active:scale-95"
                      >
                        <Eye className="w-3.5 h-3.5 shrink-0" />
                        <span>عرض</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handlePrintPurchase(d)}
                      className="min-h-[38px] px-1 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[var(--brand)] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer active:scale-95"
                    >
                      <Printer className="w-3.5 h-3.5 shrink-0" />
                      <span>طباعة</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSharePurchase(d)}
                      className="min-h-[38px] px-1 rounded-[10px] bg-[var(--income-soft)] border border-[var(--income)]/25 text-[var(--income)] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer active:scale-95"
                    >
                      <Share2 className="w-3.5 h-3.5 shrink-0" />
                      <span>مشاركة</span>
                    </button>
                    {!isVoid && canReturn && (
                      <button
                        type="button"
                        onClick={() => ctx.go('ORV-039', { returnDocId: d.id })}
                        className="min-h-[38px] px-1 rounded-[10px] bg-[var(--expense-soft)] border border-[var(--expense)]/25 text-[var(--expense)] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer active:scale-95"
                      >
                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                        <span>مرتجع</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <BottomSheet
          open={addSupplierOpen}
          title={editingPartyId ? 'بيانات المورد' : 'إضافة مورد جديد'}
          onClose={() => {
            setAddSupplierOpen(false);
            setEditingPartyId(null);
          }}
          wide
          footer={
            <>
              <button
                type="button"
                onClick={() => {
                  setAddSupplierOpen(false);
                  setEditingPartyId(null);
                }}
                className={btnSecondary}
              >
                إلغاء
              </button>
              <button type="button" disabled={partySaving} onClick={() => saveParty(true, () => setAddSupplierOpen(false))} className={`${btnPrimary} disabled:opacity-50`}>
                <CheckCircle2 className="w-4 h-4" />
                <span>{partySaving ? 'جاري الحفظ...' : 'حفظ المورد'}</span>
              </button>
            </>
          }
        >
          {renderCustomerFormFields(true)}
        </BottomSheet>

        <BottomSheet
          open={quickPayOpen}
          title="سند دفع"
          onClose={() => setQuickPayOpen(false)}
          footer={
            <>
              <button type="button" onClick={() => setQuickPayOpen(false)} className={btnSecondary}>
                إلغاء
              </button>
              <button
                type="button"
                disabled={vSubmitting}
                onClick={() => saveVoucher(true, () => setQuickPayOpen(false))}
                className={`${btnEmerald} disabled:opacity-50`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{vSubmitting ? 'جاري الحفظ...' : 'اعتماد سند الدفع'}</span>
              </button>
            </>
          }
        >
          {renderVoucherFields(true)}
        </BottomSheet>

        <ConfirmSheet
          open={Boolean(confirmToggleSupplier)}
          title={Number(confirmToggleSupplier?.active ?? 1) === 0 ? 'تفعيل المورد' : 'تعطيل المورد'}
          message={
            Number(confirmToggleSupplier?.active ?? 1) === 0
              ? `هل تريد إعادة تفعيل المورد (${confirmToggleSupplier?.name || ''})؟`
              : `هل تريد تعطيل المورد (${confirmToggleSupplier?.name || ''})؟ لن تُحذف بياناته أو فواتيره ويمكنك تفعيله لاحقاً.`
          }
          confirmLabel={Number(confirmToggleSupplier?.active ?? 1) === 0 ? 'تفعيل' : 'تعطيل'}
          tone={Number(confirmToggleSupplier?.active ?? 1) === 0 ? 'brand' : 'danger'}
          busy={toggleSupplierBusy}
          onCancel={() => setConfirmToggleSupplier(null)}
          onConfirm={() => { if (confirmToggleSupplier) return toggleSupplierActive(confirmToggleSupplier); }}
        />

        {sharedSheets}
      </div>
    );
  }

  // ==================== ORV-025 / ORV-033 STATEMENT ====================
  if (['ORV-025', 'ORV-033'].includes(sc)) {
    const isSup = sc === 'ORV-033';
    const partyList = ctx.parties.filter((p) => p.type === (isSup ? 'supplier' : 'customer'));
    const allRows = statementData?.rows || [];
    const filteredRows = allRows.filter((r) => {
      if (statementKindFilter === 'all') return true;
      if (statementKindFilter === 'invoice') return ['purchase', 'sale', 'pos'].includes(r.kind);
      if (statementKindFilter === 'payment') return ['payment', 'receipt', 'installment_payment'].includes(r.kind);
      if (statementKindFilter === 'return') return ['purchase_return', 'sale_return'].includes(r.kind);
      return true;
    });
    const openBills = (statementData?.invoices || []).filter((inv) => Number(inv.remaining || 0) > 0.01);
    const stmtSummary = statementData?.summary;
    const validTaxNo = Boolean(ctx.settings.taxNo && ctx.settings.taxNo.trim().length >= 9);
    const statementQrValue =
      effectiveParty && validTaxNo
        ? generateZatcaTlv(
            ctx.settings.commercialName || ctx.settings.name,
            ctx.settings.taxNo.trim(),
            new Date().toISOString(),
            Math.max(0, Number(statementData?.balance ?? effectiveParty.balance)),
            0,
          )
        : undefined;

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <div className="flex flex-wrap items-center gap-1.5 no-print">
              {effectiveParty && !isSup && ctx.can('ORV-026', 'add') && (
                <button
                  type="button"
                  onClick={() => openCustomerReceiptSheet(effectiveParty.id, openBills[0])}
                  className={`${btnPrimary} px-3 text-[13px] whitespace-nowrap`}
                >
                  <Receipt className="w-4 h-4" />
                  <span>سند قبض</span>
                </button>
              )}
              {effectiveParty && isSup && ctx.can('ORV-034', 'add') && (
                <button
                  type="button"
                  onClick={() => openSupplierPaySheet(effectiveParty.id, openBills[0])}
                  className={`${btnPrimary} px-3 text-[13px] whitespace-nowrap`}
                >
                  <Receipt className="w-4 h-4" />
                  <span>سند دفع</span>
                </button>
              )}
              {effectiveParty && (
                <>
                  <button
                    type="button"
                    onClick={() => openPartyStatementWhatsApp(effectiveParty)}
                    className={`${btnEmerald} px-3 text-[13px] whitespace-nowrap`}
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>واتساب</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportReportTablePDF({
                        filename: `statement-${effectiveParty.code || effectiveParty.id}`,
                        title: isSup ? `كشف حساب مورد: ${effectiveParty.shop_name || effectiveParty.name}` : `كشف حساب عميل: ${effectiveParty.shop_name || effectiveParty.name}`,
                        subtitle: effectiveParty.phone ? `جوال: ${effectiveParty.phone}` : undefined,
                        companyName: ctx.settings.commercialName || ctx.settings.name,
                        taxNo: ctx.settings.taxNo,
                        headers: ['التاريخ', 'السند', 'النوع', 'البيان', 'مدين', 'دائن', 'الرصيد'],
                        rows: filteredRows.map((r) => [
                          formatDateAr(r.date, ctx.lang),
                          r.docCode,
                          labelKind(r.kind, ctx.lang),
                          r.memo || '—',
                          r.debit > 0 ? formatNum(r.debit) : '0',
                          r.credit > 0 ? formatNum(r.credit) : '0',
                          formatMoney(r.balance, curr, ctx.lang),
                        ]),
                        summaryPairs: [
                          ...((stmtSummary?.opening ?? 0) !== 0
                            ? [{ label: 'رصيد سابق', value: formatMoney(stmtSummary?.opening ?? 0, curr, ctx.lang) }]
                            : []),
                          { label: isSup ? 'أخذنا منه' : 'أخذ', value: formatMoney(stmtSummary?.totalInvoices ?? 0, curr, ctx.lang) },
                          ...((stmtSummary?.totalReturns ?? 0) > 0
                            ? [{ label: 'مرتجع', value: formatMoney(stmtSummary?.totalReturns ?? 0, curr, ctx.lang) }]
                            : []),
                          { label: isSup ? 'واصله' : 'واصل', value: formatMoney(stmtSummary?.totalPaid ?? 0, curr, ctx.lang) },
                          {
                            label: (statementData?.balance ?? effectiveParty.balance) < -0.005
                              ? (isSup ? 'لنا عنده' : 'له رصيد')
                              : (isSup ? 'باقي له' : 'باقي'),
                            value: formatMoney(Math.abs(statementData?.balance ?? effectiveParty.balance), curr, ctx.lang),
                          },
                        ],
                        qrValue: statementQrValue,
                        qrLabel: statementQrValue ? 'رمز ضريبي (QR)' : undefined,
                        lang: ctx.lang,
                      }).catch((e) => ctx.notify(e instanceof Error ? e.message : 'تعذر التصدير', 'err'))
                    }
                    className={`${btnSecondary} px-3 text-[13px] whitespace-nowrap`}
                  >
                    <FileText className="w-4 h-4 text-[var(--expense)]" />
                    <span>PDF</span>
                  </button>
                </>
              )}
              <button
                type="button"
                aria-label="المزيد"
                title="المزيد"
                onClick={() => setStatementMoreOpen(true)}
                className={`${btnSecondary} px-2.5`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
            </div>
          }
        />

        <div className={`${cardCls} p-3 space-y-2.5 no-print`}>
          {partyList.length === 0 ? (
            <EmptyState text={isSup ? 'لا يوجد موردون مسجلون لعرض كشف حساب.' : 'لا يوجد عملاء مسجلون لعرض كشف حساب.'} />
          ) : (
            <select
              value={effectiveParty?.id || ''}
              onChange={(e) => setSelectedPartyId(e.target.value)}
              className={inputCls}
              aria-label={isSup ? 'اختر المورد' : 'اختر العميل'}
            >
              {partyList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.shop_name || p.name}{Number(p.active ?? 1) === 0 ? ' (معطل)' : ''}
                </option>
              ))}
            </select>
          )}
          {statementLoading && (
            <div className="text-[12px] font-semibold text-[var(--text-muted)]">جاري تحميل كشف الحساب...</div>
          )}
          {statementError && (
            <div className="p-2.5 rounded-[var(--r-sm)] bg-[var(--expense-soft)] border border-[var(--expense)]/30 text-[12px] font-semibold text-[var(--expense)] flex items-center justify-between gap-2">
              <span>{statementError}</span>
              <button
                type="button"
                onClick={() => setStatementReloadNonce((n) => n + 1)}
                className="underline font-bold cursor-pointer shrink-0"
              >
                إعادة المحاولة
              </button>
            </div>
          )}
        </div>

        {effectiveParty && (
          <div className={`${cardCls} p-3.5 space-y-3`}>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-bold text-[16.5px] text-[var(--text)] leading-snug">
                  {effectiveParty.shop_name || effectiveParty.name}
                  {Number(effectiveParty.active ?? 1) === 0 && (
                    <span className="ms-1.5 text-[11.5px] font-bold text-[var(--text-muted)]">· معطل</span>
                  )}
                </div>
                <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 leading-snug flex flex-wrap items-center gap-1.5">
                  <span>{effectiveParty.name}</span>
                  <span>·</span>
                  {effectiveParty.phone ? (
                    <a href={`tel:${effectiveParty.phone}`} className="tabular-nums text-[var(--brand)] font-semibold">
                      {effectiveParty.phone}
                    </a>
                  ) : (
                    <span>—</span>
                  )}
                  {effectiveParty.city ? <span>· {effectiveParty.city}</span> : null}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="text-end">
                  <div className="text-[12px] font-semibold text-[var(--text-muted)]">
                    {(statementData?.balance ?? effectiveParty.balance) < -0.005
                      ? (isSup ? 'لنا عنده' : 'له رصيد')
                      : (isSup ? 'باقي له' : 'باقي')}
                  </div>
                  <div
                    className={`text-[17.5px] font-extrabold tabular-nums ${
                      (statementData?.balance ?? effectiveParty.balance) < -0.005
                        ? 'text-[var(--income)]'
                        : (statementData?.balance ?? effectiveParty.balance) > 0.005
                          ? 'text-[var(--expense)]'
                          : 'text-[var(--brand)]'
                    }`}
                  >
                    {formatMoney(Math.abs(statementData?.balance ?? effectiveParty.balance), curr, ctx.lang)}
                  </div>
                </div>
                {effectiveParty.lat && effectiveParty.lng && (
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${effectiveParty.lat},${effectiveParty.lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className={`${btnSecondary} px-2.5`}
                    title="خرائط Google"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}
              </div>
            </div>

            {stmtSummary && (
              <div className="space-y-1.5">
                <div className="grid grid-cols-3 gap-1.5 bg-[var(--surface-2)] rounded-[var(--r-tile)] p-2.5 text-center">
                  <div>
                    <div className="text-[12px] font-semibold text-[var(--text-muted)]">{isSup ? 'أخذنا منه' : 'أخذ'}</div>
                    <div className="text-[14px] font-bold tabular-nums text-[var(--text)] mt-0.5">{formatNum(stmtSummary.totalInvoices)}</div>
                  </div>
                  <div className="border-x border-[var(--border)] px-1">
                    <div className="text-[12px] font-semibold text-[var(--text-muted)]">{isSup ? 'واصله' : 'واصل'}</div>
                    <div className="text-[14px] font-bold tabular-nums text-[var(--income)] mt-0.5">{formatNum(stmtSummary.totalPaid)}</div>
                  </div>
                  <div>
                    <div className="text-[12px] font-semibold text-[var(--text-muted)]">
                      {(statementData?.balance ?? effectiveParty.balance) < -0.005
                        ? (isSup ? 'لنا عنده' : 'له رصيد')
                        : (isSup ? 'باقي له' : 'باقي')}
                    </div>
                    <div
                      className={`text-[14px] font-bold tabular-nums mt-0.5 ${
                        (statementData?.balance ?? effectiveParty.balance) < -0.005
                          ? 'text-[var(--income)]'
                          : (statementData?.balance ?? effectiveParty.balance) > 0.005
                            ? 'text-[var(--expense)]'
                            : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {formatNum(Math.abs(statementData?.balance ?? effectiveParty.balance))}
                    </div>
                  </div>
                </div>
                {((stmtSummary.opening ?? 0) !== 0 || stmtSummary.totalReturns > 0) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2 text-[12px] font-semibold text-[var(--text-muted)]">
                    {(stmtSummary.opening ?? 0) !== 0 && (
                      <span>رصيد سابق: <span className="tabular-nums text-[var(--text)]">{formatMoney(stmtSummary.opening ?? 0, curr, ctx.lang)}</span></span>
                    )}
                    {stmtSummary.totalReturns > 0 && (
                      <span>مرتجع: <span className="tabular-nums text-[var(--warning)]">{formatMoney(stmtSummary.totalReturns, curr, ctx.lang)}</span></span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Open / Overdue Purchase Invoices (Suppliers) */}
        {isSup && openBills.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <div className="text-[14.5px] font-extrabold text-[var(--text)]">الفواتير المستحقة ومواعيد السداد</div>
              <Chip
                tone={openBills.some((b) => b.overdue) ? 'expense' : 'warning'}
                label={`${openBills.length} فاتورة`}
              />
            </div>
            <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
              {openBills.map((inv) => (
                <div key={inv.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[14.5px] font-bold font-mono-num text-[var(--brand)]">{inv.code}</span>
                      {inv.overdue && <span className="text-[12px] font-bold text-[var(--expense)]">· متأخرة</span>}
                    </div>
                    <div className="text-[12px] font-medium text-[var(--text-muted)] mt-0.5 tabular-nums flex flex-wrap items-center gap-x-1.5">
                      <span dir="ltr">{inv.date}</span>
                      {inv.due_date ? <span>· استحقاق {inv.due_date}</span> : null}
                      <span>· من {formatNum(inv.total)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className={`text-[14.5px] font-extrabold tabular-nums ${inv.overdue ? 'text-[var(--expense)]' : 'text-[var(--warning)]'}`}>
                      {formatMoney(inv.remaining, curr, ctx.lang)}
                    </div>
                    {ctx.can('ORV-034', 'add') && effectiveParty && (
                      <button
                        type="button"
                        onClick={() => openSupplierPaySheet(effectiveParty.id, { id: inv.id, code: inv.code, remaining: inv.remaining })}
                        className="min-h-[36px] text-[12.5px] font-bold px-3 rounded-[var(--r-sm)] bg-[var(--income)] text-white cursor-pointer"
                      >
                        سداد
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Filter Chips for Statement Rows */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar no-print">
          {[
            { k: 'all', l: `الكل (${allRows.length})` },
            { k: 'invoice', l: 'الفواتير' },
            { k: 'payment', l: 'المدفوعات' },
            { k: 'return', l: 'المرتجعات' },
          ].map((f) => (
            <button
              key={f.k}
              type="button"
              onClick={() => setStatementKindFilter(f.k as typeof statementKindFilter)}
              className={`min-h-[40px] px-3.5 rounded-[12px] text-[13px] font-bold cursor-pointer whitespace-nowrap shadow-[var(--shadow-sm)] ${
                statementKindFilter === f.k ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold' : 'bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--pri)]/40'
              }`}
            >
              {f.l}
            </button>
          ))}
        </div>

        {/* Horizontal Inset Statement List */}
        <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
          {filteredRows.map((r, i) => {
            const matchedDoc = r.docCode ? ctx.docs.find((d) => d.code === r.docCode) : undefined;
            return (
              <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[14.5px] font-bold text-[var(--text)] leading-snug truncate">
                    {r.docCode} · {labelKind(r.kind, ctx.lang)}
                  </div>
                  <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 leading-snug truncate">
                    <span dir="ltr" className="tabular-nums inline-block">{formatDateAr(r.date, ctx.lang)}</span>
                    {r.memo ? ` · ${r.memo}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-end">
                    <div className={`text-[13px] font-bold tabular-nums ${r.debit > 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
                      {r.debit > 0 ? `مدين +${formatNum(r.debit)}` : `دائن -${formatNum(r.credit)}`}
                    </div>
                    <div className="text-[14.5px] font-extrabold tabular-nums text-[var(--brand)] mt-0.5">
                      {formatMoney(r.balance, curr, ctx.lang)}
                    </div>
                  </div>
                  {matchedDoc && (
                    <button
                      type="button"
                      aria-label={`مشاركة وطباعة ${matchedDoc.code}`}
                      onClick={() => openDocShare(matchedDoc, effectiveParty || null)}
                      className="w-9 h-9 rounded-[10px] bg-[var(--income-soft)] border border-[var(--income)]/25 text-[var(--income)] inline-flex items-center justify-center shrink-0 cursor-pointer active:scale-95"
                    >
                      <Share2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {filteredRows.length === 0 && (
            <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">لا توجد حركات مالية مطابقة للعرض.</div>
          )}
        </div>

        {/* Quick Payment & Receipt BottomSheets inside Statement/Profile too */}
        <BottomSheet
          open={quickPayOpen}
          title="تسجيل دفعة لمورد"
          subtitle="اربط الدفعة بفاتورة شراء محددة أو بحساب المورد العام"
          onClose={() => setQuickPayOpen(false)}
          footer={
            <>
              <button type="button" onClick={() => setQuickPayOpen(false)} className={btnSecondary}>
                إلغاء
              </button>
              <button
                type="button"
                disabled={vSubmitting}
                onClick={() =>
                  saveVoucher(true, () => {
                    setQuickPayOpen(false);
                    setStatementReloadNonce((n) => n + 1);
                  })
                }
                className={`${btnEmerald} disabled:opacity-50`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{vSubmitting ? 'جاري الترحيل...' : 'اعتماد الدفعة'}</span>
              </button>
            </>
          }
        >
          {renderVoucherFields(true)}
        </BottomSheet>

        <BottomSheet
          open={quickReceiptOpen}
          title="سند قبض"
          subtitle="اربط السند بفاتورة بيع محددة أو بحساب العميل العام"
          onClose={() => setQuickReceiptOpen(false)}
          footer={
            <>
              <button type="button" onClick={() => setQuickReceiptOpen(false)} className={btnSecondary}>
                إلغاء
              </button>
              <button
                type="button"
                disabled={vSubmitting}
                onClick={() =>
                  saveVoucher(false, () => {
                    setQuickReceiptOpen(false);
                    setStatementReloadNonce((n) => n + 1);
                  })
                }
                className={`${btnEmerald} disabled:opacity-50`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{vSubmitting ? 'جاري الترحيل...' : 'اعتماد سند القبض'}</span>
              </button>
            </>
          }
        >
          {renderVoucherFields(false)}
        </BottomSheet>

        {(ctx.settings.voucherFooter || ctx.settings.footer) && (
          <div className={`${cardCls} p-3 text-center text-[11px] text-[var(--text-muted)]`}>
            {ctx.settings.voucherFooter || ctx.settings.footer}
          </div>
        )}

        <BottomSheet
          open={statementMoreOpen}
          title="خيارات كشف الحساب"
          subtitle={effectiveParty ? effectiveParty.shop_name || effectiveParty.name : ''}
          onClose={() => setStatementMoreOpen(false)}
        >
          <div className="space-y-2">
            {effectiveParty && (
              <button
                type="button"
                onClick={() => {
                  setStatementMoreOpen(false);
                  exportRowsXLSX(
                    `statement-${effectiveParty.code || effectiveParty.id}`,
                    'كشف الحساب',
                    ['التاريخ', 'رقم السند', 'النوع', 'البيان', 'مدين', 'دائن', 'الرصيد'],
                    filteredRows.map((r) => [
                      formatDateAr(r.date, ctx.lang),
                      r.docCode,
                      labelKind(r.kind, ctx.lang),
                      r.memo || '',
                      r.debit,
                      r.credit,
                      r.balance,
                    ]),
                    [
                      ctx.settings.commercialName || ctx.settings.name,
                      `${isSup ? 'كشف حساب مورد' : 'كشف حساب عميل'}: ${effectiveParty.shop_name || effectiveParty.name}`,
                      `الرصيد الحالي: ${formatMoney(statementData?.balance ?? effectiveParty.balance, curr, ctx.lang)}`,
                    ],
                  );
                }}
                className={`${btnSecondary} w-full justify-start`}
              >
                <FileSpreadsheet className="w-4 h-4 text-[var(--income)]" />
                <span>تصدير Excel</span>
              </button>
            )}
            <div className="w-full" onClick={() => setStatementMoreOpen(false)}>
              <PrintButton />
            </div>
            <button
              type="button"
              onClick={() => {
                setStatementMoreOpen(false);
                ctx.go(isSup ? 'ORV-030' : 'ORV-022');
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <span>{isSup ? 'العودة لقائمة الموردين' : 'العودة لقائمة العملاء'}</span>
            </button>
          </div>
        </BottomSheet>
        {sharedSheets}
      </div>
    );
  }

  // ==================== ORV-026 / ORV-034 DIRECT RECEIPT & PAYMENT VOUCHERS ====================
  if (sc === 'ORV-026' || sc === 'ORV-034') {
    const isSup = sc === 'ORV-034';
    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <button type="button" onClick={() => ctx.go(isSup ? 'ORV-030' : 'ORV-027')} className={btnSecondary}>
              {isSup ? 'قائمة الموردين' : 'التحصيلات والمتأخرات'}
            </button>
          }
        />
        <div className={`${cardCls} p-3.5 space-y-3.5`}>
          {renderVoucherFields(isSup)}
          <button type="button" disabled={vSubmitting} onClick={() => saveVoucher(isSup)} className={`${btnEmerald} w-full disabled:opacity-50`}>
            <CheckCircle2 className="w-4 h-4" />
            <span>{vSubmitting ? 'جاري الترحيل...' : isSup ? 'اعتماد سند الدفع للمورد' : 'اعتماد سند القبض'}</span>
          </button>
        </div>
      </div>
    );
  }

  // ==================== ORV-027 COLLECTIONS / ORV-028 CREDIT GROUPS / ORV-029 REALLOCATE / ORV-035 AGING ====================
  if (['ORV-027', 'ORV-028', 'ORV-029', 'ORV-035'].includes(sc)) {
    if (sc === 'ORV-029') {
      const receipts = ctx.docs.filter((d) => d.kind === 'receipt' && d.status === 'posted' && d.party_id);
      const selectedReceipt = receipts.find((r) => r.id === reallocReceipt);
      const eligibleInvoices = ctx.docs.filter(
        (d) =>
          (d.kind === 'sale' || d.kind === 'pos') &&
          d.status === 'posted' &&
          Number(d.remaining || 0) > 0.01 &&
          (!selectedReceipt || d.party_id === selectedReceipt.party_id) &&
          d.id !== selectedReceipt?.orig_doc_id,
      );
      const selectedTargetInv = eligibleInvoices.find((inv) => inv.id === reallocTargetInv || inv.code === reallocTargetInv);
      return (
        <div className="space-y-3">
          <ScreenHeader code="ORV-029" lang={ctx.lang} />
          <div className={`${cardCls} p-3.5 space-y-3`}>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">سند القبض المستهدف</label>
              <select
                className={inputCls}
                value={reallocReceipt}
                onChange={(e) => {
                  setReallocReceipt(e.target.value);
                  setReallocTargetInv('');
                  setReallocAmount('');
                }}
              >
                <option value="">اختر السند...</option>
                {receipts.map((r) => (
                  <option key={r.id} value={r.id}>{r.code} — {r.party_name} ({formatMoney(r.total, r.currency || curr, ctx.lang)})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">تخصيص على الفاتورة المفتوحة</label>
              <select
                className={inputCls}
                value={selectedTargetInv?.id || ''}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setReallocTargetInv(nextId);
                  const found = eligibleInvoices.find((inv) => inv.id === nextId);
                  if (found && selectedReceipt) {
                    const suggest = Math.min(Number(found.remaining || 0), Number(selectedReceipt.total || 0));
                    setReallocAmount(suggest > 0 ? String(suggest) : '');
                  }
                }}
                disabled={!selectedReceipt}
              >
                <option value="">{selectedReceipt ? 'اختر الفاتورة المفتوحة...' : 'اختر السند أولاً...'}</option>
                {eligibleInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.code} — {inv.party_name} (متبقي {formatMoney(inv.remaining, inv.currency || curr, ctx.lang)})
                  </option>
                ))}
              </select>
              {selectedReceipt && eligibleInvoices.length === 0 && (
                <div className="text-[12px] font-semibold text-[var(--warning)] mt-1">
                  لا توجد فواتير مفتوحة أخرى لهذا العميل حالياً.
                </div>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">مبلغ إعادة التخصيص (اختياري للتخصيص الجزئي)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                className={`${inputCls} font-mono-num`}
                value={reallocAmount}
                onChange={(e) => setReallocAmount(e.target.value)}
                placeholder="اتركه فارغاً لتخصيص الحد المتاح تلقائياً"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">سبب إعادة التخصيص (إلزامي)</label>
              <input
                className={inputCls}
                value={reallocReason}
                onChange={(e) => setReallocReason(e.target.value)}
                placeholder="مثال: خطأ في ربط الدفعة بالفاتورة السابقة"
              />
            </div>
            <button
              type="button"
              disabled={reallocBusy}
              onClick={async () => {
                if (reallocBusy) return;
                if (!reallocReceipt || !selectedTargetInv) {
                  ctx.notify('يرجى اختيار سند القبض والفاتورة المستهدفة.', 'warn');
                  return;
                }
                if (!reallocReason.trim()) {
                  ctx.notify('سبب إعادة التخصيص إلزامي.', 'warn');
                  return;
                }
                const parsedAmt = reallocAmount.trim() !== '' ? Number(reallocAmount) : undefined;
                if (parsedAmt !== undefined && (!Number.isFinite(parsedAmt) || parsedAmt <= 0)) {
                  ctx.notify('مبلغ إعادة التخصيص يجب أن يكون أكبر من صفر.', 'warn');
                  return;
                }
                setReallocBusy(true);
                try {
                  await apiFetch('/api/parties/reallocate', {
                    method: 'POST',
                    body: JSON.stringify({
                      receiptId: reallocReceipt,
                      toInvoice: selectedTargetInv.id,
                      ...(parsedAmt !== undefined ? { amount: parsedAmt } : {}),
                      reason: reallocReason.trim(),
                    }),
                  });
                  setReallocReceipt('');
                  setReallocTargetInv('');
                  setReallocAmount('');
                  setReallocReason('');
                  await ctx.refreshAll();
                  ctx.notify('تم توثيق إعادة التخصيص في سجل التدقيق', 'ok');
                } catch (err) {
                  ctx.notify(err instanceof Error ? err.message : 'تعذر إعادة التخصيص', 'err');
                } finally {
                  setReallocBusy(false);
                }
              }}
              className={`${btnPrimary} w-full disabled:opacity-50`}
            >
              {reallocBusy ? 'جاري التنفيذ...' : 'تنفيذ إعادة التوزيع'}
            </button>
          </div>
        </div>
      );
    }

    const isSupAging = sc === 'ORV-035';
    const targetParties = ctx.parties.filter((p) => p.type === (isSupAging ? 'supplier' : 'customer'));
    const agingTotals = targetParties.reduce(
      (acc, p) => {
        const ag = agingByParty[p.id];
        acc.b0 += ag ? ag.current : p.balance;
        acc.b31 += ag ? ag.d31_60 : 0;
        acc.b61 += ag ? ag.d61_90 : 0;
        acc.b90 += ag ? ag.d90_plus : 0;
        return acc;
      },
      { b0: 0, b31: 0, b61: 0, b90: 0 },
    );

    if (sc === 'ORV-027') {
      const debtParties = targetParties.filter((p) => Number(p.balance || 0) > 0.005);
      const filteredDebtParties = debtParties.filter((p) => {
        const ag = agingByParty[p.id];
        const b31 = ag ? ag.d31_60 : 0;
        const b61 = ag ? ag.d61_90 : 0;
        const b90 = ag ? ag.d90_plus : 0;
        if (custDebtBucketFilter === 'overdue30' && b31 + b61 + b90 <= 0.005) return false;
        if (custDebtBucketFilter === 'critical90' && b90 <= 0.005) return false;
        if (custDebtBucketFilter === 'current' && b31 + b61 + b90 > 0.005) return false;
        if (custDebtSearch.trim()) {
          const q = custDebtSearch.trim().toLowerCase();
          return (
            p.name.toLowerCase().includes(q) ||
            (p.shop_name || '').toLowerCase().includes(q) ||
            (p.group_name || '').toLowerCase().includes(q) ||
            (p.phone || '').toLowerCase().includes(q)
          );
        }
        return true;
      });
      const totalDebtSum = filteredDebtParties.reduce((s, p) => s + Number(p.balance || 0), 0);
      const activeDebtFilterCount = custDebtBucketFilter !== 'all' ? 1 : 0;

      return (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5" data-testid="customer-debts-view">
          {/* Top Fixed Header */}
          <div className="shrink-0 space-y-2.5">
            <div className="px-0.5">
              <h1 className="text-[18px] font-extrabold text-[var(--tx)] leading-tight truncate">
                ديون العملاء
              </h1>
              <p className="text-[13px] font-semibold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                {filteredDebtParties.length} عميل · {formatMoney(totalDebtSum, curr, ctx.lang)}
              </p>
            </div>

            <div className="flex items-center gap-2 min-w-0">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  value={custDebtSearch}
                  onChange={(e) => setCustDebtSearch(e.target.value)}
                  placeholder="بحث باسم العميل أو المجموعة..."
                  className={`${inputCls} min-h-[42px] py-2 ps-9 pe-9 text-[13.5px] bg-[var(--card)]`}
                />
                {custDebtSearch && (
                  <button
                    type="button"
                    aria-label="مسح البحث"
                    onClick={() => setCustDebtSearch('')}
                    className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <button
                type="button"
                data-testid="customer-debts-filter-btn"
                onClick={() => setCustDebtFilterOpen(true)}
                className={`min-h-[42px] px-3 rounded-[var(--r-control)] border text-[13px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                  activeDebtFilterCount > 0
                    ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                    : 'bg-[var(--card)] border-[var(--bd)] text-[var(--tx)] hover:border-[var(--pri)]/45'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>تصفية</span>
                {activeDebtFilterCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--pri)] text-[var(--onpri)] text-[11px] font-extrabold inline-flex items-center justify-center tabular-nums">
                    {activeDebtFilterCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Independent Scrollable List */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5">
            {filteredDebtParties.length === 0 ? (
              <EmptyState text="لا توجد ديون مطابقة حالياً." />
            ) : (
              <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
                {filteredDebtParties.map((p) => {
                  const ag = agingByParty[p.id];
                  const b0_30 = ag ? ag.current : p.balance;
                  const b31_60 = ag ? ag.d31_60 : 0;
                  const b61_90 = ag ? ag.d61_90 : 0;
                  const b90_plus = ag ? ag.d90_plus : 0;
                  const hasActions = ctx.can('ORV-028', 'edit') || p.balance > 0 || (ctx.can('ORV-029', 'edit') && p.balance > 0);
                  return (
                    <div key={p.id} className="px-3.5 py-3 space-y-2">
                      <div
                        onClick={() => {
                          setSelectedPartyId(p.id);
                          ctx.go('ORV-024', { partyId: p.id });
                        }}
                        className="flex items-center justify-between gap-2.5 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-[15.5px] leading-snug text-[var(--text)] truncate">{p.shop_name || p.name}</div>
                          <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 tabular-nums">
                            {p.group_name || 'عام'} · الحد {formatNum(p.credit_limit)}
                          </div>
                        </div>
                        <div className="text-end tabular-nums font-extrabold text-[15.5px] text-[var(--brand)] shrink-0 amt">
                          {formatMoney(p.balance, curr, ctx.lang)}
                        </div>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5 text-[12px] tabular-nums bg-[var(--surface-2)] rounded-[var(--r-tile)] px-2 py-1.5 text-center">
                        <div>
                          <span className="text-[var(--text-muted)] font-medium block text-[11.5px]">0-30</span>
                          <span className="font-bold text-[var(--text)]">{formatNum(b0_30)}</span>
                        </div>
                        <div>
                          <span className="text-[var(--text-muted)] font-medium block text-[11.5px]">31-60</span>
                          <span className={`font-bold ${b31_60 > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>{formatNum(b31_60)}</span>
                        </div>
                        <div>
                          <span className="text-[var(--text-muted)] font-medium block text-[11.5px]">61-90</span>
                          <span className={`font-bold ${b61_90 > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>{formatNum(b61_90)}</span>
                        </div>
                        <div>
                          <span className="text-[var(--text-muted)] font-medium block text-[11.5px]">+90</span>
                          <span className={`font-bold ${b90_plus > 0 ? 'text-[var(--expense)]' : 'text-[var(--text-muted)]'}`}>{formatNum(b90_plus)}</span>
                        </div>
                      </div>
                      {hasActions && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {p.balance > 0 && (
                            <button
                              type="button"
                              onClick={() => openDebtReminder(p)}
                              className={`${btnSecondary} min-h-[40px] px-3 py-1 text-[13px]`}
                            >
                              <MessageCircle className="w-4 h-4 text-[var(--income)]" />
                              <span>واتساب</span>
                            </button>
                          )}
                          {ctx.can('ORV-028', 'edit') && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditingCreditParty({
                                  id: p.id,
                                  name: p.shop_name || p.name,
                                  group: p.group_name || 'عام',
                                  creditLimit: p.credit_limit,
                                })
                              }
                              className={`${btnSecondary} flex-1 min-h-[40px] px-3 py-1 text-[13px]`}
                            >
                              <Edit3 className="w-4 h-4" />
                              <span>الائتمان</span>
                            </button>
                          )}
                          {ctx.can('ORV-029', 'edit') && p.balance > 0 && (
                            <button
                              type="button"
                              disabled={Boolean(allocBusyId)}
                              onClick={async () => {
                                if (allocBusyId) return;
                                setAllocBusyId(p.id);
                                try {
                                  const res = await apiFetch<{ allocatedCount: number }>(`/api/parties/${p.id}/auto-allocate`, { method: 'POST' });
                                  await ctx.refreshAll();
                                  ctx.notify(`تمت تسوية ${res.allocatedCount} فاتورة بنظام FIFO`, 'ok');
                                } catch (err) {
                                  ctx.notify(err instanceof Error ? err.message : 'تعذر التخصيص', 'err');
                                } finally {
                                  setAllocBusyId(null);
                                }
                              }}
                              className={`${btnEmerald} flex-1 min-h-[40px] px-3 py-1 text-[13px] disabled:opacity-50`}
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              <span>{allocBusyId === p.id ? 'جاري...' : 'تسوية FIFO'}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Fixed Primary CTA Above Bottom Bar */}
          {ctx.can('ORV-026', 'add') && (
            <div className="shrink-0 pt-1">
              <button
                type="button"
                data-testid="debts-new-receipt-btn"
                onClick={() => {
                  const firstId = filteredDebtParties[0]?.id || targetParties[0]?.id || '';
                  if (!firstId) {
                    ctx.notify('لا يوجد عملاء مسجلون بعد.', 'warn');
                    return;
                  }
                  openCustomerReceiptSheet(firstId);
                }}
                className={`${btnPrimary} w-full min-h-[48px] text-[14.5px] font-extrabold shadow-[var(--shadow-md)]`}
              >
                <Receipt className="w-4 h-4" />
                <span>سند قبض</span>
              </button>
            </div>
          )}

          {/* Aging Filter & Totals BottomSheet */}
          <BottomSheet
            open={custDebtFilterOpen}
            onClose={() => setCustDebtFilterOpen(false)}
            title="تصفية وأعمار الديون"
            footer={
              <div className="w-full flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCustDebtBucketFilter('all')}
                  className={btnSecondary}
                >
                  إعادة تعيين
                </button>
                <button
                  type="button"
                  onClick={() => setCustDebtFilterOpen(false)}
                  className={`${btnPrimary} flex-1`}
                >
                  تطبيق
                </button>
              </div>
            }
          >
            <div className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)]">
                  <div className="text-[11.5px] font-semibold text-[var(--mu)]">جاري (0-30 يوم)</div>
                  <div className="text-[15px] font-extrabold tabular-nums text-[var(--brand)] mt-0.5 amt">{formatMoney(agingTotals.b0, curr, ctx.lang)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)]">
                  <div className="text-[11.5px] font-semibold text-[var(--mu)]">متأخر (31-60)</div>
                  <div className={`text-[15px] font-extrabold tabular-nums mt-0.5 amt ${agingTotals.b31 > 0 ? 'text-[var(--warning)]' : 'text-[var(--tx)]'}`}>{formatMoney(agingTotals.b31, curr, ctx.lang)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)]">
                  <div className="text-[11.5px] font-semibold text-[var(--mu)]">متأخر (61-90)</div>
                  <div className={`text-[15px] font-extrabold tabular-nums mt-0.5 amt ${agingTotals.b61 > 0 ? 'text-[var(--warning)]' : 'text-[var(--tx)]'}`}>{formatMoney(agingTotals.b61, curr, ctx.lang)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)]">
                  <div className="text-[11.5px] font-semibold text-[var(--mu)]">حرج (+90 يوم)</div>
                  <div className={`text-[15px] font-extrabold tabular-nums mt-0.5 amt ${agingTotals.b90 > 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>{formatMoney(agingTotals.b90, curr, ctx.lang)}</div>
                </div>
              </div>

              <div>
                <div className="text-[12px] font-bold text-[var(--mu)] mb-1.5">فئة التأخير</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { k: 'all', l: 'الكل' },
                    { k: 'current', l: 'جاري (0-30)' },
                    { k: 'overdue30', l: 'متأخر (+30 يوم)' },
                    { k: 'critical90', l: 'حرج (+90 يوم)' },
                  ].map((st) => (
                    <button
                      key={st.k}
                      type="button"
                      onClick={() => setCustDebtBucketFilter(st.k as typeof custDebtBucketFilter)}
                      className={`min-h-[38px] px-2 rounded-xl text-[12.5px] font-bold cursor-pointer transition-colors whitespace-nowrap truncate ${
                        custDebtBucketFilter === st.k
                          ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold shadow-[var(--shadow-sm)]'
                          : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--bd)]/60'
                      }`}
                    >
                      {st.l}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </BottomSheet>

          {/* Edit Customer Credit Group Sheet */}
          <BottomSheet
            open={Boolean(editingCreditParty)}
            title={`تعديل المجموعة والائتمان: ${editingCreditParty?.name || ''}`}
            onClose={() => setEditingCreditParty(null)}
            footer={
              <>
                <button type="button" onClick={() => setEditingCreditParty(null)} className={btnSecondary}>إلغاء</button>
                <button
                  type="button"
                  disabled={creditSaving}
                  onClick={async () => {
                    if (!editingCreditParty || creditSaving) return;
                    const orig = ctx.parties.find((x) => x.id === editingCreditParty.id);
                    if (!orig) return;
                    if (!Number.isFinite(editingCreditParty.creditLimit) || editingCreditParty.creditLimit < 0) {
                      ctx.notify('الحد الائتماني يجب أن يكون صفراً أو رقماً موجباً.', 'warn');
                      return;
                    }
                    setCreditSaving(true);
                    try {
                      const res = await apiFetch<{ queuedOffline?: boolean }>('/api/parties', {
                        method: 'POST',
                        tenantId: ctx.user.tenantId,
                        userId: ctx.user.id,
                        offlineLabel: `تعديل مجموعة/ائتمان العميل: ${orig.name}`,
                        body: JSON.stringify({
                          id: orig.id,
                          _baseSnapshot: {
                            creditLimit: Number(orig.credit_limit || 0),
                            groupName: orig.group_name || '',
                          },
                          creditLimit: editingCreditParty.creditLimit,
                          groupName: editingCreditParty.group.trim() || 'عام',
                        }),
                      });
                      setEditingCreditParty(null);
                      await ctx.refreshAll();
                      ctx.notify(
                        res.queuedOffline
                          ? 'تم حفظ التعديل محلياً دون إنترنت وسيُزامن تلقائياً عند توفر الشبكة'
                          : 'تم تحديث المجموعة والحد الائتماني',
                        res.queuedOffline ? 'warn' : 'ok',
                      );
                    } catch (err) {
                      ctx.notify(err instanceof Error ? err.message : 'تعذر الحفظ', 'err');
                    } finally {
                      setCreditSaving(false);
                    }
                  }}
                  className={`${btnPrimary} disabled:opacity-50`}
                >
                  {creditSaving ? 'جاري الحفظ...' : 'حفظ التعديل'}
                </button>
              </>
            }
          >
            {editingCreditParty && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">المجموعة</label>
                  <input
                    className={inputCls}
                    value={editingCreditParty.group}
                    onChange={(e) => setEditingCreditParty({ ...editingCreditParty, group: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">الحد الائتماني</label>
                  <input
                    type="number"
                    className={`${inputCls} font-mono-num`}
                    value={editingCreditParty.creditLimit}
                    onChange={(e) => setEditingCreditParty({ ...editingCreditParty, creditLimit: Number(e.target.value) })}
                  />
                </div>
              </div>
            )}
          </BottomSheet>

          <BottomSheet
            open={quickReceiptOpen}
            title="سند قبض سريع"
            onClose={() => setQuickReceiptOpen(false)}
            footer={
              <>
                <button type="button" onClick={() => setQuickReceiptOpen(false)} className={btnSecondary}>إلغاء</button>
                <button type="button" disabled={vSubmitting} onClick={() => saveVoucher(false, () => setQuickReceiptOpen(false))} className={`${btnEmerald} disabled:opacity-50`}>
                  {vSubmitting ? 'جاري الحفظ...' : 'اعتماد القبض'}
                </button>
              </>
            }
          >
            {renderVoucherFields(false)}
          </BottomSheet>
          {sharedSheets}
        </div>
      );
    }

    if (sc === 'ORV-035') {
      const debtSuppliers = targetParties.filter((p) => Number(p.balance || 0) > 0.005);
      const filteredSupDebts = debtSuppliers.filter((p) => {
        const ag = agingByParty[p.id];
        const b31 = ag ? ag.d31_60 : 0;
        const b61 = ag ? ag.d61_90 : 0;
        const b90 = ag ? ag.d90_plus : 0;
        if (supDebtBucketFilter === 'overdue30' && b31 + b61 + b90 <= 0.005) return false;
        if (supDebtBucketFilter === 'critical90' && b90 <= 0.005) return false;
        if (supDebtBucketFilter === 'current' && b31 + b61 + b90 > 0.005) return false;
        if (supDebtSearch.trim()) {
          const q = supDebtSearch.trim().toLowerCase();
          return (
            p.name.toLowerCase().includes(q) ||
            (p.shop_name || '').toLowerCase().includes(q) ||
            (p.phone || '').toLowerCase().includes(q)
          );
        }
        return true;
      });
      const totalSupDebtFiltered = filteredSupDebts.reduce((s, p) => s + Number(p.balance || 0), 0);
      const activeSupDebtFilters = supDebtBucketFilter !== 'all' ? 1 : 0;

      return (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5" data-testid="suppliers-debts-view">
          {/* Top Fixed Header: Title, Summary Line, Search + Filter */}
          <div className="shrink-0 space-y-2.5">
            <div className="flex items-start justify-between gap-2 px-0.5">
              <div className="min-w-0 flex-1">
                <h1 className="text-[18px] font-extrabold text-[var(--tx)] leading-tight truncate">
                  ديون الموردين
                </h1>
                <p className="text-[13px] font-semibold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                  {filteredSupDebts.length} مورد · {formatMoney(totalSupDebtFiltered, curr, ctx.lang)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 min-w-0">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  value={supDebtSearch}
                  onChange={(e) => setSupDebtSearch(e.target.value)}
                  placeholder="بحث بالمورد أو الجوال..."
                  className={`${inputCls} min-h-[42px] py-2 ps-9 pe-9 text-[13.5px] bg-[var(--card)]`}
                />
                {supDebtSearch && (
                  <button
                    type="button"
                    aria-label="مسح البحث"
                    onClick={() => setSupDebtSearch('')}
                    className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <button
                type="button"
                data-testid="sup-debts-filter-btn"
                onClick={() => setSupDebtFilterOpen(true)}
                className={`min-h-[42px] px-3 rounded-[var(--r-control)] border text-[13px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                  activeSupDebtFilters > 0
                    ? 'bg-[var(--primary-soft)] border-[var(--pri)] text-[var(--pri)]'
                    : 'bg-[var(--card)] border-[var(--bd)] text-[var(--tx)] hover:border-[var(--pri)]/45'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>تصفية</span>
                {activeSupDebtFilters > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--pri)] text-[var(--onpri)] text-[11px] font-extrabold inline-flex items-center justify-center tabular-nums">
                    {activeSupDebtFilters}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Independent Scrollable List */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5 space-y-2">
            {agingLoading && (
              <div className="px-3 py-2 rounded-[var(--r-sm)] bg-[var(--surface-2)] text-[12px] font-semibold text-[var(--mu)]">
                جاري حساب أعمار مستحقات الموردين...
              </div>
            )}
            {agingError && (
              <div className="px-3 py-2 rounded-[var(--r-sm)] bg-[var(--expense-soft)] border border-[var(--expense)]/30 text-[12px] font-semibold text-[var(--expense)] flex items-center justify-between gap-2">
                <span>{agingError}</span>
                <button
                  type="button"
                  onClick={() => setAgingReloadNonce((n) => n + 1)}
                  className="underline font-bold cursor-pointer shrink-0"
                >
                  إعادة المحاولة
                </button>
              </div>
            )}
            {filteredSupDebts.length === 0 ? (
              <EmptyState text={debtSuppliers.length === 0 ? 'لا توجد مستحقات معلقة للموردين.' : 'لا توجد نتائج مطابقة للبحث.'} />
            ) : (
              <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
                {filteredSupDebts.map((p) => {
                  const ag = agingByParty[p.id];
                  const b0_30 = ag ? ag.current : p.balance;
                  const b31_60 = ag ? ag.d31_60 : 0;
                  const b61_90 = ag ? ag.d61_90 : 0;
                  const b90_plus = ag ? ag.d90_plus : 0;
                  const hasActions = ctx.can('ORV-034', 'add') || (ctx.can('ORV-029', 'edit') && p.balance > 0);
                  return (
                    <div key={p.id} className="px-3.5 py-3 space-y-2">
                      <div className="flex items-center justify-between gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPartyId(p.id);
                            setCustInvFilter('all');
                            ctx.go('ORV-032', { partyId: p.id });
                          }}
                          className="min-w-0 flex-1 text-start cursor-pointer"
                        >
                          <div className="font-bold text-[15.5px] leading-snug text-[var(--text)] truncate">
                            {p.name}
                            {Number(p.active ?? 1) === 0 && (
                              <span className="ms-1.5 text-[11.5px] font-semibold text-[var(--text-muted)]">· معطل</span>
                            )}
                          </div>
                          {p.phone && (
                            <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 tabular-nums truncate">
                              {p.phone}
                            </div>
                          )}
                        </button>
                        <div className="text-end tabular-nums font-extrabold text-[15.5px] text-[var(--brand)] shrink-0 amt">
                          {formatMoney(p.balance, curr, ctx.lang)}
                        </div>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5 text-[12px] tabular-nums bg-[var(--surface-2)] rounded-[var(--r-tile)] px-2 py-1.5 text-center">
                        <div>
                          <span className="text-[var(--text-muted)] font-medium block text-[11.5px]">0-30</span>
                          <span className="font-bold text-[var(--text)]">{formatNum(b0_30)}</span>
                        </div>
                        <div>
                          <span className="text-[var(--text-muted)] font-medium block text-[11.5px]">31-60</span>
                          <span className={`font-bold ${b31_60 > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>{formatNum(b31_60)}</span>
                        </div>
                        <div>
                          <span className="text-[var(--text-muted)] font-medium block text-[11.5px]">61-90</span>
                          <span className={`font-bold ${b61_90 > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>{formatNum(b61_90)}</span>
                        </div>
                        <div>
                          <span className="text-[var(--text-muted)] font-medium block text-[11.5px]">+90</span>
                          <span className={`font-bold ${b90_plus > 0 ? 'text-[var(--expense)]' : 'text-[var(--text-muted)]'}`}>{formatNum(b90_plus)}</span>
                        </div>
                      </div>
                      {hasActions && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {ctx.can('ORV-034', 'add') && (
                            <button
                              type="button"
                              onClick={() => openSupplierPaySheet(p.id)}
                              className={`${btnEmerald} flex-1 min-h-[40px] px-3 py-1 text-[13px]`}
                            >
                              <Receipt className="w-4 h-4" />
                              <span>سند دفع</span>
                            </button>
                          )}
                          {ctx.can('ORV-029', 'edit') && p.balance > 0 && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const res = await apiFetch<{ allocatedCount: number }>(`/api/parties/${p.id}/auto-allocate`, { method: 'POST' });
                                  await ctx.refreshAll();
                                  ctx.notify(`تمت تسوية ${res.allocatedCount} فاتورة بنظام FIFO`, 'ok');
                                } catch (err) {
                                  ctx.notify(err instanceof Error ? err.message : 'تعذر التخصيص', 'err');
                                }
                              }}
                              className={`${btnSecondary} flex-1 min-h-[40px] px-3 py-1 text-[13px]`}
                            >
                              <CheckCircle2 className="w-4 h-4 text-[var(--income)]" />
                              <span>تسوية FIFO</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Fixed Primary CTA Above Bottom Bar */}
          {ctx.can('ORV-034', 'add') && (
            <div className="shrink-0 pt-1">
              <button
                type="button"
                data-testid="sup-debts-new-pay-btn"
                onClick={() => openSupplierPaySheet(filteredSupDebts[0]?.id || targetParties[0]?.id || '')}
                className={`${btnPrimary} w-full min-h-[48px] text-[14.5px] font-extrabold shadow-[var(--shadow-md)]`}
              >
                <Receipt className="w-4 h-4" />
                <span>سند دفع</span>
              </button>
            </div>
          )}

          {/* Supplier Aging Filter & Totals BottomSheet */}
          <BottomSheet
            open={supDebtFilterOpen}
            onClose={() => setSupDebtFilterOpen(false)}
            title="تصفية وأعمار ديون الموردين"
            footer={
              <div className="w-full flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSupDebtBucketFilter('all')}
                  className={btnSecondary}
                >
                  إعادة تعيين
                </button>
                <button
                  type="button"
                  onClick={() => setSupDebtFilterOpen(false)}
                  className={`${btnPrimary} flex-1`}
                >
                  تطبيق
                </button>
              </div>
            }
          >
            <div className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)]">
                  <div className="text-[11.5px] font-semibold text-[var(--mu)]">جاري (0-30 يوم)</div>
                  <div className="text-[15px] font-extrabold tabular-nums text-[var(--brand)] mt-0.5 amt">{formatMoney(agingTotals.b0, curr, ctx.lang)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)]">
                  <div className="text-[11.5px] font-semibold text-[var(--mu)]">متأخر (31-60)</div>
                  <div className={`text-[15px] font-extrabold tabular-nums mt-0.5 amt ${agingTotals.b31 > 0 ? 'text-[var(--warning)]' : 'text-[var(--tx)]'}`}>{formatMoney(agingTotals.b31, curr, ctx.lang)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)]">
                  <div className="text-[11.5px] font-semibold text-[var(--mu)]">متأخر (61-90)</div>
                  <div className={`text-[15px] font-extrabold tabular-nums mt-0.5 amt ${agingTotals.b61 > 0 ? 'text-[var(--warning)]' : 'text-[var(--tx)]'}`}>{formatMoney(agingTotals.b61, curr, ctx.lang)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--bd)]">
                  <div className="text-[11.5px] font-semibold text-[var(--mu)]">حرج (+90 يوم)</div>
                  <div className={`text-[15px] font-extrabold tabular-nums mt-0.5 amt ${agingTotals.b90 > 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>{formatMoney(agingTotals.b90, curr, ctx.lang)}</div>
                </div>
              </div>

              <div>
                <div className="text-[12px] font-bold text-[var(--mu)] mb-1.5">فئة التأخير</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { k: 'all', l: 'الكل' },
                    { k: 'current', l: 'جاري (0-30)' },
                    { k: 'overdue30', l: 'متأخر (+30 يوم)' },
                    { k: 'critical90', l: 'حرج (+90 يوم)' },
                  ].map((st) => (
                    <button
                      key={st.k}
                      type="button"
                      onClick={() => setSupDebtBucketFilter(st.k as typeof supDebtBucketFilter)}
                      className={`min-h-[38px] px-2 rounded-xl text-[12.5px] font-bold cursor-pointer transition-colors whitespace-nowrap truncate ${
                        supDebtBucketFilter === st.k
                          ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold shadow-[var(--shadow-sm)]'
                          : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--bd)]/60'
                      }`}
                    >
                      {st.l}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </BottomSheet>

          <BottomSheet
            open={quickPayOpen}
            title="سند دفع"
            onClose={() => setQuickPayOpen(false)}
            footer={
              <>
                <button type="button" onClick={() => setQuickPayOpen(false)} className={btnSecondary}>إلغاء</button>
                <button
                  type="button"
                  disabled={vSubmitting}
                  onClick={() => saveVoucher(true, () => setQuickPayOpen(false))}
                  className={`${btnEmerald} disabled:opacity-50`}
                >
                  {vSubmitting ? 'جاري الحفظ...' : 'اعتماد سند الدفع'}
                </button>
              </>
            }
          >
            {renderVoucherFields(true)}
          </BottomSheet>
          {sharedSheets}
        </div>
      );
    }

    const creditQ = creditSearch.trim().toLowerCase();
    const filteredCreditParties = targetParties.filter((p) => {
      const bal = Number(p.balance || 0);
      const lim = Number(p.credit_limit || 0);
      if (creditFilter === 'debt' && bal <= 0.005) return false;
      if (creditFilter === 'over' && !(lim > 0 && bal > lim + 0.005)) return false;
      if (!creditQ) return true;
      return `${p.name} ${p.shop_name || ''} ${p.group_name || ''} ${p.phone || ''}`.toLowerCase().includes(creditQ);
    });
    const overLimitCount = targetParties.filter((p) => Number(p.credit_limit || 0) > 0 && Number(p.balance || 0) > Number(p.credit_limit || 0) + 0.005).length;

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            !isSupAging && ctx.can('ORV-026', 'add') ? (
              <button
                type="button"
                onClick={() => {
                  const firstId = filteredCreditParties[0]?.id || targetParties[0]?.id || '';
                  if (!firstId) {
                    ctx.notify('لا يوجد عملاء مسجلون بعد.', 'warn');
                    return;
                  }
                  openCustomerReceiptSheet(firstId);
                }}
                className={btnEmerald}
              >
                <Receipt className="w-4 h-4" />
                <span>سند قبض</span>
              </button>
            ) : undefined
          }
        />

        {/* Search & Filter */}
        <div className="space-y-2">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              value={creditSearch}
              onChange={(e) => setCreditSearch(e.target.value)}
              placeholder={isSupAging ? 'بحث باسم المورد أو المجموعة...' : 'بحث باسم العميل أو المجموعة...'}
              className={`${inputCls} min-h-[42px] py-2 ps-9 pe-9 text-[13.5px] bg-[var(--card)]`}
            />
            {creditSearch && (
              <button
                type="button"
                aria-label="مسح البحث"
                onClick={() => setCreditSearch('')}
                className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 end-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { k: 'all', l: `الكل (${targetParties.length})` },
                { k: 'debt', l: 'عليهم رصيد' },
                ...(!isSupAging ? [{ k: 'over', l: `تجاوز الحد (${overLimitCount})` }] : []),
              ] as Array<{ k: 'all' | 'debt' | 'over'; l: string }>
            ).map((opt) => (
              <button
                key={opt.k}
                type="button"
                onClick={() => setCreditFilter(opt.k)}
                className={`min-h-[36px] px-3 rounded-full text-[12px] font-bold border transition cursor-pointer ${
                  creditFilter === opt.k
                    ? 'bg-[var(--brand)] text-white border-[var(--brand)]'
                    : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)]'
                }`}
              >
                {opt.l}
              </button>
            ))}
          </div>
        </div>

        {/* Aging Summary Buckets */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className={`${cardCls} p-3`}>
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">جاري (0-30 يوم)</div>
            <div className="text-[16.5px] font-extrabold tabular-nums text-[var(--brand)] mt-0.5 amt">{formatMoney(agingTotals.b0, curr, ctx.lang)}</div>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">متأخر (31-60)</div>
            <div className={`text-[16.5px] font-extrabold tabular-nums mt-0.5 amt ${agingTotals.b31 > 0 ? 'text-[var(--warning)]' : 'text-[var(--text)]'}`}>{formatMoney(agingTotals.b31, curr, ctx.lang)}</div>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">متأخر (61-90)</div>
            <div className={`text-[16.5px] font-extrabold tabular-nums mt-0.5 amt ${agingTotals.b61 > 0 ? 'text-[var(--warning)]' : 'text-[var(--text)]'}`}>{formatMoney(agingTotals.b61, curr, ctx.lang)}</div>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">حرج (+90 يوم)</div>
            <div className={`text-[16.5px] font-extrabold tabular-nums mt-0.5 amt ${agingTotals.b90 > 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>{formatMoney(agingTotals.b90, curr, ctx.lang)}</div>
          </div>
        </div>

        {/* Horizontal Inset Grouped Aging List */}
        {filteredCreditParties.length > 0 ? (
          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {filteredCreditParties.map((p) => {
              const ag = agingByParty[p.id];
              const b0_30 = ag ? ag.current : p.balance;
              const b31_60 = ag ? ag.d31_60 : 0;
              const b61_90 = ag ? ag.d61_90 : 0;
              const b90_plus = ag ? ag.d90_plus : 0;
              const hasActions = (!isSupAging && (ctx.can('ORV-028', 'edit') || p.balance > 0)) || (ctx.can('ORV-029', 'edit') && p.balance > 0);
              return (
                <div key={p.id} className="px-3.5 py-3 space-y-2">
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="font-bold text-[15.5px] leading-snug text-[var(--text)] truncate">{p.shop_name || p.name}</div>
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 tabular-nums">
                        {p.group_name || 'عام'} · الحد {formatNum(p.credit_limit)}
                      </div>
                    </div>
                    <div className="text-end tabular-nums font-extrabold text-[15.5px] text-[var(--brand)] shrink-0 amt">
                      {formatMoney(p.balance, curr, ctx.lang)}
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 text-[12px] tabular-nums bg-[var(--surface-2)] rounded-[var(--r-tile)] px-2 py-1.5 text-center">
                    <div>
                      <span className="text-[var(--text-muted)] font-medium block text-[11.5px]">0-30</span>
                      <span className="font-bold text-[var(--text)]">{formatNum(b0_30)}</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] font-medium block text-[11.5px]">31-60</span>
                      <span className={`font-bold ${b31_60 > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>{formatNum(b31_60)}</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] font-medium block text-[11.5px]">61-90</span>
                      <span className={`font-bold ${b61_90 > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>{formatNum(b61_90)}</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] font-medium block text-[11.5px]">+90</span>
                      <span className={`font-bold ${b90_plus > 0 ? 'text-[var(--expense)]' : 'text-[var(--text-muted)]'}`}>{formatNum(b90_plus)}</span>
                    </div>
                  </div>
                  {hasActions && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {!isSupAging && p.balance > 0 && (
                        <button
                          type="button"
                          onClick={() => openDebtReminder(p)}
                          className={`${btnSecondary} min-h-[40px] px-3 py-1 text-[13px]`}
                        >
                          <MessageCircle className="w-4 h-4 text-[var(--income)]" />
                          <span>واتساب</span>
                        </button>
                      )}
                      {!isSupAging && ctx.can('ORV-028', 'edit') && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditingCreditParty({
                              id: p.id,
                              name: p.shop_name || p.name,
                              group: p.group_name || 'عام',
                              creditLimit: p.credit_limit,
                            })
                          }
                          className={`${btnSecondary} flex-1 min-h-[40px] px-3 py-1 text-[13px]`}
                        >
                          <Edit3 className="w-4 h-4" />
                          <span>الائتمان</span>
                        </button>
                      )}
                      {ctx.can('ORV-029', 'edit') && p.balance > 0 && (
                        <button
                          type="button"
                          disabled={Boolean(allocBusyId)}
                          onClick={async () => {
                            if (allocBusyId) return;
                            setAllocBusyId(p.id);
                            try {
                              const res = await apiFetch<{ allocatedCount: number }>(`/api/parties/${p.id}/auto-allocate`, { method: 'POST' });
                              await ctx.refreshAll();
                              ctx.notify(`تمت تسوية ${res.allocatedCount} فاتورة بنظام FIFO`, 'ok');
                            } catch (err) {
                              ctx.notify(err instanceof Error ? err.message : 'تعذر التخصيص', 'err');
                            } finally {
                              setAllocBusyId(null);
                            }
                          }}
                          className={`${btnEmerald} flex-1 min-h-[40px] px-3 py-1 text-[13px] disabled:opacity-50`}
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{allocBusyId === p.id ? 'جاري...' : 'تسوية FIFO'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState text="لا توجد أطراف مسجلة." />
        )}

        {/* Edit Customer Credit Group Sheet */}
        <BottomSheet
          open={Boolean(editingCreditParty)}
          title={`تعديل المجموعة والائتمان: ${editingCreditParty?.name || ''}`}
          onClose={() => setEditingCreditParty(null)}
          footer={
            <>
              <button type="button" onClick={() => setEditingCreditParty(null)} className={btnSecondary}>إلغاء</button>
              <button
                type="button"
                disabled={creditSaving}
                onClick={async () => {
                  if (!editingCreditParty || creditSaving) return;
                  const orig = ctx.parties.find((x) => x.id === editingCreditParty.id);
                  if (!orig) return;
                  if (!Number.isFinite(editingCreditParty.creditLimit) || editingCreditParty.creditLimit < 0) {
                    ctx.notify('الحد الائتماني يجب أن يكون صفراً أو رقماً موجباً.', 'warn');
                    return;
                  }
                  setCreditSaving(true);
                  try {
                    const res = await apiFetch<{ queuedOffline?: boolean }>('/api/parties', {
                      method: 'POST',
                      tenantId: ctx.user.tenantId,
                      userId: ctx.user.id,
                      offlineLabel: `تعديل مجموعة/ائتمان العميل: ${orig.name}`,
                      body: JSON.stringify({
                        id: orig.id,
                        _baseSnapshot: {
                          creditLimit: Number(orig.credit_limit || 0),
                          groupName: orig.group_name || '',
                        },
                        creditLimit: editingCreditParty.creditLimit,
                        groupName: editingCreditParty.group.trim() || 'عام',
                      }),
                    });
                    setEditingCreditParty(null);
                    await ctx.refreshAll();
                    ctx.notify(
                      res.queuedOffline
                        ? 'تم حفظ التعديل محلياً دون إنترنت وسيُزامن تلقائياً عند توفر الشبكة'
                        : 'تم تحديث المجموعة والحد الائتماني',
                      res.queuedOffline ? 'warn' : 'ok',
                    );
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر الحفظ', 'err');
                  } finally {
                    setCreditSaving(false);
                  }
                }}
                className={`${btnPrimary} disabled:opacity-50`}
              >
                {creditSaving ? 'جاري الحفظ...' : 'حفظ التعديل'}
              </button>
            </>
          }
        >
          {editingCreditParty && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">المجموعة</label>
                <input
                  className={inputCls}
                  value={editingCreditParty.group}
                  onChange={(e) => setEditingCreditParty({ ...editingCreditParty, group: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">الحد الائتماني</label>
                <input
                  type="number"
                  className={`${inputCls} font-mono-num`}
                  value={editingCreditParty.creditLimit}
                  onChange={(e) => setEditingCreditParty({ ...editingCreditParty, creditLimit: Number(e.target.value) })}
                />
              </div>
            </div>
          )}
        </BottomSheet>

        <BottomSheet
          open={quickReceiptOpen}
          title="سند قبض سريع"
          onClose={() => setQuickReceiptOpen(false)}
          footer={
            <>
              <button type="button" onClick={() => setQuickReceiptOpen(false)} className={btnSecondary}>إلغاء</button>
              <button
                type="button"
                disabled={vSubmitting}
                onClick={() => saveVoucher(false, () => setQuickReceiptOpen(false))}
                className={`${btnEmerald} disabled:opacity-50`}
              >
                {vSubmitting ? 'جاري الحفظ...' : 'اعتماد القبض'}
              </button>
            </>
          }
        >
          {renderVoucherFields(false)}
        </BottomSheet>
        {sharedSheets}
      </div>
    );
  }

  // ==================== ORV-042..051 INVENTORY ====================
  if (sc === 'ORV-042' || sc === 'ORV-049' || sc === 'ORV-050' || sc === 'ORV-051') {
    const canSeeCost = canSeeItemCost;
    const totalStockValue = ctx.items.reduce((s, i) => s + Number(i.stockValue || 0), 0);
    const damagedCount = ctx.items.filter((i) => i.damagedQty > 0).length;
    const DirChevron = ctx.lang === 'en' ? ChevronRight : ChevronLeft;

    const getInvHubMeta = (code: string) => {
      switch (code) {
        case 'ORV-042':
          return {
            title: 'المنتجات',
            subtitle: `${ctx.items.length} منتج${canSeeCost ? ` · ${formatMoney(totalStockValue, curr, ctx.lang)}` : ''}`,
            icon: Boxes,
            toneCls: 'bg-[var(--brand-soft)] border-[var(--brand)]/25 text-[var(--brand)]',
          };
        case 'ORV-049':
          return {
            title: 'نواقص المخزون',
            subtitle: `${lowStockCount} صنف ناقص${trackExpiryEnabled && expiringCount > 0 ? ` · ${expiringCount} قريب الانتهاء` : ''}`,
            icon: AlertTriangle,
            toneCls:
              lowStockCount + expiringCount > 0
                ? 'bg-[var(--error-soft)] border-[var(--expense)]/25 text-[var(--expense)]'
                : 'bg-[var(--income-soft)] border-[var(--income)]/25 text-[var(--income)]',
          };
        case 'ORV-046':
          return {
            title: 'المخازن والمستودعات',
            subtitle: `${ctx.warehouses.length} مستودع`,
            icon: Warehouse,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--brand)]',
          };
        case 'ORV-044':
          return {
            title: 'حركة المنتج',
            subtitle: 'سجل الدخول والخروج والرصيد',
            icon: History,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--brand)]',
          };
        case 'ORV-048':
          return {
            title: 'صرف وتحويل المخزون',
            subtitle: 'تحويل الكميات بين المستودعات',
            icon: ArrowLeftRight,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--brand)]',
          };
        case 'ORV-050':
          return {
            title: 'المحجوز والتالف والمنتهي',
            subtitle: `${damagedCount} صنف به تالف معزول`,
            icon: Archive,
            toneCls: 'bg-[var(--error-soft)] border-[var(--expense)]/25 text-[var(--expense)]',
          };
        case 'ORV-045':
          return {
            title: 'التصنيفات والوحدات',
            subtitle: `${ctx.categories.length} تصنيف · ${ctx.units.length} وحدة`,
            icon: FolderTree,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
          };
        case 'ORV-047':
          return {
            title: 'الباركود والملصقات',
            subtitle: 'قراءة وطباعة ملصقات الباركود',
            icon: Barcode,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
          };
        case 'ORV-051':
          return {
            title: 'تقييم المخزون',
            subtitle: canSeeCost ? formatMoney(totalStockValue, curr, ctx.lang) : `${ctx.items.length} منتج`,
            icon: TrendingUp,
            toneCls: 'bg-[var(--income-soft)] border-[var(--income)]/25 text-[var(--income)]',
          };
        case 'ORV-102':
          return {
            title: 'تقرير المخزون والجرد',
            subtitle: 'ملخص وتحليلات المخزون',
            icon: FileBarChart2,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--brand)]',
          };
        default:
          return {
            title: getScreenDisplayName(code, ctx.lang),
            subtitle: '',
            icon: Package,
            toneCls: 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--tx)]',
          };
      }
    };

    if (sc === inventoryCfg.hubEntryScreen && ctx.screenParam?.inventoryHub === '1' && inventoryCfg.hasHub) {
      return (
        <div className="flex flex-col gap-3 pt-1" data-testid="inventory-hub-view">
          {inventoryCfg.visibleCodes.map((code) => {
            const meta = getInvHubMeta(code);
            const RowIcon = meta.icon;
            return (
              <button
                key={code}
                type="button"
                data-testid={`inventory-hub-${code}`}
                onClick={() => ctx.go(code)}
                className={`${cardCls} w-full px-4 py-5 flex items-center justify-between gap-3.5 text-start cursor-pointer select-none active:scale-[0.99] active:border-[var(--pri)] hover:border-[var(--pri)]/45 transition-all`}
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <span className={`w-12 h-12 rounded-2xl border inline-flex items-center justify-center shrink-0 ${meta.toneCls}`}>
                    <RowIcon className="w-6 h-6" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[16.5px] font-extrabold text-[var(--tx)] leading-snug truncate">
                      {meta.title}
                    </div>
                    {meta.subtitle && (
                      <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums amt mt-0.5 truncate">
                        {meta.subtitle}
                      </div>
                    )}
                  </div>
                </div>
                <DirChevron className="w-5 h-5 text-[var(--mu)] shrink-0" />
              </button>
            );
          })}

          {sharedSheets}
        </div>
      );
    }

    const expiredOrSoonCount = trackExpiryEnabled
      ? ctx.items.filter((i) => !i.is_service && Boolean(i.expiry_date) && String(i.expiry_date) < todayStr).length
      : 0;
    const nonDamagedWarehouses = ctx.warehouses.filter((w) => w.kind !== 'damaged');
    const defaultIsolateWhId =
      (isolateWhId && nonDamagedWarehouses.some((w) => w.id === isolateWhId) ? isolateWhId : '') ||
      (ctx.settings.defaultWarehouseId && nonDamagedWarehouses.some((w) => w.id === ctx.settings.defaultWarehouseId)
        ? ctx.settings.defaultWarehouseId
        : nonDamagedWarehouses[0]?.id || '');
    const nonServiceItems = ctx.items.filter((i) => !i.is_service);
    const effectiveIsolateItemId = nonServiceItems.some((i) => i.id === moveItemId)
      ? moveItemId
      : nonServiceItems[0]?.id || '';
    const effectiveIsolateItem = nonServiceItems.find((i) => i.id === effectiveIsolateItemId) || null;
    const availForIsolate = effectiveIsolateItem
      ? Number(
          defaultIsolateWhId
            ? (effectiveIsolateItem.whStocks?.[defaultIsolateWhId] ?? effectiveIsolateItem.whQty)
            : effectiveIsolateItem.whQty,
        )
      : 0;

    const items = ctx.items
      .filter((it) => {
        const isExpired = trackExpiryEnabled && Boolean(it.expiry_date) && String(it.expiry_date) < todayStr;
        const isExpiredOrSoon = trackExpiryEnabled && Boolean(it.expiry_date) && String(it.expiry_date) <= soonExpiryCutoff;
        if (sc === 'ORV-049' && (it.is_service || it.stockQty > it.min_stock)) return false;
        if (sc === 'ORV-050') {
          if (it.is_service) return false;
          if (damagedFilter === 'damaged' && it.damagedQty <= 0) return false;
          else if (damagedFilter === 'expired' && !isExpired) return false;
          else if (damagedFilter === 'all' && it.damagedQty <= 0 && !isExpired) return false;
        }
        if (sc === 'ORV-051') {
          if (it.is_service) return false;
          if (valuationCatId !== 'ALL' && it.category_id !== valuationCatId) return false;
        }
        if (sc === 'ORV-042' && inventoryFilter === 'low' && (it.is_service || it.stockQty > it.min_stock)) return false;
        if (sc === 'ORV-042' && trackExpiryEnabled && inventoryFilter === 'expiring' && !isExpiredOrSoon) return false;
        if (sc === 'ORV-042' && inventoryFilter === 'service' && !it.is_service) return false;
        if (sc === 'ORV-042' && inventoryFilter === 'damaged' && it.damagedQty <= 0) return false;
        if (search.trim()) {
          const q = search.trim().toLowerCase();
          return it.name.toLowerCase().includes(q) || (it.barcode || '').toLowerCase().includes(q) || (it.sku || '').toLowerCase().includes(q);
        }
        return true;
      })
      .sort((a, b) => {
        if (sc !== 'ORV-051') return 0;
        if (valuationSort === 'value_desc') return (canSeeCost ? Number(b.stockValue || 0) - Number(a.stockValue || 0) : Number(b.stockQty * b.price) - Number(a.stockQty * a.price));
        if (valuationSort === 'value_asc') return (canSeeCost ? Number(a.stockValue || 0) - Number(b.stockValue || 0) : Number(a.stockQty * a.price) - Number(b.stockQty * b.price));
        if (valuationSort === 'qty_asc') return Number(a.stockQty || 0) - Number(b.stockQty || 0);
        return a.name.localeCompare(b.name, 'ar');
      });
    const inspectedItem = ctx.items.find((x) => x.id === selectedItemId);
    const hasActiveInvFilter =
      (sc === 'ORV-042' && inventoryFilter !== 'all') ||
      (sc === 'ORV-050' && damagedFilter !== 'all') ||
      (sc === 'ORV-051' && (valuationCatId !== 'ALL' || valuationSort !== 'value_desc'));
    const filteredStockValue = items.reduce((s, i) => s + Number(i.stockValue || 0), 0);
    const filteredRetailValue = items.reduce((s, i) => s + Number(i.stockQty || 0) * Number(i.price || 0), 0);
    const filteredUnitsTotal = items.reduce((s, i) => s + Math.max(0, Number(i.stockQty || 0)), 0);

    const summaryLine =
      sc === 'ORV-049'
        ? `${items.length} صنف ناقص${trackExpiryEnabled && expiringCount > 0 ? ` · ${expiringCount} قريب الانتهاء` : ''}`
        : sc === 'ORV-050'
          ? `${items.length} صنف (${damagedCount} تالف معزول${trackExpiryEnabled && expiredOrSoonCount > 0 ? ` · ${expiredOrSoonCount} منتهي` : ''})`
          : sc === 'ORV-051'
            ? `${items.length} صنف · ${formatNum(filteredUnitsTotal)} وحدة${canSeeCost ? ` · ${formatMoney(filteredStockValue, curr, ctx.lang)}` : ''}`
            : `${items.length} منتج${canSeeCost ? ` · ${formatMoney(totalStockValue, curr, ctx.lang)}` : ''}${lowStockCount > 0 ? ` · ${lowStockCount} ناقص` : ''}`;

    return (
      <div className="flex flex-col h-full min-h-0 gap-2.5" data-testid={`inventory-list-${sc}`}>
        {/* Compact single-line summary + actions */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-1">
          <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums amt truncate min-w-0">
            {summaryLine}
          </div>
          <button
            type="button"
            onClick={() => setInvMoreOpen(true)}
            className={`${btnSecondary} shrink-0 min-h-[36px] px-3 text-[12.5px] font-extrabold`}
          >
            <MoreHorizontal className="w-4 h-4 text-[var(--brand)]" />
            <span>المزيد</span>
          </button>
        </div>

        {/* Valuation KPI bar (ORV-051) */}
        {sc === 'ORV-051' && (
          <div className={`${cardCls} shrink-0 grid ${canSeeCost ? 'grid-cols-3' : 'grid-cols-2'} gap-2 p-2.5 text-center`}>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-[var(--text-muted)]">إجمالي الوحدات</div>
              <div className="text-[15px] font-extrabold tabular-nums text-[var(--text)] mt-0.5 truncate">{formatNum(filteredUnitsTotal)}</div>
            </div>
            {canSeeCost && (
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-[var(--text-muted)]">قيمة التكلفة</div>
                <div className="text-[14px] font-extrabold tabular-nums text-[var(--brand)] mt-0.5 truncate amt">{formatMoney(filteredStockValue, curr, ctx.lang)}</div>
              </div>
            )}
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-[var(--text-muted)]">القيمة البيعية</div>
              <div className="text-[14px] font-extrabold tabular-nums text-[var(--income)] mt-0.5 truncate amt">{formatMoney(filteredRetailValue, curr, ctx.lang)}</div>
            </div>
          </div>
        )}

        {/* Search + Barcode + Filter Sheet Trigger */}
        <div className="shrink-0 flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم المنتج أو الباركود..."
              className={`${inputCls} min-h-[44px] py-1.5 ps-9 pe-9 text-[14.5px]`}
            />
            {search && (
              <button
                type="button"
                aria-label="مسح البحث"
                onClick={() => setSearch('')}
                className="w-8 h-8 inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-2)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setScanMode('inventory_search')}
            title="مسح باركود للبحث"
            className={`${btnSecondary} shrink-0 min-h-[44px] px-3`}
          >
            <ScanBarcode className="w-5 h-5 text-[var(--brand)]" />
          </button>
          <button
            type="button"
            onClick={() => setInvFilterOpen(true)}
            aria-label="تصفية"
            className={`shrink-0 min-h-[44px] px-3 rounded-[var(--r-btn)] border inline-flex items-center gap-1.5 text-[13px] font-extrabold cursor-pointer transition-colors ${
              hasActiveInvFilter
                ? 'bg-[var(--brand-soft)] border-[var(--brand)] text-[var(--brand)]'
                : 'bg-[var(--card)] border-[var(--bd)] text-[var(--tx)]'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>تصفية</span>
          </button>
        </div>

        {/* Independent Scrollable Product List */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5">
          {items.length > 0 ? (
            <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
              {items.map((it) => {
                const isLow = !it.is_service && it.stockQty <= it.min_stock;
                const isExpired = trackExpiryEnabled && Boolean(it.expiry_date) && String(it.expiry_date) < todayStr;
                const isExpiringSoon = trackExpiryEnabled && Boolean(it.expiry_date) && !isExpired && String(it.expiry_date) <= soonExpiryCutoff;
                return (
                  <div
                    key={it.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setSelectedItemId(it.id);
                      setItemMovesOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedItemId(it.id);
                        setItemMovesOpen(true);
                      }
                    }}
                    className="px-3.5 py-3 flex items-center justify-between gap-2.5 cursor-pointer active:bg-[var(--surface-2)]/70 hover:bg-[var(--surface-2)]/35 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      {it.image_data ? (
                        <img src={it.image_data} alt={it.name} className="w-11 h-11 rounded-xl object-cover border border-[var(--border)] shrink-0" />
                      ) : (
                        <span className="w-11 h-11 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] text-[var(--brand)] inline-flex items-center justify-center shrink-0">
                          <Package className="w-5 h-5" />
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-extrabold text-[15.5px] text-[var(--text)] leading-snug truncate">{it.name}</span>
                          {isLow && (
                            <span className="px-1.5 py-0.5 rounded-md bg-[var(--error-soft)] text-[var(--expense)] text-[11px] font-extrabold shrink-0">
                              ناقص
                            </span>
                          )}
                          {isExpired && (
                            <span className="px-1.5 py-0.5 rounded-md bg-[var(--error-soft)] text-[var(--expense)] text-[11px] font-extrabold shrink-0">
                              منتهي
                            </span>
                          )}
                          {isExpiringSoon && (
                            <span className="px-1.5 py-0.5 rounded-md bg-[var(--warning-soft)] text-[var(--wa)] text-[11px] font-extrabold shrink-0">
                              قريب الانتهاء
                            </span>
                          )}
                          {sc === 'ORV-050' && it.damagedQty > 0 && (
                            <span className="px-1.5 py-0.5 rounded-md bg-[var(--error-soft)] text-[var(--expense)] text-[11px] font-extrabold shrink-0 tabular-nums">
                              تالف: {formatNum(it.damagedQty)}
                            </span>
                          )}
                        </div>
                        <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 tabular-nums truncate">
                          {it.barcode || 'بدون باركود'} · {it.is_service ? 'خدمة' : it.unit_name}
                          {it.pack_name ? ` (${it.pack_name} ×${it.unit_factor})` : ''}
                          {trackExpiryEnabled && it.expiry_date ? ` · انتهاء ${it.expiry_date}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className={`text-[15.5px] font-extrabold tabular-nums ${isLow ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
                        {it.is_service ? 'خدمي' : `${formatNum(it.stockQty)} ${it.unit_name || ''}`}
                      </div>
                      <div className="text-[13.5px] tabular-nums font-extrabold text-[var(--brand)] mt-0.5">
                        {sc === 'ORV-051' && canSeeCost ? formatMoney(it.stockValue, curr, ctx.lang) : formatMoney(it.price, curr, ctx.lang)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState
              text={
                sc === 'ORV-049'
                  ? 'لا توجد نواقص في المخزون حالياً.'
                  : sc === 'ORV-050'
                    ? 'لا توجد أصناف معزولة كتالف حالياً.'
                    : 'لا توجد منتجات مطابقة.'
              }
            />
          )}
        </div>

        {/* Fixed Bottom Primary Action above nav bar */}
        {((sc === 'ORV-050' && ctx.can('ORV-050', 'post')) || sc === 'ORV-051' || (sc !== 'ORV-050' && ctx.can('ORV-043', 'add'))) && (
          <div className="shrink-0 pt-1">
            {sc === 'ORV-050' ? (
              <button
                type="button"
                onClick={() => {
                  setIsolateError('');
                  if (!moveItemId || !nonServiceItems.some((i) => i.id === moveItemId)) {
                    setMoveItemId(nonServiceItems[0]?.id || '');
                  }
                  if (!isolateWhId && defaultIsolateWhId) {
                    setIsolateWhId(defaultIsolateWhId);
                  }
                  setIsolateSheetOpen(true);
                }}
                className={`${btnDanger} w-full min-h-[48px] text-[15px] font-extrabold`}
              >
                <ShieldAlert className="w-5 h-5" />
                <span>عزل تالف / منتهي</span>
              </button>
            ) : sc === 'ORV-051' ? (
              <button
                type="button"
                onClick={() => {
                  exportReportTablePDF({
                    filename: 'orvex-stock-valuation',
                    title: 'تقرير تقييم المخزون',
                    companyName: ctx.settings.commercialName || ctx.settings.name,
                    taxNo: ctx.settings.taxNo,
                    headers: canSeeCost
                      ? ['الصنف', 'الباركود', 'الكمية', 'متوسط التكلفة', 'قيمة التكلفة', 'القيمة البيعية']
                      : ['الصنف', 'الباركود', 'الكمية', 'سعر البيع', 'القيمة البيعية'],
                    rows: items.map((i) =>
                      canSeeCost
                        ? [
                            i.name,
                            i.barcode || '—',
                            formatNum(i.stockQty),
                            formatNum(i.cost),
                            formatMoney(i.stockValue, curr, ctx.lang),
                            formatMoney(Number(i.stockQty || 0) * Number(i.price || 0), curr, ctx.lang),
                          ]
                        : [
                            i.name,
                            i.barcode || '—',
                            formatNum(i.stockQty),
                            formatMoney(i.price, curr, ctx.lang),
                            formatMoney(Number(i.stockQty || 0) * Number(i.price || 0), curr, ctx.lang),
                          ],
                    ),
                    summaryPairs: [
                      { label: 'عدد الأصناف', value: String(items.length) },
                      { label: 'إجمالي الوحدات', value: formatNum(filteredUnitsTotal) },
                      ...(canSeeCost ? [{ label: 'إجمالي قيمة التكلفة', value: formatMoney(filteredStockValue, curr, ctx.lang) }] : []),
                      { label: 'إجمالي القيمة البيعية', value: formatMoney(filteredRetailValue, curr, ctx.lang) },
                    ],
                    lang: ctx.lang,
                  })
                    .then(() => ctx.notify('تم تصدير تقرير تقييم المخزون', 'ok'))
                    .catch((e) => ctx.notify(e instanceof Error ? e.message : 'تعذر تصدير تقرير التقييم', 'err'));
                }}
                className={`${btnPrimary} w-full min-h-[48px] text-[15px] font-extrabold`}
              >
                <FileText className="w-5 h-5" />
                <span>تصدير تقرير التقييم PDF</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openNewItemForm(true)}
                className={`${btnPrimary} w-full min-h-[48px] text-[15px] font-extrabold`}
              >
                <PackagePlus className="w-5 h-5" />
                <span>إضافة منتج</span>
              </button>
            )}
          </div>
        )}

        {/* Filter & KPI Totals Sheet */}
        <BottomSheet
          open={invFilterOpen}
          title="تصفية وملخص المخزون"
          subtitle={summaryLine}
          onClose={() => setInvFilterOpen(false)}
          footer={
            <button type="button" onClick={() => setInvFilterOpen(false)} className={`${btnPrimary} w-full`}>
              عرض النتائج ({items.length})
            </button>
          }
        >
          <div className="space-y-4">
            <div className={`${cardCls} grid ${canSeeCost ? 'grid-cols-3' : 'grid-cols-2'} divide-x divide-[var(--border)] text-center py-3 px-1`}>
              <div className="px-1.5">
                <div className="text-[12px] font-bold text-[var(--text-muted)]">المنتجات</div>
                <div className="text-[16.5px] font-extrabold tabular-nums text-[var(--text)] mt-0.5">{ctx.items.length}</div>
              </div>
              {canSeeCost && (
                <div className="px-1.5">
                  <div className="text-[12px] font-bold text-[var(--text-muted)]">التقييم</div>
                  <div className="text-[14.5px] font-extrabold tabular-nums text-[var(--brand)] mt-0.5 truncate amt">
                    {formatMoney(totalStockValue, curr, ctx.lang)}
                  </div>
                </div>
              )}
              <div className="px-1.5">
                <div className="text-[12px] font-bold text-[var(--text-muted)]">{trackExpiryEnabled ? 'ناقص / منتهي' : 'ناقص المخزون'}</div>
                <div className={`text-[16.5px] font-extrabold tabular-nums mt-0.5 ${lowStockCount + expiringCount > 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
                  {lowStockCount}
                  {trackExpiryEnabled && expiringCount > 0 ? ` / ${expiringCount}` : ''}
                </div>
              </div>
            </div>

            {sc === 'ORV-042' && (
              <div className="space-y-2">
                <div className="text-[12.5px] font-bold text-[var(--mu)]">عرض حسب الحالة</div>
                <div className="flex flex-wrap gap-2">
                  {[
                    { k: 'all', l: 'الكل' },
                    { k: 'low', l: `ناقص (${lowStockCount})` },
                    ...(trackExpiryEnabled ? [{ k: 'expiring', l: `منتهي / قريب (${expiringCount})` }] : []),
                    { k: 'damaged', l: `به تالف (${damagedCount})` },
                    { k: 'service', l: 'خدمات' },
                  ].map((f) => (
                    <button
                      key={f.k}
                      type="button"
                      onClick={() => setInventoryFilter(f.k as typeof inventoryFilter)}
                      className={`min-h-[40px] px-3.5 rounded-[12px] text-[13px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                        inventoryFilter === f.k
                          ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold'
                          : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--bd)]'
                      }`}
                    >
                      {f.l}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {sc === 'ORV-050' && (
              <div className="space-y-2">
                <div className="text-[12.5px] font-bold text-[var(--mu)]">عرض حسب الحالة</div>
                <div className="flex flex-wrap gap-2">
                  {[
                    { k: 'all', l: 'الكل' },
                    { k: 'damaged', l: `تالف معزول (${damagedCount})` },
                    ...(trackExpiryEnabled ? [{ k: 'expired', l: `منتهي الصلاحية (${expiredOrSoonCount})` }] : []),
                  ].map((f) => (
                    <button
                      key={f.k}
                      type="button"
                      onClick={() => setDamagedFilter(f.k as typeof damagedFilter)}
                      className={`min-h-[40px] px-3.5 rounded-[12px] text-[13px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                        damagedFilter === f.k
                          ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold'
                          : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--bd)]'
                      }`}
                    >
                      {f.l}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {sc === 'ORV-051' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-[12.5px] font-bold text-[var(--mu)] mb-1.5">التصنيف</label>
                  <select className={inputCls} value={valuationCatId} onChange={(e) => setValuationCatId(e.target.value)}>
                    <option value="ALL">جميع التصنيفات</option>
                    {ctx.categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[12.5px] font-bold text-[var(--mu)] mb-1.5">الترتيب</label>
                  <select className={inputCls} value={valuationSort} onChange={(e) => setValuationSort(e.target.value as typeof valuationSort)}>
                    <option value="value_desc">الأعلى قيمة أولاً</option>
                    <option value="value_asc">الأقل قيمة أولاً</option>
                    <option value="qty_asc">الأقل كمية أولاً</option>
                    <option value="name">أبجدياً بالاسم</option>
                  </select>
                </div>
              </div>
            )}
          </div>
        </BottomSheet>

        {/* Isolate Damaged / Expired Sheet (ORV-050) */}
        <BottomSheet
          open={isolateSheetOpen}
          title="عزل كمية تالفة / منتهية"
          subtitle="ترحيل إلى حساب المخزون التالف (1270)"
          onClose={() => {
            if (!isolateSubmitting) setIsolateSheetOpen(false);
          }}
          footer={
            <button
              type="button"
              disabled={
                isolateSubmitting ||
                !effectiveIsolateItemId ||
                !defaultIsolateWhId ||
                !Number.isFinite(moveQty) ||
                moveQty <= 0 ||
                moveQty > availForIsolate ||
                !moveReason.trim()
              }
              onClick={async () => {
                setIsolateError('');
                if (!effectiveIsolateItemId) {
                  setIsolateError('اختر صنفاً مخزنياً أولاً.');
                  return;
                }
                if (!defaultIsolateWhId) {
                  setIsolateError('اختر مستودع المصدر أولاً.');
                  return;
                }
                if (!Number.isFinite(moveQty) || moveQty <= 0) {
                  setIsolateError('أدخل كمية صحيحة أكبر من صفر.');
                  return;
                }
                if (moveQty > availForIsolate) {
                  setIsolateError(`الكمية المطلوبة (${formatNum(moveQty)}) تتجاوز المتاح بالمستودع (${formatNum(availForIsolate)}).`);
                  return;
                }
                if (!moveReason.trim()) {
                  setIsolateError('أدخل سبب العزل.');
                  return;
                }
                setIsolateSubmitting(true);
                try {
                  const res = await ctx.postDoc({
                    kind: 'isolate',
                    warehouseId: defaultIsolateWhId,
                    reason: moveReason.trim(),
                    lines: [{ itemId: effectiveIsolateItemId, loc: `wh:${defaultIsolateWhId}`, qty: moveQty }],
                  });
                  if (res?.error) {
                    setIsolateError(String(res.error));
                    ctx.notify(String(res.error), 'err');
                    return;
                  }
                  setIsolateSheetOpen(false);
                  setMoveQty(1);
                } catch (err) {
                  const msg = err instanceof Error ? err.message : 'فشل العزل';
                  setIsolateError(msg);
                  ctx.notify(msg, 'err');
                } finally {
                  setIsolateSubmitting(false);
                }
              }}
              className={`${btnDanger} w-full disabled:opacity-50`}
            >
              <ShieldAlert className="w-4 h-4" />
              <span>{isolateSubmitting ? 'جاري العزل...' : 'اعتماد عزل التالف'}</span>
            </button>
          }
        >
          <div className="space-y-3">
            {nonServiceItems.length === 0 ? (
              <EmptyState text="لا توجد أصناف مخزنية قابلة للعزل حالياً." />
            ) : (
              <>
                {nonDamagedWarehouses.length > 1 && (
                  <div>
                    <label className="block text-[12px] font-bold text-[var(--text-muted)] mb-1">مستودع المصدر</label>
                    <select className={inputCls} value={defaultIsolateWhId} onChange={(e) => { setIsolateWhId(e.target.value); setIsolateError(''); }}>
                      {nonDamagedWarehouses.map((w) => (
                        <option key={w.id} value={w.id}>{w.name}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-[12px] font-bold text-[var(--text-muted)] mb-1">الصنف</label>
                  <select className={inputCls} value={effectiveIsolateItemId} onChange={(e) => { setMoveItemId(e.target.value); setIsolateError(''); }}>
                    {nonServiceItems.map((i) => {
                      const avail = defaultIsolateWhId ? (i.whStocks?.[defaultIsolateWhId] ?? i.whQty) : i.whQty;
                      return (
                        <option key={i.id} value={i.id}>{i.name} (المتاح: {formatNum(avail)})</option>
                      );
                    })}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[12px] font-bold text-[var(--text-muted)] mb-1">
                      الكمية (المتاح: {formatNum(availForIsolate)})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      className={`${inputCls} tabular-nums`}
                      value={moveQty}
                      onChange={(e) => {
                        const parsed = Number(e.target.value);
                        setMoveQty(Number.isFinite(parsed) ? Math.max(0, parsed) : 0);
                        setIsolateError('');
                      }}
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-bold text-[var(--text-muted)] mb-1">السبب</label>
                    <input
                      className={inputCls}
                      value={moveReason}
                      placeholder="تالف / منتهي الصلاحية..."
                      onChange={(e) => {
                        setMoveReason(e.target.value);
                        setIsolateError('');
                      }}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {['تالف', 'منتهي الصلاحية', 'كسر بالمستودع', 'عيب مصنعي'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => { setMoveReason(preset); setIsolateError(''); }}
                      className={`px-2.5 py-1 rounded-lg text-[12px] font-bold border cursor-pointer ${
                        moveReason === preset
                          ? 'bg-[var(--error-soft)] border-[var(--expense)]/40 text-[var(--expense)]'
                          : 'bg-[var(--surface-2)] border-[var(--bd)] text-[var(--text-muted)]'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                {isolateError && (
                  <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--error-soft)] border border-[var(--er)]/25 text-[12px] font-bold text-[var(--er)]">
                    {isolateError}
                  </div>
                )}
              </>
            )}
          </div>
        </BottomSheet>

        {/* BottomSheet: Item Details & Documented Movements (ORV-044) */}
        <BottomSheet
          open={itemMovesOpen}
          title={inspectedItem?.name || 'تفاصيل المنتج'}
          subtitle={
            inspectedItem
              ? `${inspectedItem.barcode || 'بدون باركود'} · السعر ${formatMoney(inspectedItem.price, curr, ctx.lang)}${
                  canSeeCost ? ` · التكلفة ${formatMoney(inspectedItem.cost, curr, ctx.lang)}` : ''
                }`
              : undefined
          }
          onClose={() => setItemMovesOpen(false)}
          wide
          footer={
            inspectedItem ? (
              <div className="flex items-center gap-2 w-full">
                {ctx.can('ORV-043', 'edit') && (
                  <button
                    type="button"
                    onClick={() => {
                      setItemMovesOpen(false);
                      openEditItemForm(inspectedItem, true);
                    }}
                    className={`${btnPrimary} flex-1`}
                  >
                    <Edit3 className="w-4 h-4" />
                    <span>تعديل المنتج</span>
                  </button>
                )}
                {ctx.can('ORV-047', 'view') && (
                  <button
                    type="button"
                    onClick={() => {
                      setItemMovesOpen(false);
                      setLabelItemId(inspectedItem.id);
                      ctx.go('ORV-047');
                    }}
                    className={btnSecondary}
                  >
                    <Barcode className="w-4 h-4" />
                    <span>باركود</span>
                  </button>
                )}
              </div>
            ) : undefined
          }
        >
          {inspectedItem && (
            <div className="space-y-3">
              <div className={`${cardCls} p-3 flex items-center justify-between gap-3`}>
                <div>
                  <div className="text-[12px] font-bold text-[var(--text-muted)]">الكمية المتاحة</div>
                  <div className="text-[18px] font-extrabold tabular-nums text-[var(--income)]">
                    {inspectedItem.is_service ? 'خدمي' : `${formatNum(inspectedItem.stockQty)} ${inspectedItem.unit_name}`}
                  </div>
                </div>
                {trackExpiryEnabled && inspectedItem.expiry_date && (
                  <div className="text-end">
                    <div className="text-[12px] font-bold text-[var(--text-muted)]">تاريخ الانتهاء</div>
                    <div className="text-[14px] font-extrabold tabular-nums text-[var(--text)]">{inspectedItem.expiry_date}</div>
                  </div>
                )}
              </div>

              <div className="text-[13.5px] font-extrabold text-[var(--text)] px-0.5">سجل الحركات الموثقة</div>
              <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
                {itemMoves.map((m, i) => (
                  <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[14px] font-extrabold text-[var(--text)] truncate">
                        {labelKind(m.doc_kind || m.type, ctx.lang)} {m.doc_code ? `(${m.doc_code})` : ''}
                      </div>
                      <div className="text-[12px] font-medium text-[var(--text-muted)] truncate mt-0.5">
                        <span dir="ltr" className="inline-block tabular-nums">{formatDateAr(m.date, ctx.lang)}</span>
                        {m.created_by_name ? ` · بواسطة: ${m.created_by_name}` : ''}
                        {m.reason ? ` · السبب: ${m.reason}` : ''}
                      </div>
                    </div>
                    <div className={`font-mono-num text-[15px] font-extrabold shrink-0 ${m.qty >= 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                      {m.qty >= 0 ? `+${m.qty}` : m.qty}
                    </div>
                  </div>
                ))}
                {itemMoves.length === 0 && (
                  <div className="py-6 text-center text-[14px] font-medium text-[var(--text-muted)]">لا توجد حركات مسجلة لهذا المنتج.</div>
                )}
              </div>
            </div>
          )}
        </BottomSheet>

        {sharedSheets}
      </div>
    );
  }

  if (sc === 'ORV-043') {
    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <button type="button" onClick={() => ctx.go('ORV-042')} className={btnSecondary}>
              قائمة المنتجات
            </button>
          }
        />
        <div className={`${cardCls} p-3.5 space-y-3.5`}>
          {renderItemFormFields()}
          <button
            type="button"
            disabled={itSaving}
            onClick={() => saveNewItem()}
            className={`${btnPrimary} w-full min-h-[50px] text-[15px] font-extrabold`}
          >
            <CheckCircle2 className="w-5 h-5" />
            <span>{itSaving ? 'جاري الحفظ...' : itId ? 'حفظ التعديلات' : 'حفظ المنتج'}</span>
          </button>
        </div>
        {sharedSheets}
      </div>
    );
  }

  if (sc === 'ORV-047') {
    const matchedItem = scanQuery.trim()
      ? ctx.items.find(
          (i) =>
            i.barcode === scanQuery.trim() ||
            i.sku === scanQuery.trim() ||
            i.name.toLowerCase().includes(scanQuery.trim().toLowerCase()),
        )
      : null;
    const labelItem = matchedItem || ctx.items.find((i) => i.id === labelItemId) || ctx.items[0];
    const barcodeCode = (labelItem?.barcode || labelItem?.sku || '').trim();
    const encodedBarcode = encodeStandardBarcode(barcodeCode);
    const labelPriceText = labelItem ? formatMoney(labelItem.price, curr, ctx.lang) : '';

    const handlePrintLabel = async () => {
      if (!labelItem || !encodedBarcode.ok) {
        ctx.notify(encodedBarcode.ok ? 'اختر صنفاً أولاً.' : encodedBarcode.error, 'warn');
        return;
      }
      const ok = await printBarcodeLabelHtml({
        orgName: ctx.settings.name || '',
        itemName: labelItem.name,
        code: encodedBarcode.value,
        priceText: labelPriceText,
      });
      if (!ok) {
        ctx.notify('تعذر فتح نافذة الطباعة. استخدم خيار مشاركة PDF.', 'warn');
      }
    };

    const handleShareLabelPdf = async () => {
      if (!labelItem || !encodedBarcode.ok) {
        ctx.notify(encodedBarcode.ok ? 'اختر صنفاً أولاً.' : encodedBarcode.error, 'warn');
        return;
      }
      try {
        const res = await shareBarcodeLabelPDF({
          orgName: ctx.settings.name || '',
          itemName: labelItem.name,
          code: encodedBarcode.value,
          priceText: labelPriceText,
        });
        if (res === 'shared') ctx.notify('تمت مشاركة ملصق الباركود (PDF).', 'ok');
        else if (res === 'downloaded') ctx.notify('تم حفظ ملصق الباركود (PDF).', 'ok');
      } catch (err) {
        ctx.notify(err instanceof Error ? err.message : 'تعذر تصدير ملصق الباركود.', 'err');
      }
    };

    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-047"
          lang={ctx.lang}
          actions={
            <div className="flex flex-wrap gap-1.5 no-print">
              <button type="button" onClick={() => setScanMode('label')} className={btnPrimary}>
                <Camera className="w-4 h-4" />
                <span>مسح بالكاميرا</span>
              </button>
              <button type="button" onClick={() => void handlePrintLabel()} className={btnSecondary} disabled={!labelItem || !encodedBarcode.ok}>
                <Printer className="w-4 h-4" />
                <span>طباعة الملصق</span>
              </button>
              <button type="button" onClick={() => void handleShareLabelPdf()} className={btnSecondary} disabled={!labelItem || !encodedBarcode.ok}>
                <Share2 className="w-4 h-4" />
                <span>PDF / مشاركة</span>
              </button>
            </div>
          }
        />

        <div className="space-y-3">
          <div className={`${cardCls} p-3.5 space-y-3 no-print`}>
            <div>
              <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">قراءة / بحث بالباركود أو SKU</label>
              <div className="relative">
                <Barcode className="w-4 h-4 text-[var(--text-muted)] absolute top-3 start-3.5 pointer-events-none" />
                <input
                  value={scanQuery}
                  onChange={(e) => setScanQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && matchedItem) {
                      setLabelItemId(matchedItem.id);
                      ctx.notify(`تم العثور على الصنف: ${matchedItem.name}`, 'ok');
                    }
                  }}
                  placeholder="امسح الباركود أو اكتب رقم الصنف..."
                  className={`${inputCls} ps-10 tabular-nums`}
                />
              </div>
            </div>

            <div>
              <label className="block text-[12.5px] font-semibold text-[var(--text-muted)] mb-1">أو اختر صنفاً لطباعة ملصق الباركود</label>
              <select
                className={inputCls}
                value={labelItem?.id || ''}
                onChange={(e) => {
                  setLabelItemId(e.target.value);
                  setScanQuery('');
                }}
              >
                {ctx.items.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.name} — {it.barcode || it.sku || 'بدون باركود'}
                  </option>
                ))}
              </select>
            </div>

            {labelItem && (
              <div className="grid grid-cols-3 gap-2 text-[12.5px] pt-1">
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="font-semibold text-[var(--text-muted)]">سعر البيع</div>
                  <div className="tabular-nums font-extrabold text-[14px] text-[var(--income)] mt-0.5">{formatMoney(labelItem.price, curr, ctx.lang)}</div>
                </div>
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="font-semibold text-[var(--text-muted)]">المتاح</div>
                  <div className="tabular-nums font-extrabold text-[14px] text-[var(--text)] mt-0.5">{labelItem.is_service ? 'خدمة' : formatNum(labelItem.stockQty)}</div>
                </div>
                <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)]">
                  <div className="font-semibold text-[var(--text-muted)]">الوحدة</div>
                  <div className="font-bold text-[14px] text-[var(--text)] mt-0.5">{labelItem.unit_name}</div>
                </div>
              </div>
            )}
          </div>

          {/* Printable Barcode Label Preview */}
          <div className={`${cardCls} p-4 flex flex-col items-center justify-center text-center space-y-2.5`}>
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)] no-print">معاينة ملصق الباركود الحراري</div>
            {labelItem ? (
              <div className="bg-white text-black rounded-[var(--r-tile)] p-4 border border-neutral-300 w-full max-w-[300px] space-y-1.5 shadow-[var(--shadow-sm)]">
                <div className="text-[12px] font-bold text-neutral-600">{ctx.settings.name}</div>
                <div className="font-bold text-[15px] text-black">{labelItem.name}</div>
                {encodedBarcode.ok ? (
                  <>
                    <svg
                      viewBox={`0 0 ${encodedBarcode.totalModules} 52`}
                      className="w-full h-14 mx-auto bg-white"
                      shapeRendering="crispEdges"
                      role="img"
                      aria-label={`${encodedBarcode.format} ${encodedBarcode.value}`}
                    >
                      <rect x={0} y={0} width={encodedBarcode.totalModules} height={52} fill="#ffffff" />
                      {(() => {
                        let x = encodedBarcode.quietZone;
                        return encodedBarcode.runs.map((run, i) => {
                          const el = run.isBar ? (
                            <rect key={i} x={x} y={2} width={run.width} height={48} fill="#000000" />
                          ) : null;
                          x += run.width;
                          return el;
                        });
                      })()}
                    </svg>
                    <div className="tabular-nums text-[12.5px] tracking-widest font-bold text-black">{encodedBarcode.value}</div>
                    <div className="text-[10.5px] font-semibold text-neutral-500">النوع القياسي: {encodedBarcode.format}</div>
                  </>
                ) : (
                  <div className="p-2.5 rounded-[var(--r-sm)] border border-red-300 bg-red-50 text-red-700 text-[12px] font-semibold">
                    {encodedBarcode.error}
                  </div>
                )}
                <div className="tabular-nums font-extrabold text-[15.5px] text-black pt-1 border-t border-neutral-300">
                  {labelPriceText}
                </div>
              </div>
            ) : (
              <EmptyState text="لا توجد أصناف مسجلة بعد." />
            )}
          </div>
        </div>
        {sharedSheets}
      </div>
    );
  }

  if (sc === 'ORV-044') {
    const chronoMoves = [...itemMoves].reverse();
    let runQty = 0;
    const movesWithRunning = chronoMoves
      .map((m) => {
        runQty = Math.round((runQty + m.qty) * 100) / 100;
        return { ...m, runQty };
      })
      .reverse();
    return (
      <div className="space-y-3">
        <ScreenHeader
          code="ORV-044"
          lang={ctx.lang}
          actions={
            <button
              type="button"
              onClick={() => ctx.go('ORV-042')}
              className={btnSecondary}
            >
              <ArrowRight className="w-4 h-4" />
              <span>المنتجات</span>
            </button>
          }
        />
        <div className={`${cardCls} p-3`}>
          <select value={selectedItemId} onChange={(e) => setSelectedItemId(e.target.value)} className={inputCls} aria-label="اختر المنتج">
            {ctx.items.map((it) => (
              <option key={it.id} value={it.id}>{it.name}</option>
            ))}
          </select>
        </div>
        <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
          {movesWithRunning.map((m, i) => (
            <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div className="text-[14.5px] font-bold text-[var(--text)] leading-snug truncate">
                  {labelKind(m.doc_kind || m.type, ctx.lang)} {m.doc_code ? `(${m.doc_code})` : ''}
                </div>
                <div className="text-[12.5px] font-medium text-[var(--text-muted)] tabular-nums mt-0.5 truncate">
                  <span dir="ltr" className="inline-block">{formatDateAr(m.date, ctx.lang)}</span>
                  {m.created_by_name ? ` · بواسطة: ${m.created_by_name}` : ''}
                  {m.reason ? ` · السبب: ${m.reason}` : ''}
                </div>
              </div>
              <div className="text-end shrink-0">
                <div className={`text-[15px] tabular-nums font-extrabold ${m.qty >= 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                  {m.qty >= 0 ? `+${m.qty}` : m.qty}
                </div>
                <div className="text-[12.5px] font-semibold tabular-nums text-[var(--text-muted)]">الرصيد: {m.runQty}</div>
              </div>
            </div>
          ))}
          {movesWithRunning.length === 0 && (
            <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">لا توجد حركات مسجلة لهذا المنتج.</div>
          )}
        </div>
        {sharedSheets}
      </div>
    );
  }

  if (sc === 'ORV-045' || sc === 'ORV-046') {
    const isWh = sc === 'ORV-046';
    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => ctx.go('ORV-042')}
                className={btnSecondary}
              >
                المنتجات
              </button>
              {!isSoloSingleWarehouse && ctx.can('ORV-046', 'view') && (
                <button type="button" onClick={() => ctx.go(isWh ? 'ORV-045' : 'ORV-046')} className={btnSecondary}>
                  {isWh ? 'التصنيفات والوحدات' : 'المستودعات'}
                </button>
              )}
            </div>
          }
        />

        <div className="space-y-3">
          <div className={`${cardCls} p-3.5 space-y-2.5`}>
            {!isWh && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMetaKindTab('category')}
                  className={metaKindTab === 'category' ? btnPrimary : btnSecondary}
                >
                  إضافة تصنيف
                </button>
                <button
                  type="button"
                  onClick={() => setMetaKindTab('unit')}
                  className={metaKindTab === 'unit' ? btnPrimary : btnSecondary}
                >
                  إضافة وحدة
                </button>
              </div>
            )}
            <div>
              <label className="block text-[12.5px] font-bold text-[var(--text-muted)] mb-1">
                {isWh ? 'اسم المخزن الجديد' : metaKindTab === 'category' ? 'اسم التصنيف الجديد' : 'اسم الوحدة الجديدة'}
              </label>
              <input
                className={inputCls}
                value={metaName}
                onChange={(e) => setMetaName(e.target.value)}
                placeholder={isWh ? 'مثال: المستودع الفرعي' : metaKindTab === 'category' ? 'مثال: مشروبات' : 'مثال: كرتون'}
              />
            </div>
            {!isWh && metaKindTab === 'unit' && (
              <div>
                <label className="block text-[12.5px] font-bold text-[var(--text-muted)] mb-1">معامل التحويل (كم حبة داخل الوحدة)</label>
                <input type="number" min="1" step="0.01" className={`${inputCls} tabular-nums`} value={metaFactor} onChange={(e) => setMetaFactor(Number(e.target.value))} />
              </div>
            )}
            <button
              type="button"
              onClick={async () => {
                if (!String(metaName || '').trim()) {
                  ctx.notify('أدخل الاسم أولاً.', 'warn');
                  return;
                }
                try {
                  await apiFetch('/api/inventory/meta', {
                    method: 'POST',
                    body: JSON.stringify({
                      kind: isWh ? 'warehouse' : metaKindTab,
                      name: String(metaName).trim(),
                      factor: metaKindTab === 'unit' ? metaFactor : undefined,
                    }),
                  });
                  setMetaName('');
                  await ctx.refreshAll();
                  ctx.notify('تمت الإضافة بنجاح', 'ok');
                } catch (err) {
                  ctx.notify(err instanceof Error ? err.message : 'تعذر الإضافة', 'err');
                }
              }}
              className={`${btnPrimary} w-full`}
            >
              <Plus className="w-4 h-4" />
              <span>{isWh ? 'حفظ المستودع' : metaKindTab === 'category' ? 'حفظ التصنيف' : 'حفظ الوحدة'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3">
            <div className={`${listGroupCls} p-3.5`}>
              <h3 className="font-extrabold text-[15.5px] text-[var(--text)] mb-2">{isWh ? 'المخازن والمستودعات' : 'التصنيفات'}</h3>
              <ul className="divide-y divide-[var(--border)] text-[14.5px] font-semibold text-[var(--text)]">
                {(isWh ? ctx.warehouses : ctx.categories).map((x) => (
                  <li key={x.id} className="py-2.5">{x.name}</li>
                ))}
                {(isWh ? ctx.warehouses : ctx.categories).length === 0 && (
                  <li className="py-3 text-[13px] text-[var(--text-muted)]">لا توجد بيانات مضافة بعد.</li>
                )}
              </ul>
            </div>
            {!isWh && (
              <div className={`${listGroupCls} p-3.5`}>
                <h3 className="font-extrabold text-[15.5px] text-[var(--text)] mb-2">الوحدات ومعاملات التحويل</h3>
                <ul className="divide-y divide-[var(--border)] text-[14.5px] font-semibold text-[var(--text)]">
                  {ctx.units.map((u) => (
                    <li key={u.id} className="py-2.5 flex justify-between items-center">
                      <span>{u.name}</span>
                      <span className="tabular-nums text-[13.5px] font-bold text-[var(--brand)]">×{u.factor}</span>
                    </li>
                  ))}
                  {ctx.units.length === 0 && <li className="py-3 text-[13px] text-[var(--text-muted)]">لا توجد وحدات مضافة بعد.</li>}
                </ul>
              </div>
            )}
          </div>
        </div>
        {sharedSheets}
      </div>
    );
  }

  if (sc === 'ORV-048') {
    const activeWarehouses = ctx.warehouses.filter((w) => w.kind !== 'damaged');
    const defaultWhId =
      (ctx.settings.defaultWarehouseId && activeWarehouses.some((w) => w.id === ctx.settings.defaultWarehouseId)
        ? ctx.settings.defaultWarehouseId
        : activeWarehouses[0]?.id) || '';
    const resolvedFromLoc =
      fromLoc && activeWarehouses.some((w) => `wh:${w.id}` === fromLoc)
        ? fromLoc
        : defaultWhId
          ? `wh:${defaultWhId}`
          : '';
    const fromWhId = resolvedFromLoc.startsWith('wh:') ? resolvedFromLoc.slice(3) : defaultWhId;
    const toWhId = toLoc.startsWith('wh:') ? toLoc.slice(3) : '';
    const stockItems = ctx.items.filter((i) => !i.is_service);
    const resolvedItem = stockItems.find((i) => i.id === moveItemId) || stockItems[0];
    const effectiveItemId = resolvedItem?.id || '';
    const getQtyInWh = (it: typeof resolvedItem, whId: string) =>
      it ? Number(it.whStocks?.[whId] ?? (whId === defaultWhId ? it.whQty : 0)) : 0;
    const availableInSource = getQtyInWh(resolvedItem, fromWhId);
    const availableInDest = toWhId ? getQtyInWh(resolvedItem, toWhId) : 0;
    const sameWarehouse = Boolean(resolvedFromLoc && toLoc && resolvedFromLoc === toLoc);
    const qtyNum = Number(moveQty);
    const invalidQty = !Number.isFinite(qtyNum) || qtyNum <= 0;
    const exceedsAvailable = !invalidQty && qtyNum > availableInSource;
    const validationMsg = !effectiveItemId
      ? 'لا توجد أصناف مخزنية متاحة للتحويل.'
      : !resolvedFromLoc
        ? 'اختر مخزن المصدر.'
        : !toLoc
          ? 'اختر مخزن الوجهة.'
          : sameWarehouse
            ? 'مستودع المصدر والوجهة لا يمكن أن يكونا نفس المستودع.'
            : invalidQty
              ? 'الكمية المحولة يجب أن تكون أكبر من صفر.'
              : exceedsAvailable
                ? `لا يمكن تحويل كمية (${formatNum(qtyNum)}) أكبر من المتوفر في المخزن المصدر (${formatNum(availableInSource)}).`
                : '';

    return (
      <div className="space-y-3" data-testid="stock-transfer-view">
        <ScreenHeader code="ORV-048" lang={ctx.lang} />
        <div className={`${cardCls} p-3.5 space-y-3`}>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">من المخزن</label>
              <select
                aria-label="من المخزن"
                className={inputCls}
                value={resolvedFromLoc}
                onChange={(e) => {
                  const nextFrom = e.target.value;
                  setFromLoc(nextFrom);
                  if (toLoc === nextFrom) {
                    const alt = activeWarehouses.find((w) => `wh:${w.id}` !== nextFrom);
                    setToLoc(alt ? `wh:${alt.id}` : '');
                  }
                }}
              >
                {activeWarehouses.length === 0 && <option value="">لا توجد مخازن</option>}
                {activeWarehouses.map((w) => (
                  <option key={w.id} value={`wh:${w.id}`}>{w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">إلى المخزن</label>
              <select
                aria-label="إلى المخزن"
                className={inputCls}
                value={toLoc}
                onChange={(e) => setToLoc(e.target.value)}
              >
                <option value="">اختر المخزن...</option>
                {activeWarehouses.map((w) => (
                  <option key={w.id} value={`wh:${w.id}`} disabled={`wh:${w.id}` === resolvedFromLoc}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الصنف</label>
            <select
              aria-label="الصنف"
              className={inputCls}
              value={effectiveItemId}
              onChange={(e) => setMoveItemId(e.target.value)}
            >
              {stockItems.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} (متاح: {formatNum(getQtyInWh(i, fromWhId))})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2.5 items-end">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الكمية المحولة</label>
              <input
                type="number"
                min={0.001}
                step="any"
                max={availableInSource > 0 ? availableInSource : undefined}
                className={`${inputCls} tabular-nums`}
                value={moveQty}
                onChange={(e) => setMoveQty(Number(e.target.value))}
              />
            </div>
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] text-[11.5px] space-y-0.5 tabular-nums">
              <div className="flex justify-between gap-2">
                <span className="text-[var(--text-muted)]">المتوفر بالمصدر:</span>
                <strong className={availableInSource > 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}>{formatNum(availableInSource)}</strong>
              </div>
              {toWhId && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-muted)]">رصيد الوجهة:</span>
                  <strong className="text-[var(--text)]">{formatNum(availableInDest)}</strong>
                </div>
              )}
            </div>
          </div>

          {(sameWarehouse || invalidQty || exceedsAvailable) && (
            <div className="p-2.5 rounded-[var(--r-tile)] bg-[var(--error-soft)] border border-[var(--er)]/25 text-[12px] font-bold text-[var(--er)]">
              {validationMsg}
            </div>
          )}

          <button
            type="button"
            disabled={Boolean(sameWarehouse || invalidQty || exceedsAvailable || !resolvedFromLoc || !toLoc || !effectiveItemId)}
            onClick={async () => {
              if (validationMsg) {
                ctx.notify(validationMsg, 'err');
                return;
              }
              try {
                await ctx.postDoc({
                  kind: 'stock_transfer',
                  warehouseId: fromWhId,
                  toAccountId: toLoc,
                  lines: [{ itemId: effectiveItemId, loc: resolvedFromLoc, qty: qtyNum }],
                });
                ctx.notify('تم اعتماد التحويل المخزني بنجاح', 'ok');
              } catch (err) {
                ctx.notify(err instanceof Error ? err.message : 'تعذر التحويل', 'err');
              }
            }}
            className={`${btnPrimary} w-full disabled:opacity-50`}
          >
            <ArrowLeftRight className="w-4 h-4" />
            <span>اعتماد التحويل المخزني</span>
          </button>
        </div>
      </div>
    );
  }

  // ==================== ORV-052..057 STOCKTAKE ====================
  if (['ORV-052', 'ORV-053', 'ORV-054', 'ORV-055', 'ORV-056', 'ORV-057'].includes(sc)) {
    const activeStk = stocktakes.find((s) => s.id === activeStkId) || stocktakes[0] || null;
    const canAddStk = ctx.can('ORV-053', 'add');
    const canEditStk =
      ctx.can('ORV-053', 'add') || ctx.can('ORV-054', 'add') || ctx.can('ORV-055', 'add') || ctx.can('ORV-055', 'edit');
    const canApproveStk = ctx.can('ORV-056', 'approve');
    const canExportStk = ctx.can('ORV-057', 'export') || ctx.can('ORV-052', 'export') || ctx.can('ORV-057', 'view');

    const nonDamagedStkWarehouses = ctx.warehouses.filter((w) => w.kind !== 'damaged');
    const defaultStkWhId =
      (ctx.settings.defaultWarehouseId && nonDamagedStkWarehouses.some((w) => w.id === ctx.settings.defaultWarehouseId)
        ? ctx.settings.defaultWarehouseId
        : nonDamagedStkWarehouses[0]?.id || ctx.warehouses[0]?.id || '');

    const stkChangedLines = activeStk
      ? activeStk.lines.filter((l) => Math.round((l.countedQty - l.systemQty) * 100) / 100 !== 0)
      : [];
    const stkVisibleLines = activeStk
      ? activeStk.lines
          .map((ln, origIdx) => ({ ln, origIdx }))
          .filter(({ ln }) => {
            const diff = Math.round((ln.countedQty - ln.systemQty) * 100) / 100;
            if ((stkOnlyModified || sc === 'ORV-055') && diff === 0) return false;
            if (stkSearch.trim()) {
              const q = stkSearch.trim().toLowerCase();
              const itemMeta = ctx.items.find((i) => i.id === ln.itemId);
              return (
                ln.itemName.toLowerCase().includes(q) ||
                (itemMeta?.barcode || '').toLowerCase().includes(q) ||
                (itemMeta?.sku || '').toLowerCase().includes(q)
              );
            }
            return true;
          })
      : [];

    const filteredStocktakesList = stocktakes.filter((s) => {
      if (stkStatusFilter === 'open' && s.status === 'approved') return false;
      if (stkStatusFilter === 'approved' && s.status !== 'approved') return false;
      if (stkListSearch.trim()) {
        const q = stkListSearch.trim().toLowerCase();
        return s.id.toLowerCase().includes(q) || (s.scope || '').toLowerCase().includes(q) || (s.date || '').includes(q);
      }
      return true;
    });

    const stkReportApprovedCount = stocktakes.filter((s) => s.status === 'approved').length;
    const stkReportOpenCount = stocktakes.length - stkReportApprovedCount;
    const stkReportTotalDiffs = stocktakes.reduce(
      (sum, s) => sum + s.lines.filter((l) => Math.round((l.countedQty - l.systemQty) * 100) / 100 !== 0).length,
      0,
    );
    const stkReportTotalVarianceVal = stocktakes.reduce(
      (sum, s) =>
        sum +
        s.lines.reduce((lSum, ln) => {
          const it = ctx.items.find((i) => i.id === ln.itemId);
          const diff = Math.round((ln.countedQty - ln.systemQty) * 100) / 100;
          return lSum + diff * Number(it?.cost || 0);
        }, 0),
      0,
    );

    async function createNewStocktake() {
      if (!canAddStk) {
        ctx.notify('لا تملك صلاحية فتح محضر جرد جديد.', 'err');
        return;
      }
      const targetWhId =
        isSoloSingleWarehouse || selectedStkWhId === 'ALL'
          ? defaultStkWhId
          : selectedStkWhId;
      if (!targetWhId) {
        ctx.notify('يرجى تحديد مستودع صالح للجرد.', 'err');
        return;
      }
      const whObj = ctx.warehouses.find((w) => w.id === targetWhId);
      const whName = whObj?.name || 'المستودع الرئيسي';
      const catName =
        selectedStkCatId === 'ALL'
          ? 'كل التصنيفات'
          : ctx.categories.find((c) => c.id === selectedStkCatId)?.name || '';
      const filteredItems = ctx.items.filter(
        (i) => !i.is_service && (selectedStkCatId === 'ALL' || i.category_id === selectedStkCatId),
      );
      if (filteredItems.length === 0) {
        ctx.notify('لا توجد أصناف مخزنية مطابقة لهذا التصنيف لفتح محضر جرد.', 'warn');
        return;
      }
      const maxNum = stocktakes.reduce((m, s) => {
        const match = /^STK-(\d+)$/.exec(s.id);
        return match ? Math.max(m, Number(match[1])) : m;
      }, 0);
      const nextId = `STK-${String(maxNum + 1).padStart(3, '0')}`;
      const draft: StocktakeDraft = {
        id: nextId,
        date: getLocalToday(),
        scope: `${whName}${catName ? ` · ${catName}` : ''}`,
        whId: targetWhId,
        branchId: whObj?.branch_id || ctx.user.branchId || null,
        status: 'counting',
        createdBy: ctx.user.name,
        lines: filteredItems.map((i) => {
          const sysQty = Number(i.whStocks?.[targetWhId] ?? (targetWhId === defaultStkWhId ? i.whQty : 0));
          return { itemId: i.id, itemName: i.name, systemQty: sysQty, countedQty: sysQty, reason: '' };
        }),
      };
      const ok = await saveStocktakes([draft, ...stocktakes]);
      if (!ok) return;
      setActiveStkId(draft.id);
      setStocktakeCreateOpen(false);
      ctx.notify(`تم فتح محضر الجرد ${draft.id} (${draft.scope})`, 'ok');
      ctx.go('ORV-054');
    }

    async function confirmApproveActiveStocktake() {
      if (!activeStk || stkApproving) return;
      if (activeStk.status === 'approved') {
        ctx.notify('هذا المحضر معتمد بالفعل.', 'warn');
        return;
      }
      if (!canApproveStk) {
        ctx.notify('لا تملك صلاحية اعتماد تسوية الجرد.', 'err');
        return;
      }
      const missingReason = stkChangedLines.find((c) => !String(c.reason || '').trim());
      if (missingReason) {
        ctx.notify(`أدخل سبب الفرق للصنف "${missingReason.itemName}" قبل الاعتماد النهائي.`, 'warn');
        return;
      }
      setStkApproving(true);
      try {
        let postedCode: string | undefined;
        if (stkChangedLines.length > 0) {
          const locOverride = activeStk.whId && activeStk.whId !== 'ALL' ? `wh:${activeStk.whId}` : undefined;
          const postRes = await ctx.postDoc({
            kind: 'stocktake',
            warehouseId: activeStk.whId && activeStk.whId !== 'ALL' ? activeStk.whId : undefined,
            reason: stkChangedLines.map((c) => c.reason.trim()).join(' / ') || 'تسوية جرد',
            lines: stkChangedLines.map((c) => ({
              itemId: c.itemId,
              countedQty: c.countedQty,
              reason: c.reason.trim(),
              ...(locOverride ? { loc: locOverride } : {}),
            })),
          });
          if (postRes?.error) {
            ctx.notify(String(postRes.error), 'err');
            return;
          }
          if (postRes?.pendingApproval || postRes?.queuedOffline) {
            const nextPending = stocktakes.map((s) =>
              s.id === activeStk.id ? { ...s, status: 'review' as const } : s,
            );
            await saveStocktakes(nextPending);
            setStocktakeReviewOpen(false);
            return;
          }
          const postedDoc = postRes?.doc as { code?: string } | undefined;
          postedCode = postedDoc?.code;
        }
        const next = stocktakes.map((s) =>
          s.id === activeStk.id
            ? {
                ...s,
                status: 'approved' as const,
                approvedAt: new Date().toISOString(),
                approvedBy: ctx.user.name,
                ...(postedCode ? { approvedDocCode: postedCode } : {}),
              }
            : s,
        );
        const saved = await saveStocktakes(next);
        if (!saved) return;
        setStocktakeReviewOpen(false);
        ctx.notify('تم اعتماد تسوية الجرد وترحيل فروقاتها بنجاح', 'ok');
      } catch (err) {
        ctx.notify(err instanceof Error ? err.message : 'تعذر اعتماد الجرد', 'err');
      } finally {
        setStkApproving(false);
      }
    }

    async function handleDeleteDraftStocktake() {
      if (!stkToDelete) return;
      if (stkToDelete.status === 'approved') {
        ctx.notify('لا يمكن حذف محضر جرد معتمد.', 'err');
        setStkToDelete(null);
        return;
      }
      const next = stocktakes.filter((s) => s.id !== stkToDelete.id);
      const saved = await saveStocktakes(next);
      if (saved) {
        if (activeStkId === stkToDelete.id) setActiveStkId(next[0]?.id || '');
        ctx.notify(`تم حذف المسودة ${stkToDelete.id}`, 'ok');
        setStkToDelete(null);
      }
    }

    const stkVarianceValue = stkChangedLines.reduce((sum, ln) => {
      const it = ctx.items.find((i) => i.id === ln.itemId);
      const diff = Math.round((ln.countedQty - ln.systemQty) * 100) / 100;
      return sum + diff * Number(it?.cost || 0);
    }, 0);

    const stocktakeTabs = [
      { code: 'ORV-052', label: 'المحاضر' },
      { code: 'ORV-054', label: 'العد الفعلي' },
      { code: 'ORV-055', label: 'الفروقات' },
      { code: 'ORV-057', label: 'التقارير' },
    ];

    return (
      <div className="flex flex-col h-full min-h-0 gap-2.5" data-testid="inventory-stocktake-view">
        {/* Compact mode switch tabs within merged stocktake screen */}
        <div className="shrink-0 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {stocktakeTabs
            .filter((t) => ctx.can(t.code, 'view') || t.code === sc)
            .map((t) => {
              const active = sc === t.code || (sc === 'ORV-053' && t.code === 'ORV-052') || (sc === 'ORV-056' && t.code === 'ORV-055');
              return (
                <button
                  key={t.code}
                  type="button"
                  onClick={() => ctx.go(t.code)}
                  className={`shrink-0 min-h-[38px] px-3 rounded-[12px] text-[12.5px] font-extrabold cursor-pointer transition-colors whitespace-nowrap ${
                    active
                      ? 'orvex-pri-grad text-[var(--onpri)]'
                      : 'bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--bd)]'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
        </div>

        {/* Loading / error feedback */}
        {stkError && (
          <div className="shrink-0 p-2.5 rounded-[var(--r-tile)] bg-[var(--error-soft)] border border-[var(--er)]/25 flex items-center justify-between gap-2 text-[12px] font-bold text-[var(--er)]">
            <span className="truncate">{stkError}</span>
            <button type="button" onClick={loadStocktakes} className="shrink-0 underline cursor-pointer">
              إعادة المحاولة
            </button>
          </div>
        )}

        {stkLoading ? (
          <div className="flex-1 min-h-0 flex items-center justify-center text-[13.5px] font-bold text-[var(--text-muted)]">
            جاري تحميل محاضر الجرد...
          </div>
        ) : sc === 'ORV-052' || sc === 'ORV-053' ? (
          /* ORV-052 / ORV-053: Stocktake records list + filter + search + delete draft */
          <>
            <div className="shrink-0 flex items-center justify-between gap-2 px-1">
              <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums truncate min-w-0">
                {stocktakes.length} محضر · {stkReportOpenCount} مفتوح · {stkReportApprovedCount} معتمد
              </div>
              {canAddStk && (
                <button
                  type="button"
                  onClick={() => setStocktakeCreateOpen(true)}
                  className={`${btnSecondary} min-h-[36px] px-3 text-[12.5px] font-extrabold shrink-0`}
                >
                  <ClipboardCheck className="w-4 h-4 text-[var(--brand)]" />
                  <span>جرد جديد</span>
                </button>
              )}
            </div>

            <div className="shrink-0 flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  value={stkListSearch}
                  onChange={(e) => setStkListSearch(e.target.value)}
                  placeholder="بحث برقم المحضر أو المستودع..."
                  className={`${inputCls} min-h-[44px] ps-9 pe-9 text-[14px]`}
                />
                {stkListSearch && (
                  <button
                    type="button"
                    aria-label="مسح البحث"
                    onClick={() => setStkListSearch('')}
                    className="w-8 h-8 inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-2)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            <div className="shrink-0 flex gap-1.5">
              {[
                { k: 'all', l: `الكل (${stocktakes.length})` },
                { k: 'open', l: `مفتوح (${stkReportOpenCount})` },
                { k: 'approved', l: `معتمد (${stkReportApprovedCount})` },
              ].map((f) => (
                <button
                  key={f.k}
                  type="button"
                  onClick={() => setStkStatusFilter(f.k as typeof stkStatusFilter)}
                  className={`min-h-[36px] px-3 rounded-[10px] text-[12.5px] font-bold cursor-pointer whitespace-nowrap ${
                    stkStatusFilter === f.k
                      ? 'bg-[var(--brand-soft)] border border-[var(--brand)] text-[var(--brand)] font-extrabold'
                      : 'bg-[var(--surface-2)] border border-[var(--bd)] text-[var(--text-muted)]'
                  }`}
                >
                  {f.l}
                </button>
              ))}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5">
              {filteredStocktakesList.length > 0 ? (
                <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
                  {filteredStocktakesList.map((s) => {
                    const diffs = s.lines.filter((l) => Math.round((l.countedQty - l.systemQty) * 100) / 100 !== 0).length;
                    return (
                      <div key={s.id} className="px-3.5 py-3 flex items-center justify-between gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveStkId(s.id);
                            ctx.go(s.status === 'approved' ? 'ORV-057' : 'ORV-054');
                          }}
                          className="min-w-0 flex-1 text-start cursor-pointer"
                        >
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-extrabold text-[15px] text-[var(--text)] tabular-nums">{s.id}</span>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold ${
                                s.status === 'approved'
                                  ? 'bg-[var(--income-soft)] text-[var(--income)]'
                                  : s.status === 'review'
                                    ? 'bg-[var(--warning-soft)] text-[var(--wa)]'
                                    : 'bg-[var(--brand-soft)] text-[var(--brand)]'
                              }`}
                            >
                              {s.status === 'approved' ? 'معتمد' : s.status === 'review' ? 'قيد الاعتماد' : 'قيد العد'}
                            </span>
                          </div>
                          <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 truncate">
                            {s.scope} · {s.date}
                          </div>
                          <div className="text-[12px] font-bold text-[var(--mu)] mt-0.5 tabular-nums">
                            {s.lines.length} صنف · {diffs} فرق
                            {s.approvedDocCode ? ` · مستند ${s.approvedDocCode}` : ''}
                          </div>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {s.status !== 'approved' && canEditStk && (
                            <button
                              type="button"
                              aria-label="حذف المسودة"
                              onClick={() => setStkToDelete(s)}
                              className="w-10 h-10 rounded-[var(--r-tile)] bg-[var(--error-soft)] text-[var(--expense)] inline-flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setActiveStkId(s.id);
                              ctx.go(s.status === 'approved' ? 'ORV-057' : 'ORV-054');
                            }}
                            className={`${btnSecondary} min-h-[38px] px-3 text-[12.5px] font-extrabold`}
                          >
                            {s.status === 'approved' ? 'عرض' : 'متابعة'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <EmptyState
                  text="لا توجد محاضر جرد مطابقة."
                  action={
                    canAddStk ? (
                      <button type="button" onClick={() => setStocktakeCreateOpen(true)} className={btnPrimary}>
                        بدء أول محضر جرد
                      </button>
                    ) : undefined
                  }
                />
              )}
            </div>

            {canAddStk && (
              <div className="shrink-0 pt-1">
                <button
                  type="button"
                  onClick={() => setStocktakeCreateOpen(true)}
                  className={`${btnPrimary} w-full min-h-[48px] text-[15px] font-extrabold`}
                >
                  <ClipboardCheck className="w-5 h-5" />
                  <span>بدء محضر جرد جديد</span>
                </button>
              </div>
            )}
          </>
        ) : sc === 'ORV-057' ? (
          /* ORV-057: Stocktake Reports & Export */
          <>
            <div className={`${cardCls} shrink-0 grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 text-center`}>
              <div>
                <div className="text-[11.5px] font-bold text-[var(--text-muted)]">إجمالي المحاضر</div>
                <div className="text-[17px] font-extrabold tabular-nums text-[var(--text)] mt-0.5">{stocktakes.length}</div>
              </div>
              <div>
                <div className="text-[11.5px] font-bold text-[var(--text-muted)]">معتمد / مفتوح</div>
                <div className="text-[16px] font-extrabold tabular-nums mt-0.5">
                  <span className="text-[var(--income)]">{stkReportApprovedCount}</span>
                  {' / '}
                  <span className="text-[var(--brand)]">{stkReportOpenCount}</span>
                </div>
              </div>
              <div>
                <div className="text-[11.5px] font-bold text-[var(--text-muted)]">إجمالي الفروقات</div>
                <div className={`text-[17px] font-extrabold tabular-nums mt-0.5 ${stkReportTotalDiffs > 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
                  {stkReportTotalDiffs}
                </div>
              </div>
              {canSeeItemCost && (
                <div>
                  <div className="text-[11.5px] font-bold text-[var(--text-muted)]">صافي الأثر المالي</div>
                  <div className={`text-[14.5px] font-extrabold tabular-nums mt-0.5 truncate amt ${stkReportTotalVarianceVal < 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
                    {formatMoney(stkReportTotalVarianceVal, curr, ctx.lang)}
                  </div>
                </div>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5">
              {stocktakes.length > 0 ? (
                <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
                  {stocktakes.map((s) => {
                    const changed = s.lines.filter((l) => Math.round((l.countedQty - l.systemQty) * 100) / 100 !== 0);
                    const valDiff = changed.reduce((acc, ln) => {
                      const it = ctx.items.find((i) => i.id === ln.itemId);
                      return acc + Math.round((ln.countedQty - ln.systemQty) * 100) / 100 * Number(it?.cost || 0);
                    }, 0);
                    return (
                      <div key={s.id} className="px-3.5 py-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold text-[14.5px] text-[var(--text)] tabular-nums">
                            {s.id} · {s.scope}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold shrink-0 ${s.status === 'approved' ? 'bg-[var(--income-soft)] text-[var(--income)]' : 'bg-[var(--brand-soft)] text-[var(--brand)]'}`}>
                            {s.status === 'approved' ? 'معتمد' : 'مفتوح'}
                          </span>
                        </div>
                        <div className="text-[12px] font-medium text-[var(--text-muted)] tabular-nums">
                          {s.date} · {s.lines.length} صنف · {changed.length} فروقات
                          {canSeeItemCost ? ` · الأثر: ${formatMoney(valDiff, curr, ctx.lang)}` : ''}
                          {s.approvedDocCode ? ` · مستند: ${s.approvedDocCode}` : ''}
                        </div>
                        {changed.length > 0 && (
                          <div className="pt-1 space-y-1">
                            {changed.slice(0, 5).map((ln) => {
                              const d = Math.round((ln.countedQty - ln.systemQty) * 100) / 100;
                              return (
                                <div key={ln.itemId} className="flex items-center justify-between gap-2 text-[12px] bg-[var(--surface-2)] rounded-lg px-2.5 py-1.5">
                                  <span className="truncate font-bold text-[var(--text)]">
                                    {ln.itemName} {ln.reason ? `(${ln.reason})` : ''}
                                  </span>
                                  <span className={`font-extrabold tabular-nums shrink-0 ${d < 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
                                    {d > 0 ? `+${d}` : d}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <EmptyState text="لا توجد محاضر جرد لتوليد التقرير." />
              )}
            </div>

            {canExportStk && stocktakes.length > 0 && (
              <div className="shrink-0 pt-1 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const rows: string[][] = [];
                    for (const s of stocktakes) {
                      for (const ln of s.lines) {
                        const d = Math.round((ln.countedQty - ln.systemQty) * 100) / 100;
                        if (d === 0 && s.lines.length > 30) continue;
                        rows.push([s.id, s.date, s.scope, ln.itemName, String(ln.systemQty), String(ln.countedQty), String(d), ln.reason || '—']);
                      }
                    }
                    exportReportTablePDF({
                      filename: 'orvex-stocktake-report',
                      title: 'تقرير محاضر وفروقات الجرد',
                      companyName: ctx.settings.commercialName || ctx.settings.name,
                      taxNo: ctx.settings.taxNo,
                      headers: ['المحضر', 'التاريخ', 'النطاق', 'الصنف', 'البرنامج', 'الفعلي', 'الفرق', 'السبب'],
                      rows,
                      summaryPairs: [
                        { label: 'إجمالي المحاضر', value: String(stocktakes.length) },
                        { label: 'المعتمدة', value: String(stkReportApprovedCount) },
                        { label: 'إجمالي الفروقات', value: String(stkReportTotalDiffs) },
                        ...(canSeeItemCost ? [{ label: 'الأثر المالي', value: formatMoney(stkReportTotalVarianceVal, curr, ctx.lang) }] : []),
                      ],
                      lang: ctx.lang,
                    })
                      .then(() => ctx.notify('تم تصدير تقرير الجرد PDF', 'ok'))
                      .catch((e) => ctx.notify(e instanceof Error ? e.message : 'تعذر تصدير التقرير', 'err'));
                  }}
                  className={`${btnPrimary} min-h-[46px] text-[14px] font-extrabold`}
                >
                  <FileText className="w-4 h-4" />
                  <span>تصدير PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const rows: Array<Array<string | number>> = [];
                    for (const s of stocktakes) {
                      for (const ln of s.lines) {
                        const d = Math.round((ln.countedQty - ln.systemQty) * 100) / 100;
                        rows.push([s.id, s.date, s.scope, s.status === 'approved' ? 'معتمد' : 'مفتوح', ln.itemName, ln.systemQty, ln.countedQty, d, ln.reason || '']);
                      }
                    }
                    exportRowsXLSX(
                      'orvex-stocktake-report',
                      'تقارير_الجرد',
                      ['المحضر', 'التاريخ', 'النطاق', 'الحالة', 'الصنف', 'البرنامج', 'الفعلي', 'الفرق', 'السبب'],
                      rows,
                      [ctx.settings.commercialName || ctx.settings.name, `تقارير الجرد (${stocktakes.length} محضر)`],
                    );
                  }}
                  className={`${btnSecondary} min-h-[46px] text-[14px] font-extrabold`}
                >
                  <FileSpreadsheet className="w-4 h-4 text-[var(--income)]" />
                  <span>تصدير Excel</span>
                </button>
              </div>
            )}
          </>
        ) : (
          /* ORV-054 / ORV-055 / ORV-056: Active stocktake counting, variances & approval */
          <>
            {/* Compact summary line + draft save / new button */}
            <div className="shrink-0 flex items-center justify-between gap-2 px-1">
              <div className="text-[13px] font-bold text-[var(--mu)] tabular-nums truncate min-w-0">
                {activeStk
                  ? `${activeStk.id} · ${stkChangedLines.length} فرق من ${activeStk.lines.length} · ${
                      activeStk.status === 'approved' ? 'معتمد' : activeStk.status === 'review' ? 'قيد الاعتماد' : 'مفتوح'
                    }`
                  : `${stocktakes.length} محضر جرد`}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {activeStk && activeStk.status !== 'approved' && canEditStk && (
                  <button
                    type="button"
                    disabled={stkSaving}
                    onClick={async () => {
                      const ok = await saveStocktakes(stocktakes);
                      if (ok) ctx.notify('تم حفظ المسودة بنجاح', 'ok');
                    }}
                    className={`${btnSecondary} min-h-[36px] px-3 text-[12.5px] font-extrabold disabled:opacity-50`}
                  >
                    {stkSaving ? 'جاري الحفظ...' : 'حفظ مسودة'}
                  </button>
                )}
                {canAddStk && (
                  <button
                    type="button"
                    onClick={() => setStocktakeCreateOpen(true)}
                    className={`${btnSecondary} min-h-[36px] px-3 text-[12.5px] font-extrabold`}
                  >
                    <ClipboardCheck className="w-4 h-4 text-[var(--brand)]" />
                    <span>جرد جديد</span>
                  </button>
                )}
              </div>
            </div>

            {activeStk ? (
              <>
                {/* Search + Barcode + Filter Sheet Trigger */}
                <div className="shrink-0 flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                    <input
                      value={stkSearch}
                      onChange={(e) => setStkSearch(e.target.value)}
                      placeholder="بحث في محضر الجرد..."
                      className={`${inputCls} min-h-[44px] ps-9 pe-9 text-[14px]`}
                    />
                    {stkSearch && (
                      <button
                        type="button"
                        aria-label="مسح البحث"
                        onClick={() => setStkSearch('')}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-2)] absolute top-1/2 -translate-y-1/2 end-1.5 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  {activeStk.status !== 'approved' && canEditStk && (
                    <button
                      type="button"
                      onClick={() => setScanMode('stocktake')}
                      title="مسح باركود الجرد (+1)"
                      className={`${btnSecondary} shrink-0 min-h-[44px] px-3`}
                    >
                      <ScanBarcode className="w-5 h-5 text-[var(--brand)]" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setStkFilterOpen(true)}
                    aria-label="تصفية"
                    className={`shrink-0 min-h-[44px] px-3 rounded-[var(--r-btn)] border inline-flex items-center gap-1.5 text-[13px] font-extrabold cursor-pointer transition-colors ${
                      stkOnlyModified || sc === 'ORV-055'
                        ? 'bg-[var(--brand-soft)] border-[var(--brand)] text-[var(--brand)]'
                        : 'bg-[var(--card)] border-[var(--bd)] text-[var(--tx)]'
                    }`}
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                    <span>تصفية</span>
                  </button>
                </div>

                {/* Independent Scrollable Stocktake Lines */}
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pe-0.5">
                  <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
                    {stkVisibleLines.map(({ ln, origIdx }) => {
                      const diff = Math.round((ln.countedQty - ln.systemQty) * 100) / 100;
                      const lineLocked = activeStk.status === 'approved' || !canEditStk;
                      return (
                        <div key={ln.itemId} className="px-3.5 py-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="font-extrabold text-[15px] text-[var(--text)] truncate">{ln.itemName}</div>
                              <div className="text-[12.5px] font-bold text-[var(--text-muted)] tabular-nums mt-0.5">
                                البرنامج: {ln.systemQty} · الفعلية: {ln.countedQty} ·{' '}
                                <span className={`font-extrabold ${diff < 0 ? 'text-[var(--expense)]' : diff > 0 ? 'text-[var(--income)]' : 'text-[var(--text-muted)]'}`}>
                                  الفرق: {diff > 0 ? `+${diff}` : diff}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={lineLocked}
                                aria-label="إنقاص"
                                onClick={() => {
                                  const val = Math.max(0, Math.round((ln.countedQty - 1) * 100) / 100);
                                  setStocktakes((prev) =>
                                    prev.map((s) =>
                                      s.id === activeStk.id
                                        ? { ...s, lines: s.lines.map((r, rIdx) => (rIdx === origIdx ? { ...r, countedQty: val } : r)) }
                                        : s,
                                    ),
                                  );
                                }}
                                className="w-10 h-10 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
                              >
                                <Minus className="w-4 h-4" />
                              </button>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                disabled={lineLocked}
                                className={`${inputCls} w-16 min-h-[40px] py-1 text-center text-[15px] font-extrabold tabular-nums`}
                                value={ln.countedQty}
                                onChange={(e) => {
                                  const parsed = Number(e.target.value);
                                  const val = Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
                                  setStocktakes((prev) =>
                                    prev.map((s) =>
                                      s.id === activeStk.id
                                        ? { ...s, lines: s.lines.map((r, rIdx) => (rIdx === origIdx ? { ...r, countedQty: val } : r)) }
                                        : s,
                                    ),
                                  );
                                }}
                              />
                              <button
                                type="button"
                                disabled={lineLocked}
                                aria-label="زيادة"
                                onClick={() => {
                                  const val = Math.round((ln.countedQty + 1) * 100) / 100;
                                  setStocktakes((prev) =>
                                    prev.map((s) =>
                                      s.id === activeStk.id
                                        ? { ...s, lines: s.lines.map((r, rIdx) => (rIdx === origIdx ? { ...r, countedQty: val } : r)) }
                                        : s,
                                    ),
                                  );
                                }}
                                className="w-10 h-10 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
                              >
                                <Plus className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                          {diff !== 0 && (
                            <input
                              disabled={lineLocked}
                              className={`${inputCls} text-[13.5px]`}
                              value={ln.reason}
                              placeholder="سبب الفرق (إلزامي قبل الاعتماد)..."
                              onChange={(e) => {
                                const val = e.target.value;
                                setStocktakes((prev) =>
                                  prev.map((s) =>
                                    s.id === activeStk.id
                                      ? { ...s, lines: s.lines.map((r, rIdx) => (rIdx === origIdx ? { ...r, reason: val } : r)) }
                                      : s,
                                  ),
                                );
                              }}
                            />
                          )}
                        </div>
                      );
                    })}
                    {stkVisibleLines.length === 0 && (
                      <div className="py-6 text-center text-[13.5px] font-semibold text-[var(--text-muted)]">
                        {sc === 'ORV-055' || stkOnlyModified
                          ? 'لا توجد فروقات مسجلة في هذا المحضر.'
                          : 'لا توجد أصناف مطابقة داخل هذا المحضر.'}
                      </div>
                    )}
                  </div>
                </div>

                {/* Fixed Bottom Primary Action above nav bar */}
                <div className="shrink-0 pt-1">
                  {activeStk.status !== 'approved' && canApproveStk ? (
                    <button
                      type="button"
                      onClick={() => setStocktakeReviewOpen(true)}
                      className={`${btnEmerald} w-full min-h-[48px] text-[15px] font-extrabold`}
                    >
                      <CheckCircle2 className="w-5 h-5" />
                      <span>مراجعة واعتماد الجرد ({stkChangedLines.length})</span>
                    </button>
                  ) : canAddStk ? (
                    <button
                      type="button"
                      onClick={() => setStocktakeCreateOpen(true)}
                      className={`${btnPrimary} w-full min-h-[48px] text-[15px] font-extrabold`}
                    >
                      <ClipboardCheck className="w-5 h-5" />
                      <span>بدء محضر جرد جديد</span>
                    </button>
                  ) : null}
                </div>

                {/* Stocktake Filter & Picker Sheet */}
                <BottomSheet
                  open={stkFilterOpen}
                  title="خيارات وتصفية الجرد"
                  subtitle={activeStk.scope}
                  onClose={() => setStkFilterOpen(false)}
                  footer={
                    <button type="button" onClick={() => setStkFilterOpen(false)} className={`${btnPrimary} w-full`}>
                      عرض الأصناف ({stkVisibleLines.length})
                    </button>
                  }
                >
                  <div className="space-y-4">
                    <div>
                      <label className="block text-[12.5px] font-bold text-[var(--mu)] mb-1.5">اختر محضر الجرد</label>
                      <select
                        value={activeStk.id}
                        onChange={(e) => setActiveStkId(e.target.value)}
                        className={inputCls}
                      >
                        {stocktakes.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.id} · {s.scope} ({s.status === 'approved' ? 'معتمد' : 'مفتوح'})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[13.5px] font-bold text-[var(--text)]">
                      <span>عرض المنتجات المعدلة فقط ({stkChangedLines.length})</span>
                      <ToggleSwitch checked={stkOnlyModified} onChange={setStkOnlyModified} ariaLabel="عرض المنتجات المعدلة فقط" />
                    </div>
                  </div>
                </BottomSheet>
              </>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col justify-center">
                <EmptyState
                  text="لا توجد محاضر جرد مفتوحة حالياً."
                  action={
                    canAddStk ? (
                      <button type="button" onClick={() => setStocktakeCreateOpen(true)} className={btnPrimary}>
                        بدء أول محضر جرد
                      </button>
                    ) : undefined
                  }
                />
              </div>
            )}
          </>
        )}

        {/* Review Step Before Final Stocktake Approval */}
        <BottomSheet
          open={stocktakeReviewOpen}
          title="مراجعة محضر الجرد قبل الاعتماد"
          subtitle={activeStk ? `${activeStk.id} · ${activeStk.scope}` : undefined}
          onClose={() => {
            if (!stkApproving) setStocktakeReviewOpen(false);
          }}
          wide
          footer={
            <>
              <button type="button" disabled={stkApproving} onClick={() => setStocktakeReviewOpen(false)} className={btnSecondary}>
                تعديل العد
              </button>
              <button type="button" disabled={stkApproving} onClick={confirmApproveActiveStocktake} className={`${btnEmerald} flex-1 disabled:opacity-50`}>
                <CheckCircle2 className="w-4 h-4" />
                <span>{stkApproving ? 'جاري الاعتماد...' : 'اعتماد نهائي وترحيل الفروقات'}</span>
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className={`${cardCls} p-2.5`}>
                <div className="text-[12px] font-bold text-[var(--text-muted)]">إجمالي المفحوص</div>
                <div className="text-[17px] font-extrabold tabular-nums text-[var(--text)]">{activeStk?.lines.length || 0}</div>
              </div>
              <div className={`${cardCls} p-2.5`}>
                <div className="text-[12px] font-bold text-[var(--text-muted)]">بها فروقات</div>
                <div className="text-[17px] font-extrabold tabular-nums text-[var(--brand)]">{stkChangedLines.length}</div>
              </div>
              <div className={`${cardCls} p-2.5`}>
                <div className="text-[12px] font-bold text-[var(--text-muted)]">{canSeeItemCost ? 'الأثر المالي' : 'مطابقة'}</div>
                <div className={`text-[15px] font-extrabold tabular-nums ${stkVarianceValue < 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
                  {canSeeItemCost ? formatMoney(stkVarianceValue, curr, ctx.lang) : `${(activeStk?.lines.length || 0) - stkChangedLines.length}`}
                </div>
              </div>
            </div>

            {stkChangedLines.length > 0 ? (
              <div className={`${listGroupCls} divide-y divide-[var(--border)] max-h-[280px] overflow-y-auto`}>
                {stkChangedLines.map((ln) => {
                  const diff = Math.round((ln.countedQty - ln.systemQty) * 100) / 100;
                  return (
                    <div key={ln.itemId} className="px-3.5 py-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-[14px] text-[var(--text)] truncate">{ln.itemName}</span>
                        <span className={`font-extrabold text-[14px] tabular-nums shrink-0 ${diff < 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
                          {diff > 0 ? `+${diff}` : diff}
                        </span>
                      </div>
                      <div className="text-[12px] font-medium text-[var(--text-muted)] tabular-nums">
                        البرنامج: {ln.systemQty} ← الفعلية: {ln.countedQty}
                        {ln.reason ? ` · السبب: ${ln.reason}` : ' · يرجى كتابة سبب الفرق'}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className={`${cardCls} p-4 text-center text-[13.5px] font-bold text-[var(--income)]`}>
                جميع الكميات مطابقة تماماً لكمية البرنامج (لا توجد فروقات محاسبية).
              </div>
            )}
          </div>
        </BottomSheet>

        <BottomSheet
          open={stocktakeCreateOpen}
          title="فتح محضر جرد جديد"
          subtitle={isSoloSingleWarehouse ? 'اختر التصنيف المطلوب جرده' : 'اختر المستودع والتصنيف المطلوب جرده'}
          onClose={() => {
            if (!stkSaving) setStocktakeCreateOpen(false);
          }}
          footer={
            <>
              <button type="button" disabled={stkSaving} onClick={() => setStocktakeCreateOpen(false)} className={btnSecondary}>إلغاء</button>
              <button
                type="button"
                disabled={stkSaving}
                onClick={createNewStocktake}
                className={`${btnEmerald} disabled:opacity-50`}
              >
                <ClipboardCheck className="w-4 h-4" />
                <span>{stkSaving ? 'جاري الفتح...' : 'فتح المحضر'}</span>
              </button>
            </>
          }
        >
          <div className="space-y-3">
            {!isSoloSingleWarehouse && (
              <div>
                <label className="block text-[12px] font-bold text-[var(--text-muted)] mb-1">المستودع المستهدف</label>
                <select className={inputCls} value={selectedStkWhId} onChange={(e) => setSelectedStkWhId(e.target.value)}>
                  <option value="ALL">المستودع الافتراضي</option>
                  {nonDamagedStkWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-[12px] font-bold text-[var(--text-muted)] mb-1">تصنيف المنتجات</label>
              <select className={inputCls} value={selectedStkCatId} onChange={(e) => setSelectedStkCatId(e.target.value)}>
                <option value="ALL">جميع التصنيفات</option>
                {ctx.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>
        </BottomSheet>

        <ConfirmSheet
          open={Boolean(stkToDelete)}
          title="حذف مسودة الجرد"
          message={stkToDelete ? `هل أنت متأكد من حذف المسودة ${stkToDelete.id} (${stkToDelete.scope})؟ لا يؤثر ذلك على المخزون أو الحسابات.` : ''}
          confirmLabel="حذف المسودة"
          tone="danger"
          busy={stkSaving}
          onConfirm={handleDeleteDraftStocktake}
          onCancel={() => setStkToDelete(null)}
        />
        {sharedSheets}
      </div>
    );
  }

  return null;
}
