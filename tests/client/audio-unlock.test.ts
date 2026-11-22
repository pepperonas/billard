import { describe, expect, it } from 'vitest'
import { createAudio, UNLOCK_WINDOW_MS } from '../../client/src/audio/engine.ts'

/** Any audio node: every property is a node, a function or a param-like object; calls return nodes. */
function node(): any {
  const f: any = () => f
  return new Proxy(f, { get: (_t, k) => (k === 'connect' ? () => node() : k === 'value' ? 0 : node()), set: () => true })
}

/** A fake window and AudioContext: counts constructions, records resume() calls. */
function rig(quietNow: { v: boolean }) {
  const listeners = new Map<string, ((e?: unknown) => void)[]>()
  let clock = 0
  const made: FakeCtx[] = []
  class FakeCtx {
    state = 'running'
    currentTime = 0
    sampleRate = 8000
    resumes = 0
    destination = node()
    constructor() {
      made.push(this)
      return new Proxy(this, { get: (t, k, r) => (k in t ? Reflect.get(t, k, r) : typeof k === 'string' && k.startsWith('create') ? (k === 'createBuffer' ? (_c: number, n: number) => ({ duration: n / 8000, getChannelData: () => new Float32Array(n) }) : () => node()) : undefined) })
    }
    resume() {
      this.resumes++
      return Promise.resolve()
    }
    suspend() {
      return Promise.resolve()
    }
    close() {
      return Promise.resolve()
    }
  }
  const win = {
    AudioContext: FakeCtx,
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    addEventListener: (t: string, f: (e?: unknown) => void) => listeners.set(t, [...(listeners.get(t) ?? []), f]),
    removeEventListener() {},
  }
  const audio = createAudio({ table: () => 'pool', volume: 1, on: true, win: win as never, quiet: () => quietNow.v, now: () => clock })
  const fire = (t: string) => listeners.get(t)?.forEach((f) => f())
  return { audio, made, fire, advance: (ms: number) => (clock += ms) }
}

describe('audio unlock', () => {
  it('unlockNow makes exactly one context; a second call and a later pointerdown make none', () => {
    const r = rig({ v: true })
    expect(r.made.length).toBe(0)
    r.audio.unlockNow()
    r.audio.unlockNow()
    r.fire('pointerdown')
    r.audio.tick()
    expect(r.made.length).toBe(1)
  })

  it('a gesture while not quiet makes nothing; the first quiet tick within the window does', () => {
    const q = { v: false }
    const r = rig(q)
    r.fire('pointerdown')
    r.audio.tick()
    r.advance(1000)
    r.audio.tick()
    expect(r.made.length).toBe(0)
    q.v = true
    r.advance(1000)
    r.audio.tick()
    expect(r.made.length).toBe(1)
  })

  it('past the window nothing is made; the next gesture tries again', () => {
    const q = { v: false }
    const r = rig(q)
    r.fire('keydown')
    r.advance(UNLOCK_WINDOW_MS + 1)
    q.v = true
    r.audio.tick()
    expect(r.made.length).toBe(0)
    r.fire('keydown')
    r.audio.tick()
    expect(r.made.length).toBe(1)
  })

  it('a suspended context is resumed at the next gesture', () => {
    const r = rig({ v: true })
    r.audio.unlockNow()
    const c = r.made[0]!
    const before = c.resumes
    c.state = 'suspended'
    r.fire('pointerdown')
    expect(c.resumes).toBe(before + 1)
  })
})
