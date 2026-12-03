export const PET_TYPES = ['fox', 'frog', 'chick', 'hippo', 'owl', 'sheep'];
export const GRID_SIZE = 8;

const N = GRID_SIZE;

/**
 * 8×8 棋盘形状模板库：'.' 表示有效格，'#' 表示镂空/不可放置区域。
 * 每种形状均保持足够连通性与对称美感，确保三消、四连、L/T 与五连顺畅生成。
 */
export const BOARD_SHAPES = {
  classic: {
    id: 'classic',
    name: '经典切角',
    rows: [
      '#......#',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
      '#......#',
    ],
  },
  diamond: {
    id: 'diamond',
    name: '星光菱形',
    rows: [
      '##....##',
      '#......#',
      '........',
      '........',
      '........',
      '........',
      '#......#',
      '##....##',
    ],
  },
  courtyard: {
    id: 'courtyard',
    name: '阳光庭院',
    rows: [
      '#......#',
      '........',
      '........',
      '...##...',
      '...##...',
      '........',
      '........',
      '#......#',
    ],
  },
  hourglass: {
    id: 'hourglass',
    name: '云桥沙漏',
    rows: [
      '........',
      '........',
      '#......#',
      '##....##',
      '##....##',
      '#......#',
      '........',
      '........',
    ],
  },
  clover: {
    id: 'clover',
    name: '四叶云岛',
    rows: [
      '##....##',
      '##....##',
      '........',
      '........',
      '........',
      '........',
      '##....##',
      '##....##',
    ],
  },
  'twin-bridge': {
    id: 'twin-bridge',
    name: '双岛连桥',
    rows: [
      '#......#',
      '........',
      '...##...',
      '........',
      '........',
      '...##...',
      '........',
      '#......#',
    ],
  },
  full: {
    id: 'full',
    name: '满月方阵',
    rows: [
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
    ],
  },
};

export function getBoardShape(shapeId = 'classic') {
  return BOARD_SHAPES[shapeId] || BOARD_SHAPES.classic;
}

/** 根据形状 ID 或 8×8 字符串数组生成布尔掩码（默认 classic 切角棋盘）。 */
export function createMask(shapeOrRows = 'classic') {
  const rows = Array.isArray(shapeOrRows)
    ? shapeOrRows
    : getBoardShape(shapeOrRows).rows;
  return Array.from({ length: N }, (_, r) =>
    Array.from({ length: N }, (_, c) => (rows[r]?.[c] ?? '.') !== '#')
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
    shape: 'classic',
    pets: ['fox', 'frog', 'chick', 'hippo', 'sheep'],
    moves: 20,
    stars: [5000, 10000, 15000],
    goals: [
      { kind: 'pet', pet: 'fox', target: 12 },
      { kind: 'pet', pet: 'sheep', target: 12 },
    ],
    iceMap: buildIce(),
  },
  {
    id: 2,
    name: '露珠薄冰',
    shape: 'diamond',
    pets: ['fox', 'frog', 'hippo', 'owl', 'sheep'],
    moves: 22,
    stars: [6500, 13000, 19500],
    goals: [
      { kind: 'ice', target: 10 },
      { kind: 'pet', pet: 'hippo', target: 12 },
    ],
    // 菱形棋盘中央 2 行 × 5 列，共 10 格单层冰
    iceMap: buildIce([3, 4, 1, 5, 1]),
  },
  {
    id: 3,
    name: '阳光冰屋派对',
    shape: 'courtyard',
    pets: ['fox', 'frog', 'chick', 'hippo', 'owl'],
    featured: true,
    moves: 25,
    stars: [8000, 16000, 24000],
    goals: [
      { kind: 'ice', target: 18 },
      { kind: 'pet', pet: 'fox', target: 14 },
      { kind: 'pet', pet: 'chick', target: 14 },
    ],
    // 环绕中央 2×2 庭院镂空：上沿 6 + 下沿 4 + 两侧薄冰 4 + 贴院厚冰 4 = 18 格
    iceMap: buildIce(
      [2, 2, 1, 6, 1],
      [5, 5, 2, 5, 1],
      [3, 4, 1, 1, 1],
      [3, 4, 6, 6, 1],
      [3, 4, 2, 2, 2],
      [3, 4, 5, 5, 2]
    ),
  },
  {
    id: 4,
    name: '双层冰霜曲',
    shape: 'hourglass',
    pets: ['fox', 'frog', 'chick', 'owl', 'sheep'],
    moves: 26,
    stars: [9000, 18000, 27000],
    goals: [
      { kind: 'ice', target: 20 },
      { kind: 'pet', pet: 'owl', target: 16 },
    ],
    // 云桥沙漏：上下翼各 6 格薄冰 + 桥腰 8 格厚冰 = 20 格
    iceMap: buildIce([2, 2, 1, 6, 1], [5, 5, 1, 6, 1], [3, 4, 2, 5, 2]),
  },
  {
    id: 5,
    name: '云岛星光宝箱',
    shape: 'clover',
    pets: ['fox', 'frog', 'chick', 'hippo', 'owl', 'sheep'],
    moves: 28,
    stars: [10000, 20000, 30000],
    finale: true,
    goals: [
      { kind: 'ice', target: 24 },
      { kind: 'pet', pet: 'bird', target: 2 },
    ],
    // 四叶云岛：中央 4×4（外 12 薄 + 核 4 厚）+ 四臂各 2 格薄冰 = 24 格
    iceMap: buildIce(
      [2, 5, 2, 5, 1],
      [3, 4, 3, 4, 2],
      [1, 1, 3, 4, 1],
      [6, 6, 3, 4, 1],
      [3, 4, 1, 1, 1],
      [3, 4, 6, 6, 1]
    ),
  },
];

export function getLevelConfig(id) {
  return LEVELS.find((level) => level.id === id) || null;
}
