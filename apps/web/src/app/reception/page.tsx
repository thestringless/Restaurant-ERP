'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import { formatINR } from '@chick-city/shared';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { useBranchRealtime } from '../../lib/realtime';

interface OrderSummary {
  id: string;
  orderNumber: string;
  channel: string;
  status: string;
  tableCode: string | null;
  pax: number | null;
  totalPaise: number;
  createdAt: string;
  kotTickets: Array<{ id: string; kotNumber: string; station: string; status: string }>;
}

interface PrinterRow {
  id: string;
  name: string;
  station: string | null;
  isCashier: boolean;
  host: string;
  port: number;
}

interface PrintJobRow {
  id: string;
  documentType: string;
  station: string | null;
  status: 'QUEUED' | 'SENT' | 'FAILED';
  attempts: number;
  lastError: string | null;
  previewText: string;
  createdAt: string;
}

export default function ReceptionPage() {
  const { activeBranchId, can } = useAuth();
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [printers, setPrinters] = useState<PrinterRow[]>([]);
  const [jobs, setJobs] = useState<PrintJobRow[]>([]);
  const [readyAlert, setReadyAlert] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadReception = useCallback(async () => {
    try {
      const [ordRes, prtRes, jobsRes] = await Promise.all([
        apiFetch<{ orders: OrderSummary[] }>('/orders?activeOnly=true'),
        apiFetch<{ printers: PrinterRow[] }>('/printers'),
        apiFetch<{ jobs: PrintJobRow[] }>('/printers/jobs'),
      ]);
      setOrders(ordRes.orders);
      setPrinters(prtRes.printers);
      setJobs(jobsRes.jobs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load reception monitor.');
    }
  }, []);

  useEffect(() => {
    loadReception();
  }, [loadReception, activeBranchId]);

  useBranchRealtime(
    activeBranchId,
    ['order:created', 'order:ready', 'order:updated', 'kot:created'],
    (evt, payload) => {
      if (evt === 'order:ready') {
        const orderNumber = (payload as { orderNumber?: string })?.orderNumber ?? 'Order';
        const msg = `${orderNumber} is READY for pickup / table service!`;
        setReadyAlert(msg);
        const nav = navigator as unknown as { ariaNotify?: (t: string) => void };
        nav.ariaNotify?.(msg);
      }
      void loadReception();
    },
  );

  async function updateOrderStatus(orderId: string, status: 'SERVED' | 'COMPLETED') {
    await apiFetch(`/orders/${orderId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await loadReception();
  }

  async function retryPrint(jobId: string) {
    await apiFetch(`/printers/jobs/${jobId}/retry`, { method: 'POST' });
    await loadReception();
  }

  async function testPrinter(printerId: string) {
    await apiFetch(`/printers/${printerId}/test`, { method: 'POST' });
    await loadReception();
  }

  const preparing = orders.filter((o) => o.status === 'OPEN' || o.status === 'IN_KITCHEN');
  const ready = orders.filter((o) => o.status === 'READY');
  const served = orders.filter((o) => o.status === 'SERVED');

  return (
    <ErpShell breadcrumb="Reception Monitor">
      <div className="heading">
        <div>
          <div className="eyebrow">FRONT-OF-HOUSE DISPATCH &amp; PRINTING</div>
          <h1>Reception &amp; Print Bridge Monitor</h1>
          <p>
            Monitor kitchen prep queues, pickup-ready alerts, and 80mm ESC/POS thermal printer job
            status.
          </p>
        </div>
        <div className="actions">
          {can('aggregator:manage') ? (
            <Link href="/online-orders" className="btn">
              ⚡ Zomato &amp; Swiggy
            </Link>
          ) : null}
          <button type="button" className="btn primary" onClick={() => loadReception()}>
            Refresh
          </button>
        </div>
      </div>

      <div role="region" aria-label="Live reception notifications">
        <div aria-live="polite">
          {readyAlert ? (
            <div className="live-alert-banner">
              <span>◉ {readyAlert}</span>
              <button
                type="button"
                className="btn"
                style={{ height: 28, fontSize: 11 }}
                onClick={() => setReadyAlert(null)}
              >
                Dismiss
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {error ? <div className="error-box">{error}</div> : null}

      <div className="board-3col" style={{ marginBottom: 16 }}>
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2>In Kitchen ({preparing.length})</h2>
              <p>Active KOTs cooking</p>
            </div>
          </div>
          {preparing.length === 0 ? (
            <p>No orders currently preparing.</p>
          ) : (
            preparing.map((o) => (
              <div key={o.id} className="line" style={{ flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <b className="id">{o.orderNumber}</b>
                  <span>{formatINR(o.totalPaise)}</span>
                </div>
                <div style={{ fontSize: 11 }}>
                  {o.channel}
                  {o.tableCode ? ` · Table ${o.tableCode}` : ''} ·{' '}
                  {o.kotTickets.map((k) => `${k.station}:${k.status}`).join(', ')}
                </div>
              </div>
            ))
          )}
        </section>

        <section className="panel" style={{ borderColor: '#bfe6d2' }}>
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2>Ready for Pickup / Serve ({ready.length})</h2>
              <p>Bumped by kitchen stations</p>
            </div>
          </div>
          {ready.length === 0 ? (
            <p>No orders waiting for pickup.</p>
          ) : (
            ready.map((o) => (
              <div key={o.id} className="line" style={{ flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <b className="id">{o.orderNumber}</b>
                  <span className="status">READY</span>
                </div>
                <div style={{ fontSize: 11 }}>
                  {o.channel}
                  {o.tableCode ? ` · Table ${o.tableCode}` : ''} · {formatINR(o.totalPaise)}
                </div>
                <button
                  type="button"
                  className="btn primary"
                  style={{ height: 30, fontSize: 11 }}
                  onClick={() => updateOrderStatus(o.id, 'SERVED')}
                >
                  Mark Served / Handed Over
                </button>
                <Link
                  href={`/billing?orderId=${encodeURIComponent(o.id)}`}
                  className="btn"
                  style={{ height: 30, fontSize: 11, textAlign: 'center', lineHeight: '28px' }}
                >
                  Generate GST Bill →
                </Link>
              </div>
            ))
          )}
        </section>

        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2>Served / Awaiting Bill ({served.length})</h2>
              <p>Issue sequential GST Tax Invoice or settle split tenders</p>
            </div>
          </div>
          {served.length === 0 ? (
            <p>No served open orders.</p>
          ) : (
            served.map((o) => (
              <div key={o.id} className="line" style={{ flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <b className="id">{o.orderNumber}</b>
                  <b>{formatINR(o.totalPaise)}</b>
                </div>
                <div style={{ fontSize: 11 }}>
                  {o.channel}
                  {o.tableCode ? ` · Table ${o.tableCode}` : ''}
                </div>
                <Link
                  href={`/billing?orderId=${encodeURIComponent(o.id)}`}
                  className="btn primary"
                  style={{ height: 30, fontSize: 11, textAlign: 'center', lineHeight: '28px' }}
                >
                  Generate GST Bill →
                </Link>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 30, fontSize: 11 }}
                  onClick={() => updateOrderStatus(o.id, 'COMPLETED')}
                >
                  Close &amp; Free Table
                </button>
              </div>
            ))
          )}
        </section>
      </div>

      <div className="bottom">
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2>Branch Thermal Printers ({printers.length})</h2>
              <p>80mm ESC/POS station mapping</p>
            </div>
          </div>
          {printers.map((p) => (
            <div key={p.id} className="line" style={{ alignItems: 'center' }}>
              <div>
                <b>{p.name}</b>
                <div style={{ fontSize: 11, color: '#8e9bab' }}>
                  Station: {p.station ?? 'CASHIER'} · {p.host}:{p.port}
                </div>
              </div>
              {can('terminal:manage') ? (
                <button
                  type="button"
                  className="btn"
                  style={{ height: 30, fontSize: 11 }}
                  onClick={() => testPrinter(p.id)}
                >
                  Test Print
                </button>
              ) : null}
            </div>
          ))}
        </section>

        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2>ESC/POS Print Spool ({jobs.length})</h2>
              <p>Signed payloads sent to local Print Bridge (:4199)</p>
            </div>
          </div>
          {jobs.slice(0, 8).map((j) => (
            <div key={j.id} className="line" style={{ alignItems: 'center', gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div>
                  <b>{j.documentType}</b> · {j.station ?? 'CASHIER'} ·{' '}
                  <span
                    className={`status ${
                      j.status === 'SENT' ? '' : j.status === 'FAILED' ? 'danger' : 'warn'
                    }`}
                  >
                    {j.status}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: '#8e9bab' }}>
                  {j.lastError ?? j.previewText.split('\n')[2] ?? 'ESC/POS ticket'}
                </div>
              </div>
              {j.status !== 'SENT' ? (
                <button
                  type="button"
                  className="btn"
                  style={{ height: 30, fontSize: 11, flexShrink: 0 }}
                  onClick={() => retryPrint(j.id)}
                >
                  Retry
                </button>
              ) : null}
            </div>
          ))}
        </section>
      </div>
    </ErpShell>
  );
}
