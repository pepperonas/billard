import { ROOM_GAP } from './room-space.ts'
import { discoColor, discoDrop, discoPulse, flowingNeon, NEON_BLADE_U, type RoomMotion } from './room-light.ts'
import { detailBatch } from './room-detail.ts'
import { SKIP_OVERRIDE } from './post.ts'
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Table } from '../../../shared/sim/index.ts'
import type { Quality } from './quality.ts'
import { metreUV, type RoomDeps } from './room.ts'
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
const SHELVES = [1.22, 1.58, 1.94, 2.28]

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

/** Honed dark basalt/terrazzo stone floor with organic mineral grain & subtle brushed-brass tile joints. */
export function miamiFloorTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512)
  const r = rand(305)
  g.fillStyle = '#121018'
  g.fillRect(0, 0, 512, 512)

  // soft cloudy mineral patches for natural stone depth
  for (let i = 0; i < 60; i++) {
    const x = r() * 512
    const y = r() * 512
    const rad = 28 + r() * 68
    const gr = g.createRadialGradient(x, y, 2, x, y, rad)
    gr.addColorStop(0, r() > 0.5 ? 'rgba(34, 28, 44, 0.22)' : 'rgba(10, 8, 16, 0.26)')
    gr.addColorStop(1, 'rgba(18, 16, 24, 0)')
    g.fillStyle = gr
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }

  // fine terrazzo aggregate chips
  const flecks = ['#1b1824', '#231f2e', '#171a22', '#2b2434', '#332c36', '#3d3430']
  for (let i = 0; i < 1600; i++) {
    g.fillStyle = flecks[Math.floor(r() * flecks.length)]!
    const x = r() * 512
    const y = r() * 512
    const s = 1 + r() * 2.8
    g.fillRect(x, y, s, s * (0.7 + r() * 0.6))
  }

  // subtle dark stone tile seams + ultra-fine brass inlay lines
  g.strokeStyle = 'rgba(0, 0, 0, 0.45)'
  g.lineWidth = 2.5
  for (let p = 0; p < 512; p += 256) {
    g.beginPath()
    g.moveTo(p, 0)
    g.lineTo(p, 512)
    g.stroke()
    g.beginPath()
    g.moveTo(0, p)
    g.lineTo(512, p)
    g.stroke()
  }
  g.strokeStyle = 'rgba(204, 164, 102, 0.14)'
  g.lineWidth = 1
  for (let p = 0; p < 512; p += 256) {
    g.beginPath()
    g.moveTo(p + 1, 0)
    g.lineTo(p + 1, 512)
    g.stroke()
    g.beginPath()
    g.moveTo(0, p + 1)
    g.lineTo(512, p + 1)
    g.stroke()
  }

  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(4, 4)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Dark Nero Marquina veined marble texture for bar countertop and VIP cocktail table. */
function miamiMarbleTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512)
  const r = rand(412)
  g.fillStyle = '#0e0d12'
  g.fillRect(0, 0, 512, 512)

  // subtle charcoal tonal clouds
  for (let i = 0; i < 40; i++) {
    const x = r() * 512
    const y = r() * 512
    const rad = 35 + r() * 90
    const gr = g.createRadialGradient(x, y, 2, x, y, rad)
    gr.addColorStop(0, 'rgba(30, 28, 38, 0.25)')
    gr.addColorStop(1, 'rgba(14, 13, 18, 0)')
    g.fillStyle = gr
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }

  // organic meandering white & subtle warm-gold calcite veins
  for (let v = 0; v < 18; v++) {
    let x = r() * 512
    let y = r() * 512
    const gold = v % 4 === 0
    g.strokeStyle = gold ? 'rgba(198, 162, 108, 0.16)' : 'rgba(215, 212, 224, 0.14)'
    g.lineWidth = 0.7 + r() * 1.6
    g.beginPath()
    g.moveTo(x, y)
    let angle = r() * Math.PI * 2
    for (let s = 0; s < 26; s++) {
      angle += (r() - 0.5) * 0.75
      x += Math.cos(angle) * (10 + r() * 14)
      y += Math.sin(angle) * (10 + r() * 14)
      g.lineTo(x, y)
    }
    g.stroke()
  }

  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(2, 1)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Dark Venetian plaster / architectural microcement wall texture. */
function miamiPlasterTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512)
  const r = rand(519)
  g.fillStyle = '#14101b'
  g.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 120; i++) {
    const x = r() * 512
    const y = r() * 512
    const rad = 20 + r() * 70
    const gr = g.createRadialGradient(x, y, 2, x, y, rad)
    gr.addColorStop(0, r() > 0.5 ? 'rgba(32, 25, 44, 0.16)' : 'rgba(9, 7, 14, 0.22)')
    gr.addColorStop(1, 'rgba(20, 16, 27, 0)')
    g.fillStyle = gr
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(3, 2)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/**
 * Luxury Miami Beach backbar panel: smoked ribbed architectural glass & backlit honey-onyx recess
 * with soft indirect shelf grazing light (warm amber + subtle magenta/cyan club aura).
 */
export function miamiBackdropTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(1024, 512)
  const r = rand(808)

  // Deep smoked architectural bronze/obsidian base
  const bg = g.createLinearGradient(0, 0, 0, 512)
  bg.addColorStop(0, '#0f0a14')
  bg.addColorStop(0.5, '#19101c')
  bg.addColorStop(1, '#0d0912')
  g.fillStyle = bg
  g.fillRect(0, 0, 1024, 512)

  // Backlit honey-onyx / warm amber center arch glow
  const onyx = g.createRadialGradient(512, 240, 30, 512, 260, 440)
  onyx.addColorStop(0, 'rgba(255, 178, 96, 0.34)')
  onyx.addColorStop(0.45, 'rgba(186, 72, 118, 0.22)')
  onyx.addColorStop(0.8, 'rgba(42, 16, 54, 0.12)')
  onyx.addColorStop(1, 'rgba(12, 8, 18, 0)')
  g.fillStyle = onyx
  g.fillRect(0, 0, 1024, 512)

  // Subtle organic backlit stone veining in the center panel
  for (let v = 0; v < 24; v++) {
    let x = 140 + r() * 744
    let y = r() * 512
    g.strokeStyle = v % 3 === 0 ? 'rgba(255, 210, 148, 0.08)' : 'rgba(20, 10, 18, 0.18)'
    g.lineWidth = 1.5 + r() * 4
    g.beginPath()
    g.moveTo(x, y)
    let ang = (r() - 0.5) * 0.8
    for (let s = 0; s < 14; s++) {
      ang += (r() - 0.5) * 0.45
      x += Math.cos(ang) * 24
      y += Math.sin(ang) * 16
      g.lineTo(x, y)
    }
    g.stroke()
  }

  // Subtle smoked fluted/ribbed architectural mirror flutes (vertical light-catching reeds)
  for (let x = 0; x < 1024; x += 14) {
    const flute = g.createLinearGradient(x, 0, x + 14, 0)
    flute.addColorStop(0, 'rgba(0, 0, 0, 0.36)')
    flute.addColorStop(0.35, 'rgba(255, 230, 200, 0.05)')
    flute.addColorStop(0.7, 'rgba(255, 255, 255, 0.02)')
    flute.addColorStop(1, 'rgba(0, 0, 0, 0.34)')
    g.fillStyle = flute
    g.fillRect(x, 0, 14, 512)
  }

  // Soft realistic warm LED shelf grazing bands behind each bottle tier
  for (const [idx, y] of [392, 290, 188, 92].entries()) {
    const glow = g.createLinearGradient(0, y - 48, 0, y + 18)
    glow.addColorStop(0, 'rgba(255, 195, 130, 0)')
    glow.addColorStop(0.55, idx === 3 ? 'rgba(232, 40, 124, 0.22)' : 'rgba(255, 190, 120, 0.34)')
    glow.addColorStop(0.88, idx === 0 ? 'rgba(0, 216, 232, 0.18)' : 'rgba(255, 224, 175, 0.48)')
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)')
    g.fillStyle = glow
    g.fillRect(24, y - 48, 976, 66)
  }

  // Subtle Art Deco recessed brass arch hairline borders
  g.strokeStyle = 'rgba(218, 174, 104, 0.28)'
  g.lineWidth = 3
  g.strokeRect(20, 18, 984, 476)
  g.beginPath()
  g.arc(512, 270, 220, Math.PI, 0)
  g.stroke()

  // Soft edge vignette so the backbar recedes naturally into the shadow of the cabinet
  const vig = g.createRadialGradient(512, 256, 260, 512, 256, 590)
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)')
  vig.addColorStop(1, 'rgba(4, 2, 8, 0.72)')
  g.fillStyle = vig
  g.fillRect(0, 0, 1024, 512)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Realistic luxury spirit bottle label texture (ivory/cream paper with gold trim & dark serif bands). */
function miamiBottleLabelTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256, 128)
  g.fillStyle = '#e7dcc8'
  g.fillRect(0, 0, 256, 128)
  // thin metallic gold inner border
  g.strokeStyle = '#b9904c'
  g.lineWidth = 4
  g.strokeRect(8, 8, 240, 112)
  // dark header band & emblem
  g.fillStyle = '#1b1614'
  g.fillRect(20, 22, 216, 22)
  g.fillStyle = '#c9a05c'
  g.beginPath()
  g.arc(128, 66, 14, 0, Math.PI * 2)
  g.fill()
  // typographic lines
  g.fillStyle = '#2d2420'
  g.fillRect(54, 88, 148, 6)
  g.fillStyle = '#6c5a48'
  g.fillRect(76, 100, 104, 4)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Photorealistic Miami / Brickell night skyline with atmospheric haze, lit high-rises & water reflections. */
export function miamiSkylineTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(1024, 512)
  const r = rand(606)

  // humid coastal twilight sky
  const sky = g.createLinearGradient(0, 0, 0, 345)
  sky.addColorStop(0, '#060511')
  sky.addColorStop(0.45, '#120d26')
  sky.addColorStop(0.76, '#2b1433')
  sky.addColorStop(0.94, '#59233c')
  sky.addColorStop(1, '#7a3444')
  g.fillStyle = sky
  g.fillRect(0, 0, 1024, 345)

  // subtle distant stars & coastal horizon haze
  g.fillStyle = 'rgba(230, 235, 255, 0.45)'
  for (let i = 0; i < 45; i++) g.fillRect(r() * 1024, r() * 140, 1.2, 1.2)

  // background distant skyline silhouette (atmospheric depth)
  g.fillStyle = '#110d20'
  for (let x = 0; x < 1024; x += 28 + Math.floor(r() * 34)) {
    const w = 24 + Math.floor(r() * 44)
    const h = 45 + Math.floor(r() * 120)
    g.fillRect(x, 345 - h, w, h)
  }

  // main waterfront skyscrapers
  const crownCols = ['rgba(232, 40, 124, 0.85)', 'rgba(0, 216, 232, 0.8)', 'rgba(255, 184, 108, 0.85)', 'rgba(210, 225, 255, 0.75)']
  const towers: { x: number; w: number; h: number; crown: string }[] = []
  let x = 14
  while (x < 1004) {
    const w = 32 + Math.floor(r() * 52)
    const h = 80 + Math.floor(r() * 185)
    const y = 345 - h
    const crown = crownCols[Math.floor(r() * crownCols.length)]!
    towers.push({ x, w, h, crown })

    // building body with subtle vertical glass facade gradient
    const bGrad = g.createLinearGradient(x, y, x + w, y)
    bGrad.addColorStop(0, '#0a0914')
    bGrad.addColorStop(0.6, '#141322')
    bGrad.addColorStop(1, '#090812')
    g.fillStyle = bGrad
    g.fillRect(x, y, w, h)

    // architectural rooftop light strip (subtle, realistic)
    g.fillStyle = crown
    g.fillRect(x + 2, y + 2, w - 4, 2)
    if (r() > 0.62) {
      g.fillStyle = '#0c0b16'
      g.fillRect(x + w * 0.44, y - 22, w * 0.12, 22)
      g.fillStyle = 'rgba(255, 70, 70, 0.9)'
      g.fillRect(x + w * 0.49, y - 26, 2, 2) // aviation beacon
    }

    // realistic condo/office floor bands & warm/cool windows
    for (let wy = y + 10; wy < 338; wy += 9) {
      const floorLit = r() > 0.25
      if (!floorLit) continue
      for (let wx = x + 4; wx < x + w - 6; wx += 6) {
        if (r() > 0.42) {
          g.fillStyle =
            r() > 0.88
              ? 'rgba(180, 228, 255, 0.55)'
              : r() > 0.35
                ? 'rgba(255, 224, 172, 0.68)'
                : 'rgba(255, 190, 128, 0.42)'
          g.fillRect(wx, wy, 3.5, 4.5)
        }
      }
    }
    x += w + 5 + Math.floor(r() * 16)
  }

  // Biscayne Bay water with soft vertical light reflections under each tower
  const water = g.createLinearGradient(0, 345, 0, 512)
  water.addColorStop(0, '#130e22')
  water.addColorStop(0.5, '#0b0916')
  water.addColorStop(1, '#06050d')
  g.fillStyle = water
  g.fillRect(0, 345, 1024, 167)

  for (const t of towers) {
    const cx = t.x + t.w / 2
    const refH = Math.min(150, t.h * 0.65)
    for (let ry = 348; ry < 348 + refH; ry += 4) {
      const fade = 1 - (ry - 348) / refH
      const ripple = (r() - 0.5) * 14
      const rw = t.w * (0.35 + r() * 0.45)
      g.fillStyle = r() > 0.72 ? t.crown : 'rgba(255, 212, 155, 0.35)'
      g.globalAlpha = fade * (0.08 + r() * 0.16)
      g.fillRect(cx - rw / 2 + ripple, ry, rw, 2)
    }
  }
  g.globalAlpha = 1

  // subtle diagonal architectural window glass reflection
  const sheen = g.createLinearGradient(0, 0, 1024, 512)
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.04)')
  sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0)')
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0.03)')
  g.fillStyle = sheen
  g.fillRect(0, 0, 1024, 512)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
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

/** Organic multi-tiered indoor palm in a honed dark stone & brass planter. */
function palmPlanterGeos(x: number, fy: number, z: number): {
  pot: THREE.BufferGeometry[]
  rim: THREE.BufferGeometry[]
  fronds: THREE.BufferGeometry[]
} {
  const pot: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.24, 0.17, 0.56, 16).translate(x, fy + 0.28, z),
    new THREE.CylinderGeometry(0.026, 0.04, 0.5, 8).translate(x, fy + 0.78, z),
  ]
  const rim: THREE.BufferGeometry[] = [
    new THREE.TorusGeometry(0.24, 0.012, 8, 20).rotateX(Math.PI / 2).translate(x, fy + 0.56, z),
    new THREE.TorusGeometry(0.2, 0.008, 6, 20).rotateX(Math.PI / 2).translate(x, fy + 0.28, z),
  ]
  const fronds: THREE.BufferGeometry[] = []
  for (let tier = 0; tier < 2; tier++) {
    const count = tier === 0 ? 7 : 6
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + tier * 0.48
      const tilt = tier === 0 ? 0.78 + (i % 2) * 0.14 : 0.44 + (i % 2) * 0.12
      const len = tier === 0 ? 0.76 : 0.6
      const leaf = new THREE.ConeGeometry(0.095, len, 5, 1)
        .scale(1, 1, 0.14)
        .translate(0, len * 0.5, 0)
        .rotateX(tilt)
        .rotateY(a)
        .translate(x, fy + (tier === 0 ? 0.78 : 0.98), z)
      fronds.push(leaf)
    }
  }
  return { pot, rim, fronds }
}

/** Realistic thin crystal martini glass (separate outer glass & inner liquid meniscus). */
function martiniParts(x: number, y: number, z: number): { glass: THREE.BufferGeometry; liquid: THREE.BufferGeometry; coaster: THREE.BufferGeometry } {
  const glass = new THREE.LatheGeometry(
    [
      [0, 0.003],
      [0.036, 0.003],
      [0.036, 0.007],
      [0.005, 0.013],
      [0.004, 0.088],
      [0.048, 0.142],
      [0.046, 0.144],
      [0.004, 0.094],
      [0, 0.094],
    ].map(([rx, ry]) => new THREE.Vector2(rx, ry)),
    16,
  ).translate(x, y, z)

  const liquid = new THREE.LatheGeometry(
    [
      [0, 0.097],
      [0.036, 0.131],
      [0, 0.131],
    ].map(([rx, ry]) => new THREE.Vector2(rx, ry)),
    14,
  ).translate(x, y, z)

  const coaster = new THREE.CylinderGeometry(0.048, 0.048, 0.004, 16).translate(x, y + 0.002, z)
  return { glass, liquid, coaster }
}

/** Realistic lowball / Old Fashioned rocks glass with amber liquid. */
function rocksGlassParts(x: number, y: number, z: number): { glass: THREE.BufferGeometry; liquid: THREE.BufferGeometry; coaster: THREE.BufferGeometry } {
  const glass = new THREE.LatheGeometry(
    [
      [0, 0.003],
      [0.036, 0.003],
      [0.038, 0.092],
      [0.035, 0.092],
      [0.033, 0.016],
      [0, 0.016],
    ].map(([rx, ry]) => new THREE.Vector2(rx, ry)),
    16,
  ).translate(x, y, z)
  const liquid = new THREE.CylinderGeometry(0.033, 0.032, 0.042, 14).translate(x, y + 0.038, z)
  const coaster = new THREE.CylinderGeometry(0.048, 0.048, 0.004, 16).translate(x, y + 0.002, z)
  return { glass, liquid, coaster }
}

export function buildMiamiRoom(t: Table, q: Quality, deps: RoomDeps): THREE.Group {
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

  // Shared photorealistic architectural materials
  const wood = deps.surface('wood', q, 1.1)
  const marbleMap = miamiMarbleTexture()
  const plasterMap = miamiPlasterTexture()

  const brassMat = new THREE.MeshStandardMaterial({ name: 'miami-brass', color: 0xc99c58, metalness: 0.9, roughness: 0.24 })
  const darkBronzeMat = new THREE.MeshStandardMaterial({ name: 'miami-bronze', color: 0x2b231d, metalness: 0.82, roughness: 0.34 })
  const chromeMat = new THREE.MeshStandardMaterial({ name: 'miami-chrome', color: 0xaab2c4, metalness: 0.94, roughness: 0.14 })
  const marbleMat = new THREE.MeshPhysicalMaterial({
    name: 'miami-marble',
    color: 0xffffff,
    map: marbleMap,
    roughness: 0.14,
    metalness: 0.05,
    clearcoat: 0.92,
    clearcoatRoughness: 0.08,
  })
  const darkWalnutMat = new THREE.MeshPhysicalMaterial({
    name: 'miami-walnut',
    color: 0x2c1c16,
    map: wood.map,
    roughness: 0.44,
    clearcoat: 0.45,
    clearcoatRoughness: 0.25,
  })
  const leatherMat = new THREE.MeshPhysicalMaterial({
    name: 'miami-leather',
    color: 0x1e1318,
    roughness: 0.46,
    metalness: 0.04,
    clearcoat: 0.22,
    clearcoatRoughness: 0.48,
  })
  const crystalGlassMat = new THREE.MeshPhysicalMaterial({
    name: 'miami-crystal',
    color: 0xdbe6f2,
    transparent: true,
    opacity: 0.34,
    roughness: 0.04,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    depthWrite: false,
    side: THREE.DoubleSide,
  })

  // Restrained, cinematic architectural LED strips (no harsh cartoon neon bars)
  const pinkLedMat = new THREE.MeshStandardMaterial({ name: 'neon-pink', color: 0x1a0812, emissive: PINK, emissiveIntensity: 2.5 })
  const cyanLedMat = new THREE.MeshStandardMaterial({ name: 'neon-cyan', color: 0x06161a, emissive: CYAN, emissiveIntensity: 2.1 })
  const warmLedMat = new THREE.MeshStandardMaterial({ name: 'led-warm', color: 0x1a120a, emissive: WARM, emissiveIntensity: 2.4 })

  // --- 1. Honed dark stone/terrazzo floor + brushed brass border framing the table ----------------------------
  const floorMap = miamiFloorTexture()
  add(
    'floor',
    new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(-Math.PI / 2).translate(0, fy, 0),
    new THREE.MeshPhysicalMaterial({
      name: 'miami-floor',
      color: 0xffffff,
      map: floorMap,
      roughness: 0.32,
      metalness: 0.08,
      clearcoat: 0.55,
      clearcoatRoughness: 0.24,
    }),
    { cast: false, receive: false },
  )
  const d = tableDims(t)
  const fw = t.length + 2 * d.rail + 1.1
  const fd = t.width + 2 * d.rail + 1.1
  const floorInlay = mergeGeometries([
    box(fw, 0.003, 0.028, 0, fy + 0.0015, -fd / 2),
    box(fw, 0.003, 0.028, 0, fy + 0.0015, fd / 2),
    box(0.028, 0.003, fd, -fw / 2, fy + 0.0015, 0),
    box(0.028, 0.003, fd, fw / 2, fy + 0.0015, 0),
  ])!
  add('floor-inlay', floorInlay, brassMat, { cast: false, receive: false })
  add(
    'floor-shadow',
    new THREE.PlaneGeometry(t.length + 2 * d.rail + 0.9, t.width + 2 * d.rail + 0.7).rotateX(-Math.PI / 2).translate(0, fy + 0.003, 0),
    new THREE.MeshBasicMaterial({
      name: 'floor-shadow',
      color: 0x050308,
      alphaMap: deps.softRect?.() ?? null,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    { cast: false, receive: false },
  )

  // --- 2. Venetian-plaster walls, dark walnut wainscot & stepped coffered ceiling -----------------------------
  const yc = fy + ROOM_H / 2
  const wallGeo = mergeGeometries([
    new THREE.PlaneGeometry(2 * hx, ROOM_H).translate(0, yc, -hz),
    new THREE.PlaneGeometry(2 * hx, ROOM_H).rotateY(Math.PI).translate(0, yc, hz),
    new THREE.PlaneGeometry(2 * hz, ROOM_H).rotateY(Math.PI / 2).translate(-hx, yc, 0),
    new THREE.PlaneGeometry(2 * hz, ROOM_H).rotateY(-Math.PI / 2).translate(hx, yc, 0),
    new THREE.PlaneGeometry(2 * hx, 2 * hz).rotateX(Math.PI / 2).translate(0, fy + ROOM_H, 0),
  ])!
  add('walls', wallGeo, new THREE.MeshStandardMaterial({ name: 'miami-wall', color: 0xffffff, map: plasterMap, roughness: 0.88 }))

  const ph = 1.02
  const pd = 0.032
  const panel = mergeGeometries([
    box(2 * hx, ph, pd, 0, fy + ph / 2, -hz + pd / 2),
    box(2 * hx, ph, pd, 0, fy + ph / 2, hz - pd / 2),
    box(pd, ph, 2 * hz, -hx + pd / 2, fy + ph / 2, 0),
    box(pd, ph, 2 * hz, hx - pd / 2, fy + ph / 2, 0),
  ])!
  add('panelling', panel, darkWalnutMat)

  // slim brushed-brass dado rail capping the walnut wainscot
  const dadoBrass = mergeGeometries([
    box(2 * hx, 0.022, 0.044, 0, fy + ph + 0.011, -hz + 0.022),
    box(2 * hx, 0.022, 0.044, 0, fy + ph + 0.011, hz - 0.022),
    box(0.044, 0.022, 2 * hz, -hx + 0.022, fy + ph + 0.011, 0),
    box(0.044, 0.022, 2 * hz, hx - 0.022, fy + ph + 0.011, 0),
  ])!
  add('dado-brass', dadoBrass, brassMat)

  // coffered ceiling beams & architectural pilasters
  const beams: THREE.BufferGeometry[] = [
    box(2 * hx, 0.14, 0.24, 0, fy + ROOM_H - 0.07, -hz + 0.12),
    box(2 * hx, 0.14, 0.24, 0, fy + ROOM_H - 0.07, hz - 0.12),
    box(0.24, 0.14, 2 * hz, -hx + 0.12, fy + ROOM_H - 0.07, 0),
    box(0.24, 0.14, 2 * hz, hx - 0.12, fy + ROOM_H - 0.07, 0),
    box(2 * hx, 0.09, 0.15, 0, fy + ROOM_H - 0.045, -hz * 0.45),
    box(2 * hx, 0.09, 0.15, 0, fy + ROOM_H - 0.045, hz * 0.45),
  ]
  for (let x = -hx + 1.2; x <= hx - 1.2; x += 1.8) beams.push(box(0.11, ROOM_H, 0.065, x, yc, hz - 0.032))
  for (const sx of [-1, 1]) {
    for (const z of [-hz + 0.9, hz - 0.9]) beams.push(box(0.075, ROOM_H, 0.12, sx * (hx - 0.037), yc, z))
  }
  add('architecture', mergeGeometries(beams)!, new THREE.MeshStandardMaterial({ name: 'miami-beam', color: 0x17121f, roughness: 0.62, metalness: 0.18 }))

  // --- 3. Recessed indirect ceiling coves & mirror disco ball -------------------------------------------------
  const cy = fy + ROOM_H - 0.145
  const motion: RoomMotion = { time: 0, strength: 1 }
  const covePink = pinkLedMat.clone()
  const coveCyan = cyanLedMat.clone()
  /** Per-frame light-show steps registered further down (lights, washes, beams); run with the neon clock. */
  const discoHooks: ((time: number, strength: number) => void)[] = []
  const advanceNeon = (dt: number, _camera: THREE.Camera, strength: number) => {
    motion.time += dt
    motion.strength = strength
    for (const hook of discoHooks) hook(motion.time, strength)
  }
  if (q !== 'low') {
    flowingNeon(covePink, motion, 'perimeter')
    flowingNeon(coveCyan, motion, 'x')
    g.userData.update = advanceNeon
  }
  const coveX = hx - .24
  const coveZ = hz - .24
  const perimeter = 4 * (coveX + coveZ)
  const tube = (span: number, radius: number, alongX: boolean, x: number, y: number, z: number) => {
    const geo = new THREE.CylinderGeometry(radius, radius, span, q === 'low' ? 5 : 8, 1, true)
    if (alongX) geo.rotateZ(-Math.PI / 2)
    else geo.rotateX(Math.PI / 2)
    return geo.translate(x, y, z)
  }
  // The flow follows the perimeter through all four corners, including the wrap back to the start.
  const pinkCove = [
    { geo: tube(2 * coveX, .011, true, 0, cy, -coveZ), start: 0, axis: 0, direction: 1, half: coveX },
    { geo: tube(2 * coveZ, .011, false, coveX, cy, 0), start: 2 * coveX, axis: 2, direction: 1, half: coveZ },
    { geo: tube(2 * coveX, .011, true, 0, cy, coveZ), start: 2 * (coveX + coveZ), axis: 0, direction: -1, half: coveX },
    { geo: tube(2 * coveZ, .011, false, -coveX, cy, 0), start: 4 * coveX + 2 * coveZ, axis: 2, direction: -1, half: coveZ },
  ]
  for (const { geo, start, axis, direction, half } of pinkCove) {
    const position = geo.getAttribute('position')
    const path = new Float32Array(position.count)
    for (let i = 0; i < path.length; i++) path[i] = 5 * (start + half + direction * position.getComponent(i, axis)) / perimeter
    geo.setAttribute('tubePath', new THREE.BufferAttribute(path, 1))
  }
  add('neon-cove-pink', mergeGeometries(pinkCove.map(({ geo }) => geo))!, covePink, { cast: false, receive: false })

  const cyanCove = [-1, 1].map((side) =>
    tube(2 * hx - 1.5, .009, true, 0, fy + ROOM_H - .095, side * hz * .45))
  add('neon-trim-cyan', mergeGeometries(cyanCove)!, coveCyan, { cast: false, receive: false })

  // Mirror Disco Ball with dark ceiling canopy near DJ side (rotates gently per frame)
  const discoBall = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.17, 2),
    new THREE.MeshPhysicalMaterial({ name: 'disco', color: 0xdce4f4, metalness: 1.0, roughness: 0.06, clearcoat: 1, flatShading: true }),
  )
  discoBall.name = 'disco-ball'
  discoBall.position.set(-hx * 0.52, fy + ROOM_H - 0.48, -hz * 0.2)
  g.add(discoBall)
  const detailed = q === 'high' || q === 'ultra'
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
  add(
    'disco-rod',
    mergeGeometries([
      new THREE.CylinderGeometry(0.004, 0.004, 0.3, 6).translate(-hx * 0.52, fy + ROOM_H - 0.15, -hz * 0.2),
      new THREE.CylinderGeometry(0.055, 0.065, 0.025, 14).translate(-hx * 0.52, fy + ROOM_H - 0.012, -hz * 0.2),
    ])!,
    darkBronzeMat,
    { cast: false, receive: false },
  )

  // --- 4. Panoramic Brickell / Ocean Drive Night Skyline Window (+x wall) -------------------------------------
  const winW = Math.min(4.6, 2 * hz - 2.0)
  const winH = 1.95
  const winY = fy + 1.06 + winH / 2
  add(
    'miami-skyline',
    new THREE.PlaneGeometry(winW, winH).rotateY(-Math.PI / 2).translate(hx - 0.042, winY, 0),
    new THREE.MeshStandardMaterial({
      name: 'miami-skyline',
      color: 0x000000,
      emissive: 0xffffff,
      emissiveMap: miamiSkylineTexture(),
      emissiveIntensity: 1.15,
      roughness: 0.12,
    }),
    { cast: false, receive: false },
  )
  if (detailed) {
    // Near rooftops stand just in front of the distant skyline for subtle parallax.
    const buildings = [0.17, 0.31, 0.52, 0.69, 0.83].map((u, i) => ({
      x: hx - 0.087,
      y: winY - winH * .36 + (i % 3) * .045,
      z: (u - .5) * winW,
      scale: [1, .7 + (i % 3) * .23, .86 + (i % 2) * .4] as const,
    }))
    detailBatch(g, 'window-near-buildings', new THREE.BoxGeometry(.035, .47, .28),
      new THREE.MeshBasicMaterial({ color: 0x121328 }), buildings)
    const windows = buildings.flatMap((b, n) => Array.from({ length: 10 }, (_, i) => ({
      x: b.x - .02, y: b.y - .13 + Math.floor(i / 2) * .06, z: b.z + (i % 2 - .5) * .105,
      color: (i + n) % 4 === 0 ? 0x586899 : (i + n) % 3 === 0 ? 0x64475f : 0xa57a49,
    })))
    detailBatch(g, 'window-near-lights', new THREE.BoxGeometry(.002, .018, .035),
      new THREE.MeshBasicMaterial(), windows)
  }
  const mullionGeos: THREE.BufferGeometry[] = [
    box(0.055, 0.055, winW + 0.09, hx - 0.05, winY + winH / 2, 0),
    box(0.055, 0.055, winW + 0.09, hx - 0.05, winY - winH / 2, 0),
    box(0.055, winH + 0.055, 0.055, hx - 0.05, winY, -winW / 2),
    box(0.055, winH + 0.055, 0.055, hx - 0.05, winY, winW / 2),
    box(0.036, winH, 0.032, hx - 0.052, winY, -winW * 0.25),
    box(0.036, winH, 0.032, hx - 0.052, winY, 0),
    box(0.036, winH, 0.032, hx - 0.052, winY, winW * 0.25),
    box(0.036, 0.028, winW, hx - 0.052, winY + winH * 0.24, 0),
  ]
  add('skyline-frame', mergeGeometries(mullionGeos)!, darkBronzeMat)

  // --- 5. Modern Club DJ Console, Twin Decks, PA Speakers & LED Light-Blade Wall (-x wall) --------------------
  const djX = -hx + 0.56
  const djW = 2.0
  const djBody = mergeGeometries([
    // Upper cabinet overhangs a recessed plinth toe-kick so the under-glow never floats naked in overhead views.
    box(0.66, 0.955, djW, djX, fy + 0.5625, 0),
    box(0.56, 0.085, djW - 0.06, djX - 0.05, fy + 0.0425, 0),
    // twin matte-black PA speaker cabinets
    box(0.46, 1.44, 0.52, -hx + 0.3, fy + 0.72, -djW / 2 - 0.46),
    box(0.46, 1.44, 0.52, -hx + 0.3, fy + 0.72, djW / 2 + 0.46),
  ])!
  add('dj-booth', djBody, new THREE.MeshStandardMaterial({ name: 'dj-matte', color: 0x121016, roughness: 0.62, metalness: 0.16 }))
  add('dj-top', box(0.76, 0.045, djW + 0.1, djX + 0.03, fy + 1.06, 0), marbleMat)

  // twin turntables/CDJ platters, tonearms, mixer faders, headphones & speaker woofer bezels
  const djHardware: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.15, 0.15, 0.022, 20).translate(djX + 0.04, fy + 1.095, -0.45),
    new THREE.CylinderGeometry(0.15, 0.15, 0.022, 20).translate(djX + 0.04, fy + 1.095, 0.45),
    box(0.32, 0.028, 0.36, djX + 0.04, fy + 1.095, 0),
    // tonearms
    new THREE.CylinderGeometry(0.004, 0.004, 0.19, 6).rotateX(Math.PI / 2).rotateY(0.28).translate(djX + 0.14, fy + 1.115, -0.38),
    new THREE.CylinderGeometry(0.004, 0.004, 0.19, 6).rotateX(Math.PI / 2).rotateY(0.28).translate(djX + 0.14, fy + 1.115, 0.52),
    // DJ headphones resting on the right corner of the console
    new THREE.TorusGeometry(0.075, 0.009, 6, 16, Math.PI).rotateX(Math.PI / 2).translate(djX + 0.04, fy + 1.092, 0.8),
    new THREE.CylinderGeometry(0.036, 0.036, 0.024, 12).translate(djX - 0.035, fy + 1.095, 0.8),
    new THREE.CylinderGeometry(0.036, 0.036, 0.024, 12).translate(djX + 0.115, fy + 1.095, 0.8),
  ]
  for (const sz of [-djW / 2 - 0.46, djW / 2 + 0.46]) {
    djHardware.push(
      new THREE.TorusGeometry(0.155, 0.012, 8, 22).rotateY(Math.PI / 2).translate(-hx + 0.532, fy + 0.45, sz),
      new THREE.TorusGeometry(0.155, 0.012, 8, 22).rotateY(Math.PI / 2).translate(-hx + 0.532, fy + 0.94, sz),
    )
  }
  add('dj-chrome', mergeGeometries(djHardware)!, darkBronzeMat)

  // recessed LED accent strips on DJ console (both strips tucked under cabinet/plinth overhangs)
  const djPinkMat = pinkLedMat.clone()
  const djCyanMat = cyanLedMat.clone()
  if (q !== 'low') {
    flowingNeon(djPinkMat, motion, 'z')
    flowingNeon(djCyanMat, motion, 'z')
  }
  add(
    'dj-neon-pink',
    mergeGeometries([
      new THREE.TorusGeometry(0.156, 0.005, 6, 22).rotateX(Math.PI / 2).translate(djX + 0.04, fy + 1.095, -0.45),
      box(0.01, 0.01, djW - 0.04, djX + 0.34, fy + 1.03, 0),
    ])!,
    djPinkMat,
    { cast: false, receive: false },
  )
  add(
    'dj-neon-cyan',
    mergeGeometries([
      new THREE.TorusGeometry(0.156, 0.005, 6, 22).rotateX(Math.PI / 2).translate(djX + 0.04, fy + 1.095, 0.45),
      box(0.01, 0.01, djW - 0.14, djX + 0.24, fy + 0.075, 0),
    ])!,
    djCyanMat,
    { cast: false, receive: false },
  )

  const eqW = 2.6
  const eqH = 1.45
  const eqY = fy + 1.26 + eqH / 2
  const eqMaterial = new THREE.MeshStandardMaterial({
    name: 'miami-eq', color: 0x000000, emissive: 0xffffff,
    emissiveMap: miamiEqTexture(), emissiveIntensity: 1.55, roughness: 0.35,
  })
  if (q !== 'low') flowingNeon(eqMaterial, motion, 'blades')
  add('dj-eq-wall',
    new THREE.PlaneGeometry(eqW, eqH).rotateY(Math.PI / 2).translate(-hx + 0.042, eqY, 0),
    eqMaterial, { cast: false, receive: false })
  add(
    'dj-eq-frame',
    mergeGeometries([
      box(0.03, 0.03, eqW + 0.06, -hx + 0.052, eqY + eqH / 2, 0),
      box(0.03, 0.03, eqW + 0.06, -hx + 0.052, eqY - eqH / 2, 0),
      box(0.03, eqH + 0.03, 0.03, -hx + 0.052, eqY, -eqW / 2),
      box(0.03, eqH + 0.03, 0.03, -hx + 0.052, eqY, eqW / 2),
    ])!,
    brassMat,
  )

  // --- 6. Photorealistic Nero Marquina Marble & Fluted Walnut/Brass VIP Bar (-z wall) -------------------------
  const barLen = Math.min(4.2, 2 * hx - 1.4)
  const bx = 0
  const wallZ = -hz
  const cz = wallZ + 1.32
  const counterH = 1.08

  // dark walnut bar body + recessed toe kick
  add('bar-body', box(barLen, counterH - 0.055, 0.56, bx, fy + (counterH - 0.055) / 2, cz), darkWalnutMat)

  // polished veined Nero Marquina marble countertop slab
  add('bar-counter', box(barLen + 0.18, 0.048, 0.72, bx, fy + counterH - 0.024, cz + 0.035), marbleMat)
  if (q !== 'low') {
    const x = bx + barLen * .32
    const y = fy + counterH
    const z = cz + .05
    const bucket = new THREE.LatheGeometry([[0, .003], [.077, .003], [.104, .136], [.107, .145], [.097, .145], [.069, .02], [0, .02]]
      .map(([u, v]) => new THREE.Vector2(u!, v!)), detailed ? 22 : 12).translate(x, y, z)
    add('bar-ice-bucket', bucket, new THREE.MeshStandardMaterial({ color: 0xb9c6d9, metalness: .88, roughness: .21 }))
    if (detailed) {
      detailBatch(g, 'bar-ice', new THREE.BoxGeometry(.039, .035, .042),
        new THREE.MeshPhysicalMaterial({ color: 0xaed1e0, roughness: .17, clearcoat: .95 }),
        Array.from({ length: 11 }, (_, i) => ({
          x: x + Math.cos(i * 2.4) * .06, y: y + .112 + (i % 4) * .011,
          z: z + Math.sin(i * 2.4) * .056, turn: i * .8,
        })))
    }
  }


  // padded dark leather bullnose armrest along the guest edge of the bar
  add(
    'bar-armrest',
    new THREE.CylinderGeometry(0.026, 0.026, barLen + 0.18, 16)
      .rotateZ(Math.PI / 2)
      .translate(bx, fy + counterH - 0.024, cz + 0.395),
    leatherMat,
  )

  // slim fluted brass vertical reeds along bar front + real brass footrail with brackets
  const barBrass: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.017, 0.017, barLen, 12).rotateZ(Math.PI / 2).translate(bx, fy + 0.21, cz + 0.34),
  ]
  for (let b = -2; b <= 2; b++) {
    const x = bx + (b * (barLen - 0.4)) / 4
    barBrass.push(box(0.016, 0.016, 0.075, x, fy + 0.21, cz + 0.305))
  }
  const ribCount = q === 'low' ? 18 : 34
  for (let i = 0; i < ribCount; i++) {
    const rx = bx - (barLen - 0.16) / 2 + ((barLen - 0.16) * i) / (ribCount - 1)
    barBrass.push(new THREE.CylinderGeometry(0.008, 0.008, counterH - 0.14, 8).translate(rx, fy + (counterH - 0.06) / 2, cz + 0.285))
  }
  add('bar-brass', mergeGeometries(barBrass)!, brassMat)

  // subtle recessed under-counter warm-magenta & amber LED strips (tucked under overhang, with flowing droplets)
  const barPinkMat = pinkLedMat.clone()
  const barWarmMat = warmLedMat.clone()
  if (q !== 'low') {
    flowingNeon(barPinkMat, motion, 'x')
    flowingNeon(barWarmMat, motion, 'x')
  }
  add('bar-glow-pink', box(barLen + 0.02, 0.008, 0.008, bx, fy + counterH - 0.056, cz + 0.31), barPinkMat, { cast: false, receive: false })
  add('bar-glow-cyan', box(barLen - 0.08, 0.008, 0.008, bx, fy + 0.032, cz + 0.288), barWarmMat, { cast: false, receive: false })

  // Realistic crystal cocktail glasses (martini + rocks) with colored liquid & coasters on the bar
  const glassGeos: THREE.BufferGeometry[] = []
  const rubyLiq: THREE.BufferGeometry[] = []
  const amberLiq: THREE.BufferGeometry[] = []
  const tealLiq: THREE.BufferGeometry[] = []
  const coasters: THREE.BufferGeometry[] = []

  const m1 = martiniParts(bx - 1.14, fy + counterH, cz + 0.12)
  const m2 = martiniParts(bx - 0.94, fy + counterH, cz + 0.17)
  const r1 = rocksGlassParts(bx + 0.84, fy + counterH, cz + 0.14)
  const m3 = martiniParts(bx + 1.06, fy + counterH, cz + 0.11)
  glassGeos.push(m1.glass, m2.glass, r1.glass, m3.glass)
  coasters.push(m1.coaster, m2.coaster, r1.coaster, m3.coaster)
  rubyLiq.push(m1.liquid, m3.liquid)
  tealLiq.push(m2.liquid)
  amberLiq.push(r1.liquid)

  add('bar-coasters', mergeGeometries(coasters)!, darkBronzeMat)
  add(
    'bar-liq-ruby',
    mergeGeometries(rubyLiq)!,
    new THREE.MeshPhysicalMaterial({ name: 'liq-ruby', color: 0x8f1434, roughness: 0.06, clearcoat: 1, emissive: 0x4a0818, emissiveIntensity: 0.18 }),
  )
  add(
    'bar-liq-teal',
    mergeGeometries(tealLiq)!,
    new THREE.MeshPhysicalMaterial({ name: 'liq-teal', color: 0x0e6b7a, roughness: 0.06, clearcoat: 1, emissive: 0x063842, emissiveIntensity: 0.18 }),
  )
  add(
    'bar-liq-amber',
    mergeGeometries(amberLiq)!,
    new THREE.MeshPhysicalMaterial({ name: 'liq-amber', color: 0x8a420c, roughness: 0.06, clearcoat: 1, emissive: 0x3b1a04, emissiveIntensity: 0.15 }),
  )
  add('bar-cocktails', mergeGeometries(glassGeos)!, crystalGlassMat, { cast: false, receive: false })

  // Brushed-chrome Boston cocktail shaker & ice bucket on the bar + overhead brushed-brass stemware rack
  add(
    'bar-shaker',
    mergeGeometries([
      new THREE.CylinderGeometry(0.042, 0.03, 0.18, 16).translate(bx - 0.12, fy + counterH + 0.09, cz - 0.08),
      new THREE.CylinderGeometry(0.024, 0.042, 0.055, 16).translate(bx - 0.12, fy + counterH + 0.205, cz - 0.08),
      new THREE.CylinderGeometry(0.085, 0.068, 0.15, 16).translate(bx + 0.18, fy + counterH + 0.075, cz - 0.09),
    ])!,
    chromeMat,
  )
  const rackY = fy + 2.42
  const rackGeos: THREE.BufferGeometry[] = [
    box(barLen * 0.56, 0.016, 0.32, bx, rackY, cz - 0.08),
    new THREE.CylinderGeometry(0.005, 0.005, ROOM_H - 2.42, 6).translate(bx - barLen * 0.26, rackY + (ROOM_H - 2.42) / 2, cz - 0.08),
    new THREE.CylinderGeometry(0.005, 0.005, ROOM_H - 2.42, 6).translate(bx + barLen * 0.26, rackY + (ROOM_H - 2.42) / 2, cz - 0.08),
  ]
  add('bar-stemware-rack', mergeGeometries(rackGeos)!, brassMat)
  const hungGlasses: THREE.BufferGeometry[] = []
  const hungCount = q === 'low' ? 6 : 12
  for (let i = 0; i < hungCount; i++) {
    const gx = bx - barLen * 0.24 + (barLen * 0.48 * i) / (hungCount - 1)
    hungGlasses.push(
      new THREE.CylinderGeometry(0.034, 0.034, 0.004, 10).translate(gx, rackY - 0.012, cz - 0.08),
      new THREE.CylinderGeometry(0.004, 0.004, 0.075, 6).translate(gx, rackY - 0.052, cz - 0.08),
      new THREE.CylinderGeometry(0.016, 0.038, 0.072, 12, 1, true).translate(gx, rackY - 0.124, cz - 0.08),
    )
  }
  add('bar-hung-stemware', mergeGeometries(hungGlasses)!, crystalGlassMat, { cast: false, receive: false })

  // Luxury smoked ribbed glass & backlit honey-onyx backbar panel
  const panelH = 1.78
  const bfyc = fy + 1.08 + panelH / 2
  const backdropTex = miamiBackdropTexture()
  add(
    'miami-backdrop',
    new THREE.PlaneGeometry(barLen + 0.36, panelH).translate(bx, bfyc, wallZ + 0.036),
    new THREE.MeshStandardMaterial({
      name: 'miami-backdrop',
      color: 0x26202c,
      map: backdropTex,
      emissive: 0xffffff,
      emissiveMap: backdropTex,
      emissiveIntensity: 0.9,
      roughness: 0.22,
      metalness: 0.2,
    }),
    { cast: false, receive: false },
  )

  // architectural brushed-brass backbar cabinet frame (instead of harsh pink tube frame)
  const bfw = barLen + 0.42
  const bfh = panelH + 0.06
  add(
    'backdrop-frame',
    mergeGeometries([
      box(bfw, 0.038, 0.045, bx, bfyc + bfh / 2, wallZ + 0.052),
      box(bfw, 0.038, 0.045, bx, bfyc - bfh / 2, wallZ + 0.052),
      box(0.038, bfh, 0.045, bx - bfw / 2, bfyc, wallZ + 0.052),
      box(0.038, bfh, 0.045, bx + bfw / 2, bfyc, wallZ + 0.052),
    ])!,
    brassMat,
  )

  // dark walnut & smoked-glass liquor shelves + slim brass bottle guard rails
  const shelves = mergeGeometries(SHELVES.map((h) => box(barLen - 0.1, 0.022, 0.24, bx, fy + h, wallZ + 0.155)))!
  add('bar-shelves', shelves, new THREE.MeshPhysicalMaterial({ name: 'glass-shelf', color: 0x141016, roughness: 0.12, metalness: 0.25, clearcoat: 0.9 }))

  const shelfRails = mergeGeometries(
    SHELVES.slice(0, 3).map((h) =>
      new THREE.CylinderGeometry(0.004, 0.004, barLen - 0.14, 6).rotateZ(Math.PI / 2).translate(bx, fy + h + 0.045, wallZ + 0.265),
    ),
  )!
  add('shelf-rails', shelfRails, brassMat)

  // Photorealistic top-shelf liquor bottles: realistic dark/tinted glass + paper labels + metallic foil necks!
  const r = rand(305)
  const perShelf = q === 'low' ? 10 : 18
  const segs = q === 'low' ? 8 : 12
  const bottleGeo = new THREE.LatheGeometry(
    [
      [0, 0],
      [0.98, 0],
      [1, 0.04],
      [1, 0.58],
      [0.82, 0.69],
      [0.34, 0.78],
      [0.3, 0.96],
      [0.35, 1],
      [0, 1],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
    segs,
  )
  // curved label wrap around the bottle belly (y = 0.16..0.50)
  const labelGeo = new THREE.CylinderGeometry(1.018, 1.018, 0.34, segs, 1, true, -Math.PI * 0.42, Math.PI * 0.84).translate(0, 0.34, 0)
  // metallic foil capsule over the bottle neck (y = 0.82..1.005)
  const foilGeo = new THREE.CylinderGeometry(0.32, 0.35, 0.185, segs).translate(0, 0.912, 0)

  const totalBottles = 3 * perShelf
  const bottles = new THREE.InstancedMesh(
    bottleGeo,
    new THREE.MeshPhysicalMaterial({
      name: 'miami-bottle',
      color: 0xffffff,
      roughness: 0.05,
      metalness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      emissive: 0x3b1f14,
      emissiveIntensity: 0.05,
    }),
    totalBottles,
  )
  bottles.name = 'bar-bottles'

  const labels = new THREE.InstancedMesh(
    labelGeo,
    new THREE.MeshStandardMaterial({
      name: 'bottle-label',
      color: 0xffffff,
      map: miamiBottleLabelTexture(),
      roughness: 0.68,
      metalness: 0.05,
    }),
    totalBottles,
  )
  labels.name = 'bar-bottle-labels'

  const foils = new THREE.InstancedMesh(
    foilGeo,
    new THREE.MeshStandardMaterial({
      name: 'bottle-foil',
      color: 0xffffff,
      metalness: 0.92,
      roughness: 0.2,
    }),
    totalBottles,
  )
  foils.name = 'bar-bottle-foils'

  const mtx = new THREE.Matrix4()
  // authentic glass tones: aged whiskey amber, emerald gin/champagne, dark burgundy, smoky vodka, honey rum, clear crystal
  const glassTones = [0x45220a, 0x13301c, 0x262e38, 0x300e16, 0x5c3310, 0x3f4a54, 0x1c2820, 0x4f2c12]
  const labelTints = [0xf4ebd9, 0xebe0c8, 0x222024, 0xe8d4b0, 0xf2f0eb]
  const foilTints = [0xd4a85a, 0xc2c8d4, 0xb87344, 0x1e1c20, 0x8f1d2c]

  let n = 0
  for (const h of SHELVES.slice(0, 3)) {
    for (let i = 0; i < perShelf; i++) {
      const x = bx - (barLen - 0.35) / 2 + ((barLen - 0.35) * (i + 0.18 + r() * 0.64)) / perShelf
      const tall = 0.23 + r() * 0.1
      const rad = 0.028 + r() * 0.012
      const zPos = wallZ + 0.135 + r() * 0.075
      mtx.makeScale(rad, tall, rad).setPosition(x, fy + h + 0.011, zPos)
      bottles.setMatrixAt(n, mtx)
      bottles.setColorAt(n, new THREE.Color(glassTones[Math.floor(r() * glassTones.length)]!))

      labels.setMatrixAt(n, mtx)
      labels.setColorAt(n, new THREE.Color(labelTints[Math.floor(r() * labelTints.length)]!))

      foils.setMatrixAt(n, mtx)
      foils.setColorAt(n, new THREE.Color(foilTints[Math.floor(r() * foilTints.length)]!))
      n++
    }
  }
  bottles.castShadow = false
  labels.castShadow = false
  foils.castShadow = false
  g.add(bottles, labels, foils)

  // Smoked-glass & brushed-brass warm pendant lamps over the bar
  const pendants = 4
  const pendantGlass: THREE.BufferGeometry[] = []
  const pendantCaps: THREE.BufferGeometry[] = []
  const pendantBulbs: THREE.BufferGeometry[] = []
  const cords: THREE.BufferGeometry[] = []
  for (let i = 0; i < pendants; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / pendants
    const y = fy + 2.26
    pendantGlass.push(new THREE.CylinderGeometry(0.052, 0.052, 0.22, 16, 1, true).translate(x, y, cz))
    pendantCaps.push(
      new THREE.CylinderGeometry(0.028, 0.054, 0.055, 16).translate(x, y + 0.135, cz),
      new THREE.TorusGeometry(0.052, 0.004, 6, 18).rotateX(Math.PI / 2).translate(x, y - 0.11, cz),
    )
    pendantBulbs.push(new THREE.CylinderGeometry(0.008, 0.008, 0.11, 8).translate(x, y + 0.01, cz))
    cords.push(new THREE.CylinderGeometry(0.0025, 0.0025, ROOM_H - 2.42, 4).translate(x, y + 0.16 + (ROOM_H - 2.43) / 2, cz))
  }
  add('bar-pendant-caps', mergeGeometries(pendantCaps)!, brassMat)
  add('bar-pendant-bulbs', mergeGeometries(pendantBulbs)!, new THREE.MeshStandardMaterial({ name: 'filament', color: 0x000000, emissive: AMBER, emissiveIntensity: 6.5 }), { cast: false, receive: false })
  add('bar-pendant-glass', mergeGeometries(pendantGlass)!, new THREE.MeshPhysicalMaterial({ name: 'smoked-glass', color: 0x2a1c18, transparent: true, opacity: 0.42, roughness: 0.06, clearcoat: 1, depthWrite: false, side: THREE.DoubleSide }), { cast: false, receive: false })
  add('bar-cords', mergeGeometries(cords)!, new THREE.MeshStandardMaterial({ name: 'cord', color: 0x111014, roughness: 0.7 }), { cast: false, receive: false })

  // Luxury upholstered dark burgundy leather & brushed-brass barstools
  const stoolBases: THREE.BufferGeometry[] = []
  const stoolBrass: THREE.BufferGeometry[] = []
  const stoolSeats: THREE.BufferGeometry[] = []
  const cushionGeo = new THREE.LatheGeometry(
    [
      [0, 0],
      [0.165, 0],
      [0.195, 0.022],
      [0.2, 0.058],
      [0.185, 0.082],
      [0.14, 0.09],
      [0, 0.092],
    ].map(([rx, ry]) => new THREE.Vector2(rx, ry)),
    20,
  )
  for (let i = 0; i < 5; i++) {
    const x = bx - barLen / 2 + (barLen * (i + 0.5)) / 5
    const z = cz + 0.72
    stoolSeats.push(
      cushionGeo.clone().translate(x, fy + 0.73, z),
      new THREE.CylinderGeometry(0.205, 0.195, 0.15, 18, 1, true, -Math.PI * 0.36, Math.PI * 0.72).translate(x, fy + 0.91, z),
    )
    stoolBases.push(
      new THREE.CylinderGeometry(0.022, 0.026, 0.72, 10).translate(x, fy + 0.36, z),
      new THREE.CylinderGeometry(0.19, 0.21, 0.024, 20).translate(x, fy + 0.012, z),
    )
    stoolBrass.push(
      new THREE.TorusGeometry(0.155, 0.008, 8, 22).rotateX(Math.PI / 2).translate(x, fy + 0.28, z),
      // wrap-around brass rail cradling the curved backrest (+z side)
      new THREE.TorusGeometry(0.208, 0.006, 6, 20, Math.PI * 0.76).rotateX(Math.PI / 2).rotateY(-Math.PI * 0.12).translate(x, fy + 0.91, z),
    )
  }
  add('bar-stool-bases', mergeGeometries(stoolBases)!, darkBronzeMat)
  add('bar-stool-brass', mergeGeometries(stoolBrass)!, brassMat)
  add(
    'bar-stool-seats',
    mergeGeometries(stoolSeats)!,
    new THREE.MeshPhysicalMaterial({
      name: 'leather-seat',
      color: 0x3b1222,
      roughness: 0.48,
      clearcoat: 0.18,
      clearcoatRoughness: 0.52,
      side: THREE.DoubleSide,
    }),
  )

  // --- 7. Channel-Tufted Velvet VIP Lounge, Marble Table & Champagne Service (+z wall) ------------------------
  const boothW = Math.min(3.0, hx * 1.25)
  const bz = hz - 0.5
  const boothGeos: THREE.BufferGeometry[] = [
    box(boothW, 0.42, 0.66, 0, fy + 0.21, bz),
    box(0.55, 0.42, 1.05, -boothW / 2 - 0.24, fy + 0.21, bz - 0.18),
    box(0.55, 0.42, 1.05, boothW / 2 + 0.24, fy + 0.21, bz - 0.18),
    box(0.16, 0.6, 1.08, -boothW / 2 - 0.48, fy + 0.55, bz - 0.18),
    box(0.16, 0.6, 1.08, boothW / 2 + 0.48, fy + 0.55, bz - 0.18),
  ]
  // vertical channel-tufted backrest cushions for realistic luxury banquette silhouette
  const tufts = q === 'low' ? 10 : 18
  const tuftRad = boothW / (tufts * 2)
  for (let i = 0; i < tufts; i++) {
    const tx = -boothW / 2 + tuftRad + i * tuftRad * 2
    boothGeos.push(new THREE.CylinderGeometry(tuftRad, tuftRad, 0.62, 10).translate(tx, fy + 0.72, hz - 0.14))
  }
  add('vip-booth', mergeGeometries(boothGeos)!, new THREE.MeshStandardMaterial({ name: 'vip-velvet', color: 0x38112b, roughness: 0.82 }))
  // deep emerald & gold velvet throw pillows on the VIP lounge banquette
  add(
    'vip-pillows',
    mergeGeometries([
      box(0.32, 0.26, 0.11, -boothW * 0.34, fy + 0.56, bz + 0.14),
      box(0.32, 0.26, 0.11, boothW * 0.34, fy + 0.56, bz + 0.14),
    ])!,
    new THREE.MeshStandardMaterial({ name: 'vip-pillow', color: 0x104a44, roughness: 0.78 }),
  )

  // VIP veined-marble cocktail table + brushed brass rim & base
  const tz = bz - 0.82
  add('vip-table', new THREE.CylinderGeometry(0.46, 0.46, 0.036, 28).translate(0, fy + 0.48, tz), marbleMat)
  add(
    'vip-table-brass',
    mergeGeometries([
      new THREE.CylinderGeometry(0.055, 0.17, 0.45, 16).translate(0, fy + 0.225, tz),
      new THREE.TorusGeometry(0.462, 0.009, 8, 32).rotateX(Math.PI / 2).translate(0, fy + 0.48, tz),
    ])!,
    brassMat,
  )

  // Champagne ice bucket + real green champagne bottle + crystal glasses on the VIP table
  const v1 = martiniParts(-0.19, fy + 0.5, tz + 0.08)
  const v2 = martiniParts(0.18, fy + 0.5, tz - 0.06)
  add('vip-bucket', new THREE.CylinderGeometry(0.095, 0.072, 0.19, 18).translate(0, fy + 0.595, tz), chromeMat)
  add(
    'vip-champagne',
    bottleGeo.clone().scale(0.038, 0.29, 0.038).rotateZ(0.24).translate(0.02, fy + 0.56, tz),
    new THREE.MeshPhysicalMaterial({ name: 'champagne-glass', color: 0x13331b, roughness: 0.05, clearcoat: 1 }),
  )
  add('vip-table-glasses', mergeGeometries([v1.glass, v2.glass])!, crystalGlassMat, { cast: false, receive: false })

  // Tasteful Art Deco brushed-brass & recessed soft neon arch above the VIP booth (+z wall)
  const sunZ = hz - 0.05
  const sunY = fy + 1.98
  add(
    'vip-arch-brass',
    mergeGeometries([
      new THREE.TorusGeometry(0.76, 0.016, 8, 36, Math.PI).translate(0, sunY, sunZ),
      new THREE.TorusGeometry(0.54, 0.012, 8, 32, Math.PI).translate(0, sunY, sunZ),
      box(1.64, 0.018, 0.02, 0, sunY, sunZ),
    ])!,
    brassMat,
  )
  const vipArchMat = pinkLedMat.clone()
  if (q !== 'low') flowingNeon(vipArchMat, motion, 'arch')
  add('vip-arch-glow', new THREE.TorusGeometry(0.65, 0.008, 8, 36, Math.PI).translate(0, sunY, sunZ + 0.01), vipArchMat, { cast: false, receive: false })

  // --- 7b. High-End Off-Table VIP Details: Velvet-Rope Stanchions, Emerald Ottomans, Art Deco Floor Lamps & Champagne Towers ---
  const stanchionBrass: THREE.BufferGeometry[] = []
  const ropeGeos: THREE.BufferGeometry[] = []
  for (const sx of [-1, 1]) {
    const x1 = sx * (boothW / 2 + 0.62)
    const x2 = sx * (boothW / 2 + 1.25)
    const z1 = bz - 0.85
    for (const px of [x1, x2]) {
      stanchionBrass.push(
        new THREE.CylinderGeometry(0.11, 0.13, 0.025, 16).translate(px, fy + 0.0125, z1),
        new THREE.CylinderGeometry(0.018, 0.018, 0.86, 10).translate(px, fy + 0.44, z1),
        new THREE.SphereGeometry(0.036, 12, 10).translate(px, fy + 0.88, z1),
      )
    }
    // draped crimson velvet VIP rope between the two stanchions
    const midX = (x1 + x2) / 2
    const span = Math.abs(x2 - x1)
    ropeGeos.push(new THREE.CylinderGeometry(0.016, 0.016, span, 10).rotateZ(Math.PI / 2).translate(midX, fy + 0.72, z1))
  }
  add('vip-stanchions', mergeGeometries(stanchionBrass)!, brassMat)
  add('vip-ropes', mergeGeometries(ropeGeos)!, new THREE.MeshStandardMaterial({ name: 'vip-rope', color: 0x7c1228, roughness: 0.75 }))

  // Twin emerald velvet & brass cylindrical VIP ottomans flanking the marble cocktail table
  const ottoVelvet: THREE.BufferGeometry[] = []
  const ottoBrass: THREE.BufferGeometry[] = []
  for (const ox of [-0.92, 0.92]) {
    ottoVelvet.push(new THREE.CylinderGeometry(0.24, 0.24, 0.36, 20).translate(ox, fy + 0.24, tz - 0.14))
    ottoBrass.push(new THREE.CylinderGeometry(0.245, 0.25, 0.06, 20).translate(ox, fy + 0.03, tz - 0.14))
  }
  add('vip-ottomans', mergeGeometries(ottoVelvet)!, new THREE.MeshStandardMaterial({ name: 'vip-emerald', color: 0x0f4c44, roughness: 0.78 }))
  add('vip-ottoman-bases', mergeGeometries(ottoBrass)!, brassMat)

  // Sculptural Art Deco glowing floor totem lamps flanking the VIP lounge
  const totemBase: THREE.BufferGeometry[] = []
  const totemGlass: THREE.BufferGeometry[] = []
  for (const sx of [-1, 1]) {
    const tx = sx * (boothW / 2 + 0.65)
    const tzl = hz - 0.36
    totemBase.push(
      new THREE.CylinderGeometry(0.14, 0.16, 0.04, 16).translate(tx, fy + 0.02, tzl),
      new THREE.CylinderGeometry(0.018, 0.018, 1.48, 10).translate(tx, fy + 0.76, tzl),
      new THREE.TorusGeometry(0.14, 0.01, 8, 20).rotateX(Math.PI / 2).translate(tx, fy + 1.5, tzl),
    )
    totemGlass.push(new THREE.SphereGeometry(0.135, 16, 12).translate(tx, fy + 1.56, tzl))
  }
  add('vip-totem-brass', mergeGeometries(totemBase)!, brassMat)
  add('vip-totem-globes', mergeGeometries(totemGlass)!, new THREE.MeshStandardMaterial({ name: 'totem-globe', color: 0xfff2dc, emissive: WARM, emissiveIntensity: 2.2, roughness: 0.18 }), { cast: false, receive: false })

  // Dual Nero Marquina backlit champagne display pedestals flanking the bar (-z wall)
  const pedMarble: THREE.BufferGeometry[] = []
  const pedBrass: THREE.BufferGeometry[] = []
  const pedBottles: THREE.BufferGeometry[] = []
  for (const sx of [-1, 1]) {
    const px = sx * (barLen / 2 + 0.62)
    const pz = wallZ + 0.42
    pedMarble.push(box(0.46, 1.05, 0.46, px, fy + 0.525, pz))
    pedBrass.push(
      box(0.48, 0.03, 0.48, px, fy + 1.06, pz),
      box(0.48, 0.05, 0.48, px, fy + 0.025, pz),
    )
    pedBottles.push(
      bottleGeo.clone().scale(0.044, 0.34, 0.044).translate(px, fy + 1.08, pz),
      bottleGeo.clone().scale(0.036, 0.28, 0.036).translate(px - 0.11, fy + 1.08, pz + 0.07),
      bottleGeo.clone().scale(0.036, 0.28, 0.036).translate(px + 0.11, fy + 1.08, pz + 0.07),
    )
  }
  add('bar-pedestals', mergeGeometries(pedMarble)!, marbleMat)
  add('bar-pedestal-brass', mergeGeometries(pedBrass)!, brassMat)
  add('bar-pedestal-champagne', mergeGeometries(pedBottles)!, new THREE.MeshPhysicalMaterial({ name: 'magnum-glass', color: 0x103318, roughness: 0.05, clearcoat: 1 }))

  // Studio monitor speakers on matte stands flanking the DJ booth (-x wall)
  const monBody: THREE.BufferGeometry[] = []
  const monCone: THREE.BufferGeometry[] = []
  for (const dz of [-1.25, 1.25]) {
    const mx = -hx + 0.42
    monBody.push(
      new THREE.CylinderGeometry(0.14, 0.16, 0.03, 14).translate(mx, fy + 0.015, dz),
      new THREE.CylinderGeometry(0.022, 0.026, 1.08, 10).translate(mx, fy + 0.56, dz),
      box(0.28, 0.42, 0.26, mx, fy + 1.31, dz),
    )
    monCone.push(
      new THREE.TorusGeometry(0.085, 0.012, 8, 18).rotateY(Math.PI / 2).translate(mx + 0.145, fy + 1.22, dz),
      new THREE.TorusGeometry(0.042, 0.008, 8, 16).rotateY(Math.PI / 2).translate(mx + 0.145, fy + 1.4, dz),
    )
  }
  add('dj-monitors', mergeGeometries(monBody)!, darkBronzeMat)
  add('dj-monitor-cones', mergeGeometries(monCone)!, brassMat)

  // Soft atmospheric additive wall washes
  const washTex = deps.wash()
  const washPink = new THREE.MeshBasicMaterial({ name: 'wash-pink', color: PINK.clone().multiplyScalar(0.22), map: washTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
  const washCyan = new THREE.MeshBasicMaterial({ name: 'wash-cyan', color: CYAN.clone().multiplyScalar(0.18), map: washTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
  add(
    'wash-pink',
    mergeGeometries([
      new THREE.PlaneGeometry(2.6, 2.0).rotateY(Math.PI).translate(0, sunY + 0.15, hz - 0.02),
      new THREE.PlaneGeometry(2.4, 1.9).rotateY(Math.PI / 2).translate(-hx + 0.02, fy + 1.8, -hz * 0.4),
    ])!,
    washPink,
    { cast: false, receive: false },
  )
  add(
    'wash-cyan',
    mergeGeometries([
      new THREE.PlaneGeometry(2.4, 1.9).rotateY(Math.PI / 2).translate(-hx + 0.02, fy + 1.8, hz * 0.4),
      new THREE.PlaneGeometry(2.8, 2.0).rotateY(-Math.PI / 2).translate(hx - 0.02, fy + 1.9, 0),
    ])!,
    washCyan,
    { cast: false, receive: false },
  )
  // The washes take the colour of the light show: the walls glow in the tubes' hues and pump on the beat.
  if (q !== 'low') {
    const hue = new THREE.Color()
    discoHooks.push((time, strength) => {
      for (const [mat, base, lane, level] of [[washPink, PINK, 1, .3], [washCyan, CYAN, 5, .26]] as const) {
        discoColor(time, lane, hue)
        const pump = .75 + .55 * discoPulse(time, lane) + .6 * discoDrop(time)
        mat.color.copy(base).lerp(hue, strength).multiplyScalar(level * (1 + (pump - 1) * strength))
      }
    })
  }

  // --- 8. Lush Indoor Palm Planters in honed stone & brass (4 corners) ----------------------------------------
  const allPots: THREE.BufferGeometry[] = []
  const allRims: THREE.BufferGeometry[] = []
  const allFronds: THREE.BufferGeometry[] = []
  for (const [px, pz] of [
    [-hx + 0.45, -hz + 0.45],
    [hx - 0.45, -hz + 0.45],
    [-hx + 0.45, hz - 0.45],
    [hx - 0.45, hz - 0.45],
  ] as const) {
    const p = palmPlanterGeos(px, fy, pz)
    allPots.push(...p.pot)
    allRims.push(...p.rim)
    allFronds.push(...p.fronds)
  }
  add('palm-pots', mergeGeometries(allPots)!, new THREE.MeshStandardMaterial({ name: 'deco-pot', color: 0x16141a, roughness: 0.42, metalness: 0.14 }))
  add('palm-rims', mergeGeometries(allRims)!, brassMat)
  add('palm-fronds', mergeGeometries(allFronds)!, new THREE.MeshStandardMaterial({ name: 'palm-leaf', color: 0x143b2a, roughness: 0.5, metalness: 0.04, side: THREE.DoubleSide }))

  // --- 9. Balanced Cinematic Nightclub Accent PointLights (skipped on low quality) ----------------------------
  if (q !== 'low') {
    const barWarm = new THREE.PointLight(WARM, 2.6, 8.5, 2)
    barWarm.name = 'miami-light-bar'
    barWarm.position.set(0, fy + 2.15, wallZ + 1.25)
    g.add(barWarm)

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

    const vipWarm = new THREE.PointLight(WARM, 1.4, 7.0, 2)
    vipWarm.name = 'miami-light-vip'
    vipWarm.position.set(0, fy + 2.05, hz - 1.05)
    g.add(vipWarm)

    // The coloured club lights follow the light show: each takes a tube's hue, pumps on the beat and
    // drifts slowly round its spot, so colour moves across walls, floor and furniture. The warm bar
    // and VIP lights stay warm (they are the room's practicals).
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
      box(.16, .14, .16, x, fy + ROOM_H - .14, z)))!, darkBronzeMat, { cast: false, receive: false })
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

  return g
}
