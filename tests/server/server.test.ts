import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { aiMove } from '../../shared/ai/index.ts'
import { gameHash, play } from '../../shared/game/index.ts'
import type { ClientMsg, ServerMsg } from '../../shared/net/index.ts'
import { CSP } from '../../server/csp.ts'
import { MAX_PER_ADDRESS, main, runEntry, start, type Running } from '../../server/index.ts'

let dir: string
let srv: Running
const running: Running[] = []

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'pool-server-'))
  mkdirSync(join(dir, 'site', 'assets', 'env'), { recursive: true })
  writeFileSync(join(dir, 'site', 'index.html'), '<!doctype html><title>pool</title>')
  writeFileSync(join(dir, 'site', 'assets', 'index-AbCd1234.js'), 'console.log(1)')
  writeFileSync(join(dir, 'site', 'assets', 'env', 'warm_bar-512.hdr'), 'hdr')
  writeFileSync(join(dir, 'site', 'assets', 'LICENSES.md'), '# x')
  writeFileSync(join(dir, 'secret.txt'), 'secret')
})
afterAll(async () => {
  for (const s of running) await s.close()
  rmSync(dir, { recursive: true, force: true })
})

async function boot(o: Partial<Parameters<typeof start>[0]> = {}): Promise<Running> {
  const s = await start({ port: 0, root: join(dir, 'site'), ...o })
  running.push(s)
  return s
}

function get(port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      let body = ''
      res.on('data', (d) => (body += d))
      res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, body }))
    })
    req.on('error', fail)
    req.end()
  })
}

class Client {
  msgs: ServerMsg[] = []
  closed: { code: number } | null = null
  ws: WebSocket
  constructor(port: number, headers: Record<string, string> = {}, opts: { autoPong?: boolean } = {}) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers, ...opts })
    this.ws.on('message', (d) => this.msgs.push(JSON.parse(d.toString()) as ServerMsg))
    this.ws.on('close', (code) => (this.closed = { code }))
    this.ws.on('error', () => {})
  }
  opened() {
    return new Promise<void>((ok) => (this.ws.readyState === WebSocket.OPEN ? ok() : this.ws.once('open', () => ok())))
  }
  send(m: ClientMsg | string) {
    this.ws.send(typeof m === 'string' ? m : JSON.stringify(m))
  }
  async until<T extends ServerMsg['t']>(t: T): Promise<Extract<ServerMsg, { t: T }>> {
    for (let i = 0; i < 400; i++) {
      const m = this.msgs.find((x) => x.t === t)
      if (m) return m as Extract<ServerMsg, { t: T }>
      await sleep(10)
    }
    throw new Error(`no ${t}; got ${this.msgs.map((m) => m.t).join(',')}`)
  }
  async untilClosed(): Promise<number> {
    for (let i = 0; i < 400; i++) {
      if (this.closed) return this.closed.code
      await sleep(10)
    }
    throw new Error('not closed')
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function post(port: number, path: string): Promise<{ status: number; allow: string | undefined }> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'POST' }, (res) => {
      res.resume()
      res.on('end', () => ok({ status: res.statusCode ?? 0, allow: res.headers.allow }))
    })
    req.on('error', fail)
    req.end()
  })
}

describe('server: static files', () => {
  it('another method than GET or HEAD gets 405 with Allow: GET, HEAD', async () => {
    const s = await boot()
    expect(await post(s.port, '/')).toEqual({ status: 405, allow: 'GET, HEAD' })
  })

  it('index.html is no-cache, hashed assets are immutable, media and notes are revalidated', async () => {
    srv = await boot()
    const i = await get(srv.port, '/')
    expect(i.status).toBe(200)
    expect(i.headers['cache-control']).toBe('no-cache')
    expect(i.headers['content-type']).toContain('text/html')
    const a = await get(srv.port, '/assets/index-AbCd1234.js')
    expect(a.status).toBe(200)
    expect(a.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(a.headers['content-type']).toContain('javascript')
    const h = await get(srv.port, '/assets/env/warm_bar-512.hdr')
    expect(h.headers['cache-control']).toBe('no-cache')
    expect(h.headers['content-type']).toBe('image/vnd.radiance')
    expect((await get(srv.port, '/assets/LICENSES.md')).headers['cache-control']).toBe('no-cache')
  })

  it('the service worker and the manifest are revalidated on every load (no-cache), with their content types', async () => {
    const s = await boot()
    writeFileSync(join(dir, 'site', 'sw.js'), '// sw')
    writeFileSync(join(dir, 'site', 'manifest.webmanifest'), '{}')
    const sw = await get(s.port, '/sw.js')
    expect(sw.status).toBe(200)
    expect(sw.headers['cache-control']).toBe('no-cache')
    expect(sw.headers['content-type']).toBe('text/javascript; charset=utf-8')
    const m = await get(s.port, '/manifest.webmanifest')
    expect(m.headers['cache-control']).toBe('no-cache')
    expect(m.headers['content-type']).toBe('application/manifest+json')
  })

  it('refuses traversal and answers 404 for unknown paths (never index.html)', async () => {
    const s = await boot()
    for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/../../secret.txt', '/%2e%2e%2fsecret.txt']) {
      const r = await get(s.port, p)
      expect([400, 403, 404]).toContain(r.status)
      expect(r.body).not.toContain('secret')
    }
    const n = await get(s.port, '/nope')
    expect(n.status).toBe(404)
    expect(n.body).not.toContain('<title>')
    expect((await get(s.port, '/assets')).status).toBe(404)
  })

  it('serves every file type the build produces with its content type', async () => {
    const s = await boot()
    for (const [ext, type] of [['wasm', 'application/wasm'], ['ktx2', 'image/ktx2'], ['woff2', 'font/woff2'], ['webmanifest', 'application/manifest+json'], ['svg', 'image/svg+xml'], ['png', 'image/png'], ['jpg', 'image/jpeg'], ['ico', 'image/x-icon'], ['mp3', 'audio/mpeg'], ['webp', 'image/webp'], ['json', 'application/json'], ['css', 'text/css; charset=utf-8']] as const) {
      writeFileSync(join(dir, 'site', `f.${ext}`), 'x')
      expect((await get(s.port, `/f.${ext}`)).headers['content-type'], ext).toBe(type)
    }
  })

  it('serves the crawler files and both legal pages with their content types; unknown paths stay 404', async () => {
    const s = await boot()
    writeFileSync(join(dir, 'site', 'robots.txt'), 'User-agent: *')
    writeFileSync(join(dir, 'site', 'sitemap.xml'), '<urlset/>')
    writeFileSync(join(dir, 'site', 'datenschutz.html'), '<!doctype html><title>Datenschutz</title>')
    const r = await get(s.port, '/robots.txt')
    expect(r.status).toBe(200)
    expect(r.headers['content-type']).toBe('text/plain; charset=utf-8')
    const x = await get(s.port, '/sitemap.xml')
    expect(x.status).toBe(200)
    expect(x.headers['content-type']).toBe('application/xml; charset=utf-8')
    const d = await get(s.port, '/datenschutz.html')
    expect(d.status).toBe(200)
    expect(d.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(d.body).toContain('Datenschutz')
    writeFileSync(join(dir, 'site', 'impressum.html'), '<!doctype html><title>Impressum</title>')
    const i = await get(s.port, '/impressum.html')
    expect(i.status).toBe(200)
    expect(i.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(i.body).toContain('Impressum')
    expect((await get(s.port, '/agb.html')).status).toBe(404)
  })

  it('sends Last-Modified and answers If-Modified-Since with 304 (no body) while the file has not changed', async () => {
    const s = await boot()
    const f = join(dir, 'site', 'cached.txt')
    writeFileSync(f, 'one')
    utimesSync(f, new Date('2026-11-01T10:00:00.700Z'), new Date('2026-11-01T10:00:00.700Z'))
    const first = await get(s.port, '/cached.txt')
    expect(first.status).toBe(200)
    expect(first.headers['last-modified']).toBe('Sun, 01 Nov 2026 10:00:00 GMT')
    const again = await get(s.port, '/cached.txt', { 'if-modified-since': first.headers['last-modified'] as string })
    expect(again.status).toBe(304)
    expect(again.body).toBe('')
    expect(again.headers['cache-control']).toBe('no-cache')
    expect(again.headers['last-modified']).toBe(first.headers['last-modified'])
    // a later date than the file: still not modified; an earlier one or garbage: the full file
    expect((await get(s.port, '/cached.txt', { 'if-modified-since': 'Mon, 02 Nov 2026 10:00:00 GMT' })).status).toBe(304)
    const older = await get(s.port, '/cached.txt', { 'if-modified-since': 'Sun, 01 Nov 2026 09:59:59 GMT' })
    expect([older.status, older.body]).toEqual([200, 'one'])
    expect((await get(s.port, '/cached.txt', { 'if-modified-since': 'yesterday' })).status).toBe(200)
    // the file changes (a deploy): the old date no longer matches
    writeFileSync(f, 'two')
    utimesSync(f, new Date('2026-11-02T12:00:00Z'), new Date('2026-11-02T12:00:00Z'))
    const changed = await get(s.port, '/cached.txt', { 'if-modified-since': first.headers['last-modified'] as string })
    expect([changed.status, changed.body]).toEqual([200, 'two'])
  })

  it('the content security policy is sent only with the debug option csp (production: nginx sends it)', async () => {
    expect((await get((await boot()).port, '/')).headers['content-security-policy']).toBeUndefined()
    const s = await boot({ csp: true })
    expect((await get(s.port, '/')).headers['content-security-policy']).toBe(CSP)
    expect((await get(s.port, '/assets/index-AbCd1234.js')).headers['content-security-policy']).toBe(CSP)
    const m = await main(['node', 'index.js', '--csp'], { PORT: '0', ROOT: join(dir, 'site') })
    running.push(m)
    expect((await get(m.port, '/')).headers['content-security-policy']).toBe(CSP)
  })
})

describe('server: websocket', () => {
  it('two clients create, join, start and receive the same shot hash', async () => {
    const s = await boot()
    const a = new Client(s.port)
    const b = new Client(s.port)
    await Promise.all([a.opened(), b.opened()])
    a.send({ t: 'create', v: 'dev', kind: '8ball', name: 'Anna' })
    const code = (await a.until('room')).code
    b.send({ t: 'join', v: 'dev', code, name: 'Bo' })
    const start0 = await a.until('start')
    await b.until('start')
    const m = aiMove(start0.game, 0, 1)
    if (m.kind !== 'shot') throw new Error('no shot')
    a.send({ t: 'shot', shotNo: 0, input: m.input })
    const sa = await a.until('shot')
    const sb = await b.until('shot')
    expect(sa.hash).toBe(sb.hash)
    expect(sa.hash).toBe(gameHash(s.rooms.room(code)!.game!))
  })

  it('sustained 30 Hz live pose bursts stay well below MAX_RATE and relay without closing', async () => {
    const s = await boot()
    const a = new Client(s.port)
    const b = new Client(s.port)
    await Promise.all([a.opened(), b.opened()])
    a.send({ t: 'create', v: 'dev', kind: '8ball', name: 'A' })
    const code = (await a.until('room')).code
    b.send({ t: 'join', v: 'dev', code, name: 'B' })
    await Promise.all([a.until('start'), b.until('start')])
    for (let i = 0; i < 45; i++) {
      const ang = i * 0.02
      a.send({ t: 'live', pose: { phase: 'aim', dir: { x: Math.cos(ang), y: Math.sin(ang) }, back: 0.05, a: 0, b: 0, elev: 0.087 } })
    }
    const targetX = Math.cos(44 * 0.02)
    const deadline = Date.now() + 2000
    while (b.msgs.filter((m) => m.t === 'live').length < 45 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10))
    }
    const lives = b.msgs.filter((m): m is Extract<ServerMsg, { t: 'live' }> => m.t === 'live')
    expect(lives.length).toBe(45)
    expect(lives.at(-1)!.seat).toBe(0)
    expect(lives.at(-1)!.pose.dir?.x).toBeCloseTo(targetX, 6)
    expect(a.ws.readyState).toBe(1)
  })

  it('more than the allowed rate in one second closes with 1008', async () => {
    const s = await boot()
    const c = new Client(s.port)
    await c.opened()
    for (let i = 0; i < 200; i++) c.send({ t: 'sync' })
    expect(await c.untilClosed()).toBe(1008)
  })

  it('garbage gets badMessage; a binary frame is ignored; an oversized message closes the socket and changes nothing', async () => {
    const s = await boot()
    const a = new Client(s.port)
    const b = new Client(s.port)
    await Promise.all([a.opened(), b.opened()])
    a.send({ t: 'create', v: 'dev', kind: 'snooker', name: 'A' })
    const code = (await a.until('room')).code
    b.send({ t: 'join', v: 'dev', code, name: 'B' })
    await b.until('start')
    const before = gameHash(s.rooms.room(code)!.game!)
    a.ws.send(Buffer.from([1, 2, 3]))
    a.send('{"t":"nonsense"}')
    await a.until('error')
    expect(a.msgs.filter((m) => m.t === 'error')).toEqual([{ t: 'error', reason: 'badMessage' }])
    b.send(JSON.stringify({ t: 'create', v: 'dev', kind: 'snooker', name: 'x'.repeat(10_000) }))
    expect(await b.untilClosed()).toBe(1009)
    expect(gameHash(s.rooms.room(code)!.game!)).toBe(before)
    expect(a.closed).toBeNull()
  })

  it('a hello without a version (a page from before the version check) gets `version`, not badMessage', async () => {
    const s = await boot()
    const a = new Client(s.port)
    await a.opened()
    a.send('{"t":"create","kind":"8ball","name":"A"}')
    await a.until('error')
    a.send('{"t":"join","code":"ABC234","name":"A","v":"Bad Version"}')
    a.send('{"t":"sync","v":"dev"}')
    await new Promise((r) => setTimeout(r, 100))
    expect(a.msgs.filter((m) => m.t === 'error')).toEqual([{ t: 'error', reason: 'version' }, { t: 'error', reason: 'version' }, { t: 'error', reason: 'badMessage' }])
    expect(s.rooms.size).toBe(0)
  })

  it('the 33rd connection from one address is closed', async () => {
    const s = await boot()
    const cs = Array.from({ length: MAX_PER_ADDRESS }, () => new Client(s.port))
    await Promise.all(cs.map((c) => c.opened()))
    const extra = new Client(s.port)
    expect(await extra.untilClosed()).toBe(1008)
    expect(cs.every((c) => c.closed === null)).toBe(true)
  })

  it('X-Real-IP counts only with trustProxy (and only from loopback, which these connections are)', async () => {
    const off = await boot()
    const offClients = Array.from({ length: MAX_PER_ADDRESS }, (_, i) => new Client(off.port, { 'x-real-ip': `203.0.113.${i + 1}` }))
    await Promise.all(offClients.map((c) => c.opened()))
    expect(await new Client(off.port, { 'x-real-ip': '198.51.100.7' }).untilClosed()).toBe(1008)

    const on = await boot({ trustProxy: true })
    const same = Array.from({ length: MAX_PER_ADDRESS }, () => new Client(on.port, { 'x-real-ip': '203.0.113.5' }))
    await Promise.all(same.map((c) => c.opened()))
    const other = new Client(on.port, { 'x-real-ip': '203.0.113.6' })
    await other.opened()
    await sleep(100)
    expect(other.closed).toBeNull()
    expect(await new Client(on.port, { 'x-real-ip': '203.0.113.5' }).untilClosed()).toBe(1008)
  })

  it('a connection that stops answering pings is terminated and its seat is marked away', async () => {
    const s = await boot({ heartbeatMs: 40 })
    const a = new Client(s.port, {}, { autoPong: false })
    await a.opened()
    a.send({ t: 'create', v: 'dev', kind: '8ball', name: 'A' })
    const code = (await a.until('room')).code
    await a.untilClosed()
    expect(s.rooms.room(code)?.seats[0].conn ?? null).toBeNull()
  })

  it('the clock option reaches the rooms: an expired clock plays an automatic move', async () => {
    const s = await boot({ clockMs: { shot: 300, decide: 300 } })
    const a = new Client(s.port)
    const b = new Client(s.port)
    await Promise.all([a.opened(), b.opened()])
    a.send({ t: 'create', v: 'dev', kind: '8ball', name: 'A' })
    b.send({ t: 'join', v: 'dev', code: (await a.until('room')).code, name: 'B' })
    const shot = await b.until('shot')
    expect(shot.auto).toBe(true)
  })

  it('close() stops listening and drops the clients', async () => {
    const s = await start({ port: 0, root: join(dir, 'site') })
    const c = new Client(s.port)
    await c.opened()
    await s.close()
    expect(await c.untilClosed()).toBeGreaterThan(0)
    await expect(get(s.port, '/')).rejects.toBeTruthy()
  })

  it('a port that is taken: start rejects and leaves no interval behind', async () => {
    const s = await boot()
    const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length
    const before = timers()
    await expect(start({ port: s.port, root: join(dir, 'site') })).rejects.toBeTruthy()
    await sleep(20)
    expect(timers()).toBe(before)
  })

  it('main reads the options from argv and the environment (port, root, clock, desync) and rejects on a taken port', async () => {
    // a 4 s clock: the level-0 search for A's break must finish inside it even under a full suite's load (1.5 s was
    // overrun once the computer got more safety strokes, 1.8.0, and the server's own move came first)
    const s = await main(['node', 'index.js', '--clock-ms=4000', '--desync'], { PORT: '0', ROOT: join(dir, 'site') })
    running.push(s)
    const a = new Client(s.port)
    const b = new Client(s.port)
    await Promise.all([a.opened(), b.opened()])
    a.send({ t: 'create', v: 'dev', kind: '8ball', name: 'A' })
    b.send({ t: 'join', v: 'dev', code: (await a.until('room')).code, name: 'B' })
    // desync: A breaks at once (well inside the 1.5 s clock: the level-0 search can take a few hundred ms on a loaded machine); the broadcast hash is not the hash of a local replay
    const start0 = await a.until('start')
    const mv = aiMove(structuredClone(start0.game), 0, 1)
    if (mv.kind !== 'shot') throw new Error('no break')
    a.send({ t: 'shot', shotNo: 0, input: mv.input })
    const shot = await b.until('shot')
    expect(shot.auto).toBe(false)
    const local = structuredClone(start0.game)
    expect(play(local, mv.input).ok).toBe(true)
    expect(shot.hash).not.toBe(gameHash(local))
    // the 4 s clock: the next stroke is the server's own move
    for (let i = 0; i < 1000 && !b.msgs.some((m) => m.t === 'shot' && m.auto); i++) await sleep(10)
    expect(b.msgs.some((m) => m.t === 'shot' && m.auto)).toBe(true)
    await expect(main(['node', 'index.js'], { PORT: String(s.port), ROOT: join(dir, 'site') })).rejects.toBeTruthy()
  })
})

describe('server: the entry point', () => {
  it('a start failure is logged and the process exits with 1', async () => {
    const s = await boot()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const codes: number[] = []
    await runEntry(['node', 'index.js'], { PORT: String(s.port), ROOT: join(dir, 'site') }, (c) => codes.push(c))
    expect(codes).toEqual([1])
    expect(String(err.mock.calls[0]?.[0])).toContain('failed')
    err.mockRestore()
  })
})
