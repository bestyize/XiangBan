import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const base = 'client/xiaoban-multiplatform/androidApp/src/main/';
const read = path => readFileSync(resolve(root, path), 'utf8');
const html = read(base + 'assets/game-packs-v2/quick-launch/index.html');
const native = read(base + 'kotlin/xyz/xiangban/xiaoban/QuickLaunchShortcut.kt');
const manifest = read(base + 'AndroidManifest.xml');
const appsSource = html.match(/const apps=\[([\s\S]*?)\];/)?.[1];
assert.ok(appsSource, 'missing Quick Launch catalog');
const webNames = [...appsSource.matchAll(/(?:^|[,{])\s*(?:name|"name")\s*:\s*(?:"([^"]+)"|'([^']+)')/g)]
  .map(match => match[1] ?? match[2]);
const nativeEntries = [...native.matchAll(/Target\("([^"]+)", "([^"]+\.webp)"/g)];
const nativeNames = nativeEntries.map(match => match[1]);
assert.equal(webNames.length, 104, 'web catalog should list 104 apps');
assert.equal(new Set(webNames).size, 104, 'web catalog contains duplicate names');
assert.equal(nativeNames.length, 104, 'native catalog should list 104 apps');
assert.deepEqual(nativeNames, webNames, 'native and web catalog ordering/names differ');
assert.ok(!/(?:scheme|"scheme")\s*:/.test(appsSource), 'home launch must not depend on URL schemes');
for (const [, name, image] of nativeEntries) {
  assert.ok(existsSync(resolve(root, base + 'assets/game-packs-v2/quick-launch/icons/' + image)),
    'missing icon for ' + name + ': ' + image);
}
assert.match(native, /getLaunchIntentForPackage/, 'known app packages must use Android launcher');
const inventory = read('client/xiaoban-multiplatform/docs/quick-launch-homepages.md');
const homeTargets = new Map([...native.matchAll(/^ *Target\("([^"]+)".*homepage = "([^"]+)"/gm)]
  .map(match => [match[1], match[2]]));
const documented = [...inventory.matchAll(/^\| ([^|]+) \| [^|]+ \| `([^`]+)` \|/gm)];
assert.equal(homeTargets.size, documented.length, 'keep the home link inventory in sync');
assert.equal(new Set(documented.map(match => match[1])).size, documented.length, 'duplicate documented home target');
for (const [, name, address] of documented) {
  assert.equal(homeTargets.get(name), address, 'undocumented or mismatched home link for ' + name);
  if (address.startsWith('intent:')) {
    assert.match(address, /^intent:#Intent;action=[\w.]+;(?:[^;]+;)*end$/, 'invalid Android home intent: ' + name);
  } else {
    assert.ok(new URL(address).hostname, 'home link must have a destination: ' + name);
  }
  const target = native.split('\n').find(line => line.includes('Target("' + name + '",'));
  assert.ok(target.includes('packages = listOf("'), 'home link must be bound to a package: ' + name);
}
assert.equal(homeTargets.get('哔哩哔哩'), 'bilibili://home');
assert.equal(homeTargets.get('小红书'), 'xhsdiscover://home/explore');
assert.equal(homeTargets.get('快手极速版'), 'ksnebula://home');
assert.equal(homeTargets.get('百度'), 'intent:#Intent;action=com.baidu.searchbox.action.HOME;category=android.intent.category.DEFAULT;B.key_switch_to_home=true;end');
assert.match(native, /setPackage\(packageName\)/, 'home intents must be restricted to the installed target');
assert.match(native, /activity\.startActivity\(fallback\)/, 'unsupported home links must use the normal launcher');
assert.match(native, /queryIntentActivities/, 'unknown packages must resolve installed launchers');
assert.match(native, /appleOnly/, 'unsupported Apple-only entries must not start arbitrary apps');
assert.match(manifest, /android\.intent\.category\.LAUNCHER/, 'launcher package visibility is required');
assert.ok(!/<uses-permission[^>]*QUERY_ALL_PACKAGES/.test(manifest), 'do not request broad package inventory access');
assert.match(html, /quickLaunch\.available/, 'detail must check installed launchability');
console.log(`Quick Launch: 104 apps, ${homeTargets.size} documented home links, package scoping, fallback and icons verified.`);
