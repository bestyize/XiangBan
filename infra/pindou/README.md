# 豆豆工坊部署

豆豆工坊独立域名站点 `pindou.xiaban.xyz` 运行在香港节点（`43.155.99.113`，域名 A 记录指向该节点）。Linux x86_64 服务端程序在本地交叉编译，与前端静态资源 `assets/game-prototypes/perler-beads/` 一并打包上传至服务器。

## 本地构建与发布

1. **本地交叉编译**（也可直接由 `deploy.sh` 自动触发）：

   ```bash
   node tools/cargo.mjs zigbuild --release --target x86_64-unknown-linux-gnu.2.35 --manifest-path services/server-pindou/Cargo.toml
   ```

2. **上传并发布**：在仓库根目录运行：

   ```bash
   bash infra/pindou/deploy.sh
   ```

   如果当前提交已按上一步编译好 Linux 二进制，可跳过编译直接发布：

   ```bash
   bash infra/pindou/deploy.sh --prebuilt
   ```

`deploy.sh` 会自动创建系统用户 `xb-pindou`、安装 `xiangban-pindou.service` systemd 单元、初始化 `/srv/xiangban-pindou/.env` 与 `/srv/xiangban-pindou/data`，并将二进制和 `assets/game-prototypes/perler-beads/` 上传至 `/srv/xiangban-pindou/releases/<ts>/web`；随后原子切换 `/srv/xiangban-pindou/current` 软链、重启服务并检查 `http://127.0.0.1:55030/health`（失败时自动回滚至上一版本）。

## 目录与数据路径

- 当前生效软链：`/srv/xiangban-pindou/current`（指向 `/srv/xiangban-pindou/releases/<ts>`）
- 服务端可执行文件：`/srv/xiangban-pindou/current/app`
- 前端静态目录：`/srv/xiangban-pindou/current/web`
- 持久化环境配置：`/srv/xiangban-pindou/.env`
- SQLite WAL 数据库：`/srv/xiangban-pindou/data/pindou.db`
- systemd 服务单元：`/etc/systemd/system/xiangban-pindou.service`（模板见 [xiangban-pindou.service.example](xiangban-pindou.service.example)）

## 首次 Nginx 与 Certbot HTTPS 配置

1. 先安装本目录的 [nginx.http.conf.example](nginx.http.conf.example) 到 `/etc/nginx/conf.d/pindou.xiaban.xyz.conf`，检查并重载 Nginx：

   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```

2. 运行 Certbot 签发 SSL 证书：

   ```bash
   sudo certbot certonly --webroot -w /var/www/certbot -d pindou.xiaban.xyz
   ```

3. 用 [nginx.conf.example](nginx.conf.example) 替换 `/etc/nginx/conf.d/pindou.xiaban.xyz.conf`，再次检查并重载 Nginx：

   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```

正式配置将 `/ws/`（WebSocket 合拼房间长连接，含 Upgrade 头与 `3600s` 读超时）与 `/`（首页、`/s/:code` 作品分享页、`/r/:room` 房间页、`/api/*` 接口与静态资源）反代至 `http://127.0.0.1:55030`，并将 `/account-api/auth/` 同源代理至 `https://account.xiangban.xyz/api/auth/`。
