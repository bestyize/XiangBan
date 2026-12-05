mod admin_auth;
mod auth;
mod config;
mod db;
#[cfg(test)]
mod tests;
mod ws;

use admin_auth::{constant_time_eq, issue_admin_token, AdminIdentity};
use auth::{AuthUser, JwksVerifier, OptionalUser};
use axum::{
    extract::{DefaultBodyLimit, Path, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::{delete, get, post, put},
    Json, Router,
};
use config::AppConfig;
use db::{
    CreateOfficialPatternInput, CreateShareInput, CreateWorkInput, PindouStore, ShareDetail,
    StoreError, UpdateOfficialPatternInput, UpsertDraftInput,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use tower_http::{
    cors::{Any, CorsLayer},
    services::ServeDir,
    trace::TraceLayer,
};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};
use ws::{ws_room_handler, RoomHubManager};

pub struct AppState {
    pub config: AppConfig,
    pub store: PindouStore,
    pub verifier: JwksVerifier,
    pub rooms: RoomHubManager,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShareResponse {
    #[serde(flatten)]
    share: ShareDetail,
    url: String,
}

fn map_err(err: StoreError) -> (StatusCode, Json<Value>) {
    match err {
        StoreError::BadRequest(msg) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": true, "code": "bad_request", "message": msg })),
        ),
        StoreError::Forbidden(msg) => (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": true, "code": "forbidden", "message": msg })),
        ),
        StoreError::NotFound(msg) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": true, "code": "not_found", "message": msg })),
        ),
        StoreError::Conflict(msg) => (
            StatusCode::CONFLICT,
            Json(json!({ "error": true, "code": "conflict", "message": msg })),
        ),
        StoreError::Internal(msg) => {
            tracing::error!(error = %msg, "store error");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({
                    "error": true,
                    "code": "internal_error",
                    "message": "服务暂时不可用，请稍后重试"
                })),
            )
        }
    }
}

async fn health() -> Json<Value> {
    Json(json!({ "ok": true, "service": "server-pindou" }))
}

async fn api_config(State(state): State<Arc<AppState>>) -> Json<Value> {
    Json(json!({
        "publicOrigin": state.config.public_origin,
        "wsEnabled": true,
        "accountIssuer": state.config.account_issuer,
        "accountApiBase": state.config.account_api_base,
        "accountClientId": state.config.account_client_id,
        "adminEnabled": true,
        "adminPasswordConfigured": state.config.admin_password.is_some(),
        "storage": "sqlite-wal"
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AdminLoginInput {
    username: String,
    password: String,
}

async fn admin_login(
    State(state): State<Arc<AppState>>,
    Json(body): Json<AdminLoginInput>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let Some(expected_password) = state.config.admin_password.as_deref() else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({
                "error": true,
                "code": "admin_not_configured",
                "message": "服务端尚未配置 PINDOU_ADMIN_PASSWORD，无法使用密码登录后台"
            })),
        ));
    };
    let user_ok = constant_time_eq(body.username.trim(), state.config.admin_user.trim());
    let pass_ok = constant_time_eq(&body.password, expected_password);
    if !user_ok || !pass_ok {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({
                "error": true,
                "code": "invalid_credentials",
                "message": "管理员用户名或密码错误"
            })),
        ));
    }
    let (token, expires_at) = issue_admin_token(&state.config.admin_jwt_secret, &state.config.admin_user)
        .map_err(|msg| map_err(StoreError::Internal(msg)))?;
    Ok(Json(json!({
        "token": token,
        "username": state.config.admin_user,
        "expiresAt": expires_at,
    })))
}

async fn admin_me(admin: AdminIdentity) -> Json<Value> {
    Json(json!({
        "ok": true,
        "username": admin.username,
        "via": admin.via,
    }))
}

async fn list_public_patterns(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let items: Vec<_> = state
        .store
        .list_official_patterns(false)
        .map_err(map_err)?
        .into_iter()
        .map(|detail| detail.summary)
        .collect();
    Ok(Json(json!({ "items": items })))
}

async fn get_public_pattern(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let pattern = state
        .store
        .get_official_pattern(&id, false)
        .map_err(map_err)?
        .ok_or_else(|| map_err(StoreError::NotFound("该官方精品图纸不存在或尚未上架".into())))?;
    Ok(Json(json!({ "pattern": pattern })))
}

async fn admin_list_patterns(
    State(state): State<Arc<AppState>>,
    _admin: AdminIdentity,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let items = state
        .store
        .list_official_patterns(true)
        .map_err(map_err)?;
    Ok(Json(json!({ "items": items })))
}

async fn admin_create_pattern(
    State(state): State<Arc<AppState>>,
    admin: AdminIdentity,
    Json(body): Json<CreateOfficialPatternInput>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let pattern = state
        .store
        .create_official_pattern(body, &admin.username)
        .map_err(map_err)?;
    Ok((StatusCode::CREATED, Json(json!({ "pattern": pattern }))))
}

async fn admin_update_pattern(
    State(state): State<Arc<AppState>>,
    _admin: AdminIdentity,
    Path(id): Path<String>,
    Json(body): Json<UpdateOfficialPatternInput>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let pattern = state
        .store
        .update_official_pattern(&id, body)
        .map_err(map_err)?;
    Ok(Json(json!({ "pattern": pattern })))
}

async fn admin_delete_pattern(
    State(state): State<Arc<AppState>>,
    _admin: AdminIdentity,
    Path(id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let deleted = state.store.delete_official_pattern(&id).map_err(map_err)?;
    if !deleted {
        return Err(map_err(StoreError::NotFound(format!(
            "未找到官方图纸「{id}」"
        ))));
    }
    Ok(Json(json!({ "ok": true, "deleted": true, "id": id })))
}

async fn serve_admin_page(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let path = state.config.static_dir.join("admin.html");
    match std::fs::read_to_string(&path) {
        Ok(html) => (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
            html,
        ),
        Err(_) => (
            StatusCode::NOT_FOUND,
            [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
            "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"UTF-8\"><title>管理后台未找到</title></head><body><h1>管理后台页面 admin.html 未部署</h1></body></html>".to_string(),
        ),
    }
}

async fn create_share(
    State(state): State<Arc<AppState>>,
    OptionalUser(user): OptionalUser,
    Json(mut body): Json<CreateShareInput>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let owner_id = user.as_ref().map(AuthUser::user_id_str);
    if body.author_name.trim().is_empty() {
        if let Some(name) = user.as_ref().and_then(|u| u.display_name.as_deref()) {
            body.author_name = name.to_string();
        }
    }

    let share = state
        .store
        .create_share(body, owner_id.as_deref())
        .map_err(map_err)?;
    let url = format!("{}/s/{}", state.config.public_origin, share.code);

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "code": share.code,
            "url": url,
            "share": share,
        })),
    ))
}

async fn get_share(
    State(state): State<Arc<AppState>>,
    Path(code): Path<String>,
) -> Result<Json<ShareResponse>, (StatusCode, Json<Value>)> {
    let share = state
        .store
        .get_share(&code, true)
        .map_err(map_err)?
        .ok_or_else(|| map_err(StoreError::NotFound("该分享作品不存在或已被作者撤回".into())))?;
    let url = format!("{}/s/{}", state.config.public_origin, share.code);
    Ok(Json(ShareResponse { share, url }))
}

async fn fork_share(
    State(state): State<Arc<AppState>>,
    Path(code): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let forks = state
        .store
        .increment_share_fork(&code)
        .map_err(map_err)?
        .ok_or_else(|| map_err(StoreError::NotFound("该分享作品不存在或已被作者撤回".into())))?;
    Ok(Json(json!({ "code": code, "forks": forks })))
}

async fn delete_share(
    State(state): State<Arc<AppState>>,
    user: AuthUser,
    Path(code): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let revoked = state
        .store
        .revoke_share(&code, &user.user_id_str())
        .map_err(map_err)?;
    if !revoked {
        return Err(map_err(StoreError::NotFound(
            "该分享作品不存在或已被撤回".into(),
        )));
    }
    Ok(Json(json!({ "ok": true, "code": code, "revoked": true })))
}

async fn list_my_drafts(
    State(state): State<Arc<AppState>>,
    user: AuthUser,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let items = state
        .store
        .list_user_drafts(&user.user_id_str())
        .map_err(map_err)?;
    Ok(Json(json!({ "items": items })))
}

async fn upsert_my_draft(
    State(state): State<Arc<AppState>>,
    user: AuthUser,
    Path(draft_id): Path<String>,
    Json(body): Json<UpsertDraftInput>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let draft = state
        .store
        .upsert_user_draft(&user.user_id_str(), &draft_id, body)
        .map_err(map_err)?;
    Ok(Json(json!({ "draft": draft })))
}

async fn delete_my_draft(
    State(state): State<Arc<AppState>>,
    user: AuthUser,
    Path(draft_id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let deleted = state
        .store
        .delete_user_draft(&user.user_id_str(), &draft_id)
        .map_err(map_err)?;
    Ok(Json(json!({ "ok": true, "deleted": deleted })))
}

async fn list_my_works(
    State(state): State<Arc<AppState>>,
    user: AuthUser,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let items = state
        .store
        .list_user_works(&user.user_id_str())
        .map_err(map_err)?;
    Ok(Json(json!({ "items": items })))
}

async fn create_my_work(
    State(state): State<Arc<AppState>>,
    user: AuthUser,
    Json(body): Json<CreateWorkInput>,
) -> Result<(StatusCode, Json<Value>), (StatusCode, Json<Value>)> {
    let fallback_author = user.display_name.as_deref().unwrap_or("手作玩家");
    let work = state
        .store
        .create_user_work(&user.user_id_str(), body, fallback_author)
        .map_err(map_err)?;
    Ok((StatusCode::CREATED, Json(json!({ "work": work }))))
}

async fn delete_my_work(
    State(state): State<Arc<AppState>>,
    user: AuthUser,
    Path(work_id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let deleted = state
        .store
        .soft_delete_user_work(&user.user_id_str(), &work_id)
        .map_err(map_err)?;
    Ok(Json(json!({ "ok": true, "deleted": deleted })))
}

async fn serve_share_page(
    State(state): State<Arc<AppState>>,
    Path(code): Path<String>,
) -> impl IntoResponse {
    let index_html = read_index_html(&state.config.static_dir);
    let share_opt = state.store.get_share(&code, false).ok().flatten();

    let (status, title, og_title, og_desc, og_url) = match share_opt {
        Some(share) => {
            let page_title = format!("{} · 豆豆工坊", share.title);
            let desc = format!(
                "{} 在豆豆工坊分享的拼豆作品（{} · {} 颗豆 · {} 色）",
                share.author_name, share.grid_label, share.bead_count, share.color_count
            );
            let url = format!("{}/s/{}", state.config.public_origin, share.code);
            (StatusCode::OK, page_title.clone(), page_title, desc, url)
        }
        None => {
            let page_title = "作品已失效 · 豆豆工坊".to_string();
            let desc = "该拼豆作品分享链接不存在或已被作者撤回。".to_string();
            let url = format!("{}/s/{}", state.config.public_origin, code);
            (
                StatusCode::NOT_FOUND,
                page_title.clone(),
                page_title,
                desc,
                url,
            )
        }
    };

    let body = inject_html_meta(&index_html, &title, &og_title, &og_desc, &og_url);
    (
        status,
        [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
        body,
    )
}

async fn serve_room_page(
    State(state): State<Arc<AppState>>,
    Path(room_code): Path<String>,
) -> impl IntoResponse {
    let index_html = read_index_html(&state.config.static_dir);
    let clean_code: String = room_code
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(32)
        .collect();
    let display_code = if clean_code.is_empty() {
        "联机".to_string()
    } else {
        clean_code
    };
    let page_title = format!("加入拼豆房间 {display_code} · 豆豆工坊");
    let og_desc = format!("打开链接即可加入豆豆工坊多人拼豆房间 {display_code}，一起实时协作拼豆！");
    let og_url = format!("{}/r/{display_code}", state.config.public_origin);
    let body = inject_html_meta(&index_html, &page_title, &page_title, &og_desc, &og_url);
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
        body,
    )
}

fn read_index_html(static_dir: &std::path::Path) -> String {
    let path = static_dir.join("index.html");
    std::fs::read_to_string(&path).unwrap_or_else(|_| {
        "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"UTF-8\"><title>豆豆工坊</title></head><body><div id=\"app\">豆豆工坊</div></body></html>".to_string()
    })
}

fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn inject_html_meta(
    html: &str,
    page_title: &str,
    og_title: &str,
    og_desc: &str,
    og_url: &str,
) -> String {
    let esc_title = escape_html(page_title);
    let esc_og_title = escape_html(og_title);
    let esc_og_desc = escape_html(og_desc);
    let esc_og_url = escape_html(og_url);

    let mut out = replace_title_tag(html, &esc_title);

    if !out.to_ascii_lowercase().contains("<base ") {
        if let Some(pos) = find_head_open_end(&out) {
            out.insert_str(pos, "\n  <base href=\"/\">");
        }
    }

    let og_block = format!(
        "\n  <meta property=\"og:type\" content=\"website\">\n  <meta property=\"og:title\" content=\"{esc_og_title}\">\n  <meta property=\"og:description\" content=\"{esc_og_desc}\">\n  <meta property=\"og:url\" content=\"{esc_og_url}\">\n"
    );

    let lower = out.to_ascii_lowercase();
    if let Some(close_head) = lower.find("</head>") {
        out.insert_str(close_head, &og_block);
    } else {
        out.push_str(&og_block);
    }

    out
}

fn find_head_open_end(html: &str) -> Option<usize> {
    let lower = html.to_ascii_lowercase();
    let start = lower.find("<head")?;
    let rel_end = lower[start..].find('>')?;
    Some(start + rel_end + 1)
}

fn replace_title_tag(html: &str, escaped_title: &str) -> String {
    let lower = html.to_ascii_lowercase();
    if let Some(start) = lower.find("<title") {
        if let Some(end_open) = lower[start..].find('>') {
            let content_start = start + end_open + 1;
            if let Some(rel_close) = lower[content_start..].find("</title>") {
                let close_end = content_start + rel_close + "</title>".len();
                let mut result = String::with_capacity(html.len() + escaped_title.len());
                result.push_str(&html[..start]);
                result.push_str("<title>");
                result.push_str(escaped_title);
                result.push_str("</title>");
                result.push_str(&html[close_end..]);
                return result;
            }
        }
    }

    if let Some(pos) = find_head_open_end(html) {
        let mut result = html.to_string();
        result.insert_str(pos, &format!("\n  <title>{escaped_title}</title>"));
        return result;
    }
    html.to_string()
}

async fn api_not_found() -> impl IntoResponse {
    (
        StatusCode::NOT_FOUND,
        Json(json!({ "error": true, "code": "not_found", "message": "接口不存在" })),
    )
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let api = Router::new()
        .route("/config", get(api_config))
        .route("/patterns", get(list_public_patterns))
        .route("/patterns/{id}", get(get_public_pattern))
        .route("/admin/login", post(admin_login))
        .route("/admin/me", get(admin_me))
        .route(
            "/admin/patterns",
            get(admin_list_patterns).post(admin_create_pattern),
        )
        .route(
            "/admin/patterns/{id}",
            put(admin_update_pattern).delete(admin_delete_pattern),
        )
        .route("/shares", post(create_share))
        .route("/shares/{code}", get(get_share).delete(delete_share))
        .route("/shares/{code}/fork", post(fork_share))
        .route("/me/drafts", get(list_my_drafts))
        .route(
            "/me/drafts/{draft_id}",
            put(upsert_my_draft).delete(delete_my_draft),
        )
        .route("/me/works", get(list_my_works).post(create_my_work))
        .route("/me/works/{work_id}", delete(delete_my_work))
        .fallback(api_not_found)
        .layer(DefaultBodyLimit::max(8 * 1024 * 1024));

    let static_service = ServeDir::new(&state.config.static_dir);

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            header::HeaderName::from_static("x-visitor-id"),
            header::HeaderName::from_static("x-user-name"),
            header::HeaderName::from_static("x-admin-token"),
        ]);

    Router::new()
        .route("/health", get(health))
        .route("/admin", get(serve_admin_page))
        .route("/admin/", get(serve_admin_page))
        .route("/ws/rooms/{room_code}", get(ws_room_handler))
        .route("/s/{code}", get(serve_share_page))
        .route("/r/{room_code}", get(serve_room_page))
        .nest("/api", api)
        .fallback_service(static_service)
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "server_pindou=info,tower_http=info".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = AppConfig::from_env();
    let store = PindouStore::open(&config.db_path).expect("初始化豆豆工坊数据库失败");
    let verifier = JwksVerifier::new(
        config.account_issuer.clone(),
        config.account_jwks_url.clone(),
        config.account_client_id.clone(),
        &config.account_extra_clients,
    );

    let bind_addr = config.bind.clone();
    let db_display = config.db_path.display().to_string();
    let static_display = config.static_dir.display().to_string();

    let state = Arc::new(AppState {
        config,
        store,
        verifier,
        rooms: RoomHubManager::new(),
    });

    let app = build_router(state);
    let listener = tokio::net::TcpListener::bind(&bind_addr)
        .await
        .expect("绑定监听地址失败");
    tracing::info!(
        bind = %bind_addr,
        db = %db_display,
        static_dir = %static_display,
        "server-pindou started"
    );
    axum::serve(listener, app).await.expect("HTTP 服务运行异常");
}
