import { PET_TYPES, GRID_SIZE, createMask, getLevelConfig } from './levels.js';

const N = GRID_SIZE;
const BONUS_PER_MOVE = 600;
let uidSeq = 1;

const rnd = (n) => Math.floor(Math.random() * n);
const randPet = (pool = PET_TYPES) => pool[rnd(pool.length)];
const newTile = (pet, special = null) => ({ uid: uidSeq++, pet, special });
const key = (r, c) => r * N + c;
const unkey = (k) => [Math.floor(k / N), k % N];
const inGrid = (s, r, c) => r >= 0 && c >= 0 && r < s.rows && c < s.cols && s.mask[r][c];

export function isAdjacent(r1, c1, r2, c2) {
  return Math.abs(r1 - r2) + Math.abs(c1 - c2) === 1;
}

/* ---------- 关卡状态 ---------- */

export function createLevelState(levelId) {
  const config = getLevelConfig(levelId);
  if (!config) throw new Error(`Unknown level: ${levelId}`);
  const mask = createMask(config.mask || config.shape || 'classic');
  const ice = (config.iceMap || []).map((row) => [...row]);
  while (ice.length < N) ice.push(Array(N).fill(0));
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (!mask[r][c]) ice[r][c] = 0;
    }
  }
  const petTypes = (config.pets && config.pets.length) ? [...config.pets] : PET_TYPES.slice(0, 5);
  const s = {
    levelId,
    config,
    shape: config.shape || 'classic',
    petTypes,
    rows: N,
    cols: N,
    mask,
    grid: [],
    ice,
    initialIceCells: ice.flat().filter((v) => v > 0).length,
    movesLeft: config.moves,
    score: 0,
    maxCombo: 0,
    goals: config.goals.map((g) => ({ ...g, progress: 0 })),
    boosters: { hammer: 2, shuffle: 2, swap: 1 },
    status: 'playing',
  };
  // 无天然三消，且至少存在一次能合成特殊块的交换
  for (let i = 0; i < 1000; i++) {
    buildGrid(s);
    if (listPairs(s).some((p) => evalSwap(s, ...p) >= 100)) break;
  }
  return s;
}

function buildGrid(s) {
  const pool = s.petTypes || PET_TYPES;
  s.grid = Array.from({ length: s.rows }, () => Array(s.cols).fill(null));
  for (let r = 0; r < s.rows; r++) {
    for (let c = 0; c < s.cols; c++) {
      if (!s.mask[r][c]) continue;
      const bad = new Set();
      const g = s.grid;
      if (g[r][c - 1]?.pet && g[r][c - 1].pet === g[r][c - 2]?.pet) bad.add(g[r][c - 1].pet);
      if (r >= 2 && g[r - 1][c]?.pet && g[r - 1][c].pet === g[r - 2][c]?.pet) bad.add(g[r - 1][c].pet);
      const options = pool.filter((p) => !bad.has(p));
      g[r][c] = newTile(options[rnd(options.length)]);
    }
  }
}

function updateGoals(s) {
  const broken = s.initialIceCells - s.ice.flat().filter((v) => v > 0).length;
  for (const g of s.goals) if (g.kind === 'ice') g.progress = Math.min(g.target, broken);
}

export function getRemainingGoals(state) {
  return state.goals
    .filter((g) => g.progress < g.target)
    .map((g) => ({ ...g, remaining: g.target - g.progress }));
}

export function getStarCount(state) {
  return state.config.stars.filter((v) => state.score >= v).length;
}

/* ---------- 匹配检测 ---------- */

function findMatches(s, prefer = []) {
  const runs = [];
  const petAt = (r, c) => {
    const t = s.grid[r][c];
    return t && t.pet !== 'bird' ? t.pet : null;
  };
  for (const dir of ['h', 'v']) {
    for (let i = 0; i < N; i++) {
      const get = (k) => (dir === 'h' ? petAt(i, k) : petAt(k, i));
      for (let j = 0; j < N; ) {
        const pet = get(j);
        let e = j + 1;
        if (pet) while (e < N && get(e) === pet) e++;
        if (pet && e - j >= 3) {
          const cells = [];
          for (let k = j; k < e; k++) cells.push(dir === 'h' ? [i, k] : [k, i]);
          runs.push({ dir, pet, cells });
        }
        j = e;
      }
    }
  }
  const cells = new Set();
  const specials = new Map();
  const pick = (run) =>
    prefer.find(([r, c]) => run.cells.some(([a, b]) => a === r && b === c)) ||
    run.cells[Math.floor((run.cells.length - 1) / 2)];
  for (const run of runs) {
    run.cells.forEach(([r, c]) => cells.add(key(r, c)));
    if (run.cells.length >= 4) {
      const [r, c] = pick(run);
      const special = run.cells.length >= 5 ? 'bird' : run.dir === 'h' ? 'stripe-h' : 'stripe-v';
      specials.set(key(r, c), { r, c, pet: run.pet, special });
    }
  }
  // L / T 形：横竖三连的交点生成炸弹
  for (const h of runs.filter((x) => x.dir === 'h')) {
    for (const v of runs.filter((x) => x.dir === 'v' && x.pet === h.pet)) {
      const hit = h.cells.find(([r, c]) => v.cells.some(([a, b]) => a === r && b === c));
      if (!hit) continue;
      const k = key(hit[0], hit[1]);
      if (specials.get(k)?.special === 'bird') continue;
      specials.set(k, { r: hit[0], c: hit[1], pet: h.pet, special: 'bomb' });
    }
  }
  return { cells, specials: [...specials.values()] };
}

function listPairs(s) {
  const out = [];
  for (let r = 0; r < s.rows; r++) {
    for (let c = 0; c < s.cols; c++) {
      if (!s.mask[r][c]) continue;
      if (inGrid(s, r, c + 1)) out.push([r, c, r, c + 1]);
      if (inGrid(s, r + 1, c)) out.push([r, c, r + 1, c]);
    }
  }
  return out;
}

/** 交换价值：0 = 无效；>=100 表示可合成特殊块或为特殊组合。 */
function evalSwap(s, r1, c1, r2, c2) {
  const a = s.grid[r1][c1];
  const b = s.grid[r2][c2];
  if (!a || !b) return 0;
  if (a.special && b.special) return 1000;
  if (a.special === 'bird' || b.special === 'bird') return 800;
  s.grid[r1][c1] = b;
  s.grid[r2][c2] = a;
  const m = findMatches(s, [[r1, c1], [r2, c2]]);
  s.grid[r1][c1] = a;
  s.grid[r2][c2] = b;
  return m.cells.size ? m.specials.length * 100 + m.cells.size : 0;
}

const hasMoves = (s) => listPairs(s).some((p) => evalSwap(s, ...p) > 0);

export function findBestHint(state) {
  let best = null;
  let bestValue = 0;
  for (const p of listPairs(state)) {
    const v = evalSwap(state, ...p);
    if (v > bestValue) {
      bestValue = v;
      best = p;
    }
  }
  return best && [{ r: best[0], c: best[1] }, { r: best[2], c: best[3] }];
}

/* ---------- 消除、连锁、下落 ---------- */

function gravity(s) {
  const falls = [];
  const spawns = [];
  for (let c = 0; c < s.cols; c++) {
    const valid = [];
    for (let r = 0; r < s.rows; r++) if (s.mask[r][c]) valid.push(r);
    const tiles = [];
    for (let i = valid.length - 1; i >= 0; i--) {
      const t = s.grid[valid[i]][c];
      if (t) tiles.push({ t, from: valid[i] });
      s.grid[valid[i]][c] = null;
    }
    tiles.forEach(({ t, from }, j) => {
      const to = valid[valid.length - 1 - j];
      s.grid[to][c] = t;
      if (to !== from) falls.push({ uid: t.uid, from: { r: from, c }, to: { r: to, c }, fromR: from, toR: to, c });
    });
    const missing = valid.length - tiles.length;
    for (let k = 0; k < missing; k++) {
      const to = valid[missing - 1 - k];
      const fromR = -(k + 1);
      const tile = newTile(randPet(s.petTypes));
      s.grid[to][c] = tile;
      spawns.push({ r: to, c, tile, uid: tile.uid, pet: tile.pet, special: tile.special, fromR, toR: to });
    }
  }
  return { falls, spawns };
}

function mostCommonPet(s) {
  const count = {};
  for (const row of s.grid) for (const t of row) if (t && t.pet !== 'bird') count[t.pet] = (count[t.pet] || 0) + 1;
  return Object.keys(count).sort((a, b) => count[b] - count[a])[0];
}

/**
 * 清除 start 中的格子（BFS 引爆连锁特殊块），在 spawn 位置生成新特殊块，
 * 再执行下落补位并结算分数、冰层和目标。skip 内的格子不会引爆。
 */
function applyClear(s, start, combo, spawn = [], skip = new Set(), fx = []) {
  const protect = new Set(spawn.map((p) => key(p.r, p.c)));
  const set = new Set([...start].filter((k) => s.grid[unkey(k)[0]][unkey(k)[1]]));
  const queue = [...set];
  const done = new Set(skip);
  const add = (r, c) => {
    if (!inGrid(s, r, c) || !s.grid[r][c]) return;
    const k = key(r, c);
    if (!set.has(k)) {
      set.add(k);
      queue.push(k);
    }
  };
  while (queue.length) {
    const k = queue.pop();
    const [r, c] = unkey(k);
    const t = s.grid[r][c];
    if (!t?.special || done.has(k) || protect.has(k)) continue;
    done.add(k);
    if (t.special === 'stripe-h') {
      fx.push({ type: 'stripe-h', r, c });
      for (let i = 0; i < N; i++) add(r, i);
    } else if (t.special === 'stripe-v') {
      fx.push({ type: 'stripe-v', r, c });
      for (let i = 0; i < N; i++) add(i, c);
    } else if (t.special === 'bomb') {
      fx.push({ type: 'bomb', r, c });
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) add(r + dr, c + dc);
    } else if (t.special === 'bird') {
      const pet = mostCommonPet(s);
      const targets = [];
      for (let i = 0; i < s.rows; i++) for (let j = 0; j < s.cols; j++) if (s.grid[i][j]?.pet === pet) { add(i, j); targets.push({ r: i, c: j }); }
      fx.push({ type: 'lightning', r, c, pet, targets });
    }
  }
  protect.forEach((k) => set.delete(k));

  const cleared = [];
  const iceDamaged = [];
  for (const k of [...set, ...protect]) {
    const [r, c] = unkey(k);
    if (set.has(k)) {
      const t = s.grid[r][c];
      cleared.push({ r, c, uid: t.uid, pet: t.pet, special: t.special });
      s.grid[r][c] = null;
    }
    if (s.ice[r][c] > 0) {
      s.ice[r][c]--;
      iceDamaged.push({ r, c, layers: s.ice[r][c], after: s.ice[r][c] });
    }
  }
  const spawnedSpecials = spawn.map(({ r, c, pet, special }) => {
    const tile = newTile(special === 'bird' ? 'bird' : pet, special);
    s.grid[r][c] = tile;
    return { r, c, pet: tile.pet, special, uid: tile.uid };
  });

  for (const g of s.goals) {
    if (g.kind === 'pet') g.progress = Math.min(g.target, g.progress + cleared.filter((t) => t.pet === g.pet).length);
  }
  updateGoals(s);

  const scoreDelta = cleared.length * 60 * combo + spawnedSpecials.length * 150 + iceDamaged.length * 100;
  s.score += scoreDelta;
  s.maxCombo = Math.max(s.maxCombo, combo);
  const { falls, spawns } = gravity(s);
  return { combo, cleared, spawnedSpecials, fxEvents: fx, iceDamaged, scoreDelta, falls, spawns };
}

function cascade(s, steps, combo, prefer = []) {
  for (;;) {
    const m = findMatches(s, prefer);
    prefer = [];
    if (!m.cells.size) return combo;
    steps.push(applyClear(s, m.cells, combo++, m.specials));
  }
}

function shuffleGrid(s) {
  const cells = [];
  for (let r = 0; r < s.rows; r++) for (let c = 0; c < s.cols; c++) if (s.grid[r][c]) cells.push([r, c]);
  const tiles = cells.map(([r, c]) => s.grid[r][c]);
  for (let attempt = 0; attempt < 100; attempt++) {
    for (let i = tiles.length - 1; i > 0; i--) {
      const j = rnd(i + 1);
      [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
    }
    cells.forEach(([r, c], i) => (s.grid[r][c] = tiles[i]));
    if (!findMatches(s).cells.size && hasMoves(s)) return;
  }
  do buildGrid(s); while (!hasMoves(s)); // 极端兜底：重新生成
}

function finish(s, steps) {
  let shuffled = false;
  if (!getRemainingGoals(s).length) s.status = 'won';
  else if (s.movesLeft <= 0) s.status = 'lost';
  else if (!hasMoves(s)) {
    shuffleGrid(s);
    shuffled = true;
  }
  return { ok: true, steps, status: s.status, shuffled, movesLeft: s.movesLeft, score: s.score };
}

/* ---------- 特殊块组合 ---------- */

function comboSwap(s, a, b, r1, c1, r2, c2, fx) {
  const sa = a.special;
  const sb = b.special;
  if (!(sa && sb) && sa !== 'bird' && sb !== 'bird') return null;
  const cells = new Set([key(r1, c1), key(r2, c2)]);
  const skip = new Set(cells);
  const each = (fn) => {
    for (let r = 0; r < s.rows; r++) for (let c = 0; c < s.cols; c++) if (s.grid[r][c]) fn(s.grid[r][c], r, c);
  };
  const rect = (r0, r1_, c0, c1_) => {
    for (let r = r0; r <= r1_; r++) for (let c = c0; c <= c1_; c++) if (inGrid(s, r, c)) cells.add(key(r, c));
  };

  if (sa === 'bird' && sb === 'bird') {
    fx.push({ type: 'rainbow-all', r: r2, c: c2 });
    each((_, r, c) => cells.add(key(r, c)));
  } else if (sa === 'bird' || sb === 'bird') {
    const [birdAt, other] = sa === 'bird' ? [[r1, c1], b] : [[r2, c2], a];
    if (!other.special) {
      const targets = [];
      each((t, r, c) => { if (t.pet === other.pet) { cells.add(key(r, c)); targets.push({ r, c }); } });
      fx.push({ type: 'lightning', r: birdAt[0], c: birdAt[1], pet: other.pet, targets });
    } else {
      const targets = [];
      skip.clear();
      skip.add(key(...birdAt));
      each((t, r, c) => {
        if (t.pet !== other.pet || t.special === 'bird') return;
        t.special = other.special === 'bomb' ? 'bomb' : ['stripe-h', 'stripe-v'][rnd(2)];
        cells.add(key(r, c));
        targets.push({ r, c });
      });
      fx.push({ type: 'transform', r: birdAt[0], c: birdAt[1], pet: other.pet, special: other.special, targets });
    }
  } else if (sa === 'bomb' && sb === 'bomb') {
    fx.push({ type: 'bomb-bomb', r: r2, c: c2 });
    rect(r2 - 2, r2 + 2, c2 - 2, c2 + 2);
  } else if (sa === 'bomb' || sb === 'bomb') {
    fx.push({ type: 'stripe-bomb', r: r2, c: c2 });
    rect(r2 - 1, r2 + 1, 0, N - 1);
    rect(0, N - 1, c2 - 1, c2 + 1);
  } else {
    fx.push({ type: 'cross', r: r2, c: c2 });
    rect(r2, r2, 0, N - 1);
    rect(0, N - 1, c2, c2);
  }
  return { cells, skip };
}

/* ---------- 玩家操作 ---------- */

const fail = (reason) => ({ ok: false, reason, steps: [] });

export function trySwap(state, r1, c1, r2, c2, forceSwap = false) {
  const s = state;
  if (s.status !== 'playing') return fail('not-playing');
  if (!inGrid(s, r1, c1) || !inGrid(s, r2, c2) || !isAdjacent(r1, c1, r2, c2)) return fail('invalid');
  if (forceSwap && s.boosters.swap <= 0) return fail('no-booster');
  const a = s.grid[r1][c1];
  const b = s.grid[r2][c2];
  if (!a || !b) return fail('invalid');

  const steps = [];
  let combo = 1;
  const fx = [];
  const special = comboSwap(s, a, b, r1, c1, r2, c2, fx);
  if (special) {
    steps.push(applyClear(s, special.cells, combo++, [], special.skip, fx));
  } else {
    s.grid[r1][c1] = b;
    s.grid[r2][c2] = a;
    const m = findMatches(s, [[r1, c1], [r2, c2]]);
    if (!m.cells.size && !forceSwap) {
      s.grid[r1][c1] = a;
      s.grid[r2][c2] = b;
      return fail('no-match');
    }
    if (m.cells.size) steps.push(applyClear(s, m.cells, combo++, m.specials));
  }
  if (forceSwap) s.boosters.swap--;
  else s.movesLeft--;
  cascade(s, steps, combo);
  return finish(s, steps);
}

export function useHammer(state, r, c) {
  const s = state;
  if (s.status !== 'playing' || s.boosters.hammer <= 0 || !inGrid(s, r, c) || !s.grid[r][c]) return fail('invalid');
  s.boosters.hammer--;
  const steps = [applyClear(s, new Set([key(r, c)]), 1, [], new Set(), [{ type: 'hammer', r, c }])];
  cascade(s, steps, 2);
  return finish(s, steps);
}

export function useShuffle(state) {
  if (state.status !== 'playing' || state.boosters.shuffle <= 0) return fail('invalid');
  state.boosters.shuffle--;
  shuffleGrid(state);
  return { ok: true, steps: [], status: state.status, shuffled: true, movesLeft: state.movesLeft, score: state.score };
}

/** 胜利后把剩余步数换成奖励分，并为每步引爆一个随机条纹/炸弹。 */
export function planBonusTime(state) {
  const s = state;
  if (s.status !== 'won' || s.movesLeft <= 0) return { ok: false, bonusScore: 0, movesConverted: 0, steps: [] };
  const movesConverted = s.movesLeft;
  const steps = [];
  for (let i = 0; i < movesConverted; i++) {
    const candidates = [];
    for (let r = 0; r < s.rows; r++) {
      for (let c = 0; c < s.cols; c++) {
        const t = s.grid[r][c];
        if (t && !t.special && t.pet !== 'bird') candidates.push([r, c]);
      }
    }
    if (!candidates.length) break;
    const [r, c] = candidates[rnd(candidates.length)];
    s.grid[r][c].special = ['stripe-h', 'stripe-v', 'bomb'][rnd(3)];
    steps.push(applyClear(s, new Set([key(r, c)]), 1, [], new Set(), [{ type: 'bonus-burst', r, c }]));
    cascade(s, steps, 2);
  }
  const bonusScore = movesConverted * BONUS_PER_MOVE;
  s.movesLeft = 0;
  s.score += bonusScore;
  return { ok: true, bonusScore, movesConverted, steps, score: s.score, stars: getStarCount(s) };
}
