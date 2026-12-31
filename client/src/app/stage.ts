import { FogExp2, Group, HalfFloatType, type PerspectiveCamera, Scene, type Texture, type WebGLRenderer, WebGLRenderTarget } from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import type { GameKind } from '../../../shared/game/index.ts'
import { BallSet } from '../render/balls.ts'
import { CueModel } from '../render/cue.ts'
import { disposeTree, texturesOf } from '../render/dispose.ts'
import { LevelSwap } from '../render/levels.ts'
import { buildLighting } from '../render/lighting.ts'
import { passesFor } from '../render/post.ts'
import { QUALITY, type Quality } from '../render/quality.ts'
import { buildRoom, type Location } from '../render/room.ts'
import { askRoomPicture, roomReady } from '../render/room-env.ts'
import { lightAside } from '../render/room-kit.ts'
import { buildTable } from '../render/table.ts'

/** One stage per quality level: table, the dark club's lighting, the room, the balls, the cue. */
export type Stage = { q: Quality; root: Group; table: Group; lamp: Group; room: Group; balls: BallSet; cue: CueModel; buildMs: number; compiled: 'no' | 'pending' | 'yes'; upload: Texture[] | null }

export interface StageDeps {
  renderer: WebGLRenderer
  /** The real scene (its environment is the one the stage is compiled against). */
  scene: Scene
  camera: PerspectiveCamera
  table: Table
  kind: GameKind
  location?: Location
  /** The stage is shown the moment it is built: its light is worked out at once instead of beside the page. */
  atOnce?: boolean
}

export function buildStage(d: StageDeps, q: Quality): Stage {
  const root = new Group()
  root.name = `stage-${q}`
  const loc = d.location ?? 'club'
  const tableGroup = buildTable(d.table, q, loc)
  const lighting = buildLighting(d.table, q, loc)
  const t0 = performance.now()
  const balls = new BallSet(d.kind, d.table.R, q, d.table)
  const buildMs = performance.now() - t0
  const cue = new CueModel(q, d.table.R)
  const room = lightAside(!d.atOnce, () => buildRoom(d.table, q, undefined, loc))
  if (typeof document !== 'undefined') askRoomPicture(room, loc, d.table.kind)
  root.add(tableGroup, lighting.group, room, balls.group, cue.group)
  return { q, root, table: tableGroup, lamp: lighting.lamp, room, balls, cue, buildMs, compiled: 'no', upload: null }
}

/**
 * Ready to be shown: every texture has its image, every ball its number, then its shaders are compiled (in the
 * background where the browser can, KHR_parallel_shader_compile) and its textures uploaded a few per frame, so the
 * swap does not stall on its first frame.
 */
export function stageReady(d: Pick<StageDeps, 'renderer' | 'scene' | 'camera' | 'location'>, s: Stage): boolean {
  const { renderer, scene, camera } = d
  if (s.compiled === 'pending' || s.balls.unpainted > 0) return false
  if (s.compiled === 'yes') {
    // then the textures go up to the GPU, two per frame, instead of all on the swap frame
    s.upload ??= [...texturesOf(s.root)]
    for (let i = 0; i < 2 && s.upload.length; i++) renderer.initTexture(s.upload.pop()!)
    return s.upload.length === 0
  }
  if (!roomReady(renderer, s.room, s.balls.group)) return false
  for (const t of texturesOf(s.root)) if (t.image == null) return false
  s.compiled = 'pending'
  // compiled as it will be drawn: in a scene with the same environment and only its own lights (the old stage's
  // lights in the real scene would change the light counts, and with them the programs), with its level's shadow switch
  const target = new Scene()
  target.fog = sceneFog(d.location)
  target.environment = scene.environment
  target.environmentIntensity = scene.environmentIntensity
  // and into the kind of target it will draw to: with a chain the scene goes into a linear half-float target and is
  // not tone-mapped there (the programs differ from the ones for the screen)
  const shadows = renderer.shadowMap.enabled
  const before = renderer.getRenderTarget()
  const into = passesFor(QUALITY[s.q]).length ? new WebGLRenderTarget(1, 1, { type: HalfFloatType }) : null
  renderer.shadowMap.enabled = QUALITY[s.q].shadowMap > 0
  renderer.setRenderTarget(into)
  const done = () => {
    s.compiled = 'yes'
  }
  try {
    renderer.compileAsync(s.root, camera, target).then(done, done)
  } catch {
    done()
  } finally {
    renderer.setRenderTarget(before)
    renderer.shadowMap.enabled = shadows
    into?.dispose()
  }
  return false
}

/** Use the same fog during shader warm-up and when the stage is visible. */
export function sceneFog(location?: Location): FogExp2 | null {
  return location === 'dive' ? new FogExp2(0x16110d, 0.052) : null
}

/** Frees a stage while retaining the textures of stages still in use or being prepared. */
export function disposeStage(s: Stage, keep: Stage | null, alsoKeep?: Stage | null): void {
  s.root.removeFromParent()
  s.balls.dispose()
  s.root.remove(s.balls.group)
  const textures = keep ? texturesOf(keep.root) : new Set<Texture>()
  if (alsoKeep) for (const texture of texturesOf(alsoKeep.root)) textures.add(texture)
  disposeTree(s.root, textures)
  ;(s.room.userData.freeEnv as (() => void) | undefined)?.()
}

/** The level switcher over stages, starting at `start` (see `LevelSwap`). */
export function createLevels(d: StageDeps, start: Quality): LevelSwap<Stage> {
  let first = !!d.atOnce
  return new LevelSwap<Stage>(start, (q, atOnce) => {
    const now = first || !!atOnce
    first = false
    return buildStage({ ...d, atOnce: now }, q)
  }, (s) => stageReady(d, s), disposeStage)
}
