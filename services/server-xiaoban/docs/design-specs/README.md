# 小伴桌面官网设计预览（wallpaper.xiangban.xyz）

状态：设计参考（功能页/下载页已合入 `ProductFeatures.vue` 与 `ProductDownload.vue`，管理后台已合入 `services/server-xiaoban/web/src/views/admin/`），静态文件不参与生产构建。全端统一入口见[小伴设计稿总导航](../../../../docs/design-preview/index.html)。

## 小伴后台导航（manager.xiangban.xyz）

登录小伴管理后台后进入六个业务后台的导航页。设计沿用小伴控制台的侧栏和主题，桌面使用双列目录，手机使用单列。站内入口前往发版页，跨站入口在新标签页打开。[设计稿](prototypes/manager-navigation.html) · [在线预览](https://res.xiangban.xyz/files/design-preview/manager-navigation.html) · [正式入口](https://manager.xiangban.xyz/)

## 小伴产品门户（xiaban.xyz）

v2.2 已合入产品门户。顶栏、产品列表和页脚增加「开发者中心」入口。产品卡片归入「网站」筛选，使用暖白纸面与墨黑代码徽章封面。点击「看预览」可查看首页截图，点击卡片可打开 [小伴开发者中心](https://dev.xiaban.xyz/)。手机顶栏保留该入口。

「AI 订阅测评」封面并列 Gemini、ChatGPT 和 Claude 的官方应用图标。下方以时间轴示意重置监控，以 5 小时、每周和每月三个窗口示意额度测评。点击「看预览」可查看额度实测界面。[封面源文件](prototypes/assets/quota-subscriptions-cover/index.html) · [Gemini 图标来源](https://apps.apple.com/us/app/google-gemini/id6477489729) · [ChatGPT 图标来源](https://apps.apple.com/us/app/chatgpt/id6448311069) · [Claude 图标来源](https://apps.apple.com/us/app/claude-by-anthropic/id6473753684)

v2.1 已合入产品门户。产品列表和页脚末尾新增「AI 订阅测评」，归入「网站」筛选，卡片打开 `https://aireset.xiaban.xyz/`。设计稿支持切换 PC 与手机预览。[设计稿](prototypes/xiaban-matrix-portal.html) · [额度实测界面来源](../../../../docs/design-preview/prototypes/ai-quota-monitor.html) · [本地预览](http://127.0.0.1:1455/services/server-xiaoban/docs/design-specs/prototypes/xiaban-matrix-portal.html)

## 功能页 & 下载页 UI 重设计稿（v2.3 · PC + 移动 H5）

[功能页 & 下载页 UI 重设计稿](prototypes/features-download-redesign.html) 采用极简暖白 · 墨黑与「双星相伴 · 日落珊瑚」品牌点缀，覆盖 `/features` 与 `/download` 完整 PC 与移动 H5 体验：

- **功能页 `/features`**：首屏居中主视觉配 8 场景双端实机展台（控电脑 & 多模型、外部 Agent & 语音 MCP、专家市场 & 技能、3D 龙鱼 & 14 特效、8 款实时桌面组件、手机本地造作品、端侧语音 & 控电脑、原生社区 & 自由模型），下方分设电脑端旗舰能力 Bento 与手机端核心能力展示。
- **下载页 `/download`**：当前设备推荐主卡、带 OS 图标与体量的实体下载按钮、更新说明弹窗、一键复制 SHA-256、三步上手指南与加载骨架屏 / 网络异常状态模拟。

通过全端总导航一键预览（`python3 docs/design-preview/serve.py --open`），或单独启动本目录静态服务：

```sh
python3 -m http.server 1452 --bind 127.0.0.1 --directory services/server-xiaoban
```

- [功能页 PC 预览](http://127.0.0.1:1452/docs/design-specs/prototypes/features-download-redesign.html?page=features&device=desktop) · [下载页 PC 预览](http://127.0.0.1:1452/docs/design-specs/prototypes/features-download-redesign.html?page=download&device=desktop) · [功能页 H5 预览](http://127.0.0.1:1452/docs/design-specs/prototypes/features-download-redesign.html?page=features&device=mobile) · [下载页 H5 预览](http://127.0.0.1:1452/docs/design-specs/prototypes/features-download-redesign.html?page=download&device=mobile)

---

## 管理后台全模块 UI 重设计稿（v2.0 规范对齐版 · 6 套主题色 × 明暗）

[小伴官网管理后台重设计稿](prototypes/admin-console-redesign.html) 严格对齐小伴「方案四外壳（左 `--ui-tint` 侧栏 + 右浮起白色圆角内容面板）」「浅底白卡无描边控件」「描述不直接展示、统一放悬停提示」「标准 `xb-menu` / `⋯` 更多菜单」及 6 套官方主题色 × 明暗模式：

- **重构信息架构（IA）**：新增「运营总览」默认首页（待审壁纸队列、AI 目录、图源与代理状态），侧栏按「总览 / 内容与壁纸 / 产品与分发 / 基础设施」语义分组，支持 `⌘K` 快捷跳转。
- **无描边控件与标准浮层**：彻底清除原生 `<select>` 与灰色细描边，全部下拉菜单与卡片/行次要操作统一复用 `.xb-menu` 与 `⋯` 菜单；弹窗 24px 圆角、抽屉 20px 圆角，阴影仅给浮层。
- **高频业务提效**：壁纸图库画廊/列表双视图与底部浮动批量栏；采集工作台一键快采预设条；自定义上架桌面/手机预览；App 四平台矩阵（含 OS 矢量图标与 SHA-256 复制）；官网公告支持右侧 Android 弹窗实时预览；AI 模型弹窗采用紧凑单行模型编辑。

- [运营总览（浅色·小伴红）](http://127.0.0.1:1452/docs/design-specs/prototypes/admin-console-redesign.html?page=overview&theme=light&accent=red) · [壁纸图库（深色）](http://127.0.0.1:1452/docs/design-specs/prototypes/admin-console-redesign.html?page=wallpapers&theme=dark) · [采集工作台](http://127.0.0.1:1452/docs/design-specs/prototypes/admin-console-redesign.html?page=collector) · [官网与公告](http://127.0.0.1:1452/docs/design-specs/prototypes/admin-console-redesign.html?page=desktop) · [登录页](http://127.0.0.1:1452/docs/design-specs/prototypes/admin-console-redesign.html?mode=login)
