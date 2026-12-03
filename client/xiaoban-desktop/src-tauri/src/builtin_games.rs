//! Verified, content-addressed official game and app packages.
use crate::{app_runtime::pack, library::{self, Resource}};
use serde::{Deserialize, Serialize};
use serde_json::Value;
#[cfg(test)]
use sha2::{Digest, Sha256};
use std::{collections::HashMap, fs, io::{Read, Write}, path::{Path, PathBuf}, sync::atomic::{AtomicU64, Ordering}, time::Duration};

use crate::games::FEATURED_WHALE_GIRL;

const DISTRIBUTION_URL: &str = "https://res.xiangban.xyz/builtin-games/distribution.json";
const BUNDLED: &str = include_str!("../../../../assets/game-packs/distribution.json");
const MAX_DISTRIBUTION: usize = 64 * 1024;
const WHALE_GIRL_DESCRIPTOR: &str = "https://res.xiangban.xyz/idea-players/v1/packages/whale-girl.json";

#[derive(Clone, Deserialize, PartialEq, Serialize)]
struct Game {
    id: String,
    #[serde(rename = "packId")]
    pack_id: Option<String>,
    kind: String,
    url: String,
    sha256: String,
    bytes: u64,
    #[serde(rename = "sourceSha256")]
    source_sha256: Option<String>,
    version: Option<String>,
}
impl Game {
    fn pack_id(&self) -> &str { self.pack_id.as_deref().unwrap_or(&self.id) }

    fn matches_manifest(&self, manifest: &Value) -> bool {
        manifest["id"] == self.pack_id() && manifest["kind"] == self.kind
            && self.version.as_deref().is_none_or(|version| manifest["version"] == version)
    }

    fn valid_resource(&self) -> bool {
        let md5 = self.url.strip_prefix("https://res.xiangban.xyz/files/")
            .and_then(|url| url.strip_suffix(".zip"));
        md5.is_some_and(|hash| hash.len() == 32 && hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
            && library::hash_name(&self.sha256) && (1..=pack::MAX_PACK_BYTES).contains(&self.bytes)
    }

    fn valid_official(&self) -> bool {
        self.pack_id.is_none() && self.version.is_none() && self.valid_resource()
            && self.source_sha256.as_deref().is_some_and(library::hash_name)
            && matches!(self.kind.as_str(), "game" | "app")
    }
}

#[derive(Deserialize)]
struct Distribution { version: u32, games: Vec<Value> }

fn parse_distribution(bytes: &[u8]) -> Result<HashMap<String, Game>, String> {
    if bytes.len() > MAX_DISTRIBUTION { return Err("内置游戏清单过大".into()); }
    let data: Distribution = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    let mut games = HashMap::new();
    for mut item in data.games {
        let fields = item.as_object_mut().ok_or("内置游戏条目无效")?;
        let id = fields.get("id").and_then(Value::as_str).ok_or("缺少游戏编号")?;
        if !crate::games::IDS.contains(&id) { continue; }
        // V1 binds the manifest to the official ID. Only featured descriptors use these fields.
        fields.remove("packId");
        fields.remove("version");
        let game: Game = serde_json::from_value(item).map_err(|e| e.to_string())?;
        if !game.valid_official() || games.insert(game.id.clone(), game).is_some() {
            return Err("内置游戏资源信息无效".into());
        }
    }
    if data.version != 1 || games.len() != crate::games::IDS.len() {
        return Err("内置游戏目录不一致".into());
    }
    Ok(games)
}

fn distribution_path(root: &Path) -> PathBuf { root.join("games/builtin/distribution.json") }

fn distribution(root: &Path) -> Result<HashMap<String, Game>, String> {
    fs::File::open(distribution_path(root)).map_err(|e| e.to_string())
        .and_then(|file| read_descriptor(file, MAX_DISTRIBUTION))
        .and_then(|data| parse_distribution(data.as_bytes()))
        .or_else(|_| parse_distribution(BUNDLED.as_bytes()))
}

fn refresh_distribution(root: &Path, fetch: impl FnOnce() -> Result<String, String>) -> Result<(), String> {
    let data = fetch()?;
    parse_distribution(data.as_bytes())?;
    let path = distribution_path(root);
    let parent = path.parent().unwrap();
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let temp = parent.join(format!(".distribution-{}-{}.tmp", std::process::id(), STAGING.fetch_add(1, Ordering::Relaxed)));
    let result = fs::write(&temp, data).and_then(|()| fs::rename(&temp, path));
    if result.is_err() { let _ = fs::remove_file(temp); }
    result.map_err(|e| e.to_string())
}

fn bundled_game(id: &str) -> Result<Game, String> {
    let (source, kind) = match id {
        crate::games::FEATURED_AQUARIUM => (include_str!("featured-aquarium.json"), "app"),
        FEATURED_WHALE_GIRL => (include_str!("featured-whale-girl.json"), "game"),
        _ => return parse_distribution(BUNDLED.as_bytes())?.remove(id).ok_or_else(|| "没有找到内置游戏".into()),
    };
    let game: Game = serde_json::from_str(source).map_err(|e| e.to_string())?;
    if game.id != id || game.kind != kind || !game.valid_resource() || !pack::valid_id(game.pack_id())
        || !game.source_sha256.as_deref().is_some_and(library::hash_name) {
        return Err(format!("精选作品 {id} 的分发清单无效"));
    }
    Ok(game)
}

#[derive(Deserialize)]
struct IdeaRelease {
    kind: String,
    version: String,
    url: String,
    sha256: String,
    size: u64,
}

fn whale_girl_release(json: &str) -> Result<Game, String> {
    let release: IdeaRelease = serde_json::from_str(json).map_err(|_| "作品下载清单无效")?;
    let game = Game {
        id: FEATURED_WHALE_GIRL.into(),
        pack_id: Some("whale-girl".into()),
        kind: release.kind,
        version: Some(release.version),
        url: release.url,
        sha256: release.sha256,
        bytes: release.size,
        source_sha256: None,
    };
    if !valid_whale_girl(&game) { return Err("作品下载清单无效".into()); }
    Ok(game)
}

fn valid_whale_girl(game: &Game) -> bool {
    game.id == FEATURED_WHALE_GIRL && game.pack_id() == "whale-girl" && game.kind == "game"
        && game.version.as_deref().is_some_and(|version| (1..=32).contains(&version.len())
            && version.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-')))
        && game.valid_resource()
}

fn installed_whale_girl_path(root: &Path) -> PathBuf {
    root.join("games/builtin/featured-whale-girl.json")
}

fn installed_whale_girl(root: &Path) -> Option<Game> {
    let game: Game = serde_json::from_slice(&fs::read(installed_whale_girl_path(root)).ok()?).ok()?;
    (valid_whale_girl(&game) && game.source_sha256.as_deref().is_some_and(library::hash_name)).then_some(game)
}

fn fetch_descriptor(url: &str, limit: usize) -> Result<String, String> {
    let builder = crate::network::blocking_builder(reqwest::blocking::Client::builder())?;
    request_descriptor(builder, url, limit)
}

fn request_descriptor(builder: reqwest::blocking::ClientBuilder, url: &str, limit: usize) -> Result<String, String> {
    let client = builder.timeout(Duration::from_secs(5)).redirect(reqwest::redirect::Policy::none())
        .build().map_err(|e| e.to_string())?;
    let response = client.get(url).header("Cache-Control", "no-cache")
        .send().map_err(|e| e.to_string())?;
    if response.status() != reqwest::StatusCode::OK { return Err("作品下载清单暂时无法读取".into()); }
    read_descriptor(response, limit)
}

fn read_descriptor(reader: impl Read, limit: usize) -> Result<String, String> {
    let mut data = String::new();
    reader.take(limit as u64 + 1).read_to_string(&mut data).map_err(|e| e.to_string())?;
    if data.len() > limit { return Err("作品下载清单过大".into()); }
    Ok(data)
}

fn target(root: &Path, game: &Game) -> PathBuf { root.join("games/builtin").join(format!("{}-{}", game.id, game.sha256)) }

// Before remote distributions existed, installations had only the bundled descriptor.
fn installed_game(root: &Path, id: &str) -> Option<Game> {
    if id == FEATURED_WHALE_GIRL { return installed_whale_girl(root); }
    if !crate::games::IDS.contains(&id) { return None; }
    let bytes = fs::read(root.join("games/builtin").join(format!("{id}.json"))).ok()?;
    let game: Game = serde_json::from_slice(&bytes).ok()?;
    (game.id == id && game.valid_official()).then_some(game)
}

pub fn cached_dir(root: &Path, id: &str) -> Option<PathBuf> {
    if !crate::game_packs::is_builtin(id) { return None; }
    let active = installed_game(root, id).or_else(|| bundled_game(id).ok())?;
    cached_dir_for(root, &active)
}

fn cached_dir_for(root: &Path, game: &Game) -> Option<PathBuf> {
    let path = target(root, game);
    if !fs::symlink_metadata(&path).ok()?.is_dir() { return None; }
    if fs::read_to_string(path.join(".complete")).ok()?.trim() != game.sha256 { return None; }
    let manifest: Value = serde_json::from_slice(&fs::read(path.join("manifest.json")).ok()?).ok()?;
    if !game.matches_manifest(&manifest) { return None; }
    let paths = pack::check_manifest(&manifest).ok()?;
    if paths.iter().any(|item| !path.join(item).is_file()) { return None; }
    Some(path)
}

static STAGING: AtomicU64 = AtomicU64::new(0);

fn verify_cached(dir: &Path, game: &Game) -> Result<bool, String> {
    let Some(expected) = game.source_sha256.as_deref() else { return Ok(false); };
    Ok(pack::tree_sha256(dir, Some(".complete"))? == expected)
}

pub fn ensure(root: &Path, id: &str) -> Result<PathBuf, String> {
    ensure_game(root, id, true)
}

fn ensure_game(root: &Path, id: &str, allow_fallback: bool) -> Result<PathBuf, String> {
    let bundled = bundled_game(id)?;
    let parent = root.join("games/builtin");
    fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    let lock = fs::File::options().read(true).write(true).create(true).truncate(false)
        .open(parent.join(format!("{id}.lock"))).map_err(|e| e.to_string())?;
    lock.lock().map_err(|e| e.to_string())?;
    let active = installed_game(root, id).unwrap_or_else(|| bundled.clone());
    let mut game = active.clone();
    if crate::games::IDS.contains(&id) {
        game = distribution(root)?.remove(id).ok_or("缺少内置游戏")?;
    } else if id == FEATURED_WHALE_GIRL {
        if let Ok(mut latest) = fetch_descriptor(WHALE_GIRL_DESCRIPTOR, 8192).and_then(|s| whale_girl_release(&s)) {
            // A known ZIP digest also identifies the previously verified file tree.
            if let Some(known) = [&active, &bundled].into_iter()
                .find(|known| known.sha256 == latest.sha256 && known.bytes == latest.bytes) {
                latest.source_sha256.clone_from(&known.source_sha256);
            }
            game = latest;
        }
    }
    let result = install_package(root, game);
    if result.is_err() && allow_fallback {
        if let Some(dir) = cached_dir_for(root, &active) {
            if verify_cached(&dir, &active).unwrap_or(false) { return Ok(dir); }
        }
    }
    result
}

fn install_package(root: &Path, mut game: Game) -> Result<PathBuf, String> {
    let dest = ensure_package(root, &mut game)?;
    let track_install = crate::games::IDS.contains(&game.id.as_str())
        || (game.id == FEATURED_WHALE_GIRL && game.version.is_some());
    if track_install && installed_game(root, &game.id).as_ref() != Some(&game) {
        library::save_json(&root.join("games/builtin").join(format!("{}.json", game.id)), &game)?;
    }
    if let Ok(entries) = fs::read_dir(root.join("games/builtin")) {
        let prefix = format!("{}-", game.id);
        for entry in entries.flatten() {
            let name = entry.file_name();
            let same_game = name.to_str().and_then(|name| name.strip_prefix(&prefix)).is_some_and(library::hash_name);
            if same_game && entry.path() != dest && entry.path().is_dir() {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
    Ok(dest)
}

fn ensure_package(root: &Path, game: &mut Game) -> Result<PathBuf, String> {
    if let Some(cached) = cached_dir_for(root, game) {
        if verify_cached(&cached, game).unwrap_or(false) { return Ok(cached); }
    }
    let resource = Resource { url: game.url.clone(), sha256: game.sha256.clone(), bytes: game.bytes, mime: "application/octet-stream".into() };
    let archive = root.join("cache").join(&game.sha256);
    if archive.exists() && !library::verify_file(&archive, &resource)? {
        // Windows cannot atomically rename over an existing corrupt file.
        fs::remove_file(&archive).map_err(|e| e.to_string())?;
    }
    library::download(root, &resource, |_| {})?;
    let parent = root.join("games/builtin");
    fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    let staging = parent.join(format!(".unpack-{}-{}-{}", game.id, std::process::id(), STAGING.fetch_add(1, Ordering::Relaxed)));
    fs::create_dir(&staging).map_err(|e| e.to_string())?;
    let result = (|| {
        extract(&archive, &staging, game)?;
        let source_sha256 = pack::tree_sha256(&staging, Some(".complete"))?;
        if game.source_sha256.as_ref().is_some_and(|expected| expected != &source_sha256) {
            return Err("游戏解包校验失败".into());
        }
        game.source_sha256 = Some(source_sha256);
        fs::write(staging.join(".complete"), &game.sha256).map_err(|e| e.to_string())?;
        let dest = target(root, game);
        if dest.exists() { fs::remove_dir_all(&dest).map_err(|e| e.to_string())?; }
        fs::rename(&staging, &dest).map_err(|e| e.to_string())?;
        Ok(dest)
    })();
    let _ = fs::remove_dir_all(&staging);
    result
}

fn extract(archive_path: &Path, staging: &Path, game: &Game) -> Result<(), String> {
    let file = fs::File::open(archive_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|_| "游戏压缩包无效")?;
    if archive.is_empty() || archive.len() > pack::MAX_FILES { return Err("游戏文件数量无效".into()); }
    let mut manifest = None;
    let mut files = Vec::new();
    let mut total = 0u64;
    for i in 0..archive.len() {
        let mut item = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = item.name().map_err(|_| "游戏文件名无效")?.into_owned();
        if item.is_dir() || item.unix_mode().is_some_and(|mode| mode & 0o170000 != 0 && mode & 0o170000 != 0o100000) {
            return Err("游戏包包含不支持的文件".into());
        }
        if name != "manifest.json" { pack::check_file_path(&name)?; }
        let limit = if name == "manifest.json" { pack::MAX_MANIFEST_BYTES } else { pack::MAX_FILE_BYTES };
        if item.size() > limit || total.saturating_add(item.size()) > pack::MAX_PACK_BYTES { return Err("游戏包解压大小超出限制".into()); }
        let mut bytes = Vec::new();
        (&mut item).take(limit + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        if bytes.len() as u64 != item.size() { return Err("游戏文件长度不匹配".into()); }
        total += bytes.len() as u64;
        if name == "manifest.json" {
            let value = serde_json::from_slice::<Value>(&bytes).map_err(|_| "游戏清单无效")?;
            if manifest.replace((value, bytes)).is_some() { return Err("游戏清单重复".into()); }
        } else { files.push((name, bytes)); }
    }
    let (manifest, manifest_bytes) = manifest.ok_or("游戏缺少清单")?;
    if !game.matches_manifest(&manifest) { return Err("游戏包标识不匹配".into()); }
    pack::validate(&manifest, &files)?;
    fs::write(staging.join("manifest.json"), manifest_bytes).map_err(|e| e.to_string())?;
    for (name, bytes) in files {
        let path = staging.join(name);
        fs::create_dir_all(path.parent().ok_or("游戏目录无效")?).map_err(|e| e.to_string())?;
        fs::File::create(path).and_then(|mut file| file.write_all(&bytes)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub async fn ensure_async(app: &tauri::AppHandle, id: &str) -> Result<PathBuf, String> {
    let root = crate::storage::root(app)?;
    let id = id.to_string();
    tauri::async_runtime::spawn_blocking(move || ensure(&root, &id)).await.map_err(|e| e.to_string())?
}

pub fn start(app: &tauri::AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Ok(root) = crate::storage::root(&app) {
            let _ = refresh_distribution(&root, || fetch_descriptor(DISTRIBUTION_URL, MAX_DISTRIBUTION));
        }
        let mut pending = crate::games::IDS.to_vec();
        for delay in [0, 20, 60, 300, 900] {
            if delay > 0 { std::thread::sleep(Duration::from_secs(delay)); }
            if let Ok(root) = crate::storage::root(&app) { pending.retain(|id| ensure_game(&root, id, false).is_err()); }
            if pending.is_empty() { break; }
        }
    });
}

#[cfg(debug_assertions)]
pub async fn smoke(app: &tauri::AppHandle) -> Result<Vec<String>, String> {
    use tauri::Manager;
    let selected = std::env::var("XIAOBAN_BUILTIN_GAMES_SMOKE").ok()
        .filter(|id| crate::game_packs::is_builtin(id));
    let mut ready = Vec::new();
    for game in crate::games::builtin_catalog()? {
        let id = game["id"].as_str().ok_or("游戏编号无效")?;
        if selected.as_deref().is_some_and(|only| only != id) { continue; }
        crate::app_runtime::window::open_app(app, id, game["name"].as_str().unwrap_or(""), game["orientation"].as_str(), game["entry"].as_str()).await?;
        let deadline = std::time::Instant::now() + Duration::from_secs(30);
        loop {
            if app.state::<crate::app_runtime::AppRuntimeState>().smoke_ready.lock().map_err(|e| e.to_string())?.contains(id) { break; }
            if std::time::Instant::now() > deadline { return Err(format!("{id} 未收到就绪信号")); }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        ready.push(id.to_string());
        crate::app_runtime::window::close_app(app, id)?;
    }
    Ok(ready)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn catalog_is_pinned_and_covers_every_builtin() {
        let games: Vec<_> = crate::games::IDS.into_iter().chain(crate::games::FEATURED_PACK_IDS).map(|id| bundled_game(id).unwrap()).collect();
        assert_eq!(games.len(), crate::games::IDS.len() + crate::games::FEATURED_PACK_IDS.len());
        assert!(games.iter().all(|item| item.url.starts_with("https://res.xiangban.xyz/files/") && item.bytes > 0));
        let aquarium = games.iter().find(|item| item.id == crate::games::FEATURED_AQUARIUM).unwrap();
        assert_eq!(aquarium.pack_id(), "aquarium");
        assert!(!crate::game_packs::is_builtin(aquarium.pack_id()));
        let whale_girl = games.iter().find(|item| item.id == crate::games::FEATURED_WHALE_GIRL).unwrap();
        assert_eq!(whale_girl.pack_id(), "whale-girl");
        assert_eq!(whale_girl.kind, "game");
        assert!(!crate::game_packs::is_builtin(whale_girl.pack_id()));
    }

    fn test_root() -> PathBuf {
        let root = std::env::temp_dir().join(format!("xiaoban-distribution-{}-{}", std::process::id(), STAGING.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(root.join("cache")).unwrap();
        root
    }

    #[test]
    fn fetch_requests_revalidation_and_rejects_redirects_and_oversize_bodies() {
        use std::io::{BufRead, BufReader};
        for (status, length, error) in [
            ("200 OK", MAX_DISTRIBUTION, None),
            ("200 OK", MAX_DISTRIBUTION + 1, Some("作品下载清单过大")),
            ("302 Found", 0, Some("作品下载清单暂时无法读取")),
        ] {
            let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = server.local_addr().unwrap();
            let worker = std::thread::spawn(move || {
                let (mut socket, _) = server.accept().unwrap();
                let headers: Vec<_> = BufReader::new(&socket).lines().map(Result::unwrap)
                    .take_while(|line| !line.is_empty()).collect();
                assert!(headers.iter().any(|line| line.eq_ignore_ascii_case("Cache-Control: no-cache")));
                write!(socket, "HTTP/1.1 {status}\r\nLocation: http://{addr}/second\r\nConnection: close\r\n\r\n").unwrap();
                socket.write_all(&vec![b' '; length]).unwrap();
            });
            let result = request_descriptor(reqwest::blocking::Client::builder().no_proxy(),
                &format!("http://{addr}/distribution.json"), MAX_DISTRIBUTION);
            assert_eq!(result.err().as_deref(), error);
            worker.join().unwrap();
        }
    }

    #[test]
    fn invalid_or_unreachable_distribution_preserves_last_good_then_bundled() {
        let root = test_root();
        let id = "merge-2048";
        let bundled = bundled_game(id).unwrap();
        let offline = || Err("offline".to_owned());
        assert!(refresh_distribution(&root, offline).is_err());
        assert_eq!(distribution(&root).unwrap()[id].sha256, bundled.sha256);

        let mut remote: Value = serde_json::from_str(BUNDLED).unwrap();
        remote["games"][0]["sha256"] = "a".repeat(64).into();
        remote["games"][0]["packId"] = "future-alias".into();
        remote["games"].as_array_mut().unwrap().push(serde_json::json!({"id":"future-game", "kind":"future-format"}));
        let good = remote.to_string();
        refresh_distribution(&root, || Ok(good.clone())).unwrap();
        let selected = distribution(&root).unwrap();
        assert_eq!(selected.len(), crate::games::IDS.len());
        assert_eq!(selected[id].sha256, "a".repeat(64));
        assert_eq!(selected[id].pack_id(), id);
        for (key, value) in [
            ("url", bundled.url.replace("res.xiangban.xyz", "example.com").into()),
            ("url", format!("{}?v=1", bundled.url).into()),
            ("sha256", "A".repeat(64).into()), ("sourceSha256", "bad".into()),
            ("bytes", (pack::MAX_PACK_BYTES + 1).into()), ("bytes", 0.into()),
            ("kind", "other".into()), ("id", "missing".into()),
            ("id", "water-sort".into()),
        ] {
            let mut invalid = remote.clone();
            invalid["games"][0][key] = value;
            assert!(refresh_distribution(&root, || Ok(invalid.to_string())).is_err(), "{key}");
        }
        remote["version"] = 2.into();
        assert!(refresh_distribution(&root, || Ok(remote.to_string())).is_err());
        assert!(refresh_distribution(&root, || Ok(good.clone() + &" ".repeat(MAX_DISTRIBUTION))).is_err());
        assert!(read_descriptor(&vec![b' '; MAX_DISTRIBUTION + 1][..], MAX_DISTRIBUTION).is_err());
        assert!(refresh_distribution(&root, offline).is_err());
        assert_eq!(fs::read_to_string(distribution_path(&root)).unwrap(), good);
        fs::write(distribution_path(&root), "damaged").unwrap();
        assert_eq!(distribution(&root).unwrap()[id].sha256, bundled.sha256);
        fs::remove_dir_all(root).unwrap();
    }

    // Supply real verified archives through the same offline ZIP cache used by the downloader.
    fn release(root: &Path, html: &[u8]) -> (Value, Vec<u8>) {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let mut tree = Sha256::new();
        for (name, bytes) in [
            ("cover.svg", b"<svg/>".as_slice()), ("icon.webp", b"image"),
            ("index.html", html),
            ("manifest.json", include_bytes!("../../public/game-packs/merge-2048/manifest.json").as_slice()),
        ] {
            tree.update(name.as_bytes());
            tree.update([0]);
            tree.update(Sha256::digest(bytes));
            zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(bytes).unwrap();
        }
        let bytes = zip.finish().unwrap().into_inner();
        let mut remote: Value = serde_json::from_str(BUNDLED).unwrap();
        let item = &mut remote["games"][0];
        item["sha256"] = format!("{:x}", Sha256::digest(&bytes)).into();
        item["sourceSha256"] = format!("{:x}", tree.finalize()).into();
        item["bytes"] = bytes.len().into();
        refresh_distribution(root, || Ok(remote.to_string())).unwrap();
        (remote["games"][0].clone(), bytes)
    }

    #[test]
    fn switched_distribution_serves_verified_previous_install_until_new_zip_is_ready() {
        let root = test_root();
        let id = "merge-2048";
        let (first, zip) = release(&root, b"old");
        fs::write(root.join("cache").join(first["sha256"].as_str().unwrap()), zip).unwrap();
        let old = ensure(&root, id).unwrap();
        let (second, zip) = release(&root, b"new");
        // Make ZIP retrieval fail deterministically without contacting the production server.
        fs::rename(root.join("cache"), root.join("saved-cache")).unwrap();
        fs::write(root.join("cache"), b"unavailable").unwrap();
        assert!(ensure_game(&root, id, false).is_err(), "background must retry");
        assert_eq!(ensure(&root, id).unwrap(), old);
        assert_eq!(cached_dir(&root, id).unwrap(), old);
        fs::write(old.join("index.html"), b"tampered").unwrap();
        assert!(ensure(&root, id).is_err(), "never fall back to a corrupt tree");
        fs::remove_file(root.join("cache")).unwrap();
        fs::rename(root.join("saved-cache"), root.join("cache")).unwrap();
        fs::write(root.join("cache").join(second["sha256"].as_str().unwrap()), zip).unwrap();
        let other = root.join("games/builtin").join(format!("{id}-future-{}", "a".repeat(64)));
        fs::create_dir(&other).unwrap();
        let new = ensure(&root, id).unwrap();
        assert_eq!(fs::read(new.join("index.html")).unwrap(), b"new");
        assert_eq!(cached_dir(&root, id).unwrap(), new);
        assert!(!old.exists() && other.is_dir());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn whale_girl_descriptor_requires_an_official_zip_and_checks_the_manifest_version() {
        let mut descriptor = serde_json::json!({
            "kind": "game", "version": "1.2.0", "size": 100,
            "url": format!("https://res.xiangban.xyz/files/{}.zip", "a".repeat(32)),
            "sha256": "b".repeat(64)
        });
        let game = whale_girl_release(&descriptor.to_string()).unwrap();
        assert!(game.matches_manifest(&serde_json::json!({"id": "whale-girl", "kind": "game", "version": "1.2.0"})));
        assert!(!game.matches_manifest(&serde_json::json!({"id": "whale-girl", "kind": "game", "version": "1.1.0"})));
        descriptor["url"] = serde_json::json!(format!("https://example.org/files/{}.zip", "a".repeat(32)));
        assert!(whale_girl_release(&descriptor.to_string()).is_err());
    }

    #[test]
    fn verified_online_whale_girl_release_is_served_after_its_archive_is_removed() {
        let root = std::env::temp_dir().join(format!("xiaoban-featured-release-{}-{}", std::process::id(), STAGING.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(root.join("cache")).unwrap();
        let manifest = serde_json::json!({
            "schemaVersion": 3, "runtimeProtocol": 2, "id": "whale-girl", "kind": "game",
            "name": "潮汐书房", "description": "窗边听潮", "version": "1.2.0", "category": "casual",
            "entry": "study.html", "icon": "icon.webp", "cover": "cover.webp", "input": ["mouse"]
        }).to_string();
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (name, bytes) in [("manifest.json", manifest.as_bytes()), ("study.html", b"<html>new study</html>"),
            ("icon.webp", include_bytes!("../../public/game-packs/featured-whale-girl/icon.webp").as_slice()),
            ("cover.webp", include_bytes!("../../public/game-packs/featured-whale-girl/cover.webp").as_slice())] {
            zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(bytes).unwrap();
        }
        let bytes = zip.finish().unwrap().into_inner();
        let descriptor = serde_json::json!({
            "kind": "game", "version": "1.2.0", "size": bytes.len(),
            "url": format!("https://res.xiangban.xyz/files/{}.zip", "a".repeat(32)),
            "sha256": format!("{:x}", Sha256::digest(&bytes))
        });
        let game = whale_girl_release(&descriptor.to_string()).unwrap();
        let archive = root.join("cache").join(&game.sha256);
        fs::write(&archive, bytes).unwrap();
        let installed = install_package(&root, game).unwrap();
        fs::remove_file(archive).unwrap();
        let release = installed_whale_girl(&root).unwrap();
        assert_eq!(release.version.as_deref(), Some("1.2.0"));
        assert_eq!(install_package(&root, release).unwrap(), installed);
        let served = crate::app_runtime::protocol::serve_for(&root, "app-runtime-featured-whale-girl", "/featured-whale-girl/study.html", None);
        assert_eq!(served.body, b"<html>new study</html>");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn cached_packages_are_revalidated_and_can_be_repaired() {
        let Some(bundle_dir) = std::env::var_os("XIAOBAN_BUILTIN_LOCAL_TEST") else { return; };
        let root = std::env::temp_dir().join(format!("xiaoban-builtin-repair-{}", std::process::id()));
        fs::create_dir_all(root.join("cache")).unwrap();
        for game in crate::games::IDS.into_iter().chain(crate::games::FEATURED_PACK_IDS).map(|id| bundled_game(id).unwrap()) {
            let filename = game.url.rsplit('/').next().unwrap();
            let archive = root.join("cache").join(&game.sha256);
            fs::copy(Path::new(&bundle_dir).join(filename), &archive).unwrap();
            let cached = install_package(&root, game.clone()).unwrap();
            assert!(verify_cached(&cached, &game).unwrap());
            if game.id == "merge-2048" {
                fs::write(cached.join("index.html"), b"corrupt").unwrap();
                assert_eq!(ensure(&root, &game.id).unwrap(), cached);
                assert!(verify_cached(&cached, &game).unwrap());
                fs::write(cached.join("index.html"), b"corrupt again").unwrap();
                fs::write(&archive, b"corrupt archive").unwrap();
                assert_eq!(ensure(&root, &game.id).unwrap(), cached);
                assert!(verify_cached(&cached, &game).unwrap());
            }
            fs::remove_file(archive).unwrap();
            assert_eq!(install_package(&root, game.clone()).unwrap(), cached);
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn official_packages_download_and_serve_from_offline_cache() {
        if std::env::var_os("XIAOBAN_BUILTIN_LIVE_TEST").is_none() { return; }
        let root = std::env::temp_dir().join(format!("xiaoban-builtin-live-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        for id in crate::games::IDS {
            let cached = ensure(&root, id).unwrap_or_else(|e| panic!("{id}: {e}"));
            assert_eq!(cached_dir(&root, id).as_deref(), Some(cached.as_path()));
            let modern = crate::app_runtime::protocol::serve_for(&root, &format!("app-runtime-{id}"), &format!("/{id}/index.html"), None);
            assert_eq!(modern.status, 200, "{id} V2");
            assert!(!modern.body.is_empty());
            let legacy = crate::game_packs::serve_from(&root, &format!("/{id}/index.html"), None);
            assert_eq!(legacy.status, 200, "{id} legacy host");
            if id == "merge-2048" {
                fs::write(cached.join("index.html"), b"corrupt").unwrap();
                assert_eq!(ensure(&root, id).unwrap(), cached);
                assert_eq!(crate::app_runtime::protocol::serve_for(&root, &format!("app-runtime-{id}"), &format!("/{id}/index.html"), None).body, modern.body);
            }
            let zip = root.join("cache").join(bundled_game(id).unwrap().sha256);
            fs::remove_file(zip).unwrap();
            assert_eq!(ensure(&root, id).unwrap(), cached, "{id} offline cache");
        }
        fs::remove_dir_all(root).unwrap();
    }
}
