import type { AiLevel } from '../../../shared/ai/index.ts'
import type { EightOption, EightRules, GameKind, SnookerOption } from '../../../shared/game/index.ts'
import { optionHelp, optionText, setLang, t, tf } from '../i18n.ts'
import type { CamMode } from '../render/camera.ts'
import { ShotController } from '../game/controller.ts'
import { hudModel, playerNames } from '../ui/hud.ts'
import { displayName, type MenuChoice, type Mode } from '../ui/menu.ts'
import { loadSettings, saveSettings, type Location, type Settings } from '../ui/settings.ts'
import { loadStealthConfig, saveStealthConfig, type StealthMode, type StealthStrength } from '../input/stealth-cheat.ts'
import type { OnlineGame } from '../net/online.ts'
import type { Session } from './session.ts'
import { roomLink, liveTurnText } from '../ui/online.ts'
import { promptFor } from '../ui/table-ui.ts'

export interface NativeStartPayload {
  kind: GameKind
  mode: Mode
  names: [string, string]
  level: AiLevel
  eightRules: EightRules
  location: Location
  onlineAction?: 'create' | 'join'
  onlineCode?: string
}

export interface NativeBridgeDeps {
  session: () => Session
  kind: () => GameKind
  location: () => Location
  menuUp: () => boolean
  paused: () => boolean
  setPaused: (on: boolean) => void
  chosenCam: () => CamMode
  lens: () => '' | 'good' | 'bad'
  room: () => OnlineGame | null
  start: (c: MenuChoice, loc: Location) => void
  preview: (kind: GameKind, loc: Location) => void
  restart: () => void
  mainMenu: () => void
  cycleCam: () => void
  toggleStealthLens: () => void
  applySettings: (next: Settings, prev: Settings) => void
}

declare global {
  interface Window {
    AndroidBillard?: {
      onState(json: string): void
      onError?(message: string): void
      onHaptic?(kind: string): void
    }
    __billardNative?: Record<string, unknown>
  }
}

const POOL_HEX: Record<number, string> = {
  1: '#e8c426', 2: '#1f5bbf', 3: '#cc2929', 4: '#6e2c8f', 5: '#e06922', 6: '#1f7a3e', 7: '#7d1e24', 8: '#181818',
  9: '#e8c426', 10: '#1f5bbf', 11: '#cc2929', 12: '#6e2c8f', 13: '#e06922', 14: '#1f7a3e', 15: '#7d1e24',
}
const SNOOKER_COLOUR_HEX: Record<number, string> = {
  16: '#e8c426', // Yellow
  17: '#1f7a3e', // Green
  18: '#7d4522', // Brown
  19: '#1f5bbf', // Blue
  20: '#d96c9e', // Pink
  21: '#181818', // Black
}
export function ballHexFor(kind: GameKind, id: number): string {
  if (kind === 'snooker') return id >= 1 && id <= 15 ? '#c41e24' : (SNOOKER_COLOUR_HEX[id] ?? '#ffffff')
  return POOL_HEX[id] ?? '#ffffff'
}

/**
 * Native Android Jetpack Compose bridge (`?native=1`).
 * Exposes `window.__billardNative` commands and pushes compact JSON UI state to `window.AndroidBillard.onState`.
 */
export function installNativeBridge(d: NativeBridgeDeps) {
  let bannerText = ''
  let bannerKind: 'note' | 'foul' = 'note'
  let bannerSeq = 0
  let lastSent = ''
  let lastPushMs = 0

  const showBanner = (text: string, kind: 'note' | 'foul' = 'note') => {
    bannerText = text
    bannerKind = kind
    bannerSeq++
  }

  const buildSnapshot = () => {
    const s = d.session()
    const on = d.room()
    const settings = loadSettings()
    const stealthCfg = loadStealthConfig()
    const g = s.shots.game
    const rules = g.rules
    const phase = s.phase() ?? 'aim'
    const ai = s.aiState()
    const names: [string, string] = on
      ? [displayName(on.names[0], 0), displayName(on.names[1], 1)]
      : playerNames([displayName(settings.names[0], 0), displayName(settings.names[1], 1)], ai && { player: ai.player, level: ai.level })
    const isTraining = s.mode === 'training'
    const model = hudModel({
      mode: isTraining ? 'training' : 'match',
      game: g,
      names,
      pots: s.shots instanceof ShotController ? s.shots.pots.strokes : undefined,
      potsComplete: s.shots instanceof ShotController ? s.shots.pots.complete : true,
    })
    const spin = s.read()
    const busy = s.striking || s.playing()
    const canAim = !d.menuUp() && !d.paused() && s.canAim()
    const winnerIdx = on?.over ? on.over.winner : rules.winner
    const gameOver = !busy && (rules.phase === 'over' || !!on?.over) && winnerIdx !== null
    const screen = d.menuUp()
      ? 'menu'
      : on && !on.started
        ? 'lobby'
        : gameOver
          ? 'over'
          : 'playing'

    // Decision options (e.g. foul / free ball / snooker miss)
    let decision: { prompt: string; options: { id: string; title: string; help: string }[] } | null = null
    if (screen === 'playing' && !busy && phase === 'decide' && !s.aiOwns()) {
      const opts = (rules.options ?? []) as readonly (EightOption | SnookerOption)[]
      if (opts.length > 0) {
        decision = {
          prompt: tf('decide.prompt', { name: names[rules.turn] }),
          options: opts.map((id) => ({ id, title: optionText(id), help: optionHelp(id) })),
        }
      }
    }

    // Snooker color nomination chips
    const sRules = s.rules()
    const nominate: { id: number; label: string; color: string; chosen: boolean }[] = []
    if (screen === 'playing' && !busy && sRules?.nominateDue && !s.aiOwns()) {
      for (const id of sRules.nominatable) {
        nominate.push({
          id,
          label: t(`ball.${id}` as Parameters<typeof t>[0]),
          color: ballHexFor(d.kind(), id),
          chosen: sRules.nomination === id,
        })
      }
    }

    // Prompt text (ball in hand / call pocket / nominate / AI thinking)
    const prompt =
      screen !== 'playing' || busy
        ? ''
        : s.aiOwns()
          ? on
            ? on.over
              ? ''
              : liveTurnText(on.opponentLive?.phase, names[rules.turn])
            : s.aiThinking
              ? t('ai.thinking')
              : t('ai.atTable')
          : (promptFor({
              phase,
              zone: isTraining ? 'anywhere' : (sRules?.zone ?? null),
              call: sRules?.call ?? null,
              nomination: sRules?.nomination ?? null,
              nominate: !!sRules?.nominateDue,
              free: !!sRules?.freeBall,
              coarse: true,
              callOrder: s.callOrder,
            }) ?? '')

    const players = isTraining
      ? []
      : model.players.map((p) => ({
          name: p.name,
          score: p.score !== undefined ? String(p.score) : '',
          active: p.active,
          group: p.group === 'solids' ? t('hud.solids') : p.group === 'stripes' ? t('hud.stripes') : '',
          pots: (p.tray ?? []).map((b) => ({
            id: b.id,
            color: ballHexFor(d.kind(), b.id),
            stripe: d.kind() === '8ball' && b.id >= 9 && b.id <= 15,
            dim: !b.on,
          })),
        }))

    const midLabel = isTraining
      ? t('hud.training')
      : model.eight
        ? model.eight.breakShot
          ? t('hud.breakShot')
          : model.eight.open
            ? t('hud.openTable')
            : ''
        : model.snooker
          ? model.snooker.breakPoints > 0
            ? `${t('hud.break')} ${model.snooker.breakPoints}`
            : ''
          : ''

    const over =
      screen === 'over' && winnerIdx !== null
        ? {
            winner: names[winnerIdx],
            rows: model.players.map((p, i) => ({
              name: p.name,
              score: p.score !== undefined ? String(p.score) : p.group === 'solids' ? t('hud.solids') : p.group === 'stripes' ? t('hud.stripes') : '–',
              win: winnerIdx === i,
            })),
          }
        : null

    const lobby = screen === 'lobby' && on?.code ? { code: on.code, status: on.status, shareUrl: roomLink('https://billard.celox.io/play/', on.code, `${on.kind ?? d.kind()}-${on.location ?? d.location()}`) } : null

    const clock = !busy && on?.clock
      ? {
          remaining: Math.max(0, Math.ceil((on.clockLeft?.() ?? on.clock.leftMs) / 1000)),
          total: Math.ceil((on.clockFull || 300_000) / 1000),
          seat: on.clock.seat,
          warn: (on.clockLeft?.() ?? on.clock.leftMs) <= 10_000,
        }
      : null

    return {
      ready: true,
      screen,
      paused: d.paused(),
      kind: d.kind(),
      mode: s.mode,
      location: d.location(),
      phase,
      training: isTraining,
      midLabel,
      camLabel: t(`cam.${d.chosenCam()}` as Parameters<typeof t>[0]),
      camMode: d.chosenCam(),
      lens: d.lens(),
      canReplay: s.canReplay(),
      replaying: s.replaying,
      canAim,
      fineAim: s.fineAim,
      touchLocked: s.touchLocked(),
      touchReady: s.touchLocked() && !s.pullState().cancel,
      spin: {
        x: spin.a,
        y: spin.b,
        elev: spin.elev,
        maxSpin: s.spinMax,
        minElev: spin.min,
        raised: spin.elev > spin.min + 0.5,
      },
      actions: {
        undo: isTraining && s.undoable() > 0,
        rerack: isTraining && !s.playing(),
        replace: s.canReplace() && !d.menuUp(),
        recall: s.canRecall() && !d.menuUp(),
      },
      prompt,
      nominate,
      decision,
      banner: bannerSeq > 0 ? { text: bannerText, kind: bannerKind, seq: bannerSeq } : null,
      players,
      lobby,
      over,
      shotClock: clock,
      settings: {
        lang: settings.lang,
        guides: settings.guides,
        sound: settings.sound,
        ambience: settings.ambience,
        volume: settings.volume,
        quality: settings.quality,
        location: settings.location,
        eightRules: settings.eightRules,
        mode: settings.mode,
        aiLevel: settings.aiLevel,
        names: settings.names,
      },
      stealth: {
        mode: stealthCfg.mode,
        strength: stealthCfg.strength,
      },
    }
  }

  const pushNow = () => {
    const bridge = window.AndroidBillard
    if (!bridge) return
    try {
      const json = JSON.stringify(buildSnapshot())
      if (json === lastSent) return
      lastSent = json
      lastPushMs = performance.now()
      bridge.onState(json)
    } catch (err) {
      bridge.onError?.(err instanceof Error ? err.message : String(err))
    }
  }

  window.addEventListener('error', (e) => {
    window.AndroidBillard?.onError?.(e.message || 'Runtime error')
  })
  window.addEventListener('unhandledrejection', (e) => {
    window.AndroidBillard?.onError?.(String(e.reason ?? 'Unhandled rejection'))
  })

  const api = {
    startGame(raw: string) {
      const p = JSON.parse(raw) as NativeStartPayload
      const prev = loadSettings()
      const next: Settings = {
        ...prev,
        mode: p.mode,
        names: [p.names[0] ?? '', p.names[1] ?? ''],
        aiLevel: p.level,
        eightRules: p.eightRules,
        location: p.location,
      }
      saveSettings(next)
      d.applySettings(next, prev)
      d.setPaused(false)
      d.start(
        {
          kind: p.kind,
          mode: p.mode,
          names: next.names,
          level: p.level,
          eightRules: p.eightRules,
          online: p.mode === 'online' ? { action: p.onlineAction ?? 'create', code: p.onlineCode ?? '' } : undefined,
        },
        p.location,
      )
      pushNow()
    },
    preview(kind: GameKind, loc: Location) {
      const prev = loadSettings()
      if (loc !== prev.location) {
        const next: Settings = { ...prev, location: loc }
        saveSettings(next)
        d.applySettings(next, prev)
      }
      d.preview(kind, loc)
      pushNow()
    },
    restart() {
      d.setPaused(false)
      d.restart()
      pushNow()
    },
    mainMenu() {
      d.setPaused(false)
      d.mainMenu()
      pushNow()
    },
    setPaused(on: boolean) {
      if (on) d.session().touchPull.cancel()
      d.setPaused(on)
      pushNow()
    },
    cycleCamera() {
      d.cycleCam()
      pushNow()
    },
    toggleReplay() {
      d.session().toggleReplay()
      pushNow()
    },
    toggleStealthLens() {
      d.toggleStealthLens()
      pushNow()
    },
    toggleFineAim() {
      d.session().toggleFineAim()
      pushNow()
    },
    touchLock() {
      d.session().touchPull.begin()
      pushNow()
    },
    touchPower(ratio: number) {
      d.session().touchPull.move(ratio)
    },
    touchFire(ratio?: number) {
      d.session().touchPull.release(typeof ratio === 'number' && Number.isFinite(ratio) ? ratio : undefined)
      pushNow()
    },
    aimTurn(angle: number) {
      if (typeof angle !== 'number' || !Number.isFinite(angle)) return
      d.session().turnBy(angle)
      pushNow()
    },
    touchCancel() {
      d.session().touchPull.cancel()
      pushNow()
    },
    setHudTop(fraction: number) {
      document.documentElement.style.setProperty('--native-hud-top', String(fraction))
    },
    setSpin(sx: number, sy: number) {
      d.session().setSpin(sx, sy)
      pushNow()
    },
    setElevation(deg: number) {
      d.session().setElev(deg)
      pushNow()
    },
    resetSpin() {
      d.session().resetSpin()
      pushNow()
    },
    action(name: 'undo' | 'rerack' | 'replace' | 'recall') {
      const s = d.session()
      if (name === 'undo') s.undo()
      else if (name === 'rerack') s.rerack()
      else if (name === 'replace') s.replace()
      else if (name === 'recall') s.recall()
      pushNow()
    },
    nominate(id: number) {
      d.session().nominate(id)
      pushNow()
    },
    chooseOption(opt: EightOption | SnookerOption) {
      d.session().decide(opt)
      pushNow()
    },
    applySettings(raw: string) {
      const patch = JSON.parse(raw) as Partial<Settings>
      const prev = loadSettings()
      const next: Settings = { ...prev, ...patch }
      saveSettings(next)
      if (next.lang !== prev.lang) setLang(next.lang)
      d.applySettings(next, prev)
      pushNow()
    },
    applyStealth(mode: StealthMode, strength: StealthStrength) {
      saveStealthConfig({ mode, strength })
      pushNow()
    },
  }

  window.__billardNative = api
  // Push initial ready state immediately so Compose reveals the 3D table & menu without delay
  pushNow()
  return {
    tick(now: number) {
      if (now - lastPushMs >= 50) pushNow()
    },
    pushNow,
    showBanner,
  }
}
