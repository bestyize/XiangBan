# agent-computer-use-tools

小伴桌面的 CUA Driver stdio MCP 接入。工具包负责启动和验证连接，保留 MCP 图片与结构化结果；宿主管理版本下载、权限、聊天审批和工具注册。

## 分发与启动

当前固定 CUA Driver 0.73.0。源资产及 SHA-256 见 [runtime-lock.json](runtime-lock.json)。小伴桌面冷启动时，从自己的资源机后台准备对应版本。缓存缺失时验证 ZIP 的字节数、SHA-256 和解包后文件树，再原子写入桌面数据目录。

从仓库根准备发布资源。

```sh
node libs/agent-tools/computer-use/scripts/prepare-runtime.mjs --target aarch64-apple-darwin --output /path/to/staging/darwin-arm64
node libs/agent-tools/computer-use/scripts/prepare-runtime.mjs --target x86_64-pc-windows-msvc --output /path/to/staging/win32-x64
```

macOS 在 Mac 上裁剪到目标架构并检查 Cua AI 的原厂签名。Windows 包含主程序及 UI Automation 辅助程序，均校验 PE 架构。包内附上游 MIT 许可。打包上传及更新分发清单见[资源机部署说明](../../../infra/resource/README.md)。

启用后，小伴通过 `cua-driver mcp` 发现和调用工具。macOS 14 及以上由小伴启动 `serve --embedded` 私有进程，再用 stdio MCP 连接本地 socket。系统辅助功能和屏幕录制权限归属小伴。Windows 在当前已登录的图形桌面运行。小伴负责清理共享进程。客户端启动的驱动关闭自身遥测与更新检查，版本更新走小伴分发清单。

无边记连续落点沿用先定位、后执行、最后回读的流程。瞄准同一窗口后，用 CUA Driver 的 `run_steps` 顺序选笔、落点、退出钢笔，并回读结果。工具的实际参数以 MCP 清单为准。

## 验证

```sh
npm --prefix client/xiaoban-desktop run test:computer-use
node tools/cargo.mjs test --locked --manifest-path libs/agent-tools/computer-use/Cargo.toml
XIAOBAN_COMPUTER_USE_RUNTIME=/path/to/staging/darwin-arm64 node tools/cargo.mjs test --locked --manifest-path libs/agent-tools/computer-use/Cargo.toml real_bundled_engine_discovers_tools -- --ignored
node tools/cargo.mjs test --locked --manifest-path client/xiaoban-desktop/src-tauri/Cargo.toml --bin xiaoban-desktop computer_runtime
```

真实握手测试在本机启动驱动，只读取工具目录和诊断权限状态。

### 1.1.5 实机验证

以下是替换前 Open Computer Use 的历史记录。

2026-11-23 在 Apple Silicon、macOS 27.2.1 上，通过小伴打包并签名的引擎测试。MCP 发现 11 项工具。引擎升级后，两项原有系统授权均有效。

| 场景 | 独立回读结果 |
| --- | --- |
| 目标 AppKit 窗口被另一应用的测试窗口盖住 | 读到了目标控件树及截图。`set_value` 写入中文，`sky_key` 输入中文，`select_text` 选中子串后成功替换。遮挡窗口中的文字和计数均未改变，采样期间前台应用、鼠标位置及剪贴板变更计数均保持不变。 |
| 遮挡下的原生按钮 | 对相同按钮，1.1.2 和 1.1.5 的 `sky_click` 都返回了窗口状态，按钮计数仍为 0。改用无障碍点击后，两版计数均变为 1。测试应用没有“编辑”菜单，后台 `Cmd+A` 后输入仍然追加；精确选区替换通过。 |
| 同一应用有两个同名窗口 | 给定非默认窗口的实际 ID，用 `query(window_id)` 取得该窗口控件编号，写入文字并点击按钮。指定窗口的计数由 0 变为 1，另一窗口的文字和计数保持原样。此项验证从已知窗口 ID 定位控件，自动识别用户指哪份同名文档仍需单独验收。 |

同机、同一简单窗口、同一持久 MCP 连接，每种模式预热后连续读取 5 次。完整状态读取中位数为 1.1.2 **46.2 ms**、1.1.5 **32.7 ms**。1.1.5 设置 `include_screenshot: false` 后为 **11.6 ms**，响应中没有图片。这些数字只计引擎调用，聊天中模型往返及宿主的逐步权限检查需单独计时。

Windows x64 和 ARM64 的 1.1.5 产物均通过打包与架构校验，Windows 桌面交互尚待实机验证。

2026-11-24 在 macOS 无边记的真实测试画板上，从小伴聊天发送指令，在已有横线下方新增一条 180 像素的独立横线。一次读取窗口、一次连续操作完成。单次实测中，发送后 53.9 秒开始读取窗口，79.9 秒派发绘图，83.4 秒收到结果图，含前置初始化和两次人工确认。选笔、落点、退出钢笔并回图合计 3.44 秒。绘图期间按约 50 毫秒间隔采样，64 个样本中的电脑角标均位于目标窗口左上方，无边记保持在后台，前台应用和系统鼠标位置均无变化。速度随服务商、历史上下文和确认时间变化。
