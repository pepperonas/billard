import { describe, expect, it } from 'vitest'
import { runScenario } from '../../shared/sim/bench.ts'

describe('Determinismus-Szenario (Queue-Stoß)', () => {
  it('deterministisch, endlich, ohne Zeitüberschreitung', () => {
    const a = runScenario(1, 200)
    const b = runScenario(1, 200)
    expect(a).toEqual(b)
    expect(a.hash).toMatch(/^[0-9a-f]{16}$/)
    expect(a.kinds.timedOut).toBeUndefined()
    expect(Number.isFinite(a.events)).toBe(true)
    expect(Object.values(a.kinds).every(Number.isFinite)).toBe(true)
    expect(a.events).toBe(Object.values(a.kinds).reduce((s, n) => s + n, 0))
  })

  it('liefert Sprünge (land) und Verlassen des Tisches (offTable)', () => {
    const k = runScenario(1, 1000).kinds
    expect(k.land).toBeGreaterThanOrEqual(1)
    expect(k.offTable).toBeGreaterThanOrEqual(1)
    expect(k.timedOut).toBeUndefined()
  }, 180_000) // ~40 s under load: the measured cushions keep the balls rolling longer
})
