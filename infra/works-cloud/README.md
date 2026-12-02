# 小伴作品云部署说明（`app.xiangban.xyz`）

遵循云服务器部署规范：**一律在本地编译好 Rust 二进制与前端 `web/dist` 静态产物后再上传**，不在云服务器执行 `cargo build` 或 `npm run build`。

## 1. 本地预构建

```sh
# 前端静态产物
npm --prefix services/server-works-cloud/web ci
npm --prefix services/server-works-cloud/web run build

# Rust release 二进制（目标平台为 Linux x86_64 Ubuntu 24.04）
node tools/cargo.mjs build --release --manifest-path services/server-works-cloud/Cargo.toml
```

## 2. 上传产物至服务器

将以下文件同步到目标目录（示例 `/srv/xiangban-works-cloud/`）：

- `services/server-works-cloud/target/release/server-works-cloud`
- `services/server-works-cloud/web/dist/`
- `.env`（参考 `services/server-works-cloud/.env.example`）
- 可选：预编译的离线模板壳 APK（配置 `WORKS_CLOUD_APK_TEMPLATE_PATH`）

## 3. Nginx 与单域名配置

参考同目录 [`nginx.conf.example`](nginx.conf.example)：

- `app.xiangban.xyz`：同时承载极简单页工具、API、`/account-api/` 同源反代（指向 `https://account.xiangban.xyz/api/`），以及 `/w/<slug>/` 已发布作品沙箱运行态（`WORKS_CLOUD_WILDCARD_DOMAIN` 留空，不使用通配三级子域）。
- **安全提醒**：严禁向 `.xiangban.xyz` 根域写入任何账号登录 Cookie，避免与同域下 `/w/<slug>/` 托管的用户上传作品发生 Cookie 共享风险（后端仅使用 Bearer JWT，密码门禁 Cookie 仅限于 `/w/<slug>/` 路径）。
