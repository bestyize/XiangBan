import { createApp } from 'vue'
import { createPinia } from 'pinia'
import '@fontsource-variable/bricolage-grotesque/wght.css'
import './styles/base.css'
import './ui/tokens/ui-tokens.css'
import App from './App.vue'
import './styles/community-desktop.css'
import './styles/community-cards.css'
import { router } from './router'

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  const key = 'xb:preload-reloaded'
  if (sessionStorage.getItem(key)) return
  sessionStorage.setItem(key, '1')
  window.location.reload()
})

// 服务端为搜索引擎预渲染的内容放在 #app 里，Vue 挂载时整体替换。
createApp(App).use(createPinia()).use(router).mount('#app')
