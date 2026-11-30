<script setup lang="ts">
import { computed, watch } from 'vue'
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
import { intelTab } from '@/lib/communityStructure'
import { newsHomePath } from '@/lib/homeNavigation'
import '@/components/community/community.css'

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
useHead(() => ({ title: '情报' }))
</script>

<template>
  <div class="community-page intel-page">
    <CommunitySectionHead section="intel" />
    <div class="intel-content">
      <OpenSourceFeed v-if="tab === 'opensource'" />
      <ModelPreview v-else-if="tab === 'rankings'" />
      <template v-else-if="archive === 'weekly' || archive === 'projects'">
        <RouterLink :to="newsHomePath" class="community-back">← 返回资讯</RouterLink>
        <WeeklyFeed v-if="archive === 'weekly'" />
        <ProjectFeed v-else />
      </template>
      <template v-else>
        <RequestState :loading="loading" :error="error" @retry="load" />
        <div class="news-feed">
          <RequestState :loading="frontier.loading.value" :error="frontier.error.value" @retry="frontier.load" />
          <section v-if="frontier.data.value?.items.length" class="news-panel frontier-section">
            <header class="section-heading">
              <div><DiscoverGlyph name="news" :size="18" /><h2>小伴前沿</h2></div>
              <RouterLink to="/frontier">查看全部<DiscoverGlyph name="arrow" :size="14" /></RouterLink>
            </header>
            <FrontierBanner :items="frontier.data.value.items.slice(0, 5)" />
          </section>
          <section v-if="data" class="daily-section">
            <header class="section-heading">
              <div>
                <DiscoverGlyph name="news" :size="18" /><h2>AI 日报</h2>
                <span v-if="data.news.date && data.news.total" class="update-date">{{ data.news.date.slice(5).replace('-', ' / ') }} 更新</span>
              </div>
              <RouterLink to="/daily">往期<DiscoverGlyph name="arrow" :size="14" /></RouterLink>
            </header>
            <div class="news-grid">
              <NewsRow v-for="item in data.news.items" :key="item.key" :item="item" />
            </div>
            <RequestState :empty="!data.news.items.length" message="暂无已发布日报。" />
          </section>
          <section v-if="data?.repos?.ranks.length" class="news-panel repo-preview">
            <header class="section-heading">
              <div><DiscoverGlyph name="star" :size="18" /><h2>{{ data.repos.metric === 'star total baseline' ? '开源项目快照' : '开源热榜' }}</h2></div>
              <RouterLink :to="{ name: 'intel', query: { tab: 'opensource', category: 'hot' } }">完整榜单<DiscoverGlyph name="arrow" :size="14" /></RouterLink>
            </header>
            <p class="repo-note">{{ repoMetric(data.repos) }} · {{ data.repos.source }}<span v-if="data.repos.sample"> · 示例数据</span></p>
            <DiscoverRepoRow v-for="repo in data.repos.ranks.slice(0, 3)" :key="repo.full_name" :repo="repo" :baseline="data.repos.metric === 'star total baseline'" compact />
          </section>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.news-feed { display: grid; gap: 12px; min-width: 0; }
.news-panel { min-width: 0; padding: 8px 14px 12px; border-radius: 16px; background: var(--surface); }
.section-heading, .section-heading > div { display: flex; align-items: center; gap: 8px; }
.section-heading { min-height: 48px; justify-content: space-between; }
.section-heading > div { min-width: 0; flex-wrap: wrap; gap: 6px; }
.section-heading h2 { margin: 0; font-size: 16px; font-weight: 600; }
.section-heading > a { display: flex; align-items: center; gap: 3px; min-height: 44px; color: var(--ink-3); font-size: 12px; white-space: nowrap; }
.section-heading > a:hover { color: var(--brand); }
.daily-section > .section-heading { padding: 0 4px 4px; }
.update-date { margin-left: 4px; color: var(--ink-3); font-size: 12px; }
.news-grid { display: grid; gap: 8px; min-width: 0; }
.repo-note { margin: 0 0 4px; color: var(--ink-3); font-size: 12px; line-height: 1.6; }
@media (width >= 768px) {
  .news-feed { gap: 16px; }
  .news-panel { padding: 12px 20px 16px; }
  .news-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .news-grid > :last-child:nth-child(odd) { grid-column: 1 / -1; }
}
@media (width >= 860px) {
  .intel-content { --header-h: 0px; }
}
@media (width >= 960px) {
  .news-panel, .daily-section { min-width: 0; padding: 8px 20px 16px; border-radius: 16px; background: var(--surface); box-shadow: var(--shadow-card); }
  .section-heading { margin-bottom: 4px; }
  .section-heading h2 { letter-spacing: -.02em; }
  .daily-section > .section-heading { padding: 0; }
  .news-grid { grid-template-columns: minmax(0, 1fr); gap: 0; }
  .news-grid > :last-child:nth-child(odd) { grid-column: auto; }
  .news-grid :deep(.news-row) { min-height: 110px; padding: 18px 0; gap: 18px; border-bottom: 1px solid var(--line); border-radius: 0; background: none; }
  .news-grid :deep(.news-row:last-child) { padding-bottom: 4px; border-bottom: 0; }
  .news-grid :deep(.news-row h3) { margin-bottom: 10px; font-size: 16px; line-height: 1.6; }
  .news-grid :deep(.news-row img) { width: 124px; height: 84px; border-radius: 8px; }
  @container page (min-width: 840px) {
    .news-feed { grid-template-columns: minmax(0, 1fr) 320px; gap: 20px; align-items: start; }
    .news-feed > :deep(.request-state), .frontier-section { grid-column: 1 / -1; }
    .daily-section { grid-column: 1; grid-row: span 3; }
    .repo-preview { grid-column: 2; padding: 8px 16px 16px; }
    .repo-note { font-size: 11px; }
    .repo-preview :deep(.repo-link) { gap: 8px; }
    .repo-preview :deep(.external) { display: none; }
    .repo-preview :deep(.repo-meta) { padding-left: 30px; }
    .news-grid :deep(.news-row:first-child h3) { font-size: 20px; line-height: 1.5; }
    .news-grid :deep(.news-row:first-child img) { width: 160px; height: 108px; }
  }
}
</style>
