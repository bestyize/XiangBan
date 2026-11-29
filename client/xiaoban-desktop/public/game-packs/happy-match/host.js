// Xiaoban V2 runtime protocol wrapper for 快乐大消除.
// Talks to globalThis.xb when hosted, and degrades to plain browser APIs otherwise.

const STORAGE_KEY = 'happy-match-v2';

const defaultState = () => ({
  bestScores: {},
  bestStars: {},
  unlockedLevel: 3,
  muted: false,
  musicEnabled: true,
  sfxEnabled: true,
});

const getXb = () => globalThis.xb;

const toScore = (score) => {
  const n = Math.floor(Number(score));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const normalizeState = (raw) => {
  const base = defaultState();
  if (!isPlainObject(raw)) return base;
  return {
    ...base,
    ...raw,
    bestScores: isPlainObject(raw.bestScores) ? raw.bestScores : base.bestScores,
    bestStars: isPlainObject(raw.bestStars) ? raw.bestStars : base.bestStars,
    unlockedLevel: Number.isFinite(Number(raw.unlockedLevel))
      ? Math.max(1, Math.floor(Number(raw.unlockedLevel)))
      : base.unlockedLevel,
    muted: Boolean(raw.muted),
    musicEnabled: raw.musicEnabled === undefined ? base.musicEnabled : Boolean(raw.musicEnabled),
    sfxEnabled: raw.sfxEnabled === undefined ? base.sfxEnabled : Boolean(raw.sfxEnabled),
  };
};

const parseMaybeJson = (value) => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

let readyCalled = false;
let storageQueue = Promise.resolve();

const enqueue = (task) => {
  const run = storageQueue.then(task, task);
  storageQueue = run.catch(() => {});
  return run;
};

const readLocal = () => {
  try {
    return parseMaybeJson(globalThis.localStorage?.getItem(STORAGE_KEY) ?? null);
  } catch {
    return null;
  }
};

const writeLocal = (json) => {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, json);
  } catch {
    // Storage may be full or blocked; progress is simply not persisted.
  }
};

const callGame = (method, ...args) => {
  try {
    const game = getXb()?.game;
    if (typeof game?.[method] === 'function') game[method](...args);
  } catch {
    // Host errors must never break gameplay.
  }
};

export const host = {
  ready() {
    if (readyCalled) return;
    readyCalled = true;
    try {
      getXb()?.ready?.();
    } catch {
      // Ignore host failures.
    }
  },

  loadState() {
    return enqueue(async () => {
      const xb = getXb();
      if (xb?.storage?.get) {
        try {
          const value = parseMaybeJson(await xb.storage.get(STORAGE_KEY));
          if (isPlainObject(value)) return normalizeState(value);
        } catch {
          // Fall through to localStorage.
        }
      }
      return normalizeState(readLocal());
    });
  },

  saveState(data) {
    const snapshot = normalizeState(data);
    return enqueue(async () => {
      const xb = getXb();
      if (xb?.storage?.set) {
        try {
          // The host serializes plain JSON-compatible objects itself.
          await xb.storage.set(STORAGE_KEY, snapshot);
          return true;
        } catch {
          // Fall through to localStorage.
        }
      }
      writeLocal(JSON.stringify(snapshot));
      return true;
    });
  },

  gameStart() {
    callGame('start');
  },

  gameProgress(score) {
    callGame('progress', { score: toScore(score) });
  },

  gameResult(score) {
    callGame('result', { score: toScore(score) });
  },

  haptic(style = 'light') {
    try {
      const xb = getXb();
      if (xb?.can?.('haptics')) xb.haptics?.impact?.(style);
    } catch {
      // Haptics are optional.
    }
  },

  canShare() {
    try {
      return Boolean(getXb()?.can?.('share'));
    } catch {
      return false;
    }
  },

  async share({ title, text, query } = {}) {
    try {
      const xb = getXb();
      if (!xb?.can?.('share') || typeof xb.share !== 'function') return false;
      await xb.share({ title, text, query });
      return true;
    } catch {
      return false;
    }
  },

  // Returns an unsubscribe function for the document fallback.
  on(event, fn) {
    if (typeof fn !== 'function') return () => {};
    let lastAt = -Infinity;
    const handler = (...args) => {
      // The host event and the visibilitychange fallback can both fire; collapse duplicates.
      const now = Date.now();
      if (now - lastAt < 100) return;
      lastAt = now;
      fn(...args);
    };
    try {
      getXb()?.on?.(event, handler);
    } catch {
      // Ignore host failures.
    }
    if ((event === 'hide' || event === 'show') && typeof document !== 'undefined') {
      const onVisibility = () => {
        const hidden = document.visibilityState === 'hidden';
        if ((event === 'hide') === hidden) handler();
      };
      document.addEventListener('visibilitychange', onVisibility);
      return () => document.removeEventListener('visibilitychange', onVisibility);
    }
    return () => {};
  },

  getInsets() {
    const zeroBox = { top: 0, right: 0, bottom: 0, left: 0 };
    let info = null;
    try {
      const raw = getXb()?.info;
      info = typeof raw === 'function' ? raw.call(getXb()) : raw;
    } catch {
      info = null;
    }
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const safe = info?.safeArea ?? {};
    const cap = info?.capsule ?? {};
    return {
      safeArea: {
        top: num(safe.top),
        right: num(safe.right),
        bottom: num(safe.bottom),
        left: num(safe.left),
      },
      capsule: {
        ...zeroBox,
        x: num(cap.x),
        y: num(cap.y),
        width: num(cap.width),
        height: num(cap.height),
        top: num(cap.top),
        right: num(cap.right),
        bottom: num(cap.bottom),
        left: num(cap.left),
      },
    };
  },
};

export default host;
