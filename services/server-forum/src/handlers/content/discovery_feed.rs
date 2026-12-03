use super::{
    paging, runtime_protocols, PackRow, PACK_COLUMNS, PUBLIC_PACK_FILTER, PUBLIC_SCHEME_FILTER,
};
use crate::{
    auth::MaybeUser,
    discussion_images,
    error::{AppError, AppResult},
    models::{self, ListFilter, Reader},
    state::AppState,
};
use axum::{
    extract::{Query, State},
    http::HeaderMap,
    Json,
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{Postgres, QueryBuilder};
use std::collections::HashMap;

#[derive(Deserialize)]
pub(super) struct FeedQuery {
    tag: Option<String>,
    #[serde(default)]
    following: bool,
    page: Option<i64>,
    page_size: Option<i64>,
}

#[derive(Deserialize)]
struct IdeaCatalog {
    items: Vec<Value>,
}

async fn load_catalog(state: &AppState) -> AppResult<Vec<Value>> {
    // 目录由网页和资源机分发同一份产物；开发环境可以只启动论坛 API。
    let bytes = match tokio::fs::read(state.config.web_dir.join("ideas-catalog.json")).await {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(AppError::Internal(format!("读取创意目录失败: {error}"))),
    };
    let catalog: IdeaCatalog = serde_json::from_slice(&bytes)
        .map_err(|error| AppError::Internal(format!("创意目录格式错误: {error}")))?;
    Ok(catalog.items)
}

fn catalog_date(item: &Value) -> DateTime<Utc> {
    let value = item["date"].as_str().unwrap_or_default();
    DateTime::parse_from_rfc3339(value)
        .map(|date| date.to_utc())
        .ok()
        .or_else(|| {
            NaiveDate::parse_from_str(value, "%Y-%m-%d")
                .ok()
                .map(|date| date.and_time(chrono::NaiveTime::MIN).and_utc())
        })
        .unwrap_or(DateTime::<Utc>::UNIX_EPOCH)
}

pub(super) async fn list(
    State(state): State<AppState>,
    MaybeUser(user): MaybeUser,
    headers: HeaderMap,
    Query(request): Query<FeedQuery>,
) -> AppResult<Json<Value>> {
    let follower = if request.following {
        let user = user
            .as_ref()
            .ok_or_else(|| AppError::Unauthorized("请先登录".into()))?;
        if user.status == "banned" {
            return Err(AppError::Forbidden("账号已被封禁".into()));
        }
        Some(user.uid)
    } else {
        None
    };
    let tag = request.tag.filter(|tag| !tag.is_empty());
    let catalog = if tag.is_none() && follower.is_none() {
        load_catalog(&state).await?
    } else {
        Vec::new()
    };
    let catalog_dates: Vec<_> = catalog.iter().map(catalog_date).collect();
    let catalog_pack_slugs: Vec<_> = catalog
        .iter()
        .filter_map(|item| item["pack_slug"].as_str())
        .collect();
    let (page, size) = paging(request.page, request.page_size);
    let page = page.min(1000);
    let reader = Reader::from_user(user.as_ref());
    let topic_filter = ListFilter {
        active_only: true,
        reader,
        followed_by: follower,
        tag: tag.clone(),
        ..Default::default()
    };

    let mut query = QueryBuilder::<Postgres>::new(
        "WITH visible_packs AS (
        SELECT p.id, p.slug, p.topic_id, p.created_at FROM packs p WHERE ",
    );
    query
        .push(PUBLIC_PACK_FILTER)
        .push(
            " AND p.remix_of_pack_id IS NULL AND p.remix_of_author_uid IS NULL
            AND COALESCE((SELECT v.runtime_protocol FROM pack_versions v
                WHERE v.pack_id=p.id AND v.version=p.current_version), 1) = ANY(",
        )
        .push_bind(runtime_protocols(&headers))
        .push(")");
    if let Some(tag) = &tag {
        query.push(" AND ").push_bind(tag).push(" = ANY(p.tags)");
    }
    if let Some(uid) = follower {
        query
            .push(" AND EXISTS(SELECT 1 FROM user_follows f WHERE f.follower_uid=")
            .push_bind(uid)
            .push(" AND f.followed_uid=p.author_uid)")
            .push(" AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE b.blocker=")
            .push_bind(uid)
            .push(" AND b.blocked=p.author_uid)");
    }
    query.push(
        "), feed AS (
        SELECT 'topic'::text AS kind, t.id, t.created_at AS published_at
        FROM topics t JOIN categories c ON c.id=t.category_id",
    );
    models::push_filters(&mut query, &topic_filter);
    query.push(" AND c.section='ideas' AND c.kind<>'uncategorized'
        AND NOT EXISTS(SELECT 1 FROM categories child WHERE child.parent_id=c.id AND child.status='active')
        AND NOT EXISTS(SELECT 1 FROM visible_packs p WHERE p.topic_id=t.id)
        UNION ALL SELECT 'pack', p.id, p.created_at FROM visible_packs p WHERE NOT (p.slug = ANY(")
        .push_bind(catalog_pack_slugs).push("))");
    if tag.is_none() {
        query.push(" UNION ALL SELECT 'scheme', s.id, s.created_at FROM schemes s JOIN users u ON u.uid=s.author_uid WHERE ")
            .push(PUBLIC_SCHEME_FILTER);
        if let Some(uid) = follower {
            query
                .push(" AND EXISTS(SELECT 1 FROM user_follows f WHERE f.follower_uid=")
                .push_bind(uid)
                .push(" AND f.followed_uid=s.author_uid)")
                .push(" AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE b.blocker=")
                .push_bind(uid)
                .push(" AND b.blocked=s.author_uid)");
        }
    }
    query
        .push(" UNION ALL SELECT 'featured', item.id, item.published_at FROM unnest(")
        .push_bind(catalog_dates)
        .push(
            "::timestamptz[]) WITH ORDINALITY AS item(published_at, id)
        ) SELECT kind, id FROM feed ORDER BY published_at DESC, kind, id DESC LIMIT ",
        )
        .push_bind(size + 1)
        .push(" OFFSET ")
        .push_bind((page - 1) * size);

    // 分页选中的卡片与随后读取的内容使用同一份数据库快照。
    let mut tx = state.pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *tx)
        .await?;
    let mut selected: Vec<(String, i64)> = query.build_query_as().fetch_all(&mut *tx).await?;
    let has_more = selected.len() > size as usize && page < 1000;
    selected.truncate(size as usize);
    let ids = |kind: &str| {
        selected
            .iter()
            .filter(|item| item.0 == kind)
            .map(|item| item.1)
            .collect::<Vec<_>>()
    };
    let topic_rows = models::topic_rows_by_ids(&mut tx, &ids("topic")).await?;
    let packs: Vec<PackRow> = sqlx::query_as(&format!(
        "SELECT {PACK_COLUMNS} FROM packs p LEFT JOIN users u ON u.uid=p.author_uid WHERE p.id=ANY($1)"
    )).bind(ids("pack")).fetch_all(&mut *tx).await?;
    let schemes: Vec<(i64, Value)> = sqlx::query_as(
        "SELECT s.id, jsonb_build_object('id',s.id,'author',jsonb_build_object('uid',u.uid,'nickname',u.nickname),
         'title',s.title,'summary',s.summary,'created_at',s.created_at)
         FROM schemes s JOIN users u ON u.uid=s.author_uid WHERE s.id=ANY($1)"
    ).bind(ids("scheme")).fetch_all(&mut *tx).await?;
    tx.commit().await?;

    let uid = topic_filter.reader.uid;
    let mut topics: HashMap<_, _> = models::attach_tags(&state.pool, topic_rows, uid)
        .await?
        .into_iter()
        .map(|mut topic| {
            discussion_images::sign_topic(&state, &mut topic, uid);
            (topic.id, topic)
        })
        .collect();
    let mut packs: HashMap<_, _> = packs.into_iter().map(|row| (row.id, row)).collect();
    let mut schemes: HashMap<_, _> = schemes.into_iter().collect();
    let entries: Vec<Value> = selected
        .into_iter()
        .filter_map(|(kind, id)| match kind.as_str() {
            "topic" => topics
                .remove(&id)
                .map(|topic| json!({"type":"topic","topic":topic})),
            "pack" => packs
                .remove(&id)
                .map(|pack| json!({"type":"pack","pack":pack.json(&state)})),
            "scheme" => schemes
                .remove(&id)
                .map(|scheme| json!({"type":"scheme","scheme":scheme})),
            "featured" => catalog
                .get((id - 1) as usize)
                .map(|idea| json!({"type":"featured","item":idea})),
            _ => None,
        })
        .collect();
    Ok(Json(json!({"entries":entries, "has_more":has_more})))
}
