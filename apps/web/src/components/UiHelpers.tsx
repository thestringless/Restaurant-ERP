'use client';

import React, { useCallback, useEffect, useState } from 'react';

export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'color-scheme';

function readStoredPreference(): ThemePreference {
  if (typeof window === 'undefined') return 'system';
  try {
    const val = window.localStorage.getItem(STORAGE_KEY);
    if (val === 'light' || val === 'dark') return val;
  } catch {
    // Ignore storage access errors in restricted browsing contexts
  }
  return 'system';
}

function applyMetaColorScheme(pref: ThemePreference) {
  if (typeof document === 'undefined') return;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = pref === 'system' ? 'light dark' : pref;
  }
}

export function useThemePreference() {
  const [preference, setPreferenceState] = useState<ThemePreference>('system');
  const [systemDark, setSystemDark] = useState(false);

  useEffect(() => {
    const initial = readStoredPreference();
    setPreferenceState(initial);
    applyMetaColorScheme(initial);

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemDark(mq.matches);

    const onMediaChange = (e: MediaQueryListEvent) => {
      // Never remove a user's explicitly stored preference when OS scheme changes
      setSystemDark(e.matches);
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY) return;
      const synced = readStoredPreference();
      setPreferenceState(synced);
      applyMetaColorScheme(synced);
    };

    mq.addEventListener('change', onMediaChange);
    window.addEventListener('storage', onStorage);
    return () => {
      mq.removeEventListener('change', onMediaChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    applyMetaColorScheme(next);
    try {
      if (next === 'system') {
        window.localStorage.removeItem(STORAGE_KEY);
      } else {
        window.localStorage.setItem(STORAGE_KEY, next);
      }
    } catch {
      // Still applied visually even if persistence is blocked
    }
  }, []);

  // Exact two-state comfort toggle protocol: switch to opposite of rendered scheme,
  // reverting to System (removing stored override) when target matches current OS scheme.
  const toggleComfortScheme = useCallback(() => {
    const renderedDark = preference === 'dark' || (preference === 'system' && systemDark);
    const target: 'light' | 'dark' = renderedDark ? 'light' : 'dark';
    const matchesOs = (target === 'dark') === systemDark;
    setPreference(matchesOs ? 'system' : target);
  }, [preference, systemDark, setPreference]);

  const resolvedTheme: 'light' | 'dark' =
    preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;

  return {
    preference,
    systemDark,
    resolvedTheme,
    setPreference,
    toggleComfortScheme,
  };
}

/**
 * Announces a polite status message using native ariaNotify() when available,
 * falling back to a pre-populated polite live region (#cc-sr-announcer).
 */
export function announcePolite(message: string) {
  if (typeof document === 'undefined' || !message.trim()) return;
  const docWithNotify = document as Document & {
    ariaNotify?: (text: string, options?: { priority?: 'normal' | 'high' }) => void;
  };
  if (typeof docWithNotify.ariaNotify === 'function') {
    try {
      docWithNotify.ariaNotify(message, { priority: 'normal' });
      return;
    } catch {
      // Fall through to live region
    }
  }
  const region = document.getElementById('cc-sr-announcer');
  if (region) {
    region.textContent = '';
    window.setTimeout(() => {
      region.textContent = message;
    }, 30);
  }
}

/**
 * Global UI/UX Industry Protocol Runtime:
 * 1. Updates document.title per view (WCAG 2.4.2 Page Titled).
 * 2. Synchronizes aria-invalid with :user-invalid across all forms.
 * 3. Provides WAI-ARIA APG ArrowLeft/ArrowRight/Home/End navigation for all role="tablist" bars.
 * 4. Monitors online/offline browser connectivity (Nielsen Heuristic #1).
 */
export function useUiProtocols(pageTitle: string) {
  const [isOnline, setIsOnline] = useState(true);

  useEffect(() => {
    if (pageTitle) {
      document.title = `${pageTitle} | Chick City Restaurant OS`;
    }
  }, [pageTitle]);

  useEffect(() => {
    setIsOnline(window.navigator.onLine);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const supportsUserInvalid =
      typeof CSS !== 'undefined' && CSS.supports?.('selector(:user-invalid)');

    const syncAriaInvalid = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return;
      if (!target.matches('input, select, textarea')) return;
      const el = target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      const isInvalid = supportsUserInvalid
        ? el.matches(':user-invalid')
        : !el.validity.valid;
      el.setAttribute('aria-invalid', isInvalid ? 'true' : 'false');
      if (!supportsUserInvalid) {
        el.classList.toggle('user-invalid-fallback', isInvalid);
      }
    };

    // Initialize untouched controls to aria-invalid="false" to prevent premature screen reader errors
    document.querySelectorAll<HTMLElement>('input, select, textarea').forEach((el) => {
      if (!el.hasAttribute('aria-invalid')) {
        el.setAttribute('aria-invalid', 'false');
      }
    });

    const onBlur = (e: FocusEvent) => syncAriaInvalid(e.target);
    const onChange = (e: Event) => syncAriaInvalid(e.target);
    const onInput = (e: Event) => {
      if (e.target instanceof HTMLElement && e.target.getAttribute('aria-invalid') === 'true') {
        syncAriaInvalid(e.target);
      }
    };
    const onInvalid = (e: Event) => syncAriaInvalid(e.target);
    const onReset = (e: Event) => {
      const form = e.target;
      if (form instanceof HTMLFormElement) {
        window.setTimeout(() => {
          Array.from(form.elements).forEach((el) => {
            if (el instanceof HTMLElement && el.matches('input, select, textarea')) {
              el.setAttribute('aria-invalid', 'false');
              el.classList.remove('user-invalid-fallback');
            }
          });
        }, 0);
      }
    };

    // WAI-ARIA APG keyboard navigation for all role="tablist" containers
    const onTabKeyDown = (e: KeyboardEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLElement) || target.getAttribute('role') !== 'tab') return;
      const tablist = target.closest('[role="tablist"]');
      if (!tablist) return;
      const tabs = Array.from(
        tablist.querySelectorAll<HTMLElement>('[role="tab"]:not([disabled])'),
      );
      if (tabs.length < 2) return;
      const idx = tabs.indexOf(target);
      if (idx === -1) return;

      let nextIdx: number | null = null;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;

      if (nextIdx !== null) {
        e.preventDefault();
        const nextTab = tabs[nextIdx];
        if (nextTab) {
          nextTab.focus();
          nextTab.click();
        }
      }
    };

    document.addEventListener('blur', onBlur, true);
    document.addEventListener('change', onChange, true);
    document.addEventListener('input', onInput, true);
    document.addEventListener('invalid', onInvalid, true);
    document.addEventListener('reset', onReset, true);
    document.addEventListener('keydown', onTabKeyDown);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('blur', onBlur, true);
      document.removeEventListener('change', onChange, true);
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('invalid', onInvalid, true);
      document.removeEventListener('reset', onReset, true);
      document.removeEventListener('keydown', onTabKeyDown);
    };
  }, []);

  return { isOnline };
}

export function TableSkeleton({
  rows = 5,
  label = 'Loading table data',
}: {
  rows?: number;
  label?: string;
}) {
  return (
    <div
      role="progressbar"
      aria-busy="true"
      aria-label={label}
      className="skeleton-stack"
    >
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="skeleton-row">
          <div className="skeleton-bar" style={{ width: '74%' }} />
          <div className="skeleton-bar" style={{ width: '88%' }} />
          <div className="skeleton-bar" style={{ width: '62%' }} />
          <div className="skeleton-bar" style={{ width: '54%' }} />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  icon = '◎',
  title,
  description,
  action,
}: {
  icon?: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-state-ico" aria-hidden="true">
        {icon}
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action ? <div>{action}</div> : null}
    </div>
  );
}
