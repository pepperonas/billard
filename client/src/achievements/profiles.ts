import { cleanStats, emptyStats, mergeStats, type Stats } from './stats.ts'
import { ACHIEVEMENTS, reached } from './defs.ts'

/**
 * A player profile on this device: the name shown on the scoreboard is its key (every name typed in the start menu is
 * a profile; the default name too). Counters and unlocked achievements (key → ISO date of the unlock) live with it.
 */
export type Profile = { name: string; created: string; updated: number; stats: Stats; unlocked: Record<string, string>; cams: string[]; lastDay: string }
export const PROFILES_KEY = 'billard-profiles'
/** Names deleted on this device (name → time), so the account's copy is deleted too at the next sync. */
export const DELETED_KEY = 'billard-profiles-deleted'
export const PROFILES_MAX = 24
const NAME_MAX = 16
const KEYS = new Set(ACHIEVEMENTS.map((a) => a.key))

export const newProfile = (name: string, now: Date): Profile => ({ name, created: now.toISOString(), updated: now.getTime(), stats: emptyStats(), unlocked: {}, cams: [], lastDay: '' })

const isDate = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v))

/** One profile from untrusted JSON, or null (no usable name). Unknown achievements, bad dates and bad counters are dropped one by one. */
export function cleanProfile(x: unknown): Profile | null {
  if (!x || typeof x !== 'object') return null
  const o = x as Record<string, unknown>
  const name = typeof o.name === 'string' ? o.name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : ''
  if (!name) return null
  const unlocked: Record<string, string> = {}
  if (o.unlocked && typeof o.unlocked === 'object')
    for (const [k, v] of Object.entries(o.unlocked as Record<string, unknown>)) if (KEYS.has(k) && isDate(v)) unlocked[k] = v
  const cams = Array.isArray(o.cams) ? [...new Set(o.cams.filter((c): c is string => typeof c === 'string' && c.length <= 12))].slice(0, 16) : []
  return {
    name,
    created: isDate(o.created) ? o.created : new Date(0).toISOString(),
    updated: typeof o.updated === 'number' && Number.isFinite(o.updated) ? o.updated : 0,
    stats: cleanStats(o.stats),
    unlocked,
    cams,
    lastDay: typeof o.lastDay === 'string' && /^\d{8}$/.test(o.lastDay) ? o.lastDay : '',
  }
}

/** The profile list from untrusted JSON: each entry cleaned, duplicates by name (case-insensitive) merged, at most PROFILES_MAX. */
export function cleanProfiles(x: unknown): Profile[] {
  const out: Profile[] = []
  if (!Array.isArray(x)) return out
  for (const e of x) {
    const p = cleanProfile(e)
    if (!p) continue
    const i = out.findIndex((q) => same(q.name, p.name))
    if (i >= 0) out[i] = mergeProfile(out[i]!, p)
    else if (out.length < PROFILES_MAX) out.push(p)
  }
  return out
}

export const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase()

/**
 * Two copies of one profile (two devices, or this device and the account): counters per field the larger, achievements
 * the union with the earlier date, cameras the union, name/last day of the copy changed last. Pure, order-free in its result.
 */
export function mergeProfile(a: Profile, b: Profile): Profile {
  const [older, newer] = b.updated > a.updated ? [a, b] : [b, a]
  const unlocked: Record<string, string> = { ...older.unlocked }
  for (const [k, d] of Object.entries(newer.unlocked)) if (!unlocked[k] || Date.parse(d) < Date.parse(unlocked[k]!)) unlocked[k] = d
  return {
    name: newer.name,
    created: Date.parse(a.created) <= Date.parse(b.created) ? a.created : b.created,
    updated: newer.updated,
    stats: mergeStats(a.stats, b.stats),
    unlocked,
    cams: [...new Set([...a.cams, ...b.cams])].slice(0, 16),
    lastDay: a.lastDay > b.lastDay ? a.lastDay : b.lastDay,
  }
}

/** Two lists merged by name (the account's and this device's). */
export function mergeLists(a: readonly Profile[], b: readonly Profile[]): Profile[] {
  return cleanProfiles([...a, ...b].map((p) => ({ ...p })))
}

/** Achievements the counters reach that the profile has not got yet; marks them unlocked at `now` and returns their keys. */
export function award(p: Profile, now: Date): string[] {
  const fresh = reached(p.stats).filter((k) => !p.unlocked[k])
  for (const k of fresh) p.unlocked[k] = now.toISOString()
  return fresh
}

/** The profile store: localStorage (try/catch, a private window works without), a change callback for the account sync. */
export class ProfileStore {
  list: Profile[]
  deleted: Record<string, number> = {}
  private listeners: (() => void)[] = []
  constructor(private storage: Storage | null) {
    let raw: unknown = null
    let dead: unknown = null
    try {
      const s = storage?.getItem(PROFILES_KEY)
      raw = s ? JSON.parse(s) : null
      const d = storage?.getItem(DELETED_KEY)
      dead = d ? JSON.parse(d) : null
    } catch {
      raw = null
    }
    this.list = cleanProfiles(raw)
    if (dead && typeof dead === 'object' && !Array.isArray(dead))
      for (const [n, t] of Object.entries(dead as Record<string, unknown>)) if (typeof t === 'number' && Number.isFinite(t) && n.length <= 16) this.deleted[n] = t
  }
  find(name: string): Profile | null {
    return this.list.find((p) => same(p.name, name)) ?? null
  }
  /** The profile of this name, made when it is new (the oldest-touched one gives way past PROFILES_MAX). */
  get(name: string, now: Date): Profile {
    const f = this.find(name)
    if (f) return f
    const p = newProfile(name, now)
    if (this.list.length >= PROFILES_MAX) {
      let o = 0
      for (let i = 1; i < this.list.length; i++) if (this.list[i]!.updated < this.list[o]!.updated) o = i
      this.list.splice(o, 1)
    }
    this.list.push(p)
    return p
  }
  /** Adds a new player profile by name; returns null if empty or already taken. */
  create(name: string, now: Date = new Date()): Profile | null {
    const n = name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
    if (!n || this.find(n)) return null
    const p = this.get(n, now)
    this.save()
    return p
  }
  remove(name: string): void {
    const p = this.find(name)
    this.list = this.list.filter((q) => !same(q.name, name))
    if (p) this.deleted[p.name] = Math.max(Date.now(), p.updated + 1)
    this.save()
  }
  rename(from: string, to: string): boolean {
    const p = this.find(from)
    const n = to.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
    if (!p || !n || (this.find(n) && !same(n, from))) return false
    p.name = n
    p.updated = Date.now()
    this.save()
    return true
  }
  /** The account's merged state replaces this device's (after a sync); deletions it knows are done. */
  replace(list: Profile[]): void {
    this.list = cleanProfiles(list)
    this.deleted = {}
    this.save(false)
  }
  save(notify = true): void {
    try {
      this.storage?.setItem(PROFILES_KEY, JSON.stringify(this.list))
      this.storage?.setItem(DELETED_KEY, JSON.stringify(this.deleted))
    } catch {
      /* storage full or blocked: the profiles live on for this visit */
    }
    if (notify) for (const l of this.listeners) l()
  }
  onChange(f: () => void): () => void {
    this.listeners.push(f)
    return () => {
      const i = this.listeners.indexOf(f)
      if (i >= 0) this.listeners.splice(i, 1)
    }
  }
}
