// Reduce a single-mesh, skinned GLB while retaining the source JPEG, skin and animation bytes.
// meshoptimizer 1.1, MIT Copyright (C) 2016-2026 Arseny Kapoulkine; bundled by three.js.
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js'

const [inputPath, outputPath, countArg = '30000', protection] = process.argv.slice(2)
if (
  !inputPath ||
  !outputPath ||
  !/^\d+$/.test(countArg) ||
  +countArg < 1000 ||
  (protection !== undefined && protection !== '--protect-front') ||
  process.argv.length > 6
)
  throw new Error(
    'Usage: node tools/places-lod.mjs input.glb output.glb [target-triangles] [--protect-front]',
  )
const ensure = (condition, message) => {
  if (!condition) throw new Error(message)
}
ensure(resolve(inputPath) !== resolve(outputPath), 'Input and output must differ')
const source = await readFile(inputPath)
ensure(
  source.length >= 28 &&
    source.toString('ascii', 0, 4) === 'glTF' &&
    source.readUInt32LE(4) === 2 &&
    source.readUInt32LE(8) === source.length,
  'Expected complete GLB 2.0',
)
const jsonLength = source.readUInt32LE(12)
ensure(
  source.toString('ascii', 16, 20) === 'JSON' && 20 + jsonLength + 8 <= source.length,
  'Missing GLB JSON chunk',
)
const doc = JSON.parse(source.subarray(20, 20 + jsonLength).toString('utf8'))
const binHeader = 20 + jsonLength
ensure(source.toString('ascii', binHeader + 4, binHeader + 8) === 'BIN\0', 'Missing binary chunk')
const binLength = source.readUInt32LE(binHeader)
ensure(
  binHeader + 8 + binLength === source.length &&
    doc.buffers?.length === 1 &&
    !doc.buffers[0].uri &&
    doc.buffers[0].byteLength <= binLength,
  'Expected a single embedded buffer',
)
const bin = source.subarray(binHeader + 8)
ensure(
  doc.meshes?.length === 1 &&
    doc.meshes[0].primitives?.length === 1 &&
    doc.skins?.length === 1 &&
    doc.materials?.length === 1,
  'Expected one mesh, primitive, skin and material',
)
ensure(!doc.extensionsUsed?.length && !doc.extensionsRequired?.length, 'Unsupported GLB extension')
const primitive = doc.meshes[0].primitives[0]
ensure(
  (primitive.mode ?? 4) === 4 && !primitive.targets && primitive.material === 0,
  'Expected a triangle primitive without morph targets',
)
const names = ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']
ensure(
  Object.keys(primitive.attributes).length === names.length &&
    names.every((n) => Number.isInteger(primitive.attributes[n])),
  'Unexpected vertex attributes',
)
const component = {
  5120: [1, 'getInt8'],
  5121: [1, 'getUint8'],
  5122: [2, 'getInt16'],
  5123: [2, 'getUint16'],
  5125: [4, 'getUint32'],
  5126: [4, 'getFloat32'],
}
const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength)
function accessor(index) {
  const a = doc.accessors?.[index],
    view = doc.bufferViews?.[a?.bufferView],
    format = component[a?.componentType],
    n = components[a?.type]
  ensure(
    a &&
      view &&
      format &&
      n &&
      !a.sparse &&
      view.buffer === 0 &&
      Number.isSafeInteger(a.count) &&
      a.count > 0,
    `Unsupported accessor ${index}`,
  )
  const [size, method] = format,
    stride = view.byteStride ?? size * n,
    start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0)
  ensure(
    stride >= size * n &&
      start % size === 0 &&
      (view.byteOffset ?? 0) + view.byteLength <= doc.buffers[0].byteLength &&
      (a.byteOffset ?? 0) + (a.count - 1) * stride + size * n <= view.byteLength,
    `Invalid accessor bounds ${index}`,
  )
  return {
    a,
    view,
    n,
    size,
    stride,
    start,
    read: (i, k) => dv[method](start + i * stride + k * size, true),
  }
}
for (let i = 0; i < doc.accessors.length; i++) accessor(i)
const attrs = Object.fromEntries(names.map((n) => [n, accessor(primitive.attributes[n])]))
const index = accessor(primitive.indices),
  vertexCount = attrs.POSITION.a.count
ensure(
  attrs.POSITION.a.type === 'VEC3' &&
    attrs.POSITION.a.componentType === 5126 &&
    attrs.NORMAL.a.type === 'VEC3' &&
    attrs.TEXCOORD_0.a.type === 'VEC2' &&
    attrs.JOINTS_0.a.type === 'VEC4' &&
    attrs.WEIGHTS_0.a.type === 'VEC4' &&
    index.a.type === 'SCALAR' &&
    [5121, 5123, 5125].includes(index.a.componentType) &&
    index.a.count % 3 === 0,
  'Unsupported geometry layout',
)
ensure(
  names.every((n) => attrs[n].a.count === vertexCount),
  'Mismatched vertex counts',
)
ensure(
  ['POSITION', 'NORMAL', 'TEXCOORD_0', 'WEIGHTS_0'].every(
    (n) => attrs[n].a.componentType === 5126 && !attrs[n].a.normalized,
  ) &&
    attrs.JOINTS_0.a.componentType === 5121 &&
    !attrs.JOINTS_0.a.normalized,
  'Unsupported vertex component type',
)
const joints = doc.skins[0].joints
ensure(
  joints.length > 0 &&
    joints.length <= 24 &&
    joints.every((j) => Number.isInteger(j) && doc.nodes?.[j]),
  'Unsupported skin joints',
)
const positions = new Float32Array(vertexCount * 3),
  properties = new Float32Array(vertexCount * (5 + joints.length)),
  indices = new Uint32Array(index.a.count)
for (let i = 0; i < vertexCount; i++) {
  let weightSum = 0
  for (let k = 0; k < 3; k++) {
    const v = attrs.POSITION.read(i, k),
      n = attrs.NORMAL.read(i, k)
    ensure(Number.isFinite(v) && Number.isFinite(n), 'Nonfinite vertex')
    positions[3 * i + k] = v
    properties[(5 + joints.length) * i + k] = n
  }
  for (let k = 0; k < 2; k++) {
    const v = attrs.TEXCOORD_0.read(i, k)
    ensure(Number.isFinite(v), 'Nonfinite UV')
    properties[(5 + joints.length) * i + 3 + k] = v
  }
  for (let k = 0; k < 4; k++) {
    const joint = attrs.JOINTS_0.read(i, k),
      w = attrs.WEIGHTS_0.read(i, k)
    ensure(joint < joints.length && Number.isFinite(w) && w >= 0 && w <= 1.001, 'Invalid skin data')
    weightSum += w
    properties[(5 + joints.length) * i + 5 + joint] += w
  }
  ensure(Math.abs(weightSum - 1) < 0.02, 'Skin weights are not normalized')
}
for (let i = 0; i < indices.length; i++) {
  indices[i] = index.read(i, 0)
  ensure(indices[i] < vertexCount, 'Out of range vertex index')
}
await MeshoptSimplifier.ready
const target = Math.min(indices.length, +countArg * 3)
const attrWeights = [0.35, 0.35, 0.35, 0.8, 0.8, ...joints.map(() => 0.6)]
// Optional protection is for upright, forward-facing (+Z) characters. Limits are
// fractions of the source bounds; verify each model visually before using it.
let lock = null
if (protection) {
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < vertexCount; i++)
    for (let k = 0; k < 3; k++) {
      low[k] = Math.min(low[k], positions[i * 3 + k])
      high[k] = Math.max(high[k], positions[i * 3 + k])
    }
  const w = high[0] - low[0],
    h = high[1] - low[1],
    d = high[2] - low[2]
  ensure(w > 0 && h > 0 && d > 0, 'Invalid model bounds')
  const cx = (low[0] + high[0]) / 2,
    cz = (low[2] + high[2]) / 2
  lock = new Uint8Array(vertexCount)
  for (let i = 0; i < vertexCount; i++) {
    const x = Math.abs(positions[i * 3] - cx),
      y = positions[i * 3 + 1],
      z = positions[i * 3 + 2]
    if (
      (y > low[1] + 0.6788 * h && y < low[1] + 0.9091 * h && x < 0.167 * w && z > cz + 0.1274 * d) ||
      (y > low[1] + 0.6545 * h && y < low[1] + 0.9273 * h && x < 0.06675 * w && z > cz + 0.0566 * d)
    )
      lock[i] = 1
  }
}
const [reduced, error] = MeshoptSimplifier.simplifyWithAttributes(
  indices,
  positions,
  3,
  properties,
  5 + joints.length,
  attrWeights,
  lock,
  target,
  0.04,
  protection ? ['LockBorder'] : [],
)
ensure(reduced.length > 0 && reduced.length < indices.length, 'Could not simplify the mesh')
if (protection) ensure(reduced.length <= target, 'Protected geometry exceeds the triangle target')
// Retain every referenced source vertex and all its original attributes; compact vertices, not just indices.
const remap = new Int32Array(vertexCount).fill(-1),
  reverse = []
for (let i = 0; i < reduced.length; i++) {
  const old = reduced[i]
  if (remap[old] < 0) {
    remap[old] = reverse.length
    reverse.push(old)
  }
  reduced[i] = remap[old]
}
const outStride = 52,
  vertices = Buffer.alloc(reverse.length * outStride),
  outIndices = Buffer.alloc(reduced.length * 4)
const limits = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
for (let i = 0; i < reverse.length; i++) {
  const old = reverse[i],
    offset = i * outStride
  for (let k = 0; k < 3; k++) {
    let v = attrs.POSITION.read(old, k)
    vertices.writeFloatLE(v, offset + k * 4)
    limits.min[k] = Math.min(limits.min[k], v)
    limits.max[k] = Math.max(limits.max[k], v)
    vertices.writeFloatLE(attrs.NORMAL.read(old, k), offset + 12 + k * 4)
  }
  for (let k = 0; k < 2; k++) vertices.writeFloatLE(attrs.TEXCOORD_0.read(old, k), offset + 24 + k * 4)
  for (let k = 0; k < 4; k++) {
    vertices.writeUInt8(attrs.JOINTS_0.read(old, k), offset + 32 + k)
    vertices.writeFloatLE(attrs.WEIGHTS_0.read(old, k), offset + 36 + k * 4)
  }
}
for (let i = 0; i < reduced.length; i++) outIndices.writeUInt32LE(reduced[i], i * 4)
const baseTexture = doc.materials[0].pbrMetallicRoughness?.baseColorTexture
ensure(
  baseTexture &&
    doc.textures?.[baseTexture.index] &&
    doc.images?.[doc.textures[baseTexture.index].source]?.mimeType === 'image/jpeg',
  'Missing embedded base-color JPEG',
)
const oldTexture = doc.textures[baseTexture.index],
  oldImage = doc.images[oldTexture.source],
  imageView = oldImage.bufferView
ensure(
  Number.isInteger(imageView) && doc.bufferViews[imageView] && !oldImage.uri,
  'Expected embedded JPEG',
)
const removedViews = new Set(
  doc.bufferViews
    .map((_, i) => i)
    .filter(
      (i) =>
        !doc.accessors.some(
          (a, idx) =>
            idx !== primitive.indices &&
            !names.some((n) => primitive.attributes[n] === idx) &&
            a.bufferView === i,
        ) && i !== imageView,
    ),
)
const oldViews = doc.bufferViews,
  chunks = [],
  newViews = [],
  viewMap = new Map()
let offset = 0
function addView(bytes, extra = {}) {
  const pad = (4 - (offset % 4)) % 4
  if (pad) {
    chunks.push(Buffer.alloc(pad))
    offset += pad
  }
  const id = newViews.length
  newViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...extra })
  chunks.push(bytes)
  offset += bytes.length
  return id
}
for (let i = 0; i < oldViews.length; i++)
  if (!removedViews.has(i)) {
    const v = oldViews[i]
    ensure(
      v.buffer === 0 && (v.byteOffset ?? 0) + v.byteLength <= doc.buffers[0].byteLength,
      'Invalid buffer view',
    )
    const { buffer, byteOffset, byteLength, ...extra } = v
    viewMap.set(i, addView(bin.subarray(byteOffset ?? 0, (byteOffset ?? 0) + byteLength), extra))
  }
const vertexView = addView(vertices, { byteStride: outStride, target: 34962 }),
  indexView = addView(outIndices, { target: 34963 })
for (let i = 0; i < doc.accessors.length; i++) {
  const a = doc.accessors[i],
    name = names.find((n) => primitive.attributes[n] === i)
  if (name) {
    a.bufferView = vertexView
    a.byteOffset = { POSITION: 0, NORMAL: 12, TEXCOORD_0: 24, JOINTS_0: 32, WEIGHTS_0: 36 }[name]
    a.count = reverse.length
    if (name === 'POSITION') {
      a.min = limits.min
      a.max = limits.max
    } else {
      delete a.min
      delete a.max
    }
  } else if (i === primitive.indices) {
    a.bufferView = indexView
    a.byteOffset = 0
    a.count = reduced.length
    a.componentType = 5125
    delete a.min
    delete a.max
  } else {
    ensure(viewMap.has(a.bufferView), `Lost accessor view ${i}`)
    a.bufferView = viewMap.get(a.bufferView)
  }
}
oldImage.bufferView = viewMap.get(imageView)
doc.images = [oldImage]
oldTexture.source = 0
doc.textures = [oldTexture]
baseTexture.index = 0
const material = doc.materials[0]
delete material.normalTexture
delete material.occlusionTexture
delete material.emissiveTexture
delete material.pbrMetallicRoughness.metallicRoughnessTexture
material.pbrMetallicRoughness.metallicFactor = 0
material.pbrMetallicRoughness.roughnessFactor = 1
const padding = (4 - (offset % 4)) % 4
if (padding) chunks.push(Buffer.alloc(padding))
const outputBin = Buffer.concat(chunks)
doc.bufferViews = newViews
doc.buffers = [{ byteLength: offset }]
let json = Buffer.from(JSON.stringify(doc))
const jsonPad = (4 - (json.length % 4)) % 4
if (jsonPad) json = Buffer.concat([json, Buffer.alloc(jsonPad, 0x20)])
const output = Buffer.alloc(12 + 8 + json.length + 8 + outputBin.length)
output.write('glTF', 0)
output.writeUInt32LE(2, 4)
output.writeUInt32LE(output.length, 8)
output.writeUInt32LE(json.length, 12)
output.write('JSON', 16)
json.copy(output, 20)
const h = 20 + json.length
output.writeUInt32LE(outputBin.length, h)
output.write('BIN\0', h + 4)
outputBin.copy(output, h + 8)
await writeFile(outputPath, output)
console.log(
  JSON.stringify({
    input: inputPath,
    output: outputPath,
    trianglesBefore: indices.length / 3,
    trianglesAfter: reduced.length / 3,
    verticesBefore: vertexCount,
    verticesAfter: reverse.length,
    vertexBytesBefore: attrs.POSITION.view.byteLength,
    vertexBytesAfter: vertices.length,
    relativeError: error,
    bytes: output.length,
    sha256: createHash('sha256').update(output).digest('hex'),
  }),
)
