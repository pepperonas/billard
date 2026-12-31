import { type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three'
import { makeTable, type Table } from '../../../shared/sim/index.ts'
import type { GameKind } from '../../../shared/game/index.ts'
import { GuideLayer } from '../render/guides.ts'
import type { LevelSwap } from '../render/levels.ts'
import { PlaceMarker } from '../render/marker.ts'
import type { Quality } from '../render/quality.ts'
import type { Location } from '../render/room.ts'
import { createLevels, sceneFog, type Stage } from './stage.ts'

/**
 * Everything in the scene that depends on the game: the table, its stages per quality level (table, lighting, room,
 * balls, cue), the aim guides and the place marker. Switching the game builds a new one beside the old one, puts it
 * into the scene, then frees the old one keeping the textures the new stage shares (the keep-set pattern) — no page
 * reload, nothing left behind on the GPU.
 */
export type TableScene = { kind: GameKind; location: Location; table: Table; levels: LevelSwap<Stage>; guides: GuideLayer; marker: PlaceMarker }

export interface SceneDeps {
  renderer: WebGLRenderer
  scene: Scene
  camera: PerspectiveCamera
}

export function buildTableScene(d: SceneDeps, kind: GameKind, q: Quality, location: Location = 'club', attach = true, atOnce = false): TableScene {
  const table = makeTable(kind === '8ball' ? 'pool' : 'snooker', location === 'dive')
  const levels = createLevels({ ...d, table, kind, location, atOnce }, q)
  const guides = new GuideLayer(table.R, kind === 'snooker')
  const marker = new PlaceMarker(table)
  const result = { kind, location, table, levels, guides, marker }
  if (attach) attachTableScene(d.scene, result)
  return result
}

export function attachTableScene(scene: Scene, stage: TableScene): void {
  scene.add(stage.levels.current.root, stage.guides.group, stage.marker.group)
  scene.fog = sceneFog(stage.location)
}

/** Frees a table scene (after the next one is in the scene: its stage keeps what it shares). */
export function disposeTableScene(old: TableScene, next: TableScene | null): void {
  old.levels.disposeAll(next?.levels.current ?? null, next?.levels.preparing)
  old.guides.dispose()
  old.marker.dispose()
}
