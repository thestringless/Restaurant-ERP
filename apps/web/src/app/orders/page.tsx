'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import { formatINR } from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { ErpShell } from '../../components/ErpShell';
import { EmptyState, TableSkeleton } from '../../components/UiHelpers';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface OrderRecord {
  id: string;
  orderNumber: string;
  channel: string;
  status: string;
  tableCode: string | null;
  pax: number | null;
  customerName: string | null;
  maskedCustomerPhone: string | null;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  createdBy: string;
  createdAt: string;
  items: Array<{
    id: string;
    itemName: string;
    variantName: string | null;
    kitchenStation: string;
    quantity: number;
    lineSubtotalPaise: number;
    isVoided: boolean;
  }>;
  kotTickets: Array<{
    id: string;
    kotNumber: string;
    station: string;
    status: string;
    isAddon: boolean;
  }>;
}

export default function OrdersPage() {
  const { activeBranchId } = useAuth();
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [filterMode, setFilterMode] = useState<'ALL' | 'ACTIVE' | 'COMPLETED'>('ALL');
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [loading, setLoading] = useState(true);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const qs =
        filterMode === 'ACTIVE'
          ? '?activeOnly=true'
          : filterMode === 'COMPLETED'
            ? '?status=COMPLETED'
            : '';
      const res = await apiFetch<{ orders: OrderRecord[] }>(`/orders${qs}`);
      setOrders(res.orders);
    } finally {
      setLoading(false);
    }
  }, [filterMode]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders, activeBranchId]);

  return (
    <ErpShell breadcrumb="Order Management">
      <div className="heading">
        <div>
          <div className="eyebrow">UNIFIED ORDER REGISTER</div>
          <h1>Order Management</h1>
          <p>
            Inspect live and completed branch orders, KOT station splits, and append add-on items.
          </p>
        </div>

        <div className="actions">
          <Link href="/pos" className="btn primary">
            ＋ New POS Order
          </Link>
        </div>
      </div>

      <div className="cc-tablist" role="tablist" aria-label="Order filter">
        {(
          [
            ['ALL', 'All Orders'],
            ['ACTIVE', 'Active Open Orders'],
            ['COMPLETED', 'Completed'],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            role="tab"
            aria-selected={filterMode === val}
            onClick={(e) => {
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              setFilterMode(val);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <section className="panel">
        <h2 id="orders-table-heading" className="visually-hidden">
          Branch Orders ({orders.length})
        </h2>
        {loading ? (
          <TableSkeleton rows={6} label="Loading branch orders" />
        ) : orders.length === 0 ? (
          <EmptyState
            icon="◫"
            title="No orders in this filter"
            description="New POS counter, floor dine-in, and Zomato/Swiggy orders will appear here live."
          />
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="orders-table-heading"
            className="table-wrapper"
          >
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th scope="col">Order #</th>
                  <th scope="col">Channel / Table</th>
                  <th scope="col">Guest</th>
                  <th scope="col">KOTs</th>
                  <th scope="col">Total (incl. GST)</th>
                  <th scope="col">Status</th>
                  <th scope="col">Time</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <th scope="row" className="id">
                      {o.orderNumber}
                    </th>
                    <td data-label="Channel / Table">
                      {o.channel}
                      {o.tableCode ? ` (${o.tableCode})` : ''}
                    </td>
                    <td data-label="Guest">
                      {o.customerName ?? 'Guest'}
                      {o.maskedCustomerPhone ? ` · ${o.maskedCustomerPhone}` : ''}
                    </td>
                    <td data-label="KOTs">{o.kotTickets.length} KOTs</td>
                    <td data-label="Total (incl. GST)">
                      <b>{formatINR(o.totalPaise)}</b>
                    </td>
                    <td data-label="Status">
                      <span
                        className={`status ${
                          o.status === 'COMPLETED'
                            ? ''
                            : o.status === 'CANCELLED'
                              ? 'danger'
                              : o.status === 'READY'
                                ? 'info'
                                : 'warn'
                        }`}
                      >
                        {o.status}
                      </span>
                    </td>
                    <td data-label="Time">{new Date(o.createdAt).toLocaleTimeString()}</td>
                    <td data-label="Actions">
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn"
                          style={{ minBlockSize: 30, fontSize: 11 }}
                          aria-label={`View details for ${o.orderNumber}`}
                          onClick={() => setSelectedOrder(o)}
                        >
                          Details
                        </button>
                        {o.status !== 'COMPLETED' && o.status !== 'CANCELLED' ? (
                          <Link
                            href={`/pos?orderId=${o.id}`}
                            className="btn primary"
                            style={{ minBlockSize: 30, fontSize: 11 }}
                          >
                            ＋ Add-on
                          </Link>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ModalDialog
        open={Boolean(selectedOrder)}
        onClose={() => setSelectedOrder(null)}
        eyebrow={selectedOrder?.channel ?? 'ORDER'}
        title={selectedOrder ? `Order ${selectedOrder.orderNumber}` : 'Order'}
        subtitle={
          selectedOrder
            ? `Created by ${selectedOrder.createdBy} · Status: ${selectedOrder.status}`
            : undefined
        }
        maxWidthPx={560}
      >
        {selectedOrder ? (
          <div>
            <div style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 12 }}>Line Items</strong>
              {selectedOrder.items.map((item) => (
                <div
                  key={item.id}
                  className="line"
                  style={{ opacity: item.isVoided ? 0.5 : 1 }}
                >
                  <span style={{ textDecoration: item.isVoided ? 'line-through' : 'none' }}>
                    {item.quantity}× {item.itemName}
                    {item.variantName ? ` (${item.variantName})` : ''} [{item.kitchenStation}]
                  </span>
                  <b>{formatINR(item.lineSubtotalPaise)}</b>
                </div>
              ))}
            </div>

            <div style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 12 }}>Kitchen Tickets</strong>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {selectedOrder.kotTickets.map((k) => (
                  <span key={k.id} className="status info">
                    {k.kotNumber} ({k.station}: {k.status}
                    {k.isAddon ? ', Add-on' : ''})
                  </span>
                ))}
              </div>
            </div>

            <div className="line">
              <span>Subtotal</span>
              <b>{formatINR(selectedOrder.subtotalPaise)}</b>
            </div>
            <div className="line">
              <span>GST</span>
              <b>{formatINR(selectedOrder.taxPaise)}</b>
            </div>
            <div className="line profit">
              <span>Total</span>
              <b>{formatINR(selectedOrder.totalPaise)}</b>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </ErpShell>
  );
}
