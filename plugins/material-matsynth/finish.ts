import * as THREE from 'three'
import type { MountContext } from '../../src/plugins/types'
import type { Matter } from './kernel'
import { finishes, type MaterialLibrary } from './library'
import type { Finish } from './worker'

export type FinishOptions = {
  color?: number
  metalness?: number
  roughness?: number
  relief?: number
  repeat?: [number, number]
  /** Keep the existing map and use this adapter to combine the PBR albedo with it. */
  overlay?: (material: THREE.MeshStandardMaterial, albedo: THREE.DataTexture) => void
}

function texture(tile: Finish, plane: 'albedo' | 'normal' | 'surface', repeat: [number, number]) {
  const map = new THREE.DataTexture(
    tile[plane],
    tile.size,
    tile.size,
    plane === 'surface' ? THREE.RGFormat : THREE.RGBAFormat,
  )
  map.name = 'Matsynth/' + tile.material + '/' + plane
  map.colorSpace = plane === 'albedo' ? THREE.SRGBColorSpace : THREE.NoColorSpace
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.repeat.set(...repeat)
  map.flipY = true
  map.generateMipmaps = true
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.anisotropy = 8
  map.needsUpdate = true
  return map
}

/** Lease a finish on a borrowed MeshStandardMaterial. The caller can detach
 * early or let its mount signal do so. The underlying maps stay host-owned. */
export function bindFinish(
  ctx: Pick<MountContext, 'signal' | 'request'>,
  target: THREE.MeshStandardMaterial,
  matter: Matter,
  options: FinishOptions = {},
  library: MaterialLibrary = finishes,
) {
  if (ctx.signal.aborted) return () => {}
  const repeat = options.repeat ?? [1, 1]
  const detach = library.bind(matter, (tile) => {
    const prior = {
      map: target.map,
      normalMap: target.normalMap,
      roughnessMap: target.roughnessMap,
      roughness: target.roughness,
      metalness: target.metalness,
      onBeforeCompile: target.onBeforeCompile,
      customProgramCacheKey: target.customProgramCacheKey,
    }
    const color = target.color.clone()
    const scale = target.normalScale.clone()
    const map = texture(tile, 'albedo', repeat)
    const normal = texture(tile, 'normal', repeat)
    const surface = texture(tile, 'surface', repeat)
    const restore = () => {
      Object.assign(target, prior)
      target.color.copy(color)
      target.normalScale.copy(scale)
      target.needsUpdate = true
      map.dispose()
      normal.dispose()
      surface.dispose()
      if (!ctx.signal.aborted) ctx.request()
    }
    try {
      if (options.overlay) options.overlay(target, map)
      else target.map = map
      target.normalMap = normal
      target.roughnessMap = surface // Three samples G. R holds normalized height.
      target.normalScale.setScalar(options.relief ?? 1)
      target.roughness = options.roughness ?? 1
      target.metalness = options.metalness ?? prior.metalness
      if (options.color !== undefined) target.color.setHex(options.color)
      target.needsUpdate = true
      ctx.request()
      return restore
    } catch (error) {
      restore()
      throw error
    }
  })
  function dispose() {
    ctx.signal.removeEventListener('abort', dispose)
    detach()
  }
  ctx.signal.addEventListener('abort', dispose, { once: true })
  return dispose
}
