<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useNotifications } from '@/stores/notifications'
import { activeSectionTab, areaOf, isCommunityRoot, sectionTabLocation, sectionTabs, type CommunityLink, type Section } from '@/lib/sections'
import { useTheme, THEME_LABEL } from '@/lib/theme'
import AppIcon from './AppIcon.vue'
const props = defineProps<{ section: Section; communityLinks: readonly CommunityLink[]; searchOpen: boolean }>()
defineEmits<{ search: [] }>()
const route = useRoute(), router = useRouter(), inbox = useNotifications()
const { preference, resolved, openAppearance } = useTheme()
const titles = { community: '社区', ai: '小伴 AI', create: '应用', me: '我的' }
const title = computed(() => titles[areaOf(route)])
const communityRoot = computed(() => isCommunityRoot(route))
const detail = computed(() => !communityRoot.value)
const subtabs = ref<HTMLElement>()
watch(() => activeSectionTab(props.section, route.query), async () => {
  await nextTick()
  const row = subtabs.value
  const selected = row?.querySelector<HTMLElement>('[aria-current]')
  if (!row || !selected) return
  const box = row.getBoundingClientRect()
  const active = selected.getBoundingClientRect()
  if (active.left < box.left) row.scrollLeft -= box.left - active.left
  if (active.right > box.right) row.scrollLeft += active.right - box.right
}, { immediate: true })
const contactPage = computed(() => route.name === 'contact')
function back() {
  if (window.history.state?.back) router.back()
  else router.push(contactPage.value ? '/' : areaOf(route) === 'create' ? '/create' : areaOf(route) === 'me' ? '/me' : '/')
}
</script>
<template>
  <header class="site-header" :class="{'community-header':communityRoot,'detail-header':detail,'contact-header':contactPage}">
    <div class="header-inner">
      <button v-if="detail" class="header-icon header-back" type="button" aria-label="返回上一页" @click="back"><AppIcon name="back" :size="20" /></button>
      <span v-else aria-hidden="true"></span>
      <nav v-if="communityRoot" class="community-navigation" aria-label="社区栏目">
        <RouterLink v-for="item in communityLinks" :key="item.key" :to="item.to" class="primary-link"
          :class="{ 'is-active': section === item.key }" :aria-current="section === item.key ? 'page' : undefined">
          {{ item.label }}
        </RouterLink>
      </nav>
      <h1 v-else-if="contactPage" class="header-context">联系我们</h1>
      <span v-else class="header-context">{{ title }}</span>
      <div class="header-actions">
        <button class="header-icon header-search" type="button" :aria-expanded="searchOpen" aria-haspopup="dialog" aria-label="搜索社区" @click="$emit('search')"><AppIcon name="search" :size="communityRoot ? 17 : 18" /><span v-if="contactPage" class="contact-search-text">搜索帖子、作品、用户…</span></button>
        <RouterLink class="header-icon notification" to="/notifications" :aria-label="inbox.unread ? `通知，${inbox.unread}条未读` : '通知'"><AppIcon name="bell" :size="communityRoot ? 17 : 18" /><i v-if="inbox.unread" /></RouterLink>
        <button v-if="detail" class="header-icon theme-switch" type="button" :title="`外观：${THEME_LABEL[preference]}`" :aria-label="`外观与配色，当前${THEME_LABEL[preference]}`" @click="openAppearance"><AppIcon :name="resolved === 'dark' ? 'moon' : 'sun'" :size="20" /></button>
      </div>
    </div>
    <nav v-if="communityRoot && sectionTabs(section).length" ref="subtabs" class="header-subtabs" aria-label="社区子栏目">
      <RouterLink v-for="item in sectionTabs(section)" :key="item.key" :to="sectionTabLocation(section, item.key)"
        :aria-current="activeSectionTab(section, route.query) === item.key ? 'page' : undefined">{{ item.label }}</RouterLink>
    </nav>
  </header>
</template>
<style scoped>
.site-header {
  position: sticky;
  top: 0;
  z-index: 30;
  padding-top: env(safe-area-inset-top);
  background: var(--mobile-nav-surface);
}
.header-inner { display: flex; align-items: center; gap: 8px; height: var(--header-h); max-width: var(--page-w); margin: auto; padding: 0 8px; }
.community-header .header-inner {
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content minmax(0, 1fr);
  gap: 6px;
  padding-inline: 12px;
}
.community-navigation { display: flex; justify-content: center; align-items: center; gap: clamp(4px, 3.6vw, 14px); }
.primary-link { flex: none; padding: 6px 2px; color: var(--community-muted); font-size: 15px; font-weight: 500; line-height: 1.5; white-space: nowrap; }
.primary-link.is-active { color: var(--ink); font-size: 16px; font-weight: 700; }
.header-subtabs { display: flex; justify-content: safe center; gap: 4px; padding: 2px 10px 8px; overflow-x: auto; scrollbar-width: none; }
.header-subtabs a { flex: none; padding: 5px 10px; border-radius: 999px; color: var(--ink-3); font-size: 13px; font-weight: 500; line-height: 1.5; white-space: nowrap; }
.header-subtabs a[aria-current] { color: var(--ink); font-weight: 700; }
.header-context { font-size: 15px; font-weight: 650; }
.header-actions { display: flex; align-items: center; justify-content: flex-end; margin-left: auto; }
.community-header .header-actions { gap: 4px; }
.header-icon { position: relative; display: grid; place-items: center; width: 40px; height: 44px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--ink); }
.community-header .header-icon { width: 34px; height: 34px; }
.detail-header .header-icon:hover { color: var(--brand); }
.header-icon:active { background: var(--surface-2); }
.notification i { position: absolute; top: 9px; right: 9px; width: 6px; height: 6px; border-radius: 50%; background: var(--brand-fill); }
.community-header .notification i { top: 5px; right: 5px; box-shadow: 0 0 0 1.5px var(--surface); }
.site-header { border-bottom: 1px solid var(--line); }
@media (width < 860px) {
  .contact-header .header-inner { display: grid; grid-template-columns: 44px minmax(0, 1fr) 44px; }
  .contact-header .header-context { margin: 0; text-align: center; font-size: 17px; }
  .contact-header .header-icon { width: 44px; }
  .contact-header :is(.header-search, .notification) { display: none; }
}
@media (width < 370px) {
  .community-header .header-inner { padding-inline: 4px; gap: 2px; }
  .community-navigation { gap: 4px; }
  .community-header .header-actions { gap: 0; }
  .community-header .header-icon { width: 28px; }
  .primary-link { font-size: 14px; }
  .primary-link.is-active { font-size: 15px; }
}
@media (width >= 860px) {
  .site-header { background: var(--surface-glass); backdrop-filter: blur(16px) saturate(150%); }
  .community-header, .header-actions { display: none; }
  .header-inner { padding-inline: 20px; }
  .contact-header .header-inner { height: 54px; }
  .contact-header :is(.header-back, .header-context) { display: none; }
  .contact-header .header-actions { display: flex; width: 100%; gap: 4px; }
  .contact-header .header-search {
    display: flex; align-items: center; gap: 8px; width: min(280px, 100%); height: 36px;
    margin-inline-end: auto; padding: 0 14px; border-radius: 999px;
    background: var(--surface-2); color: var(--ink-2); font-size: 13px;
  }
}
</style>
