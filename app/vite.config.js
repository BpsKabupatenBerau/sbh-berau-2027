import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

// One id per build. The app compares it with /version.json to notice a new deploy and reload,
// and the service worker's cache name is stamped with it so every deploy starts with a clean cache.
const BUILD_ID = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 10) || Date.now().toString(36);

function buildStamp() {
  let outDir = 'dist';
  return {
    name: 'spkrt-build-stamp',
    apply: 'build',
    configResolved(c) { outDir = resolve(c.root, c.build.outDir); },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: BUILD_ID }) });
    },
    closeBundle() {
      const sw = resolve(outDir, 'sw.js');
      if (existsSync(sw)) writeFileSync(sw, readFileSync(sw, 'utf8').replace(/spkrt-shell-[\w-]+/, `spkrt-shell-${BUILD_ID}`));
    },
  };
}

// base './' lets the built files work from any folder on the VPS
export default defineConfig({
  base: './',
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  plugins: [react(), buildStamp()],
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 900 },
});
