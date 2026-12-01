# 相伴云端工具箱部署说明（上海入口机 + 资源机双机静态分发）

本目录包含 `client/toolbox-web`（`app.xiangban.xyz`）和 6 款纯前端开源工具包（`tools.xiangban.xyz`）的 Nginx 配置模板、本地拉取打包脚本与同步脚本。

## 架构概览

```text
用户浏览器（100% 本地计算，文件不上传服务器）
   ├── 入口导航站：https://app.xiangban.xyz/
   │     └── 上海云服务器 /var/www/app.xiangban.xyz/
   │         （仅几百 KB 静态页面 + 6 张官方图标，几乎零带宽与 CPU 消耗）
   │
   └── 纯前端开源工具：https://tools.xiangban.xyz/<app>/
         └── 资源机 /var/www/tools.xiangban.xyz/
             ├── photocraft/   (WASM + COOP/COEP 跨源隔离)
             ├── vectorcraft/  (WASM + COOP/COEP 跨源隔离)
             ├── pdfcraft/     (WASM + COOP/COEP 跨源隔离)
             ├── cadcraft/     (WASM + COOP/COEP 跨源隔离)
             ├── excalidraw/   (纯前端静态包)
             └── drawio/       (纯前端离线包，?offline=1&lang=zh&splash=0)
```

> 遵守仓库云服务器部署规范：**所有前端构建、工具静态包解压与 `.gz`/`.br` 预压缩全部在本地完成**，云端服务器仅运行 Nginx 分发静态文件。

## 文件清单

- `nginx.shanghai.http.conf.example` / `nginx.shanghai.conf.example`：上海机（`app.xiangban.xyz`）HTTP 引导与 HTTPS 终态配置
- `nginx.resource.http.conf.example` / `nginx.resource.conf.example`：资源机（`tools.xiangban.xyz`）HTTP 引导与 HTTPS 终态配置（含 `application/wasm` MIME、COOP/COEP 响应头、`gzip_static` / `brotli_static` 与强缓存）
- `deploy-web.sh`：本地构建 `client/toolbox-web` 并同步到上海云服务器
- `fetch-tools.sh`：本地一键拉取/准备 6 款纯前端工具静态包至 `infra/toolbox/dist/` 并生成预压缩文件
- `deploy-resources.sh`：将本地 `infra/toolbox/dist/` 同步到资源机（支持 `ONLY=<tool>` 单工具增量更新）

## 首次上线步骤

### 一、配置 DNS 解析

1. 将 `app.xiangban.xyz` 的 `A` 记录指向**上海云服务器**公网 IP；
2. 将 `tools.xiangban.xyz`（或你自定义的资源机域名）的 `A` 记录指向**资源机**公网 IP。

### 二、部署上海入口机（`app.xiangban.xyz`）

1. 将 `nginx.shanghai.http.conf.example` 放到上海机 `/etc/nginx/conf.d/app.xiangban.xyz.conf`，执行 `sudo mkdir -p /var/www/certbot && sudo nginx -t && sudo systemctl reload nginx`；
2. 在本地运行同步脚本：
   ```sh
   SH_HOST=ubuntu@<上海机IP> SSH_KEY=~/.ssh/id_xxx ./infra/toolbox/deploy-web.sh
   ```
   > 若资源机使用其他域名（例如 `https://res.xiangban.xyz`），加上环境变量 `TOOLS_BASE_URL=https://res.xiangban.xyz`。
3. 签发 HTTPS 证书并切换终态配置：
   ```sh
   sudo certbot certonly --webroot -w /var/www/certbot -d app.xiangban.xyz
   ```
   替换为 `nginx.shanghai.conf.example`，再 `sudo nginx -t && sudo systemctl reload nginx`。

### 三、准备并部署资源机工具包（`tools.xiangban.xyz`）

1. 在本地电脑准备 6 款工具静态包（支持 `ONLY=` 按需拉取，例如先拉 `photocraft,vectorcraft,drawio`）：
   ```sh
   ./infra/toolbox/fetch-tools.sh
   ```
   - `PhotoCraft` / `VectorCraft` / `PdfCraft` / `CADCraft`：自动从 `storytold/*` 最新 GitHub Release 下载 `*-web*.zip`；若某款最新 Release 暂未提供预编译 web zip，脚本会提示并跳过，可按上游仓库说明本地 `wasm-pack` / `trunk` 编译后放入 `infra/toolbox/dist/<tool>/`。
   - `Draw.io`：直接提取上游最新版的 `src/main/webapp/` 纯静态目录，无需编译。
   - `Excalidraw`：本地拉取上游仓库并以 `--base=/excalidraw/` 构建纯静态产物。
2. 将 `nginx.resource.http.conf.example` 放到资源机 `/etc/nginx/conf.d/tools.xiangban.xyz.conf` 并重载 Nginx；
3. 同步静态包至资源机：
   ```sh
   RES_HOST=ubuntu@<资源机IP> SSH_KEY=~/.ssh/id_xxx ./infra/toolbox/deploy-resources.sh
   ```
4. 签发 HTTPS 证书并切换为 `nginx.resource.conf.example`：
   ```sh
   sudo certbot certonly --webroot -w /var/www/certbot -d tools.xiangban.xyz
   ```
   替换配置后执行 `sudo nginx -t && sudo systemctl reload nginx`。

## 上线后验证清单

1. 访问 `https://app.xiangban.xyz/`：检查 6 款官方圆角图标、拖拽叠加建文件夹、右键新建文件夹、Spotlight (`⌘K`) 与壁纸切换；
2. 验证资源机跨源隔离响应头（ArtCraft WASM 工具依赖 `SharedArrayBuffer`）：
   ```sh
   curl -I https://tools.xiangban.xyz/photocraft/
   ```
   应包含：
   - `cross-origin-opener-policy: same-origin`
   - `cross-origin-embedder-policy: require-corp`
3. 打开浏览器控制台确认 `window.crossOriginIsolated === true`（仅对 `/photocraft/` 等 WASM 路径生效）。
