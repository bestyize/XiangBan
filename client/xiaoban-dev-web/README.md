# 小伴开发者中心

[dev.xiaban.xyz](https://dev.xiaban.xyz/) 提供小游戏、小程序与桌面资源格式、起步模板、外部 Agent Skills、ZIP 静态预检和内置宿主示例。

- 人类开发者可以阅读速查、下载模板，并在浏览器本地校验 ZIP。
- 外部 Agent 从 /llms.txt 发现规范、Schema、Skill 和 SDK；/llms-full.txt 提供合并后的创作参考。
- ZIP 预检与 Node.js 命令行校验器共用实现，覆盖压缩包结构和 CRC、路径、清单、入口、大小及部分素材和源码问题。验证通过后，仍需在目标客户端试用，并通过社区上传检查。
- 调试台的宿主示例加载内置计分作品，演示布局、生命周期、模拟断网与存档。上传 ZIP 仅用于静态校验。

## 本地构建

需要 Node.js 22+ 和 Python 3.10+，无外部编译依赖。

    npm test
    python3 -m http.server 8080 --bind 127.0.0.1 --directory dist

构建阶段从仓库运行时规范和桌面资源文档提取公开内容，并生成 /docs/、/skills/、/schemas/、/starters/ 和 /scripts/。部署时只同步 dist。详见[部署说明](../../infra/dev-portal/README.md)。

版式源文件及修订记录见[设计稿索引](docs/design-specs/README.md)。
