export type Vec2 = { x: number; y: number }
export type Vec3 = { x: number; y: number; z: number }
export type Ball = { id: number; p: Vec2; v: Vec2; w: Vec3; potted: boolean }
/** Wall segment; `n` is the unit normal on the side the ball approaches from. */
export type Segment = { a: Vec2; b: Vec2; n: Vec2 }
/** `r` = capture radius of the centre (half the mouth width). */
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
  /** First 6 entries: cushions on the cushion lines; then 2 jaws per pocket (corner pockets first). */
  cushions: Segment[]
  pockets: Pocket[]
  physics: Physics
}
