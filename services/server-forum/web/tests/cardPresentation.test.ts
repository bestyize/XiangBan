import assert from 'node:assert/strict'
import test from 'node:test'
import { articleLayout, packLayout, wallpaperRatio, masonrySpan } from '../src/lib/cardPresentation.ts'

test('discussion articles use reading cards and site notices use plain rows', () => {
  for (const category of ['discuss', 'design', 'learn', 'casual-chat', 'casual-help', 'resource-help']) assert.equal(articleLayout(category), 'reading')
  assert.equal(articleLayout('site'), 'plain')
})

test('only a wallpaper work feed becomes masonry; abilities remain directories', () => {
  assert.equal(packLayout('wallpaper',true),'masonry')
  for (const kind of ['wallpaper','widget','effect','game']) assert.equal(packLayout(kind),'visual')
  for (const kind of ['reminder','routine','task','goal','skill','expert','workflow']) assert.equal(packLayout(kind,true),'directory')
})
test('portrait posters and square albums keep their ratios within preview bounds', () => {
  assert.equal(wallpaperRatio(600,900,2/3),2/3)
  assert.equal(wallpaperRatio(600,600,2/3),1)
  assert.equal(wallpaperRatio(900,600,2/3),1.5)
  assert.equal(wallpaperRatio(100,10000),4/5)
  assert.equal(wallpaperRatio(10000,100),16/9)
  for (const size of [[0,100],[100,0],[NaN,10],[10,Infinity]]) assert.equal(wallpaperRatio(size[0]!,size[1]!),16/9)
})
test('masonry reserves enough grid rows for each card without a full extra row', () => {
  for (const gap of [8,12,16]) for (const height of [1,140,287.5,399,651]) {
    const span=masonrySpan(height,4,gap), available=span*4+(span-1)*gap
    assert.ok(available>=height)
    assert.ok(available-height<4+gap)
  }
})
