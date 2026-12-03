<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { contentApi, type DiscoveryEntry } from '@/api/content'
import { useSession } from '@/stores/session'
import { useTopicComposer } from '@/stores/topicComposer'
import { galleryTab } from '@/lib/microGallery'
import { categoryLabel } from '@/lib/communityStructure'
import type { IdeaCardItem } from '@/lib/ideaCards'
import { ideaCoverFallback } from '@/lib/ideaCatalog'
import { kindLabel } from '@/lib/content'
import IdeaCard from '@/components/community/IdeaCard.vue'
import DiscoverMasonry from '@/components/community/DiscoverMasonry.vue'
import MicroGallery from '@/components/community/MicroGallery.vue'
import RequestState from '@/components/community/RequestState.vue'
import { useCommunityResource } from '@/components/community/resource'

const route = useRoute(), router = useRouter(), session = useSession()
const composer = useTopicComposer()
const query = (key:string) => typeof route.query[key] === 'string' ? route.query[key] : ''
const showGallery = computed(() => query('tab') === galleryTab.key)
const tag = computed(() => query('tag'))
const following = computed(() => query('mode') === 'following' || query('sort') === 'following' || query('tab') === 'following')
const page = computed(() => Math.min(1000, Math.max(1, Math.floor(Number(query('page')) || 1))))
const { data, loading, error, load, refresh } = useCommunityResource(async () => {
  if (showGallery.value || (following.value && !session.loggedIn)) return null
  return contentApi.discoveryFeed(page.value, tag.value, following.value)
})

const featuredCardPresentation = new Map<string, Pick<IdeaCardItem, 'avatarColor'> & { title?: string; label?: string }>([
  ['jiangshan-map', { avatarColor: '#A8640C' }],
  ['micro-gallery', { avatarColor: '#07C160', title: '微观展厅 · 龙鱼水族箱', label: '展厅' }],
  ['plush-rabbit', { avatarColor: '#D93A44', label: '3D 模型' }],
  ['starry-nightrider', { avatarColor: '#7152D8' }],
  ['little-prince', { avatarColor: '#2F6FDB' }],
  ['saltline', { avatarColor: '#2B2B30' }],
  ['oil-paint', { avatarColor: '#D93A44', title: 'Oil Paint · 实时油画漫步' }],
  ['whale-girl', { avatarColor: '#2F6FDB' }],
])
function discoveryCard(entry: DiscoveryEntry): IdeaCardItem {
  if (entry.type === 'topic') {
    const topic = entry.topic
    return {
      id: 'topic-' + topic.id, to: { name: 'topic', params: { id: topic.id } },
      title: topic.title, description: topic.excerpt, cover: topic.images?.[0],
      label: categoryLabel(topic.category), author: topic.author.nickname, avatar: topic.author.avatar_url, date: topic.created_at, topic,
    }
  }
  if (entry.type === 'pack') {
    const pack = entry.pack
    return {
      id: 'pack-' + pack.id, to: { name: 'pack', params: { id: pack.id } },
      title: pack.title, description: pack.summary, cover: pack.cover_url,
      label: kindLabel(pack.kind), author: pack.author?.nickname, date: pack.created_at,
    }
  }
  if (entry.type === 'scheme') {
    const scheme = entry.scheme
    return {
      id: 'scheme-' + scheme.id, to: { name: 'scheme', params: { id: scheme.id } },
      title: scheme.title, description: scheme.summary, label: '桌面方案',
      author: scheme.author.nickname, date: scheme.created_at,
    }
  }
  const item = entry.item
  const bundledCover = ideaCoverFallback(item.id)
  return {
    ...item,
    ...featuredCardPresentation.get(item.id),
    cover: bundledCover ?? item.cover,
    fallbackCover: bundledCover ? item.cover : undefined,
    to: item.kind === 'gallery' ? item.href : { name: 'idea-work', params: { slug: item.id } },
  }
}
const ideaCards = computed(() => showGallery.value ? [] : (data.value?.entries ?? []).map(discoveryCard))
watch([showGallery, tag, following, page, () => session.user?.uid, () => session.loggedIn], load, { immediate: true })
watch(() => composer.saved, saved => { if (saved && !showGallery.value) void refresh() })

function navigate(values:Record<string,string|undefined>) {
  void router.replace({query:{
    tab: showGallery.value ? galleryTab.key : undefined,
    tag: tag.value || undefined, mode: following.value ? 'following' : undefined, ...values,
  }})
}
function go(value:number) { navigate({page:String(value)}) }
</script>

<template>
  <div class="community-post-feed">
    <button v-if="!showGallery && tag" class="active-topic" type="button" @click="navigate({tag:undefined,page:undefined})"># {{ tag }} ×</button>
    <DiscoverMasonry v-if="ideaCards.length">
      <IdeaCard v-for="card in ideaCards" :key="card.id" :card="card" />
    </DiscoverMasonry>
    <MicroGallery v-if="showGallery" />
    <div v-else-if="following && !session.loggedIn" class="login-prompt">
      <p>登录后查看关注动态。</p><button class="community-button" @click="session.requireLogin()">登录</button>
    </div>
    <template v-else>
      <RequestState :loading="loading" :error="error" @retry="load" />
      <RequestState v-if="data && !ideaCards.length" empty />
      <div v-if="data && (page > 1 || data.has_more)" class="discussion-pager">
        <button class="community-button" :disabled="page <= 1" @click="go(page - 1)">上一页</button>
        <span>第 {{ page }} 页</span>
        <button class="community-button" :disabled="!data.has_more || page >= 1000" @click="go(page + 1)">下一页</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.active-topic{margin:0 12px 8px;padding:6px 10px;border:0;border-radius:14px;background:var(--brand-soft);color:var(--brand);font-size:12px}
.login-prompt{text-align:center;padding:24px}.discussion-pager{display:flex;align-items:center;justify-content:center;gap:12px;padding:16px;font-size:12px}
</style>
