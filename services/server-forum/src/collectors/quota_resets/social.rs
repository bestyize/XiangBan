//! Discovery feeds supply candidate URLs only. Re-read the original public post
//! via the X embed relay before publishing our own factual summary.
use super::{as_item, contains_any, fetch_bytes, CollectedItem};
use chrono::{DateTime, Duration, Utc};
use reqwest::{Client, Url};
use serde_json::{json, Value};
use sqlx::PgPool;
use std::collections::HashSet;

const CATALOG: &str = "https://claude-reset.org/data/resets.json";
const ANTI: &str = "https://resetwhen.com/api/resets";

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
struct Candidate {
    platform: &'static str,
    handle: &'static str,
    id: String,
    at: DateTime<Utc>,
}

impl Candidate {
    fn url(&self) -> String {
        format!("https://x.com/{}/status/{}", self.handle, self.id)
    }
    fn key(&self) -> String {
        format!("{}-x-{}", self.platform, self.id)
    }
}

fn official_post(platform: &'static str, raw: &str) -> Option<Candidate> {
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || !matches!(url.host_str(), Some("x.com" | "twitter.com"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return None;
    }
    let handle = match platform {
        "chatgpt" => "thsottiaux",
        "claude" => "ClaudeDevs",
        "antigravity" => "_mohansolo",
        _ => return None,
    };
    let mut segments = url.path_segments()?;
    if !segments.next()?.eq_ignore_ascii_case(handle) || segments.next()? != "status" {
        return None;
    }
    let id = segments.next()?;
    if segments.next().is_some()
        || !(16..=20).contains(&id.len())
        || !id.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let snowflake = id.parse::<u64>().ok()?;
    let at =
        DateTime::from_timestamp_millis(i64::try_from(snowflake >> 22).ok()? + 1_288_834_974_657)?;
    Some(Candidate {
        platform,
        handle,
        id: id.into(),
        at,
    })
}

fn from_catalog(
    body: &[u8],
    antigravity: bool,
    now: DateTime<Utc>,
) -> Result<Vec<Candidate>, &'static str> {
    let root: Value = serde_json::from_slice(body).map_err(|_| "公开发现源格式变更")?;
    let mut out = Vec::new();
    let mut add = |platform, rows: &[Value], url_field: &str| {
        out.extend(rows.iter().filter_map(|row| {
            // Discovery classifications are hints, never publication authority.
            if antigravity
                && !matches!(
                    row["eventType"].as_str(),
                    Some("full_reset" | "limit_change")
                )
            {
                return None;
            }
            if !antigravity && row["kind"].as_str() != Some("reset") {
                return None;
            }
            let p = official_post(platform, row[url_field].as_str()?)?;
            (p.at <= now && p.at >= now - Duration::days(45)).then_some(p)
        }));
    };
    if antigravity {
        add(
            "antigravity",
            root["events"]
                .as_array()
                .ok_or("Antigravity 缺少事件列表")?,
            "sourceUrl",
        );
    } else {
        add(
            "chatgpt",
            root["providers"]["codex"]["events"]
                .as_array()
                .ok_or("Codex 缺少事件列表")?,
            "url",
        );
        add(
            "claude",
            root["providers"]["claude"]["events"]
                .as_array()
                .ok_or("Claude 缺少事件列表")?,
            "url",
        );
    }
    Ok(out)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Signal {
    Banked,
    Global,
    Gemini,
    GeminiArgon,
}

fn classify(platform: &str, text: &str) -> Option<Signal> {
    let raw = text.to_lowercase().replace('’', "'");
    let text = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let first = text
        .split_once(". ")
        .map_or(text.as_str(), |(first, _)| first);
    if contains_any(
        first,
        &[
            "not reset",
            "haven't reset",
            "hasn't reset",
            "will reset",
            "we'll reset",
            "reset tomorrow",
            "reset later",
            "coming soon",
            "plan to reset",
            "going to reset",
            "didn't reset",
            "might reset",
            "not issuing",
            "request a reset",
            "remember to use",
            "don't forget",
        ],
    ) {
        return None;
    }
    match platform {
        "chatgpt"
            if (first.contains("banked reset") || first.contains("reset credit"))
                && contains_any(
                    &text,
                    &[
                        "has been activated",
                        "is online",
                        "is now available",
                        "we issued",
                        "we've added",
                    ],
                ) =>
        {
            Some(Signal::Banked)
        }
        "chatgpt"
            if contains_any(
                first,
                &[
                    "codex usage limits have been reset",
                    "we have reset the usage limits for everyone in codex",
                    "reset is done",
                    "took a while longer to propagate, but all done",
                ],
            ) =>
        {
            Some(Signal::Global)
        }
        "antigravity"
            if contains_any(
                first,
                &[
                    "resetting",
                    "reset everyone",
                    "we reset",
                    "we've reset",
                    "quota has been reset",
                ],
            ) && contains_any(first, &["all antigravity users", "all users", "everyone"])
                && first.contains("quota") =>
        {
            if first.contains("all models") {
                Some(Signal::Global)
            } else if first.contains("gemini") && first.contains("argon") {
                Some(Signal::GeminiArgon)
            } else if first.contains("gemini") {
                Some(Signal::Gemini)
            } else {
                None
            }
        }
        "claude"
            if contains_any(
                &text,
                &[
                    "we've given",
                    "we have given",
                    "we've added",
                    "we've granted",
                    "we issued",
                ],
            ) && contains_any(&text, &["free full reset", "banked reset", "reset card"]) =>
        {
            Some(Signal::Banked)
        }
        "claude"
            if contains_any(
                first,
                &["we have reset", "we've reset", "limits have been reset"],
            ) && contains_any(first, &["all users", "all subscribers", "everyone"])
                && contains_any(
                    first,
                    &[
                        "usage limit",
                        "weekly limit",
                        "5-hour",
                        "5 hour",
                        "rate limit",
                    ],
                ) =>
        {
            Some(Signal::Global)
        }
        _ => None,
    }
}

fn from_post(p: &Candidate, value: &Value) -> Option<CollectedItem> {
    let post = value.get("tweet")?;
    if post["id"].as_str()? != p.id
        || !post["author"]["screen_name"]
            .as_str()?
            .eq_ignore_ascii_case(p.handle)
        || post["created_timestamp"].as_i64()? != p.at.timestamp()
    {
        return None;
    }
    let signal = classify(p.platform, post["text"].as_str()?)?;
    let (label, scope, en_label, scope_en) = match signal {
        Signal::Banked => (
            "官方宣布发放手动重置卡",
            "适用套餐与有效期以原帖为准",
            "Manual reset credit announced",
            "See the official post for eligible plans and expiration",
        ),
        Signal::Global if p.platform == "antigravity" => (
            "官方宣布所有用户、全部模型重置",
            "Antigravity 全用户、全模型",
            "Quota reset for all users across all models",
            "All Antigravity users and all model groups",
        ),
        Signal::Global => (
            "官方确认额外额度重置",
            "适用范围以原帖为准；个人到账以用量页为准",
            "Additional quota reset confirmed",
            "See the original post for scope and your usage page for availability",
        ),
        Signal::Gemini => (
            "官方宣布重置 Gemini 模型组额度",
            "所有 Antigravity 用户，仅 Gemini 模型组，不含 Claude / GPT",
            "Gemini model quotas reset for all users",
            "Antigravity Gemini pool only; excludes Claude / GPT",
        ),
        Signal::GeminiArgon => (
            "官方宣布重置 Gemini 和 Argon 额度",
            "所有 Antigravity 用户的 Gemini 和 Argon 额度",
            "Gemini and Argon quotas reset for all users",
            "Antigravity Gemini and Argon quotas",
        ),
    };
    let product = match p.platform {
        "chatgpt" => "Codex",
        "claude" => "Claude",
        _ => "Antigravity",
    };
    Some(as_item(json!({
        "id":p.key(), "platform":p.platform, "type":if signal == Signal::Banked {"banked"} else {"global"},
        "at": DateTime::<Utc>::from_timestamp(p.at.timestamp(), 0)?, "title":format!("{product} · {label}"),
        "title_en":format!("{product} · {en_label}"), "scope":scope, "scope_en":scope_en,
        "summary":"时间为官方原帖发布时间，不代表个人额度到账时间。",
        "source_name":format!("@{} (X)", p.handle), "source_url":p.url(),
    })))
}

// Only internal collection results can reach the automatic publication branch.
// Validate the entire provenance shape again at that boundary.
pub(super) fn is_verified_social(data: &Value) -> bool {
    let platform = match data["platform"].as_str() {
        Some("chatgpt") => "chatgpt",
        Some("claude") => "claude",
        Some("antigravity") => "antigravity",
        _ => return false,
    };
    data["source_url"]
        .as_str()
        .and_then(|url| official_post(platform, url))
        .is_some_and(|p| {
            data["id"].as_str() == Some(p.key().as_str())
                && data["source_name"].as_str() == Some(format!("@{} (X)", p.handle).as_str())
                && matches!(data["type"].as_str(), Some("global" | "banked"))
                && data["at"]
                    .as_str()
                    .and_then(|at| at.parse::<DateTime<Utc>>().ok())
                    .is_some_and(|at| at.timestamp() == p.at.timestamp())
        })
}

pub(super) async fn collect(
    pool: &PgPool,
    http: &Client,
    now: DateTime<Utc>,
    known: &[CollectedItem],
) -> Result<Vec<CollectedItem>, &'static str> {
    let (catalog, anti) = tokio::join!(fetch_bytes(http, CATALOG), fetch_bytes(http, ANTI));
    let mut candidates = Vec::new();
    let mut reachable = false;
    for (name, body, anti) in [("Claude Reset", catalog, false), ("ResetWhen", anti, true)] {
        match body.and_then(|raw| from_catalog(&raw, anti, now)) {
            Ok(found) => {
                reachable = true;
                candidates.extend(found);
            }
            Err(error) => tracing::warn!(source = name, error, "重置候选源暂不可用"),
        }
    }
    if !reachable {
        return Err("公开重置候选源均不可用");
    }
    let prior: Vec<String> = sqlx::query_scalar(
        "SELECT data->>'source_url' FROM discover_items WHERE kind=$1 AND data->>'source_url' IS NOT NULL
         UNION SELECT source_url FROM discover_drafts WHERE kind=$1 AND source_url IS NOT NULL"
    ).bind(crate::discover::reset_monitor::EVENT_KIND).fetch_all(pool).await.map_err(|_| "读取历史重置记录失败")?;
    let ids = |url: &str| {
        Url::parse(url)
            .ok()
            .filter(|u| matches!(u.host_str(), Some("x.com" | "twitter.com")))
            .and_then(|u| u.path_segments()?.last().map(str::to_owned))
    };
    let mut seen: HashSet<String> = prior
        .iter()
        .map(String::as_str)
        .chain(known.iter().map(|i| i.source_url.as_str()))
        .filter_map(ids)
        .collect();
    candidates.sort_by_key(|p| std::cmp::Reverse(p.at));
    let mut jobs = tokio::task::JoinSet::new();
    for p in candidates
        .into_iter()
        .filter(|p| seen.insert(p.id.clone()))
        .take(12)
    {
        let http = http.clone();
        jobs.spawn(async move {
            let url = format!("https://api.fxtwitter.com/{}/status/{}", p.handle, p.id);
            let bytes = fetch_bytes(&http, &url).await.ok()?;
            let data: Value = serde_json::from_slice(&bytes).ok()?;
            from_post(&p, &data)
        });
    }
    let mut items = Vec::new();
    while let Some(result) = jobs.join_next().await {
        if let Ok(Some(item)) = result {
            items.push(item);
        }
    }
    items.sort_by(|a, b| a.key.cmp(&b.key));
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn treats_only_reported_scope_as_confirmed() {
        assert_eq!(
            classify("antigravity", "Resetting Gemini quota on AGY for all users"),
            Some(Signal::Gemini)
        );
        assert_eq!(
            classify(
                "antigravity",
                "One more thing… We’re resetting quota for everyone across all models!"
            ),
            Some(Signal::Global)
        );
        assert_eq!(
            classify(
                "chatgpt",
                "Took a while longer to propagate, but all done. Tomorrow, we reset again."
            ),
            Some(Signal::Global)
        );
        assert_eq!(
            classify("chatgpt", "Global reset tomorrow around 4pm PST."),
            None
        );
        assert_eq!(
            classify("chatgpt", "Banked reset is online"),
            Some(Signal::Banked)
        );
        assert_eq!(
            classify("claude", "We've given all Pro users one free full reset"),
            Some(Signal::Banked)
        );
        assert_eq!(
            classify("antigravity", "We will reset all users' quota tomorrow."),
            None
        );
        assert_eq!(
            classify(
                "antigravity",
                "Some users are experiencing unexpected usage limit resets."
            ),
            None
        );
    }
    #[test]
    fn validates_author_then_builds_event_using_original_post_time() {
        let url = "https://x.com/_mohansolo/status/2127648858826223888?s=20";
        let p = official_post("antigravity", url).unwrap();
        assert!(official_post("chatgpt", url).is_none());
        assert!(official_post(
            "antigravity",
            "https://evil.test/_mohansolo/status/2127648858826223888"
        )
        .is_none());
        let mut envelope = json!({"tweet":{"id":p.id,"author":{"screen_name":"_mohansolo"},"created_timestamp":p.at.timestamp(),"text":"Resetting Gemini quota on AGY for all users"}});
        let item = from_post(&p, &envelope).unwrap();
        assert!(is_verified_social(&item.data));
        assert!(crate::discover::reset_monitor::validate_event(item.data).is_ok());
        envelope["tweet"]["author"]["screen_name"] = json!("other");
        assert!(from_post(&p, &envelope).is_none());
    }
}
