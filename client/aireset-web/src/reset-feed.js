/* The forum API is the publication boundary. This module never contacts a tracker directly. */
const ResetFeed = (() => {
  const products = {
    chatgpt: ['Codex', ['openai.com', 'help.openai.com', 'status.openai.com'], ['openai', 'chatgpt', 'thsottiaux']],
    antigravity: ['Antigravity', ['antigravity.google', 'blog.google', 'status.cloud.google.com'], ['antigravity', '_mohansolo']],
    claude: ['Claude', ['anthropic.com', 'www.anthropic.com', 'support.claude.com', 'status.claude.com', 'claude.com'], ['claudeai', 'claudedevs', 'anthropicai', 'bcherny']],
  };
  const types = {
    global: {zh:'额外重置', en:'Automatic reset'},
    banked: {zh:'手动重置卡', en:'Manual reset credit'},
    policy: {zh:'政策 / 预告', en:'Policy / preview'},
  };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const plus8 = 8 * 3600_000;
  const day = 24 * 3600_000;
  const toBjt = at => new Date(Date.parse(at) + plus8).toISOString().slice(0, 16).replace('T',' ');
  function record(raw, now) {
    if (!raw || !Object.hasOwn(products, raw.platform) || !Object.hasOwn(types, raw.type) || raw.sample === true) return null;
    if (typeof raw.at !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(raw.at) || !Number.isFinite(Date.parse(raw.at)) || Date.parse(raw.at) > now) return null;
    if (typeof raw.title !== 'string' || !raw.title.trim() || raw.title.length > 500 || typeof raw.source_url !== 'string') return null;
    let url;
    try { url = new URL(raw.source_url); } catch { return null; }
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.href.length > 600) return null;
    const [name, hosts, accounts] = products[raw.platform];
    let key;
    if (url.hostname === 'x.com' || url.hostname === 'twitter.com') {
      const match = /^\/([A-Za-z0-9_]+)\/status\/(\d{16,20})\/?$/.exec(url.pathname);
      if (!match || !accounts.includes(match[1].toLowerCase())) return null;
      url = new URL('https://x.com/' + match[1] + '/status/' + match[2]);
      key = 'post:' + match[2];
    } else if (hosts.includes(url.hostname)) {
      url.hash = '';
      key = url.href + ':' + raw.at;
    } else return null;
    // Separate help pages and posts may describe the same grant.
    if (raw.platform === 'claude' && raw.type === 'banked' &&
        (['post:2119868704544711108','post:2119873095129550880'].includes(key) || url.pathname.includes('17506494-'))) key = 'fable-launch';
    if (raw.platform === 'chatgpt' && raw.type === 'banked' &&
        (key === 'post:2125299248782778588' || raw.id === 'codex-business-20261124')) key = 'codex-business-nov24';
    // Generic English labels are honest for older community records lacking a translation.
    const type = raw.platform === 'antigravity' && raw.type === 'global' && /Gemini/i.test(raw.title) ?
      {zh:'Gemini 额度重置',en:'Gemini quota reset'} : types[raw.type];
    const safe = x => typeof x === 'string' ? x.slice(0, 500) : '';
    return {
      id: raw.platform + ':' + raw.type + ':' + key, track:raw.platform, at:raw.at,
      date:raw.date_only ? toBjt(raw.at).slice(0,10) : toBjt(raw.at), kind:raw.type, type:raw.type, typeLabel:type,
      title:{zh:safe(raw.title), en:safe(raw.title_en) || name + ' · ' + type.en},
      scope:{zh:safe(raw.scope) || '以原始公告为准', en:safe(raw.scope_en) || 'See original announcement'},
      source:safe(raw.source_name) || url.hostname, sourceUrl:url.href,
      interval:{zh:'—',en:'—'},
    };
  }
  function merge(primary, fallback = [], now = Date.now()) {
    const result = new Map();
    for (const row of [...primary, ...fallback]) {
      const item = record(row, now);
      if (item && !result.has(item.id)) result.set(item.id,item);
    }
    const rows = [...result.values()].sort((a,b) => Date.parse(b.at)-Date.parse(a.at));
    for (const pid of Object.keys(products)) {
      const autos = rows.filter(r => r.track===pid && r.type==='global' && r.date.includes(' '));
      for (let i=0;i<autos.length-1;i++) {
        const gap=((Date.parse(autos[i].at)-Date.parse(autos[i+1].at))/day).toFixed(1);
        autos[i].interval={zh:gap+' 天',en:gap+'d'};
      }
    }
    return rows;
  }
  function acceptSnapshot(data, now = Date.now()) {
    if (data?.sample !== false || !Array.isArray(data.events) || data.events.length > 550) return null;
    const events = data.events.filter(row => record(row,now));
    return events.length ? events : null;
  }
  function index(at, now = Date.now()) {
    return 29-(Math.floor((now+plus8)/day)-Math.floor((Date.parse(at)+plus8)/day));
  }
  return {escape, merge, acceptSnapshot, index};
})();
