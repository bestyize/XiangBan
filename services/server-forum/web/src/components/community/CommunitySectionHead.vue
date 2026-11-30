<script setup lang="ts">
import { useRoute } from 'vue-router'
import { activeSectionTab, communitySections, sectionSubtitles, sectionTabLocation, sectionTabs, type Section } from '@/lib/sections'

defineProps<{ section: Section }>()
const route = useRoute()
</script>

<template>
  <header class="community-section-head">
    <div class="section-title">
      <h1>{{ communitySections.find(item => item.key === section)?.label }}</h1>
      <span>{{ sectionSubtitles[section] }}</span>
    </div>
    <nav v-if="sectionTabs(section).length" class="section-pills" :aria-label="`${communitySections.find(item => item.key === section)?.label}栏目`">
      <RouterLink v-for="tab in sectionTabs(section)" :key="tab.key" :to="sectionTabLocation(section, tab.key)"
        :aria-current="activeSectionTab(section, route.query) === tab.key ? 'page' : undefined">{{ tab.label }}</RouterLink>
    </nav>
  </header>
</template>

<style scoped>
.community-section-head { margin-bottom: 16px; display: grid; gap: 12px; }
.section-title { display: flex; align-items: baseline; flex-wrap: wrap; gap: 10px; }
.section-title h1 { margin: 0; font-size: 20px; font-weight: 700; letter-spacing: -.02em; line-height: 1.5; }
.section-title > span { color: var(--ink-3); font-size: 12.5px; }
.section-pills { display: flex; flex-wrap: wrap; gap: 8px; }
.section-pills a { display: inline-flex; align-items: center; height: 30px; padding: 0 14px; border: 1px solid var(--line); border-radius: 999px; background: var(--surface); color: var(--ink-2); font-size: 12.5px; font-weight: 500; white-space: nowrap; }
.section-pills a:hover { border-color: var(--line-strong); color: var(--ink); }
.section-pills a[aria-current] { background: var(--ink); border-color: var(--ink); color: var(--paper); font-weight: 600; }
@media (width < 860px) {
  .community-section-head { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); }
  .section-pills { display: none; }
}
</style>
