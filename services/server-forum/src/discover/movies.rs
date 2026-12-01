use super::{clean, Check};
use crate::{
    auth::MaybeUser,
    error::{AppError, AppResult},
    handlers::discover::PageQuery,
    models::Page,
    state::AppState,
    taxonomy::MOVIE_BOARD,
};
use axum::{extract::{Query, State}, Json};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::PgPool;

pub const KIND: &str = "movie";
const SEED_MIGRATION: &str = "toolbox-movies-v1";

#[derive(Deserialize, Serialize)]
pub struct Movie {
    title: String,
    cat: MovieCategory,
    tag: String,
    tone: MovieTone,
    domain: String,
    glyph: String,
    summary: String,
    url: String,
}

#[derive(Deserialize, Serialize)]
enum MovieCategory {
    #[serde(rename = "公版经典")]
    PublicDomain,
    #[serde(rename = "正版导航")]
    Official,
    #[serde(rename = "社区片单")]
    Community,
    #[serde(rename = "播放工具")]
    Player,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum MovieTone {
    Ok,
    Muted,
}

impl Check for Movie {
    fn check(&mut self) -> AppResult<()> {
        self.title = clean(&self.title, "标题", 80, true)?;
        self.tag = clean(&self.tag, "状态标签", 20, true)?;
        self.domain = clean(&self.domain, "来源域名", 120, true)?;
        self.glyph = clean(&self.glyph, "图标字形", 3, true)?;
        self.summary = clean(&self.summary, "简介", 200, true)?;
        self.url = clean(&self.url, "来源地址", 500, true)?;

        let url = Url::parse(&self.url).map_err(|_| invalid_url())?;
        let display = Url::parse(&format!("https://{}", self.domain)).map_err(|_| invalid_url())?;
        if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some()
            || !display.username().is_empty() || display.password().is_some()
            || self.domain.contains(char::is_whitespace)
            || display.query().is_some() || display.fragment().is_some()
            || host(&url).is_none() || host(&url) != host(&display)
        {
            return Err(invalid_url());
        }
        self.url = url.into();
        Ok(())
    }
}

fn host(url: &Url) -> Option<&str> {
    url.domain().map(|domain| domain.strip_prefix("www.").unwrap_or(domain))
}

fn invalid_url() -> AppError {
    AppError::BadRequest("影视来源地址须为与展示域名一致的 HTTPS 官方或授权入口".into())
}

#[derive(Deserialize)]
struct Seed {
    key: String,
    #[serde(flatten)]
    movie: Movie,
}

pub async fn seed(pool: &PgPool) -> AppResult<()> {
    let mut tx = pool.begin().await?;
    let added = sqlx::query("INSERT INTO data_migrations(name) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(SEED_MIGRATION)
        .execute(&mut *tx)
        .await?;
    if added.rows_affected() == 0 {
        return Ok(());
    }
    let seeds: Vec<Seed> = serde_json::from_str(include_str!("../../editorial/movies.json"))
        .map_err(|e| AppError::Internal(format!("影视种子格式错误：{e}")))?;
    for (order, Seed { key, mut movie }) in seeds.into_iter().enumerate() {
        movie.check().map_err(|e| AppError::Internal(format!("影视种子 {key} 无效：{e}")))?;
        sqlx::query(
            "INSERT INTO discover_items(kind, key, sort_order, data)
             VALUES ($1, $2, $3, $4) ON CONFLICT (kind, key) DO NOTHING",
        )
        .bind(KIND)
        .bind(key)
        .bind(order as i32)
        .bind(sqlx::types::Json(movie))
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// The public directory exposes topic cards only for public, normally visible posts.
/// A community card links to the existing topic detail, which retains its own access checks.
pub async fn list(
    State(state): State<AppState>,
    MaybeUser(user): MaybeUser,
    Query(q): Query<PageQuery>,
) -> AppResult<Json<Page<Value>>> {
    let page = q.page.unwrap_or(1).clamp(1, 10_000);
    let page_size = q.page_size.unwrap_or(30).clamp(1, 50);
    let site_url = Url::parse(&state.config.public_url).ok();
    let site_domain = site_url.as_ref().and_then(Url::host_str).unwrap_or("chat.xiangban.xyz");
    let (items, total): (sqlx::types::Json<Vec<Value>>, i64) = sqlx::query_as(
        "WITH entries AS (
             SELECT 0 AS source_order, 0 AS sort_order, t.created_at AS published_at,
                    t.id AS topic_id, 'topic:' || t.id AS key,
                    jsonb_build_object('title', COALESCE(NULLIF(t.title, ''), left(t.excerpt, 80)),
                        'cat', '社区片单', 'tag', '社区荐片', 'tone', 'muted', 'glyph', '影',
                        'domain', $3::text, 'summary', t.excerpt, 'url', '/t/' || t.id, 'topic_id', t.id) AS data
             FROM topics t
             JOIN categories c ON c.id = t.category_id
             JOIN categories parent ON parent.id = c.parent_id
             WHERE c.slug = $1 AND c.status = 'active' AND parent.status = 'active'
                   AND t.status = 'normal' AND t.min_read_level = 0 AND t.visible_in_active_lists
                   AND NOT EXISTS (SELECT 1 FROM content_discussions d WHERE d.topic_id=t.id AND d.managed)
                   AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker=$4 AND b.blocked=t.author_uid)
                   AND COALESCE((SELECT q.status FROM moderation_queue q
                                 WHERE q.target_type='topic' AND q.target_id=t.id ORDER BY q.id DESC LIMIT 1),
                                'approved') = 'approved'
             UNION ALL
             SELECT 1, sort_order, published_at, NULL::bigint, key, data
             FROM discover_items WHERE kind = $2 AND status = 'published' AND published_at <= now()
         ), page AS (
             SELECT * FROM entries
             ORDER BY source_order, sort_order, published_at DESC, topic_id DESC, key
             OFFSET $5 LIMIT $6
         )
         SELECT COALESCE(jsonb_agg(data || jsonb_build_object('key', key)
                   ORDER BY source_order, sort_order, published_at DESC, topic_id DESC, key), '[]'::jsonb),
                (SELECT count(*) FROM entries)
         FROM page",
    )
    .bind(MOVIE_BOARD)
    .bind(KIND)
    .bind(site_domain)
    .bind(user.as_ref().map(|u| u.uid))
    .bind((page - 1) * page_size)
    .bind(page_size)
    .fetch_one(&state.pool)
    .await?;
    Ok(Json(Page { items: items.0, page, page_size, total }))
}

#[cfg(test)]
mod tests {
    use crate::discover;
    use serde_json::{json, Value};

    #[test]
    fn validates_movie_categories_and_official_destination() {
        let seeds: Vec<Value> = serde_json::from_str(include_str!("../../editorial/movies.json")).unwrap();
        assert_eq!(seeds.len(), 8);
        for item in &seeds {
            assert!(discover::validate("movie", item.clone()).is_ok(), "{item}");
        }
        let seed = &seeds[0];
        for (field, invalid) in [
            ("cat", json!("其他")),
            ("tone", json!("blue")),
            ("glyph", json!("ABCD")),
            ("url", json!("javascript:alert(1)")),
            ("url", json!("http://studio.blender.org/films/")),
            ("url", json!("https://someone@studio.blender.org/films/")),
            ("url", json!("https://not-blender.example/films/")),
            ("domain", json!("studio.blender.org?redirect=unrelated")),
        ] {
            let mut invalid_item = seed.clone();
            invalid_item[field] = invalid;
            assert!(discover::validate("movie", invalid_item).is_err(), "{field}");
        }
    }
}
