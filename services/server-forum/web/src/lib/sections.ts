import type { Category } from '../api/types'
import { canonicalCategory, discussionTab, discussionTabs, intelTab, intelTabs, resourceTab, resourceTabs } from './communityStructure.ts'
export const communitySections = [
  { key: 'home', label: '发现', path: '/' },
  { key: 'discuss', label: '广场', path: '/discuss' },
  { key: 'intel', label: '情报', path: '/intel' },
  { key: 'resources', label: '工具箱', path: '/resources' },
] as const
export type Section = (typeof communitySections)[number]['key']
export const sectionSubtitles: Record<Section, string> = {
  home: 'Spotlight、微观展厅与可运行桌面作品',
  discuss: '交流想法、设计分享、教程经验与日常互助',
  intel: '前沿 AI 日报、开源精选、大模型天梯与额度重置雷达',
  resources: '许愿池悬赏、开源软件库、AI 导航与精选影视',
}
export function sectionTabs(section: Section) {
  if (section === 'discuss') return discussionTabs
  if (section === 'intel') return intelTabs
  if (section === 'resources') return resourceTabs
  return []
}
export function activeSectionTab(section: Section, query: Record<string, unknown>) {
  if (section === 'discuss') return discussionTab(query.tab, query.filter, query.board)
  if (section === 'intel') return intelTab(query.tab)
  if (section === 'resources') return resourceTab(query.tab)
  return ''
}
export function sectionTabLocation(section: Section, key: string) {
  return { name: section, query: { tab: key === 'all' ? undefined : key } }
}
export type CommunityLink = { key: Section; label: string; to: string }
export type Area = 'community' | 'ai' | 'create' | 'me'
type Route = { name?: unknown; params: Record<string, unknown> }
export function isCommunityRoot(route: Route): boolean {
  return communitySections.some(item => item.key === route.name)
}
export function sectionOf(route: Route, categories: Pick<Category,'slug'|'section'>[] = []): Section {
  if (['intel', 'frontier', 'frontier-detail', 'daily', 'daily-detail', 'model-rankings', 'weekly-issue', 'project', 'open-source-project', 'open-source-collection', 'repo-detail'].includes(String(route.name))) return 'intel'
  if (route.name === 'home' || route.name === 'ideas' || route.name === 'idea-work') return 'home'
  if (['resources', 'tool-detail'].includes(String(route.name))) return 'resources'
  if (route.name === 'category') {
    const slug = String(route.params.slug ?? '')
    const category = categories.find(c=>c.slug===canonicalCategory(slug))
    return category?.section === 'ideas' ? 'home' : category?.section === 'resources' ? 'resources' : 'discuss'
  }
  return 'discuss'
}
export function areaOf(route: Route): Area {
  const name = String(route.name)
  if (name === 'ai') return 'ai'
  if (['create', 'app-works', 'pack', 'schemes', 'scheme', 'scheme-publish', 'publish'].includes(name)) return 'create'
  if (['me', 'works', 'content-bookmarks', 'scheme-backups', 'subscriptions', 'settings', 'notifications', 'points', 'user', 'contact'].includes(name)) return 'me'
  return 'community'
}
export function safeReturnPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !/[\\\r\n]/.test(path)
}
