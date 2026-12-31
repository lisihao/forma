import * as THREE from 'three'

/** Bake a running bond over a real Matsynth clay sample. One tile represents
 *  0.44 × 0.15 m: two 0.22 m bricks across and two 0.075 m courses high.
 *  The texture is ordinary glTF data, not a runtime shader. */
export function brickPattern(source: THREE.DataTexture, tint: number) {
  const image = source.image as { data: Uint8Array; width: number; height: number }
  const { width, height, data } = image
  if (data.length !== width * height * 4) throw Error('Invalid brick source texture')
  const out = new Uint8Array(data.length)
  const rgb = [(tint >> 16) & 255, (tint >> 8) & 255, tint & 255]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const rowPosition = ((y / height) * 2) % 1
      const row = Math.floor((y / height) * 2)
      const colPosition = ((x / width) * 2 + row * 0.5) % 1
      // Feather the edge of each joint while retaining its contrast after
      // mipmap averaging at small display sizes.
      const joint = Math.min(Math.min(rowPosition, 1 - rowPosition) / 0.067,
        Math.min(colPosition, 1 - colPosition) / 0.023)
      const mortar = joint < 1
      const brick = Math.floor((x / width) * 2 + row * 0.5) % 2
      const variation = 0.93 + ((brick * 17 + row * 29) % 13) / 100
      const i = (y * width + x) * 4
      for (let c = 0; c < 3; c++) {
        const clay = 95 + data[i + c] * 0.45
        const body = Math.min(232, Math.round((clay * rgb[c] / 255) * variation * 1.28))
        if (!mortar) out[i + c] = body
        else {
          const edge = Math.max(0, Math.min(1, (joint - 0.95) / 0.05))
          const shade = 1 - 0.01 * joint
          out[i + c] = Math.round(([194, 184, 171][c] * shade) * (1 - edge) + body * edge)
        }
      }
      out[i + 3] = 255
    }
  const result = new THREE.DataTexture(out, width, height, THREE.RGBAFormat)
  result.name = 'Forma running-bond brick (0.22 × 0.075 m)'
  result.colorSpace = THREE.SRGBColorSpace
  result.wrapS = result.wrapT = THREE.RepeatWrapping
  result.repeat.set(1 / 0.44, 1 / 0.15)
  result.flipY = true
  result.generateMipmaps = true
  result.magFilter = THREE.LinearFilter
  result.minFilter = THREE.LinearMipmapLinearFilter
  result.anisotropy = 8
  result.needsUpdate = true
  return result
}

/** A cold mount already shows the declared courses. The PBR lease replaces
 * this neutral clay tile when ready and restores it if the plugin detaches. */
export function previewBrick(tint: number) {
  const size = 128
  const clay = new THREE.DataTexture(new Uint8Array(size * size * 4).fill(175), size, size)
  try {
    return brickPattern(clay, tint)
  } finally {
    clay.dispose()
  }
}
