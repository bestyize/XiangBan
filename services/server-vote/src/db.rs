use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::{collections::HashMap, path::Path, sync::Mutex};
use uuid::Uuid;

pub struct VoteStore {
    conn: Mutex<Connection>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PollRules {
    pub blind_until_vote: bool,
    pub editable: bool,
    pub anonymous: bool,
    pub allow_custom_option: bool,
    pub require_auth: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PollSummary {
    pub id: String,
    pub issue_no: Option<String>,
    pub pinned: bool,
    pub source: String,
    pub author: String,
    #[serde(rename = "type")]
    pub poll_type: String,
    pub max_select: i64,
    pub status: String,
    pub closes_at: Option<i64>,
    pub created_at: i64,
    pub title: String,
    pub desc: String,
    pub rules: PollRules,
    pub option_count: usize,
    pub total_votes: i64,
    pub comment_count: i64,
    pub likes: i64,
    pub liked: bool,
    pub user_voted: bool,
    pub pk_ratio: Option<[f64; 2]>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PollOptionOut {
    pub id: String,
    pub label: String,
    pub votes: Option<i64>,
    pub avg: Option<f64>,
    pub rating_count: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentOut {
    pub id: String,
    pub author: String,
    pub quote: Option<String>,
    pub text: String,
    pub likes: i64,
    pub liked: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PollDetail {
    pub id: String,
    pub issue_no: Option<String>,
    pub pinned: bool,
    pub source: String,
    pub author: String,
    #[serde(rename = "type")]
    pub poll_type: String,
    pub max_select: i64,
    pub status: String,
    pub closes_at: Option<i64>,
    pub created_at: i64,
    pub title: String,
    pub desc: String,
    pub rules: PollRules,
    pub total_votes: i64,
    pub likes: i64,
    pub liked: bool,
    pub user_voted: bool,
    pub user_vote: Value,
    pub changed_count: i64,
    pub results_visible: bool,
    pub options: Vec<PollOptionOut>,
    pub comments: Vec<CommentOut>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposalOut {
    pub id: String,
    pub title: String,
    pub desc: String,
    pub author: String,
    pub votes: i64,
    pub upvoted: bool,
    pub created_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePollInput {
    #[serde(rename = "type")]
    pub poll_type: String,
    pub title: String,
    #[serde(default)]
    pub desc: String,
    #[serde(default = "default_deadline_hours")]
    pub deadline_hours: i64,
    #[serde(default = "default_max_select")]
    pub max_select: i64,
    pub options: Vec<String>,
    pub rules: PollRules,
}

fn default_deadline_hours() -> i64 {
    24
}

fn default_max_select() -> i64 {
    3
}

#[derive(Debug)]
pub enum StoreError {
    BadRequest(String),
    Unauthorized(String),
    Forbidden(String),
    NotFound(String),
    Internal(String),
}

impl From<rusqlite::Error> for StoreError {
    fn from(value: rusqlite::Error) -> Self {
        Self::Internal(format!("数据库错误: {value}"))
    }
}

struct PollRow {
    id: String,
    issue_no: Option<String>,
    pinned: bool,
    source: String,
    author: String,
    poll_type: String,
    max_select: i64,
    raw_status: String,
    closes_at: Option<i64>,
    created_at: i64,
    title: String,
    desc: String,
    rules: PollRules,
    base_total_votes: i64,
    base_likes: i64,
}

impl PollRow {
    fn effective_status(&self, now: i64) -> String {
        if self.raw_status == "closed" {
            return "closed".to_string();
        }
        if let Some(close) = self.closes_at {
            if close <= now {
                return "closed".to_string();
            }
        }
        "open".to_string()
    }
}

struct OptionRow {
    id: String,
    label: String,
    base_votes: i64,
    base_rating_sum: f64,
    base_rating_count: i64,
}

impl VoteStore {
    pub fn open(db_path: &Path) -> Result<Self, StoreError> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| StoreError::Internal(format!("创建数据目录失败: {e}")))?;
        }
        let conn = Connection::open(db_path)?;
        let store = Self {
            conn: Mutex::new(conn),
        };
        store.init(|conn| conn.execute_batch(include_str!("launch.sql")))?;
        Ok(store)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, StoreError> {
        let conn = Connection::open_in_memory()?;
        let store = Self {
            conn: Mutex::new(conn),
        };
        store.init(seed_initial_data)?;
        Ok(store)
    }

    fn init(&self, seed: fn(&Connection) -> rusqlite::Result<()>) -> Result<(), StoreError> {
        let mut conn = self.conn.lock().unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;

             CREATE TABLE IF NOT EXISTS polls (
                 id TEXT PRIMARY KEY,
                 issue_no TEXT,
                 pinned INTEGER NOT NULL DEFAULT 0,
                 source TEXT NOT NULL,
                 author TEXT NOT NULL,
                 author_uid TEXT,
                 poll_type TEXT NOT NULL,
                 max_select INTEGER NOT NULL DEFAULT 1,
                 status TEXT NOT NULL DEFAULT 'open',
                 closes_at INTEGER,
                 created_at INTEGER NOT NULL,
                 title TEXT NOT NULL,
                 description TEXT NOT NULL DEFAULT '',
                 blind_until_vote INTEGER NOT NULL DEFAULT 0,
                 editable INTEGER NOT NULL DEFAULT 1,
                 anonymous INTEGER NOT NULL DEFAULT 0,
                 allow_custom_option INTEGER NOT NULL DEFAULT 0,
                 require_auth INTEGER NOT NULL DEFAULT 0,
                 base_total_votes INTEGER NOT NULL DEFAULT 0,
                 base_likes INTEGER NOT NULL DEFAULT 0
             );

             CREATE TABLE IF NOT EXISTS daily_editions (
                 day TEXT PRIMARY KEY,
                 poll_id TEXT NOT NULL UNIQUE REFERENCES polls(id)
             );

             CREATE TABLE IF NOT EXISTS poll_options (
                 id TEXT PRIMARY KEY,
                 poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
                 sort_order INTEGER NOT NULL,
                 label TEXT NOT NULL,
                 base_votes INTEGER NOT NULL DEFAULT 0,
                 base_rating_sum REAL NOT NULL DEFAULT 0,
                 base_rating_count INTEGER NOT NULL DEFAULT 0
             );

             CREATE INDEX IF NOT EXISTS idx_poll_options_poll ON poll_options(poll_id, sort_order);

             CREATE TABLE IF NOT EXISTS poll_votes (
                 poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
                 voter_key TEXT NOT NULL,
                 choice_json TEXT NOT NULL,
                 changed_count INTEGER NOT NULL DEFAULT 0,
                 updated_at INTEGER NOT NULL,
                 PRIMARY KEY (poll_id, voter_key)
             );

             CREATE TABLE IF NOT EXISTS poll_likes (
                 poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
                 voter_key TEXT NOT NULL,
                 created_at INTEGER NOT NULL,
                 PRIMARY KEY (poll_id, voter_key)
             );

             CREATE TABLE IF NOT EXISTS comments (
                 id TEXT PRIMARY KEY,
                 poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
                 author TEXT NOT NULL,
                 author_uid TEXT,
                 quote TEXT,
                 text TEXT NOT NULL,
                 base_likes INTEGER NOT NULL DEFAULT 0,
                 created_at INTEGER NOT NULL
             );

             CREATE INDEX IF NOT EXISTS idx_comments_poll ON comments(poll_id, created_at DESC);

             CREATE TABLE IF NOT EXISTS comment_likes (
                 comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
                 voter_key TEXT NOT NULL,
                 created_at INTEGER NOT NULL,
                 PRIMARY KEY (comment_id, voter_key)
             );

             CREATE TABLE IF NOT EXISTS proposals (
                 id TEXT PRIMARY KEY,
                 title TEXT NOT NULL,
                 description TEXT NOT NULL DEFAULT '',
                 author TEXT NOT NULL,
                 author_uid TEXT,
                 base_votes INTEGER NOT NULL DEFAULT 0,
                 created_at INTEGER NOT NULL
             );

             CREATE TABLE IF NOT EXISTS proposal_upvotes (
                 proposal_id TEXT NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
                 voter_key TEXT NOT NULL,
                 created_at INTEGER NOT NULL,
                 PRIMARY KEY (proposal_id, voter_key)
             );",
        )?;

        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let count: i64 = tx.query_row("SELECT COUNT(*) FROM polls", [], |r| r.get(0))?;
        if count == 0 {
            seed(&tx)?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_polls(
        &self,
        voter_key: &str,
        view: &str,
        query: &str,
        sort: &str,
    ) -> Result<Vec<PollSummary>, StoreError> {
        let conn = self.conn.lock().unwrap();
        let now = Utc::now().timestamp();
        let polls = load_all_polls(&conn)?;
        let q = query.trim().to_lowercase();
        let mut items = Vec::new();

        for p in polls {
            if view == "official" && p.source != "official" {
                continue;
            }
            if view == "community" && p.source != "community" {
                continue;
            }
            if !q.is_empty() {
                let hay = format!(
                    "{} {} {} {}",
                    p.issue_no.as_deref().unwrap_or(""),
                    p.title,
                    p.desc,
                    p.author
                )
                .to_lowercase();
                if !hay.contains(&q) {
                    continue;
                }
            }

            let user_voted: bool = conn
                .query_row(
                    "SELECT 1 FROM poll_votes WHERE poll_id = ?1 AND voter_key = ?2",
                    params![&p.id, voter_key],
                    |_| Ok(true),
                )
                .optional()?
                .unwrap_or(false);

            if view == "voted" && !user_voted {
                continue;
            }

            let status = p.effective_status(now);
            let real_votes: i64 = conn.query_row(
                "SELECT COUNT(*) FROM poll_votes WHERE poll_id = ?1",
                params![&p.id],
                |r| r.get(0),
            )?;
            let total_votes = p.base_total_votes + real_votes;

            let comment_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM comments WHERE poll_id = ?1",
                params![&p.id],
                |r| r.get(0),
            )?;
            let real_likes: i64 = conn.query_row(
                "SELECT COUNT(*) FROM poll_likes WHERE poll_id = ?1",
                params![&p.id],
                |r| r.get(0),
            )?;
            let liked: bool = conn
                .query_row(
                    "SELECT 1 FROM poll_likes WHERE poll_id = ?1 AND voter_key = ?2",
                    params![&p.id, voter_key],
                    |_| Ok(true),
                )
                .optional()?
                .unwrap_or(false);

            let options = load_options(&conn, &p.id)?;
            let option_count = options.len();

            let visible = status == "closed" || !p.rules.blind_until_vote || user_voted;
            let pk_ratio = if p.poll_type == "pk" && visible && total_votes > 0 && options.len() >= 2 {
                let tallies = tally_option_votes(&conn, &p.id, &p.poll_type, &options)?;
                let va = tallies.get(&options[0].id).map(|t| t.votes).unwrap_or(0);
                let vb = tallies.get(&options[1].id).map(|t| t.votes).unwrap_or(0);
                let sum = (va + vb).max(1) as f64;
                let pa = ((va as f64 / sum) * 1000.0).round() / 10.0;
                let pb = ((100.0 - pa) * 10.0).round() / 10.0;
                Some([pa, pb])
            } else {
                None
            };

            items.push(PollSummary {
                id: p.id,
                issue_no: p.issue_no,
                pinned: p.pinned,
                source: p.source,
                author: p.author,
                poll_type: p.poll_type,
                max_select: p.max_select,
                status,
                closes_at: p.closes_at,
                created_at: p.created_at,
                title: p.title,
                desc: p.desc,
                rules: p.rules,
                option_count,
                total_votes,
                comment_count,
                likes: p.base_likes + real_likes,
                liked,
                user_voted,
                pk_ratio,
            });
        }

        match sort {
            "hot" => items.sort_by(|a, b| b.total_votes.cmp(&a.total_votes)),
            "discussed" => items.sort_by(|a, b| {
                b.comment_count
                    .cmp(&a.comment_count)
                    .then(b.total_votes.cmp(&a.total_votes))
            }),
            "closing" => items.sort_by(|a, b| {
                let ka = closing_sort_key(a);
                let kb = closing_sort_key(b);
                ka.cmp(&kb)
            }),
            _ => items.sort_by(|a, b| {
                b.pinned
                    .cmp(&a.pinned)
                    .then(b.created_at.cmp(&a.created_at))
            }),
        }

        Ok(items)
    }

    pub fn get_poll_detail(
        &self,
        poll_id: &str,
        voter_key: &str,
        comment_sort: &str,
    ) -> Result<PollDetail, StoreError> {
        let conn = self.conn.lock().unwrap();
        build_poll_detail(&conn, poll_id, voter_key, comment_sort)
    }

    pub fn create_poll(
        &self,
        input: CreatePollInput,
        author: &str,
        author_uid: Option<Uuid>,
        voter_key: &str,
    ) -> Result<PollDetail, StoreError> {
        let poll_type = input.poll_type.trim();
        if !["single", "pk", "multi", "rating"].contains(&poll_type) {
            return Err(StoreError::BadRequest("不支持的投票题型".into()));
        }
        let title = input.title.trim();
        if title.chars().count() < 4 || title.chars().count() > 80 {
            return Err(StoreError::BadRequest("议题标题需在 4–80 字之间".into()));
        }
        let desc: String = input.desc.trim().chars().take(240).collect();

        let cleaned_opts: Vec<String> = input
            .options
            .into_iter()
            .map(|s| s.trim().chars().take(36).collect::<String>())
            .filter(|s| !s.is_empty())
            .collect();

        if poll_type == "pk" {
            if cleaned_opts.len() != 2 {
                return Err(StoreError::BadRequest("二元 PK 必须填写 2 个对立立场".into()));
            }
        } else if !(2..=6).contains(&cleaned_opts.len()) {
            return Err(StoreError::BadRequest("请提供 2–6 个精炼选项".into()));
        }

        let hours = match input.deadline_hours {
            24 | 72 | 168 => input.deadline_hours,
            other if (1..=720).contains(&other) => other,
            _ => 24,
        };
        let max_select = if poll_type == "multi" {
            input.max_select.clamp(2, cleaned_opts.len() as i64)
        } else {
            1
        };

        let now = Utc::now().timestamp();
        let closes_at = now + hours * 3600;
        let poll_id = format!("p-{}", &Uuid::new_v4().simple().to_string()[..10]);
        let allow_custom = poll_type == "single" && input.rules.allow_custom_option;

        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO polls (
                id, issue_no, pinned, source, author, author_uid, poll_type, max_select,
                status, closes_at, created_at, title, description,
                blind_until_vote, editable, anonymous, allow_custom_option, require_auth,
                base_total_votes, base_likes
             ) VALUES (
                ?1, NULL, 0, 'community', ?2, ?3, ?4, ?5,
                'open', ?6, ?7, ?8, ?9,
                ?10, ?11, ?12, ?13, ?14,
                0, 0
             )",
            params![
                &poll_id,
                author,
                author_uid.map(|u| u.to_string()),
                poll_type,
                max_select,
                closes_at,
                now,
                title,
                desc,
                i64::from(input.rules.blind_until_vote),
                i64::from(input.rules.editable),
                i64::from(input.rules.anonymous),
                i64::from(allow_custom),
                i64::from(input.rules.require_auth),
            ],
        )?;

        for (idx, label) in cleaned_opts.into_iter().enumerate() {
            let opt_id = format!("o{idx}_{}", &Uuid::new_v4().simple().to_string()[..6]);
            conn.execute(
                "INSERT INTO poll_options (id, poll_id, sort_order, label) VALUES (?1, ?2, ?3, ?4)",
                params![opt_id, &poll_id, idx as i64, label],
            )?;
        }

        build_poll_detail(&conn, &poll_id, voter_key, "likes")
    }

    pub fn cast_vote(
        &self,
        poll_id: &str,
        voter_key: &str,
        is_logged_in: bool,
        choice: Value,
        comment_sort: &str,
    ) -> Result<PollDetail, StoreError> {
        let conn = self.conn.lock().unwrap();
        let now = Utc::now().timestamp();
        let poll = load_poll(&conn, poll_id)?
            .ok_or_else(|| StoreError::NotFound("投票不存在".into()))?;
        if poll.effective_status(now) != "open" {
            return Err(StoreError::Forbidden("该投票已结票归档".into()));
        }
        if poll.rules.require_auth && !is_logged_in {
            return Err(StoreError::Unauthorized(
                "该投票已开启相伴账号防刷，请先登录相伴账号".into(),
            ));
        }

        let options = load_options(&conn, poll_id)?;
        let valid_ids: std::collections::HashSet<&str> =
            options.iter().map(|o| o.id.as_str()).collect();
        let normalized = validate_choice(&poll.poll_type, poll.max_select, &valid_ids, choice)?;
        let choice_json = serde_json::to_string(&normalized)
            .map_err(|e| StoreError::Internal(format!("序列化投票选择失败: {e}")))?;

        let existing: Option<(String, i64)> = conn
            .query_row(
                "SELECT choice_json, changed_count FROM poll_votes WHERE poll_id = ?1 AND voter_key = ?2",
                params![poll_id, voter_key],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;

        match existing {
            Some((prev_json, prev_changed)) => {
                if !poll.rules.editable {
                    return Err(StoreError::Forbidden("该投票不支持改票".into()));
                }
                let next_changed = if prev_json != choice_json {
                    prev_changed + 1
                } else {
                    prev_changed
                };
                conn.execute(
                    "UPDATE poll_votes SET choice_json = ?1, changed_count = ?2, updated_at = ?3
                     WHERE poll_id = ?4 AND voter_key = ?5",
                    params![choice_json, next_changed, now, poll_id, voter_key],
                )?;
            }
            None => {
                conn.execute(
                    "INSERT INTO poll_votes (poll_id, voter_key, choice_json, changed_count, updated_at)
                     VALUES (?1, ?2, ?3, 0, ?4)",
                    params![poll_id, voter_key, choice_json, now],
                )?;
            }
        }

        build_poll_detail(&conn, poll_id, voter_key, comment_sort)
    }

    pub fn add_custom_option(
        &self,
        poll_id: &str,
        voter_key: &str,
        is_logged_in: bool,
        label: &str,
        comment_sort: &str,
    ) -> Result<PollDetail, StoreError> {
        let label = label.trim();
        if label.chars().count() < 2 || label.chars().count() > 28 {
            return Err(StoreError::BadRequest("补充选项需在 2–28 字之间".into()));
        }

        let conn = self.conn.lock().unwrap();
        let now = Utc::now().timestamp();
        let poll = load_poll(&conn, poll_id)?
            .ok_or_else(|| StoreError::NotFound("投票不存在".into()))?;
        if poll.effective_status(now) != "open" {
            return Err(StoreError::Forbidden("该投票已结票归档".into()));
        }
        if poll.poll_type != "single" || !poll.rules.allow_custom_option {
            return Err(StoreError::Forbidden("该投票不支持补充选项".into()));
        }
        if poll.rules.require_auth && !is_logged_in {
            return Err(StoreError::Unauthorized(
                "该投票已开启相伴账号防刷，请先登录相伴账号".into(),
            ));
        }

        let existing_vote: Option<(String, i64)> = conn
            .query_row(
                "SELECT choice_json, changed_count FROM poll_votes WHERE poll_id = ?1 AND voter_key = ?2",
                params![poll_id, voter_key],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if existing_vote.is_some() && !poll.rules.editable {
            return Err(StoreError::Forbidden("你已投票且该议题不支持改票".into()));
        }

        let options = load_options(&conn, poll_id)?;
        if options.len() >= 6 {
            return Err(StoreError::BadRequest("最多支持 6 个选项".into()));
        }
        if options
            .iter()
            .any(|o| o.label.eq_ignore_ascii_case(label) || o.label == label)
        {
            return Err(StoreError::BadRequest("已存在相同选项".into()));
        }

        let new_id = format!("cust_{}", &Uuid::new_v4().simple().to_string()[..8]);
        conn.execute(
            "INSERT INTO poll_options (id, poll_id, sort_order, label) VALUES (?1, ?2, ?3, ?4)",
            params![&new_id, poll_id, options.len() as i64, label],
        )?;

        let choice_json = serde_json::to_string(&Value::String(new_id)).unwrap();
        match existing_vote {
            Some((_, prev_changed)) => {
                conn.execute(
                    "UPDATE poll_votes SET choice_json = ?1, changed_count = ?2, updated_at = ?3
                     WHERE poll_id = ?4 AND voter_key = ?5",
                    params![choice_json, prev_changed + 1, now, poll_id, voter_key],
                )?;
            }
            None => {
                conn.execute(
                    "INSERT INTO poll_votes (poll_id, voter_key, choice_json, changed_count, updated_at)
                     VALUES (?1, ?2, ?3, 0, ?4)",
                    params![poll_id, voter_key, choice_json, now],
                )?;
            }
        }

        build_poll_detail(&conn, poll_id, voter_key, comment_sort)
    }

    pub fn toggle_poll_like(&self, poll_id: &str, voter_key: &str) -> Result<(i64, bool), StoreError> {
        let conn = self.conn.lock().unwrap();
        let poll = load_poll(&conn, poll_id)?
            .ok_or_else(|| StoreError::NotFound("投票不存在".into()))?;
        let exists: bool = conn
            .query_row(
                "SELECT 1 FROM poll_likes WHERE poll_id = ?1 AND voter_key = ?2",
                params![poll_id, voter_key],
                |_| Ok(true),
            )
            .optional()?
            .unwrap_or(false);

        let liked = if exists {
            conn.execute(
                "DELETE FROM poll_likes WHERE poll_id = ?1 AND voter_key = ?2",
                params![poll_id, voter_key],
            )?;
            false
        } else {
            conn.execute(
                "INSERT INTO poll_likes (poll_id, voter_key, created_at) VALUES (?1, ?2, ?3)",
                params![poll_id, voter_key, Utc::now().timestamp()],
            )?;
            true
        };

        let real_likes: i64 = conn.query_row(
            "SELECT COUNT(*) FROM poll_likes WHERE poll_id = ?1",
            params![poll_id],
            |r| r.get(0),
        )?;
        Ok((poll.base_likes + real_likes, liked))
    }

    pub fn add_comment(
        &self,
        poll_id: &str,
        author: &str,
        author_uid: Option<Uuid>,
        quote: Option<String>,
        text: &str,
    ) -> Result<CommentOut, StoreError> {
        let text = text.trim();
        if text.chars().count() < 2 || text.chars().count() > 500 {
            return Err(StoreError::BadRequest("评论内容需在 2–500 字之间".into()));
        }
        let quote = quote
            .map(|q| q.trim().chars().take(120).collect::<String>())
            .filter(|q| !q.is_empty());

        let conn = self.conn.lock().unwrap();
        let poll = load_poll(&conn, poll_id)?
            .ok_or_else(|| StoreError::NotFound("投票不存在".into()))?;
        let final_author = if poll.rules.anonymous {
            "匿名参与".to_string()
        } else {
            author.to_string()
        };
        let now = Utc::now().timestamp();
        let id = format!("c-{}", &Uuid::new_v4().simple().to_string()[..10]);
        conn.execute(
            "INSERT INTO comments (id, poll_id, author, author_uid, quote, text, base_likes, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7)",
            params![
                &id,
                poll_id,
                &final_author,
                author_uid.map(|u| u.to_string()),
                &quote,
                text,
                now
            ],
        )?;

        Ok(CommentOut {
            id,
            author: final_author,
            quote,
            text: text.to_string(),
            likes: 0,
            liked: false,
            created_at: now,
        })
    }

    pub fn toggle_comment_like(
        &self,
        comment_id: &str,
        voter_key: &str,
    ) -> Result<(i64, bool), StoreError> {
        let conn = self.conn.lock().unwrap();
        let base_likes: i64 = conn
            .query_row(
                "SELECT base_likes FROM comments WHERE id = ?1",
                params![comment_id],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| StoreError::NotFound("评论不存在".into()))?;

        let exists: bool = conn
            .query_row(
                "SELECT 1 FROM comment_likes WHERE comment_id = ?1 AND voter_key = ?2",
                params![comment_id, voter_key],
                |_| Ok(true),
            )
            .optional()?
            .unwrap_or(false);

        let liked = if exists {
            conn.execute(
                "DELETE FROM comment_likes WHERE comment_id = ?1 AND voter_key = ?2",
                params![comment_id, voter_key],
            )?;
            false
        } else {
            conn.execute(
                "INSERT INTO comment_likes (comment_id, voter_key, created_at) VALUES (?1, ?2, ?3)",
                params![comment_id, voter_key, Utc::now().timestamp()],
            )?;
            true
        };

        let real_likes: i64 = conn.query_row(
            "SELECT COUNT(*) FROM comment_likes WHERE comment_id = ?1",
            params![comment_id],
            |r| r.get(0),
        )?;
        Ok((base_likes + real_likes, liked))
    }

    pub fn list_proposals(&self, voter_key: &str) -> Result<Vec<ProposalOut>, StoreError> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT p.id, p.title, p.description, p.author, p.base_votes, p.created_at,
                    (SELECT COUNT(*) FROM proposal_upvotes u WHERE u.proposal_id = p.id) AS real_votes,
                    EXISTS(SELECT 1 FROM proposal_upvotes u WHERE u.proposal_id = p.id AND u.voter_key = ?1) AS upvoted
             FROM proposals p",
        )?;
        let mut rows = stmt
            .query_map(params![voter_key], |r| {
                let base: i64 = r.get(4)?;
                let real: i64 = r.get(6)?;
                let upvoted: i64 = r.get(7)?;
                Ok(ProposalOut {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    desc: r.get(2)?,
                    author: r.get(3)?,
                    votes: base + real,
                    upvoted: upvoted != 0,
                    created_at: r.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        rows.sort_by(|a, b| b.votes.cmp(&a.votes).then(b.created_at.cmp(&a.created_at)));
        Ok(rows)
    }

    pub fn create_proposal(
        &self,
        title: &str,
        desc: &str,
        author: &str,
        author_uid: Option<Uuid>,
        voter_key: &str,
    ) -> Result<ProposalOut, StoreError> {
        let title = title.trim();
        if title.chars().count() < 4 || title.chars().count() > 80 {
            return Err(StoreError::BadRequest("投稿标题需在 4–80 字之间".into()));
        }
        let desc: String = desc.trim().chars().take(240).collect();
        let now = Utc::now().timestamp();
        let id = format!("pr-{}", &Uuid::new_v4().simple().to_string()[..8]);

        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO proposals (id, title, description, author, author_uid, base_votes, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)",
            params![&id, title, &desc, author, author_uid.map(|u| u.to_string()), now],
        )?;
        conn.execute(
            "INSERT INTO proposal_upvotes (proposal_id, voter_key, created_at) VALUES (?1, ?2, ?3)",
            params![&id, voter_key, now],
        )?;

        Ok(ProposalOut {
            id,
            title: title.to_string(),
            desc,
            author: author.to_string(),
            votes: 1,
            upvoted: true,
            created_at: now,
        })
    }

    pub fn toggle_proposal_upvote(
        &self,
        proposal_id: &str,
        voter_key: &str,
    ) -> Result<(i64, bool), StoreError> {
        let conn = self.conn.lock().unwrap();
        let base_votes: i64 = conn
            .query_row(
                "SELECT base_votes FROM proposals WHERE id = ?1",
                params![proposal_id],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| StoreError::NotFound("选题投稿不存在".into()))?;

        let exists: bool = conn
            .query_row(
                "SELECT 1 FROM proposal_upvotes WHERE proposal_id = ?1 AND voter_key = ?2",
                params![proposal_id, voter_key],
                |_| Ok(true),
            )
            .optional()?
            .unwrap_or(false);

        let upvoted = if exists {
            conn.execute(
                "DELETE FROM proposal_upvotes WHERE proposal_id = ?1 AND voter_key = ?2",
                params![proposal_id, voter_key],
            )?;
            false
        } else {
            conn.execute(
                "INSERT INTO proposal_upvotes (proposal_id, voter_key, created_at) VALUES (?1, ?2, ?3)",
                params![proposal_id, voter_key, Utc::now().timestamp()],
            )?;
            true
        };

        let real_votes: i64 = conn.query_row(
            "SELECT COUNT(*) FROM proposal_upvotes WHERE proposal_id = ?1",
            params![proposal_id],
            |r| r.get(0),
        )?;
        Ok((base_votes + real_votes, upvoted))
    }
}

fn closing_sort_key(p: &PollSummary) -> (i64, i64) {
    if p.status == "closed" {
        (1, i64::MAX - p.created_at)
    } else {
        (0, p.closes_at.unwrap_or(i64::MAX))
    }
}

fn validate_choice(
    poll_type: &str,
    max_select: i64,
    valid_ids: &std::collections::HashSet<&str>,
    choice: Value,
) -> Result<Value, StoreError> {
    match poll_type {
        "single" | "pk" => {
            let opt = choice
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| StoreError::BadRequest("请选择一个有效选项".into()))?;
            if !valid_ids.contains(opt) {
                return Err(StoreError::BadRequest("选项不存在".into()));
            }
            Ok(Value::String(opt.to_string()))
        }
        "multi" => {
            let arr = choice
                .as_array()
                .ok_or_else(|| StoreError::BadRequest("多选题需传入选项数组".into()))?;
            let mut picked: Vec<String> = Vec::new();
            for item in arr {
                let s = item
                    .as_str()
                    .map(str::trim)
                    .ok_or_else(|| StoreError::BadRequest("选项格式无效".into()))?;
                if !valid_ids.contains(s) {
                    return Err(StoreError::BadRequest("包含无效选项".into()));
                }
                if !picked.iter().any(|x| x == s) {
                    picked.push(s.to_string());
                }
            }
            if picked.is_empty() {
                return Err(StoreError::BadRequest("请至少选择 1 项".into()));
            }
            if picked.len() as i64 > max_select {
                return Err(StoreError::BadRequest(format!(
                    "最多只能选择 {max_select} 项"
                )));
            }
            Ok(json!(picked))
        }
        "rating" => {
            let obj = choice
                .as_object()
                .ok_or_else(|| StoreError::BadRequest("评分题需传入各维度分值".into()))?;
            if obj.is_empty() {
                return Err(StoreError::BadRequest("请至少为 1 个维度打分".into()));
            }
            let mut clean = Map::new();
            for (k, v) in obj {
                if !valid_ids.contains(k.as_str()) {
                    return Err(StoreError::BadRequest("包含无效评分项".into()));
                }
                let score = v
                    .as_i64()
                    .filter(|s| (1..=5).contains(s))
                    .ok_or_else(|| StoreError::BadRequest("分值需为 1–5 的整数".into()))?;
                clean.insert(k.clone(), json!(score));
            }
            Ok(Value::Object(clean))
        }
        _ => Err(StoreError::BadRequest("不支持的投票题型".into())),
    }
}

struct OptionTally {
    votes: i64,
    rating_sum: f64,
    rating_count: i64,
}

fn tally_option_votes(
    conn: &Connection,
    poll_id: &str,
    poll_type: &str,
    options: &[OptionRow],
) -> Result<HashMap<String, OptionTally>, StoreError> {
    let mut map: HashMap<String, OptionTally> = HashMap::new();
    for o in options {
        map.insert(
            o.id.clone(),
            OptionTally {
                votes: o.base_votes,
                rating_sum: o.base_rating_sum,
                rating_count: o.base_rating_count,
            },
        );
    }

    let mut stmt = conn.prepare("SELECT choice_json FROM poll_votes WHERE poll_id = ?1")?;
    let rows = stmt.query_map(params![poll_id], |r| r.get::<_, String>(0))?;
    for raw in rows {
        let raw = raw?;
        let Ok(val) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        match poll_type {
            "single" | "pk" => {
                if let Some(id) = val.as_str() {
                    if let Some(t) = map.get_mut(id) {
                        t.votes += 1;
                    }
                }
            }
            "multi" => {
                if let Some(arr) = val.as_array() {
                    for item in arr {
                        if let Some(id) = item.as_str() {
                            if let Some(t) = map.get_mut(id) {
                                t.votes += 1;
                            }
                        }
                    }
                }
            }
            "rating" => {
                if let Some(obj) = val.as_object() {
                    for (id, score) in obj {
                        if let (Some(t), Some(s)) = (map.get_mut(id), score.as_i64()) {
                            t.rating_sum += s as f64;
                            t.rating_count += 1;
                        }
                    }
                }
            }
            _ => {}
        }
    }
    Ok(map)
}

fn load_poll(conn: &Connection, poll_id: &str) -> Result<Option<PollRow>, StoreError> {
    conn.query_row(
        "SELECT id, issue_no, pinned, source, author, poll_type, max_select, status,
                closes_at, created_at, title, description,
                blind_until_vote, editable, anonymous, allow_custom_option, require_auth,
                base_total_votes, base_likes
         FROM polls WHERE id = ?1",
        params![poll_id],
        map_poll_row,
    )
    .optional()
    .map_err(Into::into)
}

fn load_all_polls(conn: &Connection) -> Result<Vec<PollRow>, StoreError> {
    let mut stmt = conn.prepare(
        "SELECT id, issue_no, pinned, source, author, poll_type, max_select, status,
                closes_at, created_at, title, description,
                blind_until_vote, editable, anonymous, allow_custom_option, require_auth,
                base_total_votes, base_likes
         FROM polls",
    )?;
    let rows = stmt
        .query_map([], map_poll_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn map_poll_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<PollRow> {
    Ok(PollRow {
        id: r.get(0)?,
        issue_no: r.get(1)?,
        pinned: r.get::<_, i64>(2)? != 0,
        source: r.get(3)?,
        author: r.get(4)?,
        poll_type: r.get(5)?,
        max_select: r.get(6)?,
        raw_status: r.get(7)?,
        closes_at: r.get(8)?,
        created_at: r.get(9)?,
        title: r.get(10)?,
        desc: r.get(11)?,
        rules: PollRules {
            blind_until_vote: r.get::<_, i64>(12)? != 0,
            editable: r.get::<_, i64>(13)? != 0,
            anonymous: r.get::<_, i64>(14)? != 0,
            allow_custom_option: r.get::<_, i64>(15)? != 0,
            require_auth: r.get::<_, i64>(16)? != 0,
        },
        base_total_votes: r.get(17)?,
        base_likes: r.get(18)?,
    })
}

fn load_options(conn: &Connection, poll_id: &str) -> Result<Vec<OptionRow>, StoreError> {
    let mut stmt = conn.prepare(
        "SELECT id, label, base_votes, base_rating_sum, base_rating_count
         FROM poll_options WHERE poll_id = ?1 ORDER BY sort_order ASC, rowid ASC",
    )?;
    let rows = stmt
        .query_map(params![poll_id], |r| {
            Ok(OptionRow {
                id: r.get(0)?,
                label: r.get(1)?,
                base_votes: r.get(2)?,
                base_rating_sum: r.get(3)?,
                base_rating_count: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn build_poll_detail(
    conn: &Connection,
    poll_id: &str,
    voter_key: &str,
    comment_sort: &str,
) -> Result<PollDetail, StoreError> {
    let now = Utc::now().timestamp();
    let poll = load_poll(conn, poll_id)?
        .ok_or_else(|| StoreError::NotFound("投票不存在".into()))?;
    let status = poll.effective_status(now);

    let vote_row: Option<(String, i64)> = conn
        .query_row(
            "SELECT choice_json, changed_count FROM poll_votes WHERE poll_id = ?1 AND voter_key = ?2",
            params![poll_id, voter_key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;

    let (user_vote, changed_count, user_voted) = match vote_row {
        Some((raw, cnt)) => (
            serde_json::from_str::<Value>(&raw).unwrap_or(Value::Null),
            cnt,
            true,
        ),
        None => (Value::Null, 0, false),
    };

    let results_visible = status == "closed" || !poll.rules.blind_until_vote || user_voted;

    let real_votes: i64 = conn.query_row(
        "SELECT COUNT(*) FROM poll_votes WHERE poll_id = ?1",
        params![poll_id],
        |r| r.get(0),
    )?;
    let total_votes = poll.base_total_votes + real_votes;

    let real_likes: i64 = conn.query_row(
        "SELECT COUNT(*) FROM poll_likes WHERE poll_id = ?1",
        params![poll_id],
        |r| r.get(0),
    )?;
    let liked: bool = conn
        .query_row(
            "SELECT 1 FROM poll_likes WHERE poll_id = ?1 AND voter_key = ?2",
            params![poll_id, voter_key],
            |_| Ok(true),
        )
        .optional()?
        .unwrap_or(false);

    let options_raw = load_options(conn, poll_id)?;
    let tallies = tally_option_votes(conn, poll_id, &poll.poll_type, &options_raw)?;

    let options = options_raw
        .into_iter()
        .map(|o| {
            let t = tallies.get(&o.id);
            if !results_visible {
                PollOptionOut {
                    id: o.id,
                    label: o.label,
                    votes: None,
                    avg: None,
                    rating_count: None,
                }
            } else if poll.poll_type == "rating" {
                let cnt = t.map(|x| x.rating_count).unwrap_or(0);
                let sum = t.map(|x| x.rating_sum).unwrap_or(0.0);
                let avg = if cnt > 0 {
                    ((sum / cnt as f64) * 10.0).round() / 10.0
                } else {
                    0.0
                };
                PollOptionOut {
                    id: o.id,
                    label: o.label,
                    votes: None,
                    avg: Some(avg),
                    rating_count: Some(cnt),
                }
            } else {
                PollOptionOut {
                    id: o.id,
                    label: o.label,
                    votes: Some(t.map(|x| x.votes).unwrap_or(0)),
                    avg: None,
                    rating_count: None,
                }
            }
        })
        .collect();

    let mut stmt = conn.prepare(
        "SELECT c.id, c.author, c.quote, c.text, c.base_likes, c.created_at,
                (SELECT COUNT(*) FROM comment_likes cl WHERE cl.comment_id = c.id) AS real_likes,
                EXISTS(SELECT 1 FROM comment_likes cl WHERE cl.comment_id = c.id AND cl.voter_key = ?2) AS liked
         FROM comments c WHERE c.poll_id = ?1",
    )?;
    let mut comments = stmt
        .query_map(params![poll_id, voter_key], |r| {
            let base: i64 = r.get(4)?;
            let real: i64 = r.get(6)?;
            let liked_i: i64 = r.get(7)?;
            Ok(CommentOut {
                id: r.get(0)?,
                author: r.get(1)?,
                quote: r.get(2)?,
                text: r.get(3)?,
                likes: base + real,
                liked: liked_i != 0,
                created_at: r.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    if comment_sort == "latest" {
        comments.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.likes.cmp(&a.likes)));
    } else {
        comments.sort_by(|a, b| b.likes.cmp(&a.likes).then(b.created_at.cmp(&a.created_at)));
    }

    Ok(PollDetail {
        id: poll.id,
        issue_no: poll.issue_no,
        pinned: poll.pinned,
        source: poll.source,
        author: poll.author,
        poll_type: poll.poll_type,
        max_select: poll.max_select,
        status,
        closes_at: poll.closes_at,
        created_at: poll.created_at,
        title: poll.title,
        desc: poll.desc,
        rules: poll.rules,
        total_votes,
        likes: poll.base_likes + real_likes,
        liked,
        user_voted,
        user_vote,
        changed_count,
        results_visible,
        options,
        comments,
    })
}

#[cfg(test)]
fn seed_initial_data(conn: &Connection) -> Result<(), rusqlite::Error> {
    let now = Utc::now().timestamp();

    // 1. Pinned Today Official Poll (NO.042)
    conn.execute(
        "INSERT INTO polls VALUES (?1,?2,?3,?4,?5,NULL,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)",
        params![
            "p-042", Some("NO.042"), 1, "official", "每日主议题", "single", 1, "open",
            Some(now + 8 * 3600 + 42 * 60), now - 3600 * 4,
            "四天工作制但日均工时拉长到 10 小时，你会接受吗？",
            "每周多出一整天完整假期，代价是周一至周四晚间个人时间大幅压缩。",
            1, 1, 0, 1, 0, 3842, 412
        ],
    )?;
    for (idx, (id, label, votes)) in [
        ("p042_a", "坚决支持，少通勤一天换三天连休", 1775),
        ("p042_b", "拒绝，连轴转 10 小时吃不消", 1206),
        ("p042_c", "允许团队内自由选 4×10 或 5×8", 619),
        ("p042_d", "本来每天就 10 小时，少干一天纯福利", 242),
    ]
    .into_iter()
    .enumerate()
    {
        conn.execute(
            "INSERT INTO poll_options (id, poll_id, sort_order, label, base_votes) VALUES (?1,'p-042',?2,?3,?4)",
            params![id, idx as i64, label, votes],
        )?;
    }
    for (id, author, quote, text, likes, ago) in [
        ("c1", "沈知行", None::<&str>, "我单程通勤 55 分钟，换 4×10 实际净赚两小时通勤，还能完整空出周五去医院或银行办事。", 184, 720),
        ("c2", "周南", None, "试过半年大小周就知道，第 9、10 小时只剩无效耗电。有娃或要健身的人连着四天 9 点回家根本扛不住。", 152, 1680),
        ("c3", "陈予", None, "前提是上下游协作同步，不然周五客户照常拉会，最后只会变成 4×10 加周五半天。", 119, 2760),
        ("c4", "陆小满", Some("周南：连着四天 9 点回家根本扛不住。"), "如果把多休的一天放在周三呢？上两天休一天体感会轻松很多。", 89, 3600),
    ] {
        conn.execute(
            "INSERT INTO comments (id, poll_id, author, quote, text, base_likes, created_at) VALUES (?1,'p-042',?2,?3,?4,?5,?6)",
            params![id, author, quote, text, likes, now - ago],
        )?;
    }

    // 2. Official Binary PK (NO.041)
    conn.execute(
        "INSERT INTO polls VALUES (?1,?2,?3,?4,?5,NULL,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)",
        params![
            "p-041", Some("NO.041"), 0, "official", "每日主议题", "pk", 1, "open",
            Some(now + 2 * 3600 + 15 * 60), now - 86400,
            "手机取消实体 SIM 卡槽、强制全面 eSIM，你站哪一边？",
            "内部空间可换更大电池与防水，但坏机应急插卡与跨境换卡门槛仍存争议。",
            0, 1, 0, 0, 1, 4190, 368
        ],
    )?;
    conn.execute(
        "INSERT INTO poll_options (id, poll_id, sort_order, label, base_votes) VALUES ('p041_a','p-041',0,'支持全面 eSIM',1718)",
        [],
    )?;
    conn.execute(
        "INSERT INTO poll_options (id, poll_id, sort_order, label, base_votes) VALUES ('p041_b','p-041',1,'必须保留实体卡槽',2472)",
        [],
    )?;
    for (id, author, text, likes, ago) in [
        ("c21", "方舟", "手机摔坏黑屏时，实体卡拔出来插备用机 10 秒就能接验证码，eSIM 在紧急时刻真的让人抓狂。", 214, 2100),
        ("c22", "许清", "核心不在技术本身，而在运营商能否做到手机端 30 秒自助迁移不收补卡费。", 163, 3900),
    ] {
        conn.execute(
            "INSERT INTO comments (id, poll_id, author, text, base_likes, created_at) VALUES (?1,'p-041',?2,?3,?4,?5)",
            params![id, author, text, likes, now - ago],
        )?;
    }

    // 3. Community Multi-select (Anonymous, Guest-friendly)
    conn.execute(
        "INSERT INTO polls VALUES (?1,NULL,0,'community','程序员老K',NULL,'multi',3,'open',?2,?3,?4,?5,0,1,1,0,0,1624,205)",
        params![
            "p-comm-1", Some(now + 48 * 3600), now - 7200,
            "2026 年你每天真正离不开的 AI 能力是哪几项？（最多 3 项）",
            "去掉尝鲜场景，只选你每周高频使用 5 次以上的刚需，本投票全程匿名保护。"
        ],
    )?;
    for (idx, (id, label, votes)) in [
        ("m1", "代码编写与报错排查", 1185),
        ("m2", "长文档与会议纪要总结", 942),
        ("m3", "外语精准翻译与润色", 760),
        ("m4", "复杂搜索与资料核查", 894),
        ("m5", "生图或音视频素材生成", 382),
    ]
    .into_iter()
    .enumerate()
    {
        conn.execute(
            "INSERT INTO poll_options (id, poll_id, sort_order, label, base_votes) VALUES (?1,'p-comm-1',?2,?3,?4)",
            params![id, idx as i64, label, votes],
        )?;
    }
    for (id, author, text, likes, ago) in [
        ("c31", "匿名参与", "写代码 + 搜资料 + 读长 PDF 已经彻底回不去了。", 76, 1320),
        ("c32", "匿名参与", "最离不开的是外语邮件润色，省了大量措辞内耗。", 43, 3240),
    ] {
        conn.execute(
            "INSERT INTO comments (id, poll_id, author, text, base_likes, created_at) VALUES (?1,'p-comm-1',?2,?3,?4,?5)",
            params![id, author, text, likes, now - ago],
        )?;
    }

    // 4. Community Rating Scale (1-5)
    conn.execute(
        "INSERT INTO polls VALUES (?1,NULL,0,'community','桌面体验官',NULL,'rating',1,'open',?2,?3,?4,?5,0,1,0,0,0,936,138)",
        params![
            "p-comm-2", Some(now + 96 * 3600), now - 54000,
            "给桌面软件最影响你留存的体验项打分（1–5 分）",
            "5 分代表决定去留的核心底线，提交后实时刷新全站加权均分。"
        ],
    )?;
    for (idx, (id, label, avg)) in [
        ("r1", "零弹窗广告与克制界面", 4.7_f64),
        ("r2", "内存占用与待机耗电", 4.4_f64),
        ("r3", "桌面与手机跨端同步", 4.1_f64),
        ("r4", "离线可用与本地数据导出", 3.9_f64),
    ]
    .into_iter()
    .enumerate()
    {
        conn.execute(
            "INSERT INTO poll_options (id, poll_id, sort_order, label, base_rating_sum, base_rating_count) VALUES (?1,'p-comm-2',?2,?3,?4,936)",
            params![id, idx as i64, label, avg * 936.0],
        )?;
    }
    conn.execute(
        "INSERT INTO comments (id, poll_id, author, text, base_likes, created_at) VALUES ('c41','p-comm-2','北风','零广告和本地导出必须双 5 分，一更新就弹会员窗真的直接卸载。',68,?1)",
        params![now - 7200],
    )?;

    // 5. Official Archived Poll (NO.040)
    conn.execute(
        "INSERT INTO polls VALUES (?1,?2,0,'official','每日主议题',NULL,'single',1,'closed',?3,?4,?5,?6,0,0,0,0,1,4518,529)",
        params![
            "p-040", Some("NO.040"), Some(now - 86400), now - 86400 * 2,
            "餐厅强制扫码点单且不提供纸质菜单，你怎么看？",
            "本期投票已截止归档，支持查看最终票数分布与讨论。"
        ],
    )?;
    for (idx, (id, label, votes)) in [
        ("x1", "强烈反对，必须保留纸质菜单", 3226),
        ("x2", "免登录、无广告秒开才接受", 1039),
        ("x3", "更喜欢扫码，社恐友好方便加菜", 253),
    ]
    .into_iter()
    .enumerate()
    {
        conn.execute(
            "INSERT INTO poll_options (id, poll_id, sort_order, label, base_votes) VALUES (?1,'p-040',?2,?3,?4)",
            params![id, idx as i64, label, votes],
        )?;
    }
    for (id, author, text, likes, ago) in [
        ("c51", "林雾", "带爸妈吃饭时最明显，纸质菜单翻开一家人一起挑才是聚餐。", 312, 86400 * 2 - 3600),
        ("c52", "小满", "一个人吃快餐扫码省事，但如果强迫关注公众号和手机号就直接走人。", 198, 86400 * 2 - 1800),
    ] {
        conn.execute(
            "INSERT INTO comments (id, poll_id, author, text, base_likes, created_at) VALUES (?1,'p-040',?2,?3,?4,?5)",
            params![id, author, text, likes, now - ago],
        )?;
    }

    // 6. Community Single-choice (Guest + Custom Option)
    conn.execute(
        "INSERT INTO polls VALUES (?1,NULL,0,'community','清茶',NULL,'single',1,'open',?2,?3,?4,?5,0,1,0,1,0,1285,164)",
        params![
            "p-comm-3", Some(now + 120 * 3600), now - 72000,
            "周末难得有半天完全属于自己，你最想用来做什么？",
            "抛开社交义务与待办，选出最能让你彻底回血的方式（游客可直投）。"
        ],
    )?;
    for (idx, (id, label, votes)) in [
        ("l1", "宅家看电影或打游戏", 548),
        ("l2", "去公园散步慢跑晒太阳", 362),
        ("l3", "咖啡馆看书或折腾个人项目", 249),
        ("l4", "做顿好饭并整理房间", 126),
    ]
    .into_iter()
    .enumerate()
    {
        conn.execute(
            "INSERT INTO poll_options (id, poll_id, sort_order, label, base_votes) VALUES (?1,'p-comm-3',?2,?3,?4)",
            params![id, idx as i64, label, votes],
        )?;
    }
    conn.execute(
        "INSERT INTO comments (id, poll_id, author, text, base_likes, created_at) VALUES ('c61','p-comm-3','阿宁','坐了一周电脑前，天气好去公园晒两小时太阳比补觉管用。',54,?1)",
        params![now - 10800],
    )?;

    // 7. Official Archived PK (NO.039)
    conn.execute(
        "INSERT INTO polls VALUES (?1,?2,0,'official','每日主议题',NULL,'pk',1,'closed',?3,?4,?5,?6,0,0,0,0,1,5021,492)",
        params![
            "p-039", Some("NO.039"), Some(now - 86400 * 2), now - 86400 * 3,
            "高铁静音车厢是否应该扩大到全列一半以上？",
            "本期投票已结票归档，聚焦长途出行安静体验与亲子家庭车厢之间的平衡。"
        ],
    )?;
    conn.execute(
        "INSERT INTO poll_options (id, poll_id, sort_order, label, base_votes) VALUES ('q1','p-039',0,'支持扩大，多数乘客更想要安静',3916)",
        [],
    )?;
    conn.execute(
        "INSERT INTO poll_options (id, poll_id, sort_order, label, base_votes) VALUES ('q2','p-039',1,'保持现状，需兼顾老人小孩出行',1105)",
        [],
    )?;
    for (id, author, text, likes, ago) in [
        ("c71", "季风", "其实不是排斥孩子，而是希望能分区明确，想睡觉和带娃的互不打扰。", 246, 86400 * 3 - 5400),
        ("c72", "嘉木", "单设 2 节静音车厢 + 1 节亲子友好车厢比直接砍一半更合理。", 118, 86400 * 3 - 1800),
    ] {
        conn.execute(
            "INSERT INTO comments (id, poll_id, author, text, base_likes, created_at) VALUES (?1,'p-039',?2,?3,?4,?5)",
            params![id, author, text, likes, now - ago],
        )?;
    }

    // 8. Tomorrow Topic Proposals
    for (id, title, author, votes, ago) in [
        ("pr1", "外卖平台是否应该强制公开后厨实时监控？", "苏禾", 148, 14400),
        ("pr2", "周末发工作消息但声明“周一再看”，你反感吗？", "顾言", 121, 18000),
        ("pr3", "买手机更看重 5500mAh 续航还是 180g 轻薄手感？", "知秋", 94, 21600),
    ] {
        conn.execute(
            "INSERT INTO proposals (id, title, description, author, base_votes, created_at) VALUES (?1,?2,'',?3,?4,?5)",
            params![id, title, author, votes, now - ago],
        )?;
    }

    Ok(())
}
