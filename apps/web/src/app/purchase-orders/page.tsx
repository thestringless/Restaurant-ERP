'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ABAC_THRESHOLDS,
  calculateGstBreakdown,
  computeIngredientCostPaise,
  formatINR,
  formatStockQty,
  getIstBusinessDate,
  rupeesToPaise,
  type IngredientUnit,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface SupplierRecord {
  id: string;
  code: string;
  name: string;
  contactName: string | null;
  maskedPhone: string | null;
  email: string | null;
  gstin: string | null;
  stateCode: string;
  paymentTermsDays: number;
}

interface IngredientOption {
  id: string;
  sku: string;
  name: string;
  unit: IngredientUnit;
  avgCostPerPackPaise: number;
  gstRateBps: number;
}

interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  status: string;
  isInterState: boolean;
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  expectedDeliveryDate: string | null;
  createdAt: string;
  supplier: { id: string; code: string; name: string; gstin: string | null };
  createdByUser: { fullName: string };
  approvedByUser: { fullName: string } | null;
  items: Array<{
    id: string;
    ingredientId: string;
    orderedQtyBase: number;
    receivedQtyBase: number;
    unitCostPerPackPaise: number;
    gstRateBps: number;
    lineSubtotalPaise: number;
    ingredient: { id: string; sku: string; name: string; unit: IngredientUnit };
  }>;
}

interface GrnRecord {
  id: string;
  grnNumber: string;
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  supplierInvoiceTotalPaise: number;
  computedGrnTotalPaise: number;
  variancePaise: number;
  matchStatus: string;
  receivedAt: string;
  purchaseOrder: { poNumber: string };
  supplier: { code: string; name: string };
  receivedByUser: { fullName: string };
}

interface PoDraftLine {
  id: string;
  ingredientId: string;
  orderedQtyBase: number;
  unitCostRupees: string;
  gstRateBps: number;
}

interface GrnDraftLine {
  purchaseOrderItemId: string;
  sku: string;
  name: string;
  unit: IngredientUnit;
  remainingQtyBase: number;
  receivedQtyBase: number;
  unitCostRupees: string;
  gstRateBps: number;
  batchNumber: string;
}

export default function PurchaseOrdersPage() {
  const { activeBranchId, can } = useAuth();
  const [activeTab, setActiveTab] = useState<'POS' | 'GRNS' | 'SUPPLIERS'>('POS');
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [ingredients, setIngredients] = useState<IngredientOption[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRecord[]>([]);
  const [grns, setGrns] = useState<GrnRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Add Supplier modal
  const [supModalOpen, setSupModalOpen] = useState(false);
  const [supCode, setSupCode] = useState('');
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supGstin, setSupGstin] = useState('');
  const [supTerms, setSupTerms] = useState('15');
  const [savingSup, setSavingSup] = useState(false);

  // Create PO modal
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poDeliveryDate, setPoDeliveryDate] = useState(getIstBusinessDate());
  const [poInterState, setPoInterState] = useState(false);
  const [poNotes, setPoNotes] = useState('');
  const [poLines, setPoLines] = useState<PoDraftLine[]>([]);
  const [savingPo, setSavingPo] = useState(false);

  // Approve PO modal
  const [reviewPo, setReviewPo] = useState<PurchaseOrderRecord | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'APPROVED' | 'CANCELLED'>('APPROVED');
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewTotp, setReviewTotp] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  // Receive GRN modal
  const [grnPo, setGrnPo] = useState<PurchaseOrderRecord | null>(null);
  const [grnInvNo, setGrnInvNo] = useState('');
  const [grnInvDate, setGrnInvDate] = useState(getIstBusinessDate());
  const [grnInvTotalRupees, setGrnInvTotalRupees] = useState('0');
  const [grnLines, setGrnLines] = useState<GrnDraftLine[]>([]);
  const [savingGrn, setSavingGrn] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [supRes, invRes, poRes, grnRes] = await Promise.all([
        apiFetch<{ suppliers: SupplierRecord[] }>('/procurement/suppliers'),
        apiFetch<{ ingredients: IngredientOption[] }>('/inventory'),
        apiFetch<{ purchaseOrders: PurchaseOrderRecord[] }>('/procurement/purchase-orders'),
        apiFetch<{ grns: GrnRecord[] }>('/procurement/grns'),
      ]);
      setSuppliers(supRes.suppliers);
      setIngredients(invRes.ingredients);
      setPurchaseOrders(poRes.purchaseOrders);
      setGrns(grnRes.grns);
      if (supRes.suppliers.length > 0 && !poSupplierId) {
        setPoSupplierId(supRes.suppliers[0]!.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load procurement data.');
    } finally {
      setLoading(false);
    }
  }, [poSupplierId]);

  useEffect(() => {
    loadAll();
  }, [loadAll, activeBranchId]);

  function openCreatePoModal() {
    if (ingredients.length > 0) {
      const first = ingredients[0]!;
      setPoLines([
        {
          id: `po-line-${Date.now()}`,
          ingredientId: first.id,
          orderedQtyBase: first.unit === 'PIECE' ? 50 : 10_000,
          unitCostRupees: (first.avgCostPerPackPaise / 100).toFixed(2),
          gstRateBps: first.gstRateBps,
        },
      ]);
    }
    setPoModalOpen(true);
  }

  function openReceiveGrnModal(po: PurchaseOrderRecord) {
    const pendingItems = po.items.filter((i) => i.orderedQtyBase - i.receivedQtyBase > 0);
    const drafts: GrnDraftLine[] = pendingItems.map((i) => ({
      purchaseOrderItemId: i.id,
      sku: i.ingredient.sku,
      name: i.ingredient.name,
      unit: i.ingredient.unit,
      remainingQtyBase: i.orderedQtyBase - i.receivedQtyBase,
      receivedQtyBase: i.orderedQtyBase - i.receivedQtyBase,
      unitCostRupees: (i.unitCostPerPackPaise / 100).toFixed(2),
      gstRateBps: i.gstRateBps,
      batchNumber: '',
    }));

    const expectedTotalPaise = drafts.reduce((acc, d) => {
      let cost = 0;
      try {
        cost = rupeesToPaise(d.unitCostRupees);
      } catch {
        cost = 0;
      }
      const sub = computeIngredientCostPaise(d.receivedQtyBase, d.unit, cost);
      return (
        acc +
        calculateGstBreakdown({
          taxablePaise: sub,
          gstRateBps: d.gstRateBps,
          isInterState: po.isInterState,
          roundToNearestRupee: false,
        }).grandTotalPaise
      );
    }, 0);

    setGrnPo(po);
    setGrnLines(drafts);
    setGrnInvNo('');
    setGrnInvTotalRupees((expectedTotalPaise / 100).toFixed(2));
  }

  const ingMap = new Map(ingredients.map((i) => [i.id, i]));
  const previewPoTotalPaise = poLines.reduce((acc, line) => {
    const ing = ingMap.get(line.ingredientId);
    if (!ing) return acc;
    let unitCostPaise = 0;
    try {
      unitCostPaise = rupeesToPaise(line.unitCostRupees || '0');
    } catch {
      unitCostPaise = 0;
    }
    const sub = computeIngredientCostPaise(Math.max(1, line.orderedQtyBase), ing.unit, unitCostPaise);
    return (
      acc +
      calculateGstBreakdown({
        taxablePaise: sub,
        gstRateBps: line.gstRateBps,
        isInterState: poInterState,
        roundToNearestRupee: false,
      }).grandTotalPaise
    );
  }, 0);

  const previewGrnComputedPaise = grnPo
    ? grnLines.reduce((acc, line) => {
        let unitCost = 0;
        try {
          unitCost = rupeesToPaise(line.unitCostRupees || '0');
        } catch {
          unitCost = 0;
        }
        const sub = computeIngredientCostPaise(Math.max(1, line.receivedQtyBase), line.unit, unitCost);
        return (
          acc +
          calculateGstBreakdown({
            taxablePaise: sub,
            gstRateBps: line.gstRateBps,
            isInterState: grnPo.isInterState,
            roundToNearestRupee: false,
          }).grandTotalPaise
        );
      }, 0)
    : 0;

  let previewGrnInvoicePaise = 0;
  try {
    previewGrnInvoicePaise = rupeesToPaise(grnInvTotalRupees || '0');
  } catch {
    previewGrnInvoicePaise = 0;
  }

  async function handleAddSupplier(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBanner(null);
    setSavingSup(true);
    try {
      const res = await apiFetch<{ supplier: SupplierRecord }>('/procurement/suppliers', {
        method: 'POST',
        body: JSON.stringify({
          code: supCode.trim().toUpperCase(),
          name: supName.trim(),
          ...(supContact.trim() ? { contactName: supContact.trim() } : {}),
          phone: supPhone.trim(),
          ...(supGstin.trim() ? { gstin: supGstin.trim().toUpperCase() } : {}),
          paymentTermsDays: Number.parseInt(supTerms, 10) || 15,
        }),
      });
      setSupModalOpen(false);
      setSupCode('');
      setSupName('');
      setSupContact('');
      setSupPhone('');
      setSupGstin('');
      setBanner(`Registered supplier ${res.supplier.code} — ${res.supplier.name}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register supplier.');
    } finally {
      setSavingSup(false);
    }
  }

  async function handleCreatePo(e: React.FormEvent) {
    e.preventDefault();
    if (!poSupplierId || poLines.length === 0) return;
    setError(null);
    setBanner(null);
    setSavingPo(true);
    try {
      const res = await apiFetch<{ purchaseOrder: PurchaseOrderRecord }>(
        '/procurement/purchase-orders',
        {
          method: 'POST',
          body: JSON.stringify({
            supplierId: poSupplierId,
            expectedDeliveryDate: poDeliveryDate || undefined,
            isInterState: poInterState,
            ...(poNotes.trim() ? { notes: poNotes.trim() } : {}),
            submitForApproval: true,
            items: poLines.map((l) => ({
              ingredientId: l.ingredientId,
              orderedQtyBase: Math.max(1, l.orderedQtyBase),
              unitCostPerPackPaise: rupeesToPaise(l.unitCostRupees || '0'),
              gstRateBps: l.gstRateBps,
            })),
          }),
        },
      );
      setPoModalOpen(false);
      setPoNotes('');
      setBanner(
        `Created Purchase Order ${res.purchaseOrder.poNumber} (${formatINR(res.purchaseOrder.totalPaise)}).`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create purchase order.');
    } finally {
      setSavingPo(false);
    }
  }

  async function handleReviewPo(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewPo) return;
    setError(null);
    setBanner(null);
    setSubmittingReview(true);
    try {
      const res = await apiFetch<{ purchaseOrder: PurchaseOrderRecord }>(
        `/procurement/purchase-orders/${reviewPo.id}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision: reviewDecision,
            ...(reviewNotes.trim() ? { notes: reviewNotes.trim() } : {}),
            ...(reviewTotp.trim() ? { totpCode: reviewTotp.trim() } : {}),
          }),
        },
      );
      setReviewPo(null);
      setReviewNotes('');
      setReviewTotp('');
      setBanner(
        `Purchase Order ${res.purchaseOrder.poNumber} updated to ${res.purchaseOrder.status}.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to review purchase order.');
    } finally {
      setSubmittingReview(false);
    }
  }

  async function handleReceiveGrn(e: React.FormEvent) {
    e.preventDefault();
    if (!grnPo || grnLines.length === 0) return;
    setError(null);
    setBanner(null);
    setSavingGrn(true);
    try {
      const res = await apiFetch<{ grn: GrnRecord }>('/procurement/grns', {
        method: 'POST',
        body: JSON.stringify({
          purchaseOrderId: grnPo.id,
          supplierInvoiceNumber: grnInvNo.trim(),
          supplierInvoiceDate: grnInvDate,
          supplierInvoiceTotalPaise: rupeesToPaise(grnInvTotalRupees || '0'),
          items: grnLines.map((l) => ({
            purchaseOrderItemId: l.purchaseOrderItemId,
            receivedQtyBase: Math.max(1, l.receivedQtyBase),
            unitCostPerPackPaise: rupeesToPaise(l.unitCostRupees || '0'),
            ...(l.batchNumber.trim() ? { batchNumber: l.batchNumber.trim() } : {}),
          })),
        }),
      });
      setGrnPo(null);
      setBanner(
        `Posted ${res.grn.grnNumber} (${res.grn.matchStatus}). Weighted Average Cost & inventory updated.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to post GRN.');
    } finally {
      setSavingGrn(false);
    }
  }

  const pendingApprovals = purchaseOrders.filter((p) => p.status === 'PENDING_APPROVAL').length;
  const readyForGrn = purchaseOrders.filter(
    (p) => p.status === 'APPROVED' || p.status === 'PARTIALLY_RECEIVED',
  ).length;
  const varianceFlags = grns.filter((g) => g.matchStatus === 'VARIANCE_FLAGGED').length;

  return (
    <ErpShell breadcrumb="Inventory & Operations · Purchase Orders">
      <div className="heading">
        <div>
          <div className="eyebrow">PROCUREMENT &amp; 3-WAY GRN MATCHING</div>
          <h1>Purchase Orders, GRN &amp; Suppliers</h1>
          <p>
            Managers approve up to ₹25,000; higher totals enforce Owner MFA step-up. GRNs
            recalculate Weighted Average Cost and verify supplier invoices.
          </p>
        </div>

        <div className="actions">
          <Link href="/inventory" className="btn">
            Ingredients &amp; BOM
          </Link>
          {can('po:create') ? (
            <>
              <button type="button" className="btn" onClick={() => setSupModalOpen(true)}>
                ＋ Add Supplier
              </button>
              <button type="button" className="btn primary" onClick={openCreatePoModal}>
                ＋ Raise Purchase Order
              </button>
            </>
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
          <div className="label">Pending Approval POs</div>
          <div className="val" style={{ color: pendingApprovals > 0 ? '#b77400' : '#1b2638' }}>
            {pendingApprovals}
          </div>
          <div className="sub">Awaiting Manager / Owner sign-off</div>
        </div>
        <div className="kpi">
          <div className="label">Approved Awaiting GRN</div>
          <div className="val" style={{ color: '#147a56' }}>
            {readyForGrn}
          </div>
          <div className="sub">Ready for receiving bay inspection</div>
        </div>
        <div className="kpi">
          <div className="label">3-Way Match Variances</div>
          <div className="val" style={{ color: varianceFlags > 0 ? '#c63d3d' : '#147a56' }}>
            {varianceFlags}
          </div>
          <div className="sub">Supplier bill vs PO &amp; GRN totals</div>
        </div>
        <div className="kpi">
          <div className="label">Approved Branch Suppliers</div>
          <div className="val">{suppliers.length}</div>
          <div className="sub">Masked phone &amp; GSTIN verified</div>
        </div>
      </div>

      <div className="cc-tablist" role="tablist" aria-label="Procurement sections">
        {(
          [
            ['POS', 'Purchase Orders'],
            ['GRNS', 'GRN & 3-Way Match'],
            ['SUPPLIERS', 'Suppliers'],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            role="tab"
            aria-selected={activeTab === val}
            onClick={(e) => {
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              setActiveTab(val);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'POS' ? (
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2 id="po-table-heading">Purchase Orders ({purchaseOrders.length})</h2>
              <p>Matched and cancelled orders are permanently finalized against edits</p>
            </div>
          </div>

          {loading ? (
            <p>Loading purchase orders…</p>
          ) : (
            <div tabIndex={0} role="region" aria-labelledby="po-table-heading" className="table-wrapper">
              <table className="tbl r-table">
                <thead>
                  <tr>
                    <th>PO Number</th>
                    <th>Supplier</th>
                    <th>Items &amp; Approval Tier</th>
                    <th>Total (Incl. GST)</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {purchaseOrders.map((po) => {
                    const needsOwner =
                      po.totalPaise > ABAC_THRESHOLDS.MANAGER_PO_APPROVAL_LIMIT_PAISE;
                    return (
                      <tr key={po.id}>
                        <th scope="row">
                          <div>
                            <div className="id">{po.poNumber}</div>
                            <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 500 }}>
                              {po.createdAt.slice(0, 10)} · {po.createdByUser.fullName}
                            </div>
                          </div>
                        </th>
                        <td data-label="Supplier">
                          <span>{po.supplier.name}</span>
                        </td>
                        <td data-label="Items & Approval Tier">
                          <span>
                            {po.items.length} SKU(s) ·{' '}
                            {needsOwner ? 'Owner > ₹25,000' : 'Manager <= ₹25,000'}
                          </span>
                        </td>
                        <td data-label="Total (Incl. GST)">
                          <b>{formatINR(po.totalPaise)}</b>
                        </td>
                        <td data-label="Status">
                          <span
                            className={`status ${
                              po.status === 'CANCELLED'
                                ? 'danger'
                                : po.status === 'PENDING_APPROVAL'
                                  ? 'warn'
                                  : ''
                            }`}
                          >
                            {po.status}
                          </span>
                        </td>
                        <td data-label="Actions">
                          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                            {(po.status === 'PENDING_APPROVAL' || po.status === 'DRAFT') &&
                            can('po:approve') ? (
                              <button
                                type="button"
                                className="btn primary"
                                style={{ height: 28, fontSize: 11 }}
                                onClick={() => {
                                  setReviewPo(po);
                                  setReviewDecision('APPROVED');
                                }}
                              >
                                Approve / Reject
                              </button>
                            ) : null}
                            {(po.status === 'APPROVED' || po.status === 'PARTIALLY_RECEIVED') &&
                            can('po:create') ? (
                              <button
                                type="button"
                                className="btn"
                                style={{ height: 28, fontSize: 11 }}
                                onClick={() => openReceiveGrnModal(po)}
                              >
                                Receive GRN
                              </button>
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

      {activeTab === 'GRNS' ? (
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2 id="grn-table-heading">Goods Receipt Notes &amp; 3-Way Match ({grns.length})</h2>
              <p>Immutable receiving documents verifying PO rates against supplier bills</p>
            </div>
          </div>

          <div tabIndex={0} role="region" aria-labelledby="grn-table-heading" className="table-wrapper">
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>GRN #</th>
                  <th>PO &amp; Supplier</th>
                  <th>Supplier Invoice</th>
                  <th>GRN Total</th>
                  <th>Billed Total</th>
                  <th>3-Way Match Status</th>
                </tr>
              </thead>
              <tbody>
                {grns.map((g) => (
                  <tr key={g.id}>
                    <th scope="row">
                      <div>
                        <div className="id">{g.grnNumber}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 500 }}>
                          {g.receivedAt.slice(0, 10)}
                        </div>
                      </div>
                    </th>
                    <td data-label="PO & Supplier">
                      <span>
                        {g.purchaseOrder.poNumber} · {g.supplier.name}
                      </span>
                    </td>
                    <td data-label="Supplier Invoice">
                      <span>
                        {g.supplierInvoiceNumber} ({g.supplierInvoiceDate})
                      </span>
                    </td>
                    <td data-label="GRN Total">{formatINR(g.computedGrnTotalPaise)}</td>
                    <td data-label="Billed Total">{formatINR(g.supplierInvoiceTotalPaise)}</td>
                    <td data-label="3-Way Match Status">
                      <span
                        className={`status ${
                          g.matchStatus === 'VARIANCE_FLAGGED' ? 'danger' : ''
                        }`}
                      >
                        {g.matchStatus}
                        {g.variancePaise !== 0 ? ` (${formatINR(g.variancePaise)})` : ''}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {activeTab === 'SUPPLIERS' ? (
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2 id="sup-table-heading">Branch Suppliers ({suppliers.length})</h2>
              <p>Contact phone numbers are encrypted via AES-256-GCM at rest</p>
            </div>
          </div>

          <div tabIndex={0} role="region" aria-labelledby="sup-table-heading" className="table-wrapper">
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Supplier Code &amp; Name</th>
                  <th>Contact Person</th>
                  <th>Masked Phone</th>
                  <th>GSTIN</th>
                  <th>Terms</th>
                </tr>
              </thead>
              <tbody>
                {suppliers.map((s) => (
                  <tr key={s.id}>
                    <th scope="row">
                      <div>
                        <div className="id">{s.code}</div>
                        <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)' }}>
                          {s.name}
                        </div>
                      </div>
                    </th>
                    <td data-label="Contact Person">{s.contactName ?? '—'}</td>
                    <td data-label="Masked Phone">{s.maskedPhone ?? '—'}</td>
                    <td data-label="GSTIN">{s.gstin ?? 'Unregistered'}</td>
                    <td data-label="Terms">Net {s.paymentTermsDays} days</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <ModalDialog
        open={supModalOpen}
        onClose={() => setSupModalOpen(false)}
        eyebrow="VENDOR ONBOARDING"
        title="Register Branch Supplier"
      >
        <form onSubmit={handleAddSupplier}>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="sup-code">Supplier Code</label>
              <input
                id="sup-code"
                className="input"
                required
                value={supCode}
                onChange={(e) => setSupCode(e.target.value.toUpperCase())}
                placeholder="SUP-SPICES"
              />
            </div>
            <div className="form-field">
              <label htmlFor="sup-terms">Payment Terms (Days)</label>
              <input
                id="sup-terms"
                type="number"
                className="input"
                value={supTerms}
                onChange={(e) => setSupTerms(e.target.value)}
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="sup-name">Vendor Legal Name</label>
            <input
              id="sup-name"
              className="input"
              required
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
            />
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="sup-contact">Contact Name</label>
              <input
                id="sup-contact"
                className="input"
                value={supContact}
                onChange={(e) => setSupContact(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="sup-phone">Phone (Encrypted)</label>
              <input
                id="sup-phone"
                className="input"
                required
                value={supPhone}
                onChange={(e) => setSupPhone(e.target.value)}
                placeholder="+919847..."
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="sup-gstin">Supplier GSTIN (Optional)</label>
            <input
              id="sup-gstin"
              className="input"
              value={supGstin}
              onChange={(e) => setSupGstin(e.target.value.toUpperCase())}
              placeholder="32AABCM9901A1Z4"
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setSupModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={savingSup}>
              {savingSup ? 'Saving…' : 'Save Supplier'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={poModalOpen}
        onClose={() => setPoModalOpen(false)}
        eyebrow="PURCHASE ORDER"
        title="Create Purchase Order"
        subtitle={`Estimated Total: ${formatINR(previewPoTotalPaise)} · ${
          previewPoTotalPaise > ABAC_THRESHOLDS.MANAGER_PO_APPROVAL_LIMIT_PAISE
            ? 'Requires Owner Approval (> ₹25,000)'
            : 'Branch Manager Eligible (<= ₹25,000)'
        }`}
        maxWidthPx={640}
      >
        <form onSubmit={handleCreatePo}>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="po-sup">Supplier</label>
              <select
                id="po-sup"
                className="input"
                value={poSupplierId}
                onChange={(e) => setPoSupplierId(e.target.value)}
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="po-date">Expected Delivery Date</label>
              <input
                id="po-date"
                type="date"
                className="input"
                value={poDeliveryDate}
                onChange={(e) => setPoDeliveryDate(e.target.value)}
              />
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginBottom: 10 }}>
            <input
              type="checkbox"
              checked={poInterState}
              onChange={(e) => setPoInterState(e.target.checked)}
            />
            Inter-state vendor supply (apply IGST instead of CGST + SGST)
          </label>

          {poLines.map((line, idx) => (
            <div
              key={line.id}
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 110px 100px auto',
                gap: 8,
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <select
                aria-label={`PO ingredient ${idx + 1}`}
                className="input"
                value={line.ingredientId}
                onChange={(e) => {
                  const chosen = ingMap.get(e.target.value);
                  setPoLines((prev) =>
                    prev.map((l) =>
                      l.id === line.id
                        ? {
                            ...l,
                            ingredientId: e.target.value,
                            unitCostRupees: chosen
                              ? (chosen.avgCostPerPackPaise / 100).toFixed(2)
                              : l.unitCostRupees,
                            gstRateBps: chosen?.gstRateBps ?? l.gstRateBps,
                          }
                        : l,
                    ),
                  );
                }}
              >
                {ingredients.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.unit})
                  </option>
                ))}
              </select>
              <input
                aria-label={`PO quantity base ${idx + 1}`}
                type="number"
                min={1}
                className="input"
                value={line.orderedQtyBase}
                onChange={(e) =>
                  setPoLines((prev) =>
                    prev.map((l) =>
                      l.id === line.id
                        ? { ...l, orderedQtyBase: Number.parseInt(e.target.value || '1', 10) || 1 }
                        : l,
                    ),
                  )
                }
              />
              <input
                aria-label={`PO rate rupees ${idx + 1}`}
                className="input"
                value={line.unitCostRupees}
                onChange={(e) =>
                  setPoLines((prev) =>
                    prev.map((l) => (l.id === line.id ? { ...l, unitCostRupees: e.target.value } : l)),
                  )
                }
                placeholder="Rate ₹"
              />
              {poLines.length > 1 ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => setPoLines((prev) => prev.filter((l) => l.id !== line.id))}
                >
                  ✕
                </button>
              ) : null}
            </div>
          ))}

          <button
            type="button"
            className="btn"
            onClick={() => {
              if (ingredients.length === 0) return;
              const first = ingredients[0]!;
              setPoLines((prev) => [
                ...prev,
                {
                  id: `po-line-${Date.now()}`,
                  ingredientId: first.id,
                  orderedQtyBase: first.unit === 'PIECE' ? 20 : 5000,
                  unitCostRupees: (first.avgCostPerPackPaise / 100).toFixed(2),
                  gstRateBps: first.gstRateBps,
                },
              ]);
            }}
          >
            ＋ Add PO Line
          </button>

          <div className="form-field" style={{ marginTop: 10 }}>
            <label htmlFor="po-notes">Procurement Notes</label>
            <input
              id="po-notes"
              className="input"
              value={poNotes}
              onChange={(e) => setPoNotes(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setPoModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={savingPo}>
              {savingPo ? 'Submitting…' : 'Submit Purchase Order'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(reviewPo)}
        onClose={() => setReviewPo(null)}
        eyebrow="APPROVAL GATE"
        title={reviewPo ? `Review ${reviewPo.poNumber}` : 'Review Purchase Order'}
        subtitle={
          reviewPo
            ? `${reviewPo.supplier.name} · ${formatINR(reviewPo.totalPaise)}`
            : ''
        }
      >
        {reviewPo ? (
          <form onSubmit={handleReviewPo}>
            <div className="form-field">
              <label htmlFor="po-rev-dec">Decision</label>
              <select
                id="po-rev-dec"
                className="input"
                value={reviewDecision}
                onChange={(e) => setReviewDecision(e.target.value as 'APPROVED' | 'CANCELLED')}
              >
                <option value="APPROVED">Approve Purchase Order</option>
                <option value="CANCELLED">Reject &amp; Cancel</option>
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="po-rev-notes">Approval Notes</label>
              <input
                id="po-rev-notes"
                className="input"
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
              />
            </div>
            {reviewPo.totalPaise > ABAC_THRESHOLDS.MANAGER_PO_APPROVAL_LIMIT_PAISE ? (
              <div className="form-field" style={{ background: 'var(--amber-soft)', padding: 10, borderRadius: 8 }}>
                <label htmlFor="po-rev-totp" style={{ color: '#8a5600' }}>
                  Owner TOTP Code (Required if Owner MFA is enabled on POs &gt; ₹25,000)
                </label>
                <input
                  id="po-rev-totp"
                  className="input"
                  maxLength={6}
                  value={reviewTotp}
                  onChange={(e) => setReviewTotp(e.target.value)}
                  placeholder="Optional unless MFA enabled on account"
                />
              </div>
            ) : null}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setReviewPo(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={submittingReview}>
                {submittingReview ? 'Saving…' : 'Confirm'}
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>

      <ModalDialog
        open={Boolean(grnPo)}
        onClose={() => setGrnPo(null)}
        eyebrow="3-WAY MATCH GRN"
        title={grnPo ? `Receive Goods · ${grnPo.poNumber}` : 'Receive GRN'}
        subtitle={`Computed GRN Total: ${formatINR(previewGrnComputedPaise)} · Invoice Variance: ${formatINR(
          previewGrnInvoicePaise - previewGrnComputedPaise,
        )}`}
        maxWidthPx={640}
      >
        {grnPo ? (
          <form onSubmit={handleReceiveGrn}>
            <div className="grid-2" style={{ gap: 10 }}>
              <div className="form-field">
                <label htmlFor="grn-inv-no">Supplier Invoice #</label>
                <input
                  id="grn-inv-no"
                  className="input"
                  required
                  value={grnInvNo}
                  onChange={(e) => setGrnInvNo(e.target.value)}
                  placeholder="TAX-INV-2026-001"
                />
              </div>
              <div className="form-field">
                <label htmlFor="grn-inv-date">Supplier Invoice Date</label>
                <input
                  id="grn-inv-date"
                  type="date"
                  className="input"
                  required
                  value={grnInvDate}
                  onChange={(e) => setGrnInvDate(e.target.value)}
                />
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="grn-inv-amt">Total Billed Amount on Supplier Invoice (₹ Incl. GST)</label>
              <input
                id="grn-inv-amt"
                className="input"
                required
                value={grnInvTotalRupees}
                onChange={(e) => setGrnInvTotalRupees(e.target.value)}
              />
            </div>

            <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
              {grnLines.map((line) => (
                <div
                  key={line.purchaseOrderItemId}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 110px 95px 110px',
                    gap: 8,
                    alignItems: 'center',
                  }}
                >
                  <div style={{ fontSize: 12 }}>
                    <b>{line.name}</b>
                    <div style={{ color: 'var(--muted)' }}>
                      Remaining: {formatStockQty(line.remainingQtyBase, line.unit)}
                    </div>
                  </div>
                  <input
                    aria-label={`Received quantity base for ${line.sku}`}
                    type="number"
                    min={1}
                    max={line.remainingQtyBase}
                    className="input"
                    value={line.receivedQtyBase}
                    onChange={(e) =>
                      setGrnLines((prev) =>
                        prev.map((l) =>
                          l.purchaseOrderItemId === line.purchaseOrderItemId
                            ? {
                                ...l,
                                receivedQtyBase: Math.max(
                                  1,
                                  Number.parseInt(e.target.value || '1', 10) || 1,
                                ),
                              }
                            : l,
                        ),
                      )
                    }
                  />
                  <input
                    aria-label={`Invoice unit cost for ${line.sku}`}
                    className="input"
                    value={line.unitCostRupees}
                    onChange={(e) =>
                      setGrnLines((prev) =>
                        prev.map((l) =>
                          l.purchaseOrderItemId === line.purchaseOrderItemId
                            ? { ...l, unitCostRupees: e.target.value }
                            : l,
                        ),
                      )
                    }
                  />
                  <input
                    aria-label={`Batch number for ${line.sku}`}
                    className="input"
                    value={line.batchNumber}
                    onChange={(e) =>
                      setGrnLines((prev) =>
                        prev.map((l) =>
                          l.purchaseOrderItemId === line.purchaseOrderItemId
                            ? { ...l, batchNumber: e.target.value }
                            : l,
                        ),
                      )
                    }
                    placeholder="Batch #"
                  />
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setGrnPo(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={savingGrn}>
                {savingGrn ? 'Posting GRN…' : 'Post GRN & Update Stock'}
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>
    </ErpShell>
  );
}
