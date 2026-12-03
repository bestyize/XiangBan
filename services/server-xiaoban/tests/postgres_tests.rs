//! Tests against a real PostgreSQL server: the search cache, the admin tables and the admin API.
//!
//! They run only when `TEST_DATABASE_URL` is set, e.g.
//! `TEST_DATABASE_URL=postgres://postgres:password123@localhost:5432/postgres cargo test --test postgres_tests`.
//! Each test works in its own throwaway schema, so existing data is never touched.

use axum::{
    body::Body,
    http::{header, HeaderMap, Request, StatusCode},
    Router,
};
use serde_json::{json, Value};
use sqlx::{postgres::PgPoolOptions, PgPool};
use std::{sync::Arc, time::Duration};
use tower::ServiceExt;
use wallpaper_collect::{
    admin::AdminService,
    api::{create_api_router, AppState},
    config::AppConfig,
    db::Database,
    models::{
        Author, CopyFile, DownloadUrls, LocalCopy, MediaType, Orientation, Resolution, SearchQuery,
        Stats, VideoMeta, VideoQuality, WallpaperItem,
    },
    providers::ProviderRegistry,
    runtime::{self, CacheSettings, Runtime},
    services::{CachedSearch, SearchCache, WallpaperAggregator, WallpaperCollector},
    store::Store,
};

struct TestDb {
    admin_pool: PgPool,
    pool: PgPool,
    schema: String,
}

impl TestDb {
    async fn connect() -> Option<Self> {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
            eprintln!("skipped: set TEST_DATABASE_URL to run the PostgreSQL tests");
            return None;
        };
        let schema = format!("wc_test_{}", uuid::Uuid::new_v4().simple());
        let admin_pool = PgPool::connect(&url).await.expect("connect to TEST_DATABASE_URL");
        sqlx::query(&format!("CREATE SCHEMA {schema}"))
            .execute(&admin_pool)
            .await
            .expect("create test schema");

        let search_path = schema.clone();
        let pool = PgPoolOptions::new()
            .max_connections(6)
            .after_connect(move |conn, _| {
                let search_path = search_path.clone();
                Box::pin(async move {
                    sqlx::query(&format!("SET search_path TO {search_path}"))
                        .execute(conn)
                        .await?;
                    Ok(())
                })
            })
            .connect(&url)
            .await
            .expect("connect with test search_path");

        Some(Self { admin_pool, pool, schema })
    }

    async fn store(&self) -> Store {
        Store::init(self.pool.clone()).await.expect("create admin tables")
    }

    async fn cleanup(self) {
        self.pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {} CASCADE", self.schema))
            .execute(&self.admin_pool)
            .await
            .expect("drop test schema");
    }
}

fn config() -> AppConfig {
    AppConfig {
            analytics_salt: None,
        server_host: "127.0.0.1".into(),
        server_port: 0,
        database_url: None,
        unsplash_access_key: None,
        pixabay_api_key: None,
        pexels_api_key: None,
        okslop_api_key: None,
        bing_api_key: None,
        enable_demo_data: true,
        cache_ttl_secs: 3600,
        auto_sync_interval_mins: 0,
        account_issuer: "https://account.xiangban.xyz".into(),
        account_jwks_url: None,
        account_allowed_clients: vec![
            "xiangban-wallpaper-web".into(),
            "xiaoban-desktop-wallpaper".into(),
            "xiaoban-mobile-wallpaper".into(),
        ],
        account_public_key: None,
    }
}

async fn configure_cache(store: &Store, runtime: &Runtime, enabled: bool, ttl_secs: u64, max_entries: u64) {
    runtime::save_cache_settings(
        store,
        &CacheSettings {
            enabled,
            ttl_secs,
            max_entries,
        },
    )
    .await
    .unwrap();
    runtime.reload(store).await.unwrap();
}

fn entry(tag: &str) -> CachedSearch {
    CachedSearch {
        items: Vec::new(),
        providers: vec![tag.to_string()],
        has_more: false,
    }
}

fn demo_query(q: &str, page: u32) -> SearchQuery {
    SearchQuery {
        q: Some(q.to_string()),
        category: None,
        media_type: Some(MediaType::Image),
        orientation: None,
        provider: None,
        page: Some(page),
        per_page: Some(10),
        sort: None,
    }
}

/* ---------------------------------- search cache ---------------------------------- */

#[tokio::test]
async fn cache_serves_identical_requests_and_counts_them() {
    let Some(db) = TestDb::connect().await else { return };
    let store = db.store().await;
    let runtime = Runtime::empty();
    let cache = SearchCache::new(Some(store), runtime);
    assert!(cache.is_active());

    let key = SearchCache::key(&demo_query("space", 1));
    assert!(cache.lookup(&key).await.is_none());
    cache.put(&key, &entry("first")).await;

    let hit = cache.lookup(&key).await.expect("stored entry is served");
    assert_eq!(hit.providers, vec!["first"]);

    // Any difference in the request is a different entry.
    for other in [demo_query("space", 2), demo_query("Space", 1), demo_query("space ", 1)] {
        let other_key = SearchCache::key(&other);
        if other_key != key {
            assert!(cache.lookup(&other_key).await.is_none(), "{other_key}");
        }
    }

    let stats = cache.stats().await.unwrap();
    assert!(stats.available);
    assert_eq!(stats.entries, 1);
    assert!(stats.bytes > 0);
    assert_eq!(stats.hits, 1);

    assert_eq!(cache.clear().await.unwrap(), 1);
    assert!(cache.lookup(&key).await.is_none());
    assert_eq!(cache.stats().await.unwrap().entries, 0);
    db.cleanup().await;
}

#[tokio::test]
async fn cache_evicts_the_least_recently_used_entry() {
    let Some(db) = TestDb::connect().await else { return };
    let store = db.store().await;
    let runtime = Runtime::empty();
    configure_cache(&store, &runtime, true, 3600, 3).await;
    let cache = SearchCache::new(Some(store.clone()), runtime.clone());

    for key in ["k1", "k2", "k3"] {
        cache.put(key, &entry(key)).await;
    }
    // Using k1 makes k2 the entry that has gone unused the longest.
    assert!(cache.lookup("k1").await.is_some());
    cache.put("k4", &entry("k4")).await;

    assert!(cache.lookup("k2").await.is_none(), "least recently used entry is evicted");
    for key in ["k1", "k3", "k4"] {
        assert!(cache.lookup(key).await.is_some(), "{key} should survive");
    }
    assert_eq!(cache.stats().await.unwrap().entries, 3);

    // Lowering the limit in the console trims at once, again from the least recently used end.
    assert!(cache.lookup("k3").await.is_some());
    configure_cache(&store, &runtime, true, 3600, 1).await;
    cache.enforce_limits().await;
    assert_eq!(cache.stats().await.unwrap().entries, 1);
    assert!(cache.lookup("k3").await.is_some(), "the most recently used entry is the one kept");
    assert!(cache.lookup("k1").await.is_none());
    assert!(cache.lookup("k4").await.is_none());
    db.cleanup().await;
}

#[tokio::test]
async fn cache_entries_expire_after_the_configured_lifetime() {
    let Some(db) = TestDb::connect().await else { return };
    let store = db.store().await;
    let runtime = Runtime::empty();
    configure_cache(&store, &runtime, true, 1, 100).await;
    let cache = SearchCache::new(Some(store.clone()), runtime.clone());

    cache.put("short-lived", &entry("x")).await;
    assert!(cache.lookup("short-lived").await.is_some());

    tokio::time::sleep(Duration::from_millis(1300)).await;
    assert!(cache.lookup("short-lived").await.is_none(), "older than the 1 second lifetime");

    // The lifetime is judged when an entry is read, so a longer setting applies to existing entries too.
    configure_cache(&store, &runtime, true, 3600, 100).await;
    assert!(cache.lookup("short-lived").await.is_some());

    // Expired rows are removed on the next write.
    configure_cache(&store, &runtime, true, 1, 100).await;
    tokio::time::sleep(Duration::from_millis(1300)).await;
    cache.put("fresh", &entry("y")).await;
    assert_eq!(cache.stats().await.unwrap().entries, 1);
    db.cleanup().await;
}

#[tokio::test]
async fn disabled_cache_stores_and_serves_nothing() {
    let Some(db) = TestDb::connect().await else { return };
    let store = db.store().await;
    let runtime = Runtime::empty();
    configure_cache(&store, &runtime, false, 3600, 100).await;
    let cache = SearchCache::new(Some(store), runtime);

    assert!(!cache.is_active());
    cache.put("k", &entry("x")).await;
    assert!(cache.lookup("k").await.is_none());
    assert_eq!(cache.stats().await.unwrap().entries, 0);
    db.cleanup().await;
}

#[tokio::test]
async fn aggregator_answers_repeat_searches_from_the_cache() {
    let Some(db) = TestDb::connect().await else { return };
    let store = db.store().await;
    let runtime = Runtime::empty();
    let cache = SearchCache::new(Some(store), runtime.clone());
    let aggregator = Arc::new(WallpaperAggregator::new(
        ProviderRegistry::new(&runtime, true),
        Database::init(None).await,
        cache.clone(),
    ));

    let query = demo_query("space", 1);
    let first = aggregator.search(&query).await.unwrap();
    assert!(!first.items.is_empty());
    assert_ne!(first.providers, vec!["cache"]);

    let second = aggregator.search(&query).await.unwrap();
    assert_eq!(second.providers, vec!["cache"]);
    assert_eq!(second.items.len(), first.items.len());

    let other_page = aggregator.search(&demo_query("space", 2)).await.unwrap();
    assert_ne!(other_page.providers, vec!["cache"]);
    db.cleanup().await;
}

#[tokio::test]
async fn concurrent_identical_searches_reach_the_providers_once() {
    let Some(db) = TestDb::connect().await else { return };
    let store = db.store().await;
    let runtime = Runtime::empty();
    let cache = SearchCache::new(Some(store), runtime.clone());
    let aggregator = Arc::new(WallpaperAggregator::new(
        ProviderRegistry::new(&runtime, true),
        Database::init(None).await,
        cache.clone(),
    ));

    let query = demo_query("cyberpunk", 1);
    let searches = (0..8).map(|_| {
        let aggregator = aggregator.clone();
        let query = query.clone();
        async move { aggregator.search(&query).await.unwrap() }
    });
    let results = futures::future::join_all(searches).await;
    assert!(results.iter().all(|r| !r.items.is_empty()));

    let stats = cache.stats().await.unwrap();
    assert_eq!(stats.misses, 1, "only one request should have gone upstream");
    assert_eq!(stats.hits, 7);
    db.cleanup().await;
}

/* ---------------------------------- stored configuration ---------------------------------- */

#[tokio::test]
async fn env_keys_are_imported_once_and_then_managed_in_the_database() {
    let Some(db) = TestDb::connect().await else { return };
    let store = db.store().await;
    let mut cfg = config();
    cfg.pexels_api_key = Some("env-pexels-key-1234".into());
    cfg.okslop_api_key = Some("env-okslop-key-5678".into());

    let runtime = Runtime::load(&store, &cfg).await.unwrap();
    assert!(runtime.has_keys("pexels"));
    assert!(runtime.has_keys("okslop"), "OKSLOP_API_KEY is imported like the other providers' keys");
    let keys = store.list_keys().await.unwrap();
    assert_eq!(keys.len(), 2);
    let pexels = keys.iter().find(|k| k.provider == "pexels").expect("pexels key");
    assert!(keys.iter().any(|k| k.provider == "okslop"));

    // Deleting one in the console must stick across restarts.
    assert!(store.delete_key("pexels", pexels.id).await.unwrap());
    let runtime = Runtime::load(&store, &cfg).await.unwrap();
    assert!(!runtime.has_keys("pexels"));
    assert!(runtime.has_keys("okslop"), "the other provider's key is untouched");
    let left = store.list_keys().await.unwrap();
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].provider, "okslop");
    db.cleanup().await;
}

#[tokio::test]
async fn keys_rotate_and_disabled_keys_are_left_out() {
    let Some(db) = TestDb::connect().await else { return };
    let store = db.store().await;
    let runtime = Runtime::empty();

    let a = store.insert_key("unsplash", "a", "aaaaaaaa-key").await.unwrap();
    let b = store.insert_key("unsplash", "b", "bbbbbbbb-key").await.unwrap();
    store.insert_key("unsplash", "c", "cccccccc-key").await.unwrap();
    assert!(store.update_key("unsplash", b, None, Some(false)).await.unwrap());
    assert!(store.update_key("unsplash", a, Some("renamed"), None).await.unwrap());
    assert!(!store.update_key("pexels", a, Some("wrong provider"), None).await.unwrap());
    runtime.reload(&store).await.unwrap();

    let rows = store.list_keys().await.unwrap();
    assert_eq!(rows.iter().find(|k| k.id == a).unwrap().label, "renamed");
    assert!(rows.iter().find(|k| k.id == a).unwrap().enabled, "label change keeps the enabled flag");
    assert!(!rows.iter().find(|k| k.id == b).unwrap().enabled);
    assert_eq!(store.count_keys("unsplash").await.unwrap(), 3);
    assert!(runtime.has_keys("unsplash"));
    db.cleanup().await;
}

/* ---------------------------------- admin API ---------------------------------- */

async fn build_app(db: &TestDb) -> (Router, AppState) {
    let store = db.store().await;
    let cfg = config();
    let runtime = Runtime::load(&store, &cfg).await.unwrap();
    let registry = ProviderRegistry::new(&runtime, true);
    let database = Database::init(None).await;
    let cache = SearchCache::new(Some(store.clone()), runtime.clone());
    let state = AppState {
        aggregator: Arc::new(WallpaperAggregator::new(registry.clone(), database.clone(), cache.clone())),
        collector: Arc::new(WallpaperCollector::new(registry.clone(), database.clone(), 0)),
        registry,
        db: database,
        runtime,
        cache,
        admin: AdminService::bootstrap(Some(store)).await.unwrap(),
        verifier: Arc::new(wallpaper_collect::auth::JwksVerifier::new(&cfg)),
        config: cfg,
    };
    (create_api_router(state.clone()), state)
}

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    body: Value,
}

async fn call(app: &Router, method: &str, path: &str, cookie: Option<&str>, body: Option<Value>) -> Reply {
    call_from(app, method, path, cookie, None, body).await
}

async fn call_from(app: &Router, method: &str, path: &str, cookie: Option<&str>, origin: Option<&str>, body: Option<Value>) -> Reply {
    let mut request = Request::builder()
        .method(method)
        .uri(format!("/api/v1/admin{path}"))
        .header(header::HOST, "localhost:8081");
    if let Some(cookie) = cookie {
        request = request.header(header::COOKIE, cookie);
    }
    if let Some(origin) = origin {
        request = request.header(header::ORIGIN, origin);
    }
    let request = match body {
        Some(json) => request
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json.to_string()))
            .unwrap(),
        None => request.body(Body::empty()).unwrap(),
    };
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    Reply { status, headers, body }
}

async fn sign_in(app: &Router, username: &str, password: &str) -> Reply {
    call(app, "POST", "/auth/login", None, Some(json!({ "username": username, "password": password }))).await
}

fn session_cookie(reply: &Reply) -> String {
    let set_cookie = reply.headers.get(header::SET_COOKIE).expect("login sets a cookie").to_str().unwrap();
    set_cookie.split(';').next().unwrap().to_string()
}

#[tokio::test]
async fn production_admin_hosts_serve_only_their_own_routes() {
    use wallpaper_collect::admin::{DEFAULT_PASSWORD, DEFAULT_USERNAME};

    let Some(db) = TestDb::connect().await else { return };
    let (app, _) = build_app(&db).await;
    let cookie = session_cookie(&sign_in(&app, DEFAULT_USERNAME, DEFAULT_PASSWORD).await);
    for (path, wallpaper_status, manager_status) in [
        ("/desktop", StatusCode::NOT_FOUND, StatusCode::OK),
        ("/desktop/releases", StatusCode::NOT_FOUND, StatusCode::OK),
        ("/android/features", StatusCode::NOT_FOUND, StatusCode::OK),
        ("/ai/providers", StatusCode::NOT_FOUND, StatusCode::OK),
        ("/providers", StatusCode::OK, StatusCode::NOT_FOUND),
        ("/auth/me", StatusCode::OK, StatusCode::OK),
    ] {
        for (host, expected) in [
            ("wallpaper.xiangban.xyz", wallpaper_status),
            ("manager.xiangban.xyz", manager_status),
        ] {
            let request = Request::builder()
                .uri(format!("/api/v1/admin{path}"))
                .header(header::HOST, host)
                .header(header::COOKIE, &cookie)
                .body(Body::empty())
                .unwrap();
            let response = app.clone().oneshot(request).await.unwrap();
            assert_eq!(response.status(), expected, "{host}{path}");
        }
    }
    db.cleanup().await;
}

async fn public_call(app: &Router, path: &str) -> Reply {
    let response=app.clone().oneshot(Request::builder().uri(path).body(Body::empty()).unwrap()).await.unwrap();
    let status=response.status();let headers=response.headers().clone();
    let bytes=axum::body::to_bytes(response.into_body(),1024*1024).await.unwrap();
    Reply {status,headers,body:serde_json::from_slice(&bytes).unwrap_or(Value::Null)}
}

async fn public_at(app: &Router, host: &str, path: &str) -> axum::response::Response {
    let request = Request::builder().uri(path).header(header::HOST, host).body(Body::empty()).unwrap();
    app.clone().oneshot(request).await.unwrap()
}

#[tokio::test]
async fn production_public_hosts_separate_client_and_wallpaper_routes() {
    let Some(db) = TestDb::connect().await else { return };
    let (app, _) = build_app(&db).await;
    let manager = "manager.xiangban.xyz";
    let wallpaper = "wallpaper.xiangban.xyz";
    for path in [
        "/api/v1/android/features", "/api/v1/ai/providers", "/api/v1/desktop/product",
        "/api/v1/desktop/announcements", "/api/v1/desktop/updates?currentVersion=1.0.0&target=windows-x86_64",
    ] {
        assert!(public_at(&app, manager, path).await.status().is_success(), "{path}");
        assert_eq!(public_at(&app, wallpaper, path).await.status(), StatusCode::NOT_FOUND, "{path}");
    }
    for path in [
        "/api/v1/ai/plugins", "/api/v1/ai/plugins/categories", "/api/v1/ai/plugins/example",
        "/api/v1/ai/plugins/example/readme", "/api/v1/ai/plugins/example/download",
        "/app-packages/xiaoban-infer.exe", "/app-packages/xiaoban-infer-macos-arm64",
    ] {
        assert_eq!(public_at(&app, wallpaper, path).await.status(), StatusCode::NOT_FOUND, "{path}");
    }
    for path in ["/api/v1/categories", "/api/v1/wallpapers/search", "/api/v1/providers"] {
        assert!(public_at(&app, wallpaper, path).await.status().is_success(), "{path}");
        assert_eq!(public_at(&app, manager, path).await.status(), StatusCode::NOT_FOUND, "{path}");
    }
    db.cleanup().await;
}

#[tokio::test]
async fn android_features_default_closed_and_follow_admin_changes() {
    use wallpaper_collect::admin::{DEFAULT_PASSWORD, DEFAULT_USERNAME};

    let Some(db) = TestDb::connect().await else { return };
    let (app, _) = build_app(&db).await;
    let public = "/api/v1/android/features";
    let admin = "/android/features";
    let initial = public_call(&app, public).await;
    assert_eq!(initial.status, StatusCode::OK);
    assert_eq!(initial.body, json!({"offlineApkExport": false}));
    assert_eq!(initial.headers[header::CACHE_CONTROL], "no-store");
    let open = json!({"offlineApkExport": true});
    assert_eq!(call(&app, "PUT", admin, None, Some(open.clone())).await.status, StatusCode::UNAUTHORIZED);
    let cookie = session_cookie(&sign_in(&app, DEFAULT_USERNAME, DEFAULT_PASSWORD).await);
    for enabled in [true, false] {
        let value = json!({"offlineApkExport": enabled});
        let result = call(&app, "PUT", admin, Some(&cookie), Some(value.clone())).await;
        assert_eq!(result.status, StatusCode::OK);
        assert_eq!(result.body, value);
        assert!(call(&app, "PUT", admin, Some(&cookie), Some(json!({}))).await.status.is_client_error());
        assert_eq!(call(&app, "GET", admin, Some(&cookie), None).await.body, value);
        assert_eq!(public_call(&app, public).await.body, value);
    }
    db.cleanup().await;
}

async fn upload_package(app:&Router,cookie:Option<&str>,target:&str,name:&str,content:&[u8])->Reply{
    let boundary=uuid::Uuid::new_v4().simple().to_string();
    let mut body=format!("--{boundary}\r\nContent-Disposition: form-data; name=\"target\"\r\n\r\n{target}\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n").into_bytes();
    body.extend_from_slice(content);body.extend(format!("\r\n--{boundary}--\r\n").as_bytes());
    let mut request=Request::builder().method("POST").uri("/api/v1/admin/desktop/packages").header(header::HOST,"localhost:8081").header(header::CONTENT_TYPE,format!("multipart/form-data; boundary={boundary}"));
    if let Some(cookie)=cookie{request=request.header(header::COOKIE,cookie);}
    let response=app.clone().oneshot(request.body(Body::from(body)).unwrap()).await.unwrap();let status=response.status();let headers=response.headers().clone();
    let bytes=axum::body::to_bytes(response.into_body(),1024*1024).await.unwrap();Reply{status,headers,body:serde_json::from_slice(&bytes).unwrap_or(Value::Null)}
}

#[tokio::test]
async fn app_upload_publication_download_and_withdrawal_share_the_release_record(){
    use sha2::{Digest,Sha256};
    let Some(db)=TestDb::connect().await else{return};let (app,_)=build_app(&db).await;
    let mut content=format!("test installer {}",uuid::Uuid::new_v4()).into_bytes();content.resize(3*1024*1024,b'x');
    assert_eq!(upload_package(&app,None,"windows-x86_64","test.zip",&content).await.status,StatusCode::UNAUTHORIZED);
    let cookie=session_cookie(&sign_in(&app,"admin","123456").await);
    let uploaded=upload_package(&app,Some(&cookie),"windows-x86_64","小伴-Windows.zip",&content).await;
    assert_eq!(uploaded.status,StatusCode::CREATED,"{}",uploaded.body);
    assert_eq!(uploaded.body["sha256"],format!("{:x}",Sha256::digest(&content)));assert_eq!(uploaded.body["bytes"],content.len());
    let url=uploaded.body["url"].as_str().unwrap();assert_eq!(public_call(&app,url).await.status,StatusCode::NOT_FOUND);
    let mut release=json!({"version":"1.2.0","notes":"新版本","publishedAt":"2026-01-01T00:00:00Z","published":false,"platforms":{"windows-x86_64":{"url":url,"sha256":"0".repeat(64),"bytes":1}}});
    let saved=call(&app,"PUT","/desktop/releases/1.2.0",Some(&cookie),Some(release.clone())).await;
    assert_eq!(saved.status,StatusCode::OK,"{}",saved.body);assert_eq!(saved.body["platforms"]["windows-x86_64"]["sha256"],uploaded.body["sha256"]);
    assert_eq!(public_call(&app,url).await.status,StatusCode::NOT_FOUND);
    release["published"]=json!(true);release["publishedAt"]=json!("2100-01-01T00:00:00Z");
    assert_eq!(call(&app,"PUT","/desktop/releases/1.2.0",Some(&cookie),Some(release.clone())).await.status,StatusCode::OK);
    assert_eq!(public_call(&app,url).await.status,StatusCode::NOT_FOUND);
    release["publishedAt"]=json!("2026-01-01T00:00:00Z");
    release["published"]=json!(true);release["platforms"]["windows-x86_64"]["url"]=json!(format!("http://localhost:8087{url}"));assert_eq!(call(&app,"PUT","/desktop/releases/1.2.0",Some(&cookie),Some(release.clone())).await.status,StatusCode::OK);
    let product = public_at(&app, "manager.xiangban.xyz", "/api/v1/desktop/product").await;
    let body: Value = serde_json::from_slice(&axum::body::to_bytes(product.into_body(), 65536).await.unwrap()).unwrap();
    assert_eq!(body["downloads"]["windows-x86_64"]["url"], format!("https://manager.xiangban.xyz{url}"));
    assert_eq!(public_at(&app, "manager.xiangban.xyz", url).await.status(), StatusCode::OK);
    assert_eq!(public_at(&app, "wallpaper.xiangban.xyz", url).await.status(), StatusCode::NOT_FOUND);
    let response=app.clone().oneshot(Request::builder().uri(url).header(header::HOST,"127.0.0.1:8087").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(response.status(),StatusCode::OK);assert!(response.headers()[header::CONTENT_DISPOSITION].to_str().unwrap().contains("filename*=UTF-8''"));assert_eq!(response.headers()[header::CACHE_CONTROL],"no-store");
    assert_eq!(axum::body::to_bytes(response.into_body(),5*1024*1024).await.unwrap().as_ref(),content);
    let response=app.clone().oneshot(Request::builder().uri(url).header(header::RANGE,"bytes=0-3").body(Body::empty()).unwrap()).await.unwrap();assert_eq!(response.status(),StatusCode::PARTIAL_CONTENT);assert_eq!(axum::body::to_bytes(response.into_body(),1024).await.unwrap().as_ref(),&content[..4]);
    let response=app.clone().oneshot(Request::builder().uri("/api/v1/desktop/updates?currentVersion=0.1.0&target=windows-x86_64").header(header::HOST,"127.0.0.1:8087").body(Body::empty()).unwrap()).await.unwrap();
    let update:Value=serde_json::from_slice(&axum::body::to_bytes(response.into_body(),1024*1024).await.unwrap()).unwrap();assert_eq!(update["platforms"]["windows-x86_64"]["url"],format!("http://127.0.0.1:8087{url}"));
    let config=call(&app,"GET","/desktop",Some(&cookie),None).await.body;
    let patched=call(&app,"PATCH","/desktop",Some(&cookie),Some(json!({"siteUrl":config["siteUrl"],"introduction":"修改介绍","announcements":[]}))).await;assert_eq!(patched.status,StatusCode::OK);assert_eq!(patched.body["releases"][0]["version"],"1.2.0");
    release["published"]=json!(false);call(&app,"PUT","/desktop/releases/1.2.0",Some(&cookie),Some(release)).await;assert_eq!(public_call(&app,url).await.status,StatusCode::NOT_FOUND);
    assert_eq!(call(&app,"DELETE","/desktop/releases/1.2.0",Some(&cookie),None).await.status,StatusCode::OK);assert!(call(&app,"GET","/desktop/releases",Some(&cookie),None).await.body["releases"].as_array().unwrap().is_empty());
    tokio::fs::remove_file(format!("app-packages/{}.zip",uploaded.body["id"].as_str().unwrap())).await.unwrap();db.cleanup().await;
}

#[tokio::test]
async fn app_upload_rejects_bad_file_names_platforms_and_empty_files(){
    let Some(db)=TestDb::connect().await else{return};let (app,_)=build_app(&db).await;let cookie=session_cookie(&sign_in(&app,"admin","123456").await);
    for (target,name,data) in [("windows-x86_64","../escape.exe",b"MZ".as_slice()),("windows-x86_64","app.dmg",b"data".as_slice()),("darwin-aarch64","app.exe",b"MZ".as_slice()),("android-arm64","app.exe",b"MZ".as_slice()),("windows-x86_64","empty.zip",b"".as_slice())]{assert_eq!(upload_package(&app,Some(&cookie),target,name,data).await.status,StatusCode::BAD_REQUEST);}
    let uploaded=upload_package(&app,Some(&cookie),"darwin-aarch64","app.dmg",b"test dmg").await;assert_eq!(uploaded.status,StatusCode::CREATED);
    let wrong=json!({"version":"2.0.0","notes":"","publishedAt":"2026-01-01T00:00:00Z","published":true,"platforms":{"windows-x86_64":{"url":uploaded.body["url"]}}});assert_eq!(call(&app,"PUT","/desktop/releases/2.0.0",Some(&cookie),Some(wrong)).await.status,StatusCode::BAD_REQUEST);
    tokio::fs::remove_file(format!("app-packages/{}.dmg",uploaded.body["id"].as_str().unwrap())).await.unwrap();
    let android_uploaded=upload_package(&app,Some(&cookie),"android-arm64","app.apk",b"test apk").await;assert_eq!(android_uploaded.status,StatusCode::CREATED);
    tokio::fs::remove_file(format!("app-packages/{}.apk",android_uploaded.body["id"].as_str().unwrap())).await.unwrap();db.cleanup().await;
}

#[tokio::test]
async fn desktop_releases_announcements_and_admin_configuration_share_one_source() {
    let Some(db)=TestDb::connect().await else{return};
    let (app,_)=build_app(&db).await;
    assert_eq!(call(&app,"PUT","/desktop",None,Some(json!({}))).await.status,StatusCode::UNAUTHORIZED);
    let cookie=session_cookie(&sign_in(&app,"admin","123456").await);
    let mut config=call(&app,"GET","/desktop",Some(&cookie),None).await.body;
    config["releases"]=json!([
        {"version":"1.9.0","notes":"Old","publishedAt":"2026-01-01T00:00:00Z","published":true,"platforms":{"windows-x86_64":{"url":"https://example.com/old.zip"}}},
        {"version":"1.10.0","notes":"New","publishedAt":"2026-01-02T00:00:00Z","published":true,"platforms":{"windows-x86_64":{"url":"https://example.com/new.zip"}}},
        {"version":"2.0.0","notes":"Mac","publishedAt":"2026-01-02T00:00:00Z","published":true,"platforms":{"darwin-aarch64":{"url":"https://example.com/mac.zip"}}},
        {"version":"0.3.0","notes":"Android","publishedAt":"2026-01-02T00:00:00Z","published":true,"platforms":{"android-arm64":{"url":"https://example.com/android.apk"}}},
        {"version":"3.0.0","notes":"Draft","publishedAt":"2026-01-02T00:00:00Z","published":false,"platforms":{"windows-x86_64":{"url":"https://example.com/draft.zip"}}}
    ]);
    config["announcements"]=json!([
        {"id":"notice","title":"公告","body":"桌面与网站","published":true,"audience":["desktop","website"],"startsAt":null,"endsAt":null},
        {"id":"private","title":"草稿","body":"隐藏","published":false,"audience":["desktop"],"startsAt":null,"endsAt":null},
        {"id":"expired","title":"过期","body":"隐藏","published":true,"audience":["desktop"],"startsAt":null,"endsAt":"2026-01-01T00:00:00Z"}
    ]);
    let saved=call(&app,"PUT","/desktop",Some(&cookie),Some(config.clone())).await;
    assert_eq!(saved.status,StatusCode::OK,"{}",saved.body);
    let product=public_call(&app,"/api/v1/desktop/product").await;
    assert_eq!(product.headers[header::CACHE_CONTROL],"no-store");
    assert_eq!(product.body["downloads"]["windows-x86_64"]["version"],"1.10.0");
    assert_eq!(product.body["downloads"]["darwin-aarch64"]["version"],"2.0.0");
    assert_eq!(product.body["downloads"]["android-arm64"]["version"],"0.3.0");
    assert_eq!(product.body["announcements"].as_array().unwrap().len(),1);
    let update=public_call(&app,"/api/v1/desktop/updates?currentVersion=1.9.0&target=windows-x86_64").await;
    assert_eq!(update.status,StatusCode::OK);assert_eq!(update.body["version"],"1.10.0");
    assert_eq!(public_call(&app,"/api/v1/desktop/updates?currentVersion=1.10.0&target=windows-x86_64").await.status,StatusCode::NO_CONTENT);
    let android_update=public_call(&app,"/api/v1/desktop/updates?currentVersion=0.2.0&target=android-arm64").await;
    assert_eq!(android_update.status,StatusCode::OK);assert_eq!(android_update.body["version"],"0.3.0");
    assert_eq!(public_call(&app,"/api/v1/desktop/updates?currentVersion=0.3.0&target=android-arm64").await.status,StatusCode::NO_CONTENT);
    assert_eq!(public_call(&app,"/api/v1/desktop/updates?currentVersion=0.1.0&target=darwin-x86_64").await.status,StatusCode::NO_CONTENT);
    assert_eq!(public_call(&app,"/api/v1/desktop/updates?currentVersion=invalid&target=windows-x86_64").await.status,StatusCode::BAD_REQUEST);
    let notices=public_call(&app,"/api/v1/desktop/announcements").await;
    assert_eq!(notices.body["items"].as_array().unwrap().len(),1);
    let revision=notices.body["items"][0]["revision"].clone();
    config["announcements"][0]["body"]=json!("修改后的内容");
    assert_eq!(call(&app,"PUT","/desktop",Some(&cookie),Some(config.clone())).await.status,StatusCode::OK);
    assert_ne!(public_call(&app,"/api/v1/desktop/announcements").await.body["items"][0]["revision"],revision);
    let (restarted,_)=build_app(&db).await;
    assert_eq!(public_call(&restarted,"/api/v1/desktop/product").await.body["downloads"]["windows-x86_64"]["version"],"1.10.0");
    config["announcements"][0]["published"]=json!(false);
    call(&app,"PUT","/desktop",Some(&cookie),Some(config.clone())).await;
    assert!(public_call(&app,"/api/v1/desktop/announcements").await.body["items"].as_array().unwrap().is_empty());
    config["releases"][0]["platforms"]["windows-x86_64"]["url"]=json!("javascript:alert(1)");
    assert_eq!(call(&app,"PUT","/desktop",Some(&cookie),Some(config)).await.status,StatusCode::BAD_REQUEST);
    db.cleanup().await;
}

#[tokio::test]
async fn android_notices_are_a_separate_list_with_dialog_fields_and_validated_links() {
    let Some(db)=TestDb::connect().await else{return};
    let (app,_)=build_app(&db).await;
    let cookie=session_cookie(&sign_in(&app,"admin","123456").await);
    let mut config=call(&app,"GET","/desktop",Some(&cookie),None).await.body;
    config["announcements"]=json!([
        {"id":"desktop-only","title":"桌面","body":"仅桌面","published":true,"audience":["desktop"],"startsAt":null,"endsAt":null},
        {"id":"tip","title":"提示","body":"可跳过","published":true,"audience":["android"],"startsAt":null,"endsAt":null},
        {"id":"must","title":"必读","body":"不可跳过","published":true,"audience":["android","desktop"],"startsAt":null,"endsAt":null,
         "skippable":false,"confirmText":" 去下载 ","cancelText":"  ","confirmUrl":"https://wallpaper.xiangban.xyz/#desktop-downloads"}
    ]);
    let saved=call(&app,"PUT","/desktop",Some(&cookie),Some(config.clone())).await;
    assert_eq!(saved.status,StatusCode::OK,"{}",saved.body);
    // Blanks are stored as absent, labels are trimmed, and a notice written without the new keys stays skippable.
    assert_eq!(saved.body["announcements"][2]["confirmText"],"去下载");
    assert!(saved.body["announcements"][2]["cancelText"].is_null());
    assert_eq!(saved.body["announcements"][1]["skippable"],true);

    let phone=public_call(&app,"/api/v1/desktop/announcements?audience=android").await;
    assert_eq!(phone.status,StatusCode::OK);assert_eq!(phone.headers[header::CACHE_CONTROL],"no-store");
    assert_eq!(phone.body["audience"],"android");
    let items=phone.body["items"].as_array().unwrap();
    assert_eq!(items.iter().map(|n|n["id"].as_str().unwrap()).collect::<Vec<_>>(),["tip","must"]);
    assert_eq!(items[0]["skippable"],true);assert!(items[0].get("confirmUrl").is_none());
    assert_eq!(items[1]["skippable"],false);assert_eq!(items[1]["confirmText"],"去下载");
    assert_eq!(items[1]["confirmUrl"],"https://wallpaper.xiangban.xyz/#desktop-downloads");
    assert!(items[1].get("cancelText").is_none());

    // The desktop list is unchanged: same notices as before, now naming its audience.
    let desktop=public_call(&app,"/api/v1/desktop/announcements").await;
    assert_eq!(desktop.body["audience"],"desktop");
    assert_eq!(desktop.body["items"].as_array().unwrap().iter().map(|n|n["id"].as_str().unwrap()).collect::<Vec<_>>(),["desktop-only","must"]);
    assert_eq!(public_call(&app,"/api/v1/desktop/announcements?audience=website").await.status,StatusCode::BAD_REQUEST);

    // The site-settings PATCH goes through the same normalisation and validation.
    let mut notices=config["announcements"].clone();
    notices[1]["confirmUrl"]=json!("javascript:alert(1)");
    let body=json!({"siteUrl":config["siteUrl"],"introduction":"x","announcements":notices});
    assert_eq!(call(&app,"PATCH","/desktop",Some(&cookie),Some(body)).await.status,StatusCode::BAD_REQUEST);
    config["announcements"][1]["confirmUrl"]=json!("http://example.com/plain");
    assert_eq!(call(&app,"PUT","/desktop",Some(&cookie),Some(config)).await.status,StatusCode::BAD_REQUEST);
    db.cleanup().await;
}

#[tokio::test]
async fn desktop_manifest_materialises_only_published_media_with_real_hash_and_size() {
    use sha2::{Digest,Sha256};
    let Some(db)=TestDb::connect().await else{return};
    let (app,state)=build_app(&db).await;
    let cookie=session_cookie(&sign_in(&app,"admin","123456").await);
    let mut config=call(&app,"GET","/desktop",Some(&cookie),None).await.body;
    config["siteUrl"]=json!("http://localhost:8080");
    call(&app,"PUT","/desktop",Some(&cookie),Some(config)).await;
    let marker=uuid::Uuid::new_v4().simple().to_string();
    tokio::fs::create_dir_all("uploads").await.unwrap();
    for (kind,extension) in [("image","png"),("video","mp4")] {
        let mut bytes=if kind=="video" {include_bytes!("fixtures/sea-breeze.mp4").to_vec()} else {format!("test-{kind}-{marker}").into_bytes()};
        if kind=="video" {bytes.extend(marker.as_bytes());}
        let name=format!("test-{marker}.{extension}");
        tokio::fs::write(format!("uploads/{name}"),&bytes).await.unwrap();
        let url=format!("/uploads/{name}");
        let created=call(&app,"POST","/wallpapers/custom",Some(&cookie),Some(json!({"title":"真实文件校验","media_type":kind,"preview_url":url,"regular_url":url,"video_url":url,"status":"pending"}))).await;
        assert_eq!(created.status,StatusCode::OK,"{}",created.body);
        if kind=="video" {assert!(created.body["item"]["video"]["preview_url"].as_str().unwrap().starts_with("/uploads/"));let cover=created.body["item"]["preview_url"].as_str().unwrap();let image=tokio::fs::read(cover.trim_start_matches('/')).await.unwrap();assert_eq!(&image[..2],&[0xff,0xd8]);}
        let id=created.body["item"]["id"].as_str().unwrap();
        let path=format!("/api/v1/desktop/wallpapers/{id}");
        assert_eq!(public_call(&app,&path).await.status,StatusCode::NOT_FOUND);
        state.db.update_status(id,"published").await.unwrap();
        let manifest=public_call(&app,&path).await;
        assert_eq!(manifest.status,StatusCode::OK,"{}",manifest.body);
        let item=&manifest.body["items"][0];
        assert_eq!(item["kind"],kind);assert!(item["id"].as_str().unwrap().len()<=64);
        assert_eq!(item["resource"]["sha256"],format!("{:x}",Sha256::digest(&bytes)));
        assert_eq!(item["resource"]["bytes"],bytes.len());
        let resource=item["resource"]["url"].as_str().unwrap().strip_prefix("http://localhost:8080/").unwrap();
        assert_eq!(tokio::fs::read(resource).await.unwrap(),bytes);
        assert_eq!(public_call(&app,&path).await.body,manifest.body,"second request uses immutable resource cache");
        assert!(manifest.body["items"][0].get("source").is_none(),"plain endpoint never offers a source link");
        let recorded=state.db.get_wallpaper(id).await.unwrap().unwrap().local_copy.expect("the copy is recorded").media.expect("media copy");
        assert_eq!((recorded.sha256.as_str(),recorded.bytes),(item["resource"]["sha256"].as_str().unwrap(),bytes.len() as u64));
        state.db.update_status(id,"offline").await.unwrap();
        assert_eq!(public_call(&app,&path).await.status,StatusCode::NOT_FOUND);
        tokio::fs::remove_file(resource).await.unwrap();tokio::fs::remove_file(format!("uploads/{name}")).await.unwrap();
        let mut covers=std::collections::HashSet::new();
        if let Some(value)=created.body["item"]["preview_url"].as_str(){if kind=="video"{covers.insert(value.trim_start_matches('/').to_string());}}
        if let Some(value)=item["cover"]["url"].as_str(){covers.insert(value.strip_prefix("http://localhost:8080/").unwrap().to_string());}
        for cover in covers {let _=tokio::fs::remove_file(cover).await;}
    }
    db.cleanup().await;
}

#[tokio::test]
async fn media_upload_accepts_a_video_larger_than_the_default_json_body_limit() {
    let Some(db)=TestDb::connect().await else{return};
    let (app,_)=build_app(&db).await;
    let cookie=session_cookie(&sign_in(&app,"admin","123456").await);
    let boundary=uuid::Uuid::new_v4().simple().to_string();
    let mut body=format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"test.mp4\"\r\nContent-Type: video/mp4\r\n\r\n").into_bytes();
    let size=3*1024*1024;body.extend(std::iter::repeat_n(0u8,size));body.extend(format!("\r\n--{boundary}--\r\n").as_bytes());
    let response=app.oneshot(Request::builder().method("POST").uri("/api/v1/admin/wallpapers/upload").header(header::HOST,"localhost:8081").header(header::COOKIE,cookie).header(header::CONTENT_TYPE,format!("multipart/form-data; boundary={boundary}")).body(Body::from(body)).unwrap()).await.unwrap();
    assert_eq!(response.status(),StatusCode::OK);
    let bytes=axum::body::to_bytes(response.into_body(),1024*1024).await.unwrap();let payload:Value=serde_json::from_slice(&bytes).unwrap();
    let path=payload["file"]["url"].as_str().unwrap().trim_start_matches('/');
    assert_eq!(tokio::fs::metadata(path).await.unwrap().len(),size as u64);tokio::fs::remove_file(path).await.unwrap();
    db.cleanup().await;
}

#[tokio::test]
async fn admin_routes_require_a_session_and_login_uses_the_default_account() {
    let Some(db) = TestDb::connect().await else { return };
    let (app, _state) = build_app(&db).await;

    for (method, path) in [("GET", "/providers"), ("GET", "/proxies"), ("GET", "/cache"), ("DELETE", "/cache"), ("GET", "/auth/me")] {
        let reply = call(&app, method, path, None, None).await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{method} {path} must need a session");
    }
    let forged = call(&app, "GET", "/providers", Some("admin_session=not-a-real-token"), None).await;
    assert_eq!(forged.status, StatusCode::UNAUTHORIZED);

    assert_eq!(sign_in(&app, "admin", "wrong").await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(sign_in(&app, "root", "123456").await.status, StatusCode::UNAUTHORIZED);

    let reply = sign_in(&app, "admin", "123456").await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(reply.body["username"], "admin");
    assert_eq!(reply.body["is_default_password"], true);

    let set_cookie = reply.headers.get(header::SET_COOKIE).unwrap().to_str().unwrap();
    assert!(set_cookie.contains("HttpOnly"), "{set_cookie}");
    assert!(set_cookie.contains("SameSite=Strict"), "{set_cookie}");
    assert!(set_cookie.contains("Path=/api/v1/admin"), "{set_cookie}");

    let cookie = session_cookie(&reply);
    assert_eq!(call(&app, "GET", "/auth/me", Some(&cookie), None).await.status, StatusCode::OK);

    let out = call(&app, "POST", "/auth/logout", Some(&cookie), None).await;
    assert_eq!(out.status, StatusCode::OK);
    assert_eq!(call(&app, "GET", "/auth/me", Some(&cookie), None).await.status, StatusCode::UNAUTHORIZED);
    db.cleanup().await;
}

#[tokio::test]
async fn changing_the_password_keeps_this_session_and_ends_the_others() {
    let Some(db) = TestDb::connect().await else { return };
    let (app, _state) = build_app(&db).await;

    let here = session_cookie(&sign_in(&app, "admin", "123456").await);
    let elsewhere = session_cookie(&sign_in(&app, "admin", "123456").await);

    let wrong_current = call(&app, "PUT", "/account", Some(&here), Some(json!({ "current_password": "nope", "new_password": "a-better-password" }))).await;
    assert_eq!(wrong_current.status, StatusCode::BAD_REQUEST);

    for weak in ["123456", "short"] {
        let reply = call(&app, "PUT", "/account", Some(&here), Some(json!({ "current_password": "123456", "new_password": weak }))).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{weak}");
    }
    let bad_name = call(&app, "PUT", "/account", Some(&here), Some(json!({ "current_password": "123456", "new_username": "x" }))).await;
    assert_eq!(bad_name.status, StatusCode::BAD_REQUEST);

    let changed = call(
        &app,
        "PUT",
        "/account",
        Some(&here),
        Some(json!({ "current_password": "123456", "new_username": "boss", "new_password": "a-better-password" })),
    )
    .await;
    assert_eq!(changed.status, StatusCode::OK, "{}", changed.body);
    assert_eq!(changed.body["username"], "boss");
    assert_eq!(changed.body["is_default_password"], false);

    assert_eq!(call(&app, "GET", "/auth/me", Some(&here), None).await.body["username"], "boss");
    assert_eq!(call(&app, "GET", "/auth/me", Some(&elsewhere), None).await.status, StatusCode::UNAUTHORIZED);

    assert_eq!(sign_in(&app, "admin", "123456").await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(sign_in(&app, "boss", "123456").await.status, StatusCode::UNAUTHORIZED);
    let again = sign_in(&app, "boss", "a-better-password").await;
    assert_eq!(again.status, StatusCode::OK);
    assert_eq!(again.body["is_default_password"], false);
    db.cleanup().await;
}

#[tokio::test]
async fn repeated_wrong_passwords_lock_the_login() {
    let Some(db) = TestDb::connect().await else { return };
    let (app, _state) = build_app(&db).await;

    for _ in 0..5 {
        assert_eq!(sign_in(&app, "admin", "guess").await.status, StatusCode::UNAUTHORIZED);
    }
    let locked = sign_in(&app, "admin", "123456").await;
    assert_eq!(locked.status, StatusCode::TOO_MANY_REQUESTS, "even the right password waits out the lock");
    db.cleanup().await;
}

#[tokio::test]
async fn requests_from_another_origin_are_refused() {
    let Some(db) = TestDb::connect().await else { return };
    let (app, _state) = build_app(&db).await;
    let cookie = session_cookie(&sign_in(&app, "admin", "123456").await);

    let cross_site = call_from(&app, "DELETE", "/cache", Some(&cookie), Some("https://evil.example"), None).await;
    assert_eq!(cross_site.status, StatusCode::FORBIDDEN);

    let same_site = call_from(&app, "DELETE", "/cache", Some(&cookie), Some("http://localhost:8081"), None).await;
    assert_eq!(same_site.status, StatusCode::OK);
    db.cleanup().await;
}

#[tokio::test]
async fn provider_keys_are_managed_and_never_returned_in_full() {
    let Some(db) = TestDb::connect().await else { return };
    let (app, state) = build_app(&db).await;
    let cookie = session_cookie(&sign_in(&app, "admin", "123456").await);
    let secret = "pexels-SECRET-0123456789";

    let listed = call(&app, "GET", "/providers", Some(&cookie), None).await;
    let ids: Vec<&str> = listed.body["providers"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!(ids, vec!["unsplash", "pixabay", "pexels", "okslop", "bing"]);

    let added = call(&app, "POST", "/providers/pexels/keys", Some(&cookie), Some(json!({ "label": "main", "key": secret }))).await;
    assert_eq!(added.status, StatusCode::OK, "{}", added.body);
    let second = call(&app, "POST", "/providers/pexels/keys", Some(&cookie), Some(json!({ "label": "spare", "key": "pexels-other-9876543210" }))).await;
    assert_eq!(second.status, StatusCode::OK);
    assert!(state.runtime.has_keys("pexels"), "a new key is live without a restart");

    let listed = call(&app, "GET", "/providers", Some(&cookie), None).await;
    let text = listed.body.to_string();
    assert!(!text.contains(secret), "the full key must never be returned: {text}");
    let pexels = listed.body["providers"][2]["keys"].as_array().unwrap();
    assert_eq!(pexels.len(), 2);
    assert_eq!(pexels[0]["preview"], "pexe…6789");

    // Bad input and unknown providers are rejected.
    for body in [json!({ "label": "x", "key": "short" }), json!({ "label": "  ", "key": secret }), json!({ "label": "x", "key": "has space in it 1234" })] {
        let reply = call(&app, "POST", "/providers/pexels/keys", Some(&cookie), Some(body)).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    }
    let unknown = call(&app, "POST", "/providers/nope/keys", Some(&cookie), Some(json!({ "label": "x", "key": secret }))).await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);

    // Disable one, rename the other, then remove both.
    let first_id = pexels[0]["id"].as_i64().unwrap();
    let second_id = pexels[1]["id"].as_i64().unwrap();
    let disable = call(&app, "PATCH", &format!("/providers/pexels/keys/{first_id}"), Some(&cookie), Some(json!({ "enabled": false }))).await;
    assert_eq!(disable.status, StatusCode::OK);
    let rename = call(&app, "PATCH", &format!("/providers/pexels/keys/{second_id}"), Some(&cookie), Some(json!({ "label": "backup" }))).await;
    assert_eq!(rename.status, StatusCode::OK);
    let listed = call(&app, "GET", "/providers", Some(&cookie), None).await;
    assert_eq!(listed.body["providers"][2]["keys"][0]["enabled"], false);
    assert_eq!(listed.body["providers"][2]["keys"][1]["label"], "backup");

    for id in [first_id, second_id] {
        let removed = call(&app, "DELETE", &format!("/providers/pexels/keys/{id}"), Some(&cookie), None).await;
        assert_eq!(removed.status, StatusCode::OK);
    }
    assert!(!state.runtime.has_keys("pexels"));
    let gone = call(&app, "DELETE", &format!("/providers/pexels/keys/{first_id}"), Some(&cookie), None).await;
    assert_eq!(gone.status, StatusCode::NOT_FOUND);

    let proxy_flag = call(&app, "PUT", "/providers/unsplash/settings", Some(&cookie), Some(json!({ "use_proxy": true }))).await;
    assert_eq!(proxy_flag.status, StatusCode::OK);
    assert!(state.runtime.uses_proxy("unsplash"));
    db.cleanup().await;
}

#[tokio::test]
async fn changing_keys_drops_cached_search_results() {
    let Some(db) = TestDb::connect().await else { return };
    let (app, state) = build_app(&db).await;
    let cookie = session_cookie(&sign_in(&app, "admin", "123456").await);

    state.cache.put("some-search", &entry("old")).await;
    assert_eq!(state.cache.stats().await.unwrap().entries, 1);

    let added = call(&app, "POST", "/providers/pexels/keys", Some(&cookie), Some(json!({ "label": "k", "key": "pexels-key-0123456789" }))).await;
    assert_eq!(added.status, StatusCode::OK);
    assert_eq!(state.cache.stats().await.unwrap().entries, 0, "results built without the new key are stale");
    db.cleanup().await;
}

#[tokio::test]
async fn proxy_pool_is_managed_and_credentials_stay_hidden() {
    let Some(db) = TestDb::connect().await else { return };
    let (app, _state) = build_app(&db).await;
    let cookie = session_cookie(&sign_in(&app, "admin", "123456").await);

    let added = call(&app, "POST", "/proxies", Some(&cookie), Some(json!({ "name": "hk-1", "url": "socks5://alice:hunter2@10.0.0.5:1080" }))).await;
    assert_eq!(added.status, StatusCode::OK, "{}", added.body);
    let id = added.body["id"].as_i64().unwrap();

    for url in ["ftp://host:21", "not a url", "10.0.0.5:1080"] {
        let reply = call(&app, "POST", "/proxies", Some(&cookie), Some(json!({ "name": "bad", "url": url }))).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{url}");
    }

    let listed = call(&app, "GET", "/proxies", Some(&cookie), None).await;
    assert!(!listed.body.to_string().contains("hunter2"), "proxy passwords must not be returned");
    assert_eq!(listed.body["proxies"][0]["url"], "socks5://10.0.0.5:1080");
    assert_eq!(listed.body["proxies"][0]["has_auth"], true);
    assert_eq!(listed.body["strategy"], "round_robin");

    let strategy = call(&app, "PUT", "/proxies/settings", Some(&cookie), Some(json!({ "strategy": "random" }))).await;
    assert_eq!(strategy.status, StatusCode::OK);
    let invalid = call(&app, "PUT", "/proxies/settings", Some(&cookie), Some(json!({ "strategy": "fastest" }))).await;
    assert!(invalid.status.is_client_error());
    assert_eq!(call(&app, "GET", "/proxies", Some(&cookie), None).await.body["strategy"], "random");

    let off = call(&app, "PATCH", &format!("/proxies/{id}"), Some(&cookie), Some(json!({ "enabled": false }))).await;
    assert_eq!(off.status, StatusCode::OK);
    assert_eq!(call(&app, "GET", "/proxies", Some(&cookie), None).await.body["proxies"][0]["enabled"], false);

    assert_eq!(call(&app, "DELETE", &format!("/proxies/{id}"), Some(&cookie), None).await.status, StatusCode::OK);
    assert_eq!(call(&app, "DELETE", &format!("/proxies/{id}"), Some(&cookie), None).await.status, StatusCode::NOT_FOUND);
    assert_eq!(call(&app, "POST", &format!("/proxies/{id}/test"), Some(&cookie), None).await.status, StatusCode::NOT_FOUND);
    db.cleanup().await;
}

#[tokio::test]
async fn cache_settings_are_validated_saved_and_applied() {
    let Some(db) = TestDb::connect().await else { return };
    let (app, state) = build_app(&db).await;
    let cookie = session_cookie(&sign_in(&app, "admin", "123456").await);

    let overview = call(&app, "GET", "/cache", Some(&cookie), None).await;
    assert_eq!(overview.body["settings"]["enabled"], true);
    assert_eq!(overview.body["settings"]["ttl_secs"], 3600);
    assert_eq!(overview.body["settings"]["max_entries"], 1000);
    assert_eq!(overview.body["stats"]["available"], true);

    for bad in [
        json!({ "enabled": true, "ttl_secs": 0, "max_entries": 10 }),
        json!({ "enabled": true, "ttl_secs": 999999999, "max_entries": 10 }),
        json!({ "enabled": true, "ttl_secs": 60, "max_entries": 0 }),
    ] {
        let reply = call(&app, "PUT", "/cache/settings", Some(&cookie), Some(bad.clone())).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{bad}");
    }

    let saved = call(&app, "PUT", "/cache/settings", Some(&cookie), Some(json!({ "enabled": true, "ttl_secs": 120, "max_entries": 2 }))).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    assert_eq!(saved.body["settings"]["ttl_secs"], 120);
    assert_eq!(state.runtime.cache_settings().max_entries, 2);

    // The new limit applies at once to what is already stored.
    for key in ["a", "b", "c"] {
        state.cache.put(key, &entry(key)).await;
    }
    assert_eq!(state.cache.stats().await.unwrap().entries, 2);

    let cleared = call(&app, "DELETE", "/cache", Some(&cookie), None).await;
    assert_eq!(cleared.body["cleared"], 2);
    db.cleanup().await;
}

/// A restart must find the same settings, because they live in the database rather than in memory.
#[tokio::test]
async fn settings_survive_a_restart() {
    let Some(db) = TestDb::connect().await else { return };
    let (app, _state) = build_app(&db).await;
    let cookie = session_cookie(&sign_in(&app, "admin", "123456").await);

    call(&app, "PUT", "/cache/settings", Some(&cookie), Some(json!({ "enabled": false, "ttl_secs": 777, "max_entries": 55 }))).await;
    call(&app, "PUT", "/providers/pixabay/settings", Some(&cookie), Some(json!({ "use_proxy": true }))).await;
    call(&app, "POST", "/providers/pixabay/keys", Some(&cookie), Some(json!({ "label": "kept", "key": "pixabay-key-0123456789" }))).await;
    call(&app, "PUT", "/account", Some(&cookie), Some(json!({ "current_password": "123456", "new_username": "owner", "new_password": "stays-after-restart" }))).await;

    // A second service instance over the same database, as after a restart.
    let (restarted, state) = build_app(&db).await;
    let settings = state.runtime.cache_settings();
    assert_eq!((settings.enabled, settings.ttl_secs, settings.max_entries), (false, 777, 55));
    assert!(state.runtime.uses_proxy("pixabay"));
    assert!(state.runtime.has_keys("pixabay"));

    assert_eq!(sign_in(&restarted, "admin", "123456").await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(sign_in(&restarted, "owner", "stays-after-restart").await.status, StatusCode::OK);
    db.cleanup().await;
}

#[tokio::test]
async fn concurrent_app_releases_and_site_settings_do_not_overwrite_each_other(){
    let Some(db)=TestDb::connect().await else{return};let (app,_)=build_app(&db).await;let cookie=session_cookie(&sign_in(&app,"admin","123456").await);
    let release=|version:&str|json!({"version":version,"notes":"","publishedAt":"2026-01-01T00:00:00Z","published":false,"platforms":{"windows-x86_64":{"url":"https://example.com/app.zip"}}});
    let (first,second,site)=tokio::join!(call(&app,"PUT","/desktop/releases/1.0.0",Some(&cookie),Some(release("1.0.0"))),call(&app,"PUT","/desktop/releases/2.0.0",Some(&cookie),Some(release("2.0.0"))),call(&app,"PATCH","/desktop",Some(&cookie),Some(json!({"siteUrl":"https://wallpaper.xiangban.xyz","introduction":"保留官网设置","announcements":[]}))));
    assert_eq!(first.status,StatusCode::OK);assert_eq!(second.status,StatusCode::OK);assert_eq!(site.status,StatusCode::OK);
    let config=call(&app,"GET","/desktop",Some(&cookie),None).await.body;assert_eq!(config["introduction"],"保留官网设置");assert_eq!(config["releases"].as_array().unwrap().len(),2);db.cleanup().await;
}

/* ---------------------------- hotlink policy and source-first delivery ---------------------------- */

fn media_item(provider: &str, id: &str, media_type: MediaType, original: &str, preview: &str) -> WallpaperItem {
    let video = media_type == MediaType::Video;
    WallpaperItem {
        id: id.into(),
        provider: provider.into(),
        source_id: id.into(),
        media_type,
        title: "Source link test".into(),
        description: None,
        tags: vec![],
        resolution: Resolution::new(1920, 1080),
        orientation: Orientation::Landscape,
        dominant_color: None,
        preview_url: preview.into(),
        regular_url: if video { preview.into() } else { original.into() },
        downloads: DownloadUrls {
            original: original.into(),
            large: Some(original.into()),
            medium: None,
            small: None,
            thumb: preview.into(),
        },
        video: video.then(|| VideoMeta {
            duration_secs: 5,
            preview_url: original.into(),
            qualities: vec![VideoQuality { quality: "1080p".into(), url: original.into(), width: 1920, height: 1080, size_bytes: None }],
        }),
        author: Author { name: "tester".into(), username: "tester".into(), avatar_url: None, profile_url: None },
        stats: Stats::default(),
        source_page_url: String::new(),
        license: "test".into(),
        status: "published".into(),
        source_type: "collected".into(),
        category: None,
        local_path: None,
        local_copy: None,
        collected_at: Some(chrono::Utc::now()),
    }
}

#[tokio::test]
async fn hotlink_policy_is_shown_and_changed_through_the_admin_api() {
    let Some(db) = TestDb::connect().await else { return };
    let (app, _) = build_app(&db).await;
    assert_eq!(call(&app, "PUT", "/providers/pixabay/settings", None, Some(json!({"hotlink": {"image": "source"}}))).await.status, StatusCode::UNAUTHORIZED);
    let cookie = session_cookie(&sign_in(&app, "admin", "123456").await);

    let listed = call(&app, "GET", "/providers", Some(&cookie), None).await.body;
    let provider = |body: &Value, id: &str| body["providers"].as_array().unwrap().iter().find(|p| p["id"] == id).unwrap().clone();
    assert_eq!(provider(&listed, "pixabay")["hotlink"]["image"], json!({"policy": "copy", "default": "copy", "custom": false}));
    assert_eq!(provider(&listed, "pixabay")["hotlink"]["video"]["policy"], "source");
    assert_eq!(provider(&listed, "pexels")["hotlink"]["image"]["policy"], "source");

    let set = |body: Value| call(&app, "PUT", "/providers/pixabay/settings", Some(&cookie), Some(body));
    assert_eq!(set(json!({"hotlink": {"image": "source"}})).await.status, StatusCode::OK);
    let after = provider(&call(&app, "GET", "/providers", Some(&cookie), None).await.body, "pixabay");
    assert_eq!(after["hotlink"]["image"], json!({"policy": "source", "default": "copy", "custom": true}));
    assert_eq!(after["hotlink"]["video"]["custom"], false);

    for bad in [json!({"hotlink": {"image": "hotlink"}}), json!({}), json!({"hotlink": {}})] {
        assert_eq!(set(bad).await.status, StatusCode::BAD_REQUEST);
    }
    assert_eq!(call(&app, "PUT", "/providers/nobody/settings", Some(&cookie), Some(json!({"hotlink": {"image": "copy"}}))).await.status, StatusCode::NOT_FOUND);
    let foreign = call_from(&app, "PUT", "/providers/pixabay/settings", Some(&cookie), Some("https://evil.example"), Some(json!({"hotlink": {"image": "copy"}}))).await;
    assert_eq!(foreign.status, StatusCode::FORBIDDEN);

    // `use_proxy` alone keeps working, and `default` removes the override.
    assert_eq!(set(json!({"use_proxy": true})).await.status, StatusCode::OK);
    assert_eq!(set(json!({"hotlink": {"image": "default"}})).await.status, StatusCode::OK);
    let reset = provider(&call(&app, "GET", "/providers", Some(&cookie), None).await.body, "pixabay");
    assert_eq!(reset["hotlink"]["image"], json!({"policy": "copy", "default": "copy", "custom": false}));
    assert_eq!(reset["use_proxy"], true);
    db.cleanup().await;
}
#[tokio::test]
async fn source_first_manifest_downloads_nothing_and_offers_our_copy_only_when_it_exists() {
    use sha2::{Digest, Sha256};
    let Some(db) = TestDb::connect().await else { return };
    let (app, state) = build_app(&db).await;
    let cookie = session_cookie(&sign_in(&app, "admin", "123456").await);
    // `.invalid` never resolves, so any attempt to download from this "provider" would fail loudly.
    let link = "https://media.invalid/photos/1/pexels-photo-1.jpeg?w=2000";
    let id = format!("pexels_{}", uuid::Uuid::new_v4().simple());
    state.db.upsert_wallpapers(&[media_item("pexels", &id, MediaType::Image, link, "https://media.invalid/photos/1/small.jpeg")]).await.unwrap();
    let path = format!("/api/v1/desktop/wallpapers/{id}");
    let store = state.admin.store().unwrap();

    // 1. prefer=source with no copy: the source link, no resource, nothing stored.
    let first = public_call(&app, &format!("{path}?prefer=source")).await;
    assert_eq!(first.status, StatusCode::OK, "{}", first.body);
    let entry = &first.body["items"][0];
    assert_eq!(first.body["schemaVersion"], 1);
    assert_eq!(entry["source"], json!({"url": link, "mime": "image/jpeg"}));
    assert!(entry.get("resource").is_none() && entry.get("cover").is_none());
    assert!(first.body["revision"].as_str().is_some());
    assert!(store.settings_matching("desktop.media.%").await.unwrap().is_empty(), "no copy was made");

    // 2. The plain endpoint and unknown `prefer` values are the blocking path and report the failure.
    for plain in [path.clone(), format!("{path}?prefer=copy"), format!("{path}?prefer=")] {
        let reply = public_call(&app, &plain).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{plain}");
        assert!(reply.body["error"].as_str().unwrap().contains("media.invalid"), "{}", reply.body);
    }

    // 3. Search shows the provider link and, without a copy, no fallback.
    let found = public_call(&app, "/api/v1/wallpapers/search?media_type=image").await;
    let listed = found.body["items"].as_array().unwrap().iter().find(|i| i["id"] == id.as_str()).unwrap().clone();
    assert_eq!(listed["downloads"]["original"], link);
    assert!(listed.get("fallback").is_none() && listed.get("local_copy").is_none());

    // 4. Once a copy exists it is offered as `resource` next to `source`, and as the search fallback.
    tokio::fs::create_dir_all("uploads").await.unwrap();
    let bytes = format!("pretend-jpeg-{id}").into_bytes();
    let sha = format!("{:x}", Sha256::digest(&bytes));
    let name = format!("desktop-{sha}.jpg");
    tokio::fs::write(format!("uploads/{name}"), &bytes).await.unwrap();
    let copy = LocalCopy {
        media: Some(CopyFile { path: format!("/uploads/{name}"), sha256: sha.clone(), bytes: bytes.len() as u64, mime: "image/jpeg".into() }),
        cover: None,
    };
    state.db.update_local_copy(&id, &copy).await.unwrap();
    let second = public_call(&app, &format!("{path}?prefer=source")).await;
    let entry = &second.body["items"][0];
    assert_eq!(entry["source"]["url"], link);
    assert_eq!(entry["resource"]["sha256"], sha.as_str());
    assert_eq!(entry["resource"]["bytes"], bytes.len());
    assert_eq!(entry["resource"]["mime"], "image/jpeg");
    assert!(entry["resource"]["url"].as_str().unwrap().ends_with(&format!("/uploads/{name}")));
    assert_eq!(second.body["revision"], first.body["revision"], "the revision names the source, not the copy");
    let found = public_call(&app, "/api/v1/wallpapers/search?media_type=image").await;
    let listed = found.body["items"].as_array().unwrap().iter().find(|i| i["id"] == id.as_str()).unwrap().clone();
    assert_eq!(listed["downloads"]["original"], link, "source policy keeps the provider link as primary");
    assert_eq!(listed["fallback"]["downloads"]["original"], format!("/uploads/{name}"));
    assert_eq!(listed["fallback"]["regular_url"], format!("/uploads/{name}"));

    // 5. Policy copy: the plain manifest (served from the recorded copy, no network), no `source`,
    //    and the catalogue switches its primary links to our copy.
    let set = call(&app, "PUT", "/providers/pexels/settings", Some(&cookie), Some(json!({"hotlink": {"image": "copy"}}))).await;
    assert_eq!(set.status, StatusCode::OK);
    let forced = public_call(&app, &format!("{path}?prefer=source")).await;
    assert_eq!(forced.status, StatusCode::OK, "{}", forced.body);
    let entry = &forced.body["items"][0];
    assert!(entry.get("source").is_none());
    assert_eq!(entry["resource"]["sha256"], sha.as_str());
    assert_eq!(forced.body["revision"], sha.as_str(), "plain revision is the copy's hash");
    assert_eq!(forced.body, public_call(&app, &path).await.body, "same as the plain endpoint");
    let found = public_call(&app, "/api/v1/wallpapers/search?media_type=image").await;
    let listed = found.body["items"].as_array().unwrap().iter().find(|i| i["id"] == id.as_str()).unwrap().clone();
    assert_eq!(listed["downloads"]["original"], format!("/uploads/{name}"));
    assert!(listed.get("fallback").is_none());

    tokio::fs::remove_file(format!("uploads/{name}")).await.unwrap();
    db.cleanup().await;
}

#[tokio::test]
async fn local_copy_column_round_trips_and_survives_a_recollection() {
    let Some(db) = TestDb::connect().await else { return };
    // A Database on the real wallpapers table (inside this test's schema), reopened to bypass its memory cache.
    let url = std::env::var("TEST_DATABASE_URL").unwrap();
    let url = format!("{url}{}options=-c%20search_path%3D{}", if url.contains('?') { "&" } else { "?" }, db.schema);
    let first = Database::init(Some(&url)).await;
    assert!(first.is_postgres_connected());
    assert!(Database::init(Some(&url)).await.is_postgres_connected(), "migrations are repeatable");

    let id = format!("pexels_{}", uuid::Uuid::new_v4().simple());
    let mut item = media_item("pexels", &id, MediaType::Image, "https://media.invalid/o.jpg", "https://media.invalid/t.jpg");
    first.upsert_wallpapers(&[item.clone()]).await.unwrap();
    let reopen = || async { Database::init(Some(&url)).await.get_wallpaper(&id).await.unwrap().unwrap() };
    assert!(reopen().await.local_copy.is_none());

    let copy = LocalCopy {
        media: Some(CopyFile { path: "/uploads/desktop-a.jpg".into(), sha256: "a".repeat(64), bytes: 10, mime: "image/jpeg".into() }),
        cover: Some(CopyFile { path: "/uploads/desktop-b.jpg".into(), sha256: "b".repeat(64), bytes: 5, mime: "image/jpeg".into() }),
    };
    first.update_local_copy(&id, &copy).await.unwrap();
    assert_eq!(reopen().await.local_copy, Some(copy.clone()));

    // Collecting the same item again (no copy info) rewrites the provider links but keeps the copy.
    item.title = "re-collected".into();
    item.downloads.original = "https://media.invalid/o2.jpg".into();
    Database::init(Some(&url)).await.upsert_wallpapers(&[item]).await.unwrap();
    let again = reopen().await;
    assert_eq!(again.title, "re-collected");
    assert_eq!(again.downloads.original, "https://media.invalid/o2.jpg");
    assert_eq!(again.local_copy, Some(copy.clone()));

    // Search and the raw JSONB shape.
    let found = Database::init(Some(&url)).await.search_published_wallpapers(&SearchQuery { media_type: Some(MediaType::Image), ..Default::default() }).await.unwrap();
    assert_eq!(found.items.iter().find(|i| i.id == id).unwrap().local_copy, Some(copy));
    let raw: Value = sqlx::query_scalar("SELECT local_copy FROM wallpapers WHERE id = $1").bind(&id).fetch_one(&db.pool).await.unwrap();
    assert_eq!(raw["media"]["path"], "/uploads/desktop-a.jpg");
    assert_eq!(raw["cover"]["bytes"], 5);
    db.cleanup().await;
}

#[tokio::test]
async fn pixabay_videos_default_to_source_and_collection_does_not_download_them() {
    let Some(db) = TestDb::connect().await else { return };
    let (app, state) = build_app(&db).await;
    let cookie = session_cookie(&sign_in(&app, "admin", "123456").await);
    let video = "https://media.invalid/video/2020/clip_large.mp4";
    let poster = "https://media.invalid/video/poster_640x360.jpg";
    let id = format!("pixabay_v_{}", uuid::Uuid::new_v4().simple());

    // Admin import of a source-policy video: fast, keeps every provider link, makes no copy.
    let item = media_item("pixabay", &id, MediaType::Video, video, poster);
    let imported = call(&app, "POST", "/collector/import", Some(&cookie), Some(json!({"item": item, "status": "published"}))).await;
    assert_eq!(imported.status, StatusCode::OK, "{}", imported.body);
    let saved = &imported.body["item"];
    assert_eq!(saved["preview_url"], poster);
    assert_eq!(saved["downloads"]["original"], video);
    assert_eq!(saved["video"]["qualities"][0]["url"], video);
    assert!(saved.get("local_path").is_none() && saved.get("local_copy").is_none());
    let stored = state.db.get_wallpaper(&id).await.unwrap().unwrap();
    assert!(stored.local_copy.is_none() && stored.local_path.is_none());

    // The client manifest: source only. No resource, no cover, nothing generated.
    let path = format!("/api/v1/desktop/wallpapers/{id}?prefer=source");
    let manifest = public_call(&app, &path).await;
    assert_eq!(manifest.status, StatusCode::OK, "{}", manifest.body);
    let entry = &manifest.body["items"][0];
    assert_eq!(entry["kind"], "video");
    assert_eq!(entry["source"], json!({"url": video, "mime": "video/mp4"}));
    assert!(entry.get("resource").is_none() && entry.get("cover").is_none());

    // Publish and meta-edit paths keep the links too.
    let edited = call(&app, "PUT", &format!("/wallpapers/{id}"), Some(&cookie), Some(json!({"title": "改名", "status": "published", "tags": []}))).await;
    assert_eq!(edited.status, StatusCode::OK, "{}", edited.body);
    let stored = state.db.get_wallpaper(&id).await.unwrap().unwrap();
    assert_eq!(stored.video.unwrap().qualities[0].url, video);
    assert_eq!(stored.title, "改名");

    // A client cannot plant a copy record through the import or the public favourites route.
    let mut forged = media_item("pexels", &format!("pexels_{}", uuid::Uuid::new_v4().simple()), MediaType::Image, "https://media.invalid/a.jpg", "https://media.invalid/b.jpg");
    forged.local_copy = Some(LocalCopy { media: Some(CopyFile { path: "//evil.example/x".into(), sha256: "0".repeat(64), bytes: 1, mime: "image/jpeg".into() }), cover: None });
    let forged_id = forged.id.clone();
    let favourite = Request::builder().method("POST").uri("/api/v1/favorites").header(header::CONTENT_TYPE, "application/json").body(Body::from(serde_json::to_string(&forged).unwrap())).unwrap();
    assert_eq!(app.clone().oneshot(favourite).await.unwrap().status(), StatusCode::OK);
    assert!(state.db.get_wallpaper(&forged_id).await.unwrap().unwrap().local_copy.is_none());
    db.cleanup().await;
}
