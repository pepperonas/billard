import { defineConfig } from 'vite'
import { swPrecache } from './tools/sw-precache.ts'
import { buildId } from './tools/build-id.ts'
import pkg from './package.json' with { type: 'json' }

/**
 * The build version baked into the bundle (`__BUILD__`, `__billard.pwa.state().build`, the `v` of create / join /
 * resume): tools/build-id.ts, the same value vite.server.config.ts gives the server. The dev server says "dev" (as a
 * server run from source does); BILLARD_BUILD overrides both (the e2e update check builds two labelled versions).
 */
export default defineConfig(({ command }) => ({
  root: 'client',
  base: './',
  // `__VERSION__`: the semver of package.json (the single source; CHANGELOG.md's newest heading is pinned to it)
  define: { __BUILD__: JSON.stringify(command === 'serve' ? (process.env.BILLARD_BUILD ?? 'dev') : buildId()), __VERSION__: JSON.stringify(pkg.version) },
  // after the build: the service worker gets this build's file list and version
  plugins: [swPrecache()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    // Three.js is one large module that cannot be split further; the game itself stays small.
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      input: ['client/index.html', 'client/touch-practice.html'],
      // Three.js changes less often than the game: its own file stays cached across game updates.
      output: { manualChunks: (id) => (id.includes('node_modules/three') ? 'three' : undefined) },
    },
  },
  server: { fs: { allow: ['..'] }, proxy: { '/ws': { target: 'ws://127.0.0.1:4279', ws: true }, '/api': { target: 'http://127.0.0.1:4279' } } },
}))
