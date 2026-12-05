//! 管理后台鉴权：支持独立管理员账密登录（HS256 JWT）与相伴统一账号管理员白名单（EdDSA JWKS）。

use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts, HeaderMap, StatusCode},
    Json,
};
use chrono::Utc;
use jsonwebtoken::{decode, encode, Algorithm, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;

pub const ADMIN_TOKEN_TTL_SECS: i64 = 7 * 24 * 3600;

#[derive(Debug, Serialize, Deserialize)]
struct AdminClaims {
    sub: String,
    role: String,
    iat: i64,
    exp: i64,
}

#[derive(Debug, Clone)]
pub struct AdminIdentity {
    pub username: String,
    pub via: &'static str,
}

pub fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    let max_len = ab.len().max(bb.len());
    let mut diff = ab.len() ^ bb.len();
    for i in 0..max_len {
        let x = ab.get(i).copied().unwrap_or(0);
        let y = bb.get(i).copied().unwrap_or(0);
        diff |= (x ^ y) as usize;
    }
    diff == 0
}

pub fn issue_admin_token(secret: &str, username: &str) -> Result<(String, i64), String> {
    let now = Utc::now().timestamp();
    let exp = now + ADMIN_TOKEN_TTL_SECS;
    let claims = AdminClaims {
        sub: username.to_string(),
        role: "pindou_admin".to_string(),
        iat: now,
        exp,
    };
    let token = encode(
        &Header::new(Algorithm::HS256),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|e| format!("签发管理员凭证失败: {e}"))?;
    Ok((token, exp))
}

pub fn verify_admin_token(secret: &str, token: &str) -> Option<String> {
    let mut validation = Validation::new(Algorithm::HS256);
    validation.leeway = 10;
    let data = decode::<AdminClaims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &validation,
    )
    .ok()?;
    if data.claims.role != "pindou_admin" || data.claims.sub.trim().is_empty() {
        return None;
    }
    Some(data.claims.sub)
}

fn extract_admin_or_bearer_token(headers: &HeaderMap) -> Option<&str> {
    if let Some(raw) = headers.get("x-admin-token").and_then(|v| v.to_str().ok()) {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return Some(trimmed);
        }
    }
    let auth = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    auth.strip_prefix("Bearer ")
        .or_else(|| auth.strip_prefix("bearer "))
        .map(str::trim)
        .filter(|t| !t.is_empty())
}

fn admin_unauthorized(msg: &str) -> (StatusCode, Json<Value>) {
    (
        StatusCode::UNAUTHORIZED,
        Json(json!({ "error": true, "code": "admin_unauthorized", "message": msg })),
    )
}

fn admin_forbidden(msg: &str) -> (StatusCode, Json<Value>) {
    (
        StatusCode::FORBIDDEN,
        Json(json!({ "error": true, "code": "admin_forbidden", "message": msg })),
    )
}

impl FromRequestParts<Arc<crate::AppState>> for AdminIdentity {
    type Rejection = (StatusCode, Json<Value>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<crate::AppState>,
    ) -> Result<Self, Self::Rejection> {
        let token = extract_admin_or_bearer_token(&parts.headers)
            .ok_or_else(|| admin_unauthorized("请先登录管理后台"))?;

        // 1. 独立后台管理员 HS256 JWT
        if let Some(username) = verify_admin_token(&state.config.admin_jwt_secret, token) {
            return Ok(AdminIdentity {
                username,
                via: "admin_jwt",
            });
        }

        // 2. 相伴统一账号白名单管理员（当携带相伴 Access Token 时）
        if !state.config.admin_user_ids.is_empty() {
            if let Ok(user_id) = state.verifier.verify(token).await {
                let uid = user_id.to_string();
                if state
                    .config
                    .admin_user_ids
                    .iter()
                    .any(|allowed| allowed.eq_ignore_ascii_case(&uid))
                {
                    return Ok(AdminIdentity {
                        username: format!("xb:{uid}"),
                        via: "xiangban_allowlist",
                    });
                }
                return Err(admin_forbidden("当前相伴账号不在豆豆工坊管理员白名单中"));
            }
        }

        Err(admin_unauthorized("管理员登录已过期或凭证无效，请重新登录"))
    }
}
