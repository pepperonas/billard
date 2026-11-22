import { isIP } from 'node:net'

/**
 * The key a connection counts against: IPv4 as it is (also when wrapped in IPv6), IPv6 by its /64 network,
 * which one household or one rented server holds whole.
 */
export function addressKey(ip: string): string {
  const v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)
  if (v4) return v4[1]!
  if (isIP(ip) !== 6) return ip
  const [head, tail = ''] = ip.toLowerCase().split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = ip.includes('::') ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64'
}

const LOOPBACK = ['127.0.0.1', '::1', '::ffff:127.0.0.1']

/**
 * The player's address. Behind the local reverse proxy (only with `trustProxy` on, and only for connections from
 * the proxy itself) it comes from X-Real-IP, which the proxy must overwrite; a value that is no address is ignored.
 */
export function clientAddress(remote: string, header: string | undefined, trustProxy: boolean): string {
  if (trustProxy && LOOPBACK.includes(remote) && header && isIP(header.trim())) return header.trim()
  return remote
}
