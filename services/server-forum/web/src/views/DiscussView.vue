<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import CommunitySectionHead from '@/components/community/CommunitySectionHead.vue'
import RequestState from '@/components/community/RequestState.vue'
import ResourceTopicRow from '@/components/community/ResourceTopicRow.vue'
import UiSpinner from '@/ui/controls/UiSpinner.vue'
import { api } from '@/api/forum'
import type { TopicItem } from '@/api/types'
import { discussionScope, discussionTab } from '@/lib/communityStructure'
import { useHead } from '@/lib/head'
import { useSession } from '@/stores/session'
import { useTopicComposer } from '@/stores/topicComposer'
import '@/components/community/community.css'

const route = useRoute(), router = useRouter(), session = useSession()
const composer = useTopicComposer()
const sorts = [
  { key: 'latest', label: '最新回复' },
  { key: 'hot', label: '热门' },
  { key: 'featured', label: '精选' },
  { key: 'following', label: '关注' },
] as const
const tab = computed(() => discussionTab(route.query.tab, route.query.filter, route.query.board))
const tag = computed(() => typeof route.query.tag === 'string' ? route.query.tag : undefined)
const mode = computed(() => {
  if ([route.query.mode, route.query.sort, route.query.tab].includes('following')) return 'following'
  return sorts.find(item => item.key === route.query.sort)?.key ?? 'latest'
})
const canLoad = computed(() => mode.value !== 'following' || session.loggedIn)
const firstPage = computed(() => Math.min(1000, Math.max(1, Math.floor(Number(route.query.page) || 1))))
const items = ref<TopicItem[]>([])
const loading = ref(false)
const error = ref('')
const nextPage = ref<number | null>(null)
const total = ref(0)
const sentinel = ref<HTMLElement>()
const feed = ref<HTMLElement>()
let generation = 0

async function load(page: number) {
  if (loading.value || !canLoad.value) return
  const current = generation
  loading.value = true
  error.value = ''
  try {
    const result = await api.topics({
      category: tab.value === 'all' ? discussionScope : tab.value,
      tag: tag.value,
      active_only: true,
      sort: mode.value === 'hot' ? 'hot' : route.query.sort === 'new' ? 'new' : 'latest',
      featured: mode.value === 'featured' || undefined,
      following: mode.value === 'following' || undefined,
      page,
      page_size: 10,
    })
    if (current !== generation) return
    const seen = new Set(items.value.map(item => item.id))
    items.value.push(...result.items.filter(item => !seen.has(item.id)))
    total.value = result.total
    nextPage.value = result.page < 1000 && result.page * result.page_size < result.total ? result.page + 1 : null
  } catch (cause) {
    if (current === generation) error.value = cause instanceof Error ? cause.message : '帖子加载失败'
  } finally {
    if (current === generation) loading.value = false
  }
}

watch([tab, tag, mode, firstPage, () => route.query.sort, () => session.user?.uid, () => session.loggedIn, () => composer.saved], () => {
  generation++
  items.value = []
  loading.value = false
  error.value = ''
  nextPage.value = null
  total.value = 0
  void load(firstPage.value)
}, { immediate: true })
onBeforeUnmount(() => { generation++ })

function loadMore() {
  if (nextPage.value !== null) void load(nextPage.value)
}
watch([sentinel, loading, error], ([element, busy, failure], _, cleanup) => {
  if (!element || busy || failure || typeof IntersectionObserver === 'undefined') return
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) loadMore()
  })
  observer.observe(element)
  cleanup(() => observer.disconnect())
}, { flush: 'post' })

function retry() { void load(nextPage.value ?? firstPage.value) }
function scrollTop() {
  const scroll = feed.value?.closest<HTMLElement>('.content-scroll')
  const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
  if (scroll && getComputedStyle(scroll).overflowY === 'auto') scroll.scrollTo({ top: 0, behavior })
  else window.scrollTo({ top: 0, behavior })
}
function selectSort(sort: (typeof sorts)[number]['key']) {
  void router.replace({ query: { tab: tab.value === 'all' ? undefined : tab.value, sort: sort === 'latest' ? undefined : sort, tag: tag.value } })
}
function selectTag(value?: string) {
  void router.replace({ query: { ...route.query, page: undefined, tag: value } })
}
useHead(() => ({ title: '广场' }))
</script>

<template>
  <div class="community-page discuss-page">
    <CommunitySectionHead section="discuss" />
    <div ref="feed" class="discuss-wrap">
      <div class="discuss-toolbar" :class="{ 'with-tag': tag }">
        <button v-if="tag" type="button" class="active-tag" :aria-label="`清除 # ${tag} 筛选`" @click="selectTag()"># {{ tag }} ×</button>
        <div class="discuss-sorts" role="group" aria-label="广场帖子排序">
          <button v-for="sort in sorts" :key="sort.key" type="button" :aria-pressed="mode === sort.key" @click="selectSort(sort.key)">{{ sort.label }}</button>
        </div>
      </div>
      <div v-if="!canLoad" class="feed-login">
        <p>登录后查看关注动态。</p><button type="button" class="community-button" @click="session.requireLogin()">登录</button>
      </div>
      <template v-else>
        <RequestState v-if="!items.length" :loading="loading" :error="error" :empty="!loading && !error" message="暂无帖子。" @retry="retry" />
        <div v-else class="discussion-sheet">
          <ResourceTopicRow v-for="topic in items" :key="topic.id" :topic="topic" mode="discussion" @select-tag="selectTag" />
          <div v-if="loading" class="feed-end is-loading" role="status"><UiSpinner :size="14" />正在加载下一批帖子…</div>
          <div v-else-if="error || nextPage || items.length > 10" class="feed-end">
            <span v-if="error" role="alert">{{ error }}</span>
            <span v-else-if="nextPage">已展示 {{ items.length }} / {{ total }} 条 · 下滑到底自动加载</span>
            <span v-else-if="firstPage === 1 && items.length === total">已加载全部 {{ total }} 条帖子</span>
            <span v-else>已展示 {{ items.length }} 条帖子</span>
            <button v-if="error" type="button" @click="retry">重试</button>
            <button v-else-if="nextPage" ref="sentinel" type="button" @click="loadMore">加载更多</button>
            <button v-else type="button" @click="scrollTop">回到顶部 ↑</button>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.discuss-wrap { max-width: 960px; }
.discuss-toolbar { display: flex; justify-content: flex-end; align-items: center; gap: 12px; margin-bottom: 10px; }
.discuss-sorts { display: inline-flex; gap: 14px; margin-inline-start: auto; }
.discuss-sorts button { padding: 2px 0; border: 0; background: none; color: var(--ink-3); font-size: 12px; font-weight: 500; line-height: 1.5; }
.discuss-sorts button:hover, .discuss-sorts button[aria-pressed="true"] { color: var(--ink); }
.discuss-sorts button[aria-pressed="true"] { font-weight: 650; }
.active-tag { padding: 4px 10px; border: 0; border-radius: 999px; background: var(--brand-soft); color: var(--brand); font-size: 12px; }
.feed-login { padding: 24px; text-align: center; }
.discussion-sheet { display: grid; }
.feed-end {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 13px 18px;
  border-top: 1px solid var(--line); background: var(--surface); color: var(--ink-3); font-size: 12.5px;
}
.feed-end.is-loading { justify-content: center; }
.feed-end button { flex: none; padding: 4px 12px; border: 1px solid var(--line-strong); border-radius: 999px; background: var(--surface); color: var(--ink); font-size: 12px; font-weight: 550; }
.feed-end button:hover { background: var(--surface-2); }
@media (width >= 860px) {
  .feed-end { border-top: 0; }
  .discussion-sheet { overflow: hidden; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); }
  .discussion-sheet > :deep(.discussion-card:last-child) { border-bottom: 0; }
}
@media (width < 860px) {
  .discussion-sheet { gap: 8px; }
  .discuss-toolbar:not(.with-tag), .discuss-sorts { display: none; }
  .discuss-toolbar.with-tag { justify-content: flex-start; }
  .feed-end { padding: 11px 13px; border: 1px solid var(--line); border-radius: 8px; font-size: 12px; }
}
</style>
