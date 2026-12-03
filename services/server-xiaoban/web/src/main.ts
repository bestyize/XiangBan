import { createApp } from 'vue'
import { createPinia } from 'pinia'
import '@fontsource-variable/geist'
import '@fontsource/instrument-serif/400.css'
import '@fontsource/instrument-serif/400-italic.css'
import './styles/base.css'
import './composables/install'
import { isManagerHost } from './admin/site'
import App from './App.vue'
import { router } from './router'
import { initAnalytics } from './analytics'

// 发版后旧标签页请求已被清理的异步 chunk 时自动刷新一次恢复
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  const key = 'xb:preload-reloaded'
  if (sessionStorage.getItem(key)) return
  sessionStorage.setItem(key, '1')
  window.location.reload()
})

const app = createApp(App).use(createPinia())
initAnalytics(router)
app.use(router).mount('#app')

if (isManagerHost) {
  document.querySelector('link[rel="manifest"]')?.remove()
}

// 清理旧的 Service Worker 与本地缓存，避免手机端长期命中历史预缓存
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const r of registrations) {
      r.unregister()
    }
  })
  if ('caches' in window) {
    caches.keys().then((keys) => {
      for (const k of keys) {
        caches.delete(k)
      }
    })
  }
}
