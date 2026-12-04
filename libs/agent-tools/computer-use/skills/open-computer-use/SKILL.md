---
name: open-computer-use
user-invocable: false
description: 用小伴内置的 CUA Driver 操作其他电脑应用。先用 list_windows 和 get_window_state 定位窗口，再用控件或坐标输入，通过 run_steps 完成并验证多步操作。
---

# 操作电脑

<!-- iFurySt/open-codex-computer-use: ownership marker for upgrading XiaoBan's previously installed copy. -->

通过工具列表中的 CUA Driver MCP 工具观察和操作指定应用。权限由小伴管理，使用工具当前的参数定义。

1. 用 list_windows 按应用名或 PID 列出窗口，根据窗口标题和内容确认目标的 pid 和 window_id。同名窗口通过内容或用户给出的标识区分。
2. 用 get_window_state 按 pid + window_id 获取控件树。找按钮等控件时可查询 query，并关闭 include_screenshot；画布和图标操作应使用目标窗口的新截图。窗口变化、弹窗或 token 过期后重新观察。
3. 优先使用 element_token 对按钮和文本框操作。目标没有可访问性控件时，再用目标窗口截图的像素坐标。默认保持后台操作；工具报告需要切到前台时，说明原因，在得到用户同意后使用 foreground。
4. 用 run_steps 提交顺序明确的步骤。用 wait_for 和 expect 验证关键控件，必要时用 observe 回读，或用 verify_state 单独验收。effect 为 unverifiable、suspected_noop 或 partial 时重新观察，不把事件已发出当作任务完成。
5. macOS 无边记绘图时，先确认目标窗口与画布，再选择钢笔。独立笔画在起笔前和收笔后分别发送 Escape，连续落点用 run_steps，最后一个点按需双击结束。出现弹窗或窗口改变时重新观察，核对新增笔画和周边内容。
6. 浏览器页面优先用 get_browser_state 及它返回的准备步骤，随后用对应的 browser 工具定位和交互。保护现有登录态，按工具返回的授权要求处理。

收到权限拒绝时先运行 computer_use_diagnose，看 engine.permissions。macOS 缺辅助功能或屏幕录制时用 request_accessibility_permission 打开小伴的系统授权设置，等待用户操作后复查。只有用户明确要求修复某项授权时，才调用 computer_use_repair_permissions。参数错误应对照工具 schema 修正。禁止通过脚本绕过系统授权。

发送消息、提交表单、删除、购买、授权或上传文件前先取得用户同意。用户停止任务后不再发动作；有动作结果不明时向用户说明。
