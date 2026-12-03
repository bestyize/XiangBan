//! 相伴统一账号中心访问令牌离线验签（EdDSA / JWKS）与访客去重标识提取。

use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts, HeaderMap, StatusCode},
    Json,
};
use jsonwebtoken::{decode, decode_header, Algorithm, DecodingKey, Validation};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::RwLock;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
struct AccessClaims {
    sub: String,
}

#[derive(Deserialize)]
struct JwksResponse {
    keys: Vec<JwkItem>,
}

#[derive(Deserialize)]
struct JwkItem {
    kty: String,
    kid: Option<String>,
    x: Option<String>,
}

struct JwksCache {
    keys: HashMap<String, DecodingKey>,
    expires_at: Instant,
}

pub struct JwksVerifier {
    http: reqwest::Client,
    issuer: String,
    jwks_url: String,
    audiences: Vec<String>,
    cache: RwLock<JwksCache>,
    #[cfg(test)]
    static_key: Option<DecodingKey>,
}

impl JwksVerifier {
    pub fn new(
        issuer: String,
        jwks_url: String,
        client_id: String,
        extra_clients: &[String],
    ) -> Self {
        let mut audiences = vec![client_id];
        for aud in extra_clients {
            let aud = aud.trim();
            if !aud.is_empty() && !audiences.iter().any(|a| a == aud) {
                audiences.push(aud.to_string());
            }
        }
        Self {
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap_or_default(),
            issuer,
            jwks_url,
            audiences,
            cache: RwLock::new(JwksCache {
                keys: HashMap::new(),
                expires_at: Instant::now(),
            }),
            #[cfg(test)]
            static_key: None,
        }
    }

    #[cfg(test)]
    pub fn with_static_key(issuer: String, client_id: String, key: DecodingKey) -> Self {
        let mut v = Self::new(issuer, String::new(), client_id, &[]);
        v.static_key = Some(key);
        v
    }

    pub async fn verify(&self, token: &str) -> Result<Uuid, (StatusCode, Json<Value>)> {
        let header = decode_header(token)
            .map_err(|_| unauthorized("登录凭证格式无效，请重新登录"))?;
        if header.alg != Algorithm::EdDSA {
            return Err(unauthorized("不支持的登录签名算法"));
        }
        let key = self.key_for(header.kid.as_deref()).await?;

        let mut validation = Validation::new(Algorithm::EdDSA);
        validation.set_issuer(&[&self.issuer]);
        validation.set_audience(&self.audiences);
        validation.leeway = 10;

        let data = decode::<AccessClaims>(token, &key, &validation).map_err(|err| {
            match err.kind() {
                jsonwebtoken::errors::ErrorKind::ExpiredSignature => {
                    unauthorized("登录已过期，请重新登录")
                }
                _ => unauthorized("登录凭证验证失败，请重新登录"),
            }
        })?;
        Uuid::parse_str(&data.claims.sub).map_err(|_| unauthorized("登录凭证身份无效"))
    }

    async fn key_for(&self, kid: Option<&str>) -> Result<DecodingKey, (StatusCode, Json<Value>)> {
        #[cfg(test)]
        if let Some(key) = &self.static_key {
            return Ok(key.clone());
        }
        {
            let guard = self.cache.read().await;
            if guard.expires_at > Instant::now() {
                if let Some(k) = pick_key(&guard.keys, kid) {
                    return Ok(k);
                }
            }
        }
        let resp = self
            .http
            .get(&self.jwks_url)
            .send()
            .await
            .map_err(|_| service_unavailable("无法连接相伴账号中心验证身份"))?;
        if !resp.status().is_success() {
            return Err(service_unavailable("账号中心公钥服务暂时不可用"));
        }
        let jwks: JwksResponse = resp
            .json()
            .await
            .map_err(|_| service_unavailable("账号中心公钥格式无效"))?;

        let mut map = HashMap::new();
        for item in jwks.keys {
            if item.kty == "OKP" {
                if let Some(x) = item.x {
                    if let Ok(key) = DecodingKey::from_ed_components(&x) {
                        map.insert(item.kid.unwrap_or_default(), key);
                    }
                }
            }
        }
        let picked = pick_key(&map, kid);
        let mut guard = self.cache.write().await;
        guard.keys = map;
        guard.expires_at = Instant::now() + Duration::from_secs(300);
        picked.ok_or_else(|| unauthorized("未找到匹配的账号公钥，请重新登录"))
    }
}

fn pick_key(map: &HashMap<String, DecodingKey>, kid: Option<&str>) -> Option<DecodingKey> {
    if let Some(id) = kid {
        if let Some(k) = map.get(id) {
            return Some(k.clone());
        }
    }
    map.values().next().cloned()
}

pub fn unauthorized(msg: &str) -> (StatusCode, Json<Value>) {
    (
        StatusCode::UNAUTHORIZED,
        Json(json!({ "error": true, "code": "unauthorized", "message": msg })),
    )
}

fn service_unavailable(msg: &str) -> (StatusCode, Json<Value>) {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "error": true, "code": "auth_unavailable", "message": msg })),
    )
}

#[derive(Debug, Clone)]
pub struct ActorIdentity {
    pub uid: Option<Uuid>,
    pub voter_key: String,
    pub display_name: Option<String>,
}

impl ActorIdentity {
    pub fn is_logged_in(&self) -> bool {
        self.uid.is_some()
    }
}

fn extract_client_ip(headers: &HeaderMap) -> String {
    for key in ["x-real-ip", "x-forwarded-for"] {
        if let Some(val) = headers.get(key).and_then(|v| v.to_str().ok()) {
            if let Some(first) = val.split(',').next().map(str::trim).filter(|s| !s.is_empty()) {
                return first.to_string();
            }
        }
    }
    "local".to_string()
}

fn extract_visitor_id(headers: &HeaderMap) -> Option<String> {
    headers
        .get("x-visitor-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| {
            (8..=64).contains(&s.len())
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        })
        .map(str::to_string)
}

fn extract_display_name(headers: &HeaderMap) -> Option<String> {
    let raw = headers
        .get("x-user-name")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)?;
    if raw.is_empty() {
        return None;
    }
    // Header may be percent-encoded UTF-8
    let decoded = percent_decode(raw);
    let clean: String = decoded.trim().chars().take(24).collect();
    if clean.is_empty() {
        None
    } else {
        Some(clean)
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| input.to_string())
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn hash_guest(salt: &str, raw: &str) -> String {
    let digest = Sha256::digest(format!("{salt}:guest:{raw}").as_bytes());
    let hex: String = digest[..16].iter().map(|b| format!("{b:02x}")).collect();
    format!("g:{hex}")
}

impl FromRequestParts<Arc<crate::AppState>> for ActorIdentity {
    type Rejection = (StatusCode, Json<Value>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<crate::AppState>,
    ) -> Result<Self, Self::Rejection> {
        let auth = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let bearer = auth
            .strip_prefix("Bearer ")
            .or_else(|| auth.strip_prefix("bearer "))
            .map(str::trim)
            .filter(|t| !t.is_empty());

        let display_name = extract_display_name(&parts.headers);
        if let Some(token) = bearer {
            let uid = state.verifier.verify(token).await?;
            return Ok(ActorIdentity {
                uid: Some(uid),
                voter_key: format!("u:{uid}"),
                display_name,
            });
        }

        let guest_seed = extract_visitor_id(&parts.headers)
            .unwrap_or_else(|| extract_client_ip(&parts.headers));
        Ok(ActorIdentity {
            uid: None,
            voter_key: hash_guest(&state.config.hash_salt, &guest_seed),
            display_name: None,
        })
    }
}
