---
name: xiaoban-site-release
description: 通过小伴管理站 API 上传客户端安装包，修改或上架 Windows、macOS、Android 官网下载版本，以及编辑、定时发布和撤下官网、桌面与 Android 公告。
---

# 小伴客户端发版与公告

在本机或经 SSH 登录的运维机运行本 Skill 的 `scripts/site_release.py`，使用 Python 3.9+。源站默认 `https://manager.xiangban.xyz`，可通过 `XIAOBAN_MANAGER_URL` 指向测试实例。管理账号和密码从 `XIAOBAN_MANAGER_USER`、`XIAOBAN_MANAGER_PASSWORD` 读取，只检查变量是否存在。脚本登录后在进程内保存会话。

下文用 `ops` 表示 `python3 <skill>/scripts/site_release.py`。所有命令输出 JSON。

## 客户端版本

1. 用 `ops list release` 查看现有版本，`ops checkout release 1.2.3 --output release.json` 取出指定版本或新建本地模板。
2. 编辑文件中的 `value`，填入 `notes`、带时区的 `publishedAt`，以及 `platforms` 中要维护的平台。沿用其他平台原值，保留 `expected` 供服务端比对。平台键为 `windows-x86_64`、`darwin-aarch64`、`darwin-x86_64`、`android-arm64`，旧记录还可能使用 `android`。
3. 已有本地安装包时，运行 `ops upload android-arm64 ./XiaoBan.apk`，将返回的平台项合并到 `value.platforms`。脚本对照服务端回执核验文件大小和 SHA-256。已有外部下载地址可直接填写平台项，例如 `{"url":"https://downloads.example.com/XiaoBan.apk"}`。一次上传的回执可复用。
4. 按下文保存或发布。发布结果含官网当前实际返回的各平台版本和下载地址。预发布版、较低版本和未来生效版本可能不在官网当前下载栏。

网站上架使用已有产物。需要构建签名安装包或发布客户端自动更新清单时，沿用仓库的手动 GitHub Actions 流程。

## 公告

使用 `ops list notice` 和 `ops checkout notice <公告ID> --output notice.json`。新公告使用稳定的英文或数字 ID，可包含连字符。编辑 `value.title`、`body` 和 `audience`。受众从 `website`、`desktop`、`android` 中选择；`startsAt` 和 `endsAt` 支持带时区的时间或 null。Android 弹窗还支持 `skippable`、`confirmText`、`cancelText`、`confirmUrl`。公开回读结果 `visible_to` 列出此刻实际展示该公告的受众。

## 保存与发布

```sh
ops edit release.json --state draft
ops edit release.json --state draft --apply
ops edit release.json --state publish --apply
ops edit notice.json --state withdraw --apply
```

`edit` 默认只输出差异。`draft` 保存草稿；`publish` 上架或更新线上记录；`withdraw` 撤下已保存记录。用户仅要求拟稿时交付文件或草稿，用户要求发布时使用 `publish`。同一文件可以在草稿保存后继续用于发布。更新已发布记录时，取出当前快照，修改后用 `publish`。

线上记录在本次编辑期间变化时，服务端拒绝覆盖。重新 checkout 到新文件，按用户意图合并差异。后端保存后脚本同步本地快照，并从公开接口核对结果。遇到超时先回读目标记录，保留已取得的上传回执。管理服务需支持带快照的版本保存和单条公告保存。
