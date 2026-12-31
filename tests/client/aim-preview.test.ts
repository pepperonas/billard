import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PreviewEngine, positionKey, type FromPreview, type PreviewPos, type ToPreview } from '../../client/src/aim/preview-engine.ts'
import { computeSnapTargets, legalTargetIds, MagneticSnap, SNAP_ENTER, SNAP_EXIT, type SnapTarget } from '../../client/src/aim/snap.ts'
import { computeTrajectory, quickVerdict, simplifyPath } from '../../client/src/aim/trajectory.ts'
import { bindPointer, type PointerDeps } from '../../client/src/input/pointer.ts'
import { PreviewRunner, type PreviewWorkerLike } from '../../client/src/sim/preview-runner.ts'
import { minElevation, newGame, play, type Game } from '../../shared/game/index.ts'
import { rng } from '../../shared/rng.ts'

const dirOf = (a: number) => ({ x: Math.cos(a), y: Math.sin(a) })
const cueOf = (g: Game) => g.world.balls.find((b) => b.id === 0)!.p

/** A seeded position: every ball somewhere on the cloth, each object ball kept with probability `keep`. */
function scatter(kind: '8ball' | 'snooker', seed: number, keep: number, colours = false): Game {
  const r = rng(seed)
  const g = newGame(kind, seed, 0)
  const t = g.world.table
  const pos: { x: number; y: number }[] = []
  for (const b of g.world.balls) {
    for (;;) {
      const p = { x: (r() * 2 - 1) * (t.length / 2 - 2 * t.R), y: (r() * 2 - 1) * (t.width / 2 - 2 * t.R) }
      if (pos.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 2.1 * t.R)) continue
      pos.push(p)
      b.p = p
      break
    }
    b.potted = b.id !== 0 && !(colours && b.id > 15) && r() > keep
  }
  g.rules.ballInHand = 'none'
  if (g.rules.kind === '8ball') {
    g.rules.phase = 'groups'
    g.rules.groups = ['solids', 'stripes']
  }
  g.shotNo = 6
  return g
}

describe('the preview judges by the real rules', () => {
  /** Shown verdict against `play` over seeded strokes aimed near some ball. */
  function wrong(n: number, make: (seed: number) => Game, nominate: (r: () => number) => number | undefined): { bad: string[]; fouls: number; judged: number } {
    const bad: string[] = []
    let fouls = 0
    let judged = 0
    for (let i = 0; i < n; i++) {
      const g = make(1000 + i)
      const r = rng(77 + i)
      const c = cueOf(g)
      const objs = g.world.balls.filter((b) => b.id !== 0 && !b.potted)
      const b = objs[Math.floor(r() * objs.length)]!
      const dir = dirOf(Math.atan2(b.p.y - c.y, b.p.x - c.x) + (r() - 0.5) * 0.08)
      const elev = Math.max(0.087, minElevation(g.world, 0, dir))
      if (!Number.isFinite(elev)) continue
      const shot = { dir, power: 1 + 5 * r(), a: 0, b: 0, elev }
      const nom = nominate(r)
      const seen = quickVerdict(g.world, g.world.table, c, shot, g, false, null, nom ?? null)
      const real = structuredClone(g)
      const res = play(real, nom === undefined ? { shot } : { shot, nominate: nom })
      if (!res.ok) continue
      judged++
      const pots = res.events.some((e) => e.type === 'pocket' && e.a !== 0)
      const want = res.verdict.foul ? 'foul' : pots && res.verdict.continues ? 'good' : 'neutral'
      if (want === 'foul') fouls++
      if (seen !== want) bad.push(`${i}: shown ${seen}, real ${want} ${res.verdict.foul ?? ''}`)
    }
    return { bad, fouls, judged }
  }
  const snooker = (on: 'red' | 'colour', freeBall = false) => (seed: number) => {
    const g = scatter('snooker', seed, 0.5, true)
    if (g.rules.kind === 'snooker') Object.assign(g.rules, { on, freeBall })
    return g
  }
  it.each([
    ['red on', snooker('red'), () => undefined],
    ['colour on, none nominated', snooker('colour'), () => undefined],
    ['colour on, one nominated', snooker('colour'), (r: () => number) => 16 + Math.floor(r() * 6)],
    ['free ball', snooker('red', true), (r: () => number) => 16 + Math.floor(r() * 6)],
  ] as [string, (seed: number) => Game, (r: () => number) => number | undefined][])('snooker, %s', (_n, make, nom) => {
    const { bad, fouls, judged } = wrong(40, make, nom)
    expect(bad).toEqual([])
    expect(judged).toBeGreaterThan(30)
    expect(fouls).toBeGreaterThan(3)
  })

  it('a nominated colour is the only legal target; on a free ball it counts beside the reds', () => {
    const g = snooker('colour')(3)
    expect([...legalTargetIds(g, false)].sort()).toEqual([16, 17, 18, 19, 20, 21])
    expect([...legalTargetIds(g, false, 19)]).toEqual([19])
    const f = snooker('red', true)(3)
    const legal = legalTargetIds(f, false, 19)
    expect(legal.has(19)).toBe(true)
    expect(legal.has(20)).toBe(false)
    expect([...legal].some((id) => id <= 15)).toBe(true)
  })
})

describe('verified magnet targets', () => {
  it('every target pots with the stroke it was searched for, with and without side spin', () => {
    let n = 0
    for (const [seed, a] of [[11, 0], [12, 0], [13, 0.4], [14, -0.4]] as const) {
      const g = scatter('8ball', seed, 0.45)
      const c = cueOf(g)
      const base = { power: 2.6, a, b: 0, elev: 0.087 }
      for (const t of computeSnapTargets(g, g.world.table, c, false, null, base)) {
        const elev = Math.max(base.elev, minElevation(g.world, 0, t.dir, undefined, { a, b: 0 }))
        expect(quickVerdict(g.world, g.world.table, c, { ...base, elev, dir: t.dir }, g)).toBe('good')
        n++
      }
    }
    expect(n).toBeGreaterThan(5)
  }, 30_000)
})

describe('MagneticSnap: neighbours and late answers', () => {
  const at = (angle: number, ballId = 1): SnapTarget => ({ angle, dir: dirOf(angle), ballId })
  it('a neighbour inside the release jump catches the cue instead of being skipped', () => {
    const [a, b] = [at(0), at(0.04, 2)]
    const m = new MagneticSnap()
    m.turn(dirOf(-0.02), 0.01, false, [a, b])
    expect(m.turn(a.dir, SNAP_EXIT + 0.001, false, [a, b])).toEqual(b.dir)
    expect(m.snapped).toBe(true)
    // the other way there is none: it comes free as before
    const f = new MagneticSnap()
    f.turn(dirOf(-0.02), 0.01, false, [a, b])
    const freed = f.turn(a.dir, -SNAP_EXIT - 0.001, false, [a, b])
    expect(f.snapped).toBe(false)
    expect(Math.atan2(freed.y, freed.x)).toBeLessThan(-SNAP_ENTER)
  })
  it('a released target stays released when the list is searched anew', () => {
    const m = new MagneticSnap()
    m.turn(dirOf(0.02), -0.01, false, [at(0)])
    const freed = m.turn(dirOf(0), SNAP_EXIT + 0.001, false, [at(0)])
    m.turn(freed, -0.02, false, [at(0.0004)])
    expect(m.snapped).toBe(false)
  })
  it('an unknown verdict holds a pot detent, a known miss lets it go; drop() does not grab the same line again', () => {
    const m = new MagneticSnap()
    m.turn(dirOf(0.5), 0.001, false, [], [], 'good')
    expect(m.snapped).toBe(true)
    m.turn(dirOf(0.5), 0.001, false, [], [], 'unknown')
    expect(m.snapped).toBe(true)
    m.turn(dirOf(0.5), 0.001, false, [], [], 'neutral')
    expect(m.snapped).toBe(false)
    const d = new MagneticSnap()
    d.turn(dirOf(0.02), -0.01, false, [at(0)])
    d.drop()
    d.turn(dirOf(0), 0.001, false, [at(0)])
    expect(d.snapped).toBe(false)
    expect(d.canGrab(0)).toBe(false)
  })
})

describe('simplifyPath', () => {
  it('keeps corners and a straight return, drops what a line covers', () => {
    const line = Array.from({ length: 60 }, (_, i) => ({ x: i * 0.014, y: 0 }))
    const up = Array.from({ length: 30 }, (_, i) => ({ x: 59 * 0.014, y: (i + 1) * 0.014 }))
    expect(simplifyPath([...line, ...up])).toEqual([line[0], line[59], up[29]])
    const back = [...line].reverse().slice(1)
    expect(simplifyPath([...line, ...back])).toEqual([line[0], line[59], line[0]])
  })
  it('every path of hard strokes fits the guide buffer (320 segments)', () => {
    for (let s = 1; s <= 12; s++) {
      const g = scatter(s % 2 ? 'snooker' : '8ball', s, 0.7)
      const t = computeTrajectory(g.world, g.world.table, cueOf(g), { dir: dirOf(s), power: 8, a: 0.3, b: 0.2, elev: 0.1 })
      for (const tr of t.tracks) expect(tr.points.length - 1).toBeLessThanOrEqual(320)
    }
  })
})

describe('PreviewEngine and PreviewRunner', () => {
  const g = scatter('8ball', 11, 0.45)
  const pos: PreviewPos = { game: g, cue: cueOf(g), training: false, call: null, nominate: null }
  const base = { power: 2.6, a: 0, b: 0, elev: 0.087 }
  const pot = computeSnapTargets(g, g.world.table, cueOf(g), false, null, base)[0]!
  const shot = { ...base, dir: pot.dir }

  it('the path goes before a running target search, the scores after the path, only the newest stroke counts', () => {
    const out: FromPreview[] = []
    const e = new PreviewEngine((m) => out.push(m))
    e.push({ id: 1, kind: 'targets', pos, base })
    e.step()
    e.push({ id: 2, kind: 'traj', pos, shot: { ...shot, dir: dirOf(1) }, powerPct: 50, safety: true })
    e.push({ id: 3, kind: 'traj', pos, shot, powerPct: 50, safety: true })
    e.step()
    expect(out.map((m) => m.id)).toEqual([3])
    const first = out[0]!
    if (first.kind !== 'traj') throw new Error('path first')
    expect(first.data.verdict).toBe('good')
    expect(first.data.tracks.filter((t) => t.potted).every((t) => t.safety === undefined)).toBe(true)
    while (e.step());
    expect(out.map((m) => `${m.kind}${m.id}`)).toEqual(['traj3', 'traj3', 'targets1'])
    const scored = out[1]!
    if (scored.kind !== 'traj') throw new Error('scores second')
    expect(scored.data.tracks.filter((t) => t.potted && !t.cue).every((t) => t.safety! >= 5 && t.safety! <= 100)).toBe(true)
  }, 20_000)

  it('positionKey sees a moved ball, the call and the nomination', () => {
    const moved = structuredClone(pos)
    moved.game.world.balls.find((b) => b.id !== 0 && !b.potted)!.p.x += 0.001
    const keys = [pos, moved, { ...pos, call: 1 }, { ...pos, nominate: 17 }].map(positionKey)
    expect(new Set(keys).size).toBe(4)
    expect(positionKey(structuredClone(pos))).toBe(keys[0])
  })

  function fake() {
    const sent: ToPreview[] = []
    const w: PreviewWorkerLike & { dead: boolean } = { postMessage: (m) => void sent.push(m), terminate: () => void (w.dead = true), onmessage: null, onerror: null, dead: false }
    return { sent, w, run: new PreviewRunner(() => w) }
  }
  const data = (verdict: 'good' | 'foul') => ({ tracks: [], powerPct: 50, verdict })

  it('asks once per stroke, keeps the last answer while the aim moves, never for another position', () => {
    const { sent, w, run } = fake()
    expect(run.want(pos, shot, 50, true)).toBeNull()
    run.want(pos, shot, 50, true)
    expect(sent.length).toBe(1)
    w.onmessage!({ data: { id: sent[0]!.id, kind: 'traj', data: data('good') } })
    expect(run.exact(pos, shot)?.data.verdict).toBe('good')
    const other = { ...shot, dir: dirOf(1) }
    expect(run.want(pos, other, 50, true)?.data.verdict).toBe('good')
    expect(run.exact(pos, other)).toBeNull()
    w.onmessage!({ data: { id: sent[1]!.id, kind: 'traj', data: data('foul') } })
    // a late answer to the older stroke changes nothing
    w.onmessage!({ data: { id: sent[0]!.id, kind: 'traj', data: data('good') } })
    expect(run.exact(pos, other)?.data.verdict).toBe('foul')
    expect(run.want({ ...pos, call: 2 }, other, 50, true)).toBeNull()
  })

  it('targets are searched anew for another power, not for a tiny change; old answers are ignored', () => {
    const { sent, w, run } = fake()
    run.wantTargets(pos, base)
    run.wantTargets(pos, { ...base, power: base.power + 0.001 })
    expect(sent.length).toBe(1)
    w.onmessage!({ data: { id: sent[0]!.id, kind: 'targets', targets: [pot] } })
    expect(run.wantTargets(pos, { ...base, power: 5 })).toEqual([pot])
    expect(sent.length).toBe(2)
    w.onmessage!({ data: { id: sent[0]!.id, kind: 'targets', targets: [] } })
    expect(run.wantTargets(pos, { ...base, power: 5 })).toEqual([pot])
    expect(run.wantTargets({ ...pos, call: 1 }, base)).toEqual([])
  })

  it('a worker that fails is replaced by the page', async () => {
    const { w, run } = fake()
    run.want(pos, shot, 50, false)
    w.onerror!(new Error('gone'))
    expect(w.dead).toBe(true)
    await vi.waitFor(() => expect(run.want(pos, shot, 50, false)?.data.verdict).toBe('good'), 5000)
    await vi.waitFor(() => expect(run.wantTargets(pos, base).length).toBeGreaterThan(0), 15_000)
  }, 25_000)
})

describe('three fingers never strike', () => {
  let win: EventTarget
  beforeEach(() => {
    win = Object.assign(new EventTarget(), { setTimeout, clearTimeout })
    vi.stubGlobal('window', win)
  })
  afterEach(() => vi.unstubAllGlobals())
  function setup() {
    const log = { pulls: 0, releases: 0, cancels: 0, turns: 0 }
    const canvas = new EventTarget()
    bindPointer({
      canvas, canAim: () => true, keysBusy: () => false, turn: () => log.turns++, beginPull() {}, pull: () => log.pulls++, release: () => log.releases++, cancel: () => log.cancels++,
      cueBall: () => ({ x: 200, y: 400, r: 14 }), cueOnScreen: () => null, pullAxis: () => ({ back: { x: 0, y: 1 }, pxPerM: 600 }), aimCam: () => true, cloth: () => ({ x: 0, y: 0 }), cueSim: () => ({ x: 0, y: 0 }),
    } as unknown as PointerDeps)
    const ev = (t: EventTarget, type: string, id: number, x: number, y: number) =>
      t.dispatchEvent(Object.assign(new Event(type), { pointerId: id, clientX: x, clientY: y, pointerType: 'touch', button: 0, shiftKey: false, altKey: false }))
    return { log, canvas, ev }
  }
  it('the swipe with its first finger on the cue ball drops the pull; afterwards one finger strikes again', () => {
    const { log, canvas, ev } = setup()
    for (const [i, x] of [200, 280, 360].entries()) ev(canvas, 'pointerdown', i + 1, x, 400)
    expect(log.cancels).toBe(1)
    for (const y of [360, 320, 380, 460]) for (const i of [1, 2, 3]) ev(win, 'pointermove', i, 120 + 80 * i, y)
    ev(win, 'pointerup', 2, 280, 460)
    ev(win, 'pointermove', 1, 200, 500)
    // a finger put down again before all are lifted is still part of the gesture
    ev(canvas, 'pointerdown', 4, 200, 400)
    for (const i of [4, 1, 3]) ev(win, 'pointerup', i, 200, 460)
    expect(log).toMatchObject({ pulls: 0, releases: 0, turns: 0 })
    ev(canvas, 'pointerdown', 5, 200, 400)
    ev(win, 'pointermove', 5, 200, 460)
    ev(win, 'pointerup', 5, 200, 460)
    expect(log.releases).toBe(1)
  })
})
