type Event = { name: string; dim: string; sub_dim?: string; duration_ms?: number };
const site = 'download';
const endpoint = (import.meta as ImportMeta & { env?: Record<string, string> }).env?.VITE_ANALYTICS_ENDPOINT || 'https://manager.xiangban.xyz/api/v1/metrics/collect';
let loggedIn = false, userKey: string | null = null, authVersion = 0;
let queue: Event[] = [];
let started = typeof document !== 'undefined' && document.visibilityState === 'visible' ? Date.now() : 0;
function visitorId(): string {
  let id = '';
  try { id = document.cookie.match(/(?:^|;\s*)xb_vid=([A-Za-z0-9]{32})(?:;|$)/)?.[1] || ''; } catch { /* unavailable */ }
  try { if (!id) id = localStorage.getItem('xb_vid') || ''; } catch { /* unavailable */ }
  if (!/^[A-Za-z0-9]{32}$/.test(id)) {
    const bytes = new Uint8Array(16);
    try { crypto.getRandomValues(bytes); } catch { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256); }
    id = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }
  try { localStorage.setItem('xb_vid', id); } catch { /* unavailable */ }
  try { const host = location.hostname; const domain = /(^|\.)xiaban\.xyz$/.test(host) ? '; Domain=.xiaban.xyz' : /(^|\.)xiangban\.xyz$/.test(host) ? '; Domain=.xiangban.xyz' : ''; document.cookie = `xb_vid=${id}; Path=/; Max-Age=31536000; SameSite=Lax; Secure${domain}`; } catch { /* unavailable */ }
  return id;
}
function source(): string {
  try {
    const utm = new URLSearchParams(location.search).get('utm_source')?.toLowerCase() || '';
    const ref = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : '';
    const value = utm || ref;
    if (!value) return 'direct';
    if (/wechat|weixin|weibo|qq|xiaohongshu|douyin|tiktok/.test(value)) return 'social';
    if (/(^|\.)(xiaban|xiangban)\.xyz$/.test(value)) return 'community';
    if (/baidu|google|bing|sogou|so\.com|360|quark|sm\.cn/.test(value)) return 'search';
    return 'external';
  } catch { return 'direct'; }
}
const vid = typeof document === 'undefined' ? '' : visitorId();
const origin = typeof document === 'undefined' ? 'direct' : source();
export function flushAnalytics() {
  try {
    const now = Date.now(); const active = started ? Math.max(0, now - started) : 0;
    if (started) started = now;
    if (!queue.length && !active) return;
    const events = queue.splice(0, 30);
    void fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, mode: 'cors', body: JSON.stringify({ site, visitor_id: vid, logged_in: loggedIn, user_key: userKey, device_type: /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? 'mobile' : 'desktop', source: origin, active_ms: active, events }) }).catch(() => {});
    if (queue.length) flushAnalytics();
  } catch { /* analytics must never affect the application */ }
}
export function track(name: string, dim = '-', sub_dim?: string, duration_ms?: number) {
  const allowed = name === 'page_view' ? ['home', 'desktop', 'app', 'service', 'download'].includes(dim) : name === 'product_card_click' ? /^[a-z0-9-]{1,32}$/.test(dim) : name === 'dl_wechat_block' ? ['android-arm64', 'ios'].includes(dim) : name === 'dl_click' ? ['windows-x86_64', 'darwin-aarch64', 'darwin-x86_64', 'android-arm64'].includes(dim) && /^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}(-[A-Za-z0-9.]{1,16})?$/.test(sub_dim || '') : ['dl_retry', 'dl_guide_open'].includes(name) && ['windows-x86_64', 'darwin-aarch64', 'darwin-x86_64', 'android-arm64', 'ios'].includes(dim);
  if (!allowed || (name !== 'dl_click' && sub_dim !== undefined)) return;
  try { queue.push({ name, dim, ...(sub_dim ? { sub_dim } : {}), ...(duration_ms !== undefined ? { duration_ms: Math.max(0, Math.round(duration_ms)) } : {}) }); if (queue.length >= 30) flushAnalytics(); } catch { /* ignore */ }
}
export function setAnalyticsUser(uid?: string | null) {
  try {
    flushAnalytics(); const version = ++authVersion; loggedIn = !!uid; userKey = null;
    if (uid && globalThis.crypto?.subtle) void crypto.subtle.digest('SHA-256', new TextEncoder().encode(uid)).then(hash => { if (version === authVersion) userKey = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join(''); }).catch(() => {});
  } catch { /* ignore */ }
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') started = Date.now(); else { flushAnalytics(); started = 0; } });
  window.addEventListener('pagehide', () => { flushAnalytics(); started = 0; });
  window.addEventListener('pageshow', () => { if (document.visibilityState === 'visible' && !started) started = Date.now(); });
  window.setInterval(flushAnalytics, 15000);
}
