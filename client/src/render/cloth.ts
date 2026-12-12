import * as THREE from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import type { Quality } from './quality.ts'
import { tableDims } from './table-geom.ts'
import { clothWearTexture, loadSurface } from './textures.ts'

/** Tournament green (pool) and the slightly darker snooker green, both towards blue-green: the 3800 K key pulls them warm. */
export const CLOTH_COLOR = { pool: 0x175f40, snooker: 0x114f42 } as const
/** Sheen strength: the snooker cloth's sheen drifted it towards olive under the warm key, it gets less. */
export const CLOTH_SHEEN = { pool: 0.5, snooker: 0.4 } as const

/**
 * Strength of the fibre normal map: the bed, and the cushion faces, which are seen at steep angles under the lamp
 * where the full strength reads as speckle.
 */
export const CLOTH_NORMAL = { bed: 1.65, cushion: 0.82 } as const

/**
 * The cloth: a dense worsted with a short nap. Sheen gives the velvety rim light along the fibres, the normal map
 * (CC0 velvet, tiled finely) the fibre structure close up, the wear map (uv1, once over the table) the lighter
 * haze where it is played on most. Vertex colours carry the darker fold where the cloth wraps the cushion rubber.
 */
/**
 * Photorealistic worn tavern felt wear map (1024×512): subtle woven wool micro-grain,
 * organic played-in traffic lanes (break zone & rail corridors), delicate chalk dust clouds,
 * and ultra-subtle capillary coaster/pint rings near the rail — zero harsh blobs or fake burn dots.
 */
function diveWearTexture(table?: Table): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const W = 1024
  const H = 512
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  let seed = 1337
  const r = () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let x = seed
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }

  // warm, slightly aged neutral base (multiplies against the tavern-green cloth colour)
  g.fillStyle = '#ddd8c8'
  g.fillRect(0, 0, W, H)

  // subtle darkening vignette near the cushion rails (less light & dust accumulation under overhang)
  const edgeV = g.createLinearGradient(0, 0, 0, H)
  edgeV.addColorStop(0, 'rgba(30, 26, 18, 0.22)')
  edgeV.addColorStop(0.08, 'rgba(30, 26, 18, 0)')
  edgeV.addColorStop(0.92, 'rgba(30, 26, 18, 0)')
  edgeV.addColorStop(1, 'rgba(30, 26, 18, 0.22)')
  g.fillStyle = edgeV
  g.fillRect(0, 0, W, H)

  const edgeH = g.createLinearGradient(0, 0, W, 0)
  edgeH.addColorStop(0, 'rgba(30, 26, 18, 0.22)')
  edgeH.addColorStop(0.06, 'rgba(30, 26, 18, 0)')
  edgeH.addColorStop(0.94, 'rgba(30, 26, 18, 0)')
  edgeH.addColorStop(1, 'rgba(30, 26, 18, 0.22)')
  g.fillStyle = edgeH
  g.fillRect(0, 0, W, H)

  // organic played-in nap wear along the centre corridor, break zone & rack triangle
  for (let i = 0; i < 64; i++) {
    const x = 90 + r() * (W - 180)
    const y = 55 + r() * (H - 110)
    const rx = 44 + r() * 120
    const ry = 26 + r() * 76
    const ang = (r() - 0.5) * 0.6
    g.save()
    g.translate(x, y)
    g.rotate(ang)
    g.scale(1, ry / rx)
    const gr = g.createRadialGradient(0, 0, 4, 0, 0, rx)
    const light = r() > 0.36
    gr.addColorStop(0, light ? 'rgba(255, 252, 240, 0.085)' : 'rgba(54, 48, 36, 0.075)')
    gr.addColorStop(0.6, light ? 'rgba(246, 242, 228, 0.035)' : 'rgba(54, 48, 36, 0.03)')
    gr.addColorStop(1, 'rgba(200, 195, 175, 0)')
    g.fillStyle = gr
    g.beginPath()
    g.arc(0, 0, rx, 0, Math.PI * 2)
    g.fill()
    g.restore()
  }

  // soft break-spot & rack-zone bright nap sheen (authentic heavy play area)
  for (const [sx, sy, rad] of [[W * 0.25, H * 0.5, 95], [W * 0.74, H * 0.5, 110]] as const) {
    const gr = g.createRadialGradient(sx, sy, 8, sx, sy, rad)
    gr.addColorStop(0, 'rgba(255, 253, 246, 0.14)')
    gr.addColorStop(0.55, 'rgba(242, 244, 236, 0.06)')
    gr.addColorStop(1, 'rgba(220, 220, 210, 0)')
    g.fillStyle = gr
    g.beginPath()
    g.arc(sx, sy, rad, 0, Math.PI * 2)
    g.fill()
  }

  // delicate, realistic blue-white chalk dust haze (soft multi-puff clouds, concentrated near break & rail bridges)
  for (let i = 0; i < 48; i++) {
    const nearEdge = i < 20
    const x = nearEdge ? 70 + r() * (W - 140) : 130 + r() * (W - 260)
    const y = nearEdge ? (r() > 0.5 ? 28 + r() * 52 : H - 28 - r() * 52) : 80 + r() * (H - 160)
    const rad = 14 + r() * 34
    const gr = g.createRadialGradient(x, y, 1, x, y, rad)
    gr.addColorStop(0, 'rgba(205, 228, 244, 0.11)')
    gr.addColorStop(0.5, 'rgba(205, 228, 244, 0.045)')
    gr.addColorStop(1, 'rgba(205, 228, 244, 0)')
    g.fillStyle = gr
    g.beginPath()
    g.arc(x, y, rad, 0, Math.PI * 2)
    g.fill()
  }

  // two ultra-subtle organic dried-pint capillary rings near the rail (broken irregular edges, never cartoon dots)
  for (const [bx, by, br] of [[242, 92, 24], [790, 412, 28]] as const) {
    // faint warm tea-toned interior
    const inner = g.createRadialGradient(bx, by, br * 0.2, bx, by, br * 1.15)
    inner.addColorStop(0, 'rgba(72, 54, 34, 0.04)')
    inner.addColorStop(0.82, 'rgba(58, 42, 24, 0.09)')
    inner.addColorStop(0.95, 'rgba(48, 34, 18, 0.12)')
    inner.addColorStop(1, 'rgba(58, 42, 24, 0)')
    g.fillStyle = inner
    g.beginPath()
    g.arc(bx, by, br * 1.15, 0, Math.PI * 2)
    g.fill()
    // organic capillary rim dabbed with soft micro-puffs
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * Math.PI * 2 + r() * 0.25
      const rr = br * (0.9 + (r() - 0.5) * 0.14)
      const px = bx + Math.cos(a) * rr
      const py = by + Math.sin(a) * rr
      const dab = 4 + r() * 5
      const dg = g.createRadialGradient(px, py, 0.5, px, py, dab)
      dg.addColorStop(0, 'rgba(42, 30, 18, 0.09)')
      dg.addColorStop(1, 'rgba(42, 30, 18, 0)')
      g.fillStyle = dg
      g.beginPath()
      g.arc(px, py, dab, 0, Math.PI * 2)
      g.fill()
    }
  }

  // fine directional nap brush & subtle ball-track micro-lines
  g.lineWidth = 1.1
  for (let i = 0; i < 42; i++) {
    const x = 90 + r() * (W - 180)
    const y = 48 + r() * (H - 96)
    const a = (r() - 0.5) * 0.55 + (r() > 0.5 ? 0 : Math.PI)
    const len = 18 + r() * 56
    g.strokeStyle = r() > 0.4 ? 'rgba(246, 244, 234, 0.065)' : 'rgba(52, 46, 36, 0.055)'
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len)
    g.stroke()
  }

  // subtle micro-weave grain across the entire cloth
  for (let i = 0; i < 2800; i++) {
    const x = r() * W
    const y = r() * H
    g.fillStyle = r() > 0.5 ? 'rgba(255, 250, 238, 0.05)' : 'rgba(24, 20, 14, 0.055)'
    g.fillRect(x, y, 2, 1.5)
  }

  // heavier frayed/faded wear around all 6 pocket throats (years of balls & hands rubbing the cloth)
  for (const [px, py] of [[18, 18], [W / 2, 12], [W - 18, 18], [18, H - 18], [W / 2, H - 12], [W - 18, H - 18]] as const) {
    const gr = g.createRadialGradient(px, py, 6, px, py, 56)
    gr.addColorStop(0, 'rgba(245, 240, 224, 0.22)')
    gr.addColorStop(0.55, 'rgba(215, 206, 185, 0.09)')
    gr.addColorStop(1, 'rgba(200, 195, 175, 0)')
    g.fillStyle = gr
    g.beginPath()
    g.arc(px, py, 56, 0, Math.PI * 2)
    g.fill()
  }

  // photorealistic hand-stitched felt repairs ("Nähte wo der Tisch geflickt wurde")
  const drawSeam = (pts: readonly [number, number][], stitches: number) => {
    // 1. subtle pale puckered tension halo around the repaired tear
    g.save()
    g.lineCap = 'round'
    g.lineJoin = 'round'
    g.strokeStyle = 'rgba(232, 226, 205, 0.14)'
    g.lineWidth = 10
    g.beginPath()
    pts.forEach(([x, y], i) => (i === 0 ? g.moveTo(x, y) : g.lineTo(x, y)))
    g.stroke()

    // 2. dark pinched seam groove down the closed tear
    g.strokeStyle = 'rgba(14, 18, 12, 0.72)'
    g.lineWidth = 1.6
    g.beginPath()
    pts.forEach(([x, y], i) => (i === 0 ? g.moveTo(x, y) : g.lineTo(x, y)))
    g.stroke()

    // 3. crisp individual hand-sewn olive-khaki linen cross-stitches + tiny needle pinholes
    for (let i = 0; i < stitches; i++) {
      const u = (i + 0.5) / stitches
      const seg = u * (pts.length - 1)
      const idx = Math.min(pts.length - 2, Math.floor(seg))
      const f = seg - idx
      const [x0, y0] = pts[idx]!
      const [x1, y1] = pts[idx + 1]!
      const mx = x0 + (x1 - x0) * f
      const my = y0 + (y1 - y0) * f
      const dx = x1 - x0
      const dy = y1 - y0
      const len = Math.hypot(dx, dy) || 1
      // perpendicular normal with slight authentic handmade angle jitter
      const nx = -dy / len
      const ny = dx / len
      const tx = dx / len
      const ty = dy / len
      const half = 4.2 + (r() - 0.5) * 1.4
      const skew = (r() - 0.5) * 1.8
      const ax = mx - nx * half - tx * skew
      const ay = my - ny * half - ty * skew
      const bx = mx + nx * half + tx * skew
      const by = my + ny * half + ty * skew

      // tiny dark needle puncture holes at stitch ends
      g.fillStyle = 'rgba(10, 12, 8, 0.65)'
      g.fillRect(ax - 0.8, ay - 0.8, 1.6, 1.6)
      g.fillRect(bx - 0.8, by - 0.8, 1.6, 1.6)

      // stitch shadow
      g.strokeStyle = 'rgba(12, 16, 10, 0.45)'
      g.lineWidth = 1.8
      g.beginPath()
      g.moveTo(ax + 0.7, ay + 0.8)
      g.lineTo(bx + 0.7, by + 0.8)
      g.stroke()

      // coarse hand-sewn olive-tan linen thread
      g.strokeStyle = 'rgba(182, 174, 138, 0.84)'
      g.lineWidth = 1.15
      g.beginPath()
      g.moveTo(ax, ay)
      g.lineTo(bx, by)
      g.stroke()
    }
    g.restore()
  }

  // Repair 1: classic curved ~78px stitched tear on the mid-left cloth
  drawSeam(
    [[292, 348], [314, 336], [340, 331], [364, 338]],
    14,
  )
  // Repair 2: smaller L-shaped ~54px stitched tear on the upper-right side
  drawSeam(
    [[668, 124], [692, 134], [712, 152]],
    10,
  )

  // Photorealistic shallow worn cloth divots / hollows drawn at the EXACT physics coordinates of `table.defects.divots`
  if (table?.defects?.divots.length) {
    const d = tableDims(table)
    const spanX = table.length + 2 * d.rail
    const spanY = table.width + 2 * d.rail
    for (const dv of table.defects.divots) {
      const cx = (dv.x / spanX + 0.5) * W
      const cy = (1 - (dv.y / spanY + 0.5)) * H
      const rx = (dv.r / spanX) * W
      const ry = (dv.r / spanY) * H
      const rad = (rx + ry) * 0.5

      // 1. soft outer worn rim catching subtle lamp highlight
      const rim = g.createRadialGradient(cx - rad * 0.16, cy - rad * 0.16, rad * 0.35, cx, cy, rad * 1.08)
      rim.addColorStop(0, 'rgba(248, 244, 228, 0.16)')
      rim.addColorStop(0.75, 'rgba(230, 225, 206, 0.08)')
      rim.addColorStop(1, 'rgba(200, 195, 175, 0)')
      g.fillStyle = rim
      g.beginPath()
      g.arc(cx, cy, rad * 1.08, 0, Math.PI * 2)
      g.fill()

      // 2. shadowed concave bowl depression (gives unmistakable 3D depth under the overhead lamp)
      const bowl = g.createRadialGradient(cx + rad * 0.14, cy + rad * 0.14, rad * 0.05, cx, cy, rad * 0.92)
      bowl.addColorStop(0, 'rgba(18, 26, 16, 0.42)')
      bowl.addColorStop(0.52, 'rgba(24, 34, 22, 0.24)')
      bowl.addColorStop(0.85, 'rgba(30, 40, 26, 0.06)')
      bowl.addColorStop(1, 'rgba(30, 40, 26, 0)')
      g.fillStyle = bowl
      g.beginPath()
      g.arc(cx, cy, rad * 0.92, 0, Math.PI * 2)
      g.fill()

      // 3. frayed exposed wool fibers right at the worn bottom of the divot
      g.strokeStyle = 'rgba(218, 212, 184, 0.28)'
      g.lineWidth = 0.9
      for (let k = 0; k < 12; k++) {
        const a = r() * Math.PI * 2
        const dd = r() * rad * 0.32
        const l = 3 + r() * 6
        g.beginPath()
        g.moveTo(cx + Math.cos(a) * dd, cy + Math.sin(a) * dd)
        g.lineTo(cx + Math.cos(a + 0.4) * (dd + l), cy + Math.sin(a + 0.4) * (dd + l))
        g.stroke()
      }
    }
  }

  const tex = new THREE.CanvasTexture(c)
  tex.channel = 1
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

export function clothMaterial(
  kind: 'pool' | 'snooker',
  q: Quality,
  normalScale: number = CLOTH_NORMAL.bed,
  style: 'club' | 'dive' | 'miami' | boolean = 'club',
  table?: Table,
): THREE.MeshPhysicalMaterial {
  const mode = style === true ? 'dive' : style === false ? 'club' : style
  const worn = mode === 'dive'
  const miami = mode === 'miami'
  const base = new THREE.Color(
    worn
      ? kind === 'pool'
        ? 0x1e4b33
        : 0x18422e
      : miami
        ? kind === 'pool'
          ? 0x1482a8
          : 0x107196
        : CLOTH_COLOR[kind],
  )
  // sheen in the cloth's own hue, a little lighter: a rim glow along the fibres, not a pale haze
  const sheen = base.clone().multiplyScalar(worn ? 1.24 : miami ? 1.45 : 1.35)
  const { normalMap } = loadSurface('cloth', q, 5)
  const m = new THREE.MeshPhysicalMaterial({
    color: base,
    roughness: worn ? 0.95 : miami ? 0.9 : 0.93,
    metalness: 0,
    // wool fibres scatter, they do not mirror: at grazing angles a full Fresnel specular laid the warm key and the
    // bar HDRI over the green as a grey-orange film (the olive drift seen in low spectator views)
    specularIntensity: worn ? 0.28 : miami ? 0.42 : 0.35,
    envMapIntensity: worn ? 0.42 : 0.5,
    sheen: worn ? 0.34 : miami ? 0.62 : CLOTH_SHEEN[kind],
    sheenColor: sheen,
    sheenRoughness: worn ? 0.68 : miami ? 0.45 : 0.51,
    map: worn ? diveWearTexture(table) : clothWearTexture(kind, q),
    vertexColors: true,
  })
  if (normalMap) {
    m.normalMap = normalMap
    m.normalScale.set(normalScale, normalScale)
  }
  m.name = `cloth-${kind}`
  return m
}
