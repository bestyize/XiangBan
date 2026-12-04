// 豆豆工坊 - 真实 29×29 标准大方板主状态机、自由平移判定、捏豆拖放与双指防误触
import { BEAD_PALETTE, BOARD_SIZE, PATTERNS, getPatternById } from './patterns.js';
import { BeadBoardRenderer, exportBoardRegionPng, exportFinishedPng, renderPatternThumbnail } from './renderer.js';
import { sound } from './audio.js';
import { bindSafeAreaAndCapsule, host } from './host.js';

const PIN_COLORS = ['#E8505B', '#F38B3C', '#58A36D', '#74B9EE', '#A98BE0', '#F27D98'];

const $ = (id) => document.getElementById(id);

const ui = {
  btnBack: $('btnBack'),
  brandLockup: $('brandLockup'),
  studioTitleWrap: $('studioTitleWrap'),
  studioPatternName: $('studioPatternName'),
  studioProgressText: $('studioProgressText'),
  studioMeterFill: $('studioMeterFill'),
  btnGallery: $('btnGallery'),
  galleryCountBadge: $('galleryCountBadge'),
  btnMute: $('btnMute'),
  iconSoundOn: $('iconSoundOn'),
  iconSoundOff: $('iconSoundOff'),
  btnStudioMenu: $('btnStudioMenu'),

  viewHome: $('viewHome'),
  viewStudio: $('viewStudio'),
  viewGallery: $('viewGallery'),

  heroStatsBadge: $('heroStatsBadge'),
  heroStatsText: $('heroStatsText'),
  btnQuickPlay: $('btnQuickPlay'),
  diffTabs: $('diffTabs'),
  patternGrid: $('patternGrid'),

  boardStage: $('boardStage'),
  beadCanvas: $('beadCanvas'),
  studioRefBar: $('studioRefBar'),
  btnRefCard: $('btnRefCard'),
  refMiniCanvas: $('refMiniCanvas'),
  btnToggleUnderlay: $('btnToggleUnderlay'),
  underlayBtnLabel: $('underlayBtnLabel'),
  refTipText: $('refTipText'),
  stageBanner: $('stageBanner'),
  stageBannerText: $('stageBannerText'),
  btnLocate: $('btnLocate'),
  cornerRightStack: $('cornerRightStack'),
  btnStartIron: $('btnStartIron'),
  btnStartIronLabel: $('btnStartIronLabel'),
  btnZoomReset: $('btnZoomReset'),
  zoomToggleLabel: $('zoomToggleLabel'),
  peelPrompt: $('peelPrompt'),
  btnPeelPaper: $('btnPeelPaper'),

  dockPlacing: $('dockPlacing'),
  dockIroning: $('dockIroning'),
  dockPeeling: $('dockPeeling'),
  dockFinished: $('dockFinished'),
  btnDockPeel: $('btnDockPeel'),
  toolBrush: $('toolBrush'),
  toolEraser: $('toolEraser'),
  btnToggleFocus: $('btnToggleFocus'),
  btnUndo: $('btnUndo'),
  beadBox: $('beadBox'),

  ironRingFill: $('ironRingFill'),
  ironPctText: $('ironPctText'),
  ironStageTitle: $('ironStageTitle'),
  ironStageHint: $('ironStageHint'),
  btnAutoIron: $('btnAutoIron'),
  btnCancelIron: $('btnCancelIron'),

  finishedTitle: $('finishedTitle'),
  finishedMeta: $('finishedMeta'),
  btnSavePng: $('btnSavePng'),
  btnShareWork: $('btnShareWork'),
  btnNextPattern: $('btnNextPattern'),

  galleryStatPill: $('galleryStatPill'),
  corkboardGrid: $('corkboardGrid'),
  corkboardEmpty: $('corkboardEmpty'),
  btnEmptyGoHome: $('btnEmptyGoHome'),

  studioSheetBackdrop: $('studioSheetBackdrop'),
  btnCloseSheet: $('btnCloseSheet'),
  sheetUnderlay: $('sheetUnderlay'),
  toggleUnderlayPill: $('toggleUnderlayPill'),
  sheetNumbers: $('sheetNumbers'),
  toggleNumbersPill: $('toggleNumbersPill'),
  sheetSmartLock: $('sheetSmartLock'),
  toggleSmartLockPill: $('toggleSmartLockPill'),
  sheetMute: $('sheetMute'),
  toggleSoundPill: $('toggleSoundPill'),
  sheetZoom: $('sheetZoom'),
  sheetZoomText: $('sheetZoomText'),
  sheetReset: $('sheetReset'),

  modalBackdrop: $('modalBackdrop'),
  modalClose: $('modalClose'),
  modalBody: $('modalBody'),
  dragBeadLayer: $('dragBeadLayer'),
  dragBeadVisual: $('dragBeadVisual'),
  dragBeadRing: $('dragBeadRing'),
  toast: $('toast'),
};

let saveData = {
  version: 3,
  muted: false,
  showUnderlay: false, // 默认真实 29×29 纯白干净大方板
  showNumbers: true,
  smartLock: true,
  lastPatternId: 'sunny-corgi',
  totalBeadsPlaced: 0,
  works: {},
};

const state = {
  view: 'home',
  filterDiff: 'all',
  pattern: PATTERNS[0],
  placed: [], // 始终为 29×29
  meltGrid: [], // 始终为 29×29
  activeRegion: null, // 熨烫与揭纸对应的真实包围盒 { minX, maxX, minY, maxY }
  phase: 'placing',
  selectedColor: null,
  tool: 'brush',
  focusCurrentColor: false,
  undoStack: [],
  cursorCell: null,
  elapsedSec: 0,
  autoIroning: false,
  autoIronAngle: 0,
  peelAnimating: false,
  ironProgress: 0,
  sessionStarted: false,
  dragPreview: null,
  readyChimed: false,
  ironedMatchedPattern: false,
};

const beadDrag = {
  pending: false,
  active: false,
  pointerId: null,
  pointerType: 'touch',
  colorKey: null,
  sourceEl: null,
  fromCell: null,
  startX: 0,
  startY: 0,
  lastSnapKey: null,
  target: null,
};

let renderer = null;
let saveTimer = null;
let toastTimer = null;
let bannerTimer = null;
let lastFrameTime = performance.now();

const pointers = new Map();
let pinchStartDist = 0;
let pinchStartZoom = 1;
let lastPanMid = null;
// 单指豆板交互：轻点 (<8px) 精放/取走一颗豆；拖动 (>=8px) 单指平移 29×29 大方板（绝不连续刷豆）
let boardGesture = null; // { pointerId, pointerType, startX, startY, lastX, lastY, hitCell, mode: 'pending' | 'pan' }
let currentStrokeUndo = [];
let ironLastPoint = null;
let ironHapticCooldown = 0;
let ironAudioLevel = 0;

function showToast(msg, duration = 2000) {
  ui.toast.textContent = msg;
  ui.toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    ui.toast.classList.remove('visible');
  }, duration);
}

function showStageBanner(text, autoHideMs = 3400) {
  ui.stageBannerText.textContent = text;
  ui.stageBanner.hidden = false;
  requestAnimationFrame(() => ui.stageBanner.classList.add('visible'));
  clearTimeout(bannerTimer);
  if (autoHideMs > 0) {
    bannerTimer = setTimeout(() => {
      ui.stageBanner.classList.remove('visible');
    }, autoHideMs);
  }
}

function formatDuration(seconds) {
  const s = Math.max(1, Math.round(seconds || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}分${String(rem).padStart(2, '0')}秒` : `${rem}秒`;
}

function createEmptyBoard(fillValue = null) {
  return Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(fillValue));
}

// 兼容旧存档：若旧版 placed 是紧凑尺寸，自动居中迁移到 29×29 大方板
function normalizeBoardGrid(rawGrid, pattern) {
  if (!Array.isArray(rawGrid) || !rawGrid.length) return createEmptyBoard(null);
  if (rawGrid.length === BOARD_SIZE && rawGrid[0]?.length === BOARD_SIZE) {
    return rawGrid.map((row) => row.slice());
  }
  const board = createEmptyBoard(null);
  if (rawGrid.length === pattern.height && rawGrid[0]?.length === pattern.width) {
    for (let y = 0; y < pattern.height; y += 1) {
      for (let x = 0; x < pattern.width; x += 1) {
        const v = rawGrid[y][x];
        if (v) board[y + pattern.offsetY][x + pattern.offsetX] = v;
      }
    }
  }
  return board;
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    persistCurrentWork();
    host.saveState(saveData);
  }, 220);
}

function saveImmediately() {
  clearTimeout(saveTimer);
  persistCurrentWork();
  host.saveState(saveData);
}

function persistCurrentWork() {
  if (!state.pattern || !state.placed.length) return;
  const pid = state.pattern.id;
  const prev = saveData.works[pid] || {};
  saveData.works[pid] = {
    ...prev,
    placed: state.placed.map((row) => row.slice()),
    phase: state.phase === 'peeling' ? 'ironing' : state.phase,
    elapsedSec: Math.round(state.elapsedSec),
  };
  saveData.lastPatternId = pid;
}

// 评估 29×29 大方板当前状态（支持纯白裸板任意位置自由平移完胜判定！）
function evaluateBoard(pattern, boardGrid, showUnderlay) {
  const placedCounts = {};
  let totalPlaced = 0;
  let minX = BOARD_SIZE;
  let maxX = -1;
  let minY = BOARD_SIZE;
  let maxY = -1;

  for (let y = 0; y < BOARD_SIZE; y += 1) {
    for (let x = 0; x < BOARD_SIZE; x += 1) {
      const ch = boardGrid?.[y]?.[x];
      if (!ch) continue;
      totalPlaced += 1;
      placedCounts[ch] = (placedCounts[ch] || 0) + 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  // 1. 先算居中标准对位统计（垫底图模式以此为准）
  let centerCorrect = 0;
  let centerWrong = 0;
  const centerRemaining = {};
  for (const c of pattern.colors) centerRemaining[c.key] = 0;

  for (let y = 0; y < BOARD_SIZE; y += 1) {
    for (let x = 0; x < BOARD_SIZE; x += 1) {
      const px = x - pattern.offsetX;
      const py = y - pattern.offsetY;
      const target =
        px >= 0 && py >= 0 && px < pattern.width && py < pattern.height
          ? pattern.cells[py][px]
          : null;
      const actual = boardGrid?.[y]?.[x] || null;
      if (target) {
        if (actual === target) centerCorrect += 1;
        else {
          centerRemaining[target] = (centerRemaining[target] || 0) + 1;
          if (actual) centerWrong += 1;
        }
      } else if (actual) {
        centerWrong += 1;
      }
    }
  }

  // 2. 自由平移完胜判定：在 29×29 任意位置把整个图案的形状和颜色完全拼对即通关！
  let isComplete = centerCorrect === pattern.totalBeads && centerWrong === 0;
  let matchedRegion = isComplete
    ? {
        minX: pattern.offsetX + pattern.tightBounds.minX,
        maxX: pattern.offsetX + pattern.tightBounds.maxX,
        minY: pattern.offsetY + pattern.tightBounds.minY,
        maxY: pattern.offsetY + pattern.tightBounds.maxY,
      }
    : null;

  if (!isComplete && totalPlaced === pattern.totalBeads && maxX >= minX && maxY >= minY) {
    const tb = pattern.tightBounds;
    if (maxX - minX + 1 === tb.width && maxY - minY + 1 === tb.height) {
      let allMatch = true;
      const shiftX = minX - tb.minX;
      const shiftY = minY - tb.minY;
      for (let py = tb.minY; py <= tb.maxY && allMatch; py += 1) {
        for (let px = tb.minX; px <= tb.maxX; px += 1) {
          const expected = pattern.cells[py][px];
          const actual = boardGrid[py + shiftY]?.[px + shiftX] || null;
          if (expected !== actual) {
            allMatch = false;
            break;
          }
        }
      }
      if (allMatch) {
        isComplete = true;
        matchedRegion = { minX, maxX, minY, maxY };
      }
    }
  }

  // 3. 纯白裸板时每色剩余量按“图纸各色总量 - 板上已放该色数量”显示，方便自由位置拼图计数
  const remainingByColor = {};
  if (showUnderlay) {
    Object.assign(remainingByColor, centerRemaining);
  } else {
    for (const c of pattern.colors) {
      remainingByColor[c.key] = Math.max(0, c.count - (placedCounts[c.key] || 0));
    }
  }

  const displayProgress = showUnderlay
    ? centerCorrect
    : isComplete
    ? pattern.totalBeads
    : Math.min(pattern.totalBeads, totalPlaced);

  return {
    totalPlaced,
    total: pattern.totalBeads,
    correct: isComplete ? pattern.totalBeads : displayProgress,
    centerCorrect,
    wrong: centerWrong,
    remainingByColor,
    isComplete,
    matchedRegion,
    placedBounds: totalPlaced > 0 ? { minX, maxX, minY, maxY } : null,
  };
}

function getCompletedCount() {
  return PATTERNS.filter((p) => Boolean(saveData.works[p.id]?.completedAt)).length;
}

function syncZoomToggleUI() {
  if (!renderer) return;
  const isWhole = renderer.zoom <= 1.06 && Math.hypot(renderer.panX, renderer.panY) < 18;
  ui.btnZoomReset.hidden = state.phase !== 'placing';
  ui.zoomToggleLabel.textContent = isWhole ? '聚焦图案' : '全景 29×29';
  ui.sheetZoomText.textContent = isWhole ? '聚焦图案' : '看整块 29×29';
}

// ==================== 路由与导航 ====================
function syncHistory(viewName, push = true) {
  const payload = { view: viewName, patternId: state.pattern?.id || null };
  try {
    if (push) history.pushState(payload, '');
    else history.replaceState(payload, '');
  } catch (_) {}
}

function switchView(nextView, { pushHistory = true } = {}) {
  closeSheet();
  closeModal();

  if (state.view === 'studio' && nextView !== 'studio') {
    sound.stopIroning();
    state.autoIroning = false;
    finishBeadDrag(true);
    saveImmediately();
  }

  state.view = nextView;
  ui.viewHome.classList.toggle('active', nextView === 'home');
  ui.viewStudio.classList.toggle('active', nextView === 'studio');
  ui.viewGallery.classList.toggle('active', nextView === 'gallery');

  const isHome = nextView === 'home';
  const isStudio = nextView === 'studio';
  ui.btnBack.hidden = isHome;
  ui.brandLockup.hidden = !isHome;
  ui.studioTitleWrap.hidden = !isStudio;
  ui.btnGallery.hidden = !isHome;
  ui.btnMute.hidden = isStudio;
  ui.btnStudioMenu.hidden = !isStudio;

  if (nextView === 'home') {
    renderHome();
  } else if (nextView === 'gallery') {
    renderGallery();
  } else if (nextView === 'studio') {
    requestAnimationFrame(() => {
      renderer.resize();
      if (state.phase === 'ironing' || state.phase === 'peeling' || state.phase === 'finished') {
        const reg = state.activeRegion || {
          minX: state.pattern.offsetX,
          maxX: state.pattern.offsetX + state.pattern.width - 1,
          minY: state.pattern.offsetY,
          maxY: state.pattern.offsetY + state.pattern.height - 1,
        };
        renderer.fitToRegion(reg.minX, reg.minY, reg.maxX, reg.maxY, 1.5);
      } else {
        renderer.fitToPattern(state.pattern);
      }
      syncZoomToggleUI();
      renderMiniRefCard();
    });
  }

  if (pushHistory) syncHistory(nextView, true);
}

window.addEventListener('popstate', (event) => {
  if (!ui.studioSheetBackdrop.hidden) {
    closeSheet();
    syncHistory(state.view, true);
    return;
  }
  if (!ui.modalBackdrop.hidden) {
    closeModal();
    syncHistory(state.view, true);
    return;
  }
  const target = event.state?.view || 'home';
  if (target !== state.view) {
    switchView(target, { pushHistory: false });
  }
});

// ==================== 首页渲染 ====================
function renderHome() {
  const completedCount = getCompletedCount();
  ui.galleryCountBadge.textContent = String(completedCount);
  ui.galleryCountBadge.hidden = completedCount === 0;
  ui.heroStatsBadge.textContent = `${completedCount} / ${PATTERNS.length} 已收藏`;
  ui.heroStatsText.textContent =
    saveData.totalBeadsPlaced > 0
      ? `29×29 标准大方板 · 累计摆下 ${saveData.totalBeadsPlaced} 颗豆`
      : `${PATTERNS.length} 款原创手作图纸 · 真实 29×29 标准大方板`;

  const resumePattern = getPatternById(saveData.lastPatternId);
  const resumeWork = saveData.works[resumePattern.id];
  if (resumeWork && resumeWork.phase !== 'finished' && resumeWork.placed) {
    const board = normalizeBoardGrid(resumeWork.placed, resumePattern);
    const stats = evaluateBoard(resumePattern, board, false);
    if (stats.totalPlaced > 0) {
      ui.btnQuickPlay.textContent = `继续《${resumePattern.name}》`;
    } else {
      ui.btnQuickPlay.textContent = `开始拼《${resumePattern.name}》`;
    }
  } else {
    const nextUnfinished = PATTERNS.find((p) => !saveData.works[p.id]?.completedAt) || PATTERNS[0];
    ui.btnQuickPlay.textContent = `开始拼《${nextUnfinished.name}》`;
  }

  let list = PATTERNS;
  if (state.filterDiff === 'easy') list = PATTERNS.filter((p) => p.difficulty === 'easy');
  else if (state.filterDiff === 'medium') list = PATTERNS.filter((p) => p.difficulty === 'medium');
  else if (state.filterDiff === 'large') {
    list = PATTERNS.filter((p) => p.difficulty === 'hard' || p.difficulty === 'master');
  }

  ui.diffTabs.hidden = PATTERNS.length <= 1;
  ui.patternGrid.classList.toggle('single-item', list.length === 1);
  ui.patternGrid.innerHTML = '';
  for (const pattern of list) {
    const work = saveData.works[pattern.id];
    const isDone = Boolean(work?.completedAt);
    const board = work?.placed ? normalizeBoardGrid(work.placed, pattern) : null;
    const stats = board ? evaluateBoard(pattern, board, false) : null;
    const pct = isDone
      ? 100
      : stats
      ? Math.min(99, Math.round((stats.totalPlaced / stats.total) * 100))
      : 0;

    const card = document.createElement('button');
    card.className = 'pattern-card';
    card.dataset.patternId = pattern.id;

    let stampHtml = '';
    if (isDone) stampHtml = '<span class="pattern-stamp done">已定型</span>';
    else if (pct > 0) stampHtml = `<span class="pattern-stamp progress">${pct}%</span>`;

    card.innerHTML = `
      <div class="pattern-thumb-box">
        <canvas width="180" height="180" aria-hidden="true"></canvas>
        ${stampHtml}
      </div>
      <div class="pattern-card-title">
        <strong>${pattern.name}</strong>
        <span class="pattern-size-tag">${pattern.width}×${pattern.height}</span>
      </div>
      <div class="pattern-meta">
        <span>${pattern.tag}</span>
        <span>${pattern.totalBeads} 颗</span>
      </div>
      <div class="mini-progress-track">
        <div class="mini-progress-fill ${isDone ? 'done' : ''}" style="width:${pct}%"></div>
      </div>
    `;

    card.addEventListener('click', () => {
      sound.unlock();
      sound.playColorSelect();
      openPattern(pattern.id);
    });

    ui.patternGrid.appendChild(card);

    const thumbCanvas = card.querySelector('canvas');
    requestAnimationFrame(() => {
      renderPatternThumbnail(thumbCanvas, pattern, {
        placed: null,
        melted: isDone,
        paddingRatio: 0.1,
      });
    });
  }
}

// ==================== 收藏墙渲染 ====================
function renderGallery() {
  const finishedPatterns = PATTERNS.filter((p) => Boolean(saveData.works[p.id]?.completedAt));
  ui.galleryStatPill.textContent = `${finishedPatterns.length} / ${PATTERNS.length}`;
  ui.galleryCountBadge.textContent = String(finishedPatterns.length);

  ui.corkboardGrid.innerHTML = '';
  ui.corkboardEmpty.hidden = finishedPatterns.length > 0;
  ui.corkboardGrid.hidden = finishedPatterns.length === 0;

  finishedPatterns.forEach((pattern, idx) => {
    const work = saveData.works[pattern.id];
    const item = document.createElement('button');
    item.className = 'cork-item';
    const pinColor = PIN_COLORS[idx % PIN_COLORS.length];
    item.innerHTML = `
      <span class="cork-pin" style="background:${pinColor}"></span>
      <canvas width="180" height="180" aria-hidden="true"></canvas>
      <strong>${pattern.name}</strong>
      <span>${pattern.totalBeads} 颗 · ${formatDuration(work.bestSec || work.elapsedSec)}</span>
    `;
    item.addEventListener('click', () => {
      sound.unlock();
      sound.playColorSelect();
      openCharmModal(pattern, work);
    });
    ui.corkboardGrid.appendChild(item);

    const canvas = item.querySelector('canvas');
    requestAnimationFrame(() => {
      renderPatternThumbnail(canvas, pattern, { melted: true, paddingRatio: 0.1 });
    });
  });
}

// ==================== 参考图纸卡片 ====================
function renderMiniRefCard() {
  if (!ui.refMiniCanvas || !state.pattern) return;
  renderPatternThumbnail(ui.refMiniCanvas, state.pattern, {
    melted: false,
    paddingRatio: 0.05,
    showGrid: true,
    highlightColor: state.focusCurrentColor ? state.selectedColor : null,
  });
}

function openReferenceModal() {
  const pattern = state.pattern;
  const stats = evaluateBoard(pattern, state.placed, saveData.showUnderlay);
  const colorChips = pattern.colors
    .map((c) => {
      const done = stats.remainingByColor[c.key] === 0;
      return `<span class="modal-stat-chip" style="display:inline-flex;align-items:center;gap:5px;${done ? 'opacity:.55' : ''}"><b style="color:#7C5B42">${c.index}</b><i style="width:11px;height:11px;border-radius:50%;background:${c.hex};display:inline-block;border:1px solid rgba(0,0,0,.2)"></i>${c.name} ×${c.count}${done ? ' ✓' : ''}</span>`;
    })
    .join('');

  openModal(`
    <h3>《${pattern.name}》参考图纸 (${pattern.width}×${pattern.height})</h3>
    <p class="modal-story">${pattern.story}</p>
    <div class="modal-preview-wrap" style="width:264px;height:264px;padding:6px"><canvas id="modalRefCanvas" width="264" height="264"></canvas></div>
    <div class="modal-stats">${colorChips}</div>
    <div class="modal-actions">
      <button class="primary-btn" id="modalRefClose">回到 29×29 豆板</button>
    </div>
  `);

  const canvas = $('modalRefCanvas');
  requestAnimationFrame(() => {
    renderPatternThumbnail(canvas, pattern, {
      melted: false,
      paddingRatio: 0.03,
      showGrid: true,
      showCoords: true,
      showNumbers: pattern.width <= 16,
    });
  });

  $('modalRefClose').addEventListener('click', closeModal);
}

// ==================== 拼豆工坊核心流程 ====================
function openPattern(patternId, { forceReset = false } = {}) {
  const pattern = getPatternById(patternId);
  state.pattern = pattern;
  state.undoStack = [];
  state.cursorCell = null;
  state.autoIroning = false;
  state.peelAnimating = false;
  state.focusCurrentColor = false;
  state.activeRegion = null;
  state.readyChimed = false;
  state.ironedMatchedPattern = false;
  ui.btnToggleFocus.classList.remove('active');

  const saved = !forceReset ? saveData.works[pattern.id] : null;
  if (saved?.placed && saved.phase !== 'finished') {
    state.placed = normalizeBoardGrid(saved.placed, pattern);
    state.elapsedSec = saved.elapsedSec || 0;
    state.phase = saved.phase === 'ironing' ? 'ironing' : 'placing';
  } else {
    state.placed = createEmptyBoard(null);
    state.elapsedSec = 0;
    state.phase = 'placing';
  }

  state.meltGrid = createEmptyBoard(state.phase === 'finished' ? 1 : 0);
  state.ironProgress = state.phase === 'finished' ? 1 : 0;

  const stats = evaluateBoard(pattern, state.placed, saveData.showUnderlay);
  const firstColor =
    pattern.colors.find((c) => stats.remainingByColor[c.key] > 0) || pattern.colors[0];
  state.selectedColor = firstColor?.key || null;
  setTool('brush');

  saveData.lastPatternId = pattern.id;
  if (!state.sessionStarted) {
    state.sessionStarted = true;
    host.gameStart();
  }

  switchView('studio');
  renderer.peelProgress = 0;
  renderer.iron.visible = false;

  if (state.phase === 'ironing') {
    state.activeRegion = stats.matchedRegion || {
      minX: pattern.offsetX,
      maxX: pattern.offsetX + pattern.width - 1,
      minY: pattern.offsetY,
      maxY: pattern.offsetY + pattern.height - 1,
    };
    enterIroningPhase(true);
  } else {
    updateStudioUI();
    showStageBanner('轻点空钉或从底部拖豆单颗摆放，滑动可移动豆盘', 3400);
  }
}

function setTool(toolName) {
  state.tool = toolName;
  ui.toolBrush.classList.toggle('active', toolName === 'brush');
  ui.toolEraser.classList.toggle('active', toolName === 'eraser');
}

function syncSheetToggles() {
  const on = Boolean(saveData.showUnderlay);
  ui.toggleUnderlayPill.textContent = on ? '开' : '关';
  ui.toggleUnderlayPill.classList.toggle('on', on);
  ui.btnToggleUnderlay.classList.toggle('active', on);
  ui.btnToggleUnderlay.setAttribute('aria-pressed', String(on));
  ui.underlayBtnLabel.textContent = on ? '垫底图：开' : '垫底图：关';
  ui.refTipText.textContent = on ? '已垫底图 · 居中按号轻松摆' : '29×29 白板 · 任意位置自由拼';

  ui.toggleNumbersPill.textContent = saveData.showNumbers ? '开' : '关';
  ui.toggleNumbersPill.classList.toggle('on', saveData.showNumbers);
  ui.toggleSmartLockPill.textContent = saveData.smartLock ? '开' : '关';
  ui.toggleSmartLockPill.classList.toggle('on', saveData.smartLock);
  ui.toggleSoundPill.textContent = saveData.muted ? '关' : '开';
  ui.toggleSoundPill.classList.toggle('on', !saveData.muted);
  syncZoomToggleUI();
}

function updateStudioUI() {
  const pattern = state.pattern;
  const stats = evaluateBoard(pattern, state.placed, saveData.showUnderlay);
  ui.studioPatternName.textContent = pattern.name;

  if (state.phase === 'placing') {
    const pct = Math.min(100, Math.round((stats.correct / stats.total) * 100));
    ui.studioProgressText.textContent = `${stats.correct} / ${stats.total}`;
    ui.studioMeterFill.style.width = `${pct}%`;
    ui.studioMeterFill.classList.remove('done');
  } else if (state.phase === 'ironing') {
    const pct = Math.round(state.ironProgress * 100);
    ui.studioProgressText.textContent = `熨烫 ${pct}%`;
    ui.studioMeterFill.style.width = `${pct}%`;
    ui.studioMeterFill.classList.remove('done');
  } else if (state.phase === 'peeling') {
    ui.studioProgressText.textContent = '准备揭纸';
    ui.studioMeterFill.style.width = '100%';
    ui.studioMeterFill.classList.add('done');
  } else {
    ui.studioProgressText.textContent = '已定型 ✓';
    ui.studioMeterFill.style.width = '100%';
    ui.studioMeterFill.classList.add('done');
  }

  ui.dockPlacing.hidden = state.phase !== 'placing';
  ui.dockIroning.hidden = state.phase !== 'ironing';
  ui.dockPeeling.hidden = state.phase !== 'peeling';
  ui.dockFinished.hidden = state.phase !== 'finished';
  ui.cornerRightStack.hidden = state.phase !== 'placing';
  ui.btnLocate.hidden = state.phase !== 'placing' || !saveData.showUnderlay;
  ui.studioRefBar.hidden = state.phase !== 'placing';
  ui.peelPrompt.hidden = state.phase !== 'peeling';

  // 更新右下角「熨烫」按钮状态：空板轻灰 / 已摆豆随时可熨 / 拼满图案发光脉动
  if (state.phase === 'placing') {
    const hasBeads = stats.totalPlaced > 0;
    ui.btnStartIron.classList.toggle('empty', !hasBeads);
    ui.btnStartIron.classList.toggle('ready', stats.isComplete);
    ui.btnStartIronLabel.textContent = stats.isComplete ? '去熨烫 ✨' : '熨烫';
  }

  ui.btnUndo.disabled = state.undoStack.length === 0;
  ui.btnUndo.style.opacity = state.undoStack.length === 0 ? '0.42' : '1';
  ui.btnShareWork.hidden = !host.canShare();

  syncSheetToggles();

  if (state.phase === 'placing') {
    renderBeadBox(stats);
    renderMiniRefCard();
  } else if (state.phase === 'ironing') {
    updateIronProgressUI();
  }
}

function renderBeadBox(stats) {
  const pattern = state.pattern;
  ui.beadBox.innerHTML = '';
  for (const color of pattern.colors) {
    const left = stats.remainingByColor[color.key] || 0;
    const isSelected = state.selectedColor === color.key && state.tool !== 'eraser';
    const isDone = left === 0;

    const btn = document.createElement('button');
    btn.className = `bead-slot${isSelected ? ' selected' : ''}${isDone ? ' completed' : ''}`;
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', String(isSelected));
    btn.innerHTML = `
      <span class="bead-slot-num">${color.index}</span>
      ${isDone ? '<span class="bead-slot-done">✓</span>' : ''}
      <span class="bead-swatch" style="background:${color.hex}"></span>
      <span class="bead-slot-name">${color.name}</span>
      <span class="bead-slot-count">${isDone ? '已满' : `余 ${left}`}</span>
    `;

    btn.addEventListener('pointerdown', (e) => {
      if (state.phase !== 'placing') return;
      if (e.button && e.button !== 0) return;
      // 垫底图模式下该色已满不允许再拖；裸板下允许继续自由补豆
      if (saveData.showUnderlay && isDone) return;
      sound.unlock();
      beadDrag.pending = true;
      beadDrag.active = false;
      beadDrag.pointerId = e.pointerId;
      beadDrag.pointerType = e.pointerType || 'touch';
      beadDrag.colorKey = color.key;
      beadDrag.sourceEl = btn;
      beadDrag.fromCell = null;
      beadDrag.startX = e.clientX;
      beadDrag.startY = e.clientY;
      beadDrag.lastSnapKey = null;
      beadDrag.target = null;
    });

    btn.addEventListener('click', () => {
      if (beadDrag.active) return;
      sound.unlock();
      sound.playColorSelect();
      host.haptic('light');
      state.selectedColor = color.key;
      if (state.tool !== 'brush') setTool('brush');
      updateStudioUI();
    });

    ui.beadBox.appendChild(btn);
  }
}

function getUnderlayTargetAt(pattern, x, y) {
  const px = x - pattern.offsetX;
  const py = y - pattern.offsetY;
  if (px < 0 || py < 0 || px >= pattern.width || py >= pattern.height) return null;
  return pattern.cells[py][px];
}

function applyCellAction(x, y) {
  if (state.phase !== 'placing') return false;
  const pattern = state.pattern;
  if (x < 0 || y < 0 || x >= BOARD_SIZE || y >= BOARD_SIZE) return false;

  const target = getUnderlayTargetAt(pattern, x, y);
  const current = state.placed[y][x];

  if (state.tool === 'eraser') {
    if (!current) return false;
    currentStrokeUndo.push({ x, y, prev: current });
    state.placed[y][x] = null;
    sound.playBeadRemove();
    host.haptic('light');
    scheduleSave();
    updateStudioUI();
    return true;
  }

  if (!state.selectedColor || current === state.selectedColor) return false;

  if (saveData.showUnderlay) {
    if (saveData.smartLock) {
      if (target !== state.selectedColor) return false;
    } else if (!target || current === target) {
      return false;
    }
  } else if (current) {
    // 裸板划涂不覆盖已有豆子（点按单颗豆可直接拎走或用取豆器）
    return false;
  }

  const isCorrectAtCenter = target === state.selectedColor;
  currentStrokeUndo.push({ x, y, prev: current });
  state.placed[y][x] = state.selectedColor;

  const info = BEAD_PALETTE[state.selectedColor];
  renderer.triggerBeadPop(x, y, info.hex, saveData.showUnderlay ? !isCorrectAtCenter : false);
  sound.playBeadPlace(saveData.showUnderlay ? isCorrectAtCenter : true);
  host.haptic(isCorrectAtCenter || !saveData.showUnderlay ? 'light' : 'medium');

  if (!saveData.showUnderlay || isCorrectAtCenter) saveData.totalBeadsPlaced += 1;

  const stats = evaluateBoard(pattern, state.placed, saveData.showUnderlay);
  host.gameProgress(stats.correct * 10);

  if (saveData.showUnderlay && isCorrectAtCenter && stats.remainingByColor[state.selectedColor] === 0) {
    const nextColor = pattern.colors.find((c) => stats.remainingByColor[c.key] > 0);
    if (nextColor) {
      sound.playColorFinished();
      state.selectedColor = nextColor.key;
      showToast(`${info.name}摆满啦，自动切换「${nextColor.name}」`, 1700);
    }
  }

  scheduleSave();

  // 不强行打断跳走！拼满整幅图纸时叮咚提醒并点亮右下角「去熨烫 ✨」按钮，由用户亲手点击熨烫
  if (stats.isComplete) {
    if (!state.readyChimed) {
      state.readyChimed = true;
      sound.playColorFinished();
      host.haptic('medium');
      showToast('全部豆子摆满啦！点击右下角「去熨烫」盖纸定型吧', 2800);
    }
  } else {
    state.readyChimed = false;
    if (!saveData.showUnderlay && stats.totalPlaced >= stats.total) {
      showToast('豆数够啦，可点右下角直接「熨烫」，或点「垫底图」核对', 2800);
    }
  }
  updateStudioUI();
  return true;
}

function commitUndoStroke() {
  if (currentStrokeUndo.length > 0) {
    state.undoStack.push(currentStrokeUndo);
    if (state.undoStack.length > 50) state.undoStack.shift();
    currentStrokeUndo = [];
  }
}

function undoLastStroke() {
  if (state.phase !== 'placing' || state.undoStack.length === 0) return;
  const batch = state.undoStack.pop();
  for (let i = batch.length - 1; i >= 0; i -= 1) {
    const { x, y, prev } = batch[i];
    state.placed[y][x] = prev;
  }
  sound.playBeadRemove();
  host.haptic('light');
  scheduleSave();
  updateStudioUI();
}

// 手动点击右下角「熨烫」按钮：把当前豆板上实际摆出的作品铺纸加热定型
function handleManualStartIron() {
  if (state.phase !== 'placing') return;
  sound.unlock();
  const stats = evaluateBoard(state.pattern, state.placed, saveData.showUnderlay);
  if (stats.totalPlaced === 0 || !stats.placedBounds) {
    showToast('豆板还是空的，先摆上几颗豆子再来熨烫吧', 2000);
    host.haptic('light');
    return;
  }

  state.ironedMatchedPattern = stats.isComplete;
  state.activeRegion = stats.matchedRegion || stats.placedBounds;
  enterIroningPhase(false);
}

// 熨烫中想撤走助烫纸回去补豆/改豆
function cancelIroningToEdit() {
  if (state.phase !== 'ironing') return;
  sound.unlock();
  sound.stopIroning();
  sound.playPaperRustle(true);
  state.autoIroning = false;
  state.phase = 'placing';
  state.meltGrid = createEmptyBoard(0);
  state.ironProgress = 0;
  renderer.iron.visible = false;
  renderer.iron.pressing = false;
  ui.btnAutoIron.textContent = '匀速代熨';
  saveImmediately();
  updateStudioUI();
  showToast('已揭走助烫纸，可以继续调整豆子', 1800);
}

// ==================== 熨烫定型 & 揭纸仪式 ====================
function enterIroningPhase(restoring = false) {
  finishBeadDrag(true);
  state.phase = 'ironing';
  state.autoIroning = false;
  state.meltGrid = createEmptyBoard(0);
  state.ironProgress = 0;

  const reg = state.activeRegion || {
    minX: state.pattern.offsetX,
    maxX: state.pattern.offsetX + state.pattern.width - 1,
    minY: state.pattern.offsetY,
    maxY: state.pattern.offsetY + state.pattern.height - 1,
  };
  state.activeRegion = reg;
  renderer.fitToRegion(reg.minX, reg.minY, reg.maxX, reg.maxY, 1.6);

  renderer.peelProgress = 0;
  renderer.iron.visible = true;
  renderer.iron.x = renderer.cssWidth * 0.7;
  renderer.iron.y = renderer.cssHeight * 0.36;
  renderer.iron.targetX = renderer.iron.x;
  renderer.iron.targetY = renderer.iron.y;
  renderer.iron.pressing = false;

  if (!restoring) {
    sound.playPaperRustle(false);
    host.haptic('medium');
    showToast(
      state.ironedMatchedPattern
        ? '图案完整无误！已铺好助烫纸，拖动小熨斗定型'
        : '已铺好助烫纸，拖动小熨斗均匀加热吧'
    );
  }
  showStageBanner('拖动迷你小熨斗在助烫纸上来回画圈加热', 4200);
  saveImmediately();
  updateStudioUI();
}

function applyIronHeatAt(localX, localY, dt, speedFactor = 1) {
  if (state.phase !== 'ironing') return;
  const { cellSize, ox, oy } = renderer.computeGeometry();
  const heatRadius = Math.max(cellSize * 2.35, 50);

  let heatedSum = 0;
  let totalTarget = 0;
  let touchedAny = false;

  for (let y = 0; y < BOARD_SIZE; y += 1) {
    for (let x = 0; x < BOARD_SIZE; x += 1) {
      if (!state.placed[y][x]) continue;
      totalTarget += 1;
      const cx = ox + (x + 0.5) * cellSize;
      const cy = oy + (y + 0.5) * cellSize;
      const dist = Math.hypot(cx - localX, cy - localY);
      if (dist < heatRadius) {
        const falloff = 1 - dist / heatRadius;
        const delta = falloff * dt * (1.28 + speedFactor * 1.15);
        state.meltGrid[y][x] = Math.min(1, state.meltGrid[y][x] + delta);
        touchedAny = true;
      }
      heatedSum += state.meltGrid[y][x];
    }
  }

  state.ironProgress = totalTarget > 0 ? heatedSum / totalTarget : 1;

  if (touchedAny) {
    if (Math.random() < 0.35) renderer.spawnSteam(localX, localY, 1);
    ironHapticCooldown -= dt;
    if (ironHapticCooldown <= 0) {
      host.haptic('light');
      ironHapticCooldown = 0.24;
    }
  }

  updateIronProgressUI();

  if (state.ironProgress >= 0.96) {
    for (let y = 0; y < BOARD_SIZE; y += 1) {
      for (let x = 0; x < BOARD_SIZE; x += 1) {
        if (state.placed[y][x]) state.meltGrid[y][x] = 1;
      }
    }
    state.ironProgress = 1;
    enterPeelingPhase();
  }
}

function updateIronProgressUI() {
  const pct = Math.min(100, Math.round(state.ironProgress * 100));
  const circumference = 163.36;
  ui.ironRingFill.style.strokeDashoffset = String(circumference * (1 - pct / 100));
  ui.ironPctText.textContent = `${pct}%`;
  ui.studioProgressText.textContent = `熨烫 ${pct}%`;
  ui.studioMeterFill.style.width = `${pct}%`;

  if (pct < 35) {
    ui.ironStageTitle.textContent = '已铺好助烫纸，开始熨烫！';
    ui.ironStageHint.textContent = '按住迷你小熨斗在豆板上画圈加热';
  } else if (pct < 80) {
    ui.ironStageTitle.textContent = '塑料豆正在均匀热熔…';
    ui.ironStageHint.textContent = '边角的豆子也顺手照顾一下哦';
  } else {
    ui.ironStageTitle.textContent = '就快完全定型啦！';
    ui.ironStageHint.textContent = '再轻轻扫过最后一点角落';
  }
}

function enterPeelingPhase() {
  state.phase = 'peeling';
  state.autoIroning = false;
  sound.stopIroning();
  renderer.iron.visible = false;
  renderer.iron.pressing = false;
  host.haptic('heavy');
  showStageBanner('热熔完成！在纸上轻划或点按钮揭开助烫纸', 4000);
  updateStudioUI();
}

function triggerPeelAnimation() {
  if (state.phase !== 'peeling' || state.peelAnimating) return;
  state.peelAnimating = true;
  ui.peelPrompt.hidden = true;
  sound.playPaperRustle(true);
  host.haptic('medium');
}

function completeWork() {
  state.phase = 'finished';
  state.peelAnimating = false;
  renderer.peelProgress = 1;
  renderer.spawnCelebrationBurst();
  sound.playCompleteFanfare();
  host.haptic('heavy');

  const pattern = state.pattern;
  const stats = evaluateBoard(pattern, state.placed, saveData.showUnderlay);
  const matched = state.ironedMatchedPattern || stats.isComplete;
  const prev = saveData.works[pattern.id] || {};
  const elapsed = Math.max(5, Math.round(state.elapsedSec));
  const bestSec = prev.bestSec ? Math.min(prev.bestSec, elapsed) : elapsed;

  if (matched) {
    saveData.works[pattern.id] = {
      placed: state.placed.map((row) => row.slice()),
      phase: 'finished',
      elapsedSec: elapsed,
      bestSec,
      completedAt: prev.completedAt || Date.now(),
    };
    host.saveState(saveData);
    const completedCount = getCompletedCount();
    host.gameResult(pattern.totalBeads * 10 + completedCount * 100);

    ui.galleryCountBadge.textContent = String(completedCount);
    ui.galleryCountBadge.hidden = false;
    ui.finishedTitle.textContent = `《${pattern.name}》定型完成！`;
    ui.finishedMeta.textContent = `${pattern.totalBeads} 颗豆 · 用时 ${formatDuration(elapsed)} · 已钉入软木板`;
    showStageBanner('热熔挂件已冷却定型，收入软木板收藏墙', 3500);
  } else {
    host.saveState(saveData);
    ui.finishedTitle.textContent = '手作拼豆熨烫定型完成！';
    ui.finishedMeta.textContent = `共熨烫 ${stats.totalPlaced} 颗豆 · 可保存透明 PNG 或继续拼完整图纸`;
    showStageBanner('你的自定义拼豆已热熔定型，可保存高清 PNG！', 3500);
  }
  updateStudioUI();
}

// ==================== 底部抽屉与弹窗 ====================
function openSheet() {
  syncSheetToggles();
  ui.studioSheetBackdrop.hidden = false;
}

function closeSheet() {
  ui.studioSheetBackdrop.hidden = true;
}

function openModal(html) {
  ui.modalBody.innerHTML = html;
  ui.modalBackdrop.hidden = false;
}

function closeModal() {
  ui.modalBackdrop.hidden = true;
  ui.modalBody.innerHTML = '';
}

function openCharmModal(pattern, work) {
  const colorChips = pattern.colors
    .map(
      (c) =>
        `<span class="modal-stat-chip" style="display:inline-flex;align-items:center;gap:5px"><i style="width:10px;height:10px;border-radius:50%;background:${c.hex};display:inline-block;border:1px solid rgba(0,0,0,.18)"></i>${c.name} ×${c.count}</span>`
    )
    .join('');

  openModal(`
    <div class="modal-preview-wrap"><canvas id="modalPreviewCanvas" width="220" height="220"></canvas></div>
    <h3>${pattern.name}</h3>
    <p class="modal-story">${pattern.story}</p>
    <div class="modal-stats">
      <span class="modal-stat-chip">${pattern.width}×${pattern.height} 图纸</span>
      <span class="modal-stat-chip">共 ${pattern.totalBeads} 颗</span>
      <span class="modal-stat-chip">最快 ${formatDuration(work.bestSec || work.elapsedSec)}</span>
    </div>
    <div class="modal-stats">${colorChips}</div>
    <div class="modal-actions">
      <button class="secondary-btn" id="modalSavePngBtn">保存透明 PNG</button>
      <button class="primary-btn" id="modalReplayBtn">再拼一次</button>
    </div>
  `);

  const previewCanvas = $('modalPreviewCanvas');
  requestAnimationFrame(() => {
    renderPatternThumbnail(previewCanvas, pattern, { melted: true, paddingRatio: 0.08 });
  });

  $('modalSavePngBtn').addEventListener('click', () => handleSavePng(pattern));
  $('modalReplayBtn').addEventListener('click', () => {
    closeModal();
    openPattern(pattern.id, { forceReset: true });
  });
}

function openResetConfirmModal() {
  openModal(`
    <h3>清空当前 29×29 豆板？</h3>
    <p class="modal-story">会取走豆板上已经摆好的所有豆子，从零开始重新拼《${state.pattern.name}》。（收藏墙里的记录会保留）</p>
    <div class="modal-actions">
      <button class="secondary-btn" id="modalCancelReset">先留着</button>
      <button class="primary-btn" id="modalConfirmReset">清空重拼</button>
    </div>
  `);

  $('modalCancelReset').addEventListener('click', closeModal);
  $('modalConfirmReset').addEventListener('click', () => {
    closeModal();
    openPattern(state.pattern.id, { forceReset: true });
    showToast('豆板已清空，重新开始摆豆吧');
  });
}

async function handleSavePng(pattern, useActualBoard = false) {
  try {
    const dataUrl =
      useActualBoard && state.activeRegion
        ? exportBoardRegionPng(state.placed, state.activeRegion, 640)
        : exportFinishedPng(pattern, 640);
    await host.savePng(dataUrl, `bead-${pattern.id}.png`);
    showToast('高清透明成品 PNG 已保存！');
  } catch (err) {
    showToast(err?.code === 'denied' ? '未获得保存文件权限' : '当前环境暂不支持保存图片');
  }
}

async function handleShareWork() {
  try {
    await host.share({
      title: `我在豆豆工坊熨好了《${state.pattern.name}》！`,
      text: `在 29×29 大豆板上亲手摆了 ${state.pattern.totalBeads} 颗拼豆，已收入我的软木板收藏墙~`,
      query: { pattern: state.pattern.id },
    });
  } catch (err) {
    if (err?.name !== 'AbortError') showToast('已取消或当前环境暂不支持直接分享');
  }
}

// ==================== 跨区域捏豆拖放引擎 ====================
function getDragVisualCoords(clientX, clientY, pointerType) {
  const liftY = pointerType === 'touch' ? 54 : 16;
  return { x: clientX, y: clientY - liftY };
}

function startBeadDrag(colorKey, pointerId, pointerType, clientX, clientY, sourceEl = null, fromCell = null) {
  const info = BEAD_PALETTE[colorKey];
  if (!info) return;

  beadDrag.pending = false;
  beadDrag.active = true;
  beadDrag.pointerId = pointerId;
  beadDrag.pointerType = pointerType;
  beadDrag.colorKey = colorKey;
  beadDrag.sourceEl = sourceEl;
  beadDrag.fromCell = fromCell;
  beadDrag.lastSnapKey = null;
  beadDrag.target = null;

  state.selectedColor = colorKey;
  if (state.tool !== 'brush') setTool('brush');
  if (sourceEl) sourceEl.classList.add('dragging-source');

  ui.dragBeadRing.style.background = info.hex;
  ui.dragBeadLayer.hidden = false;
  sound.playColorSelect();
  host.haptic('light');
  updateStudioUI();
  updateBeadDragPosition(clientX, clientY);
}

function updateBeadDragPosition(clientX, clientY) {
  if (!beadDrag.active) return;
  const { x: visX, y: visY } = getDragVisualCoords(clientX, clientY, beadDrag.pointerType);
  const snap = renderer.findDragTarget(
    visX,
    visY,
    state.pattern,
    beadDrag.colorKey,
    state.placed,
    saveData.smartLock,
    saveData.showUnderlay
  );
  beadDrag.target = snap;

  if (snap) {
    state.dragPreview = {
      x: snap.x,
      y: snap.y,
      colorKey: beadDrag.colorKey,
      valid: snap.valid,
    };
    const drawX = visX + (snap.screenX - visX) * 0.35;
    const drawY = visY + (snap.screenY - visY) * 0.35;
    ui.dragBeadVisual.style.transform = `translate3d(${drawX}px, ${drawY}px, 0)`;
    ui.dragBeadVisual.classList.add('snapped');
    const snapKey = `${snap.x},${snap.y}`;
    if (snapKey !== beadDrag.lastSnapKey) {
      beadDrag.lastSnapKey = snapKey;
      host.haptic('light');
    }
  } else {
    state.dragPreview = null;
    beadDrag.lastSnapKey = null;
    ui.dragBeadVisual.style.transform = `translate3d(${visX}px, ${visY}px, 0)`;
    ui.dragBeadVisual.classList.remove('snapped');
  }
}

function finishBeadDrag(cancelled = false) {
  if (beadDrag.sourceEl) beadDrag.sourceEl.classList.remove('dragging-source');

  const wasActive = beadDrag.active;
  const target = beadDrag.target;
  const colorKey = beadDrag.colorKey;
  const fromCell = beadDrag.fromCell;

  beadDrag.pending = false;
  beadDrag.active = false;
  beadDrag.pointerId = null;
  beadDrag.sourceEl = null;
  beadDrag.fromCell = null;
  beadDrag.target = null;
  beadDrag.lastSnapKey = null;
  state.dragPreview = null;
  ui.dragBeadLayer.hidden = true;
  ui.dragBeadVisual.classList.remove('snapped');

  if (!wasActive) return;

  if (!cancelled && target && state.phase === 'placing') {
    state.selectedColor = colorKey;
    if (!fromCell) currentStrokeUndo = [];
    const placed = applyCellAction(target.x, target.y);
    commitUndoStroke();
    if (!placed && fromCell) {
      sound.playBeadRemove();
      scheduleSave();
      updateStudioUI();
    }
  } else if (fromCell) {
    sound.playBeadRemove();
    commitUndoStroke();
    scheduleSave();
    updateStudioUI();
  }
}

function bindGlobalDragListeners() {
  window.addEventListener(
    'pointermove',
    (e) => {
      if (beadDrag.pointerId !== e.pointerId) return;

      if (beadDrag.pending && !beadDrag.active) {
        const dx = e.clientX - beadDrag.startX;
        const dy = e.clientY - beadDrag.startY;
        const isDesktopSideDock = window.innerWidth >= 860 && window.innerHeight >= 500;
        const pullOut = isDesktopSideDock
          ? Math.hypot(dx, dy) > 12 && (dx < -8 || Math.abs(dy) > 14)
          : dy < -14 && Math.abs(dy) > Math.abs(dx) * 0.85;

        if (pullOut) {
          e.preventDefault();
          startBeadDrag(
            beadDrag.colorKey,
            e.pointerId,
            beadDrag.pointerType,
            e.clientX,
            e.clientY,
            beadDrag.sourceEl
          );
        } else if (!isDesktopSideDock && Math.abs(dx) > 18 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          beadDrag.pending = false;
          beadDrag.pointerId = null;
        }
        return;
      }

      if (beadDrag.active) {
        e.preventDefault();
        updateBeadDragPosition(e.clientX, e.clientY);
      }
    },
    { passive: false }
  );

  const onEnd = (e) => {
    if (beadDrag.pointerId !== e.pointerId) return;
    finishBeadDrag(e.type === 'pointercancel');
  };
  window.addEventListener('pointerup', onEnd);
  window.addEventListener('pointercancel', onEnd);
}

// ==================== 画布手势（单颗轻点放豆 / 拖豆换位 / 单指移板 / 双指 5× 缩放） ====================
function bindCanvasInteractions() {
  const canvas = ui.beadCanvas;

  canvas.addEventListener('pointerdown', (e) => {
    sound.unlock();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 2) {
      // 进入双指缩放：立即取消单指点击或平移手势，100% 零误放豆子
      boardGesture = null;
      if (beadDrag.active) finishBeadDrag(true);
      const [p1, p2] = [...pointers.values()];
      pinchStartDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      pinchStartZoom = renderer.zoom;
      lastPanMid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      return;
    }

    if (state.phase === 'peeling') {
      triggerPeelAnimation();
      return;
    }

    if (state.phase === 'ironing') {
      state.autoIroning = false;
      ui.btnAutoIron.textContent = '匀速代熨';
      const pt = renderer.screenToLocal(e.clientX, e.clientY);
      renderer.iron.visible = true;
      renderer.iron.pressing = true;
      renderer.iron.targetX = pt.x;
      renderer.iron.targetY = pt.y;
      ironLastPoint = pt;
      applyIronHeatAt(pt.x, pt.y, 0.04, 0.5);
      return;
    }

    if (state.phase !== 'placing') return;

    // 右键/中键直接平移
    if (e.button === 1 || e.button === 2) {
      boardGesture = {
        pointerId: e.pointerId,
        pointerType: e.pointerType || 'mouse',
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        hitCell: null,
        mode: 'pan',
      };
      return;
    }

    const hitCell = renderer.screenToCell(e.clientX, e.clientY);
    boardGesture = {
      pointerId: e.pointerId,
      pointerType: e.pointerType || 'touch',
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      hitCell,
      mode: 'pending',
    };
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 2) {
      const [p1, p2] = [...pointers.values()];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      if (pinchStartDist > 10) {
        const localMid = renderer.screenToLocal(mid.x, mid.y);
        renderer.setZoom(pinchStartZoom * (dist / pinchStartDist), localMid.x, localMid.y);
      }
      if (lastPanMid) renderer.panBy(mid.x - lastPanMid.x, mid.y - lastPanMid.y);
      lastPanMid = mid;
      syncZoomToggleUI();
      return;
    }

    if (state.phase === 'ironing' && renderer.iron.pressing) {
      const pt = renderer.screenToLocal(e.clientX, e.clientY);
      renderer.iron.targetX = pt.x;
      renderer.iron.targetY = pt.y;
      const moveDist = ironLastPoint ? Math.hypot(pt.x - ironLastPoint.x, pt.y - ironLastPoint.y) : 0;
      const speedFactor = Math.min(2.2, moveDist / 16);
      ironAudioLevel = Math.min(1, 0.35 + speedFactor * 0.45);
      applyIronHeatAt(pt.x, pt.y, 0.032, speedFactor);
      ironLastPoint = pt;
      return;
    }

    if (state.phase === 'peeling') {
      if (Math.hypot(e.clientX - prev.x, e.clientY - prev.y) > 10) triggerPeelAnimation();
      return;
    }

    if (state.phase !== 'placing') return;

    if (!boardGesture || boardGesture.pointerId !== e.pointerId) return;

    const moved = Math.hypot(e.clientX - boardGesture.startX, e.clientY - boardGesture.startY);

    if (boardGesture.mode === 'pending' && moved >= 9) {
      // 如果起手按在了一颗可拎起的已有豆子上，滑动时用镊子拎起这颗豆子移动/扔掉
      const hc = boardGesture.hitCell;
      if (hc && state.tool === 'brush') {
        const placedKey = state.placed[hc.y][hc.x];
        const targetKey = getUnderlayTargetAt(state.pattern, hc.x, hc.y);
        const canLift = placedKey && (!saveData.showUnderlay || placedKey !== targetKey);
        if (canLift) {
          currentStrokeUndo = [{ x: hc.x, y: hc.y, prev: placedKey }];
          state.placed[hc.y][hc.x] = null;
          boardGesture = null;
          startBeadDrag(placedKey, e.pointerId, e.pointerType || 'touch', e.clientX, e.clientY, null, {
            x: hc.x,
            y: hc.y,
          });
          return;
        }
      }

      // 否则进入单指丝滑平移 29×29 豆盘（绝不连续刷豆！）
      boardGesture.mode = 'pan';
      boardGesture.lastX = e.clientX;
      boardGesture.lastY = e.clientY;
      return;
    }

    if (boardGesture.mode === 'pan') {
      renderer.panBy(e.clientX - boardGesture.lastX, e.clientY - boardGesture.lastY);
      boardGesture.lastX = e.clientX;
      boardGesture.lastY = e.clientY;
      syncZoomToggleUI();
    }
  });

  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchStartDist = 0;

    if (boardGesture && boardGesture.pointerId === e.pointerId) {
      const g = boardGesture;
      boardGesture = null;
      // 只有明确轻点（未拖动移板、未取消、未触发双指）才精准放/取这一颗豆！
      if (e.type === 'pointerup' && g.mode === 'pending' && g.hitCell && state.phase === 'placing') {
        currentStrokeUndo = [];
        applyCellAction(g.hitCell.x, g.hitCell.y);
        commitUndoStroke();
        updateStudioUI();
      }
    }

    if (pointers.size === 0) {
      lastPanMid = null;
      ironLastPoint = null;
      if (renderer.iron.pressing) {
        renderer.iron.pressing = false;
        ironAudioLevel = 0;
        sound.stopIroning();
      }
    }
  };

  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener(
    'wheel',
    (e) => {
      if (state.phase !== 'placing') return;
      e.preventDefault();
      const local = renderer.screenToLocal(e.clientX, e.clientY);
      renderer.setZoom(renderer.zoom * (e.deltaY < 0 ? 1.14 : 0.88), local.x, local.y);
      syncZoomToggleUI();
    },
    { passive: false }
  );
}

// ==================== 键盘操作支持 ====================
function bindKeyboardControls() {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!ui.studioSheetBackdrop.hidden) closeSheet();
      else if (!ui.modalBackdrop.hidden) closeModal();
      return;
    }
    if (e.key === 'm' || e.key === 'M') return toggleMute();
    if (state.view !== 'studio') return;

    if (state.phase === 'peeling' && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      triggerPeelAnimation();
      return;
    }
    if (state.phase !== 'placing') return;

    if (e.key >= '1' && e.key <= '9') {
      const idx = Number(e.key) - 1;
      if (state.pattern.colors[idx]) {
        sound.unlock();
        sound.playColorSelect();
        state.selectedColor = state.pattern.colors[idx].key;
        setTool('brush');
        updateStudioUI();
      }
      return;
    }
    if (e.key === 'z' || e.key === 'Z') return undoLastStroke();
    if (e.key === 'h' || e.key === 'H') return locateNextBead();

    const moves = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = moves[e.key];
      state.cursorCell = state.cursorCell
        ? {
            x: (state.cursorCell.x + dx + BOARD_SIZE) % BOARD_SIZE,
            y: (state.cursorCell.y + dy + BOARD_SIZE) % BOARD_SIZE,
          }
        : { x: Math.floor(BOARD_SIZE / 2), y: Math.floor(BOARD_SIZE / 2) };
      return;
    }
    if ((e.key === ' ' || e.key === 'Enter') && state.cursorCell) {
      e.preventDefault();
      sound.unlock();
      currentStrokeUndo = [];
      applyCellAction(state.cursorCell.x, state.cursorCell.y);
      commitUndoStroke();
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && state.cursorCell) {
      e.preventDefault();
      const prevTool = state.tool;
      state.tool = 'eraser';
      currentStrokeUndo = [];
      applyCellAction(state.cursorCell.x, state.cursorCell.y);
      commitUndoStroke();
      state.tool = prevTool;
    }
  });
}

function locateNextBead() {
  if (state.phase !== 'placing' || !state.selectedColor || !saveData.showUnderlay) return;
  const pattern = state.pattern;
  for (let py = 0; py < pattern.height; py += 1) {
    for (let px = 0; px < pattern.width; px += 1) {
      const bx = px + pattern.offsetX;
      const by = py + pattern.offsetY;
      if (pattern.cells[py][px] === state.selectedColor && state.placed[by][bx] !== state.selectedColor) {
        renderer.focusOnCell(bx, by);
        state.cursorCell = { x: bx, y: by };
        syncZoomToggleUI();
        sound.playColorSelect();
        host.haptic('light');
        return;
      }
    }
  }
  showToast('当前颜色已经全部摆满啦');
}

function toggleWholeOrFocusView() {
  const isWhole = renderer.zoom <= 1.06 && Math.hypot(renderer.panX, renderer.panY) < 18;
  if (isWhole) {
    renderer.fitToPattern(state.pattern);
  } else {
    renderer.fitWholeBoard();
  }
  syncZoomToggleUI();
  sound.playColorSelect();
  host.haptic('light');
}

function toggleMute() {
  saveData.muted = !saveData.muted;
  sound.setMuted(saveData.muted);
  ui.iconSoundOn.hidden = saveData.muted;
  ui.iconSoundOff.hidden = !saveData.muted;
  syncSheetToggles();
  host.saveState(saveData);
  showToast(saveData.muted ? '已静音' : '已开启手作音效', 1400);
}

function toggleUnderlay() {
  sound.unlock();
  saveData.showUnderlay = !saveData.showUnderlay;
  sound.playPaperRustle(saveData.showUnderlay);
  host.haptic('light');
  host.saveState(saveData);
  updateStudioUI();
  showToast(
    saveData.showUnderlay ? '已把参考底图塞进 29×29 透明豆板下方' : '已抽出底图，恢复纯白 29×29 豆盘',
    1800
  );
}

// ==================== UI 事件绑定 ====================
function bindUIEvents() {
  ui.btnBack.addEventListener('click', () => {
    sound.unlock();
    sound.playColorSelect();
    switchView('home');
  });

  ui.btnGallery.addEventListener('click', () => {
    sound.unlock();
    sound.playColorSelect();
    switchView('gallery');
  });

  ui.btnEmptyGoHome.addEventListener('click', () => {
    sound.unlock();
    switchView('home');
  });

  ui.btnMute.addEventListener('click', toggleMute);

  ui.btnQuickPlay.addEventListener('click', () => {
    sound.unlock();
    sound.playColorSelect();
    const resumePattern = getPatternById(saveData.lastPatternId);
    const work = saveData.works[resumePattern.id];
    if (work && work.phase !== 'finished' && work.placed) {
      openPattern(resumePattern.id);
    } else {
      const next = PATTERNS.find((p) => !saveData.works[p.id]?.completedAt) || PATTERNS[0];
      openPattern(next.id);
    }
  });

  document.querySelectorAll('.diff-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.unlock();
      sound.playColorSelect();
      document.querySelectorAll('.diff-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.filterDiff = btn.dataset.diff;
      renderHome();
    });
  });

  ui.btnRefCard.addEventListener('click', () => {
    sound.unlock();
    sound.playColorSelect();
    openReferenceModal();
  });

  ui.btnToggleUnderlay.addEventListener('click', toggleUnderlay);
  ui.sheetUnderlay.addEventListener('click', toggleUnderlay);

  ui.toolBrush.addEventListener('click', () => {
    sound.unlock();
    sound.playColorSelect();
    setTool('brush');
    updateStudioUI();
  });

  ui.toolEraser.addEventListener('click', () => {
    sound.unlock();
    sound.playColorSelect();
    setTool('eraser');
    updateStudioUI();
  });

  ui.btnToggleFocus.addEventListener('click', () => {
    sound.unlock();
    state.focusCurrentColor = !state.focusCurrentColor;
    ui.btnToggleFocus.classList.toggle('active', state.focusCurrentColor);
    renderMiniRefCard();
    showToast(state.focusCurrentColor ? '只高亮当前色号' : '已显示全部色号');
  });

  ui.btnUndo.addEventListener('click', undoLastStroke);
  ui.btnLocate.addEventListener('click', locateNextBead);
  ui.btnStartIron.addEventListener('click', handleManualStartIron);
  ui.btnCancelIron.addEventListener('click', cancelIroningToEdit);
  ui.btnZoomReset.addEventListener('click', toggleWholeOrFocusView);

  ui.btnStudioMenu.addEventListener('click', () => {
    sound.unlock();
    openSheet();
  });
  ui.btnCloseSheet.addEventListener('click', closeSheet);
  ui.studioSheetBackdrop.addEventListener('click', (e) => {
    if (e.target === ui.studioSheetBackdrop) closeSheet();
  });

  ui.sheetNumbers.addEventListener('click', () => {
    saveData.showNumbers = !saveData.showNumbers;
    syncSheetToggles();
    host.saveState(saveData);
  });

  ui.sheetSmartLock.addEventListener('click', () => {
    saveData.smartLock = !saveData.smartLock;
    syncSheetToggles();
    host.saveState(saveData);
    showToast(saveData.smartLock ? '垫图防误触已开启' : '垫图自由落豆模式');
  });

  ui.sheetMute.addEventListener('click', toggleMute);

  ui.sheetZoom.addEventListener('click', () => {
    toggleWholeOrFocusView();
    closeSheet();
  });

  ui.sheetReset.addEventListener('click', () => {
    closeSheet();
    openResetConfirmModal();
  });

  ui.btnAutoIron.addEventListener('click', () => {
    sound.unlock();
    state.autoIroning = !state.autoIroning;
    ui.btnAutoIron.textContent = state.autoIroning ? '暂停代熨' : '匀速代熨';
    if (!state.autoIroning) {
      renderer.iron.pressing = false;
      sound.stopIroning();
    }
  });

  ui.btnPeelPaper.addEventListener('click', () => {
    sound.unlock();
    triggerPeelAnimation();
  });

  ui.btnDockPeel.addEventListener('click', () => {
    sound.unlock();
    triggerPeelAnimation();
  });

  ui.btnSavePng.addEventListener('click', () => handleSavePng(state.pattern, true));
  ui.btnShareWork.addEventListener('click', handleShareWork);

  ui.btnNextPattern.addEventListener('click', () => {
    sound.unlock();
    sound.playColorSelect();
    const curIdx = PATTERNS.findIndex((p) => p.id === state.pattern.id);
    const next = PATTERNS[(curIdx + 1) % PATTERNS.length];
    openPattern(next.id, { forceReset: Boolean(saveData.works[next.id]?.completedAt) });
  });

  ui.modalClose.addEventListener('click', closeModal);
  ui.modalBackdrop.addEventListener('click', (e) => {
    if (e.target === ui.modalBackdrop) closeModal();
  });
}

// ==================== 主渲染循环 ====================
function tick(now) {
  const dt = Math.min((now - lastFrameTime) / 1000, 1 / 30);
  lastFrameTime = now;

  if (state.view === 'studio') {
    if (state.phase === 'placing' || state.phase === 'ironing') {
      state.elapsedSec += dt;
    }

    if (state.phase === 'ironing' && state.autoIroning) {
      state.autoIronAngle += dt * 2.5;
      const { cellSize, ox, oy } = renderer.computeGeometry();
      const reg = state.activeRegion || {
        minX: state.pattern.offsetX,
        maxX: state.pattern.offsetX + state.pattern.width - 1,
        minY: state.pattern.offsetY,
        maxY: state.pattern.offsetY + state.pattern.height - 1,
      };
      const rw = (reg.maxX - reg.minX + 1) * cellSize;
      const rh = (reg.maxY - reg.minY + 1) * cellSize;
      const cx = ox + (reg.minX + (reg.maxX - reg.minX + 1) / 2) * cellSize;
      const cy = oy + (reg.minY + (reg.maxY - reg.minY + 1) / 2) * cellSize;
      const tx = cx + Math.cos(state.autoIronAngle) * rw * 0.4;
      const ty = cy + Math.sin(state.autoIronAngle * 1.65) * rh * 0.4;
      renderer.iron.visible = true;
      renderer.iron.pressing = true;
      renderer.iron.targetX = tx;
      renderer.iron.targetY = ty;
      applyIronHeatAt(renderer.iron.x, renderer.iron.y, dt, 0.95);
      ironAudioLevel = 0.65;
    }

    if (state.phase === 'ironing') {
      if (renderer.iron.pressing) {
        sound.updateIroning(ironAudioLevel || 0.35);
        ironAudioLevel = Math.max(0.25, ironAudioLevel - dt * 0.9);
      } else {
        sound.stopIroning();
      }
    }

    if (state.phase === 'peeling' && state.peelAnimating) {
      renderer.peelProgress = Math.min(1, renderer.peelProgress + dt * 1.45);
      if (renderer.peelProgress >= 1) completeWork();
    }

    renderer.step(dt);
    renderer.render({
      pattern: state.pattern,
      placed: state.placed,
      meltGrid: state.meltGrid,
      selectedColor: state.selectedColor,
      phase: state.phase,
      showUnderlay: saveData.showUnderlay,
      showNumbers: saveData.showNumbers,
      focusCurrentColor: state.focusCurrentColor,
      cursorCell: state.cursorCell,
      dragPreview: state.dragPreview,
      activeRegion: state.activeRegion,
    });
  }

  requestAnimationFrame(tick);
}

// ==================== 启动 ====================
async function boot() {
  renderer = new BeadBoardRenderer(ui.beadCanvas);

  bindSafeAreaAndCapsule(() => {
    if (state.view === 'studio') renderer.resize();
  });

  window.addEventListener('resize', () => {
    if (state.view === 'studio') renderer.resize();
  });

  host.on('hide', () => {
    sound.onHide();
    saveImmediately();
  });
  host.on('show', () => {
    sound.onShow();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      sound.onHide();
      saveImmediately();
    } else {
      sound.onShow();
    }
  });

  const loaded = await host.loadState();
  if (loaded && typeof loaded === 'object') {
    saveData = {
      ...saveData,
      ...loaded,
      showUnderlay: loaded.version >= 2 ? Boolean(loaded.showUnderlay) : false,
      version: 3,
      works: loaded.works || {},
    };
  }

  sound.setMuted(saveData.muted);
  ui.iconSoundOn.hidden = saveData.muted;
  ui.iconSoundOff.hidden = !saveData.muted;

  bindUIEvents();
  bindCanvasInteractions();
  bindGlobalDragListeners();
  bindKeyboardControls();

  syncHistory('home', false);
  renderHome();

  lastFrameTime = performance.now();
  requestAnimationFrame(tick);

  requestAnimationFrame(() => {
    host.ready();
  });
}

boot();
