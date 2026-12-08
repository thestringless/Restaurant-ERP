'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import {
  WASTAGE_MANAGER_PIN_THRESHOLD_PAISE,
  WASTAGE_REASONS,
  computeIngredientCostPaise,
  formatINR,
  formatStockQty,
  type IngredientUnit,
  type WastageReason,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { CHART_COLORS, DonutChart, HorizontalMeterChart } from '../../components/Charts';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface IngredientItem {
  id: string;
  sku: string;
  name: string;
  unit: IngredientUnit;
  currentStockBase: number;
  avgCostPerPackPaise: number;
}

interface WastageRow {
  id: string;
  quantityBase: number;
  unitCostPaise: number;
  totalCostPaise: number;
  reason: WastageReason;
  notes: string;
  createdAt: string;
  ingredient: { id: string; sku: string; name: string; unit: IngredientUnit };
  recordedByUser?: { fullName: string };
  approvedByUser?: { fullName: string } | null;
}

export default function WastagePage() {
  const { activeBranchId, user, can } = useAuth();
  const [records, setRecords] = useState<WastageRow[]>([]);
  const [ingredients, setIngredients] = useState<IngredientItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [ingredientId, setIngredientId] = useState('');
  const [quantityBase, setQuantityBase] = useState('500');
  const [reason, setReason] = useState<WastageReason>('SPOILED');
  const [notes, setNotes] = useState('');
  const [managerPin, setManagerPin] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [wRes, iRes] = await Promise.all([
        apiFetch<{ records: WastageRow[] }>('/inventory/wastage'),
        apiFetch<{ ingredients: IngredientItem[] }>('/inventory'),
      ]);
      setRecords(wRes.records);
      setIngredients(iRes.ingredients);
      if (iRes.ingredients.length > 0 && !ingredientId) {
        setIngredientId(iRes.ingredients[0]!.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load wastage ledger.');
    } finally {
      setLoading(false);
    }
  }, [ingredientId]);

  useEffect(() => {
    loadData();
  }, [loadData, activeBranchId]);

  const selectedIng = ingredients.find((i) => i.id === ingredientId);
  const parsedQty = Math.max(1, Number.parseInt(quantityBase || '0', 10) || 1);
  const previewLossPaise = selectedIng
    ? computeIngredientCostPaise(parsedQty, selectedIng.unit, selectedIng.avgCostPerPackPaise)
    : 0;
  const requiresPin =
    previewLossPaise > WASTAGE_MANAGER_PIN_THRESHOLD_PAISE &&
    user?.activeRole !== 'OWNER' &&
    user?.activeRole !== 'BRANCH_MANAGER';

  async function handleRecordWastage(e: React.FormEvent) {
    e.preventDefault();
    if (!ingredientId) return;
    setError(null);
    setBanner(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ record: WastageRow }>('/inventory/wastage', {
        method: 'POST',
        body: JSON.stringify({
          ingredientId,
          quantityBase: parsedQty,
          reason,
          notes: notes.trim(),
          ...(managerPin.trim() ? { managerPin: managerPin.trim() } : {}),
        }),
      });
      setModalOpen(false);
      setNotes('');
      setManagerPin('');
      setBanner(
        `Recorded immutable spoilage (${formatINR(res.record.totalCostPaise)}) for ${res.record.ingredient.sku}.`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record wastage.');
    } finally {
      setSubmitting(false);
    }
  }

  const totalLossPaise = records.reduce((acc, r) => acc + r.totalCostPaise, 0);
  const highValueCount = records.filter(
    (r) => r.totalCostPaise > WASTAGE_MANAGER_PIN_THRESHOLD_PAISE,
  ).length;

  const reasonTotals = new Map<string, { costPaise: number; count: number }>();
  const skuLossTotals = new Map<string, { name: string; costPaise: number; count: number }>();
  for (const r of records) {
    const rc = reasonTotals.get(r.reason) ?? { costPaise: 0, count: 0 };
    rc.costPaise += r.totalCostPaise;
    rc.count += 1;
    reasonTotals.set(r.reason, rc);

    const sc = skuLossTotals.get(r.ingredient.sku) ?? {
      name: r.ingredient.name,
      costPaise: 0,
      count: 0,
    };
    sc.costPaise += r.totalCostPaise;
    sc.count += 1;
    skuLossTotals.set(r.ingredient.sku, sc);
  }

  const wastageReasonSlices = Array.from(reasonTotals.entries())
    .sort((a, b) => b[1].costPaise - a[1].costPaise)
    .map(([rsn, info], idx) => ({
      id: rsn,
      label: rsn.replace(/_/g, ' '),
      value: info.costPaise,
      formattedValue: formatINR(info.costPaise),
      sub: `${info.count} incident${info.count === 1 ? '' : 's'}`,
      color: CHART_COLORS[(idx + 4) % CHART_COLORS.length]!,
    }));

  const topWastedItems = Array.from(skuLossTotals.entries())
    .sort((a, b) => b[1].costPaise - a[1].costPaise)
    .slice(0, 5)
    .map(([sku, info], idx) => ({
      label: info.name,
      value: info.costPaise,
      formattedValue: formatINR(info.costPaise),
      sub: `${sku} · ${info.count} log${info.count === 1 ? '' : 's'}`,
      color: idx === 0 ? '#c63737' : '#e08e24',
    }));

  return (
    <ErpShell breadcrumb="Inventory & Operations · Wastage Management">
      <div className="heading">
        <div>
          <div className="eyebrow">SPOILAGE &amp; WASTAGE CONTROL</div>
          <h1>Wastage &amp; Spoilage Control</h1>
          <p>
            Tracks kitchen spoilage, expiry, and spills with automatic inventory deduction and live
            Manager PIN escalation above ₹1,000.
          </p>
        </div>

        <div className="actions">
          <Link href="/inventory" className="btn">
            Ingredients &amp; BOM
          </Link>
          {can('inventory:adjust') && ingredients.length > 0 ? (
            <button type="button" className="btn primary" onClick={() => setModalOpen(true)}>
              ＋ Record Wastage
            </button>
          ) : null}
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
          <div className="label">Wastage Incidents</div>
          <div className="val">{records.length}</div>
          <div className="sub">Immutable append-only spoilage log</div>
        </div>
        <div className="kpi">
          <div className="label">Total Spoilage Loss</div>
          <div className="val" style={{ color: '#c63d3d' }}>
            {formatINR(totalLossPaise)}
          </div>
          <div className="sub">Valued at Weighted Average Cost</div>
        </div>
        <div className="kpi">
          <div className="label">High-Value Escalations (&gt; ₹1,000)</div>
          <div className="val">{highValueCount}</div>
          <div className="sub">Manager/Owner approved write-offs</div>
        </div>
        <div className="kpi">
          <div className="label">Tracked Raw SKUs</div>
          <div className="val">{ingredients.length}</div>
          <div className="sub">Eligible for spoilage write-off</div>
        </div>
      </div>

      <div className="charts-grid">
        <section className="panel">
          <DonutChart
            title="Spoilage Loss by Reason"
            subtitle="Cost impact grouped by expired, spoiled, spilled & burned batches"
            slices={wastageReasonSlices}
            centerValue={formatINR(totalLossPaise)}
            centerLabel="Total Loss"
            emptyLabel="Zero wastage logged — great kitchen yield!"
          />
        </section>
        <section className="panel">
          <HorizontalMeterChart
            title="Highest-Loss Ingredients"
            subtitle="Top raw SKUs contributing to kitchen spoilage cost"
            items={topWastedItems}
            emptyLabel="Ingredient loss rankings appear once wastage entries are logged."
          />
        </section>
      </div>

      <section className="panel">
        <div className="panel-head" style={{ marginBottom: 12 }}>
          <div>
            <h2 id="wastage-table-heading">Wastage Ledger ({records.length})</h2>
            <p>Each entry automatically deducts branch stock and records an audited write-off</p>
          </div>
        </div>

        {loading ? (
          <p>Loading wastage ledger…</p>
        ) : records.length === 0 ? (
          <p>No spoilage incidents recorded in this branch.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="wastage-table-heading"
            className="table-wrapper"
          >
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Ingredient</th>
                  <th>Reason</th>
                  <th>Quantity Lost</th>
                  <th>Loss Value</th>
                  <th>Notes</th>
                  <th>Recorded / Approved By</th>
                </tr>
              </thead>
              <tbody>
                {records.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">
                      <div>
                        <div className="id">{r.ingredient.sku}</div>
                        <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)' }}>
                          {r.ingredient.name}
                        </div>
                      </div>
                    </th>
                    <td data-label="Reason">
                      <span className="status danger">{r.reason}</span>
                    </td>
                    <td data-label="Quantity Lost">
                      <b>{formatStockQty(r.quantityBase, r.ingredient.unit)}</b>
                    </td>
                    <td data-label="Loss Value">
                      <b style={{ color: '#c63d3d' }}>{formatINR(r.totalCostPaise)}</b>
                    </td>
                    <td data-label="Notes">{r.notes}</td>
                    <td data-label="Recorded / Approved By">
                      <div>
                        <div>{r.recordedByUser?.fullName ?? 'Staff'}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                          {r.approvedByUser ? `Approved: ${r.approvedByUser.fullName}` : r.createdAt.slice(0, 10)}
                        </div>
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
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        eyebrow="INVENTORY WRITE-OFF"
        title="Record Spoilage / Wastage"
        subtitle={`Estimated Cost: ${formatINR(previewLossPaise)} ${
          requiresPin ? '· Manager PIN Override Required (> ₹1,000)' : ''
        }`}
      >
        <form onSubmit={handleRecordWastage}>
          <div className="form-field">
            <label htmlFor="wst-ing">Ingredient</label>
            <select
              id="wst-ing"
              className="input"
              value={ingredientId}
              onChange={(e) => setIngredientId(e.target.value)}
            >
              {ingredients.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} · Available {formatStockQty(i.currentStockBase, i.unit)}
                </option>
              ))}
            </select>
          </div>

          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="wst-qty">
                Quantity Lost ({selectedIng?.unit ?? 'Base'})
              </label>
              <input
                id="wst-qty"
                type="number"
                min={1}
                className="input"
                required
                value={quantityBase}
                onChange={(e) => setQuantityBase(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="wst-reason">Reason</label>
              <select
                id="wst-reason"
                className="input"
                value={reason}
                onChange={(e) => setReason(e.target.value as WastageReason)}
              >
                {WASTAGE_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="wst-notes">Mandatory Spoilage Notes</label>
            <input
              id="wst-notes"
              className="input"
              required
              minLength={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Chiller excursion / burned batch"
            />
          </div>

          {requiresPin ? (
            <div className="form-field" style={{ background: 'var(--amber-soft)', padding: 10, borderRadius: 8 }}>
              <label htmlFor="wst-pin" style={{ color: '#8a5600' }}>
                Manager/Owner PIN Override Required (&gt; ₹1,000 Spoilage Loss)
              </label>
              <input
                id="wst-pin"
                type="password"
                inputMode="numeric"
                maxLength={6}
                required
                className="input"
                value={managerPin}
                onChange={(e) => setManagerPin(e.target.value)}
                placeholder="4-6 digit Branch Manager PIN"
              />
            </div>
          ) : null}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={submitting}>
              {submitting ? 'Recording…' : 'Record Immutable Wastage'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </ErpShell>
  );
}
