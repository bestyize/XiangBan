<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppHeader from '@/components/AppHeader.vue'
import TabBar from '@/components/TabBar.vue'
import LoginDialog from '@/components/LoginDialog.vue'
import AppearanceDialog from '@/components/AppearanceDialog.vue'
import ModalDialog from '@/components/ModalDialog.vue'
import { ConfirmDialog, ToastHost } from '@/ui'
import { useSession } from '@/stores/session'
import { useMeta } from '@/stores/meta'
import { useTopicComposer } from '@/stores/topicComposer'
import { usePackPublisher } from '@/stores/packPublisher'
import { captureInvite } from '@/lib/invite'
import { areaOf, communitySections, isCommunityRoot, sectionOf, type CommunityLink } from '@/lib/sections'
const route = useRoute(), router = useRouter(), session = useSession(), meta = useMeta()
const composer = useTopicComposer()
const publisher = usePackPublisher()
const TopicComposer = defineAsyncComponent(() => import('@/components/TopicComposer.vue'))
const PackPublishDialog = defineAsyncComponent(() => import('@/components/PackPublishDialog.vue'))
// 这些详情页在手机上有底部互动栏，页脚链接会被它挤在评论和栏之间，所以隐藏。
const DOCK_PAGES = new Set(['topic', 'daily-detail', 'frontier-detail', 'open-source-project', 'repo-detail', 'pack', 'scheme', 'idea-work'])
captureInvite()
let visitDay = ''
watch([() => route.fullPath, () => session.user?.uid], () => {
  const day = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai'}).format(new Date())
  if (session.user && visitDay && day !== visitDay) session.loadSession()
  if (session.user) visitDay = day
})
const bare = computed(() => route.meta.bare === true)
const detailLayout = computed(() => ['topic', 'idea-work', 'open-source-project', 'repo-detail', 'pack', 'scheme', 'daily-detail', 'frontier-detail'].includes(String(route.name)))
const hasOwnHeader = computed(() => detailLayout.value || ['ai', 'create', 'app-works', 'me'].includes(String(route.name)))
const hasCommentDock = computed(() => DOCK_PAGES.has(String(route.name)))
const section = computed(() => sectionOf(route, meta.categories))
const communityLinks: CommunityLink[] = communitySections.map(({ key, label, path }) => ({ key, label, to: path }))
const contentScroll = ref<HTMLElement>()
watch(() => route.fullPath, async () => {
  await nextTick()
  if (contentScroll.value && isCommunityRoot(route)) contentScroll.value.scrollTop = 0
})
const searchOpen = ref(false)
const searchQuery = ref('')

function openSearch() { searchOpen.value = true }
function submitSearch() {
  const q = searchQuery.value.trim()
  if (!q) return
  searchOpen.value = false
  void router.push({ name: 'search', query: { q } })
}
function searchShortcut(event: KeyboardEvent) {
  if (bare.value || event.defaultPrevented || event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || document.querySelector('dialog[open]')) return
  event.preventDefault()
  openSearch()
}
onMounted(() => {
  meta.load()
  session.restore()
  window.addEventListener('keydown', searchShortcut)
})
onBeforeUnmount(() => window.removeEventListener('keydown', searchShortcut))
watch(() => route.fullPath, () => { searchOpen.value = false })
// Old posting and publishing links open the editor over their destination page.
watch(() => route.fullPath, async () => {
  composer.close()
  publisher.close()
  const { postDialog, postSection, postBoard, packDialog, ...query } = route.query
  const editing = postDialog === 'edit' && route.name === 'topic'
  const publishing = route.name === 'works' && typeof packDialog === 'string'
  if (!publishing && !editing && (postDialog !== 'new' || !isCommunityRoot(route))) return
  const page = router.resolve({ path: route.path, query, hash: route.hash })
  if (await router.replace(page) || route.fullPath !== page.fullPath) return
  if (publishing) {
    const id = Number(packDialog)
    publisher.open(Number.isSafeInteger(id) && id > 0 ? id : undefined)
    return
  }
  const editId = editing ? Number(route.params.id) : undefined
  const section = postSection === 'resources' ? 'resources' : 'discuss'
  const category = typeof postBoard === 'string' ? postBoard : undefined
  composer.open({ editId, section, category })
}, { immediate: true })
// Keep the current editor mounted while reauthenticating, but conceal protected content.
const viewIdentity = ref('guest')
const protectedReady = computed(() => session.loggedIn && Boolean(session.user?.uid) && session.user?.uid === viewIdentity.value)
watch(() => session.user?.uid, uid => { if (uid) viewIdentity.value = uid }, { immediate:true })
watch(() => session.loggedIn, v => {
  if (!v && route.meta.auth) { session.loginReturnTo = route.fullPath; session.loginOpen = true }
})
</script>
<template>
  <RouterView v-if="bare" />
  <div v-else class="site-layout" :class="{'community-layout':areaOf(route) === 'community','community-root':isCommunityRoot(route),'detail-layout':detailLayout,'contact-layout':route.name === 'contact'}">
    <a class="skip-link" href="#main-content">跳到正文</a>
    <AppHeader v-show="!hasOwnHeader" :section="section" :community-links="communityLinks" :search-open="searchOpen" @search="openSearch" />
    <div ref="contentScroll" class="content-scroll">
    <main id="main-content" class="app-main">
      <section v-if="route.meta.auth && !protectedReady" class="session-locked"><template v-if="session.loggedIn"><p>正在确认账号信息…</p><button class="btn" @click="session.loadSession()">重新读取</button></template><template v-else><p>登录已过期，重新登录后可以继续。</p><button class="btn btn-primary" @click="session.loginOpen = true">重新登录</button></template></section>
      <RouterView v-slot="{ Component }"><component :is="Component" v-if="!route.meta.auth || viewIdentity !== 'guest'" :key="viewIdentity" v-show="!route.meta.auth || protectedReady" /></RouterView>
    </main>
    <footer v-if="route.name !== 'ai' && !detailLayout" class="app-footer" :class="{'footer-hide-narrow':hasOwnHeader || hasCommentDock || route.name === 'discuss'}"><nav aria-label="站点信息"><RouterLink to="/rules">社区规则</RouterLink><RouterLink to="/terms">用户协议</RouterLink><RouterLink to="/privacy">隐私政策</RouterLink><RouterLink to="/contact">联系我们</RouterLink><RouterLink to="/ai">下载客户端</RouterLink></nav></footer>
    </div>
    <TabBar :section="section" :community-links="communityLinks" :search-open="searchOpen" :comment-dock="hasCommentDock" @search="openSearch" />
    <ModalDialog :open="searchOpen" title="搜索社区内容" :width="540" @close="searchOpen = false">
      <form class="site-search-form" role="search" @submit.prevent="submitSearch">
        <label class="sr-only" for="site-search">搜索帖子、作品和内容</label>
        <input id="site-search" v-model="searchQuery" type="search" placeholder="搜索帖子、作品和内容" maxlength="100" enterkeyhint="search" autofocus />
        <button class="btn btn-primary" type="submit">搜索</button>
      </form>
    </ModalDialog>
    <TopicComposer v-if="composer.target" :key="composer.target.editId ?? 'new'" />
    <PackPublishDialog v-if="publisher.target" />
  </div>
  <LoginDialog /><ConfirmDialog /><ToastHost /><AppearanceDialog />
</template>
<style>
:root{--mobile-nav-offset:calc(56px + env(safe-area-inset-bottom));--brand-soft:color-mix(in srgb,var(--brand) 8%,var(--surface))}
body:has(.site-layout) {
  --community-font: 'PingFang SC', 'HarmonyOS Sans SC', 'Hiragino Sans GB', 'Microsoft YaHei UI',
    'Noto Sans SC', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  --paper: #f7f8fa;
  --surface: #ffffff;
  --surface-2: #f1f3f6;
  --ink: #111827;
  --ink-2: #4b5563;
  --ink-3: #8c95a4;
  --community-muted: #8c95a4;
  --community-divider: rgb(15 23 42 / 8%);
  --line: rgb(15 23 42 / 8%);
  --line-strong: rgb(15 23 42 / 14%);
  --surface-glass: color-mix(in srgb, var(--surface) 90%, transparent);
  --shadow-card: 0 1px 2px rgb(15 23 42 / 3%);
}
html[data-theme="dark"] body:has(.site-layout) {
  --paper: #111318;
  --surface: #181c24;
  --surface-2: #202531;
  --ink: #f8fafc;
  --ink-2: #cbd5e1;
  --ink-3: #8895aa;
  --community-muted: #8895aa;
  --community-divider: rgb(255 255 255 / 8%);
  --line: rgb(255 255 255 / 8%);
  --line-strong: rgb(255 255 255 / 16%);
  --shadow-card: 0 1px 3px rgb(0 0 0 / 35%);
}
.site-layout {
  --page-w: 960px;
  --header-h: 48px;
  --mobile-nav-surface: var(--surface-glass);
  max-width: var(--page-w);
  min-height: 100dvh;
  margin: 0 auto;
  padding-bottom: var(--mobile-nav-offset);
}
@media (width < 860px) {
  .site-layout.community-root { --header-h: 46px; background: var(--paper); }
  .site-layout.community-root .community-header { font-family: var(--community-font); backdrop-filter: blur(16px) saturate(150%); }
}
.content-scroll { display: contents; }
.app-main{container:page / inline-size;max-width:var(--page-w);margin:0 auto;padding:8px 24px 40px;min-height:calc(100dvh - 180px)}
.site-search-form { display: flex; align-items: center; gap: 8px; }
.site-search-form input { flex: 1; min-width: 0; height: 44px; padding: 0 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface-2); font-size: 16px; }
.site-search-form .btn { min-height: 44px; border-radius: 999px; }
.app-footer{max-width:var(--page-w);margin:0 auto;padding:16px 24px 28px;color:var(--ink-3);font-size:12px}.app-footer nav{display:flex;flex-wrap:wrap;gap:8px 20px}.app-footer p{margin:8px 0 0}.app-footer a:hover{color:var(--ink)}
.skip-link{position:fixed;left:12px;top:-80px;z-index:100;padding:12px 20px;background:var(--surface);border-radius:12px}.skip-link:focus{top:8px}
@media (width < 860px) {
  .app-main { padding: 4px 20px 24px; }
  .app-footer { padding: 16px 20px 20px; }
  .footer-hide-narrow { display: none; }
}
@media(max-width:767px){.app-main{padding:8px 12px 20px}.community-root .app-main{padding-inline:6px}.app-footer{padding:16px 12px 12px}}
@media (width >= 860px) {
  .site-layout {
    max-width: none;
    --page-w: 1440px;
    --header-h: 52px;
    --desktop-rail-width: 228px;
    --mobile-nav-offset: 0px;
    padding: var(--header-h) 0 0 var(--desktop-rail-width);
    background: var(--paper);
  }
  .site-layout.community-root { height: 100dvh; overflow: hidden; --page-w: 1200px; }
  .community-root .content-scroll { display: block; height: 100%; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
  .site-layout.community-root .app-main { padding: 22px 28px 48px; }
  .site-layout.community-root .app-footer { display: none; }
}
@media (width < 860px) {
  .site-layout.community-root .app-main { padding: 8px 6px 20px; }
  .site-layout.community-root .app-footer { display: none; }
}
@media(min-width:1100px){
  .app-main{padding:12px 32px 48px}
  .app-footer{padding:20px 32px 28px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;gap:20px;font-size:12px}
  .app-footer p{margin:0}.app-footer nav{gap:16px}
}
@media(min-width:1600px){.app-main{padding-left:40px;padding-right:40px}}
.site-layout.contact-layout { background-color: var(--paper); }
.site-layout.detail-layout .app-main { max-width: 1200px; padding: 22px 28px 48px; }
@media (width < 860px) {
  .site-layout.detail-layout {
    --header-h: calc(49px + env(safe-area-inset-top));
    --mobile-nav-offset: calc(52px + env(safe-area-inset-bottom));
    background: var(--surface);
  }
  .site-layout.detail-layout .app-main { padding: 0 0 24px; }
  .site-layout.contact-layout { --mobile-nav-offset: 0px; }
  .contact-layout :is(.mobile-tabbar, .app-footer) { display: none; }
  .contact-layout .app-main { padding: 0 16px calc(24px + env(safe-area-inset-bottom)); }
}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;transition-duration:.01ms!important;scroll-behavior:auto!important}}
</style>
