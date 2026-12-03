# 每日一议部署

投票站 `toupiao.xiaban.xyz` 运行在香港节点。域名的 A 记录指向该节点。前端和 Linux x86_64 程序在本地构建。

在仓库根目录运行 `bash infra/vote/deploy.sh`。如果当前提交已按[项目说明](../../services/server-vote/README.md)构建，可使用 `bash infra/vote/deploy.sh --prebuilt`。脚本安装服务用户和 systemd 单元，首次生成随机盐，上传完整版本后切换 `/srv/xiangban-vote/current`、重启并检查健康状态。持久化配置在 `/srv/xiangban-vote/.env`，数据库在 `/srv/xiangban-vote/data/vote.db`。

首次发布时，先安装本目录的 `nginx.http.conf.example` 到 `/etc/nginx/conf.d/toupiao.xiaban.xyz.conf` 并检查、重载 Nginx。运行 `sudo certbot certonly --webroot -w /var/www/certbot -d toupiao.xiaban.xyz` 签发证书，然后用 `nginx.conf.example` 替换 HTTP 配置，再次执行 `sudo nginx -t && sudo systemctl reload nginx`。此配置同时代理账号登录和访问统计。管理端的 `server-xiaoban` 也需部署包含站点键 `vote` 的版本。

## 下发议题

程序首次启动只创建空库。前端每次从 `/api/polls`、`/api/polls/<id>` 和 `/api/proposals` 读取内容。编辑可以参考 [首批内容包](content/launch.json) 准备 JSON，单独下发一条或一批投票、候选选题：

```sh
ssh -i ~/.ssh/id_aihehua -o IdentitiesOnly=yes -o BatchMode=yes ubuntu@43.155.99.113 \
  'sudo -u xb-vote python3 /srv/xiangban-vote/current/deliver.py' < infra/vote/content/launch.json
```

整批内容在一个事务内写入。新 ID 创建议题，同一 ID 可更新题目、描述和选项文案。修改文案时沿用原选项 ID 和题型，已收集的投票、评论、截止时间与置顶状态保留。内容包仅在编辑执行下发命令时生效。首批包包含原设计的 7 个投票议题（含 2 个归档议题）和 3 个候选选题。

## 发布每日主议题

先在网站发起投票，或从现有开放投票中选一条。取详情页 `/poll/<id>` 的 ID，在香港服务器运行：

```sh
sudo -u xb-vote python3 /srv/xiangban-vote/current/publish-daily.py <id>
```

按北京时间每天可设一条，会替换首页置顶并保留原有投票和评论。同一天用同一 ID 重试不会重复发布。首批内容下发后使用 ID `p-042` 发布四天工作制议题。
