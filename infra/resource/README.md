# 社区资源服务部署

社区作品包和精选播放器由资源机 `124.220.64.203` 的 `https://res.xiangban.xyz` 提供。论坛签发上传凭证、签名下载链接并校验回调；ZIP 内容包不是公开文件，仍需短期签名。封面使用公开的 `/img/{md5}.{ext}`，社区 ZIP 使用签名的 `/files/{md5}.zip`。公开官方安装包、模型和精选作品包也位于 `/files/`，不能把私有文件复制到公开目录。

- 服务：`xiangban-resource.service`，用户 `xb-resource`，监听 `127.0.0.1:55020`。
- 程序：`/srv/xiangban-resource/app`；数据：`/srv/xiangban-resource/data/`。
- 配置：`/etc/xiangban-resource/environment` 是 root 可读的 NUL 分隔 `KEY=value` 凭据，至少包括与论坛一致的 `RESOURCE_SECRET`。systemd 通过 `LoadCredential` 提供给 [`xiangban-resource-launch`](xiangban-resource-launch)；不要写入仓库或输出密钥。
- Nginx：TLS 站点包含 [`nginx-res.conf`](nginx-res.conf) 和 [`nginx-ideas.conf`](nginx-ideas.conf)。前者将上传和签名对象交给服务，后者提供沙箱播放器、展厅和内置游戏。论坛旧资源入口的代理模板见 [`nginx-files.conf`](nginx-files.conf)。
- 论坛图片和附件由 `xiangban-forum-images.service`（[`forum-image-cache.mjs`](forum-image-cache.mjs)，监听 `127.0.0.1:55021`）保存到 `data/forum-content/objects/<md5>.<ext>`。图片的公开访问在资源机逐次向论坛确认可见性；附件先在论坛校验阅读和购买权限，再签发短期下载链接，不能把这个目录设为公开静态目录。论坛仅允许资源机访问 [`nginx-forum-origin.conf`](nginx-forum-origin.conf) 的内部源站接口。
- 启用受限帖子的插图地址时，先更新资源机图片服务，再随论坛一起更新源站和 [`nginx-forum-redirects.conf`](nginx-forum-redirects.conf)。带签名的图片在资源机命中缓存时也会向论坛重新确认权限。
- 网页和手机版正文图片、附件先向论坛申请限时上传凭证，再直接上传到资源机；资源机核对大小和 SHA-256 并签发回执，由论坛校验回执后写入数据库。运营素材和旧上传接口由论坛转存到资源机。`data/forum-archive/` 是迁移时的私有快照，不是实时备份。
- 精选播放器、展厅和内置游戏分别位于 `/srv/xiangban-resource/idea-players-v1/`、`gallery-exhibits/`、`builtin-games/`；论坛静态网页资源位于 `/srv/xiangban-resource/forum-web/`，公开文件在 `/var/www/res.xiangban.xyz/`。具体更新方法见论坛 README。
- 论坛设置 `FORUM_RESOURCE_BASE_URL=https://res.xiangban.xyz`；资源服务回调 `https://chat.xiangban.xyz/api/internal/pack-uploaded`。

本地构建 Linux 产物后上传，再重启服务；不要在云服务器编译。验证 `/health`、封面、签名下载、未签名拒绝和实际上传回调，并用浏览器检查跨域作品。`services/server-resource/scripts/backup.sh` 备份社区服务的数据目录，包括论坛资源；公开文件、网页、播放器、展厅和内置游戏目录须另外做异地备份。配置和数据库备份需保存在受保护的位置。脚本需要另外配置备份目标，单机上的副本不能替代异地备份。

网站内置游戏为保留相对引用，以目录路径提供；更新后运行 `index-public-assets.py --source /srv/xiangban-resource/builtin-games --objects /srv/xiangban-resource/public-objects --manifest /srv/xiangban-resource/builtin-games-manifest.json --url-prefix https://res.xiangban.xyz/builtin-games/`，以 MD5 硬链接保存内容，并在清单中记录 SHA-256 与原路径。两目录须在同一文件系统上；同名对象会校验 SHA-256，冲突则停止。

### 发布桌面和 Android 共用的内置作品

1. 修改游戏源文件后，在仓库根目录运行 `python3 infra/resource/build-builtin-game-bundles.py --output /path/to/staging`。脚本生成以 MD5 命名的 ZIP，并更新仓库的分发清单。构建客户端时仍会核对源文件与清单。[分发清单](../../assets/game-packs/distribution.json)
2. 将 staging 中的 ZIP 同步到资源机 `/var/www/res.xiangban.xyz/files/`。使用 `rsync -a --no-perms --no-owner --no-group --ignore-existing`，保留旧 ZIP，并从清单内的每个 HTTPS 地址回读，核对字节数与 SHA-256。
3. 首次启用时在资源机更新 `nginx-ideas.conf`，执行 `nginx -t` 并重载 Nginx。把仓库的 `assets/game-packs/distribution.json` 上传为资源机同目录临时文件，例如 `/srv/xiangban-resource/builtin-games-distribution.json.new`。确认 Nginx 可读后，用 `mv` 原子替换 `/srv/xiangban-resource/builtin-games-distribution.json`。该文件位于网站游戏索引目录之外。
4. 从公开入口回读并比对内容，确认响应带有 `Cache-Control: no-cache`。用户首次升级到支持远端清单的客户端后，后续发布的游戏资源可在下次冷启动时生效。[公开分发清单](https://res.xiangban.xyz/builtin-games/distribution.json)

回滚时以同样方式原子发布上次的清单。桌面精选作品使用各自的分发描述，Android 随 APK 安装的作品也独立维护。

### 发布桌面 CUA Driver

小伴桌面冷启动从公开目录下载 CUA Driver，缓存命中直接复用。用 [prepare-runtime.mjs](../../libs/agent-tools/computer-use/scripts/prepare-runtime.mjs) 从固定官方版本准备 macOS ARM64 和 Windows x64。ZIP 根目录包含 `runtime.json`、`LICENSE` 和驱动程序，Windows 额外保留同目录的 `cua-driver-uia.exe`。Mac 只保留 ARM64，保留上游代码签名和执行权限。

用 ZIP 文件内容的 MD5 命名，按上面的公开文件流程同步到 `/var/www/res.xiangban.xyz/files/`。从公开 HTTPS 地址逐一回读，核对字节数及 SHA-256。更新[引擎清单](../../client/xiaoban-desktop/src-tauri/src/computer-runtime.json)时，`treeSha256` 按 ZIP 内普通文件的相对路径排序，依次写入 UTF-8 路径、一个 NUL 字节和文件 SHA-256 的 32 字节原始值，再对结果计算 SHA-256。资源目录保留旧哈希文件供已发布客户端使用。

溟月、锦鲤模型仍从同一公开目录分发，文件及哈希见[桌面模型清单](../../client/xiaoban-desktop/builtin-models.json)。

论坛公开网页资源更新后，同样对 `forum-web/` 运行索引脚本；不要对包含私有附件的 `forum-content/` 建立公开索引。更换网页产物时先同步资源机，再更新论坛的 HTML 并重启论坛，保留旧的带哈希文件以供已打开的页面使用。
