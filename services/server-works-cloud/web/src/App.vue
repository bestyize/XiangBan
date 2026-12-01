<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import QRCode from 'qrcode';
import AuthModal from './components/AuthModal.vue';
import {
  configureAccountApi,
  ensureFreshToken,
  loadSavedSession,
  logoutSession,
  type AuthSession,
} from './lib/accountApi';
import {
  exportAndroidApk,
  fetchPublicConfig,
  formatFileSize,
  loadRecentWorks,
  pushRecentWork,
  uploadWorkFile,
  type PublicConfig,
  type PublishedWork,
  type RecentWorkItem,
} from './lib/cloudApi';

const SAMPLE_BOARD_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Q4 销售速览</title></head><body style="margin:0;padding:20px;font-family:-apple-system,'PingFang SC',sans-serif;background:#FAFAFA;color:#141414"><h3 style="margin:0 0 6px">Q4 销售速览</h3><p style="margin:0 0 16px;font-size:12px;color:#71717A">单文件 HTML 托管示例 · 手机秒开</p><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div style="background:#fff;padding:14px;border-radius:12px;border:1px solid #eee"><div style="font-size:11px;color:#71717A">GMV 成交</div><div style="font-size:20px;font-weight:700;margin-top:4px">¥284.6万</div></div><div style="background:#fff;padding:14px;border-radius:12px;border:1px solid #eee"><div style="font-size:11px;color:#71717A">待发货</div><div style="font-size:20px;font-weight:700;margin-top:4px;color:#E5484D">142 单</div></div></div></body></html>`;

const SAMPLE_QUIZ_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>每日一词抽测</title></head><body style="margin:0;padding:22px;font-family:-apple-system,'PingFang SC',sans-serif;background:#FAFAFA;color:#141414"><div style="font-size:12px;color:#71717A">每日一词 · 免登录</div><h2 style="margin:8px 0 4px">ubiquitous</h2><p style="font-size:13px;color:#52525B">Smartphones have become ____ in classrooms.</p><button onclick="this.textContent='✓ 回答正确：无处不在的';this.style.background='#15803D';this.style.color='#fff'" style="width:100%;padding:12px;border:0;border-radius:10px;background:#F2F2F2;font-size:14px;text-align:left;margin-top:12px;cursor:pointer">A. 无处不在的</button></body></html>`;

const config = ref<PublicConfig>({
  account_issuer: 'https://account.xiangban.xyz',
  account_client_id: 'xiaban-web',
  portal_url: 'https://xiaban.xyz',
  wildcard_domain: null,
  max_upload_mb: 50,
  apk_export_enabled: false,
});

const theme = ref<'light' | 'dark'>('light');
const session = ref<AuthSession | null>(null);
const authOpen = ref(false);
const pendingAction = ref<'link' | 'apk' | null>(null);

const fileInputRef = ref<HTMLInputElement | null>(null);
const selectedFile = ref<File | null>(null);
const dragOver = ref(false);
const expire = ref<'7d' | '30d' | 'forever'>('7d');
const password = ref('');

const stage = ref<'input' | 'working' | 'done'>('input');
const progressPct = ref(0);
const statusTitle = ref('正在生成独立网页链接…');
const statusSub = ref('校验文件与账号凭证…');

const published = ref<PublishedWork | null>(null);
const qrDataUrl = ref('');
const directApkOnly = ref(false);

const apkDrawerOpen = ref(false);
const apkAppName = ref('');
const apkOrient = ref<'portrait' | 'landscape'>('portrait');
const apkBuilding = ref(false);

const previewOpen = ref(false);
const recentItems = ref<RecentWorkItem[]>([]);
const toastText = ref('');
let toastTimer: ReturnType<typeof setTimeout> | null = null;

const fileExt = computed(() =>
  selectedFile.value?.name.toLowerCase().endsWith('.zip') ? 'ZIP' : 'HTML',
);

const authContextHint = computed(() => {
  if (pendingAction.value === 'link') return '登录后自动生成网页链接，已选文件不会丢失';
  if (pendingAction.value === 'apk') return '登录后自动导出离线 Android APK，已选文件不会丢失';
  return '';
});

const authSubmitLabel = computed(() => {
  if (pendingAction.value === 'link') return '登录并生成链接';
  if (pendingAction.value === 'apk') return '登录并导出 APK';
  return '登录';
});

function showToast(msg: string) {
  toastText.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastText.value = '';
  }, 2400);
}

function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme.value;
  try {
    localStorage.setItem('xb_works_cloud_theme', theme.value);
  } catch { /* ignore */ }
}

onMounted(async () => {
  try {
    const savedTheme = localStorage.getItem('xb_works_cloud_theme');
    if (savedTheme === 'dark' || savedTheme === 'light') {
      theme.value = savedTheme;
      document.documentElement.dataset.theme = savedTheme;
    }
  } catch { /* ignore */ }

  session.value = loadSavedSession();
  recentItems.value = loadRecentWorks();
  const cfg = await fetchPublicConfig();
  config.value = cfg;
  configureAccountApi(undefined, cfg.account_client_id);
});

function pickFile(f: File) {
  const lower = f.name.toLowerCase();
  if (!lower.endsWith('.html') && !lower.endsWith('.htm') && !lower.endsWith('.zip')) {
    showToast('仅支持上传 .html / .htm 或 .zip 文件');
    return;
  }
  if (f.size > config.value.max_upload_mb * 1024 * 1024) {
    showToast(`文件不能超过 ${config.value.max_upload_mb} MB`);
    return;
  }
  selectedFile.value = f;
}

function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  if (f) pickFile(f);
}

function onDrop(e: DragEvent) {
  dragOver.value = false;
  const f = e.dataTransfer?.files?.[0];
  if (f) pickFile(f);
}

function useSample(kind: 'board' | 'quiz') {
  const html = kind === 'board' ? SAMPLE_BOARD_HTML : SAMPLE_QUIZ_HTML;
  const name = kind === 'board' ? 'Q4-交互看板.html' : '英语高频词抽测.html';
  const f = new File([html], name, { type: 'text/html' });
  pickFile(f);
}

function resetAll() {
  selectedFile.value = null;
  published.value = null;
  qrDataUrl.value = '';
  directApkOnly.value = false;
  apkDrawerOpen.value = false;
  stage.value = 'input';
  if (fileInputRef.value) fileInputRef.value.value = '';
}

function openLogin(action: 'link' | 'apk' | null) {
  pendingAction.value = action;
  authOpen.value = true;
}

async function handleLogout() {
  await logoutSession(session.value);
  session.value = null;
  showToast('已退出登录');
}

async function onAuthSuccess(next: AuthSession) {
  session.value = next;
  authOpen.value = false;
  const action = pendingAction.value;
  pendingAction.value = null;
  if (action === 'link') {
    await runPublishLink();
  } else if (action === 'apk') {
    enterDirectApk();
  } else {
    showToast(`已登录：${next.user.username}`);
  }
}

async function ensureAuth(action: 'link' | 'apk'): Promise<string | null> {
  if (!session.value) {
    openLogin(action);
    return null;
  }
  try {
    const fresh = await ensureFreshToken(session.value);
    session.value = fresh;
    return fresh.accessToken;
  } catch {
    session.value = null;
    openLogin(action);
    return null;
  }
}

async function handlePublishClick() {
  if (!selectedFile.value) return;
  const token = await ensureAuth('link');
  if (!token) return;
  await runPublishLink(token);
}

async function runPublishLink(existingToken?: string) {
  if (!selectedFile.value) return;
  const token = existingToken || (await ensureAuth('link'));
  if (!token) return;

  stage.value = 'working';
  progressPct.value = 32;
  statusTitle.value = '正在生成独立网页链接…';
  statusSub.value = '校验文件结构并上传…';

  try {
    const res = await uploadWorkFile({
      file: selectedFile.value,
      expire: expire.value,
      password: password.value,
      accessToken: token,
    });
    progressPct.value = 100;
    published.value = res;
    directApkOnly.value = false;
    apkAppName.value = res.name.slice(0, 24);
    apkDrawerOpen.value = false;
    qrDataUrl.value = await QRCode.toDataURL(res.url, { width: 140, margin: 1 });
    recentItems.value = pushRecentWork({
      slug: res.slug,
      name: res.name,
      url: res.url,
      createdAt: Date.now(),
    });
    stage.value = 'done';
    showToast('网页链接已生成');
  } catch (e) {
    stage.value = 'input';
    const err = e as Error & { status?: number };
    if (err.status === 401) {
      session.value = null;
      openLogin('link');
    } else {
      showToast(err.message || '生成失败，请重试');
    }
  }
}

async function handleDirectApkClick() {
  if (!selectedFile.value) return;
  const token = await ensureAuth('apk');
  if (!token) return;
  enterDirectApk();
}

function enterDirectApk() {
  if (!selectedFile.value) return;
  published.value = null;
  directApkOnly.value = true;
  apkAppName.value = selectedFile.value.name.replace(/\.(html|htm|zip)$/i, '').slice(0, 24);
  apkDrawerOpen.value = true;
  stage.value = 'done';
}

async function handleBuildApk() {
  const token = await ensureAuth('apk');
  if (!token) return;
  apkBuilding.value = true;
  try {
    const { blob, filename } = await exportAndroidApk({
      slug: published.value?.slug,
      file: published.value ? undefined : (selectedFile.value || undefined),
      appName: apkAppName.value.trim() || '小伴作品',
      orientation: apkOrient.value,
      accessToken: token,
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`已下载 ${filename}`);
  } catch (e) {
    const err = e as Error & { status?: number };
    if (err.status === 401) {
      session.value = null;
      openLogin('apk');
    } else {
      showToast(err.message || '导出 APK 失败');
    }
  } finally {
    apkBuilding.value = false;
  }
}

async function copyUrl(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    showToast('已复制链接');
  } catch {
    showToast('复制失败，请手动复制');
  }
}

const doneSubtitle = computed(() => {
  if (directApkOnly.value) return '未生成公开网页链接 · 独立证书离线封装';
  if (!published.value) return '';
  const expText =
    expire.value === 'forever' ? '长期有效' : expire.value === '30d' ? '30 天内有效' : '7 天内有效';
  return `${expText} · ${published.value.has_password ? '已设访问密码' : '免密秒开'}`;
});
</script>

<template>
  <header class="topbar">
    <div class="brand">
      <span class="brand-mark">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
          <path d="M12 3l1.9 5.3L19 10l-5.1 1.7L12 17l-1.9-5.3L5 10l5.1-1.7z" />
          <circle cx="19" cy="18" r="2" fill="currentColor" stroke="none" />
        </svg>
      </span>
      <span>小伴作品云</span>
    </div>

    <div class="top-actions">
      <a
        class="ghost-btn"
        :href="config.portal_url"
        target="_blank"
        rel="noopener"
        title="前往小伴产品总站 xiaban.xyz"
      >
        小伴门户 ↗
      </a>
      <button type="button" class="ghost-btn" title="切换深浅模式" @click="toggleTheme">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
        <span>{{ theme === 'dark' ? '深色' : '浅色' }}</span>
      </button>

      <button v-if="!session" type="button" class="login-chip" @click="openLogin(null)">登录</button>
      <button
        v-else
        type="button"
        class="user-chip"
        title="点击退出当前相伴账号"
        @click="handleLogout"
      >
        <span class="user-av">{{ session.user.username.slice(0, 1) }}</span>
        <span>{{ session.user.username }}</span>
        <span v-if="session.user.account_id" class="mono uid-tag">#{{ session.user.account_id }}</span>
      </button>
    </div>
  </header>

  <main class="main">
    <div class="hero">
      <h1>拖入 HTML 或 ZIP，3 秒出网页 / 安卓 App</h1>
      <p>生成微信秒开链接，也可一键打包成离线 Android APK</p>
    </div>

    <section class="card">
      <!-- 状态 1：选文件 / 拖拽 -->
      <div v-if="stage === 'input'" class="pane">
        <input ref="fileInputRef" type="file" accept=".html,.htm,.zip" hidden @change="onFileChange" />

        <div
          v-if="!selectedFile"
          class="dropzone"
          :class="{ 'is-dragover': dragOver }"
          @click="fileInputRef?.click()"
          @dragover.prevent="dragOver = true"
          @dragleave="dragOver = false"
          @drop.prevent="onDrop"
        >
          <div class="drop-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M12 16V4m0 0-4 4m4-4 4 4" />
              <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
            </svg>
          </div>
          <div class="drop-title">点击选择，或把文件拖到这里</div>
          <div class="drop-sub">
            支持单文件 <span class="mono">.html</span> 与协议 2 <span class="mono">.zip</span> · 最大 {{ config.max_upload_mb }} MB
          </div>
        </div>

        <div v-else class="file-bar">
          <div class="file-badge">{{ fileExt }}</div>
          <div class="file-info">
            <div class="file-name">{{ selectedFile.name }}</div>
            <div class="file-meta mono">{{ formatFileSize(selectedFile.size) }} · 就绪</div>
          </div>
          <button type="button" class="ghost-btn" @click="resetAll">重选</button>
        </div>

        <div v-if="!selectedFile" class="sample-row">
          <span>没有文件？试一下：</span>
          <button type="button" class="sample-chip" @click="useSample('board')">Q4 交互看板.html</button>
          <button type="button" class="sample-chip" @click="useSample('quiz')">英语抽测卡.html</button>
        </div>

        <div class="opts-row">
          <select v-model="expire" class="flat-input" title="链接有效期">
            <option value="7d">7 天有效</option>
            <option value="30d">30 天有效</option>
            <option value="forever">长期有效</option>
          </select>
          <input
            v-model="password"
            type="text"
            class="flat-input mono"
            maxlength="32"
            placeholder="访问密码（选填，留空免密直开）"
          />
        </div>

        <div class="action-row">
          <button type="button" class="btn-primary" :disabled="!selectedFile" @click="handlePublishClick">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
            生成网页链接
          </button>
          <button
            type="button"
            class="btn-secondary"
            :disabled="!selectedFile"
            title="不生成公开链接，直接打包为手机可安装的离线 APK"
            @click="handleDirectApkClick"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="5" y="2" width="14" height="20" rx="2.5" />
              <path d="M12 18h.01M9 10l3 3 3-3M12 7v6" />
            </svg>
            直接导 APK
          </button>
        </div>

        <div v-if="!session" class="auth-hint">需登录相伴账号后生成 · 选好文件点击按钮自动弹出登录</div>
      </div>

      <!-- 状态 2：处理中 -->
      <div v-else-if="stage === 'working'" class="progress-box">
        <strong style="font-size: 15px">{{ statusTitle }}</strong>
        <div class="progress-track">
          <div class="progress-fill" :style="{ width: `${progressPct}%` }"></div>
        </div>
        <span class="mono" style="font-size: 12px; color: var(--text-3)">{{ statusSub }}</span>
      </div>

      <!-- 状态 3：完成交付卡 -->
      <div v-else class="pane">
        <div class="done-head">
          <div class="ok-dot">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </div>
          <div style="min-width: 0; flex: 1">
            <div style="font-weight: 600; font-size: 15px">
              {{ directApkOnly ? '已就绪 · 导出离线 Android APK' : '网页已上线，可直接发微信' }}
            </div>
            <div style="font-size: 12px; color: var(--text-3)">{{ doneSubtitle }}</div>
          </div>
          <button type="button" class="ghost-btn" @click="resetAll">再传一个</button>
        </div>

        <template v-if="published && !directApkOnly">
          <div class="link-box">
            <span class="link-text">{{ published.url }}</span>
            <button type="button" class="copy-pill" @click="copyUrl(published.url)">复制链接</button>
          </div>

          <div class="qr-strip">
            <img v-if="qrDataUrl" :src="qrDataUrl" class="qr-img" alt="扫码打开作品" />
            <div class="qr-meta">
              <div style="font-size: 12.5px; color: var(--text-2)">手机微信扫码直接打开，免下载免登录</div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap">
                <button type="button" class="btn-secondary sm" @click="previewOpen = true">立即预览</button>
                <a class="btn-secondary sm" :href="published.url" target="_blank" rel="noopener">新窗口打开 ↗</a>
                <button type="button" class="btn-secondary sm" @click="apkDrawerOpen = !apkDrawerOpen">
                  同时导出 APK
                </button>
              </div>
            </div>
          </div>
        </template>

        <div v-if="apkDrawerOpen" class="apk-drawer">
          <div style="display: flex; align-items: center; justify-content: space-between; font-size: 13px; font-weight: 600">
            <span>导出离线 Android APK</span>
            <span style="font-size: 11.5px; font-weight: 400; color: var(--text-3)">独立证书签名 · 仅本人下载</span>
          </div>
          <div class="opts-row apk-opts">
            <input v-model="apkAppName" type="text" class="flat-input" maxlength="24" placeholder="手机桌面显示的应用名" />
            <div class="seg-2">
              <button type="button" :aria-pressed="apkOrient === 'portrait'" @click="apkOrient = 'portrait'">竖屏</button>
              <button type="button" :aria-pressed="apkOrient === 'landscape'" @click="apkOrient = 'landscape'">横屏</button>
            </div>
          </div>
          <button type="button" class="btn-primary sm-h" :disabled="apkBuilding" @click="handleBuildApk">
            {{ apkBuilding ? '修补模板壳并 V2 签名中…' : '打包并下载 .apk' }}
          </button>
        </div>
      </div>
    </section>

    <section v-if="recentItems.length" class="recent-box">
      <div class="recent-title">
        <span>本机最近生成</span>
        <span>仅存于当前浏览器</span>
      </div>
      <div class="recent-list">
        <div v-for="item in recentItems" :key="item.slug" class="recent-item">
          <strong class="recent-name">{{ item.name }}</strong>
          <a class="url mono" :href="item.url" target="_blank" rel="noopener">{{ item.url.replace(/^https?:\/\//, '') }}</a>
          <button type="button" class="ghost-btn sm-btn" @click="copyUrl(item.url)">复制</button>
        </div>
      </div>
    </section>
  </main>

  <footer class="portal-foot">
    <a class="portal-link" :href="config.portal_url" target="_blank" rel="noopener">
      <span>想用 AI 直接生成 HTML 或小游戏？去</span>
      <strong>小伴门户 xiaban.xyz →</strong>
    </a>
  </footer>

  <AuthModal
    :open="authOpen"
    :context-hint="authContextHint"
    :submit-label="authSubmitLabel"
    @close="authOpen = false; pendingAction = null"
    @success="onAuthSuccess"
  />

  <div v-if="previewOpen && published" class="modal-bg" @click.self="previewOpen = false">
    <div class="preview-phone">
      <div class="preview-bar">
        <span class="mono" style="color: var(--text-2)">{{ published.url.replace(/^https?:\/\//, '') }}</span>
        <button type="button" class="ghost-btn" @click="previewOpen = false">关闭</button>
      </div>
      <iframe class="preview-frame" :src="published.url"></iframe>
    </div>
  </div>

  <div class="toast" :class="{ 'is-show': Boolean(toastText) }">{{ toastText }}</div>
</template>

<style scoped>
.topbar {
  width: 100%; max-width: 880px; margin: 0 auto; padding: 18px 20px;
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
}
.brand { display: flex; align-items: center; gap: 9px; font-weight: 600; font-size: 15px; }
.brand-mark {
  width: 28px; height: 28px; border-radius: 8px;
  background: linear-gradient(155deg, var(--accent-hi), var(--accent));
  color: #fff; display: grid; place-items: center;
}
.top-actions { display: flex; align-items: center; gap: 6px; }
.ghost-btn {
  height: 32px; padding: 0 10px; border-radius: 9px; font-size: 12.5px;
  color: var(--text-2); display: inline-flex; align-items: center; gap: 5px;
  text-decoration: none; white-space: nowrap; transition: background .14s, color .14s;
}
.ghost-btn:hover { background: var(--subtle); color: var(--text); }
.ghost-btn.sm-btn { height: 26px; padding: 0 8px; }

.login-chip {
  height: 32px; padding: 0 13px; border-radius: 999px;
  background: var(--text); color: var(--surface); font-size: 12.5px; font-weight: 500;
}
.login-chip:hover { opacity: 0.88; }
.user-chip {
  height: 32px; padding: 0 10px 0 4px; border-radius: 999px; background: var(--subtle);
  font-size: 12.5px; font-weight: 500; display: inline-flex; align-items: center; gap: 7px;
}
.user-chip:hover { background: var(--hover); }
.user-av {
  width: 24px; height: 24px; border-radius: 50%; background: var(--accent);
  color: #fff; font-size: 11px; font-weight: 600; display: grid; place-items: center;
}
.uid-tag { font-size: 11px; color: var(--text-3); }

.main {
  flex: 1; width: 100%; max-width: 560px; margin: 0 auto;
  padding: 20px 18px 36px; display: flex; flex-direction: column; justify-content: center; gap: 18px;
}
.hero { text-align: center; display: flex; flex-direction: column; gap: 8px; }
.hero h1 { margin: 0; font-size: 26px; line-height: 1.28; letter-spacing: -0.02em; font-weight: 700; }
.hero p { margin: 0; font-size: 13.5px; color: var(--text-2); }

.card {
  background: var(--surface); border: 1px solid var(--line); border-radius: 20px;
  padding: 20px; box-shadow: var(--shadow);
}
.pane { display: flex; flex-direction: column; gap: 16px; }

.dropzone {
  border: 1.5px dashed var(--line-strong); border-radius: 16px; padding: 34px 20px;
  background: var(--bg); display: flex; flex-direction: column; align-items: center;
  text-align: center; gap: 10px; cursor: pointer; transition: border-color .16s, background .16s;
}
.dropzone:hover, .dropzone.is-dragover { border-color: var(--accent); background: var(--accent-soft); }
.drop-icon {
  width: 44px; height: 44px; border-radius: 13px; background: var(--surface);
  border: 1px solid var(--line); display: grid; place-items: center;
}
.drop-title { font-size: 14.5px; font-weight: 600; }
.drop-sub { font-size: 12.5px; color: var(--text-3); }

.file-bar { display: flex; align-items: center; gap: 11px; padding: 12px 14px; border-radius: 14px; background: var(--subtle); }
.file-badge {
  width: 36px; height: 36px; border-radius: 10px; background: var(--surface);
  color: var(--accent-ink); font-family: var(--font-mono); font-size: 11px; font-weight: 700;
  display: grid; place-items: center; flex: none;
}
.file-info { min-width: 0; flex: 1; }
.file-name { font-weight: 600; font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.file-meta { font-size: 12px; color: var(--text-3); }

.sample-row { display: flex; align-items: center; justify-content: center; gap: 6px; flex-wrap: wrap; font-size: 12px; color: var(--text-3); }
.sample-chip { height: 26px; padding: 0 10px; border-radius: 999px; background: var(--subtle); color: var(--text-2); font-size: 12px; }
.sample-chip:hover { background: var(--hover); color: var(--text); }

.opts-row { display: grid; grid-template-columns: 128px minmax(0, 1fr); gap: 8px; }
.opts-row.apk-opts { grid-template-columns: 1fr 132px; }
.flat-input {
  width: 100%; height: 38px; padding: 0 12px; border-radius: 11px;
  background: var(--subtle); border: 1px solid transparent; font-size: 13px;
}
.flat-input:focus { border-color: var(--accent); background: var(--surface); outline: none; }

.action-row { display: grid; grid-template-columns: 1.45fr 1fr; gap: 8px; }
.btn-primary {
  height: 42px; padding: 0 16px; border-radius: 12px; background: var(--accent); color: #fff;
  font-size: 13.5px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; gap: 7px;
}
.btn-primary.sm-h { height: 38px; }
.btn-primary:hover:not(:disabled) { background: var(--accent-hover); }
.btn-primary:disabled { opacity: 0.45; cursor: not-allowed; }

.btn-secondary {
  height: 42px; padding: 0 14px; border-radius: 12px; background: var(--subtle); color: var(--text);
  font-size: 13px; font-weight: 500; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  text-decoration: none;
}
.btn-secondary.sm { height: 32px; padding: 0 11px; font-size: 12.5px; border-radius: 9px; }
.btn-secondary:hover:not(:disabled) { background: var(--hover); }
.btn-secondary:disabled { opacity: 0.45; cursor: not-allowed; }

.auth-hint { text-align: center; font-size: 12px; color: var(--text-3); margin-top: -6px; }

.progress-box { padding: 28px 12px; display: flex; flex-direction: column; align-items: center; gap: 14px; }
.progress-track { width: 100%; max-width: 320px; height: 6px; border-radius: 999px; background: var(--subtle); overflow: hidden; }
.progress-fill { height: 100%; border-radius: 999px; background: var(--accent); transition: width .35s ease; }

.done-head { display: flex; align-items: center; gap: 10px; }
.ok-dot { width: 34px; height: 34px; border-radius: 10px; background: var(--ok-soft); color: var(--ok); display: grid; place-items: center; flex: none; }
.link-box { display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 13px; border-radius: 12px; background: var(--subtle); }
.link-text { flex: 1; min-width: 0; font-family: var(--font-mono); font-size: 13px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.copy-pill { height: 32px; padding: 0 13px; border-radius: 9px; background: var(--text); color: var(--surface); font-size: 12.5px; font-weight: 500; flex: none; }

.qr-strip { display: flex; align-items: center; gap: 14px; padding: 12px 14px; border-radius: 14px; border: 1px solid var(--line); background: var(--bg); }
.qr-img { width: 72px; height: 72px; border-radius: 10px; background: #fff; padding: 4px; border: 1px solid rgba(0, 0, 0, 0.08); flex: none; }
.qr-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }

.apk-drawer { display: flex; flex-direction: column; gap: 10px; padding: 14px; border-radius: 14px; background: var(--bg); border: 1px solid var(--line); }
.seg-2 { display: grid; grid-template-columns: 1fr 1fr; padding: 3px; border-radius: 10px; background: var(--subtle); gap: 3px; }
.seg-2 button { height: 30px; border-radius: 8px; font-size: 12.5px; color: var(--text-2); }
.seg-2 button[aria-pressed="true"] { background: var(--surface); color: var(--text); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08); }

.recent-box { display: flex; flex-direction: column; gap: 8px; }
.recent-title { font-size: 12px; color: var(--text-3); padding: 0 4px; display: flex; justify-content: space-between; }
.recent-list { display: flex; flex-direction: column; gap: 6px; }
.recent-item { display: flex; align-items: center; gap: 10px; padding: 10px 13px; border-radius: 13px; background: var(--surface); border: 1px solid var(--line); font-size: 12.5px; }
.recent-name { white-space: nowrap; max-width: 140px; overflow: hidden; text-overflow: ellipsis; }
.recent-item .url { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-3); text-decoration: none; }
.recent-item .url:hover { color: var(--text); }

.portal-foot { width: 100%; max-width: 560px; margin: 0 auto; padding: 0 18px 26px; text-align: center; }
.portal-link {
  display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 999px;
  background: var(--surface); border: 1px solid var(--line); font-size: 12px; color: var(--text-2); text-decoration: none;
}
.portal-link:hover { border-color: var(--line-strong); color: var(--text); background: var(--subtle); }
.portal-link strong { color: var(--accent-ink); font-weight: 600; }

.modal-bg {
  position: fixed; inset: 0; background: rgba(0, 0, 0, 0.36); backdrop-filter: blur(3px);
  display: flex; align-items: center; justify-content: center; padding: 16px; z-index: 60;
}
.preview-phone {
  width: 375px; max-width: 100%; height: 600px; max-height: 88dvh; border-radius: 26px;
  background: var(--surface); border: 1px solid var(--line); box-shadow: 0 24px 64px rgba(0, 0, 0, 0.28);
  overflow: hidden; display: flex; flex-direction: column;
}
.preview-bar { height: 44px; padding: 0 14px; border-bottom: 1px solid var(--line); display: flex; align-items: center; justify-content: space-between; font-size: 12px; }
.preview-frame { flex: 1; border: 0; width: 100%; background: #fff; }

.toast {
  position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%) translateY(14px);
  padding: 9px 15px; border-radius: 999px; background: var(--text); color: var(--surface);
  font-size: 12.5px; font-weight: 500; opacity: 0; pointer-events: none; transition: all .18s ease; z-index: 90; white-space: nowrap;
}
.toast.is-show { opacity: 1; transform: translateX(-50%) translateY(0); }

@media (max-width: 520px) {
  .hero h1 { font-size: 22px; }
  .opts-row, .opts-row.apk-opts, .action-row { grid-template-columns: 1fr; }
  .card { padding: 16px; }
}
</style>
