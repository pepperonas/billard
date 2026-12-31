import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AccountStore, cleanTombs, cookieNames, createApi, googleClaims, googleSub, MAX_DEVICES, mergeSync, type GoogleConfig } from '../../server/accounts.ts'
import { start, type Running } from '../../server/index.ts'
import { cleanProfiles, newProfile, type Profile } from '../../client/src/achievements/profiles.ts'

const CLIENT = 'test-client.apps.googleusercontent.com'
const idToken = (p: Record<string, unknown>) => `x.${Buffer.from(JSON.stringify(p)).toString('base64url')}.y`
const prof = (name: string, o: Partial<Profile> = {}): Profile => ({ ...newProfile(name, new Date('2026-12-01T00:00:00Z')), ...o })

let dir: string
const running: Running[] = []
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'pool-acct-'))
  mkdirSync(join(dir, 'site'))
  writeFileSync(join(dir, 'site', 'index.html'), '<!doctype html>')
})
afterAll(async () => {
  for (const s of running) await s.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('account store', () => {
  it('signs in by sub (one account per sub), keys only as hashes, at most MAX_DEVICES keys', () => {
    const st = new AccountStore(':memory:')
    const a = st.signIn('sub-1', 1)
    const b = st.signIn('sub-1', 2)
    expect(a.account).toBe(b.account)
    expect(st.byKey(a.key)).toBe(a.account)
    expect(st.byKey('nope-nope-nope-nope-nope')).toBeNull()
    const raw = JSON.stringify(st.db.prepare('SELECT * FROM device_keys').all())
    expect(raw).not.toContain(a.key)
    for (let i = 0; i < MAX_DEVICES + 3; i++) st.signIn('sub-1', 10 + i)
    expect((st.db.prepare('SELECT COUNT(*) AS n FROM device_keys').get() as { n: number }).n).toBe(MAX_DEVICES)
    expect(st.byKey(a.key)).toBeNull()
    st.signOut(b.key)
    expect(st.byKey(b.key)).toBeNull()
  })
  it('sync merges two devices and keeps a deletion', () => {
    const st = new AccountStore(':memory:')
    const { account } = st.signIn('s', 1)
    const pc = prof('Ana', { stats: { ...prof('x').stats, pots: 5 }, unlocked: { firstPot: '2026-12-01T00:00:00.000Z' }, updated: 10 })
    st.sync(account, [pc, prof('Bo', { updated: 10 })], {}, 100)
    const phone = prof('ana', { stats: { ...prof('x').stats, wins: 2 }, updated: 20 })
    const r = st.sync(account, [phone], { Bo: 50 }, 200)
    expect(r.profiles.map((p) => p.name)).toEqual(['ana'])
    expect(r.profiles[0]!.stats).toMatchObject({ pots: 5, wins: 2 })
    expect(r.profiles[0]!.unlocked.firstPot).toBeDefined()
    // an older copy of the deleted profile does not come back, a newer one does
    expect(st.sync(account, [prof('Bo', { updated: 40 })], {}, 300).profiles.some((p) => p.name === 'Bo')).toBe(false)
    expect(st.sync(account, [prof('Bo', { updated: 60 })], {}, 400).profiles.some((p) => p.name === 'Bo')).toBe(true)
  })
  it('an older page uploads a profile without games: the account keeps them; two devices join theirs', () => {
    const st = new AccountStore(':memory:')
    const { account } = st.signIn('s', 1)
    const g = (id: string, at: number) => [id, at, 0, 1, 1, 7, 20, 1, 4, 300] as const
    st.sync(account, [prof('Ana', { updated: 10, history: [g('game-a', 1_796_000_000)] })], {}, 100)
    const { history: _h, since: _s, ...old } = prof('Ana', { updated: 20 })
    expect(st.sync(account, cleanProfiles([old]), {}, 200).profiles[0]!.history).toEqual([g('game-a', 1_796_000_000)])
    const both = st.sync(account, [prof('Ana', { updated: 30, history: [g('game-b', 1_796_000_100)] })], {}, 300).profiles[0]!
    expect(both.history.map((r) => r[0])).toEqual(['game-b', 'game-a'])
  })
  it('mergeSync / cleanTombs drop junk', () => {
    expect(cleanTombs({ ok: 3, '': 1, bad: 'x', ['x'.repeat(30)]: 1 })).toEqual({ ok: 3 })
    expect(mergeSync([], [prof('A', { updated: 1 })], { a: 5 })).toEqual([])
  })
  it('behind the proxy the cookies carry the __Host- prefix (Secure, Path=/, no Domain): no sibling site can plant them', async () => {
    expect(cookieNames(true)).toEqual({ acct: '__Host-billard_acct', state: '__Host-billard_gstate' })
    const api = createApi({ store: new AccountStore(':memory:'), google: { clientId: CLIENT, secret: 's' }, secure: true })
    const headers: Record<string, unknown> = {}
    const res = { headersSent: false, writeHead: (_s: number, h: Record<string, unknown>) => Object.assign(headers, h), end: () => {} }
    await api({ url: '/api/google/start', method: 'GET', headers: { host: 'billard.celox.io' } } as never, res as never, '1.2.3.4')
    const c = String(headers['set-cookie'])
    expect(c).toMatch(/^__Host-billard_gstate=[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/)
    expect(String(headers.location)).toContain(encodeURIComponent('https://billard.celox.io/api/google/callback'))
  })
  it('googleSub checks issuer, audience, expiry and the sub', () => {
    const ok = { iss: 'https://accounts.google.com', aud: CLIENT, exp: 2000, sub: '1234567890' }
    expect(googleSub(idToken(ok), CLIENT, 1000)).toBe('1234567890')
    expect(googleSub(idToken({ ...ok, aud: 'other' }), CLIENT, 1000)).toBeNull()
    expect(googleSub(idToken({ ...ok, iss: 'evil' }), CLIENT, 1000)).toBeNull()
    expect(googleSub(idToken({ ...ok, exp: 10 }), CLIENT, 1000)).toBeNull()
    expect(googleSub(idToken({ ...ok, sub: 'a b' }), CLIENT, 1000)).toBeNull()
    expect(googleSub('garbage', CLIENT, 1000)).toBeNull()
    expect(googleClaims(idToken({ ...ok, email: 'someone@example.com', email_verified: true }), CLIENT, 1000)).toEqual({ sub: '1234567890', vip: false })
    expect(googleClaims(idToken({ ...ok, email: 'someone@example.com', email_verified: false }), CLIENT, 1000)).toEqual({ sub: '1234567890', vip: false })
    const st = new AccountStore(':memory:')
    const a = st.signIn('sub-vip', 1, true)
    expect(st.get(a.account)?.vip).toBe(true)
    st.signIn('sub-vip', 2, false)
    expect(st.get(a.account)?.vip).toBe(false)
  })
})

describe('account API', () => {
  const seen: { body: string }[] = []
  const google: GoogleConfig = {
    clientId: CLIENT,
    secret: 'sec',
    fetch: async (_u, init) => {
      seen.push({ body: init.body })
      const p = new URLSearchParams(init.body)
      if (p.get('code') === 'bad') return { ok: false, json: async () => ({}) }
      return { ok: true, json: async () => ({ id_token: idToken({ iss: 'https://accounts.google.com', aud: CLIENT, exp: 9e9, sub: p.get('code') === 'other' ? 'sub-b' : 'sub-a' }) }) }
    },
  }
  async function boot(g: GoogleConfig | null = google): Promise<Running> {
    const s = await start({ port: 0, root: join(dir, 'site'), db: ':memory:', google: g })
    running.push(s)
    return s
  }
  const base = (s: Running) => `http://127.0.0.1:${s.port}`
  const cookieOf = (r: Response, name: string) => (r.headers.getSetCookie().find((c) => c.startsWith(name + '=')) ?? '').split(';')[0]!
  async function signIn(s: Running, code = 'good') {
    const st = await fetch(`${base(s)}/api/google/start`, { redirect: 'manual' })
    expect(st.status).toBe(302)
    const loc = new URL(st.headers.get('location')!)
    expect(loc.origin + loc.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(loc.searchParams.get('scope')).toBe('openid email')
    expect(loc.searchParams.get('code_challenge_method')).toBe('S256')
    const state = loc.searchParams.get('state')!
    const cb = await fetch(`${base(s)}/api/google/callback?state=${state}&code=${code}`, { redirect: 'manual', headers: { cookie: cookieOf(st, 'billard_gstate') } })
    return { cb, cookie: cookieOf(cb, 'billard_acct'), state, gcookie: cookieOf(st, 'billard_gstate') }
  }
  const write = (s: Running, method: string, path: string, cookie: string, body?: unknown, origin = base(s)) =>
    fetch(`${base(s)}${path}`, { method, headers: { cookie, origin, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })

  it('off without credentials: /api/google says so, start is 404', async () => {
    const s = await boot(null)
    expect(await (await fetch(`${base(s)}/api/google`)).json()).toEqual({ enabled: false })
    expect((await fetch(`${base(s)}/api/google/start`, { redirect: 'manual' })).status).toBe(404)
  })
  it('sign in with PKCE, sync, export, sign out', async () => {
    const s = await boot()
    expect(await (await fetch(`${base(s)}/api/google`)).json()).toEqual({ enabled: true })
    const { cb, cookie } = await signIn(s)
    expect(cb.status).toBe(302)
    expect(cb.headers.get('location')).toBe('/?account=signedin')
    expect(cb.headers.getSetCookie().find((c) => c.startsWith('billard_acct='))).toMatch(/HttpOnly; SameSite=Lax/)
    expect(seen.at(-1)!.body).toMatch(/code_verifier=/)
    expect(await (await fetch(`${base(s)}/api/me`, { headers: { cookie } })).json()).toMatchObject({ signedIn: true, profiles: [] })
    const put = await write(s, 'PUT', '/api/profiles', cookie, { profiles: [prof('Ana', { stats: { ...prof('x').stats, pots: 3 }, history: [['game-a', 1_796_000_000, 1, 5, 1, 7, 20, 1, 44, 300], 'junk'] as unknown as Profile['history'] })], tombstones: {} })
    expect(put.status).toBe(200)
    expect(((await put.json()) as { profiles: Profile[] }).profiles[0]!.stats.pots).toBe(3)
    const ex = await fetch(`${base(s)}/api/me/export`, { headers: { cookie } })
    expect(ex.headers.get('content-disposition')).toMatch(/attachment/)
    const exported = JSON.stringify(await ex.json())
    expect(exported).not.toMatch(/sub-a/)
    // the games in words, not as rows; the junk row did not get in
    expect(exported).toMatch(/"games":\[\{[^\]]*"snooker"/)
    expect(exported).not.toMatch(/junk|"history"/)
    expect((await write(s, 'POST', '/api/logout', cookie, {})).status).toBe(200)
    expect(await (await fetch(`${base(s)}/api/me`, { headers: { cookie } })).json()).toEqual({ signedIn: false })
  })
  it('refuses a foreign origin, non-JSON, a state without its cookie, a reused state, a failed exchange', async () => {
    const s = await boot()
    const { cookie, state, gcookie } = await signIn(s)
    expect((await write(s, 'PUT', '/api/profiles', cookie, { profiles: [] }, 'https://evil.example')).status).toBe(403)
    expect((await fetch(`${base(s)}/api/profiles`, { method: 'PUT', headers: { cookie, origin: base(s), 'content-type': 'text/plain' }, body: '{}' })).status).toBe(415)
    // the state was used once
    const again = await fetch(`${base(s)}/api/google/callback?state=${state}&code=good`, { redirect: 'manual', headers: { cookie: gcookie } })
    expect(again.headers.get('location')).toBe('/?account=error')
    const st = await fetch(`${base(s)}/api/google/start`, { redirect: 'manual' })
    const st2 = new URL(st.headers.get('location')!).searchParams.get('state')!
    const noCookie = await fetch(`${base(s)}/api/google/callback?state=${st2}&code=good`, { redirect: 'manual' })
    expect(noCookie.headers.get('location')).toBe('/?account=error')
    const { cb } = await signIn(s, 'bad')
    expect(cb.headers.get('location')).toBe('/?account=error')
    expect((await write(s, 'PUT', '/api/profiles', 'billard_acct=xxxxxxxxxxxxxxxxxxxxxxxx', { profiles: [] })).status).toBe(401)
  })
  it('delete the account: its data is gone, another account untouched', async () => {
    const s = await boot()
    const a = await signIn(s)
    const b = await signIn(s, 'other')
    await write(s, 'PUT', '/api/profiles', b.cookie, { profiles: [prof('Bo')] })
    expect((await write(s, 'DELETE', '/api/me', a.cookie)).status).toBe(200)
    expect(await (await fetch(`${base(s)}/api/me`, { headers: { cookie: a.cookie } })).json()).toEqual({ signedIn: false })
    expect(((await (await fetch(`${base(s)}/api/me`, { headers: { cookie: b.cookie } })).json()) as { profiles: Profile[] }).profiles.length).toBe(1)
  })
})
