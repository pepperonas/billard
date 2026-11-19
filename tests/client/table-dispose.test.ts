import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { disposeTree } from '../../client/src/render/dispose.ts'

/** Counts dispose events per object, so double disposal and leaks both show. */
function counter() {
  const n = new Map<object, number>()
  const watch = <T extends THREE.EventDispatcher<{ dispose: object }>>(o: T): T => {
    n.set(o, 0)
    o.addEventListener('dispose', () => n.set(o, (n.get(o) ?? 0) + 1))
    return o
  }
  return { n, watch }
}

describe('disposeTree (a table subtree)', () => {
  it('releases every geometry, material and texture slot exactly once, shared ones included', () => {
    const { n, watch } = counter()
    const map = watch(new THREE.Texture())
    const normal = watch(new THREE.Texture())
    const rough = watch(new THREE.Texture())
    const alpha = watch(new THREE.Texture())
    const g1 = watch(new THREE.BufferGeometry())
    const g2 = watch(new THREE.BufferGeometry())
    const shared = watch(new THREE.MeshPhysicalMaterial({ map, normalMap: normal, roughnessMap: rough }))
    const net = watch(new THREE.MeshStandardMaterial({ alphaMap: alpha, map }))
    const root = new THREE.Group()
    const inner = new THREE.Group()
    root.add(new THREE.Mesh(g1, shared), inner)
    inner.add(new THREE.Mesh(g2, [shared, net]), new THREE.Mesh(g1, net))
    disposeTree(root)
    for (const [o, count] of n) expect(count, (o as { type?: string }).type).toBe(1)
    expect(n.size).toBe(8)
  })
})
