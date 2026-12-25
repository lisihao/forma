import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { gzipSync, gunzipSync } from 'node:zlib'
import * as THREE from 'three'
import { createBasisDecoder } from '../src/spatial/basis-texture'

// Exercise the same committed Cycles data shipped in the offline application.
const fixture = await readFile('public/habitat/jiangnan-study.ktx2')
const wasm = await readFile('public/habitat/basis.wasm.gzip')

test('UASTC Zstd decodes repeatedly to each selected target without a GPU', async () => {
  const pinned = await readFile('node_modules/three/examples/jsm/libs/basis/basis_transcoder.wasm')
  assert.deepEqual(gunzipSync(wasm), pinned)
  const modern = await readFile('public/habitat/modern-studio.ktx2')
  for (const [extension, format] of [
    ['WEBGL_compressed_texture_astc', THREE.RGBA_ASTC_4x4_Format],
    ['EXT_texture_compression_bptc', THREE.RGBA_BPTC_Format],
    ['WEBGL_compressed_texture_etc', THREE.RGBA_ETC2_EAC_Format],
    ['', THREE.RGBAFormat],
  ] as const) {
    const renderer = {
      extensions: { has: (name: string) => !!extension && name === extension },
    } as unknown as THREE.WebGLRenderer
    const decode = await createBasisDecoder(renderer, wasm)
    const texture = decode(fixture)
    const second = decode(modern)
    assert.equal(texture.format, format)
    assert.equal(texture.flipY, false)
    assert.equal(texture.colorSpace, THREE.LinearSRGBColorSpace)
    assert.equal(texture.generateMipmaps, false)
    assert.equal(texture.mipmaps!.length, 12)
    assert.equal(texture.mipmaps![0].width, 2048)
    assert.equal(texture.mipmaps![11].width, 1)
    assert.equal(second.mipmaps!.length, 12)
    const uploaded = texture.mipmaps!.reduce(
      (sum, mip) => sum + (mip as { data: Uint8Array }).data.byteLength,
      0,
    )
    assert.equal(uploaded, extension ? 5_592_432 : 22_369_620)
    if (!extension) {
      const image = (texture.mipmaps![0] as { data: Uint8Array }).data
      const texel = (x: number, y: number, channel: number) => image[4 * (2048 * y + x) + channel]
      assert.ok(texel(1050, 100, 0) > 15)
      assert.ok(texel(1050, 100, 3) > 225)
      assert.ok(texel(1114, 228, 3) < 100, 'occlusion under the stationary scale base')
    }
    assert.throws(() => decode(new Uint8Array(80)), /Invalid KTX2/)
    const invalid = Uint8Array.from(fixture)
    invalid[44] = 0
    assert.throws(() => decode(invalid), /Zstd/)
    assert.throws(() => decode(fixture.subarray(0, 1024)), /level size/)
    const inflated = Uint8Array.from(fixture)
    new DataView(inflated.buffer).setBigUint64(96, BigInt(2 ** 32), true)
    assert.throws(() => decode(inflated), /level size/)
    const wrongOrientation = Uint8Array.from(fixture)
    const key = Buffer.from(wrongOrientation).indexOf('KTXorientation\0rd')
    assert.ok(key >= 0)
    wrongOrientation[key + 'KTXorientation\0r'.length] = 'u'.charCodeAt(0)
    assert.throws(() => decode(wrongOrientation), /orientation rd/)
    texture.dispose()
    second.dispose()
  }
})

test('rejects oversized compressed WASM', async () => {
  await assert.rejects(
    createBasisDecoder({} as THREE.WebGLRenderer, gzipSync(new Uint8Array([1, 2]))),
    /Unexpected Basis/,
  )
  await assert.rejects(
    createBasisDecoder({} as THREE.WebGLRenderer, new Uint8Array(1024 * 1024 + 1)),
    /size/,
  )
  await assert.rejects(
    createBasisDecoder({} as THREE.WebGLRenderer, gzipSync(new Uint8Array(1024 * 1024 + 1))),
    /decompression limit/,
  )
})
