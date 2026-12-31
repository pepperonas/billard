import { discoColor, discoDrop, discoPulse, flowingNeon, NEON_BLADE_U, type RoomMotion } from './room-light.ts'
import { detailBatch } from './room-detail.ts'
import { SKIP_OVERRIDE } from './post.ts'
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Table } from '../../../shared/sim/index.ts'
import type { Quality } from './quality.ts'
import type { RoomDeps } from './room.ts'
import { bottles, clearGlass, glasses, marble, painted } from './room-parts.ts'
import { block, cornice, cushion, hang, join, metric, rod, roomKit, stepped, tube, turned, type Wall } from './room-kit.ts'
import { neonPins, neonShape, neonText } from './neon.ts'
import { tableDims } from './table-geom.ts'

/**
 * Photorealistic GTA 6 / Miami Vice Luxury VIP Nightclub:
 * - Honed dark basalt/terrazzo floor with subtle mineral grain and brushed-brass inlay framing the table
 * - Venetian-plaster charcoal-plum walls & stepped coffered ceiling with recessed indirect magenta/cyan/warm coves
 * - Panoramic Brickell / Ocean Drive night skyline window (+x) with layered high-rises & shimmering bay reflections
 * - Nero Marquina veined marble & fluted walnut-and-brass VIP bar (-z) with smoked ribbed glass/backlit onyx backbar,
 *   realistic glass liquor bottles (labels + metallic neck foils), crystal cocktail glasses with liquid & coasters,
 *   smoked-glass brass pendants, and upholstered leather barstools
 * - Modern club DJ console (-x) with twin decks, mixer, PA speaker stacks & architectural LED light-blade wall
 * - Channel-tufted velvet VIP lounge (+z) with marble cocktail table, champagne bucket & brass Art Deco wall cove
 * - Lush multi-frond indoor palms in honed stone & brass planters.
 */

const ROOM_H = 3.4
const PINK = new THREE.Color(0xe8287c)
const CYAN = new THREE.Color(0x00d8e8)
const WARM = new THREE.Color(0xffb56b)
const AMBER = new THREE.Color(0xff8e3c)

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

/** Modern architectural slatted acoustic & vertical LED light-blade wall behind the DJ booth. */
export function miamiEqTexture(): THREE.CanvasTexture {
  // Drawn in a 512 × 256 space at twice the resolution, so the thick tubes stay crisp up close.
  const [c, g] = makeCanvas(1024, 512)
  g.scale(2, 2)
  g.fillStyle = '#09080f'
  g.fillRect(0, 0, 512, 256)

  // dark charcoal vertical acoustic slats
  for (let x = 0; x < 512; x += 12) {
    g.fillStyle = '#15121d'
    g.fillRect(x + 2, 0, 8, 256)
  }

  // recessed vertical architectural LED light blades with soft halos
  const blades = [
    { h: 170, col: '0, 216, 232' },
    { h: 210, col: '232, 40, 124' },
    { h: 150, col: '255, 184, 108' },
    { h: 224, col: '232, 40, 124' },
    { h: 150, col: '255, 184, 108' },
    { h: 210, col: '0, 216, 232' },
    { h: 170, col: '232, 40, 124' },
  ]
  for (const [lane, b] of blades.entries()) {
    const x = (NEON_BLADE_U.first + lane * NEON_BLADE_U.spacing) * 512
    const top = (256 - b.h) / 2
    // Wide soft bloom of light the tube throws onto the slats
    const halo = g.createLinearGradient(x - 46, 0, x + 46, 0)
    halo.addColorStop(0, `rgba(${b.col}, 0)`)
    halo.addColorStop(0.35, `rgba(${b.col}, 0.1)`)
    halo.addColorStop(0.5, `rgba(${b.col}, 0.26)`)
    halo.addColorStop(0.65, `rgba(${b.col}, 0.1)`)
    halo.addColorStop(1, `rgba(${b.col}, 0)`)
    g.fillStyle = halo
    g.beginPath()
    g.roundRect(x - 46, top - 14, 92, b.h + 28, 40)
    g.fill()

    // Dark recessed aluminium channel behind the glass tube, with end caps
    g.fillStyle = 'rgba(5, 4, 10, 0.9)'
    g.beginPath()
    g.roundRect(x - 16, top - 5, 32, b.h + 10, 14)
    g.fill()
    g.fillStyle = 'rgba(70, 66, 80, 0.85)'
    g.fillRect(x - 13, top - 5, 26, 4)
    g.fillRect(x - 13, top + b.h + 1, 26, 4)

    // Thick frosted glass tube: dim rim, bright body, hot core line
    const tube = g.createLinearGradient(x - 12, 0, x + 12, 0)
    tube.addColorStop(0, `rgba(${b.col}, 0.3)`)
    tube.addColorStop(0.2, `rgba(${b.col}, 0.78)`)
    tube.addColorStop(0.42, `rgba(${b.col}, 0.97)`)
    tube.addColorStop(0.5, 'rgba(255, 246, 250, 1)')
    tube.addColorStop(0.58, `rgba(${b.col}, 0.97)`)
    tube.addColorStop(0.8, `rgba(${b.col}, 0.74)`)
    tube.addColorStop(1, `rgba(${b.col}, 0.28)`)
    g.fillStyle = tube
    g.beginPath()
    g.roundRect(x - 12, top, 24, b.h, 12)
    g.fill()
  }

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

type Paint = (g: CanvasRenderingContext2D, w: number, h: number) => void

/** Art-déco fans in rows, each of five ribs and an inner arc: figure on ground. */
const scallops = (ground: string, figure: string): Paint => (g, w, h) => {
  g.fillStyle = ground
  g.fillRect(0, 0, w, h)
  const R = w / 4
  g.strokeStyle = figure
  g.lineCap = 'round'
  // from the top row down: a lower fan covers the one above
  for (let row = -1; row <= 5; row++) {
    const y = row * (h / 4) + h / 4
    for (let col = -1; col <= 2; col++) {
      const x = col * 2 * R + (row % 2 === 0 ? 0 : R) + R
      g.fillStyle = ground
      g.beginPath()
      g.arc(x, y, R, 0, Math.PI * 2)
      g.fill()
      for (const [k, lw] of [[0.97, 7], [0.88, 2.4], [0.34, 3.4]] as const) {
        g.lineWidth = (lw * w) / 1024
        g.beginPath()
        g.arc(x, y, R * k, 0, Math.PI * 2)
        g.stroke()
      }
      g.lineWidth = (2.6 * w) / 1024
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2
        g.beginPath()
        g.moveTo(x + Math.cos(a) * R * 0.36, y + Math.sin(a) * R * 0.36)
        g.lineTo(x + Math.cos(a) * R * 0.86, y + Math.sin(a) * R * 0.86)
        g.stroke()
      }
    }
  }
}

/** Honey onyx lit from behind: bands, clouds and veins. */
const onyx: Paint = (g, w, h) => {
  const r = rand(31)
  const gr = g.createLinearGradient(0, 0, 0, h)
  gr.addColorStop(0, '#5a2030')
  gr.addColorStop(0.5, '#b8583a')
  gr.addColorStop(1, '#e8a45a')
  g.fillStyle = gr
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < 120; i++) {
    const x = r() * w
    const y = r() * h
    const s = w * (0.04 + r() * 0.14)
    const c = g.createRadialGradient(x, y, 0, x, y, s)
    c.addColorStop(0, ['rgba(255,214,150,0.35)', 'rgba(120,30,40,0.3)', 'rgba(255,150,120,0.28)'][i % 3]!)
    c.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = c
    g.fillRect(x - s, y - s, 2 * s, 2 * s)
  }
  for (let i = 0; i < 46; i++) {
    const y0 = r() * h * 1.3 - h * 0.15
    g.strokeStyle = r() < 0.4 ? 'rgba(255,236,200,0.5)' : 'rgba(90,24,24,0.4)'
    g.lineWidth = 0.6 + r() * r() * 6
    g.beginPath()
    for (let x = 0; x <= w; x += 12) {
      const y = y0 + Math.sin(x * 0.006 + i) * h * 0.04 + Math.sin(x * 0.021 + i * 2.1) * h * 0.012 - x * 0.18
      if (x) g.lineTo(x, y)
      else g.moveTo(x, y)
    }
    g.stroke()
  }
}

const opalShade: Paint = (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h)
  gr.addColorStop(0, '#6a5a4c')
  gr.addColorStop(0.35, '#d8c4a8')
  gr.addColorStop(0.62, '#ffffff')
  gr.addColorStop(1, '#a08a70')
  g.fillStyle = gr
  g.fillRect(0, 0, w, h)
}

const record: Paint = (g, w, h) => {
  g.fillStyle = '#2a2a2e'
  g.fillRect(0, 0, w, h)
  g.strokeStyle = 'rgba(140,140,160,0.3)'
  for (let k = 24; k < 60; k++) {
    g.lineWidth = k % 9 === 0 ? 3 : 1
    g.beginPath()
    g.arc(w / 2, h / 2, (w / 2) * (k / 60), 0, Math.PI * 2)
    g.stroke()
  }
  g.fillStyle = '#e8387c'
  g.beginPath()
  g.arc(w / 2, h / 2, w * 0.17, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = '#ffe2b0'
  g.fillRect(w * 0.4, h * 0.43, w * 0.2, h * 0.02)
  g.fillRect(w * 0.42, h * 0.56, w * 0.16, h * 0.015)
}

const meterBridge: Paint = (g, w, h) => {
  g.fillStyle = '#050508'
  g.fillRect(0, 0, w, h)
  for (let c = 0; c < 32; c++) {
    const lit = Math.round(3 + 5 * Math.abs(Math.sin(c * 0.7) * Math.cos(c * 0.23)))
    for (let k = 0; k < 8; k++) {
      g.fillStyle = k >= lit ? '#12141a' : k > 6 ? '#ff3a3a' : k > 4 ? '#ffc23a' : '#28f0c0'
      g.fillRect(c * 8 + 1, h - (k + 1) * 8 + 1, 6, 5)
    }
  }
}

/** The bay by night: afterglow, towers in three depths with their windows, the bridge, palms on the shore, water. */
const night: Paint = (g, w, h) => {
  const r = rand(606)
  const u = w / 4096
  const sea = h * 0.64
  const sky = g.createLinearGradient(0, 0, 0, sea)
  sky.addColorStop(0, '#05061a')
  sky.addColorStop(0.38, '#16123a')
  sky.addColorStop(0.68, '#4a1f58')
  sky.addColorStop(0.88, '#a83c5e')
  sky.addColorStop(1, '#f08a52')
  g.fillStyle = sky
  g.fillRect(0, 0, w, sea)
  for (let i = 0; i < 420; i++) {
    const y = r() * r() * sea * 0.7
    g.fillStyle = `rgba(230,236,255,${0.25 + r() * 0.7})`
    const s = (1 + r() * r() * 3) * u
    g.fillRect(r() * w, y, s, s)
  }
  // the moon with its halo
  const mx = w * 0.7
  const my = h * 0.15
  const halo = g.createRadialGradient(mx, my, 0, mx, my, 360 * u)
  halo.addColorStop(0, 'rgba(255,240,220,0.5)')
  halo.addColorStop(0.2, 'rgba(255,210,220,0.18)')
  halo.addColorStop(1, 'rgba(255,200,220,0)')
  g.fillStyle = halo
  g.fillRect(mx - 400 * u, 0, 800 * u, 800 * u)
  g.fillStyle = '#fff4e2'
  g.beginPath()
  g.arc(mx, my, 46 * u, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = 'rgba(190,170,170,0.35)'
  for (const [x, y, s] of [[-14, -8, 12], [12, 10, 9], [4, -20, 7]] as const) {
    g.beginPath()
    g.arc(mx + x * u, my + y * u, s * u, 0, Math.PI * 2)
    g.fill()
  }
  // thin clouds in the glow
  for (let i = 0; i < 26; i++) {
    const y = sea * (0.62 + r() * 0.33)
    const cw = (300 + r() * 900) * u
    const x = r() * w
    const c = g.createRadialGradient(0, 0, 0, 0, 0, cw / 2)
    c.addColorStop(0, r() < 0.5 ? 'rgba(255,150,120,0.26)' : 'rgba(60,20,70,0.4)')
    c.addColorStop(1, 'rgba(0,0,0,0)')
    g.save()
    g.translate(x, y)
    g.scale(1, 0.05)
    g.fillStyle = c
    g.fillRect(-cw / 2, -cw / 2, cw, cw)
    g.restore()
  }
  const glows: { x: number; w: number; c: string; a: number }[] = []
  const neon = ['#ff3f94', '#22e2f2', '#ffb45a', '#b77bff', '#ffffff']
  const layer = (depth: number, body: string, hMin: number, hMax: number, wMin: number, wMax: number, lit: number, gap: number) => {
    for (let x = -40 * u; x < w; ) {
      const bw = (wMin + r() * (wMax - wMin)) * u
      const env = 0.55 + 0.45 * Math.sin((x / w) * 9.5 + depth) * Math.sin((x / w) * 3.1 + 1)
      const bh = (hMin + (hMax - hMin) * r() * env) * u
      const y = sea - bh
      const gr = g.createLinearGradient(x, 0, x + bw, 0)
      gr.addColorStop(0, body)
      gr.addColorStop(0.7, body)
      gr.addColorStop(1, 'rgba(120,60,110,0.55)')
      g.fillStyle = body
      g.fillRect(x, y, bw, bh)
      const shape = r()
      if (shape > 0.7) {
        g.fillRect(x + bw * 0.2, y - 26 * u, bw * 0.6, 27 * u)
        g.fillRect(x + bw * 0.36, y - 48 * u, bw * 0.28, 24 * u)
      } else if (shape > 0.55) {
        g.beginPath()
        g.moveTo(x, y + 1)
        g.lineTo(x + bw, y - 50 * u)
        g.lineTo(x + bw, y + 1)
        g.fill()
      }
      g.fillStyle = gr
      g.fillRect(x, y, bw, bh)
      if (depth === 2) {
        const c = neon[Math.floor(r() * neon.length)]!
        g.shadowColor = c
        g.shadowBlur = 16 * u
        g.fillStyle = c
        const style = r()
        if (style < 0.4) g.fillRect(x + 3 * u, y + 4 * u, bw - 6 * u, 5 * u)
        else if (style < 0.65) {
          g.fillRect(x + 2 * u, y, 4 * u, bh)
          g.fillRect(x + bw - 6 * u, y, 4 * u, bh)
        } else if (style < 0.8) for (let k = 0; k < 4; k++) g.fillRect(x + 3 * u, y + (6 + k * 14) * u, bw - 6 * u, 3 * u)
        g.shadowBlur = 0
        glows.push({ x: x + bw / 2, w: bw, c, a: bh })
        if (bh > 520 * u) {
          g.fillStyle = body
          g.fillRect(x + bw / 2 - 2 * u, y - 90 * u, 4 * u, 90 * u)
          g.fillStyle = '#ff4040'
          g.beginPath()
          g.arc(x + bw / 2, y - 92 * u, 5 * u, 0, Math.PI * 2)
          g.fill()
        }
      }
      const px = (depth === 2 ? 13 : 9) * u
      const py = (depth === 2 ? 17 : 12) * u
      for (let wy = y + 18 * u; wy < sea - 8 * u; wy += py) {
        const band = r()
        for (let wx = x + 7 * u; wx < x + bw - 9 * u; wx += px) {
          if (r() > lit * (0.5 + band)) continue
          const t = r()
          const a = 0.35 + r() * 0.65
          g.fillStyle = t > 0.85 ? `rgba(170,220,255,${a})` : t > 0.25 ? `rgba(255,216,150,${a})` : `rgba(255,170,100,${a})`
          g.fillRect(wx, wy, px * 0.56, py * 0.5)
        }
      }
      x += bw + r() * gap * u
    }
  }
  layer(0, '#3a1f4e', 90, 420, 50, 130, 0.22, 20)
  layer(1, '#21173a', 140, 640, 70, 170, 0.34, 40)
  layer(2, '#0d0b20', 180, 820, 90, 210, 0.42, 90)
  // water
  const water = g.createLinearGradient(0, sea, 0, h)
  water.addColorStop(0, '#6a2f50')
  water.addColorStop(0.14, '#2a1a3e')
  water.addColorStop(1, '#070716')
  g.fillStyle = water
  g.fillRect(0, sea, w, h - sea)
  for (const s of glows) {
    for (let y = sea + 4 * u; y < Math.min(h, sea + s.a * 0.7); y += 5 * u) {
      const f = 1 - (y - sea) / (s.a * 0.7)
      g.globalAlpha = f * (0.1 + r() * 0.4)
      g.fillStyle = r() < 0.5 ? s.c : '#ffcf8a'
      const rw = s.w * (0.25 + r() * 0.8)
      g.fillRect(s.x - rw / 2 + (r() - 0.5) * 40 * u, y, rw, 2.6 * u)
    }
  }
  for (let i = 0; i < 900; i++) {
    g.globalAlpha = 0.05 + r() * 0.12
    g.fillStyle = r() < 0.5 ? '#ffb0a0' : '#8fb8ff'
    const y = sea + r() * (h - sea)
    g.fillRect(r() * w, y, (20 + ((y - sea) / (h - sea)) * 120) * u, 2 * u)
  }
  g.globalAlpha = 1
  // the causeway with its lamps and cars
  g.fillStyle = '#0a0818'
  g.fillRect(0, sea - 10 * u, w, 12 * u)
  for (let x = 0; x < w; x += 64 * u) {
    const c = g.createRadialGradient(x, sea - 26 * u, 0, x, sea - 26 * u, 18 * u)
    c.addColorStop(0, '#fff2d0')
    c.addColorStop(0.3, 'rgba(255,200,120,0.6)')
    c.addColorStop(1, 'rgba(255,180,90,0)')
    g.fillStyle = c
    g.fillRect(x - 18 * u, sea - 44 * u, 36 * u, 36 * u)
    g.fillStyle = '#0a0818'
    g.fillRect(x - 1 * u, sea - 26 * u, 2 * u, 20 * u)
  }
  for (let i = 0; i < 60; i++) {
    g.fillStyle = r() < 0.5 ? '#fffbe8' : '#ff4a3a'
    g.fillRect(r() * w, sea - 12 * u, 5 * u, 3 * u)
  }
  // yachts with lit cabins
  for (const [bx, by, s] of [[0.2, 0.75, 1], [0.44, 0.7, 0.6], [0.83, 0.8, 1.3]] as const) {
    const x = bx * w
    const y = by * h
    g.fillStyle = '#8a7f9c'
    g.beginPath()
    g.moveTo(x - 90 * s * u, y - 14 * s * u)
    g.lineTo(x + 100 * s * u, y - 20 * s * u)
    g.lineTo(x + 70 * s * u, y + 10 * s * u)
    g.lineTo(x - 80 * s * u, y + 10 * s * u)
    g.fill()
    g.fillRect(x - 56 * s * u, y - 38 * s * u, 86 * s * u, 24 * s * u)
    g.fillStyle = '#ffd890'
    for (let k = 0; k < 5; k++) g.fillRect(x + (-50 + k * 15) * s * u, y - 32 * s * u, 10 * s * u, 9 * s * u)
    g.globalAlpha = 0.3
    g.fillRect(x - 60 * s * u, y + 14 * s * u, 110 * s * u, 4 * u)
    g.globalAlpha = 1
  }
  // palms close by, black against the lights
  for (const [px, tall, lean] of [[0.05, 0.62, 0.05], [0.12, 0.44, -0.04], [0.36, 0.38, 0.03], [0.62, 0.42, -0.05], [0.9, 0.6, -0.06], [0.97, 0.46, 0.04]] as const) {
    const x0 = px * w
    const x1 = x0 + lean * w
    const y1 = h - tall * h
    g.strokeStyle = g.fillStyle = '#04040c'
    g.lineCap = 'round'
    for (let k = 0; k < 26; k++) {
      const a = k / 26
      const b = (k + 1) / 26
      g.lineWidth = (26 - 14 * a) * u
      g.beginPath()
      g.moveTo(x0 + (x1 - x0) * a * a, h + (y1 - h) * a)
      g.lineTo(x0 + (x1 - x0) * b * b, h + (y1 - h) * b)
      g.stroke()
    }
    for (let k = 0; k < 13; k++) {
      const a = -Math.PI / 2 + ((k - 6) / 6) * 1.9 + (r() - 0.5) * 0.2
      const len = (190 + r() * 90) * u
      const ex = x1 + Math.cos(a) * len
      const ey = y1 + Math.sin(a) * len * 0.8 + Math.abs(Math.cos(a)) * 90 * u
      const qx = x1 + Math.cos(a) * len * 0.55
      const qy = y1 + Math.sin(a) * len * 0.9 - 26 * u
      g.lineWidth = 3 * u
      for (let m = 0; m <= 20; m++) {
        const s = m / 20
        const fx = (1 - s) ** 2 * x1 + 2 * s * (1 - s) * qx + s * s * ex
        const fy = (1 - s) ** 2 * y1 + 2 * s * (1 - s) * qy + s * s * ey
        const leaf = Math.sin(Math.min(1, s * 1.1) * Math.PI) * 52 * u + 5 * u
        for (const side of [-1, 1]) {
          g.beginPath()
          g.moveTo(fx, fy)
          g.lineTo(fx + Math.cos(a) * leaf * 0.5 + side * leaf * 0.25, fy + leaf * 0.9)
          g.stroke()
        }
      }
      g.lineWidth = 5 * u
      g.beginPath()
      g.moveTo(x1, y1)
      g.quadraticCurveTo(qx, qy, ex, ey)
      g.stroke()
    }
  }
}

/**
 * The view out of the window stands far behind the glass: each pixel looks up where its line of sight meets a picture
 * 14 m away, so the city moves against the frame as the camera does.
 */
function distantView(map: THREE.Texture | null, midY: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'miami-skyline',
    uniforms: { map: { value: map }, midY: { value: midY }, lit: { value: map ? 1 : 0 } },
    vertexShader: `
      varying vec3 vAt;
      void main() {
        vAt = (modelMatrix * vec4(position, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 1.);
      }`,
    fragmentShader: `
      uniform sampler2D map;
      uniform float midY, lit;
      varying vec3 vAt;
      void main() {
        vec3 look = vAt - cameraPosition;
        vec2 far = vAt.zy + look.zy * (14. / max(.4, look.x));
        // the picture is 34 m wide and 12.75 m high out there; its horizon stands at eye level
        vec2 uv = vec2(.5 + far.x / 34., .36 + (far.y - .75) / 12.75);
        vec3 c = texture2D(map, vec2(uv.x, clamp(uv.y, .004, .996))).rgb;
        // the pane mirrors a little of the room towards its edges
        float graze = pow(1. - abs(normalize(look).x), 3.);
        gl_FragColor = vec4((c * 1.35 + vec3(.05, .02, .06) * graze) * lit, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

/** A mirror ball: rows of flat square tiles with fine joints. */
function mirrorTiles(rad: number, rows: number): THREE.BufferGeometry {
  const pos: number[] = []
  const nor: number[] = []
  const r = rand(8)
  for (let i = 0; i < rows; i++) {
    const v = ((i + 0.5) / rows) * Math.PI
    const n = Math.max(3, Math.round(2 * rows * Math.sin(v)))
    for (let k = 0; k < n; k++) {
      const a = ((k + (i % 2) / 2) / n) * Math.PI * 2
      const m = new THREE.Vector3(Math.sin(v) * Math.cos(a), Math.cos(v), Math.sin(v) * Math.sin(a))
      const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a))
      const up = new THREE.Vector3().crossVectors(side, m).normalize()
      const s = (Math.PI / rows) * rad * 0.46
      const c = m.clone().multiplyScalar(rad)
      // no two tiles are glued on quite alike
      const nn = m.clone().addScaledVector(side, (r() - 0.5) * 0.07).addScaledVector(up, (r() - 0.5) * 0.07).normalize()
      const p = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => c.clone().addScaledVector(side, x! * s).addScaledVector(up, y! * s))
      for (const j of [0, 2, 1, 0, 3, 2]) {
        pos.push(p[j]!.x, p[j]!.y, p[j]!.z)
        nor.push(nn.x, nn.y, nn.z)
      }
    }
  }
  const tiles = new THREE.BufferGeometry()
  tiles.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  tiles.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  const core = new THREE.SphereGeometry(rad * 0.965, 24, 16).toNonIndexed()
  core.deleteAttribute('uv')
  return mergeGeometries([tiles, core])!
}

/** A loose pillow: full in the middle, thin at the seam, the corners drawn in. */
function cushionPair(w: number, h: number, puff: number): THREE.BufferGeometry {
  const face = new THREE.PlaneGeometry(w, h, 18, 18)
  const p = face.attributes.position!
  for (let i = 0; i < p.count; i++) {
    const u = (2 * p.getX(i)) / w
    const v = (2 * p.getY(i)) / h
    const full = Math.sqrt(Math.max(0, (1 - u * u) * (1 - v * v)))
    p.setXYZ(i, p.getX(i) * (1 - 0.11 * (1 - v * v) * u * u), p.getY(i) * (1 - 0.11 * (1 - u * u) * v * v), puff * full ** 0.8)
  }
  face.computeVertexNormals()
  return join([face, face.clone().rotateY(Math.PI)])
}

/** Fan-palm fronds: a bent rib with a row of leaflets either side, folded along the middle. */
function palmLeaves(x: number, y: number, z: number, seed: number, n: number, fine: boolean): THREE.BufferGeometry[] {
  const r = rand(Math.round(seed * 100))
  const out: THREE.BufferGeometry[] = []
  const pos: number[] = []
  for (let i = 0; i < n; i++) {
    const a = seed + i * 2.399
    const len = 0.72 + r() * 0.5
    const lift = 0.85 - (i / n) * 0.75
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a))
    const spine = Array.from({ length: 9 }, (_, k) => {
      const s = k / 8
      return new THREE.Vector3(x, y, z).addScaledVector(dir, len * s * (0.35 + 0.5 * (1 - lift) + 0.25 * s)).add(new THREE.Vector3(0, len * (lift * 1.35 * s + 0.35 * s - 0.95 * s * s * (1.15 - lift * 0.5)), 0))
    })
    const curve = new THREE.CatmullRomCurve3(spine)
    out.push(new THREE.TubeGeometry(curve, 10, 0.006, 5))
    const leaflets = fine ? 24 : 12
    for (let k = 2; k < leaflets; k++) {
      const s = k / leaflets
      const p = curve.getPointAt(s)
      const tan = curve.getTangentAt(s)
      const side = new THREE.Vector3().crossVectors(tan, new THREE.Vector3(0, 1, 0)).normalize()
      const size = (0.3 * Math.sin(Math.min(1, s * 1.05 + 0.08) * Math.PI) + 0.05) * (0.85 + r() * 0.3)
      const width = fine ? 0.017 : 0.032
      for (const m of [-1, 1]) {
        const tip = p.clone().addScaledVector(side, m * size).addScaledVector(tan, size * 0.55).add(new THREE.Vector3(0, -size * 0.32, 0))
        const mid = p.clone().lerp(tip, 0.45).add(new THREE.Vector3(0, size * 0.07, 0))
        const w = tan.clone().multiplyScalar(width)
        const v = (q2: THREE.Vector3) => pos.push(q2.x, q2.y, q2.z)
        const m0 = mid.clone().add(w)
        const m1 = mid.clone().sub(w)
        if (m > 0) [p, m1, m0, m0, m1, tip].forEach(v)
        else [p, m0, m1, m1, m0, tip].forEach(v)
      }
    }
  }
  const leaf = new THREE.BufferGeometry()
  leaf.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  leaf.computeVertexNormals()
  out.push(leaf)
  return out
}

/** Neon figures in metres: a standing flamingo, a palm with its island. */
const FLAMINGO: { pts: (readonly [number, number])[]; smooth?: boolean }[] = [
  { smooth: true, pts: [[-0.13, 0.22], [-0.17, 0.27], [-0.13, 0.33], [-0.06, 0.32], [-0.04, 0.25], [-0.09, 0.16], [-0.1, 0.08], [-0.03, 0.03], [0.07, 0.05], [0.18, 0.03], [0.26, -0.04], [0.14, -0.09], [0.02, -0.1], [-0.07, -0.05], [-0.12, 0.03], [-0.13, 0.12], [-0.08, 0.22], [-0.08, 0.27]] },
  { pts: [[-0.17, 0.28], [-0.22, 0.24], [-0.2, 0.2], [-0.15, 0.25]] },
  { smooth: true, pts: [[0.0, 0.0], [0.08, -0.02], [0.17, -0.03]] },
  { pts: [[0.03, -0.11], [0.03, -0.26], [0.02, -0.42], [-0.05, -0.43]] },
  { pts: [[0.07, -0.11], [0.12, -0.22], [0.045, -0.27]] },
]
const PALM: { pts: (readonly [number, number])[]; smooth?: boolean }[] = [
  { smooth: true, pts: [[0.05, -0.4], [0.02, -0.2], [-0.02, 0.0], [-0.03, 0.16]] },
  { smooth: true, pts: [[0.1, -0.4], [0.06, -0.2], [0.02, 0.0], [-0.01, 0.16]] },
  { smooth: true, pts: [[-0.03, 0.17], [-0.14, 0.26], [-0.26, 0.2], [-0.32, 0.08], [-0.22, 0.14], [-0.12, 0.15], [-0.03, 0.16]] },
  { smooth: true, pts: [[-0.02, 0.17], [0.1, 0.27], [0.22, 0.22], [0.3, 0.1], [0.19, 0.15], [0.09, 0.15], [-0.01, 0.16]] },
  { smooth: true, pts: [[-0.03, 0.18], [-0.1, 0.32], [-0.22, 0.37], [-0.1, 0.38], [-0.02, 0.3], [-0.01, 0.18]] },
  { smooth: true, pts: [[-0.01, 0.18], [0.06, 0.33], [0.18, 0.38], [0.14, 0.29], [0.06, 0.22]] },
  { smooth: true, pts: [[-0.26, -0.4], [-0.12, -0.36], [0.05, -0.41], [0.22, -0.36], [0.36, -0.4]] },
]

export function buildMiamiRoom(t: Table, q: Quality, deps: RoomDeps): THREE.Group {
  const kit = roomKit(t, q, ROOM_H, deps.prop)
  const { g, fy, hx, hz, top, rich, detailed, add, glow, lights } = kit
  const room = { hx, hz }
  const r = rand(77)
  kit.ambient.setRGB(0.2, 0.13, 0.26)
  kit.gain.value = 1.9
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => block(w, h, d, x, y, z, 0.004)

  // --- finishes ---------------------------------------------------------------------------------------------------
  const wood = deps.surface('veneer', q, 0.6)
  const walnut = new THREE.MeshPhysicalMaterial({ name: 'miami-walnut', color: 0x6a5a62, map: wood.map, normalMap: wood.normalMap, roughness: 0.36, clearcoat: 0.8, clearcoatRoughness: 0.18 })
  const brass = new THREE.MeshStandardMaterial({ name: 'miami-brass', color: 0xdfae62, metalness: 1, roughness: 0.2 })
  const bronze = new THREE.MeshStandardMaterial({ name: 'miami-bronze', color: 0x3a3038, metalness: 0.85, roughness: 0.36 })
  const chrome = new THREE.MeshStandardMaterial({ name: 'miami-chrome', color: 0xd4dae6, metalness: 1, roughness: 0.1 })
  const nero = painted(detailed ? 2048 : 1024, detailed ? 2048 : 1024, marble('#0b0a10', '#241f33', '#cfc6d8', 9, 20), { repeat: [0.62, 0.62] })
  const marbleMat = new THREE.MeshPhysicalMaterial({ name: 'miami-marble', color: 0xffffff, map: nero, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05 })
  const lacquer = new THREE.MeshPhysicalMaterial({ name: 'miami-lacquer', color: 0x14566a, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 })
  const nap = deps.surface('velvet', q, 2.2)
  const velvet = (name: string, color: number) =>
    new THREE.MeshPhysicalMaterial({ name, color, normalMap: nap.normalMap, normalScale: new THREE.Vector2(0.35, 0.35), roughness: 0.85, sheen: 0.45, sheenRoughness: 0.4, sheenColor: new THREE.Color(color).lerp(new THREE.Color(1, 1, 1), 0.35) })
  const blush = velvet('vip-velvet', 0x96285a)
  const teal = velvet('vip-teal', 0x137a80)
  const crystal = clearGlass(0xe4ecf8, 0.2)
  const pinkLed = new THREE.MeshStandardMaterial({ name: 'neon-pink', color: 0x1a0812, emissive: PINK, emissiveIntensity: 2.8 })
  const cyanLed = new THREE.MeshStandardMaterial({ name: 'neon-cyan', color: 0x06161a, emissive: CYAN, emissiveIntensity: 2.4 })
  const warmLed = new THREE.MeshStandardMaterial({ name: 'led-warm', color: 0x1a120a, emissive: WARM, emissiveIntensity: 2.6 })

  // --- 1. floor: polished black marble in large slabs, brass between them, a sunburst round the table ----------------------
  add('floor', metric(new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(-Math.PI / 2).translate(0, fy, 0)),
    new THREE.MeshPhysicalMaterial({ name: 'miami-floor', color: 0xb9b2c4, map: nero, roughness: 0.2, clearcoat: rich ? 1 : 0, clearcoatRoughness: 0.06 }), { cast: false, receive: false })
  const d = tableDims(t)
  const inlay: THREE.BufferGeometry[] = []
  const line = (x0: number, z0: number, x1: number, z1: number, w = 0.012) => {
    const len = Math.hypot(x1 - x0, z1 - z0)
    inlay.push(new THREE.BoxGeometry(len, 0.003, w).rotateY(-Math.atan2(z1 - z0, x1 - x0)).translate((x0 + x1) / 2, fy + 0.0015, (z0 + z1) / 2))
  }
  const fw = t.length / 2 + d.rail + 0.55
  const fd = t.width / 2 + d.rail + 0.55
  for (const [k, w] of [[0, 0.03], [0.07, 0.01]] as const) {
    line(-fw - k, -fd - k, fw + k, -fd - k, w)
    line(-fw - k, fd + k, fw + k, fd + k, w)
    line(-fw - k, -fd - k, -fw - k, fd + k, w)
    line(fw + k, -fd - k, fw + k, fd + k, w)
  }
  for (const [x, z] of [[-fw, 0], [fw, 0]] as const)
    for (let i = -4; i <= 4; i++) line(x + Math.sign(x) * 0.07, z, x + Math.sign(x) * (0.07 + Math.cos(i * 0.36) * 1.15), z + Math.sin(i * 0.36) * 1.15, 0.008)
  for (const z of [-fd - 0.07, fd + 0.07]) for (let x = -hx; x <= hx; x += hx / 3) line(x, z, x, Math.sign(z) * hz, 0.008)
  add('floor-inlay', inlay, brass, { cast: false, receive: false })
  add('floor-shadow', new THREE.PlaneGeometry(t.length + 2 * d.rail + 0.9, t.width + 2 * d.rail + 0.7).rotateX(-Math.PI / 2).translate(0, fy + 0.0035, 0),
    new THREE.MeshBasicMaterial({ name: 'floor-shadow', color: 0x050308, alphaMap: deps.softRect?.() ?? null, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { cast: false, receive: false })

  // --- 2. walls: gold fans on aubergine over reeded lacquer, stepped ceiling with stars --------------------------------------
  const DADO = 0.98
  const yc = fy + ROOM_H / 2
  const fan = 0.52
  const paper = painted(1024, 1024, scallops('#2b1638', '#a87a3e'), { repeat: [1 / (2 * fan), 1 / fan] })
  const foil = painted(512, 512, scallops('#202020', '#f0f0f0'), { repeat: [1 / (2 * fan), 1 / fan], color: false })
  add('walls', (['n', 's', 'w', 'e'] as Wall[]).map((w) => hang(metric(new THREE.PlaneGeometry(w === 'n' || w === 's' ? 2 * hx : 2 * hz, ROOM_H)), w, 0, yc, room)),
    new THREE.MeshStandardMaterial({ name: 'miami-paper', color: 0xffffff, map: paper, metalnessMap: foil, metalness: foil ? 0.8 : 0, bumpMap: foil, bumpScale: 0.5, roughness: 0.42 }))
  const reeds: THREE.BufferGeometry[] = []
  const pitch = detailed ? 0.05 : rich ? 0.08 : 0.2
  for (const [wall, len] of [['n', 2 * hx], ['s', 2 * hx], ['w', 2 * hz], ['e', 2 * hz]] as [Wall, number][])
    for (let x = -len / 2 + pitch / 2; x < len / 2; x += pitch)
      reeds.push(hang(new THREE.CylinderGeometry(pitch / 2, pitch / 2, DADO - 0.13, detailed ? 6 : 4, 1, true, -Math.PI / 2, Math.PI), wall, x, fy + 0.1 + (DADO - 0.13) / 2, room, 0.008))
  add('panelling', reeds, lacquer)
  add('dado-brass', [
    cornice([[0, fy], [0.04, fy], [0.04, fy + 0.09], [0.034, fy + 0.1], [0, fy + 0.1]], hx, hz),
    cornice([[0, fy + DADO - 0.03], [0.045, fy + DADO - 0.028], [0.05, fy + DADO - 0.016], [0.05, fy + DADO + 0.004], [0.04, fy + DADO + 0.012], [0, fy + DADO + 0.014]], hx, hz),
  ], brass)
  // three steps up to the ceiling field, the coves hide in them
  const plaster = deps.surface('plaster', q, 0.8)
  add('ceiling-steps', cornice([[0, top - 0.42], [0.16, top - 0.42], [0.165, top - 0.415], [0.165, top - 0.3], [0.42, top - 0.3], [0.425, top - 0.295], [0.425, top - 0.18], [0.72, top - 0.18], [0.725, top - 0.175], [0.725, top - 0.04], [0.95, top - 0.04], [0.95, top]], hx, hz),
    new THREE.MeshStandardMaterial({ name: 'miami-step', color: 0x6a4a78, map: plaster.map, roughness: 0.7 }))
  add('ceiling', metric(new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(Math.PI / 2).translate(0, top, 0)), new THREE.MeshPhysicalMaterial({ name: 'miami-ceiling', color: 0x0d0a1c, roughness: 0.3, clearcoat: 0.6 }))
  add('ceiling-trim', cornice([[0.94, top - 0.05], [0.96, top - 0.05], [0.96, top - 0.036], [0.94, top - 0.036]], hx, hz), brass)
  if (rich) {
    const stars = Array.from({ length: detailed ? 260 : 90 }, () => ({ x: (r() - 0.5) * 2 * (hx - 1.05), y: top - 0.002, z: (r() - 0.5) * 2 * (hz - 1.05), scale: [0.5 + r() * r() * 1.8, 0.4, 0.5 + r() * r() * 1.8] as const, color: [0xbfd4ff, 0xffffff, 0xffd9ec, 0x9fe8ff][Math.floor(r() * 4)]! }))
    detailBatch(g, 'ceiling-stars', new THREE.SphereGeometry(0.005, 6, 4), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.5, 1.7) }), stars)
  }

  // pilasters with a line of light down either side
  const pil: THREE.BufferGeometry[] = []
  const pilBrass: THREE.BufferGeometry[] = []
  const pilGlow: THREE.BufferGeometry[] = []
  const posts: [Wall, number][] = [['s', -hx + 0.75], ['s', hx - 0.75], ['s', -2.05], ['s', 2.05], ['w', -hz + 0.75], ['w', hz - 0.75], ['e', -hz + 0.75], ['e', hz - 0.75], ['n', -hx + 0.75], ['n', hx - 0.75]]
  for (const [wall, along] of posts) {
    const h = ROOM_H - DADO - 0.44
    const y = fy + DADO + 0.014 + h / 2
    pil.push(hang(block(0.2, h, 0.07, 0, 0, 0, 0.01), wall, along, y, room, 0.035))
    for (const k of [-0.05, 0, 0.05]) pilBrass.push(hang(new THREE.CylinderGeometry(0.008, 0.008, h - 0.16, 8), wall, along + k, y, room, 0.072))
    for (const s of [-1, 1]) pilBrass.push(hang(block(0.22, 0.03, 0.085, 0, 0, 0, 0.008), wall, along, y + s * (h / 2 - 0.03), room, 0.042))
    for (const s of [-1, 1]) pilGlow.push(hang(new THREE.CylinderGeometry(0.006, 0.006, h - 0.1, 8), wall, along + s * 0.115, y, room, 0.02))
    const at: [number, number, number] = wall === 's' ? [-along, y, hz - 0.2] : wall === 'n' ? [along, y, -hz + 0.2] : wall === 'w' ? [-hx + 0.2, y, -along] : [hx - 0.2, y, along]
    for (const dy of [-0.6, 0.6]) lights.push({ at: [at[0], y + dy, at[2]], color: wall === 'w' || wall === 'n' ? PINK : CYAN, power: 0.42, reach: 2.6, soft: true })
  }
  add('wall-pilasters', pil, walnut)
  add('wall-pilaster-brass', pilBrass, brass)
  const pilLed = pinkLed.clone()
  glow('wall-pilaster-glow', pilGlow, pilLed)

  const motion: RoomMotion = { time: 0, strength: 1 }
  const covePink = pinkLed.clone()
  const coveCyan = cyanLed.clone()
  /** Per-frame light-show steps registered further down (lights, washes, beams); run with the neon clock. */
  const discoHooks: ((time: number, strength: number) => void)[] = []
  const advanceNeon = (dt: number, _camera: THREE.Camera, strength: number) => {
    motion.time += dt
    motion.strength = strength
    for (const hook of discoHooks) hook(motion.time, strength)
  }
  if (rich) {
    flowingNeon(covePink, motion, 'perimeter')
    flowingNeon(coveCyan, motion, 'x')
    flowingNeon(pilLed, motion, 'y')
    g.userData.update = advanceNeon
  }
  /** A tube round the whole room at distance `off` from the walls; the flow follows it through all four corners. */
  const cove = (off: number, y: number, radius: number) => {
    const cx = hx - off
    const cz = hz - off
    const all = 4 * (cx + cz)
    const parts = [
      { x: true, sign: -1, start: 0, dir: 1, half: cx }, { x: false, sign: 1, start: 2 * cx, dir: 1, half: cz },
      { x: true, sign: 1, start: 2 * (cx + cz), dir: -1, half: cx }, { x: false, sign: -1, start: 4 * cx + 2 * cz, dir: -1, half: cz },
    ].map((p) => {
      const geo = new THREE.CylinderGeometry(radius, radius, 2 * p.half, rich ? 8 : 5, 1, true)
      if (p.x) geo.rotateZ(-Math.PI / 2).translate(0, y, p.sign * cz)
      else geo.rotateX(Math.PI / 2).translate(p.sign * cx, y, 0)
      const pos = geo.attributes.position!
      const path = new Float32Array(pos.count)
      for (let i = 0; i < path.length; i++) path[i] = (5 * (p.start + p.half + p.dir * pos.getComponent(i, p.x ? 0 : 2))) / all
      geo.setAttribute('tubePath', new THREE.BufferAttribute(path, 1))
      return geo
    })
    return mergeGeometries(parts)!
  }
  glow('neon-cove-pink', cove(0.2, top - 0.31, 0.011), covePink)
  const coveBlue = cyanLed.clone()
  if (rich) flowingNeon(coveBlue, motion, 'perimeter')
  glow('neon-cove-cyan', cove(0.46, top - 0.19, 0.011), coveBlue)
  for (const u of [-0.75, -0.25, 0.25, 0.75]) {
    for (const s of [-1, 1]) {
      lights.push({ at: [u * hx, top - 0.36, s * (hz - 0.3)], color: PINK, power: 0.55, reach: 3.2, soft: true }, { at: [s * (hx - 0.3), top - 0.36, u * hz], color: PINK, power: 0.55, reach: 3.2, soft: true })
      lights.push({ at: [u * hx, top - 0.22, s * (hz - 0.58)], color: CYAN, power: 0.4, reach: 2.6, soft: true }, { at: [s * (hx - 0.58), top - 0.22, u * hz], color: CYAN, power: 0.4, reach: 2.6, soft: true })
    }
  }

  // --- 3. mirror ball ----------------------------------------------------------------------------------------------------------
  const ballAt = new THREE.Vector3(-hx * 0.52, top - 0.5, -hz * 0.2)
  const discoBall = new THREE.Mesh(mirrorTiles(0.21, detailed ? 26 : 14), new THREE.MeshStandardMaterial({ name: 'disco', color: 0xf0f4ff, metalness: 1, roughness: 0.03 }))
  discoBall.name = 'disco-ball'
  discoBall.position.copy(ballAt)
  // it turns: lit by reflections alone, the room's light is worked out for things that stand still
  discoBall.userData.moves = true
  g.add(discoBall)
  add('disco-rod', [rod([ballAt.x, ballAt.y + 0.2, ballAt.z], [ballAt.x, top, ballAt.z], 0.006), turned([[0, 0.03], [0.05, 0.028], [0.07, 0.01], [0.07, 0]], ballAt.x, top - 0.03, ballAt.z, 20), turned([[0, 0], [0.05, 0.003], [0.055, 0.02], [0.02, 0.04], [0, 0.045]], ballAt.x, ballAt.y + 0.19, ballAt.z, 18)], bronze, { cast: false, receive: false })
  if (detailed) {
    const geometry = new THREE.PlaneGeometry(0.12, 0.08)
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { time: { value: 0 }, strength: { value: 1 }, tintA: { value: new THREE.Color() }, tintB: { value: new THREE.Color() } },
      vertexShader: `
        varying vec2 vUV;
        varying float phase;
        void main() {
          vUV = uv;
          phase = instanceMatrix[3].x * 4. + instanceMatrix[3].z * 6.;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        uniform float time, strength;
        uniform vec3 tintA, tintB;
        varying vec2 vUV;
        varying float phase;
        void main() {
          float falloff = 1. - smoothstep(.08, .5, length(vUV - .5));
          float glint = pow(.5 + .5 * sin(time * 1.6 + phase), 3.);
          vec3 tint = mix(tintA, tintB, .5 + .5 * sin(phase * 1.7));
          gl_FragColor = vec4(mix(vec3(1.), tint, .7), falloff * glint * .46 * strength);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    const glints = new THREE.InstancedMesh(geometry, material, 44)
    glints.name = 'wash-disco-reflections'
    glints.userData[SKIP_OVERRIDE] = true
    glints.frustumCulled = false
    const pose = new THREE.Object3D()
    const update = (time: number) => {
      for (let i = 0; i < glints.count; i++) {
        const angle = i * 2.399963 + time * .26
        const reach = 0.28 + (i % 7) * .14
        if (i < 20) {
          pose.position.set(-hx * .48 + Math.cos(angle) * reach * 1.5, fy + ROOM_H - .025, -hz * .2 + Math.sin(angle) * reach * 2)
          pose.rotation.set(Math.PI / 2, 0, 0)
        } else {
          pose.position.set(Math.cos(angle) * reach * 2.4, fy + 2.1 + Math.sin(angle) * reach * .64, hz - .035)
          pose.rotation.set(0, Math.PI, 0)
        }
        pose.updateMatrix()
        glints.setMatrixAt(i, pose.matrix)
      }
      glints.instanceMatrix.needsUpdate = true
    }
    glints.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    update(0)
    g.add(glints)
    g.userData.update = (dt: number, camera: THREE.Camera, strength: number) => {
      advanceNeon(dt, camera, strength)
      discoBall.rotation.y = motion.time * .35
      material.uniforms.time!.value = motion.time
      material.uniforms.strength!.value = strength
      discoColor(motion.time, 0, material.uniforms.tintA!.value as THREE.Color)
      discoColor(motion.time, 3.5, material.uniforms.tintB!.value as THREE.Color)
      update(motion.time)
    }
  }

  // --- 4. the window over the bay ---------------------------------------------------------------------------------------------------
  const winW = Math.min(4.9, 2 * hz - 2.1)
  const winH = 1.95
  const winY = fy + DADO + 0.06 + winH / 2
  const skyline = painted(detailed ? 4096 : 2048, detailed ? 1536 : 768, night, { aniso: 8 })
  if (skyline) skyline.wrapS = THREE.MirroredRepeatWrapping
  glow('miami-skyline', new THREE.PlaneGeometry(winW, winH).rotateY(-Math.PI / 2).translate(hx - 0.02, winY, 0), distantView(skyline, winY))
  const frame: THREE.BufferGeometry[] = [hang(stepped(winW + 0.2, winH + 0.2, [[0, 0], [0, 0.06], [0.02, 0.075], [0.06, 0.075], [0.085, 0.05], [0.1, 0.02]], true), 'e', 0, winY, room, 0.002)]
  for (const u of [-0.25, 0, 0.25]) frame.push(hang(block(0.035, winH, 0.05, 0, 0, 0, 0.006), 'e', u * winW, winY, room, 0.035))
  frame.push(hang(block(winW, 0.03, 0.05, 0, 0, 0, 0.006), 'e', 0, winY + winH * 0.27, room, 0.035))
  add('skyline-frame', frame, brass)
  add('skyline-sill', block(0.24, 0.04, winW + 0.3, hx - 0.12, winY - winH / 2 - 0.1, 0, 0.012), marbleMat)
  for (const z of [-0.35, 0, 0.35]) lights.push({ at: [hx - 0.2, winY - 0.2, z * winW], color: new THREE.Color(0.75, 0.45, 0.8), power: 0.55, reach: 5, soft: true })
  // long curtains either side
  if (rich) add('skyline-curtains', [-1, 1].map((s) => {
    const c = new THREE.PlaneGeometry(0.62, ROOM_H - 0.46, 46, 1)
    const p = c.attributes.position!
    for (let i = 0; i < p.count; i++) p.setZ(i, 0.085 + 0.032 * Math.sin((p.getX(i) / 0.62) * 34) + 0.012 * Math.sin((p.getX(i) / 0.62) * 13 + 1))
    c.computeVertexNormals()
    return hang(metric(c), 'e', s * (winW / 2 + 0.33), fy + (ROOM_H - 0.44) / 2, room)
  }), Object.assign(velvet('curtain', 0x5a1f56), { side: THREE.DoubleSide }))

  // --- 5. the DJ stand (left wall) ----------------------------------------------------------------------------------------------------
  const djX = -hx + 0.66
  const djW = 2.1
  add('dj-booth', [block(0.5, 0.94, djW, djX - 0.06, fy + 0.54, 0, 0.02), block(0.42, 0.08, djW - 0.16, djX - 0.06, fy + 0.04, 0, 0.006)], new THREE.MeshPhysicalMaterial({ name: 'dj-lacquer', color: 0x0c0a12, roughness: 0.2, clearcoat: 1 }))
  const flute: THREE.BufferGeometry[] = []
  for (let z = -djW / 2 + 0.06; z < djW / 2 - 0.02; z += 0.056) flute.push(new THREE.CylinderGeometry(0.022, 0.022, 0.84, 10, 1, true).translate(djX + 0.2, fy + 0.54, z))
  add('dj-flutes', flute, brass)
  add('dj-top', block(0.78, 0.045, djW + 0.12, djX + 0.0, fy + 1.035, 0, 0.012), marbleMat)
  kit.solid(djX - 0.06, 0, 0.52, djW, 0, 1.05)
  const deskY = fy + 1.0575
  const decks: THREE.BufferGeometry[] = []
  const deckDark: THREE.BufferGeometry[] = []
  const vinyls: THREE.BufferGeometry[] = []
  const rings: THREE.BufferGeometry[] = []
  for (const s of [-1, 1]) {
    const z = s * 0.52
    deckDark.push(block(0.4, 0.06, 0.46, djX, deskY + 0.045, z, 0.012))
    for (const a of [-1, 1]) for (const b of [-1, 1]) deckDark.push(new THREE.CylinderGeometry(0.02, 0.024, 0.018, 12).translate(djX + a * 0.16, deskY + 0.009, z + b * 0.19))
    decks.push(turned([[0, 0.012], [0.155, 0.012], [0.162, 0.006], [0.162, 0]], djX - 0.01, deskY + 0.075, z - 0.03, 48))
    vinyls.push(new THREE.CylinderGeometry(0.15, 0.15, 0.004, 48).translate(djX - 0.01, deskY + 0.09, z - 0.03))
    // tone arm: base, bent tube, head
    decks.push(turned([[0, 0.04], [0.02, 0.038], [0.024, 0.01], [0.03, 0]], djX - 0.13, deskY + 0.075, z + 0.18, 18), tube([[djX - 0.15, deskY + 0.12, z + 0.19], [djX - 0.05, deskY + 0.12, z + 0.175], [djX + 0.05, deskY + 0.115, z + 0.15], [djX + 0.09, deskY + 0.1, z + 0.09]], 0.004), box(0.02, 0.01, 0.034, djX + 0.095, deskY + 0.098, z + 0.08))
    decks.push(rod([djX + 0.02, deskY + 0.078, z + 0.2], [djX + 0.16, deskY + 0.078, z + 0.2], 0.003), box(0.02, 0.012, 0.022, djX + 0.08, deskY + 0.082, z + 0.2), turned([[0, 0.012], [0.016, 0.01], [0.018, 0]], djX + 0.165, deskY + 0.075, z - 0.19, 18))
    rings.push(new THREE.TorusGeometry(0.166, 0.003, 6, 48).rotateX(Math.PI / 2).translate(djX - 0.01, deskY + 0.078, z - 0.03))
  }
  deckDark.push(block(0.4, 0.09, 0.32, djX, deskY + 0.045, 0, 0.01))
  const knobs: THREE.BufferGeometry[] = []
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) knobs.push(turned([[0, 0.02], [0.008, 0.019], [0.011, 0.004], [0.011, 0]], djX - 0.15 + j * 0.05, deskY + 0.09, (i - 1.5) * 0.07, 12))
  for (let i = 0; i < 4; i++) knobs.push(box(0.018, 0.018, 0.03, djX + 0.09 + (i % 2) * 0.03, deskY + 0.098, (i - 1.5) * 0.07))
  add('dj-decks', deckDark, new THREE.MeshStandardMaterial({ name: 'dj-case', color: 0x17161c, metalness: 0.4, roughness: 0.42 }))
  add('dj-chrome', [...decks, ...knobs], chrome)
  add('dj-vinyl', vinyls, new THREE.MeshPhysicalMaterial({ name: 'dj-vinyl', color: 0x08080a, roughness: 0.28, clearcoat: 0.8, map: painted(512, 512, record) }))
  g.traverse((o) => {
    if (o.name !== 'dj-vinyl') return
    // the record's picture lies across each disc
    const geo = (o as THREE.Mesh).geometry
    const p = geo.attributes.position!
    const uv = geo.attributes.uv!
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) - djX + 0.01) / 0.3 + 0.5, (p.getZ(i) - (p.getZ(i) < 0 ? -0.55 : 0.49)) / 0.3 + 0.5)
  })
  const djPink = pinkLed.clone()
  const djCyan = cyanLed.clone()
  if (rich) {
    flowingNeon(djPink, motion, 'z')
    flowingNeon(djCyan, motion, 'z')
  }
  glow('dj-neon-pink', [rings[0]!, box(0.012, 0.012, djW - 0.04, djX + 0.215, fy + 1.0, 0)], djPink)
  glow('dj-neon-cyan', [rings[1]!, box(0.012, 0.012, djW - 0.12, djX + 0.19, fy + 0.09, 0)], djCyan)
  const levels = painted(256, 64, meterBridge)
  glow('dj-meter', new THREE.PlaneGeometry(0.3, 0.06).rotateX(-0.9).rotateY(Math.PI / 2).translate(djX - 0.18, deskY + 0.13, 0), new THREE.MeshStandardMaterial({ name: 'dj-meter', color: 0x000000, emissive: 0xffffff, emissiveMap: levels, emissiveIntensity: levels ? 1.6 : 0 }))
  for (const z of [-0.7, 0, 0.7]) lights.push({ at: [djX + 0.55, fy + 0.5, z], color: z ? PINK : CYAN, power: 0.2, reach: 3, soft: true })
  // loudspeakers: horn over two woofers, on spikes
  const cabs: THREE.BufferGeometry[] = []
  const cones: THREE.BufferGeometry[] = []
  const spk: THREE.BufferGeometry[] = []
  for (const s of [-1, 1]) {
    const z = s * (djW / 2 + 0.52)
    const x = -hx + 0.33
    cabs.push(block(0.5, 1.62, 0.56, x, fy + 0.84, z, 0.022))
    const cone = (y: number, rad: number) => {
      const turn = (geo: THREE.BufferGeometry) => geo.rotateZ(-Math.PI / 2).translate(x + 0.252, fy + y, z)
      cones.push(turn(turned([[0, -0.012], [rad * 0.28, -0.022], [rad * 0.3, -0.05], [rad * 0.82, -0.008], [rad * 0.88, 0.008], [rad * 0.96, 0.0]], 0, 0, 0, 36)))
      spk.push(turn(turned([[rad * 0.95, 0], [rad * 0.97, 0.01], [rad * 1.08, 0.01], [rad * 1.1, 0]], 0, 0, 0, 40)))
      for (let k = 0; k < 8; k++) spk.push(turn(new THREE.CylinderGeometry(0.005, 0.005, 0.014, 6).translate(Math.cos(k * 0.785) * rad * 1.03, 0.007, Math.sin(k * 0.785) * rad * 1.03)))
    }
    cone(0.36, 0.2)
    cone(0.82, 0.2)
    cones.push(hang(stepped(0.4, 0.26, [[0, 0], [0.03, 0], [0.12, -0.08], [0.125, -0.09]]), 'w', -z, fy + 1.32, { hx: hx - 0.582, hz }, 0))
    for (const a of [-1, 1]) for (const b of [-1, 1]) spk.push(new THREE.ConeGeometry(0.014, 0.03, 10).rotateX(Math.PI).translate(x + a * 0.2, fy + 0.015, z + b * 0.22))
    kit.solid(x, z, 0.5, 0.56, 0, 1.65)
  }
  add('dj-speakers', cabs, walnut)
  add('dj-speaker-cones', cones, new THREE.MeshStandardMaterial({ name: 'dj-cone', color: 0x1c1a20, roughness: 0.6, side: THREE.DoubleSide }))
  add('dj-speaker-rings', spk, chrome)

  const eqW = 2.6
  const eqH = 1.45
  const eqY = fy + 1.3 + eqH / 2
  const eqMaterial = new THREE.MeshStandardMaterial({ name: 'miami-eq', color: 0x000000, emissive: 0xffffff, emissiveMap: typeof document === 'undefined' ? null : miamiEqTexture(), emissiveIntensity: 1.55, roughness: 0.35 })
  if (rich) flowingNeon(eqMaterial, motion, 'blades')
  glow('dj-eq-wall', new THREE.PlaneGeometry(eqW, eqH).rotateY(Math.PI / 2).translate(-hx + 0.03, eqY, 0), eqMaterial)
  add('dj-eq-frame', hang(stepped(eqW + 0.14, eqH + 0.14, [[0, 0], [0, 0.05], [0.014, 0.062], [0.05, 0.062], [0.07, 0.03]], true), 'w', 0, eqY, room, 0.002), brass)

  // --- 6. the bar (far wall) ----------------------------------------------------------------------------------------------------------------
  const barLen = Math.min(4.2, 2 * hx - 2.7)
  const bx = 0
  const wallZ = -hz
  const cz = wallZ + 1.36
  const counterH = 1.09
  const y0 = fy + counterH
  // rounded ends: a stadium-shaped counter with brass reeds all round
  const stadium = (half: number, rad: number) => {
    const s = new THREE.Shape()
    s.moveTo(-half, -rad).lineTo(half, -rad).absarc(half, 0, rad, -Math.PI / 2, Math.PI / 2, false).lineTo(-half, rad).absarc(-half, 0, rad, Math.PI / 2, Math.PI * 1.5, false)
    return s
  }
  const slab = (half: number, rad: number, h: number, y: number, bevel: number) =>
    new THREE.ExtrudeGeometry(stadium(half, rad - bevel), { depth: h - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 20 }).toNonIndexed().rotateX(-Math.PI / 2).translate(bx, y + bevel, cz)
  const half = barLen / 2 - 0.3
  add('bar-body', [metric(slab(half, 0.27, counterH - 0.07, fy + 0.02, 0.004))], walnut)
  add('bar-counter', metric(slab(half, 0.39, 0.055, y0 - 0.055, 0.014)), marbleMat)
  const reed: THREE.BufferGeometry[] = []
  const around = (n: number, rad: number, put: (x: number, z: number) => void) => {
    const L = 4 * half + 2 * Math.PI * rad
    for (let i = 0; i < n; i++) {
      let s = (i / n) * L
      if (s < 2 * half) put(bx - half + s, cz + rad)
      else if ((s -= 2 * half) < Math.PI * rad) put(bx + half + Math.sin(s / rad) * rad, cz + Math.cos(s / rad) * rad)
      else if ((s -= Math.PI * rad) < 2 * half) put(bx + half - s, cz - rad)
      else {
        s -= 2 * half
        put(bx - half - Math.sin(s / rad) * rad, cz - Math.cos(s / rad) * rad)
      }
    }
  }
  around(detailed ? 190 : rich ? 110 : 50, 0.275, (x, z) => reed.push(new THREE.CylinderGeometry(0.0125, 0.0125, counterH - 0.24, 8, 1, true).translate(x, fy + 0.1 + (counterH - 0.24) / 2, z)))
  reed.push(rod([bx - half, fy + 0.2, cz + 0.42], [bx + half, fy + 0.2, cz + 0.42], 0.019, 14))
  for (let i = -2; i <= 2; i++) reed.push(rod([bx + (i * half) / 2, fy + 0.2, cz + 0.42], [bx + (i * half) / 2, fy + 0.2, cz + 0.27], 0.008), turned([[0, 0], [0.026, 0], [0.026, 0.008], [0.01, 0.02], [0.01, 0.19]], bx + (i * half) / 2, fy, cz + 0.42, 12))
  add('bar-brass', reed, brass)
  const barPink = pinkLed.clone()
  const barWarm = warmLed.clone()
  if (rich) {
    flowingNeon(barPink, motion, 'x')
    flowingNeon(barWarm, motion, 'x')
  }
  glow('bar-glow-pink', [rod([bx - half, y0 - 0.075, cz + 0.31], [bx + half, y0 - 0.075, cz + 0.31], 0.007, 8)], barPink)
  glow('bar-glow-cyan', [rod([bx - half, fy + 0.05, cz + 0.3], [bx + half, fy + 0.05, cz + 0.3], 0.007, 8)], barWarm)
  kit.solid(bx, cz, barLen, 0.54, 0, counterH)
  for (const u of [-0.7, 0, 0.7]) lights.push({ at: [bx + u * half, y0 - 0.12, cz + 0.42], color: PINK, power: 0.42, reach: 2.4, soft: true }, { at: [bx + u * half, fy + 0.2, cz + 0.42], color: WARM, power: 0.16, reach: 1.8, soft: true })

  // cocktails, shaker, ice bucket, a bowl of limes
  const seg = detailed ? 26 : 14
  const drinks: { kind: 'martini' | 'tumbler' | 'flute'; at: [number, number, number]; color: number; fill: number }[] = [
    { kind: 'martini', at: [bx - 1.2, y0, cz + 0.16], color: 0xe0305a, fill: 0.8 }, { kind: 'martini', at: [bx - 1.02, y0, cz + 0.21], color: 0x18a8b8, fill: 0.7 }, { kind: 'tumbler', at: [bx + 0.86, y0, cz + 0.18], color: 0xe08a24, fill: 0.5 },
    { kind: 'martini', at: [bx + 1.12, y0, cz + 0.15], color: 0xf0a63c, fill: 0.75 }, { kind: 'flute', at: [bx + 0.3, y0, cz + 0.22], color: 0xf0d48a, fill: 0.7 },
  ]
  if (rich) {
    glow('bar-cocktails', (['martini', 'tumbler', 'flute'] as const).map((k) => glasses(drinks.filter((x) => x.kind === k).map((x) => x.at), k, false, seg)), crystal)
    drinks.forEach((x, i) => {
      const [px, py, pz] = x.at
      const shape = x.kind === 'martini' ? turned([[0, 0.1], [0.0475 * x.fill, 0.102 + 0.054 * x.fill], [0, 0.102 + 0.054 * x.fill]], px, py, pz, seg) : x.kind === 'tumbler' ? new THREE.CylinderGeometry(0.036, 0.034, 0.07 * x.fill, seg).translate(px, py + 0.015 + 0.035 * x.fill, pz) : turned([[0, 0.088], [0.018, 0.112], [0.022, 0.112 + 0.07 * x.fill], [0, 0.112 + 0.07 * x.fill]], px, py, pz, seg)
      add(`bar-liquid-${i}`, shape, new THREE.MeshPhysicalMaterial({ name: 'cocktail', color: x.color, roughness: 0.05, clearcoat: 1, emissive: x.color, emissiveIntensity: 0.22 }))
    })
    add('bar-shaker', [
      turned([[0, 0], [0.034, 0], [0.036, 0.01], [0.044, 0.15], [0.044, 0.158], [0.036, 0.18], [0.024, 0.205], [0.022, 0.235], [0.014, 0.245], [0, 0.247]], bx - 0.3, y0, cz - 0.08, seg),
      turned([[0, 0.003], [0.085, 0.003], [0.112, 0.14], [0.118, 0.15], [0.108, 0.15], [0.08, 0.016], [0, 0.016]], bx + 1.42, y0, cz + 0.02, seg),
      turned([[0.02, 0], [0.024, 0.004], [0.006, 0.05], [0.005, 0.06], [0.018, 0.1]], bx - 0.16, y0, cz - 0.03, seg),
    ], chrome)
    if (detailed) {
      detailBatch(g, 'bar-ice', new THREE.BoxGeometry(0.036, 0.034, 0.038), new THREE.MeshPhysicalMaterial({ color: 0xcfe8f4, roughness: 0.12, clearcoat: 1 }), Array.from({ length: 16 }, (_, i) => ({ x: bx + 1.42 + Math.cos(i * 2.4) * 0.065 * Math.sqrt(i / 16), y: y0 + 0.125 + (i % 4) * 0.012, z: cz + 0.02 + Math.sin(i * 2.4) * 0.065, turn: i * 0.8 })))
      detailBatch(g, 'bar-limes', new THREE.SphereGeometry(0.028, 14, 10), new THREE.MeshPhysicalMaterial({ roughness: 0.4, clearcoat: 0.3 }), Array.from({ length: 9 }, (_, i) => ({ x: bx - 0.62 + Math.cos(i * 2.1) * 0.05 * (i < 6 ? 1 : 0.3), y: y0 + 0.055 + (i < 6 ? 0 : 0.035), z: cz - 0.02 + Math.sin(i * 2.1) * 0.05 * (i < 6 ? 1 : 0.3), scale: [1.12, 1, 1] as const, turn: i, color: i % 3 ? 0x6fae2a : 0xf0c22c })))
      add('bar-bowl', turned([[0, 0.004], [0.05, 0.004], [0.09, 0.05], [0.095, 0.06], [0.086, 0.06], [0.046, 0.014], [0, 0.014]], bx - 0.62, y0, cz - 0.02, 28), brass)
    }
  }

  // back bar: three arches of lit onyx in brass, glass shelves
  const back = wallZ + 0.02
  const archW = (barLen - 0.1) / 3
  const spring = fy + 1.86
  const onyxTex = painted(1024, 1024, onyx)
  const arches: THREE.BufferGeometry[] = []
  const rims: THREE.BufferGeometry[] = []
  const wallCut: THREE.BufferGeometry[] = []
  for (let i = -1; i <= 1; i++) {
    const x = bx + i * archW
    const rad = archW / 2 - 0.09
    const s = new THREE.Shape()
    s.moveTo(-rad, 0).lineTo(-rad, spring - fy - 0.96).absarc(0, spring - fy - 0.96, rad, Math.PI, 0, true).lineTo(rad, 0).lineTo(-rad, 0)
    const pane = new THREE.ShapeGeometry(s, 30)
    const uv = pane.attributes.uv!
    const p = pane.attributes.position!
    for (let k = 0; k < uv.count; k++) uv.setXY(k, (p.getX(k) + i * archW + 1.5 * archW) / (3 * archW), p.getY(k) / 1.75)
    arches.push(pane.translate(x, fy + 0.96, back + 0.05))
    for (const [o, w] of [[0.012, 0.014], [0.05, 0.006]] as const) {
      const pts: [number, number, number][] = [[x - rad - o, fy + 0.96, back + 0.075], [x - rad - o, spring - 0.3, back + 0.075]]
      for (let k = 0; k <= 14; k++) pts.push([x - Math.cos((k / 14) * Math.PI) * (rad + o), spring + Math.sin((k / 14) * Math.PI) * (rad + o), back + 0.075])
      pts.push([x + rad + o, spring - 0.3, back + 0.075], [x + rad + o, fy + 0.96, back + 0.075])
      rims.push(tube(pts, w, false, 10, 80))
    }
  }
  wallCut.push(block(barLen + 0.1, 0.92, 0.42, bx, fy + 0.46, back + 0.2, 0.01), block(barLen + 0.1, 1.98, 0.045, bx, fy + 1.9, back + 0.02, 0.008))
  for (let i = 0; i < 6; i++) rims.push(rod([bx - barLen / 2 + ((i + 0.5) * barLen) / 6 + 0.28, fy + 0.4, back + 0.43], [bx - barLen / 2 + ((i + 0.5) * barLen) / 6 + 0.28, fy + 0.6, back + 0.43], 0.007))
  add('bar-cabinet', wallCut, walnut)
  add('bar-cabinet-top', block(barLen + 0.16, 0.045, 0.48, bx, fy + 0.942, back + 0.22, 0.012), marbleMat)
  glow('miami-backdrop', arches, new THREE.MeshStandardMaterial({ name: 'miami-onyx', color: 0x000000, emissive: 0xffffff, emissiveMap: onyxTex, emissiveIntensity: onyxTex ? 1.15 : 0.3 }))
  add('backdrop-frame', rims, brass)
  const ledges = [fy + 0.965, fy + 1.36, fy + 1.74, fy + 2.1]
  add('bar-shelves', ledges.slice(1).flatMap((y, k) => [-1, 0, 1].map((i) => block(archW - 0.2 - (k === 2 ? 0.26 : 0), 0.014, 0.22, bx + i * archW, y - 0.007, back + 0.19, 0.004))), new THREE.MeshPhysicalMaterial({ name: 'glass-shelf', color: 0xbfe0ea, transparent: true, opacity: 0.45, roughness: 0.05, clearcoat: 1 }))
  add('shelf-rails', ledges.slice(1).flatMap((y, k) => [-1, 0, 1].map((i) => {
    const w = archW / 2 - 0.1 - (k === 2 ? 0.13 : 0)
    return rod([bx + i * archW - w, y - 0.007, back + 0.302], [bx + i * archW + w, y - 0.007, back + 0.302], 0.005, 8)
  })), brass)
  bottles(kit, ledges.flatMap((y, k) => [-1, 0, 1].map((i) => {
    const w = archW / 2 - 0.13 - (k === 3 ? 0.15 : 0)
    return { x0: bx + i * archW - w, x1: bx + i * archW + w, y, z: back + 0.23, depth: 0.07, room: k === 3 ? 0.3 : ledges[k + 1]! - y - 0.014 }
  })), { glow: 0.5, seed: 305, tints: [0xb4521a, 0x2f7a3e, 0x3e7aa0, 0xc23a5e, 0xd0942c, 0x7a4ab0, 0x5a2410] })
  kit.solid(bx, back + 0.2, barLen, 0.42, 0, 0.96)
  for (const i of [-1, 0, 1]) for (const y of [1.3, 1.95]) lights.push({ at: [bx + i * archW, fy + y, back + 0.5], color: new THREE.Color(1, 0.62, 0.38), power: 0.75, reach: 4, soft: true })

  // globes over the counter
  const pend = [-0.36, -0.12, 0.12, 0.36].map((u) => bx + u * barLen)
  glow('bar-pendant-glass', pend.map((x) => new THREE.SphereGeometry(0.1, 28, 20).translate(x, fy + 2.12, cz + 0.02)), new THREE.MeshStandardMaterial({ name: 'opal', color: 0x3a2c28, emissive: WARM, emissiveMap: painted(64, 128, opalShade), emissiveIntensity: 1.8, roughness: 0.15 }))
  add('bar-pendant-caps', pend.flatMap((x) => [turned([[0.056, -0.01], [0.058, 0.0], [0.04, 0.03], [0.014, 0.045], [0.012, 0.08], [0.004, 0.09]], x, fy + 2.205, cz + 0.02, 20), rod([x, fy + 2.29, cz + 0.02], [x, top, cz + 0.02], 0.003, 6), new THREE.TorusGeometry(0.102, 0.003, 6, 36).rotateX(Math.PI / 2).translate(x, fy + 2.12, cz + 0.02)]), brass)
  for (const x of pend) lights.push({ at: [x, fy + 2.1, cz + 0.02], color: WARM, power: 1.15, reach: 5 })

  // stools: round velvet seats in a shell of ribs on a brass trumpet foot
  const stoolX = Array.from({ length: 5 }, (_, i) => bx - half - 0.1 + ((2 * half + 0.2) * i) / 4)
  const sz = cz + 0.86
  const seat: THREE.BufferGeometry[] = []
  const foot: THREE.BufferGeometry[] = []
  for (const x of stoolX) {
    seat.push(turned([[0, 0.795], [0.12, 0.795], [0.18, 0.785], [0.2, 0.755], [0.19, 0.72], [0, 0.715]], x, fy, sz, 30))
    const ribs = rich ? 11 : 6
    for (let k = 0; k < ribs; k++) {
      const a = Math.PI * (0.08 + (0.84 * k) / (ribs - 1))
      seat.push(new THREE.CapsuleGeometry(0.028, 0.17, 5, 10).translate(x + Math.cos(a) * 0.2, fy + 0.88 + 0.03 * Math.sin(a), sz + Math.sin(a) * 0.2))
    }
    foot.push(turned([[0, 0], [0.2, 0], [0.204, 0.008], [0.16, 0.02], [0.06, 0.045], [0.026, 0.1], [0.02, 0.3], [0.022, 0.6], [0.05, 0.69], [0.12, 0.715]], x, fy, sz, 30), new THREE.TorusGeometry(0.15, 0.009, 8, 34).rotateX(Math.PI / 2).translate(x, fy + 0.27, sz), rod([x - 0.15, fy + 0.27, sz], [x + 0.15, fy + 0.27, sz], 0.007), rod([x, fy + 0.27, sz - 0.15], [x, fy + 0.27, sz + 0.15], 0.007))
    kit.solid(x, sz, 0.36, 0.36, 0.7, 0.8)
  }
  add('bar-stool-seats', seat, blush)
  add('bar-stool-brass', foot, brass)

  // --- 7. the lounge (near wall) ---------------------------------------------------------------------------------------------------------------
  const boothW = 3.1
  const bz = hz - 0.62
  const sofa: THREE.BufferGeometry[] = []
  const channels = rich ? 30 : 14
  // the back: a shallow curve of upright channels, turning forward at both ends
  const run = (u: number): [number, number, number] => {
    // u in −1…1 along the back; the last fifth on each side bends round
    const s = Math.abs(u)
    if (s < 0.678) return [(u / 0.678) * (boothW / 2 - 0.36), hz - 0.2, 0]
    const a = ((s - 0.678) / 0.322) * (Math.PI / 2)
    return [Math.sign(u) * (boothW / 2 - 0.36 + Math.sin(a) * 0.36), hz - 0.2 - (1 - Math.cos(a)) * 0.36, Math.sign(u) * a]
  }
  for (let i = 0; i < channels; i++) {
    const [x, z] = run(-1 + (2 * (i + 0.5)) / channels)
    const w = 3.51 / channels
    const tallBack = 0.88
    sofa.push(new THREE.CapsuleGeometry(w * 0.56, tallBack, 6, rich ? 12 : 8).translate(x, fy + 0.14 + tallBack / 2, z))
  }
  const pad = (boothW - 0.56) / 3
  for (const i of [-1, 0, 1]) sofa.push(cushion(pad - 0.012, 0.72, 0.15).rotateX(-Math.PI / 2).translate(i * pad, fy + 0.36, bz - 0.04), block(pad - 0.012, 0.13, 0.72, i * pad, fy + 0.31, bz - 0.04, 0.045))
  sofa.push(block(boothW - 0.5, 0.14, 0.68, 0, fy + 0.19, bz - 0.02, 0.02))
  const piping: THREE.BufferGeometry[] = []
  for (const i of [-1, 0, 1]) piping.push(rod([i * pad - pad / 2 + 0.05, fy + 0.368, bz - 0.402], [i * pad + pad / 2 - 0.05, fy + 0.368, bz - 0.402], 0.006, 6))
  add('vip-piping', piping, brass)
  add('vip-booth', sofa, blush)
  add('vip-booth-base', [block(boothW - 0.5, 0.08, 0.66, 0, fy + 0.08, bz - 0.02, 0.01), ...[-1, 0, 1].map((s) => block(0.06, 0.05, 0.5, s * (boothW / 2 - 0.4), fy + 0.025, bz, 0.004))], brass)
  add('vip-pillows', [-1.02, 0.98].map((x, i) => cushionPair(0.4, 0.4, 0.09).rotateX(0.35).rotateY(Math.PI + (i ? -0.25 : 0.3)).translate(x, fy + 0.66, hz - 0.5)), teal)
  add('vip-pillows-gold', [-0.72, 1.32].map((x, i) => cushionPair(0.32, 0.32, 0.08).rotateX(0.42).rotateZ(0.12).rotateY(Math.PI + (i ? -0.4 : 0.1)).translate(x, fy + 0.62, hz - 0.62)), velvet('vip-gold', 0xc78d34))
  kit.solid(0, bz, boothW - 0.4, 0.74, 0.1, 0.44)
  kit.solid(0, hz - 0.18, boothW - 0.4, 0.2, 0.3, 1.1)

  const tz = hz - 1.68
  add('vip-table', [turned([[0, 0.4], [0.44, 0.4], [0.46, 0.415], [0.46, 0.43], [0.44, 0.442], [0, 0.442]], 0, fy, tz, 48)], marbleMat)
  add('vip-table-brass', [turned([[0, 0], [0.26, 0], [0.262, 0.01], [0.12, 0.05], [0.07, 0.14], [0.08, 0.3], [0.2, 0.4]], 0, fy, tz, 36), new THREE.TorusGeometry(0.462, 0.008, 8, 56).rotateX(Math.PI / 2).translate(0, fy + 0.422, tz)], brass)
  kit.solid(0, tz, 0.9, 0.9, 0.38, 0.45)
  const ty = fy + 0.442
  add('vip-bucket', [turned([[0, 0.004], [0.075, 0.003], [0.08, 0.02], [0.098, 0.18], [0.106, 0.192], [0.106, 0.2], [0.094, 0.2], [0.074, 0.03], [0, 0.03]], 0.04, ty, tz - 0.02, 32), ...[-1, 1].map((s) => new THREE.TorusGeometry(0.026, 0.005, 8, 18).translate(0.04 + s * 0.108, ty + 0.15, tz - 0.02))], chrome)
  add('vip-champagne', turned([[0, 0], [0.042, 0.004], [0.044, 0.13], [0.036, 0.18], [0.018, 0.23], [0.0145, 0.28], [0.018, 0.284], [0.018, 0.3], [0, 0.302]], 0, 0, 0, 24).rotateZ(-0.3).translate(0.0, ty + 0.07, tz - 0.02), new THREE.MeshPhysicalMaterial({ name: 'champagne-glass', color: 0x1c5a2e, roughness: 0.05, clearcoat: 1 }))
  add('vip-champagne-foil', turned([[0.0155, 0.215], [0.02, 0.225], [0.0185, 0.304], [0, 0.306]], 0, 0, 0, 20).rotateZ(-0.3).translate(0.0, ty + 0.07, tz - 0.02), brass)
  if (rich) {
    const fl: [number, number, number][] = [[-0.2, ty, tz + 0.1], [-0.27, ty, tz - 0.05], [0.26, ty, tz + 0.12]]
    glow('vip-table-glasses', glasses(fl, 'flute', false, seg), crystal)
    add('vip-table-wine', fl.map(([x, y, z]) => turned([[0, 0.088], [0.018, 0.112], [0.023, 0.17], [0, 0.17]], x, y, z, seg)), new THREE.MeshPhysicalMaterial({ name: 'sparkling', color: 0xf0cf80, roughness: 0.05, clearcoat: 1, emissive: 0x8a6420, emissiveIntensity: 0.3 }))
  }
  // arm chairs; ottomans where the models never come
  const chairAt = [[-1.55, tz - 0.1, 1.15], [1.55, tz - 0.1, -1.15]] as const
  add('vip-ottomans', chairAt.map(([x, z]) => turned([[0, 0.42], [0.2, 0.42], [0.27, 0.4], [0.29, 0.36], [0.28, 0.08], [0, 0.08]], x, fy, z, 32)), teal)
  add('vip-ottoman-bases', chairAt.map(([x, z]) => new THREE.CylinderGeometry(0.27, 0.27, 0.07, 32).translate(x, fy + 0.035, z)), brass)
  kit.place('lounge', 'vip-chairs', chairAt.map(([x, z, turn]) => ({ at: [x, fy, z] as const, turn: turn, scale: 0.86 })), { standIn: ['vip-ottomans', 'vip-ottoman-bases'], tweak: (m) => m.color.setRGB(2.1, 1.9, 2.0) })
  for (const [x, z] of chairAt) kit.solid(x, z, 0.62, 0.62, 0.15, 0.55)

  // velvet ropes, sagging between brass posts
  const posts2: THREE.BufferGeometry[] = []
  const ropes: THREE.BufferGeometry[] = []
  for (const s of [-1, 1]) {
    const pts = [[s * (hx - 1.62), hz - 2.55], [s * (hx - 0.86), hz - 2.42], [s * (hx - 0.16), hz - 2.5]] as const
    for (const [x, z] of pts) posts2.push(turned([[0, 0], [0.13, 0], [0.135, 0.012], [0.05, 0.034], [0.02, 0.06], [0.018, 0.84], [0.03, 0.86], [0.03, 0.89], [0.02, 0.905], [0.036, 0.94], [0.036, 0.965], [0, 0.99]], x, fy, z, 22))
    for (let i = 0; i < 2; i++) {
      const [x0, z0] = pts[i]!
      const [x1, z1] = pts[i + 1]!
      ropes.push(tube(Array.from({ length: 9 }, (_, k) => {
        const u = k / 8
        return [x0 + (x1 - x0) * u, fy + 0.85 - 0.62 * u * (1 - u), z0 + (z1 - z0) * u] as const
      }), 0.016, false, 10, 30))
    }
  }
  add('vip-stanchions', posts2, brass)
  add('vip-ropes', ropes, velvet('vip-rope', 0xa3173c))

  // floor lamps: stacked opal globes on a stem
  const lampAt = [[-boothW / 2 - 0.42, hz - 0.42], [boothW / 2 + 0.42, hz - 0.42]] as const
  add('vip-totem-brass', lampAt.flatMap(([x, z]) => [turned([[0, 0], [0.16, 0], [0.165, 0.012], [0.05, 0.03], [0.014, 0.06], [0.012, 1.36], [0.05, 1.37], [0.052, 1.39]], x, fy, z, 26), new THREE.TorusGeometry(0.15, 0.007, 8, 36).rotateX(Math.PI / 2).translate(x, fy + 1.52, z)]), brass)
  glow('vip-totem-globes', lampAt.map(([x, z]) => new THREE.SphereGeometry(0.142, 30, 22).translate(x, fy + 1.52, z)), new THREE.MeshStandardMaterial({ name: 'totem-globe', color: 0x3a2c28, emissive: WARM, emissiveMap: painted(64, 128, opalShade), emissiveIntensity: 1.7, roughness: 0.15 }))
  for (const [x, z] of lampAt) lights.push({ at: [x, fy + 1.52, z - 0.1], color: WARM, power: 1.15, reach: 5.5, soft: true })

  // neon over the sofa: a flamingo under a palm, and the name of the night
  const plate = (geo: THREE.BufferGeometry, x = 0, y = 2.02) => hang(geo, 's', x, fy + y, room, 0.02)
  const flamingo = plate(neonShape(FLAMINGO.map((s) => ({ ...s, pts: s.pts.map(([x, y]) => [x * 0.95 - 0.86, y * 0.95] as const) })), 0.0085, 0.03))
  const palm = plate(neonShape(PALM.map((s) => ({ ...s, pts: s.pts.map(([x, y]) => [x + 0.92, y] as const) })), 0.008, 0.03))
  const signPink = pinkLed.clone()
  signPink.emissiveIntensity = 3.6
  signPink.color.setRGB(0, 0, 0)
  const signCyan = cyanLed.clone()
  signCyan.emissiveIntensity = 3.0
  signCyan.color.setRGB(0, 0, 0)
  glow('vip-neon-pink', [flamingo, plate(neonText('MIAMI', 0.2, 0.009, 0.03, 0.16), 0.0, 2.1)], signPink)
  glow('vip-neon-cyan', [palm, plate(neonText('NIGHTS', 0.13, 0.0075, 0.03, 0.16), 0.02, 1.84)], signCyan)
  add('vip-neon-pins', [plate(neonPins([[-0.86, 0.1], [-0.8, -0.2], [0.92, 0.1], [0.93, -0.25], [-0.3, 0.1], [0.3, 0.1]]))], bronze)
  lights.push({ at: [0.75, fy + 2.0, hz - 0.3], color: PINK, power: 1.0, reach: 4.5, soft: true }, { at: [-0.85, fy + 2.0, hz - 0.3], color: CYAN, power: 0.8, reach: 4.5, soft: true }, { at: [0, fy + 2.1, hz - 0.3], color: PINK, power: 0.8, reach: 4, soft: true })

  // --- 8. plants ----------------------------------------------------------------------------------------------------------------------------------
  const pots: [number, number, number][] = [[-hx + 0.5, -hz + 0.52, 0.4], [hx - 0.5, -hz + 0.52, 2.2], [-hx + 0.5, hz - 0.5, 3.6], [hx - 0.5, hz - 0.5, 5.1]]
  const allPots: THREE.BufferGeometry[] = []
  const allRims: THREE.BufferGeometry[] = []
  const allFronds: THREE.BufferGeometry[] = []
  for (const [x, z, a] of pots) {
    allPots.push(turned([[0, 0.02], [0.17, 0], [0.2, 0.03], [0.26, 0.3], [0.27, 0.44], [0.25, 0.46], [0.235, 0.42], [0, 0.41]], x, fy, z, 28))
    allRims.push(new THREE.TorusGeometry(0.262, 0.01, 8, 40).rotateX(Math.PI / 2).translate(x, fy + 0.45, z), new THREE.TorusGeometry(0.205, 0.008, 8, 40).rotateX(Math.PI / 2).translate(x, fy + 0.05, z))
    allFronds.push(...palmLeaves(x, fy + 0.42, z, a, detailed ? 13 : rich ? 9 : 6, detailed))
  }
  add('palm-pots', allPots, new THREE.MeshPhysicalMaterial({ name: 'deco-pot', color: 0x17636e, roughness: 0.2, clearcoat: 1 }))
  add('palm-rims', allRims, brass)
  add('palm-fronds', allFronds, new THREE.MeshPhysicalMaterial({ name: 'palm-leaf', color: 0x2f8a4c, roughness: 0.42, clearcoat: 0.25, side: THREE.DoubleSide }))
  kit.place('plant-wide', 'palm-monstera', [{ at: [hx - 0.52, fy, 1.72 + (winW - 4.5) / 2 + 0.55], turn: 1, scale: 0.95 }, { at: [-hx + 0.42, fy, -2.35], turn: 2.6, scale: 0.9 }], { heavy: true })
  kit.place('brassvase', 'palm-vase', [{ at: [hx - 0.12, winY - winH / 2 - 0.08, -winW / 2 + 0.3], scale: 0.55 }, { at: [hx - 0.12, winY - winH / 2 - 0.08, winW / 2 - 0.3], scale: 0.55 }], { together: true, fixed: true })

  // the table lamp's spill
  lights.push({ at: [0, 1.25, 0], color: new THREE.Color(0.92, 0.95, 1), power: 6, aim: [0, -1, 0], cone: 0.12, reach: 8 })
  kit.fixed('floor*', 'walls', 'panelling', 'dado-brass', 'ceiling*', 'neon-cove*', 'wall-*', 'miami-skyline', 'skyline-*', 'dj-eq*', 'dj-speaker*', 'bar-cabinet*', 'miami-backdrop', 'backdrop-frame', 'bar-shelves', 'shelf-rails', 'bar-bottle*', 'vip-neon*')
  // --- 9. live lights: only the ones that change colour; the warm lamps are worked out beforehand ----------------------------
  if (q !== 'low') {
    const pinkLight = new THREE.PointLight(PINK, 2.0, 8.5, 2)
    pinkLight.name = 'miami-light-pink'
    pinkLight.position.set(-1.2, fy + 2.35, wallZ + 1.6)
    g.add(pinkLight)

    const cyanLight = new THREE.PointLight(CYAN, 2.0, 9.0, 2)
    cyanLight.name = 'miami-light-cyan'
    cyanLight.position.set(hx - 0.7, fy + 2.25, 0.2)
    g.add(cyanLight)

    const djAccent = new THREE.PointLight(AMBER, 1.15, 7.5, 2)
    djAccent.name = 'miami-light-sunset'
    djAccent.position.set(-hx + 0.85, fy + 2.35, 0)
    g.add(djAccent)

    // The coloured club lights follow the light show: each takes a tube's hue, pumps on the beat and
    // drifts slowly round its spot, so colour moves across walls, floor and furniture. The warm lamps
    // stay as they are.
    const show = [
      { light: pinkLight, base: PINK, lane: 1, level: 3.2, home: pinkLight.position.clone(), sweep: [.9, .25, .6] },
      { light: cyanLight, base: CYAN, lane: 5, level: 3.2, home: cyanLight.position.clone(), sweep: [.35, .2, 1.1] },
      { light: djAccent, base: AMBER, lane: 3, level: 2.4, home: djAccent.position.clone(), sweep: [.25, .15, .9] },
    ] as const
    const hue = new THREE.Color()
    discoHooks.push((time, strength) => {
      const drop = discoDrop(time)
      for (const [i, s] of show.entries()) {
        discoColor(time, s.lane, hue)
        s.light.color.copy(s.base).lerp(hue, strength)
        const pump = .55 + .85 * discoPulse(time, s.lane) + .9 * drop
        s.light.intensity = s.level * (1 + (pump - 1) * strength)
        const a = time * (.21 + i * .05) + i * 2.1
        s.light.position.set(
          s.home.x + Math.sin(a) * s.sweep[0] * strength,
          s.home.y + Math.sin(a * 1.3) * s.sweep[1] * strength,
          s.home.z + Math.cos(a * .8) * s.sweep[2] * strength,
        )
      }
    })
  }

  // --- 10. Moving-head beams through the haze (high and ultra) ------------------------------------------------
  if (detailed) {
    const beamGeo = new THREE.ConeGeometry(.34, 3.4, 24, 1, true).translate(0, -1.7, 0).rotateX(-Math.PI / 2)
    const heads = [
      { x: -hx + .5, z: -hz + .5, lane: 0 },
      { x: -hx + .5, z: hz - .5, lane: 2 },
      { x: hx - .5, z: -hz + .5, lane: 4 },
      { x: hx - .5, z: hz - .5, lane: 6 },
    ]
    const beams = heads.map(({ x, z, lane }) => {
      const material = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: { tint: { value: new THREE.Color() }, level: { value: 0 } },
        vertexShader: `
          varying float along;
          varying vec3 vNormalV, vViewV;
          void main() {
            along = position.z / 3.4;
            vec4 mv = modelViewMatrix * vec4(position, 1.);
            vNormalV = normalize(normalMatrix * normal);
            vViewV = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          uniform vec3 tint;
          uniform float level;
          varying float along;
          varying vec3 vNormalV, vViewV;
          void main() {
            // Soft edges: a beam is brightest where you look through most of its haze.
            float edge = pow(abs(dot(normalize(vNormalV), normalize(vViewV))), 1.6);
            float fall = (1. - smoothstep(.0, 1., along)) * smoothstep(.0, .06, along);
            gl_FragColor = vec4(tint * level * edge * fall, 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      })
      const beam = new THREE.Mesh(beamGeo, material)
      beam.name = 'wash-disco-beam'
      beam.userData[SKIP_OVERRIDE] = true
      beam.renderOrder = 4
      beam.position.set(x, fy + ROOM_H - .2, z)
      g.add(beam)
      return { beam, material, lane, x, z }
    })
    add('disco-heads', mergeGeometries(heads.map(({ x, z }) =>
      box(.16, .14, .16, x, fy + ROOM_H - .14, z)))!, bronze, { cast: false, receive: false })
    const aim = new THREE.Vector3()
    discoHooks.push((time, strength) => {
      for (const [i, b] of beams.entries()) {
        // Sweep along the walls and the floor round the table, never across the playing surface.
        const a = time * (.33 + i * .04) + i * 1.57
        const ax = Math.sign(b.x) * (hx - .3 - .9 * (.5 + .5 * Math.sin(a * .7)))
        const az = -b.z * .6 + Math.sin(a) * hz * .4
        aim.set(ax, fy + .2 + 1.2 * (.5 + .5 * Math.sin(a * 1.3 + 1)), az)
        b.beam.lookAt(aim)
        discoColor(time, b.lane, b.material.uniforms.tint!.value as THREE.Color)
        const pump = .35 + .65 * discoPulse(time, b.lane) + .8 * discoDrop(time)
        b.material.uniforms.level!.value = .17 * pump * strength
      }
    })
  }
  return kit.finish()
}
