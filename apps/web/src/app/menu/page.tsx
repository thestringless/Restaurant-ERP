'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  KITCHEN_STATIONS,
  formatINR,
  rupeesToPaise,
  type KitchenStation,
} from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { ErpShell } from '../../components/ErpShell';
import { EmptyState, TableSkeleton } from '../../components/UiHelpers';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface MenuCategory {
  id: string;
  name: string;
  sortOrder: number;
}

interface MenuItemRow {
  id: string;
  categoryId: string;
  categoryName: string;
  sku: string;
  name: string;
  description: string | null;
  basePricePaise: number;
  gstRateBps: number;
  kitchenStation: KitchenStation;
  isVeg: boolean;
  isAvailable: boolean;
  prepTimeMinutes: number;
  variants: Array<{ id: string; name: string; pricePaise: number; isAvailable: boolean }>;
  modifierGroups: Array<{
    id: string;
    name: string;
    options: Array<{ id: string; name: string; priceDeltaPaise: number }>;
  }>;
}

export default function MenuPage() {
  const { activeBranchId, can } = useAuth();
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItemRow[]>([]);
  const [selectedCat, setSelectedCat] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [catModalOpen, setCatModalOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [priceRupees, setPriceRupees] = useState('');
  const [station, setStation] = useState<KitchenStation>('GRILL');
  const [isVeg, setIsVeg] = useState(false);
  const [prepMins, setPrepMins] = useState('15');
  const [formErr, setFormErr] = useState<string | null>(null);

  const loadMenu = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ categories: MenuCategory[]; items: MenuItemRow[] }>('/menu');
      setCategories(data.categories);
      setItems(data.items);
      if (!categoryId && data.categories[0]) {
        setCategoryId(data.categories[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load menu.');
    } finally {
      setLoading(false);
    }
  }, [categoryId]);

  useEffect(() => {
    loadMenu();
  }, [loadMenu, activeBranchId]);

  async function toggleAvailability(item: MenuItemRow) {
    try {
      await apiFetch(`/menu/items/${item.id}/availability`, {
        method: 'PATCH',
        body: JSON.stringify({ isAvailable: !item.isAvailable }),
      });
      await loadMenu();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to toggle item availability.');
    }
  }

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    setFormErr(null);
    try {
      await apiFetch('/menu/categories', {
        method: 'POST',
        body: JSON.stringify({ name: newCatName, sortOrder: categories.length + 1 }),
      });
      setNewCatName('');
      setCatModalOpen(false);
      await loadMenu();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Failed to create category.');
    }
  }

  async function handleCreateItem(e: React.FormEvent) {
    e.preventDefault();
    setFormErr(null);
    try {
      await apiFetch('/menu/items', {
        method: 'POST',
        body: JSON.stringify({
          categoryId,
          sku,
          name,
          basePricePaise: rupeesToPaise(priceRupees),
          gstRateBps: 500,
          hsnCode: '996331',
          kitchenStation: station,
          isVeg,
          prepTimeMinutes: Number(prepMins) || 15,
        }),
      });
      setItemModalOpen(false);
      setSku('');
      setName('');
      setPriceRupees('');
      await loadMenu();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Failed to create menu item.');
    }
  }

  const filteredItems = items.filter((item) => {
    if (selectedCat !== 'ALL' && item.categoryId !== selectedCat) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        item.name.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        item.kitchenStation.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <ErpShell breadcrumb="Menu & Stations">
      <div className="heading">
        <div>
          <div className="eyebrow">BRANCH CATALOG &amp; 86 CONTROL</div>
          <h1>Menu &amp; Kitchen Stations</h1>
          <p>
            Manage branch items, variants, GST rates, kitchen station routing, and instant Out-of-Stock
            (86) toggles.
          </p>
        </div>

        <div className="actions">
          <input
            aria-label="Search menu items"
            className="input"
            style={{ width: 220, height: 37 }}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search SKU, dish, station…"
          />
          {can('menu:manage') ? (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setFormErr(null);
                  setCatModalOpen(true);
                }}
              >
                ＋ Category
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  setFormErr(null);
                  setItemModalOpen(true);
                }}
              >
                ＋ Add item
              </button>
            </>
          ) : null}
        </div>
      </div>

      {error ? <div className="error-box">{error}</div> : null}

      <div className="cc-tablist" role="tablist" aria-label="Menu categories">
        <button
          type="button"
          role="tab"
          aria-selected={selectedCat === 'ALL'}
          onClick={(e) => {
            e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            setSelectedCat('ALL');
          }}
        >
          All Dishes ({items.length})
        </button>
        {categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            role="tab"
            aria-selected={selectedCat === cat.id}
            onClick={(e) => {
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              setSelectedCat(cat.id);
            }}
          >
            {cat.name}
          </button>
        ))}
      </div>

      <section className="panel">
        <h2 id="menu-table-heading" className="visually-hidden">
          Branch Menu Catalog ({filteredItems.length})
        </h2>
        {loading ? (
          <TableSkeleton rows={6} label="Loading branch menu catalog" />
        ) : filteredItems.length === 0 ? (
          <EmptyState
            icon="☰"
            title="No dishes match this filter"
            description="Try switching menu categories or add a new dish to this outlet."
          />
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="menu-table-heading"
            className="table-wrapper"
          >
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th scope="col">SKU</th>
                  <th scope="col">Dish</th>
                  <th scope="col">Category</th>
                  <th scope="col">Station</th>
                  <th scope="col">Price / Variants</th>
                  <th scope="col">GST</th>
                  <th scope="col">Availability</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => (
                  <tr key={item.id}>
                    <th scope="row" className="id mono">
                      {item.sku}
                    </th>
                    <td data-label="Dish">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          className={`veg-dot ${item.isVeg ? '' : 'nonveg'}`}
                          role="img"
                          aria-label={item.isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
                        />
                        <b>{item.name}</b>
                      </div>
                    </td>
                    <td data-label="Category">{item.categoryName}</td>
                    <td data-label="Station">
                      <span className="status info">{item.kitchenStation}</span>
                    </td>
                    <td data-label="Price / Variants">
                      {item.variants.length > 0
                        ? item.variants
                            .map((v) => `${v.name.split(' ')[0]}: ${formatINR(v.pricePaise)}`)
                            .join(' · ')
                        : formatINR(item.basePricePaise)}
                    </td>
                    <td data-label="GST">{(item.gstRateBps / 100).toFixed(0)}%</td>
                    <td data-label="Availability">
                      <button
                        type="button"
                        className="btn"
                        aria-pressed={item.isAvailable}
                        style={{
                          minBlockSize: 32,
                          fontSize: 11,
                          background: item.isAvailable ? 'var(--green-soft)' : 'var(--danger-soft)',
                          color: item.isAvailable ? 'var(--green)' : 'var(--danger)',
                          borderColor: item.isAvailable
                            ? 'var(--green-border)'
                            : 'var(--danger-border)',
                        }}
                        onClick={() => toggleAvailability(item)}
                      >
                        {item.isAvailable ? 'Available' : 'Out of Stock (86)'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ModalDialog
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        eyebrow="MENU CATALOG"
        title="Add menu category"
      >
        {formErr ? <div className="error-box">{formErr}</div> : null}
        <form onSubmit={handleCreateCategory}>
          <div className="form-field">
            <label htmlFor="cat-name">Category name</label>
            <input
              id="cat-name"
              className="input"
              required
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="Combos & Meals"
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setCatModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary">
              Create Category
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={itemModalOpen}
        onClose={() => setItemModalOpen(false)}
        eyebrow="MENU ITEM"
        title="Add dish to branch menu"
      >
        {formErr ? <div className="error-box">{formErr}</div> : null}
        <form onSubmit={handleCreateItem}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-field">
              <label htmlFor="item-cat">Category</label>
              <select
                id="item-cat"
                className="input"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="item-sku">SKU</label>
              <input
                id="item-sku"
                className="input"
                required
                value={sku}
                onChange={(e) => setSku(e.target.value.toUpperCase())}
                placeholder="CC-GRL-09"
              />
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="item-name">Dish name</label>
            <input
              id="item-name"
              className="input"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Honey Glazed Wings"
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div className="form-field">
              <label htmlFor="item-price">Price (₹)</label>
              <input
                id="item-price"
                type="number"
                step="0.01"
                min="1"
                className="input"
                required
                value={priceRupees}
                onChange={(e) => setPriceRupees(e.target.value)}
                placeholder="240"
              />
            </div>
            <div className="form-field">
              <label htmlFor="item-station">Kitchen Station</label>
              <select
                id="item-station"
                className="input"
                value={station}
                onChange={(e) => setStation(e.target.value as KitchenStation)}
              >
                {KITCHEN_STATIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="item-prep">Prep (min)</label>
              <input
                id="item-prep"
                type="number"
                min="1"
                className="input"
                value={prepMins}
                onChange={(e) => setPrepMins(e.target.value)}
              />
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginBottom: 14 }}>
            <input
              type="checkbox"
              checked={isVeg}
              onChange={(e) => setIsVeg(e.target.checked)}
            />
            Vegetarian item
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setItemModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary">
              Save Dish
            </button>
          </div>
        </form>
      </ModalDialog>
    </ErpShell>
  );
}
