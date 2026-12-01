<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { discoverApi, type MovieItem } from '@/api/discover'
import AppIcon from '@/components/AppIcon.vue'
import { useSession } from '@/stores/session'
import { useTopicComposer } from '@/stores/topicComposer'
import { createRequestGate, webLink } from './contract'
import RequestState from './RequestState.vue'

const composer = useTopicComposer()
const session = useSession()
const items = ref<MovieItem[]>([])
const loading = ref(false)
const error = ref('')
const nextPage = ref<number | null>(1)
const more = ref<HTMLElement>()
const gate = createRequestGate()

const cards = computed(() => items.value.flatMap<MovieItem & { to?: string; href?: string }>(item => {
  if (item.topic_id) return [{ ...item, to: `/t/${item.topic_id}`, href: undefined }]
  const url = webLink(item.url)
  return url?.startsWith('https://') ? [{ ...item, to: undefined, href: url }] : []
}))

async function loadMore() {
  const page = nextPage.value
  if (loading.value || page === null) return
  const request = gate.next()
  loading.value = true
  error.value = ''
  try {
    const result = await discoverApi.movies(page)
    if (!gate.current(request)) return
    const seen = new Set(items.value.map(item => item.key))
    items.value.push(...result.items.filter(item => !seen.has(item.key)))
    nextPage.value = result.page * result.page_size < result.total ? result.page + 1 : null
  } catch (cause) {
    if (gate.current(request)) error.value = cause instanceof Error ? cause.message : '影视加载失败，请重试'
  } finally {
    if (gate.current(request)) loading.value = false
  }
}

watch([() => composer.saved, () => session.user?.uid, () => session.loggedIn], () => {
  gate.cancel()
  items.value = []
  nextPage.value = 1
  loading.value = false
  void loadMore()
}, { immediate: true })
watch(more, (element, _, cleanup) => {
  if (!element || typeof IntersectionObserver === 'undefined') return
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) void loadMore()
  })
  observer.observe(element)
  cleanup(() => observer.disconnect())
}, { flush: 'post' })
onBeforeUnmount(gate.cancel)
</script>

<template>
  <section aria-label="影视">
    <div v-if="cards.length" class="movies-grid">
      <component :is="item.to ? RouterLink : 'a'" v-for="item in cards" :key="item.key"
        v-bind="item.to ? { to: item.to } : { href: item.href, target: '_blank', rel: 'noopener noreferrer' }"
        class="movie-card">
        <div class="movie-card-top">
          <span class="movie-glyph" aria-hidden="true">{{ item.glyph }}</span>
          <div class="movie-title-col">
            <strong class="movie-title" :title="item.title">{{ item.title }}</strong>
            <span class="movie-cat">{{ item.cat }}</span>
          </div>
          <span class="movie-tag" :class="{ 'is-muted': item.tone === 'muted' }" :title="item.tag"><i aria-hidden="true" /><span>{{ item.tag }}</span></span>
        </div>
        <p class="movie-summary">{{ item.summary }}</p>
        <div class="movie-foot">
          <span class="movie-domain" :title="item.domain">{{ item.domain }}</span>
          <span class="movie-open">查看 <AppIcon name="chevron-right" :size="12" /></span>
        </div>
      </component>
    </div>
    <RequestState :loading="loading && !items.length" :error="error" :empty="nextPage === null && !cards.length"
      message="暂无影视内容。" @retry="loadMore" />
    <div v-if="items.length && nextPage !== null && !error" class="movie-load">
      <button v-if="!loading" ref="more" type="button" class="community-button" @click="loadMore">加载更多</button>
      <span v-else role="status">正在加载…</span>
    </div>
  </section>
</template>

<style scoped>
.movies-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.movie-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  box-shadow: none;
  line-height: 1.5;
  transition: border-color .14s, background-color .14s;
}
.movie-card:hover { border-color: var(--line-strong); }
.movie-card:hover .movie-title { color: var(--brand); }
.movie-card-top {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.movie-glyph {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 8px;
  background: var(--surface-2);
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
}
.movie-title-col {
  display: grid;
  flex: 1;
  gap: 2px;
  min-width: 0;
}
.movie-title {
  color: var(--ink);
  font-size: 15px;
  font-weight: 650;
  line-height: 1.35;
}
.movie-cat {
  color: var(--ink-3);
  font-size: 12px;
}
.movie-tag {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  max-width: 48%;
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}
.movie-tag i {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: #2fa36b;
}
.movie-tag.is-muted i { background: var(--ink-3); }
.movie-summary {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  color: var(--ink-2);
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.movie-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid var(--line);
  color: var(--ink-3);
  font-size: 12px;
}
.movie-domain { font-family: var(--font-mono); }
.movie-title, .movie-domain, .movie-tag > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.movie-open {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 2px;
  color: var(--ink-2);
  font-weight: 500;
}
.movie-load {
  display: flex;
  justify-content: center;
  margin-top: 12px;
  color: var(--ink-3);
  font-size: 12px;
}
@media (width < 860px) {
  .movies-grid { grid-template-columns: 1fr; gap: 8px; }
  .movie-card { padding: 14px 16px; gap: 8px; }
}
</style>
