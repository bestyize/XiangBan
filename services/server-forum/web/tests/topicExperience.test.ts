import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { topicExperienceLink } from '../src/lib/topicExperience.ts'

const origin = 'http://127.0.0.1:5185'

test('recognizes existing discussion links to a work or a first-party experience', () => {
  assert.deepEqual(topicExperienceLink('/packs/58', origin), { kind: 'pack', id: 58 })
  assert.deepEqual(topicExperienceLink('https://chat.xiangban.xyz/packs/60', origin), { kind: 'pack', id: 60 })
  assert.deepEqual(topicExperienceLink('https://res.xiangban.xyz/builtin-games/egg-timer/index.html', origin),
    { kind: 'builtin', slug: 'egg-timer' })
})

test('leaves external, malformed and non-experience links in the discussion body', () => {
  for (const href of [
    'https://example.com/packs/60',
    'https://res.xiangban.xyz.example.com/builtin-games/egg-timer/index.html',
    'https://res.xiangban.xyz/builtin-games/egg-timer/icon.webp',
    'https://account@chat.xiangban.xyz/packs/60',
    '/packs/60#comments',
    '/packs/9007199254740993',
    '/t/1425',
  ]) {
    assert.equal(topicExperienceLink(href, origin), undefined, href)
  }
})
