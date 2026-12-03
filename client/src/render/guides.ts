import { Color, Group, Quaternion, type Camera, type InterleavedBufferAttribute } from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import type { Vec2 } from '../../../shared/sim/index.ts'
import type { GuideLines } from '../aim/predict.ts'
import type { TrajectoryData } from '../aim/trajectory.ts'
import type { GuideLevel } from '../params.ts'
import { ballLook } from './balls.ts'

/**
 * The aim guides: the cue ball's path, the ghost ball where it first touches another ball, the object ball's and the
 * cue ball's directions after the hit, the bounce off a cushion. Thin screen-space lines (Line2, a fixed pixel width at
 * every pixel ratio), lying just above the cloth so balls hide them; the ghost ball is a footprint ring on the cloth
 * and a camera-facing rim ring at the ball's height (no fill: nothing is hidden behind it). Their colours are the
 * club's (warm lamp white, a soft cyan for the object ball). Rebuilt only when the guide data change.
 */

/** What the session computes whenever the aim or the balls change. */
export type GuideData = { from: Vec2; lines: GuideLines; ghost: Vec2 | null }

/** Lift over the cloth (m): above the cloth, below any ball. */
const LIFT = 0.0015
const RING_SEG = 40
const WARM = 0xf6e7c1
const CUE_GHOST = 0xb8c2be
const CYAN = 0x9fe6f2
const POT = 0x62f5b8
const SCRATCH = 0xff7a6b
const TRAJ_TRACK_CAP = 320
const TRAJ_RING_CAP = 24 * RING_SEG
const TRAJ_SCRATCH_CAP = 2 * RING_SEG

export class GuideLayer {
  readonly group = new Group()
  private readonly path: Line2
  private readonly object: Line2
  private readonly after: Line2
  private readonly foot: Line2
  private readonly rim: Line2
  private readonly trajTracks: Line2[]
  private readonly trajDashed: boolean[]
  private readonly trajRings: Line2
  private readonly trajScratch: Line2
  private readonly trajRest: Line2
  private readonly mats: LineMaterial[]
  private shown: GuideData | null = null
  private shownTraj: TrajectoryData | null = null
  private level: GuideLevel = 'ghost'
  private readonly q = new Quaternion()
  private ratio = 1

  constructor(
    private readonly R: number,
    private readonly snooker: boolean,
  ) {
    this.group.name = 'guides'
    const make = (color: number | string, opacity: number, width: number, cap: number, offset = true, dashed = false): Line2 => {
      const m = new LineMaterial({
        color: new Color(color),
        linewidth: width,
        transparent: true,
        opacity,
        depthWrite: false,
        polygonOffset: offset,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        ...(dashed ? { dashed: true, dashSize: 0.045, gapSize: 0.03, dashScale: 1 } : {}),
      })
      m.userData.width = width
      // fixed capacity, written in place: replacing a rendered geometry's buffers would leave the GPU copy stale
      const g = new LineGeometry()
      g.setPositions(new Float32Array(cap * 6))
      g.instanceCount = 0
      const l = new Line2(g, m)
      if (dashed) l.computeLineDistances()
      l.frustumCulled = false
      l.renderOrder = 4
      l.visible = false
      l.name = 'guide'
      this.group.add(l)
      return l
    }
    // a snooker table is played finer: thinner, fainter lines
    const k = snooker ? 0.6 : 1
    this.path = make(WARM, 0.8 * k, 2, 2)
    this.object = make(CYAN, 0.9 * k, 2, 1)
    this.after = make(WARM, 0.5 * k, 1.5, 1)
    this.foot = make(WARM, 0.85 * k, 1.5, RING_SEG)
    this.rim = make(WARM, 0.55 * k, 1.5, RING_SEG, false)
    const count = snooker ? 22 : 16
    this.trajTracks = []
    this.trajDashed = []
    for (let id = 0; id < count; id++) {
      const look = ballLook(snooker ? 'snooker' : '8ball', id)
      const col = id === 0 ? CUE_GHOST : !snooker && id === 8 ? '#222226' : look.color
      this.trajTracks.push(make(col, id === 0 ? 0.32 : 0.88, id === 0 ? 1.5 : 2.2, TRAJ_TRACK_CAP, true, look.stripe))
      this.trajDashed.push(look.stripe)
    }
    this.trajRings = make(POT, 0.95, 2.8, TRAJ_RING_CAP)
    this.trajScratch = make(SCRATCH, 0.95, 2.8, TRAJ_SCRATCH_CAP)
    this.trajRest = make(CUE_GHOST, 0.55, 1.6, TRAJ_RING_CAP)
    this.mats = [this.path, this.object, this.after, this.foot, this.rim, ...this.trajTracks, this.trajRings, this.trajScratch, this.trajRest].map((l) => l.material as LineMaterial)
    this.group.visible = false
  }

  /** The drawing buffer size and its pixel ratio (line widths are in device pixels). */
  setResolution(w: number, h: number, ratio: number): void {
    this.ratio = ratio
    for (const m of this.mats) {
      m.resolution.set(w, h)
      m.linewidth = (m.userData.width as number) * ratio
    }
  }

  /** Shows the guides for `data` at `level` (or full `trajectory` when active); rebuilds only on change. */
  set(data: GuideData | null, level: GuideLevel, trajectory: TrajectoryData | null = null): void {
    const hasTraj = trajectory !== null && trajectory.tracks.length > 0
    const on = hasTraj || (data !== null && level !== 'off')
    this.group.visible = on
    if (!on) return
    if (data === this.shown && level === this.level && trajectory === this.shownTraj) return
    this.shown = data
    this.shownTraj = trajectory
    this.level = level
    if (hasTraj) {
      this.path.visible = false
      this.object.visible = false
      this.after.visible = false
      this.foot.visible = false
      this.rim.visible = false
      for (const l of this.trajTracks) l.visible = false
      const ringSegs: number[] = []
      const scratchSegs: number[] = []
      const restSegs: number[] = []
      const pushRing = (dst: number[], cx: number, cy: number, rad: number) => {
        for (let i = 0; i < RING_SEG; i++) {
          const a0 = (i / RING_SEG) * Math.PI * 2
          const a1 = ((i + 1) / RING_SEG) * Math.PI * 2
          dst.push(cx + Math.cos(a0) * rad, LIFT + 0.0005, -(cy + Math.sin(a0) * rad), cx + Math.cos(a1) * rad, LIFT + 0.0005, -(cy + Math.sin(a1) * rad))
        }
      }
      for (const tr of trajectory.tracks) {
        const line = this.trajTracks[tr.id]
        if (line) {
          const mat = line.material as LineMaterial
          const w = tr.cue ? 1.5 : tr.potted ? 2.6 : 2.0
          mat.userData.width = w
          mat.linewidth = w * this.ratio
          mat.opacity = tr.cue ? (tr.potted ? 0.55 : 0.32) : tr.potted ? 0.96 : 0.82
          this.fillTrack(line, tr.points, this.trajDashed[tr.id] ?? false)
        }
        if (tr.points.length >= 2) {
          const p0 = tr.points[0]!
          const pEnd = tr.points[tr.points.length - 1]!
          if (tr.potted) {
            const rDst = tr.cue ? scratchSegs : ringSegs
            // highlight the ball on the table and the pocket it drops into
            pushRing(rDst, p0.x, p0.y, this.R * 1.32)
            pushRing(rDst, pEnd.x, pEnd.y, this.R * 1.15)
          } else {
            // show where the ball comes to rest (dynamic roll distance)
            pushRing(restSegs, pEnd.x, pEnd.y, this.R * 0.92)
          }
        }
      }
      this.fillSegments(this.trajRings, ringSegs)
      this.fillSegments(this.trajScratch, scratchSegs)
      this.fillSegments(this.trajRest, restSegs)
      return
    }
    for (const l of this.trajTracks) l.visible = false
    this.trajRings.visible = false
    this.trajScratch.visible = false
    this.trajRest.visible = false
    if (!data) return
    const R = this.R
    const { lines, ghost } = data
    this.fill(this.path, lines.cuePath.flatMap((p) => [p.x, LIFT, -p.y]))
    const full = level === 'ghost' && ghost !== null
    const o = lines.objectDir
    const a = lines.cueAfter
    if (full && o && ghost) {
      // the object ball's centre = ghost + (the line of centres): drawn from the ball, OBJECT_LEN long
      const b = { x: ghost.x + (o.x / Math.hypot(o.x, o.y)) * 2 * R, y: ghost.y + (o.y / Math.hypot(o.x, o.y)) * 2 * R }
      this.fill(this.object, [b.x, LIFT, -b.y, b.x + o.x, LIFT, -(b.y + o.y)])
    } else this.object.visible = false
    if (full && a && ghost) this.fill(this.after, [ghost.x, LIFT, -ghost.y, ghost.x + a.x, LIFT, -(ghost.y + a.y)])
    else this.after.visible = false
    if (full && ghost) {
      const ring = (y: (c: number, s: number) => [number, number, number]): number[] => {
        const out: number[] = []
        for (let i = 0; i <= RING_SEG; i++) {
          const th = (i / RING_SEG) * Math.PI * 2
          out.push(...y(Math.cos(th) * R, Math.sin(th) * R))
        }
        return out
      }
      this.fill(this.foot, ring((c, s) => [ghost.x + c, LIFT, -(ghost.y + s)]))
      // the rim is built around the origin (camera-facing in `update`) and put at the ghost ball's centre
      this.fill(this.rim, ring((c, s) => [c, s, 0]))
      this.rim.position.set(ghost.x, R, -ghost.y)
    } else {
      this.foot.visible = false
      this.rim.visible = false
    }
    this.path.visible = true
  }

  /** Once per frame: the rim ring faces the camera (a quaternion copy, no allocation). */
  update(camera: Camera): void {
    if (!this.rim.visible) return
    camera.getWorldQuaternion(this.q)
    this.rim.quaternion.copy(this.q)
  }

  /** Frees the lines' geometries and materials (a new table builds its own layer). */
  dispose(): void {
    this.group.removeFromParent()
    for (const l of [this.path, this.object, this.after, this.foot, this.rim, ...this.trajTracks, this.trajRings, this.trajScratch, this.trajRest]) {
      l.geometry.dispose()
      ;(l.material as LineMaterial).dispose()
    }
  }

  /** Writes a ball's polyline into a fixed-capacity Line2, updating dash distances in place when dashed. */
  private fillTrack(line: Line2, pts: readonly Vec2[], dashed: boolean): void {
    if (pts.length < 2) {
      line.visible = false
      return
    }
    const buf = (line.geometry.attributes.instanceStart as InterleavedBufferAttribute).data
    const a = buf.array as Float32Array
    const n = Math.min(pts.length - 1, a.length / 6)
    const dBuf = dashed ? (line.geometry.attributes.instanceDistanceStart as InterleavedBufferAttribute | undefined)?.data : undefined
    const dArr = dBuf ? (dBuf.array as Float32Array) : null
    let dist = 0
    for (let i = 0; i < n; i++) {
      const p0 = pts[i]!
      const p1 = pts[i + 1]!
      const o = i * 6
      a[o] = p0.x
      a[o + 1] = LIFT
      a[o + 2] = -p0.y
      a[o + 3] = p1.x
      a[o + 4] = LIFT
      a[o + 5] = -p1.y
      if (dArr) {
        dArr[i * 2] = dist
        dist += Math.hypot(p1.x - p0.x, p1.y - p0.y)
        dArr[i * 2 + 1] = dist
      }
    }
    buf.needsUpdate = true
    if (dBuf) dBuf.needsUpdate = true
    line.geometry.instanceCount = n
    line.visible = true
  }

  /** Writes disconnected segments `[x0, y0, z0, x1, y1, z1, …]` directly into the line's buffer. */
  private fillSegments(line: Line2, segs: number[]): void {
    if (!segs.length) {
      line.visible = false
      return
    }
    const buf = (line.geometry.attributes.instanceStart as InterleavedBufferAttribute).data
    const a = buf.array as Float32Array
    const n = Math.min(Math.floor(segs.length / 6), a.length / 6)
    for (let i = 0; i < n * 6; i++) a[i] = segs[i]!
    buf.needsUpdate = true
    line.geometry.instanceCount = n
    line.visible = true
  }

  /** Writes the polyline `pts` (x y z, x y z, …) as segments into the line's buffer (changed bounds are not needed: no culling). */
  private fill(line: Line2, pts: number[]): void {
    const buf = (line.geometry.attributes.instanceStart as InterleavedBufferAttribute).data
    const a = buf.array as Float32Array
    const n = Math.min(pts.length / 3 - 1, a.length / 6)
    for (let i = 0; i < n; i++) for (let k = 0; k < 6; k++) a[i * 6 + k] = pts[i * 3 + k]!
    buf.needsUpdate = true
    line.geometry.instanceCount = n
    line.visible = true
  }
}
