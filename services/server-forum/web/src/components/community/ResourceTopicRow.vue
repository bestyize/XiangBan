<script setup lang="ts">
import { useMeta } from '@/stores/meta'
import { canonicalCategory, categoryHref, categoryLabel } from '@/lib/communityStructure'
import { buttonInk, paletteFor, type AccentId } from '@/lib/accentPalette'
import { useTheme } from '@/lib/theme'
const meta = useMeta()
import { computed, ref, watch } from 'vue'
import type { TopicItem } from '@/api/types'
import { wallpaperRatio, type ArticleLayout } from '@/lib/cardPresentation'
import { timeAgo, compactCount, pinScopeLabel, readLevelBadge } from '@/lib/format'
import { api } from '@/api/forum'
import { useSession } from '@/stores/session'
import AppIcon from '@/components/AppIcon.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import DiscoverGlyph from './DiscoverGlyph.vue'
import { displayDate, webLink } from './contract'
const props = withDefaults(defineProps<{ topic: TopicItem & { images?: string[] }; mode?: 'topic'|'media'|'open'|'help'|'discussion'; layout?: ArticleLayout; showCategory?: boolean; noteCover?: boolean }>(), { mode:'topic', layout:'reading', showCategory:false })
const emit = defineEmits<{selectTag:[tag:string]}>()
const session = useSession()
const { resolved } = useTheme()
const liked = ref(false), likeCount = ref(0), liking = ref(false), likeError = ref('')
watch(() => props.topic, topic => { liked.value = !!topic.liked; likeCount.value = topic.like_count; likeError.value = '' }, {immediate:true})
async function toggleLike() {
  if (liking.value || !session.requireLogin()) return
  const id = props.topic.id
  liking.value = true; likeError.value = ''
  try {
    const result = await api.likeTopic(id,!liked.value)
    if (props.topic.id === id) { liked.value = result.liked; likeCount.value = result.like_count }
  } catch { if (props.topic.id === id) likeError.value = '点赞失败，请重试' }
  finally { liking.value = false }
}
const broken = ref<string[]>([])
const ratio=ref(16/9)
watch(() => props.topic.id, () => { broken.value = []; ratio.value=16/9 })
const image = computed(() => (props.topic.images || []).map(webLink).find((v): v is string => !!v && !broken.value.includes(v)))
const discussionTag = computed(() => props.topic.tags?.find(tag => tag.trim() && tag !== props.topic.category.name))
const discussionTitle = computed(() => props.topic.title.trim() || '未命名讨论')
const discussionAccents = new Map<string, AccentId>([
  ['design', 'purple'], ['learn', 'green'], ['casual-chat', 'red'], ['casual-help', 'blue'], ['site', 'blue'],
])
const discussionColors = computed(() => {
  if (props.mode !== 'discussion') return undefined
  const category = canonicalCategory(props.topic.category.slug)
  const accent = discussionAccents.get(category) ?? (category === 'discuss' ? 'amber' : undefined)
  if (!accent) return undefined
  const palette = paletteFor(accent, resolved.value === 'dark')
  return {
    '--discussion-badge-bg': palette.soft,
    '--discussion-badge-ink': palette.ink,
    '--discussion-avatar-bg': palette.btn,
    '--discussion-avatar-ink': buttonInk(palette.btn),
  }
})
const presentation = computed(() => props.topic.help || props.mode === 'help' ? 'reading' : props.layout)
const visual=computed(()=>presentation.value==='visual' || presentation.value==='masonry')
const coverStats=computed(()=>!!image.value && presentation.value!=='plain')
const showFooter=computed(()=>!coverStats.value || props.topic.like_count>0 || (!visual.value && props.topic.reply_count>0))
function loaded(event:Event) { const img=event.target as HTMLImageElement; ratio.value=wallpaperRatio(img.naturalWidth,img.naturalHeight,2/3) }
const status = computed(() => { const h=props.topic.help; if(!h) return ''; if(h.status==='solved') return '已采纳'; if(h.status==='closed') return '已关闭'; return h.status==='open' && new Date(h.expires_at).getTime()>Date.now() ? '进行中' : '已到期' })
</script>
<template>
  <article v-if="mode === 'discussion'" class="discussion-card" :style="discussionColors">
    <div class="discussion-card-body">
      <div class="discussion-card-main">
        <h2 class="discussion-card-title">
          <RouterLink :to="`/t/${topic.id}`" :title="discussionTitle">{{ discussionTitle }}</RouterLink>
        </h2>
        <div class="discussion-desktop-meta">
          <button v-if="topic.category.slug === 'discuss' && discussionTag" type="button" class="discussion-desktop-tag" @click="emit('selectTag', discussionTag)"># {{ discussionTag }}</button>
          <RouterLink v-else class="discussion-desktop-tag" :to="categoryHref(topic.category, meta.categories)"># {{ categoryLabel(topic.category) }}</RouterLink>
          <span>{{ topic.author.nickname }} · <time :datetime="topic.created_at">{{ timeAgo(topic.created_at) }}</time></span>
        </div>
        <p v-if="topic.excerpt && topic.excerpt !== discussionTitle" class="discussion-card-excerpt">{{ topic.excerpt }}</p>
      </div>
      <div v-if="image" class="discussion-card-cover" aria-hidden="true">
        <img :src="image" alt="" loading="lazy" decoding="async" @error="broken.push(image!)">
      </div>
    </div>
    <RouterLink class="discussion-desktop-replies" :to="`/t/${topic.id}#replies`" :title="`${topic.reply_count} 条回复`" :aria-label="`${topic.reply_count} 条回复`">
      {{ compactCount(topic.reply_count) }}
    </RouterLink>
    <footer class="discussion-card-footer">
      <div class="discussion-card-byline">
        <RouterLink class="discussion-card-category" :to="categoryHref(topic.category, meta.categories)"
          :title="categoryLabel(topic.category)">{{ categoryLabel(topic.category) }}</RouterLink>
        <button v-if="discussionTag" class="discussion-card-tag" type="button" :title="`# ${discussionTag}`"
          @click="emit('selectTag', discussionTag)"># {{ discussionTag }}</button>
        <span class="discussion-card-identity">
          <RouterLink :to="`/u/${topic.author.uid}`" class="discussion-card-author">
            <UserAvatar class="discussion-card-avatar" :name="topic.author.nickname" :src="topic.author.avatar_url" :size="20" />
            <span>{{ topic.author.nickname }}</span>
          </RouterLink>
          <template v-if="topic.created_at">
            <span aria-hidden="true">·</span><time :datetime="topic.created_at">{{ timeAgo(topic.created_at) }}</time>
          </template>
        </span>
      </div>
      <div class="discussion-card-actions">
        <RouterLink class="discussion-card-replies" :to="`/t/${topic.id}#replies`" :aria-label="`${topic.reply_count} 条回复`">
          <DiscoverGlyph name="comment" :size="14" />{{ compactCount(topic.reply_count) }}
        </RouterLink>
        <button class="discussion-card-like" type="button" :aria-pressed="liked" :disabled="liking"
          :aria-label="`${liked ? '取消点赞' : '点赞'}，${likeCount} 个赞`" @click="toggleLike">
          <AppIcon name="heart" :size="14" /><span v-if="likeCount">{{ compactCount(likeCount) }}</span>
        </button>
      </div>
    </footer>
    <p v-if="likeError" class="discussion-card-error" role="alert">{{ likeError }}</p>
  </article>
  <article v-else class="topic-card" :class="[mode, `layout-${presentation}`, {'has-cover':image && presentation !== 'plain', 'visual-card':visual}]" :style="{'--cover-ratio': ratio}">
    <span v-if="mode === 'help' && !topic.help" class="flag guide">站方指南</span>
    <div v-if="topic.help" class="help-line"><span class="bounty">{{ topic.help.bounty ? `悬赏 ${topic.help.bounty} 分` : '无悬赏' }}</span><span class="status" :class="topic.help.status">{{ status }}</span><span v-if="status === '进行中'" class="expires">截止 {{ displayDate(topic.help.expires_at) }}</span></div>
    <div v-if="noteCover && !image" class="note-title" :class="`tone-${topic.id % 3}`" aria-hidden="true"><small>{{ categoryLabel(topic.category) }}</small><strong>{{ topic.title || topic.excerpt || '社区分享' }}</strong></div>
    <div class="topic-main">
      <div class="topic-content">
        <h3><span v-if="topic.pinned" class="flag">{{ pinScopeLabel(topic.pin_scope) }}</span><span v-if="topic.featured" class="flag">精选</span><span v-if="topic.min_read_level > 0" class="flag">{{ readLevelBadge(topic.min_read_level) }}</span><RouterLink :to="`/t/${topic.id}`">{{ topic.title || topic.excerpt || '社区分享' }}</RouterLink></h3>
        <p v-if="topic.excerpt && (!visual || !image) && topic.excerpt !== topic.title" class="excerpt">{{ topic.excerpt }}</p>
        <div v-if="showCategory || mode === 'media' || mode === 'open'" class="secondary"><RouterLink v-if="showCategory" :to="categoryHref(topic.category,meta.categories)" class="tag">{{ categoryLabel(topic.category) }}</RouterLink><span v-else class="tag">{{ topic.tags?.[0] || categoryLabel(topic.category) }}</span></div>
        <button v-if="noteCover && topic.tags?.[0]" type="button" class="topic-tag" @click="emit('selectTag', topic.tags[0])"># {{ topic.tags[0] }}</button>
      </div>
      <RouterLink v-if="image && presentation !== 'plain'" :to="`/t/${topic.id}`" class="cover" tabindex="-1" aria-hidden="true"><img :src="image" alt="" loading="lazy" decoding="async" @load="loaded" @error="broken.push(image!)"><span class="cover-stats"><span><DiscoverGlyph name="eye" :size="14" />{{ compactCount(topic.view_count) }}</span><span><DiscoverGlyph name="comment" :size="14" />{{ compactCount(topic.reply_count) }}</span></span></RouterLink>
    </div>
    <span v-if="coverStats" class="sr-only">{{ topic.view_count }} 次浏览，{{ topic.reply_count }} {{ topic.help ? '个回答' : '条回复' }}</span>
    <div class="meta" :class="{'last-line':!showFooter}"><RouterLink :to="`/u/${topic.author.uid}`" class="author"><UserAvatar :name="topic.author.nickname" :src="topic.author.avatar_url" :size="18" /><span>{{ topic.author.nickname }}</span></RouterLink><span v-if="topic.locked">已锁定</span><button v-if="noteCover" class="note-like" type="button" :aria-pressed="liked" :aria-label="liked ? '取消点赞' : '点赞'" :disabled="liking" @click="toggleLike">{{ liked ? '♥' : '♡' }} {{ likeCount }}</button><time v-else :datetime="topic.created_at">{{ timeAgo(topic.created_at) }}</time></div>
    <p v-if="likeError" class="note-like-error" role="alert">{{ likeError }}</p>
    <div v-if="showFooter && !noteCover" class="counts"><span v-if="!coverStats && topic.view_count">{{ compactCount(topic.view_count) }} 浏览</span><span v-if="topic.like_count">{{ compactCount(topic.like_count) }} 赞</span><RouterLink v-if="!coverStats" :to="`/t/${topic.id}`">{{ compactCount(topic.reply_count) }} {{ topic.help ? '回答' : '回复' }}</RouterLink><span v-if="topic.reply_count && !visual" class="last-reply">{{ timeAgo(topic.last_reply_at) }}回复</span></div>
  </article>
</template>
<style scoped>
.discussion-card {
  position: relative;
  display: grid;
  gap: 10px;
  min-width: 0;
  padding: 15px 18px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  box-shadow: var(--shadow-card, var(--shadow));
}
.discussion-card:hover .discussion-card-title a { color: var(--brand); }
.discussion-desktop-meta, .discussion-desktop-replies { display: none; }
@media (width >= 860px) {
  article.discussion-card {
    display: flex; align-items: center; gap: 14px; padding: 14px 18px;
    border: 0; border-bottom: 1px solid var(--line); border-radius: 0; box-shadow: none;
  }
  article.discussion-card:hover { background: var(--surface-2); }
  .discussion-card-body { display: contents !important; }
  .discussion-card-main .discussion-card-title { font-size: 14.5px; font-weight: 600; }
  .discussion-card-excerpt, .discussion-card-footer, .discussion-card-error { display: none !important; }
  .discussion-desktop-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; color: var(--ink-3); font-size: 12px; line-height: 1.5; }
  .discussion-desktop-tag {
    position: relative; z-index: 1; display: inline-flex; align-items: center; padding: 1.5px 8px; border: 0; border-radius: 6px;
    background: var(--surface-2); color: var(--ink-2); font-size: 11.5px; font-weight: 500;
  }
  .discussion-desktop-tag:hover { color: var(--brand); }
  div.discussion-card-cover { width: 64px; height: 44px; border-radius: 8px; }
  .discussion-desktop-replies {
    position: relative; z-index: 1; display: inline-flex; align-items: center; justify-content: center; flex: none; min-width: 34px; height: 25px; padding: 0 9px;
    border-radius: 999px; background: var(--surface-2); color: var(--ink-2); font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums;
  }
  .discussion-desktop-replies:hover { color: var(--brand); }
}
.discussion-card-body {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  min-width: 0;
}
.discussion-card-main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 7px;
}
.discussion-card-cover {
  flex: none;
  width: 96px;
  height: 112px;
  border-radius: 6px;
  overflow: hidden;
  border: 1px solid var(--line);
  background: var(--surface-2);
}
.discussion-card-cover img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.discussion-card-category, .discussion-card-tag {
  position: relative;
  z-index: 1;
  flex: none;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  color: var(--ink-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.discussion-card-category { padding: 2px 8px; border-radius: 999px; background: var(--discussion-badge-bg, var(--surface-2)); color: var(--discussion-badge-ink, var(--ink-2)); font-size: 11px; font-weight: 600; }
.discussion-card-tag { max-width: 128px; padding: 2px 0; border: 0; background: none; font: inherit; }
.discussion-card-title {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
  line-height: 1.45;
  overflow-wrap: anywhere;
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.discussion-card-title a::after { position: absolute; inset: 0; content: ''; }
.discussion-card-excerpt {
  display: -webkit-box;
  overflow: hidden;
  margin: 0;
  color: var(--ink-2);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.discussion-card-footer, .discussion-card-byline, .discussion-card-identity, .discussion-card-author, .discussion-card-actions {
  display: flex;
  align-items: center;
}
.discussion-card-footer { justify-content: space-between; flex-wrap: nowrap; gap: 8px; min-width: 0; color: var(--ink-3); font-size: 12px; }
.discussion-card-byline { flex: 1; flex-wrap: nowrap; gap: 8px; min-width: 0; overflow: hidden; }
.discussion-card-identity { flex: 0 1 auto; gap: 5px; min-width: 0; overflow: hidden; white-space: nowrap; }
.discussion-card-author { gap: 5px; min-width: 0; overflow: hidden; }
.discussion-card-avatar { --surface-2: var(--discussion-avatar-bg, var(--brand-fill)); --ink-2: var(--discussion-avatar-ink, var(--brand-ink)); --line: transparent; }
.discussion-card-author > span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.discussion-card-byline time { flex: none; white-space: nowrap; }
.discussion-card-actions { flex: none; gap: 4px; font-variant-numeric: tabular-nums; }
.discussion-card-author, .discussion-card-actions > * { position: relative; z-index: 1; }
.discussion-card-actions > * {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 25px;
  min-height: 24px;
  gap: 4px;
  padding: 3px 6px;
  border: 0;
  border-radius: 999px;
  background: none;
  color: inherit;
  font: inherit;
}
.discussion-card-actions svg { flex: none; }
.discussion-card-like[aria-pressed="true"] { color: var(--brand); }
.discussion-card-like[aria-pressed="true"] svg { fill: currentColor; }
.discussion-card :is(.discussion-card-author, .discussion-card-category, .discussion-card-tag, .discussion-card-actions > *):hover { color: var(--brand); }
.discussion-card-error { margin: 4px 0 0; color: var(--danger); font-size: 12px; }
@media (width < 860px) {
  .discussion-card { padding: 12px 13px; gap: 9px; }
  .discussion-card-body { gap: 12px; }
  .discussion-card-cover { width: 74px; height: 92px; border-radius: 6px; }
  .discussion-card-title { font-size: 14.5px; }
  .discussion-card-category { padding: 1.5px 6px; font-size: 10px; line-height: 1.35; }
}
@media (width < 640px) {
  .discussion-card-tag { max-width: 23%; font-size: 11px; }
}
@media (pointer: coarse) {
  .discussion-card-actions > * { min-width: 44px; min-height: 44px; }
  .discussion-card-category, .discussion-card-tag { line-height: 24px; }
}
.topic-card{position:relative;display:flex;flex-direction:column;padding:16px;background:var(--surface);border:1px solid var(--line);border-radius:12px;min-width:0;transition:border-color .15s}.topic-card:hover{border-color:var(--line-strong)}.topic-main{display:flex;align-items:flex-start;gap:16px;min-width:0}.topic-content{flex:1;min-width:0}h3{font-size:14px;line-height:1.6;font-weight:400;margin:0;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:var(--title-lines,2);-webkit-box-orient:vertical;overflow:hidden}h3 a::after{content:'';position:absolute;inset:0}h3 a:hover{color:var(--brand)}.flag{display:inline-block;font-size:12px;color:var(--brand);margin-right:6px}.guide{margin-bottom:8px}.cover{width:112px;aspect-ratio:16/9;flex:none;overflow:hidden;border-radius:8px;background:var(--surface-2)}.cover img{width:100%;height:100%;object-fit:cover;display:block}.excerpt{font-size:13px;color:var(--ink-2);line-height:1.7;margin:7px 0 0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}.meta,.secondary,.help-line,.counts{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--ink-3);min-width:0}.meta,.secondary,.counts{position:relative;z-index:1;pointer-events:none}.meta a,.secondary a,.counts a{pointer-events:auto}.meta{margin-top:12px;justify-content:space-between;flex-wrap:wrap}.author{display:flex;align-items:center;gap:6px;min-width:0;max-width:100%}.author>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.meta time{white-space:nowrap}.secondary{margin-top:8px}.tag,.status{background:var(--surface-2);padding:2px 7px;border-radius:5px}.help-line{margin-bottom:10px;flex-wrap:wrap}.bounty{color:var(--brand);font-weight:600}.status.open{color:var(--brand)}.status.solved{color:var(--ink-2)}.expires{margin-left:auto}.counts{margin-top:8px;flex-wrap:wrap;gap:4px 12px}.last-reply{margin-left:auto}
.visual-card{padding:0;overflow:hidden;height:100%}.visual-card .topic-main{flex-direction:column-reverse;gap:0}.visual-card .cover{width:100%;aspect-ratio:16/9;border-radius:0}.visual-card .topic-content{width:100%;box-sizing:border-box;padding:12px 14px 0}.visual-card h3{font-size:14px;line-height:1.6;font-weight:400;-webkit-line-clamp:var(--title-lines,2)}.visual-card .meta{margin-top:auto;padding:12px 14px 0;align-items:flex-start;gap:6px}.visual-card .meta time{font-size:12px}.visual-card .counts{padding:0 14px 14px;font-size:12px;gap:4px 8px}.visual-card .last-reply{display:none}.layout-plain .excerpt{color:var(--ink-3)}
@media(max-width:480px){.topic-card:not(.visual-card){padding:14px}.cover{width:96px}.topic-main{gap:12px}.visual-card .topic-content{padding:10px 10px 0}.visual-card h3{font-size:14px}.visual-card .meta{padding:10px 10px 0}.visual-card .counts{padding:0 10px 12px}.visual-card .meta time{width:100%}}
.layout-masonry{height:auto}.layout-masonry .cover{aspect-ratio:var(--cover-ratio,1.77778)}.layout-masonry h3{min-height:0;-webkit-line-clamp:var(--title-lines,2)}
.cover{position:relative}.cover-stats{position:absolute;inset:auto 0 0;display:flex;flex-wrap:wrap;align-items:center;gap:2px 8px;padding:12px 8px 5px;background:linear-gradient(transparent,rgba(0,0,0,.72));color:#fff;font-size:12px;font-weight:400;line-height:1.3;font-variant-numeric:tabular-nums;text-shadow:0 1px 2px #0008}.cover-stats>span{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}.cover-stats svg{flex:none}.visual-card .cover-stats{padding:22px 10px 8px;gap:4px 12px}.visual-card .meta.last-line{padding-bottom:14px}.topic-card:not(.visual-card) .cover-stats{padding:10px 4px 4px;gap:2px 6px}.topic-card:not(.visual-card) .cover-stats svg{width:12px;height:12px}
.note-title{background:#f2e6d7;color:#594437;padding:12px;min-height:112px;display:grid;align-content:center;gap:6px}.note-title.tone-1{background:#f4e0df;color:#703d42}.note-title.tone-2{background:#e8ecdf;color:#45543e}.note-title strong{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;overflow-wrap:anywhere}.topic-tag{position:relative;z-index:1;border:0;background:none;color:var(--brand);padding:5px 0;font-size:12px;overflow-wrap:anywhere}
.note-like{pointer-events:auto;border:0;background:none;font:inherit;color:var(--ink-3);padding:4px 0}.note-like[aria-pressed=true]{color:var(--brand)}.note-like-error{font-size:11px;color:var(--brand);padding:0 10px}.visual-card .meta:has(.note-like){padding-bottom:9px}
</style>
