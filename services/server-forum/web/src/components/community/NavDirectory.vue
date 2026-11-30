<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { discoverApi } from '@/api/discover'
import { useCommunityResource } from './resource'
import RequestState from './RequestState.vue'
import CommunityTabs from './CommunityTabs.vue'
import RankingVendor from './RankingVendor.vue'
import { webLink } from './contract'
import { navigationCategories, navigationDomain, navigationGroups, navigationIcon, navigationLogo, navigationMatches, navigationType } from '@/lib/navigationDirectory'
const route = useRoute(), router = useRouter()
const { data, loading, error, load } = useCommunityResource(discoverApi.nav)
const categories = navigationCategories
const category = computed(() => categories.find(item => item.key === route.query.nav_category) || categories[0]!)
const selected = computed(() => category.value.key)
const filter = computed(() => category.value.filters.some(item => item.key === route.query.nav_filter) ? String(route.query.nav_filter) : '')
const groups = computed(() => data.value ? navigationGroups(data.value, url => !!webLink(url)) : [])
const allEntries = computed(() => groups.value.flatMap(group => group.items))
const entries = computed(() => allEntries.value.filter(item => navigationMatches(item, selected.value, filter.value)))
function selectCategory(key: string) { void router.replace({query:{...route.query, nav_category:key === 'models' ? undefined : key, nav_filter:undefined}}) }
onMounted(load)
</script>
<template>
  <div class="directory">
    <div class="directory-toolbar">
      <CommunityTabs :items="categories" :active="selected" label="AI 导航分类" scrollable @change="selectCategory" />
    </div>
    <RequestState :loading="loading" :error="error" :empty="!!data && !entries.length" message="这个分类还没有已发布入口。" @retry="load" />
    <div v-if="data" class="nav-grid">
      <a v-for="item in entries" :key="item.key" :href="webLink(item.url)" target="_blank" rel="noopener noreferrer" class="nav-entry" :title="`${item.name} · ${navigationDomain(item.url)}`">
        <span class="brand-tile" aria-hidden="true"><img v-if="navigationIcon(item)" :src="navigationIcon(item)" alt="" loading="lazy"><RankingVendor v-else :name="navigationLogo(item)" /></span>
        <span class="entry-name">{{ item.name }}<small v-if="item.sample" class="sample">示例</small></span>
        <span class="entry-vendor">{{ item.vendor || navigationDomain(item.url) }}</span>
        <span v-if="item.summary" class="entry-summary">{{ item.summary }}</span>
        <span class="entry-foot"><span class="entry-domain">{{ navigationDomain(item.url) }}</span><span v-if="navigationType(item)" class="entry-type">{{ navigationType(item) }}</span></span>
      </a>
    </div>
  </div>
</template>
<style scoped>
.directory { min-width: 0; padding-bottom: 8px; container-type: inline-size; }
.directory-toolbar { margin-bottom: 14px; }
.directory :deep(.community-tabs) { margin: 0; gap: 10px; }
.directory :deep(.tab-item) { min-height: 28px; padding: 3px 8px; color: var(--ink-3); font-size: 12.5px; }
.directory :deep(.tab-item.on) { color: var(--ink); font-weight: 700; }
.nav-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.nav-entry{position:relative;min-width:0;display:grid;grid-template-columns:40px minmax(0,1fr);align-content:start;gap:4px 12px;padding:15px;background:var(--surface);border:1px solid var(--line);border-radius:16px;color:var(--ink);box-shadow:var(--shadow-card);transition:background .15s}
.nav-entry:hover{background:color-mix(in srgb,var(--surface-2) 35%,var(--surface))}
.nav-entry:focus-visible{outline:2px solid var(--brand);outline-offset:3px}
.brand-tile{grid-column:1;grid-row:1/span 2;align-self:center;display:grid;place-items:center;width:40px;height:40px;border-radius:10px;background:var(--surface-2)}
.brand-tile>img{width:26px;height:26px;object-fit:contain}.brand-tile :deep(.ranking-vendor){width:24px;height:24px;flex-basis:24px}.brand-tile :deep(.letter-icon){font-size:16px;background:none}
.entry-name{grid-column:2;font-size:14px;line-height:1.5;font-weight:650;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.entry-vendor{grid-column:2;font-size:11.5px;line-height:1.5;color:var(--ink-3);overflow-wrap:anywhere}
.entry-summary{grid-column:1/-1;margin-top:8px;font-size:12px;line-height:1.55;min-height:3.1em;color:var(--ink-2);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.entry-foot{grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px;min-width:0}
.entry-domain{min-width:0;font:11px/1.5 var(--font-mono);color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.entry-type{flex:none;max-width:65%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:1.5;color:var(--ink-2);background:var(--surface-2);border-radius:999px;padding:2px 7px}
.sample{font-size:11px;font-weight:400;color:var(--brand);margin-left:4px}
@container (min-width: 600px) { .nav-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; } }
@container (min-width: 920px) { .nav-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; } }
@media (width < 860px) {
  .directory-toolbar { margin-bottom: 8px; }
  .directory :deep(.community-tabs) { gap: 6px; }
  .directory :deep(.tab-item) { min-height: 26px; font-size: 12px; }
  .nav-grid { gap: 6px; }
  .nav-entry { grid-template-columns: 34px minmax(0, 1fr); gap: 3px 9px; padding: 11px; border-radius: 12px; }
  .brand-tile { width: 34px; height: 34px; }
  .entry-type { padding: 1.5px 6px; font-size: 10px; }
}
@media(prefers-reduced-motion:reduce){.nav-entry{transition:none}}
</style>
