import { defineConfig } from 'vite'
import { swPrecache } from './tools/sw-precache.ts'

/** A label baked into the bundle (`__billard.build`): the e2e update check builds two versions that differ only in it. */
const BUILD = JSON.stringify(process.env.BILLARD_BUILD ?? 'dev')

export default defineConfig({
  root: 'client',
  base: './',
  define: { __BUILD__: BUILD },
  // after the build: the service worker gets this build's file list and version
  plugins: [swPrecache()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    // Three.js is one large module that cannot be split further; the game itself stays small.
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      // Three.js changes less often than the game: its own file stays cached across game updates.
      output: { manualChunks: (id) => (id.includes('node_modules/three') ? 'three' : undefined) },
    },
  },
  server: { fs: { allow: ['..'] }, proxy: { '/ws': { target: 'ws://127.0.0.1:4279', ws: true } } },
})
