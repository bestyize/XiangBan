//! 社区内容层接口：内容包（浏览、下载、发布、版本）、方案、项目、周刊、分享，以及后台审核与资源机回调。
//!
//! 文件本体不经过本服务：下载返回资源机的签名地址，上传由客户端拿凭证直传资源机，
//! 资源机校验哈希后回调 `/api/internal/pack-uploaded`，发布内容包时只认已确认的上传。

use crate::{
    auth::{AuthUser, MaybeUser},
    content::{self, UploadClaims},
    error::{AppError, AppResult},
    handlers::admin::{audit, AuthAdmin},
    markdown,
    models::Page,
    state::AppState,
};
use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::{get, post, put},
    Json, Router,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

mod discovery_feed;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/discover/feed", get(discovery_feed::list))
        .route("/packs", get(list_packs).post(create_pack))
        .route("/packs/upload-ticket", post(upload_ticket))
        .route("/packs/upload-status", get(upload_status))
        .route("/packs/{id}", get(get_pack).delete(delete_own_pack))
        .route("/packs/{id}/download", get(download))
        .route("/packs/{id}/applied", post(applied))
        .route("/packs/{id}/versions", post(add_version))
        .route("/packs/{id}/remove", post(remove_own_pack))
        .route("/me/packs", get(my_packs))
        .route("/schemes", get(list_schemes).post(create_scheme))
        .route("/schemes/{id}", get(get_scheme))
        .route("/schemes/{id}/remove", post(remove_own_scheme))
        .route("/me/schemes", get(my_schemes))
        .route("/projects", get(list_projects))
        .route("/projects/{slug}", get(get_project))
        .route("/weekly", get(list_weekly))
        .route("/weekly/{week}", get(get_weekly))
        .route("/share/{kind}/{id}", get(share))
        .route("/internal/pack-uploaded", post(pack_uploaded))
}

pub fn admin_routes() -> Router<AppState> {
    Router::new()
        .route("/packs", get(admin_list_packs).post(admin_create_pack))
        .route("/packs/{id}/review", post(admin_review_pack))
        .route("/packs/{id}/network", post(admin_set_network))
        .route("/packs/{id}/featured", post(admin_set_featured))
        .route("/packs/{id}/mirrors", post(admin_add_mirror))
        .route("/schemes", post(admin_create_scheme))
        .route("/projects", get(admin_list_projects))
        .route("/projects/{slug}", put(admin_put_project))
        .route("/weekly", get(admin_list_weekly))
        .route("/weekly/{week}", put(admin_put_weekly))
}

fn require_resource(state: &AppState) -> AppResult<&str> {
    state
        .config
        .resource_base_url
        .as_deref()
        .ok_or_else(|| AppError::ServiceUnavailable("资源服务器尚未接入".into()))
}

#[derive(Deserialize)]
pub struct ListQuery {
    kind: Option<String>,
    q: Option<String>,
    tag: Option<String>,
    author: Option<Uuid>,
    #[serde(default)]
    following: bool,
    /// `new`（默认）或 `hot`。
    sort: Option<String>,
    /// 只列出改编自这个作品的作品；不传时主列表不含任何改编作品。
    remix_of: Option<i64>,
    /// `true` 时只列出被编辑精选的作品，按精选时间倒序（覆盖 `sort`）；不传或 `false` 不过滤。
    featured: Option<bool>,
    page: Option<i64>,
    page_size: Option<i64>,
}

fn paging(page: Option<i64>, size: Option<i64>) -> (i64, i64) {
    (page.unwrap_or(1).max(1), size.unwrap_or(20).clamp(1, 50))
}

/// 搜索词里的通配符按字面匹配。
fn like_pattern(q: &str) -> String {
    let escaped: String = q.chars().flat_map(|c| if matches!(c, '%' | '_' | '\\') { vec!['\\', c] } else { vec![c] }).collect();
    format!("%{escaped}%")
}

const PACK_COLUMNS: &str = "p.id, p.kind, p.slug, p.title, p.summary, p.tags, p.author_uid, u.nickname AS author_name,
    p.trust_level, p.status, p.current_version, p.cover_key, p.apply_count, p.view_count, p.topic_id, p.created_at, p.updated_at,
    COALESCE((SELECT t.like_count FROM topics t WHERE t.id=p.topic_id AND t.status='normal' AND t.min_read_level=0),0) AS like_count,
    COALESCE((SELECT t.reply_count FROM topics t WHERE t.id=p.topic_id AND t.status='normal' AND t.min_read_level=0),0) AS reply_count,
    COALESCE((SELECT v.runtime_protocol FROM pack_versions v WHERE v.pack_id=p.id AND v.version=p.current_version),1)::smallint AS runtime_protocol,
    (p.kind IN ('wallpaper','effect','widget','pet') AND EXISTS(SELECT 1 FROM pack_versions v
        WHERE v.pack_id=p.id AND v.version=p.current_version AND v.manifest->'schemaVersion'='3'::jsonb)) AS desktop_resource,
    p.allow_remix, p.remix_of_pack_id, p.remix_of_version, p.remix_of_author_uid,
    (SELECT ra.nickname FROM users ra WHERE ra.uid=p.remix_of_author_uid) AS remix_author_name,
    (SELECT count(*) FROM packs r WHERE r.remix_of_pack_id=p.id AND r.status='published') AS remix_count,
    p.network_disabled, p.featured_at";

#[derive(sqlx::FromRow)]
struct PackRow {
    id: i64,
    kind: String,
    slug: String,
    title: String,
    summary: String,
    tags: Vec<String>,
    author_uid: Option<Uuid>,
    author_name: Option<String>,
    trust_level: i16,
    status: String,
    current_version: i32,
    cover_key: Option<String>,
    apply_count: i64,
    view_count: i64,
    topic_id: Option<i64>,
    like_count: i32,
    reply_count: i32,
    runtime_protocol: i16,
    desktop_resource: bool,
    allow_remix: bool,
    remix_of_pack_id: Option<i64>,
    remix_of_version: Option<i32>,
    remix_of_author_uid: Option<Uuid>,
    remix_author_name: Option<String>,
    remix_count: i64,
    network_disabled: bool,
    featured_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

impl PackRow {
    fn one_click(&self) -> bool {
        !self.desktop_resource && content::one_click_allowed(&self.kind, self.trust_level, &self.status)
    }

    fn json(&self, state: &AppState) -> Value {
        // 改编关系：原作品被删后 pack_id 为空，但原作者仍保留署名。
        let remix_of = (self.remix_of_pack_id.is_some() || self.remix_of_author_uid.is_some()).then(|| {
            json!({
                "pack_id": self.remix_of_pack_id,
                "version": self.remix_of_version,
                "author": self.remix_of_author_uid.map(|uid| json!({ "uid": uid, "nickname": self.remix_author_name })),
            })
        });
        json!({
            "id": self.id,
            "kind": self.kind,
            "slug": self.slug,
            "title": self.title,
            "summary": self.summary,
            "tags": self.tags,
            "author": self.author_uid.map(|uid| json!({ "uid": uid, "nickname": self.author_name })),
            "trust_level": self.trust_level,
            "status": self.status,
            "version": self.current_version,
            "cover_url": cover_url(state, self.cover_key.as_deref()),
            "apply_count": self.apply_count,
            "view_count": self.view_count,
            "topic_id": self.topic_id,
            "like_count": self.like_count,
            "reply_count": self.reply_count,
            "one_click": self.one_click(),
            "desktop_resource": self.desktop_resource,
            "pure_data": content::is_pure_data(&self.kind),
            "runtime_protocol": self.runtime_protocol,
            "allow_remix": self.allow_remix,
            "remix_of": remix_of,
            "remix_count": self.remix_count,
            "network_disabled": self.network_disabled,
            "featured": self.featured_at.is_some(),
            "featured_at": self.featured_at,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        })
    }
}

/// 封面是公开的静态图，不签名；资源机未接入时不返回地址。
fn cover_url(state: &AppState, key: Option<&str>) -> Option<String> {
    let base = state.config.resource_base_url.as_deref()?;
    Some(format!("{base}/{}", key?))
}

/// 客户端支持的运行时协议：请求头 `X-Xiaoban-Runtime`（如 `1,2`），没有或读不出来时按 1。
fn runtime_protocols(headers: &HeaderMap) -> Vec<i16> {
    let parsed: Vec<i16> = headers
        .get("x-xiaoban-runtime")
        .and_then(|v| v.to_str().ok())
        .map(|raw| raw.split(',').filter_map(|p| p.trim().parse::<i16>().ok()).collect())
        .unwrap_or_default();
    if parsed.is_empty() { vec![1] } else { parsed }
}

const PUBLIC_PACK_FILTER: &str = "p.status = 'published'
    AND NOT EXISTS(SELECT 1 FROM users a WHERE a.uid=p.author_uid AND a.status='banned')
    AND (p.topic_id IS NULL OR EXISTS(SELECT 1 FROM topics t WHERE t.id=p.topic_id AND t.status='normal' AND t.min_read_level=0))";

const PUBLIC_SCHEME_FILTER: &str = "s.status='published' AND u.status<>'banned'";

async fn list_packs(
    State(state): State<AppState>,
    MaybeUser(user): MaybeUser,
    headers: HeaderMap,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Page<Value>>> {
    let protocols = runtime_protocols(&headers);
    let follower = if q.following {
        Some(user.as_ref().ok_or_else(|| AppError::Unauthorized("请先登录".into()))?.uid)
    } else { None };
    let (page, size) = paging(q.page, q.page_size);
    if let Some(kind) = &q.kind {
        if !content::is_known_kind(kind) {
            return Err(AppError::BadRequest("未知的内容类型".into()));
        }
    }
    let pattern = q.q.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(like_pattern);
    let featured = q.featured == Some(true);
    let order = if featured {
        "p.featured_at DESC, p.id DESC"
    } else if q.sort.as_deref() == Some("hot") { "p.apply_count DESC, p.id DESC" } else { "p.updated_at DESC, p.id DESC" };
    let filter = format!("{PUBLIC_PACK_FILTER}
        AND ($1::text IS NULL OR p.kind = $1)
        AND ($2::text IS NULL OR p.title ILIKE $2 OR p.summary ILIKE $2)
        AND ($3::text IS NULL OR $3 = ANY(p.tags))
        AND ($4::uuid IS NULL OR p.author_uid = $4)
        AND ($5::uuid IS NULL OR (EXISTS(SELECT 1 FROM user_follows f WHERE f.follower_uid=$5 AND f.followed_uid=p.author_uid)
            AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE b.blocker=$5 AND b.blocked=p.author_uid)))
        AND ($6::bigint IS NULL OR p.remix_of_pack_id = $6)
        AND ($6::bigint IS NOT NULL OR (p.remix_of_pack_id IS NULL AND p.remix_of_author_uid IS NULL))
        AND COALESCE((SELECT v.runtime_protocol FROM pack_versions v WHERE v.pack_id=p.id AND v.version=p.current_version),1) = ANY($7::smallint[])
        AND (NOT $8::bool OR p.featured_at IS NOT NULL)");
    let (total,): (i64,) = sqlx::query_as(&format!("SELECT count(*) FROM packs p WHERE {filter}"))
        .bind(&q.kind)
        .bind(&pattern)
        .bind(&q.tag)
        .bind(q.author)
        .bind(follower)
        .bind(q.remix_of)
        .bind(&protocols)
        .bind(featured)
        .fetch_one(&state.pool)
        .await?;
    let rows: Vec<PackRow> = sqlx::query_as(&format!(
        "SELECT {PACK_COLUMNS} FROM packs p LEFT JOIN users u ON u.uid = p.author_uid
         WHERE {filter} ORDER BY {order} LIMIT $9 OFFSET $10"
    ))
    .bind(&q.kind)
    .bind(&pattern)
    .bind(&q.tag)
    .bind(q.author)
    .bind(follower)
    .bind(q.remix_of)
    .bind(&protocols)
    .bind(featured)
    .bind(size)
    .bind((page - 1) * size)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(Page { items: rows.iter().map(|r| r.json(&state)).collect(), page, page_size: size, total }))
}

async fn find_pack(state: &AppState, id: i64) -> AppResult<PackRow> {
    sqlx::query_as(&format!("SELECT {PACK_COLUMNS} FROM packs p LEFT JOIN users u ON u.uid = p.author_uid WHERE p.id = $1"))
        .bind(id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("内容包"))
}

/// 已下架或被拒的内容包只有作者本人能看到。
async fn visible(state: &AppState, pack: &PackRow, viewer: Option<Uuid>) -> AppResult<bool> {
    if viewer.is_some() && viewer == pack.author_uid { return Ok(true); }
    if pack.status != "published" { return Ok(false); }
    let (visible,): (bool,) = sqlx::query_as("SELECT NOT EXISTS(SELECT 1 FROM users WHERE uid=$1 AND status='banned')
        AND ($2::bigint IS NULL OR EXISTS(SELECT 1 FROM topics WHERE id=$2 AND status='normal' AND min_read_level=0))")
        .bind(pack.author_uid).bind(pack.topic_id).fetch_one(&state.pool).await?;
    Ok(visible)
}

#[derive(Deserialize)]
struct PackDetailQuery {
    #[serde(default)]
    view: bool,
}

async fn get_pack(
    State(state): State<AppState>,
    MaybeUser(user): MaybeUser,
    headers: HeaderMap,
    Path(id): Path<i64>,
    Query(query): Query<PackDetailQuery>,
) -> AppResult<Json<Value>> {
    let mut pack = find_pack(&state, id).await?;
    if !visible(&state, &pack, user.as_ref().map(|u| u.uid)).await? {
        return Err(AppError::not_found("内容包"));
    }
    // 旧版客户端不认识协议 2 的作品：当作不存在。
    if !runtime_protocols(&headers).contains(&pack.runtime_protocol) {
        return Err(AppError::not_found("内容包"));
    }
    let versions: Vec<(i32, String, String, i64, Value, String, DateTime<Utc>)> = sqlx::query_as(
        "SELECT version, label, sha256, size, manifest, changelog, created_at FROM pack_versions WHERE pack_id = $1 ORDER BY version DESC",
    )
    .bind(id)
    .fetch_all(&state.pool)
    .await?;
    let versions: Vec<Value> = versions
        .into_iter()
        .map(|(version, label, sha256, size, manifest, changelog, created_at)| {
            json!({ "version": version, "label": label, "sha256": sha256, "size": size, "manifest": manifest, "changelog": changelog, "created_at": created_at })
        })
        .collect();
    // Detail pages opt in. Trial and publishing lookups leave the count alone.
    if query.view && pack.status == "published" && matches!(pack.kind.as_str(), "game" | "app") {
        pack.view_count = sqlx::query_scalar::<_, i64>(
            "UPDATE packs SET view_count = view_count + 1 WHERE id = $1 AND status = 'published' RETURNING view_count",
        )
        .bind(id)
        .fetch_optional(&state.pool)
        .await?
        .unwrap_or(pack.view_count);
    }
    let mut body = pack.json(&state);
    body["versions"] = json!(versions);
    Ok(Json(body))
}

#[derive(Deserialize)]
pub struct DownloadQuery {
    version: Option<i32>,
}

async fn download(
    State(state): State<AppState>,
    MaybeUser(user): MaybeUser,
    Path(id): Path<i64>,
    Query(q): Query<DownloadQuery>,
) -> AppResult<Json<Value>> {
    let pack = find_pack(&state, id).await?;
    if !visible(&state, &pack, user.as_ref().map(|u| u.uid)).await? {
        return Err(AppError::not_found("内容包"));
    }
    let base = require_resource(&state)?;
    let version = q.version.unwrap_or(pack.current_version);
    let (label, sha256, size, storage, file_key, mirrors, schema_three): (String, String, i64, String, String, Value, bool) = sqlx::query_as(
        "SELECT label, sha256, size, storage, file_key, mirrors, COALESCE(manifest->'schemaVersion'='3'::jsonb,false)
         FROM pack_versions WHERE pack_id = $1 AND version = $2",
    )
    .bind(id)
    .bind(version)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("版本"))?;
    let desktop_resource = schema_three && content::is_desktop_resource_kind(&pack.kind);
    let exp = Utc::now().timestamp() + state.config.download_url_ttl_secs;
    // 官方镜像（如魔搭）是公开地址，由客户端在主地址失败时按顺序回退；每个来源都要过同一个 sha256 校验。
    Ok(Json(json!({
        "pack_id": id,
        "kind": pack.kind,
        "version": version,
        "label": label,
        "sha256": sha256,
        "size": size,
        "storage": storage,
        "url": content::signed_download_url(base, &file_key, exp, &state.config.resource_secret),
        "expires_at": exp,
        "mirrors": mirrors,
        "trust_level": pack.trust_level,
        "one_click": !desktop_resource && content::one_click_allowed(&pack.kind, pack.trust_level, &pack.status),
    })))
}

#[derive(Deserialize)]
pub struct AppliedInput {
    version: Option<i32>,
}

async fn applied(State(state): State<AppState>, Path(id): Path<i64>, body: Option<Json<AppliedInput>>) -> AppResult<Json<Value>> {
    let _ = body.and_then(|Json(b)| b.version);
    let mut tx = state.pool.begin().await?;
    let updated = sqlx::query("UPDATE packs SET apply_count = apply_count + 1 WHERE id = $1 AND status = 'published'")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    if updated.rows_affected() == 0 {
        return Err(AppError::not_found("内容包"));
    }
    sqlx::query(
        "INSERT INTO pack_applies (pack_id, day, count) VALUES ($1, CURRENT_DATE, 1)
         ON CONFLICT (pack_id, day) DO UPDATE SET count = pack_applies.count + 1",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

// ───────────────────────── 上传 ─────────────────────────

#[derive(Deserialize)]
pub struct TicketInput {
    kind: String,
    size: u64,
    sha256: String,
}

async fn upload_ticket(State(state): State<AppState>, auth: AuthUser, Json(input): Json<TicketInput>) -> AppResult<Json<Value>> {
    let base = require_resource(&state)?;
    let limit = content::upload_limit(&input.kind).ok_or_else(|| AppError::BadRequest("未知的内容类型".into()))?;
    if input.size == 0 || input.size > limit {
        return Err(AppError::BadRequest(format!("该类型的内容包不能超过 {} MB", limit / 1024 / 1024)));
    }
    if !content::valid_sha256(&input.sha256) {
        return Err(AppError::BadRequest("sha256 需要是 64 位小写十六进制".into()));
    }
    if input.kind == content::COVER {
        check_cover_quota(&state, &auth).await?;
    } else {
        check_pack_quota(&state, &auth).await?;
    }

    let file_key = if input.kind == content::COVER {
        format!("covers/{}", Uuid::new_v4().simple())
    } else {
        format!("packs/{}/{}.zip", input.kind, Uuid::new_v4().simple())
    };
    let exp = Utc::now().timestamp() + state.config.upload_ticket_ttl_secs;
    sqlx::query("INSERT INTO pack_uploads (file_key, uid, kind, size, sha256) VALUES ($1, $2, $3, $4, $5)")
        .bind(&file_key)
        .bind(auth.user.uid)
        .bind(&input.kind)
        .bind(input.size as i64)
        .bind(&input.sha256)
        .execute(&state.pool)
        .await?;
    let ticket = content::issue_upload_ticket(
        &UploadClaims {
            uid: auth.user.uid.to_string(),
            kind: input.kind,
            size: input.size,
            sha256: input.sha256,
            file_key: file_key.clone(),
            exp,
        },
        &state.config.resource_secret,
    );
    Ok(Json(json!({
        "ticket": ticket,
        "upload_url": format!("{base}/upload"),
        "file_key": file_key,
        "expires_at": exp,
    })))
}

/// 普通用户每天的发布数量上限（官方与管理员走后台，不受限制）。
async fn check_pack_quota(state: &AppState, auth: &AuthUser) -> AppResult<()> {
    let (count,): (i64,) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM packs WHERE author_uid = $1 AND created_at > now() - interval '1 day')
              + (SELECT count(*) FROM pack_uploads WHERE uid = $1 AND kind <> 'cover' AND used = false AND created_at > now() - interval '1 day')",
    )
    .bind(auth.user.uid)
    .fetch_one(&state.pool)
    .await?;
    if count >= state.config.daily_pack_publishes {
        return Err(AppError::TooManyRequests { message: "今天发布得有点多，明天再来".into(), retry_after: 3600 });
    }
    Ok(())
}

async fn check_cover_quota(state: &AppState, auth: &AuthUser) -> AppResult<()> {
    let (count,): (i64,) =
        sqlx::query_as("SELECT count(*) FROM pack_uploads WHERE uid = $1 AND kind = 'cover' AND created_at > now() - interval '1 day'")
            .bind(auth.user.uid)
            .fetch_one(&state.pool)
            .await?;
    if count >= state.config.daily_pack_publishes * 4 {
        return Err(AppError::TooManyRequests { message: "今天上传的图片有点多，明天再来".into(), retry_after: 3600 });
    }
    Ok(())
}

#[derive(Deserialize)]
struct UploadedCallback {
    file_key: String,
    /// The resource server calculates this from the uploaded bytes after validation.
    #[serde(default)]
    object_key: Option<String>,
    size: u64,
    sha256: String,
    /// 资源机从压缩包根目录读出的 `manifest.json`；内容包必带，封面没有。发布时以这里为准，不信客户端自己报的。
    manifest: Option<Value>,
}

/// 资源机在文件落盘并重算哈希后回调；请求体由 `X-Signature`（HMAC-SHA256）保护。
async fn pack_uploaded(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> AppResult<Json<Value>> {
    let signature = headers.get("x-signature").and_then(|v| v.to_str().ok()).unwrap_or("");
    if !content::verify_callback(&body, signature, &state.config.resource_secret) {
        return Err(AppError::Unauthorized("签名无效".into()));
    }
    let cb: UploadedCallback = serde_json::from_slice(&body).map_err(|_| AppError::BadRequest("回调内容无效".into()))?;
    let kind: Option<(String,)> = sqlx::query_as("SELECT kind FROM pack_uploads WHERE file_key = $1")
        .bind(&cb.file_key)
        .fetch_optional(&state.pool)
        .await?;
    let (kind,) = kind.ok_or_else(|| AppError::Conflict("没有匹配的上传记录".into()))?;
    if let Some(key) = cb.object_key.as_deref() {
        let valid = if kind == content::COVER {
            key.strip_prefix("img/").is_some_and(|name| {
                name.rsplit_once('.').is_some_and(|(hash, ext)| {
                    valid_md5(hash) && matches!(ext, "png" | "jpg" | "webp")
                })
            })
        } else {
            key.strip_prefix("files/").and_then(|name| name.strip_suffix(".zip")).is_some_and(valid_md5)
        };
        if !valid {
            return Err(AppError::BadRequest("资源对象键无效".into()));
        }
    }
    if kind != content::COVER {
        let manifest = cb.manifest.as_ref().ok_or_else(|| AppError::BadRequest("缺少 manifest".into()))?;
        content::validate_manifest(manifest, &kind).map_err(AppError::BadRequest)?;
    }
    let updated = sqlx::query(
        "UPDATE pack_uploads SET verified = true, manifest = $4, object_key = COALESCE($5, object_key) WHERE file_key = $1 AND size = $2 AND sha256 = $3",
    )
    .bind(&cb.file_key)
    .bind(cb.size as i64)
    .bind(&cb.sha256)
    .bind(&cb.manifest)
    .bind(&cb.object_key)
    .execute(&state.pool)
    .await?;
    if updated.rows_affected() == 0 {
        return Err(AppError::Conflict("没有匹配的上传记录，或文件大小、哈希与凭证不一致".into()));
    }
    Ok(Json(json!({ "ok": true })))
}

fn valid_md5(value: &str) -> bool {
    value.len() == 32 && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

// ───────────────────────── 发布与版本 ─────────────────────────

#[derive(Deserialize)]
pub struct CreatePackInput {
    kind: String,
    title: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    tags: Vec<String>,
    file_key: String,
    cover_key: Option<String>,
    /// 发布者确认自己有权发布这份内容（原创或已获授权），不勾选不能发布。
    #[serde(default)]
    rights_ack: bool,
    /// 是否允许别人改编，不传按允许。
    allow_remix: Option<bool>,
    /// 改编自哪个作品（及版本，不传取原作品当前版本）。
    remix_of_pack_id: Option<i64>,
    remix_of_version: Option<i32>,
}

/// 改编来源：原作品 id、版本和原作者。
struct RemixSource {
    pack_id: i64,
    version: i32,
    author: Option<Uuid>,
}

/// 检查改编来源：必须存在、已上架且允许改编；版本必须存在。锁住原作品行，避免检查后它被改成不允许改编。
async fn check_remix_source(tx: &mut sqlx::PgConnection, pack_id: i64, version: Option<i32>) -> AppResult<RemixSource> {
    let row: Option<(String, bool, Option<Uuid>, i32)> =
        sqlx::query_as("SELECT status, allow_remix, author_uid, current_version FROM packs WHERE id = $1 FOR SHARE")
            .bind(pack_id)
            .fetch_optional(&mut *tx)
            .await?;
    let (status, allow, author, current) = row.ok_or_else(|| AppError::BadRequest("改编的原作品不存在".into()))?;
    if status != "published" {
        return Err(AppError::BadRequest("改编的原作品已下架".into()));
    }
    if !allow {
        return Err(AppError::Forbidden("原作者不允许改编这个作品".into()));
    }
    let version = version.unwrap_or(current);
    let exists: Option<(i32,)> = sqlx::query_as("SELECT version FROM pack_versions WHERE pack_id = $1 AND version = $2")
        .bind(pack_id)
        .bind(version)
        .fetch_optional(&mut *tx)
        .await?;
    if exists.is_none() {
        return Err(AppError::BadRequest("改编的原作品没有这个版本".into()));
    }
    Ok(RemixSource { pack_id, version, author })
}

fn clean_tags(tags: &[String]) -> AppResult<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for tag in tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
        if tag.chars().count() > 20 {
            return Err(AppError::BadRequest("单个标签最长 20 个字".into()));
        }
        if !out.iter().any(|t| t == tag) {
            out.push(tag.to_string());
        }
    }
    if out.len() > 8 {
        return Err(AppError::BadRequest("最多 8 个标签".into()));
    }
    Ok(out)
}

fn clean_text(value: &str, what: &str, max: usize, required: bool) -> AppResult<String> {
    let value = value.trim();
    if (required && value.is_empty()) || value.chars().count() > max {
        return Err(AppError::BadRequest(format!("{what}{}，最长 {max} 个字", if required { "必填" } else { "" })));
    }
    Ok(value.to_string())
}

/// 取走一条属于该用户、已被资源机确认且没用过的上传记录，返回大小、哈希和资源机读出的清单。
async fn claim_upload(
    tx: &mut sqlx::PgConnection,
    uid: Uuid,
    kind: &str,
    file_key: &str,
) -> AppResult<(i64, String, Value, String)> {
    let row: Option<(i64, String, Option<Value>, bool, bool, String)> = sqlx::query_as(
        "SELECT size, sha256, manifest, verified, used, COALESCE(object_key, file_key) FROM pack_uploads WHERE file_key = $1 AND uid = $2 AND kind = $3 FOR UPDATE",
    )
    .bind(file_key)
    .bind(uid)
    .bind(kind)
    .fetch_optional(&mut *tx)
    .await?;
    let (size, sha256, manifest, verified, used, object_key) = row.ok_or_else(|| AppError::BadRequest("没有找到这次上传，请重新上传".into()))?;
    if !verified {
        return Err(AppError::Conflict("文件还没有通过资源服务器校验，请稍后再试或重新上传".into()));
    }
    if used {
        return Err(AppError::Conflict("这个文件已经用于发布".into()));
    }
    sqlx::query("UPDATE pack_uploads SET used = true WHERE file_key = $1").bind(file_key).execute(&mut *tx).await?;
    Ok((size, sha256, manifest.unwrap_or(Value::Null), object_key))
}

/// 封面必须是自己上传并已被资源机确认的图片。
async fn check_cover(tx: &mut sqlx::PgConnection, uid: Uuid, cover_key: &str) -> AppResult<String> {
    let row: Option<(bool, String)> = sqlx::query_as("SELECT verified, COALESCE(object_key, file_key) FROM pack_uploads WHERE file_key = $1 AND uid = $2 AND kind = 'cover'")
        .bind(cover_key)
        .bind(uid)
        .fetch_optional(&mut *tx)
        .await?;
    match row {
        Some((true, object_key)) => Ok(object_key),
        _ => Err(AppError::BadRequest("封面还没有上传完成，请重新上传".into())),
    }
}

async fn create_pack(State(state): State<AppState>, auth: AuthUser, Json(input): Json<CreatePackInput>) -> AppResult<Json<Value>> {
    if !input.rights_ack {
        return Err(AppError::BadRequest("请确认你拥有这份内容的发布权利".into()));
    }
    if !content::is_known_kind(&input.kind) {
        return Err(AppError::BadRequest("未知的内容类型".into()));
    }
    let mut tx = state.pool.begin().await?;
    let published: Option<Option<i64>> = sqlx::query_scalar(
        "SELECT published_pack_id FROM pack_uploads WHERE file_key=$1 AND uid=$2 AND kind=$3 FOR UPDATE",
    ).bind(&input.file_key).bind(auth.user.uid).bind(&input.kind).fetch_optional(&mut *tx).await?;
    if let Some(Some(id)) = published {
        let (slug, trust, status): (String, i16, String) = sqlx::query_as("SELECT slug, trust_level, status FROM packs WHERE id=$1")
            .bind(id).fetch_one(&mut *tx).await?;
        tx.commit().await?;
        return Ok(Json(json!({ "id": id, "slug": slug, "version": 1, "trust_level": trust, "status": status })));
    }
    check_pack_quota_for_publish(&mut tx, auth.user.uid, state.config.daily_pack_publishes).await?;
    let title = clean_text(&input.title, "标题", 60, true)?;
    let summary = clean_text(&input.summary, "简介", 500, false)?;
    let tags = clean_tags(&input.tags)?;
    let review = crate::moderation::screen(&mut *tx, &[&title, &summary, &tags.join(" ")]).await?;
    let cover_key = match &input.cover_key {
        Some(cover) => Some(check_cover(&mut tx, auth.user.uid, cover).await?),
        None => None,
    };
    let (size, sha256, manifest, object_key) = claim_upload(&mut tx, auth.user.uid, &input.kind, &input.file_key).await?;
    let info = content::validate_manifest(&manifest, &input.kind).map_err(AppError::BadRequest)?;
    let slug = info.slug.unwrap_or_else(wallpaper_slug);
    let remix = match input.remix_of_pack_id {
        Some(source) => Some(check_remix_source(&mut tx, source, input.remix_of_version).await?),
        None if input.remix_of_version.is_some() => return Err(AppError::BadRequest("remix_of_version 需要同时给出 remix_of_pack_id".into())),
        None => None,
    };
    let (id,): (i64,) = sqlx::query_as(
        "INSERT INTO packs (kind, slug, title, summary, tags, author_uid, trust_level, status, cover_key,
                            allow_remix, remix_of_pack_id, remix_of_version, remix_of_author_uid)
         VALUES ($1, $2, $3, $4, $5, $6, 2, 'published', $7, $8, $9, $10, $11) RETURNING id",
    )
    .bind(&input.kind)
    .bind(&slug)
    .bind(&title)
    .bind(&summary)
    .bind(&tags)
    .bind(auth.user.uid)
    .bind(&cover_key)
    .bind(input.allow_remix.unwrap_or(true))
    .bind(remix.as_ref().map(|r| r.pack_id))
    .bind(remix.as_ref().map(|r| r.version))
    .bind(remix.as_ref().and_then(|r| r.author))
    .fetch_one(&mut *tx)
    .await
    .map_err(slug_conflict)?;
    insert_version(&mut tx, id, 1, info.version_label.as_deref().unwrap_or("v1"), &sha256, size, &manifest, &object_key, &json!([]), "", info.runtime_protocol).await?;
    // 用户发布的内容先上架（未审标记），同时进审核队列，由人工看过后升级为“已审核”。
    let note = review.map_or(String::new(), |w| format!("命中复核词：{w}"));
    crate::moderation::enqueue(&mut tx, "pack", id, &note).await?;
    sqlx::query("UPDATE pack_uploads SET published_pack_id=$2 WHERE file_key=$1")
        .bind(&input.file_key).bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "slug": slug, "version": 1, "trust_level": content::T2, "status": "published" })))
}

fn wallpaper_slug() -> String { format!("wallpaper-{}", Uuid::new_v4().simple()) }

/// 发布前再确认一次配额：凭证签发时已经计过一次占位，这里只拦“已发布数”超限。
async fn check_pack_quota_for_publish(db: &mut sqlx::PgConnection, uid: Uuid, limit: i64) -> AppResult<()> {
    let (count,): (i64,) =
        sqlx::query_as("SELECT count(*) FROM packs WHERE author_uid = $1 AND created_at > now() - interval '1 day'")
            .bind(uid)
            .fetch_one(db)
            .await?;
    if count >= limit {
        return Err(AppError::TooManyRequests { message: "今天发布得有点多，明天再来".into(), retry_after: 3600 });
    }
    Ok(())
}

fn slug_conflict(err: sqlx::Error) -> AppError {
    match &err {
        sqlx::Error::Database(db) if db.is_unique_violation() => AppError::Conflict("这个 id 已被占用，请换一个".into()),
        _ => AppError::Database(err),
    }
}

#[allow(clippy::too_many_arguments)]
async fn insert_version(
    tx: &mut sqlx::PgConnection,
    pack_id: i64,
    version: i32,
    label: &str,
    sha256: &str,
    size: i64,
    manifest: &Value,
    file_key: &str,
    mirrors: &Value,
    changelog: &str,
    runtime_protocol: i16,
) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO pack_versions (pack_id, version, label, sha256, size, manifest, file_key, mirrors, changelog, runtime_protocol)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(pack_id)
    .bind(version)
    .bind(label)
    .bind(sha256)
    .bind(size)
    .bind(manifest)
    .bind(file_key)
    .bind(mirrors)
    .bind(changelog)
    .bind(runtime_protocol)
    .execute(&mut *tx)
    .await?;
    Ok(())
}

#[derive(Deserialize)]
pub struct AddVersionInput {
    file_key: String,
    #[serde(default)]
    changelog: String,
}

async fn add_version(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<i64>,
    Json(input): Json<AddVersionInput>,
) -> AppResult<Json<Value>> {
    let changelog = clean_text(&input.changelog, "更新说明", 500, false)?;
    let review = crate::moderation::screen(&state.pool, &[&changelog]).await?;
    let mut tx = state.pool.begin().await?;
    let (kind, slug, author, current): (String, String, Option<Uuid>, i32) =
        sqlx::query_as("SELECT kind, slug, author_uid, current_version FROM packs WHERE id = $1 AND status <> 'removed' FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("内容包"))?;
    if author != Some(auth.user.uid) {
        return Err(AppError::Forbidden("只有作者可以更新自己的内容包".into()));
    }
    let (size, sha256, manifest, object_key) = claim_upload(&mut tx, auth.user.uid, &kind, &input.file_key).await?;
    let info = content::validate_manifest(&manifest, &kind).map_err(AppError::BadRequest)?;
    if info.slug.as_deref().is_some_and(|new_slug| new_slug != slug) {
        return Err(AppError::BadRequest("新版本的 id 必须与原来一致".into()));
    }
    let next = current + 1;
    let label = info.version_label.unwrap_or_else(|| format!("v{next}"));
    insert_version(&mut tx, id, next, &label, &sha256, size, &manifest, &object_key, &json!([]), &changelog, info.runtime_protocol)
        .await
        .map_err(|e| match e {
            AppError::Database(sqlx::Error::Database(db)) if db.is_unique_violation() => AppError::Conflict("版本冲突，请重试".into()),
            other => other,
        })?;
    // 新版本内容变了：已审核的降回未审并重新入队，避免“审过旧版再换内容”。
    sqlx::query("UPDATE packs SET current_version = $2, trust_level = GREATEST(trust_level, 2), updated_at = now() WHERE id = $1")
        .bind(id)
        .bind(next)
        .execute(&mut *tx)
        .await?;
    let note = review.map_or(String::new(), |w| format!("命中复核词：{w}"));
    crate::moderation::enqueue(&mut tx, "pack", id, &note).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "version": next, "trust_level": content::T2 })))
}

/// 我的作品：自己发布的全部内容包，含已下架和被拒的，附未处理的审核状态。
async fn my_packs(State(state): State<AppState>, auth: AuthUser) -> AppResult<Json<Value>> {
    let rows: Vec<PackRow> = sqlx::query_as(&format!(
        "SELECT {PACK_COLUMNS} FROM packs p LEFT JOIN users u ON u.uid = p.author_uid
         WHERE p.author_uid = $1 ORDER BY p.updated_at DESC, p.id DESC LIMIT 200"
    ))
    .bind(auth.user.uid)
    .fetch_all(&state.pool)
    .await?;
    let pending: Vec<(i64,)> =
        sqlx::query_as("SELECT target_id FROM moderation_queue WHERE target_type = 'pack' AND status = 'pending'")
            .fetch_all(&state.pool)
            .await?;
    let pending: std::collections::HashSet<i64> = pending.into_iter().map(|r| r.0).collect();
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            let mut v = r.json(&state);
            v["in_review"] = json!(pending.contains(&r.id));
            v
        })
        .collect();
    Ok(Json(json!({ "items": items })))
}

/// 作者自己下架：只改状态，不删数据，已应用的人不受影响。
async fn remove_own_pack(State(state): State<AppState>, auth: AuthUser, Path(id): Path<i64>) -> AppResult<Json<Value>> {
    let updated = sqlx::query(
        "UPDATE packs SET status = 'removed', updated_at = now() WHERE id = $1 AND author_uid = $2 AND status <> 'removed'",
    )
    .bind(id)
    .bind(auth.user.uid)
    .execute(&state.pool)
    .await?;
    if updated.rows_affected() == 0 {
        return Err(AppError::not_found("内容包"));
    }
    Ok(Json(json!({ "id": id, "status": "removed" })))
}

/// Permanently removes the publication. Resource objects may be shared by other packs.
async fn delete_own_pack(State(state): State<AppState>, auth: AuthUser, Path(id): Path<i64>) -> AppResult<Json<Value>> {
    let mut tx = state.pool.begin().await?;
    let removed = sqlx::query("DELETE FROM packs WHERE id = $1 AND author_uid = $2")
        .bind(id)
        .bind(auth.user.uid)
        .execute(&mut *tx)
        .await?;
    if removed.rows_affected() == 0 {
        return Err(AppError::not_found("内容包"));
    }
    sqlx::query("DELETE FROM moderation_queue WHERE target_type = 'pack' AND target_id = $1")
        .bind(id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM content_bookmarks WHERE kind = 'pack' AND target_id = $1")
        .bind(id).execute(&mut *tx).await?;
    // Keep managed threads linked to the missing work so their direct URLs remain private.
    // A separately authored forum topic can continue to stand on its own.
    sqlx::query("DELETE FROM content_discussions WHERE kind = 'pack' AND target_id = $1 AND NOT managed")
        .bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "deleted": true })))
}

// ───────────────────────── 方案 ─────────────────────────

#[derive(Deserialize)]
struct UploadStatusQuery { file_key: String }

async fn upload_status(State(state): State<AppState>, auth: AuthUser, Query(q): Query<UploadStatusQuery>) -> AppResult<Json<Value>> {
    let row: Option<(bool, bool, Option<i64>)> = sqlx::query_as("SELECT verified,used,published_pack_id FROM pack_uploads WHERE file_key=$1 AND uid=$2")
        .bind(&q.file_key).bind(auth.user.uid).fetch_optional(&state.pool).await?;
    let (verified, used, published_pack_id) = row.ok_or_else(|| AppError::not_found("上传记录"))?;
    Ok(Json(json!({"file_key":q.file_key,"verified":verified,"used":used,"published_pack_id":published_pack_id})))
}

async fn get_scheme(State(state): State<AppState>, Path(id): Path<i64>) -> AppResult<Json<Value>> {
    let row: Option<(Uuid,String,String,String,Value,i64,DateTime<Utc>)> = sqlx::query_as(
        "SELECT s.author_uid,u.nickname,s.title,s.summary,s.items,s.apply_count,s.created_at FROM schemes s JOIN users u ON u.uid=s.author_uid
         WHERE s.id=$1 AND s.status='published' AND u.status<>'banned'"
    ).bind(id).fetch_optional(&state.pool).await?;
    let (uid,nickname,title,summary,items,apply_count,created_at) = row.ok_or_else(|| AppError::not_found("方案"))?;
    let resolved = scheme_items(&state, &items).await?;
    Ok(Json(json!({"id":id,"author":{"uid":uid,"nickname":nickname},"title":title,"summary":summary,
        "items":resolved,"apply_count":apply_count,"created_at":created_at})))
}

pub(crate) async fn scheme_items(state: &AppState, items: &Value) -> AppResult<Vec<Value>> {
    let mut resolved = Vec::new();
    for item in items.as_array().into_iter().flatten().take(30) {
        let Some(pack_id) = item["pack_id"].as_i64() else { continue };
        let version = item["version"].as_i64();
        let pack: Option<(String,String,String)> = sqlx::query_as(
            "SELECT p.kind,p.slug,p.title FROM packs p LEFT JOIN users u ON u.uid=p.author_uid LEFT JOIN topics t ON t.id=p.topic_id
             WHERE p.id=$1 AND p.status='published' AND (u.uid IS NULL OR u.status<>'banned')
             AND (p.topic_id IS NULL OR (t.status='normal' AND t.min_read_level=0))
             AND EXISTS(SELECT 1 FROM pack_versions v WHERE v.pack_id=p.id AND v.version=COALESCE($2,p.current_version))"
        ).bind(pack_id).bind(version.map(|v|v as i32)).fetch_optional(&state.pool).await?;
        resolved.push(match pack {
            Some((kind,slug,title)) => json!({"pack_id":pack_id,"version":version,"available":true,"kind":kind,"slug":slug,"title":title}),
            None => json!({"pack_id":pack_id,"version":version,"available":false}),
        });
    }
    Ok(resolved)
}

async fn list_schemes(State(state): State<AppState>, MaybeUser(user): MaybeUser, Query(q): Query<ListQuery>) -> AppResult<Json<Page<Value>>> {
    let follower = if q.following {
        Some(user.as_ref().ok_or_else(|| AppError::Unauthorized("请先登录".into()))?.uid)
    } else { None };
    let (page, size) = paging(q.page, q.page_size);
    let filter = format!("{PUBLIC_SCHEME_FILTER}
        AND ($1::uuid IS NULL OR (EXISTS(SELECT 1 FROM user_follows f WHERE f.follower_uid=$1 AND f.followed_uid=s.author_uid)
            AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE b.blocker=$1 AND b.blocked=s.author_uid)))");
    let (total,): (i64,) = sqlx::query_as(&format!("SELECT count(*) FROM schemes s JOIN users u ON u.uid=s.author_uid WHERE {filter}"))
        .bind(follower)
        .fetch_one(&state.pool)
        .await?;
    let rows: Vec<(i64, Uuid, String, String, Value, i64, DateTime<Utc>)> = sqlx::query_as(&format!(
        "SELECT s.id, s.author_uid, u.nickname, s.title, s.items, s.apply_count, s.created_at
         FROM schemes s JOIN users u ON u.uid = s.author_uid
         WHERE {filter} ORDER BY s.created_at DESC, s.id DESC LIMIT $2 OFFSET $3",
    ))
    .bind(follower)
    .bind(size)
    .bind((page - 1) * size)
    .fetch_all(&state.pool)
    .await
    .map(|rows: Vec<(i64, Uuid, String, String, Value, i64, DateTime<Utc>)>| rows)?;
    let mut items_out = Vec::new();
    for (id,uid,nickname,title,refs,apply_count,created_at) in rows {
        let items = scheme_items(&state, &refs).await?;
        items_out.push(json!({"id":id,"author":{"uid":uid,"nickname":nickname},"title":title,"items":items,
            "apply_count":apply_count,"created_at":created_at}));
    }
    let items = items_out;
    Ok(Json(Page { items, page, page_size: size, total }))
}

#[derive(Deserialize)]
pub struct SchemeItem {
    pack_id: i64,
    version: Option<i32>,
}

#[derive(Deserialize)]
pub struct CreateSchemeInput {
    title: String,
    #[serde(default)]
    summary: String,
    items: Vec<SchemeItem>,
}

/// 方案是一组内容包的组合，只存引用（包 id 与版本），应用时客户端逐个按各自的信任级别处理。
async fn create_scheme(State(state): State<AppState>, auth: AuthUser, Json(input): Json<CreateSchemeInput>) -> AppResult<Json<Value>> {
    create_scheme_for_author(&state, auth.user.uid, input, None).await
}

#[derive(Deserialize)]
struct AdminSchemeInput {
    author_uid: Uuid,
    #[serde(flatten)]
    scheme: CreateSchemeInput,
}

/// 管理员只能为已绑定、活跃的站方作者发布方案，保留真实署名与审计记录。
async fn admin_create_scheme(
    State(state): State<AppState>,
    AuthAdmin(admin): AuthAdmin,
    Json(input): Json<AdminSchemeInput>,
) -> AppResult<Json<Value>> {
    let (allowed,): (bool,) = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM editor_authors e JOIN users u ON u.uid=e.uid WHERE e.uid=$1 AND u.status='active' AND u.trust_level>=1)",
    ).bind(input.author_uid).fetch_one(&state.pool).await?;
    if !allowed {
        return Err(AppError::BadRequest("方案作者必须是已绑定的活跃站方作者".into()));
    }
    create_scheme_for_author(&state, input.author_uid, input.scheme, Some(&admin)).await
}

async fn create_scheme_for_author(
    state: &AppState,
    author_uid: Uuid,
    input: CreateSchemeInput,
    admin: Option<&crate::handlers::admin::AdminIdentity>,
) -> AppResult<Json<Value>> {
    let title = clean_text(&input.title, "标题", 60, true)?;
    let summary = clean_text(&input.summary, "简介", 500, false)?;
    let review = crate::moderation::screen(&state.pool, &[&title, &summary]).await?;
    if input.items.is_empty() || input.items.len() > 20 {
        return Err(AppError::BadRequest("方案需要包含 1～20 个内容".into()));
    }
    let (today,): (i64,) = sqlx::query_as("SELECT count(*) FROM schemes WHERE author_uid = $1 AND created_at > now() - interval '1 day'")
        .bind(author_uid)
        .fetch_one(&state.pool)
        .await?;
    if today >= state.config.daily_pack_publishes * 2 {
        return Err(AppError::TooManyRequests { message: "今天分享得有点多，明天再来".into(), retry_after: 3600 });
    }
    let mut resolved = Vec::with_capacity(input.items.len());
    for item in &input.items {
        let row: Option<(String, String, i32)> =
            sqlx::query_as("SELECT p.kind,p.slug,p.current_version FROM packs p WHERE p.id=$1 AND p.status='published'
                AND NOT EXISTS(SELECT 1 FROM users u WHERE u.uid=p.author_uid AND u.status='banned')
                AND (p.topic_id IS NULL OR EXISTS(SELECT 1 FROM topics t WHERE t.id=p.topic_id AND t.status='normal' AND t.min_read_level=0))")
                .bind(item.pack_id)
                .fetch_optional(&state.pool)
                .await?;
        let (kind, slug, current) = row.ok_or_else(|| AppError::BadRequest(format!("内容 {} 不存在或已下架", item.pack_id)))?;
        let version = item.version.unwrap_or(current);
        let (exists,): (bool,) = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM pack_versions WHERE pack_id=$1 AND version=$2)")
            .bind(item.pack_id).bind(version).fetch_one(&state.pool).await?;
        if !exists { return Err(AppError::BadRequest("选择的作品版本不可用".into())); }
        if resolved.iter().any(|v: &Value|v["pack_id"] == item.pack_id) { return Err(AppError::BadRequest("方案不能重复选择同一作品".into())); }
        resolved.push(json!({ "pack_id": item.pack_id, "kind": kind, "slug": slug, "version": version }));
    }
    let mut tx = state.pool.begin().await?;
    let (id,): (i64,) = sqlx::query_as("INSERT INTO schemes (author_uid, title, summary, items) VALUES ($1, $2, $3, $4) RETURNING id")
        .bind(author_uid)
        .bind(&title)
        .bind(&summary)
        .bind(Value::Array(resolved))
        .fetch_one(&mut *tx)
        .await?;
    if let Some(admin) = admin {
        audit(&mut tx, admin, "scheme.create", "scheme", id, format!("author={author_uid}")).await?;
    }
    if let Some(word) = review {
        crate::moderation::enqueue(&mut tx, "scheme", id, &format!("命中复核词：{word}")).await?;
    }
    tx.commit().await?;
    Ok(Json(json!({ "id": id })))
}

async fn my_schemes(State(state): State<AppState>, auth: AuthUser) -> AppResult<Json<Value>> {
    let rows: Vec<(i64,String,String,Value,i64,String,DateTime<Utc>)> = sqlx::query_as(
        "SELECT id,title,summary,items,apply_count,status,created_at FROM schemes WHERE author_uid=$1 ORDER BY created_at DESC,id DESC LIMIT 200")
        .bind(auth.user.uid).fetch_all(&state.pool).await?;
    let mut items = Vec::new();
    for (id,title,summary,refs,apply_count,status,created_at) in rows {
        let refs = scheme_items(&state,&refs).await?;
        items.push(json!({"id":id,"title":title,"summary":summary,"items":refs,"apply_count":apply_count,"status":status,
            "created_at":created_at,"author":{"uid":auth.user.uid,"nickname":auth.user.nickname}}));
    }
    Ok(Json(json!({"items":items})))
}
async fn remove_own_scheme(State(state): State<AppState>, auth: AuthUser, Path(id): Path<i64>) -> AppResult<Json<Value>> {
    let changed = sqlx::query("UPDATE schemes SET status='removed' WHERE id=$1 AND author_uid=$2")
        .bind(id).bind(auth.user.uid).execute(&state.pool).await?.rows_affected();
    if changed==0 { return Err(AppError::not_found("方案")); }
    Ok(Json(json!({"id":id,"status":"removed"})))
}

// ───────────────────────── 项目与周刊 ─────────────────────────

async fn list_projects(State(state): State<AppState>) -> AppResult<Json<Value>> {
    let rows: Vec<(String, String, String, Value, DateTime<Utc>)> = sqlx::query_as(
        "SELECT slug, name, summary, links, updated_at FROM projects WHERE status = 'published' ORDER BY sort_order, updated_at DESC",
    )
    .fetch_all(&state.pool)
    .await?;
    let items: Vec<Value> = rows
        .into_iter()
        .map(|(slug, name, summary, links, updated_at)| json!({ "slug": slug, "name": name, "summary": summary, "links": links, "updated_at": updated_at }))
        .collect();
    Ok(Json(json!({ "items": items })))
}

async fn get_project(State(state): State<AppState>, Path(slug): Path<String>) -> AppResult<Json<Value>> {
    let row: Option<(String, String, String, String, Value, DateTime<Utc>)> = sqlx::query_as(
        "SELECT slug, name, summary, body_html, links, updated_at FROM projects WHERE slug = $1 AND status = 'published'",
    )
    .bind(&slug)
    .fetch_optional(&state.pool)
    .await?;
    let (slug, name, summary, body_html, links, updated_at) = row.ok_or_else(|| AppError::not_found("项目"))?;
    Ok(Json(json!({ "slug": slug, "name": name, "summary": summary, "body_html": body_html, "links": links, "updated_at": updated_at })))
}

async fn list_weekly(State(state): State<AppState>, Query(q): Query<ListQuery>) -> AppResult<Json<Page<Value>>> {
    let (page, size) = paging(q.page, q.page_size);
    let (total,): (i64,) = sqlx::query_as("SELECT count(*) FROM weekly_issues WHERE status = 'published'")
        .fetch_one(&state.pool)
        .await?;
    let rows: Vec<(String, String, String, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT week, title, summary, published_at FROM weekly_issues WHERE status = 'published'
         ORDER BY week DESC LIMIT $1 OFFSET $2",
    )
    .bind(size)
    .bind((page - 1) * size)
    .fetch_all(&state.pool)
    .await?;
    let items = rows
        .into_iter()
        .map(|(week, title, summary, published_at)| json!({ "week": week, "title": title, "summary": summary, "published_at": published_at }))
        .collect();
    Ok(Json(Page { items, page, page_size: size, total }))
}

/// 周刊条目只存引用，读取时把内容包补成当前的标题与封面，条目下架后自动隐去。
async fn get_weekly(State(state): State<AppState>, Path(week): Path<String>) -> AppResult<Json<Value>> {
    if !content::valid_week(&week) {
        return Err(AppError::BadRequest("周标识形如 2026-W44".into()));
    }
    let row: Option<(String, String, String, Value, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT week, title, summary, items, published_at FROM weekly_issues WHERE week = $1 AND status = 'published'",
    )
    .bind(&week)
    .fetch_optional(&state.pool)
    .await?;
    let (week, title, summary, items, published_at) = row.ok_or_else(|| AppError::not_found("周刊"))?;
    let mut resolved = Vec::new();
    for item in items.as_array().cloned().unwrap_or_default() {
        let note = item.get("note").and_then(Value::as_str).unwrap_or("").to_string();
        match (item.get("type").and_then(Value::as_str), item.get("ref").and_then(Value::as_i64)) {
            (Some("pack"), Some(id)) => {
                if let Ok(pack) = find_pack(&state, id).await {
                    if pack.status == "published" {
                        let mut value = pack.json(&state);
                        value["type"] = json!("pack");
                        value["note"] = json!(note);
                        resolved.push(value);
                    }
                }
            }
            (Some("topic"), Some(id)) => {
                let topic: Option<(String, String)> =
                    sqlx::query_as("SELECT title, excerpt FROM topics WHERE id = $1 AND status = 'normal' AND min_read_level = 0")
                        .bind(id)
                        .fetch_optional(&state.pool)
                        .await?;
                if let Some((t, excerpt)) = topic {
                    resolved.push(json!({ "type": "topic", "id": id, "title": t, "summary": excerpt, "note": note }));
                }
            }
            (Some("text"), _) => {
                let source = item.get("source_url").and_then(Value::as_str)
                    .and_then(|raw| reqwest::Url::parse(raw).ok())
                    .filter(|url| url.scheme() == "https" && url.host_str().is_some() && url.username().is_empty() && url.password().is_none());
                resolved.push(json!({ "type": "text", "title": item.get("title"), "note": note, "source_url": source.map(|url| url.to_string()) }));
            },
            _ => {}
        }
    }
    Ok(Json(json!({ "week": week, "title": title, "summary": summary, "items": resolved, "published_at": published_at })))
}

// ───────────────────────── 分享 ─────────────────────────

/// 分享落地页与海报需要的最小信息：标题、摘要、封面、网页地址与唤起 App 的深链接。
async fn share(State(state): State<AppState>, Path((kind, id)): Path<(String, String)>) -> AppResult<Json<Value>> {
    let site = &state.config.public_url;
    let number = || id.parse::<i64>().map_err(|_| AppError::BadRequest("编号无效".into()));
    let body = match kind.as_str() {
        "pack" => {
            let pack = find_pack(&state, number()?).await?;
            if !visible(&state, &pack, None).await? {
                return Err(AppError::not_found("内容包"));
            }
            json!({
                "kind": "pack", "title": pack.title, "summary": pack.summary, "cover_url": cover_url(&state, pack.cover_key.as_deref()),
                "url": format!("{site}/packs/{}", pack.id),
                "app_link": if pack.desktop_resource { format!("xiaoban://community/open/pack/{}", pack.id) }
                    else { format!("xiaoban://community/apply/{}/{}?version={}", pack.kind, pack.id, pack.current_version) },
                "pack_kind": pack.kind, "one_click": pack.one_click(),
            })
        }
        "topic" => {
            let t: Option<(String, String)> = sqlx::query_as("SELECT title, excerpt FROM topics WHERE id = $1 AND status = 'normal' AND min_read_level = 0")
                .bind(number()?)
                .fetch_optional(&state.pool)
                .await?;
            let (title, summary) = t.ok_or_else(|| AppError::not_found("帖子"))?;
            let title = if title.trim().is_empty() {
                let excerpt: String = summary.chars().take(80).collect();
                if excerpt.trim().is_empty() { "分享生活".to_string() } else { excerpt }
            } else { title };
            json!({ "kind": "topic", "title": title, "summary": summary, "url": format!("{site}/t/{id}"), "app_link": format!("xiaoban://community/open/topic/{id}") })
        }
        "scheme" => {
            let s: Option<(String, String)> = sqlx::query_as("SELECT s.title,s.summary FROM schemes s JOIN users u ON u.uid=s.author_uid WHERE s.id=$1 AND s.status='published' AND u.status<>'banned'")
                .bind(number()?)
                .fetch_optional(&state.pool)
                .await?;
            let (title, summary) = s.ok_or_else(|| AppError::not_found("方案"))?;
            json!({ "kind": "scheme", "title": title, "summary": summary, "url": format!("{site}/schemes/{id}"), "app_link": format!("xiaoban://community/open/scheme/{id}") })
        }
        "project" => {
            let p: Option<(String, String)> = sqlx::query_as("SELECT name, summary FROM projects WHERE slug = $1 AND status = 'published'")
                .bind(&id)
                .fetch_optional(&state.pool)
                .await?;
            let (title, summary) = p.ok_or_else(|| AppError::not_found("项目"))?;
            json!({ "kind": "project", "title": title, "summary": summary, "url": format!("{site}/projects/{id}"), "app_link": format!("xiaoban://community/open/project/{id}") })
        }
        "weekly" => {
            let w: Option<(String, String)> = sqlx::query_as("SELECT title, summary FROM weekly_issues WHERE week = $1 AND status = 'published'")
                .bind(&id)
                .fetch_optional(&state.pool)
                .await?;
            let (title, summary) = w.ok_or_else(|| AppError::not_found("周刊"))?;
            json!({ "kind": "weekly", "title": title, "summary": summary, "url": format!("{site}/weekly/{id}"), "app_link": format!("xiaoban://community/open/weekly/{id}") })
        }
        _ => return Err(AppError::BadRequest("不支持分享这种内容".into())),
    };
    Ok(Json(body))
}

// ───────────────────────── 后台 ─────────────────────────

#[derive(Deserialize)]
pub struct AdminListQuery {
    status: Option<String>,
    kind: Option<String>,
    page: Option<i64>,
    page_size: Option<i64>,
}

async fn admin_list_packs(State(state): State<AppState>, _admin: AuthAdmin, Query(q): Query<AdminListQuery>) -> AppResult<Json<Page<Value>>> {
    let (page, size) = paging(q.page, q.page_size);
    let (total,): (i64,) = sqlx::query_as(
        "SELECT count(*) FROM packs p WHERE ($1::text IS NULL OR p.status = $1) AND ($2::text IS NULL OR p.kind = $2)",
    )
    .bind(&q.status)
    .bind(&q.kind)
    .fetch_one(&state.pool)
    .await?;
    let rows: Vec<PackRow> = sqlx::query_as(&format!(
        "SELECT {PACK_COLUMNS} FROM packs p LEFT JOIN users u ON u.uid = p.author_uid
         WHERE ($1::text IS NULL OR p.status = $1) AND ($2::text IS NULL OR p.kind = $2)
         ORDER BY p.updated_at DESC, p.id DESC LIMIT $3 OFFSET $4"
    ))
    .bind(&q.status)
    .bind(&q.kind)
    .bind(size)
    .bind((page - 1) * size)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(Page { items: rows.iter().map(|r| r.json(&state)).collect(), page, page_size: size, total }))
}

#[derive(Deserialize)]
pub struct AdminCreatePackInput {
    kind: String,
    title: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    tags: Vec<String>,
    manifest: Value,
    file_key: String,
    sha256: String,
    size: i64,
    cover_key: Option<String>,
    /// 官方镜像（魔搭等），每项 `{ "name": "...", "url": "https://..." }`，客户端回退用。
    #[serde(default)]
    mirrors: Vec<Value>,
    /// 0 官方（默认）或 1 已审核的第三方作品。
    trust_level: Option<i16>,
    /// 以某个已有用户的名义登记（社区作品的署名作者）；不传则没有作者，按官方作品展示。
    author_uid: Option<Uuid>,
}

/// 官方直接登记内容包：文件已由运维放进资源机，这里只录入元数据，不经过上传凭证。
async fn admin_create_pack(
    State(state): State<AppState>,
    AuthAdmin(admin): AuthAdmin,
    Json(input): Json<AdminCreatePackInput>,
) -> AppResult<Json<Value>> {
    let limit = content::kind_limit(&input.kind).ok_or_else(|| AppError::BadRequest("未知的内容类型".into()))?;
    if input.size <= 0 || input.size as u64 > limit {
        return Err(AppError::BadRequest(format!("该类型的内容包不能超过 {} MB", limit / 1024 / 1024)));
    }
    if !content::valid_sha256(&input.sha256) || !content::valid_file_key(&input.file_key) {
        return Err(AppError::BadRequest("sha256 或文件键无效".into()));
    }
    let trust = input.trust_level.unwrap_or(content::T0);
    if !(content::T0..=1).contains(&trust) {
        return Err(AppError::BadRequest("官方登记只能是官方（0）或已审核（1）".into()));
    }
    let mirrors: Vec<&Value> = input.mirrors.iter().collect();
    for m in &mirrors {
        let url = m.get("url").and_then(Value::as_str).unwrap_or("");
        if !url.starts_with("https://") || m.get("name").and_then(Value::as_str).is_none() {
            return Err(AppError::BadRequest("镜像需要 name 和 https 地址".into()));
        }
    }
    if let Some(cover) = &input.cover_key {
        if !content::valid_file_key(cover) {
            return Err(AppError::BadRequest("封面键无效".into()));
        }
    }
    let title = clean_text(&input.title, "标题", 60, true)?;
    let summary = clean_text(&input.summary, "简介", 500, false)?;
    let tags = clean_tags(&input.tags)?;
    let info = content::validate_manifest(&input.manifest, &input.kind).map_err(AppError::BadRequest)?;
    let slug = info.slug.unwrap_or_else(wallpaper_slug);

    let mut tx = state.pool.begin().await?;
    if let Some(author) = input.author_uid {
        let usable: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE uid = $1 AND status <> 'banned')")
            .bind(author)
            .fetch_one(&mut *tx)
            .await?;
        if !usable {
            return Err(AppError::BadRequest("作者账号不存在或已被封禁".into()));
        }
    }
    let (id,): (i64,) = sqlx::query_as(
        "INSERT INTO packs (kind, slug, title, summary, tags, author_uid, trust_level, status, cover_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'published', $8) RETURNING id",
    )
    .bind(&input.kind)
    .bind(&slug)
    .bind(&title)
    .bind(&summary)
    .bind(&tags)
    .bind(input.author_uid)
    .bind(trust)
    .bind(&input.cover_key)
    .fetch_one(&mut *tx)
    .await
    .map_err(slug_conflict)?;
    insert_version(&mut tx, id, 1, info.version_label.as_deref().unwrap_or("v1"), &input.sha256, input.size, &input.manifest, &input.file_key, &json!(input.mirrors), "", info.runtime_protocol)
        .await?;
    audit(&mut tx, &admin, "pack.create", "pack", id, format!("{} {slug}", input.kind)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "slug": slug })))
}

#[derive(Deserialize)]
pub struct ReviewInput {
    /// `approve`（升为已审核）、`reject`（拒绝并下架）、`remove`（下架）、`restore`（恢复上架）。
    action: String,
    version: Option<i32>,
    #[serde(default)]
    note: String,
}

pub(super) fn check_review_version(current: i32, reviewed: Option<i32>) -> AppResult<()> {
    if reviewed != Some(current) {
        return Err(AppError::Conflict("请刷新待审列表，确认当前作品版本后重新审核".into()));
    }
    Ok(())
}

/// 审核结果通知作者：通过或被拒（下架、恢复不通知）。
pub(crate) async fn notify_pack_author(tx: &mut sqlx::PgConnection, pack_id: i64, action: &str, note: &str) -> AppResult<()> {
    use crate::notifications::{self as n, Note};
    let kind = match action {
        "approve" => n::PACK_APPROVED,
        "reject" => n::PACK_REJECTED,
        _ => return Ok(()),
    };
    let row: Option<(Option<Uuid>, String)> = sqlx::query_as("SELECT author_uid, title FROM packs WHERE id = $1").bind(pack_id).fetch_optional(&mut *tx).await?;
    if let Some((Some(author), title)) = row {
        n::notify(tx, author, &Note { kind, actor: None, topic_id: None, post_id: None, pack_id: Some(pack_id), title: &title, excerpt: note }).await?;
    }
    Ok(())
}

async fn admin_review_pack(
    State(state): State<AppState>,
    AuthAdmin(admin): AuthAdmin,
    Path(id): Path<i64>,
    Json(input): Json<ReviewInput>,
) -> AppResult<Json<Value>> {
    let note = clean_text(&input.note, "备注", 200, false)?;
    let mut tx = state.pool.begin().await?;
    let (trust, status, version): (i16, String, i32) = sqlx::query_as("SELECT trust_level, status, current_version FROM packs WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("内容包"))?;
    let (new_trust, new_status, queue) = match input.action.as_str() {
        "approve" => (trust.min(1), "published", Some("approved")),
        "reject" => (trust, "rejected", Some("rejected")),
        "remove" => (trust, "removed", None),
        "restore" => (trust, "published", None),
        _ => return Err(AppError::BadRequest("action 只能是 approve、reject、remove 或 restore".into())),
    };
    if queue.is_some() {
        check_review_version(version, input.version)?;
    }
    sqlx::query("UPDATE packs SET trust_level = $2, status = $3, updated_at = now() WHERE id = $1")
        .bind(id)
        .bind(new_trust)
        .bind(new_status)
        .execute(&mut *tx)
        .await?;
    if let Some(queue) = queue {
        sqlx::query(
            "UPDATE moderation_queue SET status = $2, note = $3, handled_by = $4, handled_at = now()
             WHERE target_type = 'pack' AND target_id = $1 AND status = 'pending'",
        )
        .bind(id)
        .bind(queue)
        .bind(&note)
        .bind(&admin.username)
        .execute(&mut *tx)
        .await?;
    }
    audit(&mut tx, &admin, &format!("pack.{}", input.action), "pack", id, format!("{status} -> {new_status}; {note}")).await?;
    notify_pack_author(&mut tx, id, &input.action, &note).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "trust_level": new_trust, "status": new_status })))
}

#[derive(Deserialize)]
pub struct NetworkInput {
    disabled: bool,
    #[serde(default)]
    note: String,
}

/// 后台开关“禁止联网”：宿主打开作品时检查，打开后只允许同源（规范第 5.5 节）。只改标记，不动审核状态。
async fn admin_set_network(
    State(state): State<AppState>,
    AuthAdmin(admin): AuthAdmin,
    Path(id): Path<i64>,
    Json(input): Json<NetworkInput>,
) -> AppResult<Json<Value>> {
    let note = clean_text(&input.note, "备注", 200, false)?;
    let mut tx = state.pool.begin().await?;
    let updated = sqlx::query("UPDATE packs SET network_disabled = $2 WHERE id = $1")
        .bind(id)
        .bind(input.disabled)
        .execute(&mut *tx)
        .await?;
    if updated.rows_affected() == 0 {
        return Err(AppError::not_found("内容包"));
    }
    audit(&mut tx, &admin, "pack.network", "pack", id, format!("network_disabled={}; {note}", input.disabled)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "network_disabled": input.disabled })))
}

#[derive(Deserialize)]
pub struct FeaturedInput {
    featured: bool,
    #[serde(default)]
    note: String,
}

/// 后台设置“创作者精选”：只有已上架的作品可以改，精选时间取当前时间，取消则置空。不动信任等级和审核状态。
async fn admin_set_featured(
    State(state): State<AppState>,
    AuthAdmin(admin): AuthAdmin,
    Path(id): Path<i64>,
    Json(input): Json<FeaturedInput>,
) -> AppResult<Json<Value>> {
    let note = clean_text(&input.note, "备注", 200, false)?;
    let mut tx = state.pool.begin().await?;
    let row: Option<(String,)> = sqlx::query_as("SELECT status FROM packs WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
    let (status,) = row.ok_or_else(|| AppError::not_found("内容包"))?;
    if status != "published" {
        return Err(AppError::BadRequest("只有已上架的作品可以设为精选".into()));
    }
    let (featured_at,): (Option<DateTime<Utc>>,) =
        sqlx::query_as("UPDATE packs SET featured_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id = $1 RETURNING featured_at")
            .bind(id)
            .bind(input.featured)
            .fetch_one(&mut *tx)
            .await?;
    audit(&mut tx, &admin, "pack.featured", "pack", id, format!("featured={}; {note}", input.featured)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "featured": featured_at.is_some(), "featured_at": featured_at })))
}

#[derive(Deserialize)]
pub struct MirrorInput {
    /// 不传就是当前版本。镜像按版本锁定：每个版本各有自己的镜像地址。
    version: Option<i32>,
    name: String,
    url: String,
}

/// 给某个版本补一个官方镜像（如魔搭）。同名镜像会被替换。客户端对每个来源都校验 sha256，所以镜像地址本身不需要被信任。
async fn admin_add_mirror(
    State(state): State<AppState>,
    AuthAdmin(admin): AuthAdmin,
    Path(id): Path<i64>,
    Json(input): Json<MirrorInput>,
) -> AppResult<Json<Value>> {
    let name = clean_text(&input.name, "镜像名称", 30, true)?;
    if !input.url.starts_with("https://") || input.url.len() > 500 || input.url.contains(char::is_whitespace) {
        return Err(AppError::BadRequest("镜像需要 https 地址".into()));
    }
    let mut tx = state.pool.begin().await?;
    let (current,): (i32,) = sqlx::query_as("SELECT current_version FROM packs WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("内容包"))?;
    let version = input.version.unwrap_or(current);
    let (mirrors,): (Value,) = sqlx::query_as("SELECT mirrors FROM pack_versions WHERE pack_id = $1 AND version = $2 FOR UPDATE")
        .bind(id)
        .bind(version)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("版本"))?;
    let mut list: Vec<Value> = mirrors.as_array().cloned().unwrap_or_default();
    list.retain(|m| m.get("name").and_then(Value::as_str) != Some(name.as_str()));
    list.push(json!({ "name": name, "url": input.url }));
    if list.len() > 5 {
        return Err(AppError::BadRequest("每个版本最多 5 个镜像".into()));
    }
    sqlx::query("UPDATE pack_versions SET mirrors = $3 WHERE pack_id = $1 AND version = $2")
        .bind(id)
        .bind(version)
        .bind(Value::Array(list.clone()))
        .execute(&mut *tx)
        .await?;
    audit(&mut tx, &admin, "pack.mirror", "pack", id, format!("v{version} {name}")).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "version": version, "mirrors": list })))
}

/// 后台列表包含草稿，并返回可编辑的 Markdown 原文。
async fn admin_list_projects(State(state): State<AppState>, _admin: AuthAdmin) -> AppResult<Json<Value>> {
    let rows: Vec<(String, String, String, String, Value, String, i32)> = sqlx::query_as(
        "SELECT slug, name, summary, body_md, links, status, sort_order FROM projects ORDER BY sort_order, updated_at DESC",
    )
    .fetch_all(&state.pool)
    .await?;
    let items: Vec<Value> = rows
        .into_iter()
        .map(|(slug, name, summary, body_md, links, status, sort_order)| {
            json!({ "slug": slug, "name": name, "summary": summary, "body_md": body_md, "links": links, "status": status, "sort_order": sort_order })
        })
        .collect();
    Ok(Json(json!({ "items": items })))
}

async fn admin_list_weekly(State(state): State<AppState>, _admin: AuthAdmin) -> AppResult<Json<Value>> {
    let rows: Vec<(String, String, String, Value, String)> =
        sqlx::query_as("SELECT week, title, summary, items, status FROM weekly_issues ORDER BY week DESC LIMIT 100")
            .fetch_all(&state.pool)
            .await?;
    let items: Vec<Value> = rows
        .into_iter()
        .map(|(week, title, summary, items, status)| json!({ "week": week, "title": title, "summary": summary, "items": items, "status": status }))
        .collect();
    Ok(Json(json!({ "items": items })))
}

#[derive(Deserialize)]
pub struct ProjectInput {
    name: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    body_md: String,
    #[serde(default)]
    links: Vec<Value>,
    status: Option<String>,
    sort_order: Option<i32>,
}

async fn admin_put_project(
    State(state): State<AppState>,
    AuthAdmin(admin): AuthAdmin,
    Path(slug): Path<String>,
    Json(input): Json<ProjectInput>,
) -> AppResult<Json<Value>> {
    if !content::valid_slug(&slug) {
        return Err(AppError::BadRequest("项目 id 只能用小写字母、数字、连字符和下划线".into()));
    }
    let name = clean_text(&input.name, "名称", 60, true)?;
    let summary = clean_text(&input.summary, "简介", 300, false)?;
    let status = input.status.as_deref().unwrap_or("published");
    if !["draft", "published"].contains(&status) {
        return Err(AppError::BadRequest("状态只能是 draft 或 published".into()));
    }
    let body_html = markdown::render(&input.body_md, true);
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "INSERT INTO projects (slug, name, summary, body_md, body_html, links, status, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (slug) DO UPDATE SET name = $2, summary = $3, body_md = $4, body_html = $5, links = $6,
             status = $7, sort_order = $8, updated_at = now()",
    )
    .bind(&slug)
    .bind(&name)
    .bind(&summary)
    .bind(&input.body_md)
    .bind(&body_html)
    .bind(Value::Array(input.links))
    .bind(status)
    .bind(input.sort_order.unwrap_or(0))
    .execute(&mut *tx)
    .await?;
    audit(&mut tx, &admin, "project.put", "project", &slug, status).await?;
    tx.commit().await?;
    Ok(Json(json!({ "slug": slug })))
}

#[derive(Deserialize)]
pub struct WeeklyInput {
    title: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    items: Vec<Value>,
    status: Option<String>,
}

async fn admin_put_weekly(
    State(state): State<AppState>,
    AuthAdmin(admin): AuthAdmin,
    Path(week): Path<String>,
    Json(input): Json<WeeklyInput>,
) -> AppResult<Json<Value>> {
    if !content::valid_week(&week) {
        return Err(AppError::BadRequest("周标识形如 2026-W44".into()));
    }
    let title = clean_text(&input.title, "标题", 60, true)?;
    let summary = clean_text(&input.summary, "导语", 500, false)?;
    let status = input.status.as_deref().unwrap_or("draft");
    if !["draft", "published"].contains(&status) {
        return Err(AppError::BadRequest("状态只能是 draft 或 published".into()));
    }
    if input.items.len() > 30 {
        return Err(AppError::BadRequest("每期最多 30 条".into()));
    }
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "INSERT INTO weekly_issues (week, title, summary, items, status, published_at)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $5 = 'published' THEN now() END)
         ON CONFLICT (week) DO UPDATE SET title = $2, summary = $3, items = $4, status = $5,
             published_at = CASE WHEN $5 = 'published' THEN COALESCE(weekly_issues.published_at, now()) END,
             updated_at = now()",
    )
    .bind(&week)
    .bind(&title)
    .bind(&summary)
    .bind(Value::Array(input.items))
    .bind(status)
    .execute(&mut *tx)
    .await?;
    audit(&mut tx, &admin, "weekly.put", "weekly", &week, status).await?;
    tx.commit().await?;
    Ok(Json(json!({ "week": week })))
}

#[cfg(test)]
#[path = "content_tests.rs"]
mod content_tests;

/// 社区收藏、回复卡与私有备份共用的公开可读快照；不返回安装包清单正文。
/// 指定 pack 版本时还要求该版本真实存在，未知/不可读内容统一返回 None。
pub(crate) async fn public_content_card(
    state: &AppState,
    kind: &str,
    id: i64,
    version: Option<i32>,
) -> AppResult<Option<Value>> {
    if id<=0 || version.is_some_and(|v|v<=0) {return Ok(None);}
    let result=match kind {
        "pack"=>{
            let pack=match find_pack(state,id).await {
                Ok(pack)=>pack,
                Err(AppError::NotFound(_))=>return Ok(None),
                Err(error)=>return Err(error),
            };
            if !visible(state,&pack,None).await? {return Ok(None);}
            if let Some(version)=version {
                let (exists,):(bool,)=sqlx::query_as("SELECT EXISTS(SELECT 1 FROM pack_versions WHERE pack_id=$1 AND version=$2)").bind(id).bind(version).fetch_one(&state.pool).await?;
                if !exists {return Ok(None);}
            }
            let mut value=pack.json(state);
            if let Some(version)=version {value["version"]=json!(version);}
            Ok(Some(value))
        },
        "scheme" if version.is_none()=>match get_scheme(State(state.clone()),Path(id)).await {
            Ok(Json(value))=>Ok(Some(value)),
            Err(AppError::NotFound(_))=>Ok(None),
            Err(error)=>Err(error),
        },
        _=>Err(AppError::BadRequest("内容类型只能是 pack 或 scheme，方案不支持版本参数".into())),
    };
    result
}
