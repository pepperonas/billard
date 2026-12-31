// Computes the strokes drawn on the landing page with the game's own simulation (shared/sim): the same aim, the same
// power, only the point where the cue meets the ball differs. Writes site/src/strokes.json (paths in metres).
// Usage: node tools/site-strokes.mjs   (Node 22+, runs the TypeScript sources directly)
import { writeFileSync } from 'node:fs'
import { makeTable, rackPool, simulate, strikeCue } from '../shared/sim/index.ts'

const OBJECT = { x: 0.9, y: 0.25 }
const CUE_BALL = { x: 0.4, y: 0 }
const POWER = 3.4
const TIP = 0.42
const CASES = { top: [0, TIP], left: [-TIP, 0], centre: [0, 0], right: [TIP, 0], bottom: [0, -TIP] }

const table = makeTable('pool')
const R = table.R
const pocket = table.pockets.map((p) => p.c).find((c) => c.x > 1 && c.y > 0)
/** The ghost ball: where the cue ball must be at the contact so the object ball leaves for the pocket. */
const ghost = (() => {
  const dx = pocket.x - OBJECT.x, dy = pocket.y - OBJECT.y, l = Math.hypot(dx, dy)
  return { x: OBJECT.x - (dx / l) * 2 * R, y: OBJECT.y - (dy / l) * 2 * R }
})()

/** Drops points that lie on the line of their neighbours (1.5 mm), so a path is a few dozen numbers. */
function thin(path, tol = 0.0015) {
  if (path.length < 3) return path
  const [a, b] = [path[0], path.at(-1)]
  let worst = 0, at = 0
  const l = Math.hypot(b[0] - a[0], b[1] - a[1])
  for (let i = 1; i < path.length - 1; i++) {
    const p = path[i]
    const d = l < 1e-9 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / l
    if (d > worst) { worst = d; at = i }
  }
  return worst < tol ? [a, b] : [...thin(path.slice(0, at + 1), tol).slice(0, -1), ...thin(path.slice(at), tol)]
}

const strokes = {}
for (const [name, [a, b]] of Object.entries(CASES)) {
  const all = rackPool(table, () => 0.5)
  const balls = [0, 1].map((id) => all.find((x) => x.id === id))
  Object.assign(balls[0].p, CUE_BALL)
  Object.assign(balls[1].p, OBJECT)
  const w = { table, balls }
  strikeCue(w, { dir: { x: ghost.x - CUE_BALL.x, y: ghost.y - CUE_BALL.y }, power: POWER, a, b, elev: 0.087 })
  const paths = [[], []]
  const res = simulate(w, () => balls.forEach((x, i) => {
    const q = paths[i], p = [x.p.x, x.p.y], last = q.at(-1)
    if (!x.potted && (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.001)) q.push(p)
  }), 4)
  const round = (q) => thin(q).map((p) => p.map((v) => Math.round(v * 1e4) / 1e4))
  const potted = res.events.filter((e) => e.type === 'pocket').map((e) => e.a)
  strokes[name] = { a, b, cue: round(paths[0]), ball: round(paths[1]), potted, time: Math.round(res.time * 10) / 10 }
  console.log(name, 'end', strokes[name].cue.at(-1), 'potted', potted, 'cushions', res.events.filter((e) => e.type === 'cushion' && e.a === 0).length, res.time.toFixed(1), 's')
}
writeFileSync(new URL('../site/src/strokes.json', import.meta.url), JSON.stringify({ length: table.length, width: table.width, R, pockets: table.pockets.map((p) => [p.c.x, p.c.y, p.r]), object: OBJECT, cueBall: CUE_BALL, power: POWER, strokes }) + '\n')
