export type Vec2 = { x: number; y: number }
export type Vec3 = { x: number; y: number; z: number }
export type Ball = { id: number; p: Vec2; v: Vec2; w: Vec3; potted: boolean }
/** Wall segment; `n` is the unit normal on the side the ball approaches from. */
export type Segment = { a: Vec2; b: Vec2; n: Vec2; kind: 'cushion' | 'jaw' }
/**
 * `r` = capture radius of the ball CENTRE measured from `c` (half the mouth width).
 * Pockets taper: the jaws narrow the throat below the mouth, so a ball reaches `r`
 * only after passing between the jaws.
 */
export type Pocket = { c: Vec2; r: number; kind: 'corner' | 'middle' }
export type Physics = {
  g: number
  muSlide: number
  muRoll: number
  muSpin: number
  eBall: number
  muBall: number
  eCushion: number
  muCushion: number
  noseH: number
}
export type Table = {
  kind: 'pool' | 'snooker'
  length: number
  width: number
  R: number
  m: number
  /** Cushions (`kind: 'cushion'`, on the cushion lines) and 2 jaws per pocket (`kind: 'jaw'`, corner pockets first). */
  cushions: Segment[]
  pockets: Pocket[]
  physics: Physics
}
