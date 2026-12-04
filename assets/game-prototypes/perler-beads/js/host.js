// 小伴运行时协议 2 宿主桥（同时支持在普通浏览器中独立运行）
const STORAGE_KEY = 'perler-bead-studio-v1';

const sdk = typeof globalThis !== 'undefined' ? globalThis.xb : null;
let readyCalled = false;
let saveQueue = Promise.resolve();
let lastStorageError = null;

function notifyStorageStatus(ok, err) {
  lastStorageError = ok ? null : err;
  globalThis.dispatchEvent(new CustomEvent('pb-storage-status', { detail: { ok, error: err } }));
}

export const host = {
  get isNativeHost() {
    return Boolean(sdk);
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

  async loadState() {
    try {
      if (sdk?.storage?.get) {
        const data = await sdk.storage.get(STORAGE_KEY);
        notifyStorageStatus(true, null);
        return data || null;
      }
      const raw = localStorage.getItem(STORAGE_KEY);
      notifyStorageStatus(true, null);
      return raw ? JSON.parse(raw) : null;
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
            localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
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

  canShare() {
    return Boolean(
      (sdk?.can?.('share') && typeof sdk.share === 'function') ||
      (typeof navigator !== 'undefined' && typeof navigator.share === 'function')
    );
  },

  async share({ title, text, query }) {
    if (sdk?.can?.('share') && typeof sdk.share === 'function') {
      return sdk.share({ title, text, query });
    }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      return navigator.share({ title, text });
    }
    throw Object.assign(new Error('当前环境不支持直接分享'), { code: 'unsupported' });
  },

  canSaveFile() {
    return Boolean((sdk?.can?.('files') && typeof sdk.files?.save === 'function') || typeof document !== 'undefined');
  },

  async savePng(dataUrl, filename) {
    if (sdk?.can?.('files') && typeof sdk.files?.save === 'function') {
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      return sdk.files.save({ name: filename, mime: 'image/png', data: base64 });
    }
    // 浏览器独立运行降级为原生下载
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
    // 如果宿主注入了对象但尚未设置 CSS 变量，补齐兜底，不覆盖宿主自带值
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
