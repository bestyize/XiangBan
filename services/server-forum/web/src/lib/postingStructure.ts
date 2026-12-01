import type { Category } from '../api/types'
import {
  activeCategories, canonicalCategory, categoryLabel, discussionTab, discussionTabs,
  navigationSection, postableCategories, resourceTab, resourceTabForCategory, resourceTabs, SECTION_LABELS,
} from './communityStructure.ts'
import { requiredPostLevel, TRUST_LABEL } from './format.ts'

export type PostingSectionKey = 'ideas' | 'discuss' | 'resources'
export interface PostingCategory extends Category {
  key: string
  unavailableReason: string
}
export interface PostingSection {
  key: PostingSectionKey
  name: string
  boards: PostingCategory[]
}

export const discussRootHint = '未选二级栏目，发布后将直接放在「广场 · 全部」里'

export function postingSections(categories: Category[], level: number, editingCategoryId?: number): PostingSection[] {
  const active = activeCategories(categories)
  const eligibleIds = new Set(postableCategories(categories, level).map(category => category.id))
  const edited = categories.find(category => category.id === editingCategoryId)
  if (edited) eligibleIds.add(edited.id)

  function option(board: Category): PostingCategory {
    const isDiscussRoot = board.slug === 'discuss'
    const parent = categories.find(category => category.id === board.parent_id)
    const unavailableReason = eligibleIds.has(board.id) ? '' : board.posting_enabled && parent?.posting_enabled !== false
      ? `需${TRUST_LABEL[requiredPostLevel(board)]}`
      : '已关闭发帖'
    return {
      ...board,
      key: board.slug,
      name: isDiscussRoot ? '不选二级栏目' : categoryLabel(board),
      description: isDiscussRoot ? discussRootHint : board.description,
      unavailableReason,
    }
  }

  const sections: { key: PostingSectionKey; slugs: string[] }[] = [
    { key: 'discuss', slugs: ['discuss', ...discussionTabs.slice(1).map(tab => tab.key)] },
    { key: 'resources', slugs: resourceTabs.flatMap(tab => tab.board ? [tab.board] : []) },
  ]
  if (edited?.section === 'ideas') sections.push({ key: 'ideas', slugs: [] })

  return sections.flatMap(({ key, slugs }) => {
    const boards = slugs.flatMap(slug => active.filter(board => board.slug === slug).map(option))
    if (edited && navigationSection(edited) === key && !boards.some(board => board.id === edited.id)) boards.push(option(edited))
    return boards.length ? [{ key, name: SECTION_LABELS[key], boards }] : []
  })
}

export function postingSelection(destinations: PostingSection[], slug: string, categories: Category[], fallback: PostingSectionKey = 'discuss') {
  const canonical = canonicalCategory(slug)
  const category = categories.find(board => board.slug === canonical)
  const requestedSection = category?.section === 'resources' || fallback === 'resources' ? 'resources' : 'discuss'
  const section = destinations.find(destination => destination.key === requestedSection)
  const defaultSlug = section?.key === 'resources' ? 'resource-help' : 'discuss'
  const board = section?.boards.find(option => option.key === canonical) ?? section?.boards.find(option => option.key === defaultSlug)
  return { sectionKey: section?.key ?? requestedSection, boardKey: board && !board.unavailableReason ? board.key : '' }
}

export function postingLocation(page: unknown, categories: Category[], categorySlug?: unknown, currentTab?: unknown) {
  if (page === 'resources') {
    const tab = resourceTabs.find(item => item.key === resourceTab(currentTab))
    return { section: 'resources' as const, category: tab?.board ?? 'resource-help' }
  }
  if (page === 'category' && typeof categorySlug === 'string') {
    const slug = canonicalCategory(categorySlug)
    if (resourceTabForCategory(slug)) return { section: 'resources' as const, category: slug }
    const board = activeCategories(categories).find(category => category.slug === slug)
    if (board && discussionTab(board.slug) !== 'all') return { section: 'discuss' as const, category: board.slug }
  }
  return { section: 'discuss' as const }
}
