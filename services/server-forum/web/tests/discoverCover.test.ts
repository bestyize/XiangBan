import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { discoverCoverRatio, cachedDiscoverRatio, cacheDiscoverRatio } from '../src/lib/discoverCover.ts'

test('discovery covers preserve in-range ratios and clamp extremes', () => {
  for (const [w, h, expected] of [[3,4,.75], [4,5,.8], [1,1,1], [4,3,4/3], [16,9,4/3], [9,16,.75], [0,0,.75]]) {
    assert.equal(discoverCoverRatio(w!, h!), expected)
  }
  assert.equal(cacheDiscoverRatio('cover', 4, 5), .8)
  assert.equal(cachedDiscoverRatio('cover'), .8)
})
