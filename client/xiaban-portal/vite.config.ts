import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';

const LOCAL_ASSETS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../services/server-xiaoban/docs/design-specs/prototypes/assets',
);
const LOCAL_ASSETS_PREFIX = '/__local_assets__/';

function localPortalAssetsPlugin(): Plugin {
  return {
    name: 'local-portal-assets',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url?.split('?')[0] ?? '';
        if (!rawUrl.startsWith(LOCAL_ASSETS_PREFIX)) {
          next();
          return;
        }
        const relPath = decodeURIComponent(rawUrl.slice(LOCAL_ASSETS_PREFIX.length));
        const filePath = path.resolve(LOCAL_ASSETS_DIR, relPath);
        if (!filePath.startsWith(`${LOCAL_ASSETS_DIR}${path.sep}`) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          res.statusCode = 404;
          res.end('Not Found');
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        const contentType =
          ext === '.webp' ? 'image/webp'
            : ext === '.png' ? 'image/png'
              : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
                : ext === '.svg' ? 'image/svg+xml'
                  : 'application/octet-stream';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'no-cache');
        fs.createReadStream(filePath).pipe(res);
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  base: '/',
  define:
    command === 'serve' && !process.env.VITE_ASSET_BASE
      ? { 'import.meta.env.VITE_ASSET_BASE': JSON.stringify('/__local_assets__') }
      : undefined,
  plugins: [vue(), localPortalAssetsPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5179,
    proxy: {
      '/api/v1/desktop': {
        target: 'https://manager.xiangban.xyz',
        changeOrigin: true,
      },
    },
  },
}));
