---
name: xiaoban-pack-studio
description: 为小伴桌面创作 V2 ZIP 资源包，涵盖动态壁纸、粒子或 HTML 桌面特效、桌面组件和桌面伙伴。用户要制作或检查这些可导入的装扮资源包时使用。游戏和工具使用 xiaoban-app-studio。
---

# 小伴桌面资源包创作

先读 [资源包格式](references/resource-pack-format.md)，查看 V2 清单和所选类型的限制。缺少本地引用文件时，从 [开发者入口](https://dev.xiaban.xyz/llms.txt) 获取。

| 类型 | kind | 内容 |
| --- | --- | --- |
| 动态壁纸 | wallpaper | 自包含的 HTML，覆盖桌面、可离线运行 |
| 桌面特效 | effect | [粒子 JSON](references/effects.md) 或透明叠加层 HTML，社区 ZIP 使用粒子 JSON |
| 桌面组件 | widget | 自包含的 HTML 卡片，透明外沿，按配置尺寸展示 |
| 桌面伙伴 | pet | [主题 JSON](references/pets.md)，图片可放在 assets/ |

1. 在用户指定的目录创作。根目录的 manifest.json 使用 schemaVersion: 3，设置 kind 和指向包内文件的 entry，省略 runtimeProtocol。HTML 类型按格式填写名称和标识等字段。JSON 特效和伙伴在入口数据中提供 ID 和名称。
2. HTML 作品把样式和脚本内联，检查纯离线运行。特效优先参考 [粒子范例](references/effect-pack-example.json)。伙伴按主题格式组织图形、素材和姿态。
3. 压缩目录内文件，让 manifest.json 位于 ZIP 根目录。用 Node.js 22+ 运行 node scripts/xiaoban-pack-check.mjs /path/to/work.zip。仓库工作区或精简副本没有脚本时，可 [下载校验器](https://dev.xiaban.xyz/scripts/xiaoban-pack-check.mjs)。通过后在桌面对应资源页导入预览。
4. 交付 ZIP 路径、对应的导入入口和验证结果。发布到社区时再按用户指示准备封面或作品介绍。
