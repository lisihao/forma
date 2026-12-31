import * as THREE from 'three'
import { studioRadiance } from './studio-radiance'

/** Retain only the filtered cube. No network requests, readback or animation. */
export function studioEnvironment(renderer: THREE.WebGLRenderer) {
  if (!renderer.extensions.has('EXT_color_buffer_float')) return
  const width = 512
  const image = new THREE.DataTexture(
    studioRadiance(width, 'three'),
    width,
    width / 2,
    THREE.RGBAFormat,
    THREE.FloatType,
  )
  image.mapping = THREE.EquirectangularReflectionMapping
  image.colorSpace = THREE.LinearSRGBColorSpace
  image.needsUpdate = true
  const pmrem = new THREE.PMREMGenerator(renderer)
  try {
    const result = pmrem.fromEquirectangular(image)
    result.texture.name = 'Forma daylight studio PMREM'
    result.texture.userData.studioLight = true
    return result
  } finally {
    pmrem.dispose()
    image.dispose()
  }
}
