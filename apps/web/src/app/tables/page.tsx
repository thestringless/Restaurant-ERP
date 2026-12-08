'use client';

import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useState } from 'react';
import { formatINR, type TableStatus } from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { useBranchRealtime } from '../../lib/realtime';

interface FloorSection {
  id: string;
  name: string;
}

interface FloorTableItem {
  id: string;
  sectionId: string;
  sectionName: string;
  code: string;
  capacity: number;
  status: TableStatus;
  currentPax: number;
  activeOrderId: string | null;
  activeOrder: {
    id: string;
    orderNumber: string;
    status: string;
    totalPaise: number;
  } | null;
  mergedIntoTableId: string | null;
  seatedAt: string | null;
  dwellMinutes: number;
}

interface OccupancySummary {
  totalTables: number;
  occupiedCount: number;
  vacantCount: number;
  cleaningCount: number;
  reservedCount: number;
  totalCapacity: number;
  activePax: number;
  occupancyPct: number;
}

export default function TablesPage() {
  const router = useRouter();
  const { activeBranchId, can } = useAuth();
  const [sections, setSections] = useState<FloorSection[]>([]);
  const [tables, setTables] = useState<FloorTableItem[]>([]);
  const [summary, setSummary] = useState<OccupancySummary | null>(null);
  const [selectedSection, setSelectedSection] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedTable, setSelectedTable] = useState<FloorTableItem | null>(null);
  const [seatPax, setSeatPax] = useState('4');
  const [transferTargetId, setTransferTargetId] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newCapacity, setNewCapacity] = useState('4');
  const [newSectionId, setNewSectionId] = useState('');

  const loadFloor = useCallback(async () => {
    try {
      const data = await apiFetch<{
        sections: FloorSection[];
        tables: FloorTableItem[];
        summary: OccupancySummary;
      }>('/tables');
      setSections(data.sections);
      setTables(data.tables);
      setSummary(data.summary);
      if (!newSectionId && data.sections[0]) {
        setNewSectionId(data.sections[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load floor plan.');
    } finally {
      setLoading(false);
    }
  }, [newSectionId]);

  useEffect(() => {
    setLoading(true);
    loadFloor();
  }, [loadFloor, activeBranchId]);

  useBranchRealtime(activeBranchId, ['table:updated', 'order:updated', 'order:created'], () => {
    void loadFloor();
  });

  // Keep dwell timers fresh every 30s
  useEffect(() => {
    const timer = setInterval(() => {
      void loadFloor();
    }, 30_000);
    return () => clearInterval(timer);
  }, [loadFloor]);

  const vacantTargets = tables.filter(
    (t) => t.status === 'VACANT' && t.id !== selectedTable?.id && !t.mergedIntoTableId,
  );

  async function handleSeat(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTable) return;
    setActionError(null);
    try {
      await apiFetch(`/tables/${selectedTable.id}/seat`, {
        method: 'POST',
        body: JSON.stringify({ pax: Number(seatPax) || 2 }),
      });
      setSelectedTable(null);
      await loadFloor();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to seat table.');
    }
  }

  async function handleStatusChange(nextStatus: TableStatus) {
    if (!selectedTable) return;
    setActionError(null);
    try {
      await apiFetch(`/tables/${selectedTable.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setSelectedTable(null);
      await loadFloor();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update table status.');
    }
  }

  async function handleTransfer() {
    if (!selectedTable || !transferTargetId) return;
    setActionError(null);
    try {
      await apiFetch('/tables/transfer', {
        method: 'POST',
        body: JSON.stringify({ fromTableId: selectedTable.id, toTableId: transferTargetId }),
      });
      setSelectedTable(null);
      setTransferTargetId('');
      await loadFloor();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to transfer table.');
    }
  }

  async function handleMerge() {
    if (!selectedTable || !transferTargetId) return;
    setActionError(null);
    try {
      await apiFetch('/tables/merge', {
        method: 'POST',
        body: JSON.stringify({ primaryTableId: selectedTable.id, secondaryTableId: transferTargetId }),
      });
      setSelectedTable(null);
      setTransferTargetId('');
      await loadFloor();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to merge tables.');
    }
  }

  async function handleAddTable(e: React.FormEvent) {
    e.preventDefault();
    setActionError(null);
    try {
      await apiFetch('/tables', {
        method: 'POST',
        body: JSON.stringify({
          sectionId: newSectionId,
          code: newCode,
          capacity: Number(newCapacity) || 4,
        }),
      });
      setNewCode('');
      setAddOpen(false);
      await loadFloor();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create table.');
    }
  }

  const visibleTables = tables.filter(
    (t) => selectedSection === 'ALL' || t.sectionId === selectedSection,
  );

  return (
    <ErpShell breadcrumb="Table Management">
      <div className="heading">
        <div>
          <div className="eyebrow">REAL-TIME FLOOR OCCUPANCY</div>
          <h1>Tables &amp; Floor Plan</h1>
          <p>
            Track live seat occupancy, dwell timers, pax counts, table transfers, merges, and open
            orders.
          </p>
        </div>

        <div className="actions">
          <button type="button" className="btn" onClick={() => loadFloor()}>
            Refresh
          </button>
          {can('table:manage') ? (
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                setActionError(null);
                setAddOpen(true);
              }}
            >
              ＋ Add table
            </button>
          ) : null}
        </div>
      </div>

      {error ? <div className="error-box">{error}</div> : null}

      {summary ? (
        <div className="cards">
          <div className="card">
            <div className="card-top">
              <span>Occupancy rate</span>
              <span className="ico">◫</span>
            </div>
            <div className="value">{summary.occupancyPct}%</div>
            <span className="detail" style={{ marginLeft: 0 }}>
              {summary.occupiedCount} of {summary.totalTables} tables occupied
            </span>
          </div>
          <div className="card">
            <div className="card-top">
              <span>Active covers (Pax)</span>
              <span className="ico violet">♙</span>
            </div>
            <div className="value">{summary.activePax}</div>
            <span className="detail" style={{ marginLeft: 0 }}>
              of {summary.totalCapacity} total seats
            </span>
          </div>
          <div className="card">
            <div className="card-top">
              <span>Vacant tables</span>
              <span className="ico green">✓</span>
            </div>
            <div className="value">{summary.vacantCount}</div>
            <span className="detail" style={{ marginLeft: 0 }}>
              Ready to seat guests
            </span>
          </div>
          <div className="card">
            <div className="card-top">
              <span>Cleaning / Reserved</span>
              <span className="ico amber">◷</span>
            </div>
            <div className="value">
              {summary.cleaningCount} / {summary.reservedCount}
            </div>
            <span className="detail" style={{ marginLeft: 0 }}>
              Turnover queue
            </span>
          </div>
        </div>
      ) : null}

      <div className="cc-tablist" role="tablist" aria-label="Floor sections">
        <button
          type="button"
          role="tab"
          aria-selected={selectedSection === 'ALL'}
          onClick={(e) => {
            e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            setSelectedSection('ALL');
          }}
        >
          All Sections ({tables.length})
        </button>
        {sections.map((sec) => (
          <button
            key={sec.id}
            type="button"
            role="tab"
            aria-selected={selectedSection === sec.id}
            onClick={(e) => {
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              setSelectedSection(sec.id);
            }}
          >
            {sec.name}
          </button>
        ))}
      </div>

      {loading ? (
        <section className="panel">Loading floor layout…</section>
      ) : (
        <div className="floor-grid">
          {visibleTables.map((table) => (
            <button
              key={table.id}
              type="button"
              className={`table-tile st-${table.status}`}
              onClick={() => {
                setActionError(null);
                setSeatPax(String(Math.min(table.capacity, 4)));
                setTransferTargetId('');
                setSelectedTable(table);
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                <strong style={{ fontFamily: 'var(--font-manrope)', fontSize: 17 }}>
                  {table.code}
                </strong>
                <span
                  className={`status ${
                    table.status === 'VACANT'
                      ? ''
                      : table.status === 'KOT_SENT'
                        ? 'info'
                        : 'warn'
                  }`}
                >
                  {table.status.replace('_', ' ')}
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: '#7c8b9e' }}>
                {table.sectionName} · {table.capacity} seats
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  width: '100%',
                  marginTop: 4,
                  fontSize: 12,
                }}
              >
                <span>
                  {table.currentPax > 0 ? `Pax: ${table.currentPax}` : 'Available'}
                  {table.mergedIntoTableId ? ' (Merged)' : ''}
                </span>
                <b>
                  {table.activeOrder
                    ? formatINR(table.activeOrder.totalPaise)
                    : table.dwellMinutes > 0
                      ? `${table.dwellMinutes}m`
                      : ''}
                </b>
              </div>
              {table.activeOrder ? (
                <div className="mono" style={{ color: '#2676c5' }}>
                  {table.activeOrder.orderNumber} · {table.dwellMinutes}m
                </div>
              ) : null}
            </button>
          ))}
        </div>
      )}

      <ModalDialog
        open={Boolean(selectedTable)}
        onClose={() => setSelectedTable(null)}
        eyebrow={selectedTable?.sectionName ?? 'TABLE'}
        title={selectedTable ? `Table ${selectedTable.code}` : 'Table'}
        subtitle={
          selectedTable
            ? `Status: ${selectedTable.status} · Capacity: ${selectedTable.capacity} seats`
            : undefined
        }
      >
        {actionError ? <div className="error-box">{actionError}</div> : null}

        {selectedTable?.status === 'VACANT' || selectedTable?.status === 'RESERVED' ? (
          <div>
            <form onSubmit={handleSeat} style={{ marginBottom: 14 }}>
              <div className="form-field">
                <label htmlFor="seat-pax">Party size (Pax)</label>
                <input
                  id="seat-pax"
                  type="number"
                  min="1"
                  max="30"
                  required
                  className="input"
                  value={seatPax}
                  onChange={(e) => setSeatPax(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="submit" className="btn primary" style={{ flex: 1 }}>
                  Seat Guests
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1 }}
                  onClick={() => router.push(`/pos?tableId=${selectedTable.id}`)}
                >
                  Open POS Order →
                </button>
              </div>
            </form>
            {selectedTable.status === 'VACANT' ? (
              <button
                type="button"
                className="btn"
                style={{ width: '100%' }}
                onClick={() => handleStatusChange('RESERVED')}
              >
                Mark as Reserved
              </button>
            ) : (
              <button
                type="button"
                className="btn"
                style={{ width: '100%' }}
                onClick={() => handleStatusChange('VACANT')}
              >
                Release Reservation
              </button>
            )}
          </div>
        ) : selectedTable ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {selectedTable.activeOrder ? (
              <div className="success-box" style={{ marginBottom: 0 }}>
                Active order <b>{selectedTable.activeOrder.orderNumber}</b> ·{' '}
                {formatINR(selectedTable.activeOrder.totalPaise)} · Seated{' '}
                {selectedTable.dwellMinutes} min ago
              </div>
            ) : null}

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn primary"
                style={{ flex: 1 }}
                onClick={() => {
                  if (selectedTable.activeOrderId) {
                    router.push(`/pos?orderId=${selectedTable.activeOrderId}`);
                  } else {
                    router.push(`/pos?tableId=${selectedTable.id}`);
                  }
                }}
              >
                {selectedTable.activeOrderId ? 'Add Items (Add-on KOT) →' : 'Take Order in POS →'}
              </button>
            </div>

            {vacantTargets.length > 0 ? (
              <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                <div className="form-field" style={{ marginBottom: 8 }}>
                  <label htmlFor="target-table">Transfer or Merge with Vacant Table</label>
                  <select
                    id="target-table"
                    className="input"
                    value={transferTargetId}
                    onChange={(e) => setTransferTargetId(e.target.value)}
                  >
                    <option value="">Choose vacant table…</option>
                    {vacantTargets.map((vt) => (
                      <option key={vt.id} value={vt.id}>
                        {vt.code} ({vt.sectionName}, {vt.capacity} seats)
                      </option>
                    ))}
                  </select>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ flex: 1 }}
                    disabled={!transferTargetId}
                    onClick={handleTransfer}
                  >
                    Transfer Table
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ flex: 1 }}
                    disabled={!transferTargetId}
                    onClick={handleMerge}
                  >
                    Merge Table
                  </button>
                </div>
              </div>
            ) : null}

            <div style={{ display: 'flex', gap: 8, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              {selectedTable.status !== 'CLEANING' ? (
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1 }}
                  onClick={() => handleStatusChange('CLEANING')}
                >
                  Mark Cleaning
                </button>
              ) : null}
              <button
                type="button"
                className="btn"
                style={{ flex: 1 }}
                onClick={() => handleStatusChange('VACANT')}
              >
                Mark Vacant
              </button>
            </div>
          </div>
        ) : null}
      </ModalDialog>

      <ModalDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        eyebrow="FLOOR SETUP"
        title="Add floor table"
      >
        {actionError ? <div className="error-box">{actionError}</div> : null}
        <form onSubmit={handleAddTable}>
          <div className="form-field">
            <label htmlFor="tbl-section">Floor Section</label>
            <select
              id="tbl-section"
              className="input"
              value={newSectionId}
              onChange={(e) => setNewSectionId(e.target.value)}
            >
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-field">
              <label htmlFor="tbl-code">Table Code</label>
              <input
                id="tbl-code"
                className="input"
                required
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                placeholder="T-05"
              />
            </div>
            <div className="form-field">
              <label htmlFor="tbl-cap">Seat Capacity</label>
              <input
                id="tbl-cap"
                type="number"
                min="1"
                max="24"
                required
                className="input"
                value={newCapacity}
                onChange={(e) => setNewCapacity(e.target.value)}
              />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setAddOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary">
              Create Table
            </button>
          </div>
        </form>
      </ModalDialog>
    </ErpShell>
  );
}
