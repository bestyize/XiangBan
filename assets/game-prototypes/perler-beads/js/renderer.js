// 豆豆工坊核心画布渲染引擎（支持 50×50 官方迷你豆板 / 照片拼豆板 / 无限格自由拼稀疏画布）
// 严格遵循 perler-beads-assets/README.md 坐标规范与 soft-rim 贴图乘色规范：
//   基准画布 1280×1280，pitch = 24，首个钉位中心 (52, 52)，单豆绘制 32×32（bead.png 乘色 + bead-highlight.png 白色柔光）

const OFFICIAL_STAGE = {
  canvasPx: 1280,
  columns: 50,
  rows: 50,
  pitchPx: 24,
  firstPegCenterPx: 52,
  drawSizePx: 32,
};

const SPRITE_SIZE = 64;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

// 共享资源单例（只加载一次）
const sharedAssets = {
  loaded: false,
  loadingPromise: null,
  beadBase: null,
  beadHighlight: null,
  fusedCell: null,
  pegboard50: null,
  levelImages: new Map(), // src -> HTMLImageElement
};

export function preloadSharedSprites() {
  if (sharedAssets.loaded) return Promise.resolve(sharedAssets);
  if (sharedAssets.loadingPromise) return sharedAssets.loadingPromise;
  sharedAssets.loadingPromise = Promise.all([
    loadImage('./assets/shared/beads/soft-rim/bead.png'),
    loadImage('./assets/shared/beads/soft-rim/bead-highlight.png'),
    loadImage('./assets/shared/beads/soft-rim/fused-cell.png'),
    loadImage('./assets/shared/workbench/pegboard.webp'),
  ]).then(([beadBase, beadHighlight, fusedCell, pegboard50]) => {
    sharedAssets.beadBase = beadBase;
    sharedAssets.beadHighlight = beadHighlight;
    sharedAssets.fusedCell = fusedCell;
    sharedAssets.pegboard50 = pegboard50;
    sharedAssets.loaded = true;
    beadSpriteCache.clear();
    fusedSpriteCache.clear();
    return sharedAssets;
  });
  return sharedAssets.loadingPromise;
}

async function getLevelImage(src) {
  if (!src) return null;
  if (sharedAssets.levelImages.has(src)) return sharedAssets.levelImages.get(src);
  const img = await loadImage(src);
  if (img) sharedAssets.levelImages.set(src, img);
  return img;
}

const beadSpriteCache = new Map();
const fusedSpriteCache = new Map();

function getBeadSprite(hex) {
  const key = (hex || '#E66858').toUpperCase();
  if (beadSpriteCache.has(key)) return beadSpriteCache.get(key);

  const c = document.createElement('canvas');
  c.width = SPRITE_SIZE;
  c.height = SPRITE_SIZE;
  const g = c.getContext('2d');

  if (sharedAssets.beadBase) {
    // 1. 先绘制正视圆豆基底，用 hex 乘色，再保留原透明遮罩与圆孔
    g.drawImage(sharedAssets.beadBase, 0, 0, SPRITE_SIZE, SPRITE_SIZE);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = key;
    g.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(sharedAssets.beadBase, 0, 0, SPRITE_SIZE, SPRITE_SIZE);
    // 2. 常规 Alpha 叠加纯白柔光高光层
    if (sharedAssets.beadHighlight) {
      g.globalCompositeOperation = 'source-over';
      g.drawImage(sharedAssets.beadHighlight, 0, 0, SPRITE_SIZE, SPRITE_SIZE);
    }
  } else {
    // 贴图未就绪时的 1:1 柔和兜底绘制（无重阴影、与色盘同款）
    const cx = SPRITE_SIZE / 2;
    const cy = SPRITE_SIZE / 2;
    const outerR = SPRITE_SIZE * 0.36;
    const innerR = SPRITE_SIZE * 0.135;

    g.save();
    g.beginPath();
    g.arc(cx, cy, outerR, 0, Math.PI * 2);
    g.arc(cx, cy, innerR, 0, Math.PI * 2, true);
    g.fillStyle = key;
    g.fill('evenodd');

    g.clip('evenodd');
    const topGrad = g.createLinearGradient(0, cy - outerR, 0, cy + outerR);
    topGrad.addColorStop(0, 'rgba(255,255,255,0.42)');
    topGrad.addColorStop(0.35, 'rgba(255,255,255,0.06)');
    topGrad.addColorStop(0.75, 'rgba(42,20,10,0.0)');
    topGrad.addColorStop(1, 'rgba(42,20,10,0.22)');
    g.fillStyle = topGrad;
    g.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
    g.restore();

    g.beginPath();
    g.arc(cx, cy, innerR, 0, Math.PI * 2);
    g.strokeStyle = 'rgba(42,20,10,0.16)';
    g.lineWidth = 1.4;
    g.stroke();
  }

  beadSpriteCache.set(key, c);
  return c;
}

function getFusedSprite(hex) {
  const key = (hex || '#E66858').toUpperCase();
  if (fusedSpriteCache.has(key)) return fusedSpriteCache.get(key);

  const c = document.createElement('canvas');
  c.width = SPRITE_SIZE;
  c.height = SPRITE_SIZE;
  const g = c.getContext('2d');

  if (sharedAssets.fusedCell) {
    g.drawImage(sharedAssets.fusedCell, 0, 0, SPRITE_SIZE, SPRITE_SIZE);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = key;
    g.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(sharedAssets.fusedCell, 0, 0, SPRITE_SIZE, SPRITE_SIZE);
  } else {
    const pad = SPRITE_SIZE * 0.11;
    const size = SPRITE_SIZE - pad * 2;
    g.fillStyle = key;
    roundRectPath(g, pad, pad, size, size, size * 0.14);
    g.fill();
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.arc(SPRITE_SIZE / 2, SPRITE_SIZE / 2, SPRITE_SIZE * 0.055, 0, Math.PI * 2);
    g.fill();
  }

  fusedSpriteCache.set(key, c);
  return c;
}

export class BeadBoardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = 390;
    this.height = 500;

    // 场景模式：'official' (50x50 官方图) | 'photo' (N×N 照片图) | 'coop' (50x50/N×N 双人合拼) | 'free' (无限格自由拼)
    this.mode = 'official';
    this.pattern = null;
    this.paletteMap = {}; // colorKey -> { key, name, hex }
    this.placed = new Map(); // "col,row" -> colorKey
    this.heat = new Map(); // "col,row" -> 0..1

    // 固定棋盘几何（非自由拼时有效）
    this.columns = 50;
    this.rows = 50;
    this.pitch = 24;
    this.firstCenter = 52;
    this.boardWorldW = 1280;
    this.boardWorldH = 1280;
    this.drawSize = 32;

    // 自由拼专属状态
    this.symmetry = false;
    this.showGridCoords = true;

    // 相机（以世界坐标中心与缩放比表示）
    this.camera = {
      centerX: 640,
      centerY: 640,
      zoom: 0.3,
      targetCenterX: 640,
      targetCenterY: 640,
      targetZoom: 0.3,
      animating: false,
    };

    // 显示选项
    this.showUnderlay = false;
    this.underlayAlpha = 0; // 平滑动画 0..1
    this.focusColorKey = null; // 只高亮当前选色
    this.selectedColorKey = null;
    this.viewPreset = 'focus'; // 'overview' | 'focus'
    this.highlightCell = null; // { col, row, until }

    // 镊子拖豆浮空预览
    this.dragPreview = null; // { clientX, clientY, hex, colorKey, snapCell: {col,row}|null, isMatch }

    // 多人搭子实时光标与气泡（2-8 人合拼，闲置 6 秒自动淡出防遮挡）
    this.partnerCursors = new Map(); // id -> { id, col, row, name, color, updatedAt }
    this.stickers = []; // { col, row, text, color, born, life }

    // 熨烫 & 揭纸阶段
    this.stage = 'placing'; // 'placing' | 'ironing' | 'peeling' | 'complete'
    this.paperAlpha = 0;
    this.peelProgress = 0;
    this.iron = {
      active: false,
      worldX: 640,
      worldY: 640,
      vx: 0,
      vy: 0,
      angle: -0.22,
      autoSweeping: false,
      autoPhase: 0,
    };

    // 动效粒子（落豆弹跳、蒸汽、闪星）
    this.pops = new Map(); // "col,row" -> { scale, vel }
    this.steam = [];
    this.sparkles = [];

    // 当前关卡的官方 placed / fused 图层
    this.officialPlacedImg = null;
    this.officialFusedImg = null;

    this.resize();
    preloadSharedSprites().then(() => {
      this.needsSpriteRefresh = true;
    });
  }

  resize() {
    const rect = this.canvas.parentElement?.getBoundingClientRect() || this.canvas.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width || window.innerWidth));
    const h = Math.max(240, Math.round(rect.height || window.innerHeight * 0.6));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = w;
    this.height = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
  }

  async configureSession({ mode, pattern = null, paletteMap = {}, placedMap = null, symmetry = false, showUnderlay = false }) {
    this.mode = mode;
    this.pattern = pattern;
    this.paletteMap = paletteMap || (pattern?.palette || {});
    this.placed = placedMap instanceof Map ? placedMap : new Map();
    this.heat = new Map();
    this.symmetry = Boolean(symmetry);
    this.showUnderlay = Boolean(showUnderlay);
    this.underlayAlpha = this.showUnderlay ? 1 : 0;
    this.focusColorKey = null;
    this.highlightCell = null;
    this.dragPreview = null;
    this.partnerCursors.clear();
    this.stickers = [];
    this.stage = 'placing';
    this.paperAlpha = 0;
    this.peelProgress = 0;
    this.iron.active = false;
    this.iron.autoSweeping = false;
    this.steam = [];
    this.sparkles = [];
    this.pops.clear();
    this.officialPlacedImg = null;
    this.officialFusedImg = null;

    if (mode === 'free') {
      this.columns = Infinity;
      this.rows = Infinity;
      this.pitch = 24;
      this.firstCenter = 0;
      this.drawSize = 32;
      this.boardWorldW = 0;
      this.boardWorldH = 0;
      this.fitToContent(false);
    } else if (pattern && pattern.source === 'official' && pattern.columns === 50 && pattern.rows === 50) {
      this.columns = OFFICIAL_STAGE.columns;
      this.rows = OFFICIAL_STAGE.rows;
      this.pitch = OFFICIAL_STAGE.pitchPx;
      this.firstCenter = OFFICIAL_STAGE.firstPegCenterPx;
      this.drawSize = OFFICIAL_STAGE.drawSizePx;
      this.boardWorldW = OFFICIAL_STAGE.canvasPx;
      this.boardWorldH = OFFICIAL_STAGE.canvasPx;
      this.fitOverview(false);
      // 预加载官方 placed / fused 图层
      Promise.all([
        getLevelImage(pattern.placedSrc),
        getLevelImage(pattern.fusedSrc),
      ]).then(([placedImg, fusedImg]) => {
        if (this.pattern?.id === pattern.id) {
          this.officialPlacedImg = placedImg;
          this.officialFusedImg = fusedImg;
        }
      });
    } else {
      const cols = Math.max(8, pattern?.columns || 24);
      const rows = Math.max(8, pattern?.rows || 24);
      this.columns = cols;
      this.rows = rows;
      this.pitch = 24;
      this.firstCenter = 48;
      this.drawSize = 32;
      this.boardWorldW = this.firstCenter * 2 + (cols - 1) * this.pitch;
      this.boardWorldH = this.firstCenter * 2 + (rows - 1) * this.pitch;
      this.fitOverview(false);
    }
  }

  getCellWorldCenter(col, row) {
    if (this.mode === 'free') {
      return { x: col * this.pitch, y: row * this.pitch };
    }
    return {
      x: this.firstCenter + col * this.pitch,
      y: this.firstCenter + row * this.pitch,
    };
  }

  worldToScreen(wx, wy) {
    return {
      x: (wx - this.camera.centerX) * this.camera.zoom + this.width / 2,
      y: (wy - this.camera.centerY) * this.camera.zoom + this.height / 2,
    };
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.width / 2) / this.camera.zoom + this.camera.centerX,
      y: (sy - this.height / 2) / this.camera.zoom + this.camera.centerY,
    };
  }

  clientToCanvas(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }

  screenToCell(sx, sy) {
    const w = this.screenToWorld(sx, sy);
    const col = this.mode === 'free'
      ? Math.round(w.x / this.pitch)
      : Math.round((w.x - this.firstCenter) / this.pitch);
    const row = this.mode === 'free'
      ? Math.round(w.y / this.pitch)
      : Math.round((w.y - this.firstCenter) / this.pitch);

    if (this.mode !== 'free') {
      if (col < 0 || col >= this.columns || row < 0 || row >= this.rows) return null;
    }
    return { col, row };
  }

  clientToCell(clientX, clientY, liftPx = 0) {
    const pt = this.clientToCanvas(clientX, clientY - liftPx);
    return this.screenToCell(pt.x, pt.y);
  }

  getMinMaxZoom() {
    if (this.mode === 'free') {
      return { min: 0.28, max: 3.4 };
    }
    const fitScale = Math.min(
      (this.width - 24) / Math.max(1, this.boardWorldW),
      (this.height - 96) / Math.max(1, this.boardWorldH)
    );
    return {
      min: Math.max(0.18, fitScale * 0.82),
      max: Math.max(2.6, fitScale * 8.5),
    };
  }

  setCameraTarget(centerX, centerY, zoom, animate = true) {
    const { min, max } = this.getMinMaxZoom();
    const z = clamp(zoom, min, max);
    if (!animate) {
      this.camera.centerX = centerX;
      this.camera.centerY = centerY;
      this.camera.zoom = z;
      this.camera.targetCenterX = centerX;
      this.camera.targetCenterY = centerY;
      this.camera.targetZoom = z;
      this.camera.animating = false;
    } else {
      this.camera.targetCenterX = centerX;
      this.camera.targetCenterY = centerY;
      this.camera.targetZoom = z;
      this.camera.animating = true;
    }
  }

  fitOverview(animate = true) {
    if (this.mode === 'free') {
      this.fitToContent(animate);
      return;
    }
    const padX = 26;
    const padTop = 76;
    const padBottom = 56;
    const availW = Math.max(180, this.width - padX * 2);
    const availH = Math.max(180, this.height - padTop - padBottom);
    const z = Math.min(availW / this.boardWorldW, availH / this.boardWorldH);
    const centerYOffset = (padTop - padBottom) / (2 * z);
    this.viewPreset = 'overview';
    this.setCameraTarget(this.boardWorldW / 2, this.boardWorldH / 2 - centerYOffset, z, animate);
  }

  focusWorkArea(animate = true) {
    if (this.mode === 'free') {
      this.fitToContent(animate);
      return;
    }
    // 50×50 图案聚焦时放大到舒适单指摆豆倍率（约显示 18~22 格宽度）
    const targetSpanCols = this.columns >= 40 ? 20 : Math.min(this.columns, 16);
    const targetWorldSpan = targetSpanCols * this.pitch;
    const z = Math.min((this.width - 32) / targetWorldSpan, (this.height - 140) / targetWorldSpan);
    let cx = this.boardWorldW / 2;
    let cy = this.boardWorldH / 2;
    if (this.pattern?.bounds) {
      const b = this.pattern.bounds;
      const midCol = (b.minX + b.maxX) / 2;
      const midRow = (b.minY + b.maxY) / 2;
      const c = this.getCellWorldCenter(midCol, midRow);
      cx = c.x;
      cy = c.y;
    }
    this.viewPreset = 'focus';
    this.setCameraTarget(cx, cy, z, animate);
  }

  fitToContent(animate = true) {
    if (this.mode !== 'free') {
      this.fitOverview(animate);
      return;
    }
    if (this.placed.size === 0) {
      // 自由拼空板时舒适显示约 17×17 格，居中在原点 (0, 0)
      const z = Math.min((this.width - 32) / (17 * this.pitch), (this.height - 140) / (17 * this.pitch));
      this.setCameraTarget(0, 0, clamp(z, 0.75, 1.45), animate);
      return;
    }
    const b = this.getPlacedBounds();
    const spanW = Math.max(12, b.width + 4) * this.pitch;
    const spanH = Math.max(12, b.height + 4) * this.pitch;
    const z = Math.min((this.width - 40) / spanW, (this.height - 140) / spanH);
    const cx = ((b.minX + b.maxX) / 2) * this.pitch;
    const cy = ((b.minY + b.maxY) / 2) * this.pitch;
    this.setCameraTarget(cx, cy, z, animate);
  }

  panByScreenDelta(dx, dy) {
    this.camera.animating = false;
    this.camera.centerX -= dx / this.camera.zoom;
    this.camera.centerY -= dy / this.camera.zoom;
    if (this.mode !== 'free') {
      const margin = this.pitch * 8;
      this.camera.centerX = clamp(this.camera.centerX, -margin, this.boardWorldW + margin);
      this.camera.centerY = clamp(this.camera.centerY, -margin, this.boardWorldH + margin);
    }
    this.camera.targetCenterX = this.camera.centerX;
    this.camera.targetCenterY = this.camera.centerY;
  }

  zoomAtScreenPoint(factor, sx, sy) {
    this.camera.animating = false;
    const before = this.screenToWorld(sx, sy);
    const { min, max } = this.getMinMaxZoom();
    this.camera.zoom = clamp(this.camera.zoom * factor, min, max);
    const after = this.screenToWorld(sx, sy);
    this.camera.centerX += before.x - after.x;
    this.camera.centerY += before.y - after.y;
    this.camera.targetCenterX = this.camera.centerX;
    this.camera.targetCenterY = this.camera.centerY;
    this.camera.targetZoom = this.camera.zoom;
  }

  panToCell(col, row, minZoomCells = 18) {
    const center = this.getCellWorldCenter(col, row);
    const desiredZoom = Math.max(
      this.camera.zoom,
      Math.min((this.width - 40) / (minZoomCells * this.pitch), 1.65)
    );
    this.highlightCell = { col, row, until: performance.now() + 2600 };
    this.setCameraTarget(center.x, center.y, desiredZoom, true);
  }

  getPlacedBounds() {
    if (this.placed.size === 0) {
      return { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, height: 0 };
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const key of this.placed.keys()) {
      const [c, r] = key.split(',').map(Number);
      if (c < minX) minX = c;
      if (c > maxX) maxX = c;
      if (r < minY) minY = r;
      if (r > maxY) maxY = r;
    }
    return {
      minX,
      maxX,
      minY,
      maxY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
    };
  }

  triggerBeadPop(col, row) {
    this.pops.set(`${col},${row}`, { scale: 0.45, vel: 8.5 });
  }

  spawnFloatingSticker(col, row, text, color = '#4B8FD9') {
    this.stickers.push({
      col,
      row,
      text,
      color,
      born: performance.now(),
      life: 2600,
    });
  }

  setDragPreview(preview) {
    this.dragPreview = preview;
  }

  setPartnerCursor(cursor) {
    if (!cursor) {
      this.partnerCursors.clear();
      return;
    }
    const id = cursor.id || cursor.name || 'peer';
    this.partnerCursors.set(id, {
      ...cursor,
      id,
      updatedAt: cursor.updatedAt || performance.now(),
    });
  }

  removePartnerCursor(id) {
    this.partnerCursors.delete(id);
  }

  setPartnerCursorsList(list) {
    this.partnerCursors.clear();
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (item && typeof item.col === 'number' && typeof item.row === 'number') {
        this.partnerCursors.set(item.id || item.name || 'peer', item);
      }
    }
  }

  enterIroning() {
    this.stage = 'ironing';
    this.peelProgress = 0;
    this.heat.clear();
    for (const key of this.placed.keys()) {
      this.heat.set(key, 0);
    }
    const b = this.getPlacedBounds();
    const mid = this.getCellWorldCenter(
      (b.minX + b.maxX) / 2 || 0,
      (b.minY + b.maxY) / 2 || 0
    );
    this.iron.worldX = mid.x;
    this.iron.worldY = mid.y;
    this.iron.active = false;
    this.iron.autoSweeping = false;
    this.iron.autoPhase = 0;

    // 熨烫时把作品舒适框进视口中央
    if (this.placed.size > 0) {
      const spanW = Math.max(10, b.width + 6) * this.pitch;
      const spanH = Math.max(10, b.height + 6) * this.pitch;
      const z = Math.min((this.width - 48) / spanW, (this.height - 150) / spanH);
      this.setCameraTarget(mid.x, mid.y, z, true);
    }
  }

  cancelIroning() {
    this.stage = 'placing';
    this.iron.active = false;
    this.iron.autoSweeping = false;
    this.heat.clear();
    this.steam = [];
  }

  setAutoIron(enabled) {
    this.iron.autoSweeping = Boolean(enabled);
    if (enabled) this.iron.active = true;
  }

  moveIronToScreen(sx, sy, isDown) {
    const w = this.screenToWorld(sx, sy);
    this.iron.vx = w.x - this.iron.worldX;
    this.iron.vy = w.y - this.iron.worldY;
    this.iron.worldX = w.x;
    this.iron.worldY = w.y;
    this.iron.active = Boolean(isDown);
    if (Math.hypot(this.iron.vx, this.iron.vy) > 1.5) {
      const targetAngle = clamp(this.iron.vx * 0.008, -0.35, 0.35) - 0.18;
      this.iron.angle = lerp(this.iron.angle, targetAngle, 0.2);
    }
  }

  getIronProgress() {
    if (this.placed.size === 0) return 0;
    let sum = 0;
    for (const key of this.placed.keys()) {
      sum += this.heat.get(key) || 0;
    }
    return clamp(sum / this.placed.size, 0, 1);
  }

  applyIronHeatAt(wx, wy, dt, radiusMult = 1) {
    if (this.placed.size === 0) return 0;
    const b = this.getPlacedBounds();
    const radius = Math.max(this.pitch * 3.8, Math.min(this.pitch * 9, Math.max(b.width, b.height) * this.pitch * 0.22)) * radiusMult;
    const r2 = radius * radius;
    let heatedAny = 0;
    for (const key of this.placed.keys()) {
      const [col, row] = key.split(',').map(Number);
      const pos = this.getCellWorldCenter(col, row);
      const dx = pos.x - wx;
      const dy = pos.y - wy;
      const d2 = dx * dx + dy * dy;
      if (d2 <= r2) {
        const falloff = 1 - Math.sqrt(d2) / radius;
        const cur = this.heat.get(key) || 0;
        const next = Math.min(1, cur + dt * (0.95 + falloff * 1.45));
        if (next > cur) {
          this.heat.set(key, next);
          heatedAny += next - cur;
        }
      }
    }
    // 蒸汽粒子
    if (Math.random() < dt * 20) {
      this.steam.push({
        x: wx + (Math.random() - 0.5) * radius * 0.7,
        y: wy + (Math.random() - 0.5) * radius * 0.5,
        vx: (Math.random() - 0.5) * 26,
        vy: -24 - Math.random() * 28,
        r: 8 + Math.random() * 14,
        alpha: 0.42,
      });
    }
    return heatedAny;
  }

  startPeel() {
    this.stage = 'peeling';
    this.iron.active = false;
    this.iron.autoSweeping = false;
    this.peelProgress = 0;
    for (const key of this.placed.keys()) {
      this.heat.set(key, 1);
    }
  }

  update(dtRaw) {
    const dt = Math.min(dtRaw, 1 / 30);

    // 相机平滑过渡
    if (this.camera.animating) {
      const k = 1 - Math.exp(-10 * dt);
      this.camera.centerX = lerp(this.camera.centerX, this.camera.targetCenterX, k);
      this.camera.centerY = lerp(this.camera.centerY, this.camera.targetCenterY, k);
      this.camera.zoom = lerp(this.camera.zoom, this.camera.targetZoom, k);
      if (
        Math.abs(this.camera.centerX - this.camera.targetCenterX) < 0.4 &&
        Math.abs(this.camera.centerY - this.camera.targetCenterY) < 0.4 &&
        Math.abs(this.camera.zoom - this.camera.targetZoom) < 0.002
      ) {
        this.camera.centerX = this.camera.targetCenterX;
        this.camera.centerY = this.camera.targetCenterY;
        this.camera.zoom = this.camera.targetZoom;
        this.camera.animating = false;
      }
    }

    // 垫底图淡入淡出
    const targetUnderlay = this.showUnderlay ? 1 : 0;
    this.underlayAlpha = lerp(this.underlayAlpha, targetUnderlay, 1 - Math.exp(-12 * dt));

    // 助烫纸淡入淡出
    const targetPaper = this.stage === 'ironing' ? 1 : 0;
    this.paperAlpha = lerp(this.paperAlpha, targetPaper, 1 - Math.exp(-8 * dt));

    // 落豆弹跳弹簧
    for (const [k, p] of this.pops.entries()) {
      const force = (1 - p.scale) * 140;
      p.vel = (p.vel + force * dt) * Math.exp(-12 * dt);
      p.scale += p.vel * dt;
      if (Math.abs(1 - p.scale) < 0.006 && Math.abs(p.vel) < 0.05) {
        this.pops.delete(k);
      }
    }

    // 自动匀速代熨
    let ironIntensity = 0;
    if (this.stage === 'ironing') {
      if (this.iron.autoSweeping && this.placed.size > 0) {
        const b = this.getPlacedBounds();
        this.iron.autoPhase += dt * 1.45;
        const t = this.iron.autoPhase;
        const topLeft = this.getCellWorldCenter(b.minX, b.minY);
        const botRight = this.getCellWorldCenter(b.maxX, b.maxY);
        const midX = (topLeft.x + botRight.x) / 2;
        const midY = (topLeft.y + botRight.y) / 2;
        const halfW = Math.max(this.pitch * 3, (botRight.x - topLeft.x) * 0.52);
        const halfH = Math.max(this.pitch * 3, (botRight.y - topLeft.y) * 0.52);
        const nx = midX + Math.sin(t * 2.1) * halfW;
        const ny = midY + Math.cos(t * 0.85) * halfH;
        this.iron.vx = nx - this.iron.worldX;
        this.iron.vy = ny - this.iron.worldY;
        this.iron.worldX = nx;
        this.iron.worldY = ny;
        this.iron.angle = -0.18 + Math.sin(t * 2.1) * 0.14;
        this.applyIronHeatAt(nx, ny, dt, 1.35);
        ironIntensity = 0.72;
      } else if (this.iron.active) {
        this.applyIronHeatAt(this.iron.worldX, this.iron.worldY, dt, 1.0);
        ironIntensity = clamp(0.32 + Math.hypot(this.iron.vx, this.iron.vy) * 0.02, 0.3, 1);
        this.iron.vx *= 0.85;
        this.iron.vy *= 0.85;
      }
    }

    // 揭纸动画
    if (this.stage === 'peeling') {
      this.peelProgress = Math.min(1, this.peelProgress + dt * 1.25);
      if (this.peelProgress >= 1) {
        this.stage = 'complete';
      }
    }

    // 更新蒸汽
    for (let i = this.steam.length - 1; i >= 0; i -= 1) {
      const s = this.steam[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.r += dt * 14;
      s.alpha -= dt * 0.52;
      if (s.alpha <= 0) this.steam.splice(i, 1);
    }

    // 清理过期气泡
    const now = performance.now();
    for (let i = this.stickers.length - 1; i >= 0; i -= 1) {
      if (now - this.stickers[i].born > this.stickers[i].life) {
        this.stickers.splice(i, 1);
      }
    }

    return { ironIntensity, ironProgress: this.getIronProgress() };
  }

  render() {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, this.width, this.height);

    // 进入世界坐标
    ctx.save();
    ctx.translate(this.width / 2, this.height / 2);
    ctx.scale(this.camera.zoom, this.camera.zoom);
    ctx.translate(-this.camera.centerX, -this.camera.centerY);

    if (this.mode === 'free') {
      this.drawInfinitePegboard(ctx);
    } else {
      this.drawFixedPegboard(ctx);
    }

    this.drawPlacedBeads(ctx);
    this.drawHighlightRing(ctx);
    this.drawPartnerCursor(ctx);
    this.drawFloatingStickers(ctx);

    if (this.stage === 'ironing' || this.stage === 'peeling' || this.paperAlpha > 0.01) {
      this.drawParchmentAndIron(ctx);
    }

    ctx.restore();

    // 屏幕空间的镊子浮空拖豆
    if (this.dragPreview) {
      this.drawTweezersDrag(ctx, this.dragPreview);
    }

    ctx.restore();
  }

  drawFixedPegboard(ctx) {
    const w = this.boardWorldW;
    const h = this.boardWorldH;

    // 柔和桌面落影
    ctx.save();
    ctx.shadowColor = 'rgba(72, 42, 16, 0.20)';
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = 'rgba(255, 253, 249, 0.94)';
    roundRectPath(ctx, 4, 4, w - 8, h - 8, 28);
    ctx.fill();
    ctx.restore();

    // 若开启「垫底图」，把参考纸垫在半透明豆板下面！
    if (this.underlayAlpha > 0.01 && this.pattern) {
      ctx.save();
      roundRectPath(ctx, 8, 8, w - 16, h - 16, 24);
      ctx.clip();
      ctx.globalAlpha = this.underlayAlpha * 0.88;
      if (this.pattern.source === 'official' && this.officialPlacedImg) {
        ctx.drawImage(this.officialPlacedImg, 0, 0, w, h);
      } else {
        this.drawPatternUnderlayCells(ctx);
      }
      // 如果开启「只看当前色」，给其余颜色覆一层半透明白纱以突出当前色
      if (this.focusColorKey) {
        ctx.globalAlpha = this.underlayAlpha * 0.72;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = this.underlayAlpha * 0.96;
        this.drawPatternUnderlayCells(ctx, this.focusColorKey);
      }
      ctx.restore();
    }

    // 透明/磨砂白豆板本体
    if (this.pattern?.source === 'official' && this.columns === 50 && sharedAssets.pegboard50) {
      ctx.save();
      // 垫底图开启时微调豆板透明度让下方图纸清晰透出，关闭时保持干净洁白
      ctx.globalAlpha = this.underlayAlpha > 0.05 ? lerp(1, 0.46, this.underlayAlpha) : 0.98;
      ctx.drawImage(sharedAssets.pegboard50, 0, 0, w, h);
      ctx.restore();
    } else {
      // 照片拼豆 N×N 磨砂白标准豆板
      ctx.save();
      ctx.fillStyle = this.underlayAlpha > 0.05
        ? `rgba(255, 253, 250, ${lerp(0.95, 0.36, this.underlayAlpha)})`
        : 'rgba(255, 253, 250, 0.96)';
      roundRectPath(ctx, 4, 4, w - 8, h - 8, 24);
      ctx.fill();
      ctx.strokeStyle = 'rgba(182, 162, 138, 0.42)';
      ctx.lineWidth = 3;
      ctx.stroke();

      // 5 格分组辅助线
      ctx.strokeStyle = 'rgba(155, 134, 112, 0.16)';
      ctx.lineWidth = 1.2;
      const start = this.firstCenter - this.pitch / 2;
      const endX = this.firstCenter + (this.columns - 0.5) * this.pitch;
      const endY = this.firstCenter + (this.rows - 0.5) * this.pitch;
      for (let c = 0; c <= this.columns; c += 5) {
        const x = start + c * this.pitch;
        ctx.beginPath();
        ctx.moveTo(x, start);
        ctx.lineTo(x, endY);
        ctx.stroke();
      }
      for (let r = 0; r <= this.rows; r += 5) {
        const y = start + r * this.pitch;
        ctx.beginPath();
        ctx.moveTo(start, y);
        ctx.lineTo(endX, y);
        ctx.stroke();
      }

      // 钉位（视口裁剪，大尺寸全景时自动跳过微小钉位保持 60fps）
      const viewMin = this.screenToWorld(0, 0);
      const viewMax = this.screenToWorld(this.width, this.height);
      const minC = Math.max(0, Math.floor((viewMin.x - this.firstCenter) / this.pitch) - 1);
      const maxC = Math.min(this.columns - 1, Math.ceil((viewMax.x - this.firstCenter) / this.pitch) + 1);
      const minR = Math.max(0, Math.floor((viewMin.y - this.firstCenter) / this.pitch) - 1);
      const maxR = Math.min(this.rows - 1, Math.ceil((viewMax.y - this.firstCenter) / this.pitch) + 1);

      if ((maxC - minC + 1) * (maxR - minR + 1) <= 4200) {
        for (let r = minR; r <= maxR; r += 1) {
          const cy = this.firstCenter + r * this.pitch;
          for (let c = minC; c <= maxC; c += 1) {
            const cx = this.firstCenter + c * this.pitch;
            ctx.beginPath();
            ctx.arc(cx, cy, 4.1, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(220, 212, 200, 0.72)';
            ctx.fill();
            ctx.beginPath();
            ctx.arc(cx - 0.8, cy - 0.8, 2.2, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
            ctx.fill();
          }
        }
      }
      ctx.restore();
    }

    // 放大时在 50×50 板面叠加轻柔 5 格计数线与边缘刻度，方便数格
    if (this.showGridCoords && this.camera.zoom >= 0.34) {
      ctx.save();
      const start = this.firstCenter - this.pitch / 2;
      const endX = this.firstCenter + (this.columns - 0.5) * this.pitch;
      const endY = this.firstCenter + (this.rows - 0.5) * this.pitch;
      ctx.strokeStyle = 'rgba(130, 96, 66, 0.14)';
      ctx.lineWidth = Math.max(0.8, 1 / this.camera.zoom);
      for (let c = 5; c < this.columns; c += 5) {
        const x = start + c * this.pitch;
        ctx.beginPath();
        ctx.moveTo(x, start);
        ctx.lineTo(x, endY);
        ctx.stroke();
      }
      for (let r = 5; r < this.rows; r += 5) {
        const y = start + r * this.pitch;
        ctx.beginPath();
        ctx.moveTo(start, y);
        ctx.lineTo(endX, y);
        ctx.stroke();
      }

      // 边缘每 5 格数字刻度
      ctx.fillStyle = 'rgba(124, 91, 66, 0.72)';
      ctx.font = `700 ${Math.round(clamp(12 / this.camera.zoom, 9, 15))}px ui-rounded, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let c = 0; c < this.columns; c += 5) {
        const cx = this.firstCenter + c * this.pitch;
        ctx.fillText(String(c + 1), cx, Math.max(18, this.firstCenter - 26));
      }
      for (let r = 0; r < this.rows; r += 5) {
        const cy = this.firstCenter + r * this.pitch;
        ctx.fillText(String(r + 1), Math.max(18, this.firstCenter - 26), cy);
      }
      ctx.restore();
    }
  }

  drawPatternUnderlayCells(ctx, onlyColorKey = null) {
    if (!this.pattern?.grid) return;
    const grid = this.pattern.grid;
    for (let r = 0; r < grid.length; r += 1) {
      const rowStr = grid[r];
      const cy = this.firstCenter + r * this.pitch;
      for (let c = 0; c < rowStr.length; c += 1) {
        const ch = rowStr[c];
        if (!ch || ch === '.') continue;
        if (onlyColorKey && ch !== onlyColorKey) continue;
        const entry = this.paletteMap[ch] || this.pattern.palette?.[ch];
        if (!entry) continue;
        const cx = this.firstCenter + c * this.pitch;
        ctx.fillStyle = entry.hex;
        ctx.beginPath();
        ctx.arc(cx, cy, this.pitch * 0.43, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  drawInfinitePegboard(ctx) {
    const viewMin = this.screenToWorld(0, 0);
    const viewMax = this.screenToWorld(this.width, this.height);
    const minCol = Math.floor(viewMin.x / this.pitch) - 2;
    const maxCol = Math.ceil(viewMax.x / this.pitch) + 2;
    const minRow = Math.floor(viewMin.y / this.pitch) - 2;
    const maxRow = Math.ceil(viewMax.y / this.pitch) + 2;

    // 无限磨砂白拼豆底板铺满视口
    ctx.fillStyle = '#FCF9F3';
    ctx.fillRect(viewMin.x - 40, viewMin.y - 40, (viewMax.x - viewMin.x) + 80, (viewMax.y - viewMin.y) + 80);

    // 5 格柔和参考线
    const startC5 = Math.floor(minCol / 5) * 5;
    const startR5 = Math.floor(minRow / 5) * 5;
    ctx.strokeStyle = 'rgba(154, 128, 102, 0.14)';
    ctx.lineWidth = Math.max(0.8, 1 / this.camera.zoom);
    for (let c = startC5; c <= maxCol; c += 5) {
      const x = (c - 0.5) * this.pitch;
      ctx.beginPath();
      ctx.moveTo(x, viewMin.y);
      ctx.lineTo(x, viewMax.y);
      ctx.stroke();
    }
    for (let r = startR5; r <= maxRow; r += 5) {
      const y = (r - 0.5) * this.pitch;
      ctx.beginPath();
      ctx.moveTo(viewMin.x, y);
      ctx.lineTo(viewMax.x, y);
      ctx.stroke();
    }

    // 每 29 格标准大板虚线分界（给用户真实实体板尺寸感，但完全无上限！）
    ctx.save();
    ctx.strokeStyle = 'rgba(230, 104, 88, 0.24)';
    ctx.lineWidth = Math.max(1.2, 1.4 / this.camera.zoom);
    ctx.setLineDash([8 / this.camera.zoom, 6 / this.camera.zoom]);
    const startPlateC = Math.floor((minCol + 14) / 29) * 29 - 14;
    const startPlateR = Math.floor((minRow + 14) / 29) * 29 - 14;
    for (let c = startPlateC; c <= maxCol; c += 29) {
      const x = (c - 0.5) * this.pitch;
      ctx.beginPath();
      ctx.moveTo(x, viewMin.y);
      ctx.lineTo(x, viewMax.y);
      ctx.stroke();
    }
    for (let r = startPlateR; r <= maxRow; r += 29) {
      const y = (r - 0.5) * this.pitch;
      ctx.beginPath();
      ctx.moveTo(viewMin.x, y);
      ctx.lineTo(viewMax.x, y);
      ctx.stroke();
    }
    ctx.restore();

    // 钉位（缩放过小时自动降采样以避免卡顿）
    const totalVisible = (maxCol - minCol) * (maxRow - minRow);
    if (totalVisible <= 4200) {
      const pegR = clamp(3.6, 2.2, 4.4);
      for (let r = minRow; r <= maxRow; r += 1) {
        const cy = r * this.pitch;
        for (let c = minCol; c <= maxCol; c += 1) {
          const cx = c * this.pitch;
          ctx.beginPath();
          ctx.arc(cx, cy, pegR, 0, Math.PI * 2);
          ctx.fillStyle = (c === 0 && r === 0) ? 'rgba(230, 104, 88, 0.42)' : 'rgba(208, 196, 180, 0.65)';
          ctx.fill();
        }
      }
    }

    // 左右镜像对称轴（x = 0 列中轴，开启后绘制清晰珊瑚虚线）
    if (this.symmetry) {
      ctx.save();
      ctx.strokeStyle = 'rgba(230, 104, 88, 0.78)';
      ctx.lineWidth = Math.max(1.8, 2.2 / this.camera.zoom);
      ctx.setLineDash([10 / this.camera.zoom, 6 / this.camera.zoom]);
      ctx.beginPath();
      ctx.moveTo(0, viewMin.y);
      ctx.lineTo(0, viewMax.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  drawPlacedBeads(ctx) {
    if (this.placed.size === 0) return;

    const viewMin = this.screenToWorld(-40, -40);
    const viewMax = this.screenToWorld(this.width + 40, this.height + 40);
    const halfDraw = this.drawSize / 2;

    for (const [key, colorKey] of this.placed.entries()) {
      const [col, row] = key.split(',').map(Number);
      const pos = this.getCellWorldCenter(col, row);
      if (pos.x < viewMin.x - 40 || pos.x > viewMax.x + 40 || pos.y < viewMin.y - 40 || pos.y > viewMax.y + 40) {
        continue;
      }

      const entry = this.paletteMap[colorKey];
      const hex = entry?.hex || '#E66858';
      const pop = this.pops.get(key);
      const scale = pop ? pop.scale : 1;
      const heat = this.stage === 'placing' ? 0 : (this.heat.get(key) || 0);
      const dimmed = this.stage === 'placing' && this.focusColorKey && colorKey !== this.focusColorKey;

      ctx.save();
      ctx.translate(pos.x, pos.y);
      if (scale !== 1) ctx.scale(scale, scale);
      if (dimmed) ctx.globalAlpha = 0.28;

      if (heat <= 0.02) {
        const sprite = getBeadSprite(hex);
        ctx.drawImage(sprite, -halfDraw, -halfDraw, this.drawSize, this.drawSize);
      } else if (heat >= 0.98) {
        const fused = getFusedSprite(hex);
        ctx.drawImage(fused, -halfDraw, -halfDraw, this.drawSize, this.drawSize);
      } else {
        const sprite = getBeadSprite(hex);
        const fused = getFusedSprite(hex);
        ctx.globalAlpha *= 1 - heat * 0.85;
        ctx.drawImage(sprite, -halfDraw, -halfDraw, this.drawSize, this.drawSize);
        ctx.globalAlpha = dimmed ? 0.28 * heat : heat;
        ctx.drawImage(fused, -halfDraw, -halfDraw, this.drawSize, this.drawSize);
      }
      ctx.restore();
    }
  }

  drawHighlightRing(ctx) {
    if (!this.highlightCell) return;
    const now = performance.now();
    if (now > this.highlightCell.until) {
      this.highlightCell = null;
      return;
    }
    const pos = this.getCellWorldCenter(this.highlightCell.col, this.highlightCell.row);
    const pulse = 1 + Math.sin(now * 0.012) * 0.16;
    ctx.save();
    ctx.strokeStyle = '#E66858';
    ctx.lineWidth = Math.max(2.5, 3 / this.camera.zoom);
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, this.pitch * 0.72 * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  drawPartnerCursor(ctx) {
    if (!this.partnerCursors || this.partnerCursors.size === 0) return;
    const now = performance.now();
    const invZ = 1 / this.camera.zoom;

    for (const [id, cur] of this.partnerCursors.entries()) {
      if (!cur || typeof cur.col !== 'number' || typeof cur.row !== 'number') continue;
      const age = now - (cur.updatedAt || 0);
      if (age > 9000) {
        this.partnerCursors.delete(id);
        continue;
      }
      const alpha = age > 5500 ? clamp(1 - (age - 5500) / 3500, 0, 1) : 1;
      const pos = this.getCellWorldCenter(cur.col, cur.row);

      ctx.save();
      ctx.globalAlpha = alpha;
      // 搭子选中格柔光环
      ctx.strokeStyle = cur.color || '#4B8FD9';
      ctx.lineWidth = Math.max(2.4, 2.6 * invZ);
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, this.pitch * 0.62, 0, Math.PI * 2);
      ctx.stroke();

      // 搭子名字小标签
      const label = (cur.name || '搭子').replace(/（.*）/, '');
      const fontSize = clamp(11 * invZ, 10, 24);
      ctx.font = `700 ${fontSize}px ui-rounded, sans-serif`;
      const padX = fontSize * 0.62;
      const tw = ctx.measureText(label).width;
      const bw = tw + padX * 2;
      const bh = fontSize * 1.72;
      const bx = pos.x + this.pitch * 0.55;
      const by = pos.y - bh - this.pitch * 0.35;

      ctx.fillStyle = cur.color || '#4B8FD9';
      roundRectPath(ctx, bx, by, bw, bh, bh / 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
      ctx.restore();
    }
  }

  drawFloatingStickers(ctx) {
    if (this.stickers.length === 0) return;
    const now = performance.now();
    const invZ = 1 / this.camera.zoom;
    for (const s of this.stickers) {
      const p = clamp((now - s.born) / s.life, 0, 1);
      const alpha = p < 0.15 ? p / 0.15 : (p > 0.78 ? (1 - p) / 0.22 : 1);
      const pos = this.getCellWorldCenter(s.col, s.row);
      const rise = p * 46 * invZ;

      ctx.save();
      ctx.globalAlpha = alpha;
      const fontSize = clamp(13 * invZ, 12, 28);
      ctx.font = `700 ${fontSize}px ui-rounded, sans-serif`;
      const tw = ctx.measureText(s.text).width;
      const bw = tw + fontSize * 1.4;
      const bh = fontSize * 1.9;
      const bx = pos.x - bw / 2;
      const by = pos.y - bh - rise - 12 * invZ;

      ctx.fillStyle = '#FFFBF3';
      ctx.shadowColor = 'rgba(68, 44, 27, 0.18)';
      ctx.shadowBlur = 12 * invZ;
      roundRectPath(ctx, bx, by, bw, bh, bh / 2);
      ctx.fill();
      ctx.strokeStyle = s.color || '#E66858';
      ctx.lineWidth = 1.6 * invZ;
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.fillStyle = '#442C1B';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.text, bx + bw / 2, by + bh / 2 + 0.5);
      ctx.restore();
    }
  }

  drawParchmentAndIron(ctx) {
    const b = this.getPlacedBounds();
    const hasBounds = this.placed.size > 0;
    const minPos = hasBounds
      ? this.getCellWorldCenter(b.minX - 2, b.minY - 2)
      : { x: 80, y: 80 };
    const maxPos = hasBounds
      ? this.getCellWorldCenter(b.maxX + 2, b.maxY + 2)
      : { x: this.boardWorldW - 80, y: this.boardWorldH - 80 };

    const px = minPos.x;
    const py = minPos.y;
    const pw = Math.max(220, maxPos.x - minPos.x);
    const ph = Math.max(220, maxPos.y - minPos.y);

    // 半透明硫酸助烫纸（揭纸时从右下角卷起飞离）
    const paperVis = this.stage === 'peeling' ? 1 - this.peelProgress : this.paperAlpha;
    if (paperVis > 0.01) {
      ctx.save();
      if (this.stage === 'peeling') {
        const shift = this.peelProgress * Math.max(pw, ph) * 0.55;
        ctx.translate(-shift * 0.45, -shift * 0.65);
        ctx.rotate(-this.peelProgress * 0.14);
      }
      ctx.globalAlpha = paperVis * 0.72;
      ctx.fillStyle = '#FFF9EC';
      roundRectPath(ctx, px, py, pw, ph, 16);
      ctx.fill();
      ctx.strokeStyle = 'rgba(210, 186, 152, 0.8)';
      ctx.lineWidth = 3;
      ctx.stroke();

      // 折角光泽
      ctx.globalAlpha = paperVis * 0.25;
      const sheen = ctx.createLinearGradient(px, py, px + pw, py + ph);
      sheen.addColorStop(0, '#FFFFFF');
      sheen.addColorStop(0.5, 'rgba(255,244,224,0.1)');
      sheen.addColorStop(1, '#EBDAC0');
      ctx.fillStyle = sheen;
      roundRectPath(ctx, px, py, pw, ph, 16);
      ctx.fill();
      ctx.restore();
    }

    // 蒸汽粒子
    for (const s of this.steam) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, s.alpha);
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 奶油珊瑚色迷你手作熨斗
    if (this.stage === 'ironing') {
      const invZ = clamp(1 / this.camera.zoom, 0.6, 2.8);
      const scale = invZ * 0.92;
      ctx.save();
      ctx.translate(this.iron.worldX, this.iron.worldY);
      ctx.rotate(this.iron.angle);
      ctx.scale(scale, scale);

      // 加热橙光晕
      if (this.iron.active) {
        const glow = ctx.createRadialGradient(0, 0, 8, 0, 0, 62);
        glow.addColorStop(0, 'rgba(246, 140, 88, 0.36)');
        glow.addColorStop(1, 'rgba(246, 140, 88, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, 62, 0, Math.PI * 2);
        ctx.fill();
      }

      // 金属底板阴影
      ctx.shadowColor = 'rgba(68, 44, 27, 0.26)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 8;

      // 熨斗底部陶瓷发热板
      ctx.fillStyle = '#DCD6CE';
      ctx.beginPath();
      ctx.moveTo(0, -44);
      ctx.quadraticCurveTo(36, -6, 30, 34);
      ctx.quadraticCurveTo(0, 44, -30, 34);
      ctx.quadraticCurveTo(-36, -6, 0, -44);
      ctx.closePath();
      ctx.fill();

      // 奶油色机身
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.fillStyle = '#FFF7EA';
      ctx.beginPath();
      ctx.moveTo(0, -34);
      ctx.quadraticCurveTo(28, -4, 23, 28);
      ctx.quadraticCurveTo(0, 35, -23, 28);
      ctx.quadraticCurveTo(-28, -4, 0, -34);
      ctx.closePath();
      ctx.fill();

      // 珊瑚色防烫手柄
      ctx.fillStyle = '#E66858';
      roundRectPath(ctx, -11, -18, 22, 40, 11);
      ctx.fill();

      // 指示灯
      ctx.fillStyle = this.iron.active ? '#FFE066' : '#C8B8A8';
      ctx.beginPath();
      ctx.arc(0, -4, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  drawTweezersDrag(ctx, drag) {
    const pt = this.clientToCanvas(drag.clientX, drag.clientY);
    const liftY = pt.y - 54;

    // 如果吸附到合法钉位，在钉位处画柔和吸附环
    if (drag.snapCell) {
      const world = this.getCellWorldCenter(drag.snapCell.col, drag.snapCell.row);
      const scr = this.worldToScreen(world.x, world.y);
      ctx.save();
      ctx.strokeStyle = drag.isMatch === false ? 'rgba(233, 155, 56, 0.9)' : 'rgba(230, 104, 88, 0.9)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(scr.x, scr.y, Math.max(9, this.pitch * this.camera.zoom * 0.56), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 浮空单颗豆粒（复用 soft-rim Sprite）
    const sprite = getBeadSprite(drag.hex);
    const size = 34;
    ctx.save();
    ctx.shadowColor = 'rgba(68, 44, 27, 0.24)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 6;
    ctx.drawImage(sprite, pt.x - size / 2, liftY - size / 2, size, size);
    ctx.restore();

    // 银色手作尖头镊子
    ctx.save();
    ctx.translate(pt.x, liftY);
    ctx.strokeStyle = '#9EA7B3';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(8, -2);
    ctx.lineTo(36, -34);
    ctx.moveTo(10, 4);
    ctx.lineTo(40, -24);
    ctx.stroke();

    ctx.strokeStyle = '#E6ECF2';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(9, -2);
    ctx.lineTo(35, -33);
    ctx.stroke();
    ctx.restore();
  }

  // 导出高清透明底 PNG（用于软木板收藏挂件、相册保存、纪念海报）
  exportCharmPng(outputSize = 640, useOfficialFusedIfComplete = false) {
    if (useOfficialFusedIfComplete && this.officialFusedImg) {
      const c = document.createElement('canvas');
      c.width = outputSize;
      c.height = outputSize;
      const g = c.getContext('2d');
      g.drawImage(this.officialFusedImg, 0, 0, outputSize, outputSize);
      return c.toDataURL('image/png');
    }

    const c = document.createElement('canvas');
    c.width = outputSize;
    c.height = outputSize;
    const g = c.getContext('2d');
    if (this.placed.size === 0) return c.toDataURL('image/png');

    const b = this.getPlacedBounds();
    const padCells = 1.2;
    const spanCols = Math.max(1, b.width + padCells * 2);
    const spanRows = Math.max(1, b.height + padCells * 2);
    const maxSpan = Math.max(spanCols, spanRows);
    const cellPx = outputSize / maxSpan;
    const drawPx = cellPx * (32 / 24);
    const offsetX = (outputSize - b.width * cellPx) / 2;
    const offsetY = (outputSize - b.height * cellPx) / 2;

    for (const [key, colorKey] of this.placed.entries()) {
      const [col, row] = key.split(',').map(Number);
      const entry = this.paletteMap[colorKey];
      const hex = entry?.hex || '#E66858';
      const sprite = getFusedSprite(hex);
      const cx = offsetX + (col - b.minX + 0.5) * cellPx;
      const cy = offsetY + (row - b.minY + 0.5) * cellPx;
      g.drawImage(sprite, cx - drawPx / 2, cy - drawPx / 2, drawPx, drawPx);
    }
    return c.toDataURL('image/png');
  }
}

// 渲染带网格与坐标的高清参考图（支持缩放、平移、吸边坐标尺与色块高亮）
export function renderReferenceCard(canvas, pattern, options = {}) {
  if (!canvas || !pattern?.grid) return;
  const {
    showGrid = true,
    showCoords = false,
    highlightColor = null,
    zoom = 1,
    panX = 0,
    panY = 0,
  } = options;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = '#FFFDF8';
  ctx.fillRect(0, 0, w, h);

  const cols = pattern.columns || pattern.grid[0]?.length || 1;
  const rows = pattern.rows || pattern.grid.length || 1;
  const ruler = showCoords ? Math.round(Math.min(w, h) * 0.068) : 0;
  const pad = showCoords ? Math.round(Math.min(w, h) * 0.025) : Math.round(Math.min(w, h) * 0.05);
  const viewX = ruler;
  const viewY = ruler;
  const viewW = Math.max(40, w - viewX);
  const viewH = Math.max(40, h - viewY);

  const baseAvail = Math.min(viewW - pad * 2, viewH - pad * 2);
  const safeZoom = clamp(Number(zoom) || 1, 1, 12);
  const cell = (baseAvail / Math.max(cols, rows)) * safeZoom;
  const totalW = cols * cell;
  const totalH = rows * cell;
  const startX = viewX + (viewW - totalW) / 2 + panX;
  const startY = viewY + (viewH - totalH) / 2 + panY;

  const minC = Math.max(0, Math.floor((viewX - startX) / cell) - 1);
  const maxC = Math.min(cols - 1, Math.ceil((w - startX) / cell) + 1);
  const minR = Math.max(0, Math.floor((viewY - startY) / cell) - 1);
  const maxR = Math.min(rows - 1, Math.ceil((h - startY) / cell) + 1);

  ctx.save();
  if (showCoords) {
    ctx.beginPath();
    ctx.rect(viewX, viewY, viewW, viewH);
    ctx.clip();
  }

  // 绘制网格线（按当前实际像素格宽自适应，放大后自动显现逐格细线）
  if (showGrid) {
    const dense = cell < 5.5;
    const majorStep = cell < 5 ? 10 : 5;
    ctx.lineWidth = Math.max(0.6, Math.min(1.6, cell * 0.045));
    const endGridC = Math.min(cols, maxC + 1);
    const endGridR = Math.min(rows, maxR + 1);
    const gridTop = Math.max(startY, viewY);
    const gridBot = Math.min(startY + totalH, h);
    const gridLeft = Math.max(startX, viewX);
    const gridRight = Math.min(startX + totalW, w);

    for (let c = Math.max(0, minC); c <= endGridC; c += 1) {
      const isMajor = c % majorStep === 0 || c === cols;
      if (dense && !isMajor) continue;
      ctx.strokeStyle = isMajor ? 'rgba(130, 96, 66, 0.36)' : 'rgba(130, 96, 66, 0.12)';
      const x = startX + c * cell;
      ctx.beginPath();
      ctx.moveTo(x, gridTop);
      ctx.lineTo(x, gridBot);
      ctx.stroke();
    }
    for (let r = Math.max(0, minR); r <= endGridR; r += 1) {
      const isMajor = r % majorStep === 0 || r === rows;
      if (dense && !isMajor) continue;
      ctx.strokeStyle = isMajor ? 'rgba(130, 96, 66, 0.36)' : 'rgba(130, 96, 66, 0.12)';
      const y = startY + r * cell;
      ctx.beginPath();
      ctx.moveTo(gridLeft, y);
      ctx.lineTo(gridRight, y);
      ctx.stroke();
    }
  }

  // 绘制可见区域豆粒
  const radius = Math.max(1.1, cell * 0.43);
  const holeR = Math.max(0.45, cell * 0.15);
  for (let r = minR; r <= maxR; r += 1) {
    const rowStr = pattern.grid[r] || '';
    const cy = startY + (r + 0.5) * cell;
    for (let c = minC; c <= maxC; c += 1) {
      const ch = rowStr[c];
      if (!ch || ch === '.') continue;
      const entry = pattern.palette?.[ch];
      if (!entry) continue;
      const cx = startX + (c + 0.5) * cell;
      ctx.save();
      if (highlightColor && ch !== highlightColor) {
        ctx.globalAlpha = 0.14;
      }
      ctx.fillStyle = entry.hex;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
      if (cell >= 6) {
        ctx.fillStyle = 'rgba(255,253,248,0.88)';
        ctx.beginPath();
        ctx.arc(cx, cy, holeR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
  ctx.restore();

  // 吸边行列坐标尺（放大任意倍数都清晰可见当前行列号！）
  if (showCoords) {
    ctx.fillStyle = '#F7EFE0';
    ctx.fillRect(0, 0, w, ruler);
    ctx.fillRect(0, 0, ruler, h);
    ctx.strokeStyle = 'rgba(164, 118, 72, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(ruler, 0);
    ctx.lineTo(ruler, h);
    ctx.moveTo(0, ruler);
    ctx.lineTo(w, ruler);
    ctx.stroke();

    const coordStep = cell >= 22 ? 1 : (cell >= 10 ? 2 : (cell >= 4.5 ? 5 : 10));
    const fontSize = clamp(Math.round(ruler * 0.38), 10, 14);
    ctx.fillStyle = '#6D4E35';
    ctx.font = `700 ${fontSize}px ui-rounded, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let c = minC; c <= maxC; c += 1) {
      const num = c + 1;
      if (coordStep > 1 && num !== 1 && num % coordStep !== 0) continue;
      const cx = startX + (c + 0.5) * cell;
      if (cx < ruler + 8 || cx > w - 6) continue;
      ctx.fillText(String(num), cx, ruler / 2);
    }

    for (let r = minR; r <= maxR; r += 1) {
      const num = r + 1;
      if (coordStep > 1 && num !== 1 && num % coordStep !== 0) continue;
      const cy = startY + (r + 0.5) * cell;
      if (cy < ruler + 8 || cy > h - 6) continue;
      ctx.fillText(String(num), ruler / 2, cy);
    }
  }
}
