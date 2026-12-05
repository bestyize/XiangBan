// 豆豆工坊 - 超紧凑二进制拼豆画板编解码器（纯 ES 模块，零外部依赖）
// 支持密集矩阵 / 稀疏坐标双模式、可选 deflate-raw 压缩与 DDB1: 分享码提取

export const SHARE_PREFIX = 'DDB1:';

const FORMAT_VERSION = 1;
const HEADER_FIXED_BYTES = 12;
const MAX_TITLE_BYTES = 72;
const MAX_DENSE_CELLS = 40000;
const MAX_GRID_EXPAND_CELLS = 65536;
const FLAG_SPARSE = 0x01;
const FLAG_DEFLATE_RAW = 0x02;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });

/**
 * 将字节数组编码为 URL 安全的 Base64URL 字符串（无 + / =）
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function bytesToBase64Url(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('bytesToBase64Url expects a Uint8Array');
  }
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * 将 Base64URL 字符串解码为 Uint8Array
 * @param {string} base64Url
 * @returns {Uint8Array}
 */
export function base64UrlToBytes(base64Url) {
  if (typeof base64Url !== 'string' || !base64Url) {
    throw new Error('无效的 Base64URL 数据：内容为空');
  }
  if (!/^[A-Za-z0-9_-]+$/.test(base64Url)) {
    throw new Error('无效的 Base64URL 数据：包含非法字符');
  }
  let base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (base64.length % 4)) % 4;
  if (padLen > 0) {
    base64 += '='.repeat(padLen);
  }
  let binary;
  try {
    binary = atob(base64);
  } catch (err) {
    throw new Error(`Base64URL 解码失败: ${err.message}`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * 格式化字节大小为人类可读文本
 * @param {number} bytes
 * @returns {string}
 */
export function formatByteSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) {
    return '0 B';
  }
  if (n < 1024) {
    return `${Math.round(n)} B`;
  }
  if (n < 1024 * 1024) {
    return `${(n / 1024).toFixed(1)} KB`;
  }
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function parseHexRgb(hex) {
  if (typeof hex !== 'string') return [136, 136, 136];
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  return [136, 136, 136];
}

function rgbToHex(r, g, b) {
  const toHex = (v) => (v & 0xff).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function truncateUtf8Bytes(text, maxBytes) {
  const str = typeof text === 'string' ? text : '';
  const raw = textEncoder.encode(str);
  if (raw.length <= maxBytes) {
    return raw;
  }
  let acc = '';
  for (const ch of str) {
    const next = acc + ch;
    if (textEncoder.encode(next).length > maxBytes) {
      break;
    }
    acc = next;
  }
  return textEncoder.encode(acc);
}

function normalizePaletteMap(palette) {
  const map = new Map();
  if (!palette) return map;
  const entries = Array.isArray(palette)
    ? palette.map((item) => [item?.key, item])
    : Object.entries(palette);

  for (const [key, entry] of entries) {
    if (!key || key === '.' || !entry || typeof entry !== 'object') continue;
    const strKey = String(key);
    map.set(strKey, {
      key: strKey,
      code: entry.code || strKey,
      name: entry.name || strKey,
      hex: entry.hex || '#888888',
    });
  }
  return map;
}

function extractBeadsFromInputs({ cells, grid }) {
  const beads = [];
  const cellsObj = {};

  if (cells instanceof Map || (cells && typeof cells === 'object' && !Array.isArray(cells))) {
    const iter = cells instanceof Map ? cells.entries() : Object.entries(cells);
    for (const [coordKey, colorKey] of iter) {
      if (!colorKey || colorKey === '.') continue;
      const commaIdx = String(coordKey).indexOf(',');
      if (commaIdx <= 0) continue;
      const x = Number(coordKey.slice(0, commaIdx));
      const y = Number(coordKey.slice(commaIdx + 1));
      if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
      const keyStr = String(colorKey);
      beads.push({ x, y, key: keyStr });
      cellsObj[`${x},${y}`] = keyStr;
    }
    return { beads, cellsObj };
  }

  if (Array.isArray(grid)) {
    for (let r = 0; r < grid.length; r += 1) {
      const row = grid[r];
      if (!row) continue;
      for (let c = 0; c < row.length; c += 1) {
        const ch = row[c];
        if (ch && ch !== '.') {
          const keyStr = String(ch);
          beads.push({ x: c, y: r, key: keyStr });
          cellsObj[`${c},${r}`] = keyStr;
        }
      }
    }
  }

  return { beads, cellsObj };
}

function pickKeyCharCode(origKey, usedCodes) {
  if (typeof origKey === 'string' && origKey.length === 1) {
    const code = origKey.charCodeAt(0);
    if (code > 0 && code <= 255 && code !== 46 && !usedCodes.has(code)) {
      usedCodes.add(code);
      return code;
    }
  }
  // 回退分配可打印 ASCII 字符（跳过 '.' = 46）
  for (let code = 65; code <= 90; code += 1) {
    if (!usedCodes.has(code)) {
      usedCodes.add(code);
      return code;
    }
  }
  for (let code = 97; code <= 122; code += 1) {
    if (!usedCodes.has(code)) {
      usedCodes.add(code);
      return code;
    }
  }
  for (let code = 33; code <= 254; code += 1) {
    if (code !== 46 && !usedCodes.has(code)) {
      usedCodes.add(code);
      return code;
    }
  }
  throw new Error('调色板颜色数量超出单字节键上限（最多 255 种颜色）');
}

function buildUncompressedPayload({ title = '拼豆作品', cells, grid, palette }) {
  const { beads, cellsObj } = extractBeadsFromInputs({ cells, grid });
  const paletteMap = normalizePaletteMap(palette);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < beads.length; i += 1) {
    const { x, y } = beads[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const isEmpty = beads.length === 0;
  const originX = isEmpty ? 0 : minX;
  const originY = isEmpty ? 0 : minY;
  const width = isEmpty ? 0 : maxX - minX + 1;
  const height = isEmpty ? 0 : maxY - minY + 1;

  if (originX < -32768 || originX > 32767 || originY < -32768 || originY > 32767) {
    throw new Error('画板原点坐标超出 int16 范围 (-32768..32767)');
  }

  // 构建实际使用的调色板索引（1-based）
  const colorList = [];
  const keyToIndex = new Map();
  const usedCharCodes = new Set();

  for (let i = 0; i < beads.length; i += 1) {
    const { key } = beads[i];
    if (keyToIndex.has(key)) continue;
    if (colorList.length >= 255) {
      throw new Error('单幅作品最多支持 255 种颜色');
    }
    const meta = paletteMap.get(key);
    const [r, g, b] = parseHexRgb(meta?.hex);
    const keyCharCode = pickKeyCharCode(key, usedCharCodes);
    colorList.push({ key, keyCharCode, r, g, b });
    keyToIndex.set(key, colorList.length); // 1-based
  }

  const titleBytes = truncateUtf8Bytes(title, MAX_TITLE_BYTES);
  const paletteLen = colorList.length;

  const totalCells = width * height;
  const useDense =
    !isEmpty &&
    width <= 65535 &&
    height <= 65535 &&
    totalCells > 0 &&
    totalCells <= beads.length * 5 + 32 &&
    totalCells <= MAX_DENSE_CELLS;

  const flags = useDense ? 0 : FLAG_SPARSE;

  const headerSize = HEADER_FIXED_BYTES + titleBytes.length + paletteLen * 4;
  const header = new Uint8Array(headerSize);
  const headerView = new DataView(header.buffer);

  headerView.setUint8(0, FORMAT_VERSION);
  headerView.setUint8(1, flags);
  headerView.setInt16(2, originX, true);
  headerView.setInt16(4, originY, true);
  headerView.setUint16(6, Math.min(65535, width), true);
  headerView.setUint16(8, Math.min(65535, height), true);
  headerView.setUint8(10, paletteLen);
  headerView.setUint8(11, titleBytes.length);
  header.set(titleBytes, HEADER_FIXED_BYTES);

  let pOffset = HEADER_FIXED_BYTES + titleBytes.length;
  for (let i = 0; i < paletteLen; i += 1) {
    const c = colorList[i];
    header[pOffset] = c.keyCharCode;
    header[pOffset + 1] = c.r;
    header[pOffset + 2] = c.g;
    header[pOffset + 3] = c.b;
    pOffset += 4;
  }

  let body;
  if (useDense) {
    body = new Uint8Array(totalCells);
    for (let i = 0; i < beads.length; i += 1) {
      const { x, y, key } = beads[i];
      const idx = (y - originY) * width + (x - originX);
      body[idx] = keyToIndex.get(key);
    }
  } else {
    body = new Uint8Array(4 + beads.length * 5);
    const bodyView = new DataView(body.buffer);
    bodyView.setUint32(0, beads.length, true);
    let bOffset = 4;
    for (let i = 0; i < beads.length; i += 1) {
      const { x, y, key } = beads[i];
      if (x < -32768 || x > 32767 || y < -32768 || y > 32767) {
        throw new Error(`豆子坐标 (${x}, ${y}) 超出 int16 范围 (-32768..32767)`);
      }
      bodyView.setInt16(bOffset, x, true);
      bodyView.setInt16(bOffset + 2, y, true);
      bodyView.setUint8(bOffset + 4, keyToIndex.get(key));
      bOffset += 5;
    }
  }

  const usedPaletteJson = {};
  for (let i = 0; i < colorList.length; i += 1) {
    const c = colorList[i];
    const meta = paletteMap.get(c.key);
    usedPaletteJson[c.key] = meta || { key: c.key, hex: rgbToHex(c.r, c.g, c.b) };
  }

  return {
    header,
    body,
    flags,
    beads,
    colorCount: paletteLen,
    bounds: {
      minX: isEmpty ? 0 : minX,
      maxX: isEmpty ? 0 : maxX,
      minY: isEmpty ? 0 : minY,
      maxY: isEmpty ? 0 : maxY,
      width,
      height,
    },
    rawJsonBytes: textEncoder.encode(
      JSON.stringify({ title, cells: cellsObj, palette: usedPaletteJson }),
    ).length,
  };
}

async function runStreamTransform(stream, inputBytes) {
  const writer = stream.writable.getWriter();
  const writePromise = writer.write(inputBytes).then(() => writer.close());

  const chunks = [];
  let totalLen = 0;
  const reader = stream.readable.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      totalLen += value.byteLength;
    }
  }
  await writePromise;

  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    out.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return out;
}

async function tryDeflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined' || bytes.byteLength === 0) {
    return null;
  }
  try {
    const compressed = await runStreamTransform(new CompressionStream('deflate-raw'), bytes);
    return compressed.byteLength < bytes.byteLength ? compressed : null;
  } catch {
    return null;
  }
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前环境不支持 DecompressionStream(deflate-raw)，无法解压分享码');
  }
  try {
    return await runStreamTransform(new DecompressionStream('deflate-raw'), bytes);
  } catch (err) {
    throw new Error(`分享码解压失败（数据可能已损坏）: ${err.message}`);
  }
}

function concatHeaderAndBody(header, body) {
  const out = new Uint8Array(header.length + body.length);
  out.set(header, 0);
  out.set(body, header.length);
  return out;
}

function extractShareToken(input) {
  if (typeof input !== 'string') {
    throw new Error('分享码输入必须为字符串');
  }
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('分享码输入为空');
  }

  // 1. 尝试从 URL 的 ?share= 或 #share= 提取
  if (/^https?:\/\//i.test(trimmed) || trimmed.includes('share=')) {
    try {
      const url = /^https?:\/\//i.test(trimmed)
        ? new URL(trimmed)
        : new URL(trimmed.startsWith('?') || trimmed.startsWith('#')
          ? `https://placeholder.local/${trimmed}`
          : `https://placeholder.local/?${trimmed}`);
      const fromSearch = url.searchParams.get('share');
      if (fromSearch && fromSearch.includes(SHARE_PREFIX)) {
        const match = fromSearch.match(/DDB1:([A-Za-z0-9_-]+)/);
        if (match) return match[1];
      }
      if (url.hash) {
        const hashClean = url.hash.replace(/^#/, '');
        const hashParams = new URLSearchParams(hashClean);
        const fromHash = hashParams.get('share') || hashClean;
        const decoded = decodeURIComponent(fromHash);
        const match = decoded.match(/DDB1:([A-Za-z0-9_-]+)/);
        if (match) return match[1];
      }
    } catch {
      // 忽略 URL 解析错误，继续使用正则提取
    }
  }

  // 2. 直接从任意文本中提取 DDB1:<base64url>
  let candidate = trimmed;
  try {
    if (candidate.includes('DDB1%3A')) {
      candidate = decodeURIComponent(candidate);
    }
  } catch {
    // 保持原文
  }

  const tokenMatch = candidate.match(/DDB1:([A-Za-z0-9_-]+)/);
  if (!tokenMatch) {
    throw new Error('未识别到有效的 DDB1: 分享码');
  }
  return tokenMatch[1];
}

/**
 * 将作品编码为超紧凑 DDB1: 分享码
 * @param {object} options
 * @param {string} [options.title='拼豆作品']
 * @param {string} [options.mode='free']
 * @param {Map<string, string>|Record<string, string>} [options.cells]
 * @param {string[]} [options.grid]
 * @param {Record<string, object>|Array<object>} [options.palette]
 * @returns {Promise<{ code: string, rawJsonBytes: number, binaryBytes: number, ratio: number }>}
 */
export async function encodeShareBundle({
  title = '拼豆作品',
  mode = 'free', // eslint-disable-line no-unused-vars
  cells,
  grid,
  palette,
  width, // eslint-disable-line no-unused-vars
  height, // eslint-disable-line no-unused-vars
} = {}) {
  const { header, body, flags, rawJsonBytes } = buildUncompressedPayload({
    title,
    cells,
    grid,
    palette,
  });

  const compressedBody = await tryDeflateRaw(body);
  let finalBody = body;
  if (compressedBody) {
    header[1] = flags | FLAG_DEFLATE_RAW;
    finalBody = compressedBody;
  }

  const binary = concatHeaderAndBody(header, finalBody);
  const code = `${SHARE_PREFIX}${bytesToBase64Url(binary)}`;
  const binaryBytes = binary.byteLength;
  const ratio = rawJsonBytes > 0 ? Number((binaryBytes / rawJsonBytes).toFixed(4)) : 1;

  return {
    code,
    rawJsonBytes,
    binaryBytes,
    ratio,
  };
}

/**
 * 解码 URL、分享码或包含 DDB1: 口令的文本
 * @param {string} input
 * @returns {Promise<{
 *   title: string,
 *   width: number,
 *   height: number,
 *   originX: number,
 *   originY: number,
 *   grid: string[],
 *   cells: Record<string, string>,
 *   palette: Record<string, { key: string, code: string, name: string, hex: string, count: number }>,
 *   paletteList: Array<{ key: string, code: string, name: string, hex: string, count: number }>,
 *   beadCount: number,
 *   colorCount: number,
 * }>}
 */
export async function decodeShareBundle(input) {
  const token = extractShareToken(input);
  const bytes = base64UrlToBytes(token);

  if (bytes.byteLength < HEADER_FIXED_BYTES) {
    throw new Error('分享码数据过短，文件头不完整');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint8(0);
  if (version !== FORMAT_VERSION) {
    throw new Error(`不支持的分享码版本: v${version}`);
  }

  const flags = view.getUint8(1);
  const isSparse = (flags & FLAG_SPARSE) !== 0;
  const isCompressed = (flags & FLAG_DEFLATE_RAW) !== 0;

  const originX = view.getInt16(2, true);
  const originY = view.getInt16(4, true);
  let width = view.getUint16(6, true);
  let height = view.getUint16(8, true);
  const paletteLen = view.getUint8(10);
  const titleByteLen = view.getUint8(11);

  if (titleByteLen > MAX_TITLE_BYTES) {
    throw new Error('分享码标题长度异常');
  }

  const headerEnd = HEADER_FIXED_BYTES + titleByteLen + paletteLen * 4;
  if (bytes.byteLength < headerEnd) {
    throw new Error('分享码数据截断，无法读取调色板');
  }

  const title =
    textDecoder.decode(bytes.subarray(HEADER_FIXED_BYTES, HEADER_FIXED_BYTES + titleByteLen)) ||
    '拼豆作品';

  const paletteEntries = [];
  let pOffset = HEADER_FIXED_BYTES + titleByteLen;
  for (let i = 0; i < paletteLen; i += 1) {
    const keyCharCode = bytes[pOffset];
    const r = bytes[pOffset + 1];
    const g = bytes[pOffset + 2];
    const b = bytes[pOffset + 3];
    const key = String.fromCharCode(keyCharCode);
    const hex = rgbToHex(r, g, b);
    paletteEntries.push({
      key,
      code: key,
      name: hex,
      hex,
      count: 0,
    });
    pOffset += 4;
  }

  const rawBody = bytes.subarray(headerEnd);
  const body = isCompressed ? await inflateRaw(rawBody) : rawBody;

  const cells = {};
  let beadCount = 0;
  let actualMinX = Infinity;
  let actualMaxX = -Infinity;
  let actualMinY = Infinity;
  let actualMaxY = -Infinity;

  if (!isSparse) {
    const expectedBytes = width * height;
    if (body.byteLength < expectedBytes) {
      throw new Error('分享码矩阵数据不完整');
    }
    for (let r = 0; r < height; r += 1) {
      const rowOffset = r * width;
      for (let c = 0; c < width; c += 1) {
        const colorIdx = body[rowOffset + c];
        if (colorIdx === 0) continue;
        if (colorIdx > paletteLen) {
          throw new Error(`颜色索引越界: ${colorIdx}`);
        }
        const entry = paletteEntries[colorIdx - 1];
        entry.count += 1;
        const x = originX + c;
        const y = originY + r;
        cells[`${x},${y}`] = entry.key;
        beadCount += 1;
      }
    }
  } else {
    if (body.byteLength < 4) {
      throw new Error('分享码稀疏数据头不完整');
    }
    const bodyView = new DataView(body.buffer, body.byteOffset, body.byteLength);
    const count = bodyView.getUint32(0, true);
    if (body.byteLength < 4 + count * 5) {
      throw new Error('分享码稀疏豆子数据不完整');
    }
    let offset = 4;
    for (let i = 0; i < count; i += 1) {
      const x = bodyView.getInt16(offset, true);
      const y = bodyView.getInt16(offset + 2, true);
      const colorIdx = bodyView.getUint8(offset + 4);
      offset += 5;
      if (colorIdx === 0 || colorIdx > paletteLen) {
        throw new Error(`稀疏数据颜色索引越界: ${colorIdx}`);
      }
      const entry = paletteEntries[colorIdx - 1];
      entry.count += 1;
      cells[`${x},${y}`] = entry.key;
      beadCount += 1;
      if (x < actualMinX) actualMinX = x;
      if (x > actualMaxX) actualMaxX = x;
      if (y < actualMinY) actualMinY = y;
      if (y > actualMaxY) actualMaxY = y;
    }
    if (beadCount > 0 && (width === 65535 || height === 65535)) {
      width = actualMaxX - actualMinX + 1;
      height = actualMaxY - actualMinY + 1;
    }
  }

  let grid = [];
  if (width > 0 && height > 0 && width * height <= MAX_GRID_EXPAND_CELLS) {
    const rows = Array.from({ length: height }, () => new Array(width).fill('.'));
    for (const [coordKey, colorKey] of Object.entries(cells)) {
      const commaIdx = coordKey.indexOf(',');
      const x = Number(coordKey.slice(0, commaIdx));
      const y = Number(coordKey.slice(commaIdx + 1));
      const col = x - originX;
      const row = y - originY;
      if (row >= 0 && row < height && col >= 0 && col < width) {
        rows[row][col] = colorKey;
      }
    }
    grid = rows.map((row) => row.join(''));
  }

  const palette = {};
  for (let i = 0; i < paletteEntries.length; i += 1) {
    const entry = paletteEntries[i];
    palette[entry.key] = entry;
  }
  const paletteList = paletteEntries.filter((entry) => entry.count > 0).sort((a, b) => b.count - a.count);

  return {
    title,
    width,
    height,
    originX,
    originY,
    grid,
    cells,
    palette,
    paletteList,
    beadCount,
    colorCount: paletteList.length,
  };
}

/**
 * 同步快速编码与本地存储体积统计辅助函数
 * @param {Map<string, string>|Record<string, string>} cellsMapOrObj
 * @param {Record<string, object>|Array<object>} paletteObj
 * @returns {{
 *   packed: string,
 *   beadCount: number,
 *   colorCount: number,
 *   bounds: { minX: number, maxX: number, minY: number, maxY: number, width: number, height: number },
 *   bytes: number,
 *   rawJsonBytes: number,
 *   formattedSize: string,
 * }}
 */
export function encodeCellsCompact(cellsMapOrObj, paletteObj) {
  const { header, body, beads, colorCount, bounds, rawJsonBytes } = buildUncompressedPayload({
    title: '',
    cells: cellsMapOrObj,
    palette: paletteObj,
  });
  const binary = concatHeaderAndBody(header, body);
  const packed = `${SHARE_PREFIX}${bytesToBase64Url(binary)}`;
  return {
    packed,
    beadCount: beads.length,
    colorCount,
    bounds,
    bytes: binary.byteLength,
    rawJsonBytes,
    formattedSize: formatByteSize(binary.byteLength),
  };
}
