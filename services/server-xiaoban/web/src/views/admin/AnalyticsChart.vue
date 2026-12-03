<script setup lang="ts">
import { computed, ref } from "vue";
import type { Daily } from "@/admin/analytics-types";

const props = defineProps<{
  rows: Daily[];
  barKey: "uv" | "downloads_total" | "primary_metric_value";
  lineKey: "uv" | "unique_ips" | "downloads_total" | "primary_metric_value";
  barLabel: string;
  lineLabel: string;
  stacked?: boolean;
}>();

const hover = ref<number | null>(null);
const keys = ["android", "win", "mac_arm", "mac_x64"] as const;
const colors = [
  "var(--ch-android)",
  "var(--ch-win)",
  "var(--ch-mac-arm)",
  "var(--ch-mac-x64)",
];
const names = ["Android", "Windows", "macOS Apple Silicon", "macOS Intel"];
const value = (row: Daily, key: keyof Daily) => Number(row[key] || 0);
const max = computed(() =>
  Math.max(
    1,
    ...props.rows.map((row) => {
      const bars = props.stacked
        ? keys.reduce((sum, key) => sum + value(row, key), 0)
        : value(row, props.barKey);
      return props.stacked ? bars : Math.max(bars, value(row, props.lineKey));
    }),
  ),
);
const width = computed(() => 720 / Math.max(1, props.rows.length));
const y = (number: number) => 190 - (number / max.value) * 165;
const points = computed(() =>
  props.rows
    .map(
      (row, index) =>
        `${40 + (index + 0.5) * width.value},${y(value(row, props.lineKey))}`,
    )
    .join(" "),
);
</script>

<template>
  <div class="chart-wrap" @mouseleave="hover = null">
    <svg
      class="chart-svg"
      viewBox="0 0 800 236"
      preserveAspectRatio="none"
      role="img"
      :aria-label="
        stacked ? `${barLabel}趋势` : `${barLabel}与${lineLabel}趋势`
      "
    >
      <g v-for="number in 5" :key="number">
        <line
          x1="40"
          x2="760"
          :y1="25 + (number - 1) * 41.25"
          :y2="25 + (number - 1) * 41.25"
          stroke="var(--ui-line)"
        />
        <text
          x="34"
          :y="29 + (number - 1) * 41.25"
          text-anchor="end"
          fill="var(--ui-text-tertiary)"
          font-size="10"
        >
          {{ Math.round((max * (5 - number)) / 4) }}
        </text>
      </g>
      <g
        v-for="(row, index) in rows"
        :key="row.day"
        tabindex="0"
        @mouseenter="hover = index"
        @focus="hover = index"
        @blur="hover = null"
      >
        <template v-if="stacked">
          <rect
            v-for="(key, series) in keys"
            :key="key"
            :x="40 + index * width + width * 0.25"
            :y="
              y(
                keys
                  .slice(0, series + 1)
                  .reduce((sum, item) => sum + value(row, item), 0),
              )
            "
            :width="width * 0.5"
            :height="(value(row, key) / max) * 165"
            :fill="colors[series]"
            opacity="0.9"
          />
        </template>
        <rect
          v-else
          :x="40 + index * width + width * 0.25"
          :y="y(value(row, barKey))"
          :width="width * 0.5"
          :height="(value(row, barKey) / max) * 165"
          rx="4"
          fill="var(--ui-btn)"
          :opacity="index === rows.length - 1 ? 0.95 : 0.34"
        />
        <text
          v-if="rows.length <= 14 || index % Math.ceil(rows.length / 10) === 0"
          :x="40 + (index + 0.5) * width"
          y="214"
          text-anchor="middle"
          fill="var(--ui-text-tertiary)"
          font-size="10"
        >
          {{ row.day.slice(5) }}
        </text>
        <rect
          :x="40 + index * width"
          y="20"
          :width="width"
          height="175"
          fill="transparent"
        />
      </g>
      <template v-if="!stacked">
        <polyline
          :points="points"
          fill="none"
          stroke="var(--ch-ip)"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          pointer-events="none"
        />
        <circle
          v-for="(row, index) in rows"
          :key="row.day"
          :cx="40 + (index + 0.5) * width"
          :cy="y(value(row, lineKey))"
          r="3"
          fill="var(--ui-surface)"
          stroke="var(--ch-ip)"
          stroke-width="2"
          pointer-events="none"
        />
      </template>
    </svg>
    <div
      v-if="hover !== null && rows[hover]"
      class="chart-tooltip"
      :style="{
        left: `${Math.min(85, Math.max(15, ((hover + 0.5) / rows.length) * 100))}%`,
        top: '8px',
      }"
    >
      <div class="tt-date">{{ rows[hover].day }}</div>
      <div class="tt-row">
        <span>{{ barLabel }}</span
        ><strong>{{ value(rows[hover], barKey).toLocaleString() }}</strong>
      </div>
      <div v-if="!stacked" class="tt-row">
        <span>{{ lineLabel }}</span
        ><strong>{{ value(rows[hover], lineKey).toLocaleString() }}</strong>
      </div>
      <div
        v-for="(key, index) in stacked ? keys : []"
        :key="key"
        class="tt-row"
      >
        <span>{{ names[index] }}</span
        ><strong>{{ value(rows[hover], key).toLocaleString() }}</strong>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chart-wrap {
  position: relative;
  width: 100%;
}
.chart-svg {
  width: 100%;
  height: 236px;
  display: block;
  overflow: visible;
}
.chart-tooltip {
  position: absolute;
  pointer-events: none;
  background: var(--ui-surface-raised);
  color: var(--ui-text-primary);
  box-shadow: var(--ui-shadow-tip);
  border-radius: 10px;
  padding: 10px 12px;
  font-size: 12px;
  min-width: 176px;
  transform: translate(-50%, -8px);
  z-index: 20;
}
.tt-date {
  font-weight: 650;
  margin-bottom: 6px;
  padding-bottom: 5px;
  border-bottom: 1px solid var(--ui-line);
}
.tt-row {
  display: flex;
  justify-content: space-between;
  gap: 14px;
  padding: 2px 0;
}
</style>
