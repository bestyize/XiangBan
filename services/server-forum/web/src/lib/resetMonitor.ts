import { accentInk, buttonInk, paletteFor, type AccentId } from './accentPalette.ts'

export const resetPlatforms = [
  { id: 'chatgpt', name: 'ChatGPT / Codex', short: 'ChatGPT', color: '#10A37F', logo: 'openai.svg' },
  { id: 'antigravity', name: '反重力 Antigravity', short: '反重力', color: '#4285F4', logo: 'legacy-gemini.svg' },
  { id: 'claude', name: 'Claude / Code', short: 'Claude', color: '#D97757', logo: 'legacy-claude.svg' },
] as const

export type ResetPlatformId = typeof resetPlatforms[number]['id']
export type ResetEventType = 'global' | 'banked' | 'policy'
export type ResetStatus = 'recent' | 'stable' | 'compensation' | 'unknown'

export interface ResetPlatform {
  id: ResetPlatformId
  source: string
  status: ResetStatus
  last_global_reset_at: string | null
  summary: string
  count_30d: number
  average_interval_days: number | null
  pending_cards: number | null
}

export interface ResetEvent {
  id: string
  platform: ResetPlatformId
  type: ResetEventType
  at: string
  title: string
  summary: string
  scope: string
  interval_days: number | null
  day_index: number | null
  source_name?: string
  source_url?: string
  date_only?: boolean
}

export interface ResetSnapshot {
  as_of: string
  sample: boolean
  platforms: ResetPlatform[]
  events: ResetEvent[]
}

const shanghai = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function resetDate(at: string) {
  return shanghai.format(Date.parse(at))
}

export function resetEventDate(event: ResetEvent, compact = false, withTime = true) {
  const date = resetDate(event.at)
  return date.slice(compact ? 5 : 0, withTime && !event.date_only ? undefined : 10)
}

export function resetElapsed(at: string | null, asOf: string, compact = false) {
  if (!at) return '暂无记录'
  const hours = Math.max(0, Math.floor((Date.parse(asOf) - Date.parse(at)) / 3_600_000))
  const days = Math.floor(hours / 24)
  if (!hours) return '不到 1 小时前'
  if (!days) return `${hours} 小时前`
  return compact ? `${days} 天前` : `${days} 天 ${String(hours % 24).padStart(2, '0')} 小时前`
}

export function resetFilterFill(accent: AccentId, dark: boolean) {
  const palette = paletteFor(accent, dark)
  const brand = accentInk(palette, dark)
  if (buttonInk(brand) === '#ffffff') return brand
  const channels = [1, 3, 5].map(offset => parseInt(palette.btn.slice(offset, offset + 2), 16))
  for (let step = 100; step > 0; step -= 5) {
    const fill = '#' + channels.map(channel => Math.round(channel * step / 100).toString(16).padStart(2, '0')).join('')
    if (buttonInk(fill) === '#ffffff') return fill
  }
  return '#000000'
}

export function groupResetEvents(events: ResetEvent[]) {
  const tracks = new Map<ResetPlatformId, Map<number, ResetEvent[]>>()
  for (const event of events) {
    const day = event.day_index
    if (day == null || day < 0 || day >= 30) continue
    const track = tracks.get(event.platform) ?? new Map<number, ResetEvent[]>()
    const cell = track.get(day) ?? []
    cell.push(event)
    track.set(day, cell)
    tracks.set(event.platform, track)
  }
  return tracks
}
