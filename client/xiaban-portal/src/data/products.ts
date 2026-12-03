export type ProductCategory = 'all' | 'client' | 'web' | 'h5';

export interface ProductShot {
  label: string;
  src: string;
}

export interface ProductItem {
  id: string;
  name: string;
  domainLabel: string;
  badge: string;
  category: Exclude<ProductCategory, 'all'>;
  description: string;
  url: string;
  previewKind: 'dual-phone' | 'full' | 'full-center' | 'game-split';
  previewImages: {
    primary: string;
    primaryAlt: string;
    secondary?: string;
    secondaryAlt?: string;
    tertiary?: string;
    tertiaryAlt?: string;
  };
  lightboxTitle: string;
  lightboxButtonLabel?: string;
  shots: ProductShot[];
}

export interface DownloadOption {
  title: string;
  subtitle: string;
  url: string;
}

export const DEFAULT_ASSET_BASE = 'https://res.xiangban.xyz/img/xiaban-portal';

function resolveAssetBase(): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const raw = env?.VITE_ASSET_BASE?.trim();
  return (raw && raw.length > 0 ? raw : DEFAULT_ASSET_BASE).replace(/\/+$/, '');
}

export const ASSET_BASE = resolveAssetBase();

export function assetUrl(filename: string): string {
  return `${ASSET_BASE}/${filename.replace(/^\/+/, '')}`;
}

export const BRAND_ICON_URL = assetUrl('app-icon-new.webp');

export const CONTACT_URL = 'https://chat.xiangban.xyz/contact';
export const COMMUNITY_URL = 'https://chat.xiangban.xyz/';
export const WALLPAPER_URL = 'https://wallpaper.xiangban.xyz/';
export const DOWNLOAD_URL = 'https://xiaban.xyz/download';
export const MOBILE_URL = 'https://xiaban.xyz/app';
export const DESKTOP_URL = 'https://xiaban.xyz/desktop';
export const SERVICE_URL = 'https://xiaban.xyz/service';
export const DEVELOPER_CENTER_URL = 'https://dev.xiaban.xyz/';
export const TOOLBOX_URL = 'https://tools.xiangban.xyz/';
const VOTE_URL = 'https://toupiao.xiaban.xyz/';
const AI_SUBSCRIPTIONS_URL = 'https://aireset.xiaban.xyz/';

export const FILTERS: Array<{ key: ProductCategory; label: string; count: number }> = [
  { key: 'all', label: '全部', count: 11 },
  { key: 'client', label: '客户端', count: 2 },
  { key: 'web', label: '网站', count: 7 },
  { key: 'h5', label: '轻玩 H5', count: 2 },
];

export const PRODUCTS: ProductItem[] = [
  {
    id: 'mobile',
    name: '小伴（手机 App）',
    domainLabel: 'xiaban.xyz/app',
    badge: 'Android · iOS 开发中',
    category: 'client',
    description: '随身小伴 AI、一句话创造工具与游戏、内置游乐场、秒开跳过开屏广告与原生社区。',
    url: MOBILE_URL,
    previewKind: 'dual-phone',
    previewImages: {
      primary: assetUrl('mobile-ai-home.webp'),
      primaryAlt: '小伴手机 App 主页实拍',
      secondary: assetUrl('mobile-chat-build.webp'),
      secondaryAlt: '小伴手机 App 创造工具与游戏',
    },
    lightboxTitle: '小伴（手机 App）实机界面',
    shots: [
      { label: '小伴 AI 首页', src: assetUrl('mobile-ai-home.webp') },
      { label: '创造工具/游戏', src: assetUrl('mobile-chat-build.webp') },
      { label: '原生社区', src: assetUrl('mobile-community-new.webp') },
    ],
  },
  {
    id: 'desktop',
    name: '小伴桌面',
    domainLabel: 'xiaban.xyz/desktop',
    badge: 'Win · macOS',
    category: 'client',
    description: '桌宠、动态壁纸、14 种特效、超级小伴悬浮助手与本地通用 Agent 创作。',
    url: DESKTOP_URL,
    previewKind: 'full',
    previewImages: {
      primary: assetUrl('desktop-dragon.webp'),
      primaryAlt: '小伴桌面 v3.1.8 实机界面',
    },
    lightboxTitle: '小伴桌面 v3.1.8 实机界面',
    shots: [
      { label: '3D 龙鱼 & 特效', src: assetUrl('desktop-dragon.webp') },
      { label: '小伴 AI 新建任务', src: assetUrl('desktop-home.webp') },
      { label: 'AI 插件与专家', src: assetUrl('desktop-plugins-v318.webp') },
    ],
  },
  {
    id: 'community',
    name: '小伴社区',
    domainLabel: 'chat.xiangban.xyz',
    badge: 'Web · 移动网页版',
    category: 'web',
    description: '创意作品与微观展厅、小伴前沿、AI 日报、开源精选、模型榜与网页版小伴 AI。',
    url: COMMUNITY_URL,
    previewKind: 'full',
    previewImages: {
      primary: assetUrl('site-community.webp'),
      primaryAlt: '小伴社区网页版实拍（chat.xiangban.xyz）',
    },
    lightboxTitle: '小伴社区实拍（chat.xiangban.xyz）',
    shots: [
      { label: 'PC 网页版首页', src: assetUrl('site-community.webp') },
      { label: '移动端视图', src: assetUrl('mobile-community-new.webp') },
    ],
  },
  {
    id: 'game',
    name: '小伴游戏厅',
    domainLabel: 'game.xiaban.xyz',
    badge: 'PWA · 8 款零广告',
    category: 'h5',
    description: '免登录即玩的 8 款官方精品小游戏（水墨剑客、倒杯快乐、暮色滑翔等），支持离线。',
    url: 'https://game.xiaban.xyz/',
    previewKind: 'game-split',
    previewImages: {
      primary: assetUrl('site-game.webp'),
      primaryAlt: '小伴游戏厅首页实拍（game.xiaban.xyz）',
      secondary: assetUrl('work-ink-blade.webp'),
      secondaryAlt: '《水墨剑客》实机画面',
      tertiary: assetUrl('work-dusk-glider.webp'),
      tertiaryAlt: '《暮色滑翔》实机画面',
    },
    lightboxTitle: '小伴游戏厅实拍（game.xiaban.xyz）',
    shots: [
      { label: '游戏厅首页', src: assetUrl('site-game.webp') },
      { label: '水墨剑客', src: assetUrl('work-ink-blade.webp') },
      { label: '暮色滑翔', src: assetUrl('work-dusk-glider.webp') },
    ],
  },
  {
    id: 'people',
    name: '人格贩卖机',
    domainLabel: 'people.xiaban.xyz',
    badge: 'H5 · 12 套免费',
    category: 'h5',
    description: '12 套潮玩盲盒风趣味与人格测评，高清海报无水印导出，零门槛 URL 双人合盘。',
    url: 'https://people.xiaban.xyz/',
    previewKind: 'full-center',
    previewImages: {
      primary: assetUrl('site-people.webp'),
      primaryAlt: '人格贩卖机线上实拍（people.xiaban.xyz）',
    },
    lightboxTitle: '人格贩卖机实拍（people.xiaban.xyz）',
    shots: [
      { label: 'VEND·ME 首页', src: assetUrl('site-people.webp') },
    ],
  },
  {
    id: 'wallpaper',
    name: '小伴壁纸站',
    domainLabel: 'wallpaper.xiangban.xyz',
    badge: 'Web · 4K 图库与视频',
    category: 'web',
    description: '深色画廊级 4K 静态壁纸与循环动态视频网站，免装即逛，登录账号跨端同步收藏。',
    url: WALLPAPER_URL,
    previewKind: 'full',
    previewImages: {
      primary: assetUrl('site-wallpaper.webp'),
      primaryAlt: '小伴壁纸站网页实拍（wallpaper.xiangban.xyz）',
    },
    lightboxTitle: '小伴壁纸站实拍（wallpaper.xiangban.xyz）',
    shots: [
      { label: '4K 壁纸网站', src: assetUrl('site-wallpaper.webp') },
    ],
  },
  {
    id: 'toolbox',
    name: '相伴云端工具箱',
    domainLabel: 'tools.xiangban.xyz',
    badge: 'Web · 零上传开源工具',
    category: 'web',
    description: '免安装、浏览器本地运行的在线 PS、矢量绘图、PDF 工作台、CAD 看图、Excalidraw 白板与离线 Draw.io。',
    url: TOOLBOX_URL,
    previewKind: 'full-center',
    previewImages: {
      primary: assetUrl('site-toolbox-cover.webp'),
      primaryAlt: '相伴云端工具箱封面（tools.xiangban.xyz），展示 PhotoCraft、VectorCraft、PdfCraft、CADCraft、Excalidraw 与 Draw.io 图标',
    },
    lightboxTitle: '相伴云端工具箱实拍（tools.xiangban.xyz）',
    lightboxButtonLabel: '看预览',
    shots: [
      { label: '云端桌面入口', src: assetUrl('site-toolbox.webp') },
      { label: '工具总览', src: assetUrl('site-toolbox-cover.webp') },
    ],
  },
  {
    id: 'ai-subscriptions',
    name: 'AI 订阅测评',
    domainLabel: 'aireset.xiaban.xyz',
    badge: 'Web · 额度实测',
    category: 'web',
    description: '对比主流 AI 订阅的额度与 API 等值，查看额度重置记录。',
    url: AI_SUBSCRIPTIONS_URL,
    previewKind: 'full-center',
    previewImages: {
      primary: assetUrl('site-ai-subscriptions-cover.webp'),
      primaryAlt: 'Gemini、ChatGPT 和 Claude 的官方图标，下方展示重置时间轴和额度测评窗口',
    },
    lightboxTitle: 'AI 订阅测评界面预览',
    lightboxButtonLabel: '看预览',
    shots: [
      { label: '订阅额度实测', src: assetUrl('site-ai-subscriptions.webp') },
    ],
  },
  {
    id: 'developer-center',
    name: '小伴开发者中心',
    domainLabel: 'dev.xiaban.xyz',
    badge: 'Web · 创作工具',
    category: 'web',
    description: '用模板和 Agent Skill 创作游戏、小程序与桌面资源，查看规范并校验 ZIP。',
    url: DEVELOPER_CENTER_URL,
    previewKind: 'full-center',
    previewImages: {
      primary: assetUrl('site-developer-center-cover.webp'),
      primaryAlt: '暖白纸面上的墨黑代码徽章，带一枚珊瑚色圆点',
    },
    lightboxTitle: '小伴开发者中心界面预览',
    lightboxButtonLabel: '看预览',
    shots: [
      { label: '开发者中心首页', src: assetUrl('site-developer-center.webp') },
    ],
  },
  {
    id: 'vote',
    name: '每日一议',
    domainLabel: 'toupiao.xiaban.xyz',
    badge: 'Web · 投票与讨论',
    category: 'web',
    description: '给今天的议题投一票，看看大家怎么想，也可以提名明天想聊的话题。',
    url: VOTE_URL,
    previewKind: 'full-center',
    previewImages: {
      primary: assetUrl('site-vote-cover.webp'),
      primaryAlt: '一张打勾的选票投入红色投票箱，旁边摆着对话气泡',
    },
    lightboxTitle: '每日一议界面预览',
    lightboxButtonLabel: '看预览',
    shots: [
      { label: '每日议题与投票信息流', src: assetUrl('site-vote.webp') },
    ],
  },
  {
    id: 'tech-services',
    name: '技术服务',
    domainLabel: 'xiaban.xyz/service',
    badge: 'Web · 顾问与定制',
    category: 'web',
    description: '团队/个人技术顾问、AI 与自动化工作流搭建、定制软件与工具开发，一线互联网资深工程师直接对接交付。',
    url: SERVICE_URL,
    previewKind: 'full-center',
    previewImages: {
      primary: assetUrl('site-tech-services-cover.webp'),
      primaryAlt: '自然光下的极简原木工程办公桌，摆放打开工作流界面的银色笔记本电脑、深灰笔记本与陶瓷杯',
    },
    lightboxTitle: '技术服务界面预览',
    lightboxButtonLabel: '看预览',
    shots: [
      { label: '技术服务页', src: assetUrl('site-tech-services.webp') },
    ],
  },
];

export const DOWNLOAD_OPTIONS: DownloadOption[] = [
  {
    title: '小伴桌面 · Windows',
    subtitle: 'Windows 10 / 11 (64 位)',
    url: `${DESKTOP_URL}?os=win`,
  },
  {
    title: '小伴桌面 · macOS',
    subtitle: 'macOS 12+ (Apple 芯片)',
    url: `${DESKTOP_URL}?os=mac`,
  },
  {
    title: '小伴手机 App · Android',
    subtitle: 'AI 伙伴、创造工具/游戏、游乐场与社区',
    url: MOBILE_URL,
  },
];

export const FOOTER_LINKS: Array<{ label: string; url: string }> = [
  { label: '小伴 App', url: MOBILE_URL },
  { label: '小伴桌面', url: DESKTOP_URL },
  { label: '小伴社区', url: COMMUNITY_URL },
  { label: '小伴游戏厅', url: 'https://game.xiaban.xyz/' },
  { label: '人格贩卖机', url: 'https://people.xiaban.xyz/' },
  { label: '小伴壁纸站', url: WALLPAPER_URL },
  { label: '相伴云端工具箱', url: TOOLBOX_URL },
  { label: 'AI 订阅测评', url: AI_SUBSCRIPTIONS_URL },
  { label: '开发者中心', url: DEVELOPER_CENTER_URL },
  { label: '每日一议', url: VOTE_URL },
  { label: '技术服务', url: SERVICE_URL },
];
