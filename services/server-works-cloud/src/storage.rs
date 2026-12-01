//! 作品包安全校验（单文件 HTML 与协议 2 ZIP）、本地持久化存储与元数据管理。

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::{
    hmac,
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    io::{Cursor, Read},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::fs;
use uuid::Uuid;

pub const MAX_UPLOAD_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_ZIP_ENTRIES: usize = 2000;
pub const MAX_UNCOMPRESSED_BYTES: u64 = 128 * 1024 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WorkMeta {
    pub slug: String,
    pub owner_uid: Uuid,
    pub name: String,
    pub entry: String,
    pub file_count: usize,
    pub total_bytes: u64,
    pub created_at: i64,
    pub expires_at: Option<i64>,
    pub password_salt: Option<String>,
    pub password_hash: Option<String>,
}

impl WorkMeta {
    pub fn is_expired(&self, now_secs: i64) -> bool {
        self.expires_at.is_some_and(|exp| now_secs >= exp)
    }

    pub fn has_password(&self) -> bool {
        self.password_hash.is_some()
    }
}

#[derive(Clone, Debug)]
pub struct WorkFile {
    pub path: String,
    pub bytes: Vec<u8>,
}

pub struct ParsedUpload {
    pub name: String,
    pub entry: String,
    pub files: Vec<WorkFile>,
    pub total_bytes: u64,
}

pub fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn valid_slug(slug: &str) -> bool {
    slug.len() >= 4
        && slug.len() <= 32
        && slug
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub fn generate_slug() -> String {
    const ALPHABET: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
    let rng = SystemRandom::new();
    let mut raw = [0u8; 8];
    let _ = rng.fill(&mut raw);
    raw.iter()
        .map(|b| ALPHABET[(*b as usize) % ALPHABET.len()] as char)
        .collect()
}

pub fn parse_expire_option(expire: &str, now: i64) -> Result<Option<i64>, String> {
    match expire.trim() {
        "" | "7d" => Ok(Some(now + 7 * 86400)),
        "30d" => Ok(Some(now + 30 * 86400)),
        "forever" => Ok(None),
        other => Err(format!("不支持的有效期选项：{other}")),
    }
}

/// 校验并解包上传文件：支持单个 `.html`/`.htm` 或 `.zip` 作品包。
pub fn parse_upload(filename: &str, raw_bytes: &[u8]) -> Result<ParsedUpload, String> {
    if raw_bytes.is_empty() {
        return Err("上传文件为空".into());
    }
    if raw_bytes.len() > MAX_UPLOAD_BYTES {
        return Err("文件超过 50 MB 上限".into());
    }
    let clean_name = filename
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("work")
        .trim();
    let lower = clean_name.to_ascii_lowercase();
    let display_name = clean_name
        .strip_suffix(".html")
        .or_else(|| clean_name.strip_suffix(".htm"))
        .or_else(|| clean_name.strip_suffix(".zip"))
        .or_else(|| clean_name.strip_suffix(".HTML"))
        .or_else(|| clean_name.strip_suffix(".ZIP"))
        .unwrap_or(clean_name)
        .trim();
    let display_name = if display_name.is_empty() {
        "未命名作品".to_string()
    } else {
        display_name.chars().take(40).collect()
    };

    if lower.ends_with(".html") || lower.ends_with(".htm") {
        let html_text = std::str::from_utf8(raw_bytes)
            .map_err(|_| "HTML 文件必须是 UTF-8 编码")?;
        if html_text.trim().is_empty() {
            return Err("HTML 内容不能为空".into());
        }
        return Ok(ParsedUpload {
            name: display_name,
            entry: "index.html".into(),
            files: vec![WorkFile {
                path: "index.html".into(),
                bytes: raw_bytes.to_vec(),
            }],
            total_bytes: raw_bytes.len() as u64,
        });
    }

    if lower.ends_with(".zip") || raw_bytes.starts_with(b"PK\x03\x04") {
        return parse_zip_upload(display_name, raw_bytes);
    }

    Err("仅支持上传 .html / .htm 或 .zip 文件".into())
}

fn parse_zip_upload(display_name: String, raw_bytes: &[u8]) -> Result<ParsedUpload, String> {
    let cursor = Cursor::new(raw_bytes);
    let mut archive = zip::ZipArchive::new(cursor).map_err(|_| "ZIP 压缩包损坏或格式无效")?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(format!("ZIP 条目数超过 {MAX_ZIP_ENTRIES} 上限"));
    }

    let mut files = Vec::new();
    let mut seen = HashSet::new();
    let mut total_uncompressed: u64 = 0;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|_| "无法读取 ZIP 条目")?;
        if entry.is_dir() {
            continue;
        }
        if entry.is_symlink() {
            return Err("安全限制：ZIP 不允许包含符号链接".into());
        }
        let raw_path = entry.name().replace('\\', "/");
        let path = raw_path.trim_start_matches("./").to_string();
        if path.starts_with("__MACOSX/")
            || path.ends_with("/.DS_Store")
            || path == ".DS_Store"
            || path.rsplit('/').next().is_some_and(|b| b.starts_with("._"))
        {
            continue;
        }
        if !safe_rel_path(&path) {
            return Err(format!("ZIP 包含不安全路径：{path}"));
        }
        let lower_path = path.to_ascii_lowercase();
        if !seen.insert(lower_path) {
            return Err(format!("ZIP 包含重复文件路径：{path}"));
        }

        let declared_size = entry.size();
        total_uncompressed = total_uncompressed.saturating_add(declared_size);
        if total_uncompressed > MAX_UNCOMPRESSED_BYTES {
            return Err("ZIP 解压后总大小超过 128 MB 上限".into());
        }

        let mut buf = Vec::with_capacity(declared_size.min(4 * 1024 * 1024) as usize);
        let limit = (MAX_UNCOMPRESSED_BYTES - total_uncompressed + declared_size) + 1;
        entry
            .by_ref()
            .take(limit)
            .read_to_end(&mut buf)
            .map_err(|_| format!("读取 ZIP 文件失败：{path}"))?;
        if buf.len() as u64 > MAX_UNCOMPRESSED_BYTES {
            return Err("ZIP 疑似压缩炸弹，已拒绝".into());
        }

        files.push(WorkFile { path, bytes: buf });
    }

    if files.is_empty() {
        return Err("ZIP 中没有可用文件".into());
    }

    // 剥离单层公共顶层文件夹（例如 macOS 压缩目录常见的 `my-app/index.html`）
    strip_single_root_dir(&mut files);

    // 决定入口 HTML：优先 manifest.json 的 entry，其次根目录 index.html / index.htm / 首个 .html
    let entry_path = detect_entry_html(&files)
        .ok_or_else(|| "ZIP 中未找到入口 HTML（请包含 index.html 或在 manifest.json 指定 entry）")?;

    let total_bytes = files.iter().map(|f| f.bytes.len() as u64).sum();
    Ok(ParsedUpload {
        name: display_name,
        entry: entry_path,
        files,
        total_bytes,
    })
}

fn strip_single_root_dir(files: &mut [WorkFile]) {
    let mut root_prefix: Option<&str> = None;
    for f in files.iter() {
        let Some((first, _)) = f.path.split_once('/') else {
            return;
        };
        match root_prefix {
            None => root_prefix = Some(first),
            Some(existing) if existing == first => {}
            Some(_) => return,
        }
    }
    if let Some(prefix) = root_prefix {
        let cut = prefix.len() + 1;
        for f in files.iter_mut() {
            f.path = f.path[cut..].to_string();
        }
    }
}

fn detect_entry_html(files: &[WorkFile]) -> Option<String> {
    if let Some(m) = files.iter().find(|f| f.path.eq_ignore_ascii_case("manifest.json")) {
        if let Ok(val) = serde_json::from_slice::<serde_json::Value>(&m.bytes) {
            if let Some(entry) = val.get("entry").and_then(|v| v.as_str()) {
                let normalized = entry.trim_start_matches("./");
                if files.iter().any(|f| f.path == normalized) {
                    return Some(normalized.to_string());
                }
            }
        }
    }
    if let Some(f) = files.iter().find(|f| f.path.eq_ignore_ascii_case("index.html")) {
        return Some(f.path.clone());
    }
    if let Some(f) = files.iter().find(|f| f.path.eq_ignore_ascii_case("index.htm")) {
        return Some(f.path.clone());
    }
    files
        .iter()
        .find(|f| {
            let l = f.path.to_ascii_lowercase();
            !l.contains('/') && (l.ends_with(".html") || l.ends_with(".htm"))
        })
        .map(|f| f.path.clone())
}

pub fn safe_rel_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 240
        && !path.starts_with('/')
        && !path.contains('\\')
        && !path.contains('\0')
        && path.split('/').all(|seg| !seg.is_empty() && seg != "." && seg != "..")
}

/// 密码加盐 HMAC-SHA256 哈希。
pub fn hash_password(password: &str, secret: &[u8]) -> (String, String) {
    let rng = SystemRandom::new();
    let mut salt = [0u8; 16];
    let _ = rng.fill(&mut salt);
    let salt_b64 = URL_SAFE_NO_PAD.encode(salt);
    let digest = compute_password_mac(password, &salt_b64, secret);
    (salt_b64, digest)
}

pub fn verify_password(password: &str, salt: &str, expected_hash: &str, secret: &[u8]) -> bool {
    let actual = compute_password_mac(password, salt, secret);
    actual.len() == expected_hash.len()
        && actual
            .bytes()
            .zip(expected_hash.bytes())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            == 0
}

fn compute_password_mac(password: &str, salt: &str, secret: &[u8]) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret);
    let msg = format!("{salt}\n{password}");
    let tag = hmac::sign(&key, msg.as_bytes());
    URL_SAFE_NO_PAD.encode(tag.as_ref())
}

/// 持久化保存已校验的作品文件与元数据。
pub async fn save_work(
    data_dir: &Path,
    meta: &WorkMeta,
    files: &[WorkFile],
) -> Result<(), String> {
    let work_dir = work_root(data_dir, &meta.slug);
    let files_dir = work_dir.join("files");
    fs::create_dir_all(&files_dir)
        .await
        .map_err(|e| format!("创建作品目录失败：{e}"))?;

    for f in files {
        let dest = files_dir.join(&f.path);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)
                .await
                .map_err(|e| format!("创建子目录失败：{e}"))?;
        }
        fs::write(&dest, &f.bytes)
            .await
            .map_err(|e| format!("写入作品文件失败：{e}"))?;
    }

    let meta_bytes =
        serde_json::to_vec_pretty(meta).map_err(|e| format!("序列化元数据失败：{e}"))?;
    let tmp_meta = work_dir.join("meta.json.tmp");
    let final_meta = work_dir.join("meta.json");
    fs::write(&tmp_meta, &meta_bytes)
        .await
        .map_err(|e| format!("写入元数据失败：{e}"))?;
    fs::rename(&tmp_meta, &final_meta)
        .await
        .map_err(|e| format!("提交元数据失败：{e}"))?;
    Ok(())
}

pub async fn load_work_meta(data_dir: &Path, slug: &str) -> Option<WorkMeta> {
    if !valid_slug(slug) {
        return None;
    }
    let path = work_root(data_dir, slug).join("meta.json");
    let bytes = fs::read(path).await.ok()?;
    serde_json::from_slice(&bytes).ok()
}

pub fn work_root(data_dir: &Path, slug: &str) -> PathBuf {
    data_dir.join("works").join(slug)
}

pub fn work_files_dir(data_dir: &Path, slug: &str) -> PathBuf {
    work_root(data_dir, slug).join("files")
}

/// 加载已保存作品的全部文件（供登录后二次导出 APK 使用）。
pub async fn load_work_files(data_dir: &Path, slug: &str) -> Result<Vec<WorkFile>, String> {
    let root = work_files_dir(data_dir, slug);
    let mut out = Vec::new();
    collect_files_recursive(&root, &root, &mut out).await?;
    Ok(out)
}

fn collect_files_recursive<'a>(
    base: &'a Path,
    dir: &'a Path,
    out: &'a mut Vec<WorkFile>,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send + 'a>> {
    Box::pin(async move {
        let mut rd = fs::read_dir(dir)
            .await
            .map_err(|e| format!("读取作品文件失败：{e}"))?;
        while let Some(entry) = rd
            .next_entry()
            .await
            .map_err(|e| format!("遍历作品文件失败：{e}"))?
        {
            let path = entry.path();
            let ft = entry
                .file_type()
                .await
                .map_err(|e| format!("读取文件类型失败：{e}"))?;
            if ft.is_dir() {
                collect_files_recursive(base, &path, out).await?;
            } else if ft.is_file() {
                let rel = path
                    .strip_prefix(base)
                    .map_err(|_| "路径计算失败")?
                    .to_string_lossy()
                    .replace('\\', "/");
                let bytes = fs::read(&path)
                    .await
                    .map_err(|e| format!("读取作品文件失败：{e}"))?;
                out.push(WorkFile { path: rel, bytes });
            }
        }
        Ok(())
    })
}
