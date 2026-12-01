import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');

const appsRaw = readFileSync(join(SRC, 'apps.json'), 'utf8');
const config = JSON.parse(appsRaw);

const toolsBaseUrl = (process.env.TOOLS_BASE_URL || config.defaultToolsBaseUrl || 'https://res.xiangban.xyz/toolbox')
  .trim()
  .replace(/\/+$/, '');

const runtimeConfig = {
  ...config,
  toolsBaseUrl,
};

const stylesContent = readFileSync(join(SRC, 'styles.css'), 'utf8');
const appJsContent = readFileSync(join(SRC, 'app.js'), 'utf8');
const templateContent = readFileSync(join(SRC, 'template.html'), 'utf8');

const buildHash = createHash('sha256')
  .update(stylesContent)
  .update(appJsContent)
  .update(JSON.stringify(runtimeConfig))
  .digest('hex')
  .slice(0, 10);

const escapeHtml = (str) =>
  String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const safeJsonForScript = JSON.stringify(runtimeConfig).replaceAll('<', '\\u003c');

const indexHtml = templateContent
  .replaceAll('{{SITE_NAME}}', escapeHtml(runtimeConfig.siteName))
  .replaceAll('{{SITE_TITLE}}', escapeHtml(runtimeConfig.siteTitle))
  .replaceAll('{{SITE_DESCRIPTION}}', escapeHtml(runtimeConfig.siteDescription))
  .replaceAll('{{TOOLS_BASE_URL}}', escapeHtml(toolsBaseUrl))
  .replaceAll('{{BUILD_HASH}}', buildHash)
  .replace('{{CONFIG_JSON}}', safeJsonForScript);

rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, 'assets'), { recursive: true });
mkdirSync(join(DIST, 'icons'), { recursive: true });

writeFileSync(join(DIST, 'index.html'), indexHtml, 'utf8');
writeFileSync(join(DIST, 'assets', 'styles.css'), stylesContent, 'utf8');
writeFileSync(join(DIST, 'assets', 'app.js'), appJsContent, 'utf8');
writeFileSync(join(DIST, 'apps.json'), JSON.stringify(runtimeConfig, null, 2) + '\n', 'utf8');

cpSync(join(SRC, '404.html'), join(DIST, '404.html'));
cpSync(join(SRC, 'favicon.svg'), join(DIST, 'favicon.svg'));
cpSync(join(SRC, 'icons'), join(DIST, 'icons'), { recursive: true });

console.log(`Built toolbox-web -> dist/ (hash=${buildHash}, toolsBaseUrl=${toolsBaseUrl}, apps=${runtimeConfig.apps.length})`);
