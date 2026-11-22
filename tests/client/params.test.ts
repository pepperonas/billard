import { describe, expect, it } from 'vitest'
import { readParams } from '../../client/src/params.ts'

const read = (q: string) => {
  const warnings: string[] = []
  const p = readParams(new URLSearchParams(q), (m) => void warnings.push(m))
  return { ...p, warnings }
}

describe('URL parameters', () => {
  it('valid values pass without a warning', () => {
    expect(read('table=snooker&view=film&demo=break&freeze=1.25')).toEqual({ kind: 'snooker', view: 'film', demo: 'break', freezeAt: 1.25, guides: 'ghost', guidesGiven: false, direct: true, warnings: [] })
    expect(read('demo=jump&freeze=0')).toMatchObject({ kind: 'pool', demo: 'jump', freezeAt: 0, warnings: [] })
    expect(read('')).toEqual({ kind: 'pool', view: null, demo: null, freezeAt: null, guides: 'ghost', guidesGiven: false, direct: false, warnings: [] })
  })

  it('freeze must be a finite number ≥ 0, else it is dropped with a warning', () => {
    for (const f of ['abc', '', '-1', 'Infinity', 'NaN', '1e999']) {
      const r = read(`demo=break&freeze=${f}`)
      expect(r.freezeAt, f).toBeNull()
      expect(r.warnings, f).toHaveLength(1)
    }
  })

  it('an unknown view or demo falls back (camera rig, sandbox) with a warning', () => {
    expect(read('view=sky')).toMatchObject({ view: null, warnings: [expect.stringContaining('view')] })
    expect(read('demo=massé')).toMatchObject({ demo: null, warnings: [expect.stringContaining('demo')] })
  })

  it('guides: off|line|ghost, anything else falls back to ghost with a warning', () => {
    expect(read('guides=off').guides).toBe('off')
    expect(read('guides=line')).toMatchObject({ guides: 'line', warnings: [] })
    expect(read('guides=big')).toMatchObject({ guides: 'ghost', warnings: [expect.stringContaining('guides')] })
  })

  it('the jump demo on the snooker table cannot be placed: sandbox, with a warning, no throw', () => {
    expect(read('table=snooker&demo=jump')).toMatchObject({ kind: 'snooker', demo: null, warnings: [expect.stringContaining('jump')] })
  })
})
