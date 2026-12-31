import { defineConfig, type Plugin } from 'vite'
import { swPrecache } from './tools/sw-precache.ts'
import { buildId } from './tools/build-id.ts'
import pkg from './package.json' with { type: 'json' }

/**
 * The page starts with a small script (boot.ts: the loading screen) that imports the game. The browser would only learn of
 * the game's files once that script has run: they are named in the page, so everything downloads side by side.
 */
function namesTheGame(): Plugin {
  return {
    name: 'names-the-game',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const chunks = Object.values(ctx.bundle ?? {}).filter((c) => c.type === 'chunk')
        const main = chunks.find((c) => c.facadeModuleId?.endsWith('/client/src/main.ts'))
        if (!main) throw new Error('names-the-game: no chunk of main.ts')
        // the drawing's worker first: without it the loading screen is an empty slate
        const chalk = Object.keys(ctx.bundle ?? {}).find((f) => /chalk-worker-[\w-]+\.js$/.test(f))
        return [
          ...(chalk ? [{ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `./${chalk}` }, injectTo: 'head' as const }] : []),
          ...[main.fileName, ...main.imports].map((f) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `./${f}` }, injectTo: 'head' as const })),
        ]
      },
    },
  }
}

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
  plugins: [namesTheGame(), swPrecache()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    // Three.js is one large module that cannot be split further; the game itself stays small.
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      input: ['client/index.html'],
      // Three.js changes less often than the game: its own file stays cached across game updates.
      output: { manualChunks: (id) => (id.includes('node_modules/three') ? 'three' : undefined) },
    },
  },
  server: { fs: { allow: ['..'] }, proxy: { '/ws': { target: 'ws://127.0.0.1:4279', ws: true }, '/api': { target: 'http://127.0.0.1:4279' } } },
}))
