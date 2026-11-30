# 游戏资源基准包

此目录保存原网页的游戏资源基准，供桌面客户端构建时核对目录、清单和允许的适配差异。完美煮蛋的基准位于 [`assets/app-packs/egg-timer`](../app-packs/egg-timer/)。打包脚本从 `client/xiaoban-desktop/public/game-packs/` 读取全部 11 款官方作品。桌面和 Android 运行时从资源机下载同一份 ZIP 并缓存。[`distribution.json`](distribution.json) 固定每包的内容地址、大小、SHA-256 及源文件校验值。

更改游戏资源时，按需同步基准和桌面副本，再按[资源部署说明](../../infra/resource/README.md)重新生成并上传游戏包，最后发布新版客户端。两端构建会检查源文件与分发清单一致。各游戏自带的 README 保留原网页时代的历史说明，提到的网站、后端和测试入口不代表当前仍可用。
