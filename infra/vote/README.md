# 每日一议部署

投票站 `toupiao.xiaban.xyz` 运行在香港节点。域名的 A 记录指向该节点。前端和 Linux x86_64 程序在本地构建。

在仓库根目录运行 `bash infra/vote/deploy.sh`。如果当前提交已按[项目说明](../../services/server-vote/README.md)构建，可使用 `bash infra/vote/deploy.sh --prebuilt`。脚本安装服务用户和 systemd 单元，首次生成随机盐，上传完整版本后切换 `/srv/xiangban-vote/current`、重启并检查健康状态。持久化配置在 `/srv/xiangban-vote/.env`，数据库在 `/srv/xiangban-vote/data/vote.db`。

首次发布时，先安装本目录的 `nginx.http.conf.example` 到 `/etc/nginx/conf.d/toupiao.xiaban.xyz.conf` 并检查、重载 Nginx。运行 `sudo certbot certonly --webroot -w /var/www/certbot -d toupiao.xiaban.xyz` 签发证书，然后用 `nginx.conf.example` 替换 HTTP 配置，再次执行 `sudo nginx -t && sudo systemctl reload nginx`。此配置同时代理账号登录和访问统计。管理端的 `server-xiaoban` 也需部署包含站点键 `vote` 的版本。

## 发布每日主议题

先在网站发起投票，或从现有开放投票中选一条。取详情页 `/poll/<id>` 的 ID，在香港服务器运行：

```sh
sudo -u xb-vote python3 /srv/xiangban-vote/current/publish-daily.py <id>
```

按北京时间每天可设一条，会替换首页置顶并保留原有投票和评论。同一天用同一 ID 重试不会重复发布。首次启动会刊出设计稿中的四天工作制议题，票数和讨论数均从零开始。
