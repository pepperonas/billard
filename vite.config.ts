import { defineConfig } from 'vite'

export default defineConfig({
  root: 'client',
  base: './',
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
