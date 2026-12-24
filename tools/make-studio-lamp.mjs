// Original procedural studio lamp. Geometry is made locally and exported as
// static glTF 2.0 with stable part identities and simple metallic materials.
// Run with node --import tsx tools/make-studio-lamp.mjs --output NEW.glb --declaration NEW.json
import {
  BoxGeometry,
  CylinderGeometry,
  TorusGeometry,
  SphereGeometry,
  TubeGeometry,
  CatmullRomCurve3,
  Vector3,
  Quaternion,
  Color,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { writeFileSync } from 'node:fs'
import { importGlb } from '../src/spatial/glb.ts'

if (process.argv.length !== 6 || process.argv[2] !== '--output' || process.argv[4] !== '--declaration')
  throw Error(
    'Usage: node --import tsx tools/make-studio-lamp.mjs --output NEW.glb --declaration NEW.json',
  )
const headY = 1.42,
  tilt = 0.13
const materials = [
  ['graphite', 0x242a2b, 0.5, 0.32],
  ['black-rubber', 0x101516, 0.04, 0.72],
  ['brushed-aluminium', 0x7d8583, 0.78, 0.29],
  ['warm-copper', 0xb77642, 0.72, 0.34],
  ['ivory-diffuser', 0xfff1db, 0.0, 0.66],
  ['accent-white', 0xcbd0c7, 0.28, 0.45],
].map(([name, color, metallicFactor, roughnessFactor]) => {
  const c = new Color(color)
  return {
    name,
    // sRGB conversion can differ by one double-precision ULP across V8
    // versions. Serialize the actual 32-bit shader inputs, so the same
    // colours, geometry and material declarations produce identical bytes.
    pbrMetallicRoughness: {
      baseColorFactor: [c.r, c.g, c.b, 1].map(Math.fround),
      metallicFactor,
      roughnessFactor,
    },
  }
})
const entries = Array.from({ length: 4 }, () => [])
function add(part, material, geometry) {
  entries[part].push([geometry, material])
}
function head(geometry) {
  return geometry.rotateX(tilt).translate(0, headY, 0)
}
function cylinderZ(radiusTop, radiusBottom, length, z, segments = 64) {
  return new CylinderGeometry(radiusTop, radiusBottom, length, segments, 1)
    .rotateX(Math.PI / 2)
    .translate(0, 0, z)
}
function ring(r, tube, z, segments = 96) {
  return new TorusGeometry(r, tube, 10, segments).translate(0, 0, z)
}
function beam(a, b, radius, segments = 12) {
  const start = new Vector3(...a),
    end = new Vector3(...b)
  const g = new CylinderGeometry(radius, radius, start.distanceTo(end), segments)
  g.applyQuaternion(
    new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), end.clone().sub(start).normalize()),
  )
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
  return g
}
// A cast reflector cup. The face points along +z and is tilted down by 0.13 radians.
add(0, 0, head(cylinderZ(0.238, 0.169, 0.155, 0.015)))
add(0, 1, head(cylinderZ(0.176, 0.176, 0.045, -0.085)))
add(0, 0, head(ring(0.24, 0.011, 0.097)))
add(0, 1, head(ring(0.228, 0.01, 0.105)))
add(0, 2, head(ring(0.22, 0.0032, 0.112)))
add(0, 0, head(ring(0.206, 0.004, 0.114)))
// Radiator bands and fasteners are part of the rigid housing.
for (let i = 0; i < 7; i++) add(0, 1, head(ring(0.178 + i * 0.0055, 0.0026, -0.054 + i * 0.015)))
// Rear controls and vents remain geometric at close viewing distances.
add(0, 0, head(new BoxGeometry(0.172, 0.093, 0.003).translate(0, -0.042, -0.109)))
for (let i = 0; i < 6; i++)
  add(0, 2, head(new BoxGeometry(0.064, 0.0018, 0.0015).translate(-0.035, -0.074 + i * 0.009, -0.1115)))
add(0, 1, head(cylinderZ(0.02, 0.02, 0.007, -0.113, 24).translate(0.046, -0.034, 0)))
add(0, 3, head(cylinderZ(0.012, 0.012, 0.009, -0.117, 24).translate(0.046, -0.034, 0)))
add(0, 2, head(new BoxGeometry(0.003, 0.009, 0.002).translate(0.046, -0.034, -0.122)))
for (const x of [-0.073, 0.073])
  for (const y of [-0.074, -0.01])
    add(0, 2, head(cylinderZ(0.0025, 0.0025, 0.0018, -0.112, 10).translate(x, y, 0)))
for (let i = 0; i < 8; i++) {
  const a = (Math.PI * 2 * i) / 8,
    x = Math.cos(a) * 0.232,
    y = Math.sin(a) * 0.232
  add(0, 2, head(cylinderZ(0.0037, 0.0037, 0.003, 0.108, 12).translate(x, y, 0)))
}
// Single independent diffuser part so the renderer can animate its material.
add(1, 4, head(cylinderZ(0.213, 0.213, 0.01, 0.114)))
// Three tiny radial ribs sit on the housing, outside the diffuser's face.
for (let i = 0; i < 3; i++) {
  const a = (i * Math.PI * 2) / 3
  add(0, 2, head(new BoxGeometry(0.012, 0.0018, 0.0026).translate(0.205, 0, 0.122).rotateZ(a)))
}
// Tubular stand, sliding tube, collar, knurled adjustment and yoke.
add(2, 0, new CylinderGeometry(0.025, 0.029, 0.82, 32).translate(0, 0.43, 0))
add(2, 2, new CylinderGeometry(0.014, 0.014, 0.38, 24).translate(0, 1.03, 0))
add(2, 1, new CylinderGeometry(0.034, 0.034, 0.045, 32).translate(0, 0.86, 0))
add(2, 0, new CylinderGeometry(0.026, 0.026, 0.11, 24).translate(0, 1.235, 0))
add(2, 0, new BoxGeometry(0.33, 0.032, 0.028).translate(0, 1.265, -0.065))
add(2, 0, beam([-0.15, 1.265, -0.065], [-0.15, 1.405, -0.065], 0.014))
add(2, 0, beam([0.15, 1.265, -0.065], [0.15, 1.405, -0.065], 0.014))
for (const x of [-0.155, 0.155]) {
  const knob = new CylinderGeometry(0.034, 0.034, 0.022, 24)
    .rotateZ(Math.PI / 2)
    .translate(x, 1.405, -0.065)
  const cap = new CylinderGeometry(0.019, 0.019, 0.024, 24)
    .rotateZ(Math.PI / 2)
    .translate(x, 1.405, -0.065)
  add(2, 0, knob)
  add(2, 3, cap)
}
add(2, 3, new CylinderGeometry(0.024, 0.024, 0.033, 24).rotateZ(Math.PI / 2).translate(0.037, 0.86, 0))
// Rear power lead. No generated decals or external image assets are used.
const cable = new CatmullRomCurve3([
  new Vector3(0, 1.4, -0.105),
  new Vector3(-0.08, 1.34, -0.17),
  new Vector3(-0.065, 1.21, -0.13),
  new Vector3(-0.035, 1.1, -0.052),
  new Vector3(0, 1.02, -0.032),
])
add(2, 1, new TubeGeometry(cable, 48, 0.0048, 8, false))
// Three deployed legs. Feet contact y=0 and fit within a 0.72 m footprint.
const feet = [
  [-0.33, 0.014, -0.32],
  [0.33, 0.014, -0.32],
  [0, 0.014, 0.32],
]
for (const foot of feet) {
  add(3, 0, beam([0, 0.38, 0], foot, 0.014, 16))
  add(3, 2, beam([0, 0.18, 0], [foot[0] * 0.69, 0.15, foot[2] * 0.69], 0.006, 10))
  add(3, 1, new SphereGeometry(0.018, 16, 10).scale(1, 0.75, 1).translate(foot[0], 0.0135, foot[2]))
}
add(3, 0, new CylinderGeometry(0.044, 0.033, 0.065, 28).translate(0, 0.365, 0))
add(3, 1, new CylinderGeometry(0.033, 0.033, 0.035, 24).translate(0, 0.165, 0))
const chunks = [],
  views = [],
  accessors = []
let length = 0
function push(bytes) {
  const pad = (4 - (length % 4)) % 4
  if (pad) {
    chunks.push(Buffer.alloc(pad))
    length += pad
  }
  const i = views.length
  views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length })
  chunks.push(bytes)
  length += bytes.length
  return i
}
function accessor(array, type, componentType) {
  const components = type === 'VEC3' ? 3 : type === 'VEC2' ? 2 : 1
  const i = accessors.length
  accessors.push({
    bufferView: push(Buffer.from(array.buffer, array.byteOffset, array.byteLength)),
    componentType,
    count: array.length / components,
    type,
  })
  return i
}
const meshes = entries.map((group) => ({
  primitives: [...new Set(group.map(([, m]) => m))].map((material) => {
    const geometries = group.filter(([, m]) => m === material).map(([g]) => g)
    const geometry = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries)
    if (!geometry) throw Error('Could not merge lamp geometry')
    const pos = geometry.attributes.position.array,
      normal = geometry.attributes.normal.array,
      uv = geometry.attributes.uv.array
    const ix = geometry.index?.array ?? Uint32Array.from({ length: pos.length / 3 }, (_, i) => i)
    return {
      attributes: {
        POSITION: accessor(pos, 'VEC3', 5126),
        NORMAL: accessor(normal, 'VEC3', 5126),
        TEXCOORD_0: accessor(uv, 'VEC2', 5126),
      },
      indices: accessor(ix, 'SCALAR', ix.BYTES_PER_ELEMENT === 2 ? 5123 : 5125),
      material,
    }
  }),
}))
const names = [
  ['housing', 'Reflector housing'],
  ['diffuser', 'Opal diffuser'],
  ['stand', 'Adjustable stand'],
  ['tripod', 'Tripod and feet'],
]
const nodes = [
  { name: 'Forma Studio Lamp', children: [1, 2, 3, 4] },
  ...names.map(([id, name], i) => ({
    name,
    mesh: i,
    extras: { formaId: id, formaRole: i === 3 ? 'base' : 'frame' },
  })),
]
const bin = Buffer.concat(chunks),
  binary = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)])
const doc = {
  asset: { version: '2.0', generator: 'Forma Studio Lamp v1' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes,
  meshes,
  materials,
  buffers: [{ byteLength: bin.length }],
  bufferViews: views,
  accessors,
}
let json = Buffer.from(JSON.stringify(doc))
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)])
const h = Buffer.alloc(12),
  jh = Buffer.alloc(8),
  bh = Buffer.alloc(8)
h.writeUInt32LE(0x46546c67, 0)
h.writeUInt32LE(2, 4)
h.writeUInt32LE(28 + json.length + binary.length, 8)
jh.writeUInt32LE(json.length, 0)
jh.writeUInt32LE(0x4e4f534a, 4)
bh.writeUInt32LE(binary.length, 0)
bh.writeUInt32LE(0x004e4942, 4)
const bytes = Buffer.concat([h, jh, json, bh, binary])
const imported = await importGlb(new Uint8Array(bytes))
const emission = new Vector3(0, 0, 0.137)
  .applyAxisAngle(new Vector3(1, 0, 0), tilt)
  .add(new Vector3(0, headY, 0))
  .add(new Vector3(...imported.source.translation))
const declaration = {
  parts: imported.parts.map((p) => p.proxy),
  light: {
    x: emission.x,
    y: emission.y,
    z: emission.z,
    part: imported.parts.findIndex((p) => p.key === 'diffuser'),
  },
}
writeFileSync(process.argv[3], bytes, { flag: 'wx' })
try {
  writeFileSync(process.argv[5], JSON.stringify(declaration, null, 2) + '\n', { flag: 'wx' })
} catch (error) {
  throw Error('GLB written, declaration could not be created: ' + error.message)
}
console.log(
  JSON.stringify(
    {
      bytes: bytes.length,
      bounds: imported.source.bounds,
      normalization: imported.source.translation,
      parts: imported.parts.map((p) => ({ key: p.key, proxy: p.proxy })),
      light: declaration.light,
    },
    null,
    2,
  ),
)
