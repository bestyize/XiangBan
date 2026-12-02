import { createApp } from 'vue';
import App from './App.vue';

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  const key = 'xb:preload-reloaded';
  if (sessionStorage.getItem(key)) return;
  sessionStorage.setItem(key, '1');
  window.location.reload();
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((regs) => {
    for (const r of regs) r.unregister();
  });
}

createApp(App).mount('#app');
