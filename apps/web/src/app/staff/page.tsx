'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ROLES, type Role } from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { ErpShell } from '../../components/ErpShell';
import { EmptyState, TableSkeleton } from '../../components/UiHelpers';
import { apiFetch } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';

interface StaffRow {
  id: string;
  email: string;
  fullName: string;
  maskedPhone: string;
  hasPin: boolean;
  mfaEnabled: boolean;
  isActive: boolean;
  lastLoginAt: string | null;
  branchRoles: Array<{
    branchId: string;
    branchCode: string;
    branchName: string;
    role: Role;
    isDefault: boolean;
  }>;
}

export default function StaffPage() {
  const { branches, can, activeBranchId } = useAuth();
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [assignBranchId, setAssignBranchId] = useState('');
  const [assignRole, setAssignRole] = useState<Role>('CASHIER');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ staff: StaffRow[] }>('/staff');
      setStaff(data.staff);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staff directory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStaff();
  }, [loadStaff, activeBranchId]);

  useEffect(() => {
    if (!assignBranchId && branches[0]) {
      setAssignBranchId(branches[0].id);
    }
  }, [branches, assignBranchId]);

  async function handleCreateStaff(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      await apiFetch('/staff', {
        method: 'POST',
        body: JSON.stringify({
          fullName,
          email,
          phone,
          password,
          ...(pin ? { pin } : {}),
          assignments: [
            {
              branchId: assignBranchId || activeBranchId,
              role: assignRole,
              isDefault: true,
            },
          ],
        }),
      });
      setModalOpen(false);
      setFullName('');
      setEmail('');
      setPhone('');
      setPassword('');
      setPin('');
      await loadStaff();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create staff member.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus(member: StaffRow) {
    try {
      await apiFetch(`/staff/${member.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !member.isActive }),
      });
      await loadStaff();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update staff status.');
    }
  }

  return (
    <ErpShell breadcrumb="Staff & Roles">
      <div className="heading">
        <div>
          <div className="eyebrow">RBAC + PII ENCRYPTION</div>
          <h1>Staff &amp; Role Assignments</h1>
          <p>
            Phone numbers are encrypted via AES-256-GCM envelope encryption and masked in UI views.
          </p>
        </div>
        {can('staff:manage') ? (
          <button type="button" className="btn primary" onClick={() => setModalOpen(true)}>
            ＋ Add staff member
          </button>
        ) : null}
      </div>

      {error ? <div className="error-box">{error}</div> : null}

      <section className="panel">
        <div className="panel-head" style={{ marginBottom: 12 }}>
          <div>
            <h2 id="staff-directory-heading">Directory ({staff.length})</h2>
            <p>Active team members and role assignments across your Chick City outlets.</p>
          </div>
          <button type="button" className="btn" onClick={loadStaff}>
            Refresh
          </button>
        </div>

        {loading ? (
          <TableSkeleton rows={5} label="Loading staff directory" />
        ) : staff.length === 0 ? (
          <EmptyState
            icon="☺"
            title="No staff members in this branch"
            description="Onboard cashiers, chefs, or branch managers to assign role permissions and POS PINs."
          />
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="staff-directory-heading"
            className="table-wrapper"
          >
            <table className="tbl r-table">
              <thead>
                <tr>
                  <th scope="col">Staff Member</th>
                  <th scope="col">Work Email</th>
                  <th scope="col">Masked Phone</th>
                  <th scope="col">Branch Roles</th>
                  <th scope="col">Auth Posture</th>
                  <th scope="col">Status</th>
                  {can('staff:manage') ? <th scope="col">Action</th> : null}
                </tr>
              </thead>
              <tbody>
                {staff.map((m) => (
                  <tr key={m.id}>
                    <th scope="row">
                      <b>{m.fullName}</b>
                    </th>
                    <td data-label="Work Email">{m.email}</td>
                    <td data-label="Masked Phone" className="mono">
                      {m.maskedPhone}
                    </td>
                    <td data-label="Branch Roles">
                      {m.branchRoles.map((br) => (
                        <span
                          key={`${m.id}-${br.branchId}`}
                          className="status info"
                          style={{ marginRight: 6 }}
                        >
                          {br.branchCode}: {br.role}
                        </span>
                      ))}
                    </td>
                    <td data-label="Auth Posture">
                      <span
                        className={`status ${m.mfaEnabled ? '' : 'warn'}`}
                        style={{ marginRight: 6 }}
                      >
                        {m.mfaEnabled ? 'MFA On' : 'MFA Off'}
                      </span>
                      {m.hasPin ? <span className="status info">PIN Set</span> : null}
                    </td>
                    <td data-label="Status">
                      <span className={`status ${m.isActive ? '' : 'danger'}`}>
                        {m.isActive ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    {can('staff:manage') ? (
                      <td data-label="Action">
                        <button
                          type="button"
                          className="btn"
                          aria-label={`${m.isActive ? 'Suspend' : 'Activate'} ${m.fullName}`}
                          onClick={() => toggleStatus(m)}
                        >
                          {m.isActive ? 'Suspend' : 'Activate'}
                        </button>
                      </td>
                    ) : null}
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
        eyebrow="STAFF ONBOARDING"
        title="Add staff member"
        subtitle="Passwords and 6-digit POS PINs are hashed with Argon2id."
      >
        {formError ? <div className="error-box">{formError}</div> : null}
        <form onSubmit={handleCreateStaff}>
          <div className="form-field">
            <label htmlFor="st-name">Full name</label>
            <input
              id="st-name"
              autoComplete="name"
              className="input"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Suhail Ahmad"
            />
          </div>
          <div className="form-field">
            <label htmlFor="st-email">Work email</label>
            <input
              id="st-email"
              type="email"
              autoComplete="email"
              spellCheck={false}
              className="input"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="suhail@chickcity.in"
            />
          </div>
          <div className="form-field">
            <label htmlFor="st-phone">Mobile number (encrypted at rest)</label>
            <input
              id="st-phone"
              type="tel"
              autoComplete="tel"
              className="input"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+919847000099"
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-field">
              <label htmlFor="st-pw">Initial password (10+ chars)</label>
              <input
                id="st-pw"
                type="password"
                autoComplete="new-password"
                minLength={10}
                className="input"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="st-pin">POS 6-digit PIN (optional)</label>
              <input
                id="st-pin"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                className="input"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                placeholder="556677"
              />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-field">
              <label htmlFor="st-branch">Branch</label>
              <select
                id="st-branch"
                className="input"
                value={assignBranchId}
                onChange={(e) => setAssignBranchId(e.target.value)}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="st-role">Role</label>
              <select
                id="st-role"
                className="input"
                value={assignRole}
                onChange={(e) => setAssignRole(e.target.value as Role)}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Creating…' : 'Create Staff'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </ErpShell>
  );
}
