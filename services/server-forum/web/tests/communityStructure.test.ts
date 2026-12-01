import { test } from 'node:test'
import { strictEqual, deepStrictEqual } from 'node:assert'
import {
  activeCategories, canonicalCategory, categoryHref, categoryLabel, discussionScope, discussionTab, discussionTabs,
  intelTab, intelTabs, navigationSections, postableCategories, resourceTab, resourceTabs, sectionScope,
} from '../src/lib/communityStructure.ts'
import channels from '../../editorial/channels.json' with { type: 'json' }
import type { Category } from '../src/api/types.ts'

function category(id: number, slug: string, section: Category['section'], extra: Partial<Category> = {}): Category {
  return {
    id, slug, name: slug, section, parent_id: null, status: 'active', posting_enabled: true, description: '',
    kind: 'normal', sort_order: id, min_post_level: 1, on_home: true, award_points: false,
    admin_only: false, preset_tags: [], topic_count: 0, ...extra,
  }
}

const discuss = category(1, 'discuss', 'discuss')
const design = category(2, 'design', 'discuss')
const learn = category(3, 'learn', 'discuss')
const site = category(4, 'site', 'site')
const help = category(5, 'resource-help', 'resources')
const idea = category(6, 'create-game', 'ideas')
const movies = category(7, 'resource-movies', 'resources')
const software = category(8, 'resource-software', 'resources')
const rows = [learn, movies, help, discuss, idea, software, site, design]

test('publishes the fixed tabs in navigation order, with the square root in the feed only', () => {
  deepStrictEqual(discussionTabs.map(item => [item.key, item.label]), [
    ['all', '全部'], ['design', '设计'], ['learn', '教程'], ['casual-chat', '闲聊'], ['casual-help', '互助'], ['site', '站务'],
  ])
  deepStrictEqual(intelTabs.map(item => [item.key, item.label]), [['news', '资讯'], ['opensource', '开源'], ['rankings', '模型榜'], ['reset', '重置监控']])
  deepStrictEqual(resourceTabs.map(item => [item.key, item.label]), [
    ['resource-help', '许愿池'], ['software', '开源软件'], ['nav', '导航'], ['movies', '影视'],
  ])
  strictEqual(discussionScope, 'discuss,design,learn,casual-chat,casual-help,site')
  strictEqual(resourceTab(undefined), 'resource-help')
  strictEqual(intelTab(undefined), 'news')
  strictEqual(resourceTab('nav'), 'nav')
  strictEqual(resourceTab('movies'), 'movies')
  strictEqual(resourceTab('resource-movies'), 'movies')
  strictEqual(intelTab('rankings'), 'rankings')
  strictEqual(intelTab('reset'), 'reset')
  deepStrictEqual(navigationSections(rows).map(group => [group.name, group.href, group.children.map(item => item.slug)]), [
    ['发现', '/', []], ['广场', '/discuss', ['design', 'learn', 'site']], ['情报', '/intel', []],
    ['工具箱', '/resources', ['resource-help', 'resource-software', 'resource-movies']],
  ])
})

test('uses the server taxonomy for historical URL aliases, with no retired tabs', () => {
  strictEqual(discussionTab('learn-codex'), 'learn')
  strictEqual(discussionTab('all', '', 'site-feedback'), 'site')
  strictEqual(discussionTab('design'), 'design')
  strictEqual(discussionTab('casual', 'casual-travel'), 'all')
  strictEqual(discussionTab('discuss-uncategorized'), 'all')
  strictEqual(canonicalCategory('discuss-uncategorized'), 'discuss')
  strictEqual(canonicalCategory('ideas-uncategorized'), 'create')
  strictEqual(canonicalCategory('resource-movies'), 'resource-movies')
  strictEqual(canonicalCategory('share-movies'), 'resource-movies')
  strictEqual(resourceTab('help'), 'resource-help')
  strictEqual(categoryLabel(help), '许愿池')
  strictEqual(categoryHref({ id: 9, slug: 'discuss-uncategorized' }, rows), '/discuss')
  strictEqual(categoryHref({ id: 9, slug: 'learn-codex' }, rows), '/discuss?tab=learn')
  strictEqual(categoryHref(site, rows), '/discuss?tab=site')
  strictEqual(categoryHref(help, rows), '/resources?tab=resource-help')
  strictEqual(categoryHref(movies, rows), '/resources?tab=movies')
  strictEqual(categoryHref({ id: 9, slug: 'share-movies' }, rows), '/resources?tab=movies')
  strictEqual(categoryHref(software, rows), '/resources?tab=software')
  strictEqual(categoryHref(idea, rows), '/')
  strictEqual(sectionScope(rows, 'ideas'), 'create-game')
})

test('exact visible topic boards also exist in server taxonomy', () => {
  const bySlug = new Map(channels.channels.map(board => [board.id, board]))
  for (const slug of discussionScope.split(',')) strictEqual(bySlug.get(slug)?.section, slug === 'site' ? 'site' : 'discuss')
  strictEqual(bySlug.get('resource-help')?.label, '许愿池')
  strictEqual(bySlug.get('resource-movies')?.label, '影视')
  strictEqual(bySlug.get('resource-software')?.label, '开源软件')
  strictEqual(bySlug.get('design')?.label, '设计')
})

test('administrative move choices honor stopped boards and retired parent state', () => {
  const parent = category(9, 'parent', 'ideas', { posting_enabled: false })
  const child = category(10, 'child', 'ideas', { parent_id: 9 })
  const withParent = [...rows, parent, child]
  strictEqual(postableCategories(withParent).some(item => item.id === child.id), false)
  const stopped = withParent.map(item => item.id === parent.id ? { ...item, status: 'archived' as const } : item)
  strictEqual(activeCategories(stopped).some(item => item.id === child.id), false)
  strictEqual(postableCategories(stopped).some(item => item.id === help.id), true)
})
