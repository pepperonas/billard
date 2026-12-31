import { baulkX, D_RADIUS, newGame, play, poolSpots, rng, CUE_LENGTH } from '../../../shared/game/index.ts'
import type { Table } from '../../../shared/sim/index.ts'
import { tableDims } from '../render/table-geom.ts'

/**
 * What the loading screen draws, as geometry and time, without a canvas: the game's own table (same cushions, jaws and
 * pockets as in play) seen by a camera, and one break on it, worked out by the game's own physics. Every seed is another
 * break. Drawn by chalk-painter.ts, usually in a worker.
 */
export type P3 = readonly [number, number, number]
/** A chalk line: when it starts and how long the hand takes (s). */
export interface Line {
  pts: P3[]
  at: number
  take: number
  /** Line width in CSS px at the picture's scale 1. */
  w: number
  a: number
  dash?: boolean
}
export interface ChalkBall {
  id: number
  /** x, y, z and whether it is still there (1/0), one group per frame of the recording. */
  path: Float32Array
}
export interface ChalkScene {
  kind: 'pool' | 'snooker'
  table: Table
  lines: Line[]
  balls: ChalkBall[]
  /** Frames recorded and their distance (s). */
  frames: number
  dt: number
  cue: { from: P3; dir: { x: number; y: number } }
  /** Speed of the cue ball off the tip (m/s), balls potted (never the cue ball). */
  speed: number
  potted: number[]
}

/** The hand draws the table in this time (s); then the balls, the cue, and the stroke. */
export const TABLE_TIME = 1.05
export const BALLS_AT = 0.62
export const CUE_AT = 1.15
export const STRIKE_AT = 1.95
/** The longest a break is watched (s of play). */
export const WATCH = 5.2

export function chalkScene(kind: 'pool' | 'snooker', seed: number): ChalkScene {
  const r = rng(seed >>> 0)
  const g = newGame(kind === 'pool' ? '8ball' : 'snooker', seed >>> 0, 0)
  const t = g.world.table
  const R = t.R
  const side = r() < 0.5 ? -1 : 1
  // pool: from behind the head string, snooker: from the D past brown and blue
  const place = kind === 'pool' ? { x: poolSpots(t).head.x - 0.06, y: (r() - 0.5) * 0.5 } : { x: baulkX(t) - 0.06, y: side * (0.17 + r() * 0.08) }
  // the pack met a little off its middle, hard enough to open it, never the same twice (snooker: beside the pink)
  const pack = g.world.balls.filter((b) => b.id !== 0 && (kind === 'pool' || b.id <= 15))
  const apex = pack.reduce((a, b) => (b.p.x < a.p.x ? b : a))
  const aim = kind === 'pool' ? { x: apex.p.x, y: apex.p.y + (r() - 0.5) * R * 0.7 } : { x: apex.p.x + 3.4 * R, y: side * (2.6 + r()) * R }
  const dx = aim.x - place.x
  const dy = aim.y - place.y
  const n = Math.sqrt(dx * dx + dy * dy)
  const dir = { x: dx / n, y: dy / n }
  const power = (kind === 'pool' ? 6.6 : 5.6) + r() * 1.2
  const dt = 1 / 60
  const frames: number[][] = g.world.balls.map(() => [])
  let next = 0
  const result = play(g, { shot: { dir, power, a: 0, b: 0.15, elev: 0.087 }, place }, (time, w) => {
    if (time + 1e-9 < next || next > WATCH) return
    next += dt
    w.balls.forEach((b, i) => frames[i]!.push(b.p.x, b.p.y, b.z, b.potted ? 0 : 1))
  })
  const potted = result.ok ? g.world.balls.filter((b) => b.potted && b.id !== 0).map((b) => b.id) : []
  return {
    kind,
    table: t,
    lines: tableLines(t),
    balls: g.world.balls.map((b, i) => ({ id: b.id, path: Float32Array.from(frames[i]!) })),
    frames: frames[0]!.length / 4,
    dt,
    cue: { from: [place.x, place.y, R], dir },
    speed: 1.331 * power,
    potted,
  }
}

/** The table in lines, in the order a hand would draw them: the playing surface, its frame, the body, the marks. */
export function tableLines(t: Table): Line[] {
  const d = tableDims(t)
  const out: Line[] = []
  const z = t.physics.noseH
  const long = t.length / 2 + d.rail
  const wide = t.width / 2 + d.rail
  // cushion noses with their jaws; long sides start together
  t.cushions.forEach((s, i) => {
    const nose = s.kind === 'cushion'
    out.push({ pts: [[s.a.x, s.a.y, z], [s.b.x, s.b.y, z]], at: nose ? 0.02 + (i % 3) * 0.05 : 0.34, take: nose ? 0.34 : 0.1, w: nose ? 2.1 : 1.6, a: 0.95 })
  })
  for (const p of t.pockets) out.push({ pts: ring(p.c.x, p.c.y, 0, p.r, 22), at: 0.42, take: 0.24, w: 1.7, a: 0.85 })
  const top = 0.052
  out.push({ pts: frame(long, wide, d.corner * 1.6, top), at: 0.2, take: 0.6, w: 2.3, a: 0.95 })
  out.push({ pts: frame(t.length / 2 + d.cushion, t.width / 2 + d.cushion, 0.03, top), at: 0.34, take: 0.5, w: 1.1, a: 0.42 })
  // sights on the rail
  const mid = (t.length / 2 + d.cushion + long) / 2
  const midW = (t.width / 2 + d.cushion + wide) / 2
  for (const s of [-1, 1]) {
    for (let k = 1; k < 8; k++) if (k !== 4) out.push(dot((-0.5 + k / 8) * t.length, s * midW, top, 0.72 + k * 0.02))
    for (let k = 1; k < 4; k++) out.push(dot(s * mid, (-0.5 + k / 4) * t.width, top, 0.8 + k * 0.02))
  }
  if (t.kind === 'pool') {
    const x = poolSpots(t).head.x
    out.push({ pts: [[x, -t.width / 2, 0], [x, t.width / 2, 0]], at: 0.62, take: 0.26, w: 1.3, a: 0.5, dash: true })
  } else {
    const x = baulkX(t)
    out.push({ pts: [[x, -t.width / 2, 0], [x, t.width / 2, 0]], at: 0.6, take: 0.24, w: 1.3, a: 0.6 })
    out.push({ pts: Array.from({ length: 19 }, (_, i): P3 => { const a = Math.PI / 2 + (Math.PI * i) / 18; return [x + D_RADIUS * Math.cos(a), D_RADIUS * Math.sin(a), 0] }), at: 0.74, take: 0.22, w: 1.3, a: 0.6 })
  }
  return out
}

/** The body below the rail and the legs: only what the camera at `eye` sees. */
export function bodyLines(t: Table, eye: P3): Line[] {
  const d = tableDims(t)
  const out: Line[] = []
  const x = t.length / 2 + d.rail - 0.03
  const y = t.width / 2 + d.rail - 0.03
  const lo = d.bodyBottom
  const sides = [
    { seen: eye[1] < -y, a: [-x, -y], b: [x, -y] },
    { seen: eye[0] > x, a: [x, -y], b: [x, y] },
    { seen: eye[1] > y, a: [x, y], b: [-x, y] },
    { seen: eye[0] < -x, a: [-x, y], b: [-x, -y] },
  ] as const
  const corners = new Map<string, readonly [number, number]>()
  for (const s of sides) {
    if (!s.seen) continue
    out.push({ pts: [[s.a[0], s.a[1], lo], [s.b[0], s.b[1], lo]], at: 0.5, take: 0.36, w: 1.9, a: 0.8 })
    out.push({ pts: [[s.a[0], s.a[1], lo * 0.42], [s.b[0], s.b[1], lo * 0.42]], at: 0.6, take: 0.34, w: 1, a: 0.32 })
    for (const c of [s.a, s.b]) corners.set(c.join(), c)
  }
  for (const [cx, cy] of corners.values()) {
    out.push({ pts: [[cx, cy, -0.01], [cx, cy, lo]], at: 0.56, take: 0.16, w: 1.7, a: 0.7 })
    const ix = cx - Math.sign(cx) * 0.2
    const iy = cy - Math.sign(cy) * 0.2
    for (const [px, py] of [[cx, cy], [ix, cy], [cx, iy]] as const) {
      const fx = cx - Math.sign(cx) * 0.03 + (px - cx) * 0.62
      const fy = cy - Math.sign(cy) * 0.03 + (py - cy) * 0.62
      out.push({ pts: [[px, py, lo], [fx, fy, d.floor]], at: 0.7, take: 0.2, w: 1.7, a: 0.7 })
    }
  }
  return out
}

function ring(x: number, y: number, z: number, r: number, n: number): P3[] {
  return Array.from({ length: n + 1 }, (_, i): P3 => [x + r * Math.cos((i / n) * 2 * Math.PI), y + r * Math.sin((i / n) * 2 * Math.PI), z])
}
const dot = (x: number, y: number, z: number, at: number): Line => ({ pts: ring(x, y, z, 0.007, 5), at, take: 0.04, w: 1.8, a: 0.9 })
function frame(x: number, y: number, r: number, z: number): P3[] {
  const out: P3[] = []
  const arcs: [number, number, number][] = [[x - r, y - r, 0], [-x + r, y - r, 90], [-x + r, -y + r, 180], [x - r, -y + r, 270]]
  for (const [cx, cy, from] of arcs)
    for (let k = 0; k <= 5; k++) {
      const a = ((from + k * 18) * Math.PI) / 180
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a), z])
    }
  out.push(out[0]!)
  return out
}

/** The cue lying behind the cue ball, drawn back by `back` (m): its two edges and the tip's end, on the cloth's side. */
export function cueLines(s: ChalkScene, back: number): P3[][] {
  const [x, y, z] = s.cue.from
  const { dir } = s.cue
  const at = (along: number, side: number): P3 => [x - dir.x * (along + s.table.R + back) - dir.y * side, y - dir.y * (along + s.table.R + back) + dir.x * side, z + along * 0.075]
  const len = CUE_LENGTH
  return [[at(0, 0.0065), at(len, 0.015), at(len, -0.015), at(0, -0.0065), at(0, 0.0065)], [at(len * 0.52, 0.011), at(len * 0.52, -0.011)], [at(0.03, 0.0066), at(0.03, -0.0066)]]
}

/** A camera as a function: scene point → picture (px) and distance (m). */
export interface View {
  eye: P3
  /** px per metre at one metre's distance. */
  f: number
  to(p: P3): [number, number, number]
}

/**
 * Looks down at the table from behind the pack, close to it, so the break bursts towards the viewer: across a corner on a
 * wide picture, along the table on a tall one. The table fills the box `box` (px: left, top, width, height), its legs may
 * hang out below.
 */
export function viewOf(t: Table, turn: number, box: readonly [number, number, number, number]): View {
  const tall = box[3] > box[2]
  const yaw = (180 + (tall ? 10 : 61) * turn) * (Math.PI / 180)
  const pitch = (tall ? 52 : 40) * (Math.PI / 180)
  const d = tableDims(t)
  const far = t.length * (tall ? 1.15 : 0.98)
  const look: P3 = [0, 0, -0.18]
  const eye: P3 = [look[0] - Math.cos(yaw) * Math.cos(pitch) * far, look[1] - Math.sin(yaw) * Math.cos(pitch) * far, look[2] + Math.sin(pitch) * far]
  const fx = Math.cos(yaw) * Math.cos(pitch)
  const fy = Math.sin(yaw) * Math.cos(pitch)
  const fz = -Math.sin(pitch)
  const rx = Math.sin(yaw)
  const ry = -Math.cos(yaw)
  const ux = -fz * Math.cos(yaw)
  const uy = -fz * Math.sin(yaw)
  const uz = Math.cos(pitch)
  const flat = (p: P3): [number, number, number] => {
    const x = p[0] - eye[0]
    const y = p[1] - eye[1]
    const z = p[2] - eye[2]
    const w = x * fx + y * fy + z * fz
    return [(x * rx + y * ry) / w, -(x * ux + y * uy + z * uz) / w, w]
  }
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const z of [0.05, d.bodyBottom * 1.2]) {
        const [x, y] = flat([sx * (t.length / 2 + d.rail), sy * (t.width / 2 + d.rail), z])
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
      }
  const f = Math.min(box[2] / (x1 - x0), box[3] / (y1 - y0))
  const ox = box[0] + box[2] / 2 - (f * (x0 + x1)) / 2
  const oy = box[1] + box[3] / 2 - (f * (y0 + y1)) / 2
  return {
    eye,
    f,
    to: (p) => {
      const [x, y, w] = flat(p)
      return [ox + x * f, oy + y * f, w]
    },
  }
}
