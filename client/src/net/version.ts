/**
 * This page's build version (`v` of create / join / resume). Vite bakes `__BUILD__` into the bundle
 * (vite.config.ts, tools/build-id.ts: the same value the server is built with); "dev" for the dev server and tests.
 */
export const BUILD: string = typeof __BUILD__ === 'string' ? __BUILD__ : 'dev'
