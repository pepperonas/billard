import { defineConfig } from 'vite'

// The server bundled for Node: shared/ uses extensionless imports that Node cannot resolve on its own.
export default defineConfig({
  build: {
    ssr: 'server/index.ts',
    outDir: 'dist-server',
    emptyOutDir: true,
    // The VPS runs Node 20.
    target: 'node20',
    rollupOptions: { output: { entryFileNames: 'index.js' } },
  },
})
