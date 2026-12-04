import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { binaryArchitectures, lock, selectedTarget, stageRuntime, targetSpec, validateRuntime } from './prepare-runtime.mjs';

function pe(machine) {
  const data = Buffer.alloc(128);
  data.write('MZ'); data.writeUInt32LE(64, 0x3c);
  data.writeUInt32LE(0x4550, 64); data.writeUInt16LE(machine, 68);
  return data;
}

test('uses the compilation target, including cross builds; rejects Android and unknown architectures', () => {
  assert.equal(selectedTarget([], { TAURI_ENV_TARGET_TRIPLE: 'aarch64-apple-darwin' }).key, 'darwin-arm64');
  assert.equal(selectedTarget(['--target', 'x86_64-pc-windows-msvc'], { TAURI_ENV_TARGET_TRIPLE: 'aarch64-apple-darwin' }).key, 'win32-x64');
  assert.equal(targetSpec('aarch64-pc-windows-msvc').asset, 'windows-arm64-binary.zip');
  assert.equal(targetSpec('aarch64-unknown-linux-gnu').asset, 'linux-arm64-binary.tar.gz');
  assert.throws(() => targetSpec('aarch64-linux-android'), /Unsupported/);
  assert.throws(() => targetSpec('i686-pc-windows-msvc'), /Unsupported/);
  assert.throws(() => selectedTarget(['--target'], {}), /needs/);
});

test('checks native formats and architectures, rather than file extensions', () => {
  assert.deepEqual(binaryArchitectures(pe(0x8664), 'win32'), ['x64']);
  assert.deepEqual(binaryArchitectures(pe(0xaa64), 'win32'), ['arm64']);
  assert.throws(() => binaryArchitectures(pe(0x8664), 'darwin'), /Mach-O/);
  assert.throws(() => binaryArchitectures(pe(0x8664), 'linux'), /ELF/);
  const macho = Buffer.alloc(64);
  macho.writeUInt32LE(0xfeedfacf); macho.writeUInt32LE(0x0100000c, 4);
  assert.deepEqual(binaryArchitectures(macho, 'darwin'), ['arm64']);
  const fat = Buffer.alloc(64);
  fat.writeUInt32BE(0xcafebabe); fat.writeUInt32BE(2, 4);
  fat.writeUInt32BE(0x01000007, 8); fat.writeUInt32BE(0x0100000c, 28);
  assert.deepEqual(binaryArchitectures(fat, 'darwin'), ['x64', 'arm64']);
});

async function fixture(t, machine = 0x8664) {
  const root = await mkdtemp(path.join(tmpdir(), 'cua-stage-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pkg = path.join(root, 'package'), output = path.join(root, 'runtime');
  await mkdir(pkg);
  await writeFile(path.join(pkg, 'cua-driver.exe'), pe(machine));
  await writeFile(path.join(pkg, 'cua-driver-uia.exe'), pe(machine));
  await writeFile(path.join(pkg, 'cua_driver_sdk.dll'), 'must not be copied');
  await writeFile(path.join(pkg, 'LICENSE'), 'MIT fixture');
  return { pkg, output };
}

test('stages only the target payload and removes a previous platform completely', async t => {
  const { pkg, output } = await fixture(t);
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, 'old-linux-binary'), 'stale');
  const spec = targetSpec('x86_64-pc-windows-msvc');
  await stageRuntime(pkg, output, spec);
  assert.deepEqual((await readdir(output)).sort(), ['LICENSE', 'cua-driver-uia.exe', 'cua-driver.exe', 'runtime.json']);
  assert.deepEqual(JSON.parse(await readFile(path.join(output, 'runtime.json'), 'utf8')), {
    version: lock.version, target: 'win32-x64', source: `${lock.release}/cua-driver-rs-${lock.version}-${spec.asset}`,
  });
  await validateRuntime(output, spec);
});

test('a mislabeled CPU binary blocks staging and preserves the previous runtime', async t => {
  const { pkg, output } = await fixture(t, 0xaa64);
  await mkdir(output);
  await writeFile(path.join(output, 'previous'), 'keep');
  await assert.rejects(stageRuntime(pkg, output, targetSpec('x86_64-pc-windows-msvc')), /architecture mismatch/);
  assert.equal(await readFile(path.join(output, 'previous'), 'utf8'), 'keep');
});

test('pre-bundle verification rejects mixed payloads and stale metadata', async t => {
  const { pkg, output } = await fixture(t);
  const spec = targetSpec('x86_64-pc-windows-msvc');
  await stageRuntime(pkg, output, spec);
  await writeFile(path.join(output, 'cua-driver'), 'foreign');
  await assert.rejects(validateRuntime(output, spec), /another platform/);
  await rm(path.join(output, 'cua-driver'));
  await writeFile(path.join(output, 'runtime.json'), JSON.stringify({ version: lock.version, target: 'win32-arm64' }));
  await assert.rejects(validateRuntime(output, spec), /version\/target mismatch/);
});

test('rejects a Windows UI Automation executable for the wrong architecture', async t => {
  const { pkg, output } = await fixture(t);
  await writeFile(path.join(pkg, 'cua-driver-uia.exe'), pe(0xaa64));
  await assert.rejects(stageRuntime(pkg, output, targetSpec('x86_64-pc-windows-msvc')), /architecture mismatch: cua-driver-uia.exe/);
});
