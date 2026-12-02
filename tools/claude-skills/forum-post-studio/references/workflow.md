# 格式与调用

## 安装与配置

把整个 `forum-post-studio` 文件夹复制到 `~/.claude/skills/`，或项目的 `.claude/skills/`。

```sh
python -m pip install -r <skill>/scripts/requirements.txt
```

在论坛 `/admin/editor-accounts` 创建或绑定编辑账号，生成专用创作令牌。默认只有导入权限；需要让 Claude 发布时勾选“允许本地直接发布”。将令牌通过本地环境变量管理，禁止写进 Skill、帖子或版本库。`FORUM_URL` 默认为 `https://chat.xiangban.xyz`，`FORUM_EDITOR_TOKEN` 必填。修改站点时使用最终 HTTPS 根地址。令牌不会发到重定向地址。

## 文件格式

每篇 Markdown 顶部使用以下元信息；`category` 必须使用 `context` 中的实际 slug。只支持这四个字段，避免正文元信息被静默忽略。

```markdown
---
id: ai-workflow-001
title: 把重复工作整理成可复用的 AI 工作流
category: "实际板块 slug"
tags:
  - AI提效
  - 工作流
---

这里是正文。

## 操作步骤

![工作流示意](images/workflow.png)
```

`id` 为固定且稳定的稿件编号，1–100 位字母、数字、点、下划线或连字符，同作者下唯一。不要在重试时换 id。标题 4–80 字，普通正文 10–20000 字；最多 5 个标签，每个最多 20 字。

配图相对于该 Markdown 定位，可用行内或引用式图片语法。文件名含空格时用 `![图](<images/my image.png>)`；不要给路径做 URL 编码，不支持 `../`。图片必须是 PNG/JPEG/GIF/WebP，默认每张最多 5 MB，每篇最多 20 张、合计 20 MB。每批 1–50 篇；ZIP 最大 100 MB，解压后总大小最大 80 MB，最多 500 个内容文件。目录只放 `.md` 与配图，选题表、导入报告和来源笔记放在外面。来源链接可直接放在文章末尾。

## 常用命令

```sh
python <skill>/scripts/forum_posts.py context
python <skill>/scripts/forum_posts.py recent --category <slug>
python <skill>/scripts/forum_posts.py validate ./posts
python <skill>/scripts/forum_posts.py pack ./posts --output ./batch-01.zip
python <skill>/scripts/forum_posts.py import ./posts --report ./batch-01-report.json
python <skill>/scripts/forum_posts.py show <稿件UUID> --output ./preview.html
python <skill>/scripts/forum_posts.py publish --report ./batch-01-report.json
python <skill>/scripts/forum_posts.py publish --id <稿件UUID>
```

`validate` 是离线格式检查，缺图和图片真实类型等由导入接口再次校验。`import` 对每篇独立报告结果，部分失败时退出码为 1，成功项保留。`publish` 重试原 ID 不会多发一篇。`--overwrite` 只更新待发布稿，不能修改已发布帖子；已发布内容使用下文的作者改帖命令。

未发布稿件和配图由受保护的接口返回，公开列表和搜索不会出现。后台的同一套渲染器用于预览和正式帖子。编辑正文后保存才能更新预览；发布的是保存的版本。

## 示例指令

- “查看论坛板块，给帖子较少的 AI 板块准备 5 篇教程，整理图片并导入后台待发布列表。”
- “创作 3 篇具体的软件使用技巧，输出 Markdown 和配图，打成 ZIP，先不要发布。”
- “发布这批已审核的稿件，失败项保留，返回帖子链接。”

## 普通文字帖

从站点公开的 `GET /api/categories` 读取启用且允许发帖的板块 ID。使用与改帖相同的 `FORUM_AUTHOR_TOKEN`，正文文件为 UTF-8 Markdown。先预览，使用输出的 `request_id` 发布同一篇帖：

```sh
python3 <skill>/scripts/forum_posts.py topic-create --category-id "$CATEGORY_ID" --title '本周更新说明' --body-file ./post.md
python3 <skill>/scripts/forum_posts.py topic-create --category-id "$CATEGORY_ID" --title '本周更新说明' --body-file ./post.md --request-id "$REQUEST_ID" --apply
```

普通作者接口支持纯文字。批量采编接口允许无图草稿入库，发布时要求 Markdown 正文引用至少一张随稿上传的配图。图片和 Markdown 一起放在目录内，再按目录导入。

## 修改已发布的帖子

设置 `FORUM_AUTHOR_TOKEN` 为原作者的账号中心 access_token，用户名密码登录入口为账号中心 `POST /api/auth/password/login`，请求字段为 `identifier`、`password`、`client_id: "forum-web"`。通过本机凭据管理器或环境注入令牌。创作令牌 `FORUM_EDITOR_TOKEN` 继续用于稿件导入和发布。

```sh
python3 <skill>/scripts/forum_posts.py topic-show https://chat.xiangban.xyz/t/123 --body-out ./topic.md
python3 <skill>/scripts/forum_posts.py topic-edit 123 --body-file ./topic.md --revision "$REVISION"
python3 <skill>/scripts/forum_posts.py topic-edit 123 --body-file ./topic.md --revision "$REVISION" --apply
```

`REVISION` 取读取原稿时返回的值。标题可用 `--title` 单独修改或随正文一起提交。首次读取输出到新文件；编辑该 Markdown 后预览差异。保存只针对本人可编辑的帖子，保留板块、标签、阅读权限和附件。遇到冲突时取新稿再合并，提交后脚本回读正式内容。受检查的 PATCH 请求需要配套的论坛服务版本，旧后端会拒绝该请求。

## 挂载可运行作品

本地 HTML、HTM 或 V2 应用/游戏 ZIP 调用仓库网页编辑器同一套转换和校验逻辑。使用 Node.js 22.13+，在仓库执行 `npm --prefix services/server-forum/web ci`。独立安装的 Skill 可用 `XIANGBAN_REPO` 指定包含该脚本的仓库。引用已发布的作品编号只需要 Python。

以下用 `forum` 表示 `python3 <skill>/scripts/forum_posts.py`。上传和改帖使用作者账号的 `FORUM_AUTHOR_TOKEN`，也可设置 `FORUM_AUTHOR_TOKEN_FILE` 指向只含令牌的本机私有文件。

```sh
forum work-publish ./小游戏.html
forum topic-show 123
forum topic-edit 123 --revision "$REVISION" --work ./小游戏.html
forum topic-edit 123 --revision "$REVISION" --work ./小游戏.html --work-receipt ./发布回执 --rights-ack --apply
```

新帖使用 `topic-create` 的相同作品参数，另加板块、标题、正文和发帖请求编号。已有作品可直接 `topic-edit 123 --pack-id 456 --revision "$REVISION" --apply`。挂载命令将作品链接放在正文第一段，保留后续原文。论坛会过滤新人正文链接，发布前核对作者能否发布链接。

单独上架作品使用 `forum work-publish ./作品.zip --work-receipt ./发布回执 --rights-ack --apply`。仅在作者拥有作品或已获授权时传 `--rights-ack`。每个作品使用自己的回执目录，放在稿件目录和 Git 仓库之外；它保存准备好的 ZIP 和各阶段的回执，上传过程中还可能含短期凭证。中断后使用原文件与回执目录重试，已登记作品会回读校验当前版本的 SHA-256。若帖子已被他人修改，重新取原稿并合并后，用原回执继续挂载。
