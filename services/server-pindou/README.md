# server-pindou（《豆豆工坊》后端服务）

《豆豆工坊》（`https://pindou.xiaban.xyz`）的独立 Rust 后端服务，基于 **Axum + SQLite WAL + WebSocket** 实现，负责：

- **独立分享短链与动态 OpenGraph 元数据**：为 `https://pindou.xiaban.xyz/s/<code>` 生成去重存储（SHA-256 `board_blobs`）的 8 位安全短码，并在 HTML 入口注入 `<base href="/">`、动态 `<title>` 与 OpenGraph 标签。
- **独立多人房间入口与实时 WebSocket 联机**：为 `https://pindou.xiaban.xyz/r/<room>` 提供直达房间页，并通过 `GET /ws/rooms/{room_code}` 实时转发 `CoopSession` 协作协议包并持久化房间快照与操作日志（`rooms` / `room_ops`）。
- **云端草稿与个人作品册同步**：通过相伴账号中心 EdDSA / JWKS 离线验签，为已登录用户提供跨设备草稿（带乐观锁 `expectedVersion`）与定型作品同步。
- **云端官方精品图纸管理后台**：内置 `/admin` 管理工作台（支持独立管理员账密 HS256 JWT 或相伴管理员白名单鉴权），支持图片转拼豆、导入 `layout.json` 或收编 `DDB1:` 分享码发布、排序与上下架官方精品图纸；前端自动拉取 `/api/patterns` 与内置保底图纸融合展示。
- **前端静态资源托管**：默认直接托管 `assets/game-prototypes/perler-beads`。

## 独立路由

- 分享作品页：`https://pindou.xiaban.xyz/s/<code>`
- 多人房间页：`https://pindou.xiaban.xyz/r/<room_code>`
- 官方精品图纸管理后台：`https://pindou.xiaban.xyz/admin`
- 实时协作 WebSocket：`wss://pindou.xiaban.xyz/ws/rooms/<room_code>`

## HTTP & WebSocket 接口

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/health` | 无 | 健康检查 `{ ok: true, service: "server-pindou" }` |
| `GET` | `/api/config` | 无 | 返回 `{ publicOrigin, wsEnabled, accountIssuer, accountApiBase, accountClientId, adminEnabled, storage }` |
| `GET` | `/api/patterns` | 无 | 获取全部已上架的云端官方精品图纸列表（按 `sortOrder` 排序） |
| `GET` | `/api/patterns/{id}` | 无 | 获取单张已上架云端官方精品图纸详情（含 `DDB1:` 压缩豆阵与色表） |
| `POST` | `/api/admin/login` | 账密 | 管理员用户名密码登录，返回 HS256 Admin JWT |
| `GET` | `/api/admin/me` | 管理员 | 校验当前 Admin JWT 或相伴白名单管理员身份 |
| `GET` | `/api/admin/patterns` | 管理员 | 获取全部云端官方图纸（含 `published` / `draft` / `archived`） |
| `POST` | `/api/admin/patterns` | 管理员 | 新建并发布（或存为草稿）官方精品图纸 |
| `PUT` | `/api/admin/patterns/{id}` | 管理员 | 更新官方图纸元数据、排序权重、上下架状态或豆阵 |
| `DELETE` | `/api/admin/patterns/{id}` | 管理员 | 删除指定云端官方图纸 |
| `POST` | `/api/shares` | 可选 | 创建分享短链（SHA-256 去重存储 `DDB1:` 口令），返回 `201 { code, url, share }` |
| `GET` | `/api/shares/{code}` | 无 | 获取分享详情与 `token`、`url`，自动累加浏览量 `views` |
| `POST` | `/api/shares/{code}/fork` | 无 | 累加同款复用计数 `forks` |
| `DELETE` | `/api/shares/{code}` | 必须 | 作者撤回自己创建的分享短链 |
| `GET` | `/api/me/drafts` | 必须 | 获取当前用户云端草稿列表 |
| `PUT` | `/api/me/drafts/{draft_id}` | 必须 | 保存/更新草稿（支持 `expectedVersion` 乐观锁冲突检测） |
| `DELETE` | `/api/me/drafts/{draft_id}` | 必须 | 删除草稿 |
| `GET` | `/api/me/works` | 必须 | 获取当前用户云端作品列表 |
| `POST` | `/api/me/works` | 必须 | 保存定型作品并关联至用户收藏 |
| `DELETE` | `/api/me/works/{work_id}` | 必须 | 软删除个人作品关联 |
| `GET` | `/ws/rooms/{room_code}` | 无 | 升级 WebSocket，实时同步并持久化多人拼豆房间 |
| `GET` | `/s/{code}` | 无 | 注入 `<base href="/">` 与动态标题/OG 标签后返回前端页面 |
| `GET` | `/r/{room_code}` | 无 | 注入 `<base href="/">` 与房间标题/OG 标签后返回前端页面 |

## 环境变量

复制 `.env.example` 为 `.env` 按需配置：

- `PINDOU_BIND`（默认 `127.0.0.1:55030`）
- `PINDOU_PUBLIC_ORIGIN`（默认 `https://pindou.xiaban.xyz`）
- `PINDOU_DB_PATH`（默认 `./data/pindou.db`）
- `PINDOU_STATIC_DIR`（默认 `../../assets/game-prototypes/perler-beads`）
- `PINDOU_ACCOUNT_ISSUER`（默认 `https://account.xiangban.xyz`）
- `PINDOU_ACCOUNT_JWKS_URL`（默认 `https://account.xiangban.xyz/.well-known/jwks.json`）
- `PINDOU_ACCOUNT_API_BASE`（默认 `/account-api`）
- `PINDOU_ACCOUNT_CLIENT_ID`（默认 `xiaban-web`）
- `PINDOU_ACCOUNT_EXTRA_CLIENTS`（默认 `pindou,xiaoban,vote`）
- `PINDOU_ADMIN_USER`（默认 `admin`）
- `PINDOU_ADMIN_PASSWORD`（管理后台密码，未配置时禁用密码登录）
- `PINDOU_ADMIN_JWT_SECRET`（管理后台 HS256 JWT 签名密钥）
- `PINDOU_ADMIN_USER_IDS`（可选，允许免密进入后台的相伴统一账号 UUID 列表，逗号分隔）

## 构建、测试与交叉编译命令

在仓库根目录执行（`tools/cargo.mjs` 会为每次构建分配独立临时目录并在退出时自动清理中间产物）：

```bash
# 运行全部单元与集成测试
node tools/cargo.mjs test --manifest-path services/server-pindou/Cargo.toml

# 本地运行开发服务
node tools/cargo.mjs run --manifest-path services/server-pindou/Cargo.toml

# 构建本地 Release 二进制
node tools/cargo.mjs build --release --manifest-path services/server-pindou/Cargo.toml

# 交叉编译 Linux x86_64 服务端部署产物（需安装对应 target 与 linker）
node tools/cargo.mjs build --release --target x86_64-unknown-linux-gnu --manifest-path services/server-pindou/Cargo.toml
```
