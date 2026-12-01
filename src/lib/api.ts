let inMemoryAccessToken: string | null = null;
let inFlightRefresh: Promise<{ ok: boolean; status: number; message?: string; user?: any }> | null = null;

const SESSION_HINT_KEY = 'medicore_has_session';
const sessionExpiredListeners = new Set<(reason: string) => void>();

const PUBLIC_AUTH_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/register-admin-hr',
  '/api/auth/hr-signup',
  '/api/auth/refresh',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
  '/api/auth/setup-admin',
  '/api/auth/setup-status',
  '/api/auth/registration-meta',
  '/api/auth/send-otp',
  '/api/auth/verify-otp',
  '/api/auth/logout',
  '/api/admin/exists',
  '/api/demo-accounts',
]);

export function markSessionActive(active: boolean) {
  if (typeof window === 'undefined') return;
  try {
    if (active) {
      window.localStorage.setItem(SESSION_HINT_KEY, '1');
    } else {
      window.localStorage.removeItem(SESSION_HINT_KEY);
    }
  } catch {
    // Ignore storage quota/privacy errors
  }
}

export function hasSessionActive(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SESSION_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function onSessionExpired(cb: (reason: string) => void): () => void {
  sessionExpiredListeners.add(cb);
  return () => {
    sessionExpiredListeners.delete(cb);
  };
}

function notifySessionExpired(reason: string) {
  for (const listener of sessionExpiredListeners) {
    try {
      listener(reason);
    } catch {
      // Continue notifying remaining listeners
    }
  }
}

export function setAccessToken(token: string | null) {
  inMemoryAccessToken = token;
  if (token) {
    markSessionActive(true);
  }
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export class ApiError extends Error {
  status: number;
  details: any;
  constructor(status: number, message: string, details?: any) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export async function refreshSession(): Promise<{ ok: boolean; status: number; message?: string; user?: any }> {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'MediCore-HMS',
        },
        body: JSON.stringify({}),
        credentials: 'include',
      });
      const ct = res.headers.get('content-type') || '';
      const data: any = ct.includes('application/json') ? await res.json().catch(() => ({})) : {};
      const nextToken = data?.accessToken || data?.token || null;
      if (!res.ok || !nextToken) {
        inMemoryAccessToken = null;
        markSessionActive(false);
        return {
          ok: false,
          status: res.status,
          message: data?.error || 'Session expired. Please sign in again.',
        };
      }
      setAccessToken(nextToken);
      return { ok: true, status: res.status, user: data.user };
    } catch {
      return {
        ok: false,
        status: 0,
        message: 'Server connection error. Unable to reach the server.',
      };
    } finally {
      inFlightRefresh = null;
    }
  })();
  return inFlightRefresh;
}

export async function apiRequest<T = any>(
  path: string,
  options: {
    method?: string;
    body?: any;
    headers?: Record<string, string>;
    _retried?: boolean;
  } = {}
): Promise<T> {
  const { method = 'GET', body, headers = {}, _retried = false } = options;
  const reqHeaders: Record<string, string> = {
    'X-Requested-With': 'MediCore-HMS',
    ...headers,
  };
  if (inMemoryAccessToken) {
    reqHeaders['Authorization'] = `Bearer ${inMemoryAccessToken}`;
  }
  let fetchBody: BodyInit | undefined;
  if (body instanceof FormData) {
    fetchBody = body;
  } else if (body !== undefined && body !== null) {
    reqHeaders['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: reqHeaders,
      body: fetchBody,
      credentials: 'include',
    });
  } catch {
    throw new ApiError(0, 'Server connection error. Unable to reach the server.');
  }

  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();

  if (!res.ok) {
    const msg =
      (data && typeof data === 'object' && (data.error || data.message)) ||
      (res.status >= 500 ? 'Database or server error occurred. Please try again.' : `Request failed (${res.status})`);
    const basePath = String(path).split('?')[0];
    const isPublicAuth = PUBLIC_AUTH_PATHS.has(basePath);
    const shouldTryRefresh =
      res.status === 401 &&
      !isPublicAuth &&
      !_retried &&
      Boolean(
        inMemoryAccessToken ||
          hasSessionActive() ||
          (data && typeof data === 'object' && data.error === 'Access token expired.')
      );

    if (shouldTryRefresh) {
      const hadSession = Boolean(inMemoryAccessToken || hasSessionActive());
      const refResult = await refreshSession();
      if (refResult.ok) {
        return apiRequest<T>(path, { ...options, _retried: true });
      }
      if (hadSession && refResult.status !== 0) {
        notifySessionExpired(refResult.message || 'Session expired. Please sign in again.');
      }
      throw new ApiError(refResult.status || 401, refResult.message || msg, data);
    }

    throw new ApiError(res.status, msg, data);
  }
  return data as T;
}

export function buildWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const base = `${proto}//${window.location.host}/ws`;
  return inMemoryAccessToken ? `${base}?token=${encodeURIComponent(inMemoryAccessToken)}` : base;
}
