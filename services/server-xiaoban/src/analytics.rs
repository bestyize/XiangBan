//! Privacy-preserving daily analytics.
use crate::{api::AppState, error::AppError};
use axum::{
    extract::{ConnectInfo, Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    Extension, Json,
};
use chrono::Datelike;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use std::{
    net::IpAddr,
    sync::atomic::{AtomicI64, Ordering},
};

const SITES: &[&str] = &["download", "people", "game", "wallpaper", "toolbox", "vote"];
const TARGETS: &[&str] = &[
    "windows-x86_64",
    "darwin-aarch64",
    "darwin-x86_64",
    "android-arm64",
];
fn token(s: &str, max: usize, extra: &[u8]) -> bool {
    !s.is_empty()
        && s.len() <= max
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || extra.contains(&c))
}
fn version(s: &str) -> bool {
    let (core, suffix) = s.split_once('-').map_or((s, None), |(a, b)| (a, Some(b)));
    let parts: Vec<_> = core.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.len() <= 3 && p.bytes().all(|b| b.is_ascii_digit()))
        && suffix.is_none_or(|s| {
            !s.is_empty()
                && s.len() <= 16
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.')
        })
}
fn valid_event(site: &str, event: &str, dim: &str, sub: &str) -> bool {
    let plain = sub == "-";
    match (site, event) {
        ("download", "page_view") => {
            plain && ["home", "desktop", "app", "service", "download"].contains(&dim)
        }
        ("download", "dl_click") => TARGETS.contains(&dim) && version(sub),
        ("download", "dl_wechat_block") => plain && ["android-arm64", "ios"].contains(&dim),
        ("download", "dl_retry" | "dl_guide_open") => {
            plain && (TARGETS.contains(&dim) || dim == "ios")
        }
        ("download", "product_card_click") => plain && token(dim, 32, b"-"),
        ("people", "page_view") => {
            plain && ["home", "quiz", "result", "pair", "mine"].contains(&dim)
        }
        (
            "people",
            "quiz_start" | "quiz_complete" | "poster_export" | "share_click" | "pair_create"
            | "pair_complete",
        ) => plain && token(dim, 24, b"-_"),
        ("game", "page_view") => plain && ["hall", "play", "mine", "share"].contains(&dim),
        ("game", "game_start" | "game_exit" | "game_resume" | "game_share") => {
            plain
                && [
                    "happy-match",
                    "ink-blade",
                    "water-sort",
                    "dusk-glider",
                    "block-puzzle",
                    "merge-2048",
                    "snake-arena",
                    "pro-cube",
                    "jade-gomoku",
                ]
                .contains(&dim)
        }
        ("game", "auth_login") => plain && ["code", "password", "register"].contains(&dim),
        ("wallpaper", "page_view") => {
            plain && ["home", "videos", "search", "categories", "me", "guide"].contains(&dim)
        }
        ("wallpaper", "wp_search") => plain && ["image", "video", "all"].contains(&dim),
        ("wallpaper", "wp_preview" | "wp_download" | "wp_favorite") => {
            ["image", "video"].contains(&dim) && (sub == "-" || token(sub, 24, b"-_"))
        }
        ("wallpaper", "desktop_cta_click") => plain && ["header", "viewer", "guide"].contains(&dim),
        ("toolbox", "page_view") => plain && dim == "desktop",
        ("toolbox", "tool_launch") => {
            [
                "photocraft",
                "vectorcraft",
                "pdfcraft",
                "cadcraft",
                "excalidraw",
                "drawio",
            ]
            .contains(&dim)
                && ["desktop", "dock", "spotlight", "folder"].contains(&sub)
        }
        ("toolbox", "folder_create" | "spotlight_open") => plain && dim == "-",
        ("vote", "page_view") => plain && ["feed", "detail"].contains(&dim),
        ("vote", "vote_cast") => plain && ["single", "pk", "multi", "rating"].contains(&dim),
        ("vote", "poll_create") => plain && ["community", "proposal"].contains(&dim),
        ("vote", "comment_post" | "share_click") => plain && dim == "detail",
        _ => false,
    }
}
fn bot(ua: &str) -> bool {
    let ua = ua.to_ascii_lowercase();
    ua.is_empty()
        || [
            "bot",
            "spider",
            "crawler",
            "headless",
            "curl/",
            "wget/",
            "python-requests",
            "go-http-client",
            "scrapy",
            "lighthouse",
            "ahrefs",
            "semrush",
            "bingpreview",
            "yandex",
        ]
        .iter()
        .any(|x| ua.contains(x))
}
fn ip(headers: &HeaderMap) -> Option<IpAddr> {
    ["x-real-ip", "x-forwarded-for"]
        .iter()
        .filter_map(|h| {
            headers
                .get(*h)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.split(',').next())
                .and_then(|s| s.trim().parse().ok())
        })
        .next()
}
fn prefix(ip: IpAddr) -> String {
    match ip {
        IpAddr::V4(a) => {
            let o = a.octets();
            format!("{}.{}.*.*", o[0], o[1])
        }
        IpAddr::V6(a) => {
            let s = a.segments();
            format!("{:x}:{:x}::*", s[0], s[1])
        }
    }
}
fn hash(s: &str) -> String {
    Sha256::digest(s.as_bytes())[..16]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
async fn salt(state: &AppState, pool: &PgPool) -> Result<String, sqlx::Error> {
    if let Some(s) = &state.config.analytics_salt {
        return Ok(s.clone());
    }
    let candidate = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    sqlx::query("INSERT INTO app_settings (key,value) VALUES ('analytics.salt',$1) ON CONFLICT (key) DO NOTHING").bind(candidate).execute(pool).await?;
    sqlx::query_scalar("SELECT value FROM app_settings WHERE key='analytics.salt'")
        .fetch_one(pool)
        .await
}
fn day() -> chrono::NaiveDate {
    (chrono::Utc::now() + chrono::Duration::hours(8)).date_naive()
}
fn start_range(headers: &HeaderMap) -> bool {
    headers
        .get(header::RANGE)
        .is_none_or(|v| v.to_str().is_ok_and(|s| s.starts_with("bytes=0-")))
}
fn active(ms: i64) -> i64 {
    ms.clamp(0, 1_800_000)
}
#[derive(Deserialize)]
pub struct Event {
    name: String,
    #[serde(default = "dash")]
    dim: String,
    #[serde(default = "dash")]
    sub_dim: String,
    #[serde(default = "one")]
    count: i32,
    #[serde(default)]
    duration_ms: i64,
}
fn dash() -> String {
    "-".into()
}
fn one() -> i32 {
    1
}
#[derive(Deserialize)]
pub struct Collect {
    site: String,
    visitor_id: String,
    #[serde(default)]
    logged_in: bool,
    user_key: Option<String>,
    device_type: String,
    source: String,
    #[serde(default)]
    active_ms: i64,
    events: Vec<Event>,
}
async fn filtered(
    pool: &PgPool,
    headers: &HeaderMap,
    prefix: Option<&str>,
) -> Result<bool, sqlx::Error> {
    let is_bot = bot(headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or(""));
    let excluded = if let Some(p) = prefix {
        sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM analytics_excluded_ips WHERE ip_prefix=$1)",
        )
        .bind(p)
        .fetch_one(pool)
        .await?
    } else {
        false
    };
    if is_bot || excluded {
        sqlx::query(
            "INSERT INTO analytics_noise_daily (day, bot_filtered, ip_filtered)
             VALUES ($1, $2, $3)
             ON CONFLICT (day) DO UPDATE SET
                 bot_filtered = analytics_noise_daily.bot_filtered + EXCLUDED.bot_filtered,
                 ip_filtered = analytics_noise_daily.ip_filtered + EXCLUDED.ip_filtered",
        )
        .bind(day())
        .bind(i64::from(is_bot))
        .bind(i64::from(!is_bot && excluded))
        .execute(pool)
        .await?;
    }
    Ok(is_bot || excluded)
}
async fn record_ip(
    pool: &PgPool,
    site: &str,
    ip: IpAddr,
    salt: &str,
    target: &str,
) -> Result<String, sqlx::Error> {
    let d = day();
    let h = hash(&format!("{salt}:ip:{d}:{ip}"));
    sqlx::query(
        "INSERT INTO analytics_ips_daily (day, site, ip_hash, ip_prefix, top_target)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (day, site, ip_hash) DO UPDATE
         SET hits = analytics_ips_daily.hits + 1, top_target = EXCLUDED.top_target",
    )
    .bind(d)
    .bind(site)
    .bind(&h)
    .bind(prefix(ip))
    .bind(target)
    .execute(pool)
    .await?;
    Ok(h)
}
pub async fn collect(
    State(state): State<AppState>,
    peer: Option<Extension<ConnectInfo<std::net::SocketAddr>>>,
    headers: HeaderMap,
    Json(data): Json<Collect>,
) -> StatusCode {
    if let Err(e) = collect_inner(&state, &headers, peer.map(|p| p.0 .0.ip()), data).await {
        tracing::warn!(error=%e, "analytics collection failed");
    }
    StatusCode::NO_CONTENT
}
async fn collect_inner(
    state: &AppState,
    headers: &HeaderMap,
    peer: Option<IpAddr>,
    data: Collect,
) -> Result<(), sqlx::Error> {
    let Some(pool) = state.db.pg_pool() else {
        return Ok(());
    };
    let address = ip(headers).or(peer);
    let pref = address.map(prefix);
    if filtered(&pool, headers, pref.as_deref()).await? {
        return Ok(());
    }
    if !SITES.contains(&data.site.as_str())
        || !(16..=64).contains(&data.visitor_id.len())
        || !data
            .visitor_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        || !["mobile", "desktop"].contains(&data.device_type.as_str())
        || !["direct", "social", "community", "search", "external"].contains(&data.source.as_str())
        || data.events.len() > 30
    {
        return Ok(());
    }
    let events: Vec<_> = data
        .events
        .iter()
        .filter(|e| valid_event(&data.site, &e.name, &e.dim, &e.sub_dim))
        .collect();
    let pv: i32 = events
        .iter()
        .filter(|e| e.name == "page_view")
        .map(|e| e.count.clamp(1, 50))
        .sum();
    let salt = salt(state, &pool).await?;
    let visitor = hash(&format!("{}:{}", salt, data.visitor_id));
    let user = data
        .user_key
        .as_ref()
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(|s| hash(&format!("{}:{}", salt, s)));
    sqlx::query(
        "INSERT INTO analytics_visitors_daily
             (day, site, visitor_hash, is_logged_in, user_hash, device_type, source, pv, active_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (day, site, visitor_hash) DO UPDATE SET
             is_logged_in = analytics_visitors_daily.is_logged_in OR EXCLUDED.is_logged_in,
             user_hash = COALESCE(EXCLUDED.user_hash, analytics_visitors_daily.user_hash),
             pv = analytics_visitors_daily.pv + EXCLUDED.pv,
             active_ms = LEAST(14400000, analytics_visitors_daily.active_ms + EXCLUDED.active_ms),
             last_seen_at = now()",
    )
    .bind(day())
    .bind(&data.site)
    .bind(&visitor)
    .bind(data.logged_in)
    .bind(user)
    .bind(&data.device_type)
    .bind(&data.source)
    .bind(pv)
    .bind(active(data.active_ms))
    .execute(&pool)
    .await?;
    for e in events {
        sqlx::query(
            "INSERT INTO analytics_events_daily
                 (day, site, event, dim, sub_dim, visitor_hash, is_logged_in, count, duration_ms)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (day, site, event, dim, sub_dim, visitor_hash) DO UPDATE SET
                 count = analytics_events_daily.count + EXCLUDED.count,
                 duration_ms = analytics_events_daily.duration_ms + EXCLUDED.duration_ms,
                 is_logged_in = analytics_events_daily.is_logged_in OR EXCLUDED.is_logged_in",
        )
        .bind(day())
        .bind(&data.site)
        .bind(&e.name)
        .bind(&e.dim)
        .bind(&e.sub_dim)
        .bind(&visitor)
        .bind(data.logged_in)
        .bind(e.count.clamp(1, 50))
        .bind(active(e.duration_ms))
        .execute(&pool)
        .await?;
    }
    if let Some(ip) = address {
        record_ip(&pool, &data.site, ip, &salt, "/").await?;
    }
    cleanup(&pool).await?;
    Ok(())
}
pub async fn record_package_download(
    state: AppState,
    headers: HeaderMap,
    peer: Option<IpAddr>,
    target: String,
    version: String,
) {
    async fn inner(
        state: &AppState,
        headers: &HeaderMap,
        peer: Option<IpAddr>,
        target: &str,
        version: &str,
    ) -> Result<(), sqlx::Error> {
        if !start_range(headers) || !TARGETS.contains(&target) || !self::version(version) {
            return Ok(());
        }
        let Some(pool) = state.db.pg_pool() else {
            return Ok(());
        };
        let address = ip(headers).or(peer);
        let pref = address.map(prefix);
        if filtered(&pool, headers, pref.as_deref()).await? {
            return Ok(());
        }
        let salt = salt(state, &pool).await?;
        let h = if let Some(ip) = address {
            record_ip(&pool, "download", ip, &salt, target).await?
        } else {
            hash(&format!("{salt}:ip:{}:unknown", day()))
        };
        sqlx::query(
            "INSERT INTO analytics_downloads_daily(day, target, version, ip_hash)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT(day, target, version, ip_hash) DO UPDATE
             SET hits = CASE WHEN $5 THEN LEAST(20, analytics_downloads_daily.hits + 1)
                             ELSE analytics_downloads_daily.hits + 1 END",
        )
        .bind(day())
        .bind(target)
        .bind(version)
        .bind(h)
        .bind(address.is_some())
        .execute(&pool)
        .await?;
        Ok(())
    }
    if let Err(e) = inner(&state, &headers, peer, &target, &version).await {
        tracing::warn!(error=%e, "download analytics failed");
    }
}
#[derive(Deserialize)]
pub struct Options {
    days: Option<i32>,
    audience: Option<String>,
}
fn options(o: Options) -> Result<(i32, String), AppError> {
    let days = o.days.unwrap_or(7);
    let audience = match o.audience.as_deref().unwrap_or("all") {
        "anonymous" | "anon" => "anon",
        other => other,
    }
    .to_owned();
    if !(1..=30).contains(&days) || !["all", "login", "anon"].contains(&audience.as_str()) {
        return Err(AppError::BadRequest("无效的查询参数".into()));
    }
    Ok((days, audience))
}
fn pool(state: &AppState) -> Result<PgPool, AppError> {
    state
        .db
        .pg_pool()
        .ok_or_else(|| AppError::ServiceUnavailable("数据库不可用".into()))
}
static LAST_CLEANUP_DAY: AtomicI64 = AtomicI64::new(0);
async fn cleanup(pool: &PgPool) -> Result<(), sqlx::Error> {
    let today = i64::from(day().num_days_from_ce());
    let previous = LAST_CLEANUP_DAY.load(Ordering::Acquire);
    if previous >= today
        || LAST_CLEANUP_DAY
            .compare_exchange(previous, today, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
    {
        return Ok(());
    }
    if let Err(error) = sqlx::query("DELETE FROM analytics_ips_daily WHERE day < $1 - 6")
        .bind(day())
        .execute(pool)
        .await
    {
        let _ =
            LAST_CLEANUP_DAY.compare_exchange(today, previous, Ordering::AcqRel, Ordering::Acquire);
        return Err(error);
    }
    Ok(())
}
#[derive(Deserialize)]
pub struct Exclusion {
    ip_prefix: String,
    #[serde(default)]
    reason: String,
}
fn valid_prefix(s: &str) -> bool {
    if let Some(p) = s.strip_suffix(".*.*") {
        let parts: Vec<_> = p.split('.').collect();
        return parts.len() == 2
            && parts
                .iter()
                .all(|x| x.parse::<u8>().is_ok() && x.parse::<u8>().unwrap().to_string() == *x);
    }
    if let Some(p) = s.strip_suffix("::*") {
        let parts: Vec<_> = p.split(':').collect();
        return parts.len() == 2
            && parts.iter().all(|x| {
                !x.is_empty()
                    && x.len() <= 4
                    && x.bytes()
                        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            });
    }
    false
}
pub async fn exclude_ip(
    State(state): State<AppState>,
    Json(data): Json<Exclusion>,
) -> Result<StatusCode, AppError> {
    if !valid_prefix(&data.ip_prefix) || data.reason.len() > 200 {
        return Err(AppError::BadRequest("无效的 IP 前缀或原因".into()));
    }
    sqlx::query("INSERT INTO analytics_excluded_ips(ip_prefix,reason) VALUES($1,$2) ON CONFLICT(ip_prefix) DO UPDATE SET reason=EXCLUDED.reason").bind(data.ip_prefix).bind(data.reason).execute(&pool(&state)?).await?;
    Ok(StatusCode::NO_CONTENT)
}
pub async fn delete_excluded_ip(
    State(state): State<AppState>,
    Path(p): Path<String>,
) -> Result<StatusCode, AppError> {
    if !valid_prefix(&p) {
        return Err(AppError::BadRequest("无效的 IP 前缀".into()));
    }
    sqlx::query("DELETE FROM analytics_excluded_ips WHERE ip_prefix=$1")
        .bind(p)
        .execute(&pool(&state)?)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn value(pool: &PgPool, sql: &str, days: i32, audience: &str) -> Result<Value, sqlx::Error> {
    sqlx::query_scalar(sql)
        .bind(days)
        .bind(audience)
        .fetch_one(pool)
        .await
}
pub async fn overview(
    State(state): State<AppState>,
    Query(o): Query<Options>,
) -> Result<Json<Value>, AppError> {
    let (days, audience) = options(o)?;
    let pool = pool(&state)?;
    cleanup(&pool).await?;
    let summary = value(&pool, r#"
        WITH current_visitors AS (
            SELECT * FROM analytics_visitors_daily
            WHERE day >= (now() AT TIME ZONE 'Asia/Shanghai')::date - $1 + 1
              AND ($2 = 'all' OR is_logged_in = ($2 = 'login'))
        ), previous_visitors AS (
            SELECT * FROM analytics_visitors_daily
            WHERE day BETWEEN (now() AT TIME ZONE 'Asia/Shanghai')::date - 2 * $1 + 1
                          AND (now() AT TIME ZONE 'Asia/Shanghai')::date - $1
              AND ($2 = 'all' OR is_logged_in = ($2 = 'login'))
        )
        SELECT jsonb_build_object(
            'uv', (SELECT count(DISTINCT visitor_hash) FROM current_visitors),
            'login_uv', (SELECT count(DISTINCT visitor_hash) FROM current_visitors WHERE is_logged_in),
            'anon_uv', (SELECT count(DISTINCT visitor_hash) FROM current_visitors WHERE NOT is_logged_in),
            'pv', (SELECT coalesce(sum(pv), 0) FROM current_visitors),
            'avg_active_sec', (SELECT coalesce(sum(active_ms) / nullif(count(DISTINCT visitor_hash), 0) / 1000, 0) FROM current_visitors),
            'prev_uv', (SELECT count(DISTINCT visitor_hash) FROM previous_visitors),
            'unique_ips', (SELECT count(DISTINCT (day, ip_hash)) FROM analytics_ips_daily
                           WHERE day >= (now() AT TIME ZONE 'Asia/Shanghai')::date - $1 + 1),
            'prev_unique_ips', (SELECT count(DISTINCT (day, ip_hash)) FROM analytics_ips_daily
                                WHERE day BETWEEN (now() AT TIME ZONE 'Asia/Shanghai')::date - 2 * $1 + 1
                                              AND (now() AT TIME ZONE 'Asia/Shanghai')::date - $1),
            'downloads_total', (SELECT coalesce(sum(hits), 0) FROM analytics_downloads_daily
                                WHERE day >= (now() AT TIME ZONE 'Asia/Shanghai')::date - $1 + 1),
            'prev_downloads_total', (SELECT coalesce(sum(hits), 0) FROM analytics_downloads_daily
                                     WHERE day BETWEEN (now() AT TIME ZONE 'Asia/Shanghai')::date - 2 * $1 + 1
                                                   AND (now() AT TIME ZONE 'Asia/Shanghai')::date - $1),
            'downloads_by_target', (SELECT coalesce(jsonb_object_agg(target, hits), '{}') FROM (
                SELECT target, sum(hits) AS hits FROM analytics_downloads_daily
                WHERE day >= (now() AT TIME ZONE 'Asia/Shanghai')::date - $1 + 1 GROUP BY target
            ) t),
            'bot_filtered', (SELECT coalesce(sum(bot_filtered), 0) FROM analytics_noise_daily
                             WHERE day >= (now() AT TIME ZONE 'Asia/Shanghai')::date - $1 + 1),
            'ip_filtered', (SELECT coalesce(sum(ip_filtered), 0) FROM analytics_noise_daily
                            WHERE day >= (now() AT TIME ZONE 'Asia/Shanghai')::date - $1 + 1)
        )"#, days, &audience).await?;
    let sources = value(
        &pool,
        r#"
        SELECT coalesce(jsonb_agg(jsonb_build_object(
            'source', source, 'uv', uv, 'share_pct', round(100.0 * uv / nullif(total, 0), 1)
        )), '[]') FROM (
            SELECT source, count(DISTINCT visitor_hash) AS uv,
                   sum(count(DISTINCT visitor_hash)) OVER () AS total
            FROM analytics_visitors_daily
            WHERE day >= (now() AT TIME ZONE 'Asia/Shanghai')::date - $1 + 1
              AND ($2 = 'all' OR is_logged_in = ($2 = 'login')) GROUP BY source
        ) s"#,
        days,
        &audience,
    )
    .await?;
    let devices = value(&pool, r#"
        SELECT jsonb_build_object(
            'mobile_pct', coalesce(round(100.0 * count(*) FILTER (WHERE device_type='mobile') / nullif(count(*), 0), 1), 0),
            'desktop_pct', coalesce(round(100.0 * count(*) FILTER (WHERE device_type='desktop') / nullif(count(*), 0), 1), 0)
        ) FROM analytics_visitors_daily
        WHERE day >= (now() AT TIME ZONE 'Asia/Shanghai')::date - $1 + 1
          AND ($2 = 'all' OR is_logged_in = ($2 = 'login'))"#, days, &audience).await?;
    let top_ips = value(&pool, r#"
        SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]') FROM (
            SELECT i.ip_prefix, i.site, i.top_target, sum(i.hits) AS hits,
                   sum(i.filtered_hits) AS filtered_hits, bool_or(e.ip_prefix IS NOT NULL) AS excluded
            FROM analytics_ips_daily i LEFT JOIN analytics_excluded_ips e ON e.ip_prefix = i.ip_prefix
            WHERE i.day >= (now() AT TIME ZONE 'Asia/Shanghai')::date - $1 + 1 AND $2 IS NOT NULL
            GROUP BY i.ip_prefix, i.site, i.top_target ORDER BY hits DESC LIMIT 100
        ) t"#, days, &audience).await?;
    let daily = value(&pool, r#"
        SELECT coalesce(jsonb_agg(jsonb_build_object(
            'day', to_char(d.day, 'YYYY-MM-DD'),
            'uv', (SELECT count(DISTINCT visitor_hash) FROM analytics_visitors_daily v
                   WHERE v.day = d.day AND ($2 = 'all' OR v.is_logged_in = ($2 = 'login'))),
            'login_uv', (SELECT count(DISTINCT visitor_hash) FROM analytics_visitors_daily v
                         WHERE v.day = d.day AND v.is_logged_in AND $2 != 'anon'),
            'anon_uv', (SELECT count(DISTINCT visitor_hash) FROM analytics_visitors_daily v
                        WHERE v.day = d.day AND NOT v.is_logged_in AND $2 != 'login'),
            'pv', (SELECT coalesce(sum(pv), 0) FROM analytics_visitors_daily v
                   WHERE v.day = d.day AND ($2 = 'all' OR v.is_logged_in = ($2 = 'login'))),
            'unique_ips', (SELECT count(DISTINCT ip_hash) FROM analytics_ips_daily i WHERE i.day = d.day),
            'downloads_total', (SELECT coalesce(sum(hits), 0) FROM analytics_downloads_daily x WHERE x.day = d.day),
            'win', (SELECT coalesce(sum(hits), 0) FROM analytics_downloads_daily x WHERE x.day = d.day AND target = 'windows-x86_64'),
            'mac_arm', (SELECT coalesce(sum(hits), 0) FROM analytics_downloads_daily x WHERE x.day = d.day AND target = 'darwin-aarch64'),
            'mac_x64', (SELECT coalesce(sum(hits), 0) FROM analytics_downloads_daily x WHERE x.day = d.day AND target = 'darwin-x86_64'),
            'android', (SELECT coalesce(sum(hits), 0) FROM analytics_downloads_daily x WHERE x.day = d.day AND target = 'android-arm64')
        ) ORDER BY d.day), '[]') FROM generate_series(
            (now() AT TIME ZONE 'Asia/Shanghai')::date - $1 + 1,
            (now() AT TIME ZONE 'Asia/Shanghai')::date, '1 day'
        ) d(day)"#, days, &audience).await?;
    let mut sites = Vec::new();
    for (site, label) in [
        ("download", "真实下载"),
        ("people", "完答数"),
        ("game", "开局次数"),
        ("wallpaper", "下载壁纸"),
        ("toolbox", "工具启动"),
        ("vote", "投票数"),
    ] {
        let data = site_data(&pool, site, days, &audience, true).await?;
        let mut item = data["summary"].clone();
        item["site"] = json!(site);
        item["primary_metric_label"] = json!(label);
        sites.push(item);
    }
    let excluded_ips: Value = sqlx::query_scalar(
        r#"SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY created_at DESC), '[]')
           FROM analytics_excluded_ips e"#,
    )
    .fetch_one(&pool)
    .await?;
    Ok(Json(
        json!({"days":days,"audience":audience,"as_of":chrono::Utc::now(),"summary":summary,"daily":daily,"sites":sites,"sources":sources,"devices":devices,"top_ips":top_ips,"excluded_ips":excluded_ips}),
    ))
}
async fn site_data(
    pool: &PgPool,
    site: &str,
    days: i32,
    audience: &str,
    summary_only: bool,
) -> Result<Value, sqlx::Error> {
    let today = day();
    let first = today - chrono::Duration::days(i64::from(days - 1));
    let row = sqlx::query(
        r#"SELECT count(DISTINCT visitor_hash) AS uv,
                  count(DISTINCT visitor_hash) FILTER (WHERE is_logged_in) AS login_uv,
                  count(DISTINCT visitor_hash) FILTER (WHERE NOT is_logged_in) AS anon_uv,
                  coalesce(sum(pv), 0) AS pv,
                  coalesce(sum(active_ms) / nullif(count(DISTINCT visitor_hash), 0) / 1000, 0)::bigint AS avg_active_sec,
                  coalesce(round(100.0 * count(*) FILTER (WHERE day < $3 AND EXISTS (
                      SELECT 1 FROM analytics_visitors_daily n
                      WHERE n.site = v.site AND n.visitor_hash = v.visitor_hash AND n.day = v.day + 1
                  )) / nullif(count(*) FILTER (WHERE day < $3), 0), 1), 0)::float8 AS retention_pct
           FROM analytics_visitors_daily v
           WHERE site = $1 AND day BETWEEN $2 AND $3
             AND ($4 = 'all' OR is_logged_in = ($4 = 'login'))"#,
    ).bind(site).bind(first).bind(today).bind(audience).fetch_one(pool).await?;
    let ips: i64 = sqlx::query_scalar(
        "SELECT count(DISTINCT (day, ip_hash)) FROM analytics_ips_daily WHERE site = $1 AND day BETWEEN $2 AND $3",
    ).bind(site).bind(first).bind(today).fetch_one(pool).await?;
    let events = sqlx::query(
        r#"SELECT event, dim, sub_dim, sum(count)::bigint AS hits,
                  sum(duration_ms)::bigint AS duration_ms, count(DISTINCT visitor_hash) AS uv
           FROM analytics_events_daily
           WHERE site = $1 AND day BETWEEN $2 AND $3
             AND ($4 = 'all' OR is_logged_in = ($4 = 'login'))
           GROUP BY event, dim, sub_dim"#,
    )
    .bind(site)
    .bind(first)
    .bind(today)
    .bind(audience)
    .fetch_all(pool)
    .await?;
    let total = |names: &[&str]| -> i64 {
        events
            .iter()
            .filter(|r| names.contains(&r.get::<String, _>("event").as_str()))
            .map(|r| r.get::<i64, _>("hits"))
            .sum()
    };
    let download_rows = sqlx::query(
        r#"SELECT target, version, sum(hits)::bigint AS hits
           FROM analytics_downloads_daily WHERE day BETWEEN $1 AND $2
           GROUP BY target, version ORDER BY hits DESC, target, version"#,
    )
    .bind(first)
    .bind(today)
    .fetch_all(pool)
    .await?;
    let downloads: i64 = download_rows.iter().map(|r| r.get::<i64, _>("hits")).sum();
    let mut targets = serde_json::Map::new();
    for target in TARGETS {
        let count: i64 = download_rows
            .iter()
            .filter(|r| r.get::<String, _>("target") == *target)
            .map(|r| r.get::<i64, _>("hits"))
            .sum();
        targets.insert((*target).into(), json!(count));
    }
    let primary = match site {
        "download" => downloads,
        "people" => total(&["quiz_complete"]),
        "game" => total(&["game_start"]),
        "wallpaper" => total(&["wp_download"]),
        "vote" => total(&["vote_cast"]),
        _ => total(&["tool_launch"]),
    };
    let mut summary = json!({
        "uv": row.get::<i64, _>("uv"), "login_uv": row.get::<i64, _>("login_uv"),
        "anon_uv": row.get::<i64, _>("anon_uv"), "unique_ips": ips,
        "pv": row.get::<i64, _>("pv"), "avg_active_sec": row.get::<i64, _>("avg_active_sec"),
        "retention_pct": row.get::<f64, _>("retention_pct"), "primary_metric_value": primary
    });
    let extra = match site {
        "download" => json!({"downloads_total":downloads, "dl_clicks":total(&["dl_click"]),
            "wechat_blocks":total(&["dl_wechat_block"]), "downloads_by_target":targets}),
        "people" => {
            json!({"quiz_starts":total(&["quiz_start"]), "quiz_completes":total(&["quiz_complete"]),
            "shares":total(&["poster_export", "share_click"]), "pair_completes":total(&["pair_complete"])})
        }
        "game" => {
            let duration: i64 = events
                .iter()
                .filter(|r| r.get::<String, _>("event") == "game_exit")
                .map(|r| r.get::<i64, _>("duration_ms"))
                .sum();
            let count = total(&["game_exit"]);
            json!({"game_starts":total(&["game_start"]), "avg_session_sec":if count > 0 {duration as f64 / count as f64 / 1000.0} else {0.0}})
        }
        "wallpaper" => {
            let video: i64 = events
                .iter()
                .filter(|r| {
                    r.get::<String, _>("event") == "wp_download"
                        && r.get::<String, _>("dim") == "video"
                })
                .map(|r| r.get::<i64, _>("hits"))
                .sum();
            let count = total(&["wp_download"]);
            json!({"wp_downloads":count, "wp_favorites":total(&["wp_favorite"]),
                "desktop_cta_clicks":total(&["desktop_cta_click"]), "video_ratio_pct":if count > 0 {100.0 * video as f64 / count as f64} else {0.0}})
        }
        "vote" => {
            json!({
                "votes_cast": total(&["vote_cast"]),
                "polls_created": total(&["poll_create"]),
                "comments_posted": total(&["comment_post"]),
                "shares": total(&["share_click"])
            })
        }
        _ => {
            json!({"tool_launches":total(&["tool_launch"]), "folder_creates":total(&["folder_create"]), "spotlight_opens":total(&["spotlight_open"])})
        }
    };
    summary
        .as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    if summary_only {
        return Ok(json!({"summary": summary}));
    }
    let sums = |dim: &str, names: &[&str]| -> i64 {
        events
            .iter()
            .filter(|r| {
                r.get::<String, _>("dim") == dim
                    && names.contains(&r.get::<String, _>("event").as_str())
            })
            .map(|r| r.get::<i64, _>("hits"))
            .sum()
    };
    let mut rankings = Vec::new();
    match site {
        "download" => {
            let mut keys = std::collections::BTreeSet::new();
            for r in &download_rows {
                keys.insert((r.get::<String, _>("target"), r.get::<String, _>("version")));
            }
            for r in &events {
                if r.get::<String, _>("event") == "dl_click" {
                    keys.insert((r.get::<String, _>("dim"), r.get::<String, _>("sub_dim")));
                }
            }
            for (target, version) in keys {
                let hits: i64 = download_rows
                    .iter()
                    .filter(|r| {
                        r.get::<String, _>("target") == target
                            && r.get::<String, _>("version") == version
                    })
                    .map(|r| r.get::<i64, _>("hits"))
                    .sum();
                let clicks: i64 = events
                    .iter()
                    .filter(|r| {
                        r.get::<String, _>("event") == "dl_click"
                            && r.get::<String, _>("dim") == target
                            && r.get::<String, _>("sub_dim") == version
                    })
                    .map(|r| r.get::<i64, _>("hits"))
                    .sum();
                rankings.push(
                    json!({"target":target,"version":version,"hits":hits,"dl_clicks":clicks}),
                );
            }
        }
        "people" => {
            let dims: std::collections::BTreeSet<String> = events
                .iter()
                .filter(|r| r.get::<String, _>("event") != "page_view")
                .map(|r| r.get("dim"))
                .collect();
            for dim in dims {
                rankings.push(json!({"dim":dim,"starts":sums(&dim,&["quiz_start"]),"completes":sums(&dim,&["quiz_complete"]),"shares":sums(&dim,&["poster_export","share_click"])}));
            }
        }
        "game" | "toolbox" => {
            let dims: &[&str] = if site == "game" {
                &[
                    "happy-match",
                    "ink-blade",
                    "water-sort",
                    "dusk-glider",
                    "block-puzzle",
                    "merge-2048",
                    "snake-arena",
                    "pro-cube",
                    "jade-gomoku",
                ]
            } else {
                &[
                    "photocraft",
                    "vectorcraft",
                    "pdfcraft",
                    "cadcraft",
                    "excalidraw",
                    "drawio",
                ]
            };
            for dim in dims {
                let event = if site == "game" {
                    "game_start"
                } else {
                    "tool_launch"
                };
                // Count distinct visitors across all entry points for each dimension.
                let uv: i64 = sqlx::query_scalar(
                    "SELECT count(DISTINCT visitor_hash) FROM analytics_events_daily WHERE site=$1 AND day BETWEEN $2 AND $3 AND ($4='all' OR is_logged_in=($4='login')) AND event=$5 AND dim=$6"
                ).bind(site).bind(first).bind(today).bind(audience).bind(event).bind(dim).fetch_one(pool).await?;
                if site == "game" {
                    let duration: i64 = events
                        .iter()
                        .filter(|r| {
                            r.get::<String, _>("event") == "game_exit"
                                && r.get::<String, _>("dim") == *dim
                        })
                        .map(|r| r.get::<i64, _>("duration_ms"))
                        .sum();
                    let exits = sums(dim, &["game_exit"]);
                    rankings.push(json!({"dim":dim,"starts":sums(dim,&[event]),"uv":uv,"avg_duration_sec":if exits > 0 {duration as f64 / exits as f64 / 1000.0} else {0.0},"shares":sums(dim,&["game_share"])}));
                } else {
                    rankings.push(json!({"dim":dim,"launches":sums(dim,&[event]),"uv":uv}));
                }
            }
        }
        "vote" => {
            for dim in ["single", "pk", "multi", "rating"] {
                rankings.push(json!({"type": "poll_type", "dim": dim, "count": sums(dim, &["vote_cast"])}));
            }
        }
        _ => {
            for (field, values) in [
                ("sub_dim", &["original", "large", "medium"][..]),
                ("dim", &["image", "video"][..]),
            ] {
                for value in values {
                    let count: i64 = events
                        .iter()
                        .filter(|r| {
                            r.get::<String, _>("event") == "wp_download"
                                && r.get::<String, _>(field) == *value
                        })
                        .map(|r| r.get::<i64, _>("hits"))
                        .sum();
                    rankings.push(json!({"type":if field == "dim" {"media_type"} else {"size"},"dim":value,"count":count}));
                }
            }
        }
    }
    let entry_breakdown: Vec<Value> = ["desktop", "dock", "spotlight", "folder"]
        .iter()
        .map(|entry| {
            let count: i64 = events
                .iter()
                .filter(|r| {
                    r.get::<String, _>("event") == "tool_launch"
                        && r.get::<String, _>("sub_dim") == *entry
                })
                .map(|r| r.get::<i64, _>("hits"))
                .sum();
            json!({"entry":entry,"count":count})
        })
        .collect();
    let steps: &[(&str, &[&str])] = match site {
        "download" => &[
            ("page_view", &["page_view"]),
            ("dl_click", &["dl_click"]),
            ("downloads_total", &[]),
            ("dl_guide_open", &["dl_guide_open"]),
        ],
        "people" => &[
            ("page_view", &["page_view"]),
            ("quiz_start", &["quiz_start"]),
            ("quiz_complete", &["quiz_complete"]),
            ("shares", &["poster_export", "share_click"]),
            ("pair_complete", &["pair_complete"]),
        ],
        "game" => &[
            ("page_view", &["page_view"]),
            ("game_start", &["game_start"]),
            ("game_exit", &["game_exit"]),
            ("game_share", &["game_share"]),
        ],
        "wallpaper" => &[
            ("page_view", &["page_view"]),
            ("wp_preview", &["wp_preview"]),
            ("wp_download", &["wp_download"]),
            ("wp_favorite", &["wp_favorite"]),
            ("desktop_cta_click", &["desktop_cta_click"]),
        ],
        "vote" => &[
            ("page_view", &["page_view"]),
            ("vote_cast", &["vote_cast"]),
            ("comment_post", &["comment_post"]),
            ("poll_create", &["poll_create"]),
            ("share_click", &["share_click"]),
        ],
        _ => &[
            ("page_view", &["page_view"]),
            ("tool_launch", &["tool_launch"]),
        ],
    };
    let mut funnel = Vec::new();
    let mut base = 0_i64;
    for (index, (step, names)) in steps.iter().enumerate() {
        let count = if names.is_empty() {
            downloads
        } else {
            sqlx::query_scalar::<_, i64>(
                r#"SELECT count(DISTINCT visitor_hash) FROM analytics_events_daily
                   WHERE site=$1 AND day BETWEEN $2 AND $3
                     AND ($4='all' OR is_logged_in=($4='login')) AND event = ANY($5)"#,
            )
            .bind(site)
            .bind(first)
            .bind(today)
            .bind(audience)
            .bind(*names)
            .fetch_one(pool)
            .await?
        };
        if index == 0 {
            base = count;
        }
        funnel.push(json!({"step":step,"label":step,"count":count,"pct":if base > 0 {100.0 * count as f64 / base as f64} else {0.0}}));
    }
    let daily: Value = sqlx::query_scalar(
        r#"SELECT coalesce(jsonb_agg(jsonb_build_object(
               'day', to_char(d.day, 'YYYY-MM-DD'),
               'uv', (SELECT count(DISTINCT visitor_hash) FROM analytics_visitors_daily v WHERE v.site=$1 AND v.day=d.day AND ($3='all' OR v.is_logged_in=($3='login'))),
               'unique_ips', (SELECT count(DISTINCT ip_hash) FROM analytics_ips_daily i WHERE i.site=$1 AND i.day=d.day),
               'primary_metric_value', CASE WHEN $1='download' THEN
                   (SELECT coalesce(sum(hits),0) FROM analytics_downloads_daily x WHERE x.day=d.day)
                   ELSE (SELECT coalesce(sum(count),0) FROM analytics_events_daily e WHERE e.site=$1 AND e.day=d.day AND e.event=$4 AND ($3='all' OR e.is_logged_in=($3='login'))) END,
               'win', (SELECT coalesce(sum(hits),0) FROM analytics_downloads_daily x WHERE $1='download' AND x.day=d.day AND target='windows-x86_64'),
               'mac_arm', (SELECT coalesce(sum(hits),0) FROM analytics_downloads_daily x WHERE $1='download' AND x.day=d.day AND target='darwin-aarch64'),
               'mac_x64', (SELECT coalesce(sum(hits),0) FROM analytics_downloads_daily x WHERE $1='download' AND x.day=d.day AND target='darwin-x86_64'),
               'android', (SELECT coalesce(sum(hits),0) FROM analytics_downloads_daily x WHERE $1='download' AND x.day=d.day AND target='android-arm64'),
               'wechat_block', (SELECT coalesce(sum(count),0) FROM analytics_events_daily e WHERE $1='download' AND e.site=$1 AND e.day=d.day AND event='dl_wechat_block' AND ($3='all' OR e.is_logged_in=($3='login')))
           ) ORDER BY d.day), '[]')
           FROM generate_series((now() AT TIME ZONE 'Asia/Shanghai')::date-$2+1,
                                (now() AT TIME ZONE 'Asia/Shanghai')::date, '1 day') d(day)"#,
    ).bind(site).bind(days).bind(audience).bind(match site { "people" => "quiz_complete", "game" => "game_start", "wallpaper" => "wp_download", "toolbox" => "tool_launch", "vote" => "vote_cast", _ => "dl_click" }).fetch_one(pool).await?;
    Ok(
        json!({"summary":summary,"daily":daily,"funnel":funnel,"rankings":rankings,"entry_breakdown":entry_breakdown}),
    )
}

pub async fn site(
    State(state): State<AppState>,
    Path(site): Path<String>,
    Query(o): Query<Options>,
) -> Result<Json<Value>, AppError> {
    if !SITES.contains(&site.as_str()) {
        return Err(AppError::NotFound("站点不存在".into()));
    }
    let (days, audience) = options(o)?;
    let pool = pool(&state)?;
    cleanup(&pool).await?;
    let mut result = site_data(&pool, &site, days, &audience, false).await?;
    result["site"] = json!(site);
    result["days"] = json!(days);
    result["audience"] = json!(audience);
    Ok(Json(result))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn audience_aliases() {
        for name in ["anon", "anonymous"] {
            assert_eq!(
                options(Options {
                    days: None,
                    audience: Some(name.into())
                })
                .unwrap()
                .1,
                "anon"
            );
        }
        assert!(options(Options {
            days: Some(31),
            audience: None
        })
        .is_err());
        assert!(options(Options {
            days: None,
            audience: Some("invalid".into())
        })
        .is_err());
    }
    #[tokio::test]
    async fn routes_enforce_hosts_and_authentication() {
        use crate::{
            admin::AdminService,
            api::create_api_router,
            auth::JwksVerifier,
            config::AppConfig,
            db::Database,
            providers::ProviderRegistry,
            runtime::Runtime,
            services::{SearchCache, WallpaperAggregator, WallpaperCollector},
            store::Store,
        };
        use axum::{
            body::Body,
            http::{header, Request},
            routing::get,
        };
        use std::sync::Arc;
        use tower::ServiceExt;
        let cfg = AppConfig::from_env();
        let db = Database::init(None).await;
        let runtime = Runtime::empty();
        let registry = ProviderRegistry::new(&runtime, false);
        let cache = SearchCache::new(None, runtime.clone());
        let lazy_pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://test:test@localhost/test")
            .unwrap();
        let state = AppState {
            aggregator: Arc::new(WallpaperAggregator::new(
                registry.clone(),
                db.clone(),
                cache.clone(),
            )),
            collector: Arc::new(WallpaperCollector::new(registry.clone(), db.clone(), 0)),
            registry,
            db,
            runtime,
            cache,
            admin: AdminService::for_route_test(Store::from_pool(lazy_pool)),
            verifier: Arc::new(JwksVerifier::new(&cfg)),
            config: cfg,
        };
        let app = create_api_router(state).fallback(get(crate::web::static_handler));
        let body = r#"{"site":"people","visitor_id":"abcdefghijklmnop","device_type":"mobile","source":"direct","events":[]}"#;
        for host in ["manager.xiangban.xyz", "wallpaper.xiangban.xyz"] {
            let req = Request::builder()
                .method("POST")
                .uri("/api/v1/metrics/collect")
                .header(header::HOST, host)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(body))
                .unwrap();
            assert_eq!(
                app.clone().oneshot(req).await.unwrap().status(),
                StatusCode::NO_CONTENT
            );
        }
        let req = Request::builder()
            .uri("/api/v1/admin/analytics/overview")
            .header(header::HOST, "manager.xiangban.xyz")
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(req).await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );
        let req = Request::builder()
            .uri("/admin/analytics")
            .header(header::HOST, "wallpaper.xiangban.xyz")
            .body(Body::empty())
            .unwrap();
        let response = app.oneshot(req).await.unwrap();
        assert_eq!(response.status(), StatusCode::TEMPORARY_REDIRECT);
        assert_eq!(
            response.headers()[header::LOCATION],
            "https://manager.xiangban.xyz/admin/analytics"
        );
    }
    #[test]
    fn validation() {
        assert!(valid_event("game", "game_start", "snake-arena", "-"));
        assert!(!valid_event("game", "game_start", "other", "-"));
        assert!(valid_event(
            "download",
            "dl_click",
            "android-arm64",
            "1.2.3-beta"
        ));
        assert!(!valid_event(
            "download",
            "dl_click",
            "android-arm64",
            "1.2.3-!"
        ));
        for (site, event, dim, sub) in [
            ("download", "page_view", "desktop", "-"),
            ("people", "quiz_start", "c1", "-"),
            ("wallpaper", "wp_download", "image", "large"),
            ("toolbox", "tool_launch", "drawio", "dock"),
            ("vote", "page_view", "feed", "-"),
            ("vote", "vote_cast", "pk", "-"),
            ("vote", "poll_create", "community", "-"),
            ("vote", "comment_post", "detail", "-"),
            ("vote", "share_click", "detail", "-"),
        ] {
            assert!(valid_event(site, event, dim, sub));
        }
        for (site, event, dim, sub) in [
            ("unknown", "page_view", "home", "-"),
            ("people", "quiz_start", "invalid text", "-"),
            ("wallpaper", "wp_download", "audio", "large"),
            ("toolbox", "tool_launch", "drawio", "unknown"),
            ("download", "dl_wechat_block", "windows-x86_64", "-"),
            ("game", "page_view", "hall", "extra"),
            ("vote", "vote_cast", "unknown", "-"),
            ("vote", "page_view", "feed", "extra"),
        ] {
            assert!(!valid_event(site, event, dim, sub));
        }
    }
    #[test]
    fn privacy() {
        assert!(bot("Mozilla Googlebot"));
        assert!(bot(""));
        assert!(!bot("Mozilla/5.0"));
        assert_eq!(prefix("45.142.1.2".parse().unwrap()), "45.142.*.*");
        assert_eq!(prefix("2408:8207::1".parse().unwrap()), "2408:8207::*");
        assert_eq!(prefix("::1".parse().unwrap()), "0:0::*");
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-forwarded-for",
            "192.0.2.1, 198.51.100.9".parse().unwrap(),
        );
        assert_eq!(ip(&headers), Some("192.0.2.1".parse().unwrap()));
        headers.insert("x-real-ip", "2001:db8::1".parse().unwrap());
        assert_eq!(ip(&headers), Some("2001:db8::1".parse().unwrap()));
        headers.insert("x-real-ip", "invalid".parse().unwrap());
        assert_eq!(ip(&headers), Some("192.0.2.1".parse().unwrap()));
        assert_eq!(hash("salt:id").len(), 32);
        assert_ne!(hash("salt:id"), hash("other:id"));
    }
    #[test]
    fn limits() {
        assert_eq!(active(-1), 0);
        assert_eq!(active(2_000_000), 1_800_000);
        let mut h = HeaderMap::new();
        assert!(start_range(&h));
        h.insert(header::RANGE, "bytes=0-100".parse().unwrap());
        assert!(start_range(&h));
        h.insert(header::RANGE, "bytes=0-".parse().unwrap());
        assert!(start_range(&h));
        h.insert(header::RANGE, "items=0-100".parse().unwrap());
        assert!(!start_range(&h));
        h.insert(header::RANGE, "bytes=100-".parse().unwrap());
        assert!(!start_range(&h));
    }
}
