import { createRouter, createWebHistory } from 'vue-router';
import { hooks, session } from './lib/api';

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: (to, from) => (to.name === 'store-detail' || from.name === 'store-detail' ? false : { top: 0 }),
  routes: [
    { path: '/', redirect: '/experts' },
    { path: '/:kind(skills|experts|connectors)', name: 'store', component: () => import('./views/StoreView.vue'), props: true },
    { path: '/:kind(skills|experts|connectors)/:ns/:slug', name: 'store-detail', component: () => import('./views/StoreView.vue'), props: true },
    { path: '/admin/login', name: 'admin-login', component: () => import('./views/admin/LoginView.vue'), meta: { title: '登录' } },
    {
      path: '/admin',
      component: () => import('./views/admin/AdminLayout.vue'),
      meta: { admin: true },
      children: [
        { path: '', name: 'admin-dashboard', component: () => import('./views/admin/DashboardView.vue'), meta: { title: '总览' } },
        { path: 'sources', name: 'admin-sources', component: () => import('./views/admin/SourcesView.vue'), meta: { title: '采集来源' } },
        { path: 'jobs', name: 'admin-jobs', component: () => import('./views/admin/JobsView.vue'), meta: { title: '采集任务' } },
        { path: 'staging', name: 'admin-staging', component: () => import('./views/admin/StagingView.vue'), meta: { title: '暂存区' } },
        { path: 'library', name: 'admin-library', component: () => import('./views/admin/LibraryView.vue'), meta: { title: '内容库' } },
        { path: 'categories', name: 'admin-categories', component: () => import('./views/admin/CategoriesView.vue'), meta: { title: '分类' } },
        { path: 'settings', name: 'admin-settings', component: () => import('./views/admin/SettingsView.vue'), meta: { title: '设置' } },
      ],
    },
    { path: '/:pathMatch(.*)*', component: () => import('./views/NotFound.vue') },
  ],
});

router.beforeEach((to) => {
  if (to.matched.some((r) => r.meta.admin) && !session.token) {
    return { name: 'admin-login', query: { redirect: to.fullPath } };
  }
});

const KIND_SEO: Record<string, { title: string; description: string }> = {
  experts: {
    title: 'AI 专家目录 · 小伴市场',
    description: '浏览并一键安装小伴桌面 AI 专家配置，覆盖编程、写作、科研与日常效率场景。',
  },
  skills: {
    title: 'Agent 技能目录 · 小伴市场',
    description: '探索面向小伴桌面与 AI Agent 的开放技能包（Skills），即装即用。',
  },
  connectors: {
    title: '连接器目录 · 小伴市场',
    description: '浏览小伴桌面可用的 MCP 与工具连接器，打通本地与云端工作流。',
  },
};

router.afterEach((to) => {
  const isAdmin = to.matched.some((r) => r.meta.admin) || to.name === 'admin-login';
  const robots = document.querySelector('meta[name="robots"]');
  robots?.setAttribute('content', isAdmin ? 'noindex, nofollow' : 'index, follow');

  if (isAdmin) {
    const t = to.meta.title as string | undefined;
    document.title = t ? `${t} · 小伴市场后台` : '小伴市场后台';
    return;
  }

  const kind = typeof to.params.kind === 'string' ? to.params.kind : 'experts';
  const preset = KIND_SEO[kind] ?? {
    title: '小伴市场 · AI 专家、技能与连接器目录',
    description: '小伴桌面的 AI 专家、Agent 技能与连接器官方目录。',
  };
  const slug = typeof to.params.slug === 'string' ? to.params.slug : '';
  const title = slug ? `${slug} · ${preset.title}` : preset.title;
  const canonicalUrl = `https://market.xiangban.xyz${to.path}`;
  document.title = title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', preset.description);
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', canonicalUrl);
  document.querySelector('meta[property="og:title"]')?.setAttribute('content', title);
  document.querySelector('meta[property="og:description"]')?.setAttribute('content', preset.description);
  document.querySelector('meta[property="og:url"]')?.setAttribute('content', canonicalUrl);
});

hooks.onUnauthorized = () => {
  if (router.currentRoute.value.name !== 'admin-login') {
    router.push({ name: 'admin-login', query: { redirect: router.currentRoute.value.fullPath } });
  }
};
