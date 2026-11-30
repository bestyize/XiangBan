<script setup lang="ts">
import { computed, defineAsyncComponent, watch } from 'vue'
import { useRoute } from 'vue-router'
import { discoverApi } from '@/api/discover'
import CommunitySectionHead from '@/components/community/CommunitySectionHead.vue'
import NewsRow from '@/components/community/NewsRow.vue'
import FrontierBanner from '@/components/community/FrontierBanner.vue'
import RequestState from '@/components/community/RequestState.vue'
import ModelPreview from '@/components/community/ModelPreview.vue'
import OpenSourceFeed from '@/components/community/OpenSourceFeed.vue'
import { useCommunityResource } from '@/components/community/resource'
import { repoMetric } from '@/components/community/contract'
import DiscoverGlyph from '@/components/community/DiscoverGlyph.vue'
import DiscoverRepoRow from '@/components/community/DiscoverRepoRow.vue'
import WeeklyFeed from '@/components/WeeklyFeed.vue'
import ProjectFeed from '@/components/ProjectFeed.vue'
import { useHead } from '@/lib/head'
import { intelTab, intelTabs } from '@/lib/communityStructure'
import { newsHomePath } from '@/lib/homeNavigation'
import '@/components/community/community.css'

const ResetMonitor = defineAsyncComponent(() => import('@/components/community/ResetMonitor.vue'))
const route = useRoute()
const tab = computed(() => intelTab(route.query.tab))
const archive = computed(() => route.query.archive)
const { data, loading, error, load } = useCommunityResource(discoverApi.home)
const frontier = useCommunityResource(() => discoverApi.frontier(1))
watch([tab, archive], ([current, archived]) => {
  if (current === 'news' && !archived) {
    if (!data.value && !loading.value) void load()
    if (!frontier.data.value && !frontier.loading.value) void frontier.load()
  }
}, { immediate: true })
useHead(() => ({ title: intelTabs.find(item => item.key === tab.value)?.label ?? '情报' }))
</script>

<template>
  <div class="community-page intel-page">
    <CommunitySectionHead section="intel" />
    <div class="intel-content">
      <OpenSourceFeed v-if="tab === 'opensource'" />
      <ModelPreview v-else-if="tab === 'rankings'" />
      <ResetMonitor v-else-if="tab === 'reset'" />
      <template v-else-if="archive === 'weekly' || archive === 'projects'">
        <RouterLink :to="newsHomePath" class="community-back">← 返回资讯</RouterLink>
        <WeeklyFeed v-if="archive === 'weekly'" />
        <ProjectFeed v-else />
      </template>
      <template v-else>
        <RequestState :loading="loading" :error="error" @retry="load" />
        <div class="news-feed">
          <RequestState :loading="frontier.loading.value" :error="frontier.error.value" @retry="frontier.load" />
          <FrontierBanner v-if="frontier.data.value?.items.length" :items="frontier.data.value.items.slice(0, 5)" />
          <div v-if="data" class="news-split">
            <section class="daily-section">
              <header class="section-heading">
                <h2>AI 日报</h2>
                <span v-if="data.news.date && data.news.total" class="update-date">{{ data.news.date.slice(5).replace('-', ' / ') }} 更新</span>
              </header>
              <div class="news-grid">
                <NewsRow v-for="item in data.news.items" :key="item.key" :item="item" />
              </div>
              <RequestState :empty="!data.news.items.length" message="暂无已发布日报。" />
            </section>
            <section v-if="data.repos?.ranks.length" class="news-panel repo-preview">
              <header class="section-heading">
                <h2>{{ data.repos.metric === 'star total baseline' ? '开源项目快照' : '开源热榜' }}</h2>
                <RouterLink :to="{ name: 'intel', query: { tab: 'opensource' } }">更多开源<DiscoverGlyph name="arrow" :size="13" /></RouterLink>
              </header>
              <div class="repo-rows">
                <p class="repo-note">{{ repoMetric(data.repos) }} · {{ data.repos.source }}<span v-if="data.repos.sample"> · 示例数据</span></p>
                <DiscoverRepoRow v-for="repo in data.repos.ranks.slice(0, 3)" :key="repo.full_name" :repo="repo" :baseline="data.repos.metric === 'star total baseline'" compact />
              </div>
            </section>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.news-feed, .news-split { display: grid; gap: 14px; min-width: 0; }
.news-panel, .daily-section { min-width: 0; padding: 17px 19px; border-radius: 16px; background: var(--surface); box-shadow: var(--shadow-card); }
.section-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.section-heading h2 { margin: 0; font-size: 16px; font-weight: 700; letter-spacing: -.02em; }
.section-heading > a { display: inline-flex; align-items: center; gap: 4px; color: var(--ink-2); font-size: 12.5px; font-weight: 600; white-space: nowrap; }
.section-heading > a:hover { color: var(--brand); }
.update-date { color: var(--ink-3); font-size: 12px; white-space: nowrap; }
.news-grid { display: grid; grid-template-columns: minmax(0, 1fr); }
.news-grid :deep(.news-row) { min-height: 0; padding: 12px 0; gap: 14px; border-bottom: 1px solid var(--line); border-radius: 0; background: none; }
.news-grid :deep(.news-row:last-child) { padding-bottom: 4px; border-bottom: 0; }
.news-grid :deep(.news-row h3) { margin-bottom: 6px; font-size: 15px; font-weight: 650; line-height: 1.5; }
.news-grid :deep(.news-row:hover h3) { color: var(--brand); }
.news-grid :deep(.news-row img) { width: 84px; height: 56px; border: 1px solid var(--line); border-radius: 12px; }
.news-grid :deep(.news-row .ranking-vendor) { display: none; }
.repo-note { margin: 0 0 4px; color: var(--ink-3); font-size: 12px; line-height: 1.6; }
@media (width >= 860px) {
  .news-feed { gap: 22px; }
  .news-split:has(.repo-preview) { grid-template-columns: minmax(0, 1.6fr) minmax(290px, 1fr); gap: 20px; align-items: stretch; }
  .section-heading h2 { font-size: 18px; }
  .news-grid :deep(.news-row img) { width: 96px; height: 64px; }
}
</style>
