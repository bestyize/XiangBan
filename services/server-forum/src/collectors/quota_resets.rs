//! Collect vendor-confirmed reset announcements into the existing review queue.
use super::CollectedItem;
use crate::discover::reset_monitor::EVENT_KIND;
use chrono::{DateTime, Duration, Utc};
use reqwest::Client;
use serde::Deserialize;
use serde_json::{json, Value};

mod social;

pub const SOURCE: &str = "quota_resets";
const MAX_BODY: usize = 1024 * 1024;
const BACKFILL: &str = include_str!("../../editorial/quota-reset-announcements.json");

#[derive(Clone, Copy)]
struct Feed {
    platform: &'static str,
    name: &'static str,
    host: &'static str,
    path: &'static str,
}

const FEEDS: [Feed; 3] = [
    Feed { platform: "chatgpt", name: "OpenAI Status", host: "status.openai.com", path: "/api/v2/incidents.json" },
    Feed { platform: "claude", name: "Claude Status", host: "status.claude.com", path: "/api/v2/incidents.json" },
    Feed { platform: "antigravity", name: "Google Cloud Service Health", host: "status.cloud.google.com", path: "/incidents.json" },
];

#[derive(Deserialize)]
struct Incident {
    id: String,
    #[serde(alias = "external_desc")]
    name: String,
    #[serde(alias = "updates")]
    incident_updates: Vec<Update>,
    #[serde(default)]
    affected_products: Vec<Product>,
}

#[derive(Deserialize)]
struct Product { title: String }

#[derive(Deserialize)]
struct Update {
    #[serde(alias = "text")]
    body: String,
    #[serde(alias = "when")]
    created_at: DateTime<Utc>,
}

fn as_item(data: Value) -> CollectedItem {
    CollectedItem {
        kind: EVENT_KIND.into(),
        key: data["id"].as_str().unwrap_or_default().into(),
        source_name: data["source_name"].as_str().unwrap_or_default().into(),
        source_url: data["source_url"].as_str().unwrap_or_default().into(),
        sort_order: 0,
        published_at: None,
        data,
    }
}

pub fn is_reviewed_backfill(data: &Value) -> bool {
    // Approval belongs to the exact source-reviewed records checked into the release.
    serde_json::from_str::<Vec<Value>>(BACKFILL).is_ok_and(|items| items.contains(data))
}

async fn fetch(http: &Client, feed: Feed) -> Result<Vec<u8>, &'static str> {
    let endpoint = format!("https://{}{}", feed.host, feed.path);
    fetch_bytes(http, &endpoint).await
}

async fn fetch_bytes(http: &Client, endpoint: &str) -> Result<Vec<u8>, &'static str> {
    let mut response = http.get(endpoint).header("User-Agent", "XiangBan-QuotaReset/1.0 (+https://aireset.xiaban.xyz/)").timeout(std::time::Duration::from_secs(15))
        .send().await.map_err(|_| "连接超时或失败")?;
    if !response.status().is_success() || response.url().as_str() != endpoint {
        return Err("来源返回错误或重定向");
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "响应中断")? {
        if bytes.len().saturating_add(chunk.len()) > MAX_BODY {
            return Err("响应超过 1 MiB");
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn contains_any(text: &str, phrases: &[&str]) -> bool {
    phrases.iter().any(|phrase| text.contains(phrase))
}

fn event_type(text: &str) -> Option<&'static str> {
    let text = text.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
    if contains_any(&text, &["unexpected usage limit resets", "have not reset", "haven't reset", "will be reset", "will reset", "not issuing"]) {
        return None;
    }
    if contains_any(&text, &["banked reset", "reset credit", "reset card"])
        && contains_any(&text, &["we have added", "we've added", "we have granted", "we've granted", "we issued", "we added", "has been granted", "have been granted"])
    {
        return Some("banked");
    }
    let scope = ["for all users", "for all subscribers", "for everyone", "across all plans", "for all paid plans", "for all accounts", "global reset"];
    let reset = ["we have reset", "we've reset", "we reset", "we’ve reset", "limits have been reset", "quota has been reset"];
    let allowance = ["usage limit", "rate limit", "weekly limit", "weekly quota", "5-hour limit", "five-hour limit"];
    if !contains_any(&text, &["some users", "affected users"]) && contains_any(&text, &scope) && contains_any(&text, &reset) && contains_any(&text, &allowance) {
        return Some("global");
    }
    None
}

fn parse(feed: Feed, body: &[u8], now: DateTime<Utc>) -> Result<Vec<CollectedItem>, &'static str> {
    #[derive(Deserialize)]
    struct StatusPage { incidents: Vec<Incident> }
    let incidents: Vec<Incident> = if feed.platform == "antigravity" {
        serde_json::from_slice(body)
    } else {
        serde_json::from_slice::<StatusPage>(body).map(|page| page.incidents)
    }.map_err(|_| "来源数据格式变更")?;

    let mut items = Vec::new();
    for incident in incidents {
        if incident.id.is_empty() || incident.id.len() > 32 || !incident.id.bytes().all(|byte| byte.is_ascii_alphanumeric()) {
            continue;
        }
        if feed.platform == "antigravity" && !incident.affected_products.iter().any(|product| product.title.to_lowercase().contains("antigravity")) {
            continue;
        }
        let url = format!("https://{}/incidents/{}", feed.host, incident.id);
        for kind in ["global", "banked"] {
            let first = incident.incident_updates.iter().filter(|update| {
                update.created_at <= now && update.created_at >= now - Duration::days(45)
                    && (feed.platform != "chatgpt" || contains_any(&format!("{} {}", incident.name, update.body).to_lowercase(), &["codex", "chatgpt"]))
                    && event_type(&update.body) == Some(kind)
            }).min_by_key(|update| update.created_at);
            if let Some(update) = first {
                let key = format!("{}-{}-{kind}", feed.platform, incident.id.to_ascii_lowercase());
                let action = if kind == "global" { "官方状态页确认全局额度重置" } else { "官方状态页确认发放重置卡" };
                let product = match feed.platform { "chatgpt" => "ChatGPT / Codex", "claude" => "Claude", _ => "反重力企业版" };
                items.push(as_item(json!({
                    "id":key, "platform":feed.platform, "type":kind, "at":update.created_at,
                    "title":format!("{product} · {action}"),
                    "summary":"时间为厂商发布此条状态更新的时间。适用范围见官方事件原文。",
                    "scope":"以官方状态更新为准", "source_name":feed.name, "source_url":url,
                })));
            }
        }
    }
    Ok(items)
}

pub fn can_auto_publish(data: &Value) -> bool {
    is_reviewed_backfill(data) || social::is_verified_social(data)
}

pub async fn collect(pool: &sqlx::PgPool, http: &Client) -> Result<Vec<CollectedItem>, String> {
    let now = Utc::now();
    let mut items: Vec<_> = serde_json::from_str::<Vec<Value>>(BACKFILL)
        .map_err(|_| "首批官方公告格式错误")?.into_iter()
        .filter(|item| item["at"].as_str().and_then(|stamp| stamp.parse::<DateTime<Utc>>().ok()).is_some_and(|at| at <= now))
        .map(as_item).collect();
    let mut available = false;
    for feed in FEEDS {
        let fetched = match fetch(http, feed).await {
            Ok(body) => parse(feed, &body, now),
            Err(error) => Err(error),
        };
        match fetched {
            Ok(found) => { available = true; items.extend(found); }
            Err(error) => tracing::warn!(source = feed.name, error, "重置监控来源暂不可用"),
        }
    }
    match social::collect(pool, http, now, &items).await {
        Ok(social) => { available = true; items.extend(social); }
        Err(error) => tracing::warn!(error, "公开重置公告采集暂不可用"),
    }
    if available { Ok(items) } else { Err("重置公告来源均不可用，稍后重试".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_confirmed_grants_without_treating_outages_as_resets() {
        assert_eq!(event_type("We have reset weekly usage limits for all paid plans."), Some("global"));
        assert_eq!(event_type("We have granted one banked reset to eligible Business users."), Some("banked"));
        assert_eq!(event_type("Some users are experiencing unexpected usage limit resets."), None);
        assert_eq!(event_type("We will reset rate limits for all subscribers later."), None);
        assert_eq!(event_type("The rate limit regularly resets for everyone every five hours."), None);
        assert_eq!(event_type("We have reset weekly usage limits for all affected users."), None);
    }

    #[test]
    fn selects_first_confirmed_update_and_keeps_official_evidence() {
        let now = "2026-11-30T00:00:00Z".parse().unwrap();
        let bytes = serde_json::to_vec(&json!({"incidents":[{
            "id":"ABc42", "name":"Codex limits", "incident_updates":[
                {"body":"We have reset weekly usage limits for all paid plans.","created_at":"2026-11-29T18:00:00Z"},
                {"body":"We have reset weekly usage limits for all paid plans.","created_at":"2026-11-29T17:00:00Z"}
            ]}
        ]})).unwrap();
        let items = parse(FEEDS[0], &bytes, now).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].key, "chatgpt-abc42-global");
        assert_eq!(items[0].source_url, "https://status.openai.com/incidents/ABc42");
        assert_eq!(items[0].data["at"], "2026-11-29T17:00:00Z");
    }

    #[test]
    fn initial_announcements_are_valid_single_events() {
        for mut data in serde_json::from_str::<Vec<Value>>(BACKFILL).unwrap() {
            assert!(is_reviewed_backfill(&data));
            assert!(crate::discover::reset_monitor::validate_event(data.clone()).is_ok());
            data["title"] = json!("未审核标题");
            assert!(!is_reviewed_backfill(&data));
        }
    }
}
