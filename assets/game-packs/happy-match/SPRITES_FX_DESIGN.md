# 《快乐大消除》角色动效、消除与高能特效设计规范

本文档记录 `assets/game-packs/happy-match` 落地的新版 7 只手绘厚涂风格萌宠、连续面部网格变形动画引擎（`pet-sprites.js`）、贴合剪影的高能蓄能态与消除释放特效规范，与交互演示稿 [pet-sprites-spec.html](./pet-sprites-spec.html)、主界面设计稿 [design-spec.html](./design-spec.html)、选关设计稿 [level-select-spec.html](./level-select-spec.html) 及音频文档 [AUDIO_DESIGN.md](./AUDIO_DESIGN.md) 配套。

---

## 1. 渲染架构与零依赖特性

- 核心模块：`./pet-sprites.js`（无任何外部运行时依赖，兼容 Web 协议 2 与论坛 CSP `img-src 'self' data: blob:`）。
- 渲染管线：7 只角色的厚涂原画以矢量化 SVG 路径内嵌于 `pet-sprites.js`，运行时按物种本地光栅化为共享纹理，整盘角色与高能光效共用同一个 **WebGL 画布**（不支持 WebGL 时自动回退到同等连续面部网格变形的 Canvas 2D）。
- UI 静态图标：同源 256×256 透明底 PNG 存放于 `./assets/pet-*.png`，用于首页萌宠巡游、热气球、关卡目标芯片、飞向目标动画及设计稿展示，保证全站与对局内画风 100% 一致。

## 2. 七只角色与专属网格动效

所有角色在棋盘待机时自动执行柔和呼吸、错峰眨眼与轻微视线转动；点击/选中触发 `pet.play('tap')` 专属反馈，落地触发 Q 弹压缩回弹曲线（`pet.landing`）。

| 游戏 ID | `PetSprites` ID | 角色名称 | 主色 | 轻触专属动作 | 静态图标 |
| --- | --- | --- | --- | --- | --- |
| `fox` | `fox` | 元气小狐狸 | `#FF8D47` | 歪头抖耳、暖橘蓬松颊毛弹动 | `./assets/pet-fox.png` |
| `frog` | `frog` | 呆萌小青蛙 | `#91C83E` | 张嘴蹦高、大眼丘活泼弹跳 | `./assets/pet-frog.png` |
| `chick` | `chick` | 软萌小黄鸡 | `#FFC234` | 拍翅轻跳、挑眉俏皮叽叽笑 | `./assets/pet-chick.png` |
| `hippo` | `hippo` | 蓝莓小河马 | `#66A6F8` | 鼻吻鼓起、落地轻轻压扁 | `./assets/pet-hippo.png` |
| `owl` | `owl` | 紫芋猫头鹰 | `#B485E0` | 歪头张望、羽耳舒展 | `./assets/pet-owl.png` |
| `sheep` | `sheep` | 棉花糖小羊 | `#EEA5BD` | 垂耳轻摆、柔粉云朵卷毛摇曳 | `./assets/pet-sheep.png` |
| `bird` | `rainbow` | 魔力彩虹鸟（5连） | 棱镜虹彩 | 振翅浮动、折射星芒与虹彩粒子 | `./assets/pet-bird.png` |

## 3. 高能蓄能态与消除释放特效

蓄能描边基于角色原画的距离场（Distance Transform）自动生成，**严格贴合角色轮廓并随网格一起变形**，彻底告别生硬遮脸条纹；减少动态效果（`prefers-reduced-motion`）模式下保持稳定亮度。

| 引擎特殊态 | `PetSprites` `power` | 待机蓄能视觉 | 释放与连消表现 |
| --- | --- | --- | --- |
| `stripe-h`（4连横） | `horizontal` | 贴合剪影白光描边 + 左右摇摆 + 双侧金色箭头 | 从中心向两侧疾射金色整行光束、命中碎片飞溅与轻微横向震盘 |
| `stripe-v`（4连竖） | `vertical` | 贴合剪影白光描边 + 上下弹动 + 两端蓝色箭头 | 从中心向上下推进水蓝整列光束、命中碎片飞溅与轻微纵向震盘 |
| `bomb`（L/T形） | `area` | 贴合剪影白光描边 + 径向光点与呼吸光环 | 蓄力鼓起后释放 3×3（或双炸弹 5×5）玫金冲击波、帧停顿与震盘 |
| `bird`（5连） | `magic` | 贴合剪影金黄色描边 + 晶体辉光与交错星轨 | 交换普通萌宠射出弯曲七彩虹光追踪全盘同色；双魔力鸟合击扫出全盘虹彩波纹 |

### 普通消除与双特效接力

- **普通三消 / 连锁**：通过 `stage.popMatches(grid, cells, combo)` 触发果冻压缩起跳消除、糖果粒子抛物线飞溅与中心高光闪耀。
- **高能接力与双特效组合**：支持 `stage.release(source, grid, { partner, chain: true, radius })` 链式引爆，同时叠加 `fx.js` 处理直线+炸弹 3×3 巨型十字激光、双炸弹 5×5 巨爆、魔力鸟转化全屏同色特效及锤子定点敲碎。

## 4. 五种异形棋盘布局（与角色出场池）

| 关卡 | 名称 | 棋盘形状 | 有效格 | 出场萌宠池 |
| --- | --- | --- | --- | --- |
| 第 1 关 | 青草初遇 | `classic` 经典切角 | 60 格 | 狐狸、青蛙、小鸡、河马、小羊 |
| 第 2 关 | 露珠薄冰 | `diamond` 星光菱形 | 52 格 | 狐狸、青蛙、河马、猫头鹰、小羊 |
| 第 3 关 | 阳光冰屋派对 | `courtyard` 阳光庭院（中央 2×2 镂空） | 56 格 | 狐狸、青蛙、小鸡、河马、猫头鹰 |
| 第 4 关 | 双层冰霜曲 | `hourglass` 云桥沙漏 | 52 格 | 狐狸、青蛙、小鸡、猫头鹰、小羊 |
| 第 5 关 | 云岛星光宝箱 | `clover` 四叶云岛 | 48 格 | 全部 6 只普通萌宠齐聚 |
