import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const wrapper = fileURLToPath(new URL('./cargo.mjs', import.meta.url));

test('a failed test cleans its own build directory and preserves the runnable binary', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'cargo retention '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const temp = path.join(root, 'scratch');
  const target = path.join(root, 'output');
  await mkdir(temp);
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'Cargo.toml'), '[package]\nname="sample"\nversion="0.1.0"\nedition="2021"\n');
  await writeFile(path.join(root, 'src/main.rs'), 'fn main() { println!("ok"); }\n#[test] fn failing() { panic!(); }');
  const options = { cwd: root, env: { ...process.env, TMPDIR: temp, TMP: temp, TEMP: temp, CARGO_TARGET_DIR: target } };
  await exec(process.execPath, [wrapper, 'build', '--offline'], options);
  await assert.rejects(exec(process.execPath, [wrapper, 'test', '--offline'], options), { code: 101 });
  const binary = path.join(target, 'debug', process.platform === 'win32' ? 'sample.exe' : 'sample');
  assert.equal((await exec(binary)).stdout.trim(), 'ok');
  assert.deepEqual((await readdir(temp)).filter(name => name.startsWith('xiangban-cargo-')), []);
  const outputs = await readdir(path.dirname(binary));
  for (const cache of ['deps', 'build', 'incremental', '.fingerprint']) assert.ok(!outputs.includes(cache), cache);
});
