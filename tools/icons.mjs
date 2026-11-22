// The app icons: one mark (an 8-ball on dark green felt, drawn as shapes, no font), written as client/public/icon.svg
// and rendered to PNG with headless Chromium (never ImageMagick: it draws gradients wrongly).
// icon-192/512: rounded tile with transparent corners. icon-180 (apple-touch): full bleed (iOS rounds it itself).
// icon-maskable-512: full bleed, the mark scaled into the inner 80 % (the safe zone of every mask shape).
// Usage: node tools/icons.mjs
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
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

writeFileSync(join(PUB, 'icon.svg'), svg(112))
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
await browser.close()
