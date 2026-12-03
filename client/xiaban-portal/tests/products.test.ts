import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BRAND_ICON_URL,
  DEFAULT_ASSET_BASE,
  DESKTOP_URL,
  FILTERS,
  FOOTER_LINKS,
  MOBILE_URL,
  PRODUCTS,
  SERVICE_URL,
  TOOLBOX_URL,
  WALLPAPER_URL,
} from '../src/data/products.ts';
import { resolveView } from '../src/lib/router.ts';

test('catalog contains all 11 expected products in order with daily voting second to last', () => {
  assert.deepEqual(
    PRODUCTS.map((p) => p.id),
    [
      'mobile',
      'desktop',
      'community',
      'game',
      'people',
      'wallpaper',
      'toolbox',
      'ai-subscriptions',
      'developer-center',
      'vote',
      'tech-services',
    ]
  );
  for (const filter of FILTERS) {
    const expectedCount = filter.key === 'all'
      ? PRODUCTS.length
      : PRODUCTS.filter((product) => product.category === filter.key).length;
    assert.equal(filter.count, expectedCount, filter.label);
  }
});

test('website cards use dedicated covers and screenshots', () => {
  const portals = [
    { id: 'toolbox', label: '相伴云端工具箱', url: TOOLBOX_URL },
    { id: 'ai-subscriptions', label: 'AI 订阅测评', url: 'https://aireset.xiaban.xyz/' },
    { id: 'developer-center', label: '开发者中心', url: 'https://dev.xiaban.xyz/' },
    { id: 'vote', label: '每日一议', url: 'https://toupiao.xiaban.xyz/' },
    { id: 'tech-services', label: '技术服务', url: SERVICE_URL },
  ];
  assert.deepEqual(FOOTER_LINKS.slice(-portals.length), portals.map(({ label, url }) => ({ label, url })));
  for (const { id, url } of portals) {
    const item = PRODUCTS.find((product) => product.id === id);
    assert.ok(item);
    assert.equal(item.category, 'web');
    assert.equal(item.url, url);
    assert.equal(item.previewKind, 'full-center');
    assert.ok(item.previewImages.primary.endsWith('/site-' + id + '-cover.webp'));
    assert.ok(item.shots[0]?.src.endsWith('/site-' + id + '.webp'));
  }
  assert.equal(resolveView('/service'), 'service');
  assert.equal(resolveView('/services'), 'service');
});

test('desktop and mobile landing pages are hosted under xiaban.xyz and wallpaper is standalone', () => {
  assert.equal(MOBILE_URL, 'https://xiaban.xyz/app');
  assert.equal(DESKTOP_URL, 'https://xiaban.xyz/desktop');
  assert.equal(WALLPAPER_URL, 'https://wallpaper.xiangban.xyz/');
});

test('all images are WebP hosted on res.xiangban.xyz', () => {
  const urls: string[] = [BRAND_ICON_URL];
  for (const p of PRODUCTS) {
    urls.push(p.previewImages.primary);
    if (p.previewImages.secondary) urls.push(p.previewImages.secondary);
    if (p.previewImages.tertiary) urls.push(p.previewImages.tertiary);
    for (const s of p.shots) urls.push(s.src);
  }
  for (const url of urls) {
    assert.ok(url.startsWith(`${DEFAULT_ASSET_BASE}/`), `Expected resource host URL: ${url}`);
    assert.ok(url.endsWith('.webp'), `Expected WebP image: ${url}`);
  }
});

test('all product links use HTTPS', () => {
  for (const p of PRODUCTS) {
    assert.ok(p.url.startsWith('https://'), `Expected HTTPS product URL: ${p.url}`);
  }
});
