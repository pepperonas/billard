export type Vec2 = { x: number; y: number }
export type Vec3 = { x: number; y: number; z: number }
/**
 * `z` = height of the ball's BOTTOM above the cloth (m, ≥ 0; centre height = R + z), `vz` =
 * vertical speed (m/s, + up). A ball on the cloth has z === 0 && vz === 0 exactly.
 */
export type Ball = { id: number; p: Vec2; v: Vec2; w: Vec3; z: number; vz: number; potted: boolean }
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
  /** Ball-ball friction at a fast slip; `muBallSlow`·e^(−muBallDecay·slip) is added (see `ballFriction`). */
  muBall: number
  muBallSlow: number
  /** s/m */
  muBallDecay: number
  eCushion: number
  muCushion: number
  noseH: number
}
/** A subtle worn divot / hollow in a dive-bar table bed that gently curves & slows rolling balls. */
export type ClothDivot = {
  x: number
  y: number
  /** Outer radius of the shallow depression (m). */
  r: number
  /** Peak gravitational slope pull factor (m/s²). */
  slope: number
  /** Extra frayed-cloth rolling drag inside the divot (m/s²). */
  drag: number
}

/** A worn / dead rubber spot along a cushion rail (softer rebound + subtle dented-nose angle deflection). */
export type CushionDefect = {
  /** Index into `table.cushions` (0..3 long rails, 4..5 short rails). */
  seg: number
  /** Centre position along the cushion line (x for long rails, y for short rails), in metres. */
  pos: number
  /** Half-width of the damaged zone along the cushion (m). */
  half: number
  /** Reduced cushion restitution at the centre of the dead spot (normal is 0.98). */
  eCushion: number
  /** Permanent dent normal skew in radians (0 at zone edges, full at centre). */
  skew: number
}

export type TableDefects = {
  divots: readonly ClothDivot[]
  deadSpots: readonly CushionDefect[]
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
  /** Height of the rail top above the cloth (m) = noseH + 0.012: a ball with z > railH clears cushions and jaws. */
  railH: number
  physics: Physics
  /** Optional physical imperfections (worn Rocker-Kneipe table only); undefined on tournament tables. */
  defects?: TableDefects
}
