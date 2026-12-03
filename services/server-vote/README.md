# server-vote（每日一议 · toupiao.xiaban.xyz）

每日投票与讨论 Web 服务，采用 Rust Axum + SQLite WAL + Vue 3（Vite）构建，部署于 `https://toupiao.xiaban.xyz`，并接入 `manager.xiangban.xyz` 全站数据监控（站点键 `vote`）。

## 架构与存储说明

- **后端**：Rust `axum 0.8` + `rusqlite`（内嵌编译 SQLite WAL 模式）。
  - *存储选型说明*：目标宿主机（香港节点）未部署宿主机级 PostgreSQL 服务，采用单文件 SQLite WAL 可实现零外部数据库依赖与单二进制部署；若后续数据规模扩展可平滑迁移至 PostgreSQL。
- **前端**：Vue 3 + TypeScript + Vite（`web/`），由后端直接托管 `web/dist` 并支持 `/poll/:id` SPA 历史路由回退。
- **统一账号**：通过 `account.xiangban.xyz/.well-known/jwks.json`（EdDSA）离线验签，同源代理 `/account-api/` 实现邮箱验证码 / 密码登录与注册。
- **数据监控**：前端埋点 `web/src/lib/analytics.ts` 通过同源 `/api/v1/metrics/collect`（Nginx 反代至 `manager.xiangban.xyz`）上报 `site: "vote"` 事件。

## 核心能力

- **信息流卡片**：每日主议题置顶 + 2 列紧凑信息流，卡片不外漏选项，支持全部 / 每日议题 / 社区 / 已表态筛选、搜索与排序（推荐 / 最热 / 热议 / 将截止）。
- **独立投票详情页**（`/poll/:id`）：支持单选、二元 PK、多选、1–5 评分四种题型；服务端强制执行投后可见（`blindUntilVote`）、允许改票、匿名投票、补充选项、相伴账号防刷等规则。
- **纯净讨论区**：不显示投票立场标签，不设阵营筛选，支持按「高赞 / 最新」排序、点赞、引用回复与发言。
- **明日选题池**：支持投稿明日主议题并为候选选题点赞投票。

## 本地构建与测试

请使用仓库封装脚本执行 Cargo 命令（自动清理临时构建中间目录）：

```bash
# 后端单元测试与路由集成测试
node tools/cargo.mjs test --manifest-path services/server-vote/Cargo.toml

# 前端构建
npm --prefix services/server-vote/web ci
npm --prefix services/server-vote/web run build

# 交叉编译 Linux x86_64 生产二进制（本地编译后上传服务器）
node tools/cargo.mjs zigbuild --release --target x86_64-unknown-linux-gnu.2.35 --manifest-path services/server-vote/Cargo.toml
```

议题和候选选题由编辑独立下发至 SQLite，空库启动只创建表。客户端从服务端接口读取内容。编辑可从现有开放投票中选取当日主议题，每个北京时间自然日限一条。上线议题采用真实票数，演示票数仅在测试和设计稿中使用。每日发布命令、部署配置与 Nginx / systemd 模板见 [`infra/vote/README.md`](../../infra/vote/README.md)。
