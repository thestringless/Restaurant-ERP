import type { Permission, Role } from '@chick-city/shared';

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? '/api/v1';

export interface BranchRoleSummary {
  branchId: string;
  branchCode: string;
  branchName: string;
  role: Role;
  isDefault: boolean;
}

export interface SessionUser {
  id: string;
  organizationId: string;
  email: string;
  fullName: string;
  mfaEnabled: boolean;
  terminalId?: string | null;
  branchRoles: BranchRoleSummary[];
  activeBranchId: string;
  activeRole: Role;
  permissions: Permission[];
}

// Memory-only JWT access token (never written to localStorage/sessionStorage)
let inMemoryAccessToken: string | null = null;
let inMemoryBranchId: string | null = null;
let refreshPromise: Promise<SessionUser | null> | null = null;

export function setApiAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getApiAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setApiActiveBranchId(branchId: string | null): void {
  inMemoryBranchId = branchId;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { message?: string | string[]; errors?: unknown };
    const msg = Array.isArray(body.message)
      ? body.message.join(', ')
      : body.message ?? `Request failed (${res.status})`;
    return new ApiError(res.status, msg, body.errors ?? body);
  } catch {
    return new ApiError(res.status, `Request failed with status ${res.status}`);
  }
}

export async function refreshSessionViaCookie(): Promise<SessionUser | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) {
        inMemoryAccessToken = null;
        return null;
      }
      const data = (await res.json()) as { accessToken: string; user: SessionUser };
      inMemoryAccessToken = data.accessToken;
      if (!inMemoryBranchId) {
        inMemoryBranchId = data.user.activeBranchId;
      }
      return data.user;
    } catch {
      inMemoryAccessToken = null;
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { skipAuthRefresh?: boolean; branchIdOverride?: string } = {},
): Promise<T> {
  const { skipAuthRefresh, branchIdOverride, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);
  if (rest.body && !reqHeaders.has('Content-Type')) {
    reqHeaders.set('Content-Type', 'application/json');
  }
  if (inMemoryAccessToken && !reqHeaders.has('Authorization')) {
    reqHeaders.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }
  const branchToSend = branchIdOverride ?? inMemoryBranchId;
  if (branchToSend && !reqHeaders.has('x-branch-id')) {
    reqHeaders.set('x-branch-id', branchToSend);
  }

  let res = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    headers: reqHeaders,
    credentials: 'include',
  });

  if (res.status === 401 && !skipAuthRefresh && path !== '/auth/login' && path !== '/auth/refresh') {
    const refreshed = await refreshSessionViaCookie();
    if (refreshed && inMemoryAccessToken) {
      reqHeaders.set('Authorization', `Bearer ${inMemoryAccessToken}`);
      res = await fetch(`${API_BASE_URL}${path}`, {
        ...rest,
        headers: reqHeaders,
        credentials: 'include',
      });
    }
  }

  if (!res.ok) {
    throw await parseError(res);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}
