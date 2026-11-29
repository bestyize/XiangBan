# 《快乐大消除》音频设计（AUDIO_DESIGN）

> 适用：Xiaoban V2 协议竖屏三消，离线优先。目标是做出《开心消消乐》那样阳光、解压的 BGM 和逐级升高的连击播报，主题落在「云端浮空岛 × 果冻萌宠」。
> 硬约束：音频总包体 ≤ 1.0 MB（本方案目标 < 750 KB）；首次 `pointerup`/`touchend` 或宿主 `show` 时解锁 AudioContext；`hide` 时 300 ms 淡出后 `suspend()`。

---

## 1. 总体听觉风格与 3 轨混音总线

### 1.1 听觉方向
| 维度 | 取向 | 避免 |
| --- | --- | --- |
| 情绪 | 晴天、轻松、"再来一局" | 紧张、电子噪声、低频压迫 |
| 音色 | 木质打击（马林巴、木琴、木鱼）、尤克里里、风铃、软贝斯 | 失真合成器、重鼓、铜管齐奏 |
| 空间 | 小房间混响（0.6–0.9 s，湿度 12%），像露天草地 | 大厅长混响，会糊掉连击音效 |
| 频段分工 | BGM 主要在 200 Hz–3 kHz；SFX 在 1–6 kHz 突出；语音在 1.5–4 kHz 有临场感 | 三者同时抢 2–3 kHz |

主题对应关系：浮空岛用风铃和高音马林巴表现"轻盈、悬浮"；冰屋派对用木琴和清脆高音表现"冰晶感"；果冻萌宠的 SFX 加入弹性滑音（pitch bend 上滑 +3 半音，40 ms）。

### 1.2 总线拓扑
```
bgmBus  (Gain 0.42, 目标 -18 LUFS) ─┐
sfxBus  (Gain 0.85, 目标 -12 LUFS) ─┼─> masterBus ─> DynamicsCompressor(软限幅) ─> destination
voiceBus(Gain 1.00, 目标 -10 LUFS) ─┘
```
- masterBus 软限幅参数：`threshold -6 dB`、`knee 12`、`ratio 4`、`attack 0.003`、`release 0.25`。
- 自动压低（Ducking）：语音开始时，`bgmBus` 在 50 ms 内降 5 dB（×0.562）；语音结束后在 220 ms 内恢复。
  ```js
  function duck(ctx, bgmBus, base, durSec) {
    const g = bgmBus.gain, t = ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(base * 0.562, t, 0.05 / 3);          // 50ms attack
    g.setTargetAtTime(base, t + durSec, 0.22 / 3);          // 220ms release
  }
  ```
- SFX 不触发压低。连击音效与语音在频段上已错开，二者可以叠放。

---

## 2. 分场景背景音乐（BGM 与动态层）

### 2.1 选关与首屏曲《晴空云岛漫步》
| 项 | 规格 |
| --- | --- |
| 调性 / 速度 / 拍号 | F 大调，104 BPM，3/4（华尔兹式轻摇） |
| 长度 | 24 小节，约 41.5 s，首尾无缝循环 |
| 配器 | 尤克里里分解和弦（主）、柔和马林巴旋律、风铃每 4 小节扫一次、软低音每小节第 1 拍 |
| 和声 | `F – C/E – Dm – Bb – F/A – Gm7 – C7 – F`，每 3 小节一组，第 24 小节停在 C7 以接回开头 |
| 场景钩子 | 狐狸船长热气球移动到新岛时，补一个风铃上行琶音（F5–A5–C6，SFX 总线） |

### 2.2 对局主题曲《阳光冰屋节拍》
| 项 | 规格 |
| --- | --- |
| 调性 / 速度 / 拍号 | C 大调，116 BPM，4/4，与 `audio.js` 的 C 五声音阶同调 |
| 长度 | 32 小节，约 66.2 s，结构 A(8)–B(8)–A'(8)–C(8) |
| 配器 | 木琴主旋律（C5–A6 区间）、软木贝斯（C2–G3）、沙锤十六分音符、反拍响指、第 2/4 拍轻拍手 |
| A 段 | `C – Am – F – G`，木琴旋律只用五声音（C D E G A），给连击音效留空间 |
| B 段 | `F – G – Em – Am`，马林巴对位加入，沙锤停 2 小节作为呼吸 |
| C 段 | `Dm7 – G7 – Cmaj7 – A7(→Dm)`，主旋律降八度并加长音，降低循环疲劳 |
| 混音 | 旋律 -3 dB，相对 SFX 再低 2 dB，确保消除声始终最清楚 |

### 2.3 动态状态联动
| 状态 | 触发 | 处理 |
| --- | --- | --- |
| 普通对局 | 默认 | 全部层，1.00× |
| 剩余步数紧张 | `movesLeft <= 5` | 叠加木鱼脉冲（每拍 1 次，C5/G4 交替，-14 dB）；速度改为 1.08×（`playbackRate` 或音序器 BPM 125）。下一小节起生效，不在小节中间突变 |
| Bonus Time | 目标完成、开始剩余步数转特效 | 1.14×（132 BPM），整体移调 +2 半音（D 大调），叠加烟花式上行琶音层，结束时接胜利 Stinger |
| 场景切换 | 选关 ↔ 对局 | 400 ms 等功率交叉淡化（`cos/sin` 曲线） |
| 胜利 Stinger | 结算出现 | BGM 200 ms 淡出 → `stinger-win`（C 大调 I–IV–V–I 木琴加风铃，约 2.4 s） |
| 失败 Stinger | 步数耗尽未达成 | BGM 300 ms 淡出 → `stinger-lose`（Am–F–G 柔和下行，约 2.0 s，不用"嘲讽"音色） |
| 暂停 | 打开暂停面板 | `bgmBus` 用 250 ms 降到 ×0.25，不停播 |

---

## 3. 经典语音播报系统

### 3.1 声线人设
- 清甜、有元气的萌系主播，少年少女都可以，偏中性的阳光感。咬字干脆清亮，句尾稍微上扬，带一点微笑共鸣。
- 每条 0.5–1.4 s；句首无气声，前后静音各裁到 ≤ 30 ms。
- 后期链：高通 120 Hz → 3 kHz 处 +2.5 dB 临场感 → 轻度广播压缩（ratio 3:1，GR ≈ 4 dB）→ 响度归一到 -10 LUFS，峰值 -1 dBTP。
- 连击阶梯靠能量递增：Nice 平稳，Unbelievable 音高 +3 半音并拖出尾音。

### 3.2 台词与触发矩阵
| 文件名 | 触发条件 | 经典中英双语版 | 纯中文元气版 | 优先级 | 冷却 |
| --- | --- | --- | --- | --- | --- |
| `voice-nice` | 单波连击 = 2 | "Nice!" | "不错哦！" | P3 | 1.1 s |
| `voice-good` | 连击 = 3 | "Good!" | "好棒！" | P3 | 1.1 s |
| `voice-great` | 连击 = 4 | "Great!" | "太厉害啦！" | P2 | 1.1 s |
| `voice-amazing` | 连击 = 5 | "Amazing!" | "超级厉害！" | P2 | 1.1 s |
| `voice-unbelievable` | 连击 ≥ 6 | "Unbelievable!" | "简直不可思议！" | P1 | 1.1 s |
| `voice-bird` | 合成或引爆魔力鸟 | "Magic Bird!" | "魔力鸟出动！" | P1 | 4 s |
| `voice-super` | 两个特效组合触发（6 种组合任一种） | "Super Combo!" | "超级大爆炸！" | P1 | 3 s |
| `voice-ice-clear` | 18 块冰全部清除 | "Ice Cleared!" | "冰块全清啦！" | P1 | 每局 1 次 |
| `voice-start` | 开局棋盘落定后 600 ms | "Let's go!" | "加油，开消吧！" | P2 | 每局 1 次 |
| `voice-low-moves` | `movesLeft` 第一次变为 5 | "5 moves left!" | "只剩 5 步啦！" | P2 | 每局 1 次 |
| `voice-bonus` | 进入 Bonus Time | "Bonus Time!" | "奖励时间到！" | P0 | 每局 1 次 |
| `voice-win` | 胜利且三星 | "Excellent! Three Stars!" | "大获全胜，三颗星！" | P0 | 每局 1 次 |
| `voice-retry` | 失败且目标完成度 ≥ 80% | "So close! Try again!" | "就差一点点，再来一次！" | P0 | 每局 1 次 |

默认使用「经典中英双语版」，即连击和高光用英文短词，最接近开心消消乐的记忆点。设置里可切换「纯中文元气版」，资源目录分为 `voice/en/` 和 `voice/zh/`，文件名相同。

### 3.3 防叠音调度器规则
1. **按波次汇总**：一次交换引起的级联结算全部结束（`cascadeSettled`）后，才取本波最高连击阶梯，只播 1 条。级联过程中不播连击语音。
2. **高光合并**：同一波里同时出现连击和高光（如魔力鸟），只播优先级更高的一条；同优先级时高光优先。
3. **全局冷却**：任意两条语音的起播间隔 ≥ 1.1 s。P0 不受冷却限制。
4. **打断**：P0 可打断正在播的 P1–P3（被打断的语音 60 ms 淡出）；P1 只能打断 P3；同级不打断，新请求丢弃。
5. **队列**：最多排队 1 条，且只排 P0/P1；超过 1.5 s 未播则过期。
6. **自动压低**：每条语音起播时调用 `duck(ctx, bgmBus, bgmBase, buffer.duration)`。
7. **静音状态**：语音开关关闭时，调度器照常记录冷却，但不解码不播放，避免重新打开后立刻连续播报。

```js
const PRI = { P0: 0, P1: 1, P2: 2, P3: 3 };
function requestVoice(id, pri) {
  const now = ctx.currentTime;
  if (current && PRI[pri] >= PRI[current.pri] && now < current.end) return enqueue(id, pri);
  if (pri !== 'P0' && now - lastStart < 1.1) return enqueue(id, pri);
  if (onCooldown(id, now)) return;
  if (current) current.stop(60);
  current = playVoice(id, pri); lastStart = now;
}
```

---

## 4. 与现有 `audio.js` 的和声对齐与双开关

### 4.1 音阶对齐
- `audio.js` 统一使用 C 大调五声音阶：`C D E G A`（MIDI 60 62 64 67 69，向上扩展到 72–81）。
- `playMatch(combo)`：第 n 级连击取 `scale[min(n-1, 9)]`，音高随连击逐级上升，与 BGM A 段的五声旋律相容，任何时刻都不会出现半音冲突。
- Bonus Time 移调 +2 半音时，SFX 通过 `transpose = 2` 一起移调到 D 五声（D E F# A B）。
- `playWin` 改为以 C–E–G–C 结尾，与胜利 Stinger 同和弦；`playLose` 结尾落在 A 音，对应失败 Stinger 的 Am。
- 所有现有 SFX 输出从 `ctx.destination` 改接到 `sfxBus`。

### 4.2 双开关
| 开关 | 控制 | 位置 |
| --- | --- | --- |
| 音乐 `music` | `bgmBus` 增益 0 ↔ 0.42（150 ms 渐变） | 暂停面板 |
| 音效与语音 `sfx` | `sfxBus` 和 `voiceBus` | 暂停面板 |
| 顶部静音按钮 | 一键关闭两者；再次点击恢复到静音前的两个开关状态 | 顶栏 |

- 持久化：`host.saveState({ audio: { music: true, sfx: true, voiceLang: 'en' } })`，启动时读取，缺失时默认全开。
- 顶部静音图标状态：两项都关显示静音图标；只关一项显示半音量图标。

---

## 5. 离线包体预算与落地方案

### 5.1 文件清单与编码
| 文件 | 内容 | 编码 | 估算大小 |
| --- | --- | --- | --- |
| `audio/bgm-menu-loop.mp3` | 《晴空云岛漫步》24 小节，41.5 s | 80 kbps 立体声 MP3（96 kbps 会达到约 500 KB，超出 BGM 预算） | ~415 KB |
| `audio/bgm-battle/*.mp3` | 《阳光冰屋节拍》不预渲染成整曲：由 WebAudio 音序器按音符数据实时演奏，只打包木琴、马林巴、软贝斯、沙锤、响指、木鱼、风铃的单音采样 | 64 kbps 单声道，每个 0.3–1.2 s | ~140 KB |
| `audio/stinger-win.mp3`、`stinger-lose.mp3` | 胜利 / 失败短尾 | 64 kbps 单声道 | ~40 KB |
| `audio/voice/en/*.mp3` | 13 条语音（默认包） | 48 kbps 单声道，24 kHz | ~6–12 KB/条，约 120 KB |
| `audio/voice/zh/*.mp3` | 13 条纯中文语音 | 同上 | 约 140 KB（中文句子略长） |
| **合计** |  |  | **约 715–855 KB**，见下方说明 |

预算说明：默认包（菜单曲 + 对局采样 + Stinger + 英文语音）约 715 KB，满足 < 750 KB。如果中文语音包也随包下发，总计约 855 KB，仍低于 1.0 MB 硬上限；需要守住 750 KB 时，中文包改用 40 kbps 编码（约 115 KB），或只放一种语言。

为什么对局曲用实时音序器：32 小节的整曲按 96 kbps 立体声约 795 KB，单独就超预算。音序器方案还顺便支持 1.08×/1.14× 变速、+2 半音移调和木鱼层叠加，不会有采样变速带来的音色失真。

### 5.2 第一步：用本机 Qwen3-TTS 生成萌系语音
1. 选一个清甜、明亮的音色，语速设为 1.1，情绪提示词写「开心、元气、主播播报」。每条生成 6 个候选，挑咬字最清楚、尾音上扬最自然的一条。
2. 连击 5 条按顺序听，确认能量逐级升高；如果不够，用 ffmpeg 在后期给 Amazing/Unbelievable 加音高（+1 到 +3 半音）。
3. 后期批处理：
   ```sh
   ffmpeg -i raw/voice-great.wav -af "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,highpass=f=120,equalizer=f=3000:t=q:w=1.2:g=2.5,acompressor=ratio=3:threshold=-18dB:attack=5:release=80,loudnorm=I=-10:TP=-1:LRA=5" -ac 1 -ar 24000 -b:a 48k voice/en/voice-great.mp3
   ```
4. 检查：每条时长在 0.5–1.4 s 范围内，文件 ≤ 12 KB。

### 5.3 第二步：WebAudio 音序器与轻采样 BGM
1. 用本机合成器或 WebAudio 离线渲染（`OfflineAudioContext`）制作单音采样，每件乐器只录 1–2 个音高，运行时用 `playbackRate` 移调（上下不超过 ±7 半音，避免音色变假）。
2. 对局曲写成音符数据 `battleTheme = { bpm: 116, bars: [...] }`，用前瞻调度（每 25 ms 检查，提前 100 ms 排程）保证循环无缝。
3. 菜单曲用同一套音序器渲染到 `OfflineAudioContext`，导出 WAV 后用 ffmpeg 编码：
   `ffmpeg -i menu.wav -af loudnorm=I=-18:TP=-1.5 -b:a 80k bgm-menu-loop.mp3`。循环点用 `AudioBufferSourceNode.loopStart/loopEnd` 指定，绕开 MP3 编码器在首尾补的静音。
4. 运行时加载：首屏只加载菜单曲和英文语音；对局采样在选关页空闲时预加载；中文语音包在用户切换语言后才加载。
5. 验收清单：
   - 连续触发 10 次 6 连击，任何 1.1 s 窗口内最多 1 条语音
   - 语音期间 BGM 降 5 dB 并能复原
   - `hide`/`show` 后音乐从原位置淡入继续
   - 两个开关重启后状态保持
   - `assets/game-packs/happy-match/audio/` 默认包总大小 < 750 KB
