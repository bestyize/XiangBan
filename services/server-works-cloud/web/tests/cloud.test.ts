import test from 'node:test';
import assert from 'node:assert/strict';
import { formatFileSize, loadRecentWorks, pushRecentWork } from '../src/lib/cloudApi.ts';

function installMockStorage() {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() { return store.size; },
    clear() { store.clear(); },
    getItem(k: string) { return store.get(k) ?? null; },
    key(i: number) { return Array.from(store.keys())[i] ?? null; },
    removeItem(k: string) { store.delete(k); },
    setItem(k: string, v: string) { store.set(k, v); },
  };
}

test('formatFileSize formats KB and MB cleanly', () => {
  assert.equal(formatFileSize(500), '1 KB');
  assert.equal(formatFileSize(42 * 1024), '42 KB');
  assert.equal(formatFileSize(2.5 * 1024 * 1024), '2.5 MB');
});

test('recent works caps at 3 unique entries', () => {
  installMockStorage();
  pushRecentWork({ slug: 'a1', name: 'A1', url: 'https://a1.app.xiangban.xyz', createdAt: 1 });
  pushRecentWork({ slug: 'a2', name: 'A2', url: 'https://a2.app.xiangban.xyz', createdAt: 2 });
  pushRecentWork({ slug: 'a3', name: 'A3', url: 'https://a3.app.xiangban.xyz', createdAt: 3 });
  const next = pushRecentWork({ slug: 'a4', name: 'A4', url: 'https://a4.app.xiangban.xyz', createdAt: 4 });
  assert.equal(next.length, 3);
  assert.deepEqual(next.map((i) => i.slug), ['a4', 'a3', 'a2']);
  assert.equal(loadRecentWorks().length, 3);
});
