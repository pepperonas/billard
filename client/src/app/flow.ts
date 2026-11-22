import type { PerspectiveCamera } from 'three'
import type { EightOption, Game, GameKind, PlayResult, SnookerOption } from '../../../shared/game/index.ts'
import type { Table } from '../../../shared/sim/index.ts'
import { ShotController } from '../game/controller.ts'
import { foulText, noteText, onLang, t, tf } from '../i18n.ts'
import { toThree } from '../render/coords.ts'
import { toScreen } from '../render/picking.ts'
import { createAnnouncer, createBanner } from '../ui/announce.ts'
import { closeAll, decisionDialog, gameOverDialog, modalOpen, openModal, type Modal } from '../ui/dialogs.ts'
import { ballIcon, createScoreboard, hudModel, playerNames, turnChange, type HudModel } from '../ui/hud.ts'
import { displayName, pauseMenu, startMenu, type MenuChoice, type Mode } from '../ui/menu.ts'
import { cleanName, saveSettings, settingsPanel, type Settings } from '../ui/settings.ts'
import { createTableUi, promptFor } from '../ui/table-ui.ts'
import type { Session } from './session.ts'
import type { AiLevel } from '../../../shared/ai/index.ts'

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
  /**
   * The names shown (typed names from the settings, else the default in the current language); the computer's player
   * as „Computer (<Stufe>)“.
   */
  const shownNames = (): [string, string] => {
    // online: the names the players gave, the default name where one gave none
    const on = d.session().online
    if (on) return [displayName(on.names[0], 0), displayName(on.names[1], 1)]
    const ai = d.session().aiState()
    return playerNames([displayName(settings.names[0], 0), displayName(settings.names[1], 1)], ai && { player: ai.player, level: ai.level })
  }
  let choice: MenuChoice = { kind: '8ball', mode: settings.mode, names: [...settings.names], level: settings.aiLevel }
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
  let lastBanner = ''
  let promptShown = false

  /** Applies new settings (live), saving them unless `persist` is false (the volume while it is dragged). */
  function setSettings(s: Settings, persist = true): void {
    const prev = settings
    settings = s
    if (persist) saveSettings(s)
    d.apply(s, prev)
    panel?.sync()
  }
  let panel: ReturnType<typeof settingsPanel> | null = null
  function openSettings(): void {
    const p = settingsPanel(() => settings, setSettings)
    panel = p
    let m: Modal | null = null
    m = openModal({
      title: () => t('settings.title'),
      className: 'settings-dialog',
      body: p.el,
      dismissible: true,
      onDismiss: () => (panel = null),
      buttons: [{ label: () => t('settings.done'), primary: true, id: 'settings-done', onClick: () => (m?.close(), (panel = null)) }],
    })
  }
  // a language change re-texts the open dialogs in place (retext.ts); the scoreboard and the prompt are rebuilt
  onLang(() => {
    board.refresh()
    tableUi.refresh()
  })

  function openStart(kind: GameKind): void {
    choice = { ...choice, kind, names: [...settings.names], mode: settings.mode, level: settings.aiLevel }
    startMenu({
      choice,
      kind: (k) => {
        choice = { ...choice, kind: k }
        d.preview(k)
      },
      play: (c) => {
        choice = c
        setSettings({ ...settings, names: c.names, mode: c.mode, aiLevel: c.level })
        lastModel = null
        d.start(c)
      },
      settings: openSettings,
    })
  }

  function pause(): void {
    if (d.hidden || d.menuOpen() || modalOpen()) return
    pauseMenu({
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
    if (s.mode === 'training') return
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
    names: shownNames,
    /** Whether a prompt line or the nomination bar is shown (the aiming hint gives way to it). */
    promptShown: () => promptShown,
    /** Key G: the guide level, saved with the settings. */
    setGuides(g: Settings['guides']): void {
      setSettings({ ...settings, guides: g })
    },
    /**
     * Once per frame. While a stroke starts and runs (`busy`) nothing on the page changes: the controller already
     * holds the game after the stroke (the scoreboard would give the result away), and any layout change in those
     * frames cost a 70–110 ms frame (see the task-5 fix report).
     */
    frame(busy: boolean): void {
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
        promptShown = false
        board.render(null)
        tableUi.render(null)
        return
      }
      if (busy) return
      const names = shownNames()
      const g = s.shots.game
      const menu = d.menuOpen()
      const model = menu ? null : hudModel({ mode: s.mode === 'training' ? 'training' : 'match', game: g, names })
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
      // online the frame can also end by a forfeit (the rules are not over then): the end dialog comes from the room
      const on = s.online
      const ended = on?.over && model ? { winner: on.over.winner, name: model.players[on.over.winner]!.name } : (model?.over ?? null)
      if (!menu && s.mode !== 'training' && s.shots instanceof ShotController) {
        if (phase === 'decide' && dialogFor !== 'decide' && !modalOpen() && !s.aiOwns()) {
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
        } else if ((phase === 'over' || on?.over) && dialogFor !== 'over' && !modalOpen() && model && ended) {
          dialogFor = 'over'
          dialog = gameOverDialog(ended.name, overResult(g, { ...model, over: ended }), () => {
            dialog = null
            // online „Nochmal“ asks the opponent for another frame (it starts when both asked)
            if (on) on.rematch()
            else d.restart()
          }, () => {
            dialog = null
            on?.leave()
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
      // hotspots only while the call is open (the camera shows the top view then); a pocket behind the camera or
      // outside the picture gets none (it would mirror or be clamped onto other controls)
      // the computer's turn: no person's texts and no hotspots — „Computer denkt …“ while it thinks, then nothing
      const ai = s.aiOwns()
      const call = phase === 'call' && !menu && !ai
        ? {
            chosen: rules?.call ?? null,
            spots: s.callOrder.flatMap((pocket, i) => {
              const c = toThree(table.pockets[pocket]!.c, -table.R, table.R)
              const q = c.clone().project(d.camera)
              if (q.z > 1 || q.z < -1 || Math.abs(q.x) > 1 || Math.abs(q.y) > 1) return []
              const p = toScreen(d.canvas, d.camera, c)
              return [{ n: i + 1, pocket, x: Math.min(rect.right - 26, Math.max(rect.left + 26, p.x)), y: Math.min(rect.bottom - 26, Math.max(top, p.y)) }]
            }),
          }
        : null
      const prompt = menu ? null : ai ? (s.aiThinking ? t('ai.thinking') : null) : promptFor({
        phase: phase ?? 'aim',
        zone: s.mode === 'training' ? 'anywhere' : (rules?.zone ?? null),
        call: rules?.call ?? null,
        nomination: rules?.nomination ?? null,
        nominate: !!rules?.nominateDue,
        free: !!rules?.freeBall,
        coarse,
        callOrder: s.callOrder,
      })
      const nominate = rules?.nominateDue && !menu && !ai ? { ids: rules.nominatable, chosen: rules.nomination, free: rules.freeBall } : null
      promptShown = !!prompt || !!nominate
      // while calling, the prompt goes to the bottom: the hotspots of the far pockets sit where it would be
      tableUi.render({ prompt, call, nominate, bottom: !!call })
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
        names: shownNames(),
        hud: lastModel,
        call: s.rules()?.call ?? null,
        nomination: s.rules()?.nomination ?? null,
        undoable: s.undoable(),
      }
    },
    debug: {
      /** Starts a game directly (as the start menu's "Play" would). */
      start(kind: GameKind, mode: Mode, n?: [string, string], level?: AiLevel): void {
        closeAll()
        if (n) setSettings({ ...settings, names: [cleanName(n[0]), cleanName(n[1])] }, false)
        lastModel = null
        d.start({ kind, mode, names: settings.names, level: level ?? settings.aiLevel })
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
      /** Calls pocket number n (1–6, as on the hotspots). */
      call: (n: number) => {
        const s = d.session()
        const pocket = s.callOrder[n - 1]
        if (pocket !== undefined) s.call(pocket)
      },
      place: (x: number, y: number, stage: 'down' | 'move' | 'up' = 'up') => d.session().debugPlace({ x, y }, stage),
      settings: openSettings,
      /** Switches the sound on or off (as the settings' sound switch does, not saved). */
      sound: (on: boolean) => setSettings({ ...settings, sound: on }, false),
      pause,
    },
  }
}
