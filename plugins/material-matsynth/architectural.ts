import * as THREE from 'three'
import type { MountContext } from '../../src/plugins/types'
import { bindFinish } from './finish'
import { surfaceDetail } from './surface-detail'
import { slatePattern } from './slate-pattern'
import { brickPattern, previewBrick } from './brick-pattern'
import type { Matter } from './kernel'
import { finishes, type MaterialLibrary } from './library'

export const architecturalKeys = [
  'oak',
  'plaster',
  'stone',
  'metal',
  'glass',
  'water',
  'brick',
  'slate',
  'concrete',
] as const
export type ArchitecturalKey = (typeof architecturalKeys)[number]

export type ArchitecturalOptions = {
  /** Multiplies the procedural albedo, in sRGB hexadecimal. */
  tint?: number
  /** False skips Matsynth binding and all texture generation. */
  detail?: boolean
  /** Authored albedo, surface relief and optical coatings for editable models. */
  studio?: boolean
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
  concrete: {
    matter: 'concrete',
    fallback: 0xaba99f,
    tint: 0xc6c2b7,
    roughness: 0.84,
    metalness: 0,
    repeatPerMetre: 0.85,
    relief: 0.55,
  },
  brick: {
    matter: 'brick',
    fallback: 0xa96c5c,
    tint: 0xc18570,
    roughness: 0.94,
    metalness: 0,
    repeatPerMetre: 1,
    relief: 0.22,
  },
  slate: {
    matter: 'stone',
    fallback: 0x50565c,
    tint: 0x515860,
    roughness: 0.74,
    metalness: 0,
    repeatPerMetre: 1,
    relief: 0.19,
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

type OpticalKind = 'glassNormal' | 'waterNormal' | 'waterTint'
type OpticalTile = { texture: THREE.DataTexture; users: number }
const opticalTiles = new Map<OpticalKind, OpticalTile>()

// The lattice wraps on both axes. The smooth value noise makes irregular
// ripples without a visible grid or a per-frame animation cost.
function noiseSample(ix: number, iy: number, cells: number) {
  ix = ((ix % cells) + cells) % cells
  iy = ((iy % cells) + cells) % cells
  let n = (Math.imul(ix + 31, 0x1f123bb5) ^ Math.imul(iy + 79, 0x5f356495)) >>> 0
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b) >>> 0
  return (((n ^ (n >>> 16)) >>> 0) / 0xffffffff) * 2 - 1
}
function periodicNoise(u: number, v: number, cells: number) {
  const x = u * cells,
    y = v * cells,
    x0 = Math.floor(x),
    y0 = Math.floor(y)
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
  const tx = fade(x - x0),
    ty = fade(y - y0)
  const low = THREE.MathUtils.lerp(noiseSample(x0, y0, cells), noiseSample(x0 + 1, y0, cells), tx)
  const high = THREE.MathUtils.lerp(
    noiseSample(x0, y0 + 1, cells),
    noiseSample(x0 + 1, y0 + 1, cells),
    tx,
  )
  return THREE.MathUtils.lerp(low, high, ty)
}

// These waves are a static visual approximation, not simulated water caustics.
function opticalHeight(kind: Exclude<OpticalKind, 'waterTint'>, u: number, v: number) {
  const angle = 2 * Math.PI
  if (kind === 'glassNormal')
    return (
      0.53 * Math.sin(angle * (2 * u + v)) +
      0.3 * Math.sin(angle * (u - 3 * v)) +
      0.17 * Math.sin(angle * (4 * u + 2 * v))
    )
  const warp = periodicNoise(u, v, 4)
  return (
    0.54 * periodicNoise(u, v, 6) +
    0.24 * periodicNoise(u, v, 13) +
    0.1 * periodicNoise(u, v, 29) +
    0.18 * Math.sin(angle * (2 * u + 6 * v) + 1.3 * warp)
  )
}

function makeOpticalTexture(kind: OpticalKind) {
  const size = kind === 'glassNormal' ? 64 : 128
  const data = new Uint8Array(size * size * 4)
  const step = 1 / size
  const heights =
    kind === 'waterNormal'
      ? Float32Array.from({ length: size * size }, (_, i) =>
          opticalHeight('waterNormal', (i % size) / size, Math.floor(i / size) / size),
        )
      : undefined
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size,
        offset = (y * size + x) * 4
      if (kind === 'waterTint') {
        // Smooth, non-directional variations keep reflected light subtle.
        const light = 0.94 + 0.045 * (0.65 * periodicNoise(u, v, 7) + 0.35 * periodicNoise(u, v, 15))
        data[offset] = Math.round(255 * light * 0.97)
        data[offset + 1] = Math.round(255 * light)
        data[offset + 2] = Math.round(255 * light)
      } else {
        const amplitude = kind === 'glassNormal' ? 0.003 : 0.013
        const dx = heights
          ? (heights[y * size + ((x + 1) % size)] - heights[y * size + ((x + size - 1) % size)]) /
            (2 * step)
          : (opticalHeight('glassNormal', u + step, v) - opticalHeight('glassNormal', u - step, v)) /
            (2 * step)
        const dy = heights
          ? (heights[((y + 1) % size) * size + x] - heights[((y + size - 1) % size) * size + x]) /
            (2 * step)
          : (opticalHeight('glassNormal', u, v + step) - opticalHeight('glassNormal', u, v - step)) /
            (2 * step)
        const nx = -dx * amplitude,
          ny = -dy * amplitude,
          length = Math.hypot(nx, ny, 1)
        data[offset] = Math.round(((nx / length) * 0.5 + 0.5) * 255)
        data[offset + 1] = Math.round(((ny / length) * 0.5 + 0.5) * 255)
        data[offset + 2] = Math.round(((1 / length) * 0.5 + 0.5) * 255)
      }
      data[offset + 3] = 255
    }
  const texture = new THREE.DataTexture(data, size, size)
  texture.name = 'Forma optics/' + kind
  texture.colorSpace = kind === 'waterTint' ? THREE.SRGBColorSpace : THREE.NoColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  const repeats = kind === 'glassNormal' ? 0.8 : 0.75
  texture.repeat.set(repeats, repeats)
  texture.generateMipmaps = true
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

/** Materials share each small immutable tile until the last surface is removed. */
function acquireOpticalTexture(kind: OpticalKind) {
  let entry = opticalTiles.get(kind)
  if (!entry) {
    entry = { texture: makeOpticalTexture(kind), users: 0 }
    opticalTiles.set(kind, entry)
  }
  const tile = entry
  tile.users++
  let released = false
  return {
    texture: tile.texture,
    dispose() {
      if (released) return
      released = true
      if (--tile.users) return
      opticalTiles.delete(kind)
      tile.texture.dispose()
    },
  }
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
  const studio = options.studio === true
  const coated = studio && (key === 'oak' || key === 'metal')
  const Solid = coated ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial
  const material = profile
    ? new Solid({
        color: options.tint ?? profile.fallback,
        roughness: profile.roughness,
        metalness: profile.metalness,
      })
    : key === 'glass'
      ? new THREE.MeshPhysicalMaterial({
          color: options.tint ?? 0xd9eef0,
          // Fresnel reflection follows the dielectric IOR of window glass.
          metalness: 0,
          ior: 1.5,
          roughness: 0.07,
          clearcoat: 0.35,
          clearcoatRoughness: 0.06,
          transparent: true,
          opacity: 0.25,
          depthWrite: false,
          side: THREE.DoubleSide,
          forceSinglePass: true,
          envMapIntensity: 1.05,
        })
      : new THREE.MeshPhysicalMaterial({
          color: options.tint ?? 0x79aaa3,
          // Water is a dielectric; reflectivity comes from the IOR, not metal.
          metalness: 0,
          ior: 1.333,
          roughness: 0.13,
          clearcoat: 0,
          envMapIntensity: 1.05,
        })
  if (studio && material instanceof THREE.MeshPhysicalMaterial) {
    if (key === 'glass') {
      material.opacity = 1
      material.transmission = 0.91
      material.thickness = 0.006
      material.roughness = 0.048
      material.color.lerp(new THREE.Color(0xffffff), 0.61)
      material.clearcoat = 0.28
      material.specularIntensity = 1
    } else if (key === 'water') {
      material.roughness = 0.085
      material.clearcoat = 0.36
      material.clearcoatRoughness = 0.09
    } else {
      material.clearcoat = key === 'oak' ? 0.25 : 0.085
      material.clearcoatRoughness = key === 'oak' ? 0.35 : 0.28
    }
  }
  if (studio) {
    // An overhead diffuser contributes less diffuse energy than the specular
    // strip lights reflected at eye level. Preserve the latter on conductors.
    const reflect = key === 'metal' ? 1.36 : key === 'glass' || key === 'water' ? 1.62 : 1
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <aomap_fragment>',
        '#include <aomap_fragment>\nreflectedLight.indirectSpecular *= ' + reflect.toFixed(3) + ';',
      )
    }
    material.customProgramCacheKey = () => 'forma-finish-' + reflect
  }
  material.name = 'Forma architecture/' + key
  if (profile && options.vertical) rotateTextureCoordinates(material)
  let release = () => {}
  const optics: Array<ReturnType<typeof acquireOpticalTexture>> = []
  const patternFor = key === 'brick' ? brickPattern : key === 'slate' ? slatePattern : undefined
  const preview =
    options.detail === false
      ? undefined
      : key === 'brick'
        ? previewBrick(options.tint ?? solids.brick.tint)
        : key === 'slate'
          ? slatePattern(undefined, options.tint ?? solids.slate.tint)
          : undefined
  if (preview) {
    material.map = preview
    material.color.setHex(0xffffff)
  }
  try {
    if (profile && options.detail !== false)
      release = bindFinish(
        ctx,
        material,
        profile.matter,
        {
          color: patternFor ? 0xffffff : (options.tint ?? profile.tint),
          ...(patternFor
            ? {
                overlay: (target: THREE.MeshStandardMaterial, source: THREE.DataTexture) => {
                  const pattern = patternFor(source, options.tint ?? profile.tint)
                  target.map = pattern
                  return () => {
                    if (target.map === pattern) target.map = null
                    pattern.dispose()
                  }
                },
              }
            : {}),
          ...(studio && !patternFor ? { prepare: surfaceDetail } : {}),
          metalness: studio && key === 'metal' ? 0.86 : profile.metalness,
          roughness: studio && !patternFor ? 1 : profile.roughness,
          relief: studio && !patternFor ? (key === 'stone' ? 0.49 : 0.84) : profile.relief,
          repeat: [profile.repeatPerMetre, profile.repeatPerMetre],
        },
        library,
      )
    if (!profile && options.detail !== false) {
      const normal = acquireOpticalTexture(key === 'glass' ? 'glassNormal' : 'waterNormal')
      optics.push(normal)
      material.normalMap = normal.texture
      material.normalScale.setScalar(key === 'glass' ? 0.35 : 0.75)
      if (key === 'water') {
        const tint = acquireOpticalTexture('waterTint')
        optics.push(tint)
        material.map = tint.texture
      }
      material.needsUpdate = true
    }
  } catch (error) {
    release()
    preview?.dispose()
    for (const tile of optics) tile.dispose()
    material.dispose()
    throw error
  }
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    ctx.signal.removeEventListener('abort', dispose)
    release()
    preview?.dispose()
    for (const tile of optics) tile.dispose()
    material.dispose()
  }
  ctx.signal.addEventListener('abort', dispose, { once: true })
  // request() can synchronously abort while a cached tile is being applied.
  if (ctx.signal.aborted) dispose()
  return { material, dispose }
}

/** Derive warm-up from the same surface profiles as the mounted meshes. */
export function surfaceMatter(key: string) {
  return Object.hasOwn(solids, key) ? solids[key as keyof typeof solids].matter : undefined
}
