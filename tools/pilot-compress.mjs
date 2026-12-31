// Explicitly lossy, reproducible joint attribute compression for the verified
// split Pilot. Never overwrites the source; hand and hair critical streams stay exact.
import { readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { MeshoptEncoder as enc } from 'meshoptimizer/encoder'
import { MeshoptDecoder as dec } from 'meshoptimizer/decoder'
await Promise.all([enc.ready, dec.ready])
const [source, destination] = process.argv.slice(2)
if (!source || !destination || resolve(source) === resolve(destination))
  throw Error(
    'Usage: node tools/pilot-compress.mjs <baseline.glb> <new.glb> (different paths required)',
  )
const input = await readFile(source)
if (
  createHash('sha256').update(input).digest('hex') !==
  '00f68b35f8a234f02ed34bb4139e3b4e11d176d79211f84fa0fe15ee1450535b'
)
  throw Error('Unsupported input: expected the verified split-pilot baseline')
const size = input.readUInt32LE(12)
const orig = JSON.parse(input.toString('utf8', 20, 20 + size))
const bin = input.subarray(28 + size)
const semantic = new Map()
for (const mesh of orig.meshes)
  for (const prim of mesh.primitives)
    for (const [name, idx] of Object.entries(prim.attributes))
      semantic.set(orig.accessors[idx].bufferView, { name, mesh: mesh.name, accessor: idx })
const profiles = {
  facebalance: { POSITION: 13, NORMAL: 10, TEXCOORD_0: 14, _PAINT: 12, WEIGHTS_0: 11 },
}
const pad = (b, v = 0) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, v)])
for (const [name, bits] of Object.entries(profiles)) {
  const j = structuredClone(orig),
    chunks = []
  let offset = 0
  const stats = {}
  for (const [i, view] of j.bufferViews.entries()) {
    const ext = view.extensions.EXT_meshopt_compression,
      meta = semantic.get(i),
      precision =
        name === 'facebalance' && meta?.mesh === 'Face'
          ? ({ POSITION: 18, NORMAL: 12 }[meta?.name] ?? 0)
          : bits[meta?.name],
      base = bin.subarray(ext.byteOffset, ext.byteOffset + ext.byteLength)
    let packed = base
    if (
      meta &&
      precision &&
      !(name === 'facebalance' && meta.mesh === 'Hair') &&
      !(
        name === 'facebalance' &&
        meta.mesh === 'Torso' &&
        ['POSITION', 'WEIGHTS_0'].includes(meta.name)
      ) &&
      !(meta.mesh === 'Hair' && (meta.name === 'TEXCOORD_0' || meta.name === '_PAINT'))
    ) {
      const restored = new Uint8Array(view.byteLength)
      dec.decodeGltfBuffer(restored, ext.count, ext.byteStride, base, ext.mode, ext.filter || 'NONE')
      const values = new Float32Array(restored.buffer)
      for (const mode of ['SharedComponent', 'SharedVector', 'Separate', 'Clamped']) {
        const filtered = enc.encodeFilterExp(values, ext.count, ext.byteStride, precision, mode),
          candidate = enc.encodeGltfBuffer(filtered, ext.count, ext.byteStride, 'ATTRIBUTES')
        if (candidate.length < packed.length) {
          packed = candidate
          ext.filter = 'EXPONENTIAL'
        }
      }
      const out = new Uint8Array(view.byteLength)
      dec.decodeGltfBuffer(out, ext.count, ext.byteStride, packed, ext.mode, ext.filter || 'NONE')
      const vals = new Float32Array(out.buffer)
      let max = 0,
        sum = 0,
        changes = 0
      for (let q = 0; q < vals.length; q++) {
        const delta = Math.abs(vals[q] - values[q])
        max = Math.max(max, delta)
        sum += delta
        changes += Number(delta !== 0)
      }
      const s = (stats[meta.name] ??= { max: 0, sum: 0, count: 0, changes: 0, views: 0 })
      s.max = Math.max(s.max, max)
      s.sum += sum
      s.count += vals.length
      s.changes += changes
      s.views++
      if (meta.name === 'POSITION') {
        const ac = j.accessors[meta.accessor]
        ac.min = [Infinity, Infinity, Infinity]
        ac.max = [-Infinity, -Infinity, -Infinity]
        for (let q = 0; q < vals.length; q++) {
          const k = q % 3
          ac.min[k] = Math.min(ac.min[k], vals[q])
          ac.max[k] = Math.max(ac.max[k], vals[q])
        }
      }
    }
    ext.byteOffset = offset
    ext.byteLength = packed.length
    const chunk = pad(Buffer.from(packed))
    chunks.push(chunk)
    offset += chunk.length
  }
  j.buffers[0].byteLength = offset
  let json = pad(Buffer.from(JSON.stringify(j)), 32)
  const h = Buffer.alloc(20),
    bh = Buffer.alloc(8)
  h.write('glTF')
  h.writeUInt32LE(2, 4)
  h.writeUInt32LE(28 + json.length + offset, 8)
  h.writeUInt32LE(json.length, 12)
  h.write('JSON', 16)
  bh.writeUInt32LE(offset)
  bh.write('BIN', 4)
  const out = Buffer.concat([h, json, bh, ...chunks])
  await writeFile(destination, out)
  for (const s of Object.values(stats)) s.mean = s.sum / s.count
  console.log(
    JSON.stringify({ name, raw: out.length, gzip: gzipSync(out, { level: 9 }).length, stats }),
  )
}
console.log(JSON.stringify({ baseline: input.length, gzip: gzipSync(input, { level: 9 }).length }))
