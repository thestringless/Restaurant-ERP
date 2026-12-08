'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import {
  INGREDIENT_UNITS,
  computeIngredientCostPaise,
  formatINR,
  formatStockQty,
  rupeesToPaise,
  type IngredientUnit,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { CHART_COLORS, DonutChart, HorizontalMeterChart } from '../../components/Charts';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface IngredientRecord {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: IngredientUnit;
  parLevelBase: number;
  currentStockBase: number;
  avgCostPerPackPaise: number;
  gstRateBps: number;
  isActive: boolean;
  stockValuePaise: number;
  isLowStock: boolean;
}

interface RecipeItemRow {
  menuItemId: string;
  sku: string;
  name: string;
  categoryName: string;
  sellingPricePaise: number;
  foodCostPaise: number;
  foodCostPct: number;
  bomLines: Array<{
    id: string;
    ingredientId: string;
    ingredientSku: string;
    ingredientName: string;
    unit: IngredientUnit;
    quantityBase: number;
    yieldFactorPct: number;
    notes: string | null;
    estimatedCostPaise: number;
  }>;
}

interface StockLedgerRow {
  id: string;
  movementType: string;
  qtyDeltaBase: number;
  balanceAfter: number;
  unitCostPaise: number;
  totalCostPaise: number;
  referenceType: string | null;
  referenceId: string | null;
  notes: string | null;
  createdAt: string;
  ingredient: { id: string; sku: string; name: string; unit: IngredientUnit };
  createdByUser: { id: string; fullName: string } | null;
}

interface BomDraftLine {
  id: string;
  ingredientId: string;
  quantityBase: number;
  yieldFactorPct: number;
  notes: string;
}

export default function InventoryPage() {
  const { activeBranchId, can } = useAuth();
  const [activeTab, setActiveTab] = useState<'STOCK' | 'RECIPES' | 'LEDGER'>('STOCK');
  const [ingredients, setIngredients] = useState<IngredientRecord[]>([]);
  const [summary, setSummary] = useState({ totalCount: 0, lowStockCount: 0, totalValuationPaise: 0 });
  const [recipes, setRecipes] = useState<RecipeItemRow[]>([]);
  const [ledger, setLedger] = useState<StockLedgerRow[]>([]);
  const [searchText, setSearchText] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Add Ingredient Modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [ingSku, setIngSku] = useState('');
  const [ingName, setIngName] = useState('');
  const [ingCat, setIngCat] = useState('Poultry & Protein');
  const [ingUnit, setIngUnit] = useState<IngredientUnit>('GRAM');
  const [ingParBase, setIngParBase] = useState('5000');
  const [ingOpenStockBase, setIngOpenStockBase] = useState('0');
  const [ingCostRupees, setIngCostRupees] = useState('220');
  const [ingGstBps, setIngGstBps] = useState('500');
  const [savingIng, setSavingIng] = useState(false);

  // Edit Par Level Modal
  const [editIng, setEditIng] = useState<IngredientRecord | null>(null);
  const [editParBase, setEditParBase] = useState('0');
  const [editCostRupees, setEditCostRupees] = useState('0');
  const [updatingIng, setUpdatingIng] = useState(false);

  // Recipe BOM Modal
  const [bomTarget, setBomTarget] = useState<RecipeItemRow | null>(null);
  const [bomDrafts, setBomDrafts] = useState<BomDraftLine[]>([]);
  const [savingBom, setSavingBom] = useState(false);

  // Physical Stock Count Modal
  const [countModalOpen, setCountModalOpen] = useState(false);
  const [countReason, setCountReason] = useState('Evening physical reconciliation');
  const [countDrafts, setCountDrafts] = useState<Record<string, number>>({});
  const [savingCount, setSavingCount] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (lowStockOnly) qs.set('lowStockOnly', 'true');
      if (searchText.trim()) qs.set('search', searchText.trim());
      const query = qs.toString() ? `?${qs.toString()}` : '';

      const [invRes, recRes, ledRes] = await Promise.all([
        apiFetch<{
          ingredients: IngredientRecord[];
          summary: { totalCount: number; lowStockCount: number; totalValuationPaise: number };
        }>(`/inventory${query}`),
        apiFetch<{ recipes: RecipeItemRow[] }>('/inventory/recipes'),
        apiFetch<{ entries: StockLedgerRow[] }>('/inventory/ledger'),
      ]);

      setIngredients(invRes.ingredients);
      setSummary(invRes.summary);
      setRecipes(recRes.recipes);
      setLedger(ledRes.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load branch inventory.');
    } finally {
      setLoading(false);
    }
  }, [lowStockOnly, searchText]);

  useEffect(() => {
    loadAll();
  }, [loadAll, activeBranchId]);

  function openBomEditor(recipe: RecipeItemRow) {
    setBomTarget(recipe);
    if (recipe.bomLines.length > 0) {
      setBomDrafts(
        recipe.bomLines.map((l) => ({
          id: l.id,
          ingredientId: l.ingredientId,
          quantityBase: l.quantityBase,
          yieldFactorPct: l.yieldFactorPct,
          notes: l.notes ?? '',
        })),
      );
    } else if (ingredients.length > 0) {
      setBomDrafts([
        {
          id: `new-${Date.now()}`,
          ingredientId: ingredients[0]!.id,
          quantityBase: 250,
          yieldFactorPct: 100,
          notes: '',
        },
      ]);
    } else {
      setBomDrafts([]);
    }
  }

  function openCountModal() {
    const map: Record<string, number> = {};
    for (const ing of ingredients) {
      map[ing.id] = ing.currentStockBase;
    }
    setCountDrafts(map);
    setCountModalOpen(true);
  }

  async function handleAddIngredient(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBanner(null);
    setSavingIng(true);
    try {
      const res = await apiFetch<{ ingredient: { sku: string; name: string } }>(
        '/inventory/ingredients',
        {
          method: 'POST',
          body: JSON.stringify({
            sku: ingSku.trim().toUpperCase(),
            name: ingName.trim(),
            category: ingCat.trim(),
            unit: ingUnit,
            parLevelBase: Math.max(0, Number.parseInt(ingParBase, 10) || 0),
            currentStockBase: Math.max(0, Number.parseInt(ingOpenStockBase, 10) || 0),
            avgCostPerPackPaise: rupeesToPaise(ingCostRupees.trim() || '0'),
            gstRateBps: Number.parseInt(ingGstBps, 10) || 500,
          }),
        },
      );
      setAddModalOpen(false);
      setIngSku('');
      setIngName('');
      setBanner(`Added ingredient ${res.ingredient.sku} — ${res.ingredient.name}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create ingredient.');
    } finally {
      setSavingIng(false);
    }
  }

  async function handleUpdateIngredient(e: React.FormEvent) {
    e.preventDefault();
    if (!editIng) return;
    setError(null);
    setBanner(null);
    setUpdatingIng(true);
    try {
      await apiFetch(`/inventory/ingredients/${editIng.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          parLevelBase: Math.max(0, Number.parseInt(editParBase, 10) || 0),
          avgCostPerPackPaise: rupeesToPaise(editCostRupees.trim() || '0'),
        }),
      });
      setEditIng(null);
      setBanner(`Updated par level & cost for ${editIng.sku}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update ingredient.');
    } finally {
      setUpdatingIng(false);
    }
  }

  async function handleSaveBom(e: React.FormEvent) {
    e.preventDefault();
    if (!bomTarget || bomDrafts.length === 0) return;
    setError(null);
    setBanner(null);
    setSavingBom(true);
    try {
      await apiFetch('/inventory/recipes', {
        method: 'PUT',
        body: JSON.stringify({
          menuItemId: bomTarget.menuItemId,
          items: bomDrafts.map((d) => ({
            ingredientId: d.ingredientId,
            quantityBase: Math.max(1, Number(d.quantityBase) || 1),
            yieldFactorPct: Math.min(100, Math.max(10, Number(d.yieldFactorPct) || 100)),
            ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
          })),
        }),
      });
      setBomTarget(null);
      setBanner(`Updated Recipe BOM for ${bomTarget.name}. POS orders now auto-deduct stock.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save recipe BOM.');
    } finally {
      setSavingBom(false);
    }
  }

  async function handleSaveStockCount(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBanner(null);
    setSavingCount(true);
    try {
      const counts = Object.entries(countDrafts).map(([ingredientId, countedQtyBase]) => ({
        ingredientId,
        countedQtyBase: Math.max(0, Math.trunc(countedQtyBase)),
      }));
      const res = await apiFetch<{ adjustments: Array<unknown> }>('/inventory/stock-count', {
        method: 'POST',
        body: JSON.stringify({
          reason: countReason.trim() || 'Physical stock reconciliation',
          counts,
        }),
      });
      setCountModalOpen(false);
      setBanner(
        `Physical stock reconciliation recorded (${res.adjustments.length} SKU variance adjustment(s)).`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save stock count.');
    } finally {
      setSavingCount(false);
    }
  }

  const ingLookup = new Map(ingredients.map((i) => [i.id, i]));
  const previewBomCostPaise = bomDrafts.reduce((acc, d) => {
    const ing = ingLookup.get(d.ingredientId);
    if (!ing) return acc;
    const effQty = Math.round((Math.max(1, d.quantityBase) * 100) / Math.max(10, d.yieldFactorPct));
    return acc + computeIngredientCostPaise(effQty, ing.unit, ing.avgCostPerPackPaise);
  }, 0);

  const healthyCount = Math.max(0, summary.totalCount - summary.lowStockCount);
  const stockHealthSlices = [
    {
      id: 'healthy',
      label: 'Healthy Stock',
      value: healthyCount,
      formattedValue: `${healthyCount} SKUs`,
      sub: 'Above par level',
      color: '#118a63',
    },
    {
      id: 'low',
      label: 'Reorder Alert (<= Par)',
      value: summary.lowStockCount,
      formattedValue: `${summary.lowStockCount} SKUs`,
      sub: 'Needs replenishment',
      color: '#c63737',
    },
  ];

  const catValMap = new Map<string, { valPaise: number; count: number }>();
  for (const ing of ingredients) {
    const cur = catValMap.get(ing.category) ?? { valPaise: 0, count: 0 };
    cur.valPaise += ing.stockValuePaise;
    cur.count += 1;
    catValMap.set(ing.category, cur);
  }
  const stockValuationMeters = Array.from(catValMap.entries())
    .sort((a, b) => b[1].valPaise - a[1].valPaise)
    .slice(0, 6)
    .map(([cat, info], idx) => ({
      label: cat,
      value: info.valPaise,
      formattedValue: formatINR(info.valPaise),
      sub: `${info.count} SKUs`,
      color: CHART_COLORS[idx % CHART_COLORS.length]!,
    }));

  return (
    <ErpShell breadcrumb="Inventory & Operations · Stock & BOM">
      <div className="heading">
        <div>
          <div className="eyebrow">INVENTORY, PAR LEVELS &amp; RECIPE COSTING</div>
          <h1>Ingredients, Stock &amp; Recipe BOM</h1>
          <p>
            Auto-deducts raw material stock on every POS order KOT, recalculates Weighted Average
            Costs on GRNs, and tracks par alerts.
          </p>
        </div>

        <div className="actions">
          <Link href="/purchase-orders" className="btn">
            Purchase Orders &amp; GRN
          </Link>
          <Link href="/wastage" className="btn">
            Wastage Log
          </Link>
          {can('inventory:adjust') ? (
            <>
              <button type="button" className="btn" onClick={openCountModal}>
                Physical Stock Count
              </button>
              <button type="button" className="btn primary" onClick={() => setAddModalOpen(true)}>
                ＋ Add Ingredient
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
          <div className="label">Active Raw SKUs</div>
          <div className="val">{summary.totalCount}</div>
          <div className="sub">Branch-isolated inventory catalog</div>
        </div>
        <div className="kpi">
          <div className="label">Par Reorder Alerts</div>
          <div className="val" style={{ color: summary.lowStockCount > 0 ? '#c63d3d' : '#147a56' }}>
            {summary.lowStockCount}
          </div>
          <div className="sub">Ingredients at or below par level</div>
        </div>
        <div className="kpi">
          <div className="label">Inventory Valuation (WAC)</div>
          <div className="val">{formatINR(summary.totalValuationPaise)}</div>
          <div className="sub">Weighted moving average valuation</div>
        </div>
        <div className="kpi">
          <div className="label">Menu BOM Coverage</div>
          <div className="val">
            {recipes.filter((r) => r.bomLines.length > 0).length} / {recipes.length}
          </div>
          <div className="sub">Menu items linked to auto-deduction</div>
        </div>
      </div>

      <div className="charts-grid">
        <section className="panel">
          <DonutChart
            title="Par-Level Stock Health"
            subtitle="Active raw ingredients in healthy range vs reorder alert"
            slices={stockHealthSlices}
            centerValue={`${healthyCount}/${summary.totalCount}`}
            centerLabel="Healthy"
            emptyLabel="Add ingredients to monitor branch stock health."
          />
        </section>
        <section className="panel">
          <HorizontalMeterChart
            title="Inventory Valuation by Category"
            subtitle="Weighted average stock value locked in cold & dry storage"
            items={stockValuationMeters}
            emptyLabel="Stock valuation updates as GRNs and counts post."
          />
        </section>
      </div>

      <div className="cc-tablist" role="tablist" aria-label="Inventory sections">
        {(
          [
            ['STOCK', 'Stock & Par Levels'],
            ['RECIPES', 'Recipe BOMs & Food Cost'],
            ['LEDGER', 'Stock Ledger'],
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

      {activeTab === 'STOCK' ? (
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h2 id="stock-table-heading">Ingredient Stock Levels ({ingredients.length})</h2>
              <p>Base unit storage (GRAM / ML / PIECE) for exact integer inventory math</p>
            </div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                aria-label="Search ingredients"
                className="input"
                style={{ width: 210 }}
                placeholder="Search SKU or name"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                <input
                  type="checkbox"
                  checked={lowStockOnly}
                  onChange={(e) => setLowStockOnly(e.target.checked)}
                />
                Low Stock Only
              </label>
            </div>
          </div>

          {loading ? (
            <p>Loading branch stock…</p>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="stock-table-heading"
              className="table-wrapper"
            >
              <table className="tbl r-table">
                <thead>
                  <tr>
                    <th>SKU / Ingredient</th>
                    <th>Category</th>
                    <th>Current Stock</th>
                    <th>Par Level</th>
                    <th>Avg Cost / Pack</th>
                    <th>Stock Value</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {ingredients.map((ing) => (
                    <tr key={ing.id}>
                      <th scope="row">
                        <div>
                          <div className="id">{ing.sku}</div>
                          <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted)' }}>
                            {ing.name}
                          </div>
                        </div>
                      </th>
                      <td data-label="Category">{ing.category}</td>
                      <td data-label="Current Stock">
                        <b>{formatStockQty(ing.currentStockBase, ing.unit)}</b>
                      </td>
                      <td data-label="Par Level">{formatStockQty(ing.parLevelBase, ing.unit)}</td>
                      <td data-label="Avg Cost / Pack">
                        {formatINR(ing.avgCostPerPackPaise)} /{' '}
                        {ing.unit === 'PIECE' ? 'pc' : ing.unit === 'GRAM' ? 'kg' : 'L'}
                      </td>
                      <td data-label="Stock Value">{formatINR(ing.stockValuePaise)}</td>
                      <td data-label="Status">
                        <span className={`status ${ing.isLowStock ? 'danger' : ''}`}>
                          {ing.isLowStock ? 'LOW PAR' : 'HEALTHY'}
                        </span>
                      </td>
                      <td data-label="Action">
                        {can('inventory:adjust') ? (
                          <button
                            type="button"
                            className="btn"
                            style={{ height: 28, fontSize: 11 }}
                            onClick={() => {
                              setEditIng(ing);
                              setEditParBase(String(ing.parLevelBase));
                              setEditCostRupees((ing.avgCostPerPackPaise / 100).toFixed(2));
                            }}
                          >
                            Edit Par
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {activeTab === 'RECIPES' ? (
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2 id="recipes-table-heading">Recipe BOMs &amp; Dish Costing ({recipes.length})</h2>
              <p>Yield-adjusted raw material cost compared to menu selling price</p>
            </div>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="recipes-table-heading"
            className="table-wrapper"
          >
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Menu Item</th>
                  <th>Category</th>
                  <th>Selling Price</th>
                  <th>BOM Ingredients</th>
                  <th>Food Cost</th>
                  <th>Food Cost %</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {recipes.map((r) => (
                  <tr key={r.menuItemId}>
                    <th scope="row">
                      <div>
                        <div>{r.name}</div>
                        <div className="id" style={{ fontSize: 11, color: 'var(--muted)' }}>
                          {r.sku}
                        </div>
                      </div>
                    </th>
                    <td data-label="Category">{r.categoryName}</td>
                    <td data-label="Selling Price">{formatINR(r.sellingPricePaise)}</td>
                    <td data-label="BOM Ingredients">
                      {r.bomLines.length > 0 ? `${r.bomLines.length} ingredients` : 'Not configured'}
                    </td>
                    <td data-label="Food Cost">
                      <b>{formatINR(r.foodCostPaise)}</b>
                    </td>
                    <td data-label="Food Cost %">
                      <span
                        className={`status ${
                          r.foodCostPct > 40 ? 'danger' : r.foodCostPct > 32 ? 'warn' : ''
                        }`}
                      >
                        {r.foodCostPct}%
                      </span>
                    </td>
                    <td data-label="Action">
                      {can('inventory:adjust') ? (
                        <button
                          type="button"
                          className="btn primary"
                          style={{ height: 28, fontSize: 11 }}
                          onClick={() => openBomEditor(r)}
                        >
                          Configure BOM
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {activeTab === 'LEDGER' ? (
        <section className="panel">
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h2 id="ledger-table-heading">Stock Movement Ledger ({ledger.length})</h2>
              <p>Every kitchen deduction, GRN receipt, and variance adjustment is permanently archived</p>
            </div>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="ledger-table-heading"
            className="table-wrapper"
          >
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th>Ingredient</th>
                  <th>Movement Type</th>
                  <th>Delta Qty</th>
                  <th>Balance After</th>
                  <th>Cost Impact</th>
                  <th>Reference / Notes</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((row) => (
                  <tr key={row.id}>
                    <th scope="row">
                      <div>
                        <div className="id">{row.ingredient.sku}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 500 }}>
                          {row.createdAt.slice(0, 16).replace('T', ' ')}
                        </div>
                      </div>
                    </th>
                    <td data-label="Movement Type">
                      <span
                        className={`status ${
                          row.movementType === 'WASTAGE'
                            ? 'danger'
                            : row.movementType === 'SALE_DEDUCTION'
                              ? 'warn'
                              : ''
                        }`}
                      >
                        {row.movementType}
                      </span>
                    </td>
                    <td data-label="Delta Qty">
                      <b style={{ color: row.qtyDeltaBase >= 0 ? '#147a56' : '#c63d3d' }}>
                        {row.qtyDeltaBase >= 0 ? '+' : ''}
                        {formatStockQty(row.qtyDeltaBase, row.ingredient.unit)}
                      </b>
                    </td>
                    <td data-label="Balance After">
                      {formatStockQty(row.balanceAfter, row.ingredient.unit)}
                    </td>
                    <td data-label="Cost Impact">{formatINR(row.totalCostPaise)}</td>
                    <td data-label="Reference / Notes">
                      <span>{row.notes ?? row.referenceType ?? '—'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <ModalDialog
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        eyebrow="RAW MATERIAL SKU"
        title="Add Branch Ingredient"
      >
        <form onSubmit={handleAddIngredient}>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="ing-sku">Ingredient SKU</label>
              <input
                id="ing-sku"
                className="input"
                required
                value={ingSku}
                onChange={(e) => setIngSku(e.target.value.toUpperCase())}
                placeholder="ING-MASALA-01"
              />
            </div>
            <div className="form-field">
              <label htmlFor="ing-cat">Category</label>
              <input
                id="ing-cat"
                className="input"
                required
                value={ingCat}
                onChange={(e) => setIngCat(e.target.value)}
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="ing-name">Ingredient Name</label>
            <input
              id="ing-name"
              className="input"
              required
              value={ingName}
              onChange={(e) => setIngName(e.target.value)}
            />
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="ing-unit">Base Storage Unit</label>
              <select
                id="ing-unit"
                className="input"
                value={ingUnit}
                onChange={(e) => setIngUnit(e.target.value as IngredientUnit)}
              >
                {INGREDIENT_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="ing-cost">Avg Cost per Pack ₹ (1kg / 1L / 1pc)</label>
              <input
                id="ing-cost"
                className="input"
                required
                value={ingCostRupees}
                onChange={(e) => setIngCostRupees(e.target.value)}
              />
            </div>
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="form-field">
              <label htmlFor="ing-par">Par Reorder Level (Base Units)</label>
              <input
                id="ing-par"
                type="number"
                className="input"
                value={ingParBase}
                onChange={(e) => setIngParBase(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="ing-open">Opening Stock (Base Units)</label>
              <input
                id="ing-open"
                type="number"
                className="input"
                value={ingOpenStockBase}
                onChange={(e) => setIngOpenStockBase(e.target.value)}
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="ing-gst">Input GST Rate (bps, e.g. 500 = 5%)</label>
            <input
              id="ing-gst"
              type="number"
              className="input"
              value={ingGstBps}
              onChange={(e) => setIngGstBps(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setAddModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={savingIng}>
              {savingIng ? 'Saving…' : 'Create Ingredient'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(editIng)}
        onClose={() => setEditIng(null)}
        eyebrow="SKU PARAMETERS"
        title={editIng ? `Edit ${editIng.sku}` : 'Edit Ingredient'}
      >
        {editIng ? (
          <form onSubmit={handleUpdateIngredient}>
            <div className="form-field">
              <label htmlFor="ed-par">Par Reorder Level ({editIng.unit})</label>
              <input
                id="ed-par"
                type="number"
                className="input"
                value={editParBase}
                onChange={(e) => setEditParBase(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="ed-cost">Weighted Avg Cost per Pack (₹)</label>
              <input
                id="ed-cost"
                className="input"
                value={editCostRupees}
                onChange={(e) => setEditCostRupees(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setEditIng(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={updatingIng}>
                {updatingIng ? 'Updating…' : 'Save Changes'}
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>

      <ModalDialog
        open={Boolean(bomTarget)}
        onClose={() => setBomTarget(null)}
        eyebrow="RECIPE BOM"
        title={bomTarget ? `BOM · ${bomTarget.name}` : 'Configure Recipe BOM'}
        subtitle={
          bomTarget
            ? `Selling Price: ${formatINR(bomTarget.sellingPricePaise)} · Preview Food Cost: ${formatINR(previewBomCostPaise)}`
            : ''
        }
        maxWidthPx={620}
      >
        {bomTarget ? (
          <form onSubmit={handleSaveBom}>
            {bomDrafts.map((line, idx) => (
              <div
                key={line.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 100px 90px auto',
                  gap: 8,
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <select
                  aria-label={`Ingredient ${idx + 1}`}
                  className="input"
                  value={line.ingredientId}
                  onChange={(e) =>
                    setBomDrafts((prev) =>
                      prev.map((d) =>
                        d.id === line.id ? { ...d, ingredientId: e.target.value } : d,
                      ),
                    )
                  }
                >
                  {ingredients.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({i.unit})
                    </option>
                  ))}
                </select>
                <input
                  aria-label={`Quantity base ${idx + 1}`}
                  type="number"
                  min={1}
                  className="input"
                  value={line.quantityBase}
                  onChange={(e) =>
                    setBomDrafts((prev) =>
                      prev.map((d) =>
                        d.id === line.id
                          ? { ...d, quantityBase: Number.parseInt(e.target.value || '1', 10) || 1 }
                          : d,
                      ),
                    )
                  }
                />
                <input
                  aria-label={`Yield pct ${idx + 1}`}
                  type="number"
                  min={10}
                  max={100}
                  className="input"
                  value={line.yieldFactorPct}
                  onChange={(e) =>
                    setBomDrafts((prev) =>
                      prev.map((d) =>
                        d.id === line.id
                          ? { ...d, yieldFactorPct: Number.parseInt(e.target.value || '100', 10) || 100 }
                          : d,
                      ),
                    )
                  }
                />
                {bomDrafts.length > 1 ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      setBomDrafts((prev) => prev.filter((d) => d.id !== line.id))
                    }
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
                setBomDrafts((prev) => [
                  ...prev,
                  {
                    id: `line-${Date.now()}`,
                    ingredientId: ingredients[0]!.id,
                    quantityBase: 100,
                    yieldFactorPct: 100,
                    notes: '',
                  },
                ]);
              }}
            >
              ＋ Add Ingredient Row
            </button>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setBomTarget(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={savingBom}>
                {savingBom ? 'Saving…' : 'Save Recipe BOM'}
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>

      <ModalDialog
        open={countModalOpen}
        onClose={() => setCountModalOpen(false)}
        eyebrow="STOCK RECONCILIATION"
        title="Physical Stock Count Entry"
        subtitle="Any variance vs system stock appends a STOCK_COUNT_ADJUSTMENT ledger entry."
        maxWidthPx={580}
      >
        <form onSubmit={handleSaveStockCount}>
          <div className="form-field">
            <label htmlFor="cnt-reason">Audit Reason</label>
            <input
              id="cnt-reason"
              className="input"
              required
              value={countReason}
              onChange={(e) => setCountReason(e.target.value)}
            />
          </div>
          <div style={{ maxHeight: 300, overflowY: 'auto', display: 'grid', gap: 8 }}>
            {ingredients.map((ing) => (
              <div
                key={ing.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  borderBottom: '1px solid var(--line)',
                  paddingBottom: 6,
                }}
              >
                <div style={{ fontSize: 12.5 }}>
                  <b>{ing.name}</b> ({ing.unit}) · System:{' '}
                  {formatStockQty(ing.currentStockBase, ing.unit)}
                </div>
                <input
                  aria-label={`Counted base quantity for ${ing.sku}`}
                  type="number"
                  min={0}
                  className="input"
                  style={{ width: 130 }}
                  value={countDrafts[ing.id] ?? ing.currentStockBase}
                  onChange={(e) =>
                    setCountDrafts((prev) => ({
                      ...prev,
                      [ing.id]: Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0),
                    }))
                  }
                />
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setCountModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={savingCount}>
              {savingCount ? 'Posting…' : 'Post Physical Reconciliation'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </ErpShell>
  );
}
