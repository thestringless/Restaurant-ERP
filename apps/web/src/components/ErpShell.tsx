'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CHICK_CITY_NAV_GROUPS } from '@chick-city/shared';
import { ModalDialog } from '@chick-city/ui';
import { useAuth } from '../lib/auth-context';
import {
  announcePolite,
  useThemePreference,
  useUiProtocols,
  type ThemePreference,
} from './UiHelpers';

interface ToastEntry {
  id: number;
  message: string;
}

export function ErpShell({
  breadcrumb,
  children,
}: {
  breadcrumb: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { status, user, branches, activeBranchId, setActiveBranchId, can, logout } = useAuth();
  const { isOnline } = useUiProtocols(breadcrumb);
  const { preference, systemDark, resolvedTheme, setPreference, toggleComfortScheme } =
    useThemePreference();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const [toastPaused, setToastPaused] = useState(false);
  const cmdInputRef = useRef<HTMLInputElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);

  const pushToast = useCallback((message: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, message }]);
    announcePolite(message);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Auto-dismiss toasts after 4.5s unless hovered or keyboard-focused
  useEffect(() => {
    if (toasts.length === 0 || toastPaused) return;
    const oldestId = toasts[0]!.id;
    const timer = window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== oldestId));
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [toasts, toastPaused]);

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login');
    }
  }, [status, router]);

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  // Global keyboard shortcuts: Cmd/Ctrl+K opens Command Palette; Escape closes mobile drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((open) => !open);
        setCmdQuery('');
      } else if (e.key === 'Escape' && mobileNavOpen) {
        setMobileNavOpen(false);
        menuBtnRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileNavOpen]);

  useEffect(() => {
    if (cmdOpen) {
      window.setTimeout(() => cmdInputRef.current?.focus(), 40);
    }
  }, [cmdOpen]);

  const permittedNavItems = useMemo(
    () =>
      CHICK_CITY_NAV_GROUPS.flatMap((group) =>
        group.items
          .filter((item) => !item.requiredPermission || can(item.requiredPermission))
          .map((item) => ({ ...item, groupTitle: group.title })),
      ),
    [can],
  );

  const filteredCmdItems = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    if (!q) return permittedNavItems.slice(0, 10);
    return permittedNavItems
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.groupTitle.toLowerCase().includes(q) ||
          item.href.toLowerCase().includes(q),
      )
      .slice(0, 12);
  }, [cmdQuery, permittedNavItems]);

  if (status === 'loading' || status === 'unauthenticated' || !user) {
    return (
      <main className="auth-page">
        <div className="auth-card" style={{ textAlign: 'center' }} role="progressbar" aria-busy="true" aria-label="Preparing Chick City workspace">
          <div className="logo" style={{ margin: '0 auto 14px' }}>
            cc
          </div>
          <h1 style={{ fontFamily: 'var(--font-manrope)', fontSize: 18, margin: '0 0 6px' }}>
            Preparing your Chick City workspace…
          </h1>
          <p style={{ fontSize: 12.5, color: 'var(--muted)', margin: 0 }}>
            Restoring your active outlet session and branch permissions.
          </p>
        </div>
      </main>
    );
  }

  const initials = user.fullName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  const activeBranch =
    branches.find((b) => b.id === activeBranchId) ??
    user.branchRoles.find((r) => r.branchId === activeBranchId);

  const branchLabel = activeBranch
    ? 'name' in activeBranch
      ? activeBranch.name
      : activeBranch.branchName
    : 'Select branch';

  const crumbParts = breadcrumb.split('·').map((part) => part.trim()).filter(Boolean);

  return (
    <div className="shell">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      {/* Pre-populated screen-reader announcement region (fallback for ariaNotify) */}
      <div id="cc-sr-announcer" aria-live="polite" aria-atomic="true" className="visually-hidden" />

      {mobileNavOpen ? (
        <div
          className="sidebar-backdrop is-open"
          aria-hidden="true"
          onClick={() => {
            setMobileNavOpen(false);
            menuBtnRef.current?.focus();
          }}
        />
      ) : null}

      <aside
        id="erp-sidebar"
        className={`sidebar ${mobileNavOpen ? 'is-open' : ''}`}
        aria-label="Workspace sidebar"
      >
        <div className="brand">
          <Link href="/" className="brand-link">
            <div className="logo" aria-hidden="true">
              cc
            </div>
            <div>
              <strong>chick city</strong>
              <small>RESTAURANT OS</small>
            </div>
          </Link>
          <button
            type="button"
            className="cc-dialog-close sidebar-close-btn"
            aria-label="Close navigation menu"
            onClick={() => {
              setMobileNavOpen(false);
              menuBtnRef.current?.focus();
            }}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>

        <label htmlFor="erp-branch-select" className="visually-hidden">
          Active restaurant branch
        </label>
        <select
          id="erp-branch-select"
          className="branch-select"
          value={activeBranchId}
          onChange={(e) => {
            setActiveBranchId(e.target.value);
            const selected = branches.find((b) => b.id === e.target.value);
            pushToast(`Switched branch context to ${selected?.name ?? 'selected branch'}`);
          }}
        >
          {branches.length > 0
            ? branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))
            : user.branchRoles.map((br) => (
                <option key={br.branchId} value={br.branchId}>
                  {br.branchName} ({br.branchCode})
                </option>
              ))}
        </select>

        <nav aria-label="Primary">
          {CHICK_CITY_NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter(
              (item) => !item.requiredPermission || can(item.requiredPermission),
            );
            if (visibleItems.length === 0) return null;

            return (
              <section key={group.title} className="group">
                <div className="group-title">{group.title}</div>
                <ul className="nav-list">
                  {visibleItems.map((item) => {
                    const isActive =
                      item.href === '/'
                        ? pathname === '/'
                        : pathname === item.href || pathname.startsWith(`${item.href}/`);
                    return (
                      <li key={item.id}>
                        <Link
                          href={item.href}
                          aria-current={isActive ? 'page' : undefined}
                          className={`nav ${isActive ? 'active' : ''}`}
                          onClick={() => setMobileNavOpen(false)}
                        >
                          <span className="nav-left">
                            <span className="nav-ico" aria-hidden="true">
                              {item.icon}
                            </span>
                            <span>{item.label}</span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </nav>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-left">
            <button
              ref={menuBtnRef}
              type="button"
              className="icon-btn mobile-menu-btn"
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
              aria-controls="erp-sidebar"
              onClick={() => setMobileNavOpen((prev) => !prev)}
            >
              <span aria-hidden="true">☰</span>
              <span>Menu</span>
            </button>

            <nav aria-label="Breadcrumb">
              <ol className="crumb-list">
                <li>
                  <Link href="/">Chick City</Link>
                </li>
                <li aria-hidden="true" className="crumb-sep">
                  ·
                </li>
                <li>{branchLabel}</li>
                {crumbParts.map((part, idx) => (
                  <React.Fragment key={`${part}-${idx}`}>
                    <li aria-hidden="true" className="crumb-sep">
                      ›
                    </li>
                    <li
                      aria-current={idx === crumbParts.length - 1 ? 'page' : undefined}
                      className={idx === crumbParts.length - 1 ? 'crumb-current' : undefined}
                    >
                      {part}
                    </li>
                  </React.Fragment>
                ))}
              </ol>
            </nav>
          </div>

          <div className="right">
            <button
              type="button"
              className="cmd-trigger"
              aria-label="Quick search and commands (Command K)"
              onClick={() => {
                setCmdQuery('');
                setCmdOpen(true);
              }}
            >
              <span aria-hidden="true">⌕</span>
              <span className="cmd-text">Quick Jump</span>
              <kbd className="kbd">⌘K</kbd>
            </button>

            <button
              type="button"
              className="icon-btn"
              aria-label={
                resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
              }
              title={
                resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
              }
              onClick={() => {
                toggleComfortScheme();
                pushToast(
                  resolvedTheme === 'dark'
                    ? 'Switched display to Light theme'
                    : 'Switched display to Dark theme',
                );
              }}
            >
              <span aria-hidden="true">{resolvedTheme === 'dark' ? '☀' : '☾'}</span>
            </button>

            {!isOnline ? (
              <span className="badge-pill danger" role="status">
                <span aria-hidden="true">●</span>
                <span>Offline Mode</span>
              </span>
            ) : (
              <Link
                href="/security"
                className={`badge-pill ${user.mfaEnabled ? '' : 'warn'}`}
              >
                <span aria-hidden="true">●</span>
                <span>{user.mfaEnabled ? '2FA Protected' : 'Live Outlet'}</span>
              </Link>
            )}

            <div className="avatar" aria-hidden="true">
              {initials || 'CC'}
            </div>
            <span className="admin">
              {user.fullName} · {user.activeRole.replace('_', ' ')}
            </span>
            <button
              type="button"
              className="btn"
              onClick={async () => {
                await logout();
                router.push('/login');
              }}
            >
              Sign out
            </button>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="content">
          {children}
        </main>
      </div>

      {/* Global Command Palette & Display Preferences (Cmd+K / Ctrl+K) */}
      <ModalDialog
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        eyebrow="COMMAND PALETTE · ⌘K"
        title="Quick Jump & Preferences"
        subtitle="Navigate to any workspace screen, switch branches, or adjust display theme."
        maxWidthPx={540}
      >
        <div className="form-field" style={{ marginBottom: 8 }}>
          <label htmlFor="cc-cmd-search" className="visually-hidden">
            Search modules and screens
          </label>
          <input
            ref={cmdInputRef}
            id="cc-cmd-search"
            type="search"
            className="input"
            placeholder="Jump to Billing, POS, Zomato, Inventory, GST Reports…"
            value={cmdQuery}
            onChange={(e) => setCmdQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && filteredCmdItems[0]) {
                e.preventDefault();
                setCmdOpen(false);
                router.push(filteredCmdItems[0].href);
              }
            }}
          />
        </div>

        <ul className="cmd-list" aria-label="Matching workspace destinations">
          {filteredCmdItems.length === 0 ? (
            <li style={{ padding: '14px 8px', fontSize: 12.5, color: 'var(--muted)' }}>
              No matching screens found for &ldquo;{cmdQuery}&rdquo;.
            </li>
          ) : (
            filteredCmdItems.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="cmd-item"
                  onClick={() => {
                    setCmdOpen(false);
                    router.push(item.href);
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                    <span className="nav-ico" aria-hidden="true">
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                  </span>
                  <span className="cmd-item-sub">{item.groupTitle}</span>
                </button>
              </li>
            ))
          )}
        </ul>

        <div style={{ borderTop: '1px solid var(--line)', marginTop: 14, paddingTop: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
            Display Theme
          </div>
          <div className="theme-pills" role="group" aria-label="Color theme preference">
            {(
              [
                ['system', `System (${systemDark ? 'Dark' : 'Light'})`],
                ['light', 'Light'],
                ['dark', 'Dark'],
              ] as Array<[ThemePreference, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className="theme-pill-btn"
                aria-pressed={preference === val}
                onClick={() => {
                  setPreference(val);
                  pushToast(`Theme set to ${label}`);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </ModalDialog>

      {/* Accessible Persistent/Dismissible Toast Region */}
      {toasts.length > 0 ? (
        <div
          role="region"
          aria-label="Notifications"
          className="toast-region"
          onMouseEnter={() => setToastPaused(true)}
          onMouseLeave={() => setToastPaused(false)}
          onFocus={() => setToastPaused(true)}
          onBlur={() => setToastPaused(false)}
        >
          {toasts.map((t) => (
            <div key={t.id} className="toast">
              <span>{t.message}</span>
              <button
                type="button"
                className="toast-close"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(t.id)}
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
