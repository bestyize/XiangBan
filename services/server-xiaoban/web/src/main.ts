/// <reference types="vite-plugin-pwa/client" />
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { registerSW } from 'virtual:pwa-register'
import '@fontsource-variable/geist'
import '@fontsource/instrument-serif/400.css'
import '@fontsource/instrument-serif/400-italic.css'
import './styles/base.css'
import './composables/install'
import { isManagerHost } from './admin/site'
import App from './App.vue'
import { router } from './router'

createApp(App).use(createPinia()).use(router).mount('#app')

if (isManagerHost) {
  document.querySelector('link[rel="manifest"]')?.remove()
} else {
  registerSW()
}

// 清理旧的 Service Worker 与本地缓存，确保用户始终加载最新界面样式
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
