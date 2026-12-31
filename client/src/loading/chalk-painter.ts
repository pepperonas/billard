import { BALLS_AT, bodyLines, chalkScene, CUE_AT, cueLines, STRIKE_AT, TABLE_TIME, viewOf, type ChalkScene, type Line, type P3, type View } from './chalk-scene.ts'

/**
 * Draws the loading picture with chalk: the table line by line, the rack in coloured chalk, then the break as the game's
 * physics plays it, every ball leaving its trail on the board. When the balls lie still the board is wiped and the next
 * break is racked. Finished lines are baked into a layer of their own, so a frame costs one copy, the balls and the
 * line being drawn. Runs in a worker (chalk-worker.ts) or, without one, on the page.
 */
type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
type Board = OffscreenCanvas | HTMLCanvasElement

export interface PainterOptions {
  kind: 'pool' | 'snooker'
  seed: number
  /** The board's colour (the balls cover the lines behind them with it). */
  cloth: string
  /** No movement: the finished picture at once. */
  still: boolean
  /** A new break is on the board, or its balls have come to rest. */
  told: (m: { speed: number; potted: number; rest: boolean }) => void
}

/** Chalk sticks: the balls' colours as chalk has them. */
const WHITE = '#f4f0e4'
const POOL = ['#f3c94e', '#6f9ff0', '#ef7364', '#a98be0', '#f2a055', '#69bd86', '#c4695c']
const COLOURS = ['#f0d25c', '#5fb98a', '#a9784f', '#6da2ee', '#f0a3b6', '#8d8f94']
export function chalkOf(kind: 'pool' | 'snooker', id: number): { colour: string; stripe: boolean; dark: boolean } {
  if (id === 0) return { colour: WHITE, stripe: false, dark: false }
  if (kind === 'snooker') return { colour: id <= 15 ? '#e2685d' : COLOURS[id - 16]!, stripe: false, dark: id === 21 }
  if (id === 8) return { colour: '#b9bcc0', stripe: false, dark: true }
  return { colour: POOL[(id - 1) % 8]!, stripe: id > 8, dark: false }
}

/** Seconds: how long the finished break stays, and the wipe. */
const REST = 1.1
const WIPE = 0.45

const board = (w: number, h: number): Board => {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

export class ChalkPainter {
  private readonly ctx: Ctx
  private fixed: Board
  private trails: Board
  private view!: View
  private scene: ChalkScene
  private lines: Line[] = []
  private done = 0
  private w = 0
  private h = 0
  private dpr = 1
  private seed: number
  private readonly turn: number
  /** Seconds since the first line / since this break's balls were drawn (from STRIKE_AT on the clock of the first). */
  private start: number | null = null
  private round = 0
  private frame = 0
  private restTold = false
  private readonly grain = new Map<string, CanvasPattern>()

  constructor(
    private readonly canvas: Board,
    private readonly o: PainterOptions,
  ) {
    this.ctx = canvas.getContext('2d') as Ctx
    this.seed = o.seed
    this.turn = o.seed % 2 ? 1 : -1
    this.fixed = board(1, 1)
    this.trails = board(1, 1)
    this.scene = chalkScene(o.kind, this.seed)
  }

  /** Size of the board in CSS px, and where the table may stand in it. */
  resize(w: number, h: number, dpr: number, box: readonly [number, number, number, number]): void {
    if (w === this.w && h === this.h && dpr === this.dpr) return
    this.w = w
    this.h = h
    this.dpr = dpr
    this.canvas.width = Math.round(w * dpr)
    this.canvas.height = Math.round(h * dpr)
    this.fixed = board(this.canvas.width, this.canvas.height)
    this.trails = board(this.canvas.width, this.canvas.height)
    this.grain.clear()
    this.view = viewOf(this.scene.table, this.turn, box)
    this.lines = [...tableOrder(this.scene.lines), ...bodyLines(this.scene.table, this.view.eye)].sort((a, b) => a.at + a.take - b.at - b.take)
    this.done = 0
    this.frame = 0
    this.smears()
  }

  /** Draws the board at `now` (s, any clock). */
  render(now: number): void {
    if (!this.w) return
    this.start ??= now
    const t = this.o.still ? 1e6 : now - this.start
    const { ctx } = this
    this.bake(t)
    // the clock of this break: the first waits for the table, the next ones start with their balls
    let b = t - this.round
    if (this.o.still) b = STRIKE_AT + this.scene.frames * this.scene.dt
    const play = b - STRIKE_AT
    const end = this.scene.frames * this.scene.dt
    if (play > 0) this.trail(Math.min(this.scene.frames - 1, Math.floor(play / this.scene.dt)))
    if (this.frame === 0 && this.told !== this.scene) {
      this.told = this.scene
      this.o.told({ speed: this.scene.speed, potted: 0, rest: false })
    }
    if (play >= end && !this.restTold) {
      this.restTold = true
      this.o.told({ speed: this.scene.speed, potted: this.scene.potted.length, rest: true })
    }
    const wipe = this.o.still ? 0 : Math.max(0, (play - end - REST) / WIPE)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    ctx.drawImage(this.fixed as CanvasImageSource, 0, 0)
    ctx.globalAlpha = Math.max(0, 1 - wipe)
    ctx.drawImage(this.trails as CanvasImageSource, 0, 0)
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    this.growing(t)
    this.cue(b)
    this.balls(b, play, Math.max(0, 1 - wipe))
    ctx.globalAlpha = 1
    if (wipe >= 1) {
      this.round = t - BALLS_AT
      this.seed = (this.seed * 31 + 17) >>> 0
      this.scene = chalkScene(this.o.kind, this.seed)
      this.frame = 0
      this.restTold = false
      const g = this.trails.getContext('2d') as Ctx
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.clearRect(0, 0, this.trails.width, this.trails.height)
    }
  }
  private told: ChalkScene | null = null

  /** What a sponge left of older drawings. */
  private smears(): void {
    const g = this.fixed.getContext('2d') as Ctx
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    const s = Math.max(this.w, this.h)
    for (let i = 0; i < 7; i++) {
      const x = this.w * noise(i * 3 + 1)
      const y = this.h * noise(i * 3 + 2)
      g.save()
      g.translate(x, y)
      g.rotate((noise(i * 3 + 3) - 0.5) * 0.7)
      g.scale(1, 0.16)
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, s * 0.34)
      grad.addColorStop(0, 'rgba(244,240,228,.045)')
      grad.addColorStop(1, 'rgba(244,240,228,0)')
      g.fillStyle = grad
      g.fillRect(-s, -s, 2 * s, 2 * s)
      g.restore()
    }
  }

  /** Lines that are finished go into the fixed layer, once. */
  private bake(t: number): void {
    if (this.done >= this.lines.length) return
    const g = this.fixed.getContext('2d') as Ctx
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    while (this.done < this.lines.length) {
      const l = this.lines[this.done]!
      if (l.at + l.take > t) break
      this.stroke(g, l, 1)
      this.done++
    }
  }

  private growing(t: number): void {
    if (t > TABLE_TIME + 0.2) return
    for (let i = this.done; i < this.lines.length; i++) {
      const l = this.lines[i]!
      if (l.at < t) this.stroke(this.ctx, l, (t - l.at) / l.take)
    }
  }

  private stroke(g: Ctx, l: Line, share: number): void {
    const p = l.pts.map((x) => this.view.to(x))
    this.chalk(g, p, WHITE, l.w * this.scale(), l.a, share, l.dash)
  }

  private scale(): number {
    return Math.max(0.72, Math.min(1.35, Math.min(this.w, this.h) / 760))
  }

  /**
   * One chalk line: grainy, a second thinner pass beside it where the stick wobbled, and a hand that does not draw with a
   * ruler. `share` of its length is drawn (0–1).
   */
  private chalk(g: Ctx, p: readonly (readonly number[])[], colour: string, w: number, a: number, share: number, dash?: boolean): void {
    let len = 0
    for (let i = 1; i < p.length; i++) len += Math.hypot(p[i]![0]! - p[i - 1]![0]!, p[i]![1]! - p[i - 1]![1]!)
    const ease = 1 - (1 - Math.min(1, Math.max(0, share))) ** 2
    let left = len * ease
    const path = new Path2D()
    const wob = (x: number, y: number) => [x + (noise(x * 0.021 + y * 0.013) - 0.5) * 1.3, y + (noise(y * 0.019 - x * 0.017 + 7) - 0.5) * 1.3] as const
    path.moveTo(...wob(p[0]![0]!, p[0]![1]!))
    for (let i = 1; i < p.length && left > 0; i++) {
      const [ax, ay] = p[i - 1] as [number, number]
      const [bx, by] = p[i] as [number, number]
      const d = Math.hypot(bx - ax, by - ay) || 1
      const k = Math.min(1, left / d)
      const n = Math.max(1, Math.ceil((d * k) / 26))
      for (let j = 1; j <= n; j++) path.lineTo(...wob(ax + ((bx - ax) * k * j) / n, ay + ((by - ay) * k * j) / n))
      left -= d
    }
    g.save()
    g.lineCap = g.lineJoin = 'round'
    g.setLineDash(dash ? [w * 4, w * 4] : [])
    g.strokeStyle = this.pattern(g, colour)
    g.globalAlpha *= a
    g.lineWidth = w
    g.stroke(path)
    g.globalAlpha *= 0.35
    g.lineWidth = w * 2.1
    g.stroke(path)
    g.restore()
  }

  /** Chalk leaves holes where the board is rough. */
  private pattern(g: Ctx, colour: string): CanvasPattern {
    const have = this.grain.get(colour)
    if (have) return have
    const s = 96
    const c = board(s, s)
    const x = c.getContext('2d') as Ctx
    const img = x.createImageData(s, s)
    const [r, gg, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16)) as [number, number, number]
    for (let i = 0; i < s * s; i++) {
      const n = noise(i * 1.37 + 0.5)
      const fine = noise(Math.floor((i % s) / 2) * 7.1 + Math.floor(i / s / 2) * 91.7)
      img.data[i * 4] = r
      img.data[i * 4 + 1] = gg
      img.data[i * 4 + 2] = b
      img.data[i * 4 + 3] = 255 * Math.min(1, Math.max(0.1, 0.35 + n * 0.75 - (fine > 0.74 ? 0.4 : 0)))
    }
    x.putImageData(img, 0, 0)
    const p = g.createPattern(c as CanvasImageSource, 'repeat')!
    // the grain stays as fine on a sharp screen
    p.setTransform?.(new DOMMatrix().scale(1 / Math.min(this.dpr, 1.5)))
    this.grain.set(colour, p)
    return p
  }

  /** The recording up to frame `to`, as lines on the cloth. */
  private trail(to: number): void {
    if (to <= this.frame) return
    const g = this.trails.getContext('2d') as Ctx
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    g.lineCap = 'round'
    for (const b of this.scene.balls) {
      const c = chalkOf(this.scene.kind, b.id)
      let from: readonly number[] | null = null
      for (let k = this.frame; k <= to; k += 1) {
        const o = k * 4
        if (!b.path[o + 3]) {
          if (k > 0 && b.path[o - 1]) this.gone(g, b.path[o - 4]!, b.path[o - 3]!, c.colour)
          break
        }
        const p = this.view.to([b.path[o]!, b.path[o + 1]!, 0])
        if (from && Math.hypot(p[0] - from[0]!, p[1] - from[1]!) > 0.4) {
          g.globalAlpha = b.id === 0 ? 0.62 : 0.5
          g.strokeStyle = this.pattern(g, c.colour)
          g.lineWidth = (b.id === 0 ? 2.1 : 1.7) * this.scale()
          g.beginPath()
          g.moveTo(from[0]!, from[1]!)
          g.lineTo(p[0], p[1])
          g.stroke()
          from = p
        } else from ??= p
      }
    }
    g.globalAlpha = 1
    this.frame = to
  }

  /** A ball fell: a few quick ticks round its pocket. */
  private gone(g: Ctx, x: number, y: number, colour: string): void {
    const pocket = this.scene.table.pockets.reduce((a, b) => (Math.hypot(b.c.x - x, b.c.y - y) < Math.hypot(a.c.x - x, a.c.y - y) ? b : a))
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * 2 * Math.PI + noise(k + x) * 0.3
      const at = (r: number): P3 => [pocket.c.x + Math.cos(a) * r, pocket.c.y + Math.sin(a) * r, 0.05]
      this.chalk(g, [this.view.to(at(pocket.r * 1.5)), this.view.to(at(pocket.r * (1.95 + noise(k * 3 + y) * 0.6)))], colour, 2 * this.scale(), 0.95, 1)
    }
  }

  private cue(b: number): void {
    if (b < CUE_AT) return
    const { ctx } = this
    const back = b < STRIKE_AT - 0.42 ? 0.02 : b < STRIKE_AT - 0.1 ? 0.02 + 0.2 * smooth((b - STRIKE_AT + 0.42) / 0.32) : Math.max(-0.05, 0.22 - 0.24 * ((b - STRIKE_AT + 0.1) / 0.1) ** 2)
    const fade = b < STRIKE_AT ? 1 : Math.max(0, 1 - (b - STRIKE_AT - 0.15) / 0.35)
    if (fade <= 0) return
    ctx.save()
    ctx.globalAlpha = fade
    const share = (b - CUE_AT) / 0.34
    cueLines(this.scene, back).forEach((l, i) => {
      const p = l.map((x) => this.view.to(x))
      if (i === 0 && share >= 1) {
        ctx.fillStyle = this.o.cloth
        ctx.beginPath()
        for (const q of p) ctx.lineTo(q[0], q[1])
        ctx.fill()
      }
      if (i === 0 || share > 0.8) this.chalk(ctx, p, i === 0 ? '#e9c79a' : WHITE, (i === 0 ? 1.9 : 1.5) * this.scale(), 0.95, i === 0 ? share : 1)
    })
    // where it will go
    if (b < STRIKE_AT) {
      const { from, dir } = this.scene.cue
      const reach = Math.min(1, Math.max(0, (b - CUE_AT - 0.25) / 0.3)) * this.scene.table.length * 0.42
      if (reach > 0.1) this.chalk(ctx, [this.view.to([from[0] + dir.x * 0.05, from[1] + dir.y * 0.05, 0]), this.view.to([from[0] + dir.x * reach, from[1] + dir.y * reach, 0])], WHITE, 1.2 * this.scale(), 0.5, 1, true)
    }
    ctx.restore()
  }

  private balls(b: number, play: number, alpha: number): void {
    const { scene, view, ctx } = this
    const at = Math.max(0, Math.min(scene.frames - 1, play / scene.dt))
    const k = Math.floor(at)
    const u = at - k
    const list = scene.balls
      .map((x, i) => {
        const o = k * 4
        const n = Math.min(scene.frames - 1, k + 1) * 4
        const mix = (c: number) => x.path[o + c]! + (x.path[n + c]! - x.path[o + c]!) * u
        return { id: x.id, i, there: x.path[o + 3]! > 0, p: view.to([mix(0), mix(1), mix(2) + scene.table.R]) }
      })
      .filter((x) => x.there)
      .sort((x, y) => y.p[2] - x.p[2])
    for (const x of list) {
      // drawn one after the other, each with a little too much swing
      const s = this.o.still ? 1 : (b - BALLS_AT - x.i * 0.026) / 0.2
      if (s <= 0) continue
      const pop = s >= 1 ? 1 : 1 + 2.2 * (s - 1) ** 3 + 1.2 * (s - 1) ** 2
      const r = ((scene.table.R * view.f) / x.p[2]) * Math.max(0, pop)
      ctx.globalAlpha = alpha
      this.ball(x.p[0], x.p[1], r, x.id)
    }
    ctx.globalAlpha = 1
  }

  private ball(x: number, y: number, r: number, id: number): void {
    const { ctx } = this
    if (r < 0.5) return
    const c = chalkOf(this.scene.kind, id)
    const line = Math.max(1, Math.min(2.2, r * 0.17))
    const keep = ctx.globalAlpha
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.fillStyle = this.o.cloth
    ctx.fill()
    const colour = this.pattern(ctx, c.colour)
    ctx.save()
    ctx.clip()
    ctx.fillStyle = colour
    ctx.globalAlpha = keep * (id === 0 ? 0.92 : c.dark ? 0.14 : 0.8)
    if (c.stripe) ctx.fillRect(x - r, y - r * 0.46, 2 * r, r * 0.92)
    else ctx.fillRect(x - r, y - r, 2 * r, 2 * r)
    // the light from above, left out by the chalk
    ctx.globalAlpha = keep * 0.5
    ctx.strokeStyle = '#fffdf4'
    ctx.lineWidth = line
    ctx.beginPath()
    ctx.arc(x, y, r * 0.62, Math.PI * 1.1, Math.PI * 1.5)
    ctx.stroke()
    ctx.restore()
    ctx.globalAlpha = keep
    ctx.strokeStyle = c.stripe ? this.pattern(ctx, WHITE) : colour
    ctx.lineWidth = line
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.stroke()
  }
}

const tableOrder = (l: Line[]): Line[] => [...l]
const smooth = (x: number): number => {
  const k = Math.min(1, Math.max(0, x))
  return k * k * (3 - 2 * k)
}
/** A fixed random number (0–1) for `x`. */
export function noise(x: number): number {
  const s = Math.sin(x * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}
