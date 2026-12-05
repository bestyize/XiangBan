// 相伴统一账号中心登录与注册客户端（对齐 account.xiangban.xyz & server-vote/web/src/lib/accountApi.ts）
// 通过同源代理 /account-api/auth/* 实现邮箱验证码登录/首次注册、账号密码登录、JWT 自动续期与登出。

const SESSION_KEY = 'xb_pindou_account_session_v1';

let configuredBase = '/account-api';
let configuredClientId = 'xiaban-web';
let refreshInFlight = null;

export function configureAccountAuth({ apiBase, clientId } = {}) {
  if (apiBase && String(apiBase).trim()) {
    configuredBase = String(apiBase).trim().replace(/\/+$/, '');
  }
  if (clientId && String(clientId).trim()) {
    configuredClientId = String(clientId).trim();
  }
}

export function getAccountConfig() {
  return { apiBase: configuredBase, clientId: configuredClientId };
}

function buildAuthUrl(path) {
  const base = configuredBase;
  if (base.endsWith('/account-api') && path.startsWith('/api/')) {
    return `${base}${path.slice(4)}`;
  }
  return `${base}${path}`;
}

export function loadAuthSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.accessToken || !parsed?.user?.username) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

export function saveAuthSession(session) {
  try {
    if (!session) localStorage.removeItem(SESSION_KEY);
    else localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch (_) {}
}

async function requestAuthJson(path, init = {}) {
  let res;
  try {
    res = await fetch(buildAuthUrl(path), {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(init.headers || {}),
      },
    });
  } catch (_) {
    const err = new Error('当前无法连接统一账号服务，请检查网络或使用本地体验登录');
    err.code = 'network_error';
    throw err;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = typeof data?.message === 'string' && data.message.trim()
      ? data.message
      : (res.status === 404 ? '当前环境未挂载统一账号代理（本地预览可使用离线体验登录）' : `请求失败 (${res.status})`);
    const err = new Error(message);
    err.code = data?.code || (res.status === 404 ? 'proxy_unavailable' : 'request_failed');
    err.status = res.status;
    err.retryAfter = typeof data?.retry_after === 'number' ? data.retry_after : undefined;
    throw err;
  }
  return data;
}

export async function fetchAuthMethods() {
  try {
    const data = await requestAuthJson('/api/auth/methods', { method: 'GET' });
    return {
      available: true,
      email: data.email !== false,
      phone: Boolean(data.phone),
    };
  } catch (_) {
    return {
      available: false,
      email: true,
      phone: false,
    };
  }
}

export async function sendVerifyCode(identifier) {
  const clean = String(identifier || '').trim();
  if (!clean) throw new Error('请输入邮箱或账号标识');
  return requestAuthJson('/api/auth/code/send', {
    method: 'POST',
    body: JSON.stringify({ identifier: clean, purpose: 'login' }),
  });
}

export async function loginWithCode(identifier, code) {
  const data = await requestAuthJson('/api/auth/code/login', {
    method: 'POST',
    body: JSON.stringify({
      identifier: String(identifier || '').trim(),
      code: String(code || '').trim(),
      client_id: configuredClientId,
      device_name: '豆豆工坊',
    }),
  });

  if (data.registration_required && data.registration_token) {
    return {
      registrationRequired: true,
      registrationToken: data.registration_token,
    };
  }
  if (!data.access_token || !data.refresh_token || !data.user) {
    throw new Error('账号服务返回异常，请重试');
  }
  const session = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in || 1800) * 1000,
    user: data.user,
  };
  saveAuthSession(session);
  return { registrationRequired: false, session };
}

export async function completeRegistration(registrationToken, username, password) {
  const data = await requestAuthJson('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      registration_token: registrationToken,
      username: String(username || '').trim(),
      password: String(password || ''),
      client_id: configuredClientId,
      device_name: '豆豆工坊',
    }),
  });
  if (!data.access_token || !data.refresh_token || !data.user) {
    throw new Error('注册响应异常，请重试');
  }
  const session = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in || 1800) * 1000,
    user: data.user,
  };
  saveAuthSession(session);
  return session;
}

export async function loginWithPassword(identifier, password) {
  const data = await requestAuthJson('/api/auth/password/login', {
    method: 'POST',
    body: JSON.stringify({
      identifier: String(identifier || '').trim(),
      password: String(password || ''),
      client_id: configuredClientId,
      device_name: '豆豆工坊',
    }),
  });
  if (!data.access_token || !data.refresh_token || !data.user) {
    throw new Error('账号服务返回异常，请重试');
  }
  const session = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in || 1800) * 1000,
    user: data.user,
  };
  saveAuthSession(session);
  return session;
}

export async function ensureFreshAuthSession() {
  const session = loadAuthSession();
  if (!session) return null;
  if (Date.now() < (session.expiresAt || 0) - 60_000) {
    return session;
  }
  if (!session.refreshToken) {
    saveAuthSession(null);
    return null;
  }
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const data = await requestAuthJson('/api/auth/refresh', {
        method: 'POST',
        body: JSON.stringify({ refresh_token: session.refreshToken }),
      });
      if (!data.access_token || !data.refresh_token) {
        saveAuthSession(null);
        return null;
      }
      const next = {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresAt: Date.now() + (data.expires_in || 1800) * 1000,
        user: data.user || session.user,
      };
      saveAuthSession(next);
      return next;
    } catch (_) {
      saveAuthSession(null);
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function logoutAccountSession() {
  const session = loadAuthSession();
  if (session?.refreshToken) {
    try {
      await requestAuthJson('/api/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refresh_token: session.refreshToken }),
      });
    } catch (_) {}
  }
  saveAuthSession(null);
}
