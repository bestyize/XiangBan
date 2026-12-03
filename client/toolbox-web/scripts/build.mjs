import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');

const appsRaw = readFileSync(join(SRC, 'apps.json'), 'utf8');
const config = JSON.parse(appsRaw);

const siteUrl = (process.env.SITE_URL || config.siteUrl || 'https://tools.xiangban.xyz')
  .trim()
  .replace(/\/+$/, '');
const siteBrand = config.siteBrand || '相伴云端工具箱';
const siteKeywords = Array.isArray(config.siteKeywords) ? config.siteKeywords.join(', ') : '';

const toolsBaseUrl = (process.env.TOOLS_BASE_URL || config.defaultToolsBaseUrl || 'https://res.xiangban.xyz/toolbox')
  .trim()
  .replace(/\/+$/, '');

const runtimeConfig = {
  ...config,
  siteUrl,
  toolsBaseUrl,
  analyticsEndpoint: process.env.ANALYTICS_ENDPOINT || 'https://manager.xiangban.xyz/api/v1/metrics/collect',
};

const internalApps = runtimeConfig.apps.filter((app) => !app.externalUrl);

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
  String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const safeJsonForScript = (obj) => JSON.stringify(obj).replaceAll('<', '\\u003c');

const getAppLaunchUrl = (app) => {
  if (app.externalUrl) return app.externalUrl;
  const path = app.path.startsWith('/') ? app.path : `/${app.path}`;
  return `${toolsBaseUrl}${path}${app.query || ''}`;
};

const faqs = [
  {
    q: '相伴云端工具箱里的工具真的免费且不上传文件吗？',
    a: '是的。PhotoCraft、VectorCraft、PdfCraft、CADCraft、Excalidraw 与 Draw.io 均基于纯前端 WebAssembly 或 JavaScript 在你的本地浏览器内运行，所有图片、PSD、PDF、DWG/DXF 图纸与流程图都在本机处理，不会上传到任何服务器，且完全免费、无需登录。',
  },
  {
    q: '支持在线打开和编辑哪些常见文件格式？',
    a: '支持 PSD、PNG、JPG、WebP（PhotoCraft），SVG 矢量图形（VectorCraft），PDF 合并、拆分与加密（PdfCraft），DWG 与 DXF 工程图纸（CADCraft），手绘白板 .excalidraw（Excalidraw），以及流程图与 UML 架构图 .drawio / .xml（Draw.io）。',
  },
  {
    q: '需要下载安装客户端或注册账号吗？',
    a: '不需要。打开 https://tools.xiangban.xyz/ 点击任意图标即可在类 macOS 网页窗口内直接启动，支持多窗口切换、浏览器全屏及独立新标签页打开，免安装、免注册、无导出水印。',
  },
];

const homeJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': 'https://xiaban.xyz/#organization',
      name: '小伴 XiangBan',
      url: 'https://xiaban.xyz/',
      logo: `${siteUrl}/icons/xiaban.svg`,
    },
    {
      '@type': 'WebSite',
      '@id': `${siteUrl}/#website`,
      url: `${siteUrl}/`,
      name: siteBrand,
      alternateName: runtimeConfig.siteName,
      description: runtimeConfig.siteDescription,
      inLanguage: 'zh-CN',
      publisher: { '@id': 'https://xiaban.xyz/#organization' },
    },
    {
      '@type': 'CollectionPage',
      '@id': `${siteUrl}/#webpage`,
      url: `${siteUrl}/`,
      name: runtimeConfig.siteTitle,
      description: runtimeConfig.siteDescription,
      inLanguage: 'zh-CN',
      isPartOf: { '@id': `${siteUrl}/#website` },
      mainEntity: {
        '@type': 'ItemList',
        name: '纯前端开源专业工具列表',
        numberOfItems: internalApps.length,
        itemListElement: internalApps.map((app, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          item: {
            '@type': 'WebApplication',
            name: app.name,
            url: `${siteUrl}/${app.id}/`,
            applicationCategory: app.category || 'UtilitiesApplication',
            operatingSystem: 'Web Browser',
            inLanguage: 'zh-CN',
            isAccessibleForFree: true,
            description: app.seoDescription || app.subtitle,
            image: `${siteUrl}/${app.icon}`,
            softwareHelp: app.repo,
            offers: {
              '@type': 'Offer',
              price: '0',
              priceCurrency: 'CNY',
            },
          },
        })),
      },
    },
    {
      '@type': 'FAQPage',
      mainEntity: faqs.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.a,
        },
      })),
    },
  ],
};

const seoStaticContent = `
      <section class="sr-only" aria-label="收录工具目录与常见问题">
        <h2>${escapeHtml(siteBrand)} — 免安装零上传纯前端开源工具目录</h2>
        <p>${escapeHtml(runtimeConfig.siteDescription)}</p>
        <ul>
          ${internalApps
            .map((app) => {
              const formats = Array.isArray(app.formats) ? `支持格式：${app.formats.join('、')}。` : '';
              return `<li><article><h3><a href="/${escapeHtml(app.id)}/">${escapeHtml(app.name)} — ${escapeHtml(app.subtitle)}</a></h3><p>${escapeHtml(app.seoDescription || app.subtitle)} ${escapeHtml(formats)} 技术栈：${escapeHtml(app.tech)}，开源协议：${escapeHtml(app.license)}。</p></article></li>`;
            })
            .join('\n          ')}
        </ul>
        <h2>常见问题</h2>
        ${faqs
          .map((item) => `<article><h3>${escapeHtml(item.q)}</h3><p>${escapeHtml(item.a)}</p></article>`)
          .join('\n        ')}
        <p>由 <a href="https://xiaban.xyz/">小伴门户 (xiaban.xyz)</a> 维护的公益纯前端开源工具站。</p>
      </section>
      <noscript>
        <section style="position:relative;z-index:20;max-width:760px;margin:24px auto;padding:24px;border-radius:16px;background:rgba(15,23,42,0.88);color:#f8fafc;line-height:1.7;">
          <h2>${escapeHtml(siteBrand)}</h2>
          <p>${escapeHtml(runtimeConfig.siteDescription)}</p>
          <ul>
            ${internalApps
              .map(
                (app) =>
                  `<li><a style="color:#7dd3fc;" href="/${escapeHtml(app.id)}/">${escapeHtml(app.name)}</a> — ${escapeHtml(app.subtitle)}（<a style="color:#cbd5e1;" href="${escapeHtml(getAppLaunchUrl(app))}" rel="noopener noreferrer">直接打开</a>）</li>`
              )
              .join('\n            ')}
          </ul>
        </section>
      </noscript>`;

const renderToolLandingPage = (app) => {
  const pageUrl = `${siteUrl}/${app.id}/`;
  const launchUrl = getAppLaunchUrl(app);
  const title = app.seoTitle || `${app.name} — ${app.subtitle} | ${siteBrand}`;
  const description = app.seoDescription || app.subtitle;
  const keywords = [...(app.keywords || []), siteBrand, '纯前端本地运行', '免费零上传'].join(', ');
  const formats = Array.isArray(app.formats) ? app.formats : [];
  const highlights = Array.isArray(app.highlights) ? app.highlights : [app.subtitle];
  const siblings = internalApps.filter((item) => item.id !== app.id);

  const toolJsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'SoftwareApplication',
        name: app.name,
        url: pageUrl,
        applicationCategory: app.category || 'UtilitiesApplication',
        operatingSystem: 'Web Browser',
        inLanguage: 'zh-CN',
        isAccessibleForFree: true,
        description,
        image: `${siteUrl}/${app.icon}`,
        codeRepository: app.repo,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'CNY',
        },
        publisher: {
          '@type': 'Organization',
          name: '小伴 XiangBan',
          url: 'https://xiaban.xyz/',
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: siteBrand, item: `${siteUrl}/` },
          { '@type': 'ListItem', position: 2, name: app.name, item: pageUrl },
        ],
      },
    ],
  };

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta name="keywords" content="${escapeHtml(keywords)}" />
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />
  <meta name="theme-color" content="#1e222c" />
  <link rel="canonical" href="${escapeHtml(pageUrl)}" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="apple-touch-icon" href="/${escapeHtml(app.icon)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="${escapeHtml(siteBrand)}" />
  <meta property="og:locale" content="zh_CN" />
  <meta property="og:url" content="${escapeHtml(pageUrl)}" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:image" content="${escapeHtml(siteUrl)}/og-cover.png" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${escapeHtml(siteUrl)}/og-cover.png" />
  <script type="application/ld+json">${safeJsonForScript(toolJsonLd)}</script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Microsoft YaHei", sans-serif;
      color: #f8fafc;
      background:
        radial-gradient(90% 80% at 14% 12%, rgba(255, 168, 118, 0.34), transparent 52%),
        radial-gradient(85% 85% at 86% 20%, rgba(74, 144, 226, 0.42), transparent 58%),
        linear-gradient(145deg, #131b2e 0%, #1d2c48 48%, #182235 100%);
      padding: 28px 18px 48px;
      line-height: 1.65;
    }
    .wrap { max-width: 820px; margin: 0 auto; }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 22px;
      font-size: 13px;
      color: rgba(248, 250, 252, 0.78);
    }
    .topbar a { color: #e2e8f0; text-decoration: none; }
    .topbar a:hover { color: #ffffff; text-decoration: underline; }
    .card {
      border-radius: 24px;
      padding: 32px 28px;
      background: rgba(24, 30, 44, 0.78);
      backdrop-filter: blur(28px) saturate(180%);
      -webkit-backdrop-filter: blur(28px) saturate(180%);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 28px 70px rgba(0, 0, 0, 0.42);
    }
    .hero { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; margin-bottom: 20px; }
    .icon {
      width: 72px;
      height: 72px;
      border-radius: 18px;
      background: rgba(255, 255, 255, 0.08);
      padding: 8px;
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.32);
      flex-shrink: 0;
    }
    .icon img { width: 100%; height: 100%; object-fit: contain; border-radius: 12px; }
    h1 { font-size: clamp(22px, 3.2vw, 30px); font-weight: 700; letter-spacing: -0.02em; margin-bottom: 6px; }
    .sub { font-size: 15px; color: rgba(226, 232, 240, 0.84); }
    .desc { font-size: 15px; color: rgba(241, 245, 249, 0.9); margin-bottom: 22px; }
    .actions { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 26px; }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 11px 20px;
      border-radius: 12px;
      font-size: 14.5px;
      font-weight: 600;
      text-decoration: none;
      transition: transform 0.15s ease, background 0.15s ease;
    }
    .btn:hover { transform: translateY(-1px); }
    .btn-primary { background: #0a84ff; color: #ffffff; }
    .btn-primary:hover { background: #0070e0; }
    .btn-secondary { background: rgba(255, 255, 255, 0.11); color: #f8fafc; border: 1px solid rgba(255, 255, 255, 0.18); }
    .btn-secondary:hover { background: rgba(255, 255, 255, 0.18); }
    .badges { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 24px; }
    .badge {
      font-size: 12px;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(148, 163, 184, 0.16);
      border: 1px solid rgba(255, 255, 255, 0.12);
      color: #e2e8f0;
    }
    h2 { font-size: 16px; font-weight: 650; margin: 22px 0 10px; color: #ffffff; }
    ul.features { padding-left: 20px; color: rgba(226, 232, 240, 0.9); font-size: 14.5px; }
    ul.features li { margin-bottom: 8px; }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 10px;
      margin-top: 18px;
      padding: 14px;
      border-radius: 14px;
      background: rgba(15, 23, 42, 0.45);
      border: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 13px;
    }
    .meta-grid span { display: block; color: rgba(148, 163, 184, 0.9); font-size: 12px; }
    .meta-grid strong { color: #f8fafc; font-weight: 600; }
    .meta-grid a { color: #7dd3fc; text-decoration: none; }
    .others { margin-top: 26px; padding-top: 20px; border-top: 1px solid rgba(255, 255, 255, 0.1); }
    .other-links { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    .other-link {
      font-size: 13px;
      padding: 6px 12px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.07);
      border: 1px solid rgba(255, 255, 255, 0.1);
      color: #e2e8f0;
      text-decoration: none;
    }
    .other-link:hover { background: rgba(255, 255, 255, 0.14); color: #ffffff; }
  </style>
</head>
<body>
  <div class="wrap">
    <nav class="topbar" aria-label="面包屑导航">
      <div><a href="/">← 返回 ${escapeHtml(siteBrand)}桌面</a></div>
      <div><a href="https://xiaban.xyz/" target="_blank" rel="noopener noreferrer">小伴门户 xiaban.xyz ↗</a></div>
    </nav>
    <main class="card">
      <div class="hero">
        <div class="icon"><img src="/${escapeHtml(app.icon)}" alt="${escapeHtml(app.name)} 图标" width="56" height="56" /></div>
        <div>
          <h1>${escapeHtml(app.name)} — ${escapeHtml(app.subtitle)}</h1>
          <p class="sub">100% 浏览器本地运行 · 零上传保护隐私 · 开源免费免登录</p>
        </div>
      </div>
      <p class="desc">${escapeHtml(description)}</p>
      <div class="actions">
        <a class="btn btn-primary" href="/?open=${escapeHtml(app.id)}">在工具箱桌面窗口中打开</a>
        <a class="btn btn-secondary" href="${escapeHtml(launchUrl)}" target="_blank" rel="noopener noreferrer">独立全屏直达 ↗</a>
      </div>
      <div class="badges">
        <span class="badge">免费免登录</span>
        <span class="badge">本地运行 · 零上传</span>
        <span class="badge">${escapeHtml(app.tech)}</span>
        <span class="badge">${escapeHtml(app.license)}</span>
        ${formats.map((fmt) => `<span class="badge">支持 ${escapeHtml(fmt)}</span>`).join('\n        ')}
      </div>
      <h2>核心特点</h2>
      <ul class="features">
        ${highlights.map((item) => `<li>${escapeHtml(item)}</li>`).join('\n        ')}
      </ul>
      <div class="meta-grid">
        <div><span>运行方式</span><strong>纯前端浏览器本地计算</strong></div>
        <div><span>隐私说明</span><strong>文件不上传服务器</strong></div>
        <div><span>上游开源项目</span><strong><a href="${escapeHtml(app.repo)}" target="_blank" rel="noopener noreferrer">${escapeHtml(app.repoLabel)} ↗</a></strong></div>
        <div><span>所属站点</span><strong><a href="/">${escapeHtml(siteBrand)}</a></strong></div>
      </div>
      <section class="others" aria-label="更多纯前端开源工具">
        <h2>探索其他免费本地工具</h2>
        <div class="other-links">
          ${siblings
            .map(
              (item) =>
                `<a class="other-link" href="/${escapeHtml(item.id)}/">${escapeHtml(item.name)} · ${escapeHtml(item.subtitle)}</a>`
            )
            .join('\n          ')}
        </div>
      </section>
    </main>
  </div>
</body>
</html>
`;
};

const indexHtml = templateContent
  .replaceAll('{{SITE_NAME}}', escapeHtml(runtimeConfig.siteName))
  .replaceAll('{{SITE_BRAND}}', escapeHtml(siteBrand))
  .replaceAll('{{SITE_URL}}', escapeHtml(siteUrl))
  .replaceAll('{{SITE_TITLE}}', escapeHtml(runtimeConfig.siteTitle))
  .replaceAll('{{SITE_DESCRIPTION}}', escapeHtml(runtimeConfig.siteDescription))
  .replaceAll('{{SITE_KEYWORDS}}', escapeHtml(siteKeywords))
  .replaceAll('{{TOOLS_BASE_URL}}', escapeHtml(toolsBaseUrl))
  .replaceAll('{{BUILD_HASH}}', buildHash)
  .replace('{{SEO_JSONLD}}', safeJsonForScript(homeJsonLd))
  .replace('{{SEO_STATIC_CONTENT}}', seoStaticContent)
  .replace('{{CONFIG_JSON}}', safeJsonForScript(runtimeConfig));

const lastMod = new Date().toISOString().slice(0, 10);

const robotsTxt = [
  'User-agent: *',
  'Allow: /',
  '',
  `Sitemap: ${siteUrl}/sitemap.xml`,
  '',
].join('\n');

const sitemapUrls = [
  { loc: `${siteUrl}/`, priority: '1.0', changefreq: 'weekly' },
  ...internalApps.map((app) => ({
    loc: `${siteUrl}/${app.id}/`,
    priority: '0.9',
    changefreq: 'monthly',
  })),
];

const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls
  .map(
    (entry) => `  <url>
    <loc>${escapeHtml(entry.loc)}</loc>
    <lastmod>${lastMod}</lastmod>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
  )
  .join('\n')}
</urlset>
`;

const llmsTxt = [
  `# ${siteBrand} (${runtimeConfig.siteName})`,
  '',
  `> ${runtimeConfig.siteDescription}`,
  '',
  `- 站点主页: ${siteUrl}/`,
  `- 所属门户: https://xiaban.xyz/`,
  `- 隐私模式: 100% 浏览器本地运行（WebAssembly / 纯前端），文件不上传服务器，免费免登录`,
  '',
  '## 收录工具',
  '',
  ...internalApps.map((app) => {
    const formats = Array.isArray(app.formats) ? ` | 格式: ${app.formats.join(', ')}` : '';
    return `- [${app.name}](${siteUrl}/${app.id}/): ${app.seoDescription || app.subtitle}${formats} | 开源协议: ${app.license} (${app.repo})`;
  }),
  '',
].join('\n');

const manifestJson = {
  name: siteBrand,
  short_name: '相伴工具箱',
  description: runtimeConfig.siteDescription,
  start_url: '/',
  display: 'standalone',
  background_color: '#182235',
  theme_color: '#1e222c',
  lang: 'zh-CN',
  icons: [
    { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
    { src: '/icons/photocraft.png', sizes: '192x192', type: 'image/png' },
  ],
};

rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, 'assets'), { recursive: true });
mkdirSync(join(DIST, 'icons'), { recursive: true });

writeFileSync(join(DIST, 'index.html'), indexHtml, 'utf8');
writeFileSync(join(DIST, 'assets', 'styles.css'), stylesContent, 'utf8');
writeFileSync(join(DIST, 'assets', 'app.js'), appJsContent, 'utf8');
writeFileSync(join(DIST, 'apps.json'), JSON.stringify(runtimeConfig, null, 2) + '\n', 'utf8');
writeFileSync(join(DIST, 'robots.txt'), robotsTxt, 'utf8');
writeFileSync(join(DIST, 'sitemap.xml'), sitemapXml, 'utf8');
writeFileSync(join(DIST, 'llms.txt'), llmsTxt, 'utf8');
writeFileSync(join(DIST, 'manifest.webmanifest'), JSON.stringify(manifestJson, null, 2) + '\n', 'utf8');

for (const app of internalApps) {
  const dir = join(DIST, app.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), renderToolLandingPage(app), 'utf8');
}

cpSync(join(SRC, '404.html'), join(DIST, '404.html'));
cpSync(join(SRC, 'favicon.svg'), join(DIST, 'favicon.svg'));
if (existsSync(join(SRC, 'og-cover.png'))) {
  cpSync(join(SRC, 'og-cover.png'), join(DIST, 'og-cover.png'));
}
cpSync(join(SRC, 'icons'), join(DIST, 'icons'), { recursive: true });

console.log(
  `Built toolbox-web -> dist/ (hash=${buildHash}, toolsBaseUrl=${toolsBaseUrl}, apps=${runtimeConfig.apps.length}, seoPages=${internalApps.length})`
);
