use crate::{auth::JwksVerifier, build_router, config::AppConfig, db::VoteStore, AppState};
use axum::{
    body::Body,
    http::{header, Request, StatusCode},
};
use base64::Engine;
use jsonwebtoken::{encode, Algorithm, DecodingKey, EncodingKey, Header};
use ring::signature::{Ed25519KeyPair, KeyPair};
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::Arc;
use tower::ServiceExt;
use uuid::Uuid;

#[derive(Serialize)]
struct TestClaims {
    sub: String,
    iss: String,
    aud: String,
    exp: usize,
}

fn test_app() -> (axum::Router, String) {
    let pkcs8 = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).unwrap();
    let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
    let pub_b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(kp.public_key().as_ref());
    let decoding = DecodingKey::from_ed_components(&pub_b64).unwrap();
    let encoding = EncodingKey::from_ed_der(pkcs8.as_ref());

    let claims = TestClaims {
        sub: Uuid::new_v4().to_string(),
        iss: "https://account.xiangban.xyz".into(),
        aud: "xiaban-web".into(),
        exp: (chrono::Utc::now().timestamp() + 3600) as usize,
    };
    let token = encode(&Header::new(Algorithm::EdDSA), &claims, &encoding).unwrap();

    let state = Arc::new(AppState {
        config: AppConfig::from_env(),
        store: VoteStore::open_in_memory().unwrap(),
        verifier: JwksVerifier::with_static_key(
            "https://account.xiangban.xyz".into(),
            "xiaban-web".into(),
            decoding,
        ),
    });
    (build_router(state), token)
}

async fn read_json(resp: axum::response::Response) -> Value {
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

#[tokio::test]
async fn feed_hides_options_and_detail_enforces_blind_until_vote() {
    let (app, _token) = test_app();

    // 1. Feed list returns 7 seeded polls without option labels
    let req = Request::builder()
        .uri("/api/polls")
        .header("x-visitor-id", "visitor_test_0001")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = read_json(resp).await;
    let items = body["items"].as_array().unwrap();
    assert_eq!(items.len(), 7);
    assert_eq!(items[0]["id"], "p-042");
    assert!(items[0].get("options").is_none());
    assert_eq!(items[0]["optionCount"], 4);

    // 2. Detail for p-042 hides vote counts before voting (blindUntilVote = true)
    let req = Request::builder()
        .uri("/api/polls/p-042")
        .header("x-visitor-id", "visitor_test_0001")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let detail = read_json(resp).await;
    assert_eq!(detail["poll"]["resultsVisible"], false);
    assert!(detail["poll"]["options"][0]["votes"].is_null());

    // 3. Cast vote unlocks results
    let req = Request::builder()
        .method("POST")
        .uri("/api/polls/p-042/vote")
        .header("x-visitor-id", "visitor_test_0001")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(json!({ "choice": "p042_a" }).to_string()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let voted = read_json(resp).await;
    assert_eq!(voted["poll"]["resultsVisible"], true);
    assert_eq!(voted["poll"]["userVote"], "p042_a");
    assert_eq!(voted["poll"]["options"][0]["votes"], 1776);

    // 4. Edit vote updates tallies & increments changedCount
    let req = Request::builder()
        .method("POST")
        .uri("/api/polls/p-042/vote")
        .header("x-visitor-id", "visitor_test_0001")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(json!({ "choice": "p042_b" }).to_string()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let edited = read_json(resp).await;
    assert_eq!(edited["poll"]["userVote"], "p042_b");
    assert_eq!(edited["poll"]["changedCount"], 1);
    assert_eq!(edited["poll"]["options"][0]["votes"], 1775);
    assert_eq!(edited["poll"]["options"][1]["votes"], 1207);
}

#[tokio::test]
async fn auth_gated_pk_and_custom_options_and_comments_sort() {
    let (app, token) = test_app();

    // p-041 requires XiangBan auth
    let req = Request::builder()
        .method("POST")
        .uri("/api/polls/p-041/vote")
        .header("x-visitor-id", "guest_00000001")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(json!({ "choice": "p041_a" }).to_string()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // With valid EdDSA JWT, voting succeeds
    let req = Request::builder()
        .method("POST")
        .uri("/api/polls/p-041/vote")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(json!({ "choice": "p041_a" }).to_string()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Add custom option on p-comm-3
    let req = Request::builder()
        .method("POST")
        .uri("/api/polls/p-comm-3/options")
        .header("x-visitor-id", "guest_00000002")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(json!({ "label": "去海边吹风放空" }).to_string()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let body = read_json(resp).await;
    assert_eq!(body["poll"]["options"].as_array().unwrap().len(), 5);

    // Post pure comment (no stance badge) and verify latest vs likes sorting
    let req = Request::builder()
        .method("POST")
        .uri("/api/polls/p-042/comments")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header("x-user-name", "%E6%9E%97%E5%B7%9D")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({ "text": "支持先小范围试点再推广。" }).to_string(),
        ))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    let req = Request::builder()
        .uri("/api/polls/p-042?comment_sort=latest")
        .header("x-visitor-id", "guest_00000002")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let latest = read_json(resp).await;
    assert_eq!(latest["poll"]["comments"][0]["text"], "支持先小范围试点再推广。");
    assert!(latest["poll"]["comments"][0].get("stance").is_none());

    let req = Request::builder()
        .uri("/api/polls/p-042?comment_sort=likes")
        .header("x-visitor-id", "guest_00000002")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let by_likes = read_json(resp).await;
    assert_eq!(by_likes["poll"]["comments"][0]["author"], "沈知行");
}

#[tokio::test]
async fn create_poll_multi_rating_and_proposals() {
    let (app, token) = test_app();

    // Multi vote on p-comm-1
    let req = Request::builder()
        .method("POST")
        .uri("/api/polls/p-comm-1/vote")
        .header("x-visitor-id", "guest_00000003")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(json!({ "choice": ["m1", "m2"] }).to_string()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Rating vote on p-comm-2
    let req = Request::builder()
        .method("POST")
        .uri("/api/polls/p-comm-2/vote")
        .header("x-visitor-id", "guest_00000003")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(json!({ "choice": { "r1": 5, "r2": 4 } }).to_string()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Create community poll
    let req = Request::builder()
        .method("POST")
        .uri("/api/polls")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header("x-user-name", "%E6%9E%97%E5%B7%9D")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({
                "type": "single",
                "title": "你会为无广告手机系统按年付费吗？",
                "desc": "假设每年 68 元，彻底关闭系统级开屏和推荐。",
                "deadlineHours": 72,
                "options": ["愿意，清净省心", "不愿意，硬件已买单"],
                "rules": {
                    "blindUntilVote": true,
                    "editable": true,
                    "anonymous": false,
                    "allowCustomOption": false,
                    "requireAuth": false
                }
            })
            .to_string(),
        ))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Create & upvote proposal
    let req = Request::builder()
        .method("POST")
        .uri("/api/proposals")
        .header("x-visitor-id", "guest_00000003")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({ "title": "周三放假一天是否比连休三天更解压？" }).to_string(),
        ))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);
    let created = read_json(resp).await;
    let pr_id = created["proposal"]["id"].as_str().unwrap();

    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/proposals/{pr_id}/upvote"))
        .header("x-visitor-id", "guest_00000003")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let toggled = read_json(resp).await;
    assert_eq!(toggled["upvoted"], false);
}
