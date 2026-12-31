// Turns the masters of tools/site-shots.mjs (temp/site/*.png) into the pictures the landing page ships (site/img/):
// AVIF first, JPEG (or WebP with alpha) as the fallback, several widths, and site/src/images.json with every file and
// its size. Also cuts the film (ffmpeg) and the cloth texture. Needs ffmpeg, avifenc, cwebp and magick on the PATH.
// Usage: node tools/site-images.mjs [--only=hero-wide,film]
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(process.cwd(), 'temp/site'), OUT = join(process.cwd(), 'site/img'), TMP = join(SRC, 'tmp')
const only = (process.argv.find((a) => a.startsWith('--only='))?.slice(7) ?? '').split(',').filter(Boolean)
mkdirSync(OUT, { recursive: true })
mkdirSync(TMP, { recursive: true })
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}\n${r.stderr}`)
  return r.stdout
}

/** name → source, crop (`WxH+X+Y` of the master), widths, quality (avifenc 0–100), fallback width. */
const PICTURES = {
  'hero-wide': { widths: [1280, 1920, 2560], q: 88, fallback: 1600 },
  'hero-tall': { widths: [800, 1200], q: 88, fallback: 800 },
  foot: { widths: [1280, 1920, 2560], q: 86, fallback: 1600 },
  'club-wide': { widths: [900, 1600, 2560], q: 62, fallback: 1600 },
  'miami-wide': { widths: [900, 1600, 2560], q: 62, fallback: 1600 },
  'dive-wide': { widths: [900, 1600, 2560], q: 62, fallback: 1600 },
  'club-fire': { widths: [600, 1200], q: 70, fallback: 900 },
  'club-chess': { widths: [600, 1200], q: 70, fallback: 900 },
  'miami-neon': { widths: [600, 1200], q: 70, fallback: 900 },
  'miami-skyline': { widths: [600, 1200], q: 70, fallback: 900 },
  'dive-jukebox': { widths: [600, 1200], q: 70, fallback: 900 },
  'dive-beer': { widths: [600, 1200], q: 70, fallback: 900 },
  snooker: { widths: [900, 1600, 2560], q: 80, fallback: 1600 },
  strobe: { widths: [900, 1600, 2560], q: 80, fallback: 1600, crop: '2560x960+0+60' },
  break: { src: 'film/f0034', widths: [800, 1600], q: 68, fallback: 1600 },
  return: { widths: [600, 1200], q: 80, fallback: 900 },
  face: { widths: [560, 1120], q: 82, fallback: 800 },
  'phone-de': { widths: [390, 780], q: 72, fallback: 780 },
  'phone-en': { widths: [390, 780], q: 72, fallback: 780 },
  ...Object.fromEntries([22, 24, 26, 28, 30].map((n, i) => [`drop-${i + 1}`, { src: `drop-${n}`, widths: [320, 640], q: 74, fallback: 480 }])),
  ...Object.fromEntries([0, 1, 3, 6, 8, 10, 13, 15].map((n) => [`ball-${n}`, { widths: [128, 256], q: 88, fallback: 256, alpha: true, crop: '300x300+90+90' }])),
}

const LIST = join(process.cwd(), 'site/src/images.json')
const list = existsSync(LIST) ? JSON.parse(readFileSync(LIST, 'utf8')) : {}
for (const [name, p] of Object.entries(PICTURES)) {
  if (only.length && !only.includes(name)) continue
  const src = join(SRC, `${p.src ?? name}.png`)
  if (!existsSync(src)) { console.log('missing', src); continue }
  const master = join(TMP, `${name}.png`)
  run('magick', [src, ...(p.crop ? ['-crop', p.crop, '+repage'] : []), master])
  const [w, h] = run('magick', ['identify', '-format', '%w %h', master]).split(' ').map(Number)
  const files = []
  for (const width of [...new Set(p.widths.map((x) => Math.min(x, w)))]) {
    const png = join(TMP, `${name}-${width}.png`)
    run('magick', [master, '-filter', 'Lanczos', '-resize', `${width}x`, png])
    const file = `${name}-${width}.avif`
    run('avifenc', ['-q', String(p.q), ...(p.alpha ? ['--qalpha', '70'] : []), '-s', '3', '-y', p.alpha ? '444' : '420', png, join(OUT, file)])
    files.push({ file, w: width, type: 'image/avif' })
  }
  const fb = `${name}-${p.fallback}.${p.alpha ? 'webp' : 'jpg'}`
  const fpng = join(TMP, `${name}-fb.png`)
  run('magick', [master, '-filter', 'Lanczos', '-resize', `${p.fallback}x`, fpng])
  if (p.alpha) run('cwebp', ['-quiet', '-q', '82', '-alpha_q', '80', fpng, '-o', join(OUT, fb)])
  else run('magick', [fpng, '-sampling-factor', '4:2:0', '-interlace', 'Plane', '-quality', '80', join(OUT, fb)])
  list[name] = { w: p.fallback, h: Math.round((h / w) * p.fallback), fallback: fb, files }
  console.log(name, files.map((f) => `${f.w}: ${Math.round(statSync(join(OUT, f.file)).size / 1024)}K`).join(' '), `| ${Math.round(statSync(join(OUT, fb)).size / 1024)}K`)
}

// the nap of the cloth as a neutral grey, mirrored so it repeats without a seam: laid over every colour of the page
if (!only.length || only.includes('cloth')) {
  const a = join(TMP, 'cloth.png')
  run('magick', [join(SRC, 'hero-wide.png'), '-crop', '900x700+700+620', '+repage', '-colorspace', 'Gray',
    '(', '+clone', '-blur', '0x120', ')', '-compose', 'Mathematics', '-define', 'compose:args=0,-3.2,3.2,0.5', '-composite', '-resize', '640x', a])
  run('magick', ['(', a, '(', a, '-flop', ')', '+append', ')', '(', '+clone', '-flip', ')', '-append', join(TMP, 'cloth-tile.png')])
  run('cwebp', ['-quiet', '-q', '60', join(TMP, 'cloth-tile.png'), '-o', join(OUT, 'cloth.webp')])
  console.log('cloth', Math.round(statSync(join(OUT, 'cloth.webp')).size / 1024), 'K')
}

// the film: the pictures of the stroke at 30 per second (half speed)
if ((!only.length || only.includes('film')) && existsSync(join(SRC, 'film'))) {
  const args = (crf) => ['-c:v', 'libx264', '-preset', 'veryslow', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart', '-an']
  const input = ['-y', '-loglevel', 'error', '-framerate', '30', '-i', join(SRC, 'film/f%04d.png')]
  run('ffmpeg', [...input, '-vf', 'scale=1600:-2:flags=lanczos', ...args(26), join(OUT, 'break-1600.mp4')])
  run('ffmpeg', [...input, '-vf', 'crop=in_h*1.25:in_h:in_w*0.30:0,scale=800:-2:flags=lanczos', ...args(27), join(OUT, 'break-800.mp4')])
  for (const f of ['break-1600.mp4', 'break-800.mp4']) console.log(f, Math.round(statSync(join(OUT, f)).size / 1024), 'K')
}
writeFileSync(LIST, JSON.stringify(list, null, 1) + '\n')
rmSync(TMP, { recursive: true, force: true })
