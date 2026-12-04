use super::{check_len, clean, go, Check};
use crate::{error::{AppError, AppResult}, state::AppState};
use axum::{extract::State, http::header, response::IntoResponse, Json};
use chrono::{DateTime, Utc};
use chrono_tz::Asia::Shanghai;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

pub const KIND: &str = "reset_monitor";
pub const KEY: &str = "quota-reset";
pub const EVENT_KIND: &str = "quota_reset_event";

#[derive(Clone, Copy, Deserialize, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "snake_case")]
enum PlatformId {
    Chatgpt,
    Antigravity,
    Claude,
}

const PLATFORMS: [PlatformId; 3] = [PlatformId::Chatgpt, PlatformId::Antigravity, PlatformId::Claude];

#[derive(Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum PlatformStatus {
    Recent,
    Stable,
    Compensation,
    Unknown,
}

#[derive(Deserialize, Serialize)]
struct Platform {
    id: PlatformId,
    #[serde(default)]
    source: String,
    status: PlatformStatus,
    last_global_reset_at: Option<DateTime<Utc>>,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    count_30d: u16,
    average_interval_days: Option<f64>,
    pending_cards: Option<u16>,
}

impl Platform {
    fn unknown(id: PlatformId) -> Self {
        Self {
            id,
            source: String::new(),
            status: PlatformStatus::Unknown,
            last_global_reset_at: None,
            summary: String::new(),
            count_30d: 0,
            average_interval_days: None,
            pending_cards: None,
        }
    }
}

#[derive(Clone, Copy, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum EventType {
    Global,
    Banked,
    Policy,
}

#[derive(Deserialize, Serialize)]
struct Event {
    id: String,
    platform: PlatformId,
    #[serde(rename = "type")]
    kind: EventType,
    at: DateTime<Utc>,
    title: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    title_en: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    scope: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    scope_en: String,
    interval_days: Option<f64>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    source_name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    source_url: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    date_only: bool,
    #[serde(skip_deserializing)]
    day_index: Option<u8>,
}

#[derive(Deserialize, Serialize)]
struct Snapshot {
    as_of: DateTime<Utc>,
    #[serde(default)]
    sample: bool,
    platforms: Vec<Platform>,
    events: Vec<Event>,
}

impl Snapshot {
    fn empty() -> Self {
        Self {
            as_of: Utc::now(),
            sample: false,
            platforms: PLATFORMS.into_iter().map(Platform::unknown).collect(),
            events: Vec::new(),
        }
    }

    fn position_events(&mut self) {
        let today = self.as_of.with_timezone(&Shanghai).date_naive();
        for event in &mut self.events {
            let day = event.at.with_timezone(&Shanghai).date_naive();
            let days_ago = today.signed_duration_since(day).num_days();
            event.day_index = (0..30).contains(&days_ago).then(|| (29 - days_ago) as u8);
        }
    }
}

fn check_interval(days: Option<f64>) -> AppResult<()> {
    if days.is_some_and(|days| !days.is_finite() || days < 0.0) {
        return Err(AppError::BadRequest("间隔天数必须是非负有限数值".into()));
    }
    Ok(())
}

impl Check for Snapshot {
    fn check(&mut self) -> AppResult<()> {
        // The discovery workflow sets the sample flag after content validation.
        self.sample = false;
        if self.as_of > Utc::now() {
            return Err(AppError::BadRequest("核验时间不能晚于当前时间".into()));
        }
        check_len(&self.platforms, "平台", PLATFORMS.len())?;
        check_len(&self.events, "历史记录", 500)?;
        let mut platform_ids = HashSet::new();
        for platform in &mut self.platforms {
            if !platform_ids.insert(platform.id) {
                return Err(AppError::BadRequest("平台不能重复".into()));
            }
            if platform.last_global_reset_at.is_some_and(|at| at > self.as_of) {
                return Err(AppError::BadRequest("全局重置时间不能晚于核验时间".into()));
            }
            check_interval(platform.average_interval_days)?;
            let has_observation = platform.status != PlatformStatus::Unknown
                || platform.last_global_reset_at.is_some() || platform.count_30d > 0
                || platform.average_interval_days.is_some() || platform.pending_cards.is_some()
                || !platform.summary.trim().is_empty()
                || self.events.iter().any(|event| event.platform == platform.id);
            platform.source = clean(&platform.source, "平台信源", 160, has_observation)?;
            platform.summary = clean(&platform.summary, "平台摘要", 500, false)?;
        }

        let mut event_ids = HashSet::new();
        for event in &mut self.events {
            if !platform_ids.contains(&event.platform) {
                return Err(AppError::BadRequest("记录的平台必须填写信源".into()));
            }
            if event.at > self.as_of {
                return Err(AppError::BadRequest("记录时间不能晚于核验时间".into()));
            }
            check_interval(event.interval_days)?;
            event.id = clean(&event.id, "记录标识", 80, true)?;
            if !event_ids.insert(event.id.clone()) {
                return Err(AppError::BadRequest("记录标识不能重复".into()));
            }
            event.title = clean(&event.title, "记录标题", 160, true)?;
            event.title_en = clean(&event.title_en, "英文记录标题", 160, false)?;
            event.scope_en = clean(&event.scope_en, "英文影响范围", 160, false)?;
            event.summary = clean(&event.summary, "记录摘要", 500, false)?;
            event.scope = clean(&event.scope, "影响范围", 160, false)?;
            check_evidence(event, false)?;
        }
        self.position_events();
        self.events.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| a.id.cmp(&b.id)));
        self.platforms.extend(PLATFORMS.into_iter().filter(|id| !platform_ids.contains(id)).map(Platform::unknown));
        self.platforms.sort_by_key(|platform| platform.id);
        Ok(())
    }
}

pub fn validate(data: Value) -> AppResult<Value> {
    go::<Snapshot>(data)
}

fn is_official_x_post(url: &reqwest::Url, handles: &[&str]) -> bool {
    if url.host_str() != Some("x.com") || url.query().is_some() || url.fragment().is_some() {
        return false;
    }
    let mut segs = url.path_segments().into_iter().flatten();
    let (Some(handle), Some("status"), Some(id), None) = (segs.next(), segs.next(), segs.next(), segs.next()) else {
        return false;
    };
    handles.iter().any(|allowed| handle.eq_ignore_ascii_case(allowed))
        && !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_digit())
}

fn check_evidence(event: &mut Event, required: bool) -> AppResult<()> {
    event.source_name = clean(&event.source_name, "记录来源", 100, required)?;
    event.source_url = clean(&event.source_url, "来源链接", 500, required)?;
    if event.source_url.is_empty() {
        return Ok(());
    }
    let valid = reqwest::Url::parse(&event.source_url).is_ok_and(|url| {
        let host = url.host_str().unwrap_or_default();
        url.scheme() == "https" && url.port().is_none() && url.username().is_empty() && url.password().is_none()
            && match event.platform {
                PlatformId::Chatgpt => matches!(host, "openai.com" | "help.openai.com" | "status.openai.com")
                    || is_official_x_post(&url, &["OpenAI", "ChatGPT", "thsottiaux"]),
                PlatformId::Antigravity => matches!(host, "antigravity.google" | "blog.google" | "status.cloud.google.com")
                    || is_official_x_post(&url, &["antigravity", "_mohansolo"]),
                PlatformId::Claude => matches!(host, "anthropic.com" | "www.anthropic.com" | "support.claude.com" | "status.claude.com" | "claude.com")
                    || is_official_x_post(&url, &["claudeai", "ClaudeDevs", "anthropicai", "bcherny"]),
            }
    });
    if valid { Ok(()) } else { Err(AppError::BadRequest("来源链接必须属于对应平台的官方网站或官方账号".into())) }
}

impl Check for Event {
    fn check(&mut self) -> AppResult<()> {
        self.id = clean(&self.id, "记录标识", 60, true)?;
        if !super::valid_key(&self.id) || self.at > Utc::now() {
            return Err(AppError::BadRequest("记录标识或公告日期无效".into()));
        }
        self.title = clean(&self.title, "记录标题", 160, true)?;
        self.title_en = clean(&self.title_en, "英文记录标题", 160, false)?;
        self.scope_en = clean(&self.scope_en, "英文影响范围", 160, false)?;
        self.summary = clean(&self.summary, "记录摘要", 500, false)?;
        self.scope = clean(&self.scope, "影响范围", 160, false)?;
        check_interval(self.interval_days)?;
        check_evidence(self, true)
    }
}

pub fn validate_event(data: Value) -> AppResult<Value> {
    go::<Event>(data)
}

fn merge_official(snapshot: &mut Snapshot, events: Vec<Event>) {
    let mut ids: HashSet<_> = snapshot.events.iter().map(|event| event.id.clone()).collect();
    let mut urls: HashSet<_> = snapshot.events.iter().filter(|event| !event.source_url.is_empty())
        .map(|event| (event.platform, event.kind, event.source_url.clone())).collect();
    snapshot.events.extend(events.into_iter().filter(|event| ids.insert(event.id.clone())
        && (event.source_url.is_empty() || urls.insert((event.platform, event.kind, event.source_url.clone())))));
    snapshot.events.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| a.id.cmp(&b.id)));
    let today = snapshot.as_of.with_timezone(&Shanghai).date_naive();
    for platform in &mut snapshot.platforms {
        let observations: Vec<_> = snapshot.events.iter()
            .filter(|event| event.platform == platform.id && !event.source_url.is_empty())
            .collect();
        let Some(latest) = observations.first() else { continue };
        let global: Vec<_> = observations.iter().copied()
            .filter(|event| event.kind == EventType::Global && !event.date_only)
            .collect();
        if platform.source.is_empty() {
            platform.source = latest.source_name.clone();
        }
        if platform.summary.is_empty() || global.first().is_some_and(|e| platform.last_global_reset_at.is_none_or(|at| e.at > at)) {
            platform.summary = latest.title.clone();
        }
        let recent: Vec<_> = global.iter().copied().filter(|event| {
            (0..30).contains(&today.signed_duration_since(event.at.with_timezone(&Shanghai).date_naive()).num_days())
        }).collect();
        platform.count_30d = recent.len() as u16;
        platform.average_interval_days = if recent.len() >= 2 {
            let span_days = (recent[0].at - recent[recent.len()-1].at).num_seconds() as f64 / 86_400.0;
            Some((span_days / (recent.len() - 1) as f64 * 10.0).round() / 10.0)
        } else { None };
        if let Some(last) = global.first().copied().filter(|event| platform.last_global_reset_at.is_none_or(|at| event.at > at)) {
            platform.last_global_reset_at = Some(last.at);
            platform.status = if snapshot.as_of.signed_duration_since(last.at).num_hours() < 72 {
                PlatformStatus::Recent
            } else {
                PlatformStatus::Stable
            };
        } else if platform.status == PlatformStatus::Unknown && observations.iter().any(|event| event.kind == EventType::Banked) {
            platform.status = PlatformStatus::Compensation;
        }
    }
}

pub fn check_key(key: &str) -> AppResult<()> {
    if key == KEY { Ok(()) } else { Err(AppError::BadRequest(format!("重置监控标识必须为 {KEY}"))) }
}

pub async fn get(State(state): State<AppState>) -> AppResult<impl IntoResponse> {
    let published = sqlx::query_scalar::<_, sqlx::types::Json<Snapshot>>(
        "SELECT data FROM discover_items WHERE kind=$1 AND key=$2 AND status='published' AND published_at<=now()",
    ).bind(KIND).bind(KEY).fetch_optional(&state.pool).await?;
    let mut snapshot = published.map(|value| value.0).unwrap_or_else(Snapshot::empty);
    // Sample dates stay fixed for previews. The live timeline rolls even when observations have not changed.
    if !snapshot.sample {
        snapshot.as_of = Utc::now();
        let official: Vec<sqlx::types::Json<Event>> = sqlx::query_scalar(
            "SELECT data FROM discover_items WHERE kind=$1 AND status='published' AND published_at<=now() AND (data->>'sample') IS DISTINCT FROM 'true' ORDER BY data->>'at' DESC,key LIMIT 120",
        ).bind(EVENT_KIND).fetch_all(&state.pool).await?;
        merge_official(&mut snapshot, official.into_iter().map(|event| event.0).collect());
    }
    snapshot.position_events();
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(snapshot)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn snapshot() -> Value {
        json!({
            "as_of": "2026-11-30T00:30:00+08:00",
            "platforms": [
                {"id":"claude", "status":"unknown"},
                {"id":"chatgpt", "source":"  测试信源  ", "status":"recent", "count_30d":2},
            ],
            "events": [
                {"id":"outside", "platform":"chatgpt", "type":"global", "at":"2026-10-31T23:59:59+08:00", "title":"窗外记录"},
                {"id":"today", "platform":"chatgpt", "type":"global", "at":"2026-11-29T16:25:00Z", "title":"当天记录", "day_index":0},
                {"id":"first", "platform":"chatgpt", "type":"banked", "at":"2026-11-01T00:00:00+08:00", "title":"首日记录"},
                {"id":"yesterday", "platform":"chatgpt", "type":"policy", "at":"2026-11-29T15:59:59Z", "title":"昨日记录"},
            ],
        })
    }

    #[test]
    fn orders_platforms_and_scopes_the_timeline_to_shanghai_dates() {
        let result = validate(snapshot()).unwrap();
        let ids: Vec<_> = result["platforms"].as_array().unwrap().iter().map(|platform| platform["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["chatgpt", "antigravity", "claude"]);
        assert_eq!(result["platforms"][0]["source"], "测试信源");
        assert_eq!(result["platforms"][1]["status"], "unknown");
        let marks: Vec<_> = result["events"].as_array().unwrap().iter().map(|event| (event["id"].as_str().unwrap(), event["day_index"].as_u64())).collect();
        assert_eq!(marks, [("today", Some(29)), ("yesterday", Some(28)), ("first", Some(0)), ("outside", None)]);
    }

    #[test]
    fn rejects_unknown_values_duplicate_ids_unsourced_and_future_observations() {
        let invalid_fields = [
            ("/platforms/0/id", json!("other")),
            ("/platforms/0/status", json!("unverified")),
            ("/platforms/1/id", json!("claude")),
            ("/platforms/1/source", json!("  ")),
            ("/events/0/platform", json!("antigravity")),
            ("/events/0/type", json!("compensation")),
            ("/events/0/id", json!(" today ")),
            ("/events/0/at", json!("2026-11-30T00:31:00+08:00")),
            ("/as_of", json!(Utc::now() + chrono::Duration::days(1))),
        ];
        for (pointer, invalid) in invalid_fields {
            let mut data = snapshot();
            *data.pointer_mut(pointer).unwrap() = invalid;
            assert!(matches!(validate(data), Err(AppError::BadRequest(_))), "accepted {pointer}");
        }
        let mut data = snapshot();
        data["events"][0]["interval_days"] = json!(-0.5);
        assert!(matches!(validate(data), Err(AppError::BadRequest(_))));
    }

    #[test]
    fn validates_official_x_posts_and_rejects_unverified_accounts() {
        let valid_cases = [
            ("chatgpt", "https://x.com/thsottiaux/status/2125853628250599730"),
            ("antigravity", "https://x.com/_mohansolo/status/2125851902009311306"),
            ("claude", "https://x.com/ClaudeDevs/status/2120275296637321476"),
        ];
        for (platform, source_url) in valid_cases {
            let item = json!({
                "id": format!("{platform}-x-test"),
                "platform": platform,
                "type": "banked",
                "at": "2026-11-26T07:26:16Z",
                "title": "官方 X 账号测试公告",
                "source_name": "Official X",
                "source_url": source_url,
            });
            assert!(validate_event(item).is_ok(), "rejected {source_url}");
        }
        let invalid_urls = [
            "https://x.com/randomuser/status/2125851902009311306",
            "https://x.com/_mohansolo",
            "https://x.com/_mohansolo/status/notdigits",
            "https://x.com/_mohansolo/status/2125851902009311306?ref=1",
        ];
        for source_url in invalid_urls {
            let item = json!({
                "id": "antigravity-x-invalid",
                "platform": "antigravity",
                "type": "global",
                "at": "2026-11-26T07:19:24Z",
                "title": "非官方链接测试",
                "source_name": "X",
                "source_url": source_url,
            });
            assert!(matches!(validate_event(item), Err(AppError::BadRequest(_))), "accepted {source_url}");
        }
    }

    #[test]
    fn merge_official_computes_stable_compensation_and_average_interval() {
        let mut snap = Snapshot::empty();
        snap.as_of = "2026-11-30T19:00:00Z".parse().unwrap();
        let events: Vec<Event> = serde_json::from_value(json!([
            {
                "id": "agy-1", "platform": "antigravity", "type": "global",
                "at": "2026-11-21T00:00:00Z", "title": "首次全局重置",
                "source_name": "Varun Mohan (X)", "source_url": "https://x.com/_mohansolo/status/1"
            },
            {
                "id": "agy-2", "platform": "antigravity", "type": "global",
                "at": "2026-11-26T00:00:00Z", "title": "感恩节全局重置",
                "source_name": "Varun Mohan (X)", "source_url": "https://x.com/_mohansolo/status/2"
            },
            {
                "id": "claude-1", "platform": "claude", "type": "banked",
                "at": "2026-11-10T21:59:58Z", "title": "全额补偿重置卡",
                "source_name": "Claude Developers (X)", "source_url": "https://x.com/ClaudeDevs/status/3"
            }
        ])).unwrap();
        merge_official(&mut snap, events);
        let agy = snap.platforms.iter().find(|p| p.id == PlatformId::Antigravity).unwrap();
        assert!(agy.status == PlatformStatus::Stable);
        assert_eq!(agy.count_30d, 2);
        assert_eq!(agy.average_interval_days, Some(5.0));
        let claude = snap.platforms.iter().find(|p| p.id == PlatformId::Claude).unwrap();
        assert!(claude.status == PlatformStatus::Compensation);
        assert_eq!(claude.count_30d, 0);
    }
}
