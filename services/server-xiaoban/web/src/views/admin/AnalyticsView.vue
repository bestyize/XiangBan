<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import AnalyticsChart from "./AnalyticsChart.vue";
import {
  getAnalyticsOverview,
  getAnalyticsSite,
  excludeAnalyticsIp,
  removeExcludedAnalyticsIp,
} from "@/admin/analytics-api";
import type {
  AnalyticsSite,
  Audience,
  Overview,
  SiteData,
  Summary,
} from "@/admin/analytics-types";
const sites: {
  id: AnalyticsSite;
  name: string;
  host: string;
  metric: string;
}[] = [
  { id: "download", name: "下载页", host: "xiaban.xyz", metric: "真实下载" },
  {
    id: "people",
    name: "人格贩卖机",
    host: "people.xiaban.xyz",
    metric: "完答数",
  },
  {
    id: "game",
    name: "小伴游戏厅",
    host: "game.xiaban.xyz",
    metric: "开局次数",
  },
  {
    id: "wallpaper",
    name: "壁纸站前台",
    host: "wallpaper.xiangban.xyz",
    metric: "壁纸下载",
  },
  {
    id: "toolbox",
    name: "云端工具箱",
    host: "tools.xiangban.xyz",
    metric: "工具启动",
  },
  {
    id: "vote",
    name: "每日一议",
    host: "toupiao.xiaban.xyz",
    metric: "投票数",
  },
];

const siteIcons: Record<AnalyticsSite, string> = {
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  people: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.6-4 5-6 8-6s6.4 2 8 6",
  game: "M2 10a4 4 0 0 1 4-4h12a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4v-4z",
  wallpaper:
    "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5z",
  toolbox:
    "M14.7 6.3a4 4 0 0 0-5.6 5.6l-5.3 5.3a1.5 1.5 0 0 0 2.1 2.1l5.3-5.3a4 4 0 0 0 5.6-5.6z",
  vote: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
};
const names: Record<string, string> = {
  direct: "直接访问 / 书签",
  social: "微信 / 小红书等社交回流",
  community: "小伴社区与矩阵互导",
  search: "搜索引擎",
  external: "B站 / 知乎等其他外链",
  "android-arm64": "Android (arm64)",
  "windows-x86_64": "Windows x64 NSIS",
  "darwin-aarch64": "macOS Apple Silicon",
  "darwin-x86_64": "macOS Intel x64",
  "happy-match": "快乐大消除",
  "water-sort": "倒杯快乐",
  "ink-blade": "水墨剑客",
  "block-puzzle": "方块爆破",
  "merge-2048": "2048",
  "dusk-glider": "暮色滑翔",
  "snake-arena": "小伴贪吃蛇",
  "jade-gomoku": "雅韵五子棋",
  "pro-cube": "3D全阶魔方",
  pdfcraft: "PdfCraft · PDF 工具箱",
  photocraft: "PhotoCraft · 图片编辑",
  excalidraw: "Excalidraw · 手绘白板",
  drawio: "Draw.io · 流程图",
  vectorcraft: "VectorCraft · 矢量编辑",
  cadcraft: "CADCraft · CAD 查看",
  c1: "人类真实面具",
  c2: "人格双色主导色",
  c3: "动物塑深度版",
  c4: "和我相处的避雷说明书",
  c5: "精神状态 & 心理电量体检单",
  c6: "性格成分配料表",
  c7: "中式修仙灵根录",
  c8: "人生 RPG 角色卡",
  p1: "16 型人格速测版",
  p2: "大五人格科学画像",
  p3: "人格暗面 · 三联征",
  r2: "亲密关系依恋类型",
};
const gameDirections: Record<string, string> = {
  "happy-match": "竖屏",
  "water-sort": "竖/横",
  "ink-blade": "横屏",
  "block-puzzle": "竖屏",
  "merge-2048": "竖屏",
  "dusk-glider": "横屏",
  "snake-arena": "横屏",
  "jade-gomoku": "横屏",
  "pro-cube": "横屏",
};
function delta(current: number | undefined, previous: number | undefined) {
  if (previous === undefined || (previous === 0 && (current || 0) !== 0)) {
    return { text: "暂无环比", kind: "flat" };
  }
  const change = previous ? (((current || 0) - previous) / previous) * 100 : 0;
  if (Math.abs(change) < 0.05) return { text: "持平", kind: "flat" };
  return {
    text: `${change > 0 ? "+" : ""}${change.toFixed(1)}%`,
    kind: change > 0 ? "up" : "down",
  };
}

const chartMode = ref<"traffic" | "downloads">("traffic");
const tab = ref<AnalyticsSite | "overview">("overview"),
  days = ref(7),
  audience = ref<Audience>("all");
const overview = ref<Overview | null>(null),
  detail = ref<SiteData | null>(null),
  loading = ref(false),
  error = ref(""),
  busy = ref("");
let sequence = 0;
async function load() {
  const seq = ++sequence;
  loading.value = true;
  error.value = "";
  try {
    const [o, d] = await Promise.all([
      getAnalyticsOverview(days.value, audience.value),
      tab.value === "overview"
        ? Promise.resolve(null)
        : getAnalyticsSite(tab.value, days.value, audience.value),
    ]);
    if (seq === sequence) {
      overview.value = o;
      detail.value = d;
    }
  } catch (e) {
    if (seq === sequence)
      error.value = e instanceof Error ? e.message : "加载失败";
  } finally {
    if (seq === sequence) loading.value = false;
  }
}
watch([tab, days, audience], load);
onMounted(load);
async function toggleIp(ip: string, excluded: boolean) {
  busy.value = ip;
  error.value = "";
  try {
    if (excluded) await removeExcludedAnalyticsIp(ip);
    else await excludeAnalyticsIp(ip, "");
    await load();
  } catch (e) {
    error.value = e instanceof Error ? e.message : "操作失败";
  } finally {
    busy.value = "";
  }
}
const n = (v?: number) => (v ?? 0).toLocaleString("zh-CN");
const pct = (a?: number, b?: number) =>
  b ? Math.round(((a || 0) / b) * 1000) / 10 : 0;
const duration = (v?: number) =>
  `${Math.floor((v || 0) / 60)}分${Math.round((v || 0) % 60)}秒`;
const s = computed(() =>
  tab.value === "overview" ? overview.value?.summary : detail.value?.summary,
);
const activeSite = computed(() => sites.find((x) => x.id === tab.value));
const kpis = computed(() => {
  const x = s.value;
  if (!x) return [];
  const k = (
    label: string,
    value: string,
    sub = "",
    change?: ReturnType<typeof delta>,
  ) => ({ label, value, sub, change });
  switch (tab.value) {
    case "overview":
      return [
        k(
          "全站访客 (UV)",
          n(x.uv),
          `登录 ${n(x.login_uv)} · 匿名 ${n(x.anon_uv)}`,
          delta(x.uv, x.prev_uv),
        ),
        k(
          "独立 IP 数",
          n(x.unique_ips),
          "按日去重",
          delta(x.unique_ips, x.prev_unique_ips),
        ),
        k(
          "客户端真实下载",
          n(x.downloads_total),
          "",
          delta(x.downloads_total, x.prev_downloads_total),
        ),
        k("页面浏览 (PV)", n(x.pv)),
        k("有效平均停留", duration(x.avg_active_sec)),
      ];
    case "download":
      return [
        k("服务端真实下载", n(x.downloads_total)),
        k("下载页 UV / 独立 IP", n(x.uv), `独立 IP ${n(x.unique_ips)}`),
        k("进页 → 真实下载转化", `${pct(x.downloads_total, x.uv)}%`),
        k(
          "Android / Windows 占比",
          `${pct(x.downloads_by_target?.["android-arm64"], x.downloads_total)}% / ${pct(x.downloads_by_target?.["windows-x86_64"], x.downloads_total)}%`,
        ),
        k("微信 / QQ 内置拦截", n(x.wechat_blocks)),
      ];
    case "people":
      return [
        k("独立访客 UV", n(x.uv), `独立 IP ${n(x.unique_ips)}`),
        k(
          "总完答人次",
          n(x.quiz_completes),
          `开测 → 完答率 ${pct(x.quiz_completes, x.quiz_starts)}%`,
        ),
        k("海报保存 / 分享", n(x.shares)),
        k("双人合盘完成", n(x.pair_completes)),
        k("平均停留时长", duration(x.avg_active_sec)),
      ];
    case "game":
      return [
        k("玩家 UV", n(x.uv), `登录 ${n(x.login_uv)} · 匿名 ${n(x.anon_uv)}`),
        k("游戏开局总次数", n(x.game_starts)),
        k("平均游玩时长", duration(x.avg_active_sec)),
        k("独立 IP 数", n(x.unique_ips)),
        k("次日留存率", `${x.retention_pct || 0}%`),
      ];
    case "wallpaper":
      return [
        k(
          "壁纸站访客 UV",
          n(x.uv),
          `登录 ${n(x.login_uv)} · 匿名 ${n(x.anon_uv)}`,
        ),
        k(
          "壁纸下载总次数",
          n(x.wp_downloads),
          `动态视频占 ${Math.round(x.video_ratio_pct || 0)}%`,
        ),
        k("新增收藏", n(x.wp_favorites)),
        k("独立 IP 数", n(x.unique_ips)),
        k("导流至下载页点击", n(x.desktop_cta_clicks)),
      ];
    case "vote":
      return [
        k(
          "投票站访客 UV",
          n(x.uv),
          `登录 ${n(x.login_uv)} · 匿名 ${n(x.anon_uv)}`,
        ),
        k("投票总次数", n(x.votes_cast), `独立 IP ${n(x.unique_ips)}`),
        k("讨论发言数", n(x.comments_posted)),
        k("发起议题 / 投稿", n(x.polls_created), `分享 ${n(x.shares)}`),
        k("有效平均停留", duration(x.avg_active_sec)),
      ];
    default:
      return [
        k("工具箱访客 UV", n(x.uv)),
        k("工具启动总次数", n(x.tool_launches)),
        k("独立 IP 数", n(x.unique_ips)),
        k("导航页平均停留", duration(x.avg_active_sec)),
        k(
          "使用自定义文件夹",
          n(x.folder_creates),
          `搜索打开 ${n(x.spotlight_opens)}`,
        ),
      ];
  }
});
const labels: Record<string, string> = {
  page_view: "访问页面",
  dl_click: "点击下载按钮",
  downloads_total: "服务端真实下载",
  dl_guide_open: "打开安装指引",
  quiz_start: "进入答题",
  quiz_complete: "完成报告",
  shares: "导出海报 / 分享",
  pair_complete: "完成双人合盘",
  game_start: "游戏开局",
  game_exit: "退出游戏",
  game_share: "分享游戏",
  wp_preview: "大图预览",
  wp_download: "下载壁纸",
  wp_favorite: "收藏壁纸",
  desktop_cta_click: "下载小伴桌面",
  tool_launch: "启动工具",
  desktop: "桌面图标",
  dock: "Dock 栏",
  spotlight: "Spotlight 搜索",
  folder: "自定义文件夹",
  original: "原图",
  large: "高清",
  medium: "标准",
  image: "静图",
  video: "动态视频",
  vote_cast: "完成投票",
  comment_post: "发布讨论",
  poll_create: "发起 / 投稿",
  share_click: "分享投票",
  single: "单选",
  pk: "二元 PK",
  multi: "多选",
  rating: "评分",
};
const label = (v?: string) => names[v || ""] || labels[v || ""] || v || "—";
const title = computed(
  () =>
    ({
      overview: "全站每日访客与下载趋势",
      download: "每日下载次数（分平台堆叠）",
      people: "每日访客与完答人数趋势",
      game: "每日开局次数与玩家 UV",
      wallpaper: "每日访客与壁纸下载趋势",
      toolbox: "每日工具启动次数与访客 UV",
      vote: "每日访客与投票次数趋势",
    })[tab.value],
);
const rows = computed(() =>
  tab.value === "overview"
    ? overview.value?.daily || []
    : detail.value?.daily || [],
);
const empty = computed(
  () =>
    !!s.value &&
    !Object.entries(s.value).some(
      ([key, value]) =>
        typeof value === "number" &&
        value > 0 &&
        !key.startsWith("prev_") &&
        key !== "bot_filtered" &&
        key !== "ip_filtered",
    ),
);
const barKey = computed(() =>
  (tab.value === "overview" && chartMode.value === "traffic") ||
  tab.value === "people" ||
  tab.value === "wallpaper" ||
  tab.value === "vote"
    ? "uv"
    : tab.value === "overview"
      ? "downloads_total"
      : "primary_metric_value",
);
const lineKey = computed(() =>
  tab.value === "overview"
    ? "unique_ips"
    : tab.value === "download"
      ? "unique_ips"
      : tab.value === "people" ||
          tab.value === "wallpaper" ||
          tab.value === "vote"
        ? "primary_metric_value"
        : "uv",
);
const count = (x: Summary) => x.primary_metric_value || 0;
</script>
<template>
  <div class="analytics">
    <header class="topbar">
      <h1 class="page-title">数据监控</h1>
      <div class="topbar-right">
        <div class="seg">
          <button
            v-for="d in [1, 7, 14, 30]"
            :key="d"
            :class="{ 'is-on': days === d }"
            @click="days = d"
          >
            {{ d === 1 ? "今日" : `近 ${d} 天` }}
          </button>
        </div>
        <div class="seg">
          <button
            v-for="a in ['all', 'login', 'anon'] as const"
            :key="a"
            :class="{ 'is-on': audience === a }"
            @click="audience = a"
          >
            {{ { all: "全部访客", login: "仅登录", anon: "仅匿名" }[a] }}
          </button>
        </div>
        <button class="btn-ctrl" :disabled="loading" @click="load">
          {{ loading ? "加载中…" : "刷新" }}
        </button>
      </div>
    </header>
    <nav class="site-tabs">
      <button
        class="site-tab"
        :class="{ 'is-on': tab === 'overview' }"
        @click="tab = 'overview'"
      >
        全站总览</button
      ><button
        v-for="site in sites"
        :key="site.id"
        class="site-tab"
        :class="{ 'is-on': tab === site.id }"
        @click="tab = site.id"
      >
        {{ site.name }} <span class="tab-host">{{ site.host }}</span>
      </button>
    </nav>
    <div class="content">
      <div v-if="error" class="alert-bar" role="alert">
        {{ error }} <button class="btn-ctrl" @click="load">重试</button>
      </div>
      <div
        v-if="
          overview &&
          (overview.summary.bot_filtered || 0) +
            (overview.summary.ip_filtered || 0) >
            0
        "
        class="alert-bar"
      >
        已过滤爬虫 {{ n(overview.summary.bot_filtered) }} 次、高频 IP
        {{ n(overview.summary.ip_filtered) }} 次
      </div>
      <div v-if="loading && !s" class="empty-box">正在加载数据…</div>
      <template v-if="s && !loading && !error">
        <div v-if="empty" class="empty-box">
          <h3>暂无数据</h3>
          <p>当前时间范围和用户口径下尚无统计数据。</p>
        </div>
        <template v-if="!empty">
          <section class="kpi-strip">
            <div v-for="k in kpis" :key="k.label" class="kpi-cell">
              <div class="kpi-head">
                <span>{{ k.label }}</span
                ><span v-if="k.change" class="delta" :class="k.change.kind">{{
                  k.change.text
                }}</span>
              </div>
              <div class="kpi-val num">{{ k.value }}</div>
              <div class="kpi-sub">{{ k.sub }}</div>
            </div>
          </section>
          <section class="sec-block">
            <div class="sec-head">
              <h2 class="sec-title">{{ title }}</h2>
              <div class="chart-legend">
                <div v-if="tab === 'overview'" class="seg">
                  <button
                    :class="{ 'is-on': chartMode === 'traffic' }"
                    @click="chartMode = 'traffic'"
                  >
                    访客与 IP</button
                  ><button
                    :class="{ 'is-on': chartMode === 'downloads' }"
                    @click="chartMode = 'downloads'"
                  >
                    客户端下载
                  </button>
                </div>
                <span
                  v-if="
                    tab === 'download' ||
                    (tab === 'overview' && chartMode === 'downloads')
                  "
                  v-for="(c, i) in [
                    'Android',
                    'Windows',
                    'macOS ARM',
                    'macOS Intel',
                  ]"
                  :key="c"
                  class="legend-item"
                  ><i
                    class="legend-dot"
                    :style="{
                      background: [
                        'var(--ch-android)',
                        'var(--ch-win)',
                        'var(--ch-mac-arm)',
                        'var(--ch-mac-x64)',
                      ][i],
                    }"
                  />{{ c }}</span
                ><span v-else class="legend-item"
                  ><i class="legend-dot" style="background: var(--ui-btn)" />{{
                    barKey === "uv" ? "访客 UV" : activeSite?.metric
                  }}</span
                ><span
                  v-if="
                    tab !== 'download' &&
                    !(tab === 'overview' && chartMode === 'downloads')
                  "
                  class="legend-item"
                  ><i class="legend-line" style="background: var(--ch-ip)" />{{
                    lineKey === "uv"
                      ? "访客 UV"
                      : lineKey === "unique_ips"
                        ? "独立 IP"
                        : tab === "overview"
                          ? "真实下载"
                          : activeSite?.metric
                  }}</span
                >
              </div>
            </div>
            <div class="surface-box">
              <AnalyticsChart
                :rows="rows"
                :bar-key="barKey"
                :line-key="lineKey"
                :bar-label="
                  barKey === 'uv' ? '访客 UV' : activeSite?.metric || '真实下载'
                "
                :line-label="
                  lineKey === 'uv'
                    ? '访客 UV'
                    : lineKey === 'unique_ips'
                      ? '独立 IP'
                      : activeSite?.metric || '真实下载'
                "
                :stacked="
                  tab === 'download' ||
                  (tab === 'overview' && chartMode === 'downloads')
                "
              />
            </div>
          </section>
          <template v-if="tab === 'overview' && overview">
            <section class="sec-block">
              <div class="sec-head">
                <h2 class="sec-title">六大站点运营概览</h2>
              </div>
              <div class="surface-box" style="padding: 10px 14px">
                <div class="tbl-wrap">
                  <table class="tbl">
                    <thead>
                      <tr>
                        <th>站点</th>
                        <th class="r">访客 UV</th>
                        <th>登录 / 匿名占比</th>
                        <th class="r">独立 IP</th>
                        <th class="r">核心转化指标</th>
                        <th class="r">有效停留</th>
                        <th class="r">次日留存</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr
                        v-for="item in overview.sites"
                        :key="item.site"
                        class="is-click"
                        @click="tab = item.site || 'overview'"
                      >
                        <td>
                          <div class="site-cell">
                            <div class="site-ico">
                              <svg
                                width="15"
                                height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.9"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                              >
                                <path
                                  v-if="item.site"
                                  :d="siteIcons[item.site]"
                                />
                              </svg>
                            </div>
                            <div>
                              <div class="site-name">
                                {{
                                  sites.find((x) => x.id === item.site)?.name
                                }}
                              </div>
                              <div class="site-domain">
                                {{
                                  sites.find((x) => x.id === item.site)?.host
                                }}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td class="r num">{{ n(item.uv) }}</td>
                        <td>
                          <div class="split-bar">
                            <i
                              class="login"
                              :style="{
                                width: pct(item.login_uv, item.uv) + '%',
                              }"
                            /><i
                              class="anon"
                              :style="{
                                width: pct(item.anon_uv, item.uv) + '%',
                              }"
                            />
                          </div>
                          <span class="sec-note"
                            >{{ pct(item.login_uv, item.uv) }}% /
                            {{ pct(item.anon_uv, item.uv) }}%</span
                          >
                        </td>
                        <td class="r num">{{ n(item.unique_ips) }}</td>
                        <td class="r num">
                          {{ n(count(item)) }}
                          <span class="sec-note">{{
                            item.primary_metric_label
                          }}</span>
                        </td>
                        <td class="r">{{ duration(item.avg_active_sec) }}</td>
                        <td class="r">{{ item.retention_pct || 0 }}%</td>
                        <td class="r" style="color: var(--ui-text-tertiary)">
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                          >
                            <polyline points="9 18 15 12 9 6" />
                          </svg>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
            <div class="grid-2">
              <section class="sec-block">
                <div class="sec-head">
                  <h2 class="sec-title">流量来源与访问端型</h2>
                </div>
                <div class="surface-box">
                  <div class="rank-list">
                    <div
                      v-for="source in overview.sources"
                      :key="source.source"
                      class="rank-item"
                    >
                      <div class="rank-top">
                        <span class="rank-name">{{ label(source.source) }}</span
                        ><span class="rank-meta"
                          ><strong>{{ n(source.uv) }}</strong> ({{
                            source.share_pct
                          }}%)</span
                        >
                      </div>
                      <div class="meter">
                        <i :style="{ width: source.share_pct + '%' }" />
                      </div>
                    </div>
                    <div class="rank-top">
                      <span>移动端 {{ overview.devices.mobile_pct }}%</span
                      ><span>桌面端 {{ overview.devices.desktop_pct }}%</span>
                    </div>
                  </div>
                </div>
              </section>
              <section class="sec-block">
                <div class="sec-head">
                  <h2 class="sec-title">独立 IP 频次与防刷观察</h2>
                  <span class="sec-note">脱敏网段仅保留 7 天</span>
                </div>
                <div class="surface-box" style="padding: 10px 14px">
                  <div class="tbl-wrap">
                    <table class="tbl">
                      <thead>
                        <tr>
                          <th>来源 IP（脱敏）</th>
                          <th>高频目标</th>
                          <th class="r">请求数</th>
                          <th class="r">状态</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr
                          v-for="ip in overview.top_ips"
                          :key="ip.ip_prefix + ip.site + ip.top_target"
                        >
                          <td class="mono">{{ ip.ip_prefix }}</td>
                          <td>{{ label(ip.top_target || ip.site) }}</td>
                          <td class="r num">{{ n(ip.hits) }}</td>
                          <td class="r">
                            <button
                              class="btn-ctrl"
                              :disabled="!!busy"
                              @click="toggleIp(ip.ip_prefix, ip.excluded)"
                            >
                              {{ ip.excluded ? "恢复计入" : "排除" }}
                            </button>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div v-if="overview.excluded_ips.length" class="excluded">
                    <strong>已排除 IP</strong>
                    <div
                      v-for="ip in overview.excluded_ips"
                      :key="ip.ip_prefix"
                      class="rank-top"
                    >
                      <span class="mono"
                        >{{ ip.ip_prefix }} {{ ip.reason }}</span
                      ><button
                        class="btn-ctrl"
                        :disabled="!!busy"
                        @click="toggleIp(ip.ip_prefix, true)"
                      >
                        恢复计入
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </template>
          <template v-else-if="detail">
            <div
              v-if="tab !== 'game'"
              :class="
                tab === 'download' || tab === 'people' ? 'grid-2' : 'grid-2-eq'
              "
            >
              <section v-if="tab !== 'toolbox'" class="sec-block">
                <div class="sec-head">
                  <h2 class="sec-title">
                    {{
                      tab === "download"
                        ? "下载页转化漏斗"
                        : tab === "people"
                          ? "拉新与裂变漏斗"
                          : tab === "vote"
                            ? "浏览与投票参与漏斗"
                            : "浏览与下载漏斗"
                    }}
                  </h2>
                </div>
                <div class="surface-box">
                  <div class="funnel-list">
                    <div
                      v-for="(f, i) in detail.funnel"
                      :key="f.step"
                      class="funnel-step"
                    >
                      <div class="funnel-label">
                        {{ i + 1 }}. {{ label(f.step) }}
                      </div>
                      <div class="funnel-bar-bg">
                        <div
                          class="funnel-bar-fill"
                          :style="{ width: Math.min(100, f.pct) + '%' }"
                        />
                      </div>
                      <div class="funnel-stat num">
                        <strong>{{ n(f.count) }}</strong
                        >{{ Math.round(f.pct) }}%
                      </div>
                    </div>
                  </div>
                </div>
              </section>
              <section
                v-if="tab === 'toolbox' || tab === 'wallpaper' || tab === 'vote'"
                class="sec-block"
              >
                <div class="sec-head">
                  <h2 class="sec-title">
                    {{
                      tab === "toolbox"
                        ? "6 款开源工具启动排行"
                        : tab === "vote"
                          ? "四类题型投票分布"
                          : "下载规格与热门分类"
                    }}
                  </h2>
                </div>
                <div class="surface-box">
                  <div class="rank-list">
                    <div
                      v-for="r in detail.rankings"
                      :key="r.type + (r.dim || '')"
                      class="rank-item"
                    >
                      <div class="rank-top">
                        <span class="rank-name">{{ label(r.dim) }}</span
                        ><span class="rank-meta"
                          ><strong>{{ n(r.count ?? r.launches) }}</strong> ({{
                            pct(
                              r.count ?? r.launches,
                              tab === "toolbox"
                                ? s.tool_launches
                                : tab === "vote"
                                  ? s.votes_cast
                                  : s.wp_downloads,
                            )
                          }}%)</span
                        >
                      </div>
                      <div class="meter">
                        <i
                          :style="{
                            width:
                              Math.min(
                                100,
                                pct(
                                  r.count ?? r.launches,
                                  tab === 'toolbox'
                                    ? s.tool_launches
                                    : tab === 'vote'
                                      ? s.votes_cast
                                      : s.wp_downloads,
                                ),
                              ) + '%',
                          }"
                        />
                      </div>
                    </div>
                    <span v-if="tab === 'wallpaper'" class="sec-note"
                      >热门分类数据暂不可用</span
                    >
                  </div>
                </div>
              </section>
              <section v-if="tab === 'toolbox'" class="sec-block">
                <div class="sec-head">
                  <h2 class="sec-title">启动入口分布与行为</h2>
                </div>
                <div class="surface-box">
                  <div class="rank-list">
                    <div
                      v-for="r in detail.entry_breakdown"
                      :key="r.entry"
                      class="rank-item"
                    >
                      <div class="rank-top">
                        <span class="rank-name">{{ label(r.entry) }}</span
                        ><span class="rank-meta"
                          ><strong>{{ n(r.count) }}</strong> ({{
                            pct(r.count, s.tool_launches)
                          }}%)</span
                        >
                      </div>
                      <div class="meter is-neutral">
                        <i
                          :style="{
                            width: pct(r.count, s.tool_launches) + '%',
                          }"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </section>
              <section
                v-if="tab === 'download' || tab === 'people'"
                class="sec-block"
              >
                <div class="sec-head">
                  <h2 class="sec-title">
                    {{
                      tab === "download"
                        ? "各平台与版本下载明细"
                        : "12 套测评热度排行（Top 8）"
                    }}
                  </h2>
                </div>
                <div class="surface-box" style="padding: 10px 14px">
                  <div class="tbl-wrap">
                    <table class="tbl">
                      <thead>
                        <tr v-if="tab === 'download'">
                          <th>平台包</th>
                          <th>版本</th>
                          <th class="r">点击数</th>
                          <th class="r">真实下载</th>
                          <th class="r">占比</th>
                        </tr>
                        <tr v-else>
                          <th>题集</th>
                          <th class="r">开测次数</th>
                          <th class="r">完答率</th>
                          <th class="r">分享率</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr
                          v-for="(r, i) in detail.rankings
                            .slice()
                            .sort(
                              (a, b) =>
                                (b.hits || b.starts || 0) -
                                (a.hits || a.starts || 0),
                            )
                            .slice(0, tab === 'people' ? 8 : undefined)"
                          :key="i"
                        >
                          <template v-if="tab === 'download'"
                            ><td>{{ label(r.target) }}</td>
                            <td>{{ r.version || "—" }}</td>
                            <td class="r">{{ n(r.dl_clicks) }}</td>
                            <td class="r">{{ n(r.hits) }}</td>
                            <td class="r">
                              {{ pct(r.hits, s.downloads_total) }}%
                            </td></template
                          ><template v-else
                            ><td>{{ label(r.dim) }}</td>
                            <td class="r">{{ n(r.starts) }}</td>
                            <td class="r">{{ pct(r.completes, r.starts) }}%</td>
                            <td class="r">
                              {{ pct(r.shares, r.completes) }}%
                            </td></template
                          >
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            </div>
            <section v-else class="sec-block">
              <div class="sec-head">
                <h2 class="sec-title">9 款官方游戏排行与时长分布</h2>
              </div>
              <div class="surface-box" style="padding: 10px 14px">
                <div class="tbl-wrap">
                  <table class="tbl">
                    <thead>
                      <tr>
                        <th>游戏</th>
                        <th>方向</th>
                        <th class="r">开局次数</th>
                        <th>开局占比</th>
                        <th class="r">单次平均时长</th>
                        <th class="r">次日留存</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="r in detail.rankings" :key="r.dim">
                        <td>
                          <strong>{{ label(r.dim) }}</strong>
                          <span class="mono game-id">{{ r.dim }}</span>
                        </td>
                        <td>
                          <span class="tag">{{
                            gameDirections[r.dim || ""] || "—"
                          }}</span>
                        </td>
                        <td class="r">{{ n(r.starts) }}</td>
                        <td style="width: 160px">
                          <div class="meter">
                            <i
                              :style="{
                                width: pct(r.starts, s.game_starts) + '%',
                              }"
                            />
                          </div>
                        </td>
                        <td class="r">{{ duration(r.avg_duration_sec) }}</td>
                        <td class="r">—</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </template>
        </template>
        <section
          v-if="empty && tab === 'overview' && overview?.excluded_ips.length"
          class="sec-block"
        >
          <div class="sec-head"><h2 class="sec-title">已排除 IP</h2></div>
          <div class="surface-box">
            <div
              v-for="ip in overview.excluded_ips"
              :key="ip.ip_prefix"
              class="rank-top"
            >
              <span class="mono">{{ ip.ip_prefix }} {{ ip.reason }}</span>
              <button
                class="btn-ctrl"
                :disabled="!!busy"
                @click="toggleIp(ip.ip_prefix, true)"
              >
                恢复计入
              </button>
            </div>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>

<style scoped>
/* ─── 顶部栏 ─── */
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 24px;
  border-bottom: 1px solid var(--ui-line);
  flex-wrap: wrap;
}
.topbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.page-title {
  margin: 0;
  font-size: 18px;
  font-weight: 680;
  letter-spacing: -0.02em;
  line-height: 1.25;
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

/* 通用控件（无描边浅底风格） */
.seg {
  display: inline-flex;
  background: var(--ui-control);
  padding: 3px;
  border-radius: 9px;
  gap: 2px;
}
.seg button {
  padding: 4px 10px;
  border-radius: 7px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ui-text-secondary);
  transition:
    background 150ms var(--ui-ease),
    color 150ms var(--ui-ease);
  white-space: nowrap;
}
.seg button:hover {
  color: var(--ui-text-primary);
}
.seg button.is-on {
  background: var(--ui-surface);
  color: var(--ui-text-primary);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}

.btn-ctrl {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 500;
  background: var(--ui-control);
  color: var(--ui-text-primary);
  transition: background 150ms var(--ui-ease);
  white-space: nowrap;
}
.btn-ctrl:hover {
  background: var(--ui-control-hover);
}
.btn-ctrl.is-primary {
  background: var(--ui-btn);
  color: var(--ui-text-on-btn);
}
.btn-ctrl.is-primary:hover {
  background: var(--ui-btn-hi);
}

/* ─── 站点切换条（6 个一级视图：全站总览 + 5 站下钻 + 埋点策略） ─── */
.site-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 24px;
  border-bottom: 1px solid var(--ui-line);
  overflow-x: auto;
  scrollbar-width: none;
}
.site-tabs::-webkit-scrollbar {
  display: none;
}
.site-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 11px 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--ui-text-secondary);
  white-space: nowrap;
  transition: color 150ms var(--ui-ease);
}
.site-tab:hover {
  color: var(--ui-text-primary);
}
.site-tab.is-on {
  color: var(--ui-text-primary);
  font-weight: 640;
}
.site-tab.is-on::after {
  content: "";
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: 0;
  height: 2px;
  border-radius: 2px 2px 0 0;
  background: var(--ui-btn);
}
.site-tab .tab-host {
  font-family: var(--ui-mono);
  font-size: 11px;
  color: var(--ui-text-tertiary);
}
.site-tab.is-spec {
  margin-left: auto;
  color: var(--ui-ink);
}

/* ─── 内容区 ─── */
.content {
  padding: 20px 24px 28px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  flex: 1;
}

/* 告警横幅 */
.alert-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--ui-warning-soft);
  color: var(--ui-warning-text);
  font-size: 12.5px;
  flex-wrap: wrap;
}
.alert-bar-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ─── 核心指标带（一体式 5 列无嵌套卡） ─── */
.kpi-strip {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  background: var(--ui-surface-sunken);
  border-radius: 12px;
  overflow: hidden;
}
.kpi-cell {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  position: relative;
}
.kpi-cell + .kpi-cell::before {
  content: "";
  position: absolute;
  left: 0;
  top: 16px;
  bottom: 16px;
  width: 1px;
  background: var(--ui-line);
}
.kpi-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
  color: var(--ui-text-secondary);
  font-weight: 500;
}
.kpi-val {
  font-size: 25px;
  font-weight: 700;
  letter-spacing: -0.025em;
  line-height: 1.15;
  color: var(--ui-text-primary);
}
.kpi-val small {
  font-size: 13px;
  font-weight: 500;
  color: var(--ui-text-tertiary);
  margin-left: 2px;
}
.kpi-sub {
  font-size: 11.5px;
  color: var(--ui-text-tertiary);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.delta {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 11.5px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 99px;
}
.delta.up {
  background: var(--ui-success-soft);
  color: var(--ui-success-text);
}
.delta.down {
  background: var(--ui-danger-soft);
  color: var(--ui-danger-text);
}
.delta.flat {
  background: var(--ui-control);
  color: var(--ui-text-secondary);
}

/* ─── 区块头 ─── */
.sec-block {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.sec-title {
  margin: 0;
  font-size: 15px;
  font-weight: 660;
  letter-spacing: -0.015em;
  display: flex;
  align-items: center;
  gap: 8px;
}
.sec-note {
  font-size: 12px;
  color: var(--ui-text-tertiary);
  font-weight: 400;
}

.surface-box {
  background: var(--ui-surface-sunken);
  border-radius: 12px;
  padding: 16px 18px;
}

/* ─── 主图表 ─── */
.chart-wrap {
  position: relative;
  width: 100%;
}
.chart-legend {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--ui-text-secondary);
}
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.legend-dot {
  width: 9px;
  height: 9px;
  border-radius: 3px;
  display: inline-block;
}
.legend-line {
  width: 14px;
  height: 2.5px;
  border-radius: 2px;
  display: inline-block;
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
  opacity: 0;
  transform: translate(-50%, -8px);
  transition: opacity 120ms var(--ui-ease);
  z-index: 20;
}
.chart-tooltip.is-show {
  opacity: 1;
}
.tt-date {
  font-weight: 650;
  margin-bottom: 6px;
  padding-bottom: 5px;
  border-bottom: 1px solid var(--ui-line);
}
.tt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 2px 0;
}
.tt-label {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ui-text-secondary);
}

/* ─── 表格（简洁现代、高可读、整行可交互） ─── */
.tbl-wrap {
  width: 100%;
  overflow-x: auto;
}
table.tbl {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.tbl th {
  text-align: left;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ui-text-tertiary);
  padding: 8px 12px 10px;
  border-bottom: 1px solid var(--ui-line);
  white-space: nowrap;
}
.tbl th.r,
.tbl td.r {
  text-align: right;
}
.tbl td {
  padding: 11px 12px;
  border-bottom: 1px solid var(--ui-line);
  vertical-align: middle;
}
.tbl tr:last-child td {
  border-bottom: 0;
}
.tbl tbody tr.is-click {
  cursor: pointer;
  transition: background 140ms var(--ui-ease);
}
.tbl tbody tr.is-click:hover {
  background: var(--ui-surface-hover);
}

.site-cell {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 190px;
}
.site-ico {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: var(--ui-surface);
  color: var(--ui-text-primary);
  display: grid;
  place-items: center;
  flex: none;
}
.site-name {
  font-weight: 620;
  color: var(--ui-text-primary);
  line-height: 1.25;
}
.site-domain {
  font-family: var(--ui-mono);
  font-size: 11px;
  color: var(--ui-text-tertiary);
}

/* 登录/匿名双色占比条 */
.split-bar {
  display: flex;
  height: 6px;
  border-radius: 99px;
  overflow: hidden;
  background: var(--ui-control);
  width: 108px;
  gap: 1px;
}
.split-bar i.login {
  background: var(--ch-login);
  display: block;
}
.split-bar i.anon {
  background: var(--ch-anon);
  display: block;
  opacity: 0.55;
}

/* 进度条 */
.meter {
  height: 6px;
  border-radius: 99px;
  background: var(--ui-control);
  overflow: hidden;
  width: 100%;
}
.meter i {
  display: block;
  height: 100%;
  border-radius: 99px;
  background: var(--ui-btn);
}
.meter.is-neutral i {
  background: var(--ui-text-primary);
  opacity: 0.72;
}
.meter.is-ok i {
  background: var(--ui-success);
}

/* 双列网格 */
.grid-2 {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 16px;
}
.grid-2-eq {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

/* 排行行 */
.rank-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.rank-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.rank-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: 12.5px;
}
.rank-name {
  font-weight: 560;
  color: var(--ui-text-primary);
  display: flex;
  align-items: center;
  gap: 7px;
}
.rank-meta {
  color: var(--ui-text-tertiary);
  font-size: 12px;
  white-space: nowrap;
}
.rank-meta strong {
  color: var(--ui-text-primary);
  font-weight: 650;
}

/* 漏斗视图 */
.funnel-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.funnel-step {
  display: grid;
  grid-template-columns: 150px minmax(0, 1fr) 118px;
  align-items: center;
  gap: 12px;
}
.funnel-label {
  font-size: 12.5px;
  font-weight: 560;
  color: var(--ui-text-primary);
}
.funnel-bar-bg {
  height: 24px;
  border-radius: 6px;
  background: var(--ui-control);
  overflow: hidden;
  position: relative;
}
.funnel-bar-fill {
  height: 100%;
  border-radius: 6px;
  background: var(--ui-btn);
  opacity: 0.88;
  transition: width 260ms var(--ui-ease);
}
.funnel-stat {
  text-align: right;
  font-size: 12px;
  color: var(--ui-text-secondary);
}
.funnel-stat strong {
  color: var(--ui-text-primary);
  font-weight: 650;
  margin-right: 4px;
}

/* 语义标签（中性底 + 小圆点） */
.tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 99px;
  font-size: 11.5px;
  font-weight: 560;
  background: var(--ui-control);
  color: var(--ui-text-secondary);
  white-space: nowrap;
}
.tag .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ui-text-tertiary);
}
.tag.ok {
  background: var(--ui-success-soft);
  color: var(--ui-success-text);
}
.tag.ok .dot {
  background: var(--ui-success);
}
.tag.warn {
  background: var(--ui-warning-soft);
  color: var(--ui-warning-text);
}
.tag.warn .dot {
  background: var(--ui-warning);
}
.tag.danger {
  background: var(--ui-danger-soft);
  color: var(--ui-danger-text);
}
.tag.danger .dot {
  background: var(--ui-danger);
}
.tag.info {
  background: var(--ui-info-soft);
  color: var(--ui-info-text);
}
.tag.info .dot {
  background: var(--ui-info);
}

/* 空状态 */
.empty-box {
  padding: 56px 24px;
  text-align: center;
  background: var(--ui-surface-sunken);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
.empty-box h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
}
.empty-box p {
  margin: 0;
  max-width: 46ch;
  color: var(--ui-text-secondary);
  font-size: 13px;
}

.analytics {
  --ui-shadow-tip: 0 8px 24px rgba(18, 18, 23, 0.16);
  --ch-win: #2f6fdb;
  --ch-mac-arm: #1d1d1f;
  --ch-mac-x64: #8e8e93;
  --ch-android: #2fa36b;
  --ch-ip: #d98a1c;
  --ch-login: #2fa36b;
  --ch-anon: #9a9aa3;
  font-family: var(--ui-font);
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--ui-text-primary);
}
:global(html[data-admin-theme="dark"]) .analytics {
  --ui-shadow-tip: 0 10px 28px rgba(0, 0, 0, 0.55);
  --ch-win: #6ea4ff;
  --ch-mac-arm: #e8e8ed;
  --ch-mac-x64: #787882;
  --ch-android: #4bc487;
  --ch-ip: #f0a93a;
  --ch-login: #4bc487;
  --ch-anon: #686873;
}
.analytics button {
  border: 0;
  cursor: pointer;
}
.analytics button:disabled {
  opacity: 0.6;
  cursor: default;
}
.num {
  font-variant-numeric: tabular-nums;
}
.mono {
  font-family: var(--ui-mono);
  font-size: 12px;
}
.game-id {
  color: var(--ui-text-tertiary);
  margin-left: 4px;
}
.excluded {
  border-top: 1px solid var(--ui-line);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
@media (max-width: 1160px) {
  .kpi-strip {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .kpi-cell:nth-child(4)::before {
    display: none;
  }
  .kpi-cell:nth-child(n + 4) {
    border-top: 1px solid var(--ui-line);
  }
  .grid-2,
  .grid-2-eq {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 860px) {
  .topbar {
    padding: 12px 16px;
  }
  .site-tabs {
    padding: 0 12px;
  }
  .content {
    padding: 16px;
  }
  .kpi-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .kpi-cell:nth-child(odd)::before {
    display: none;
  }
  .kpi-cell:nth-child(n + 3) {
    border-top: 1px solid var(--ui-line);
  }
  .funnel-step {
    grid-template-columns: 112px minmax(0, 1fr) 92px;
    gap: 8px;
  }
}
@media (max-width: 520px) {
  .kpi-strip {
    grid-template-columns: 1fr;
  }
  .kpi-cell::before {
    display: none;
  }
  .kpi-cell + .kpi-cell {
    border-top: 1px solid var(--ui-line);
  }
}
</style>
