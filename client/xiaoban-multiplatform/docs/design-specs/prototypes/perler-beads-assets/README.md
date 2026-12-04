# 豆豆工坊游戏素材

[移动端拼豆设计稿](../perler-beads-mobile.html)用于参考视觉和交互，[素材清单](manifest.json)提供图案、配色和共用贴图。当前素材包含基线 4 款和 12·05 新增 32 款，共 36 款，均使用 50 × 50 格，外观对应 2.6 mm 迷你豆。接入时，格数和坐标以素材清单为准。

## 目录

```text
shared/
  workbench/       木质背景和透明钉板
  beads/soft-rim/  带柔光的圆孔豆粒、独立高光层与熨平豆格
levels/
  …                 12·05 新增 32 款
  strawberry-corgi/  草莓柯基与独立的小草莓成品
  strawberry-bunny/  草莓兔
  red-rose/          红玫瑰
  clockwork-puppet/  鲁班七号主题原创机关木偶
```

## 素材

| 文件 | 尺寸 | 用途 |
| --- | --- | --- |
| `shared/workbench/wood.png` | 1920 × 1080 | 木质桌面背景 |
| `shared/workbench/pegboard.png` | 1280 × 1280 | 透明底空钉板，含 2500 个钉位 |
| `shared/beads/soft-rim/bead.png` | 384 × 384 | 正视圆豆的基底，柔和的内缘和透明圆孔，可乘色 |
| `shared/beads/soft-rim/bead-highlight.png` | 384 × 384 | 圆豆的白色柔光层，与基底对齐叠加 |
| `shared/beads/soft-rim/fused-cell.png` | 384 × 384 | 平涂方形熨平豆，透明细孔，可乘色，可用于逐格熨烫动画 |
| `levels/*/placed.png` | 1280 × 1280 | 本关全部豆粒摆齐的透明图层 |
| `levels/*/fused.png` | 1280 × 1280 | 本关熨烫后的透明成品图层 |
| `levels/*/layout.json` | 50 × 50 格 | 逐格颜色、调色盘、用豆数量和成片信息 |

`manifest.json` 是入口。里面的路径以资产包根目录为基准。每关提供两种主题色，可用于关卡卡片、选中色和通关标记。

## 摆豆坐标

用 1280 × 1280 作为基准画布，原点在左上角。列号向右增加、行号向下增加，均从 0 开始。任意豆粒的中心为：

```text
x = 52 + 24 * col
y = 52 + 24 * row
```

背景铺在底层，钉板放在基准画布的 `(0, 0)`。摆单颗豆时，将共享豆粒图缩到 32 × 32，以中心对齐钉位，并用本关色表的 `hex` 乘色。这个画布尺寸包含豆粒周围的透明留白。染色后将 `bead-highlight.png` 按同一大小和位置以常规 Alpha 模式叠到圆豆基底上。叠加时高光保持白色。色盘也可复用两层贴图，绘制宽约 40 px 时可见豆粒直径约为 27 px。显示完整摆豆或熨烫结果时，可把对应图层直接对齐基准画布的 `(0, 0)`。

`grid[row][col]` 的 `.` 代表空格，字母对应 `palette` 的颜色键。按格子的颜色键判定摆豆。草莓柯基含柯基和小草莓两个独立成片，`pieces` 给出各自的范围和局部掩码。掩码中的 `1` 属于该成片，`.` 为空。其余基线图案和这批新增图案各成一片。

柯基和小草莓也各有一张独立的熨烫 PNG，位于 `levels/strawberry-corgi/pieces/`。用于图鉴时可以独立摆放。需要放回关卡原位时，将 `pieces[].sprite.offsetPx` 用作图片左上角坐标。

## 新增图案和外观

新增图案在 `levels/<图案 ID>/` 建目录，放入 `layout.json`、`placed.png` 和 `fused.png`，再在 `manifest.json` 的 `levels` 加一条记录。有独立成品的图案可在该关卡下放 `pieces/`，并在排布里标明贴图路径和位置。

新增豆粒外观在 `shared/beads/<样式 ID>/` 建目录。需要切换工作台外观时，在 `shared/workbench/` 存放对应图片，更新清单中的共用贴图路径。


## 12·05 新增图案

打开[离线图鉴](collection-1205.html)，可逐款对照 50 × 50 格图、摆齐效果和熨平成品。点击 PNG 可查看透明原图。这是供游戏接入的图案素材，不会自动出现在 assets/game-prototypes/perler-beads 的试玩关卡中。

| 系列 | 款数 | 题材 |
| --- | ---: | --- |
| 人物 | 5 | 水墨剑客、鲸鲸少女、云端小魔女、桃山灵猴、黄铜芽机器人 |
| 动物 | 5 | 红龙鱼、枫叶赤狐、抱贝海獭、竹间团团、月光水母 |
| 地标 | 6 | 富士山初晴、巴黎铁塔日落、海上鸟居、岬角灯塔、泰姬陵晨光、雪夜天文台 |
| 节日 | 7 | 元宵花灯、中秋捣月兔、万圣南瓜灯、圣诞雪景球、端午龙舟、花见三色团子、星夜假面舞会 |
| 自然与风景 | 6 | 雪山木屋、赤岩拱门、极光松林、银杏秋扇、林间蘑菇屋、极夜座头鲸 |
| 宇宙 | 3 | 土星冰环、星云观测窗、口袋宇航员 |

题材按 50 格缩略图的辨识度筛选：角色看剪影和表情，地标保留标志性结构，节日保留最相关的物件。先绘逐格轮廓和色块，再复用共用贴图渲染 PNG，不把照片或立绘直接缩小。水墨剑客和鲸鲸少女使用小伴自有题材，其余角色为原创或民俗原型再设计，未引入第三方动漫或游戏素材。下列链接只供工艺和形态参考，未复制原图或图纸。

- [Perler 迷你豆图纸示例](https://perler.com/blogs/projects/mini-beads-pins)：钉位、按色摆豆和成品细孔。
- [UNESCO 富士山](https://whc.unesco.org/en/list/1418/) · [美国国家公园管理局岬角灯塔](https://www.nps.gov/acad/planyourvisit/explore-bass-harbor-head-light-station.htm)：雪冠山体与岩岸灯塔的轮廓。
- [蒙特雷湾水族馆](https://www.montereybayaquarium.org/cams-videos/live-cams)：海獭抱物和水母的造型参考。
- [NASA 土星](https://science.nasa.gov/saturn/facts/) · [NASA 韦伯望远镜创生之柱](https://science.nasa.gov/asset/webb/pillars-of-creation-nircam-image/)：行星环与星云结构；图案为装饰性演绎。

逐格原稿为 [source-1205/designs.txt](source-1205/designs.txt)。使用 Python 3 和 Pillow 13.0，从素材目录运行 python3 source-1205/render.py，即可重建新增图案、清单条目及图鉴。

脚本保留最初四款及共用素材，检查新增图案在钉板边界内、格点正交连通和颜色数。布局中的色名是素材配色名，不是实体豆品牌货号；PNG 是透明素材，未做实际熨烫打样。
