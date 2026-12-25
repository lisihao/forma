import { MeshoptDecoder } from 'meshoptimizer/decoder'

// Limits apply before allocation and while streaming gzip output, including malformed input.
const limit = 16 * 1024 * 1024
async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  if (!bytes.length || bytes.length > limit) throw Error('Packed geometry compressed size is invalid')
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('gzip'))
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.length
      if (total > limit) {
        await reader.cancel()
        throw Error('Packed geometry exceeds decompression limit')
      }
      chunks.push(value)
    }
  } catch (error) {
    throw Error('Packed geometry gzip is invalid or exceeds limit', { cause: error })
  } finally {
    reader.releaseLock()
  }
  const data = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    data.set(chunk, offset)
    offset += chunk.length
  }
  return data
}

/** Decode the bounded FGP1 gzip envelope into the exact original asset bytes. */
export async function unpackGeometry(bytes: Uint8Array, kind: 'fgm' | 'mesh'): Promise<Uint8Array> {
  const data = await inflate(bytes)
  const bad = () => Error('Invalid packed geometry envelope')
  if (kind !== 'fgm' && kind !== 'mesh') throw bad()
  if (
    data.length < 16 ||
    String.fromCharCode(...data.subarray(0, 4)) !== 'FGP1' ||
    data[4] !== (kind === 'fgm' ? 1 : 2) ||
    data[5] ||
    data[6] ||
    data[7]
  )
    throw bad()
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const size = view.getUint32(8, true),
    blocks = view.getUint32(12, true)
  if (!size || size > limit || !blocks || blocks > 64) throw bad()
  const output = new Uint8Array(size)
  let inputAt = 16,
    outputAt = 0
  for (let block = 0; block < blocks; block++) {
    if (inputAt + 12 > data.length) throw bad()
    const mode = data[inputAt],
      width = data[inputAt + 1],
      stride = data[inputAt + 2]
    const count = view.getUint32(inputAt + 4, true),
      length = view.getUint32(inputAt + 8, true)
    if (
      data[inputAt + 3] ||
      !count ||
      !length ||
      inputAt + 12 + length > data.length ||
      !width ||
      count * width > size - outputAt
    )
      throw bad()
    inputAt += 12
    const source = data.subarray(inputAt, inputAt + length)
    const outputSize = count * width
    if (mode === 0) {
      if (width !== 1 || stride !== 1 || length !== count) throw bad()
      output.set(source, outputAt)
    } else {
      if (
        (mode === 1 && (stride < width || stride > 256 || stride % 4 !== 0)) ||
        (mode === 2 && (stride !== width || (width !== 2 && width !== 4))) ||
        (mode !== 1 && mode !== 2) ||
        count * stride > limit
      )
        throw bad()
      try {
        if (!MeshoptDecoder.supported) throw Error('WebAssembly is unavailable')
        await MeshoptDecoder.ready
        const decoded = new Uint8Array(count * stride)
        if (mode === 1) MeshoptDecoder.decodeVertexBuffer(decoded, count, stride, source)
        else MeshoptDecoder.decodeIndexSequence(decoded, count, stride, source)
        if (stride === width) output.set(decoded, outputAt)
        else
          for (let i = 0; i < count; i++)
            output.set(decoded.subarray(i * stride, i * stride + width), outputAt + i * width)
      } catch (error) {
        throw Error('Packed geometry meshopt decode failed', { cause: error })
      }
    }
    inputAt += length
    outputAt += outputSize
  }
  if (inputAt !== data.length || outputAt !== size) throw bad()
  return output
}
