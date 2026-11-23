/**
 * This server's build version, compared with the `v` every client sends on create / join / resume. Vite bakes
 * `__BUILD__` into the bundle (vite.server.config.ts, tools/build-id.ts: the same value the client is built with);
 * run from source (tests) it is "dev", as the client's is.
 */
export const BUILD: string = typeof __BUILD__ === 'string' ? __BUILD__ : 'dev'
