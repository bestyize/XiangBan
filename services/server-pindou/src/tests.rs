use crate::{
    auth::JwksVerifier, build_router, config::AppConfig, db::PindouStore, ws::RoomHubManager,
    AppState,
};
use axum::{
    body::Body,
    http::{header, Request, StatusCode},
};
use base64::Engine;
use jsonwebtoken::{encode, Algorithm, DecodingKey, EncodingKey, Header};
use ring::signature::{Ed25519KeyPair, KeyPair};
use serde::Serialize;
use serde_json::{json, Value};
use std::{path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

#[derive(Serialize)]
struct TestClaims {
    sub: String,
    iss: String,
    aud: String,
    exp: usize,
}

fn test_app() -> (axum::Router, Arc<AppState>, String) {
    let pkcs8 = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).unwrap();
    let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
    let pub_b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(kp.public_key().as_ref());
    let decoding = DecodingKey::from_ed_components(&pub_b64).unwrap();
    let encoding = EncodingKey::from_ed_der(pkcs8.as_ref());

    let test_uid = Uuid::new_v4().to_string();
    let claims = TestClaims {
        sub: test_uid.clone(),
        iss: "https://account.xiangban.xyz".into(),
        aud: "xiaban-web".into(),
        exp: (chrono::Utc::now().timestamp() + 3600) as usize,
    };
    let token = encode(&Header::new(Algorithm::EdDSA), &claims, &encoding).unwrap();

    let static_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../assets/game-prototypes/perler-beads");
    let config = AppConfig {
        bind: "127.0.0.1:0".into(),
        public_origin: "https://pindou.xiaban.xyz".into(),
        db_path: PathBuf::from(":memory:"),
        static_dir,
        account_issuer: "https://account.xiangban.xyz".into(),
        account_jwks_url: "https://account.xiangban.xyz/.well-known/jwks.json".into(),
        account_api_base: "/account-api".into(),
        account_client_id: "xiaban-web".into(),
        account_extra_clients: vec!["pindou".into(), "xiaoban".into(), "vote".into()],
        admin_user: "admin".into(),
        admin_password: Some("pindou-secret-2026".into()),
        admin_jwt_secret: "test-admin-jwt-secret".into(),
        admin_user_ids: vec![test_uid],
    };

    let state = Arc::new(AppState {
        config,
        store: PindouStore::open_in_memory().unwrap(),
        verifier: JwksVerifier::with_static_key(
            "https://account.xiangban.xyz".into(),
            "xiaban-web".into(),
            decoding,
        ),
        rooms: RoomHubManager::new(),
    });
    (build_router(state.clone()), state, token)
}

async fn read_json(resp: axum::response::Response) -> Value {
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

async fn read_text(resp: axum::response::Response) -> String {
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    String::from_utf8(bytes.to_vec()).unwrap()
}

#[tokio::test]
async fn health_and_api_config_work() {
    let (app, _state, _token) = test_app();

    let resp = app
        .clone()
        .oneshot(Request::builder().uri("/health").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = read_json(resp).await;
    assert_eq!(body["ok"], true);
    assert_eq!(body["service"], "server-pindou");

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/config")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let cfg = read_json(resp).await;
    assert_eq!(cfg["publicOrigin"], "https://pindou.xiaban.xyz");
    assert_eq!(cfg["wsEnabled"], true);
    assert_eq!(cfg["accountIssuer"], "https://account.xiangban.xyz");
    assert_eq!(cfg["storage"], "sqlite-wal");
}

#[tokio::test]
async fn shares_deduplicate_blobs_and_track_views_and_forks() {
    let (app, state, token) = test_app();
    let sample_blob = "DDB1:AAECAwQFBgcICQoLDA0ODw";

    let create_payload = json!({
        "title": "草莓柯基 <测试> & \"精选\"",
        "mode": "free",
        "boardMode": "free",
        "patternId": null,
        "gridLabel": "50×50",
        "beadCount": 128,
        "colorCount": 9,
        "token": sample_blob,
        "authorName": "小豆丁",
        "contributors": [{ "name": "小豆丁", "beads": 128, "ratio": 100.0 }]
    });

    // First share
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/shares")
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::from(create_payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created1 = read_json(resp).await;
    let code1 = created1["code"].as_str().unwrap().to_string();
    assert_eq!(code1.len(), 8);
    assert_eq!(
        created1["url"],
        format!("https://pindou.xiaban.xyz/s/{code1}")
    );
    assert_eq!(state.store.blob_count().unwrap(), 1);

    // Second share with identical DDB1 blob deduplicates in board_blobs
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/shares")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(create_payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created2 = read_json(resp).await;
    let code2 = created2["code"].as_str().unwrap().to_string();
    assert_ne!(code1, code2);
    assert_eq!(state.store.blob_count().unwrap(), 1);
    assert_eq!(created1["share"]["blobHash"], created2["share"]["blobHash"]);

    // GET /api/shares/{code} increments views
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/shares/{code1}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let fetched1 = read_json(resp).await;
    assert_eq!(fetched1["views"], 1);
    assert_eq!(fetched1["token"], sample_blob);
    assert_eq!(
        fetched1["url"],
        format!("https://pindou.xiaban.xyz/s/{code1}")
    );

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/shares/{code1}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let fetched2 = read_json(resp).await;
    assert_eq!(fetched2["views"], 2);

    // POST /api/shares/{code}/fork increments forks
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/shares/{code1}/fork"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let forked = read_json(resp).await;
    assert_eq!(forked["code"], code1);
    assert_eq!(forked["forks"], 1);

    // GET /s/{code} injects <base href="/"> and escaped dynamic <title> / og:title
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/s/{code1}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(
        resp.headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok()),
        Some("text/html; charset=utf-8")
    );
    let html = read_text(resp).await;
    assert!(html.contains("<base href=\"/\">"));
    assert!(html.contains("<title>草莓柯基 &lt;测试&gt; &amp; &quot;精选&quot; · 豆豆工坊</title>"));
    assert!(html.contains(
        "<meta property=\"og:title\" content=\"草莓柯基 &lt;测试&gt; &amp; &quot;精选&quot; · 豆豆工坊\">"
    ));
    assert!(html.contains(&format!(
        "<meta property=\"og:url\" content=\"https://pindou.xiaban.xyz/s/{code1}\">"
    )));

    // DELETE /api/shares/{code} revokes owner's share
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri(format!("/api/shares/{code1}"))
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/shares/{code1}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn room_page_injects_base_and_dynamic_title() {
    let (app, _state, _token) = test_app();

    let resp = app
        .oneshot(
            Request::builder()
                .uri("/r/4829")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(
        resp.headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok()),
        Some("text/html; charset=utf-8")
    );
    let html = read_text(resp).await;
    assert!(html.contains("<base href=\"/\">"));
    assert!(html.contains("<title>加入拼豆房间 4829 · 豆豆工坊</title>"));
    assert!(html.contains("<meta property=\"og:url\" content=\"https://pindou.xiaban.xyz/r/4829\">"));
}

#[tokio::test]
async fn authenticated_drafts_and_works_roundtrip() {
    let (app, _state, token) = test_app();

    // Unauthenticated request rejected
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/me/drafts")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // Upsert draft v1
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/api/me/drafts/free_main")
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::from(
                    json!({
                        "mode": "free",
                        "boardMode": "free",
                        "title": "小猫挂件草稿",
                        "token": "DDB1:draft_token_v1",
                        "beadCount": 42,
                        "targetCount": 100
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let d1 = read_json(resp).await;
    assert_eq!(d1["draft"]["version"], 1);

    // Stale expectedVersion returns 409 Conflict
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/api/me/drafts/free_main")
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::from(
                    json!({
                        "title": "冲突更新",
                        "token": "DDB1:draft_token_v2",
                        "expectedVersion": 99
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);

    // Create work & soft delete
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/me/works")
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::from(
                    json!({
                        "title": "热缩定型柴犬",
                        "mode": "official",
                        "boardMode": "official",
                        "patternId": "corgi",
                        "gridLabel": "50×50",
                        "beadCount": 320,
                        "colorCount": 12,
                        "token": "DDB1:work_token_1"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created = read_json(resp).await;
    let work_id = created["work"]["workId"].as_str().unwrap().to_string();

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/me/works")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let works = read_json(resp).await;
    assert_eq!(works["items"].as_array().unwrap().len(), 1);

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri(format!("/api/me/works/{work_id}"))
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/me/works")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let works_after = read_json(resp).await;
    assert_eq!(works_after["items"].as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn admin_official_patterns_publish_and_public_api() {
    let (app, _state, xb_admin_token) = test_app();

    // 1. 未登录禁止访问管理接口
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/admin/patterns")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // 2. 错误密码拒绝登录
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/admin/login")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "username": "admin", "password": "wrong" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // 3. 正确账密登录拿 Admin JWT
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/admin/login")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "username": "admin", "password": "pindou-secret-2026" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let login_json = read_json(resp).await;
    let admin_jwt = login_json["token"].as_str().unwrap().to_string();

    // 4. 白名单相伴账号也可免密校验 /api/admin/me
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/admin/me")
                .header(header::AUTHORIZATION, format!("Bearer {xb_admin_token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let me_json = read_json(resp).await;
    assert_eq!(me_json["via"], "xiangban_allowlist");

    // 5. 创建一张草稿官方精品图纸（未上架时公开接口不可见）
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/admin/patterns")
                .header(header::CONTENT_TYPE, "application/json")
                .header("x-admin-token", &admin_jwt)
                .body(Body::from(
                    json!({
                        "id": "matcha-shiba",
                        "name": "抹茶柴犬",
                        "subtitle": "圆滚滚的柴犬端着抹茶杯",
                        "tag": "春季上新 · 36×36",
                        "difficulty": "官方精选",
                        "width": 36,
                        "height": 36,
                        "beadCount": 520,
                        "colorCount": 8,
                        "themeAccent": "#6DA36D",
                        "themeSecondary": "#E5A158",
                        "coverDataUrl": "data:image/png;base64,iVBORw0KGgo=",
                        "token": "DDB1:eJztwTEBAAAAwqD1T20ND6AAAAAA4NcAARAA",
                        "palette": [{"key":"A","code":"F5","name":"抹茶绿","hex":"#4FA867","count":200}],
                        "status": "draft",
                        "sortOrder": 5
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/patterns")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let pub_list = read_json(resp).await;
    assert_eq!(pub_list["items"].as_array().unwrap().len(), 0);

    // 6. 后台一键上架为 published → 公开列表 & 详情立即可见
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/api/admin/patterns/matcha-shiba")
                .header(header::CONTENT_TYPE, "application/json")
                .header("x-admin-token", &admin_jwt)
                .body(Body::from(
                    json!({ "status": "published", "sortOrder": 1 }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/patterns")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let pub_list = read_json(resp).await;
    assert_eq!(pub_list["items"].as_array().unwrap().len(), 1);
    assert_eq!(pub_list["items"][0]["id"], "matcha-shiba");
    assert_eq!(pub_list["items"][0]["name"], "抹茶柴犬");

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/patterns/matcha-shiba")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let detail = read_json(resp).await;
    assert_eq!(detail["pattern"]["id"], "matcha-shiba");
    assert!(detail["pattern"]["token"]
        .as_str()
        .unwrap()
        .starts_with("DDB1:"));

    // 7. 删除官方图纸后不再可见
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri("/api/admin/patterns/matcha-shiba")
                .header("x-admin-token", &admin_jwt)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/patterns/matcha-shiba")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}
