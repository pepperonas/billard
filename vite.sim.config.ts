import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    lib: { entry: 'shared/sim/index.ts', formats: ['es'], fileName: 'sim' },
    outDir: 'dist-sim',
    minify: false,
    emptyOutDir: true,
  },
})
