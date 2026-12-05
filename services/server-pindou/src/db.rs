use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{path::Path, sync::Mutex};
use uuid::Uuid;

pub const MAX_TOKEN_BYTES: usize = 180_000;
const SHORT_CODE_ALPHABET: &[u8] = b"23456789abcdefghijkmnpqrstuvwxyz";
const SHORT_CODE_LEN: usize = 8;

#[derive(Debug)]
pub enum StoreError {
    BadRequest(String),
    Forbidden(String),
    NotFound(String),
    Conflict(String),
    Internal(String),
}

impl From<rusqlite::Error> for StoreError {
    fn from(err: rusqlite::Error) -> Self {
        StoreError::Internal(err.to_string())
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateShareInput {
    #[serde(default)]
    pub title: String,
    #[serde(default = "default_mode")]
    pub mode: String,
    #[serde(default = "default_mode")]
    pub board_mode: String,
    #[serde(default)]
    pub pattern_id: Option<String>,
    #[serde(default = "default_grid_label")]
    pub grid_label: String,
    #[serde(default)]
    pub bead_count: i64,
    #[serde(default)]
    pub color_count: i64,
    pub token: String,
    #[serde(default)]
    pub author_name: String,
    #[serde(default)]
    pub contributors: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareDetail {
    pub code: String,
    pub title: String,
    pub mode: String,
    pub board_mode: String,
    pub pattern_id: Option<String>,
    pub grid_label: String,
    pub bead_count: i64,
    pub color_count: i64,
    pub blob_hash: String,
    pub token: String,
    pub author_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_user_id: Option<String>,
    pub contributors: Value,
    pub views: i64,
    pub forks: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertDraftInput {
    #[serde(default = "default_mode")]
    pub mode: String,
    #[serde(default = "default_mode")]
    pub board_mode: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub pattern_id: Option<String>,
    pub token: String,
    #[serde(default)]
    pub bead_count: i64,
    #[serde(default)]
    pub target_count: i64,
    #[serde(default)]
    pub expected_version: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserDraft {
    pub draft_id: String,
    pub mode: String,
    pub board_mode: String,
    pub title: String,
    pub pattern_id: Option<String>,
    pub blob_hash: String,
    pub token: String,
    pub bead_count: i64,
    pub target_count: i64,
    pub version: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateWorkInput {
    #[serde(default)]
    pub work_id: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub personal_title: Option<String>,
    #[serde(default = "default_mode")]
    pub mode: String,
    #[serde(default = "default_mode")]
    pub board_mode: String,
    #[serde(default)]
    pub pattern_id: Option<String>,
    #[serde(default = "default_grid_label")]
    pub grid_label: String,
    #[serde(default)]
    pub bead_count: i64,
    #[serde(default)]
    pub color_count: i64,
    pub token: String,
    #[serde(default)]
    pub author_name: String,
    #[serde(default)]
    pub contributors: Value,
    #[serde(default)]
    pub share_code: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserWork {
    pub work_id: String,
    pub title: String,
    pub personal_title: String,
    pub mode: String,
    pub board_mode: String,
    pub pattern_id: Option<String>,
    pub grid_label: String,
    pub bead_count: i64,
    pub color_count: i64,
    pub blob_hash: String,
    pub token: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_user_id: Option<String>,
    pub author_name: String,
    pub contributors: Value,
    pub share_code: Option<String>,
    pub pinned_at: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomRecord {
    pub room_code: String,
    pub host_id: String,
    pub board_mode: String,
    pub pattern_id: Option<String>,
    pub pattern_blob_hash: Option<String>,
    pub title: String,
    pub require_approval: bool,
    pub locked: bool,
    pub rev: i64,
    pub state_json: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct RoomStateUpdate {
    pub room_code: String,
    pub host_id: String,
    pub board_mode: String,
    pub pattern_id: Option<String>,
    pub pattern_token: Option<String>,
    pub title: String,
    pub require_approval: bool,
    pub locked: bool,
    pub state_json: String,
}

#[derive(Debug, Clone)]
pub struct AppendRoomOp {
    pub room_code: String,
    pub host_id: String,
    pub board_mode: String,
    pub pattern_id: Option<String>,
    pub title: String,
    pub require_approval: bool,
    pub locked: bool,
    pub actor_id: String,
    pub op_type: String,
    pub col: Option<i64>,
    pub row: Option<i64>,
    pub color_key: Option<String>,
    pub state_json: String,
}

pub const MAX_COVER_DATA_BYTES: usize = 3_500_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternTheme {
    pub accent: String,
    pub secondary: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateOfficialPatternInput {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub tag: String,
    #[serde(default)]
    pub difficulty: String,
    pub width: i64,
    pub height: i64,
    #[serde(default)]
    pub bead_count: i64,
    #[serde(default)]
    pub color_count: i64,
    #[serde(default)]
    pub theme_accent: String,
    #[serde(default)]
    pub theme_secondary: String,
    #[serde(default)]
    pub cover_data_url: String,
    #[serde(default)]
    pub placed_src: String,
    #[serde(default)]
    pub fused_src: String,
    pub token: String,
    #[serde(default)]
    pub palette: Value,
    #[serde(default)]
    pub pieces: Value,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub sort_order: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateOfficialPatternInput {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub tag: Option<String>,
    #[serde(default)]
    pub difficulty: Option<String>,
    #[serde(default)]
    pub width: Option<i64>,
    #[serde(default)]
    pub height: Option<i64>,
    #[serde(default)]
    pub bead_count: Option<i64>,
    #[serde(default)]
    pub color_count: Option<i64>,
    #[serde(default)]
    pub theme_accent: Option<String>,
    #[serde(default)]
    pub theme_secondary: Option<String>,
    #[serde(default)]
    pub cover_data_url: Option<String>,
    #[serde(default)]
    pub placed_src: Option<String>,
    #[serde(default)]
    pub fused_src: Option<String>,
    #[serde(default)]
    pub token: Option<String>,
    #[serde(default)]
    pub palette: Option<Value>,
    #[serde(default)]
    pub pieces: Option<Value>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub sort_order: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfficialPatternSummary {
    pub id: String,
    pub name: String,
    pub subtitle: String,
    pub tag: String,
    pub difficulty: String,
    pub width: i64,
    pub height: i64,
    pub bead_count: i64,
    pub color_count: i64,
    pub theme: PatternTheme,
    pub cover_data_url: String,
    pub placed_src: String,
    pub fused_src: String,
    pub blob_hash: String,
    pub status: String,
    pub sort_order: i64,
    pub created_by: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfficialPatternDetail {
    #[serde(flatten)]
    pub summary: OfficialPatternSummary,
    pub token: String,
    pub palette: Value,
    pub pieces: Value,
}

fn default_mode() -> String {
    "free".to_string()
}

fn default_grid_label() -> String {
    "50×50".to_string()
}

pub struct PindouStore {
    conn: Mutex<Connection>,
}

impl PindouStore {
    pub fn open(db_path: &Path) -> Result<Self, StoreError> {
        if let Some(parent) = db_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).map_err(|e| StoreError::Internal(e.to_string()))?;
            }
        }
        let conn = Connection::open(db_path)?;
        Self::init_conn(conn)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, StoreError> {
        let conn = Connection::open_in_memory()?;
        Self::init_conn(conn)
    }

    fn init_conn(conn: Connection) -> Result<Self, StoreError> {
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS board_blobs (
                blob_hash TEXT PRIMARY KEY,
                token TEXT NOT NULL,
                bytes INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS shares (
                code TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                mode TEXT NOT NULL,
                board_mode TEXT NOT NULL,
                pattern_id TEXT,
                grid_label TEXT NOT NULL,
                bead_count INTEGER NOT NULL,
                color_count INTEGER NOT NULL,
                blob_hash TEXT NOT NULL,
                author_name TEXT NOT NULL,
                owner_user_id TEXT,
                contributors_json TEXT NOT NULL,
                views INTEGER NOT NULL DEFAULT 0,
                forks INTEGER NOT NULL DEFAULT 0,
                revoked INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS user_drafts (
                user_id TEXT NOT NULL,
                draft_id TEXT NOT NULL,
                mode TEXT NOT NULL,
                board_mode TEXT NOT NULL,
                title TEXT NOT NULL,
                pattern_id TEXT,
                blob_hash TEXT NOT NULL,
                bead_count INTEGER NOT NULL,
                target_count INTEGER NOT NULL,
                version INTEGER NOT NULL DEFAULT 1,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (user_id, draft_id)
            );

            CREATE TABLE IF NOT EXISTS works (
                work_id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                mode TEXT NOT NULL,
                board_mode TEXT NOT NULL,
                pattern_id TEXT,
                grid_label TEXT NOT NULL,
                bead_count INTEGER NOT NULL,
                color_count INTEGER NOT NULL,
                blob_hash TEXT NOT NULL,
                host_user_id TEXT,
                author_name TEXT NOT NULL,
                contributors_json TEXT NOT NULL,
                share_code TEXT,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS user_collection_refs (
                user_id TEXT NOT NULL,
                work_id TEXT NOT NULL,
                personal_title TEXT NOT NULL,
                pinned_at INTEGER NOT NULL,
                deleted_at INTEGER,
                PRIMARY KEY (user_id, work_id)
            );

            CREATE TABLE IF NOT EXISTS rooms (
                room_code TEXT PRIMARY KEY,
                host_id TEXT NOT NULL,
                board_mode TEXT NOT NULL,
                pattern_id TEXT,
                pattern_blob_hash TEXT,
                title TEXT NOT NULL,
                require_approval INTEGER NOT NULL DEFAULT 1,
                locked INTEGER NOT NULL DEFAULT 0,
                rev INTEGER NOT NULL DEFAULT 0,
                state_json TEXT NOT NULL DEFAULT '{}',
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS room_ops (
                room_code TEXT NOT NULL,
                rev INTEGER NOT NULL,
                actor_id TEXT NOT NULL,
                op_type TEXT NOT NULL,
                col INTEGER,
                row INTEGER,
                color_key TEXT,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (room_code, rev)
            );

            CREATE TABLE IF NOT EXISTS official_patterns (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                subtitle TEXT NOT NULL DEFAULT '',
                tag TEXT NOT NULL DEFAULT '',
                difficulty TEXT NOT NULL DEFAULT '官方精选',
                width INTEGER NOT NULL,
                height INTEGER NOT NULL,
                bead_count INTEGER NOT NULL DEFAULT 0,
                color_count INTEGER NOT NULL DEFAULT 0,
                theme_accent TEXT NOT NULL DEFAULT '#E85D75',
                theme_secondary TEXT NOT NULL DEFAULT '#5E8C6A',
                cover_data_url TEXT NOT NULL DEFAULT '',
                placed_src TEXT NOT NULL DEFAULT '',
                fused_src TEXT NOT NULL DEFAULT '',
                blob_hash TEXT NOT NULL,
                palette_json TEXT NOT NULL DEFAULT '[]',
                pieces_json TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL DEFAULT 'published',
                sort_order INTEGER NOT NULL DEFAULT 100,
                created_by TEXT NOT NULL DEFAULT 'admin',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_shares_owner ON shares(owner_user_id);
            CREATE INDEX IF NOT EXISTS idx_user_drafts_updated ON user_drafts(user_id, updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_user_collection_refs_user ON user_collection_refs(user_id, deleted_at, pinned_at DESC);
            CREATE INDEX IF NOT EXISTS idx_room_ops_room ON room_ops(room_code, rev);
            CREATE INDEX IF NOT EXISTS idx_official_patterns_status_sort ON official_patterns(status, sort_order ASC, updated_at DESC);
            ",
        )?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn upsert_blob(&self, token: &str) -> Result<(String, usize), StoreError> {
        let conn = self.conn.lock().unwrap();
        upsert_blob_conn(&conn, token)
    }

    pub fn create_share(
        &self,
        input: CreateShareInput,
        owner_user_id: Option<&str>,
    ) -> Result<ShareDetail, StoreError> {
        let token = input.token.trim();
        validate_bead_token(token)?;

        let title = clean_text(&input.title, 80, "拼豆作品");
        let mode = clean_mode(&input.mode);
        let board_mode = clean_mode(&input.board_mode);
        let pattern_id = clean_opt_text(input.pattern_id.as_deref(), 64);
        let grid_label = clean_text(&input.grid_label, 32, "50×50");
        let author_name = clean_text(&input.author_name, 32, "手作玩家");
        let bead_count = input.bead_count.max(0);
        let color_count = input.color_count.max(0);
        let contributors = normalize_contributors(input.contributors);
        let contributors_json =
            serde_json::to_string(&contributors).unwrap_or_else(|_| "[]".to_string());
        let now = now_ts();

        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let (blob_hash, _) = upsert_blob_conn(&tx, token)?;

        let mut chosen_code = None;
        for _ in 0..10 {
            let candidate = generate_short_code();
            let exists: Option<i64> = tx
                .query_row(
                    "SELECT 1 FROM shares WHERE code = ?1",
                    params![&candidate],
                    |row| row.get(0),
                )
                .optional()?;
            if exists.is_none() {
                chosen_code = Some(candidate);
                break;
            }
        }
        let code = chosen_code.ok_or_else(|| StoreError::Internal("生成分享短码失败".into()))?;

        tx.execute(
            "INSERT INTO shares (
                code, title, mode, board_mode, pattern_id, grid_label,
                bead_count, color_count, blob_hash, author_name, owner_user_id,
                contributors_json, views, forks, revoked, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, 0, 0, ?13)",
            params![
                &code,
                &title,
                &mode,
                &board_mode,
                &pattern_id,
                &grid_label,
                bead_count,
                color_count,
                &blob_hash,
                &author_name,
                owner_user_id,
                &contributors_json,
                now
            ],
        )?;

        tx.commit()?;

        Ok(ShareDetail {
            code,
            title,
            mode,
            board_mode,
            pattern_id,
            grid_label,
            bead_count,
            color_count,
            blob_hash,
            token: token.to_string(),
            author_name,
            owner_user_id: owner_user_id.map(str::to_string),
            contributors,
            views: 0,
            forks: 0,
            created_at: now,
        })
    }

    pub fn get_share(
        &self,
        code: &str,
        increment_views: bool,
    ) -> Result<Option<ShareDetail>, StoreError> {
        let code = code.trim();
        if code.is_empty() || code.len() > 32 {
            return Ok(None);
        }

        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        if increment_views {
            tx.execute(
                "UPDATE shares SET views = views + 1 WHERE code = ?1 AND revoked = 0",
                params![code],
            )?;
        }

        let detail = tx
            .query_row(
                "SELECT s.code, s.title, s.mode, s.board_mode, s.pattern_id, s.grid_label,
                        s.bead_count, s.color_count, s.blob_hash, b.token, s.author_name,
                        s.owner_user_id, s.contributors_json, s.views, s.forks, s.created_at
                 FROM shares s
                 JOIN board_blobs b ON b.blob_hash = s.blob_hash
                 WHERE s.code = ?1 AND s.revoked = 0",
                params![code],
                |row| {
                    let contributors_raw: String = row.get(12)?;
                    let contributors =
                        serde_json::from_str(&contributors_raw).unwrap_or_else(|_| Value::Array(vec![]));
                    Ok(ShareDetail {
                        code: row.get(0)?,
                        title: row.get(1)?,
                        mode: row.get(2)?,
                        board_mode: row.get(3)?,
                        pattern_id: row.get(4)?,
                        grid_label: row.get(5)?,
                        bead_count: row.get(6)?,
                        color_count: row.get(7)?,
                        blob_hash: row.get(8)?,
                        token: row.get(9)?,
                        author_name: row.get(10)?,
                        owner_user_id: row.get(11)?,
                        contributors,
                        views: row.get(13)?,
                        forks: row.get(14)?,
                        created_at: row.get(15)?,
                    })
                },
            )
            .optional()?;

        tx.commit()?;
        Ok(detail)
    }

    pub fn increment_share_fork(&self, code: &str) -> Result<Option<i64>, StoreError> {
        let code = code.trim();
        if code.is_empty() || code.len() > 32 {
            return Ok(None);
        }
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let updated = tx.execute(
            "UPDATE shares SET forks = forks + 1 WHERE code = ?1 AND revoked = 0",
            params![code],
        )?;
        if updated == 0 {
            tx.commit()?;
            return Ok(None);
        }
        let forks: i64 = tx.query_row(
            "SELECT forks FROM shares WHERE code = ?1",
            params![code],
            |row| row.get(0),
        )?;
        tx.commit()?;
        Ok(Some(forks))
    }

    pub fn revoke_share(&self, code: &str, owner_user_id: &str) -> Result<bool, StoreError> {
        let code = code.trim();
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let existing: Option<(Option<String>, i64)> = tx
            .query_row(
                "SELECT owner_user_id, revoked FROM shares WHERE code = ?1",
                params![code],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;

        let Some((share_owner, revoked)) = existing else {
            return Ok(false);
        };
        if revoked != 0 {
            return Ok(false);
        }
        if share_owner.as_deref() != Some(owner_user_id) {
            return Err(StoreError::Forbidden("只能撤回自己创建的分享链接".into()));
        }

        tx.execute("UPDATE shares SET revoked = 1 WHERE code = ?1", params![code])?;
        tx.commit()?;
        Ok(true)
    }

    pub fn list_user_drafts(&self, user_id: &str) -> Result<Vec<UserDraft>, StoreError> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT d.draft_id, d.mode, d.board_mode, d.title, d.pattern_id,
                    d.blob_hash, b.token, d.bead_count, d.target_count, d.version, d.updated_at
             FROM user_drafts d
             JOIN board_blobs b ON b.blob_hash = d.blob_hash
             WHERE d.user_id = ?1
             ORDER BY d.updated_at DESC",
        )?;
        let rows = stmt
            .query_map(params![user_id], |row| {
                Ok(UserDraft {
                    draft_id: row.get(0)?,
                    mode: row.get(1)?,
                    board_mode: row.get(2)?,
                    title: row.get(3)?,
                    pattern_id: row.get(4)?,
                    blob_hash: row.get(5)?,
                    token: row.get(6)?,
                    bead_count: row.get(7)?,
                    target_count: row.get(8)?,
                    version: row.get(9)?,
                    updated_at: row.get(10)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn upsert_user_draft(
        &self,
        user_id: &str,
        draft_id: &str,
        input: UpsertDraftInput,
    ) -> Result<UserDraft, StoreError> {
        let draft_id = validate_id(draft_id, "draft_id")?;
        let token = input.token.trim();
        validate_bead_token(token)?;

        let mode = clean_mode(&input.mode);
        let board_mode = clean_mode(&input.board_mode);
        let title = clean_text(&input.title, 80, "未命名草稿");
        let pattern_id = clean_opt_text(input.pattern_id.as_deref(), 64);
        let bead_count = input.bead_count.max(0);
        let target_count = input.target_count.max(0);
        let now = now_ts();

        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let existing_version: Option<i64> = tx
            .query_row(
                "SELECT version FROM user_drafts WHERE user_id = ?1 AND draft_id = ?2",
                params![user_id, &draft_id],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(expected) = input.expected_version {
            let current = existing_version.unwrap_or(0);
            if current != expected {
                return Err(StoreError::Conflict(format!(
                    "草稿已被其他设备更新（期望版本 {expected}，当前版本 {current}）"
                )));
            }
        }

        let (blob_hash, _) = upsert_blob_conn(&tx, token)?;
        let next_version = existing_version.unwrap_or(0) + 1;

        tx.execute(
            "INSERT INTO user_drafts (
                user_id, draft_id, mode, board_mode, title, pattern_id,
                blob_hash, bead_count, target_count, version, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
            ON CONFLICT(user_id, draft_id) DO UPDATE SET
                mode = excluded.mode,
                board_mode = excluded.board_mode,
                title = excluded.title,
                pattern_id = excluded.pattern_id,
                blob_hash = excluded.blob_hash,
                bead_count = excluded.bead_count,
                target_count = excluded.target_count,
                version = excluded.version,
                updated_at = excluded.updated_at",
            params![
                user_id,
                &draft_id,
                &mode,
                &board_mode,
                &title,
                &pattern_id,
                &blob_hash,
                bead_count,
                target_count,
                next_version,
                now
            ],
        )?;

        tx.commit()?;

        Ok(UserDraft {
            draft_id,
            mode,
            board_mode,
            title,
            pattern_id,
            blob_hash,
            token: token.to_string(),
            bead_count,
            target_count,
            version: next_version,
            updated_at: now,
        })
    }

    pub fn delete_user_draft(&self, user_id: &str, draft_id: &str) -> Result<bool, StoreError> {
        let draft_id = validate_id(draft_id, "draft_id")?;
        let conn = self.conn.lock().unwrap();
        let affected = conn.execute(
            "DELETE FROM user_drafts WHERE user_id = ?1 AND draft_id = ?2",
            params![user_id, &draft_id],
        )?;
        Ok(affected > 0)
    }

    pub fn list_user_works(&self, user_id: &str) -> Result<Vec<UserWork>, StoreError> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT w.work_id, w.title, r.personal_title, w.mode, w.board_mode, w.pattern_id,
                    w.grid_label, w.bead_count, w.color_count, w.blob_hash, b.token,
                    w.host_user_id, w.author_name, w.contributors_json, w.share_code,
                    r.pinned_at, w.created_at
             FROM user_collection_refs r
             JOIN works w ON w.work_id = r.work_id
             JOIN board_blobs b ON b.blob_hash = w.blob_hash
             WHERE r.user_id = ?1 AND r.deleted_at IS NULL
             ORDER BY r.pinned_at DESC, w.created_at DESC",
        )?;
        let rows = stmt
            .query_map(params![user_id], |row| {
                let contributors_raw: String = row.get(13)?;
                let contributors =
                    serde_json::from_str(&contributors_raw).unwrap_or_else(|_| Value::Array(vec![]));
                Ok(UserWork {
                    work_id: row.get(0)?,
                    title: row.get(1)?,
                    personal_title: row.get(2)?,
                    mode: row.get(3)?,
                    board_mode: row.get(4)?,
                    pattern_id: row.get(5)?,
                    grid_label: row.get(6)?,
                    bead_count: row.get(7)?,
                    color_count: row.get(8)?,
                    blob_hash: row.get(9)?,
                    token: row.get(10)?,
                    host_user_id: row.get(11)?,
                    author_name: row.get(12)?,
                    contributors,
                    share_code: row.get(14)?,
                    pinned_at: row.get(15)?,
                    created_at: row.get(16)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn create_user_work(
        &self,
        user_id: &str,
        input: CreateWorkInput,
        fallback_author: &str,
    ) -> Result<UserWork, StoreError> {
        let token = input.token.trim();
        validate_bead_token(token)?;

        let work_id = match input.work_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(id) => validate_id(id, "work_id")?,
            None => format!("w_{}", Uuid::new_v4().simple()),
        };
        let title = clean_text(&input.title, 80, "拼豆作品");
        let personal_title = match input.personal_title.as_deref() {
            Some(pt) if !pt.trim().is_empty() => clean_text(pt, 80, &title),
            _ => title.clone(),
        };
        let mode = clean_mode(&input.mode);
        let board_mode = clean_mode(&input.board_mode);
        let pattern_id = clean_opt_text(input.pattern_id.as_deref(), 64);
        let grid_label = clean_text(&input.grid_label, 32, "50×50");
        let bead_count = input.bead_count.max(0);
        let color_count = input.color_count.max(0);
        let author_name = clean_text(&input.author_name, 32, fallback_author);
        let contributors = normalize_contributors(input.contributors);
        let contributors_json =
            serde_json::to_string(&contributors).unwrap_or_else(|_| "[]".to_string());
        let share_code = clean_opt_text(input.share_code.as_deref(), 32);
        let now = now_ts();

        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let (blob_hash, _) = upsert_blob_conn(&tx, token)?;

        tx.execute(
            "INSERT INTO works (
                work_id, title, mode, board_mode, pattern_id, grid_label,
                bead_count, color_count, blob_hash, host_user_id, author_name,
                contributors_json, share_code, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
            ON CONFLICT(work_id) DO UPDATE SET
                title = excluded.title,
                mode = excluded.mode,
                board_mode = excluded.board_mode,
                pattern_id = excluded.pattern_id,
                grid_label = excluded.grid_label,
                bead_count = excluded.bead_count,
                color_count = excluded.color_count,
                blob_hash = excluded.blob_hash,
                author_name = excluded.author_name,
                contributors_json = excluded.contributors_json,
                share_code = COALESCE(excluded.share_code, works.share_code)",
            params![
                &work_id,
                &title,
                &mode,
                &board_mode,
                &pattern_id,
                &grid_label,
                bead_count,
                color_count,
                &blob_hash,
                user_id,
                &author_name,
                &contributors_json,
                &share_code,
                now
            ],
        )?;

        tx.execute(
            "INSERT INTO user_collection_refs (
                user_id, work_id, personal_title, pinned_at, deleted_at
            ) VALUES (?1, ?2, ?3, ?4, NULL)
            ON CONFLICT(user_id, work_id) DO UPDATE SET
                personal_title = excluded.personal_title,
                pinned_at = excluded.pinned_at,
                deleted_at = NULL",
            params![user_id, &work_id, &personal_title, now],
        )?;

        tx.commit()?;

        Ok(UserWork {
            work_id,
            title,
            personal_title,
            mode,
            board_mode,
            pattern_id,
            grid_label,
            bead_count,
            color_count,
            blob_hash,
            token: token.to_string(),
            host_user_id: Some(user_id.to_string()),
            author_name,
            contributors,
            share_code,
            pinned_at: now,
            created_at: now,
        })
    }

    pub fn soft_delete_user_work(&self, user_id: &str, work_id: &str) -> Result<bool, StoreError> {
        let work_id = validate_id(work_id, "work_id")?;
        let now = now_ts();
        let conn = self.conn.lock().unwrap();
        let affected = conn.execute(
            "UPDATE user_collection_refs
             SET deleted_at = ?1
             WHERE user_id = ?2 AND work_id = ?3 AND deleted_at IS NULL",
            params![now, user_id, &work_id],
        )?;
        Ok(affected > 0)
    }

    pub fn load_room(&self, room_code: &str) -> Result<Option<RoomRecord>, StoreError> {
        let conn = self.conn.lock().unwrap();
        let room = conn
            .query_row(
                "SELECT room_code, host_id, board_mode, pattern_id, pattern_blob_hash,
                        title, require_approval, locked, rev, state_json, updated_at
                 FROM rooms WHERE room_code = ?1",
                params![room_code],
                |row| {
                    Ok(RoomRecord {
                        room_code: row.get(0)?,
                        host_id: row.get(1)?,
                        board_mode: row.get(2)?,
                        pattern_id: row.get(3)?,
                        pattern_blob_hash: row.get(4)?,
                        title: row.get(5)?,
                        require_approval: row.get::<_, i64>(6)? != 0,
                        locked: row.get::<_, i64>(7)? != 0,
                        rev: row.get(8)?,
                        state_json: row.get(9)?,
                        updated_at: row.get(10)?,
                    })
                },
            )
            .optional()?;
        Ok(room)
    }

    pub fn save_room_state(&self, update: &RoomStateUpdate) -> Result<RoomRecord, StoreError> {
        let now = now_ts();
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let pattern_blob_hash = match update.pattern_token.as_deref() {
            Some(tok) if tok.starts_with("DDB1:") && tok.len() <= MAX_TOKEN_BYTES => {
                Some(upsert_blob_conn(&tx, tok)?.0)
            }
            _ => None,
        };

        let current_rev: i64 = tx
            .query_row(
                "SELECT rev FROM rooms WHERE room_code = ?1",
                params![&update.room_code],
                |row| row.get(0),
            )
            .optional()?
            .unwrap_or(0);

        tx.execute(
            "INSERT INTO rooms (
                room_code, host_id, board_mode, pattern_id, pattern_blob_hash,
                title, require_approval, locked, rev, state_json, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
            ON CONFLICT(room_code) DO UPDATE SET
                host_id = CASE WHEN excluded.host_id != '' THEN excluded.host_id ELSE rooms.host_id END,
                board_mode = excluded.board_mode,
                pattern_id = excluded.pattern_id,
                pattern_blob_hash = COALESCE(excluded.pattern_blob_hash, rooms.pattern_blob_hash),
                title = excluded.title,
                require_approval = excluded.require_approval,
                locked = excluded.locked,
                state_json = excluded.state_json,
                updated_at = excluded.updated_at",
            params![
                &update.room_code,
                &update.host_id,
                &update.board_mode,
                &update.pattern_id,
                &pattern_blob_hash,
                &update.title,
                i64::from(update.require_approval),
                i64::from(update.locked),
                current_rev,
                &update.state_json,
                now
            ],
        )?;

        let saved = tx.query_row(
            "SELECT room_code, host_id, board_mode, pattern_id, pattern_blob_hash,
                    title, require_approval, locked, rev, state_json, updated_at
             FROM rooms WHERE room_code = ?1",
            params![&update.room_code],
            |row| {
                Ok(RoomRecord {
                    room_code: row.get(0)?,
                    host_id: row.get(1)?,
                    board_mode: row.get(2)?,
                    pattern_id: row.get(3)?,
                    pattern_blob_hash: row.get(4)?,
                    title: row.get(5)?,
                    require_approval: row.get::<_, i64>(6)? != 0,
                    locked: row.get::<_, i64>(7)? != 0,
                    rev: row.get(8)?,
                    state_json: row.get(9)?,
                    updated_at: row.get(10)?,
                })
            },
        )?;

        tx.commit()?;
        Ok(saved)
    }

    pub fn append_room_op(&self, op: &AppendRoomOp) -> Result<i64, StoreError> {
        let now = now_ts();
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let current_rev: i64 = tx
            .query_row(
                "SELECT rev FROM rooms WHERE room_code = ?1",
                params![&op.room_code],
                |row| row.get(0),
            )
            .optional()?
            .unwrap_or(0);

        let next_rev = current_rev + 1;

        tx.execute(
            "INSERT INTO rooms (
                room_code, host_id, board_mode, pattern_id, pattern_blob_hash,
                title, require_approval, locked, rev, state_json, updated_at
            ) VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, ?7, ?8, ?9, ?10)
            ON CONFLICT(room_code) DO UPDATE SET
                host_id = CASE WHEN excluded.host_id != '' THEN excluded.host_id ELSE rooms.host_id END,
                board_mode = excluded.board_mode,
                pattern_id = excluded.pattern_id,
                title = excluded.title,
                require_approval = excluded.require_approval,
                locked = excluded.locked,
                rev = excluded.rev,
                state_json = excluded.state_json,
                updated_at = excluded.updated_at",
            params![
                &op.room_code,
                &op.host_id,
                &op.board_mode,
                &op.pattern_id,
                &op.title,
                i64::from(op.require_approval),
                i64::from(op.locked),
                next_rev,
                &op.state_json,
                now
            ],
        )?;

        tx.execute(
            "INSERT INTO room_ops (
                room_code, rev, actor_id, op_type, col, row, color_key, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                &op.room_code,
                next_rev,
                &op.actor_id,
                &op.op_type,
                op.col,
                op.row,
                &op.color_key,
                now
            ],
        )?;

        tx.commit()?;
        Ok(next_rev)
    }

    pub fn list_official_patterns(
        &self,
        include_unpublished: bool,
    ) -> Result<Vec<OfficialPatternDetail>, StoreError> {
        let conn = self.conn.lock().unwrap();
        let sql = if include_unpublished {
            "SELECT p.id, p.name, p.subtitle, p.tag, p.difficulty,
                    p.width, p.height, p.bead_count, p.color_count,
                    p.theme_accent, p.theme_secondary,
                    p.cover_data_url, p.placed_src, p.fused_src,
                    p.blob_hash, b.token, p.palette_json, p.pieces_json,
                    p.status, p.sort_order, p.created_by, p.created_at, p.updated_at
             FROM official_patterns p
             JOIN board_blobs b ON b.blob_hash = p.blob_hash
             ORDER BY p.sort_order ASC, p.updated_at DESC"
        } else {
            "SELECT p.id, p.name, p.subtitle, p.tag, p.difficulty,
                    p.width, p.height, p.bead_count, p.color_count,
                    p.theme_accent, p.theme_secondary,
                    p.cover_data_url, p.placed_src, p.fused_src,
                    p.blob_hash, b.token, p.palette_json, p.pieces_json,
                    p.status, p.sort_order, p.created_by, p.created_at, p.updated_at
             FROM official_patterns p
             JOIN board_blobs b ON b.blob_hash = p.blob_hash
             WHERE p.status = 'published'
             ORDER BY p.sort_order ASC, p.updated_at DESC"
        };
        let mut stmt = conn.prepare(sql)?;
        let rows = stmt.query_map([], map_official_pattern_row)?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }
        Ok(items)
    }

    pub fn get_official_pattern(
        &self,
        id: &str,
        include_unpublished: bool,
    ) -> Result<Option<OfficialPatternDetail>, StoreError> {
        let id = validate_pattern_slug(id)?;
        let conn = self.conn.lock().unwrap();
        let sql = if include_unpublished {
            "SELECT p.id, p.name, p.subtitle, p.tag, p.difficulty,
                    p.width, p.height, p.bead_count, p.color_count,
                    p.theme_accent, p.theme_secondary,
                    p.cover_data_url, p.placed_src, p.fused_src,
                    p.blob_hash, b.token, p.palette_json, p.pieces_json,
                    p.status, p.sort_order, p.created_by, p.created_at, p.updated_at
             FROM official_patterns p
             JOIN board_blobs b ON b.blob_hash = p.blob_hash
             WHERE p.id = ?1"
        } else {
            "SELECT p.id, p.name, p.subtitle, p.tag, p.difficulty,
                    p.width, p.height, p.bead_count, p.color_count,
                    p.theme_accent, p.theme_secondary,
                    p.cover_data_url, p.placed_src, p.fused_src,
                    p.blob_hash, b.token, p.palette_json, p.pieces_json,
                    p.status, p.sort_order, p.created_by, p.created_at, p.updated_at
             FROM official_patterns p
             JOIN board_blobs b ON b.blob_hash = p.blob_hash
             WHERE p.id = ?1 AND p.status = 'published'"
        };
        conn.query_row(sql, params![&id], map_official_pattern_row)
            .optional()
            .map_err(Into::into)
    }

    pub fn create_official_pattern(
        &self,
        input: CreateOfficialPatternInput,
        actor: &str,
    ) -> Result<OfficialPatternDetail, StoreError> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err(StoreError::BadRequest("图纸名称不能为空".into()));
        }
        let name = clean_text(name, 40, "官方精品图纸");
        if !(8..=200).contains(&input.width) || !(8..=200).contains(&input.height) {
            return Err(StoreError::BadRequest(
                "图纸尺寸必须在 8×8 到 200×200 之间".into(),
            ));
        }

        let id = match input.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(raw) => validate_pattern_slug(raw)?,
            None => format!("official-{}", generate_short_code()),
        };

        let subtitle = clean_text(&input.subtitle, 120, "官方精品拼豆图纸");
        let default_tag = format!("官方精品 · {}×{}", input.width, input.height);
        let tag = clean_text(&input.tag, 40, &default_tag);
        let difficulty = clean_text(&input.difficulty, 24, "官方精选");
        let theme_accent = clean_hex_color(&input.theme_accent, "#E85D75");
        let theme_secondary = clean_hex_color(&input.theme_secondary, "#5E8C6A");
        let cover_data_url = clean_media_url(&input.cover_data_url, MAX_COVER_DATA_BYTES)?;
        let placed_src = clean_media_url(&input.placed_src, MAX_COVER_DATA_BYTES)?;
        let fused_src = clean_media_url(&input.fused_src, MAX_COVER_DATA_BYTES)?;
        let status = clean_pattern_status(&input.status);
        let sort_order = input.sort_order.unwrap_or(50).clamp(-9999, 9999);
        let bead_count = input.bead_count.max(0);
        let color_count = input.color_count.max(0);
        let palette = normalize_json_value(input.palette);
        let pieces = normalize_json_array(input.pieces);
        let palette_json = serde_json::to_string(&palette).unwrap_or_else(|_| "[]".into());
        let pieces_json = serde_json::to_string(&pieces).unwrap_or_else(|_| "[]".into());
        let created_by = clean_text(actor, 64, "admin");

        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let exists: Option<i64> = tx
            .query_row(
                "SELECT 1 FROM official_patterns WHERE id = ?1",
                params![&id],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_some() {
            return Err(StoreError::Conflict(format!(
                "图纸 ID「{id}」已存在，请换一个 ID 或直接编辑已有图纸"
            )));
        }

        let (blob_hash, _) = upsert_blob_conn(&tx, &input.token)?;
        let now = now_ts();

        tx.execute(
            "INSERT INTO official_patterns (
                id, name, subtitle, tag, difficulty,
                width, height, bead_count, color_count,
                theme_accent, theme_secondary,
                cover_data_url, placed_src, fused_src,
                blob_hash, palette_json, pieces_json,
                status, sort_order, created_by, created_at, updated_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5,
                ?6, ?7, ?8, ?9,
                ?10, ?11,
                ?12, ?13, ?14,
                ?15, ?16, ?17,
                ?18, ?19, ?20, ?21, ?22
            )",
            params![
                &id,
                &name,
                &subtitle,
                &tag,
                &difficulty,
                input.width,
                input.height,
                bead_count,
                color_count,
                &theme_accent,
                &theme_secondary,
                &cover_data_url,
                &placed_src,
                &fused_src,
                &blob_hash,
                &palette_json,
                &pieces_json,
                &status,
                sort_order,
                &created_by,
                now,
                now,
            ],
        )?;
        tx.commit()?;

        Ok(OfficialPatternDetail {
            summary: OfficialPatternSummary {
                id,
                name,
                subtitle,
                tag,
                difficulty,
                width: input.width,
                height: input.height,
                bead_count,
                color_count,
                theme: PatternTheme {
                    accent: theme_accent,
                    secondary: theme_secondary,
                },
                cover_data_url,
                placed_src,
                fused_src,
                blob_hash,
                status,
                sort_order,
                created_by,
                created_at: now,
                updated_at: now,
            },
            token: input.token,
            palette,
            pieces,
        })
    }

    pub fn update_official_pattern(
        &self,
        id: &str,
        input: UpdateOfficialPatternInput,
    ) -> Result<OfficialPatternDetail, StoreError> {
        let id = validate_pattern_slug(id)?;
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let existing = tx
            .query_row(
                "SELECT p.id, p.name, p.subtitle, p.tag, p.difficulty,
                        p.width, p.height, p.bead_count, p.color_count,
                        p.theme_accent, p.theme_secondary,
                        p.cover_data_url, p.placed_src, p.fused_src,
                        p.blob_hash, b.token, p.palette_json, p.pieces_json,
                        p.status, p.sort_order, p.created_by, p.created_at, p.updated_at
                 FROM official_patterns p
                 JOIN board_blobs b ON b.blob_hash = p.blob_hash
                 WHERE p.id = ?1",
                params![&id],
                map_official_pattern_row,
            )
            .optional()?
            .ok_or_else(|| StoreError::NotFound(format!("未找到官方图纸「{id}」")))?;

        let name = match input.name {
            Some(v) if !v.trim().is_empty() => clean_text(&v, 40, &existing.summary.name),
            Some(_) => return Err(StoreError::BadRequest("图纸名称不能为空".into())),
            None => existing.summary.name,
        };
        let subtitle = match input.subtitle {
            Some(v) => clean_text(&v, 120, ""),
            None => existing.summary.subtitle,
        };
        let tag = match input.tag {
            Some(v) => clean_text(&v, 40, ""),
            None => existing.summary.tag,
        };
        let difficulty = match input.difficulty {
            Some(v) => clean_text(&v, 24, "官方精选"),
            None => existing.summary.difficulty,
        };
        let width = input.width.unwrap_or(existing.summary.width);
        let height = input.height.unwrap_or(existing.summary.height);
        if !(8..=200).contains(&width) || !(8..=200).contains(&height) {
            return Err(StoreError::BadRequest(
                "图纸尺寸必须在 8×8 到 200×200 之间".into(),
            ));
        }
        let bead_count = input.bead_count.unwrap_or(existing.summary.bead_count).max(0);
        let color_count = input
            .color_count
            .unwrap_or(existing.summary.color_count)
            .max(0);
        let theme_accent = match input.theme_accent {
            Some(v) => clean_hex_color(&v, &existing.summary.theme.accent),
            None => existing.summary.theme.accent,
        };
        let theme_secondary = match input.theme_secondary {
            Some(v) => clean_hex_color(&v, &existing.summary.theme.secondary),
            None => existing.summary.theme.secondary,
        };
        let cover_data_url = match input.cover_data_url {
            Some(v) => clean_media_url(&v, MAX_COVER_DATA_BYTES)?,
            None => existing.summary.cover_data_url,
        };
        let placed_src = match input.placed_src {
            Some(v) => clean_media_url(&v, MAX_COVER_DATA_BYTES)?,
            None => existing.summary.placed_src,
        };
        let fused_src = match input.fused_src {
            Some(v) => clean_media_url(&v, MAX_COVER_DATA_BYTES)?,
            None => existing.summary.fused_src,
        };
        let (blob_hash, token) = match input.token {
            Some(t) => {
                let (hash, _) = upsert_blob_conn(&tx, &t)?;
                (hash, t)
            }
            None => (existing.summary.blob_hash, existing.token),
        };
        let palette = match input.palette {
            Some(v) => normalize_json_value(v),
            None => existing.palette,
        };
        let pieces = match input.pieces {
            Some(v) => normalize_json_array(v),
            None => existing.pieces,
        };
        let palette_json = serde_json::to_string(&palette).unwrap_or_else(|_| "[]".into());
        let pieces_json = serde_json::to_string(&pieces).unwrap_or_else(|_| "[]".into());
        let status = match input.status {
            Some(v) => clean_pattern_status(&v),
            None => existing.summary.status,
        };
        let sort_order = input
            .sort_order
            .unwrap_or(existing.summary.sort_order)
            .clamp(-9999, 9999);
        let now = now_ts();

        tx.execute(
            "UPDATE official_patterns SET
                name = ?2, subtitle = ?3, tag = ?4, difficulty = ?5,
                width = ?6, height = ?7, bead_count = ?8, color_count = ?9,
                theme_accent = ?10, theme_secondary = ?11,
                cover_data_url = ?12, placed_src = ?13, fused_src = ?14,
                blob_hash = ?15, palette_json = ?16, pieces_json = ?17,
                status = ?18, sort_order = ?19, updated_at = ?20
             WHERE id = ?1",
            params![
                &id,
                &name,
                &subtitle,
                &tag,
                &difficulty,
                width,
                height,
                bead_count,
                color_count,
                &theme_accent,
                &theme_secondary,
                &cover_data_url,
                &placed_src,
                &fused_src,
                &blob_hash,
                &palette_json,
                &pieces_json,
                &status,
                sort_order,
                now,
            ],
        )?;
        tx.commit()?;

        Ok(OfficialPatternDetail {
            summary: OfficialPatternSummary {
                id,
                name,
                subtitle,
                tag,
                difficulty,
                width,
                height,
                bead_count,
                color_count,
                theme: PatternTheme {
                    accent: theme_accent,
                    secondary: theme_secondary,
                },
                cover_data_url,
                placed_src,
                fused_src,
                blob_hash,
                status,
                sort_order,
                created_by: existing.summary.created_by,
                created_at: existing.summary.created_at,
                updated_at: now,
            },
            token,
            palette,
            pieces,
        })
    }

    pub fn delete_official_pattern(&self, id: &str) -> Result<bool, StoreError> {
        let id = validate_pattern_slug(id)?;
        let conn = self.conn.lock().unwrap();
        let affected = conn.execute("DELETE FROM official_patterns WHERE id = ?1", params![&id])?;
        Ok(affected > 0)
    }

    #[cfg(test)]
    pub fn blob_count(&self) -> Result<i64, StoreError> {
        let conn = self.conn.lock().unwrap();
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM board_blobs", [], |r| r.get(0))?;
        Ok(count)
    }
}

fn upsert_blob_conn(conn: &Connection, token: &str) -> Result<(String, usize), StoreError> {
    validate_bead_token(token)?;
    let bytes = token.len();
    let hash = sha256_hex(token.as_bytes());
    let now = now_ts();
    conn.execute(
        "INSERT OR IGNORE INTO board_blobs (blob_hash, token, bytes, created_at)
         VALUES (?1, ?2, ?3, ?4)",
        params![&hash, token, bytes as i64, now],
    )?;
    Ok((hash, bytes))
}

pub fn validate_bead_token(token: &str) -> Result<(), StoreError> {
    if !token.starts_with("DDB1:") || token.len() <= 5 {
        return Err(StoreError::BadRequest(
            "作品口令格式无效，必须以 DDB1: 开头".into(),
        ));
    }
    if token.len() > MAX_TOKEN_BYTES {
        return Err(StoreError::BadRequest(format!(
            "作品数据超出大小限制（最大 {} 字节）",
            MAX_TOKEN_BYTES
        )));
    }
    Ok(())
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn generate_short_code() -> String {
    let raw = Uuid::new_v4();
    let bytes = raw.as_bytes();
    let mut code = String::with_capacity(SHORT_CODE_LEN);
    for &b in &bytes[..SHORT_CODE_LEN] {
        let idx = (b as usize) % SHORT_CODE_ALPHABET.len();
        code.push(SHORT_CODE_ALPHABET[idx] as char);
    }
    code
}

fn now_ts() -> i64 {
    Utc::now().timestamp()
}

fn clean_text(raw: &str, max_chars: usize, fallback: &str) -> String {
    let trimmed: String = raw.trim().chars().take(max_chars).collect();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed
    }
}

fn clean_opt_text(raw: Option<&str>, max_chars: usize) -> Option<String> {
    raw.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(max_chars).collect())
}

fn clean_mode(raw: &str) -> String {
    match raw.trim() {
        "official" | "free" | "photo" | "coop" => raw.trim().to_string(),
        _ => "free".to_string(),
    }
}

fn normalize_contributors(value: Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.into_iter().take(16).collect()),
        _ => Value::Array(Vec::new()),
    }
}

fn validate_id(id: &str, field: &str) -> Result<String, StoreError> {
    let trimmed = id.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b':')
    {
        return Err(StoreError::BadRequest(format!("{field} 参数格式无效")));
    }
    Ok(trimmed.to_string())
}

fn validate_pattern_slug(raw: &str) -> Result<String, StoreError> {
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.len() < 2
        || trimmed.len() > 64
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
    {
        return Err(StoreError::BadRequest(
            "图纸 ID 需为 2-64 位小写字母、数字、短横线或下划线".into(),
        ));
    }
    Ok(trimmed)
}

fn clean_pattern_status(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "draft" => "draft".to_string(),
        "archived" => "archived".to_string(),
        _ => "published".to_string(),
    }
}

fn clean_hex_color(raw: &str, fallback: &str) -> String {
    let trimmed = raw.trim();
    let ok = (trimmed.len() == 4 || trimmed.len() == 7)
        && trimmed.starts_with('#')
        && trimmed[1..].bytes().all(|b| b.is_ascii_hexdigit());
    if ok {
        trimmed.to_string()
    } else {
        fallback.to_string()
    }
}

fn clean_media_url(raw: &str, max_bytes: usize) -> Result<String, StoreError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.len() > max_bytes {
        return Err(StoreError::BadRequest(format!(
            "封面图数据超出限制（最大 {} KB）",
            max_bytes / 1024
        )));
    }
    let allowed = trimmed.starts_with("data:image/")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("http://")
        || trimmed.starts_with("./")
        || trimmed.starts_with('/');
    if !allowed {
        return Err(StoreError::BadRequest(
            "封面图仅支持 data:image/*、http(s):// 或站内相对路径".into(),
        ));
    }
    Ok(trimmed.to_string())
}

fn normalize_json_value(value: Value) -> Value {
    match value {
        Value::Null => Value::Array(Vec::new()),
        other => other,
    }
}

fn normalize_json_array(value: Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items),
        _ => Value::Array(Vec::new()),
    }
}

fn map_official_pattern_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<OfficialPatternDetail> {
    let palette_raw: String = row.get(16)?;
    let pieces_raw: String = row.get(17)?;
    let palette = serde_json::from_str(&palette_raw).unwrap_or(Value::Array(Vec::new()));
    let pieces = serde_json::from_str(&pieces_raw).unwrap_or(Value::Array(Vec::new()));
    Ok(OfficialPatternDetail {
        summary: OfficialPatternSummary {
            id: row.get(0)?,
            name: row.get(1)?,
            subtitle: row.get(2)?,
            tag: row.get(3)?,
            difficulty: row.get(4)?,
            width: row.get(5)?,
            height: row.get(6)?,
            bead_count: row.get(7)?,
            color_count: row.get(8)?,
            theme: PatternTheme {
                accent: row.get(9)?,
                secondary: row.get(10)?,
            },
            cover_data_url: row.get(11)?,
            placed_src: row.get(12)?,
            fused_src: row.get(13)?,
            blob_hash: row.get(14)?,
            status: row.get(18)?,
            sort_order: row.get(19)?,
            created_by: row.get(20)?,
            created_at: row.get(21)?,
            updated_at: row.get(22)?,
        },
        token: row.get(15)?,
        palette,
        pieces,
    })
}
