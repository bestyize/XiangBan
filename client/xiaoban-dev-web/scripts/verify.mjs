import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { openAsBlob } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validatePack } from '../src/pack-validator.mjs';

const file = path => new URL('../dist/' + path, import.meta.url);
const check = async path => validatePack(await openAsBlob(file(path)));
const isError = result => result.status === 'err';

test('all six published works pass the real ZIP validator', async () => {
  for (const path of [
    'starter-game-v2.zip', 'starter-app-v2.zip', 'desktop/focus-card.zip',
    'desktop/starter-glitter.zip', 'desktop/starter-tide.zip', 'desktop/starter-little-garden.zip',
  ]) {
    const result = await check('starters/' + path);
    assert.ok(result.manifest, path);
    assert.deepEqual(result.checks.filter(isError), [], path);
    assert.ok(result.checks.some(item => item.label === 'ZIP 数据完整性'), path);
  }
});

test('missing cover and non-ZIP input are rejected', async () => {
  const broken = await check('samples/quiz-missing-cover.zip');
  assert.ok(broken.checks.some(item => isError(item) && item.detail.includes('cover')));
  const other = await validatePack(new Blob(['a file with no ZIP structure']));
  assert.ok(other.checks.some(isError));
});

test('corrupted compressed data cannot pass', async () => {
  const data = await readFile(file('starters/starter-game-v2.zip'));
  const offset = 30 + data.readUInt16LE(26) + data.readUInt16LE(28);
  data[offset] ^= 0xff;
  const result = await validatePack(new Blob([data]));
  assert.ok(result.checks.some(isError));
});

test('CLI runs the same checks from its single downloadable file', () => {
  const script = fileURLToPath(file('scripts/xiaoban-pack-check.mjs'));
  for (const [name, status] of [['starters/starter-game-v2.zip', 0], ['samples/quiz-missing-cover.zip', 1]]) {
    const result = spawnSync(process.execPath, [script, fileURLToPath(file(name))], { encoding: 'utf8' });
    assert.equal(result.status, status, result.stderr || result.stdout);
  }
});

test('homepage and Agent index link to built assets', async () => {
  const html = await readFile(file('index.html'), 'utf8');
  const llms = await readFile(file('llms.txt'), 'utf8');
  const paths = [...html.matchAll(/(?:href|src)="\/([^"#]+)"/g), ...llms.matchAll(/\(https:\/\/dev\.xiaban\.xyz\/([^)]*)\)/g)];
  for (const [, path] of paths) await access(file(path));
  assert.doesNotMatch(html, /data-toast|演示模式|三端共用同一个 ZIP/);
  for (const dir of ['xiaoban-app-studio', 'xiaoban-pack-studio']) {
    await access(file('skills/' + dir + '.zip'));
    const entry = await readFile(file('skills/' + dir + '/SKILL.md'), 'utf8');
    for (const [, path] of entry.matchAll(/\((references\/[^)]+)\)/g)) {
      await access(file('skills/' + dir + '/' + path));
    }
  }
});
