import type { DecideReason, EightOption, EightRules, Game, GameKind, PlayInput, PlayReason, Player, PotEntry, SnookerOption } from '../game/index.ts'

/** Larger messages are refused; nothing a client sends legitimately comes near. */
export const MAX_MESSAGE = 4096
/** Letters and digits without 0/O, 1/I/L, which are mistaken for each other when read aloud or typed. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE_LENGTH = 6
/** Longest accepted display name, in characters. */
export const NAME_MAX = 20
const TOKEN_MAX = 64
/** Longest build version a client may send (`v`): its content hash (tools/build-id.ts), or a label such as "dev". */
export const VERSION_MAX = 32
const VERSION_RE = /^[0-9a-z.-]+$/

export type Clock = { seat: Player; leftMs: number; kind: 'shot' | 'decide' } | null

export type NetError =
  | 'badMessage'
  | 'noRoom'
  | 'roomFull'
  | 'badToken'
  | 'notYourTurn'
  | 'staleShot'
  | 'tooMany'
  | 'over'
  /** A stroke less than a second after the room's previous one (server/rooms.ts MIN_SHOT_GAP_MS); nothing changed. */
  | 'tooFast'
  /**
   * The client's build version (`v` of create / join / resume) is not the server's, or missing (a client from before
   * the version check): nothing changed, the page must be reloaded to play.
   */
  | 'version'
  | PlayReason
  | DecideReason

export type Option = EightOption | SnookerOption
export type RoomLocation = 'club' | 'miami' | 'dive'

/**
 * Live turn preview relayed from the active player to the opponent (never authoritative, never carries secret
 * cheat trajectories): lets the opponent watch live aiming, cue pullback, spin, ball-in-hand moves and pocket calls.
 */
export type LivePose = {
  phase: 'aim' | 'place' | 'call'
  dir?: { x: number; y: number }
  back?: number
  a?: number
  b?: number
  elev?: number
  place?: { x: number; y: number }
  call?: number | null
}

/**
 * `v` on create / join / resume: the client's build version (client/src/net/version.ts, the same value the server is
 * built with); a different one is answered with `error version`.
 */
export type ClientMsg =
  /** `eightRules`: the 8-ball rules the creator picked (absent = WPA; ignored for snooker); `location`: host room theme. */
  | { t: 'create'; v: string; kind: GameKind; name: string; eightRules?: EightRules; location?: RoomLocation }
  | { t: 'join'; v: string; code: string; name: string }
  | { t: 'resume'; v: string; code: string; token: string }
  | { t: 'shot'; shotNo: number; input: PlayInput }
  | { t: 'decide'; shotNo: number; option: Option }
  | { t: 'live'; pose: LivePose }
  /** Asks the server for a `state`. */
  | { t: 'sync' }
  | { t: 'rematch' }
  | { t: 'leave' }

export type ServerMsg =
  /** `eightRules`: the room's 8-ball rules (8-ball rooms only), `location`: host's room/table theme. */
  | { t: 'room'; code: string; seat: Player; token: string; kind: GameKind; eightRules?: EightRules; location?: RoomLocation }
  /**
   * `eightRules` (8-ball only) echoes the rules the server built `game` with; the game's rules state carries the same
   * (`variant`), and that is what the client plays and hashes with — the server is the authority.
   */
  | { t: 'start'; game: Game; names: [string, string]; seat: Player; clock: Clock; pots: PotEntry[]; eightRules?: EightRules; location?: RoomLocation }
  | { t: 'shot'; shotNo: number; seat: Player; input: PlayInput; hash: string; auto: boolean; clock: Clock }
  | { t: 'decided'; shotNo: number; seat: Player; option: Option; hash: string; auto: boolean; clock: Clock }
  | { t: 'live'; seat: Player; pose: LivePose }
  /**
   * Resume and resync. `pots` (also in `start`): the frame's strokes that potted balls, oldest first, for the trays (a
   * page that reloaded has no log of its own).
   */
  | { t: 'state'; game: Game; names: [string, string]; seat: Player; clock: Clock; pots: PotEntry[]; location?: RoomLocation }
  | { t: 'away'; seat: Player; until: number }
  | { t: 'back'; seat: Player }
  | { t: 'over'; winner: Player; forfeit: boolean }
  /** A request to the other player. */
  | { t: 'rematch'; seat: Player }
  /** The other player left the room after the frame was over (no rematch with them any more). */
  | { t: 'left'; seat: Player }
  | { t: 'error'; reason: NetError }

const OPTION_LIST = [
  'acceptTable', 'reBreakSelf', 'reBreakOpponent', 'spotEightAndShoot', 'reRack', 'bihKitchen',
  'playOn', 'putBack', 'replace', 'freeBall',
] as const
/** Compile-time check: the list is exactly `EightOption | SnookerOption` (a missing or extra option fails `tsc`). */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const optionsExact: Same<(typeof OPTION_LIST)[number], Option> = true
void optionsExact
const OPTIONS: ReadonlySet<string> = new Set(OPTION_LIST)

export function makeCode(random: () => number): string {
  let c = ''
  for (let i = 0; i < CODE_LENGTH; i++) {
    const i2 = Math.min(CODE_ALPHABET.length - 1, Math.floor(random() * CODE_ALPHABET.length))
    c += CODE_ALPHABET[i2]
  }
  return c
}

/** Control, format-ish and bidi characters: invisible or able to reorder what is shown around them. */
const HIDDEN = /[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/gu

/** A display name: hidden characters dropped, whitespace collapsed and trimmed, capped at 20 characters. "" if nothing is left. */
export function cleanName(s: unknown): string {
  if (typeof s !== 'string') return ''
  const t = s.replace(HIDDEN, '').replace(/\s+/g, ' ').trim()
  return Array.from(t).slice(0, NAME_MAX).join('').trim()
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const nat = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
/** True if the own keys of `o` are all among `allowed` (own keys include a parsed "__proto__"). */
const only = (o: Record<string, unknown>, allowed: readonly string[]) => Object.keys(o).every((k) => allowed.includes(k))

function vec(v: unknown): { x: number; y: number } | null {
  if (!isObj(v) || !only(v, ['x', 'y']) || !num(v.x) || !num(v.y)) return null
  return { x: v.x, y: v.y }
}

function parseInput(v: unknown): PlayInput | null {
  if (!isObj(v) || !only(v, ['shot', 'place', 'call', 'nominate'])) return null
  const s = v.shot
  if (!isObj(s) || !only(s, ['dir', 'power', 'a', 'b', 'elev'])) return null
  const dir = vec(s.dir)
  if (!dir || !num(s.power) || !num(s.a) || !num(s.b) || !num(s.elev)) return null
  const out: PlayInput = { shot: { dir, power: s.power, a: s.a, b: s.b, elev: s.elev } }
  if (Object.hasOwn(v, 'place')) {
    const p = vec(v.place)
    if (!p) return null
    out.place = p
  }
  if (Object.hasOwn(v, 'call')) {
    if (!num(v.call)) return null
    out.call = v.call
  }
  if (Object.hasOwn(v, 'nominate')) {
    if (!num(v.nominate)) return null
    out.nominate = v.nominate
  }
  return out
}

function parseLivePose(v: unknown): LivePose | null {
  if (!isObj(v) || !only(v, ['phase', 'dir', 'back', 'a', 'b', 'elev', 'place', 'call'])) return null
  if (v.phase !== 'aim' && v.phase !== 'place' && v.phase !== 'call') return null
  const out: LivePose = { phase: v.phase }
  if (Object.hasOwn(v, 'dir') && v.dir !== undefined) {
    const dir = vec(v.dir)
    if (!dir) return null
    out.dir = dir
  }
  if (Object.hasOwn(v, 'back') && v.back !== undefined) {
    if (!num(v.back)) return null
    out.back = Math.max(0, Math.min(0.6, v.back))
  }
  if (Object.hasOwn(v, 'a') && v.a !== undefined) {
    if (!num(v.a)) return null
    out.a = Math.max(-1, Math.min(1, v.a))
  }
  if (Object.hasOwn(v, 'b') && v.b !== undefined) {
    if (!num(v.b)) return null
    out.b = Math.max(-1, Math.min(1, v.b))
  }
  if (Object.hasOwn(v, 'elev') && v.elev !== undefined) {
    if (!num(v.elev)) return null
    out.elev = Math.max(0, Math.min(Math.PI / 2, v.elev))
  }
  if (Object.hasOwn(v, 'place') && v.place !== undefined) {
    const place = vec(v.place)
    if (!place) return null
    out.place = place
  }
  if (Object.hasOwn(v, 'call') && v.call !== undefined) {
    if (v.call !== null && (!Number.isSafeInteger(v.call) || (v.call as number) < 0 || (v.call as number) > 5)) return null
    out.call = v.call as number | null
  }
  return out
}

const validVersion = (v: unknown): v is string => typeof v === 'string' && v.length <= VERSION_MAX && VERSION_RE.test(v)
const HELLO: readonly unknown[] = ['create', 'join', 'resume']

/**
 * True for a hello (create / join / resume) whose `v` is missing or malformed: the server answers it with `error
 * version` instead of `badMessage`, so a page from before the version check is told to reload.
 */
export function versionRefused(raw: string): boolean {
  if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) return false
  try {
    const m: unknown = JSON.parse(raw)
    return isObj(m) && HELLO.includes(m.t) && !validVersion(m.v)
  } catch {
    return false
  }
}

const validCode = (c: unknown): c is string =>
  typeof c === 'string' && c.length === CODE_LENGTH && Array.from(c).every((ch) => CODE_ALPHABET.includes(ch))

/**
 * Parses an untrusted client message. Shape only: legality stays with `play` / `decide`.
 * Returns null for anything oversized, unparsable, of unknown kind, with wrong types,
 * non-finite numbers or keys that do not belong. The result is built fresh, never spread from the input.
 */
export function parseClient(raw: string): ClientMsg | null {
  if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) return null
  let m: unknown
  try {
    m = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isObj(m)) return null
  switch (m.t) {
    case 'create': {
      if (!only(m, ['t', 'v', 'kind', 'name', 'eightRules', 'location']) || !validVersion(m.v) || (m.kind !== '8ball' && m.kind !== 'snooker') || typeof m.name !== 'string') return null
      const out: ClientMsg = { t: 'create', v: m.v, kind: m.kind, name: cleanName(m.name) }
      if (Object.hasOwn(m, 'eightRules')) {
        if (m.eightRules !== 'wpa' && m.eightRules !== 'pub') return null
        out.eightRules = m.eightRules
      }
      if (Object.hasOwn(m, 'location')) {
        if (m.location !== 'club' && m.location !== 'miami' && m.location !== 'dive') return null
        out.location = m.location
      }
      return out
    }
    case 'join':
      if (!only(m, ['t', 'v', 'code', 'name']) || !validVersion(m.v) || !validCode(m.code) || typeof m.name !== 'string') return null
      return { t: 'join', v: m.v, code: m.code, name: cleanName(m.name) }
    case 'resume':
      if (!only(m, ['t', 'v', 'code', 'token']) || !validVersion(m.v) || !validCode(m.code)) return null
      if (typeof m.token !== 'string' || m.token.length > TOKEN_MAX || !/^[A-Za-z0-9_-]+$/.test(m.token)) return null
      return { t: 'resume', v: m.v, code: m.code, token: m.token }
    case 'shot': {
      if (!only(m, ['t', 'shotNo', 'input']) || !nat(m.shotNo)) return null
      const input = parseInput(m.input)
      return input ? { t: 'shot', shotNo: m.shotNo, input } : null
    }
    case 'decide':
      if (!only(m, ['t', 'shotNo', 'option']) || !nat(m.shotNo)) return null
      if (typeof m.option !== 'string' || !OPTIONS.has(m.option)) return null
      return { t: 'decide', shotNo: m.shotNo, option: m.option as Option }
    case 'live': {
      if (!only(m, ['t', 'pose'])) return null
      const pose = parseLivePose(m.pose)
      return pose ? { t: 'live', pose } : null
    }
    case 'sync':
    case 'rematch':
    case 'leave':
      return only(m, ['t']) ? { t: m.t } : null
    default:
      return null
  }
}
