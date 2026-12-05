// 豆豆工坊主控制器 · 一套代码通吃小伴 App 与独立网页版
// 支持：3 底 Tab、50×50 官方精品、无限格自由拼、照片转拼豆（36/50/100/自定义）、
// 2–8 人多人合拼（官方/自由拼/房主选照 + 房主审批 + 按人撤销）、紧凑二进制编解码与离线图纸分享
import { host, bindSafeAreaAndCapsule } from './host.js?v=2.4';
import { sound } from './audio.js?v=2.4';
import {
  OFFICIAL_LEVEL_META,
  getAllOfficialLevelMeta,
  setCloudOfficialPatternMeta,
  FREE_PALETTE,
  FREE_PALETTE_MAP,
  FREE_PALETTE_CATEGORIES,
  loadOfficialLevel,
  createCustomPattern,
} from './patterns.js?v=2.4';
import { BeadBoardRenderer, preloadSharedSprites, renderReferenceCard } from './renderer.js?v=2.4';
import {
  SAMPLE_PHOTOS,
  generateSampleImage,
  loadImageFromFile,
  convertImageToBeadPattern,
  renderBlueprintPng,
} from './photo-converter.js?v=2.4';
import { generateSharePoster } from './poster.js?v=2.4';
import { createStore, formatElapsed } from './store.js?v=2.4';
import { CoopSession, COOP_STICKERS, generateRoomCode } from './coop.js?v=2.4';
import {
  encodeShareBundle,
  decodeShareBundle,
  encodeCellsCompact,
  formatByteSize,
} from './board-codec.js?v=2.4';
import {
  initCloudBridge,
  getCloudStatus,
  buildIndependentShareUrl,
  buildOfflineShareUrl,
  buildRoomInviteUrl,
  getRoomWebSocketUrl,
  parsePathRoute,
  createIndependentShare,
  fetchIndependentShare,
  recordShareFork,
  extractShareShortCode,
  fetchCloudDrafts,
  pushCloudDraft,
  deleteCloudDraft,
  fetchCloudWorks,
  pushCloudWork,
  deleteCloudWork,
  fetchCloudOfficialPatterns,
} from './cloud.js?v=2.4';
import {
  configureAccountAuth,
  loadAuthSession,
  ensureFreshAuthSession,
  sendVerifyCode,
  loginWithCode,
  completeRegistration,
  loginWithPassword,
  logoutAccountSession,
} from './account-auth.js?v=2.4';

const MODE_LABELS = {
  official: '官方精品',
  free: '无限自由拼',
  photo: '照片转拼豆',
  coop: '多人合拼',
};

const MODE_ICONS = {
  official: '🏮',
  free: '✨',
  photo: '📷',
  coop: '🤝',
};

const CRAFT_RANKS = [
  { name: '🌱 初学豆匠', min: 0, next: 120 },
  { name: '✨ 巧手豆匠', min: 120, next: 600 },
  { name: '🎨 手作达人', min: 600, next: 2000 },
  { name: '👑 拼豆大师', min: 2000, next: 6000 },
  { name: '🌟 传奇工坊主', min: 6000, next: 6000 },
];

const $ = (id) => document.getElementById(id);

const store = createStore(host);
let renderer = null;
let rafId = null;
let lastFrameAt = 0;

// 导航状态
let activeTab = 'lobby';
let activeView = 'lobby';
let collectionFilter = 'all';
let mineDraftFilter = 'all';

// 当前制作台会话状态
let studio = null;
let coopSession = null;
let clearBoardArmedUntil = 0;

// 照片转拼豆状态
let photoState = {
  sourceImage: null,
  sourceName: '落日橘猫',
  sampleId: 'sunset-cat',
  gridPreset: '36',
  gridWidth: 36,
  gridHeight: 36,
  customWidth: 60,
  customHeight: 60,
  maxColors: 10,
  contrast: 0,
  saturation: 8,
  zoom: 1,
  removeBg: false,
  result: null,
};

// 多人合拼大厅选择状态
let coopLobbyState = {
  boardMode: 'official', // 'official' | 'free' | 'photo'
  patternId: OFFICIAL_LEVEL_META[0].id,
  freeTitle: '午后自由共创板',
  roomCode: generateRoomCode(),
  requireApproval: true,
};

// 弹窗上下文
let latestCompletedItem = null;
let activeDetailItemId = null;
let activePosterDataUrl = null;
let activePosterMeta = null;
let refModalHighlightKey = null;
let refModalPattern = null;
let refView = { zoom: 1, panX: 0, panY: 0 };
let detailDeleteArmedUntil = 0;
let importedShareData = null;
let importedShareRawCode = null;
let importedShareUrl = null;
let importedShareShortCode = null;
let loginEditMode = false;
let pickedAvatarColor = '#E66858';
let authMode = 'code'; // 'code' | 'password'
let pendingRegistrationToken = null;
let authCodeCooldown = 0;
let authCodeTimer = null;
let cloudDraftSyncTimer = null;

// 豆盒分类（自由拼）
let freePaletteCategory = 'all';

// Toast 定时器
let toastTimer = null;
let stageHintTimer = null;

function showToast(msg, duration = 2300) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, duration);
}

function showStageHint(msg, duration = 2600) {
  const box = $('stageBanner');
  const txt = $('stageBannerText');
  if (!box || !txt) return;
  txt.textContent = msg;
  box.hidden = false;
  clearTimeout(stageHintTimer);
  stageHintTimer = setTimeout(() => {
    box.hidden = true;
  }, duration);
}

function triggerHaptic(style = 'light') {
  if (store.getState().settings.haptics !== false) {
    host.haptic(style);
  }
}

function openModal(id) {
  const el = $(id);
  if (el) el.hidden = false;
}

function closeModal(id) {
  const el = $(id);
  if (el) el.hidden = true;
}

// ==================== 视图与历史栈导航 ====================
function setView(viewName, { pushHistory = false, tab = null } = {}) {
  const isPrimaryTab = viewName === 'lobby' || viewName === 'collection' || viewName === 'mine';
  if (isPrimaryTab) {
    activeTab = tab || viewName;
  }
  activeView = viewName;

  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('active', v.dataset.view === viewName);
  });

  const shell = $('appShell');
  shell.classList.toggle('mode-studio', viewName === 'studio');

  const tabbar = $('bottomTabbar');
  tabbar.hidden = !isPrimaryTab;

  document.querySelectorAll('.tab-item').forEach((btn) => {
    const isAct = btn.dataset.tab === activeTab;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-selected', String(isAct));
  });

  if (pushHistory) {
    try {
      history.pushState({ view: viewName, tab: activeTab }, '');
    } catch (_) {}
  }

  if (viewName === 'studio') {
    requestAnimationFrame(() => {
      renderer?.resize();
    });
  } else {
    sound.stopIroning();
    if (viewName === 'lobby') renderLobby();
    if (viewName === 'collection') renderCollection();
    if (viewName === 'mine') renderMine();
  }
}

function leaveStudioToTab(targetTab = activeTab) {
  if (studio) {
    persistCurrentDraft();
    sound.stopIroning();
  }
  if (coopSession) {
    coopSession.disconnect();
    coopSession = null;
  }
  studio = null;
  setView(targetTab, { pushHistory: false, tab: targetTab });
}

function handleBackNavigation() {
  const openModalId = [
    'modalPoster',
    'modalComplete',
    'modalReference',
    'modalShareImport',
    'modalCoopMembers',
    'modalCharmDetail',
    'modalLogin',
    'modalStudioMenu',
  ].find((id) => !$(id)?.hidden);
  if (openModalId) {
    closeModal(openModalId);
    return;
  }
  if (activeView === 'studio') {
    if (studio?.stage === 'ironing') {
      cancelIroningFlow();
      return;
    }
    leaveStudioToTab(activeTab);
    return;
  }
  if (activeView === 'photo' || activeView === 'coop-lobby') {
    setView(activeTab, { pushHistory: false, tab: activeTab });
  }
}

// ==================== 音效按钮同步 ====================
function syncSoundUI() {
  const muted = Boolean(store.getState().settings.muted);
  sound.setMuted(muted);
  document.querySelectorAll('.icon-sound-on').forEach((el) => { el.hidden = muted; });
  document.querySelectorAll('.icon-sound-off').forEach((el) => { el.hidden = !muted; });
  const setSound = $('setSound');
  if (setSound) setSound.checked = !muted;
}

function toggleMute() {
  sound.unlock();
  const next = !store.getState().settings.muted;
  store.updateSettings({ muted: next });
  syncSoundUI();
  showToast(next ? '已开启静音' : '已恢复手作音效');
}

// ==================== Tab 1：大厅渲染 ====================
function renderLobby() {
  const state = store.getState();
  const drafts = store.listDrafts();
  const collectionCount = state.collection.length;

  const syncDot = $('lobbySyncDot');
  const syncLabel = $('lobbySyncLabel');
  if (state.account.loggedIn) {
    syncDot.classList.add('synced');
    syncLabel.textContent = `${state.account.nickname} · 已同步`;
  } else {
    syncDot.classList.remove('synced');
    syncLabel.textContent = '本地保存 · 去登录';
  }

  $('heroCollectionBadge').textContent = `${collectionCount} 件已定型`;
  const tabBadge = $('tabCollectionBadge');
  tabBadge.hidden = collectionCount === 0;
  tabBadge.textContent = String(collectionCount);

  const latestDraft = drafts.find((d) => Number(d.beadCount) > 0) || null;
  const resumeStrip = $('resumeStrip');
  if (latestDraft) {
    resumeStrip.hidden = false;
    $('resumeTag').textContent = `${MODE_LABELS[latestDraft.mode] || '手作草稿'} · 自动保存`;
    $('resumeTitle').textContent = latestDraft.title || '拼豆草稿';
    const count = Number(latestDraft.beadCount) || 0;
    const progressStr = latestDraft.targetCount > 0
      ? `已摆 ${count} / ${latestDraft.targetCount} 颗`
      : `已摆 ${count} 颗 · 无限格`;
    $('resumeMeta').textContent = progressStr;
    $('btnHeroStart').textContent = '继续上次拼豆';
  } else {
    resumeStrip.hidden = true;
    $('btnHeroStart').textContent = '拼草莓柯基';
  }

  const grid = $('officialGrid');
  grid.innerHTML = '';
  const doneIds = new Set(state.collection.filter((c) => c.patternId).map((c) => c.patternId));

  getAllOfficialLevelMeta().forEach((meta) => {
    const draft = store.getDraft(`official:${meta.id}`);
    const placedCount = draft?.beadCount || 0;
    const pct = meta.beadCount > 0 ? Math.min(100, Math.round((placedCount / meta.beadCount) * 100)) : 0;
    const isDone = doneIds.has(meta.id);

    const card = document.createElement('button');
    card.className = 'pattern-card';
    card.dataset.levelId = meta.id;
    card.innerHTML = `
      <div class="pattern-thumb-wrap">
        <span class="pattern-tag-pill">${meta.isCloudOfficial ? '✨ ' : ''}${meta.tag}</span>
        ${isDone ? '<span class="pattern-done-pill">已定型 ✓</span>' : ''}
        <img src="${meta.fusedSrc}" alt="${meta.name}" loading="lazy">
      </div>
      <div class="pattern-card-body">
        <div class="pattern-card-title">
          <strong>${meta.name}</strong>
        </div>
        <p class="pattern-card-sub">${meta.subtitle}</p>
        <div class="pattern-meta-row">
          <span>${meta.beadCount} 颗 · ${meta.colorCount} 色</span>
          <span class="theme-dots">
            <i style="background:${meta.theme.accent}"></i>
            <i style="background:${meta.theme.secondary}"></i>
          </span>
        </div>
        ${placedCount > 0 ? `<div class="pattern-mini-bar"><span style="width:${pct}%"></span></div>` : ''}
      </div>
    `;
    card.addEventListener('click', () => {
      sound.unlock();
      openOfficialStudio(meta.id);
    });
    grid.appendChild(card);
  });
}

// ==================== Tab 2：收藏软木板渲染 ====================
function renderCollection() {
  const items = store.getCollection(collectionFilter);
  const allCount = store.getState().collection.length;

  $('collectionTotalChip').textContent = `${allCount} 件`;
  $('collectionSubtitle').textContent = allCount > 0
    ? `共定型 ${allCount} 件手作挂件 · 点击可导出 PNG、生成海报或分享同款`
    : '定型后的手作挂件都会钉在这里';

  const grid = $('corkboardGrid');
  const empty = $('corkEmpty');
  grid.innerHTML = '';

  if (items.length === 0) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  items.forEach((item) => {
    const card = document.createElement('button');
    card.className = 'polaroid-card';
    card.style.setProperty('--tilt', `${item.tiltDeg || 0}deg`);
    card.innerHTML = `
      <span class="pushpin" style="--pin:${item.pinColor || '#E66858'}"></span>
      <div class="polaroid-window">
        <img src="${item.thumbDataUrl}" alt="${escapeHtml(item.title)}">
      </div>
      <strong>${escapeHtml(item.title)}</strong>
      <div class="polaroid-meta">
        <span>${MODE_LABELS[item.mode] || '手作'}</span>
        <span>${item.beadCount || 0} 颗</span>
      </div>
    `;
    card.addEventListener('click', () => openCharmDetail(item.id));
    grid.appendChild(card);
  });
}

// ==================== Tab 3：焕新「我的」页渲染 ====================
function computeCraftRank(stats) {
  const xp = (Number(stats.totalBeadsPlaced) || 0) + (Number(stats.completedCount) || 0) * 180;
  let current = CRAFT_RANKS[0];
  for (const r of CRAFT_RANKS) {
    if (xp >= r.min) current = r;
  }
  const span = Math.max(1, current.next - current.min);
  const pct = current.min === current.next ? 100 : Math.min(100, Math.max(6, Math.round(((xp - current.min) / span) * 100)));
  const remain = Math.max(0, current.next - xp);
  return {
    title: current.name,
    pct,
    nextText: remain > 0 ? `距下级还差 ${remain} 经验` : '已达工坊最高匠人段位',
  };
}

function renderMine() {
  const state = store.getState();
  const acc = state.account;

  const cloud = getCloudStatus();
  $('mineStorageBackendChip').textContent = host.isNativeHost
    ? 'App 宿主'
    : (cloud.available ? 'pindou 云端' : `网页 · ${host.storageBackend}`);

  const avatar = $('accountAvatar');
  avatar.style.background = acc.avatarColor || '#E66858';
  avatar.textContent = (acc.nickname || '手').trim().slice(0, 1);

  $('accountName').textContent = acc.nickname || '手作访客';
  const hasRealSession = Boolean(loadAuthSession());
  const badge = $('accountBadge');
  badge.textContent = acc.loggedIn ? (hasRealSession ? '相伴统一账号' : '本地已登录') : '本地访客';
  badge.classList.toggle('synced', acc.loggedIn);

  $('accountDesc').textContent = acc.loggedIn
    ? (hasRealSession
      ? `已接入相伴统一账号 · 草稿与软木板作品自动同步云端，海报署名「${acc.nickname}」。`
      : `本地体验登录中 · 联网部署 pindou.xiaban.xyz 后可无缝绑定相伴统一账号。`)
    : '登录相伴统一账号后自动合并本地草稿与软木板收藏，支持跨设备续拼与独立链接管理。';

  $('btnEditProfile').hidden = !acc.loggedIn;
  const actionBtn = $('btnAccountAction');
  actionBtn.textContent = acc.loggedIn ? '退出' : '立即登录';
  actionBtn.className = acc.loggedIn ? 'secondary-btn compact' : 'primary-btn compact';

  // 手作匠人成长条
  const rank = computeCraftRank(state.stats);
  $('craftRankTitle').textContent = rank.title;
  $('craftRankNext').textContent = rank.nextText;
  $('craftRankFill').style.width = `${rank.pct}%`;

  // 二进制压缩存储统计
  const allDrafts = store.listDrafts();
  let totalBinaryBytes = 0;
  let totalRawBytes = 0;
  for (const d of allDrafts) {
    if (d.cells && typeof d.cells === 'object') {
      const stats = encodeCellsCompact(d.cells, d.patternSnapshot?.palette || FREE_PALETTE_MAP);
      totalBinaryBytes += stats.bytes;
      totalRawBytes += stats.rawJsonBytes;
    }
  }
  if (totalRawBytes > 0) {
    const savedPct = Math.max(0, Math.round((1 - totalBinaryBytes / totalRawBytes) * 100));
    $('mineStorageSummary').textContent = `二进制豆阵约 ${formatByteSize(totalBinaryBytes)} · 较 JSON 省 ${savedPct}%`;
  } else {
    $('mineStorageSummary').textContent = `${host.storageBackend} 自动存档 · 二进制编解码已就绪`;
  }

  // 4 项统计
  $('statCompleted').textContent = String(state.stats.completedCount || 0);
  $('statBeads').textContent = String(state.stats.totalBeadsPlaced || 0);
  $('statCoop').textContent = String(state.stats.coopSessions || 0);
  $('statShared').textContent = String(state.stats.sharedCount || 0);

  // 自动保存草稿（支持按模式筛选）
  const filteredDrafts = mineDraftFilter === 'all'
    ? allDrafts
    : allDrafts.filter((d) => d.mode === mineDraftFilter);
  $('draftCountPill').textContent = `${filteredDrafts.length} 份`;

  const draftsWrap = $('mineDraftsList');
  draftsWrap.innerHTML = '';
  if (filteredDrafts.length === 0) {
    draftsWrap.innerHTML = '<p class="empty-inline">该分类下暂无草稿，去大厅开启一张新拼豆吧。</p>';
  } else {
    filteredDrafts.forEach((d) => {
      const row = document.createElement('div');
      row.className = 'draft-row';
      const cnt = Number(d.beadCount) || 0;
      const target = Number(d.targetCount) || 0;
      const pct = target > 0 ? Math.min(100, Math.round((cnt / target) * 100)) : 0;
      const progressText = target > 0 ? `${cnt} / ${target} 颗 (${pct}%)` : `${cnt} 颗 · 无限格`;
      const modeKey = MODE_ICONS[d.mode] ? d.mode : 'official';
      row.innerHTML = `
        <span class="draft-mode-badge ${modeKey}" aria-hidden="true">${MODE_ICONS[modeKey]}</span>
        <div class="draft-row-info">
          <strong>${escapeHtml(d.title || '拼豆草稿')}</strong>
          <span>${MODE_LABELS[d.mode] || '拼豆'} · ${progressText} · ${formatRelativeTime(d.updatedAt)}</span>
          ${target > 0 ? `<div class="draft-mini-bar"><span style="width:${pct}%"></span></div>` : ''}
        </div>
        <div class="draft-row-actions">
          <button class="secondary-btn compact" data-resume="${d.id}">续拼</button>
          ${cnt > 0 ? `<button class="text-btn" data-share-draft="${d.id}">分享</button>` : ''}
          <button class="text-btn" data-del-draft="${d.id}" aria-label="删除草稿">删</button>
        </div>
      `;
      row.querySelector('[data-resume]').addEventListener('click', () => resumeDraft(d));
      const shareBtn = row.querySelector('[data-share-draft]');
      if (shareBtn) {
        shareBtn.addEventListener('click', () => shareDraftAsBundle(d));
      }
      row.querySelector('[data-del-draft]').addEventListener('click', async () => {
        store.deleteDraft(d.id);
        const session = await ensureFreshAuthSession();
        if (session?.accessToken) {
          deleteCloudDraft(session.accessToken, d.id).catch(() => {});
        }
        showToast('已删除该草稿');
        renderMine();
        renderLobby();
      });
      draftsWrap.appendChild(row);
    });
  }

  // 分享足迹
  const sharedWrap = $('mineSharedList');
  sharedWrap.innerHTML = '';
  if (state.sharedWorks.length === 0) {
    sharedWrap.innerHTML = '<p class="empty-inline">分享任意图纸口令或纪念海报后，都会记录在这里方便再次转发。</p>';
  } else {
    state.sharedWorks.slice(0, 10).forEach((s) => {
      const row = document.createElement('div');
      row.className = 'draft-row';
      row.innerHTML = `
        <div class="draft-row-info">
          <strong>${escapeHtml(s.title)}</strong>
          <span>${MODE_LABELS[s.mode] || '手作'} · ${s.beadCount ? `${s.beadCount} 颗 · ` : ''}${s.shareUrl ? '独立链接' : `码 ${s.shareCode}`} · ${formatRelativeTime(s.sharedAt)}</span>
        </div>
        <div class="draft-row-actions">
          ${(s.shortCode || s.shareToken) ? `<button class="secondary-btn compact" data-open-token="${s.id}">拼同款</button>` : ''}
          <button class="text-btn" data-copy-share="${s.id}">复制</button>
        </div>
      `;
      const openBtn = row.querySelector('[data-open-token]');
      if (openBtn) {
        openBtn.addEventListener('click', () => {
          if (s.shortCode) openCloudShareByCode(s.shortCode);
          else openImportModalWithToken(s.shareToken);
        });
      }
      row.querySelector('[data-copy-share]').addEventListener('click', async () => {
        const text = s.shareUrl
          ? `我在《豆豆工坊》分享了拼豆作品「${s.title}」，点开独立链接即可预览并拼同款：${s.shareUrl}`
          : (s.shareToken
            ? buildShareMessage(s.title, s.shareToken)
            : `我在《豆豆工坊》完成了拼豆作品「${s.title}」(${s.shareCode})！`);
        await host.copyText(text);
        showToast(s.shareUrl ? '已复制独立分享链接' : '已复制分享链接与图纸口令');
      });
      sharedWrap.appendChild(row);
    });
  }

  // 偏好开关
  $('setSound').checked = !state.settings.muted;
  $('setHaptics').checked = state.settings.haptics !== false;
  $('setCoords').checked = state.settings.showGridCoords !== false;
  $('setDefaultUnderlay').checked = Boolean(state.settings.defaultUnderlay);
}

// ==================== 独立域名分享链接（pindou.xiaban.xyz/s/<code>）与「拼同款」 ====================
function buildShareUrl(token) {
  return buildOfflineShareUrl(token);
}

function buildShareMessage(title, token, independentUrl = null) {
  if (independentUrl) {
    return `我在《豆豆工坊》分享了拼豆作品「${title}」，点开独立链接即可查看并拼同款：${independentUrl}`;
  }
  return `我在《豆豆工坊》分享了拼豆图纸「${title}」，点开链接或复制口令即可拼同款：${buildShareUrl(token)}  口令：${token}`;
}

async function copyOrShareBundle({
  title,
  mode,
  boardMode = null,
  patternId = null,
  gridLabel = null,
  cells,
  grid,
  palette,
  width,
  height,
  contributors = [],
  collectionItem = null,
}) {
  try {
    const encoded = await encodeShareBundle({ title, mode, cells, grid, palette, width, height });
    const beadCount = cells
      ? (cells instanceof Map ? cells.size : Object.keys(cells).length)
      : (grid ? grid.join('').replace(/\./g, '').length : 0);
    const colorCount = Object.keys(palette || {}).length;
    const acc = store.getState().account;
    const authorName = acc.loggedIn ? acc.nickname : '手作玩家';

    const session = await ensureFreshAuthSession();
    // 后端在线时自动生成独立短链 https://pindou.xiaban.xyz/s/<code>，离线降级为 DDB1 链接
    const cloudRes = await createIndependentShare({
      title,
      mode: mode || 'free',
      boardMode: boardMode || (mode === 'official' ? 'official' : (mode === 'photo' ? 'photo' : 'free')),
      patternId,
      gridLabel: gridLabel || (width && height ? `${width}×${height}` : '50×50'),
      beadCount,
      colorCount,
      token: encoded.code,
      authorName,
      contributors,
      accessToken: session?.accessToken || null,
    });

    const url = cloudRes.url;
    const msg = buildShareMessage(title, encoded.code, cloudRes.isCloud ? url : null);

    store.recordShare(collectionItem || { title, mode, beadCount, colorCount }, {
      shareToken: encoded.code,
      shareUrl: cloudRes.isCloud ? url : null,
      shortCode: cloudRes.code || null,
      title,
      mode,
      beadCount,
    });
    renderMine();

    try {
      if (host.canShare()) {
        await host.share({ title: `豆豆工坊 · ${title}`, text: msg, url });
        showToast(cloudRes.isCloud ? `已生成独立链接：${url}` : `已调起分享（豆阵 ${formatByteSize(encoded.binaryBytes)}）`);
        return { ...encoded, ...cloudRes };
      }
    } catch (_) {}

    await host.copyText(msg);
    showToast(
      cloudRes.isCloud
        ? `已复制独立链接 ${url}`
        : `已复制分享链接与口令（仅 ${formatByteSize(encoded.binaryBytes)}）`,
      3000
    );
    return { ...encoded, ...cloudRes };
  } catch (err) {
    showToast(err?.message || '当前图纸为空，先摆几颗豆子再分享吧');
    return null;
  }
}

async function shareDraftAsBundle(draft) {
  if (!draft) return;
  let palette = FREE_PALETTE_MAP;
  if (draft.patternSnapshot?.palette) {
    palette = draft.patternSnapshot.palette;
  } else if (draft.patternId) {
    try {
      const pat = await loadOfficialLevel(draft.patternId);
      palette = pat.palette;
    } catch (_) {}
  }
  await copyOrShareBundle({
    title: draft.title || '拼豆草稿',
    mode: draft.mode || 'free',
    cells: draft.cells || {},
    palette,
  });
}

async function openImportModalWithToken(rawInput = '') {
  importedShareData = null;
  importedShareRawCode = null;
  importedShareUrl = null;
  importedShareShortCode = null;
  $('importShareInput').value = rawInput;
  $('importPreviewBox').hidden = true;
  $('importPreviewCredit').hidden = true;
  $('importModalTitle').textContent = rawInput ? '好友分享的拼豆图纸' : '导入好友分享图纸';
  openModal('modalShareImport');
  if (rawInput) {
    await parseShareInput(rawInput);
  }
}

async function openCloudShareByCode(code) {
  importedShareData = null;
  importedShareRawCode = null;
  importedShareUrl = buildIndependentShareUrl(code);
  importedShareShortCode = code;
  $('importShareInput').value = importedShareUrl;
  $('importPreviewBox').hidden = true;
  $('importPreviewCredit').hidden = true;
  $('importModalTitle').textContent = '独立分享拼豆作品';
  openModal('modalShareImport');

  try {
    const data = await fetchIndependentShare(code);
    const decoded = await decodeShareBundle(data.token);
    importedShareData = { ...decoded, title: data.title || decoded.title };
    importedShareRawCode = data.token;
    importedShareUrl = data.url || buildIndependentShareUrl(code);

    $('importPreviewBox').hidden = false;
    $('importPreviewName').textContent = importedShareData.title;
    $('importPreviewStats').textContent = `${data.gridLabel || `${decoded.width}×${decoded.height}`} 格 · ${data.beadCount || decoded.beadCount} 颗豆 · ${data.colorCount || decoded.colorCount} 色`;

    const contribs = Array.isArray(data.contributors) ? data.contributors : [];
    const authorLine = contribs.length > 1
      ? `多人共创：${contribs.map((c) => `${c.name}${c.ratio ? ` ${c.ratio}%` : ''}`).join(' · ')}`
      : `作者：${data.authorName || '手作玩家'}`;
    const metricsLine = `浏览 ${data.views || 1} · 拼同款 ${data.forks || 0}`;
    $('importPreviewCredit').textContent = `${authorLine} · ${metricsLine}`;
    $('importPreviewCredit').hidden = false;

    renderReferenceCard($('importPreviewCanvas'), {
      columns: decoded.width,
      rows: decoded.height,
      grid: decoded.grid,
      palette: decoded.palette,
    }, { showGrid: true, showCoords: false });
  } catch (err) {
    showToast(err?.message || '读取独立分享链接失败');
  }
}

async function parseShareInput(raw) {
  const input = String(raw || '').trim();
  if (!input) {
    showToast('请先粘贴独立分享链接或 DDB1: 口令');
    return;
  }
  const shortCode = extractShareShortCode(input);
  if (shortCode) {
    await openCloudShareByCode(shortCode);
    return;
  }
  try {
    const decoded = await decodeShareBundle(input);
    importedShareData = decoded;
    const match = input.match(/DDB1:[A-Za-z0-9_-]+/);
    importedShareRawCode = match ? match[0] : (await encodeShareBundle({
      title: decoded.title,
      cells: decoded.cells,
      palette: decoded.palette,
    })).code;
    importedShareUrl = null;
    importedShareShortCode = null;

    $('importPreviewBox').hidden = false;
    $('importPreviewCredit').hidden = true;
    $('importPreviewName').textContent = decoded.title || '好友分享拼豆';
    $('importPreviewStats').textContent = `${decoded.width}×${decoded.height} 格 · ${decoded.beadCount} 颗豆 · ${decoded.colorCount} 色`;

    renderReferenceCard($('importPreviewCanvas'), {
      columns: decoded.width,
      rows: decoded.height,
      grid: decoded.grid,
      palette: decoded.palette,
    }, { showGrid: true, showCoords: false });
  } catch (_) {
    importedShareData = null;
    $('importPreviewBox').hidden = true;
    showToast('未能识别该分享链接或口令，请确认完整粘贴');
  }
}

async function launchImportedPattern() {
  if (!importedShareData) return;
  const d = importedShareData;
  if (importedShareShortCode) {
    recordShareFork(importedShareShortCode).catch(() => {});
  }
  closeModal('modalShareImport');
  const pat = createCustomPattern({
    id: `shared-${Date.now().toString(36)}`,
    name: d.title || '同款拼豆',
    source: 'photo',
    width: Math.max(8, d.width),
    height: Math.max(8, d.height),
    grid: d.grid,
    palette: d.palette,
    theme: { accent: '#E66858', secondary: '#4B8FD9' },
  });
  await openPhotoStudio(pat);
  showToast(`已载入同款图纸「${pat.name}」，马上开拼！`);
}

// ==================== 制作台启动入口（官方 / 自由拼 / 照片 / 多人三模式） ====================
async function openOfficialStudio(levelId) {
  try {
    const pattern = await loadOfficialLevel(levelId);
    const draftId = `official:${pattern.id}`;
    const draft = store.getDraft(draftId);
    await launchStudioSession({
      draftId,
      mode: 'official',
      boardMode: 'official',
      isCoop: false,
      title: pattern.name,
      pattern,
      paletteMap: pattern.palette,
      paletteList: pattern.paletteList,
      savedCells: draft?.cells || {},
      elapsedSec: draft?.elapsedSec || 0,
    });
  } catch (_) {
    showToast('图纸加载失败，请重试');
  }
}

async function openFreeCraftStudio(existingDraft = null) {
  const draftId = existingDraft?.id || `free:${Date.now()}`;
  const title = existingDraft?.title || `自由拼新作 #${(store.getState().collection.length + 1)}`;
  freePaletteCategory = 'all';
  await launchStudioSession({
    draftId,
    mode: 'free',
    boardMode: 'free',
    isCoop: false,
    title,
    pattern: null,
    paletteMap: FREE_PALETTE_MAP,
    paletteList: FREE_PALETTE,
    savedCells: existingDraft?.cells || {},
    elapsedSec: existingDraft?.elapsedSec || 0,
    symmetry: Boolean(existingDraft?.symmetry),
  });
}

async function openPhotoStudio(patternObj, existingDraft = null) {
  const draftId = existingDraft?.id || `photo:${patternObj.id}`;
  await launchStudioSession({
    draftId,
    mode: 'photo',
    boardMode: 'photo',
    isCoop: false,
    title: existingDraft?.title || patternObj.name,
    pattern: patternObj,
    paletteMap: patternObj.palette,
    paletteList: patternObj.paletteList,
    savedCells: existingDraft?.cells || {},
    elapsedSec: existingDraft?.elapsedSec || 0,
  });
}

async function openCoopStudio({
  boardMode = 'official',
  patternId = OFFICIAL_LEVEL_META[0].id,
  photoPattern = null,
  freeTitle = '午后自由共创板',
  roomCode = generateRoomCode(),
  role = 'host',
  requireApproval = true,
}) {
  try {
    let pattern = null;
    let paletteMap = FREE_PALETTE_MAP;
    let paletteList = FREE_PALETTE;
    let title = `${freeTitle} · 多人房`;
    let patternToken = null;

    if (boardMode === 'official') {
      pattern = await loadOfficialLevel(patternId || OFFICIAL_LEVEL_META[0].id);
      paletteMap = pattern.palette;
      paletteList = pattern.paletteList;
      title = `${pattern.name} · 多人房`;
    } else if (boardMode === 'photo') {
      if (photoPattern) {
        pattern = photoPattern;
      } else {
        if (!photoState.result) {
          if (!photoState.sourceImage) photoState.sourceImage = generateSampleImage(photoState.sampleId);
          runPhotoConversion();
        }
        pattern = createCustomPattern({
          id: `coop-photo-${roomCode}`,
          name: photoState.sourceName || '照片图纸',
          source: 'photo',
          width: photoState.result.width,
          height: photoState.result.height,
          grid: photoState.result.grid,
          palette: photoState.result.palette,
          theme: { accent: '#4B8FD9', secondary: '#E66858' },
        });
      }
      paletteMap = pattern.palette;
      paletteList = pattern.paletteList;
      title = `${pattern.name} · 照片合拼`;
      const enc = await encodeShareBundle({
        title: pattern.name,
        mode: 'photo',
        grid: pattern.grid,
        palette: pattern.palette,
        width: pattern.columns,
        height: pattern.rows,
      });
      patternToken = enc.code;
    } else {
      // 无限格多人自由拼！
      freePaletteCategory = 'all';
    }

    const draftId = `coop:${roomCode}:${boardMode}:${pattern?.id || 'free'}`;
    const draft = store.getDraft(draftId);

    await launchStudioSession({
      draftId,
      mode: 'coop',
      boardMode,
      isCoop: true,
      title: draft?.title || title,
      pattern,
      paletteMap,
      paletteList,
      savedCells: draft?.cells || {},
      elapsedSec: draft?.elapsedSec || 0,
      roomCode,
      coopRole: role,
    });

    store.recordCoopSession();
    startCoopConnection({
      roomCode,
      role,
      boardMode,
      patternId: pattern?.source === 'official' ? pattern.id : null,
      patternToken,
      requireApproval,
    });
  } catch (err) {
    showToast('多人房间启动失败，请重试');
  }
}

async function resumeDraft(draft) {
  if (!draft) return;
  if (draft.mode === 'official' && draft.patternId) {
    await openOfficialStudio(draft.patternId);
  } else if (draft.mode === 'free') {
    await openFreeCraftStudio(draft);
  } else if (draft.mode === 'photo' && draft.patternSnapshot) {
    const pat = createCustomPattern(draft.patternSnapshot);
    await openPhotoStudio(pat, draft);
  } else if (draft.mode === 'coop') {
    const bm = draft.boardMode || (draft.patternId ? 'official' : (draft.patternSnapshot ? 'photo' : 'free'));
    const photoPat = draft.patternSnapshot ? createCustomPattern(draft.patternSnapshot) : null;
    await openCoopStudio({
      boardMode: bm,
      patternId: draft.patternId || OFFICIAL_LEVEL_META[0].id,
      photoPattern: photoPat,
      freeTitle: (draft.title || '自由共创').replace(/ · 多人房$/, ''),
      roomCode: draft.roomCode || generateRoomCode(),
      role: 'host',
      requireApproval: true,
    });
  } else {
    await openOfficialStudio(OFFICIAL_LEVEL_META[0].id);
  }
}

async function launchStudioSession({
  draftId,
  mode,
  boardMode,
  isCoop = false,
  title,
  pattern,
  paletteMap,
  paletteList,
  savedCells = {},
  elapsedSec = 0,
  symmetry = false,
  roomCode = null,
  coopRole = 'host',
}) {
  if (coopSession) {
    coopSession.disconnect();
    coopSession = null;
  }

  const placedMap = new Map();
  const cellOwners = new Map();
  if (savedCells && typeof savedCells === 'object') {
    for (const [k, v] of Object.entries(savedCells)) {
      if (v && paletteMap[v]) {
        placedMap.set(k, v);
        cellOwners.set(k, 'self');
      }
    }
  }

  const isFreeBoard = boardMode === 'free';
  const defaultUnderlay = !isFreeBoard && Boolean(store.getState().settings.defaultUnderlay);
  const firstKey = paletteList[0]?.key || Object.keys(paletteMap)[0] || null;

  studio = {
    draftId,
    mode,
    boardMode,
    isCoop,
    coopRole,
    title,
    pattern,
    paletteMap,
    paletteList,
    placed: placedMap,
    cellOwners,
    selectedColorKey: firstKey,
    tool: 'place',
    showUnderlay: defaultUnderlay,
    focusColorOnly: false,
    symmetry: Boolean(symmetry),
    stage: 'placing',
    undoStack: [],
    redoStack: [],
    elapsedSec,
    startedAt: Date.now(),
    roomCode,
    partnerName: null,
    isPatternComplete: false,
  };

  setView('studio', { pushHistory: true });
  host.gameStart();

  renderer.showGridCoords = store.getState().settings.showGridCoords !== false;
  await renderer.configureSession({
    mode: boardMode,
    pattern,
    paletteMap,
    placedMap,
    symmetry,
    showUnderlay: defaultUnderlay,
  });

  $('studioRefBar').hidden = isFreeBoard;
  $('freeFloatBar').hidden = !isFreeBoard;
  $('coopRibbon').hidden = !isCoop;
  $('coopApprovalBanner').hidden = true;
  $('coopPendingBanner').hidden = true;
  $('stickerDrawer').hidden = true;
  $('btnRenameFree').hidden = !isFreeBoard;
  $('toolPicker').hidden = !isFreeBoard;
  $('btnRedo').hidden = !isFreeBoard;
  $('btnToggleFocus').hidden = isFreeBoard;
  $('paletteCats').hidden = !isFreeBoard;
  $('studioMeterWrap').hidden = isFreeBoard;
  $('dockPlacing').hidden = false;
  $('dockIroning').hidden = true;
  $('peelPrompt').hidden = true;
  $('btnStartIron').hidden = false;
  $('btnZoomToggle').hidden = false;
  $('dragCueLabel').hidden = isFreeBoard;

  $('btnToggleUnderlay').setAttribute('aria-pressed', String(defaultUnderlay));
  $('underlayBtnLabel').textContent = defaultUnderlay ? '垫底图：开' : '垫底图：关';
  $('btnLocate').hidden = !defaultUnderlay || isFreeBoard;

  $('btnToggleSymmetry').setAttribute('aria-pressed', String(studio.symmetry));
  $('symmetryBtnLabel').textContent = studio.symmetry ? '镜像轴：开' : '镜像轴：关';

  if (!isFreeBoard && pattern) {
    renderReferenceCard($('refMiniCanvas'), pattern, { showGrid: true, showCoords: false });
  }

  if (isFreeBoard) {
    renderFreePaletteCategories();
  }

  syncStudioToolUI();
  renderBeadBox();
  updateStudioHUD();
  updateZoomToggleLabel();

  showStageHint(
    isFreeBoard
      ? (isCoop ? '多人无限格自由拼 · 同屏共创，按人撤销' : '无限格自由拼 · 轻点单放，拖空白移板，可开镜像轴')
      : '白板看图摆豆 · 轻点单放一颗，拖空白移动，双指缩放'
  );
}

// ==================== 多人合拼（2–8 人、三底板、房主审批、按人撤销） ====================
function startCoopConnection({ roomCode, role, boardMode, patternId, patternToken, requireApproval }) {
  const acc = store.getState().account;
  const selfName = acc.loggedIn ? acc.nickname : '我';
  const selfColor = acc.avatarColor || '#E66858';

  $('coopRoomLabel').textContent = `房间 ${roomCode}`;
  $('coopLiveDot').classList.remove('online');
  $('btnToggleDemoPartner').classList.remove('active');
  $('btnToggleDemoPartner').textContent = '搭子体验';

  // 快捷贴纸栏
  const drawer = $('stickerDrawer');
  drawer.innerHTML = '';
  COOP_STICKERS.forEach((text) => {
    const btn = document.createElement('button');
    btn.className = 'sticker-btn';
    btn.textContent = text;
    btn.addEventListener('click', () => {
      if (!coopSession || !studio) return;
      coopSession.sendSticker(text);
      const centerCell = renderer.screenToCell(renderer.width / 2, renderer.height / 2) || { col: 0, row: 0 };
      renderer.spawnFloatingSticker(centerCell.col, centerCell.row, `${selfName}: ${text}`, selfColor);
      sound.playPartnerPop();
      drawer.hidden = true;
    });
    drawer.appendChild(btn);
  });

  coopSession = new CoopSession({
    roomCode,
    role,
    boardMode,
    patternId,
    patternToken,
    requireApproval,
    selfName,
    selfColor,
    wsUrl: getRoomWebSocketUrl(roomCode),
    getSnapshot: () => ({
      boardMode: studio?.boardMode || boardMode,
      patternId: studio?.pattern?.source === 'official' ? studio.pattern.id : null,
      patternToken,
      cells: studio ? Object.fromEntries(studio.placed.entries()) : {},
    }),
    onEvent: async (type, payload) => {
      if (!studio || !studio.isCoop) return;

      if (type === 'join-pending') {
        $('coopPendingBanner').hidden = false;
        showToast('已发出申请，等待房主同意加入');
      } else if (type === 'join-approved') {
        $('coopPendingBanner').hidden = true;
        // 若房主建的是照片图纸房，访客自动解码房主下发的二进制压缩图纸！
        if (payload?.boardMode === 'photo' && payload?.patternToken && studio.boardMode !== 'photo') {
          try {
            const decoded = await decodeShareBundle(payload.patternToken);
            const pat = createCustomPattern({
              id: `coop-photo-${roomCode}`,
              name: decoded.title || '房主照片图纸',
              source: 'photo',
              width: decoded.width,
              height: decoded.height,
              grid: decoded.grid,
              palette: decoded.palette,
            });
            studio.boardMode = 'photo';
            studio.pattern = pat;
            studio.paletteMap = pat.palette;
            studio.paletteList = pat.paletteList;
            studio.title = `${pat.name} · 照片合拼`;
            await renderer.configureSession({
              mode: 'photo',
              pattern: pat,
              paletteMap: pat.palette,
              placedMap: studio.placed,
              showUnderlay: studio.showUnderlay,
            });
            renderReferenceCard($('refMiniCanvas'), pat, { showGrid: true, showCoords: false });
            renderBeadBox();
          } catch (_) {}
        }
        if (payload?.cells) {
          for (const [k, v] of Object.entries(payload.cells)) {
            if (studio.paletteMap[v]) studio.placed.set(k, v);
          }
        }
        updateStudioHUD();
        updateCoopRibbon();
        showToast('房主已同意，加入合拼成功！');
      } else if (type === 'join-rejected') {
        $('coopPendingBanner').hidden = true;
        showToast('房主拒绝了进房申请');
        leaveStudioToTab(activeTab);
      } else if (type === 'peer-kicked') {
        showToast('你已被房主移出当前房间');
        leaveStudioToTab(activeTab);
      } else if (type === 'join-request') {
        updateApprovalBanner();
        sound.playPartnerPop();
        showToast(`「${payload?.name || '新成员'}」申请加入合拼`);
      } else if (type === 'peer-join' || type === 'peer-leave' || type === 'members-change') {
        updateCoopRibbon();
        if (!$('modalCoopMembers').hidden) renderCoopMembersModal();
        if (type === 'peer-join' && payload?.peerName) {
          showToast(`${payload.peerName} 加入了合拼房间`);
        }
        if (type === 'peer-leave' && payload?.peerId) {
          renderer.removePartnerCursor(payload.peerId);
        }
      } else if (type === 'place') {
        const { col, row, colorKey, actorId } = payload;
        if (studio.paletteMap[colorKey]) {
          const key = `${col},${row}`;
          studio.placed.set(key, colorKey);
          studio.cellOwners.set(key, actorId || 'peer');
          renderer.triggerBeadPop(col, row);
          sound.playPartnerPop();
          updateStudioHUD();
          updateBeadBoxCounts();
          updateCoopRibbon();
          persistCurrentDraft();
        }
      } else if (type === 'erase') {
        const key = `${payload.col},${payload.row}`;
        studio.placed.delete(key);
        studio.cellOwners.delete(key);
        updateStudioHUD();
        updateBeadBoxCounts();
        persistCurrentDraft();
      } else if (type === 'revert-actor' && payload?.actorId) {
        let removed = 0;
        for (const [k, owner] of studio.cellOwners.entries()) {
          if (owner === payload.actorId) {
            studio.placed.delete(k);
            studio.cellOwners.delete(k);
            removed += 1;
          }
        }
        renderer.removePartnerCursor(payload.actorId);
        updateStudioHUD();
        updateBeadBoxCounts();
        updateCoopRibbon();
        persistCurrentDraft();
        showToast(`已撤销该成员的 ${removed} 颗豆`);
      } else if (type === 'clear-board') {
        studio.placed.clear();
        studio.cellOwners.clear();
        studio.undoStack = [];
        updateStudioHUD();
        updateBeadBoxCounts();
        showToast('房主已清空当前豆板');
      } else if (type === 'cursor') {
        renderer.setPartnerCursor({
          id: payload.peerId || payload.name,
          col: payload.col,
          row: payload.row,
          name: payload.peerName || '搭子',
          color: payload.peerColor || '#4B8FD9',
          updatedAt: performance.now(),
        });
      } else if (type === 'sticker' && !payload.fromSelf) {
        const col = payload.col ?? (studio.pattern ? Math.floor(studio.pattern.columns / 2) : 0);
        const row = payload.row ?? (studio.pattern ? Math.floor(studio.pattern.rows / 2) : 0);
        renderer.spawnFloatingSticker(col, row, `${payload.name}: ${payload.text}`, payload.color);
        sound.playPartnerPop();
      } else if (type === 'sync-snapshot' && payload?.cells) {
        for (const [k, v] of Object.entries(payload.cells)) {
          if (!studio.placed.has(k) && studio.paletteMap[v]) {
            studio.placed.set(k, v);
          }
        }
        updateStudioHUD();
        updateBeadBoxCounts();
      } else if (type === 'iron-start' && studio.stage === 'placing' && studio.placed.size > 0) {
        enterIroningFlow(false);
        showToast('房主已发起全员合拼熨烫！');
      }
    },
  });

  coopSession.connect();
  updateCoopRibbon();
  updateApprovalBanner();
}

function updateCoopRibbon() {
  if (!coopSession) return;
  const members = coopSession.getMembers();
  const dotsEl = $('coopMemberDots');
  dotsEl.innerHTML = members
    .slice(0, 5)
    .map((m) => `<i style="background:${m.color}"></i>`)
    .join('');

  const totalBeads = (coopSession.myBeads || 0) + (coopSession.peerBeads || 0);
  $('coopScoreText').textContent = members.length > 1
    ? `${members.length}人 · ${totalBeads}颗`
    : `1人 · 权限`;
  $('coopLiveDot').classList.toggle('online', coopSession.peerOnline || members.length > 1);
}

function updateApprovalBanner() {
  const banner = $('coopApprovalBanner');
  if (!coopSession || coopSession.role !== 'host' || coopSession.pendingRequests.size === 0) {
    banner.hidden = true;
    return;
  }
  const firstReq = coopSession.pendingRequests.values().next().value;
  $('coopApprovalText').textContent = `「${firstReq.name}」申请加入多人合拼（待审批 ${coopSession.pendingRequests.size}）`;
  banner.hidden = false;
}

function renderCoopMembersModal() {
  if (!coopSession || !studio) return;
  const isHost = coopSession.role === 'host';
  $('hostPolicyBox').hidden = !isHost;
  $('inRoomRequireApproval').checked = Boolean(coopSession.requireApproval);
  $('inRoomLockToggle').checked = Boolean(coopSession.locked);

  const members = coopSession.getMembers();
  const totalBeads = Math.max(1, members.reduce((acc, m) => acc + (m.beads || 0), 0));
  $('coopMembersTitle').textContent = `房间 ${coopSession.roomCode} · ${members.length} 人在线`;

  const list = $('coopMembersList');
  list.innerHTML = '';
  members.forEach((m) => {
    const pct = m.beads > 0 ? Math.round((m.beads / totalBeads) * 100) : 0;
    const row = document.createElement('div');
    row.className = 'member-row';
    row.innerHTML = `
      <div class="member-row-left">
        <span class="member-avatar-dot" style="background:${m.color}">${escapeHtml(m.name.slice(0, 1))}</span>
        <div>
          <strong>${escapeHtml(m.name)}${m.isSelf ? '（我）' : ''}${m.role === 'host' ? ' · 房主' : ''}</strong>
          <span>已摆 ${m.beads || 0} 颗 · 贡献 ${pct}%</span>
        </div>
      </div>
      <div class="member-row-actions">
        ${isHost && !m.isSelf ? `
          <button class="text-btn" data-kick="${m.id}">移出</button>
          <button class="text-btn" data-kick-revert="${m.id}">移出并撤豆</button>
        ` : ''}
      </div>
    `;
    const kickBtn = row.querySelector('[data-kick]');
    if (kickBtn) {
      kickBtn.addEventListener('click', () => {
        coopSession.kickPeer(m.id, false);
        renderer.removePartnerCursor(m.id);
        renderCoopMembersModal();
        updateCoopRibbon();
        showToast(`已将 ${m.name} 移出房间`);
      });
    }
    const kickRevBtn = row.querySelector('[data-kick-revert]');
    if (kickRevBtn) {
      kickRevBtn.addEventListener('click', () => {
        coopSession.kickPeer(m.id, true);
        renderCoopMembersModal();
        updateCoopRibbon();
      });
    }
    list.appendChild(row);
  });
}

// ==================== 制作台核心逻辑：放豆 / 取豆 / 按人撤销 / 完成度 ====================
function computePlacedCountsByColor() {
  const counts = {};
  if (!studio) return counts;
  for (const ck of studio.placed.values()) {
    counts[ck] = (counts[ck] || 0) + 1;
  }
  return counts;
}

function evaluatePatternCompletion() {
  if (!studio?.pattern) return { matched: studio?.placed.size || 0, target: 0, complete: false };
  const pat = studio.pattern;
  const target = pat.beadCount || 0;
  if (target === 0) return { matched: 0, target: 0, complete: false };

  let exactMatched = 0;
  for (let r = 0; r < pat.rows; r += 1) {
    const rowStr = pat.grid[r];
    if (!rowStr) continue;
    for (let c = 0; c < pat.columns; c += 1) {
      const want = rowStr[c];
      if (!want || want === '.') continue;
      if (studio.placed.get(`${c},${r}`) === want) exactMatched += 1;
    }
  }
  if (exactMatched === target) {
    return { matched: target, target, complete: true, exact: true };
  }

  if (studio.placed.size >= target && pat.bounds) {
    const pb = renderer.getPlacedBounds();
    const dx = pb.minX - pat.bounds.minX;
    const dy = pb.minY - pat.bounds.minY;
    if (dx !== 0 || dy !== 0) {
      let shiftedMatched = 0;
      for (let r = pat.bounds.minY; r <= pat.bounds.maxY; r += 1) {
        const rowStr = pat.grid[r];
        for (let c = pat.bounds.minX; c <= pat.bounds.maxX; c += 1) {
          const want = rowStr[c];
          if (!want || want === '.') continue;
          if (studio.placed.get(`${c + dx},${r + dy}`) === want) shiftedMatched += 1;
        }
      }
      if (shiftedMatched === target) {
        return { matched: target, target, complete: true, exact: false };
      }
    }
  }

  return { matched: exactMatched, target, complete: false, exact: false };
}

function canEditStudioBoard() {
  if (!studio || studio.stage !== 'placing') return false;
  if (studio.isCoop && coopSession && coopSession.joinStatus === 'pending') {
    showToast('等待房主同意加入后即可摆豆');
    return false;
  }
  return true;
}

function applyBeadChanges(changes, recordUndo = true) {
  if (!studio || !changes.length) return;
  const undoBatch = [];
  let addedDelta = 0;
  const selfActor = coopSession?.selfId || 'self';

  for (const ch of changes) {
    const key = `${ch.col},${ch.row}`;
    const prev = studio.placed.get(key) || null;
    const prevOwner = studio.cellOwners.get(key) || null;
    const next = ch.colorKey || null;
    if (prev === next) continue;

    if (next) {
      studio.placed.set(key, next);
      studio.cellOwners.set(key, selfActor);
      renderer.triggerBeadPop(ch.col, ch.row);
      if (!prev) addedDelta += 1;
    } else {
      studio.placed.delete(key);
      studio.cellOwners.delete(key);
    }

    undoBatch.push({ col: ch.col, row: ch.row, prev, prevOwner, next, actor: selfActor });

    if (studio.isCoop && coopSession) {
      if (next) coopSession.sendPlace(ch.col, ch.row, next);
      else coopSession.sendErase(ch.col, ch.row);
    }
  }

  if (undoBatch.length === 0) return;

  if (recordUndo) {
    studio.undoStack.push(undoBatch);
    if (studio.undoStack.length > 120) studio.undoStack.shift();
    studio.redoStack.length = 0;
  }

  if (addedDelta > 0) {
    store.recordBeadsPlaced(addedDelta);
    host.gameProgress(studio.placed.size);
  }

  updateStudioHUD();
  updateBeadBoxCounts();
  if (studio.isCoop) updateCoopRibbon();
  persistCurrentDraft();
}

function placeSingleBeadAt(col, row, colorKey = studio?.selectedColorKey) {
  if (!canEditStudioBoard() || !colorKey) return false;
  if (studio.boardMode !== 'free') {
    if (col < 0 || col >= renderer.columns || row < 0 || row >= renderer.rows) return false;
  }

  const changes = [{ col, row, colorKey }];
  if (studio.boardMode === 'free' && studio.symmetry && col !== 0) {
    changes.push({ col: -col, row, colorKey });
  }

  const key = `${col},${row}`;
  if (studio.placed.get(key) === colorKey && changes.length === 1) {
    return false;
  }

  let isMatch = true;
  if (studio.pattern?.grid?.[row]?.[col]) {
    const want = studio.pattern.grid[row][col];
    if (want !== '.' && want !== colorKey && studio.showUnderlay) {
      isMatch = false;
    }
  }

  applyBeadChanges(changes, true);
  sound.playBeadPlace(isMatch);
  triggerHaptic('light');

  if (studio.isCoop && coopSession) {
    coopSession.sendCursor(col, row, colorKey);
  }
  return true;
}

function eraseSingleBeadAt(col, row) {
  if (!canEditStudioBoard()) return false;
  const changes = [];
  if (studio.placed.has(`${col},${row}`)) {
    changes.push({ col, row, colorKey: null });
  }
  if (studio.boardMode === 'free' && studio.symmetry && col !== 0 && studio.placed.has(`${-col},${row}`)) {
    changes.push({ col: -col, row, colorKey: null });
  }
  if (changes.length === 0) return false;
  applyBeadChanges(changes, true);
  sound.playBeadRemove();
  triggerHaptic('light');
  return true;
}

// 按人撤销：多人模式下只撤回自己放的豆子，绝不误删别人刚拼的区域！
function performUndo() {
  if (!canEditStudioBoard() || studio.undoStack.length === 0) {
    showToast('没有可撤销的本人操作');
    return;
  }
  const batch = studio.undoStack.pop();
  const selfActor = coopSession?.selfId || 'self';
  studio.redoStack.push(batch);
  for (const item of batch) {
    const key = `${item.col},${item.row}`;
    // 多人模式下若该格已被别人覆盖则不误删他人成果
    if (studio.isCoop && studio.cellOwners.get(key) && studio.cellOwners.get(key) !== selfActor) {
      continue;
    }
    if (item.prev) {
      studio.placed.set(key, item.prev);
      studio.cellOwners.set(key, item.prevOwner || selfActor);
      if (studio.isCoop && coopSession) coopSession.sendPlace(item.col, item.row, item.prev);
    } else {
      studio.placed.delete(key);
      studio.cellOwners.delete(key);
      if (studio.isCoop && coopSession) coopSession.sendErase(item.col, item.row);
    }
  }
  sound.playBeadRemove();
  updateStudioHUD();
  updateBeadBoxCounts();
  persistCurrentDraft();
}

function performRedo() {
  if (!canEditStudioBoard() || studio.redoStack.length === 0) {
    showToast('没有可重做的操作');
    return;
  }
  const batch = studio.redoStack.pop();
  const selfActor = coopSession?.selfId || 'self';
  studio.undoStack.push(batch);
  for (const item of batch) {
    const key = `${item.col},${item.row}`;
    if (item.next) {
      studio.placed.set(key, item.next);
      studio.cellOwners.set(key, selfActor);
      renderer.triggerBeadPop(item.col, item.row);
      if (studio.isCoop && coopSession) coopSession.sendPlace(item.col, item.row, item.next);
    } else {
      studio.placed.delete(key);
      studio.cellOwners.delete(key);
      if (studio.isCoop && coopSession) coopSession.sendErase(item.col, item.row);
    }
  }
  sound.playBeadPlace(true);
  updateStudioHUD();
  updateBeadBoxCounts();
  persistCurrentDraft();
}

function persistCurrentDraft() {
  if (!studio) return;
  const nowSec = Math.floor((Date.now() - studio.startedAt) / 1000);
  const draft = {
    id: studio.draftId,
    mode: studio.mode,
    boardMode: studio.boardMode,
    title: studio.title,
    patternId: studio.pattern?.source === 'official' ? studio.pattern.id : null,
    patternSnapshot: studio.boardMode === 'photo' && studio.pattern ? {
      id: studio.pattern.id,
      name: studio.pattern.name,
      source: 'photo',
      width: studio.pattern.columns,
      height: studio.pattern.rows,
      grid: studio.pattern.grid,
      palette: studio.pattern.palette,
      theme: studio.pattern.theme,
    } : null,
    cells: Object.fromEntries(studio.placed.entries()),
    beadCount: studio.placed.size,
    targetCount: studio.pattern?.beadCount || 0,
    elapsedSec: (studio.elapsedSec || 0) + nowSec,
    roomCode: studio.roomCode || null,
    symmetry: studio.symmetry,
  };
  store.saveDraft(draft);
  scheduleCloudDraftSync(draft, studio.paletteMap);
}

// ==================== 相伴统一账号云端双向同步 ====================
function renderThumbFromDecoded(decoded, size = 360) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  renderReferenceCard(c, {
    columns: decoded.width,
    rows: decoded.height,
    grid: decoded.grid,
    palette: decoded.palette,
  }, { showGrid: false, showCoords: false });
  return c.toDataURL('image/png');
}

function scheduleCloudDraftSync(draft, paletteMap) {
  if (!getCloudStatus().available || !loadAuthSession()) return;
  clearTimeout(cloudDraftSyncTimer);
  cloudDraftSyncTimer = setTimeout(async () => {
    try {
      const session = await ensureFreshAuthSession();
      if (!session?.accessToken || !draft || (draft.beadCount || 0) === 0) return;
      const enc = await encodeShareBundle({
        title: draft.title || '拼豆草稿',
        mode: draft.mode || 'free',
        cells: draft.cells || {},
        palette: paletteMap || FREE_PALETTE_MAP,
      });
      await pushCloudDraft(session.accessToken, draft.id, {
        mode: draft.mode || 'free',
        boardMode: draft.boardMode || (draft.mode === 'official' ? 'official' : 'free'),
        title: draft.title || '拼豆草稿',
        patternId: draft.patternId || null,
        token: enc.code,
        beadCount: draft.beadCount || 0,
        targetCount: draft.targetCount || 0,
      });
    } catch (_) {}
  }, 1500);
}

async function syncAccountCloudData() {
  if (!getCloudStatus().available) return;
  const session = await ensureFreshAuthSession();
  if (!session?.accessToken) return;
  const accessToken = session.accessToken;

  try {
    // 1. 拉取云端草稿并与本地按 updatedAt 合并
    const cloudDrafts = await fetchCloudDrafts(accessToken);
    const localDraftMap = store.getState().drafts || {};
    const cloudDraftIds = new Set();

    for (const cd of cloudDrafts) {
      cloudDraftIds.add(cd.draftId);
      const local = localDraftMap[cd.draftId];
      const cloudTs = Number(cd.updatedAt) || 0;
      const localTs = Number(local?.updatedAt) || 0;
      if (!local || cloudTs > localTs) {
        try {
          const decoded = await decodeShareBundle(cd.token);
          store.saveDraft({
            id: cd.draftId,
            mode: cd.mode || 'free',
            boardMode: cd.boardMode || 'free',
            title: cd.title || decoded.title,
            patternId: cd.patternId || null,
            cells: decoded.cells,
            beadCount: cd.beadCount || decoded.beadCount,
            targetCount: cd.targetCount || 0,
            updatedAt: cloudTs || Date.now(),
          });
        } catch (_) {}
      }
    }

    // 上传本地新增或更新的草稿到云端
    for (const local of store.listDrafts()) {
      if ((Number(local.beadCount) || 0) === 0) continue;
      if (!cloudDraftIds.has(local.id)) {
        try {
          let palette = FREE_PALETTE_MAP;
          if (local.patternSnapshot?.palette) palette = local.patternSnapshot.palette;
          else if (local.patternId) {
            const pat = await loadOfficialLevel(local.patternId).catch(() => null);
            if (pat) palette = pat.palette;
          }
          const enc = await encodeShareBundle({
            title: local.title || '拼豆草稿',
            mode: local.mode || 'free',
            cells: local.cells || {},
            palette,
          });
          await pushCloudDraft(accessToken, local.id, {
            mode: local.mode || 'free',
            boardMode: local.boardMode || 'free',
            title: local.title || '拼豆草稿',
            patternId: local.patternId || null,
            token: enc.code,
            beadCount: local.beadCount || 0,
            targetCount: local.targetCount || 0,
          });
        } catch (_) {}
      }
    }

    // 2. 拉取云端软木板作品并合并，同时推送本地有豆阵的作品
    const cloudWorks = await fetchCloudWorks(accessToken);
    const localCol = store.getState().collection || [];
    const localIds = new Set(localCol.map((w) => w.id));
    const cloudIds = new Set(cloudWorks.map((w) => w.workId));

    for (const cw of cloudWorks) {
      if (localIds.has(cw.workId)) continue;
      try {
        const decoded = await decodeShareBundle(cw.token);
        const thumbDataUrl = renderThumbFromDecoded(decoded, 360);
        store.addCollectionItem({
          id: cw.workId,
          title: cw.personalTitle || cw.title || decoded.title,
          mode: cw.mode || 'official',
          boardMode: cw.boardMode || 'official',
          patternId: cw.patternId || null,
          beadCount: cw.beadCount || decoded.beadCount,
          colorCount: cw.colorCount || decoded.colorCount,
          gridLabel: cw.gridLabel || `${decoded.width}×${decoded.height}`,
          colors: decoded.paletteList || [],
          thumbDataUrl,
          shareToken: cw.token,
          authorName: cw.authorName || session.user.username,
          contributors: Array.isArray(cw.contributors) ? cw.contributors : [],
          createdAt: cw.createdAt || Date.now(),
        });
      } catch (_) {}
    }

    for (const lw of localCol) {
      if (cloudIds.has(lw.id) || !lw.shareToken) continue;
      await pushCloudWork(accessToken, {
        workId: lw.id,
        title: lw.title,
        personalTitle: lw.title,
        mode: lw.mode || 'official',
        boardMode: lw.boardMode || 'official',
        patternId: lw.patternId || null,
        gridLabel: lw.gridLabel || '50×50',
        beadCount: lw.beadCount || 0,
        colorCount: lw.colorCount || 0,
        token: lw.shareToken,
        authorName: lw.authorName || session.user.username,
        contributors: lw.contributors || [],
        shareCode: lw.shortCode || null,
      });
    }

    renderLobby();
    renderCollection();
    renderMine();
  } catch (_) {}
}

// ==================== 制作台 HUD & 豆盒渲染 ====================
function updateStudioHUD() {
  if (!studio) return;
  $('studioTitle').textContent = studio.title;

  const ironBtn = $('btnStartIron');
  const ironLabel = $('btnStartIronLabel');

  if (studio.boardMode === 'free') {
    const b = renderer.getPlacedBounds();
    const sizeText = studio.placed.size > 0 ? `${b.width}×${b.height} 格` : '0×0 格';
    $('studioProgressText').textContent = `${studio.placed.size} 颗`;
    $('freeSizePill').textContent = `无限格 · ${sizeText}`;

    ironBtn.classList.toggle('empty', studio.placed.size === 0);
    ironBtn.classList.remove('ready-pulse');
    ironLabel.textContent = studio.placed.size > 0 ? '熨烫定型' : '熨烫';
  } else {
    const evalRes = evaluatePatternCompletion();
    studio.isPatternComplete = evalRes.complete;
    const placedTotal = studio.placed.size;
    const target = evalRes.target || 1;
    const pct = Math.min(100, Math.round((Math.max(evalRes.matched, Math.min(placedTotal, target)) / target) * 100));

    $('studioProgressText').textContent = `${placedTotal} / ${target}`;
    $('studioMeterFill').style.width = `${pct}%`;

    ironBtn.classList.toggle('empty', placedTotal === 0);
    ironBtn.classList.toggle('ready-pulse', evalRes.complete);
    ironLabel.textContent = evalRes.complete ? '去熨烫 ✨' : '熨烫';
  }
}

function syncStudioToolUI() {
  if (!studio) return;
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tool === studio.tool);
  });
  $('btnToggleFocus').classList.toggle('active', studio.focusColorOnly);
  const cue = $('dragCueLabel');
  if (studio.tool === 'erase') cue.textContent = '轻点任意豆粒即可取走';
  else if (studio.tool === 'picker') cue.textContent = '轻点已摆豆粒吸取颜色';
  else cue.textContent = '↑ 拖豆 · 轻点单放';
}

function updateZoomToggleLabel() {
  const lbl = $('zoomToggleLabel');
  if (!studio || !lbl) return;
  if (studio.boardMode === 'free') {
    lbl.textContent = '适应作品';
  } else if (renderer.viewPreset === 'overview') {
    lbl.textContent = '聚焦细节';
  } else {
    lbl.textContent = `全景 ${renderer.columns}×${renderer.rows}`;
  }
}

function renderFreePaletteCategories() {
  const wrap = $('paletteCats');
  wrap.innerHTML = '';
  FREE_PALETTE_CATEGORIES.forEach((cat) => {
    const btn = document.createElement('button');
    btn.className = `palette-cat-btn${cat.id === freePaletteCategory ? ' active' : ''}`;
    btn.textContent = cat.label;
    btn.addEventListener('click', () => {
      freePaletteCategory = cat.id;
      renderFreePaletteCategories();
      renderBeadBox();
    });
    wrap.appendChild(btn);
  });
}

function renderBeadBox() {
  if (!studio) return;
  const box = $('beadBox');
  box.innerHTML = '';

  const counts = computePlacedCountsByColor();
  const list = studio.boardMode === 'free' && freePaletteCategory !== 'all'
    ? studio.paletteList.filter((c) => c.category === freePaletteCategory)
    : studio.paletteList;

  list.forEach((color) => {
    const placedCnt = counts[color.key] || 0;
    const targetCnt = color.count || 0;
    const remain = targetCnt > 0 ? Math.max(0, targetCnt - placedCnt) : placedCnt;
    const isDone = targetCnt > 0 && remain === 0;

    const slot = document.createElement('button');
    slot.className = `bead-slot${color.key === studio.selectedColorKey ? ' selected' : ''}${isDone ? ' done' : ''}`;
    slot.dataset.colorKey = color.key;
    slot.setAttribute('role', 'option');
    slot.setAttribute('aria-selected', String(color.key === studio.selectedColorKey));
    slot.innerHTML = `
      <span class="bead-swatch" style="--bead-hex:${color.hex}"></span>
      <span class="bead-slot-name">${escapeHtml(color.name)}</span>
      <span class="bead-slot-count" data-count-for="${color.key}">${targetCnt > 0 ? (isDone ? '✓' : remain) : (placedCnt > 0 ? `${placedCnt}颗` : color.code || '')}</span>
    `;

    bindBeadSlotPointer(slot, color);
    box.appendChild(slot);
  });
}

function updateBeadBoxCounts() {
  if (!studio) return;
  const counts = computePlacedCountsByColor();
  studio.paletteList.forEach((color) => {
    const el = document.querySelector(`[data-count-for="${CSS.escape(color.key)}"]`);
    if (!el) return;
    const placedCnt = counts[color.key] || 0;
    const targetCnt = color.count || 0;
    if (targetCnt > 0) {
      const remain = Math.max(0, targetCnt - placedCnt);
      el.textContent = remain === 0 ? '✓' : String(remain);
      el.closest('.bead-slot')?.classList.toggle('done', remain === 0);
    } else {
      el.textContent = placedCnt > 0 ? `${placedCnt}颗` : (color.code || '');
    }
  });
}

function selectColor(colorKey) {
  if (!studio || !studio.paletteMap[colorKey]) return;
  studio.selectedColorKey = colorKey;
  if (studio.tool !== 'place') {
    studio.tool = 'place';
    syncStudioToolUI();
  }
  renderer.selectedColorKey = colorKey;
  if (studio.focusColorOnly) {
    renderer.focusColorKey = colorKey;
  }
  document.querySelectorAll('.bead-slot').forEach((el) => {
    const active = el.dataset.colorKey === colorKey;
    el.classList.toggle('selected', active);
    el.setAttribute('aria-selected', String(active));
  });
  sound.playColorSelect();
}

function bindBeadSlotPointer(slot, color) {
  slot.addEventListener('pointerdown', (e) => {
    if (!studio || studio.stage !== 'placing') return;
    sound.unlock();
    const startX = e.clientX;
    const startY = e.clientY;
    const pointerId = e.pointerId;
    let mode = 'undecided';
    let captured = false;

    const onMove = (ev) => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      if (mode === 'undecided') {
        if (Math.hypot(dx, dy) < 8) return;
        const isDesktopSide = window.innerWidth >= 900;
        const towardBoard = isDesktopSide
          ? (dx < -10 && Math.abs(dx) >= Math.abs(dy) * 0.75)
          : (dy < -10 && Math.abs(dy) >= Math.abs(dx) * 0.75);
        if (towardBoard) {
          mode = 'drag-bead';
          selectColor(color.key);
          if (!captured) {
            try { slot.setPointerCapture(pointerId); captured = true; } catch (_) {}
          }
          triggerHaptic('light');
        } else {
          mode = 'scroll-box';
          return;
        }
      }

      if (mode === 'drag-bead') {
        ev.preventDefault();
        const snapCell = renderer.clientToCell(ev.clientX, ev.clientY, 54);
        let isMatch = true;
        if (snapCell && studio.pattern?.grid?.[snapCell.row]?.[snapCell.col]) {
          const want = studio.pattern.grid[snapCell.row][snapCell.col];
          if (want !== '.' && want !== color.key && studio.showUnderlay) isMatch = false;
        }
        renderer.setDragPreview({
          clientX: ev.clientX,
          clientY: ev.clientY,
          hex: color.hex,
          colorKey: color.key,
          snapCell,
          isMatch,
        });
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (captured) {
        try { slot.releasePointerCapture(pointerId); } catch (_) {}
      }
      renderer.setDragPreview(null);
    };

    const onUp = (ev) => {
      if (ev.pointerId !== pointerId) return;
      if (mode === 'drag-bead') {
        const snapCell = renderer.clientToCell(ev.clientX, ev.clientY, 54);
        if (snapCell) {
          placeSingleBeadAt(snapCell.col, snapCell.row, color.key);
        }
      } else if (mode === 'undecided') {
        selectColor(color.key);
      }
      cleanup();
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

// ==================== 画布交互：单指轻点单放、空白拖板、双指零误触缩放 ====================
function bindCanvasGestures() {
  const canvas = $('beadCanvas');
  const pointers = new Map();
  let pinchState = null;
  let pinchGuardUntil = 0;
  let singleState = null;

  canvas.addEventListener('pointerdown', (e) => {
    if (!studio) return;
    sound.unlock();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (studio.stage === 'ironing') {
      if (pointers.size === 1) {
        renderer.setAutoIron(false);
        const pt = renderer.clientToCanvas(e.clientX, e.clientY);
        renderer.moveIronToScreen(pt.x, pt.y, true);
        singleState = { id: e.pointerId, kind: 'iron' };
      }
      return;
    }

    if (studio.stage !== 'placing') return;

    if (pointers.size === 2) {
      singleState = null;
      renderer.setDragPreview(null);
      const pts = [...pointers.values()];
      pinchState = {
        dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      };
      return;
    }

    if (pointers.size > 2) return;

    const cell = renderer.clientToCell(e.clientX, e.clientY, 0);
    const beadKey = cell ? studio.placed.get(`${cell.col},${cell.row}`) || null : null;
    singleState = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      startCell: cell,
      startBeadKey: beadKey,
      kind: 'pending',
    };
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!studio || !pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (studio.stage === 'ironing' && singleState?.kind === 'iron' && e.pointerId === singleState.id) {
      const pt = renderer.clientToCanvas(e.clientX, e.clientY);
      renderer.moveIronToScreen(pt.x, pt.y, true);
      return;
    }

    if (pointers.size === 2 && pinchState) {
      const pts = [...pointers.values()];
      const newDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const newMidX = (pts[0].x + pts[1].x) / 2;
      const newMidY = (pts[0].y + pts[1].y) / 2;
      const factor = newDist / pinchState.dist;
      const midCanvas = renderer.clientToCanvas(newMidX, newMidY);
      renderer.panByScreenDelta(newMidX - pinchState.midX, newMidY - pinchState.midY);
      renderer.zoomAtScreenPoint(factor, midCanvas.x, midCanvas.y);
      pinchState = { dist: newDist, midX: newMidX, midY: newMidY };
      pinchGuardUntil = performance.now() + 260;
      return;
    }

    if (!singleState || e.pointerId !== singleState.id || studio.stage !== 'placing') return;

    const dx = e.clientX - singleState.startX;
    const dy = e.clientY - singleState.startY;
    const stepDx = e.clientX - singleState.lastX;
    const stepDy = e.clientY - singleState.lastY;
    singleState.lastX = e.clientX;
    singleState.lastY = e.clientY;

    if (singleState.kind === 'pending') {
      if (Math.hypot(dx, dy) < 9) return;
      if (singleState.startBeadKey && studio.tool === 'place' && renderer.camera.zoom >= 0.45 && canEditStudioBoard()) {
        singleState.kind = 'move-bead';
        studio.placed.delete(`${singleState.startCell.col},${singleState.startCell.row}`);
        triggerHaptic('light');
      } else {
        singleState.kind = 'pan';
      }
    }

    if (singleState.kind === 'pan') {
      renderer.panByScreenDelta(stepDx, stepDy);
    } else if (singleState.kind === 'move-bead') {
      const snapCell = renderer.clientToCell(e.clientX, e.clientY, 54);
      const entry = studio.paletteMap[singleState.startBeadKey];
      renderer.setDragPreview({
        clientX: e.clientX,
        clientY: e.clientY,
        hex: entry?.hex || '#E66858',
        colorKey: singleState.startBeadKey,
        snapCell,
        isMatch: true,
      });
    }
  });

  const finishPointer = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);

    if (pointers.size < 2 && pinchState) {
      pinchState = null;
      pinchGuardUntil = performance.now() + 260;
    }

    if (!studio) {
      singleState = null;
      return;
    }

    if (studio.stage === 'ironing' && singleState?.kind === 'iron' && e.pointerId === singleState.id) {
      renderer.iron.active = false;
      sound.stopIroning();
      singleState = null;
      return;
    }

    if (!singleState || e.pointerId !== singleState.id) return;

    const st = singleState;
    singleState = null;

    if (st.kind === 'move-bead') {
      renderer.setDragPreview(null);
      const dropCell = renderer.clientToCell(e.clientX, e.clientY, 54);
      const originKey = `${st.startCell.col},${st.startCell.row}`;
      studio.placed.set(originKey, st.startBeadKey);
      if (dropCell) {
        if (dropCell.col !== st.startCell.col || dropCell.row !== st.startCell.row) {
          applyBeadChanges([
            { col: st.startCell.col, row: st.startCell.row, colorKey: null },
            { col: dropCell.col, row: dropCell.row, colorKey: st.startBeadKey },
          ], true);
          sound.playBeadPlace(true);
        }
      } else {
        applyBeadChanges([{ col: st.startCell.col, row: st.startCell.row, colorKey: null }], true);
        sound.playBeadRemove();
      }
      return;
    }

    if (st.kind === 'pending' && performance.now() > pinchGuardUntil && st.startCell) {
      const { col, row } = st.startCell;
      if (studio.tool === 'erase') {
        eraseSingleBeadAt(col, row);
      } else if (studio.tool === 'picker') {
        const picked = studio.placed.get(`${col},${row}`);
        if (picked && studio.paletteMap[picked]) {
          selectColor(picked);
          showToast(`已吸取「${studio.paletteMap[picked].name}」`);
        } else {
          showToast('这里还没有豆子可吸取');
        }
      } else {
        placeSingleBeadAt(col, row, studio.selectedColorKey);
      }
    }
  };

  canvas.addEventListener('pointerup', finishPointer);
  canvas.addEventListener('pointercancel', finishPointer);

  canvas.addEventListener('wheel', (e) => {
    if (!studio || studio.stage !== 'placing') return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const pt = renderer.clientToCanvas(e.clientX, e.clientY);
    renderer.zoomAtScreenPoint(factor, pt.x, pt.y);
  }, { passive: false });
}

// ==================== 熨烫、揭纸与纪念海报流程 ====================
function enterIroningFlow(broadcast = true) {
  if (!studio) return;
  if (broadcast && studio.isCoop && coopSession && coopSession.role !== 'host') {
    showToast('多人合拼由房主统一发起熨烫，防止打断他人');
    return;
  }
  if (studio.placed.size === 0) {
    showToast('先摆上至少一颗豆子再熨烫哦');
    return;
  }
  studio.stage = 'ironing';
  renderer.enterIroning();
  sound.playPaperRustle(false);
  triggerHaptic('medium');

  $('dockPlacing').hidden = true;
  $('dockIroning').hidden = false;
  $('peelPrompt').hidden = true;
  $('studioRefBar').hidden = true;
  $('freeFloatBar').hidden = true;
  $('btnStartIron').hidden = true;
  $('btnZoomToggle').hidden = true;
  $('btnLocate').hidden = true;
  $('ironPctText').textContent = '0%';
  $('ironRingFill').style.strokeDashoffset = '163.36';
  $('btnAutoIron').textContent = '匀速代熨';

  if (broadcast && studio.isCoop && coopSession) {
    coopSession.sendIronStart();
  }
}

function cancelIroningFlow() {
  if (!studio) return;
  studio.stage = 'placing';
  renderer.cancelIroning();
  sound.stopIroning();
  sound.playPaperRustle(true);

  const isFreeBoard = studio.boardMode === 'free';
  $('dockPlacing').hidden = false;
  $('dockIroning').hidden = true;
  $('peelPrompt').hidden = true;
  $('dragCueLabel').hidden = isFreeBoard;
  $('studioRefBar').hidden = isFreeBoard;
  $('freeFloatBar').hidden = !isFreeBoard;
  $('btnStartIron').hidden = false;
  $('btnZoomToggle').hidden = false;
  $('btnLocate').hidden = !studio.showUnderlay || isFreeBoard;
}

function startPeelAndFinish() {
  if (!studio || studio.stage !== 'ironing') return;
  studio.stage = 'peeling';
  renderer.startPeel();
  sound.stopIroning();
  sound.playPaperRustle(true);
  $('peelPrompt').hidden = true;

  setTimeout(() => {
    if (!studio) return;
    studio.stage = 'complete';
    sound.playCompleteFanfare();
    triggerHaptic('heavy');
    finalizeWorkToCollection();
  }, 820);
}

async function finalizeWorkToCollection() {
  if (!studio) return;
  const useOfficialPng = studio.boardMode === 'official' && studio.isPatternComplete;
  const charmDataUrl = renderer.exportCharmPng(640, useOfficialPng);
  const thumbDataUrl = renderer.exportCharmPng(380, useOfficialPng);

  const counts = computePlacedCountsByColor();
  const colors = Object.entries(counts)
    .map(([k, cnt]) => {
      const info = studio.paletteMap[k] || { name: k, hex: '#E66858' };
      return { key: k, name: info.name, hex: info.hex, count: cnt };
    })
    .sort((a, b) => b.count - a.count);

  const b = renderer.getPlacedBounds();
  const gridLabel = studio.boardMode === 'free'
    ? `${b.width}×${b.height}`
    : `${renderer.columns}×${renderer.rows}`;
  const elapsedSec = (studio.elapsedSec || 0) + Math.floor((Date.now() - studio.startedAt) / 1000);
  const acc = store.getState().account;
  const cleanTitle = studio.title.replace(/ · (多人房|双人房|照片合拼)$/, '');
  const contributors = studio.isCoop && coopSession ? coopSession.getContributors() : [];

  let shareToken = null;
  try {
    const enc = await encodeShareBundle({
      title: cleanTitle,
      mode: studio.mode,
      cells: studio.placed,
      palette: studio.paletteMap,
    });
    shareToken = enc.code;
  } catch (_) {}

  const savedItem = store.addCollectionItem({
    title: cleanTitle,
    mode: studio.mode,
    boardMode: studio.boardMode,
    patternId: studio.pattern?.source === 'official' ? studio.pattern.id : null,
    beadCount: studio.placed.size,
    colorCount: colors.length,
    gridLabel,
    colors,
    thumbDataUrl,
    shareToken,
    authorName: acc.loggedIn ? acc.nickname : '手作玩家',
    partnerName: contributors.length > 1 ? contributors.map((c) => c.name).slice(1).join(' / ') : null,
    contributors,
    elapsedSec,
  });

  // 若已登录真实相伴统一账号，后台同步成品到云端软木板
  if (savedItem.shareToken && getCloudStatus().available) {
    ensureFreshAuthSession().then((session) => {
      if (!session?.accessToken) return;
      pushCloudWork(session.accessToken, {
        workId: savedItem.id,
        title: savedItem.title,
        personalTitle: savedItem.title,
        mode: savedItem.mode,
        boardMode: savedItem.boardMode,
        patternId: savedItem.patternId,
        gridLabel: savedItem.gridLabel,
        beadCount: savedItem.beadCount,
        colorCount: savedItem.colorCount,
        token: savedItem.shareToken,
        authorName: savedItem.authorName,
        contributors: savedItem.contributors || [],
      }).catch(() => {});
    }).catch(() => {});
  }

  host.gameResult(studio.placed.size);
  latestCompletedItem = { ...savedItem, fullPng: charmDataUrl };

  $('completeModeBadge').textContent = `${MODE_LABELS[studio.mode] || '手作'} · 定型成功 ✨`;
  $('completeCharmImg').src = charmDataUrl;
  $('completeTitleInput').value = savedItem.title;
  const contribHint = contributors.length > 1 ? ` · ${contributors.length}人共创` : '';
  $('completeStatsText').textContent = `用豆 ${savedItem.beadCount} 颗 · 配色 ${savedItem.colorCount} 色 · ${gridLabel} 格${contribHint} · 耗时 ${formatElapsed(elapsedSec)}`;

  openModal('modalComplete');
  renderLobby();
  renderCollection();
  renderMine();
}

async function openPosterForItem(item, fullPngOverride = null) {
  if (!item) return;
  showToast('正在绘制 1080×1440 纪念海报…');
  try {
    const posterUrl = await generateSharePoster({
      title: item.title,
      charmDataUrl: fullPngOverride || item.thumbDataUrl,
      beadCount: item.beadCount,
      colorCount: item.colorCount,
      colors: item.colors || [],
      elapsedSec: item.elapsedSec || 0,
      modeLabel: MODE_LABELS[item.mode] || '官方精品',
      authorName: item.authorName || '手作玩家',
      partnerName: item.partnerName || null,
      contributors: item.contributors || [],
      createdAt: item.createdAt || Date.now(),
      gridLabel: item.gridLabel || '50×50',
    });
    activePosterDataUrl = posterUrl;
    activePosterMeta = item;
    $('posterPreviewImg').src = posterUrl;
    sound.playShutter();
    openModal('modalPoster');
  } catch (_) {
    showToast('海报生成失败，请重试');
  }
}

// ==================== 藏品详情弹窗 ====================
function openCharmDetail(itemId) {
  const item = store.getState().collection.find((c) => c.id === itemId);
  if (!item) return;
  activeDetailItemId = itemId;
  detailDeleteArmedUntil = 0;

  $('detailModeBadge').textContent = MODE_LABELS[item.mode] || '手作收藏';
  $('detailCharmImg').src = item.thumbDataUrl;
  $('detailCharmTitle').textContent = item.title;
  const contribSuffix = Array.isArray(item.contributors) && item.contributors.length > 1
    ? ` · 共创：${item.contributors.map((c) => `${c.name} ${c.ratio}%`).join(' / ')}`
    : (item.partnerName ? ` · 与 ${item.partnerName} 合拼` : '');
  $('detailCharmMeta').textContent = `用豆 ${item.beadCount} 颗 · ${item.colorCount} 色 · ${item.gridLabel || '50×50'} 格${contribSuffix}`;

  const colorsWrap = $('detailCharmColors');
  colorsWrap.innerHTML = '';
  (item.colors || []).slice(0, 10).forEach((c) => {
    const chip = document.createElement('span');
    chip.className = 'bill-chip';
    chip.innerHTML = `<i class="bill-dot" style="background:${c.hex}"></i><span>${escapeHtml(c.name)} ×${c.count}</span>`;
    colorsWrap.appendChild(chip);
  });

  $('btnDetailDelete').textContent = '移除收藏';
  openModal('modalCharmDetail');
}

// ==================== 参考图放大对照弹窗（矢量无损缩放 + 吸边坐标尺） ====================
function clampRefPan() {
  const canvas = $('refModalCanvas');
  if (!canvas) return;
  const maxPan = Math.max(0, (canvas.width * (refView.zoom - 1)) * 0.56);
  refView.panX = Math.max(-maxPan, Math.min(maxPan, refView.panX));
  refView.panY = Math.max(-maxPan, Math.min(maxPan, refView.panY));
}

function drawRefModalCanvas() {
  if (!refModalPattern) return;
  const canvas = $('refModalCanvas');
  if (!canvas) return;
  clampRefPan();
  renderReferenceCard(canvas, refModalPattern, {
    showGrid: true,
    showCoords: true,
    highlightColor: refModalHighlightKey,
    zoom: refView.zoom,
    panX: refView.panX,
    panY: refView.panY,
  });
  const pctEl = $('btnRefZoomReset');
  if (pctEl) pctEl.textContent = `${Math.round(refView.zoom * 100)}%`;
}

function zoomRefModal(factor, anchorClientX = null, anchorClientY = null) {
  const canvas = $('refModalCanvas');
  if (!canvas || !refModalPattern) return;
  const prevZoom = refView.zoom;
  const maxZoom = Math.max(6, Math.min(12, Math.ceil(Math.max(refModalPattern.columns, refModalPattern.rows) / 8)));
  const nextZoom = Math.max(1, Math.min(maxZoom, prevZoom * factor));
  if (Math.abs(nextZoom - prevZoom) < 0.001) return;

  if (anchorClientX !== null && anchorClientY !== null) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    const ax = (anchorClientX - rect.left) * scaleX - canvas.width / 2;
    const ay = (anchorClientY - rect.top) * scaleY - canvas.height / 2;
    const ratio = nextZoom / prevZoom;
    refView.panX = ax - (ax - refView.panX) * ratio;
    refView.panY = ay - (ay - refView.panY) * ratio;
  } else {
    const ratio = nextZoom / prevZoom;
    refView.panX *= ratio;
    refView.panY *= ratio;
  }
  refView.zoom = nextZoom;
  if (nextZoom <= 1.01) {
    refView.zoom = 1;
    refView.panX = 0;
    refView.panY = 0;
  }
  drawRefModalCanvas();
}

function bindRefModalGestures() {
  const canvas = $('refModalCanvas');
  if (!canvas) return;
  const pts = new Map();
  let pinchDist = null;
  let lastSingle = null;
  let lastTapAt = 0;

  canvas.addEventListener('pointerdown', (e) => {
    if (!refModalPattern) return;
    canvas.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pts.size === 2) {
      lastSingle = null;
      const arr = [...pts.values()];
      pinchDist = Math.hypot(arr[1].x - arr[0].x, arr[1].y - arr[0].y) || 1;
      return;
    }

    if (pts.size === 1) {
      const now = performance.now();
      if (now - lastTapAt < 280) {
        lastTapAt = 0;
        if (refView.zoom > 1.2) {
          refView = { zoom: 1, panX: 0, panY: 0 };
          drawRefModalCanvas();
        } else {
          zoomRefModal(3, e.clientX, e.clientY);
        }
        return;
      }
      lastTapAt = now;
      lastSingle = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!refModalPattern || !pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pts.size === 2 && pinchDist) {
      const arr = [...pts.values()];
      const newDist = Math.hypot(arr[1].x - arr[0].x, arr[1].y - arr[0].y) || 1;
      const midX = (arr[0].x + arr[1].x) / 2;
      const midY = (arr[0].y + arr[1].y) / 2;
      zoomRefModal(newDist / pinchDist, midX, midY);
      pinchDist = newDist;
      return;
    }

    if (lastSingle && e.pointerId === lastSingle.id && refView.zoom > 1.01) {
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / Math.max(1, rect.width);
      const scaleY = canvas.height / Math.max(1, rect.height);
      refView.panX += (e.clientX - lastSingle.x) * scaleX;
      refView.panY += (e.clientY - lastSingle.y) * scaleY;
      lastSingle.x = e.clientX;
      lastSingle.y = e.clientY;
      drawRefModalCanvas();
    }
  });

  const endPtr = (e) => {
    pts.delete(e.pointerId);
    if (pts.size < 2) pinchDist = null;
    if (lastSingle && lastSingle.id === e.pointerId) lastSingle = null;
  };
  canvas.addEventListener('pointerup', endPtr);
  canvas.addEventListener('pointercancel', endPtr);

  canvas.addEventListener('wheel', (e) => {
    if (!refModalPattern) return;
    e.preventDefault();
    zoomRefModal(e.deltaY < 0 ? 1.18 : 0.85, e.clientX, e.clientY);
  }, { passive: false });

  $('btnRefZoomIn').addEventListener('click', () => zoomRefModal(1.4));
  $('btnRefZoomOut').addEventListener('click', () => zoomRefModal(1 / 1.4));
  $('btnRefZoomReset').addEventListener('click', () => {
    refView = { zoom: 1, panX: 0, panY: 0 };
    drawRefModalCanvas();
  });
}

function openReferenceModal(patternOverride = null) {
  const pat = patternOverride || studio?.pattern;
  if (!pat) return;
  refModalPattern = pat;
  refModalHighlightKey = null;
  refView = { zoom: 1, panX: 0, panY: 0 };

  $('refModalTitle').textContent = `${pat.name} · ${pat.columns}×${pat.rows} 图纸`;
  $('refModalMeta').textContent = `共 ${pat.beadCount} 颗 · ${pat.colorCount} 色`;
  drawRefModalCanvas();

  const bill = $('refModalBill');
  bill.innerHTML = '';
  (pat.paletteList || []).forEach((c) => {
    const btn = document.createElement('button');
    btn.className = 'bill-chip';
    btn.dataset.colorKey = c.key;
    btn.innerHTML = `<i class="bill-dot" style="background:${c.hex}"></i><span>${escapeHtml(c.name)} ×${c.count}</span>`;
    btn.addEventListener('click', () => {
      refModalHighlightKey = refModalHighlightKey === c.key ? null : c.key;
      bill.querySelectorAll('.bill-chip').forEach((el) => {
        el.classList.toggle('active', el.dataset.colorKey === refModalHighlightKey);
      });
      drawRefModalCanvas();
    });
    bill.appendChild(btn);
  });

  openModal('modalReference');
}

// ==================== 照片转拼豆工作流 ====================
function initPhotoView() {
  const chipsWrap = $('photoSampleChips');
  chipsWrap.innerHTML = '';
  SAMPLE_PHOTOS.forEach((sample) => {
    const btn = document.createElement('button');
    btn.className = `sample-chip${sample.id === photoState.sampleId ? ' active' : ''}`;
    btn.dataset.sampleId = sample.id;
    btn.textContent = sample.name;
    btn.addEventListener('click', () => {
      photoState.sampleId = sample.id;
      photoState.sourceName = sample.name;
      photoState.sourceImage = generateSampleImage(sample.id);
      chipsWrap.querySelectorAll('.sample-chip').forEach((el) => {
        el.classList.toggle('active', el.dataset.sampleId === sample.id);
      });
      runPhotoConversion();
    });
    chipsWrap.appendChild(btn);
  });

  if (!photoState.sourceImage) {
    photoState.sourceImage = generateSampleImage(photoState.sampleId);
  }
  runPhotoConversion();
}

function runPhotoConversion() {
  if (!photoState.sourceImage) return;
  const result = convertImageToBeadPattern(photoState.sourceImage, {
    gridWidth: photoState.gridWidth,
    gridHeight: photoState.gridHeight,
    maxColors: photoState.maxColors,
    contrast: photoState.contrast,
    saturation: photoState.saturation,
    removeBg: photoState.removeBg,
    crop: { zoom: photoState.zoom, offsetX: 0, offsetY: 0 },
    palette: FREE_PALETTE,
  });
  photoState.result = result;

  $('photoSizeBadge').textContent = `${result.width}×${result.height} 格`;
  $('photoBeadCountBadge').textContent = `${result.beadCount} 颗豆`;
  $('photoColorCountBadge').textContent = `${result.colorCount} 色`;

  renderReferenceCard($('photoPreviewCanvas'), {
    columns: result.width,
    rows: result.height,
    grid: result.grid,
    palette: result.palette,
  }, { showGrid: true, showCoords: false });

  const bill = $('photoBillChips');
  bill.innerHTML = '';
  result.paletteList.forEach((c) => {
    const chip = document.createElement('span');
    chip.className = 'bill-chip';
    chip.innerHTML = `<i class="bill-dot" style="background:${c.hex}"></i><span>${escapeHtml(c.name)} ×${c.count}</span>`;
    bill.appendChild(chip);
  });
}

// ==================== 多人合拼大厅（官方 / 自由拼 / 房主选照） ====================
function renderCoopLobby() {
  $('coopModeTabs').querySelectorAll('.seg-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.coopMode === coopLobbyState.boardMode);
  });
  $('coopModeOfficial').hidden = coopLobbyState.boardMode !== 'official';
  $('coopModeFree').hidden = coopLobbyState.boardMode !== 'free';
  $('coopModePhoto').hidden = coopLobbyState.boardMode !== 'photo';

  const picker = $('coopPatternPicker');
  picker.innerHTML = '';
  getAllOfficialLevelMeta().forEach((meta) => {
    const btn = document.createElement('button');
    btn.className = `coop-pick-item${meta.id === coopLobbyState.patternId ? ' active' : ''}`;
    btn.innerHTML = `
      <img src="${meta.fusedSrc}" alt="${meta.name}">
      <div>
        <strong>${meta.name}</strong>
        <span>${meta.beadCount} 颗 · ${meta.colorCount} 色</span>
      </div>
    `;
    btn.addEventListener('click', () => {
      coopLobbyState.patternId = meta.id;
      renderCoopLobby();
    });
    picker.appendChild(btn);
  });

  if (coopLobbyState.boardMode === 'photo') {
    if (!photoState.result) {
      if (!photoState.sourceImage) photoState.sourceImage = generateSampleImage(photoState.sampleId);
      runPhotoConversion();
    }
    if (photoState.result) {
      $('coopPhotoTitle').textContent = `${photoState.sourceName} · ${photoState.result.width}×${photoState.result.height}`;
      renderReferenceCard($('coopPhotoMiniCanvas'), {
        columns: photoState.result.width,
        rows: photoState.result.height,
        grid: photoState.result.grid,
        palette: photoState.result.palette,
      }, { showGrid: false, showCoords: false });
    }
  }

  $('coopPreviewCode').textContent = coopLobbyState.roomCode;
  $('coopRequireApproval').checked = Boolean(coopLobbyState.requireApproval);
}

// ==================== 定位当前色待填位 ====================
function locateNextMissingBead() {
  if (!studio?.pattern || !studio.selectedColorKey) return;
  const pat = studio.pattern;
  const targetKey = studio.selectedColorKey;
  for (let r = 0; r < pat.rows; r += 1) {
    const rowStr = pat.grid[r];
    for (let c = 0; c < pat.columns; c += 1) {
      if (rowStr[c] === targetKey && studio.placed.get(`${c},${r}`) !== targetKey) {
        renderer.panToCell(c, r, 16);
        showToast(`已定位到第 ${r + 1} 行第 ${c + 1} 列`);
        return;
      }
    }
  }
  showToast('当前颜色已经全部摆完啦！');
}

// ==================== 主渲染循环 ====================
function startRenderLoop() {
  lastFrameAt = performance.now();
  const tick = (now) => {
    const dt = (now - lastFrameAt) / 1000;
    lastFrameAt = now;

    if (activeView === 'studio' && renderer && studio) {
      const { ironIntensity, ironProgress } = renderer.update(dt);
      renderer.render();

      if (studio.stage === 'ironing') {
        sound.updateIroning(ironIntensity);
        const pct = Math.round(ironProgress * 100);
        $('ironPctText').textContent = `${pct}%`;
        $('ironRingFill').style.strokeDashoffset = String((163.36 * (1 - ironProgress)).toFixed(2));
        if (ironProgress >= 0.92 && $('peelPrompt').hidden) {
          $('peelPrompt').hidden = false;
          renderer.setAutoIron(false);
          sound.stopIroning();
          $('ironStageTitle').textContent = '豆粒已完美融合！';
          $('ironStageDesc').textContent = '点击画布上方按钮揭开助烫纸';
          triggerHaptic('medium');
        }
      }
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
}

// ==================== 通用工具 ====================
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatRelativeTime(ts) {
  if (!ts) return '刚刚';
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function setAuthError(msg = '') {
  const el = $('authErrorText');
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    el.textContent = '';
  } else {
    el.textContent = msg;
    el.hidden = false;
  }
}

function setAuthPanelMode(mode) {
  authMode = mode;
  pendingRegistrationToken = null;
  setAuthError('');
  $('authModeTabs').querySelectorAll('.seg-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.authMode === mode);
  });
  $('authCodePanel').hidden = mode !== 'code';
  $('authPasswordPanel').hidden = mode !== 'password';
  $('authRegisterStep').hidden = true;
}

function startAuthCodeCooldown(seconds = 60) {
  clearInterval(authCodeTimer);
  authCodeCooldown = Math.max(1, Math.round(seconds));
  const btn = $('btnSendAuthCode');
  const tick = () => {
    if (authCodeCooldown <= 0) {
      clearInterval(authCodeTimer);
      btn.disabled = false;
      btn.textContent = '获取验证码';
      return;
    }
    btn.disabled = true;
    btn.textContent = `${authCodeCooldown}s 后重发`;
    authCodeCooldown -= 1;
  };
  tick();
  authCodeTimer = setInterval(tick, 1000);
}

async function onRealAuthSuccess(session, isNewUser = false) {
  const displayName = session.user.username || '相伴手作玩家';
  store.login({
    nickname: displayName,
    openId: session.user.uid,
    avatar: session.user.avatar_url || null,
    avatarColor: pickedAvatarColor,
  });
  closeModal('modalLogin');
  showToast(isNewUser ? `注册成功，欢迎 ${displayName}！正在同步云端数据…` : `登录成功，欢迎回来 ${displayName}！`);
  renderMine();
  renderLobby();
  await syncAccountCloudData();
}

function openLoginModal(editOnly = false) {
  loginEditMode = Boolean(editOnly);
  const acc = store.getState().account;
  setAuthError('');
  pendingRegistrationToken = null;

  $('btnXbQuickLogin').hidden = loginEditMode || !host.canProfile();
  $('loginNicknameInput').value = acc.loggedIn ? acc.nickname : '';
  pickedAvatarColor = acc.avatarColor || '#E66858';
  $('loginAvatarColors').querySelectorAll('.color-dot').forEach((d) => {
    d.classList.toggle('active', d.dataset.color === pickedAvatarColor);
  });

  if (loginEditMode) {
    $('loginModalHeading').textContent = '编辑手作资料';
    $('loginModalSub').textContent = '修改后的昵称与头像色将自动同步到多人合拼与纪念海报署名。';
    $('authUnifiedWrap').hidden = true;
    $('authLocalForm').hidden = false;
    $('btnSubmitLogin').textContent = '保存资料';
    $('btnBackToUnifiedAuth').hidden = true;
  } else {
    $('loginModalHeading').textContent = '登录 / 注册相伴账号';
    $('loginModalSub').textContent = '登录相伴统一账号（account.xiangban.xyz），本地草稿与软木板作品自动同步上云。';
    $('authUnifiedWrap').hidden = false;
    $('authLocalForm').hidden = true;
    $('btnBackToUnifiedAuth').hidden = false;
    setAuthPanelMode('code');
  }
  openModal('modalLogin');
}

// ==================== 事件绑定 ====================
function bindUIEvents() {
  // 底部三 Tab 切换
  document.querySelectorAll('.tab-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.unlock();
      const tab = btn.dataset.tab;
      setView(tab, { pushHistory: false, tab });
    });
  });

  // 弹窗关闭
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) bg.hidden = true;
    });
  });

  $('btnMuteLobby').addEventListener('click', toggleMute);
  $('btnMuteStudio').addEventListener('click', toggleMute);

  // 大厅入口
  $('btnLobbySync').addEventListener('click', () => {
    if (store.getState().account.loggedIn) {
      setView('mine', { pushHistory: false, tab: 'mine' });
    } else {
      openLoginModal(false);
    }
  });

  $('btnHeroStart').addEventListener('click', () => {
    sound.unlock();
    const latest = store.listDrafts().find((d) => Number(d.beadCount) > 0);
    if (latest) resumeDraft(latest);
    else openOfficialStudio(OFFICIAL_LEVEL_META[0].id);
  });

  $('btnResumeLatest').addEventListener('click', () => {
    sound.unlock();
    const latest = store.listDrafts().find((d) => Number(d.beadCount) > 0);
    if (latest) resumeDraft(latest);
  });

  $('btnEntryFree').addEventListener('click', () => {
    sound.unlock();
    openFreeCraftStudio(null);
  });

  $('btnEntryPhoto').addEventListener('click', () => {
    sound.unlock();
    setView('photo', { pushHistory: true });
    initPhotoView();
  });

  $('btnEntryCoop').addEventListener('click', () => {
    sound.unlock();
    coopLobbyState.roomCode = generateRoomCode();
    renderCoopLobby();
    setView('coop-lobby', { pushHistory: true });
  });

  $('btnLobbyImportCode').addEventListener('click', () => openImportModalWithToken(''));

  // 收藏筛选 & 空状态按钮
  $('collectionFilters').addEventListener('click', (e) => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    collectionFilter = btn.dataset.filter;
    $('collectionFilters').querySelectorAll('.filter-pill').forEach((el) => {
      el.classList.toggle('active', el === btn);
    });
    renderCollection();
  });

  $('btnEmptyGoOfficial').addEventListener('click', () => openOfficialStudio(OFFICIAL_LEVEL_META[0].id));
  $('btnEmptyGoFree').addEventListener('click', () => openFreeCraftStudio(null));

  // 我的页交互
  $('btnEditProfile').addEventListener('click', () => openLoginModal(true));
  $('btnAccountAction').addEventListener('click', async () => {
    if (store.getState().account.loggedIn) {
      await logoutAccountSession();
      store.logout();
      showToast('已退出登录，本地草稿与作品仍完整保留');
      renderMine();
      renderLobby();
    } else {
      openLoginModal(false);
    }
  });

  $('statBtnCompleted').addEventListener('click', () => setView('collection', { pushHistory: false, tab: 'collection' }));
  $('statBtnShared').addEventListener('click', () => {
    $('mineSharedCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  $('btnOpenImportShare').addEventListener('click', () => openImportModalWithToken(''));
  $('btnCleanEmptyDrafts').addEventListener('click', () => {
    const removed = store.clearEmptyDrafts();
    showToast(removed > 0 ? `已清理 ${removed} 份空白草稿` : '当前没有空白草稿');
    renderMine();
    renderLobby();
  });

  $('mineDraftFilters').addEventListener('click', (e) => {
    const btn = e.target.closest('.mini-filter');
    if (!btn) return;
    mineDraftFilter = btn.dataset.draftFilter;
    $('mineDraftFilters').querySelectorAll('.mini-filter').forEach((el) => {
      el.classList.toggle('active', el === btn);
    });
    renderMine();
  });

  $('setSound').addEventListener('change', (e) => {
    store.updateSettings({ muted: !e.target.checked });
    syncSoundUI();
  });
  $('setHaptics').addEventListener('change', (e) => {
    store.updateSettings({ haptics: e.target.checked });
  });
  $('setCoords').addEventListener('change', (e) => {
    store.updateSettings({ showGridCoords: e.target.checked });
    if (renderer) renderer.showGridCoords = e.target.checked;
  });
  $('setDefaultUnderlay').addEventListener('change', (e) => {
    store.updateSettings({ defaultUnderlay: e.target.checked });
  });

  // 相伴统一账号登录 / 注册弹窗交互
  $('authModeTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-pill');
    if (!btn) return;
    setAuthPanelMode(btn.dataset.authMode);
  });

  $('btnToggleLocalLogin').addEventListener('click', () => {
    setAuthError('');
    $('authUnifiedWrap').hidden = true;
    $('authLocalForm').hidden = false;
    $('btnSubmitLogin').textContent = '使用本地昵称体验';
    $('btnBackToUnifiedAuth').hidden = false;
  });

  $('btnBackToUnifiedAuth').addEventListener('click', () => {
    setAuthError('');
    $('authLocalForm').hidden = true;
    $('authUnifiedWrap').hidden = false;
  });

  $('btnSendAuthCode').addEventListener('click', async () => {
    const identifier = ($('authCodeIdentifier').value || '').trim();
    if (!identifier) {
      setAuthError('请先输入邮箱地址');
      return;
    }
    setAuthError('');
    const btn = $('btnSendAuthCode');
    btn.disabled = true;
    btn.textContent = '发送中…';
    try {
      await sendVerifyCode(identifier);
      startAuthCodeCooldown(60);
      showToast('验证码已发送，请查收邮箱');
    } catch (err) {
      if (err.retryAfter) {
        startAuthCodeCooldown(err.retryAfter);
      } else {
        btn.disabled = false;
        btn.textContent = '获取验证码';
      }
      setAuthError(err.message || '验证码发送失败');
    }
  });

  $('btnSubmitCodeLogin').addEventListener('click', async () => {
    const identifier = ($('authCodeIdentifier').value || '').trim();
    const code = ($('authCodeInput').value || '').trim();
    if (!identifier || !code) {
      setAuthError('请输入邮箱和 6 位验证码');
      return;
    }
    setAuthError('');
    const btn = $('btnSubmitCodeLogin');
    btn.disabled = true;
    btn.textContent = '验证中…';
    try {
      const res = await loginWithCode(identifier, code);
      if (res.registrationRequired) {
        pendingRegistrationToken = res.registrationToken;
        $('authCodePanel').hidden = true;
        $('authRegisterStep').hidden = false;
        $('authRegUsername').focus();
      } else if (res.session) {
        await onRealAuthSuccess(res.session, false);
      }
    } catch (err) {
      setAuthError(err.message || '验证码校验失败');
    } finally {
      btn.disabled = false;
      btn.textContent = '验证并登录 / 注册';
    }
  });

  $('btnBackToCodeStep').addEventListener('click', () => {
    pendingRegistrationToken = null;
    $('authRegisterStep').hidden = true;
    $('authCodePanel').hidden = false;
    setAuthError('');
  });

  $('btnCompleteRegister').addEventListener('click', async () => {
    const username = ($('authRegUsername').value || '').trim();
    const password = $('authRegPassword').value || '';
    if (!pendingRegistrationToken) {
      setAuthError('注册凭证已过期，请重新验证邮箱验证码');
      return;
    }
    if (username.length < 2 || username.length > 20) {
      setAuthError('用户名长度需为 2~20 位');
      return;
    }
    if (password.length < 8) {
      setAuthError('登录密码至少需要 8 位字符');
      return;
    }
    setAuthError('');
    const btn = $('btnCompleteRegister');
    btn.disabled = true;
    btn.textContent = '注册中…';
    try {
      const session = await completeRegistration(pendingRegistrationToken, username, password);
      pendingRegistrationToken = null;
      await onRealAuthSuccess(session, true);
    } catch (err) {
      setAuthError(err.message || '注册失败，请重试');
    } finally {
      btn.disabled = false;
      btn.textContent = '完成注册并同步';
    }
  });

  $('btnSubmitPwdLogin').addEventListener('click', async () => {
    const identifier = ($('authPwdIdentifier').value || '').trim();
    const password = $('authPwdPassword').value || '';
    if (!identifier || !password) {
      setAuthError('请输入邮箱/用户名和密码');
      return;
    }
    setAuthError('');
    const btn = $('btnSubmitPwdLogin');
    btn.disabled = true;
    btn.textContent = '登录中…';
    try {
      const session = await loginWithPassword(identifier, password);
      await onRealAuthSuccess(session, false);
    } catch (err) {
      setAuthError(err.message || '账号或密码错误');
    } finally {
      btn.disabled = false;
      btn.textContent = '密码登录并同步';
    }
  });

  // 登录 / 编辑资料弹窗（头像色 & 本地体验）
  $('loginAvatarColors').addEventListener('click', (e) => {
    const dot = e.target.closest('.color-dot');
    if (!dot) return;
    pickedAvatarColor = dot.dataset.color;
    $('loginAvatarColors').querySelectorAll('.color-dot').forEach((d) => {
      d.classList.toggle('active', d === dot);
    });
  });

  $('btnXbQuickLogin').addEventListener('click', async () => {
    const prof = await host.getProfile();
    if (!prof) {
      showToast('未能读取小伴账号，请填写昵称登录');
      return;
    }
    store.login({ ...prof, avatarColor: pickedAvatarColor });
    closeModal('modalLogin');
    showToast(`欢迎回来，${prof.nickname}！本地进度已自动合并`);
    renderMine();
    renderLobby();
  });

  $('btnSubmitLogin').addEventListener('click', () => {
    const nick = ($('loginNicknameInput').value || '').trim() || '手作星人';
    const cur = store.getState().account;
    store.login({
      nickname: nick,
      openId: cur.openId || `local-${Date.now().toString(36)}`,
      avatar: cur.avatar || null,
      avatarColor: pickedAvatarColor,
    });
    store.getState().account.avatarColor = pickedAvatarColor;
    host.saveState(store.getState());
    closeModal('modalLogin');
    showToast(loginEditMode ? '手作资料已更新' : '登录成功，已合并全部本地草稿与收藏');
    renderMine();
    renderLobby();
  });

  // 导入图纸弹窗按钮
  $('btnParseShareInput').addEventListener('click', () => parseShareInput($('importShareInput').value));
  $('btnPlayImported').addEventListener('click', launchImportedPattern);
  $('btnCopyImportedLink').addEventListener('click', async () => {
    if (!importedShareData) return;
    const text = importedShareUrl
      ? buildShareMessage(importedShareData.title, importedShareRawCode, importedShareUrl)
      : (importedShareRawCode ? buildShareMessage(importedShareData.title, importedShareRawCode) : '');
    if (!text) return;
    await host.copyText(text);
    showToast(importedShareUrl ? '已复制独立分享链接' : '已复制该图纸分享链接与口令');
  });

  // 制作台顶栏与工具
  $('btnStudioBack').addEventListener('click', handleBackNavigation);
  $('btnPhotoBack').addEventListener('click', handleBackNavigation);
  $('btnCoopBack').addEventListener('click', handleBackNavigation);

  $('btnShareStudioPattern').addEventListener('click', async () => {
    if (!studio) return;
    if (studio.placed.size > 0) {
      await copyOrShareBundle({
        title: studio.title,
        mode: studio.mode,
        cells: studio.placed,
        palette: studio.paletteMap,
      });
    } else if (studio.pattern) {
      await copyOrShareBundle({
        title: studio.pattern.name,
        mode: studio.mode,
        grid: studio.pattern.grid,
        palette: studio.pattern.palette,
        width: studio.pattern.columns,
        height: studio.pattern.rows,
      });
    } else {
      showToast('先摆上几颗豆子再分享图纸吧');
    }
  });

  $('btnRenameFree').addEventListener('click', () => {
    if (!studio) return;
    const presets = ['彩虹小挂件', '像素爱心', '我的原创拼豆', '午后灵感豆画', '几何小方牌'];
    const next = presets[(presets.indexOf(studio.title) + 1) % presets.length];
    studio.title = next;
    updateStudioHUD();
    persistCurrentDraft();
    showToast(`已切换作品名为「${next}」（定型时也可自由输入）`);
  });

  $('btnRefCard').addEventListener('click', () => openReferenceModal());

  const openPhotoBlueprintModal = () => {
    if (!photoState.result) return;
    openReferenceModal({
      name: photoState.sourceName || '照片拼豆',
      columns: photoState.result.width,
      rows: photoState.result.height,
      grid: photoState.result.grid,
      palette: photoState.result.palette,
      paletteList: photoState.result.paletteList,
      beadCount: photoState.result.beadCount,
      colorCount: photoState.result.colorCount,
    });
  };
  $('btnZoomPhotoBlueprint').addEventListener('click', openPhotoBlueprintModal);
  $('photoPreviewCanvas').addEventListener('click', openPhotoBlueprintModal);

  $('btnToggleUnderlay').addEventListener('click', () => {
    if (!studio || studio.boardMode === 'free') return;
    studio.showUnderlay = !studio.showUnderlay;
    renderer.showUnderlay = studio.showUnderlay;
    $('btnToggleUnderlay').setAttribute('aria-pressed', String(studio.showUnderlay));
    $('underlayBtnLabel').textContent = studio.showUnderlay ? '垫底图：开' : '垫底图：关';
    $('btnLocate').hidden = !studio.showUnderlay;
    sound.playPaperRustle(studio.showUnderlay);
    showStageHint(studio.showUnderlay ? '已将参考底图垫入豆板下方' : '已抽出底图，恢复纯净白板');
  });

  $('btnToggleSymmetry').addEventListener('click', () => {
    if (!studio || studio.boardMode !== 'free') return;
    studio.symmetry = !studio.symmetry;
    renderer.symmetry = studio.symmetry;
    $('btnToggleSymmetry').setAttribute('aria-pressed', String(studio.symmetry));
    $('symmetryBtnLabel').textContent = studio.symmetry ? '镜像轴：开' : '镜像轴：关';
    persistCurrentDraft();
    showStageHint(studio.symmetry ? '已开启左右镜像对称摆豆' : '已关闭镜像对称轴');
  });

  $('btnZoomToggle').addEventListener('click', () => {
    if (!studio) return;
    if (studio.boardMode === 'free') {
      renderer.fitToContent(true);
    } else if (renderer.viewPreset === 'overview') {
      renderer.focusWorkArea(true);
    } else {
      renderer.fitOverview(true);
    }
    updateZoomToggleLabel();
  });

  $('btnLocate').addEventListener('click', locateNextMissingBead);
  $('btnStartIron').addEventListener('click', () => enterIroningFlow(true));
  $('btnCancelIron').addEventListener('click', cancelIroningFlow);
  $('btnAutoIron').addEventListener('click', () => {
    if (!studio || studio.stage !== 'ironing') return;
    const next = !renderer.iron.autoSweeping;
    renderer.setAutoIron(next);
    $('btnAutoIron').textContent = next ? '暂停代熨' : '匀速代熨';
  });
  $('btnPeelPaper').addEventListener('click', startPeelAndFinish);

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!studio) return;
      studio.tool = btn.dataset.tool;
      syncStudioToolUI();
    });
  });

  $('btnToggleFocus').addEventListener('click', () => {
    if (!studio) return;
    studio.focusColorOnly = !studio.focusColorOnly;
    renderer.focusColorKey = studio.focusColorOnly ? studio.selectedColorKey : null;
    syncStudioToolUI();
    showToast(studio.focusColorOnly ? '已开启单色聚焦高亮' : '已显示全部颜色');
  });

  $('btnUndo').addEventListener('click', performUndo);
  $('btnRedo').addEventListener('click', performRedo);

  // 制作台更多菜单
  $('btnStudioMenu').addEventListener('click', () => {
    clearBoardArmedUntil = 0;
    $('menuClearBoard').textContent = '清空当前豆板（点击两次确认）';
    openModal('modalStudioMenu');
  });
  $('menuFitView').addEventListener('click', () => {
    renderer.fitOverview(true);
    updateZoomToggleLabel();
    closeModal('modalStudioMenu');
  });
  $('menuToggleCoords').addEventListener('click', () => {
    const next = !renderer.showGridCoords;
    renderer.showGridCoords = next;
    store.updateSettings({ showGridCoords: next });
    showToast(next ? '已显示 5 格刻度线' : '已隐藏 5 格刻度线');
    closeModal('modalStudioMenu');
  });
  $('menuShareCurrentBoard').addEventListener('click', async () => {
    closeModal('modalStudioMenu');
    $('btnShareStudioPattern').click();
  });
  $('menuExportCurrentPng').addEventListener('click', async () => {
    if (!studio || studio.placed.size === 0) {
      showToast('豆板还是空的哦');
      return;
    }
    const png = renderer.exportCharmPng(640, false);
    await host.savePng(png, `${studio.title || 'perler-bead'}.png`);
    showToast('已导出当前透明 PNG');
    closeModal('modalStudioMenu');
  });
  $('menuClearBoard').addEventListener('click', () => {
    if (!studio) return;
    if (studio.isCoop && coopSession && coopSession.role !== 'host') {
      showToast('多人房间仅房主可清空豆板');
      return;
    }
    const now = Date.now();
    if (now > clearBoardArmedUntil) {
      clearBoardArmedUntil = now + 3500;
      $('menuClearBoard').textContent = '再次点击立即清空全部豆子';
      return;
    }
    studio.placed.clear();
    studio.cellOwners.clear();
    studio.undoStack = [];
    studio.redoStack = [];
    if (studio.isCoop && coopSession) coopSession.sendClearBoard();
    updateStudioHUD();
    updateBeadBoxCounts();
    persistCurrentDraft();
    closeModal('modalStudioMenu');
    showToast('已清空当前豆板');
  });

  // 多人房顶部条、审批条与成员治理弹窗
  $('btnCopyRoomCode').addEventListener('click', async () => {
    if (!studio?.roomCode) return;
    const url = buildRoomInviteUrl(studio.roomCode, {
      boardMode: studio.boardMode,
      patternId: studio.boardMode === 'official' ? studio.pattern?.id : null,
    });
    await host.copyText(`快来和我多人合拼「${studio.title}」，房间号 ${studio.roomCode}：${url}`);
    showToast(`已复制独立房间链接（${studio.roomCode}）`);
  });

  $('btnOpenCoopMembers').addEventListener('click', () => {
    renderCoopMembersModal();
    openModal('modalCoopMembers');
  });

  $('inRoomRequireApproval').addEventListener('change', (e) => {
    if (!coopSession) return;
    coopSession.setRequireApproval(e.target.checked);
    showToast(e.target.checked ? '已开启进房需房主同意' : '已允许凭房号直接进房');
  });

  $('inRoomLockToggle').addEventListener('change', (e) => {
    if (!coopSession) return;
    coopSession.setLocked(e.target.checked);
    showToast(e.target.checked ? '已锁定房间，不再接受新成员' : '已解锁房间');
  });

  $('btnSimJoinRequest').addEventListener('click', () => {
    if (!coopSession) return;
    coopSession.simulateJoinRequest();
    closeModal('modalCoopMembers');
    updateApprovalBanner();
  });

  $('btnApproveJoin').addEventListener('click', () => {
    if (!coopSession || coopSession.pendingRequests.size === 0) return;
    const req = coopSession.pendingRequests.values().next().value;
    coopSession.approvePeer(req.id, {
      boardMode: studio.boardMode,
      patternId: studio.pattern?.source === 'official' ? studio.pattern.id : null,
      cells: Object.fromEntries(studio.placed.entries()),
    });
    updateApprovalBanner();
    updateCoopRibbon();
    showToast(`已同意「${req.name}」加入合拼`);
  });

  $('btnRejectJoin').addEventListener('click', () => {
    if (!coopSession || coopSession.pendingRequests.size === 0) return;
    const req = coopSession.pendingRequests.values().next().value;
    coopSession.rejectPeer(req.id, '房主已拒绝');
    updateApprovalBanner();
    showToast(`已拒绝「${req.name}」的进房申请`);
  });

  $('btnOpenStickers').addEventListener('click', () => {
    const drawer = $('stickerDrawer');
    drawer.hidden = !drawer.hidden;
  });

  $('btnToggleDemoPartner').addEventListener('click', () => {
    if (!coopSession || !studio) return;
    const btn = $('btnToggleDemoPartner');
    if (coopSession.demoActive) {
      coopSession.stopDemoPartner();
      btn.classList.remove('active');
      btn.textContent = '搭子体验';
      showToast('已暂停搭子陪拼体验');
    } else {
      coopSession.startDemoPartner({
        pattern: studio.pattern,
        getCell: (c, r) => studio.placed.get(`${c},${r}`) || null,
        onCursorMove: (cursor) => {
          renderer.setPartnerCursor(cursor);
        },
        onPlaceBead: (c, r, colorKey) => {
          if (!studio || studio.stage !== 'placing') return;
          const fallbackKey = studio.paletteMap[colorKey] ? colorKey : (studio.paletteList[0]?.key || 'A');
          const key = `${c},${r}`;
          studio.placed.set(key, fallbackKey);
          studio.cellOwners.set(key, 'demo-partner');
          renderer.triggerBeadPop(c, r);
          sound.playPartnerPop();
          updateStudioHUD();
          updateBeadBoxCounts();
          updateCoopRibbon();
          persistCurrentDraft();
        },
        onSticker: (payload) => {
          renderer.spawnFloatingSticker(payload.col, payload.row, `${payload.name.replace(/（.*）/, '')}: ${payload.text}`, payload.color);
        },
      });
      btn.classList.add('active');
      btn.textContent = '暂停搭子';
      updateCoopRibbon();
      showToast(studio.boardMode === 'free' ? '小桃已在画布旁和你一起自由拼！' : '小桃已加入右半边一起拼豆！');
    }
  });

  // 照片转拼豆控件
  $('photoFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const img = await loadImageFromFile(file);
      photoState.sourceImage = img;
      photoState.sampleId = '';
      photoState.sourceName = file.name.replace(/\.[^.]+$/, '').slice(0, 14) || '我的照片拼豆';
      $('photoSampleChips').querySelectorAll('.sample-chip').forEach((el) => el.classList.remove('active'));
      runPhotoConversion();
      showToast('已载入照片并生成拼豆预览');
    } catch (_) {
      showToast('图片读取失败，请换一张照片试试');
    }
    e.target.value = '';
  });

  $('photoGridPills').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-pill');
    if (!btn) return;
    const val = btn.dataset.size;
    photoState.gridPreset = val;
    $('photoGridPills').querySelectorAll('.seg-pill').forEach((el) => el.classList.toggle('active', el === btn));
    const customRow = $('photoCustomGridRow');
    if (val === 'custom') {
      customRow.hidden = false;
      $('photoCustomW').value = String(photoState.customWidth);
      $('photoCustomH').value = String(photoState.customHeight);
      photoState.gridWidth = photoState.customWidth;
      photoState.gridHeight = photoState.customHeight;
    } else {
      customRow.hidden = true;
      const sz = Number(val) || 36;
      photoState.gridWidth = sz;
      photoState.gridHeight = sz;
    }
    runPhotoConversion();
  });

  const applyCustomPhotoGrid = () => {
    const w = Math.max(8, Math.min(150, Math.round(Number($('photoCustomW').value) || 60)));
    const h = Math.max(8, Math.min(150, Math.round(Number($('photoCustomH').value) || 60)));
    photoState.customWidth = w;
    photoState.customHeight = h;
    $('photoCustomW').value = String(w);
    $('photoCustomH').value = String(h);
    if (photoState.gridPreset === 'custom') {
      photoState.gridWidth = w;
      photoState.gridHeight = h;
      runPhotoConversion();
    }
  };
  $('btnApplyCustomGrid').addEventListener('click', applyCustomPhotoGrid);
  $('photoCustomW').addEventListener('change', applyCustomPhotoGrid);
  $('photoCustomH').addEventListener('change', applyCustomPhotoGrid);

  $('photoMaxColors').addEventListener('input', (e) => {
    photoState.maxColors = Number(e.target.value);
    $('photoMaxColorsVal').textContent = `${photoState.maxColors} 色`;
    runPhotoConversion();
  });
  $('photoContrast').addEventListener('input', (e) => {
    photoState.contrast = Number(e.target.value);
    $('photoContrastVal').textContent = String(photoState.contrast);
    runPhotoConversion();
  });
  $('photoSaturation').addEventListener('input', (e) => {
    photoState.saturation = Number(e.target.value);
    $('photoSaturationVal').textContent = String(photoState.saturation);
    runPhotoConversion();
  });
  $('photoZoom').addEventListener('input', (e) => {
    photoState.zoom = Number(e.target.value) / 100;
    $('photoZoomVal').textContent = `${photoState.zoom.toFixed(1)}×`;
    runPhotoConversion();
  });
  $('photoRemoveBg').addEventListener('change', (e) => {
    photoState.removeBg = e.target.checked;
    runPhotoConversion();
  });

  $('btnSharePhotoBlueprint').addEventListener('click', async () => {
    if (!photoState.result || photoState.result.beadCount === 0) return;
    await copyOrShareBundle({
      title: photoState.sourceName || '照片拼豆图纸',
      mode: 'photo',
      grid: photoState.result.grid,
      palette: photoState.result.palette,
      width: photoState.result.width,
      height: photoState.result.height,
    });
  });

  $('btnExportBlueprint').addEventListener('click', async () => {
    if (!photoState.result) return;
    const png = renderBlueprintPng(photoState.result, `${photoState.sourceName} · 拼豆图纸`);
    await host.savePng(png, `${photoState.sourceName}-图纸.png`);
    showToast('已保存高清豆单图纸 PNG');
  });

  $('btnLaunchPhotoPattern').addEventListener('click', () => {
    if (!photoState.result || photoState.result.beadCount === 0) {
      showToast('当前图片没有有效豆粒，请关闭去底或换图');
      return;
    }
    const pat = createCustomPattern({
      id: `photo-${Date.now().toString(36)}`,
      name: photoState.sourceName || '照片拼豆',
      source: 'photo',
      width: photoState.result.width,
      height: photoState.result.height,
      grid: photoState.result.grid,
      palette: photoState.result.palette,
      theme: { accent: '#4B8FD9', secondary: '#E66858' },
    });
    openPhotoStudio(pat);
  });

  $('btnLaunchPhotoCoop').addEventListener('click', () => {
    if (!photoState.result || photoState.result.beadCount === 0) {
      showToast('当前图片没有有效豆粒，请关闭去底或换图');
      return;
    }
    const pat = createCustomPattern({
      id: `coop-photo-${Date.now().toString(36)}`,
      name: photoState.sourceName || '照片合拼',
      source: 'photo',
      width: photoState.result.width,
      height: photoState.result.height,
      grid: photoState.result.grid,
      palette: photoState.result.palette,
      theme: { accent: '#4B8FD9', secondary: '#E66858' },
    });
    openCoopStudio({
      boardMode: 'photo',
      photoPattern: pat,
      roomCode: generateRoomCode(),
      role: 'host',
      requireApproval: coopLobbyState.requireApproval,
    });
  });

  // 多人合拼大厅三模式与建房
  $('coopModeTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-pill');
    if (!btn) return;
    coopLobbyState.boardMode = btn.dataset.coopMode;
    renderCoopLobby();
  });

  $('coopPhotoFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const img = await loadImageFromFile(file);
      photoState.sourceImage = img;
      photoState.sampleId = '';
      photoState.sourceName = file.name.replace(/\.[^.]+$/, '').slice(0, 14) || '照片图纸';
      runPhotoConversion();
      renderCoopLobby();
      showToast('已用选定照片生成合拼图纸');
    } catch (_) {
      showToast('照片读取失败');
    }
    e.target.value = '';
  });

  $('btnCoopConfigPhoto').addEventListener('click', () => {
    setView('photo', { pushHistory: true });
    initPhotoView();
  });

  $('coopRequireApproval').addEventListener('change', (e) => {
    coopLobbyState.requireApproval = e.target.checked;
  });

  $('btnRefreshRoomCode').addEventListener('click', () => {
    coopLobbyState.roomCode = generateRoomCode();
    $('coopPreviewCode').textContent = coopLobbyState.roomCode;
  });

  $('btnCreateCoopRoom').addEventListener('click', () => {
    const freeTitle = ($('coopFreeTitleInput').value || '').trim() || '午后自由共创板';
    coopLobbyState.freeTitle = freeTitle;
    openCoopStudio({
      boardMode: coopLobbyState.boardMode,
      patternId: coopLobbyState.patternId,
      freeTitle,
      roomCode: coopLobbyState.roomCode,
      role: 'host',
      requireApproval: coopLobbyState.requireApproval,
    });
  });

  $('btnJoinCoopRoom').addEventListener('click', () => {
    const code = ($('coopJoinInput').value || '').replace(/\D/g, '').slice(0, 4);
    if (code.length !== 4) {
      showToast('请输入 4 位数字房间号');
      return;
    }
    openCoopStudio({
      boardMode: coopLobbyState.boardMode,
      patternId: coopLobbyState.patternId,
      freeTitle: `房间 ${code}`,
      roomCode: code,
      role: 'guest',
      requireApproval: false,
    });
  });

  // 完工弹窗 & 海报弹窗 & 藏品详情弹窗
  $('completeTitleInput').addEventListener('change', (e) => {
    if (!latestCompletedItem) return;
    const newTitle = e.target.value.trim() || latestCompletedItem.title;
    latestCompletedItem.title = newTitle;
    const colItem = store.getState().collection.find((c) => c.id === latestCompletedItem.id);
    if (colItem) {
      colItem.title = newTitle;
      host.saveState(store.getState());
    }
  });

  $('btnGenPoster').addEventListener('click', () => {
    if (latestCompletedItem) {
      openPosterForItem(latestCompletedItem, latestCompletedItem.fullPng);
    }
  });

  $('btnCopyWorkShare').addEventListener('click', async () => {
    if (!latestCompletedItem) return;
    if (latestCompletedItem.shareToken) {
      store.recordShare(latestCompletedItem, { shareToken: latestCompletedItem.shareToken });
      await host.copyText(buildShareMessage(latestCompletedItem.title, latestCompletedItem.shareToken));
      renderMine();
      showToast('已复制该作品的分享链接与同款口令');
    } else if (studio) {
      await copyOrShareBundle({
        title: latestCompletedItem.title,
        mode: latestCompletedItem.mode,
        cells: studio.placed,
        palette: studio.paletteMap,
        collectionItem: latestCompletedItem,
      });
    }
  });

  $('btnSaveTransparentPng').addEventListener('click', async () => {
    if (!latestCompletedItem) return;
    await host.savePng(latestCompletedItem.fullPng, `${latestCompletedItem.title}.png`);
    showToast('已保存 640×640 透明挂件 PNG');
  });

  $('btnGoCollectionWall').addEventListener('click', () => {
    closeModal('modalComplete');
    leaveStudioToTab('collection');
  });

  $('btnDownloadPoster').addEventListener('click', async () => {
    if (!activePosterDataUrl) return;
    await host.savePng(activePosterDataUrl, `${activePosterMeta?.title || '豆豆工坊'}-纪念海报.png`);
    showToast('纪念海报已保存到本地');
  });

  $('btnSharePoster').addEventListener('click', async () => {
    if (!activePosterMeta) return;
    const rec = store.recordShare(activePosterMeta, { shareToken: activePosterMeta.shareToken || null });
    renderMine();
    const shareText = activePosterMeta.shareToken
      ? buildShareMessage(activePosterMeta.title, activePosterMeta.shareToken)
      : `我在《豆豆工坊》亲手定型了「${activePosterMeta.title}」（用豆 ${activePosterMeta.beadCount} 颗），分享码 ${rec.shareCode}！`;
    try {
      if (host.canShare()) {
        await host.share({ title: `豆豆工坊 · ${activePosterMeta.title}`, text: shareText });
        showToast('分享成功！');
      } else {
        await host.copyText(shareText);
        showToast(`已复制分享文案与同款口令`);
      }
    } catch (_) {
      await host.copyText(shareText);
      showToast(`已复制分享文案与同款口令`);
    }
  });

  $('btnDetailPoster').addEventListener('click', () => {
    const item = store.getState().collection.find((c) => c.id === activeDetailItemId);
    if (item) {
      closeModal('modalCharmDetail');
      openPosterForItem(item);
    }
  });

  $('btnDetailShareToken').addEventListener('click', async () => {
    const item = store.getState().collection.find((c) => c.id === activeDetailItemId);
    if (!item) return;
    if (item.shareToken) {
      store.recordShare(item, { shareToken: item.shareToken });
      await host.copyText(buildShareMessage(item.title, item.shareToken));
      renderMine();
      showToast('已复制同款图纸分享链接与口令');
    } else if (item.patternId) {
      const pat = await loadOfficialLevel(item.patternId);
      await copyOrShareBundle({
        title: item.title,
        mode: item.mode,
        grid: pat.grid,
        palette: pat.palette,
        width: pat.columns,
        height: pat.rows,
        collectionItem: item,
      });
    } else {
      showToast('该旧藏品未附带豆阵口令，可点上方生成纪念海报分享');
    }
  });

  $('btnDetailSavePng').addEventListener('click', async () => {
    const item = store.getState().collection.find((c) => c.id === activeDetailItemId);
    if (!item) return;
    await host.savePng(item.thumbDataUrl, `${item.title}.png`);
    showToast('已导出透明挂件 PNG');
  });

  $('btnDetailDelete').addEventListener('click', async () => {
    if (!activeDetailItemId) return;
    const now = Date.now();
    if (now > detailDeleteArmedUntil) {
      detailDeleteArmedUntil = now + 3500;
      $('btnDetailDelete').textContent = '再点一次确认移除';
      return;
    }
    const targetId = activeDetailItemId;
    store.deleteCollectionItem(targetId);
    const session = await ensureFreshAuthSession();
    if (session?.accessToken) {
      deleteCloudWork(session.accessToken, targetId).catch(() => {});
    }
    closeModal('modalCharmDetail');
    showToast('已从软木板移除');
    renderCollection();
    renderLobby();
    renderMine();
  });

  // 键盘快捷键（PC 网页端）
  window.addEventListener('keydown', (e) => {
    if (activeView !== 'studio' || !studio) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    const key = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) performRedo();
      else performUndo();
    } else if (key === 'z') {
      performUndo();
    } else if (key === 'e') {
      studio.tool = 'erase';
      syncStudioToolUI();
    } else if (key === 'b') {
      studio.tool = 'place';
      syncStudioToolUI();
    } else if (key === 'i' && studio.boardMode === 'free') {
      studio.tool = 'picker';
      syncStudioToolUI();
    } else if (key === 'h' && studio.showUnderlay) {
      locateNextMissingBead();
    }
  });

  window.addEventListener('popstate', () => {
    handleBackNavigation();
  });
}

// ==================== 启动初始化 ====================
async function boot() {
  bindSafeAreaAndCapsule(() => {
    renderer?.resize();
  });

  renderer = new BeadBoardRenderer($('beadCanvas'));
  bindCanvasGestures();
  bindRefModalGestures();
  bindUIEvents();

  await store.init();
  const cloudCfg = await initCloudBridge();
  configureAccountAuth({
    apiBase: cloudCfg.accountApiBase,
    clientId: cloudCfg.accountClientId,
  });

  // 拉取后台发布的云端官方精品图纸，与内置保底图纸融合展示
  try {
    const cloudPatterns = await fetchCloudOfficialPatterns();
    if (cloudPatterns.length > 0) {
      setCloudOfficialPatternMeta(cloudPatterns);
    }
  } catch (_) {}

  // 自动恢复已保存的相伴统一账号会话并刷新云端数据
  const existingSession = await ensureFreshAuthSession();
  if (existingSession?.user?.username) {
    store.login({
      nickname: existingSession.user.username,
      openId: existingSession.user.uid,
      avatar: existingSession.user.avatar_url || null,
    });
    syncAccountCloudData().catch(() => {});
  }

  syncSoundUI();

  preloadSharedSprites();

  renderLobby();
  renderCollection();
  renderMine();
  startRenderLoop();

  host.on('hide', () => {
    sound.onHide();
    persistCurrentDraft();
    host.flush();
  });

  host.on('show', () => {
    sound.onShow();
    renderer?.resize();
  });

  window.addEventListener('resize', () => {
    renderer?.resize();
  }, { passive: true });

  // 处理独立域名路由 (/s/<code>、/r/<room>) 与离线参数 (#share=DDB1:...、?room=XXXX、?official=<id>)
  const pathRoute = parsePathRoute();
  const query = host.getLaunchQuery();
  const allOfficialMeta = getAllOfficialLevelMeta();
  if (pathRoute.kind === 'share') {
    openCloudShareByCode(pathRoute.code);
  } else if (pathRoute.kind === 'room') {
    const bm = query.mode === 'free' || query.mode === 'photo' ? query.mode : 'official';
    const patId = allOfficialMeta.some((m) => m.id === query.pattern)
      ? query.pattern
      : allOfficialMeta[0].id;
    openCoopStudio({
      boardMode: bm,
      patternId: patId,
      roomCode: pathRoute.roomCode,
      role: 'guest',
      requireApproval: false,
    });
  } else if (query.official) {
    openOfficialStudio(query.official);
  } else if (query.share && query.share.includes('DDB1:')) {
    openImportModalWithToken(query.share);
  } else if (query.room && /^\d{4}$/.test(query.room)) {
    const bm = query.mode === 'free' || query.mode === 'photo' ? query.mode : 'official';
    const patId = allOfficialMeta.some((m) => m.id === query.pattern)
      ? query.pattern
      : allOfficialMeta[0].id;
    openCoopStudio({
      boardMode: bm,
      patternId: patId,
      roomCode: query.room,
      role: 'guest',
      requireApproval: false,
    });
  }

  host.ready();
}

boot();
