<script setup lang="ts">
import { track } from '../lib/analytics'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { BRAND_ICON_URL, PRODUCTS, assetUrl } from '../data/products'
import { getDesktopProduct, type DesktopProductDownload } from '../lib/desktop'
import { navigate, routeQuery } from '../lib/router'
import { toast } from '../lib/toast'
import qrcode from '../vendor/qrcode'

type EnvKind = 'android' | 'wechat' | 'ios'

interface PhoneShot {
  src: string
  label: string
  alt: string
  hasBuiltInBezel?: boolean
  landscape?: boolean
}

interface ShowcaseScene {
  tab: string
  shots: [PhoneShot, PhoneShot]
  caption: string
}

const SHOTS = {
  aiWelcome: {
    src: assetUrl('mobile-ai-welcome.webp'),
    label: '小伴 AI 首页',
    alt: '小伴手机 App AI 首页：时段问候、创作图片、创作游戏、桌面装扮与遥控电脑入口',
  },
  chatBuild: {
    src: assetUrl('mobile-chat-build.webp'),
    label: '创造工具/游戏',
    alt: '小伴手机 App 一句话创造工具与游戏界面',
  },
  plaza: {
    src: assetUrl('mobile-plaza.webp'),
    label: '应用广场',
    alt: '小伴手机 App 应用广场：精选游戏、精选工具与社区作品',
  },
  perfectEgg: {
    src: assetUrl('mobile-perfect-egg.webp'),
    label: '完美煮蛋',
    alt: '小伴内置小程序「完美煮蛋」：3D 旋转鸡蛋、五档熟度与精准倒计时',
  },
  magnetSearch: {
    src: assetUrl('mobile-magnet-search.webp'),
    label: '万磁搜',
    alt: '小伴热门工具「万磁搜」：跨站磁力搜索与 10+ 公开资源索引',
  },
  inkBlade: {
    src: assetUrl('mobile-game-ink-blade.webp'),
    label: '水墨剑客',
    alt: '小伴官方游乐场《水墨剑客》横屏实机画面',
    landscape: true,
  },
  blockPuzzle: {
    src: assetUrl('mobile-game-block-puzzle.webp'),
    label: '方块爆破',
    alt: '小伴官方游乐场《方块爆破》竖屏实机画面，支持进度实时保存断点续玩',
  },
  communityDiscover: {
    src: assetUrl('mobile-community-discover.webp'),
    label: '社区发现',
    alt: '小伴手机 App 原生社区发现页：本周主推游戏、3D 模型与微观展厅',
  },
  postDetail: {
    src: assetUrl('mobile-post-detail.webp'),
    label: '帖内打开应用',
    alt: '小伴社区作品帖子详情页：点击「打开应用」免安装直玩人格贩卖机',
  },
  communityIntel: {
    src: assetUrl('mobile-community-intel.webp'),
    label: '情报与 AI 日报',
    alt: '小伴社区情报频道：前沿资讯、AI 日报、模型榜与重置监控',
  },
  communityToolbox: {
    src: assetUrl('mobile-community-toolbox.webp'),
    label: '开源工具箱',
    alt: '小伴社区工具箱：开源软件精选（openclaw、Ollama、cc-switch、ComfyUI）与导航',
  },
  communityPlaza: {
    src: assetUrl('mobile-community-plaza.webp'),
    label: '社区广场',
    alt: '小伴手机 App 社区广场：设计、教程、闲聊与实用作品分享帖',
  },
  profile: {
    src: assetUrl('mobile-profile.webp'),
    label: '个人主页',
    alt: '小伴社区创作者个人主页：帖子、回复、关注与粉丝动态',
  },
  myWorks: {
    src: assetUrl('mobile-my-works.webp'),
    label: '我的作品',
    alt: '小伴手机 App 我的作品与草稿管理界面',
  },
  aiChat: {
    src: assetUrl('mobile-ai-chat.webp'),
    label: 'AI 对话作品',
    alt: '小伴手机 App 连续对话与 AI 生成作品卡片',
  },
} satisfies Record<string, PhoneShot>

const GALLERY_SHOTS: PhoneShot[] = [
  SHOTS.aiWelcome,
  SHOTS.chatBuild,
  SHOTS.plaza,
  SHOTS.perfectEgg,
  SHOTS.magnetSearch,
  SHOTS.inkBlade,
  SHOTS.blockPuzzle,
  SHOTS.communityDiscover,
  SHOTS.postDetail,
  SHOTS.communityIntel,
  SHOTS.communityToolbox,
  SHOTS.communityPlaza,
  SHOTS.profile,
  SHOTS.myWorks,
  SHOTS.aiChat,
]

const SCENES: ShowcaseScene[] = [
  {
    tab: '小伴 AI',
    shots: [SHOTS.aiWelcome, SHOTS.chatBuild],
    caption: '新双星 AI 首页，一句话创造工具/游戏，生图与遥控电脑随时开启',
  },
  {
    tab: '应用广场',
    shots: [SHOTS.plaza, SHOTS.perfectEgg],
    caption: '精选游戏、实用工具与社区作品集中逛，打开即用零广告',
  },
  {
    tab: '原生社区',
    shots: [SHOTS.communityDiscover, SHOTS.postDetail],
    caption: '发现创意作品、情报与开源工具箱，帖内点「打开应用」即玩',
  },
  {
    tab: '我的作品',
    shots: [SHOTS.myWorks, SHOTS.aiChat],
    caption: '草稿随时续作，一键导出与分享作品海报',
  },
]

interface CommunityChannel {
  tab: string
  title: string
  desc: string
  shots: [PhoneShot, PhoneShot]
}

const COMMUNITY_CHANNELS: CommunityChannel[] = [
  {
    tab: '发现直玩',
    title: '发现页 · 帖内一键打开应用',
    desc: '逛本周主推游戏、3D 微观展厅与工具，点进帖子即可免安装直玩并点赞收藏。',
    shots: [SHOTS.communityDiscover, SHOTS.postDetail],
  },
  {
    tab: '情报开源',
    title: '情报日报 · 开源软件工具箱',
    desc: '看前沿资讯、AI 日报、模型榜与重置监控；工具箱聚合高星开源软件与导航。',
    shots: [SHOTS.communityIntel, SHOTS.communityToolbox],
  },
  {
    tab: '广场主页',
    title: '广场交流 · 创作者个人主页',
    desc: '覆盖设计、教程、闲聊与互助讨论流，个人主页沉淀全部帖子、回复与关注。',
    shots: [SHOTS.communityPlaza, SHOTS.profile],
  },
  {
    tab: '我的作品',
    title: '我的作品 · AI 对话入库',
    desc: '对话生成的工具与小游戏自动保存为草稿，随时续作、发布或分享作品海报。',
    shots: [SHOTS.myWorks, SHOTS.aiChat],
  },
]

const GAMES = [
  { name: '倒杯快乐', icon: assetUrl('plaza/water-sort.webp') },
  { name: '方块爆破', icon: assetUrl('plaza/block-puzzle.webp') },
  { name: '暮色滑翔', icon: assetUrl('plaza/dusk-glider.webp') },
  { name: '水墨剑客', icon: assetUrl('plaza/ink-blade.webp') },
  { name: '魔方大师', icon: assetUrl('plaza/pro-cube.webp') },
  { name: '画框马里奥', icon: assetUrl('plaza/painting-adventure.webp') },
]

const TOOLS = [
  { name: '万能遥控器', icon: assetUrl('plaza/remote-control.webp'), desc: '内置电视空调离线红外码库' },
  { name: '轻启', icon: assetUrl('plaza/quick-launch.webp'), desc: '桌面闪电直达，跳过应用开屏广告' },
  { name: '动态壁纸', icon: assetUrl('plaza/live-wallpapers.webp'), desc: '雨窗天光五套氛围，锁屏可分设' },
  { name: 'MBTI 向内看', icon: assetUrl('plaza/mbti.webp'), desc: '48 题六章报告与分享海报' },
]

const APP_SPOTLIGHTS = [
  {
    title: '应用广场',
    badge: '内置聚合',
    desc: '精选游戏、精选工具与社区作品一站直达，即点即开。',
    shot: SHOTS.plaza,
  },
  {
    title: '完美煮蛋',
    badge: '3D 交互',
    desc: '3D 仿真/卡通蛋拖动旋转，语音提醒 + 五档熟度精准计时。',
    shot: SHOTS.perfectEgg,
  },
  {
    title: '万磁搜',
    badge: '跨站检索',
    desc: '聚合 10+ 公开资源索引，支持按相关、体积、做种快速筛选。',
    shot: SHOTS.magnetSearch,
  },
]

const FAQS = [
  {
    q: '提示“非应用商店来源”正常吗？',
    a: '正常。官网直装 APK 采用固定证书签名，可核对 SHA-256，后续可在 App 内直接升级。',
  },
  {
    q: '不登录账号也能体验吗？',
    a: '可以。内置小游戏、红外遥控器、动态壁纸、轻启、完美煮蛋与 MBTI 均可直接使用。',
  },
  {
    q: 'iPhone 什么时候支持？',
    a: 'iOS 原生版适配中，目前可先在 Safari 体验游戏厅、人格测评与社区。',
  },
]

const IOS_WEB_SITES = [
  { name: '小伴游戏厅', host: 'game.xiaban.xyz', href: 'https://game.xiaban.xyz', icon: 'game' },
  { name: '人格贩卖机', host: 'people.xiaban.xyz', href: 'https://people.xiaban.xyz', icon: 'spark' },
  { name: '超级小伴社区', host: 'chat.xiangban.xyz', href: 'https://chat.xiangban.xyz', icon: 'chat' },
] as const

function detectEnv(): EnvKind {
  const override = (routeQuery.value.env || '').toLowerCase()
  if (override === 'android' || override === 'wechat' || override === 'ios') return override
  if (typeof navigator === 'undefined') return 'android'
  const ua = navigator.userAgent || ''
  const isWechatLike = /MicroMessenger|QQ\/|Weibo|XiaoHongShu|xhs/i.test(ua)
  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1)
  if (isIos) return 'ios'
  if (isWechatLike) return 'wechat'
  return 'android'
}

const env = ref<EnvKind>(detectEnv())
const dark = ref(false)
const loading = ref(true)
const error = ref('')
const download = ref<DesktopProductDownload | null>(null)
const sceneIdx = ref(0)
const communityIdx = ref(0)
const openFaq = ref<number | null>(env.value === 'ios' ? 2 : 0)
const pastHero = ref(false)
const sheetMode = ref<'none' | 'download' | 'changelog'>('none')
const showWechatMask = ref(false)
const lightboxIdx = ref<number | null>(null)
const faqEl = ref<HTMLElement | null>(null)

const activeScene = computed(() => SCENES[sceneIdx.value] ?? SCENES[0])
const activeCommunityChannel = computed(() => COMMUNITY_CHANNELS[communityIdx.value] ?? COMMUNITY_CHANNELS[0])
const activeLightboxShot = computed<PhoneShot | null>(() =>
  lightboxIdx.value === null ? null : (GALLERY_SHOTS[lightboxIdx.value] ?? null),
)
const hasAnyModal = computed(() =>
  sheetMode.value !== 'none' || showWechatMask.value || lightboxIdx.value !== null,
)

const shareUrl = computed(() => {
  if (typeof window === 'undefined') return 'https://xiaban.xyz/app'
  const u = new URL(window.location.href)
  u.searchParams.delete('env')
  u.searchParams.delete('theme')
  return u.toString()
})

const qrSvg = computed(() => {
  try {
    const qr = qrcode(0, 'M')
    qr.addData(shareUrl.value)
    qr.make()
    const count = qr.getModuleCount()
    const pad = 2
    const size = count + pad * 2
    const cells: string[] = []
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          cells.push(`M${c + pad},${r + pad}h1v1h-1z`)
        }
      }
    }
    return { viewBox: `0 0 ${size} ${size}`, path: cells.join('') }
  } catch {
    return null
  }
})

const apkFileName = computed(() => {
  const url = download.value?.url || ''
  const tail = url.split('?')[0].split('/').pop()
  if (tail && /\.apk$/i.test(tail)) return tail
  return download.value?.version ? `xiaoban-v${download.value.version}.apk` : 'xiaoban-android.apk'
})

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return ''
  const mb = bytes / (1024 * 1024)
  return mb >= 100 ? `${mb.toFixed(0)} MB` : `${mb.toFixed(1)} MB`
}

function formatDate(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
}

function noteLines(notes?: string): string[] {
  const raw = (notes || '').trim()
  if (!raw) {
    return [
      '手机本地创造工具/游戏，支持当场运行与分享',
      '跨话题连续主线对话，支持生图与多任务并行',
      '内置应用广场、水墨剑客、方块爆破、完美煮蛋与万能遥控器',
    ]
  }
  return raw
    .split(/\r?\n/)
    .map(line => line.replace(/^[-*•·]\s*/, '').trim())
    .filter(Boolean)
}

function openLightboxByShot(shot: PhoneShot) {
  const idx = GALLERY_SHOTS.findIndex(item => item.src === shot.src)
  lightboxIdx.value = idx >= 0 ? idx : 0
}

function stepLightbox(delta: number) {
  if (lightboxIdx.value === null) return
  lightboxIdx.value = (lightboxIdx.value + delta + GALLERY_SHOTS.length) % GALLERY_SHOTS.length
}

function onTabKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowRight') {
    e.preventDefault()
    sceneIdx.value = (sceneIdx.value + 1) % SCENES.length
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    sceneIdx.value = (sceneIdx.value - 1 + SCENES.length) % SCENES.length
  }
}

function onCommunityTabKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
    e.preventDefault()
    communityIdx.value = (communityIdx.value + 1) % COMMUNITY_CHANNELS.length
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
    e.preventDefault()
    communityIdx.value = (communityIdx.value - 1 + COMMUNITY_CHANNELS.length) % COMMUNITY_CHANNELS.length
  }
}

function startApkDownload() {
  if (!download.value?.url) {
    toast('当前暂无可用的 Android 安装包')
    return
  }
  track('dl_click', 'android-arm64', download.value.version)
  const a = document.createElement('a')
  a.href = download.value.url
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

function onPrimaryAction() {
  if (env.value === 'wechat') {
    track('dl_wechat_block', /iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'ios' : 'android-arm64')
    showWechatMask.value = true
    return
  }
  if (env.value === 'ios') {
    window.open('https://game.xiaban.xyz', '_blank', 'noopener,noreferrer')
    return
  }
  if (!download.value) {
    if (error.value) {
      load()
    } else {
      toast('Android 安装包即将发布')
    }
    return
  }
  startApkDownload()
  sheetMode.value = 'download'
  track('dl_guide_open', 'android-arm64')
}

function onRetryDownload() {
  track('dl_retry', 'android-arm64')
  startApkDownload()
  toast('已重新触发 APK 下载')
}

async function copyText(text: string, okMsg: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast(okMsg)
  } catch {
    toast('复制失败，请长按地址栏手动复制')
  }
}

function toggleFaq(idx: number) {
  openFaq.value = openFaq.value === idx ? null : idx
}

function scrollToFaq() {
  faqEl.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

function toggleTheme() {
  dark.value = !dark.value
}

function onScroll() {
  pastHero.value = window.scrollY > 300
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (lightboxIdx.value !== null) {
      lightboxIdx.value = null
      return
    }
    sheetMode.value = 'none'
    showWechatMask.value = false
    return
  }
  if (lightboxIdx.value !== null) {
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      stepLightbox(1)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      stepLightbox(-1)
    }
  }
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const product = await getDesktopProduct()
    download.value = product.downloads['android-arm64'] ?? null
  } catch {
    error.value = '版本信息加载失败，请重试'
  } finally {
    loading.value = false
  }
}

watch(hasAnyModal, locked => {
  if (typeof document === 'undefined') return
  document.body.style.overflow = locked ? 'hidden' : ''
})

onMounted(() => {
  const themeQ = (routeQuery.value.theme || '').toLowerCase()
  if (themeQ === 'dark') {
    dark.value = true
  } else if (themeQ === 'light') {
    dark.value = false
  } else if (typeof window !== 'undefined' && window.matchMedia) {
    dark.value = window.matchMedia('(prefers-color-scheme: dark)').matches
  }
  if (env.value === 'wechat') {
    track('dl_wechat_block', /iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'ios' : 'android-arm64')
    showWechatMask.value = true
  }
  load()
  onScroll()
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('keydown', onKeydown)
})

onUnmounted(() => {
  if (typeof document !== 'undefined') {
    document.body.style.overflow = ''
  }
  window.removeEventListener('scroll', onScroll)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div class="m-dl-page" :class="{ dark }">
    <!-- 顶部品牌栏 -->
    <header class="lp-topbar">
      <div class="lp-topbar-in">
        <a href="/" class="lp-brand" title="返回小伴产品矩阵" @click.prevent="navigate('/')">
          <span class="lp-brand-icon">
            <img :src="BRAND_ICON_URL" alt="小伴" width="28" height="28">
          </span>
          <span class="lp-brand-name">小伴 App</span>
          <span v-if="env === 'ios'" class="lp-ver lp-ver--ios">iOS 适配中</span>
          <span v-else-if="download" class="lp-ver num">v{{ download.version }}</span>
        </a>
        <div class="lp-top-right">
          <a href="/desktop" class="lp-link-chip" @click.prevent="navigate('/desktop')">桌面版</a>
          <button
            type="button"
            class="lp-icon-btn"
            :aria-label="dark ? '切换暖瓷浅色' : '切换曜石深色'"
            :title="dark ? '切换暖瓷浅色' : '切换曜石深色'"
            @click="toggleTheme"
          >
            <svg v-if="dark" width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></svg>
            <svg v-else width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>
          </button>
          <button
            type="button"
            class="lp-icon-btn"
            aria-label="复制下载页链接"
            title="复制下载页链接"
            @click="copyText(shareUrl, '已复制下载页链接')"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7" /><polyline points="16 6 12 2 8 6" /><line x1="12" y1="2" x2="12" y2="15" /></svg>
          </button>
          <button
            type="button"
            class="lp-mini-dl"
            :class="{ coral: pastHero, 'mobile-hidden': pastHero }"
            @click="onPrimaryAction"
          >
            {{ env === 'ios' ? '网页体验' : '立即下载' }}
          </button>
        </div>
      </div>
    </header>

    <main class="lp-main">
      <!-- ==================== PC 宽屏首屏（≥ 800px 扫码直下 + 交互实机展台） ==================== -->
      <section class="pc-hero-stage" aria-label="小伴手机 App 下载">
        <div class="pc-left">
          <div class="pc-brand-row">
            <div class="lp-brand-icon lg">
              <img :src="BRAND_ICON_URL" alt="小伴" width="44" height="44">
            </div>
            <div>
              <div class="pc-brand-title">小伴手机 App</div>
              <div class="pc-brand-sub num">
                Android 10+ · 官方签名包<template v-if="download"> · v{{ download.version }}</template>
              </div>
            </div>
          </div>

          <h1>把 AI 伙伴与游乐场<br><span class="accent-text">一起装进口袋</span></h1>
          <p class="pc-sub">小伴 AI · 应用广场 · 官方游乐场 · 实用百宝箱 · 原生社区</p>

          <div v-if="error" class="err-box pc-err-box">
            <span>{{ error }}</span>
            <button type="button" class="err-retry" @click="track('dl_retry', 'android-arm64'); load()">重试</button>
          </div>
          <div v-else class="qr-panel">
            <div class="qr-box" aria-label="手机扫码下载二维码">
              <svg v-if="qrSvg" :viewBox="qrSvg.viewBox" width="96" height="96" shape-rendering="crispEdges" style="stroke:none" aria-hidden="true">
                <rect width="100%" height="100%" fill="#ffffff" />
                <path :d="qrSvg.path" fill="#19171a" stroke="none" />
              </svg>
            </div>
            <div class="qr-meta">
              <strong>手机扫码直接下载</strong>
              <p class="num">
                <template v-if="download">v{{ download.version }}<template v-if="formatBytes(download.bytes)"> · {{ formatBytes(download.bytes) }}</template> · </template>微信扫码后切浏览器下载
              </p>
              <div class="qr-actions">
                <button
                  type="button"
                  class="qr-btn-sm"
                  :disabled="loading || !download"
                  @click="onPrimaryAction"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                  <span>{{ loading ? '加载版本中…' : download ? '直接下载 APK' : '即将发布' }}</span>
                </button>
                <button
                  v-if="download"
                  type="button"
                  class="qr-btn-ghost"
                  @click="sheetMode = 'changelog'"
                >
                  更新日志
                </button>
              </div>
            </div>
          </div>

          <div class="pc-meta-row">
            <span class="trust-item"><svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>官方签名</span>
            <span class="meta-dot" aria-hidden="true">·</span>
            <span class="trust-item"><svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>零广告</span>
            <span class="meta-dot" aria-hidden="true">·</span>
            <span class="trust-item"><svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>离线即玩</span>
            <button
              v-if="download?.sha256"
              type="button"
              class="sha-inline mono"
              @click="copyText(download.sha256, '已复制 SHA-256')"
            >
              SHA-256 复制
            </button>
          </div>

          <div class="pc-alt-row">
            <a href="/desktop" class="pc-desk-link" @click.prevent="navigate('/desktop')">
              需要电脑端？<span>下载小伴桌面（macOS / Windows）↗</span>
            </a>
          </div>
        </div>

        <div class="pc-showcase">
          <div class="showcase-tabs" role="tablist" aria-label="实机界面场景" @keydown="onTabKeydown">
            <button
              v-for="(s, idx) in SCENES"
              :key="s.tab"
              type="button"
              role="tab"
              class="showcase-tab"
              :class="{ active: idx === sceneIdx }"
              :aria-selected="idx === sceneIdx"
              @click="sceneIdx = idx"
            >
              {{ s.tab }}
            </button>
          </div>
          <div class="showcase-stage pc-stage">
            <div class="phone-pair">
              <button
                type="button"
                class="shot-frame"
                :class="{ 'built-in-bezel': activeScene.shots[0].hasBuiltInBezel }"
                :aria-label="`放大查看：${activeScene.shots[0].label}`"
                @click="openLightboxByShot(activeScene.shots[0])"
              >
                <img :src="activeScene.shots[0].src" :alt="activeScene.shots[0].alt">
              </button>
              <button
                type="button"
                class="shot-frame lift"
                :class="{ 'built-in-bezel': activeScene.shots[1].hasBuiltInBezel }"
                :aria-label="`放大查看：${activeScene.shots[1].label}`"
                @click="openLightboxByShot(activeScene.shots[1])"
              >
                <img :src="activeScene.shots[1].src" :alt="activeScene.shots[1].alt">
              </button>
            </div>
            <div class="showcase-caption">
              <strong>{{ activeScene.caption }}</strong>
              <span class="caption-hint">点击实图可放大查看</span>
            </div>
          </div>
        </div>
      </section>

      <!-- ==================== 移动首屏（< 800px） ==================== -->
      <section class="mobile-hero">
        <div class="hero-icon-wrap">
          <div class="hero-icon">
            <img :src="BRAND_ICON_URL" alt="小伴双星图标" width="68" height="68">
          </div>
        </div>

        <h1>把 AI 伙伴与游乐场<br><span class="accent-text">一起装进口袋</span></h1>
        <p class="hero-sub">
          <span class="sub-seg">小伴 AI</span><span class="sub-sep" aria-hidden="true"> · </span><span class="sub-seg">应用广场</span><span class="sub-sep" aria-hidden="true"> · </span><span class="sub-seg">官方游乐场</span><span class="sub-sep" aria-hidden="true"> · </span><span class="sub-seg">实用百宝箱</span><span class="sub-sep" aria-hidden="true"> · </span><span class="sub-seg">原生社区</span>
        </p>

        <!-- iOS 访客承接卡 -->
        <div v-if="env === 'ios'" class="ios-status-card">
          <span class="ios-pill">
            <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
            <span>iOS 版适配中</span>
          </span>
          <h3>先在 Safari 体验网页生态</h3>
          <p>
            Android 已发布<template v-if="download"> v{{ download.version }}</template>；iPhone 免安装即可畅玩以下站点。
          </p>

          <div class="ios-web-list">
            <a
              v-for="site in IOS_WEB_SITES"
              :key="site.host"
              :href="site.href"
              target="_blank"
              rel="noopener noreferrer"
              class="ios-web-item"
            >
              <div class="ios-web-left">
                <span class="ios-web-ico" aria-hidden="true">
                  <svg v-if="site.icon === 'game'" width="17" height="17" viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="4" /><path d="M6 12h4M8 10v4M15 11h.01M18 13h.01" /></svg>
                  <svg v-else-if="site.icon === 'spark'" width="17" height="17" viewBox="0 0 24 24"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2Z" /></svg>
                  <svg v-else width="17" height="17" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
                </span>
                <div>
                  <strong>{{ site.name }}</strong>
                  <span class="mono">{{ site.host }}</span>
                </div>
              </div>
              <span class="ios-go">打开</span>
            </a>
          </div>

          <div class="ios-sub-actions">
            <button type="button" class="btn-secondary sm" @click="copyText(shareUrl, '已复制链接，发给安卓手机即可下载')">发给安卓手机</button>
            <a href="/desktop" class="btn-secondary sm" @click.prevent="navigate('/desktop')">macOS 桌面版</a>
          </div>
        </div>

        <!-- Android / 微信 默认主下载区 -->
        <div v-else class="hero-cta-box">
          <div v-if="error" class="err-box">
            <span>{{ error }}</span>
            <button type="button" class="err-retry" @click="track('dl_retry', 'android-arm64'); load()">重试</button>
          </div>
          <button
            v-else
            type="button"
            class="btn-primary-dl"
            :disabled="loading || !download"
            @click="onPrimaryAction"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
            <span>{{ loading ? '正在获取最新版本…' : download ? '立即下载 Android 版' : 'Android 版即将发布' }}</span>
            <span v-if="download && formatBytes(download.bytes)" class="btn-dl-meta num">{{ formatBytes(download.bytes) }}</span>
          </button>

          <div class="trust-row">
            <span class="trust-item"><svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>官方签名</span>
            <span aria-hidden="true">·</span>
            <span class="trust-item"><svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>零广告</span>
            <span aria-hidden="true">·</span>
            <span class="trust-item"><svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>Android 10+</span>
          </div>

          <div class="quick-links-row">
            <button v-if="download" type="button" class="text-chip" @click="sheetMode = 'changelog'">
              更新日志<template v-if="download.sha256"> · SHA-256</template>
            </button>
            <button type="button" class="text-chip" @click="scrollToFaq">常见疑问</button>
          </div>
        </div>

        <!-- 首屏 4 场景实机切换展台 -->
        <div class="showcase-card">
          <div class="showcase-tabs" role="tablist" aria-label="实机界面场景" @keydown="onTabKeydown">
            <button
              v-for="(s, idx) in SCENES"
              :key="s.tab"
              type="button"
              role="tab"
              class="showcase-tab"
              :class="{ active: idx === sceneIdx }"
              :aria-selected="idx === sceneIdx"
              @click="sceneIdx = idx"
            >
              {{ s.tab }}
            </button>
          </div>
          <div class="showcase-stage">
            <div class="phone-pair">
              <button
                type="button"
                class="shot-frame"
                :class="{ 'built-in-bezel': activeScene.shots[0].hasBuiltInBezel }"
                :aria-label="`放大查看：${activeScene.shots[0].label}`"
                @click="openLightboxByShot(activeScene.shots[0])"
              >
                <img :src="activeScene.shots[0].src" :alt="activeScene.shots[0].alt">
              </button>
              <button
                type="button"
                class="shot-frame lift"
                :class="{ 'built-in-bezel': activeScene.shots[1].hasBuiltInBezel }"
                :aria-label="`放大查看：${activeScene.shots[1].label}`"
                @click="openLightboxByShot(activeScene.shots[1])"
              >
                <img :src="activeScene.shots[1].src" :alt="activeScene.shots[1].alt">
              </button>
            </div>
            <div class="showcase-caption">
              <strong>{{ activeScene.caption }}</strong>
            </div>
          </div>
        </div>
      </section>

      <!-- ==================== 核心能力长卷（双端自适应） ==================== -->
      <div class="lp-sections">
        <!-- 随身 AI 伙伴 -->
        <section class="sec">
          <div class="sec-head">
            <h2>随身 AI 伙伴</h2>
          </div>
          <div class="bento-grid">
            <article class="feature-card">
              <div class="fc-split">
                <div class="fc-copy">
                  <span class="fc-ico coral" aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2Z" /></svg>
                  </span>
                  <h3>贴身 AI 首页与多场景直达</h3>
                  <p>按早晚时段问候陪伴，底部一键切入创作图片、创作游戏、桌面装扮、遥控电脑与实时语音。</p>
                  <button type="button" class="fc-zoom-link" @click="openLightboxByShot(SHOTS.aiWelcome)">
                    查看实机图 ↗
                  </button>
                </div>
                <button
                  type="button"
                  class="fc-thumb"
                  aria-label="放大查看：小伴 AI 首页界面"
                  @click="openLightboxByShot(SHOTS.aiWelcome)"
                >
                  <img :src="SHOTS.aiWelcome.src" :alt="SHOTS.aiWelcome.alt" loading="lazy">
                </button>
              </div>
            </article>

            <article class="feature-card">
              <div class="fc-split">
                <div class="fc-copy">
                  <span class="fc-ico green" aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
                  </span>
                  <h3>手机创造工具/游戏</h3>
                  <p>一句话写代码、自动校验资源并当场运行，跨话题主线对话与 AI 生图一站搞定。</p>
                  <button type="button" class="fc-zoom-link" @click="openLightboxByShot(SHOTS.chatBuild)">
                    查看实机图 ↗
                  </button>
                </div>
                <button
                  type="button"
                  class="fc-thumb"
                  aria-label="放大查看：手机创造工具与游戏界面"
                  @click="openLightboxByShot(SHOTS.chatBuild)"
                >
                  <img :src="SHOTS.chatBuild.src" :alt="SHOTS.chatBuild.alt" loading="lazy">
                </button>
              </div>
            </article>
          </div>
        </section>

        <!-- 官方游乐场（含实机横竖屏游玩画面） -->
        <section class="sec">
          <div class="sec-head">
            <h2>官方游乐场</h2>
          </div>
          <div class="arcade-card">
            <div class="arcade-glow" aria-hidden="true" />
            <div class="arcade-head">
              <h3>内置精选小游戏，离线断点续玩</h3>
              <div class="arcade-badges">
                <span class="arcade-pill">零广告</span>
                <a
                  href="https://game.xiaban.xyz"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="arcade-try"
                >
                  网页试玩 ↗
                </a>
              </div>
            </div>

            <div class="arcade-grid">
              <div v-for="g in GAMES" :key="g.name" class="arcade-tile">
                <div class="game-icon"><img :src="g.icon" :alt="g.name" width="64" height="64" loading="lazy"></div>
                <strong>{{ g.name }}</strong>
              </div>
            </div>

            <!-- 横竖屏实机游玩画面 -->
            <div class="arcade-live">
              <button
                type="button"
                class="arcade-shot-card landscape"
                aria-label="放大查看：水墨剑客横屏实机画面"
                @click="openLightboxByShot(SHOTS.inkBlade)"
              >
                <div class="arcade-shot-frame landscape">
                  <img :src="SHOTS.inkBlade.src" :alt="SHOTS.inkBlade.alt" loading="lazy">
                </div>
                <div class="arcade-shot-meta">
                  <strong>水墨剑客</strong>
                  <span>横屏水墨动作闯关 · 点击放大</span>
                </div>
              </button>

              <button
                type="button"
                class="arcade-shot-card portrait"
                aria-label="放大查看：方块爆破竖屏实机画面"
                @click="openLightboxByShot(SHOTS.blockPuzzle)"
              >
                <div class="arcade-shot-frame portrait">
                  <img :src="SHOTS.blockPuzzle.src" :alt="SHOTS.blockPuzzle.alt" loading="lazy">
                </div>
                <div class="arcade-shot-meta">
                  <strong>方块爆破</strong>
                  <span>进度实时保存 · 自动恢复残局</span>
                </div>
              </button>
            </div>
          </div>
        </section>

        <!-- 应用广场与实用百宝箱 -->
        <section class="sec">
          <div class="sec-head">
            <h2>应用广场与百宝箱</h2>
          </div>

          <div class="spotlight-grid">
            <article v-for="item in APP_SPOTLIGHTS" :key="item.title" class="spotlight-card">
              <button
                type="button"
                class="sp-stage"
                :aria-label="`放大查看：${item.title}实机界面`"
                @click="openLightboxByShot(item.shot)"
              >
                <div class="sp-phone">
                  <img :src="item.shot.src" :alt="item.shot.alt" loading="lazy">
                </div>
                <span class="ms-zoom-pill" aria-hidden="true">看实图</span>
              </button>
              <div class="sp-body">
                <div class="sp-title-row">
                  <strong>{{ item.title }}</strong>
                  <span class="sp-badge">{{ item.badge }}</span>
                </div>
                <p>{{ item.desc }}</p>
              </div>
            </article>
          </div>

          <div class="tool-grid">
            <article v-for="t in TOOLS" :key="t.name" class="tool-card">
              <div class="tool-head">
                <div class="tool-icon"><img :src="t.icon" :alt="t.name" width="40" height="40" loading="lazy"></div>
                <strong>{{ t.name }}</strong>
              </div>
              <p>{{ t.desc }}</p>
            </article>
          </div>
        </section>

        <!-- 社区与作品（4 大场景交互展台） -->
        <section class="sec">
          <div class="sec-head sec-head-row">
            <h2>社区与作品</h2>
            <a
              href="https://chat.xiangban.xyz"
              target="_blank"
              rel="noopener noreferrer"
              class="sec-head-link"
            >
              社区网页版 ↗
            </a>
          </div>

          <div class="community-studio">
            <!-- 移动端 4 标签切换条 -->
            <div class="cs-mobile-tabs" role="tablist" aria-label="社区与作品场景" @keydown="onCommunityTabKeydown">
              <button
                v-for="(ch, idx) in COMMUNITY_CHANNELS"
                :key="ch.tab"
                type="button"
                role="tab"
                class="showcase-tab"
                :class="{ active: idx === communityIdx }"
                :aria-selected="idx === communityIdx"
                @click="communityIdx = idx"
              >
                {{ ch.tab }}
              </button>
            </div>

            <!-- 桌面端左侧 4 通道列表 -->
            <div class="cs-list" role="tablist" aria-label="社区与作品场景" @keydown="onCommunityTabKeydown">
              <button
                v-for="(ch, idx) in COMMUNITY_CHANNELS"
                :key="ch.title"
                type="button"
                role="tab"
                class="cs-item"
                :class="{ active: idx === communityIdx }"
                :aria-selected="idx === communityIdx"
                @click="communityIdx = idx"
              >
                <div class="cs-item-head">
                  <strong>{{ ch.title }}</strong>
                  <span class="cs-item-dot" aria-hidden="true" />
                </div>
                <p>{{ ch.desc }}</p>
              </button>
            </div>

            <!-- 右侧 / 移动端下方双机实拍展台 -->
            <div class="cs-stage-wrap">
              <div class="cs-stage">
                <button
                  type="button"
                  class="cs-phone"
                  :aria-label="`放大查看：${activeCommunityChannel.shots[0].label}`"
                  @click="openLightboxByShot(activeCommunityChannel.shots[0])"
                >
                  <img :src="activeCommunityChannel.shots[0].src" :alt="activeCommunityChannel.shots[0].alt" loading="lazy">
                </button>
                <button
                  type="button"
                  class="cs-phone lift"
                  :aria-label="`放大查看：${activeCommunityChannel.shots[1].label}`"
                  @click="openLightboxByShot(activeCommunityChannel.shots[1])"
                >
                  <img :src="activeCommunityChannel.shots[1].src" :alt="activeCommunityChannel.shots[1].alt" loading="lazy">
                </button>
              </div>
              <div class="cs-caption">
                <div class="cs-caption-tags">
                  <span>{{ activeCommunityChannel.shots[0].label }}</span>
                  <span aria-hidden="true">·</span>
                  <span>{{ activeCommunityChannel.shots[1].label }}</span>
                </div>
                <p class="cs-mobile-desc">{{ activeCommunityChannel.desc }}</p>
                <span class="caption-hint">点击任意实机图放大浏览</span>
              </div>
            </div>
          </div>
        </section>

        <!-- 常见疑问与生态 -->
        <section ref="faqEl" class="sec">
          <div class="sec-head">
            <h2>常见疑问</h2>
          </div>

          <div class="faq-box">
            <div
              v-for="(item, idx) in FAQS"
              :key="item.q"
              class="faq-item"
              :class="{ open: openFaq === idx }"
            >
              <button type="button" class="faq-q" :aria-expanded="openFaq === idx" @click="toggleFaq(idx)">
                <span>{{ item.q }}</span>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </button>
              <div v-show="openFaq === idx" class="faq-a">{{ item.a }}</div>
            </div>
          </div>

          <div class="eco-card">
            <div class="eco-head">
              <span class="eco-title">小伴全端生态</span>
              <a href="/" class="eco-all" @click.prevent="navigate('/')">全部 {{ PRODUCTS.length }} 款产品 ↗</a>
            </div>
            <div class="eco-grid">
              <a class="eco-link" href="/desktop" @click.prevent="navigate('/desktop')">
                <strong>小伴桌面端</strong>
                <span>xiaban.xyz/desktop</span>
              </a>
              <a class="eco-link" href="https://wallpaper.xiangban.xyz" target="_blank" rel="noopener noreferrer">
                <strong>小伴壁纸站</strong>
                <span>wallpaper.xiangban.xyz</span>
              </a>
              <a class="eco-link" href="https://chat.xiangban.xyz" target="_blank" rel="noopener noreferrer">
                <strong>超级小伴社区</strong>
                <span>chat.xiangban.xyz</span>
              </a>
              <a class="eco-link" href="https://game.xiaban.xyz" target="_blank" rel="noopener noreferrer">
                <strong>小伴游戏厅</strong>
                <span>game.xiaban.xyz</span>
              </a>
            </div>
          </div>

          <footer class="lp-foot num">
            <template v-if="env === 'ios'">
              iOS 适配中<template v-if="download"> · Android v{{ download.version }}</template> · arm64
            </template>
            <template v-else>
              <template v-if="download">v{{ download.version }} · </template>arm64 · Android 10+
            </template>
          </footer>
        </section>
      </div>
    </main>

    <!-- 移动端滚动吸底转化条 -->
    <div class="sticky-dl-bar" :class="{ 'hidden-bar': !pastHero }" :aria-hidden="!pastHero">
      <div class="sticky-meta">
        <img :src="BRAND_ICON_URL" alt="小伴" width="34" height="34">
        <div>
          <strong>小伴手机 App</strong>
          <span class="num">
            <template v-if="env === 'ios'">iOS 适配中 · 网页免装体验</template>
            <template v-else-if="download">v{{ download.version }}<template v-if="formatBytes(download.bytes)"> · {{ formatBytes(download.bytes) }}</template></template>
            <template v-else>Android 10+</template>
          </span>
        </div>
      </div>
      <button type="button" class="sticky-btn" :tabindex="pastHero ? 0 : -1" @click="onPrimaryAction">
        {{ env === 'ios' ? '网页体验' : '立即下载' }}
      </button>
    </div>

    <!-- 下载指引 / 更新日志 BottomSheet、实机大图灯箱、微信遮罩 -->
    <Teleport to="body">
      <Transition name="m-fade">
        <div
          v-if="sheetMode !== 'none' && download"
          class="m-dl-overlay"
          :class="{ dark }"
          @click.self="sheetMode = 'none'"
        >
          <div class="sheet" role="dialog" aria-modal="true" :aria-label="sheetMode === 'download' ? '已开始下载 APK' : '更新内容'">
            <div class="sheet-handle" />
            <div class="sheet-head">
              <div class="sheet-title-row">
                <span v-if="sheetMode === 'download'" class="fc-ico green sm" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12" /></svg>
                </span>
                <h3>{{ sheetMode === 'download' ? '已开始下载 APK' : `v${download.version} 更新内容` }}</h3>
              </div>
              <button type="button" class="sheet-close" aria-label="关闭" @click="sheetMode = 'none'">✕</button>
            </div>

            <div v-if="sheetMode === 'download'" class="steps-list">
              <div class="step-row">
                <span class="step-idx">1</span>
                <strong>下拉通知栏，点击 {{ apkFileName }}</strong>
              </div>
              <div class="step-row">
                <span class="step-idx">2</span>
                <strong>允许浏览器安装并确认</strong>
              </div>
              <div class="step-row">
                <span class="step-idx">3</span>
                <strong>覆盖安装保留原有数据</strong>
              </div>
            </div>
            <div v-else class="sheet-meta num">
              {{ formatDate(download.publishedAt) }}
              <template v-if="formatBytes(download.bytes)"> · {{ formatBytes(download.bytes) }}</template>
              · arm64 · Android 10+
            </div>

            <div v-if="sheetMode === 'download'" class="sheet-changelog-head">
              <span>v{{ download.version }} 更新内容</span>
              <span class="num">{{ formatDate(download.publishedAt) }}</span>
            </div>
            <ul class="changelog-ul">
              <li v-for="(line, i) in noteLines(download.notes)" :key="i">{{ line }}</li>
            </ul>

            <div v-if="download.sha256" class="sha-box">
              <div class="sha-code mono">SHA-256: {{ download.sha256.slice(0, 18) }}…{{ download.sha256.slice(-10) }}</div>
              <button type="button" class="sha-copy" @click="copyText(download.sha256, '已复制 SHA-256')">复制</button>
            </div>

            <button
              type="button"
              class="btn-primary-dl compact"
              @click="sheetMode === 'download' ? onRetryDownload() : (startApkDownload(), track('dl_guide_open', 'android-arm64'), sheetMode = 'download')"
            >
              {{ sheetMode === 'download' ? '重新下载' : '立即下载 Android 版' }}
              <template v-if="formatBytes(download.bytes)">（{{ formatBytes(download.bytes) }}）</template>
            </button>
          </div>
        </div>
      </Transition>

      <!-- 实机截图灯箱（自适应竖屏与横屏游戏实拍） -->
      <Transition name="m-fade">
        <div
          v-if="activeLightboxShot"
          class="m-dl-overlay m-lb-overlay"
          :class="{ dark }"
          @click.self="lightboxIdx = null"
        >
          <div
            class="lb-card"
            :class="{ landscape: activeLightboxShot.landscape }"
            role="dialog"
            aria-modal="true"
            :aria-label="`实机界面预览：${activeLightboxShot.label}`"
          >
            <div class="lb-head">
              <div class="lb-title-group">
                <strong>{{ activeLightboxShot.label }}</strong>
                <span class="lb-counter num">{{ (lightboxIdx ?? 0) + 1 }} / {{ GALLERY_SHOTS.length }}</span>
              </div>
              <button type="button" class="sheet-close" aria-label="关闭预览" @click="lightboxIdx = null">✕</button>
            </div>
            <div class="lb-stage">
              <button type="button" class="lb-nav" aria-label="上一张" @click="stepLightbox(-1)">‹</button>
              <div
                class="lb-phone"
                :class="{
                  'built-in-bezel': activeLightboxShot.hasBuiltInBezel,
                  landscape: activeLightboxShot.landscape,
                }"
              >
                <img :src="activeLightboxShot.src" :alt="activeLightboxShot.alt">
              </div>
              <button type="button" class="lb-nav" aria-label="下一张" @click="stepLightbox(1)">›</button>
            </div>
            <div class="lb-tabs" role="tablist" aria-label="切换实机截图">
              <button
                v-for="(shot, idx) in GALLERY_SHOTS"
                :key="shot.src"
                type="button"
                role="tab"
                class="lb-tab"
                :class="{ active: idx === lightboxIdx }"
                :aria-selected="idx === lightboxIdx"
                @click="lightboxIdx = idx"
              >
                {{ shot.label }}
              </button>
            </div>
          </div>
        </div>
      </Transition>

      <!-- 微信 / QQ 内置浏览器拦截引导遮罩 -->
      <Transition name="m-fade">
        <div
          v-if="showWechatMask"
          class="wx-guide-mask"
          :class="{ dark }"
        >
          <div class="wx-arrow-hint" aria-hidden="true">
            <svg width="34" height="34" viewBox="0 0 36 36" fill="none" stroke="#fff" stroke-width="2.4">
              <path d="M6 30 C16 26, 23 18, 27 5" />
              <path d="M19 9 L27 5 L30 13" />
            </svg>
            <span>点这里用浏览器打开</span>
          </div>

          <div class="wx-card" role="dialog" aria-modal="true" aria-label="在浏览器中打开下载">
            <h3>微信内无法直接下载 APK</h3>
            <div class="wx-steps">
              <div class="wx-step">
                <span class="wx-step-n">1</span>
                <strong>点击右上角「···」</strong>
              </div>
              <div class="wx-step">
                <span class="wx-step-n">2</span>
                <strong>选择「在浏览器中打开」</strong>
              </div>
            </div>
            <button type="button" class="btn-primary-dl compact" @click="copyText(shareUrl, '已复制链接，去浏览器粘贴即可')">
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
              <span>复制链接去浏览器打开</span>
            </button>
            <button type="button" class="btn-secondary sm wx-dismiss" @click="showWechatMask = false">
              继续浏览页面
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.m-dl-page {
  --canvas: #fcfaf7;
  --canvas-soft: #f3efe8;
  --surface: #ffffff;
  --surface-elev: #ffffff;
  --ink: #19171a;
  --ink-2: #504b53;
  --ink-3: #6c6670;
  --line: rgba(28, 22, 28, 0.085);
  --line-strong: rgba(28, 22, 28, 0.16);
  --fill: #efeae2;
  --coral: #ee4f6d;
  --coral-grad: linear-gradient(135deg, #ff5b7d 0%, #f9744b 100%);
  --coral-soft: #fff0f3;
  --coral-ink: #c93352;
  --coral-shadow: 0 12px 26px rgba(238, 79, 109, 0.28);
  --ok: #138449;
  --ok-soft: #eaf8f0;
  --warn: #b45309;
  --warn-soft: #fff4e2;
  --glass: rgba(252, 250, 247, 0.88);
  --stage-fade: #f4efe8;
  --float-shadow: 0 14px 36px rgba(25, 18, 24, 0.14);
  --ease: cubic-bezier(0.22, 1, 0.36, 1);
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;

  min-height: 100vh;
  min-height: 100dvh;
  color: var(--ink);
  color-scheme: light;
  background:
    radial-gradient(78% 340px at 50% -70px, rgba(255, 107, 134, 0.14), transparent 70%),
    radial-gradient(50% 260px at 88% 120px, rgba(249, 144, 86, 0.09), transparent 66%),
    var(--canvas);
}

.m-dl-page.dark {
  --canvas: #111114;
  --canvas-soft: #1a1a21;
  --surface: #1d1d24;
  --surface-elev: #26262f;
  --ink: #f4f3f6;
  --ink-2: #bbb7c2;
  --ink-3: #9a95a3;
  --line: rgba(255, 255, 255, 0.095);
  --line-strong: rgba(255, 255, 255, 0.17);
  --fill: #272731;
  --coral-soft: rgba(255, 91, 125, 0.16);
  --coral-ink: #ff7c96;
  --coral-shadow: 0 12px 28px rgba(242, 92, 114, 0.32);
  --ok: #34d399;
  --ok-soft: rgba(52, 211, 153, 0.14);
  --warn: #fbbf24;
  --warn-soft: rgba(251, 191, 36, 0.14);
  --glass: rgba(17, 17, 20, 0.88);
  --stage-fade: #1a1a21;
  --float-shadow: 0 18px 42px rgba(0, 0, 0, 0.54);

  color-scheme: dark;
  background:
    radial-gradient(78% 340px at 50% -70px, rgba(255, 91, 125, 0.16), transparent 72%),
    radial-gradient(50% 260px at 88% 130px, rgba(249, 116, 75, 0.09), transparent 66%),
    var(--canvas);
}

.m-dl-page ::selection {
  background: rgba(238, 79, 109, 0.22);
  color: var(--ink);
}

.m-dl-page :is(a, button):focus-visible {
  outline: 2px solid var(--coral);
  outline-offset: 2px;
}

.m-dl-page svg {
  flex: none;
  stroke-width: 1.85;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.m-dl-page svg:not([fill]) {
  fill: none;
  stroke: currentColor;
}
.num { font-variant-numeric: tabular-nums; }
.mono { font-family: var(--mono); }
.accent-text { color: var(--coral-ink); }

/* ==================== 顶栏 ==================== */
.lp-topbar {
  position: sticky;
  top: 0;
  z-index: 30;
  background: var(--glass);
  backdrop-filter: blur(18px) saturate(1.4);
  -webkit-backdrop-filter: blur(18px) saturate(1.4);
  border-bottom: 1px solid var(--line);
  padding-top: env(safe-area-inset-top, 0px);
}
.lp-topbar-in {
  max-width: 980px;
  margin: 0 auto;
  height: 54px;
  padding: 0 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.lp-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  border-radius: 10px;
}
.lp-brand-icon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  flex: none;
  overflow: hidden;
  background: var(--coral-grad);
  box-shadow: 0 3px 10px rgba(238, 79, 109, 0.22);
}
.lp-brand-icon.lg {
  width: 44px;
  height: 44px;
  border-radius: 13px;
}
.lp-brand-icon img { width: 100%; height: 100%; object-fit: cover; }
.lp-brand-name { font-size: 15px; font-weight: 740; letter-spacing: -0.02em; white-space: nowrap; }
.lp-ver {
  font-size: 11px;
  font-weight: 650;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--fill);
  color: var(--ink-2);
  white-space: nowrap;
}
.lp-ver--ios {
  background: var(--warn-soft);
  color: var(--warn);
}
.lp-top-right { display: flex; align-items: center; gap: 6px; }
.lp-link-chip {
  height: 32px;
  padding: 0 11px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink-2);
  display: none;
  align-items: center;
  transition: background 0.15s, color 0.15s;
}
.lp-link-chip:hover { background: var(--fill); color: var(--ink); }
@media (min-width: 520px) {
  .lp-link-chip { display: inline-flex; }
}
.lp-icon-btn {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  color: var(--ink-2);
  transition: background 0.15s, color 0.15s;
}
.lp-icon-btn:hover { background: var(--fill); color: var(--ink); }
.lp-mini-dl {
  height: 34px;
  padding: 0 14px;
  border-radius: 999px;
  background: var(--ink);
  color: var(--canvas);
  font-size: 12.5px;
  font-weight: 660;
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
  transition: transform 0.16s var(--ease), background 0.2s, opacity 0.15s;
}
.lp-mini-dl.coral { background: var(--coral-grad); color: #fff; }
.lp-mini-dl:active { transform: scale(0.96); }
@media (max-width: 799px) {
  .lp-mini-dl.mobile-hidden {
    opacity: 0;
    pointer-events: none;
    transform: translateY(-4px);
  }
}

/* ==================== 主体布局 ==================== */
.lp-main {
  max-width: 980px;
  margin: 0 auto;
  padding: 20px 16px calc(98px + env(safe-area-inset-bottom, 0px));
}

/* ==================== PC 宽屏首屏 ==================== */
.pc-hero-stage { display: none; }

@media (min-width: 800px) {
  .lp-main { padding: 40px 24px 80px; }
  .pc-hero-stage {
    display: grid;
    grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
    gap: 36px;
    align-items: center;
  }
}

.pc-brand-row { display: flex; align-items: center; gap: 12px; }
.pc-brand-title { font-size: 16px; font-weight: 750; letter-spacing: -0.015em; }
.pc-brand-sub { font-size: 12.5px; color: var(--ink-3); margin-top: 2px; }
.pc-left h1 {
  font-size: clamp(32px, 3.6vw, 40px);
  line-height: 1.16;
  letter-spacing: -0.03em;
  font-weight: 800;
  margin-top: 18px;
  text-wrap: balance;
}
.pc-sub {
  font-size: 14.5px;
  color: var(--ink-2);
  margin-top: 12px;
  line-height: 1.6;
}
.pc-err-box { margin-top: 22px; }

.qr-panel {
  margin-top: 22px;
  padding: 16px;
  border-radius: 18px;
  background: var(--surface);
  border: 1px solid var(--line);
  display: flex;
  align-items: center;
  gap: 16px;
}
.qr-box {
  width: 112px;
  height: 112px;
  padding: 8px;
  border-radius: 12px;
  background: #ffffff;
  border: 1px solid rgba(25, 23, 26, 0.08);
  flex: none;
  display: grid;
  place-items: center;
}
.qr-meta { min-width: 0; }
.qr-meta strong { display: block; font-size: 15px; font-weight: 740; }
.qr-meta p { font-size: 12.5px; color: var(--ink-2); margin-top: 4px; line-height: 1.5; }
.qr-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.qr-btn-sm {
  height: 38px;
  padding: 0 16px;
  border-radius: 11px;
  font-size: 13px;
  font-weight: 680;
  background: var(--coral-grad);
  color: #fff;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  box-shadow: 0 8px 20px rgba(238, 79, 109, 0.25);
  transition: transform 0.14s var(--ease), filter 0.15s;
}
.qr-btn-sm:hover:not(:disabled) { filter: brightness(1.04); transform: translateY(-1px); }
.qr-btn-sm:active:not(:disabled) { transform: scale(0.98); }
.qr-btn-sm:disabled { opacity: 0.6; cursor: not-allowed; }
.qr-btn-ghost {
  height: 38px;
  padding: 0 14px;
  border-radius: 11px;
  font-size: 13px;
  font-weight: 620;
  background: var(--canvas-soft);
  border: 1px solid var(--line-strong);
  color: var(--ink-2);
  transition: background 0.15s, color 0.15s;
}
.qr-btn-ghost:hover { background: var(--fill); color: var(--ink); }

.pc-meta-row {
  margin-top: 16px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  font-size: 12.5px;
  color: var(--ink-3);
}
.meta-dot { opacity: 0.6; }
.sha-inline {
  margin-left: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--fill);
  color: var(--ink-2);
  font-size: 11px;
  font-weight: 600;
  transition: color 0.15s, background 0.15s;
}
.sha-inline:hover { color: var(--ink); background: var(--line-strong); }

.pc-alt-row { margin-top: 14px; }
.pc-desk-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--ink-2);
  transition: color 0.15s;
}
.pc-desk-link span {
  color: var(--coral-ink);
  font-weight: 660;
  text-underline-offset: 3px;
}
.pc-desk-link:hover span { text-decoration: underline; }

.pc-showcase {
  border-radius: 22px;
  background: var(--surface);
  border: 1px solid var(--line);
  padding: 12px;
}
.pc-stage {
  padding: 22px 18px 14px;
}
.pc-stage .phone-pair { gap: 16px; }
.pc-stage .shot-frame { width: 168px; max-width: 46%; }

/* ==================== 移动首屏 ==================== */
.mobile-hero {
  max-width: 440px;
  margin: 0 auto;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 6px;
}
.hero-icon-wrap { position: relative; margin-bottom: 14px; }
.hero-icon {
  position: relative;
  width: 68px;
  height: 68px;
  border-radius: 19px;
  overflow: hidden;
  background: var(--coral-grad);
  box-shadow: 0 12px 28px rgba(238, 79, 109, 0.28), 0 0 0 1px rgba(255, 255, 255, 0.45) inset;
}
.hero-icon img { width: 100%; height: 100%; object-fit: cover; }
.mobile-hero h1 {
  font-size: 28px;
  line-height: 1.2;
  letter-spacing: -0.03em;
  font-weight: 800;
  color: var(--ink);
  text-wrap: balance;
}
.hero-sub {
  margin-top: 9px;
  font-size: 13.5px;
  color: var(--ink-2);
  line-height: 1.6;
  text-wrap: balance;
}
.sub-seg { white-space: nowrap; }

.hero-cta-box { width: 100%; margin-top: 18px; }
.btn-primary-dl {
  width: 100%;
  height: 52px;
  padding: 0 18px;
  border-radius: 15px;
  background: var(--coral-grad);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  font-size: 15.5px;
  font-weight: 730;
  box-shadow: var(--coral-shadow);
  transition: transform 0.14s var(--ease), filter 0.16s;
}
.btn-primary-dl:hover:not(:disabled) { filter: brightness(1.04); }
.btn-primary-dl:active:not(:disabled) { transform: scale(0.982); }
.btn-primary-dl:disabled { opacity: 0.65; cursor: not-allowed; }
.btn-primary-dl.compact { height: 46px; font-size: 14.5px; }
.btn-dl-meta {
  font-size: 12px;
  font-weight: 600;
  opacity: 0.92;
  padding-left: 8px;
  border-left: 1px solid rgba(255, 255, 255, 0.35);
}

.btn-secondary {
  width: 100%;
  height: 44px;
  padding: 0 14px;
  border-radius: 13px;
  background: var(--surface);
  color: var(--ink);
  border: 1px solid var(--line-strong);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 650;
  transition: background 0.15s;
}
.btn-secondary:hover { background: var(--canvas-soft); }
.btn-secondary.sm { height: 40px; font-size: 12.5px; }

.err-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 14px;
  background: var(--surface);
  border: 1px solid var(--line-strong);
  font-size: 13px;
  color: var(--ink-2);
}
.err-retry {
  height: 32px;
  padding: 0 14px;
  border-radius: 999px;
  background: var(--coral-grad);
  color: #fff;
  font-size: 12px;
  font-weight: 660;
  flex: none;
}

.trust-row {
  margin-top: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  font-size: 12px;
  color: var(--ink-3);
}
.trust-item { display: inline-flex; align-items: center; gap: 4px; }
.trust-item svg { width: 13.5px; height: 13.5px; color: var(--ok); }
.quick-links-row {
  margin-top: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
}
.text-chip {
  min-height: 34px;
  padding: 0 13px;
  border-radius: 999px;
  background: var(--surface);
  border: 1px solid var(--line);
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-2);
  display: inline-flex;
  align-items: center;
  transition: border-color 0.15s, color 0.15s;
}
.text-chip:hover { border-color: var(--line-strong); color: var(--ink); }

/* ==================== 实机 4 场景切换展台 ==================== */
.showcase-card {
  margin-top: 18px;
  width: 100%;
  border-radius: 20px;
  background: var(--surface);
  border: 1px solid var(--line);
  padding: 10px;
}
.showcase-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  border-radius: 13px;
  background: var(--canvas-soft);
  margin-bottom: 10px;
}
.showcase-tab {
  height: 34px;
  padding: 0 6px;
  border-radius: 9px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-2);
  white-space: nowrap;
  transition: background 0.16s, color 0.16s, box-shadow 0.16s;
}
.showcase-tab:hover:not(.active) { color: var(--ink); }
.showcase-tab.active {
  background: var(--surface-elev);
  color: var(--ink);
  font-weight: 700;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
}
.showcase-stage {
  border-radius: 15px;
  padding: 18px 12px 12px;
  background:
    radial-gradient(85% 90% at 88% 8%, rgba(255, 107, 134, 0.15), transparent 62%),
    radial-gradient(75% 80% at 10% 95%, rgba(249, 144, 86, 0.13), transparent 62%),
    var(--canvas-soft);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
.phone-pair {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 12px;
  width: 100%;
  padding-top: 6px;
}
.shot-frame {
  width: 146px;
  max-width: 44%;
  aspect-ratio: 470 / 1024;
  border-radius: 20px;
  overflow: hidden;
  background: #ffffff;
  box-shadow:
    0 14px 30px rgba(24, 18, 24, 0.15),
    0 0 0 1px rgba(24, 22, 26, 0.12);
  flex: none;
  cursor: zoom-in;
  transition: transform 0.25s var(--ease), box-shadow 0.25s var(--ease);
}
.shot-frame:hover {
  transform: translateY(-4px);
  box-shadow:
    0 20px 36px rgba(24, 18, 24, 0.2),
    0 0 0 1px rgba(238, 79, 109, 0.28);
}
.shot-frame.built-in-bezel { background: #121216; }
.shot-frame.lift { transform: translateY(-8px); }
.shot-frame.lift:hover { transform: translateY(-12px); }
.shot-frame img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top center;
}
.shot-frame.built-in-bezel img { transform: scale(1.03); }
.m-dl-page.dark .shot-frame {
  box-shadow:
    0 18px 36px rgba(0, 0, 0, 0.48),
    0 0 0 1px rgba(255, 255, 255, 0.14);
}
.m-dl-page.dark .shot-frame img,
.m-dl-page.dark .fc-thumb img,
.m-dl-page.dark .sp-phone img,
.m-dl-page.dark .cs-phone img {
  filter: brightness(0.94);
}

.showcase-caption {
  width: 100%;
  padding: 10px 14px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.9);
  border: 1px solid rgba(25, 23, 26, 0.06);
  text-align: center;
}
.m-dl-page.dark .showcase-caption {
  background: rgba(28, 28, 35, 0.9);
  border-color: rgba(255, 255, 255, 0.08);
}
.showcase-caption strong {
  display: block;
  font-size: 13px;
  font-weight: 680;
  color: var(--ink);
  line-height: 1.45;
  text-wrap: balance;
}
.caption-hint {
  display: block;
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--ink-3);
}

/* ==================== iOS 承接卡 ==================== */
.ios-status-card {
  width: 100%;
  margin-top: 16px;
  padding: 16px;
  border-radius: 18px;
  text-align: left;
  background: var(--surface);
  border: 1px solid var(--line);
}
.ios-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--warn-soft);
  color: var(--warn);
  font-size: 12px;
  font-weight: 700;
}
.ios-status-card h3 { font-size: 16.5px; font-weight: 740; margin-top: 10px; }
.ios-status-card p { font-size: 13px; color: var(--ink-2); line-height: 1.6; margin-top: 5px; }
.ios-web-list { margin-top: 14px; display: flex; flex-direction: column; gap: 8px; }
.ios-web-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 12px;
  border-radius: 13px;
  background: var(--canvas-soft);
  border: 1px solid var(--line);
  transition: border-color 0.15s;
}
.ios-web-item:hover { border-color: var(--line-strong); }
.ios-web-left { display: flex; align-items: center; gap: 10px; min-width: 0; }
.ios-web-ico {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  flex: none;
  background: var(--surface);
  border: 1px solid var(--line);
  color: var(--ink);
}
.ios-web-item strong { display: block; font-size: 13.5px; font-weight: 700; }
.ios-web-left > div > span { display: block; font-size: 11.5px; color: var(--ink-3); margin-top: 1px; }
.ios-go {
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  background: var(--ink);
  color: var(--canvas);
  font-size: 12px;
  font-weight: 650;
  flex: none;
  display: inline-flex;
  align-items: center;
}
.ios-sub-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 12px;
}

/* ==================== 区块长卷 ==================== */
.lp-sections {
  max-width: 440px;
  margin: 0 auto;
}
@media (min-width: 800px) {
  .lp-sections { max-width: 980px; }
}

.sec { margin-top: 36px; }
@media (min-width: 800px) {
  .sec { margin-top: 48px; }
}
.sec-head { margin-bottom: 14px; padding: 0 2px; }
.sec-head-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}
.sec-head-link {
  font-size: 13px;
  font-weight: 650;
  color: var(--coral-ink);
  white-space: nowrap;
}
.sec-head-link:hover { text-decoration: underline; text-underline-offset: 3px; }
.sec-head h2 {
  font-size: 20px;
  font-weight: 780;
  letter-spacing: -0.025em;
  line-height: 1.25;
  color: var(--ink);
}
@media (min-width: 800px) {
  .sec-head h2 { font-size: 22px; }
}

/* 随身 AI 伙伴 */
.bento-grid { display: grid; grid-template-columns: 1fr; gap: 12px; }
@media (min-width: 800px) {
  .bento-grid { grid-template-columns: 1fr 1fr; gap: 16px; }
}

.feature-card {
  border-radius: 16px;
  background: var(--surface);
  border: 1px solid var(--line);
  padding: 18px;
  transition: border-color 0.2s;
}
.feature-card:hover { border-color: var(--line-strong); }
.fc-ico {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  display: grid;
  place-items: center;
  flex: none;
}
.fc-ico.sm { width: 28px; height: 28px; border-radius: 9px; }
.fc-ico.coral { background: var(--coral-soft); color: var(--coral-ink); }
.fc-ico.green { background: var(--ok-soft); color: var(--ok); }
.fc-copy {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
}
.feature-card h3 {
  font-size: 16.5px;
  font-weight: 740;
  margin-top: 12px;
  letter-spacing: -0.015em;
}
.feature-card p {
  font-size: 13.5px;
  color: var(--ink-2);
  line-height: 1.62;
  margin-top: 6px;
}
.fc-zoom-link {
  margin-top: 14px;
  font-size: 12.5px;
  font-weight: 650;
  color: var(--coral-ink);
  padding: 4px 0;
  text-underline-offset: 3px;
}
.fc-zoom-link:hover { text-decoration: underline; }
.fc-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 104px;
  gap: 14px;
  align-items: center;
}
@media (min-width: 800px) {
  .fc-split {
    grid-template-columns: minmax(0, 1fr) 130px;
    gap: 20px;
  }
}
.fc-thumb {
  width: 100%;
  aspect-ratio: 470 / 1024;
  border-radius: 15px;
  overflow: hidden;
  background: #ffffff;
  box-shadow:
    0 10px 22px rgba(20, 16, 20, 0.12),
    0 0 0 1px rgba(24, 22, 26, 0.11);
  cursor: zoom-in;
  transition: transform 0.24s var(--ease), box-shadow 0.24s var(--ease);
}
.fc-thumb:hover {
  transform: translateY(-3px);
  box-shadow:
    0 14px 28px rgba(20, 16, 20, 0.16),
    0 0 0 1px rgba(238, 79, 109, 0.28);
}
.m-dl-page.dark .fc-thumb {
  box-shadow:
    0 12px 26px rgba(0, 0, 0, 0.45),
    0 0 0 1px rgba(255, 255, 255, 0.12);
}
.fc-thumb img { width: 100%; height: 100%; object-fit: cover; object-position: top center; }

/* 官方游乐场 */
.arcade-card {
  border-radius: 18px;
  padding: 20px 16px 20px;
  position: relative;
  overflow: hidden;
  background: linear-gradient(155deg, #1e1c24 0%, #141318 100%);
  color: #f5f4f8;
  border: 1px solid rgba(255, 255, 255, 0.09);
}
.m-dl-page.dark .arcade-card {
  background: linear-gradient(155deg, #22212b 0%, #18181f 100%);
  border-color: rgba(255, 255, 255, 0.12);
}
.arcade-glow {
  position: absolute;
  top: -50px;
  right: -40px;
  width: 210px;
  height: 210px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 91, 125, 0.28), transparent 68%);
  pointer-events: none;
}
.arcade-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  position: relative;
  z-index: 1;
}
.arcade-head h3 { font-size: 16.5px; font-weight: 740; letter-spacing: -0.015em; }
.arcade-badges {
  display: flex;
  align-items: center;
  gap: 8px;
}
.arcade-pill {
  font-size: 11.5px;
  font-weight: 650;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  color: rgba(245, 244, 248, 0.88);
}
.arcade-try {
  font-size: 12px;
  font-weight: 660;
  padding: 4px 11px;
  border-radius: 999px;
  background: rgba(255, 91, 125, 0.2);
  color: #ffc2ce;
  border: 1px solid rgba(255, 114, 142, 0.34);
  transition: background 0.15s, color 0.15s;
}
.arcade-try:hover {
  background: rgba(255, 91, 125, 0.34);
  color: #ffffff;
}
.arcade-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px 10px;
  position: relative;
  z-index: 1;
  margin-top: 20px;
}
@media (min-width: 800px) {
  .arcade-card { padding: 24px; }
  .arcade-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 16px; }
}
.arcade-tile { text-align: center; }
.game-icon {
  width: 62px;
  height: 62px;
  margin: 0 auto 8px;
  border-radius: 16px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  box-shadow: 0 10px 20px rgba(0, 0, 0, 0.34);
  transition: transform 0.22s var(--ease);
}
.arcade-tile:hover .game-icon { transform: translateY(-3px); }
.game-icon img { width: 100%; height: 100%; object-fit: cover; }
.arcade-tile strong {
  display: block;
  font-size: 12.5px;
  font-weight: 650;
  color: #f5f4f8;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 游乐场实机横竖屏画面 */
.arcade-live {
  position: relative;
  z-index: 1;
  margin-top: 22px;
  padding-top: 20px;
  border-top: 1px solid rgba(255, 255, 255, 0.09);
  display: grid;
  grid-template-columns: 1fr;
  gap: 14px;
  align-items: stretch;
}
@media (min-width: 800px) {
  .arcade-live {
    grid-template-columns: minmax(0, 1fr) 210px;
    gap: 18px;
  }
}
.arcade-shot-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  padding: 12px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid rgba(255, 255, 255, 0.09);
  text-align: left;
  cursor: zoom-in;
  transition: background 0.18s, border-color 0.18s, transform 0.22s var(--ease);
}
.arcade-shot-card:hover {
  background: rgba(255, 255, 255, 0.075);
  border-color: rgba(255, 114, 142, 0.38);
  transform: translateY(-2px);
}
.arcade-shot-frame {
  width: 100%;
  border-radius: 13px;
  overflow: hidden;
  background: #0d0d11;
  box-shadow: 0 12px 26px rgba(0, 0, 0, 0.42);
}
.arcade-shot-frame.landscape {
  aspect-ratio: 1024 / 470;
  margin: auto 0;
}
.arcade-shot-frame.portrait {
  width: 166px;
  margin: 0 auto;
  aspect-ratio: 470 / 1024;
  border-radius: 18px;
}
@media (min-width: 800px) {
  .arcade-shot-frame.portrait {
    width: 158px;
  }
}
.arcade-shot-frame img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top center;
}
.arcade-shot-meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 10px;
  padding: 0 2px;
}
.arcade-shot-meta strong {
  font-size: 13.5px;
  font-weight: 720;
  color: #f8f7fb;
}
.arcade-shot-meta span {
  font-size: 12px;
  color: rgba(245, 244, 248, 0.68);
}

/* 应用广场与热门小程序三栏实机卡 */
.spotlight-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
  margin-bottom: 14px;
}
@media (min-width: 800px) {
  .spotlight-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
  }
}
.spotlight-card {
  border-radius: 16px;
  background: var(--surface);
  border: 1px solid var(--line);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  transition: border-color 0.2s;
}
.spotlight-card:hover { border-color: var(--line-strong); }
.sp-stage {
  position: relative;
  width: 100%;
  height: 236px;
  padding: 18px 16px 0;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  overflow: hidden;
  background:
    radial-gradient(75% 85% at 50% 0%, rgba(255, 107, 134, 0.11), transparent 68%),
    var(--canvas-soft);
  border-bottom: 1px solid var(--line);
  cursor: zoom-in;
}
@media (min-width: 800px) {
  .sp-stage { height: 256px; padding-top: 20px; }
}
.sp-stage::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 44px;
  background: linear-gradient(to top, var(--stage-fade), transparent);
  pointer-events: none;
}
.sp-phone {
  width: 166px;
  aspect-ratio: 470 / 1024;
  border-radius: 20px;
  overflow: hidden;
  background: #ffffff;
  box-shadow:
    0 14px 28px rgba(24, 18, 24, 0.15),
    0 0 0 1px rgba(24, 22, 26, 0.11);
  transition: transform 0.28s var(--ease);
}
@media (min-width: 800px) {
  .sp-phone { width: 174px; }
}
.m-dl-page.dark .sp-phone {
  box-shadow:
    0 16px 32px rgba(0, 0, 0, 0.5),
    0 0 0 1px rgba(255, 255, 255, 0.14);
}
.sp-stage:hover .sp-phone { transform: translateY(-5px); }
.sp-stage:hover .ms-zoom-pill,
.sp-stage:focus-visible .ms-zoom-pill {
  opacity: 1;
  transform: translateY(0);
}
.sp-phone img { width: 100%; height: 100%; object-fit: cover; object-position: top center; }
.sp-body { padding: 14px 15px 16px; }
.sp-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.sp-title-row strong { font-size: 15px; font-weight: 730; }
.sp-badge {
  font-size: 11px;
  font-weight: 650;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--fill);
  color: var(--ink-2);
  white-space: nowrap;
}
.sp-body p { font-size: 12.5px; color: var(--ink-2); line-height: 1.55; margin-top: 6px; }

/* 实用百宝箱 */
.tool-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
@media (min-width: 800px) {
  .tool-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
}
.tool-card {
  padding: 15px;
  border-radius: 15px;
  background: var(--surface);
  border: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  gap: 10px;
  transition: border-color 0.18s, transform 0.2s var(--ease);
}
.tool-card:hover {
  border-color: var(--line-strong);
  transform: translateY(-2px);
}
.tool-head { display: flex; align-items: center; gap: 10px; }
.tool-icon {
  width: 40px;
  height: 40px;
  border-radius: 11px;
  overflow: hidden;
  flex: none;
  border: 1px solid var(--line);
  background: var(--canvas-soft);
}
.tool-icon img { width: 100%; height: 100%; object-fit: cover; }
.tool-head strong { font-size: 14px; font-weight: 720; line-height: 1.25; }
.tool-card p { font-size: 12.5px; color: var(--ink-2); line-height: 1.55; }

.ms-zoom-pill {
  position: absolute;
  top: 12px;
  right: 12px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 620;
  background: rgba(25, 23, 26, 0.64);
  color: #ffffff;
  opacity: 0;
  transform: translateY(-2px);
  transition: opacity 0.18s, transform 0.18s;
}

/* 社区与作品（4 场景交互展台） */
.community-studio {
  border-radius: 20px;
  background: var(--surface);
  border: 1px solid var(--line);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.cs-mobile-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  border-radius: 13px;
  background: var(--canvas-soft);
}
.cs-list { display: none; }
.cs-stage-wrap {
  border-radius: 15px;
  padding: 20px 14px 14px;
  background:
    radial-gradient(85% 90% at 86% 10%, rgba(255, 107, 134, 0.13), transparent 64%),
    radial-gradient(75% 80% at 12% 94%, rgba(249, 144, 86, 0.11), transparent 64%),
    var(--canvas-soft);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}
.cs-stage {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 12px;
  width: 100%;
  padding-top: 8px;
}
.cs-phone {
  width: 148px;
  max-width: 45%;
  aspect-ratio: 470 / 1024;
  border-radius: 20px;
  overflow: hidden;
  background: #ffffff;
  box-shadow:
    0 14px 30px rgba(24, 18, 24, 0.15),
    0 0 0 1px rgba(24, 22, 26, 0.12);
  cursor: zoom-in;
  flex: none;
  transition: transform 0.26s var(--ease), box-shadow 0.24s var(--ease);
}
.cs-phone.lift { transform: translateY(-8px); }
.cs-phone:hover {
  transform: translateY(-4px);
  box-shadow:
    0 20px 36px rgba(24, 18, 24, 0.2),
    0 0 0 1px rgba(238, 79, 109, 0.28);
}
.cs-phone.lift:hover { transform: translateY(-12px); }
.cs-phone img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top center;
}
.m-dl-page.dark .cs-phone {
  box-shadow:
    0 18px 36px rgba(0, 0, 0, 0.48),
    0 0 0 1px rgba(255, 255, 255, 0.14);
}
.cs-caption {
  width: 100%;
  padding: 10px 14px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.9);
  border: 1px solid rgba(25, 23, 26, 0.06);
  text-align: center;
}
.m-dl-page.dark .cs-caption {
  background: rgba(28, 28, 35, 0.9);
  border-color: rgba(255, 255, 255, 0.08);
}
.cs-caption-tags {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink);
}
.cs-mobile-desc {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--ink-2);
  line-height: 1.55;
  text-wrap: balance;
}
@media (min-width: 800px) {
  .community-studio {
    padding: 16px;
    display: grid;
    grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.08fr);
    gap: 18px;
    align-items: stretch;
  }
  .cs-mobile-tabs,
  .cs-mobile-desc {
    display: none;
  }
  .cs-list {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 8px;
  }
  .cs-item {
    width: 100%;
    text-align: left;
    padding: 14px 16px;
    border-radius: 14px;
    background: transparent;
    border: 1px solid transparent;
    transition: background 0.16s, border-color 0.16s;
  }
  .cs-item:hover:not(.active) {
    background: var(--canvas-soft);
  }
  .cs-item.active {
    background: var(--canvas-soft);
    border-color: var(--line-strong);
  }
  .cs-item-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .cs-item strong {
    font-size: 15px;
    font-weight: 730;
    color: var(--ink);
  }
  .cs-item-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: transparent;
    flex: none;
    transition: background 0.16s;
  }
  .cs-item.active .cs-item-dot {
    background: var(--coral);
  }
  .cs-item p {
    margin-top: 5px;
    font-size: 12.5px;
    color: var(--ink-2);
    line-height: 1.58;
  }
  .cs-stage-wrap {
    padding: 24px 18px 16px;
    justify-content: space-between;
  }
  .cs-stage { gap: 16px; }
  .cs-phone { width: 176px; }
}

/* ==================== FAQ & 生态 ==================== */
.faq-box {
  border-radius: 16px;
  background: var(--surface);
  border: 1px solid var(--line);
  overflow: hidden;
}
.faq-item { border-bottom: 1px solid var(--line); }
.faq-item:last-child { border-bottom: 0; }
.faq-q {
  width: 100%;
  padding: 15px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 14px;
  font-weight: 660;
  text-align: left;
  color: var(--ink);
  transition: background 0.15s;
}
.faq-q:hover { background: var(--canvas-soft); }
.faq-q svg { width: 16px; height: 16px; color: var(--ink-3); transition: transform 0.2s var(--ease); }
.faq-item.open .faq-q svg { transform: rotate(180deg); color: var(--ink); }
.faq-a { padding: 0 16px 15px; font-size: 13px; color: var(--ink-2); line-height: 1.65; }

.eco-card {
  margin-top: 18px;
  border-radius: 16px;
  background: var(--surface);
  border: 1px solid var(--line);
  padding: 16px;
}
.eco-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.eco-title { font-size: 12.5px; font-weight: 700; color: var(--ink-2); }
.eco-all {
  font-size: 12px;
  font-weight: 640;
  color: var(--coral-ink);
}
.eco-all:hover { text-decoration: underline; text-underline-offset: 3px; }
.eco-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
@media (min-width: 800px) {
  .eco-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
}
.eco-link {
  min-width: 0;
  overflow: hidden;
  padding: 11px 12px;
  border-radius: 12px;
  background: var(--canvas-soft);
  border: 1px solid transparent;
  transition: border-color 0.15s, background 0.15s, transform 0.18s var(--ease);
}
.eco-link:hover {
  border-color: var(--line-strong);
  background: var(--fill);
  transform: translateY(-1px);
}
.eco-link strong { display: block; font-size: 13px; font-weight: 700; }
.eco-link span {
  display: block;
  font-size: 11px;
  color: var(--ink-3);
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lp-foot {
  margin-top: 22px;
  text-align: center;
  font-size: 12px;
  color: var(--ink-3);
}

/* ==================== 移动端吸底浮动下载条 ==================== */
.sticky-dl-bar {
  position: fixed;
  left: 12px;
  right: 12px;
  bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  max-width: 440px;
  margin: 0 auto;
  z-index: 32;
  padding: 9px 10px 9px 12px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(18px) saturate(1.5);
  -webkit-backdrop-filter: blur(18px) saturate(1.5);
  border: 1px solid var(--line-strong);
  box-shadow: var(--float-shadow);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  transition: transform 0.24s var(--ease), opacity 0.24s ease;
}
.m-dl-page.dark .sticky-dl-bar {
  background: rgba(30, 30, 37, 0.94);
  border-color: rgba(255, 255, 255, 0.13);
}
.sticky-dl-bar.hidden-bar {
  transform: translateY(130%);
  opacity: 0;
  pointer-events: none;
}
.sticky-meta { display: flex; align-items: center; gap: 10px; min-width: 0; }
.sticky-meta img { width: 34px; height: 34px; border-radius: 10px; flex: none; }
.sticky-meta strong { display: block; font-size: 13.5px; font-weight: 730; line-height: 1.2; }
.sticky-meta span {
  display: block;
  font-size: 11.5px;
  color: var(--ink-3);
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sticky-btn {
  height: 38px;
  padding: 0 16px;
  border-radius: 11px;
  flex: none;
  background: var(--coral-grad);
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  box-shadow: 0 6px 16px rgba(238, 79, 109, 0.26);
}

@media (min-width: 800px) {
  .mobile-hero,
  .sticky-dl-bar {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .m-dl-page *,
  .m-dl-page *::before,
  .m-dl-page *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
</style>

<style>
/* Teleported BottomSheet, Lightbox & WeChat Mask */
.m-fade-enter-active,
.m-fade-leave-active {
  transition: opacity 0.15s ease;
}
.m-fade-enter-active .sheet,
.m-fade-leave-active .sheet,
.m-fade-enter-active .lb-card,
.m-fade-leave-active .lb-card,
.m-fade-enter-active .wx-card,
.m-fade-leave-active .wx-card {
  transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}
.m-fade-enter-from,
.m-fade-leave-to {
  opacity: 0;
}
.m-fade-enter-from .sheet,
.m-fade-leave-to .sheet {
  transform: translateY(18px);
}
.m-fade-enter-from .lb-card,
.m-fade-leave-to .lb-card,
.m-fade-enter-from .wx-card,
.m-fade-leave-to .wx-card {
  transform: scale(0.97);
}

.m-dl-overlay {
  --canvas-soft: #f3efe8;
  --surface: #ffffff;
  --ink: #19171a;
  --ink-2: #504b53;
  --ink-3: #6c6670;
  --line: rgba(28, 22, 28, 0.085);
  --line-strong: rgba(28, 22, 28, 0.16);
  --fill: #efeae2;
  --coral: #ee4f6d;
  --coral-grad: linear-gradient(135deg, #ff5b7d 0%, #f9744b 100%);
  --coral-soft: #fff0f3;
  --coral-ink: #c93352;
  --ok: #138449;
  --ok-soft: #eaf8f0;

  position: fixed;
  inset: 0;
  z-index: 200;
  background: rgba(15, 13, 18, 0.6);
  backdrop-filter: blur(5px);
  -webkit-backdrop-filter: blur(5px);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.m-dl-overlay.dark,
.wx-guide-mask.dark {
  --canvas-soft: #1a1a21;
  --surface: #1d1d24;
  --ink: #f4f3f6;
  --ink-2: #bbb7c2;
  --ink-3: #9a95a3;
  --line: rgba(255, 255, 255, 0.095);
  --line-strong: rgba(255, 255, 255, 0.17);
  --fill: #272731;
  --coral-soft: rgba(255, 91, 125, 0.16);
  --coral-ink: #ff7c96;
  --ok: #34d399;
  --ok-soft: rgba(52, 211, 153, 0.14);
}
.m-dl-overlay :is(a, button):focus-visible,
.wx-guide-mask :is(a, button):focus-visible {
  outline: 2px solid #ee4f6d;
  outline-offset: 2px;
}
@media (min-width: 640px) {
  .m-dl-overlay { align-items: center; padding: 20px; }
}
.m-dl-overlay .sheet {
  width: 100%;
  max-width: 440px;
  max-height: 86dvh;
  overflow-y: auto;
  background: var(--surface);
  color: var(--ink);
  border-radius: 20px 20px 0 0;
  padding: 10px 18px calc(22px + env(safe-area-inset-bottom, 0px));
  box-shadow: 0 -14px 40px rgba(0, 0, 0, 0.24);
}
@media (min-width: 640px) {
  .m-dl-overlay .sheet { border-radius: 22px; padding: 22px 24px 24px; }
  .m-dl-overlay .sheet-handle { display: none; }
}
.m-dl-overlay .sheet-handle {
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: var(--line-strong);
  margin: 0 auto 14px;
}
.m-dl-overlay .sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}
.m-dl-overlay .sheet-title-row { display: flex; align-items: center; gap: 8px; }
.m-dl-overlay .sheet-head h3 { font-size: 16.5px; font-weight: 740; }
.m-dl-overlay .sheet-close {
  width: 32px;
  height: 32px;
  border-radius: 999px;
  background: var(--fill);
  color: var(--ink-2);
  display: grid;
  place-items: center;
  font-size: 14px;
  transition: background 0.15s, color 0.15s;
}
.m-dl-overlay .sheet-close:hover { color: var(--ink); }
.m-dl-overlay .fc-ico.green.sm {
  width: 28px;
  height: 28px;
  border-radius: 9px;
  display: grid;
  place-items: center;
  background: var(--ok-soft);
  color: var(--ok);
}
.m-dl-overlay .fc-ico svg { fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
.m-dl-overlay .steps-list {
  border-radius: 14px;
  background: var(--canvas-soft);
  border: 1px solid var(--line);
  padding: 13px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.m-dl-overlay .step-row { display: flex; align-items: center; gap: 10px; }
.m-dl-overlay .step-idx {
  width: 24px;
  height: 24px;
  border-radius: 8px;
  flex: none;
  display: grid;
  place-items: center;
  font-size: 11.5px;
  font-weight: 780;
  background: var(--coral-soft);
  color: var(--coral-ink);
}
.m-dl-overlay .step-row strong { font-size: 13px; font-weight: 700; word-break: break-all; }
.m-dl-overlay .sheet-meta { font-size: 12.5px; color: var(--ink-3); margin-bottom: 12px; }
.m-dl-overlay .sheet-changelog-head {
  margin-top: 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  font-weight: 700;
}
.m-dl-overlay .sheet-changelog-head span:last-child { font-weight: 500; color: var(--ink-3); }
.m-dl-overlay .changelog-ul {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 10px 0 16px;
}
.m-dl-overlay .changelog-ul li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 13px;
  color: var(--ink-2);
  line-height: 1.6;
}
.m-dl-overlay .changelog-ul li::before {
  content: "";
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--coral);
  margin-top: 9px;
  flex: none;
}
.m-dl-overlay .sha-box {
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--canvas-soft);
  border: 1px solid var(--line);
  margin-bottom: 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.m-dl-overlay .sha-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  color: var(--ink-2);
  word-break: break-all;
}
.m-dl-overlay .sha-copy {
  height: 30px;
  padding: 0 11px;
  border-radius: 8px;
  flex: none;
  background: var(--surface);
  border: 1px solid var(--line-strong);
  font-size: 12px;
  font-weight: 650;
  color: var(--ink);
}
.m-dl-overlay .btn-primary-dl.compact,
.wx-guide-mask .btn-primary-dl.compact {
  width: 100%;
  height: 46px;
  border-radius: 13px;
  background: linear-gradient(135deg, #ff5b7d 0%, #f9744b 100%);
  color: #fff;
  font-size: 14.5px;
  font-weight: 720;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  box-shadow: 0 10px 24px rgba(238, 79, 109, 0.28);
}
.wx-guide-mask .btn-primary-dl.compact svg { fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }

/* 实机截图灯箱（支持竖屏 + 横屏游戏） */
.m-lb-overlay {
  align-items: center;
  padding: 16px;
}
.lb-card {
  width: 100%;
  max-width: 560px;
  border-radius: 22px;
  background: var(--surface);
  color: var(--ink);
  border: 1px solid var(--line);
  padding: 16px 18px 18px;
  box-shadow: 0 28px 64px rgba(0, 0, 0, 0.35);
  transition: max-width 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}
.lb-card.landscape {
  max-width: 860px;
}
.lb-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}
.lb-title-group {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.lb-head strong { font-size: 15px; font-weight: 730; }
.lb-counter {
  font-size: 12px;
  color: var(--ink-3);
}
.lb-stage {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 16px 8px;
  border-radius: 16px;
  background: var(--canvas-soft);
}
.lb-phone {
  width: min(260px, 64vw);
  max-height: 62dvh;
  aspect-ratio: 470 / 1024;
  border-radius: 24px;
  overflow: hidden;
  background: #ffffff;
  box-shadow:
    0 18px 40px rgba(20, 16, 20, 0.2),
    0 0 0 1px rgba(24, 22, 26, 0.14);
}
.lb-phone.landscape {
  width: min(720px, 76vw);
  max-height: 62dvh;
  aspect-ratio: 1024 / 470;
  border-radius: 18px;
  background: #121216;
}
.lb-phone.built-in-bezel { background: #121216; }
.lb-phone img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top center;
}
.lb-phone.built-in-bezel img { transform: scale(1.03); }
.lb-nav {
  width: 36px;
  height: 36px;
  border-radius: 999px;
  flex: none;
  display: grid;
  place-items: center;
  background: var(--surface);
  border: 1px solid var(--line-strong);
  color: var(--ink);
  font-size: 20px;
  line-height: 1;
  transition: background 0.15s;
}
.lb-nav:hover { background: var(--fill); }
.lb-tabs {
  margin-top: 12px;
  display: flex;
  flex-wrap: nowrap;
  overflow-x: auto;
  gap: 6px;
  padding-bottom: 2px;
  scrollbar-width: none;
}
.lb-tabs::-webkit-scrollbar { display: none; }
.lb-tab {
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  flex: none;
  background: var(--canvas-soft);
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  transition: background 0.15s, color 0.15s;
}
.lb-tab:hover { color: var(--ink); }
.lb-tab.active {
  background: var(--ink);
  color: var(--surface);
}

/* 微信遮罩引导 */
.wx-guide-mask {
  --canvas-soft: #f3efe8;
  --surface: #ffffff;
  --ink: #19171a;
  --line: rgba(28, 22, 28, 0.085);
  --line-strong: rgba(28, 22, 28, 0.16);

  position: fixed;
  inset: 0;
  z-index: 210;
  background: rgba(16, 14, 20, 0.78);
  backdrop-filter: blur(5px);
  -webkit-backdrop-filter: blur(5px);
  padding: 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.wx-arrow-hint {
  position: fixed;
  top: calc(14px + env(safe-area-inset-top, 0px));
  right: 18px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
  color: #fff;
}
.wx-arrow-hint span {
  font-size: 12.5px;
  font-weight: 700;
  padding: 5px 12px;
  border-radius: 999px;
  background: linear-gradient(135deg, #ff5b7d 0%, #f9744b 100%);
  box-shadow: 0 8px 20px rgba(238, 79, 109, 0.42);
}
.wx-card {
  width: 100%;
  max-width: 360px;
  border-radius: 22px;
  background: var(--surface);
  color: var(--ink);
  padding: 22px 18px 18px;
  box-shadow: 0 24px 56px rgba(0, 0, 0, 0.38);
}
.wx-card h3 { font-size: 17px; font-weight: 760; letter-spacing: -0.02em; }
.wx-steps { margin: 14px 0 16px; display: flex; flex-direction: column; gap: 10px; }
.wx-step {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 12px;
  border-radius: 13px;
  background: var(--canvas-soft);
  border: 1px solid var(--line);
}
.wx-step-n {
  width: 24px;
  height: 24px;
  border-radius: 8px;
  background: linear-gradient(135deg, #ff5b7d 0%, #f9744b 100%);
  color: #fff;
  display: grid;
  place-items: center;
  font-size: 12px;
  font-weight: 750;
  flex: none;
}
.wx-step strong { font-size: 13.5px; font-weight: 700; }
.wx-guide-mask .btn-secondary.sm {
  width: 100%;
  height: 40px;
  border-radius: 13px;
  background: var(--surface);
  color: var(--ink);
  border: 1px solid var(--line-strong);
  font-size: 12.5px;
  font-weight: 650;
}
.wx-dismiss { margin-top: 8px; }
</style>
