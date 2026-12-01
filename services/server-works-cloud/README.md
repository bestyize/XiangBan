# server-works-cloud：小伴作品云（极简单页版）

面向个人用户的轻量作品托管与离线 Android APK 导出服务：拖入单个 `.html` / `.htm` 或协议 2 `.zip`，登录相伴统一账号后 3 秒生成独立子域网页链接（支持有效期与可选访问密码），或直接按应用名 + 横竖屏打包独立签名的离线 Android APK。

- 设计稿：[docs/design-preview/prototypes/xiaoban-works-cloud.html](../../docs/design-preview/prototypes/xiaoban-works-cloud.html)
- 部署模板：[infra/works-cloud/README.md](../../infra/works-cloud/README.md)

## 核心职责与安全边界

- **强制登录生成**：`POST /api/works` 与 `POST /api/apk/export` 均通过相伴统一账号中心（[server-account](../server-account/README.md)）JWKS 公钥离线验签 EdDSA JWT，未登录一律返回 `401`。前端采用「后置登录」：允许先选文件，点击生成时弹出统一账号登录框，登录成功后保留所选文件并自动续跑。
- **作品沙箱托管**：
  - 线上使用单域名 `app.xiangban.xyz` 的 `/w/<slug>/` 路径沙箱托管（不依赖通配三级子域；若内部或独立域名启用了 `WORKS_CLOUD_WILDCARD_DOMAIN` 亦兼容 `<slug>.<domain>`）。
  - 响应自动附带 `Content-Security-Policy`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`。
  - 密码门禁校验通过后仅向当前子域/路径种 `HttpOnly; SameSite=Lax` 通行 Cookie，不向根域共享登录态。
  - 压缩包校验拦截目录穿越（`..`）、符号链接、重复路径与压缩炸弹（单上传 ≤ 50 MB、解压 ≤ 128 MB、条目 ≤ 2000）。
- **无 Gradle 离线 APK 导出**：
  - 移植自手机版 `StandaloneApk.kt`：基于预编译模板壳 APK（`WORKS_CLOUD_APK_TEMPLATE_PATH`）二进制修补 `AndroidManifest.xml`（包名、版本号、应用名、横竖屏）并写入 `assets/work/`，无需 Android SDK 或 Gradle。
  - 每次导出生成独立随机 RSA-2048 自签名 X.509 证书并写入标准 APK Signature Scheme v2 Signing Block，不复用平台主证书，且仅作者本人可通过鉴权接口下载，不生成公开 APK 直链。

## 接口一览

| 方法与路径 | 鉴权 | 说明 |
| --- | --- | --- |
| `GET /health` | 无 | 健康检查 |
| `GET /api/config` | 无 | 返回前端公开配置（账号中心地址、门户地址、单包上限、APK 导出是否就绪） |
| `POST /api/works` | Bearer JWT | `multipart/form-data`（`file`、`expire`、`password`），保存作品并返回分享链接 |
| `POST /api/apk/export` | Bearer JWT | `multipart/form-data`（`slug` 或 `file`、`app_name`、`orientation`），打包并返回 `.apk` 下载流 |
| `GET /w/{slug}/...` & 通配子域 | 密码门禁（可选） | 托管作品静态资源、密码门禁页与已到期页 |

## 开发与验证

```sh
# 1. 前端依赖、测试与构建（受限网络环境可附加 --replace-registry-host=always --registry=https://registry.npmjs.org/）
npm --prefix services/server-works-cloud/web ci
npm --prefix services/server-works-cloud/web test
npm --prefix services/server-works-cloud/web run build

# 2. 后端测试与运行
cp services/server-works-cloud/.env.example services/server-works-cloud/.env
cargo test --manifest-path services/server-works-cloud/Cargo.toml
cargo run --manifest-path services/server-works-cloud/Cargo.toml
```

开发模式前端代理端口 `5186`（`npm --prefix services/server-works-cloud/web run dev`），后端默认端口 `55025`。

## 模板壳 APK 来源

离线 APK 导出依赖 `WORKS_CLOUD_APK_TEMPLATE_PATH` 指向的预编译模板壳（来自 `client/xiaoban-multiplatform/apkTemplate` 的构建产物）。未配置时网页托管功能照常可用，导出 APK 接口会返回明确的 `503` 提示。
