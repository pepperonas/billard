import { Vector3, type PerspectiveCamera } from 'three'
import type { SimEvent, Table, Vec2 } from '../../../shared/sim/index.ts'
import { gameHash, needsCall, needsNomination, type EightRules, type Game, type GameKind, type PlayInput, type PlayResult, type Player, type PotEntry } from '../../../shared/game/index.ts'
import type { OnlineGame } from '../net/online.ts'
import type { LivePose } from '../../../shared/net/index.ts'
import { AdoptQueue } from '../net/adopt.ts'
import type { AiLevel } from '../../../shared/ai/index.ts'
import { AiTurn, MIN_THINK, type AiAction, type AiThinker } from '../game/ai-turn.ts'
import { firstContact, guideLines, type Contact } from '../aim/predict.ts'
import { positionKey, type PreviewPos } from '../aim/preview-engine.ts'
import { computeHazardZones, MagneticSnap, type AimVerdict, type HazardZone, type SnapTarget } from '../aim/snap.ts'
import type { TrajectoryData } from '../aim/trajectory.ts'
import type { PreviewRunner } from '../sim/preview-runner.ts'
import type { GuideData } from '../render/guides.ts'
import { ShotController, type LastShot, type ShotPhase, type ShotRunner } from '../game/controller.ts'
import { PlayClock, Replay } from '../game/replay.ts'
import { freeSpot, placeOk, pocketOrder, type Zone } from '../game/placement.ts'
import { TrainingController, type TrainRunner } from '../game/training.ts'
import { returnOrder } from '../game/return-order.ts'
import { Aim, aimToShot, CANCEL_PULL, COMPUTER, defaultAim, ELEV_MAX, padPercent, padPullNext, PlayerAims, minElevation, PULL_MAX, PullGesture, REST_GAP, SPIN_MAX, tapGuard, touchPull } from '../input/aim.ts'
import { pollGamepads } from '../input/gamepad.ts'
import { mergeIntents, type Intents } from '../input/intents.ts'
import { KeyInput, nominationForKey } from '../input/keys.ts'
import { bindPointer } from '../input/pointer.ts'
import type { Demo } from '../params.ts'
import type { Playback, Snapshot } from '../playback.ts'
import { EventCursor, rollSpeed } from '../audio/voices.ts'
import type { SoundSink } from '../audio/engine.ts'
import { CAM_HOLD, strokeBox, type CameraRig, type CamMode } from '../render/camera.ts'
import { toThree } from '../render/coords.ts'
import { cueAxis, type CueView } from '../render/cue.ts'
import type { MarkState } from '../render/marker.ts'
import { ballOnScreen, clothPoint, toScreen } from '../render/picking.ts'
import { editable } from './hud.ts'
import { demoShot, PAUSE } from './demo.ts'

/** The forward stroke of the cue from its pull to the ball (s); the playback starts after it (and the result). */
export const STRIKE_TIME = 0.09
/** A computer stroke raised by more than this (sine) means it planned with another elevation than it plays (R10). */
const RAISE_TOL = 1e-6
/** Time to draw the cue fully back with Space / button A held (s). */
export const KEY_PULL_TIME = 1.2
/** Rates of the held keys / sticks: turn (rad/s), elevation (sine/s), spin (offset/s). */
const TURN_RATE = 0.7
const ELEV_RATE = 0.4
const SPIN_RATE = 0.8
/** At most this share of the window's short side for a full pull, so it fits on screen in every camera. */
const PULL_REACH = 0.25
/** A finger does not get closer to the screen's edge than this (px). */
const EDGE_PX = 12
/** The magnet's hold for a mouse, which covers its way quickly, and for a finger (a line is left after ~40–55 px). */
const MOUSE_HOLD = 2.2
const TOUCH_HOLD = 1
/** Keyboard placement steps (m): normal and with Shift. */
const PLACE_STEP = 0.02
const PLACE_FINE = 0.005
/** Seconds a held zoom key takes to double (or halve) the camera's distance. */
const ZOOM_DOUBLING = 0.8
/** A pot the preview found up to this far (rad) behind the turning cue still pulls it in. */
const LATE_GRAB = 0.03

/** Two players at this table, free strokes, or a duel over the server (`online`: the opponent's strokes come from it). */
export type Mode = 'match' | 'training' | 'online'
export type Phase = ShotPhase

export interface SessionDeps {
  canvas: HTMLCanvasElement
  camera: PerspectiveCamera
  rig: CameraRig
  table: Table
  kind: GameKind
  /** Two players by the rules, or training (free strokes). */
  mode: Mode
  seed: number
  /** Simulates the strokes (a worker, or the main thread). */
  runner: ShotRunner & TrainRunner
  demo: Demo | null
  /** `&freeze=`: the playback clock stops there. */
  freezeAt: number | null
  /** No input while the graphics context is gone. */
  lost: () => boolean
  /** A dialog or menu is open over the table: no input on the table. */
  blocked: () => boolean
  /** The controllers' aim intents this frame (app/pad-ui.ts: an A the UI used is no pull); default: the pads as read. */
  padIntents?: () => Intents
  /**
   * A controller was used and plays with the power control (not the old A-held pull, debug `&padhold=1`): the cue stands
   * drawn back to the set power while the person aims, and the spin panel shows it in percent.
   */
  padPower?: () => boolean
  setCam: (m: CamMode) => void
  /** The camera the player picked (the aim camera hands over to tv during a shot). */
  chosenCam: () => CamMode
  /** A short note to the player. */
  note: (text: 'cueBlocked' | 'placeInvalid' | 'moveInvalid') => void
  /** Local-only cheat mode flag (enables magnetic aim snapping). */
  cheat?: () => boolean
  /** The stealth verdict (lens / rumble) is on for whoever is at the table: the stroke must be the one it judged. */
  stealth?: () => boolean
  /** Simulates the aim preview (trajectory, verdict, magnet targets) off the main thread. */
  preview?: PreviewRunner
  /** A stroke's result, told once its playback is over (fouls, notes, the next player). */
  result?: (r: PlayResult & { ok: true }) => void
  /** `prefers-reduced-motion`: no slow motion (and the camera jumps, see the rig). */
  reducedMotion?: () => boolean
  /** Debug only (`&keepstroke=1`): dispose leaves the stroke pose on the rig, so the e2e check can see it fail. */
  keepStroke?: boolean
  /** Debug only (`&oldcam=1`): the old stroke camera (cue start and first object ball, set at playback start, no hold). */
  oldCam?: boolean
  /** Debug only (`&oldaim=1`): the old aim camera (a fixed pose behind the cue ball, the HUD not considered). */
  oldAim?: boolean
  /** Debug only (`&repicklocked=1`): the placed cue ball can be picked up during the computer's / opponent's turn (e2e counter). */
  repickLocked?: boolean
  /** Debug only (`&norepick=1`): a placed cue ball in hand cannot be picked up again (the e2e counter variant). */
  noRepick?: boolean
  /** Debug only (`&noseed=1`): the server's pots list is ignored, the trays of a reload stay empty (the e2e counter variant). */
  noSeed?: boolean
  /** Debug only (`&replaypreview=1`): the ball-in-hand preview also shows during a replay (the e2e check's broken variant). */
  replayPreview?: boolean
  /**
   * The computer plays `player` at `level` (match only); its search runs in `runner` (a worker of its own). Online the
   * same turn machinery shows the opponent: `remote`, `runner` = the room's move source (no R9, no minimum think).
   */
  ai?: { player: Player; level: AiLevel; runner: AiThinker; remote?: boolean } | null
  /** Online: the room (its server state is adopted, own decisions are sent, the end and the names come from it). */
  online?: OnlineGame | null
  /** Debug only (`&ailock=0`): the person's input is not locked during the computer's turn (the e2e counter variant). */
  aiLock?: boolean
  /** Debug only (`&aimshare=1`): one set of spin and elevation for everyone, the computer included (the e2e counter variant). */
  aimShare?: boolean
  /** Debug only (`&elevfromshown=1`): ↑/↓ step from the lifted elevation instead of the wish (the e2e counter variant). */
  elevFromShown?: boolean
  /** Debug only (`&aiblock=0`): the computer plays on while a menu or dialog is open (the e2e counter variant). */
  aiBlock?: boolean
  /** Who breaks (match; default player 0). */
  first?: Player
  /** The 8-ball rules of a match (default WPA); online the server's game brings its own. */
  eightRules?: EightRules
  /** The sound: playback events (once per pass — live, and again in a replay), the cue tip (not in a replay), rolling. */
  sound?: SoundSink
  /** A stroke of the person at this page (not the computer's, not the online opponent's) was accepted (the hint's count). */
  ownStroke?: () => void
  /** Every stroke (own, the computer's, the opponent's, training) once its playback is over: the achievements' input. */
  stroke?: (x: StrokeDone) => void
  /** A replay started (the achievements count it). */
  replayed?: () => void
}

/** What a finished stroke tells the achievements: the input, the rules around it, the events and where the balls stood. */
export type StrokeDone = {
  input: PlayInput
  before: Game['rules']
  after: Game['rules']
  events: SimEvent[]
  foul: boolean
  cueStart: { x: number; y: number }
  posOf: (id: number) => { x: number; y: number } | null
  /** Which game it belongs to, and the number of strokes played in it with this one. */
  game?: { seed: number; shotNo: number }
}

type Ctl = ShotController | TrainingController

/**
 * What is on the table: the demo shot in a loop (`&demo=`), or a game — by the rules (`match`) or free (`training`).
 * The cue is aimed (pointer, keys, gamepad, the spin/elevation controls) and struck by the pull-back; strokes are
 * played through the shot controller (or the training controller). Ball in hand is placed by a press/drag on the
 * cloth (or arrows + Enter); the 8-ball call and the snooker nomination are stored on the controller and travel with
 * the stroke. `advance` moves the playback on by a frame; `snap` is the picture of the balls now; `cueView` where the
 * cue is drawn. `dispose` unbinds every input listener.
 */
export function createSession(d: SessionDeps) {
  const { canvas, camera, rig, table } = d
  const abort = new AbortController()
  const signal = abort.signal
  /** Set by `dispose`: a stroke still in flight must not touch the rig, the camera or the UI of the next game. */
  let disposed = false
  let demoPlayback: Playback | null = null
  if (d.demo) {
    try {
      demoPlayback = demoShot(d.demo, d.kind, table)
    } catch (e) {
      // a demo that cannot be played (rejected, no ball off the table): the game instead of a dead page
      console.warn(`?demo=${d.demo} could not be played, using the game`, e)
    }
  }
  const interactive = demoPlayback === null
  const training = d.mode === 'training'
  const wornInit = !!table.defects
  const shots: Ctl = training
    ? new TrainingController(d.kind, d.seed, d.runner, wornInit)
    : new ShotController(d.kind, d.seed, d.runner, d.first ?? 0, d.eightRules ?? 'wpa', wornInit)
  const online = d.mode === 'online' ? (d.online ?? null) : null
  // online: the game is the server's (as started or resumed)
  /** Online: the server's pots list for position `g` (the trays of a reload or resync), if it sent one for it. */
  const serverPots = (g: Game) => (d.noSeed ? undefined : online?.potsFor(g.shotNo))
  if (online?.game && shots instanceof ShotController) shots.adopt(structuredClone(online.game), serverPots(online.game))
  /** A server state waiting for the next moment of rest (ruling R5): after a playback, a failed or a refused stroke. */
  const adoptQueue = new AdoptQueue()
  let snap: Snapshot = shots.snapshot(0)
  let playT = 0
  let strikes = 0
  const listeners = new Set<() => void>()
  const cuePos = (): Vec2 => {
    const p = preview && preview.ok && preview.id === 0 ? preview.p : null
    return p ?? snap.balls.find((b) => b.id === 0)!
  }
  /** A ball being put by hand: the cue ball in hand (place) or, in training, any ball (move). */
  let preview: { id: number; p: Vec2; ok: boolean; from: 'place' | 'move' } | null = null
  /** Where an invalid drop was refused (the red ring stays a moment). */
  let refused: { p: Vec2; until: number } | null = null
  let clock = 0
  const aim = new Aim(defaultAim(shots.game, cuePos()))
  /** Each person's own spin and elevation (hot seat: one set per player); the computer's turn keeps none of its own. */
  const people = new PlayerAims()
  /** Whose values the cue shows: the computer (or the online opponent) on turn, else the player on turn (training: one). */
  const ownerKey = (): string => {
    if (training || d.aimShare) return 'p0'
    const turn = shots.game.rules.turn
    return d.ai && turn === d.ai.player ? COMPUTER : `p${turn}`
  }
  people.use(ownerKey(), aim)
  const atRest = (t: number) => {
    snap = shots.snapshot(t)
  }
  // --- the pool ball return: which balls lie in it ------------------------------------------------------------------
  const NONE: readonly number[] = []
  /** The return's list per stroke playback: the balls in it before that stroke (its live playback and its replay). */
  const strokeReturn = new WeakMap<Playback, readonly number[]>()
  let retKey = { mask: -1, log: null as unknown, n: -1 }
  let retNow: readonly number[] = NONE
  /** The balls in the return for the position as it is (pool): every potted ball, in the order they fell. Memoised. */
  function returnNow(): readonly number[] {
    if (!interactive || d.kind === 'snooker') return NONE
    let mask = 0
    for (const b of shots.game.world.balls) if (b.potted) mask |= 1 << b.id
    const log = shots instanceof ShotController ? shots.pots.strokes : shots.pots
    if (retKey.mask === mask && retKey.log === log && retKey.n === log.length) return retNow
    retKey = { mask, log, n: log.length }
    const potted = new Set<number>()
    for (const b of shots.game.world.balls) if (b.potted) potted.add(b.id)
    retNow = returnOrder(log, potted)
    return retNow
  }
  /** `hit`: the cue tip reached the ball (its sound was told), `power` of the stroke (sound and the debug render). */
  let strike: { t: number; from: number; ready: boolean; hit: boolean; power: number; place?: Vec2 } | null = null
  /** The power of the last stroke struck (debug: the break render). */
  let lastPower = 0
  /** Hands each playback event to the sound once per pass; the snapshot before, for the rolling speed. */
  const cursor = new EventCursor()
  let rollPrev: Snapshot | null = null
  function sound(pb: Playback, t: number, now: Snapshot, step: number, dt: number): void {
    const s = d.sound
    if (!s) return
    const { events, from } = cursor.take(pb, Math.min(t, pb.duration))
    if (events.length) s.events(events, from, Math.min(t, pb.duration), dt)
    // a new pass (from < 0) has no snapshot before it: the jump from the rest picture is no rolling
    s.roll(from < 0 ? 0 : rollSpeed(rollPrev, now, step))
    rollPrev = now
  }
  let gesture: PullGesture | null = null
  let opponentStroke = false
  let keyPulling = false
  /** The cue ball in hand was picked up again by a pointer drag that is still on (the camera stays as it was). */
  let dragRepick = false
  let resetHeld = false
  let needFresh = false
  let pointer: { active(): boolean; drop(): void } | null = null
  let pendingResult: (PlayResult & { ok: true }) | null = null
  let pendingStroke: StrokeDone | null = null
  /** The running stroke's clock (slow motion round its close moment), set when its playback starts. */
  let playClock: PlayClock | null = null
  /** The replay of the last stroke while it runs (tv camera, the game untouched), else null. */
  let replay: Replay | null = null
  /** The first contact of the aim now (for the aim camera during the stroke: cue ball and first object ball in view). */
  let contact: Contact | null = null
  /** The aim at the release: where the cue ball started and what it is aimed at (the old stroke camera, `&oldcam=1`). */
  let strokeAim: { from: Vec2; to: Vec2 | null } | null = null
  /** The running stroke's camera hold is still to start (when its last ball rests). */
  let holdArmed = false
  const reduced = () => d.reducedMotion?.() ?? false
  /** The computer's turn (match with a computer player only). */
  const aiTurn = interactive && !training && d.ai
    ? new AiTurn({ player: d.ai.player, level: d.ai.level, runner: d.ai.runner, minThink: d.ai.remote ? 0 : MIN_THINK, remote: d.ai.remote ?? false })
    : null
  /** The largest raise the safety net gave a computer stroke (debug; ~0 since ruling R10). */
  let aiRaise = 0
  /** The computer is on turn now: the person's input on the table is locked. */
  const aiOn = (): boolean => aiTurn !== null && aiTurn.owns({ game: shots.game, phase: phase() })
  /** The person's input is locked while the computer is on turn (debug `&ailock=0`: not locked — the e2e counter variant). */
  const locked = (): boolean => (d.aiLock !== false && aiOn()) || (online?.gone ?? false)

  let guide: GuideData | null = null
  const magnet = new MagneticSnap()
  let hazardCache: { key: string; hazards: HazardZone[] } | null = null
  /** The preview as last handed out: the same object while nothing changed (the guides rebuild only for a new one). */
  let shownTraj: { of: TrajectoryData; snapped: boolean; data: TrajectoryData } | null = null
  const PREVIEW_PULL = 0.45 * PULL_MAX
  function previewPull(): number {
    if (gesture !== null && gesture.now > 0) return Math.max(CANCEL_PULL, gesture.now)
    if (keyPulling && aim.state.pull > 0) return Math.max(CANCEL_PULL, aim.state.pull)
    if (d.padPower?.() && aim.padArmed) return aim.padPull
    return aim.state.pull >= CANCEL_PULL ? aim.state.pull : PREVIEW_PULL
  }
  const activeCall = (): number | null => (shots instanceof ShotController ? shots.call : null)
  const activeNomination = (): number | null => (shots instanceof ShotController && needsNomination(shots.game.rules) ? shots.nomination : null)
  const previewPos = (): PreviewPos => ({ game: shots.game, cue: cuePos(), training, call: activeCall(), nominate: activeNomination() })
  const previewShot = () => aimToShot({ ...aim.state, pull: previewPull() })
  function hazardsOf(p: PreviewPos): readonly HazardZone[] {
    const key = positionKey(p)
    if (hazardCache?.key !== key) hazardCache = { key, hazards: computeHazardZones(p.game, table, p.cue, training, p.nominate) }
    return hazardCache.hazards
  }
  /** The magnet's targets for the stroke as it is set now (the wished elevation: each target lifts the cue as it must). */
  const magnetTargets = (p: PreviewPos): readonly SnapTarget[] => {
    const { power, a, b } = previewShot()
    return d.preview?.wantTargets(p, { power, a, b, elev: aim.wished }) ?? []
  }
  /** `hold`: how firmly the magnet keeps a line (1 = its own measure). */
  function turnAim(angle: number, fine: boolean, hold = 1): void {
    if (!d.cheat?.()) {
      magnet.reset()
      aim.turn(angle, fine)
      return
    }
    const p = previewPos()
    const shot = previewShot()
    const seen = d.preview?.want(p, shot, padPercent(previewPull()), true) ?? null
    let from = shot.dir
    let verdict: AimVerdict = d.preview?.exact(p, shot)?.data.verdict ?? 'unknown'
    // the simulation answers a moment late: a pot it found just beside the cue still pulls the cue in
    if (!fine && verdict === 'unknown' && seen?.data.verdict === 'good') {
      const at = Math.atan2(seen.shot.dir.y, seen.shot.dir.x)
      const off = Math.atan2(from.x * seen.shot.dir.y - from.y * seen.shot.dir.x, from.x * seen.shot.dir.x + from.y * seen.shot.dir.y)
      if (Math.abs(off) <= LATE_GRAB && magnet.canGrab(at)) {
        from = seen.shot.dir
        verdict = 'good'
      }
    }
    aim.setDir(magnet.turn(from, angle, fine, magnetTargets(p), hazardsOf(p), verdict, hold))
  }
  /** The stroke's preview: the newest there is for this position (a moment behind while the aim moves). */
  function trajectory(): TrajectoryData | null {
    if (!canAim() || !d.preview) return null
    const p = previewPos()
    const shot = previewShot()
    const cheat = d.cheat?.() === true
    const seen = d.preview.want(p, shot, padPercent(previewPull()), cheat)
    // searched ahead, so the magnet is ready before the player turns (not while the power is being drawn)
    if (cheat && gesture === null && !keyPulling) magnetTargets(p)
    if (!seen) return null
    if (magnet.snapped && gesture === null && !keyPulling && seen.data.verdict !== 'good' && d.preview.exact(p, shot)) magnet.drop()
    const snapped = magnet.snapped
    if (shownTraj?.of !== seen.data || shownTraj.snapped !== snapped) shownTraj = { of: seen.data, snapped, data: { ...seen.data, snapped } }
    return shownTraj.data
  }
  function changed(): void {
    for (const cb of listeners) cb()
  }
  /** After the direction, the spin or the balls changed: the lowest elevation, the guides, the aim camera. */
  function aimChanged(): void {
    const s = aim.state
    const w = shots.game.world
    const p = cuePos()
    const balls = w.balls.map((b) => (b.id === 0 ? { ...b, p: { x: p.x, y: p.y }, z: 0, potted: false } : b))
    const wasBlocked = aim.blocked
    aim.setMin(minElevation({ ...w, balls }, 0, s.dir, undefined, { a: s.a, b: s.b }))
    const c = firstContact({ balls }, table, 0, s.dir, p)
    contact = c
    guide = { from: { x: p.x, y: p.y }, lines: guideLines(p, c, s.dir, 3, table), ghost: c?.kind === 'ball' ? c.ghost : null }
    if (aim.blocked && !wasBlocked && canAim()) d.note('cueBlocked')
    // what the aim camera keeps clear of the HUD: the ghost ball and the object ball (debug &oldaim=1: the old fixed pose)
    rig.aim(p, s.dir, s.elev, d.oldAim ? undefined : c?.kind === 'ball' ? [c.ghost, c.ball] : [])
    changed()
  }
  /** Hands the cue to whoever is on turn now (at rest only: a running stroke keeps its cue). True if it changed hands. */
  function own(): boolean {
    if (!interactive || strike !== null || replay !== null || phase() === 'running') return false
    return people.use(ownerKey(), aim)
  }
  function newAim(): void {
    own()
    magnet.reset()
    aim.setDir(defaultAim(shots.game, cuePos()))
    aim.setPull(0)
    aim.resetPadPull()
    aimChanged()
  }

  const phase = (): Phase => shots.phase as Phase
  /** The cue is up (aim phase, or a nomination still open), no stroke on its way, nothing over the table: drawn for either player. */
  const cueUp = () => interactive && strike === null && replay === null && (phase() === 'aim' || phase() === 'nominate') && !d.lost() && !d.blocked()
  /** The person can aim the cue: it is up and the computer is not on turn. */
  const canAim = () => cueUp() && !locked()
  const placing = () => interactive && strike === null && replay === null && phase() === 'place' && !d.lost() && !d.blocked() && !locked()

  /** The zone of the cue ball in hand. */
  const zone = (): Zone | null => shots.zone
  /**
   * Entering the place phase: the cue ball waits on its suggested spot (Enter or a tap places it). `prefer` = where it
   * was placed before it was picked up again: it waits there, so the keys and a drag go on from it.
   */
  function suggest(prefer: Vec2 | null = null): void {
    const z = zone()
    if (phase() !== 'place' || !z) return
    // the computer's ball in hand: no suggestion for the person, the cue ball appears where the computer places it
    if (aiOn()) {
      preview = null
      return
    }
    const w = shots.game.world
    const p = prefer && placeOk(w, z, prefer) ? prefer : freeSpot(w, z)
    preview = p ? { id: 0, p, ok: true, from: 'place' } : null
  }
  /**
   * The person may pick the placed cue ball up again: ball in hand placed, not struck yet (aim, call or nomination),
   * their turn, nothing over the table and no pull in progress. A placement is final only when the stroke is released.
   */
  const repickable = (): boolean =>
    !d.noRepick &&
    interactive && (d.repickLocked || !locked()) && strike === null && replay === null && shots.placement !== null && (phase() === 'aim' || phase() === 'call' || phase() === 'nominate') && !d.lost() && !d.blocked()
  // (the button's visibility follows `repickable` only: hiding it while a pull is held changed the layout at every pull,
  // and a layout change while the table renders is the 50–85 ms frame of step 5)
  const canRepick = (): boolean => repickable() && gesture === null && !keyPulling
  /** Takes the placed cue ball back into the hand; it waits where it lay (a drag, the keys or Enter put it again). */
  function repick(): boolean {
    if (!canRepick()) return false
    const was = shots.placement
    if (!shots.unplace()) return false
    atRest(snap.t)
    suggest(was)
    newAim()
    return true
  }
  if (interactive) {
    suggest()
    newAim()
  }

  /** The pad's A tapped: strikes with the set power (only once armed at ≥ 3 % via the right stick). */
  function padStrike(): void {
    if (!aim.padArmed) return
    if (aim.blocked) {
      d.note('cueBlocked')
      return
    }
    fire(aim.padPull, aim.padPull)
  }
  /** The pull the cue stands drawn back by: a pull in progress, else the pad's set power once a pad is used. */
  const cueBack = (): number => (gesture === null && !keyPulling && canAim() && d.padPower?.() ? aim.padPull : aim.state.pull)
  function fire(pull: number, shownPull: number): void {
    const shot = aimToShot({ ...aim.state, pull })
    launch(shots.inputFor(shot), shownPull)
  }
  /** Strikes `input` (the person's aim, or the computer's move as it chose it); the cue is drawn from `shownPull`. */
  function launch(input: PlayInput, shownPull: number, byAi = false): void {
    const shot = input.shot
    opponentStroke = byAi
    if (byAi) {
      aim.setDir(shot.dir)
      aim.setSpin(shot.a, shot.b)
      aim.setElev(shot.elev)
      aimChanged()
    }
    strike = { t: 0, from: shownPull, ready: false, hit: false, power: shot.power, place: byAi && online ? input.place : undefined }
    lastPower = shot.power
    strokeAim = { from: strike.place ?? cuePos(), to: contact ? (contact.kind === 'ball' ? contact.ball : contact.ghost) : null }
    aim.setPull(0)
    // the return as it is before the stroke (a SyncRunner moves the game on in place): its playback starts from it
    const before = returnNow()
    const rulesBefore = structuredClone(shots.game.rules)
    const startPos = new Map(shots.game.world.balls.filter((b) => !b.potted).map((b) => [b.id, { x: b.p.x, y: b.p.y }]))
    const cueStart = input.place ?? startPos.get(0) ?? { x: 0, y: 0 }
    const failed = () => {
      // the table refused the computer's stroke: a failure of this position (R9: another seed, the fallback, release)
      if (byAi) aiTurn?.refused()
      strike = null
      atRest(snap.t)
      aimChanged()
      adoptQueued()
    }
    shots.strike(input).then(
      (r) => {
        if (disposed) return
        if (!r.ok) {
          if (r.reason === 'busy') {
            strike = null // a stroke is already on its way: this one is ignored
            aiTurn?.reset()
            adoptQueued()
            return
          }
          console.warn('stroke rejected', r)
          return failed()
        }
        pendingResult = r
        pendingStroke = { input, before: rulesBefore, after: structuredClone(shots.game.rules), events: r.events, foul: r.verdict.foul !== null, cueStart, posOf: (id) => startPos.get(id) ?? null, game: { seed: shots.game.seed, shotNo: shots.game.shotNo } }
        if (shots.playback) strokeReturn.set(shots.playback, before)
        if (strike) strike.ready = true
        if (!byAi) d.ownStroke?.()
        // the stroke camera is chosen once, now that the whole stroke is known (the result comes during the cue's
        // forward stroke): every ball that moves, over all its path. Until now the camera kept its pose
        if (!d.oldCam) {
          const pb = shots.playback
          rig.strokeBox(pb ? strokeBox(pb.snapshots) : null, shot.dir)
        }
      },
      (e) => {
        if (disposed) return
        console.warn('stroke failed', e) // a simulation timeout: start afresh rather than stop the page
        aiTurn?.reset()
        // online the game is the server's: it is asked for, never restarted here
        if (online) online.resync()
        else if (shots instanceof ShotController) shots.reset((shots.game.seed + 1) >>> 0)
        else shots.undo()
        atRest(0)
        strike = null
        suggest()
        newAim()
        adoptQueued()
      },
    )
  }
  const pull = {
    begin(min = CANCEL_PULL): void {
      gesture = new PullGesture(min)
    },
    move(m: number): void {
      if (!gesture) gesture = new PullGesture()
      gesture.move(m)
      aim.setPull(gesture.now)
    },
    /** `atNow`: strike with the current pull, not the deepest (a finger: what it holds is what strikes). */
    release(atNow = false): void {
      const g = gesture
      gesture = null
      const p = g ? (atNow || d.cheat?.() || d.stealth?.() ? g.releaseNow() : g.release()) : null
      if (p === null || !canAim()) {
        aim.setPull(0)
        return
      }
      if (aim.blocked) {
        aim.setPull(0)
        d.note('cueBlocked')
        return
      }
      fire(p, g!.now)
    },
    cancel(): void {
      gesture = null
      keyPulling = false
      aim.setPull(0)
    },
  }

  /** After a shot: the balls rest, the result is told, the camera goes back to the player's choice. */
  function shotDone(): void {
    shots.finish()
    const later = shots instanceof ShotController ? adoptQueue.take(shots.game) : null
    if (later && shots instanceof ShotController && shots.adopt(later, serverPots(later))) aiTurn?.reset()
    reseedPots()
    playClock = null
    rig.stroke(null)
    atRest(playT)
    suggest()
    newAim()
    const r = pendingResult
    pendingResult = null
    const k = pendingStroke
    pendingStroke = null
    if (k) d.stroke?.(k)
    if (r) d.result?.(r)
  }

  // --- the replay of the last stroke -----------------------------------------------------------------------------------
  const last = (): LastShot | null => shots.lastShot
  /** A replay can start: a last stroke, nothing running, nothing over the table. */
  const canReplay = () => interactive && last() !== null && strike === null && replay === null && phase() !== 'running' && !d.lost() && !d.blocked()
  function startReplay(): boolean {
    const l = last()
    if (!l || !canReplay()) return false
    replay = new Replay(l.playback, reduced() ? null : l.slow)
    lastPos.clear()
    rig.unhold()
    snap = replay.snapshot()
    d.setCam('tv')
    changed()
    d.replayed?.()
    return true
  }
  /** The replay is over or skipped: back to the position as it is, the player's camera. */
  function endReplay(): void {
    if (!replay) return
    replay = null
    rig.follow(null)
    atRest(playT)
    d.setCam(d.chosenCam())
    changed()
  }
  if (interactive) {
    // any key or tap skips a running replay (and does nothing else); the replay button toggles it itself
    // a tap that skipped the replay must not also act: its click (a button under the finger — camera, menu) is swallowed
    let swallowClick = 0
    const skip = (e: Event) => {
      if (!replay) return
      if ((e.target as HTMLElement | null)?.closest?.('#replay-btn')) return
      if (e instanceof KeyboardEvent && (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.type === 'pointerdown') swallowClick = performance.now() + 800
      replay.skip()
    }
    window.addEventListener('keydown', skip, { capture: true, signal })
    window.addEventListener('pointerdown', skip, { capture: true, signal })
    window.addEventListener(
      'click',
      (e) => {
        if (performance.now() > swallowClick) return
        swallowClick = 0
        e.preventDefault()
        e.stopImmediatePropagation()
      },
      { capture: true, signal },
    )
    // key R: the replay
    window.addEventListener(
      'keydown',
      (e) => {
        if ((e.key === 'r' || e.key === 'R') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(e.target)) startReplay()
      },
      { signal },
    )
  }

  // --- placing by hand ------------------------------------------------------------------------------------------------
  /** Puts the cue ball in hand at `p` (pointer or keys): previewed while valid, placed on release / Enter. */
  function placeAt(p: Vec2 | null, stage: 'down' | 'move' | 'up' | 'cancel'): void {
    if (stage === 'up' || stage === 'cancel') dragRepick = false
    if (stage === 'cancel') {
      suggest()
      changed()
      return
    }
    const z = zone()
    if (!z) return
    if (p) {
      // while dragging, a refused spot stays red until the pointer reaches a good one
      const ok = placeOk(shots.game.world, z, p)
      if (ok) {
        preview = { id: 0, p, ok: true, from: 'place' }
        refused = null
      } else refused = { p, until: Infinity }
    }
    if (stage === 'up') {
      const at = p && placeOk(shots.game.world, z, p) ? p : null
      if (at && shots.placeCue(at)) {
        preview = null
        refused = null
        atRest(snap.t)
        newAim()
      } else {
        d.note('placeInvalid')
        if (p) refused = { p, until: clock + 1.5 }
      }
    }
    if (preview?.ok) aimChanged()
    else changed()
  }
  /** Training: drags ball `id`; the drop is taken if the spot is free, else the ball stays where it was. */
  function moveAt(id: number, p: Vec2 | null, stage: 'down' | 'move' | 'up' | 'cancel'): void {
    if (!training || !(shots instanceof TrainingController)) return
    if (stage === 'cancel') {
      preview = null
      changed()
      return
    }
    if (p) {
      const ok = placeOk(shots.game.world, 'anywhere', p, id)
      if (ok) {
        preview = { id, p, ok: true, from: 'move' }
        refused = null
      } else refused = { p, until: Infinity }
    }
    if (stage === 'up') {
      const at = preview?.from === 'move' && preview.id === id ? preview.p : null
      const exact = p && placeOk(shots.game.world, 'anywhere', p, id) ? p : at
      preview = null
      if (exact && shots.moveBall(id, exact)) {
        refused = null
        atRest(snap.t)
        newAim()
      } else {
        d.note('moveInvalid')
        if (refused) refused.until = clock + 1.5
      }
    }
    changed()
  }
  const ballAt = (px: { x: number; y: number }): number | null => {
    let best: number | null = null
    let bestD = Infinity
    for (const b of snap.balls) {
      if (b.potted) continue
      const s = ballOnScreen(canvas, camera, table.R, b)
      const dist = Math.hypot(px.x - s.x, px.y - s.y)
      if (dist <= Math.max(22, 1.3 * s.r) && dist < bestD) {
        best = b.id
        bestD = dist
      }
    }
    return best
  }

  // --- 8-ball call and snooker nomination ---------------------------------------------------------------------------
  const order = pocketOrder(shots.game.world)
  function call(pocket: number): void {
    if (locked()) return
    if (shots instanceof ShotController && strike === null && shots.setCall(pocket)) {
      magnet.reset()
      changed()
      aimChanged()
    }
  }
  function nominate(id: number): void {
    if (locked()) return
    if (shots instanceof ShotController && strike === null && shots.setNomination(shots.nomination === id ? null : id)) {
      magnet.reset()
      changed()
    }
  }

  /** A rule decision (the dialog, or the computer's choice). Online an own one is sent; every one is hash-checked. */
  function decideNow(o: Parameters<ShotController['decide']>[0]) {
    if (!(shots instanceof ShotController)) return { ok: false as const, reason: 'noDecision' as const }
    const shotNo = shots.game.shotNo
    const turn = shots.game.rules.turn
    // online an own decision is sent first; with the socket down it is not applied (the dialog stays, the resume state follows)
    if (online && turn === online.seat && phase() === 'decide' && !online.decide(shotNo, o)) return { ok: false as const, reason: 'lost' as const }
    const r = shots.decide(o)
    if (r.ok && online) online.verifyDecision(shotNo, gameHash(shots.game))
    if (r.ok) {
      atRest(snap.t)
      suggest()
      newAim()
    }
    return r
  }

  // --- the computer's turn ------------------------------------------------------------------------------------------
  /** One frame of the computer's turn: its actions go through the same calls a person's input uses. */
  function aiFrame(dt: number): void {
    if (!aiTurn || !(shots instanceof ShotController)) return
    if (own()) aimChanged()
    const s = aim.state
    const rv = remoteView
    const act = aiTurn.update(dt, {
      game: shots.game,
      phase: phase(),
      // the computer waits for the camera's hold after a stroke too (the player sees where the balls stopped)
      blocked: (d.aiBlock !== false && d.blocked()) || d.lost() || replay !== null || strike !== null || rig.holding,
      aim: rv ? { dir: rv.dir, a: rv.a, b: rv.b, elev: rv.elev } : { dir: s.dir, a: s.a, b: s.b, elev: s.elev },
    })
    if (act) applyAi(act, shots)
    // a position the computer gave up (R9) is the person's: the ball-in-hand suggestion comes back
    if (!aiOn() && phase() === 'place' && preview === null && strike === null && replay === null) suggest()
  }
  function applyAi(act: AiAction, c: ShotController): void {
    switch (act.kind) {
      case 'place':
        if (c.placeCue(act.at)) {
          preview = null
          refused = null
          atRest(snap.t)
          newAim()
        } else {
          console.warn('the computer placed on a refused spot', act.at)
          aiTurn!.refused()
        }
        return
      case 'call':
        if (c.setCall(act.pocket)) {
          changed()
          aimChanged()
        } else {
          console.warn('the computer\'s call was refused', act.pocket)
          aiTurn!.refused()
        }
        return
      case 'nominate':
        if (c.setNomination(act.id)) changed()
        else {
          console.warn('the computer\'s nomination was refused', act.id)
          aiTurn!.refused()
        }
        return
      case 'aim':
        aim.setDir(act.dir)
        aim.setSpin(act.a, act.b)
        aim.setElev(act.elev)
        aimChanged()
        aim.setPull(act.pull)
        return
      case 'strike': {
        // online the opponent's stroke is the server's, exactly (the runner plays the server's input in any case)
        if (aiTurn!.remote) {
          launch(act.input, aim.state.pull, true)
          return
        }
        // the stroke is the cue as shown: its elevation is never below the lowest one that clears the rails and balls
        // (a lower one would be blocked for a person too), its spin clamped onto the disc like a person's. Since ruling
        // R10 the computer already plans with that elevation, so this is a safety net: a raise is reported
        const s = aim.state
        const raise = s.elev - act.input.shot.elev
        if (raise > aiRaise) aiRaise = raise
        if (raise > RAISE_TOL) console.warn(`the computer's stroke had to be raised by ${raise} (it planned with a lower elevation)`)
        launch({ ...act.input, shot: { ...act.input.shot, a: s.a, b: s.b, elev: s.elev } }, s.pull, true)
        return
      }
      case 'decide': {
        const r = decideNow(act.option)
        if (!r.ok) {
          console.warn('the computer\'s decision was refused', r)
          aiTurn!.refused()
        }
        return
      }
    }
  }

  const cueOnScreen = () => ballOnScreen(canvas, camera, table.R, cuePos())
  function view(back: number): CueView {
    const p = cuePos()
    const s = aim.state
    return { ball: p, z: 0, dir: s.dir, elev: s.elev, a: s.a, b: s.b, back }
  }
  /** Online opponent's live smoothed cue/aim state while it is their turn (never includes cheat trajectories). */
  let remoteView: { dir: Vec2; back: number; a: number; b: number; elev: number } | null = null
  let remoteGuide: GuideData | null = null
  let remoteGuideKey = ''
  let liveSentAt = -1
  let liveLastKey = ''
  let liveLastPhase = ''

  function syncLive(dt: number): void {
    if (!online || !interactive) return
    const atRestPhase = !strike && !replay && phase() !== 'running'
    // 1. Broadcast our own live aim/place/call pose (max ~30 Hz, deduplicated, immediate on phase/call switch, never sends cheat trajectory)
    if (online.status === 'open' && !locked() && atRestPhase) {
      remoteView = null
      remoteGuide = null
      remoteGuideKey = ''
      const ph = phase()
      if (ph === 'aim' || ph === 'nominate' || ph === 'place' || ph === 'call') {
        const s = aim.state
        const { x, y } = cuePos()
        const place = { x, y }
        const placeKey = `${x.toFixed(3)},${y.toFixed(3)}`
        const callVal = shots instanceof ShotController ? shots.call : null
        let pose: LivePose
        let key: string
        if (ph === 'place') {
          pose = { phase: 'place', place }
          key = `p|${placeKey}`
        } else if (ph === 'call') {
          pose = { phase: 'call', call: callVal, place }
          key = `c|${callVal ?? ''}|${placeKey}`
        } else {
          const bk = cueBack()
          pose = {
            phase: 'aim',
            dir: { x: s.dir.x, y: s.dir.y },
            back: bk,
            place,
            a: s.a,
            b: s.b,
            elev: s.elev,
            call: callVal,
          }
          key = `a|${s.dir.x.toFixed(4)},${s.dir.y.toFixed(4)}|${bk.toFixed(3)}|${s.a.toFixed(2)},${s.b.toFixed(2)}|${s.elev.toFixed(3)}|${callVal ?? ''}|${placeKey}`
        }
        const phaseSwitched = ph !== liveLastPhase
        if (key !== liveLastKey && (phaseSwitched || liveSentAt < 0 || clock - liveSentAt >= 0.033)) {
          liveLastKey = key
          liveLastPhase = ph
          liveSentAt = clock
          online.sendLive(pose)
        }
      }
      return
    }
    liveLastKey = ''
    liveLastPhase = ''

    // 2. Smoothly render the opponent's live pose on their turn
    const rl = online.status === 'open' && aiOn() && atRestPhase ? online.opponentLive : null
    if (!rl || rl.phase !== 'aim' || !rl.dir) {
      remoteView = null
      remoteGuide = null
      remoteGuideKey = ''
      return
    }
    const dl = Math.hypot(rl.dir.x, rl.dir.y)
    if (dl < 1e-6) return
    const tx = rl.dir.x / dl
    const ty = rl.dir.y / dl
    const tBack = rl.back ?? 0
    const tA = rl.a ?? 0
    const tB = rl.b ?? 0
    const tElev = rl.elev ?? 0
    if (!remoteView) {
      remoteView = { dir: { x: tx, y: ty }, back: tBack, a: tA, b: tB, elev: tElev }
    } else {
      const k = 1 - Math.exp(-Math.max(0, dt) * 24)
      const nx = remoteView.dir.x + (tx - remoteView.dir.x) * k
      const ny = remoteView.dir.y + (ty - remoteView.dir.y) * k
      const nl = Math.hypot(nx, ny) || 1
      remoteView.dir = { x: nx / nl, y: ny / nl }
      remoteView.back += (tBack - remoteView.back) * k
      remoteView.a += (tA - remoteView.a) * k
      remoteView.b += (tB - remoteView.b) * k
      remoteView.elev += (tElev - remoteView.elev) * k
    }
    const p = rl.place ?? cuePos()
    const gKey = `${shots.game.shotNo}|${p.x.toFixed(4)},${p.y.toFixed(4)}|${remoteView.dir.x.toFixed(4)},${remoteView.dir.y.toFixed(4)}|${remoteView.elev.toFixed(3)}`
    if (gKey !== remoteGuideKey) {
      remoteGuideKey = gKey
      const w = shots.game.world
      const balls = w.balls.map((b) => (b.id === 0 ? { ...b, p: { x: p.x, y: p.y }, z: 0, potted: false } : b))
      const c = firstContact({ balls }, table, 0, remoteView.dir, p)
      remoteGuide = { from: { x: p.x, y: p.y }, lines: guideLines(p, c, remoteView.dir, 3, table), ghost: c?.kind === 'ball' ? c.ghost : null }
      rig.aim(p, remoteView.dir, remoteView.elev, d.oldAim ? undefined : c?.kind === 'ball' ? [c.ghost, c.ball] : [])
    }
  }

  function cueView(): CueView | null {
    if (!interactive) return null
    if (strike) {
      const k = Math.min(1, strike.t / STRIKE_TIME)
      const cue = view((REST_GAP + strike.from) * (1 - k * k))
      return strike.place ? { ...cue, ball: strike.place } : cue
    }
    if (online && aiOn() && !replay && phase() !== 'running' && remoteView) {
      return { ball: online.opponentLive?.place ?? cuePos(), z: 0, dir: remoteView.dir, elev: remoteView.elev, a: remoteView.a, b: remoteView.b, back: REST_GAP + remoteView.back }
    }
    return cueUp() ? view(REST_GAP + cueBack()) : null
  }
  /** `at` = where the pointer went down (default: the cue ball), `touch` = a finger (default: as the device is). */
  function pullAxis(at?: { x: number; y: number }, touch = window.matchMedia('(pointer: coarse)').matches): { back: { x: number; y: number }; pxPerM: number } {
    const p = cuePos()
    const c = toThree(p, 0, table.R)
    const { toButt } = cueAxis(view(0), table.R)
    const a = toScreen(canvas, camera, c)
    const b = toScreen(canvas, camera, c.clone().addScaledVector(toButt, 0.1))
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const reach = (PULL_REACH * Math.min(window.innerWidth, window.innerHeight)) / PULL_MAX
    const back = len < 1 ? { x: 0, y: 1 } : { x: (b.x - a.x) / len, y: (b.y - a.y) / len }
    const pxPerM = len < 1 ? reach : Math.min(len / 0.1, reach)
    if (!touch) return { back, pxPerM }
    const from = at ?? a
    const edge = (p0: number, v: number, size: number) => (Math.abs(v) < 1e-3 ? Infinity : ((v > 0 ? size - EDGE_PX : EDGE_PX) - p0) / v)
    return { back, pxPerM: touchPull(pxPerM, Math.min(edge(from.x, back.x, window.innerWidth), edge(from.y, back.y, window.innerHeight))) }
  }

  let keys: KeyInput | null = null
  if (interactive) {
    pointer = bindPointer(
      {
        canvas,
        canAim,
        keysBusy: () => keyPulling,
        beginPull: (pxPerM) => pull.begin(tapGuard(pxPerM)),
        aimCam: () => rig.mode === 'aim',
        cueBall: cueOnScreen,
        cueOnScreen: () => {
          const v = cueView()
          if (!v) return null
          const { tip, toButt } = cueAxis(v, table.R)
          return { a: toScreen(canvas, camera, tip), b: toScreen(canvas, camera, tip.clone().addScaledVector(toButt, 1.1)), r: 6 }
        },
        pullAxis,
        cloth: (e) => clothPoint(canvas, camera, table.R, e),
        cueSim: cuePos,
        turn(angle, fine, touch) {
          turnAim(angle, fine, touch ? TOUCH_HOLD : MOUSE_HOLD)
          aimChanged()
        },
        pull: (m) => pull.move(m),
        release: (atNow) => pull.release(atNow === true),
        cancel: () => pull.cancel(),
        placing,
        place: placeAt,
        canRepick,
        repick: () => {
          // a cue ball picked up by a drag stays in the camera it was picked up in until it is let go
          const ok = repick()
          if (ok) dragRepick = true
          return ok
        },
        canMove: () => training && strike === null && phase() !== 'running' && !d.lost() && !d.blocked(),
        ballAt,
        moveBall: moveAt,
      },
      signal,
    )
    keys = new KeyInput(window, signal)
    // ball in hand by keys (arrows move, Enter / Space places) and the call by keys 1–6
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || editable(e.target) || d.blocked() || d.lost() || strike || replay) return
        if (placing() && preview) {
          const step = e.shiftKey ? PLACE_FINE : PLACE_STEP
          const m: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
          const v = m[e.key]
          if (v) {
            placeBy(v[0], v[1])
            e.preventDefault()
          } else if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement | null)?.tagName !== 'BUTTON') {
            placeHere()
            e.preventDefault()
          }
          return
        }
        // key M picks the placed cue ball up again (the arrows then move it, Enter puts it)
        if ((e.key === 'm' || e.key === 'M') && !e.repeat && canRepick()) {
          repick()
          e.preventDefault()
          return
        }
        // snooker: 2–7 nominate the colour of that value (1: a red on a free ball)
        if (!e.repeat && shots instanceof ShotController && needsNomination(shots.game.rules) && phase() !== 'running') {
          const id = nominationForKey(e.key, shots.nominatable)
          if (id !== null) {
            nominate(id)
            e.preventDefault()
            return
          }
        }
        if (/^[1-6]$/.test(e.key) && shots instanceof ShotController && needsCall(shots.game) && !e.repeat) {
          const pocket = order[Number(e.key) - 1]
          if (pocket !== undefined) call(pocket)
          e.preventDefault()
        }
      },
      { signal },
    )
  }

  /** Ball in hand: may the keys / a pad move or place it now. */
  const keyPlacing = (): boolean => !d.blocked() && !d.lost() && !strike && !replay && placing() && preview !== null
  /**
   * Moves the waiting cue ball by (dx, dy) m (arrow keys, the pad); a spot the zone refuses shows the red ring and the
   * ball stays. A move along both axes that is refused tries each axis alone (the pad's stick slides along the line).
   */
  function placeBy(dx: number, dy: number): void {
    if (!keyPlacing() || !preview) return
    const z = zone()!
    const w = shots.game.world
    const tries = dx && dy ? [{ x: dx, y: dy }, { x: dx, y: 0 }, { x: 0, y: dy }] : [{ x: dx, y: dy }]
    for (const v of tries) {
      const p = { x: preview.p.x + v.x, y: preview.p.y + v.y }
      if (placeOk(w, z, p)) {
        preview = { ...preview, p }
        aimChanged()
        return
      }
    }
    refused = { p: { x: preview.p.x + dx, y: preview.p.y + dy }, until: clock + 0.6 }
    aimChanged()
  }
  /** Places the cue ball where it waits (Enter / Space, the pad's A). */
  function placeHere(): void {
    if (!keyPlacing() || !preview) return
    placeAt(preview.p, 'up')
    needFresh = true // Space / A held on: not the start of a pull
  }

  function controls(dt: number): void {
    if (!keys) return
    if (d.blocked()) keys.clear()
    const it: Intents = mergeIntents(keys.intents(), d.padIntents ? d.padIntents() : pollGamepads().intents)
    // key 0 / the right stick pressed: once per press (a held key resets once)
    const resetNow = it.reset && !resetHeld
    resetHeld = it.reset
    // + / − and the D-pad zoom the camera on now, in every phase (one doubling per 0.8 s held)
    if (it.zoom && !rig.opponentOverview && !d.blocked() && !d.lost()) rig.zoomBy(Math.pow(2, (it.zoom * dt) / ZOOM_DOUBLING))
    if (!canAim() || pointer?.active()) {
      if (it.pull) needFresh = true
      if (keyPulling) pull.cancel()
      keyPulling = false
      return
    }
    if (!it.pull) needFresh = false
    const s = aim.state
    let moved = false
    if (resetNow) {
      aim.reset()
      moved = true
    }
    if (it.turn) {
      turnAim(it.turn * TURN_RATE * dt, it.fine)
      moved = true
    }
    const fineK = it.fine ? 0.1 : 1
    if (it.spinX || it.spinY) {
      aim.setSpin(s.a + it.spinX * SPIN_RATE * fineK * dt, s.b + it.spinY * SPIN_RATE * fineK * dt)
      moved = true
    }
    if (it.elev) {
      // ↑/↓ change the wish: from a cue lifted at the rail they step from what was asked for, not from the lift
      const from = d.elevFromShown ? s.elev : aim.wished
      aim.setElev(Math.min(ELEV_MAX, Math.max(0, from + it.elev * ELEV_RATE * fineK * dt)))
      moved = true
    }
    if (moved) aimChanged()
    // the pad's power: the stick at a rate, the D-pad in steps; an A tap strikes with it (not while another pull runs)
    if (it.power || it.powerStep) aim.setPadPull(padPullNext(aim.padPull, it.power, it.powerStep, it.fine, dt))
    if (it.strike && gesture === null && !keyPulling) {
      padStrike()
      return
    }
    if (it.pull && !needFresh) {
      if (!keyPulling) {
        keyPulling = true
        pull.begin()
      }
      pull.move(s.pull + (PULL_MAX / KEY_PULL_TIME) * fineK * dt)
    } else if (keyPulling) {
      keyPulling = false
      pull.release()
    }
  }

  const lastPos = new Map<number, Vec2>()
  let lastPosT = 0
  /** The fastest ball's speed (sim, m/s) between the last two `action` calls (the tv lean eases out under 0.3 m/s). */
  let fastest = 0
  function action(): Vector3 | null {
    let n = 0
    const c = new Vector3()
    const dt = snap.t - lastPosT
    fastest = 0
    for (const b of snap.balls) {
      const p = lastPos.get(b.id)
      const dist = p ? Math.hypot(b.x - p.x, b.y - p.y) : 0
      if (!b.potted && p && dist > 1e-5) {
        c.add(toThree(b, 0, table.R))
        n++
        if (dt > 0) fastest = Math.max(fastest, dist / dt)
      }
      lastPos.set(b.id, { x: b.x, y: b.y })
    }
    lastPosT = snap.t
    return n ? c.divideScalar(n) : null
  }

  /** Online: the server's state is parked and adopted at the next moment of rest (now, if the table rests). */
  function adoptServer(g: Game): void {
    adoptQueue.offer(g)
    adoptQueued()
  }
  /** Adopts a parked server state if the table rests (no stroke on its way or playing) and it should replace the game. */
  function adoptQueued(): void {
    if (!(shots instanceof ShotController) || !adoptQueue.pending) return
    if (strike || shots.phase === 'running') return
    const g = adoptQueue.take(shots.game)
    if (!g || !shots.adopt(g, serverPots(g))) return
    aiTurn?.reset()
    preview = null
    refused = null
    atRest(snap.t)
    suggest()
    newAim()
  }
  /**
   * The server's pots list for the position the table rests on replaces the page's log (the server's truth, also after
   * a stroke whose local picture differed). Not while a stroke runs: its log entry is the next position's.
   */
  function reseedPots(): void {
    if (!(shots instanceof ShotController) || strike || shots.phase === 'running') return
    const pots = serverPots(shots.game)
    if (pots) shots.pots.seed(pots)
  }
  const offOnline = online?.on((e) => {
    if (disposed || e.t === 'live') return
    if (e.t === 'state') adoptServer(structuredClone(e.game))
    else changed()
    reseedPots()
  })

  /** The picture now: the playback or the rest, with a ball being put by hand shown where it would go. */
  function shown(): Snapshot {
    const remotePlace = online?.status === 'open' && aiOn() && !replay && phase() !== 'running'
      ? online.opponentLive?.place
      : undefined
    const p = strike ? strike.place : remotePlace
    if (p) {
      return { t: snap.t, balls: snap.balls.map((b) => (b.id === 0 ? { ...b, x: p.x, y: p.y, z: 0, potted: false, out: false } : b)) }
    }
    // a replay shows the stroke as it was: a ball-in-hand suggestion would freeze the cue ball over its scratch
    if (!preview?.ok || (replay && !d.replayPreview)) return snap
    const { id, p: at } = preview
    return { t: snap.t, balls: snap.balls.map((b) => (b.id === id ? { ...b, x: at.x, y: at.y, z: 0, potted: false, out: false } : b)) }
  }

  return {
    /** Updates live worn-table physics when switching location mid-game offline, invalidating cached trajectory. */
    setWorn(next: boolean): void {
      shots.setWorn(next)
      changed()
    },
    /** The game is played (false: the demo loop). */
    interactive,
    mode: d.mode,
    kind: d.kind,
    shots,
    aim,
    get snap(): Snapshot {
      return shown()
    },
    get strikes(): number {
      return strikes
    },
    get playT(): number {
      return playT
    },
    get striking(): boolean {
      return strike !== null
    },
    /** A pull is in progress (pointer, Space or gamepad held). */
    get pulling(): boolean {
      return gesture !== null || keyPulling
    },
    phase: (): Phase | null => (interactive ? phase() : null),
    playing: () => demoPlayback !== null || replay !== null || (shots.playback !== null && strike === null),
    /**
     * Pool: the balls lying in the ball return for the picture now (`BallSet.setReturn`): during a stroke's playback
     * or its replay the list before that stroke (its pots come in as they fall), else the position's list.
     */
    returnList(): readonly number[] {
      if (replay) return strokeReturn.get(replay.playback) ?? returnNow()
      if (shots.playback) return strokeReturn.get(shots.playback) ?? returnNow()
      return returnNow()
    },
    /** The last stroke is being replayed (sound: no stroke or cue, balls yes). */
    get replaying(): boolean {
      return replay !== null
    },
    /** The last stroke's playback and power (debug: the offline break render), null before the first stroke. */
    lastStroke: (): { playback: Playback; power: number } | null => {
      const l = interactive ? last() : null
      return l ? { playback: l.playback, power: lastPower } : null
    },
    /** Slow motion is on now (live playback or replay). */
    get slow(): boolean {
      if (replay) return replay.slow
      return playClock !== null && shots.playback !== null && strike === null && playClock.slow(playT)
    },
    canReplay,
    /** Starts the replay, or skips it while it runs (the button and key R). */
    toggleReplay(): void {
      if (replay) replay.skip()
      else startReplay()
    },
    canAim,
    placing,
    /**
     * A drag that picked the placed cue ball up again is on: the camera and its framing stay as they are until it is let
     * go (the place view would move the table under the finger).
     */
    holdView: () => dragRepick,
    watchingOpponent: () => !d.oldCam && !replay && (aiOn() || (opponentStroke && (strike !== null || shots.playback !== null))),
    /** The computer is on turn (the person's input on the table is locked; the flow opens no dialog for it). */
    aiOwns: aiOn,
    /** The computer waits for its search („Computer denkt …“ on the prompt line). */
    get aiThinking(): boolean {
      return aiTurn?.thinking ?? false
    },
    /** Online: the opponent's move is awaited from the server (not „Computer denkt …“). */
    get opponentThinking(): boolean {
      return aiTurn?.opponentThinking ?? false
    },
    /** Online: the room; null otherwise. */
    online,
    /** Debug: the computer player, its level and whether it thinks now; null without one (and online: the opponent is no computer). */
    aiState: () => (aiTurn && !aiTurn.remote ? { thinking: aiTurn.thinking, thinkT: aiTurn.thinkTime, level: aiTurn.level, player: aiTurn.player, active: aiOn(), raise: aiRaise } : null),
    guide: (): GuideData | null => {
      if (canAim()) return guide
      if (strike) return opponentStroke ? guide : null
      if (online) return remoteGuide
      return aiOn() && cueUp() && aim.state.pull > 0 ? guide : null
    },
    trajectory,
    /** Current cue ball position on the cloth (for room-occluder sightline checks even while spectating). */
    cueBallPos(): Vec2 | null {
      const b = shown().balls.find((x) => x.id === 0)
      return b && !b.potted && !b.out ? { x: b.x, y: b.y } : null
    },
    /** The ring on the cloth while placing / moving by hand (the zone outline too), null otherwise. */
    marker(): { p: Vec2; state: MarkState; zone: Zone | null } | null {
      if (!interactive || strike || replay || d.blocked()) return null
      const z = phase() === 'place' ? zone() : null
      if (online && aiOn() && phase() !== 'running' && online.opponentLive?.phase === 'place' && online.opponentLive.place) {
        return { p: online.opponentLive.place, state: 'ok', zone: z }
      }
      if (refused && refused.until > clock) return { p: refused.p, state: 'bad', zone: z }
      if (preview) return { p: preview.p, state: preview.from === 'place' && phase() === 'place' ? 'hint' : 'ok', zone: z }
      return null
    },
    /** Pocket order on screen (numbers 1–6) and the call / nomination for the UI. */
    callOrder: order,
    call,
    nominate,
    rules() {
      if (!(shots instanceof ShotController) || !interactive) return null
      const g = shots.game
      return {
        callDue: needsCall(g) && strike === null && phase() !== 'running',
        call: shots.call,
        nominateDue: needsNomination(g.rules) && strike === null && phase() !== 'running',
        nominatable: shots.nominatable,
        nomination: shots.nomination,
        freeBall: g.rules.kind === 'snooker' && g.rules.freeBall,
        zone: zone(),
      }
    },
    /** Ball in hand: moves the waiting cue ball (the pad's stick and D-pad; the arrow keys go the same way). */
    placeBy,
    /** Ball in hand: places it where it waits (the pad's A, as Enter). */
    placeHere,
    /** Drops a pull drawn by the keys or a pad without a stroke (the pad that drew it left). */
    cancelPull(): void {
      if (keyPulling) pull.cancel()
      keyPulling = false
      needFresh = true
    },
    /** Lets go of everything being dragged or pulled: nothing is struck or placed (the film of the pint begins). */
    letGo(): void {
      pointer?.drop()
      if (keyPulling) pull.cancel()
      keyPulling = false
      needFresh = true
      keys?.clear()
    },
    /** Takes a placed cue ball back into the hand (to place it anew). */
    replace(): void {
      repick()
    },
    canReplace: repickable,
    /** The 8-ball call is open (the camera shows the top view, the pockets carry hotspots). */
    calling: () => interactive && strike === null && phase() === 'call' && !d.lost() && !d.blocked() && !locked(),
    /** A call was made and can be taken back ("call again"). */
    canRecall: () => interactive && !locked() && strike === null && shots instanceof ShotController && shots.call !== null && needsCall(shots.game) && !d.blocked(),
    recall(): void {
      if (strike || locked() || !(shots instanceof ShotController) || !shots.setCall(null)) return
      changed()
    },
    /** The called pocket's centre (for the marker on the table), or null. */
    calledPocket: (): Vec2 | null => {
      if (online && aiOn() && online.opponentLive?.call !== undefined && online.opponentLive.call !== null) {
        return table.pockets[online.opponentLive.call]?.c ?? null
      }
      return shots instanceof ShotController && shots.call !== null && needsCall(shots.game) ? table.pockets[shots.call]!.c : null
    },
    /** A rule decision taken (match). */
    decide: decideNow,
    /** The game was changed from outside (debug hooks): the picture, the suggestion and the aim anew. */
    refresh(): void {
      if (shots instanceof ShotController) shots.invalidate()
      preview = null
      atRest(snap.t)
      suggest()
      newAim()
    },
    undoable: (): number => (shots instanceof TrainingController ? shots.undoable : 0),
    undo(): boolean {
      if (!(shots instanceof TrainingController) || strike || !shots.undo()) return false
      atRest(0)
      suggest()
      newAim()
      return true
    },
    rerack(): void {
      if (!(shots instanceof TrainingController) || strike) return
      shots.rerack()
      atRest(0)
      newAim()
    },
    cueOnScreen,
    cueView,
    pullAxis,
    action,
    /** The fastest ball's speed (m/s) as of the last `action` call. */
    get fastest(): number {
      return fastest
    },
    /** The camera holds after a stroke (the place / call view waits for it). */
    camHeld: (): boolean => rig.holding,
    setSpin(a: number, b: number): void {
      if (!interactive || locked()) return
      aim.setSpin(a, b)
      aimChanged()
    },
    setElev(e: number): void {
      if (!interactive || locked()) return
      aim.setElev(e)
      aimChanged()
    },
    /**
     * Spin to the centre, the elevation back to the default (the ↺ button); only the person on turn's own values. Like
     * key 0 and the gamepad: only while aiming (`canAim`) — the panel and its button are hidden (`off`) otherwise.
     */
    resetSpin(): void {
      if (!interactive || !canAim()) return
      aim.reset()
      aimChanged()
    },
    /** Exports the current local game position & aim for sessionStorage reload persistence. */
    exportState(): { game: Game; pots?: readonly PotEntry[]; trainPots?: readonly PotEntry[]; aim: { dir: Vec2; a: number; b: number; elev: number } } {
      const s = aim.state
      return {
        game: structuredClone(shots.game),
        ...(shots instanceof ShotController
          ? { pots: shots.pots.strokes.map((st, idx) => ({ shotNo: idx + 1, shooter: st.shooter, ids: [...st.ids], foul: st.foul })) }
          : { trainPots: shots.pots.map((st, idx) => ({ shotNo: idx + 1, shooter: st.shooter, ids: [...st.ids], foul: st.foul })) }),
        aim: { dir: { ...s.dir }, a: s.a, b: s.b, elev: aim.wished },
      }
    },
    /** Restores a previously exported local game position & aim (after a page refresh). */
    restoreState(
      game: Game,
      pots?: readonly PotEntry[],
      trainPots?: readonly PotEntry[],
      aimSaved?: { dir: Vec2; a: number; b: number; elev: number },
    ): void {
      if (shots instanceof ShotController) shots.adopt(structuredClone(game), pots)
      else shots.adopt(structuredClone(game), trainPots)
      atRest(0)
      suggest()
      own()
      magnet.reset()
      if (aimSaved) {
        aim.setDir(aimSaved.dir)
        aim.setSpin(aimSaved.a, aimSaved.b)
        aim.setElev(aimSaved.elev)
      } else {
        aim.setDir(defaultAim(shots.game, cuePos()))
      }
      aim.setPull(0)
      aim.resetPadPull()
      aimChanged()
    },
    /** Debug (`__billard.aim`): place the cue ball for ball in hand, set direction / pull / spin / elevation. */
    debugAim(p: { place?: Vec2 | 'auto'; dir?: Vec2; pull?: number; a?: number; b?: number; elev?: number }): boolean {
      // without a placement while ball in hand is due: the suggested spot (the debug views and checks aim from there)
      if (p.place === 'auto' || (p.place === undefined && phase() === 'place')) {
        const z = zone()
        const at = z ? freeSpot(shots.game.world, z) : null
        if (at && !shots.placeCue(at)) return false
      } else if (p.place) {
        // the debug views put the cue ball anywhere free (not only where the rules' zone allows)
        if (!shots.placeCue(p.place)) {
          if (shots instanceof TrainingController) {
            if (!shots.moveBall(0, p.place)) return false
          } else return false
        }
      }
      preview = null
      atRest(snap.t)
      if (p.dir) aim.setDir(p.dir)
      if (p.a !== undefined || p.b !== undefined) aim.setSpin(p.a ?? aim.state.a, p.b ?? aim.state.b)
      if (p.elev !== undefined) aim.setElev(p.elev)
      aimChanged()
      if (p.pull !== undefined) aim.setPull(p.pull)
      return true
    },
    /** Debug (`__billard.shoot`): strikes with the aim now and a pull of `pull` m (as a released pull-back would). */
    debugShoot(pullM: number): boolean {
      if (!canAim() || aim.blocked) return false
      fire(pullM, pullM)
      return true
    },
    /** Debug (`__billard.move`, training): puts ball `id` at `p` (as a drag would). */
    debugMove(id: number, p: Vec2): boolean {
      if (!(shots instanceof TrainingController) || strike || !shots.moveBall(id, p)) return false
      atRest(snap.t)
      aimChanged()
      return true
    },
    /** Debug: a placement gesture at `p` (as the pointer would: 'move' previews, 'up' places or refuses). */
    debugPlace(p: Vec2, stage: 'down' | 'move' | 'up'): void {
      placeAt(p, stage)
    },
    onChange(cb: () => void): void {
      listeners.add(cb)
    },
    spinMax: SPIN_MAX,
    read: () => ({ a: aim.state.a, b: aim.state.b, elev: aim.state.elev, wish: aim.wished, min: aim.min, power: d.padPower?.() ? padPercent(aim.padPull) : null }),
    debugState: () => (interactive ? { ...aim.state, min: aim.min, wish: aim.wished, owner: people.owner, padPull: aim.padPull, ...pullAxis(), cueVisible: cueView() !== null, striking: strike !== null } : null),
    /**
     * Moves the playback on by `dt` (capped frame step). Returns the step the balls moved by (0 while frozen) and
     * whether a playback ran this frame.
     */
    advance(dt: number): { step: number; played: boolean } {
      clock += dt
      if (own()) aimChanged()
      controls(dt)
      aiFrame(dt)
      syncLive(dt)
      if (replay) {
        const t0 = replay.t
        snap = replay.advance(dt)
        const step = replay.t - t0
        sound(replay.playback, replay.t, snap, step, dt)
        if (replay.done) endReplay()
        return { step, played: true }
      }
      if (strike) {
        strike.t += dt
        if (strike.t < STRIKE_TIME || !strike.ready) return { step: dt, played: false }
        if (!strike.hit) {
          strike.hit = true
          d.sound?.strike(strike.power)
        }
        strike = null
        playT = 0
        lastPosT = 0 // the playback clock starts again: the tv lean's speed is measured from here
        strikes++
        // the camera the player chose stays: the aim camera frames the stroke (set when its result came), tv follows
        // the balls, top stays; it holds once the balls rest. Slow motion round the stroke's close moment (none with
        // reduced motion). Debug &oldcam=1: the old stroke pose (cue start and first object ball, set only now)
        if (d.oldCam && strokeAim) rig.stroke(strokeAim.from, strokeAim.to)
        holdArmed = !d.oldCam
        playClock = new PlayClock(shots.lastShot?.slow ?? null, reduced())
        changed()
      }
      const pb = demoPlayback ?? shots.playback
      if (!pb) return { step: dt, played: false }
      const next = interactive && playClock ? playClock.advance(playT, dt) : playT + dt
      const step = d.freezeAt !== null ? Math.max(0, Math.min(next, d.freezeAt) - playT) : next - playT
      playT += step
      if (!interactive && playT > pb.duration + PAUSE) playT = 0
      snap = interactive ? shots.snapshot(playT) : pb.sample(playT)
      sound(pb, playT, snap, step, dt)
      // the last ball rests: the camera holds still a moment before it returns (and before the next turn starts)
      if (holdArmed && playT >= pb.duration) {
        holdArmed = false
        rig.hold(CAM_HOLD)
      }
      if (interactive && shots.ended(playT)) shotDone()
      return { step, played: true }
    },
    /** Unbinds every input listener of this session (a new game, another table). */
    dispose(): void {
      disposed = true
      abort.abort()
      listeners.clear()
      // the rig is shared with the next session: a stroke or replay cut short (new game, main menu) must not leave its
      // raised stroke pose or a lean towards balls of this game behind (debug `&keepstroke=1`: the e2e check's broken variant)
      if (!d.keepStroke) {
        rig.stroke(null)
        rig.follow(null)
      }
      replay = null
      holdArmed = false
      rig.unhold()
      aiTurn?.reset()
      offOnline?.()
    },
  }
}

export type Session = ReturnType<typeof createSession>
