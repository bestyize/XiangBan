// 豆豆工坊 - 手作纪念拍立得分享海报生成器（纯 ES 模块，零外部依赖）

const POSTER_WIDTH = 1080;
const POSTER_HEIGHT = 1440;
const FONT_SANS = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, -apple-system, sans-serif';

function formatPosterDate(createdAt) {
  const date = new Date(createdAt || Date.now());
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  const yyyy = safe.getFullYear();
  const mm = String(safe.getMonth() + 1).padStart(2, '0');
  const dd = String(safe.getDate()).padStart(2, '0');
  return `${yyyy}.${mm}.${dd}`;
}

function formatDurationText(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}小时${String(m).padStart(2, '0')}分${String(s).padStart(2, '0')}秒`;
  }
  return m > 0 ? `${m}分${String(s).padStart(2, '0')}秒` : `${s}秒`;
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fillRoundedRect(ctx, x, y, w, h, r) {
  drawRoundedRectPath(ctx, x, y, w, h, r);
  ctx.fill();
}

function strokeRoundedRect(ctx, x, y, w, h, r) {
  drawRoundedRectPath(ctx, x, y, w, h, r);
  ctx.stroke();
}

function fitTextWithEllipsis(ctx, text, maxWidth) {
  const str = String(text || '');
  if (!str || ctx.measureText(str).width <= maxWidth) return str;
  let cut = str.length;
  while (cut > 1 && ctx.measureText(`${str.slice(0, cut)}…`).width > maxWidth) {
    cut -= 1;
  }
  return `${str.slice(0, cut)}…`;
}

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src || typeof src !== 'string') {
      resolve(null);
      return;
    }
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function normalizeSwatches(colors) {
  if (!Array.isArray(colors)) return [];
  const out = [];
  for (const entry of colors) {
    if (out.length >= 8) break;
    if (!entry) continue;
    if (typeof entry === 'string') {
      out.push({ hex: entry, count: 0, label: '' });
      continue;
    }
    if (typeof entry === 'object') {
      const hex = entry.hex || entry.color || entry.fill;
      if (!hex) continue;
      out.push({
        hex: String(hex),
        count: Math.max(0, Math.round(Number(entry.count ?? entry.qty ?? entry.total ?? 0) || 0)),
        label: entry.code || entry.name || '',
      });
    }
  }
  return out;
}

function drawOakBackground(ctx) {
  // 暖阳橡木奶霜渐变底色
  const bgGrad = ctx.createLinearGradient(0, 0, POSTER_WIDTH, POSTER_HEIGHT);
  bgGrad.addColorStop(0, '#F6ECD8');
  bgGrad.addColorStop(0.52, '#EFE0C3');
  bgGrad.addColorStop(1, '#E8D2B0');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

  // 柔和顶部中心日光高光
  const sunGlow = ctx.createRadialGradient(540, 480, 40, 540, 480, 740);
  sunGlow.addColorStop(0, 'rgba(255, 251, 243, 0.72)');
  sunGlow.addColorStop(0.55, 'rgba(255, 248, 232, 0.28)');
  sunGlow.addColorStop(1, 'rgba(255, 248, 232, 0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

  // 右下角暖杏晕染
  const warmGlow = ctx.createRadialGradient(880, 1240, 20, 880, 1240, 520);
  warmGlow.addColorStop(0, 'rgba(243, 184, 134, 0.18)');
  warmGlow.addColorStop(1, 'rgba(243, 184, 134, 0)');
  ctx.fillStyle = warmGlow;
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

  // 细微手工网格圆点纹理
  ctx.fillStyle = 'rgba(136, 98, 62, 0.085)';
  const step = 36;
  for (let y = 28; y < POSTER_HEIGHT; y += step) {
    for (let x = 28; x < POSTER_WIDTH; x += step) {
      ctx.beginPath();
      ctx.arc(x, y, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 外框轻柔手账线框
  ctx.save();
  ctx.strokeStyle = 'rgba(124, 79, 50, 0.08)';
  ctx.lineWidth = 2;
  strokeRoundedRect(ctx, 26, 26, POSTER_WIDTH - 52, POSTER_HEIGHT - 52, 28);
  ctx.restore();
}

function drawTopBar(ctx, modeLabel, createdAt) {
  const y = 48;
  const pillH = 48;
  const labelText = String(modeLabel || '官方精品').trim() || '官方精品';
  const dateText = formatPosterDate(createdAt);

  ctx.save();
  ctx.font = `700 22px ${FONT_SANS}`;
  const textWidth = ctx.measureText(labelText).width;
  const pillW = Math.max(150, Math.ceil(textWidth + 68));
  const pillX = 88;

  ctx.shadowColor = 'rgba(189, 72, 56, 0.24)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;

  const pillGrad = ctx.createLinearGradient(pillX, y, pillX + pillW, y + pillH);
  pillGrad.addColorStop(0, '#EC7565');
  pillGrad.addColorStop(1, '#DF5A49');
  ctx.fillStyle = pillGrad;
  fillRoundedRect(ctx, pillX, y, pillW, pillH, pillH / 2);

  // 胶囊内左侧小豆豆点缀
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = 'rgba(255, 251, 243, 0.92)';
  ctx.beginPath();
  ctx.arc(pillX + 26, y + pillH / 2, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#E26252';
  ctx.beginPath();
  ctx.arc(pillX + 26, y + pillH / 2, 2.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#FFFDF9';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(labelText, pillX + 42, y + pillH / 2 + 1);

  // 右侧日期印章
  ctx.font = `600 23px ${FONT_SANS}`;
  const dateW = ctx.measureText(dateText).width;
  const datePillW = Math.ceil(dateW + 44);
  const datePillX = POSTER_WIDTH - 88 - datePillW;

  ctx.fillStyle = 'rgba(255, 251, 243, 0.72)';
  fillRoundedRect(ctx, datePillX, y + 3, datePillW, pillH - 6, (pillH - 6) / 2);
  ctx.strokeStyle = 'rgba(155, 118, 84, 0.24)';
  ctx.lineWidth = 1.5;
  strokeRoundedRect(ctx, datePillX, y + 3, datePillW, pillH - 6, (pillH - 6) / 2);

  ctx.fillStyle = '#735139';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(dateText, datePillX + datePillW / 2, y + pillH / 2 + 1);
  ctx.restore();
}

function drawWashiTape(ctx, cx, cy) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((1.8 * Math.PI) / 180);

  const w = 224;
  const h = 44;
  const hw = w / 2;
  const hh = h / 2;

  // 锯齿状胶带边缘路径
  ctx.beginPath();
  ctx.moveTo(-hw, -hh);
  ctx.lineTo(hw, -hh);
  const teeth = 6;
  for (let i = 0; i < teeth; i += 1) {
    const ty = -hh + ((i + 0.5) * h) / teeth;
    const ny = -hh + ((i + 1) * h) / teeth;
    ctx.lineTo(hw - 6, ty);
    ctx.lineTo(hw, ny);
  }
  ctx.lineTo(-hw, hh);
  for (let i = teeth - 1; i >= 0; i -= 1) {
    const ty = -hh + ((i + 0.5) * h) / teeth;
    const ny = -hh + (i * h) / teeth;
    ctx.lineTo(-hw + 6, ty);
    ctx.lineTo(-hw, ny);
  }
  ctx.closePath();

  ctx.shadowColor = 'rgba(90, 56, 30, 0.14)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = 'rgba(238, 134, 114, 0.52)';
  ctx.fill();

  // 斜向和纸纹理条纹
  ctx.shadowColor = 'transparent';
  ctx.clip();
  ctx.strokeStyle = 'rgba(255, 250, 240, 0.36)';
  ctx.lineWidth = 6;
  for (let sx = -w; sx < w; sx += 20) {
    ctx.beginPath();
    ctx.moveTo(sx, -hh - 8);
    ctx.lineTo(sx + 28, hh + 8);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(-hw + 1, -hh + 1, w - 2, h - 2);
  ctx.restore();
}

function drawCharmPlaceholder(ctx, cx, cy) {
  ctx.save();
  ctx.strokeStyle = 'rgba(176, 141, 106, 0.45)';
  ctx.lineWidth = 3;
  ctx.setLineDash([12, 10]);
  strokeRoundedRect(ctx, cx - 170, cy - 170, 340, 340, 28);
  ctx.setLineDash([]);

  // 绘制一颗迷你爱心拼豆徽章作优雅占位
  const heartRows = [
    '.RR.RR.',
    'RRRRRRR',
    'ROOOORR',
    '.RYYYR.',
    '..RRR..',
    '...R...',
  ];
  const colorMap = { R: '#E66858', O: '#F38B3C', Y: '#F9C74F' };
  const cell = 30;
  const ox = cx - (heartRows[0].length * cell) / 2 + cell / 2;
  const oy = cy - 28 - (heartRows.length * cell) / 2 + cell / 2;

  for (let r = 0; r < heartRows.length; r += 1) {
    for (let c = 0; c < heartRows[r].length; c += 1) {
      const ch = heartRows[r][c];
      if (ch === '.') continue;
      const bx = ox + c * cell;
      const by = oy + r * cell;
      ctx.fillStyle = colorMap[ch];
      ctx.beginPath();
      ctx.arc(bx, by, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FDF9F0';
      ctx.beginPath();
      ctx.arc(bx, by, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = '#9C7B5E';
  ctx.font = `600 24px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('手作拼豆纪念图', cx, cy + 106);
  ctx.restore();
}

function drawPolaroidCard(ctx, opts, charmImage) {
  const cardW = 860;
  const cardH = 980;
  const winSize = 760;
  const cx = POSTER_WIDTH / 2;
  const cy = 606;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((-0.8 * Math.PI) / 180);

  // 拍立得纸卡投影与主体
  ctx.save();
  ctx.shadowColor = 'rgba(72, 44, 22, 0.20)';
  ctx.shadowBlur = 42;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = '#FFFFFF';
  fillRoundedRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 16);
  ctx.restore();

  // 次级贴边微阴影与纸张边线
  ctx.strokeStyle = 'rgba(182, 152, 120, 0.28)';
  ctx.lineWidth = 1.5;
  strokeRoundedRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 16);

  // 方形相纸视窗 (760x760)
  const wx = -winSize / 2;
  const wy = -cardH / 2 + 50;

  ctx.save();
  drawRoundedRectPath(ctx, wx, wy, winSize, winSize, 10);
  ctx.clip();

  const paperGrad = ctx.createRadialGradient(0, wy + winSize / 2, 40, 0, wy + winSize / 2, 520);
  paperGrad.addColorStop(0, '#FFFDF7');
  paperGrad.addColorStop(1, '#F6EFE0');
  ctx.fillStyle = paperGrad;
  ctx.fillRect(wx, wy, winSize, winSize);

  // 视窗内浅暖方格圆点纸纹
  ctx.fillStyle = 'rgba(176, 146, 112, 0.24)';
  const dotStep = 24;
  for (let y = wy + 18; y < wy + winSize; y += dotStep) {
    for (let x = wx + 18; x < wx + winSize; x += dotStep) {
      ctx.beginPath();
      ctx.arc(x, y, 1.35, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 挂件主图
  const imgCenterY = wy + winSize / 2;
  if (charmImage && (charmImage.naturalWidth || charmImage.width)) {
    const iw = charmImage.naturalWidth || charmImage.width;
    const ih = charmImage.naturalHeight || charmImage.height;
    const maxBox = 676;
    const scale = Math.min(maxBox / iw, maxBox / ih);
    const dw = iw * scale;
    const dh = ih * scale;

    ctx.save();
    ctx.shadowColor = 'rgba(68, 44, 27, 0.16)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 10;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(charmImage, -dw / 2, imgCenterY - dh / 2, dw, dh);
    ctx.restore();
  } else {
    drawCharmPlaceholder(ctx, 0, imgCenterY);
  }

  // 视窗顶部轻微内凹阴影
  const innerTopShadow = ctx.createLinearGradient(0, wy, 0, wy + 14);
  innerTopShadow.addColorStop(0, 'rgba(92, 62, 34, 0.08)');
  innerTopShadow.addColorStop(1, 'rgba(92, 62, 34, 0)');
  ctx.fillStyle = innerTopShadow;
  ctx.fillRect(wx, wy, winSize, 14);

  ctx.restore();

  // 视窗内框线
  ctx.strokeStyle = 'rgba(196, 168, 136, 0.40)';
  ctx.lineWidth = 1.5;
  strokeRoundedRect(ctx, wx, wy, winSize, winSize, 10);

  // 拍立得下留白标题区
  const hasSubtitle = Boolean(opts.subtitle && String(opts.subtitle).trim());
  const titleText = String(opts.title || '我的拼豆作品').trim() || '我的拼豆作品';
  const authorName = String(opts.authorName || '手作玩家').trim() || '手作玩家';
  const partnerName = opts.partnerName ? String(opts.partnerName).trim() : '';
  const contributors = Array.isArray(opts.contributors) ? opts.contributors.filter((c) => c && c.name) : [];
  let creditText = `作者：${authorName}`;
  if (contributors.length > 1) {
    const names = contributors
      .slice(0, 4)
      .map((c) => (c.ratio ? `${c.name} ${c.ratio}%` : c.name))
      .join(' · ');
    const more = contributors.length > 4 ? ` 等${contributors.length}人` : '';
    creditText = `多人共创：${names}${more}`;
  } else if (partnerName) {
    creditText = `双人合拼：${authorName} × ${partnerName}`;
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#442C1B';

  let fontSize = 40;
  ctx.font = `800 ${fontSize}px ${FONT_SANS}`;
  while (fontSize > 28 && ctx.measureText(titleText).width > 720) {
    fontSize -= 2;
    ctx.font = `800 ${fontSize}px ${FONT_SANS}`;
  }
  const safeTitle = fitTextWithEllipsis(ctx, titleText, 720);

  if (hasSubtitle) {
    ctx.fillText(safeTitle, 0, 366);
    ctx.fillStyle = '#8C6C53';
    ctx.font = `500 21px ${FONT_SANS}`;
    const safeSub = fitTextWithEllipsis(ctx, String(opts.subtitle).trim(), 700);
    ctx.fillText(safeSub, 0, 410);
    ctx.fillStyle = '#73533C';
    ctx.font = `600 22px ${FONT_SANS}`;
    ctx.fillText(fitTextWithEllipsis(ctx, creditText, 700), 0, 450);
  } else {
    ctx.fillText(safeTitle, 0, 384);
    ctx.fillStyle = '#73533C';
    ctx.font = `600 23px ${FONT_SANS}`;
    ctx.fillText(fitTextWithEllipsis(ctx, creditText, 700), 0, 438);
  }

  // 右下角小小印章点缀
  ctx.save();
  ctx.translate(342, 434);
  ctx.rotate((-8 * Math.PI) / 180);
  ctx.strokeStyle = 'rgba(230, 104, 88, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 24, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(230, 104, 88, 0.58)';
  ctx.font = `700 13px ${FONT_SANS}`;
  ctx.fillText('手作', 0, -5);
  ctx.fillText('留念', 0, 10);
  ctx.restore();

  // 顶部中心半透明和纸胶带
  drawWashiTape(ctx, 0, -cardH / 2 + 2);

  ctx.restore();
}

function drawCraftBillCard(ctx, opts) {
  const bx = 96;
  const by = 1126;
  const bw = 888;
  const bh = 226;

  ctx.save();
  ctx.shadowColor = 'rgba(84, 54, 28, 0.10)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = '#FFFBF3';
  fillRoundedRect(ctx, bx, by, bw, bh, 24);
  ctx.restore();

  ctx.strokeStyle = 'rgba(210, 184, 152, 0.65)';
  ctx.lineWidth = 1.5;
  strokeRoundedRect(ctx, bx, by, bw, bh, 24);

  const beadCount = Math.max(0, Math.round(Number(opts.beadCount) || 0));
  const colorCount = Math.max(0, Math.round(Number(opts.colorCount) || 0));
  const gridLabel = String(opts.gridLabel || '50×50').trim() || '50×50';
  const elapsedSec = Number(opts.elapsedSec) || 0;

  const stats = [
    { label: '用豆', value: `${beadCount} 颗` },
    { label: '配色', value: `${colorCount} 色` },
    { label: '规格', value: gridLabel },
  ];
  if (elapsedSec > 0) {
    stats.push({ label: '耗时', value: formatDurationText(elapsedSec) });
  }

  const innerPadX = 28;
  const usableW = bw - innerPadX * 2;
  const colW = usableW / stats.length;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let i = 0; i < stats.length; i += 1) {
    const colCx = bx + innerPadX + colW * (i + 0.5);
    if (i > 0) {
      const divX = bx + innerPadX + colW * i;
      ctx.strokeStyle = '#EDE0CE';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(divX, by + 28);
      ctx.lineTo(divX, by + 92);
      ctx.stroke();
    }

    ctx.fillStyle = '#9A795E';
    ctx.font = `600 18px ${FONT_SANS}`;
    ctx.fillText(stats[i].label, colCx, by + 40);

    ctx.fillStyle = '#442C1B';
    let valFont = 27;
    ctx.font = `800 ${valFont}px ${FONT_SANS}`;
    while (valFont > 20 && ctx.measureText(stats[i].value).width > colW - 18) {
      valFont -= 1;
      ctx.font = `800 ${valFont}px ${FONT_SANS}`;
    }
    ctx.fillText(stats[i].value, colCx, by + 78);
  }
  ctx.restore();

  // 手作账单虚线分隔线
  ctx.save();
  ctx.strokeStyle = '#E4D3BD';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(bx + 32, by + 112);
  ctx.lineTo(bx + bw - 32, by + 112);
  ctx.stroke();
  ctx.restore();

  // 配色豆豆清单（最多 8 色）
  const swatches = normalizeSwatches(opts.colors);
  ctx.save();
  if (swatches.length === 0) {
    ctx.fillStyle = '#A6886D';
    ctx.font = `500 19px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('手工拼豆创作纪念清单', bx + bw / 2, by + 170);
  } else {
    const slotW = Math.min(104, usableW / swatches.length);
    const totalGroupW = slotW * swatches.length;
    const startX = bx + (bw - totalGroupW) / 2;
    const beadY = by + 152;
    const countY = by + 194;

    for (let i = 0; i < swatches.length; i += 1) {
      const sw = swatches[i];
      const scx = startX + slotW * (i + 0.5);

      // 外阴影与拼豆实体
      ctx.save();
      ctx.shadowColor = 'rgba(68, 44, 27, 0.14)';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = sw.hex;
      ctx.beginPath();
      ctx.arc(scx, beadY, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 拼豆外轮廓与高光、中心豆孔
      ctx.strokeStyle = 'rgba(68, 44, 27, 0.18)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(scx, beadY, 17, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(scx, beadY, 13, Math.PI * 1.1, Math.PI * 1.65);
      ctx.stroke();

      ctx.fillStyle = '#FFFBF3';
      ctx.beginPath();
      ctx.arc(scx, beadY, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(68, 44, 27, 0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // 数量标签
      ctx.fillStyle = '#6A4C36';
      ctx.font = `600 17px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const countText = sw.count > 0 ? `×${sw.count}` : (sw.label || sw.hex);
      ctx.fillText(fitTextWithEllipsis(ctx, countText, slotW - 8), scx, countY);
    }
  }
  ctx.restore();
}

function drawFooter(ctx) {
  const cy = 1396;
  const text = '小伴 · 豆豆工坊  HANDMADE BEAD STUDIO';

  ctx.save();
  ctx.font = `700 20px ${FONT_SANS}`;
  const textW = ctx.measureText(text).width;
  const iconSize = 24;
  const gap = 14;
  const totalW = iconSize + gap + textW;
  const startX = POSTER_WIDTH / 2 - totalW / 2;

  // 绘制 2×2 像素拼豆小图标
  const beadColors = ['#E66858', '#F38B3C', '#58A36D', '#6A9FD8'];
  const r = 5.2;
  const offsets = [
    [0, 0],
    [12, 0],
    [0, 12],
    [12, 12],
  ];
  const ix = startX + 6;
  const iy = cy - 6;

  for (let i = 0; i < 4; i += 1) {
    const bx = ix + offsets[i][0];
    const by = iy + offsets[i][1];
    ctx.fillStyle = beadColors[i];
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#EAD6B7';
    ctx.beginPath();
    ctx.arc(bx, by, 1.7, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#735139';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, startX + iconSize + gap, cy + 1);
  ctx.restore();
}

/**
 * 渲染 1080×1440 纪念手作拍立得分享海报
 * @param {object} options
 * @returns {Promise<string>} PNG Data URL
 */
export async function generateSharePoster(options = {}) {
  const opts = {
    title: '我的拼豆作品',
    subtitle: '',
    charmDataUrl: '',
    beadCount: 0,
    colorCount: 0,
    colors: [],
    elapsedSec: 0,
    modeLabel: '官方精品',
    authorName: '手作玩家',
    partnerName: null,
    createdAt: Date.now(),
    gridLabel: '50×50',
    ...options,
  };

  const canvas = document.createElement('canvas');
  canvas.width = POSTER_WIDTH;
  canvas.height = POSTER_HEIGHT;
  const ctx = canvas.getContext('2d');

  const charmImage = await loadImage(opts.charmDataUrl);

  drawOakBackground(ctx);
  drawTopBar(ctx, opts.modeLabel, opts.createdAt);
  drawPolaroidCard(ctx, opts, charmImage);
  drawCraftBillCard(ctx, opts);
  drawFooter(ctx);

  return canvas.toDataURL('image/png');
}
