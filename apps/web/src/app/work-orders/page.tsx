'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import {
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUSES,
  formatINR,
  rupeesToPaise,
  type WorkOrderPriority,
  type WorkOrderStatus,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { DonutChart } from '../../components/Charts';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface WorkOrderRecord {
  id: string;
  workOrderNumber: string;
  title: string;
  description: string;
  priority: WorkOrderPriority;
  status: WorkOrderStatus;
  externalVendorName: string | null;
  slaDueAt: string;
  completedAt: string | null;
  partsCostPaise: number;
  laborCostPaise: number;
  totalCostPaise: number;
  resolutionNotes: string | null;
  proofRef: string | null;
  equipmentAsset: { id: string; assetCode: string; name: string; status: string } | null;
  createdByUser: { fullName: string };
  assignedToUser: { id: string; fullName: string } | null;
}

interface AssetOption {
  id: string;
  assetCode: string;
  name: string;
}

interface TechOption {
  userId: string;
  fullName: string;
  role: string;
}

export default function WorkOrdersPage() {
  const { activeBranchId } = useAuth();
  const [workOrders, setWorkOrders] = useState<WorkOrderRecord[]>([]);
  const [assets, setAssets] = useState<AssetOption[]>([]);
  const [technicians, setTechnicians] = useState<TechOption[]>([]);
  const [summary, setSummary] = useState({
    totalCount: 0,
    openCount: 0,
    criticalOpenCount: 0,
    totalRepairCostPaise: 0,
  });
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Create ticket modal
  const [createOpen, setCreateOpen] = useState(false);
  const [assetId, setAssetId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<WorkOrderPriority>('HIGH');
  const [assignedToId, setAssignedToId] = useState('');
  const [externalVendor, setExternalVendor] = useState('');
  const [saving, setSaving] = useState(false);

  // Update ticket modal
  const [editWo, setEditWo] = useState<WorkOrderRecord | null>(null);
  const [nextStatus, setNextStatus] = useState<WorkOrderStatus>('IN_PROGRESS');
  const [partsRupees, setPartsRupees] = useState('0');
  const [laborRupees, setLaborRupees] = useState('0');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [proofRef, setProofRef] = useState('');
  const [updating, setUpdating] = useState(false);

  const loadWorkOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = statusFilter !== 'ALL' ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiFetch<{
        workOrders: WorkOrderRecord[];
        assets: AssetOption[];
        technicians: TechOption[];
        summary: {
          totalCount: number;
          openCount: number;
          criticalOpenCount: number;
          totalRepairCostPaise: number;
        };
      }>(`/work-orders${qs}`);
      setWorkOrders(res.workOrders);
      setAssets(res.assets);
      setTechnicians(res.technicians);
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load repair work orders.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadWorkOrders();
  }, [loadWorkOrders, activeBranchId]);

  async function handleCreateWorkOrder(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBanner(null);
    setSaving(true);
    try {
      const res = await apiFetch<{ workOrder: WorkOrderRecord }>('/work-orders', {
        method: 'POST',
        body: JSON.stringify({
          ...(assetId ? { equipmentAssetId: assetId } : {}),
          title: title.trim(),
          description: description.trim(),
          priority,
          ...(assignedToId ? { assignedToUserId: assignedToId } : {}),
          ...(externalVendor.trim() ? { externalVendorName: externalVendor.trim() } : {}),
        }),
      });
      setCreateOpen(false);
      setTitle('');
      setDescription('');
      setExternalVendor('');
      setBanner(
        `Opened Work Order ${res.workOrder.workOrderNumber} (${res.workOrder.priority}, SLA due ${res.workOrder.slaDueAt.slice(0, 16).replace('T', ' ')}).`,
      );
      await loadWorkOrders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create work order.');
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateWorkOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!editWo) return;
    setError(null);
    setBanner(null);
    setUpdating(true);
    try {
      const res = await apiFetch<{ workOrder: WorkOrderRecord }>(`/work-orders/${editWo.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          partsCostPaise: rupeesToPaise(partsRupees || '0'),
          laborCostPaise: rupeesToPaise(laborRupees || '0'),
          ...(resolutionNotes.trim() ? { resolutionNotes: resolutionNotes.trim() } : {}),
          ...(proofRef.trim() ? { proofRef: proofRef.trim() } : {}),
        }),
      });
      setEditWo(null);
      setBanner(
        `Updated Work Order ${res.workOrder.workOrderNumber} → ${res.workOrder.status} (Total Cost: ${formatINR(res.workOrder.totalCostPaise)}).`,
      );
      await loadWorkOrders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update work order.');
    } finally {
      setUpdating(false);
    }
  }

  const priorityDefs = [
    { key: 'CRITICAL', label: 'Critical (4h SLA)', color: '#c63737' },
    { key: 'HIGH', label: 'High Priority', color: '#e08e24' },
    { key: 'MEDIUM', label: 'Medium Priority', color: '#226ed8' },
    { key: 'LOW', label: 'Low Priority', color: '#118a63' },
  ];
  const woPrioritySlices = priorityDefs
    .map((p) => {
      const count = workOrders.filter((w) => w.priority === p.key).length;
      return {
        id: p.key,
        label: p.label,
        value: count,
        formattedValue: `${count} ticket${count === 1 ? '' : 's'}`,
        color: p.color,
      };
    })
    .filter((s) => s.value > 0);

  const woStatusDefs = [
    { key: 'OPEN', label: 'Open', color: '#e08e24' },
    { key: 'ASSIGNED', label: 'Assigned', color: '#226ed8' },
    { key: 'IN_PROGRESS', label: 'In Progress', color: '#6c5ce7' },
    { key: 'AWAITING_PARTS', label: 'Awaiting Parts', color: '#f97316' },
    { key: 'COMPLETED', label: 'Completed', color: '#118a63' },
    { key: 'CANCELLED', label: 'Cancelled', color: '#64748b' },
  ];
  const woStatusSlices = woStatusDefs
    .map((st) => {
      const count = workOrders.filter((w) => w.status === st.key).length;
      return {
        id: st.key,
        label: st.label,
        value: count,
        formattedValue: `${count} ticket${count === 1 ? '' : 's'}`,
        color: st.color,
      };
    })
    .filter((s) => s.value > 0);

  return (
    <ErpShell breadcrumb="Inventory & Operations · Work Orders">
      <div className="heading">
        <div>
          <div className="eyebrow">SLA-TRACKED MAINTENANCE &amp; REPAIR DISPATCH</div>
          <h1>Repair Work Orders</h1>
          <p>
            Assign technician or vendor repair tickets with automatic SLA deadlines (Critical: 4h),
            parts/labor costing, and completion restoration.
          </p>
        </div>

        <div className="actions">
          <Link href="/equipment" className="btn">
            Equipment Assets
          </Link>
          <button type="button" className="btn primary" onClick={() => setCreateOpen(true)}>
            ＋ Open Work Order
          </button>
        </div>
      </div>

      {banner ? (
        <div className="success-box" role="status">
          {banner}
        </div>
      ) : null}
      {error ? <div className="error-box">{error}</div> : null}

      <div className="kpis" style={{ marginBottom: 16 }}>
        <div className="kpi">
          <div className="label">Active Open Tickets</div>
          <div className="val" style={{ color: summary.openCount > 0 ? '#b77400' : '#147a56' }}>
            {summary.openCount}
          </div>
          <div className="sub">Open, Assigned, In-Progress &amp; Parts</div>
        </div>
        <div className="kpi">
          <div className="label">Critical SLA Tickets</div>
          <div className="val" style={{ color: summary.criticalOpenCount > 0 ? '#c63d3d' : '#147a56' }}>
            {summary.criticalOpenCount}
          </div>
          <div className="sub">4-hour SLA resolution window</div>
        </div>
        <div className="kpi">
          <div className="label">Total Repair Cost</div>
          <div className="val">{formatINR(summary.totalRepairCostPaise)}</div>
          <div className="sub">Parts + labor cost logged</div>
        </div>
        <div className="kpi">
          <div className="label">Total Logged Tickets</div>
          <div className="val">{summary.totalCount}</div>
          <div className="sub">Linked to branch equipment ledger</div>
        </div>
      </div>

      <div className="charts-grid">
        <section className="panel">
          <DonutChart
            title="Tickets by Urgency & SLA"
            subtitle="Priority distribution across open and historical repairs"
            slices={woPrioritySlices}
            centerValue={String(workOrders.length)}
            centerLabel="Work Orders"
            emptyLabel="Open a repair ticket to track priority distribution."
          />
        </section>
        <section className="panel">
          <DonutChart
            title="Repair Resolution Pipeline"
            subtitle="Progress from open ticket through parts & completion"
            slices={woStatusSlices}
            centerValue={String(summary.openCount)}
            centerLabel="Open Now"
            emptyLabel="Maintenance queue status appears here."
          />
        </section>
      </div>

      <section className="panel">
        <div className="panel-head" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 id="wo-table-heading">Maintenance Queue ({workOrders.length})</h2>
            <p>Completed repairs restore linked kitchen assets back to OPERATIONAL</p>
          </div>
          <select
            aria-label="Filter work orders by status"
            className="input"
            style={{ width: 190 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="ALL">All Statuses</option>
            {WORK_ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <p>Loading maintenance tickets…</p>
        ) : workOrders.length === 0 ? (
          <p>No work orders matching this filter.</p>
        ) : (
          <div tabIndex={0} role="region" aria-labelledby="wo-table-heading" className="table-wrapper">
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Ticket #</th>
                  <th>Issue &amp; Machine</th>
                  <th>Priority / SLA Due</th>
                  <th>Assignee</th>
                  <th>Parts + Labor</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {workOrders.map((wo) => (
                  <tr key={wo.id}>
                    <th scope="row">
                      <div>
                        <div className="id">{wo.workOrderNumber}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 500 }}>
                          {wo.createdByUser.fullName}
                        </div>
                      </div>
                    </th>
                    <td data-label="Issue & Machine">
                      <div>
                        <b>{wo.title}</b>
                        <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                          {wo.equipmentAsset
                            ? `${wo.equipmentAsset.assetCode} (${wo.equipmentAsset.name})`
                            : 'General Facility'}
                        </div>
                      </div>
                    </td>
                    <td data-label="Priority / SLA Due">
                      <div>
                        <span
                          className={`status ${
                            wo.priority === 'CRITICAL'
                              ? 'danger'
                              : wo.priority === 'HIGH'
                                ? 'warn'
                                : ''
                          }`}
                        >
                          {wo.priority}
                        </span>
                        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>
                          Due {wo.slaDueAt.slice(0, 16).replace('T', ' ')}
                        </div>
                      </div>
                    </td>
                    <td data-label="Assignee">
                      {wo.assignedToUser?.fullName ?? wo.externalVendorName ?? 'Unassigned'}
                    </td>
                    <td data-label="Parts + Labor">
                      <b>{formatINR(wo.totalCostPaise)}</b>
                    </td>
                    <td data-label="Status">
                      <span
                        className={`status ${
                          wo.status === 'OPEN' || wo.status === 'AWAITING_PARTS' ? 'warn' : ''
                        }`}
                      >
                        {wo.status}
                      </span>
                    </td>
                    <td data-label="Action">
                      {wo.status !== 'COMPLETED' && wo.status !== 'CANCELLED' ? (
                        <button
                          type="button"
                          className="btn primary"
                          style={{ height: 28, fontSize: 11 }}
                          onClick={() => {
                            setEditWo(wo);
                            setNextStatus('COMPLETED');
                            setPartsRupees((wo.partsCostPaise / 100).toFixed(2));
                            setLaborRupees((wo.laborCostPaise / 100).toFixed(2));
                            setResolutionNotes(wo.resolutionNotes ?? '');
                            setProofRef(wo.proofRef ?? '');
                          }}
                        >
                          Update / Close
                        </button>
                      ) : (
                        <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                          {wo.proofRef ?? 'Closed'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ModalDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        eyebrow="DISPATCH REPAIR"
        title="Open Maintenance Work Order"
      >
        <form onSubmit={handleCreateWorkOrder}>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="wo-asset">Linked Equipment (Optional)</label>
              <select
                id="wo-asset"
                className="input"
                value={assetId}
                onChange={(e) => setAssetId(e.target.value)}
              >
                <option value="">General Facility</option>
                {assets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetCode} — {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="wo-prio">Priority (Sets SLA Timer)</label>
              <select
                id="wo-prio"
                className="input"
                value={priority}
                onChange={(e) => setPriority(e.target.value as WorkOrderPriority)}
              >
                {WORK_ORDER_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="wo-title">Issue Title</label>
            <input
              id="wo-title"
              className="input"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="form-field">
            <label htmlFor="wo-desc">Detailed Description</label>
            <input
              id="wo-desc"
              className="input"
              required
              minLength={5}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="wo-tech">Assign Internal Staff</label>
              <select
                id="wo-tech"
                className="input"
                value={assignedToId}
                onChange={(e) => setAssignedToId(e.target.value)}
              >
                <option value="">Unassigned / External Vendor</option>
                {technicians.map((t) => (
                  <option key={t.userId} value={t.userId}>
                    {t.fullName} ({t.role})
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="wo-ext">External Service Vendor</label>
              <input
                id="wo-ext"
                className="input"
                value={externalVendor}
                onChange={(e) => setExternalVendor(e.target.value)}
              />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Dispatching…' : 'Open Work Order'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(editWo)}
        onClose={() => setEditWo(null)}
        eyebrow="REPAIR CLOSURE & COST"
        title={editWo ? editWo.workOrderNumber : 'Update Work Order'}
        subtitle={editWo ? editWo.title : ''}
      >
        {editWo ? (
          <form onSubmit={handleUpdateWorkOrder}>
            <div className="form-field">
              <label htmlFor="wo-st">Next Status</label>
              <select
                id="wo-st"
                className="input"
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value as WorkOrderStatus)}
              >
                {WORK_ORDER_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid-2" style={{ gap: 10 }}>
              <div className="form-field">
                <label htmlFor="wo-parts">Spare Parts Cost (₹)</label>
                <input
                  id="wo-parts"
                  className="input"
                  value={partsRupees}
                  onChange={(e) => setPartsRupees(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="wo-labor">Labor / Callout Cost (₹)</label>
                <input
                  id="wo-labor"
                  className="input"
                  value={laborRupees}
                  onChange={(e) => setLaborRupees(e.target.value)}
                />
              </div>
            </div>
            <div className="form-field">
              <label htmlFor="wo-res">Resolution Summary</label>
              <input
                id="wo-res"
                className="input"
                value={resolutionNotes}
                onChange={(e) => setResolutionNotes(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="wo-proof">Photo / Invoice Proof Ref</label>
              <input
                id="wo-proof"
                className="input"
                value={proofRef}
                onChange={(e) => setProofRef(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setEditWo(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={updating}>
                {updating ? 'Saving…' : 'Update Work Order'}
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>
    </ErpShell>
  );
}
