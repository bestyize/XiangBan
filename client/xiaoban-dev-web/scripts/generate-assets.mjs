import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { appSchema, desktopSchema, limits } from '../src/pack-validator.mjs';

const output = path => new URL('../dist/' + path, import.meta.url);
await Promise.all([mkdir(output('schemas/'), { recursive: true }), mkdir(output('scripts/'), { recursive: true })]);
for (const [name, value] of Object.entries({
  'manifest-app-v2.schema.json': appSchema,
  'manifest-desktop-v2.schema.json': desktopSchema,
  'limits.json': limits,
})) {
  await writeFile(output('schemas/' + name), JSON.stringify(value, null, 2) + '\n');
}

const core = await readFile(new URL('../src/pack-validator.mjs', import.meta.url), 'utf8');
const command = [
  '',
  "if (process.argv.length !== 3) {",
  "  console.error('用法：node xiaoban-pack-check.mjs work.zip');",
  "  process.exitCode = 2;",
  "} else {",
  "  try {",
  "    const { openAsBlob } = await import('node:fs');",
  "    const report = await validatePack(await openAsBlob(process.argv[2]));",
  "    for (const { status, label, detail } of report.checks) {",
  "      console.log('[' + status + '] ' + label + ' · ' + detail);",
  "    }",
  "    process.exitCode = report.checks.some(check => check.status === 'err') ? 1 : 0;",
  "  } catch (error) {",
  "    console.error(error.message);",
  "    process.exitCode = 2;",
  "  }",
  "}",
  '',
].join('\n');
await writeFile(output('scripts/xiaoban-pack-check.mjs'), core + command);
