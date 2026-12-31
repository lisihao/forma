import * as THREE from 'three'

/** Lapped stone courses in metric UVs. The same ordinary texture travels
 * with exported meshes, including applications without a shader plugin. */
export function slatePattern(source: THREE.DataTexture | undefined, tint: number) {
  const { data, width, height } = source?.image ?? { data: undefined, width: 128, height: 128 }
  const out = new Uint8Array(width * height * 4)
  const rgb = [tint >> 16, (tint >> 8) & 255, tint & 255]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const v = (y * 6) / height,
        row = Math.floor(v),
        lap = v - row
      const u = (x * 4) / width + (row % 2) * 0.5,
        tile = Math.floor(u) % 4
      const seam = Math.min(u % 1, 1 - (u % 1))
      const id = Math.imul(1 + tile + 4 * row, 0x9e3779b1)
      const shade = 0.94 + ((Math.imul(id ^ (id >>> 16), 0x45d9f3b) >>> 0) % 29) / 240
      const edge = lap < 0.08 ? 0.49 : lap < 0.13 ? 1.24 : seam < 0.022 ? 0.65 : 1.1 - 0.18 * lap
      const i = (y * width + x) * 4
      const grain = data ? 0.73 + Number(data[i]) / 620 : 1
      for (let c = 0; c < 3; c++) out[i + c] = Math.min(255, Math.round(rgb[c] * shade * edge * grain))
      out[i + 3] = 255
    }
  const tile = new THREE.DataTexture(out, width, height)
  tile.name = 'Forma lapped stone (0.32 × 0.19 m)'
  tile.colorSpace = THREE.SRGBColorSpace
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping
  tile.repeat.set(1 / 1.28, 1 / 1.14)
  tile.flipY = true
  tile.generateMipmaps = true
  tile.magFilter = THREE.LinearFilter
  tile.minFilter = THREE.LinearMipmapLinearFilter
  tile.anisotropy = 8
  tile.needsUpdate = true
  return tile
}
