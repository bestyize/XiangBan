# 小伴开发者中心部署

[小伴开发者中心](https://dev.xiaban.xyz/) 使用香港机宿主 Nginx 托管。DNSPod 的 dev A 记录指向该机，SSH 使用 ubuntu@43.155.99.113 和本机已授权的密钥。站点根目录为 /var/www/dev.xiaban.xyz/current。

## 更新静态产物

从仓库根目录运行。

    ./infra/dev-portal/deploy.sh

脚本在本地构建并校验，用 rsync 同步 dist，最后原子切换远端 current。更新无需重载 Nginx。存在旧版本时，可用同目录临时符号链接和 mv -Tf 将 current 指回已核验的 releases 版本。

## 初次配置

1. 本地运行部署脚本。将 nginx.http.conf.example 安装至远端 /etc/nginx/conf.d/dev.xiaban.xyz.conf，执行 sudo nginx -t 并重载。
2. 核对 DNS 和 HTTP 后，使用现有 Certbot 账号执行 sudo certbot certonly --webroot -w /var/www/certbot -d dev.xiaban.xyz。
3. 使用 nginx.conf.example 替换同一站点配置，检查并重载 Nginx。确认首页、/llms.txt 和 /skills/ 下的下载可走 HTTPS，未知路径返回 404。

机器只接收和服务静态文件。构建要求见[客户端说明](../../client/xiaoban-dev-web/README.md)。
