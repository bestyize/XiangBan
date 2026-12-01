<script setup lang="ts">
import { onMounted, ref } from 'vue';
import {
  BRAND_ICON_URL,
  CONTACT_URL,
  FOOTER_LINKS,
} from '../data/products';
import { isInternalPortalUrl, navigate, toInternalPath } from '../lib/router';
import { toast } from '../lib/toast';

interface ServiceCard {
  id: string;
  title: string;
  lead: string;
  points: string[];
  mode: string;
}

const TEAM_COMPANIES = ['腾讯', '阿里巴巴', '字节跳动', '美团', '拼多多', '小红书'];

const SERVICES: ServiceCard[] = [
  {
    id: 'consulting',
    title: '团队 / 个人技术顾问',
    lead: '带着具体架构、选型或报错问题来聊，直接给出可落地的工程判断。',
    points: [
      '系统架构、技术栈与 AI 落地路径选型诊断',
      '开发环境、模型配置与疑难报错一对一排查',
      '小团队代码评审与定向技术跟踪简报',
    ],
    mode: '个人 / 团队均可',
  },
  {
    id: 'workflow',
    title: 'AI 与自动化工作流搭建',
    lead: '把高频重复的手工流程做成稳定可跑的自动化链路，按真实样本验收。',
    points: [
      'Claude / Codex / MCP 与专属 Agent Skill 编排',
      '电商商品表、图片核对与表格资料自动化处理',
      '目标环境实机跑通、操作说明与上手带练',
    ],
    mode: '按脱敏样本验收',
  },
  {
    id: 'custom',
    title: '定制软件与工具开发',
    lead: '定制可长期稳定运行的效率工具、跨端客户端与全栈业务系统。',
    points: [
      '买断式离线效率工具与本地业务看板定制',
      'Win / macOS 桌面端、Android 客户端与签名打包',
      'Rust / PostgreSQL / Vue 全栈 Web 服务交付',
    ],
    mode: '书面范围与售后',
  },
];

const copiedKey = ref<string | null>(null);
let copiedTimer: number | null = null;

function onPortalLinkClick(e: MouseEvent, href: string) {
  if (!isInternalPortalUrl(href)) return;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  navigate(toInternalPath(href));
}

async function copyContact(key: string, label: string, value: string) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(value);
    } else {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    toast(`已复制${label}：${value}`);
    copiedKey.value = key;
    if (copiedTimer) window.clearTimeout(copiedTimer);
    copiedTimer = window.setTimeout(() => {
      copiedKey.value = null;
    }, 1800);
  } catch {
    toast(`请手动复制${label}：${value}`);
  }
}

onMounted(() => {
  document.title = '技术服务 · 顾问、工作流搭建与软件定制 | xiaban.xyz';
});
</script>

<template>
  <div class="service-page">
    <header class="topbar">
      <div class="topbar-in">
        <div class="brand-crumb">
          <a href="/" class="brand-home" aria-label="返回小伴产品矩阵首页" @click="onPortalLinkClick($event, '/')">
            <img :src="BRAND_ICON_URL" alt="小伴图标" width="28" height="28" />
            <span>小伴</span>
          </a>
          <span class="crumb-sep" aria-hidden="true">/</span>
          <span class="crumb-current">技术服务</span>
          <span class="route-chip">xiaban.xyz/service</span>
        </div>
        <div class="top-actions">
          <a class="top-link" href="/" @click="onPortalLinkClick($event, '/')">产品矩阵</a>
          <a class="top-cta" :href="CONTACT_URL" target="_blank" rel="noopener noreferrer">联系我们 ↗</a>
        </div>
      </div>
    </header>

    <main class="service-main">
      <div class="wrap">
        <header class="page-head">
          <div class="head-left">
            <h1>技术服务</h1>
            <p class="head-sub">面向个人与团队，一线工程师直接对接交付、不层层转包，书面确认范围后开工。</p>
          </div>
          <div class="pedigree-box">
            <p class="pedigree-caption"><strong>985 高校硕士</strong> · 核心及协作团队背景</p>
            <div class="company-list" aria-label="团队背景企业">
              <span v-for="company in TEAM_COMPANIES" :key="company" class="company-tag">{{ company }}</span>
            </div>
          </div>
        </header>

        <section class="cards-grid" aria-label="三类核心技术服务">
          <article v-for="svc in SERVICES" :key="svc.id" class="svc-card">
            <div class="svc-card-top">
              <h2>{{ svc.title }}</h2>
              <p class="svc-lead">{{ svc.lead }}</p>
              <ul class="svc-points">
                <li v-for="pt in svc.points" :key="pt">
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                  <span>{{ pt }}</span>
                </li>
              </ul>
            </div>
            <div class="svc-card-foot">
              <span class="svc-mode">{{ svc.mode }}</span>
              <a class="svc-cta" :href="CONTACT_URL" target="_blank" rel="noopener noreferrer">联系我们 ↗</a>
            </div>
          </article>
        </section>

        <section class="contact-dock" aria-label="联系方式">
          <div class="dock-info">
            <h3>联系我们</h3>
            <p>添加请备注「技术服务」及方向（顾问 / 工作流 / 软件定制），沟通后书面报价。</p>
          </div>
          <div class="dock-actions">
            <button
              type="button"
              class="dock-copy"
              :class="{ 'is-copied': copiedKey === 'wechat' }"
              @click="copyContact('wechat', '微信号', 'sdjz00')"
            >
              <span class="dock-copy-k">微信</span>
              <span class="dock-copy-v">sdjz00</span>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" stroke="currentColor" stroke-width="1.5" />
                <path d="M10.5 5.5V3.9C10.5 3.13 9.87 2.5 9.1 2.5H3.9C3.13 2.5 2.5 3.13 2.5 3.9V9.1C2.5 9.87 3.13 10.5 3.9 10.5H5.5" stroke="currentColor" stroke-width="1.5" />
              </svg>
            </button>
            <button
              type="button"
              class="dock-copy"
              :class="{ 'is-copied': copiedKey === 'qq' }"
              @click="copyContact('qq', 'QQ 号', '728223384')"
            >
              <span class="dock-copy-k">QQ</span>
              <span class="dock-copy-v">728223384</span>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" stroke="currentColor" stroke-width="1.5" />
                <path d="M10.5 5.5V3.9C10.5 3.13 9.87 2.5 9.1 2.5H3.9C3.13 2.5 2.5 3.13 2.5 3.9V9.1C2.5 9.87 3.13 10.5 3.9 10.5H5.5" stroke="currentColor" stroke-width="1.5" />
              </svg>
            </button>
            <a class="dock-link" :href="CONTACT_URL" target="_blank" rel="noopener noreferrer">
              <span>前往联系我们页</span>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M4.5 11.5L11.5 4.5M11.5 4.5H6M11.5 4.5V10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </a>
          </div>
        </section>
      </div>
    </main>

    <div class="wrap">
      <footer class="footer">
        <span>© 小伴 · xiaban.xyz</span>
        <div class="footer-links">
          <a
            v-for="link in FOOTER_LINKS"
            :key="link.label"
            :href="link.url"
            :target="isInternalPortalUrl(link.url) ? undefined : '_blank'"
            :rel="isInternalPortalUrl(link.url) ? undefined : 'noopener noreferrer'"
            @click="onPortalLinkClick($event, link.url)"
          >
            {{ link.label }}
          </a>
        </div>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.service-page {
  min-height: 100vh;
  background: var(--canvas);
  color: var(--ink);
  display: flex;
  flex-direction: column;
}

.topbar {
  position: sticky;
  top: 0;
  z-index: 60;
  background: rgba(250, 248, 245, 0.88);
  backdrop-filter: blur(18px) saturate(1.4);
  -webkit-backdrop-filter: blur(18px) saturate(1.4);
  border-bottom: 1px solid var(--line);
}
.topbar-in {
  max-width: 1120px;
  margin: 0 auto;
  padding: 0 24px;
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.brand-crumb {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.brand-home {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font-size: 16px;
  font-weight: 740;
  letter-spacing: -0.02em;
}
.brand-home img {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  box-shadow: 0 3px 10px rgba(242, 92, 114, 0.24);
}
.crumb-sep {
  color: var(--ink-3);
  font-size: 13px;
}
.crumb-current {
  font-size: 14px;
  font-weight: 620;
  color: var(--ink);
  white-space: nowrap;
}
.route-chip {
  font-family: var(--mono);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ink-3);
  background: var(--canvas-soft);
  border: 1px solid var(--line);
  padding: 2px 9px;
  border-radius: 999px;
  white-space: nowrap;
}
.top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.top-link {
  height: 34px;
  padding: 0 12px;
  border-radius: 999px;
  font-size: 13px;
  color: var(--ink-2);
  display: inline-flex;
  align-items: center;
  transition: color 0.16s, background 0.16s;
  white-space: nowrap;
}
.top-link:hover {
  color: var(--ink);
  background: rgba(24, 23, 26, 0.05);
}
.top-cta {
  height: 34px;
  padding: 0 15px;
  border-radius: 999px;
  background: var(--ink);
  color: #ffffff;
  font-size: 13px;
  font-weight: 620;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  transition: background 0.16s, transform 0.16s;
  white-space: nowrap;
}
.top-cta:hover {
  background: #2e2b33;
  transform: translateY(-1px);
}

.wrap {
  width: min(1120px, calc(100% - 48px));
  margin: 0 auto;
}

.service-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 36px 0 32px;
}

.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  flex-wrap: wrap;
  margin-bottom: 28px;
}
.head-left {
  max-width: 540px;
}
.head-left h1 {
  font-size: clamp(26px, 3vw, 34px);
  line-height: 1.22;
  letter-spacing: -0.028em;
  font-weight: 760;
  color: var(--ink);
}
.head-sub {
  margin-top: 8px;
  font-size: 14.5px;
  color: var(--ink-2);
  line-height: 1.6;
}

.pedigree-box {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}
.pedigree-caption {
  font-size: 12.5px;
  color: #68636d;
}
.pedigree-caption strong {
  color: var(--ink);
  font-weight: 650;
}
.company-list {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}
.company-tag {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink-2);
  background: var(--canvas-soft);
  border: 1px solid var(--line);
  padding: 4px 10px;
  border-radius: 8px;
}

.cards-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
}
.svc-card {
  background: var(--surface);
  border: 1px solid var(--line-strong);
  border-radius: 16px;
  padding: 26px 24px 22px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 22px;
  transition: border-color 0.18s var(--ease), transform 0.2s var(--ease);
}
.svc-card:hover {
  border-color: var(--ink);
  transform: translateY(-2px);
}
.svc-card-top h2 {
  font-size: 20px;
  line-height: 1.3;
  letter-spacing: -0.02em;
  font-weight: 740;
  color: var(--ink);
}
.svc-lead {
  margin-top: 8px;
  font-size: 14px;
  color: var(--ink-2);
  line-height: 1.55;
}
.svc-points {
  list-style: none;
  margin-top: 20px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
  display: grid;
  gap: 11px;
}
.svc-points li {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  font-size: 14px;
  color: var(--ink);
  line-height: 1.5;
}
.svc-points svg {
  flex-shrink: 0;
  margin-top: 3px;
  color: #c22947;
}
.svc-card-foot {
  padding-top: 16px;
  border-top: 1px solid var(--line);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.svc-mode {
  font-size: 12.5px;
  color: #68636d;
}
.svc-cta {
  height: 36px;
  padding: 0 14px;
  border-radius: 999px;
  background: var(--canvas-soft);
  border: 1px solid var(--line-strong);
  font-size: 13px;
  font-weight: 640;
  color: var(--ink);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  transition: background 0.15s var(--ease), color 0.15s var(--ease), border-color 0.15s var(--ease);
  white-space: nowrap;
}
.svc-cta:hover {
  background: var(--ink);
  color: #ffffff;
  border-color: var(--ink);
}

.contact-dock {
  margin-top: 20px;
  background: #18171a;
  color: #faf8f5;
  border: 1px solid rgba(250, 248, 245, 0.14);
  border-radius: 16px;
  padding: 18px 22px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
}
.dock-info h3 {
  font-size: 16px;
  font-weight: 700;
  color: #faf8f5;
}
.dock-info p {
  margin-top: 2px;
  font-size: 13px;
  color: #c9c4ce;
}
.dock-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.dock-copy {
  height: 40px;
  padding: 0 14px;
  border-radius: 999px;
  background: #25232a;
  border: 1px solid rgba(250, 248, 245, 0.14);
  color: #faf8f5;
  font-size: 13px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  transition: border-color 0.15s var(--ease), background 0.15s var(--ease);
}
.dock-copy:hover {
  border-color: rgba(250, 248, 245, 0.36);
  background: #302e37;
}
.dock-copy.is-copied {
  border-color: #4ade80;
  color: #4ade80;
}
.dock-copy-k {
  color: #c9c4ce;
  font-size: 12px;
}
.dock-copy.is-copied .dock-copy-k {
  color: #4ade80;
}
.dock-copy-v {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  font-weight: 650;
  font-size: 13px;
}
.dock-link {
  height: 40px;
  padding: 0 18px;
  border-radius: 999px;
  background: #faf8f5;
  color: #18171a;
  font-size: 13.5px;
  font-weight: 650;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: opacity 0.15s var(--ease), transform 0.15s var(--ease);
  white-space: nowrap;
}
.dock-link:hover {
  opacity: 0.92;
  transform: translateY(-1px);
}

.footer {
  border-top: 1px solid var(--line);
  padding: 18px 0 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  font-size: 12.5px;
  color: var(--ink-3);
}
.footer-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
}
.footer-links a:hover {
  color: var(--ink);
}

@media (max-width: 960px) {
  .cards-grid {
    grid-template-columns: 1fr;
  }
  .pedigree-box {
    align-items: flex-start;
  }
  .company-list {
    justify-content: flex-start;
  }
}

@media (max-width: 640px) {
  .wrap {
    width: calc(100% - 32px);
  }
  .topbar-in {
    padding: 0 16px;
  }
  .top-link,
  .route-chip {
    display: none;
  }
  .service-main {
    padding: 24px 0 28px;
  }
  .contact-dock {
    padding: 18px 16px;
  }
  .dock-actions {
    width: 100%;
    flex-direction: column;
    align-items: stretch;
  }
  .dock-copy,
  .dock-link {
    justify-content: center;
  }
}
</style>
