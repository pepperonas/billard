import type { PerspectiveCamera } from 'three'
import { eightRulesOf, type EightOption, type EightRules, type Game, type GameKind, type PlayResult, type SnookerOption } from '../../../shared/game/index.ts'
import type { Table } from '../../../shared/sim/index.ts'
import { ShotController } from '../game/controller.ts'
import { potsOf } from '../game/tray.ts'
import { foulText, noteText, onLang, t, tf } from '../i18n.ts'
import { toThree } from '../render/coords.ts'
import { toScreen } from '../render/picking.ts'
import { createAnnouncer, createBanner } from '../ui/announce.ts'
import { closeAll, decisionDialog, gameOverDialog, lobbyDialog, messageDialog, modalOpen, openModal, type Modal } from '../ui/dialogs.ts'
import { ballIcon, breakNote, createScoreboard, groupPl, hudModel, playerNames, turnChange, type HudModel } from '../ui/hud.ts'
import type { PadVendor } from '../input/pad-nav.ts'
import { controlsHelp, displayName, gameLine, lastOf, pauseMenu, startMenu, type MenuChoice, type Mode } from '../ui/menu.ts'
import { statsDialog } from '../ui/stats.ts'
import { firstPlayer, type PlayerPick } from '../ui/player-pick.ts'
import { cleanName, saveSettings, settingsPanel, type Settings } from '../ui/settings.ts'
import { createTableUi, promptFor } from '../ui/table-ui.ts'
import type { Session } from './session.ts'
import type { AiLevel } from '../../../shared/ai/index.ts'
import type { OnlineGame } from '../net/online.ts'
import { liveTurnText, roomLink, versionNotice } from '../ui/online.ts'
import { createOnlineHud } from './online-hud.ts'
import { guideDialog } from '../ui/guide.ts'
import { aboutDialog } from '../ui/about.ts'
import { staleDecision } from './decision-dialog.ts'
import { Achiever, type Seats, type Unlock } from '../achievements/index.ts'
import { ProfileStore } from '../achievements/profiles.ts'
import { Account } from '../achievements/account.ts'
import { ACHIEVEMENTS } from '../achievements/defs.ts'
import { achName, achievementsDialog, createAchToast, endAchievementsGrid, type AchToast } from '../ui/achievements.ts'
import type { StrokeDone } from './session.ts'
import type { CamMode } from '../render/camera.ts'

const storage = (kind: 'localStorage' | 'sessionStorage'): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window[kind]
  } catch {
    return null
  }
}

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
  /** The page's online room (also before its frame starts: the lobby, a refusal), null offline. */
  room(): OnlineGame | null
  /** The connection state (app/pwa.ts) for the start menu's „Online“ entry. */
  net?: { offline(): boolean; onChange(f: () => void): () => void }
  /** The glyph vendor of the pad pressed last (the controls help's controller section; Xbox before any). */
  padVendor?: () => PadVendor
  /** Loads the new version (the version notice's button; app/pwa.ts `reload`, default `location.reload`). */
  reload?: () => void
  /** Debug (`&noguide=1`, the e2e counter): the start menu without „Anleitung“ and „Über die App“. */
  noGuide?: boolean
  /** The animated controls help („So spielst du“): the pause menu's „Bedienung“ and the guide open it. */
  tour?: () => void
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
  let choice: MenuChoice = { kind: '8ball', mode: settings.mode, names: [...settings.names], level: settings.aiLevel, eightRules: settings.eightRules }
  const announcer = createAnnouncer(document.getElementById('live')!)
  // the achievements: profiles by the names on this device, fed by every finished stroke (achievements/)
  const profiles = new ProfileStore(storage('localStorage'))
  const achiever = new Achiever(profiles, () => new Date(), storage('sessionStorage'))
  /** Who plays on each seat at this page: a profile name, null for the computer, the online opponent or nobody. */
  const seats = (): Seats => {
    const s = d.session()
    const me = displayName(settings.names[0], 0)
    if (s.online) {
      const out: Seats = [null, null]
      if (s.online.seat !== null) out[s.online.seat] = me
      return out
    }
    if (s.mode === 'training') return [me, null]
    const out: Seats = [me, displayName(settings.names[1], 1)]
    const ai = s.aiState()
    if (ai) out[ai.player] = null
    return out
  }
  const account = d.hidden ? null : new Account(profiles)
  const toastEl = document.getElementById('ach-toast')
  const achByKey = new Map(ACHIEVEMENTS.map((a) => [a.key, a]))
  const achToast: AchToast | null =
    toastEl && !d.hidden ? createAchToast(toastEl, (text) => announcer.say(text), () => seats().filter(Boolean).length > 1) : null
  let pendingEndUnlocks: Unlock[] = []
  if (!d.hidden) {
    achiever.onUnlock((us, meta) => {
      if (meta.frameEnd || dialogFor === 'over') {
        pendingEndUnlocks.push(...us)
        for (const u of us) {
          const a = achByKey.get(u.key)
          if (a) announcer.say(tf('ach.announce', { name: achName(a), player: u.profile }))
        }
      } else achToast?.(us)
    })
  }
  /** Whose statistics and achievements are open: going from one to the other keeps the player. */
  const pick: PlayerPick = { name: null }
  const quiet = () => !d.session().striking && !d.session().playing()
  /** `name`: as typed in the start menu; without it who plays at this page. */
  const choosePlayer = (name?: string) => {
    pick.name = firstPlayer(profiles, [...(name === undefined ? seats() : [displayName(name, 0)]), ...settings.names.map((n, i) => displayName(n, i as 0 | 1))])
  }
  const showStats = (): void =>
    void statsDialog({
      store: profiles,
      pick,
      quiet,
      toAchievements: showAchievements,
      // an empty view's way on: back to „Spielen“, or on with the game under the pause menu
      play: () => {
        if (d.menuOpen()) document.getElementById('menu-play')?.focus()
        else closeAll()
      },
    })
  const showAchievements = (): void => void achievementsDialog(profiles, pick, account, showStats)
  const openStats = (name?: string) => (choosePlayer(name), showStats())
  const openAchievements = (name?: string) => (choosePlayer(name), showAchievements())
  const banner = createBanner(document.getElementById('banner')!, announcer.say)
  // back from Google (`?account=signedin|error`): the address is cleaned, the profiles synced, the result said once
  {
    const u = new URL(location.href)
    const back = u.searchParams.get('account')
    if (back !== null) {
      u.searchParams.delete('account')
      history.replaceState(history.state, '', u.pathname + (u.search ? u.search : '') + u.hash)
    }
    void account?.init().then(() => {
      if (back === 'signedin' && account.state.signedIn) banner.show(t('acct.welcome'), 'note')
      else if (back === 'error') banner.show(t('acct.failed'), 'note')
    })
  }
  const board = createScoreboard(document.getElementById('scoreboard')!)
  const tableUi = createTableUi(
    { prompt: document.getElementById('prompt')!, spots: document.getElementById('pocket-spots')! },
    { call: (p) => d.session().call(p), nominate: (id) => d.session().nominate(id) },
  )
  let lastModel: HudModel | null = null
  let lastSession: Session | null = null
  let dialog: Modal | null = null
  let dialogFor: 'decide' | 'over' | 'lobby' | 'refused' | 'gone' | 'version' | 'updating' | null = null
  /** The stroke number the decision dialog was opened at. */
  let decideAt = 0
  /** The end dialog's online line (forfeit, rematch, the opponent left) and the text it shows. */
  let overNote: HTMLElement | null = null
  let overNoteText = ''
  /** Online „Nochmal“ was pressed for this frame (waiting for the opponent). */
  let askedAgain = false
  const onlineHud = createOnlineHud({
    clock: document.getElementById('shot-clock')!,
    line: document.getElementById('online-line')!,
    news: (text) => banner.show(text, 'note'),
    say: (text) => announcer.say(text),
  })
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

  /** „Regeln: Kneipe“ / "Rules: Pub". */
  const rulesLine = (r: EightRules): string => tf('online.lobbyRules', { rules: t(r === 'pub' ? 'rules.pub' : 'rules.wpa') })

  /** The start menu; `join`: on „Online → Beitreten“ with that code (the link to a room, a refused join). */
  function openStart(kind: GameKind, join?: string): void {
    choice = { ...choice, kind, names: [...settings.names], mode: join !== undefined ? 'online' : settings.mode, level: settings.aiLevel, eightRules: settings.eightRules, online: join !== undefined ? { action: 'join', code: join } : { action: 'create', code: '' } }
    startMenu({
      choice,
      net: d.net,
      location: settings.location,
      onLocation: (location) => setSettings({ ...settings, location }),
      kind: (k) => {
        choice = { ...choice, kind: k }
        d.preview(k)
      },
      play: (c) => {
        choice = c
        setSettings({ ...settings, names: c.names, mode: c.mode, aiLevel: c.level, eightRules: c.eightRules ?? settings.eightRules, last: c.online?.action === 'join' && c.mode === 'online' ? settings.last : lastOf(c, settings.location) })
        lastModel = null
        d.start(c)
      },
      settings: openSettings,
      ...(d.noGuide ? {} : { guide: () => void guideDialog(d.padVendor, undefined, d.tour), about: () => void aboutDialog() }),
      stats: openStats,
      achievements: openAchievements,
      last: settings.last,
      account,
      profiles,
    })
  }

  function pause(): void {
    if (d.hidden || d.menuOpen() || modalOpen()) return
    const room = d.room()
    const s = d.session()
    const r = s.mode !== 'training' && s.shots.game.rules.kind === '8ball' ? eightRulesOf(s.shots.game.rules) : null
    pauseMenu({
      online: room !== null,
      line: () => gameLine({ kind: s.kind, mode: s.mode === 'training' ? 'training' : room ? 'online' : s.aiState() ? 'ai' : 'match', level: s.aiState()?.level ?? 0, eightRules: 'wpa', location: settings.location }),
      ...(r ? { rules: () => rulesLine(r) } : {}),
      resume: () => {},
      settings: openSettings,
      controls: d.tour ?? (() => void controlsHelp(d.padVendor)),
      stats: () => openStats(),
      achievements: () => openAchievements(),
      newGame: () => {
        lastModel = null
        d.restart()
      },
      main: () => {
        lastModel = null
        // online: leaving the room (a forfeit while the frame runs)
        room?.leave()
        d.mainMenu()
        openStart(choice.kind)
      },
    })
  }

  /** Online, outside the frame's own dialogs: the lobby while the room waits, a refused create / join, the room gone. */
  function roomDialogs(room: OnlineGame | null): void {
    if (dialog && !dialog.open) {
      dialog = null
      dialogFor = null
    }
    // the lobby goes once the frame starts (or the room is left)
    if ((dialogFor === 'lobby' && (!room || room.started || room.refused || room.gone || room.versionState)) || (dialogFor === 'updating' && room?.versionState !== 'updating')) {
      dialog?.close()
      dialog = null
      dialogFor = null
    }
    if (!room) return
    const back = (join?: string) => {
      dialog = null
      dialogFor = null
      lastModel = null
      d.mainMenu()
      openStart(room.kind ?? choice.kind, join)
    }
    // a server of another build: nothing else is shown (the page never plays on against it)
    const vs = room.versionState
    if (vs) {
      const want = vs === 'reload' ? 'version' : 'updating'
      if (dialogFor !== want) {
        dialogFor = want
        closeAll()
        dialog = null
        const go = () => (vs === 'reload' ? (d.reload ?? (() => location.reload()))() : back())
        dialog = messageDialog(() => versionNotice(vs)!.text, () => versionNotice(vs)!.button, go, vs === 'reload' ? 'online-reload' : 'online-ok')
      }
      return
    }
    if (room.refused && dialogFor !== 'refused') {
      const r = room.refused
      const join = room.intentCode
      dialogFor = 'refused'
      closeAll()
      dialog = messageDialog(() => t(r === 'roomFull' ? 'online.roomFull' : r === 'tooMany' ? 'online.tooMany' : 'online.noRoom'), () => t('online.toMenu'), () => back(join ?? undefined), 'online-ok')
    } else if (room.gone && dialogFor !== 'gone' && dialogFor !== 'refused') {
      dialogFor = 'gone'
      closeAll()
      dialog = messageDialog(() => t('online.gone'), () => t('online.toMenu'), () => back(), 'online-ok')
    } else if (room.code && room.seat === 0 && !room.started && !room.refused && !room.gone && dialogFor === null && !modalOpen()) {
      dialogFor = 'lobby'
      const lr = room.eightRules
      dialog = lobbyDialog(room.code, roomLink(location.href, room.code, `${room.kind}-${room.location ?? 'club'}`), () => {
        dialog = null
        dialogFor = null
        room.leave()
        lastModel = null
        d.mainMenu()
        openStart(room.kind ?? choice.kind)
      }, lr ? () => rulesLine(lr) : undefined)
    }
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
    // a legal 8-ball break with pots: one note in plain words (what went down, the table open, the breaker on) instead
    // of „Gültiger Anstoß“
    const st = v.state
    const ai = s.aiState()
    const on = s.online
    const remote = (ai && ai.player === st.turn) || (on && on.seat !== null && on.seat !== st.turn)
    const plain = breakNote(v, potsOf(r.events), remote ? shownNames()[st.turn] : null)
    if (plain) parts.push(plain)
    else {
      if (v.foul) parts.push(foulText(v.foul))
      for (const n of v.notes) if (!(v.foul && (n === 'won' || n === 'lost'))) parts.push(noteText(n))
    }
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
    /** A finished stroke (session `stroke`): the achievements count it for the profiles playing. */
    strokeDone(x: StrokeDone): void {
      const s = d.session()
      const ai = s.online ? null : s.aiState()
      achiever.stroke(x, s.mode === 'training' ? 'training' : s.online ? 'online' : ai ? 'ai' : 'match', seats(), ai ? { player: ai.player, level: ai.level } : null)
    },
    cameraUsed(m: CamMode): void {
      achiever.camera(seats(), m)
    },
    replayed(): void {
      achiever.replay(seats())
    },
    frameStart(): void {
      pendingEndUnlocks = []
      achiever.frameStart()
    },
    achievements: { store: profiles, open: () => openAchievements() },
    stats: { open: () => openStats() },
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
        if (dialog) dialog.close()
        dialog = null
        dialogFor = null
        // online the joiner never saw the creator's choice: every new frame names the 8-ball rules it is played by
        const gr = s.shots.game.rules
        if (s.mode === 'online' && gr.kind === '8ball' && !d.hidden) {
          lastBanner = rulesLine(eightRulesOf(gr))
          banner.show(lastBanner, 'note')
        }
      }
      if (d.hidden || !s.interactive) {
        promptShown = false
        board.render(null)
        tableUi.render(null)
        onlineHud.frame(null, ['', ''], busy)
        return
      }
      const room = d.room()
      const names = shownNames()
      onlineHud.frame(room, room ? [displayName(room.names[0], 0), displayName(room.names[1], 1)] : names, busy)
      if (busy) {
        if (room && promptShown) {
          promptShown = false
          tableUi.render(null)
        }
        return
      }
      if (!d.menuOpen()) roomDialogs(room)
      const g = s.shots.game
      const menu = d.menuOpen()
      const on = s.online
      let model = menu ? null : hudModel({ mode: s.mode === 'training' ? 'training' : 'match', game: g, names, pots: s.shots instanceof ShotController ? s.shots.pots.strokes : undefined, potsComplete: s.shots instanceof ShotController ? s.shots.pots.complete : true })
      // online the frame can also end by a forfeit (the rules are not over then): the scoreboard names the winner
      if (model && on?.over && !model.over) model = { ...model, players: [{ ...model.players[0], active: false }, { ...model.players[1], active: false }], over: { winner: on.over.winner, name: names[on.over.winner] } }
      board.render(model)
      // announcements: who comes to the table, the game's end
      if (model) {
        const who = turnChange(lastModel, model)
        if (who) announcer.say(tf('announce.turn', { name: who }))
        const groups = model.players.findIndex((p, i) => p.group && !lastModel?.players[i]?.group)
        if (lastModel && groups >= 0) announcer.say(tf('announce.groups', { name: model.players[groups]!.name, group: groupPl(model.players[groups]!.group!) }))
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
      const ended = on?.over && model ? { winner: on.over.winner, name: model.players[on.over.winner]!.name } : (model?.over ?? null)
      if (!menu && s.mode !== 'training' && s.shots instanceof ShotController) {
        // an open decision dialog the table has left without it (online: the server decided for this seat when its
        // clock ran out, and the page adopted that state) or whose frame ended: it would offer a choice that no longer
        // exists and hold back the end dialog
        if (dialogFor === 'decide' && dialog && staleDecision(decideAt, { decide: phase === 'decide', shotNo: g.shotNo, over: !!on?.over })) {
          dialog.close()
          dialog = null
          dialogFor = null
        }
        if (phase === 'decide' && dialogFor !== 'decide' && !modalOpen() && !s.aiOwns() && !on?.over) {
          const r = g.rules
          const who = names[r.turn]
          announcer.say(tf('announce.decide', { name: who }))
          dialogFor = 'decide'
          decideAt = g.shotNo
          dialog = decisionDialog(who, r.options as (EightOption | SnookerOption)[], (o) => {
            dialog = null
            dialogFor = null
            const res = s.decide(o)
            if (!res.ok) console.warn('decision refused', res)
          })
        } else if ((phase === 'over' || on?.over) && dialogFor !== 'over' && !modalOpen() && model && ended && !(on && on.hasMoveFor(g) && phase !== 'over')) {
          // (online: a frame ended by the clock or a forfeit opens its end only after the opponent's last stroke, already
          // sent, has been played here — the dialog would hold that stroke back)
          dialogFor = 'over'
          askedAgain = false
          overNote = on ? document.createElement('p') : null
          overNoteText = ''
          if (overNote) {
            overNote.className = 'over-note'
            overNote.id = 'over-note'
          }
          achToast?.clear()
          const achEl = pendingEndUnlocks.length
            ? endAchievementsGrid(pendingEndUnlocks, seats().filter(Boolean).length > 1)
            : null
          pendingEndUnlocks = []
          dialog = gameOverDialog(ended.name, overResult(g, { ...model, over: ended }), () => {
            // online „Nochmal“ asks the opponent for another frame (it starts when both asked; the dialog stays meanwhile)
            if (on) {
              if (askedAgain || on.opponentLeft) return
              askedAgain = true
              on.rematch()
            } else {
              dialog = null
              dialogFor = null
              d.restart()
            }
          }, () => {
            dialog = null
            dialogFor = null
            on?.leave()
            d.mainMenu()
            openStart(choice.kind)
          }, { note: overNote ?? undefined, stayOnAgain: !!on, achievements: achEl ?? undefined })
        }
        // the end dialog's online line: who forfeited, the rematch asked for or waited for, the opponent gone
        if (on && dialogFor === 'over' && overNote) {
          const me = on.seat ?? 0
          const other = me === 0 ? 1 : 0
          const parts: string[] = []
          if (on.over?.forfeit) parts.push(tf('online.forfeit', { name: names[on.over.winner === 0 ? 1 : 0] }))
          if (on.opponentLeft) parts.push(tf('online.left', { name: names[other] }))
          else if (askedAgain) parts.push(tf('online.rematchWait', { name: names[other] }))
          else if (on.rematchAsked) parts.push(tf('online.rematchAsked', { name: names[other] }))
          const text = parts.join(' · ')
          if (text !== overNoteText) {
            overNote.textContent = overNoteText = text
            if (text) announcer.say(text)
          }
          const again = document.getElementById('over-again') as HTMLButtonElement | null
          const off = askedAgain || on.opponentLeft
          if (again && again.disabled !== off) again.disabled = off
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
      // online the opponent's turn: whose it is („Bo ist am Zug“), the computer's: „Computer denkt …“ while it thinks
      const ask = {
        phase: phase ?? 'aim',
        zone: s.mode === 'training' ? 'anywhere' : (rules?.zone ?? null),
        call: rules?.call ?? null,
        nomination: rules?.nomination ?? null,
        nominate: !!rules?.nominateDue,
        free: !!rules?.freeBall,
        coarse,
        callOrder: s.callOrder,
      }
      const prompt = menu || (room && !room.started) ? null : ai ? (on ? (on.over ? null : liveTurnText(on.opponentLive?.phase, names[g.rules.turn])) : s.aiThinking ? t('ai.thinking') : t('ai.atTable')) : promptFor(ask)
      const nominate = rules?.nominateDue && !menu && !ai ? { ids: rules.nominatable, chosen: rules.nomination, free: rules.freeBall } : null
      promptShown = !!prompt || !!nominate
      // while calling, the prompt goes to the bottom: the hotspots of the far pockets sit where it would be
      tableUi.render({ prompt, call, nominate, bottom: !!call })
    },
    onAccountChange: (fn: () => void) => account?.onChange(fn),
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
        online: { dialog: dialogFor, overNote: overNoteText, ...onlineHud.shown() },
      }
    },
    debug: {
      /** Starts a game directly (as the start menu's "Play" would). */
      start(kind: GameKind, mode: Mode, n?: [string, string], level?: AiLevel, eightRules?: EightRules): void {
        closeAll()
        if (n) setSettings({ ...settings, names: [cleanName(n[0]), cleanName(n[1])] }, false)
        lastModel = null
        d.start({ kind, mode, names: settings.names, level: level ?? settings.aiLevel, eightRules: eightRules ?? settings.eightRules })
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
      /** Adds strokes to the pot log (who potted what: the trays), for screenshots. */
      pots(strokes: { shooter: 0 | 1; ids: number[]; foul: boolean }[]): boolean {
        const s = d.session()
        if (!(s.shots instanceof ShotController)) return false
        const log = s.shots.pots
        for (const x of strokes) log.add({ shotNo: 1_000_000 + log.strokes.length, ...x })
        return true
      },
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
