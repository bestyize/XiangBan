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
import { repoGrowth, repoMetric, repoPage } from '@/components/community/contract'
import DiscoverGlyph from '@/components/community/DiscoverGlyph.vue'
import WeeklyFeed from '@/components/WeeklyFeed.vue'
import ProjectFeed from '@/components/ProjectFeed.vue'
import { repoAbout } from '@/lib/githubProjectAbout'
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
const fullRepos = useCommunityResource(() => discoverApi.repos(data.value?.repos?.key))
const repoIssue = computed(() => {
  const preview = data.value?.repos
  const full = fullRepos.data.value
  return preview?.ranks.length === 3 && full?.key === preview.key ? full : preview
})
const stars = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const repos = computed(() => {
  const issue = repoIssue.value
  if (!issue) return []
  return issue.ranks.slice(0, 4).flatMap(repo => {
    const to = repoPage(repo.full_name)
    if (!to) return []
    return [{
      ...repo,
      to,
      about: repoAbout(repo.full_name, repo.description, repo.description_zh).text,
      stars: stars.format(repo.star_total).toLowerCase(),
      gain: issue.metric !== 'star total baseline' && !repo.suspected_growth && repo.star_gain != null ? repoGrowth(repo.star_gain) : '',
    }]
  })
})
const repoLabel = computed(() => {
  const issue = repoIssue.value
  return issue ? `${repoMetric(issue)} · ${issue.source}${issue.sample ? ' · 示例数据' : ''}` : ''
})
watch(() => data.value?.repos, (preview) => {
  // The original home response contains only the first three rows.
  if (preview?.ranks.length === 3) void fullRepos.load()
})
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
            <section class="news-panel repo-preview">
              <header class="section-heading">
                <h2>开源热榜</h2>
                <RouterLink :to="{ name: 'intel', query: { tab: 'opensource' } }">更多开源<DiscoverGlyph name="arrow" :size="13" /></RouterLink>
              </header>
              <div v-if="repos.length" role="group" :aria-label="repoLabel" :title="repoLabel">
                <RouterLink v-for="repo in repos" :key="repo.full_name" :to="repo.to" class="repo-mini-row">
                  <span class="rank-num" :class="{ 'is-top': repo.rank <= 3 }" :aria-label="`第 ${repo.rank} 名`">{{ repo.rank }}</span>
                  <span class="repo-mini-main">
                    <strong :title="repo.full_name">{{ repo.full_name }}</strong>
                    <span :title="repo.about">{{ repo.about }}</span>
                  </span>
                  <span class="repo-mini-stats">
                    <span :aria-label="`${repo.star_total} GitHub 星标`">{{ repo.stars }}</span>
                    <span v-if="repo.gain">{{ repo.gain }}</span>
                  </span>
                </RouterLink>
              </div>
              <RequestState v-else empty message="暂无已发布开源热榜。" />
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
.repo-mini-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 -8px;
  padding: 11px 8px;
  border-bottom: 1px solid var(--line);
  border-radius: 10px;
  line-height: 1.5;
  transition: background-color .14s;
}
.repo-mini-row:hover { background: var(--surface-2); }
.repo-mini-row:last-child { border-bottom: 0; }
.rank-num {
  display: grid;
  place-items: center;
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--surface-2);
  color: var(--ink-2);
  font-size: 11.5px;
  font-weight: 700;
}
.rank-num.is-top { border-radius: 999px; background: var(--brand-soft); color: var(--brand); }
.repo-mini-main { flex: 1; min-width: 0; }
.repo-mini-main > * { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.repo-mini-main strong { font-size: 13px; font-weight: 650; }
.repo-mini-main > span { color: var(--ink-3); font-size: 12px; }
.repo-mini-stats { flex: none; text-align: right; font-variant-numeric: tabular-nums; }
.repo-mini-stats > span { display: block; font-size: 12.5px; font-weight: 650; }
.repo-mini-stats > span + span { color: var(--brand); font-size: 11px; font-weight: 400; }
@media (width >= 860px) {
  .news-feed { gap: 22px; }
  .news-split { grid-template-columns: minmax(0, 1.6fr) minmax(290px, 1fr); gap: 20px; align-items: stretch; }
  .section-heading h2 { font-size: 18px; }
  .news-grid :deep(.news-row img) { width: 96px; height: 64px; }
}
</style>
