import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { msaaSamples, Post, passesFor, type Chain, type PassName } from '../../client/src/render/post.ts'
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

  it('switching depth of field off on ultra rebuilds without the bokeh pass', () => {
    const { log, factory } = counting()
    const post = new Post(direct(() => {}), new THREE.Scene(), new THREE.PerspectiveCamera(), factory)
    post.configure(QUALITY.ultra, { dof: true })
    expect(log.builds[0]).toContain('bokeh')
    post.configure(QUALITY.ultra, { dof: false })
    expect(log.builds).toHaveLength(2)
    expect(log.builds[1]).not.toContain('bokeh')
    expect(log.disposed).toBe(1)
  })

  it('passes size and focus on to the current chain, also to one built later', () => {
    const sizes: number[][] = []
    const focus: number[] = []
    const post = new Post(direct(() => {}), new THREE.Scene(), new THREE.PerspectiveCamera(), () => ({ render() {}, setSize: (w, h, r) => void sizes.push([w, h, r]), setFocus: (d) => void focus.push(d), dispose() {} }))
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
  it('MSAA without SMAA always; with SMAA only below pixel ratio 1.5', () => {
    const med = passesFor(QUALITY.medium)
    const high = passesFor(QUALITY.high)
    expect(msaaSamples(med, 2)).toBe(4)
    expect(msaaSamples(high, 1)).toBe(4)
    expect(msaaSamples(high, 1.5)).toBe(0)
    expect(msaaSamples(high, 2)).toBe(0)
  })
})

describe('Post follows the pixel ratio', () => {
  it('builds with the samples for the current ratio and rebuilds once when it crosses 1.5', () => {
    const built: number[] = []
    let freed = 0
    const post = new Post(direct(() => {}), new THREE.Scene(), new THREE.PerspectiveCamera(), (_p, _q, samples) => {
      built.push(samples)
      return { render() {}, setSize() {}, setFocus() {}, dispose: () => void freed++ }
    })
    post.setSize(800, 600, 2)
    post.configure(QUALITY.high)
    expect(built).toEqual([0])
    post.setSize(900, 600, 2)
    expect(built).toEqual([0])
    post.setSize(900, 600, 1)
    expect(built).toEqual([0, 4])
    expect(freed).toBe(1)
  })
})

describe('a level change at another pixel ratio', () => {
  it('builds once when configure is told the new ratio before the resize', () => {
    const built: number[] = []
    const post = new Post(direct(() => {}), new THREE.Scene(), new THREE.PerspectiveCamera(), (_p, _q, samples) => {
      built.push(samples)
      return { render() {}, setSize() {}, setFocus() {}, dispose() {} }
    })
    post.setSize(800, 600, 1)
    post.configure(QUALITY.low, undefined, 1)
    post.configure(QUALITY.high, undefined, 1.5)
    post.setSize(800, 600, 1.5)
    expect(built).toEqual([0])
  })
})
