import * as THREE from 'three'

export type RoomMotion = { time: number; strength: number }
/** UV spacing of the Miami wall channels, shared with the procedural glass texture. */
export const NEON_BLADE_U = { first: .11, spacing: .13 } as const
/** Half the width of a wall tube in texture U (the glass tube is 24 of 512 px wide). */
const NEON_TUBE_HALF = '.0234'

/** Club tempo of the Miami light show, in beats per second (~123 BPM). */
export const DISCO_BEAT_HZ = 2.05
/** Disco hues the light show cycles through: hot pink, violet, cyan, amber (linear RGB, unit peak). */
export const DISCO_STOPS: readonly (readonly [number, number, number])[] = [
  [1, .1, .42], [.52, .16, 1], [0, .82, 1], [1, .55, .16],
]

const smooth = (x: number) => x * x * (3 - 2 * x)
/** The light show's colour for a lane at a time; the GLSL twin is DISCO_GLSL. */
export function discoColor(time: number, lane: number, out: THREE.Color): THREE.Color {
  const h = (((time * .05 + lane * .143) % 1) + 1) % 1 * 4
  const i = Math.floor(h)
  const f = smooth(h - i)
  const a = DISCO_STOPS[i % 4]!
  const b = DISCO_STOPS[(i + 1) % 4]!
  return out.setRGB(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f)
}
/** Beat envelope of a lane: a sharp attack on the beat, decaying before the next; chases across lanes. */
export function discoPulse(time: number, lane: number): number {
  const ph = (((time * DISCO_BEAT_HZ - lane * .125) % 1) + 1) % 1
  return Math.exp(-4.5 * ph)
}
/** Every 16th beat the whole wall flashes (the "drop"); 0 otherwise. */
export function discoDrop(time: number): number {
  const beat = time * DISCO_BEAT_HZ
  const bar = ((beat % 16) + 16) % 16
  return bar < 1 ? Math.exp(-3 * bar) : 0
}

const stop = (c: readonly [number, number, number]) => `vec3(${c.map((v) => v.toFixed(3)).join(', ')})`
/** GLSL twins of discoColor / discoPulse / discoDrop. */
export const DISCO_GLSL = `
  vec3 discoColor(float time, float lane) {
    float h = fract(time * .05 + lane * .143) * 4.;
    float i = floor(h);
    float f = smoothstep(0., 1., h - i);
    vec3 s0 = ${stop(DISCO_STOPS[0]!)}, s1 = ${stop(DISCO_STOPS[1]!)}, s2 = ${stop(DISCO_STOPS[2]!)}, s3 = ${stop(DISCO_STOPS[3]!)};
    vec3 a = i < .5 ? s0 : i < 1.5 ? s1 : i < 2.5 ? s2 : s3;
    vec3 b = i < .5 ? s1 : i < 1.5 ? s2 : i < 2.5 ? s3 : s0;
    return mix(a, b, f);
  }
  float discoPulse(float time, float lane) { return exp(-4.5 * fract(time * ${DISCO_BEAT_HZ.toFixed(2)} - lane * .125)); }
  float discoDrop(float time) { float bar = mod(time * ${DISCO_BEAT_HZ.toFixed(2)}, 16.); return bar < 1. ? exp(-3. * bar) : 0.; }
`

/** Shapes lava-lamp-like coalescing light droplets inside existing neon tubes or signs, in the same draw call. */
export function flowingNeon(
  material: THREE.MeshStandardMaterial,
  motion: RoomMotion,
  path: 'x' | 'y' | 'z' | 'blades' | 'perimeter' | 'arch',
): void {
  material.customProgramCacheKey = () => `room-light-${path}`
  material.onBeforeCompile = (shader) => {
    shader.uniforms.roomTime = { get value() { return motion.time } }
    shader.uniforms.roomStrength = { get value() { return motion.strength } }
    const blades = path === 'blades'
    const perimeter = path === 'perimeter'
    const arch = path === 'arch'
    shader.vertexShader = `varying vec2 vTube;
      ${perimeter ? 'attribute float tubePath;' : ''}
      ` + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       vTube = ${blades ? 'uv' : perimeter ? 'vec2(tubePath, 0.)' : arch ? 'vec2(uv.x * 2.2, 0.)' : `vec2(position.${path}, 0.)`};`,
    )
    shader.fragmentShader = `
      uniform float roomTime, roomStrength;
      varying vec2 vTube;
      ${blades ? DISCO_GLSL : ''}
      float loopDistance(float x) { return fract(x + .5) - .5; }
    ` + shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      blades ? `#include <emissivemap_fragment>
       float lane = clamp(floor((vTube.x - ${NEON_BLADE_U.first}) / ${NEON_BLADE_U.spacing} + .5), 0., 6.);
       float tubeCenter = ${NEON_BLADE_U.first} + lane * ${NEON_BLADE_U.spacing};
       float across = (vTube.x - tubeCenter) / ${NEON_TUBE_HALF};
       float dL = abs(lane - 3.);
       float halfSpan = dL < .5 ? .438 : dL < 1.5 ? .293 : dL < 2.5 ? .410 : .332;
       float localY = (vTube.y - .5) / halfSpan;
       // Three buoyant wax droplets per tube rise, dwell at the caps, sway and fuse with smooth metaball necks.
       float t0 = roomTime * (.32 + .028 * sin(lane * 1.9)) + lane * 1.37;
       float t1 = roomTime * (.21 + .024 * cos(lane * 2.6)) + lane * 2.51 + 1.9;
       float t2 = roomTime * (.44 + .031 * sin(lane * 3.3 + .8)) + lane * .83 + 3.7;
       float y0 = .74 * sin(t0 + .22 * sin(2. * t0));
       float y1 = .76 * sin(t1 - .18 * sin(2. * t1));
       float y2 = .66 * sin(t2);
       float x0 = .24 * sin(t0 * 1.7 + lane);
       float x1 = -.26 * cos(t1 * 1.5 + lane * 1.4);
       float x2 = .19 * sin(t2 * 1.3 + 2.1);
       float r0 = .185 + .036 * sin(t0 * 2.1);
       float r1 = .155 + .030 * cos(t1 * 1.9);
       float r2 = .118 + .022 * sin(t2 * 2.4);
       vec2 p0 = vec2((across - x0) * .15, localY - y0);
       vec2 p1 = vec2((across - x1) * .16, localY - y1);
       vec2 p2 = vec2((across - x2) * .18, localY - y2);
       float field = (r0 * r0) / (dot(p0, p0) + .0095)
                   + (r1 * r1) / (dot(p1, p1) + .0090)
                   + (r2 * r2) / (dot(p2, p2) + .0085);
       float inSpan = 1. - smoothstep(.96, 1.12, abs(localY));
       field *= inSpan;
       float aura = smoothstep(.30, .98, field);
       float wax = smoothstep(.92, 1.72, field);
       float hot = smoothstep(1.75, 3.20, field);
       vec3 liquid = totalEmissiveRadiance * (.13 + .44 * aura + 1.38 * wax);
       liquid += (totalEmissiveRadiance * .48 + vec3(.14, .12, .16)) * hot;
       // Disco: each tube takes its own hue from the shared palette, pumps on the beat (chasing along the
       // wall) and flashes with the whole wall on every drop. The baked tube colour only shapes brightness.
       // The whole thick tube glows; the droplets ride on it as hotter blobs.
       float lum = .78 * dot(totalEmissiveRadiance, vec3(.2126, .7152, .0722)) + .55 * dot(liquid, vec3(.2126, .7152, .0722));
       vec3 hue = discoColor(roomTime, lane);
       float hueLum = max(.2, dot(hue, vec3(.2126, .7152, .0722)));
       float beat = discoPulse(roomTime, lane);
       float drop = discoDrop(roomTime);
       float breathe = .5 + .5 * sin(roomTime * .9 + lane * 1.1);
       float gain = .42 + .95 * beat + .22 * breathe + 1.1 * drop;
       vec3 disco = hue * (lum / hueLum) * gain * .62;
       disco += vec3(1., .96, 1.) * hot * lum * (.35 + .5 * beat + drop);
       totalEmissiveRadiance = mix(totalEmissiveRadiance * .82, disco, roomStrength);`
      : `#include <emissivemap_fragment>
       float p = vTube.x * ${perimeter || arch ? '1.' : '.72'};
       float d0 = loopDistance(p - roomTime * .15);
       float d1 = loopDistance(p * ${perimeter ? '2.' : '1.45'} + roomTime * .105 + .23);
       float r0 = .155 + .032 * sin(roomTime * .95 + p * 3.14159);
       float r1 = .122 + .024 * cos(roomTime * .78 - p * 3.14159);
       // 1D periodic metaballs: counter-drifting light droplets stretch, fuse and pinch apart along the tube.
       float field = (r0 * r0) / (d0 * d0 + .0085) + (r1 * r1) / (d1 * d1 + .0080);
       float aura = smoothstep(.32, 1.0, field);
       float wax = smoothstep(.95, 1.75, field);
       float hot = smoothstep(1.80, 3.10, field);
       vec3 liquid = totalEmissiveRadiance * (.20 + .42 * aura + 1.22 * wax);
       liquid += totalEmissiveRadiance * (.26 * hot) * vec3(1.05, 1.35, 1.65);
       totalEmissiveRadiance = mix(totalEmissiveRadiance * .88, liquid, roomStrength);`,
    )
  }
}

/** Layered flame tongues and, on desktop levels, a few embers in the same small hearth surface. */
export function hearthFlame(motion: RoomMotion, embers: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    uniforms: {
      roomTime: { get value() { return motion.time } },
      roomStrength: { get value() { return motion.strength } },
    },
    vertexShader: `
      varying vec2 vUV;
      void main() {
        vUV = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform float roomTime, roomStrength;
      varying vec2 vUV;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
      }
      void main() {
        float y = vUV.y;
        // the gas rises, whirls break the tongues up the more the higher they are
        float rise = roomTime * 1.5;
        vec2 q = vec2(vUV.x * 6., y * 3.2 - rise);
        float whirl = noise(q) * .6 + noise(q * 2.1 + 7.) * .28 + noise(q * 4.3 + 3.) * .12;
        float x = vUV.x + (whirl - .5) * .24 * smoothstep(.05, .7, y);
        // three beds of fire of their own height, flat out at the sides
        float bed = .30 * exp(-pow((x - .28) * 7.5, 2.)) + .52 * exp(-pow((x - .5) * 6., 2.)) + .34 * exp(-pow((x - .71) * 7., 2.));
        bed *= .82 + .36 * noise(vec2(vUV.x * 3. + 11., roomTime * .9));
        float heat = bed * (1.25 - whirl * .55) - y;
        float fire = smoothstep(0., .2, heat) * smoothstep(.0, .5, whirl + heat);
        float sparks = 0.;
        ${embers ? `for (int i = 0; i < 5; i++) {
          float seed = float(i) * 1.63;
          float age = fract(roomTime * (.33 + float(i) * .022) + seed);
          vec2 rise = vec2(.5 + .21 * sin(seed + age * 2.3), .29 + age * .66);
          vec2 delta = (vUV - rise) * vec2(1.6, 1.);
          sparks += (1. - smoothstep(.002, .017, length(delta))) * sin(age * 3.14159) * .62;
        }` : ''}
        float base = smoothstep(.02, .10, y);
        // dull red at the edge, orange, then yellow where it is hottest
        vec3 color = mix(vec3(.9, .11, .015), vec3(1.5, .46, .08), smoothstep(.02, .2, heat));
        color = mix(color, vec3(1.9, 1.15, .42), smoothstep(.16, .42, heat));
        gl_FragColor = vec4(color, (fire * base * .84 + sparks * roomStrength) * (.7 + .30 * roomStrength));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}
