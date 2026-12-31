import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAudio } from '../../client/src/audio/engine.ts'
import { Mixer } from '../../client/src/audio/mixer.ts'

/** The mixer's gains in creation order (trim comes first). */
const BUS = { trim: 0, master: 1, voices: 2, roll: 3, room: 4 } as const

/** A context whose gains record their level; every other node is an inert stand-in. */
/** `lazy`: setTargetAtTime only schedules (like the real thing), the value stays until the ramp runs. */
function rig(ambience?: boolean, ignoreAmbience = false, lazy = false) {
  const gains: { value: number; tau: number }[] = []
  let oscillators = 0
  const inert: any = () => inert
  const node = (): any => new Proxy(inert, { get: (_t, k) => (k === 'connect' ? () => node() : k === 'value' ? 0 : node()), set: () => true })
  class FakeCtx {
    state = 'running'
    currentTime = 0
    sampleRate = 8000
    destination = node()
    constructor() {
      return new Proxy(this, {
        get: (t, k, r) => {
          if (k in t) return Reflect.get(t, k, r)
          if (k === 'createGain')
            return () => {
              const g = { value: 1, tau: 0 }
              gains.push(g)
              return { gain: { get value() { return g.value }, set value(v: number) { g.value = v }, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime(v: number, _at: number, tau: number) { if (!lazy) g.value = v; g.tau = tau } }, connect: (n: unknown) => n }
            }
          if (k === 'createOscillator') return () => (oscillators++, node())
          if (k === 'createBuffer') return (_c: number, n: number) => ({ duration: n / 8000, getChannelData: () => new Float32Array(n) })
          return typeof k === 'string' && k.startsWith('create') ? () => node() : undefined
        },
      })
    }
    resume() { return Promise.resolve() }
    suspend() { return Promise.resolve() }
    close() { return Promise.resolve() }
  }
  const win = { AudioContext: FakeCtx, document: { hidden: false, addEventListener() {}, removeEventListener() {} }, addEventListener() {}, removeEventListener() {} }
  const audio = createAudio({ table: () => 'pool', volume: 1, on: true, ambience, ignoreAmbience, win: win as never })
  // the mixer builds trim, master, voices, roll, room in this order (the room is the fifth gain)
  return { audio, room: () => gains[BUS.room]!, gain: (name: keyof typeof BUS) => gains[BUS[name]]!, oscillators: () => oscillators }
}

describe('background sounds (ambience)', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('on by default: the room is up and a glass clink is scheduled', () => {
    const r = rig()
    r.audio.unlockNow()
    expect(r.room().value).toBe(1)
    const before = r.oscillators()
    vi.advanceTimersByTime(21_000)
    expect(r.oscillators()).toBeGreaterThan(before)
    expect(r.audio.state().ambience).toBe(true)
  })

  it('off: the room gain fades to 0 in about 0.2 s and no clink is played', () => {
    const r = rig()
    r.audio.unlockNow()
    r.audio.setAmbience(false)
    expect(r.room().value).toBe(0)
    expect(r.room().tau).toBeGreaterThan(0.03)
    expect(r.room().tau).toBeLessThanOrEqual(0.1) // 3 time constants ≈ 0.2 s
    expect(r.audio.state()).toMatchObject({ ambience: false, room: 0 })
    const before = r.oscillators()
    vi.advanceTimersByTime(60_000)
    expect(r.oscillators()).toBe(before)
  })

  it('switched on again: the room comes back and the clinks resume', () => {
    const r = rig()
    r.audio.unlockNow()
    r.audio.setAmbience(false)
    r.audio.setAmbience(true)
    expect(r.room().value).toBe(1)
    const before = r.oscillators()
    vi.advanceTimersByTime(21_000)
    expect(r.oscillators()).toBeGreaterThan(before)
  })

  it('the ball return roll and the cue still play with the background sounds off (they go to the voices bus)', () => {
    const r = rig()
    r.audio.unlockNow()
    r.audio.setAmbience(false)
    expect(r.audio.state().voices).toBe(0)
    r.audio.sink.knock('gully', 0.5)
    expect(r.audio.state().voices).toBe(1)
    r.audio.sink.strike(4)
    expect(r.audio.state().voices).toBe(2)
    expect(r.audio.state().room).toBe(0)
  })

  it('the drop thud plays through the voice pool on the voices bus (also with the background sounds off), never with sound off', () => {
    const r = rig()
    r.audio.unlockNow()
    r.audio.setAmbience(false)
    r.audio.sink.knock('leather', 2)
    r.audio.sink.knock('net', 1)
    expect(r.audio.state().voices).toBe(2)
    r.audio.setLevel(1, false)
    r.audio.sink.knock('boot', 3)
    expect(r.audio.state().voices).toBe(2)
  })

  it('debug ignoreAmbience (the e2e counter): the switch changes nothing', () => {
    const r = rig(undefined, true)
    r.audio.unlockNow()
    r.audio.setAmbience(false)
    expect(r.room().value).toBe(1)
    expect(r.audio.state().ambience).toBe(true)
  })

  it('a start with the setting off: the room gain is 0 at once, not faded from 1 (a real ramp has not run yet)', () => {
    const r = rig(false, false, true)
    r.audio.unlockNow()
    expect(r.room().value).toBe(0)
  })

  it('a start with the setting off: no room, no clink; the other buses are untouched', () => {
    const r = rig(false)
    r.audio.unlockNow()
    expect(r.room().value).toBe(0)
    const before = r.oscillators()
    vi.advanceTimersByTime(60_000)
    expect(r.oscillators()).toBe(before)
  })

  it('the voices and roll buses (balls, cue, ball return) are not touched by the switch', () => {
    const r = rig()
    r.audio.unlockNow()
    const roll = r.gain('roll').value
    r.audio.setAmbience(false)
    expect(r.gain('voices').value).toBe(1) // voices
    expect(r.gain('roll').value).toBe(roll) // roll bus keeps its own level
  })

  it('Mixer.setAmbience moves only the room gain', () => {
    const levels: Record<string, number> = {}
    const mk = (name: string) => ({ gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime(v: number) { this.value = v } }, connect: (n: unknown) => n, name })
    let i = 0
    const names = ['master', 'voices', 'roll', 'room']
    const ctx = {
      currentTime: 0,
      destination: {},
      createGain: () => { const n = mk(names[i++] ?? 'x'); levels[n.name] = 1; return n },
      createDynamicsCompressor: () => ({ threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}, connect: (n: unknown) => n }),
      createWaveShaper: () => ({ curve: null, oversample: 'none', connect: (n: unknown) => n }),
    } as unknown as BaseAudioContext
    const m = new Mixer(ctx)
    m.setAmbience(false)
    expect(m.room.gain.value).toBe(0)
    expect(m.voices.gain.value).toBe(1)
    expect(m.roll.gain.value).toBe(1)
    m.setAmbience(true)
    expect(m.room.gain.value).toBe(1)
  })
})
