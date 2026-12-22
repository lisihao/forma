import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { readRig } from '../src/places/rig.ts'

// Tiny self-contained rig exercises actual GLB parsing, not a mock parser.
function fixture(mutate: (doc: any) => void = () => {}): ArrayBuffer {
  const chunks: Buffer[] = [],
    views: any[] = [],
    accessors: any[] = []
  let offset = 0
  const data = (values: number[], kind: 'f' | 'u8' | 'u16', type: string) => {
    const element = kind === 'f' ? 4 : kind === 'u16' ? 2 : 1,
      buffer = Buffer.alloc(values.length * element)
    values.forEach((v, i) =>
      kind === 'f'
        ? buffer.writeFloatLE(v, i * element)
        : kind === 'u16'
          ? buffer.writeUInt16LE(v, i * element)
          : buffer.writeUInt8(v, i),
    )
    const padding = (4 - (offset % 4)) % 4
    if (padding) {
      chunks.push(Buffer.alloc(padding))
      offset += padding
    }
    const id = views.length
    views.push({ buffer: 0, byteOffset: offset, byteLength: buffer.length })
    chunks.push(buffer)
    offset += buffer.length
    const width = ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 } as Record<string, number>)[type]!
    const accessor = accessors.length
    accessors.push({
      bufferView: id,
      componentType: kind === 'f' ? 5126 : kind === 'u16' ? 5123 : 5121,
      count: values.length / width,
      type,
    })
    return accessor
  }
  const position = data([-0.2, 0, 0, 0.2, 0, 0, 0, 1, 0.2], 'f', 'VEC3'),
    normal = data([0, 0, 1, 0, 0, 1, 0, 0, 1], 'f', 'VEC3')
  const uv = data([0, 0, 1, 0, 0.5, 1], 'f', 'VEC2'),
    joints = data([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0], 'u8', 'VEC4')
  const weights = data([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 'f', 'VEC4'),
    indices = data([0, 1, 2], 'u16', 'SCALAR')
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    inv = data([...identity, ...identity, ...identity, ...identity], 'f', 'MAT4')
  const times = data([0, 1], 'f', 'SCALAR'),
    moves = data([0, 0, 0, 0, 0.05, 0], 'f', 'VEC3')
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
  const padding = (4 - (offset % 4)) % 4
  if (padding) {
    chunks.push(Buffer.alloc(padding))
    offset += padding
  }
  const imageView = views.length
  views.push({ buffer: 0, byteOffset: offset, byteLength: jpeg.length })
  chunks.push(jpeg)
  offset += jpeg.length
  const doc: any = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: offset }],
    bufferViews: views,
    accessors,
    meshes: [
      {
        primitives: [
          {
            attributes: {
              POSITION: position,
              NORMAL: normal,
              TEXCOORD_0: uv,
              JOINTS_0: joints,
              WEIGHTS_0: weights,
            },
            indices,
            material: 0,
          },
        ],
      },
    ],
    skins: [{ joints: [0, 1, 2, 3], inverseBindMatrices: inv }],
    nodes: [
      { name: 'root', children: [1, 2, 4] },
      { name: 'Head' },
      { name: 'LeftArm', children: [3] },
      { name: 'LeftForeArm' },
      { mesh: 0, skin: 0 },
    ],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ mimeType: 'image/jpeg', bufferView: imageView }],
    animations: [
      {
        name: 'walk',
        samplers: [{ input: times, output: moves }],
        channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
      },
    ],
  }
  mutate(doc)
  let json = Buffer.from(JSON.stringify(doc))
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)])
  let bin = Buffer.concat(chunks)
  bin = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)])
  const out = Buffer.alloc(12 + 8 + json.length + 8 + bin.length)
  out.writeUInt32LE(0x46546c67)
  out.writeUInt32LE(2, 4)
  out.writeUInt32LE(out.length, 8)
  out.writeUInt32LE(json.length, 12)
  out.writeUInt32LE(0x4e4f534a, 16)
  json.copy(out, 20)
  const b = 20 + json.length
  out.writeUInt32LE(bin.length, b)
  out.writeUInt32LE(0x004e4942, b + 4)
  bin.copy(out, b + 8)
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength)
}

test('reads triangle data, preserves UVs, and returns reusable finite interleaved output', () => {
  const rig = readRig(fixture()),
    rest = rig.pose()
  assert.deepEqual([...rig.indices], [0, 1, 2])
  assert.deepEqual([...rig.texture], [255, 216, 255, 217])
  assert.equal(rest.length, 24)
  assert.equal(rest[6], 0)
  assert.equal(rest[7], 0)
  assert.equal(rest[14], 1)
  assert.equal(rest[15], 0)
  assert.ok(Math.abs(rest[1]!) < 1e-6)
  assert.ok(Math.abs(rest[17]! - 1.7) < 1e-5)
  assert.ok(rest.every(Number.isFinite))
  assert.equal(rig.pose(), rest)
})
test('turn is +Z toward +X and animation is periodic', () => {
  const rig = readRig(fixture()),
    before = rig.pose().slice(),
    turned = rig.pose({ turn: 0.3 }).slice()
  assert.ok(turned[16]! > before[16]!)
  const p = rig.pose({ step: 0.9 }).slice(),
    q = rig.pose({ step: 0.9 + 2 * Math.PI }).slice()
  assert.ok(p.every((v, i) => Math.abs(v - q[i]!) < 1e-5))
  assert.notDeepEqual([...p], [...before])
})
test('rejects truncated, external, unsupported and out-of-range data', () => {
  const b = fixture()
  assert.throws(() => readRig(b.slice(0, -1)), /Invalid GLB rig/)
  for (const edit of [
    (d: any) => {
      d.buffers[0].uri = 'https://invalid.example/x'
    },
    (d: any) => {
      d.images[0].uri = 'https://invalid.example/x'
    },
    (d: any) => {
      d.bufferViews[0].byteLength = 999999
    },
    (d: any) => {
      d.accessors[0].count = 300001
    },
    (d: any) => {
      d.nodes[3].children = [0]
    },
    (d: any) => {
      d.images[0].mimeType = 'image/png'
    },
    (d: any) => {
      d.extensionsRequired = ['EXT_meshopt_compression']
    },
  ])
    assert.throws(() => readRig(fixture(edit)), /Invalid GLB rig/)
})
for (const name of ['potter', 'reader']) {
  const path = `public/places/${name}.glb`
  test(
    `${name} production fixture has finite poses and grounded human dimensions`,
    { skip: !existsSync(path) },
    () => {
      const b = readFileSync(path),
        rig = readRig(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
      const neutral = rig.pose().slice()
      let min = Infinity,
        max = -Infinity
      for (let i = 0; i < neutral.length; i += 8) {
        min = Math.min(min, neutral[i + 1]!)
        max = Math.max(max, neutral[i + 1]!)
      }
      assert.ok(Math.abs(min) < 1e-5)
      assert.ok(Math.abs(max - 1.7) < 1e-4)
      for (const p of [{ wave: 1 }, { turn: 0.7 }, { talk: 1 }, { step: 1 }]) {
        const frame = rig.pose(p)
        assert.ok(frame.every(Number.isFinite))
        assert.ok(
          frame.some((v, i) => i % 8 < 3 && Math.abs(v - neutral[i]!) > 1e-5),
          'pose changes geometry',
        )
      }
      assert.ok(rig.pose({ wave: NaN, turn: Infinity }).every(Number.isFinite))
      const a = rig.pose({ step: 0.7 }).slice(),
        b2 = rig.pose({ step: 0.70001 }).slice()
      assert.ok(a.every((v, i) => Math.abs(v - b2[i]!) < 0.001))
      const start = rig.pose({ step: 0.000001 }).slice(),
        end = rig.pose({ step: 2 * Math.PI - 0.000001 }).slice()
      assert.ok(
        start.every((v, i) => Math.abs(v - end[i]!) < 0.001),
        'walk loop is continuous',
      )
    },
  )
}
