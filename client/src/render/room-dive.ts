import { ROOM_GAP } from './room-space.ts'
import { flowingNeon, type RoomMotion } from './room-light.ts'
import { detailBatch } from './room-detail.ts'
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Table } from '../../../shared/sim/index.ts'
import type { Quality } from './quality.ts'
import { metreUV, type RoomDeps } from './room.ts'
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
const AMBER = new THREE.Color(0xe0822d)
const NEON_RED = new THREE.Color(0xd9221c)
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

/** High-res worn dark oak pub floorboards (albedo + matching bump map for realistic floor sheen). */
export function diveFloorTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(1024, 1024)
  const r = rand(666)
  g.fillStyle = '#140f0b'
  g.fillRect(0, 0, 1024, 1024)

  const planks = 12
  const ph = 1024 / planks
  for (let i = 0; i < planks; i++) {
    const shade = 20 + Math.floor(r() * 18)
    g.fillStyle = `rgb(${shade + 10}, ${shade + 2}, ${Math.max(5, shade - 5)})`
    g.fillRect(0, i * ph + 2, 1024, ph - 4)
    // rich wood grain streaks
    for (let s = 0; s < 32; s++) {
      const y = i * ph + 3 + r() * (ph - 6)
      g.fillStyle = r() > 0.48 ? 'rgba(0, 0, 0, 0.24)' : 'rgba(92, 66, 42, 0.16)'
      g.fillRect(0, y, 1024, 1 + r() * 2.5)
    }
    // subtle wood knot
    if (r() > 0.45) {
      const kx = 80 + r() * 860
      const ky = i * ph + 16 + r() * (ph - 32)
      const kg = g.createRadialGradient(kx, ky, 1, kx, ky, 14)
      kg.addColorStop(0, 'rgba(10, 6, 4, 0.55)')
      kg.addColorStop(0.6, 'rgba(32, 20, 12, 0.25)')
      kg.addColorStop(1, 'rgba(0, 0, 0, 0)')
      g.fillStyle = kg
      g.beginPath()
      g.ellipse(kx, ky, 16, 7, 0, 0, Math.PI * 2)
      g.fill()
    }
    // butt joint + two iron nail heads
    const jx = Math.floor(r() * 840) + 90
    g.fillStyle = '#060403'
    g.fillRect(jx, i * ph, 3, ph)
    g.fillStyle = '#090706'
    for (const ny of [i * ph + ph * 0.26, i * ph + ph * 0.74]) {
      g.beginPath()
      g.arc(jx - 10, ny, 2.6, 0, Math.PI * 2)
      g.arc(jx + 12, ny, 2.6, 0, Math.PI * 2)
      g.fill()
    }
    // plank seam bevel
    g.fillStyle = '#050403'
    g.fillRect(0, (i + 1) * ph - 2.5, 1024, 3)
  }

  // organic boot scuffs & dark patina
  for (let i = 0; i < 85; i++) {
    const x = r() * 1024
    const y = r() * 1024
    const rad = 24 + r() * 85
    const gr = g.createRadialGradient(x, y, 4, x, y, rad)
    gr.addColorStop(0, r() > 0.38 ? 'rgba(6, 4, 3, 0.34)' : 'rgba(62, 44, 28, 0.16)')
    gr.addColorStop(1, 'rgba(10, 8, 6, 0)')
    g.fillStyle = gr
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }

  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(3.5, 3.5)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Matching floor plank groove & grain bump map. */
function diveFloorBumpTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512)
  const r = rand(667)
  g.fillStyle = '#9a9a9a'
  g.fillRect(0, 0, 512, 512)
  const planks = 12
  const ph = 512 / planks
  for (let i = 0; i < planks; i++) {
    const v = 135 + Math.floor(r() * 32)
    g.fillStyle = `rgb(${v},${v},${v})`
    g.fillRect(0, i * ph + 2, 512, ph - 4)
    for (let s = 0; s < 16; s++) {
      g.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.12)'
      g.fillRect(0, i * ph + 2 + r() * (ph - 4), 512, 1.5)
    }
    g.fillStyle = '#181818'
    g.fillRect(0, (i + 1) * ph - 2, 512, 3)
  }
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(3.5, 3.5)
  return tex
}

/** Green carries rough oxidation. Blue carries the exposed metal beneath it. */
function ironWeathering(): THREE.CanvasTexture {
  const size = 128
  const [canvas, context] = makeCanvas(size, size)
  const pixels = context.createImageData(size, size)
  const noise = makeNoise2D(59)
  const grain = rand(81)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const oxide = Math.min(1, Math.max(0, (noise(x / 8, y / 8) - .29) * 2.4 + grain() * .16))
      const i = (y * size + x) * 4
      pixels.data.set([0, 94 + oxide * 145, 231 - oxide * 198, 255], i)
    }
  }
  context.putImageData(pixels, 0, 0)
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  return texture
}

/** High-res weathered, soot-stained rocker-bar brick wall (albedo). */
export function diveBrickTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(1024, 1024)
  const r = rand(777)
  // gritty recessed dark mortar
  g.fillStyle = '#161210'
  g.fillRect(0, 0, 1024, 1024)

  const rows = 20
  const cols = 10
  const bh = 1024 / rows
  const bw = 1024 / cols
  for (let row = 0; row < rows; row++) {
    const off = (row % 2) * (bw / 2)
    for (let col = -1; col <= cols; col++) {
      const x = col * bw + off
      const y = row * bh
      const v = 26 + Math.floor(r() * 28)
      const red = v + 22 + Math.floor(r() * 20)
      const grn = Math.max(9, v + Math.floor(r() * 9))
      const blu = Math.max(7, v - 8 + Math.floor(r() * 6))
      g.fillStyle = `rgb(${red}, ${grn}, ${blu})`
      g.fillRect(x + 3, y + 3, bw - 6, bh - 6)

      // inner bevel highlight & shadow for 3D brick face depth
      g.fillStyle = 'rgba(255, 220, 190, 0.06)'
      g.fillRect(x + 3, y + 3, bw - 6, 3)
      g.fillStyle = 'rgba(0, 0, 0, 0.28)'
      g.fillRect(x + 3, y + bh - 6, bw - 6, 3)

      // subtle surface pitting / soot / efflorescence
      if (r() > 0.45) {
        g.fillStyle = r() > 0.35 ? 'rgba(0, 0, 0, 0.28)' : 'rgba(135, 118, 98, 0.13)'
        g.fillRect(x + 4 + r() * (bw * 0.45), y + 4, bw * (0.25 + r() * 0.25), bh - 8)
      }
    }
  }

  // atmospheric soot patina & vertical damp streaks
  for (let i = 0; i < 90; i++) {
    const x = r() * 1024
    const y = r() * 1024
    const rad = 36 + r() * 120
    const gr = g.createRadialGradient(x, y, 4, x, y, rad)
    gr.addColorStop(0, 'rgba(6, 4, 3, 0.42)')
    gr.addColorStop(1, 'rgba(6, 4, 3, 0)')
    g.fillStyle = gr
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }

  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(3.5, 1.8)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Matching deep-mortar brick bump map so bar & neon lights sculpt every brick edge. */
function diveBrickBumpTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512)
  const r = rand(778)
  g.fillStyle = '#181818'
  g.fillRect(0, 0, 512, 512)
  const rows = 20
  const cols = 10
  const bh = 512 / rows
  const bw = 512 / cols
  for (let row = 0; row < rows; row++) {
    const off = (row % 2) * (bw / 2)
    for (let col = -1; col <= cols; col++) {
      const x = col * bw + off
      const y = row * bh
      const v = 165 + Math.floor(r() * 58)
      g.fillStyle = `rgb(${v},${v},${v})`
      g.fillRect(x + 2, y + 2, bw - 4, bh - 4)
      // subtle rough face texture
      for (let k = 0; k < 5; k++) {
        g.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.18)'
        g.fillRect(x + 2 + r() * (bw - 8), y + 2 + r() * (bh - 6), 4 + r() * 6, 3 + r() * 4)
      }
    }
  }
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(3.5, 1.8)
  return tex
}

/** Warm backlit barnwood & smoked-mirror backbar panel with shelf uplight glow. */
function diveBackbarTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 256)
  const r = rand(888)
  g.fillStyle = '#0d0907'
  g.fillRect(0, 0, 512, 256)
  for (let x = 0; x < 512; x += 32) {
    const v = 16 + Math.floor(r() * 11)
    g.fillStyle = `rgb(${v + 8}, ${v + 2}, ${v - 3})`
    g.fillRect(x + 1, 0, 30, 256)
  }
  // warm amber bottle uplight pools behind all 3 shelves
  for (const y of [195, 132, 70]) {
    const gr = g.createLinearGradient(0, y - 38, 0, y + 16)
    gr.addColorStop(0, 'rgba(224, 130, 45, 0)')
    gr.addColorStop(0.6, 'rgba(224, 130, 45, 0.34)')
    gr.addColorStop(1, 'rgba(0, 0, 0, 0)')
    g.fillStyle = gr
    g.fillRect(14, y - 38, 484, 54)
  }
  const vig = g.createRadialGradient(256, 128, 120, 256, 128, 300)
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)')
  vig.addColorStop(1, 'rgba(0, 0, 0, 0.74)')
  g.fillStyle = vig
  g.fillRect(0, 0, 512, 256)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Realistic worn dive-bar whiskey/bourbon bottle label texture. */
function diveBottleLabelTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(128, 64)
  g.fillStyle = '#d4c29a'
  g.fillRect(0, 0, 128, 64)
  g.strokeStyle = '#3a2b1c'
  g.lineWidth = 2
  g.strokeRect(4, 4, 120, 56)
  g.fillStyle = '#18120e'
  g.fillRect(10, 10, 108, 16)
  g.fillStyle = '#8e2018'
  g.fillRect(16, 33, 96, 8)
  g.fillStyle = '#2d2219'
  g.fillRect(26, 47, 76, 4)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** High-res weathered rock/metal gig posters & stamped license plates collage (1024×512). */
function divePosterTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(1024, 512)
  const r = rand(911)
  g.clearRect(0, 0, 1024, 512)

  const posters = [
    { x: 32, y: 30, w: 220, h: 305, rot: -0.05, bg: '#1b1613', accent: '#a8261c', text: '#dfd0ad', title: 'IRON SKULL', sub: 'LIVE FRIDAY' },
    { x: 288, y: 46, w: 205, h: 278, rot: 0.04, bg: '#262017', accent: '#c87e22', text: '#e5d8bc', title: 'HIGHWAY 66', sub: 'MIDNIGHT SET' },
    { x: 526, y: 24, w: 232, h: 312, rot: -0.03, bg: '#15191c', accent: '#8e2220', text: '#d0cbc0', title: 'RUSTY NAILS', sub: 'LOUD & RAW' },
    { x: 786, y: 58, w: 196, h: 264, rot: 0.05, bg: '#231914', accent: '#b83820', text: '#d8cbb0', title: 'BLACK V8', sub: 'NO COVER' },
  ]
  for (const p of posters) {
    g.save()
    g.translate(p.x + p.w / 2, p.y + p.h / 2)
    g.rotate(p.rot)
    // drop shadow
    g.fillStyle = 'rgba(0, 0, 0, 0.55)'
    g.fillRect(-p.w / 2 + 6, -p.h / 2 + 8, p.w, p.h)
    // poster paper
    g.fillStyle = p.bg
    g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h)
    g.strokeStyle = 'rgba(228, 210, 175, 0.28)'
    g.lineWidth = 3
    g.strokeRect(-p.w / 2 + 10, -p.h / 2 + 10, p.w - 20, p.h - 20)
    // headline bar
    g.fillStyle = p.accent
    g.fillRect(-p.w / 2 + 20, -p.h / 2 + 26, p.w - 40, 44)
    g.font = 'bold 22px Impact, Georgia, sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillStyle = p.text
    g.fillText(p.title, 0, -p.h / 2 + 49)
    // emblem (star/lightning circle)
    g.strokeStyle = p.accent
    g.lineWidth = 4
    g.beginPath()
    g.arc(0, 16, 46, 0, Math.PI * 2)
    g.stroke()
    g.fillStyle = p.text
    g.beginPath()
    g.moveTo(0, -18)
    g.lineTo(14, 10)
    g.lineTo(3, 10)
    g.lineTo(12, 46)
    g.lineTo(-14, 14)
    g.lineTo(-3, 14)
    g.closePath()
    g.fill()
    // bottom gig date text
    g.font = 'bold 16px monospace'
    g.fillStyle = p.text
    g.fillText(p.sub, 0, p.h / 2 - 42)
    // masking tape corners
    g.fillStyle = 'rgba(218, 202, 162, 0.55)'
    g.fillRect(-p.w / 2 - 6, -p.h / 2 - 4, 28, 12)
    g.fillRect(p.w / 2 - 22, -p.h / 2 - 4, 28, 12)
    // aged paper grime
    g.fillStyle = 'rgba(0, 0, 0, 0.26)'
    g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h)
    g.restore()
  }

  // two battered stamped metal license plates underneath
  for (const [lx, ly, col, code] of [[118, 386, '#75501c', 'RT-66'], [580, 392, '#243a4d', 'V8-ROCK']] as const) {
    g.save()
    g.translate(lx + 92, ly + 44)
    g.rotate((r() - 0.5) * 0.08)
    g.fillStyle = col
    g.fillRect(-92, -44, 184, 88)
    g.strokeStyle = '#181410'
    g.lineWidth = 6
    g.strokeRect(-86, -38, 172, 76)
    g.font = 'bold 34px monospace'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillStyle = '#ddd2b2'
    g.fillText(code, 0, 4)
    g.restore()
  }

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** High-res 512×512 bristle dartboard with numbered outer ring & wire spider. */
function dartboardTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512)
  g.fillStyle = '#0d0b09'
  g.fillRect(0, 0, 512, 512)
  const cx = 256
  const cy = 256
  const nums = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]
  for (let i = 0; i < 20; i++) {
    const a0 = (i / 20) * Math.PI * 2 - Math.PI / 2 - Math.PI / 20
    const a1 = ((i + 1) / 20) * Math.PI * 2 - Math.PI / 2 - Math.PI / 20
    const even = i % 2 === 0
    g.beginPath()
    g.moveTo(cx, cy)
    g.arc(cx, cy, 192, a0, a1)
    g.closePath()
    g.fillStyle = even ? '#141210' : '#cbb68e'
    g.fill()
    // double ring
    g.beginPath()
    g.arc(cx, cy, 192, a0, a1)
    g.arc(cx, cy, 174, a1, a0, true)
    g.closePath()
    g.fillStyle = even ? '#8c1b16' : '#1b5228'
    g.fill()
    // triple ring
    g.beginPath()
    g.arc(cx, cy, 122, a0, a1)
    g.arc(cx, cy, 106, a1, a0, true)
    g.closePath()
    g.fillStyle = even ? '#8c1b16' : '#1b5228'
    g.fill()
    // number on outer ring
    const am = (a0 + a1) / 2
    g.font = 'bold 20px sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillStyle = '#cfc8b8'
    g.fillText(String(nums[i]!), cx + Math.cos(am) * 222, cy + Math.sin(am) * 222)
  }
  // outer bull & inner bull
  g.beginPath()
  g.arc(cx, cy, 24, 0, Math.PI * 2)
  g.fillStyle = '#1b5228'
  g.fill()
  g.beginPath()
  g.arc(cx, cy, 11, 0, Math.PI * 2)
  g.fillStyle = '#8c1b16'
  g.fill()
  // metallic spider wires
  g.strokeStyle = 'rgba(205, 200, 190, 0.5)'
  g.lineWidth = 2
  for (const rad of [24, 106, 122, 174, 192, 238]) {
    g.beginPath()
    g.arc(cx, cy, rad, 0, Math.PI * 2)
    g.stroke()
  }
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2 - Math.PI / 2 - Math.PI / 20
    g.beginPath()
    g.moveTo(cx + Math.cos(a) * 24, cy + Math.sin(a) * 24)
    g.lineTo(cx + Math.cos(a) * 192, cy + Math.sin(a) * 192)
    g.stroke()
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** High-res glowing multi-tube vintage dive-bar neon sign texture. */
function diveSignTexture(label: string, primary = '#ff4a3d', border = '#e67c28'): THREE.CanvasTexture {
  const [c, g] = makeCanvas(1024, 320)
  g.fillStyle = '#070404'
  g.fillRect(0, 0, 1024, 320)

  const halo = g.createRadialGradient(512, 160, 30, 512, 160, 440)
  halo.addColorStop(0, 'rgba(225, 42, 28, 0.42)')
  halo.addColorStop(0.55, 'rgba(180, 32, 18, 0.14)')
  halo.addColorStop(1, 'rgba(7, 4, 4, 0)')
  g.fillStyle = halo
  g.fillRect(0, 0, 1024, 320)

  // outer amber tube + inner red tube
  g.shadowColor = border
  g.shadowBlur = 18
  g.strokeStyle = border
  g.lineWidth = 8
  g.strokeRect(24, 24, 976, 272)

  g.shadowColor = primary
  g.shadowBlur = 22
  g.strokeStyle = primary
  g.lineWidth = 6
  g.strokeRect(46, 46, 932, 228)

  // double-pass neon tube lettering (glowing rim + hot white-pink core)
  g.font = 'bold 126px Georgia, serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.shadowColor = primary
  g.shadowBlur = 32
  g.fillStyle = primary
  g.fillText(label, 512, 166)
  g.shadowBlur = 10
  g.fillStyle = '#ffd2c8'
  g.fillText(label, 512, 166)
  g.shadowBlur = 0

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Classic warm amber/ruby glowing Wurlitzer jukebox front panel texture. */
function jukeboxFrontTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 768)
  g.fillStyle = '#18100b'
  g.fillRect(0, 0, 512, 768)
  // glowing arch bubble-tube pilasters
  const arch = g.createLinearGradient(0, 36, 0, 690)
  arch.addColorStop(0, '#ff9d36')
  arch.addColorStop(0.45, '#db321e')
  arch.addColorStop(0.75, '#ff8e24')
  arch.addColorStop(1, '#c8261a')
  g.shadowColor = '#ff6a1f'
  g.shadowBlur = 24
  g.strokeStyle = arch
  g.lineWidth = 28
  g.beginPath()
  g.arc(256, 240, 192, Math.PI, 0)
  g.lineTo(448, 690)
  g.moveTo(64, 240)
  g.lineTo(64, 690)
  g.stroke()
  g.shadowBlur = 0

  // illuminated song title selector window
  g.fillStyle = '#2f2416'
  g.fillRect(108, 144, 296, 174)
  g.strokeStyle = '#9c8662'
  g.lineWidth = 4
  g.strokeRect(108, 144, 296, 174)
  g.fillStyle = '#e0cca0'
  for (let y = 160; y < 306; y += 18) {
    g.fillRect(120, y, 128, 9)
    g.fillRect(264, y, 128, 9)
  }
  // chrome speaker grille bars
  g.fillStyle = '#100c09'
  g.fillRect(108, 356, 296, 304)
  g.fillStyle = '#786754'
  for (let y = 372; y < 652; y += 20) g.fillRect(118, y, 276, 7)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Retro illuminated rocker-pub arcade cabinet screen & marquee texture. */
function diveArcadeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const [c, g] = makeCanvas(256, 384)
  g.fillStyle = '#0c0810'
  g.fillRect(0, 0, 256, 384)
  // glowing neon marquee header
  const marq = g.createLinearGradient(0, 12, 256, 68)
  marq.addColorStop(0, '#c81e1a')
  marq.addColorStop(0.5, '#f08a24')
  marq.addColorStop(1, '#c81e1a')
  g.fillStyle = marq
  g.fillRect(14, 14, 228, 56)
  g.font = 'bold 28px Impact, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = '#fff2d0'
  g.fillText('METAL PINBALL', 128, 43)
  // glowing CRT retro screen
  const crt = g.createRadialGradient(128, 178, 14, 128, 178, 108)
  crt.addColorStop(0, '#2b4d68')
  crt.addColorStop(0.6, '#141f32')
  crt.addColorStop(1, '#080b12')
  g.fillStyle = crt
  g.fillRect(24, 92, 208, 170)
  // retro vector grid & score bars
  g.strokeStyle = 'rgba(0, 224, 255, 0.35)'
  g.lineWidth = 1.5
  for (let y = 108; y < 254; y += 22) {
    g.beginPath()
    g.moveTo(28, y)
    g.lineTo(228, y)
    g.stroke()
  }
  g.fillStyle = '#ff6428'
  g.fillRect(46, 110, 164, 14)
  g.fillStyle = '#ffd24c'
  g.beginPath()
  g.arc(128, 188, 18, 0, Math.PI * 2)
  g.fill()
  // coin door below
  g.strokeStyle = '#5a5248'
  g.lineWidth = 3
  g.strokeRect(72, 286, 112, 76)
  g.fillStyle = '#d93220'
  g.fillRect(92, 304, 24, 16)
  g.fillRect(140, 304, 24, 16)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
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

/** Soft circular bokeh dot texture for golden dust motes floating in the pool-lamp beam. */
/** Half-empty pint glass of amber beer with white foam head. */
function pintGlassParts(x: number, y: number, z: number): { glass: THREE.BufferGeometry; beer: THREE.BufferGeometry; foam: THREE.BufferGeometry } {
  const glass = new THREE.CylinderGeometry(0.038, 0.028, 0.145, 14, 1, true).translate(x, y + 0.073, z)
  const beer = new THREE.CylinderGeometry(0.035, 0.027, 0.095, 12).translate(x, y + 0.05, z)
  const foam = new THREE.CylinderGeometry(0.036, 0.035, 0.018, 12).translate(x, y + 0.106, z)
  return { glass, beer, foam }
}

export function buildDiveRoom(t: Table, q: Quality, deps: RoomDeps): THREE.Group {
  const g = new THREE.Group()
  g.name = 'room'
  const fy = tableDims(t).floor
  const hx = t.length / 2 + ROOM_GAP.x
  const hz = t.width / 2 + ROOM_GAP.z
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
    metreUV(new THREE.BoxGeometry(w, h, d).translate(x, y, z))
  const add = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, shadow = { cast: false, receive: true }) => {
    const m = new THREE.Mesh(geo, mat)
    m.name = name
    m.castShadow = shadow.cast
    m.receiveShadow = shadow.receive
    g.add(m)
    return m
  }

  const wood = deps.surface('wood', q, 0.9)
  const brickMap = diveBrickTexture()
  const brickBump = diveBrickBumpTexture()
  const floorMap = diveFloorTexture()
  const floorBump = diveFloorBumpTexture()

  const oldWoodMat = new THREE.MeshStandardMaterial({ name: 'dive-wood', color: 0x382418, map: wood.map, roughness: 0.72 })
  const scarredWoodMat = new THREE.MeshPhysicalMaterial({ name: 'dive-counter', color: 0x482f1e, map: wood.map, roughness: 0.44, clearcoat: 0.32, clearcoatRoughness: 0.42 })
  const detailed = q === 'high' || q === 'ultra'
  const corrosion = detailed ? ironWeathering() : null
  const rustIronMat = new THREE.MeshStandardMaterial({
    name: 'dive-iron', color: 0x3c2b21, metalness: corrosion ? 1 : .47, roughness: corrosion ? 1 : .76,
    roughnessMap: corrosion, metalnessMap: corrosion,
  })
  const agedBrassMat = new THREE.MeshPhysicalMaterial({ name: 'dive-brass', color: 0x9c783c, metalness: 0.9, roughness: 0.34, clearcoat: 0.25 })
  const oldChromeMat = new THREE.MeshPhysicalMaterial({ name: 'dive-chrome', color: 0x98948e, metalness: 0.9, roughness: 0.26 })
  const crackedVinylMat = new THREE.MeshPhysicalMaterial({ name: 'dive-vinyl', color: 0x381515, roughness: 0.44, clearcoat: 0.3, clearcoatRoughness: 0.46 })
  const pintGlassMat = new THREE.MeshPhysicalMaterial({ name: 'pint-glass', color: 0xd4d0c4, transparent: true, opacity: 0.34, roughness: 0.1, clearcoat: 0.85, depthWrite: false, side: THREE.DoubleSide })

  // --- 1. High-res PBR scuffed & varnish-worn timber floor ---------------------------------------------------
  add(
    'floor',
    new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(-Math.PI / 2).translate(0, fy, 0),
    new THREE.MeshStandardMaterial({
      name: 'dive-floor',
      color: 0xffffff,
      map: floorMap,
      bumpMap: floorBump,
      bumpScale: 0.018,
      roughness: 0.68,
      metalness: 0.04,
    }),
    { cast: false, receive: false },
  )
  const d = tableDims(t)
  add(
    'floor-shadow',
    new THREE.PlaneGeometry(t.length + 2 * d.rail + 1.0, t.width + 2 * d.rail + 0.8).rotateX(-Math.PI / 2).translate(0, fy + 0.002, 0),
    new THREE.MeshBasicMaterial({
      name: 'floor-shadow',
      color: 0x030202,
      alphaMap: deps.softRect?.() ?? null,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    { cast: false, receive: false },
  )

  // --- 2. High-res PBR soot-stained brick walls, timber ceiling, rafters & rusted HVAC duct -----------------
  const yc = fy + ROOM_H / 2
  const wallsGeo = mergeGeometries([
    new THREE.PlaneGeometry(2 * hx, ROOM_H).translate(0, yc, -hz),
    new THREE.PlaneGeometry(2 * hx, ROOM_H).rotateY(Math.PI).translate(0, yc, hz),
    new THREE.PlaneGeometry(2 * hz, ROOM_H).rotateY(Math.PI / 2).translate(-hx, yc, 0),
    new THREE.PlaneGeometry(2 * hz, ROOM_H).rotateY(-Math.PI / 2).translate(hx, yc, 0),
  ])!
  add(
    'walls',
    wallsGeo,
    new THREE.MeshStandardMaterial({
      name: 'dive-brick',
      color: 0xffffff,
      map: brickMap,
      bumpMap: brickBump,
      bumpScale: 0.032,
      roughness: 0.9,
    }),
  )
  add(
    'ceiling',
    new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(Math.PI / 2).translate(0, fy + ROOM_H, 0),
    new THREE.MeshStandardMaterial({ name: 'dive-ceiling', color: 0x120d0a, map: wood.map, roughness: 0.94 }),
  )

  // battered lower timber wainscot + scuffed rail cap
  const ph = 0.96
  const pd = 0.03
  add(
    'panelling',
    mergeGeometries([
      box(2 * hx, ph, pd, 0, fy + ph / 2, -hz + pd / 2),
      box(2 * hx, ph, pd, 0, fy + ph / 2, hz - pd / 2),
      box(pd, ph, 2 * hz, -hx + pd / 2, fy + ph / 2, 0),
      box(pd, ph, 2 * hz, hx - pd / 2, fy + ph / 2, 0),
    ])!,
    oldWoodMat,
  )
  add(
    'cap-rail',
    mergeGeometries([
      box(2 * hx, 0.04, 0.055, 0, fy + ph + 0.02, -hz + 0.028),
      box(2 * hx, 0.04, 0.055, 0, fy + ph + 0.02, hz - 0.028),
      box(0.055, 0.04, 2 * hz, -hx + 0.028, fy + ph + 0.02, 0),
      box(0.055, 0.04, 2 * hz, hx - 0.028, fy + ph + 0.02, 0),
    ])!,
    scarredWoodMat,
  )

  // heavy dark roof rafters + corner timber posts
  const beams: THREE.BufferGeometry[] = [
    box(2 * hx, 0.16, 0.16, 0, fy + ROOM_H - 0.08, -hz * 0.52),
    box(2 * hx, 0.16, 0.16, 0, fy + ROOM_H - 0.08, hz * 0.52),
    box(0.16, 0.16, 2 * hz, -hx * 0.48, fy + ROOM_H - 0.08, 0),
    box(0.16, 0.16, 2 * hz, hx * 0.48, fy + ROOM_H - 0.08, 0),
    box(0.14, ROOM_H, 0.14, -hx + 0.07, yc, -hz + 0.07),
    box(0.14, ROOM_H, 0.14, hx - 0.07, yc, -hz + 0.07),
    box(0.14, ROOM_H, 0.14, -hx + 0.07, yc, hz - 0.07),
    box(0.14, ROOM_H, 0.14, hx - 0.07, yc, hz - 0.07),
  ]
  add('beams', mergeGeometries(beams)!, new THREE.MeshStandardMaterial({ name: 'rafter', color: 0x1c130e, roughness: 0.88 }))

  // exposed galvanized HVAC ventilation duct with seam rings along the ceiling (-z side)
  add(
    'hvac-duct',
    mergeGeometries([
      new THREE.CylinderGeometry(0.14, 0.14, 2 * hx - 0.5, 14).rotateZ(Math.PI / 2).translate(0, fy + ROOM_H - 0.22, -hz + 0.42),
      new THREE.CylinderGeometry(0.155, 0.155, 0.035, 14).rotateZ(Math.PI / 2).translate(-1.4, fy + ROOM_H - 0.22, -hz + 0.42),
      new THREE.CylinderGeometry(0.155, 0.155, 0.035, 14).rotateZ(Math.PI / 2).translate(0, fy + ROOM_H - 0.22, -hz + 0.42),
      new THREE.CylinderGeometry(0.155, 0.155, 0.035, 14).rotateZ(Math.PI / 2).translate(1.4, fy + ROOM_H - 0.22, -hz + 0.42),
    ])!,
    rustIronMat,
  )

  // --- 3. Gritty Rocker Dive Bar (-z wall): scarred oak, corrugated metal, brass rail & 3-tap draft tower ----
  const barLen = Math.min(4.0, 2 * hx - 1.5)
  const bx = 0
  const wallZ = -hz
  const cz = wallZ + 1.32
  const counterH = 1.07

  add('bar-body', box(barLen, counterH - 0.06, 0.56, bx, fy + (counterH - 0.06) / 2, cz), oldWoodMat)
  add('bar-counter', box(barLen + 0.14, 0.06, 0.7, bx, fy + counterH - 0.03, cz + 0.03), scarredWoodMat)

  // corrugated metal front sheeting
  const ironBar: THREE.BufferGeometry[] = []
  const corrCount = q === 'low' ? 18 : 34
  for (let i = 0; i < corrCount; i++) {
    const rx = bx - (barLen - 0.14) / 2 + ((barLen - 0.14) * i) / (corrCount - 1)
    ironBar.push(new THREE.CylinderGeometry(0.011, 0.011, counterH - 0.14, 6).translate(rx, fy + (counterH - 0.06) / 2, cz + 0.285))
  }
  add('bar-corrugated', mergeGeometries(ironBar)!, rustIronMat)

  // polished aged-brass footrail + 4 floor/bar mounting brackets
  const footRailGeos: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.022, 0.022, barLen + 0.04, 12).rotateZ(Math.PI / 2).translate(bx, fy + 0.2, cz + 0.35),
  ]
  for (let i = 0; i < 4; i++) {
    const fx = bx - barLen * 0.42 + (barLen * 0.84 * i) / 3
    footRailGeos.push(
      new THREE.CylinderGeometry(0.01, 0.01, 0.2, 8).translate(fx, fy + 0.1, cz + 0.35),
      new THREE.CylinderGeometry(0.01, 0.01, 0.1, 8).rotateX(Math.PI / 2).translate(fx, fy + 0.2, cz + 0.31),
    )
  }
  add('bar-footrail', mergeGeometries(footRailGeos)!, agedBrassMat)

  // detailed 3-tap brass/chrome beer draft tower with drip tray & coloured wooden tap handles
  const tapX = bx - 0.15
  const tapZ = cz - 0.12
  add(
    'beer-taps',
    mergeGeometries([
      // stainless drip tray recessed on counter
      box(0.32, 0.012, 0.16, tapX, fy + counterH + 0.006, tapZ + 0.09),
      // twin columns + bridge
      new THREE.CylinderGeometry(0.036, 0.044, 0.32, 12).translate(tapX - 0.08, fy + counterH + 0.16, tapZ),
      new THREE.CylinderGeometry(0.036, 0.044, 0.32, 12).translate(tapX + 0.08, fy + counterH + 0.16, tapZ),
      box(0.26, 0.064, 0.068, tapX, fy + counterH + 0.31, tapZ),
      // 3 spouts
      ...[-0.08, 0, 0.08].map((dx) => new THREE.CylinderGeometry(0.008, 0.006, 0.055, 8).rotateX(0.3).translate(tapX + dx, fy + counterH + 0.28, tapZ + 0.05)),
    ])!,
    oldChromeMat,
  )
  if (q !== 'low') {
    const top = fy + counterH
    const coasters = Array.from({ length: detailed ? 9 : 5 }, (_, i) => ({
      x: bx + .48 + i * .115, y: top + .003, z: cz + .22 + Math.sin(i * 2.4) * .075,
      turn: i * .7, color: [0x864434, 0x494945, 0xc3a783][i % 3]!,
    }))
    detailBatch(g, 'bar-coasters', new THREE.CylinderGeometry(.047, .047, .004, 10),
      new THREE.MeshStandardMaterial({ roughness: .88 }), coasters)
    const bowlX = bx + .91
    const bowlZ = cz + .075
    add('bar-peanut-bowl', new THREE.LatheGeometry([[0, .003], [.054, .003], [.076, .031], [.078, .041], [.069, .042], [.045, .012], [0, .012]]
      .map(([u, v]) => new THREE.Vector2(u!, v!)), 12).translate(bowlX, top, bowlZ),
    new THREE.MeshStandardMaterial({ color: 0x653323, roughness: .52 }))
    detailBatch(g, 'bar-peanuts', new THREE.SphereGeometry(.012, 6, 4), new THREE.MeshStandardMaterial({ roughness: .88 }),
      Array.from({ length: detailed ? 24 : 12 }, (_, i) => {
        const radius = Math.sqrt((i + .5) / (detailed ? 24 : 12)) * .055
        return { x: bowlX + Math.cos(i * 2.4) * radius, y: top + .029 + (i % 3) * .003,
          z: bowlZ + Math.sin(i * 2.4) * radius, turn: i, scale: [1, .53, 1.55] as const,
          color: i % 3 === 0 ? 0x9f682c : 0xbc8e50 }
      }))
    if (detailed) {
      detailBatch(g, 'bar-crown-caps', new THREE.CylinderGeometry(.012, .015, .006, 12),
        new THREE.MeshStandardMaterial({ metalness: .52, roughness: .41 }),
        Array.from({ length: 10 }, (_, i) => ({
          x: bx - .93 + Math.sin(i * 2.4) * .19, y: top + .004, z: cz + .22 + Math.cos(i * 2.4) * .08,
          color: [0xb89154, 0x762d23, 0x475840][i % 3]!,
        })))
      detailBatch(g, 'bar-drip-grate', new THREE.BoxGeometry(.012, .003, .127),
        new THREE.MeshStandardMaterial({ color: 0x777976, metalness: .82, roughness: .38 }),
        Array.from({ length: 11 }, (_, i) => ({ x: tapX + (i - 5) * .026, y: top + .013, z: tapZ + .09 })))
    }
  }
  // 3 distinct wooden tap pull handles (amber, crimson, dark oak)
  add(
    'bar-tap-handles',
    mergeGeometries([
      new THREE.CylinderGeometry(0.015, 0.009, 0.13, 10).rotateX(-0.22).translate(tapX - 0.08, fy + counterH + 0.39, tapZ + 0.025),
      new THREE.CylinderGeometry(0.016, 0.009, 0.15, 10).rotateX(-0.22).translate(tapX, fy + counterH + 0.4, tapZ + 0.025),
      new THREE.CylinderGeometry(0.015, 0.009, 0.13, 10).rotateX(-0.22).translate(tapX + 0.08, fy + counterH + 0.39, tapZ + 0.025),
    ])!,
    new THREE.MeshPhysicalMaterial({ name: 'tap-wood', color: 0x7c2016, roughness: 0.28, clearcoat: 0.8 }),
  )

  // half-full pint glasses of amber beer, shot glasses, bar towel & tip jar
  const p1 = pintGlassParts(bx - 1.12, fy + counterH, cz + 0.16)
  const p2 = pintGlassParts(bx + 0.72, fy + counterH, cz + 0.14)
  const p3 = pintGlassParts(bx + 0.94, fy + counterH, cz + 0.19)
  const pTable = pintGlassParts(-0.28, fy + 0.753, hz - 0.48 - 0.78 + 0.08)
  add('bar-beer', mergeGeometries([p1.beer, p2.beer, p3.beer, pTable.beer])!, new THREE.MeshPhysicalMaterial({ name: 'beer', color: 0xa6580e, roughness: 0.1, clearcoat: 0.9 }))
  add('bar-foam', mergeGeometries([p1.foam, p2.foam, p3.foam, pTable.foam])!, new THREE.MeshStandardMaterial({ name: 'foam', color: 0xe2d6be, roughness: 0.92 }))
  add(
    'bar-pints',
    mergeGeometries([
      p1.glass,
      p2.glass,
      p3.glass,
      pTable.glass,
      new THREE.CylinderGeometry(0.02, 0.016, 0.055, 10, 1, true).translate(bx + 0.36, fy + counterH + 0.028, cz + 0.16),
      new THREE.CylinderGeometry(0.02, 0.016, 0.055, 10, 1, true).translate(bx + 0.44, fy + counterH + 0.028, cz + 0.19),
    ])!,
    pintGlassMat,
    { cast: false, receive: false },
  )
  add('bar-towel', box(0.24, 0.014, 0.16, bx - 0.82, fy + counterH + 0.007, cz + 0.06), new THREE.MeshStandardMaterial({ name: 'bar-towel', color: 0x9c9280, roughness: 0.96 }))
  add('tip-jar', new THREE.CylinderGeometry(0.048, 0.048, 0.12, 12).translate(bx + 0.18, fy + counterH + 0.06, cz - 0.08), pintGlassMat, { cast: false, receive: false })

  // battered metal ashtrays with resting lit cigarettes (one on the bar, one on the corner booth table)
  const ash1: [number, number, number] = [bx - 0.56, fy + counterH, cz + 0.17]
  const ash2: [number, number, number] = [0.28, fy + 0.753, hz - 0.48 - 0.78 - 0.06]
  const ashtrayGeos: THREE.BufferGeometry[] = []
  const cigPaperGeos: THREE.BufferGeometry[] = []
  const cigFilterGeos: THREE.BufferGeometry[] = []
  const emberGeos: THREE.BufferGeometry[] = []
  for (const [ax, ay, az] of [ash1, ash2]) {
    ashtrayGeos.push(
      new THREE.CylinderGeometry(0.058, 0.048, 0.018, 16).translate(ax, ay + 0.009, az),
      new THREE.TorusGeometry(0.055, 0.006, 6, 18).rotateX(Math.PI / 2).translate(ax, ay + 0.018, az),
    )
    cigFilterGeos.push(new THREE.CylinderGeometry(0.004, 0.004, 0.024, 6).rotateZ(Math.PI / 2 - 0.14).rotateY(0.35).translate(ax - 0.025, ay + 0.024, az + 0.006))
    cigPaperGeos.push(new THREE.CylinderGeometry(0.004, 0.004, 0.056, 6).rotateZ(Math.PI / 2 - 0.14).rotateY(0.35).translate(ax + 0.012, ay + 0.02, az - 0.007))
    emberGeos.push(new THREE.SphereGeometry(0.0048, 6, 6).translate(ax + 0.04, ay + 0.018, az - 0.017))
  }
  add('ashtrays', mergeGeometries(ashtrayGeos)!, oldChromeMat)
  add('cig-filters', mergeGeometries(cigFilterGeos)!, new THREE.MeshStandardMaterial({ name: 'cig-filter', color: 0xb87638, roughness: 0.85 }))
  add('cig-paper', mergeGeometries(cigPaperGeos)!, new THREE.MeshStandardMaterial({ name: 'cig-paper', color: 0xe2ded4, roughness: 0.9 }))
  const emberMat = new THREE.MeshStandardMaterial({ name: 'cig-ember', color: 0x300804, emissive: new THREE.Color(0xff4a12), emissiveIntensity: 3.6 })
  add('cig-embers', mergeGeometries(emberGeos)!, emberMat, { cast: false, receive: false })

  // backbar dark timber panel + smoked antique mirror + wooden shelves + brass shelf rails
  const backTex = diveBackbarTexture()
  add(
    'dive-backbar',
    new THREE.PlaneGeometry(barLen + 0.2, 1.45).translate(bx, fy + 1.05 + 0.725, wallZ + 0.035),
    new THREE.MeshStandardMaterial({ name: 'dive-backbar', color: 0x2b2019, map: backTex, emissive: 0xffffff, emissiveMap: backTex, emissiveIntensity: 0.75, roughness: 0.8 }),
    { cast: false, receive: false },
  )
  // smoked antique mirror strips behind the middle & upper bottle rows
  add(
    'bar-mirror',
    new THREE.PlaneGeometry(barLen - 0.28, 0.92).translate(bx, fy + 1.62, wallZ + 0.042),
    new THREE.MeshPhysicalMaterial({ name: 'dive-mirror', color: 0x221b14, metalness: 0.82, roughness: 0.16, clearcoat: 0.9 }),
    { cast: false, receive: false },
  )
  add('bar-shelves', mergeGeometries(SHELVES.map((h) => box(barLen - 0.12, 0.028, 0.22, bx, fy + h, wallZ + 0.14)))!, oldWoodMat)
  add(
    'shelf-rails',
    mergeGeometries(SHELVES.map((h) => new THREE.CylinderGeometry(0.005, 0.005, barLen - 0.18, 6).rotateZ(Math.PI / 2).translate(bx, fy + h + 0.045, wallZ + 0.235)))!,
    agedBrassMat,
  )

  // glowing red/amber "COLD BEER" multi-tube neon sign above the backbar + hanging chains
  const motion: RoomMotion = { time: 0, strength: 1 }
  const signTex = diveSignTexture('COLD BEER', '#ff3b2e', '#e88228')
  const barSign = add(
    'dive-neon-sign',
    new THREE.PlaneGeometry(1.44, 0.46).translate(bx, fy + 2.48, wallZ + 0.06),
    new THREE.MeshStandardMaterial({ name: 'dive-sign', color: 0x100808, map: signTex, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 1.55, roughness: 0.3 }),
    { cast: false, receive: false },
  )
  add(
    'sign-chains',
    mergeGeometries([
      new THREE.CylinderGeometry(0.004, 0.004, ROOM_H - 2.71, 5).translate(bx - 0.58, fy + 2.71 + (ROOM_H - 2.71) / 2, wallZ + 0.06),
      new THREE.CylinderGeometry(0.004, 0.004, ROOM_H - 2.71, 5).translate(bx + 0.58, fy + 2.71 + (ROOM_H - 2.71) / 2, wallZ + 0.06),
    ])!,
    rustIronMat,
  )

  // realistic dive-bar bottles (amber whiskey, green gin/beer, dark rum + yellowed labels + metallic caps)
  const r = rand(404)
  const perShelf = q === 'low' ? 10 : 18
  const segs = q === 'low' ? 7 : 10
  const bottleGeo = new THREE.LatheGeometry(
    [[0, 0], [1, 0], [1, 0.58], [0.8, 0.68], [0.32, 0.8], [0.3, 0.97], [0.35, 1], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y)),
    segs,
  )
  const labelGeo = new THREE.CylinderGeometry(1.02, 1.02, 0.32, segs, 1, true, -Math.PI * 0.4, Math.PI * 0.8).translate(0, 0.33, 0)
  const capGeo = new THREE.CylinderGeometry(0.32, 0.34, 0.14, segs).translate(0, 0.93, 0)
  const count = 3 * perShelf
  const bottles = new THREE.InstancedMesh(bottleGeo, new THREE.MeshPhysicalMaterial({ name: 'dive-bottle', color: 0xffffff, roughness: 0.08, clearcoat: 0.92, emissive: 0x2c1406, emissiveIntensity: 0.08 }), count)
  const labels = new THREE.InstancedMesh(labelGeo, new THREE.MeshStandardMaterial({ name: 'dive-label', color: 0xffffff, map: diveBottleLabelTexture(), roughness: 0.8 }), count)
  const caps = new THREE.InstancedMesh(capGeo, new THREE.MeshStandardMaterial({ name: 'dive-cap', color: 0xffffff, metalness: 0.82, roughness: 0.32 }), count)
  const mtx = new THREE.Matrix4()
  const glassTones = [0x4c2408, 0x18341a, 0x5c300c, 0x28140c, 0x242a2e, 0x6c3c12]
  const capTints = [0xa88a4e, 0x8e2018, 0x242220, 0xa29d92]
  let n = 0
  for (const h of SHELVES) {
    for (let i = 0; i < perShelf; i++) {
      const x = bx - (barLen - 0.4) / 2 + ((barLen - 0.4) * (i + 0.1 + r() * 0.76)) / perShelf
      const tall = 0.22 + r() * 0.11
      const rad = 0.027 + r() * 0.012
      mtx.makeScale(rad, tall, rad).setPosition(x, fy + h + 0.014, wallZ + 0.12 + r() * 0.08)
      bottles.setMatrixAt(n, mtx)
      bottles.setColorAt(n, new THREE.Color(glassTones[Math.floor(r() * glassTones.length)]!))
      labels.setMatrixAt(n, mtx)
      labels.setColorAt(n, new THREE.Color(0xecdec0))
      caps.setMatrixAt(n, mtx)
      caps.setColorAt(n, new THREE.Color(capTints[Math.floor(r() * capTints.length)]!))
      n++
    }
  }
  g.add(bottles, labels, caps)

  // industrial wireframe-caged amber Edison bulbs hanging over the bar
  const bulbCages: THREE.BufferGeometry[] = []
  const bulbCores: THREE.BufferGeometry[] = []
  const bulbWireRings: THREE.BufferGeometry[] = []
  for (let i = 0; i < 3; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / 3
    const y = fy + 2.24
    bulbCages.push(
      new THREE.CylinderGeometry(0.003, 0.003, ROOM_H - 2.34, 4).translate(x, y + 0.1 + (ROOM_H - 2.34) / 2, cz),
      new THREE.ConeGeometry(0.115, 0.09, 14, 1, true).translate(x, y + 0.06, cz),
    )
    bulbWireRings.push(
      new THREE.TorusGeometry(0.058, 0.003, 5, 14).rotateX(Math.PI / 2).translate(x, y - 0.01, cz),
      new THREE.TorusGeometry(0.042, 0.003, 5, 14).rotateX(Math.PI / 2).translate(x, y - 0.055, cz),
    )
    bulbCores.push(new THREE.SphereGeometry(0.026, 8, 8).translate(x, y - 0.012, cz))
  }
  add('bar-pendant-shades', mergeGeometries(bulbCages)!, rustIronMat)
  add('bar-pendant-cages', mergeGeometries(bulbWireRings)!, agedBrassMat)
  add('bar-pendant-bulbs', mergeGeometries(bulbCores)!, new THREE.MeshStandardMaterial({ name: 'edison', color: 0x000000, emissive: AMBER, emissiveIntensity: 6.2 }), { cast: false, receive: false })

  // beat-up oxblood diner/pub barstools with brass footrests
  const stoolLegs: THREE.BufferGeometry[] = []
  const stoolRings: THREE.BufferGeometry[] = []
  const stoolTops: THREE.BufferGeometry[] = []
  for (let i = 0; i < 4; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / 4 + (r() - 0.5) * 0.14
    const z = cz + 0.7 + (r() - 0.5) * 0.08
    stoolTops.push(new THREE.CylinderGeometry(0.185, 0.175, 0.08, 18).translate(x, fy + 0.76, z))
    stoolLegs.push(
      new THREE.CylinderGeometry(0.018, 0.024, 0.73, 8).translate(x, fy + 0.365, z),
      new THREE.CylinderGeometry(0.19, 0.21, 0.022, 16).translate(x, fy + 0.011, z),
    )
    stoolRings.push(new THREE.TorusGeometry(0.16, 0.009, 6, 18).rotateX(Math.PI / 2).translate(x, fy + 0.25, z))
  }
  add('stool-bases', mergeGeometries(stoolLegs)!, oldChromeMat)
  add('stool-rings', mergeGeometries(stoolRings)!, agedBrassMat)
  add('stool-seats', mergeGeometries(stoolTops)!, crackedVinylMat)

  // --- 4. Rocker Wall (+x): Bristle Dartboard, Chalkboard, Rock Posters, 2nd Neon & Barred Window ------------
  const dartZ = -0.85
  const dartY = fy + 1.72
  add('dart-cabinet', box(0.08, 0.72, 0.72, hx - 0.04, dartY, dartZ), oldWoodMat)
  add(
    'dartboard',
    new THREE.CylinderGeometry(0.245, 0.245, 0.04, 28).rotateZ(Math.PI / 2).translate(hx - 0.085, dartY, dartZ),
    new THREE.MeshStandardMaterial({ name: 'dartboard', color: 0xffffff, map: dartboardTexture(), roughness: 0.9 }),
  )
  // 3 brass-barrel darts stuck in the dartboard with cross-fin flights
  const dartBarrels: THREE.BufferGeometry[] = []
  const dartFlights: THREE.BufferGeometry[] = []
  for (const [dy, dz, pitch] of [[0.115, 0.008, 0.14], [0.15, -0.02, 0.18], [0.06, -0.09, 0.1]] as const) {
    dartBarrels.push(new THREE.CylinderGeometry(0.0042, 0.003, 0.11, 8).rotateZ(Math.PI / 2 + pitch).translate(hx - 0.15, dartY + dy, dartZ + dz))
    dartFlights.push(
      box(0.036, 0.036, 0.003, hx - 0.205, dartY + dy + 0.008, dartZ + dz),
      box(0.036, 0.003, 0.036, hx - 0.205, dartY + dy + 0.008, dartZ + dz),
    )
  }
  add('dart-barrels', mergeGeometries(dartBarrels)!, agedBrassMat)
  add('dart-flights', mergeGeometries(dartFlights)!, new THREE.MeshStandardMaterial({ name: 'dart-flight', color: 0x9c1e18, roughness: 0.58 }))
  add('dart-chalkboard', box(0.03, 0.56, 0.38, hx - 0.02, dartY - 0.02, dartZ - 0.6), new THREE.MeshStandardMaterial({ name: 'slate', color: 0x161b18, roughness: 0.95 }))
  add(
    'wall-conduit',
    mergeGeometries([
      new THREE.CylinderGeometry(0.014, 0.014, ROOM_H - 0.2, 8).translate(hx - 0.025, yc, -hz + 0.42),
      box(0.09, 0.34, 0.24, hx - 0.045, fy + 1.55, -hz + 0.42),
    ])!,
    rustIronMat,
  )

  // gig posters & battered license plates collage on the brick wall
  add(
    'rock-posters',
    new THREE.PlaneGeometry(1.96, 0.98).rotateY(-Math.PI / 2).translate(hx - 0.018, fy + 1.62, 0.85),
    new THREE.MeshStandardMaterial({ name: 'posters', color: 0xffffff, map: divePosterTexture(), transparent: true, roughness: 0.84 }),
  )

  // second vintage neon sign ("ROCK & ROLL") over the gig posters on the +x wall
  const rockSignTex = diveSignTexture('ROCK & ROLL', '#ff8c28', '#d9281e')
  const rockSign = add(
    'dive-neon-rock',
    new THREE.PlaneGeometry(1.18, 0.36).rotateY(-Math.PI / 2).translate(hx - 0.04, fy + 2.38, -0.82),
    new THREE.MeshStandardMaterial({ name: 'dive-rock-sign', color: 0x100808, map: rockSignTex, emissive: 0xffffff, emissiveMap: rockSignTex, emissiveIntensity: 1.25, roughness: 0.3 }),
    { cast: false, receive: false },
  )

  // barred high cellar window bleeding dim sodium-orange streetlight
  const winY = fy + 2.48
  add(
    'cellar-window',
    new THREE.PlaneGeometry(1.6, 0.58).rotateY(-Math.PI / 2).translate(hx - 0.025, winY, 0.85),
    new THREE.MeshStandardMaterial({ name: 'sodium-win', color: 0x140c06, emissive: SODIUM, emissiveIntensity: 0.62, roughness: 0.35 }),
    { cast: false, receive: false },
  )
  const bars: THREE.BufferGeometry[] = [
    box(0.05, 0.04, 1.66, hx - 0.04, winY + 0.29, 0.85),
    box(0.05, 0.04, 1.66, hx - 0.04, winY - 0.29, 0.85),
  ]
  for (let i = -3; i <= 3; i++) bars.push(box(0.02, 0.58, 0.02, hx - 0.045, winY, 0.85 + i * 0.22))
  add('window-bars', mergeGeometries(bars)!, rustIronMat)

  // --- 5. Wurlitzer Jukebox, Marshall Guitar Amp Stack & Wall Cue Rack (-x wall) -----------------------------
  const jx = -hx + 0.36
  add('jukebox-body', box(0.62, 1.5, 0.86, jx, fy + 0.75, -0.55), oldWoodMat)
  // 3D arched chrome trim framing the jukebox front
  add(
    'jukebox-trim',
    mergeGeometries([
      box(0.03, 1.46, 0.035, jx + 0.31, fy + 0.74, -0.55 - 0.41),
      box(0.03, 1.46, 0.035, jx + 0.31, fy + 0.74, -0.55 + 0.41),
      box(0.03, 0.04, 0.86, jx + 0.31, fy + 1.48, -0.55),
    ])!,
    oldChromeMat,
  )
  const jukeTex = jukeboxFrontTexture()
  const jukebox = add(
    'jukebox-front',
    new THREE.PlaneGeometry(0.78, 1.4).rotateY(Math.PI / 2).translate(jx + 0.315, fy + 0.75, -0.55),
    new THREE.MeshStandardMaterial({ name: 'jukebox', color: 0x261a12, map: jukeTex, emissive: 0xffffff, emissiveMap: jukeTex, emissiveIntensity: 1.05, roughness: 0.32 }),
    { cast: false, receive: false },
  )

  // Marshall-style stacked rock guitar amp cabinet with gold control panel, knobs & glowing red power LED
  add(
    'guitar-amp',
    mergeGeometries([
      box(0.42, 0.78, 0.74, -hx + 0.28, fy + 0.39, 0.65),
      box(0.32, 0.28, 0.68, -hx + 0.26, fy + 0.92, 0.65),
    ])!,
    new THREE.MeshStandardMaterial({ name: 'tolex', color: 0x141312, roughness: 0.84 }),
  )
  add('amp-grille', box(0.02, 0.7, 0.66, -hx + 0.495, fy + 0.39, 0.65), new THREE.MeshStandardMaterial({ name: 'grille', color: 0x28231b, roughness: 0.94 }))
  if (q === 'high' || q === 'ultra') {
    const cable = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-hx + .505, fy + .62, .83),
      new THREE.Vector3(-hx + .54, fy + .28, 1.0),
      new THREE.Vector3(-hx + .68, fy + .019, 1.08),
      new THREE.Vector3(-hx + .94, fy + .011, .96),
      new THREE.Vector3(-hx + .82, fy + .011, .71),
      new THREE.Vector3(-hx + .63, fy + .012, .78),
      new THREE.Vector3(-hx + .77, fy + .013, 1.06),
    ])
    add('amp-cable', new THREE.TubeGeometry(cable, 28, .008, 5, false),
      new THREE.MeshStandardMaterial({ color: 0x0d0c0b, roughness: .91 }))
  }

  // brushed gold head control plate + 6 knobs + red glowing power indicator
  const ampGold: THREE.BufferGeometry[] = [
    box(0.012, 0.095, 0.6, -hx + 0.424, fy + 0.855, 0.65),
  ]
  for (let i = 0; i < 6; i++) {
    ampGold.push(new THREE.CylinderGeometry(0.011, 0.012, 0.016, 8).rotateZ(Math.PI / 2).translate(-hx + 0.434, fy + 0.855, 0.45 + i * 0.068))
  }
  add('amp-panel', mergeGeometries(ampGold)!, agedBrassMat)
  add(
    'amp-led',
    new THREE.BoxGeometry(0.01, 0.016, 0.016).translate(-hx + 0.432, fy + 0.855, 0.88),
    new THREE.MeshStandardMaterial({ name: 'amp-led', color: 0x200000, emissive: 0xff1e14, emissiveIntensity: 5 }),
    { cast: false, receive: false },
  )

  // wall-mounted wooden cue rack with 4 house cues
  const rackZ = 1.65
  const cues: THREE.BufferGeometry[] = [
    box(0.06, 0.05, 0.56, -hx + 0.04, fy + 0.42, rackZ),
    box(0.06, 0.05, 0.56, -hx + 0.04, fy + 1.56, rackZ),
  ]
  for (let i = 0; i < 4; i++) {
    cues.push(new THREE.CylinderGeometry(0.007, 0.015, 1.44, 8).translate(-hx + 0.055, fy + 1.14, rackZ - 0.18 + i * 0.12))
  }
  add('cue-rack', mergeGeometries(cues)!, scarredWoodMat)

  // --- 6. Tufted Oxblood Biker Booth, Scarred Pub Table, Beer Crates & Metal Oil Drum (+z wall) --------------
  const boothW = Math.min(2.6, hx * 1.1)
  const bz = hz - 0.48
  add(
    'dive-booth',
    mergeGeometries([
      box(boothW, 0.44, 0.62, 0, fy + 0.22, bz),
      box(boothW, 0.64, 0.16, 0, fy + 0.72, hz - 0.11),
      box(0.16, 0.62, 0.66, -boothW / 2 - 0.08, fy + 0.48, bz),
      box(0.16, 0.62, 0.66, boothW / 2 + 0.08, fy + 0.48, bz),
    ])!,
    crackedVinylMat,
  )
  const tz = bz - 0.78
  add('dive-table-top', box(1.15, 0.045, 0.68, 0, fy + 0.73, tz), scarredWoodMat)
  add(
    'dive-table-legs',
    mergeGeometries([
      box(0.06, 0.72, 0.06, -0.46, fy + 0.36, tz - 0.24),
      box(0.06, 0.72, 0.06, 0.46, fy + 0.36, tz - 0.24),
      box(0.06, 0.72, 0.06, -0.46, fy + 0.36, tz + 0.24),
      box(0.06, 0.72, 0.06, 0.46, fy + 0.36, tz + 0.24),
    ])!,
    rustIronMat,
  )

  // rusted metal oil drum, matte-black biker helmet, stacked beer crates, steel kegs, wall guitar & retro arcade
  const drumX = -hx + 0.48
  const drumZ = hz - 0.5
  add(
    'oil-drum',
    mergeGeometries([
      new THREE.CylinderGeometry(0.28, 0.28, 0.88, 18).translate(drumX, fy + 0.44, drumZ),
      new THREE.TorusGeometry(0.285, 0.014, 6, 18).rotateX(Math.PI / 2).translate(drumX, fy + 0.3, drumZ),
      new THREE.TorusGeometry(0.285, 0.014, 6, 18).rotateX(Math.PI / 2).translate(drumX, fy + 0.6, drumZ),
    ])!,
    new THREE.MeshStandardMaterial({ name: 'drum', color: 0x321c15, metalness: 0.62, roughness: 0.66 }),
  )
  // matte-black biker helmet resting on top of the oil drum with smoked visor
  add(
    'biker-helmet',
    new THREE.SphereGeometry(0.14, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.68).translate(drumX + 0.03, fy + 0.98, drumZ - 0.02),
    new THREE.MeshPhysicalMaterial({ name: 'helmet', color: 0x161618, roughness: 0.26, clearcoat: 0.7 }),
  )
  add(
    'biker-visor',
    new THREE.CylinderGeometry(0.145, 0.145, 0.07, 16, 1, true, -0.7, 1.4).translate(drumX + 0.03, fy + 0.99, drumZ - 0.02),
    new THREE.MeshPhysicalMaterial({ name: 'visor', color: 0x0a0d12, metalness: 0.7, roughness: 0.1, clearcoat: 1 }),
  )
  add(
    'beer-crates',
    mergeGeometries([
      box(0.42, 0.3, 0.32, hx - 0.46, fy + 0.15, hz - 0.44),
      box(0.42, 0.3, 0.32, hx - 0.44, fy + 0.45, hz - 0.46),
    ])!,
    oldWoodMat,
  )

  // Stacked brushed-steel beer kegs beside the bar (-z / +x corner)
  const kegX = bx + barLen / 2 + 0.56
  const kegZ = wallZ + 0.52
  add(
    'beer-kegs',
    mergeGeometries([
      new THREE.CylinderGeometry(0.19, 0.19, 0.54, 18).translate(kegX, fy + 0.27, kegZ),
      new THREE.TorusGeometry(0.194, 0.012, 6, 18).rotateX(Math.PI / 2).translate(kegX, fy + 0.14, kegZ),
      new THREE.TorusGeometry(0.194, 0.012, 6, 18).rotateX(Math.PI / 2).translate(kegX, fy + 0.4, kegZ),
      new THREE.CylinderGeometry(0.19, 0.19, 0.54, 18).translate(kegX + 0.42, fy + 0.27, kegZ + 0.06),
      new THREE.CylinderGeometry(0.19, 0.19, 0.54, 18).translate(kegX + 0.21, fy + 0.81, kegZ + 0.02),
    ])!,
    oldChromeMat,
  )

  // Wall-mounted vintage sunburst electric guitar above the Marshall amp (-x wall)
  const gx = -hx + 0.06
  const gy = fy + 1.88
  const gz = 0.65
  add(
    'wall-guitar-body',
    mergeGeometries([
      new THREE.CylinderGeometry(0.17, 0.17, 0.04, 18).rotateZ(Math.PI / 2).translate(gx, gy - 0.08, gz - 0.16),
      new THREE.CylinderGeometry(0.13, 0.13, 0.04, 16).rotateZ(Math.PI / 2).translate(gx, gy + 0.06, gz - 0.04),
    ])!,
    new THREE.MeshPhysicalMaterial({ name: 'guitar-sunburst', color: 0x7c2210, roughness: 0.22, clearcoat: 0.92 }),
  )
  add(
    'wall-guitar-neck',
    mergeGeometries([
      box(0.028, 0.055, 0.62, gx + 0.01, gy + 0.24, gz + 0.26).rotateX(-0.42),
    ])!,
    scarredWoodMat,
  )
  add(
    'wall-guitar-chrome',
    mergeGeometries([
      box(0.015, 0.032, 0.075, gx + 0.026, gy - 0.04, gz - 0.14),
      box(0.015, 0.032, 0.075, gx + 0.026, gy + 0.02, gz - 0.08),
    ])!,
    oldChromeMat,
  )

  // Glowing retro rocker-pub arcade / pinball cabinet (-x wall near +z corner)
  const arcX = -hx + 0.42
  const arcZ = hz - 1.48
  add(
    'dive-arcade-body',
    mergeGeometries([
      box(0.66, 1.62, 0.68, arcX, fy + 0.81, arcZ),
      box(0.24, 0.12, 0.66, arcX + 0.36, fy + 0.92, arcZ), // control deck
    ])!,
    new THREE.MeshStandardMaterial({ name: 'arcade-cab', color: 0x161214, roughness: 0.68 }),
  )
  const arcTex = diveArcadeTexture()
  add(
    'dive-arcade-screen',
    new THREE.PlaneGeometry(0.6, 1.42).rotateY(Math.PI / 2).translate(arcX + 0.335, fy + 0.86, arcZ),
    new THREE.MeshStandardMaterial({ name: 'arcade-crt', color: 0x222026, map: arcTex, emissive: 0xffffff, emissiveMap: arcTex, emissiveIntensity: 1.05, roughness: 0.28 }),
    { cast: false, receive: false },
  )

  // Vintage whiskey bottle on the biker booth pub table (+z)
  add(
    'booth-whiskey',
    bottleGeo.clone().scale(0.036, 0.27, 0.036).translate(0.1, fy + 0.753, tz + 0.12),
    new THREE.MeshPhysicalMaterial({ name: 'booth-bottle', color: 0x5c2c0a, roughness: 0.08, clearcoat: 0.92 }),
  )

  // --- 7. Moody Dive-Bar Practical Lights & Brick-Wall Neon Washes -------------------------------------------
  const washTex = deps.wash()
  add(
    'wash-red',
    new THREE.PlaneGeometry(2.4, 1.5).translate(bx, fy + 2.38, wallZ + 0.025),
    new THREE.MeshBasicMaterial({ name: 'wash-red', color: NEON_RED.clone().multiplyScalar(0.22), map: washTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    { cast: false, receive: false },
  )
  add(
    'wash-juke',
    new THREE.PlaneGeometry(1.9, 1.9).rotateY(Math.PI / 2).translate(-hx + 0.025, fy + 1.15, -0.55),
    new THREE.MeshBasicMaterial({ name: 'wash-juke', color: AMBER.clone().multiplyScalar(0.17), map: washTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    { cast: false, receive: false },
  )
  add(
    'wash-rock',
    new THREE.PlaneGeometry(1.9, 1.3).rotateY(-Math.PI / 2).translate(hx - 0.022, fy + 2.32, -0.82),
    new THREE.MeshBasicMaterial({ name: 'wash-rock', color: AMBER.clone().multiplyScalar(0.15), map: washTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    { cast: false, receive: false },
  )

  let signLight: THREE.PointLight | undefined
  let barBulb: THREE.PointLight | undefined
  if (q !== 'low') {
    const barLamp = new THREE.PointLight(AMBER, 1.55, 6.4, 2)
    barLamp.name = 'dive-light-bar'
    barLamp.position.set(0, fy + 2.05, wallZ + 1.2)
    barBulb = barLamp
    g.add(barLamp)

    const neonRed = new THREE.PointLight(NEON_RED, 1.15, 5.2, 2)
    neonRed.name = 'dive-light-neon'
    neonRed.position.set(0, fy + 2.45, wallZ + 0.48)
    signLight = neonRed
    g.add(neonRed)

    const jukeLight = new THREE.PointLight(AMBER, 1.0, 5.0, 2)
    jukeLight.name = 'dive-light-juke'
    jukeLight.position.set(-hx + 0.95, fy + 1.25, -0.55)
    g.add(jukeLight)

    const windowBleed = new THREE.PointLight(SODIUM, .75, 5.0, 2)
    windowBleed.name = 'dive-light-window'
    windowBleed.position.set(hx - 0.5, fy + 2.35, 0.4)
    g.add(windowBleed)
  }

  if (q !== 'low') {
    flowingNeon(jukebox.material as THREE.MeshStandardMaterial, motion, 'y')
  }
  // Local cigarette smoke. The shared table light owns the beam and suspended dust.
  if (q === 'low') return g
  const tendrilTex = smokeTendrilTexture()
  const plumeTex = smokePlumeTexture()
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

  const tapSign = barSign.material as THREE.MeshStandardMaterial
  const gigSign = rockSign.material as THREE.MeshStandardMaterial
  const updateSmoke = (dt: number, cam?: THREE.Camera, strength = 1) => {
    const elapsed = motion.time += dt
    motion.strength = strength
    const barGlow = strength * (.18 * Math.sin(elapsed * .82) + .08 * Math.sin(elapsed * 2.1))
    tapSign.emissiveIntensity = 1.55 + barGlow
    gigSign.emissiveIntensity = 1.25 + .16 * strength * Math.sin(elapsed * .67 + 2.2)
    if (signLight) signLight.intensity = 1.15 + barGlow * .45
    // A tired old bulb on a loose fitting: a slow sag with the occasional brief dip.
    if (barBulb) {
      const dip = Math.max(0, Math.sin(elapsed * .37) * Math.sin(elapsed * 2.9 + 1.3) - .82) * 4.5
      barBulb.intensity = 1.55 * (1 + strength * (.06 * Math.sin(elapsed * 1.7) - .4 * dip))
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
