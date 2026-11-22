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
  private readonly pocket: Mesh
  private readonly pocketMat: MeshBasicMaterial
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
    // the called pocket (8-ball): a gold ring round its mouth, on the cloth
    this.pocketMat = new MeshBasicMaterial({ color: 0xffd48a, transparent: true, opacity: 1, depthWrite: false, side: DoubleSide })
    this.pocket = new Mesh(new RingGeometry(R * 1.75, R * 2.5, 48), this.pocketMat)
    this.pocket.rotation.x = -Math.PI / 2
    this.pocket.renderOrder = 5
    this.pocket.visible = false
    this.group.add(this.ring, this.zoneLine, this.pocket)
  }

  /** The marker of the called pocket at its centre `c` (null hides it). */
  showPocket(c: Vec2 | null): void {
    this.pocket.visible = c !== null
    if (c) this.pocket.position.set(c.x, LIFT * 2, -c.y)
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
    if (this.pocket.visible) this.pocketMat.opacity = reduced ? 1 : 0.8 + 0.2 * Math.sin(time * 3)
    if (!this.ring.visible) return
    const k = this.state === 'hint' && !reduced ? 0.6 + 0.35 * Math.sin(time * 4) : 0.92
    this.ringMat.opacity = k
  }

  dispose(): void {
    this.group.removeFromParent()
    this.ring.geometry.dispose()
    this.ringMat.dispose()
    this.pocket.geometry.dispose()
    this.pocketMat.dispose()
    this.zoneLine.geometry.dispose()
    this.zoneMat.dispose()
  }
}
