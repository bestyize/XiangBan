import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const sandbox = vm.createContext({URL});
const feed = vm.runInContext(fs.readFileSync(new URL('../src/reset-feed.js', import.meta.url), 'utf8') + '\nResetFeed', sandbox);
const seed = JSON.parse(fs.readFileSync(new URL('../src/reset-seed.json', import.meta.url)));
const now = Date.parse('2026-12-04T08:00:00Z');

test('separates 9 automatic resets from 5 grants, positions by Beijing date', () => {
  const rows = feed.merge([], seed, now);
  assert.equal(rows.length,14);
  assert.equal(rows.filter(r => r.type==='global').length,9);
  assert.equal(rows.filter(r => r.type==='banked').length,5);
  assert.equal(rows.find(r=>r.sourceUrl.endsWith('2122836883877347836')).date,'2026-11-18 07:38');
  assert.equal(feed.index('2026-12-03T17:00:00Z',now),29);
});

test('deduplicates canonical post URLs and equivalent help links', () => {
  const codex = seed.find(r=>r.source_url.endsWith('2128395632465576043'));
  const fable = seed.find(r=>r.source_url.endsWith('2119868704544711108'));
  const business = seed.find(r=>r.source_url.endsWith('2125299248782778588'));
  const synthesized = [
    {...codex,source_url:codex.source_url.replace('x.com','twitter.com')+'?s=20'},
    {...fable,source_url:'https://support.claude.com/en/articles/17506494-claude-fable-5-2-launch-offers'},
    {...business,id:'codex-business-20261124',source_url:'https://help.openai.com/en/articles/20001498-how-resets-work-in-codex'},
  ];
  assert.equal(feed.merge(synthesized,seed,now).length,14);
});

test('rejects unusable snapshots and insecure or cross-provider source links; preserves fallback', () => {
  const event = seed[0];
  const invalid = [null, {sample:true,events:seed}, {sample:false,events:[]},
    {sample:false,events:[{...event,source_url:'javascript:alert(1)'}]},
    {sample:false,events:[{...event,source_url:'https://x.com/_mohansolo/status/2128395632465576043'}]},
    {sample:false,events:[{...event,at:'2026-12-10T06:00:00Z'}]}];
  for (const data of invalid) {
    assert.equal(feed.acceptSnapshot(data,now),null);
    assert.equal(feed.merge(feed.acceptSnapshot(data,now) ?? [],seed,now).length,14);
  }
  assert.equal(feed.escape('<img x="x">'),'&lt;img x=&quot;x&quot;&gt;');
});

test('a published new official event appears once without discarding existing history', () => {
  const newEvent = {...seed[0],id:'new',type:'policy',at:'2026-12-04T07:45:00Z',
    title:'后续安排：不是完成公告',source_url:'https://openai.com/announcements/codex-example'};
  const accepted = feed.acceptSnapshot({sample:false,events:[newEvent,newEvent]},now);
  const result = feed.merge(accepted,seed,now);
  assert.equal(result.length,15);
  assert.equal(result[0].type,'policy');
  assert.equal(result.filter(x=>x.type==='global').length,9);
});
