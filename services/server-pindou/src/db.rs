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

            CREATE INDEX IF NOT EXISTS idx_shares_owner ON shares(owner_user_id);
            CREATE INDEX IF NOT EXISTS idx_user_drafts_updated ON user_drafts(user_id, updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_user_collection_refs_user ON user_collection_refs(user_id, deleted_at, pinned_at DESC);
            CREATE INDEX IF NOT EXISTS idx_room_ops_room ON room_ops(room_code, rev);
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
