'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { getPermissionsForRole, hasPermission, type Permission } from '@chick-city/shared';
import {
  API_BASE_URL,
  apiFetch,
  refreshSessionViaCookie,
  setApiAccessToken,
  setApiActiveBranchId,
  type SessionUser,
} from './api-client';

export interface BranchItem {
  id: string;
  code: string;
  name: string;
  city: string;
  state: string;
  stateCode: string;
  gstin: string | null;
  fssaiLicense: string | null;
  phone: string | null;
  address: string | null;
  isActive: boolean;
}

interface AuthContextValue {
  status: 'loading' | 'authenticated' | 'unauthenticated';
  user: SessionUser | null;
  branches: BranchItem[];
  activeBranchId: string;
  setActiveBranchId: (branchId: string) => void;
  can: (permission: Permission) => boolean;
  loginWithPassword: (
    email: string,
    password: string,
  ) => Promise<{ mfaRequired: true; mfaChallengeToken: string } | { mfaRequired: false }>;
  completeMfaChallenge: (mfaChallengeToken: string, code: string) => Promise<void>;
  loginWithTerminalPin: (branchId: string, pin: string, terminalToken: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  reloadBranches: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<'loading' | 'authenticated' | 'unauthenticated'>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [activeBranchId, setActiveBranchIdState] = useState<string>('');

  const loadBranches = useCallback(async (branchIdHint?: string) => {
    try {
      const data = await apiFetch<{ branches: BranchItem[] }>('/branches', {
        branchIdOverride: branchIdHint,
      });
      setBranches(data.branches);
    } catch {
      setBranches([]);
    }
  }, []);

  const applyAuthenticatedUser = useCallback(
    async (nextUser: SessionUser) => {
      setUser(nextUser);
      setActiveBranchIdState(nextUser.activeBranchId);
      setApiActiveBranchId(nextUser.activeBranchId);
      setStatus('authenticated');
      await loadBranches(nextUser.activeBranchId);
    },
    [loadBranches],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const restored = await refreshSessionViaCookie();
      if (!active) return;
      if (restored) {
        await applyAuthenticatedUser(restored);
      } else {
        setStatus('unauthenticated');
      }
    })();
    return () => {
      active = false;
    };
  }, [applyAuthenticatedUser]);

  const setActiveBranchId = useCallback(
    (branchId: string) => {
      setActiveBranchIdState(branchId);
      setApiActiveBranchId(branchId);
      if (user) {
        const matchedRole = user.branchRoles.find((r) => r.branchId === branchId);
        const nextRole =
          matchedRole?.role ??
          (user.branchRoles.some((r) => r.role === 'OWNER') ? 'OWNER' : user.activeRole);
        setUser({
          ...user,
          activeBranchId: branchId,
          activeRole: nextRole,
          permissions: getPermissionsForRole(nextRole),
        });
      }
    },
    [user],
  );

  const can = useCallback(
    (permission: Permission) => {
      if (!user) return false;
      return hasPermission(user.activeRole, permission);
    },
    [user],
  );

  const loginWithPassword = useCallback(
    async (email: string, password: string) => {
      const res = await apiFetch<
        | { mfaRequired: true; mfaChallengeToken: string }
        | { mfaRequired: false; accessToken: string; user: SessionUser }
      >('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
        skipAuthRefresh: true,
      });

      if (res.mfaRequired) {
        return { mfaRequired: true as const, mfaChallengeToken: res.mfaChallengeToken };
      }

      setApiAccessToken(res.accessToken);
      await applyAuthenticatedUser(res.user);
      return { mfaRequired: false as const };
    },
    [applyAuthenticatedUser],
  );

  const completeMfaChallenge = useCallback(
    async (mfaChallengeToken: string, code: string) => {
      const res = await apiFetch<{ accessToken: string; user: SessionUser }>('/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ mfaChallengeToken, code }),
        skipAuthRefresh: true,
      });
      setApiAccessToken(res.accessToken);
      await applyAuthenticatedUser(res.user);
    },
    [applyAuthenticatedUser],
  );

  const loginWithTerminalPin = useCallback(
    async (branchId: string, pin: string, terminalToken: string) => {
      const res = await fetch(`${API_BASE_URL}/auth/pin-login`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'x-terminal-token': terminalToken,
        },
        body: JSON.stringify({ branchId, pin }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? 'Terminal PIN sign-in failed.');
      }
      const data = (await res.json()) as { accessToken: string; user: SessionUser };
      setApiAccessToken(data.accessToken);
      await applyAuthenticatedUser(data.user);
    },
    [applyAuthenticatedUser],
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST', skipAuthRefresh: true });
    } finally {
      setApiAccessToken(null);
      setApiActiveBranchId(null);
      setUser(null);
      setBranches([]);
      setActiveBranchIdState('');
      setStatus('unauthenticated');
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    const res = await apiFetch<{ user: SessionUser }>('/auth/me');
    setUser(res.user);
  }, []);

  const reloadBranches = useCallback(async () => {
    await loadBranches(activeBranchId);
  }, [activeBranchId, loadBranches]);

  return (
    <AuthContext.Provider
      value={{
        status,
        user,
        branches,
        activeBranchId,
        setActiveBranchId,
        can,
        loginWithPassword,
        completeMfaChallenge,
        loginWithTerminalPin,
        logout,
        refreshProfile,
        reloadBranches,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
