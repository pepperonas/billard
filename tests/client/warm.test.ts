import { describe, expect, it } from 'vitest'
import { Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, BoxGeometry, Texture, type WebGLRenderer } from 'three'
import { createWarmer } from '../../client/src/app/warm.ts'
import type { Post } from '../../client/src/render/post.ts'

/** A scene with one textured mesh (its texture has an image) and the environment set. */
function sceneWith(name: string): { scene: Scene; tex: Texture } {
  const scene = new Scene()
  const tex = new Texture({ width: 1, height: 1 } as unknown as HTMLImageElement)
  tex.name = name
  scene.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: tex })))
  scene.environment = new Texture()
  return { scene, tex }
}

/** A renderer whose compileAsync resolves only when told to. */
function fakeRenderer() {
  const pending: (() => void)[] = []
  const uploaded: Texture[] = []
  const r = {
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    compileAsync: () => new Promise<void>((ok) => pending.push(ok)),
    initTexture: (t: Texture) => uploaded.push(t),
  }
  return { renderer: r as unknown as WebGLRenderer, pending, uploaded }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('warm-up', () => {
  it('a stale compile (started before again()) does not take over: the new scene is warmed, the old texture never uploaded', async () => {
    const { renderer, pending, uploaded } = fakeRenderer()
    let current = sceneWith('old')
    const scene = new Scene()
    scene.environment = new Texture()
    scene.add(current.scene)
    const post = { renderHidden: () => {} } as unknown as Post
    const w = createWarmer({ renderer, scene, camera: new PerspectiveCamera(), post, level: () => 'low', poses: () => [], aspect: () => 1 })
    w.tick() // starts the compile of the old stage
    expect(pending.length).toBe(1)
    // a quality / table change: the old stage leaves, a new one comes in
    scene.remove(current.scene)
    const old = current
    current = sceneWith('new')
    scene.add(current.scene)
    w.again()
    w.tick() // starts the compile of the new stage
    expect(pending.length).toBe(2)
    pending[0]!() // the OLD compile resolves late
    await flush()
    for (let i = 0; i < 10; i++) w.tick()
    expect(w.done).toBe(false) // still waiting for the new compile
    expect(uploaded).not.toContain(old.tex)
    pending[1]!()
    await flush()
    for (let i = 0; i < 10; i++) w.tick()
    expect(w.done).toBe(true)
    expect(uploaded).toContain(current.tex)
    expect(uploaded).not.toContain(old.tex)
  })

  it('furniture that comes after the warm-up gave up waiting is shown and warmed too', async () => {
    const { renderer, pending } = fakeRenderer()
    const { scene } = sceneWith('room')
    let there = false
    const w = createWarmer({ renderer, scene, camera: new PerspectiveCamera(), post: { renderHidden: () => {} } as unknown as Post, level: () => 'low', poses: () => [], aspect: () => 1, furnished: () => there })
    const settle = async () => {
      pending.splice(0).forEach((f) => f())
      await flush()
      for (let i = 0; i < 5; i++) w.tick()
    }
    for (let i = 0; i < 500; i++) w.tick()
    expect(pending.length).toBe(0) // waits for the models first
    for (let i = 0; i < 200; i++) w.tick()
    expect(pending.length).toBe(1) // a slow line: warmed without them
    await settle()
    expect(w.done).toBe(true)
    there = true
    w.tick()
    expect(w.done).toBe(false)
    expect(pending.length).toBe(1)
    await settle()
    expect(w.done).toBe(true)
    for (let i = 0; i < 5; i++) w.tick()
    expect(w.done).toBe(true) // once, not over and over
  })
})
