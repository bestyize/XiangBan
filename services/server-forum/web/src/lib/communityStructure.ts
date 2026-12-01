import channels from '../../../editorial/channels.json' with { type: 'json' }
import type { Category } from '../api/types'
import { requiredPostLevel } from './format.ts'

export const CATEGORY_ALIASES = channels.aliases as Record<string, string>
export function canonicalCategory(slug: string) {
  return CATEGORY_ALIASES[slug] || slug
}

export type CommunitySection = Category['section']
export const SECTION_LABELS: Record<CommunitySection, string> = {
  ideas: '发现', discuss: '广场', resources: '工具箱', site: '站务',
}
export const discussionTabs = [
  { key: 'all', label: '全部' },
  { key: 'design', label: '设计' },
  { key: 'learn', label: '教程' },
  { key: 'casual-chat', label: '闲聊' },
  { key: 'casual-help', label: '互助' },
  { key: 'site', label: '站务' },
] as const
export const intelTabs = [
  { key: 'news', label: '资讯' },
  { key: 'opensource', label: '开源' },
  { key: 'rankings', label: '模型榜' },
  { key: 'reset', label: '重置监控' },
] as const
export const resourceTabs = [
  { key: 'resource-help', label: '许愿池', board: 'resource-help' },
  { key: 'software', label: '开源软件', board: 'resource-software' },
  { key: 'nav', label: '导航', board: null },
  { key: 'movies', label: '影视', board: 'resource-movies' },
] as const

export const discussionScope = ['discuss', ...discussionTabs.slice(1).map(tab => tab.key)].join(',')

export function activeCategories(categories: Category[]) {
  return categories.filter(category => category.status === 'active' &&
    (category.parent_id === null || categories.some(parent => parent.id === category.parent_id && parent.status === 'active')))
}

export function sectionScope(categories: Category[], section: CommunitySection) {
  const active = activeCategories(categories)
  return active.filter(category => category.section === section && !active.some(child => child.parent_id === category.id))
    .map(category => category.slug).join(',') || '__no_active_category__'
}

export function discussionTab(rawTab: unknown, rawFilter?: unknown, rawBoard?: unknown) {
  for (const raw of [rawBoard, rawTab === 'casual' ? rawFilter : undefined, rawTab]) {
    if (typeof raw !== 'string') continue
    const slug = raw === '3d' ? 'design' : canonicalCategory(raw)
    const tab = discussionTabs.find(item => item.key === slug)
    if (tab) return tab.key
  }
  return 'all'
}

export function intelTab(rawTab: unknown) {
  return intelTabs.find(tab => tab.key === rawTab)?.key ?? 'news'
}

export function resourceTab(rawTab: unknown) {
  const slug = typeof rawTab === 'string' ? canonicalCategory(rawTab === 'help' ? 'resource-help' : rawTab) : ''
  return resourceTabs.find(tab => tab.key === slug || tab.board === slug)?.key ?? 'resource-help'
}

export function resourceTabForCategory(slug: string) {
  return resourceTabs.find(tab => tab.board === canonicalCategory(slug))
}

export function categoryLabel(category: Pick<Category, 'slug' | 'name'>) {
  const slug = canonicalCategory(category.slug)
  if (slug === 'discuss') return SECTION_LABELS.discuss
  return resourceTabForCategory(slug)?.label ?? discussionTabs.find(tab => tab.key === slug)?.label ?? category.name
}

export function categoryDestination(category: Category, categories: Category[]): string {
  if (!activeCategories(categories).some(item => item.id === category.id)) return `/c/${category.slug}`
  if (category.section === 'ideas') return '/'
  if (category.slug === 'resources') return '/resources'
  const resource = resourceTabForCategory(category.slug)
  if (resource) return `/resources?tab=${resource.key}`
  const tab = discussionTab(category.slug)
  if (tab !== 'all') return `/discuss?tab=${tab}`
  return category.slug === 'discuss' ? '/discuss' : `/c/${category.slug}`
}

export type NavigationSectionKey = 'ideas' | 'discuss' | 'intel' | 'resources'
export function navigationSection(category: Pick<Category, 'section'>): Exclude<NavigationSectionKey, 'intel'> {
  return category.section === 'site' ? 'discuss' : category.section
}

export function navigationSections(categories: Category[]) {
  const active = activeCategories(categories)
  const groups = [
    { key: 'ideas', name: SECTION_LABELS.ideas, href: '/', tabs: [] },
    { key: 'discuss', name: SECTION_LABELS.discuss, href: '/discuss', tabs: discussionTabs.slice(1) },
    { key: 'intel', name: '情报', href: '/intel', tabs: [] },
    { key: 'resources', name: SECTION_LABELS.resources, href: '/resources', tabs: resourceTabs },
  ] as const
  return groups.map(({ key, name, href, tabs }) => ({
    key, name, href,
    children: tabs.flatMap(tab => active.filter(category => category.slug === ('board' in tab ? tab.board : tab.key))),
    topic_count: active.filter(category => navigationSection(category) === key).reduce((total, category) => total + category.topic_count, 0),
  }))
}

export function categoryHref(category: Pick<Category, 'id' | 'slug'>, categories: Category[]) {
  const current = categories.find(item => item.slug === canonicalCategory(category.slug)) ?? categories.find(item => item.id === category.id)
  return current ? categoryDestination(current, categories) : `/c/${encodeURIComponent(canonicalCategory(category.slug))}`
}

export function postableCategories(categories: Category[], level = 3) {
  return activeCategories(categories).filter(category => category.posting_enabled && requiredPostLevel(category) <= level
    && !categories.some(child => child.parent_id === category.id)
    && (category.parent_id === null || categories.some(parent => parent.id === category.parent_id && parent.posting_enabled)))
}
