import { flowingNeon, type RoomMotion } from './room-light.ts'
import { detailBatch } from './room-detail.ts'
import * as THREE from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import type { Quality } from './quality.ts'
import type { RoomDeps } from './room.ts'
import { bottles, clearGlass, glasses, painted } from './room-parts.ts'
import { block, cornice, cushion, hang, join, metric, rod, roomKit, stepped, tube, turned, turnUV, type Wall } from './room-kit.ts'
import { neonFrame, neonPins, neonShape, neonText } from './neon.ts'
import { SKIP_OVERRIDE } from './post.ts'
import { tableDims } from './table-geom.ts'

/**
 * Triple-A Gritty Rocker Dive Bar ("Rocker-Kneipe"):
 * - High-res PBR scuffed & varnish-worn pub floorboards (albedo + bump/roughness)
 * - High-res PBR soot-stained weathered brick walls with deep recessed mortar (albedo + bump)
 * - Heavy timber ceiling rafters, exposed galvanized HVAC ducting & warm wireframe-caged Edison pendants
 * - Scarred oak & corrugated-iron dive bar (-z) with brass footrail & brackets, 3-tap draft tower with
 *   coloured wooden tap handles & drip tray, smoked antique backbar mirror, backlit whiskey/bourbon bottles,
 *   glowing "COLD BEER" multi-tube neon sign, half-full pints with foam, ashtrays with lit cigarettes,
 *   and tufted oxblood leather barstools
 * - Arched-chrome Wurlitzer jukebox, Marshall-style guitar amp stack with gold control panel & red power LED,
 *   and wooden wall cue rack (-x)
 * - Bristle dartboard with numbered wire ring & 3D darts, slate chalkboard, authentic rock gig posters &
 *   license plates, second "ROCK & ROLL" neon sign & barred sodium-lit cellar window (+x)
 * - Tufted oxblood biker booth, scarred oak pub table, stacked beer crates & rusted oil drum (+z)
 * - Triple-A volumetric smoke: domain-warped fBm curl-noise cigarette tendrils (blue-silver laminar tip →
 *   warm turbulent curl), Fresnel-faded volumetric pool-lamp god-ray cone, drifting golden-amber smoke sheets,
 *   and floating dust motes dancing inside the warm lamp beam.
 */

const ROOM_H = 3.15
const SODIUM = new THREE.Color(0xdc6f22)
const SHELVES = [1.2, 1.56, 1.92]

function rand(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let x = a
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!]
}

/** Fast tileable 2D value noise for procedural domain-warped fBm smoke textures. */
function makeNoise2D(seed: number, period = 16): (x: number, y: number) => number {
  const r = rand(seed)
  const grid = new Float32Array(period * period)
  for (let i = 0; i < grid.length; i++) grid[i] = r()
  const at = (ix: number, iy: number) => grid[((iy % period) + period) % period * period + ((ix % period) + period) % period]!
  return (x: number, y: number) => {
    const ix = Math.floor(x)
    const iy = Math.floor(y)
    const fx = x - ix
    const fy = y - iy
    const ux = fx * fx * (3 - 2 * fx)
    const uy = fy * fy * (3 - 2 * fy)
    const a = at(ix, iy)
    const b = at(ix + 1, iy)
    const c = at(ix, iy + 1)
    const d = at(ix + 1, iy + 1)
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
  }
}

function fbm2D(noise: (x: number, y: number) => number, x: number, y: number, octaves = 4): number {
  let sum = 0
  let amp = 0.5
  let freq = 1
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x * freq, y * freq)
    freq *= 2.02
    amp *= 0.5
  }
  return sum
}

/**
 * Triple-A procedural domain-warped fBm curl-noise smoke tendril texture (256×256):
 * creates silky, realistic twisting vertical tobacco-smoke ribbons with zero circular puff artifacts.
 */
function smokeTendrilTexture(): THREE.CanvasTexture {
  const S = 256
  const [c, g] = makeCanvas(S, S)
  const img = g.createImageData(S, S)
  const n1 = makeNoise2D(421, 16)
  const n2 = makeNoise2D(422, 16)
  const data = img.data

  for (let py = 0; py < S; py++) {
    const ny = (py / (S - 1)) * 2 - 1 // -1..1
    const envY = Math.pow(Math.max(0, 1 - ny * ny), 1.35)
    for (let px = 0; px < S; px++) {
      const nx = (px / (S - 1)) * 2 - 1
      // horizontal curl displacement
      const u = px / S
      const v = py / S
      const warpX = fbm2D(n1, u * 3.2 + 1.4, v * 2.4, 3) - 0.5
      const warpY = fbm2D(n2, u * 2.6, v * 3.0 + 2.1, 3) - 0.5
      // slender twisting core ribbon
      const spine = Math.sin(v * Math.PI * 2.2) * 0.18 + warpX * 0.55
      const dx = (nx - spine) * 2.35
      const ribbon = Math.exp(-dx * dx * 2.6)
      // wispy internal filaments
      const f = fbm2D(n1, u * 5.2 + warpX * 1.9, v * 3.6 + warpY * 1.5, 4)
      const filament = Math.max(0, (f - 0.28) / 0.72)
      const radial = Math.max(0, 1 - (nx * nx + ny * ny))
      const alpha = Math.min(1, ribbon * (0.35 + 0.95 * filament) * envY * Math.pow(radial, 0.55))

      const idx = (py * S + px) * 4
      const lum = Math.round(212 + filament * 43)
      data[idx] = lum
      data[idx + 1] = lum
      data[idx + 2] = Math.min(255, lum + 6)
      data[idx + 3] = Math.round(alpha * 255)
    }
  }
  g.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/**
 * Triple-A procedural domain-warped fBm billowing smoke plume texture (256×256):
 * soft organic turbulent wisps for upper smoke dissipation & slow overhead lamp-beam haze.
 */
function smokePlumeTexture(): THREE.CanvasTexture {
  const S = 256
  const [c, g] = makeCanvas(S, S)
  const img = g.createImageData(S, S)
  const n1 = makeNoise2D(511, 16)
  const n2 = makeNoise2D(512, 16)
  const data = img.data

  for (let py = 0; py < S; py++) {
    const ny = (py / (S - 1)) * 2 - 1
    for (let px = 0; px < S; px++) {
      const nx = (px / (S - 1)) * 2 - 1
      const r2 = nx * nx + ny * ny
      if (r2 >= 1) continue
      const u = px / S
      const v = py / S
      const wx = fbm2D(n1, u * 3.2, v * 3.2, 3) - 0.5
      const wy = fbm2D(n2, u * 3.2 + 4.3, v * 3.2 + 1.7, 3) - 0.5
      const f = fbm2D(n1, u * 4.5 + wx * 2.1, v * 4.5 + wy * 2.1, 4)
      const mask = Math.pow(1 - r2, 1.85)
      const density = Math.max(0, (f - 0.24) / 0.76)
      const alpha = Math.min(1, mask * (0.2 + 0.95 * density))

      const idx = (py * S + px) * 4
      const lum = Math.round(205 + density * 50)
      data[idx] = lum
      data[idx + 1] = Math.round(lum * 0.98)
      data[idx + 2] = Math.round(lum * 0.95)
      data[idx + 3] = Math.round(alpha * 255)
    }
  }
  g.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

type Paint = (g: CanvasRenderingContext2D, w: number, h: number) => void

/** Light behind the shelves in an old, spotted mirror. */
const backMirror: Paint = (g, w, h) => {
  const r = rand(888)
  g.fillStyle = '#060403'
  g.fillRect(0, 0, w, h)
  for (const v of [0.02, 0.26, 0.52, 0.78]) {
    const y = h * (1 - v)
    const gr = g.createLinearGradient(0, y, 0, y - h * 0.24)
    gr.addColorStop(0, 'rgba(255,170,84,0.8)')
    gr.addColorStop(0.2, 'rgba(230,130,52,0.36)')
    gr.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = gr
    g.fillRect(0, y - h * 0.24, w, h * 0.24)
  }
  for (let i = 0; i < 500; i++) {
    g.fillStyle = `rgba(8,5,3,${0.2 + r() * 0.5})`
    g.beginPath()
    g.arc(r() * w, r() * h, r() * r() * 9, 0, Math.PI * 2)
    g.fill()
  }
}

/** A late film on the old set: headlights on a road, scan lines. */
const tvPicture: Paint = (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h)
  gr.addColorStop(0, '#0c1830')
  gr.addColorStop(0.5, '#33527a')
  gr.addColorStop(0.52, '#0c0f14')
  gr.addColorStop(1, '#1a1f27')
  g.fillStyle = gr
  g.fillRect(0, 0, w, h)
  g.fillStyle = '#c9d8ea'
  g.beginPath()
  g.moveTo(w * 0.5, h * 0.52)
  g.lineTo(w * 0.53, h)
  g.lineTo(w * 0.47, h)
  g.fill()
  for (const x of [0.4, 0.6]) {
    const s = g.createRadialGradient(w * x, h * 0.6, 0, w * x, h * 0.6, h * 0.2)
    s.addColorStop(0, '#ffffff')
    s.addColorStop(0.2, 'rgba(230,240,255,0.7)')
    s.addColorStop(1, 'rgba(120,160,220,0)')
    g.fillStyle = s
    g.fillRect(0, 0, w, h)
  }
  g.fillStyle = 'rgba(0,0,0,0.35)'
  for (let y = 0; y < h; y += 3) g.fillRect(0, y, w, 1)
  const v = g.createRadialGradient(w / 2, h / 2, h * 0.3, w / 2, h / 2, h * 0.8)
  v.addColorStop(0, 'rgba(0,0,0,0)')
  v.addColorStop(1, 'rgba(0,0,0,0.9)')
  g.fillStyle = v
  g.fillRect(0, 0, w, h)
}

const dartScore: Paint = (g, w, h) => {
  const r = rand(5)
  g.fillStyle = '#1a201c'
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(200,205,200,${0.02 + r() * 0.03})`
    g.beginPath()
    g.ellipse(r() * w, r() * h, w * 0.3, h * 0.05, r() * 3, 0, Math.PI * 2)
    g.fill()
  }
  g.fillStyle = g.strokeStyle = 'rgba(232,228,214,0.85)'
  g.lineWidth = 3
  g.beginPath()
  g.moveTo(w / 2, h * 0.14)
  g.lineTo(w / 2, h * 0.94)
  g.moveTo(w * 0.08, h * 0.15)
  g.lineTo(w * 0.92, h * 0.15)
  g.stroke()
  g.textAlign = 'center'
  g.font = `bold ${h * 0.07}px 'Comic Sans MS', 'Chalkboard', cursive`
  g.fillText('501', w * 0.27, h * 0.11)
  g.fillText('501', w * 0.73, h * 0.11)
  const left = ['441', '356', '256', '176', '96', '32']
  const right = ['416', '331', '291', '170', '110']
  left.forEach((s, i) => {
    g.fillText(s, w * 0.27 + r() * 6, h * (0.25 + i * 0.12))
    if (i < left.length - 1) g.fillRect(w * 0.15, h * (0.228 + i * 0.12), w * 0.24, 3)
  })
  right.forEach((s, i) => {
    g.fillText(s, w * 0.73 + r() * 6, h * (0.25 + i * 0.12))
    if (i < right.length - 1) g.fillRect(w * 0.61, h * (0.228 + i * 0.12), w * 0.24, 3)
  })
}

const GIGS = [
  { name: ['IRON', 'SKULLS'], line: 'LIVE IN CONCERT', when: 'FRI 13 OCT · 9 PM', a: '#c8281a', b: '#f0dcae', c: '#14100e', kind: 'skull' },
  { name: ['HIGHWAY', 'SIXTY SIX'], line: 'THE MIDNIGHT TOUR', when: 'SAT 21 JUNE · DOORS 8', a: '#e08a22', b: '#f4e4bc', c: '#22384a', kind: 'road' },
  { name: ['RUSTY', 'NAILS'], line: 'LOUD · RAW · UNPLUGGED NEVER', when: 'EVERY THURSDAY', a: '#d8b23c', b: '#efe4cc', c: '#1b2a20', kind: 'guitar' },
  { name: ['BLACK', 'V-TWIN'], line: 'BIKE NIGHT', when: 'FIRST SUNDAY · NO COVER', a: '#d2412a', b: '#e8dcc4', c: '#1a1a1e', kind: 'wheel' },
  { name: ['THUNDER', 'ALLEY'], line: 'BATTLE OF THE BANDS', when: 'AUGUST 5 · 6 · 7', a: '#3a78b8', b: '#f2e6c8', c: '#171420', kind: 'bolt' },
  { name: ['WHISKEY', '& WIRES'], line: 'ONE NIGHT ONLY', when: 'NEW YEARS EVE', a: '#b8322a', b: '#ecd9a8', c: '#2a1a12', kind: 'star' },
] as const

/** A silk-screened gig poster: two inks on paper, folds and pinholes. */
const poster = (i: number): Paint => (g, w, h) => {
  const p = GIGS[i % GIGS.length]!
  const r = rand(60 + i)
  g.fillStyle = p.c
  g.fillRect(0, 0, w, h)
  const cx = w / 2
  const cy = h * 0.47
  // rays behind the picture
  g.save()
  g.translate(cx, cy)
  g.fillStyle = p.a
  for (let k = 0; k < 24; k++) {
    g.rotate((Math.PI * 2) / 24)
    g.beginPath()
    g.moveTo(0, 0)
    g.lineTo(h, -h * 0.065)
    g.lineTo(h, h * 0.065)
    g.fill()
  }
  g.restore()
  g.fillStyle = p.c
  g.beginPath()
  g.arc(cx, cy, w * 0.36, 0, Math.PI * 2)
  g.fill()
  g.save()
  g.translate(cx, cy)
  const u = w * 0.01
  g.fillStyle = g.strokeStyle = p.b
  g.lineCap = g.lineJoin = 'round'
  if (p.kind === 'skull') {
    g.beginPath()
    g.ellipse(0, -5 * u, 21 * u, 20 * u, 0, 0, Math.PI * 2)
    g.fill()
    g.fillRect(-12 * u, 10 * u, 24 * u, 13 * u)
    g.fillStyle = p.c
    for (const s of [-1, 1]) {
      g.beginPath()
      g.ellipse(s * 8.5 * u, -2 * u, 5.8 * u, 6.6 * u, s * 0.25, 0, Math.PI * 2)
      g.fill()
    }
    g.beginPath()
    g.moveTo(0, 5 * u)
    g.lineTo(-3 * u, 11 * u)
    g.lineTo(3 * u, 11 * u)
    g.fill()
    for (let k = -2; k <= 2; k++) g.fillRect(k * 4.6 * u - 0.6 * u, 15 * u, 1.2 * u, 8 * u)
    g.fillStyle = p.a
    for (const s of [-1, 1]) {
      g.beginPath()
      g.arc(s * 8.5 * u, -1.5 * u, 1.8 * u, 0, Math.PI * 2)
      g.fill()
    }
  } else if (p.kind === 'road') {
    g.beginPath()
    g.moveTo(-3 * u, -14 * u)
    g.lineTo(3 * u, -14 * u)
    g.lineTo(20 * u, 26 * u)
    g.lineTo(-20 * u, 26 * u)
    g.fill()
    g.fillStyle = p.c
    for (let k = 0; k < 5; k++) g.fillRect(-(0.5 + k * 0.35) * u, (-9 + k * 7) * u, (1 + k * 0.7) * u, (2 + k) * u)
    g.fillStyle = p.a
    g.beginPath()
    g.arc(0, -15 * u, 12 * u, Math.PI, 0)
    g.fill()
  } else if (p.kind === 'guitar') {
    g.rotate(-0.6)
    g.beginPath()
    g.ellipse(0, 13 * u, 12 * u, 10 * u, 0, 0, Math.PI * 2)
    g.ellipse(0, 0, 8.5 * u, 8 * u, 0, 0, Math.PI * 2)
    g.fill()
    g.fillRect(-1.8 * u, -30 * u, 3.6 * u, 32 * u)
    g.fillRect(-3.4 * u, -36 * u, 6.8 * u, 8 * u)
    g.fillStyle = p.c
    g.beginPath()
    g.arc(0, 4 * u, 3.4 * u, 0, Math.PI * 2)
    g.fill()
  } else if (p.kind === 'wheel') {
    g.lineWidth = 5 * u
    g.beginPath()
    g.arc(0, 0, 22 * u, 0, Math.PI * 2)
    g.stroke()
    g.lineWidth = 1 * u
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2
      g.beginPath()
      g.moveTo(Math.cos(a) * 3 * u, Math.sin(a) * 3 * u)
      g.lineTo(Math.cos(a + 0.3) * 21 * u, Math.sin(a + 0.3) * 21 * u)
      g.stroke()
    }
    g.beginPath()
    g.arc(0, 0, 5 * u, 0, Math.PI * 2)
    g.fill()
  } else if (p.kind === 'bolt') {
    g.beginPath()
    for (const [x, y] of [[6, -27], [-15, 4], [-2, 4], [-8, 27], [15, -6], [2, -6]] as const) g.lineTo(x * u, y * u)
    g.fill()
  } else {
    g.beginPath()
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 - Math.PI / 2
      const q2 = (k % 2 ? 10 : 25) * u
      g.lineTo(Math.cos(a) * q2, Math.sin(a) * q2)
    }
    g.fill()
  }
  g.restore()
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const fit = (s: string, y: number, size: number, fill: string, wide = 0.9) => {
    g.font = `900 ${size}px Impact, 'Arial Black', sans-serif`
    const m = g.measureText(s).width
    g.save()
    g.translate(cx, y)
    g.scale(Math.min(1.5, (w * wide) / m), 1)
    g.lineWidth = size * 0.14
    g.strokeStyle = p.c
    g.strokeText(s, 0, 0)
    g.fillStyle = fill
    g.fillText(s, 0, 0)
    g.restore()
  }
  fit(p.name[0], h * 0.095, h * 0.13, p.b)
  fit(p.name[1], h * 0.21, h * 0.1, p.b, 0.8)
  g.fillStyle = p.b
  g.fillRect(0, h * 0.79, w, h * 0.21)
  g.fillStyle = p.c
  g.font = `900 ${h * 0.05}px Impact, 'Arial Black', sans-serif`
  g.fillText(p.line, cx, h * 0.84, w * 0.9)
  g.fillStyle = p.a
  g.font = `900 ${h * 0.052}px Impact, 'Arial Black', sans-serif`
  g.fillText(p.when, cx, h * 0.905, w * 0.9)
  g.fillStyle = p.c
  g.font = `bold ${h * 0.02}px Georgia, serif`
  g.fillText('AT THE ROADHOUSE · CASH ONLY · 21 AND OVER', cx, h * 0.96, w * 0.86)
  // age
  for (let k = 0; k < 900; k++) {
    g.fillStyle = r() < 0.5 ? 'rgba(240,220,170,0.09)' : 'rgba(20,12,6,0.12)'
    g.fillRect(r() * w, r() * h, 1 + r() * 7, 1 + r() * 4)
  }
  for (const [x0, y0, x1, y1] of [[0, 0.5, 1, 0.5], [0.5, 0, 0.5, 1]] as const) {
    g.strokeStyle = 'rgba(255,244,214,0.28)'
    g.lineWidth = 2
    g.beginPath()
    g.moveTo(x0 * w, y0 * h)
    g.lineTo(x1 * w, y1 * h)
    g.stroke()
    g.strokeStyle = 'rgba(0,0,0,0.3)'
    g.beginPath()
    g.moveTo(x0 * w + 2, y0 * h + 2)
    g.lineTo(x1 * w + 2, y1 * h + 2)
    g.stroke()
  }
}

const licence = (i: number): Paint => (g, w, h) => {
  const [bg, ink, code, sub] = [['#d8a02c', '#1c1812', 'RD 66 · 1957', 'THE MOTHER ROAD'], ['#23465e', '#efe6cc', 'V8 · RUMBLE', 'DRIVE LOUD'], ['#8a2018', '#f2e2be', 'NO CREDIT', 'ASK SOMEWHERE ELSE']][i]! as [string, string, string, string]
  g.fillStyle = bg
  g.fillRect(0, 0, w, h)
  g.strokeStyle = ink
  g.lineWidth = h * 0.04
  g.strokeRect(h * 0.06, h * 0.06, w - h * 0.12, h * 0.88)
  g.fillStyle = ink
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = `900 ${h * 0.46}px Impact, 'Arial Black', sans-serif`
  g.fillText(code, w / 2, h * 0.44, w * 0.84)
  g.font = `bold ${h * 0.14}px Arial, sans-serif`
  g.fillText(sub, w / 2, h * 0.8, w * 0.8)
  const r = rand(i + 90)
  for (let k = 0; k < 60; k++) {
    g.fillStyle = `rgba(${90 + r() * 50},${45 + r() * 20},20,${0.15 + r() * 0.4})`
    g.beginPath()
    g.arc(r() * w, r() < 0.5 ? r() * h * 0.2 : h - r() * h * 0.2, r() * h * 0.05, 0, Math.PI * 2)
    g.fill()
  }
}

/** Wavy glass bricks with a street lamp behind (white: the material gives the colour). */
const glassBricks: Paint = (g, w, h) => {
  const cols = 9
  const rows = 3
  g.fillStyle = '#080808'
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const x = (i * w) / cols
      const y = (j * h) / rows
      const cw = w / cols
      const c = h / rows
      const near = Math.exp(-(((i - 5.4) / 2.6) ** 2) - ((j - 0.7) / 1.8) ** 2)
      const gr = g.createRadialGradient(x + cw * 0.4, y + c * 0.35, 1, x + cw / 2, y + c / 2, cw * 0.75)
      const v = Math.round(60 + 195 * near)
      gr.addColorStop(0, `rgb(${v},${v},${v})`)
      gr.addColorStop(0.55, `rgb(${v * 0.62},${v * 0.62},${v * 0.62})`)
      gr.addColorStop(1, `rgb(${v * 0.2},${v * 0.2},${v * 0.2})`)
      g.fillStyle = gr
      g.fillRect(x + 5, y + 5, cw - 10, c - 10)
      g.strokeStyle = `rgba(255,255,255,${0.1 + near * 0.3})`
      g.lineWidth = 2
      for (let k = 1; k < 4; k++) {
        g.beginPath()
        g.moveTo(x + 8, y + (k * c) / 4)
        g.bezierCurveTo(x + cw * 0.35, y + (k * c) / 4 - 9, x + cw * 0.65, y + (k * c) / 4 + 9, x + cw - 8, y + (k * c) / 4)
        g.stroke()
      }
    }
}

const weave: Paint = (g, w, h) => {
  g.fillStyle = '#3a3228'
  g.fillRect(0, 0, w, h)
  const s = w / 16
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      g.fillStyle = (x + y) % 2 ? '#b8a884' : '#5a4c3a'
      g.fillRect(x * s + 1, y * s + 1, s - 2, s - 2)
    }
}

const sunburst: Paint = (g, w, h) => {
  const gr = g.createRadialGradient(w / 2, h * 0.52, w * 0.04, w / 2, h * 0.52, w * 0.5)
  gr.addColorStop(0, '#f0a030')
  gr.addColorStop(0.42, '#d8641a')
  gr.addColorStop(0.74, '#7a1c10')
  gr.addColorStop(1, '#140806')
  g.fillStyle = gr
  g.fillRect(0, 0, w, h)
}

/** The jukebox's title strips under glass, a turning record above. */
const jukeTitles: Paint = (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h)
  gr.addColorStop(0, '#5a2408')
  gr.addColorStop(1, '#e89a3c')
  g.fillStyle = gr
  g.fillRect(0, 0, w, h)
  g.fillStyle = '#0c0a0a'
  g.beginPath()
  g.arc(w / 2, h * 0.3, h * 0.26, 0, Math.PI * 2)
  g.fill()
  g.strokeStyle = 'rgba(255,220,170,0.22)'
  g.lineWidth = 1.5
  for (let k = 5; k < 13; k++) {
    g.beginPath()
    g.arc(w / 2, h * 0.3, (h * 0.26 * k) / 13, 0, Math.PI * 2)
    g.stroke()
  }
  g.fillStyle = '#d23a22'
  g.beginPath()
  g.arc(w / 2, h * 0.3, h * 0.085, 0, Math.PI * 2)
  g.fill()
  const songs = ['Midnight Rail', 'Chrome Heart', 'Dust & Diesel', 'Loaded Dice', 'Backdoor Blues', 'Seven Ball Serenade', 'Gasoline Moon', 'Last Call Lucy', 'Whiskey Wind', 'Corner Pocket', 'Red Neon', 'Long Haul Home']
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  songs.forEach((s, i) => {
    const x = w * (0.02 + (i % 3) * 0.327)
    const y = h * (0.6 + Math.floor(i / 3) * 0.098)
    g.fillStyle = '#f6ecd2'
    g.fillRect(x, y, w * 0.306, h * 0.082)
    g.fillStyle = '#b8301c'
    g.fillRect(x, y + h * 0.037, w * 0.306, h * 0.008)
    g.fillStyle = '#201612'
    g.font = `bold ${h * 0.034}px Georgia, serif`
    g.fillText(s, x + w * 0.153, y + h * 0.019, w * 0.29)
    g.fillText(songs[(i + 5) % 12]!, x + w * 0.153, y + h * 0.064, w * 0.29)
  })
}

const arcadeScreen: Paint = (g, w, h) => {
  const r = rand(12)
  g.fillStyle = '#05060f'
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(255,255,255,${0.2 + r() * 0.7})`
    g.fillRect(r() * w, r() * h, 2, 2)
  }
  const sprite = ['00100000100', '00010001000', '00111111100', '01101110110', '11111111111', '10111111101', '10100000101', '00011011000']
  const u = w / 118
  for (let row = 0; row < 5; row++)
    for (let c = 0; c < 7; c++)
      sprite.forEach((s, y) => [...s].forEach((bit, x) => {
        if (bit === '0') return
        g.fillStyle = ['#ff4a4a', '#ffb02e', '#5aff6a', '#48c8ff', '#d86aff'][row]!
        g.fillRect((8 + c * 14.6 + x) * u, (22 + row * 12 + y) * u, u + 0.6, u + 0.6)
      }))
  g.fillStyle = '#5aff6a'
  for (const x of [16, 42, 68, 94]) g.fillRect(x * u, 116 * u, 14 * u, 8 * u)
  g.fillStyle = '#ffffff'
  g.fillRect(54 * u, 132 * u, 11 * u, 5 * u)
  g.fillRect(58.5 * u, 129 * u, 2 * u, 4 * u)
  g.fillRect(59 * u, 96 * u, 1.4 * u, 7 * u)
  g.font = `bold ${8 * u}px 'Courier New', monospace`
  g.fillStyle = '#ffffff'
  g.fillText('1UP  04270', 6 * u, 12 * u)
  g.fillStyle = '#ff4a4a'
  g.fillText('HI 91350', 74 * u, 12 * u)
  g.fillStyle = 'rgba(0,0,0,0.25)'
  for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1.5)
}

const arcadeMarquee: Paint = (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, w, 0)
  gr.addColorStop(0, '#7a0c5a')
  gr.addColorStop(0.5, '#ff5a1c')
  gr.addColorStop(1, '#7a0c5a')
  g.fillStyle = gr
  g.fillRect(0, 0, w, h)
  g.fillStyle = 'rgba(255,220,120,0.5)'
  for (let i = 0; i < 9; i++) g.fillRect(0, h * (0.1 + i * 0.1), w, 2)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = `italic 900 ${h * 0.6}px Impact, 'Arial Black', sans-serif`
  g.lineWidth = h * 0.09
  g.strokeStyle = '#1a0616'
  g.strokeText('STAR RAIDER', w / 2, h * 0.54, w * 0.9)
  g.fillStyle = '#ffe9a0'
  g.fillText('STAR RAIDER', w / 2, h * 0.54, w * 0.9)
}

const arcadeArt: Paint = (g, w, h) => {
  g.fillStyle = '#14121c'
  g.fillRect(0, 0, w, h)
  ;['#7a1c4e', '#c8321e', '#f08a22', '#f6d060'].forEach((c, i) => {
    g.fillStyle = c
    g.beginPath()
    g.moveTo(0, h * (0.25 + i * 0.07))
    g.lineTo(w, h * (0.6 + i * 0.07))
    g.lineTo(w, h * (0.66 + i * 0.07))
    g.lineTo(0, h * (0.31 + i * 0.07))
    g.fill()
  })
  g.fillStyle = '#e8e4f0'
  g.beginPath()
  g.moveTo(w * 0.2, h * 0.36)
  g.lineTo(w * 0.8, h * 0.5)
  g.lineTo(w * 0.34, h * 0.5)
  g.fill()
}

/** Extruded side profile [forward, up], `w` wide, facing +z. */
function sideProfile(pts: readonly (readonly [number, number])[], w: number, bevel = 0.006): THREE.BufferGeometry {
  const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(-z, y)))
  const e = new THREE.ExtrudeGeometry(s, { depth: w - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2 })
  // drawn in (−z, y), extruded along z: turned so that forward is +z and the width runs along x
  return (e.index ? e.toNonIndexed() : e).translate(0, 0, -w / 2 + bevel).rotateY(Math.PI / 2)
}

/** The jukebox: arched wooden case, bubble tubes, chrome, title window; stands on y = 0, back at z = 0. */
function jukebox(fine: boolean): Record<'body' | 'chrome' | 'dark' | 'tubes' | 'red' | 'window', THREE.BufferGeometry> {
  const W = 0.86
  const R = W / 2
  const spring = 1.02
  const arch = (inset: number, r: number, z: number, from = 0.12, seg = 40): THREE.BufferGeometry => {
    const a: [number, number, number][] = [[-(R - inset), from, z], [-(R - inset), from + 0.3, z], [-(R - inset), spring - 0.2, z]]
    for (let i = 0; i <= 12; i++) a.push([-Math.cos((i / 12) * Math.PI) * (R - inset), spring + Math.sin((i / 12) * Math.PI) * (R - inset), z])
    a.push([R - inset, spring - 0.2, z], [R - inset, from + 0.3, z], [R - inset, from, z])
    return tube(a, r, false, fine ? 14 : 8, seg * 2)
  }
  const face = new THREE.Shape()
  face.moveTo(-R, 0.06).lineTo(-R, spring).absarc(0, spring, R, Math.PI, 0, true).lineTo(R, 0.06).lineTo(-R, 0.06)
  const body = metric(new THREE.ExtrudeGeometry(face, { depth: 0.44, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 3, curveSegments: 32 }).toNonIndexed())
  const f = 0.47
  const inner = new THREE.Shape()
  const q = R - 0.15
  inner.moveTo(-q, 0.62).lineTo(-q, spring).absarc(0, spring, q, Math.PI, 0, true).lineTo(q, 0.62).lineTo(-q, 0.62)
  const window = new THREE.ShapeGeometry(inner, 24).translate(0, 0, f + 0.012)
  const uv = window.attributes.uv!
  const p = window.attributes.position!
  for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / (2 * q) + 0.5, (p.getY(i) - 0.62) / (spring + q - 0.62))
  const dark = join([metric(new THREE.PlaneGeometry(2 * q, 0.44).translate(0, 0.35, f + 0.006)), block(W - 0.02, 0.06, 0.46, 0, 0.03, 0.23, 0.006)])
  const chrome: THREE.BufferGeometry[] = [arch(0.155, 0.009, f + 0.012, 0.12), arch(0.012, 0.012, f - 0.02, 0.08), block(2 * q + 0.05, 0.05, 0.05, 0, 0.6, f + 0.015, 0.016), block(W + 0.03, 0.045, 0.06, 0, 0.09, f, 0.016)]
  // speaker grille: a fan of bars
  for (let i = -5; i <= 5; i++) chrome.push(rod([i * 0.022, 0.13, f + 0.016], [i * 0.05, 0.57, f + 0.016], 0.0055, 8))
  chrome.push(...[-1, 1].map((s) => new THREE.TorusGeometry(0.07, 0.008, 8, 28).translate(s * 0.15, 0.33, f + 0.018)))
  // selector buttons and coin slot
  for (let i = 0; i < 10; i++) chrome.push(block(0.034, 0.016, 0.02, (i - 4.5) * 0.045, 0.635, f + 0.028, 0.004))
  return {
    body, window, dark,
    chrome: join(chrome),
    tubes: join([arch(0.052, 0.024, f + 0.012), ...[-1, 1].map((s) => rod([s * (q - 0.03), 0.15, f + 0.014], [s * (q - 0.03), 0.56, f + 0.014], 0.013))]),
    red: arch(0.112, 0.017, f + 0.012),
  }
}

/** A solid-body guitar hanging by its head; centre of the body at the origin, neck up, facing +z. */
function electricGuitar(fine: boolean): Record<'body' | 'neck' | 'metal' | 'guard', THREE.BufferGeometry> {
  const s = new THREE.Shape()
  s.moveTo(-0.03, 0.17)
  s.bezierCurveTo(-0.06, 0.24, -0.13, 0.28, -0.15, 0.2)
  s.bezierCurveTo(-0.17, 0.12, -0.1, 0.06, -0.12, 0.0)
  s.bezierCurveTo(-0.2, -0.08, -0.18, -0.24, -0.02, -0.235)
  s.bezierCurveTo(0.16, -0.23, 0.2, -0.1, 0.13, -0.01)
  s.bezierCurveTo(0.1, 0.05, 0.16, 0.1, 0.13, 0.17)
  s.bezierCurveTo(0.11, 0.22, 0.05, 0.2, 0.035, 0.15)
  s.lineTo(-0.03, 0.17)
  const e = new THREE.ExtrudeGeometry(s, { depth: 0.022, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, bevelSegments: fine ? 4 : 2, curveSegments: fine ? 20 : 10 }).toNonIndexed()
  const p = e.attributes.position!
  const uv = e.attributes.uv!
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 0.42 + 0.5, p.getY(i) / 0.54 + 0.5)
  const guard = new THREE.Shape()
  guard.moveTo(-0.03, 0.14).bezierCurveTo(-0.1, 0.08, -0.06, 0.0, -0.09, -0.07).bezierCurveTo(-0.06, -0.13, 0.02, -0.12, 0.06, -0.15).bezierCurveTo(0.12, -0.12, 0.08, -0.02, 0.04, 0.02).lineTo(0.03, 0.14).lineTo(-0.03, 0.14)
  const metal: THREE.BufferGeometry[] = [block(0.085, 0.035, 0.012, 0, -0.115, 0.038, 0.004), ...[0.075, 0.01, -0.055].map((y) => block(0.075, 0.017, 0.01, 0, y, 0.038, 0.004))]
  for (const [x, y] of [[0.085, -0.12], [0.1, -0.16], [0.075, -0.19]] as const) metal.push(turned([[0, 0.014], [0.01, 0.013], [0.012, 0]], 0, 0, 0, 14).rotateX(Math.PI / 2).translate(x, y, 0.032))
  for (let i = 0; i < 6; i++) {
    const x = (i - 2.5) * 0.0072
    metal.push(rod([x, -0.115, 0.047], [x, 0.73, 0.041], 0.0006, 4), rod([-0.055, 0.7 + i * 0.026, 0.02], [-0.03, 0.7 + i * 0.026, 0.02], 0.006, 8))
  }
  if (fine) for (let i = 1; i < 20; i++) metal.push(new THREE.BoxGeometry(0.044, 0.0014, 0.0016).translate(0, 0.69 - 0.62 * (1 - 2 ** (-i / 12)), 0.038))
  return {
    body: e, guard: new THREE.ShapeGeometry(guard, 14).translate(0, 0, 0.0335), metal: join(metal),
    neck: join([block(0.046, 0.6, 0.022, 0, 0.4, 0.026, 0.008), block(0.062, 0.17, 0.016, 0.004, 0.77, 0.02, 0.006)]),
  }
}

/** An upright arcade machine, back at z = 0, facing +z. */
function arcade(): Record<'sides' | 'front' | 'metal' | 'buttons' | 'screen' | 'marquee', THREE.BufferGeometry> {
  const outline = [[0, 0], [0.6, 0], [0.6, 0.12], [0.64, 0.82], [0.8, 0.94], [0.8, 1.0], [0.56, 1.06], [0.42, 1.5], [0.62, 1.56], [0.62, 1.78], [0.5, 1.82], [0, 1.82]] as const
  const side = (x: number) => {
    const g = sideProfile(outline, 0.024, 0.004)
    const p = g.attributes.position!
    const uv = g.attributes.uv!
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getZ(i) / 0.8, p.getY(i) / 1.82)
    return g.translate(x, 0, 0)
  }
  const inset = outline.map(([z, y]) => [Math.max(0, z - 0.03), y * 0.985 + 0.012] as const)
  const tilt = Math.atan2(0.14, 0.44)
  const at = (g: THREE.BufferGeometry, y: number, z: number) => g.rotateX(-tilt).translate(0, y, z)
  const metal: THREE.BufferGeometry[] = [block(0.26, 0.34, 0.01, 0, 0.42, 0.612, 0.004), ...[-0.06, 0.06].map((x) => block(0.07, 0.09, 0.014, x, 0.5, 0.616, 0.006)), rod([-0.16, 0.98, 0.7], [-0.16, 1.06, 0.7], 0.006), rod([-0.34, 1.555, 0.632], [0.34, 1.555, 0.632], 0.006)]
  return {
    sides: join([side(-0.335), side(0.335)]),
    front: join([metric(sideProfile(inset, 0.646, 0.002)), at(stepped(0.62, 0.48, [[0, 0], [0.05, -0.004], [0.075, -0.02]], true), 1.28, 0.475)]),
    metal: join(metal),
    buttons: join([new THREE.SphereGeometry(0.022, 16, 12).translate(-0.16, 1.07, 0.7), ...[[0.06, 0.7], [0.12, 0.68], [0.18, 0.7], [0.06, 0.64], [0.12, 0.62], [0.18, 0.64]].map(([x, z]) => turned([[0, 0.02], [0.013, 0.018], [0.015, 0.008], [0.018, 0]], x!, 1.0 + (0.8 - z!) * 0.25 - 0.004, z!, 14))]),
    screen: at(new THREE.PlaneGeometry(0.47, 0.35), 1.28, 0.47),
    marquee: new THREE.PlaneGeometry(0.64, 0.19).translate(0, 1.67, 0.624),
  }
}

export function buildDiveRoom(t: Table, q: Quality, deps: RoomDeps): THREE.Group {
  const kit = roomKit(t, q, ROOM_H, deps.prop)
  const { g, fy, hx, hz, top, rich, detailed, add, glow, lights } = kit
  const room = { hx, hz }
  const r = rand(404)
  kit.ambient.setRGB(0.4, 0.3, 0.225)
  kit.gain.value = 2.2

  // --- finishes ---------------------------------------------------------------------------------------------------
  const planks = deps.surface('planks', q, 0.7)
  const timber = (name: string, color: number, roughness = 0.8, clearcoat = 0) =>
    clearcoat > 0
      ? new THREE.MeshPhysicalMaterial({ name, color, map: planks.map, normalMap: planks.normalMap, roughness, clearcoat, clearcoatRoughness: 0.3 })
      : new THREE.MeshStandardMaterial({ name, color, map: planks.map, normalMap: planks.normalMap, roughness })
  const oldWood = timber('dive-wood', 0xffffff)
  const darkWood = timber('dive-rafter', 0xe0c0a0, 0.9)
  // the scan of the planks is nearly black
  oldWood.color.setRGB(3.1, 2.3, 1.65)
  darkWood.color.setRGB(2.1, 1.6, 1.2)
  const barWood = timber('dive-counter', 0xffffff, 0.42, 0.7)
  barWood.color.setRGB(3.4, 2.1, 1.25)
  const rust = deps.surface('rust', q, 1.2)
  const iron = new THREE.MeshStandardMaterial({ name: 'dive-iron', color: 0x6a5a50, map: rust.map, normalMap: rust.normalMap, roughness: 0.7, metalness: 0.45 })
  const blackIron = new THREE.MeshStandardMaterial({ name: 'dive-black', color: 0x1c1a19, metalness: 0.7, roughness: 0.5 })
  const tin = new THREE.MeshStandardMaterial({ name: 'dive-tin', color: 0x8d8f90, metalness: 0.9, roughness: 0.42 })
  const brass = new THREE.MeshStandardMaterial({ name: 'dive-brass', color: 0xb98a45, metalness: 1, roughness: 0.34 })
  const chrome = new THREE.MeshStandardMaterial({ name: 'dive-chrome', color: 0xc6c8cc, metalness: 1, roughness: 0.14 })
  const hide = deps.surface('hide', q, 1.5)
  const vinyl = new THREE.MeshPhysicalMaterial({ name: 'dive-vinyl', color: 0x8c2a22, map: hide.map, normalMap: hide.normalMap, roughness: 0.42, clearcoat: 0.4, clearcoatRoughness: 0.35 })
  const tolex = new THREE.MeshStandardMaterial({ name: 'tolex', color: 0x262322, map: hide.map, normalMap: hide.normalMap, roughness: 0.75 })
  const bulbTone = new THREE.Color(1, 0.62, 0.3)

  // --- 1. floor, brick, timber ceiling ------------------------------------------------------------------------------
  const boards = deps.surface('oldboards', q, 0.5)
  add('floor', metric(new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(-Math.PI / 2).translate(0, fy, 0)),
    new THREE.MeshPhysicalMaterial({ name: 'dive-floor', color: 0x9c9684, map: boards.map, normalMap: boards.normalMap, roughnessMap: boards.roughnessMap ?? null, roughness: 0.85, clearcoat: rich ? 0.22 : 0, clearcoatRoughness: 0.42 }), { cast: false, receive: false })
  const d = tableDims(t)
  add('floor-shadow', new THREE.PlaneGeometry(t.length + 2 * d.rail + 1.0, t.width + 2 * d.rail + 0.8).rotateX(-Math.PI / 2).translate(0, fy + 0.002, 0),
    new THREE.MeshBasicMaterial({ name: 'floor-shadow', color: 0x030202, alphaMap: deps.softRect?.() ?? null, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { cast: false, receive: false })
  const brick = deps.surface('brick', q, 0.55)
  const yc = fy + ROOM_H / 2
  add('walls', (['n', 's', 'w', 'e'] as Wall[]).map((w) => hang(metric(new THREE.PlaneGeometry(w === 'n' || w === 's' ? 2 * hx : 2 * hz, ROOM_H)), w, 0, yc, room)),
    new THREE.MeshStandardMaterial({ name: 'dive-brick', color: 0xd8dcd4, map: brick.map, normalMap: brick.normalMap, normalScale: new THREE.Vector2(1.3, 1.3), roughnessMap: brick.roughnessMap ?? null, roughness: 1 }))
  add('ceiling', turnUV(metric(new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(Math.PI / 2).translate(0, top, 0))), darkWood)

  // tongue-and-groove boards up to the rail, some replaced, none quite straight
  const DADO = 1.02
  const slats: THREE.BufferGeometry[] = []
  for (const [wall, len] of [['n', 2 * hx], ['s', 2 * hx], ['w', 2 * hz], ['e', 2 * hz]] as [Wall, number][]) {
    const w = rich ? 0.132 : 0.4
    for (let x = -len / 2 + w / 2; x < len / 2; x += w) {
      const b = turnUV(block(w - 0.005, DADO - 0.12, 0.02, 0, 0, 0, rich ? 0.004 : 0.001))
      const uv = b.attributes.uv!
      const du = r() * 5
      const dv = r() * 5
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + du, uv.getY(i) + dv)
      slats.push(hang(b, wall, x, fy + 0.06 + DADO / 2, room, 0.012 + r() * 0.004))
    }
  }
  add('panelling', slats, oldWood)
  add('cap-rail', [
    cornice([[0.02, fy], [0.034, fy], [0.034, fy + 0.12], [0.026, fy + 0.135], [0.02, fy + 0.135]], hx, hz),
    cornice([[0.02, fy + DADO - 0.03], [0.04, fy + DADO - 0.026], [0.04, fy + DADO + 0.005], [0.075, fy + DADO + 0.01], [0.078, fy + DADO + 0.034], [0, fy + DADO + 0.036]], hx, hz),
  ], darkWood)

  // rafters: main beams with cross ribs and iron straps
  const beams: THREE.BufferGeometry[] = []
  const straps: THREE.BufferGeometry[] = []
  const zs = [-hz * 0.72, -hz * 0.24, hz * 0.24, hz * 0.72]
  for (const z of zs) {
    beams.push(turnUV(block(2 * hx, 0.22, 0.2, 0, top - 0.11, z, 0.018)))
    for (const x of [-hx * 0.5, hx * 0.5]) straps.push(block(0.07, 0.235, 0.214, x, top - 0.11, z, 0.004))
  }
  for (let x = -hx + 0.5; x < hx; x += 0.68) beams.push(block(0.085, 0.12, 2 * hz, x, top - 0.06, 0, 0.01))
  const posts: THREE.BufferGeometry[] = []
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) posts.push(block(0.17, ROOM_H, 0.17, sx * (hx - 0.085), yc, sz * (hz - 0.085), 0.014))
  for (const z of zs.slice(0, 1).concat(zs.slice(3)))
    for (const sx of [-1, 1]) {
      const brace = block(0.1, 0.72, 0.12, 0, 0, 0, 0.012).rotateZ(sx * -0.785)
      beams.push(brace.translate(sx * (hx - 0.28), top - 0.44, z))
    }
  add('ceiling-beams-old', beams, darkWood)
  add('wall-posts', posts, darkWood)
  add('ceiling-straps', straps, iron)

  // spiral duct with flanges, water pipes and a conduit
  const duct: THREE.BufferGeometry[] = []
  const profile: [number, number][] = []
  for (let k = 0; k <= Math.round((2 * hz - 0.3) / 0.11); k++) profile.push([0.15, k * 0.11], [0.15, k * 0.11 + 0.092], [0.156, k * 0.11 + 0.1])
  duct.push(new THREE.LatheGeometry(profile.map(([a, b]) => new THREE.Vector2(a, b)), detailed ? 24 : 12).rotateX(Math.PI / 2).translate(-hx + 0.62, top - 0.4, -hz + 0.15))
  for (const z of [-1.6, 0.9]) duct.push(new THREE.TorusGeometry(0.162, 0.013, 8, 26).translate(-hx + 0.62, top - 0.4, z), rod([-hx + 0.62, top - 0.25, z], [-hx + 0.62, top, z], 0.006))
  duct.push(block(0.16, 0.05, 0.3, -hx + 0.62, top - 0.56, 0.2, 0.006))
  add('ceiling-duct', duct, tin)
  add('ceiling-pipes', [
    tube([[hx - 0.1, fy + 1.1, hz - 0.3], [hx - 0.1, top - 0.34, hz - 0.3], [hx - 0.12, top - 0.24, hz - 0.36], [hx - 0.12, top - 0.24, 0], [hx - 0.12, top - 0.24, -hz + 0.2]], 0.028, false, 12, 60),
    tube([[-hx + 0.09, fy + 1.1, -hz + 0.26], [-hx + 0.09, top - 0.34, -hz + 0.26], [-hx + 0.1, top - 0.24, -hz + 0.36], [-hx + 0.1, top - 0.24, 0], [-hx + 0.1, top - 0.24, hz - 0.2]], 0.022, false, 12, 60),
    ...[-2, 0, 2].flatMap((z) => [new THREE.TorusGeometry(0.032, 0.008, 6, 16).translate(hx - 0.12, top - 0.24, z), new THREE.TorusGeometry(0.026, 0.007, 6, 16).translate(-hx + 0.1, top - 0.24, z)]),
  ], iron)

  // --- 2. the bar -------------------------------------------------------------------------------------------------------
  const barLen = Math.min(4.3, 2 * hx - 2.6)
  const bx = 0.35
  const wallZ = -hz
  const cz = wallZ + 1.36
  const ch = 1.09
  const y0 = fy + ch
  const front = cz + 0.3
  const body: THREE.BufferGeometry[] = [block(barLen, ch - 0.07, 0.5, bx, fy + (ch - 0.07) / 2, cz, 0.004)]
  const n = rich ? 26 : 12
  for (let i = 0; i < n; i++) {
    const w = barLen / n
    const b = turnUV(block(w - 0.006, ch - 0.2, 0.026, bx - barLen / 2 + (i + 0.5) * w, fy + 0.12 + (ch - 0.2) / 2, front - 0.05 + r() * 0.006, 0.005))
    const uv = b.attributes.uv!
    const du = r() * 5
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) + du, uv.getY(k) + du)
    body.push(b)
  }
  add('bar-body', body, oldWood)
  add('bar-counter', turnUV(block(barLen + 0.16, 0.075, 0.74, bx, y0 - 0.0375, cz + 0.05, 0.022)), barWood)
  const straps2: THREE.BufferGeometry[] = [block(barLen, 0.05, 0.012, bx, fy + 0.24, front - 0.022, 0.003), block(barLen, 0.05, 0.012, bx, fy + ch - 0.16, front - 0.022, 0.003)]
  if (rich) for (let i = 0; i <= 16; i++) for (const y of [0.24, ch - 0.16]) straps2.push(new THREE.SphereGeometry(0.011, 8, 6).translate(bx - barLen / 2 + 0.05 + (i * (barLen - 0.1)) / 16, fy + y, front - 0.014))
  add('bar-corrugated', straps2, iron)
  const rail: THREE.BufferGeometry[] = [rod([bx - barLen / 2, fy + 0.2, front + 0.14], [bx + barLen / 2, fy + 0.2, front + 0.14], 0.023, 16)]
  for (let i = 0; i < 5; i++) {
    const x = bx - barLen / 2 + 0.12 + (i * (barLen - 0.24)) / 4
    rail.push(turned([[0, 0], [0.034, 0], [0.034, 0.01], [0.013, 0.022], [0.013, 0.17], [0.03, 0.18], [0.032, 0.2], [0.03, 0.222], [0, 0.23]], x, fy, front + 0.14, 14), rod([x, fy + 0.2, front + 0.14], [x, fy + 0.2, front - 0.03], 0.01))
  }
  add('bar-footrail', rail, brass)
  kit.solid(bx, cz, barLen, 0.52, 0, ch)

  // draught tower with three taps over a drip tray
  const tapX = bx - 0.2
  const tapZ = cz - 0.1
  add('beer-taps', [
    block(0.4, 0.014, 0.18, tapX, y0 + 0.007, tapZ + 0.1, 0.004),
    turned([[0, 0], [0.062, 0], [0.064, 0.02], [0.044, 0.04], [0.04, 0.26], [0.05, 0.28], [0, 0.29]], tapX, y0, tapZ, 22),
    new THREE.CylinderGeometry(0.044, 0.044, 0.4, 24).rotateZ(Math.PI / 2).translate(tapX, y0 + 0.32, tapZ),
    ...[-1, 1].map((s) => new THREE.SphereGeometry(0.044, 18, 12).translate(tapX + s * 0.2, y0 + 0.32, tapZ)),
    ...[-0.13, 0, 0.13].flatMap((dx) => [
      new THREE.CylinderGeometry(0.014, 0.014, 0.07, 12).rotateX(Math.PI / 2).translate(tapX + dx, y0 + 0.32, tapZ + 0.07),
      new THREE.CylinderGeometry(0.01, 0.008, 0.075, 12).rotateX(0.35).translate(tapX + dx, y0 + 0.285, tapZ + 0.115),
      new THREE.CylinderGeometry(0.008, 0.012, 0.05, 12).translate(tapX + dx, y0 + 0.36, tapZ + 0.09),
    ]),
  ], chrome)
  if (detailed)
    detailBatch(g, 'bar-drip-grate', new THREE.BoxGeometry(0.012, 0.003, 0.15), new THREE.MeshStandardMaterial({ color: 0x777976, metalness: 0.82, roughness: 0.38 }),
      Array.from({ length: 14 }, (_, i) => ({ x: tapX + (i - 6.5) * 0.027, y: y0 + 0.016, z: tapZ + 0.1 })))
  const handles = [0x8a1f17, 0xcaa24a, 0x1c3a2a]
  handles.forEach((c, i) =>
    add(`bar-tap-handle-${i}`, turned([[0, 0], [0.009, 0.004], [0.011, 0.03], [0.02, 0.09], [0.023, 0.15], [0.017, 0.185], [0, 0.195]], tapX + (i - 1) * 0.13, y0 + 0.385, tapZ + 0.09, 16),
      new THREE.MeshPhysicalMaterial({ name: 'tap-wood', color: c, roughness: 0.25, clearcoat: 1 })))

  if (rich) {
    const coasters = Array.from({ length: detailed ? 11 : 5 }, (_, i) => ({
      x: bx + 0.5 + i * 0.13, y: y0 + 0.003, z: cz + 0.2 + Math.sin(i * 2.4) * 0.09, turn: i * 0.7, color: [0x9c4a36, 0x5c5c55, 0xd0b48e][i % 3]!,
    }))
    detailBatch(g, 'bar-coasters', new THREE.CylinderGeometry(0.047, 0.047, 0.004, 14), new THREE.MeshStandardMaterial({ roughness: 0.88 }), coasters)
    const bowlX = bx + 1.1
    const bowlZ = cz + 0.02
    add('bar-peanut-bowl', new THREE.LatheGeometry([[0, 0.003], [0.054, 0.003], [0.076, 0.031], [0.078, 0.041], [0.069, 0.042], [0.045, 0.012], [0, 0.012]].map(([u, v]) => new THREE.Vector2(u!, v!)), 20).translate(bowlX, y0, bowlZ),
      new THREE.MeshStandardMaterial({ color: 0x8a4630, roughness: 0.52 }))
    detailBatch(g, 'bar-peanuts', new THREE.SphereGeometry(0.012, 7, 5), new THREE.MeshStandardMaterial({ roughness: 0.88 }),
      Array.from({ length: detailed ? 40 : 14 }, (_, i) => {
        const m = detailed ? 40 : 14
        const radius = Math.sqrt((i + 0.5) / m) * 0.058
        return { x: bowlX + Math.cos(i * 2.4) * radius, y: y0 + 0.029 + (i % 3) * 0.004, z: bowlZ + Math.sin(i * 2.4) * radius, turn: i, scale: [1, 0.53, 1.55] as const, color: i % 3 === 0 ? 0xb87c38 : 0xd0a05c }
      }))
    if (detailed)
      detailBatch(g, 'bar-crown-caps', new THREE.CylinderGeometry(0.012, 0.015, 0.006, 14), new THREE.MeshStandardMaterial({ metalness: 0.6, roughness: 0.38 }),
        Array.from({ length: 12 }, (_, i) => ({ x: bx - 0.95 + Math.sin(i * 2.4) * 0.2, y: y0 + 0.004, z: cz + 0.24 + Math.cos(i * 2.4) * 0.08, color: [0xc79f5c, 0x8c3027, 0x54694c][i % 3]! })))
  }

  // pints of beer, shots, towel, two ashtrays with a burning cigarette each
  const tz = hz - 1.45
  const tableTop = fy + 0.76
  const pints: [number, number, number][] = [[bx - 1.3, y0, cz + 0.18], [bx + 0.72, y0, cz + 0.2], [bx + 1.62, y0, cz + 0.16], [-0.3, tableTop, tz + 0.1], [0.36, tableTop, tz - 0.14]]
  const seg = detailed ? 22 : 12
  add('bar-beer', pints.map(([x, y, z], i) => turned([[0, 0.01], [0.0285, 0.01], [0.0285 + 0.0125 * [0.8, 0.55, 0.85, 0.7, 0.35][i]!, 0.012 + 0.13 * [0.8, 0.55, 0.85, 0.7, 0.35][i]!], [0, 0.012 + 0.13 * [0.8, 0.55, 0.85, 0.7, 0.35][i]!]], x, y, z, seg)),
    new THREE.MeshPhysicalMaterial({ name: 'beer', color: 0xc8740f, roughness: 0.06, clearcoat: 1, emissive: 0x7a3c04, emissiveIntensity: 0.35 }))
  add('bar-foam', pints.map(([x, y, z], i) => {
    const f = [0.8, 0.55, 0.85, 0.7, 0.35][i]!
    const h = 0.012 + 0.13 * f
    return turned([[0, h], [0.0285 + 0.0125 * f, h], [0.03 + 0.0125 * f, h + 0.017], [0.024, h + 0.024], [0, h + 0.022]], x, y, z, seg)
  }), new THREE.MeshStandardMaterial({ name: 'foam', color: 0xf4ead2, roughness: 0.92 }))
  const clear = clearGlass(0xe6e2d6, 0.24)
  glow('bar-pints', [
    glasses(pints, 'pint', false, seg),
    glasses([[bx + 0.2, y0, cz + 0.2], [bx + 0.29, y0, cz + 0.24], [bx + 0.25, y0, cz + 0.14]], 'tumbler', false, seg).translate(0, 0, 0),
    turned([[0, 0.004], [0.06, 0.004], [0.066, 0.012], [0.066, 0.15], [0.05, 0.165], [0.052, 0.18]], bx + 0.52, y0, cz - 0.12, seg),
  ], clear)
  add('bar-towel', [block(0.3, 0.012, 0.18, bx - 0.86, y0 + 0.006, cz + 0.05, 0.005), block(0.28, 0.012, 0.16, bx - 0.85, y0 + 0.018, cz + 0.045, 0.005)], new THREE.MeshStandardMaterial({ name: 'bar-towel', color: 0xb9ae98, roughness: 0.98 }))

  const ash1: [number, number, number] = [bx - 0.58, y0, cz + 0.2]
  const ash2: [number, number, number] = [0.16, tableTop, tz + 0.12]
  const trays: THREE.BufferGeometry[] = []
  const paper: THREE.BufferGeometry[] = []
  const filter: THREE.BufferGeometry[] = []
  const embers: THREE.BufferGeometry[] = []
  for (const [ax, ay, az] of [ash1, ash2]) {
    trays.push(turned([[0, 0.004], [0.044, 0.004], [0.05, 0.02], [0.062, 0.022], [0.064, 0.016], [0.056, 0], [0, 0]], ax, ay, az, 26))
    filter.push(new THREE.CylinderGeometry(0.004, 0.004, 0.024, 8).rotateZ(Math.PI / 2 - 0.14).rotateY(0.35).translate(ax - 0.025, ay + 0.028, az + 0.006))
    paper.push(new THREE.CylinderGeometry(0.004, 0.004, 0.056, 8).rotateZ(Math.PI / 2 - 0.14).rotateY(0.35).translate(ax + 0.012, ay + 0.024, az - 0.007))
    embers.push(new THREE.SphereGeometry(0.0048, 6, 6).translate(ax + 0.04, ay + 0.022, az - 0.017))
    for (let i = 0; i < 4; i++) filter.push(new THREE.CylinderGeometry(0.0042, 0.0042, 0.02, 6).rotateX(1.3).rotateY(i * 1.7).translate(ax + Math.cos(i * 1.7) * 0.022, ay + 0.01, az + Math.sin(i * 1.7) * 0.022))
  }
  add('ashtrays', trays, tin)
  add('cig-filters', filter, new THREE.MeshStandardMaterial({ name: 'cig-filter', color: 0xc98a48, roughness: 0.85 }))
  add('cig-paper', paper, new THREE.MeshStandardMaterial({ name: 'cig-paper', color: 0xeae6dc, roughness: 0.9 }))
  const emberMat = new THREE.MeshStandardMaterial({ name: 'cig-ember', color: 0x000000, emissive: new THREE.Color(0xff4a12), emissiveIntensity: 3.6 })
  glow('cig-embers', embers, emberMat)

  // back bar: rough shelves on iron brackets, an old mirror, a string of bulbs
  const back = wallZ + 0.03
  const shelfY = SHELVES.map((h) => fy + h)
  add('bar-backboard', [
    block(barLen + 0.1, 0.92, 0.46, bx, fy + 0.46, back + 0.22, 0.008), turnUV(block(barLen + 0.18, 0.055, 0.52, bx, fy + 0.945, back + 0.25, 0.012)),
    ...[-1, 1].map((s) => block(0.09, 1.42, 0.3, bx + (s * (barLen + 0.02)) / 2, fy + 1.68, back + 0.14, 0.01)),
    turnUV(block(barLen + 0.24, 0.09, 0.36, bx, fy + 2.4, back + 0.17, 0.014)),
    ...Array.from({ length: 6 }, (_, i) => stepped(barLen / 6 - 0.03, 0.74, [[0, 0], [0, 0.02], [0.06, 0.02], [0.066, 0.008]]).translate(bx - barLen / 2 + ((i + 0.5) * barLen) / 6, fy + 0.47, back + 0.45)),
  ], oldWood)
  const smoked = painted(1024, 384, backMirror)
  add('bar-mirror', new THREE.PlaneGeometry(barLen - 0.06, 1.36).translate(bx, fy + 1.67, back + 0.02),
    new THREE.MeshStandardMaterial({ name: 'dive-mirror', color: 0x6a5a48, metalness: 0.92, roughness: 0.2, emissive: 0xffffff, emissiveMap: smoked, emissiveIntensity: smoked ? 0.8 : 0 }), { cast: false, receive: false })
  add('bar-shelves', shelfY.map((y) => turnUV(block(barLen - 0.1, 0.034, 0.25, bx, y - 0.017, back + 0.15, 0.006))), oldWood)
  add('shelf-rails', [
    ...shelfY.map((y) => rod([bx - barLen / 2 + 0.06, y + 0.05, back + 0.268], [bx + barLen / 2 - 0.06, y + 0.05, back + 0.268], 0.005, 8)),
    ...shelfY.flatMap((y) => [-0.34, 0, 0.34].map((u) => rod([bx + u * barLen, y - 0.03, back + 0.26], [bx + u * barLen, y - 0.17, back + 0.03], 0.008, 8))),
  ], iron)
  bottles(kit, [fy + 0.973, ...shelfY].map((y, i, all) => ({ x0: bx - barLen / 2 + 0.08, x1: bx + barLen / 2 - 0.08, y, z: back + 0.21, depth: 0.08, room: (all[i + 1] ?? fy + 2.33) - y - 0.03 })),
    { glow: 0.34, seed: 404, tints: [0x7a3c0c, 0x285226, 0x95541a, 0x3e2010, 0x3a4448, 0xb07024, 0x6a1c12] })
  kit.solid(bx, back + 0.22, barLen, 0.46, 0, 2.4)
  const string: THREE.BufferGeometry[] = []
  const wire: [number, number, number][] = []
  for (let i = 0; i <= 24; i++) {
    const u = i / 24
    const y = fy + 2.37 - 0.07 * Math.sin(((u * 4) % 1) * Math.PI)
    wire.push([bx - barLen / 2 + u * barLen, y, back + 0.36])
    if (i < 24) string.push(new THREE.SphereGeometry(0.017, 10, 8).scale(1, 1.35, 1).translate(bx - barLen / 2 + (u + 1 / 48) * barLen, y - 0.03, back + 0.36))
  }
  add('string-wire', tube(wire, 0.0035, false, 5, 96), blackIron)
  glow('string-bulbs', string, new THREE.MeshStandardMaterial({ name: 'fairy', color: 0x000000, emissive: bulbTone, emissiveIntensity: 5 }))
  for (const u of [-0.36, -0.12, 0.12, 0.36]) lights.push({ at: [bx + u * barLen, fy + 2.05, back + 0.46], color: bulbTone, power: 0.75, reach: 3.6, soft: true })

  // register, a tube television on a wall bracket, kegs and barrels
  kit.place('register', 'bar-register', [{ at: [bx + 1.95, y0, cz - 0.02], turn: -0.25, scale: 0.72 }])
  const tvX = -hx + 0.52
  const tvZ = -hz + 0.52
  add('tv-bracket', [block(0.62, 0.025, 0.46, tvX, fy + 2.0, tvZ, 0.004), rod([tvX - 0.2, fy + 2.0, tvZ - 0.1], [-hx + 0.06, fy + 1.7, -hz + 0.1], 0.012), rod([tvX + 0.2, fy + 2.0, tvZ - 0.2], [-hx + 0.3, fy + 1.7, -hz + 0.04], 0.012)], blackIron)
  kit.place('tv', 'dive-tv', [{ at: [tvX, fy + 2.012, tvZ], turn: Math.PI / 4, scale: 1 }], { fixed: true, tweak: (m) => m.color.setScalar(1.6) })
  const tvScreen = painted(256, 192, tvPicture)
  if (rich) glow('tv-picture', new THREE.PlaneGeometry(0.33, 0.25).translate(-0.075, 0.245, 0.214).rotateY(Math.PI / 4).translate(tvX, fy + 2.012, tvZ),
    new THREE.MeshStandardMaterial({ name: 'tv-screen', color: 0x000000, emissive: 0xffffff, emissiveMap: tvScreen, emissiveIntensity: 1.5, roughness: 0.1 }))
  lights.push({ at: [tvX + 0.35, fy + 2.2, tvZ + 0.35], color: new THREE.Color(0.55, 0.75, 1), power: 0.6, reach: 3.4, soft: true })
  const kegX = -hx + 0.5
  const kegZ = -hz + 1.32
  const keg = (x: number, y: number, z: number) => turned([[0, 0.02], [0.15, 0.02], [0.17, 0], [0.19, 0.02], [0.19, 0.05], [0.2, 0.07], [0.2, 0.17], [0.212, 0.185], [0.2, 0.2], [0.2, 0.33], [0.212, 0.345], [0.2, 0.36], [0.2, 0.46], [0.19, 0.48], [0.19, 0.52], [0.17, 0.53], [0.165, 0.5], [0.05, 0.49], [0.04, 0.515], [0, 0.515]], x, y, z, detailed ? 32 : 16)
  add('beer-kegs', [keg(kegX, fy, kegZ), keg(kegX + 0.44, fy, kegZ - 0.12), keg(kegX + 0.2, fy + 0.53, kegZ - 0.06)], tin)
  kit.solid(kegX + 0.2, kegZ, 0.8, 0.42, 0, 0.6)
  kit.place('barrel', 'dive-barrel', [{ at: [hx - 0.55, fy, -hz + 0.6], turn: 0.4 }, { at: [hx - 0.52, fy, -hz + 1.42], turn: 2, scale: 0.96 }], { tweak: (m) => m.color.setScalar(1.35) })
  kit.solid(hx - 0.55, -hz + 1, 0.72, 1.5, 0, 0.85)

  // work lamps over the counter
  const lampX = [-0.33, 0, 0.33].map((u) => bx + u * barLen)
  add('bar-pendant-shades', lampX.flatMap((x) => [rod([x, fy + 2.1, cz + 0.1], [x, top, cz + 0.1], 0.005, 6), turned([[0.03, 0.16], [0.04, 0.12], [0.07, 0.1], [0.17, 0.0], [0.175, -0.012]], x, fy + 1.95, cz + 0.1, 28)]),
    new THREE.MeshStandardMaterial({ name: 'enamel', color: 0x2c4a3c, roughness: 0.35, side: THREE.DoubleSide }))
  glow('bar-pendant-bulbs', lampX.map((x) => new THREE.SphereGeometry(0.036, 14, 10).translate(x, fy + 1.985, cz + 0.1)), new THREE.MeshStandardMaterial({ name: 'edison', color: 0x000000, emissive: bulbTone, emissiveIntensity: 7 }))
  for (const x of lampX) lights.push({ at: [x, fy + 1.96, cz + 0.1], color: bulbTone, power: 2.3, aim: [0, -1, 0], cone: 0.15, reach: 5 })

  // stools: iron with worn red leather
  const stoolX = Array.from({ length: 5 }, (_, i) => bx - barLen / 2 + (barLen * (i + 0.5)) / 5 + (r() - 0.5) * 0.12)
  const sz = front + 0.46
  add('stool-seats', stoolX.map((x) => turned([[0, 0.8], [0.13, 0.8], [0.165, 0.785], [0.175, 0.76], [0.17, 0.735], [0, 0.735]], x, fy, sz, 20)), vinyl)
  add('stool-bases', stoolX.flatMap((x) => [...[0, 1, 2, 3].map((k) => rod([x + Math.cos(k * 1.571 + 0.4) * 0.1, fy + 0.73, sz + Math.sin(k * 1.571 + 0.4) * 0.1], [x + Math.cos(k * 1.571 + 0.4) * 0.19, fy, sz + Math.sin(k * 1.571 + 0.4) * 0.19], 0.011)), new THREE.TorusGeometry(0.158, 0.008, 6, 22).rotateX(Math.PI / 2).translate(x, fy + 0.26, sz)]), blackIron)
  kit.place('stool', 'stool-models', stoolX.map((x, i) => ({ at: [x, fy, sz] as const, turn: i * 1.3, scale: 0.93 })), { together: true, standIn: ['stool-seats', 'stool-bases'], tweak: (m) => m.color.setScalar(1.7) })
  for (const x of stoolX) kit.solid(x, sz, 0.32, 0.32, 0.7, 0.8)

  // --- 3. neon: bent tubes on black boards ----------------------------------------------------------------------------------
  const motion: RoomMotion = { time: 0, strength: 1 }
  const tubeMat = (name: string, tone: THREE.Color, power = 3.2) => new THREE.MeshStandardMaterial({ name, color: 0x000000, emissive: tone, emissiveIntensity: power })
  const RED = new THREE.Color(1, 0.1, 0.05)
  const ORANGE = new THREE.Color(1, 0.38, 0.06)
  const BLUE = new THREE.Color(0.12, 0.42, 1)
  const signRed = tubeMat('neon-red', RED)
  const signOrange = tubeMat('neon-orange', ORANGE, 2.8)
  const signBlue = tubeMat('neon-blue', BLUE, 3.2)
  const sign = (wall: Wall, along: number, y: number, w: number, h: number) => ({
    put: (geo: THREE.BufferGeometry) => hang(geo, wall, along, fy + y, room, 0.05),
    board: () => [hang(block(w, h, 0.03, 0, 0, 0, 0.012), wall, along, fy + y, room, 0.03), ...[-1, 1].flatMap((sx) => [-1, 1].map((sy) => hang(new THREE.CylinderGeometry(0.012, 0.012, 0.02, 10).rotateX(Math.PI / 2), wall, along + sx * (w / 2 - 0.04), fy + y + sy * (h / 2 - 0.04), room, 0.05)))],
  })
  const coldBeer = sign('n', bx, 2.72, 1.86, 0.46)
  const rock = sign('e', -hz * 0.2 + 0.05, 2.42, 1.3, 0.62)
  const open = sign('s', -1.95, 2.35, 0.92, 0.42)
  add('sign-boards', [...coldBeer.board(), ...rock.board(), ...open.board()], new THREE.MeshStandardMaterial({ name: 'sign-board', color: 0x0e0c0c, roughness: 0.6 }))
  glow('dive-neon-sign', [coldBeer.put(neonText('COLD BEER', 0.22, 0.0085, 0.03, 0.12))], signRed)
  glow('dive-neon-sign-frame', [coldBeer.put(neonFrame(1.76, 0.38, 0.09, 0.007, 0.024)), rock.put(neonFrame(1.2, 0.52, 0.12, 0.007, 0.024))], signOrange)
  glow('dive-neon-rock', [
    rock.put(neonText('ROCK', 0.2, 0.0085, 0.03, 0.1).translate(-0.17, 0.09, 0)), rock.put(neonText('& ROLL', 0.15, 0.0075, 0.03, 0.1).translate(-0.17, -0.14, 0)),
  ], signRed)
  glow('dive-neon-bolt', [
    rock.put(neonShape([{ pts: [[0.47, 0.2], [0.33, -0.02], [0.43, -0.02], [0.35, -0.2], [0.52, 0.04], [0.42, 0.04], [0.47, 0.2]] }], 0.008, 0.032)),
    open.put(neonFrame(0.84, 0.34, 0.16, 0.007, 0.024)),
  ], signBlue)
  glow('dive-neon-open', open.put(neonText('OPEN', 0.17, 0.008, 0.03)), signRed)
  add('neon-pins', [coldBeer.put(neonPins([[-0.8, 0.12], [-0.4, -0.12], [0, 0.12], [0.4, -0.12], [0.8, 0.12]])), rock.put(neonPins([[-0.5, 0.2], [0.5, 0.2], [-0.5, -0.2], [0.4, -0.2]])), tube([[bx + 0.7, fy + 2.72, -hz + 0.05], [bx + 1.1, fy + 2.6, -hz + 0.04], [bx + 1.3, fy + 2.75, -hz + 0.03], [bx + 1.35, top, -hz + 0.03]], 0.006)], blackIron)
  lights.push(
    { at: [bx - 0.5, fy + 2.72, -hz + 0.3], color: RED, power: 0.9, reach: 4.5, soft: true }, { at: [bx + 0.5, fy + 2.72, -hz + 0.3], color: RED, power: 0.9, reach: 4.5, soft: true },
    { at: [hx - 0.3, fy + 2.42, -hz * 0.2], color: RED, power: 1.25, reach: 5, soft: true }, { at: [hx - 0.3, fy + 2.4, -hz * 0.2 + 0.55], color: BLUE, power: 0.4, reach: 3, soft: true },
    { at: [1.95, fy + 2.35, hz - 0.3], color: BLUE, power: 0.85, reach: 4, soft: true }, { at: [1.95, fy + 2.3, hz - 0.35], color: RED, power: 0.55, reach: 3, soft: true },
  )

  // --- 4. right wall: darts, posters, cellar window -------------------------------------------------------------------------------
  const onE = (geo: THREE.BufferGeometry, z: number, y: number, off = 0) => hang(geo, 'e', z, fy + y, room, off)
  const dartZ = -hz * 0.2 + 0.05
  const dartY = 1.68
  add('dart-cabinet', [
    onE(block(0.62, 0.7, 0.04, 0, 0, 0, 0.008), dartZ, dartY, 0.05),
    ...[-1, 1].map((s) => onE(stepped(0.31, 0.7, [[0, 0], [0, 0.03], [0.05, 0.03], [0.056, 0.016]]).rotateY(s * -0.32), dartZ + s * 0.47, dartY, 0.06)),
  ], oldWood)
  add('dartboard', onE(new THREE.CylinderGeometry(0.226, 0.226, 0.035, 40).rotateX(Math.PI / 2), dartZ, dartY, 0.09), new THREE.MeshStandardMaterial({ name: 'dartboard', color: 0x2c2620, roughness: 0.9 }))
  kit.place('dartboard', 'dartboard-model', [{ at: [hx - 0.072, fy + dartY, dartZ], turn: -Math.PI / 2, scale: 1 }], { fixed: true, standIn: ['dartboard'], tweak: (m) => m.color.setScalar(1.6) })
  const darts: THREE.BufferGeometry[] = []
  const flights: THREE.BufferGeometry[] = []
  for (const [dz, dy, tilt] of [[0.008, 0.1, 0.1], [-0.02, 0.13, 0.16], [0.09, -0.05, 0.06]] as const) {
    const dart = (geo: THREE.BufferGeometry) => onE(geo.rotateX(-tilt), dartZ + dz, dartY + dy, 0.11)
    darts.push(dart(turned([[0, 0], [0.001, 0.02], [0.0035, 0.03], [0.004, 0.07], [0.002, 0.08], [0.002, 0.12]], 0, 0, 0, 10).rotateX(Math.PI / 2)))
    flights.push(dart(new THREE.BoxGeometry(0.036, 0.001, 0.036).translate(0, 0, 0.128)), dart(new THREE.BoxGeometry(0.001, 0.036, 0.036).translate(0, 0, 0.128)))
  }
  add('dart-barrels', darts, brass)
  add('dart-flights', flights, new THREE.MeshStandardMaterial({ name: 'dart-flight', color: 0xc42a20, roughness: 0.58 }))
  add('dart-lamp', [onE(rod([0, 0, 0], [0, 0.06, 0.3], 0.008), dartZ, dartY + 0.4), onE(turned([[0.02, 0.05], [0.03, 0.04], [0.075, 0], [0.078, -0.006]], 0, 0, 0, 20).rotateX(0.5), dartZ, dartY + 0.44, 0.32)], new THREE.MeshStandardMaterial({ name: 'dart-lamp', color: 0x6e2018, roughness: 0.4, side: THREE.DoubleSide }))
  lights.push({ at: [hx - 0.36, fy + dartY + 0.46, dartZ], color: bulbTone, power: 1.5, aim: [0.6, -0.8, 0], cone: 0.3, reach: 2.8, soft: true })
  add('dart-chalkboard', onE(stepped(0.42, 0.6, [[0, 0], [0, 0.024], [0.03, 0.024], [0.034, 0.014]], true), dartZ - 0.98, dartY - 0.02, 0.002), oldWood)
  add('dart-slate', onE(new THREE.PlaneGeometry(0.36, 0.54), dartZ - 0.98, dartY - 0.02, 0.018), new THREE.MeshStandardMaterial({ name: 'slate', map: painted(384, 576, dartScore), roughness: 0.9 }))
  // the throwing mark on the floor
  add('floor-oche', new THREE.BoxGeometry(0.05, 0.004, 0.6).translate(hx - 2.37, fy + 0.003, dartZ), new THREE.MeshStandardMaterial({ name: 'oche-paint', color: 0x5e4d2c, roughness: 0.9 }), { cast: false, receive: false })

  // gig posters, each on its own sheet, two enamel plates
  const sheets = [
    { wall: 'e' as Wall, along: 1.35, y: 1.62, w: 0.6, h: 0.86, tilt: -0.03 }, { wall: 'e' as Wall, along: 2.02, y: 1.58, w: 0.52, h: 0.74, tilt: 0.035 }, { wall: 'e' as Wall, along: 2.68, y: 1.64, w: 0.58, h: 0.84, tilt: -0.015 },
    { wall: 's' as Wall, along: -2.95, y: 1.66, w: 0.58, h: 0.82, tilt: 0.02 }, { wall: 's' as Wall, along: 2.75, y: 1.7, w: 0.6, h: 0.86, tilt: -0.025 }, { wall: 'w' as Wall, along: 2.35, y: 1.72, w: 0.56, h: 0.8, tilt: 0.02 },
  ]
  sheets.forEach((s, i) => {
    const geo = new THREE.PlaneGeometry(s.w, s.h, 8, 10)
    const p = geo.attributes.position!
    // paper curls at its corners
    for (let k = 0; k < p.count; k++) {
      const u = Math.abs(p.getX(k)) / (s.w / 2)
      const v = Math.abs(p.getY(k)) / (s.h / 2)
      p.setZ(k, 0.012 * u ** 6 * v ** 6 + 0.002 * Math.sin(p.getY(k) * 9 + i))
    }
    geo.computeVertexNormals()
    geo.rotateZ(s.tilt)
    add('rock-poster', hang(geo, s.wall, s.along, fy + s.y, room, 0.012), new THREE.MeshStandardMaterial({ name: 'poster', map: painted(detailed ? 768 : 384, detailed ? 1088 : 544, poster(i)), roughness: 0.8, side: THREE.DoubleSide }))
  })
  for (const [k, z, y] of [[0, 1.42, 2.28], [1, 1.98, 2.3], [2, -hz * 0.2 + 1.02, 1.3]] as const)
    add('plate', onE(block(0.44, 0.15, 0.006, 0, 0, 0, 0.003).rotateZ((k - 1) * 0.05), z, y, 0.012), new THREE.MeshStandardMaterial({ name: 'plate', metalness: 0.55, roughness: 0.4, map: painted(512, 176, licence(k), { repeat: [1 / 0.44, 1 / 0.15] }) }))
  g.traverse((o) => {
    if (o.name !== 'plate') return
    // the plate's picture spans its face once
    const geo = (o as THREE.Mesh).geometry
    geo.computeBoundingBox()
    const b = geo.boundingBox!
    const p = geo.attributes.position!
    const uv = geo.attributes.uv!
    for (let i = 0; i < p.count; i++) uv.setXY(i, ((p.getZ(i) - b.min.z) / (b.max.z - b.min.z)) * 0.44, ((p.getY(i) - b.min.y) / (b.max.y - b.min.y)) * 0.15)
  })

  // cellar window: glass bricks in an iron frame, sodium light behind
  const winZ = 2.5
  const winY = 2.52
  const wide = 1.5
  const tall = 0.5
  glow('cellar-window', onE(new THREE.PlaneGeometry(wide, tall), winZ, winY, 0.012), new THREE.MeshStandardMaterial({ name: 'sodium-win', color: 0x000000, emissive: SODIUM, emissiveMap: painted(768, 256, glassBricks), emissiveIntensity: 1.5 }))
  const bars: THREE.BufferGeometry[] = [onE(stepped(wide + 0.16, tall + 0.16, [[0, 0], [0, 0.05], [0.05, 0.05], [0.08, 0.02]], true), winZ, winY, 0.002)]
  for (let i = -3; i <= 3; i++) bars.push(onE(rod([i * (wide / 7), -tall / 2, 0], [i * (wide / 7), tall / 2, 0], 0.01), winZ, winY, 0.075))
  for (const y of [-0.12, 0.12]) bars.push(onE(rod([-wide / 2, y, 0], [wide / 2, y, 0], 0.008), winZ, winY, 0.075))
  add('window-bars', bars, iron)
  lights.push({ at: [hx - 0.25, fy + winY, winZ], color: SODIUM, power: 1.1, reach: 5, soft: true })

  // --- 5. left wall: jukebox, amplifier and guitar, arcade machine, cues -------------------------------------------------------------
  const onW = (geo: THREE.BufferGeometry, z: number, y: number, off = 0) => hang(geo, 'w', -z, fy + y, room, off)
  const jz = -0.9
  const juke = jukebox(detailed)
  add('jukebox-body', onW(juke.body, jz, 0, 0.06), timber('juke-wood', 0xb06a3c, 0.3, 1))
  add('jukebox-trim', onW(juke.chrome, jz, 0, 0.06), chrome)
  add('jukebox-dark', onW(juke.dark, jz, 0, 0.06), new THREE.MeshStandardMaterial({ name: 'juke-dark', color: 0x17110d, roughness: 0.8 }))
  const jukeTubes = glow('jukebox-tubes', onW(juke.tubes, jz, 0, 0.06), new THREE.MeshStandardMaterial({ name: 'jukebox', color: 0x1a0c04, emissive: new THREE.Color(1, 0.42, 0.07), emissiveIntensity: 1.9, roughness: 0.32 }))
  glow('jukebox-tubes-red', onW(juke.red, jz, 0, 0.06), tubeMat('juke-red', new THREE.Color(1, 0.09, 0.05), 1.8))
  const titleTex = painted(768, 512, jukeTitles)
  glow('jukebox-front', onW(juke.window, jz, 0, 0.06), new THREE.MeshStandardMaterial({ name: 'jukebox-window', color: 0x000000, emissive: 0xffffff, emissiveMap: titleTex, emissiveIntensity: titleTex ? 0.95 : 0.2, roughness: 0.3 }))
  lights.push({ at: [-hx + 0.95, fy + 0.95, jz], color: new THREE.Color(1, 0.42, 0.1), power: 1.5, reach: 4.5, soft: true }, { at: [-hx + 0.3, fy + 1.75, jz], color: new THREE.Color(1, 0.3, 0.06), power: 0.5, reach: 2.5, soft: true })
  kit.solid(-hx + 0.36, jz, 0.55, 0.9, 0, 1.45)

  const az = 0.62
  const amp = (geo: THREE.BufferGeometry, y: number, off: number) => onW(geo, az, y, off)
  add('guitar-amp', [amp(block(0.76, 0.76, 0.36, 0, 0, 0, 0.02), 0.41, 0.26), amp(block(0.76, 0.27, 0.28, 0, 0, 0, 0.018), 0.94, 0.24)], tolex)
  add('amp-grille', [amp(new THREE.PlaneGeometry(0.68, 0.66), 0.4, 0.442), amp(new THREE.PlaneGeometry(0.68, 0.12), 0.88, 0.382)], new THREE.MeshStandardMaterial({ name: 'grille', color: 0x8a7a64, map: painted(256, 256, weave, { repeat: [9, 9] }), roughness: 0.95 }))
  const gold = new THREE.MeshStandardMaterial({ name: 'amp-gold', color: 0xd2a753, metalness: 0.95, roughness: 0.3 })
  add('amp-panel', [
    amp(stepped(0.7, 0.68, [[0, 0], [0, 0.006], [0.008, 0.006], [0.01, 0]], true), 0.4, 0.44), amp(block(0.68, 0.09, 0.008, 0, 0, 0, 0.002), 1.01, 0.384),
    ...[-1, 1].flatMap((sx) => [0.05, 0.77].map((y) => amp(block(0.07, 0.07, 0.37, sx * 0.348, 0, 0, 0.01), y, 0.26))),
  ], gold)
  add('amp-knobs', [...Array.from({ length: 8 }, (_, i) => amp(turned([[0, 0.02], [0.012, 0.019], [0.014, 0.012], [0.018, 0.004], [0.018, 0]], 0, 0, 0, 16).rotateX(Math.PI / 2), 1.01, 0.388).translate(0, 0, (i - 3.5) * -0.062 + 0.02)), amp(block(0.2, 0.03, 0.02, 0, 0, 0, 0.008), 1.095, 0.24)], blackIron)
  glow('amp-led', amp(new THREE.SphereGeometry(0.007, 10, 8), 1.01, 0.392).translate(0, 0, 0.29), new THREE.MeshStandardMaterial({ name: 'amp-led', color: 0x000000, emissive: 0xff1e14, emissiveIntensity: 7 }))
  kit.solid(-hx + 0.26, az, 0.36, 0.78, 0, 1.08)
  if (detailed) {
    const cable = [[0.42, 1.0, 0.86], [0.5, 0.5, 1.02], [0.62, 0.02, 1.1], [0.95, 0.012, 0.98], [0.84, 0.012, 0.72], [0.6, 0.012, 0.8], [0.74, 0.013, 1.12], [0.4, 0.013, 1.36]] as const
    add('amp-cable', tube(cable.map(([x, y, z]) => [-hx + x, fy + y, z] as const), 0.0065, false, 6, 80), blackIron)
  }
  kit.place('boombox', 'dive-boombox', [{ at: [-hx + 0.24, fy + 1.085, az], turn: Math.PI / 2 + 0.1, scale: 0.66 }], { tweak: (m) => m.color.setScalar(1.5) })

  const guitar = electricGuitar(detailed)
  const onG = (geo: THREE.BufferGeometry) => onW(geo.rotateZ(0.16), az, 1.74, 0.05)
  add('wall-guitar-body', onG(guitar.body), new THREE.MeshPhysicalMaterial({ name: 'guitar-sunburst', color: 0xffffff, map: painted(512, 512, sunburst), roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05 }))
  add('wall-guitar-neck', onG(guitar.neck), new THREE.MeshPhysicalMaterial({ name: 'guitar-neck', color: 0x3a2014, roughness: 0.4, clearcoat: 0.4 }))
  add('wall-guitar-chrome', onG(guitar.metal), chrome)
  add('wall-guitar-guard', onG(guitar.guard), new THREE.MeshPhysicalMaterial({ name: 'guitar-guard', color: 0x14110f, roughness: 0.2, clearcoat: 1 }))
  lights.push({ at: [-hx + 0.6, fy + 2.75, az], color: bulbTone, power: 1.5, aim: [-0.4, -0.92, 0], cone: 0.5, reach: 3, soft: true })

  const arcZ = hz - 1.42
  const cab = arcade()
  add('dive-arcade-body', onW(cab.sides, arcZ, 0, 0.02), new THREE.MeshPhysicalMaterial({ name: 'arcade-side', color: 0xffffff, map: painted(512, 1024, arcadeArt), roughness: 0.4, clearcoat: 0.6 }))
  add('dive-arcade-front', onW(cab.front, arcZ, 0, 0.02), new THREE.MeshStandardMaterial({ name: 'arcade-cab', color: 0x16141a, roughness: 0.6 }))
  add('dive-arcade-metal', onW(cab.metal, arcZ, 0, 0.02), chrome)
  add('dive-arcade-buttons', onW(cab.buttons, arcZ, 0, 0.02), new THREE.MeshPhysicalMaterial({ name: 'arcade-button', color: 0xd02a1c, roughness: 0.2, clearcoat: 1, emissive: 0x5a0a04, emissiveIntensity: 0.6 }))
  glow('dive-arcade-screen', onW(cab.screen, arcZ, 0, 0.02), new THREE.MeshStandardMaterial({ name: 'arcade-crt', color: 0x000000, emissive: 0xffffff, emissiveMap: painted(512, 640, arcadeScreen), emissiveIntensity: 1.35 }))
  glow('dive-arcade-marquee', onW(cab.marquee, arcZ, 0, 0.02), new THREE.MeshStandardMaterial({ name: 'arcade-marquee', color: 0x000000, emissive: 0xffffff, emissiveMap: painted(768, 224, arcadeMarquee), emissiveIntensity: 1.6 }))
  lights.push({ at: [-hx + 1.1, fy + 1.3, arcZ], color: new THREE.Color(0.4, 0.5, 1), power: 0.9, reach: 3.4, soft: true }, { at: [-hx + 1.0, fy + 1.95, arcZ], color: new THREE.Color(1, 0.5, 0.2), power: 0.5, reach: 2.6, soft: true })
  kit.solid(-hx + 0.42, arcZ, 0.7, 0.68, 0, 1.75)

  const rackZ = 1.62
  add('cue-rack', [onW(block(0.66, 0.06, 0.12, 0, 0, 0, 0.012), rackZ, 0.36, 0.09), onW(block(0.66, 0.05, 0.09, 0, 0, 0, 0.012), rackZ, 1.52, 0.075), onW(block(0.7, 1.3, 0.02, 0, 0, 0, 0.004), rackZ, 0.95, 0.03)], oldWood)
  const cueParts = (from: number, to: number, r0: number, r1: number) => Array.from({ length: 5 }, (_, i) => onW(turned([[r0, from], [r1, to], [0, to]], 0, 0, 0, 12), rackZ - 0.24 + i * 0.12, 0.39, 0.1))
  add('cue-butts', cueParts(0, 0.6, 0.0148, 0.0125), new THREE.MeshPhysicalMaterial({ name: 'dive-cue', color: 0x2a1510, roughness: 0.25, clearcoat: 1 }))
  add('cue-shafts', cueParts(0.6, 1.42, 0.0122, 0.0065), new THREE.MeshPhysicalMaterial({ name: 'dive-maple', color: 0xd3b283, roughness: 0.35, clearcoat: 0.6 }))

  // --- 6. near wall: booth, table, lamp, drum, crates -------------------------------------------------------------------------------------
  const boothW = 2.5
  const bz = hz - 0.44
  const booth: THREE.BufferGeometry[] = [cushion(boothW - 0.1, 0.62, 0.11, 0, 0).rotateX(-Math.PI / 2).translate(0, fy + 0.4, bz - 0.06), block(boothW - 0.08, 0.1, 0.58, 0, fy + 0.36, bz - 0.06, 0.045)]
  const rolls = rich ? 14 : 7
  for (let i = 0; i < rolls; i++) {
    const w = (boothW - 0.1) / rolls
    booth.push(cushion(w, 0.62, 0.055, 0, 0, 0.8).rotateY(Math.PI).translate(-boothW / 2 + 0.05 + (i + 0.5) * w, fy + 0.8, hz - 0.17))
  }
  booth.push(new THREE.CylinderGeometry(0.05, 0.05, boothW - 0.06, 18).rotateZ(Math.PI / 2).translate(0, fy + 1.13, hz - 0.15))
  add('dive-booth', booth, vinyl)
  add('dive-booth-frame', [block(boothW, 0.32, 0.54, 0, fy + 0.16, bz - 0.02, 0.01), ...[-1, 1].map((s) => block(0.07, 1.14, 0.72, s * (boothW / 2 + 0.02), fy + 0.57, bz - 0.02, 0.014)), block(boothW, 1.16, 0.07, 0, fy + 0.58, hz - 0.08, 0.008)], darkWood)
  add('dive-booth-studs', Array.from({ length: 27 }, (_, i) => new THREE.SphereGeometry(0.009, 8, 6).translate(-boothW / 2 + 0.05 + (i * (boothW - 0.1)) / 26, fy + 0.33, bz - 0.352)), brass)
  kit.solid(0, bz, boothW, 0.66, 0, 0.44)
  kit.solid(0, hz - 0.12, boothW, 0.16, 0, 1.14)
  add('dive-table-top', turnUV(block(1.15, 0.045, 0.7, 0, fy + 0.738, tz, 0.01)), barWood)
  add('dive-table-legs', [-1, 1].flatMap((sx) => [-1, 1].map((s2) => block(0.065, 0.72, 0.065, sx * 0.5, fy + 0.36, tz + s2 * 0.28, 0.008))), darkWood)
  kit.solid(0, tz, 1.15, 0.7, 0.7, 0.76)
  add('booth-whiskey', [turned([[0, 0.006], [0.036, 0], [0.04, 0.012], [0.04, 0.15], [0.034, 0.17], [0.015, 0.195], [0.013, 0.24], [0.016, 0.242], [0.016, 0.262], [0, 0.264]], -0.06, tableTop, tz - 0.08, 22)], new THREE.MeshPhysicalMaterial({ name: 'booth-bottle', color: 0x7c3d0e, roughness: 0.06, clearcoat: 1, emissive: 0x3a1802, emissiveIntensity: 0.4 }))
  for (const [x, s, tn] of [[-0.86, 0.12, 0.6], [0.92, -0.1, 2.2]] as const) kit.place('woodstool', `dive-stool-${x < 0 ? 'l' : 'r'}`, [{ at: [x, fy, tz + s], turn: tn, scale: 1.05 }])
  add('booth-lamp', [rod([0, fy + 2.0, tz], [0, top, tz], 0.005, 6), turned([[0.03, 0.2], [0.045, 0.16], [0.06, 0.14], [0.2, 0.02], [0.215, 0], [0.216, -0.01]], 0, fy + 1.8, tz, 32)], new THREE.MeshStandardMaterial({ name: 'booth-enamel', color: 0x7a2419, roughness: 0.32, side: THREE.DoubleSide }))
  kit.place('worklamp', 'booth-lamp-model', [{ at: [0, top - 0.02, tz], scale: 1.02 }], { standIn: ['booth-lamp'], tweak: (m, part) => {
    if (part.endsWith('glass')) {
      m.emissive.copy(bulbTone)
      m.emissiveIntensity = 1.6
    }
  } })
  glow('booth-bulb', new THREE.SphereGeometry(0.035, 14, 10).translate(0, fy + 1.86, tz), new THREE.MeshStandardMaterial({ name: 'edison2', color: 0x000000, emissive: bulbTone, emissiveIntensity: 7 }))
  lights.push({ at: [0, fy + 1.8, tz], color: bulbTone, power: 3.4, aim: [0, -1, 0], cone: 0.12, reach: 5 }, { at: [0, fy + 2.05, tz], color: bulbTone, power: 0.7, reach: 3.6, soft: true })

  const drumX = 1.98
  const drumZ = hz - 0.42
  add('oil-drum', turned([[0, 0.86], [0.27, 0.86], [0.283, 0.88], [0.29, 0.87], [0.283, 0.6], [0.293, 0.585], [0.283, 0.57], [0.283, 0.31], [0.293, 0.295], [0.283, 0.28], [0.283, 0.02], [0.27, 0]], drumX, fy, drumZ, 32), iron)
  kit.place('oildrum', 'oil-drum-model', [{ at: [drumX, fy, drumZ], turn: 2.6 }], { standIn: ['oil-drum'] })
  kit.solid(drumX, drumZ, 0.54, 0.54, 0, 0.87)
  const helmet = new THREE.SphereGeometry(0.145, 28, 20, 0, Math.PI * 2, 0, Math.PI * 0.66).scale(0.92, 1.02, 1.08).translate(drumX, fy + 1.0, drumZ - 0.02)
  add('biker-helmet', [helmet, new THREE.TorusGeometry(0.124, 0.01, 8, 30).rotateX(Math.PI / 2).scale(0.92, 1, 1.08).translate(drumX, fy + 0.93, drumZ - 0.02)], new THREE.MeshPhysicalMaterial({ name: 'helmet', color: 0x121214, roughness: 0.18, clearcoat: 1, side: THREE.DoubleSide }))
  add('biker-visor', new THREE.CylinderGeometry(0.15, 0.15, 0.085, 28, 1, true, Math.PI - 0.95, 1.9).translate(drumX, fy + 1.0, drumZ - 0.03), new THREE.MeshPhysicalMaterial({ name: 'visor', color: 0x3a2a14, metalness: 0.8, roughness: 0.08, clearcoat: 1, side: THREE.DoubleSide }))
  // beer crates: slats, handles, bottles in the top one
  const crX = hx - 0.42
  const crZ = hz - 0.42
  const crates: THREE.BufferGeometry[] = []
  for (const [x, y, tn] of [[crX, 0, 0.05], [crX - 0.02, 0.29, -0.08], [crX - 0.52, 0, 0.12]] as const) {
    const c: THREE.BufferGeometry[] = [block(0.44, 0.015, 0.32, 0, 0.02, 0, 0.002)]
    for (const h of [0.06, 0.145, 0.23]) c.push(...[-1, 1].flatMap((s) => [block(0.45, 0.07, 0.014, 0, h, s * 0.16, 0.003), block(0.014, 0.07, 0.32, s * 0.22, h, 0, 0.003)]))
    for (const sx of [-1, 1]) for (const s2 of [-1, 1]) c.push(block(0.03, 0.27, 0.03, sx * 0.2, 0.14, s2 * 0.14, 0.003))
    crates.push(...c.map((x2) => x2.rotateY(tn).translate(x, fy + y, crZ)))
  }
  add('beer-crates', crates, oldWood)
  if (rich) add('crate-bottles', Array.from({ length: 12 }, (_, i) => turned([[0, 0], [0.029, 0], [0.03, 0.12], [0.013, 0.17], [0.012, 0.225], [0.015, 0.23], [0, 0.236]], crX - 0.02 + ((i % 4) - 1.5) * 0.1, fy + 0.32, crZ + (Math.floor(i / 4) - 1) * 0.09, 12)), new THREE.MeshPhysicalMaterial({ name: 'crate-bottle', color: 0x4a2408, roughness: 0.08, clearcoat: 1 }))
  kit.place('extinguisher', 'dive-extinguisher', [{ at: [-1.72, fy, hz - 0.3], turn: Math.PI, scale: 0.9 }])
  kit.place('crate', 'dive-crate', [{ at: [hx - 0.5, fy, 1.55], turn: 0.1, scale: 0.92 }], { tweak: (m) => m.color.setScalar(1.3) })
  kit.place('walllamp', 'wall-lamps', [{ at: [-hx + 0.012, fy + 2.2, -2.15], turn: Math.PI / 2 }, { at: [hx - 0.012, fy + 1.95, -2.5], turn: -Math.PI / 2 }, { at: [0, fy + 2.05, hz - 0.012], turn: Math.PI }], { together: true, fixed: true, tweak: (m, part) => {
    if (part.endsWith('glass')) {
      m.emissive.copy(bulbTone)
      m.emissiveIntensity = 2.2
      m.opacity = 0.9
    }
  } })
  lights.push(
    { at: [-hx + 0.32, fy + 2.2, -2.15], color: bulbTone, power: 1.0, reach: 4, soft: true }, { at: [hx - 0.32, fy + 1.95, -2.5], color: bulbTone, power: 1.0, reach: 4, soft: true }, { at: [0, fy + 2.1, hz - 0.32], color: bulbTone, power: 0.8, reach: 4, soft: true },
    // the table lamp's spill
    { at: [0, 1.25, 0], color: new THREE.Color(1, 0.7, 0.42), power: 8, aim: [0, -1, 0], cone: 0.12, reach: 8 },
  )
  kit.place('fan', 'ceiling-fan', [{ at: [-1.9, top - 0.21, 1.5], turn: 0.4, scale: 1 }], { fixed: true })
  kit.fixed('floor*', 'walls', 'wall-posts', 'panelling', 'cap-rail', 'ceiling*', 'bar-backboard', 'bar-mirror', 'bar-shelves', 'shelf-rails', 'bar-bottle*', 'string-*', 'sign-boards', 'dive-neon*', 'neon-pins', 'dart*', 'rock-poster', 'plate', 'cellar-window', 'window-bars', 'wall-guitar*', 'cue-*', 'tv-*')

  let signLight: THREE.PointLight | undefined
  let barBulb: THREE.PointLight | undefined
  if (rich) {
    // two live lights for what flickers; everything else is worked out beforehand
    signLight = new THREE.PointLight(RED, 0.8, 3.2, 2)
    signLight.name = 'dive-light-neon'
    signLight.position.set(bx, fy + 2.62, wallZ + 0.4)
    barBulb = new THREE.PointLight(bulbTone, 0.9, 2.4, 2)
    barBulb.name = 'dive-light-bar'
    barBulb.position.set(bx, fy + 1.9, cz + 0.1)
    g.add(signLight, barBulb)
    flowingNeon(jukeTubes.material as THREE.MeshStandardMaterial, motion, 'y')
  }
  kit.finish()
  if (q === 'low') return g
  const tendrilTex = (typeof document === 'undefined' ? null : smokeTendrilTexture())
  const plumeTex = (typeof document === 'undefined' ? null : smokePlumeTexture())
  const smokePlane = new THREE.PlaneGeometry(1, 1)

  type Wisp = {
    mesh: THREE.Mesh
    mat: THREE.MeshBasicMaterial
    kind: 'ribbon' | 'plume' | 'haze'
    ox: number
    oy: number
    oz: number
    phase: number
    speed: number
    life: number
    baseScale: number
    maxOpacity: number
    driftX: number
    driftZ: number
    spin: number
    spinSpeed: number
  }
  const wisps: Wisp[] = []
  const smokeGroup = new THREE.Group()
  smokeGroup.name = 'dive-smoke'
  smokeGroup.userData[SKIP_OVERRIDE] = true

  const ribbonCol = new THREE.Color(0xb8c8dc) // realistic cool bluish-silver laminar cigarette tip smoke
  const warmCol = new THREE.Color(0xdccab2)   // warm amber-tinted upper smoke catching tavern light

  // Layer A + B: Dual-stage rising cigarette smoke from both lit cigarettes
  const ribbonPerCig = detailed ? 6 : 3
  const plumePerCig = detailed ? 6 : 2
  for (const [ax, ay, az] of [ash1, ash2]) {
    // Stage 1: slender laminar twisting tendrils directly off the ember
    for (let i = 0; i < ribbonPerCig; i++) {
      const mat = new THREE.MeshBasicMaterial({
        name: 'cig-ribbon',
        color: ribbonCol.clone(),
        map: tendrilTex,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      })
      const mesh = new THREE.Mesh(smokePlane, mat)
      mesh.renderOrder = 3
      smokeGroup.add(mesh)
      wisps.push({
        mesh,
        mat,
        kind: 'ribbon',
        ox: ax + 0.04,
        oy: ay + 0.026,
        oz: az - 0.017,
        phase: i / ribbonPerCig + r() * 0.05,
        speed: 0.17 + r() * 0.05,
        life: 0.42 + r() * 0.14,
        baseScale: 0.036 + r() * 0.018,
        maxOpacity: 0.24 + r() * 0.08,
        driftX: (r() - 0.5) * 0.08,
        driftZ: (r() - 0.5) * 0.08,
        spin: (r() - 0.5) * 0.35,
        spinSpeed: (r() - 0.5) * 0.45,
      })
    }
    // Stage 2: turbulent curling billowing upper plumes dissolving into the room
    for (let i = 0; i < plumePerCig; i++) {
      const mat = new THREE.MeshBasicMaterial({
        name: 'cig-plume',
        color: warmCol.clone(),
        map: plumeTex,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
      })
      const mesh = new THREE.Mesh(smokePlane, mat)
      mesh.renderOrder = 3
      smokeGroup.add(mesh)
      wisps.push({
        mesh,
        mat,
        kind: 'plume',
        ox: ax + 0.04,
        oy: ay + 0.18,
        oz: az - 0.017,
        phase: i / plumePerCig + r() * 0.08,
        speed: 0.085 + r() * 0.035,
        life: 0.95 + r() * 0.38,
        baseScale: 0.12 + r() * 0.06,
        maxOpacity: 0.13 + r() * 0.05,
        driftX: (r() - 0.5) * 0.26,
        driftZ: (r() - 0.5) * 0.26,
        spin: r() * Math.PI * 2,
        spinSpeed: (r() > 0.5 ? 1 : -1) * (0.12 + r() * 0.18),
      })
    }
  }

  // Layer C: Slow-rolling smoky tavern haze layers inside the warm overhead pool-lamp cone + room-wide Dunst,
  // stacked from knee height up to a thick blanket of stale smoke under the ceiling.
  const lampHaze = detailed ? 4 : 2
  const hazeCount = lampHaze + (detailed ? 9 : 3)
  for (let i = 0; i < hazeCount; i++) {
    const roomWide = i >= lampHaze
    const ceiling = roomWide && (i - lampHaze) % 3 === 2
    const mat = new THREE.MeshBasicMaterial({
      name: roomWide ? 'room-dunst' : 'lamp-haze',
      color: ceiling ? 0xa89a86 : roomWide ? 0xc0ae94 : 0xe2c79f,
      map: plumeTex,
      transparent: true,
      opacity: roomWide ? 0.075 : 0.06,
      depthWrite: false,
      blending: THREE.NormalBlending,
    })
    const mesh = new THREE.Mesh(smokePlane, mat)
    mesh.renderOrder = 2
    smokeGroup.add(mesh)
    wisps.push({
      mesh,
      mat,
      kind: 'haze',
      // The ceiling blanket hangs round the room's edges, so the overhead cameras still see the cloth clearly.
      ox: ceiling ? Math.cos(i * 2.4) * (hx - 0.9) : roomWide ? (r() - 0.5) * (hx * 1.55) : (r() - 0.5) * (t.length * 0.78),
      oy: ceiling ? fy + ROOM_H - 0.8 + r() * 0.3 : roomWide ? 0.45 + r() * 1.6 : 0.38 + r() * 0.78,
      oz: ceiling ? Math.sin(i * 2.4) * (hz - 0.9) : roomWide ? (r() - 0.5) * (hz * 1.55) : (r() - 0.5) * (t.width * 0.78),
      phase: r() * Math.PI * 2,
      speed: roomWide ? 0.07 + r() * 0.06 : 0.11 + r() * 0.08,
      life: 1,
      baseScale: ceiling ? 2.6 + r() * 1.2 : roomWide ? 1.5 + r() * 1.1 : 0.8 + r() * 0.6,
      maxOpacity: ceiling ? 0.1 + r() * 0.04 : roomWide ? 0.075 + r() * 0.035 : 0.06 + r() * 0.03,
      driftX: roomWide ? 0.32 + r() * 0.25 : 0.18 + r() * 0.18,
      driftZ: roomWide ? 0.22 + r() * 0.2 : 0.12 + r() * 0.14,
      spin: r() * Math.PI * 2,
      spinSpeed: (r() > 0.5 ? 1 : -1) * (0.03 + r() * 0.05),
    })
  }
  g.add(smokeGroup)

  const rollQ = new THREE.Quaternion()
  const zAxis = new THREE.Vector3(0, 0, 1)

    const updateSmoke = (dt: number, cam?: THREE.Camera, strength = 1) => {
    const elapsed = motion.time += dt
    motion.strength = strength
    const barGlow = strength * (.18 * Math.sin(elapsed * .82) + .08 * Math.sin(elapsed * 2.1))
    signRed.emissiveIntensity = 3.2 + barGlow * 2
    signBlue.emissiveIntensity = 3.2 + .4 * strength * Math.sin(elapsed * .67 + 2.2)
    if (signLight) signLight.intensity = .8 + barGlow * .6
    // A tired old bulb on a loose fitting: a slow sag with the occasional brief dip.
    if (barBulb) {
      const dip = Math.max(0, Math.sin(elapsed * .37) * Math.sin(elapsed * 2.9 + 1.3) - .82) * 4.5
      barBulb.intensity = .9 * (1 + strength * (.06 * Math.sin(elapsed * 1.7) - .4 * dip))
    }
    emberMat.emissiveIntensity = 3.0 + strength * (Math.sin(elapsed * 2.1) * .75 + Math.sin(elapsed * 5.9) * .4)

    for (const w of wisps) {
      let localRoll = 0
      if (w.kind === 'ribbon') {
        const u = (elapsed * w.speed + w.phase) % 1
        // delicate double-frequency laminar vortex curl
        const curlX = Math.sin(u * 6.8 + w.phase * 14) * (0.008 + u * 0.042)
        const curlZ = Math.cos(u * 5.4 + w.phase * 11) * (0.008 + u * 0.036)
        w.mesh.position.set(w.ox + curlX + w.driftX * u, w.oy + u * w.life, w.oz + curlZ + w.driftZ * u)
        const sx = w.baseScale * (0.7 + u * 2.9)
        const sy = w.baseScale * (1.8 + u * 3.4)
        w.mesh.scale.set(sx, sy, 1)
        const fade = Math.sin(Math.min(1, u * 4.5) * (Math.PI / 2)) * Math.pow(1 - u, 1.35)
        w.mat.opacity = w.maxOpacity * fade
        w.mat.color.copy(ribbonCol).lerp(warmCol, Math.min(1, u * 1.15))
        localRoll = w.spin + u * w.spinSpeed
      } else if (w.kind === 'plume') {
        const u = (elapsed * w.speed + w.phase) % 1
        const curlX = Math.sin(u * 4.2 + w.phase * 10) * (0.025 + u * 0.11)
        const curlZ = Math.cos(u * 3.5 + w.phase * 8) * (0.025 + u * 0.095)
        w.mesh.position.set(w.ox + curlX + w.driftX * u, w.oy + u * w.life, w.oz + curlZ + w.driftZ * u)
        const s = w.baseScale * (0.85 + u * 3.8)
        w.mesh.scale.set(s * 1.15, s, 1)
        const fade = Math.sin(Math.min(1, u * 3.2) * (Math.PI / 2)) * Math.pow(1 - u, 1.5)
        w.mat.opacity = w.maxOpacity * fade
        localRoll = w.spin + elapsed * w.spinSpeed
      } else {
        const t2 = elapsed * w.speed + w.phase
        w.mesh.position.set(
          w.ox + Math.sin(t2) * w.driftX,
          w.oy + Math.sin(t2 * 0.65 + 1.3) * 0.06,
          w.oz + Math.cos(t2 * 0.8) * w.driftZ,
        )
        const s = w.baseScale * (0.94 + Math.sin(t2 * 0.55) * 0.08)
        w.mesh.scale.set(s * 1.45, s * 0.78, 1)
        w.mat.opacity = w.maxOpacity * (0.72 + 0.28 * Math.sin(t2 * 0.85))
        localRoll = w.spin + elapsed * w.spinSpeed
      }
      if (cam) {
        rollQ.setFromAxisAngle(zAxis, localRoll)
        w.mesh.quaternion.copy(cam.quaternion).multiply(rollQ)
      }
    }

  }
  updateSmoke(0.016)
  g.userData.update = updateSmoke

  return g
}
