import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CSP } from '../../server/csp.ts'
import { start } from '../../server/index.ts'

// The deploy files for billard.celox.io, read as text: what the plan's deploy rulings require, and that nginx and the
// Node server agree (the same CSP, no header sent twice).
const read = (f: string) => readFileSync(new URL(`../../deploy/${f}`, import.meta.url), 'utf8')
const unit = read('billard.service')
const vhost = read('billard.celox.io.conf')
const script = read('deploy.sh')
/** The vHost without comment lines (a comment may name what the config must not contain). */
const conf = vhost
  .split('\n')
  .filter((l) => !l.trim().startsWith('#'))
  .join('\n')

/** The body of the first block that starts with `head` (`location = /ws`), braces counted. */
function block(src: string, head: string): string {
  const at = src.indexOf(head + ' {')
  if (at < 0) throw new Error(`no block ${head}`)
  let depth = 0
  for (let i = src.indexOf('{', at); i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) return src.slice(src.indexOf('{', at) + 1, i)
  }
  throw new Error(`unclosed block ${head}`)
}
const server443 = (() => {
  const i = conf.indexOf('listen 443')
  return conf.slice(conf.lastIndexOf('server {', i))
})()
const env = (k: string) => new RegExp(`^Environment=${k}=(.*)$`, 'm').exec(unit)?.[1]

describe('deploy: systemd unit', () => {
  it('runs the built server as billard from /opt/billard on 127.0.0.1:4279 behind the proxy', () => {
    expect(unit).toMatch(/^User=billard$/m)
    expect(unit).toMatch(/^Group=billard$/m)
    expect(unit).toMatch(/^WorkingDirectory=\/opt\/billard$/m)
    expect(unit).toMatch(/^ExecStart=\/usr\/bin\/node dist-server\/index\.js$/m)
    expect([env('NODE_ENV'), env('PORT'), env('HOST'), env('ROOT'), env('TRUST_PROXY')]).toEqual(['production', '4279', '127.0.0.1', '/opt/billard/dist', '1'])
    expect(unit).toMatch(/^Restart=on-failure$/m)
  })

  it('is sandboxed, capped at 512 MB and writes only its state directory; the Google credentials come from an optional root-only file', () => {
    for (const line of ['MemoryMax=512M', 'NoNewPrivileges=true', 'ProtectSystem=strict', 'ProtectHome=true', 'PrivateTmp=true', 'CapabilityBoundingSet=', 'SystemCallFilter=@system-service', 'RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX'])
      expect(unit, line).toMatch(new RegExp(`^${line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'))
    expect(unit).toMatch(/^StateDirectory=billard$/m)
    expect(unit).toMatch(/^StateDirectoryMode=0750$/m)
    expect(unit).toMatch(/^Environment=DATA_DIR=\/var\/lib\/billard$/m)
    expect(unit).toMatch(/^EnvironmentFile=-\/etc\/billard\/google\.env$/m)
    expect(unit).not.toMatch(/GOCSPX|GOOGLE_CLIENT_SECRET=/)
    expect(unit).not.toMatch(/--desync|--csp|--clock-ms/)
  })
})

describe('deploy: nginx vHost', () => {
  it('port 80 redirects to https; 443 is "listen 443 ssl http2;" (nginx 1.24, no "http2 on;") with the wildcard certificate for billard.celox.io and pool.celox.io', () => {
    expect(conf).toMatch(/server_name billard\.celox\.io pool\.celox\.io;/)
    expect(conf).toMatch(/listen 80;[\s\S]*return 301 https:\/\/\$host\$request_uri;/)
    expect(conf).toMatch(/^\s*listen 443 ssl http2;$/m)
    expect(conf).not.toMatch(/http2 on;/)
    expect(conf).toMatch(/ssl_certificate\s+\/etc\/nginx\/ssl\/celox-wildcard\/fullchain\.pem;/)
    expect(conf).toMatch(/ssl_certificate_key\s+\/etc\/nginx\/ssl\/celox-wildcard\/key\.pem;/)
    expect(server443).toMatch(/client_max_body_size 16k;/)
  })

  it('both locations proxy to 127.0.0.1:4279; /ws upgrades, gets the real address and an hour of quiet', () => {
    const ws = block(conf, 'location = /ws')
    const root = block(conf, 'location /')
    for (const b of [ws, root]) expect(b).toMatch(/proxy_pass http:\/\/127\.0\.0\.1:4279;/)
    expect(conf).not.toMatch(/127\.0\.0\.1:(?!4279)\d+/)
    expect(ws).toMatch(/proxy_set_header Upgrade \$http_upgrade;/)
    expect(ws).toMatch(/proxy_set_header Connection "upgrade";/)
    expect(ws).toMatch(/proxy_set_header X-Real-IP \$remote_addr;/)
    expect(ws).toMatch(/proxy_read_timeout 3600s;/)
    expect(ws).toMatch(/proxy_send_timeout 3600s;/)
    expect(root).toMatch(/proxy_set_header X-Real-IP \$remote_addr;/)
  })

  it('security headers: HSTS, nosniff, DENY, referrer policy, COOP, permissions policy', () => {
    for (const h of ['Strict-Transport-Security', 'X-Content-Type-Options "nosniff"', 'X-Frame-Options "DENY"', 'Referrer-Policy', 'Cross-Origin-Opener-Policy "same-origin"', 'Permissions-Policy'])
      expect(server443, h).toContain(`add_header ${h}`)
    // `always`: the headers also go out on error answers (404, 502)
    for (const l of server443.split('\n').filter((l) => l.includes('add_header'))) expect(l.trim(), l).toMatch(/ always;$/)
  })

  it('the CSP is the one in server/csp.ts (the same the debug server sends), without unsafe-inline or unsafe-eval', () => {
    const m = /add_header Content-Security-Policy "([^"]+)" always;/.exec(server443)
    expect(m?.[1]).toBe(CSP)
    expect(CSP).not.toMatch(/unsafe-inline|unsafe-eval/)
    expect(CSP).toMatch(/worker-src 'self'/)
    expect(CSP).toMatch(/manifest-src 'self'/)
    expect(CSP).toMatch(/connect-src 'self' wss:\/\/billard\.celox\.io wss:\/\/pool\.celox\.io(;|$)/)
    expect(CSP).toMatch(/frame-ancestors 'none'/)
  })

  it('a header both Node and nginx send is hidden from the proxied answer, so it goes out once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pool-deploy-'))
    writeFileSync(join(dir, 'index.html'), '<!doctype html>')
    const s = await start({ port: 0, root: dir, csp: true })
    try {
      const names = await new Promise<string[]>((ok, fail) => {
        const req = request({ host: '127.0.0.1', port: s.port, path: '/', method: 'GET' }, (res) => {
          res.resume()
          ok(Object.keys(res.headers))
        })
        req.on('error', fail)
        req.end()
      })
      const added = [...server443.matchAll(/add_header (\S+)/g)].map((m) => m[1]!.toLowerCase())
      const hidden = [...block(conf, 'location /').matchAll(/proxy_hide_header (\S+);/g)].map((m) => m[1]!.toLowerCase())
      const both = names.filter((n) => added.includes(n))
      expect(both.length).toBeGreaterThan(0) // nosniff at least: the check looks at real headers
      for (const n of both) expect(hidden, n).toContain(n)
    } finally {
      await s.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('compresses the text types the game sends (the Node server does not)', () => {
    expect(server443).toMatch(/^\s*gzip on;$/m)
    expect(server443).toMatch(/^\s*gzip_proxied any;$/m)
    const types = /gzip_types ([^;]+);/.exec(server443)?.[1]?.split(/\s+/) ?? []
    for (const t of ['text/javascript', 'text/css', 'application/json', 'application/manifest+json', 'image/svg+xml', 'application/xml', 'text/plain', 'application/octet-stream'])
      expect(types, t).toContain(t)
    // already compressed: never worth the CPU
    for (const t of ['image/webp', 'image/png', 'image/ktx2']) expect(types).not.toContain(t)
  })
})

describe('deploy: deploy.sh', () => {
  it('is valid bash with set -euo pipefail and refuses a dirty tree before anything else', () => {
    expect(spawnSync('bash', ['-n', new URL('../../deploy/deploy.sh', import.meta.url).pathname]).status).toBe(0)
    expect(script).toMatch(/^set -euo pipefail$/m)
    const dirty = script.indexOf('git status --porcelain')
    expect(dirty).toBeGreaterThan(0)
    for (const step of ['npm test', 'npm run typecheck', 'npm run build\n', 'npm run build:server', 'rsync']) expect(script.indexOf(step), step).toBeGreaterThan(dirty)
  })

  it('deploys only main as it is on origin (after a fetch), before building anything', () => {
    const fetch = script.indexOf('git fetch')
    const main = script.indexOf('!= main')
    const origin = script.indexOf('origin/main)')
    for (const [k, i] of Object.entries({ fetch, main, origin })) expect(i, k).toBeGreaterThan(0)
    expect(script).toMatch(/git rev-parse --abbrev-ref HEAD/)
    expect(script).toMatch(/"\$\(git rev-parse HEAD\)" != "\$\(git rev-parse origin\/main\)"/)
    for (const i of [fetch, main, origin]) expect(i).toBeLessThan(script.indexOf('npm test'))
  })

  it('setup: certbot guard first, then the port check (skipped when billard itself runs), user, unit, vHost', () => {
    expect(script).toMatch(/^CERTBOT_GUARD="if pgrep -x certbot >\/dev\/null; then [^"]*exit 1; fi"$/m)
    const guard = script.indexOf('remote "$CERTBOT_GUARD"')
    const port = script.indexOf(':4279 ')
    expect(guard).toBeGreaterThan(0)
    expect(guard).toBeLessThan(port)
    expect(script.slice(port - 80, port)).toMatch(/systemctl is-active -q billard && ss -tlnp/)
    expect(port).toBeLessThan(script.indexOf('useradd'))
    expect(script).toMatch(/useradd --system --home \$DIR --shell \/usr\/sbin\/nologin billard/)
    expect(script).toContain('/etc/systemd/system/billard.service')
    expect(script).toContain('/etc/nginx/sites-available/billard.celox.io')
    expect(script).toMatch(/systemctl daemon-reload/)
    expect(script).toMatch(/systemctl enable billard/)
  })

  it('setup: the vHost link is tested by nginx -t at once and removed again when the test fails', () => {
    const link = script.indexOf('ln -sf /etc/nginx/sites-available/billard.celox.io /etc/nginx/sites-enabled/billard.celox.io')
    // the guard runs again in the same remote command, right before the link
    expect(script.slice(script.lastIndexOf('\n', link), link)).toMatch(/remote "\$CERTBOT_GUARD; $/)
    const after = script.slice(link, link + 300)
    expect(after).toMatch(/nginx -t \|\| \{ rm -f \/etc\/nginx\/sites-enabled\/billard\.celox\.io; exit 1; \}/)
    // nothing between the link and its test: no reload, no other command
    expect(after.slice(0, after.indexOf('nginx -t'))).not.toMatch(/reload|systemctl/)
  })

  it('ships only what runs: bundles, then the server and its restart, the pages last (a new page never meets the old server)', () => {
    const assets = script.indexOf('rsync -az --delay-updates dist/assets/ "$HOST:$DIR/dist/assets/"')
    const server = script.indexOf('rsync -az --delete-after --delay-updates dist-server "$HOST:$DIR/"')
    const restart = script.indexOf('systemctl restart billard')
    const health = script.indexOf("echo 'billard answers'")
    const rest = script.indexOf('rsync -az --delete-after --delay-updates --exclude=/assets/ dist/ "$HOST:$DIR/dist/"')
    expect(assets).toBeGreaterThan(0)
    expect(server).toBeGreaterThan(assets)
    expect(restart).toBeGreaterThan(server)
    expect(health).toBeGreaterThan(restart)
    expect(rest).toBeGreaterThan(health) // index.html, sw.js, manifest only once the new server answers
    // the pages are readable for the service once they are there
    expect(script.slice(rest)).toContain('chown -R root:billard $DIR/dist && chmod -R u=rwX,g=rX,o= $DIR/dist')
    expect(script).not.toMatch(/rsync[^\n]* --delete(?!-after)/)
    expect(script).not.toMatch(/rsync[^\n]*--delete-after(?![^\n]*--delay-updates)/)
  })

  it('keeps the previous release\'s assets: writes the asset list and prunes with deploy/prune-assets.sh after the copy', () => {
    const list = script.indexOf('$DIR/assets.new')
    const prune = script.indexOf('< deploy/prune-assets.sh')
    expect(list).toBeGreaterThan(script.indexOf('dist/assets/ "$HOST'))
    expect(prune).toBeGreaterThan(script.indexOf('dist/ "$HOST:$DIR/dist/"'))
    expect(script).toMatch(/remote "bash -s -- \$DIR" < deploy\/prune-assets\.sh/)
  })

  it('installs the runtime deps into a staging directory and swaps them in, then locks the files down', () => {
    const ci = script.indexOf('npm ci --omit=dev --ignore-scripts')
    expect(ci).toBeGreaterThan(0)
    expect(script.slice(script.lastIndexOf('\n', ci), ci)).toContain('cd $DIR/.next')
    // staged before the new server code arrives; the old node_modules stays until the swap
    expect(ci).toBeLessThan(script.indexOf('dist-server "$HOST'))
    expect(script).toMatch(/mv \.next\/node_modules node_modules/)
    expect(script.indexOf('mv .next/node_modules')).toBeGreaterThan(script.indexOf('dist-server "$HOST'))
    expect(script).not.toMatch(/cd \$DIR && npm ci/)
    expect(script).toContain('chown -R root:billard $DIR')
    expect(script).toContain('chmod -R u=rwX,g=rX,o= $DIR')
  })

  it('health: after the restart polls the server for up to 10 s on the VPS, else prints the journal and fails', () => {
    const restart = script.indexOf('systemctl restart billard')
    // one of the new bundles: on a first deploy index.html arrives only after the health check
    const poll = script.indexOf("curl -fsS -o /dev/null 'http://127.0.0.1:4279/assets/$PROBE'")
    expect(script).toMatch(/^PROBE=\$\(head -n 1 "\$LIST"\)$/m)
    expect(script.indexOf('PROBE=')).toBeLessThan(restart)
    expect(restart).toBeGreaterThan(0)
    expect(poll).toBeGreaterThan(restart)
    expect(script).toMatch(/for i in \\?\$\(seq 1 20\)/)
    expect(script).toMatch(/sleep 0\.5/)
    expect(script).toMatch(/journalctl -u billard -n 30 --no-pager; exit 1/)
    expect(script).not.toMatch(/sleep 1 && systemctl is-active/)
    expect(script).toMatch(/^URL=https:\/\/billard\.celox\.io\/$/m)
    expect(script).toMatch(/^curl -fsS[^\n]*"\$URL"$/m)
  })

  it('never reloads nginx while certbot runs, and tests the config first', () => {
    expect(script).toMatch(/remote "\$CERTBOT_GUARD; nginx -t && systemctl reload nginx"/)
    // the reload is the last thing setup does to nginx, after the service answers
    expect(script.indexOf('systemctl reload nginx')).toBeGreaterThan(script.indexOf('http://127.0.0.1:4279/'))
  })

  it('prints every remote command before it runs it (all ssh/scp go through the printing helpers)', () => {
    const lines = script.split('\n').filter((l) => !l.trim().startsWith('#'))
    const raw = lines.filter((l) => /\b(ssh|scp)\s/.test(l))
    // the helpers themselves: each echoes, then runs
    expect(raw.length).toBe(2)
    expect(script).toMatch(/remote\(\) \{[^}]*echo[^}]*ssh "\$HOST"/)
    expect(script).toMatch(/copy\(\) \{[^}]*echo[^}]*scp /)
    // rsync talks to the host too: printed on the line before
    const rs = lines.map((l, i) => [l, i] as const).filter(([l]) => l.trimStart().startsWith('rsync '))
    expect(rs.length).toBeGreaterThan(2)
    for (const [, i] of rs) expect(lines[i - 1]!.trim()).toMatch(/^echo "\+ rsync /)
  })
})

describe('deploy: package and crawler files', () => {
  it('the server needs only ws and better-sqlite3 (the accounts) at runtime: three is a dev dependency (bundled into the client)', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as Record<string, Record<string, string>>
    expect(Object.keys(pkg.dependencies ?? {}).sort()).toEqual(['better-sqlite3', 'ws'])
    expect(pkg.devDependencies?.three).toBeDefined()
  })

  it('the sitemap lists the start page, the privacy page and the imprint', () => {
    const map = readFileSync(new URL('../../client/public/sitemap.xml', import.meta.url), 'utf8')
    const locs = [...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
    expect(locs).toEqual(['https://billard.celox.io/', 'https://billard.celox.io/datenschutz.html', 'https://billard.celox.io/impressum.html'])
  })
})
