import assert from 'node:assert/strict'
import test from 'node:test'
import { accents, buttonInk } from '../src/lib/accentPalette.ts'
import { groupResetEvents, resetDate, resetElapsed, resetFilterFill, type ResetEvent } from '../src/lib/resetMonitor.ts'

test('reset dates use Shanghai time and elapsed stays anchored to the snapshot', () => {
  assert.equal(resetDate('2026-11-30T16:05:00Z'), '2026-12-01 00:05')
  assert.equal(resetDate('2026-11-30T16:05:00+08:00'), '2026-11-30 16:05')
  assert.equal(resetElapsed('2026-11-30T04:00:00Z', '2026-12-02T10:00:00Z'), '2 天 06 小时前')
  assert.equal(resetElapsed('2026-11-30T04:00:00Z', '2026-12-02T10:00:00Z', true), '2 天前')
  assert.equal(resetElapsed('2026-11-30T04:00:00Z', '2026-11-30T05:00:00Z', true), '1 小时前')
  assert.equal(resetElapsed(null, '2026-12-02T10:00:00Z'), '暂无记录')
})

test('timeline groups multiple events into the same platform day and retains only in-range days', () => {
  const event: ResetEvent = {
    id: 'first', platform: 'chatgpt', type: 'global', at: '2026-11-29T11:00:00Z',
    title: 'First', scope: '', summary: '', interval_days: null, day_index: 29,
  }
  const extra = { ...event, id: 'second', type: 'banked' } as const
  const older = { ...event, id: 'older', day_index: 0 }
  const other = { ...event, id: 'other', platform: 'antigravity' } as const
  const grouped = groupResetEvents([event, extra, older, other, { ...event, day_index: null }, { ...event, day_index: 30 }])
  assert.deepEqual([...grouped.get('chatgpt')!], [[29, [event, extra]], [0, [older]]])
  assert.deepEqual(grouped.get('antigravity')?.get(29), [other])
  assert.equal(grouped.has('claude'), false)
})

test('the active filter keeps white text readable in all six accents and both appearances', () => {
  for (const accent of accents) {
    for (const dark of [false, true]) assert.equal(buttonInk(resetFilterFill(accent.id, dark)), '#ffffff')
  }
})
