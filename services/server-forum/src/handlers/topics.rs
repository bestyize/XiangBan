use super::attachments::{self, AttachmentItem};
use crate::{
    auth::{AuthUser, MaybeUser},
    error::{AppError, AppResult},
    markdown,
    models::{self, ListFilter, Page, Reader, TopicItem, TRUST_NAMES},
    state::AppState,
    users,
};
use axum::{
    extract::{Path, Query, State},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

pub async fn list(
    State(state): State<AppState>,
    MaybeUser(user): MaybeUser,
    Query(mut f): Query<ListFilter>,
) -> AppResult<Json<Page<TopicItem>>> {
    f.reader = Reader::from_user(user.as_ref());
    if f.following == Some(true) {
        let user = user.as_ref().ok_or_else(|| AppError::Unauthorized("请先登录".into()))?;
        if user.status == "banned" {
            return Err(AppError::Forbidden("账号已被封禁".into()));
        }
        f.followed_by = Some(user.uid);
    }
    Ok(Json(crate::discussion_images::topic_page(&state, &f).await?))
}

#[derive(Serialize)]
pub struct TopicDetail {
    #[serde(flatten)]
    pub topic: TopicItem,
    pub body_html: String,
    pub body_md: String,
    pub attachments: Vec<AttachmentItem>,
    pub viewer: Viewer,
}

#[derive(Serialize, Default)]
pub struct Viewer {
    pub liked: bool,
    pub bookmarked: bool,
    pub can_edit: bool,
    pub can_reply: bool,
    /// 守护者可以将正常状态的帖子置顶到全站、一级板块或二级板块。
    pub can_pin: bool,
}

pub async fn get(State(state): State<AppState>, MaybeUser(user): MaybeUser, Path(id): Path<i64>) -> AppResult<Json<TopicDetail>> {
    let mut topic = models::get_topic(&state.pool, id).await?.ok_or_else(|| AppError::not_found("帖子"))?;
    if topic.poll.is_some() {
        topic.poll = models::load_polls(&state.pool, &[id], user.as_ref().map(|u| u.uid)).await?.remove(&id);
    }
    let is_author = user.as_ref().is_some_and(|u| u.uid == topic.author.uid);
    if topic.status != "normal" && !is_author {
        return Err(AppError::not_found("帖子"));
    }
    // 阅读权限在读正文、记浏览数之前检查。
    Reader::from_user(user.as_ref()).check(topic.min_read_level, topic.author.uid)?;
    let (body_html, body_md): (String, String) =
        sqlx::query_as("SELECT body_html, body_md FROM topics WHERE id = $1").bind(id).fetch_one(&state.pool).await?;

    sqlx::query("UPDATE topics SET view_count = view_count + 1 WHERE id = $1").bind(id).execute(&state.pool).await?;

    let mut viewer = Viewer::default();
    if let Some(u) = &user {
        // 第一次读这个帖子才计入阅读数，用于自动升级。
        let inserted = sqlx::query("INSERT INTO topic_reads (uid, topic_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
            .bind(u.uid)
            .bind(id)
            .execute(&state.pool)
            .await?
            .rows_affected();
        if inserted > 0 {
            sqlx::query("UPDATE users SET read_count = read_count + 1 WHERE uid = $1").bind(u.uid).execute(&state.pool).await?;
            users::maybe_promote(&state.pool, &state.config.trust, u.uid).await?;
        }
        let (liked, bookmarked): (bool, bool) = sqlx::query_as(
            "SELECT EXISTS(SELECT 1 FROM likes WHERE target_type = 'topic' AND target_id = $1 AND uid = $2),
                    EXISTS(SELECT 1 FROM bookmarks WHERE topic_id = $1 AND uid = $2)",
        )
        .bind(id)
        .bind(u.uid)
        .fetch_one(&state.pool)
        .await?;
        let writable = u.status != "banned" && users::ensure_can_write(u).is_ok();
        viewer = Viewer {
            liked,
            bookmarked,
            can_edit: is_author && !topic.locked && writable,
            can_reply: !topic.locked && writable,
            can_pin: u.trust_level >= GUARDIAN_LEVEL && topic.status == "normal",
        };
    }
    let attachments = attachments::list_for_topic(&state.pool, id, user.as_ref().map(|u| u.uid)).await?;
    let uid = user.as_ref().map(|u| u.uid);
    let body_html = match uid.filter(|_| topic.min_read_level > 0) {
        Some(uid) => crate::discussion_images::ImageView::new(&state, id, uid).html(&body_html),
        None => body_html,
    };
    crate::discussion_images::sign_topic(&state, &mut topic, uid);
    Ok(Json(TopicDetail { topic, body_html, body_md, attachments, viewer }))
}

#[derive(Deserialize)]
pub struct TopicInput {
    /// Optional identifier retained by the composer until the create response arrives.
    pub request_id: Option<Uuid>,
    pub category_id: Option<i32>,
    pub section: Option<String>,
    #[serde(default)]
    pub title: String,
    pub body: String,
    #[serde(default)]
    pub tags: Vec<String>,
    /// 谁能读：0 所有人，1 成员以上，2 老用户以上，3 守护者以上。
    /// 不能超过发帖人自己的信任等级。发帖不传按 0，编辑不传保持原样。
    pub min_read_level: Option<i16>,
    /// 先用 `POST /attachments` 上传得到 id。发帖不传按没有附件，编辑不传保持原样，传了就以这个列表为准。
    pub attachment_ids: Option<Vec<Uuid>>,
    pub attachment_prices: Option<Vec<attachments::AttachmentPriceInput>>,
    pub help: Option<super::help::HelpInput>,
    /// 只能在发帖时创建，之后不能改选项。
    pub poll: Option<PollInput>,
}

impl TopicInput {
    fn category_id(&self) -> AppResult<Option<i32>> {
        if self.category_id.is_none() && self.section.as_deref() != Some("discuss") {
            return Err(AppError::BadRequest("请选择发帖栏目".into()));
        }
        Ok(self.category_id)
    }
}

#[derive(Deserialize)]
pub struct PollInput {
    pub options: Vec<String>,
    /// 投票持续几天；不传表示一直开放。
    pub days: Option<i64>,
}

fn clean_poll(input: &PollInput) -> AppResult<(Vec<String>, Option<chrono::DateTime<chrono::Utc>>)> {
    let options: Vec<String> = input.options.iter().map(|o| o.trim().to_string()).collect();
    if !(2..=6).contains(&options.len()) {
        return Err(AppError::BadRequest("投票需要 2～6 个选项".into()));
    }
    if options.iter().any(|o| o.is_empty() || o.chars().count() > 40) {
        return Err(AppError::BadRequest("每个选项需要 1～40 个字".into()));
    }
    let mut unique = options.clone();
    unique.sort();
    unique.dedup();
    if unique.len() != options.len() {
        return Err(AppError::BadRequest("选项不能重复".into()));
    }
    let closes_at = match input.days {
        Some(d) if (1..=30).contains(&d) => Some(chrono::Utc::now() + chrono::Duration::days(d)),
        Some(_) => return Err(AppError::BadRequest("投票时长为 1～30 天".into())),
        None => None,
    };
    Ok((options, closes_at))
}

/// 守护者（站务人员）的信任等级。
pub const GUARDIAN_LEVEL: i16 = 3;

/// 发帖到某个分类需要的信任等级：「仅管理员可发」的分类要守护者，其余看分类的最低发帖等级。
///
/// 论坛的管理后台账号和论坛用户是两套体系，后台账号发不了帖，所以「仅管理员可发」实际指的是守护者。
pub fn required_post_level(min_post_level: i16, admin_only: bool) -> i16 {
    if admin_only {
        GUARDIAN_LEVEL
    } else {
        min_post_level.clamp(0, GUARDIAN_LEVEL)
    }
}

fn level_error(admin_only: bool, need: i16) -> AppError {
    AppError::Forbidden(if admin_only {
        "这个分类只有守护者（站务人员）可以发帖".into()
    } else {
        format!("这个分类需要信任等级 {need} 才能发帖")
    })
}

#[derive(sqlx::FromRow)]
struct CategoryRules {
    id: i32,
    min_post_level: i16,
    admin_only: bool,
    has_children: bool,
    casual: bool,
    posting_available: bool,
}

async fn category_rules<'e>(db: impl sqlx::PgExecutor<'e>, id: Option<i32>) -> AppResult<CategoryRules> {
    sqlx::query_as(
        "SELECT c.id, c.min_post_level, c.admin_only,
                EXISTS(SELECT 1 FROM categories k WHERE k.parent_id = c.id) AS has_children,
                (c.allow_short_title OR c.slug = 'casual' OR EXISTS(SELECT 1 FROM categories p WHERE p.id = c.parent_id AND p.slug = 'casual')) AS casual,
                c.status='active' AND c.posting_enabled AND NOT EXISTS(SELECT 1 FROM categories p WHERE p.id=c.parent_id AND (p.status<>'active' OR NOT p.posting_enabled)) AS posting_available
         FROM categories c WHERE c.id = $1 OR c.id = (SELECT category_id FROM category_redirects WHERE old_id = $1)
             OR ($1 IS NULL AND c.slug = 'discuss')
         ORDER BY (c.id = $1) DESC LIMIT 1",
    )
    .bind(id)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| AppError::BadRequest("分类不存在".into()))
}

pub(super) fn clean_title(raw: &str) -> AppResult<String> {
    let title = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let len = title.chars().count();
    if !(4..=80).contains(&len) {
        return Err(AppError::BadRequest("标题需要 4-80 个字".into()));
    }
    Ok(title)
}

/// Only casual notes allow an absent or short headline. Moving to another board revalidates it.
fn clean_topic_title(raw: &str, casual: bool) -> AppResult<String> {
    if !casual { return clean_title(raw); }
    let title = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.chars().count() > 80 {
        return Err(AppError::BadRequest("标题最多 80 个字".into()));
    }
    Ok(title)
}

pub(super) fn clean_body(raw: &str, min: usize) -> AppResult<String> {
    let body = raw.trim().to_string();
    let len = body.chars().count();
    if len < min || len > 20_000 {
        return Err(AppError::BadRequest(format!("正文需要 {min}-20000 个字")));
    }
    Ok(body)
}

/// 标签的统一写法：去掉 #、小写、空白换成连字符。空串返回 None。
pub fn normalize_tag(raw: &str) -> Option<String> {
    let t = raw.trim().trim_start_matches('#').to_lowercase().split_whitespace().collect::<Vec<_>>().join("-");
    (!t.is_empty()).then_some(t)
}

pub(super) fn clean_tags(raw: &[String]) -> AppResult<Vec<String>> {
    let mut tags: Vec<String> = Vec::new();
    for t in raw.iter().filter_map(|t| normalize_tag(t)) {
        if t.chars().count() > 20 {
            return Err(AppError::BadRequest("每个标签最多 20 个字".into()));
        }
        if !tags.contains(&t) {
            tags.push(t);
        }
    }
    if tags.len() > 5 {
        return Err(AppError::BadRequest("最多 5 个标签".into()));
    }
    Ok(tags)
}

async fn save_tags(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, topic_id: i64, tags: &[String]) -> AppResult<()> {
    sqlx::query("DELETE FROM topic_tags WHERE topic_id = $1").bind(topic_id).execute(&mut **tx).await?;
    let mut tags: Vec<_> = tags.iter().collect();
    tags.sort_unstable();
    for tag in tags {
        let (tag_id,): (i32,) = sqlx::query_as(
            "INSERT INTO tags (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id",
        )
        .bind(tag)
        .fetch_one(&mut **tx)
        .await?;
        sqlx::query("INSERT INTO topic_tags (topic_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
            .bind(topic_id)
            .bind(tag_id)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

/// 阅读权限只能设到不超过自己的信任等级。`current` 是编辑时帖子原来的值：保持不变总是允许
/// （比如发帖人后来被降级，编辑其他内容时不应该被迫改阅读权限）。
fn clean_read_level(wanted: Option<i16>, user_level: i16, current: Option<i16>) -> AppResult<i16> {
    let level = match wanted {
        Some(l) => l,
        None => return Ok(current.unwrap_or(0)),
    };
    if !(0..=3).contains(&level) {
        return Err(AppError::BadRequest("阅读权限无效".into()));
    }
    if level > user_level.clamp(0, 3) && Some(level) != current {
        return Err(AppError::Forbidden(format!(
            "阅读权限最高只能设到你自己的等级「{}」",
            TRUST_NAMES[user_level.clamp(0, 3) as usize]
        )));
    }
    Ok(level)
}

pub async fn create(State(state): State<AppState>, auth: AuthUser, Json(input): Json<TopicInput>) -> AppResult<Json<Value>> {
    let user = &auth.user;
    let mut tx = state.pool.begin().await?;
    if let Some(request_id) = input.request_id {
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
            .bind(format!("topic-publish:{}:{request_id}", user.uid)).execute(&mut *tx).await?;
        let existing = sqlx::query_scalar::<_, i64>("SELECT id FROM topics WHERE author_uid=$1 AND publish_request_id=$2")
            .bind(user.uid).bind(request_id).fetch_optional(&mut *tx).await?;
        if let Some(id) = existing {
            tx.commit().await?;
            return Ok(Json(json!({ "id": id })));
        }
    }
    users::ensure_can_write(user)?;
    let cat = category_rules(&mut *tx, input.category_id()?).await?;
    if !cat.posting_available { return Err(AppError::Forbidden("该分类已停用或已关闭发帖".into())); }
    if cat.has_children {
        return Err(AppError::BadRequest("请选择具体的二级分类".into()));
    }
    let need = required_post_level(cat.min_post_level, cat.admin_only);
    if user.trust_level < need {
        return Err(level_error(cat.admin_only, need));
    }
    users::ensure_daily_quota(&mut *tx, user, "topics", &state.config.trust.daily_topics, "发帖").await?;

    let title = clean_topic_title(&input.title, cat.casual)?;
    let body = clean_body(&input.body, 10)?;
    let tags = clean_tags(&input.tags)?;
    let read_level = clean_read_level(input.min_read_level, user.trust_level, None)?;
    let review = crate::moderation::screen(&mut *tx, &[&title, &body]).await?;
    let trusted = user.trust_level >= 1;
    let html = markdown::render(&body, trusted);
    let excerpt = if cat.casual { markdown::article_excerpt(&body, 140) } else { markdown::excerpt(&body, 140) };
    let images = markdown::site_images(&body, 3);
    let poll = input.poll.as_ref().map(clean_poll).transpose()?;

    let (id,): (i64,) = sqlx::query_as(
        "INSERT INTO topics (category_id, author_uid, title, body_md, body_html, excerpt, min_read_level, images, publish_request_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id",
    )
    .bind(cat.id)
    .bind(user.uid)
    .bind(&title)
    .bind(&body)
    .bind(&html)
    .bind(&excerpt)
    .bind(read_level)
    .bind(&images)
    .bind(input.request_id)
    .fetch_one(&mut *tx)
    .await?;
    if let Some((options, closes_at)) = &poll {
        sqlx::query("INSERT INTO polls (topic_id, options, closes_at) VALUES ($1, $2, $3)")
            .bind(id)
            .bind(options)
            .bind(closes_at)
            .execute(&mut *tx)
            .await?;
    }
    if let Some(ids) = &input.attachment_ids {
        attachments::set_for_topic(&mut tx, id, user.uid, ids).await?;
    }
    if let Some(prices) = &input.attachment_prices {
        attachments::set_prices(&mut tx, id, user.uid, prices).await?;
    }
    super::help::create_for_topic(&mut tx, id, user.uid, cat.id, input.help.as_ref()).await?;
    if let Some(word) = &review {
        crate::moderation::enqueue(&mut tx, "topic", id, &format!("命中复核词：{word}")).await?;
    }
    {
        use crate::notifications::{self as n, Note};
        let excerpt = markdown::excerpt(&body, 80);
        let note = Note { kind: n::MENTION, actor: Some(user.uid), topic_id: Some(id), post_id: None, pack_id: None, title: &title, excerpt: &excerpt };
        n::notify_mentions(&mut tx, &body, user.uid, &[], &note).await?;
    }
    save_tags(&mut tx, id, &tags).await?;
    // New topics have a zero score until the first interaction or scheduled refresh.
    tx.commit().await?;
    Ok(Json(json!({ "id": id })))
}

#[derive(Deserialize)]
#[serde(untagged)]
pub enum TopicEdit {
    Checked { expected_revision: chrono::DateTime<chrono::Utc>, value: TopicInput },
    Form(TopicInput),
}

pub async fn update(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<i64>,
    Json(edit): Json<TopicEdit>,
) -> AppResult<Json<Value>> {
    let (expected, input) = match edit {
        TopicEdit::Checked { expected_revision, value } => (Some(expected_revision), value),
        TopicEdit::Form(value) => (None, value),
    };
    let user = &auth.user;
    users::ensure_can_write(user)?;
    let topic = models::get_topic(&state.pool, id).await?.ok_or_else(|| AppError::not_found("帖子"))?;
    if topic.author.uid != user.uid || topic.status == "deleted" {
        return Err(AppError::Forbidden("只能编辑自己的帖子".into()));
    }
    if topic.locked {
        return Err(AppError::Forbidden("帖子已锁定，不能编辑".into()));
    }
    let cat = category_rules(&state.pool, input.category_id()?).await?;
    if cat.has_children {
        return Err(AppError::BadRequest("不能移动到这个分类".into()));
    }
    // 留在原分类总是允许（比如守护者后来被降级，仍然能改自己发的公告）；
    // 换到别的分类要有和在那里发帖一样的等级，否则等于绕过发帖限制。
    if cat.id != topic.category.id {
        if !cat.posting_available { return Err(AppError::Forbidden("目标分类已停用或已关闭发帖".into())); }
        let need = required_post_level(cat.min_post_level, cat.admin_only);
        if user.trust_level < need {
            return Err(level_error(cat.admin_only, need));
        }
    }
    // Preserve an existing heading from a retired short-title board when the author leaves it unchanged.
    let unchanged_title = cat.id == topic.category.id && input.title == topic.title;
    let title = clean_topic_title(&input.title, cat.casual || unchanged_title)?;
    let body = clean_body(&input.body, 10)?;
    let tags = clean_tags(&input.tags)?;
    let read_level = clean_read_level(input.min_read_level, user.trust_level, Some(topic.min_read_level))?;
    let review = crate::moderation::screen(&state.pool, &[&title, &body]).await?;
    let html = markdown::render(&body, user.trust_level >= 1);
    let excerpt = if cat.casual { markdown::article_excerpt(&body, 140) } else { markdown::excerpt(&body, 140) };

    let mut tx = state.pool.begin().await?;
    let updated = sqlx::query(
        "UPDATE topics SET category_id = $2, title = $3, body_md = $4, body_html = $5, excerpt = $6, min_read_level = $7,
            visible_in_active_lists = category_id <> $2 OR visible_in_active_lists,
            on_home = category_id <> $2 OR on_home,
            images = $8, edited_at = clock_timestamp()
         WHERE id = $1 AND NOT locked AND status <> 'deleted'
           AND ($9::timestamptz IS NULL OR (COALESCE(edited_at, created_at) = $9 AND category_id = $10))",
    )
    .bind(id)
    .bind(cat.id)
    .bind(&title)
    .bind(&body)
    .bind(&html)
    .bind(&excerpt)
    .bind(read_level)
    .bind(markdown::site_images(&body, 3))
    .bind(expected)
    .bind(cat.id)
    .execute(&mut *tx)
    .await?;
    if updated.rows_affected() == 0 {
        return Err(AppError::Conflict("帖子已变更，请重新读取后编辑".into()));
    }
    super::help::ensure_category(&mut tx, id, cat.id).await?;
    let removed = match &input.attachment_ids {
        Some(ids) => attachments::set_for_topic(&mut tx, id, user.uid, ids).await?,
        None => Vec::new(),
    };
    if let Some(prices) = &input.attachment_prices {
        attachments::set_prices(&mut tx, id, user.uid, prices).await?;
    }
    if let Some(word) = &review {
        crate::moderation::enqueue(&mut tx, "topic", id, &format!("命中复核词：{word}")).await?;
    }
    save_tags(&mut tx, id, &tags).await?;
    tx.commit().await?;
    attachments::remove_files(&state.config.upload_dir, &removed).await;
    Ok(Json(json!({ "id": id })))
}

pub async fn delete(State(state): State<AppState>, auth: AuthUser, Path(id): Path<i64>) -> AppResult<Json<Value>> {
    let mut tx = state.pool.begin().await?;
    let done = sqlx::query("UPDATE topics SET status = 'deleted' WHERE id = $1 AND author_uid = $2 AND status <> 'deleted'")
        .bind(id)
        .bind(auth.user.uid)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if done == 0 {
        return Err(AppError::Forbidden("只能删除自己的帖子".into()));
    }
    super::help::refund(&mut tx, id, "closed").await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

/// 守护者置顶或取消置顶。后台账号和论坛用户是两套体系，这里的操作同样写进审计日志，操作人记为「守护者:昵称」。
async fn set_pinned(state: &AppState, auth: &AuthUser, id: i64, pinned: bool, requested_scope: Option<&str>) -> AppResult<Json<Value>> {
    let user = &auth.user;
    if user.trust_level < GUARDIAN_LEVEL {
        return Err(AppError::Forbidden("只有守护者（站务人员）可以置顶帖子".into()));
    }
    users::ensure_can_write(user)?;
    let mut tx = state.pool.begin().await?;
    let (status, was, old_scope): (String, bool, String) = sqlx::query_as("SELECT status, pinned, pin_scope FROM topics WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("帖子"))?;
    if status != "normal" {
        return Err(AppError::Conflict("只有正常状态的帖子可以置顶".into()));
    }
    let scope = if pinned { requested_scope.unwrap_or("site") } else { "none" };
    if pinned && !matches!(scope, "site" | "parent" | "category") {
        return Err(AppError::BadRequest("置顶范围只能是全站、一级板块或二级板块".into()));
    }
    if pinned && scope == "category" {
        let (allowed,): (bool,) = sqlx::query_as(
            "SELECT c.parent_id IS NOT NULL OR c.section <> 'resources'
             FROM topics t JOIN categories c ON c.id = t.category_id WHERE t.id = $1",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        if !allowed {
            return Err(AppError::BadRequest("请选择适用于当前板块的置顶范围".into()));
        }
    }
    if was != pinned || old_scope != scope {
        sqlx::query("UPDATE topics SET pinned = $2, pin_scope = $3 WHERE id = $1")
            .bind(id)
            .bind(pinned)
            .bind(scope)
            .execute(&mut *tx)
            .await?;
        sqlx::query("INSERT INTO admin_audit (admin, action, target_type, target_id, detail) VALUES ($1, $2, 'topic', $3, $4)")
            .bind(format!("守护者:{}", user.nickname))
            .bind(if pinned { "topic.pin" } else { "topic.unpin" })
            .bind(id.to_string())
            .bind(format!("uid {}; pin_scope={}", user.uid, scope))
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(Json(json!({ "pinned": pinned, "pin_scope": scope })))
}

#[derive(Deserialize, Default)]
pub struct PinInput {
    pub scope: Option<String>,
}

pub async fn pin(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<i64>,
    input: Option<Json<PinInput>>,
) -> AppResult<Json<Value>> {
    let scope = input.and_then(|Json(body)| body.scope);
    set_pinned(&state, &auth, id, true, Some(scope.as_deref().unwrap_or("site"))).await
}

pub async fn unpin(State(state): State<AppState>, auth: AuthUser, Path(id): Path<i64>) -> AppResult<Json<Value>> {
    set_pinned(&state, &auth, id, false, None).await
}
#[derive(Deserialize)]
pub struct PreviewInput {
    pub body: String,
}

pub async fn preview(State(state): State<AppState>, auth: AuthUser, Json(input): Json<PreviewInput>) -> AppResult<Json<Value>> {
    if input.body.chars().count() > 20_000 {
        return Err(AppError::BadRequest("内容太长".into()));
    }
    let html = markdown::render(&input.body, auth.user.trust_level >= 1);
    // Preview can also render the author's own images from a previously restricted post.
    let html = crate::discussion_images::ImageView::new(&state, 0, auth.user.uid).preview_html(html).await?;
    Ok(Json(json!({ "html": html })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn casual_titles_are_optional_without_relaxing_other_boards() {
        assert_eq!(clean_topic_title("  \n", true).unwrap(), "");
        assert_eq!(clean_topic_title("雨", true).unwrap(), "雨");
        assert_eq!(clean_topic_title("  周末  出游 ", true).unwrap(), "周末 出游");
        assert!(clean_topic_title(&"😀".repeat(80), true).is_ok());
        assert!(clean_topic_title(&"字".repeat(81), true).is_err());
        assert!(clean_topic_title("", false).is_err());
        assert!(clean_topic_title("雨", false).is_err());
        assert_eq!(clean_topic_title("完整的标题", false).unwrap(), "完整的标题");
    }

    #[test]
    fn read_level_cannot_exceed_own_trust_level() {
        // 发帖：不传默认公开；不超过自己等级都行
        assert_eq!(clean_read_level(None, 1, None).unwrap(), 0);
        assert_eq!(clean_read_level(Some(0), 1, None).unwrap(), 0);
        assert_eq!(clean_read_level(Some(1), 1, None).unwrap(), 1);
        // 超过自己等级被拒绝，并说明自己是什么等级
        let err = clean_read_level(Some(2), 1, None).unwrap_err().to_string();
        assert!(err.contains("成员"), "{err}");
        assert!(clean_read_level(Some(3), 2, None).is_err());
        assert_eq!(clean_read_level(Some(3), 3, None).unwrap(), 3);
        // 越界的值
        assert!(clean_read_level(Some(-1), 3, None).is_err());
        assert!(clean_read_level(Some(4), 3, None).is_err());
    }

    #[test]
    fn editing_keeps_the_existing_read_level_unless_changed() {
        // 编辑不传：保持原样
        assert_eq!(clean_read_level(None, 1, Some(2)).unwrap(), 2);
        // 发帖人后来被降级：原来的阅读权限原样保留是允许的，但不能借编辑设成别的更高值
        assert_eq!(clean_read_level(Some(2), 1, Some(2)).unwrap(), 2);
        assert!(clean_read_level(Some(3), 1, Some(2)).is_err());
        // 往下调总是允许
        assert_eq!(clean_read_level(Some(0), 1, Some(2)).unwrap(), 0);
    }

    #[test]
    fn required_post_level_treats_admin_only_as_guardian() {
        // 普通分类看最低发帖等级
        assert_eq!(required_post_level(1, false), 1);
        assert_eq!(required_post_level(0, false), 0);
        assert_eq!(required_post_level(3, false), 3);
        // 「仅管理员可发」= 守护者，不管最低发帖等级怎么设
        assert_eq!(required_post_level(1, true), 3);
        assert_eq!(required_post_level(0, true), 3);
        // 越界的最低发帖等级被夹在 0..=3
        assert_eq!(required_post_level(9, false), 3);
        assert_eq!(required_post_level(-1, false), 0);
        // 守护者能发，TL2 不能
        assert!(3 >= required_post_level(1, true));
        assert!(2 < required_post_level(1, true));
    }

    #[test]
    fn level_error_names_the_right_requirement() {
        assert!(level_error(true, 3).to_string().contains("守护者"));
        assert!(level_error(false, 2).to_string().contains("等级 2"));
    }

    #[test]
    fn normalize_tag_is_idempotent() {
        assert_eq!(normalize_tag(" #Windows "), Some("windows".into()));
        assert_eq!(normalize_tag("cc 授权"), Some("cc-授权".into()));
        assert_eq!(normalize_tag("  "), None);
        assert_eq!(normalize_tag("#"), None);
        let once = normalize_tag("Open AI").unwrap();
        assert_eq!(normalize_tag(&once), Some(once));
    }

    #[test]
    fn tags_are_normalized() {
        let tags = clean_tags(&["#Claude".into(), "claude".into(), " Open AI ".into(), "".into()]).unwrap();
        assert_eq!(tags, vec!["claude", "open-ai"]);
        assert!(clean_tags(&(0..6).map(|i| format!("t{i}")).collect::<Vec<_>>()).is_err());
    }
    #[tokio::test]
    async fn posting_policy_respects_category_and_parent_state() -> Result<(), Box<dyn std::error::Error>> {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else { return Ok(()); };
        let schema = format!("posting_policy_{}",uuid::Uuid::new_v4().simple());
        let admin=sqlx::PgPool::connect(&url).await?;
        sqlx::query(&format!("CREATE SCHEMA {schema}")).execute(&admin).await?;
        let pool=crate::db::connect(&url,Some(&schema)).await?;
        crate::db::migrate(&pool).await?;
        let (parent,):(i32,)=sqlx::query_as("INSERT INTO categories(slug,name) VALUES('parent','Parent') RETURNING id").fetch_one(&pool).await?;
        let (child,):(i32,)=sqlx::query_as("INSERT INTO categories(slug,name,parent_id) VALUES('child','Child',$1) RETURNING id").bind(parent).fetch_one(&pool).await?;
        assert!(category_rules(&pool, Some(child)).await?.posting_available);
        sqlx::query("UPDATE categories SET posting_enabled=false WHERE id=$1").bind(parent).execute(&pool).await?;
        assert!(!category_rules(&pool, Some(child)).await?.posting_available);
        sqlx::query("UPDATE categories SET posting_enabled=true,status='archived' WHERE id=$1").bind(parent).execute(&pool).await?;
        assert!(!category_rules(&pool, Some(child)).await?.posting_available);
        sqlx::query("UPDATE categories SET status='active' WHERE id=$1").bind(parent).execute(&pool).await?;
        sqlx::query("UPDATE categories SET posting_enabled=false WHERE id=$1").bind(child).execute(&pool).await?;
        assert!(!category_rules(&pool, Some(child)).await?.posting_available);
        pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {schema} CASCADE")).execute(&admin).await?;
        Ok(())
    }

}

