import { request } from './api'
import type { AnalyticsSite, Audience, Overview, SiteData } from './analytics-types'
const query = (days: number, audience: Audience) => `?${new URLSearchParams({ days: String(days), audience })}`
export const getAnalyticsOverview = (days: number, audience: Audience) => request<Overview>(`/analytics/overview${query(days, audience)}`)
export const getAnalyticsSite = (site: AnalyticsSite, days: number, audience: Audience) => request<SiteData>(`/analytics/site/${site}${query(days, audience)}`)
export const excludeAnalyticsIp = (ipPrefix: string, reason: string) => request<void>('/analytics/exclude-ip', 'POST', { ip_prefix: ipPrefix, reason })
export const removeExcludedAnalyticsIp = (ipPrefix: string) => request<void>(`/analytics/exclude-ip/${encodeURIComponent(ipPrefix)}`, 'DELETE')
