export interface AccountUser {
  uid: string;
  account_id?: string;
  username: string;
  avatar_url?: string | null;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  user: AccountUser;
}

export interface AuthMethods {
  email: boolean;
  phone: boolean;
}

export interface CodeLoginResult {
  registrationRequired: boolean;
  registrationToken?: string;
  session?: AuthSession;
}

const SESSION_KEY = 'xb_works_cloud_session_v1';
let configuredBase = '/account-api';
let configuredClientId = 'xiaban-web';

export function configureAccountApi(base?: string, clientId?: string): void {
  if (base && base.trim()) configuredBase = base.trim().replace(/\/+$/, '');
  if (clientId && clientId.trim()) configuredClientId = clientId.trim();
}

export function getAccountApiBase(): string {
  const envBase = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ACCOUNT_API_BASE;
  return (envBase || configuredBase).replace(/\/+$/, '');
}

export function getAccountClientId(): string {
  const envClient = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ACCOUNT_CLIENT_ID;
  return envClient || configuredClientId;
}

function apiUrl(path: string): string {
  const base = getAccountApiBase();
  if (base.endsWith('/account-api') && path.startsWith('/api/')) {
    return `${base}${path.slice(4)}`;
  }
  return `${base}${path}`;
}

export function loadSavedSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed?.accessToken || !parsed?.user?.username) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function persistSession(session: AuthSession | null): void {
  try {
    if (!session) localStorage.removeItem(SESSION_KEY);
    else localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch { /* ignore */ }
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(apiUrl(path), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = typeof data?.message === 'string' ? data.message : `请求失败 (${res.status})`;
    const err = new Error(message) as Error & { code?: string; retryAfter?: number; status?: number };
    err.code = data?.code;
    err.retryAfter = typeof data?.retry_after === 'number' ? data.retry_after : undefined;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export async function fetchAuthMethods(): Promise<AuthMethods> {
  try {
    const data = await requestJson<Partial<AuthMethods>>('/api/auth/methods', { method: 'GET' });
    return { email: data.email !== false, phone: Boolean(data.phone) };
  } catch {
    return { email: true, phone: false };
  }
}

export async function sendVerifyCode(identifier: string): Promise<void> {
  await requestJson('/api/auth/code/send', {
    method: 'POST',
    body: JSON.stringify({ identifier: identifier.trim(), purpose: 'login' }),
  });
}

export async function loginWithCode(identifier: string, code: string): Promise<CodeLoginResult> {
  const data = await requestJson<{
    registration_required?: boolean;
    registration_token?: string;
    expires_in?: number;
    access_token?: string;
    refresh_token?: string;
    user?: AccountUser;
  }>('/api/auth/code/login', {
    method: 'POST',
    body: JSON.stringify({
      identifier: identifier.trim(),
      code: code.trim(),
      client_id: getAccountClientId(),
      device_name: '小伴作品云',
    }),
  });

  if (data.registration_required && data.registration_token) {
    return { registrationRequired: true, registrationToken: data.registration_token };
  }
  if (!data.access_token || !data.refresh_token || !data.user) {
    throw new Error('账号服务返回异常，请重试');
  }
  const session: AuthSession = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in || 1800) * 1000,
    user: data.user,
  };
  persistSession(session);
  return { registrationRequired: false, session };
}

export async function completeRegistration(
  registrationToken: string,
  username: string,
  password: string,
): Promise<AuthSession> {
  const data = await requestJson<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    user?: AccountUser;
  }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      registration_token: registrationToken,
      username: username.trim(),
      password,
      client_id: getAccountClientId(),
      device_name: '小伴作品云',
    }),
  });
  if (!data.access_token || !data.refresh_token || !data.user) {
    throw new Error('注册响应异常，请重试');
  }
  const session: AuthSession = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in || 1800) * 1000,
    user: data.user,
  };
  persistSession(session);
  return session;
}

export async function loginWithPassword(identifier: string, password: string): Promise<AuthSession> {
  const data = await requestJson<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    user?: AccountUser;
  }>('/api/auth/password/login', {
    method: 'POST',
    body: JSON.stringify({
      identifier: identifier.trim(),
      password,
      client_id: getAccountClientId(),
      device_name: '小伴作品云',
    }),
  });
  if (!data.access_token || !data.refresh_token || !data.user) {
    throw new Error('账号服务返回异常，请重试');
  }
  const session: AuthSession = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in || 1800) * 1000,
    user: data.user,
  };
  persistSession(session);
  return session;
}

export async function ensureFreshToken(session: AuthSession): Promise<AuthSession> {
  if (Date.now() < session.expiresAt - 60_000) return session;
  const data = await requestJson<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    user?: AccountUser;
  }>('/api/auth/refresh', {
    method: 'POST',
    body: JSON.stringify({ refresh_token: session.refreshToken }),
  });
  if (!data.access_token || !data.refresh_token) {
    persistSession(null);
    throw new Error('登录已过期，请重新登录');
  }
  const next: AuthSession = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in || 1800) * 1000,
    user: data.user || session.user,
  };
  persistSession(next);
  return next;
}

export async function logoutSession(session: AuthSession | null): Promise<void> {
  if (session?.refreshToken) {
    try {
      await requestJson('/api/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refresh_token: session.refreshToken }),
      });
    } catch { /* ignore */ }
  }
  persistSession(null);
}
