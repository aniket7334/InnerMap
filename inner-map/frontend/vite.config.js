import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// CesiumJS needs its web workers and assets at /cesium (public/cesium, git-ignored, copied from
// node_modules). Copy them as part of Vite itself, so every build has them - whatever command
// the host runs (`vite build` on Vercel/Netlify, pnpm/yarn skipping "prebuild" hooks...).
// Without them the 3D globe stops with "An error occurred while rendering ... [object Object]".
function cesiumAssets() {
  const copy = () =>
    execFileSync(process.execPath, [fileURLToPath(new URL('./scripts/copy-cesium-assets.mjs', import.meta.url))], { stdio: 'inherit' });
  return {
    name: 'inner-map-cesium-assets',
    // runs before Vite copies public/ into dist/ (and before the dev server starts)
    configResolved: copy,
  };
}

// The React app calls the API with relative URLs (/api/...). Vite forwards them to
// the Express server, so the browser sees one origin (no CORS issues, and the
// service worker can treat everything under "/" as the app).
// DEV_PROXY_TARGET (e.g. in .env.live) sends them to the hosted server instead - used for live
// reload on a phone, where the app runs at http://localhost:5190 (same origin, so no CORS).
const proxyTo = (target) => ({
  '/api': { target, changeOrigin: true },
  '/tiles': { target, changeOrigin: true },
  '/globe-data': { target, changeOrigin: true },
});

// App version for More > About: "1.0.<number of git commits>", the same number the Android build
// uses as its versionName. Hosts that clone only the last commit (shallow) cannot count, so
// they show "1.0".
function appVersion() {
  try {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    if (git('rev-parse', '--is-shallow-repository') === 'true') return '1.0';
    return `1.0.${git('rev-list', '--count', 'HEAD')}`;
  } catch {
    return '1.0';
  }
}

export default defineConfig(({ mode }) => {
  const proxy = proxyTo(loadEnv(mode, process.cwd(), '').DEV_PROXY_TARGET || 'http://localhost:5000');
  return {
  define: {
    __APP_VERSION__: JSON.stringify(appVersion()),
    __APP_BUILT__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  plugins: [react(), cesiumAssets()],
  server: {
    port: 5173,
    proxy,
    // ../shared holds the routing engine used by both the browser and the backend.
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
  },
  preview: { port: 4173, proxy },
  worker: { format: 'es' },
  build: {
    // Keep every 2D page in the main bundle so the service worker caches the whole app on the
    // first visit. The 3D globe (CesiumJS, ~4 MB) is a separate chunk loaded only when opened,
    // which is why the warning limit is high.
    chunkSizeWarningLimit: 4500,
  },
  };
});
