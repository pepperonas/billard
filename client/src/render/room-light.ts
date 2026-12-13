import * as THREE from 'three'

/** Modulates existing emissive trim, with no added lights, textures or draw calls. */
export function flowingNeon(material: THREE.MeshStandardMaterial, time: { value: number }, alongZ: boolean): void {
  material.customProgramCacheKey = () => `flowing-neon-${alongZ}`
  material.onBeforeCompile = (shader) => {
    shader.uniforms.roomTime = time
    shader.vertexShader = 'varying float tubeDistance;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       tubeDistance = position.x${alongZ ? ' + position.z * .83' : ''};`,
    )
    shader.fragmentShader = 'uniform float roomTime;\nvarying float tubeDistance;\n' + shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
       float wave = .5 + .5 * sin(tubeDistance * 3.1 - roomTime * .95 + sin(tubeDistance * 1.4 + roomTime * .22));
       float glow = smoothstep(.3, .92, wave);
       totalEmissiveRadiance *= .56 + glow * .67;`,
    )
  }
}

/** A single small flame surface recessed into the fireplace. */
export function hearthFlame(time: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    uniforms: { roomTime: time },
    vertexShader: `
      varying vec2 vUV;
      void main() {
        vUV = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform float roomTime;
      varying vec2 vUV;
      void main() {
        float y = vUV.y;
        float centers = (vUV.x - .5 + y * .065 * sin(y * 10. - roomTime * 2.8)) * 3.;
        float height = .55 + .17 * sin(centers * 8. + roomTime * 3.4)
                          + .12 * sin(centers * 15. - roomTime * 2.);
        float body = (1. - smoothstep(height - .16, height, y))
                   * (1. - smoothstep(.15, 1.4, abs(centers)))
                   * smoothstep(0., .12, y);
        vec3 color = mix(vec3(1., .49, .15), vec3(.82, .13, .025), y);
        gl_FragColor = vec4(color, .76 * body);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}
