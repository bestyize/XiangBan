<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { postingLocation } from '@/lib/postingStructure'
import { activeSectionTab, areaOf, isCommunityRoot, sectionTabLocation, sectionTabs, type CommunityLink, type Section } from '@/lib/sections'
import { useTheme } from '@/lib/theme'
import { useMeta } from '@/stores/meta'
import { useNotifications } from '@/stores/notifications'
import { usePackPublisher } from '@/stores/packPublisher'
import { useSession } from '@/stores/session'
import { useTopicComposer } from '@/stores/topicComposer'
import BrandMark from './BrandMark.vue'
import AppIcon from './AppIcon.vue'
import ModalDialog from './ModalDialog.vue'
import UserAvatar from './UserAvatar.vue'

defineProps<{ section: Section; communityLinks: readonly CommunityLink[]; searchOpen: boolean; commentDock: boolean }>()
defineEmits<{ search: [] }>()
const meta = useMeta(), session = useSession(), inbox = useNotifications()
const composer = useTopicComposer(), publisher = usePackPublisher()
const route = useRoute(), { resolved, setPreference } = useTheme()
const publishing = ref(false)
const closedSections = ref<Section[]>([])
const lastCommunity = ref('/')
const lastApps = ref('/create')
watch(() => route.fullPath, path => {
  if (isCommunityRoot(route)) lastCommunity.value = path
  if (route.name === 'app-works' || (route.name === 'create' && !route.query.game)) lastApps.value = path
}, { immediate: true })

const current = computed(() => areaOf(route))
const communityIcons = { home: 'spark', discuss: 'message', intel: 'trend', resources: 'wrench' }
const productLinks = computed(() => [
  { to: lastApps.value, key: 'create', label: '应用', icon: 'grid' },
  { to: '/ai', key: 'ai', label: '小伴 AI', icon: 'compass' },
  { to: '/me', key: 'me', label: '我的', icon: 'me' },
])
function toggleSection(section: Section) {
  closedSections.value = closedSections.value.includes(section)
    ? closedSections.value.filter(item => item !== section)
    : [...closedSections.value, section]
}
const notificationsLabel = computed(() => inbox.unread ? `通知，${inbox.unread}条未读` : '通知')

function publishTopic() {
  publishing.value = false
  composer.open(postingLocation(route.name, meta.categories, route.params.slug, route.query.tab))
}
function publishWork() {
  publishing.value = false
  publisher.open()
}
</script>

<template>
  <header class="desktop-topbar" aria-label="顶部导航">
    <RouterLink class="topbar-brand" to="/" aria-label="小伴社区 · 发现"><BrandMark sunset /><strong>小伴社区</strong></RouterLink>
    <button class="topbar-search" type="button" aria-label="搜索社区" aria-keyshortcuts="Meta+K Control+K"
      aria-haspopup="dialog" :aria-expanded="searchOpen" @click="$emit('search')">
      <AppIcon name="search" :size="14" /><span>搜索作品、开源项目、导航或帖子…</span><kbd>⌘K</kbd>
    </button>
    <div class="topbar-actions">
      <a class="official-site-button" href="https://xiaban.xyz" target="_blank" rel="noopener noreferrer" title="访问小伴官网（xiaban.xyz）">
        <span>小伴官网</span><AppIcon name="external" :size="12" />
      </a>
      <button class="publish-button" type="button" aria-haspopup="dialog" :aria-expanded="publishing" @click="publishing = true">
        <AppIcon name="plus" :size="14" />发布 / 创作
      </button>
      <template v-if="!isCommunityRoot(route)">
        <RouterLink v-if="session.loggedIn" class="topbar-account" to="/me" aria-label="我的账号">
          <UserAvatar :name="session.user?.nickname ?? '我的账号'" :src="session.user?.avatar_url" :size="26" />
        </RouterLink>
        <button v-else class="topbar-account" type="button" @click="session.requireLogin()">登录</button>
      </template>
    </div>
  </header>

  <nav class="desktop-rail" aria-label="主导航">
    <div class="rail-scroll">
      <div class="rail-group">
        <template v-for="item in communityLinks" :key="item.key">
          <div class="rail-row" :class="{ active: current === 'community' && item.key === section }">
            <RouterLink :to="item.to" class="rail-link"
              :aria-current="current === 'community' && item.key === section ? 'location' : undefined">
              <AppIcon class="rail-icon" :name="communityIcons[item.key]" :size="15" />{{ item.label }}
            </RouterLink>
            <button v-if="sectionTabs(item.key).length" type="button" class="rail-chevron"
              :aria-expanded="!closedSections.includes(item.key)" :aria-controls="`rail-${item.key}-subtabs`"
              :aria-label="`${closedSections.includes(item.key) ? '展开' : '折叠'}${item.label}子栏目`" @click="toggleSection(item.key)">
              <AppIcon name="chevron-right" :size="11" />
            </button>
          </div>
          <div v-if="sectionTabs(item.key).length" v-show="!closedSections.includes(item.key)" :id="`rail-${item.key}-subtabs`" class="rail-subtabs">
            <RouterLink v-for="tab in sectionTabs(item.key)" :key="tab.key" :to="sectionTabLocation(item.key, tab.key)"
              :aria-current="isCommunityRoot(route) && section === item.key && activeSectionTab(item.key, route.query) === tab.key ? 'page' : undefined">{{ tab.label }}</RouterLink>
          </div>
        </template>
      </div>
      <div class="rail-divider"></div>
      <div class="rail-group">
        <div class="rail-label">产品空间</div>
        <RouterLink v-for="item in productLinks" :key="item.key" :to="item.to" class="rail-link"
          :class="{ active: current === item.key }" :aria-current="current === item.key ? 'location' : undefined">
          <AppIcon class="rail-icon" :name="item.icon" :size="15" />{{ item.label }}
        </RouterLink>
      </div>
    </div>

    <div class="rail-bottom">
      <div class="rail-account">
        <template v-if="session.user">
          <RouterLink to="/me" aria-label="我的账号"><UserAvatar :name="session.user.nickname" :src="session.user.avatar_url" :size="30" /></RouterLink>
          <div class="rail-account-copy">
            <RouterLink to="/me" class="rail-name">{{ session.user.nickname }}</RouterLink>
            <RouterLink to="/points" class="rail-points">{{ session.user.points }} 积分</RouterLink>
          </div>
        </template>
        <RouterLink v-else-if="session.loggedIn" to="/me" class="rail-sign-in"><AppIcon name="me" :size="16" /> 我的账号</RouterLink>
        <button v-else class="rail-sign-in" type="button" @click="session.requireLogin()"><AppIcon name="me" :size="16" /> 登录</button>
        <RouterLink class="rail-bell" to="/notifications" :aria-label="notificationsLabel">
          <AppIcon name="bell" :size="17" /><i v-if="inbox.unread" />
        </RouterLink>
      </div>
      <div class="rail-utils">
        <button type="button" title="切换深浅色外观" @click="setPreference(resolved === 'dark' ? 'light' : 'dark')">
          <AppIcon :name="resolved === 'dark' ? 'sun' : 'moon'" :size="14" />{{ resolved === 'dark' ? '浅色' : '深色' }}
        </button>
        <RouterLink to="/ai" aria-label="下载客户端"><AppIcon name="download" :size="15" /> 客户端</RouterLink>
      </div>
    </div>
  </nav>

  <nav class="mobile-tabbar" :class="{ 'with-comment-dock': commentDock }" aria-label="主导航">
    <RouterLink to="/ai" class="mobile-link" :aria-current="current === 'ai' ? 'page' : undefined"><AppIcon name="ai" :size="19" />小伴AI</RouterLink>
    <RouterLink :to="lastApps" class="mobile-link" :aria-current="current === 'create' ? 'page' : undefined"><AppIcon name="grid" :size="19" />应用</RouterLink>
    <button class="mobile-publish" type="button" aria-label="发布" aria-haspopup="dialog" :aria-expanded="publishing" @click="publishing = true">
      <span><AppIcon name="plus" :size="19" /></span>
    </button>
    <RouterLink :to="lastCommunity" class="mobile-link" :aria-current="current === 'community' ? 'page' : undefined"><AppIcon name="compass" :size="19" />社区</RouterLink>
    <RouterLink to="/me" class="mobile-link" :aria-current="current === 'me' ? 'page' : undefined"><AppIcon name="me" :size="19" />我的</RouterLink>
  </nav>

  <ModalDialog :open="publishing" title="分享一点新鲜事" @close="publishing = false">
    <div class="publish-options">
      <button type="button" @click="publishTopic"><span class="option-icon"><AppIcon name="community" /></span><span><b>发布帖子</b><small>交流想法、分享经验或发起求助</small></span><AppIcon name="arrow" :size="18" /></button>
      <button type="button" @click="publishWork"><span class="option-icon"><AppIcon name="upload" /></span><span><b>分享已有作品</b><small>上传单个 HTML 或作品 ZIP</small></span><AppIcon name="arrow" :size="18" /></button>
    </div>
  </ModalDialog>
</template>

<style scoped>
.desktop-rail, .desktop-topbar { display: none; }
.mobile-tabbar {
  position: fixed;
  z-index: 35;
  inset: auto 0 0;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  align-items: center;
  height: var(--mobile-nav-offset);
  padding: 0 4px env(safe-area-inset-bottom);
  border-top: 1px solid var(--community-divider);
  background: var(--mobile-nav-surface);
  font-family: var(--community-font);
}
.mobile-link, .mobile-publish { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; height: 48px; }
.mobile-link { color: var(--community-muted); font-size: 10.5px; line-height: 1.5; white-space: nowrap; }
.mobile-link[aria-current] { color: var(--brand); font-weight: 650; }
.mobile-publish { justify-self: center; min-width: 46px; padding: 0; border: 0; background: none; }
.mobile-publish span { background: linear-gradient(135deg, var(--brand-fill), var(--brand-hover)); color: var(--brand-ink); box-shadow: 0 8px 18px -6px color-mix(in srgb, var(--brand-fill) 55%, transparent); }
.mobile-publish span { display: grid; place-items: center; width: 46px; height: 34px; border-radius: 14px; box-shadow: 0 6px 14px -4px color-mix(in srgb, var(--brand-fill) 55%, transparent); }
.mobile-publish:hover span { background: var(--brand-fill); }
.publish-options{display:grid;gap:8px}
.publish-options>button{display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:16px 12px;border:0;border-radius:12px;background:var(--surface-2)}
.publish-options>button:hover{background:var(--brand-soft)}
.publish-options>button>span:nth-child(2){flex:1}
.publish-options b{display:block;font-size:15px;font-weight:600}
.publish-options small{display:block;font-size:12px;color:var(--ink-3);margin-top:3px}
.option-icon{color:var(--brand)}

@media (max-width: 767px) {
  .mobile-tabbar.with-comment-dock { display: none; }
}

@media (width < 860px) {
  :global(.detail-layout .mobile-tabbar.with-comment-dock) { display: none; }
}

@media (width >= 860px) {
  .mobile-tabbar { display: none; }
  .desktop-topbar {
    position: fixed; inset: 0 0 auto; z-index: 40;
    display: flex; align-items: center; gap: 16px;
    height: 52px; padding: 0 18px 0 16px;
    border-bottom: 1px solid var(--line); background: var(--surface);
  }
  .topbar-brand { display: flex; flex: none; align-items: center; gap: 9px; width: calc(var(--desktop-rail-width) - 18px); padding: 0 4px; white-space: nowrap; }
  .topbar-brand :deep(.mark) { width: 24px; height: 24px; }
  .topbar-brand strong { font-size: 14.5px; font-weight: 700; letter-spacing: -.01em; }
  .topbar-search {
    display: flex; flex: 1; align-items: center; gap: 8px; min-width: 0; max-width: 520px; height: 34px; margin: 0 auto; padding: 0 12px;
    border: 1px solid var(--line); border-radius: 999px; background: var(--surface-2); color: var(--ink-3); font-size: 12.5px;
  }
  .topbar-search:hover { border-color: var(--line-strong); color: var(--ink); }
  .topbar-search > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .topbar-search kbd { flex: none; margin-inline-start: auto; padding: 1px 5px; border: 1px solid var(--line); border-radius: 4px; background: var(--surface); font-size: 10.5px; }
  .topbar-actions { display: flex; flex: none; align-items: center; gap: 8px; white-space: nowrap; }
  .official-site-button, .publish-button, .topbar-account {
    display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 32px; padding: 0 13px;
    border: 1px solid var(--line-strong); border-radius: 999px; background: var(--surface); color: var(--ink); font-size: 12.5px; font-weight: 550;
  }
  .official-site-button svg { opacity: .62; transition: opacity .14s, transform .14s; }
  .official-site-button:hover svg { opacity: .95; transform: translate(.5px, -.5px); }
  .publish-button { padding: 0 14px; border: 0; background: var(--brand-fill); color: var(--brand-ink); font-weight: 600; }
  .official-site-button:hover, .topbar-account:hover { background: var(--surface-2); }
  .publish-button:hover { background: var(--brand-hover); }
  .topbar-account { padding: 0 8px; border: 0; }
  .desktop-rail {
    position: fixed; inset: 52px auto 0 0; z-index: 35;
    display: flex; flex-direction: column; gap: 8px;
    width: var(--desktop-rail-width); padding: 12px 10px;
    border-right: 1px solid var(--line); background: var(--surface); font-family: var(--community-font);
  }
  :global(html[data-theme="dark"]) .desktop-rail { background: #141821; }
  .rail-scroll { flex: 1; min-height: 0; overflow: auto; scrollbar-width: thin; }
  .rail-group { display: grid; gap: 1px; }
  .rail-label { padding: 4px 10px 2px; color: var(--ink-3); font-size: 11px; font-weight: 600; letter-spacing: .02em; }
  .rail-divider { margin: 6px 4px; height: 1px; background: var(--line); }
  .rail-row { display: flex; align-items: center; border-radius: 8px; }
  .rail-link { display: flex; flex: 1; align-items: center; gap: 8px; min-height: 31px; min-width: 0; padding: 0 10px; border-radius: 8px; font-size: 13px; font-weight: 500; letter-spacing: -.005em; }
  .rail-row:hover, .rail-group > .rail-link:hover, .rail-subtabs a:hover { background: var(--surface-2); }
  .rail-row.active, .rail-link.active { background: var(--brand-soft); color: var(--brand); font-weight: 600; }
  .rail-icon { flex: none; width: 16px; color: var(--ink-3); }
  .rail-row.active :is(.rail-icon, .rail-chevron), .rail-link.active .rail-icon { color: var(--brand); }
  .rail-chevron {
    display: grid; place-items: center; flex: none; width: 23px; height: 23px; margin-inline-end: 6px;
    border: 0; border-radius: 5px; background: none; color: var(--ink-3);
  }
  .rail-chevron:hover { background: color-mix(in srgb, var(--ink) 10%, transparent); color: var(--ink); }
  .rail-chevron svg { transition: transform .16s ease; }
  .rail-chevron[aria-expanded="true"] svg { transform: rotate(90deg); }
  .rail-subtabs { display: grid; gap: 1px; margin: 2px 0 6px; padding-inline-start: 24px; }
  .rail-subtabs a {
    display: flex; align-items: center; min-height: 28px; padding: 0 10px;
    border-radius: 7px; color: var(--ink-2); font-size: 12.5px; font-weight: 450;
  }
  .rail-subtabs a[aria-current] { background: var(--surface-2); color: var(--ink); font-weight: 650; }
  .rail-bottom { display: grid; gap: 6px; border-top: 1px solid var(--line); padding-top: 8px; }
  .rail-account { display: flex; align-items: center; gap: 8px; min-height: 38px; padding: 0 6px; }
  .rail-account-copy { display: grid; min-width: 0; }
  .rail-name { overflow: hidden; color: var(--ink); font-size: 13px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
  .rail-points { color: var(--ink-3); font-size: 11px; }
  .rail-sign-in {
    display: flex; align-items: center; gap: 7px; min-height: 34px; padding: 0 4px;
    border: 0; border-radius: 7px; background: transparent; color: var(--ink); font-size: 13px; font-weight: 600;
  }
  .rail-bell { position: relative; display: grid; place-items: center; width: 31px; height: 31px; margin-inline-start: auto; border-radius: 8px; background: var(--surface-2); }
  .rail-bell i { position: absolute; inset: 5px 5px auto auto; width: 6px; height: 6px; border-radius: 50%; background: var(--brand-fill); box-shadow: 0 0 0 1.5px var(--surface); }
  .rail-utils { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .rail-utils > * {
    display: flex; align-items: center; justify-content: center; gap: 6px; min-height: 30px;
    border: 0; border-radius: 7px; background: transparent; color: var(--ink-2); font-size: 12px;
  }
  .rail-utils > *:hover, .rail-bell:hover, .rail-sign-in:hover { background: var(--surface-2); color: var(--ink); }
}
</style>
