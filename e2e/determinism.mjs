// Node vs Chromium: the sim must produce bit-identical results. Run with `npm run e2e:determinism`.
// `--counter` perturbs Math.sqrt in the page only: the check must then see a mismatch.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const COUNTER = process.argv.includes('--counter')
const SEED = 1
const SHOTS = 1000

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

const sortK = (k) => Object.fromEntries(Object.entries(k).sort(([x], [y]) => (x < y ? -1 : 1)))
const bundlePath = join(process.cwd(), 'dist-sim/sim.js')
const t0 = Date.now()
const node = (await import(pathToFileURL(bundlePath).href)).runScenario(SEED, SHOTS)
const tNode = Date.now() - t0

// Make the ES bundle a plain script: drop its export statement, expose runScenario on window.
const src = readFileSync(bundlePath, 'utf8').replace(/^export\s*\{[^}]*\};?\s*$/m, '')
const nameMatch = /export\s*\{([^}]*)\}/.exec(readFileSync(bundlePath, 'utf8'))
const local = nameMatch[1].split(',').map((s) => s.trim()).find((s) => /\bas\s+runScenario$/.test(s) || s === 'runScenario')?.split(/\s+as\s+/)[0]
if (!local) throw new Error('runScenario export not found in bundle')

const browser = await chromium.launch({ executablePath: browserPath() })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(120_000)
  await page.goto('about:blank')
  const pre = COUNTER ? 'const __o = Math.sqrt; Math.sqrt = (x) => Math.fround(__o(x));\n' : ''
  const t1 = Date.now()
  await page.addScriptTag({
    content: `${pre}(() => {\n${src}\nwindow.__result = ${local}(${SEED}, ${SHOTS});\n})()`,
  })
  const res = await page.waitForFunction(() => window.__result, null, { timeout: 120_000 })
  const browserRes = await res.jsonValue()
  const tBrowser = Date.now() - t1
  const same = browserRes.hash === node.hash && browserRes.events === node.events && JSON.stringify(sortK(browserRes.kinds)) === JSON.stringify(sortK(node.kinds))
  if (COUNTER) {
    if (same) {
      console.error(`counter: check sees nothing (both ${node.hash})`)
      process.exit(1)
    }
    console.log(`counter: mismatch detected as expected (node ${node.hash}/${node.events}, browser ${browserRes.hash}/${browserRes.events})`)
  } else if (same) {
    console.log(`OK ${node.hash} (events ${node.events}; kinds ${JSON.stringify(sortK(node.kinds))}; node ${tNode} ms, chromium ${tBrowser} ms)`)
  } else {
    console.error(`MISMATCH node ${node.hash}/${node.events} browser ${browserRes.hash}/${browserRes.events}`)
    process.exit(1)
  }
} finally {
  await browser.close()
}
