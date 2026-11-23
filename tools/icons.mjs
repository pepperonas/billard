// The app icons: one mark (an 8-ball on dark green felt, drawn as shapes, no font), written as client/public/icon.svg
// and rendered to PNG with headless Chromium (never ImageMagick: it draws gradients wrongly).
// icon-192/512: rounded tile with transparent corners. icon-180 (apple-touch): full bleed (iOS rounds it itself).
// icon-maskable-512: full bleed, the mark scaled into the inner 80 % (the safe zone of every mask shape).
// The browser tab gets its own mark (favicon.svg, favicon-16/32.png, favicon.ico with 16/32/48): the tile and the
// shadow would shrink the ball to half the 16 px square and the 8 would be gone, so the ball fills the square, the
// white circle is larger and the 8 heavier; a thin grey rim keeps the black ball apart from a dark tab strip.
// Usage: node tools/icons.mjs
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { encodeIco } from './ico.ts'
import { chromium } from 'playwright-core'

const PUB = new URL('../client/public/', import.meta.url).pathname
const FELT = '#0d1a14'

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

/** The ball on the felt, in a 512 box centred at 256/256 (radius 172: inside the maskable safe circle once scaled 0.8). */
const MARK = `
  <ellipse cx="270" cy="424" rx="150" ry="24" fill="#000" opacity="0.45"/>
  <circle cx="256" cy="250" r="172" fill="url(#ball)"/>
  <circle cx="230" cy="220" r="78" fill="#f3efe4"/>
  <ellipse cx="230" cy="191" rx="21" ry="19" fill="none" stroke="#111" stroke-width="14"/>
  <ellipse cx="230" cy="244" rx="27" ry="25" fill="none" stroke="#111" stroke-width="14"/>
  <ellipse cx="176" cy="150" rx="46" ry="24" fill="#fff" opacity="0.28" transform="rotate(-35 176 150)"/>`
const DEFS = `<defs>
    <radialGradient id="felt" cx="0.45" cy="0.4" r="0.75"><stop offset="0" stop-color="#1d4a35"/><stop offset="1" stop-color="${FELT}"/></radialGradient>
    <radialGradient id="ball" cx="0.36" cy="0.32" r="0.75"><stop offset="0" stop-color="#4a4a4a"/><stop offset="0.45" stop-color="#151515"/><stop offset="1" stop-color="#020202"/></radialGradient>
  </defs>`
/** `rx`: the tile's corner radius (0 = full bleed); `scale`: the mark's size about the centre. */
const svg = (rx, scale = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  ${DEFS}
  <rect width="512" height="512" rx="${rx}" fill="url(#felt)"/>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">${MARK}
  </g>
</svg>
`

/** The tab mark in a 64 box: the ball fills it, the white circle carries a bold 8, one soft highlight. */
const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <radialGradient id="b" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="#4d4d4d"/><stop offset="0.5" stop-color="#161616"/><stop offset="1" stop-color="#030303"/></radialGradient>
  </defs>
  <circle cx="32" cy="32" r="30.5" fill="url(#b)" stroke="#6b6b6b" stroke-width="2"/>
  <circle cx="32" cy="32" r="18" fill="#f6f2e8"/>
  <ellipse cx="32" cy="24.6" rx="5.1" ry="4.5" fill="none" stroke="#111" stroke-width="4.2"/>
  <ellipse cx="32" cy="38.2" rx="6.3" ry="5.6" fill="none" stroke="#111" stroke-width="4.2"/>
  <ellipse cx="17.5" cy="15.5" rx="7" ry="3.6" fill="#fff" opacity="0.32" transform="rotate(-40 17.5 15.5)"/>
</svg>
`

/** The 8 at 16 px as whole pixels (columns 6–9, rows 4–11): anti-aliased strokes smear into a grey blot there. */
const EIGHT_16 = ['.##.', '#..#', '#..#', '.##.', '#..#', '#..#', '#..#', '.##.']
/** The 16 px tab mark drawn on its own 16 grid: no highlight, a larger white circle, the 8 from EIGHT_16. */
const FAVICON_16 = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
  <circle cx="8" cy="8" r="7.6" fill="#0b0b0b" stroke="#5e5e5e" stroke-width="0.7"/>
  <circle cx="8" cy="8" r="5.6" fill="#f6f2e8"/>
  <g fill="#000" shape-rendering="crispEdges">${EIGHT_16.flatMap((row, y) => [...row].map((c, x) => (c === '#' ? `<rect x="${6 + x}" y="${4 + y}" width="1" height="1"/>` : ''))).join('')}</g>
</svg>
`

writeFileSync(join(PUB, 'icon.svg'), svg(112))
writeFileSync(join(PUB, 'favicon.svg'), FAVICON)
const browser = await chromium.launch({ executablePath: browserPath() })
const page = await browser.newPage({ deviceScaleFactor: 1 })
for (const [file, size, rx, scale] of [
  ['icon-192.png', 192, 112, 1],
  ['icon-512.png', 512, 112, 1],
  ['icon-180.png', 180, 0, 0.9],
  ['icon-maskable-512.png', 512, 0, 0.8],
]) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(rx, scale).replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`)
  await page.screenshot({ path: join(PUB, file), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
  console.log(file, size)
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
