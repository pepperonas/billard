import type { PerspectiveCamera } from 'three'
import type { EightOption, Game, GameKind, PlayResult, SnookerOption } from '../../../shared/game/index.ts'
import type { Table } from '../../../shared/sim/index.ts'
import { ShotController } from '../game/controller.ts'
import { foulText, noteText, onLang, t, tf } from '../i18n.ts'
import { toThree } from '../render/coords.ts'
import { toScreen } from '../render/picking.ts'
import { createAnnouncer, createBanner } from '../ui/announce.ts'
import { closeAll, decisionDialog, gameOverDialog, modalOpen, openModal, type Modal } from '../ui/dialogs.ts'
import { ballIcon, createScoreboard, hudModel, turnChange, type HudModel } from '../ui/hud.ts'
import { pauseMenu, startMenu, type MenuChoice, type Mode } from '../ui/menu.ts'
import { saveSettings, settingsPanel, type Settings } from '../ui/settings.ts'
import { createTableUi, promptFor } from '../ui/table-ui.ts'
import type { Session } from './session.ts'

export interface FlowDeps {
  session: () => Session
  table: () => Table
  camera: PerspectiveCamera
  canvas: HTMLCanvasElement
  /** No menus, no scoreboard (fixed screenshot views, `&hud=0`). */
  hidden: boolean
  settings: Settings
  /** "Play" in the start menu: set up the chosen game. */
  start(c: MenuChoice): void
  /** The game picked in the start menu: the table behind it switches at once. */
  preview(kind: GameKind): void
  /** "Again" / "new game": the same game afresh. */
  restart(): void
  /** Back to the start menu. */
  mainMenu(): void
  /** Settings changed (they apply live); `prev` the old ones. */
  apply(s: Settings, prev: Settings): void
  menuOpen(): boolean
}

/**
 * The game around the table: the start and pause menus (Escape), the settings, the rule dialogs (decision, game
 * over), the scoreboard, the prompt line with the call hotspots and the nomination bar, the foul banner and the
 * screen reader's announcements. `frame` runs once per frame and opens what the game's phase asks for.
 */
export function createFlow(d: FlowDeps) {
  const coarse = matchMedia('(pointer: coarse)').matches
  let settings = d.settings
  let names: [string, string] = [tf('menu.player', { n: 1 }), tf('menu.player', { n: 2 })]
  let namesCustom = false
  let choice: MenuChoice = { kind: '8ball', mode: 'match', names }
  const announcer = createAnnouncer(document.getElementById('live')!)
  const banner = createBanner(document.getElementById('banner')!, announcer.say)
  const board = createScoreboard(document.getElementById('scoreboard')!)
  const tableUi = createTableUi(
    { prompt: document.getElementById('prompt')!, spots: document.getElementById('pocket-spots')! },
    { call: (p) => d.session().call(p), nominate: (id) => d.session().nominate(id) },
  )
  let lastModel: HudModel | null = null
  let lastSession: Session | null = null
  let dialog: Modal | null = null
  let dialogFor: 'decide' | 'over' | null = null
  let start: Modal | null = null
  let lastBanner = ''

  function openSettings(): void {
    const panel = settingsPanel(
      () => settings,
      (s) => {
        const prev = settings
        settings = s
        saveSettings(s)
        d.apply(s, prev)
        if (s.lang !== prev.lang) relang()
      },
    )
    let m: Modal | null = null
    m = openModal({ title: t('settings.title'), className: 'settings-dialog', body: panel.el, dismissible: true, buttons: [{ label: t('settings.done'), primary: true, id: 'settings-done', onClick: () => m?.close() }] })
  }

  /** Everything with text again (a language change): dialogs are rebuilt in the new language. */
  function relang(): void {
    board.refresh()
    tableUi.refresh()
    if (!namesCustom) names = [tf('menu.player', { n: 1 }), tf('menu.player', { n: 2 })]
    const wasStart = start?.open
    const wasPause = pauseModal?.open
    closeAll()
    dialog = null
    dialogFor = null
    if (wasStart) openStart(choice.kind)
    if (wasPause) pause()
    openSettings()
  }
  onLang(() => {
    board.refresh()
    tableUi.refresh()
  })

  function openStart(kind: GameKind): void {
    choice = { ...choice, kind, names }
    start = startMenu({
      choice,
      kind: (k) => {
        choice = { ...choice, kind: k }
        d.preview(k)
      },
      play: (c) => {
        choice = c
        namesCustom = c.names[0] !== tf('menu.player', { n: 1 }) || c.names[1] !== tf('menu.player', { n: 2 })
        names = c.names
        start = null
        lastModel = null
        d.start(c)
      },
      settings: openSettings,
    })
  }

  let pauseModal: Modal | null = null
  function pause(): void {
    if (d.hidden || d.menuOpen() || modalOpen()) return
    pauseModal = pauseMenu({
      resume: () => {},
      settings: openSettings,
      newGame: () => {
        lastModel = null
        d.restart()
      },
      main: () => {
        lastModel = null
        d.mainMenu()
        openStart(choice.kind)
      },
    })
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.repeat && !modalOpen()) pause()
  })

  /** A stroke's result after its playback: the foul (or the rule notes) as a banner, said aloud. */
  function result(r: PlayResult & { ok: true }): void {
    const s = d.session()
    if (s.mode !== 'match') return
    const v = r.verdict
    const parts: string[] = []
    if (v.foul) parts.push(foulText(v.foul))
    for (const n of v.notes) if (!(v.foul && (n === 'won' || n === 'lost'))) parts.push(noteText(n))
    if (parts.length) {
      lastBanner = parts.join(' · ')
      banner.show(lastBanner, v.foul ? 'foul' : 'note')
    }
  }

  function overResult(g: Game, m: HudModel): HTMLElement {
    const el = document.createElement('div')
    el.className = 'over-result'
    m.players.forEach((p, i) => {
      const row = document.createElement('div')
      row.className = `over-row${m.over?.winner === i ? ' win' : ''}`
      const n = document.createElement('span')
      n.textContent = p.name
      const v = document.createElement('b')
      if (g.kind === 'snooker') v.textContent = String(p.score ?? 0)
      else if (p.group) {
        v.textContent = t(p.group === 'solids' ? 'hud.solids' : 'hud.stripes')
        v.prepend(ballIcon('8ball', p.group === 'solids' ? 1 : 9))
      } else v.textContent = '–'
      row.append(n, v)
      el.append(row)
    })
    return el
  }

  return {
    openStart,
    pause,
    result,
    names: () => names,
    frame(): void {
      const s = d.session()
      if (s !== lastSession) {
        lastSession = s
        lastModel = null
        banner.hide()
        if (dialog) {
          dialog.close()
          dialog = null
          dialogFor = null
        }
      }
      if (d.hidden || !s.interactive) {
        document.body.classList.remove('has-prompt')
        board.render(null)
        tableUi.render(null)
        return
      }
      const g = s.shots.game
      const menu = d.menuOpen()
      // during a stroke the controller already holds the game after it: the scoreboard keeps the position before it
      // until the balls stop (no spoiler, and no DOM work while the stroke starts)
      const running = s.striking || s.playing()
      const model = menu ? null : running && lastModel ? lastModel : hudModel({ mode: s.mode, game: g, names })
      board.render(model)
      // announcements: who comes to the table, the game's end
      if (model) {
        const who = turnChange(lastModel, model)
        if (who) announcer.say(tf('announce.turn', { name: who }))
        const groups = model.players.findIndex((p, i) => p.group && !lastModel?.players[i]?.group)
        if (lastModel && groups >= 0) announcer.say(tf('announce.groups', { name: model.players[groups]!.name, group: t(model.players[groups]!.group === 'solids' ? 'hud.solids' : 'hud.stripes') }))
        if (model.over && !lastModel?.over) announcer.say(tf('announce.over', { name: model.over.name }))
        lastModel = model
      }
      // the rule dialogs, when nothing else is open
      const phase = s.phase()
      if (dialog && !dialog.open) {
        dialog = null
        dialogFor = null
      }
      if (!menu && !s.playing() && !s.striking && s.mode === 'match' && s.shots instanceof ShotController) {
        if (phase === 'decide' && dialogFor !== 'decide' && !modalOpen()) {
          const r = g.rules
          const who = names[r.turn]
          announcer.say(tf('announce.decide', { name: who }))
          dialogFor = 'decide'
          dialog = decisionDialog(who, r.options as (EightOption | SnookerOption)[], (o) => {
            dialog = null
            dialogFor = null
            const res = s.decide(o)
            if (!res.ok) console.warn('decision refused', res)
          })
        } else if (phase === 'over' && dialogFor !== 'over' && !modalOpen() && model?.over) {
          dialogFor = 'over'
          dialog = gameOverDialog(model.over.name, overResult(g, model), () => {
            dialog = null
            d.restart()
          }, () => {
            dialog = null
            d.mainMenu()
            openStart(choice.kind)
          })
        }
      }
      // the prompt, the call hotspots, the nomination bar
      const rules = s.rules()
      const table = d.table()
      const rect = d.canvas.getBoundingClientRect()
      // the hotspots stay below the scoreboard (on a phone held upright the far corners lie under it)
      const sb = document.getElementById('scoreboard')!
      const top = Math.max(rect.top, sb.hidden ? 0 : sb.getBoundingClientRect().bottom) + 30
      const call = rules?.callDue && !menu
        ? {
            chosen: rules.call,
            spots: s.callOrder.map((pocket, i) => {
              const c = table.pockets[pocket]!.c
              const p = toScreen(d.canvas, d.camera, toThree(c, -table.R, table.R))
              return { n: i + 1, pocket, x: Math.min(rect.right - 26, Math.max(rect.left + 26, p.x)), y: Math.min(rect.bottom - 26, Math.max(top, p.y)) }
            }),
          }
        : null
      const prompt = menu || s.striking || s.playing() ? null : promptFor({
        phase: phase ?? 'aim',
        zone: s.mode === 'training' ? 'anywhere' : (rules?.zone ?? null),
        call: rules?.call ?? null,
        nomination: rules?.nomination ?? null,
        nominate: !!rules?.nominateDue,
        free: !!rules?.freeBall,
        coarse,
        callOrder: s.callOrder,
      })
      const nomOn = !!(rules?.nominateDue && !menu && !s.striking && !s.playing())
      // while calling, the prompt goes to the bottom: the hotspots of the far pockets sit where it would be
      document.getElementById('prompt')!.classList.toggle('at-bottom', !!call)
      document.body.classList.toggle('has-prompt', !!prompt || nomOn)
      tableUi.render({
        prompt,
        call,
        nominate: rules?.nominateDue && !menu && !s.striking && !s.playing() ? { ids: rules.nominatable, chosen: rules.nomination, free: rules.freeBall } : null,
      })
    },
    /** Debug hooks (`?debug=1`). */
    debugState: () => {
      const s = d.session()
      return {
        mode: s.mode,
        kind: s.kind,
        phase: s.phase(),
        menu: d.menuOpen(),
        modals: [...document.querySelectorAll('#modal-root [role=dialog]')].map((e) => e.getAttribute('aria-labelledby') && document.getElementById(e.getAttribute('aria-labelledby')!)?.textContent),
        banner: lastBanner,
        live: announcer.last(),
        names,
        hud: lastModel,
        call: s.rules()?.call ?? null,
        nomination: s.rules()?.nomination ?? null,
        undoable: s.undoable(),
      }
    },
    debug: {
      /** Starts a game directly (as the start menu's "Play" would). */
      start(kind: GameKind, mode: Mode, n?: [string, string]): void {
        closeAll()
        start = null
        if (n) names = n
        lastModel = null
        d.start({ kind, mode, names })
      },
      /** Puts the game into a pending decision with these options (the dialog opens on the next frame). */
      decision(options: (EightOption | SnookerOption)[]): boolean {
        closeAll()
        dialog = null
        dialogFor = null
        const s = d.session()
        if (!(s.shots instanceof ShotController)) return false
        s.shots.game.rules = { ...s.shots.game.rules, phase: 'decision', options } as Game['rules']
        return true
      },
      /** Ends the game with this winner (the end dialog opens on the next frame). */
      over(winner: 0 | 1): boolean {
        closeAll()
        dialog = null
        dialogFor = null
        const s = d.session()
        if (!(s.shots instanceof ShotController)) return false
        s.shots.game.rules = { ...s.shots.game.rules, phase: 'over', winner } as Game['rules']
        return true
      },
      /** Rule state for screenshots: e.g. groups or snooker scores. */
      rules(patch: Record<string, unknown>, potted: number[] = []): boolean {
        const s = d.session()
        if (!(s.shots instanceof ShotController)) return false
        s.shots.game.rules = { ...s.shots.game.rules, ...patch } as Game['rules']
        for (const b of s.shots.game.world.balls) if (potted.includes(b.id)) b.potted = true
        s.refresh()
        return true
      },
      banner: (text: string) => banner.show(text, 'foul'),
      place: (x: number, y: number, stage: 'down' | 'move' | 'up' = 'up') => d.session().debugPlace({ x, y }, stage),
      settings: openSettings,
      pause,
    },
  }
}
