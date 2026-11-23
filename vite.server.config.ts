import { defineConfig } from 'vite'
import { buildId } from './tools/build-id.ts'

// The server bundled for Node: shared/ uses extensionless imports that Node cannot resolve on its own.
export default defineConfig({
  // the version clients must send (server/version.ts): the same value the client build gets (tools/build-id.ts)
  define: { __BUILD__: JSON.stringify(buildId()) },
  build: {
    ssr: 'server/index.ts',
    outDir: 'dist-server',
    emptyOutDir: true,
    // The VPS runs Node 20.
    target: 'node20',
    rollupOptions: { output: { entryFileNames: 'index.js' } },
  },
})
