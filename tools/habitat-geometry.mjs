// Reproducible, lossless geometry packaging. Run: node tools/habitat-geometry.mjs
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { MeshoptEncoder as encoder } from 'meshoptimizer/encoder'

await encoder.ready
const gzip = (bytes) => gzipSync(bytes, { level: 9 })
const u32 = (value) => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(value)
  return b
}
function pack(kind, original, blocks) {
  const parts = [
    Buffer.from('FGP1'),
    Buffer.from([kind === 'fgm' ? 1 : 2, 0, 0, 0]),
    u32(original.length),
    u32(blocks.length),
  ]
  for (const { mode, count, width, stride, data } of blocks) {
    parts.push(Buffer.from([mode, width, stride, 0]), u32(count), u32(data.length), data)
  }
  return gzip(Buffer.concat(parts))
}
function raw(data) {
  return { mode: 0, count: data.length, width: 1, stride: 1, data }
}
function vertex(data, count, width) {
  const stride = Math.ceil(width / 4) * 4
  const source = Buffer.alloc(count * stride)
  for (let i = 0; i < count; i++) data.copy(source, i * stride, i * width, (i + 1) * width)
  return {
    mode: 1,
    count,
    width,
    stride,
    data: Buffer.from(encoder.encodeVertexBufferLevel(source, count, stride, 3)),
  }
}
function index(data, count, width = 2) {
  return {
    mode: 2,
    count,
    width,
    stride: width,
    data: Buffer.from(encoder.encodeIndexSequence(data, count, width)),
  }
}
function fgmBlocks(b) {
  if (b.subarray(0, 4).toString() !== 'FGM1') throw Error('Invalid FGM source')
  const n = b.readUInt32LE(4),
    info = JSON.parse(b.subarray(8, 8 + n).toString())
  let cursor = 8 + n
  const blocks = [raw(b.subarray(0, cursor))]
  for (const [count, width, mode] of [
    [info.vertices, 12, 1],
    [info.triangles * 3, 2, 2],
    [info.vertices, 3, 0],
    [info.vertices, 6, 1],
    [info.vertices, 4, 0],
    [info.vertices, 4, 0],
    [info.active, 2, 2],
    [info.active * 6, 6, 1],
  ]) {
    const start = Math.ceil(cursor / 4) * 4
    if (start > cursor) blocks.push(raw(b.subarray(cursor, start)))
    const end = start + count * width
    if (!Number.isSafeInteger(end) || end > b.length) throw Error('Invalid FGM section')
    const data = b.subarray(start, end)
    blocks.push(mode === 1 ? vertex(data, count, width) : mode === 2 ? index(data, count) : raw(data))
    cursor = end
  }
  if (cursor !== b.length) throw Error('Unexpected FGM trailing bytes')
  return blocks
}
function meshBlocks(b) {
  if (b.subarray(0, 4).toString() !== 'FMS1') throw Error('Invalid mesh source')
  const vertices = b.readUInt32LE(4),
    indices = b.readUInt32LE(8),
    middle = 16 + vertices * 32
  if (middle + indices * 4 !== b.length) throw Error('Invalid mesh length')
  return [
    raw(b.subarray(0, 16)),
    vertex(b.subarray(16, middle), vertices, 32),
    index(b.subarray(middle), indices, 4),
  ]
}
await mkdir('public/habitat', { recursive: true })
for (const [kind, input, output] of [
  ['fgm', 'public/guide/lin.fgm', 'public/habitat/lin.fgp'],
  ['mesh', 'public/objects/vase.mesh', 'public/habitat/vase.fgp'],
]) {
  const source = await readFile(input)
  const plain = gzip(source)
  const rawPacked = pack(kind, source, [raw(source)])
  const optimized = pack(kind, source, kind === 'fgm' ? fgmBlocks(source) : meshBlocks(source))
  const chosen = optimized && optimized.length < rawPacked.length ? optimized : rawPacked
  if (kind === 'fgm' && chosen !== optimized) throw Error('Meshopt FGM did not improve size')
  await writeFile(output, chosen)
  console.log(
    `${kind}: original=${source.length} gzip-only=${plain.length} packaged-gzip=${rawPacked.length} meshopt+gzip=${optimized?.length ?? 'not applicable'} chosen=${chosen.length}`,
  )
}
