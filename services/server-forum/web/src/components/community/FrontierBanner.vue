<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { NewsItem } from '@/api/discover'
import AppIcon from '@/components/AppIcon.vue'
import { carouselIndex, carouselRole, swipeStep } from '@/lib/frontierCarousel'
import { displayDate, webLink } from './contract'
import DiscoverGlyph from './DiscoverGlyph.vue'

const props = defineProps<{ items: readonly NewsItem[] }>()
const active = ref(0), paused = ref(false), hovered = ref(false), focused = ref(false), reduced = ref(false)
const broken = ref(new Set<string>())
const behind = ref<number[]>([])
const roles = computed(() => props.items.map((_, index) => carouselRole(index, active.value, props.items.length)))
const counter = computed(() => `${String(active.value + 1).padStart(2, '0')} / ${String(props.items.length).padStart(2, '0')}`)
let timer: ReturnType<typeof setInterval> | undefined
let media: MediaQueryList | undefined
let startX = 0, startY = 0

watch(() => props.items.map(item => item.key), (keys, old) => {
  const index = keys.indexOf(old?.[active.value] ?? '')
  active.value = Math.max(0, index)
  behind.value = []
})

function select(index: number, manual = true) {
  if (manual) paused.value = true
  if (index === active.value) return
  behind.value = reduced.value ? [] : roles.value.flatMap((role, itemIndex) => {
    const next = carouselRole(itemIndex, index, props.items.length)
    const wraps = (role === 'prev' && next === 'next') || (role === 'next' && next === 'prev')
    return wraps ? [itemIndex] : []
  })
  active.value = index
}
function move(step: number, manual = true) {
  select(carouselIndex(active.value, step, props.items.length), manual)
}

function activate(event: MouseEvent, index: number, navigate: (event: MouseEvent) => void) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  if (index === active.value) navigate(event)
  else {
    event.preventDefault()
    select(index)
  }
}

function touchStart(event: TouchEvent) {
  startX = event.touches[0]?.clientX ?? 0
  startY = event.touches[0]?.clientY ?? 0
}
function touchEnd(event: TouchEvent) {
  const touch = event.changedTouches[0]
  if (!touch) return
  const step = swipeStep(touch.clientX - startX, touch.clientY - startY)
  if (step) {
    event.preventDefault()
    move(step)
  }
}
function focusOut(event: FocusEvent) {
  focused.value = (event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)
}
function preference(event: MediaQueryListEvent) {
  reduced.value = event.matches
  if (event.matches) behind.value = []
}
function caption(text: string | undefined, limit: number) {
  const characters = Array.from(text?.trim() ?? '')
  return characters.length > limit ? characters.slice(0, limit - 1).join('') + '…' : characters.join('')
}
function articleDate(item: NewsItem) {
  return displayDate(item.source_published_at || item.published_at).replace(/^\d{4}\//, '').replace('/', '-')
}
onMounted(() => {
  media = window.matchMedia('(prefers-reduced-motion: reduce)')
  reduced.value = media.matches
  media.addEventListener('change', preference)
  timer = setInterval(() => {
    if (!paused.value && !hovered.value && !focused.value && !reduced.value && !document.hidden && props.items.length > 1) {
      move(1, false)
    }
  }, 6000)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  media?.removeEventListener('change', preference)
})
</script>

<template>
  <section class="frontier-stage" aria-label="前沿精选轮播" aria-roledescription="轮播"
    @pointerenter="hovered = true" @pointerleave="hovered = false" @focusin="focused = true" @focusout="focusOut"
    @keydown.left.prevent="move(-1)" @keydown.right.prevent="move(1)">
    <header class="frontier-head">
      <div class="frontier-head-left">
        <h2>前沿</h2>
        <span class="frontier-counter" aria-live="off">{{ counter }}</span>
      </div>
      <div v-if="items.length > 1" class="frontier-controls">
        <div class="frontier-dots" role="group" aria-label="切换前沿焦点">
          <button v-for="(item, index) in items" :key="item.key" type="button" :aria-label="`第 ${index + 1} 条：${item.title}`"
            :aria-current="index === active ? 'true' : undefined" @click="select(index)"><span /></button>
        </div>
        <div class="frontier-arrows">
          <button type="button" aria-label="上一条前沿" @click="move(-1)"><AppIcon name="chevron-left" :size="14" /></button>
          <button type="button" aria-label="下一条前沿" @click="move(1)"><AppIcon name="chevron-right" :size="14" /></button>
        </div>
      </div>
    </header>
    <div class="frontier-track" @touchstart.passive="touchStart" @touchend="touchEnd">
      <RouterLink v-for="(item, index) in items" :key="item.key" :to="`/frontier/${encodeURIComponent(item.key)}`" custom v-slot="{ href, navigate }">
        <a :href="href" class="frontier-card" :class="[`is-${roles[index]}`, { 'is-behind-swap': behind.includes(index) }]"
          :aria-label="index === active ? item.title : `切换到第 ${index + 1} 条：${item.title}`" :title="item.title"
          :aria-hidden="roles[index] === 'hidden' ? 'true' : undefined" :tabindex="roles[index] === 'hidden' ? -1 : undefined"
          @click="activate($event, index, navigate)" @transitionend.self="event => { if (event.propertyName === 'left') behind = behind.filter(item => item !== index) }">
          <img v-if="webLink(item.cover_url) && !broken.has(item.key)" :src="webLink(item.cover_url)" alt=""
            :loading="roles[index] === 'hidden' ? 'lazy' : 'eager'" decoding="async" draggable="false" @error="broken.add(item.key)" />
          <DiscoverGlyph v-else class="frontier-fallback" name="news" :size="40" />
          <div class="frontier-scrim" />
          <div class="frontier-main">
            <div class="frontier-top">
              <span v-if="item.source" class="frontier-pill"><i />{{ item.source }}<template v-if="item.sample"> · 示例</template></span>
              <time v-if="articleDate(item)" class="frontier-pill" :datetime="item.source_published_at || item.published_at">{{ articleDate(item) }}</time>
            </div>
            <div>
              <h3>{{ caption(item.title, 26) }}</h3>
              <div class="frontier-foot">
                <p>{{ caption(item.summary, 30) }}</p>
                <span class="frontier-read">查看专题 <AppIcon name="chevron-right" :size="12" /></span>
              </div>
            </div>
          </div>
          <div class="frontier-side">
            <span v-if="item.source">{{ item.source }}</span>
            <h3>{{ caption(item.title, 18) }}</h3>
          </div>
        </a>
      </RouterLink>
    </div>
  </section>
</template>

<style scoped>
.frontier-stage { min-width: 0; }
.frontier-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.frontier-head-left, .frontier-controls { display: flex; align-items: center; gap: 8px; }
.frontier-head h2 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: -.02em; }
.frontier-counter { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border: 1px solid var(--line); border-radius: 999px; background: var(--surface-2); color: var(--ink-3); font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; }
.frontier-controls { gap: 10px; }
.frontier-dots, .frontier-arrows { display: flex; align-items: center; gap: 5px; }
.frontier-dots button { display: grid; place-items: center; min-height: 28px; padding: 0; border: 0; border-radius: 999px; background: none; }
.frontier-dots button span { width: 7px; height: 7px; border-radius: 999px; background: var(--line-strong); transition: width .24s ease, background-color .24s ease; }
.frontier-dots button[aria-current] span { width: 22px; background: var(--brand); }
.frontier-arrows { gap: 6px; }
.frontier-arrows button { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 1px solid var(--line); border-radius: 999px; background: var(--surface); }
.frontier-arrows button:hover { border-color: var(--brand); background: var(--surface-2); color: var(--brand); }
.frontier-track { position: relative; width: 100%; height: 292px; touch-action: pan-y; }
.frontier-card {
  position: absolute; left: 50%; top: 32px; width: 42%; height: 210px;
  overflow: hidden; border: 0; border-radius: 16px; background: #141923; color: #fff;
  transform: translateX(-50%); user-select: none;
  transition: left .48s cubic-bezier(.22, 1, .36, 1), top .48s cubic-bezier(.22, 1, .36, 1),
    width .48s cubic-bezier(.22, 1, .36, 1), height .48s cubic-bezier(.22, 1, .36, 1),
    transform .48s cubic-bezier(.22, 1, .36, 1), opacity .36s ease, box-shadow .42s ease, filter .32s ease;
}
.frontier-card:focus-visible { outline: 2px solid var(--brand); outline-offset: -3px; }
.frontier-card.is-center { top: 2px; width: 58%; height: 270px; z-index: 4; box-shadow: 0 12px 26px rgb(15 23 42 / 16%), 0 3px 8px rgb(15 23 42 / 6%); }
@media (width >= 860px) {
  :global([data-theme="dark"]) .frontier-card.is-center { box-shadow: 0 14px 28px rgb(0 0 0 / 44%); }
}
.frontier-card.is-prev, .frontier-card.is-next { top: 27px; width: 46%; height: 220px; transform: none; z-index: 2; opacity: .94; filter: saturate(.86) brightness(.86); box-shadow: 0 8px 20px rgb(15 23 42 / 10%); }
.frontier-card.is-prev { left: 0; }
.frontier-card.is-next { left: 54%; }
.frontier-card:is(.is-prev, .is-next):hover { z-index: 3; opacity: 1; filter: saturate(1) brightness(.96); transform: translateY(-3px); }
.frontier-card.is-behind-swap { z-index: 1; opacity: .65; }
.frontier-card.is-hidden { opacity: 0; pointer-events: none; }
.frontier-card img { display: block; width: 100%; height: 100%; object-fit: cover; transition: transform .45s cubic-bezier(.22, 1, .36, 1); }
.frontier-card.is-center:hover img { transform: scale(1.03); }
.frontier-fallback { position: absolute; inset: 0; margin: auto; color: #e5e7eb; }
.frontier-scrim { position: absolute; inset: 0; background: linear-gradient(180deg, rgb(10 14 22 / 0%) 74%, rgb(10 14 22 / 42%) 86%, rgb(10 14 22 / 82%) 100%); pointer-events: none; }
.frontier-card:is(.is-prev, .is-next) .frontier-scrim { background: linear-gradient(180deg, rgb(10 14 22 / 0%) 68%, rgb(10 14 22 / 48%) 84%, rgb(10 14 22 / 82%) 100%); }
.frontier-main { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: space-between; padding: 13px 16px 14px; pointer-events: none; }
.frontier-card:not(.is-center) .frontier-main, .frontier-card:not(:is(.is-prev, .is-next)) .frontier-side { visibility: hidden; }
.frontier-top, .frontier-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.frontier-top time { margin-left: auto; }
.frontier-pill { display: inline-flex; align-items: center; gap: 6px; max-width: 70%; height: 24px; padding: 0 10px; border: 1px solid rgb(255 255 255 / 16%); border-radius: 999px; background: rgb(12 16 24 / 62%); backdrop-filter: blur(8px); color: #fff; font-size: 11.5px; font-weight: 600; overflow: hidden; white-space: nowrap; }
.frontier-pill i { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--brand-fill); }
.frontier-main h3, .frontier-side h3, .frontier-foot p { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.frontier-main h3 { margin-bottom: 5px; font-size: 16px; font-weight: 700; line-height: 1.35; text-shadow: 0 1px 6px rgb(0 0 0 / 55%); }
.frontier-foot p { flex: 1; min-width: 0; color: rgb(255 255 255 / 84%); font-size: 12px; line-height: 1.4; text-shadow: 0 1px 4px rgb(0 0 0 / 45%); }
.frontier-read { display: inline-flex; align-items: center; gap: 4px; flex: none; padding: 3px 9px; border: 1px solid rgb(255 255 255 / 18%); border-radius: 999px; background: rgb(255 255 255 / 14%); font-size: 11.5px; font-weight: 600; }
.frontier-card.is-center:hover .frontier-read { background: var(--brand-fill); color: var(--brand-ink); }
.frontier-side { position: absolute; bottom: 14px; min-width: 0; pointer-events: none; }
.frontier-card.is-prev .frontier-side { left: 14px; right: 56%; }
.frontier-card.is-next .frontier-side { left: 56%; right: 14px; text-align: right; }
.frontier-side span { display: inline-block; max-width: 100%; margin-bottom: 5px; padding: 2px 7px; overflow: hidden; border: 1px solid rgb(255 255 255 / 14%); border-radius: 999px; background: rgb(12 16 24 / 64%); font-size: 10.5px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.frontier-side h3 { font-size: 12px; font-weight: 650; line-height: 1.4; }

@media (width < 860px) {
  .frontier-stage { padding: 12px 12px 14px; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); box-shadow: var(--shadow-card); }
  .frontier-head h2 { font-size: 16px; line-height: 1.5; }
  .frontier-dots button { min-height: 24px; }
  .frontier-track { height: 208px; }
  .frontier-arrows, .frontier-read, .frontier-card:not(.is-center) { display: none; }
  .frontier-card.is-center { inset: 0; width: 100%; height: 100%; border-radius: 12px; transform: none; box-shadow: none; transition: none; }
  .frontier-main { padding: 12px 13px; }
  .frontier-main h3 { margin-bottom: 4px; font-size: 14.5px; }
}
</style>
