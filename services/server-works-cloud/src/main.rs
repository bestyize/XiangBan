mod apk;
mod auth;
mod config;
mod host;
mod storage;
#[cfg(test)]
mod tests;

use auth::{AuthUser, JwksVerifier};
use axum::{
    body::Body,
    extract::{DefaultBodyLimit, Form, Multipart, Path, State},
    http::{header, HeaderMap, HeaderValue, Method, Request, StatusCode},
    response::{IntoResponse, Redirect, Response},
    routing::{get, post},
    Json, Router,
};
use config::Config;
use ring::rand::{SecureRandom, SystemRandom};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{net::SocketAddr, path::PathBuf, sync::Arc};
use tokio::fs;
use tower::ServiceExt;
use tower_http::{
    cors::{Any, CorsLayer},
    services::{ServeDir, ServeFile},
    trace::TraceLayer,
};

pub struct AppState {
    pub config: Config,
    pub verifier: JwksVerifier,
    pub cookie_secret: Vec<u8>,
}

type ApiResult<T> = Result<T, (StatusCode, Json<Value>)>;

fn api_err<T>(status: StatusCode, message: impl Into<String>) -> ApiResult<T> {
    Err((status, Json(json!({ "error": true, "message": message.into() }))))
}

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "server_works_cloud=info,tower_http=info".into()),
        )
        .init();

    let cfg = Config::from_env();
    fs::create_dir_all(&cfg.data_dir)
        .await
        .expect("无法创建 WORKS_CLOUD_DATA_DIR");

    let cookie_secret = load_or_create_secret(&cfg).await;
    let verifier = JwksVerifier::new(
        cfg.account_issuer.clone(),
        cfg.account_jwks_url.clone(),
        cfg.account_client_id.clone(),
        &cfg.account_extra_clients,
    );

    let addr: SocketAddr = format!("{}:{}", cfg.host, cfg.port)
        .parse()
        .expect("监听地址格式无效");
    let state = Arc::new(AppState {
        config: cfg,
        verifier,
        cookie_secret,
    });

    let app = build_router(state);
    tracing::info!("server-works-cloud listening on http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("绑定端口失败");
    axum::serve(listener, app).await.expect("服务异常退出");
}

async fn load_or_create_secret(cfg: &Config) -> Vec<u8> {
    if let Some(s) = &cfg.cookie_secret {
        return s.as_bytes().to_vec();
    }
    let path = cfg.data_dir.join("cookie.secret");
    if let Ok(bytes) = fs::read(&path).await {
        if bytes.len() >= 32 {
            return bytes;
        }
    }
    let rng = SystemRandom::new();
    let mut bytes = vec![0u8; 32];
    rng.fill(&mut bytes).expect("无法生成随机密钥");
    let _ = fs::write(&path, &bytes).await;
    bytes
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let cors = CorsLayer::new()
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);
    let origins: Vec<HeaderValue> = state
        .config
        .cors_origins
        .iter()
        .filter_map(|o| o.parse().ok())
        .collect();
    let cors = if origins.is_empty() {
        cors.allow_origin(Any)
    } else {
        cors.allow_origin(origins)
    };

    Router::new()
        .route("/health", get(|| async { Json(json!({ "ok": true })) }))
        .route("/api/config", get(public_config))
        .route(
            "/api/works",
            post(create_work).layer(DefaultBodyLimit::max(storage::MAX_UPLOAD_BYTES + 2 * 1024 * 1024)),
        )
        .route(
            "/api/apk/export",
            post(export_apk).layer(DefaultBodyLimit::max(storage::MAX_UPLOAD_BYTES + 2 * 1024 * 1024)),
        )
        .route("/w/{slug}", get(redirect_work_slash))
        .route("/w/{slug}/", get(serve_work_root))
        .route("/w/{slug}/_xb_unlock", post(unlock_work_path))
        .route("/w/{slug}/{*path}", get(serve_work_subpath))
        .route("/_xb_unlock", post(unlock_work_subdomain))
        .fallback(handle_fallback)
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

async fn public_config(State(state): State<Arc<AppState>>) -> Json<Value> {
    let apk_ready = state
        .config
        .apk_template_path
        .as_ref()
        .is_some_and(|p| p.is_file());
    Json(json!({
        "account_issuer": state.config.account_issuer,
        "account_client_id": state.config.account_client_id,
        "portal_url": state.config.portal_url,
        "wildcard_domain": state.config.wildcard_domain,
        "max_upload_mb": storage::MAX_UPLOAD_BYTES / (1024 * 1024),
        "apk_export_enabled": apk_ready,
    }))
}

async fn create_work(
    State(state): State<Arc<AppState>>,
    auth: AuthUser,
    mut multipart: Multipart,
) -> ApiResult<Json<Value>> {
    let mut file_name: Option<String> = None;
    let mut file_bytes: Option<Vec<u8>> = None;
    let mut expire = "7d".to_string();
    let mut password = String::new();

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|_| (StatusCode::BAD_REQUEST, Json(json!({ "error": true, "message": "上传数据格式无效" }))))?
    {
        match field.name().unwrap_or_default() {
            "file" => {
                file_name = field.file_name().map(str::to_string);
                let data = field
                    .bytes()
                    .await
                    .map_err(|_| (StatusCode::BAD_REQUEST, Json(json!({ "error": true, "message": "读取上传文件失败" }))))?;
                if data.len() > storage::MAX_UPLOAD_BYTES {
                    return api_err(StatusCode::PAYLOAD_TOO_LARGE, "文件超过 50 MB 上限");
                }
                file_bytes = Some(data.to_vec());
            }
            "expire" => {
                if let Ok(v) = field.text().await {
                    expire = v;
                }
            }
            "password" => {
                if let Ok(v) = field.text().await {
                    password = v.trim().to_string();
                }
            }
            _ => {}
        }
    }

    let raw_bytes = match file_bytes {
        Some(b) if !b.is_empty() => b,
        _ => return api_err(StatusCode::BAD_REQUEST, "请先选择要上传的 HTML 或 ZIP 文件"),
    };
    let name_hint = file_name.unwrap_or_else(|| "index.html".into());

    if !password.is_empty() && password.chars().count() > 32 {
        return api_err(StatusCode::BAD_REQUEST, "访问密码不能超过 32 位");
    }

    let now = storage::now_secs();
    let expires_at = storage::parse_expire_option(&expire, now)
        .map_err(|m| (StatusCode::BAD_REQUEST, Json(json!({ "error": true, "message": m }))))?;

    let parsed = tokio::task::spawn_blocking(move || storage::parse_upload(&name_hint, &raw_bytes))
        .await
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": true, "message": "文件解析异常" }))))?
        .map_err(|m| (StatusCode::BAD_REQUEST, Json(json!({ "error": true, "message": m }))))?;

    // 生成不冲突的短 slug
    let mut slug = storage::generate_slug();
    for _ in 0..8 {
        if !storage::work_root(&state.config.data_dir, &slug).exists() {
            break;
        }
        slug = storage::generate_slug();
    }

    let (password_salt, password_hash) = if password.is_empty() {
        (None, None)
    } else {
        let (s, h) = storage::hash_password(&password, &state.cookie_secret);
        (Some(s), Some(h))
    };

    let meta = storage::WorkMeta {
        slug: slug.clone(),
        owner_uid: auth.uid,
        name: parsed.name,
        entry: parsed.entry,
        file_count: parsed.files.len(),
        total_bytes: parsed.total_bytes,
        created_at: now,
        expires_at,
        password_salt,
        password_hash,
    };

    storage::save_work(&state.config.data_dir, &meta, &parsed.files)
        .await
        .map_err(|m| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": true, "message": m }))))?;

    let share_url = state.config.work_share_url(&slug);
    Ok(Json(host::format_work_summary(&meta, share_url)))
}

async fn export_apk(
    State(state): State<Arc<AppState>>,
    auth: AuthUser,
    mut multipart: Multipart,
) -> Result<Response, (StatusCode, Json<Value>)> {
    let Some(template_path) = state.config.apk_template_path.clone() else {
        return api_err(
            StatusCode::SERVICE_UNAVAILABLE,
            "服务端尚未配置离线 APK 模板壳（WORKS_CLOUD_APK_TEMPLATE_PATH）",
        );
    };
    let template_bytes = fs::read(&template_path).await.map_err(|_| {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "error": true, "message": "离线 APK 模板壳文件不存在或不可读" })),
        )
    })?;

    let mut slug: Option<String> = None;
    let mut file_name: Option<String> = None;
    let mut file_bytes: Option<Vec<u8>> = None;
    let mut app_name = String::new();
    let mut orientation = "portrait".to_string();

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|_| (StatusCode::BAD_REQUEST, Json(json!({ "error": true, "message": "请求参数格式无效" }))))?
    {
        match field.name().unwrap_or_default() {
            "slug" => {
                if let Ok(v) = field.text().await {
                    let s = v.trim().to_string();
                    if !s.is_empty() {
                        slug = Some(s);
                    }
                }
            }
            "file" => {
                file_name = field.file_name().map(str::to_string);
                let data = field
                    .bytes()
                    .await
                    .map_err(|_| (StatusCode::BAD_REQUEST, Json(json!({ "error": true, "message": "读取文件失败" }))))?;
                if data.len() > storage::MAX_UPLOAD_BYTES {
                    return api_err(StatusCode::PAYLOAD_TOO_LARGE, "文件超过 50 MB 上限");
                }
                file_bytes = Some(data.to_vec());
            }
            "app_name" => {
                if let Ok(v) = field.text().await {
                    app_name = v.trim().to_string();
                }
            }
            "orientation" => {
                if let Ok(v) = field.text().await {
                    let o = v.trim().to_ascii_lowercase();
                    if o == "landscape" || o == "portrait" {
                        orientation = o;
                    }
                }
            }
            _ => {}
        }
    }

    let (work_files, default_name, slug_hint) = if let Some(s) = slug {
        let Some(meta) = storage::load_work_meta(&state.config.data_dir, &s).await else {
            return api_err(StatusCode::NOT_FOUND, "作品不存在");
        };
        if meta.owner_uid != auth.uid {
            return api_err(StatusCode::FORBIDDEN, "仅作品作者本人可导出 APK");
        }
        let files = storage::load_work_files(&state.config.data_dir, &s)
            .await
            .map_err(|m| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": true, "message": m }))))?;
        (files, meta.name, s)
    } else if let Some(raw) = file_bytes {
        let fname = file_name.unwrap_or_else(|| "work.html".into());
        let parsed = tokio::task::spawn_blocking(move || storage::parse_upload(&fname, &raw))
            .await
            .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": true, "message": "解析文件失败" }))))?
            .map_err(|m| (StatusCode::BAD_REQUEST, Json(json!({ "error": true, "message": m }))))?;
        (parsed.files, parsed.name, "direct".to_string())
    } else {
        return api_err(StatusCode::BAD_REQUEST, "请提供作品 slug 或上传 HTML / ZIP 文件");
    };

    let final_name: String = if app_name.is_empty() {
        default_name.chars().take(24).collect()
    } else {
        app_name.chars().take(24).collect()
    };

    let opts = apk::ApkBuildOptions {
        app_name: final_name.clone(),
        package_name: apk::new_offline_package_name(&slug_hint),
        version_code: 1,
        orientation,
    };

    let signed_apk = tokio::task::spawn_blocking(move || {
        apk::build_signed_apk(&template_bytes, &work_files, &opts)
    })
    .await
    .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": true, "message": "APK 打包线程异常" }))))?
    .map_err(|m| (StatusCode::BAD_REQUEST, Json(json!({ "error": true, "message": m }))))?;

    let safe_ascii_name: String = slug_hint
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let dl_name = if safe_ascii_name.is_empty() {
        "xiaoban-work.apk".to_string()
    } else {
        format!("{safe_ascii_name}.apk")
    };

    let resp = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/vnd.android.package-archive")
        .header(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{dl_name}\""),
        )
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(signed_apk))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    Ok(resp)
}

async fn redirect_work_slash(Path(slug): Path<String>) -> Redirect {
    Redirect::permanent(&format!("/w/{slug}/"))
}

async fn serve_work_root(
    State(state): State<Arc<AppState>>,
    Path(slug): Path<String>,
    headers: HeaderMap,
) -> Response {
    host::serve_work(&state, &slug, "", &headers, false).await
}

async fn serve_work_subpath(
    State(state): State<Arc<AppState>>,
    Path((slug, path)): Path<(String, String)>,
    headers: HeaderMap,
) -> Response {
    host::serve_work(&state, &slug, &path, &headers, false).await
}

#[derive(Deserialize)]
struct UnlockForm {
    password: String,
}

async fn unlock_work_path(
    State(state): State<Arc<AppState>>,
    Path(slug): Path<String>,
    Form(form): Form<UnlockForm>,
) -> Response {
    host::handle_unlock(&state, &slug, &form.password, false).await
}

async fn unlock_work_subdomain(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Form(form): Form<UnlockForm>,
) -> Response {
    let Some(slug) = host::extract_subdomain_slug(&headers, state.config.wildcard_domain.as_deref())
    else {
        return StatusCode::NOT_FOUND.into_response();
    };
    host::handle_unlock(&state, &slug, &form.password, true).await
}

async fn handle_fallback(State(state): State<Arc<AppState>>, req: Request<Body>) -> Response {
    if let Some(slug) = host::extract_subdomain_slug(
        req.headers(),
        state.config.wildcard_domain.as_deref(),
    ) {
        let rel = req.uri().path().trim_start_matches('/').to_string();
        return host::serve_work(&state, &slug, &rel, req.headers(), true).await;
    }

    let web_dir: PathBuf = state.config.web_dir.clone();
    let index_file = web_dir.join("index.html");
    if !index_file.is_file() {
        return (
            StatusCode::OK,
            "server-works-cloud is running. Build web/dist to serve the UI.",
        )
            .into_response();
    }
    let path = req.uri().path().to_string();
    let is_asset = path.starts_with("/assets/");
    let service = ServeDir::new(&web_dir).fallback(ServeFile::new(index_file));
    match service.oneshot(req).await {
        Ok(res) => {
            let mut res = res.into_response();
            let is_html = res
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|v| v.starts_with("text/html"));
            if is_asset && is_html {
                return StatusCode::NOT_FOUND.into_response();
            }
            if !res.headers().contains_key(header::CACHE_CONTROL) {
                let ok = res.status().is_success() || res.status() == StatusCode::NOT_MODIFIED;
                let value = if is_asset && ok {
                    "public, max-age=31536000, immutable"
                } else if is_html || path.ends_with(".html") || matches!(path.as_str(), "/sw.js" | "/service-worker.js") {
                    "no-cache, no-store, must-revalidate"
                } else {
                    "no-cache"
                };
                res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(value));
            }
            res
        }
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
