export type Audience = 'all' | 'login' | 'anon'
export type AnalyticsSite = 'download' | 'people' | 'game' | 'wallpaper' | 'toolbox' | 'vote'
export interface Summary {
  uv: number; login_uv: number; anon_uv: number; pv: number; unique_ips: number; avg_active_sec: number
  prev_uv?: number; prev_unique_ips?: number; downloads_total?: number; prev_downloads_total?: number
  downloads_by_target?: Record<string, number>; bot_filtered?: number; ip_filtered?: number
  retention_pct?: number; primary_metric_value?: number; primary_metric_label?: string; site?: AnalyticsSite
  dl_clicks?: number; wechat_blocks?: number; quiz_starts?: number; quiz_completes?: number; shares?: number; pair_completes?: number
  game_starts?: number; avg_session_sec?: number; wp_downloads?: number; wp_favorites?: number; desktop_cta_clicks?: number; video_ratio_pct?: number
  tool_launches?: number; folder_creates?: number; spotlight_opens?: number
  votes_cast?: number; polls_created?: number; comments_posted?: number
}
export interface Daily { day: string; uv: number; unique_ips: number; downloads_total?: number; primary_metric_value?: number; win: number; mac_arm: number; mac_x64: number; android: number }
export interface Ranking { dim?: string; type?: string; target?: string; version?: string; hits?: number; dl_clicks?: number; starts?: number; completes?: number; shares?: number; uv?: number; avg_duration_sec?: number; launches?: number; count?: number }
export interface Funnel { step: string; label: string; count: number; pct: number }
export interface Overview { summary: Summary; daily: Daily[]; sites: Summary[]; sources: {source: string; uv: number; share_pct: number}[]; devices: {mobile_pct: number; desktop_pct: number}; top_ips: {ip_prefix: string; site: string; top_target: string; hits: number; filtered_hits: number; excluded: boolean}[]; excluded_ips: {ip_prefix: string; reason: string; created_at: string}[]; as_of: string }
export interface SiteData { summary: Summary; daily: Daily[]; funnel: Funnel[]; rankings: Ranking[]; entry_breakdown: {entry: string; count: number}[] }
