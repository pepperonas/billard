import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { hidingSkipped, msaaSamples, Post, passesFor, SKIP_OVERRIDE, type Chain, type PassName } from '../../client/src/render/post.ts'
import { LEVELS, QUALITY } from '../../client/src/render/quality.ts'

describe('post-processing chain per level', () => {
  it('lists the passes of each level (spectator camera, motion allowed)', () => {
    const on = { dof: true }
    expect(passesFor(QUALITY.low, on)).toEqual([])
    expect(passesFor(QUALITY.medium, on)).toEqual(['render', 'bloom', 'vignette', 'output'])
    expect(passesFor(QUALITY.high, on)).toEqual(['render', 'gtao', 'bloom', 'smaa', 'vignette', 'output'])
    expect(passesFor(QUALITY.ultra, on)).toEqual(['render', 'gtao', 'bloom', 'bokeh', 'smaa', 'vignette', 'output'])
  })

  it('depth of field only on ultra and only where it is allowed (spectator view, no reduced motion)', () => {
    for (const l of LEVELS) expect(passesFor(QUALITY[l], { dof: false })).not.toContain('bokeh')
    expect(LEVELS.filter((l) => passesFor(QUALITY[l], { dof: true }).includes('bokeh'))).toEqual(['ultra'])
  })

  it('every chain renders the scene first and tone-maps last (once)', () => {
    for (const l of LEVELS) {
      const p = passesFor(QUALITY[l], { dof: true })
      if (!p.length) continue
      expect(p[0]).toBe('render')
      expect(p.at(-1)).toBe('output')
      expect(p.filter((x) => x === 'output')).toHaveLength(1)
    }
  })
})

/** A renderer stand-in: only the direct draw is used without a chain. */
const direct = (draw: () => void) => ({ render: draw }) as unknown as THREE.WebGLRenderer

/** A chain factory that counts what it builds and frees. */
function counting() {
  const log = { builds: [] as PassName[][], disposed: 0, renders: 0, direct: 0 }
  const make = (passes: PassName[]): Chain => ({
    render: () => void log.renders++,
    setSize: () => {},
    setFocus: () => {},
    setDof: () => {},
    dispose: () => void log.disposed++,
  })
  const factory = (passes: PassName[]) => {
    log.builds.push(passes)
    return make(passes)
  }
  return { log, factory }
}

describe('Stufenwechsel', () => {
  it('rebuilds the composer once per switch and frees the old one (high → low → high)', () => {
    const { log, factory } = counting()
    const post = new Post(direct(() => void log.direct++), new THREE.Scene(), new THREE.PerspectiveCamera(), factory)
    post.configure(QUALITY.high)
    expect(log.builds).toHaveLength(1)
    post.render()
    expect(log.renders).toBe(1)

    // the same level again: nothing rebuilt
    post.configure(QUALITY.high)
    expect(log.builds).toHaveLength(1)
    expect(log.disposed).toBe(0)

    // high → low: the composer is freed, low draws directly
    post.configure(QUALITY.low)
    expect(log.builds).toHaveLength(1)
    expect(log.disposed).toBe(1)
    post.render()
    expect(log.direct).toBe(1)
    expect(log.renders).toBe(1)

    // low → high: exactly one new composer
    post.configure(QUALITY.high)
    expect(log.builds).toHaveLength(2)
    expect(log.disposed).toBe(1)
    post.render()
    expect(log.renders).toBe(2)

    // high → medium: one build, the high chain freed
    post.configure(QUALITY.medium)
    expect(log.builds).toHaveLength(3)
    expect(log.disposed).toBe(2)
    expect(log.builds[2]).toEqual(passesFor(QUALITY.medium, { dof: false }))

    post.dispose()
    expect(log.disposed).toBe(3)
  })

  it('switching depth of field on and off on ultra rebuilds nothing: the bokeh pass is built in and toggled', () => {
    const log = { builds: [] as PassName[][], disposed: 0, dof: [] as boolean[] }
    const post = new Post(direct(() => {}), new THREE.Scene(), new THREE.PerspectiveCamera(), (passes) => {
      log.builds.push(passes)
      return { render() {}, setSize() {}, setFocus() {}, setDof: (on: boolean) => void log.dof.push(on), dispose: () => void log.disposed++ }
    })
    // first frame in the aim camera: no depth of field, but the chain already holds the (disabled) bokeh pass
    post.configure(QUALITY.ultra, { dof: false })
    expect(log.builds).toHaveLength(1)
    expect(log.builds[0]).toContain('bokeh')
    expect(log.dof.at(-1)).toBe(false)
    expect(post.passes).not.toContain('bokeh')
    // tv camera (a stroke), back to aim, reduced motion on and off: never a rebuild, never a dispose
    for (const dof of [true, false, true, false, true]) {
      post.configure(QUALITY.ultra, { dof })
      expect(log.dof.at(-1)).toBe(dof)
      expect(post.passes.includes('bokeh')).toBe(dof)
    }
    expect(log.builds).toHaveLength(1)
    expect(log.disposed).toBe(0)
  })

  it('levels without depth of field build no bokeh pass at all', () => {
    const { log, factory } = counting()
    const post = new Post(direct(() => {}), new THREE.Scene(), new THREE.PerspectiveCamera(), factory)
    for (const l of ['medium', 'high'] as const) {
      post.configure(QUALITY[l], { dof: true })
      expect(log.builds.at(-1)).not.toContain('bokeh')
    }
  })

  it('a chain built later starts with the depth-of-field switch as last set', () => {
    const dof: boolean[] = []
    const post = new Post(direct(() => {}), new THREE.Scene(), new THREE.PerspectiveCamera(), () => ({ render() {}, setSize() {}, setFocus() {}, setDof: (on: boolean) => void dof.push(on), dispose() {} }))
    post.configure(QUALITY.high, { dof: true })
    post.configure(QUALITY.ultra, { dof: true })
    expect(dof.at(-1)).toBe(true)
  })

  it('passes size and focus on to the current chain, also to one built later', () => {
    const sizes: number[][] = []
    const focus: number[] = []
    const post = new Post(direct(() => {}), new THREE.Scene(), new THREE.PerspectiveCamera(), () => ({ render() {}, setSize: (w, h, r) => void sizes.push([w, h, r]), setFocus: (d) => void focus.push(d), setDof() {}, dispose() {} }))
    post.setSize(800, 600, 2)
    post.setFocus(3)
    post.configure(QUALITY.ultra, { dof: true })
    expect(sizes.at(-1)).toEqual([800, 600, 2])
    expect(focus.at(-1)).toBe(3)
    post.setFocus(4)
    expect(focus.at(-1)).toBe(4)
  })
})

describe('anti-aliasing per chain', () => {
  it('MSAA only where there is no SMAA (medium), at any pixel ratio', () => {
    expect(msaaSamples(passesFor(QUALITY.medium))).toBe(4)
    expect(msaaSamples(passesFor(QUALITY.high))).toBe(0)
    expect(msaaSamples(passesFor(QUALITY.ultra, { dof: true }))).toBe(0)
  })

  it('the chain is built with those samples and not rebuilt on a resize', () => {
    const built: number[] = []
    let freed = 0
    const post = new Post(direct(() => {}), new THREE.Scene(), new THREE.PerspectiveCamera(), (_p, _q, samples) => {
      built.push(samples)
      return { render() {}, setSize() {}, setFocus() {}, setDof() {}, dispose: () => void freed++ }
    })
    post.setSize(800, 600, 1)
    post.configure(QUALITY.medium)
    post.setSize(900, 600, 2)
    post.configure(QUALITY.high)
    post.setSize(900, 600, 1)
    expect(built).toEqual([4, 0])
    expect(freed).toBe(1)
  })
})

describe('override-material passes skip a faded lamp', () => {
  it('hidingSkipped hides objects flagged SKIP_OVERRIDE during the draw and restores them after', () => {
    const scene = new THREE.Scene()
    const lamp = new THREE.Group()
    const shade = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    lamp.add(shade)
    const ball = new THREE.Mesh(new THREE.SphereGeometry(), new THREE.MeshBasicMaterial())
    scene.add(lamp, ball)
    let seen: boolean[] = []
    lamp.userData[SKIP_OVERRIDE] = true
    hidingSkipped(scene, () => (seen = [lamp.visible, ball.visible]))
    expect(seen).toEqual([false, true])
    expect(lamp.visible).toBe(true)
    // not flagged: drawn as before
    lamp.userData[SKIP_OVERRIDE] = false
    hidingSkipped(scene, () => (seen = [lamp.visible, ball.visible]))
    expect(seen).toEqual([true, true])
    // already hidden stays hidden afterwards
    lamp.userData[SKIP_OVERRIDE] = true
    lamp.visible = false
    hidingSkipped(scene, () => {})
    expect(lamp.visible).toBe(false)
    // restored even when the draw throws
    lamp.visible = true
    expect(() => hidingSkipped(scene, () => { throw new Error('x') })).toThrow('x')
    expect(lamp.visible).toBe(true)
  })
})
