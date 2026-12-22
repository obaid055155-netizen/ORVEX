import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Barcode,
  Camera,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  MapPin,
  MessageCircle,
  Minus,
  MoreHorizontal,
  PackagePlus,
  Phone,
  Plus,
  Receipt,
  ScanBarcode,
  Search,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx, PartyRow } from '../lib/appTypes';
import { exportReportTablePDF, exportRowsXLSX } from '../lib/exportPdfExcel';
import { formatDateAr, formatMoney, formatNum, labelKind } from '../lib/i18n';
import { useDraftState } from '../lib/navContext';
import { buildDebtReminderWhatsAppText, buildStatementWhatsAppText } from '../lib/whatsapp';
import { generateZatcaTlv } from '../shared/zatca';
import { BarcodeScannerSheet } from './BarcodeScannerSheet';
import { WhatsAppShareSheet } from './WhatsAppShareSheet';
import {
  BottomSheet,
  Chip,
  EmptyState,
  PrintButton,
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
import { ModuleInternalNav } from './ModuleInternalNav';

interface StocktakeDraft {
  id: string;
  date: string;
  scope: string;
  whId?: string;
  status: 'counting' | 'review' | 'approved';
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
  const [customerFilter, setCustomerFilter] = useDraftState<'all' | 'debt' | 'over'>(ctx, 'customer_filter', 'all');
  const [supplierFilter, setSupplierFilter] = useDraftState<'all' | 'due' | 'overdue'>(ctx, 'supplier_filter', 'all');
  const [statementKindFilter, setStatementKindFilter] = useState<'all' | 'invoice' | 'payment' | 'return'>('all');
  const [inventoryFilter, setInventoryFilter] = useDraftState<'all' | 'low' | 'service' | 'damaged'>(ctx, 'inventory_filter', 'all');

  // Sheets for smooth quick entry without stacking forms on list pages
  const [addCustomerOpen, setAddCustomerOpen] = useState(false);
  const [addSupplierOpen, setAddSupplierOpen] = useState(false);
  const [quickReceiptOpen, setQuickReceiptOpen] = useState(false);
  const [quickPayOpen, setQuickPayOpen] = useState(false);
  const [partyStatementOpen, setPartyStatementOpen] = useState(false);
  const [addItemOpen, setAddItemOpen] = useState(false);
  const [itemMovesOpen, setItemMovesOpen] = useState(false);
  const [partyAdvancedOpen, setPartyAdvancedOpen] = useState(false);
  const [statementMoreOpen, setStatementMoreOpen] = useState(false);
  const [itemAdvancedOpen, setItemAdvancedOpen] = useState(false);
  const [invMoreOpen, setInvMoreOpen] = useState(false);
  const [stocktakeCreateOpen, setStocktakeCreateOpen] = useState(false);

  // Party form & inspector
  const activePartyId = ctx.screenParam?.partyId || '';
  const [selectedPartyId, setSelectedPartyId] = useDraftState(ctx, 'selected_party_id', activePartyId || ctx.parties[0]?.id || '');
  const [statementData, setStatementData] = useState<{
    rows: Array<{ date: string; docId?: string; docCode: string; kind: string; memo: string; debit: number; credit: number; balance: number }>;
    balance: number;
    invoices?: Array<{ id: string; code: string; kind: string; date: string; due_date?: string | null; total: number; paid: number; remaining: number; overdue?: boolean }>;
    summary?: { totalInvoices: number; totalReturns: number; totalPaid: number; totalVouchers: number; openInvoicesCount: number; overdueInvoicesCount: number };
  } | null>(null);

  const [, setPType] = useDraftState<'customer' | 'supplier'>(ctx, 'party_type', sc.startsWith('ORV-03') ? 'supplier' : 'customer');
  const [pName, setPName] = useDraftState(ctx, 'party_name', '');
  const [pShop, setPShop] = useDraftState(ctx, 'party_shop', '');
  const [pPhone, setPPhone] = useDraftState(ctx, 'party_phone', '');
  const [pCity, setPCity] = useDraftState(ctx, 'party_city', '');
  const [pAddress] = useDraftState(ctx, 'party_address', '');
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
  const [reallocReason, setReallocReason] = useDraftState(ctx, 'realloc_reason', '');

  // Inventory state
  const [itId, setItId] = useDraftState(ctx, 'item_id', '');
  const [itName, setItName] = useDraftState(ctx, 'item_name', '');
  const [itBarcode, setItBarcode] = useDraftState(ctx, 'item_barcode', '');
  const [itUnit, setItUnit] = useDraftState(ctx, 'item_unit', 'حبة');
  const [itFactor, setItFactor] = useDraftState(ctx, 'item_factor', 1);
  const [itIsService, setItIsService] = useDraftState(ctx, 'item_is_service', false);
  const [itPrice, setItPrice] = useDraftState(ctx, 'item_price', 0);
  const [itCost, setItCost] = useDraftState(ctx, 'item_cost', 0);
  const [itMin, setItMin] = useDraftState(ctx, 'item_min', ctx.settings.defaultMinStock ?? 5);
  const [selectedItemId, setSelectedItemId] = useDraftState(ctx, 'selected_item_id', ctx.items[0]?.id || '');
  const [itemMoves, setItemMoves] = useState<Array<{ date: string; type: string; loc: string; qty: number; value: number }>>([]);
  const [metaName, setMetaName] = useDraftState(ctx, 'meta_name', '');
  const [metaFactor, setMetaFactor] = useDraftState(ctx, 'meta_factor', 1);
  const [moveItemId, setMoveItemId] = useDraftState(ctx, 'move_item_id', ctx.items[0]?.id || '');
  const [moveQty, setMoveQty] = useDraftState(ctx, 'move_qty', 1);
  const [moveReason, setMoveReason] = useDraftState(ctx, 'move_reason', 'تالف');
  const [toLoc, setToLoc] = useDraftState(ctx, 'move_to_loc', '');

  // Stocktake drafts (ORV-052..057)
  const [stocktakes, setStocktakes] = useState<StocktakeDraft[]>([]);
  const [activeStkId, setActiveStkId] = useState('');
  const [selectedStkWhId, setSelectedStkWhId] = useState<string>('ALL');
  const [selectedStkCatId, setSelectedStkCatId] = useState<string>('ALL');

  // Aging & Credit Group Edit (ORV-027/028/035)
  const [agingByParty, setAgingByParty] = useState<Record<string, AgingPartyBucket>>({});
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

  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const overdueCutoff = useMemo(() => new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10), []);

  useEffect(() => {
    if ((partyStatementOpen || sc === 'ORV-025' || sc === 'ORV-033' || sc === 'ORV-024' || sc === 'ORV-032') && effectiveParty?.id) {
      apiFetch<{
        rows: Array<{ date: string; docId?: string; docCode: string; kind: string; memo: string; debit: number; credit: number; balance: number }>;
        balance: number;
        invoices?: Array<{ id: string; code: string; kind: string; date: string; due_date?: string | null; total: number; paid: number; remaining: number; overdue?: boolean }>;
        summary?: { totalInvoices: number; totalReturns: number; totalPaid: number; totalVouchers: number; openInvoicesCount: number; overdueInvoicesCount: number };
      }>(`/api/parties/${effectiveParty.id}/statement`)
        .then((d) => setStatementData(d))
        .catch(() => {
          // Offline fallback computed directly from cached docs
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
              totalInvoices: invs.reduce((s, d) => s + d.total, 0),
              totalReturns: docs.filter((d) => d.kind === (isSupParty ? 'purchase_return' : 'sale_return')).reduce((s, d) => s + Number(d.total || 0), 0),
              totalPaid: invs.reduce((s, d) => s + d.paid, 0),
              totalVouchers: docs.filter((d) => d.kind === (isSupParty ? 'payment' : 'receipt')).reduce((s, d) => s + Number(d.total || 0), 0),
              openInvoicesCount: invs.filter((d) => d.remaining > 0.01).length,
              overdueInvoicesCount: invs.filter((d) => d.overdue).length,
            },
          });
        });
    }
  }, [sc, partyStatementOpen, effectiveParty?.id, ctx.docs, todayStr, overdueCutoff]);

  useEffect(() => {
    if (['ORV-027', 'ORV-028', 'ORV-035'].includes(sc)) {
      const aType = sc === 'ORV-035' ? 'payable' : 'receivable';
      apiFetch<{ parties: AgingPartyBucket[] }>(`/api/reports/aging?type=${aType}`)
        .then((d) => {
          const map: Record<string, AgingPartyBucket> = {};
          for (const row of d.parties || []) map[row.partyId] = row;
          setAgingByParty(map);
        })
        .catch(() => undefined);
    }
  }, [sc, ctx.docs.length]);

  useEffect(() => {
    if ((itemMovesOpen || sc === 'ORV-044') && selectedItemId) {
      apiFetch<{ moves: Array<{ date: string; type: string; loc: string; qty: number; value: number }> }>(
        `/api/inventory/moves?itemId=${encodeURIComponent(selectedItemId)}`,
      )
        .then((d) => setItemMoves(d.moves || []))
        .catch(() => undefined);
    }
  }, [sc, itemMovesOpen, selectedItemId]);

  useEffect(() => {
    if (sc.startsWith('ORV-05') && Number(sc.slice(4)) >= 52) {
      apiFetch<{ value: StocktakeDraft[] | null }>('/api/kv/stocktakes')
        .then((d) => {
          const arr = d.value || [];
          setStocktakes(arr);
          if (!activeStkId && arr[0]) setActiveStkId(arr[0].id);
        })
        .catch(() => undefined);
    }
  }, [sc, activeStkId]);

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
      if (!targetStk || !targetStk.lines.some((l) => l.itemId === match.id)) {
        ctx.notify(`الصنف ${match.name} غير مدرج في محضر الجرد الحالي`, 'warn');
        return;
      }
      setStocktakes((prev) =>
        prev.map((s) =>
          s.id === targetId
            ? {
                ...s,
                lines: s.lines.map((ln) => (ln.itemId === match.id ? { ...ln, countedQty: ln.countedQty + 1 } : ln)),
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

  async function saveStocktakes(next: StocktakeDraft[]) {
    setStocktakes(next);
    await apiFetch('/api/kv/stocktakes', { method: 'POST', body: JSON.stringify({ value: next }) });
  }

  async function saveParty(isSup: boolean, closeSheet?: () => void) {
    try {
      await apiFetch('/api/parties', {
        method: 'POST',
        body: JSON.stringify({
          type: isSup ? 'supplier' : 'customer',
          entityKind: pEntityKind,
          name: pName,
          shopName: pShop,
          phone: pPhone,
          city: pCity,
          address: pAddress,
          lat: pLat,
          lng: pLng,
          creditLimit: pCredit,
          groupName: pGroup,
          opening: pOpening,
          repId: !isSup && pRepId ? pRepId : null,
        }),
      });
      setPName('');
      setPShop('');
      setPPhone('');
      setPCity('');
      setPOpening(0);
      setPRepId('');
      await ctx.refreshAll();
      ctx.notify('تم حفظ البيانات بنجاح', 'ok');
      if (closeSheet) {
        closeSheet();
      } else {
        ctx.go(isSup ? 'ORV-030' : 'ORV-022');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر الحفظ', 'err');
    }
  }

  function openSupplierPaySheet(partyId: string, invoice?: { id: string; code: string; remaining: number }) {
    setVPartyId(partyId);
    setVOrigDocId(invoice?.id || '');
    setVAmount(invoice ? Number(invoice.remaining || 0) : 0);
    setVMemo(invoice ? `سداد فاتورة شراء ${invoice.code}` : '');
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
    if (isSup) {
      const targetParty = ctx.parties.find((p) => p.id === vPartyId);
      if (vOrigDocId) {
        const inv = ctx.docs.find((d) => d.id === vOrigDocId && d.kind === 'purchase' && d.status === 'posted');
        if (inv && amt > Number(inv.remaining || 0) + 0.01) {
          ctx.notify(`المبلغ يتجاوز المتبقي على الفاتورة ${inv.code} (${formatMoney(inv.remaining, curr, ctx.lang)})`, 'warn');
          return;
        }
      }
      if (targetParty && amt > Number(targetParty.balance || 0) + 0.01) {
        ctx.notify(`الدفعة تتجاوز الرصيد المستحق للمورد (${formatMoney(targetParty.balance, curr, ctx.lang)})`, 'warn');
        return;
      }
    }
    setVSubmitting(true);
    try {
      const labelParty = ctx.parties.find((p) => p.id === vPartyId);
      await ctx.postDoc(
        {
          opId: vOpId,
          kind: isSup ? 'payment' : 'receipt',
          partyId: vPartyId || null,
          origDocId: isSup && vOrigDocId ? vOrigDocId : null,
          repId: !isSup ? ctx.user.repId || null : null,
          accountId: vAccountId || undefined,
          amount: amt,
          payMethod: vMethod,
          memo: vMemo,
        },
        isSup ? `سند دفع للمورد ${labelParty?.shop_name || labelParty?.name || ''}` : `سند قبض من ${labelParty?.shop_name || labelParty?.name || ''}`,
      );
      setVAmount(0);
      setVMemo('');
      setVOrigDocId('');
      setVAccountId('');
      setVOpId(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
      if (closeSheet) {
        closeSheet();
      } else {
        ctx.go(isSup ? 'ORV-030' : 'ORV-027');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'فشل ترحيل السند', 'err');
    } finally {
      setVSubmitting(false);
    }
  }

  async function saveNewItem(closeSheet?: () => void) {
    try {
      await apiFetch('/api/inventory/items', {
        method: 'POST',
        body: JSON.stringify({
          id: itId || undefined,
          name: itName,
          barcode: itBarcode,
          unitName: itUnit,
          unitFactor: itFactor,
          isService: itIsService,
          price: itPrice,
          cost: itCost,
          minStock: itMin,
        }),
      });
      setItName('');
      setItBarcode('');
      setItId('');
      await ctx.refreshAll();
      ctx.notify('تم حفظ الصنف بنجاح', 'ok');
      if (closeSheet) {
        closeSheet();
      } else {
        ctx.go('ORV-042');
      }
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر حفظ الصنف', 'err');
    }
  }

  // ==================== CUSTOMERS & COLLECTIONS SUB-TABS ====================
  const customerTabs = useMemo(
    () =>
      [
        { id: 'ORV-022', label: 'العملاء والذمم', count: ctx.parties.filter((p) => p.type === 'customer').length },
        { id: 'ORV-027', label: 'التحصيلات والمتأخرات' },
        { id: 'ORV-025', label: 'كشف حساب' },
        { id: 'ORV-028', label: 'حدود الائتمان' },
        { id: 'ORV-029', label: 'تخصيص الدفعات' },
      ].filter((t) => ctx.can(t.id, 'view')),
    [ctx],
  );

  // ==================== STANDALONE SUPPLIERS SUB-TABS ====================
  const supplierPurchaseTabs = useMemo(
    () =>
      [
        { id: 'ORV-030', label: 'الموردون', count: ctx.parties.filter((p) => p.type === 'supplier').length },
        { id: 'ORV-033', label: 'كشف حساب' },
        { id: 'ORV-035', label: 'المستحقات والأعمار' },
      ].filter((t) => ctx.can(t.id, 'view')),
    [ctx],
  );

  // ==================== UNIFIED PRODUCTS, INVENTORY & WAREHOUSES SUB-TABS ====================
  const isStocktakeScreen = ['ORV-052', 'ORV-053', 'ORV-054', 'ORV-055', 'ORV-056', 'ORV-057'].includes(sc);
  const lowStockCount = useMemo(() => ctx.items.filter((i) => !i.is_service && i.stockQty <= i.min_stock).length, [ctx.items]);
  const inventoryModuleTabs = useMemo(
    () =>
      [
        { id: 'ORV-042', label: 'الأصناف والأرصدة', count: ctx.items.length },
        { id: 'ORV-046', label: 'المستودعات' },
        { id: 'ORV-048', label: 'التحويلات' },
        { id: 'ORV-052', label: 'الجرد' },
        { id: 'ORV-045', label: 'التصنيفات والوحدات' },
        { id: 'ORV-047', label: 'الباركود' },
        { id: 'ORV-049', label: 'حد الطلب', count: lowStockCount },
        { id: 'ORV-050', label: 'التالف' },
        { id: 'ORV-051', label: 'التقييم' },
        { id: 'ORV-044', label: 'حركة الصنف' },
      ].filter((t) => ctx.can(t.id, 'view')),
    [ctx, lowStockCount],
  );
  const stocktakeTabs = useMemo(
    () =>
      [
        { id: 'ORV-052', label: 'محاضر الجرد', count: stocktakes.length },
        { id: 'ORV-054', label: 'العد الفعلي' },
        { id: 'ORV-055', label: 'الفروقات والأسباب' },
        { id: 'ORV-057', label: 'تقارير الجرد' },
      ].filter((t) => ctx.can(t.id, 'view')),
    [ctx, stocktakes.length],
  );

  function renderCustomerFormFields(isSup: boolean) {
    return (
      <div className="space-y-3">
        <div>
          <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">{isSup ? 'اسم المورد' : 'اسم العميل'}</label>
          <input className={inputCls} value={pName} onChange={(e) => setPName(e.target.value)} placeholder="الاسم الكامل" />
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">
              الجوال {ctx.settings.requirePartyPhone ? <span className="text-[var(--expense)]">(إلزامي)</span> : ''}
            </label>
            <input className={`${inputCls} tabular-nums`} value={pPhone} onChange={(e) => setPPhone(e.target.value)} placeholder="05xxxxxxxx" />
          </div>
          <div>
            <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">اسم المحل / المنشأة</label>
            <input className={inputCls} value={pShop} onChange={(e) => setPShop(e.target.value)} placeholder="اختياري" />
          </div>
        </div>
        <div>
          <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">رصيد افتتاحي</label>
          <input type="number" className={`${inputCls} tabular-nums`} value={pOpening} onChange={(e) => setPOpening(Number(e.target.value))} />
        </div>

        <button
          type="button"
          onClick={() => setPartyAdvancedOpen((v) => !v)}
          className="w-full min-h-[42px] px-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-between text-[12px] font-bold text-[var(--text-muted)] cursor-pointer"
        >
          <span>خيارات إضافية ({isSup ? 'العنوان ونوع الجهة' : 'الائتمان والموقع والمندوب'})</span>
          <ChevronDown className={`w-4 h-4 transition-transform ${partyAdvancedOpen ? 'rotate-180' : ''}`} />
        </button>

        {partyAdvancedOpen && (
          <div className="space-y-2.5 pt-1">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المدينة والعنوان</label>
              <input className={inputCls} value={pCity} onChange={(e) => setPCity(e.target.value)} placeholder="الرياض" />
            </div>
            {!isSup ? (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الحد الائتماني</label>
                    <input type="number" className={`${inputCls} tabular-nums`} value={pCredit} onChange={(e) => setPCredit(Number(e.target.value))} />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المجموعة</label>
                    <input className={inputCls} value={pGroup} onChange={(e) => setPGroup(e.target.value)} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">خط العرض (Latitude)</label>
                    <input className={`${inputCls} tabular-nums`} value={pLat} onChange={(e) => setPLat(e.target.value)} placeholder="24.7136" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">خط الطول (Longitude)</label>
                    <input className={`${inputCls} tabular-nums`} value={pLng} onChange={(e) => setPLng(e.target.value)} placeholder="46.6753" />
                  </div>
                </div>
                {ctx.user.roleKey !== 'sales' && ctx.custodyList.length > 0 && (
                  <div>
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المندوب المسؤول (اختياري)</label>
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
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">نوع الجهة</label>
                <select className={inputCls} value={pEntityKind} onChange={(e) => setPEntityKind(e.target.value as 'external' | 'owner_entity')}>
                  <option value="external">مورد خارجي</option>
                  <option value="owner_entity">جهة مالك / مصنع تابع</option>
                </select>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  function renderVoucherFields(isSup: boolean) {
    const list = ctx.parties.filter((p) => p.type === (isSup ? 'supplier' : 'customer'));
    const selectedParty = list.find((p) => p.id === vPartyId);
    const openPurchaseBills = isSup && vPartyId
      ? ctx.docs
          .filter((d) => d.kind === 'purchase' && d.status === 'posted' && d.party_id === vPartyId && Number(d.remaining || 0) > 0.01)
          .sort((a, b) => ((a.due_date || a.date) < (b.due_date || b.date) ? -1 : 1))
      : [];
    const cashBankAccounts = (ctx.accounting?.accounts || []).filter((a) => ['1000', '1010', '1020'].includes(a.code) || a.code.startsWith('10'));
    return (
      <div className="space-y-3">
        <div>
          <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">{isSup ? 'المورد' : 'العميل'}</label>
          <select
            className={inputCls}
            value={vPartyId}
            onChange={(e) => {
              setVPartyId(e.target.value);
              setVOrigDocId('');
            }}
          >
            <option value="">اختر الطرف...</option>
            {list.map((p) => (
              <option key={p.id} value={p.id}>
                {p.shop_name || p.name} (الرصيد: {formatMoney(p.balance, curr, ctx.lang)})
              </option>
            ))}
          </select>
        </div>

        {isSup && selectedParty && (
          <div className="rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="text-[var(--text-muted)]">الرصيد المستحق للمورد:</span>
              <strong className="tabular-nums text-[var(--brand)]">{formatMoney(selectedParty.balance, curr, ctx.lang)}</strong>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setVOrigDocId('')}
                className={`min-h-[38px] rounded-[var(--r-sm)] text-[11.5px] font-semibold cursor-pointer ${
                  !vOrigDocId ? 'orvex-pri-grad font-bold' : 'bg-[var(--surface)] text-[var(--text-muted)] border border-[var(--border)]'
                }`}
              >
                على حساب المورد العام
              </button>
              <button
                type="button"
                disabled={openPurchaseBills.length === 0}
                onClick={() => {
                  const first = openPurchaseBills[0];
                  if (first) {
                    setVOrigDocId(first.id);
                    setVAmount(Number(first.remaining || 0));
                    if (!vMemo) setVMemo(`سداد فاتورة شراء ${first.code}`);
                  }
                }}
                className={`min-h-[38px] rounded-[var(--r-sm)] text-[11.5px] font-semibold cursor-pointer disabled:opacity-45 ${
                  vOrigDocId ? 'orvex-pri-grad font-bold' : 'bg-[var(--surface)] text-[var(--text-muted)] border border-[var(--border)]'
                }`}
              >
                ربط بفاتورة ({openPurchaseBills.length})
              </button>
            </div>
            {vOrigDocId && openPurchaseBills.length > 0 && (
              <select
                className={inputCls}
                value={vOrigDocId}
                onChange={(e) => {
                  const id = e.target.value;
                  setVOrigDocId(id);
                  const found = openPurchaseBills.find((b) => b.id === id);
                  if (found) {
                    setVAmount(Number(found.remaining || 0));
                    setVMemo(`سداد فاتورة شراء ${found.code}`);
                  }
                }}
              >
                {openPurchaseBills.map((inv) => {
                  const isOver = Boolean(inv.due_date ? inv.due_date < todayStr : inv.date < overdueCutoff);
                  return (
                    <option key={inv.id} value={inv.id}>
                      {inv.code} · المتبقي {formatMoney(inv.remaining, curr, ctx.lang)} {isOver ? '(متأخرة)' : inv.due_date ? `(استحقاق ${inv.due_date})` : ''}
                    </option>
                  );
                })}
              </select>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المبلغ</label>
            <input type="number" min="0" step="0.01" className={`${inputCls} tabular-nums`} value={vAmount || ''} placeholder="0.00" onChange={(e) => setVAmount(Number(e.target.value))} />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">طريقة الدفع</label>
            <select className={inputCls} value={vMethod} onChange={(e) => setVMethod(e.target.value as 'cash' | 'bank')}>
              <option value="cash">نقدي</option>
              <option value="bank">تحويل بنكي</option>
            </select>
          </div>
        </div>
        {isSup && cashBankAccounts.length > 0 && (
          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الحساب الصادر (الصندوق / البنك)</label>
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
          <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">البيان / المرجع</label>
          <input className={inputCls} value={vMemo} onChange={(e) => setVMemo(e.target.value)} placeholder={isSup ? 'دفعة للمورد أو رقم الحوالة' : 'دفعة من الحساب'} />
        </div>
      </div>
    );
  }

  function renderItemFormFields() {
    return (
      <div className="space-y-3">
        <div>
          <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">اسم الصنف أو الخدمة</label>
          <input className={inputCls} value={itName} onChange={(e) => setItName(e.target.value)} placeholder="أدخل اسم الصنف" />
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">سعر البيع</label>
            <input type="number" className={`${inputCls} tabular-nums`} value={itPrice} onChange={(e) => setItPrice(Number(e.target.value))} />
          </div>
          <div>
            <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">التكلفة</label>
            <input type="number" className={`${inputCls} tabular-nums`} value={itCost} onChange={(e) => setItCost(Number(e.target.value))} />
          </div>
        </div>
        <div>
          <label className="block text-[11.5px] font-semibold text-[var(--text-muted)] mb-1">الباركود</label>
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

        <button
          type="button"
          onClick={() => setItemAdvancedOpen((v) => !v)}
          className="w-full min-h-[42px] px-3 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-between text-[12px] font-bold text-[var(--text-muted)] cursor-pointer"
        >
          <span>خيارات إضافية (الوحدة، حد الطلب، خدمة)</span>
          <ChevronDown className={`w-4 h-4 transition-transform ${itemAdvancedOpen ? 'rotate-180' : ''}`} />
        </button>

        {itemAdvancedOpen && (
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الوحدة الأساسية</label>
              <input className={inputCls} value={itUnit} onChange={(e) => setItUnit(e.target.value)} />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">معامل التحويل</label>
              <input type="number" className={`${inputCls} tabular-nums`} value={itFactor} onChange={(e) => setItFactor(Number(e.target.value))} />
            </div>
            <div className="col-span-2">
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">حد إعادة الطلب</label>
              <input type="number" className={`${inputCls} tabular-nums`} value={itMin} onChange={(e) => setItMin(Number(e.target.value))} />
            </div>
            <div className="col-span-2 pt-1 flex items-center justify-between gap-2 text-xs text-[var(--tx)]">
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
    </>
  );

  // ==================== ORV-022 / ORV-030 CUSTOMERS & SUPPLIERS LIST ====================
  if (sc === 'ORV-022' || sc === 'ORV-030') {
    const isSup = sc === 'ORV-030';
    const rawParties = ctx.parties.filter((p) => p.type === (isSup ? 'supplier' : 'customer'));
    const supStatsByParty = (p: PartyRow) => {
      const pDocs = ctx.docs.filter((d) => d.party_id === p.id && d.status === 'posted');
      const purchases = pDocs.filter((d) => d.kind === 'purchase');
      const returns = pDocs.filter((d) => d.kind === 'purchase_return');
      const vouchers = pDocs.filter((d) => d.kind === 'payment');
      const totalPurchases = purchases.reduce((s, d) => s + Number(d.total || 0), 0);
      const totalReturns = returns.reduce((s, d) => s + Number(d.total || 0), 0);
      const paidOnBills = purchases.reduce((s, d) => s + Number(d.paid || 0), 0);
      const voucherSum = vouchers.reduce((s, d) => s + Number(d.total || 0), 0);
      // Avoid double-counting payments linked to purchase invoices (orig_doc_id already updated paid)
      const unlinkedVoucherSum = vouchers.filter((d) => !d.orig_doc_id).reduce((s, d) => s + Number(d.total || 0), 0);
      const totalPaid = paidOnBills + unlinkedVoucherSum;
      const openBills = purchases
        .filter((d) => Number(d.remaining || 0) > 0.01)
        .sort((a, b) => ((a.due_date || a.date) < (b.due_date || b.date) ? -1 : 1));
      const overdueBills = openBills.filter((d) => Boolean(d.due_date ? d.due_date < todayStr : d.date < overdueCutoff));
      const earliestDue = openBills[0]?.due_date || openBills[0]?.date || '';
      return { totalPurchases, totalReturns, totalPaid, voucherSum, openBills, overdueBills, earliestDue };
    };
    const allOverdueBillsCount = isSup
      ? rawParties.reduce((sum, p) => sum + supStatsByParty(p).overdueBills.length, 0)
      : 0;

    const list = rawParties.filter((p) => {
      if (!isSup) {
        if (customerFilter === 'debt' && p.balance <= 0) return false;
        if (customerFilter === 'over' && (p.credit_limit <= 0 || p.balance <= p.credit_limit)) return false;
      } else {
        if (supplierFilter === 'due' && p.balance <= 0.01) return false;
        if (supplierFilter === 'overdue' && supStatsByParty(p).overdueBills.length === 0) return false;
      }
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return p.name.toLowerCase().includes(q) || (p.shop_name || '').toLowerCase().includes(q) || (p.phone || '').includes(q);
    });
    const totalBalance = rawParties.reduce((s, p) => s + Number(p.balance || 0), 0);
    const overLimitCount = !isSup
      ? rawParties.filter((p) => p.credit_limit > 0 && p.balance > p.credit_limit).length
      : allOverdueBillsCount;

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          title={isSup ? 'الموردون' : 'العملاء والتحصيلات'}
          subtitle={
            isSup
              ? `${rawParties.length} مورد · المستحق ${formatMoney(totalBalance, curr, ctx.lang)}`
              : `${rawParties.length} عميل · الأرصدة ${formatMoney(totalBalance, curr, ctx.lang)}`
          }
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              {!isSup && ctx.can('ORV-026', 'add') && (
                <button
                  type="button"
                  onClick={() => {
                    setVPartyId(rawParties[0]?.id || '');
                    setQuickReceiptOpen(true);
                  }}
                  className={btnSecondary}
                >
                  <Receipt className="w-4 h-4 text-[var(--income)]" />
                  <span>سند قبض</span>
                </button>
              )}
              {isSup && ctx.can('ORV-034', 'add') && (
                <button
                  type="button"
                  onClick={() => openSupplierPaySheet(rawParties.find((p) => p.balance > 0)?.id || rawParties[0]?.id || '')}
                  className={btnSecondary}
                >
                  <Receipt className="w-4 h-4 text-[var(--warning)]" />
                  <span>تسجيل دفعة</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setPType(isSup ? 'supplier' : 'customer');
                  setPCredit(ctx.settings.defaultCreditLimit ?? 5000);
                  if (!isSup) {
                    setAddCustomerOpen(true);
                  } else {
                    setAddSupplierOpen(true);
                  }
                }}
                className={btnPrimary}
              >
                <UserPlus className="w-4 h-4" />
                <span>{isSup ? 'إضافة مورد' : 'إضافة عميل'}</span>
              </button>
            </div>
          }
        />

        <ModuleInternalNav
          ctx={ctx}
          moduleId={isSup ? 'suppliers' : 'customers'}
          activeScreen={sc}
          mode="inline"
          metaByCode={{
            [sc]: `${rawParties.length}`,
          }}
        />

        {/* Unified KPI Summary Bar */}
        <div className={`${cardCls} grid grid-cols-3 divide-x divide-[var(--border)] text-center py-3 px-1`}>
          <div className="px-1.5">
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">{isSup ? 'الموردون' : 'العملاء'}</div>
            <div className="text-[16.5px] font-extrabold tabular-nums text-[var(--text)] mt-0.5">{rawParties.length}</div>
          </div>
          <div className="px-1.5">
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">{isSup ? 'المستحق' : 'الذمم'}</div>
            <div className={`text-[15px] font-extrabold tabular-nums mt-0.5 truncate amt ${totalBalance > 0 ? 'text-[var(--brand)]' : 'text-[var(--income)]'}`}>
              {formatMoney(totalBalance, curr, ctx.lang)}
            </div>
          </div>
          <div className="px-1.5">
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">{isSup ? 'فواتير متأخرة' : 'تجاوز الحد'}</div>
            <div className={`text-[16.5px] font-extrabold tabular-nums mt-0.5 ${overLimitCount > 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
              {overLimitCount}
            </div>
          </div>
        </div>

        {/* Compact Mobile Filter Toolbar */}
        <div className={`${cardCls} p-2.5 flex flex-col gap-2`}>
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isSup ? 'بحث باسم المورد أو المحل أو الجوال...' : 'بحث بالاسم أو المحل أو الجوال...'}
              className={`${inputCls} min-h-[42px] py-1.5 ps-9 pe-9 text-[14px]`}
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
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
            {(isSup
              ? [
                  { k: 'all', l: 'الكل' },
                  { k: 'due', l: 'مستحق لهم' },
                  { k: 'overdue', l: `متأخرة السداد (${allOverdueBillsCount})` },
                ]
              : [
                  { k: 'all', l: 'الكل' },
                  { k: 'debt', l: 'عليهم رصيد' },
                  { k: 'over', l: 'تجاوز الائتمان' },
                ]
            ).map((f) => {
              const active = isSup ? supplierFilter === f.k : customerFilter === f.k;
              return (
                <button
                  key={f.k}
                  type="button"
                  onClick={() => (isSup ? setSupplierFilter(f.k as typeof supplierFilter) : setCustomerFilter(f.k as typeof customerFilter))}
                  className={`min-h-[40px] px-3.5 rounded-[12px] text-[13px] font-bold cursor-pointer transition-colors whitespace-nowrap shadow-[var(--shadow-sm)] ${
                    active ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold' : 'bg-[var(--surface-2)] text-[var(--text-muted)] hover:border-[var(--pri)]/40'
                  }`}
                >
                  {f.l}
                </button>
              );
            })}
          </div>
        </div>

        {/* Compact Horizontal Inset Grouped Party List */}
        {list.length > 0 ? (
          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {list.map((p) => {
              const overLimit = !isSup && p.credit_limit > 0 && p.balance > p.credit_limit;
              const supStats = isSup ? supStatsByParty(p) : null;
              const partyDocs = ctx.docs.filter((d) => d.party_id === p.id && d.status === 'posted');
              const totalInvoiced = isSup
                ? supStats!.totalPurchases
                : partyDocs.filter((d) => d.kind === 'sale' || d.kind === 'pos').reduce((s, d) => s + Number(d.total || 0), 0);
              const totalCollected = isSup
                ? supStats!.totalPaid
                : partyDocs.filter((d) => d.kind === 'sale' || d.kind === 'pos').reduce((s, d) => s + Number(d.paid || 0), 0) +
                  partyDocs.filter((d) => (d.kind === 'receipt' || d.kind === 'installment_payment') && !d.orig_doc_id).reduce((s, d) => s + Number(d.total || 0), 0);

              const statusText =
                isSup && supStats && supStats.overdueBills.length > 0
                  ? `متأخر (${supStats.overdueBills.length})`
                  : overLimit
                    ? 'تجاوز الحد'
                    : p.balance > 0.01
                      ? isSup
                        ? 'مستحق'
                        : 'مديون'
                      : 'خالص';
              const statusTone =
                overLimit || (isSup && supStats && supStats.overdueBills.length > 0)
                  ? 'text-[var(--expense)]'
                  : p.balance > 0.01
                    ? 'text-[var(--warning)]'
                    : 'text-[var(--income)]';

              return (
                <div key={p.id} className="px-3.5 py-3 space-y-1.5 transition-colors hover:bg-[var(--surface-2)]/35">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setSelectedPartyId(p.id);
                      if (!isSup) setPartyStatementOpen(true);
                      else ctx.go('ORV-033', { partyId: p.id });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedPartyId(p.id);
                        if (!isSup) setPartyStatementOpen(true);
                        else ctx.go('ORV-033', { partyId: p.id });
                      }
                    }}
                    className="flex items-center justify-between gap-2.5 cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <span className="font-bold text-[15.5px] text-[var(--text)] leading-snug truncate">{p.shop_name || p.name}</span>
                      <span className={`text-[12px] font-bold shrink-0 ${statusTone}`}>· {statusText}</span>
                    </div>
                    <div
                      className={`tabular-nums font-extrabold text-[15.5px] shrink-0 ${
                        overLimit || (isSup && supStats && supStats.overdueBills.length > 0)
                          ? 'text-[var(--expense)]'
                          : p.balance > 0.01
                            ? 'text-[var(--brand)]'
                            : 'text-[var(--income)]'
                      }`}
                    >
                      {formatMoney(p.balance, curr, ctx.lang)}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div
                      onClick={() => {
                        setSelectedPartyId(p.id);
                        if (!isSup) setPartyStatementOpen(true);
                        else ctx.go('ORV-033', { partyId: p.id });
                      }}
                      className="min-w-0 flex-1 cursor-pointer space-y-0.5"
                    >
                      <div className="text-[12.5px] font-medium text-[var(--text-muted)] leading-snug flex flex-wrap items-center gap-1.5">
                        {p.shop_name && p.shop_name !== p.name ? <span className="font-semibold text-[var(--text)]/85">{p.name} ·</span> : null}
                        {p.phone ? (
                          <a
                            href={`tel:${p.phone}`}
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 text-[var(--brand)] font-semibold tabular-nums"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            <span>{p.phone}</span>
                          </a>
                        ) : (
                          <span>بدون جوال</span>
                        )}
                        {p.city ? <span>· {p.city}</span> : null}
                      </div>
                      <div className="text-[12px] font-medium text-[var(--text-muted)] tabular-nums">
                        {isSup ? 'مشتريات' : 'فواتير'} {formatNum(totalInvoiced)} / {isSup ? 'مدفوع' : 'محصل'} {formatNum(totalCollected)}
                        {isSup && supStats && supStats.openBills.length > 0 && (
                          <span className="text-[var(--warning)] font-semibold ms-1.5">
                            · فواتير مفتوحة: {supStats.openBills.length}
                            {supStats.earliestDue ? ` (${supStats.earliestDue})` : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isSup && !ctx.can('ORV-034', 'add')}
                        onClick={() => {
                          if (!isSup) {
                            setVPartyId(p.id);
                            setQuickReceiptOpen(true);
                          } else {
                            openSupplierPaySheet(p.id, supStats?.openBills[0]);
                          }
                        }}
                        aria-label={isSup ? 'تسجيل دفعة' : 'سند قبض'}
                        title={isSup ? 'تسجيل دفعة' : 'سند قبض'}
                        className="w-9 h-9 rounded-[var(--r-tile)] bg-[var(--income-soft)] text-[var(--income)] border border-[var(--income)]/20 inline-flex items-center justify-center cursor-pointer active:scale-95 disabled:opacity-45"
                      >
                        <Receipt className="w-4 h-4" />
                      </button>
                      {!isSup && p.balance > 0 && (
                        <button
                          type="button"
                          onClick={() => openDebtReminder(p)}
                          className="w-9 h-9 rounded-[var(--r-tile)] bg-[var(--surface-2)] border border-[var(--border)] inline-flex items-center justify-center cursor-pointer active:scale-95"
                          aria-label="تذكير واتساب"
                          title="تذكير مديونية عبر واتساب"
                        >
                          <MessageCircle className="w-4 h-4 text-[var(--income)]" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState text="لا توجد نتائج مطابقة للبحث أو التصفية." />
        )}

        {/* BottomSheet: Add Supplier (ORV-031) */}
        <BottomSheet
          open={addSupplierOpen}
          title="إضافة مورد جديد"
          subtitle="تعريف بيانات المورد ورقم التواصل والرصيد الافتتاحي"
          onClose={() => setAddSupplierOpen(false)}
          wide
          footer={
            <>
              <button type="button" onClick={() => setAddSupplierOpen(false)} className={btnSecondary}>
                إلغاء
              </button>
              <button type="button" onClick={() => saveParty(true, () => setAddSupplierOpen(false))} className={btnPrimary}>
                <CheckCircle2 className="w-4 h-4" />
                <span>حفظ المورد</span>
              </button>
            </>
          }
        >
          {renderCustomerFormFields(true)}
        </BottomSheet>

        {/* BottomSheet: Quick Supplier Payment (ORV-034) */}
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
                onClick={() => saveVoucher(true, () => setQuickPayOpen(false))}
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

        {/* BottomSheet: Add Customer (ORV-023) */}
        <BottomSheet
          open={addCustomerOpen}
          title="إضافة عميل جديد"
          subtitle="تعريف بيانات العميل والحد الائتماني والرصيد الافتتاحي"
          onClose={() => setAddCustomerOpen(false)}
          wide
          footer={
            <>
              <button type="button" onClick={() => setAddCustomerOpen(false)} className={btnSecondary}>
                إلغاء
              </button>
              <button type="button" onClick={() => saveParty(false, () => setAddCustomerOpen(false))} className={btnPrimary}>
                <CheckCircle2 className="w-4 h-4" />
                <span>حفظ العميل</span>
              </button>
            </>
          }
        >
          {renderCustomerFormFields(false)}
        </BottomSheet>

        {/* BottomSheet: Quick Receipt Voucher (ORV-026) */}
        <BottomSheet
          open={quickReceiptOpen}
          title="سند قبض سريع"
          subtitle="تسجيل دفعة من عميل وتحديث رصيده فوراً"
          onClose={() => setQuickReceiptOpen(false)}
          footer={
            <>
              <button type="button" onClick={() => setQuickReceiptOpen(false)} className={btnSecondary}>
                إلغاء
              </button>
              <button type="button" onClick={() => saveVoucher(false, () => setQuickReceiptOpen(false))} className={btnEmerald}>
                <CheckCircle2 className="w-4 h-4" />
                <span>اعتماد سند القبض</span>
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
          subtitle={effectiveParty ? `${effectiveParty.phone || ''} · الرصيد: ${formatMoney(statementData?.balance ?? effectiveParty.balance, curr, ctx.lang)}` : ''}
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
              <div className="py-5 text-center text-[12.5px] text-[var(--text-muted)]">لا توجد حركات مالية مسجلة لهذا العميل بعد.</div>
            )}
          </div>
        </BottomSheet>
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
        <SectionTabs tabs={isSup ? supplierPurchaseTabs : customerTabs} activeId={isSup ? 'ORV-030' : 'ORV-022'} onSelect={(id) => ctx.go(id)} />
        <div className={`${cardCls} p-3.5 space-y-3.5`}>
          {renderCustomerFormFields(isSup)}
          <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-[var(--border)]">
            <button type="button" onClick={() => saveParty(isSup)} className={`${btnPrimary} flex-1`}>
              <CheckCircle2 className="w-4 h-4" />
              <span>حفظ البيانات</span>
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

  // ==================== ORV-024 / ORV-025 / ORV-032 / ORV-033 PROFILE & STATEMENT ====================
  if (['ORV-024', 'ORV-025', 'ORV-032', 'ORV-033'].includes(sc)) {
    const isSup = sc === 'ORV-032' || sc === 'ORV-033';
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
            <div className="flex items-center gap-1.5 no-print">
              {effectiveParty && isSup && ctx.can('ORV-034', 'add') && (
                <button
                  type="button"
                  onClick={() => openSupplierPaySheet(effectiveParty.id, openBills[0])}
                  className={btnPrimary}
                >
                  <Receipt className="w-4 h-4" />
                  <span>تسجيل دفعة</span>
                </button>
              )}
              {effectiveParty && (
                <>
                  <button
                    type="button"
                    onClick={() => openPartyStatementWhatsApp(effectiveParty)}
                    className={btnEmerald}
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
                          { label: isSup ? 'إجمالي المشتريات' : 'إجمالي الفواتير', value: formatMoney(stmtSummary?.totalInvoices ?? 0, curr, ctx.lang) },
                          { label: isSup ? 'المدفوع' : 'المحصل', value: formatMoney(stmtSummary?.totalPaid ?? 0, curr, ctx.lang) },
                          { label: 'الرصيد المستحق', value: formatMoney(statementData?.balance ?? effectiveParty.balance, curr, ctx.lang) },
                        ],
                        qrValue: statementQrValue,
                        qrLabel: statementQrValue ? 'رمز ضريبي (QR)' : undefined,
                        lang: ctx.lang,
                      }).catch((e) => ctx.notify(e instanceof Error ? e.message : 'تعذر التصدير', 'err'))
                    }
                    className={btnSecondary}
                  >
                    <FileText className="w-4 h-4 text-[var(--expense)]" />
                    <span>PDF</span>
                  </button>
                </>
              )}
              <button
                type="button"
                aria-label="خيارات إضافية"
                onClick={() => setStatementMoreOpen(true)}
                className={btnSecondary}
              >
                <MoreHorizontal className="w-4 h-4" />
                <span>المزيد</span>
              </button>
            </div>
          }
        />
        <SectionTabs tabs={isSup ? supplierPurchaseTabs : customerTabs} activeId={isSup ? 'ORV-033' : 'ORV-025'} onSelect={(id) => ctx.go(id)} />

        <div className={`${cardCls} p-3 space-y-2.5 no-print`}>
          <select
            value={effectiveParty?.id || ''}
            onChange={(e) => setSelectedPartyId(e.target.value)}
            className={inputCls}
            aria-label={isSup ? 'اختر المورد' : 'اختر العميل'}
          >
            {partyList.map((p) => (
              <option key={p.id} value={p.id}>{p.shop_name || p.name}</option>
            ))}
          </select>
        </div>

        {effectiveParty && (
          <div className={`${cardCls} p-3.5 space-y-3`}>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-bold text-[16.5px] text-[var(--text)] leading-snug">{effectiveParty.shop_name || effectiveParty.name}</div>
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
                  <div className="text-[12px] font-semibold text-[var(--text-muted)]">الرصيد الدفتري</div>
                  <div className="text-[17.5px] font-extrabold tabular-nums text-[var(--brand)]">
                    {formatMoney(statementData?.balance ?? effectiveParty.balance, curr, ctx.lang)}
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
              <div className="grid grid-cols-3 gap-1.5 bg-[var(--surface-2)] rounded-[var(--r-tile)] p-2.5 text-center">
                <div>
                  <div className="text-[12px] font-semibold text-[var(--text-muted)]">{isSup ? 'المشتريات' : 'الفواتير'}</div>
                  <div className="text-[14px] font-bold tabular-nums text-[var(--text)] mt-0.5">{formatNum(stmtSummary.totalInvoices)}</div>
                </div>
                <div className="border-x border-[var(--border)] px-1">
                  <div className="text-[12px] font-semibold text-[var(--text-muted)]">المرتجعات</div>
                  <div className="text-[14px] font-bold tabular-nums text-[var(--warning)] mt-0.5">{formatNum(stmtSummary.totalReturns)}</div>
                </div>
                <div>
                  <div className="text-[12px] font-semibold text-[var(--text-muted)]">{isSup ? 'المدفوع' : 'المحصل'}</div>
                  <div className="text-[14px] font-bold tabular-nums text-[var(--income)] mt-0.5">{formatNum(stmtSummary.totalPaid)}</div>
                </div>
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
                    <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 tabular-nums truncate">
                      <span dir="ltr">{inv.date}</span>
                      {inv.due_date ? ` · استحقاق ${inv.due_date}` : ''} · الإجمالي {formatNum(inv.total)}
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
          {filteredRows.map((r, i) => (
            <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div className="text-[14.5px] font-bold text-[var(--text)] leading-snug truncate">
                  {r.docCode} · {labelKind(r.kind, ctx.lang)}
                </div>
                <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 leading-snug truncate">
                  <span dir="ltr" className="tabular-nums inline-block">{formatDateAr(r.date, ctx.lang)}</span>
                  {r.memo ? ` · ${r.memo}` : ''}
                </div>
              </div>
              <div className="text-end shrink-0">
                <div className={`text-[13px] font-bold tabular-nums ${r.debit > 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
                  {r.debit > 0 ? `مدين +${formatNum(r.debit)}` : `دائن -${formatNum(r.credit)}`}
                </div>
                <div className="text-[14.5px] font-extrabold tabular-nums text-[var(--brand)] mt-0.5">
                  {formatMoney(r.balance, curr, ctx.lang)}
                </div>
              </div>
            </div>
          ))}
          {filteredRows.length === 0 && (
            <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">لا توجد حركات مالية مطابقة للعرض.</div>
          )}
        </div>

        {/* Quick Payment BottomSheet inside Statement/Profile too */}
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
                onClick={() => saveVoucher(true, () => setQuickPayOpen(false))}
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
        <SectionTabs tabs={isSup ? supplierPurchaseTabs : customerTabs} activeId={sc} onSelect={(id) => ctx.go(id)} />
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
      const receipts = ctx.docs.filter((d) => d.kind === 'receipt' && d.status === 'posted');
      const invoices = ctx.docs.filter((d) => (d.kind === 'sale' || d.kind === 'pos') && d.status === 'posted');
      return (
        <div className="space-y-3">
          <ScreenHeader code="ORV-029" lang={ctx.lang} />
          <SectionTabs tabs={customerTabs} activeId="ORV-029" onSelect={(id) => ctx.go(id)} />
          <div className={`${cardCls} p-3.5 space-y-3`}>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">سند القبض المستهدف</label>
              <select className={inputCls} value={reallocReceipt} onChange={(e) => setReallocReceipt(e.target.value)}>
                <option value="">اختر السند...</option>
                {receipts.map((r) => (
                  <option key={r.id} value={r.id}>{r.code} — {r.party_name} ({formatMoney(r.total, curr, ctx.lang)})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">تخصيص على الفاتورة</label>
              <select className={inputCls} value={reallocTargetInv} onChange={(e) => setReallocTargetInv(e.target.value)}>
                <option value="">اختر الفاتورة...</option>
                {invoices.map((inv) => (
                  <option key={inv.id} value={inv.code}>{inv.code} — {inv.party_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">سبب إعادة التخصيص (إلزامي)</label>
              <input className={inputCls} value={reallocReason} onChange={(e) => setReallocReason(e.target.value)} />
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await apiFetch('/api/parties/reallocate', {
                    method: 'POST',
                    body: JSON.stringify({ receiptId: reallocReceipt, toInvoice: reallocTargetInv, reason: reallocReason }),
                  });
                  await ctx.refreshAll();
                  ctx.notify('تم توثيق إعادة التخصيص في سجل التدقيق', 'ok');
                } catch (err) {
                  ctx.notify(err instanceof Error ? err.message : 'تعذر إعادة التخصيص', 'err');
                }
              }}
              className={`${btnPrimary} w-full`}
            >
              تنفيذ إعادة التوزيع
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
                  setVPartyId(targetParties[0]?.id || '');
                  setQuickReceiptOpen(true);
                }}
                className={btnEmerald}
              >
                <Receipt className="w-4 h-4" />
                <span>سند قبض</span>
              </button>
            ) : undefined
          }
        />
        <SectionTabs tabs={isSupAging ? supplierPurchaseTabs : customerTabs} activeId={sc} onSelect={(id) => ctx.go(id)} />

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
        {targetParties.length > 0 ? (
          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {targetParties.map((p) => {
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
                          onClick={async () => {
                            try {
                              const res = await apiFetch<{ allocatedCount: number }>(`/api/parties/${p.id}/auto-allocate`, { method: 'POST' });
                              await ctx.refreshAll();
                              ctx.notify(`تمت تسوية ${res.allocatedCount} فاتورة بنظام FIFO`, 'ok');
                            } catch (err) {
                              ctx.notify(err instanceof Error ? err.message : 'تعذر التخصيص', 'err');
                            }
                          }}
                          className={`${btnEmerald} flex-1 min-h-[40px] px-3 py-1 text-[13px]`}
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>تسوية FIFO</span>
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
                onClick={async () => {
                  if (!editingCreditParty) return;
                  const orig = ctx.parties.find((x) => x.id === editingCreditParty.id);
                  if (!orig) return;
                  try {
                    await apiFetch('/api/parties', {
                      method: 'POST',
                      body: JSON.stringify({
                        id: orig.id,
                        type: orig.type,
                        entityKind: orig.entity_kind,
                        name: orig.name,
                        shopName: orig.shop_name,
                        phone: orig.phone,
                        city: orig.city,
                        address: orig.address,
                        lat: orig.lat,
                        lng: orig.lng,
                        creditLimit: editingCreditParty.creditLimit,
                        groupName: editingCreditParty.group,
                        opening: orig.opening,
                        branchId: orig.branch_id,
                      }),
                    });
                    setEditingCreditParty(null);
                    await ctx.refreshAll();
                    ctx.notify('تم تحديث المجموعة والحد الائتماني', 'ok');
                  } catch (err) {
                    ctx.notify(err instanceof Error ? err.message : 'تعذر الحفظ', 'err');
                  }
                }}
                className={btnPrimary}
              >
                حفظ التعديل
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
              <button type="button" onClick={() => saveVoucher(false, () => setQuickReceiptOpen(false))} className={btnEmerald}>اعتماد القبض</button>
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
    const items = ctx.items.filter((it) => {
      if (sc === 'ORV-049' && (it.is_service || it.stockQty > it.min_stock)) return false;
      if (inventoryFilter === 'low' && (it.is_service || it.stockQty > it.min_stock)) return false;
      if (inventoryFilter === 'service' && !it.is_service) return false;
      if (inventoryFilter === 'damaged' && it.damagedQty <= 0) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return it.name.toLowerCase().includes(q) || (it.barcode || '').toLowerCase().includes(q);
      }
      return true;
    });
    const canSeeCost =
      ctx.user.roleKey === 'owner' ||
      ctx.can('ORV-036', 'view') ||
      ctx.can('ORV-046', 'view') ||
      ctx.can('ORV-051', 'view') ||
      ctx.can('ORV-093', 'view') ||
      ctx.can('ORV-043', 'edit');
    const totalStockValue = ctx.items.reduce((s, i) => s + Number(i.stockValue || 0), 0);

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          subtitle={
            canSeeCost
              ? `${ctx.items.length} صنف · التقييم ${formatMoney(totalStockValue, curr, ctx.lang)} · نقص: ${lowStockCount}`
              : `${ctx.items.length} صنف · نقص: ${lowStockCount}`
          }
          actions={
            <div className="flex items-center gap-1.5">
              {ctx.can('ORV-043', 'add') && (
                <button
                  type="button"
                  onClick={() => {
                    setItMin(ctx.settings.defaultMinStock ?? 5);
                    setAddItemOpen(true);
                  }}
                  className={btnPrimary}
                >
                  <PackagePlus className="w-4 h-4" />
                  <span>إضافة صنف</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setInvMoreOpen(true)}
                className={btnSecondary}
                aria-label="خيارات التصدير"
              >
                <MoreHorizontal className="w-4 h-4" />
                <span>تصدير</span>
              </button>
            </div>
          }
        />

        <ModuleInternalNav
          ctx={ctx}
          moduleId="inventory"
          activeScreen={sc}
          mode={sc === 'ORV-042' ? 'inline' : 'strip'}
          metaByCode={{
            'ORV-042': `${ctx.items.length} صنف`,
            'ORV-046': `${ctx.warehouses?.length || 0} مخزن`,
            'ORV-049': `${lowStockCount} تنبيه`,
          }}
        />

        {sc === 'ORV-050' && (
          <div className={`${cardCls} p-3.5 space-y-2.5`}>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">عزل كمية تالفة / منتهية إلى حساب 1270</label>
              <select className={inputCls} value={moveItemId} onChange={(e) => setMoveItemId(e.target.value)}>
                {ctx.items.filter((i) => !i.is_service).map((i) => (
                  <option key={i.id} value={i.id}>{i.name} (المتاح بالمستودع: {i.whQty})</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الكمية</label>
                <input type="number" className={`${inputCls} tabular-nums`} value={moveQty} onChange={(e) => setMoveQty(Number(e.target.value))} />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">السبب</label>
                <input className={inputCls} value={moveReason} onChange={(e) => setMoveReason(e.target.value)} />
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await ctx.postDoc({ kind: 'isolate', reason: moveReason, lines: [{ itemId: moveItemId, qty: moveQty }] });
                } catch (err) {
                  ctx.notify(err instanceof Error ? err.message : 'فشل العزل', 'err');
                }
              }}
              className={`${btnDanger} w-full`}
            >
              <ShieldAlert className="w-4 h-4" />
              <span>عزل تالف معتمد</span>
            </button>
          </div>
        )}

        {/* Unified Inventory KPI Bar */}
        <div className={`${cardCls} grid ${canSeeCost ? 'grid-cols-3' : 'grid-cols-2'} divide-x divide-[var(--border)] text-center py-3 px-1`}>
          <div className="px-1.5">
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">الأصناف</div>
            <div className="text-[16.5px] font-extrabold tabular-nums text-[var(--text)] mt-0.5">{ctx.items.length}</div>
          </div>
          {canSeeCost && (
            <div className="px-1.5">
              <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">التقييم</div>
              <div className="text-[15px] font-extrabold tabular-nums text-[var(--brand)] mt-0.5 truncate amt">
                {formatMoney(totalStockValue, curr, ctx.lang)}
              </div>
            </div>
          )}
          <div className="px-1.5">
            <div className="text-[12.5px] font-semibold text-[var(--text-muted)]">نواقص</div>
            <div className={`text-[16.5px] font-extrabold tabular-nums mt-0.5 ${lowStockCount > 0 ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
              {lowStockCount}
            </div>
          </div>
        </div>

        {/* Compact Filter Toolbar */}
        <div className={`${cardCls} p-2.5 flex flex-col gap-2`}>
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث باسم الصنف أو الباركود..."
                className={`${inputCls} min-h-[42px] py-1.5 ps-9 pe-9 text-[14px]`}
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
              className={`${btnSecondary} shrink-0 min-h-[42px] px-3`}
            >
              <ScanBarcode className="w-4 h-4 text-[var(--brand)]" />
            </button>
          </div>
          {sc === 'ORV-042' && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
              {[
                { k: 'all', l: 'الكل' },
                { k: 'low', l: 'حد الطلب' },
                { k: 'damaged', l: 'به تالف' },
                { k: 'service', l: 'خدمات' },
              ].map((f) => (
                <button
                  key={f.k}
                  type="button"
                  onClick={() => setInventoryFilter(f.k as typeof inventoryFilter)}
                  className={`min-h-[40px] px-3.5 rounded-[12px] text-[13px] font-bold cursor-pointer transition-colors whitespace-nowrap shadow-[var(--shadow-sm)] ${
                    inventoryFilter === f.k
                      ? 'orvex-pri-grad text-[var(--onpri)] font-extrabold'
                      : 'bg-[var(--surface-2)] text-[var(--text-muted)] active:text-[var(--text)] hover:border-[var(--pri)]/40'
                  }`}
                >
                  {f.l}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Horizontal Inset Grouped Inventory List */}
        {items.length > 0 ? (
          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {items.map((it) => {
              const isLow = !it.is_service && it.stockQty <= it.min_stock;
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
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer active:bg-[var(--surface-2)]/70 hover:bg-[var(--surface-2)]/35 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-bold text-[15.5px] text-[var(--text)] leading-snug truncate">{it.name}</span>
                      {isLow && <span className="text-[12px] font-bold text-[var(--expense)] shrink-0">· نقص</span>}
                    </div>
                    <div className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 tabular-nums truncate">
                      {it.barcode || 'بدون باركود'} · {it.is_service ? 'خدمة' : it.unit_name}
                      {it.damagedQty > 0 ? ` · تالف ${it.damagedQty}` : ''}
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className={`text-[15px] font-extrabold tabular-nums ${isLow ? 'text-[var(--expense)]' : 'text-[var(--income)]'}`}>
                      {it.is_service ? 'خدمي' : `${formatNum(it.stockQty)} متاح`}
                    </div>
                    <div className="text-[13px] tabular-nums font-bold text-[var(--brand)] mt-0.5">{formatMoney(it.price, curr, ctx.lang)}</div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState text="لا توجد أصناف مطابقة." />
        )}

        {/* BottomSheet: Add Item (ORV-043) */}
        <BottomSheet
          open={addItemOpen}
          title="إضافة صنف أو خدمة جديدة"
          subtitle="تعريف الوحدة والباركود وأسعار البيع والتكلفة وحد الطلب"
          onClose={() => setAddItemOpen(false)}
          wide
          footer={
            <>
              <button type="button" onClick={() => setAddItemOpen(false)} className={btnSecondary}>إلغاء</button>
              <button type="button" onClick={() => saveNewItem(() => setAddItemOpen(false))} className={btnPrimary}>
                <CheckCircle2 className="w-4 h-4" />
                <span>حفظ الصنف</span>
              </button>
            </>
          }
        >
          {renderItemFormFields()}
        </BottomSheet>

        {/* BottomSheet: Item Movement Log (ORV-044) */}
        <BottomSheet
          open={itemMovesOpen}
          title={`حركة الصنف: ${ctx.items.find((x) => x.id === selectedItemId)?.name || ''}`}
          subtitle="سجل زمني لحركات التوريد والبيع والتحويل برصيد متراكم"
          onClose={() => setItemMovesOpen(false)}
          wide
        >
          <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
            {itemMoves.map((m, i) => (
              <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[14.5px] font-bold text-[var(--text)] truncate">{m.type}</div>
                  <div className="text-[12.5px] font-medium text-[var(--text-muted)] font-mono-num">
                    <span dir="ltr" className="inline-block">{formatDateAr(m.date, ctx.lang)}</span> · {m.loc}
                  </div>
                </div>
                <div className={`font-mono-num text-[15px] font-extrabold shrink-0 ${m.qty >= 0 ? 'text-[var(--income)]' : 'text-[var(--expense)]'}`}>
                  {m.qty >= 0 ? `+${m.qty}` : m.qty}
                </div>
              </div>
            ))}
            {itemMoves.length === 0 && <div className="py-6 text-center text-[14px] font-medium text-[var(--text-muted)]">لا توجد حركات مسجلة لهذا الصنف.</div>}
          </div>
        </BottomSheet>
        {/* BottomSheet: Export Inventory */}
        <BottomSheet
          open={invMoreOpen}
          title="تصدير قائمة المخزون"
          subtitle={`${items.length} صنف`}
          onClose={() => setInvMoreOpen(false)}
        >
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                setInvMoreOpen(false);
                exportReportTablePDF({
                  filename: 'orvex-inventory',
                  title: 'تقرير المخزون والأصناف',
                  companyName: ctx.settings.commercialName || ctx.settings.name,
                  taxNo: ctx.settings.taxNo,
                  headers: canSeeCost
                    ? ['الصنف', 'الباركود', 'المتاح', 'التكلفة', 'القيمة']
                    : ['الصنف', 'الباركود', 'المتاح', 'سعر البيع'],
                  rows: items.map((i) =>
                    canSeeCost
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
                  summaryPairs: canSeeCost
                    ? [{ label: 'إجمالي التقييم', value: formatMoney(totalStockValue, curr, ctx.lang) }]
                    : [{ label: 'عدد الأصناف', value: String(items.length) }],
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
                  'المخزون والأصناف',
                  canSeeCost
                    ? ['الاسم', 'الباركود', 'المتاح', 'التالف المعزول', 'التكلفة', 'القيمة']
                    : ['الاسم', 'الباركود', 'المتاح', 'سعر البيع', 'التالف المعزول'],
                  items.map((i) =>
                    canSeeCost
                      ? [i.name, i.barcode, i.stockQty, i.damagedQty, i.cost, i.stockValue]
                      : [i.name, i.barcode, i.stockQty, i.price, i.damagedQty],
                  ),
                  [ctx.settings.commercialName || ctx.settings.name, `قائمة المخزون (${items.length} صنف)`],
                );
              }}
              className={`${btnSecondary} w-full justify-start`}
            >
              <FileSpreadsheet className="w-4 h-4 text-[var(--income)]" />
              <span>تصدير جدول Excel</span>
            </button>
          </div>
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
        <ModuleInternalNav ctx={ctx} moduleId="inventory" activeScreen="ORV-042" mode="strip" />
        <div className={`${cardCls} p-3.5 space-y-3.5`}>
          {renderItemFormFields()}
          <button type="button" onClick={() => saveNewItem()} className={`${btnPrimary} w-full`}>
            <CheckCircle2 className="w-4 h-4" />
            <span>حفظ الصنف</span>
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
    const barcodeCode = labelItem?.barcode || labelItem?.sku || '628000000000';
    // Deterministic crisp barcode bar pattern from ASCII codes
    const barWidths = Array.from(barcodeCode).flatMap((ch, idx) => {
      const code = ch.charCodeAt(0) + idx;
      return [(code % 3) + 1, ((code >> 1) % 2) + 1, ((code >> 2) % 3) + 1, 1];
    });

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
              <PrintButton />
            </div>
          }
        />
        <ModuleInternalNav ctx={ctx} moduleId="inventory" activeScreen="ORV-047" mode="strip" />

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
              <div className="bg-[var(--paper-bg)] text-[var(--paper-ink)] rounded-[var(--r-tile)] p-4 border border-[var(--paper-border)] w-full max-w-[280px] space-y-1.5 shadow-[var(--shadow-sm)]">
                <div className="text-[12px] font-bold text-[var(--paper-muted)]">{ctx.settings.name}</div>
                <div className="font-bold text-[15px]">{labelItem.name}</div>
                <svg viewBox={`0 0 ${barWidths.reduce((a, b) => a + b, 0) + 12} 46`} className="w-full h-11 mx-auto" role="img" aria-label={barcodeCode}>
                  {(() => {
                    let x = 6;
                    return barWidths.map((w, i) => {
                      const el = i % 2 === 0 ? <rect key={i} x={x} y={2} width={w} height={42} fill="var(--paper-ink)" /> : null;
                      x += w;
                      return el;
                    });
                  })()}
                </svg>
                <div className="tabular-nums text-[12px] tracking-widest font-bold">{barcodeCode}</div>
                <div className="tabular-nums font-extrabold text-[15.5px] text-[var(--primary)] pt-1 border-t border-[var(--paper-border)]">
                  {formatMoney(labelItem.price, curr, ctx.lang)}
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
    let runQty = 0;
    const movesWithRunning = itemMoves.map((m) => {
      runQty = Math.round((runQty + m.qty) * 100) / 100;
      return { ...m, runQty };
    });
    return (
      <div className="space-y-3">
        <ScreenHeader code="ORV-044" lang={ctx.lang} />
        <ModuleInternalNav ctx={ctx} moduleId="inventory" activeScreen="ORV-044" mode="strip" />
        <div className={`${cardCls} p-3`}>
          <select value={selectedItemId} onChange={(e) => setSelectedItemId(e.target.value)} className={inputCls} aria-label="اختر الصنف">
            {ctx.items.map((it) => (
              <option key={it.id} value={it.id}>{it.name}</option>
            ))}
          </select>
        </div>
        <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
          {movesWithRunning.map((m, i) => (
            <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div className="text-[14.5px] font-bold text-[var(--text)] leading-snug truncate">{m.type}</div>
                <div className="text-[12.5px] font-medium text-[var(--text-muted)] tabular-nums mt-0.5 truncate">
                  <span dir="ltr" className="inline-block">{formatDateAr(m.date, ctx.lang)}</span> · {m.loc}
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
            <div className="p-6 text-center text-[14px] font-medium text-[var(--text-muted)]">لا توجد حركات مسجلة لهذا الصنف.</div>
          )}
        </div>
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
              {ctx.can('ORV-045', 'view') && (
                <button type="button" onClick={() => ctx.go('ORV-045')} className={sc === 'ORV-045' ? btnPrimary : btnSecondary}>
                  الوحدات
                </button>
              )}
              {ctx.can('ORV-046', 'view') && (
                <button type="button" onClick={() => ctx.go('ORV-046')} className={sc === 'ORV-046' ? btnPrimary : btnSecondary}>
                  المستودعات
                </button>
              )}
            </div>
          }
        />
        <ModuleInternalNav
          ctx={ctx}
          moduleId="inventory"
          activeScreen={sc}
          mode={sc === 'ORV-046' ? 'inline' : 'strip'}
          metaByCode={{
            'ORV-042': `${ctx.items.length} صنف`,
            'ORV-046': `${ctx.warehouses?.length || 0} مخزن`,
            'ORV-049': `${lowStockCount} تنبيه`,
          }}
        />

        <div className="space-y-3">
          <div className={`${cardCls} p-3.5 space-y-2.5`}>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">{isWh ? 'اسم المخزن الجديد' : 'اسم الوحدة / التصنيف'}</label>
              <input className={inputCls} value={metaName} onChange={(e) => setMetaName(e.target.value)} />
            </div>
            {!isWh && (
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">معامل التحويل</label>
                <input type="number" className={`${inputCls} tabular-nums`} value={metaFactor} onChange={(e) => setMetaFactor(Number(e.target.value))} />
              </div>
            )}
            <button
              type="button"
              onClick={async () => {
                try {
                  await apiFetch('/api/inventory/meta', {
                    method: 'POST',
                    body: JSON.stringify({ kind: isWh ? 'warehouse' : 'unit', name: metaName, factor: metaFactor }),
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
              <span>إضافة</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3">
            <div className={`${listGroupCls} p-3.5`}>
              <h3 className="font-extrabold text-[15.5px] text-[var(--text)] mb-2">{isWh ? 'المخازن والمستودعات' : 'التصنيفات'}</h3>
              <ul className="divide-y divide-[var(--border)] text-[14.5px] font-semibold text-[var(--text)]">
                {(isWh ? ctx.warehouses : ctx.categories).map((x) => (
                  <li key={x.id} className="py-2.5">{x.name}</li>
                ))}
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
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (sc === 'ORV-048') {
    return (
      <div className="space-y-3">
        <ScreenHeader code="ORV-048" lang={ctx.lang} />
        <ModuleInternalNav ctx={ctx} moduleId="inventory" activeScreen="ORV-048" mode="strip" />
        <div className={`${cardCls} p-3.5 space-y-3`}>
          <div>
            <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الصنف</label>
            <select className={inputCls} value={moveItemId} onChange={(e) => setMoveItemId(e.target.value)}>
              {ctx.items.filter((i) => !i.is_service).map((i) => (
                <option key={i.id} value={i.id}>{i.name} (متاح: {i.whQty})</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">إلى المخزن</label>
              <select className={inputCls} value={toLoc} onChange={(e) => setToLoc(e.target.value)}>
                <option value="">اختر المخزن...</option>
                {ctx.warehouses.map((w) => (
                  <option key={w.id} value={`wh:${w.id}`}>{w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">الكمية المحولة</label>
              <input type="number" className={`${inputCls} tabular-nums`} value={moveQty} onChange={(e) => setMoveQty(Number(e.target.value))} />
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              try {
                await ctx.postDoc({ kind: 'stock_transfer', toAccountId: toLoc, lines: [{ itemId: moveItemId, qty: moveQty }] });
              } catch (err) {
                ctx.notify(err instanceof Error ? err.message : 'تعذر التحويل', 'err');
              }
            }}
            className={`${btnPrimary} w-full`}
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

    async function createNewStocktake() {
      const whName =
        selectedStkWhId === 'ALL'
          ? 'جميع المستودعات'
          : ctx.warehouses.find((w) => w.id === selectedStkWhId)?.name || 'المستودع الرئيسي';
      const catName =
        selectedStkCatId === 'ALL'
          ? 'كل التصنيفات'
          : ctx.categories.find((c) => c.id === selectedStkCatId)?.name || '';
      const filteredItems = ctx.items.filter(
        (i) => !i.is_service && (selectedStkCatId === 'ALL' || i.category_id === selectedStkCatId),
      );
      const draft: StocktakeDraft = {
        id: `STK-${String(stocktakes.length + 1).padStart(3, '0')}`,
        date: new Date().toISOString().slice(0, 10),
        scope: `${whName}${catName ? ` · ${catName}` : ''}`,
        whId: selectedStkWhId,
        status: 'counting',
        lines: filteredItems.map((i) => {
          const sysQty = selectedStkWhId === 'ALL' ? i.whQty : i.whStocks?.[selectedStkWhId] ?? 0;
          return { itemId: i.id, itemName: i.name, systemQty: sysQty, countedQty: sysQty, reason: '' };
        }),
      };
      const next = [draft, ...stocktakes];
      await saveStocktakes(next);
      setActiveStkId(draft.id);
      ctx.notify(`تم فتح محضر الجرد ${draft.id} (${draft.scope})`, 'ok');
      ctx.go('ORV-054');
    }

    return (
      <div className="space-y-3">
        <ScreenHeader
          code={sc}
          lang={ctx.lang}
          actions={
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => setStocktakeCreateOpen(true)} className={btnPrimary}>
                <ClipboardCheck className="w-4 h-4" />
                <span>جرد جديد</span>
              </button>
              {ctx.can('ORV-056', 'approve') && (
                <button type="button" onClick={() => ctx.go('ORV-056')} className={btnSecondary}>اعتماد</button>
              )}
            </div>
          }
        />

        {isStocktakeScreen && (
          <ModuleInternalNav
            ctx={ctx}
            moduleId="inventory"
            activeScreen={sc}
            mode={sc === 'ORV-052' ? 'inline' : 'strip'}
            metaByCode={{
              'ORV-042': `${ctx.items.length} صنف`,
              'ORV-046': `${ctx.warehouses?.length || 0} مخزن`,
              'ORV-049': `${lowStockCount} تنبيه`,
            }}
          />
        )}

        {activeStk ? (
          <div className={`${cardCls} p-3.5 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
              <div className="min-w-0">
                <div className="font-bold text-[14px] tabular-nums text-[var(--text)]">
                  {activeStk.id} · <span dir="ltr" className="inline-block">{formatDateAr(activeStk.date, ctx.lang)}</span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">{activeStk.scope} · {activeStk.status === 'approved' ? 'معتمد' : 'قيد العد'}</div>
              </div>
              <select value={activeStk.id} onChange={(e) => setActiveStkId(e.target.value)} className={`${inputCls} w-auto`}>
                {stocktakes.map((s) => (
                  <option key={s.id} value={s.id}>{s.id} ({s.status})</option>
                ))}
              </select>
            </div>

            {/* Stocktake Camera Barcode Scan */}
            {activeStk.status !== 'approved' && (
              <button
                type="button"
                onClick={() => setScanMode('stocktake')}
                className={`${btnSecondary} w-full`}
              >
                <ScanBarcode className="w-4 h-4 text-[var(--brand)]" />
                <span>مسح باركود الجرد (+1 تلقائياً)</span>
              </button>
            )}

            {/* Horizontal Inset Grouped Counting Rows with One-Tap Steppers */}
            <div className={`${listGroupCls} divide-y divide-[var(--border)]`}>
              {activeStk.lines.map((ln, idx) => {
                const diff = Math.round((ln.countedQty - ln.systemQty) * 100) / 100;
                return (
                  <div key={ln.itemId} className="px-3.5 py-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-[14.5px] text-[var(--text)] truncate">{ln.itemName}</div>
                        <div className="text-[12.5px] font-medium text-[var(--text-muted)] tabular-nums mt-0.5">
                          النظام: {ln.systemQty} ·{' '}
                          <span className={`font-bold ${diff < 0 ? 'text-[var(--expense)]' : diff > 0 ? 'text-[var(--income)]' : 'text-[var(--text-muted)]'}`}>
                            الفرق: {diff}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={activeStk.status === 'approved'}
                          aria-label="إنقاص"
                          onClick={() => {
                            const val = Math.max(0, Math.round((ln.countedQty - 1) * 100) / 100);
                            setStocktakes((prev) =>
                              prev.map((s) =>
                                s.id === activeStk.id
                                  ? { ...s, lines: s.lines.map((r, rIdx) => (rIdx === idx ? { ...r, countedQty: val } : r)) }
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
                          disabled={activeStk.status === 'approved'}
                          className={`${inputCls} w-16 min-h-[40px] py-1 text-center text-[15px] font-extrabold tabular-nums`}
                          value={ln.countedQty}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setStocktakes((prev) =>
                              prev.map((s) =>
                                s.id === activeStk.id
                                  ? { ...s, lines: s.lines.map((r, rIdx) => (rIdx === idx ? { ...r, countedQty: val } : r)) }
                                  : s,
                              ),
                            );
                          }}
                        />
                        <button
                          type="button"
                          disabled={activeStk.status === 'approved'}
                          aria-label="زيادة"
                          onClick={() => {
                            const val = Math.round((ln.countedQty + 1) * 100) / 100;
                            setStocktakes((prev) =>
                              prev.map((s) =>
                                s.id === activeStk.id
                                  ? { ...s, lines: s.lines.map((r, rIdx) => (rIdx === idx ? { ...r, countedQty: val } : r)) }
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
                        disabled={activeStk.status === 'approved'}
                        className={`${inputCls} text-[13.5px]`}
                        value={ln.reason}
                        placeholder="سبب الفرق (إلزامي)..."
                        onChange={(e) => {
                          const val = e.target.value;
                          setStocktakes((prev) =>
                            prev.map((s) =>
                              s.id === activeStk.id
                                ? { ...s, lines: s.lines.map((r, rIdx) => (rIdx === idx ? { ...r, reason: val } : r)) }
                                : s,
                            ),
                          );
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {activeStk.status !== 'approved' && (
              <div className="flex flex-wrap gap-2 pt-2">
                <button type="button" onClick={() => saveStocktakes(stocktakes)} className={btnSecondary}>
                  حفظ العد الفعلي
                </button>
                {ctx.can('ORV-056', 'approve') && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const changed = activeStk.lines.filter((l) => l.countedQty !== l.systemQty);
                        if (changed.length > 0) {
                          const locOverride = activeStk.whId && activeStk.whId !== 'ALL' ? `wh:${activeStk.whId}` : undefined;
                          await ctx.postDoc({
                            kind: 'stocktake',
                            reason: changed.map((c) => c.reason).join(' / ') || 'تسوية جرد',
                            lines: changed.map((c) => (locOverride ? { ...c, loc: locOverride } : c)),
                          });
                        }
                        const next = stocktakes.map((s) => (s.id === activeStk.id ? { ...s, status: 'approved' as const } : s));
                        await saveStocktakes(next);
                        ctx.notify('تم اعتماد تسوية الجرد وترحيل فروقاتها', 'ok');
                      } catch (err) {
                        ctx.notify(err instanceof Error ? err.message : 'تعذر الاعتماد', 'err');
                      }
                    }}
                    className={`${btnEmerald} flex-1`}
                  >
                    اعتماد وترحيل الفروقات
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <EmptyState
            text="لا توجد محاضر جرد مفتوحة حالياً."
            action={
              <button type="button" onClick={() => setStocktakeCreateOpen(true)} className={btnPrimary}>
                بدء أول محضر جرد
              </button>
            }
          />
        )}

        <BottomSheet
          open={stocktakeCreateOpen}
          title="فتح محضر جرد جديد"
          subtitle="اختر المستودع والتصنيف المطلوب جرده"
          onClose={() => setStocktakeCreateOpen(false)}
          footer={
            <>
              <button type="button" onClick={() => setStocktakeCreateOpen(false)} className={btnSecondary}>إلغاء</button>
              <button
                type="button"
                onClick={async () => {
                  await createNewStocktake();
                  setStocktakeCreateOpen(false);
                }}
                className={btnEmerald}
              >
                <ClipboardCheck className="w-4 h-4" />
                <span>فتح المحضر</span>
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">المستودع المستهدف</label>
              <select className={inputCls} value={selectedStkWhId} onChange={(e) => setSelectedStkWhId(e.target.value)}>
                <option value="ALL">المستودع الافتراضي</option>
                {ctx.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1">تصنيف الأصناف</label>
              <select className={inputCls} value={selectedStkCatId} onChange={(e) => setSelectedStkCatId(e.target.value)}>
                <option value="ALL">جميع التصنيفات</option>
                {ctx.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>
        </BottomSheet>
        {sharedSheets}
      </div>
    );
  }

  return null;
}
