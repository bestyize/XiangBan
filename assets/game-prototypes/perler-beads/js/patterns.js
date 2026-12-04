// 豆豆工坊 - 50×50 官方图纸加载器、自由拼色卡与自定义图纸规格

export const STAGE_CONFIG = {
  canvasPx: 1280,
  columns: 50,
  rows: 50,
  pitchPx: 24,
  firstPegCenterPx: 52,
  drawSizePx: 32,
  miniBeadMm: 2.6,
};

export const OFFICIAL_LEVEL_META = [
  {
    id: 'strawberry-corgi',
    name: '草莓柯基',
    theme: { accent: '#E6A050', secondary: '#E94350' },
    beadCount: 1389,
    colorCount: 12,
    tag: '双成片 · 50×50',
    subtitle: '柯基与小草莓双挂件，支持独立入墙',
    difficulty: '进阶双拼',
    layoutSrc: './assets/levels/strawberry-corgi/layout.json',
    placedSrc: './assets/levels/strawberry-corgi/placed.png',
    fusedSrc: './assets/levels/strawberry-corgi/fused.png',
  },
  {
    id: 'strawberry-bunny',
    name: '草莓兔',
    theme: { accent: '#F46D8F', secondary: '#97D794' },
    beadCount: 1225,
    colorCount: 7,
    tag: '治愈萌宠 · 50×50',
    subtitle: '怀抱大草莓的软萌垂耳兔',
    difficulty: '经典精致',
    layoutSrc: './assets/levels/strawberry-bunny/layout.json',
    placedSrc: './assets/levels/strawberry-bunny/placed.png',
    fusedSrc: './assets/levels/strawberry-bunny/fused.png',
  },
  {
    id: 'red-rose',
    name: '红玫瑰',
    theme: { accent: '#AE1538', secondary: '#527E51' },
    beadCount: 1250,
    colorCount: 8,
    tag: '复古花艺 · 50×50',
    subtitle: '渐变绯红花瓣与翠绿双叶',
    difficulty: '光影进阶',
    layoutSrc: './assets/levels/red-rose/layout.json',
    placedSrc: './assets/levels/red-rose/placed.png',
    fusedSrc: './assets/levels/red-rose/fused.png',
  },
  {
    id: 'clockwork-puppet',
    name: '鲁班七号主题机关木偶',
    theme: { accent: '#FAB33F', secondary: '#2C6270' },
    beadCount: 1199,
    colorCount: 10,
    tag: '机甲潮玩 · 50×50',
    subtitle: '齿轮草帽与护目镜原创机关偶',
    difficulty: '细节收藏',
    layoutSrc: './assets/levels/clockwork-puppet/layout.json',
    placedSrc: './assets/levels/clockwork-puppet/placed.png',
    fusedSrc: './assets/levels/clockwork-puppet/fused.png',
  },
];

export const FREE_PALETTE = [
  { key: 'A', code: 'C8', name: '草莓红', hex: '#E84545', category: 'warm' },
  { key: 'B', code: 'B5', name: '珊瑚橘', hex: '#F06449', category: 'warm' },
  { key: 'C', code: 'B2', name: '蜜柑橙', hex: '#F49342', category: 'warm' },
  { key: 'D', code: 'A4', name: '向日黄', hex: '#F9C74F', category: 'warm' },
  { key: 'E', code: 'C11', name: '酒红莓', hex: '#B82E4A', category: 'warm' },
  { key: 'F', code: 'G5', name: '焦糖杏', hex: '#D97D54', category: 'warm' },

  { key: 'G', code: 'E2', name: '樱花粉', hex: '#F7A8B8', category: 'pastel' },
  { key: 'H', code: 'A8', name: '蜜桃奶', hex: '#FBD1A2', category: 'pastel' },
  { key: 'I', code: 'A2', name: '奶油黄', hex: '#FFF0C2', category: 'pastel' },
  { key: 'J', code: 'D15', name: '薄荷绿', hex: '#B8E0D2', category: 'pastel' },
  { key: 'K', code: 'D3', name: '晴空蓝', hex: '#A8D5F2', category: 'pastel' },
  { key: 'L', code: 'E6', name: '香芋紫', hex: '#CDB4DB', category: 'pastel' },

  { key: 'M', code: 'F5', name: '抹茶绿', hex: '#4FA867', category: 'cool' },
  { key: 'N', code: 'F9', name: '森林绿', hex: '#2E7D5B', category: 'cool' },
  { key: 'O', code: 'D11', name: '松石青', hex: '#3FA7B8', category: 'cool' },
  { key: 'P', code: 'D7', name: '海盐蓝', hex: '#4A7BD0', category: 'cool' },
  { key: 'Q', code: 'D13', name: '星空靛', hex: '#2E4073', category: 'cool' },
  { key: 'R', code: 'E9', name: '葡萄紫', hex: '#7E5EB8', category: 'cool' },

  { key: 'S', code: 'H1', name: '亮雪白', hex: '#FFFDF6', category: 'neutral' },
  { key: 'T', code: 'H2', name: '奶霜白', hex: '#F2E6D8', category: 'neutral' },
  { key: 'U', code: 'H4', name: '雾霭灰', hex: '#B8BCC8', category: 'neutral' },
  { key: 'V', code: 'G7', name: '饼干棕', hex: '#8C5A3C', category: 'neutral' },
  { key: 'W', code: 'G11', name: '可可棕', hex: '#593327', category: 'neutral' },
  { key: 'X', code: 'H7', name: '焙茶黑', hex: '#2D2524', category: 'neutral' },
];

export const FREE_PALETTE_MAP = Object.fromEntries(FREE_PALETTE.map((entry) => [entry.key, entry]));

export const FREE_PALETTE_CATEGORIES = [
  { id: 'all', label: '全部' },
  { id: 'warm', label: '暖色' },
  { id: 'pastel', label: '粉彩' },
  { id: 'cool', label: '冷色' },
  { id: 'neutral', label: '基础' },
];

export function computeGridBounds(grid) {
  if (!Array.isArray(grid) || grid.length === 0) {
    return { minX: 0, maxX: 0, minY: 0, maxY: 0, column: 0, row: 0, width: 0, height: 0 };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let r = 0; r < grid.length; r += 1) {
    const row = grid[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c += 1) {
      const ch = row[c];
      if (ch && ch !== '.') {
        if (c < minX) minX = c;
        if (c > maxX) maxX = c;
        if (r < minY) minY = r;
        if (r > maxY) maxY = r;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { minX: 0, maxX: 0, minY: 0, maxY: 0, column: 0, row: 0, width: 0, height: 0 };
  }

  return {
    minX,
    maxX,
    minY,
    maxY,
    column: minX,
    row: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

export function computeGridColorCounts(grid) {
  const counts = {};
  if (!Array.isArray(grid)) return counts;

  for (let r = 0; r < grid.length; r += 1) {
    const row = grid[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c += 1) {
      const ch = row[c];
      if (ch && ch !== '.') {
        counts[ch] = (counts[ch] || 0) + 1;
      }
    }
  }
  return counts;
}

export function countGridBeads(grid) {
  let total = 0;
  if (!Array.isArray(grid)) return total;

  for (let r = 0; r < grid.length; r += 1) {
    const row = grid[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c += 1) {
      const ch = row[c];
      if (ch && ch !== '.') {
        total += 1;
      }
    }
  }
  return total;
}

function normalizeGridRows(grid) {
  if (!Array.isArray(grid)) return [];
  return grid.map((row) => {
    if (typeof row === 'string') return row;
    if (Array.isArray(row)) return row.map((cell) => (cell && cell !== '.' ? cell : '.')).join('');
    return '';
  });
}

function normalizePalette(rawPalette, gridCounts) {
  const palette = {};
  const entries = Array.isArray(rawPalette)
    ? rawPalette.map((item) => [item.key, item])
    : Object.entries(rawPalette || {});

  for (const [key, entry] of entries) {
    if (!key || key === '.' || !entry) continue;
    const count = typeof entry.count === 'number' ? entry.count : (gridCounts[key] || 0);
    palette[key] = {
      key,
      code: entry.code || key,
      name: entry.name || key,
      hex: entry.hex,
      count,
    };
  }

  for (const [key, count] of Object.entries(gridCounts)) {
    if (!palette[key] && FREE_PALETTE_MAP[key]) {
      const fallback = FREE_PALETTE_MAP[key];
      palette[key] = {
        key,
        code: fallback.code,
        name: fallback.name,
        hex: fallback.hex,
        count,
      };
    }
  }

  const paletteList = Object.values(palette).sort((a, b) => b.count - a.count);
  return { palette, paletteList };
}

function resolveAssetPath(path) {
  if (!path) return null;
  if (path.startsWith('./assets/') || path.startsWith('http://') || path.startsWith('https://')) {
    return path;
  }
  return `./assets/${path.replace(/^\.?\//, '')}`;
}

let manifestPromiseCache = null;
const levelPromiseCache = new Map();

export async function loadOfficialManifest() {
  if (!manifestPromiseCache) {
    manifestPromiseCache = fetch('./assets/manifest.json')
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Failed to load official manifest: ${res.status} ${res.statusText}`);
        }
        return res.json();
      })
      .catch((err) => {
        manifestPromiseCache = null;
        throw err;
      });
  }
  return manifestPromiseCache;
}

export async function loadOfficialLevel(levelId) {
  const meta = OFFICIAL_LEVEL_META.find((item) => item.id === levelId);
  if (!meta) {
    throw new Error(`Unknown official level: ${levelId}`);
  }

  if (!levelPromiseCache.has(levelId)) {
    const promise = fetch(meta.layoutSrc)
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Failed to load level "${levelId}": ${res.status} ${res.statusText}`);
        }
        return res.json();
      })
      .then((raw) => {
        const grid = normalizeGridRows(raw.grid);
        const columns = raw.columns || (grid[0]?.length ?? STAGE_CONFIG.columns);
        const rows = raw.rows || grid.length || STAGE_CONFIG.rows;
        const gridCounts = computeGridColorCounts(grid);
        const { palette, paletteList } = normalizePalette(raw.palette, gridCounts);
        const beadCount = typeof raw.beadCount === 'number' ? raw.beadCount : countGridBeads(grid);
        const bounds = computeGridBounds(grid);

        const pieces = Array.isArray(raw.pieces) && raw.pieces.length > 0
          ? raw.pieces.map((piece) => {
              const normalizedPiece = { ...piece };
              if (piece.sprite?.path) {
                const resolved = resolveAssetPath(piece.sprite.path);
                normalizedPiece.sprite = {
                  ...piece.sprite,
                  path: resolved,
                  src: resolved,
                };
              }
              return normalizedPiece;
            })
          : [{ id: 'main', name: meta.name, beadCount, bounds }];

        return {
          id: raw.id || meta.id,
          name: meta.name || raw.name,
          source: 'official',
          columns,
          rows,
          grid,
          palette,
          paletteList,
          beadCount,
          colorCount: paletteList.length,
          bounds,
          theme: meta.theme,
          placedSrc: meta.placedSrc,
          fusedSrc: meta.fusedSrc,
          pieces,
          subtitle: meta.subtitle,
          tag: meta.tag,
          difficulty: meta.difficulty,
        };
      })
      .catch((err) => {
        levelPromiseCache.delete(levelId);
        throw err;
      });

    levelPromiseCache.set(levelId, promise);
  }

  return levelPromiseCache.get(levelId);
}

export async function loadAllOfficialLevels() {
  return Promise.all(OFFICIAL_LEVEL_META.map((meta) => loadOfficialLevel(meta.id)));
}

export function createCustomPattern({ id, name, source = 'photo', width, height, grid, palette, theme }) {
  const normalizedGrid = normalizeGridRows(grid);
  const columns = width || (normalizedGrid[0]?.length ?? 0);
  const rows = height || normalizedGrid.length;
  const gridCounts = computeGridColorCounts(normalizedGrid);
  const { palette: normalizedPalette, paletteList } = normalizePalette(palette, gridCounts);
  const beadCount = countGridBeads(normalizedGrid);
  const bounds = computeGridBounds(normalizedGrid);
  const patternName = name || '自定义图纸';

  return {
    id: id || `custom-${Date.now()}`,
    name: patternName,
    source,
    columns,
    rows,
    grid: normalizedGrid,
    palette: normalizedPalette,
    paletteList,
    beadCount,
    colorCount: paletteList.length,
    bounds,
    theme: theme || { accent: '#E85D75', secondary: '#5E8C6A' },
    placedSrc: null,
    fusedSrc: null,
    pieces: [{ id: 'main', name: patternName, beadCount, bounds }],
    subtitle: source === 'photo' ? '照片像素化 · 自定义图纸' : '自由创作图纸',
    tag: `${columns}×${rows}`,
    difficulty: '自定义',
  };
}
