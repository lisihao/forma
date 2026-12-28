// Original, procedural test points. SOG v2: https://developer.playcanvas.com/user-manual/gaussian-splatting/formats/sog-v2/
// Requires ImageMagick `magick` and `cwebp` on PATH. No network or external assets.
import { spawnSync } from 'node:child_process'
import { deflateRawSync } from 'node:zlib'
import { zipSync, strToU8 } from 'three/addons/libs/fflate.module.js'

const size = 16,
  count = size * size
function command(name, args, input) {
  const r = spawnSync(name, args, { input, maxBuffer: 8_000_000 })
  if (r.error || r.status !== 0)
    throw new Error(`${name} failed: ${r.error?.message || r.stderr.toString()}`)
  return r.stdout
}
function webp(pixel) {
  const rgba = Buffer.alloc(count * 4)
  for (let i = 0; i < count; i++) rgba.set(pixel(i), i * 4)
  const png = command('magick', ['-size', `${size}x${size}`, '-depth', '8', 'rgba:-', 'png:-'], rgba)
  return command('cwebp', ['-lossless', '-exact', '-quiet', '-o', '-', '--', '-'], png)
}
// One original, non-LOD RAD v1 chunk with five float columns. The public
// Spark 2.5 wire format uses raw DEFLATE for columns labelled "gz".
// https://github.com/sparkjsdev/spark/blob/main/rust/spark-lib/src/rad.rs
function radFixture(points) {
  const align = (n) => Math.ceil(n / 8) * 8
  function header(tag, meta) {
    const json = Buffer.from(JSON.stringify(meta))
    const b = Buffer.alloc(align(8 + json.length))
    b.write(tag)
    b.writeUInt32LE(json.length, 4)
    json.copy(b, 8)
    return b
  }
  const properties = [],
    blocks = []
  let offset = 0
  for (const [property, values] of Object.entries({
    center: points.flat(),
    alpha: points.map(() => 0.86),
    rgb: points.flatMap(() => [0.22, 0.65, 0.36]),
    scales: points.flatMap(() => [0.056, 0.056, 0.056]),
    orientation: points.flatMap(() => [0, 0, 0, 1]),
  })) {
    const floats = Buffer.alloc(values.length * 4)
    values.forEach((v, i) => floats.writeFloatLE(v, i * 4))
    const compressed = deflateRawSync(floats)
    properties.push({ property, offset, bytes: compressed.length, encoding: 'f32', compression: 'gz' })
    const b = Buffer.alloc(align(compressed.length))
    compressed.copy(b)
    blocks.push(b)
    offset += b.length
  }
  const common = { version: 1, count: points.length, maxSh: 0, lodTree: false }
  const length = Buffer.alloc(8)
  length.writeBigUInt64LE(BigInt(offset))
  const chunk = Buffer.concat([
    header('RADC', { ...common, base: 0, payloadBytes: offset, properties }),
    length,
    ...blocks,
  ])
  return Buffer.concat([
    header('RAD0', {
      ...common,
      type: 'gsplat',
      chunkSize: 65536,
      allChunkBytes: chunk.length,
      chunks: [{ offset: 0, bytes: chunk.length }],
    }),
    chunk,
  ])
}
export function splatFixtures() {
  const props = [
    'x',
    'y',
    'z',
    'opacity',
    'scale_0',
    'scale_1',
    'scale_2',
    'rot_0',
    'rot_1',
    'rot_2',
    'rot_3',
    'f_dc_0',
    'f_dc_1',
    'f_dc_2',
  ]
  const header = Buffer.from(
    `ply\nformat binary_little_endian 1.0\nelement vertex ${count}\n${props.map((p) => `property float ${p}\n`).join('')}end_header\n`,
  )
  const ply = Buffer.alloc(header.length + count * props.length * 4)
  header.copy(ply)
  const points = []
  const splat = Buffer.alloc(count * 32)
  for (let i = 0; i < count; i++) {
    const x = ((i % size) / (size - 1) - 0.5) * 1.2,
      y = (Math.floor(i / size) / (size - 1)) * 1.5,
      z = Math.sin(i / size) * 0.08
    points.push([x, y, z])
    const p = [x, y, z, 2, -2.8, -2.8, -2.8, 1, 0, 0, 0, 1, 0, -0.5]
    p.forEach((v, j) => ply.writeFloatLE(v, header.length + (i * props.length + j) * 4))
    ;[x, y, z, 0.06, 0.06, 0.06].forEach((v, j) => splat.writeFloatLE(v, i * 32 + j * 4))
    splat.set([235, 95 + (i % size) * 8, 110, 230, 255, 128, 128, 128], i * 32 + 24)
  }
  const codebook = Array.from({ length: 256 }, (_, i) => (i / 255 - 0.5) * 3)
  const meta = {
    version: 2,
    count,
    means: { mins: [-0.6, 0, -0.1], maxs: [0.6, 1, 0.1], files: ['means_l.webp', 'means_u.webp'] },
    scales: { codebook: Array(256).fill(-2.8), files: ['scales.webp'] },
    quats: { files: ['quats.webp'] },
    sh0: { codebook, files: ['sh0.webp'] },
  }
  const assets = {
    'meta.json': strToU8(JSON.stringify(meta)),
    'means_l.webp': webp((i) => [0, 0, 0, 255]),
    'means_u.webp': webp((i) => [
      Math.round(((i % size) * 255) / (size - 1)),
      Math.round((Math.floor(i / size) * 255) / (size - 1)),
      128,
      255,
    ]),
    'scales.webp': webp(() => [0, 0, 0, 255]),
    'quats.webp': webp(() => [128, 128, 128, 252]),
    'sh0.webp': webp((i) => [220, 80 + (i % size) * 6, 100, 230]),
  }
  return {
    'test.ply': ply,
    'test.splat': splat,
    'test.sog': Buffer.from(zipSync(assets)),
    'test.rad': radFixture(points),
  }
}
