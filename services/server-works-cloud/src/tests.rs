use crate::{
    apk::{self, ApkBuildOptions},
    auth::JwksVerifier,
    config::Config,
    storage::{self, WorkFile},
    AppState,
};
use axum::{
    body::Body,
    http::{header, Request, StatusCode},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use jsonwebtoken::{encode, Algorithm, DecodingKey, EncodingKey, Header};
use ring::signature::{Ed25519KeyPair, KeyPair};
use serde::Serialize;
use serde_json::Value;
use std::{
    io::{Cursor, Write},
    path::PathBuf,
    sync::Arc,
};
use tower::ServiceExt;
use uuid::Uuid;
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

#[derive(Serialize)]
struct TestClaims {
    iss: String,
    aud: String,
    sub: String,
    exp: usize,
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("xb-works-cloud-{name}-{}", Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn make_test_app(
    data_dir: PathBuf,
    wildcard_domain: Option<String>,
    template_path: Option<PathBuf>,
) -> (axum::Router, String, Uuid) {
    let rng = ring::rand::SystemRandom::new();
    let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
    let pair = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
    let pub_b64 = URL_SAFE_NO_PAD.encode(pair.public_key().as_ref());

    let issuer = "https://account.test.local".to_string();
    let client_id = "xiaban-web".to_string();
    let uid = Uuid::new_v4();

    let token = encode(
        &Header::new(Algorithm::EdDSA),
        &TestClaims {
            iss: issuer.clone(),
            aud: client_id.clone(),
            sub: uid.to_string(),
            exp: (storage::now_secs() + 3600) as usize,
        },
        &EncodingKey::from_ed_der(pkcs8.as_ref()),
    )
    .unwrap();

    let cfg = Config {
        host: "127.0.0.1".into(),
        port: 0,
        data_dir,
        web_dir: PathBuf::from("/nonexistent-web-dist"),
        public_base_url: "https://app.xiangban.xyz".into(),
        wildcard_domain,
        portal_url: "https://xiaban.xyz".into(),
        account_issuer: issuer.clone(),
        account_jwks_url: String::new(),
        account_client_id: client_id.clone(),
        account_extra_clients: vec![],
        cookie_secret: Some("test-cookie-secret-32-bytes-minimum!".into()),
        apk_template_path: template_path,
        cors_origins: vec![],
    };

    let verifier = JwksVerifier::with_static_key(
        issuer,
        client_id,
        DecodingKey::from_ed_components(&pub_b64).unwrap(),
    );

    let state = Arc::new(AppState {
        config: cfg,
        verifier,
        cookie_secret: b"test-cookie-secret-32-bytes-minimum!".to_vec(),
    });
    (crate::build_router(state), token, uid)
}

fn build_multipart(parts: &[(&str, Option<&str>, &[u8])]) -> (String, Vec<u8>) {
    let boundary = "----XbWorksCloudTestBoundary";
    let mut body = Vec::new();
    for (name, filename, data) in parts {
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        if let Some(fname) = filename {
            body.extend_from_slice(
                format!(
                    "Content-Disposition: form-data; name=\"{name}\"; filename=\"{fname}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
                )
                .as_bytes(),
            );
        } else {
            body.extend_from_slice(
                format!("Content-Disposition: form-data; name=\"{name}\"\r\n\r\n").as_bytes(),
            );
        }
        body.extend_from_slice(data);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    (format!("multipart/form-data; boundary={boundary}"), body)
}

/// 构造一个符合 Android 二进制 AXML 结构的最小模板 AndroidManifest.xml（供单元测试验证补丁算法）。
fn make_minimal_axml() -> Vec<u8> {
    let strings = [
        "manifest",
        "activity",
        "versionCode",
        "screenOrientation",
        "xyz.xiangban.offline.template",
        "XB_EXPORT_VERSION",
        "XB_EXPORT_LABEL",
    ];
    let mut str_data = Vec::new();
    let mut offsets = Vec::new();
    for s in strings {
        offsets.push(str_data.len() as u32);
        str_data.push(s.len() as u8);
        str_data.push(s.as_bytes().len() as u8);
        str_data.extend_from_slice(s.as_bytes());
        str_data.push(0);
    }
    while str_data.len() % 4 != 0 {
        str_data.push(0);
    }
    let sp_header_size: u16 = 28;
    let strings_start: u32 = sp_header_size as u32 + (strings.len() as u32) * 4;
    let sp_size: u32 = strings_start + str_data.len() as u32;

    let mut sp = Vec::new();
    sp.extend_from_slice(&1u16.to_le_bytes()); // RES_STRING_POOL_TYPE
    sp.extend_from_slice(&sp_header_size.to_le_bytes());
    sp.extend_from_slice(&sp_size.to_le_bytes());
    sp.extend_from_slice(&(strings.len() as u32).to_le_bytes());
    sp.extend_from_slice(&0u32.to_le_bytes()); // styleCount
    sp.extend_from_slice(&256u32.to_le_bytes()); // UTF8_FLAG
    sp.extend_from_slice(&strings_start.to_le_bytes());
    sp.extend_from_slice(&0u32.to_le_bytes()); // stylesStart
    for off in offsets {
        sp.extend_from_slice(&off.to_le_bytes());
    }
    sp.extend_from_slice(&str_data);

    let make_start_elem = |elem_idx: u32, attr_idx: u32, init_val: i32| -> Vec<u8> {
        let mut chunk = Vec::new();
        let header_size: u16 = 16;
        let attr_start: u16 = 20;
        let attr_size: u16 = 20;
        let total_size: u32 = 16 + 20 + 20;
        chunk.extend_from_slice(&0x0102u16.to_le_bytes()); // RES_XML_START_ELEMENT_TYPE
        chunk.extend_from_slice(&header_size.to_le_bytes());
        chunk.extend_from_slice(&total_size.to_le_bytes());
        chunk.extend_from_slice(&1u32.to_le_bytes()); // lineNumber
        chunk.extend_from_slice(&0xFFFF_FFFFu32.to_le_bytes()); // comment
        // attrExt
        chunk.extend_from_slice(&0xFFFF_FFFFu32.to_le_bytes()); // ns
        chunk.extend_from_slice(&elem_idx.to_le_bytes()); // name
        chunk.extend_from_slice(&attr_start.to_le_bytes());
        chunk.extend_from_slice(&attr_size.to_le_bytes());
        chunk.extend_from_slice(&1u16.to_le_bytes()); // attrCount
        chunk.extend_from_slice(&0u16.to_le_bytes());
        chunk.extend_from_slice(&0u16.to_le_bytes());
        chunk.extend_from_slice(&0u16.to_le_bytes());
        // single attribute (20 bytes)
        chunk.extend_from_slice(&0xFFFF_FFFFu32.to_le_bytes()); // ns
        chunk.extend_from_slice(&attr_idx.to_le_bytes()); // name
        chunk.extend_from_slice(&0xFFFF_FFFFu32.to_le_bytes()); // rawValue
        chunk.extend_from_slice(&8u16.to_le_bytes()); // typedValue.size
        chunk.push(0); // res0
        chunk.push(16); // TYPE_INT_DEC = 16
        chunk.extend_from_slice(&init_val.to_le_bytes());
        chunk
    };

    let elem_manifest = make_start_elem(0, 2, 1);
    let elem_activity = make_start_elem(1, 3, 1);

    let total_file_size = (8 + sp.len() + elem_manifest.len() + elem_activity.len()) as u32;
    let mut xml = Vec::new();
    xml.extend_from_slice(&3u16.to_le_bytes()); // RES_XML_TYPE
    xml.extend_from_slice(&8u16.to_le_bytes()); // headerSize
    xml.extend_from_slice(&total_file_size.to_le_bytes());
    xml.extend_from_slice(&sp);
    xml.extend_from_slice(&elem_manifest);
    xml.extend_from_slice(&elem_activity);
    xml
}

fn make_minimal_template_apk() -> Vec<u8> {
    let mut cur = Cursor::new(Vec::new());
    {
        let mut z = ZipWriter::new(&mut cur);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        z.start_file("AndroidManifest.xml", opts).unwrap();
        z.write_all(&make_minimal_axml()).unwrap();
        z.start_file("classes.dex", opts).unwrap();
        z.write_all(b"dex\n035\0stub").unwrap();
        z.finish().unwrap();
    }
    cur.into_inner()
}

#[tokio::test]
async fn unauthenticated_upload_and_apk_export_are_rejected() {
    let dir = temp_dir("unauth");
    let (app, _token, _uid) = make_test_app(dir.clone(), None, None);

    let (ct, body) = build_multipart(&[("file", Some("demo.html"), b"<h1>hi</h1>")]);
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/works")
                .header(header::CONTENT_TYPE, ct)
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    let (ct2, body2) = build_multipart(&[("file", Some("demo.html"), b"<h1>hi</h1>")]);
    let resp2 = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/apk/export")
                .header(header::CONTENT_TYPE, ct2)
                .body(Body::from(body2))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp2.status(), StatusCode::UNAUTHORIZED);

    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn authenticated_upload_password_gate_and_subdomain_hosting() {
    let dir = temp_dir("flow");
    let (app, token, _uid) = make_test_app(dir.clone(), Some("app.xiangban.xyz".into()), None);

    let (ct, body) = build_multipart(&[
        ("file", Some("board.html"), b"<h1>Hello Works Cloud</h1>"),
        ("expire", None, b"7d"),
        ("password", None, b"2026"),
    ]);

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/works")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, ct)
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let json: Value = serde_json::from_slice(&bytes).unwrap();
    let slug = json["slug"].as_str().unwrap().to_string();
    assert_eq!(json["has_password"], Value::Bool(true));
    assert_eq!(
        json["url"].as_str().unwrap(),
        format!("https://{slug}.app.xiangban.xyz")
    );

    // 1. 通过子域未带密码访问，应返回 401 密码门禁页
    let host = format!("{slug}.app.xiangban.xyz");
    let gate = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/")
                .header(header::HOST, &host)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(gate.status(), StatusCode::UNAUTHORIZED);

    // 2. 提交正确密码换取通行 Cookie
    let unlock = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/_xb_unlock")
                .header(header::HOST, &host)
                .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
                .body(Body::from("password=2026"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unlock.status(), StatusCode::SEE_OTHER);
    let set_cookie = unlock
        .headers()
        .get(header::SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string();

    // 3. 带通行 Cookie 再次访问子域，应成功返回 HTML 且附带 CSP 沙箱头
    let ok = app
        .oneshot(
            Request::builder()
                .uri("/")
                .header(header::HOST, &host)
                .header(header::COOKIE, set_cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ok.status(), StatusCode::OK);
    assert!(ok.headers().contains_key(header::CONTENT_SECURITY_POLICY));
    let html_bytes = axum::body::to_bytes(ok.into_body(), 1024 * 1024)
        .await
        .unwrap();
    assert_eq!(html_bytes.as_ref(), b"<h1>Hello Works Cloud</h1>");

    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn zip_path_traversal_is_rejected() {
    let mut cur = Cursor::new(Vec::new());
    {
        let mut z = ZipWriter::new(&mut cur);
        let opts = SimpleFileOptions::default();
        z.start_file("../evil.html", opts).unwrap();
        z.write_all(b"evil").unwrap();
        z.finish().unwrap();
    }
    let err = storage::parse_upload("bad.zip", &cur.into_inner())
        .err()
        .expect("should reject traversal");
    assert!(err.contains("不安全路径"));
}

#[tokio::test]
async fn apk_export_patches_axml_and_writes_v2_signing_block() {
    let dir = temp_dir("apk");
    let tpl_path = dir.join("template.apk");
    std::fs::write(&tpl_path, make_minimal_template_apk()).unwrap();

    // 直接测试打包函数与 APK Signing Block 魔数
    let signed = apk::build_signed_apk(
        &std::fs::read(&tpl_path).unwrap(),
        &[WorkFile {
            path: "index.html".into(),
            bytes: b"<h1>Offline App</h1>".to_vec(),
        }],
        &ApkBuildOptions {
            app_name: "测试看板".into(),
            package_name: "xyz.xiangban.offline.wtest1234".into(),
            version_code: 2,
            orientation: "landscape".into(),
        },
    )
    .expect("build_signed_apk should succeed");

    // 校验 APK Sig Block 42 魔数紧邻 Central Directory 前
    let (cd_offset, _eocd) = apk::find_zip_sections(&signed).unwrap();
    assert_eq!(&signed[cd_offset - 16..cd_offset], b"APK Sig Block 42");

    // 校验打包后仍是合法 ZIP 且包含 assets/work/index.html 与修补后的 Manifest
    let mut archive = zip::ZipArchive::new(Cursor::new(&signed)).unwrap();
    assert!(archive.by_name("assets/work/index.html").is_ok());
    let mut manifest = Vec::new();
    std::io::Read::read_to_end(&mut archive.by_name("AndroidManifest.xml").unwrap(), &mut manifest)
        .unwrap();
    assert!(
        manifest
            .windows(b"xyz.xiangban.offline.wtest1234".len())
            .any(|w| w == b"xyz.xiangban.offline.wtest1234")
    );
    assert!(
        manifest
            .windows("测试看板".as_bytes().len())
            .any(|w| w == "测试看板".as_bytes())
    );

    // 通过 HTTP 接口验证导出（带登录态）
    let (app, token, _uid) = make_test_app(dir.clone(), None, Some(tpl_path));
    let (ct, body) = build_multipart(&[
        ("file", Some("demo.html"), b"<h1>Offline</h1>"),
        ("app_name", None, "演示应用".as_bytes()),
        ("orientation", None, b"portrait"),
    ]);
    let resp = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/apk/export")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, ct)
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(
        resp.headers().get(header::CONTENT_TYPE).unwrap(),
        "application/vnd.android.package-archive"
    );

    let _ = std::fs::remove_dir_all(dir);
}
