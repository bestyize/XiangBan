<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useTopicComposer } from '@/stores/topicComposer'
import { api } from '@/api/forum'
import type { HelpInfo } from '@/api/types'
import CommunitySectionHead from '@/components/community/CommunitySectionHead.vue'
import MovieDirectory from '@/components/community/MovieDirectory.vue'
import NavDirectory from '@/components/community/NavDirectory.vue'
import OpenSourceSoftwareDirectory from '@/components/community/OpenSourceSoftwareDirectory.vue'
import RequestState from '@/components/community/RequestState.vue'
import PagerNav from '@/components/PagerNav.vue'
import { useCommunityResource } from '@/components/community/resource'
import { displayDate } from '@/components/community/contract'
import { resourceTab } from '@/lib/communityStructure'
import { useHead } from '@/lib/head'
import '@/components/community/community.css'

const composer = useTopicComposer()
const route = useRoute(), router = useRouter()
const tab = computed(() => resourceTab(route.query.tab))
const page = computed(() => Math.max(1, Math.floor(Number(route.query.page) || 1)))
const { data, loading, error, load, refresh } = useCommunityResource(async () => {
  if (tab.value !== 'resource-help') return null
  return api.topics({ category: 'resource-help', page: page.value, sort: 'new', active_only: true })
})
watch([tab, page], load, { immediate: true })
watch(() => composer.saved, saved => { if (saved && tab.value === 'resource-help') void refresh() })
function go(page: number) { void router.replace({ query: { ...route.query, page } }) }

const wishStates = {
  open: '进行中',
  solved: '已采纳',
  closed: '已关闭',
  expired: '已到期',
} as const
function wishStatus(help: HelpInfo) {
  return help.status === 'open' && Date.parse(help.expires_at) <= Date.now() ? 'expired' : help.status
}
useHead(() => ({ title: tab.value === 'movies' ? '工具箱 · 影视' : '工具箱' }))
</script>

<template>
  <div class="community-page resource-page">
    <CommunitySectionHead section="resources" />
    <OpenSourceSoftwareDirectory v-if="tab === 'software'" />
    <NavDirectory v-else-if="tab === 'nav'" />
    <MovieDirectory v-else-if="tab === 'movies'" />
    <template v-else>
      <RequestState :loading="loading" :error="error" @retry="load" />
      <template v-if="data">
        <div class="wish-feed">
          <RouterLink v-for="topic in data.items" :key="topic.id" :to="{ name: 'topic', params: { id: topic.id } }" class="wish-card">
            <div v-if="topic.help" class="wish-status-row">
              <span class="wish-bounty">{{ topic.help.bounty ? `悬赏 ${topic.help.bounty} 积分` : '无悬赏' }}</span>
              <span class="wish-status" :class="{ 'is-open': wishStatus(topic.help) === 'open' }">{{ wishStates[wishStatus(topic.help)] }}</span>
              <time v-if="wishStatus(topic.help) === 'open'" :datetime="topic.help.expires_at">{{ displayDate(topic.help.expires_at).slice(5).replace('/', '-') }} 截止</time>
              <span v-else>已结束</span>
            </div>
            <h2>{{ topic.title || topic.excerpt }}</h2>
            <div class="wish-byline">{{ topic.author.nickname }} 发起 · {{ topic.reply_count }} 个回答</div>
          </RouterLink>
        </div>
        <RequestState :empty="!data.items.length" message="暂无许愿。" />
        <PagerNav :page="data.page" :page-size="data.page_size" :total="data.total" @go="go" />
      </template>
    </template>
  </div>
</template>

<style scoped>
.wish-feed { display: grid; gap: 12px; max-width: 840px; }
.wish-card {
  display: grid;
  gap: 8px;
  padding: 15px 18px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  box-shadow: var(--shadow-card);
}
.wish-status-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.wish-card h2 { margin: 0; color: var(--ink); font-size: 15.5px; font-weight: 650; line-height: 1.45; }
.wish-card:hover h2 { color: var(--brand); }
.wish-status-row, .wish-byline { color: var(--ink-3); font-size: 12px; }
.wish-bounty, .wish-status { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
.wish-bounty { background: var(--brand-soft); color: var(--brand); font-size: 11.5px; font-weight: 700; }
.wish-status { background: var(--surface-2); color: var(--ink-3); }
.wish-status.is-open { background: rgb(7 193 96 / 13%); color: #087544; }
:global([data-theme="dark"]) .wish-status.is-open { color: #57df99; }
@media (width < 860px) {
  .wish-card h2 { font-size: 14px; }
  .wish-bounty, .wish-status { padding: 1.5px 6px; font-size: 10px; line-height: 1.35; }
}
</style>
