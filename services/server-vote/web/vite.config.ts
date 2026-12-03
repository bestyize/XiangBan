import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:55028',
      '/health': 'http://127.0.0.1:55028',
      '/account-api': {
        target: 'https://account.xiangban.xyz',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/account-api/, '/api'),
      },
    },
  },
});
