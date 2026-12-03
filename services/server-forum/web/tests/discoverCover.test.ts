import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { discoverCoverRatio, cachedDiscoverRatio, cacheDiscoverRatio } from '../src/lib/discoverCover.ts'

test('discovery covers preserve in-range ratios and clamp extremes', () => {
  const cases = [
    [3, 4, .75],
    [4, 5, .8],
    [1, 1, 1],
    [4, 3, 4 / 3],
    [7, 5, 7 / 5],
    [1200, 800, 3 / 2],
    [16, 9, 3 / 2],
    [9, 16, .75],
    [0, 0, .75],
  ]
  for (const [w, h, expected] of cases) {
    assert.equal(discoverCoverRatio(w!, h!), expected)
  }
  assert.equal(cacheDiscoverRatio('cover', 4, 5), .8)
  assert.equal(cachedDiscoverRatio('cover'), .8)
})
