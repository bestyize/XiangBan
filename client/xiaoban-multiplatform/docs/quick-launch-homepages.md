# 秒开 Android 首页入口

目录共有 104 项。下表记录宿主会优先尝试的链接，以及每个地址的依据。测试按钮和桌面快捷方式共用同一启动逻辑。

## 自定义 Scheme

| 应用 | 目标页 | 首页 URI | 依据 |
| --- | --- | --- | --- |
| 京东 | 京东首页 | `openapp.jdmobile://virtual?params=%7B%22category%22%3A%22jump%22%2C%22des%22%3A%22HomePage%22%7D` | [京东官方唤起脚本](https://wq.360buyimg.com/js/common/dest/wq.imk.downloadAppPlugin.min.js?v=1.0.7) |
| 高德地图 | 地图主图 | `androidamap://rootmap?sourceApplication=xiaoban` | [高德 Android 文档](https://lbs.amap.com/api/amap-mobile/guide/android/map) |
| 百度地图 | 地图主图 | `baidumap://map?src=andr.xiangban.xiaoban` | [百度地图 Android 文档 §2.2.3](https://lbs.baidu.com/docs/webapi?title=mapadjustment/uri/andriod) |
| 小红书 | 发现页 | `xhsdiscover://home/explore` | [小红书 Deeplink 文档](https://pages.xiaohongshu.com/activity/deeplink) |
| 快手 | 快手首页 | `kwai://home` | [快手移动官网的打开按钮](https://m.kuaishou.com/) |
| 哔哩哔哩 | 哔哩哔哩首页 | `bilibili://home` | 项目已有的内置路由 |
| 芒果TV | 芒果 TV 首页 | `imgotv://home` | [芒果 TV 移动站启动脚本的 HOME_SCHEMA](https://static.hitv.com/m/_next/static/chunks/149-a90320da7a2eee78.js) |
| 同程旅行 | 同程旅行首页 | `tctclient://homepage/homePage` | 移动首页使用此路径唤起客户端，省略来源参数 wakerefid。[同程首页脚本](https://file.40017.cn/tcweb/touch/home/js/home.0.2.1.js) |
| 番茄小说 | 书城 | `dragon1967://main?tabName=bookmall` | Android 唤起代码指定 bookmall。秒开保留书城选项，省略来源、日志和书籍 ID。[番茄小说官网脚本](https://lf-fe.fqnovelstatic.com/obj/novel-fanqie-fe/toutiao/muye/js/index_mobile_20bac012.js) |
| BOSS直聘 | 客户端主界面首个标签 | `bosszp://bosszhipin.app/openwith?type=openmain&tab=0&subtab=0&tag=1&encryptSubId=abcdefg&stuTab=0` | 使用官网在非职位详情页发起的完整 openmain 调用。[BOSS 直聘官网脚本](https://static.zhipin.com/zhipin-geek-seo/v5496/h5/wap/js/main.js) |
| 微博 | 微博首页 | `sinaweibo://gotohome` | [微博官方唤起页](https://m.weibo.cn/feature/applink)及[启动脚本](https://h5.sinaimg.cn/m/open-app/v1.4.1/js/app.js)均使用此入口。 |
| 58同城 | 58 同城主界面 | `wbmain://jump/core/main?pid=7653&params=%7B%7D` | 保留官方默认唤起地址的来源参数和空参数对象。[58 同城启动脚本](https://j1.58cdn.com.cn/git/wuxianfe/diaoqi/middle.cf96d7db.min.js) · [Android 包名](https://app.mi.com/details?id=com.wuba) |
| 淘宝闪购 | 淘宝闪购首页 | `eleme://home` | 官方小组件接口使用原饿了么协议，Android 目标包为 `me.ele`。[淘宝开放平台](https://developer.alibaba.com/docs/api.htm?apiId=65159) · [小米应用商店](https://app.mi.com/details?id=me.ele) |
| 大众点评 | 大众点评首页 | `dianping://home` | 点评架构分享将此地址标作首页。小米示例显式指定 Activity，秒开通过目标包解析入口。[点评团队分享](https://www.slideshare.net/slideshow/app-13839889/13839889) · [小米 Android 样例](https://github.com/XiaoMi/MobileBench/blob/4360ca869bfdd9470b97e1c5a75943c0fd5b9a19/app_list_MIUI.json#L525-L527) |
| 红果短剧 | 剧场主标签 | `dragon8662://main?tabName=bookmall` | Android 首页按钮指定 `main` 和 `bookmall`。仅省去来源及启动日志参数。[红果官网脚本](https://lf-fe.fqnovelstatic.com/obj/novel-fanqie-fe/growth/incentive-h5-monorepo/apps/hongguo/static/js/async/home-common.85396c6a3b.js) · [Android 包名](https://r.app.xiaomi.com/details?id=com.phoenix.read) |
| 优酷视频 | 优酷主页 | `youku://root` | 官方 Android 客户端 11.2.25 将这个 scheme 和 host 一起注册到对外开放的 `MainPageNavActivity`，接受 `ACTION_VIEW`。[优酷官方客户端](https://mobile.youku.com/) |
| 美颜相机 | 美颜相机主页 | `myxjpush://home` | 官网唤起配置指定 `home`，官方 Android 客户端 12.2.40 对外开放的 `PushSchemeActivity` 接受 `myxjpush`。具体页面由客户端分发。[官网唤起脚本](https://www.meiyan.com/_next/static/chunks/pages/index-2ffa3feb90b49b6a.js) · [官方客户端](https://www.meiyan.com/) |
| 快手极速版 | 极速版首页 | `ksnebula://home` | 快手为极速版单独配置了这个默认地址，开放平台列出的 Android 包名为 `com.kuaishou.nebula`。[快手官方唤起脚本](https://s1-11570.kwimgs.com/kos/nlav11570/sem/assets/index-d4d9e557.js) · [快手 Android 文档](https://open.kuaishou.com/platformDocs/develop/mobile-app/android) |

## 官方网页入口

爱奇艺在移动首页的 Android App Indexing 标签中指定了包名和路径。淘宝在 Android 应用清单中直接注册了对应网址。表内其余站点的 Digital Asset Links 声明了对应 Android 包名。域名关联只证明两者的关系，具体路径能否进入原生首页取决于已安装版本。小伴只把链接发给目标包能响应的 Activity，无法解析或启动失败时回退到系统启动入口。

| 应用 | 目标页 | 拟打开的 URI | 依据 |
| --- | --- | --- | --- |
| 爱奇艺 | 爱奇艺移动首页 | `http://m.iqiyi.com/` | [移动首页的 Android 替代链接](https://m.iqiyi.com/) |
| 拼多多 | 商城首页 | `https://mobile.yangkeduo.com/` | [站点包名关联](https://mobile.yangkeduo.com/.well-known/assetlinks.json) |
| 美团 | 美团移动首页 | `https://i.meituan.com/` | [站点包名关联](https://i.meituan.com/.well-known/assetlinks.json) |
| 抖音 | 抖音首页 | `https://www.douyin.com/` | [站点包名关联](https://www.douyin.com/.well-known/assetlinks.json) |
| 知乎 | 知乎首页 | `https://www.zhihu.com/` | [站点包名关联](https://www.zhihu.com/.well-known/assetlinks.json) |
| 千问 | 千问首页 | `https://www.qianwen.com/` | [站点包名关联](https://www.qianwen.com/.well-known/assetlinks.json) |
| 豆包 | 对话主页 | `https://www.doubao.com/chat/` | [站点包名关联](https://www.doubao.com/.well-known/assetlinks.json) |
| DeepSeek | 对话主页 | `https://chat.deepseek.com/` | [站点包名关联](https://chat.deepseek.com/.well-known/assetlinks.json) |
| X（前身为Twitter） | 首页时间线 | `https://x.com/home` | [站点包名关联](https://x.com/.well-known/assetlinks.json) |
| 多邻国Duolingo英语日语法语 | 学习主页 | `https://www.duolingo.com/learn` | [站点包名关联](https://www.duolingo.com/.well-known/assetlinks.json) |
| QQ邮箱 | 邮箱入口 | `https://mail.qq.com/` | [站点包名关联](https://mail.qq.com/.well-known/assetlinks.json) |
| 大麦 | 大麦首页 | `https://m.damai.cn/damai/home/index.html` | [站点包名关联](https://m.damai.cn/.well-known/assetlinks.json) |
| 唯品会 | 商城首页 | `https://m.vip.com/v3/index.html` | [站点包名关联](https://m.vip.com/.well-known/assetlinks.json) |
| 阿里巴巴(1688) | 1688 首页 | `https://m.1688.com/` | [站点包名关联](https://m.1688.com/.well-known/assetlinks.json) |
| 淘宝 | 淘宝触屏首页 | `https://m.taobao.com/index.htm` | 官方 Android 客户端 10.69.20 在 `Welcome` 的 `ACTION_VIEW` 过滤器中明确注册了这个域名和路径。[淘宝触屏首页](https://m.taobao.com/index.htm) · [淘宝官方 Android 安装包](https://download.alicdn.com/wireless/taobao4android/latest/702757.apk) |

## Android 首页 Intent

| 应用 | 目标页 | Intent URI | 依据 |
| --- | --- | --- | --- |
| 百度 | 百度 App 首页 | `intent:#Intent;action=com.baidu.searchbox.action.HOME;category=android.intent.category.DEFAULT;B.key_switch_to_home=true;end` | 官网对外唤起首页的 Android 分支指定 `HOME` 并传入布尔值 `true`。官方 Android 客户端 15.86.0.10 的 `MainActivity` 对外注册了这个 action。[百度官方启动脚本](https://b.bdstatic.com/searchbox/icms/searchbox/js/main-201802071814.js) · [百度官方客户端](https://mo.baidu.com/) |

## 其余目录项

以下 68 项目前使用 Android 普通启动入口。尚未收录可明确对应首页的地址。单独的协议名或扫码、支付、登录、商品详情链接不足以标识首页。

微信、支付宝、QQ、网易云音乐、百度网盘、钉钉、滴滴出行、携程旅行、闲鱼、飞书、红果漫剧、国家网络身份认证、汽水音乐、云闪付、WorkBuddy、抖省省、剪映、中国移动（手机营业厅）、电子税务局、得物、夸克、交管12123、迅雷、UC浏览器、铁路12306、转转、腾讯会议、今日水印相机、醒图、中国农业银行、WPS Office、扫描全能王、企业微信、多闪、中国工商银行、滴滴、腾讯视频、中国电信、国家医保服务平台、中国联通、DJI Mimo、中国建设银行、系统电池分析、个人所得税、微店、学信网、夸克网盘、米家、美图秀秀、中国银行、山姆会员商店、蚂蚁阿福、盒马、倒数日 · Days Matter、小象超市、飓风相机、天猫、即梦AI、招商银行、麦当劳McDonald's、小米运动健康、邮储银行、灵光、我的桌面 · iScreen、抖音商城、京东金融、QQ浏览器、QQ音乐。

Apple Developer 和 Apple 支持按现有目录标记为仅 Apple 平台。

### 下一批待验证入口

下列应用有公开入口，但现有资料还不能确认会进入应用首页。

- **网易云音乐**（`com.netease.cloudmusic`）。官方 Android 客户端 9.6.40 的安装包的 `MainActivity` 对外注册了原生 action `android.intent.action.MUSIC_PLAYER` 和 `DEFAULT`。可验证它在冷启动时进入哪个标签页，以及热启动时会不会恢复上次页面。[官方 Android 安装包](https://music.163.com/api/android/download/latest2)
- **携程旅行**。移动站脚本使用 `ctrip://wireless?popup=close&from=insearch` 唤起客户端，未指定首页标签。[携程移动站启动脚本](https://webresource.c-ctrip.com/ResH5SearchOnline/h5globalsearch.js?20150617)
- **美图秀秀**。官网公开了拼图模板、美化和人像编辑的入口，暂未找到主界面地址。美颜相机的首页协议只用于美颜相机。[美图秀秀官网](https://www.meituxiuxiu.com/)

## 验证范围

自动检查覆盖 104 项目录对应关系、入口格式和固定包名。首页落点与开屏广告表现需要按目标应用版本实机验证。目标应用接收链接后自行展示欢迎页、登录页或其他内容时，系统不会报告启动失败。
