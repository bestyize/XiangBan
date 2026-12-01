//! 作品托管运行态：支持通配子域（<slug>.app.xiangban.xyz）与 /w/<slug>/ 沙箱托管、
//! 密码门禁校验（仅限当前源 HttpOnly Cookie）以及已到期下线页。

use crate::{
    storage::{self, WorkMeta},
    AppState,
};
use axum::{
    body::Body,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{Html, IntoResponse, Response},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::hmac;
use std::sync::Arc;
use tokio::fs;

const PASS_COOKIE_PREFIX: &str = "xb_work_pass_";

/// 从 Host 头提取通配子域 slug（例如 `k8m2x.app.xiangban.xyz` -> `Some("k8m2x")`）。
pub fn extract_subdomain_slug(headers: &HeaderMap, wildcard_domain: Option<&str>) -> Option<String> {
    let base = wildcard_domain?;
    let host = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())?
        .split(':')
        .next()?
        .trim()
        .to_ascii_lowercase();
    let suffix = format!(".{base}");
    let slug = host.strip_suffix(&suffix)?;
    if !slug.contains('.') && storage::valid_slug(slug) {
        Some(slug.to_string())
    } else {
        None
    }
}

/// 统一托管入口：处理过期、密码门禁以及静态资源读取。
pub async fn serve_work(
    state: &Arc<AppState>,
    slug: &str,
    rel_path: &str,
    headers: &HeaderMap,
    is_subdomain: bool,
) -> Response {
    let Some(meta) = storage::load_work_meta(&state.config.data_dir, slug).await else {
        return not_found_page(&state.config.portal_url);
    };

    if meta.is_expired(storage::now_secs()) {
        return expired_page(&meta.name, &state.config.portal_url);
    }

    if meta.has_password() && !has_valid_pass_cookie(headers, slug, &state.cookie_secret) {
        let unlock_action = if is_subdomain {
            "/_xb_unlock".to_string()
        } else {
            format!("/w/{slug}/_xb_unlock")
        };
        return password_gate_page(&meta.name, &unlock_action, None);
    }

    let clean = rel_path.trim_start_matches('/');
    let target_rel = if clean.is_empty() {
        meta.entry.as_str()
    } else {
        clean
    };

    if !storage::safe_rel_path(target_rel) {
        return (StatusCode::BAD_REQUEST, "非法路径").into_response();
    }

    let file_path = storage::work_files_dir(&state.config.data_dir, slug).join(target_rel);
    let Ok(bytes) = fs::read(&file_path).await else {
        return (StatusCode::NOT_FOUND, "文件不存在").into_response();
    };

    let mime = mime_guess::from_path(&file_path)
        .first_or_octet_stream()
        .essence_str()
        .to_string();

    let mut resp = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(
            header::REFERRER_POLICY,
            HeaderValue::from_static("no-referrer"),
        )
        // 沙箱隔离策略：允许作品自包含内联脚本和同源资源，拒绝外部表单提交与被跨站嵌套滥用
        .header(
            header::CONTENT_SECURITY_POLICY,
            "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https:; base-uri 'self'; form-action 'self';",
        )
        .body(Body::from(bytes))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());

    if target_rel == meta.entry {
        resp.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-cache"),
        );
    }
    resp
}

/// 校验密码门禁提交并签发仅限当前源的 HttpOnly Cookie。
pub async fn handle_unlock(
    state: &Arc<AppState>,
    slug: &str,
    password: &str,
    is_subdomain: bool,
) -> Response {
    let Some(meta) = storage::load_work_meta(&state.config.data_dir, slug).await else {
        return not_found_page(&state.config.portal_url);
    };
    if meta.is_expired(storage::now_secs()) {
        return expired_page(&meta.name, &state.config.portal_url);
    }

    let unlock_action = if is_subdomain {
        "/_xb_unlock".to_string()
    } else {
        format!("/w/{slug}/_xb_unlock")
    };
    let redirect_to = if is_subdomain {
        "/".to_string()
    } else {
        format!("/w/{slug}/")
    };

    let ok = match (&meta.password_salt, &meta.password_hash) {
        (Some(salt), Some(hash)) => {
            storage::verify_password(password.trim(), salt, hash, &state.cookie_secret)
        }
        _ => true,
    };

    if !ok {
        return password_gate_page(&meta.name, &unlock_action, Some("访问密码不正确，请重试"));
    }

    let token = sign_pass_token(slug, &state.cookie_secret);
    let cookie_path = if is_subdomain {
        "/".to_string()
    } else {
        format!("/w/{slug}/")
    };
    let secure = if state.config.public_base_url.starts_with("https://") {
        "; Secure"
    } else {
        ""
    };
    let cookie = format!(
        "{PASS_COOKIE_PREFIX}{slug}={token}; Path={cookie_path}; Max-Age=86400; HttpOnly; SameSite=Lax{secure}"
    );

    Response::builder()
        .status(StatusCode::SEE_OTHER)
        .header(header::LOCATION, redirect_to)
        .header(header::SET_COOKIE, cookie)
        .body(Body::empty())
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn sign_pass_token(slug: &str, secret: &[u8]) -> String {
    let exp = storage::now_secs() + 86400;
    let payload = format!("{slug}.{exp}");
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret);
    let sig = URL_SAFE_NO_PAD.encode(hmac::sign(&key, payload.as_bytes()).as_ref());
    format!("{exp}.{sig}")
}

fn has_valid_pass_cookie(headers: &HeaderMap, slug: &str, secret: &[u8]) -> bool {
    let cookie_name = format!("{PASS_COOKIE_PREFIX}{slug}=");
    let Some(raw) = headers.get(header::COOKIE).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let Some(val) = raw
        .split(';')
        .map(str::trim)
        .find_map(|part| part.strip_prefix(&cookie_name))
    else {
        return false;
    };
    let Some((exp_str, sig)) = val.split_once('.') else {
        return false;
    };
    let Ok(exp) = exp_str.parse::<i64>() else {
        return false;
    };
    if storage::now_secs() >= exp {
        return false;
    }
    let payload = format!("{slug}.{exp}");
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret);
    let expected = URL_SAFE_NO_PAD.encode(hmac::sign(&key, payload.as_bytes()).as_ref());
    expected == sig
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn password_gate_page(title: &str, action: &str, error: Option<&str>) -> Response {
    let title = escape_html(title);
    let err_html = error
        .map(|e| format!(r#"<p style="margin:0;font-size:12.5px;color:#DC2626">{}</p>"#, escape_html(e)))
        .unwrap_or_default();
    let html = format!(
        r#"<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>{title} · 密码验证</title>
<style>body{{margin:0;min-height:100dvh;display:grid;place-items:center;padding:20px;background:#FAFAFA;color:#141414;font-family:-apple-system,'PingFang SC',sans-serif}}
.card{{width:100%;max-width:340px;background:#fff;border:1px solid rgba(17,17,17,.08);border-radius:20px;padding:26px 22px;display:flex;flex-direction:column;gap:14px;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.05)}}
input{{height:40px;padding:0 12px;border-radius:11px;border:1px solid transparent;background:#F2F2F2;font:inherit;text-align:center}}
input:focus{{outline:none;border-color:#E5484D;background:#fff}}
button{{height:40px;border:0;border-radius:11px;background:#E5484D;color:#fff;font:inherit;font-weight:600;cursor:pointer}}</style></head>
<body><form class="card" method="POST" action="{action}">
<h2 style="margin:0;font-size:17px">{title}</h2>
<p style="margin:0;font-size:13px;color:#71717A">此作品受访问密码保护，请输入密码查看</p>
<input type="password" name="password" placeholder="输入访问密码" required autofocus/>
{err_html}
<button type="submit">验证并进入</button>
</form></body></html>"#
    );
    (StatusCode::UNAUTHORIZED, Html(html)).into_response()
}

fn expired_page(title: &str, portal_url: &str) -> Response {
    let title = escape_html(title);
    let portal = escape_html(portal_url);
    let html = format!(
        r#"<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>链接已过期 · 小伴作品云</title>
<style>body{{margin:0;min-height:100dvh;display:grid;place-items:center;padding:20px;background:#FAFAFA;color:#141414;font-family:-apple-system,'PingFang SC',sans-serif}}
.card{{width:100%;max-width:360px;background:#fff;border:1px solid rgba(17,17,17,.08);border-radius:20px;padding:28px 22px;text-align:center;display:flex;flex-direction:column;gap:12px}}
a{{display:inline-flex;justify-content:center;align-items:center;height:38px;border-radius:11px;background:#F2F2F2;color:#141414;text-decoration:none;font-size:13px;font-weight:500}}</style></head>
<body><div class="card"><h2 style="margin:0;font-size:17px">{title}</h2>
<p style="margin:0;font-size:13px;color:#71717A">该作品链接已超过有效期并自动停止访问。</p>
<a href="{portal}">前往小伴门户 xiaban.xyz →</a></div></body></html>"#
    );
    (StatusCode::GONE, Html(html)).into_response()
}

fn not_found_page(portal_url: &str) -> Response {
    let portal = escape_html(portal_url);
    let html = format!(
        r#"<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>作品不存在 · 小伴作品云</title>
<style>body{{margin:0;min-height:100dvh;display:grid;place-items:center;padding:20px;background:#FAFAFA;color:#141414;font-family:-apple-system,'PingFang SC',sans-serif}}
.card{{width:100%;max-width:360px;background:#fff;border:1px solid rgba(17,17,17,.08);border-radius:20px;padding:28px 22px;text-align:center;display:flex;flex-direction:column;gap:12px}}
a{{display:inline-flex;justify-content:center;align-items:center;height:38px;border-radius:11px;background:#F2F2F2;color:#141414;text-decoration:none;font-size:13px;font-weight:500}}</style></head>
<body><div class="card"><h2 style="margin:0;font-size:17px">作品不存在或已下线</h2>
<p style="margin:0;font-size:13px;color:#71717A">请核对分享链接是否完整。</p>
<a href="{portal}">前往小伴门户 xiaban.xyz →</a></div></body></html>"#
    );
    (StatusCode::NOT_FOUND, Html(html)).into_response()
}

pub fn format_work_summary(meta: &WorkMeta, url: String) -> serde_json::Value {
    serde_json::json!({
        "slug": meta.slug,
        "name": meta.name,
        "url": url,
        "has_password": meta.has_password(),
        "expires_at": meta.expires_at,
        "file_count": meta.file_count,
        "total_bytes": meta.total_bytes,
    })
}
