# 服务端项目

- [server-xiaoban](server-xiaoban/README.md)：正式壁纸网站 wallpaper.xiangban.xyz，图片/视频采集与上传、小伴桌面下载、版本与公告；桌面客户端接入此服务。
- [server-account](server-account/README.md)：统一账号中心，验证码验证身份、用户名与密码登录、JWT 签发及管理后台。
- [server-xiaoban-market](server-xiaoban-market/README.md)：专家、技能、连接器目录与采集工作台。
- [server-forum](server-forum/README.md)：超级小伴论坛 chat.xiangban.xyz，技术交流、资源分享、福利羊毛与闲聊的社区，一期网页版已实现，已部署在香港机。
- [server-resource](server-resource/README.md)：资源机，社区内容包与封面图的直传校验和签名下载，部署在独立的大带宽机器上。
- [server-link](server-link/README.md)：手机与桌面互联的中转服务：同一账号登录的手机和电脑自动互相发现，转发文本消息与在线状态；不存消息历史。
- [server-ai](server-ai/README.md)：AI 网关与额度系统，一期已实现、未部署；账号中心验签，经 New API 调用上游模型，额度按账号与产品隔离。
- [server-works-cloud](server-works-cloud/README.md)：小伴作品云（极简单页版，Rust Axum + Vue 3），登录相伴统一账号后拖入 HTML/ZIP 3 秒生成独立子域网页链接（支持有效期与密码门禁）或导出独立签名离线 Android APK。
- [server-vote](server-vote/README.md)：每日一议（toupiao.xiaban.xyz，Rust Axum + SQLite WAL + Vue 3），每日主议题与社区投票信息流、独立投票详情页、纯净讨论区与明日选题池，接入相伴统一账号与全站数据监控。
- [server-pindou](server-pindou/README.md)：豆豆工坊独立域名站点 pindou.xiaban.xyz，Rust Axum + SQLite WAL + WebSocket，提供独立作品分享链接 /s/:code、多人实时合拼房间 /r/:room 与二进制豆阵云存档。

按运行和部署职责组织，不因大仓重组自动拆微服务。
