# 相伴云端工具箱前端（`tools.xiangban.xyz`）

仿 macOS 桌面交互的纯前端开源工具公益导航站。

- **定位**：上海云服务器托管极轻量静态导航入口（`tools.xiangban.xyz`），点击桌面圆角图标直接在新标签页全屏打开部署在资源机（默认 `https://res.xiangban.xyz/toolbox/<app>/`）上的真实纯前端开源工具。
- **零第三方依赖**：纯原生 HTML / CSS / ES Module，Node.js 直接构建与自检，无需 `npm install`。
- **首批收录工具**（均采用上游仓库官方 256×256 原版图标）：
  - `PhotoCraft`（`storytold/photocraft`，Rust + WASM）
  - `VectorCraft`（`storytold/vectorcraft`，Rust + WASM）
  - `PdfCraft`（`storytold/pdfcraft`，Rust + WASM）
  - `CADCraft`（`storytold/cadcraft`，Rust + WASM）
  - `Excalidraw`（`excalidraw/excalidraw`，纯前端）
  - `Draw.io`（`jgraph/drawio`，`?offline=1&lang=zh&splash=0` 纯离线模式）

## 桌面交互特性

- **单击启动**：点击桌面图标、底部 Dock 图标、Spotlight 回车或文件夹内图标，直接在新标签页全屏打开真实工具。
- **自定义文件夹**：
  - 拖拽一个应用图标叠加到另一个应用图标上自动合并新建文件夹，或拖进已有文件夹；
  - 右键空白桌面 →「新建文件夹」（或按 `⇧⌘N` / `Ctrl+Shift+N`）；
  - 点击文件夹弹出毛玻璃面板，可点击标题直接重命名、移回桌面、快捷放入其他桌面应用或解散文件夹。
- **本地记忆**：图标坐标、文件夹分组、文件夹名称与壁纸选择均保存在浏览器 `localStorage`，不上传服务器。
- **快捷键**：`⌘K` / `Ctrl+K` 呼出 Spotlight 搜索，`⇧⌘N` 新建文件夹，`ESC` 关闭弹层。

## 本地开发与验证

```sh
# 本地构建并自检产物（默认资源机地址 https://res.xiangban.xyz/toolbox）
npm --prefix client/toolbox-web test

# 指定自定义资源机地址构建
TOOLS_BASE_URL=https://res.xiangban.xyz/toolbox npm --prefix client/toolbox-web run build

# 本地预览（默认 http://127.0.0.1:4178/）
npm --prefix client/toolbox-web run dev
```

## 新增工具

1. 将官方图标放入 `src/icons/<id>.png`；
2. 在 `src/apps.json` 的 `apps` 数组中添加一条记录；
3. 运行 `npm --prefix client/toolbox-web test` 验证产物齐全。

## 部署

上海入口机和资源机的 Nginx 配置、静态工具包拉取脚本与 `rsync` 同步脚本见 [infra/toolbox/README.md](../../infra/toolbox/README.md)。
