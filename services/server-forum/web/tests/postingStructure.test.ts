import { test } from 'node:test'
import { deepStrictEqual, strictEqual } from 'node:assert'
import { discussRootHint, postingLocation, postingSections, postingSelection } from '../src/lib/postingStructure.ts'
import type { Category } from '../src/api/types.ts'

function row(id: number, slug: string, section: Category['section'], extra: Partial<Category> = {}): Category {
  return {
    id, slug, section, parent_id: null, name: slug, status: 'active', posting_enabled: true,
    description: '', kind: 'normal', sort_order: id, min_post_level: 1, on_home: true,
    award_points: false, admin_only: false, preset_tags: [], topic_count: 0, ...extra,
  }
}
const rows = [
  row(1, 'discuss', 'discuss'), row(2, 'design', 'discuss'), row(3, 'learn', 'discuss'),
  row(4, 'casual-chat', 'discuss'), row(5, 'casual-help', 'discuss'), row(6, 'site', 'site', { admin_only: true }),
  row(7, 'resource-help', 'resources'), row(8, 'create-game', 'ideas'),
  row(9, 'discuss-uncategorized', 'discuss'), row(10, 'resource-movies', 'resources'), row(11, 'resource-software', 'resources'),
]

test('new posts default to the square root or the toolbox wish pool', () => {
  const sections = postingSections(rows, 1)
  deepStrictEqual(sections.map(section => section.name), ['广场', '工具箱'])
  deepStrictEqual(sections[0]!.boards.map(board => board.name), ['不选二级栏目', '设计', '教程', '闲聊', '互助', '站务'])
  strictEqual(sections[0]!.boards[0]!.description, discussRootHint)
  deepStrictEqual(sections[1]!.boards.map(board => board.name), ['许愿池', '开源软件', '影视'])
  deepStrictEqual(postingSelection(sections, '', rows), { sectionKey: 'discuss', boardKey: 'discuss' })
  deepStrictEqual(postingSelection(sections, '', rows, 'resources'), { sectionKey: 'resources', boardKey: 'resource-help' })
  deepStrictEqual(postingSelection(sections, 'resource-movies', rows), { sectionKey: 'resources', boardKey: 'resource-movies' })
})

test('formal boards, old draft destinations and permissions resolve without injecting tags', () => {
  const sections = postingSections(rows, 1)
  for (const [slug, boardKey] of [['design', 'design'], ['learn-codex', 'learn'], ['discuss-uncategorized', 'discuss'], ['site-feedback', '']]) {
    deepStrictEqual(postingSelection(sections, slug!, rows), { sectionKey: 'discuss', boardKey })
  }
  strictEqual(sections[0]!.boards.at(-1)!.unavailableReason, '需守护者')
  const closed = rows.map(board => board.slug === 'learn' ? { ...board, posting_enabled: false } : board)
  deepStrictEqual(postingSelection(postingSections(closed, 3), 'learn', closed), { sectionKey: 'discuss', boardKey: '' })
  strictEqual(postingSections(closed, 0, 3)[0]!.boards.find(board => board.slug === 'learn')?.unavailableReason, '')
  deepStrictEqual(postingSections(rows, 0, 8).find(section => section.key === 'ideas')!.boards.map(board => board.slug), ['create-game'])
})

test('posting entry points default to the square, or directly to the wish pool', () => {
  deepStrictEqual(postingLocation('discuss', rows), { section: 'discuss' })
  deepStrictEqual(postingLocation('home', rows), { section: 'discuss' })
  deepStrictEqual(postingLocation('intel', rows), { section: 'discuss' })
  deepStrictEqual(postingLocation('resources', rows), { section: 'resources', category: 'resource-help' })
  deepStrictEqual(postingLocation('resources', rows, undefined, 'movies'), { section: 'resources', category: 'resource-movies' })
  deepStrictEqual(postingLocation('resources', rows, undefined, 'nav'), { section: 'resources', category: 'resource-help' })
  deepStrictEqual(postingLocation('category', rows, 'resource-help'), { section: 'resources', category: 'resource-help' })
  deepStrictEqual(postingLocation('category', rows, 'resource-movies'), { section: 'resources', category: 'resource-movies' })
  deepStrictEqual(postingLocation('category', rows, 'site-feedback'), { section: 'discuss', category: 'site' })
})
