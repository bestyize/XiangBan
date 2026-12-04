// Build-time only. End users run the native engine, without npm/Node.js.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const lock = JSON.parse(await readFile(new URL('../runtime-lock.json', import.meta.url), 'utf8'));

export function targetSpec(triple) {
  const arch = /^(aarch64|arm64)-/.test(triple) ? 'arm64' : /^x86_64-/.test(triple) ? 'x64' : null;
  const platform = /-apple-darwin$/.test(triple) ? 'darwin' : /-pc-windows-msvc$/.test(triple) ? 'win32' : /-unknown-linux-gnu$/.test(triple) ? 'linux' : null;
  if (!arch || !platform) throw new Error(`Unsupported Computer Use target: ${triple}`);
  const nativeArch = arch === 'x64' ? 'x86_64' : 'arm64';
  const executable = platform === 'win32' ? 'cua-driver.exe' : 'cua-driver';
  const binaries = platform === 'win32' ? [executable, 'cua-driver-uia.exe'] : [executable];
  const asset = platform === 'darwin' ? 'darwin-universal-binary.tar.gz'
    : platform === 'win32' ? `windows-${nativeArch}-binary.zip`
    : `linux-${nativeArch}-binary.tar.gz`;
  return { triple, platform, arch, key: `${platform}-${arch}`, asset, binaries };
}

export function selectedTarget(args, env = process.env) {
  const index = args.indexOf('--target');
  if (index >= 0 && !args[index + 1]) throw new Error('--target needs a Rust target triple');
  const host = `${process.arch === 'arm64' ? 'aarch64' : process.arch === 'x64' ? 'x86_64' : process.arch}-${process.platform === 'darwin' ? 'apple-darwin' : process.platform === 'win32' ? 'pc-windows-msvc' : 'unknown-linux-gnu'}`;
  return targetSpec(index >= 0 ? args[index + 1] : env.TAURI_ENV_TARGET_TRIPLE || host);
}

// Inspect the actual file, rather than trusting an archive directory's name.
export function binaryArchitectures(data, platform) {
  if (data.length < 64) throw new Error('Truncated native executable');
  if (platform === 'win32') {
    const offset = data.readUInt32LE(0x3c);
    if (data.toString('ascii', 0, 2) !== 'MZ' || offset + 6 > data.length || data.readUInt32LE(offset) !== 0x4550) throw new Error('Expected a Windows PE executable');
    return [({ 0x8664: 'x64', 0xaa64: 'arm64' })[data.readUInt16LE(offset + 4)]];
  }
  if (platform === 'linux') {
    if (data.toString('hex', 0, 4) !== '7f454c46' || data[4] !== 2 || data[5] !== 1) throw new Error('Expected a little-endian ELF64 executable');
    return [({ 62: 'x64', 183: 'arm64' })[data.readUInt16LE(18)]];
  }
  const cpu = n => ({ 0x01000007: 'x64', 0x0100000c: 'arm64' })[n];
  if (data.readUInt32LE(0) === 0xfeedfacf) return [cpu(data.readUInt32LE(4))];
  const magic = data.readUInt32BE(0);
  if (magic === 0xcafebabe || magic === 0xcafebabf) {
    const count = data.readUInt32BE(4), stride = magic === 0xcafebabe ? 20 : 32;
    if (count > 16 || 8 + count * stride > data.length) throw new Error('Invalid universal Mach-O executable');
    return Array.from({ length: count }, (_, i) => cpu(data.readUInt32BE(8 + i * stride)));
  }
  throw new Error('Expected a macOS Mach-O executable');
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', windowsHide: true, timeout: 120_000, ...options });
  if (result.error || result.status !== 0) throw new Error(`${command} failed: ${result.error?.message || result.status}`);
}

function verifyDriverSignature(file) {
  run('/usr/bin/codesign', ['--verify', '--strict',
    '-R=anchor apple generic and identifier "cua-driver" and certificate leaf[subject.OU] = "YCK386LBJ7"', file]);
}

export async function validateRuntime(root, spec) {
  const entries = await readdir(root, { withFileTypes: true });
  const allowed = new Set(['runtime.json', 'LICENSE', ...spec.binaries]);
  if (entries.some(entry => !entry.isFile() || !allowed.has(entry.name))) throw new Error('Unexpected files or another platform in Computer Use runtime');
  const metadata = JSON.parse(await readFile(path.join(root, 'runtime.json'), 'utf8'));
  if (metadata.version !== lock.version || metadata.target !== spec.key) throw new Error(`Computer Use runtime version/target mismatch (expected ${lock.version}, ${spec.key})`);
  for (const name of spec.binaries) {
    const arches = binaryArchitectures(await readFile(path.join(root, name)), spec.platform);
    if (arches.length !== 1 || arches[0] !== spec.arch) throw new Error(`Computer Use binary architecture mismatch: ${name}: ${arches} vs ${spec.arch}`);
  }
  await readFile(path.join(root, 'LICENSE'));
}

// Replace the entire output directory so a previous platform cannot leak into a new build.
export async function stageRuntime(packageRoot, output, spec) {
  await mkdir(path.dirname(output), { recursive: true });
  const stage = await mkdtemp(`${output}.stage-`);
  try {
    for (const file of ['LICENSE', ...spec.binaries]) await copyFile(path.join(packageRoot, file), path.join(stage, file));
    if (spec.platform === 'darwin') {
      if (process.platform !== 'darwin') throw new Error('Prepare macOS runtimes on macOS');
      const file = path.join(stage, spec.binaries[0]);
      const thin = `${file}.thin`;
      run('/usr/bin/lipo', [file, '-thin', spec.arch === 'x64' ? 'x86_64' : 'arm64', '-output', thin]);
      await rename(thin, file);
      verifyDriverSignature(file);
    }
    if (spec.platform !== 'win32') await chmod(path.join(stage, spec.binaries[0]), 0o755);
    const source = `${lock.release}/cua-driver-rs-${lock.version}-${spec.asset}`;
    await writeFile(path.join(stage, 'runtime.json'), JSON.stringify({ version: lock.version, target: spec.key, source }, null, 2) + '\n');
    await validateRuntime(stage, spec);
    await rm(output, { recursive: true, force: true });
    await rename(stage, output);
  } finally { await rm(stage, { recursive: true, force: true }); }
}

async function verifiedDownload(url, sha256, destination) {
  const valid = data => data && createHash('sha256').update(data).digest('hex') === sha256;
  const cached = await readFile(destination).catch(() => null);
  if (valid(cached)) return;
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`CUA Driver download failed: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (!valid(data)) throw new Error(`CUA Driver SHA-256 mismatch: ${url}`);
  await writeFile(destination, data);
}

export async function prepareRuntime(args = process.argv.slice(2)) {
  const spec = selectedTarget(args);
  const outputIndex = args.indexOf('--output');
  if (outputIndex < 0 || !args[outputIndex + 1]) throw new Error('--output <directory> is required');
  const output = path.resolve(args[outputIndex + 1]);
  if (args.includes('--check')) {
    await validateRuntime(output, spec);
    if (spec.platform === 'darwin' && process.platform === 'darwin') {
      verifyDriverSignature(path.join(output, spec.binaries[0]));
    }
    console.log(`Verified CUA Driver ${lock.version}: ${spec.key}`);
    return;
  }
  const cache = path.join(tmpdir(), 'xiaoban-cua-driver-artifacts', lock.version);
  const name = `cua-driver-rs-${lock.version}-${spec.asset}`;
  await mkdir(cache, { recursive: true });
  const unpack = await mkdtemp(path.join(cache, 'extract-'));
  try {
    await Promise.all([
      verifiedDownload(`${lock.release}/${name}`, lock.assets[spec.asset], path.join(cache, name)),
      verifiedDownload(lock.license.url, lock.license.sha256, path.join(cache, 'LICENSE')),
    ]);
    // Select just the MCP executable and the Windows UI Automation process from the official archives.
    run('tar', ['-xf', name, '-C', unpack.replaceAll('\\', '/'), ...spec.binaries], { cwd: cache });
    await copyFile(path.join(cache, 'LICENSE'), path.join(unpack, 'LICENSE'));
    await stageRuntime(unpack, output, spec);
    console.log(`Prepared CUA Driver ${lock.version}: ${spec.key}`);
  } finally { await rm(unpack, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prepareRuntime().catch(error => { console.error(error.message); process.exitCode = 1; });
}
