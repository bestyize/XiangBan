// 豆豆工坊 - 照片转拼豆图纸转换器（纯浏览器 Canvas API + CIELAB 色彩空间映射）

export const SAMPLE_PHOTOS = [
  { id: 'sunset-cat', name: '落日橘猫', desc: '暖橘圆脸小猫' },
  { id: 'matcha-cup', name: '抹茶圣代', desc: '奶油草莓冰淇淋' },
  { id: 'rainbow-cloud', name: '彩虹云朵', desc: '微笑云与马卡龙彩虹' },
];

const FALLBACK_GRID_KEYS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

// CIE D65 标准白点与线性转化阈值
const D65_XN = 0.95047;
const D65_YN = 1.0;
const D65_ZN = 1.08883;
const LAB_EPSILON = 216 / 24389;
const LAB_KAPPA = 24389 / 27;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function clampByte(value) {
  return value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
}

function srgbChannelToLinear(channel255) {
  const c = clamp(channel255, 0, 255) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function labF(t) {
  return t > LAB_EPSILON ? Math.cbrt(t) : (LAB_KAPPA * t + 16) / 116;
}

/**
 * 将 sRGB (0..255) 转换为 CIELAB (D65)。
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @returns {{ L: number, a: number, b: number }}
 */
export function rgbToLab(r, g, b) {
  const lr = srgbChannelToLinear(r);
  const lg = srgbChannelToLinear(g);
  const lb = srgbChannelToLinear(b);

  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / D65_XN;
  const y = (0.2126729 * lr + 0.7151522 * lg + 0.0721750 * lb) / D65_YN;
  const z = (0.0193339 * lr + 0.1191920 * lg + 0.9503041 * lb) / D65_ZN;

  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);

  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

function parseHexToRgb(hex) {
  if (typeof hex !== 'string') {
    throw new Error(`Invalid hex color: ${String(hex)}`);
  }
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
      throw new Error(`Invalid hex color: ${hex}`);
    }
    return [r, g, b];
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
      throw new Error(`Invalid hex color: ${hex}`);
    }
    return [r, g, b];
  }
  throw new Error(`Invalid hex color: ${hex}`);
}

/**
 * 将十六进制颜色转换为 CIELAB (D65)。
 * @param {string} hex
 * @returns {{ L: number, a: number, b: number }}
 */
export function hexToLab(hex) {
  const [r, g, b] = parseHexToRgb(hex);
  return rgbToLab(r, g, b);
}

/**
 * 计算 CIE76 Delta-E 色彩距离。
 * @param {{ L: number, a: number, b: number }} lab1
 * @param {{ L: number, a: number, b: number }} lab2
 * @returns {number}
 */
export function deltaE(lab1, lab2) {
  const dL = lab1.L - lab2.L;
  const da = lab1.a - lab2.a;
  const db = lab1.b - lab2.b;
  return Math.sqrt(dL * dL + da * da + db * db);
}

/**
 * 从用户上传的 File/Blob 加载 HTMLImageElement，并在加载或失败后自动释放 Object URL。
 * @param {File|Blob} file
 * @returns {Promise<HTMLImageElement>}
 */
export function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('No image file provided'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load image file'));
    };
    img.src = url;
  });
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawSunsetCat(ctx, size) {
  // 统一柔和奶油底色，便于四角泛洪去背景
  ctx.fillStyle = '#FCE7B2';
  ctx.fillRect(0, 0, size, size);

  // 暖阳背景圆环（居于中心不触及四角）
  ctx.fillStyle = '#F9C74F';
  ctx.beginPath();
  ctx.arc(128, 132, 92, 0, Math.PI * 2);
  ctx.fill();

  const outline = '#3B2F2F';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 左耳与右耳外廓
  ctx.fillStyle = '#F38B3C';
  ctx.strokeStyle = outline;
  ctx.lineWidth = 10;

  ctx.beginPath();
  ctx.moveTo(54, 108);
  ctx.lineTo(44, 38);
  ctx.lineTo(104, 68);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(202, 108);
  ctx.lineTo(212, 38);
  ctx.lineTo(152, 68);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 内耳樱花粉
  ctx.fillStyle = '#F6A5B8';
  ctx.beginPath();
  ctx.moveTo(62, 96);
  ctx.lineTo(56, 56);
  ctx.lineTo(94, 74);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(194, 96);
  ctx.lineTo(200, 56);
  ctx.lineTo(162, 74);
  ctx.closePath();
  ctx.fill();

  // 圆脸主体
  ctx.fillStyle = '#F38B3C';
  ctx.beginPath();
  ctx.ellipse(128, 140, 84, 72, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 奶油白下巴与胸口区域
  ctx.fillStyle = '#FFFBF2';
  ctx.beginPath();
  ctx.ellipse(128, 166, 56, 40, 0, 0, Math.PI * 2);
  ctx.fill();

  // 额头虎斑条纹
  ctx.fillStyle = '#C46218';
  drawRoundedRectPath(ctx, 121, 74, 14, 24, 6);
  ctx.fill();
  drawRoundedRectPath(ctx, 97, 80, 12, 20, 6);
  ctx.fill();
  drawRoundedRectPath(ctx, 147, 80, 12, 20, 6);
  ctx.fill();

  // 圆眼 + 高光
  ctx.fillStyle = '#3B2F2F';
  ctx.beginPath();
  ctx.arc(92, 134, 12, 0, Math.PI * 2);
  ctx.arc(164, 134, 12, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#FFFBF2';
  ctx.beginPath();
  ctx.arc(88, 129, 4.5, 0, Math.PI * 2);
  ctx.arc(160, 129, 4.5, 0, Math.PI * 2);
  ctx.fill();

  // 粉嫩腮红
  ctx.fillStyle = '#F27D98';
  ctx.beginPath();
  ctx.ellipse(68, 152, 13, 8, 0, 0, Math.PI * 2);
  ctx.ellipse(188, 152, 13, 8, 0, 0, Math.PI * 2);
  ctx.fill();

  // 小鼻子
  ctx.fillStyle = '#E8505B';
  ctx.beginPath();
  ctx.moveTo(120, 148);
  ctx.lineTo(136, 148);
  ctx.lineTo(128, 158);
  ctx.closePath();
  ctx.fill();

  // 微笑嘴巴
  ctx.strokeStyle = outline;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(120, 162, 8, 0.1 * Math.PI, 0.9 * Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(136, 162, 8, 0.1 * Math.PI, 0.9 * Math.PI);
  ctx.stroke();

  // 胡须
  ctx.beginPath();
  ctx.moveTo(40, 142);
  ctx.lineTo(66, 146);
  ctx.moveTo(38, 158);
  ctx.lineTo(66, 156);
  ctx.moveTo(216, 142);
  ctx.lineTo(190, 146);
  ctx.moveTo(218, 158);
  ctx.lineTo(190, 156);
  ctx.stroke();
}

function drawMatchaCup(ctx, size) {
  // 统一奶霜背景
  ctx.fillStyle = '#FFF3E4';
  ctx.fillRect(0, 0, size, size);

  const outline = '#3B2F2F';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 华夫格威化脆筒插在右侧
  ctx.fillStyle = '#C88D55';
  ctx.strokeStyle = outline;
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(160, 48);
  ctx.lineTo(198, 62);
  ctx.lineTo(176, 118);
  ctx.lineTo(142, 108);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 抹茶冰淇淋球（后层嫩芽绿 + 前层抹茶绿）
  ctx.fillStyle = '#7AC76B';
  ctx.beginPath();
  ctx.arc(100, 114, 44, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#4E9A62';
  ctx.beginPath();
  ctx.arc(150, 112, 44, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 顶部奶油顶盖
  ctx.fillStyle = '#FFFBF2';
  ctx.beginPath();
  ctx.ellipse(126, 86, 44, 30, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 顶上鲜红大草莓
  ctx.fillStyle = '#E8505B';
  ctx.beginPath();
  ctx.moveTo(126, 32);
  ctx.bezierCurveTo(154, 34, 154, 72, 126, 78);
  ctx.bezierCurveTo(98, 72, 98, 34, 126, 32);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 草莓绿叶蒂
  ctx.fillStyle = '#4E9A62';
  ctx.beginPath();
  ctx.moveTo(106, 36);
  ctx.lineTo(126, 42);
  ctx.lineTo(146, 36);
  ctx.lineTo(134, 24);
  ctx.lineTo(126, 32);
  ctx.lineTo(118, 24);
  ctx.closePath();
  ctx.fill();

  // 圣代玻璃杯身（晴空蓝 + 奶油条纹）
  ctx.fillStyle = '#74B9EE';
  ctx.beginPath();
  ctx.moveTo(64, 134);
  ctx.lineTo(192, 134);
  ctx.lineTo(170, 214);
  ctx.lineTo(86, 214);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 杯身装饰樱花粉横条
  ctx.fillStyle = '#F6A5B8';
  ctx.fillRect(77, 150, 102, 16);

  // 杯底托盘
  ctx.fillStyle = '#477CC2';
  drawRoundedRectPath(ctx, 90, 212, 76, 18, 8);
  ctx.fill();
  ctx.stroke();

  // 杯子上的可爱表情
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(106, 184, 7, 0, Math.PI * 2);
  ctx.arc(150, 184, 7, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = outline;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(128, 188, 10, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
}

function drawRainbowCloud(ctx, size) {
  // 清澈天蓝背景
  ctx.fillStyle = '#A6D7FC';
  ctx.fillRect(0, 0, size, size);

  const outline = '#3B2F2F';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 彩虹外圆弧（红、橙、黄、绿、紫）
  const cx = 128;
  const cy = 170;
  const bands = [
    { radius: 102, color: '#E8505B' },
    { radius: 88, color: '#F38B3C' },
    { radius: 74, color: '#F9C74F' },
    { radius: 60, color: '#7AC76B' },
    { radius: 46, color: '#A98BE0' },
  ];

  // 彩虹黑色外描边底弧
  ctx.strokeStyle = outline;
  ctx.lineWidth = 24;
  ctx.beginPath();
  ctx.arc(cx, cy, 102, Math.PI, 0);
  ctx.stroke();

  for (const band of bands) {
    ctx.strokeStyle = band.color;
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.arc(cx, cy, band.radius, Math.PI, 0);
    ctx.stroke();
  }

  // 天蓝遮罩内弧使彩虹下缘干净
  ctx.fillStyle = '#A6D7FC';
  ctx.beginPath();
  ctx.arc(cx, cy, 38, Math.PI, 0);
  ctx.fill();

  // 前景蓬松白色微笑云朵
  const drawCloudPath = () => {
    ctx.beginPath();
    ctx.arc(76, 174, 34, Math.PI * 0.5, Math.PI * 1.65);
    ctx.arc(112, 146, 38, Math.PI * 1.05, Math.PI * 1.9);
    ctx.arc(156, 150, 34, Math.PI * 1.2, Math.PI * 0.15);
    ctx.arc(182, 174, 30, Math.PI * 1.45, Math.PI * 0.5);
    ctx.closePath();
  };

  ctx.fillStyle = '#FFFBF2';
  ctx.strokeStyle = outline;
  ctx.lineWidth = 9;
  drawCloudPath();
  ctx.fill();
  ctx.stroke();

  // 云朵亮黄色小星星点缀
  ctx.fillStyle = '#F9C74F';
  ctx.beginPath();
  ctx.arc(44, 58, 11, 0, Math.PI * 2);
  ctx.arc(214, 66, 9, 0, Math.PI * 2);
  ctx.fill();

  // 云朵大眼睛
  ctx.fillStyle = outline;
  ctx.beginPath();
  ctx.arc(104, 172, 7.5, 0, Math.PI * 2);
  ctx.arc(152, 172, 7.5, 0, Math.PI * 2);
  ctx.fill();

  // 粉嫩腮红
  ctx.fillStyle = '#F6A5B8';
  ctx.beginPath();
  ctx.ellipse(84, 184, 10, 6, 0, 0, Math.PI * 2);
  ctx.ellipse(172, 184, 10, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  // 微笑嘴巴
  ctx.strokeStyle = outline;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(128, 178, 11, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
}

/**
 * 创建 256×256 的预设可爱示例图片 Canvas，便于用户一键测试照片转拼豆功能。
 * @param {'sunset-cat'|'matcha-cup'|'rainbow-cloud'} sampleId
 * @returns {HTMLCanvasElement}
 */
export function generateSampleImage(sampleId) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (sampleId === 'matcha-cup') {
    drawMatchaCup(ctx, size);
  } else if (sampleId === 'rainbow-cloud') {
    drawRainbowCloud(ctx, size);
  } else {
    drawSunsetCat(ctx, size);
  }

  return canvas;
}

function adjustContrastAndSaturation(r, g, b, contrastFactor, satFactor) {
  let nr = contrastFactor * (r - 128) + 128;
  let ng = contrastFactor * (g - 128) + 128;
  let nb = contrastFactor * (b - 128) + 128;

  if (satFactor !== 1) {
    const lum = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
    nr = lum + (nr - lum) * satFactor;
    ng = lum + (ng - lum) * satFactor;
    nb = lum + (nb - lum) * satFactor;
  }

  return [clampByte(nr), clampByte(ng), clampByte(nb)];
}

function findNearestPaletteIndex(lab, paletteLabs) {
  let bestIndex = 0;
  let bestDist = Infinity;
  for (let i = 0; i < paletteLabs.length; i += 1) {
    const d = deltaE(lab, paletteLabs[i]);
    if (d < bestDist) {
      bestDist = d;
      bestIndex = i;
    }
  }
  return bestIndex;
}

/**
 * 将图片转换为拼豆网格图纸数据。
 * @param {HTMLImageElement|HTMLCanvasElement|ImageBitmap} sourceImage
 * @param {object} [options]
 */
export function convertImageToBeadPattern(sourceImage, options = {}) {
  if (!sourceImage) {
    throw new Error('sourceImage is required');
  }

  const paletteInput = Array.isArray(options.palette) ? options.palette : [];
  if (paletteInput.length === 0) {
    throw new Error('options.palette must be a non-empty array');
  }

  const fallbackSize = Math.round(Number(options.gridSize) || 36);
  const gridWidth = clamp(Math.round(Number(options.gridWidth) || fallbackSize), 8, 150);
  const gridHeight = clamp(Math.round(Number(options.gridHeight) || fallbackSize), 8, 150);
  const maxColors = clamp(Math.round(Number(options.maxColors) || 10), 4, 18);
  const contrast = clamp(Number(options.contrast) || 0, -40, 40);
  const saturation = clamp(Number(options.saturation) || 0, -40, 40);
  const removeBg = Boolean(options.removeBg);

  const cropOpts = options.crop || {};
  const zoom = Math.max(1, Number(cropOpts.zoom) || 1);
  const offsetX = clamp(Number(cropOpts.offsetX) || 0, -0.5, 0.5);
  const offsetY = clamp(Number(cropOpts.offsetY) || 0, -0.5, 0.5);

  const sw = sourceImage.naturalWidth || sourceImage.width;
  const sh = sourceImage.naturalHeight || sourceImage.height;
  if (!sw || !sh) {
    throw new Error('sourceImage has invalid dimensions');
  }

  // Step A: 按目标网格宽高比居中裁剪并绘制到 gridWidth × gridHeight 离屏画布
  const targetRatio = gridWidth / gridHeight;
  const srcRatio = sw / sh;
  const baseCropW = srcRatio > targetRatio ? sh * targetRatio : sw;
  const baseCropH = srcRatio > targetRatio ? sh : sw / targetRatio;
  const cropW = baseCropW / zoom;
  const cropH = baseCropH / zoom;
  const maxShiftX = Math.max(0, sw - cropW);
  const maxShiftY = Math.max(0, sh - cropH);
  const sx = clamp(maxShiftX * (0.5 + offsetX), 0, maxShiftX);
  const sy = clamp(maxShiftY * (0.5 + offsetY), 0, maxShiftY);

  const canvas = document.createElement('canvas');
  canvas.width = gridWidth;
  canvas.height = gridHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, gridWidth, gridHeight);
  ctx.drawImage(sourceImage, sx, sy, cropW, cropH, 0, 0, gridWidth, gridHeight);

  const { data } = ctx.getImageData(0, 0, gridWidth, gridHeight);
  const totalCells = gridWidth * gridHeight;

  // Step B: 逐像素应用对比度(-40..40)与饱和度(-40..40)，alpha < 128 记为空 '.'
  const contrastAdj = contrast * 2.55;
  const contrastFactor = (259 * (contrastAdj + 255)) / (255 * (259 - contrastAdj));
  const satFactor = 1 + saturation / 40;

  const isEmpty = new Uint8Array(totalCells);
  const cellLabs = new Array(totalCells);

  for (let i = 0; i < totalCells; i += 1) {
    const p = i * 4;
    const alpha = data[p + 3];
    if (alpha < 128) {
      isEmpty[i] = 1;
      cellLabs[i] = null;
      continue;
    }
    const [r, g, b] = adjustContrastAndSaturation(
      data[p],
      data[p + 1],
      data[p + 2],
      contrastFactor,
      satFactor
    );
    cellLabs[i] = rgbToLab(r, g, b);
  }

  // Step C: 若开启去背景，从 4 个角落单元格出发按 CIELAB deltaE < 24 做 BFS 泛洪消除背景
  if (removeBg) {
    const corners = [
      [0, 0],
      [gridWidth - 1, 0],
      [0, gridHeight - 1],
      [gridWidth - 1, gridHeight - 1],
    ];
    for (const [cx, cy] of corners) {
      const startIdx = cy * gridWidth + cx;
      if (isEmpty[startIdx]) continue;
      const seedLab = cellLabs[startIdx];
      isEmpty[startIdx] = 1;
      const queue = [startIdx];
      let head = 0;
      while (head < queue.length) {
        const idx = queue[head++];
        const x = idx % gridWidth;
        const y = (idx - x) / gridWidth;

        if (x > 0) {
          const n = idx - 1;
          if (!isEmpty[n] && deltaE(cellLabs[n], seedLab) < 24) {
            isEmpty[n] = 1;
            queue.push(n);
          }
        }
        if (x + 1 < gridWidth) {
          const n = idx + 1;
          if (!isEmpty[n] && deltaE(cellLabs[n], seedLab) < 24) {
            isEmpty[n] = 1;
            queue.push(n);
          }
        }
        if (y > 0) {
          const n = idx - gridWidth;
          if (!isEmpty[n] && deltaE(cellLabs[n], seedLab) < 24) {
            isEmpty[n] = 1;
            queue.push(n);
          }
        }
        if (y + 1 < gridHeight) {
          const n = idx + gridWidth;
          if (!isEmpty[n] && deltaE(cellLabs[n], seedLab) < 24) {
            isEmpty[n] = 1;
            queue.push(n);
          }
        }
      }
    }
  }

  // Step D: 将所有非空像素映射到调色板中 CIELAB deltaE 最近的色号
  const paletteLabs = paletteInput.map((entry) => hexToLab(entry.hex));
  const mappedPaletteIdx = new Int32Array(totalCells);
  mappedPaletteIdx.fill(-1);
  const initialCounts = new Int32Array(paletteInput.length);

  for (let i = 0; i < totalCells; i += 1) {
    if (isEmpty[i]) continue;
    const bestIdx = findNearestPaletteIndex(cellLabs[i], paletteLabs);
    mappedPaletteIdx[i] = bestIdx;
    initialCounts[bestIdx] += 1;
  }

  // Step E: 若使用颜色种类超过 maxColors (4..18)，保留频率最高的 maxColors 种并重映射其余像素
  const usedIndices = [];
  for (let i = 0; i < initialCounts.length; i += 1) {
    if (initialCounts[i] > 0) usedIndices.push(i);
  }

  if (usedIndices.length > maxColors) {
    usedIndices.sort((a, b) => initialCounts[b] - initialCounts[a] || a - b);
    const topIndices = usedIndices.slice(0, maxColors);
    const topSet = new Set(topIndices);
    const topLabs = topIndices.map((idx) => paletteLabs[idx]);

    for (let i = 0; i < totalCells; i += 1) {
      if (isEmpty[i]) continue;
      if (!topSet.has(mappedPaletteIdx[i])) {
        const localBest = findNearestPaletteIndex(cellLabs[i], topLabs);
        mappedPaletteIdx[i] = topIndices[localBest];
      }
    }
  }

  // 统计最终各色号使用次数
  const finalCounts = new Int32Array(paletteInput.length);
  let beadCount = 0;
  for (let i = 0; i < totalCells; i += 1) {
    if (isEmpty[i]) continue;
    finalCounts[mappedPaletteIdx[i]] += 1;
    beadCount += 1;
  }

  const activePaletteIndices = [];
  for (let i = 0; i < finalCounts.length; i += 1) {
    if (finalCounts[i] > 0) activePaletteIndices.push(i);
  }
  activePaletteIndices.sort((a, b) => finalCounts[b] - finalCounts[a] || a - b);

  // Step F: 为每种已使用色号分配唯一单字符网格键并构建返回结构
  const usedKeys = new Set(['.']);
  const indexToCharKey = new Map();
  const palette = {};
  const paletteList = [];
  let fallbackCursor = 0;

  for (const pIdx of activePaletteIndices) {
    const entry = paletteInput[pIdx];
    let charKey = '';
    if (
      typeof entry.key === 'string' &&
      entry.key.length === 1 &&
      entry.key !== '.' &&
      !usedKeys.has(entry.key)
    ) {
      charKey = entry.key;
    } else {
      while (
        fallbackCursor < FALLBACK_GRID_KEYS.length &&
        usedKeys.has(FALLBACK_GRID_KEYS[fallbackCursor])
      ) {
        fallbackCursor += 1;
      }
      if (fallbackCursor >= FALLBACK_GRID_KEYS.length) {
        throw new Error('Exhausted unique single-character keys for palette');
      }
      charKey = FALLBACK_GRID_KEYS[fallbackCursor];
      fallbackCursor += 1;
    }
    usedKeys.add(charKey);
    indexToCharKey.set(pIdx, charKey);

    const info = {
      key: charKey,
      code: entry.code ?? charKey,
      name: entry.name ?? entry.code ?? charKey,
      hex: entry.hex,
      count: finalCounts[pIdx],
    };
    palette[charKey] = info;
    paletteList.push(info);
  }

  const grid = [];
  for (let y = 0; y < gridHeight; y += 1) {
    let row = '';
    const rowOffset = y * gridWidth;
    for (let x = 0; x < gridWidth; x += 1) {
      const idx = rowOffset + x;
      row += isEmpty[idx] ? '.' : indexToCharKey.get(mappedPaletteIdx[idx]);
    }
    grid.push(row);
  }

  return {
    width: gridWidth,
    height: gridHeight,
    grid,
    palette,
    paletteList,
    beadCount,
    colorCount: paletteList.length,
  };
}

function isLightHex(hex) {
  const [r, g, b] = parseHexToRgb(hex);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 155;
}

/**
 * 将转换结果渲染为 960×1160 暖色纸张风格的高清拼豆图纸与购物色号清单 PNG DataURL。
 * @param {ReturnType<convertImageToBeadPattern>} patternResult
 * @param {string} [title='照片拼豆图纸']
 * @returns {string}
 */
export function renderBlueprintPng(patternResult, title = '照片拼豆图纸') {
  const width = 960;
  const height = 1160;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const cols = patternResult?.width || patternResult?.grid?.[0]?.length || 24;
  const rows = patternResult?.height || patternResult?.grid?.length || 24;
  const grid = patternResult?.grid || [];
  const palette = patternResult?.palette || {};
  const paletteList = patternResult?.paletteList || [];
  const beadCount = patternResult?.beadCount ?? 0;
  const colorCount = patternResult?.colorCount ?? paletteList.length;

  // 1. 暖色手工纸背景与内框装饰
  ctx.fillStyle = '#FBF6EC';
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = '#E6D9C2';
  ctx.lineWidth = 2;
  drawRoundedRectPath(ctx, 22, 22, width - 44, height - 44, 18);
  ctx.stroke();

  // 2. 顶部标题与规格汇总栏
  ctx.fillStyle = '#3B2F2F';
  ctx.font = 'bold 32px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(String(title || '照片拼豆图纸'), 48, 44);

  ctx.fillStyle = '#7C6A56';
  ctx.font = '600 18px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
  ctx.fillText(
    `尺寸 ${cols} × ${rows}  ·  总豆数 ${beadCount} 颗  ·  色号 ${colorCount} 种`,
    48,
    88
  );

  // 右上角标签徽章
  ctx.fillStyle = '#F2E5CF';
  drawRoundedRectPath(ctx, width - 196, 48, 148, 42, 21);
  ctx.fill();
  ctx.fillStyle = '#8C5E35';
  ctx.font = 'bold 16px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('豆豆工坊图纸', width - 122, 69);

  ctx.strokeStyle = '#E6D9C2';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(48, 126);
  ctx.lineTo(width - 48, 126);
  ctx.stroke();

  // 3. 居中方形拼豆网格区
  const maxBoardSize = 624;
  const cellSize = Math.floor(maxBoardSize / Math.max(cols, rows));
  const gridPixelW = cellSize * cols;
  const gridPixelH = cellSize * rows;
  const gridX = Math.round((width - gridPixelW) / 2);
  const gridY = 166 + Math.round((maxBoardSize - gridPixelH) / 2);

  // 网格底板卡片
  ctx.fillStyle = '#FFFDF9';
  drawRoundedRectPath(ctx, gridX - 8, gridY - 8, gridPixelW + 16, gridPixelH + 16, 10);
  ctx.fill();
  ctx.strokeStyle = '#DFD1B8';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 逐格绘制空位底点或彩色拼豆
  const showCodeInCell = cellSize >= 20;
  const codeFontSize = Math.max(8, Math.floor(cellSize * 0.34));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let y = 0; y < rows; y += 1) {
    const rowStr = grid[y] || '';
    for (let x = 0; x < cols; x += 1) {
      const cx = gridX + x * cellSize + cellSize / 2;
      const cy = gridY + y * cellSize + cellSize / 2;
      const ch = rowStr[x] || '.';

      if (ch === '.' || !palette[ch]) {
        // 空位定位针脚小点
        ctx.fillStyle = '#E4D8C4';
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.5, cellSize * 0.1), 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      const bead = palette[ch];
      const radius = cellSize * 0.42;

      ctx.fillStyle = bead.hex;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(59, 47, 47, 0.28)';
      ctx.lineWidth = 1;
      ctx.stroke();

      if (showCodeInCell) {
        ctx.fillStyle = isLightHex(bead.hex) ? '#3B2F2F' : '#FFFBF2';
        ctx.font = `bold ${codeFontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.fillText(String(bead.code || ch), cx, cy + 0.5);
      } else {
        ctx.fillStyle = '#FBF6EC';
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.4, radius * 0.28), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 常规格线与每 5 格辅助线
  for (let x = 0; x <= cols; x += 1) {
    const px = gridX + x * cellSize;
    const isMajor = x % 5 === 0 || x === cols;
    ctx.strokeStyle = isMajor ? 'rgba(116, 92, 64, 0.58)' : 'rgba(170, 150, 122, 0.25)';
    ctx.lineWidth = isMajor ? 1.5 : 0.75;
    ctx.beginPath();
    ctx.moveTo(px, gridY);
    ctx.lineTo(px, gridY + gridPixelH);
    ctx.stroke();
  }

  for (let y = 0; y <= rows; y += 1) {
    const py = gridY + y * cellSize;
    const isMajor = y % 5 === 0 || y === rows;
    ctx.strokeStyle = isMajor ? 'rgba(116, 92, 64, 0.58)' : 'rgba(170, 150, 122, 0.25)';
    ctx.lineWidth = isMajor ? 1.5 : 0.75;
    ctx.beginPath();
    ctx.moveTo(gridX, py);
    ctx.lineTo(gridX + gridPixelW, py);
    ctx.stroke();
  }

  // 行列坐标编号（大尺寸自动按每 10 格标注防止拥挤）
  const coordStep = Math.max(cols, rows) > 55 ? 10 : 5;
  ctx.fillStyle = '#7C6A56';
  ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, monospace';

  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  for (let x = 1; x <= cols; x += 1) {
    if (x === 1 || x % coordStep === 0) {
      const lx = gridX + (x - 0.5) * cellSize;
      ctx.fillText(String(x), lx, gridY - 12);
    }
  }

  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let y = 1; y <= rows; y += 1) {
    if (y === 1 || y % coordStep === 0) {
      const ly = gridY + (y - 0.5) * cellSize;
      ctx.fillText(String(y), gridX - 14, ly);
    }
  }

  // 4. 底部色号采购清单（色块 + 色号 + 名称 + 颗数）
  const billTop = 816;
  ctx.strokeStyle = '#E6D9C2';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(48, billTop);
  ctx.lineTo(width - 48, billTop);
  ctx.stroke();

  ctx.fillStyle = '#3B2F2F';
  ctx.font = 'bold 20px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('拼豆色号采购清单', 48, billTop + 16);

  ctx.fillStyle = '#8C7A65';
  ctx.font = '500 15px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`共 ${colorCount} 色 · 合计 ${beadCount} 颗`, width - 48, billTop + 19);

  const listStartY = billTop + 54;
  const listWidth = width - 96;
  const numCols = paletteList.length > 18 ? 4 : 3;
  const colGap = 14;
  const rowGap = 10;
  const cardW = (listWidth - colGap * (numCols - 1)) / numCols;
  const cardH = 38;
  const maxRows = Math.floor((height - 46 - listStartY) / (cardH + rowGap));
  const maxCards = numCols * Math.max(1, maxRows);
  const visibleItems = paletteList.slice(0, maxCards);

  for (let i = 0; i < visibleItems.length; i += 1) {
    const item = visibleItems[i];
    const colIdx = i % numCols;
    const rowIdx = Math.floor(i / numCols);
    const x = 48 + colIdx * (cardW + colGap);
    const y = listStartY + rowIdx * (cardH + rowGap);

    ctx.fillStyle = '#FFFDF8';
    drawRoundedRectPath(ctx, x, y, cardW, cardH, 10);
    ctx.fill();
    ctx.strokeStyle = '#E6DAC4';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 色块圆点
    ctx.fillStyle = item.hex;
    ctx.beginPath();
    ctx.arc(x + 20, y + cardH / 2, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(59, 47, 47, 0.25)';
    ctx.stroke();

    // 色号
    ctx.fillStyle = '#3B2F2F';
    ctx.font = 'bold 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(item.code || item.key), x + 40, y + cardH / 2);

    // 颜色名称
    ctx.fillStyle = '#6A5846';
    ctx.font = '500 14px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
    ctx.fillText(String(item.name || ''), x + 78, y + cardH / 2);

    // 颗数统计
    ctx.fillStyle = '#8C5E35';
    ctx.font = 'bold 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${item.count} 颗`, x + cardW - 12, y + cardH / 2);
  }

  // 页脚提示
  ctx.fillStyle = '#A69580';
  ctx.font = '500 12px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText('豆豆工坊 · 照片转拼豆图纸导出（含 5 格定位辅助线与色号清单）', width / 2, height - 30);

  return canvas.toDataURL('image/png');
}
