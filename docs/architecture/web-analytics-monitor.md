# 小伴五大网站与客户端下载数据监控技术方案

状态：实施方案（对齐设计稿 [web-analytics-monitor.html](../../services/server-xiaoban/docs/design-specs/prototypes/web-analytics-monitor.html)）

## 1. 建设目标与边界

在不引入额外重型中间件（不新增 ClickHouse / Kafka / 独立统计容器）的前提下，复用现有 `services/server-xiaoban`（Rust Axum + PostgreSQL）及其管理后台 `manager.xiangban.xyz/admin/analytics`，统一监控以下 5 个核心站点：

| `site` 标识 | 站点名称 | 线上域名 | 对应代码目录 |
| --- | --- | --- | --- |
| `download` | 下载页与产品总站 | `xiaban.xyz`（`/`、`/desktop`、`/app`、`/download`） | `client/xiaban-portal` |
| `people` | 人格贩卖机 H5 | `people.xiaban.xyz` | `client/personality-tests-h5` |
| `game` | 小伴游戏厅 H5 | `game.xiaban.xyz` | `client/xiaoban-games-h5` |
| `wallpaper` | 壁纸站前台 | `wallpaper.xiangban.xyz` | `services/server-xiaoban/web` |
| `toolbox` | 相伴云端工具箱 | `tools.xiangban.xyz` | `client/toolbox-web` |

覆盖维度：**每日独立访客 UV（拆登录 / 匿名）、独立 IP 数（脱敏风控）、服务端真实每日下载次数（拆 Win / macOS Apple / macOS Intel / Android 与版本号）、页面浏览 PV、有效前台停留时长、次日留存、流量来源与端型、各站核心转化漏斗与排行**。

> 遵循仓库规范：各客户端目录保持独立、不新建模糊共享容器、不跨目录导入另一应用源码；后端 Rust 不引入新 Cargo 依赖（复用已有 `sha2`、`chrono`、`sqlx`、`serde_json`、`axum`）。

---

## 2. 隐私、去重与防刷口径

1. **匿名设备 ID（`visitor_id`）**：
   - 前端首次访问生成随机 32 位十六进制串或 UUID（长度 16–64，仅允许 `[A-Za-z0-9_-]`），同时写入 `localStorage`（键名 `xb_vid`）与同主域 First-Party Cookie（`.xiaban.xyz` 或 `.xiangban.xyz`，`Max-Age=31536000; SameSite=Lax; Secure`），使同主域下子站可自动去重。
   - 服务端加盐做 `SHA-256(analytics_salt || ":" || visitor_id)` 取前 16 字节（32 位 hex）入库，不保存原始 ID。
   - 支持尊重浏览器 `Do Not Track` 可选关闭开关，但不采任何硬件或浏览器指纹（Canvas/WebGL/字体/MAC 等）。
2. **登录态拆分（登录 UV vs 匿名 UV）**：
   - 站点如果持有统一账号会话（如小伴游戏厅、壁纸站，以及未来接入账号的测评站），上报时带 `logged_in: true` 和客户端/服务端可识别的脱敏账号标识（例如将本地已知的 `uid` 或登录态标识由前端做 `SHA-256` 后传 `user_key`，服务端再加盐哈希存为 `user_hash`，不传手机号/邮箱/明文 UID）。
   - 未登录或无账号体系站点传 `logged_in: false`。
3. **独立 IP 与爬虫/刷量过滤**：
   - 服务端按 `X-Real-IP` → `X-Forwarded-For` 第一段 → 连接对端地址提取客户端 IP。
   - 计算 `ip_hash = sha256_hex16(analytics_salt || ":ip:" || day || ":" || ip)`（按天轮换，避免跨天长期关联追踪），并生成脱敏展示前缀 `ip_prefix`（IPv4 保留前两段如 `45.142.*.*`，IPv6 保留前两段如 `2408:8207::*`）。
   - **爬虫过滤**：若 `User-Agent` 为空或命中常见爬虫特征（`bot`, `spider`, `crawler`, `headless`, `curl/`, `wget/`, `python-requests`, `go-http-client`, `scrapy`, `lighthouse`, `ahrefs`, `semrush`, `bingpreview`, `petalbot`, `bytespider`, `yandex` 等），不计入正常业务指标，仅累加当日 `bot_filtered` 计数。
   - **高频异常 IP 观察**：统计近 7 天内各 `(day, ip_hash, ip_prefix, target)` 的命中频次，支持在后台查看高频脱敏 IP 并手工加入排除列表（`analytics_excluded_ips`），排除项不计入统计并记入过滤数；明文 IP 绝不入库，脱敏记录滚动清理仅保留 7 天。
4. **有效停留时长（`active_ms`）**：
   - 前端仅在 `document.visibilityState === 'visible'` 期间累计活跃时长，切后台或卸载（`pagehide` / `visibilitychange`）时随批量事件上报。
   - 单次上报 `active_ms` 服务端强钳制在 `0..=1_800_000`（单段最高 30 分钟），单日单访客单站总有效时长封顶 `14_400_000` ms（4 小时），避免挂机空转污染均值。
5. **客户端下载真实计数（`app_packages.rs` 服务端埋点）**：
   - 在 `GET /api/v1/desktop/downloads/{id}` 校验安装包有效并即将下发文件前触发异步/轻量落库：
     - **Range 分片去重**：检查 HTTP `Range` 请求头，若存在 `Range` 且不是以 `bytes=0-` 开头（例如 `bytes=1048576-...` 断点续传分片），**不计新下载**。
     - **短时重复拉取去重**：按 `(day, target, version, ip_hash)` 去重或 5 分钟窗口防刷（数据库唯一键或内存/表去重，同一 IP 同一版本每天首次或隔窗计数，同时记录原始开始次数 `raw_hits` 与去重次数 `unique_downloads`，看板默认展示去重后的真实下载次数，或清晰标注双数）。此处采用：**同 `(day, target, version, ip_hash)` 在日表记为 1 次独立下载，同时保留 `total_hits`（跳过非 `bytes=0-` Range 与爬虫后）**，看板主数字展示 `total_hits` 并在说明里展示独立 IP 下载数，更符合「每日下载次数」直觉（同公司/校园网 NAT 多人下载不会只算 1 次），同时对单 IP 单日超过 20 次的异常拉取自动限幅/标记为异常。

---

## 3. 数据库设计（PostgreSQL 日聚合模型）

新增迁移文件：`services/server-xiaoban/migrations/20261203000000_analytics.sql`，在 `Store::init` 中继 `20261009000000_admin.sql` 之后执行（全量幂等 `CREATE TABLE IF NOT EXISTS`）。

所有 `day` 均按**北京时间（`Asia/Shanghai`）**的自然日 `(now() AT TIME ZONE 'Asia/Shanghai')::date` 计算，确保管理员看到的「今日」与本地习惯一致。

```sql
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
```

---

## 4. 白名单事件与维度规范

服务端严格按白名单校验 `site`、`event`、`dim`、`sub_dim`，不在白名单内的事件静默丢弃，拒绝任意自由文本进入数据库：

- **允许的 `site`**：`download`、`people`、`game`、`wallpaper`、`toolbox`
- **允许的 `source`**（前端解析 `document.referrer` + UTM 后归一化上报）：`direct`（直接访问）、`social`（微信/小红书/微博/QQ/抖音）、`community`（`xiangban.xyz`/`xiaban.xyz` 内部互跳）、`search`（百度/Google/Bing/搜狗/360/夸克）、`external`（B站/知乎/GitHub/其他外链）
- **允许的 `device_type`**：`mobile`、`desktop`
- **各站点事件白名单**：
  1. `download`（`xiaban.xyz`）：
     - `page_view`（`dim`: `home` | `desktop` | `app` | `service` | `download`）
     - `dl_click`（`dim`: `windows-x86_64` | `darwin-aarch64` | `darwin-x86_64` | `android-arm64`，`sub_dim`: 版本号白名单正则 `^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}(-[A-Za-z0-9.]{1,16})?$`）
     - `dl_wechat_block`（`dim`: `android-arm64` | `ios`）
     - `dl_retry`（`dim`: 同平台）
     - `dl_guide_open`（`dim`: 同平台）
     - `product_card_click`（`dim`: 门户产品 slug，限制 `^[a-z0-9-]{1,32}$`）
  2. `people`（`people.xiaban.xyz`）：
     - `page_view`（`dim`: `home` | `quiz` | `result` | `pair` | `mine`）
     - `quiz_start`、`quiz_complete`、`poster_export`、`share_click`、`pair_create`、`pair_complete`（`dim`: 测评 ID，白名单正则 `^[a-z0-9_-]{1,24}$`，覆盖 `c1`..`c8` / `p1`..`p3` / `r2` 及实际测评 id）
  3. `game`（`game.xiaban.xyz`）：
     - `page_view`（`dim`: `hall` | `play` | `mine` | `share`）
     - `game_start`、`game_exit`（可带 `duration_ms`）、`game_resume`、`game_share`（`dim`: 9 款游戏 ID 白名单：`happy-match`, `ink-blade`, `water-sort`, `dusk-glider`, `block-puzzle`, `merge-2048`, `snake-arena`, `pro-cube`, `jade-gomoku`）
     - `auth_login`（`dim`: `code` | `password` | `register`）
  4. `wallpaper`（`wallpaper.xiangban.xyz`）：
     - `page_view`（`dim`: `home` | `videos` | `search` | `categories` | `me` | `guide`）
     - `wp_search`（`dim`: `image` | `video` | `all`）
     - `wp_preview`、`wp_download`、`wp_favorite`（`dim`: `image` | `video`，`sub_dim`: `original` | `large` | `medium` | 分类 slug `^[a-z0-9_-]{1,24}$`）
     - `desktop_cta_click`（`dim`: `header` | `viewer` | `guide`）
  5. `toolbox`（`tools.xiangban.xyz`）：
     - `page_view`（`dim`: `desktop`）
     - `tool_launch`（`dim`: `photocraft` | `vectorcraft` | `pdfcraft` | `cadcraft` | `excalidraw` | `drawio`，`sub_dim`: `desktop` | `dock` | `spotlight` | `folder`）
     - `folder_create`、`spotlight_open`（`dim`: `-`）

---

## 5. 后端 API 设计（`services/server-xiaoban`）

### 5.1 新增模块与挂载点
- 新增 `services/server-xiaoban/src/analytics.rs`（配置盐值、清洗/白名单校验、爬虫识别、IP 提取与脱敏、PostgreSQL 写入与查询汇总、7 天滚动清理任务）。
- `AppConfig` 增加可选环境变量 `ANALYTICS_SALT`（未配置时回退基于 `ADMIN_JWT_SECRET` 或数据库 `system_settings` 持久化生成的固定盐，确保重启后访客哈希稳定可算留存）。
- 挂载路由：
  1. **公开采集入口**（挂载在 `create_api_router` 顶层，不限制单一 `Site`，允许 `manager.xiangban.xyz`、`wallpaper.xiangban.xyz` 及本地直接调用）：
     - `POST /api/v1/metrics/collect`（请求体上限 `32 KiB`，成功返回 `204 No Content`，即使无 PG 连接也静默返回 `204` 不报错）
  2. **服务端下载挂钩**：
     - 在 `services/server-xiaoban/src/app_packages.rs` 的 `download()` 中，在验证包体存在后、返回文件响应前，提取 `headers` 中的 IP / UA / `Range`，异步记录 `analytics::record_package_download(...)`（不阻塞文件下载响应，落库失败仅 warn）。
  3. **管理后台查询接口**（挂载在 `admin_router` 的 `manager` 路由组下，`require_admin` + `Site::Manager`）：
     - `GET /api/v1/admin/analytics/overview?days=7&audience=all`
     - `GET /api/v1/admin/analytics/site/{site}?days=7&audience=all`
     - `POST /api/v1/admin/analytics/exclude-ip`（`{ "ip_prefix": "45.142.*.*", "reason": "下载刷量" }`）
     - `DELETE /api/v1/admin/analytics/exclude-ip/{ip_prefix}`
  4. **站点重定向**：
     - `services/server-xiaoban/src/web/mod.rs` 的 `admin_redirect` 中将 `"/admin/analytics"` 加入 `Site::Wallpaper` 跳转到 `https://manager.xiangban.xyz/admin/analytics` 的列表。

### 5.2 采集请求协议 `POST /api/v1/metrics/collect`
```json
{
  "site": "people",
  "visitor_id": "a1b2c3d4e5f67890a1b2c3d4e5f67890",
  "logged_in": false,
  "user_key": null,
  "device_type": "mobile",
  "source": "social",
  "active_ms": 18400,
  "events": [
    { "name": "page_view", "dim": "quiz", "count": 1 },
    { "name": "quiz_start", "dim": "c1", "count": 1 }
  ]
}
```
- `events` 最多 30 条，单条 `count` 钳制在 `1..=50`，单条 `duration_ms` 钳制在 `0..=1_800_000`。
- 返回 `204 No Content`（前端无需处理响应体）。

### 5.3 管理查询返回结构
- `GET /api/v1/admin/analytics/overview?days=7&audience=all` 返回：
  - `days`, `audience`, `as_of`
  - `summary`: `{ uv, login_uv, anon_uv, unique_ips, pv, avg_active_sec, downloads_total, downloads_by_target, prev_uv, prev_unique_ips, prev_downloads_total, bot_filtered, ip_filtered }`
  - `daily`: 每日数组 `[{ day, uv, login_uv, anon_uv, unique_ips, pv, downloads_total, win, mac_arm, mac_x64, android }]`
  - `sites`: 5 个站点的汇总行 `[{ site, uv, login_uv, anon_uv, unique_ips, pv, avg_active_sec, retention_pct, primary_metric_label, primary_metric_value }]`
  - `sources`: 来源分布 `[{ source, uv, share_pct }]`
  - `devices`: `{ mobile_pct, desktop_pct }`
  - `top_ips`: 高频脱敏 IP 风控表 `[{ ip_prefix, site, top_target, hits, filtered_hits, excluded }]`
- `GET /api/v1/admin/analytics/site/{site}?days=7&audience=all` 返回：
  - `site`, `days`, `audience`
  - `summary`: 站点专属 5 个核心指标
  - `daily`: 站点每日趋势（UV、独立 IP、站点核心次指标；`download` 站额外带分平台堆叠列与微信拦截列）
  - `funnel`: 站点转化漏斗数组 `[{ step, label, count, pct }]`
  - `rankings`: 站点排行数组（下载页为平台×版本表，人格贩卖机为题集排行，游戏厅为 9 款游戏排行，壁纸站为规格与分类，工具箱为 6 款工具与入口分布）

---

## 6. 前端管理后台实现（`services/server-xiaoban/web`）

严格对照设计稿 [web-analytics-monitor.html](../../services/server-xiaoban/docs/design-specs/prototypes/web-analytics-monitor.html) 落地：
1. 新增 API 封装与类型定义：`services/server-xiaoban/web/src/admin/analytics-api.ts`（或并入 `admin/api.ts` / `admin/types.ts`）。
2. 新增页面组件：`services/server-xiaoban/web/src/views/admin/AnalyticsView.vue`：
   - 复用现有 `admin.css` 的 `--ui-*` 主题令牌（自动支持 6 套主题色与深浅色模式）。
   - 顶部支持时间周期（今日 / 近 7 天 / 近 14 天 / 近 30 天）、访客口径（全部 / 仅登录 / 仅匿名）、手动刷新。
   - 内置 6 个数据 Tab（全站总览 + 5 站专属下钻）及空状态/加载骨架/错误重试态。
   - 交互式 SVG 柱折混合图与分平台堆叠柱图，支持悬停浮层读数；高频 IP 支持一键「加入排除 / 恢复计入」。
3. 挂入路由与侧栏：
   - `services/server-xiaoban/web/src/router.ts`：`showProductAdmin` 路由组增加 `{ path: 'analytics', name: 'admin-analytics', component: () => import('./views/admin/AnalyticsView.vue') }`。
   - `services/server-xiaoban/web/src/views/admin/AdminLayout.vue`：在「工作台」或「产品与分发」分组新增「数据监控」入口（指向 `/admin/analytics`）。

---

## 7. 五大前端站点接入规范

各站点各自实现轻量 `< 2 KB` 零依赖模块（不跨项目导入），默认上报地址为同域 `/api/v1/metrics/collect`（若为本地开发或未配置同域反代，自动可配置或默认指向 `https://manager.xiangban.xyz/api/v1/metrics/collect`；建议**默认直连 `https://manager.xiangban.xyz/api/v1/metrics/collect` 并允许环境变量覆盖**，这样即使静态站 Nginx 尚未更新反代，发版后也立刻有数据；同时更新 Nginx 模板支持同域反代作为加固项！）：

1. **下载页（`client/xiaban-portal`）**：
   - 新增 `src/lib/analytics.ts`，接入路由切换 `page_view`（`home`/`desktop`/`app`/`service`/`download`）、产品卡片点击 `product_card_click`、桌面/手机下载页按钮点击 `dl_click`、重试 `dl_retry`、安装指引 `dl_guide_open`、手机端微信/QQ 拦截遮罩 `dl_wechat_block`。
2. **人格贩卖机 H5（`client/personality-tests-h5`）**：
   - 新增 `src/lib/analytics.ts`，接入页面切换 `page_view`、开始测评 `quiz_start`、完答出报告 `quiz_complete`、导出海报 `poster_export`、系统/复制分享 `share_click`、发起双人合盘 `pair_create`、受邀完成合盘 `pair_complete`。
3. **小伴游戏厅 H5（`client/xiaoban-games-h5`）**：
   - 新增 `src/lib/analytics.ts`，接入大厅/游玩/我的页 `page_view`、`GamePlayer.vue` 开局 `game_start`、断点续玩 `game_resume`、退出/切后台结算单局时长 `game_exit(duration_ms)`、分享 `game_share`、统一账号登录成功 `auth_login`（并同步 `logged_in` 与哈希后的 `uid`）。
4. **壁纸站前台（`services/server-xiaoban/web`）**：
   - 新增 `src/analytics.ts`，在公开前台路由切换记 `page_view`（排除 `/admin*` 管理后台路由！），搜索记 `wp_search`，打开 `Viewer.vue` 预览记 `wp_preview`，下载壁纸记 `wp_download`（附带 `media_type` 与清晰度），收藏记 `wp_favorite`，点击下载桌面端入口记 `desktop_cta_click`，并读取 `useAccount()` 附带 `logged_in` 与哈希后的 `uid`。
5. **相伴云端工具箱（`client/toolbox-web`）**：
   - 保持零第三方依赖原则，在 `src/app.js` 内新增极简上报辅助函数：首屏记 `page_view`，点击桌面图标 / Dock / Spotlight / 文件夹启动工具记 `tool_launch(toolId, entry)`，新建文件夹记 `folder_create`，呼出 Spotlight 记 `spotlight_open`。

---

## 8. Nginx 模板同步更新

1. `infra/wallpaper/manager.nginx.conf.example`：
   - 第 44 行白名单正则补充 `metrics/collect$`，确保 `https://manager.xiangban.xyz/api/v1/metrics/collect` 放行到 `127.0.0.1:55005`。
2. `infra/portal/nginx.conf.example`、`infra/people/nginx.conf.example`、`infra/game/nginx.conf.example`、`infra/toolbox/nginx.shanghai.conf.example`：
   - 新增可选 `/api/v1/metrics/collect` 反代至 `https://manager.xiangban.xyz/api/v1/metrics/collect`（透传 `X-Real-IP` 与 `X-Forwarded-For`），避免浏览器隐私插件拦截跨域名统计请求。

---

## 9. 验证与验收标准

1. **后端 Rust**：
   - `node tools/cargo.mjs test --locked --manifest-path services/server-xiaoban/Cargo.toml` 全绿（新增覆盖白名单过滤、爬虫剔除、IP 哈希与脱敏、Range 分片下载去重、活跃时长钳制及管理查询汇总的单元测试；含 `TEST_DATABASE_URL` 条件集成测试）。
2. **管理后台与壁纸站前端**：
   - `npm --prefix services/server-xiaoban/web run build` 通过（含 TypeScript 类型检查与 Vite 打包）。
3. **其余 4 个前端站点**：
   - `npm --prefix client/xiaban-portal test && npm --prefix client/xiaban-portal run build`
   - `npm --prefix client/personality-tests-h5 test && npm --prefix client/personality-tests-h5 run build`
   - `npm --prefix client/xiaoban-games-h5 test && npm --prefix client/xiaoban-games-h5 run build`
   - `npm --prefix client/toolbox-web test && npm --prefix client/toolbox-web run build`
4. **安全与红线**：
   - 无任何自动触发 GitHub Actions Workflow 改动；无新 Cargo 依赖；无硬件指纹；不存明文 IP；不破坏原有功能测试。
