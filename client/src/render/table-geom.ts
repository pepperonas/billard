/**
 * Pure geometry of the table, in simulation space (x along the table, y across, z = height above the cloth; metres).
 * Everything is derived from the physics: the cushion and jaw segments are the nose lines of the rubber, the pocket
 * openings start at the cushion ends (the mouth of the physics) and run round the jaws. No Three.js here, so the
 * shapes can be checked without WebGL; `table.ts` turns them into meshes.
 *
 * Capture contract (for the pot animation): the physics pots a ball when its centre comes within `pocket.r` of
 * `pocket.c` (the capture circle). The visible hole in the cloth (`dropHole`) lies entirely inside that circle, so a
 * potted ball is always over cloth or over the hole, never over rubber or wood. The animation moves the ball towards
 * `c` and lets it sink once its centre has crossed the `dropHole` edge; the lining narrows to a throat of radius `r`
 * round `c` below the cloth.
 */
import type { Table, Vec2 } from '../../../shared/sim/index.ts'

export type P3 = { x: number; y: number; z: number }

/**
 * One side of the table between two pockets, as the nose line of its rubber: jaw tip, cushion start, cushion end,
 * jaw tip. Ordered counter-clockwise round the table (playing surface on the left).
 */
export type Side = {
  pts: [Vec2, Vec2, Vec2, Vec2]
  /** Outward unit normal (away from the ball side) of the three pieces: jaw, cushion, jaw. */
  outs: [Vec2, Vec2, Vec2]
  /** Index into `t.pockets` of the pocket at the first and the last point. */
  startPocket: number
  endPocket: number
}

/** Sizes of the furniture around the physics (m). */
export type Dims = {
  /** Depth of the cushion rubber from the nose line to the wood. */
  cushion: number
  /** From the nose line to the outer edge of the rail. */
  rail: number
  /** Radius of the rounded outer edge of the rail top. */
  edge: number
  /** Corner radius of the rail's outline seen from above. */
  corner: number
  /** Underside of the cabinet (below the cloth, negative). */
  bodyBottom: number
  /** Floor (below the cloth, negative). */
  floor: number
  /** Width of the plates round the pockets beyond the rail opening. */
  plate: number
}

export function tableDims(t: Table): Dims {
  return t.kind === 'pool'
    ? { cushion: 0.048, rail: 0.128, edge: 0.014, corner: 0.035, bodyBottom: -0.235, floor: -0.79, plate: 0.03 }
    : { cushion: 0.046, rail: 0.112, edge: 0.012, corner: 0.03, bodyBottom: -0.25, floor: -0.835, plate: 0.022 }
}

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y })
const len = (a: Vec2): number => Math.hypot(a.x, a.y)
const near = (a: Vec2, b: Vec2): boolean => len(sub(a, b)) < 1e-9

export function tableSides(t: Table): Side[] {
  const jaws = t.cushions.filter((s) => s.kind === 'jaw')
  const jawAt = (p: Vec2) => {
    const j = jaws.find((s) => near(s.a, p))
    if (!j) throw new Error('no jaw at a cushion end')
    return j
  }
  const pocketOf = (p: Vec2) => {
    let best = 0
    t.pockets.forEach((k, i) => {
      if (len(sub(k.c, p)) < len(sub(t.pockets[best]!.c, p))) best = i
    })
    return best
  }
  const sides = t.cushions
    .filter((s) => s.kind === 'cushion')
    .map((s): Side => {
      // counter-clockwise round the table: the cushion normal (towards the cloth) is the left normal
      const d = sub(s.b, s.a)
      const [start, end] = -d.y * s.n.x + d.x * s.n.y > 0 ? [s.a, s.b] : [s.b, s.a]
      const js = jawAt(start)
      const je = jawAt(end)
      return {
        pts: [js.b, start, end, je.b],
        outs: [
          { x: -js.n.x, y: -js.n.y },
          { x: -s.n.x, y: -s.n.y },
          { x: -je.n.x, y: -je.n.y },
        ],
        startPocket: pocketOf(js.b),
        endPocket: pocketOf(je.b),
      }
    })
  const mid = (s: Side) => Math.atan2(s.pts[1].y + s.pts[2].y, s.pts[1].x + s.pts[2].x)
  return sides.sort((a, b) => mid(a) - mid(b))
}

/** Point of a side's nose line pushed `d` outward; mitred at the inner corners so parallel offsets meet. */
export function offsetSide(s: Side, i: number, d: number): Vec2 {
  const p = s.pts[i]!
  let o: Vec2
  let k = 1
  if (i === 0) o = s.outs[0]
  else if (i === 3) o = s.outs[2]
  else {
    const a = s.outs[i - 1]!
    const b = s.outs[i]!
    const m = { x: a.x + b.x, y: a.y + b.y }
    const l = len(m)
    o = { x: m.x / l, y: m.y / l }
    k = 1 / (o.x * b.x + o.y * b.y)
  }
  return { x: p.x + d * k * o.x, y: p.y + d * k * o.y }
}

/**
 * Cross-section of the cushion: (d outward from the nose line, h above the cloth), from the crease on the cloth
 * under the nose, over the nose (at the segment line, height noseH) to the top at railH where the wood begins.
 * `sharp` points split the shading; `shade` darkens the cloth where it folds under the rubber and into the rail.
 */
export type Profile = { pts: [number, number][]; sharp: boolean[]; shade: number[]; nose: number }

export function cushionProfile(t: Table): Profile {
  const hn = t.physics.noseH
  const hr = t.railH
  const w = tableDims(t).cushion
  const pts: [number, number][] = [
    [0.017, 0],
    [0.0095, 0.38 * hn],
    [0.0038, 0.78 * hn],
    [0.0009, 0.94 * hn],
    [0, hn],
    [0.0009, hn + 0.0035],
    [0.0034, hr - 0.004],
    [0.0062, hr - 0.0009],
    [0.0095, hr],
    [w - 0.006, hr],
    [w, hr],
  ]
  return {
    pts,
    sharp: pts.map((_, i) => i === 0 || i === pts.length - 1),
    shade: [0.42, 0.78, 0.92, 1, 1, 1, 1, 1, 1, 0.97, 0.52],
    nose: 4,
  }
}

/** The cushion swept along a side: rows[profile point][side point]. */
export function cushionRows(s: Side, prof: Profile): P3[][] {
  return prof.pts.map(([d, h]) => [0, 1, 2, 3].map((i) => ({ ...offsetSide(s, i, depthAt(i, d)), z: h })))
}

/** Profile depth at a side point: the jaws taper to `TIP` at their tips (points 0 and 3). */
export function depthAt(i: number, d: number): number {
  return i === 0 || i === 3 ? Math.min(d, TIP) : d
}

/** Back of the rubber (where the wood begins) at a side point. */
export function backPoint(t: Table, s: Side, i: number): Vec2 {
  return offsetSide(s, i, depthAt(i, tableDims(t).cushion))
}

/** Depth of the jaw rubber at its tip (m): the jaws taper from the full cushion depth so the wood round the pocket
 * shows behind them instead of a block of cloth sticking out beyond the hole. */
const TIP = 0.02
const TAU = Math.PI * 2
/** Cloth left between the jaw/mouth lines and the drop hole (m). */
const SHELF = 0.008
const mod = (a: number) => ((a % TAU) + TAU) % TAU

/** Angles of the arc round a pocket centre from one jaw tip to the other on the side away from the table. */
function arcSpec(c: Vec2, from: Vec2, to: Vec2): { a1: number; delta: number; r1: number; r2: number } {
  const a1 = Math.atan2(from.y - c.y, from.x - c.x)
  const a2 = Math.atan2(to.y - c.y, to.x - c.x)
  const towards = Math.atan2(-c.y, -c.x) // the table centre is at the origin
  const ccw = mod(a2 - a1)
  return { a1, delta: mod(towards - a1) < ccw ? ccw - TAU : ccw, r1: len(sub(from, c)), r2: len(sub(to, c)) }
}

/**
 * Arc round a pocket centre from one jaw tip to the other, on the side away from the table (the back of the pocket).
 * Radius interpolates between the two tips' distances, so it passes exactly through both. n + 1 points.
 */
export function farArc(c: Vec2, from: Vec2, to: Vec2, n: number): Vec2[] {
  const { a1, delta, r1, r2 } = arcSpec(c, from, to)
  const out: Vec2[] = []
  for (let k = 0; k <= n; k++) {
    const a = a1 + (delta * k) / n
    const r = r1 + ((r2 - r1) * k) / n
    out.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) })
  }
  return out
}

/** The sides before and after a pocket. */
function around(sides: Side[], p: number): [Side, Side] {
  const before = sides.find((s) => s.endPocket === p)
  const after = sides.find((s) => s.startPocket === p)
  if (!before || !after) throw new Error(`pocket ${p} is not between two sides`)
  return [before, after]
}

/**
 * The hole a pocket cuts into the bed: from the cushion end of the side before it (on the mouth line) along the jaw
 * to its tip, round the back of the pocket to the other jaw tip, back to the other cushion end. First and last point
 * are the two cushion ends, so the opening is exactly as wide as the physics mouth.
 */
export function pocketOpening(t: Table, sides: Side[], p: number, arcSeg: number): Vec2[] {
  const [a, b] = around(sides, p)
  return [a.pts[2], ...farArc(t.pockets[p]!.c, a.pts[3], b.pts[0], arcSeg), b.pts[1]]
}

/** Outline of the cloth bed: playing area plus the strip under every cushion, cut at the pockets. */
export function bedOutline(t: Table, sides: Side[], arcSeg: number): Vec2[] {
  const out: Vec2[] = []
  sides.forEach((s, i) => {
    const hole = dropHole(t, sides, s.endPocket, arcSeg)
    // from this side's jaw tip along the front of the hole (the cloth shelf) to the next side's jaw tip
    const front = hole.slice(arcSeg + 1).reverse()
    out.push(...[0, 1, 2, 3].map((k) => backPoint(t, s, k)), s.pts[3], ...front, sides[(i + 1) % sides.length]!.pts[0])
  })
  return out
}

/**
 * The hole the ball drops through: a disc round the pocket centre through both jaw tips (no wider than the capture
 * circle), cut by the pocket opening. Its back (`arcSeg` + 1 points, from the first jaw tip's direction to the
 * second's) lies under the back of the opening; its front, towards the table, ends at the jaws and a little behind
 * the mouth, so the cloth runs on as a shelf between the mouth and the hole.
 * Returns the closed outline: back arc first, then the front from the second jaw tip back (both tips excluded).
 */
export function dropHole(t: Table, sides: Side[], p: number, arcSeg: number): Vec2[] {
  const [a, b] = around(sides, p)
  const c = t.pockets[p]!.c
  const { a1, delta, r1, r2 } = arcSpec(c, a.pts[3], b.pts[0])
  // never wider than the capture circle (see the capture contract at the top)
  const cap = t.pockets[p]!.r
  const rh = Math.min((r1 + r2) / 2, cap)
  const back = farArc(c, a.pts[3], b.pts[0], arcSeg).map((q) => {
    const l = len(sub(q, c))
    return l > rh ? { x: c.x + ((q.x - c.x) * rh) / l, y: c.y + ((q.y - c.y) * rh) / l } : q
  })
  const open = pocketOpening(t, sides, p, arcSeg)
  const rest = Math.sign(delta) * (TAU - Math.abs(delta))
  const n = Math.max(6, Math.round(arcSeg * Math.abs(rest) / Math.abs(delta)))
  // the front of the hole is the disc, cut straight a little behind the mouth line: the cloth runs on over the
  // slate edge there (a narrow shelf), and never under the jaw rubber
  const m1 = a.pts[2]
  const m2 = b.pts[1]
  const ml = len(sub(m2, m1))
  let mn = { x: -(m2.y - m1.y) / ml, y: (m2.x - m1.x) / ml }
  if (mn.x * (c.x - m1.x) + mn.y * (c.y - m1.y) < 0) mn = { x: -mn.x, y: -mn.y }
  const cut = { x: m1.x + SHELF * mn.x, y: m1.y + SHELF * mn.y }
  const radius = (dir: Vec2) => {
    // the front may reach out to the capture circle: it follows the jaw noses instead of leaving a cloth tongue
    // between the jaws and a smaller disc
    let r = Math.min(cap, len(sub(rayExit(c, dir, open), c)))
    const towards = dir.x * mn.x + dir.y * mn.y // < 0: the ray heads for the mouth
    if (towards < 0) r = Math.min(r, ((c.x - cut.x) * mn.x + (c.y - cut.y) * mn.y) / -towards)
    return r
  }
  // sample evenly, plus exactly at the corners of the outline (where the cut meets a jaw or the disc), so no chord
  // between two samples cuts under the rubber
  const start = a1 + delta
  const param = (q: Vec2) => mod((Math.atan2(q.y - c.y, q.x - c.x) - start) * Math.sign(rest)) / Math.abs(rest)
  const ts = new Set<number>()
  for (let k = 1; k < n; k++) ts.add(k / n)
  const cutDir = { x: -mn.y, y: mn.x }
  for (const [p0, p1] of [[a.pts[2], a.pts[3]], [b.pts[0], b.pts[1]]] as const) {
    const q = lineHit(p0, sub(p1, p0), cut, cutDir)
    if (q) ts.add(param(q))
  }
  const h = (c.x - cut.x) * mn.x + (c.y - cut.y) * mn.y // centre's distance from the cut line
  const rr = cap
  if (Math.abs(h) < rr) {
    const w = Math.sqrt(rr * rr - h * h)
    const foot = { x: c.x - h * mn.x, y: c.y - h * mn.y }
    for (const sgn of [-1, 1]) ts.add(param({ x: foot.x + sgn * w * cutDir.x, y: foot.y + sgn * w * cutDir.y }))
  }
  const front = [...ts]
    .filter((u) => u > 1e-6 && u < 1 - 1e-6)
    .sort((x, y) => x - y)
    .map((u) => {
      const ang = start + rest * u
      const dir = { x: Math.cos(ang), y: Math.sin(ang) }
      const r = radius(dir)
      return { x: c.x + r * dir.x, y: c.y + r * dir.y }
    })
  return [...back, ...front]
}

/**
 * Inner edge of the wooden rail top: the back of the cushions, round each pocket along the back of the opening.
 * Everything inside it is cloth, rubber or hole.
 */
export function railHole(t: Table, sides: Side[], arcSeg: number): Vec2[] {
  const out: Vec2[] = []
  sides.forEach((s, i) => {
    const next = sides[(i + 1) % sides.length]!
    const arc = farArc(t.pockets[s.endPocket]!.c, s.pts[3], next.pts[0], arcSeg)
    out.push(s.pts[0], ...[0, 1, 2, 3].map((k) => backPoint(t, s, k)), ...arc.slice(0, -1))
  })
  return out
}

/** Outline of the table seen from above: a rounded rectangle `e` beyond the nose lines (n points per corner). */
export function railOutline(t: Table, e: number, n: number): Vec2[] {
  const d = tableDims(t)
  const hx = t.length / 2 + e
  const hy = t.width / 2 + e
  const r = Math.max(0.002, d.corner + e - d.rail)
  const out: Vec2[] = []
  const corners: [number, number, number][] = [
    [hx - r, hy - r, 0],
    [-hx + r, hy - r, Math.PI / 2],
    [-hx + r, -hy + r, Math.PI],
    [hx - r, -hy + r, (3 * Math.PI) / 2],
  ]
  for (const [cx, cy, a0] of corners)
    for (let k = 0; k <= n; k++) {
      const a = a0 + (Math.PI / 2) * (k / n)
      out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
    }
  return out
}

/**
 * The plate round a pocket (brass on the pool table, a wooden surround on the snooker table): a band from the rail
 * opening (jaw ends and the back of the pocket) out to a circle `width` beyond the furthest cushion corner, clipped to
 * the rail top so it never hangs over the edge or covers rubber.
 */
export function platePolygon(t: Table, sides: Side[], p: number, arcSeg: number, width = tableDims(t).plate): Vec2[] {
  const d = tableDims(t)
  const [a, b] = around(sides, p)
  const c = t.pockets[p]!.c
  const back1 = backPoint(t, a, 3)
  const back2 = backPoint(t, b, 0)
  const inner = farArc(c, a.pts[3], b.pts[0], arcSeg)
  const ro = Math.max(len(sub(back1, c)), len(sub(back2, c))) + width
  const outer = farArc(c, { x: c.x + ((back1.x - c.x) * ro) / len(sub(back1, c)), y: c.y + ((back1.y - c.y) * ro) / len(sub(back1, c)) },
    { x: c.x + ((back2.x - c.x) * ro) / len(sub(back2, c)), y: c.y + ((back2.y - c.y) * ro) / len(sub(back2, c)) }, arcSeg)
  const poly = [back1, ...inner, back2, ...outer.reverse()]
  const e = d.rail - d.edge
  return clipRect(poly, t.length / 2 + e, t.width / 2 + e)
}

/** Sutherland–Hodgman clip of a polygon to the rectangle |x| ≤ hx, |y| ≤ hy. */
export function clipRect(poly: Vec2[], hx: number, hy: number): Vec2[] {
  const planes: [Vec2, number][] = [
    [{ x: 1, y: 0 }, hx],
    [{ x: -1, y: 0 }, hx],
    [{ x: 0, y: 1 }, hy],
    [{ x: 0, y: -1 }, hy],
  ]
  let out = poly
  for (const [n, lim] of planes) {
    const inp = out
    out = []
    for (let i = 0; i < inp.length; i++) {
      const p = inp[i]!
      const q = inp[(i + 1) % inp.length]!
      const dp = p.x * n.x + p.y * n.y - lim
      const dq = q.x * n.x + q.y * n.y - lim
      if (dp <= 0) out.push(p)
      if (dp * dq < 0) {
        const u = dp / (dp - dq)
        out.push({ x: p.x + u * (q.x - p.x), y: p.y + u * (q.y - p.y) })
      }
    }
  }
  return out
}

/** Intersection of the lines p + s·d and q + u·e (null when parallel). */
function lineHit(p: Vec2, d: Vec2, q: Vec2, e: Vec2): Vec2 | null {
  const den = d.x * e.y - d.y * e.x
  if (Math.abs(den) < 1e-15) return null
  const s = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / den
  return { x: p.x + s * d.x, y: p.y + s * d.y }
}

/** Even–odd point-in-polygon test. */
export function insidePolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!
    const b = poly[j]!
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** Nearest point where the ray from `c` in direction `dir` leaves the polygon (the polygon is star-shaped round c). */
export function rayExit(c: Vec2, dir: Vec2, poly: Vec2[]): Vec2 {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!
    const b = poly[(i + 1) % poly.length]!
    const e = sub(b, a)
    const den = dir.x * e.y - dir.y * e.x
    if (Math.abs(den) < 1e-15) continue
    const w = sub(a, c)
    const s = (w.x * e.y - w.y * e.x) / den // along the ray
    const u = (w.x * dir.y - w.y * dir.x) / den // along the edge
    if (s > 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 && s < best) best = s
  }
  return { x: c.x + best * dir.x, y: c.y + best * dir.y }
}

/**
 * The pocket below the cloth, as a lathe profile round the pocket centre `c` (radius as a multiple of the capture
 * radius `r`, height z below the cloth): the leather lining ends in a round throat of radius r at `bottom`, the bag
 * follows `bag` down to its lowest point. Shared by the pocket meshes (table.ts) and the pot animation, which lets a
 * potted ball come to rest inside it (balls.ts).
 *
 * Pool: a deep, dark hole (the ball falls out of sight and comes back in the ball return). Snooker: a short dark leather
 * throat over a deep net bag hanging in a notch of the frieze (`friezeNotches`): the ball falls about 23 cm and rests
 * at the bottom of the net (more balls pile up on it: balls.ts `netSlot`), seen through its open mesh from the side, as on a real table. Measured (round 2, task 1):
 * from above, through the pocket opening, the tv camera sees a far pocket's ball only while its bottom is above about
 * −5.5 cm (snooker) — a deep ball is seen from the side, through the net, in a near pocket.
 */
export function pocketBag(kind: Table['kind']): { readonly bottom: number; readonly bag: readonly (readonly [number, number])[] } {
  return (oldPockets ? OLD_BAGS : BAGS)[kind]
}
// one constant per kind (read every frame for a falling or resting ball: no allocation). Pool: a short leather drop
// onto the chute of a coin-op table 10 cm down (the ball lands, darkens and rolls out under the rail, then comes back
// in the ball return, see ball-return.ts); snooker: a dark leather throat down to 6 cm, then a deep net bag sagging to 1.28 × the throat in
// its middle (two balls lie side by side there: a corner's 1.12 × held only one, a second ball intersected it),
// closing round at its bottom 22.6 cm below the cloth (above the cabinet's bottom panel at −25 cm).
const BAGS = {
  // pool: the leather throat, then a short tube onto the chute's floor 10 cm under the cloth (a falling ball lands there
  // in sight and rolls out under the rail, see `dropPath`'s roll)
  pool: { bottom: -0.032, bag: [[1, -0.032], [1, -0.097], [0.5, -0.1], [0.04, -0.101]] },
  snooker: { bottom: -0.06, bag: [[1, -0.06], [1.12, -0.08], [1.24, -0.11], [1.28, -0.15], [1.22, -0.185], [1.0, -0.208], [0.55, -0.222], [0.04, -0.226]] },
} as const satisfies Record<Table['kind'], { bottom: number; bag: readonly (readonly [number, number])[] }>
// the old pockets (debug `&oldpocket=1`: the e2e checks' broken variant): pool the deep bags before round 2; snooker the
// closed, flat cup of round 2 (a ball rests with its top about level with the cloth; no notch in the frieze)
const OLD_BAGS = {
  pool: { bottom: -0.032, bag: [[1, -0.032], [1.08, -0.067], [1.02, -0.112], [0.8, -0.15], [0.45, -0.172], [0.05, -0.18]] },
  snooker: { bottom: -0.034, bag: [[1, -0.034], [1.02, -0.04], [0.96, -0.046], [0.82, -0.0495], [0.52, -0.0513], [0.04, -0.052]] },
} as const satisfies Record<Table['kind'], { bottom: number; bag: readonly (readonly [number, number])[] }>
let oldPockets = false
/** Debug only (`&oldpocket=1`, set before any table is built): the old pockets (see `OLD_BAGS`). */
export function useOldPockets(on: boolean): void {
  oldPockets = on
}
/** Whether `&oldpocket=1` is on (table.ts builds the closed snooker cup and the frieze without notches then). */
export function oldPocketsOn(): boolean {
  return oldPockets
}

/** A notch in the cabinet's frieze: the rectangle x0..x1 × y0..y1 (sim) below the rail is open. */
export type Notch = { x0: number; x1: number; y0: number; y1: number; pocket: number }
/**
 * Snooker: where the frieze below the rail is cut away, so the net bags hang free and can be seen from the side — a
 * rectangle at each corner (`NOTCH.cornerX` along the long side, `NOTCH.cornerY` along the short one) and a slot at each middle pocket (`NOTCH.middle`
 * deep, `NOTCH.half` either side of it). Each reaches from the rail's outer edge past the far side of its bag. Pool (a
 * closed cabinet with holes) and `&oldpocket=1`: none.
 */
export function friezeNotches(t: Table): Notch[] {
  if (t.kind !== 'snooker' || oldPockets) return []
  const d = tableDims(t)
  const hxo = t.length / 2 + d.rail
  const hyo = t.width / 2 + d.rail
  return t.pockets.map((p, i) => {
    const sx = Math.sign(p.c.x)
    const sy = Math.sign(p.c.y)
    if (p.kind === 'corner') {
      const x = sx * (hxo - NOTCH.cornerX)
      const y = sy * (hyo - NOTCH.cornerY)
      return { x0: Math.min(x, sx * hxo), x1: Math.max(x, sx * hxo), y0: Math.min(y, sy * hyo), y1: Math.max(y, sy * hyo), pocket: i }
    }
    const y = sy * (hyo - NOTCH.middle)
    return { x0: -NOTCH.half, x1: NOTCH.half, y0: Math.min(y, sy * hyo), y1: Math.max(y, sy * hyo), pocket: i }
  })
}
// the corner notch reaches further along the long side (`cornerX`) than along the short one: the tv camera looks at a
// near corner pocket from far along the table, and the net must be seen past the end of the long frieze (it stops
// short of the corner legs, whose tops end at x = ±1.609 on the snooker table)
const NOTCH = { cornerX: 0.28, cornerY: 0.17, middle: 0.165, half: 0.085 } as const

/**
 * Pool: the height (m below the cloth) of the deepest point of a ball still in sight in the hole. A falling ball fades
 * into the dark tube while its top passes from the leather's end (`pocketBag('pool').bottom`) down to here, and is
 * hidden below it.
 */
export const HOLE_SIGHT = -0.06

/** Where the lining starts below the cloth wrap (m): above it the ball is still over the hole edge, no wall. */
export const LINING_TOP = -0.014

/**
 * Inner radius of the pocket at height `z` (m) for a pocket of capture radius `r`: unbounded above the lining, `r` along
 * the lining down to the throat, the bag below (linear between its points), 0 under its lowest point.
 */
export function pocketRadius(kind: Table['kind'], r: number, z: number): number {
  if (z >= LINING_TOP) return Infinity
  const { bottom, bag } = pocketBag(kind)
  if (z >= bottom) return r
  for (let i = 1; i < bag.length; i++) {
    const [s0, z0] = bag[i - 1]!
    const [s1, z1] = bag[i]!
    if (z >= z1) return r * (s0 + ((s1 - s0) * (z - z0)) / (z1 - z0))
  }
  return 0
}

/**
 * Lowest height of a ball's BOTTOM (m below the cloth) at which a ball of radius `R`, its centre `s` (m) off the
 * pocket's axis, still fits inside the bag of a pocket of capture radius `r`: its sphere clears the lathe surface (the
 * nearest point of a surface of revolution lies in the meridian half-plane through the ball's centre, so the profile is
 * checked from (s, z)). This is where a potted ball comes to rest.
 */
export function pocketRest(kind: Table['kind'], r: number, R: number, s = 0): number {
  const { bottom, bag } = pocketBag(kind)
  let z = bottom
  while (pocketClear(kind, r, R, s, z - 0.0002 + R) && z > bag[bag.length - 1]![1]) z -= 0.0002
  return z
}

/**
 * Whether a ball of radius `R` with its centre `s` (m) off the pocket's axis at height `zc` (m) clears the inside of the
 * bag of a pocket of capture radius `r` (the lining below LINING_TOP and the bag; the nearest point of a surface of
 * revolution lies in the meridian half-plane through the ball's centre, so the profile is checked from (s, zc)).
 */
export function pocketClear(kind: Table['kind'], r: number, R: number, s: number, zc: number): boolean {
  const { bag } = pocketBag(kind)
  let ax = r
  let az = LINING_TOP
  for (let i = 0; i < bag.length; i++) {
    const bx = bag[i]![0] * r
    const bz = bag[i]![1]
    const ex = bx - ax
    const ez = bz - az
    const k = Math.max(0, Math.min(1, ((s - ax) * ex + (zc - az) * ez) / (ex * ex + ez * ez)))
    if (Math.hypot(ax + ex * k - s, az + ez * k - zc) < R - 1e-9) return false
    ax = bx
    az = bz
  }
  return true
}
