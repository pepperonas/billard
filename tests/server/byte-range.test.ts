import { describe, expect, it } from 'vitest'
import { byteRange } from '../../server/index.ts'

describe('byte ranges for the help clips (Safari plays video only with them)', () => {
  it('a-b, a- and -n inside the file', () => {
    expect(byteRange('bytes=0-1', 100)).toEqual({ start: 0, end: 1 })
    expect(byteRange('bytes=10-', 100)).toEqual({ start: 10, end: 99 })
    expect(byteRange('bytes=-20', 100)).toEqual({ start: 80, end: 99 })
    expect(byteRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 })
  })
  it('no header or an unusable one: the whole file; outside the file: 416', () => {
    expect(byteRange('', 100)).toBeNull()
    expect(byteRange('bytes=-', 100)).toBeNull()
    expect(byteRange('items=0-1', 100)).toBeNull()
    expect(byteRange('bytes=200-', 100)).toBe('bad')
    expect(byteRange('bytes=5-2', 100)).toBe('bad')
  })
})
