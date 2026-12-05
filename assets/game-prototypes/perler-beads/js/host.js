// 小伴运行时协议 2 宿主桥（一套代码同时适配小伴 App 宿主与独立网页版）
// App 宿主优先使用 xb.storage / xb.user.profile / xb.files / xb.share；
// 独立网页版自动使用 IndexedDB（大容量、不卡 localStorage 5MB 墙）并兼容迁移旧 localStorage。
const STORAGE_KEY = 'perler-bead-studio-v2';
const LEGACY_STORAGE_KEY = 'perler-bead-studio-v1';
const IDB_NAME = 'xiaoban-perler-studio';
const IDB_STORE = 'kv';

const sdk = typeof globalThis !== 'undefined' ? globalThis.xb : null;
let readyCalled = false;
let saveQueue = Promise.resolve();
let lastStorageError = null;
let idbPromise = null;

function notifyStorageStatus(ok, err) {
  lastStorageError = ok ? null : err;
  globalThis.dispatchEvent(new CustomEvent('pb-storage-status', { detail: { ok, error: err } }));
}

function openWebDb() {
  if (idbPromise) return idbPromise;
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
  return idbPromise;
}

async function idbGet(key) {
  const db = await openWebDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
}

async function idbSet(key, val) {
  const db = await openWebDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(val, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (_) {
      resolve(false);
    }
  });
}

export const host = {
  get isNativeHost() {
    return Boolean(sdk);
  },

  get storageBackend() {
    if (sdk?.storage?.get) return 'xb.storage';
    if (typeof indexedDB !== 'undefined') return 'IndexedDB';
    return 'localStorage';
  },

  get storageError() {
    return lastStorageError;
  },

  ready() {
    if (readyCalled) return;
    readyCalled = true;
    try {
      Promise.resolve(sdk?.ready?.()).catch(() => {});
    } catch (_) {}
  },

  on(eventName, handler) {
    if (sdk?.on) {
      try {
        sdk.on(eventName, handler);
      } catch (_) {}
    }
  },

  getLayoutMetrics() {
    const safe = sdk?.info?.safeArea || {};
    const capsule = sdk?.info?.capsule || {};
    return {
      safeTop: Number(safe.top) || 0,
      safeRight: Number(safe.right) || 0,
      safeBottom: Number(safe.bottom) || 0,
      safeLeft: Number(safe.left) || 0,
      capsuleTop: Number(capsule.top) || 0,
      capsuleRight: Number(capsule.right) || 0,
      capsuleWidth: Number(capsule.width) || 0,
      capsuleHeight: Number(capsule.height) || 0,
    };
  },

  getLaunchQuery() {
    const params = {};
    try {
      const search = new URLSearchParams(window.location.search);
      for (const [k, v] of search.entries()) {
        params[k] = v;
      }
      if (window.location.hash && window.location.hash.length > 1) {
        const hashStr = window.location.hash.slice(1);
        const hashParams = new URLSearchParams(hashStr.startsWith('?') ? hashStr.slice(1) : hashStr);
        for (const [k, v] of hashParams.entries()) {
          if (!(k in params)) params[k] = v;
        }
      }
      if (sdk?.info?.query && typeof sdk.info.query === 'object') {
        Object.assign(params, sdk.info.query);
      }
    } catch (_) {}
    return params;
  },

  async loadState() {
    try {
      if (sdk?.storage?.get) {
        const data = await sdk.storage.get(STORAGE_KEY);
        if (data) {
          notifyStorageStatus(true, null);
          return data;
        }
        const legacy = await sdk.storage.get(LEGACY_STORAGE_KEY).catch(() => null);
        notifyStorageStatus(true, null);
        return legacy || null;
      }

      // 网页版优先从 IndexedDB 读取（容错降级到 localStorage）
      const fromIdb = await idbGet(STORAGE_KEY);
      if (fromIdb) {
        notifyStorageStatus(true, null);
        return fromIdb;
      }
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed) {
        idbSet(STORAGE_KEY, parsed).catch(() => {});
      }
      notifyStorageStatus(true, null);
      return parsed;
    } catch (err) {
      notifyStorageStatus(false, err);
      return null;
    }
  },

  saveState(state) {
    const snapshot = JSON.parse(JSON.stringify(state));
    saveQueue = saveQueue
      .catch(() => {})
      .then(async () => {
        try {
          if (sdk?.storage?.set) {
            await sdk.storage.set(STORAGE_KEY, snapshot);
          } else {
            const wroteIdb = await idbSet(STORAGE_KEY, snapshot);
            try {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
            } catch (_) {
              if (!wroteIdb) throw new Error('本地存储空间已满');
            }
          }
          notifyStorageStatus(true, null);
        } catch (err) {
          notifyStorageStatus(false, err);
        }
      });
    return saveQueue;
  },

  flush() {
    return saveQueue;
  },

  haptic(style = 'light') {
    try {
      if (sdk?.can?.('haptics') && sdk.haptics?.impact) {
        Promise.resolve(sdk.haptics.impact(style)).catch(() => {});
      }
    } catch (_) {}
  },

  gameStart() {
    try {
      Promise.resolve(sdk?.game?.start?.()).catch(() => {});
    } catch (_) {}
  },

  gameProgress(score) {
    const safeScore = Math.max(0, Math.floor(Number(score) || 0));
    try {
      Promise.resolve(sdk?.game?.progress?.({ score: safeScore })).catch(() => {});
    } catch (_) {}
  },

  gameResult(score) {
    const safeScore = Math.max(0, Math.floor(Number(score) || 0));
    try {
      Promise.resolve(sdk?.game?.result?.({ score: safeScore })).catch(() => {});
    } catch (_) {}
  },

  canProfile() {
    return Boolean(sdk?.can?.('profile') && typeof sdk.user?.profile === 'function');
  },

  async getProfile() {
    if (!this.canProfile()) return null;
    try {
      const profile = await sdk.user.profile();
      if (!profile) return null;
      return {
        openId: profile.openId || profile.id || null,
        nickname: profile.nickname || profile.name || '小伴手作玩家',
        avatar: profile.avatar || null,
      };
    } catch (_) {
      return null;
    }
  },

  canCopy() {
    return Boolean(
      (sdk?.can?.('clipboard') && typeof sdk.clipboard?.writeText === 'function') ||
      (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) ||
      typeof document !== 'undefined'
    );
  },

  async copyText(text) {
    const str = String(text ?? '');
    if (sdk?.can?.('clipboard') && typeof sdk.clipboard?.writeText === 'function') {
      await sdk.clipboard.writeText(str);
      return { ok: true };
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(str);
        return { ok: true };
      } catch (_) {}
    }
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return { ok: true, fallback: true };
  },

  canShare() {
    return Boolean(
      (sdk?.can?.('share') && typeof sdk.share === 'function') ||
      (typeof navigator !== 'undefined' && typeof navigator.share === 'function')
    );
  },

  async share({ title, text, query, url }) {
    if (sdk?.can?.('share') && typeof sdk.share === 'function') {
      return sdk.share({ title, text, query });
    }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      return navigator.share({ title, text, url });
    }
    throw Object.assign(new Error('当前环境不支持系统直享，已为你复制分享链接'), { code: 'unsupported' });
  },

  canSaveFile() {
    return Boolean((sdk?.can?.('files') && typeof sdk.files?.save === 'function') || typeof document !== 'undefined');
  },

  async savePng(dataUrl, filename) {
    if (sdk?.can?.('files') && typeof sdk.files?.save === 'function') {
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      return sdk.files.save({ name: filename, mime: 'image/png', data: base64 });
    }
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    return { ok: true, fallback: true };
  },
};

export function bindSafeAreaAndCapsule(onChange) {
  const apply = () => {
    const m = host.getLayoutMetrics();
    const root = document.documentElement;
    if (m.safeTop > 0) root.style.setProperty('--xb-safe-top', `${m.safeTop}px`);
    if (m.safeRight > 0) root.style.setProperty('--xb-safe-right', `${m.safeRight}px`);
    if (m.safeBottom > 0) root.style.setProperty('--xb-safe-bottom', `${m.safeBottom}px`);
    if (m.safeLeft > 0) root.style.setProperty('--xb-safe-left', `${m.safeLeft}px`);
    if (m.capsuleWidth > 0) {
      root.style.setProperty('--xb-capsule-top', `${m.capsuleTop}px`);
      root.style.setProperty('--xb-capsule-right', `${m.capsuleRight}px`);
      root.style.setProperty('--xb-capsule-width', `${m.capsuleWidth}px`);
      root.style.setProperty('--xb-capsule-height', `${m.capsuleHeight}px`);
      root.classList.add('has-host-capsule');
    }
    onChange?.(m);
  };

  apply();
  host.on('safearea', apply);
  window.addEventListener('resize', apply, { passive: true });
  return apply;
}
