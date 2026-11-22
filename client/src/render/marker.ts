import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, Line, LineBasicMaterial, Mesh, MeshBasicMaterial, RingGeometry } from 'three'
import { baulkX, D_RADIUS, poolSpots } from '../../../shared/game/index.ts'
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import type { Zone } from '../game/placement.ts'

/**
 * Placing a ball by hand: a ring on the cloth round the spot (warm = the ball can go there / the ball to pick up,
 * red = not there: the ball stays where it was) and the outline of the zone a cue ball in hand must go into (the head
 * string for the kitchen, the baulk line and the D). Lies just above the cloth, below the balls. Part of the
 * kind-dependent scene (rebuilt with the table); `dispose` frees its GPU objects.
 */
export type MarkState = 'ok' | 'bad' | 'hint'
const LIFT = 0.0012
const COLORS: Record<MarkState, number> = { ok: 0xf6e7c1, hint: 0xf0c27a, bad: 0xff3b30 }

export class PlaceMarker {
  readonly group = new Group()
  private readonly ring: Mesh
  private readonly ringMat: MeshBasicMaterial
  private readonly zoneLine: Line
  private readonly zoneMat: LineBasicMaterial
  private zone: Zone | null = null
  private state: MarkState = 'hint'

  constructor(private readonly table: Table) {
    this.group.name = 'place-marker'
    const R = table.R
    this.ringMat = new MeshBasicMaterial({ color: COLORS.hint, transparent: true, opacity: 0.9, depthWrite: false, side: DoubleSide })
    this.ring = new Mesh(new RingGeometry(R * 1.18, R * 1.5, 48), this.ringMat)
    this.ring.rotation.x = -Math.PI / 2
    this.ring.renderOrder = 5
    this.ring.visible = false
    this.zoneMat = new LineBasicMaterial({ color: 0xf6e7c1, transparent: true, opacity: 0.55, depthWrite: false })
    this.zoneLine = new Line(new BufferGeometry(), this.zoneMat)
    this.zoneLine.renderOrder = 3
    this.zoneLine.visible = false
    this.zoneLine.frustumCulled = false
    this.group.add(this.ring, this.zoneLine)
  }

  /** The ring at `p` in `state` (null hides it). */
  show(p: Vec2 | null, state: MarkState = 'hint'): void {
    this.ring.visible = p !== null
    if (!p) return
    this.ring.position.set(p.x, LIFT, -p.y)
    if (state !== this.state) {
      this.state = state
      this.ringMat.color = new Color(COLORS[state])
    }
  }

  /** The zone outline (kitchen: the head string; D: baulk line + semicircle); `anywhere` / null: none. */
  setZone(z: Zone | null): void {
    if (z === this.zone) return
    this.zone = z
    const t = this.table
    const hw = t.width / 2
    const pts: number[] = []
    if (z === 'kitchen') {
      const x = poolSpots(t).headX
      pts.push(x, LIFT, hw, x, LIFT, -hw)
    } else if (z === 'd') {
      const x = baulkX(t)
      // the baulk line across, then the D (the semicircle on the baulk side) back to the line
      pts.push(x, LIFT, hw, x, LIFT, D_RADIUS)
      for (let i = 0; i <= 32; i++) {
        const a = Math.PI / 2 + (i / 32) * Math.PI
        pts.push(x + Math.cos(a) * D_RADIUS, LIFT, Math.sin(a) * D_RADIUS)
      }
      pts.push(x, LIFT, -D_RADIUS, x, LIFT, -hw)
    }
    this.zoneLine.geometry.dispose()
    const g = new BufferGeometry()
    if (pts.length) g.setAttribute('position', new Float32BufferAttribute(pts, 3))
    this.zoneLine.geometry = g
    this.zoneLine.visible = pts.length > 0
  }

  /** Once per frame: the hint ring breathes (not with reduced motion). */
  update(time: number, reduced: boolean): void {
    if (!this.ring.visible) return
    const k = this.state === 'hint' && !reduced ? 0.6 + 0.35 * Math.sin(time * 4) : 0.92
    this.ringMat.opacity = k
  }

  dispose(): void {
    this.group.removeFromParent()
    this.ring.geometry.dispose()
    this.ringMat.dispose()
    this.zoneLine.geometry.dispose()
    this.zoneMat.dispose()
  }
}
