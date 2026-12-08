'use client';

import React, { useState } from 'react';
import { ModalDialog } from '@chick-city/ui';
import { ErpShell } from '../../components/ErpShell';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

export default function BranchesPage() {
  const { branches, can, reloadBranches } = useAuth();
  const [modalOpen, setModalOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [stateCode, setStateCode] = useState('32');
  const [gstin, setGstin] = useState('');
  const [fssaiLicense, setFssaiLicense] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleCreateBranch(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await apiFetch('/branches', {
        method: 'POST',
        body: JSON.stringify({
          code,
          name,
          city,
          state: 'Kerala',
          stateCode,
          ...(gstin.trim() ? { gstin: gstin.trim() } : {}),
          ...(fssaiLicense.trim() ? { fssaiLicense: fssaiLicense.trim() } : {}),
        }),
      });
      await reloadBranches();
      setModalOpen(false);
      setCode('');
      setName('');
      setCity('');
      setGstin('');
      setFssaiLicense('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create branch.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ErpShell breadcrumb="Branches">
      <div className="heading">
        <div>
          <div className="eyebrow">MULTI-BRANCH NETWORK</div>
          <h1>Chick City Outlets</h1>
          <p>
            Manage branch tax profiles, kitchen operations, and outlets assigned to your role.
          </p>
        </div>
        {can('branch:manage') ? (
          <button type="button" className="btn primary" onClick={() => setModalOpen(true)}>
            ＋ Add branch
          </button>
        ) : null}
      </div>

      <section className="panel">
        <div className="panel-head" style={{ marginBottom: 12 }}>
          <div>
            <h2 id="branches-heading">Visible branches ({branches.length})</h2>
            <p>Each branch maintains independent GST invoicing, KOT stations, and stock ledgers.</p>
          </div>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="branches-heading"
          className="table-wrapper"
        >
          <table className="tbl r-table">
            <thead>
              <tr>
                <th scope="col">Code</th>
                <th scope="col">Branch Name</th>
                <th scope="col">City / State</th>
                <th scope="col">GSTIN</th>
                <th scope="col">FSSAI</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {branches.map((b) => (
                <tr key={b.id}>
                  <th scope="row" className="id">
                    {b.code}
                  </th>
                  <td data-label="Branch Name">
                    <b>{b.name}</b>
                  </td>
                  <td data-label="City / State">
                    {b.city}, {b.state} ({b.stateCode})
                  </td>
                  <td data-label="GSTIN" className="mono">
                    {b.gstin ?? '—'}
                  </td>
                  <td data-label="FSSAI" className="mono">
                    {b.fssaiLicense ?? '—'}
                  </td>
                  <td data-label="Status">
                    <span className={`status ${b.isActive ? '' : 'danger'}`}>
                      {b.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <ModalDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        eyebrow="OWNER ACTION"
        title="Add Chick City branch"
        subtitle="New branch provisioning is recorded in the hash-chained audit log."
      >
        {error ? <div className="error-box">{error}</div> : null}
        <form onSubmit={handleCreateBranch}>
          <div className="form-field">
            <label htmlFor="br-code">Branch code (2–8 uppercase letters)</label>
            <input
              id="br-code"
              className="input"
              required
              maxLength={8}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="TVM"
            />
          </div>
          <div className="form-field">
            <label htmlFor="br-name">Branch name</label>
            <input
              id="br-name"
              className="input"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Trivandrum Technopark Branch"
            />
          </div>
          <div className="form-field">
            <label htmlFor="br-city">City</label>
            <input
              id="br-city"
              className="input"
              required
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Thiruvananthapuram"
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-field">
              <label htmlFor="br-state-code">GST State Code</label>
              <input
                id="br-state-code"
                className="input"
                required
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="br-fssai">FSSAI (14 digits, optional)</label>
              <input
                id="br-fssai"
                className="input"
                value={fssaiLicense}
                onChange={(e) => setFssaiLicense(e.target.value)}
                placeholder="11324001000999"
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="br-gstin">GSTIN (15 chars, optional)</label>
            <input
              id="br-gstin"
              className="input"
              value={gstin}
              onChange={(e) => setGstin(e.target.value.toUpperCase())}
              placeholder="32AABCC1234D4Z2"
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Creating…' : 'Create Branch'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </ErpShell>
  );
}
