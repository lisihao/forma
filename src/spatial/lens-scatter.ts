import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

/** A small, scene-linear estimate of light entering the lens. Each pixel
 * integrates a 4 x 4 footprint with four bilinear reads. Fixed-function mips
 * give the resolve two continuously filtered radii, even on narrow mullions.
 * The alpha channel carries local luminance for shadow recovery. */
export function lensScatter(renderer: THREE.WebGLRenderer, source: THREE.Texture) {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  })
  const step = new THREE.Vector2()
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: { source: { value: source }, stride: { value: step } },
    vertexShader: `
      varying vec2 coord;
      void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}
    `,
    fragmentShader: `
      varying vec2 coord;
      uniform sampler2D source;
      uniform vec2 stride;
      vec4 gatherLight(vec2 uv){
        vec3 rgb=texture2D(source,uv).rgb;
        float y=dot(rgb,vec3(.2126,.7152,.0722));
        float scatter=smoothstep(.12,.75,y)*min(.5,1./max(.0001,y));
        return vec4(min(rgb*scatter,vec3(1.)),min(y,1.));
      }
      void main(){
        vec2 d=vec2(stride.x,-stride.y);
        gl_FragColor=.25*(gatherLight(coord+stride)+gatherLight(coord-stride)
                       +gatherLight(coord+d)+gatherLight(coord-d));
      }
    `,
  })
  const quad = new FullScreenQuad(material)
  let valid = false
  return {
    texture: target.texture,
    update(size: THREE.Vector2, changed: boolean, enabled: boolean) {
      if (changed) valid = false
      if (!enabled || valid) return false
      step.set(1 / size.x, 1 / size.y)
      target.setSize(Math.ceil(size.x / 4), Math.ceil(size.y / 4))
      renderer.setRenderTarget(target)
      quad.render(renderer)
      renderer.setRenderTarget(null)
      valid = true
      return true
    },
    dispose() {
      quad.dispose()
      material.dispose()
      target.dispose()
    },
  }
}
