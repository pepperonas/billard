/**
 * The content security policy of billard.celox.io. nginx sends it in production (deploy/billard.celox.io.conf, a test
 * keeps both equal); the Node server sends it only with the debug flag `--csp`, to check it locally in Chromium.
 *
 * Each source is there because the build needs it (checked against dist/ and in Chromium):
 * - script-src 'self': the bundles only; no inline script, no eval, no WebAssembly (dist/ has no .wasm and nothing
 *   instantiates one), so no 'wasm-unsafe-eval'.
 * - worker-src 'self': the physics and computer workers are module workers from assets/; the service worker is /sw.js.
 * - img-src 'self' data:: textures and icons from this server; SMAA (high and ultra) loads its two lookup textures as
 *   data: PNGs. No blob: — no code creates object URLs.
 * - connect-src 'self': the light map (HDRLoader fetch), the service worker's precache, and the duel's same-origin
 *   wss:// at /ws ('self' covers it in current browsers).
 * - style-src 'self': the one stylesheet; the code sets styles through the CSSOM, never as attributes.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "worker-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')
