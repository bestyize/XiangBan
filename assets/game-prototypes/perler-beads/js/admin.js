// 豆豆工坊 - 官方精品图纸管理后台逻辑

import {
  FREE_PALETTE,
  OFFICIAL_LEVEL_META,
  computeGridColorCounts,
  countGridBeads,
} from './patterns.js?v=2.4';
import {
  encodeShareBundle,
  decodeShareBundle,
  formatByteSize,
} from './board-codec.js?v=2.4';
import {
  loadImageFromFile,
  generateSampleImage,
  convertImageToBeadPattern,
} from './photo-converter.js?v=2.4';
import { loadAuthSession } from './account-auth.js?v=2.4';
import { extractShareShortCode } from './cloud.js?v=2.4';

const ADMIN_TOKEN_KEY = 'pindou_admin_jwt_v1';

const state = {
  token: null,
  tokenVia: 'admin_jwt',
  adminName: '',
  patterns: [],
  filterStatus: 'all',
  searchQuery: '',
  editingId: null,
  pendingDeleteId: null,
  loadedImage: null,
  draftBoard: null, // { width, height, grid, paletteList, beadCount, colorCount, token, binaryBytes, pieces }
  autoCoverDataUrl: '',
  customCoverDataUrl: '',
};

const $ = (id) => document.getElementById(id);

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

function showLoginError(msg) {
  const el = $('adminLoginError');
  if (!el) return;
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
  } else {
    el.textContent = msg;
    el.classList.remove('hidden');
  }
}

function showFormError(msg) {
  const el = $('formErrorBanner');
  if (!el) return;
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
  } else {
    el.textContent = msg;
    el.classList.remove('hidden');
  }
}

function getAuthHeaders(tokenOverride = null) {
  const tok = tokenOverride || state.token;
  if (!tok) return {};
  return {
    'X-Admin-Token': tok,
    Authorization: `Bearer ${tok}`,
  };
}

async function adminApiFetch(path, options = {}, tokenOverride = null) {
  const headers = {
    'Content-Type': 'application/json',
    ...getAuthHeaders(tokenOverride),
    ...(options.headers || {}),
  };
  const res = await fetch(path, {
    ...options,
    headers,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.message || `请求失败 (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function renderBeadPreview(canvas, grid, paletteMap, { bg = '#FFFDF9' } = {}) {
  if (!canvas || !Array.isArray(grid) || grid.length === 0) return '';
  const rows = grid.length;
  const cols = grid[0]?.length || 0;
  if (!cols || !rows) return '';

  const size = canvas.width;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  const pad = Math.round(size * 0.06);
  const cellSize = Math.min((size - pad * 2) / cols, (size - pad * 2) / rows);
  const startX = (size - cols * cellSize) / 2;
  const startY = (size - rows * cellSize) / 2;
  const radius = Math.max(1.2, cellSize * 0.46);
  const holeRadius = cellSize >= 5 ? radius * 0.28 : 0;

  for (let r = 0; r < rows; r += 1) {
    const rowStr = grid[r];
    if (!rowStr) continue;
    for (let c = 0; c < cols; c += 1) {
      const ch = rowStr[c];
      if (!ch || ch === '.') continue;
      const entry = paletteMap[ch];
      const hex = entry?.hex || '#E85D75';
      const cx = startX + (c + 0.5) * cellSize;
      const cy = startY + (r + 0.5) * cellSize;

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = hex;
      ctx.fill();

      if (holeRadius > 0) {
        ctx.beginPath();
        ctx.arc(cx, cy, holeRadius, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fill();
      }
    }
  }
  return canvas.toDataURL('image/png');
}

function normalizePaletteList(rawPalette, grid) {
  const counts = computeGridColorCounts(grid);
  const map = {};
  const entries = Array.isArray(rawPalette)
    ? rawPalette.map((item) => [item.key, item])
    : Object.entries(rawPalette || {});
  for (const [key, item] of entries) {
    if (!key || key === '.' || !item) continue;
    map[key] = {
      key,
      code: item.code || key,
      name: item.name || key,
      hex: item.hex || '#E85D75',
      count: counts[key] || item.count || 0,
    };
  }
  const freeMap = Object.fromEntries(FREE_PALETTE.map((c) => [c.key, c]));
  for (const [key, count] of Object.entries(counts)) {
    if (!map[key]) {
      const fb = freeMap[key];
      map[key] = {
        key,
        code: fb?.code || key,
        name: fb?.name || key,
        hex: fb?.hex || '#E85D75',
        count,
      };
    }
  }
  const list = Object.values(map).filter((c) => c.count > 0).sort((a, b) => b.count - a.count);
  return { map, list };
}

async function applyBoardData({
  width,
  height,
  grid,
  palette,
  pieces = [],
  suggestedName = '',
  suggestedId = '',
  existingToken = null,
}) {
  const normalizedGrid = grid.map((row) =>
    typeof row === 'string' ? row : Array.isArray(row) ? row.join('') : ''
  );
  const cols = width || (normalizedGrid[0]?.length || 0);
  const rows = height || normalizedGrid.length;
  if (cols < 8 || rows < 8 || cols > 200 || rows > 200) {
    throw new Error(`网格尺寸需在 8×8 到 200×200 之间（当前 ${cols}×${rows}）`);
  }
  const beadCount = countGridBeads(normalizedGrid);
  if (beadCount <= 0) {
    throw new Error('当前豆阵没有任何有效拼豆，请调整参数或检查导入数据');
  }
  const { map, list } = normalizePaletteList(palette, normalizedGrid);

  let token = existingToken;
  let binaryBytes = existingToken ? existingToken.length : 0;
  if (!token) {
    const bundled = await encodeShareBundle({
      title: suggestedName || $('fieldName').value.trim() || '官方精品图纸',
      mode: 'official',
      grid: normalizedGrid,
      palette: map,
      width: cols,
      height: rows,
    });
    token = bundled.code;
    binaryBytes = bundled.binaryBytes;
  }

  state.draftBoard = {
    width: cols,
    height: rows,
    grid: normalizedGrid,
    paletteMap: map,
    paletteList: list,
    beadCount,
    colorCount: list.length,
    token,
    binaryBytes,
    pieces: Array.isArray(pieces) ? pieces : [],
  };

  // 渲染高清 420×420 封面预览
  const previewCanvas = $('previewCanvas');
  renderBeadPreview(previewCanvas, normalizedGrid, map);

  const offscreen = document.createElement('canvas');
  offscreen.width = 480;
  offscreen.height = 480;
  state.autoCoverDataUrl = renderBeadPreview(offscreen, normalizedGrid, map);

  $('previewEmptyHint').classList.add('hidden');
  $('previewMetrics').innerHTML = `
    <span>规格：<strong>${cols}×${rows}</strong></span>
    <span>豆数：<strong>${beadCount} 颗</strong></span>
    <span>色数：<strong>${list.length} 色</strong></span>
    <span>压缩体积：<strong>${formatByteSize(binaryBytes)}</strong></span>
  `;

  const swatchesEl = $('previewSwatches');
  swatchesEl.innerHTML = list
    .map(
      (c) => `
      <span class="swatch-chip" title="${c.name} (${c.code}) · ${c.count} 颗">
        <span class="swatch-dot" style="background:${c.hex}"></span>
        <span>${c.code}</span>
        <span>×${c.count}</span>
      </span>`
    )
    .join('');

  // 自动建议主/辅主题色
  if (!state.editingId && list.length > 0) {
    setColorField('fieldThemeAccent', list[0].hex);
    if (list[1]) setColorField('fieldThemeSecondary', list[1].hex);
  }
  if (!state.editingId && suggestedName && !$('fieldName').value.trim()) {
    $('fieldName').value = suggestedName.slice(0, 40);
  }
  if (!state.editingId && suggestedId && !$('fieldId').value.trim()) {
    $('fieldId').value = suggestedId.toLowerCase().replace(/[^a-z0-9-_]/g, '-').slice(0, 64);
  }
  if (!state.editingId && !$('fieldTag').value.trim()) {
    $('fieldTag').value = `官方精选 · ${cols}×${rows}`;
  }
  updateCoverThumbUI();
  showFormError('');
}

function setColorField(baseId, hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
  $(baseId).value = hex;
  $(`${baseId}Hex`).value = hex.toUpperCase();
}

function updateCoverThumbUI() {
  const thumb = $('coverThumbImg');
  const note = $('coverThumbNote');
  const resetBtn = $('btnResetCover');
  if (state.customCoverDataUrl) {
    thumb.src = state.customCoverDataUrl;
    thumb.classList.remove('hidden');
    note.textContent = '已启用自定义精绘成品封面';
    resetBtn.classList.remove('hidden');
  } else if (state.autoCoverDataUrl) {
    thumb.src = state.autoCoverDataUrl;
    thumb.classList.remove('hidden');
    note.textContent = '使用实时渲染的高清拼豆图作为封面';
    resetBtn.classList.add('hidden');
  } else {
    thumb.classList.add('hidden');
    note.textContent = '默认使用高清拼豆渲染图作为封面';
    resetBtn.classList.add('hidden');
  }
}

async function runImageConvert(suggestedName = '') {
  if (!state.loadedImage) {
    showToast('请先选择本地图片或点击示例图');
    return;
  }
  const gridWidth = Number($('convWidth').value) || 50;
  const gridHeight = Number($('convHeight').value) || 50;
  const maxColors = Number($('convMaxColors').value) || 12;
  const contrast = Number($('convContrast').value) || 0;
  const saturation = Number($('convSaturation').value) || 0;
  const removeBg = $('convRemoveBg').checked;

  try {
    const result = convertImageToBeadPattern(state.loadedImage, {
      palette: FREE_PALETTE,
      gridWidth,
      gridHeight,
      maxColors,
      contrast,
      saturation,
      removeBg,
    });
    await applyBoardData({
      width: result.width,
      height: result.height,
      grid: result.grid,
      palette: result.paletteList || result.palette,
      suggestedName,
    });
    showToast(`已生成 ${result.width}×${result.height} 拼豆图纸（${result.beadCount} 颗豆）`);
  } catch (err) {
    showFormError(err.message || '图片转换失败');
  }
}

async function handleImageFile(file) {
  if (!file) return;
  try {
    const img = await loadImageFromFile(file);
    state.loadedImage = img;
    const baseName = file.name.replace(/\.[^.]+$/, '');
    await runImageConvert(baseName);
  } catch (err) {
    showFormError(`读取图片失败：${err.message}`);
  }
}

async function handleParseJsonText(rawText) {
  const clean = (rawText || '').trim();
  if (!clean) {
    showFormError('请先粘贴或选择 layout.json 文件');
    return;
  }
  try {
    const raw = JSON.parse(clean);
    if (!Array.isArray(raw.grid) || raw.grid.length === 0) {
      throw new Error('JSON 中缺少有效的 grid 数组');
    }
    await applyBoardData({
      width: raw.columns || raw.width || raw.grid[0].length,
      height: raw.rows || raw.height || raw.grid.length,
      grid: raw.grid,
      palette: raw.palette || FREE_PALETTE,
      pieces: raw.pieces || [],
      suggestedName: raw.name || '',
      suggestedId: raw.id || '',
    });
    showToast('已成功解析 layout.json 并压缩为 DDB1 豆阵');
  } catch (err) {
    showFormError(`JSON 解析失败：${err.message}`);
  }
}

async function handleParseTokenText(rawText) {
  const clean = (rawText || '').trim();
  if (!clean) {
    showFormError('请先粘贴 DDB1: 口令或分享链接');
    return;
  }
  try {
    let tokenText = clean;
    let fallbackName = '';
    if (!clean.includes('DDB1:')) {
      const code = extractShareShortCode(clean);
      if (!code) {
        throw new Error('未识别到 DDB1: 口令或 /s/ 分享短码');
      }
      const res = await fetch(`/api/shares/${encodeURIComponent(code)}`);
      const data = await res.json();
      if (!res.ok || !data?.token) {
        throw new Error(data?.message || '拉取分享作品失败');
      }
      tokenText = data.token;
      fallbackName = data.title || '';
    }
    const decoded = await decodeShareBundle(tokenText);
    await applyBoardData({
      width: decoded.width,
      height: decoded.height,
      grid: decoded.grid,
      palette: decoded.paletteList || decoded.palette,
      suggestedName: fallbackName || decoded.title || '',
      existingToken: tokenText.match(/DDB1:[A-Za-z0-9_-]+/)?.[0] || null,
    });
    showToast(`已收编豆阵：${decoded.width}×${decoded.height}（${decoded.beadCount} 颗豆）`);
  } catch (err) {
    showFormError(`解码失败：${err.message}`);
  }
}

function resetEditor() {
  state.editingId = null;
  state.draftBoard = null;
  state.autoCoverDataUrl = '';
  state.customCoverDataUrl = '';

  $('editorHeading').textContent = '发布新官方精品图纸';
  $('editorSubheading').textContent = '支持图片一键像素化转豆阵、导入 layout.json 或收编玩家分享码';
  $('btnResetEditor').classList.add('hidden');
  $('btnSubmitPattern').textContent = '✨ 发布官方精品图纸';
  $('fieldId').disabled = false;

  $('fieldName').value = '';
  $('fieldId').value = '';
  $('fieldSubtitle').value = '';
  $('fieldTag').value = '';
  $('fieldDifficulty').value = '经典精致';
  $('fieldSortOrder').value = '10';
  $('fieldStatus').value = 'published';
  setColorField('fieldThemeAccent', '#E85D75');
  setColorField('fieldThemeSecondary', '#5E8C6A');

  const ctx = $('previewCanvas').getContext('2d');
  ctx.clearRect(0, 0, $('previewCanvas').width, $('previewCanvas').height);
  $('previewEmptyHint').classList.remove('hidden');
  $('previewMetrics').innerHTML = `
    <span>规格：<strong>--</strong></span>
    <span>豆数：<strong>--</strong></span>
    <span>色数：<strong>--</strong></span>
    <span>压缩体积：<strong>--</strong></span>
  `;
  $('previewSwatches').innerHTML = '';
  updateCoverThumbUI();
  showFormError('');
  renderPatternList();
}

async function startEditPattern(pattern) {
  state.editingId = pattern.id;
  state.customCoverDataUrl = pattern.coverDataUrl || '';

  $('editorHeading').textContent = `编辑官方图纸：${pattern.name}`;
  $('editorSubheading').textContent = `ID: ${pattern.id} · 可修改元数据、排序权重、上下架状态或重新替换豆阵`;
  $('btnResetEditor').classList.remove('hidden');
  $('btnSubmitPattern').textContent = '💾 保存图纸修改';
  $('fieldId').value = pattern.id;
  $('fieldId').disabled = true;

  $('fieldName').value = pattern.name || '';
  $('fieldSubtitle').value = pattern.subtitle || '';
  $('fieldTag').value = pattern.tag || '';
  $('fieldDifficulty').value = pattern.difficulty || '官方精选';
  $('fieldSortOrder').value = String(pattern.sortOrder ?? 10);
  $('fieldStatus').value = pattern.status || 'published';
  setColorField('fieldThemeAccent', pattern.theme?.accent || '#E85D75');
  setColorField('fieldThemeSecondary', pattern.theme?.secondary || '#5E8C6A');

  try {
    const decoded = await decodeShareBundle(pattern.token);
    await applyBoardData({
      width: pattern.width || decoded.width,
      height: pattern.height || decoded.height,
      grid: decoded.grid,
      palette: (Array.isArray(pattern.palette) && pattern.palette.length > 0)
        ? pattern.palette
        : decoded.paletteList,
      pieces: pattern.pieces || [],
      existingToken: pattern.token,
    });
  } catch (err) {
    showFormError(`载入原豆阵预览失败：${err.message}`);
  }
  renderPatternList();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function loadCloudPatterns() {
  try {
    const data = await adminApiFetch('/api/admin/patterns');
    state.patterns = Array.isArray(data?.items) ? data.items : [];
    renderStats();
    renderPatternList();
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      logoutAdmin('管理员登录已失效，请重新登录');
      return;
    }
    showToast(`拉取图纸列表失败：${err.message}`);
  }
}

function renderStats() {
  const published = state.patterns.filter((p) => p.status === 'published');
  const other = state.patterns.filter((p) => p.status !== 'published');
  const totalBeads = state.patterns.reduce((sum, p) => sum + (Number(p.beadCount) || 0), 0);

  $('statPublished').textContent = String(published.length);
  $('statDraft').textContent = String(other.length);
  $('statBuiltin').textContent = String(OFFICIAL_LEVEL_META.length);
  $('statTotalBeads').textContent = totalBeads.toLocaleString();
}

function statusLabel(status) {
  if (status === 'published') return { text: '已上架', cls: 'status-published' };
  if (status === 'draft') return { text: '草稿', cls: 'status-draft' };
  return { text: '已下架', cls: 'status-archived' };
}

function renderPatternList() {
  const container = $('cloudPatternList');
  if (!container) return;

  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.patterns.filter((item) => {
    if (state.filterStatus !== 'all' && item.status !== state.filterStatus) return false;
    if (!q) return true;
    return (
      (item.name || '').toLowerCase().includes(q) ||
      (item.id || '').toLowerCase().includes(q) ||
      (item.tag || '').toLowerCase().includes(q)
    );
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">${
      state.patterns.length === 0
        ? '还没有发布云端官方精品图纸，直接在左侧上传图片或导入 JSON 即可上架 ✨'
        : '没有符合当前筛选条件的图纸'
    }</div>`;
    return;
  }

  container.innerHTML = '';
  for (const item of filtered) {
    const st = statusLabel(item.status);
    const thumbSrc = item.coverDataUrl || item.fusedSrc || item.placedSrc || './icon.webp';
    const card = document.createElement('div');
    card.className = `pattern-item${state.editingId === item.id ? ' editing' : ''}`;
    card.innerHTML = `
      <img class="pattern-thumb" src="${thumbSrc}" alt="${escapeAttr(item.name)}">
      <div class="pattern-item-body">
        <div class="pattern-item-head">
          <span class="pattern-item-title">${escapeHtml(item.name)}</span>
          <span class="status-badge ${st.cls}">${st.text}</span>
          <span class="pattern-item-id">#${escapeHtml(item.id)}</span>
        </div>
        <div class="pattern-item-meta">
          ${item.width}×${item.height} · ${item.beadCount} 颗豆 · ${item.colorCount} 色 · 排序 ${item.sortOrder} · ${escapeHtml(item.tag || item.difficulty || '')}
        </div>
        <div class="pattern-item-actions">
          <button type="button" class="btn-mini accent" data-act="edit">编辑</button>
          <button type="button" class="btn-mini" data-act="toggle">${item.status === 'published' ? '下架' : '上架'}</button>
          <button type="button" class="btn-mini" data-act="top">置顶</button>
          <a class="btn-mini" href="/?official=${encodeURIComponent(item.id)}" target="_blank" rel="noopener">试玩 ↗</a>
          <button type="button" class="btn-mini danger" data-act="delete">删除</button>
        </div>
      </div>
    `;

    card.querySelector('[data-act="edit"]').addEventListener('click', () => startEditPattern(item));
    card.querySelector('[data-act="toggle"]').addEventListener('click', async () => {
      const nextStatus = item.status === 'published' ? 'draft' : 'published';
      try {
        await adminApiFetch(`/api/admin/patterns/${encodeURIComponent(item.id)}`, {
          method: 'PUT',
          body: JSON.stringify({ status: nextStatus }),
        });
        showToast(nextStatus === 'published' ? `「${item.name}」已上架到工坊首页` : `「${item.name}」已转为草稿下架`);
        await loadCloudPatterns();
      } catch (err) {
        showToast(`操作失败：${err.message}`);
      }
    });
    card.querySelector('[data-act="top"]').addEventListener('click', async () => {
      const minOrder = state.patterns.reduce((m, p) => Math.min(m, Number(p.sortOrder) || 0), 10);
      const nextOrder = Math.max(-9999, minOrder - 1);
      try {
        await adminApiFetch(`/api/admin/patterns/${encodeURIComponent(item.id)}`, {
          method: 'PUT',
          body: JSON.stringify({ sortOrder: nextOrder }),
        });
        showToast(`已将「${item.name}」置顶（排序 ${nextOrder}）`);
        await loadCloudPatterns();
      } catch (err) {
        showToast(`置顶失败：${err.message}`);
      }
    });
    card.querySelector('[data-act="delete"]').addEventListener('click', () => {
      state.pendingDeleteId = item.id;
      $('deleteConfirmDesc').textContent = `确认永久删除官方精品图纸「${item.name}」（${item.id}）吗？此操作不可恢复。`;
      $('deleteConfirmModal').classList.remove('hidden');
    });

    container.appendChild(card);
  }
}

function renderBuiltinList() {
  const el = $('builtinPatternList');
  if (!el) return;
  el.innerHTML = OFFICIAL_LEVEL_META.map(
    (m) => `
      <div class="builtin-card">
        <img src="${m.fusedSrc || m.placedSrc}" alt="${escapeAttr(m.name)}">
        <div>
          <div class="builtin-card-title">${escapeHtml(m.name)}</div>
          <div class="builtin-card-sub">${m.id} · ${m.beadCount} 颗豆 · ${m.colorCount} 色</div>
        </div>
      </div>`
  ).join('');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/"/g, '&quot;');
}

async function handleSubmitPattern(event) {
  event.preventDefault();
  showFormError('');

  const name = $('fieldName').value.trim();
  if (!name) {
    showFormError('请输入图纸名称');
    return;
  }
  if (!state.draftBoard?.token) {
    showFormError('请先通过图片转换、JSON 导入或分享码生成拼豆豆阵');
    return;
  }

  const coverDataUrl = state.customCoverDataUrl || state.autoCoverDataUrl || '';
  const payload = {
    name,
    subtitle: $('fieldSubtitle').value.trim(),
    tag: $('fieldTag').value.trim(),
    difficulty: $('fieldDifficulty').value,
    width: state.draftBoard.width,
    height: state.draftBoard.height,
    beadCount: state.draftBoard.beadCount,
    colorCount: state.draftBoard.colorCount,
    themeAccent: $('fieldThemeAccentHex').value.trim() || '#E85D75',
    themeSecondary: $('fieldThemeSecondaryHex').value.trim() || '#5E8C6A',
    coverDataUrl,
    token: state.draftBoard.token,
    palette: state.draftBoard.paletteList,
    pieces: state.draftBoard.pieces || [],
    status: $('fieldStatus').value,
    sortOrder: Number($('fieldSortOrder').value) || 10,
  };

  const btn = $('btnSubmitPattern');
  btn.disabled = true;
  try {
    if (state.editingId) {
      await adminApiFetch(`/api/admin/patterns/${encodeURIComponent(state.editingId)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      showToast(`已保存「${name}」的修改`);
    } else {
      const customId = $('fieldId').value.trim();
      if (customId) payload.id = customId;
      await adminApiFetch('/api/admin/patterns', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast(payload.status === 'published' ? `✨「${name}」已上架至豆豆工坊官方精品！` : `已将「${name}」存为草稿`);
    }
    resetEditor();
    await loadCloudPatterns();
  } catch (err) {
    showFormError(err.message || '保存失败');
  } finally {
    btn.disabled = false;
  }
}

async function enterDashboard(token, username, via) {
  state.token = token;
  state.adminName = username;
  state.tokenVia = via;

  $('adminLoginGate').classList.add('hidden');
  $('adminDashboard').classList.remove('hidden');
  $('adminIdentityBadge').textContent =
    via === 'xiangban_allowlist' ? `相伴管理员 · ${username}` : `管理员 · ${username}`;

  renderBuiltinList();
  await loadCloudPatterns();
}

function logoutAdmin(notice = '') {
  localStorage.removeItem(ADMIN_TOKEN_KEY);
  state.token = null;
  state.patterns = [];
  $('adminDashboard').classList.add('hidden');
  $('adminLoginGate').classList.remove('hidden');
  if (notice) showLoginError(notice);
}

async function tryAutoLogin() {
  // 1. 检查已缓存的 Admin JWT
  const savedJwt = localStorage.getItem(ADMIN_TOKEN_KEY);
  if (savedJwt) {
    try {
      const me = await adminApiFetch('/api/admin/me', {}, savedJwt);
      if (me?.ok) {
        await enterDashboard(savedJwt, me.username, me.via);
        return;
      }
    } catch {
      localStorage.removeItem(ADMIN_TOKEN_KEY);
    }
  }

  // 2. 检查当前浏览器是否已有相伴统一账号会话（若是白名单管理员可一键进入）
  const xbSession = loadAuthSession();
  if (xbSession?.accessToken) {
    $('xbAllowlistBox').classList.remove('hidden');
  }
}

function bindEvents() {
  // 账密登录
  $('adminLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showLoginError('');
    const username = $('adminUsername').value.trim();
    const password = $('adminPassword').value;
    const btn = $('btnAdminLogin');
    btn.disabled = true;
    try {
      const data = await adminApiFetch('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      localStorage.setItem(ADMIN_TOKEN_KEY, data.token);
      $('adminPassword').value = '';
      await enterDashboard(data.token, data.username, 'admin_jwt');
      showToast('已登录官方精品图纸管理后台');
    } catch (err) {
      showLoginError(err.message || '登录失败');
    } finally {
      btn.disabled = false;
    }
  });

  // 相伴白名单账号一键进入
  $('btnLoginViaXiangban').addEventListener('click', async () => {
    showLoginError('');
    const xbSession = loadAuthSession();
    if (!xbSession?.accessToken) {
      showLoginError('未检测到相伴登录会话，请先在工坊前台登录相伴账号');
      return;
    }
    try {
      const me = await adminApiFetch('/api/admin/me', {}, xbSession.accessToken);
      await enterDashboard(xbSession.accessToken, me.username, me.via);
      showToast('已通过相伴管理员白名单进入后台');
    } catch (err) {
      showLoginError(err.message || '当前相伴账号没有管理后台权限');
    }
  });

  $('btnRefreshPatterns').addEventListener('click', () => loadCloudPatterns());
  $('btnAdminLogout').addEventListener('click', () => logoutAdmin());
  $('btnResetEditor').addEventListener('click', () => resetEditor());

  // 3 种导入方式 Tab 切换
  document.querySelectorAll('.source-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.source-tab').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const target = tab.dataset.sourceTab;
      $('sourcePaneImage').classList.toggle('hidden', target !== 'image');
      $('sourcePaneJson').classList.toggle('hidden', target !== 'json');
      $('sourcePaneToken').classList.toggle('hidden', target !== 'token');
    });
  });

  // 图片上传与拖拽
  $('btnPickImage').addEventListener('click', () => $('inputPatternImage').click());
  $('inputPatternImage').addEventListener('change', (e) => handleImageFile(e.target.files?.[0]));

  const dropzone = $('imageDropzone');
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    handleImageFile(e.dataTransfer?.files?.[0]);
  });

  // 示例图按钮
  document.querySelectorAll('.sample-img-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.sample;
      const sampleCanvas = generateSampleImage(id);
      state.loadedImage = sampleCanvas;
      const nameMap = {
        'sunset-cat': '落日橘猫',
        'matcha-cup': '抹茶圣代',
        'rainbow-cloud': '彩虹云朵',
      };
      await runImageConvert(nameMap[id] || '示例图纸');
    });
  });

  // 网格预设
  document.querySelectorAll('#gridPresetGroup .pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('#gridPresetGroup .pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      $('convWidth').value = pill.dataset.w;
      $('convHeight').value = pill.dataset.h;
      if (state.loadedImage) runImageConvert();
    });
  });

  $('convMaxColors').addEventListener('input', (e) => {
    $('convMaxColorsVal').textContent = e.target.value;
  });
  $('convContrast').addEventListener('input', (e) => {
    $('convContrastVal').textContent = e.target.value;
  });
  $('convSaturation').addEventListener('input', (e) => {
    $('convSaturationVal').textContent = e.target.value;
  });
  $('btnReconvert').addEventListener('click', () => runImageConvert());

  // JSON 导入
  $('btnPickJson').addEventListener('click', () => $('inputPatternJson').click());
  $('inputPatternJson').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    $('inputJsonText').value = text;
    await handleParseJsonText(text);
  });
  $('btnParseJson').addEventListener('click', () => handleParseJsonText($('inputJsonText').value));

  // DDB1 / 分享码收编
  $('btnParseToken').addEventListener('click', () => handleParseTokenText($('inputTokenText').value));

  // 自定义精绘成品封面
  $('btnPickCustomCover').addEventListener('click', () => $('inputCustomCover').click());
  $('inputCustomCover').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const img = await loadImageFromFile(file);
      const maxDim = 640;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      state.customCoverDataUrl = c.toDataURL('image/webp', 0.88);
      updateCoverThumbUI();
      showToast('已载入自定义精绘封面');
    } catch (err) {
      showToast(`读取封面图失败：${err.message}`);
    }
  });
  $('btnResetCover').addEventListener('click', () => {
    state.customCoverDataUrl = '';
    updateCoverThumbUI();
  });

  // 颜色选择器双向同步
  for (const baseId of ['fieldThemeAccent', 'fieldThemeSecondary']) {
    $(baseId).addEventListener('input', (e) => {
      $(`${baseId}Hex`).value = e.target.value.toUpperCase();
    });
    $(`${baseId}Hex`).addEventListener('input', (e) => {
      const val = e.target.value.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(val)) {
        $(baseId).value = val;
      }
    });
  }

  // 提交发布 / 保存
  $('patternMetaForm').addEventListener('submit', handleSubmitPattern);

  // 状态筛选 & 搜索
  document.querySelectorAll('#statusFilterGroup .pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('#statusFilterGroup .pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      state.filterStatus = pill.dataset.status;
      renderPatternList();
    });
  });
  $('searchPatternInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value || '';
    renderPatternList();
  });

  // 删除确认弹窗
  $('btnCancelDelete').addEventListener('click', () => {
    state.pendingDeleteId = null;
    $('deleteConfirmModal').classList.add('hidden');
  });
  $('btnConfirmDelete').addEventListener('click', async () => {
    const id = state.pendingDeleteId;
    if (!id) return;
    $('deleteConfirmModal').classList.add('hidden');
    state.pendingDeleteId = null;
    try {
      await adminApiFetch(`/api/admin/patterns/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (state.editingId === id) resetEditor();
      showToast(`已删除官方图纸「${id}」`);
      await loadCloudPatterns();
    } catch (err) {
      showToast(`删除失败：${err.message}`);
    }
  });
}

bindEvents();
tryAutoLogin();
