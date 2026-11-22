import { describe, expect, it } from 'vitest'
import { addressKey, clientAddress, roomKey } from '../../server/address.ts'

describe('which address a connection counts against', () => {
  it('IPv4 as it is, IPv4 inside IPv6 unwrapped', () => {
    expect(addressKey('203.0.113.9')).toBe('203.0.113.9')
    expect(addressKey('::ffff:203.0.113.9')).toBe('203.0.113.9')
  })
  it('IPv6 by its /64 network: one household holds a whole /64', () => {
    expect(addressKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64')
    expect(addressKey('2001:db8:1:2:ffff:ffff:ffff:ffff')).toBe('2001:db8:1:2::/64')
    expect(addressKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
  })
  it('rooms count IPv6 by its /48 (a provider hands one customer a whole /48), IPv4 as it is', () => {
    expect(roomKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1::/48')
    expect(roomKey('2001:db8:1:ffff::9')).toBe('2001:db8:1::/48')
    expect(roomKey('2001:0db8:0001::1')).toBe('2001:db8:1::/48')
    expect(roomKey('2001:db8::1')).toBe('2001:db8:0::/48')
    expect(roomKey('203.0.113.9')).toBe('203.0.113.9')
    expect(roomKey('::ffff:203.0.113.9')).toBe('203.0.113.9')
    expect(roomKey('?')).toBe('?')
    // connections stay per /64
    expect(addressKey('2001:db8:1:ffff::9')).not.toBe(addressKey('2001:db8:1:2::1'))
  })
  it('the proxy header counts only when trusting the proxy is switched on, and only from the proxy', () => {
    expect(clientAddress('127.0.0.1', '198.51.100.4', false)).toBe('127.0.0.1')
    expect(clientAddress('127.0.0.1', '198.51.100.4', true)).toBe('198.51.100.4')
    expect(clientAddress('203.0.113.9', '198.51.100.4', true)).toBe('203.0.113.9')
  })
  it('a header that is not an address is ignored', () => {
    expect(clientAddress('127.0.0.1', 'evil, 1.2.3.4', true)).toBe('127.0.0.1')
    expect(clientAddress('127.0.0.1', undefined, true)).toBe('127.0.0.1')
  })
})
