import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  server: {
    host: '127.0.0.1',
    port: 5186,
    proxy: {
      '/api': {
        target: process.env.WORKS_CLOUD_API || 'http://127.0.0.1:55025',
        changeOrigin: true,
      },
      '/w': {
        target: process.env.WORKS_CLOUD_API || 'http://127.0.0.1:55025',
        changeOrigin: true,
      },
      '/account-api': {
        target: process.env.WORKS_CLOUD_ACCOUNT_ORIGIN || 'https://account.xiangban.xyz',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/account-api/, '/api'),
      },
    },
  },
});
