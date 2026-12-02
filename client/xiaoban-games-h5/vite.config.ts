import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';

function stampServiceWorkerVersion(): Plugin {
  let outDir = 'dist';
  return {
    name: 'stamp-sw-version',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const swPath = resolve(outDir, 'sw.js');
      if (!existsSync(swPath)) return;
      const indexPath = resolve(outDir, 'index.html');
      const seed = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : String(Date.now());
      const version = createHash('sha256').update(seed).digest('hex').slice(0, 10);
      const sw = readFileSync(swPath, 'utf8').replaceAll('__SW_BUILD_VERSION__', version);
      writeFileSync(swPath, sw, 'utf8');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [vue(), stampServiceWorkerVersion()],
  server: {
    host: '127.0.0.1',
    port: 5179,
    proxy: {
      '/account-api': {
        target: 'https://account.xiangban.xyz',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/account-api/, '/api')
      }
    }
  }
});
