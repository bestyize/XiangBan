import { createApp } from 'vue';
import App from './App.vue';
import './styles/theme.css';

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  const key = 'xb:preload-reloaded';
  if (sessionStorage.getItem(key)) return;
  sessionStorage.setItem(key, '1');
  window.location.reload();
});

createApp(App).mount('#app');
