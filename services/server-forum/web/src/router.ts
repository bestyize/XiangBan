import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import HomeView from '@/views/HomeView.vue'
import DiscussView from '@/views/DiscussView.vue'
import { galleryRunLocation } from '@/lib/ideaPlayers'
import { galleryTab } from '@/lib/microGallery'
import { useSession } from '@/stores/session'
import { trackRoute } from '@/lib/analytics'
import { canonicalCategory, discussionTab, resourceTabForCategory } from '@/lib/communityStructure'

const routes: RouteRecordRaw[] = [
  { path: '/me/subscriptions', name: 'subscriptions', component: () => import('@/views/SubscriptionsView.vue'), meta: { auth: true } },
  { path: '/', name: 'home', component: HomeView },
  { path: '/ai', name: 'ai', component: () => import('@/views/AiDownloadView.vue') },
  { path: '/create', name: 'create', component: () => import('@/views/CreateView.vue') },
  { path: '/create/works', name: 'app-works', component: () => import('@/views/CreateView.vue') },
  { path: '/create/run/ideas/:slug', name: 'idea-run', component: () => import('@/views/RunAppView.vue'), meta: { bare: true } },
  { path: '/create/run/:id(\\d+)/:version(\\d+)', name: 'app-run', component: () => import('@/views/RunAppView.vue'), meta: { bare: true } },
  { path: '/create/run/:gameId([a-z0-9-]+)', name: 'builtin-run', component: () => import('@/views/RunAppView.vue'), meta: { bare: true } },
  { path: '/me', name: 'me', component: () => import('@/views/MeView.vue') },
  { path: '/frontier', name: 'frontier', component: () => import('@/views/FrontierView.vue') },
  { path: '/frontier/:key', name: 'frontier-detail', component: () => import('@/views/FrontierView.vue') },
  { path: '/daily', name: 'daily', component: () => import('@/views/DailyView.vue') },
  { path: '/daily/:key', name: 'daily-detail', component: () => import('@/views/DailyView.vue') },
  { path: '/tools/:key', name: 'tool-detail', component: () => import('@/views/ToolView.vue') },
  { path: '/repo/:owner/:repo', name: 'repo-detail', component: () => import('@/views/RepoView.vue') },
  { path: '/intel', name: 'intel', component: () => import('@/views/IntelView.vue') },
  ...([['/news', 'news'], ['/open-source', 'opensource'], ['/rankings', 'rankings']] as const)
    .map<RouteRecordRaw>(([path, tab]) => ({ path, redirect: to => ({ name: 'intel', query: { ...to.query, tab }, hash: to.hash }) })),
  { path: '/open-source/collections/:key', name: 'open-source-collection', component: () => import('@/views/OpenSourceCollectionView.vue') },
  { path: '/open-source/:owner/:repo', name: 'open-source-project', component: () => import('@/views/OpenSourceDetailView.vue') },
  { path: '/discuss', name: 'discuss', component: DiscussView },
  { path: '/ideas', name: 'ideas', redirect: to => {
    const { category, tab, ...query } = to.query
    if (category !== undefined) delete query.page
    return { name: 'home', query: { ...query, tab: tab === galleryTab.key || tab === 'following' ? tab : undefined }, hash: to.hash }
  } },
  { path: '/ideas/works/:slug', name: 'idea-work', component: () => import('@/views/IdeaWorkView.vue') },
  { path: '/models', name: 'model-rankings', component: () => import('@/views/ModelRankingsView.vue') },
  { path: '/resources', name: 'resources', component: () => import('@/views/ResourcesView.vue') },
  { path: '/contact', name: 'contact', component: () => import('@/views/ContactView.vue') },
  { path: '/challenges', name: 'challenges', component: () => import('@/views/ChallengesView.vue') },
  { path: '/challenges/:key', name: 'challenge', component: () => import('@/views/ChallengeView.vue') },
  { path: '/schemes', name: 'schemes', component: () => import('@/views/SchemesView.vue') },
  { path: '/schemes/new', name: 'scheme-publish', component: () => import('@/views/SchemePublishView.vue'), meta: { auth: true } },
  { path: '/schemes/:id(\\d+)', name: 'scheme', component: () => import('@/views/SchemeView.vue') },
  { path: '/packs/:id(\\d+)', name: 'pack', component: () => import('@/views/PackView.vue') },
  { path: '/weekly', redirect: { name: 'intel', query: { tab: 'news', archive: 'weekly' } } },
  { path: '/publish', name: 'publish', redirect: to => ({ name: 'works', query: { packDialog: to.query.pack ?? 'new' } }) },
  { path: '/me/content-bookmarks', name: 'content-bookmarks', component: () => import('@/views/ContentBookmarksView.vue'), meta: { auth: true } },
  { path: '/me/scheme-backups', name:'scheme-backups', component:()=>import('@/views/SchemeBackupsView.vue'), meta:{auth:true} },
  { path: '/me/works', name: 'works', component: () => import('@/views/MyWorksView.vue'), meta: { auth: true } },
  { path: '/weekly/:week', name: 'weekly-issue', component: () => import('@/views/WeeklyView.vue') },
  { path: '/projects', redirect: { name: 'intel', query: { tab: 'news', archive: 'projects' } } },
  { path: '/projects/:slug', name: 'project', component: () => import('@/views/ProjectView.vue') },
  { path: '/c/:slug', name: 'category', component: () => import('@/views/CategoryView.vue') },
  { path: '/t/:id(\\d+)', name: 'topic', component: () => import('@/views/TopicView.vue') },
  { path: '/t/:id(\\d+)/edit', name: 'edit', redirect: to => ({ name: 'topic', params: to.params, query: { ...to.query, postDialog: 'edit' } }) },
  { path: '/new', name: 'new', redirect: ({ query }) => {
    const resource = typeof query.category === 'string' ? resourceTabForCategory(query.category) : undefined
    const section = resource || query.section === 'resources' ? 'resources' : 'discuss'
    const tab = section === 'resources' ? resource?.key ?? 'resource-help' : undefined
    return { name: section, query: { tab, postDialog: 'new', postSection: section, postBoard: query.category } }
  } },
  { path: '/tag/:name', name: 'tag', component: () => import('@/views/TagView.vue') },
  { path: '/search', name: 'search', component: () => import('@/views/SearchView.vue') },
  { path: '/u/:uid', name: 'user', component: () => import('@/views/UserView.vue') },
  { path: '/settings', name: 'settings', component: () => import('@/views/SettingsView.vue'), meta: { auth: true } },
  { path: '/notifications', name: 'notifications', component: () => import('@/views/NotificationsView.vue'), meta: { auth: true } },
  { path: '/points', name: 'points', component: () => import('@/views/PointsView.vue'), meta: { auth: true } },
  { path: '/rules', name: 'rules', component: () => import('@/views/StaticView.vue'), props: { page: 'rules' } },
  { path: '/terms', name: 'terms', component: () => import('@/views/StaticView.vue'), props: { page: 'terms' } },
  { path: '/privacy', name: 'privacy', component: () => import('@/views/StaticView.vue'), props: { page: 'privacy' } },
  { path: '/admin/:section?', name: 'admin', component: () => import('@/views/admin/AdminView.vue'), meta: { bare: true } },
  { path: '/:pathMatch(.*)*', name: 'notfound', component: () => import('@/views/NotFoundView.vue') },
]

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, saved) {
    if (saved) return saved
    // 帖子页负责定位异步加载的评论和楼层。
    if (to.name === 'topic' && (to.hash === '#replies' || /^#floor-[1-9]\d*$/.test(to.hash))) {
      return to.path === from.path ? undefined : { top: 0 }
    }
    if (to.hash) return { el: to.hash, top: 80 }
    if (to.path === from.path) {
      if (['/', '/discuss', '/intel', '/resources', '/models', '/daily'].includes(to.path) && to.fullPath !== from.fullPath) return { top:0 }
      return undefined
    }
    return { top: 0 }
  },
})

router.afterEach(to => trackRoute(to.name, to.query))

// 需要登录的页面：没登录就弹登录框，停在原页面（直接打开时回我的页）。
router.beforeEach((to, from) => {
  if (to.name === 'category' && typeof to.params.slug === 'string') {
    const slug = canonicalCategory(to.params.slug)
    const tab = discussionTab(slug)
    const resource = resourceTabForCategory(slug)
    const destination = slug === 'discuss' || tab !== 'all' ? { name: 'discuss' as const, tab: tab === 'all' ? undefined : tab }
      : slug === 'resources' || resource ? { name: 'resources' as const, tab: resource?.key }
      : slug === 'create' || (slug !== to.params.slug && slug.startsWith('create-')) ? { name: 'home' as const, tab: undefined } : null
    if (destination) return { name: destination.name, query: { ...to.query, tab: destination.tab }, hash: to.hash, replace: true }
  }
  if (to.name === 'home' && to.query.tab === galleryTab.key) {
    const run = galleryRunLocation(to.query.exhibit)
    if (run) return run
  }
  if (to.name === 'discuss' && to.query.tab === 'create') {
    const { tab, filter, page, ...query } = to.query
    return { name: 'home', query, hash: to.hash, replace: true }
  }
  if (to.name === 'discuss' && to.query.tab === 'casual-media') {
    return { name: 'discuss', query: { ...to.query, tab: undefined, filter: undefined, page: undefined }, hash: to.hash, replace: true }
  }
  if (to.name === 'resources') {
    const tab = typeof to.query.tab === 'string' ? to.query.tab : ''
    if (tab === 'open') return { name: 'intel', query: { ...to.query, tab: 'opensource' }, hash: to.hash, replace: true }
    if (tab === 'media' || canonicalCategory(tab) === 'discuss') {
      return { name: 'discuss', query: { ...to.query, tab: undefined, page: undefined }, hash: to.hash, replace: true }
    }
    if (tab === 'help' || tab === 'docs') return { name: 'resources', query: { ...to.query, tab: 'resource-help' }, hash: to.hash, replace: true }
    const resource = resourceTabForCategory(tab)
    if (resource && tab !== resource.key) {
      return { name: 'resources', query: { ...to.query, tab: resource.key }, hash: to.hash, replace: true }
    }
  }
  if (to.name === 'home') {
    const { tab, ...query } = to.query
    const intelTabs: Record<string, string> = { recommend: 'news', news: 'news', 'open-source': 'opensource', repos: 'opensource', rankings: 'rankings', weekly: 'news', projects: 'news' }
    const intel = typeof tab === 'string' ? intelTabs[tab] : undefined
    if (intel) return { name: 'intel', query: { ...query, tab: intel, ...(tab === 'repos' ? { category: 'hot' } : {}), ...(tab === 'weekly' || tab === 'projects' ? { archive: tab } : {}) }, hash: to.hash, replace: true }
    if (tab === 'nav' || tab === 'movies') return { name: 'resources', query: { ...query, tab }, hash: to.hash, replace: true }
    const kind = String(to.query.kind || to.query.tab || '')
    if (kind === 'schemes') return { path: '/schemes', query: {...to.query, tab: undefined, kind: undefined} }
    if (['game','widget','wallpaper','effect','pet','skill','expert','workflow','reminder','routine','task','goal'].includes(kind)) {
      return {path:'/', query:{...to.query, filter:undefined, kind:undefined, tab:undefined, page:undefined}, hash:to.hash}
    }
  }
  if (!to.meta.auth) return
  const session = useSession()
  if (session.loggedIn) return
  session.loginReturnTo = to.fullPath
  session.loginOpen = true
  return from.name ? false : { name: 'me' }
})
