import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ballHexFor, installNativeBridge, type NativeBridgeDeps } from '../../client/src/app/native-bridge.ts'
import { setLang } from '../../client/src/i18n.ts'
import { newGame, type Game, type GameKind } from '../../shared/game/index.ts'
import type { Session } from '../../client/src/app/session.ts'

function makeStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
    removeItem: (k: string) => { map.delete(k) },
    clear: () => { map.clear() },
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size },
  }
}

describe('native-bridge (Android state synchronization & event integrity)', () => {
  let snapshots: Record<string, unknown>[]
  let win: EventTarget & { AndroidBillard?: { onState(json: string): void }; __billardNative?: Record<string, (...a: unknown[]) => unknown> }

  beforeEach(() => {
    setLang('de')
    snapshots = []
    win = Object.assign(new EventTarget(), {
      AndroidBillard: {
        onState(json: string) {
          snapshots.push(JSON.parse(json) as Record<string, unknown>)
        },
      },
    })
    vi.stubGlobal('window', win)
    vi.stubGlobal('localStorage', makeStorage())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function harness(opts: {
    kind?: GameKind
    game?: Game
    mode?: 'match' | 'training' | 'online'
    menuUp?: boolean
    paused?: boolean
    playing?: boolean
    striking?: boolean
    aiOwns?: boolean
    phase?: 'aim' | 'place' | 'call' | 'decide' | 'running' | 'over'
    nominateDue?: boolean
    nominatable?: number[]
    nomination?: number | null
    room?: { started: boolean; code?: string; status?: string; over?: { winner: 0 | 1 } | null; names: [string, string]; clock?: { leftMs: number; kind: 'shot' | 'decide'; seat: 0 | 1 } | null } | null
  } = {}) {
    const kind = opts.kind ?? '8ball'
    const game = opts.game ?? newGame(kind, 1, 0)
    let menuUp = opts.menuUp ?? false
    let paused = opts.paused ?? false
    let playing = opts.playing ?? false
    let striking = opts.striking ?? false
    let fineAim = false
    const calls: string[] = []

    const session = {
      mode: opts.mode ?? 'match',
      shots: { game },
      phase: () => opts.phase ?? (playing ? 'running' : 'aim'),
      aiState: () => null,
      aiOwns: () => opts.aiOwns ?? false,
      aiThinking: false,
      read: () => ({ a: 0, b: 0, elev: 5, min: 5 }),
      spinMax: 0.7,
      touchLocked: () => false,
      canAim: () => !playing && !striking && (opts.phase ?? 'aim') === 'aim',
      canReplay: () => false,
      replaying: false,
      canReplace: () => false,
      canRecall: () => false,
      undoable: () => 2,
      playing: () => playing,
      get striking() { return striking },
      get fineAim() { return fineAim },
      toggleFineAim: () => { fineAim = !fineAim; return fineAim },
      rules: () => ({
        zone: null,
        call: null,
        nomination: opts.nomination ?? null,
        nominateDue: opts.nominateDue ?? false,
        nominatable: opts.nominatable ?? [],
        freeBall: false,
      }),
      callOrder: [1, 2, 3, 4, 5, 6] as const,
      touchPull: {
        begin: () => { calls.push('begin'); return true },
        move: (r: number) => calls.push(`move:${r.toFixed(2)}`),
        release: (r?: number) => calls.push(r === undefined ? 'release' : `release:${r.toFixed(2)}`),
        cancel: () => calls.push('cancel'),
      },
      undo: () => calls.push('undo'),
      rerack: () => calls.push('rerack'),
      replace: () => calls.push('replace'),
      recall: () => calls.push('recall'),
      nominate: (id: number) => calls.push(`nominate:${id}`),
      decide: (opt: string) => calls.push(`decide:${opt}`),
      setSpin: (a: number, b: number) => calls.push(`spin:${a},${b}`),
      setElev: (e: number) => calls.push(`elev:${e}`),
      resetSpin: () => calls.push('resetSpin'),
      turnBy: (a: number) => calls.push(`turn:${a.toFixed(4)}`),
      toggleReplay: () => calls.push('toggleReplay'),
    } as unknown as Session

    const deps: NativeBridgeDeps = {
      session: () => session,
      kind: () => kind,
      location: () => 'club',
      menuUp: () => menuUp,
      paused: () => paused,
      setPaused: (on) => { paused = on },
      chosenCam: () => 'aim',
      lens: () => '',
      room: () => (opts.room ?? null) as never,
      start: () => calls.push('start'),
      preview: () => calls.push('preview'),
      restart: () => calls.push('restart'),
      mainMenu: () => calls.push('mainMenu'),
      cycleCam: () => calls.push('cycleCam'),
      toggleStealthLens: () => calls.push('toggleStealthLens'),
      applySettings: () => calls.push('applySettings'),
    }

    const bridge = installNativeBridge(deps)
    return {
      bridge,
      calls,
      setPlaying: (v: boolean) => { playing = v },
      setStriking: (v: boolean) => { striking = v },
      setMenuUp: (v: boolean) => { menuUp = v },
      last: () => snapshots.at(-1)!,
    }
  }

  it('maps Snooker colours (16..21) and Reds (1..15) accurately without off-by-one shift', () => {
    expect(ballHexFor('snooker', 1)).toBe('#c41e24')
    expect(ballHexFor('snooker', 15)).toBe('#c41e24')
    expect(ballHexFor('snooker', 16)).toBe('#e8c426') // Yellow
    expect(ballHexFor('snooker', 17)).toBe('#1f7a3e') // Green
    expect(ballHexFor('snooker', 18)).toBe('#7d4522') // Brown
    expect(ballHexFor('snooker', 19)).toBe('#1f5bbf') // Blue
    expect(ballHexFor('snooker', 20)).toBe('#d96c9e') // Pink
    expect(ballHexFor('snooker', 21)).toBe('#181818') // Black
    // 8-ball solids & stripes
    expect(ballHexFor('8ball', 8)).toBe('#181818')
    expect(ballHexFor('8ball', 1)).toBe('#e8c426')
    expect(ballHexFor('8ball', 9)).toBe('#e8c426')
  })

  it('never shows Game Over while balls are still rolling, and reveals it once playback ends', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'over', winner: 0 } as Game['rules']
    const h = harness({ game: g, playing: true })

    // Balls still rolling -> stays on 'playing', no premature Game Over modal
    expect(h.last().screen).toBe('playing')
    expect(h.last().over).toBeNull()

    // Playback finishes -> transitions cleanly to 'over' with winner
    h.setPlaying(false)
    h.bridge.pushNow()
    expect(h.last().screen).toBe('over')
    expect((h.last().over as { winner: string }).winner).toBe('Spieler 1')
  })

  it('suppresses Snooker nomination chips and decision dialogs during playback, then displays them accurately', () => {
    const g = newGame('snooker', 1, 0)
    const h = harness({
      kind: 'snooker',
      game: g,
      playing: true,
      nominateDue: true,
      nominatable: [16, 17, 18, 19, 20, 21],
      nomination: 19,
    })

    // While balls roll -> nomination chips hidden
    expect(h.last().nominate).toEqual([])

    // Once at rest -> all 6 chips appear with exact colours & chosen flag
    h.setPlaying(false)
    h.bridge.pushNow()
    const chips = h.last().nominate as { id: number; label: string; color: string; chosen: boolean }[]
    expect(chips).toHaveLength(6)
    expect(chips[0]).toEqual({ id: 16, label: 'Gelb', color: '#e8c426', chosen: false })
    expect(chips[3]).toEqual({ id: 19, label: 'Blau', color: '#1f5bbf', chosen: true })
    expect(chips[5]).toEqual({ id: 21, label: 'Schwarz', color: '#181818', chosen: false })
  })

  it('transitions cleanly between menu, online lobby (not started), playing, and shot clock', () => {
    const room = { started: false, code: 'ABC234', status: 'Warte …', over: null, names: ['Ada', 'Bo'] as [string, string], clock: { leftMs: 8500, kind: 'shot' as const, seat: 0 as const } }
    const h = harness({ mode: 'online', menuUp: false, room })
    expect(h.last().screen).toBe('lobby')
    expect(h.last().lobby).toEqual({ code: 'ABC234', status: 'Warte …', shareUrl: 'https://billard.celox.io/play/?room=ABC234&preview=8ball-club' })

    room.started = true
    h.bridge.pushNow()
    expect(h.last().screen).toBe('playing')
    expect(h.last().lobby).toBeNull()
    expect(h.last().shotClock).toEqual({ remaining: 9, total: 300, seat: 0, warn: true })
  })

  it('exposes fineAim toggle, banners, actions, and stealth/settings commands over window.__billardNative', () => {
    const h = harness({ mode: 'training' })
    expect(h.last().fineAim).toBe(false)

    win.__billardNative!.toggleFineAim!()
    expect(h.last().fineAim).toBe(true)

    h.bridge.showBanner('Foul: Spielball versenkt', 'foul')
    h.bridge.pushNow()
    expect(h.last().banner).toEqual({ text: 'Foul: Spielball versenkt', kind: 'foul', seq: 1 })

    win.__billardNative!.action!('undo')
    win.__billardNative!.action!('rerack')
    win.__billardNative!.applyStealth!('lens', 'subtle')
    expect(h.calls).toContain('undo')
    expect(h.calls).toContain('rerack')
    expect(h.last().stealth).toEqual({ mode: 'lens', strength: 'subtle' })
  })

  it('touchFire passes the current ratio, aimTurn turns by the angle, non-finite numbers are dropped', () => {
    const h = harness({ mode: 'training' })
    win.__billardNative!.touchFire!(0.4)
    win.__billardNative!.touchFire!()
    win.__billardNative!.aimTurn!(-0.0025)
    win.__billardNative!.aimTurn!(Number.NaN)
    win.__billardNative!.touchFire!(Number.POSITIVE_INFINITY)
    expect(h.calls.filter((c) => c.startsWith('release') || c.startsWith('turn'))).toEqual(['release:0.40', 'release', 'turn:-0.0025', 'release'])
  })
})
