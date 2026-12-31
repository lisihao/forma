// Experiment only. Its output is never used by the actor or checked into the release.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { MeshoptEncoder as enc } from 'meshoptimizer/encoder'
import { MeshoptDecoder as dec } from 'meshoptimizer/decoder'
await Promise.all([enc.ready, dec.ready])
const f = await readFile('public/plugins/actor-anime-code/pilot.glb'),
  n = f.readUInt32LE(12),
  j = JSON.parse(f.toString('utf8', 20, 20 + n)),
  bin = f.subarray(28 + n),
  normal = new Set(j.meshes.map((m) => j.accessors[m.primitives[0].attributes.NORMAL].bufferView))
let offset = 0,
  decoded = 0,
  chunks = [],
  maxError = 0,
  maxAngle = 0
const pad = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)])
for (let i = 0; i < j.bufferViews.length; i++) {
  const view = j.bufferViews[i],
    e = view.extensions.EXT_meshopt_compression
  let p = bin.subarray(e.byteOffset, e.byteOffset + e.byteLength)
  if (normal.has(i)) {
    const bytes = new Uint8Array(view.byteLength)
    dec.decodeGltfBuffer(bytes, e.count, e.byteStride, p, e.mode, e.filter || 'NONE')
    const vals = new Float32Array(bytes.buffer),
      arr = new Int16Array(e.count * 4)
    for (let k = 0; k < e.count; k++) {
      let dot = 0,
        a = 0,
        b = 0
      for (let q = 0; q < 3; q++) {
        let val = vals[k * 3 + q]
        let raw = Math.round(Math.max(-1, Math.min(1, val)) * 32767)
        arr[k * 4 + q] = raw
        let v = raw / 32767
        maxError = Math.max(maxError, Math.abs(val - v))
        dot += val * v
        a += val * val
        b += v * v
      }
      if (a > 0 && b > 0)
        maxAngle = Math.max(
          maxAngle,
          (Math.acos(Math.max(-1, Math.min(1, dot / Math.sqrt(a * b)))) * 180) / Math.PI,
        )
    }
    p = enc.encodeGltfBuffer(new Uint8Array(arr.buffer), e.count, 8, 'ATTRIBUTES')
    view.byteLength = e.count * 8
    view.byteStride = 8
    e.byteStride = 8
    delete e.filter
    const ac = j.accessors.find((a) => a.bufferView === i)
    ac.componentType = 5122
    ac.normalized = true
  }
  view.byteOffset = decoded
  decoded += view.byteLength
  e.byteOffset = offset
  e.byteLength = p.length
  const chunk = pad(Buffer.from(p))
  offset += chunk.length
  chunks.push(chunk)
}
j.extensionsUsed.push('KHR_mesh_quantization')
j.extensionsRequired.push('KHR_mesh_quantization')
j.buffers[0].byteLength = offset
j.buffers[1].byteLength = decoded
let json = Buffer.from(JSON.stringify(j))
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)])
let h = Buffer.alloc(20),
  bh = Buffer.alloc(8)
h.write('glTF')
h.writeUInt32LE(2, 4)
h.writeUInt32LE(28 + json.length + offset, 8)
h.writeUInt32LE(json.length, 12)
h.write('JSON', 16)
bh.writeUInt32LE(offset)
bh.write('BIN', 4)
const out = Buffer.concat([h, json, bh, ...chunks])
await mkdir('.local/startup/actor', { recursive: true })
await writeFile('.local/startup/actor/pilot-quant.glb', out)
console.log({
  old: f.length,
  oldGzip: gzipSync(f).length,
  next: out.length,
  nextGzip: gzipSync(out).length,
  maxComponentError: maxError,
  maxAngularErrorDegrees: maxAngle,
})
