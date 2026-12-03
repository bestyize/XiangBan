-- 1. 每日访客汇总表（每站每天每个访客一行：支撑 UV、登录/匿名、留存、PV、有效停留时长、来源与端型）
CREATE TABLE IF NOT EXISTS analytics_visitors_daily (
    day           DATE NOT NULL,
    site          TEXT NOT NULL,
    visitor_hash  TEXT NOT NULL,
    is_logged_in  BOOLEAN NOT NULL DEFAULT FALSE,
    user_hash     TEXT,
    device_type   TEXT NOT NULL DEFAULT 'desktop', -- 'mobile' | 'desktop'
    source        TEXT NOT NULL DEFAULT 'direct',  -- 'direct' | 'social' | 'community' | 'search' | 'external'
    pv            INT NOT NULL DEFAULT 0,
    active_ms     BIGINT NOT NULL DEFAULT 0,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (day, site, visitor_hash)
);
CREATE INDEX IF NOT EXISTS analytics_visitors_site_day_idx ON analytics_visitors_daily (site, day DESC);
CREATE INDEX IF NOT EXISTS analytics_visitors_visitor_idx ON analytics_visitors_daily (visitor_hash, day);

-- 2. 每日独立 IP 与风控观察表（按天轮换哈希，仅存脱敏前缀，保留 7 天自动清理前缀或全行按策略归档）
CREATE TABLE IF NOT EXISTS analytics_ips_daily (
    day           DATE NOT NULL,
    site          TEXT NOT NULL,
    ip_hash       TEXT NOT NULL,
    ip_prefix     TEXT NOT NULL,
    top_target    TEXT NOT NULL DEFAULT '/',
    hits          INT NOT NULL DEFAULT 1,
    filtered_hits INT NOT NULL DEFAULT 0,
    PRIMARY KEY (day, site, ip_hash)
);
CREATE INDEX IF NOT EXISTS analytics_ips_day_hits_idx ON analytics_ips_daily (day DESC, hits DESC);

-- 3. 每日业务事件聚合表（白名单事件 + 维度，按天/站/登录态/事件/维度汇总）
CREATE TABLE IF NOT EXISTS analytics_events_daily (
    day          DATE NOT NULL,
    site         TEXT NOT NULL,
    event        TEXT NOT NULL,
    dim          TEXT NOT NULL DEFAULT '-',
    sub_dim      TEXT NOT NULL DEFAULT '-',
    visitor_hash TEXT NOT NULL,
    is_logged_in BOOLEAN NOT NULL DEFAULT FALSE,
    count        INT NOT NULL DEFAULT 1,
    duration_ms  BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (day, site, event, dim, sub_dim, visitor_hash)
);
CREATE INDEX IF NOT EXISTS analytics_events_site_day_idx ON analytics_events_daily (site, day DESC, event);

-- 4. 每日客户端安装包服务端真实下载表（由 app_packages::download 直接落库）
CREATE TABLE IF NOT EXISTS analytics_downloads_daily (
    day              DATE NOT NULL,
    target           TEXT NOT NULL, -- 'windows-x86_64' | 'darwin-aarch64' | 'darwin-x86_64' | 'android-arm64'
    version          TEXT NOT NULL,
    ip_hash          TEXT NOT NULL,
    hits             INT NOT NULL DEFAULT 1,
    PRIMARY KEY (day, target, version, ip_hash)
);
CREATE INDEX IF NOT EXISTS analytics_downloads_day_idx ON analytics_downloads_daily (day DESC, target);

-- 5. 每日全局噪声统计（被过滤的爬虫、被排除 IP 命中数）
CREATE TABLE IF NOT EXISTS analytics_noise_daily (
    day           DATE NOT NULL PRIMARY KEY,
    bot_filtered  BIGINT NOT NULL DEFAULT 0,
    ip_filtered   BIGINT NOT NULL DEFAULT 0
);

-- 6. 管理员手工排除的异常 IP 哈希/前缀（用于风控排除）
CREATE TABLE IF NOT EXISTS analytics_excluded_ips (
    ip_prefix   TEXT PRIMARY KEY,
    reason      TEXT NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
