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

  it('is sandboxed, capped at 512 MB and writes nothing (no state directory, no secrets file)', () => {
    for (const line of ['MemoryMax=512M', 'NoNewPrivileges=true', 'ProtectSystem=strict', 'ProtectHome=true', 'PrivateTmp=true', 'CapabilityBoundingSet=', 'SystemCallFilter=@system-service', 'RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX'])
      expect(unit, line).toMatch(new RegExp(`^${line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'))
    expect(unit).not.toMatch(/^StateDirectory/m)
    expect(unit).not.toMatch(/^EnvironmentFile/m)
    expect(unit).not.toMatch(/--desync|--csp|--clock-ms/)
  })
})

describe('deploy: nginx vHost', () => {
  it('port 80 redirects to https; 443 is "listen 443 ssl http2;" (nginx 1.24, no "http2 on;") with the wildcard certificate', () => {
    expect(conf).toMatch(/server_name billard\.celox\.io;/)
    expect(conf).toMatch(/listen 80;[\s\S]*return 301 https:\/\/billard\.celox\.io\$request_uri;/)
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
    expect(CSP).toMatch(/connect-src 'self'/)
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
    for (const t of ['text/javascript', 'text/css', 'application/json', 'application/manifest+json', 'image/svg+xml', 'application/xml', 'text/plain'])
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

  it('setup checks the port is free before installing anything; the files are copied and linked', () => {
    const port = script.indexOf(":4279 ")
    expect(script.slice(port - 40, port)).toMatch(/ss -tlnp/)
    expect(port).toBeLessThan(script.indexOf('useradd'))
    expect(script).toMatch(/useradd --system --home \$DIR --shell \/usr\/sbin\/nologin billard/)
    expect(script).toContain('/etc/systemd/system/billard.service')
    expect(script).toContain('/etc/nginx/sites-available/billard.celox.io')
    expect(script).toContain('/etc/nginx/sites-enabled/billard.celox.io')
    expect(script).toMatch(/systemctl daemon-reload/)
    expect(script).toMatch(/systemctl enable billard/)
  })

  it('ships only what runs, installs runtime deps without scripts, locks the files down and checks the service', () => {
    expect(script).toMatch(/rsync -az --delete dist dist-server package\.json package-lock\.json "\$HOST:\$DIR\/"/)
    expect(script).toContain('npm ci --omit=dev --ignore-scripts')
    expect(script).toContain('chown -R root:billard $DIR')
    expect(script).toContain('chmod -R u=rwX,g=rX,o= $DIR')
    expect(script).toMatch(/systemctl restart billard/)
    expect(script).toMatch(/systemctl is-active billard/)
    expect(script).toMatch(/^URL=https:\/\/billard\.celox\.io\/$/m)
    expect(script).toMatch(/^curl -fsS[^\n]*"\$URL"$/m)
  })

  it('never reloads nginx while certbot runs, and tests the config first', () => {
    const guard = script.indexOf('pgrep -x certbot')
    const test = script.indexOf('nginx -t && systemctl reload nginx')
    expect(guard).toBeGreaterThan(0)
    expect(test).toBeGreaterThan(guard)
  })

  it('prints every remote command before it runs it (all ssh/scp go through the printing helpers)', () => {
    const lines = script.split('\n').filter((l) => !l.trim().startsWith('#'))
    const raw = lines.filter((l) => /\b(ssh|scp)\s/.test(l))
    // the helpers themselves: each echoes, then runs
    expect(raw.length).toBe(2)
    expect(script).toMatch(/remote\(\) \{[^}]*echo[^}]*ssh "\$HOST"/)
    expect(script).toMatch(/copy\(\) \{[^}]*echo[^}]*scp /)
    // rsync talks to the host too: printed on the line before
    const rs = lines.findIndex((l) => l.startsWith('rsync '))
    expect(lines[rs - 1]).toMatch(/^echo "\+ rsync /)
  })
})
