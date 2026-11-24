import { describe, expect, it } from 'vitest'
import { deviceClass, qualityCeiling } from '../../client/src/app/device.ts'

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const IPAD_OLD = 'Mozilla/5.0 (iPad; CPU OS 12_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.0 Mobile/15E148 Safari/604.1'
const PIXEL = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const ANDROID_TAB = 'Mozilla/5.0 (Linux; Android 14; SM-X900) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

describe('deviceClass', () => {
  it('an iPad that reports a Mac user agent is a tablet', () => {
    expect(deviceClass({ userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 5 })).toBe('tablet')
  })
  it('a real Mac (no multi-touch) and a Windows laptop with a touch screen stay desktops', () => {
    expect(deviceClass({ userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 0 })).toBe('desktop')
    expect(deviceClass({ userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 1 })).toBe('desktop')
    expect(deviceClass({ userAgent: WIN, platform: 'Win32', maxTouchPoints: 10 })).toBe('desktop')
  })
  it('phones and old iPads by their user agent', () => {
    expect(deviceClass({ userAgent: IPHONE, platform: 'iPhone', maxTouchPoints: 5 })).toBe('phone')
    expect(deviceClass({ userAgent: PIXEL, platform: 'Linux armv8l', maxTouchPoints: 5 })).toBe('phone')
    expect(deviceClass({ userAgent: IPAD_OLD, platform: 'iPad', maxTouchPoints: 5 })).toBe('tablet')
    expect(deviceClass({ userAgent: ANDROID_TAB, platform: 'Linux armv8l', maxTouchPoints: 5 })).toBe('tablet')
  })
  it('a missing platform or touch count is a desktop, never a throw', () => {
    expect(deviceClass({ userAgent: MAC })).toBe('desktop')
    expect(deviceClass({ userAgent: '' })).toBe('desktop')
  })
})

describe('qualityCeiling', () => {
  it('phones medium, tablets and desktops high', () => {
    expect(qualityCeiling('phone')).toBe('medium')
    expect(qualityCeiling('tablet')).toBe('high')
    expect(qualityCeiling('desktop')).toBe('high')
  })
})
