// 豆豆工坊 - 真实 29×29 标准拼豆大方板、离屏 1:1 豆子 Sprite 缓存与热熔物理引擎
import { BEAD_PALETTE, BOARD_SIZE } from './patterns.js';

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function roundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

// 辅助：用 evenodd 在形状内部精准复刻 CSS box-shadow: inset
function drawInsetShadow(ctx, x, y, w, h, cornerR, color, offsetY, blur) {
  ctx.save();
  roundedRectPath(ctx, x, y, w, h, cornerR);
  ctx.clip();

  const pad = blur * 2 + Math.abs(offsetY) + 12;
  ctx.beginPath();
  ctx.rect(x - pad, y - pad, w + pad * 2, h + pad * 2);
  const r = Math.min(cornerR, w / 2, h / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();

  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = offsetY;
  ctx.fillStyle = '#000';
  ctx.fill('evenodd');
  ctx.restore();
}

// =========================================================================
// 离屏单豆 Sprite 缓存：1:1 复刻底部豆盒 (.bead-swatch)，60fps 支持 500+ 颗豆
// =========================================================================
const beadSpriteCache = new Map();

function getCachedBeadSprite(colorInfo, outerR) {
  // 量化半径，既保证任意缩放都极度锐利，又控制缓存条目数
  const qR = Math.max(4, Math.round(outerR * 2) / 2);
  const key = `${colorInfo.hex}_${qR}`;
  const cached = beadSpriteCache.get(key);
  if (cached) return cached;

  if (beadSpriteCache.size > 240) {
    beadSpriteCache.clear();
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pad = Math.ceil(qR * 0.45 + 4);
  const logicalSize = Math.ceil((qR + pad) * 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(logicalSize * dpr);
  canvas.height = Math.round(logicalSize * dpr);

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cx = logicalSize / 2;
  const cy = logicalSize / 2;
  const size = qR * 2;
  const bx = cx - qR;
  const by = cy - qR;

  // 1. 纯正饱和主体 + 与 .bead-swatch 一致的柔和外投影
  ctx.save();
  ctx.shadowColor = 'rgba(68, 42, 22, 0.18)';
  ctx.shadowBlur = Math.max(1.8, qR * 0.28);
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = Math.max(0.9, qR * 0.15);
  ctx.fillStyle = colorInfo.hex;
  roundedRectPath(ctx, bx, by, size, size, qR);
  ctx.fill();
  ctx.restore();

  // 2. 顶部白色内高光 (inset 0 2.5px 3.5px rgba(255,255,255,0.56))
  drawInsetShadow(
    ctx,
    bx,
    by,
    size,
    size,
    qR,
    'rgba(255, 255, 255, 0.56)',
    Math.max(1, qR * 0.15),
    Math.max(1.5, qR * 0.22)
  );

  // 3. 底部柔和暗部内阴影 (inset 0 -3.5px 4.5px rgba(0,0,0,0.22))
  drawInsetShadow(
    ctx,
    bx,
    by,
    size,
    size,
    qR,
    'rgba(0, 0, 0, 0.22)',
    -Math.max(1.2, qR * 0.2),
    Math.max(1.8, qR * 0.27)
  );

  // 4. 纯净内凹乳白圆孔 (10/34 比例)
  const holeR = qR * 0.295;
  if (holeR > 0.75) {
    ctx.fillStyle = 'rgba(255, 252, 245, 0.92)';
    ctx.beginPath();
    ctx.arc(cx, cy, holeR, 0, Math.PI * 2);
    ctx.fill();

    drawInsetShadow(
      ctx,
      cx - holeR,
      cy - holeR,
      holeR * 2,
      holeR * 2,
      holeR,
      'rgba(68, 42, 22, 0.34)',
      Math.max(0.7, holeR * 0.28),
      Math.max(1, holeR * 0.42)
    );
  }

  const entry = { canvas, logicalSize };
  beadSpriteCache.set(key, entry);
  return entry;
}

// =========================================================================
// 单颗拼豆渲染（常规走离屏 Sprite 高速 1:1 绘制，热熔/错豆走实时动态形变）
// =========================================================================
export function drawBead(ctx, cx, cy, cellSize, colorInfo, options = {}) {
  const {
    melt = 0,
    scale = 1,
    alpha = 1,
    wrong = false,
    shakeX = 0,
    neighbors = null,
  } = options;

  const x = cx + shakeX;
  const y = cy;
  const m = Math.max(0, Math.min(1, melt));
  const outerR = cellSize * (0.44 + m * 0.064) * scale;

  // 高速路径：未热熔且正常状态直接贴离屏高保真 Sprite
  if (m <= 0.01 && !wrong) {
    const sprite = getCachedBeadSprite(colorInfo, outerR);
    ctx.save();
    if (alpha < 1) ctx.globalAlpha = alpha;
    const halfDraw = sprite.logicalSize / 2;
    ctx.drawImage(sprite.canvas, x - halfDraw, y - halfDraw, sprite.logicalSize, sprite.logicalSize);
    ctx.restore();
    return;
  }

  const half = cellSize * 0.5 * scale;
  const size = outerR * 2;
  const cornerR = outerR * (1 - m * 0.64);
  const bx = x - outerR;
  const by = y - outerR;

  ctx.save();
  ctx.globalAlpha = alpha;

  // 1. 热熔粘合连接桥
  if (m > 0.16 && neighbors) {
    const bridgeAlpha = Math.min(1, (m - 0.16) / 0.62);
    const bridgeThick = cellSize * (0.48 + m * 0.36) * scale;
    ctx.fillStyle = colorInfo.hex;
    ctx.globalAlpha = alpha * bridgeAlpha * 0.98;
    if (neighbors.right) ctx.fillRect(x, y - bridgeThick / 2, half + 1, bridgeThick);
    if (neighbors.left) ctx.fillRect(x - half - 1, y - bridgeThick / 2, half + 1, bridgeThick);
    if (neighbors.bottom) ctx.fillRect(x - bridgeThick / 2, y, bridgeThick, half + 1);
    if (neighbors.top) ctx.fillRect(x - bridgeThick / 2, y - half - 1, bridgeThick, half + 1);
    ctx.globalAlpha = alpha;
  }

  // 2. 纯色主体
  ctx.save();
  if (m < 0.85) {
    ctx.shadowColor = `rgba(68, 42, 22, ${0.18 * (1 - m * 0.7)})`;
    ctx.shadowBlur = Math.max(2, outerR * 0.28);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(1, outerR * 0.15);
  }
  ctx.fillStyle = colorInfo.hex;
  roundedRectPath(ctx, bx, by, size, size, cornerR);
  ctx.fill();
  ctx.restore();

  // 3. 上下 inset 内阴影
  drawInsetShadow(
    ctx,
    bx,
    by,
    size,
    size,
    cornerR,
    'rgba(255, 255, 255, 0.56)',
    Math.max(1.1, outerR * 0.15),
    Math.max(1.6, outerR * 0.22)
  );
  drawInsetShadow(
    ctx,
    bx,
    by,
    size,
    size,
    cornerR,
    'rgba(0, 0, 0, 0.22)',
    -Math.max(1.3, outerR * 0.2),
    Math.max(2, outerR * 0.27)
  );

  // 4. 收拢中的纯白内凹圆孔
  const holeR = outerR * (0.295 - m * 0.195);
  if (holeR > 0.75) {
    ctx.fillStyle = m > 0.65 ? 'rgba(255, 250, 242, 0.72)' : 'rgba(255, 252, 245, 0.92)';
    ctx.beginPath();
    ctx.arc(x, y, holeR, 0, Math.PI * 2);
    ctx.fill();

    drawInsetShadow(
      ctx,
      x - holeR,
      y - holeR,
      holeR * 2,
      holeR * 2,
      holeR,
      'rgba(68, 42, 22, 0.34)',
      Math.max(0.7, holeR * 0.28),
      Math.max(1, holeR * 0.42)
    );
  }

  // 放错提示虚线圈
  if (wrong) {
    ctx.strokeStyle = '#E04646';
    ctx.lineWidth = Math.max(1.8, cellSize * 0.08);
    ctx.setLineDash([cellSize * 0.16, cellSize * 0.1]);
    ctx.beginPath();
    ctx.arc(x, y, outerR * 0.95, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();
}

// 轻盈透明塑料小圆钉
function drawPlasticPeg(ctx, cx, cy, cellSize, tintHex = null, highlight = false, dimmed = false) {
  const pegR = Math.max(1.35, cellSize * 0.13);
  ctx.save();
  ctx.globalAlpha = dimmed ? 0.32 : 0.9;
  ctx.fillStyle = highlight ? 'rgba(255, 252, 246, 0.96)' : 'rgba(235, 224, 210, 0.86)';
  ctx.beginPath();
  ctx.arc(cx, cy, pegR, 0, Math.PI * 2);
  ctx.fill();
  if (pegR >= 1.8) {
    ctx.strokeStyle = tintHex ? 'rgba(148, 118, 90, 0.22)' : 'rgba(168, 146, 122, 0.28)';
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }
  ctx.restore();
}

// 绘制可爱奶油珊瑚粉迷你小熨斗
function drawCraftIron(ctx, x, y, size, angle, pressing) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const s = pressing ? 0.96 : 1.03;
  ctx.scale(s, s);

  const w = size;
  const h = size * 0.78;

  ctx.fillStyle = pressing ? 'rgba(220, 112, 58, 0.24)' : 'rgba(64, 38, 18, 0.22)';
  ctx.beginPath();
  ctx.ellipse(6, pressing ? 10 : 18, w * 0.54, h * 0.42, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-w * 0.56, 0);
  ctx.bezierCurveTo(-w * 0.35, -h * 0.52, w * 0.24, -h * 0.54, w * 0.52, -h * 0.34);
  ctx.quadraticCurveTo(w * 0.62, 0, w * 0.52, h * 0.34);
  ctx.bezierCurveTo(w * 0.24, h * 0.54, -w * 0.35, h * 0.52, -w * 0.56, 0);
  ctx.closePath();

  const plateGrad = ctx.createLinearGradient(-w * 0.5, -h * 0.4, w * 0.5, h * 0.4);
  plateGrad.addColorStop(0, '#F5DEC0');
  plateGrad.addColorStop(0.5, '#D4B591');
  plateGrad.addColorStop(1, '#A68360');
  ctx.fillStyle = plateGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(104, 70, 40, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-w * 0.46, 0);
  ctx.bezierCurveTo(-w * 0.26, -h * 0.42, w * 0.22, -h * 0.44, w * 0.46, -h * 0.27);
  ctx.quadraticCurveTo(w * 0.54, 0, w * 0.46, h * 0.27);
  ctx.bezierCurveTo(w * 0.22, h * 0.44, -w * 0.26, h * 0.42, -w * 0.46, 0);
  ctx.closePath();

  const bodyGrad = ctx.createLinearGradient(-w * 0.3, -h * 0.4, w * 0.3, h * 0.4);
  bodyGrad.addColorStop(0, '#FFFDF7');
  bodyGrad.addColorStop(0.65, '#F6EAD7');
  bodyGrad.addColorStop(1, '#DFCBB0');
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-w * 0.28, -h * 0.14);
  ctx.quadraticCurveTo(w * 0.1, -h * 0.22, w * 0.38, -h * 0.14);
  ctx.quadraticCurveTo(w * 0.44, 0, w * 0.38, h * 0.14);
  ctx.quadraticCurveTo(w * 0.1, h * 0.22, -w * 0.28, h * 0.14);
  ctx.quadraticCurveTo(-w * 0.36, 0, -w * 0.28, -h * 0.14);
  ctx.closePath();

  const handleGrad = ctx.createLinearGradient(-w * 0.2, -h * 0.16, w * 0.3, h * 0.16);
  handleGrad.addColorStop(0, '#F89B8B');
  handleGrad.addColorStop(0.55, '#EA7569');
  handleGrad.addColorStop(1, '#C95449');
  ctx.fillStyle = handleGrad;
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
  ctx.beginPath();
  ctx.ellipse(w * 0.04, -h * 0.055, w * 0.22, h * 0.042, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#FFF4E2';
  ctx.beginPath();
  ctx.arc(w * 0.04, 0, h * 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#C99B74';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.strokeStyle = '#9A6340';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w * 0.04, 0);
  ctx.lineTo(w * 0.04 - h * 0.06, -h * 0.05);
  ctx.stroke();

  ctx.fillStyle = pressing ? '#FF6A2B' : '#FFB36B';
  ctx.beginPath();
  ctx.arc(-w * 0.22, 0, h * 0.045, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#DFC7AE';
  ctx.lineWidth = Math.max(4, size * 0.055);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(w * 0.51, 0);
  ctx.quadraticCurveTo(w * 0.68, h * 0.08, w * 0.78, h * 0.28);
  ctx.stroke();

  ctx.restore();
}

// 渲染图纸 / 参考图 / 成品缩略图（紧贴图案边界渲染）
export function renderPatternThumbnail(canvas, pattern, options = {}) {
  const {
    placed = null, // 可为 29x29 大板或紧凑图纸网格；null 则按原图纸完整渲染
    melted = false,
    paddingRatio = 0.1,
    showNumbers = false,
    showGrid = false,
    showCoords = false,
    highlightColor = null,
  } = options;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(48, Math.round(rect.width || canvas.width || 160));
  const cssH = Math.max(48, Math.round(rect.height || canvas.height || 160));
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const coordPad = showCoords ? 16 : 0;
  const pad = Math.min(cssW, cssH) * paddingRatio;
  const cellSize = Math.min(
    (cssW - pad * 2 - coordPad) / pattern.width,
    (cssH - pad * 2 - coordPad) / pattern.height
  );
  const boardW = cellSize * pattern.width;
  const boardH = cellSize * pattern.height;
  const ox = coordPad + (cssW - coordPad - boardW) / 2;
  const oy = coordPad + (cssH - coordPad - boardH) / 2;

  if (showGrid) {
    for (let i = 0; i <= pattern.width; i += 1) {
      ctx.strokeStyle = i % 5 === 0 ? 'rgba(146, 114, 84, 0.34)' : 'rgba(156, 126, 96, 0.15)';
      ctx.lineWidth = i % 5 === 0 ? 1 : 0.65;
      ctx.beginPath();
      ctx.moveTo(ox + i * cellSize, oy);
      ctx.lineTo(ox + i * cellSize, oy + boardH);
      ctx.stroke();
    }
    for (let j = 0; j <= pattern.height; j += 1) {
      ctx.strokeStyle = j % 5 === 0 ? 'rgba(146, 114, 84, 0.34)' : 'rgba(156, 126, 96, 0.15)';
      ctx.lineWidth = j % 5 === 0 ? 1 : 0.65;
      ctx.beginPath();
      ctx.moveTo(ox, oy + j * cellSize);
      ctx.lineTo(ox + boardW, oy + j * cellSize);
      ctx.stroke();
    }
  }

  if (showCoords) {
    ctx.save();
    const step = pattern.width > 18 ? 2 : 1;
    ctx.font = `700 ${Math.max(7.5, Math.min(10, Math.round(cellSize * 0.55)))}px ui-rounded, sans-serif`;
    ctx.fillStyle = 'rgba(124, 91, 66, 0.78)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let x = 0; x < pattern.width; x += step) {
      ctx.fillText(String(x + 1), ox + (x + 0.5) * cellSize, oy - 8);
    }
    for (let y = 0; y < pattern.height; y += step) {
      ctx.fillText(String(y + 1), ox - 8, oy + (y + 0.5) * cellSize);
    }
    ctx.restore();
  }

  const isBoardSized = placed && placed.length === BOARD_SIZE;
  const getCell = (x, y) => {
    if (y < 0 || y >= pattern.height || x < 0 || x >= pattern.width) return null;
    if (!placed) return pattern.cells[y][x];
    if (isBoardSized) return placed[y + pattern.offsetY]?.[x + pattern.offsetX] || null;
    return placed[y]?.[x] || null;
  };

  for (let y = 0; y < pattern.height; y += 1) {
    for (let x = 0; x < pattern.width; x += 1) {
      const targetKey = pattern.cells[y][x];
      const key = getCell(x, y);
      const cx = ox + (x + 0.5) * cellSize;
      const cy = oy + (y + 0.5) * cellSize;

      if (!key) {
        if (targetKey && placed) {
          ctx.fillStyle = BEAD_PALETTE[targetKey].hex;
          ctx.globalAlpha = 0.24;
          ctx.beginPath();
          ctx.arc(cx, cy, cellSize * 0.26, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        continue;
      }

      const colorInfo = BEAD_PALETTE[key];
      if (!colorInfo) continue;

      const neighbors = melted
        ? {
            top: Boolean(getCell(x, y - 1)),
            right: Boolean(getCell(x + 1, y)),
            bottom: Boolean(getCell(x, y + 1)),
            left: Boolean(getCell(x - 1, y)),
          }
        : null;

      const dimForHighlight = Boolean(highlightColor && key !== highlightColor);

      drawBead(ctx, cx, cy, cellSize, colorInfo, {
        melt: melted ? 0.94 : 0,
        alpha: dimForHighlight ? 0.26 : 1,
        neighbors,
      });

      if (showNumbers && cellSize >= 12) {
        const num = pattern.colorNumberMap[key];
        const rgb = hexToRgb(colorInfo.hex);
        const lum = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
        ctx.save();
        ctx.font = `800 ${Math.max(7.5, Math.round(cellSize * 0.36))}px ui-rounded, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = lum > 0.62 ? '#3F2816' : '#FFFDF8';
        ctx.fillText(String(num), cx, cy);
        ctx.restore();
      }
    }
  }
}

// 导出 29×29 豆板上实际摆出的任意区域为高清透明底热熔拼豆成品 PNG
export function exportBoardRegionPng(boardPlaced, region, size = 640) {
  const minX = region?.minX ?? 0;
  const maxX = region?.maxX ?? BOARD_SIZE - 1;
  const minY = region?.minY ?? 0;
  const maxY = region?.maxY ?? BOARD_SIZE - 1;
  const w = Math.max(1, maxX - minX + 1);
  const h = Math.max(1, maxY - minY + 1);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const pad = size * 0.09;
  const cellSize = Math.min((size - pad * 2) / w, (size - pad * 2) / h);
  const boardW = cellSize * w;
  const boardH = cellSize * h;
  const ox = (size - boardW) / 2;
  const oy = (size - boardH) / 2;

  const has = (bx, by) =>
    by >= 0 && by < BOARD_SIZE && bx >= 0 && bx < BOARD_SIZE && Boolean(boardPlaced[by]?.[bx]);

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const bx = minX + x;
      const by = minY + y;
      const key = boardPlaced[by]?.[bx];
      if (!key) continue;
      const colorInfo = BEAD_PALETTE[key];
      if (!colorInfo) continue;
      const cx = ox + (x + 0.5) * cellSize;
      const cy = oy + (y + 0.5) * cellSize;
      drawBead(ctx, cx, cy, cellSize, colorInfo, {
        melt: 0.96,
        neighbors: {
          top: has(bx, by - 1),
          right: has(bx + 1, by),
          bottom: has(bx, by + 1),
          left: has(bx - 1, by),
        },
      });
    }
  }

  return canvas.toDataURL('image/png');
}

// 导出高清透明底热熔拼豆成品 PNG
export function exportFinishedPng(pattern, size = 640) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const pad = size * 0.09;
  const cellSize = Math.min(
    (size - pad * 2) / pattern.width,
    (size - pad * 2) / pattern.height
  );
  const boardW = cellSize * pattern.width;
  const boardH = cellSize * pattern.height;
  const ox = (size - boardW) / 2;
  const oy = (size - boardH) / 2;

  const has = (x, y) =>
    y >= 0 && y < pattern.height && x >= 0 && x < pattern.width && Boolean(pattern.cells[y][x]);

  for (let y = 0; y < pattern.height; y += 1) {
    for (let x = 0; x < pattern.width; x += 1) {
      const key = pattern.cells[y][x];
      if (!key) continue;
      const colorInfo = BEAD_PALETTE[key];
      const cx = ox + (x + 0.5) * cellSize;
      const cy = oy + (y + 0.5) * cellSize;
      drawBead(ctx, cx, cy, cellSize, colorInfo, {
        melt: 0.96,
        neighbors: {
          top: has(x, y - 1),
          right: has(x + 1, y),
          bottom: has(x, y + 1),
          left: has(x - 1, y),
        },
      });
    }
  }

  return canvas.toDataURL('image/png');
}

// =========================================================================
// 29×29 标准真实大方板交互画布控制器
// =========================================================================
export class BeadBoardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cssWidth = 360;
    this.cssHeight = 360;
    this.dpr = 1;

    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.baseCellSize = 11;
    this.boardOriginX = 0;
    this.boardOriginY = 0;

    this.popAnims = new Map();
    this.particles = [];
    this.steamParticles = [];
    this.iron = {
      visible: false,
      x: 0,
      y: 0,
      targetX: 0,
      targetY: 0,
      vx: 0,
      vy: 0,
      angle: -0.22,
      pressing: false,
    };
    this.peelProgress = 0;
    this.clock = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.cssWidth = Math.max(200, Math.round(rect.width));
    this.cssHeight = Math.max(200, Math.round(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(this.cssWidth * this.dpr);
    this.canvas.height = Math.round(this.cssHeight * this.dpr);
  }

  computeBaseMetrics() {
    const isNarrow = window.innerWidth < 860;
    const topReserve = isNarrow ? 96 : 92;
    const bottomReserve = isNarrow ? 30 : 24;
    const sideMargin = isNarrow ? 18 : Math.min(this.cssWidth, this.cssHeight) * 0.065;
    const usableW = Math.max(120, this.cssWidth - sideMargin * 2);
    const usableH = Math.max(120, this.cssHeight - topReserve - bottomReserve);
    const baseCellSize = Math.min(usableW / BOARD_SIZE, usableH / BOARD_SIZE);
    const viewCenterX = this.cssWidth / 2;
    const viewCenterY = topReserve + usableH / 2;
    return { baseCellSize, usableW, usableH, topReserve, viewCenterX, viewCenterY };
  }

  computeGeometry() {
    const { baseCellSize, viewCenterX, viewCenterY } = this.computeBaseMetrics();
    this.baseCellSize = baseCellSize;
    const cellSize = baseCellSize * this.zoom;
    const boardW = cellSize * BOARD_SIZE;
    const boardH = cellSize * BOARD_SIZE;
    this.boardOriginX = viewCenterX - boardW / 2 + this.panX;
    this.boardOriginY = viewCenterY - boardH / 2 + this.panY;
    return { cellSize, boardW, boardH, ox: this.boardOriginX, oy: this.boardOriginY };
  }

  // 一键看整块 29×29 标准大方板
  fitWholeBoard() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
  }

  // 智能聚焦到指定矩形区域（默认居中聚焦图纸区，手机上手就能直接点）
  fitToRegion(minX, minY, maxX, maxY, paddingCells = 1.6) {
    const { baseCellSize, usableW, usableH } = this.computeBaseMetrics();
    const spanW = Math.max(5, maxX - minX + 1 + paddingCells * 2);
    const spanH = Math.max(5, maxY - minY + 1 + paddingCells * 2);
    const desiredCell = Math.min(usableW / spanW, usableH / spanH);
    const nextZoom = Math.max(1, Math.min(3.1, desiredCell / baseCellSize));
    this.zoom = nextZoom;

    const cellSize = baseCellSize * this.zoom;
    const regionCenterX = (minX + maxX + 1) / 2;
    const regionCenterY = (minY + maxY + 1) / 2;
    this.panX = (BOARD_SIZE / 2 - regionCenterX) * cellSize;
    this.panY = (BOARD_SIZE / 2 - regionCenterY) * cellSize;
    this.clampPan();
  }

  fitToPattern(pattern) {
    this.fitToRegion(
      pattern.offsetX,
      pattern.offsetY,
      pattern.offsetX + pattern.width - 1,
      pattern.offsetY + pattern.height - 1,
      pattern.width >= 22 ? 0.8 : 1.5
    );
  }

  setZoom(nextZoom, pivotX = this.cssWidth / 2, pivotY = this.cssHeight / 2) {
    const clamped = Math.max(0.85, Math.min(5.0, nextZoom));
    const { viewCenterX, viewCenterY } = this.computeBaseMetrics();
    const factor = clamped / this.zoom;
    this.panX = (this.panX - (pivotX - viewCenterX)) * factor + (pivotX - viewCenterX);
    this.panY = (this.panY - (pivotY - viewCenterY)) * factor + (pivotY - viewCenterY);
    this.zoom = clamped;
    this.clampPan();
  }

  panBy(dx, dy) {
    this.panX += dx;
    this.panY += dy;
    this.clampPan();
  }

  clampPan() {
    const cellSize = this.baseCellSize * this.zoom;
    const boardHalf = (cellSize * BOARD_SIZE) / 2;
    const maxPanX = Math.max(40, boardHalf * 0.92);
    const maxPanY = Math.max(40, boardHalf * 0.92);
    this.panX = Math.max(-maxPanX, Math.min(maxPanX, this.panX));
    this.panY = Math.max(-maxPanY, Math.min(maxPanY, this.panY));
  }

  screenToCell(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const { cellSize, ox, oy } = this.computeGeometry();
    const gx = Math.floor((px - ox) / cellSize);
    const gy = Math.floor((py - oy) / cellSize);
    if (gx < 0 || gy < 0 || gx >= BOARD_SIZE || gy >= BOARD_SIZE) return null;
    return { x: gx, y: gy, px, py };
  }

  screenToLocal(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  cellToLocalCenter(x, y) {
    const { cellSize, ox, oy } = this.computeGeometry();
    return {
      x: ox + (x + 0.5) * cellSize,
      y: oy + (y + 0.5) * cellSize,
      cellSize,
    };
  }

  findDragTarget(clientX, clientY, pattern, colorKey, placed, smartLock, showUnderlay = false) {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const { cellSize, ox, oy, boardW, boardH } = this.computeGeometry();

    const margin = Math.max(cellSize * 0.9, 24);
    if (
      px < ox - margin ||
      px > ox + boardW + margin ||
      py < oy - margin ||
      py > oy + boardH + margin
    ) {
      return null;
    }

    const fx = (px - ox) / cellSize - 0.5;
    const fy = (py - oy) / cellSize - 0.5;
    const baseX = Math.round(fx);
    const baseY = Math.round(fy);

    // 真实纯白大方板模式：吸附指尖正下方最近圆钉（支持在 29×29 任意位置自由摆豆）
    if (!showUnderlay) {
      if (baseX < 0 || baseY < 0 || baseX >= BOARD_SIZE || baseY >= BOARD_SIZE) return null;
      if (placed[baseY][baseX] === colorKey) return null;
      const cx = ox + (baseX + 0.5) * cellSize;
      const cy = oy + (baseY + 0.5) * cellSize;
      return {
        x: baseX,
        y: baseY,
        valid: true,
        snapped: true,
        cx,
        cy,
        screenX: rect.left + cx,
        screenY: rect.top + cy,
      };
    }

    // 垫底图模式：参照居中底图偏移吸附
    const getTargetAt = (gx, gy) => {
      const px0 = gx - pattern.offsetX;
      const py0 = gy - pattern.offsetY;
      if (px0 < 0 || py0 < 0 || px0 >= pattern.width || py0 >= pattern.height) return null;
      return pattern.cells[py0][px0];
    };

    const isEligible = (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= BOARD_SIZE || gy >= BOARD_SIZE) return false;
      const target = getTargetAt(gx, gy);
      const current = placed[gy][gx];
      if (!target) return false;
      if (current === colorKey) return false;
      if (smartLock) return target === colorKey;
      return current !== target;
    };

    let bestMatch = null;
    let bestMatchDist = cellSize * 0.92;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const gx = baseX + dx;
        const gy = baseY + dy;
        if (!isEligible(gx, gy)) continue;
        if (getTargetAt(gx, gy) !== colorKey) continue;
        const cx = ox + (gx + 0.5) * cellSize;
        const cy = oy + (gy + 0.5) * cellSize;
        const dist = Math.hypot(cx - px, cy - py);
        if (dist < bestMatchDist) {
          bestMatchDist = dist;
          bestMatch = { x: gx, y: gy, valid: true, snapped: true, cx, cy };
        }
      }
    }
    if (bestMatch) {
      return {
        ...bestMatch,
        screenX: rect.left + bestMatch.cx,
        screenY: rect.top + bestMatch.cy,
      };
    }

    if (!smartLock && isEligible(baseX, baseY)) {
      const cx = ox + (baseX + 0.5) * cellSize;
      const cy = oy + (baseY + 0.5) * cellSize;
      return {
        x: baseX,
        y: baseY,
        valid: getTargetAt(baseX, baseY) === colorKey,
        snapped: true,
        cx,
        cy,
        screenX: rect.left + cx,
        screenY: rect.top + cy,
      };
    }

    return null;
  }

  focusOnCell(x, y) {
    this.zoom = Math.max(this.zoom, 2.35);
    const { cellSize } = this.computeGeometry();
    this.panX = (BOARD_SIZE / 2 - (x + 0.5)) * cellSize;
    this.panY = (BOARD_SIZE / 2 - (y + 0.5)) * cellSize;
    this.clampPan();
  }

  triggerBeadPop(x, y, colorHex, isWrong = false) {
    this.popAnims.set(`${x},${y}`, { t: 0, wrong: isWrong });
    if (!isWrong) {
      const pos = this.cellToLocalCenter(x, y);
      for (let i = 0; i < 6; i += 1) {
        const ang = (Math.PI * 2 * i) / 6 + Math.random() * 0.5;
        const spd = 28 + Math.random() * 44;
        this.particles.push({
          x: pos.x,
          y: pos.y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 10,
          r: 2.2 + Math.random() * 2.2,
          color: i % 2 === 0 ? '#FFFDF5' : colorHex,
          life: 0,
          maxLife: 0.36 + Math.random() * 0.16,
        });
      }
    }
  }

  spawnSteam(x, y, count = 2) {
    for (let i = 0; i < count; i += 1) {
      this.steamParticles.push({
        x: x + (Math.random() - 0.5) * 44,
        y: y + (Math.random() - 0.5) * 32,
        vx: (Math.random() - 0.5) * 18,
        vy: -24 - Math.random() * 26,
        r: 9 + Math.random() * 14,
        life: 0,
        maxLife: 0.75 + Math.random() * 0.45,
      });
    }
  }

  spawnCelebrationBurst() {
    const colors = ['#F9C74F', '#E8505B', '#72C9B7', '#F6A5B8', '#74B9EE', '#FFFBF2'];
    const cx = this.cssWidth / 2;
    const cy = this.cssHeight / 2;
    for (let i = 0; i < 42; i += 1) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 190;
      this.particles.push({
        x: cx + (Math.random() - 0.5) * 60,
        y: cy + (Math.random() - 0.5) * 60,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 55,
        r: 3.5 + Math.random() * 3.8,
        color: colors[i % colors.length],
        life: 0,
        maxLife: 0.9 + Math.random() * 0.65,
        gravity: 160,
      });
    }
  }

  step(dt) {
    const safeDt = Math.min(dt, 1 / 30);
    this.clock += safeDt;

    for (const [key, anim] of this.popAnims.entries()) {
      anim.t += safeDt;
      if (anim.t > 0.32) this.popAnims.delete(key);
    }

    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.life += safeDt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.gravity) p.vy += p.gravity * safeDt;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.vx *= 0.96;
      p.vy *= 0.96;
    }

    for (let i = this.steamParticles.length - 1; i >= 0; i -= 1) {
      const s = this.steamParticles[i];
      s.life += safeDt;
      if (s.life >= s.maxLife) {
        this.steamParticles.splice(i, 1);
        continue;
      }
      s.x += s.vx * safeDt;
      s.y += s.vy * safeDt;
      s.r += 16 * safeDt;
    }

    if (this.iron.visible) {
      const lerp = 1 - Math.exp(-18 * safeDt);
      const nx = this.iron.x + (this.iron.targetX - this.iron.x) * lerp;
      const ny = this.iron.y + (this.iron.targetY - this.iron.y) * lerp;
      this.iron.vx = (nx - this.iron.x) / Math.max(safeDt, 0.001);
      this.iron.vy = (ny - this.iron.y) / Math.max(safeDt, 0.001);
      this.iron.x = nx;
      this.iron.y = ny;
      const targetAngle = -0.24 + Math.max(-0.22, Math.min(0.22, this.iron.vx * 0.00045));
      this.iron.angle += (targetAngle - this.iron.angle) * lerp;
    }
  }

  // 绘制真实 29×29 标准拼豆大方板（三组卡扣、5 格粗刻度、动态坐标标尺）
  drawStandardPegboard(ctx, ox, oy, boardW, boardH, pad, cellSize, phase) {
    const bx = ox - pad;
    const by = oy - pad;
    const bw = boardW + pad * 2;
    const bh = boardH + pad * 2;
    const r = Math.max(10, Math.min(18, cellSize * 0.65));
    const boardAlpha = phase === 'finished' ? 0.34 : 1;

    ctx.save();
    ctx.globalAlpha = boardAlpha;

    // 柔和木桌投影
    ctx.fillStyle = 'rgba(72, 42, 18, 0.14)';
    roundedRectPath(ctx, bx + 4, by + 9, bw, bh, r);
    ctx.fill();

    // 标准 29×29 大方板：右侧与底部各 3 组真实互锁拼接卡扣
    const tabW = Math.max(5, Math.min(10, pad * 0.42));
    const tabLen = Math.max(14, Math.min(34, boardH * 0.068));
    ctx.fillStyle = 'rgba(246, 239, 229, 0.9)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.lineWidth = 1;
    for (const ratio of [0.2, 0.5, 0.8]) {
      roundedRectPath(ctx, bx + bw - 1.5, by + bh * ratio - tabLen / 2, tabW, tabLen, 3);
      ctx.fill();
      ctx.stroke();

      roundedRectPath(ctx, bx + bw * ratio - tabLen / 2, by + bh - 1.5, tabLen, tabW, 3);
      ctx.fill();
      ctx.stroke();
    }

    // 底部 4px 塑料厚边
    ctx.fillStyle = 'rgba(218, 203, 185, 0.92)';
    roundedRectPath(ctx, bx, by + 4, bw, bh, r);
    ctx.fill();

    // 半透明纯白磨砂树脂板面
    const acrylicGrad = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
    acrylicGrad.addColorStop(0, 'rgba(255, 253, 249, 0.93)');
    acrylicGrad.addColorStop(0.5, 'rgba(249, 243, 234, 0.88)');
    acrylicGrad.addColorStop(1, 'rgba(239, 228, 212, 0.9)');
    ctx.fillStyle = acrylicGrad;
    roundedRectPath(ctx, bx, by, bw, bh, r);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 1.8;
    roundedRectPath(ctx, bx + 0.8, by + 0.8, bw - 1.6, bh - 1.6, r);
    ctx.stroke();

    // 5 格大网格线 + 中心十字轻准星
    for (let i = 1; i < BOARD_SIZE; i += 1) {
      const gx = ox + i * cellSize;
      const isMajor = i % 5 === 0;
      if (!isMajor && cellSize < 14) continue;
      ctx.strokeStyle = isMajor ? 'rgba(150, 120, 92, 0.22)' : 'rgba(176, 152, 128, 0.08)';
      ctx.lineWidth = isMajor ? 1.1 : 0.7;
      ctx.beginPath();
      ctx.moveTo(gx, oy);
      ctx.lineTo(gx, oy + boardH);
      ctx.stroke();
    }
    for (let j = 1; j < BOARD_SIZE; j += 1) {
      const gy = oy + j * cellSize;
      const isMajor = j % 5 === 0;
      if (!isMajor && cellSize < 14) continue;
      ctx.strokeStyle = isMajor ? 'rgba(150, 120, 92, 0.22)' : 'rgba(176, 152, 128, 0.08)';
      ctx.lineWidth = isMajor ? 1.1 : 0.7;
      ctx.beginPath();
      ctx.moveTo(ox, gy);
      ctx.lineTo(ox + boardW, gy);
      ctx.stroke();
    }

    // 边缘动态行列坐标刻度（缩小时显示 1, 5, 10, 15, 20, 25, 29；放大时逐格显示）
    if (phase === 'placing' && pad >= 12) {
      ctx.save();
      const showEvery = cellSize >= 19;
      ctx.font = `700 ${Math.max(8, Math.min(10.5, Math.round(pad * 0.54)))}px ui-rounded, sans-serif`;
      ctx.fillStyle = 'rgba(142, 114, 88, 0.65)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < BOARD_SIZE; i += 1) {
        const num = i + 1;
        if (!showEvery && num !== 1 && num !== BOARD_SIZE && num % 5 !== 0) continue;
        ctx.fillText(String(num), ox + (i + 0.5) * cellSize, oy - pad * 0.48);
        ctx.fillText(String(num), ox - pad * 0.48, oy + (i + 0.5) * cellSize);
      }
      ctx.restore();
    }

    ctx.restore();
  }

  render(state) {
    const {
      pattern,
      placed,
      meltGrid,
      selectedColor,
      phase,
      showUnderlay,
      showNumbers,
      focusCurrentColor,
      cursorCell,
      dragPreview,
      activeRegion, // 熨烫与揭纸覆盖的区域 { minX, maxX, minY, maxY }
    } = state;

    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);

    const { cellSize, boardW, boardH, ox, oy } = this.computeGeometry();
    const pad = Math.max(15, Math.min(26, cellSize * 0.75));

    // 1. 绘制 29×29 标准大方板
    this.drawStandardPegboard(ctx, ox, oy, boardW, boardH, pad, cellSize, phase);

    // 视口裁剪优化：只遍历当前屏幕上可见的格子（放大时极大省性能！）
    const visMinX = Math.max(0, Math.floor((-ox) / cellSize) - 1);
    const visMaxX = Math.min(BOARD_SIZE - 1, Math.ceil((this.cssWidth - ox) / cellSize) + 1);
    const visMinY = Math.max(0, Math.floor((-oy) / cellSize) - 1);
    const visMaxY = Math.min(BOARD_SIZE - 1, Math.ceil((this.cssHeight - oy) / cellSize) + 1);

    const pulse = 0.5 + 0.5 * Math.sin(this.clock * 4.2);

    const getUnderlayTarget = (gx, gy) => {
      const px = gx - pattern.offsetX;
      const py = gy - pattern.offsetY;
      if (px < 0 || py < 0 || px >= pattern.width || py >= pattern.height) return null;
      return pattern.cells[py][px];
    };

    // 2. 绘制空圆钉（默认纯白干净，开「垫底图」时在居中区柔和透出底色和数字）
    if (phase === 'placing') {
      // 开启垫底图时，淡淡框出底图卡片范围，像真的塞了一张 1:1 图纸卡在透明豆板下！
      if (showUnderlay) {
        const ux = ox + pattern.offsetX * cellSize;
        const uy = oy + pattern.offsetY * cellSize;
        const uw = pattern.width * cellSize;
        const uh = pattern.height * cellSize;
        ctx.save();
        ctx.fillStyle = 'rgba(255, 250, 240, 0.42)';
        roundedRectPath(ctx, ux - 4, uy - 4, uw + 8, uh + 8, 8);
        ctx.fill();
        ctx.strokeStyle = 'rgba(180, 146, 110, 0.28)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      for (let y = visMinY; y <= visMaxY; y += 1) {
        for (let x = visMinX; x <= visMaxX; x += 1) {
          if (placed[y][x]) continue;
          const cx = ox + (x + 0.5) * cellSize;
          const cy = oy + (y + 0.5) * cellSize;
          const targetKey = showUnderlay ? getUnderlayTarget(x, y) : null;

          if (!showUnderlay || !targetKey) {
            drawPlasticPeg(ctx, cx, cy, cellSize, null, false, showUnderlay);
            continue;
          }

          const info = BEAD_PALETTE[targetKey];
          const isCurrent = targetKey === selectedColor;
          const dimmed = focusCurrentColor && !isCurrent;

          ctx.save();
          ctx.globalAlpha = dimmed ? 0.12 : isCurrent ? 0.34 + pulse * 0.12 : 0.2;
          ctx.fillStyle = info.hex;
          roundedRectPath(
            ctx,
            cx - cellSize * 0.42,
            cy - cellSize * 0.42,
            cellSize * 0.84,
            cellSize * 0.84,
            cellSize * 0.22
          );
          ctx.fill();
          ctx.restore();

          if (isCurrent) {
            ctx.save();
            ctx.strokeStyle = info.dark;
            ctx.globalAlpha = 0.54 + pulse * 0.32;
            ctx.lineWidth = Math.max(1.4, cellSize * 0.07);
            ctx.beginPath();
            ctx.arc(cx, cy, cellSize * (0.41 + pulse * 0.02), 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          drawPlasticPeg(ctx, cx, cy, cellSize, info.hex, isCurrent, dimmed);

          if (showNumbers && cellSize >= 15 && !dimmed) {
            const num = pattern.colorNumberMap[targetKey];
            ctx.save();
            ctx.font = `800 ${Math.max(9, Math.round(cellSize * 0.34))}px ui-rounded, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = isCurrent ? '#3A2312' : 'rgba(78, 52, 32, 0.72)';
            ctx.lineWidth = 2.4;
            ctx.strokeStyle = 'rgba(255, 252, 245, 0.86)';
            ctx.strokeText(String(num), cx, cy + 0.5);
            ctx.fillText(String(num), cx, cy + 0.5);
            ctx.restore();
          }
        }
      }
    }

    // 键盘焦点框
    if (phase === 'placing' && cursorCell) {
      const cx = ox + cursorCell.x * cellSize;
      const cy = oy + cursorCell.y * cellSize;
      ctx.save();
      ctx.strokeStyle = '#D96B43';
      ctx.lineWidth = 2.2;
      roundedRectPath(ctx, cx + 1.5, cy + 1.5, cellSize - 3, cellSize - 3, 5);
      ctx.stroke();
      ctx.restore();
    }

    // 3. 绘制所有可见的已放拼豆
    const hasPlaced = (gx, gy) =>
      gy >= 0 && gy < BOARD_SIZE && gx >= 0 && gx < BOARD_SIZE && Boolean(placed[gy][gx]);

    for (let y = visMinY; y <= visMaxY; y += 1) {
      for (let x = visMinX; x <= visMaxX; x += 1) {
        const key = placed[y][x];
        if (!key) continue;
        const info = BEAD_PALETTE[key];
        if (!info) continue;

        const cx = ox + (x + 0.5) * cellSize;
        const cy = oy + (y + 0.5) * cellSize;
        const anim = this.popAnims.get(`${x},${y}`);
        let scale = 1;
        let shakeX = 0;
        if (anim) {
          const p = Math.min(1, anim.t / 0.24);
          if (anim.wrong) {
            shakeX = Math.sin(p * Math.PI * 4) * cellSize * 0.11 * (1 - p);
          } else {
            scale = p < 0.55 ? 0.55 + (p / 0.55) * 0.58 : 1.13 - ((p - 0.55) / 0.45) * 0.13;
          }
        }

        const melt = meltGrid ? meltGrid[y][x] : 0;
        const targetKey = showUnderlay ? getUnderlayTarget(x, y) : null;
        const dimmed =
          phase === 'placing' && focusCurrentColor && key !== selectedColor && targetKey !== selectedColor;

        drawBead(ctx, cx, cy, cellSize, info, {
          melt,
          scale,
          alpha: dimmed ? 0.4 : 1,
          wrong: phase === 'placing' && showUnderlay && targetKey !== key,
          shakeX,
          neighbors:
            melt > 0.16
              ? {
                  top: hasPlaced(x, y - 1) && (meltGrid?.[y - 1]?.[x] || 0) > 0.16,
                  right: hasPlaced(x + 1, y) && (meltGrid?.[y]?.[x + 1] || 0) > 0.16,
                  bottom: hasPlaced(x, y + 1) && (meltGrid?.[y + 1]?.[x] || 0) > 0.16,
                  left: hasPlaced(x - 1, y) && (meltGrid?.[y]?.[x - 1] || 0) > 0.16,
                }
              : null,
        });
      }
    }

    // 拖放磁吸预览
    if (phase === 'placing' && dragPreview && BEAD_PALETTE[dragPreview.colorKey]) {
      const info = BEAD_PALETTE[dragPreview.colorKey];
      const cx = ox + (dragPreview.x + 0.5) * cellSize;
      const cy = oy + (dragPreview.y + 0.5) * cellSize;

      ctx.save();
      ctx.fillStyle = dragPreview.valid ? 'rgba(78, 157, 100, 0.22)' : 'rgba(229, 106, 90, 0.22)';
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize * 0.58, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = dragPreview.valid ? '#4E9D64' : '#E04848';
      ctx.lineWidth = Math.max(2, cellSize * 0.085);
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize * 0.52, 0, Math.PI * 2);
      ctx.stroke();

      drawBead(ctx, cx, cy, cellSize, info, { alpha: 0.65, scale: 0.96 });
      ctx.restore();
    }

    // 4. 助烫纸层（精准贴合玩家拼出的作品区域，无论拼在 29×29 的哪个位置）
    if (phase === 'ironing' || phase === 'peeling') {
      const reg = activeRegion || {
        minX: pattern.offsetX,
        maxX: pattern.offsetX + pattern.width - 1,
        minY: pattern.offsetY,
        maxY: pattern.offsetY + pattern.height - 1,
      };
      const rx = ox + reg.minX * cellSize;
      const ry = oy + reg.minY * cellSize;
      const rw = (reg.maxX - reg.minX + 1) * cellSize;
      const rh = (reg.maxY - reg.minY + 1) * cellSize;

      const peel = phase === 'ironing' ? 0 : this.peelProgress;
      const paperMargin = Math.max(18, cellSize * 1.1);
      const px = rx - paperMargin;
      const py = ry - paperMargin;
      const pw = rw + paperMargin * 2;
      const ph = rh + paperMargin * 2;

      ctx.save();
      const diag = pw + ph;
      const cut = diag * (1 - peel * 1.15);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.min(pw, cut), py);
      if (cut > pw) ctx.lineTo(px + pw, py + Math.min(ph, cut - pw));
      if (cut > ph) ctx.lineTo(px + Math.max(0, cut - ph), py + ph);
      ctx.lineTo(px, py + Math.min(ph, cut));
      ctx.closePath();
      ctx.clip();

      const paperGrad = ctx.createLinearGradient(px, py, px + pw, py + ph);
      paperGrad.addColorStop(0, 'rgba(255, 250, 239, 0.64)');
      paperGrad.addColorStop(0.5, 'rgba(251, 243, 226, 0.56)');
      paperGrad.addColorStop(1, 'rgba(244, 232, 209, 0.68)');
      ctx.fillStyle = paperGrad;
      roundedRectPath(ctx, px, py, pw, ph, 12);
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(px + pw * 0.12, py);
      ctx.lineTo(px + pw * 0.88, py + ph);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(186, 158, 124, 0.36)';
      ctx.lineWidth = 1.5;
      roundedRectPath(ctx, px, py, pw, ph, 12);
      ctx.stroke();

      if (phase === 'ironing' && this.iron.visible && this.iron.pressing) {
        const heatGrad = ctx.createRadialGradient(
          this.iron.x,
          this.iron.y,
          6,
          this.iron.x,
          this.iron.y,
          Math.max(54, cellSize * 2.6)
        );
        heatGrad.addColorStop(0, 'rgba(255, 166, 94, 0.28)');
        heatGrad.addColorStop(1, 'rgba(255, 166, 94, 0)');
        ctx.fillStyle = heatGrad;
        ctx.beginPath();
        ctx.arc(this.iron.x, this.iron.y, Math.max(54, cellSize * 2.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      if (peel > 0.02 && peel < 0.96) {
        const foldX = px + pw * (1 - peel);
        const foldY = py + ph * (1 - peel);
        ctx.save();
        ctx.fillStyle = 'rgba(255, 252, 244, 0.88)';
        ctx.shadowColor = 'rgba(92, 58, 28, 0.25)';
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.moveTo(foldX, py + ph);
        ctx.lineTo(px + pw, foldY);
        ctx.lineTo(foldX - 24 * Math.sin(peel * Math.PI), foldY - 24 * Math.sin(peel * Math.PI));
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // 5. 完工缎面闪光扫过
    if (phase === 'finished') {
      const reg = activeRegion || {
        minX: pattern.offsetX,
        maxX: pattern.offsetX + pattern.width - 1,
        minY: pattern.offsetY,
        maxY: pattern.offsetY + pattern.height - 1,
      };
      const rx = ox + reg.minX * cellSize;
      const ry = oy + reg.minY * cellSize;
      const rw = (reg.maxX - reg.minX + 1) * cellSize;
      const rh = (reg.maxY - reg.minY + 1) * cellSize;
      const sweep = ((this.clock * 0.45) % 2.4) - 0.6;
      if (sweep >= 0 && sweep <= 1.2) {
        ctx.save();
        roundedRectPath(ctx, rx, ry, rw, rh, 12);
        ctx.clip();
        const sx = rx + (sweep - 0.2) * (rw + rh);
        const shineGrad = ctx.createLinearGradient(sx - 50, ry, sx + 50, ry + rh);
        shineGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        shineGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.34)');
        shineGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = shineGrad;
        ctx.fillRect(rx, ry, rw, rh);
        ctx.restore();
      }
    }

    // 6. 蒸汽粒子
    for (const s of this.steamParticles) {
      const ratio = s.life / s.maxLife;
      const alpha = Math.sin(ratio * Math.PI) * 0.42;
      ctx.fillStyle = `rgba(255, 252, 246, ${alpha})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 7. 迷你小熨斗
    if (phase === 'ironing' && this.iron.visible) {
      const ironSize = Math.max(92, Math.min(138, cellSize * 3.8));
      drawCraftIron(ctx, this.iron.x, this.iron.y, ironSize, this.iron.angle, this.iron.pressing);
    }

    // 8. 星芒与庆祝礼花
    for (const p of this.particles) {
      const ratio = p.life / p.maxLife;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - ratio);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1 - ratio * 0.45), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}
