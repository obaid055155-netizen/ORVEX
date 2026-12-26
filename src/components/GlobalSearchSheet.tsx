import React, { useMemo, useState } from 'react';
import {
  FileText,
  History,
  LayoutGrid,
  Package,
  ScanBarcode,
  Search,
  Truck,
  Users,
  X,
} from 'lucide-react';
import type { AppCtx } from '../lib/appTypes';
import { formatDateAr, formatMoney, formatNum, labelKind } from '../lib/i18n';
import { getModuleForScreen } from '../lib/navContext';
import { SCREENS } from '../shared/catalog';
import { DOC_KIND_VIEW_SCREENS } from '../shared/workerJobs';
import { BarcodeScannerSheet } from './BarcodeScannerSheet';
import { BottomSheet, EmptyState, btnSecondary, inputCls } from './UiPrimitives';

type SearchTab = 'all' | 'screens' | 'parties' | 'items' | 'docs';

const RECENT_STORAGE_KEY = 'orvex_global_search_recent';

function loadRecentQueries(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 6).map(String) : [];
  } catch {
    return [];
  }
}

function saveRecentQuery(q: string): string[] {
  const clean = q.trim();
  if (clean.length < 2) return loadRecentQueries();
  const next = [clean, ...loadRecentQueries().filter((x) => x !== clean)].slice(0, 6);
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function GlobalSearchSheet({
  ctx,
  open,
  onClose,
}: {
  ctx: AppCtx;
  open: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<SearchTab>('all');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>(() => loadRecentQueries());

  const permittedScreens = useMemo(() => {
    return SCREENS.filter((s) => {
      if (s.id <= 6 || s.code === 'ORV-008' || s.code === 'ORV-009') return false;
      return ctx.can(s.code, 'view');
    });
  }, [ctx]);

  const canCustomers = ctx.can('ORV-022', 'view');
  const canSuppliers = ctx.can('ORV-030', 'view');
  const canItems = ctx.can('ORV-042', 'view') || ctx.can('ORV-142', 'view');
  const canSalesDocs = ctx.can('ORV-012', 'view') || ctx.can('ORV-016', 'view');
  const canPurchDocs = ctx.can('ORV-036', 'view') || ctx.can('ORV-037', 'view') || ctx.can('ORV-038', 'view');

  const q = query.trim().toLowerCase();

  const screenMatches = useMemo(() => {
    if (!q) return permittedScreens.slice(0, 8);
    return permittedScreens
      .filter((s) => {
        const corpus = `${s.code} ${s.nameAr} ${s.nameEn} ${s.goalAr} ${s.itemsAr}`.toLowerCase();
        return corpus.includes(q);
      })
      .slice(0, 12);
  }, [permittedScreens, q]);

  const partyMatches = useMemo(() => {
    if (ctx.user.roleKey === 'platform') return [];
    const allowed = ctx.parties.filter((p) => (p.type === 'customer' ? canCustomers : canSuppliers));
    if (!q) return allowed.slice(0, 6);
    return allowed
      .filter((p) =>
        `${p.name} ${p.shop_name || ''} ${p.phone || ''} ${p.code || ''}`.toLowerCase().includes(q),
      )
      .slice(0, 12);
  }, [ctx.parties, ctx.user.roleKey, canCustomers, canSuppliers, q]);

  const itemMatches = useMemo(() => {
    if (ctx.user.roleKey === 'platform' || !canItems) return [];
    if (!q) return ctx.items.slice(0, 6);
    return ctx.items
      .filter((it) => `${it.name} ${it.sku || ''} ${it.barcode || ''}`.toLowerCase().includes(q))
      .slice(0, 12);
  }, [ctx.items, ctx.user.roleKey, canItems, q]);

  const canAnyDocs = useMemo(
    () =>
      Object.values(DOC_KIND_VIEW_SCREENS).some((screens) =>
        screens.some((sc) => ctx.can(sc, 'view')),
      ),
    [ctx],
  );

  const docMatches = useMemo(() => {
    if (ctx.user.roleKey === 'platform') return [];
    const allowed = ctx.docs.filter((d) => {
      if (ctx.user.roleKey === 'owner') return true;
      const screens = DOC_KIND_VIEW_SCREENS[String(d.kind || '')];
      if (!screens || screens.length === 0) return false;
      return screens.some((sc) => ctx.can(sc, 'view'));
    });
    if (!q) return allowed.slice(0, 6);
    return allowed
      .filter((d) => `${d.code} ${d.supplier_invoice_no || ''} ${d.party_name || ''} ${d.memo || ''}`.toLowerCase().includes(q))
      .slice(0, 12);
  }, [ctx, q]);

  const currency = ctx.settings.currency || 'SAR';

  const commitJump = (screenCode: string, param?: Record<string, string>) => {
    if (q) setRecent(saveRecentQuery(query));
    onClose();
    ctx.go(screenCode, param || null);
  };

  const tabs: Array<{ id: SearchTab; label: string; count: number }> = [
    {
      id: 'all',
      label: 'الكل',
      count: screenMatches.length + partyMatches.length + itemMatches.length + docMatches.length,
    },
    { id: 'screens', label: 'الشاشات', count: screenMatches.length },
    ...(partyMatches.length > 0 || canCustomers || canSuppliers
      ? [{ id: 'parties' as const, label: 'العملاء والموردون', count: partyMatches.length }]
      : []),
    ...(canItems ? [{ id: 'items' as const, label: 'الأصناف', count: itemMatches.length }] : []),
    ...(canAnyDocs || canSalesDocs || canPurchDocs ? [{ id: 'docs' as const, label: 'الفواتير', count: docMatches.length }] : []),
  ];

  const showScreens = tab === 'all' || tab === 'screens';
  const showParties = (tab === 'all' || tab === 'parties') && (canCustomers || canSuppliers);
  const showItems = (tab === 'all' || tab === 'items') && canItems;
  const showDocs = (tab === 'all' || tab === 'docs') && (canAnyDocs || canSalesDocs || canPurchDocs);

  return (
    <>
      <BottomSheet
        open={open}
        title="البحث الشامل السريع"
        subtitle="ابحث في الفواتير، الأصناف، الباركود، العملاء، والشاشات المسموحة"
        onClose={onClose}
      >
        <div className="space-y-3">
          {/* Search Input + Camera Barcode Trigger */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--brand)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                autoFocus
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="اسم عميل، صنف، باركود، رقم فاتورة..."
                className={`${inputCls} ps-9 pe-9`}
              />
              {query && (
                <button
                  type="button"
                  aria-label="مسح البحث"
                  onClick={() => setQuery('')}
                  className="absolute top-1/2 -translate-y-1/2 end-1.5 w-9 h-9 inline-flex items-center justify-center rounded-[var(--r-xs)] text-[var(--mu)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {canItems && (
              <button
                type="button"
                aria-label="مسح باركود بالكاميرا"
                onClick={() => setScannerOpen(true)}
                className={`${btnSecondary} min-w-[48px] px-3`}
              >
                <ScanBarcode className="w-5 h-5 text-[var(--pri)]" />
              </button>
            )}
          </div>

          {/* Recent Queries */}
          {!q && recent.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
              <History className="w-4 h-4 text-[var(--mu)] shrink-0" />
              {recent.map((rq) => (
                <button
                  key={rq}
                  type="button"
                  onClick={() => setQuery(rq)}
                  className="min-h-[40px] px-3 py-1.5 rounded-[12px] border border-[var(--bd)] bg-[var(--surface-2)] text-[12px] font-semibold text-[var(--tx)] whitespace-nowrap shrink-0 cursor-pointer active:scale-95 transition-transform shadow-sm"
                >
                  {rq}
                </button>
              ))}
            </div>
          )}

          {/* Category Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`min-h-[40px] px-3.5 rounded-[12px] text-[12.5px] whitespace-nowrap shrink-0 cursor-pointer transition-all active:scale-95 shadow-sm ${
                  tab === t.id
                    ? 'orvex-pri-grad font-bold text-[var(--onpri)]'
                    : 'bg-[var(--surface-2)] text-[var(--mu)] font-semibold border border-[var(--bd)]/60 hover:text-[var(--tx)]'
                }`}
              >
                {t.label} ({t.count})
              </button>
            ))}
          </div>

          {/* Results */}
          <div className="space-y-3.5 max-h-[54vh] overflow-y-auto pe-0.5">
            {showItems && itemMatches.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[13px] font-extrabold text-[var(--mu)] flex items-center gap-1.5 px-1">
                  <Package className="w-4 h-4 text-[var(--ok)]" />
                  <span>الأصناف والمنتجات</span>
                </div>
                <div className="divide-y divide-[var(--bd)] rounded-[var(--r-card)] border border-[var(--bd)] bg-[var(--card)] overflow-hidden">
                  {itemMatches.map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => {
                        if (ctx.can('ORV-142', 'view')) {
                          commitJump('ORV-142', { q: it.barcode || it.sku || it.name });
                        } else {
                          commitJump('ORV-042');
                        }
                      }}
                      className="w-full min-h-[54px] px-3.5 py-2.5 active:bg-[var(--surface-2)] flex items-center justify-between gap-2 text-start cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[14.5px] font-bold text-[var(--tx)] truncate">{it.name}</div>
                        <div className="text-[12.5px] font-medium text-[var(--mu)] flex items-center gap-2 mt-0.5">
                          <span dir="ltr" className="tabular-nums">{it.barcode || it.sku || '—'}</span>
                          <span>·</span>
                          <span>الرصيد: {it.is_service ? 'خدمة' : formatNum(it.whQty, 0)}</span>
                        </div>
                      </div>
                      <div className="text-[15px] font-extrabold tabular-nums text-[var(--pri)] shrink-0">
                        {formatMoney(it.price, currency, ctx.lang)}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {showParties && partyMatches.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[13px] font-extrabold text-[var(--mu)] flex items-center gap-1.5 px-1">
                  <Users className="w-4 h-4 text-[var(--pri)]" />
                  <span>العملاء والموردون</span>
                </div>
                <div className="divide-y divide-[var(--bd)] rounded-[var(--r-card)] border border-[var(--bd)] bg-[var(--card)] overflow-hidden">
                  {partyMatches.map((p) => {
                    const isSup = p.type === 'supplier';
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          commitJump(
                            isSup
                              ? ctx.can('ORV-032', 'view')
                                ? 'ORV-032'
                                : 'ORV-030'
                              : ctx.can('ORV-024', 'view')
                                ? 'ORV-024'
                                : 'ORV-022',
                            { partyId: p.id },
                          )
                        }
                        className="w-full min-h-[54px] px-3.5 py-2.5 active:bg-[var(--surface-2)] flex items-center justify-between gap-2 text-start cursor-pointer"
                      >
                        <div className="min-w-0 flex-1 flex items-center gap-2.5">
                          {isSup ? (
                            <Truck className="w-4 h-4 text-[var(--wa)] shrink-0" />
                          ) : (
                            <Users className="w-4 h-4 text-[var(--pri)] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-[14.5px] font-bold text-[var(--tx)] truncate">{p.name}</div>
                            <div className="text-[12.5px] font-medium text-[var(--mu)] truncate mt-0.5">
                              {isSup ? 'مورد' : 'عميل'} {p.phone ? `· ${p.phone}` : ''}
                            </div>
                          </div>
                        </div>
                        <div
                          className={`text-[15px] font-extrabold tabular-nums shrink-0 ${
                            p.balance > 0 ? (isSup ? 'text-[var(--wa)]' : 'text-[var(--er)]') : 'text-[var(--ok)]'
                          }`}
                        >
                          {formatMoney(p.balance, currency, ctx.lang)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {showDocs && docMatches.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[13px] font-extrabold text-[var(--mu)] flex items-center gap-1.5 px-1">
                  <FileText className="w-4 h-4 text-[var(--accent)]" />
                  <span>الفواتير والمستندات</span>
                </div>
                <div className="divide-y divide-[var(--bd)] rounded-[var(--r-card)] border border-[var(--bd)] bg-[var(--card)] overflow-hidden">
                  {docMatches.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => commitJump('ORV-016', { docId: d.id })}
                      className="w-full min-h-[54px] px-3.5 py-2.5 active:bg-[var(--surface-2)] flex items-center justify-between gap-2 text-start cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[14.5px] font-bold text-[var(--tx)] flex items-center gap-1.5">
                          <span dir="ltr" className="text-[var(--pri)] font-extrabold">{d.code}</span>
                          <span>·</span>
                          <span className="truncate">{labelKind(d.kind, ctx.lang)}</span>
                        </div>
                        <div className="text-[12.5px] font-medium text-[var(--mu)] truncate mt-0.5">
                          {d.party_name || 'نقدي'} · {formatDateAr(d.date, ctx.lang)}
                        </div>
                      </div>
                      <div className="text-[15px] font-extrabold tabular-nums text-[var(--tx)] shrink-0">
                        {formatMoney(d.total, d.currency || currency, ctx.lang)}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {showScreens && screenMatches.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[13px] font-extrabold text-[var(--mu)] flex items-center gap-1.5 px-1">
                  <LayoutGrid className="w-4 h-4 text-[var(--pri)]" />
                  <span>الشاشات والأقسام</span>
                </div>
                <div className="divide-y divide-[var(--bd)] rounded-[var(--r-card)] border border-[var(--bd)] bg-[var(--card)] overflow-hidden">
                  {screenMatches.map((sc) => {
                    const mod = getModuleForScreen(sc.code);
                    return (
                      <button
                        key={sc.code}
                        type="button"
                        onClick={() => commitJump(sc.code)}
                        className="w-full min-h-[52px] text-start px-3.5 py-2.5 active:bg-[var(--surface-2)] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-[14.5px] font-bold text-[var(--tx)] truncate">
                            {ctx.lang === 'ar' ? sc.nameAr : sc.nameEn}
                          </div>
                          <div className="text-[12.5px] font-medium text-[var(--mu)] truncate mt-0.5">
                            {ctx.lang === 'ar' ? mod.nameAr : mod.nameEn}
                          </div>
                        </div>
                        <span dir="ltr" className="text-[12.5px] font-bold text-[var(--pri)] shrink-0">
                          {sc.code}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {screenMatches.length + partyMatches.length + itemMatches.length + docMatches.length === 0 && (
              <EmptyState bare text="لا توجد نتائج مطابقة في الشاشات أو السجلات المصرح لك بها." />
            )}
          </div>
        </div>
      </BottomSheet>

      <BarcodeScannerSheet
        open={scannerOpen}
        muteSound={ctx.settings.muteSounds}
        onDetected={(code) => {
          setQuery(code);
          setTab('items');
          setRecent(saveRecentQuery(code));
        }}
        onClose={() => setScannerOpen(false)}
      />
    </>
  );
}
