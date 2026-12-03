<script setup lang="ts">
import { track } from './lib/analytics';
import { onBeforeUnmount, onMounted, watch } from 'vue';
import PortalHome from './views/PortalHome.vue';
import DesktopDownloadView from './views/DesktopDownloadView.vue';
import MobileDownloadView from './views/MobileDownloadView.vue';
import ServiceView from './views/ServiceView.vue';
import { currentView, syncRouteFromLocation, type PortalView } from './lib/router';
import { toastText } from './lib/toast';

const VIEW_SEO: Record<PortalView, { title: string; description: string; path: string }> = {
  home: {
    title: '小伴 · 产品矩阵与官方下载 | xiaban.xyz',
    description: '小伴产品矩阵总入口（xiaban.xyz），提供小伴桌面（Windows/macOS）与小伴手机 App 官方下载，直达超级小伴社区、小伴游戏厅、人格贩卖机、小伴壁纸站、小伴市场、相伴云端工具箱与开发者中心。',
    path: '/',
  },
  desktop: {
    title: '小伴桌面下载（Windows / macOS）| xiaban.xyz',
    description: '免费下载小伴桌面客户端：AI 桌宠、4K 动态视频壁纸、14 种桌面特效、游戏空间、关怀提醒与多模型 Agent 聊天，支持 Windows 与 macOS。',
    path: '/desktop',
  },
  mobile: {
    title: '小伴手机 App 下载（Android）| xiaban.xyz',
    description: '免费下载小伴手机 App：随身 AI 伙伴、超级小伴社区、桌面互联遥控与精选小游戏，一键获取最新官方签名安装包。',
    path: '/app',
  },
  service: {
    title: '服务说明与支持 | 小伴 xiaban.xyz',
    description: '小伴产品矩阵服务说明、隐私与使用支持入口。',
    path: '/service',
  },
};

function applySeo(view: PortalView) {
  const meta = VIEW_SEO[view];
  const url = `https://xiaban.xyz${meta.path}`;
  document.title = meta.title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', meta.description);
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', url);
  document.querySelector('meta[property="og:title"]')?.setAttribute('content', meta.title);
  document.querySelector('meta[property="og:description"]')?.setAttribute('content', meta.description);
  document.querySelector('meta[property="og:url"]')?.setAttribute('content', url);
  document.querySelector('meta[name="twitter:title"]')?.setAttribute('content', meta.title);
  document.querySelector('meta[name="twitter:description"]')?.setAttribute('content', meta.description);
}

watch(currentView, (view) => { applySeo(view); track('page_view', view === 'mobile' ? 'app' : view); }, { immediate: true });

function onPopstate() {
  syncRouteFromLocation();
}

onMounted(() => {
  syncRouteFromLocation();
  window.addEventListener('popstate', onPopstate);
});

onBeforeUnmount(() => {
  window.removeEventListener('popstate', onPopstate);
});
</script>

<template>
  <DesktopDownloadView v-if="currentView === 'desktop'" />
  <MobileDownloadView v-else-if="currentView === 'mobile'" />
  <ServiceView v-else-if="currentView === 'service'" />
  <PortalHome v-else />

  <Transition name="xb-toast">
    <div v-if="toastText" class="xb-toast" role="status" aria-live="polite">
      {{ toastText }}
    </div>
  </Transition>
</template>

<style>
:root {
  --canvas: #faf8f5;
  --canvas-soft: #f2eee8;
  --surface: #ffffff;
  --ink: #18171a;
  --ink-2: #545058;
  --ink-3: #8a848e;

  --coral: #ee4f6d;
  --coral-2: #f9744b;
  --coral-grad: linear-gradient(135deg, #ff5b7d 0%, #f9744b 100%);
  --coral-soft: #fff1f3;

  --line: rgba(24, 23, 26, 0.08);
  --line-strong: rgba(24, 23, 26, 0.16);
  --shadow-sm: 0 2px 10px rgba(24, 20, 24, 0.04);
  --shadow-md: 0 14px 32px rgba(24, 20, 24, 0.09);
  --shadow-lg: 0 28px 64px rgba(24, 20, 24, 0.18);

  --font: 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
  --mono: ui-monospace, 'SFMono-Regular', Menlo, Monaco, Consolas, monospace;
  --ease: cubic-bezier(0.22, 1, 0.36, 1);
}

*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
html {
  background: var(--canvas);
  color: var(--ink);
  font-family: var(--font);
  -webkit-font-smoothing: antialiased;
  scroll-behavior: smooth;
}
body {
  min-height: 100vh;
  background: var(--canvas);
  color: var(--ink);
  font-size: 14px;
  line-height: 1.5;
}
a { color: inherit; text-decoration: none; }
button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
img { display: block; max-width: 100%; }

.xb-toast {
  position: fixed;
  left: 50%;
  bottom: calc(28px + env(safe-area-inset-bottom, 0px));
  transform: translateX(-50%);
  z-index: 600;
  max-width: min(380px, calc(100vw - 32px));
  padding: 10px 18px;
  border-radius: 999px;
  background: rgba(24, 23, 28, 0.92);
  color: #ffffff;
  font-size: 13px;
  font-weight: 560;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  pointer-events: none;
  text-align: center;
}
.xb-toast-enter-active,
.xb-toast-leave-active {
  transition: opacity 0.2s ease, transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}
.xb-toast-enter-from,
.xb-toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 10px);
}
</style>
