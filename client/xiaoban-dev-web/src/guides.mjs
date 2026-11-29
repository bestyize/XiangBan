export const guides = {
  'runtime-v2': {
    title: '应用与小游戏规范',
    items: [['运行时协议', '2'], ['清单版本', '3'], ['ZIP 与解压总量', '各 100 MiB'], ['文件数 / 单文件', '3000 / 50 MiB']],
    content: '<p>小游戏使用 <code>kind: "game"</code>，工具和测评使用 <code>kind: "app"</code>。入口默认为 <code>index.html</code>，资源用包内相对路径引用。</p>'
      + '<h2>应用包结构</h2><pre class="code-block">manifest.json   根目录清单\nindex.html      HTML 入口\nicon.svg        方形图标，建议至少 192 × 192\ncover.svg       16:9 封面，建议至少 640 × 360</pre>'
      + '<h2>编写清单</h2><p>设置 <code>schemaVersion: 3</code> 和 <code>runtimeProtocol: 2</code>，填写作品 ID、名称、简介、版本、类别、输入方式，以及图标和封面路径。手机作品声明 <code>touch</code>。</p>'
      + '<h2>运行与调试</h2><p>优先使用包内素材。协议允许 ES Modules、Worker、WebAssembly 和 HTTPS/WSS 公网访问，各项能力以当前宿主为准。断网时保留可离线使用的功能。</p>',
    links: [['应用运行时协议', '/docs/app-runtime-v2.md'], ['清单 Schema', '/schemas/manifest-app-v2.schema.json'], ['小游戏模板', '/starters/starter-game-v2.zip']],
  },
  sdk: {
    title: 'xb SDK 与能力权限',
    items: [['SDK 对象', 'window.xb'], ['存档上限', '每作品 10 MiB'], ['能力探测', 'xb.can(name)']],
    content: '<p>宿主在作品代码运行之前注入 <code>xb</code>。开发时可使用类型定义和浏览器模拟桥，发布包中保留作品代码即可。</p>'
      + '<h2>握手与生命周期</h2><p>首屏就绪后调用 <code>xb.ready()</code>。监听 <code>hide</code> 暂停音频和计时器，监听 <code>show</code> 恢复。</p>'
      + '<h2>存档与能力探测</h2><p>数据变更时及时写入 <code>xb.storage</code>。在清单里声明所需能力，使用 <code>xb.can(name)</code> 探测支持情况，并处理拒绝或不可用的结果。</p>'
      + '<pre class="code-block">xb.ready();\nxb.on("hide", pause);\nxb.on("show", resume);\nawait xb.storage.set("progress", { level: 2 });</pre>',
    links: [['SDK 完整接口', '/docs/app-runtime-v2.md#7-sdk'], ['TypeScript 类型', '/sdk/xb-sdk.d.ts'], ['浏览器模拟桥', '/sdk/xb-mock.js']],
  },
  safearea: {
    title: '安全区与多端兼容',
    items: [['适配区', '--xb-safe-*'], ['胶囊矩形', '--xb-capsule-*'], ['控件间距', '至少 8px']],
    content: '<p>让背景铺满视口。文字和交互控件使用宿主注入的 <code>--xb-safe-top/right/bottom/left</code> 避开状态栏、挖孔和手势条。</p>'
      + '<h2>只移动与胶囊相交的控件</h2><p>读取 <code>--xb-capsule-top/right/width/height</code>。对会与胶囊重叠的控件腾出至少 8 CSS 像素；Canvas 等手绘布局同时更新命中区域。监听 <code>safearea</code> 和 <code>resize</code>。</p>'
      + '<h2>返回与平台支持</h2><p>Android 游戏由宿主胶囊负责退出，作品内层级使用 <code>history.pushState</code> 和 <code>popstate</code>。Android 与桌面支持本地协议 2 作品。桌面能力按版本和系统而异，网页独立作品源仍待联动，iOS 宿主尚未交付。</p>',
    links: [['运行环境与平台说明', '/docs/app-runtime-v2.md'], ['体验内置宿主示例', '#tools/simulator']],
  },
  'desktop-packs': {
    title: '桌面资源包 V2',
    items: [['清单版本', '3'], ['类型', '壁纸 · 特效 · 组件 · 伙伴'], ['ZIP 与解压总量', '各 32 MiB']],
    content: '<p>根目录清单填写 <code>schemaVersion: 3</code>、<code>kind</code> 和 <code>entry</code>。桌面资源省略 <code>runtimeProtocol</code>，通过对应的桌面资源页导入。</p>'
      + '<table><thead><tr><th>类型</th><th>入口</th><th>关键限制</th></tr></thead><tbody>'
      + '<tr><td>壁纸</td><td>HTML</td><td>自包含、离线；入口 ≤ 4 MiB</td></tr>'
      + '<tr><td>特效</td><td>粒子 JSON 或 HTML</td><td>HTML 用于桌面本地导入；社区 ZIP 使用粒子 JSON</td></tr>'
      + '<tr><td>组件</td><td>HTML</td><td>自包含、透明外沿；入口 ≤ 128 KiB</td></tr>'
      + '<tr><td>伙伴</td><td>主题 JSON</td><td><code>assets/</code> 图片最多 60 张、合计 ≤ 16 MiB</td></tr></tbody></table>'
      + '<p>壁纸和组件的页面运行于离线沙箱。将样式、脚本和所需素材内联到 HTML。桌面合集 ZIP 要先解压，再导入其中各个作品 ZIP。</p>',
    links: [['资源包格式', '/docs/resource-pack-format.md'], ['粒子特效', '/docs/effects.md'], ['伙伴主题', '/docs/pets.md']],
  },
  craft: {
    title: '质量手册与发布检查',
    items: [['移动布局', '先验首屏与触控'], ['静态检查', 'ZIP、清单、素材'], ['最后一步', '在目标端实测']],
    content: '<h2>体验检查</h2><ul><li>让用户首屏知道怎么开始。游戏验证开始、暂停、结算和重开。</li>'
      + '<li>检查横竖屏、窄屏、胶囊避让和点击反馈；得分或进度变化时写入存档。</li>'
      + '<li>关闭网络再运行一次，检查外部依赖失败和恢复前台的行为。</li></ul>'
      + '<h2>打包与发布</h2><p>压缩作品目录里的文件，让清单在 ZIP 根目录。浏览器校验可以发现清单、大小、路径和部分代码问题。通过后，再导入目标客户端实测并从社区发布。社区上传另有 2000 个 ZIP 条目的限制。</p>',
    links: [['校验 ZIP', '#tools/validator'], ['社区发布', 'https://chat.xiangban.xyz/publish']],
  },
};
