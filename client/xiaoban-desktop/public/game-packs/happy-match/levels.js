export const PET_TYPES = ['fox', 'frog', 'chick', 'hippo', 'owl'];
export const GRID_SIZE = 8;

const N = GRID_SIZE;

/** 8x8 掩码，四个角为 false（切角棋盘）。 */
export function createMask() {
  return Array.from({ length: N }, (_, r) =>
    Array.from({ length: N }, (_, c) => !((r === 0 || r === N - 1) && (c === 0 || c === N - 1)))
  );
}

/** 按矩形 [r0, r1, c0, c1, layers] 依次叠加生成冰层图，后写入的覆盖先写入的。 */
function buildIce(...rects) {
  const map = Array.from({ length: N }, () => Array(N).fill(0));
  for (const [r0, r1, c0, c1, layers] of rects) {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) map[r][c] = layers;
  }
  return map;
}

export const LEVELS = [
  {
    id: 1,
    name: '青草初遇',
    moves: 20,
    stars: [5000, 10000, 15000],
    goals: [
      { kind: 'pet', pet: 'fox', target: 12 },
      { kind: 'pet', pet: 'frog', target: 12 },
    ],
    iceMap: buildIce(),
  },
  {
    id: 2,
    name: '露珠薄冰',
    moves: 22,
    stars: [6500, 13000, 19500],
    goals: [
      { kind: 'ice', target: 10 },
      { kind: 'pet', pet: 'hippo', target: 12 },
    ],
    // 中央 2 行 x 5 列，共 10 格单层冰
    iceMap: buildIce([3, 4, 1, 5, 1]),
  },
  {
    id: 3,
    name: '阳光冰屋派对',
    featured: true,
    moves: 25,
    stars: [8000, 16000, 24000],
    goals: [
      { kind: 'ice', target: 18 },
      { kind: 'pet', pet: 'fox', target: 14 },
      { kind: 'pet', pet: 'chick', target: 14 },
    ],
    // 10 格薄冰（上沿 6 + 下沿 4）+ 中央 8 格厚冰 = 18 格
    iceMap: buildIce([2, 2, 1, 6, 1], [5, 5, 2, 5, 1], [3, 4, 2, 5, 2]),
  },
  {
    id: 4,
    name: '双层冰霜曲',
    moves: 26,
    stars: [9000, 18000, 27000],
    lockedPreview: true,
    goals: [
      { kind: 'ice', target: 24 },
      { kind: 'pet', pet: 'owl', target: 16 },
    ],
    // 4 行 x 6 列共 24 格，中央 8 格为双层
    iceMap: buildIce([2, 5, 1, 6, 1], [3, 4, 2, 5, 2]),
  },
  {
    id: 5,
    name: '云岛星光宝箱',
    moves: 28,
    stars: [10000, 20000, 30000],
    lockedPreview: true,
    finale: true,
    goals: [
      { kind: 'ice', target: 28 },
      { kind: 'pet', pet: 'bird', target: 2 },
    ],
    // 4 行 x 7 列共 28 格，中央 6 格为双层
    iceMap: buildIce([2, 5, 0, 6, 1], [3, 4, 2, 4, 2]),
  },
];

export function getLevelConfig(id) {
  return LEVELS.find((level) => level.id === id) || null;
}
