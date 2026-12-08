'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { KITCHEN_STATIONS, type KitchenStation, type KotStatus } from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { useBranchRealtime } from '../../lib/realtime';

interface KotTicketRow {
  id: string;
  kotNumber: string;
  station: KitchenStation;
  status: KotStatus;
  isAddon: boolean;
  notes: string | null;
  orderId: string;
  orderNumber: string;
  channel: string;
  tableCode: string | null;
  pax: number | null;
  sentByName: string;
  voidReason: string | null;
  elapsedMinutes: number;
  createdAt: string;
  items: Array<{
    id: string;
    quantity: number;
    itemName: string;
    variantName: string | null;
    modifiersJson: Array<{ name: string }>;
    notes: string | null;
    isVoided: boolean;
  }>;
}

function announceLive(msg: string) {
  const nav = typeof navigator !== 'undefined' ? (navigator as unknown as { ariaNotify?: (t: string) => void }) : null;
  nav?.ariaNotify?.(msg);
}

export default function KdsPage() {
  const { activeBranchId, user } = useAuth();
  const [kots, setKots] = useState<KotTicketRow[]>([]);
  const [stationFilter, setStationFilter] = useState<string>('ALL');
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [liveNotice, setLiveNotice] = useState<string | null>(null);

  const [voidTarget, setVoidTarget] = useState<KotTicketRow | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [managerPin, setManagerPin] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);

  const loadKots = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (stationFilter !== 'ALL') qs.set('station', stationFilter);
      if (!showAll) qs.set('activeOnly', 'true');
      const res = await apiFetch<{ kots: KotTicketRow[] }>(`/kots?${qs.toString()}`);
      setKots(res.kots);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load KDS queue.');
    } finally {
      setLoading(false);
    }
  }, [stationFilter, showAll]);

  useEffect(() => {
    setLoading(true);
    loadKots();
  }, [loadKots, activeBranchId]);

  useBranchRealtime(activeBranchId, ['kot:created', 'kot:updated', 'kot:voided'], (evt) => {
    const msg =
      evt === 'kot:created'
        ? 'New Kitchen Order Ticket received.'
        : evt === 'kot:voided'
          ? 'A KOT was voided — stop prep immediately.'
          : 'Kitchen ticket status updated.';
    setLiveNotice(msg);
    announceLive(msg);
    void loadKots();
  });

  useEffect(() => {
    const timer = setInterval(() => {
      void loadKots();
    }, 30_000);
    return () => clearInterval(timer);
  }, [loadKots]);

  async function advanceKot(kotId: string, status: 'PREPARING' | 'READY' | 'SERVED') {
    setError(null);
    try {
      await apiFetch(`/kots/${kotId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadKots();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update KOT status.');
    }
  }

  async function submitVoid(e: React.FormEvent) {
    e.preventDefault();
    if (!voidTarget) return;
    setVoidError(null);
    try {
      await apiFetch(`/kots/${voidTarget.id}/void`, {
        method: 'POST',
        body: JSON.stringify({
          reason: voidReason,
          ...(managerPin.trim() ? { managerPin: managerPin.trim() } : {}),
        }),
      });
      setVoidTarget(null);
      setVoidReason('');
      setManagerPin('');
      await loadKots();
    } catch (err) {
      setVoidError(err instanceof Error ? err.message : 'Unable to void KOT.');
    }
  }

  const isManager = user?.activeRole === 'OWNER' || user?.activeRole === 'BRANCH_MANAGER';

  return (
    <ErpShell breadcrumb="Kitchen Display">
      <div className="heading">
        <div>
          <div className="eyebrow">REAL-TIME STATION KDS</div>
          <h1>Kitchen Display System (KDS)</h1>
          <p>
            Station-wise live kitchen tickets with SLA timers, add-on indicators, and PIN-gated
            voids.
          </p>
        </div>

        <div className="actions">
          <button
            type="button"
            className="btn"
            onClick={() => setShowAll((prev) => !prev)}
          >
            {showAll ? 'Show Active Queue Only' : 'Include Served / Voided'}
          </button>
          <button type="button" className="btn primary" onClick={() => loadKots()}>
            Refresh
          </button>
        </div>
      </div>

      {/* Persistent ARIA live region (present on load; suppresses toast inside modals) */}
      <div role="region" aria-label="Live kitchen notifications">
        <div aria-live="polite">
          {liveNotice && !voidTarget ? (
            <div className="live-alert-banner">
              <span>♨ {liveNotice}</span>
              <button
                type="button"
                className="btn"
                style={{ height: 28, fontSize: 11 }}
                onClick={() => setLiveNotice(null)}
              >
                Dismiss
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {error ? <div className="error-box">{error}</div> : null}

      <div className="cc-tablist" role="tablist" aria-label="Kitchen stations">
        <button
          type="button"
          role="tab"
          aria-selected={stationFilter === 'ALL'}
          onClick={(e) => {
            e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            setStationFilter('ALL');
          }}
        >
          All Stations
        </button>
        {KITCHEN_STATIONS.map((station) => (
          <button
            key={station}
            type="button"
            role="tab"
            aria-selected={stationFilter === station}
            onClick={(e) => {
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              setStationFilter(station);
            }}
          >
            {station}
          </button>
        ))}
      </div>

      {loading ? (
        <section className="panel">Loading kitchen tickets…</section>
      ) : kots.length === 0 ? (
        <section className="panel" style={{ textAlign: 'center', padding: 48 }}>
          <h2>No active tickets in this station queue</h2>
          <p>New POS orders automatically split and route here in real time.</p>
        </section>
      ) : (
        <div className="kds-grid">
          {kots.map((kot) => {
            const slaClass =
              kot.status === 'VOIDED'
                ? 'is-voided'
                : kot.elapsedMinutes >= 18
                  ? 'sla-danger'
                  : kot.elapsedMinutes >= 10
                    ? 'sla-warn'
                    : '';

            return (
              <article key={kot.id} className={`kot-card ${slaClass}`}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <strong className="id" style={{ fontSize: 15 }}>
                      {kot.kotNumber}
                    </strong>
                    <div style={{ fontSize: 11, color: '#7c8b9e' }}>
                      {kot.orderNumber} · {kot.channel}
                      {kot.tableCode ? ` · Table ${kot.tableCode}` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    {kot.isAddon ? <span className="status warn">ADD-ON</span> : null}
                    <span
                      className={`status ${
                        kot.status === 'VOIDED'
                          ? 'danger'
                          : kot.status === 'READY'
                            ? ''
                            : kot.status === 'PREPARING'
                              ? 'warn'
                              : 'info'
                      }`}
                    >
                      {kot.status}
                    </span>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#66778d' }}>
                  <span>Station: <b>{kot.station}</b></span>
                  <span>Elapsed: <b>{kot.elapsedMinutes}m</b></span>
                </div>

                <div style={{ borderTop: '1px solid #f0f3f6', borderBottom: '1px solid #f0f3f6', padding: '8px 0' }}>
                  {kot.items.map((item) => (
                    <div key={item.id} style={{ padding: '4px 0', opacity: item.isVoided ? 0.5 : 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, textDecoration: item.isVoided ? 'line-through' : 'none' }}>
                        {item.quantity}× {item.itemName}
                        {item.variantName ? ` (${item.variantName})` : ''}
                      </div>
                      {Array.isArray(item.modifiersJson) && item.modifiersJson.length > 0 ? (
                        <div style={{ fontSize: 11, color: '#2676c5' }}>
                          + {item.modifiersJson.map((m) => m.name).join(', ')}
                        </div>
                      ) : null}
                      {item.notes ? (
                        <div style={{ fontSize: 11, color: '#b47c24' }}>Note: {item.notes}</div>
                      ) : null}
                    </div>
                  ))}
                  {kot.notes ? (
                    <div style={{ fontSize: 11.5, color: '#46576b', marginTop: 6 }}>
                      <b>Order Note:</b> {kot.notes}
                    </div>
                  ) : null}
                  {kot.voidReason ? (
                    <div style={{ fontSize: 11.5, color: '#b73737', marginTop: 6 }}>
                      <b>Void Reason:</b> {kot.voidReason}
                    </div>
                  ) : null}
                </div>

                {kot.status !== 'VOIDED' && kot.status !== 'SERVED' ? (
                  <div style={{ display: 'flex', gap: 8 }}>
                    {kot.status === 'NEW' ? (
                      <button
                        type="button"
                        className="btn primary"
                        style={{ flex: 1 }}
                        onClick={() => advanceKot(kot.id, 'PREPARING')}
                      >
                        Start Prep
                      </button>
                    ) : null}
                    {kot.status === 'PREPARING' ? (
                      <button
                        type="button"
                        className="btn primary"
                        style={{ flex: 1, background: '#169b72', borderColor: '#169b72' }}
                        onClick={() => advanceKot(kot.id, 'READY')}
                      >
                        Mark Ready
                      </button>
                    ) : null}
                    {kot.status === 'READY' ? (
                      <button
                        type="button"
                        className="btn primary"
                        style={{ flex: 1 }}
                        onClick={() => advanceKot(kot.id, 'SERVED')}
                      >
                        Bump Served
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn"
                      style={{ color: '#b73737' }}
                      onClick={() => {
                        setVoidError(null);
                        setVoidReason('');
                        setManagerPin('');
                        setVoidTarget(kot);
                      }}
                    >
                      Void
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      <ModalDialog
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        eyebrow="KITCHEN CONTROL"
        title={voidTarget ? `Void ${voidTarget.kotNumber}` : 'Void KOT'}
        subtitle={
          voidTarget && !isManager && voidTarget.status !== 'NEW'
            ? 'Ticket is already in preparation — Branch Manager PIN is required.'
            : 'Provide an audited reason for cancelling this kitchen ticket.'
        }
      >
        {voidError ? <div className="error-box">{voidError}</div> : null}
        <form onSubmit={submitVoid}>
          <div className="form-field">
            <label htmlFor="void-reason">Reason code / explanation</label>
            <input
              id="void-reason"
              className="input"
              required
              minLength={3}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="Guest cancelled / kitchen mistake"
            />
          </div>

          {voidTarget && !isManager && voidTarget.status !== 'NEW' ? (
            <div className="form-field">
              <label htmlFor="void-pin">Branch Manager 6-digit PIN</label>
              <input
                id="void-pin"
                type="password"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                className="input"
                value={managerPin}
                onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, ''))}
                placeholder="223344"
              />
            </div>
          ) : null}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setVoidTarget(null)}>
              Keep Ticket
            </button>
            <button
              type="submit"
              className="btn primary"
              style={{ background: '#c63d3d', borderColor: '#c63d3d' }}
            >
              Confirm Void KOT
            </button>
          </div>
        </form>
      </ModalDialog>
    </ErpShell>
  );
}
