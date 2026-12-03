import { watch } from 'vue'
import type { Router } from 'vue-router'
import { useAccount } from '@/stores/account'
import type { WallpaperItem } from '@/types'

type Event = { name: string; dim: string; sub_dim?: string }
let enabled = false
let visibleSince: number | null = null
let visitorId = ''
let loggedIn = false
let userKey: string | null = null

function isAdmin(path: string) { return path.toLowerCase().startsWith('/admin') }
function permitted() { return enabled && !isAdmin(window.location.pathname) }

function visitor(): string {
  const valid = (value: string | null) => value && /^[a-zA-Z0-9_-]{16,64}$/.test(value) ? value : ''
  let cookie = ''
  let stored = ''
  try { cookie = valid(document.cookie.split('; ').find(v => v.startsWith('xb_vid='))?.slice(7) ?? null) } catch { /* ignored */ }
  try { stored = valid(localStorage.getItem('xb_vid')) } catch { /* ignored */ }
  let id = cookie || stored
  if (!id) {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    id = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  }
  try { localStorage.setItem('xb_vid', id) } catch { /* ignored */ }
  try {
    const domain = /(^|\.)xiangban\.xyz$/i.test(location.hostname) ? '; Domain=.xiangban.xyz' : ''
    document.cookie = `xb_vid=${id}; Max-Age=31536000; Path=/; SameSite=Lax${domain}${location.protocol === 'https:' ? '; Secure' : ''}`
  } catch { /* ignored */ }
  return id
}

function source(): string {
  const utm = new URLSearchParams(location.search).get('utm_source')?.toLowerCase() || ''
  let host = ''
  try { host = new URL(document.referrer).hostname.toLowerCase() } catch { /* direct */ }
  const value = `${utm} ${host}`
  if (/wechat|weixin|xiaohongshu|weibo|douyin|(^|[.\s])qq([.\s]|$)/.test(value)) return 'social'
  if (/baidu|google|bing|sogou|so\.com|quark|sm\.cn/.test(value)) return 'search'
  if (/(^|\.)(xiangban|xiaban)\.xyz$/.test(host)) return 'community'
  return utm || host ? 'external' : 'direct'
}

function flush(events: Event[] = []) {
  if (!permitted()) return
  const now = performance.now()
  const activeMs = visibleSince === null ? 0 : Math.min(1_800_000, Math.round(now - visibleSince))
  if (visibleSince !== null) visibleSince = now
  if (!events.length && !activeMs) return
  try {
    const body = JSON.stringify({ site: 'wallpaper', visitor_id: visitorId, logged_in: loggedIn, user_key: userKey,
      device_type: /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? 'mobile' : 'desktop',
      source: source(), active_ms: activeMs, events })
    const url = '/api/v1/metrics/collect'
    try {
      if (navigator.sendBeacon?.(url, new Blob([body], { type: 'application/json' }))) return
    } catch { /* try fetch */ }
    void fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {})
  } catch { /* analytics must never affect the site */ }
}

export function track(name: string, dim: string, subDim?: string) {
  flush([{ name, dim, ...(subDim ? { sub_dim: subDim } : {}) }])
}

export function wallpaperDimensions(item: WallpaperItem): [string, string] {
  return [item.media_type === 'video' ? 'video' : 'image', /^[a-z0-9_-]{1,24}$/.test(item.category ?? '') ? item.category! : '-']
}

export function initAnalytics(router: Router) {
  const account = useAccount()
  watch(() => [account.loggedIn, account.user?.uid] as const, async ([login, uid], _, onCleanup) => {
    let stale = false
    onCleanup(() => { stale = true })
    loggedIn = login
    userKey = null
    if (!login || !uid || !crypto.subtle) return
    try {
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(uid))
      if (!stale) userKey = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
    } catch { /* unavailable */ }
  }, { immediate: true })

  router.beforeEach((to, from) => {
    if (!isAdmin(from.path) && isAdmin(to.path)) flush()
  })
  router.afterEach((to, from, failure) => {
    if (failure) return
    enabled = !isAdmin(to.path) && !to.meta.admin
    if (!enabled) { visibleSince = null; return }
    try { if (!visitorId) visitorId = visitor() } catch { enabled = false; return }
    if (visibleSince === null && document.visibilityState === 'visible') visibleSince = performance.now()
    if (to.path === from.path && from.matched.length) return
    const dim = to.meta.tab
    if (typeof dim === 'string' && ['home', 'videos', 'search', 'categories', 'me', 'guide'].includes(dim)) track('page_view', dim)
  })
  document.addEventListener('visibilitychange', () => {
    if (!permitted()) return
    if (document.visibilityState === 'visible') visibleSince = performance.now()
    else { flush(); visibleSince = null }
  })
  window.addEventListener('pagehide', () => { flush(); visibleSince = null })
  window.addEventListener('pageshow', () => { if (permitted() && document.visibilityState === 'visible') visibleSince = performance.now() })
  setInterval(() => flush(), 60_000)
}
