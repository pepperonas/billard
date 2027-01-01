import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { chalkOf } from '../../client/src/loading/chalk-painter.ts'
import { bodyLines, chalkScene, STRIKE_AT, tableLines, viewOf, WATCH } from '../../client/src/loading/chalk-scene.ts'
import { creep, lastLook, Progress, shareOf, STEP } from '../../client/src/loading/loading.ts'
import { say } from '../../client/src/loading/texts.ts'
import { makeTable } from '../../shared/sim/index.ts'

const store = (o: Record<string, unknown>) => ({ getItem: (k: string) => (k in o ? (typeof o[k] === 'string' ? (o[k] as string) : JSON.stringify(o[k])) : null) })

describe('the drawn break', () => {
  it('is the game’s own physics: the same seed the same break, another seed another', () => {
    const a = chalkScene('pool', 7)
    const b = chalkScene('pool', 7)
    const c = chalkScene('pool', 8)
    expect(a.balls.map((x) => [...x.path])).toEqual(b.balls.map((x) => [...x.path]))
    expect([...a.balls[0]!.path]).not.toEqual([...c.balls[0]!.path])
    expect(a.balls.length).toBe(16)
    expect(a.speed * 3.6).toBeGreaterThan(25)
  })

  it('opens the pack on every seed, in both games, within the time it is watched', () => {
    for (const kind of ['pool', 'snooker'] as const)
      for (let seed = 1; seed <= 12; seed++) {
        const s = chalkScene(kind, seed)
        expect(s.frames * s.dt).toBeLessThanOrEqual(WATCH + 0.05)
        const pack = s.balls.filter((b) => b.id > 0 && b.id <= 15)
        const moved = pack.filter((b) => Math.hypot(b.path[(s.frames - 1) * 4]! - b.path[0]!, b.path[(s.frames - 1) * 4 + 1]! - b.path[1]!) > 0.05)
        expect(moved.length, `${kind} ${seed}`).toBeGreaterThan(kind === 'pool' ? 8 : 2)
        for (const b of s.balls) expect(b.path.every(Number.isFinite)).toBe(true)
      }
  }, 60_000)

  it('counts what fell without the cue ball', () => {
    for (let seed = 1; seed <= 12; seed++) expect(chalkScene('pool', seed).potted).not.toContain(0)
  }, 60_000)

  it('the table is drawn before the cue strikes', () => {
    for (const kind of ['pool', 'snooker'] as const) {
      const t = makeTable(kind)
      for (const turn of [-1, 1]) {
        const v = viewOf(t, turn, [0, 0, 1000, 600])
        for (const l of [...tableLines(t), ...bodyLines(t, v.eye)]) expect(l.at + l.take).toBeLessThan(STRIKE_AT)
      }
    }
  })

  it('stands inside its box on wide and tall screens', () => {
    for (const kind of ['pool', 'snooker'] as const)
      for (const [w, h] of [[1440, 900], [390, 844], [844, 390], [820, 1180]] as const)
        for (const turn of [-1, 1]) {
          const t = makeTable(kind)
          const box = [w * 0.05, h * 0.06, w * 0.9, h * 0.6] as const
          const v = viewOf(t, turn, box)
          for (const l of tableLines(t))
            for (const p of l.pts) {
              const [x, y, far] = v.to(p)
              expect(far).toBeGreaterThan(0.3)
              expect(x).toBeGreaterThan(box[0] - 2)
              expect(x).toBeLessThan(box[0] + box[2] + 2)
              expect(y).toBeGreaterThan(box[1] - 2)
              expect(y).toBeLessThan(box[1] + box[3] + 2)
            }
        }
  })

  it('stripes are the upper half of the pool balls, the eight and the black are dark', () => {
    expect(chalkOf('pool', 9).stripe).toBe(true)
    expect(chalkOf('pool', 1).stripe).toBe(false)
    expect(chalkOf('pool', 8).dark && chalkOf('snooker', 21).dark).toBe(true)
  })
})

describe('the progress', () => {
  it('creeps towards the code’s step and never reaches it by itself', () => {
    expect(creep(0)).toBe(0)
    expect(creep(1)).toBeGreaterThan(0.05)
    expect(creep(60)).toBeLessThanOrEqual(STEP.code)
  })
  it('never runs backwards and does not write what nobody can see', () => {
    const show = vi.fn()
    const p = new Progress(show)
    p.to(0.3)
    p.to(0.2)
    p.to(0.302)
    expect(show.mock.calls).toEqual([[0.3]])
    p.to(1)
    expect(p.shown).toBe(1)
  })
  it('files carry it from the code’s step to theirs, built shaders beyond', () => {
    expect(shareOf({ files: 0, built: false })).toBeCloseTo(STEP.code)
    expect(shareOf({ files: 1, built: false })).toBeCloseTo(STEP.files)
    expect(shareOf({ files: 0.4, built: true })).toBe(STEP.built)
  })
})

describe('what it knows before the game is there', () => {
  it('room, language and game of the last visit', () => {
    expect(lastLook(store({ 'billard-settings': { location: 'miami', lang: 'en', last: { kind: 'snooker' } } }), 'de-DE')).toEqual({ room: 'miami', lang: 'en', kind: 'snooker' })
    expect(lastLook(store({ 'billard-live-state': { kind: 'snooker' } }), 'de-DE')).toEqual({ room: 'club', lang: 'de', kind: 'snooker' })
  })
  it('a first visit, broken storage or none', () => {
    expect(lastLook(null, 'fr-FR')).toEqual({ room: 'club', lang: 'en', kind: 'pool' })
    expect(lastLook(store({ 'billard-settings': '{nonsense' }), 'de')).toEqual({ room: 'club', lang: 'de', kind: 'pool' })
    expect(lastLook(store({ 'billard-settings': 'null' }), undefined)).toEqual({ room: 'club', lang: 'en', kind: 'pool' })
  })
  it('names its keys as the game does', () => {
    expect(readFileSync('client/src/app/persist.ts', 'utf8')).toContain("'billard-live-state'")
    expect(readFileSync('client/src/ui/settings.ts', 'utf8')).toContain("'billard-settings'")
  })
  it('says it in both languages', () => {
    expect(say('de', 'break', 33)).toBe('Anstoß mit 33 km/h')
    expect(say('en', 'some', 2)).toBe('2 balls dropped')
  })
})

describe('the page', () => {
  const html = readFileSync('client/index.html', 'utf8')
  it('starts with the small script and holds everything the screen writes to', () => {
    expect(html).toContain('src="./src/boot.ts"')
    for (const c of ['ld-board', 'ld-caption', 'ld-name', 'ld-bar', 'ld-fill', 'ld-status', 'ld-share', 'ld-message', 'ld-foot']) expect(html).toContain(`"${c}"`)
    // the first script must not pull the game in: only the loading screen, and the game by import()
    expect(readFileSync('client/src/boot.ts', 'utf8').match(/^import .*$/gm)).toEqual(["import { loading } from './loading/loading.ts'"])
    expect(existsSync('client/src/loading/chalk-worker.ts')).toBe(true)
  })
})
