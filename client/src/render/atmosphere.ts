import * as THREE from 'three'
import { SKIP_OVERRIDE } from './post.ts'

/** One open, feathered volume proxy and a single GPU-animated point batch. */
export function lampAtmosphere(length: number, width: number, bottom: number, color: THREE.Color, dense: boolean): THREE.Group {
  const group = new THREE.Group()
  group.name = 'lamp-atmosphere'
  group.userData[SKIP_OVERRIDE] = true
  const height = bottom - 0.1
  const cone = new THREE.CylinderGeometry(0.42, 0.64, height, 24, 1, true)
  cone.scale(length, 1, width)
  cone.translate(0, 0.1 + height / 2, 0)
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide,
    uniforms: { tint: { value: color }, fade: { value: 1 }, density: { value: dense ? 0.039 : 0.023 } },
    vertexShader: `
      varying vec2 vUV;
      varying vec3 vNormal, vEye;
      void main() {
        vec4 p = modelViewMatrix * vec4(position, 1.);
        vUV = uv;
        vNormal = normalMatrix * normal;
        vEye = -p.xyz;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      varying vec2 vUV;
      varying vec3 vNormal, vEye;
      uniform vec3 tint;
      uniform float fade, density;
      void main() {
        float fringe = abs(dot(normalize(vNormal), normalize(vEye)));
        float vertical = smoothstep(0., .34, vUV.y) * (1. - smoothstep(.72, 1., vUV.y));
        gl_FragColor = vec4(tint, fringe * fringe * vertical * fade * density);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  group.add(new THREE.Mesh(cone, material))

  const positions = new Float32Array((dense ? 44 : 26) * 3)
  for (let i = 0; i < positions.length / 3; i++) {
    const angle = i * 2.399963
    const radius = Math.sqrt((i * 13 % 47 + 0.5) / 47)
    positions.set([Math.cos(angle) * radius * length * 0.38, 0.24 + (i * 11 % 31) / 31 * (bottom - 0.42), Math.sin(angle) * radius * width * 0.37], i * 3)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  const dust = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { tint: { value: color }, fade: { value: 1 }, time: { value: 0 } },
    vertexShader: `
      uniform float time;
      varying float glint;
      void main() {
        float phase = position.x * 17. + position.z * 7.;
        vec3 drift = vec3(sin(time * .35 + phase), sin(time * .26 + phase), cos(time * .41 + phase)) * .032;
        vec4 p = modelViewMatrix * vec4(position + drift, 1.);
        gl_Position = projectionMatrix * p;
        gl_PointSize = clamp(10. / -p.z, 1.25, 4.);
        glint = .5 + .5 * sin(time * .6 + phase);
      }`,
    fragmentShader: `
      uniform vec3 tint;
      uniform float fade;
      varying float glint;
      void main() {
        float falloff = 1. - smoothstep(.05, .5, length(gl_PointCoord - .5));
        gl_FragColor = vec4(tint, falloff * fade * (.06 + .15 * glint));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  group.add(new THREE.Points(geometry, dust))
  group.userData.update = (opacity: number, dt: number) => {
    material.uniforms.fade!.value = opacity
    dust.uniforms.fade!.value = opacity
    dust.uniforms.time!.value += dt
  }
  return group
}
