// 豆豆工坊主控制器 · 3 底 Tab 小程序架构 + 50×50 精品 / 无限自由拼 / 照片转拼豆 / 双人合拼
import { host, bindSafeAreaAndCapsule } from './host.js';
import { sound } from './audio.js';
import {
  OFFICIAL_LEVEL_META,
  FREE_PALETTE,
  FREE_PALETTE_MAP,
  FREE_PALETTE_CATEGORIES,
  loadOfficialLevel,
  createCustomPattern,
} from './patterns.js';
import { BeadBoardRenderer, preloadSharedSprites, renderReferenceCard } from './renderer.js';
import {
  SAMPLE_PHOTOS,
  generateSampleImage,
  loadImageFromFile,
  convertImageToBeadPattern,
  renderBlueprintPng,
} from './photo-converter.js';
import { generateSharePoster } from './poster.js';
import { createStore, formatElapsed } from './store.js';
import { CoopSession, COOP_STICKERS, generateRoomCode } from './coop.js';

const MODE_LABELS = {
  official: '官方精品',
  free: '无限自由拼',
  photo: '照片转拼豆',
  coop: '双人合拼',
};

const $ = (id) => document.getElementById(id);

const store = createStore(host);
let renderer = null;
let rafId = null;
let lastFrameAt = 0;

// 导航状态
let activeTab = 'lobby';
let activeView = 'lobby';
let collectionFilter = 'all';

// 当前制作台会话状态
let studio = null;
let coopSession = null;
let clearBoardArmedUntil = 0;

// 照片转拼豆状态
let photoState = {
  sourceImage: null,
  sourceName: '落日橘猫',
  sampleId: 'sunset-cat',
  gridSize: 24,
  maxColors: 10,
  contrast: 0,
  saturation: 8,
  zoom: 1,
  removeBg: false,
  result: null,
};

// 双人合拼大厅选择状态
let coopLobbyState = {
  patternId: OFFICIAL_LEVEL_META[0].id,
  roomCode: generateRoomCode(),
};

// 弹窗上下文
let latestCompletedItem = null;
let activeDetailItemId = null;
let activePosterDataUrl = null;
let activePosterMeta = null;
let refModalHighlightKey = null;
let detailDeleteArmedUntil = 0;

// 豆盒分类（自由拼）
let freePaletteCategory = 'all';

// Toast 定时器
let toastTimer = null;
let stageHintTimer = null;

function showToast(msg, duration = 2200) {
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

function closeAllModals() {
  ['modalComplete', 'modalPoster', 'modalReference', 'modalCharmDetail', 'modalLogin', 'modalStudioMenu']
    .forEach(closeModal);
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
  // 若有打开弹窗先关弹窗
  const openModalId = ['modalPoster', 'modalComplete', 'modalReference', 'modalCharmDetail', 'modalLogin', 'modalStudioMenu']
    .find((id) => !$(id)?.hidden);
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

  // 顶部云端同步芯片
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

  // 自动保存续拼条（仅展示有效有进度的草稿）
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

  // 4 款官方 50×50 精品卡片
  const grid = $('officialGrid');
  grid.innerHTML = '';
  const doneIds = new Set(state.collection.filter((c) => c.patternId).map((c) => c.patternId));

  OFFICIAL_LEVEL_META.forEach((meta) => {
    const draft = store.getDraft(`official:${meta.id}`);
    const placedCount = draft?.beadCount || 0;
    const pct = meta.beadCount > 0 ? Math.min(100, Math.round((placedCount / meta.beadCount) * 100)) : 0;
    const isDone = doneIds.has(meta.id);

    const card = document.createElement('button');
    card.className = 'pattern-card';
    card.dataset.levelId = meta.id;
    card.innerHTML = `
      <div class="pattern-thumb-wrap">
        <span class="pattern-tag-pill">${meta.tag}</span>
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
    ? `共定型 ${allCount} 件手作挂件 · 点击可导出 PNG 或生成纪念海报`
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
        <img src="${item.thumbDataUrl}" alt="${item.title}">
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

// ==================== Tab 3：我的页面渲染 ====================
function renderMine() {
  const state = store.getState();
  const acc = state.account;

  const avatar = $('accountAvatar');
  avatar.style.background = acc.avatarColor || '#E66858';
  avatar.textContent = (acc.nickname || '手').trim().slice(0, 1);

  $('accountName').textContent = acc.nickname || '手作访客';
  const badge = $('accountBadge');
  badge.textContent = acc.loggedIn ? '云端已同步' : '本地访客';
  badge.classList.toggle('synced', acc.loggedIn);

  $('accountDesc').textContent = acc.loggedIn
    ? `已自动合并本地草稿与软木板作品，所有新作将署名「${acc.nickname}」。`
    : '登录后自动合并本地拼豆草稿与软木板收藏，随时续拼与分享署名。';

  const actionBtn = $('btnAccountAction');
  actionBtn.textContent = acc.loggedIn ? '退出' : '登录';
  actionBtn.className = acc.loggedIn ? 'secondary-btn compact' : 'primary-btn compact';

  // 4 项统计
  $('statCompleted').textContent = String(state.stats.completedCount || 0);
  $('statBeads').textContent = String(state.stats.totalBeadsPlaced || 0);
  $('statCoop').textContent = String(state.stats.coopSessions || 0);
  $('statShared').textContent = String(state.stats.sharedCount || 0);

  // 自动保存草稿
  const drafts = store.listDrafts();
  $('draftCountPill').textContent = `${drafts.length} 份`;
  const draftsWrap = $('mineDraftsList');
  draftsWrap.innerHTML = '';
  if (drafts.length === 0) {
    draftsWrap.innerHTML = '<p class="empty-inline">还没有未完草稿，去大厅选一张 50×50 图纸或开一板自由拼吧。</p>';
  } else {
    drafts.forEach((d) => {
      const row = document.createElement('div');
      row.className = 'draft-row';
      const progressText = d.targetCount > 0
        ? `${d.beadCount || 0} / ${d.targetCount} 颗`
        : `${d.beadCount || 0} 颗 · 无限格`;
      row.innerHTML = `
        <div class="draft-row-info">
          <strong>${escapeHtml(d.title || '未命名草稿')}</strong>
          <span>${MODE_LABELS[d.mode] || '拼豆'} · ${progressText} · ${formatRelativeTime(d.updatedAt)}</span>
        </div>
        <div class="draft-row-actions">
          <button class="secondary-btn compact" data-resume="${d.id}">续拼</button>
          <button class="text-btn" data-del-draft="${d.id}" aria-label="删除草稿">删</button>
        </div>
      `;
      row.querySelector('[data-resume]').addEventListener('click', () => resumeDraft(d));
      row.querySelector('[data-del-draft]').addEventListener('click', () => {
        store.deleteDraft(d.id);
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
    sharedWrap.innerHTML = '<p class="empty-inline">在作品定型后生成纪念海报并分享，就会出现在这里。</p>';
  } else {
    state.sharedWorks.slice(0, 8).forEach((s) => {
      const row = document.createElement('div');
      row.className = 'draft-row';
      row.innerHTML = `
        <div class="draft-row-info">
          <strong>${escapeHtml(s.title)}</strong>
          <span>${MODE_LABELS[s.mode] || '手作'} · 分享码 ${s.shareCode} · ${formatRelativeTime(s.sharedAt)}</span>
        </div>
        <button class="secondary-btn compact" data-copy-code="${s.shareCode}">复制口令</button>
      `;
      row.querySelector('[data-copy-code]').addEventListener('click', async () => {
        await host.copyText(`我在《豆豆工坊》完成了拼豆作品「${s.title}」(${s.shareCode})！`);
        showToast('已复制分享口令');
      });
      sharedWrap.appendChild(row);
    });
  }

  // 偏好开关
  $('setSound').checked = !state.settings.muted;
  $('setHaptics').checked = state.settings.haptics !== false;
  $('setCoords').checked = state.settings.showGridCoords !== false;
}

// ==================== 制作台启动入口（官方 / 自由拼 / 照片 / 双人） ====================
async function openOfficialStudio(levelId) {
  try {
    const pattern = await loadOfficialLevel(levelId);
    const draftId = `official:${pattern.id}`;
    const draft = store.getDraft(draftId);
    await launchStudioSession({
      draftId,
      mode: 'official',
      title: pattern.name,
      pattern,
      paletteMap: pattern.palette,
      paletteList: pattern.paletteList,
      savedCells: draft?.cells || {},
      elapsedSec: draft?.elapsedSec || 0,
    });
  } catch (err) {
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
    title: existingDraft?.title || patternObj.name,
    pattern: patternObj,
    paletteMap: patternObj.palette,
    paletteList: patternObj.paletteList,
    savedCells: existingDraft?.cells || {},
    elapsedSec: existingDraft?.elapsedSec || 0,
  });
}

async function openCoopStudio(patternId, roomCode, role = 'host') {
  try {
    const pattern = await loadOfficialLevel(patternId);
    const draftId = `coop:${roomCode}:${pattern.id}`;
    const draft = store.getDraft(draftId);

    await launchStudioSession({
      draftId,
      mode: 'coop',
      title: `${pattern.name} · 双人房`,
      pattern,
      paletteMap: pattern.palette,
      paletteList: pattern.paletteList,
      savedCells: draft?.cells || {},
      elapsedSec: draft?.elapsedSec || 0,
      roomCode,
    });

    store.recordCoopSession();
    startCoopConnection(roomCode, role, pattern);
  } catch (_) {
    showToast('双人房间启动失败，请重试');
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
  } else if (draft.mode === 'coop' && draft.patternId) {
    await openCoopStudio(draft.patternId, draft.roomCode || generateRoomCode(), 'host');
  } else {
    await openOfficialStudio(OFFICIAL_LEVEL_META[0].id);
  }
}

async function launchStudioSession({
  draftId,
  mode,
  title,
  pattern,
  paletteMap,
  paletteList,
  savedCells = {},
  elapsedSec = 0,
  symmetry = false,
  roomCode = null,
}) {
  if (coopSession) {
    coopSession.disconnect();
    coopSession = null;
  }

  const placedMap = new Map();
  if (savedCells && typeof savedCells === 'object') {
    for (const [k, v] of Object.entries(savedCells)) {
      if (v && paletteMap[v]) placedMap.set(k, v);
    }
  }

  const firstKey = paletteList[0]?.key || Object.keys(paletteMap)[0] || null;
  studio = {
    draftId,
    mode,
    title,
    pattern,
    paletteMap,
    paletteList,
    placed: placedMap,
    selectedColorKey: firstKey,
    tool: 'place', // 'place' | 'erase' | 'picker'
    showUnderlay: false, // 默认纯净白板！
    focusColorOnly: false,
    symmetry: Boolean(symmetry),
    stage: 'placing', // 'placing' | 'ironing' | 'peeling' | 'complete'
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
    mode,
    pattern,
    paletteMap,
    placedMap,
    symmetry,
    showUnderlay: false,
  });

  // 配置制作台界面显隐
  const isFree = mode === 'free';
  const isCoop = mode === 'coop';
  $('studioRefBar').hidden = isFree;
  $('freeFloatBar').hidden = !isFree;
  $('coopRibbon').hidden = !isCoop;
  $('stickerDrawer').hidden = true;
  $('btnRenameFree').hidden = !isFree;
  $('toolPicker').hidden = !isFree;
  $('btnRedo').hidden = !isFree;
  $('btnToggleFocus').hidden = isFree;
  $('paletteCats').hidden = !isFree;
  $('studioMeterWrap').hidden = isFree;
  $('dockPlacing').hidden = false;
  $('dockIroning').hidden = true;
  $('peelPrompt').hidden = true;
  $('btnStartIron').hidden = false;
  $('btnZoomToggle').hidden = false;
  $('dragCueLabel').hidden = isFree;

  // 默认进入 50×50 时先展示全景方便看全貌，并提示可双指放大或点左下「聚焦细节」
  $('btnToggleUnderlay').setAttribute('aria-pressed', 'false');
  $('underlayBtnLabel').textContent = '垫底图：关';
  $('btnLocate').hidden = true;

  $('btnToggleSymmetry').setAttribute('aria-pressed', String(studio.symmetry));
  $('symmetryBtnLabel').textContent = studio.symmetry ? '镜像轴：开' : '镜像轴：关';

  if (!isFree && pattern) {
    renderReferenceCard($('refMiniCanvas'), pattern, { showGrid: true, showCoords: false });
  }

  if (isFree) {
    renderFreePaletteCategories();
  }

  syncStudioToolUI();
  renderBeadBox();
  updateStudioHUD();
  updateZoomToggleLabel();

  showStageHint(
    isFree
      ? '无限格自由拼 · 轻点单放，拖空白移板，可开镜像轴'
      : '白板看图摆豆 · 轻点单放一颗，拖空白移动，双指缩放'
  );
}

// ==================== 双人合拼联动 ====================
function startCoopConnection(roomCode, role, pattern) {
  const acc = store.getState().account;
  const selfName = acc.loggedIn ? acc.nickname : '我';
  const selfColor = acc.avatarColor || '#E66858';

  $('coopRoomLabel').textContent = `房间 ${roomCode}`;
  $('coopLiveDot').classList.remove('online');
  $('btnToggleDemoPartner').classList.remove('active');
  $('btnToggleDemoPartner').textContent = '搭子体验';

  // 渲染快捷贴纸
  const drawer = $('stickerDrawer');
  drawer.innerHTML = '';
  COOP_STICKERS.forEach((text) => {
    const btn = document.createElement('button');
    btn.className = 'sticker-btn';
    btn.textContent = text;
    btn.addEventListener('click', () => {
      if (!coopSession || !studio) return;
      coopSession.sendSticker(text);
      const centerCell = renderer.screenToCell(renderer.width / 2, renderer.height / 2) || { col: 25, row: 25 };
      renderer.spawnFloatingSticker(centerCell.col, centerCell.row, `${selfName}: ${text}`, selfColor);
      sound.playPartnerPop();
      drawer.hidden = true;
    });
    drawer.appendChild(btn);
  });

  coopSession = new CoopSession({
    roomCode,
    role,
    selfName,
    selfColor,
    onEvent: (type, payload) => {
      if (!studio || studio.mode !== 'coop') return;
      if (type === 'peer-join') {
        studio.partnerName = payload?.peerName || coopSession.peerName;
        $('coopLiveDot').classList.add('online');
        updateCoopRibbon();
        showToast(`${studio.partnerName} 已进入房间`);
        // 同步现有豆盘给新加入搭子
        coopSession.sendSyncSnapshot(Object.fromEntries(studio.placed.entries()), pattern.id);
      } else if (type === 'peer-leave') {
        $('coopLiveDot').classList.remove('online');
        renderer.setPartnerCursor(null);
        updateCoopRibbon();
        showToast('搭子已离开房间');
      } else if (type === 'place') {
        const { col, row, colorKey } = payload;
        if (studio.paletteMap[colorKey]) {
          studio.placed.set(`${col},${row}`, colorKey);
          renderer.triggerBeadPop(col, row);
          sound.playPartnerPop();
          updateStudioHUD();
          updateCoopRibbon();
          persistCurrentDraft();
        }
      } else if (type === 'erase') {
        studio.placed.delete(`${payload.col},${payload.row}`);
        updateStudioHUD();
        persistCurrentDraft();
      } else if (type === 'cursor') {
        renderer.setPartnerCursor({
          col: payload.col,
          row: payload.row,
          name: coopSession.peerName,
          color: coopSession.peerColor,
          updatedAt: performance.now(),
        });
      } else if (type === 'sticker' && !payload.fromSelf) {
        const col = payload.col ?? Math.floor(pattern.columns / 2);
        const row = payload.row ?? Math.floor(pattern.rows / 2);
        renderer.spawnFloatingSticker(col, row, `${payload.name}: ${payload.text}`, payload.color);
        sound.playPartnerPop();
      } else if (type === 'sync-snapshot' && payload.cells) {
        for (const [k, v] of Object.entries(payload.cells)) {
          if (!studio.placed.has(k) && studio.paletteMap[v]) {
            studio.placed.set(k, v);
          }
        }
        updateStudioHUD();
      } else if (type === 'iron-start' && studio.stage === 'placing' && studio.placed.size > 0) {
        enterIroningFlow(false);
        showToast('搭子已铺上助烫纸，一起熨烫吧！');
      }
    },
  });

  coopSession.connect();
  updateCoopRibbon();
}

function updateCoopRibbon() {
  if (!coopSession) return;
  const peerLabel = coopSession.peerOnline ? coopSession.peerName.replace(/（.*）/, '') : '等待搭子';
  $('coopScoreText').textContent = `我 ${coopSession.myBeads} · ${peerLabel} ${coopSession.peerBeads}`;
  $('coopLiveDot').classList.toggle('online', coopSession.peerOnline);
}

// ==================== 制作台核心逻辑：放豆 / 取豆 / 撤销 / 完成度判定 ====================
function computePlacedCountsByColor() {
  const counts = {};
  if (!studio) return counts;
  for (const ck of studio.placed.values()) {
    counts[ck] = (counts[ck] || 0) + 1;
  }
  return counts;
}

// 支持自由摆位匹配：即使玩家整体偏移了位置，只要完整摆出原图形状也能 100% 识别！
function evaluatePatternCompletion() {
  if (!studio?.pattern) return { matched: studio?.placed.size || 0, target: 0, complete: false };
  const pat = studio.pattern;
  const target = pat.beadCount || 0;
  if (target === 0) return { matched: 0, target: 0, complete: false };

  // 1. 先检查标准原位匹配
  let exactMatched = 0;
  for (let r = 0; r < pat.rows; r += 1) {
    const rowStr = pat.grid[r];
    for (let c = 0; c < pat.columns; c += 1) {
      const want = rowStr[c];
      if (!want || want === '.') continue;
      if (studio.placed.get(`${c},${r}`) === want) exactMatched += 1;
    }
  }
  if (exactMatched === target) {
    return { matched: target, target, complete: true, exact: true };
  }

  // 2. 若数量达到目标，额外做一次整体平移匹配检查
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

function applyBeadChanges(changes, recordUndo = true) {
  if (!studio || !changes.length) return;
  const undoBatch = [];
  let addedDelta = 0;

  for (const ch of changes) {
    const key = `${ch.col},${ch.row}`;
    const prev = studio.placed.get(key) || null;
    const next = ch.colorKey || null;
    if (prev === next) continue;

    if (next) {
      studio.placed.set(key, next);
      renderer.triggerBeadPop(ch.col, ch.row);
      if (!prev) addedDelta += 1;
    } else {
      studio.placed.delete(key);
    }

    undoBatch.push({ col: ch.col, row: ch.row, prev, next });

    if (studio.mode === 'coop' && coopSession) {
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
  if (studio.mode === 'coop') updateCoopRibbon();
  persistCurrentDraft();
}

function placeSingleBeadAt(col, row, colorKey = studio?.selectedColorKey) {
  if (!studio || studio.stage !== 'placing' || !colorKey) return false;
  if (studio.mode !== 'free') {
    if (col < 0 || col >= renderer.columns || row < 0 || row >= renderer.rows) return false;
  }

  const changes = [{ col, row, colorKey }];
  if (studio.mode === 'free' && studio.symmetry && col !== 0) {
    changes.push({ col: -col, row, colorKey });
  }

  const key = `${col},${row}`;
  if (studio.placed.get(key) === colorKey && changes.length === 1) {
    return false;
  }

  // 检查是否符合参考图提示音（白板模式照常允许自由摆任意色，只做轻柔音色区分）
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

  if (studio.mode === 'coop' && coopSession) {
    coopSession.sendCursor(col, row, colorKey);
  }
  return true;
}

function eraseSingleBeadAt(col, row) {
  if (!studio || studio.stage !== 'placing') return false;
  const changes = [];
  if (studio.placed.has(`${col},${row}`)) {
    changes.push({ col, row, colorKey: null });
  }
  if (studio.mode === 'free' && studio.symmetry && col !== 0 && studio.placed.has(`${-col},${row}`)) {
    changes.push({ col: -col, row, colorKey: null });
  }
  if (changes.length === 0) return false;
  applyBeadChanges(changes, true);
  sound.playBeadRemove();
  triggerHaptic('light');
  return true;
}

function performUndo() {
  if (!studio || studio.stage !== 'placing' || studio.undoStack.length === 0) {
    showToast('没有可撤销的操作');
    return;
  }
  const batch = studio.undoStack.pop();
  studio.redoStack.push(batch);
  for (const item of batch) {
    const key = `${item.col},${item.row}`;
    if (item.prev) studio.placed.set(key, item.prev);
    else studio.placed.delete(key);
  }
  sound.playBeadRemove();
  updateStudioHUD();
  updateBeadBoxCounts();
  persistCurrentDraft();
}

function performRedo() {
  if (!studio || studio.stage !== 'placing' || studio.redoStack.length === 0) {
    showToast('没有可重做的操作');
    return;
  }
  const batch = studio.redoStack.pop();
  studio.undoStack.push(batch);
  for (const item of batch) {
    const key = `${item.col},${item.row}`;
    if (item.next) {
      studio.placed.set(key, item.next);
      renderer.triggerBeadPop(item.col, item.row);
    } else {
      studio.placed.delete(key);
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
    title: studio.title,
    patternId: studio.pattern?.source === 'official' ? studio.pattern.id : null,
    patternSnapshot: studio.mode === 'photo' && studio.pattern ? {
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
    partnerName: studio.partnerName || null,
    symmetry: studio.symmetry,
  };
  store.saveDraft(draft);
}

// ==================== 制作台 HUD & 豆盒渲染 ====================
function updateStudioHUD() {
  if (!studio) return;
  $('studioTitle').textContent = studio.title;

  const ironBtn = $('btnStartIron');
  const ironLabel = $('btnStartIronLabel');

  if (studio.mode === 'free') {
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
  if (studio.mode === 'free') {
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
  const list = studio.mode === 'free' && freePaletteCategory !== 'all'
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

// 从底部分格豆盒向上拖出一颗豆（银色镊子浮空 54px）或轻点切色
function bindBeadSlotPointer(slot, color) {
  slot.addEventListener('pointerdown', (e) => {
    if (!studio || studio.stage !== 'placing') return;
    sound.unlock();
    const startX = e.clientX;
    const startY = e.clientY;
    const pointerId = e.pointerId;
    let mode = 'undecided'; // 'undecided' | 'drag-bead' | 'scroll-box'
    let captured = false;

    const onMove = (ev) => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      if (mode === 'undecided') {
        if (Math.hypot(dx, dy) < 8) return;
        // 向上拖出豆子；横向滑动交给豆盒滚动
        if (dy < -10 && Math.abs(dy) >= Math.abs(dx) * 0.75) {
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

// ==================== 画布交互：单指轻点放一颗、空白拖动移板、拖已放豆移动、双指零误触缩放 ====================
function bindCanvasGestures() {
  const canvas = $('beadCanvas');
  const pointers = new Map();
  let pinchState = null;
  let pinchGuardUntil = 0;
  let singleState = null; // { id, startX, startY, lastX, lastY, startCell, startBeadKey, kind: 'pending'|'pan'|'move-bead'|'iron' }

  canvas.addEventListener('pointerdown', (e) => {
    if (!studio) return;
    sound.unlock();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // 熨烫阶段：直接拖动迷你熨斗加热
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

    // 第二指按下：立即切换双指缩放，取消单指状态（零误触！）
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

    // 双指缩放 + 平移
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
      // 拖在已有豆粒上且处于摆豆工具：拾起该豆移动；否则一律平移豆板（绝不连续涂豆！）
      if (singleState.startBeadKey && studio.tool === 'place' && renderer.camera.zoom >= 0.45) {
        singleState.kind = 'move-bead';
        // 暂时从原位取起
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
      // 先放回原位让 applyBeadChanges 完整记录撤销批次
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
        // 拖出豆板外即丢弃
        applyBeadChanges([{ col: st.startCell.col, row: st.startCell.row, colorKey: null }], true);
        sound.playBeadRemove();
      }
      return;
    }

    // 单指轻点（未拖动、未双指缩放）→ 精确操作单颗豆！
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
        // 摆豆工具：轻点空钉放 1 颗；若轻点已放同色豆不重复，不同色直接替换为当前色
        placeSingleBeadAt(col, row, studio.selectedColorKey);
      }
    }
  };

  canvas.addEventListener('pointerup', finishPointer);
  canvas.addEventListener('pointercancel', finishPointer);

  // 桌面滚轮缩放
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

  if (broadcast && studio.mode === 'coop' && coopSession) {
    coopSession.sendIronStart();
  }
}

function cancelIroningFlow() {
  if (!studio) return;
  studio.stage = 'placing';
  renderer.cancelIroning();
  sound.stopIroning();
  sound.playPaperRustle(true);

  const isFree = studio.mode === 'free';
  $('dockPlacing').hidden = false;
  $('dockIroning').hidden = true;
  $('peelPrompt').hidden = true;
  $('dragCueLabel').hidden = isFree;
  $('studioRefBar').hidden = isFree;
  $('freeFloatBar').hidden = !isFree;
  $('btnStartIron').hidden = false;
  $('btnZoomToggle').hidden = false;
  $('btnLocate').hidden = !studio.showUnderlay || isFree;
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

function finalizeWorkToCollection() {
  if (!studio) return;
  const useOfficialPng = studio.mode === 'official' && studio.isPatternComplete;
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
  const gridLabel = studio.mode === 'free'
    ? `${b.width}×${b.height}`
    : `${renderer.columns}×${renderer.rows}`;
  const elapsedSec = (studio.elapsedSec || 0) + Math.floor((Date.now() - studio.startedAt) / 1000);
  const acc = store.getState().account;

  const savedItem = store.addCollectionItem({
    title: studio.title.replace(/ · 双人房$/, ''),
    mode: studio.mode,
    patternId: studio.pattern?.source === 'official' ? studio.pattern.id : null,
    beadCount: studio.placed.size,
    colorCount: colors.length,
    gridLabel,
    colors,
    thumbDataUrl,
    authorName: acc.loggedIn ? acc.nickname : '手作玩家',
    partnerName: studio.mode === 'coop' ? (studio.partnerName || coopSession?.peerName || '在线搭子') : null,
    elapsedSec,
  });

  // 完工上报成绩
  host.gameResult(studio.placed.size);

  latestCompletedItem = { ...savedItem, fullPng: charmDataUrl };

  $('completeModeBadge').textContent = `${MODE_LABELS[studio.mode] || '手作'} · 定型成功 ✨`;
  $('completeCharmImg').src = charmDataUrl;
  $('completeTitleInput').value = savedItem.title;
  $('completeStatsText').textContent = `用豆 ${savedItem.beadCount} 颗 · 配色 ${savedItem.colorCount} 色 · ${gridLabel} 格 · 耗时 ${formatElapsed(elapsedSec)}`;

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
      createdAt: item.createdAt || Date.now(),
      gridLabel: item.gridLabel || '50×50',
    });
    activePosterDataUrl = posterUrl;
    activePosterMeta = item;
    $('posterPreviewImg').src = posterUrl;
    sound.playShutter();
    openModal('modalPoster');
  } catch (err) {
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
  const partnerSuffix = item.partnerName ? ` · 与 ${item.partnerName} 合拼` : '';
  $('detailCharmMeta').textContent = `用豆 ${item.beadCount} 颗 · ${item.colorCount} 色 · ${item.gridLabel || '50×50'} 格${partnerSuffix}`;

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

// ==================== 参考图放大对照弹窗 ====================
function openReferenceModal() {
  if (!studio?.pattern) return;
  const pat = studio.pattern;
  refModalHighlightKey = null;
  $('refModalTitle').textContent = `${pat.name} · ${pat.columns}×${pat.rows} 图纸`;
  $('refModalMeta').textContent = `共 ${pat.beadCount} 颗 · ${pat.colorCount} 色`;
  renderReferenceCard($('refModalCanvas'), pat, { showGrid: true, showCoords: true, highlightColor: null });

  const bill = $('refModalBill');
  bill.innerHTML = '';
  pat.paletteList.forEach((c) => {
    const btn = document.createElement('button');
    btn.className = 'bill-chip';
    btn.dataset.colorKey = c.key;
    btn.innerHTML = `<i class="bill-dot" style="background:${c.hex}"></i><span>${escapeHtml(c.name)} ×${c.count}</span>`;
    btn.addEventListener('click', () => {
      refModalHighlightKey = refModalHighlightKey === c.key ? null : c.key;
      bill.querySelectorAll('.bill-chip').forEach((el) => {
        el.classList.toggle('active', el.dataset.colorKey === refModalHighlightKey);
      });
      renderReferenceCard($('refModalCanvas'), pat, {
        showGrid: true,
        showCoords: true,
        highlightColor: refModalHighlightKey,
      });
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
    gridSize: photoState.gridSize,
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

// ==================== 双人合拼大厅初始化 ====================
function renderCoopLobby() {
  const picker = $('coopPatternPicker');
  picker.innerHTML = '';
  OFFICIAL_LEVEL_META.forEach((meta) => {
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
  $('coopPreviewCode').textContent = coopLobbyState.roomCode;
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

  // 音效切换
  $('btnMuteLobby').addEventListener('click', toggleMute);
  $('btnMuteStudio').addEventListener('click', toggleMute);

  // 大厅入口
  $('btnLobbySync').addEventListener('click', () => {
    if (store.getState().account.loggedIn) {
      setView('mine', { pushHistory: false, tab: 'mine' });
    } else {
      openLoginModal();
    }
  });

  $('btnHeroStart').addEventListener('click', () => {
    sound.unlock();
    const latest = store.listDrafts()[0];
    if (latest) resumeDraft(latest);
    else openOfficialStudio(OFFICIAL_LEVEL_META[0].id);
  });

  $('btnResumeLatest').addEventListener('click', () => {
    sound.unlock();
    const latest = store.listDrafts()[0];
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

  // 我的页：登录/退出 & 设置
  $('btnAccountAction').addEventListener('click', () => {
    if (store.getState().account.loggedIn) {
      store.logout();
      showToast('已退出登录，本地草稿与作品仍完整保留');
      renderMine();
      renderLobby();
    } else {
      openLoginModal();
    }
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

  // 登录弹窗
  let pickedAvatarColor = '#E66858';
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
    store.login({
      nickname: nick,
      openId: `local-${Date.now().toString(36)}`,
      avatar: null,
      avatarColor: pickedAvatarColor,
    });
    // 保存自定义头像色
    store.getState().account.avatarColor = pickedAvatarColor;
    host.saveState(store.getState());
    closeModal('modalLogin');
    showToast(`登录成功，已合并全部本地草稿与收藏`);
    renderMine();
    renderLobby();
  });

  // 制作台顶栏与工具
  $('btnStudioBack').addEventListener('click', handleBackNavigation);
  $('btnPhotoBack').addEventListener('click', handleBackNavigation);
  $('btnCoopBack').addEventListener('click', handleBackNavigation);

  $('btnRenameFree').addEventListener('click', () => {
    if (!studio) return;
    // 用完工弹窗外的轻量方式：点击后在按钮旁快速循环或聚焦修改，这里复用登录/输入无原生 prompt
    const presets = ['彩虹小挂件', '像素爱心', '我的原创拼豆', '午后灵感豆画', '几何小方牌'];
    const next = presets[(presets.indexOf(studio.title) + 1) % presets.length];
    studio.title = next;
    updateStudioHUD();
    persistCurrentDraft();
    showToast(`已切换作品名为「${next}」（定型时也可自由输入）`);
  });

  $('btnRefCard').addEventListener('click', openReferenceModal);

  $('btnToggleUnderlay').addEventListener('click', () => {
    if (!studio || studio.mode === 'free') return;
    studio.showUnderlay = !studio.showUnderlay;
    renderer.showUnderlay = studio.showUnderlay;
    $('btnToggleUnderlay').setAttribute('aria-pressed', String(studio.showUnderlay));
    $('underlayBtnLabel').textContent = studio.showUnderlay ? '垫底图：开' : '垫底图：关';
    $('btnLocate').hidden = !studio.showUnderlay;
    sound.playPaperRustle(studio.showUnderlay);
    showStageHint(studio.showUnderlay ? '已将参考底图垫入豆板下方' : '已抽出底图，恢复纯净白板');
  });

  $('btnToggleSymmetry').addEventListener('click', () => {
    if (!studio || studio.mode !== 'free') return;
    studio.symmetry = !studio.symmetry;
    renderer.symmetry = studio.symmetry;
    $('btnToggleSymmetry').setAttribute('aria-pressed', String(studio.symmetry));
    $('symmetryBtnLabel').textContent = studio.symmetry ? '镜像轴：开' : '镜像轴：关';
    persistCurrentDraft();
    showStageHint(studio.symmetry ? '已开启左右镜像对称摆豆' : '已关闭镜像对称轴');
  });

  $('btnZoomToggle').addEventListener('click', () => {
    if (!studio) return;
    if (studio.mode === 'free') {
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

  // 工具切换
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
    const now = Date.now();
    if (now > clearBoardArmedUntil) {
      clearBoardArmedUntil = now + 3500;
      $('menuClearBoard').textContent = '再次点击立即清空全部豆子';
      return;
    }
    studio.placed.clear();
    studio.undoStack = [];
    studio.redoStack = [];
    updateStudioHUD();
    updateBeadBoxCounts();
    persistCurrentDraft();
    closeModal('modalStudioMenu');
    showToast('已清空当前豆板');
  });

  // 双人房条按钮
  $('btnCopyRoomCode').addEventListener('click', async () => {
    if (!studio?.roomCode) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${studio.roomCode}&pattern=${studio.pattern?.id || OFFICIAL_LEVEL_META[0].id}`;
    await host.copyText(url);
    showToast(`已复制房间 ${studio.roomCode} 邀请链接`);
  });

  $('btnOpenStickers').addEventListener('click', () => {
    const drawer = $('stickerDrawer');
    drawer.hidden = !drawer.hidden;
  });

  $('btnToggleDemoPartner').addEventListener('click', () => {
    if (!coopSession || !studio?.pattern) return;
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
          studio.placed.set(`${c},${r}`, colorKey);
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
      studio.partnerName = coopSession.peerName;
      btn.classList.add('active');
      btn.textContent = '暂停搭子';
      updateCoopRibbon();
      showToast('小桃已加入右半边一起拼豆！');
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
    photoState.gridSize = Number(btn.dataset.size) || 24;
    $('photoGridPills').querySelectorAll('.seg-pill').forEach((el) => el.classList.toggle('active', el === btn));
    runPhotoConversion();
  });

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

  // 双人合拼大厅按钮
  $('btnRefreshRoomCode').addEventListener('click', () => {
    coopLobbyState.roomCode = generateRoomCode();
    $('coopPreviewCode').textContent = coopLobbyState.roomCode;
  });

  $('btnCreateCoopRoom').addEventListener('click', () => {
    openCoopStudio(coopLobbyState.patternId, coopLobbyState.roomCode, 'host');
  });

  $('btnJoinCoopRoom').addEventListener('click', () => {
    const code = ($('coopJoinInput').value || '').replace(/\D/g, '').slice(0, 4);
    if (code.length !== 4) {
      showToast('请输入 4 位数字房间号');
      return;
    }
    openCoopStudio(coopLobbyState.patternId, code, 'guest');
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
    const rec = store.recordShare(activePosterMeta);
    renderMine();
    const shareText = `我在《豆豆工坊》亲手定型了「${activePosterMeta.title}」（用豆 ${activePosterMeta.beadCount} 颗），分享码 ${rec.shareCode}！`;
    try {
      if (host.canShare()) {
        await host.share({ title: `豆豆工坊 · ${activePosterMeta.title}`, text: shareText });
        showToast('分享成功！');
      } else {
        await host.copyText(shareText);
        showToast(`已复制分享文案与分享码 ${rec.shareCode}`);
      }
    } catch (_) {
      await host.copyText(shareText);
      showToast(`已复制分享文案与分享码 ${rec.shareCode}`);
    }
  });

  $('btnDetailPoster').addEventListener('click', () => {
    const item = store.getState().collection.find((c) => c.id === activeDetailItemId);
    if (item) {
      closeModal('modalCharmDetail');
      openPosterForItem(item);
    }
  });

  $('btnDetailSavePng').addEventListener('click', async () => {
    const item = store.getState().collection.find((c) => c.id === activeDetailItemId);
    if (!item) return;
    await host.savePng(item.thumbDataUrl, `${item.title}.png`);
    showToast('已导出透明挂件 PNG');
  });

  $('btnDetailDelete').addEventListener('click', () => {
    if (!activeDetailItemId) return;
    const now = Date.now();
    if (now > detailDeleteArmedUntil) {
      detailDeleteArmedUntil = now + 3500;
      $('btnDetailDelete').textContent = '再点一次确认移除';
      return;
    }
    store.deleteCollectionItem(activeDetailItemId);
    closeModal('modalCharmDetail');
    showToast('已从软木板移除');
    renderCollection();
    renderLobby();
    renderMine();
  });

  // 键盘快捷键（桌面端）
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
    } else if (key === 'i' && studio.mode === 'free') {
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

function openLoginModal() {
  $('btnXbQuickLogin').hidden = !host.canProfile();
  const acc = store.getState().account;
  $('loginNicknameInput').value = acc.loggedIn ? acc.nickname : '';
  openModal('modalLogin');
}

// ==================== 启动初始化 ====================
async function boot() {
  bindSafeAreaAndCapsule(() => {
    renderer?.resize();
  });

  renderer = new BeadBoardRenderer($('beadCanvas'));
  bindCanvasGestures();
  bindUIEvents();

  await store.init();
  syncSoundUI();

  // 预加载共享贴图（不阻塞首屏）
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

  // 检查是否通过双人邀请链接 ?room=XXXX&pattern=... 启动
  const query = host.getLaunchQuery();
  if (query.room && /^\d{4}$/.test(query.room)) {
    const patId = OFFICIAL_LEVEL_META.some((m) => m.id === query.pattern)
      ? query.pattern
      : OFFICIAL_LEVEL_META[0].id;
    openCoopStudio(patId, query.room, 'guest');
  }

  host.ready();
}

boot();
