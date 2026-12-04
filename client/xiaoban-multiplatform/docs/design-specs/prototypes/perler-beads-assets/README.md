# 豆豆工坊游戏素材

[移动端拼豆设计稿](../perler-beads-mobile.html)用于参考视觉和交互，[素材清单](manifest.json)提供图案、配色和共用贴图。四款图案使用 50 × 50 格，外观对应 2.6 mm 迷你豆。接入这四款时，格数和坐标以素材清单为准。

## 目录

```text
shared/
  workbench/       木质背景和透明钉板
  beads/soft-rim/  带柔光的圆孔豆粒、独立高光层与熨平豆格
levels/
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

`grid[row][col]` 的 `.` 代表空格，字母对应 `palette` 的颜色键。按格子的颜色键判定摆豆。草莓柯基含柯基和小草莓两个独立成片，`pieces` 给出各自的范围和局部掩码。掩码中的 `1` 属于该成片，`.` 为空。其余三款各成一片。

柯基和小草莓也各有一张独立的熨烫 PNG，位于 `levels/strawberry-corgi/pieces/`。用于图鉴时可以独立摆放。需要放回关卡原位时，将 `pieces[].sprite.offsetPx` 用作图片左上角坐标。

## 新增图案和外观

新增图案在 `levels/<图案 ID>/` 建目录，放入 `layout.json`、`placed.png` 和 `fused.png`，再在 `manifest.json` 的 `levels` 加一条记录。有独立成品的图案可在该关卡下放 `pieces/`，并在排布里标明贴图路径和位置。

新增豆粒外观在 `shared/beads/<样式 ID>/` 建目录。需要切换工作台外观时，在 `shared/workbench/` 存放对应图片，更新清单中的共用贴图路径。
