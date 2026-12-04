import type { Physics, Pocket, Segment, Table, TableDefects, Vec2 } from './types.ts'

const SQRT1_2 = Math.sqrt(0.5)
// cos/sin of 15 deg without trigonometry
const COS15 = (Math.sqrt(6) + Math.sqrt(2)) / 4
const SIN15 = (Math.sqrt(6) - Math.sqrt(2)) / 4
const JAW_LEN = 0.05

const SPEC = {
  pool: { length: 2.54, width: 1.27, R: 0.028575, m: 0.17, muRoll: 0.01, corner: 0.116, middle: 0.13 },
  snooker: { length: 3.569, width: 1.778, R: 0.02625, m: 0.142, muRoll: 0.008, corner: 0.089, middle: 0.105 },
} as const

/**
 * Jaw convention: a jaw starts at a cushion end (on the cushion line) and runs into the
 * pocket. Its direction is  cos(theta)*outward + sin(theta)*t,  where `outward` is the unit
 * vector pointing out of the table (opposite of the cushion normal) and `t` is the unit
 * tangent along the cushion pointing from the cushion end towards the pocket's side
 * (theta = 45 deg corner, 15 deg middle; i.e. theta is the angle against the cushion
 * normal). Real pockets taper: corner jaw tips are as far apart as the mouth, but the
 * middle jaws converge, so the throat (mouth - 2*JAW_LEN*sin15) is narrower than the mouth
 * (pool 0.104 m vs 0.130 m). The capture radius `r` is half the MOUTH, measured on the ball
 * centre from `c`; a ball reaches it only after passing between the jaws. The jaw normal is perpendicular to that direction and faces the pocket centre.
 */
function jaw(a: Vec2, outward: Vec2, t: Vec2, cs: number, sn: number, c: Vec2): Segment {
  const d = { x: cs * outward.x + sn * t.x, y: cs * outward.y + sn * t.y }
  const b = { x: a.x + JAW_LEN * d.x, y: a.y + JAW_LEN * d.y }
  let n = { x: -d.y, y: d.x }
  if (n.x * (c.x - a.x) + n.y * (c.y - a.y) < 0) n = { x: d.y, y: -d.x }
  return { a, b, n, kind: 'jaw' }
}

/**
 * Authentic worn Rocker-Kneipe table imperfections: 3 subtle shallow cloth hollows (divots) and 2 dead/dented
 * cushion sections. Coordinates scale with table dimensions so both 8-Ball and Snooker stay balanced and playable,
 * and every defect is rendered at these exact coordinates on the 3D table.
 */
export function makeDiveDefects(length: number, width: number): TableDefects {
  const hx = length / 2
  const hy = width / 2
  return {
    divots: [
      { x: -0.22 * hx, y: 0.28 * hy, r: 0.105, slope: 0.44, drag: 0.045 },
      { x: 0.34 * hx, y: -0.32 * hy, r: 0.095, slope: 0.4, drag: 0.04 },
      { x: 0.06 * hx, y: 0.04 * hy, r: 0.088, slope: 0.36, drag: 0.035 },
    ],
    deadSpots: [
      // seg 1: far long rail (+y, right half)
      { seg: 1, pos: 0.46 * hx, half: 0.17, eCushion: 0.68, skew: 0.058 },
      // seg 2: near long rail (-y, left half)
      { seg: 2, pos: -0.44 * hx, half: 0.16, eCushion: 0.7, skew: -0.052 },
    ],
  }
}

export function makeTable(kind: 'pool' | 'snooker', worn = false): Table {
  const s = SPEC[kind]
  const hx = s.length / 2
  const hy = s.width / 2
  const R = s.R
  const dc = s.corner * SQRT1_2 // cushion end distance from the corner (mouth = sqrt2 * dc)
  const hm = s.middle / 2

  const cushions: Segment[] = [
    // long sides (y = +-hy): left and right half
    { a: { x: -(hx - dc), y: hy }, b: { x: -hm, y: hy }, n: { x: 0, y: -1 }, kind: 'cushion' },
    { a: { x: hm, y: hy }, b: { x: hx - dc, y: hy }, n: { x: 0, y: -1 }, kind: 'cushion' },
    { a: { x: -(hx - dc), y: -hy }, b: { x: -hm, y: -hy }, n: { x: 0, y: 1 }, kind: 'cushion' },
    { a: { x: hm, y: -hy }, b: { x: hx - dc, y: -hy }, n: { x: 0, y: 1 }, kind: 'cushion' },
    // short sides (x = +-hx)
    { a: { x: hx, y: -(hy - dc) }, b: { x: hx, y: hy - dc }, n: { x: -1, y: 0 }, kind: 'cushion' },
    { a: { x: -hx, y: -(hy - dc) }, b: { x: -hx, y: hy - dc }, n: { x: 1, y: 0 }, kind: 'cushion' },
  ]

  const pockets: Pocket[] = []
  const jaws: Segment[] = []
  const off = 0.7 * R * SQRT1_2
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) {
      const c = { x: sx * (hx + off), y: sy * (hy + off) }
      pockets.push({ c, r: s.corner / 2, kind: 'corner' })
      // end on the long side, tangent towards the corner (along x)
      jaws.push(jaw({ x: sx * (hx - dc), y: sy * hy }, { x: 0, y: sy }, { x: sx, y: 0 }, SQRT1_2, SQRT1_2, c))
      // end on the short side, tangent towards the corner (along y)
      jaws.push(jaw({ x: sx * hx, y: sy * (hy - dc) }, { x: sx, y: 0 }, { x: 0, y: sy }, SQRT1_2, SQRT1_2, c))
    }
  for (const sy of [-1, 1]) {
    const c = { x: 0, y: sy * (hy + R) }
    pockets.push({ c, r: hm, kind: 'middle' })
    // tangent points from each cushion end towards x = 0
    jaws.push(jaw({ x: -hm, y: sy * hy }, { x: 0, y: sy }, { x: 1, y: 0 }, COS15, SIN15, c))
    jaws.push(jaw({ x: hm, y: sy * hy }, { x: 0, y: sy }, { x: -1, y: 0 }, COS15, SIN15, c))
  }

  const physics: Physics = {
    g: 9.81,
    muSlide: 0.2,
    muRoll: s.muRoll,
    // spin about the vertical axis slows by 5·muSpin·g/(2R): 12.0 rad/s² (pool), 13.1 (snooker) — Alciatore measured
    // 10–17 rad/s² (TP B.2), his table of constants 5–15
    muSpin: 0.014,
    eBall: 0.95,
    // ball-ball friction falls with the slip speed (Alciatore TP A.14, fitted to Marlow's data): 0.118 at rest → 0.0099
    muBall: 9.951e-3,
    muBallSlow: 0.108,
    muBallDecay: 1.088,
    // the cushion as measured by Mathavan et al. 2010 on a Riley snooker table: restitution 0.98, friction 0.14
    // (fitted to high-speed camera rebounds, valid up to 2.5 m/s into the cushion)
    eCushion: 0.98,
    muCushion: 0.14,
    // contact height: pool cushions 63.5 % of the ball diameter (WPA), snooker 70 % (Mathavan: sin θ = 2/5)
    noseH: (kind === 'snooker' ? 0.7 : 0.635) * 2 * R,
  }
  const railH = physics.noseH + 0.012
  return {
    kind,
    length: s.length,
    width: s.width,
    R,
    m: s.m,
    cushions: [...cushions, ...jaws],
    pockets,
    railH,
    physics,
    ...(worn ? { defects: makeDiveDefects(s.length, s.width) } : {}),
  }
}
