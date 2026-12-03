use axum::{
    extract::{Request, State},
    http::{header, HeaderMap, StatusCode, Uri},
    middleware::Next,
    response::{IntoResponse, Redirect, Response},
};
use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "web/dist/"]
pub struct Asset;

pub(crate) const MANAGER_HOST: &str = "manager.xiangban.xyz";

#[derive(Clone, Copy, Eq, PartialEq)]
pub(crate) enum Site {
    Wallpaper,
    Manager,
    Local,
}

fn site(headers: &HeaderMap) -> Site {
    let host = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(':').next())
        .unwrap_or_default()
        .trim_end_matches('.');

    if host.eq_ignore_ascii_case(MANAGER_HOST) {
        Site::Manager
    } else if host.eq_ignore_ascii_case("wallpaper.xiangban.xyz") {
        Site::Wallpaper
    } else {
        Site::Local
    }
}

pub(crate) async fn require_site(State(required): State<Site>, request: Request, next: Next) -> Response {
    let actual = site(request.headers());
    if actual != Site::Local && actual != required {
        return StatusCode::NOT_FOUND.into_response();
    }
    next.run(request).await
}

fn admin_redirect(uri: &Uri, site: Site) -> Option<Response> {
    let path = uri.path().trim_end_matches('/').to_ascii_lowercase();
    match site {
        Site::Manager if matches!(path.as_str(), "" | "/admin") => {
            Some(Redirect::temporary("/admin/navigation").into_response())
        }
        Site::Wallpaper
            if matches!(path.as_str(), "/admin/apps" | "/admin/desktop" | "/admin/ai-providers" | "/admin/analytics") =>
        {
            let target = uri.path_and_query().map_or(uri.path(), |value| value.as_str());
            Some(Redirect::temporary(&format!("https://{MANAGER_HOST}{target}")).into_response())
        }
        _ => None,
    }
}

fn cache_control(path: &str) -> &'static str {
    // Vite emits content-hashed files under assets/; HTML and Service Worker scripts must never be strongly cached.
    if path.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else if matches!(path, "index.html" | "sw.js" | "service-worker.js") || path.ends_with(".html") {
        "no-cache, no-store, must-revalidate"
    } else {
        "no-cache"
    }
}

fn is_mobile_ua(headers: &HeaderMap) -> bool {
    let ua = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let lower = ua.to_ascii_lowercase();
    lower.contains("android")
        || lower.contains("iphone")
        || lower.contains("ipad")
        || lower.contains("ipod")
        || lower.contains("mobile")
}

fn legacy_redirect(path: &str, query: Option<&str>, headers: &HeaderMap) -> Option<Response> {
    let normalized = path.trim_end_matches('/').to_ascii_lowercase();
    let suffix = query.filter(|q| !q.is_empty()).map(|q| format!("?{q}")).unwrap_or_default();
    match normalized.as_str() {
        "desktop" | "pc" | "features" | "desktop-experience" => {
            Some(Redirect::permanent(&format!("https://xiaban.xyz/desktop{suffix}")).into_response())
        }
        "app" | "mobile" => {
            Some(Redirect::permanent(&format!("https://xiaban.xyz/app{suffix}")).into_response())
        }
        "download" => {
            let target = if is_mobile_ua(headers) {
                format!("https://xiaban.xyz/app{suffix}")
            } else {
                format!("https://xiaban.xyz/desktop{suffix}")
            };
            Some(Redirect::temporary(&target).into_response())
        }
        "plugins" => Some(Redirect::temporary("https://market.xiangban.xyz/").into_response()),
        _ => None,
    }
}

pub async fn static_handler(uri: Uri, headers: HeaderMap) -> Response {
    let current_site = site(&headers);
    if let Some(resp) = admin_redirect(&uri, current_site) {
        return resp;
    }
    let raw_path = uri.path().trim_start_matches('/');
    if current_site == Site::Manager && raw_path == "robots.txt" {
        return (
            [
                (header::CONTENT_TYPE, "text/plain; charset=utf-8"),
                (header::CACHE_CONTROL, "no-cache"),
            ],
            "User-agent: *\nDisallow: /\n",
        )
            .into_response();
    }
    if let Some(resp) = legacy_redirect(raw_path, uri.query(), &headers) {
        return resp;
    }

    let mut path = raw_path.to_string();
    if path.is_empty() {
        path = "index.html".to_string();
    }

    let mut resp = if let Some(content) = Asset::get(&path) {
        let mime = mime_guess::from_path(&path).first_or_octet_stream();
        (
            [
                (header::CONTENT_TYPE, mime.as_ref()),
                (header::CACHE_CONTROL, cache_control(&path)),
            ],
            content.data,
        )
            .into_response()
    } else {
        let looks_like_file = path.rsplit('/').next().is_some_and(|name| name.contains('.'));
        if looks_like_file || path.starts_with("api/") || path.starts_with("app-packages/") {
            (StatusCode::NOT_FOUND, "404 Not Found").into_response()
        } else {
            // SPA fallback: client-side routes are served index.html
            match Asset::get("index.html") {
                Some(content) => (
                    [
                        (header::CONTENT_TYPE, "text/html; charset=utf-8"),
                        (header::CACHE_CONTROL, "no-cache, no-store, must-revalidate"),
                    ],
                    content.data,
                )
                    .into_response(),
                None => (
                    StatusCode::NOT_FOUND,
                    "Frontend not built. Run `npm install && npm run build` in web/ and restart.",
                )
                    .into_response(),
            }
        }
    };

    if current_site == Site::Manager || raw_path.starts_with("admin") {
        resp.headers_mut()
            .insert("x-robots-tag", axum::http::HeaderValue::from_static("noindex, nofollow"));
    }
    resp
}
