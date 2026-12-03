// 社区内容层接口：内容包、方案、项目、周刊、分享信息。
import { request } from './forum'
import { appRuntimeBase } from '@/lib/appRuntime'
import type { Page, TopicItem } from './types'
import type { CommunityScheme } from './schemes'
import type { FeaturedIdea } from '@/lib/ideaCatalog'

export const runtimeBase = appRuntimeBase(import.meta.env?.VITE_APP_RUNTIME_BASE, import.meta.env?.DEV === true)
export const gameSandboxUrl = import.meta.env?.VITE_GAME_SANDBOX_URL as string | undefined
const runtimeHeaders = { 'X-Xiaoban-Runtime': '1,2' }

export interface PackAuthor {
  uid: string
  nickname: string | null
}

export interface PackItem {
  id: number
  kind: string
  slug: string
  title: string
  summary: string
  tags: string[]
  author: PackAuthor | null
  /** 0 官方，1 已审核，2 用户未审 */
  trust_level: number
  featured?: boolean
  status: string
  network_disabled?: boolean
  version: number
  cover_url: string | null
  apply_count: number
  view_count?: number
  reply_count?: number
  topic_id: number | null
  one_click: boolean
  desktop_resource?: boolean
  pure_data: boolean
  created_at: string
  updated_at: string
}

export type DiscoveryEntry =
  | { type: 'topic'; topic: TopicItem }
  | { type: 'pack'; pack: PackItem }
  | { type: 'scheme'; scheme: Pick<CommunityScheme, 'id' | 'title' | 'summary' | 'created_at' | 'author'> }
  | { type: 'featured'; item: FeaturedIdea }

interface DiscoveryPage {
  entries: DiscoveryEntry[]
  has_more: boolean
}

export interface PackVersion {
  version: number
  label: string
  sha256: string
  size: number
  manifest: Record<string, unknown>
  changelog: string
  created_at: string
}

export interface PackDetail extends PackItem {
  versions: PackVersion[]
}

export interface PackListParams {
  kind?: string
  q?: string
  tag?: string
  author?: string
  following?: boolean
  featured?: boolean
  sort?: 'new' | 'hot'
  page?: number
  page_size?: number
}

export interface DownloadInfo {
  pack_id: number
  kind: string
  version: number
  label: string
  sha256: string
  size: number
  url: string
  expires_at: number
  mirrors: { name: string; url: string }[]
  trust_level: number
  one_click: boolean
}

export type SchemeItem = import('./schemes').CommunityScheme

export interface ProjectLink {
  title: string
  url: string
}

export interface ProjectItem {
  slug: string
  name: string
  summary: string
  links: ProjectLink[]
  updated_at: string
}

export interface ProjectDetail extends ProjectItem {
  body_html: string
}

export interface WeeklyIssueItem {
  week: string
  title: string
  summary: string
  published_at: string | null
}

export type WeeklyEntry =
  | (PackItem & { type: 'pack'; note: string })
  | { type: 'topic'; id: number; title: string; summary: string; note: string }
  | { type: 'text'; title: string | null; note: string; source_url?: string | null }

export interface WeeklyDetail extends WeeklyIssueItem {
  items: WeeklyEntry[]
}

function qs(params: Record<string, string | number | undefined>) {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === '') continue
    sp.set(k, String(v))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

export interface UploadTicket {
  ticket: string
  upload_url: string
  file_key: string
  expires_at: number
}

export interface MyPack extends PackItem {
  in_review: boolean
}

export interface PublishInput {
  kind: string
  title: string
  summary: string
  tags: string[]
  file_key: string
  cover_key?: string
  rights_ack: boolean
}

export const contentApi = {
  discoveryFeed: (page: number, tag: string, following: boolean) =>
    request<DiscoveryPage>('GET', `/discover/feed${qs({ page, tag, following: following ? 'true' : undefined })}`, undefined, true, runtimeHeaders),
  uploadTicket: (kind: string, size: number, sha256: string, signal?: AbortSignal) =>
    request<UploadTicket>('POST', '/packs/upload-ticket', { kind, size, sha256 }, true, undefined, signal),
  publish: (input: PublishInput, signal?: AbortSignal) => request<{ id: number; slug: string }>('POST', '/packs', input, true, undefined, signal),
  addVersion: (id: number, file_key: string, changelog: string, signal?: AbortSignal) =>
    request<{ id: number; version: number }>('POST', `/packs/${id}/versions`, { file_key, changelog }, true, undefined, signal),
  removeOwn: (id: number) => request<{ id: number }>('POST', `/packs/${id}/remove`),
  myPacks: () => request<{ items: MyPack[] }>('GET', '/me/packs'),
  packs: ({ following, featured, ...params }: PackListParams) =>
    request<Page<PackItem>>('GET', `/packs${qs({ ...params, following: following ? 'true' : undefined, featured: featured ? 'true' : undefined })}`, undefined, following === true, runtimeHeaders),
  pack: (id: number, recordView = false, signal?: AbortSignal) => request<PackDetail>('GET', `/packs/${id}${recordView ? '?view=true' : ''}`, undefined, true, runtimeHeaders, signal),
  sharePack: (id: number) => request<unknown>('GET', `/share/pack/${id}`, undefined, false),
  download: (id: number, version?: number, signal?: AbortSignal) => request<DownloadInfo>('GET', `/packs/${id}/download${qs({ version })}`, undefined, false, undefined, signal),
  schemes: (page = 1, following = false) => request<Page<SchemeItem>>('GET', `/schemes${qs({ page, following:following ? "true" : undefined })}`, undefined, following),
  projects: () => request<{ items: ProjectItem[] }>('GET', '/projects', undefined, false),
  project: (slug: string) => request<ProjectDetail>('GET', `/projects/${encodeURIComponent(slug)}`, undefined, false),
  weeklyList: (page = 1) => request<Page<WeeklyIssueItem>>('GET', `/weekly${qs({ page })}`, undefined, false),
  weekly: (week: string) => request<WeeklyDetail>('GET', `/weekly/${encodeURIComponent(week)}`, undefined, false),
}
