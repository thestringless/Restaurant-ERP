'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_SERVICE_TYPES,
  EQUIPMENT_STATUSES,
  formatINR,
  getIstBusinessDate,
  rupeesToPaise,
  type EquipmentCategory,
  type EquipmentServiceType,
  type EquipmentStatus,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { CHART_COLORS, DonutChart, HorizontalMeterChart } from '../../components/Charts';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface ServiceLogRow {
  id: string;
  serviceType: EquipmentServiceType;
  servicedDate: string;
  vendorOrTechnician: string;
  costPaise: number;
  notes: string;
  nextServiceDueAt: string | null;
}

interface EquipmentAssetRecord {
  id: string;
  assetCode: string;
  name: string;
  category: EquipmentCategory;
  status: EquipmentStatus;
  serialNumber: string | null;
  vendorName: string | null;
  warrantyExpiryDate: string | null;
  amcContractRef: string | null;
  serviceIntervalDays: number;
  lastServicedAt: string | null;
  nextServiceDueAt: string | null;
  serviceLogs: ServiceLogRow[];
  workOrders: Array<{ id: string; workOrderNumber: string; priority: string; status: string }>;
}

export default function EquipmentPage() {
  const { activeBranchId } = useAuth();
  const [assets, setAssets] = useState<EquipmentAssetRecord[]>([]);
  const [summary, setSummary] = useState({
    totalCount: 0,
    operationalCount: 0,
    maintenanceCount: 0,
    totalServiceSpendPaise: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Add asset modal
  const [addOpen, setAddOpen] = useState(false);
  const [assetCode, setAssetCode] = useState('');
  const [assetName, setAssetName] = useState('');
  const [category, setCategory] = useState<EquipmentCategory>('PRESSURE_FRYER');
  const [serialNumber, setSerialNumber] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [amcContractRef, setAmcContractRef] = useState('');
  const [warrantyDate, setWarrantyDate] = useState('');
  const [intervalDays, setIntervalDays] = useState('90');
  const [savingAsset, setSavingAsset] = useState(false);

  // Service modal
  const [svcAsset, setSvcAsset] = useState<EquipmentAssetRecord | null>(null);
  const [serviceType, setServiceType] = useState<EquipmentServiceType>('PREVENTIVE');
  const [servicedDate, setServicedDate] = useState(getIstBusinessDate());
  const [vendorOrTech, setVendorOrTech] = useState('Biju Varghese');
  const [svcCostRupees, setSvcCostRupees] = useState('500');
  const [svcNotes, setSvcNotes] = useState('');
  const [resultingStatus, setResultingStatus] = useState<EquipmentStatus>('OPERATIONAL');
  const [savingSvc, setSavingSvc] = useState(false);

  // Logs drawer modal
  const [historyAsset, setHistoryAsset] = useState<EquipmentAssetRecord | null>(null);

  const loadEquipment = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        assets: EquipmentAssetRecord[];
        summary: {
          totalCount: number;
          operationalCount: number;
          maintenanceCount: number;
          totalServiceSpendPaise: number;
        };
      }>('/equipment');
      setAssets(res.assets);
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load branch equipment assets.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadEquipment();
  }, [loadEquipment, activeBranchId]);

  async function handleCreateAsset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBanner(null);
    setSavingAsset(true);
    try {
      const res = await apiFetch<{ asset: EquipmentAssetRecord }>('/equipment', {
        method: 'POST',
        body: JSON.stringify({
          assetCode: assetCode.trim().toUpperCase(),
          name: assetName.trim(),
          category,
          ...(serialNumber.trim() ? { serialNumber: serialNumber.trim() } : {}),
          ...(vendorName.trim() ? { vendorName: vendorName.trim() } : {}),
          ...(warrantyDate ? { warrantyExpiryDate: warrantyDate } : {}),
          ...(amcContractRef.trim() ? { amcContractRef: amcContractRef.trim() } : {}),
          serviceIntervalDays: Math.max(7, Number.parseInt(intervalDays, 10) || 90),
        }),
      });
      setAddOpen(false);
      setAssetCode('');
      setAssetName('');
      setSerialNumber('');
      setBanner(`Registered kitchen asset ${res.asset.assetCode} — ${res.asset.name}.`);
      await loadEquipment();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register equipment asset.');
    } finally {
      setSavingAsset(false);
    }
  }

  async function handleRecordService(e: React.FormEvent) {
    e.preventDefault();
    if (!svcAsset) return;
    setError(null);
    setBanner(null);
    setSavingSvc(true);
    try {
      const res = await apiFetch<{ asset: { assetCode: string; nextServiceDueAt: string | null } }>(
        `/equipment/${svcAsset.id}/services`,
        {
          method: 'POST',
          body: JSON.stringify({
            serviceType,
            servicedDate,
            vendorOrTechnician: vendorOrTech.trim(),
            costPaise: rupeesToPaise(svcCostRupees || '0'),
            notes: svcNotes.trim(),
            resultingStatus,
          }),
        },
      );
      setSvcAsset(null);
      setSvcNotes('');
      setBanner(
        `Logged immutable service record for ${res.asset.assetCode}. Next PM due: ${
          res.asset.nextServiceDueAt ?? 'Scheduled'
        }.`,
      );
      await loadEquipment();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record equipment service.');
    } finally {
      setSavingSvc(false);
    }
  }

  const equipHealthDefs = [
    { key: 'OPERATIONAL', label: 'Operational', color: '#118a63' },
    { key: 'DEGRADED', label: 'Degraded', color: '#e08e24' },
    { key: 'UNDER_MAINTENANCE', label: 'Under Maintenance', color: '#226ed8' },
    { key: 'OUT_OF_SERVICE', label: 'Out of Service', color: '#c63737' },
    { key: 'RETIRED', label: 'Retired', color: '#64748b' },
  ];
  const equipHealthSlices = equipHealthDefs
    .map((d) => {
      const count = assets.filter((a) => a.status === d.key).length;
      return {
        id: d.key,
        label: d.label,
        value: count,
        formattedValue: `${count} unit${count === 1 ? '' : 's'}`,
        color: d.color,
      };
    })
    .filter((s) => s.value > 0);

  const equipCatCounts = new Map<string, number>();
  for (const a of assets) {
    equipCatCounts.set(a.category, (equipCatCounts.get(a.category) ?? 0) + 1);
  }
  const equipCategoryMeters = Array.from(equipCatCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([cat, count], idx) => ({
      label: cat.replace(/_/g, ' '),
      value: count,
      formattedValue: `${count} asset${count === 1 ? '' : 's'}`,
      color: CHART_COLORS[idx % CHART_COLORS.length]!,
    }));

  return (
    <ErpShell breadcrumb="Inventory & Operations · Equipment Services">
      <div className="heading">
        <div>
          <div className="eyebrow">PREVENTIVE MAINTENANCE, AMCS &amp; SERVICE LOGS</div>
          <h1>Kitchen Equipment &amp; Services</h1>
          <p>
            Track commercial fryers, grills, chillers, hoods, HVAC warranties, AMC contracts, and
            append-only preventive service logs.
          </p>
        </div>

        <div className="actions">
          <Link href="/work-orders" className="btn">
            Repair Work Orders →
          </Link>
          <button type="button" className="btn primary" onClick={() => setAddOpen(true)}>
            ＋ Register Equipment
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
          <div className="label">Total Registered Assets</div>
          <div className="val">{summary.totalCount}</div>
          <div className="sub">Branch kitchen &amp; HVAC assets</div>
        </div>
        <div className="kpi">
          <div className="label">Operational</div>
          <div className="val" style={{ color: '#147a56' }}>
            {summary.operationalCount}
          </div>
          <div className="sub">Healthy production readiness</div>
        </div>
        <div className="kpi">
          <div className="label">Degraded / Maintenance</div>
          <div className="val" style={{ color: summary.maintenanceCount > 0 ? '#c63d3d' : '#147a56' }}>
            {summary.maintenanceCount}
          </div>
          <div className="sub">Active repair / degraded alerts</div>
        </div>
        <div className="kpi">
          <div className="label">Preventive Service Spend</div>
          <div className="val">{formatINR(summary.totalServiceSpendPaise)}</div>
          <div className="sub">AMC &amp; scheduled servicing total</div>
        </div>
      </div>

      <div className="charts-grid">
        <section className="panel">
          <DonutChart
            title="Kitchen Fleet Health"
            subtitle="Live operational readiness of branch equipment"
            slices={equipHealthSlices}
            centerValue={`${summary.operationalCount}/${summary.totalCount}`}
            centerLabel="Ready"
            emptyLabel="Register branch equipment to track operational health."
          />
        </section>
        <section className="panel">
          <HorizontalMeterChart
            title="Registered Assets by Category"
            subtitle="Fryers, grills, chillers, exhaust hoods & HVAC systems"
            items={equipCategoryMeters}
            emptyLabel="Equipment categories populate once machines are registered."
          />
        </section>
      </div>

      <section className="panel">
        <div className="panel-head" style={{ marginBottom: 12 }}>
          <div>
            <h2 id="eq-table-heading">Branch Equipment Register ({assets.length})</h2>
            <p>Preventive service logs are permanently archived and advance next due dates</p>
          </div>
        </div>

        {loading ? (
          <p>Loading branch equipment…</p>
        ) : (
          <div tabIndex={0} role="region" aria-labelledby="eq-table-heading" className="table-wrapper">
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Asset Code &amp; Machine</th>
                  <th>Category</th>
                  <th>AMC / Warranty</th>
                  <th>Last / Next Service</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {assets.map((eq) => (
                  <tr key={eq.id}>
                    <th scope="row">
                      <div>
                        <div className="id">{eq.assetCode}</div>
                        <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)' }}>
                          {eq.name}
                        </div>
                      </div>
                    </th>
                    <td data-label="Category">{eq.category}</td>
                    <td data-label="AMC / Warranty">
                      <span>
                        {eq.amcContractRef ?? 'No AMC'}
                        {eq.warrantyExpiryDate ? ` · War ${eq.warrantyExpiryDate}` : ''}
                      </span>
                    </td>
                    <td data-label="Last / Next Service">
                      <span>
                        {eq.lastServicedAt ?? 'Never'} → Due {eq.nextServiceDueAt ?? 'TBD'}
                      </span>
                    </td>
                    <td data-label="Status">
                      <span
                        className={`status ${
                          eq.status === 'OUT_OF_SERVICE'
                            ? 'danger'
                            : eq.status !== 'OPERATIONAL'
                              ? 'warn'
                              : ''
                        }`}
                      >
                        {eq.status}
                      </span>
                    </td>
                    <td data-label="Actions">
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn primary"
                          style={{ height: 28, fontSize: 11 }}
                          onClick={() => setSvcAsset(eq)}
                        >
                          Log Service
                        </button>
                        <button
                          type="button"
                          className="btn"
                          style={{ height: 28, fontSize: 11 }}
                          onClick={() => setHistoryAsset(eq)}
                        >
                          Logs ({eq.serviceLogs.length})
                        </button>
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
        open={addOpen}
        onClose={() => setAddOpen(false)}
        eyebrow="ASSET REGISTRY"
        title="Register Kitchen Equipment"
      >
        <form onSubmit={handleCreateAsset}>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="eq-code">Asset Code</label>
              <input
                id="eq-code"
                className="input"
                required
                value={assetCode}
                onChange={(e) => setAssetCode(e.target.value.toUpperCase())}
                placeholder="EQ-FRY-02"
              />
            </div>
            <div className="form-field">
              <label htmlFor="eq-cat">Category</label>
              <select
                id="eq-cat"
                className="input"
                value={category}
                onChange={(e) => setCategory(e.target.value as EquipmentCategory)}
              >
                {EQUIPMENT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="eq-name">Machine Name / Model</label>
            <input
              id="eq-name"
              className="input"
              required
              value={assetName}
              onChange={(e) => setAssetName(e.target.value)}
            />
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="eq-serial">Serial Number</label>
              <input
                id="eq-serial"
                className="input"
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="eq-vendor">Vendor / OEM</label>
              <input
                id="eq-vendor"
                className="input"
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
              />
            </div>
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="eq-amc">AMC Contract Ref</label>
              <input
                id="eq-amc"
                className="input"
                value={amcContractRef}
                onChange={(e) => setAmcContractRef(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="eq-war">Warranty Expiry</label>
              <input
                id="eq-war"
                type="date"
                className="input"
                value={warrantyDate}
                onChange={(e) => setWarrantyDate(e.target.value)}
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="eq-int">Service Interval (Days)</label>
            <input
              id="eq-int"
              type="number"
              className="input"
              value={intervalDays}
              onChange={(e) => setIntervalDays(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setAddOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={savingAsset}>
              {savingAsset ? 'Saving…' : 'Register Asset'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(svcAsset)}
        onClose={() => setSvcAsset(null)}
        eyebrow="PREVENTIVE / AMC SERVICE"
        title={svcAsset ? `Log Service · ${svcAsset.assetCode}` : 'Log Service'}
      >
        {svcAsset ? (
          <form onSubmit={handleRecordService}>
            <div className="grid-2" style={{ gap: 10 }}>
              <div className="form-field">
                <label htmlFor="svc-type">Service Type</label>
                <select
                  id="svc-type"
                  className="input"
                  value={serviceType}
                  onChange={(e) => setServiceType(e.target.value as EquipmentServiceType)}
                >
                  {EQUIPMENT_SERVICE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="svc-date">Serviced Date</label>
                <input
                  id="svc-date"
                  type="date"
                  className="input"
                  required
                  value={servicedDate}
                  onChange={(e) => setServicedDate(e.target.value)}
                />
              </div>
            </div>
            <div className="grid-2" style={{ gap: 10 }}>
              <div className="form-field">
                <label htmlFor="svc-tech">Vendor / Technician</label>
                <input
                  id="svc-tech"
                  className="input"
                  required
                  value={vendorOrTech}
                  onChange={(e) => setVendorOrTech(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="svc-cost">Service Cost (₹)</label>
                <input
                  id="svc-cost"
                  className="input"
                  required
                  value={svcCostRupees}
                  onChange={(e) => setSvcCostRupees(e.target.value)}
                />
              </div>
            </div>
            <div className="form-field">
              <label htmlFor="svc-status">Post-Service Status</label>
              <select
                id="svc-status"
                className="input"
                value={resultingStatus}
                onChange={(e) => setResultingStatus(e.target.value as EquipmentStatus)}
              >
                {EQUIPMENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="svc-notes">Inspection Notes</label>
              <input
                id="svc-notes"
                className="input"
                required
                value={svcNotes}
                onChange={(e) => setSvcNotes(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setSvcAsset(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={savingSvc}>
                {savingSvc ? 'Logging…' : 'Save Service Log'}
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>

      <ModalDialog
        open={Boolean(historyAsset)}
        onClose={() => setHistoryAsset(null)}
        eyebrow="SERVICE HISTORY"
        title={historyAsset ? `${historyAsset.assetCode} — ${historyAsset.name}` : 'Logs'}
      >
        {historyAsset ? (
          <div>
            {historyAsset.serviceLogs.length === 0 ? (
              <p>No preventive services logged yet for this machine.</p>
            ) : (
              historyAsset.serviceLogs.map((l) => (
                <div key={l.id} className="line" style={{ flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <b>
                      {l.serviceType} · {l.servicedDate}
                    </b>
                    <b>{formatINR(l.costPaise)}</b>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {l.vendorOrTechnician} — {l.notes}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : null}
      </ModalDialog>
    </ErpShell>
  );
}
