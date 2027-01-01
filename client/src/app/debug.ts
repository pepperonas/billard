import type { PintView } from '../render/pint.ts'
import { FULL } from '../render/pint-world.ts'
import type { AiLevel } from '../../../shared/ai/index.ts'
import { texturesOf } from '../render/dispose.ts'
import { Vector3, type Object3D, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import type { Snapshot } from '../playback.ts'
import { tableCorners, type CameraRig, type CamMode } from '../render/camera.ts'
import type { LevelSwap } from '../render/levels.ts'
import type { Post } from '../render/post.ts'
import type { Quality } from '../render/quality.ts'
import { fromThree, toThree } from '../render/coords.ts'
import { ballOnScreen, toScreen } from '../render/picking.ts'
import { tableStats } from '../render/table.ts'
import { troughFor } from '../render/ball-return.ts'
import type { Stage } from './stage.ts'

/**
 * The debug hooks for the screenshot, perf and e2e scripts, only with `?debug=1` (every script passes it):
 * `__scene` (+ `&hide=name,name` hides objects by name, `&msaa=` overrides the sample count), `__table` (textures
 * loaded, table statistics), `__balls` (playback time, frozen, ball build/paint), `__quality` (level, passes,
 * swaps, memory) and `__billard` (game state incl. `settledMode`, table corners on screen, camera mode).
 * `&camshift=<mode>:<metres>` moves that mode's target pose sideways (camera and look point along the table's long
 * axis), so the e2e counter run can prove the corner check sees a wrong pose.
 */
export interface DebugDeps {
  params: URLSearchParams
  scene: Scene
  renderer: WebGLRenderer
  camera: PerspectiveCamera
  canvas: HTMLCanvasElement
  table: () => Table
  kind: () => string
  post: Post
  levels: () => LevelSwap<Stage>
  /** The level automatic quality steps up to at most on this device. */
  ceiling: () => Quality
  stage: () => Stage
  shots: () => number
  playing: () => boolean
  session: () => { debugShoot(pull: number): boolean; toggleReplay(): void; debugMove(id: number, p: { x: number; y: number }): boolean; marker(): unknown }
  /** Replay, slow motion, the zoom of the camera on now (step 5 / task 6). */
  /** The shot of the pint's film on screen now, null without one. */
  film?: () => string | null
  play: () => { stroking: boolean; replaying: boolean; slow: boolean; canReplay: boolean; zoom: number; playT: number; warmed: boolean; sharp: boolean; hint: { strokes: number; coarse: boolean; on: boolean; repick: { seen: number; on: boolean } } }
  frames: () => number
  lost: () => boolean
  settled: () => boolean
  cue: () => { x: number; y: number; r: number } | null
  /** The aim state with the pull axis on screen (`back`, `pxPerM`), null in the demo. */
  aim: () => unknown
  /** The computer player (`{ thinking, level, player, active }`), null without one. */
  ai: () => unknown
  /** Sets up the aim (debug views): `{ place?, dir?, pull?, a?, b?, elev? }`. */
  debugAim: (p: never) => boolean
  snap: () => Snapshot
  /** Main-thread cost of the last stroke's simulation hand-off (ms) and how it ran; null without a worker runner. */
  sim: () => unknown
  mode: () => CamMode | null
  rig: CameraRig
  /** No rig in a fixed screenshot view. */
  rigActive: boolean
  /** The scoreboard's pocket windows now (box-local px). */
  sbHoles: () => readonly { x: number; y: number; r: number }[]
  /** The game around the table: mode, phase, menus and dialogs open, the scoreboard model, banner and announcement. */
  game: () => unknown
  /** Flow hooks: start a game, prepare a decision / the end, open the settings. */
  flow: Record<string, unknown>
  /** Starts a game as the menu would (`ai`: against the computer at `level`, default 1). */
  setGame: (kind: 'pool' | '8ball' | 'snooker', mode: 'match' | 'ai' | 'training', level?: AiLevel, eightRules?: 'wpa' | 'pub') => void
  /** The sound: its state (unlocked, context state, voices, master level) and the last stroke rendered offline. */
  audio: { state: () => unknown; renderLast: () => Promise<unknown>; renderDemo: () => Promise<unknown>; renderAmbience: (seconds?: number, seed?: number) => Promise<unknown> }
  /** Online: the room (status, code, seat, names, clock, the end, mismatches) and the game's hash and shotNo; null offline. */
  online: () => unknown
  /** The installable app: a new version waiting, offline, the toast shown, the build label; `show` forces the toast (layout checks). */
  pwa: { state: () => unknown; show: () => void }
  /** The controllers: the glyph vendor of the pad pressed last, its last button, the routing context. */
  pad?: () => unknown
}

type QualityHook = {
  level: () => Quality
  ceiling: () => Quality
  passes: () => string[]
  pending: () => boolean
  swaps: number
  /** Ask for a level as automatic quality would (debug: level-change tests). */
  request: (q: Quality) => void
  memory: () => { geometries: number; textures: number; programs: number }
  /** The compiled shader programs (name and cache key): the warm-up check compares them before and after. */
  programsList: () => string[]
}
type Hooks = {
  __scene?: Scene
  __table?: { ready: boolean; stats: ReturnType<typeof tableStats> }
  __balls?: { t: number; frozen: boolean; buildMs: number; paintMs: () => number; unpainted: () => number }
  __quality?: QualityHook
  __billard?: unknown
}

export interface Debug {
  readonly on: boolean
  /** Hides the `&hide=` objects again (after a new stage went into the scene). */
  applyHide(): void
  /** The playback time and whether the `&freeze=` time is reached. */
  balls(t: number, frozen: boolean): void
  /** A quality level was swapped in. */
  swapped(): void
}

export function installDebug(d: DebugDeps): Debug {
  const on = d.params.get('debug') === '1'
  const w = window as unknown as Hooks
  const applyHide = () => {
    if (!on) return
    for (const name of (d.params.get('hide') ?? '').split(',').filter(Boolean)) d.scene.traverse((o) => {
      if (o.name === name) o.visible = false
    })
  }
  if (on) {
    w.__scene = d.scene
    applyHide()
    if (d.params.has('msaa')) d.post.samplesOverride = Number(d.params.get('msaa'))
    const shift = /^(aim|top|tv):(-?\d+(\.\d+)?)$/.exec(d.params.get('camshift') ?? '')
    if (shift) {
      const m = shift[1] as CamMode
      const dx = Number(shift[2])
      d.rig.poseHook = (mode, p) => (mode === m ? { ...p, pos: p.pos.clone().add(new Vector3(dx, 0, 0)), look: p.look.clone().add(new Vector3(dx, 0, 0)) } : p)
    }
    w.__table = {
      get ready() {
        return d.scene.environment !== null && [...texturesOf(d.stage().root)].every((t) => t.image != null)
      },
      stats: tableStats(d.stage().table),
    }
  }
  const info = { buildMs: d.stage().buildMs, paintMs: () => d.stage().balls.paintMs, unpainted: () => d.stage().balls.unpainted }
  if (on) {
    w.__balls = { t: 0, frozen: false, ...info }
    w.__quality = {
      level: () => d.levels().level,
      ceiling: () => d.ceiling(),
      passes: () => d.post.passes,
      pending: () => d.levels().pending,
      swaps: 0,
      request: (q) => d.levels().request(q),
      memory: () => ({ ...d.renderer.info.memory, programs: d.renderer.info.programs?.length ?? 0 }),
      programsList: () => (d.renderer.info.programs ?? []).map((p: { name: string; cacheKey: string }) => `${p.name}|${p.cacheKey}`),
    }
    w.__billard = {
      state: () => ({
        kind: d.kind(),
        shots: d.shots(),
        playing: d.playing(),
        ...d.play(),
        frames: d.frames(),
        contextLost: d.lost(),
        settled: d.settled(),
        sbHoles: d.sbHoles(),
        settledMode: d.rigActive ? d.rig.settledMode : null,
        ready: d.frames() > 0 && document.getElementById('loading')?.hidden === true && w.__table?.ready === true && d.stage().balls.unpainted === 0,
        cue: d.cue(),
        aim: d.aim(),
        ai: d.ai(),
        sim: d.sim(),
        phase: (d.game() as { phase?: string } | null)?.phase ?? null,
        balls: d.snap().balls.map((b) => ({ id: b.id, x: b.x, y: b.y, z: b.z, potted: b.potted, out: b.out })),
        /** Pool: the ids shown in the ball return, in slot order. */
        returned: d.stage().balls.returned,
      }),
      cornersOnScreen: () => {
        const r = d.canvas.getBoundingClientRect()
        const corners = tableCorners(d.table()).map((p) => {
          const q = p.project(d.camera)
          return { x: r.left + ((q.x + 1) / 2) * r.width, y: r.top + ((1 - q.y) / 2) * r.height }
        })
        return { corners, width: window.innerWidth, height: window.innerHeight, cameraAspect: d.camera.aspect, canvasAspect: r.width / r.height }
      },
      mode: d.mode,
      /** Strike with the aim now (pull in m), zoom the camera on now, start / skip the replay, move a ball (training). */
      shoot: (pull: number) => d.session().debugShoot(pull),
      zoom: (f: number) => d.rig.zoomBy(f),
      /**
       * Screenshots only: every camera mode looks from `pos` at `look` (sim: x, y on the cloth, z up; `fov` degrees);
       * null gives the modes their own poses back.
       */
      /** The picture the room mirrors, taken anew (tools/room-env.mjs). */
      roomPicture: async () => (await import('../render/room-picture.ts')).roomPicture(d.renderer, d.stage().room),
      lookFrom: (pos: { x: number; y: number; z: number } | null, look?: { x: number; y: number; z: number }, fov = 40) => {
        d.rig.poseHook = pos && look ? (_m, p) => ({ ...p, pos: new Vector3(pos.x, pos.z, -pos.y), look: new Vector3(look.x, look.z, -look.y), fov }) : null
      },
      replay: () => d.session().toggleReplay(),
      move: (id: number, p: { x: number; y: number }) => d.session().debugMove(id, p),
      /** Where a ball resting at sim point (x, y) shows on screen (CSS px): pointer checks aim at table spots. */
      /** A cloth point (sim x, y) on screen, CSS px (a pocket's mouth lies on the cloth, not at ball height). */
      clothOnScreen: (x: number, y: number) => toScreen(d.canvas, d.camera, new Vector3(x, 0, -y)),
      screenOf: (x: number, y: number) => ballOnScreen(d.canvas, d.camera, d.table().R, { x, y }),
      /**
       * Where ball `id`'s mesh (or the object named `id`) is drawn now (CSS px, its real position: also deep in a
       * pocket) and its radius there.
       */
      meshOnScreen: (id: number | string) => {
        const m = d.scene.getObjectByName(typeof id === 'number' ? `ball-${id}` : id)
        if (!m) return null
        m.updateWorldMatrix(true, false)
        const c = m.getWorldPosition(new Vector3())
        const r = d.canvas.getBoundingClientRect()
        const q = c.clone().project(d.camera)
        const e = c.clone().addScaledVector(new Vector3().setFromMatrixColumn(d.camera.matrixWorld, 0), d.table().R).project(d.camera)
        return { x: r.left + ((q.x + 1) / 2) * r.width, y: r.top + ((1 - q.y) / 2) * r.height, r: Math.abs(e.x - q.x) * 0.5 * r.width, visible: m.visible }
      },
      /**
       * Where the sim point (x, y) at height z above the cloth is drawn now (CSS px), and the screen radius of a sphere of
       * radius `rad` (m) there (e2e: a pocket's hole area).
       */
      simOnScreen: (x: number, y: number, z: number, rad: number) => {
        const R = d.table().R
        const c = toThree({ x, y }, z - R, R)
        const r = d.canvas.getBoundingClientRect()
        const q = c.clone().project(d.camera)
        const e = c.clone().addScaledVector(new Vector3().setFromMatrixColumn(d.camera.matrixWorld, 0), rad).project(d.camera)
        return { x: r.left + ((q.x + 1) / 2) * r.width, y: r.top + ((1 - q.y) / 2) * r.height, r: Math.abs(e.x - q.x) * 0.5 * r.width }
      },
      /** The table's pockets (sim: centre, capture radius) and, on pool, the ball return's slots (`troughFor`). */
      pockets: () => d.table().pockets.map((p) => ({ x: p.c.x, y: p.c.y, r: p.r })),
      /** The tavern's pint: standing, loose or broken, the beer left in it (0–1), its pieces; null in the other rooms. */
      pint: () => {
        const w = (d.stage().table.userData.pint as PintView | undefined)?.world
        return w ? { phase: w.phase, beer: w.volume / FULL, shards: w.shards.length, film: d.film?.() ?? null, floor: w.floor.volume, wet: w.floor.h.reduce((n, h) => n + (h > 1e-4 ? w.floor.dx ** 2 : 0), 0) } : null
      },
      troughSlots: () => (d.table().kind === 'pool' ? troughFor(d.table(), d.table().R).slots.map((s) => ({ ...s })) : null),
      /**
       * Where ball `id`'s mesh is drawn now in sim space (x, y on the cloth, z = height of its bottom above the cloth),
       * its material's opacity and the light it gets (`shade`, 0–1: a potted pool ball darkens in the hole).
       */
      meshSim: (id: number) => {
        const m = d.scene.getObjectByName(`ball-${id}`) as (Object3D & { material?: { opacity: number } }) | undefined
        if (!m) return null
        m.updateWorldMatrix(true, false)
        const c = m.getWorldPosition(new Vector3())
        const s = fromThree(c, d.table().R)
        return { x: s.p.x, y: s.p.y, z: s.z, visible: m.visible, opacity: m.material?.opacity ?? 1, shade: (m.userData.shade as number | undefined) ?? 1 }
      },
      /** The placement ring now (`{ p, state: 'hint' | 'ok' | 'bad', zone }`) or null. */
      marker: () => d.session().marker(),
      /** Distance from the camera to its look point (zoom checks). */
      cameraDistance: () => d.rig.focusDistance(),
      aim: d.debugAim,
      game: d.game,
      flow: d.flow,
      setGame: d.setGame,
      audio: d.audio,
      online: d.online,
      pwa: d.pwa,
      pad: d.pad,
    }
  }
  return {
    on,
    applyHide,
    balls(t, frozen) {
      if (on) w.__balls = { t, frozen, ...info }
    },
    swapped() {
      if (!on) return
      if (w.__table) w.__table.stats = tableStats(d.stage().table)
      applyHide()
      w.__quality!.swaps++
    },
  }
}
