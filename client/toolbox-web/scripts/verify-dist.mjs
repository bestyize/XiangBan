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
  'og-cover.png',
  'apps.json',
  'robots.txt',
  'sitemap.xml',
  'llms.txt',
  'manifest.webmanifest',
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
if (!indexHtml.includes('rel="canonical"')) {
  throw new Error('Missing canonical link in dist/index.html');
}

const ldMatch = indexHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
if (!ldMatch) {
  throw new Error('Missing JSON-LD structured data in dist/index.html');
}
JSON.parse(ldMatch[1]);

const sitemap = readFileSync(join(DIST, 'sitemap.xml'), 'utf8');
const robots = readFileSync(join(DIST, 'robots.txt'), 'utf8');
if (!robots.includes('Sitemap:')) {
  throw new Error('Missing Sitemap directive in dist/robots.txt');
}

const config = JSON.parse(readFileSync(join(DIST, 'apps.json'), 'utf8'));
if (!Array.isArray(config.apps) || config.apps.length === 0) {
  throw new Error('dist/apps.json must contain a non-empty apps array');
}

let seoPageCount = 0;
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

  if (!app.externalUrl) {
    const landingPath = join(DIST, app.id, 'index.html');
    if (!existsSync(landingPath)) {
      throw new Error(`Missing SEO landing page: ${app.id}/index.html`);
    }
    const landingHtml = readFileSync(landingPath, 'utf8');
    const pageLd = landingHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    if (!pageLd) {
      throw new Error(`Missing JSON-LD in ${app.id}/index.html`);
    }
    JSON.parse(pageLd[1]);
    if (!sitemap.includes(`/${app.id}/`)) {
      throw new Error(`Missing /${app.id}/ entry in dist/sitemap.xml`);
    }
    seoPageCount += 1;
  }
}

// Validate generated JS syntax using node --check
execFileSync(process.execPath, ['--check', join(DIST, 'assets', 'app.js')], { stdio: 'inherit' });

console.log(`PASS: verified dist/ (${config.apps.length} apps, ${seoPageCount} SEO pages, sitemap/robots/JSON-LD/icons/JS OK)`);
