import { describe, expect, it } from 'vitest'
import { readParams } from '../../client/src/params.ts'

const read = (q: string) => {
  const warnings: string[] = []
  const p = readParams(new URLSearchParams(q), (m) => void warnings.push(m))
  return { ...p, warnings }
}

describe('URL parameters', () => {
  it('valid values pass without a warning', () => {
    expect(read('table=snooker&view=film&demo=break&freeze=1.25')).toEqual({ kind: 'snooker', view: 'film', demo: 'break', freezeAt: 1.25, guides: 'ghost', guidesGiven: false, direct: true, ai: null, online: null, room: null, warnings: [] })
    expect(read('table=pool&view=og')).toMatchObject({ kind: 'pool', view: 'og', warnings: [] })
    expect(read('demo=jump&freeze=0')).toMatchObject({ kind: 'pool', demo: 'jump', freezeAt: 0, warnings: [] })
    expect(read('')).toEqual({ kind: 'pool', view: null, demo: null, freezeAt: null, guides: 'ghost', guidesGiven: false, direct: false, ai: null, online: null, room: null, warnings: [] })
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

  it('ai: a level 0–3 makes player 1 the computer; anything else is two players with a warning', () => {
    expect(read('table=pool&ai=3')).toMatchObject({ ai: 3, warnings: [] })
    expect(read('ai=0').ai).toBe(0)
    for (const v of ['4', '-1', 'pro', '', '1.5']) expect(read(`ai=${v}`), v).toMatchObject({ ai: null, warnings: [expect.stringContaining('ai')] })
  })
  it('online: create, or join with a valid room code (no start menu); anything else is no online game with a warning', () => {
    expect(read('online=create&table=pool')).toMatchObject({ online: { intent: 'create' }, direct: true, warnings: [] })
    expect(read('online=join&room=abc234')).toMatchObject({ online: { intent: 'join', code: 'ABC234' }, direct: true, warnings: [] })
    for (const q of ['online=join&room=ABC0EF', 'online=join', 'online=join&room=ABCDEFG', 'online=host'])
      expect(read(q), q).toMatchObject({ online: null, warnings: [expect.stringMatching(/room|online/)] })
    expect(read('online=join').direct).toBe(false)
  })
  it('room=<CODE> alone (the link to a room): the start menu opens with "Beitreten" and that code; a bad code is dropped with a warning', () => {
    expect(read('room=abc234')).toMatchObject({ room: 'ABC234', online: null, direct: false, warnings: [] })
    expect(read('room=ABC0EF')).toMatchObject({ room: null, direct: false, warnings: [expect.stringMatching(/room/)] })
    expect(read('online=join&room=abc234')).toMatchObject({ room: null, online: { intent: 'join', code: 'ABC234' } })
  })
})

