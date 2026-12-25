import { inflateAsset } from './inflate-asset'
import * as THREE from 'three'
import BASIS from './vendor/basis.js'

const MAX_WASM_BYTES = 1024 * 1024
const MAX_TEXTURE_BYTES = 32 * 1024 * 1024
const KTX2_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]

/** Decode linear RGBA UASTC KTX2 with Zstd supercompression on the calling thread. */
export async function createBasisDecoder(
  renderer: THREE.WebGLRenderer,
  compressedWasm: Uint8Array,
): Promise<(bytes: Uint8Array) => THREE.Texture> {
  const wasmBinary = await inflateAsset(compressedWasm, MAX_WASM_BYTES, 'Basis WASM')
  if (!globalThis.crypto?.subtle) throw Error('请使用 HTTPS、localhost 或本地离线文件加载光照图')
  const checksum = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', wasmBinary)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
  if (checksum !== '6cf17dc889352c42e9acf8897107978d127005fe3386c36a0e3845e27967630a')
    throw Error('Unexpected Basis decoder build')
  const module = await BASIS({ wasmBinary })
  module.initializeBasis()
  if (!module.KTX2File) throw new Error('Basis transcoder does not support KTX2')
  // Preserve all four channels, including contact occlusion. ETC2/EAC
  // avoids a full RGBA expansion on mobile GPUs without ASTC or BPTC.
  const target = renderer.extensions.has('WEBGL_compressed_texture_astc')
    ? 10
    : renderer.extensions.has('EXT_texture_compression_bptc')
      ? 7
      : renderer.extensions.has('WEBGL_compressed_texture_etc')
        ? 1
        : 13
  return (bytes: Uint8Array): THREE.Texture => {
    if (
      !(bytes instanceof Uint8Array) ||
      bytes.byteLength < 80 ||
      bytes.byteLength > MAX_TEXTURE_BYTES ||
      !KTX2_MAGIC.every((v, i) => bytes[i] === v)
    )
      throw new Error('Invalid KTX2 input')
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (header.getUint32(12, true) !== 0 || header.getUint32(44, true) !== 2)
      throw new Error('Expected vkFormat=0 UASTC KTX2 with Zstd')
    const dfd = header.getUint32(48, true),
      dfdLength = header.getUint32(52, true)
    if (
      dfdLength < 24 ||
      dfd > bytes.length - dfdLength ||
      bytes[dfd + 14] !== 1 ||
      bytes[dfd + 15] & 1
    )
      throw new Error('Expected straight-alpha linear KTX2')
    const kvd = header.getUint32(56, true),
      kvdLength = header.getUint32(60, true)
    if (kvd > bytes.length - kvdLength) throw new Error('Invalid KTX2 metadata')
    let pos = kvd
    while (pos < kvd + kvdLength) {
      if (pos + 4 > kvd + kvdLength) throw new Error('Invalid KTX2 metadata')
      const size = header.getUint32(pos, true)
      pos += 4
      if (!size || pos + size > kvd + kvdLength) throw new Error('Invalid KTX2 metadata')
      const entry = bytes.subarray(pos, pos + size),
        zero = entry.indexOf(0)
      if (zero < 0) throw new Error('Invalid KTX2 metadata')
      const key = new TextDecoder().decode(entry.subarray(0, zero))
      if (
        key === 'KTXorientation' &&
        new TextDecoder().decode(entry.subarray(zero + 1)).replace(/\0+$/, '') !== 'rd'
      )
        throw new Error('Expected KTX2 orientation rd')
      pos += (size + 3) & ~3
      if (pos > kvd + kvdLength) throw new Error('Invalid KTX2 metadata padding')
    }
    const edge = header.getUint32(20, true),
      rows = header.getUint32(24, true),
      mips = header.getUint32(40, true)
    if (
      !edge ||
      !rows ||
      edge > 2048 ||
      rows > 2048 ||
      mips < 1 ||
      mips > 12 ||
      header.getUint32(28, true) !== 0 ||
      header.getUint32(32, true) > 1 ||
      header.getUint32(36, true) !== 1
    )
      throw Error('Unsupported KTX2 dimensions or layout')
    if (mips !== 1 && mips !== Math.floor(Math.log2(Math.max(edge, rows))) + 1)
      throw Error('Incomplete KTX2 mip chain')
    for (let i = 0; i < mips; i++) {
      const offset = 80 + 24 * i
      if (offset + 24 > bytes.length) throw Error('Missing KTX2 mip level')
      const start = header.getBigUint64(offset, true),
        count = header.getBigUint64(offset + 8, true)
      const expanded = header.getBigUint64(offset + 16, true)
      const blocks = Math.ceil(Math.max(1, edge >> i) / 4) * Math.ceil(Math.max(1, rows >> i) / 4)
      if (!count || start + count > BigInt(bytes.length) || expanded !== BigInt(16 * blocks))
        throw Error('Invalid KTX2 level size')
    }
    const file = new module.KTX2File(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    try {
      if (!file.isValid() || !file.isUASTC() || !file.getHasAlpha())
        throw new Error('Expected valid RGBA UASTC KTX2')
      const width = file.getWidth(),
        height = file.getHeight(),
        levels = file.getLevels()
      if (
        width !== edge ||
        height !== rows ||
        levels !== mips ||
        (file.getLayers() || 1) !== 1 ||
        file.getFaces() !== 1
      )
        throw new Error('Unsupported KTX2 dimensions or layout')
      if (!file.startTranscoding()) throw new Error('Basis transcoding initialization failed')
      const mipmaps: { data: Uint8Array<ArrayBuffer>; width: number; height: number }[] = []
      let total = 0
      for (let level = 0; level < levels; level++) {
        const info = file.getImageLevelInfo(level, 0, 0)
        const size = file.getImageTranscodedSizeInBytes(level, 0, 0, target)
        total += size
        if (!size || total > MAX_TEXTURE_BYTES) throw new Error('Basis texture exceeds output limit')
        const data = new Uint8Array(size)
        if (!file.transcodeImage(data, level, 0, 0, target, 0, -1, -1))
          throw new Error(`Basis transcoding failed at mip ${level}`)
        mipmaps.push({ data, width: info.origWidth, height: info.origHeight })
      }
      let texture: THREE.Texture
      if (target === 13) {
        const raw = new THREE.DataTexture(
          mipmaps[0].data,
          width,
          height,
          THREE.RGBAFormat,
          THREE.UnsignedByteType,
        )
        raw.mipmaps = mipmaps
        texture = raw
      } else {
        texture = new THREE.CompressedTexture(
          mipmaps,
          width,
          height,
          target === 10
            ? THREE.RGBA_ASTC_4x4_Format
            : target === 7
              ? THREE.RGBA_BPTC_Format
              : THREE.RGBA_ETC2_EAC_Format,
          THREE.UnsignedByteType,
        )
      }
      texture.flipY = false
      texture.colorSpace = THREE.LinearSRGBColorSpace
      texture.premultiplyAlpha = false
      texture.generateMipmaps = false
      texture.minFilter = levels > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
      texture.magFilter = THREE.LinearFilter
      texture.needsUpdate = true
      return texture
    } finally {
      file.close()
      file.delete()
    }
  }
}
