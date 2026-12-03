<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  completeRegistration,
  configureAccountApi,
  fetchAuthMethods,
  loadSavedSession,
  loginWithCode,
  loginWithPassword,
  logoutSession,
  sendVerifyCode,
  type AuthMethods,
  type AuthSession,
} from './lib/accountApi';
import { flushAnalytics, setAnalyticsUser, track } from './lib/analytics';
import {
  addCustomOption,
  castVote,
  createPoll,
  createProposal,
  fetchRuntimeConfig,
  getPollDetail,
  listPolls,
  listProposals,
  postComment,
  toggleCommentLike,
  togglePollLike,
  toggleProposalUpvote,
  type CommentSort,
  type FeedSort,
  type FeedView,
  type PollDetail,
  type PollSummary,
  type PollType,
  type ProposalItem,
} from './lib/voteApi';

const KEYS = ['A', 'B', 'C', 'D', 'E', 'F'];
const TYPE_LABEL: Record<PollType, string> = {
  single: '单选',
  pk: '二元 PK',
  multi: '多选',
  rating: '评分',
};
const SORT_LABELS: Record<FeedSort, string> = {
  featured: '推荐',
  hot: '最热',
  discussed: '热议',
  closing: '将截止',
};
const CMT_SORT_LABELS: Record<CommentSort, string> = {
  likes: '高赞',
  latest: '最新',
};

const theme = ref<'light' | 'dark'>('light');
const session = ref<AuthSession | null>(loadSavedSession());
const publicBaseUrl = ref(typeof location !== 'undefined' ? location.origin : 'https://toupiao.xiaban.xyz');
const authMethods = ref<AuthMethods>({ email: true, phone: false });

const view = ref<FeedView>('all');
const search = ref('');
const sort = ref<FeedSort>('featured');
const feedSortOpen = ref(false);

const routePollId = ref<string | null>(null);
const polls = ref<PollSummary[]>([]);
const allPollsCache = ref<PollSummary[]>([]);
const loadingFeed = ref(false);
const activePoll = ref<PollDetail | null>(null);
const loadingDetail = ref(false);
const commentSort = ref<CommentSort>('likes');
const cmtSortOpen = ref(false);

const proposals = ref<ProposalItem[]>([]);
const nowSec = ref(Math.floor(Date.now() / 1000));

// Detail page local interaction state
const editingVote = ref(false);
const multiDraft = ref<string[]>([]);
const ratingDraft = ref<Record<string, number>>({});
const customOptOpen = ref(false);
const customOptText = ref('');
const commentText = ref('');
const replyQuote = ref<string | null>(null);
const submitting = ref(false);

// Modals
const poolModalOpen = ref(false);
const composerModalOpen = ref(false);
const shareModalOpen = ref(false);
const authModalOpen = ref(false);
const authHint = ref('');
let pendingAuthAction: (() => void | Promise<void>) | null = null;

// Composer form
const compose = reactive({
  target: 'community' as 'community' | 'proposal',
  type: 'single' as PollType,
  title: '',
  desc: '',
  deadlineHours: 24,
  options: ['', '', ''],
  blindUntilVote: true,
  editable: true,
  anonymous: false,
  allowCustomOption: false,
  requireAuth: true,
  error: '',
});

// Auth modal form
const authForm = reactive({
  mode: 'code' as 'code' | 'password',
  identifier: '',
  code: '',
  password: '',
  regToken: '',
  regUsername: '',
  regPassword: '',
  countdown: 0,
  busy: false,
  error: '',
});
let codeTimer: number | null = null;

// Toast
const toastMsg = ref('');
const toastVisible = ref(false);
let toastTimer: number | null = null;
function showToast(msg: string) {
  toastMsg.value = msg;
  toastVisible.value = true;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastVisible.value = false;
  }, 2200);
}

function fmt(n: number) {
  return Number(n || 0).toLocaleString('zh-CN');
}

function formatCountdown(closesAt: number | null, status: 'open' | 'closed'): string {
  if (status === 'closed' || !closesAt) return '已结票';
  const diff = closesAt - nowSec.value;
  if (diff <= 0) return '已结票';
  if (diff < 86400) {
    const h = Math.floor(diff / 3600);
    const m = Math.floor((diff % 3600) / 60);
    const s = diff % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  const days = Math.ceil(diff / 86400);
  return `${days} 天后截止`;
}

function formatRelativeTime(ts: number): string {
  const diff = Math.max(0, nowSec.value - ts);
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  const d = new Date(ts * 1000);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function syncSession(next: AuthSession | null) {
  session.value = next;
  setAnalyticsUser(next?.user?.uid ?? null);
}

function applyTheme(next: 'light' | 'dark') {
  theme.value = next;
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem('xb_vote_theme', next);
  } catch {
    /* ignore */
  }
}

function toggleTheme() {
  applyTheme(theme.value === 'dark' ? 'light' : 'dark');
}

const userInitial = computed(() => {
  const name = session.value?.user?.username?.trim();
  return name ? name.slice(0, 1).toUpperCase() : '';
});

const heroPoll = computed(() => {
  if (search.value.trim() || sort.value !== 'featured') return null;
  if (view.value !== 'all' && view.value !== 'official') return null;
  return polls.value.find((p) => p.pinned && p.status === 'open') || null;
});

const feedRest = computed(() => {
  const hp = heroPoll.value;
  return hp ? polls.value.filter((p) => p.id !== hp.id) : polls.value;
});

const relatedPolls = computed(() => {
  if (!activePoll.value) return [];
  const source = allPollsCache.value.length ? allPollsCache.value : polls.value;
  return source.filter((p) => p.id !== activePoll.value?.id).slice(0, 4);
});

const detailRules = computed(() => {
  const p = activePoll.value;
  if (!p) return [];
  return [
    TYPE_LABEL[p.type] + (p.type === 'multi' ? `（限 ${p.maxSelect || 3} 项）` : ''),
    p.rules.blindUntilVote ? '投后可见' : '实时公开',
    p.rules.editable && p.status === 'open' ? '可改票' : '不可改票',
    p.rules.anonymous ? '匿名' : p.rules.requireAuth ? '账号防刷' : '游客可投',
    p.rules.allowCustomOption ? '可补选项' : '',
  ].filter(Boolean);
});

const detailVis = computed(() => {
  const p = activePoll.value;
  if (!p) return false;
  if (editingVote.value && p.rules.blindUntilVote && p.status === 'open') return false;
  return p.resultsVisible;
});

function optionPercent(votes: number | null, total: number): number {
  if (votes === null || total <= 0) return 0;
  return Math.min(100, Math.round((votes / total) * 1000) / 10);
}

const singleTotalVotes = computed(() => {
  const p = activePoll.value;
  if (!p) return 1;
  return p.options.reduce((acc, o) => acc + (o.votes ?? 0), 0) || 1;
});

const pkStats = computed(() => {
  const p = activePoll.value;
  if (!p || p.type !== 'pk' || p.options.length < 2) return { pa: 50, pb: 50 };
  const va = p.options[0].votes ?? 0;
  const vb = p.options[1].votes ?? 0;
  const tot = va + vb;
  if (tot === 0) return { pa: 0, pb: 0 };
  const pa = Math.round((va / tot) * 1000) / 10;
  const pb = Math.round((100 - pa) * 10) / 10;
  return { pa, pb };
});

function parseRoutePollId(): string | null {
  const path = location.pathname;
  const m = path.match(/^\/poll\/([^/]+)\/?$/);
  if (m) return decodeURIComponent(m[1]);
  const hash = location.hash;
  const hm = hash.match(/^#\/poll\/([^/]+)\/?$/);
  if (hm) return decodeURIComponent(hm[1]);
  return null;
}

async function loadFeed() {
  loadingFeed.value = true;
  try {
    const items = await listPolls(
      { view: view.value, q: search.value.trim(), sort: sort.value },
      session.value,
      syncSession,
    );
    polls.value = items;
    if (view.value === 'all' && !search.value.trim() && sort.value === 'featured') {
      allPollsCache.value = items;
    }
  } catch (e) {
    showToast(e instanceof Error ? e.message : '加载信息流失败');
  } finally {
    loadingFeed.value = false;
  }
}

async function loadDetail(id: string) {
  loadingDetail.value = true;
  try {
    const p = await getPollDetail(id, commentSort.value, session.value, syncSession);
    activePoll.value = p;
    editingVote.value = false;
    customOptOpen.value = false;
    customOptText.value = '';
    replyQuote.value = null;
    multiDraft.value = Array.isArray(p.userVote) ? [...p.userVote] : [];
    ratingDraft.value =
      p.userVote && typeof p.userVote === 'object' && !Array.isArray(p.userVote)
        ? { ...(p.userVote as Record<string, number>) }
        : {};
    document.title = `${p.title} · 每日一议`;
  } catch (e) {
    showToast(e instanceof Error ? e.message : '投票不存在');
    goHome(true);
  } finally {
    loadingDetail.value = false;
  }
}

async function loadProposals() {
  try {
    proposals.value = await listProposals(session.value, syncSession);
  } catch {
    /* ignore */
  }
}

function openPollPage(id: string, push = true) {
  routePollId.value = id;
  if (push && location.pathname !== `/poll/${encodeURIComponent(id)}`) {
    history.pushState(null, '', `/poll/${encodeURIComponent(id)}`);
  }
  window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  void loadDetail(id);
  track('page_view', 'detail');
  if (!allPollsCache.value.length) void loadFeed();
}

function goHome(push = true) {
  routePollId.value = null;
  activePoll.value = null;
  document.title = '每日一议 · 投票与讨论';
  if (push && (location.pathname !== '/' || location.hash)) {
    history.pushState(null, '', '/');
  }
  window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  void loadFeed();
  track('page_view', 'feed');
}

function setFeedView(next: FeedView) {
  view.value = next;
  if (routePollId.value) goHome(true);
  else void loadFeed();
}

function selectFeedSort(next: FeedSort) {
  sort.value = next;
  feedSortOpen.value = false;
  void loadFeed();
}

function selectCmtSort(next: CommentSort) {
  commentSort.value = next;
  cmtSortOpen.value = false;
  if (routePollId.value) void loadDetail(routePollId.value);
}

function resetAllFilters() {
  view.value = 'all';
  search.value = '';
  sort.value = 'featured';
  void loadFeed();
}

function ensureAuthOrRun(poll: PollDetail | null, fn: () => void | Promise<void>) {
  if (poll?.rules.requireAuth && !session.value) {
    pendingAuthAction = fn;
    openAuthModal('该投票已开启相伴账号防刷，登录后自动完成表态');
    return;
  }
  void fn();
}

async function handleSingleVote(optionId: string) {
  const p = activePoll.value;
  if (!p || submitting.value) return;
  if (p.status === 'closed' || (p.userVoted && !editingVote.value)) return;
  ensureAuthOrRun(p, async () => {
    submitting.value = true;
    try {
      const updated = await castVote(p.id, optionId, commentSort.value, session.value, syncSession);
      activePoll.value = updated;
      editingVote.value = false;
      track('vote_cast', p.type);
      showToast(updated.changedCount > 0 ? '已更新你的投票' : '投票成功');
    } catch (e) {
      const err = e as { status?: number; message?: string };
      if (err.status === 401) {
        pendingAuthAction = () => handleSingleVote(optionId);
        openAuthModal(err.message || '请先登录相伴账号');
      } else {
        showToast(err.message || '投票失败');
      }
    } finally {
      submitting.value = false;
    }
  });
}

function toggleMultiOption(optionId: string) {
  const p = activePoll.value;
  if (!p) return;
  const maxSel = p.maxSelect || 3;
  const idx = multiDraft.value.indexOf(optionId);
  if (idx >= 0) {
    multiDraft.value.splice(idx, 1);
  } else if (multiDraft.value.length < maxSel) {
    multiDraft.value.push(optionId);
  }
}

async function handleSubmitMulti() {
  const p = activePoll.value;
  if (!p || !multiDraft.value.length || submitting.value) return;
  ensureAuthOrRun(p, async () => {
    submitting.value = true;
    try {
      const updated = await castVote(
        p.id,
        [...multiDraft.value],
        commentSort.value,
        session.value,
        syncSession,
      );
      activePoll.value = updated;
      editingVote.value = false;
      track('vote_cast', 'multi');
      showToast('已提交多选投票');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '提交失败');
    } finally {
      submitting.value = false;
    }
  });
}

function setRateScore(optionId: string, score: number) {
  ratingDraft.value = { ...ratingDraft.value, [optionId]: score };
}

async function handleSubmitRating() {
  const p = activePoll.value;
  if (!p || !Object.keys(ratingDraft.value).length || submitting.value) return;
  ensureAuthOrRun(p, async () => {
    submitting.value = true;
    try {
      const updated = await castVote(
        p.id,
        { ...ratingDraft.value },
        commentSort.value,
        session.value,
        syncSession,
      );
      activePoll.value = updated;
      editingVote.value = false;
      track('vote_cast', 'rating');
      showToast('评分已提交并刷新均分');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '提交失败');
    } finally {
      submitting.value = false;
    }
  });
}

function toggleEditMode() {
  const p = activePoll.value;
  if (!p) return;
  editingVote.value = !editingVote.value;
  if (editingVote.value) {
    if (p.type === 'multi') multiDraft.value = Array.isArray(p.userVote) ? [...p.userVote] : [];
    if (p.type === 'rating') {
      ratingDraft.value =
        p.userVote && typeof p.userVote === 'object' && !Array.isArray(p.userVote)
          ? { ...(p.userVote as Record<string, number>) }
          : {};
    }
  }
}

async function handleSubmitCustomOpt() {
  const p = activePoll.value;
  const label = customOptText.value.trim();
  if (!p || !label) return;
  ensureAuthOrRun(p, async () => {
    submitting.value = true;
    try {
      const updated = await addCustomOption(
        p.id,
        label,
        commentSort.value,
        session.value,
        syncSession,
      );
      activePoll.value = updated;
      customOptOpen.value = false;
      customOptText.value = '';
      editingVote.value = false;
      track('vote_cast', p.type);
      showToast('已添加新选项并投票');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '添加失败');
    } finally {
      submitting.value = false;
    }
  });
}

async function handleTogglePollLike(id: string) {
  try {
    const res = await togglePollLike(id, session.value, syncSession);
    const inFeed = polls.value.find((p) => p.id === id);
    if (inFeed) {
      inFeed.likes = res.likes;
      inFeed.liked = res.liked;
    }
    if (activePoll.value?.id === id) {
      activePoll.value.likes = res.likes;
      activePoll.value.liked = res.liked;
    }
  } catch (e) {
    showToast(e instanceof Error ? e.message : '操作失败');
  }
}

async function handleSubmitComment() {
  const p = activePoll.value;
  const text = commentText.value.trim();
  if (!p || !text || submitting.value) return;
  submitting.value = true;
  try {
    await postComment(p.id, text, replyQuote.value, session.value, syncSession);
    commentText.value = '';
    replyQuote.value = null;
    track('comment_post', 'detail');
    await loadDetail(p.id);
    showToast('已发布讨论');
  } catch (e) {
    showToast(e instanceof Error ? e.message : '发布失败');
  } finally {
    submitting.value = false;
  }
}

async function handleToggleCommentLike(commentId: string) {
  const p = activePoll.value;
  if (!p) return;
  try {
    const res = await toggleCommentLike(commentId, session.value, syncSession);
    const target = p.comments.find((c) => c.id === commentId);
    if (target) {
      target.likes = res.likes;
      target.liked = res.liked;
    }
  } catch (e) {
    showToast(e instanceof Error ? e.message : '操作失败');
  }
}

function setQuoteReply(author: string, text: string) {
  replyQuote.value = `${author}：${text.slice(0, 48)}`;
}

// Tomorrow proposals
async function handleToggleProposal(id: string) {
  try {
    const res = await toggleProposalUpvote(id, session.value, syncSession);
    const pr = proposals.value.find((x) => x.id === id);
    if (pr) {
      pr.votes = res.votes;
      pr.upvoted = res.upvoted;
    }
    proposals.value.sort((a, b) => b.votes - a.votes);
  } catch (e) {
    showToast(e instanceof Error ? e.message : '操作失败');
  }
}

// Composer Modal
function openComposer(target: 'community' | 'proposal' = 'community', type: PollType = 'single') {
  compose.target = target;
  compose.type = type;
  compose.title = '';
  compose.desc = '';
  compose.deadlineHours = 24;
  compose.options = type === 'pk' ? ['支持正方观点', '支持反方观点'] : ['', '', ''];
  compose.blindUntilVote = true;
  compose.editable = true;
  compose.anonymous = false;
  compose.allowCustomOption = false;
  compose.requireAuth = false;
  compose.error = '';
  composerModalOpen.value = true;
}

function setComposeType(type: PollType) {
  compose.type = type;
  if (type === 'pk') {
    compose.options = [compose.options[0] || '', compose.options[1] || ''];
  } else if (compose.options.length < 3) {
    compose.options = [...compose.options, ''];
  }
}

function addComposeOption() {
  if (compose.type === 'pk' || compose.options.length >= 6) return;
  compose.options.push('');
}

function removeComposeOption(idx: number) {
  if (compose.options.length <= 2) return;
  compose.options.splice(idx, 1);
}

async function handlePublishPoll() {
  const title = compose.title.trim();
  if (title.length < 4) {
    compose.error = '请填写至少 4 个字的议题标题';
    return;
  }
  compose.error = '';
  submitting.value = true;
  try {
    if (compose.target === 'proposal') {
      await createProposal(title, compose.desc.trim(), session.value, syncSession);
      await loadProposals();
      composerModalOpen.value = false;
      poolModalOpen.value = true;
      track('poll_create', 'proposal');
      showToast('已投稿至明日选题池');
      return;
    }
    const opts = compose.options.map((s) => s.trim()).filter(Boolean);
    if (compose.type === 'pk' && opts.length !== 2) {
      compose.error = '二元 PK 需填写 2 个对立立场';
      return;
    }
    if (opts.length < 2) {
      compose.error = '请至少填写 2 个有效选项';
      return;
    }
    const created = await createPoll(
      {
        type: compose.type,
        title,
        desc: compose.desc.trim(),
        deadlineHours: compose.deadlineHours,
        maxSelect: compose.type === 'multi' ? Math.min(3, opts.length) : 1,
        options: opts,
        rules: {
          blindUntilVote: compose.blindUntilVote,
          editable: compose.editable,
          anonymous: compose.anonymous,
          allowCustomOption: compose.type === 'single' && compose.allowCustomOption,
          requireAuth: compose.requireAuth,
        },
      },
      session.value,
      syncSession,
    );
    composerModalOpen.value = false;
    track('poll_create', 'community');
    showToast('投票已发布');
    openPollPage(created.id, true);
  } catch (e) {
    compose.error = e instanceof Error ? e.message : '发布失败';
  } finally {
    submitting.value = false;
  }
}

// Share Modal
const shareUrl = computed(() => {
  if (!activePoll.value) return publicBaseUrl.value;
  return `${publicBaseUrl.value}/poll/${activePoll.value.id}`;
});

function openShareModal() {
  if (!activePoll.value) return;
  shareModalOpen.value = true;
  track('share_click', 'detail');
}

async function copyShareText() {
  const p = activePoll.value;
  if (!p) return;
  const text = `【每日一议】${p.title}（已有 ${fmt(p.totalVotes)} 人参与）\n点击参与投票：${shareUrl.value}`;
  try {
    await navigator.clipboard.writeText(text);
    showToast('已复制分享文案');
  } catch {
    showToast('请手动复制链接');
  }
}

async function copyShareLink() {
  try {
    await navigator.clipboard.writeText(shareUrl.value);
    showToast('已复制投票详情链接');
  } catch {
    showToast(shareUrl.value);
  }
}

// XiangBan Unified Account Modal
function openAuthModal(hint = '') {
  authHint.value = hint;
  authForm.error = '';
  authForm.regToken = '';
  authModalOpen.value = true;
}

function startCodeCountdown(sec = 60) {
  authForm.countdown = sec;
  if (codeTimer) window.clearInterval(codeTimer);
  codeTimer = window.setInterval(() => {
    authForm.countdown -= 1;
    if (authForm.countdown <= 0 && codeTimer) {
      window.clearInterval(codeTimer);
      codeTimer = null;
    }
  }, 1000);
}

async function handleSendCode() {
  if (!authForm.identifier.trim() || authForm.countdown > 0 || authForm.busy) return;
  authForm.error = '';
  authForm.busy = true;
  try {
    await sendVerifyCode(authForm.identifier);
    startCodeCountdown(60);
    showToast('验证码已发送，请查收');
  } catch (e) {
    const err = e as { message?: string; retryAfter?: number };
    if (err.retryAfter) startCodeCountdown(err.retryAfter);
    authForm.error = err.message || '发送验证码失败';
  } finally {
    authForm.busy = false;
  }
}

async function finishLogin(nextSession: AuthSession) {
  syncSession(nextSession);
  authModalOpen.value = false;
  authForm.code = '';
  authForm.password = '';
  authForm.regToken = '';
  showToast(`欢迎回来，${nextSession.user.username}`);
  const fn = pendingAuthAction;
  pendingAuthAction = null;
  if (fn) {
    await fn();
  } else if (routePollId.value) {
    await loadDetail(routePollId.value);
  } else {
    await loadFeed();
  }
}

async function handleAuthSubmit() {
  authForm.error = '';
  authForm.busy = true;
  try {
    if (authForm.regToken) {
      if (authForm.regUsername.trim().length < 2 || authForm.regPassword.length < 6) {
        authForm.error = '请填写昵称（至少 2 字）和密码（至少 6 位）';
        return;
      }
      const next = await completeRegistration(
        authForm.regToken,
        authForm.regUsername,
        authForm.regPassword,
      );
      await finishLogin(next);
      return;
    }

    if (!authForm.identifier.trim()) {
      authForm.error = authMethods.value.phone ? '请输入邮箱或手机号' : '请输入邮箱地址';
      return;
    }

    if (authForm.mode === 'code') {
      if (!authForm.code.trim()) {
        authForm.error = '请输入验证码';
        return;
      }
      const res = await loginWithCode(authForm.identifier, authForm.code);
      if (res.registrationRequired && res.registrationToken) {
        authForm.regToken = res.registrationToken;
        return;
      }
      if (res.session) await finishLogin(res.session);
    } else {
      if (!authForm.password) {
        authForm.error = '请输入密码';
        return;
      }
      const next = await loginWithPassword(authForm.identifier, authForm.password);
      await finishLogin(next);
    }
  } catch (e) {
    authForm.error = e instanceof Error ? e.message : '登录失败';
  } finally {
    authForm.busy = false;
  }
}

async function handleLogout() {
  await logoutSession(session.value);
  syncSession(null);
  authModalOpen.value = false;
  showToast('已退出相伴账号');
  if (routePollId.value) await loadDetail(routePollId.value);
  else await loadFeed();
}

let searchDebounce: number | null = null;
watch(search, () => {
  if (searchDebounce) window.clearTimeout(searchDebounce);
  searchDebounce = window.setTimeout(() => {
    if (!routePollId.value) void loadFeed();
  }, 180);
});

let clockTimer: number | null = null;
function handleDocClick() {
  feedSortOpen.value = false;
  cmtSortOpen.value = false;
}
function handlePopState() {
  const id = parseRoutePollId();
  if (id) openPollPage(id, false);
  else goHome(false);
}
function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    poolModalOpen.value = false;
    composerModalOpen.value = false;
    shareModalOpen.value = false;
    authModalOpen.value = false;
    feedSortOpen.value = false;
    cmtSortOpen.value = false;
  }
}

onMounted(async () => {
  const savedTheme = (() => {
    try {
      return localStorage.getItem('xb_vote_theme');
    } catch {
      return null;
    }
  })();
  if (savedTheme === 'dark' || savedTheme === 'light') {
    applyTheme(savedTheme);
  } else if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    applyTheme('dark');
  }

  setAnalyticsUser(session.value?.user?.uid ?? null);

  const cfg = await fetchRuntimeConfig();
  publicBaseUrl.value = cfg.public_base_url || location.origin;
  configureAccountApi(cfg.account_api_base, cfg.account_client_id);
  void fetchAuthMethods().then((methods) => { authMethods.value = methods; });

  void loadProposals();

  const initialId = parseRoutePollId();
  if (initialId) {
    openPollPage(initialId, false);
  } else {
    void loadFeed();
    track('page_view', 'feed');
  }

  clockTimer = window.setInterval(() => {
    nowSec.value = Math.floor(Date.now() / 1000);
  }, 1000);

  document.addEventListener('click', handleDocClick);
  window.addEventListener('popstate', handlePopState);
  window.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
  flushAnalytics();
  if (clockTimer) window.clearInterval(clockTimer);
  if (codeTimer) window.clearInterval(codeTimer);
  document.removeEventListener('click', handleDocClick);
  window.removeEventListener('popstate', handlePopState);
  window.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
  <div class="stage-shell">
    <!-- Apple Frosted Minimalist Topbar -->
    <header class="topbar">
      <div class="topbar-inner">
        <a class="brand" href="/" @click.prevent="goHome(true)">
          <span class="brand-dot">议</span>
          <span class="brand-name">每日一议</span>
        </a>

        <nav class="seg-nav" aria-label="视图切换">
          <button
            v-for="item in [
              { id: 'all', label: '全部' },
              { id: 'official', label: '每日议题' },
              { id: 'community', label: '社区' },
              { id: 'voted', label: '已表态' },
            ] as const"
            :key="item.id"
            class="seg-btn"
            :aria-current="view === item.id && !routePollId ? 'page' : undefined"
            type="button"
            @click="setFeedView(item.id)"
          >
            {{ item.label }}
          </button>
        </nav>

        <div class="search-wrap">
          <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            v-model="search"
            class="search-input"
            type="search"
            placeholder="搜索议题或期号"
            aria-label="搜索投票议题"
          />
          <button
            v-if="search"
            class="search-clear"
            type="button"
            aria-label="清空搜索"
            @click="search = ''"
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div class="top-right">
          <button
            class="icon-btn"
            type="button"
            title="切换浅色或深色"
            aria-label="切换浅色或深色模式"
            @click="toggleTheme"
          >
            <svg v-if="theme === 'dark'" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
            </svg>
            <svg v-else width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
              <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
            </svg>
          </button>

          <button class="btn-new" type="button" @click="openComposer('community', 'single')">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span>发起</span>
          </button>

          <button
            class="acct-btn"
            :class="{ 'is-guest': !session }"
            type="button"
            title="相伴统一账号"
            aria-label="相伴统一账号"
            @click="openAuthModal()"
          >
            {{ session ? userInitial : '登录' }}
          </button>
        </div>
      </div>
    </header>

    <!-- VIEW 1: Centered Compact Feed Page -->
    <main v-if="!routePollId" class="page">
      <div class="mobile-controls">
        <input
          v-model="search"
          class="search-input"
          style="height: 34px; padding-left: 12px"
          type="search"
          placeholder="搜索投票议题或期号…"
          aria-label="搜索投票议题"
        />
      </div>

      <div class="daily-bar">
        <span class="feed-summary tnum">共 {{ polls.length }} 个投票</span>
        <div class="bar-right">
          <button class="pool-chip" type="button" @click="poolModalOpen = true">
            <span>明日选题池</span>
            <span class="tnum">{{ proposals.length }}</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
              <path d="m9 18 6-6-6-6" />
            </svg>
          </button>

          <div class="sort-wrap" @click.stop>
            <button
              class="sort-trigger"
              type="button"
              aria-haspopup="listbox"
              :aria-expanded="feedSortOpen"
              @click="feedSortOpen = !feedSortOpen"
            >
              <span>{{ SORT_LABELS[sort] }}</span>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            <div v-if="feedSortOpen" class="sort-menu" role="listbox" aria-label="排序方式">
              <button
                v-for="key in (['featured', 'hot', 'discussed', 'closing'] as FeedSort[])"
                :key="key"
                class="sort-item"
                :aria-selected="sort === key"
                type="button"
                @click="selectFeedSort(key)"
              >
                {{ SORT_LABELS[key] }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Pinned Hero Poll (No leaked options) -->
      <section v-if="heroPoll">
        <article
          class="hero-card"
          role="button"
          tabindex="0"
          @click="openPollPage(heroPoll.id)"
          @keydown.enter="openPollPage(heroPoll.id)"
        >
          <h1 class="hero-title">{{ heroPoll.title }}</h1>
          <div class="hero-top">
            <div class="hero-badges">
              <span v-if="heroPoll.issueNo" class="issue-pill mono-code">{{ heroPoll.issueNo }}</span>
              <span>今日主议题</span>
              <span>·</span>
              <span>{{ TYPE_LABEL[heroPoll.type] }}</span>
              <span v-if="heroPoll.rules.blindUntilVote">· 投后可见</span>
            </div>
            <span class="live-pill" :class="{ done: heroPoll.userVoted }">
              <template v-if="heroPoll.userVoted">已表态</template>
              <i v-else class="pulse-dot" />
              <span class="mono-code">{{ formatCountdown(heroPoll.closesAt, heroPoll.status) }}</span>
            </span>
          </div>
          <p v-if="heroPoll.desc" class="hero-desc">{{ heroPoll.desc }}</p>
          <div class="hero-foot">
            <div class="meta-group">
              <span class="meta-item tnum">{{ heroPoll.optionCount }} 个选项</span>
              <span class="meta-item tnum">{{ fmt(heroPoll.totalVotes) }} 人参与</span>
              <span class="meta-item tnum">{{ heroPoll.commentCount }} 条讨论</span>
              <span v-if="heroPoll.userVoted" class="done-pill">已投票</span>
            </div>
            <span class="enter-cta" :class="{ primary: !heroPoll.userVoted }">
              <span>{{ heroPoll.userVoted ? '查看详情与讨论' : '进入投票' }}</span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M5 12h14" />
                <path d="m13 5 7 7-7 7" />
              </svg>
            </span>
          </div>
        </article>
      </section>

      <!-- 2-Column Feed Grid (No leaked options) -->
      <section class="feed-grid" aria-label="投票信息流">
        <div v-if="loadingFeed && !polls.length" class="empty-box">
          <h3 class="empty-title">正在加载议题…</h3>
        </div>
        <div v-else-if="!feedRest.length && !heroPoll" class="empty-box">
          <h3 class="empty-title">没有找到匹配的投票</h3>
          <p class="empty-desc">换个关键词试试，或发起一条新的投票议题。</p>
          <div style="display: flex; gap: 8px; margin-top: 6px">
            <button class="btn-soft" type="button" @click="resetAllFilters">清空筛选</button>
            <button class="btn-brand" type="button" @click="openComposer('community', 'single')">发起投票</button>
          </div>
        </div>

        <article
          v-for="p in feedRest"
          :key="p.id"
          class="feed-card"
          role="button"
          tabindex="0"
          @click="openPollPage(p.id)"
          @keydown.enter="openPollPage(p.id)"
        >
          <h2 class="fc-title">{{ p.title }}</h2>
          <div class="fc-top">
            <div class="fc-source">
              <span class="fc-type">{{ TYPE_LABEL[p.type] }}</span>
              <span :class="{ 'mono-code': Boolean(p.issueNo) }">{{ p.issueNo || p.author }}</span>
            </div>
            <span
              class="fc-status"
              :class="[
                formatCountdown(p.closesAt, p.status).includes(':') ? 'mono-code' : 'tnum',
                p.status === 'closed' ? '' : p.userVoted ? 'voted' : 'live',
              ]"
            >
              {{
                p.status === 'closed'
                  ? '已结票'
                  : p.userVoted
                    ? `已表态 · ${formatCountdown(p.closesAt, p.status)}`
                    : formatCountdown(p.closesAt, p.status)
              }}
            </span>
          </div>
          <p v-if="p.desc" class="fc-desc">{{ p.desc }}</p>

          <div v-if="p.type === 'pk'" class="fc-cue">
            <div class="pk-thin">
              <div class="pk-thin-a" :style="{ width: (p.pkRatio ? p.pkRatio[0] : 50) + '%' }" />
              <div class="pk-thin-b" :style="{ width: (p.pkRatio ? p.pkRatio[1] : 50) + '%' }" />
            </div>
            <div class="cue-row tnum">
              <span>{{
                p.pkRatio
                  ? `正方 ${p.pkRatio[0].toFixed(1)}% · 反方 ${p.pkRatio[1].toFixed(1)}%`
                  : p.totalVotes === 0 ? '尚无人投票' : '2 个选项 · 投后揭晓'
              }}</span>
              <span v-if="p.userVoted" class="done-pill">已投</span>
            </div>
          </div>
          <div v-else class="fc-cue">
            <div class="cue-row">
              <span>{{
                p.rules.anonymous
                  ? '匿名投票'
                  : p.rules.blindUntilVote && !p.userVoted
                    ? '投后可见分布'
                    : `${p.optionCount} 个选项`
              }}</span>
              <span v-if="p.userVoted" class="done-pill">已投</span>
            </div>
          </div>

          <div class="fc-foot">
            <div class="fc-stats tnum">
              <button
                class="like-mini"
                :class="{ liked: p.liked }"
                type="button"
                @click.stop="handleTogglePollLike(p.id)"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  :fill="p.liked ? 'currentColor' : 'none'"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                >
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z" />
                </svg>
                {{ fmt(p.likes) }}
              </button>
              <span>{{ fmt(p.totalVotes) }} 票</span>
              <span>{{ p.commentCount }} 讨论</span>
            </div>
            <span class="fc-enter">
              <span>进入</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </span>
          </div>
        </article>
      </section>

      <footer class="page-foot">
        <span>每日一议 · toupiao.xiaban.xyz</span>
        <div style="display: flex; gap: 14px">
          <a href="https://xiaban.xyz" target="_blank" rel="noreferrer">小伴官网 xiaban.xyz</a>
          <a href="https://chat.xiangban.xyz" target="_blank" rel="noreferrer">超级小伴社区</a>
        </div>
      </footer>
    </main>

    <!-- VIEW 2: Standalone Poll Detail Page -->
    <main v-else class="detail-page" aria-label="投票详情页">
      <div class="detail-nav-bar">
        <button class="back-btn" type="button" @click="goHome(true)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <path d="m15 18-6-6 6-6" />
          </svg>
          <span>返回信息流</span>
        </button>
        <div v-if="activePoll" style="display: flex; gap: 8px; align-items: center">
          <button class="btn-soft" type="button" @click="handleTogglePollLike(activePoll.id)">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              :fill="activePoll.liked ? 'var(--brand)' : 'none'"
              :stroke="activePoll.liked ? 'var(--brand)' : 'currentColor'"
              stroke-width="2"
              stroke-linecap="round"
            >
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z" />
            </svg>
            <span class="tnum">{{ fmt(activePoll.likes) }}</span>
          </button>
          <button class="btn-soft" type="button" @click="openShareModal">分享</button>
        </div>
      </div>

      <section v-if="loadingDetail && !activePoll" class="detail-card">
        <p class="empty-desc">正在加载投票详情…</p>
      </section>

      <template v-else-if="activePoll">
        <section class="detail-card">
          <h1 class="dp-title">{{ activePoll.title }}</h1>
          <div class="dp-meta">
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
              <span v-if="activePoll.issueNo" class="issue-pill mono-code">{{ activePoll.issueNo }}</span>
              <span v-else class="fc-type">{{ activePoll.author }}</span>
              <span>{{ formatRelativeTime(activePoll.createdAt) }}</span>
              <span>·</span>
              <span class="tnum">{{ fmt(activePoll.totalVotes) }} 人参与</span>
              <span v-if="activePoll.changedCount > 0" style="color: var(--amber-ink); font-weight: 700">· 已改票</span>
            </div>
            <span
              :class="formatCountdown(activePoll.closesAt, activePoll.status).includes(':') ? 'mono-code' : 'tnum'"
              :style="{
                fontWeight: 700,
                color: activePoll.status === 'closed' ? 'var(--ink-3)' : 'var(--brand-ink)',
              }"
            >
              {{ formatCountdown(activePoll.closesAt, activePoll.status) }}
            </span>
          </div>

          <p v-if="activePoll.desc" class="dp-desc">{{ activePoll.desc }}</p>
          <div class="dp-rules">
            <span v-for="r in detailRules" :key="r" class="rule-tag">{{ r }}</span>
          </div>

          <!-- Single Choice -->
          <template v-if="activePoll.type === 'single'">
            <div v-if="!detailVis && activePoll.rules.blindUntilVote && !editingVote" class="blind-tip">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              <span>投后解锁实时分布，避免从众偏差</span>
            </div>

            <div class="opt-list">
              <button
                v-for="(o, idx) in activePoll.options"
                :key="o.id"
                class="opt-btn"
                :class="{
                  'is-picked': activePoll.userVote === o.id,
                  'is-locked': activePoll.status === 'closed' || (activePoll.userVoted && !editingVote),
                }"
                type="button"
                :disabled="activePoll.status === 'closed' || (activePoll.userVoted && !editingVote) || submitting"
                @click="handleSingleVote(o.id)"
              >
                <div
                  class="opt-fill"
                  :style="{ width: detailVis ? optionPercent(o.votes, singleTotalVotes) + '%' : '0%' }"
                />
                <div class="opt-in">
                  <div class="opt-l">
                    <span class="opt-key tnum">
                      <svg v-if="activePoll.userVote === o.id" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M20 6 9 17l-5-5" />
                      </svg>
                      <template v-else>{{ KEYS[idx] || idx + 1 }}</template>
                    </span>
                    <span class="opt-lbl">{{ o.label }}</span>
                  </div>
                  <div v-if="detailVis && o.votes !== null" class="opt-r tnum">
                    <span class="opt-pct">{{ optionPercent(o.votes, singleTotalVotes).toFixed(1) }}%</span>
                    <span class="opt-cnt">{{ fmt(o.votes) }} 票</span>
                  </div>
                </div>
              </button>
            </div>

            <div v-if="activePoll.rules.allowCustomOption && activePoll.status === 'open' && customOptOpen" class="custom-opt-row">
              <input
                v-model="customOptText"
                class="field-in"
                type="text"
                placeholder="输入简短新选项…"
                maxlength="28"
                @keydown.enter="handleSubmitCustomOpt"
              />
              <button class="btn-brand" type="button" :disabled="submitting" @click="handleSubmitCustomOpt">
                添加并投票
              </button>
            </div>
          </template>

          <!-- Binary PK -->
          <template v-else-if="activePoll.type === 'pk' && activePoll.options.length >= 2">
            <div class="pk-bar">
              <div class="pk-bar-a" :style="{ width: (detailVis ? pkStats.pa : 50) + '%' }" />
              <div class="pk-bar-b" :style="{ width: (detailVis ? pkStats.pb : 50) + '%' }" />
            </div>
            <div class="pk-pair">
              <button
                class="pk-box a"
                :class="{ 'is-picked': activePoll.userVote === activePoll.options[0].id }"
                type="button"
                :disabled="activePoll.status === 'closed' || (activePoll.userVoted && !editingVote) || submitting"
                @click="handleSingleVote(activePoll.options[0].id)"
              >
                <div class="pk-h">
                  <span>正方</span>
                  <span>{{ activePoll.userVote === activePoll.options[0].id ? '已投' : '选择' }}</span>
                </div>
                <div class="pk-t">{{ activePoll.options[0].label }}</div>
                <div v-if="detailVis && activePoll.options[0].votes !== null" class="pk-f tnum">
                  <span style="color: var(--brand-ink)">{{ pkStats.pa.toFixed(1) }}%</span>
                  <span style="font-size: 12px; color: var(--ink-3); font-weight: 500">
                    {{ fmt(activePoll.options[0].votes) }} 票
                  </span>
                </div>
              </button>

              <button
                class="pk-box b"
                :class="{ 'is-picked': activePoll.userVote === activePoll.options[1].id }"
                type="button"
                :disabled="activePoll.status === 'closed' || (activePoll.userVoted && !editingVote) || submitting"
                @click="handleSingleVote(activePoll.options[1].id)"
              >
                <div class="pk-h">
                  <span>反方</span>
                  <span>{{ activePoll.userVote === activePoll.options[1].id ? '已投' : '选择' }}</span>
                </div>
                <div class="pk-t">{{ activePoll.options[1].label }}</div>
                <div v-if="detailVis && activePoll.options[1].votes !== null" class="pk-f tnum">
                  <span style="color: var(--blue-ink)">{{ pkStats.pb.toFixed(1) }}%</span>
                  <span style="font-size: 12px; color: var(--ink-3); font-weight: 500">
                    {{ fmt(activePoll.options[1].votes) }} 票
                  </span>
                </div>
              </button>
            </div>
          </template>

          <!-- Multi Select -->
          <template v-else-if="activePoll.type === 'multi'">
            <div class="opt-list">
              <button
                v-for="o in activePoll.options"
                :key="o.id"
                class="opt-btn"
                :class="{
                  'is-checked': (!activePoll.userVoted || editingVote) && multiDraft.includes(o.id),
                  'is-picked': activePoll.userVoted && !editingVote && Array.isArray(activePoll.userVote) && activePoll.userVote.includes(o.id),
                  'is-locked': activePoll.status === 'closed' || (activePoll.userVoted && !editingVote),
                }"
                type="button"
                :disabled="
                  activePoll.status === 'closed' ||
                  (activePoll.userVoted && !editingVote) ||
                  ((!activePoll.userVoted || editingVote) &&
                    !multiDraft.includes(o.id) &&
                    multiDraft.length >= (activePoll.maxSelect || 3))
                "
                @click="toggleMultiOption(o.id)"
              >
                <div
                  class="opt-fill"
                  :style="{ width: detailVis ? optionPercent(o.votes, activePoll.totalVotes || 1) + '%' : '0%' }"
                />
                <div class="opt-in">
                  <div class="opt-l">
                    <span class="opt-key tnum">
                      <svg
                        v-if="
                          (!activePoll.userVoted || editingVote)
                            ? multiDraft.includes(o.id)
                            : Array.isArray(activePoll.userVote) && activePoll.userVote.includes(o.id)
                        "
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      >
                        <path d="M20 6 9 17l-5-5" />
                      </svg>
                      <svg v-else width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                    </span>
                    <span class="opt-lbl">{{ o.label }}</span>
                  </div>
                  <div v-if="detailVis && o.votes !== null" class="opt-r tnum">
                    <span class="opt-pct">{{ optionPercent(o.votes, activePoll.totalVotes || 1).toFixed(1) }}%</span>
                    <span class="opt-cnt">{{ fmt(o.votes) }} 人</span>
                  </div>
                </div>
              </button>
            </div>
            <div
              v-if="activePoll.status === 'open' && (!activePoll.userVoted || editingVote)"
              style="display: flex; justify-content: space-between; align-items: center"
            >
              <span class="tnum" style="font-size: 12.5px; color: var(--ink-2); font-weight: 600">
                已选 {{ multiDraft.length }} / {{ activePoll.maxSelect || 3 }} 项
              </span>
              <button
                class="btn-brand"
                type="button"
                :disabled="!multiDraft.length || submitting"
                @click="handleSubmitMulti"
              >
                {{ activePoll.rules.anonymous ? '匿名提交' : '确认提交' }}
              </button>
            </div>
          </template>

          <!-- 1-5 Rating -->
          <template v-else-if="activePoll.type === 'rating'">
            <div class="rate-list">
              <div v-for="o in activePoll.options" :key="o.id" class="rate-row">
                <div>
                  <div class="rate-lbl">{{ o.label }}</div>
                  <div v-if="detailVis && o.avg !== null" class="rate-sub tnum">
                    均分 {{ o.avg.toFixed(1) }} / 5.0
                  </div>
                </div>
                <div class="rate-btns">
                  <button
                    v-for="n in [1, 2, 3, 4, 5]"
                    :key="n"
                    class="r-dot tnum"
                    :class="{
                      on:
                        (!activePoll.userVoted || editingVote
                          ? ratingDraft[o.id]
                          : (activePoll.userVote as Record<string, number> | null)?.[o.id]) === n,
                    }"
                    type="button"
                    :disabled="activePoll.status === 'closed' || (activePoll.userVoted && !editingVote)"
                    @click="setRateScore(o.id, n)"
                  >
                    {{ n }}
                  </button>
                </div>
              </div>
            </div>
            <div
              v-if="activePoll.status === 'open' && (!activePoll.userVoted || editingVote)"
              style="display: flex; justify-content: space-between; align-items: center"
            >
              <span class="tnum" style="font-size: 12.5px; color: var(--ink-2); font-weight: 600">
                已评 {{ Object.keys(ratingDraft).length }} / {{ activePoll.options.length }} 项
              </span>
              <button
                class="btn-brand"
                type="button"
                :disabled="!Object.keys(ratingDraft).length || submitting"
                @click="handleSubmitRating"
              >
                提交评分
              </button>
            </div>
          </template>

          <div class="dp-actions">
            <div style="display: flex; gap: 8px; align-items: center">
              <button
                v-if="activePoll.userVoted && activePoll.rules.editable && activePoll.status === 'open' && !editingVote"
                class="btn-soft"
                type="button"
                @click="toggleEditMode"
              >
                改票
              </button>
              <button v-if="editingVote" class="btn-soft" type="button" @click="toggleEditMode">
                取消改票
              </button>
              <button
                v-if="activePoll.rules.allowCustomOption && activePoll.status === 'open' && activePoll.options.length < 6"
                class="btn-soft"
                type="button"
                @click="customOptOpen = !customOptOpen"
              >
                + 补充选项
              </button>
            </div>
            <span class="tnum" style="font-size: 12px; color: var(--ink-3)">
              {{
                activePoll.status === 'closed'
                  ? '已结票归档'
                  : activePoll.userVoted
                    ? '你已完成投票'
                    : '点击选项即可投票'
              }}
            </span>
          </div>
        </section>

        <!-- Pure Discussion Card (NO stance badges, NO camp filters, ONLY 高赞 / 最新) -->
        <section class="discuss-card" aria-labelledby="discussHeading">
          <div class="discuss-head">
            <h2 class="discuss-title" id="discussHeading">讨论 ({{ activePoll.comments.length }})</h2>
            <div class="sort-wrap" @click.stop>
              <button
                class="sort-trigger"
                type="button"
                aria-haspopup="listbox"
                :aria-expanded="cmtSortOpen"
                @click="cmtSortOpen = !cmtSortOpen"
              >
                <span>{{ CMT_SORT_LABELS[commentSort] }}</span>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
              <div v-if="cmtSortOpen" class="sort-menu" role="listbox" aria-label="评论排序">
                <button
                  v-for="key in (['likes', 'latest'] as CommentSort[])"
                  :key="key"
                  class="sort-item"
                  :aria-selected="commentSort === key"
                  type="button"
                  @click="selectCmtSort(key)"
                >
                  {{ CMT_SORT_LABELS[key] }}
                </button>
              </div>
            </div>
          </div>

          <div class="inline-composer">
            <div v-if="replyQuote" class="quote-chip">
              <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                引用：{{ replyQuote }}
              </span>
              <button type="button" class="text-link" @click="replyQuote = null">取消</button>
            </div>
            <div class="comp-row">
              <input
                v-model="commentText"
                class="comp-in"
                type="text"
                placeholder="写下你的想法，参与讨论…"
                maxlength="500"
                @keydown.enter="handleSubmitComment"
              />
              <button
                class="btn-brand"
                type="button"
                style="height: 38px"
                :disabled="!commentText.trim() || submitting"
                @click="handleSubmitComment"
              >
                发布
              </button>
            </div>
          </div>

          <div class="cmt-list">
            <div v-if="!activePoll.comments.length" style="padding: 16px 0; text-align: center; font-size: 13px; color: var(--ink-3)">
              暂无讨论，来发表第一条观点吧。
            </div>
            <div v-for="c in activePoll.comments" :key="c.id" class="cmt-item">
              <div class="cmt-av">{{ c.author.slice(0, 1) }}</div>
              <div class="cmt-body">
                <div class="cmt-meta">
                  <span class="cmt-author">{{ c.author }}</span>
                  <span>{{ formatRelativeTime(c.createdAt) }}</span>
                </div>
                <div v-if="c.quote" class="cmt-quote">引用：{{ c.quote }}</div>
                <div class="cmt-txt">{{ c.text }}</div>
                <div class="cmt-acts">
                  <button
                    class="cmt-act tnum"
                    :class="{ liked: c.liked }"
                    type="button"
                    @click="handleToggleCommentLike(c.id)"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" :fill="c.liked ? 'currentColor' : 'none'" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z" />
                    </svg>
                    {{ fmt(c.likes) }}
                  </button>
                  <button class="cmt-act" type="button" @click="setQuoteReply(c.author, c.text)">回复</button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Continue Reading -->
        <section v-if="relatedPolls.length" class="next-section" aria-label="其他投票">
          <h3 class="next-head">继续看其他投票</h3>
          <div class="next-grid">
            <article
              v-for="o in relatedPolls"
              :key="o.id"
              class="next-card"
              role="button"
              tabindex="0"
              @click="openPollPage(o.id)"
            >
              <h4 class="next-title">{{ o.title }}</h4>
              <div class="next-meta tnum">
                <span>{{ o.issueNo || o.author }} · {{ TYPE_LABEL[o.type] }}</span>
                <span>{{ fmt(o.totalVotes) }} 票</span>
              </div>
            </article>
          </div>
        </section>
      </template>
    </main>

    <!-- Mobile Bottom Bar -->
    <nav class="h5-bottom" aria-label="移动端导航">
      <button class="h5-btn" :class="{ on: !routePollId && view === 'all' }" type="button" @click="setFeedView('all')">
        发现
      </button>
      <button class="h5-btn" :class="{ on: !routePollId && view === 'official' }" type="button" @click="setFeedView('official')">
        每日
      </button>
      <button class="h5-btn" type="button" aria-label="发起投票" @click="openComposer('community', 'single')">
        <span class="h5-plus">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </span>
      </button>
      <button class="h5-btn" :class="{ on: !routePollId && view === 'voted' }" type="button" @click="setFeedView('voted')">
        已投
      </button>
      <button class="h5-btn" type="button" @click="poolModalOpen = true">选题池</button>
    </nav>

    <!-- Tomorrow Proposals Modal -->
    <div v-if="poolModalOpen" class="modal-wrap" role="dialog" aria-modal="true" @click.self="poolModalOpen = false">
      <div class="modal-box">
        <div class="modal-head">
          <h2>明日主议题投稿池</h2>
          <button class="close-btn" type="button" aria-label="关闭" @click="poolModalOpen = false">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div class="modal-body">
          <p style="margin: 0; font-size: 12.5px; color: var(--ink-3)">
            每晚 22:00 按票选热度锁定次日 08:00 置顶主议题。
          </p>
          <div>
            <div v-for="(pr, idx) in proposals" :key="pr.id" class="prop-row">
              <div style="min-width: 0">
                <div class="prop-t">{{ idx + 1 }}. {{ pr.title }}</div>
                <div class="prop-m">投稿人：{{ pr.author }}</div>
              </div>
              <button class="up-btn tnum" :class="{ on: pr.upvoted }" type="button" @click="handleToggleProposal(pr.id)">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                  <path d="m18 15-6-6-6 6" />
                </svg>
                {{ fmt(pr.votes) }}
              </button>
            </div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="btn-soft" type="button" @click="poolModalOpen = false">关闭</button>
          <button
            class="btn-brand"
            type="button"
            @click="
              poolModalOpen = false;
              openComposer('proposal', 'single');
            "
          >
            + 投稿新选题
          </button>
        </div>
      </div>
    </div>

    <!-- Poll Composer Modal -->
    <div v-if="composerModalOpen" class="modal-wrap" role="dialog" aria-modal="true" @click.self="composerModalOpen = false">
      <div class="modal-box">
        <div class="modal-head">
          <h2>发起投票</h2>
          <button class="close-btn" type="button" aria-label="关闭" @click="composerModalOpen = false">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div class="modal-body">
          <div class="form-group">
            <div class="form-label">发布方式</div>
            <div class="seg-grid">
              <button
                class="seg-opt"
                :aria-pressed="compose.target === 'community'"
                type="button"
                @click="compose.target = 'community'"
              >
                直接发布到信息流
              </button>
              <button
                class="seg-opt"
                :aria-pressed="compose.target === 'proposal'"
                type="button"
                @click="compose.target = 'proposal'"
              >
                投稿至明日头条池
              </button>
            </div>
          </div>

          <div v-if="compose.target === 'community'" class="form-group">
            <div class="form-label">投票题型</div>
            <div class="seg-grid four">
              <button
                v-for="t in (['single', 'pk', 'multi', 'rating'] as PollType[])"
                :key="t"
                class="seg-opt"
                :aria-pressed="compose.type === t"
                type="button"
                @click="setComposeType(t)"
              >
                {{ TYPE_LABEL[t] }}
              </button>
            </div>
          </div>

          <div class="form-group">
            <label class="form-label" for="cpTitle">议题标题</label>
            <input
              id="cpTitle"
              v-model="compose.title"
              class="field-in"
              type="text"
              placeholder="例如：你会为完全无广告的手机系统按年付费吗？"
              maxlength="80"
            />
          </div>

          <div class="form-group">
            <label class="form-label" for="cpDesc">
              导语 <span style="font-weight: 500; color: var(--ink-3)">可选</span>
            </label>
            <textarea
              id="cpDesc"
              v-model="compose.desc"
              class="form-textarea"
              placeholder="一两句话交代背景前提…"
              maxlength="240"
            />
          </div>

          <template v-if="compose.target === 'community'">
            <div class="form-group">
              <div class="form-label">截止时长</div>
              <div class="seg-grid three">
                <button
                  v-for="opt in [
                    { h: 24, label: '24 小时' },
                    { h: 72, label: '3 天' },
                    { h: 168, label: '7 天' },
                  ]"
                  :key="opt.h"
                  class="seg-opt"
                  :aria-pressed="compose.deadlineHours === opt.h"
                  type="button"
                  @click="compose.deadlineHours = opt.h"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>

            <div class="form-group">
              <div class="form-label">
                <span>{{
                  compose.type === 'pk'
                    ? '正反立场（2 项，无需解释）'
                    : compose.type === 'rating'
                      ? '评分维度（2–6 项）'
                      : '精炼选项（2–6 项，无需解释）'
                }}</span>
                <button
                  v-if="compose.type !== 'pk' && compose.options.length < 6"
                  class="text-link"
                  type="button"
                  @click="addComposeOption"
                >
                  + 增加
                </button>
              </div>
              <div style="display: flex; flex-direction: column; gap: 8px">
                <div v-for="(_, idx) in compose.options" :key="idx" class="dyn-row">
                  <span class="opt-key tnum">{{ compose.type === 'pk' ? (idx === 0 ? '正' : '反') : KEYS[idx] }}</span>
                  <input
                    v-model="compose.options[idx]"
                    class="field-in"
                    type="text"
                    :placeholder="`选项 ${idx + 1}`"
                    maxlength="36"
                  />
                  <button
                    v-if="compose.type !== 'pk' && compose.options.length > 2"
                    class="close-btn"
                    type="button"
                    aria-label="删除选项"
                    @click="removeComposeOption(idx)"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              </div>
            </div>

            <div class="form-group">
              <div class="form-label">规则控制</div>
              <div class="rule-toggles">
                <label class="toggle-row">
                  <span>投后可见结果</span>
                  <input v-model="compose.blindUntilVote" type="checkbox" />
                </label>
                <label class="toggle-row">
                  <span>允许改票</span>
                  <input v-model="compose.editable" type="checkbox" />
                </label>
                <label class="toggle-row">
                  <span>匿名投票</span>
                  <input v-model="compose.anonymous" type="checkbox" />
                </label>
                <label class="toggle-row">
                  <span>允许补充选项</span>
                  <input v-model="compose.allowCustomOption" type="checkbox" :disabled="compose.type !== 'single'" />
                </label>
                <label class="toggle-row span-all">
                  <span>仅限相伴账号投票（开启实名防刷）</span>
                  <input v-model="compose.requireAuth" type="checkbox" />
                </label>
              </div>
            </div>
          </template>

          <div v-if="compose.error" class="form-err">{{ compose.error }}</div>
        </div>
        <div class="modal-foot">
          <button class="btn-soft" type="button" @click="composerModalOpen = false">取消</button>
          <button class="btn-brand" type="button" :disabled="submitting" @click="handlePublishPoll">
            {{ compose.target === 'proposal' ? '投稿' : '发布' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Share Modal -->
    <div v-if="shareModalOpen && activePoll" class="modal-wrap" role="dialog" aria-modal="true" @click.self="shareModalOpen = false">
      <div class="modal-box narrow">
        <div class="modal-head">
          <h2>分享投票</h2>
          <button class="close-btn" type="button" aria-label="关闭" @click="shareModalOpen = false">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div class="modal-body">
          <div class="share-card">
            <div style="display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: var(--ink-3)">
              <span style="font-weight: 800; color: var(--brand)">每日一议</span>
              <span class="mono-code">{{ activePoll.issueNo || '社区投票' }}</span>
            </div>
            <div style="font-size: 16px; font-weight: 800; line-height: 1.38; color: var(--ink)">
              {{ activePoll.title }}
            </div>
            <div class="sc-box">
              <div style="min-width: 0">
                <div style="font-size: 12px; color: var(--ink-3)">独立投票详情页</div>
                <div class="mono-code" style="font-size: 12px; color: var(--ink-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                  {{ shareUrl }}
                </div>
              </div>
              <span class="tnum" style="font-size: 12px; font-weight: 700; color: var(--brand); flex-shrink: 0">
                {{ fmt(activePoll.totalVotes) }} 人
              </span>
            </div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="btn-soft" type="button" @click="copyShareText">复制文案</button>
          <button class="btn-brand" type="button" @click="copyShareLink">复制链接</button>
        </div>
      </div>
    </div>

    <!-- XiangBan Unified Account Modal -->
    <div v-if="authModalOpen" class="modal-wrap" role="dialog" aria-modal="true" @click.self="authModalOpen = false">
      <div class="modal-box narrow">
        <div class="modal-head">
          <h2>相伴统一账号</h2>
          <button class="close-btn" type="button" aria-label="关闭" @click="authModalOpen = false">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div class="modal-body">
          <template v-if="session">
            <div style="display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 12px; background: var(--surface-2)">
              <span class="acct-btn" style="width: 40px; height: 40px; font-size: 15px">{{ userInitial }}</span>
              <div>
                <div style="font-size: 14.5px; font-weight: 800">{{ session.user.username }}</div>
                <div style="font-size: 12px; color: var(--ink-3)">已通过相伴账号登录 · 可跨设备同步表态</div>
              </div>
            </div>
            <button class="btn-soft" style="height: 38px; justify-content: center" type="button" @click="handleLogout">
              退出登录
            </button>
          </template>

          <template v-else-if="authForm.regToken">
            <p style="margin: 0; font-size: 13px; color: var(--ink-2)">
              首次使用该账号，请设置社区昵称与密码完成注册。
            </p>
            <div class="form-group">
              <label class="form-label">昵称</label>
              <input v-model="authForm.regUsername" class="field-in" type="text" placeholder="2–20 个字符" maxlength="20" />
            </div>
            <div class="form-group">
              <label class="form-label">登录密码</label>
              <input v-model="authForm.regPassword" class="field-in" type="password" placeholder="至少 6 位" />
            </div>
            <div v-if="authForm.error" class="form-err">{{ authForm.error }}</div>
            <button class="btn-brand" style="height: 38px; justify-content: center" type="button" :disabled="authForm.busy" @click="handleAuthSubmit">
              完成注册并登录
            </button>
          </template>

          <template v-else>
            <p v-if="authHint" style="margin: 0; font-size: 13px; color: var(--ink-2)">{{ authHint }}</p>
            <div class="seg-grid">
              <button
                class="seg-opt"
                :aria-pressed="authForm.mode === 'code'"
                type="button"
                @click="authForm.mode = 'code'"
              >
                验证码登录
              </button>
              <button
                class="seg-opt"
                :aria-pressed="authForm.mode === 'password'"
                type="button"
                @click="authForm.mode = 'password'"
              >
                密码登录
              </button>
            </div>
            <div class="form-group">
              <label class="form-label">{{ authMethods.phone ? '邮箱或手机号' : '邮箱地址' }}</label>
              <input
                v-model="authForm.identifier"
                class="field-in"
                type="text"
                :placeholder="authMethods.phone ? '输入邮箱或手机号' : '输入邮箱地址'"
              />
            </div>

            <div v-if="authForm.mode === 'code'" class="form-group">
              <label class="form-label">验证码</label>
              <div class="code-row">
                <input
                  v-model="authForm.code"
                  class="field-in"
                  type="text"
                  placeholder="6 位验证码"
                  maxlength="8"
                  @keydown.enter="handleAuthSubmit"
                />
                <button
                  class="btn-soft"
                  style="height: 38px; flex-shrink: 0"
                  type="button"
                  :disabled="authForm.countdown > 0 || authForm.busy"
                  @click="handleSendCode"
                >
                  {{ authForm.countdown > 0 ? `${authForm.countdown}s` : '获取验证码' }}
                </button>
              </div>
            </div>

            <div v-else class="form-group">
              <label class="form-label">密码</label>
              <input
                v-model="authForm.password"
                class="field-in"
                type="password"
                placeholder="输入登录密码"
                @keydown.enter="handleAuthSubmit"
              />
            </div>

            <div v-if="authForm.error" class="form-err">{{ authForm.error }}</div>
            <button
              class="btn-brand"
              style="height: 38px; justify-content: center"
              type="button"
              :disabled="authForm.busy"
              @click="handleAuthSubmit"
            >
              {{ authForm.busy ? '请稍候…' : '登录相伴账号' }}
            </button>
          </template>
        </div>
      </div>
    </div>

    <div class="toast" :class="{ show: toastVisible }" role="status" aria-live="polite">
      {{ toastMsg }}
    </div>
  </div>
</template>
