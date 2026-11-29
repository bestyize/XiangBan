---
name: xiaoban-app-studio
description: Create and validate Xiaoban runtime protocol 2 game and app ZIPs. Use for 小伴小游戏、小程序、工具、测评 or importing a Web work into 小伴应用. Use xiaoban-pack-studio for desktop wallpapers, effects, widgets, and pets.
---

# 小伴应用与小游戏创作

优先读 [运行时规范](references/app-runtime-v2.md) 和 [创作简明规则](references/app-runtime-ai-brief.md)。如果只拿到了这份 Skill，可从 [开发者入口](https://dev.xiaban.xyz/llms.txt) 读取同一套文档和模板。

1. 根据用户需求选择小游戏（kind: game）或工具、测评（kind: app），确定方向、输入方式和需要的能力。选择对应的起步模板，或在用户指定的工作目录新建作品。
2. 把 manifest.json、HTML、脚本和素材放在同一个项目目录。清单使用 schemaVersion: 3 和 runtimeProtocol: 2，引用包内方形图标和 16:9 封面，路径使用相对地址。
3. 背景铺满视口，控件避开实际安全区和宿主胶囊。利用浏览器历史处理作品内返回。首屏完成后调用 xb.ready()，在 hide 时暂停，并随进度变化写入 xb.storage。使用 xb.can() 探测声明的能力。
4. 压缩目录内文件，让 manifest.json 位于 ZIP 根目录。运行 Node.js 22+ 命令 node scripts/xiaoban-pack-check.mjs /path/to/work.zip，修复阻断项后再验证目标客户端。若只拿到了本文件，从 [开发者中心下载校验脚本](https://dev.xiaban.xyz/scripts/xiaoban-pack-check.mjs)。
5. 交付 ZIP 路径、导入入口、已做的验证和需要用户确认的宿主能力。Android 和桌面可在应用页导入，社区发布另有上传检查。
