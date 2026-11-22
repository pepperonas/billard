// Determinism of the computer player, Node vs Chromium: `aiMove` on fixed mid-game positions (both games, every
// level) in a Chromium Web Worker and in Node from the same bundle (`dist-ai/ai.js`); every move must hash the same.
// Run with `npm run ai:determinism` (`-- --count=4`). `--counter`: the browser side skews one seed; the check must
// report the mismatch (exit 0 only then).
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d
const COUNTER = process.argv.includes('--counter')
const COUNT = Number(arg('count', '3'))
const LEVELS = [0, 1, 2, 3]
const KINDS = ['8ball', 'snooker']

function browserPath() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  const cache = join(homedir(), 'Library/Caches/ms-playwright')
  if (!existsSync(cache)) return undefined
  const dirs = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
  for (const d of dirs) {
    const app = join(cache, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
    if (existsSync(app)) return app
    const linux = join(cache, d, 'chrome-linux/chrome')
    if (existsSync(linux)) return linux
  }
  return undefined
}

const bundle = join(process.cwd(), 'dist-ai/ai.js')
const { moveHashes } = await import(pathToFileURL(bundle).href)
const src = readFileSync(bundle, 'utf8').replace(/^export\s*\{[^}]*\};?\s*$/m, '')

const node = []
const web = []
const browser = await chromium.launch({ executablePath: browserPath() })
try {
  const page = await browser.newPage()
  await page.goto('about:blank')
  for (const kind of KINDS) {
    node.push(...moveHashes(kind, LEVELS, COUNT))
    const got = await page.evaluate(
      ({ src, kind, levels, count, skew }) =>
        new Promise((resolve, reject) => {
          const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
          const w = new Worker(url)
          w.onmessage = (e) => (w.terminate(), resolve(e.data))
          w.onerror = (e) => (w.terminate(), reject(new Error(`worker: ${e.message} ${e.filename}:${e.lineno}`)))
          w.postMessage({ kind, levels, count, hashes: true, skew })
        }),
      { src, kind, levels: LEVELS, count: COUNT, skew: COUNTER },
    )
    web.push(...got)
  }
} finally {
  await browser.close()
}

const diff = node.filter((h, i) => h !== web[i])
const same = node.length === web.length && diff.length === 0
if (COUNTER) {
  if (same) {
    console.error(`COUNTER FAILED: the skewed seed went unnoticed (${node.length} moves)`)
    process.exit(1)
  }
  console.log(`COUNTER OK: mismatch detected (${diff.join(', ')} vs ${web.filter((h, i) => h !== node[i]).join(', ')})`)
  process.exit(0)
}
if (!same) {
  console.error(`MISMATCH: Node ${node.length} moves, Chromium ${web.length}; differing: ${diff.join(', ')}`)
  process.exit(1)
}
console.log(`OK ${node.length} moves identical (${KINDS.join(', ')}; levels ${LEVELS.join(', ')}; ${COUNT} positions each)`)
