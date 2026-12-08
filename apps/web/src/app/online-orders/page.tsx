'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import {
  formatINR,
  rupeesToPaise,
  type AggregatorOrderStatus,
  type AggregatorPlatform,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { DonutChart, HorizontalMeterChart } from '../../components/Charts';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { useBranchRealtime } from '../../lib/realtime';

interface AggregatorConfigView {
  id: string;
  platform: AggregatorPlatform;
  externalOutletId: string;
  isEnabled: boolean;
  autoAcceptOrders: boolean;
  commissionRateBps: number;
  commissionGstRateBps: number;
  tdsRateBps: number;
  defaultPrepTimeMinutes: number;
  acceptSlaSeconds: number;
  apiBaseUrl: string | null;
  hasApiKey: boolean;
  maskedApiKey: string | null;
  hasWebhookSecret: boolean;
  maskedWebhookSecret: string | null;
  webhookUrlPath: string;
  lastSyncedAt: string | null;
}

interface StoredOrderItem {
  externalItemId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  menuItemId: string | null;
  variantId: string | null;
  menuItemName: string | null;
  mapped: boolean;
  notes: string | null;
}

interface AggregatorOrderView {
  id: string;
  platform: AggregatorPlatform;
  externalOrderId: string;
  displayCode: string;
  status: AggregatorOrderStatus;
  orderId: string | null;
  invoiceId: string | null;
  customerName: string | null;
  maskedCustomerPhone: string | null;
  deliveryAddress: string | null;
  riderName: string | null;
  maskedRiderPhone: string | null;
  grossAmountPaise: number;
  restaurantDiscountPaise: number;
  platformDiscountPaise: number;
  commissionPaise: number;
  commissionGstPaise: number;
  tdsPaise: number;
  netPayoutPaise: number;
  prepTimeMinutes: number;
  acceptSlaDeadlineAt: string;
  acceptedAt: string | null;
  readyAt: string | null;
  pickedUpAt: string | null;
  rejectedReason: string | null;
  cancelledReason: string | null;
  syncError: string | null;
  notes: string | null;
  itemsJson: StoredOrderItem[];
  createdAt: string;
  order: {
    id: string;
    orderNumber: string;
    status: string;
    kotTickets: Array<{ id: string; kotNumber: string; station: string; status: string }>;
  } | null;
  invoice: {
    id: string;
    invoiceNumber: string;
    status: string;
    payablePaise: number;
    paidPaise: number;
  } | null;
}

interface AggregatorMappingView {
  id: string;
  platform: AggregatorPlatform;
  menuItemId: string;
  variantId: string | null;
  externalItemId: string;
  externalItemName: string;
  externalPricePaise: number;
  isStockSynced: boolean;
  lastSyncedAvailable: boolean;
  lastSyncedAt: string | null;
  menuItem: {
    id: string;
    sku: string;
    name: string;
    basePricePaise: number;
    isAvailable: boolean;
    kitchenStation: string;
  };
  variant: {
    id: string;
    name: string;
    pricePaise: number;
  } | null;
}

interface SyncLogView {
  id: string;
  platform: AggregatorPlatform;
  direction: 'INBOUND' | 'OUTBOUND';
  action: string;
  status: 'SUCCESS' | 'SIMULATED' | 'FAILED';
  httpStatus: number | null;
  errorMessage: string | null;
  requestSummaryJson: Record<string, unknown>;
  createdAt: string;
}

interface WebhookEventView {
  id: string;
  platform: AggregatorPlatform;
  externalEventId: string;
  externalOrderId: string | null;
  eventType: string;
  signatureValid: boolean;
  processedStatus: string;
  errorMessage: string | null;
  payloadHashSha256: string;
  receivedAt: string;
}

interface PlatformSettlementTotals {
  totalOrders: number;
  activeOrders: number;
  newCount: number;
  preparingCount: number;
  readyCount: number;
  completedCount: number;
  rejectedOrCancelledCount: number;
  grossSalesPaise: number;
  restaurantDiscountPaise: number;
  platformDiscountPaise: number;
  commissionPaise: number;
  commissionGstPaise: number;
  tdsPaise: number;
  netPayoutPaise: number;
}

interface OverviewPayload {
  configs: AggregatorConfigView[];
  orders: AggregatorOrderView[];
  mappings: AggregatorMappingView[];
  recentSyncLogs: SyncLogView[];
  recentWebhookEvents: WebhookEventView[];
  settlementSummary: {
    ALL: PlatformSettlementTotals;
    ZOMATO: PlatformSettlementTotals;
    SWIGGY: PlatformSettlementTotals;
  };
}

interface BranchMenuOption {
  id: string;
  sku: string;
  name: string;
  basePricePaise: number;
  isAvailable: boolean;
  variants: Array<{ id: string; name: string; pricePaise: number }>;
}

const EMPTY_TOTALS: PlatformSettlementTotals = {
  totalOrders: 0,
  activeOrders: 0,
  newCount: 0,
  preparingCount: 0,
  readyCount: 0,
  completedCount: 0,
  rejectedOrCancelledCount: 0,
  grossSalesPaise: 0,
  restaurantDiscountPaise: 0,
  platformDiscountPaise: 0,
  commissionPaise: 0,
  commissionGstPaise: 0,
  tdsPaise: 0,
  netPayoutPaise: 0,
};

function formatCountdown(deadlineIso: string, nowMs: number): { label: string; tone: 'ok' | 'warn' | 'danger' } {
  const diffSec = Math.floor((new Date(deadlineIso).getTime() - nowMs) / 1000);
  if (diffSec <= 0) {
    return { label: `SLA Overdue (${Math.abs(diffSec)}s)`, tone: 'danger' };
  }
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return {
    label: `Accept in ${mins}:${String(secs).padStart(2, '0')}`,
    tone: diffSec <= 90 ? 'warn' : 'ok',
  };
}

function PlatformBadge({ platform }: { platform: AggregatorPlatform }) {
  const isZomato = platform === 'ZOMATO';
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '3px 9px',
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 800,
        background: isZomato ? '#fdecee' : '#fff3e8',
        color: isZomato ? '#c92332' : '#d65d00',
        border: `1px solid ${isZomato ? '#f8c3c8' : '#fcd5b0'}`,
      }}
    >
      <span
        style={{
          display: 'inline-grid',
          placeItems: 'center',
          width: 16,
          height: 16,
          borderRadius: 4,
          background: isZomato ? '#e23744' : '#fc8019',
          color: '#fff',
          fontSize: 10,
        }}
      >
        {isZomato ? 'Z' : 'S'}
      </span>
      {platform}
    </span>
  );
}

export default function OnlineOrdersPage() {
  const { activeBranchId, user } = useAuth();
  const isManagerOrOwner =
    user?.activeRole === 'OWNER' || user?.activeRole === 'BRANCH_MANAGER';

  const [overview, setOverview] = useState<OverviewPayload>({
    configs: [],
    orders: [],
    mappings: [],
    recentSyncLogs: [],
    recentWebhookEvents: [],
    settlementSummary: { ALL: EMPTY_TOTALS, ZOMATO: EMPTY_TOTALS, SWIGGY: EMPTY_TOTALS },
  });
  const [menuOptions, setMenuOptions] = useState<BranchMenuOption[]>([]);
  const [activeTab, setActiveTab] = useState<'queue' | 'mappings' | 'settlements' | 'logs'>('queue');
  const [platformFilter, setPlatformFilter] = useState<'ALL' | AggregatorPlatform>('ALL');
  const [statusGroup, setStatusGroup] = useState<'ACTIVE' | 'ALL' | 'COMPLETED' | 'CLOSED'>('ACTIVE');

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [liveAlert, setLiveAlert] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Reject Order Modal state
  const [rejectTarget, setRejectTarget] = useState<AggregatorOrderView | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejecting, setRejecting] = useState(false);

  // Settings Modal state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cfgPlatform, setCfgPlatform] = useState<AggregatorPlatform>('ZOMATO');
  const [cfgOutletId, setCfgOutletId] = useState('');
  const [cfgEnabled, setCfgEnabled] = useState(true);
  const [cfgAutoAccept, setCfgAutoAccept] = useState(false);
  const [cfgCommissionPct, setCfgCommissionPct] = useState('22');
  const [cfgGstPct, setCfgGstPct] = useState('18');
  const [cfgTdsPct, setCfgTdsPct] = useState('0.1');
  const [cfgPrepMins, setCfgPrepMins] = useState('20');
  const [cfgSlaSecs, setCfgSlaSecs] = useState('240');
  const [cfgApiBaseUrl, setCfgApiBaseUrl] = useState('');
  const [cfgApiKey, setCfgApiKey] = useState('');
  const [cfgWebhookSecret, setCfgWebhookSecret] = useState('');
  const [savingCfg, setSavingCfg] = useState(false);

  // Mapping Modal state
  const [mappingOpen, setMappingOpen] = useState(false);
  const [mapPlatform, setMapPlatform] = useState<AggregatorPlatform>('ZOMATO');
  const [mapMenuItemId, setMapMenuItemId] = useState('');
  const [mapVariantId, setMapVariantId] = useState('');
  const [mapExtId, setMapExtId] = useState('');
  const [mapExtName, setMapExtName] = useState('');
  const [mapExtPriceRupees, setMapExtPriceRupees] = useState('');
  const [mapStockSynced, setMapStockSynced] = useState(true);
  const [savingMap, setSavingMap] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, menuRes] = await Promise.all([
        apiFetch<OverviewPayload>('/aggregators/overview'),
        apiFetch<{ items: BranchMenuOption[] }>('/menu'),
      ]);
      setOverview(ov);
      setMenuOptions(menuRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load online orders workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, activeBranchId]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useBranchRealtime(
    activeBranchId,
    ['aggregator:order_received', 'aggregator:order_updated', 'aggregator:sync_updated', 'order:ready'],
    (evt, payload) => {
      if (evt === 'aggregator:order_received') {
        const data = payload as { platform?: string; displayCode?: string; grossAmountPaise?: number };
        const msg = `New ${data.platform ?? 'Online'} order ${data.displayCode ?? ''} received (${formatINR(data.grossAmountPaise ?? 0)}).`;
        setLiveAlert(msg);
        const nav = navigator as unknown as { ariaNotify?: (text: string) => void };
        nav.ariaNotify?.(msg);
      }
      void loadData();
    },
  );

  function openSettingsForPlatform(platform: AggregatorPlatform) {
    const existing = overview.configs.find((c) => c.platform === platform);
    setCfgPlatform(platform);
    setCfgOutletId(existing?.externalOutletId ?? '');
    setCfgEnabled(existing?.isEnabled ?? true);
    setCfgAutoAccept(existing?.autoAcceptOrders ?? false);
    setCfgCommissionPct(String((existing?.commissionRateBps ?? 2200) / 100));
    setCfgGstPct(String((existing?.commissionGstRateBps ?? 1800) / 100));
    setCfgTdsPct(String((existing?.tdsRateBps ?? 10) / 100));
    setCfgPrepMins(String(existing?.defaultPrepTimeMinutes ?? 20));
    setCfgSlaSecs(String(existing?.acceptSlaSeconds ?? 240));
    setCfgApiBaseUrl(existing?.apiBaseUrl ?? '');
    setCfgApiKey('');
    setCfgWebhookSecret('');
    setSettingsOpen(true);
  }

  function openAddMapping() {
    const firstItem = menuOptions[0];
    setMapPlatform('ZOMATO');
    setMapMenuItemId(firstItem?.id ?? '');
    setMapVariantId('');
    setMapExtId(firstItem ? `ZOM-${firstItem.sku.replace(/^CC-/, '')}` : '');
    setMapExtName(firstItem?.name ?? '');
    setMapExtPriceRupees(firstItem ? String(Math.round(firstItem.basePricePaise / 100)) : '250');
    setMapStockSynced(true);
    setMappingOpen(true);
  }

  async function handleSimulateOrder(platform: AggregatorPlatform) {
    setError(null);
    setBanner(null);
    try {
      const res = await apiFetch<{ accepted: boolean; aggregatorOrderId: string }>(
        '/aggregators/sandbox/simulate-order',
        {
          method: 'POST',
          body: JSON.stringify({ platform }),
        },
      );
      setBanner(`Simulated signed ${platform} webhook received & verified (${res.aggregatorOrderId.slice(0, 8)}).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Unable to simulate ${platform} order.`);
    }
  }

  async function handleAcceptOrder(order: AggregatorOrderView) {
    setBusyOrderId(order.id);
    setError(null);
    setBanner(null);
    try {
      const res = await apiFetch<{
        order: { orderNumber: string };
        kots: Array<{ kotNumber: string }>;
      }>(`/aggregators/orders/${order.id}/accept`, {
        method: 'POST',
        body: JSON.stringify({ prepTimeMinutes: order.prepTimeMinutes }),
      });
      setBanner(
        `Accepted ${order.displayCode} -> POS ${res.order.orderNumber}, dispatched ${res.kots.map((k) => k.kotNumber).join(', ')} to KDS & GST invoice issued.`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept online order.');
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleRejectSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!rejectTarget) return;
    setRejecting(true);
    setError(null);
    try {
      await apiFetch(`/aggregators/orders/${rejectTarget.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      setBanner(`Rejected ${rejectTarget.displayCode} and notified ${rejectTarget.platform}.`);
      setRejectTarget(null);
      setRejectReason('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reject order.');
    } finally {
      setRejecting(false);
    }
  }

  async function handleMarkReady(order: AggregatorOrderView) {
    setBusyOrderId(order.id);
    setError(null);
    try {
      await apiFetch(`/aggregators/orders/${order.id}/ready`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setBanner(`${order.displayCode} marked READY_FOR_PICKUP and synced with rider app.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to mark order ready.');
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleHandover(order: AggregatorOrderView) {
    setBusyOrderId(order.id);
    setError(null);
    try {
      await apiFetch(`/aggregators/orders/${order.id}/handover`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setBanner(`${order.displayCode} handed over to rider; GST invoice settled via ${order.platform} wallet.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete rider handover.');
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handlePushMenuSync() {
    setError(null);
    setBanner(null);
    try {
      const res = await apiFetch<{
        syncedPlatforms: Array<{ platform: string; itemCount: number; status: string }>;
      }>('/aggregators/menu-sync', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setBanner(
        `Menu & 86 stock sync completed: ${res.syncedPlatforms
          .map((s) => `${s.platform} (${s.itemCount} items · ${s.status})`)
          .join(' · ')}`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sync menu catalog.');
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingCfg(true);
    setError(null);
    try {
      await apiFetch(`/aggregators/configs/${cfgPlatform}`, {
        method: 'PUT',
        body: JSON.stringify({
          externalOutletId: cfgOutletId.trim(),
          isEnabled: cfgEnabled,
          autoAcceptOrders: cfgAutoAccept,
          commissionRateBps: Math.round(Number(cfgCommissionPct) * 100),
          commissionGstRateBps: Math.round(Number(cfgGstPct) * 100),
          tdsRateBps: Math.round(Number(cfgTdsPct) * 100),
          defaultPrepTimeMinutes: Number(cfgPrepMins) || 20,
          acceptSlaSeconds: Number(cfgSlaSecs) || 240,
          apiBaseUrl: cfgApiBaseUrl.trim() || null,
          ...(cfgApiKey.trim() ? { apiKey: cfgApiKey.trim() } : {}),
          ...(cfgWebhookSecret.trim() ? { webhookSecret: cfgWebhookSecret.trim() } : {}),
        }),
      });
      setSettingsOpen(false);
      setBanner(`Saved encrypted ${cfgPlatform} outlet credentials & commission settings.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save outlet configuration.');
    } finally {
      setSavingCfg(false);
    }
  }

  async function handleSaveMapping(e: React.FormEvent) {
    e.preventDefault();
    setSavingMap(true);
    setError(null);
    try {
      await apiFetch('/aggregators/menu-mappings', {
        method: 'PUT',
        body: JSON.stringify({
          platform: mapPlatform,
          menuItemId: mapMenuItemId,
          variantId: mapVariantId || null,
          externalItemId: mapExtId.trim(),
          externalItemName: mapExtName.trim(),
          externalPricePaise: rupeesToPaise(mapExtPriceRupees.trim() || '0'),
          isStockSynced: mapStockSynced,
        }),
      });
      setMappingOpen(false);
      setBanner(`Saved ${mapPlatform} menu mapping for "${mapExtId.trim()}".`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save menu mapping.');
    } finally {
      setSavingMap(false);
    }
  }

  async function handleDeleteMapping(id: string) {
    setError(null);
    try {
      await apiFetch(`/aggregators/menu-mappings/${id}`, { method: 'DELETE' });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove menu mapping.');
    }
  }

  const allOrders = overview.orders;
  const zomatoOrdersCount = allOrders.filter((o) => o.platform === 'ZOMATO').length;
  const swiggyOrdersCount = allOrders.filter((o) => o.platform === 'SWIGGY').length;

  const filteredOrders = allOrders.filter((o) => {
    if (platformFilter !== 'ALL' && o.platform !== platformFilter) return false;
    if (statusGroup === 'ACTIVE') {
      return ['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'].includes(o.status);
    }
    if (statusGroup === 'COMPLETED') {
      return ['PICKED_UP', 'DELIVERED'].includes(o.status);
    }
    if (statusGroup === 'CLOSED') {
      return ['REJECTED', 'CANCELLED'].includes(o.status);
    }
    return true;
  });

  const summaryAll = overview.settlementSummary.ALL;
  const summaryZomato = overview.settlementSummary.ZOMATO;
  const summarySwiggy = overview.settlementSummary.SWIGGY;
  const selectedMenuItemObj = menuOptions.find((m) => m.id === mapMenuItemId);
  const currentConfigView = overview.configs.find((c) => c.platform === cfgPlatform);

  const platformSlices = [
    {
      id: 'ZOMATO',
      label: 'Zomato',
      value: summaryZomato.grossSalesPaise,
      formattedValue: formatINR(summaryZomato.grossSalesPaise),
      sub: `${summaryZomato.totalOrders} orders`,
      color: '#e23744',
    },
    {
      id: 'SWIGGY',
      label: 'Swiggy',
      value: summarySwiggy.grossSalesPaise,
      formattedValue: formatINR(summarySwiggy.grossSalesPaise),
      sub: `${summarySwiggy.totalOrders} orders`,
      color: '#f97316',
    },
  ];

  const settlementMeters = [
    {
      label: 'Net Payout Receivable',
      value: Math.max(0, summaryAll.netPayoutPaise),
      formattedValue: formatINR(summaryAll.netPayoutPaise),
      sub: 'credited to outlet bank',
      color: '#118a63',
    },
    {
      label: 'Platform Commission',
      value: Math.max(0, summaryAll.commissionPaise),
      formattedValue: formatINR(summaryAll.commissionPaise),
      sub: 'Zomato & Swiggy fee',
      color: '#e23744',
    },
    {
      label: '18% GST on Commission',
      value: Math.max(0, summaryAll.commissionGstPaise),
      formattedValue: formatINR(summaryAll.commissionGstPaise),
      sub: 'eligible input credit',
      color: '#e08e24',
    },
    {
      label: 'Section 194O TDS',
      value: Math.max(0, summaryAll.tdsPaise),
      formattedValue: formatINR(summaryAll.tdsPaise),
      sub: 'withheld at source',
      color: '#6c5ce7',
    },
    {
      label: 'Restaurant Discounts',
      value: Math.max(0, summaryAll.restaurantDiscountPaise),
      formattedValue: formatINR(summaryAll.restaurantDiscountPaise),
      sub: 'outlet funded promos',
      color: '#5c6c80',
    },
  ];

  return (
    <ErpShell breadcrumb="Zomato & Swiggy">
      <div className="heading">
        <div>
          <div className="eyebrow">ONLINE DELIVERY &amp; AGGREGATOR CONSOLE</div>
          <h1>Online Orders — Zomato &amp; Swiggy</h1>
          <p>
            Verified real-time delivery order intake, instant KOT &amp; Print Bridge dispatch,
            out-of-stock menu sync, and GST &amp; TDS payout reconciliation.
          </p>
        </div>
        <div className="actions" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn"
            style={{ borderColor: '#f3b7bd', color: '#c92332' }}
            onClick={() => handleSimulateOrder('ZOMATO')}
          >
            + Simulate Zomato Order
          </button>
          <button
            type="button"
            className="btn"
            style={{ borderColor: '#fccaa0', color: '#d65d00' }}
            onClick={() => handleSimulateOrder('SWIGGY')}
          >
            + Simulate Swiggy Order
          </button>
          <button type="button" className="btn" onClick={() => handlePushMenuSync()}>
            Sync Menu Now
          </button>
          {isManagerOrOwner ? (
            <button
              type="button"
              className="btn primary"
              onClick={() => openSettingsForPlatform('ZOMATO')}
            >
              Outlet API Settings
            </button>
          ) : null}
        </div>
      </div>

      {/* Live Channel Connection Strip */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
        {overview.configs.map((cfg) => (
          <div
            key={cfg.id}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10,
              background: 'var(--surface)',
              border: '1px solid var(--line)',
              borderRadius: 10,
              padding: '7px 12px',
              fontSize: 12,
            }}
          >
            <PlatformBadge platform={cfg.platform} />
            <span className="mono">{cfg.externalOutletId}</span>
            <span className={`status ${cfg.isEnabled ? '' : 'danger'}`}>
              {cfg.isEnabled ? (cfg.autoAcceptOrders ? 'LIVE · AUTO-ACCEPT' : 'LIVE · MANUAL') : 'DISABLED'}
            </span>
            {isManagerOrOwner ? (
              <button
                type="button"
                className="link"
                onClick={() => openSettingsForPlatform(cfg.platform)}
              >
                Configure
              </button>
            ) : null}
          </div>
        ))}
      </div>

      <div role="region" aria-label="Live online order alerts">
        <div aria-live="polite">
          {liveAlert ? (
            <div className="live-alert-banner">
              <span>⚡ {liveAlert}</span>
              <button
                type="button"
                className="btn"
                style={{ height: 28, fontSize: 11 }}
                onClick={() => setLiveAlert(null)}
              >
                Dismiss
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {error ? <div className="error-box">{error}</div> : null}
      {banner ? <div className="success-box">{banner}</div> : null}

      {/* KPI Cards */}
      <div className="cards">
        <div className="card">
          <div className="card-top">
            <span>Active Online Orders</span>
            <span className="ico">⚡</span>
          </div>
          <div className="value">{summaryAll.activeOrders}</div>
          <span className="change">{summaryAll.preparingCount} cooking</span>
          <span className="detail">{summaryAll.readyCount} ready for rider</span>
        </div>

        <div className="card">
          <div className="card-top">
            <span>Pending Accept (SLA)</span>
            <span className="ico amber">⏱</span>
          </div>
          <div className="value">{summaryAll.newCount}</div>
          <span className="change">Target &lt; 4m SLA</span>
          <span className="detail">Auto-triggers KDS on accept</span>
        </div>

        <div className="card">
          <div className="card-top">
            <span>Online Gross Sales</span>
            <span className="ico green">₹</span>
          </div>
          <div className="value">{formatINR(summaryAll.grossSalesPaise)}</div>
          <span className="change">{summaryAll.totalOrders} total orders</span>
          <span className="detail">{summaryAll.completedCount} handed over</span>
        </div>

        <div className="card">
          <div className="card-top">
            <span>Est. Net Payout Receivable</span>
            <span className="ico violet">▤</span>
          </div>
          <div className="value">{formatINR(summaryAll.netPayoutPaise)}</div>
          <span className="change">
            Comm+GST: {formatINR(summaryAll.commissionPaise + summaryAll.commissionGstPaise)}
          </span>
          <span className="detail">TDS: {formatINR(summaryAll.tdsPaise)}</span>
        </div>
      </div>

      <div className="charts-grid">
        <section className="panel">
          <DonutChart
            title="Zomato vs Swiggy Gross Sales"
            subtitle="Delivery revenue share across connected aggregator channels"
            slices={platformSlices}
            centerValue={formatINR(summaryAll.grossSalesPaise)}
            centerLabel="Gross Online"
            emptyLabel="Simulate or receive Zomato/Swiggy orders to view platform split."
          />
        </section>
        <section className="panel">
          <HorizontalMeterChart
            title="Payout & Deduction Waterfall"
            subtitle="Net outlet payout vs commissions, GST, TDS & promos"
            items={settlementMeters}
            emptyLabel="Settlement deductions compute automatically on online orders."
          />
        </section>
      </div>

      {/* Main Navigation Tabs */}
      <div className="cc-tablist" role="tablist" aria-label="Online orders workspace views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'queue'}
          onClick={() => setActiveTab('queue')}
        >
          Live Orders Queue ({allOrders.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'mappings'}
          onClick={() => setActiveTab('mappings')}
        >
          Menu Mapping &amp; 86 Sync ({overview.mappings.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'settlements'}
          onClick={() => setActiveTab('settlements')}
        >
          Settlements &amp; Commission
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'logs'}
          onClick={() => setActiveTab('logs')}
        >
          Webhook &amp; Sync Logs ({overview.recentWebhookEvents.length + overview.recentSyncLogs.length})
        </button>
      </div>

      {/* TAB 1: LIVE ORDERS QUEUE */}
      {activeTab === 'queue' ? (
        <section className="panel">
          <div
            className="panel-head"
            style={{ flexWrap: 'wrap', gap: 12, marginBottom: 14, alignItems: 'center' }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className={`btn ${platformFilter === 'ALL' ? 'primary' : ''}`}
                style={{ height: 32 }}
                onClick={() => setPlatformFilter('ALL')}
              >
                All ({allOrders.length})
              </button>
              <button
                type="button"
                className={`btn ${platformFilter === 'ZOMATO' ? 'primary' : ''}`}
                style={{ height: 32 }}
                onClick={() => setPlatformFilter('ZOMATO')}
              >
                Zomato ({zomatoOrdersCount})
              </button>
              <button
                type="button"
                className={`btn ${platformFilter === 'SWIGGY' ? 'primary' : ''}`}
                style={{ height: 32 }}
                onClick={() => setPlatformFilter('SWIGGY')}
              >
                Swiggy ({swiggyOrdersCount})
              </button>
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {(
                [
                  ['ACTIVE', 'Active Queue'],
                  ['COMPLETED', 'Picked Up / Delivered'],
                  ['CLOSED', 'Rejected / Cancelled'],
                  ['ALL', 'All Orders'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`btn ${statusGroup === key ? 'primary' : ''}`}
                  style={{ height: 30, fontSize: 11 }}
                  onClick={() => setStatusGroup(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <p>Loading online orders…</p>
          ) : filteredOrders.length === 0 ? (
            <div style={{ padding: '24px 12px', textAlign: 'center', color: 'var(--muted)' }}>
              <p style={{ marginBottom: 12 }}>
                No orders in this filter yet. Trigger a live signed webhook test with one click:
              </p>
              <div style={{ display: 'inline-flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => handleSimulateOrder('ZOMATO')}
                >
                  + Simulate Zomato Order
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => handleSimulateOrder('SWIGGY')}
                >
                  + Simulate Swiggy Order
                </button>
              </div>
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-label="Unified Zomato and Swiggy online orders queue"
              className="table-wrapper"
            >
              <table className="tbl r-table">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Items</th>
                    <th>Customer &amp; Rider</th>
                    <th>Gross / Net</th>
                    <th>Status &amp; SLA</th>
                    <th>POS &amp; KOT</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredOrders.map((ord) => {
                    const sla =
                      ord.status === 'NEW'
                        ? formatCountdown(ord.acceptSlaDeadlineAt, nowMs)
                        : null;
                    const hasUnmapped = ord.itemsJson.some((i) => !i.mapped);
                    return (
                      <tr key={ord.id}>
                        <th scope="row">
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <PlatformBadge platform={ord.platform} />
                            <span className="id">{ord.displayCode}</span>
                            <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                              {ord.externalOrderId}
                            </span>
                          </div>
                        </th>
                        <td data-label="Items" style={{ whiteSpace: 'normal', minWidth: 190 }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                            {ord.itemsJson.map((item, idx) => (
                              <div key={`${item.externalItemId}-${idx}`} style={{ fontSize: 12 }}>
                                <b>{item.quantity}×</b> {item.name}{' '}
                                {!item.mapped ? (
                                  <span className="status danger" style={{ fontSize: 9 }}>
                                    UNMAPPED
                                  </span>
                                ) : null}
                              </div>
                            ))}
                            {ord.notes ? (
                              <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                                Note: {ord.notes}
                              </div>
                            ) : null}
                            {ord.syncError ? (
                              <div style={{ fontSize: 11, color: 'var(--danger)' }}>
                                Sync Warning: {ord.syncError}
                              </div>
                            ) : null}
                          </div>
                        </td>
                        <td data-label="Customer & Rider" style={{ whiteSpace: 'normal', minWidth: 160 }}>
                          <div style={{ fontWeight: 600 }}>{ord.customerName ?? 'Guest'}</div>
                          <div className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                            {ord.maskedCustomerPhone ?? '—'}
                          </div>
                          {ord.riderName ? (
                            <div style={{ fontSize: 11, marginTop: 3 }}>
                              🛵 {ord.riderName} ({ord.maskedRiderPhone ?? '—'})
                            </div>
                          ) : null}
                        </td>
                        <td data-label="Gross / Net">
                          <div>
                            <b>{formatINR(ord.grossAmountPaise)}</b>
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--green)' }}>
                            Net: {formatINR(ord.netPayoutPaise)}
                          </div>
                        </td>
                        <td data-label="Status & SLA">
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                            <span
                              className={`status ${
                                ord.status === 'REJECTED' || ord.status === 'CANCELLED'
                                  ? 'danger'
                                  : ord.status === 'NEW'
                                    ? 'warn'
                                    : ord.status === 'PREPARING' || ord.status === 'ACCEPTED'
                                      ? 'info'
                                      : ''
                              }`}
                            >
                              {ord.status}
                            </span>
                            {sla ? (
                              <span
                                className={`status ${
                                  sla.tone === 'danger'
                                    ? 'danger'
                                    : sla.tone === 'warn'
                                      ? 'warn'
                                      : 'info'
                                }`}
                                style={{ fontSize: 10 }}
                              >
                                ⏱ {sla.label}
                              </span>
                            ) : null}
                            {ord.rejectedReason ? (
                              <span style={{ fontSize: 11, color: 'var(--danger)' }}>
                                {ord.rejectedReason}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td data-label="POS & KOT">
                          {ord.order ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                              <Link href="/kds" className="link">
                                {ord.order.orderNumber} ({ord.order.kotTickets.length} KOT)
                              </Link>
                              {ord.invoice ? (
                                <Link href="/billing" className="link" style={{ fontSize: 11 }}>
                                  {ord.invoice.invoiceNumber} · {ord.invoice.status}
                                </Link>
                              ) : null}
                            </div>
                          ) : (
                            <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                              Awaiting accept
                            </span>
                          )}
                        </td>
                        <td data-label="Action">
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {ord.status === 'NEW' ? (
                              <>
                                <button
                                  type="button"
                                  className="btn primary"
                                  style={{ height: 30, fontSize: 11 }}
                                  disabled={busyOrderId === ord.id || hasUnmapped}
                                  title={
                                    hasUnmapped
                                      ? 'Map unmapped items in Menu Mapping tab first'
                                      : 'Accept order and dispatch KOT to KDS'
                                  }
                                  onClick={() => handleAcceptOrder(ord)}
                                >
                                  {busyOrderId === ord.id ? 'Sending…' : 'Accept & Send KOT'}
                                </button>
                                <button
                                  type="button"
                                  className="btn"
                                  style={{ height: 30, fontSize: 11, color: '#b73737' }}
                                  disabled={busyOrderId === ord.id}
                                  onClick={() => {
                                    setRejectTarget(ord);
                                    setRejectReason('');
                                  }}
                                >
                                  Reject
                                </button>
                              </>
                            ) : null}

                            {ord.status === 'PREPARING' || ord.status === 'ACCEPTED' ? (
                              <button
                                type="button"
                                className="btn primary"
                                style={{ height: 30, fontSize: 11 }}
                                disabled={busyOrderId === ord.id}
                                onClick={() => handleMarkReady(ord)}
                              >
                                {busyOrderId === ord.id ? 'Updating…' : 'Mark Ready'}
                              </button>
                            ) : null}

                            {ord.status === 'READY_FOR_PICKUP' ? (
                              <button
                                type="button"
                                className="btn primary"
                                style={{ height: 30, fontSize: 11, background: '#16845f', borderColor: '#16845f' }}
                                disabled={busyOrderId === ord.id}
                                onClick={() => handleHandover(ord)}
                              >
                                {busyOrderId === ord.id ? 'Completing…' : 'Handover to Rider'}
                              </button>
                            ) : null}

                            {['PICKED_UP', 'DELIVERED', 'REJECTED', 'CANCELLED'].includes(
                              ord.status,
                            ) ? (
                              <span style={{ fontSize: 11, color: 'var(--muted)' }}>Closed</span>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {/* TAB 2: MENU MAPPING & 86 SYNC */}
      {activeTab === 'mappings' ? (
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 14 }}>
            <div>
              <h2 id="mapping-table-heading">
                Menu Mapping &amp; Real-Time 86 Availability Sync
              </h2>
              <p>
                Toggling an item out-of-stock in <Link href="/menu" className="link">Menu &amp; Stations</Link> automatically syncs availability to mapped Zomato &amp; Swiggy listings.
              </p>
            </div>
            <div className="actions">
              <button type="button" className="btn" onClick={() => handlePushMenuSync()}>
                Push Full Menu Sync
              </button>
              <button type="button" className="btn primary" onClick={() => openAddMapping()}>
                + Add / Update Mapping
              </button>
            </div>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="mapping-table-heading"
            className="table-wrapper"
          >
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>External ID</th>
                  <th>Platform</th>
                  <th>Chick City Item (Station)</th>
                  <th>Listed Price</th>
                  <th>POS Stock / 86 Sync</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {overview.mappings.map((m) => (
                  <tr key={m.id}>
                    <th scope="row">
                      <span className="id">{m.externalItemId}</span>
                      <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 500 }}>
                        {m.externalItemName}
                      </div>
                    </th>
                    <td data-label="Platform">
                      <PlatformBadge platform={m.platform} />
                    </td>
                    <td data-label="Chick City Item">
                      <b>{m.menuItem.name}</b>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                        {m.menuItem.sku} · {m.menuItem.kitchenStation}
                        {m.variant ? ` · ${m.variant.name}` : ''}
                      </div>
                    </td>
                    <td data-label="Listed Price">{formatINR(m.externalPricePaise)}</td>
                    <td data-label="POS Stock / 86 Sync">
                      <span className={`status ${m.menuItem.isAvailable ? '' : 'danger'}`}>
                        {m.menuItem.isAvailable ? 'IN STOCK' : '86’D (OUT)'}
                      </span>
                      <div style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 3 }}>
                        {m.isStockSynced ? 'Auto-sync ON' : 'Manual only'}
                      </div>
                    </td>
                    <td data-label="Action">
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 28, fontSize: 11, color: '#b73737' }}
                        onClick={() => handleDeleteMapping(m.id)}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* TAB 3: SETTLEMENTS & COMMISSION */}
      {activeTab === 'settlements' ? (
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 14 }}>
            <div>
              <h2 id="settlement-table-heading">
                Platform Commission, GST (18%) &amp; Section 194O TDS Breakdown
              </h2>
              <p>
                Computed per order from each outlet&apos;s configured commission and GST/TDS slabs.
              </p>
            </div>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="settlement-table-heading"
            className="table-wrapper"
          >
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Channel</th>
                  <th>Orders (Completed)</th>
                  <th>Gross Sales</th>
                  <th>Rest. Discount</th>
                  <th>Commission</th>
                  <th>GST on Comm. (18%)</th>
                  <th>TDS (194O)</th>
                  <th>Net Payout</th>
                </tr>
              </thead>
              <tbody>
                {(['ZOMATO', 'SWIGGY', 'ALL'] as const).map((key) => {
                  const row = overview.settlementSummary[key];
                  return (
                    <tr key={key}>
                      <th scope="row">
                        {key === 'ALL' ? <b>TOTAL ONLINE</b> : <PlatformBadge platform={key} />}
                      </th>
                      <td data-label="Orders">
                        {row.totalOrders} ({row.completedCount} handed over)
                      </td>
                      <td data-label="Gross Sales">{formatINR(row.grossSalesPaise)}</td>
                      <td data-label="Rest. Discount">{formatINR(row.restaurantDiscountPaise)}</td>
                      <td data-label="Commission" style={{ color: '#b73737' }}>
                        -{formatINR(row.commissionPaise)}
                      </td>
                      <td data-label="GST on Comm." style={{ color: '#b73737' }}>
                        -{formatINR(row.commissionGstPaise)}
                      </td>
                      <td data-label="TDS (194O)" style={{ color: '#b73737' }}>
                        -{formatINR(row.tdsPaise)}
                      </td>
                      <td data-label="Net Payout" style={{ color: 'var(--green)', fontWeight: 800 }}>
                        {formatINR(row.netPayoutPaise)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* TAB 4: WEBHOOK & SYNC LOGS */}
      {activeTab === 'logs' ? (
        <div style={{ display: 'grid', gap: 14 }}>
          <section className="panel">
            <div className="panel-head" style={{ marginBottom: 12 }}>
              <div>
                <h2 id="sync-logs-heading">Immutable Outbound &amp; Inbound API Sync Logs</h2>
                <p>Records every order accept/reject/ready/handover and 86 availability push.</p>
              </div>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="sync-logs-heading"
              className="table-wrapper"
            >
              <table className="tbl r-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Platform</th>
                    <th>Direction</th>
                    <th>Action</th>
                    <th>Status / HTTP</th>
                    <th>Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.recentSyncLogs.map((log) => (
                    <tr key={log.id}>
                      <th scope="row" className="mono">
                        {new Date(log.createdAt).toLocaleString('en-IN')}
                      </th>
                      <td data-label="Platform">
                        <PlatformBadge platform={log.platform} />
                      </td>
                      <td data-label="Direction">{log.direction}</td>
                      <td data-label="Action" className="mono">
                        {log.action}
                      </td>
                      <td data-label="Status">
                        <span
                          className={`status ${
                            log.status === 'FAILED'
                              ? 'danger'
                              : log.status === 'SIMULATED'
                                ? 'info'
                                : ''
                          }`}
                        >
                          {log.status} {log.httpStatus ? `(${log.httpStatus})` : ''}
                        </span>
                      </td>
                      <td data-label="Summary" style={{ whiteSpace: 'normal', maxWidth: 280 }}>
                        <span className="mono" style={{ fontSize: 10.5 }}>
                          {log.errorMessage ?? JSON.stringify(log.requestSummaryJson)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head" style={{ marginBottom: 12 }}>
              <div>
                <h2 id="webhook-events-heading">
                  Verified Inbound Delivery Feed
                </h2>
                <p>Signed incoming delivery updates with replay protection.</p>
              </div>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="webhook-events-heading"
              className="table-wrapper"
            >
              <table className="tbl r-table">
                <thead>
                  <tr>
                    <th>Received</th>
                    <th>Platform</th>
                    <th>Event ID</th>
                    <th>Type</th>
                    <th>HMAC Sig</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.recentWebhookEvents.map((evt) => (
                    <tr key={evt.id}>
                      <th scope="row" className="mono">
                        {new Date(evt.receivedAt).toLocaleString('en-IN')}
                      </th>
                      <td data-label="Platform">
                        <PlatformBadge platform={evt.platform} />
                      </td>
                      <td data-label="Event ID" className="mono">
                        {evt.externalEventId}
                      </td>
                      <td data-label="Type">{evt.eventType}</td>
                      <td data-label="HMAC Sig">
                        <span className={`status ${evt.signatureValid ? '' : 'danger'}`}>
                          {evt.signatureValid ? 'VERIFIED' : 'INVALID'}
                        </span>
                      </td>
                      <td data-label="Result">
                        {evt.processedStatus}{' '}
                        {evt.errorMessage ? `(${evt.errorMessage})` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {/* REJECT ORDER MODAL */}
      <ModalDialog
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        eyebrow="ORDER REJECTION"
        title={rejectTarget ? `Reject ${rejectTarget.displayCode}` : 'Reject Order'}
        subtitle="Specify a reason to notify Zomato / Swiggy and record the rejection audit log."
      >
        <form onSubmit={handleRejectSubmit}>
          <div className="form-field">
            <label htmlFor="reject-reason-input">Rejection Reason</label>
            <input
              id="reject-reason-input"
              className="input"
              required
              minLength={3}
              autoFocus
              placeholder="e.g., Pressure fryer maintenance / Item sold out"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setRejectTarget(null)}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn primary"
              style={{ background: '#c63d3d', borderColor: '#c63d3d' }}
              disabled={rejecting}
            >
              {rejecting ? 'Rejecting…' : 'Confirm Reject'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* OUTLET API & WEBHOOK SETTINGS MODAL */}
      <ModalDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        eyebrow="AES-256-GCM CREDENTIAL VAULT"
        title="Aggregator Outlet Settings"
        subtitle="Rotate webhook secrets, toggle auto-accept, and set platform commission/TDS slabs."
        maxWidthPx={560}
      >
        <form onSubmit={handleSaveConfig}>
          <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            {(['ZOMATO', 'SWIGGY'] as const).map((p) => (
              <button
                key={p}
                type="button"
                className={`btn ${cfgPlatform === p ? 'primary' : ''}`}
                onClick={() => openSettingsForPlatform(p)}
              >
                {p}
              </button>
            ))}
          </div>

          {currentConfigView ? (
            <div
              style={{
                background: '#f5f8fc',
                border: '1px solid var(--line)',
                borderRadius: 8,
                padding: '9px 12px',
                marginBottom: 12,
                fontSize: 11.5,
              }}
            >
              <div>
                <b>Webhook Endpoint Path:</b>
              </div>
              <div className="mono" style={{ marginTop: 3 }}>
                {currentConfigView.webhookUrlPath}
              </div>
            </div>
          ) : null}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 10,
            }}
          >
            <div className="form-field">
              <label htmlFor="cfg-outlet-id">External Outlet ID</label>
              <input
                id="cfg-outlet-id"
                className="input"
                required
                autoFocus
                value={cfgOutletId}
                onChange={(e) => setCfgOutletId(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="cfg-prep-mins">Default Prep Time (mins)</label>
              <input
                id="cfg-prep-mins"
                type="number"
                min={5}
                max={90}
                className="input"
                value={cfgPrepMins}
                onChange={(e) => setCfgPrepMins(e.target.value)}
              />
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 10,
            }}
          >
            <div className="form-field">
              <label htmlFor="cfg-comm-pct">Commission (%)</label>
              <input
                id="cfg-comm-pct"
                type="number"
                step="0.1"
                className="input"
                value={cfgCommissionPct}
                onChange={(e) => setCfgCommissionPct(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="cfg-gst-pct">GST on Comm (%)</label>
              <input
                id="cfg-gst-pct"
                type="number"
                step="0.1"
                className="input"
                value={cfgGstPct}
                onChange={(e) => setCfgGstPct(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="cfg-tds-pct">TDS 194O (%)</label>
              <input
                id="cfg-tds-pct"
                type="number"
                step="0.01"
                className="input"
                value={cfgTdsPct}
                onChange={(e) => setCfgTdsPct(e.target.value)}
              />
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="cfg-base-url">
              Live Partner HTTPS API Base URL (leave blank for sandbox mode)
            </label>
            <input
              id="cfg-base-url"
              className="input"
              placeholder="https://partner-api.zomato.com/v1"
              value={cfgApiBaseUrl}
              onChange={(e) => setCfgApiBaseUrl(e.target.value)}
            />
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 10,
            }}
          >
            <div className="form-field">
              <label htmlFor="cfg-api-key">
                Rotate Partner API Key {currentConfigView?.hasApiKey ? `(${currentConfigView.maskedApiKey})` : ''}
              </label>
              <input
                id="cfg-api-key"
                type="password"
                className="input"
                placeholder="Leave blank to keep existing"
                value={cfgApiKey}
                onChange={(e) => setCfgApiKey(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="cfg-whsec">
                Rotate Webhook Secret{' '}
                {currentConfigView?.hasWebhookSecret
                  ? `(${currentConfigView.maskedWebhookSecret})`
                  : '(min 16 chars)'}
              </label>
              <input
                id="cfg-whsec"
                type="password"
                className="input"
                placeholder="Leave blank to keep existing"
                value={cfgWebhookSecret}
                onChange={(e) => setCfgWebhookSecret(e.target.value)}
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: 18, marginBottom: 14, fontSize: 12.5 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={cfgEnabled}
                onChange={(e) => setCfgEnabled(e.target.checked)}
              />
              Enable {cfgPlatform} Outlet
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={cfgAutoAccept}
                onChange={(e) => setCfgAutoAccept(e.target.checked)}
              />
              Auto-Accept Verified Orders to KDS
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setSettingsOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={savingCfg}>
              {savingCfg ? 'Encrypting & Saving…' : 'Save Outlet Config'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* ADD / UPDATE MENU MAPPING MODAL */}
      <ModalDialog
        open={mappingOpen}
        onClose={() => setMappingOpen(false)}
        eyebrow="CATALOG MAPPING"
        title="Map Menu Item to Platform"
        subtitle="Link a Chick City POS menu item to an external Zomato or Swiggy dish ID."
      >
        <form onSubmit={handleSaveMapping}>
          <div className="form-field">
            <label htmlFor="map-platform">Platform</label>
            <select
              id="map-platform"
              className="input"
              autoFocus
              value={mapPlatform}
              onChange={(e) => {
                const nextPlatform = e.target.value as AggregatorPlatform;
                setMapPlatform(nextPlatform);
                const prefix = nextPlatform === 'ZOMATO' ? 'ZOM-' : 'SWG-';
                setMapExtId((prev) =>
                  prev.startsWith('ZOM-') || prev.startsWith('SWG-')
                    ? `${prefix}${prev.slice(4)}`
                    : prev,
                );
              }}
            >
              <option value="ZOMATO">ZOMATO</option>
              <option value="SWIGGY">SWIGGY</option>
            </select>
          </div>

          <div className="form-field">
            <label htmlFor="map-menu-item">Chick City Menu Item</label>
            <select
              id="map-menu-item"
              className="input"
              value={mapMenuItemId}
              onChange={(e) => {
                const nextId = e.target.value;
                setMapMenuItemId(nextId);
                setMapVariantId('');
                const found = menuOptions.find((m) => m.id === nextId);
                if (found) {
                  const prefix = mapPlatform === 'ZOMATO' ? 'ZOM' : 'SWG';
                  setMapExtId(`${prefix}-${found.sku.replace(/^CC-/, '')}`);
                  setMapExtName(found.name);
                  setMapExtPriceRupees(String(Math.round(found.basePricePaise / 100)));
                }
              }}
            >
              {menuOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.sku} — {item.name} ({formatINR(item.basePricePaise)})
                </option>
              ))}
            </select>
          </div>

          {selectedMenuItemObj && selectedMenuItemObj.variants.length > 0 ? (
            <div className="form-field">
              <label htmlFor="map-variant">Optional Variant</label>
              <select
                id="map-variant"
                className="input"
                value={mapVariantId}
                onChange={(e) => {
                  const vId = e.target.value;
                  setMapVariantId(vId);
                  const v = selectedMenuItemObj.variants.find((x) => x.id === vId);
                  if (v) {
                    setMapExtPriceRupees(String(Math.round(v.pricePaise / 100)));
                  }
                }}
              >
                <option value="">Base Item (No Variant)</option>
                {selectedMenuItemObj.variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({formatINR(v.pricePaise)})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 10,
            }}
          >
            <div className="form-field">
              <label htmlFor="map-ext-id">External Item ID</label>
              <input
                id="map-ext-id"
                className="input"
                required
                value={mapExtId}
                onChange={(e) => setMapExtId(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="map-ext-price">Platform Price (₹)</label>
              <input
                id="map-ext-price"
                type="number"
                step="0.01"
                className="input"
                required
                value={mapExtPriceRupees}
                onChange={(e) => setMapExtPriceRupees(e.target.value)}
              />
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="map-ext-name">Platform Display Name</label>
            <input
              id="map-ext-name"
              className="input"
              required
              value={mapExtName}
              onChange={(e) => setMapExtName(e.target.value)}
            />
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, marginBottom: 14 }}>
            <input
              type="checkbox"
              checked={mapStockSynced}
              onChange={(e) => setMapStockSynced(e.target.checked)}
            />
            Auto-sync 86 (Out of Stock) toggles from Menu &amp; Stations
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setMappingOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={savingMap}>
              {savingMap ? 'Saving…' : 'Save Mapping'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </ErpShell>
  );
}
