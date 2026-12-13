// The browser-tab favicons and (with --app) the launcher icons, rendered to PNG with headless Chromium
// (never ImageMagick: it draws radial/linear gradients wrongly).
// The browser tab gets a pure, full-bleed 8-ball (favicon.svg, favicon-16/32.png, favicon.ico with 16/32/48):
// no outer tile or cue stick shrinking the ball, a bold typographic 8 in a warm ivory medallion, glossy resin
// highlight and a subtle rim so the black sphere stands cleanly apart from both dark and light tab bars.
// Usage: node tools/icons.mjs [--app]
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { encodeIco } from './ico.ts'
import { chromium } from 'playwright-core'

const PUB = new URL('../client/public/', import.meta.url).pathname

function browserPath() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  const cache = join(homedir(), 'Library/Caches/ms-playwright')
  const dirs = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
  for (const d of dirs) {
    for (const p of ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-linux/chrome']) {
      if (existsSync(join(cache, d, p))) return join(cache, d, p)
    }
  }
  throw new Error('no Chromium found; set CHROMIUM=/path')
}

/** Pure 8-ball mark in a 64×64 viewBox: glossy phenolic black sphere, subtle cloth bounce, warm ivory disc, bold 8. */
const EIGHT_PATH =
  'M60.5,44.7c-2.6,0-4.3,1.3-4.3,3.2c0,1.3,0.8,2.2,2,2.7c-1.5,0.6-2.5,1.7-2.5,3.3c0,2.3,1.9,3.8,4.8,3.8c2.9,0,4.8-1.5,4.8-3.8c0-1.6-1-2.7-2.5-3.3c1.2-0.5,2-1.4,2-2.7C64.8,46,63.1,44.7,60.5,44.7z M60.5,46.9c1.1,0,1.8,0.6,1.8,1.4c0,0.9-0.7,1.4-1.8,1.4c-1.1,0-1.8-0.5-1.8-1.4C58.7,47.5,59.4,46.9,60.5,46.9z M60.5,51.7c1.4,0,2.3,0.7,2.3,1.9c0,1.1-0.9,1.8-2.3,1.8c-1.4,0-2.3-0.7-2.3-1.8C58.2,52.4,59.1,51.7,60.5,51.7z'

const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <radialGradient id="ball" cx="35%" cy="28%" r="72%">
      <stop offset="0%" stop-color="#525B6E"/>
      <stop offset="42%" stop-color="#1A1E26"/>
      <stop offset="82%" stop-color="#080A0E"/>
      <stop offset="100%" stop-color="#030406"/>
    </radialGradient>
    <linearGradient id="rim" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#9BA6BA" stop-opacity="0.62"/>
      <stop offset="52%" stop-color="#454D5E" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#38D399" stop-opacity="0.44"/>
    </linearGradient>
    <linearGradient id="ivory" x1="0.18" y1="0.12" x2="0.85" y2="0.92">
      <stop offset="0%" stop-color="#FFFDF9"/>
      <stop offset="68%" stop-color="#F5EFE2"/>
      <stop offset="100%" stop-color="#DFD4BE"/>
    </linearGradient>
  </defs>
  <circle cx="32" cy="32" r="30.4" fill="url(#ball)" stroke="url(#rim)" stroke-width="1.6"/>
  <path d="M53.8,47.2 A26.6,26.6 0 0,1 19.2,55.6 A28.2,28.2 0 0,0 53.8,47.2 Z" fill="#38D399" fill-opacity="0.22"/>
  <circle cx="32" cy="33" r="17.2" fill="url(#ivory)"/>
  <g transform="translate(32 33) scale(1.72) translate(-60.5 -51.25)">
    <path d="${EIGHT_PATH}" fill="#11141B"/>
  </g>
  <ellipse cx="18.4" cy="14.8" rx="7.6" ry="3.6" transform="rotate(-38 18.4 14.8)" fill="#FFFFFF" fill-opacity="0.34"/>
</svg>
`

/** Crisp 16×16 tab master: clear black ball body around the ivory disc and a bold anti-aliased 8. */
const FAVICON_16 = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <radialGradient id="b16" cx="34%" cy="26%" r="74%">
      <stop offset="0%" stop-color="#586277"/>
      <stop offset="46%" stop-color="#181C24"/>
      <stop offset="100%" stop-color="#040507"/>
    </radialGradient>
  </defs>
  <circle cx="32" cy="32" r="30.2" fill="url(#b16)" stroke="#8893A8" stroke-opacity="0.58" stroke-width="2.2"/>
  <circle cx="32" cy="32.5" r="19" fill="#F8F3E8"/>
  <g transform="translate(32 32.5) scale(1.94) translate(-60.5 -51.25)">
    <path d="${EIGHT_PATH}" fill="#0D1016"/>
  </g>
  <ellipse cx="18" cy="14" rx="7.5" ry="3.6" transform="rotate(-38 18 14)" fill="#FFFFFF" fill-opacity="0.32"/>
</svg>
`

writeFileSync(join(PUB, 'favicon.svg'), FAVICON)
const browser = await chromium.launch({ executablePath: browserPath() })
const page = await browser.newPage({ deviceScaleFactor: 1 })

if (process.argv.includes('--app')) {
  const appSvg = readFileSync(join(PUB, 'icon.svg'), 'utf8')
  for (const [file, size] of [
    ['icon-192.png', 192],
    ['icon-512.png', 512],
    ['icon-180.png', 180],
  ]) {
    await page.setViewportSize({ width: size, height: size })
    await page.setContent(`<html><body style="margin:0;background:transparent">${appSvg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`)
    await page.screenshot({ path: join(PUB, file), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
    console.log(file, size)
  }
}

const tab = {}
for (const size of [16, 32, 48]) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<html><body style="margin:0;background:transparent">${(size === 16 ? FAVICON_16 : FAVICON).replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`)
  tab[size] = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
  if (size !== 48) writeFileSync(join(PUB, `favicon-${size}.png`), tab[size])
  console.log('favicon', size)
}
writeFileSync(join(PUB, 'favicon.ico'), encodeIco([16, 32, 48].map((size) => ({ size, png: tab[size] }))))
console.log('favicon.ico 16/32/48')
await browser.close()
