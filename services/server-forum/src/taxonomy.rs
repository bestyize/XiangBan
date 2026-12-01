//! Canonical visible categories. Legacy slugs are input aliases, never duplicate categories.
use crate::error::AppResult;
#[cfg(test)]
use crate::error::AppError;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::{collections::BTreeMap, sync::OnceLock};

#[cfg(test)]
pub const UNCATEGORIZED_KIND: &str = "uncategorized";

#[derive(Deserialize)]
struct Node { id: String, label: String }
#[cfg(test)]
#[derive(Deserialize)]
struct Channel { id: String, parent: String, label: String, description: String }
#[cfg(test)]
#[derive(Deserialize)]
struct Manifest { parents: Vec<Node>, channels: Vec<Channel>, aliases: BTreeMap<String, String> }
#[cfg(test)]
fn legacy_manifest() -> &'static Manifest {
    static VALUE: OnceLock<Manifest> = OnceLock::new();
    VALUE.get_or_init(|| serde_json::from_str(include_str!("taxonomy_v1.json")).expect("valid migration manifest"))
}
#[derive(Deserialize)]
struct Board {
    id: String,
    parent: Option<String>,
    label: String,
    description: String,
    section: String,
    min_post_level: Option<i16>,
    on_home: Option<bool>,
    #[serde(default)]
    award_points: bool,
    #[serde(default)]
    allow_short_title: bool,
    #[serde(default)]
    preset_tags: Vec<String>,
}

#[derive(Deserialize)]
struct Catalog {
    parents: Vec<Node>,
    channels: Vec<Board>,
    aliases: BTreeMap<String, String>,
    navigation: Vec<NavigationSection>,
}

#[derive(Deserialize, Serialize)]
pub struct NavigationSection {
    id: String,
    label: String,
    path: String,
    tabs: Vec<NavigationTab>,
}

#[derive(Deserialize, Serialize)]
struct NavigationTab {
    id: String,
    label: String,
}

pub const MOVIE_BOARD: &str = "resource-movies";
const TOOLBOX_POSTING_BOARDS: &[&str] = &["resource-software", MOVIE_BOARD];

fn catalog() -> &'static Catalog {
    static VALUE: OnceLock<Catalog> = OnceLock::new();
    VALUE.get_or_init(|| serde_json::from_str(include_str!("../editorial/channels.json")).expect("valid channel catalog"))
}

pub fn navigation() -> &'static [NavigationSection] {
    &catalog().navigation
}
pub fn canonical(slug: &str) -> &str {
    catalog().aliases.get(slug).map(String::as_str).unwrap_or(slug)
}
pub fn equivalents(raw: &str) -> Vec<String> {
    let mut result = Vec::new();
    for slug in raw.split(',').map(str::trim).filter(|s| !s.is_empty()) {
        let name = canonical(slug);
        for value in [slug, name].into_iter().chain(catalog().aliases.iter().filter(|(_, v)| v.as_str() == name).map(|(k, _)| k.as_str())) {
            if !result.iter().any(|s| s == value) { result.push(value.to_string()); }
        }
    }
    result
}

pub fn retired_board(slug: &str) -> bool {
    canonical(slug) != slug || slug.ends_with("-uncategorized") ||
        (slug.starts_with("casual-") && !matches!(slug, "casual-chat" | "casual-help"))
}

/// Seed the current boards or upgrade the historical boards and their references.
pub async fn migrate_redesign(pool: &PgPool) -> AppResult<()> {
    migrate_navigation_v3(pool).await?;
    add_toolbox_posting_boards(pool).await
}

async fn migrate_navigation_v3(pool: &PgPool) -> AppResult<()> {
    const NAME: &str = "community-navigation-v3";
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(NAME).execute(&mut *tx).await?;
    let done: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM data_migrations WHERE name=$1)")
        .bind(NAME).fetch_one(&mut *tx).await?;
    if done {
        return Ok(());
    }
    sqlx::query("LOCK TABLE categories, topics, editor_drafts, category_redirects IN SHARE ROW EXCLUSIVE MODE")
        .execute(&mut *tx).await?;

    let catalog = catalog();
    for parent in &catalog.parents {
        sqlx::query("INSERT INTO categories(slug, name, section, sort_order, award_points)
                     VALUES ($1, $2, 'resources', 90, false)
                     ON CONFLICT(slug) DO UPDATE SET name=EXCLUDED.name, section=EXCLUDED.section,
                         sort_order=EXCLUDED.sort_order, parent_id=NULL")
            .bind(&parent.id).bind(&parent.label).execute(&mut *tx).await?;
    }
    for (order, board) in catalog.channels.iter().enumerate() {
        if TOOLBOX_POSTING_BOARDS.contains(&board.id.as_str()) {
            continue;
        }
        sqlx::query("INSERT INTO categories (slug, name, description, section, parent_id, sort_order,
                         min_post_level, on_home, award_points, allow_short_title, preset_tags)
                     VALUES ($1,$2,$3,$4,(SELECT id FROM categories WHERE slug=$5),$6,$7,$8,$9,$10,$11)
                     ON CONFLICT(slug) DO UPDATE SET name=EXCLUDED.name, section=EXCLUDED.section,
                         parent_id=EXCLUDED.parent_id, sort_order=EXCLUDED.sort_order,
                         allow_short_title=categories.allow_short_title OR EXCLUDED.allow_short_title")
            .bind(&board.id).bind(&board.label).bind(&board.description).bind(&board.section).bind(&board.parent)
            .bind(order as i32).bind(board.min_post_level.unwrap_or(1)).bind(board.on_home.unwrap_or(true))
            .bind(board.award_points).bind(board.allow_short_title).bind(&board.preset_tags)
            .execute(&mut *tx).await?;
    }

    sqlx::query("CREATE TEMP TABLE replaced_boards ON COMMIT DROP AS
                 WITH RECURSIVE lineage AS (
                     SELECT id, status='active' AS active FROM categories WHERE parent_id IS NULL
                     UNION ALL
                     SELECT c.id, p.active AND c.status='active'
                     FROM categories c JOIN lineage p ON p.id=c.parent_id
                 )
                 SELECT c.id, c.slug, c.on_home, c.kind,
                     COALESCE(lineage.active, c.status='active') AS active, dst.id AS destination_id
                 FROM categories c LEFT JOIN lineage ON lineage.id=c.id
                 JOIN categories dst ON dst.slug = COALESCE(
                     CASE WHEN c.slug IN ('resource-movies', 'share-movies') THEN 'discuss' END, $1::jsonb->>c.slug,
                     CASE WHEN c.kind='uncategorized' OR c.slug LIKE '%-uncategorized' OR
                         (c.slug LIKE 'casual-%' AND c.slug NOT IN ('casual-chat','casual-help'))
                         THEN 'discuss' END)")
        .bind(sqlx::types::Json(&catalog.aliases)).execute(&mut *tx).await?;

    sqlx::raw_sql(include_str!("community_navigation_v3.sql")).execute(&mut *tx).await?;

    let canonical_slugs = catalog.parents.iter().map(|p| &p.id)
        .chain(catalog.channels.iter().map(|b| &b.id)).collect::<Vec<_>>();
    sqlx::query("UPDATE categories SET status='archived', posting_enabled=false
                 WHERE NOT (slug=ANY($1)) AND slug NOT LIKE 'create-%' AND status='active'")
        .bind(canonical_slugs).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO data_migrations(name) VALUES($1)").bind(NAME).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO admin_audit(admin,action,target_type,target_id,detail)
                 VALUES('migration','community.navigation.migrate','categories',$1,
                        'Initialized current community boards; kept articles, drafts, and historical aliases')")
        .bind(NAME).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Provision the toolbox posting destinations on both fresh installations and v3 upgrades.
/// Historical movie topics stay in their current category until reviewed for migration.
async fn add_toolbox_posting_boards(pool: &PgPool) -> AppResult<()> {
    let mut tx = pool.begin().await?;
    let inserted = sqlx::query(
        "INSERT INTO data_migrations(name) VALUES ('community-toolbox-posting-v4') ON CONFLICT DO NOTHING",
    ).execute(&mut *tx).await?;
    if inserted.rows_affected() == 0 {
        return Ok(());
    }
    for (order, board) in catalog().channels.iter().enumerate()
        .filter(|(_, board)| TOOLBOX_POSTING_BOARDS.contains(&board.id.as_str()))
    {
        sqlx::query(
            "INSERT INTO categories(slug, name, description, section, parent_id, sort_order,
                                    min_post_level, on_home, award_points)
             VALUES ($1, $2, $3, $4, (SELECT id FROM categories WHERE slug=$5), $6, $7, $8, $9)
             ON CONFLICT(slug) DO NOTHING",
        )
        .bind(&board.id).bind(&board.label).bind(&board.description).bind(&board.section)
        .bind(&board.parent).bind(order as i32).bind(board.min_post_level.unwrap_or(1))
        .bind(board.on_home.unwrap_or(true)).bind(board.award_points)
        .execute(&mut *tx).await?;
    }
    sqlx::query("UPDATE category_redirects SET category_id=(SELECT id FROM categories WHERE slug=$1)
                 WHERE old_slug IN ('share-movies', 'resource-movies')")
        .bind(MOVIE_BOARD).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO admin_audit(admin,action,target_type,target_id,detail)
                 VALUES('migration','community.toolbox.add','categories','community-toolbox-posting-v4',
                        'Added toolbox software and movie boards; historical topics require editorial review')")
        .execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Rename rows in place so topics, drafts, permissions, reports and help escrows keep their IDs.
/// Run once after the original seeds; later administrator edits are never overwritten.
#[cfg(test)]
pub async fn migrate(pool: &PgPool) -> AppResult<()> {
    const NAME: &str = "canonical-community-channels-v1";
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))").bind(NAME).execute(&mut *tx).await?;
    let (done,): (bool,) = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM data_migrations WHERE name=$1)").bind(NAME).fetch_one(&mut *tx).await?;
    if done { return Ok(()); }
    for (old, new) in &legacy_manifest().aliases {
        let old_id: Option<(i32,)> = sqlx::query_as("SELECT id FROM categories WHERE slug=$1 FOR UPDATE").bind(old).fetch_optional(&mut *tx).await?;
        if let Some((id,)) = old_id {
            let (collision,): (bool,) = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM categories WHERE slug=$1 AND id<>$2)").bind(new).bind(id).fetch_one(&mut *tx).await?;
            if collision { return Err(AppError::Conflict(format!("分类迁移冲突：{old} 与 {new} 同时存在，未修改任何数据"))); }
            sqlx::query("UPDATE categories SET slug=$2 WHERE id=$1").bind(id).bind(new).execute(&mut *tx).await?;
        }
    }
    for (order, parent) in legacy_manifest().parents.iter().enumerate() {
        sqlx::query("INSERT INTO categories(slug,name,sort_order,award_points) VALUES($1,$2,$3,false) ON CONFLICT(slug) DO UPDATE SET name=$2,sort_order=$3")
            .bind(&parent.id).bind(&parent.label).bind((order * 100) as i32).execute(&mut *tx).await?;
    }
    for (order, channel) in legacy_manifest().channels.iter().enumerate() {
        sqlx::query("INSERT INTO categories(slug,name,description,parent_id,sort_order,award_points,admin_only,min_post_level) VALUES($1,$2,$3,(SELECT id FROM categories WHERE slug=$4),$5,$6,$7,$8) ON CONFLICT(slug) DO UPDATE SET name=$2,description=$3,parent_id=(SELECT id FROM categories WHERE slug=$4)")
            .bind(&channel.id).bind(&channel.label).bind(&channel.description).bind(&channel.parent).bind(order as i32)
            .bind(channel.parent == "learn" || channel.parent == "resources")
            .bind(matches!(channel.id.as_str(), "site-notice"|"site-rules"|"site-reports"))
            .bind(if channel.parent == "site" {3i16} else {1i16}).execute(&mut *tx).await?;
    }
    // Explicit existing topic tags identify the two newly separated tutorial categories.
    for (tag, category) in [("claude-code","learn-claude-code"),("codex","learn-codex")] {
        sqlx::query("UPDATE topics SET category_id=(SELECT id FROM categories WHERE slug=$2) WHERE category_id IN (SELECT c.id FROM categories c JOIN categories p ON p.id=c.parent_id WHERE p.slug='learn') AND id IN (SELECT tt.topic_id FROM topic_tags tt JOIN tags t ON t.id=tt.tag_id WHERE t.name=$1)")
            .bind(tag).bind(category).execute(&mut *tx).await?;
    }
    sqlx::query("INSERT INTO data_migrations(name) VALUES($1)").bind(NAME).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO admin_audit(admin,action,target_type,target_id,detail) VALUES('migration','community.taxonomy.migrate','categories',$1,'Canonical current channels; IDs and legacy URL aliases preserved')")
        .bind(NAME).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Initialize navigation policy once; subsequent administrator changes remain authoritative.
#[cfg(test)]
pub async fn migrate_sections(pool: &PgPool) -> AppResult<()> {
    const NAME: &str = "community-sections-v2";
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))").bind(NAME).execute(&mut *tx).await?;
    let (done,): (bool,) = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM data_migrations WHERE name=$1)").bind(NAME).fetch_one(&mut *tx).await?;
    if done { return Ok(()); }
    sqlx::query("UPDATE categories c SET section=CASE COALESCE(p.slug,c.slug) WHEN 'create' THEN 'ideas' WHEN 'resources' THEN 'resources' WHEN 'site' THEN 'site' ELSE 'discuss' END FROM (SELECT id,parent_id,slug FROM categories) p WHERE p.id=COALESCE(c.parent_id,c.id)").execute(&mut *tx).await?;
    sqlx::query("UPDATE categories SET name='创意' WHERE slug='create'").execute(&mut *tx).await?;
    // Remove retired category records without restoring or deleting any existing article.
    for (old,new) in [("resource-tools","learn-workflows"),("resource-docs","learn-workflows"),("resource-music","casual-screen"),("casual-media","casual-screen"),("create-guides","learn-workflows"),("share-learn","learn-workflows"),("share-music","casual-screen"),("xiaoban-app","learn-workflows")] {
        sqlx::query("UPDATE topics SET category_id=(SELECT id FROM categories WHERE slug=$2) WHERE category_id=(SELECT id FROM categories WHERE slug=$1)").bind(old).bind(new).execute(&mut *tx).await?;
        sqlx::query("UPDATE editor_drafts SET category_id=(SELECT id FROM categories WHERE slug=$2) WHERE category_id=(SELECT id FROM categories WHERE slug=$1)").bind(old).bind(new).execute(&mut *tx).await?;
        sqlx::query("DELETE FROM categories WHERE slug=$1").bind(old).execute(&mut *tx).await?;
    }
    sqlx::query("INSERT INTO data_migrations(name) VALUES($1)").bind(NAME).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO admin_audit(admin,action,target_type,target_id,detail) VALUES('migration','community.sections.migrate','categories',$1,'Unified sections; removed retired categories and reassigned article/draft references without changing article status')").bind(NAME).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Add the app-post board to already migrated databases without overwriting administrator edits.
#[cfg(test)]
pub async fn add_app_channel(pool: &PgPool) -> AppResult<()> {
    const NAME: &str = "community-create-app-v1";
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))").bind(NAME).execute(&mut *tx).await?;
    let (done,): (bool,) = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM data_migrations WHERE name=$1)").bind(NAME).fetch_one(&mut *tx).await?;
    if done { return Ok(()); }
    let channel = legacy_manifest().channels.iter().find(|channel| channel.id == "create-app").expect("create-app channel");
    sqlx::query("INSERT INTO categories(slug,name,description,parent_id,section,sort_order,award_points) VALUES($1,$2,$3,(SELECT id FROM categories WHERE slug='create'),'ideas',(SELECT COALESCE(MAX(sort_order),0)+1 FROM categories WHERE parent_id=(SELECT id FROM categories WHERE slug='create')),false) ON CONFLICT(slug) DO NOTHING")
        .bind(&channel.id).bind(&channel.label).bind(&channel.description).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO data_migrations(name) VALUES($1)").bind(NAME).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO admin_audit(admin,action,target_type,target_id,detail) VALUES('migration','community.app_channel.add','categories',$1,'Added application posts under ideas without changing existing categories')")
        .bind(NAME).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// 「开源讨论」(resource-open) 板块已下线。线上库是手工清除的；其他环境走这里：
/// 板块里没有任何帖子、草稿和子分类才删除，否则只归档并停止发帖，绝不删除内容。
/// `share-software` 是它的旧名，新库种子里会先建出来，一并处理。
#[cfg(test)]
pub async fn retire_open_source_board(pool: &PgPool) -> AppResult<()> {
    const NAME: &str = "remove-resource-open-v1";
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))").bind(NAME).execute(&mut *tx).await?;
    let (done,): (bool,) = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM data_migrations WHERE name=$1)").bind(NAME).fetch_one(&mut *tx).await?;
    if done { return Ok(()); }
    let (mut removed, mut archived) = (0, 0);
    for slug in ["resource-open", "share-software"] {
        let Some((id,)): Option<(i32,)> = sqlx::query_as("SELECT id FROM categories WHERE slug=$1 FOR UPDATE").bind(slug).fetch_optional(&mut *tx).await? else { continue };
        let (used,): (bool,) = sqlx::query_as(
            "SELECT EXISTS(SELECT 1 FROM topics WHERE category_id=$1) OR EXISTS(SELECT 1 FROM editor_drafts WHERE category_id=$1) OR EXISTS(SELECT 1 FROM categories WHERE parent_id=$1)",
        ).bind(id).fetch_one(&mut *tx).await?;
        if used {
            sqlx::query("UPDATE categories SET status='archived',posting_enabled=false WHERE id=$1").bind(id).execute(&mut *tx).await?;
            archived += 1;
        } else {
            sqlx::query("DELETE FROM categories WHERE id=$1").bind(id).execute(&mut *tx).await?;
            removed += 1;
        }
    }
    sqlx::query("INSERT INTO data_migrations(name) VALUES($1)").bind(NAME).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO admin_audit(admin,action,target_type,target_id,detail) VALUES('migration','community.retire_board','categories',$1,$2)")
        .bind(NAME).bind(format!("open-source board retired: {removed} removed, {archived} archived (boards with content are kept)")).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Each publishing section has a board for posts without a more specific category.
#[cfg(test)]
pub async fn add_uncategorized_boards(pool: &PgPool) -> AppResult<()> {
    const NAME: &str = "community-uncategorized-boards-v1";
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(NAME).execute(&mut *tx).await?;
    let (done,): (bool,) = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM data_migrations WHERE name=$1)")
        .bind(NAME).fetch_one(&mut *tx).await?;
    if done { return Ok(()); }
    sqlx::query(
        "INSERT INTO categories (slug, name, description, kind, section, sort_order, award_points)
         VALUES ('ideas-uncategorized', '默认', '未分类帖子', $1, 'ideas', -1, false),
                ('discuss-uncategorized', '默认', '未分类帖子', $1, 'discuss', -1, false),
                ('resources-uncategorized', '默认', '未分类帖子', $1, 'resources', -1, false)
         ON CONFLICT (slug) DO NOTHING",
    ).bind(UNCATEGORIZED_KIND).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO data_migrations(name) VALUES($1)").bind(NAME).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO admin_audit(admin,action,target_type,target_id,detail) VALUES('migration','community.uncategorized.add','categories',$1,'Added the default posting boards for ideas, discuss, and resources')")
        .bind(NAME).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Run after the historical seeds and section migrations.
#[cfg(test)]
pub async fn flatten_community_boards(pool: &PgPool) -> AppResult<()> {
    const NAME: &str = "community-flat-boards-v1";
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(NAME).execute(&mut *tx).await?;
    let (done,): (bool,) = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM data_migrations WHERE name=$1)")
        .bind(NAME).fetch_one(&mut *tx).await?;
    if done { return Ok(()); }
    sqlx::raw_sql(include_str!("flatten_community_boards.sql")).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO data_migrations(name) VALUES($1)").bind(NAME).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO admin_audit(admin,action,target_type,target_id,detail) VALUES('migration','community.boards.flatten','categories',$1,'Flattened ideas and discussion boards and reassigned topics and drafts')")
        .bind(NAME).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Add a regular discussion board for sharing deals on new and existing databases.
#[cfg(test)]
pub async fn add_deals_board(pool: &PgPool) -> AppResult<()> {
    let mut tx = pool.begin().await?;
    let migration = sqlx::query(
        "INSERT INTO data_migrations (name) VALUES ('community-casual-deals-v1') ON CONFLICT DO NOTHING",
    ).execute(&mut *tx).await?;
    if migration.rows_affected() == 0 { return Ok(()); }
    sqlx::query(
        "INSERT INTO categories (slug, name, description, section, sort_order, award_points)
         VALUES ('casual-deals', '羊毛', '分享免费额度、试用活动和限时优惠', 'discuss',
                 COALESCE((SELECT sort_order FROM categories WHERE slug = 'learn'), 0), false)
         ON CONFLICT (slug) DO NOTHING",
    ).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation_catalog_has_the_expected_sections_and_tabs() {
        let manifest: serde_json::Value = serde_json::from_str(include_str!("../editorial/channels.json")).unwrap();
        let navigation = manifest["navigation"].as_array().unwrap();
        let expected: &[(&str, &str, &str, &[(&str, &str)])] = &[
            ("discover", "发现", "/", &[]),
            ("discuss", "广场", "/discuss", &[("all", "全部"), ("design", "设计"), ("learn", "教程"),
                ("casual-chat", "闲聊"), ("casual-help", "互助"), ("site", "站务")]),
            ("intel", "情报", "/intel", &[("news", "资讯"), ("opensource", "开源"), ("rankings", "模型榜"), ("reset", "重置监控")]),
            ("resources", "工具箱", "/resources", &[("resource-help", "许愿池"), ("software", "开源软件"), ("nav", "导航"), ("movies", "影视")]),
        ];
        assert_eq!(navigation.len(), expected.len());
        for (section, &(id, label, path, tabs)) in navigation.iter().zip(expected) {
            assert_eq!(section["id"], id);
            assert_eq!(section["label"], label);
            assert_eq!(section["path"], path);
            let listed_tabs = section["tabs"].as_array().unwrap();
            assert_eq!(listed_tabs.len(), tabs.len());
            for (tab, &(id, label)) in listed_tabs.iter().zip(tabs) {
                assert_eq!(tab["id"], id);
                assert_eq!(tab["label"], label);
            }
        }
    }

    #[test]
    fn legacy_resource_slugs_resolve_to_current_boards() {
        assert_eq!(canonical("share"), "resources");
        assert_eq!(canonical("share-movies"), MOVIE_BOARD);
        assert_eq!(canonical("share-music"), "discuss");
        assert_eq!(canonical("share-learn"), "learn");
        assert_eq!(canonical("share-help"), "resource-help");
        let live = |slug: &str| catalog().channels.iter().any(|board| board.id == slug)
            || catalog().parents.iter().any(|parent| parent.id == slug);
        assert!(catalog().aliases.iter().all(|(old, target)| !live(old) && live(target)));
    }

    #[test]
    fn pack_post_categories_keep_their_legacy_aliases_and_access() {
        assert_eq!(canonical("xiaoban"), "create");
        for (legacy, current) in [("xiaoban-wallpaper", "create-wallpaper"), ("xiaoban-game", "create-game")] {
            assert_eq!(canonical(legacy), current);
            let board = catalog().channels.iter().find(|board| board.id == current).unwrap();
            assert_eq!(board.section, "ideas");
            assert_eq!(board.min_post_level, Some(0));
        }
    }

    #[test]
    fn aliases_are_bidirectional_without_duplicate_rows() {
        assert_eq!(canonical("share-help"), "resource-help");
        assert_eq!(equivalents("share-help"), equivalents("resource-help").into_iter().rev().collect::<Vec<_>>());
        assert_eq!(canonical("casual-work"), "discuss");
        assert!(catalog().aliases.values().all(|target| canonical(target) == target));
    }

    #[tokio::test]
    async fn fresh_navigation_seed_only_creates_current_boards() -> Result<(), Box<dyn std::error::Error>> {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else { return Ok(()) };
        let schema = format!("navigation_test_{}", uuid::Uuid::new_v4().simple());
        let admin = sqlx::PgPool::connect(&url).await?;
        sqlx::query(&format!("CREATE SCHEMA {schema}")).execute(&admin).await?;
        let pool = crate::db::connect(&url, Some(&schema)).await?;
        crate::db::migrate(&pool).await?;
        tokio::try_join!(migrate_redesign(&pool), migrate_redesign(&pool))?;
        let rows: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT slug, name, section FROM categories ORDER BY sort_order, id",
        ).fetch_all(&pool).await?;
        assert_eq!(rows.len(), catalog().channels.len() + catalog().parents.len());
        assert_eq!(rows.iter().take(9).map(|(s, n, sec)| (s.as_str(), n.as_str(), sec.as_str())).collect::<Vec<_>>(), [
            ("discuss", "广场", "discuss"), ("design", "设计", "discuss"), ("learn", "教程", "discuss"),
            ("casual-chat", "闲聊", "discuss"), ("casual-help", "互助", "discuss"),
            ("site", "站务", "site"), ("resource-help", "许愿池", "resources"),
            ("resource-software", "开源软件", "resources"), ("resource-movies", "影视", "resources"),
        ]);
        assert!(rows.iter().all(|(slug, _, _)| !retired_board(slug)));
        pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {schema} CASCADE")).execute(&admin).await?;
        Ok(())
    }
    #[tokio::test]
    async fn taxonomy_preserves_ids_history_and_legacy_queries() -> Result<(), Box<dyn std::error::Error>> {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else { return Ok(()); };
        let schema = format!("taxonomy_test_{}", uuid::Uuid::new_v4().simple());
        let admin = sqlx::PgPool::connect(&url).await?;
        sqlx::query(&format!("CREATE SCHEMA {schema}")).execute(&admin).await?;
        let pool = crate::db::connect(&url, Some(&schema)).await?;
        crate::db::migrate(&pool).await?; crate::db::seed(&pool).await?;
        let (id,): (i32,) = sqlx::query_as("SELECT id FROM categories WHERE slug='tech-llm'").fetch_one(&pool).await?;
        let uid = uuid::Uuid::new_v4();
        sqlx::query("INSERT INTO users(uid,nickname,trust_level) VALUES($1,'migration editor',3)").bind(uid).execute(&pool).await?;
        let (topic,): (i64,) = sqlx::query_as("INSERT INTO topics(category_id,author_uid,title,body_md,body_html,excerpt) VALUES($1,$2,'Existing topic','body','body','body') RETURNING id").bind(id).bind(uid).fetch_one(&pool).await?;
        migrate(&pool).await?; migrate(&pool).await?;
        let (new_id,): (i32,) = sqlx::query_as("SELECT id FROM categories WHERE slug='learn-local'").fetch_one(&pool).await?;
        assert_eq!(id,new_id);
        // migrate() 改完名后只剩 share-software：它对应的板块已下线，由 retire_open_source_board 负责清理。
        let left: Vec<(String,)> = sqlx::query_as("SELECT slug FROM categories WHERE slug LIKE 'tech%' OR slug LIKE 'share%' OR slug LIKE 'xiaoban%' ORDER BY slug").fetch_all(&pool).await?;
        assert_eq!(left.into_iter().map(|r| r.0).collect::<Vec<_>>(), ["share-software"]);
        retire_open_source_board(&pool).await?;
        let (legacy_count,): (i64,) = sqlx::query_as("SELECT count(*) FROM categories WHERE slug LIKE 'tech%' OR slug LIKE 'share%' OR slug LIKE 'xiaoban%'").fetch_one(&pool).await?;
        assert_eq!(legacy_count,0);
        for alias in ["tech-llm","learn-local","tech","learn"] {
            let page = crate::models::list_topics(&pool,&crate::models::ListFilter{category:Some(alias.into()),..Default::default()}).await?;
            assert!(page.items.iter().any(|t|t.id==topic));
        }
        sqlx::query("UPDATE categories SET name='Edited after migration' WHERE id=$1").bind(id).execute(&pool).await?;
        migrate(&pool).await?;
        let (name,): (String,) = sqlx::query_as("SELECT name FROM categories WHERE id=$1").bind(id).fetch_one(&pool).await?;
        assert_eq!(name,"Edited after migration");
        pool.close().await;sqlx::query(&format!("DROP SCHEMA {schema} CASCADE")).execute(&admin).await?;
        admin.close().await;Ok(())
    }
    #[tokio::test]
    async fn sections_remove_retired_categories_without_restoring_posts() -> Result<(), Box<dyn std::error::Error>> {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else { return Ok(()); };
        let schema = format!("sections_test_{}", uuid::Uuid::new_v4().simple());
        let admin = sqlx::PgPool::connect(&url).await?;
        sqlx::query(&format!("CREATE SCHEMA {schema}")).execute(&admin).await?;
        let pool = crate::db::connect(&url, Some(&schema)).await?;
        crate::db::migrate(&pool).await?; crate::db::seed(&pool).await?; migrate(&pool).await?;
        sqlx::query("INSERT INTO categories(slug,name,parent_id) VALUES('resource-docs','Old docs',(SELECT id FROM categories WHERE slug='resources'))").execute(&pool).await?;
        let uid = uuid::Uuid::new_v4();
        sqlx::query("INSERT INTO users(uid,nickname,trust_level) VALUES($1,'test author',3)").bind(uid).execute(&pool).await?;
        let (topic,): (i64,) = sqlx::query_as("INSERT INTO topics(category_id,author_uid,title,body_md,body_html,excerpt,status) VALUES((SELECT id FROM categories WHERE slug='resource-docs'),$1,'Deleted article','body','body','body','deleted') RETURNING id").bind(uid).fetch_one(&pool).await?;
        migrate_sections(&pool).await?;
        let row: (String,String,String) = sqlx::query_as("SELECT c.slug,c.section,t.status FROM topics t JOIN categories c ON c.id=t.category_id WHERE t.id=$1").bind(topic).fetch_one(&pool).await?;
        assert_eq!(row,("learn-workflows".into(),"discuss".into(),"deleted".into()));
        let (count,): (i64,) = sqlx::query_as("SELECT count(*) FROM categories WHERE slug IN ('resource-docs','resource-tools','resource-music','casual-media','create-guides')").fetch_one(&pool).await?;
        assert_eq!(count,0);
        sqlx::query("UPDATE categories SET status='archived',posting_enabled=false WHERE slug='casual-work'").execute(&pool).await?;
        migrate_sections(&pool).await?;
        let (status,): (String,) = sqlx::query_as("SELECT status FROM categories WHERE slug='casual-work'").fetch_one(&pool).await?;
        assert_eq!(status,"archived");
        pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {schema} CASCADE")).execute(&admin).await?;
        Ok(())
    }

    #[tokio::test]
    async fn retiring_the_open_source_board_never_deletes_content() -> Result<(), Box<dyn std::error::Error>> {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else { return Ok(()); };
        let schema = format!("retire_test_{}", uuid::Uuid::new_v4().simple());
        let admin = sqlx::PgPool::connect(&url).await?;
        sqlx::query(&format!("CREATE SCHEMA {schema}")).execute(&admin).await?;
        let pool = crate::db::connect(&url, Some(&schema)).await?;
        crate::db::migrate(&pool).await?; crate::db::seed(&pool).await?; migrate(&pool).await?; migrate_sections(&pool).await?;
        let exists = |slug: &'static str| { let pool = pool.clone(); async move { sqlx::query_as::<_, (bool,)>("SELECT EXISTS(SELECT 1 FROM categories WHERE slug=$1)").bind(slug).fetch_one(&pool).await.map(|r| r.0) } };
        // 新库：旧名 share-software 被种子建出来，板块为空 -> 直接删除。
        assert!(exists("share-software").await?);
        retire_open_source_board(&pool).await?;
        assert!(!exists("share-software").await? && !exists("resource-open").await?);
        // 已执行过就不再动（线上就是这个状态）。
        retire_open_source_board(&pool).await?;
        // 有内容的环境：只归档，帖子和板块都保留。
        sqlx::query("DELETE FROM data_migrations WHERE name='remove-resource-open-v1'").execute(&pool).await?;
        sqlx::query("INSERT INTO categories(slug,name,parent_id) VALUES('resource-open','旧板块',(SELECT id FROM categories WHERE slug='resources'))").execute(&pool).await?;
        let uid = uuid::Uuid::new_v4();
        sqlx::query("INSERT INTO users(uid,nickname,trust_level) VALUES($1,'test author',3)").bind(uid).execute(&pool).await?;
        let (topic,): (i64,) = sqlx::query_as("INSERT INTO topics(category_id,author_uid,title,body_md,body_html,excerpt) VALUES((SELECT id FROM categories WHERE slug='resource-open'),$1,'Kept article','body','body','body') RETURNING id").bind(uid).fetch_one(&pool).await?;
        retire_open_source_board(&pool).await?;
        let (status, posting): (String, bool) = sqlx::query_as("SELECT status,posting_enabled FROM categories WHERE slug='resource-open'").fetch_one(&pool).await?;
        assert_eq!((status.as_str(), posting), ("archived", false));
        let (kept,): (i64,) = sqlx::query_as("SELECT count(*) FROM topics WHERE id=$1").bind(topic).fetch_one(&pool).await?;
        assert_eq!(kept, 1);
        pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {schema} CASCADE")).execute(&admin).await?;
        Ok(())
    }
}
