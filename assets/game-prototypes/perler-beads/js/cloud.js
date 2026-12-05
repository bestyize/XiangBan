// 豆豆工坊独立域名云端桥接（https://pindou.xiaban.xyz）
// 支持独立作品分享链接 (/s/<code>)、独立多人房间链接 (/r/<room>)、WebSocket 真联机，
// 以及统一账号 Bearer JWT 云端草稿/收藏双向同步；纯静态预览或离线 App 环境自动优雅降级。

export const CANONICAL_ORIGIN = 'https://pindou.xiaban.xyz';

const cloudState = {
  probed: false,
  available: false,
  publicOrigin: CANONICAL_ORIGIN,
  wsEnabled: false,
  apiBase: '',
  accountApiBase: '/account-api',
  accountClientId: 'xiaban-web',
};

function getCurrentOrigin() {
  try {
    if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
      return window.location.origin;
    }
  } catch (_) {}
  return CANONICAL_ORIGIN;
}

function isLocalhostOrigin(origin) {
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin || '');
}

export async function initCloudBridge() {
  if (cloudState.probed) return cloudState;
  cloudState.probed = true;

  const currentOrigin = getCurrentOrigin();
  if (/^https?:/i.test(currentOrigin)) {
    try {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 1800) : null;
      const res = await fetch('/api/config', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: ctrl?.signal,
      });
      if (timer) clearTimeout(timer);
      if (res.ok) {
        const cfg = await res.json();
        if (cfg && typeof cfg === 'object' && cfg.publicOrigin) {
          cloudState.available = true;
          cloudState.apiBase = '';
          cloudState.publicOrigin = isLocalhostOrigin(currentOrigin)
            ? currentOrigin
            : String(cfg.publicOrigin).replace(/\/+$/, '');
          cloudState.wsEnabled = Boolean(cfg.wsEnabled);
          if (cfg.accountApiBase) cloudState.accountApiBase = String(cfg.accountApiBase);
          if (cfg.accountClientId) cloudState.accountClientId = String(cfg.accountClientId);
          return cloudState;
        }
      }
    } catch (_) {}
  }

  cloudState.available = false;
  cloudState.publicOrigin = CANONICAL_ORIGIN;
  cloudState.wsEnabled = false;
  return cloudState;
}

export function getCloudStatus() {
  return { ...cloudState };
}

export function getCanonicalOrigin() {
  return cloudState.available ? cloudState.publicOrigin : CANONICAL_ORIGIN;
}

export function buildIndependentShareUrl(shortCode) {
  return `${getCanonicalOrigin()}/s/${encodeURIComponent(shortCode)}`;
}

export function buildOfflineShareUrl(token) {
  return `${CANONICAL_ORIGIN}/#share=${encodeURIComponent(token)}`;
}

export function buildRoomInviteUrl(roomCode, { boardMode = 'official', patternId = null } = {}) {
  const q = new URLSearchParams();
  if (boardMode && boardMode !== 'official') q.set('mode', boardMode);
  if (boardMode === 'official' && patternId) q.set('pattern', patternId);
  const qs = q.toString();
  if (cloudState.available) {
    return `${getCanonicalOrigin()}/r/${encodeURIComponent(roomCode)}${qs ? `?${qs}` : ''}`;
  }
  const fallbackQ = new URLSearchParams({ room: roomCode, mode: boardMode || 'official' });
  if (boardMode === 'official' && patternId) fallbackQ.set('pattern', patternId);
  return `${CANONICAL_ORIGIN}/?${fallbackQ.toString()}`;
}

export function getRoomWebSocketUrl(roomCode) {
  if (!cloudState.available || !cloudState.wsEnabled) return '';
  try {
    const origin = getCurrentOrigin();
    const wsOrigin = origin.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return `${wsOrigin}/ws/rooms/${encodeURIComponent(roomCode)}`;
  } catch (_) {
    return '';
  }
}

export function parsePathRoute() {
  try {
    const path = window.location.pathname || '/';
    const shareMatch = path.match(/^\/s\/([A-Za-z0-9_-]{4,32})\/?$/);
    if (shareMatch) return { kind: 'share', code: shareMatch[1] };
    const roomMatch = path.match(/^\/r\/(\d{4,6})\/?$/);
    if (roomMatch) return { kind: 'room', roomCode: roomMatch[1] };
  } catch (_) {}
  return { kind: 'home' };
}

function authHeaders(accessToken) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return headers;
}

// ==================== 独立分享链接 API ====================
export async function createIndependentShare({
  title,
  mode = 'free',
  boardMode = 'free',
  patternId = null,
  gridLabel = '50×50',
  beadCount = 0,
  colorCount = 0,
  token,
  authorName = '手作玩家',
  contributors = [],
  accessToken = null,
}) {
  if (!cloudState.probed) await initCloudBridge();
  if (cloudState.available) {
    try {
      const res = await fetch(`${cloudState.apiBase}/api/shares`, {
        method: 'POST',
        headers: authHeaders(accessToken),
        body: JSON.stringify({
          title,
          mode,
          boardMode,
          patternId,
          gridLabel,
          beadCount,
          colorCount,
          token,
          authorName,
          contributors,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const code = data.code || data.share?.code;
        if (code) {
          return {
            isCloud: true,
            code,
            url: buildIndependentShareUrl(code),
            share: data.share || data,
          };
        }
      }
    } catch (_) {}
  }

  return {
    isCloud: false,
    code: null,
    url: buildOfflineShareUrl(token),
    share: null,
  };
}

export async function fetchIndependentShare(code) {
  if (!code) throw new Error('无效的分享链接');
  if (!cloudState.probed) await initCloudBridge();
  const base = cloudState.available ? cloudState.apiBase : '';
  const res = await fetch(`${base}/api/shares/${encodeURIComponent(code)}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(res.status === 404 ? '该分享作品不存在或已被作者撤回' : '获取分享作品失败');
  }
  return res.json();
}

export async function recordShareFork(code) {
  if (!code || !cloudState.available) return null;
  try {
    const res = await fetch(`${cloudState.apiBase}/api/shares/${encodeURIComponent(code)}/fork`, {
      method: 'POST',
    });
    if (res.ok) return res.json();
  } catch (_) {}
  return null;
}

export function extractShareShortCode(rawText) {
  const str = String(rawText || '').trim();
  const m = str.match(/https?:\/\/[^\s/]+\/s\/([A-Za-z0-9_-]{4,32})/i)
    || str.match(/^\/s\/([A-Za-z0-9_-]{4,32})$/i);
  return m ? m[1] : null;
}

// ==================== 登录账号云端草稿 & 收藏双向同步 API ====================
export async function fetchCloudDrafts(accessToken) {
  if (!cloudState.available || !accessToken) return [];
  const res = await fetch(`${cloudState.apiBase}/api/me/drafts`, {
    method: 'GET',
    headers: authHeaders(accessToken),
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data.items) ? data.items : [];
}

export async function pushCloudDraft(accessToken, draftId, payload) {
  if (!cloudState.available || !accessToken || !draftId || !payload?.token) return null;
  try {
    const res = await fetch(`${cloudState.apiBase}/api/me/drafts/${encodeURIComponent(draftId)}`, {
      method: 'PUT',
      headers: authHeaders(accessToken),
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return data.draft || null;
  } catch (_) {
    return null;
  }
}

export async function deleteCloudDraft(accessToken, draftId) {
  if (!cloudState.available || !accessToken || !draftId) return false;
  try {
    const res = await fetch(`${cloudState.apiBase}/api/me/drafts/${encodeURIComponent(draftId)}`, {
      method: 'DELETE',
      headers: authHeaders(accessToken),
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

export async function fetchCloudWorks(accessToken) {
  if (!cloudState.available || !accessToken) return [];
  const res = await fetch(`${cloudState.apiBase}/api/me/works`, {
    method: 'GET',
    headers: authHeaders(accessToken),
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data.items) ? data.items : [];
}

export async function pushCloudWork(accessToken, payload) {
  if (!cloudState.available || !accessToken || !payload?.token) return null;
  try {
    const res = await fetch(`${cloudState.apiBase}/api/me/works`, {
      method: 'POST',
      headers: authHeaders(accessToken),
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return data.work || null;
  } catch (_) {
    return null;
  }
}

export async function deleteCloudWork(accessToken, workId) {
  if (!cloudState.available || !accessToken || !workId) return false;
  try {
    const res = await fetch(`${cloudState.apiBase}/api/me/works/${encodeURIComponent(workId)}`, {
      method: 'DELETE',
      headers: authHeaders(accessToken),
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

export async function fetchCloudOfficialPatterns() {
  if (!cloudState.available) return [];
  try {
    const res = await fetch(`${cloudState.apiBase}/api/patterns`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return Array.isArray(data.items) ? data.items : [];
  } catch (_) {
    return [];
  }
}

export async function fetchCloudOfficialPattern(patternId) {
  if (!patternId) return null;
  const base = cloudState.apiBase || '';
  try {
    const res = await fetch(`${base}/api/patterns/${encodeURIComponent(patternId)}`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return data.pattern || null;
  } catch (_) {
    return null;
  }
}
