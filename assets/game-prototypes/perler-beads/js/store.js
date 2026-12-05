// 豆豆工坊 - 统一状态管理、草稿箱、软木板陈列馆、分享与账号持久化（纯 ES 模块，零外部依赖）

const MAX_DRAFTS = 30;
const MAX_COLLECTION = 40;
const MAX_SHARED_WORKS = 100;
const SAVE_DEBOUNCE_MS = 250;

const PIN_COLORS = ['#E66858', '#F38B3C', '#58A36D', '#6A9FD8', '#A98BE0', '#F27D98'];
const SHARE_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function createDefaultState() {
  return {
    version: 2,
    account: {
      loggedIn: false,
      openId: null,
      nickname: '手作访客',
      avatar: null,
      avatarColor: '#E66858',
      lastSyncAt: null,
    },
    settings: {
      muted: false,
      haptics: true,
      showGridCoords: true,
      defaultUnderlay: false,
    },
    drafts: {},
    collection: [],
    sharedWorks: [],
    stats: {
      totalBeadsPlaced: 0,
      completedCount: 0,
      coopSessions: 0,
      sharedCount: 0,
    },
  };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function generateId(prefix = 'id') {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function generateShareCode() {
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    const idx = Math.floor(Math.random() * SHARE_CODE_CHARS.length);
    code += SHARE_CODE_CHARS[idx];
  }
  return `DD-${code}`;
}

function randomTiltDeg() {
  const raw = Math.random() * 4.8 - 2.4;
  return Number(raw.toFixed(2));
}

function capDrafts(draftsMap) {
  const entries = Object.entries(draftsMap).filter(([, val]) => isPlainObject(val));
  if (entries.length <= MAX_DRAFTS) {
    return Object.fromEntries(entries);
  }
  entries.sort((a, b) => (Number(b[1].updatedAt) || 0) - (Number(a[1].updatedAt) || 0));
  return Object.fromEntries(entries.slice(0, MAX_DRAFTS));
}

function migratePersistedState(raw) {
  const base = createDefaultState();
  if (!isPlainObject(raw)) {
    return base;
  }

  // 合并账号信息
  if (isPlainObject(raw.account)) {
    base.account = {
      ...base.account,
      ...raw.account,
      loggedIn: Boolean(raw.account.loggedIn),
      nickname: typeof raw.account.nickname === 'string' && raw.account.nickname.trim()
        ? raw.account.nickname
        : (raw.account.loggedIn ? '手作玩家' : base.account.nickname),
      avatarColor: raw.account.avatarColor || base.account.avatarColor,
    };
  }

  // 合并设置（兼容旧版顶层 muted / showNumbers / showUnderlay 字段）
  const rawSettings = isPlainObject(raw.settings) ? raw.settings : {};
  base.settings = {
    muted: typeof rawSettings.muted === 'boolean'
      ? rawSettings.muted
      : Boolean(raw.muted),
    haptics: typeof rawSettings.haptics === 'boolean'
      ? rawSettings.haptics
      : base.settings.haptics,
    showGridCoords: typeof rawSettings.showGridCoords === 'boolean'
      ? rawSettings.showGridCoords
      : (typeof raw.showNumbers === 'boolean' ? raw.showNumbers : base.settings.showGridCoords),
    defaultUnderlay: typeof rawSettings.defaultUnderlay === 'boolean'
      ? rawSettings.defaultUnderlay
      : (typeof raw.showUnderlay === 'boolean' ? raw.showUnderlay : base.settings.defaultUnderlay),
  };

  // 合并草稿（仅保留 v2 有效草稿，避免旧版 v1 废弃图纸产生未命名空草稿）
  const mergedDrafts = {};
  if (isPlainObject(raw.drafts)) {
    for (const [key, draft] of Object.entries(raw.drafts)) {
      if (!isPlainObject(draft)) continue;
      const id = String(draft.id || key);
      const cellsCount = isPlainObject(draft.cells) ? Object.keys(draft.cells).length : 0;
      const beadCount = Number.isFinite(Number(draft.beadCount)) ? Number(draft.beadCount) : cellsCount;
      const validMode = draft.mode === 'official' || draft.mode === 'free' || draft.mode === 'photo' || draft.mode === 'coop';
      if (!validMode || (!draft.title && beadCount === 0)) continue;
      mergedDrafts[id] = {
        ...draft,
        id,
        title: String(draft.title || '拼豆草稿'),
        beadCount,
        targetCount: Math.max(0, Number(draft.targetCount) || 0),
        updatedAt: Number(draft.updatedAt) || Date.now(),
      };
    }
  }
  base.drafts = capDrafts(mergedDrafts);

  // 合并陈列馆与分享记录
  if (Array.isArray(raw.collection)) {
    base.collection = raw.collection
      .filter((item) => isPlainObject(item))
      .slice(0, MAX_COLLECTION)
      .map((item, idx) => ({
        ...item,
        id: item.id || generateId('work'),
        pinColor: item.pinColor || PIN_COLORS[idx % PIN_COLORS.length],
        tiltDeg: typeof item.tiltDeg === 'number' ? item.tiltDeg : randomTiltDeg(),
        createdAt: Number(item.createdAt) || Date.now(),
        sharedCount: Math.max(0, Number(item.sharedCount) || 0),
      }));
  }

  if (Array.isArray(raw.sharedWorks)) {
    base.sharedWorks = raw.sharedWorks
      .filter((item) => isPlainObject(item))
      .slice(0, MAX_SHARED_WORKS);
  }

  // 合并统计数据（兼容旧版顶层 totalBeadsPlaced）
  const rawStats = isPlainObject(raw.stats) ? raw.stats : {};
  const legacyBeads = Number(raw.totalBeadsPlaced) || 0;
  base.stats = {
    totalBeadsPlaced: Math.max(0, Number(rawStats.totalBeadsPlaced ?? legacyBeads) || 0),
    completedCount: Math.max(
      0,
      Number(rawStats.completedCount ?? base.collection.length) || 0,
    ),
    coopSessions: Math.max(0, Number(rawStats.coopSessions) || 0),
    sharedCount: Math.max(0, Number(rawStats.sharedCount ?? base.sharedWorks.length) || 0),
  };

  return base;
}

/**
 * 格式化耗时文本，如 "12分05秒" 或 "48秒"
 * @param {number} sec
 * @returns {string}
 */
export function formatElapsed(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const rem = total % 60;
  if (hours > 0) {
    return `${hours}小时${String(mins).padStart(2, '0')}分${String(rem).padStart(2, '0')}秒`;
  }
  return mins > 0 ? `${mins}分${String(rem).padStart(2, '0')}秒` : `${rem}秒`;
}

/**
 * 创建应用状态仓库
 * @param {{ loadState?: () => Promise<any>, saveState?: (state: any) => any }} host
 */
export function createStore(host) {
  let state = createDefaultState();
  const listeners = new Set();
  let saveTimer = null;

  function notify() {
    for (const listener of listeners) {
      try {
        listener(state);
      } catch (_) {}
    }
  }

  function persistNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!host || typeof host.saveState !== 'function') return Promise.resolve();
    try {
      const snapshot = JSON.parse(JSON.stringify(state));
      return Promise.resolve(host.saveState(snapshot)).catch(() => {});
    } catch (_) {
      return Promise.resolve();
    }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      persistNow();
    }, SAVE_DEBOUNCE_MS);
  }

  return {
    async init() {
      let loaded = null;
      if (host && typeof host.loadState === 'function') {
        try {
          loaded = await host.loadState();
        } catch (_) {
          loaded = null;
        }
      }
      state = migratePersistedState(loaded);
      notify();
      return state;
    },

    getState() {
      return state;
    },

    subscribe(listener) {
      if (typeof listener !== 'function') {
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    flush() {
      return persistNow();
    },

    login({ nickname, openId, avatar } = {}) {
      const cleanName = typeof nickname === 'string' && nickname.trim()
        ? nickname.trim()
        : (state.account.loggedIn && state.account.nickname ? state.account.nickname : '手作玩家');
      state.account = {
        ...state.account,
        loggedIn: true,
        openId: openId !== undefined ? openId : state.account.openId,
        nickname: cleanName,
        avatar: avatar !== undefined ? avatar : state.account.avatar,
        avatarColor: state.account.avatarColor || '#E66858',
        lastSyncAt: Date.now(),
      };
      // 登录无缝保留本地所有草稿与陈列馆作品
      persistNow();
      notify();
      return state.account;
    },

    logout() {
      // 退出登录仅切换回访客状态，保留全部本地草稿与陈列馆作品
      state.account = {
        ...state.account,
        loggedIn: false,
        openId: null,
        nickname: '手作访客',
        avatar: null,
      };
      persistNow();
      notify();
      return state.account;
    },

    updateSettings(patch) {
      if (!isPlainObject(patch)) return state.settings;
      state.settings = {
        ...state.settings,
        ...patch,
      };
      scheduleSave();
      notify();
      return state.settings;
    },

    saveDraft(draft) {
      if (!isPlainObject(draft)) return null;
      const id = draft.id ? String(draft.id) : generateId('draft');
      const prev = isPlainObject(state.drafts[id]) ? state.drafts[id] : {};
      const nextDraft = {
        ...prev,
        ...draft,
        id,
        updatedAt: Date.now(),
      };
      state.drafts = capDrafts({
        ...state.drafts,
        [id]: nextDraft,
      });
      scheduleSave();
      notify();
      return state.drafts[id];
    },

    getDraft(id) {
      if (!id) return null;
      return state.drafts[String(id)] || null;
    },

    listDrafts() {
      return Object.values(state.drafts).sort(
        (a, b) => (Number(b?.updatedAt) || 0) - (Number(a?.updatedAt) || 0),
      );
    },

    deleteDraft(id) {
      const key = id ? String(id) : '';
      if (!key || !Object.prototype.hasOwnProperty.call(state.drafts, key)) {
        return false;
      }
      const nextDrafts = { ...state.drafts };
      delete nextDrafts[key];
      state.drafts = nextDrafts;
      persistNow();
      notify();
      return true;
    },

    addCollectionItem(item = {}) {
      const pinIndex = state.stats.completedCount % PIN_COLORS.length;
      const created = {
        ...item,
        id: item.id ? String(item.id) : generateId('work'),
        pinColor: item.pinColor || PIN_COLORS[pinIndex],
        tiltDeg: typeof item.tiltDeg === 'number' ? item.tiltDeg : randomTiltDeg(),
        createdAt: Number(item.createdAt) || Date.now(),
        sharedCount: 0,
      };
      state.collection = [created, ...state.collection].slice(0, MAX_COLLECTION);
      state.stats.completedCount = (Number(state.stats.completedCount) || 0) + 1;
      persistNow();
      notify();
      return created;
    },

    getCollection(filter = 'all') {
      const mode = String(filter || 'all');
      if (mode === 'all') {
        return state.collection.slice();
      }
      if (mode === 'coop') {
        return state.collection.filter(
          (item) => Boolean(item.isCoop) || item.mode === 'coop' || item.category === 'coop' || Boolean(item.partnerName),
        );
      }
      return state.collection.filter((item) => {
        const itemMode = item.mode || item.category || item.type || item.source;
        return itemMode === mode;
      });
    },

    deleteCollectionItem(id) {
      const targetId = id ? String(id) : '';
      const idx = state.collection.findIndex((item) => item.id === targetId);
      if (idx === -1) return false;
      state.collection.splice(idx, 1);
      persistNow();
      notify();
      return true;
    },

    recordShare(collectionItem, extra = {}) {
      const targetId = typeof collectionItem === 'string'
        ? collectionItem
        : (collectionItem?.id ? String(collectionItem.id) : null);
      const storedItem = targetId
        ? state.collection.find((item) => item.id === targetId) || null
        : null;
      const sourceItem = storedItem || (isPlainObject(collectionItem) ? collectionItem : null);

      if (storedItem) {
        storedItem.sharedCount = (Number(storedItem.sharedCount) || 0) + 1;
        if (extra.shareToken && !storedItem.shareToken) {
          storedItem.shareToken = extra.shareToken;
        }
        if (extra.shareUrl) {
          storedItem.shareUrl = extra.shareUrl;
        }
        if (extra.shortCode) {
          storedItem.shortCode = extra.shortCode;
        }
      }
      if (isPlainObject(collectionItem) && collectionItem !== storedItem) {
        collectionItem.sharedCount = (Number(collectionItem.sharedCount) || 0) + 1;
      }

      state.stats.sharedCount = (Number(state.stats.sharedCount) || 0) + 1;

      const shareRecord = {
        id: generateId('share'),
        shareCode: extra.shortCode || generateShareCode(),
        shortCode: extra.shortCode || null,
        shareUrl: extra.shareUrl || sourceItem?.shareUrl || null,
        shareToken: extra.shareToken || sourceItem?.shareToken || null,
        workId: sourceItem?.id || targetId || null,
        title: sourceItem?.title || extra.title || '我的拼豆作品',
        mode: sourceItem?.mode || extra.mode || (sourceItem?.isCoop ? 'coop' : 'official'),
        beadCount: Number(sourceItem?.beadCount ?? extra.beadCount) || 0,
        colorCount: Number(sourceItem?.colorCount ?? extra.colorCount) || 0,
        sharedAt: Date.now(),
      };

      state.sharedWorks = [shareRecord, ...state.sharedWorks].slice(0, MAX_SHARED_WORKS);
      persistNow();
      notify();
      return shareRecord;
    },

    clearEmptyDrafts() {
      let removed = 0;
      for (const [id, d] of Object.entries(state.drafts)) {
        if (!d || (Number(d.beadCount) || 0) === 0) {
          delete state.drafts[id];
          removed += 1;
        }
      }
      if (removed > 0) {
        persistNow();
        notify();
      }
      return removed;
    },

    recordBeadsPlaced(delta = 1) {
      const step = Number(delta);
      if (!Number.isFinite(step) || step === 0) return state.stats.totalBeadsPlaced;
      state.stats.totalBeadsPlaced = Math.max(
        0,
        (Number(state.stats.totalBeadsPlaced) || 0) + step,
      );
      scheduleSave();
      notify();
      return state.stats.totalBeadsPlaced;
    },

    recordCoopSession() {
      state.stats.coopSessions = (Number(state.stats.coopSessions) || 0) + 1;
      persistNow();
      notify();
      return state.stats.coopSessions;
    },

    formatElapsed,
  };
}
