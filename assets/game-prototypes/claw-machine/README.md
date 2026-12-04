# 口袋娃娃机

打开本目录的 [index.html](index.html) 即可离线试玩。游戏用 Canvas 绘制带透视的机台，通过前后左右移动夹爪模拟街机操作。

玩法依据、后续抓持模型和分阶段验收项见[玩法调研与设计方案](GAME_DESIGN.md)。

- 首次进入获得 6 枚免费试玩币。点「投币」换取一次待玩次数，按「开始」后进入 25 秒瞄准。试玩币和待玩次数耗尽时，可以再领一组试玩币。
- 用手指或鼠标拖动摇杆。轻推微调，推到底快速移动，松开后摇杆回中。也可以轻点或按住方向按钮和键盘方向键，按空格或点击「下爪」。计时结束会在当前位置自动下爪。
- 地面准星显示夹爪的下降位置，玩偶身上的小圈标出实际夹点。绿圈表示对准，黄圈表示擦边，玩偶会在抬爪途中滑落。
- 玩偶进入取物口后计入收藏。点亮起的取物口可取走玩偶。抓取进度、余额和收藏保存在当前浏览器里，清空柜子后可以补货。
- 底部依次是「抓娃娃」「玩偶收藏」「我的」。查看其他页面时暂停瞄准，返回后续时。在「我的」可以查看余额和游玩记录，也可以调整音效。手机的操作台在柜窗下方，宽屏电脑上则在右侧。

## 本地验证

从仓库根目录启动静态服务器。

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory assets/game-prototypes/claw-machine
```

访问 `http://127.0.0.1:8765/`。先验证投币、开局、手动或自动下爪和取物，再测试切页暂停、刷新恢复和领取试玩币。手机可拖动摇杆，电脑也可使用键盘。

## 玩偶素材

[toys](toys/) 内的四张 WebP 来自内置 ImageGen 生成的透明精灵图，经裁切和压缩后用于机台和收藏。

```text
Use case: stylized-concept. Asset type: one 2×2 transparent game sprite atlas for an original browser claw machine. Make four separate, fully visible, seated toy plushes, each centered within its equal quadrant with ample transparent gutters at both center lines and generous blank margins. Top left: cream bunny with upright ears and blush pink ear lining. Top right: sunny yellow duckling with a soft orange bill. Bottom left: toasted caramel teddy bear with beige muzzle. Bottom right: mint green frog with little rounded raised eyes and pale green tummy. Front-facing at the same slightly elevated product-photo camera, compact poses, consistent toy scale, soft upper-left lighting, authentic velvety fleece and subtle seams, tiny black embroidered faces, cute glossy arcade-prize art direction. Each toy's silhouette is separate and fits entirely in its cell. True transparent alpha behind all four toys. No surface, stand, cast shadow, props, letters, numbers, grid lines, or branding.
```
