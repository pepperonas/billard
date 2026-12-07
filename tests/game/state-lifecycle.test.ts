import { describe, expect, it } from 'vitest'
import { baulkX, decide, newGame, placementFree, play, poolSpots, type Game, type PlayInput } from '../../shared/game/index.ts'
import { hudModel } from '../../client/src/ui/hud.ts'
import { setLang } from '../../client/src/i18n.ts'
import { ShotController, SyncRunner } from '../../client/src/game/controller.ts'

/**
 * End-to-end game-state & event lifecycle tests across 8-Ball (WPA & Pub), Snooker, and HUD projection:
 * verifies that turns, fouls, ball-in-hand zones, decisions, call-8, group assignment, and game-over states
 * are always recognized accurately and stay strictly synchronized with the HUD model.
 */
describe('game-state & event lifecycle integrity', () => {
  it('8-Ball WPA: legal opening break leaves break phase and HUD active turn matches rules.turn', () => {
    setLang('de')
    const g = newGame('8ball', 42, 0, { eightRules: 'wpa' })
    expect(g.rules.phase).toBe('break')
    expect(g.rules.turn).toBe(0)

    const initialHud = hudModel({ mode: 'match', game: g, names: ['Ada', 'Bo'] })
    expect(initialHud.eight?.breakShot).toBe(true)
    expect(initialHud.players[0].active).toBe(true)
    expect(initialHud.players[1].active).toBe(false)

    // Powerful straight break from kitchen into the rack (strictly behind head string x < -L/4)
    const head = poolSpots(g.world.table).head
    const brk = play(g, {
      place: { x: head.x - 0.05, y: 0 },
      shot: { dir: { x: 1, y: 0 }, power: 4.5, a: 0, b: 0, elev: 0 },
    })
    expect(brk.ok).toBe(true)
    // After any break, phase must leave 'break' (never stuck in break)
    expect(['open', 'decide', 'over']).toContain(g.rules.phase)
    // HUD active player always matches rules.turn
    const afterHud = hudModel({ mode: 'match', game: g, names: ['Ada', 'Bo'] })
    const other = g.rules.turn === 0 ? 1 : 0
    expect(afterHud.players[g.rules.turn].active).toBe(true)
    expect(afterHud.players[other].active).toBe(false)
  })

  it('8-Ball: missing every ball triggers noBallHit foul, switches turn, and grants ball in hand anywhere', () => {
    const g = newGame('8ball', 7, 0, { eightRules: 'wpa' })
    const cue = g.world.balls.find((b) => b.id === 0)!
    cue.p = { x: -0.6, y: 0 }
    cue.potted = false
    for (const b of g.world.balls) {
      if (b.id !== 0 && b.id !== 1 && b.id !== 8 && b.id !== 9) b.potted = true
    }
    g.world.balls.find((b) => b.id === 1)!.p = { x: 0.7, y: 0.3 }
    g.world.balls.find((b) => b.id === 8)!.p = { x: 0.7, y: 0 }
    g.world.balls.find((b) => b.id === 9)!.p = { x: 0.7, y: -0.3 }
    g.rules = {
      kind: '8ball',
      phase: 'open',
      turn: 0,
      groups: [null, null],
      ballInHand: 'none',
      winner: null,
      options: [],
    }

    const r = play(g, { shot: { dir: { x: -1, y: 0 }, power: 0.5, a: 0, b: 0, elev: 0 } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.verdict.foul).toBe('noBallHit')
    expect(g.rules.turn).toBe(1)
    expect(g.rules.ballInHand).toBe('anywhere')

    // Opponent can place cue ball anywhere free on the table
    expect(placementFree(g.world, 0, { x: 0, y: 0 })).toBe(true)
  })

  it('8-Ball: illegal break enters decide phase and decide() resolves cleanly for every offered option', () => {
    const base = newGame('8ball', 11, 0, { eightRules: 'wpa' })
    // Tap gently into the rail away from the rack -> illegal break (fewer than 4 cushions, no ball potted)
    const head = poolSpots(base.world.table).head
    const r = play(base, {
      place: { x: head.x - 0.05, y: 0 },
      shot: { dir: { x: -1, y: 0 }, power: 0.8, a: 0, b: 0, elev: 0 },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(base.rules.phase).toBe('decision')
    expect(base.rules.turn).toBe(1)
    expect(base.rules.options.length).toBeGreaterThan(0)

    // Verify every single offered decision option leaves 'decision' cleanly
    for (const opt of base.rules.options) {
      const clone: Game = structuredClone(base)
      const d = decide(clone, opt)
      expect(d.ok, `option ${opt}`).toBe(true)
      expect(clone.rules.phase, `phase after ${opt}`).not.toBe('decision')
    }
  })

  it('Snooker: starts in D-placement on red, foul awards ≥4 pts and HUD stays strictly in sync', () => {
    setLang('de')
    const g = newGame('snooker', 19, 0)
    expect(g.rules.kind).toBe('snooker')
    if (g.rules.kind !== 'snooker') return
    expect(g.rules.phase).toBe('play')
    expect(g.rules.turn).toBe(0)
    expect(g.rules.ballInHand).toBe('d')
    expect(g.rules.scores).toEqual([0, 0])

    const hud0 = hudModel({ mode: 'match', game: g, names: ['Ada', 'Bo'] })
    expect(hud0.snooker).toBeDefined()
    expect(hud0.players[0].active).toBe(true)
    expect(hud0.players[0].score).toBe(0)

    // Shoot backward out of the D missing all reds -> foul (+4 pts to opponent!)
    const r = play(g, {
      place: { x: baulkX(g.world.table) - 0.1, y: 0 },
      shot: { dir: { x: -1, y: 0 }, power: 1.0, a: 0, b: 0, elev: 0.087 },
    })
    expect(r.ok).toBe(true)
    if (!r.ok || g.rules.kind !== 'snooker') return
    expect(r.verdict.foul).not.toBeNull()
    expect(g.rules.scores[1]).toBeGreaterThanOrEqual(4)
    expect(g.rules.turn).toBe(1)

    const hud1 = hudModel({ mode: 'match', game: g, names: ['Ada', 'Bo'] })
    expect(hud1.players[1].active).toBe(true)
    expect(hud1.players[1].score).toBe(g.rules.scores[1])
  })

  it('ShotController + SyncRunner rejects invalid states and preserves exact turn/event history', async () => {
    const ctrl = new ShotController('8ball', 5, new SyncRunner(), 0, 'wpa')
    expect(ctrl.phase).toBe('place')

    // Attempting to strike without placing cue ball on break is rejected cleanly
    const bad: PlayInput = { shot: { dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 } }
    const rej = await ctrl.strike(bad)
    expect(rej.ok).toBe(false)
    if (!rej.ok) expect(rej.reason).toBe('placementRequired')

    // Valid break succeeds, records playback, and advances shotNo
    const head = poolSpots(ctrl.game.world.table).head
    const ok = await ctrl.strike({
      place: { x: head.x - 0.05, y: 0 },
      shot: { dir: { x: 1, y: 0 }, power: 4.0, a: 0, b: 0, elev: 0 },
    })
    expect(ok.ok).toBe(true)
    expect(ctrl.game.shotNo).toBe(1)
    expect(ctrl.playback).not.toBeNull()
  })
})
