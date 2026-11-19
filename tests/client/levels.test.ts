import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { LevelSwap } from '../../client/src/render/levels.ts'
import { disposeTree, texturesOf } from '../../client/src/render/dispose.ts'
import type { Quality } from '../../client/src/render/quality.ts'

type S = { q: Quality; ready: boolean; disposed: boolean }

function setup(start: Quality = 'high') {
  const built: S[] = []
  const swaps: Quality[] = []
  const swap = new LevelSwap<S>(
    start,
    (q) => {
      const s = { q, ready: false, disposed: false }
      built.push(s)
      return s
    },
    (s) => s.ready,
    (s) => {
      s.disposed = true
    },
  )
  return { swap, built, swaps }
}

describe('LevelSwap: build new, swap, then free old', () => {
  it('keeps showing the old stage until the new one is ready, then swaps and frees the old one', () => {
    const { swap, built } = setup()
    const first = swap.current
    expect(built).toHaveLength(1)
    swap.request('low')
    expect(built).toHaveLength(2)
    expect(swap.tick(() => {})).toBe(false)
    expect(swap.current).toBe(first)
    expect(first.disposed).toBe(false)
    built[1]!.ready = true
    const seen: Quality[] = []
    expect(swap.tick((s, q) => seen.push(q))).toBe(true)
    expect(seen).toEqual(['low'])
    expect(swap.current).toBe(built[1])
    expect(swap.level).toBe('low')
    expect(first.disposed).toBe(true)
    expect(swap.pending).toBe(false)
  })

  it('the swap callback runs before the old stage is freed', () => {
    const { swap, built } = setup()
    const first = swap.current
    swap.request('medium')
    built[1]!.ready = true
    let oldAlive = false
    swap.tick(() => {
      oldAlive = !first.disposed
    })
    expect(oldAlive).toBe(true)
    expect(first.disposed).toBe(true)
  })

  it('asking for the current level again does nothing', () => {
    const { swap, built } = setup()
    swap.request('high')
    expect(built).toHaveLength(1)
  })

  it('a new request while one is pending frees the pending stage; going back cancels it', () => {
    const { swap, built } = setup()
    swap.request('medium')
    swap.request('low')
    expect(built).toHaveLength(3)
    expect(built[1]!.disposed).toBe(true)
    swap.request('high')
    expect(built[2]!.disposed).toBe(true)
    expect(swap.pending).toBe(false)
    expect(built).toHaveLength(3)
    expect(swap.current).toBe(built[0])
  })

  it('high → low → high: one build and one free per switch, nothing left over', () => {
    const { swap, built } = setup()
    for (const q of ['low', 'high'] as const) {
      swap.request(q)
      built.at(-1)!.ready = true
      swap.tick(() => {})
    }
    expect(built).toHaveLength(3)
    expect(built.filter((s) => !s.disposed)).toEqual([swap.current])
  })
})

describe('dispose keeps textures the new stage still uses', () => {
  it('frees only textures not in the keep set', () => {
    const shared = new THREE.Texture()
    const own = new THREE.Texture()
    let sharedFreed = 0
    let ownFreed = 0
    shared.addEventListener('dispose', () => sharedFreed++)
    own.addEventListener('dispose', () => ownFreed++)
    const old = new THREE.Group()
    old.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: shared, normalMap: own })))
    const next = new THREE.Group()
    next.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: shared })))
    expect(texturesOf(next).has(shared)).toBe(true)
    disposeTree(old, texturesOf(next))
    expect(sharedFreed).toBe(0)
    expect(ownFreed).toBe(1)
  })
})

describe('LevelSwap.reset (context loss)', () => {
  it('builds the current level anew, frees the old stage and any pending one, and keeps the level', () => {
    const { swap, built } = setup('medium')
    const first = swap.current
    swap.request('low')
    const pending = built[1]!
    const fresh = swap.reset()
    expect(fresh).toBe(swap.current)
    expect(fresh).not.toBe(first)
    expect(fresh.q).toBe('medium')
    expect(swap.level).toBe('medium')
    expect(first.disposed).toBe(true)
    expect(pending.disposed).toBe(true)
    expect(fresh.disposed).toBe(false)
    expect(swap.pending).toBe(false)
  })
})
