import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import { PINT, PintWorld, type CueRod } from '../../client/src/render/pint-world.ts'
import { PintFilm, type FilmShot } from '../../client/src/render/pint-film.ts'
import { tableDims } from '../../client/src/render/table-geom.ts'

const DT = 1 / 60
const V = THREE.Vector3
const table = makeTable('pool', true)
const d = tableDims(table)
const rail = { y: table.railH, out: -(table.width / 2 + d.rail) }

function shoot(v: number, h: number, aspect = 16 / 9) {
  const w = new PintWorld(table)
  const film = new PintFilm(w, rail)
  const cue = (x: number): CueRod => ({ tip: new V(PINT.x + x, table.railH + h, rail.out + 0.75), axis: new V(0, 0, -1), length: 1.45, r0: 0.0065, r1: 0.015 })
  let t = 0
  for (; !w.falling && t < 6; t += DT) w.update(DT, cue(Math.min(0.1, -0.09 + v * t)))
  film.start()
  const shots: { shot: FilmShot; t: number; pace: number; pos: THREE.Vector3; look: THREE.Vector3; glass: THREE.Vector3; fov: number; phase: string }[] = []
  let real = 0
  for (; film.on && real < 30; real += DT) {
    const own = film.pace(DT)
    w.update(own, cue(0.1), true)
    const s = film.frame(DT, own, aspect)
    if (s && film.shot) shots.push({ shot: film.shot, t: real, pace: own / DT, pos: s.pos.clone(), look: s.look.clone(), glass: w.glass.p.clone(), fov: s.fov, phase: w.phase })
  }
  return { w, shots, real }
}

describe('the film of the falling pint', () => {
  it('shows all four shots in order, however the glass was hit, and is over in good time', () => {
    for (const [v, h] of [[0.3, 0.03], [0.8, 0.06], [2, 0.09]] as const) {
      const { shots, real, w } = shoot(v, h)
      expect([...new Set(shots.map((s) => s.shot))], `${v}`).toEqual(['over', 'fall', 'break', 'after'])
      expect(w.phase).toBe('broken')
      expect(real).toBeGreaterThan(6)
      expect(real).toBeLessThan(14)
    }
  })

  it('is down at the floor before the glass is, and all but stops time when it breaks', () => {
    const { shots } = shoot(0.8, 0.06)
    const cut = shots.findIndex((s) => s.shot === 'break')
    const blow = shots.findIndex((s) => s.phase === 'broken')
    expect(blow - cut).toBeGreaterThan(8)
    expect(shots[blow]!.pace).toBeLessThan(0.06)
    expect(shots.at(-1)!.pace).toBeGreaterThan(0.95)
  })

  it('keeps the glass in the picture, and the camera out of the table and the floor', () => {
    for (const aspect of [16 / 9, 9 / 19]) {
      const cam = new THREE.PerspectiveCamera()
      for (const s of shoot(1.2, 0.06, aspect).shots) {
        expect(s.pos.y).toBeGreaterThan(d.floor + 0.04)
        expect(s.pos.z).toBeLessThan(rail.out)
        if (s.phase === 'broken') continue
        cam.fov = s.fov
        cam.aspect = aspect
        cam.position.copy(s.pos)
        cam.lookAt(s.look)
        cam.updateProjectionMatrix()
        cam.updateMatrixWorld()
        const p = s.glass.clone().project(cam)
        expect(Math.max(Math.abs(p.x), Math.abs(p.y)), `${aspect} ${s.shot} ${s.t}`).toBeLessThan(1)
      }
    }
  })

  it('gives the picture back even if the glass never comes down', () => {
    const w = new PintWorld(table)
    const film = new PintFilm(w, rail)
    film.start()
    let real = 0
    for (; film.on && real < 30; real += DT) film.frame(DT, film.pace(DT), 1.6)
    expect(real).toBeLessThan(10)
  })

  it('moves evenly in slow motion: no frame stands still while the glass falls', () => {
    const { shots } = shoot(0.8, 0.06)
    const fall = shots.filter((s) => s.shot === 'break' && s.phase !== 'broken')
    const steps = fall.slice(1).map((s, i) => fall[i]!.glass.y - s.glass.y)
    expect(Math.min(...steps)).toBeGreaterThan(0)
  })
})

describe('what is left on the floor', () => {
  it('a wet floor full of glass: a puddle, most of the wall in many pieces, all at rest', () => {
    for (const [v, h] of [[0.3, 0.03], [0.8, 0.06], [2, 0.09]] as const) {
      const { w } = shoot(v, h)
      for (let i = 0; i < 60 * 12; i++) w.update(DT, null)
      const wet = w.floor.h.reduce((n, x) => n + (x > 1e-4 ? w.floor.dx ** 2 : 0), 0)
      expect(w.floor.volume, `${v}`).toBeGreaterThan(6e-5)
      expect(wet, `${v}`).toBeGreaterThan(0.05)
      expect(w.shards.length).toBeGreaterThan(60)
      expect(w.splinters.every((s) => s.still)).toBe(true)
      for (const s of w.shards) {
        const b = s.held ? w.foot : s.body
        expect(b.asleep).toBe(true)
        // every corner lies on or above the boards, none of them hangs in the air
        const low = Math.min(...b.pts.map((q) => q.clone().applyQuaternion(b.q).y + b.p.y)) - d.floor
        expect(low).toBeGreaterThan(-0.0015)
        expect(low).toBeLessThan(0.003)
      }
    }
  })
})
