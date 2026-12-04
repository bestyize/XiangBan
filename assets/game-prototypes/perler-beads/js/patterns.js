// 豆豆工坊 - 标准 29×29 拼豆大方板、拼豆标准色卡与精选精品图纸

export const BOARD_SIZE = 29;

export const BEAD_PALETTE = {
  W: { code: 'A1', name: '奶霜白', hex: '#FFFBF2', dark: '#DDD3C2', light: '#FFFFFF' },
  C: { code: 'A2', name: '黄油米', hex: '#FCE7B2', dark: '#D6B77A', light: '#FFF4D4' },
  Y: { code: 'A3', name: '向日黄', hex: '#F9C74F', dark: '#D19A22', light: '#FFE08A' },
  O: { code: 'B1', name: '暖橘橙', hex: '#F38B3C', dark: '#C46218', light: '#FFB170' },
  A: { code: 'B2', name: '杏桃浅', hex: '#F9B886', dark: '#CF8A58', light: '#FFD6B5' },
  R: { code: 'C1', name: '草莓红', hex: '#E8505B', dark: '#B82E3A', light: '#FF848D' },
  D: { code: 'C2', name: '酒红莓', hex: '#B8334A', dark: '#871E31', light: '#DE5C72' },
  P: { code: 'D1', name: '樱花粉', hex: '#F6A5B8', dark: '#CD788D', light: '#FFC9D6' },
  M: { code: 'D2', name: '蜜桃粉', hex: '#F27D98', dark: '#C75470', light: '#FFA6BB' },
  G: { code: 'E1', name: '嫩芽绿', hex: '#7AC76B', dark: '#529B44', light: '#A5E397' },
  E: { code: 'E2', name: '抹茶绿', hex: '#4E9A62', dark: '#327042', light: '#7BC28E' },
  T: { code: 'E3', name: '薄荷青', hex: '#72C9B7', dark: '#489E8C', light: '#A2E5D7' },
  S: { code: 'F1', name: '晴空蓝', hex: '#74B9EE', dark: '#478BC2', light: '#A6D7FC' },
  B: { code: 'F2', name: '海盐蓝', hex: '#477CC2', dark: '#2D5894', light: '#76A6E6' },
  N: { code: 'F3', name: '星空靛', hex: '#2D3A6E', dark: '#1B244A', light: '#52629E' },
  V: { code: 'G1', name: '香芋紫', hex: '#A98BE0', dark: '#7E60B8', light: '#CCB6F5' },
  L: { code: 'H1', name: '焦糖浅', hex: '#C88D55', dark: '#9B6532', light: '#E3B07E' },
  H: { code: 'H2', name: '可可棕', hex: '#7C4F32', dark: '#54321D', light: '#A37252' },
  K: { code: 'H3', name: '焙茶黑', hex: '#3B2F2F', dark: '#1E1717', light: '#635353' },
  U: { code: 'J1', name: '雾霭灰', hex: '#B6B9C4', dark: '#8A8E9B', light: '#D8DBE3' },
  Z: { code: 'J2', name: '石板灰', hex: '#6F7585', dark: '#4C5160', light: '#989EAD' },
};

const RAW_PATTERNS = [
  // ==================== 封面同款主打 · 暖阳小柯基 (25x22) ====================
  {
    id: 'sunny-corgi',
    name: '暖阳小柯基',
    tag: '封面同款',
    difficulty: 'master',
    story: '封面同款立姿微笑小柯基！粉嫩大耳蜗、红润腮红、蓬松奶油胸毛与俏皮小短尾。',
    grid: [
      '.KKK........KKK..........',
      'KOOKK......KKOOK.........',
      'KOPOKK....KKOPOK.........',
      'KOPPOKK..KKOPPOK.........',
      'KOPPPKKKKKKPPPOK.........',
      '.KOOOPOWWOPOOOK..........',
      '.KOOOOOWWOOOOOK..........',
      'KOOOKKOWWOKKOOOK.........',
      'KOOOKKWWWWKKOOOK.........',
      'KOWMMWWKKWWMMWOK.........',
      'KOWMMWWKKWWMMWOK.....KKK.',
      '.KWWWWKWWKWWWWKKKKKKKOOK.',
      '..KKWWWWWWWWWWOOOOOOOOOK.',
      '...KWWWWWWWWWWOOOOOOOOOK.',
      '...KWWWWWWWWWOOOOOOOOOOK.',
      '...KWWWWWWWWOOOOOOOOOOOK.',
      '....KWWWWWWOOOOOOOOOOOOK.',
      '....KKWWWWWOOOWWWWWOOOOK.',
      '.....KOOOWWOOOKKKKKKWWOK.',
      '.....KWWWK.KWWWK...KWWWK.',
      '.....KWWWK.KWWWK...KWWWK.',
      '......KKK...KKK.....KKK..',
    ],
  },
];

export const PATTERNS = RAW_PATTERNS.map((raw, index) => {
  const height = raw.grid.length;
  const width = raw.grid[0].length;
  if (width > BOARD_SIZE || height > BOARD_SIZE) {
    throw new Error(`Pattern ${raw.id} exceeds standard board size ${BOARD_SIZE}x${BOARD_SIZE}`);
  }

  const cells = [];
  const colorCounts = {};
  let totalBeads = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const row = raw.grid[y];
    if (row.length !== width) {
      throw new Error(`Pattern ${raw.id} row ${y} length mismatch: expected ${width}, got ${row.length}`);
    }
    const parsedRow = [];
    for (let x = 0; x < width; x += 1) {
      const ch = row[x];
      if (ch === '.') {
        parsedRow.push(null);
      } else {
        if (!BEAD_PALETTE[ch]) {
          throw new Error(`Pattern ${raw.id} uses unknown color key "${ch}" at (${x},${y})`);
        }
        parsedRow.push(ch);
        colorCounts[ch] = (colorCounts[ch] || 0) + 1;
        totalBeads += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    cells.push(parsedRow);
  }

  const colors = Object.entries(colorCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([key, count], idx) => ({
      key,
      index: idx + 1,
      count,
      ...BEAD_PALETTE[key],
    }));

  const colorNumberMap = Object.fromEntries(colors.map((c) => [c.key, c.index]));
  const offsetX = Math.floor((BOARD_SIZE - width) / 2);
  const offsetY = Math.floor((BOARD_SIZE - height) / 2);

  return {
    ...raw,
    order: index + 1,
    width,
    height,
    cells,
    colors,
    colorNumberMap,
    totalBeads,
    offsetX,
    offsetY,
    tightBounds: {
      minX,
      maxX,
      minY,
      maxY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
    },
  };
});

export function getPatternById(id) {
  return PATTERNS.find((p) => p.id === id) || PATTERNS[0];
}
