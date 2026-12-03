import { host } from './host.js';
import { audio } from './audio.js';
import { LEVELS, GRID_SIZE, createMask, getBoardShape, getLevelConfig } from './levels.js';
import { isAdjacent, createLevelState, getRemainingGoals, getStarCount, findBestHint, trySwap, useHammer, useShuffle, planBonusTime } from './engine.js';
import { PET_SRC, playFxEvents, spawnClearParticles, showScorePop, showComboBanner, flyToGoal, launchConfetti } from './fx.js';

const N = GRID_SIZE;
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PET_NAME = { fox: '狐狸', frog: '青蛙', chick: '小鸡', hippo: '河马', owl: '猫头鹰', sheep: '小羊', bird: '彩虹鸟' };
const MAX_PLAYABLE = LEVELS.length;
const OVERLAYS = ['sheetPrep', 'modalPause', 'modalHelp', 'modalVictory', 'modalDefeat'];
const HISTORY_OVERLAYS = ['sheetPrep', 'modalPause', 'modalHelp'];

let save = { bestScores: {}, bestStars: {}, unlockedLevel: MAX_PLAYABLE, muted: false, musicEnabled: true, sfxEnabled: true };
let selectedLevel = 3;
let currentView = 'home';
let state = null;
let session = 0;
let busy = false;
let activeBooster = null;
let selected = null;
let kbd = null;
let kbdLocked = false;
let hintTimer = 0;
let toastTimer = 0;
let drag = null;
let shown = { score: 0, goals: [] };
const tileMap = new Map();
const spriteMap = new Map();
const petPos = new Map();
let spriteStage = null;
let spriteStagePromise = null;
let boardResizeObs = null;

const views = { home: $('viewHome'), island: $('viewIsland'), atlas: $('viewAtlas'), play: $('viewPlay') };
const boardCanvas = $('boardCanvas');
const boardTiles = $('boardTiles');
const boardCells = $('boardCells');
const boardFx = $('boardFx');
const boardFrame = $('boardWrap').closest('.board-frame') || $('boardWrap');

/* ---------- 通用 UI ---------- */
const isOpen = (id) => !$(id).hidden;
const anyOverlayOpen = () => OVERLAYS.some(isOpen);
const starSvg = (lit) => `<svg class="ic-star${lit ? ' lit' : ''}"><use href="#i-star"/></svg>`;
const goalIcon = (g) => (g.kind === 'ice' ? '<svg><use href="#i-ice"/></svg>' : `<img src="${PET_SRC[g.pet] || PET_SRC.fox}" alt="">`);

function renderShapeMini(shapeId) {
  const mask = createMask(shapeId);
  let cells = '';
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      cells += `<i class="${mask[r][c] ? 'on' : 'off'}"></i>`;
    }
  }
  return `<span class="shape-mini" aria-hidden="true">${cells}</span>`;
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  t.style.animation = 'none';
  void t.offsetWidth;
  t.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1800);
}

function showView(name) {
  currentView = name;
  for (const [k, el] of Object.entries(views)) el.classList.toggle('active', k === name);
}

function pushNav(view, overlay) {
  history.pushState({ view, overlay: overlay || null }, '');
}

function goView(name) {
  hideAllOverlays();
  if (name !== 'play') leavePlay();
  showView(name);
  if (name !== 'play') audio.setScene('menu');
  if (name === 'home') refreshHome();
  if (name === 'island') refreshIsland();
  if (name === 'atlas') refreshAtlas();
  if (history.state?.view !== name || history.state?.overlay) pushNav(name);
}

function hideAllOverlays() { for (const id of OVERLAYS) $(id).hidden = true; }

function openOverlay(id) {
  $(id).hidden = false;
  if (HISTORY_OVERLAYS.includes(id)) pushNav(currentView, id);
}

function closeOverlay(id) {
  if (history.state?.overlay === id) history.back();
  else $(id).hidden = true;
}

function leavePlay() {
  session++;
  busy = false;
  state = null;
  activeBooster = null;
  clearHint();
  setSelected(null);
  setKbd(null);
  clearTimeout(hintTimer);
  clearSprites();
  spriteStage?.setPaused(true);
}

window.addEventListener('popstate', (e) => {
  const st = e.state || { view: 'home' };
  const view = st.view || 'home';
  hideAllOverlays();
  if (view === 'play' && !state) { showView('island'); refreshIsland(); history.replaceState({ view: 'island' }, ''); return; }
  if (view !== 'play' && currentView === 'play') leavePlay();
  if (view !== currentView) {
    showView(view);
    if (view !== 'play') audio.setScene('menu');
    if (view === 'home') refreshHome();
    if (view === 'island') refreshIsland();
    if (view === 'atlas') refreshAtlas();
  }
  if (view === 'play') resetHint();
});

/* ---------- 存档与静音 ---------- */
function syncAudioUi() {
  const m = audio.isMuted();
  const music = audio.isMusicEnabled();
  const sfx = audio.isSfxEnabled();
  const allOff = m || (!music && !sfx);
  for (const id of ['btnHomeMute', 'btnPlayMute']) $(id).classList.toggle('muted', allOff);
  const musicOn = music && !m;
  const sfxOn = sfx && !m;
  const bm = $('btnPauseMusic');
  const bs = $('btnPauseSfx');
  bm.textContent = `背景音乐：${musicOn ? '开' : '关'}`;
  bs.textContent = `音效语音：${sfxOn ? '开' : '关'}`;
  bm.classList.toggle('off', !musicOn);
  bs.classList.toggle('off', !sfxOn);
  bm.setAttribute('aria-pressed', String(musicOn));
  bs.setAttribute('aria-pressed', String(sfxOn));
}
function persistAudio() {
  save.muted = audio.isMuted();
  save.musicEnabled = audio.isMusicEnabled();
  save.sfxEnabled = audio.isSfxEnabled();
  host.saveState(save);
}
function syncMute() {
  const hasNew = save.musicEnabled !== undefined || save.sfxEnabled !== undefined;
  audio.setMusicEnabled(hasNew ? save.musicEnabled !== false : true);
  audio.setSfxEnabled(hasNew ? save.sfxEnabled !== false : true);
  audio.setMuted(!!save.muted);
  syncAudioUi();
}
function toggleMute() {
  audio.setMuted(!audio.isMuted());
  // 从静音恢复时若两路都关，打开两路，避免“取消静音仍无声”
  if (!audio.isMuted() && !audio.isMusicEnabled() && !audio.isSfxEnabled()) {
    audio.setMusicEnabled(true);
    audio.setSfxEnabled(true);
  }
  syncAudioUi();
  persistAudio();
}
function toggleMusic() {
  if (audio.isMuted()) { audio.setMuted(false); audio.setMusicEnabled(true); audio.setSfxEnabled(false); }
  else audio.setMusicEnabled(!audio.isMusicEnabled());
  syncAudioUi();
  persistAudio();
}
function toggleSfx() {
  if (audio.isMuted()) { audio.setMuted(false); audio.setSfxEnabled(true); audio.setMusicEnabled(false); }
  else audio.setSfxEnabled(!audio.isSfxEnabled());
  syncAudioUi();
  persistAudio();
}

/* ---------- 首页 / 岛屿 / 图鉴 ---------- */
const totalStars = () => LEVELS.reduce((s, l) => s + (save.bestStars[l.id] || 0), 0);
const maxStars = () => LEVELS.length * 3;

function refreshHome() {
  const cfg = getLevelConfig(3);
  $('homeLevelTitle').textContent = `第 3 关 · ${cfg.name}`;
  const stars = save.bestStars[3] || 0;
  [...$('homeStars').children].forEach((el, i) => {
    el.classList.toggle('lit', i < stars);
    el.classList.toggle('on', i < stars);
  });
  $('homeBestScore').textContent = String(save.bestScores[3] || 0);
}

function currentLevelId() {
  for (let lv = 1; lv <= MAX_PLAYABLE; lv++) if (!save.bestStars[lv]) return lv;
  return MAX_PLAYABLE;
}

function refreshIsland() {
  $('islandStarTotal').textContent = String(totalStars());
  const cur = currentLevelId();
  document.querySelectorAll('.level-node[data-lv]').forEach((node) => {
    const lv = Number(node.dataset.lv);
    const stars = save.bestStars[lv] || 0;
    node.classList.toggle('locked', lv > MAX_PLAYABLE);
    node.classList.toggle('done', stars > 0);
    node.classList.toggle('current', lv === cur && !stars);
    node.classList.toggle('selected', lv === selectedLevel);
    const holder = node.querySelector('.node-stars');
    if (holder) holder.innerHTML = lv > MAX_PLAYABLE ? '' : [0, 1, 2].map((i) => starSvg(i < stars)).join('');
  });
  const node = document.querySelector(`.level-node[data-lv="${selectedLevel}"]`);
  if (node) { $('foxBalloon').style.left = node.style.left; $('foxBalloon').style.top = node.style.top; }
  const cfg = getLevelConfig(selectedLevel);
  const shape = getBoardShape(cfg.shape);
  $('dockLvPill').textContent = `第 ${selectedLevel} 关`;
  $('dockShapeTag').innerHTML = `${renderShapeMini(shape.id)}<span>${shape.name}</span>`;
  $('dockLvName').textContent = cfg.name;
  $('dockMoves').textContent = `限 ${cfg.moves} 步`;
  $('dockGoals').innerHTML = cfg.goals.map((g) => `<span class="goal-chip">${goalIcon(g)}×${g.target}</span>`).join('');
  $('btnDockGo').classList.toggle('disabled', selectedLevel > MAX_PLAYABLE);
  $('btnDockGo').setAttribute('aria-disabled', String(selectedLevel > MAX_PLAYABLE));
}

function refreshAtlas() {
  const t = totalStars();
  $('atlasStarTotal').textContent = String(t);
  $('atlasIsland1Bar').style.width = `${(t / maxStars()) * 100}%`;
  $('atlasIsland1Text').textContent = `${t}/${maxStars()}`;
}

function selectNode(lv) {
  if (lv === selectedLevel) { openPrep(); return; }
  selectedLevel = lv;
  audio.playChime();
  refreshIsland();
}

function openPrep() {
  if (selectedLevel > MAX_PLAYABLE) { toast('该关卡还在建设中，敬请期待'); return; }
  const cfg = getLevelConfig(selectedLevel);
  const shape = getBoardShape(cfg.shape);
  $('prepBadge').textContent = `第 ${selectedLevel} 关`;
  $('prepTitle').textContent = cfg.name;
  $('prepSub').textContent = `${cfg.moves} 步内完成目标 · ${shape.name}棋盘`;
  $('prepShape').innerHTML = `${renderShapeMini(shape.id)}<span>${shape.name}</span>`;
  $('prepGoals').innerHTML = cfg.goals.map((g) => `<span>${goalIcon(g)}×${g.target}</span>`).join('');
  openOverlay('sheetPrep');
}

/* ---------- 棋盘渲染（PetSprites WebGL/Canvas 网格动效 + DOM 降级兜底） ---------- */
const posOf = (el, r, c) => { el.style.transform = `translate3d(${c * 100}%, ${r * 100}%, 0)`; };
const FX_CLASSES = ['fx-stripe-h', 'fx-stripe-v', 'fx-bomb', 'fx-bird'];
const POWER_MAP = { 'stripe-h': 'horizontal', 'stripe-v': 'vertical', bomb: 'area', bird: 'magic' };
const toKind = (tile) => (tile?.special === 'bird' || tile?.pet === 'bird') ? 'rainbow' : (tile?.pet || 'fox');
const toPower = (special) => POWER_MAP[special] || null;

function boardMetrics() {
  const wrap = $('boardWrap');
  const w = boardCanvas?.clientWidth || wrap?.clientWidth || 320;
  const h = boardCanvas?.clientHeight || wrap?.clientHeight || w;
  const cw = w / N;
  const ch = h / N;
  return { w, h, cw, ch, size: Math.min(cw, ch) * 0.90 };
}

function cellCenter(r, c) {
  const { cw, ch, size } = boardMetrics();
  return { x: (c + 0.5) * cw, y: (r + 0.5) * ch, size };
}

function relayoutSprites() {
  if (!spriteStage || !spriteMap.size) return;
  spriteStage.resize();
  for (const [uid, pet] of spriteMap) {
    const pos = petPos.get(uid);
    if (!pos) continue;
    const { x, y, size } = cellCenter(pos.r, pos.c);
    pet.move(x, y, size);
  }
}

async function ensureStage() {
  if (spriteStage) return spriteStage;
  if (!window.PetSprites || !boardCanvas) return null;
  if (!spriteStagePromise) {
    spriteStagePromise = window.PetSprites.create(boardCanvas)
      .then((st) => {
        spriteStage = st;
        if (!boardResizeObs && typeof ResizeObserver === 'function') {
          boardResizeObs = new ResizeObserver(() => relayoutSprites());
          boardResizeObs.observe($('boardWrap'));
        }
        return st;
      })
      .catch((err) => {
        console.warn('[happy-match] PetSprites unavailable, falling back to DOM tiles:', err);
        spriteStagePromise = null;
        return null;
      });
  }
  return spriteStagePromise;
}

function clearSprites() {
  for (const pet of spriteMap.values()) pet.remove();
  spriteMap.clear();
  petPos.clear();
}

function addSprite(tile, r, c) {
  if (!spriteStage) return null;
  const { x, y, size } = cellCenter(r, c);
  const pet = spriteStage.add(toKind(tile), { x, y, size });
  pet.setPower(toPower(tile.special));
  spriteMap.set(tile.uid, pet);
  petPos.set(tile.uid, { r, c });
  return pet;
}

function buildPetGrid(clearedList = []) {
  const grid = Array.from({ length: N }, () => Array(N).fill(null));
  const placed = new Set();
  for (const t of clearedList) {
    const pet = spriteMap.get(t.uid);
    if (pet && !pet.removed && t.r >= 0 && t.r < N && t.c >= 0 && t.c < N) {
      pet.visible = true;
      grid[t.r][t.c] = pet;
      placed.add(t.uid);
    }
  }
  for (const [uid, pet] of spriteMap) {
    if (placed.has(uid) || pet.removed || !pet.visible) continue;
    const pos = petPos.get(uid);
    if (pos && pos.r >= 0 && pos.r < N && pos.c >= 0 && pos.c < N && !grid[pos.r][pos.c]) {
      grid[pos.r][pos.c] = pet;
    }
  }
  return grid;
}

function recoilBoard(effect, secondary = false) {
  if (!boardFrame?.animate || spriteStage?.reduced) return;
  const power = effect === 'all' ? 6 : (secondary || effect === 'area' ? 4.5 : 2.8);
  const x = effect === 'vertical' ? 0.22 : 1;
  const y = effect === 'horizontal' ? 0.2 : 1;
  const motion = [[0, 0, 1], [-1, -0.5, 1.008], [0.65, 0.78, 1.006], [-0.35, -0.43, 1.003], [0.14, 0.21, 1.001], [0, 0, 1]];
  boardFrame.animate(
    motion.map(([a, b, s]) => ({ transform: `translate(${a * x * power}px, ${b * y * power}px) scale(${s})` })),
    { duration: effect === 'all' ? 215 : 144, easing: 'ease-out' }
  );
}

/* DOM 降级渲染（仅在 PetSprites 不可用时启用） */
function applyTileLook(el, tile) {
  el.classList.remove(...FX_CLASSES);
  el.classList.toggle('is-special', !!tile.special);
  const key = (tile.special === 'bird' || tile.pet === 'bird') ? 'bird' : (tile.pet || 'fox');
  el.dataset.pet = key;
  if (tile.special) el.classList.add(`fx-${tile.special}`);
  const src = PET_SRC[key] || PET_SRC.fox;
  let img = el.querySelector(':scope > img');
  if (!img) {
    img = document.createElement('img');
    img.className = 'sprite';
    img.alt = '';
    el.prepend(img);
  }
  if (img.getAttribute('src') !== src) img.src = src;
}

function makeTile(tile, r, c) {
  const el = document.createElement('div');
  el.className = 'tile';
  el.dataset.uid = tile.uid;
  applyTileLook(el, tile);
  posOf(el, r, c);
  boardTiles.appendChild(el);
  tileMap.set(tile.uid, el);
  return el;
}

function renderCells() {
  boardCells.innerHTML = '';
  $('boardWrap').dataset.shape = state.shape || 'classic';
  const valid = (r, c) => r >= 0 && c >= 0 && r < N && c < N && !!state.mask[r][c];
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const d = document.createElement('div');
      const isOn = valid(r, c);
      d.className = `cell ${(r + c) % 2 ? 'odd' : 'even'}`;
      if (!isOn) {
        const adj = Number(valid(r - 1, c)) + Number(valid(r + 1, c)) + Number(valid(r, c - 1)) + Number(valid(r, c + 1));
        d.classList.add('void', adj >= 2 ? 'void-inner' : 'void-outer');
      } else {
        const et = !valid(r - 1, c);
        const eb = !valid(r + 1, c);
        const el = !valid(r, c - 1);
        const er = !valid(r, c + 1);
        if (et) d.classList.add('edge-t');
        if (eb) d.classList.add('edge-b');
        if (el) d.classList.add('edge-l');
        if (er) d.classList.add('edge-r');
        if (et && el) d.classList.add('rad-tl');
        if (et && er) d.classList.add('rad-tr');
        if (eb && el) d.classList.add('rad-bl');
        if (eb && er) d.classList.add('rad-br');
      }
      boardCells.appendChild(d);
    }
  }
  syncIce();
}

function cellEl(r, c) { return boardCells.children[r * N + c]; }

function setIceClass(r, c, v) {
  const el = cellEl(r, c);
  if (!el) return;
  el.classList.toggle('ice-1', v === 1);
  el.classList.toggle('ice-2', v >= 2);
}
function syncIce() {
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) setIceClass(r, c, state.mask[r][c] ? state.ice[r][c] : 0);
}

/** 让 PetSprites 舞台（或降级 DOM）与引擎网格完全一致。 */
function syncTiles() {
  const live = new Set();
  if (spriteStage) {
    boardTiles.innerHTML = '';
    tileMap.clear();
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const t = state.grid[r][c];
        if (!t) continue;
        live.add(t.uid);
        const wantKind = toKind(t);
        let pet = spriteMap.get(t.uid);
        if (pet && (pet.removed || pet.kind !== wantKind)) {
          pet.remove();
          spriteMap.delete(t.uid);
          pet = null;
        }
        const { x, y, size } = cellCenter(r, c);
        if (!pet) {
          pet = spriteStage.add(wantKind, { x, y, size });
          spriteMap.set(t.uid, pet);
        } else {
          pet.visible = true;
          pet.move(x, y, size);
        }
        pet.setPower(toPower(t.special));
        petPos.set(t.uid, { r, c });
      }
    }
    for (const [uid, pet] of [...spriteMap]) {
      if (!live.has(uid)) {
        pet.remove();
        spriteMap.delete(uid);
        petPos.delete(uid);
      }
    }
    return;
  }
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const t = state.grid[r][c];
      if (!t) continue;
      live.add(t.uid);
      let el = tileMap.get(t.uid);
      if (!el) el = makeTile(t, r, c);
      el.classList.remove('clearing', 'swapping', 'falling');
      el.style.transitionDuration = '';
      applyTileLook(el, t);
      posOf(el, r, c);
    }
  }
  for (const [uid, el] of [...tileMap]) {
    if (!live.has(uid)) { el.remove(); tileMap.delete(uid); }
  }
}

async function startLevel(lv) {
  selectedLevel = lv;
  const wasPlay = currentView === 'play';
  hideAllOverlays();
  const sess = ++session;
  state = createLevelState(lv);
  busy = false;
  activeBooster = null;
  selected = null;
  kbd = null;
  kbdLocked = false;
  clearSprites();
  tileMap.clear();
  boardTiles.innerHTML = '';
  boardTiles.style.setProperty('--cols', N);
  renderCells();
  shown = { score: 0, goals: state.goals.map(() => 0), pending: state.goals.map(() => 0) };
  renderHud();
  renderBoosters();
  showView('play');
  if (!wasPlay) pushNav('play');
  await ensureStage();
  if (sess !== session || !state) return;
  if (spriteStage) {
    spriteStage.setPaused(false);
    spriteStage.resize();
  }
  syncTiles();
  host.gameStart();
  audio.resetMatchVoiceGuards();
  audio.setScene('battle');
  audio.setBattleMood('normal');
  setTimeout(() => { if (sess === session && currentView === 'play' && state?.status === 'playing') audio.playVoice('voice-start'); }, 600);
  resetHint();
}

/* ---------- HUD ---------- */
function renderGoals(pulseIdx = -1) {
  $('hudGoals').innerHTML = state.goals.map((g, i) => {
    const left = Math.max(0, g.target - shown.goals[i]);
    return `<span class="goal${left ? '' : ' done'}${i === pulseIdx ? ' pulse' : ''}" data-i="${i}">${goalIcon(g)}<b>${left || '✓'}</b></span>`;
  }).join('');
}

function renderScore(score) {
  shown.score = score;
  $('hudScore').textContent = String(score);
  const st = state.config.stars;
  $('starFill').style.width = `${Math.min(100, (score / st[2]) * 100)}%`;
  st.forEach((v, i) => $(`starPin${i + 1}`).classList.toggle('lit', score >= v));
}

function renderMoves(n) {
  $('movesNum').textContent = String(n);
  $('movesMedallion').classList.toggle('danger', n <= 5);
}

function renderHud() {
  renderGoals();
  renderScore(shown.score);
  renderMoves(state.movesLeft);
}

function renderBoosters() {
  const map = { hammer: ['btnBoosterHammer', 'badgeHammer'], shuffle: ['btnBoosterShuffle', 'badgeShuffle'], swap: ['btnBoosterSwap', 'badgeSwap'] };
  for (const [k, [btn, badge]] of Object.entries(map)) {
    $(badge).textContent = String(state.boosters[k]);
    $(btn).classList.toggle('active', activeBooster === k);
  }
  const tip = $('boosterTip');
  if (activeBooster) {
    tip.textContent = activeBooster === 'hammer' ? '点击一只萌宠来敲碎它' : '选择相邻两只萌宠，自由交换';
    tip.classList.add('show');
  } else tip.classList.remove('show');
}

/* ---------- 提示 ---------- */
function clearHint() {
  boardCells.querySelectorAll('.cell.hint-cell').forEach((e) => e.classList.remove('hint-cell'));
  boardTiles.querySelectorAll('.tile.hint').forEach((e) => e.classList.remove('hint'));
}
function resetHint() {
  clearTimeout(hintTimer);
  clearHint();
  if (!state || state.status !== 'playing') return;
  hintTimer = setTimeout(() => {
    if (!state || busy || currentView !== 'play' || anyOverlayOpen() || state.status !== 'playing') return;
    const h = findBestHint(state);
    if (!h) return;
    for (const { r, c } of h) {
      cellEl(r, c)?.classList.add('hint-cell');
      const t = state.grid[r][c];
      if (!t) continue;
      if (spriteStage) spriteMap.get(t.uid)?.play('tap');
      else tileMap.get(t.uid)?.classList.add('hint');
    }
  }, 4000);
}

/* ---------- 选择 ---------- */
function setSelected(cell) {
  boardCells.querySelectorAll('.cell.picked').forEach((e) => e.classList.remove('picked'));
  boardTiles.querySelectorAll('.tile.selected').forEach((e) => e.classList.remove('selected'));
  selected = cell;
  if (cell) {
    cellEl(cell.r, cell.c)?.classList.add('picked');
    const t = state.grid[cell.r][cell.c];
    if (t) {
      if (spriteStage) spriteMap.get(t.uid)?.play('tap');
      else tileMap.get(t.uid)?.classList.add('selected');
    }
  }
}
function setKbd(cell) {
  boardCells.querySelectorAll('.cell.kbd-focus').forEach((e) => e.classList.remove('kbd-focus'));
  boardTiles.querySelectorAll('.tile.kbd-focus').forEach((e) => e.classList.remove('kbd-focus'));
  kbd = cell;
  if (cell) {
    cellEl(cell.r, cell.c)?.classList.add('kbd-focus');
    const t = state.grid[cell.r][cell.c];
    if (t && !spriteStage) tileMap.get(t.uid)?.classList.add('kbd-focus');
  }
}

/* ---------- 动画：单步 ---------- */
function goalRect(i) { return $('hudGoals').querySelector(`[data-i="${i}"]`)?.getBoundingClientRect(); }

/** 该目标还能再显示扣减的次数：不超过引擎真实进度，且计入飞行中的未到达项。 */
function goalRoom(i) {
  const g = state.goals[i];
  return Math.min(g.target, g.progress) - shown.goals[i] - (shown.pending[i] || 0);
}

function flyGoal(i, kind, pet, fromRect, alive) {
  shown.pending[i] = (shown.pending[i] || 0) + 1;
  flyToGoal($('flyLayer'), fromRect, goalRect(i), kind, pet, () => {
    if (!alive()) return;
    shown.pending[i] = Math.max(0, (shown.pending[i] || 0) - 1);
    shown.goals[i] = Math.min(state.goals[i].progress, state.goals[i].target, shown.goals[i] + 1);
    renderGoals(i);
    audio.playGoalHit();
  });
}

function findAdjacentPet(grid, r, c, pred) {
  for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const p = grid[r + dr]?.[c + dc];
    if (p && !p.removed && p.visible && pred(p)) return p;
  }
  return null;
}

async function animateSpritesStep(step, alive) {
  const clearedUids = new Set(step.cleared.map((t) => t.uid));
  const petGrid = buildPetGrid(step.cleared);
  const fxList = step.fxEvents || [];

  // 飞向目标 + 冰层破损 + 分数
  const goals = state.goals;
  for (const t of step.cleared) {
    const rect = cellEl(t.r, t.c)?.getBoundingClientRect();
    const gi = goals.findIndex((g, i) => g.kind === 'pet' && goalRoom(i) > 0 && (g.pet === t.pet || (g.pet === 'bird' && t.special === 'bird')));
    if (gi >= 0 && rect) flyGoal(gi, 'pet', goals[gi].pet, rect, alive);
  }
  for (const d of step.iceDamaged || []) {
    if (d.after !== 0) continue;
    const gi = goals.findIndex((g, i) => g.kind === 'ice' && goalRoom(i) > 0);
    const rect = cellEl(d.r, d.c)?.getBoundingClientRect();
    if (gi >= 0 && rect) flyGoal(gi, 'ice', null, rect, alive);
  }
  for (const d of step.iceDamaged || []) {
    setIceClass(d.r, d.c, d.after);
    const el = cellEl(d.r, d.c);
    if (el) {
      el.classList.remove('ice-crack');
      void el.offsetWidth;
      el.classList.add('ice-crack');
    }
  }
  if (step.iceDamaged?.length) spawnClearParticles(boardFx, [], step.iceDamaged, N);
  renderScore(shown.score + (step.scoreDelta || 0));
  host.gameProgress(shown.score);

  // 寻找可交由 PetSprites 原生高能释放的主特效
  let released = false;
  let releasedPets = new Set();
  const extraFx = [];
  let mainRelease = null;

  for (const ev of fxList) {
    const src = petGrid[ev.r]?.[ev.c];
    if (!mainRelease && src && !src.removed) {
      if (ev.type === 'rainbow-all') {
        const partner = findAdjacentPet(petGrid, ev.r, ev.c, (p) => p.kind === 'rainbow' || p.power === 'magic');
        if (partner) {
          src.setPower('magic');
          partner.setPower('magic');
          mainRelease = { src, opts: { partner, chain: true }, effect: 'all' };
          continue;
        }
      } else if (ev.type === 'lightning' || ev.type === 'transform') {
        const partner = findAdjacentPet(petGrid, ev.r, ev.c, (p) => !ev.pet || p.kind === ev.pet);
        if (partner) {
          src.setPower('magic');
          mainRelease = { src, opts: { partner, chain: true }, effect: 'color' };
          if (ev.type === 'transform') extraFx.push(ev);
          continue;
        }
      } else if (ev.type === 'stripe-h' || ev.type === 'stripe-v' || ev.type === 'bomb' || ev.type === 'bomb-bomb' || ev.type === 'cross' || ev.type === 'stripe-bomb') {
        const pwr = ev.type === 'stripe-v' ? 'vertical' : (ev.type === 'bomb' || ev.type === 'bomb-bomb' ? 'area' : 'horizontal');
        src.setPower(pwr);
        mainRelease = { src, opts: { chain: true, radius: ev.type === 'bomb-bomb' ? 2 : 1 }, effect: pwr };
        if (ev.type === 'cross' || ev.type === 'stripe-bomb') extraFx.push(ev);
        continue;
      }
    }
    extraFx.push(ev);
  }

  if (extraFx.length) playFxEvents(boardFx, boardFrame, extraFx, N);

  if (mainRelease) {
    recoilBoard(mainRelease.effect, step.combo >= 2 || extraFx.length > 0);
    try {
      const res = await spriteStage.release(mainRelease.src, petGrid, mainRelease.opts);
      released = true;
      for (const cell of res.cells || []) releasedPets.add(cell.pet);
    } catch { /* 下面走统一兜底消除 */ }
    if (!alive()) return;
  }

  // 清理普通匹配或高能波及之外的剩余命中格
  const leftover = step.cleared.filter((t) => {
    const p = spriteMap.get(t.uid);
    return p && !p.removed && p.visible && !releasedPets.has(p);
  });
  if (leftover.length) {
    if (!released) {
      const cells = leftover.map((t) => ({ row: t.r, column: t.c })).filter(({ row, column }) => petGrid[row]?.[column]);
      if (cells.length) {
        try {
          await spriteStage.popMatches(petGrid, cells, step.combo);
        } catch {
          await Promise.all(leftover.map((t) => spriteMap.get(t.uid)?.play('clear')));
        }
      } else {
        await Promise.all(leftover.map((t) => spriteMap.get(t.uid)?.play('clear')));
      }
    } else {
      await Promise.all(leftover.map((t) => spriteMap.get(t.uid)?.play('clear')));
    }
    if (!alive()) return;
  } else if (!released) {
    await sleep(160);
    if (!alive()) return;
  }

  for (const t of step.cleared) {
    const p = spriteMap.get(t.uid);
    if (p) { p.remove(); spriteMap.delete(t.uid); petPos.delete(t.uid); }
  }

  // 新合成高能棋子登场
  for (const s of step.spawnedSpecials || []) {
    if (clearedUids.has(s.uid)) continue;
    const old = spriteMap.get(s.uid);
    if (old) old.remove();
    const pet = addSprite(s, s.r, s.c);
    pet?.play('spawn');
  }

  // 重力下落与新萌宠补位
  const movers = [];
  let longest = 0;
  for (const f of step.falls || []) {
    const pet = spriteMap.get(f.uid);
    if (!pet || pet.removed) continue;
    const dur = 0.14 + Math.max(1, f.toR - f.fromR) * 0.048;
    longest = Math.max(longest, dur);
    movers.push({ uid: f.uid, pet, fromR: f.fromR, toR: f.toR, c: f.c, dur });
  }
  for (const s of step.spawns || []) {
    if (spriteMap.has(s.uid)) continue;
    const pet = addSprite(s, s.fromR, s.c);
    if (!pet) continue;
    const dur = 0.16 + Math.max(1, s.toR - s.fromR) * 0.048;
    longest = Math.max(longest, dur);
    movers.push({ uid: s.uid, pet, fromR: s.fromR, toR: s.toR, c: s.c, dur });
  }

  if (movers.length) {
    const { cw, ch, size } = boardMetrics();
    await spriteStage.animate(longest, (u) => {
      const tNow = u * longest;
      for (const m of movers) {
        if (m.pet.removed) continue;
        const p = Math.min(1, tNow / m.dur);
        const ease = p * p;
        const r = m.fromR + (m.toR - m.fromR) * ease;
        m.pet.move((m.c + 0.5) * cw, (r + 0.5) * ch, size);
      }
    });
    if (!alive()) return;
    for (const m of movers) {
      if (m.pet.removed) continue;
      const { x, y, size: sz } = cellCenter(m.toR, m.c);
      m.pet.move(x, y, sz);
      m.pet.landing = spriteStage.time;
      petPos.set(m.uid, { r: m.toR, c: m.c });
    }
    await sleep(45);
  }
}

async function animateStep(step, alive) {
  const clearedUids = new Set(step.cleared.map((t) => t.uid));
  const fxTypes = (step.fxEvents || []).map((e) => e.type || '');
  audio.playMatch(step.combo);
  if (fxTypes.some((t) => t.includes('stripe') || t.includes('laser') || t === 'cross')) audio.playStripe();
  if (fxTypes.some((t) => t.includes('bomb'))) audio.playBomb();
  if (fxTypes.some((t) => ['bird', 'lightning', 'rainbow', 'rainbow-all', 'transform'].includes(t))) audio.playBird();
  if (step.iceDamaged?.length) audio.playIceCrack(step.iceDamaged.some((d) => d.after === 0));
  host.haptic(step.combo >= 2 ? 'heavy' : 'medium');

  showComboBanner($('comboCallout'), boardFrame, step.combo);
  if (step.cleared[0] && step.scoreDelta) showScorePop(boardFx, step.cleared[0].r, step.cleared[0].c, step.scoreDelta, N);

  if (spriteStage) {
    await animateSpritesStep(step, alive);
    return;
  }

  playFxEvents(boardFx, boardFrame, step.fxEvents, N);
  spawnClearParticles(boardFx, step.cleared, step.iceDamaged, N);

  // 飞向目标
  const goals = state.goals;
  for (const t of step.cleared) {
    const el = tileMap.get(t.uid);
    const rect = el?.getBoundingClientRect();
    const gi = goals.findIndex((g, i) => g.kind === 'pet' && goalRoom(i) > 0 && (g.pet === t.pet || (g.pet === 'bird' && t.special === 'bird')));
    if (gi >= 0 && rect) flyGoal(gi, 'pet', goals[gi].pet, rect, alive);
  }
  for (const d of step.iceDamaged || []) {
    if (d.after !== 0) continue;
    const gi = goals.findIndex((g, i) => g.kind === 'ice' && goalRoom(i) > 0);
    const rect = cellEl(d.r, d.c)?.getBoundingClientRect();
    if (gi >= 0 && rect) flyGoal(gi, 'ice', null, rect, alive);
  }

  // 清除
  for (const t of step.cleared) {
    const el = tileMap.get(t.uid);
    if (!el) continue;
    el.classList.add('clearing');
    tileMap.delete(t.uid);
    setTimeout(() => el.remove(), 200);
  }
  for (const s of step.spawnedSpecials || []) {
    if (clearedUids.has(s.uid)) continue;
    const el = tileMap.get(s.uid) || makeTile(s, s.r, s.c);
    posOf(el, s.r, s.c);
    applyTileLook(el, s);
    el.classList.remove('spawn');
    void el.offsetWidth;
    el.classList.add('spawn');
  }
  for (const d of step.iceDamaged || []) {
    setIceClass(d.r, d.c, d.after);
    const el = cellEl(d.r, d.c);
    el.classList.remove('ice-crack');
    void el.offsetWidth;
    el.classList.add('ice-crack');
  }
  renderScore(shown.score + (step.scoreDelta || 0));
  host.gameProgress(shown.score);
  await sleep(220);
  if (!alive()) return;

  // 下落与补位
  let longest = 0;
  for (const f of step.falls || []) {
    const el = tileMap.get(f.uid);
    if (!el) continue;
    const dur = 160 + (f.toR - f.fromR) * 55;
    longest = Math.max(longest, dur);
    el.classList.add('falling');
    el.style.transitionDuration = `${dur}ms`;
    posOf(el, f.toR, f.c);
  }
  const landing = [];
  for (const s of step.spawns || []) {
    if (tileMap.has(s.uid)) continue;
    const el = makeTile(s, s.fromR, s.c);
    el.style.transition = 'none';
    void el.offsetWidth;
    el.style.transition = '';
    const dur = 180 + Math.max(1, s.toR - s.fromR) * 55;
    longest = Math.max(longest, dur);
    el.classList.add('falling');
    el.style.transitionDuration = `${dur}ms`;
    posOf(el, s.toR, s.c);
    landing.push(el);
  }
  await sleep(longest + 30);
  for (const el of [...(step.falls || []).map((f) => tileMap.get(f.uid)), ...landing]) {
    if (!el) continue;
    el.classList.remove('falling');
    el.style.transitionDuration = '';
    el.classList.add('landed');
    setTimeout(() => el.classList.remove('landed'), 400);
  }
}

async function runSteps(steps, alive, onStep) {
  for (const step of steps) {
    if (!alive()) return false;
    await animateStep(step, alive);
    onStep?.(step);
  }
  return alive();
}

function finishSync() {
  syncTiles();
  syncIce();
  shown.goals = state.goals.map((g) => Math.min(g.target, g.progress));
  shown.pending = state.goals.map(() => 0);
  renderGoals();
  renderScore(state.score);
  renderMoves(state.movesLeft);
  renderBoosters();
}

/* ---------- 回合处理 ---------- */
function iceRemaining() {
  return state ? getRemainingGoals(state).filter((g) => g.kind === 'ice').reduce((n, g) => n + g.remaining, 0) : 0;
}

const DUAL_FX = ['cross', 'cross-3', 'mega-bomb', 'bird-transform', 'bird-bird', 'rainbow'];
function announceSettledWave(steps, iceBefore) {
  let maxCombo = 0;
  let hadBird = false;
  let hadDualSpecial = false;
  for (const step of steps || []) {
    maxCombo = Math.max(maxCombo, step.combo || 0);
    const fx = step.fxEvents || step.fx || [];
    if (fx.some((e) => typeof e.type === 'string' && (e.type.includes('bird') || e.type.includes('rainbow')))) hadBird = true;
    if ((step.spawnedSpecials || []).some((t) => t.special === 'bird')) hadBird = true;
    if ((step.cleared || []).some((t) => t.special === 'bird')) hadBird = true;
    if (fx.some((e) => DUAL_FX.includes(e.type))) hadDualSpecial = true;
  }
  const iceCleared = iceBefore > 0 && iceRemaining() === 0;
  audio.announceWave({ maxCombo, hadBird, hadDualSpecial, iceCleared });
  if (state.status === 'playing' && state.movesLeft <= 5) {
    audio.setBattleMood('urgent');
    if (state.movesLeft === 5) audio.playVoice('voice-low-moves');
  }
}

async function afterTurn(res, alive, iceBefore = 0) {
  if (res.shuffled) {
    toast('无可消除组合，已自动魔法洗牌！');
    syncTiles();
    await sleep(300);
    if (!alive()) return;
  }
  announceSettledWave(res.steps, iceBefore);
  if (res.status === 'won') await handleWin(alive);
  else if (res.status === 'lost') handleLoss();
  else { busy = false; resetHint(); }
}

async function animateSwapSprites(pa, pb, r1, c1, r2, c2) {
  const fromA = cellCenter(r1, c1);
  const fromB = cellCenter(r2, c2);
  await spriteStage.animate(0.14, (u) => {
    const e = u < 0.5 ? 2 * u * u : 1 - ((-2 * u + 2) ** 2) / 2;
    pa?.move(fromA.x + (fromB.x - fromA.x) * e, fromA.y + (fromB.y - fromA.y) * e, fromA.size);
    pb?.move(fromB.x + (fromA.x - fromB.x) * e, fromB.y + (fromA.y - fromB.y) * e, fromB.size);
  });
}

async function handleSwap(r1, c1, r2, c2) {
  if (busy || !state || state.status !== 'playing' || !isAdjacent(r1, c1, r2, c2)) return;
  const a = state.grid[r1]?.[c1];
  const b = state.grid[r2]?.[c2];
  if (!a || !b) return;
  const sess = session;
  const alive = () => sess === session;
  busy = true;
  clearHint();
  setSelected(null);
  setKbd(null);
  kbdLocked = false;
  const force = activeBooster === 'swap';

  if (spriteStage) {
    const pa = spriteMap.get(a.uid);
    const pb = spriteMap.get(b.uid);
    await animateSwapSprites(pa, pb, r1, c1, r2, c2);
    if (!alive()) return;
    const iceBefore = iceRemaining();
    const res = trySwap(state, r1, c1, r2, c2, force);
    if (!res.ok) {
      audio.playInvalid();
      host.haptic('light');
      await animateSwapSprites(pa, pb, r2, c2, r1, c1);
      if (!alive()) return;
      busy = false;
      resetHint();
      return;
    }
    petPos.set(a.uid, { r: r2, c: c2 });
    petPos.set(b.uid, { r: r1, c: c1 });
    audio.playSwap();
    if (force) activeBooster = null;
    renderMoves(res.movesLeft);
    renderBoosters();
    await runSteps(res.steps, alive);
    if (!alive()) return;
    finishSync();
    await afterTurn(res, alive, iceBefore);
    return;
  }

  const ea = tileMap.get(a.uid);
  const eb = tileMap.get(b.uid);
  ea?.classList.add('swapping');
  eb?.classList.add('swapping');
  if (ea) posOf(ea, r2, c2);
  if (eb) posOf(eb, r1, c1);
  await sleep(140);
  if (!alive()) return;
  const iceBefore = iceRemaining();
  const res = trySwap(state, r1, c1, r2, c2, force);
  if (!res.ok) {
    if (ea) posOf(ea, r1, c1);
    if (eb) posOf(eb, r2, c2);
    audio.playInvalid();
    host.haptic('light');
    await sleep(160);
    if (!alive()) return;
    ea?.classList.remove('swapping');
    eb?.classList.remove('swapping');
    busy = false;
    resetHint();
    return;
  }
  ea?.classList.remove('swapping');
  eb?.classList.remove('swapping');
  audio.playSwap();
  if (force) activeBooster = null;
  renderMoves(res.movesLeft);
  renderBoosters();
  await runSteps(res.steps, alive);
  if (!alive()) return;
  finishSync();
  await afterTurn(res, alive, iceBefore);
}

async function handleHammer(r, c) {
  if (busy || !state || state.status !== 'playing') return;
  const sess = session;
  const alive = () => sess === session;
  activeBooster = null;
  const iceBefore = iceRemaining();
  const res = useHammer(state, r, c);
  renderBoosters();
  if (!res.ok) { audio.playInvalid(); return; }
  busy = true;
  clearHint();
  await runSteps(res.steps, alive);
  if (!alive()) return;
  finishSync();
  await afterTurn(res, alive, iceBefore);
}

async function handleShuffle() {
  if (busy || !state || state.status !== 'playing') return;
  const res = useShuffle(state);
  if (!res.ok) { audio.playInvalid(); return; }
  busy = true;
  const sess = session;
  activeBooster = null;
  audio.playSwap();
  syncTiles();
  renderBoosters();
  toast('魔法洗牌！');
  await sleep(350);
  if (sess !== session) return;
  busy = false;
  resetHint();
}

function toggleBooster(kind) {
  if (busy || !state || state.status !== 'playing' || anyOverlayOpen()) return;
  if (kind === 'shuffle') { handleShuffle(); return; }
  if (state.boosters[kind] <= 0) { audio.playInvalid(); toast('道具用完啦'); return; }
  activeBooster = activeBooster === kind ? null : kind;
  setSelected(null);
  audio.playTap();
  renderBoosters();
  resetHint();
}

/* ---------- 胜利 / 失败 ---------- */
async function handleWin(alive) {
  let bonus = null;
  const lv = state.levelId;
  if (state.movesLeft > 0) {
    audio.setBattleMood('bonus');
    audio.playVoice('voice-bonus');
    toast('BONUS TIME! 剩余步数化作特效');
    await sleep(500);
    if (!alive()) return;
    bonus = planBonusTime(state);
    if (bonus.ok) {
      let left = bonus.movesConverted;
      const ok = await runSteps(bonus.steps, alive, (step) => {
        audio.playBonusPop();
        if ((step.fxEvents || []).some((e) => e.type === 'bonus-burst') && left > 0) renderMoves(--left);
      });
      if (!ok) return;
    }
  }
  finishSync();
  renderMoves(0);
  const stars = getStarCount(state);
  const prev = save.bestScores[lv] || 0;
  const isBest = state.score > prev;
  if (isBest) save.bestScores[lv] = state.score;
  save.bestStars[lv] = Math.max(save.bestStars[lv] || 0, stars);
  save.unlockedLevel = Math.max(save.unlockedLevel, Math.min(lv + 1, MAX_PLAYABLE));
  host.saveState(save);
  host.gameResult(state.score);
  audio.setScene('none');
  audio.playWin();
  if (stars >= 3) setTimeout(() => { if (alive()) audio.playVoice('voice-win'); }, 350);
  launchConfetti($('flyLayer'));
  $('victoryScore').textContent = String(state.score);
  $('victoryNewBest').hidden = !isBest;
  $('victoryBonusRow').hidden = !(bonus && bonus.ok);
  if (bonus?.ok) {
    $('victoryBonusMoves').textContent = String(bonus.movesConverted);
    $('victoryBonusPts').textContent = String(bonus.bonusScore);
  }
  $('btnVictoryShare').hidden = !host.canShare();
  const vs = [...$('victoryStars').children];
  vs.forEach((el) => el.classList.remove('lit', 'on'));
  $('modalVictory').hidden = false;
  vs.forEach((el, i) => {
    if (i >= stars) return;
    setTimeout(() => { if (alive()) { el.classList.add('lit', 'on'); audio.playBonusPop(); } }, 350 + i * 300);
  });
  busy = false;
}

function handleLoss() {
  host.gameResult(state.score);
  audio.setScene('none');
  audio.playLose();
  const sess = session;
  setTimeout(() => { if (sess === session) audio.playVoice('voice-retry'); }, 350);
  const rem = getRemainingGoals(state).map((g) => `${g.kind === 'ice' ? '冰块' : PET_NAME[g.pet]}×${g.remaining}`);
  $('defeatRemain').textContent = rem.length ? `还差 ${rem.join('、')}` : '';
  $('modalDefeat').hidden = false;
  busy = false;
}

/* ---------- 棋盘输入 ---------- */
function cellAt(e) {
  const rect = boardTiles.getBoundingClientRect();
  const c = Math.floor(((e.clientX - rect.left) / rect.width) * N);
  const r = Math.floor(((e.clientY - rect.top) / rect.height) * N);
  if (r < 0 || c < 0 || r >= N || c >= N || !state?.mask[r][c]) return null;
  return { r, c };
}

boardTiles.addEventListener('pointerdown', (e) => {
  if (!state || state.status !== 'playing' || anyOverlayOpen()) return;
  const cell = cellAt(e);
  if (!cell || busy) return;
  resetHint();
  if (activeBooster === 'hammer') { handleHammer(cell.r, cell.c); return; }
  drag = { ...cell, x: e.clientX, y: e.clientY, done: false };
  try { boardTiles.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
});

boardTiles.addEventListener('pointermove', (e) => {
  if (!drag || drag.done || busy) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  if (Math.hypot(dx, dy) < 18) return;
  const nr = drag.r + (Math.abs(dy) > Math.abs(dx) ? Math.sign(dy) : 0);
  const nc = drag.c + (Math.abs(dy) > Math.abs(dx) ? 0 : Math.sign(dx));
  drag.done = true;
  if (nr < 0 || nc < 0 || nr >= N || nc >= N || !state.mask[nr][nc]) return;
  handleSwap(drag.r, drag.c, nr, nc);
});

function endDrag(e) {
  const d = drag;
  drag = null;
  if (!d || d.done || e.type === 'pointercancel' || busy || !state) return;
  const cell = { r: d.r, c: d.c };
  audio.playTap();
  if (selected && selected.r === cell.r && selected.c === cell.c) { setSelected(null); return; }
  if (selected && isAdjacent(selected.r, selected.c, cell.r, cell.c)) { handleSwap(selected.r, selected.c, cell.r, cell.c); return; }
  audio.playSelect();
  setSelected(cell);
}
boardTiles.addEventListener('pointerup', endDrag);
boardTiles.addEventListener('pointercancel', endDrag);

/* ---------- 键盘 ---------- */
function firstValidCell() {
  let best = null;
  let bestDist = Infinity;
  const mid = (N - 1) / 2;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (!state?.mask[r][c]) continue;
      const d = Math.hypot(r - mid, c - mid);
      if (d < bestDist) { bestDist = d; best = { r, c }; }
    }
  }
  return best;
}

function moveFocus(dr, dc) {
  let { r, c } = kbd;
  for (;;) {
    r += dr; c += dc;
    if (r < 0 || c < 0 || r >= N || c >= N) return;
    if (state.mask[r][c]) break;
  }
  if (kbdLocked) {
    const from = kbd;
    kbdLocked = false;
    handleSwap(from.r, from.c, r, c);
    return;
  }
  setKbd({ r, c });
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (isOpen('modalHelp')) closeOverlay('modalHelp');
    else if (isOpen('sheetPrep')) closeOverlay('sheetPrep');
    else if (isOpen('modalPause')) closeOverlay('modalPause');
    else if (currentView === 'play' && state?.status === 'playing') openOverlay('modalPause');
    return;
  }
  if (currentView !== 'play' || !state || state.status !== 'playing' || anyOverlayOpen()) return;
  const dirs = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  if (dirs[e.key]) {
    e.preventDefault();
    if (busy) return;
    if (!kbd) { setKbd(firstValidCell()); return; }
    moveFocus(...dirs[e.key]);
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    if (busy) return;
    if (!kbd) { setKbd(firstValidCell()); return; }
    if (activeBooster === 'hammer') { handleHammer(kbd.r, kbd.c); return; }
    kbdLocked = !kbdLocked;
    setSelected(kbdLocked ? kbd : null);
  } else if (e.key === '1') toggleBooster('hammer');
  else if (e.key === '2') toggleBooster('shuffle');
  else if (e.key === '3') toggleBooster('swap');
});

/* ---------- 事件绑定 ---------- */
function bind(id, fn) { $(id).addEventListener('click', fn); }

bind('btnHomeMute', toggleMute);
bind('btnPlayMute', toggleMute);
bind('btnPauseMusic', toggleMusic);
bind('btnPauseSfx', toggleSfx);
bind('btnHomeHelp', () => openOverlay('modalHelp'));
bind('btnHelpClose', () => closeOverlay('modalHelp'));
bind('btnHomePlay', () => { audio.playTap(); startLevel(3); });
bind('btnHomeIsland', () => { audio.playTap(); goView('island'); });
bind('btnIslandHome', () => goView('home'));
bind('btnOpenAtlas', () => goView('atlas'));
bind('btnAtlasBack', () => goView('island'));
bind('btnEnterIsland1', () => goView('island'));
bind('btnDockGo', openPrep);
bind('btnPrepClose', () => closeOverlay('sheetPrep'));
bind('btnPrepStart', () => {
  const lv = selectedLevel;
  hideAllOverlays();
  startLevel(lv);
});
document.querySelectorAll('.level-node[data-lv]').forEach((n) => n.addEventListener('click', () => selectNode(Number(n.dataset.lv))));

bind('btnPause', () => { if (state?.status === 'playing') openOverlay('modalPause'); });
bind('btnResume', () => closeOverlay('modalPause'));
bind('btnRestart', () => startLevel(state?.levelId || selectedLevel));
bind('btnPauseIsland', () => goView('island'));
bind('btnBoosterHammer', () => toggleBooster('hammer'));
bind('btnBoosterShuffle', () => toggleBooster('shuffle'));
bind('btnBoosterSwap', () => toggleBooster('swap'));

bind('btnVictoryIsland', () => goView('island'));
bind('btnVictoryReplay', () => startLevel(state?.levelId || selectedLevel));
bind('btnDefeatRetry', () => startLevel(state?.levelId || selectedLevel));
bind('btnDefeatIsland', () => goView('island'));
bind('btnVictoryShare', async () => {
  if (!state) return;
  try {
    await host.share({ title: '快乐大消除', text: `我在《快乐大消除》第 ${state.levelId} 关拿到 ${state.score} 分！`, query: `level=${state.levelId}` });
  } catch { /* 用户取消 */ }
});

for (const id of ['sheetPrep', 'modalPause', 'modalHelp']) {
  $(id).addEventListener('click', (e) => { if (e.target === $(id)) closeOverlay(id); });
}

/* ---------- 启动 ---------- */
let unlocked = false;
function unlockAudio() {
  if (unlocked) return;
  unlocked = true;
  audio.unlock();
  audio.preloadVoices();
  audio.setScene(currentView === 'play' ? 'battle' : 'menu');
  for (const t of ['pointerup', 'touchend', 'keydown']) window.removeEventListener(t, unlockAudio, true);
}
for (const t of ['pointerup', 'touchend', 'keydown']) window.addEventListener(t, unlockAudio, true);

// 暂停弹窗开关（含 history 返回、点遮罩关闭等所有路径）
new MutationObserver(() => {
  const paused = !$('modalPause').hidden;
  audio.setPaused(paused);
  if (currentView === 'play') spriteStage?.setPaused(paused);
}).observe($('modalPause'), { attributes: true, attributeFilter: ['hidden'] });

host.on('show', () => { audio.onShow(); audio.unlock(); if (currentView === 'play' && $('modalPause').hidden) spriteStage?.setPaused(false); });
host.on('hide', () => {
  audio.onHide();
  spriteStage?.setPaused(true);
  if (currentView === 'play' && state?.status === 'playing' && !isOpen('modalPause') && !isOpen('modalVictory') && !isOpen('modalDefeat')) openOverlay('modalPause');
});

(async function init() {
  const loaded = await host.loadState();
  save = { bestScores: {}, bestStars: {}, unlockedLevel: MAX_PLAYABLE, muted: false, ...(loaded || {}) };
  if (!loaded || (loaded.musicEnabled === undefined && loaded.sfxEnabled === undefined)) {
    delete save.musicEnabled;
    delete save.sfxEnabled;
  }
  selectedLevel = 3;
  syncMute();
  hideAllOverlays();
  $('toast').hidden = true;
  refreshHome();
  refreshIsland();
  showView('home');
  history.replaceState({ view: 'home', overlay: null }, '');
  requestAnimationFrame(() => host.ready());
})();
