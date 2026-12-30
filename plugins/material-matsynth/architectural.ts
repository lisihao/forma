import * as THREE from 'three'
import type { MountContext } from '../../src/plugins/types'
import { bindFinish } from './finish'
import type { Matter } from './kernel'
import { finishes, type MaterialLibrary } from './library'

export const architecturalKeys = ['oak', 'plaster', 'stone', 'metal', 'glass', 'water'] as const
export type ArchitecturalKey = (typeof architecturalKeys)[number]

export type ArchitecturalOptions = {
  /** Multiplies the procedural albedo, in sRGB hexadecimal. */
  tint?: number
  /** False skips Matsynth binding and all texture generation. */
  detail?: boolean
  /** Rotate the texture coordinates, including tangent-space normals, by 90 degrees. */
  vertical?: boolean
}

type SolidProfile = {
  matter: Matter
  fallback: number
  tint: number
  roughness: number
  metalness: number
  /** Number of texture repeats per metre of geometry UV. */
  repeatPerMetre: number
  relief: number
}

// Geometry UVs are expected in metres, so a material has the same scale on
// different objects. Tints apply over Matsynth's own generated colour.
const solids: Record<Exclude<ArchitecturalKey, 'glass' | 'water'>, SolidProfile> = {
  oak: {
    matter: 'oak',
    fallback: 0x98653f,
    tint: 0xffe1b9,
    roughness: 0.58,
    metalness: 0,
    repeatPerMetre: 1.25,
    relief: 0.32,
  },
  plaster: {
    matter: 'drywall',
    fallback: 0xe7ddca,
    tint: 0xfff5e6,
    roughness: 0.88,
    metalness: 0,
    repeatPerMetre: 2,
    relief: 0.13,
  },
  stone: {
    matter: 'stone',
    fallback: 0xbcb4a2,
    tint: 0xe8e0d0,
    roughness: 0.83,
    metalness: 0,
    repeatPerMetre: 1.5,
    relief: 0.23,
  },
  metal: {
    matter: 'brushed_steel',
    fallback: 0x574a39,
    tint: 0xb3a07e,
    roughness: 0.38,
    metalness: 0.8,
    repeatPerMetre: 3,
    relief: 0.12,
  },
}

/**
 * Orient a tile per material without mutating shared GPU textures. The tangent
 * normal needs the inverse UV rotation as well, or highlights turn incorrectly.
 */
function rotateTextureCoordinates(material: THREE.MeshStandardMaterial) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <uv_vertex>',
      `#include <uv_vertex>
#ifdef USE_MAP
  vMapUv = vec2(-vMapUv.y, vMapUv.x);
#endif
#ifdef USE_NORMALMAP
  vNormalMapUv = vec2(-vNormalMapUv.y, vNormalMapUv.x);
#endif
#ifdef USE_ROUGHNESSMAP
  vRoughnessMapUv = vec2(-vRoughnessMapUv.y, vRoughnessMapUv.x);
#endif`,
    )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      THREE.ShaderChunk.normal_fragment_maps.replace(
        'mapN.xy *= normalScale;',
        'mapN.xy = vec2(mapN.y, -mapN.x);\nmapN.xy *= normalScale;',
      ),
    )
  }
  material.customProgramCacheKey = () => 'forma-architectural-uv-rotation-90-v1'
}

function checkTint(tint: number | undefined) {
  if (tint !== undefined && (!Number.isInteger(tint) || tint < 0 || tint > 0xffffff))
    throw new RangeError('Architectural tint must be an sRGB hex colour')
}

/**
 * A host-owned material with an optional Matsynth lease. Dispose once per
 * surface, or abort the mount signal. Repeated finishes share texture storage.
 * Geometry UVs must be expressed in metres, not normalized to the object.
 */
export function architecturalFinish(
  ctx: Pick<MountContext, 'signal' | 'request'>,
  key: ArchitecturalKey,
  options: ArchitecturalOptions = {},
  library: MaterialLibrary = finishes,
): { material: THREE.MeshStandardMaterial; dispose(): void } {
  if (!(architecturalKeys as readonly string[]).includes(key))
    throw new RangeError('Unknown architectural material: ' + key)
  if (ctx.signal.aborted)
    throw new Error('Cannot create an architectural material for an aborted mount')
  checkTint(options.tint)
  const profile = key !== 'glass' && key !== 'water' ? solids[key] : undefined
  const material = profile
    ? new THREE.MeshStandardMaterial({
        color: options.tint ?? profile.fallback,
        roughness: profile.roughness,
        metalness: profile.metalness,
      })
    : key === 'glass'
      ? new THREE.MeshPhysicalMaterial({
          color: options.tint ?? 0xd9eef0,
          metalness: 0.08,
          roughness: 0.09,
          clearcoat: 0.7,
          clearcoatRoughness: 0.08,
          transparent: true,
          opacity: 0.25,
          depthWrite: false,
          side: THREE.DoubleSide,
          envMapIntensity: 1.05,
        })
      : new THREE.MeshPhysicalMaterial({
          color: options.tint ?? 0x6b9f99,
          metalness: 0.24,
          roughness: 0.2,
          clearcoat: 0.72,
          clearcoatRoughness: 0.1,
          envMapIntensity: 1.05,
        })
  material.name = 'Forma architecture/' + key
  if (profile && options.vertical) rotateTextureCoordinates(material)
  let release = () => {}
  try {
    if (profile && options.detail !== false)
      release = bindFinish(
        ctx,
        material,
        profile.matter,
        {
          color: options.tint ?? profile.tint,
          metalness: profile.metalness,
          roughness: profile.roughness,
          relief: profile.relief,
          repeat: [profile.repeatPerMetre, profile.repeatPerMetre],
        },
        library,
      )
  } catch (error) {
    material.dispose()
    throw error
  }
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    ctx.signal.removeEventListener('abort', dispose)
    release()
    material.dispose()
  }
  ctx.signal.addEventListener('abort', dispose, { once: true })
  // request() can synchronously abort while a cached tile is being applied.
  if (ctx.signal.aborted) dispose()
  return { material, dispose }
}
