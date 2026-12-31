import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { levelMedia } from '../client/src/render/media.ts'

/** The precache may not grow past this (plan ruling: ≤ 15 MB, the first load on a phone). */
export const PRECACHE_MAX = 15 * 1024 * 1024

/**
 * Fills the service worker with the files of this build and a version made from them (adapted from Netzroller).
 * Hashed names cover the bundles; `content` carries the files that keep their name (index.html, manifest, media).
 * Any change gives a new version, and with it a new cache.
 */
export function injectPrecache(source: string, files: string[], content = ''): string {
  const sorted = [...files].sort()
  const version = createHash('sha256').update(sorted.join('\n') + '\n' + content + '\n' + source).digest('hex').slice(0, 12)
  return source.replace("'__VERSION__'", `'${version}'`).replace('[] /* __PRECACHE__ */', JSON.stringify(sorted))
}

/** Textures, the light map, the recorded room and the help clips: fixed names, so their content must go into the version. */
const MEDIA = /^(assets\/(tex|env|amb|prop)|help)\//
/** The bundles Vite names by content hash (the same rule as the server's immutable header). */
const HASHED = /^assets\/[^/]+-[A-Za-z0-9_-]{8}\.(js|css|wasm)$/
/** Files for other sites, never loaded by the game: the link preview image, the crawler files. */
const NOT_GAME = /^(og(?:-(?:8ball|snooker)-(?:club|miami|dive))?\.(png|jpg)|robots\.txt|sitemap\.xml)$/
/** What the low and medium levels load, read from the level table (render/media.ts); high/ultra media are stored on first use. */
const INSTALLED_MEDIA = new Set([...levelMedia('low'), ...levelMedia('medium')])

/**
 * The files to install, and the content that makes the version: the app shell and the low/medium media are installed;
 * every file without a hash in its name (the page, the manifest, the icons, all media) counts by content.
 */
export function precachePlan(all: string[], read: (f: string) => Buffer): { list: string[]; content: string } {
  const files = all.filter((f) => !NOT_GAME.test(f))
  const list = files.filter((f) => !MEDIA.test(f) || INSTALLED_MEDIA.has(f))
  const unhashed = files.filter((f) => !HASHED.test(f)).sort()
  const content = unhashed.map((f) => f + ':' + createHash('sha256').update(read(f)).digest('hex')).join('\n')
  return { list, content }
}

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))

/** Rewrites `<outDir>/sw.js` with the list of built files and their version. Returns the plan (for the build log). */
export function stampServiceWorker(outDir: string): { list: string[]; bytes: number } {
  const sw = join(outDir, 'sw.js')
  const files = walk(outDir)
    .map((f) => relative(outDir, f).split('\\').join('/'))
    .filter((f) => f !== 'sw.js' && !f.endsWith('.map'))
  const plan = precachePlan(files, (f) => readFileSync(join(outDir, f)))
  writeFileSync(sw, injectPrecache(readFileSync(sw, 'utf8'), plan.list, plan.content))
  const bytes = plan.list.reduce((s, f) => s + readFileSync(join(outDir, f)).length, 0)
  return { list: plan.list, bytes }
}

/** Vite plugin: after the build, stamp dist/sw.js; the build fails if the precache outgrows PRECACHE_MAX. */
export function swPrecache(): Plugin {
  let outDir = ''
  return {
    name: 'sw-precache',
    apply: 'build',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir)
    },
    closeBundle() {
      const { list, bytes } = stampServiceWorker(outDir)
      if (bytes > PRECACHE_MAX) throw new Error(`precache ${bytes} bytes > ${PRECACHE_MAX}`)
      console.log(`sw-precache: ${list.length} files, ${bytes} bytes`)
    },
  }
}
