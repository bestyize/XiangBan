const KiB = 1024;
const MiB = 1024 * KiB;

export const limits = {
  runtime: { zipBytes: 100 * MiB, unpackedBytes: 100 * MiB, files: 3000, fileBytes: 50 * MiB },
  desktop: {
    zipBytes: 32 * MiB, unpackedBytes: 32 * MiB, files: 110, fileBytes: 4 * MiB,
    widgetHtmlBytes: 128 * KiB, effectJsonBytes: 64 * KiB, effectHtmlBytes: 16 * MiB,
    petImages: 60, petImageBytes: 16 * MiB,
  },
  manifestBytes: 64 * KiB,
  pathDepth: 8,
  community: { archiveEntries: 2000, unpackedBytes: 128 * MiB, desktopFileBytes: 4 * MiB },
};

const gameCategories = ['action', 'puzzle', 'board', 'casual', 'story'];
const appCategories = ['tool', 'quiz'];
const desktopKinds = ['wallpaper', 'effect', 'widget', 'pet'];
const capabilities = ['haptics', 'share', 'clipboard', 'screen', 'notify', 'profile',
  'camera', 'microphone', 'contacts', 'files', 'windows', 'pointer'];
const imageExtensions = 'png jpg jpeg webp avif gif ico svg'.split(' ');
const runtimeExtensions = new Set([
  ...imageExtensions,
  ...'html htm js mjs css json md txt xml csv map atlas glsl mp3 ogg wav m4a aac mp4 webm woff woff2 ttf otf wasm glb gltf bin data ktx2 basis'.split(' '),
]);

const pathPattern = '^[a-zA-Z0-9_@-][a-zA-Z0-9_.@-]*(/[a-zA-Z0-9_@-][a-zA-Z0-9_.@-]*){0,7}$';
const pathRule = { type: 'string', pattern: pathPattern };
const textRule = maxLength => ({ type: 'string', minLength: 1, maxLength, pattern: '\\S' });
const listRule = values => ({ type: 'array', items: { enum: values } });
const versionRule = { type: 'string', pattern: '^[A-Za-z0-9.-]{1,32}$' };
const forKind = (kind, then) => ({ if: { properties: { kind: { const: kind } } }, then });
const schemaOrigin = 'https://dev.xiaban.xyz/schemas/';
const schemaHeader = (file, title) => ({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: schemaOrigin + file,
  title,
  type: 'object',
});

export const appSchema = {
  ...schemaHeader('manifest-app-v2.schema.json', '小伴运行时协议 2 清单'),
  required: ['schemaVersion', 'runtimeProtocol', 'kind', 'id', 'name', 'description',
    'version', 'category', 'icon', 'cover', 'input'],
  properties: {
    schemaVersion: { const: 3 }, runtimeProtocol: { const: 2 }, kind: { enum: ['game', 'app'] },
    id: { type: 'string', pattern: '^[a-z0-9_-]{2,64}$' },
    name: textRule(24), description: textRule(80), version: versionRule,
    category: { enum: [...gameCategories, ...appCategories] },
    entry: { ...pathRule, default: 'index.html' }, icon: pathRule, cover: pathRule,
    input: { ...listRule(['touch', 'mouse', 'keyboard']), minItems: 1 },
    orientation: { enum: ['portrait', 'landscape', 'any'], default: 'portrait' },
    capabilities: listRule(capabilities),
    intents: { type: 'array', maxItems: 8, items: textRule(12) },
    swipeBack: { type: 'boolean' }, layer: { const: 'desktop' },
  },
  allOf: [
    forKind('game', { properties: { category: { enum: gameCategories } } }),
    forKind('app', { properties: { category: { enum: appCategories } } }),
    {
      if: { required: ['layer'] },
      else: { properties: { capabilities: listRule(capabilities.filter(cap => !['windows', 'pointer'].includes(cap))) } },
    },
  ],
};

export const desktopSchema = {
  ...schemaHeader('manifest-desktop-v2.schema.json', '小伴桌面资源包 V2 清单'),
  required: ['schemaVersion', 'kind', 'entry'],
  properties: {
    schemaVersion: { const: 3 }, kind: { enum: desktopKinds }, entry: pathRule,
    runtimeProtocol: false,
    id: { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,47}$' },
    name: textRule(48), description: textRule(80), version: versionRule,
  },
  allOf: [
    forKind('wallpaper', { required: ['name'] }),
    forKind('widget', {
      required: ['id', 'name'],
      properties: {
        name: textRule(24),
        width: { type: 'integer', minimum: 100, maximum: 800 },
        height: { type: 'integer', minimum: 80, maximum: 800 },
      },
    }),
    forKind('effect', { properties: { name: textRule(24) } }),
    forKind('pet', { properties: { name: textRule(24) } }),
  ],
};

const utf8 = new TextDecoder('utf-8', { fatal: true });
const extension = path => path.includes('.') ? path.split('.').at(-1).toLowerCase() : '';
const isHtml = path => ['html', 'htm'].includes(extension(path));
const safePath = path => new RegExp(pathPattern).test(path) &&
  path.split('/').every(part => !part.endsWith('.') && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
const isAppleMetadata = path => path.startsWith('__MACOSX/') || /^(\.DS_Store|\._.*)$/.test(path.split('/').at(-1));
const bytesAt = async (blob, start, length) => new Uint8Array(await blob.slice(start, start + length).arrayBuffer());
const bytesView = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let index = 0; index < 8; index += 1) {
    value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return value;
});

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = (value >>> 8) ^ crcTable[(value ^ byte) & 255];
  return (value ^ 0xffffffff) >>> 0;
}

async function readDirectory(blob) {
  const tailOffset = Math.max(0, blob.size - 65557);
  const tail = bytesView(await bytesAt(blob, tailOffset, blob.size - tailOffset));
  let end = tail.byteLength - 22;
  while (end >= 0 && (tail.getUint32(end, true) !== 0x06054b50 ||
    tail.getUint16(end + 20, true) !== tail.byteLength - end - 22)) end -= 1;
  if (end < 0) throw new Error('找不到 ZIP 目录。请重新压缩文件。');
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  if (tail.getUint16(end + 4, true) || tail.getUint16(end + 6, true) ||
    tail.getUint16(end + 8, true) !== count || start + size !== tailOffset + end) {
    throw new Error('需要单卷标准 ZIP，请用常规 ZIP 格式重新压缩。');
  }
  if (count > limits.runtime.files + limits.runtime.files || size > 4 * MiB) {
    throw new Error('ZIP 目录过大。请减少文件或移除 ZIP 中的备注数据。');
  }

  const bytes = await bytesAt(blob, start, size);
  const directory = bytesView(bytes);
  const entries = [];
  let cursor = 0;
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > size || directory.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error('ZIP 文件目录已损坏。');
    }
    const nameEnd = cursor + 46 + directory.getUint16(cursor + 28, true);
    const next = nameEnd + directory.getUint16(cursor + 30, true) + directory.getUint16(cursor + 32, true);
    if (next > size || directory.getUint16(cursor + 34, true)) throw new Error('ZIP 条目无效。');
    const name = utf8.decode(bytes.subarray(cursor + 46, nameEnd));
    const flags = directory.getUint16(cursor + 8, true);
    const method = directory.getUint16(cursor + 10, true);
    const packed = directory.getUint32(cursor + 20, true);
    const unpacked = directory.getUint32(cursor + 24, true);
    const header = directory.getUint32(cursor + 42, true);
    const mode = directory.getUint32(cursor + 38, true) >>> 16;
    if (!name || /[\\:\u0000-\u001f]/.test(name) || name.startsWith('/') ||
      name.split('/').includes('..') || (mode & 0xf000) === 0xa000) {
      throw new Error('ZIP 含不安全的路径或符号链接：' + name);
    }
    if (flags & 1 || ![0, 8].includes(method) || header + 30 + packed > start ||
      (method === 0 && packed !== unpacked)) {
      throw new Error('ZIP 条目加密、损坏或使用了不支持的压缩格式：' + name);
    }
    entries.push({ name, flags, method, packed, unpacked, header, crc: directory.getUint32(cursor + 16, true) });
    cursor = next;
  }
  if (cursor !== size) throw new Error('ZIP 的条目数量与目录不一致。');
  return { entries, read: entry => readEntry(blob, entry, start) };
}

async function readEntry(blob, entry, directoryStart) {
  const header = bytesView(await bytesAt(blob, entry.header, 30));
  const fail = () => new Error('无法完整解压 ' + entry.name + '。请重新打包。');
  if (header.getUint32(0, true) !== 0x04034b50 || header.getUint16(6, true) !== entry.flags ||
    header.getUint16(8, true) !== entry.method) throw fail();
  const nameSize = header.getUint16(26, true);
  const dataStart = entry.header + 30 + nameSize + header.getUint16(28, true);
  if (dataStart + entry.packed > directoryStart ||
    utf8.decode(await bytesAt(blob, entry.header + 30, nameSize)) !== entry.name) throw fail();

  let bytes;
  if (entry.method === 0) {
    bytes = await bytesAt(blob, dataStart, entry.packed);
  } else {
    bytes = new Uint8Array(entry.unpacked);
    const stream = blob.slice(dataStart, dataStart + entry.packed).stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    let offset = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (offset + value.length > bytes.length) {
          await reader.cancel();
          throw fail();
        }
        bytes.set(value, offset);
        offset += value.length;
      }
    } catch {
      throw fail();
    } finally {
      reader.releaseLock();
    }
    if (offset !== bytes.length) throw fail();
  }
  if (crc32(bytes) !== entry.crc) throw fail();
  return bytes;
}

function matchesField(rule, value) {
  if (!rule) return false;
  if ('const' in rule && value !== rule.const) return false;
  if (rule.enum && !rule.enum.includes(value)) return false;
  if (rule.type === 'string') {
    if (typeof value !== 'string') return false;
    const length = Array.from(value).length;
    return length >= (rule.minLength ?? 0) && length <= (rule.maxLength ?? Infinity) &&
      (!rule.pattern || new RegExp(rule.pattern).test(value));
  }
  if (rule.type === 'array') {
    return Array.isArray(value) && value.length >= (rule.minItems ?? 0) &&
      value.length <= (rule.maxItems ?? Infinity) && value.every(item => matchesField(rule.items, item));
  }
  if (rule.type === 'integer') return Number.isInteger(value) && value >= rule.minimum && value <= rule.maximum;
  if (rule.type === 'boolean') return typeof value === 'boolean';
  return true;
}

function checkManifest(manifest, schema, issue) {
  const branches = schema.allOf.map(branch => {
    const isMatch = branch.if.required
      ? branch.if.required.every(key => Object.hasOwn(manifest, key))
      : Object.entries(branch.if.properties).every(([key, rule]) => matchesField(rule, manifest[key]));
    return isMatch ? branch.then : branch.else;
  }).filter(Boolean);
  const required = new Set([schema, ...branches].flatMap(part => part.required ?? []));
  const properties = Object.assign({}, ...[schema, ...branches].map(part => part.properties));
  for (const key of required) {
    if (!Object.hasOwn(manifest, key)) issue('缺少清单字段 ' + key);
  }
  for (const [key, rule] of Object.entries(properties)) {
    if (Object.hasOwn(manifest, key) && !matchesField(rule, manifest[key])) {
      issue('清单字段 ' + key + ' 的类型、长度或取值不符合规范。');
    }
  }
}

function dimensions(bytes, ext) {
  const data = bytesView(bytes);
  const signature = (offset, size) => String.fromCharCode(...bytes.subarray(offset, offset + size));
  if (ext === 'png' && bytes.length >= 24 && data.getUint32(0) === 0x89504e47 &&
    data.getUint32(4) === 0x0d0a1a0a && signature(12, 4) === 'IHDR') return [data.getUint32(16), data.getUint32(20)];
  if (ext === 'gif' && bytes.length >= 10 && /^(GIF87a|GIF89a)$/.test(signature(0, 6))) {
    return [data.getUint16(6, true), data.getUint16(8, true)];
  }
  if (ext === 'svg') {
    const root = new TextDecoder().decode(bytes.subarray(0, 65536)).match(/<svg(?=\s|>)[^>]*>/i)?.[0];
    if (!root) return undefined;
    const width = root.match(/\swidth=['"]([\d.]+)(?:px)?['"]/i)?.[1];
    const height = root.match(/\sheight=['"]([\d.]+)(?:px)?['"]/i)?.[1];
    if (+width > 0 && +height > 0) return [+width, +height];
    const viewBox = root.match(/\sviewBox=['"]([^'"]+)['"]/i)?.[1].trim().split(/[\s,]+/).map(Number);
    if (viewBox?.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) return viewBox.slice(2);
  }
  if (['jpg', 'jpeg'].includes(ext) && bytes.length >= 2 && data.getUint16(0) === 0xffd8) {
    let offset = 2;
    while (offset + 4 < bytes.length && bytes[offset] === 255) {
      const marker = bytes[offset + 1];
      if (marker === 255) { offset += 1; continue; }
      const size = data.getUint16(offset + 2);
      if (size < 2 || offset + 2 + size > bytes.length) break;
      if (size >= 7 && [192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
        return [data.getUint16(offset + 7), data.getUint16(offset + 5)];
      }
      offset += size + 2;
    }
  }
  if (ext === 'webp' && bytes.length >= 30 && signature(0, 4) === 'RIFF' && signature(8, 4) === 'WEBP') {
    const chunk = signature(12, 4);
    if (chunk === 'VP8X') {
      const lengthAt = offset => 1 + (data.getUint32(offset - 1, true) >>> 8);
      return [lengthAt(24), lengthAt(27)];
    }
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const info = data.getUint32(21, true);
      return [1 + (info & 0x3fff), 1 + ((info >>> 14) & 0x3fff)];
    }
    if (chunk === 'VP8 ' && signature(23, 3) === '\x9d\x01\x2a') {
      return [data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff];
    }
  }
  return undefined;
}

function desktopEntryLimit(kind, entry) {
  if (kind === 'widget') return limits.desktop.widgetHtmlBytes;
  if (kind === 'effect') return isHtml(entry) ? limits.desktop.effectHtmlBytes : limits.desktop.effectJsonBytes;
  return limits.desktop.fileBytes;
}

function checkFilePaths(files, issue) {
  const candidates = new Map();
  for (const file of files) {
    const path = file.name.replace(/\/$/, '');
    if (!safePath(path)) issue('路径不符合 V2 规则：' + file.name);
    const parts = path.split('/');
    for (let length = 1; length <= parts.length; length += 1) {
      const prefix = parts.slice(0, length).join('/');
      const key = prefix.toLowerCase();
      const isFile = length === parts.length && !file.name.endsWith('/');
      const previous = candidates.get(key);
      if (previous && (previous.prefix !== prefix || (previous.isFile && isFile) || previous.isFile !== isFile)) {
        issue('同名文件、目录或大小写冲突：' + file.name);
        break;
      }
      candidates.set(key, { prefix, isFile });
    }
  }
}

function scanSource(path, source, desktop, warn) {
  if (desktop) {
    if (/\b(?:src|href)\s*=\s*['"](?:https?:)?\/\/|@import\s*['"](?:https?:)?\/\/|\b(?:fetch|WebSocket|XMLHttpRequest)\s*\(|\b(?:localStorage|sessionStorage|indexedDB)\b/i.test(source)) {
      warn(path + ' 可能依赖网络或浏览器存储，请在桌面离线宿主确认。');
    }
  } else {
    if (/\b(?:alert|confirm|prompt)\s*\(/.test(source)) warn(path + ' 含原生弹窗调用，改用页内组件。');
    if (/http:\/\/(?!www\.w3\.org\/)|(?:https?:|wss?:)\/\/(?:localhost\b|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(source)) {
      warn(path + ' 含明文链接或私有地址，请核对 HTTPS 公网依赖。');
    }
  }
}

export async function validatePack(blob) {
  const report = { manifest: null, checks: [], size: blob.size };
  const issue = detail => report.checks.push({ status: 'err', label: '阻断项', detail });
  const warn = detail => report.checks.push({ status: 'warn', label: '静态提示', detail });
  const pass = (label, detail) => report.checks.push({ status: 'ok', label, detail });
  try {
    if (!blob.size || blob.size > limits.runtime.zipBytes) throw new Error('ZIP 必须大于 0 且不超过 100 MiB。');
    const { entries, read } = await readDirectory(blob);
    const root = entries.filter(file => file.name === 'manifest.json');
    if (root.length !== 1) throw new Error('ZIP 根目录必须有且仅有一份 manifest.json。请压缩作品内的文件。');
    if (root[0].unpacked > limits.manifestBytes) throw new Error('manifest.json 不得超过 64 KiB。');
    const manifest = JSON.parse(utf8.decode(await read(root[0])));
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      throw new Error('manifest.json 必须是 JSON 对象。');
    }
    report.manifest = manifest;
    const desktop = desktopKinds.includes(manifest.kind);
    const sizeLimits = desktop ? limits.desktop : limits.runtime;
    const filtered = desktop ? entries.filter(file => !isAppleMetadata(file.name)) : entries;
    const files = filtered.filter(file => !file.name.endsWith('/'));
    const fileMap = new Map(files.map(file => [file.name, file]));
    if (blob.size > sizeLimits.zipBytes || files.length > sizeLimits.files ||
      files.reduce((total, file) => total + file.unpacked, 0) > sizeLimits.unpackedBytes) {
      issue('ZIP 体积、文件数或解压总量超过 ' + (desktop ? '桌面 V2' : '协议 2') + ' 上限。');
    }
    if (entries.length > limits.community.archiveEntries) warn('社区上传目前最多接受 2000 个 ZIP 条目。');
    checkFilePaths(filtered, issue);
    checkManifest(manifest, desktop ? desktopSchema : appSchema, issue);

    const entry = manifest.entry ?? (desktop ? '' : 'index.html');
    const hasHtmlEntry = typeof entry === 'string' && isHtml(entry);
    if (typeof entry !== 'string' || !safePath(entry) || !fileMap.has(entry) ||
      (desktop && /^manifest\.json(?:\/|$)/i.test(entry))) {
      issue('入口路径无效，或 ZIP 中缺少入口文件。');
    } else if ((!desktop && !hasHtmlEntry) || (desktop && !hasHtmlEntry &&
      (!['effect', 'pet'].includes(manifest.kind) || extension(entry) !== 'json')) ||
      (manifest.kind === 'pet' && hasHtmlEntry)) {
      issue('入口文件类型与 kind 不一致。');
    }

    const imageTargets = new Map();
    if (!desktop) {
      for (const [key, target] of [['icon', [192, 192]], ['cover', [640, 360]]]) {
        const path = manifest[key];
        if (typeof path !== 'string' || !safePath(path) || !fileMap.has(path) || !imageExtensions.includes(extension(path))) {
          issue('缺少有效的 ' + key + ' 图片文件。');
        } else {
          const checks = imageTargets.get(path) ?? [];
          imageTargets.set(path, [...checks, { key, target }]);
        }
      }
    }

    const petFiles = [];
    for (const file of files) {
      const ext = extension(file.name);
      const max = desktop && file.name === entry ? desktopEntryLimit(manifest.kind, entry) : sizeLimits.fileBytes;
      if (file.unpacked > max || (file.name === entry && !file.unpacked)) {
        issue(file.name + ' 超过大小上限，或入口为空。');
      }
      if (!desktop && !runtimeExtensions.has(ext)) issue('协议 2 不支持的文件类型：' + file.name);
      if (!desktop || file.name === 'manifest.json' || file.name === entry) continue;
      if (manifest.kind === 'pet' && /^assets\/(?:[a-z0-9_.-]+\/){0,2}[a-z0-9_.-]+\.(png|webp|gif)$/i.test(file.name)) {
        petFiles.push(file);
      } else {
        issue('此桌面类型不支持额外文件：' + file.name);
      }
    }
    if (petFiles.length > limits.desktop.petImages ||
      petFiles.reduce((total, file) => total + file.unpacked, 0) > limits.desktop.petImageBytes) {
      issue('伙伴图片最多 60 张，合计最多 16 MiB。');
    }
    if (desktop && manifest.kind === 'effect' && hasHtmlEntry) {
      warn('HTML 特效可在桌面本地导入；社区特效 ZIP 当前使用粒子 JSON。');
      if (!manifest.id || !manifest.name || Array.from(manifest.name.trim?.() ?? '').length > 24) {
        issue('HTML 特效需要有效的 id 和 name。');
      }
    }

    if (report.checks.some(check => check.status === 'err')) return report;
    pass('清单与 ZIP 结构', files.length + ' 个文件 · ' + manifest.kind + ' · 根目录 manifest.json');
    const petNames = new Set(petFiles.map(file => file.name));
    for (const file of files) {
      if (file.name === 'manifest.json') continue;
      const data = await read(file);
      const ext = extension(file.name);
      if (petNames.has(file.name) && !dimensions(data, ext)) issue('伙伴图片格式与文件不一致：' + file.name);
      for (const { key, target } of imageTargets.get(file.name) ?? []) {
        const size = dimensions(data, ext);
        if (!size) {
          warn('未能读取 ' + key + ' 的尺寸，请确认文件有效且至少为 ' + target.join(' × ') + '。');
        } else if (size[0] < target[0] || size[1] < target[1] || Math.abs(size[0] / size[1] - target[0] / target[1]) > 0.015) {
          warn(key + ' 当前为 ' + size.join(' × ') + '，建议至少 ' + target.join(' × ') + ' 并保持比例。');
        } else {
          pass(key + ' 图片', file.name + ' · ' + size.join(' × '));
        }
      }
      if (desktop && file.name === entry && !hasHtmlEntry) {
        const inner = JSON.parse(utf8.decode(data));
        if (!inner || typeof inner !== 'object' ||
          !(inner.schemaVersion === 1 || (manifest.kind === 'pet' && inner.schemaVersion === 2)) ||
          typeof inner.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(inner.id) ||
          typeof inner.name !== 'string' || !inner.name.trim() || Array.from(inner.name.trim()).length > 24 ||
          (manifest.id && manifest.id !== inner.id)) {
          issue('入口 JSON 的 schemaVersion、id 或 name 无效，或与清单不匹配。');
        }
      }
      if (['html', 'htm', 'js', 'mjs', 'css'].includes(ext)) scanSource(file.name, utf8.decode(data), desktop, warn);
    }
    pass('ZIP 数据完整性', '已读取包内文件并校验 CRC；浏览器未执行作品代码。');
  } catch (error) {
    const detail = error instanceof SyntaxError ? '清单或入口不是有效的 JSON。' : error.message;
    issue(detail || '读取 ZIP 失败。');
  }
  return report;
}
