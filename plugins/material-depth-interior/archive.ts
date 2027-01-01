import { z } from 'zod'
import type { Volume } from './guide'
import { parseWorldIR } from '../../src/world-ir/ir'
import type { ToolAsset } from '../../src/plugins/ai-manifest'
const hex = z.string().regex(/^[a-f0-9]{64}$/)
const metadata = z.strictObject({
  format: z.literal('forma.depth-interior/1'),
  uri: z.string().regex(/^depth-interior:\/\/[a-z][a-z0-9-]{0,55}$/),
  title: z.string().min(1).max(56),
  tags: z.array(z.string().max(50)).max(20),
  size: z.tuple([
    z.number().positive().max(40),
    z.number().positive().max(15),
    z.number().positive().max(24),
  ]),
  width: z.int().min(64).max(736),
  height: z.int().min(64).max(512),
  quality: z.enum(['fast', 'lumen-pt']),
  layers: z.literal(25),
  guide: z.literal(96),
  windowAspect: z.number().positive(),
  sourceWorldIrDigest: hex,
  segments: z.array(z.int().positive()).length(4),
  payloadDigest: hex,
})
export type Metadata = z.infer<typeof metadata>
const encoder = new TextEncoder(),
  decoder = new TextDecoder()
export async function digest(data: Uint8Array) {
  const h = await crypto.subtle.digest('SHA-256', new Uint8Array(data))
  return Array.from(new Uint8Array(h), (v) => v.toString(16).padStart(2, '0')).join('')
}
async function gzip(data: Uint8Array) {
  const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}
async function inflate(data: Uint8Array, limit: number, exact = true) {
  const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream('gzip'))
  const reader = stream.getReader(),
    out = new Uint8Array(limit)
  let ptr = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if (ptr + value.length > limit) {
      await reader.cancel()
      throw Error('窗景数据过大')
    }
    out.set(value, ptr)
    ptr += value.length
  }
  if (exact && ptr !== limit) throw Error('内景数据不完整')
  return out.subarray(0, ptr)
}
function join(arrays: Uint8Array[]) {
  const result = new Uint8Array(arrays.reduce((a, v) => a + v.length, 0))
  let n = 0
  for (const a of arrays) {
    result.set(a, n)
    n += a.length
  }
  return result
}
export async function packRoom(
  asset: ToolAsset,
  size: Volume,
  width: number,
  height: number,
  quality: 'fast' | 'lumen-pt',
  src: unknown,
  colour: Uint8Array,
  depth: Uint16Array,
  guide: Uint8Array,
) {
  const source = encoder.encode(JSON.stringify(src))
  // Row delta prediction with byte planes, lossless 16-bit axial depth.
  const delta = new Uint8Array(depth.length * 2)
  for (let i = 0; i < depth.length; i++) {
    const d = depth[i] - (i % width ? depth[i - 1] : 0)
    delta[i] = d >>> 8
    delta[i + depth.length] = d
  }
  const chunks = await Promise.all([gzip(source), colour, gzip(delta), gzip(guide)])
  const payload = join(chunks)
  const meta = metadata.parse({
    format: 'forma.depth-interior/1',
    uri: asset.uri,
    title: asset.title,
    tags: asset.tags,
    size,
    width,
    height,
    quality,
    layers: 25,
    guide: 96,
    windowAspect: size[0] / size[1],
    segments: chunks.map((c) => c.length),
    sourceWorldIrDigest: await digest(source),
    payloadDigest: await digest(payload),
  })
  const json = encoder.encode(JSON.stringify(meta)),
    header = new Uint8Array(8)
  header.set(encoder.encode('FDI1'))
  new DataView(header.buffer).setUint32(4, json.length, true)
  const bytes = join([header, json, payload])
  return { bytes, meta, sha256: await digest(bytes) }
}
export async function openRoom(bytes: Uint8Array, uri: string) {
  if (
    bytes.length < 64 ||
    bytes.length > 12 * 1024 * 1024 ||
    decoder.decode(bytes.subarray(0, 4)) !== 'FDI1'
  )
    throw Error('内景包头无效')
  const head = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true) + 8
  if (head > 8192) throw Error('无效目录')
  const meta = metadata.parse(JSON.parse(decoder.decode(bytes.subarray(8, head))))
  const { width, height } = meta
  const data = bytes.subarray(head)
  if (
    meta.uri !== uri ||
    meta.segments.reduce((a, b) => a + b, 0) !== data.length ||
    (await digest(data)) !== meta.payloadDigest
  )
    throw Error('窗景校验失败')
  let offset = 0
  const [raw, colour, dep, sdf] = meta.segments.map((n) => data.subarray(offset, (offset += n)))
  const [json, delta, guide] = await Promise.all([
    inflate(raw, 1_000_000, false),
    inflate(dep, width * height * 50),
    inflate(sdf, 96 ** 3),
  ])
  if (meta.sourceWorldIrDigest !== (await digest(json))) throw Error('源场景摘要不符')
  const source = parseWorldIR(JSON.parse(decoder.decode(json)))
  const depth = new Uint8Array(delta.length)
  let prior = 0
  for (let i = 0; i < delta.length / 2; i++) {
    prior = ((i % width === 0 ? 0 : prior) + (delta[i] << 8) + delta[i + delta.length / 2]) & 65535
    depth[i * 2] = prior >>> 8
    depth[i * 2 + 1] = prior
  }
  return { source, meta, colour, depth, guide }
}
