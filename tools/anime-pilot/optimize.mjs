// Re-encode the already-reviewed EXT_meshopt streams only when every decoded
// byte is unchanged. Skinning, paint coordinates and animation stay exact.
import { MeshoptEncoder as encoder } from 'meshoptimizer/encoder'
import { MeshoptDecoder as decoder } from 'meshoptimizer/decoder'

const EXT = 'EXT_meshopt_compression'
const align = (buffer, fill = 0) =>
  Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4, fill)])

export async function optimizePilot(input) {
  await Promise.all([encoder.ready, decoder.ready])
  const file = Buffer.from(input)
  if (
    file.toString('ascii', 0, 4) !== 'glTF' ||
    file.readUInt32LE(4) !== 2 ||
    file.readUInt32LE(8) !== file.length
  )
    throw Error('Expected GLB 2')
  const size = file.readUInt32LE(12),
    binOffset = 20 + size
  if (
    file.toString('ascii', 16, 20) !== 'JSON' ||
    file.toString('ascii', binOffset + 4, binOffset + 8) !== 'BIN\0'
  )
    throw Error('Expected one JSON and one BIN chunk')
  const doc = JSON.parse(file.toString('utf8', 20, binOffset))
  const bin = file.subarray(binOffset + 8)
  const references = new Map()
  for (const a of doc.accessors) {
    if (references.has(a.bufferView)) throw Error('Shared pilot bufferView requires explicit handling')
    references.set(a.bufferView, a)
  }
  const chunks = []
  let length = 0,
    improved = 0
  for (const [i, view] of doc.bufferViews.entries()) {
    const ext = view.extensions?.[EXT],
      accessor = references.get(i)
    if (!ext || !accessor || ext.buffer !== 0 || ext.byteOffset + ext.byteLength > bin.length)
      throw Error('Unexpected pilot bufferView')
    let chosen = bin.subarray(ext.byteOffset, ext.byteOffset + ext.byteLength)
    const original = new Uint8Array(view.byteLength)
    decoder.decodeGltfBuffer(
      original,
      ext.count,
      ext.byteStride,
      chosen,
      ext.mode,
      ext.filter ?? 'NONE',
    )
    if (accessor.componentType === 5126 && ext.mode === 'ATTRIBUTES' && ext.byteStride % 4 === 0) {
      const values = new Float32Array(original.buffer)
      for (const mode of ['SharedComponent', 'SharedVector', 'Separate', 'Clamped']) {
        for (const bits of [12, 14, 16, 18, 20, 22, 24]) {
          const filtered = encoder.encodeFilterExp(values, ext.count, ext.byteStride, bits, mode)
          const compressed = encoder.encodeGltfBuffer(filtered, ext.count, ext.byteStride, ext.mode)
          if (compressed.length >= chosen.length) continue
          const restored = new Uint8Array(view.byteLength)
          decoder.decodeGltfBuffer(
            restored,
            ext.count,
            ext.byteStride,
            compressed,
            ext.mode,
            'EXPONENTIAL',
          )
          if (!Buffer.from(restored).equals(Buffer.from(original))) continue
          chosen = compressed
          ext.filter = 'EXPONENTIAL'
        }
      }
    }
    if (chosen.length < ext.byteLength) improved++
    ext.byteOffset = length
    ext.byteLength = chosen.length
    const chunk = align(Buffer.from(chosen))
    chunks.push(chunk)
    length += chunk.length
  }
  doc.buffers[0].byteLength = length
  const json = align(Buffer.from(JSON.stringify(doc)), 32)
  const header = Buffer.alloc(20),
    binary = Buffer.alloc(8)
  header.write('glTF')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(28 + json.length + length, 8)
  header.writeUInt32LE(json.length, 12)
  header.write('JSON', 16)
  binary.writeUInt32LE(length)
  binary.write('BIN', 4)
  return { bytes: Buffer.concat([header, json, binary, ...chunks]), improved }
}
