import * as THREE from 'three'

/** Decode six faces and their prefiltered 32/16/8 mip levels. The payload is
 * little-endian float16 RGBA, face-major, gzip compressed. */
export async function decodeProbeAsset(bytes: Uint8Array) {
  const stream = new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream('gzip'))
  const data = await new Response(stream).arrayBuffer()
  const sizes = [32, 16, 8]
  const expected = 6 * sizes.reduce((sum, side) => sum + side * side * 4 * 2, 0)
  if (data.byteLength !== expected) throw Error('Invalid reflection probe payload')
  let offset = 0
  const faces: THREE.DataTexture[][] = [[], [], []]
  for (let face = 0; face < 6; face++)
    for (let mip = 0; mip < sizes.length; mip++) {
      const side = sizes[mip],
        count = side * side * 4
      faces[mip].push(
        new THREE.DataTexture(
          new Uint16Array(data, offset, count),
          side,
          side,
          THREE.RGBAFormat,
          THREE.HalfFloatType,
        ),
      )
      offset += count * 2
    }
  const texture = new THREE.CubeTexture(faces[0])
  texture.type = THREE.HalfFloatType
  texture.format = THREE.RGBAFormat
  texture.colorSpace = THREE.LinearSRGBColorSpace
  texture.mapping = THREE.CubeReflectionMapping
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.mipmaps = faces.slice(1).map((images) => new THREE.CubeTexture(images))
  ;(texture as THREE.CubeTexture & { isPMREMTexture: boolean }).isPMREMTexture = true
  texture.needsUpdate = true
  return texture
}
