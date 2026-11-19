import type { Quality } from './quality.ts'

/**
 * The quality level to start from, judged by the graphics chip's name (WEBGL_debug_renderer_info), ported from
 * Netzroller. Software rendering starts at low; integrated Intel graphics, phones and unknown chips at medium;
 * dedicated and Apple silicon chips at high. Automatic quality moves on from there.
 */
export function startLevel(renderer: string, mobile: boolean): Quality {
  const r = renderer.toLowerCase()
  if (/swiftshader|llvmpipe|softpipe|software/.test(r)) return 'low'
  if (mobile) return 'medium'
  if (/intel|iris|hd graphics|uhd graphics/.test(r)) return 'medium'
  if (/apple m\d|nvidia|geforce|radeon|rtx|gtx|amd/.test(r)) return 'high'
  return 'medium'
}

/** The chip's name as the browser reports it; 'unknown' where it hides it. */
export function rendererName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown'
}
