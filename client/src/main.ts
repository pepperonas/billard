import { Color, PerspectiveCamera, Scene } from 'three'
import { advance, type Clock } from './clock.ts'
import { setLang, t } from './i18n.ts'
import { CAM_MODES, isSpectator, type CamMode } from './render/camera.ts'
import { readParams, GUIDE_LEVELS, type GuideLevel } from './params.ts'
import { updateLamp } from './render/lighting.ts'
import type { PropState } from './render/room-kit.ts'
import { roomMirrored, roomReady } from './render/room-env.ts'
import { roomFadeMaterials, updateRoomOccluders } from './render/room-fade.ts'
import { useOldPockets } from './render/table-geom.ts'
import { useNoReturn, useOldFade, type BallSet } from './render/balls.ts'
import { cueAxis, type CueView } from './render/cue.ts'
import type { PintView } from './render/pint.ts'
import type { CueRod } from './render/pint-world.ts'
import { tableDims } from './render/table-geom.ts'
import { createPintScene } from './app/pint-scene.ts'
import { BUTT_D, CUE_LENGTH, TIP_D } from './input/aim.ts'
import { useLoosePockets } from './render/pocket-world.ts'
import { createStageLife } from './app/stage-life.ts'
import { installDebug } from './app/debug.ts'
import { bindCameraKey, bindCheatKey, bindCheatSwipe, bindGuideKey, bindHelpKey, createHud } from './app/hud.ts'
import { arrived, loadedFiles, preload } from './render/fetch-media.ts'
import { firstSize, sharpenNext, startSmall } from './render/textures.ts'
import { stageFiles } from './render/media.ts'
import { loading } from './loading/loading.ts'
import { createRenderer } from './app/renderer.ts'
import { createFlow } from './app/flow.ts'
import { createGameHost } from './app/game-host.ts'
import { createView } from './app/view.ts'
import { frameUi } from './app/frame-ui.ts'
import { createPocketMask } from './app/pocket-mask.ts'
import { wakeBake } from './render/bake-pool.ts'
import { createWarmer } from './app/warm.ts'
import { noteBar } from './app/notes.ts'
import { SyncRunner } from './game/controller.ts'
import { SyncTrainer } from './game/training.ts'
import { placementDebug } from './game/placement.ts'
import { browserWorker, WorkerRunner } from './sim/runner.ts'
import { AiRunner, browserAiWorker } from './sim/ai-runner.ts'
import { browserPreviewWorker, PreviewRunner } from './sim/preview-runner.ts'
import type { AiLevel } from '../../shared/ai/index.ts'
import type { Player } from '../../shared/game/index.ts'
import type { Stage } from './app/stage.ts'
import { createSpinUi } from './ui/spin.ts'
import { bindZoom } from './input/zoom.ts'
import { createBadges } from './ui/badges.ts'
import { createTrajOverlay } from './ui/traj-overlay.ts'
import { modalOpen } from './ui/dialogs.ts'
import { loadSettings } from './ui/settings.ts'
import { createAudio, renderAmbience, renderDemoReport, renderStroke } from './audio/engine.ts'
import { Connection, ROOM_KEY, type WebSocketLike } from './net/connection.ts'
import { OnlineGame } from './net/online.ts'
import { BUILD } from './net/version.ts'
import { eightRulesOf, gameHash, type EightRules, type GameKind } from '../../shared/game/index.ts'
import { displayName } from './ui/menu.ts'
import { createPwa } from './app/pwa.ts'
import { txt } from './ui/retext.ts'
import { createPadUi } from './app/pad-ui.ts'
import type { PadVendor } from './input/pad-nav.ts'
import { NO_INTENTS } from './input/intents.ts'
import { PINT_RUMBLE, RUMBLE_ACTIVATE, scaleRumble, StealthCheat, stealthConfig, stealthLensEnabled, stealthRumbleEnabled } from './input/stealth-cheat.ts'
import { bindSettingsHold } from './ui/stealth-settings.ts'
import { clearLiveState, loadLiveState, saveLiveState } from './app/persist.ts'
import { installNativeBridge } from './app/native-bridge.ts'
import { controlsTourDialog, pickDevice, tourSeen } from './ui/controls-tour.ts'
import { topModal } from './ui/dialogs.ts'
import { setLegalIntercept } from './ui/legal.ts'

// Thin wiring. The parts: app/ (renderer, the table scene per game, stage per quality level, fixed views, the session =
// demo or game, the flow = menus, dialogs, scoreboard, HUD, context loss, debug hooks), game/ (strokes: rules or
// training), render/ (the picture), ui/ (menus, dialogs, scoreboard, settings). URL parameters: params.ts / CLAUDE.md.
const settings = loadSettings()
setLang(settings.lang)
const syncTheme = (loc: typeof settings.location) => {
  document.documentElement.dataset.location = loc
}
syncTheme(settings.location)
wakeBake()
document.documentElement.lang = settings.lang
const canvas = document.getElementById('view') as HTMLCanvasElement
canvas.setAttribute('aria-label', t('page.table'))
const params = new URLSearchParams(location.search)
const isNativeApp = params.get('native') === '1'
if (isNativeApp) document.documentElement.classList.add('native-app')
let nativePaused = false
// debug &nolegal=1 (the e2e counter): Datenschutz and Impressum navigate to their pages instead of opening as dialogs
setLegalIntercept(!(params.get('debug') === '1' && params.get('nolegal') === '1'))
// debug `&oldpocket=1`: the deep pocket bags before round 2 (the e2e check's broken variant), before any table is built
useOldPockets(params.get('debug') === '1' && params.get('oldpocket') === '1')
// debug `&noreturn=1`: potted pool balls stay hidden after the drop, nothing comes back in the ball return (the e2e
// check's broken variant)
useNoReturn(params.get('debug') === '1' && params.get('noreturn') === '1')
// debug `&oldfade=1`: a potted pool ball fades out in the hole instead of darkening (the e2e check's broken variant)
useOldFade(params.get('debug') === '1' && params.get('oldfade') === '1')
/** Debug `&nofilm=1`: the pint falls without its film (the browser check's broken variant). */
const noFilm = params.get('debug') === '1' && params.get('nofilm') === '1'
/** Debug `&stillpint=1` (the e2e check's broken variant): the cue passes through the tavern's pint. */
const stillPint = params.get('debug') === '1' && params.get('stillpint') === '1'
useLoosePockets(params.get('debug') === '1' && params.get('flatnet') === '1')
placementDebug.floatCue = params.get('debug') === '1' && params.get('floatcue') === '1'
const { kind: tableParam, freezeAt, view, demo, guides: guidesParam, guidesGiven, direct, ai: aiParam, online: onlineParam, room: roomParam } = readParams(params)
const { renderer, auto, sharpness } = createRenderer(canvas, params, () => {
  loading.fail(t('error.webgl'))
  window.AndroidBillard?.onError?.('WebGL not available')
})
if (!params.has('q') && settings.quality !== 'auto') auto.pin(settings.quality)
const scene = new Scene()
scene.background = new Color(0x050404)
const camera = new PerspectiveCamera(40, 1, 0.02, 50)
let guideLevel: GuideLevel = guidesGiven ? guidesParam : settings.guides
// the sound: made at the menu's Play, or at the first quiet moment after a gesture (no stroke, no playback, no pointer down)
let pointersDown = 0
window.addEventListener('pointerdown', () => pointersDown++, true)
const pointerUp = () => { pointersDown = Math.max(0, pointersDown - 1) }
window.addEventListener('pointerup', pointerUp, true)
window.addEventListener('pointercancel', pointerUp, true)
// a lost pointerup (focus left the window, tab hidden) must not hold the unlock back for ever
window.addEventListener('blur', () => { pointersDown = 0 })
document.addEventListener('visibilitychange', () => { if (document.hidden) pointersDown = 0 })
/**
 * The person asked for the new version: the page is about to reload. That click is often its first gesture; the sound files
 * it would load kept the old service worker busy, the new one could not take over, and the reload hung for good (e2e
 * `pwa: update`).
 */
let leaving = false
const audio = createAudio({
  table: () => (host.ts.kind === 'snooker' ? 'snooker' : 'pool'),
  volume: settings.volume,
  on: settings.sound,
  ambience: settings.ambience,
  location: settings.location,
  ignoreAmbience: params.get('debug') === '1' && params.get('ambkeep') === '1',
  synthHits: params.get('debug') === '1' && params.get('synthhits') === '1',
  quiet: () => !leaving && pointersDown === 0 && !host.session.pulling && !host.session.striking && !host.session.playing(),
})

// --- camera, post-processing, the in-game camera rig (none for a fixed screenshot view) ---------------------------
const vw = createView({ renderer, scene, camera, params, view, ts: () => host.ts, camChanged: () => {}, sharp: (q) => (sharpness && auto.automatic && q === auto.max ? sharpness.ratio : 0) })
const { post, rig, configure, setCam, resize } = vw

// --- what is on the table ------------------------------------------------------------------------------------------
const note = noteBar(document.getElementById('note')!)
const workerRunner = new WorkerRunner(browserWorker, () => note('workerFallback'))
const syncRunner = Object.assign(new SyncRunner(), { train: (w: Parameters<SyncTrainer['train']>[0], i: Parameters<SyncTrainer['train']>[1]) => new SyncTrainer().train(w, i) })
/**
 * Debug `&blockms=N` (the e2e check's broken variant for the gap limit): the simulation stays in the worker, but the main
 * thread busy-waits N ms when the answer arrives — a stall below the 50 ms long-task bar.
 */
const blockMs = params.get('debug') === '1' ? Number(params.get('blockms') ?? 0) : 0
const blockingRunner = Object.assign(Object.create(workerRunner) as typeof workerRunner, {
  async run(...a: Parameters<typeof workerRunner.run>) {
    const r = await workerRunner.run(...a)
    for (const end = performance.now() + blockMs; performance.now() < end;);
    return r
  },
})
const runner = params.get('debug') === '1' && params.get('sync') === '1' ? syncRunner : blockMs > 0 ? blockingRunner : workerRunner
/**
 * The computer's search: a worker of its own (the stroke worker stays free for the strokes). Debug `&aisync=1`: on the
 * main thread (the e2e check's broken variant: the page then stalls while the computer thinks).
 */
const aiRunner = new AiRunner(params.get('debug') === '1' && params.get('aisync') === '1' ? () => null : browserAiWorker, () => note('aiFallback'))
/**
 * Who plays the game being set up: the computer's strength (null: two people) and who breaks. The menu's „Gegen
 * Computer“ or `&ai=<level>` (direct starts and scripts) make player 1 the computer; the person breaks the first frame,
 * every new game of the same pairing swaps the break.
 */
let pairing: { ai: AiLevel | null; first: Player } = { ai: aiParam, first: 0 }
/**
 * The online room, if this page plays one: one connection per page, closed when the table or the mode changes. Its
 * `start` (the frame begins, also a rematch) sets up an `online` session on the room's game.
 */
let online: OnlineGame | null = null
/** Debug `&nohash=1`: the hashes are never compared (the browser check's broken variant). */
const checkHash = !(params.get('debug') === '1' && params.get('nohash') === '1')
/** Debug `&fakev=<v>`: this page claims another build version (the version check's e2e); otherwise the page's own. */
const fakeVersion = params.get('debug') === '1' ? params.get('fakev') ?? undefined : undefined
/**
 * Goes online: create a room or join one. `fresh` (the menu's „Raum erstellen“): a room this tab still holds is
 * forgotten first, so the new room is made instead of the old one resumed.
 */
function goOnline(intent: { intent: 'create'; kind: GameKind; eightRules?: EightRules } | { intent: 'join'; code: string }, fresh = false, name = loadSettings().names[0] ?? ''): void {
  dropOnline()
  const localAssetHost = location.hostname === 'appassets.androidplatform.net'
  const url = localAssetHost ? 'wss://billard.celox.io/ws' : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`
  const conn = new Connection({
    url,
    socket: (u) => new WebSocket(u) as unknown as WebSocketLike,
    now: () => Date.now(),
    setTimeout: (f, ms) => setTimeout(f, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    version: fakeVersion,
  })
  // before the socket opens (it opens asynchronously): no resume of the old room
  if (fresh) conn.forget()
  const room = new OnlineGame(conn, { runner: workerRunner, checkHash, version: fakeVersion })
  online = room
  room.on((e) => {
    if (online !== room) return
    // Sync host's room & table theme to both players as soon as the server reports it
    if (room.location && (e.t === 'room' || e.t === 'start' || e.t === 'state')) {
      syncTheme(room.location)
      host.setLocation(room.location)
      audio.setLocation(room.location)
    }
    // a new frame, or a resumed one (a reload in a room: `state` without `start`)
    if (!(e.t === 'start' || (e.t === 'state' && host.session.mode !== 'online'))) return
    menuUp = false
    // the rules are the server's game's (the client never picks them for a room it plays in)
    host.setGame(e.game.kind, 'online', e.game.rules.kind === '8ball' ? eightRulesOf(e.game.rules) : 'wpa')
  })
  room.begin(
    intent.intent === 'create'
      ? {
          t: 'create',
          kind: intent.kind,
          name,
          location: loadSettings().location,
          ...(intent.kind === '8ball' && intent.eightRules ? { eightRules: intent.eightRules } : {}),
        }
      : { t: 'join', code: intent.code, name },
  )
}
function dropOnline(): void {
  online?.close()
  online = null
}
/** Online and the frame not started yet (waiting for the second player): the table takes no input. */
const onlineWaiting = () => online !== null && host.session.mode !== 'online'
/** Pictures drawn since the page began. */
let frames = 0
const hudHidden = view !== null || params.get('hud') === '0'
/** The start menu waits over the table (no input on it) until a game is chosen. */
let menuUp = !direct && !hudHidden
/** The pint's fall (made further down, once the table stands). */
let pintScene: ReturnType<typeof createPintScene> | null = null
const filming = () => pintScene?.on ?? false
/**
 * The installable app (app/pwa.ts): the service worker (built game only; debug `&nosw=1` skips it — the offline check's
 * broken variant), the online/offline flag for the start menu, and the quiet update toast. The toast shows only at
 * rest: no pointer down, no pull, stroke or playback, not the computer's turn, no running online game.
 */
const updateToast = document.getElementById('update-toast') as HTMLButtonElement
txt(updateToast, () => t('pwa.update'))
const showToast = () => {
  updateToast.classList.remove('off')
  updateToast.removeAttribute('aria-hidden')
  updateToast.tabIndex = 0
}
/** Debug `&padhold=1`: the controller's old control, A held draws the cue back (the counter of the pad power checks). */
const padHold = params.get('debug') === '1' && params.get('padhold') === '1'
/** Over once the first picture is on the canvas and a moment has passed: work that can wait starts then. */
let startOver = () => {}
const started = new Promise<void>((ok) => {
  startOver = () => setTimeout(ok, 1200)
})
/** Every surface has its full size. */
let sharp = false
const pwa = createPwa({
  after: started,
  media: loadedFiles,
  win: window,
  register: !isNativeApp && import.meta.env.PROD && !(params.get('debug') === '1' && params.get('nosw') === '1'),
  quiet: () =>
    pointersDown === 0 && !host.session.pulling && !host.session.striking && !host.session.playing() && !host.session.aiOwns() && !(online !== null && online.over === null),
  onUpdate: showToast,
})
updateToast.addEventListener('click', () => {
  leaving = true
  pwa.reload()
})
let cheat = false
const stealthCheat = new StealthCheat()
const previewRunner = new PreviewRunner(browserPreviewWorker)
const camBtnEl = document.getElementById('cam-btn')
let lastLens = ''
let lensFlash: { color: 'good' | 'bad'; until: number } | null = null
const setLens = (v: '' | 'good' | 'bad') => {
  if (v === lastLens || !camBtnEl) return
  lastLens = v
  if (v) camBtnEl.dataset.lens = v
  else delete camBtnEl.dataset.lens
}
const flashLens = (color: 'good' | 'bad', ms = 320) => {
  lensFlash = { color, until: performance.now() + ms }
  setLens(color)
}
// Holding the Camera button for 3 s toggles stealth lens-only mode for the active player (no controller needed)
bindSettingsHold(camBtnEl, () => {
  if (blocked()) return
  const key = stealthPlayerKey()
  if (!key) return
  const on = stealthCheat.toggle(key, 'lens')
  flashLens(on ? 'good' : 'bad')
})
/** Current human player key for per-player stealth haptic cheat (null during AI/remote turn or game over). */
const stealthPlayerKey = (): string | null => {
  const s = host.session
  if (!s.interactive || s.aiOwns()) return null
  if (s.mode === 'training') return 'training'
  if (s.shots.game.rules.phase === 'over') return null
  return `p${s.shots.game.rules.turn}`
}
/** The table at the start: the one asked for in the address, else (the start menu) the game played last. */
const blocked = () => menuUp || modalOpen() || nativePaused || filming()
const firstKind: GameKind = menuUp && !params.has('table') && settings.last ? settings.last.kind : tableParam === 'pool' ? '8ball' : 'snooker'
// everything the first table needs, side by side from now on: what is built below takes it from there
startSmall(!isNativeApp && !navigator.serviceWorker?.controller && !(params.get('debug') === '1' && params.get('small') === '0'))
preload(stageFiles(settings.location, firstKind === 'snooker' ? 'snooker' : 'pool', auto.level).map(firstSize))
const host = createGameHost({
  scene: { renderer, scene, camera },
  kind: firstKind,
  location: settings.location,
  level: auto.level,
  session: (t, mode, seed, eightRules) => ({
    canvas, camera, rig, table: t.table, kind: t.kind, mode, seed, eightRules, runner, demo, freezeAt,
    lost: () => context.lost, blocked: () => blocked() || onlineWaiting(), setCam, chosenCam: () => vw.chosen,
    cheat: () => cheat,
    stealth: () => stealthCheat.isActive(stealthPlayerKey()),
    preview: previewRunner,
    padIntents: () => pad.intents(),
    padPower: () => !padHold && (padState?.().used ?? false),
    note: (k) => note(k, 3500), result: (r) => flow.result(r), reducedMotion: () => vw.reducedMotion.matches,
    keepStroke: params.get('debug') === '1' && params.get('keepstroke') === '1',
    oldCam: params.get('debug') === '1' && params.get('oldcam') === '1',
    oldAim: params.get('debug') === '1' && params.get('oldaim') === '1',
    replayPreview: params.get('debug') === '1' && params.get('replaypreview') === '1',
    noRepick: params.get('debug') === '1' && params.get('norepick') === '1',
    noSeed: params.get('debug') === '1' && params.get('noseed') === '1',
    repickLocked: params.get('debug') === '1' && params.get('repicklocked') === '1',
    sound: audio.sink,
    ownStroke: () => hud.stroke(),
    stroke: (x) => {
      flow.strokeDone(x)
      persistNow()
    },
    replayed: () => flow.replayed(),
    ...(mode === 'online' && online?.seat != null
      ? {
          // own strokes through the server, the opponent's from it; training never runs online
          runner: { run: online.run.bind(online), train: workerRunner.train.bind(workerRunner) },
          ai: { player: online.seat === 0 ? 1 : 0, level: 0, runner: online.opponent, remote: true },
          online,
          first: 0,
        } as const
      : {
          ai: mode === 'match' && pairing.ai !== null ? { player: 1, level: pairing.ai, runner: aiRunner } : null,
          first: mode === 'match' ? pairing.first : 0,
        }),
    aiLock: !(params.get('debug') === '1' && params.get('ailock') === '0'),
    aiBlock: !(params.get('debug') === '1' && params.get('aiblock') === '0'),
    aimShare: params.get('debug') === '1' && params.get('aimshare') === '1',
    elevFromShown: params.get('debug') === '1' && params.get('elevfromshown') === '1',
  }),
  hidden: () => frames === 0,
  locationChanged() {
    debug.swapped()
    warmer.again()
    resize()
  },
  started(changed) {
    if (changed) debug.swapped()
    stealthCheat.reset()
    flow.frameStart()
    // the first game started from the menu: the controls help opens once by itself (never online, in scripts or the app)
    if (autoTour) {
      autoTour = false
      if (!tourSeen()) setTimeout(() => {
        if (!menuUp && !modalOpen() && online === null) openTour()
      }, 900)
    }
    audio.reset()
    warmer.again()
    setCam(vw.chosen)
    rig.follow(null)
    resize()
    configure(host.ts.levels.level)
  },
})
// every shader program and texture that can appear in play, made ready before it is first seen (app/warm.ts)
const warmer = createWarmer({ renderer, scene, camera, post, level: () => host.ts.levels.level, poses: () => rig.poses(), aspect: () => rig.aspectRatio, fadeable: () => roomFadeMaterials(stage().room),
  boot: !(params.get('debug') === '1' && params.get('warm') === '0'),
  mirrored: () => roomMirrored(renderer, stage().room, stage().balls.group),
  // the furniture appears between strokes: its reflections and shaders cost a few frames
  furnished: () => !host.session.striking && !host.session.playing() && roomReady(renderer, stage().room, stage().balls.group),
})
/** Debug `&hudnow=1`: HUD texts are rewritten at once, even mid-stroke (the browser check's broken variant). */
const hudDefer = !(params.get('debug') === '1' && params.get('hudnow') === '1')
/** Debug `&warm=0`: no warm-up (the browser checks prove they can see a first-sight compile). */
const noWarm = params.get('debug') === '1' && params.get('warm') === '0'
const stage = (): Stage => host.ts.levels.current
/** Shows the session's picture on a ball set: the ball return's list first (pool), then the snapshot. */
function showBalls(b: BallSet, step: number): void {
  b.reduced = vw.reducedMotion.matches
  b.setReturn(host.session.returnList())
  b.update(host.session.snap, step)
}
showBalls(stage().balls, 0)

/** The tavern's pint (easter egg): the cue can knock it over; its fall is a film, heard and felt. */
const cueRod = (cv: CueView): CueRod => {
  const at = cueAxis(cv, host.ts.table.R)
  return { tip: at.tip, axis: at.toButt, length: CUE_LENGTH, r0: TIP_D / 2, r1: BUTT_D / 2 }
}
const pintRail = () => ({ y: host.ts.table.railH, out: -(host.ts.table.width / 2 + tableDims(host.ts.table).rail) })
pintScene = createPintScene({
  camera,
  renderer,
  pint: () => stage().table.userData.pint as PintView | undefined,
  skipFilm: () =>
    noFilm || view !== null || menuUp || modalOpen() || nativePaused || vw.reducedMotion.matches || host.session.replaying ||
    // online: never on the last seconds of one's own clock
    (online !== null && !host.session.watchingOpponent() && (online.clockLeft() ?? Infinity) < 20_000),
  heard(e, slow) {
    audio.sink.glass(e.kind, e.speed, slow)
    const felt = PINT_RUMBLE[e.kind]
    if (!felt) return
    pad.rumble(felt)
    if (matchMedia('(pointer: coarse)').matches) navigator.vibrate?.(e.kind === 'smash' ? [180, 40, 320] : felt.duration)
  },
  began: () => host.session.letGo(),
  ended: () => resize(),
  focus: (m) => post.setFocus(m),
})
function cycleCam(): void {
  if (view !== null) return
  const next = (m: CamMode) => CAM_MODES[(CAM_MODES.indexOf(m) + 1) % CAM_MODES.length]!
  // while the opponent plays: a choice of its own, the person's camera for the own turn stays what it was
  const watch = host.session.watchingOpponent()
  if (watch) {
    vw.watching = next(vw.watching)
    vw.watchFree = true
  } else vw.chosen = next(vw.chosen)
  // the choice holds during a stroke too (the aim camera rises behind it); a replay keeps its tv camera
  if (!host.session.replaying && !(watch && host.session.camHeld())) setCam(shownCam())
  hud.update()
  flow.cameraUsed(shownCam())
}
/** The camera the button names: the one for the opponent's turn while the opponent plays. */
const shownCam = (): CamMode => (host.session.watchingOpponent() ? vw.watching : vw.chosen)
/** The first game started from the start menu: the controls help opens once by itself (`started`). */
let autoTour = false
/** The animated controls help („So spielst du“): the ⓘ button, key H, the pause menu, the guide, the first game. */
function openTour(): void {
  if (topModal()?.classList.contains('tour-dialog')) return
  const p = padState?.()
  controlsTourDialog({ device: pickDevice({ coarse: matchMedia('(pointer: coarse)').matches, pad: !!p?.connected }), vendor: () => padState?.().vendor ?? 'xbox' })
}
/** The pads' state once the router exists (created further down; the HUD and the help ask for it later). */
let padState: (() => { vendor: PadVendor; used: boolean; connected?: boolean }) | null = null
const hud = createHud({
  pad: () => padState?.() ?? null,
  hidden: hudHidden, chosenCam: shownCam, cycleCam, guideLevel: () => guideLevel,
  menu: () => flow.pause(), undo: () => host.session.undo(), rerack: () => host.session.rerack(), replace: () => host.session.replace(),
  help: () => openTour(),
  recall: () => host.session.recall(), replay: () => host.session.toggleReplay(),
  busy: () => hudDefer && (host.session.striking || host.session.playing()),
  pulling: () => host.session.pulling,
  // debug &hintstay=1: the hint never counts strokes (the browser check's broken variant)
  hintStay: params.get('debug') === '1' && params.get('hintstay') === '1',
  repickAlways: params.get('debug') === '1' && params.get('repickpill') === '1',
})
const flow = createFlow({
  session: () => host.session,
  padVendor: () => padState?.().vendor ?? 'xbox',
  noGuide: params.get('debug') === '1' && params.get('noguide') === '1',
  table: () => host.ts.table,
  camera,
  canvas,
  hidden: hudHidden,
  settings,
  start(c) {
    dropOnline()
    menuUp = false
    audio.unlockNow()
    autoTour = c.mode !== 'online' && !isNativeApp && params.get('debug') !== '1'
    pairing = { ai: c.mode === 'ai' ? c.level : null, first: 0 }
    if (c.mode === 'online') {
      // the table behind shows the game chosen; the frame starts once the room has its second player
      if (host.ts.kind !== c.kind || host.session.mode !== 'match') host.setGame(c.kind, 'match')
      const o = c.online ?? { action: 'create', code: '' }
      goOnline(o.action === 'join' ? { intent: 'join', code: o.code } : { intent: 'create', kind: c.kind, eightRules: c.eightRules ?? 'wpa' }, o.action === 'create', c.names[0])
      return
    }
    host.setGame(c.kind, c.mode === 'training' ? 'training' : 'match', c.eightRules ?? 'wpa')
  },
  preview(kind) {
    dropOnline()
    pairing = { ai: null, first: 0 }
    if (kind !== host.ts.kind) host.setGame(kind, 'match')
  },
  restart() {
    // against the computer the break alternates from game to game
    if (pairing.ai !== null && host.session.mode === 'match') pairing = { ...pairing, first: pairing.first === 0 ? 1 : 0 }
    host.setGame(host.ts.kind, host.session.mode)
  },
  mainMenu() {
    dropOnline()
    clearLiveState()
    menuUp = true
    pairing = { ai: null, first: 0 }
    const loc = loadSettings().location
    syncTheme(loc)
    host.setLocation(loc)
    audio.setLocation(loc)
    host.setGame(host.ts.kind, 'match')
  },
  apply(s, prev) {
    if (s.lang !== prev.lang) setLang(s.lang)
    if (s.guides !== prev.guides) guideLevel = s.guides
    if (s.location !== prev.location) {
      syncTheme(s.location)
      host.setLocation(s.location)
      audio.setLocation(s.location)
    }
    if (s.volume !== prev.volume || s.sound !== prev.sound) audio.setLevel(s.volume, s.sound)
    if (s.ambience !== prev.ambience) audio.setAmbience(s.ambience)
    if (s.quality !== prev.quality && !params.has('q') && auto.pin(s.quality === 'auto' ? null : s.quality)) host.ts.levels.request(auto.level)
    hud.update()
  },
  menuOpen: () => menuUp,
  tour: () => openTour(),
  room: () => online,
  net: pwa,
  reload: () => pwa.reload(),
})
/** The room this tab sits in (kept in sessionStorage by the connection): a reload resumes it. */
function heldRoom(): string | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(ROOM_KEY) ?? 'null') as { code?: unknown } | null
    return v && typeof v.code === 'string' ? v.code : null
  } catch {
    return null
  }
}
const canPersist = view === null && !direct && !hudHidden && !onlineParam && !demo && params.get('debug') !== '1'
function persistNow(): void {
  if (!canPersist || online !== null) return
  if (menuUp) {
    saveLiveState({ v: 1, menuUp: true, mode: 'match', kind: host.ts.kind, pairing, cam: vw.chosen })
    return
  }
  const s = host.session
  if (!s.interactive || s.mode === 'online') return
  const snap = s.exportState()
  saveLiveState({ v: 1, menuUp: false, mode: s.mode, kind: host.ts.kind, pairing, cam: vw.chosen, ...snap })
}
const held = !direct && !hudHidden ? heldRoom() : null
const restored = canPersist && !held && roomParam === null ? loadLiveState() : null
if (held && (roomParam === null || roomParam === held)) {
  // a reload in a room: back to the seat without the menu (a refused resume ends in the menu with a message)
  menuUp = false
  goOnline({ intent: 'join', code: held })
} else if (restored && !restored.menuUp && restored.game) {
  menuUp = false
  pairing = { ...restored.pairing }
  if (CAM_MODES.includes(restored.cam)) vw.chosen = restored.cam
  const rules = restored.game.rules.kind === '8ball' ? eightRulesOf(restored.game.rules) : 'wpa'
  host.setGame(restored.kind, restored.mode, rules)
  host.session.restoreState(restored.game, restored.pots, restored.trainPots, restored.aim)
  setCam(vw.chosen)
  hud.update()
} else if (menuUp && !isNativeApp) flow.openStart(firstKind, roomParam ?? undefined)
if (canPersist) {
  window.addEventListener('pagehide', persistNow)
  window.addEventListener('beforeunload', persistNow)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) persistNow()
  })
}
// the online duel by URL without the menu (scripts and checks)
if (onlineParam && view === null) goOnline(onlineParam.intent === 'create' ? { intent: 'create', kind: tableParam === 'snooker' ? 'snooker' : '8ball' } : onlineParam)
// key G: the next guide level, saved with the settings (the settings panel shows it)
bindGuideKey(() => flow.setGuides(GUIDE_LEVELS[(GUIDE_LEVELS.indexOf(guideLevel) + 1) % GUIDE_LEVELS.length]!), blocked)
const toggleCheat = () => {
  cheat = !cheat
}
bindCheatKey(toggleCheat, blocked)
bindCheatSwipe(canvas, toggleCheat, blocked)
const spinUi = createSpinUi(document.getElementById('spin-ui')!, {
  read: () => host.session.read(), setSpin: (a, b) => host.session.setSpin(a, b), setElev: (e) => host.session.setElev(e),
  reset: () => host.session.resetSpin(), spinMax: host.session.spinMax,
  stickyThumb: params.get('debug') === '1' && params.get('stickythumb') === '1',
})
bindCameraKey(cycleCam, blocked)
bindHelpKey(() => openTour(), blocked)
/**
 * The controllers (app/pad-ui.ts): every connected pad plays for whoever is on turn; menus, dialogs, the call and the
 * nomination by D-pad + A, B back, Start the pause, X the camera, Y the replay, RB the ball in hand again.
 */
const padDebug = params.get('debug') === '1'
const padForced = padDebug ? params.get('padvendor') : null
const pad = createPadUi({
  session: () => host.session,
  film: () => ({ on: filming(), skip: () => pintScene?.skip() }),
  // debug counters of the e2e: the pads ignored, no pad focus, the glyph vendor forced
  ...(padDebug && params.get('nopad') === '1' ? { poll: () => ({ intents: NO_INTENTS, pads: [] }) } : {}),
  noFocus: padDebug && params.get('nopadfocus') === '1',
  ...(padForced === 'xbox' || padForced === 'playstation' ? { vendor: padForced } : {}),
  hold: padHold,
  off: () => view !== null || hudHidden || menuUp || onlineWaiting(),
  pause: () => flow.pause(),
  cycleCam: () => {
    if (!blocked()) cycleCam()
  },
  toggleCheat: () => {
    if (!blocked()) toggleCheat()
  },
  activateStealthCheat: () => {
    if (blocked()) return
    const key = stealthPlayerKey()
    if (!key) return
    const on = stealthCheat.toggle(key, 'pad')
    if (on) {
      const cfg = stealthConfig()
      if (stealthRumbleEnabled(cfg)) pad.rumble(scaleRumble(RUMBLE_ACTIVATE, cfg.strength))
      if (stealthLensEnabled(cfg)) flashLens('good')
    } else {
      // Deactivation: no controller rumble, only a brief red flash on the camera lens
      flashLens('bad')
    }
  },
})
padState = () => pad.state()
// zoom: mouse wheel and a two-finger pinch on the table (two-finger quick tap resets to 1×)
if (view === null) bindZoom(canvas, {
  zoom: (f) => {
    if (host.session.watchingOpponent()) vw.watchFree = true
    rig.zoomBy(f)
  },
  reset: () => rig.resetZoom(), blocked: () => blocked() || host.session.pulling,
})
const debug = installDebug({
  params, scene, renderer, camera, canvas, table: () => host.ts.table, kind: () => host.ts.kind, post, levels: () => host.ts.levels, ceiling: () => auto.max,
  stage, shots: () => host.session.strikes, playing: () => host.session.playing(), frames: () => frames,
  session: () => host.session,
  play: () => ({ stroking: rig.stroking, holding: rig.holding, safe: rig.safeArea, replaying: host.session.replaying, slow: host.session.slow, canReplay: host.session.canReplay(), zoom: rig.zoom, playT: host.session.playT, warmed: warmer.done, sharp, hint: hud.hintState() }),
  lost: () => context.lost, film: () => pintScene?.shot ?? null, settled: () => view !== null || rig.settled,
  sim: () => (runner === syncRunner ? { mode: 'sync' } : workerRunner.stats),
  cue: () => (host.session.interactive ? host.session.cueOnScreen() : null), snap: () => host.session.snap,
  aim: () => host.session.debugState(), ai: () => host.session.aiState(), debugAim: (p) => host.session.debugAim(p),
  mode: () => (view === null ? rig.mode : null), rig, rigActive: view === null, sbHoles: () => sbMask.holes,
  game: () => flow.debugState(), flow: flow.debug, setGame: (k, m, level, eightRules) => flow.debug.start(k === 'snooker' ? 'snooker' : '8ball', m, undefined, level, eightRules),
  pad: () => pad.state(),
  pwa: { state: () => ({ pending: pwa.pending, offline: pwa.offline(), toast: !updateToast.classList.contains('off'), build: BUILD, controlled: !!navigator.serviceWorker?.controller }), show: showToast },
  audio: { state: audio.state, renderLast: () => renderStroke(host.session.lastStroke(), host.ts.kind === 'snooker' ? 'snooker' : 'pool'), renderDemo: renderDemoReport, renderAmbience },
  online: () => {
    const o = online
    if (!o) return null
    const s = host.session
    return {
      status: o.status, code: o.code, seat: o.seat, started: o.started, names: [displayName(o.names[0], 0), displayName(o.names[1], 1)],
      clock: o.clock, over: o.over, opponentAway: o.opponentAway, mismatches: o.mismatches, session: s.mode === 'online', versionState: o.versionState,
      shotNo: s.shots.game.shotNo, hash: gameHash(s.shots.game), phase: s.phase(), opponentThinking: s.opponentThinking, aiOwns: s.aiOwns(),
    }
  },
})
resize()
configure(host.ts.levels.level)

// --- stage swaps: a new quality level, or a lost WebGL context rebuilt -----------------------------------------------
const context = createStageLife({
  canvas, renderer, scene, post, auto, sharpness, calm: () => pointersDown === 0 && !host.session.striking && !host.session.playing(), ts: () => host.ts, refresh: (s) => showBalls(s.balls, 0), configure, resize,
  swapped: () => (debug.swapped(), warmer.again()), hideAgain: () => debug.applyHide(), restored: () => loading.clearError(), giveUp: () => loading.fail(t('error.contextLost')),
})

const clock: Clock = { last: null }
let lastNow: number | null = null
let strokeGoalSeen = false
let lastStrikes = 0
let roomMotionStrength = 1
let time = 0
const sbMask = createPocketMask({
  el: document.getElementById('scoreboard')!, canvas, camera, table: () => host.ts.table,
  disabled: params.get('debug') === '1' && params.get('nosbmask') === '1',
})
const uiDeps = {
  camera, fixedView: view !== null, hudHidden, reduced: () => vw.reducedMotion.matches, guideLevel: () => guideLevel, cheat: () => cheat,
  trajOverlay: createTrajOverlay(document.getElementById('traj-overlay')!, document.getElementById('traj-verdict')),
  menuUp: () => menuUp, opponentOverview: (on: boolean) => { rig.opponentOverview = on },
  chosenCam: () => vw.chosen, watchCam: () => vw.watching, watchFree: () => vw.watchFree, setCam, hud, flow, spin: spinUi,
  badges: createBadges(document.getElementById('play-badges')!), measureSafe: () => vw.measureSafe(hudHidden),
  // reads the camera's matrices only; layout and style when the camera has stopped, the window changed or the board was rebuilt
  pocketMask: () => {
    if (!hudHidden) sbMask.update()
  },
}
/** A slow line: this long (ms) after the page began, the game shows with its plain furniture and finishes while it runs. */
const BOOT_LIMIT = 15_000
/** The least the first picture needs: the room's light (without it the walls are black). */
const drawable = () => ((stage().room.userData.props as PropState | undefined)?.baking ?? 0) === 0
function frame(now: number): void {
  const raw = lastNow === null ? 0 : (now - lastNow) / 1000
  lastNow = now
  const dt = advance(clock, now)
  time += dt
  pad.frame(now)
  host.tickLocation(context.lost)
  const session = host.session
  // while the glass falls the game stands still
  const { step, played } = session.advance(filming() ? 0 : dt)
  audio.tick()
  const st = stage()
  if (played || session.interactive) {
    showBalls(st.balls, step)
    // what the potted balls hit and roll over on their way (on the playback clock: slow motion, replays)
    for (const k of st.balls.takeKnocks()) audio.sink.knock(k.kind, k.speed)
    audio.sink.under(st.balls.world.gullySpeed(), st.balls.world.traySpeed())
  }
  const cv = view === null ? session.cueView() : null
  st.cue.pose(cv)
  frameUi(uiDeps, host.ts, session, time)
  // Stealth haptic/lens cheat mode: invisible on screen (except the tiny 4px camera-lens tell), per-player, resets on game over
  if (session.shots.game.rules.phase === 'over') {
    stealthCheat.reset()
    lensFlash = null
    setLens('')
  } else {
    const key = stealthPlayerKey()
    const stealthOn = view === null && !menuUp && !session.striking && !session.playing() && session.canAim() && stealthCheat.isActive(key)
    const verdict = stealthOn ? (session.trajectory()?.verdict ?? null) : null
    const flashColor = lensFlash && now < lensFlash.until ? lensFlash.color : ''
    if (lensFlash && now >= lensFlash.until) lensFlash = null
    if (stealthOn) {
      const lensOnly = stealthCheat.isLensOnly(key)
      if (lensOnly) {
        setLens(flashColor || (verdict === 'good' ? 'good' : verdict === 'foul' || verdict === 'skull' ? 'bad' : ''))
        stealthCheat.tick(null, now)
      } else {
        const cfg = stealthConfig()
        setLens(flashColor || (stealthLensEnabled(cfg) ? (verdict === 'good' ? 'good' : verdict === 'foul' || verdict === 'skull' ? 'bad' : '') : ''))
        const fx = stealthCheat.tick(verdict, now)
        if (fx && stealthRumbleEnabled(cfg)) pad.rumble(scaleRumble(fx, cfg.strength))
      }
    } else {
      setLens(flashColor)
      stealthCheat.tick(null, now)
    }
  }
  if (played) debug.balls(host.session.playT, freezeAt !== null && host.session.playT >= freezeAt)
  const prep = host.ts.levels.preparing
  if (prep) {
    showBalls(prep.balls, step)
    prep.balls.takeKnocks()
  }
  if (view === null) {
    const a = host.session.action()
    if (!host.session.playing()) rig.follow(null)
    else if (a) rig.follow(a, host.session.fastest)
    rig.update(dt)
    // the stroke's result arrived: its pose is fixed, so the scoreboard's windows are written once now, before the glide
    const goal = rig.strokeGoal
    if (goal && !strokeGoalSeen && !hudHidden) sbMask.preview(goal)
    strokeGoalSeen = goal !== null
    if (isSpectator(rig.mode)) post.setFocus(rig.focusDistance())
  }
  if (!context.lost) pintScene?.frame(dt, cv && !stillPint ? cueRod(cv) : null, pintRail())
  if (!context.lost) {
    context.tick(raw)
    if (!noWarm && (frames > 0 || warmer.booting)) warmer.tick()
    // behind the loading screen: the first picture is drawn when nothing in it can stall or pop up any more
    if (warmer.booting && !noWarm) {
      if (now < BOOT_LIMIT || !drawable()) {
        loading.report({ files: arrived(), built: warmer.built })
        nativeBridge?.tick(now)
        return void requestAnimationFrame(frame)
      }
      warmer.showAnyway()
    }
    const reduced = vw.reducedMotion.matches
    updateLamp(stage().lamp, host.ts.table, camera, dt, !reduced)
    const occBall = cv ? cv.ball : session.cueBallPos()
    updateRoomOccluders(
      stage().room,
      camera,
      dt,
      occBall ? { x: occBall.x, y: host.ts.table.R, z: -occBall.y } : undefined,
      cv ? { x: cv.dir.x, y: 0, z: -cv.dir.y } : undefined,
    )
    if (!reduced) {
      const strength = session.striking || session.playing() ? .30 : 1
      roomMotionStrength += (strength - roomMotionStrength) * (1 - Math.exp(-dt * 4))
      const animateRoom = stage().room.userData.update as ((dt: number, viewCamera: typeof camera, strength: number) => void) | undefined
      animateRoom?.(dt, camera, roomMotionStrength)
    }
    const curStrikes = host.session.strikes
    const sloshImpulse = curStrikes > lastStrikes ? 0.5 + Math.min(0.85, host.session.lastStroke()?.power ?? 0.6) : 0
    lastStrikes = curStrikes
    if (!reduced) (stage().table.userData.update as ((d: number, c: typeof camera, imp?: number) => void) | undefined)?.(dt, camera, sloshImpulse)
    post.render()
    frames++
  }
  if (frames === 1) {
    loading.firstFrame()
    startOver()
  }
  nativeBridge?.tick(now)
  requestAnimationFrame(frame)
}
// the surfaces that started at half their size (a first visit) get their full one, one after the other, never mid-stroke
void started.then(() => {
  startSmall(false)
  const calm = () => pointersDown === 0 && !host.session.striking && !host.session.playing() && !host.session.pulling && !context.lost
  const next = () => {
    sharp = !sharpenNext(calm, (t) => renderer.initTexture(t))
    if (!sharp) setTimeout(next, 120)
  }
  next()
})
const nativeBridge = isNativeApp
  ? installNativeBridge({
      shown: () => frames > 0,
      session: () => host.session,
      kind: () => host.ts.kind,
      location: () => loadSettings().location,
      menuUp: () => menuUp,
      paused: () => nativePaused,
      setPaused: (on) => {
        nativePaused = on
      },
      chosenCam: shownCam,
      film: filming,
      skipFilm: () => pintScene?.skip(),
      lens: () => lastLens as '' | 'good' | 'bad',
      room: () => online,
      start: (c, loc) => {
        syncTheme(loc)
        host.setLocation(loc)
        audio.setLocation(loc)
        dropOnline()
        menuUp = false
        audio.unlockNow()
        pairing = { ai: c.mode === 'ai' ? c.level : null, first: 0 }
        if (c.mode === 'online') {
          if (host.ts.kind !== c.kind || host.session.mode !== 'match') host.setGame(c.kind, 'match')
          const o = c.online ?? { action: 'create', code: '' }
          goOnline(o.action === 'join' ? { intent: 'join', code: o.code } : { intent: 'create', kind: c.kind, eightRules: c.eightRules ?? 'wpa' }, o.action === 'create', c.names[0])
          return
        }
        host.setGame(c.kind, c.mode === 'training' ? 'training' : 'match', c.eightRules ?? 'wpa')
      },
      preview: (kind, loc) => {
        syncTheme(loc)
        host.setLocation(loc)
        audio.setLocation(loc)
        if (kind !== host.ts.kind) host.setGame(kind, 'match')
      },
      restart: () => {
        if (pairing.ai !== null && host.session.mode === 'match') pairing = { ...pairing, first: pairing.first === 0 ? 1 : 0 }
        host.setGame(host.ts.kind, host.session.mode)
      },
      mainMenu: () => {
        dropOnline()
        clearLiveState()
        menuUp = true
        pairing = { ai: null, first: 0 }
        const loc = loadSettings().location
        syncTheme(loc)
        host.setLocation(loc)
        audio.setLocation(loc)
        host.setGame(host.ts.kind, 'match')
      },
      cycleCam,
      toggleStealthLens: () => {
        if (blocked()) return
        const key = stealthPlayerKey()
        if (!key) return
        const on = stealthCheat.toggle(key, 'lens')
        flashLens(on ? 'good' : 'bad')
      },
      applySettings: (s, prev) => {
        if (s.lang !== prev.lang) setLang(s.lang)
        if (s.guides !== prev.guides) guideLevel = s.guides
        if (s.location !== prev.location) {
          syncTheme(s.location)
          host.setLocation(s.location)
          audio.setLocation(s.location)
        }
        if (s.volume !== prev.volume || s.sound !== prev.sound) audio.setLevel(s.volume, s.sound)
        if (s.ambience !== prev.ambience) audio.setAmbience(s.ambience)
        if (s.quality !== prev.quality && !params.has('q') && auto.pin(s.quality === 'auto' ? null : s.quality)) host.ts.levels.request(auto.level)
      },
    })
  : null
requestAnimationFrame(frame)
