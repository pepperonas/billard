// Think time of the computer player: `aiMove` per level in a Chromium Web Worker, 30 mid-game
// positions per level and game. Run with `npm run ai:bench` (`-- --levels=3 --kinds=8ball --count=30`).
// Limit: level 3 median ≤ 1.5 s and max ≤ 4 s (exit code 1 otherwise).
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d
const LEVELS = arg('levels', '0,1,2,3').split(',').map(Number)
const KINDS = arg('kinds', '8ball,snooker').split(',')
const COUNT = Number(arg('count', '30'))
const MEDIAN_MAX = 1500
const MAX_MAX = 4000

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

// a classic worker script: the bundle without its export statement (the entry installs onmessage itself)
const src = readFileSync(join(process.cwd(), 'dist-ai/ai.js'), 'utf8').replace(/^export\s*\{[^}]*\};?\s*$/m, '')
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

const browser = await chromium.launch({ executablePath: browserPath() })
let fail = false
try {
  const page = await browser.newPage()
  await page.goto('about:blank')
  for (const kind of KINDS) {
    const all = await page.evaluate(
      ({ src, kind, levels, count }) =>
        new Promise((resolve, reject) => {
          const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
          const w = new Worker(url)
          w.onmessage = (e) => (w.terminate(), resolve(e.data))
          w.onerror = (e) => (w.terminate(), reject(new Error(`worker: ${e.message} ${e.filename}:${e.lineno}`)))
          w.postMessage({ kind, levels, count })
        }),
      { src, kind, levels: LEVELS, count: COUNT },
    )
    LEVELS.forEach((level, li) => {
      const rows = all[li]
      const ms = rows.map((r) => r.ms)
      const sims = rows.map((r) => r.sims)
      const med = median(ms)
      const max = Math.max(...ms)
      const msPerSim = ms.reduce((a, b) => a + b, 0) / Math.max(1, sims.reduce((a, b) => a + b, 0))
      const over = level === 3 && (med > MEDIAN_MAX || max > MAX_MAX)
      if (over) fail = true
      console.log(
        `${kind.padEnd(7)} level ${level}: n ${rows.length} median ${med.toFixed(0)} ms  max ${max.toFixed(0)} ms  sims/move median ${median(sims)} max ${Math.max(...sims)}  ${msPerSim.toFixed(1)} ms/sim  decisions ${rows.filter((r) => r.kind === 'decide').length}${over ? '  OVER LIMIT' : ''}`,
      )
    })
  }
} finally {
  await browser.close()
}
process.exit(fail ? 1 : 0)
