import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(projectRoot, '../..');
const distDir = path.join(projectRoot, 'dist');
const v2PackDir = path.join(projectRoot, 'v2-pack');
const outDir = path.join(repoRoot, 'artifacts', 'people-vend-me-v2');
const outZip = path.join(repoRoot, 'artifacts', 'people-vend-me-v2.zip');

if (!existsSync(distDir)) {
  throw new Error('缺少 dist/ 目录，请先执行 npm run build');
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
cpSync(distDir, outDir, { recursive: true });
cpSync(v2PackDir, outDir, { recursive: true });

rmSync(outZip, { force: true });
execFileSync('zip', ['-r', '-X', outZip, '.'], { cwd: outDir, stdio: 'inherit' });
console.log(`V2 小程序目录已生成: ${outDir}`);
console.log(`V2 小程序 ZIP 已生成: ${outZip}`);
