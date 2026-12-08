'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import React, { Suspense, useCallback, useEffect, useState } from 'react';
import {
  calculateGstBreakdown,
  formatINR,
  type KitchenStation,
  type OrderChannel,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import {
  enqueueOfflineOrder,
  listQueuedOrders,
  loadCatalogSnapshot,
  removeQueuedOrders,
  saveCatalogSnapshot,
  type DecryptedQueuedOrder,
} from '../../lib/offline-queue';

interface MenuCategory {
  id: string;
  name: string;
}

interface MenuVariant {
  id: string;
  name: string;
  pricePaise: number;
  isAvailable: boolean;
}

interface MenuModifierGroup {
  id: string;
  name: string;
  options: Array<{ id: string; name: string; priceDeltaPaise: number; isAvailable: boolean }>;
}

interface MenuItem {
  id: string;
  categoryId: string;
  sku: string;
  name: string;
  basePricePaise: number;
  gstRateBps: number;
  kitchenStation: KitchenStation;
  isVeg: boolean;
  isAvailable: boolean;
  variants: MenuVariant[];
  modifierGroups: MenuModifierGroup[];
}

interface FloorTableOption {
  id: string;
  code: string;
  sectionName: string;
  status: string;
  activeOrderId: string | null;
}

interface CartLine {
  key: string;
  menuItemId: string;
  name: string;
  station: KitchenStation;
  variantId?: string;
  variantName?: string;
  modifierOptionIds: string[];
  modifierNames: string[];
  unitPricePaise: number;
  modifiersTotalPaise: number;
  gstRateBps: number;
  quantity: number;
  notes: string;
}

function PosWorkspace() {
  const searchParams = useSearchParams();
  const initialTableId = searchParams.get('tableId') ?? '';
  const existingOrderId = searchParams.get('orderId') ?? '';

  const { activeBranchId, can } = useAuth();
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [tables, setTables] = useState<FloorTableOption[]>([]);
  const [selectedCat, setSelectedCat] = useState('ALL');
  const [search, setSearch] = useState('');

  const [channel, setChannel] = useState<OrderChannel>(initialTableId ? 'DINE_IN' : 'DINE_IN');
  const [tableId, setTableId] = useState(initialTableId);
  const [pax, setPax] = useState('2');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  const [cart, setCart] = useState<CartLine[]>([]);
  const [pickerItem, setPickerItem] = useState<MenuItem | null>(null);
  const [pickerVariantId, setPickerVariantId] = useState<string>('');
  const [pickerModifierIds, setPickerModifierIds] = useState<string[]>([]);
  const [pickerNotes, setPickerNotes] = useState('');

  const [existingOrderNumber, setExistingOrderNumber] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [browserOnline, setBrowserOnline] = useState(true);
  const [simulateOffline, setSimulateOffline] = useState(false);
  const [queuedOrders, setQueuedOrders] = useState<DecryptedQueuedOrder[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncReport, setSyncReport] = useState<string | null>(null);
  const [lastDispatch, setLastDispatch] = useState<{
    orderNumber: string;
    kots: Array<{ kotNumber: string; station: string }>;
  } | null>(null);

  const isOfflineMode = simulateOffline || !browserOnline;

  const refreshOfflineQueue = useCallback(async () => {
    if (!activeBranchId) return;
    const queued = await listQueuedOrders(activeBranchId);
    setQueuedOrders(queued);
  }, [activeBranchId]);

  const loadPosData = useCallback(async () => {
    try {
      const [menuRes, tablesRes] = await Promise.all([
        apiFetch<{ categories: MenuCategory[]; items: MenuItem[] }>('/menu'),
        apiFetch<{ tables: FloorTableOption[] }>('/tables'),
      ]);
      setCategories(menuRes.categories);
      setItems(menuRes.items);
      setTables(tablesRes.tables);

      if (activeBranchId) {
        await saveCatalogSnapshot(activeBranchId, {
          categories: menuRes.categories,
          items: menuRes.items,
          tables: tablesRes.tables,
        });
      }

      if (existingOrderId) {
        const orderRes = await apiFetch<{
          order: { orderNumber: string; channel: OrderChannel; tableId: string | null };
        }>(`/orders/${existingOrderId}`);
        setExistingOrderNumber(orderRes.order.orderNumber);
        setChannel(orderRes.order.channel);
        if (orderRes.order.tableId) setTableId(orderRes.order.tableId);
      }
    } catch (err) {
      if (activeBranchId) {
        const cached = await loadCatalogSnapshot<{
          categories: MenuCategory[];
          items: MenuItem[];
          tables: FloorTableOption[];
        }>(activeBranchId);
        if (cached) {
          setCategories(cached.categories);
          setItems(cached.items);
          setTables(cached.tables);
          setError('Network offline — serving AES-GCM encrypted local catalog snapshot.');
          return;
        }
      }
      setError(err instanceof Error ? err.message : 'Unable to load POS catalog.');
    }
  }, [existingOrderId, activeBranchId]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setBrowserOnline(navigator.onLine);
      const onUp = () => setBrowserOnline(true);
      const onDown = () => setBrowserOnline(false);
      window.addEventListener('online', onUp);
      window.addEventListener('offline', onDown);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch(() => undefined);
      }
      return () => {
        window.removeEventListener('online', onUp);
        window.removeEventListener('offline', onDown);
      };
    }
    return undefined;
  }, []);

  useEffect(() => {
    loadPosData();
    refreshOfflineQueue();
  }, [loadPosData, refreshOfflineQueue, activeBranchId]);

  function addItemToCart(
    item: MenuItem,
    variantId?: string,
    modifierOptionIds: string[] = [],
    notes = '',
  ) {
    const variant = variantId ? item.variants.find((v) => v.id === variantId) : undefined;
    const allOpts = item.modifierGroups.flatMap((g) => g.options);
    const chosenOpts = allOpts.filter((o) => modifierOptionIds.includes(o.id));

    const unitPricePaise = variant ? variant.pricePaise : item.basePricePaise;
    const modifiersTotalPaise = chosenOpts.reduce((acc, o) => acc + o.priceDeltaPaise, 0);
    const key = `${item.id}:${variantId ?? 'base'}:${[...modifierOptionIds].sort().join(',')}:${notes}`;

    setCart((prev) => {
      const existing = prev.find((line) => line.key === key);
      if (existing) {
        return prev.map((line) =>
          line.key === key ? { ...line, quantity: line.quantity + 1 } : line,
        );
      }
      return [
        ...prev,
        {
          key,
          menuItemId: item.id,
          name: item.name,
          station: item.kitchenStation,
          variantId,
          variantName: variant?.name,
          modifierOptionIds,
          modifierNames: chosenOpts.map((o) => o.name),
          unitPricePaise,
          modifiersTotalPaise,
          gstRateBps: item.gstRateBps,
          quantity: 1,
          notes,
        },
      ];
    });
  }

  function handleCardClick(item: MenuItem) {
    if (!item.isAvailable) return;
    const hasVariants = item.variants.length > 0;
    const hasModifiers = item.modifierGroups.some((g) => g.options.length > 0);
    if (!hasVariants && !hasModifiers) {
      addItemToCart(item);
      return;
    }
    setPickerItem(item);
    setPickerVariantId(item.variants[0]?.id ?? '');
    setPickerModifierIds([]);
    setPickerNotes('');
  }

  const subtotalPaise = cart.reduce(
    (acc, l) => acc + (l.unitPricePaise + l.modifiersTotalPaise) * l.quantity,
    0,
  );
  const taxPaise = cart.reduce((acc, l) => {
    const taxable = (l.unitPricePaise + l.modifiersTotalPaise) * l.quantity;
    return (
      acc +
      calculateGstBreakdown({
        taxablePaise: taxable,
        gstRateBps: l.gstRateBps,
        roundToNearestRupee: false,
      }).totalTaxPaise
    );
  }, 0);
  const totalPaise = subtotalPaise + taxPaise;

  async function handleSyncQueue() {
    if (queuedOrders.length === 0 || syncing) return;
    setSyncing(true);
    setError(null);
    setSyncReport(null);
    try {
      const res = await apiFetch<{
        results: Array<{
          clientIdempotencyKey: string;
          status: string;
          orderNumber?: string;
          priceMismatchWarning?: { quotedPaise: number; serverTotalPaise: number };
          tableConflictNote?: string | null;
          reason?: string;
        }>;
        summary: {
          synced: number;
          duplicatesSkipped: number;
          rejected: number;
          priceWarnings: number;
        };
      }>('/offline-sync/orders', {
        method: 'POST',
        body: JSON.stringify({
          orders: queuedOrders.map((entry) => entry.order),
        }),
      });

      const doneKeys = res.results
        .filter((r) => r.status === 'SYNCED' || r.status === 'DUPLICATE_SKIPPED')
        .map((r) => r.clientIdempotencyKey);
      await removeQueuedOrders(doneKeys);
      await refreshOfflineQueue();
      await loadPosData();

      const warnings = res.results
        .filter((r) => r.priceMismatchWarning || r.tableConflictNote || r.reason)
        .map((r) => {
          if (r.reason) return `Rejected: ${r.reason}`;
          const notes = [];
          if (r.priceMismatchWarning) {
            notes.push(
              `${r.orderNumber ?? r.clientIdempotencyKey} repriced to server menu ${formatINR(r.priceMismatchWarning.serverTotalPaise)}`,
            );
          }
          if (r.tableConflictNote) notes.push(r.tableConflictNote);
          return notes.join(' · ');
        });

      setSyncReport(
        `Synced ${res.summary.synced}, skipped duplicates ${res.summary.duplicatesSkipped}, rejected ${res.summary.rejected}.${
          warnings.length > 0 ? ` Notes: ${warnings.join(' | ')}` : ''
        }`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sync queued offline orders.');
    } finally {
      setSyncing(false);
    }
  }

  async function queueCurrentOrderOffline() {
    if (!activeBranchId) {
      setError('Active branch session is required to enqueue an offline order.');
      return;
    }
    const idempotencyKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `off-${crypto.randomUUID()}`
        : `off-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    const offlineChannel =
      channel === 'DINE_IN' ||
      channel === 'TAKEAWAY' ||
      channel === 'PHONE_ORDER' ||
      channel === 'HOME_DELIVERY'
        ? channel
        : 'TAKEAWAY';

    await enqueueOfflineOrder(
      {
        clientIdempotencyKey: idempotencyKey,
        capturedAtIso: new Date().toISOString(),
        branchId: activeBranchId,
        ...(offlineChannel === 'DINE_IN' && tableId ? { tableId, pax: Number(pax) || 2 } : {}),
        channel: offlineChannel,
        ...(customerName.trim() ? { customerName: customerName.trim() } : {}),
        ...(customerPhone.trim() ? { customerPhone: customerPhone.trim() } : {}),
        ...(offlineChannel === 'HOME_DELIVERY' && deliveryAddress.trim()
          ? { deliveryAddress: deliveryAddress.trim() }
          : {}),
        ...(orderNotes.trim() ? { notes: orderNotes.trim() } : {}),
        items: cart.map((l) => ({
          menuItemId: l.menuItemId,
          ...(l.variantId ? { variantId: l.variantId } : {}),
          modifierOptionIds: l.modifierOptionIds,
          quantity: l.quantity,
          ...(l.notes ? { notes: l.notes } : {}),
        })),
        sendKot: true,
        clientQuotedTotalPaise: totalPaise,
      },
      `${offlineChannel} · ${cart.reduce((a, b) => a + b.quantity, 0)} items · ${formatINR(totalPaise)}`,
    );

    await refreshOfflineQueue();
    setCart([]);
    setCustomerName('');
    setCustomerPhone('');
    setDeliveryAddress('');
    setOrderNotes('');
    setSyncReport(
      `Encrypted order ${idempotencyKey.slice(0, 14)}… stored in IndexedDB queue (AES-GCM 256).`,
    );
  }

  async function handleSubmitOrder(e: React.FormEvent) {
    e.preventDefault();
    if (cart.length === 0) return;
    setError(null);
    setLastDispatch(null);
    setSyncReport(null);
    setSubmitting(true);

    if (isOfflineMode && !existingOrderId) {
      try {
        await queueCurrentOrderOffline();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to save encrypted offline order.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const payloadItems = cart.map((l) => ({
      menuItemId: l.menuItemId,
      ...(l.variantId ? { variantId: l.variantId } : {}),
      modifierOptionIds: l.modifierOptionIds,
      quantity: l.quantity,
      ...(l.notes ? { notes: l.notes } : {}),
    }));

    try {
      if (existingOrderId) {
        const res = await apiFetch<{
          order: { orderNumber: string };
          kots: Array<{ kotNumber: string; station: string }>;
        }>(`/orders/${existingOrderId}/items`, {
          method: 'POST',
          body: JSON.stringify({ items: payloadItems }),
        });
        setLastDispatch({ orderNumber: res.order.orderNumber, kots: res.kots });
        setCart([]);
      } else {
        const res = await apiFetch<{
          order: { orderNumber: string };
          kots: Array<{ kotNumber: string; station: string }>;
        }>('/orders', {
          method: 'POST',
          body: JSON.stringify({
            channel,
            ...(channel === 'DINE_IN' && tableId ? { tableId, pax: Number(pax) || 2 } : {}),
            ...(customerName.trim() ? { customerName: customerName.trim() } : {}),
            ...(customerPhone.trim() ? { customerPhone: customerPhone.trim() } : {}),
            ...(channel === 'HOME_DELIVERY' ? { deliveryAddress: deliveryAddress.trim() } : {}),
            ...(orderNotes.trim() ? { notes: orderNotes.trim() } : {}),
            items: payloadItems,
          }),
        });
        setLastDispatch({ orderNumber: res.order.orderNumber, kots: res.kots });
        setCart([]);
        setCustomerName('');
        setCustomerPhone('');
        setDeliveryAddress('');
        setOrderNotes('');
        await loadPosData();
      }
    } catch (err) {
      if (err instanceof TypeError && !existingOrderId) {
        await queueCurrentOrderOffline();
      } else {
        setError(err instanceof Error ? err.message : 'Unable to send KOT.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const filteredItems = items.filter((item) => {
    if (selectedCat !== 'ALL' && item.categoryId !== selectedCat) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return item.name.toLowerCase().includes(q) || item.sku.toLowerCase().includes(q);
    }
    return true;
  });

  const availableTables = tables.filter((t) => !t.activeOrderId || t.id === initialTableId);

  return (
    <ErpShell breadcrumb={existingOrderNumber ? `POS · Add-on ${existingOrderNumber}` : 'POS / New Order'}>
      <div className="heading">
        <div>
          <div className="eyebrow">
            {existingOrderNumber ? 'RUNNING ORDER ADD-ON KOT' : 'UNIFIED ORDER ENTRY'}
          </div>
          <h1>
            {existingOrderNumber ? `Add Items to ${existingOrderNumber}` : 'POS & Instant KOT Dispatch'}
          </h1>
          <p>
            Items automatically split by kitchen station (Grill, Tandoor, Beverages, Dessert) and
            dispatch to KDS &amp; thermal printers.
          </p>
        </div>

        <div className="actions">
          <button
            type="button"
            className={isOfflineMode ? 'btn warn' : 'btn'}
            onClick={() => setSimulateOffline((prev) => !prev)}
          >
            {isOfflineMode ? 'Offline Mode Active' : 'Simulate Offline'}
          </button>
          <Link href="/billing" className="btn">
            Billing &amp; GST
          </Link>
          <Link href="/kds" className="btn">
            Kitchen Display (KDS)
          </Link>
          {can('aggregator:manage') ? (
            <Link href="/online-orders" className="btn">
              Zomato &amp; Swiggy
            </Link>
          ) : null}
          <Link href="/reception" className="btn">
            Reception Monitor
          </Link>
        </div>
      </div>

      {isOfflineMode || queuedOrders.length > 0 ? (
        <div className="offline-banner" role="status">
          <div>
            <strong>
              {isOfflineMode ? 'Offline Resilience Mode' : 'Encrypted Offline Queue Ready'}
            </strong>{' '}
            · {queuedOrders.length} order{queuedOrders.length === 1 ? '' : 's'} sealed in IndexedDB
            (AES-GCM 256)
          </div>
          {queuedOrders.length > 0 && !isOfflineMode ? (
            <button
              type="button"
              className="btn primary"
              style={{ height: 32 }}
              onClick={handleSyncQueue}
              disabled={syncing}
            >
              {syncing ? 'Syncing…' : `Sync ${queuedOrders.length} Queued Order(s)`}
            </button>
          ) : null}
        </div>
      ) : null}

      {syncReport ? (
        <div className="success-box" role="status">
          {syncReport}
        </div>
      ) : null}

      {error ? <div className="error-box">{error}</div> : null}

      {lastDispatch ? (
        <div className="success-box" role="status">
          <strong>Dispatched {lastDispatch.orderNumber} to Kitchen:</strong>{' '}
          {lastDispatch.kots.map((k) => `${k.kotNumber} (${k.station})`).join(' · ')}{' '}
          <Link href="/kds" className="link" style={{ marginLeft: 10 }}>
            Open KDS →
          </Link>
        </div>
      ) : null}

      <div className="pos-grid">
        {/* Left Catalog */}
        <section className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
            <input
              aria-label="Search POS dishes"
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Broasted, Alfaham, Mint Lime…"
            />
          </div>

          <div className="cc-tablist" role="tablist" aria-label="POS categories">
            <button
              type="button"
              role="tab"
              aria-selected={selectedCat === 'ALL'}
              onClick={(e) => {
                e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                setSelectedCat('ALL');
              }}
            >
              All ({items.length})
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={selectedCat === c.id}
                onClick={(e) => {
                  e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                  setSelectedCat(c.id);
                }}
              >
                {c.name}
              </button>
            ))}
          </div>

          <div className="menu-cards-grid">
            {filteredItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="menu-card"
                disabled={!item.isAvailable}
                onClick={() => handleCardClick(item)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <span className={`veg-dot ${item.isVeg ? '' : 'nonveg'}`} />
                  <span className="phase-pill">{item.kitchenStation}</span>
                </div>
                <strong style={{ fontSize: 13.5, color: '#1d2f45' }}>{item.name}</strong>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                  <b style={{ color: '#2676c5' }}>
                    {item.variants.length > 0
                      ? `From ${formatINR(Math.min(...item.variants.map((v) => v.pricePaise)))}`
                      : formatINR(item.basePricePaise)}
                  </b>
                  {!item.isAvailable ? (
                    <span className="status danger">86&apos;d</span>
                  ) : (
                    <span style={{ color: '#8e9bab', fontSize: 11 }}>
                      {item.variants.length > 0 ? `${item.variants.length} sizes` : '+ Add'}
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Right Order Cart */}
        <section className="panel">
          <h2 style={{ marginBottom: 12 }}>
            {existingOrderNumber ? `Add-on Ticket (${existingOrderNumber})` : 'Current Order'}
          </h2>

          <form onSubmit={handleSubmitOrder}>
            {!existingOrderId ? (
              <>
                <div className="tabs" role="tablist" aria-label="Order channel">
                  {(
                    [
                      ['DINE_IN', 'Dine-in'],
                      ['TAKEAWAY', 'Takeaway'],
                      ['PHONE_ORDER', 'Phone'],
                      ['HOME_DELIVERY', 'Delivery'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      role="tab"
                      aria-selected={channel === val}
                      className={`tab-btn ${channel === val ? 'active' : ''}`}
                      onClick={() => setChannel(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {channel === 'DINE_IN' ? (
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
                    <div className="form-field">
                      <label htmlFor="pos-table">Table</label>
                      <select
                        id="pos-table"
                        className="input"
                        required
                        value={tableId}
                        onChange={(e) => setTableId(e.target.value)}
                      >
                        <option value="">Select vacant/seated table…</option>
                        {availableTables.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.code} ({t.sectionName} · {t.status})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-field">
                      <label htmlFor="pos-pax">Pax</label>
                      <input
                        id="pos-pax"
                        type="number"
                        min="1"
                        max="30"
                        className="input"
                        value={pax}
                        onChange={(e) => setPax(e.target.value)}
                      />
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <div className="form-field">
                      <label htmlFor="pos-cust">Guest Name</label>
                      <input
                        id="pos-cust"
                        className="input"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="Walk-in guest"
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="pos-phone">Phone (encrypted)</label>
                      <input
                        id="pos-phone"
                        type="tel"
                        className="input"
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                        placeholder="+919847..."
                      />
                    </div>
                  </div>
                )}

                {channel === 'HOME_DELIVERY' ? (
                  <div className="form-field">
                    <label htmlFor="pos-addr">Delivery Address</label>
                    <input
                      id="pos-addr"
                      className="input"
                      required
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      placeholder="House/Flat, Street, Landmark"
                    />
                  </div>
                ) : null}
              </>
            ) : null}

            <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12, marginTop: 4 }}>
              {cart.length === 0 ? (
                <p style={{ fontSize: 12.5, color: '#8e9bab', textAlign: 'center', padding: '18px 0' }}>
                  Tap dishes from the catalog to build the order ticket.
                </p>
              ) : (
                cart.map((line) => (
                  <div
                    key={line.key}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 0',
                      borderBottom: '1px solid #f1f3f6',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                        {line.name}
                        {line.variantName ? ` (${line.variantName})` : ''}
                      </div>
                      <div style={{ fontSize: 11, color: '#7c8b9e' }}>
                        [{line.station}]
                        {line.modifierNames.length > 0 ? ` · + ${line.modifierNames.join(', ')}` : ''}
                        {line.notes ? ` · "${line.notes}"` : ''}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn"
                        style={{ width: 28, height: 28, padding: 0 }}
                        onClick={() =>
                          setCart((prev) =>
                            prev
                              .map((l) =>
                                l.key === line.key ? { ...l, quantity: l.quantity - 1 } : l,
                              )
                              .filter((l) => l.quantity > 0),
                          )
                        }
                      >
                        −
                      </button>
                      <span style={{ fontWeight: 700, minWidth: 18, textAlign: 'center' }}>
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        className="btn"
                        style={{ width: 28, height: 28, padding: 0 }}
                        onClick={() =>
                          setCart((prev) =>
                            prev.map((l) =>
                              l.key === line.key ? { ...l, quantity: l.quantity + 1 } : l,
                            ),
                          )
                        }
                      >
                        +
                      </button>
                      <b style={{ minWidth: 62, textAlign: 'right', fontSize: 12.5 }}>
                        {formatINR((line.unitPricePaise + line.modifiersTotalPaise) * line.quantity)}
                      </b>
                    </div>
                  </div>
                ))
              )}
            </div>

            {cart.length > 0 ? (
              <div style={{ marginTop: 12 }}>
                <div className="form-field">
                  <label htmlFor="pos-note">Kitchen Order Note</label>
                  <input
                    id="pos-note"
                    className="input"
                    value={orderNotes}
                    onChange={(e) => setOrderNotes(e.target.value)}
                    placeholder="Allergy / spice instruction"
                  />
                </div>
                <div className="line">
                  <span>Subtotal</span>
                  <b>{formatINR(subtotalPaise)}</b>
                </div>
                <div className="line">
                  <span>GST (5%)</span>
                  <b>{formatINR(taxPaise)}</b>
                </div>
                <div className="line profit">
                  <span>Estimated Total</span>
                  <b>{formatINR(totalPaise)}</b>
                </div>
              </div>
            ) : null}

            <button
              type="submit"
              className="btn primary"
              style={{ width: '100%', height: 42, marginTop: 14 }}
              disabled={cart.length === 0 || submitting}
            >
              {submitting
                ? 'Dispatching KOTs…'
                : isOfflineMode && !existingOrderId
                  ? 'Queue Encrypted Order Offline'
                  : existingOrderNumber
                    ? 'Send Add-on KOT to Kitchen'
                    : 'Place Order & Send KOTs'}
            </button>
          </form>
        </section>
      </div>

      <ModalDialog
        open={Boolean(pickerItem)}
        onClose={() => setPickerItem(null)}
        eyebrow={pickerItem?.kitchenStation ?? 'CUSTOMIZE'}
        title={pickerItem?.name ?? 'Customize Dish'}
      >
        {pickerItem ? (
          <div>
            {pickerItem.variants.length > 0 ? (
              <div className="form-field">
                <label htmlFor="pick-variant">Size / Portion</label>
                <select
                  id="pick-variant"
                  className="input"
                  value={pickerVariantId}
                  onChange={(e) => setPickerVariantId(e.target.value)}
                >
                  {pickerItem.variants.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} — {formatINR(v.pricePaise)}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {pickerItem.modifierGroups.map((grp) => (
              <div key={grp.id} style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>{grp.name}</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {grp.options.map((opt) => {
                    const checked = pickerModifierIds.includes(opt.id);
                    return (
                      <label
                        key={opt.id}
                        style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setPickerModifierIds((prev) => [...prev, opt.id]);
                            } else {
                              setPickerModifierIds((prev) => prev.filter((id) => id !== opt.id));
                            }
                          }}
                        />
                        <span>{opt.name}</span>
                        {opt.priceDeltaPaise > 0 ? (
                          <span style={{ color: '#2676c5', fontWeight: 600 }}>
                            +{formatINR(opt.priceDeltaPaise)}
                          </span>
                        ) : null}
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}

            <div className="form-field">
              <label htmlFor="pick-note">Special preparation note</label>
              <input
                id="pick-note"
                className="input"
                value={pickerNotes}
                onChange={(e) => setPickerNotes(e.target.value)}
                placeholder="Extra crispy, less oil…"
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setPickerItem(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  addItemToCart(
                    pickerItem,
                    pickerVariantId || undefined,
                    pickerModifierIds,
                    pickerNotes,
                  );
                  setPickerItem(null);
                }}
              >
                Add to Order
              </button>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </ErpShell>
  );
}

export default function PosPage() {
  return (
    <Suspense fallback={<div className="auth-page">Loading POS workspace…</div>}>
      <PosWorkspace />
    </Suspense>
  );
}
