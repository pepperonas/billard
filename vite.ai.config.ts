import { defineConfig } from 'vite'

// Lib bundle of the AI + game layer for the think-time bench (`npm run ai:bench`).
export default defineConfig({
  build: {
    lib: { entry: 'e2e/ai-bench-entry.ts', formats: ['es'], fileName: 'ai' },
    outDir: 'dist-ai',
    minify: false,
    emptyOutDir: true,
  },
})
