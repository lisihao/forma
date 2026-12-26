import * as THREE from 'three'
import type { WorldContext } from '../../src/plugins/types'
import { bindFinish, type FinishOptions } from '../material-matsynth/finish'
import type { Matter } from '../material-matsynth/kernel'

/** Keep the live atlas, lettering, status stamps and instance picking intact.
 * cell.w marks a cloth binding independently of the live stamp in cell.z.
 * The stable uniform is also used when Three reuses the compiled program. */
function linenOverlay(): FinishOptions['overlay'] {
  const weave = new THREE.Uniform<THREE.Texture | null>(null)
  return (material, map) => {
    const atlas = material.onBeforeCompile
    const base = material.customProgramCacheKey()
    weave.value = map
    material.customProgramCacheKey = () => base + '/woven-cover-v1'
    material.onBeforeCompile = (shader, renderer) => {
      atlas.call(material, shader, renderer)
      shader.uniforms.coverWeave = weave
      const varying = 'varying float vCloth;\n'
      shader.vertexShader =
        varying +
        shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvCloth = cell.w;')
      shader.fragmentShader =
        varying +
        'uniform sampler2D coverWeave;\n' +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            `
          #include <color_fragment>
          float paper = step(0.17, vStamp.x) * step(vStamp.x, 0.78)
                      * step(0.13, vStamp.y) * step(vStamp.y, 0.40);
          float cloth = vCloth * (1.0 - paper) * step(vStamp.y, 0.766);
          vec3 yarn = texture2D(coverWeave, vNormalMapUv).rgb;
          diffuseColor.rgb *= mix(vec3(1.0), yarn / vec3(0.45,0.41,0.35), cloth);
        `,
          )
          .replace(
            '#include <roughnessmap_fragment>',
            `
          #include <roughnessmap_fragment>
          roughnessFactor = mix(0.82, roughnessFactor, cloth);
        `,
          )
          .replace(
            '#include <normal_fragment_maps>',
            `
          vec3 unboundNormal = normal;
          #include <normal_fragment_maps>
          normal = mix(unboundNormal, normal, cloth);
        `,
          )
    }
    return () => {
      weave.value = null
    }
  }
}

export function atelierFinishes(
  ctx: WorldContext,
  group: THREE.Group,
  lamp: {
    brass: THREE.MeshStandardMaterial
    foot: THREE.MeshStandardMaterial
    glaze: THREE.MeshStandardMaterial
  },
) {
  const leases: (() => void)[] = []
  const coat = (mat: THREE.MeshStandardMaterial, type: Matter, options: FinishOptions) =>
    leases.push(bindFinish(ctx, mat, type, options))
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshStandardMaterial))
      return
    const mat = object.material
    if (object.name === 'desk')
      coat(mat, 'floorboard', {
        repeat: [1.77, 2.27],
        relief: 4.1,
        roughness: 1.08,
        color: 0xcfaf9d,
      })
    if (object.name === 'plaster')
      coat(mat, 'stone', {
        repeat: [3.1, 3.1],
        relief: 0.58,
        color: 0xebe2da,
      })
    if (object.name === 'desk-items')
      coat(mat, 'linen', {
        repeat: [0.94, 1.28],
        relief: 1.65,
        overlay: linenOverlay(),
      })
    if (mat.name === 'writing-tools')
      coat(mat, 'porcelain', {
        metalness: 0,
        roughness: 2,
        relief: 2,
      })
  })
  coat(lamp.glaze, 'porcelain', { color: 0xcbdcd3, roughness: 2.4, relief: 2.4 })
  coat(lamp.brass, 'brushed_steel', { color: 0xffc574, metalness: 0.88, relief: 4.5 })
  coat(lamp.foot, 'granite', { color: 0x9fa7a3, roughness: 2, metalness: 0.08 })
  return () => leases.forEach((release) => release())
}
