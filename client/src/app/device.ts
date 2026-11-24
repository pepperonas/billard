import type { Quality } from '../render/quality.ts'
import { AUTO_MAX } from '../render/quality.ts'

export type DeviceClass = 'phone' | 'tablet' | 'desktop'

/** What the page needs of `navigator` (all but the user agent may be missing). */
export type NavigatorInfo = { userAgent: string; platform?: string; maxTouchPoints?: number }

/**
 * Phone, tablet or desktop. iPadOS 13+ reports a Mac user agent, so an iPad shows only as a Mac platform with more than
 * one touch point (a real Mac has none); an Android UA without "Mobi" is a tablet.
 */
export function deviceClass(n: NavigatorInfo): DeviceClass {
  const ua = n.userAgent
  if (/iPad/.test(ua)) return 'tablet'
  if (/iPhone|iPod|Mobi/.test(ua)) return 'phone'
  if (/Android/.test(ua)) return 'tablet'
  if (/Mac/.test(n.platform ?? '') && (n.maxTouchPoints ?? 0) > 1) return 'tablet'
  return 'desktop'
}

/** The highest level automatic quality steps up to: phones medium (no ambient occlusion, no depth of field). */
export function qualityCeiling(c: DeviceClass): Quality {
  return c === 'phone' ? 'medium' : AUTO_MAX
}
