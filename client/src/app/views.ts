import type { PerspectiveCamera } from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import type { View } from '../params.ts'

/** Puts the camera at one of the fixed screenshot views (`&view=`, no camera rig), fitted to the aspect where it matters. */
export function placeView(camera: PerspectiveCamera, table: Table, kind: 'pool' | 'snooker', view: View, aspect: number): void {
  const look = (x: number, y: number, z: number) => camera.lookAt(x, y, z)
  const L = table.length + 0.35
  const W = table.width + 0.35
  const vfov = (camera.fov * Math.PI) / 180
  const fitH = (h: number, w: number) => Math.max(h / 2 / Math.tan(vfov / 2), w / 2 / (Math.tan(vfov / 2) * aspect))
  if (view === 'top') {
    camera.position.set(0, fitH(W, L) * 1.04, 0.0001)
    look(0, 0, 0)
  } else if (view === 'pocket') {
    // close look into a corner pocket from the playing surface
    const c = table.pockets[0]!.c
    camera.position.set(c.x + 0.62, 0.34, -c.y - 0.5)
    look(c.x + 0.06, -0.02, -c.y - 0.06)
  } else if (view === 'middle') {
    const c = table.pockets[4]!.c
    camera.position.set(c.x + 0.42, 0.3, -c.y - 0.5)
    look(c.x, -0.02, -c.y - 0.03)
  } else if (view === 'rack') {
    // close look at the rack (pool: foot spot, snooker: the reds behind the pink) from a low angle
    const fx = kind === 'pool' ? table.length / 4 + 0.08 : table.length / 4 + 0.12
    camera.position.set(fx - 0.52, 0.2, 0.3)
    look(fx, 0.02, 0)
  } else if (view === 'og') {
    // the link preview (tools/og.mjs): straight down the table at the rack from above the head side, the rack
    // centred and in the upper half, so a square centre crop keeps it and the title below
    const fx = table.length / 4
    camera.position.set(fx - 0.42, 0.36, 0)
    look(fx + 0.02, 0, 0)
  } else if (view === 'film') {
    // the spectator view at a lower pitch, below the lamp: its glowing underside across the top of the frame
    camera.position.set(-table.length * 0.95, 0.62, table.width * 1.3)
    look(table.length * 0.12, 0.2, -table.width * 0.25)
  } else if (view === 'wide') {
    // from behind the near-left corner, low, across the table towards the bar on the far wall
    camera.position.set(-table.length / 2 - 0.9, 0.75, table.width / 2 + 1.5)
    look(table.length * 0.25, 0.15, -table.width / 2 - 1.2)
  } else if (view === 'rail') {
    // along the near long cushion: profile, diamonds, rail
    camera.position.set(-table.length / 2 + 0.25, 0.2, table.width / 2 - 0.28)
    look(0.1, 0, table.width / 2 + 0.03)
  } else {
    // 'angle'
    const d = fitH(W, L) * 1.05
    camera.position.set(-table.length * 0.62, d * 0.62, d * 0.78)
    look(0, -0.12, 0)
  }
}
