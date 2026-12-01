import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(__dirname, '..', 'dist');

const requiredFiles = [
  'index.html',
  '404.html',
  'favicon.svg',
  'apps.json',
  'assets/styles.css',
  'assets/app.js',
];

for (const rel of requiredFiles) {
  const full = join(DIST, rel);
  if (!existsSync(full)) {
    throw new Error(`Missing build output: ${rel}`);
  }
}

const indexHtml = readFileSync(join(DIST, 'index.html'), 'utf8');
if (/\{\{[A-Z0-9_]+\}\}/.test(indexHtml)) {
  throw new Error('Unresolved template placeholder found in dist/index.html');
}

const config = JSON.parse(readFileSync(join(DIST, 'apps.json'), 'utf8'));
if (!Array.isArray(config.apps) || config.apps.length === 0) {
  throw new Error('dist/apps.json must contain a non-empty apps array');
}

for (const app of config.apps) {
  if (!app.id || !app.name || !app.icon || (!app.path && !app.externalUrl)) {
    throw new Error(`Invalid app entry: ${JSON.stringify(app)}`);
  }
  const iconFull = join(DIST, app.icon);
  if (!existsSync(iconFull)) {
    throw new Error(`Missing icon file for ${app.id}: ${app.icon}`);
  }
  const url = app.externalUrl || `${config.toolsBaseUrl}${app.path}${app.query || ''}`;
  new URL(url);
}

// Validate generated JS syntax using node --check
execFileSync(process.execPath, ['--check', join(DIST, 'assets', 'app.js')], { stdio: 'inherit' });

console.log(`PASS: verified dist/ (${config.apps.length} apps, icons intact, JS syntax OK)`);
