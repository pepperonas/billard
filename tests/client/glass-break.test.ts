import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { breakWall, type Piece, type Wall } from '../../client/src/render/glass-break.ts'
import { outer, PINT } from '../../client/src/render/pint-world.ts'

const wall: Wall = { outer, thick: PINT.wall, from: PINT.inside, to: PINT.height }
const dice = (seed: number) => {
  let s = seed >>> 0
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
}
const broken = (seed = 7, hit = { a: 1, y: 0.1 }) => breakWall(wall, hit, 90, dice(seed))
/** The wall unrolled the way the pieces measure it. */
const sheet = 2 * Math.PI * outer((wall.from + wall.to) / 2) * (wall.to - wall.from)
const sum = (ps: Piece[]) => ps.reduce((n, p) => n + p.area, 0)

describe('the glass in pieces', () => {
  it('put together again they are the whole wall: nothing missing, nothing twice', () => {
    for (const seed of [1, 7, 99]) for (const y of [0.02, 0.07, 0.13]) {
      const ps = broken(seed, { a: 2, y })
      expect(ps.length).toBeGreaterThan(60)
      expect(sum(ps) / sheet, `${seed} ${y}`).toBeGreaterThan(0.985)
      expect(sum(ps) / sheet, `${seed} ${y}`).toBeLessThan(1.0001)
    }
  })

  it('small round the blow, large further away', () => {
    const ps = broken()
    const mean = (f: (p: Piece) => boolean) => sum(ps.filter(f)) / ps.filter(f).length
    expect(mean((p) => p.far > 0.05)).toBeGreaterThan(3 * mean((p) => p.far < 0.02))
  })

  it('every piece is a closed body on the glass: its points lie on the wall, its edges between both faces', () => {
    for (const p of broken()) {
      const edges = new Map<string, number>()
      const key = (i: number) => [0, 1, 2].map((k) => Math.round(p.pos[3 * i + k]! * 1e7)).join()
      for (let t = 0; t < p.idx.length; t += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
        const e = [key(p.idx[t + a]!), key(p.idx[t + b]!)].sort().join('|')
        edges.set(e, (edges.get(e) ?? 0) + 1)
      }
      for (const n of edges.values()) expect(n % 2).toBe(0)
      for (let i = 0; i < p.edge.length; i++) {
        const v = new THREE.Vector3().fromArray(p.pos, 3 * i).add(p.at)
        const r = Math.hypot(v.x, v.z)
        const off = Math.min(Math.abs(r - outer(v.y)), Math.abs(r - outer(v.y) + PINT.wall))
        expect(off).toBeLessThan(1e-6)
      }
    }
  })

  it('breaks the same way for the same fall', () => {
    expect(broken(3)).toEqual(broken(3))
    expect(broken(3)).not.toEqual(broken(4))
  })
})
