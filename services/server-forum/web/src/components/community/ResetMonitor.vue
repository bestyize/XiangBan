<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { discoverApi } from '@/api/discover'
import { groupResetEvents, resetDate, resetElapsed, resetEventDate, resetFilterFill, resetPlatforms, type ResetEvent, type ResetEventType, type ResetPlatformId, type ResetSnapshot, type ResetStatus } from '@/lib/resetMonitor'
import { useTheme } from '@/lib/theme'
import DiscoverGlyph from './DiscoverGlyph.vue'
import RequestState from './RequestState.vue'

const types = [
  { id: 'all', label: '全部类型' }, { id: 'global', label: '全局重置' },
  { id: 'banked', label: '重置卡' }, { id: 'policy', label: '政策调整' },
] as const
const eventLabels = { global: '全局重置', banked: '重置卡', policy: '政策调整' }
const eventTones = { global: 'recent', banked: 'compensation', policy: 'unknown' }
const statusLabels: Record<ResetStatus, string> = {
  recent: '近期已重置', stable: '冷却平稳', compensation: '含补偿卡', unknown: '暂无记录',
}
const historyNames = { chatgpt: 'ChatGPT / Codex', antigravity: '反重力', claude: 'Claude' }
const inspectorNames = { ...historyNames, antigravity: '反重力 Antigravity' }
const { accent, resolved } = useTheme()
const filterFill = computed(() => resetFilterFill(accent.value, resolved.value === 'dark'))
const days = Array.from({ length: 30 }, (_, day) => day)
const mobile = ref(false)
const snapshot = ref<ResetSnapshot>()
const initialLoading = ref(true)
const error = ref('')
const platformFilter = ref<ResetPlatformId | 'all'>('all')
const typeFilter = ref<ResetEventType | 'all'>('all')
const activePlatform = computed(() => resetPlatforms.find(platform => platform.id === platformFilter.value))
const selectedCellEventId = ref('')
const expandedRow = ref('')
const events = computed(() => [...(snapshot.value?.events ?? [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)))
const tracks = computed(() => groupResetEvents(events.value))
const history = computed(() => events.value.filter(event =>
  (platformFilter.value === 'all' || platformFilter.value === event.platform) &&
  (typeFilter.value === 'all' || typeFilter.value === event.type)))
const visibleTimelineEvents = computed(() => events.value.filter(event => event.day_index != null && event.day_index >= (mobile.value ? 15 : 0) && event.day_index < 30))
const selectedEvent = computed(() => visibleTimelineEvents.value.find(event => event.id === selectedCellEventId.value) ?? visibleTimelineEvents.value[0])
const cards = computed(() => resetPlatforms.map(platform => ({
  ...platform,
  data: snapshot.value?.platforms.find(item => item.id === platform.id),
  logoStyle: { '--platform-color': platform.color, '--platform-logo': `url('${import.meta.env.BASE_URL}vendor-logos/${platform.logo}')` },
  cells: days.map(day => {
    const cellEvents = tracks.value.get(platform.id)?.get(day) ?? []
    return { day, events: cellEvents, label: cellEvents.map(event => event.title).join('、') }
  }),
})))
const hasReports = computed(() => !!events.value.length || !!snapshot.value?.platforms.some(item => item.status !== 'unknown' || item.last_global_reset_at))
const dataLabel = computed(() => snapshot.value?.sample ? '示例数据' : hasReports.value ? '已发布' : '暂无数据')

let timer: ReturnType<typeof setInterval>
let pending: AbortController | undefined
let media: MediaQueryList
function syncMobile() { mobile.value = media.matches }
async function refresh() {
  if (pending) return
  const controller = new AbortController()
  pending = controller
  try {
    const latest = await discoverApi.resetMonitor(controller.signal)
    if (!controller.signal.aborted) {
      snapshot.value = latest
      error.value = ''
    }
  } catch {
    if (!controller.signal.aborted) error.value = '重置监控暂时无法更新，请重试。'
  } finally {
    if (!controller.signal.aborted) initialLoading.value = false
    pending = undefined
  }
}
onMounted(() => {
  media = window.matchMedia('(width < 860px)')
  syncMobile()
  media.addEventListener('change', syncMobile)
  void refresh()
  timer = setInterval(refresh, 60_000)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  pending?.abort()
  media?.removeEventListener('change', syncMobile)
})

function togglePlatform(platform: ResetPlatformId) {
  platformFilter.value = platformFilter.value === platform ? 'all' : platform
}
function isSelectedCell(cell: ResetEvent[]) { return cell.some(event => event.id === selectedEvent.value?.id) }
function selectCell(cell: ResetEvent[]) {
  const current = cell.findIndex(event => event.id === selectedCellEventId.value)
  selectedCellEventId.value = cell[(current + 1) % cell.length].id
}
</script>

<template>
  <div class="reset-monitor" :style="{ '--reset-filter-fill': filterFill }">
    <RequestState :loading="initialLoading" :error="error" @retry="refresh" />
    <template v-if="snapshot">
      <section class="reset-radar-grid reset-desktop" aria-label="御三家最新重置状态">
        <button v-for="card in cards" :key="card.id" type="button" class="reset-radar-card" :aria-pressed="platformFilter === card.id" @click="togglePlatform(card.id)">
          <span class="reset-radar-top">
            <span class="reset-platform-ident">
              <span class="reset-platform-badge" :style="card.logoStyle" aria-hidden="true"><i /></span>
              <span class="reset-platform-meta"><strong :title="card.name">{{ card.name }}</strong><span v-if="card.data?.source" :title="card.data.source">{{ card.data.source }}</span></span>
            </span>
            <span class="reset-chip" :data-tone="card.data?.status ?? 'unknown'"><i />{{ statusLabels[card.data?.status ?? 'unknown'] }}</span>
          </span>
          <span class="reset-elapsed"><strong>{{ resetElapsed(card.data?.last_global_reset_at ?? null, snapshot.as_of) }}</strong><span>上次全局重置</span></span>
          <span class="reset-summary">{{ card.data?.summary || '暂无已发布说明' }}</span>
          <span class="reset-radar-foot">
            <template v-if="card.data?.source">
              30 天 {{ card.data.count_30d }} 次<span v-if="card.data.pending_cards"> · {{ card.data.pending_cards }} 张待领</span><span v-else-if="card.data.average_interval_days != null"> · 平均 {{ card.data.average_interval_days }} 天</span>
            </template>
            <template v-else>暂无来源</template>
          </span>
        </button>
      </section>

      <section class="reset-card reset-mobile" aria-label="御三家重置概览">
        <header class="reset-head">
          <div class="reset-head-group"><h2>御三家重置概览</h2><span class="reset-chip" :data-tone="dataLabel === '已发布' ? 'recent' : 'unknown'"><i />{{ dataLabel }}</span></div>
          <a class="reset-link" href="https://aireset.xiaban.xyz" target="_blank" rel="noopener noreferrer">订阅实测 <DiscoverGlyph name="arrow" :size="12" /></a>
        </header>
        <div class="reset-mobile-tiles" role="group" aria-label="按平台筛选">
          <button v-for="card in cards" :key="card.id" type="button" class="reset-mobile-tile" :aria-pressed="platformFilter === card.id" @click="togglePlatform(card.id)">
            <span class="reset-mobile-platform"><span class="reset-platform-badge" :style="card.logoStyle" aria-hidden="true"><i /></span>{{ card.short }}</span>
            <strong>{{ resetElapsed(card.data?.last_global_reset_at ?? null, snapshot.as_of, true) }}</strong>
            <span class="reset-tile-status" :data-tone="card.data?.status ?? 'unknown'"><i />{{ card.data?.status === 'compensation' ? statusLabels.compensation : card.data?.last_global_reset_at ? `${resetDate(card.data.last_global_reset_at).slice(5, 10)} 重置` : statusLabels[card.data?.status ?? 'unknown'] }}</span>
          </button>
        </div>
      </section>

      <section class="reset-card reset-timeline">
        <header class="reset-head">
          <div class="reset-head-group">
            <h2><span class="reset-desktop">近 30 天三轨同步重置时间轴</span><span class="reset-mobile">近 15 天动态</span></h2>
            <span class="reset-chip reset-desktop" :data-tone="hasReports ? 'recent' : 'unknown'" :title="`北京时间 ${resetDate(snapshot.as_of)}`"><i />{{ snapshot.sample ? '示例数据 · ' : '' }}60s 轮询</span>
          </div>
          <div class="reset-head-group">
            <div class="reset-legend"><span><i data-tone="recent" />全局重置</span><span><i data-tone="compensation" />重置卡/调整</span></div>
            <a class="reset-link reset-desktop" href="https://aireset.xiaban.xyz" target="_blank" rel="noopener noreferrer">订阅实测站 aireset.xiaban.xyz <DiscoverGlyph name="arrow" :size="12" /></a>
          </div>
        </header>
        <div class="reset-matrix">
          <template v-for="card in cards" :key="card.id">
            <div class="reset-track" :title="card.name"><span class="reset-platform-badge" :style="card.logoStyle" aria-hidden="true"><i /></span><span class="reset-desktop">{{ card.short }}</span></div>
            <div class="reset-day-row">
              <template v-for="cell in card.cells" :key="cell.day">
                <button v-if="cell.events.length" type="button" class="reset-day reset-day-event" :class="{ 'reset-desktop': cell.day < 15 }"
                  :data-tone="cell.events[0].type === 'global' ? 'recent' : 'compensation'"
                  :aria-pressed="isSelectedCell(cell.events)" :title="cell.label" :aria-label="`${card.name}：${cell.label}`"
                  @click="selectCell(cell.events)" />
                <span v-else class="reset-day" :class="{ 'reset-desktop': cell.day < 15 }" aria-hidden="true" />
              </template>
            </div>
          </template>
          <div class="reset-axis"><span class="reset-desktop">30 天前</span><span>15 天前</span><span>今天</span></div>
        </div>
        <div class="reset-inspector" aria-live="polite">
          <template v-if="selectedEvent">
            <div class="reset-head-group reset-inspector-top">
              <span class="reset-chip" :data-tone="eventTones[selectedEvent.type]"><i />{{ inspectorNames[selectedEvent.platform] }} · {{ eventLabels[selectedEvent.type] }}</span>
              <time :datetime="selectedEvent.at">{{ resetEventDate(selectedEvent, mobile) }}</time>
            </div>
            <strong :title="selectedEvent.summary || selectedEvent.title">{{ selectedEvent.summary || selectedEvent.title }}</strong>
          </template>
          <span v-else class="reset-empty">此时间范围内暂无重置记录</span>
        </div>
      </section>

      <section class="reset-card reset-history">
        <header class="reset-head">
          <div class="reset-head-group">
            <h2>近期重置记录</h2>
            <button v-if="activePlatform" type="button" class="reset-clear reset-mobile" @click="platformFilter = 'all'">仅看 {{ activePlatform.short }} <span aria-hidden="true">×</span><span class="sr-only">，清除平台筛选</span></button>
          </div>
          <span class="reset-count">{{ history.length }} 条</span>
        </header>
        <div class="reset-filters">
          <div class="reset-pill-group reset-desktop" role="group" aria-label="按平台筛选">
            <button type="button" class="reset-pill" :aria-pressed="platformFilter === 'all'" @click="platformFilter = 'all'">全部平台</button>
            <button v-for="card in cards" :key="card.id" type="button" class="reset-pill" :aria-pressed="platformFilter === card.id" @click="platformFilter = card.id">{{ card.short }}</button>
          </div>
          <span class="reset-filter-separator reset-desktop" aria-hidden="true" />
          <div class="reset-pill-group" role="group" aria-label="按事件类型筛选">
            <button v-for="type in types" :key="type.id" type="button" class="reset-pill" :aria-pressed="typeFilter === type.id" @click="typeFilter = type.id">{{ type.label }}</button>
          </div>
        </div>
        <div v-for="event in history" :key="event.id" class="reset-history-item">
          <button type="button" class="reset-history-row" :aria-expanded="expandedRow === event.id" @click="expandedRow = expandedRow === event.id ? '' : event.id">
            <strong>{{ historyNames[event.platform] }}</strong><span class="reset-chip" :data-tone="eventTones[event.type]"><i />{{ eventLabels[event.type] }}</span>
            <span class="reset-row-title" :title="event.title">{{ event.title }}</span><span class="reset-row-scope reset-desktop">{{ event.scope || '—' }}</span>
            <time :datetime="event.at">{{ resetEventDate(event, true, !mobile) }}<span v-if="event.interval_days != null" class="reset-desktop"> · {{ event.interval_days }} 天</span></time>
          </button>
          <div v-if="expandedRow === event.id" class="reset-row-detail">
            <strong>{{ event.title }}</strong><span v-if="event.summary && event.summary !== event.title">{{ event.summary }}</span>
            <span>{{ resetEventDate(event) }}<template v-if="!event.date_only">（北京时间）</template><template v-if="event.scope"> · {{ event.scope }}</template></span>
            <span v-if="event.source_url"><a class="reset-link" :href="event.source_url" target="_blank" rel="noopener noreferrer">{{ event.source_name || '官方公告' }} <DiscoverGlyph name="arrow" :size="12" /></a></span>
          </div>
        </div>
        <p v-if="!history.length" class="reset-empty">{{ events.length ? '当前筛选条件下暂无重置记录' : '暂无已发布重置记录' }}</p>
      </section>
    </template>
  </div>
</template>

<style scoped src="./resetMonitor.css"></style>
