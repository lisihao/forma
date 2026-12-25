import { test } from 'node:test'
import assert from 'node:assert/strict'
import { importGlb } from '../src/spatial/glb'

// A self-contained triangle with two UV sets and two embedded image slots.
function fixture(edit: (doc: any) => void = () => {}) {
  const chunks: Buffer[] = [],
    views: any[] = [],
    accessors: any[] = []
  let offset = 0
  function add(bytes: Buffer) {
    const padded = Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)])
    const i = views.length
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length })
    chunks.push(padded)
    offset += padded.length
    return i
  }
  function floats(values: number[], type: string, count: number) {
    const b = Buffer.alloc(values.length * 4)
    values.forEach((v, i) => b.writeFloatLE(v, i * 4))
    const i = accessors.length
    accessors.push({ bufferView: add(b), componentType: 5126, type, count })
    return i
  }
  const position = floats([0, 0, 0, 1, 0, 1, 0, 1, 0], 'VEC3', 3)
  const normal = floats([0, 0, 1, 0, 0, 1, 0, 0, 1], 'VEC3', 3)
  const uv = floats([0, 0, 1, 0, 0, 1], 'VEC2', 3)
  const uv2 = floats([0.1, 0.2, 0.3, 0.4, 0.5, 0.6], 'VEC2', 3)
  const image0 = add(Buffer.alloc(16, 11)),
    image1 = add(Buffer.alloc(16, 22))
  const doc: any = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: offset }],
    bufferViews: views,
    accessors,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, extras: { formaId: 'part', formaRole: 'frame' } }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: position, NORMAL: normal, TEXCOORD_0: uv, TEXCOORD_1: uv2 },
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
        extras: { formaLightMap: { index: 1, texCoord: 1, intensity: 2 } },
      },
    ],
    textures: [{ source: 0 }, { source: 1 }],
    images: [
      { mimeType: 'image/png', bufferView: image0 },
      { mimeType: 'image/jpeg', bufferView: image1 },
    ],
  }
  edit(doc)
  let json = Buffer.from(JSON.stringify(doc))
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)])
  const bin = Buffer.concat(chunks),
    header = Buffer.alloc(20),
    binHeader = Buffer.alloc(8)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(20 + json.length + 8 + bin.length, 8)
  header.writeUInt32LE(json.length, 12)
  header.writeUInt32LE(0x4e4f534a, 16)
  binHeader.writeUInt32LE(bin.length, 0)
  binHeader.writeUInt32LE(0x004e4942, 4)
  return new Uint8Array(Buffer.concat([header, json, binHeader, bin]))
}
const primitive = async (b: Uint8Array) => (await importGlb(b)).parts[0].primitives[0]

test('imports UV1 and the explicitly indexed linear embedded light map', async () => {
  const p = await primitive(fixture())
  assert.deepEqual([...p.uv2!], Array.from(new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6])))
  assert.equal(p.material!.lightMapTexture!.colorSpace, 'linear')
  assert.equal(p.material!.lightMapTexture!.mimeType, 'image/jpeg')
  assert.deepEqual([...p.material!.lightMapTexture!.bytes], Array(16).fill(22))
  assert.equal(p.material!.lightMapIntensity, 2)
  assert.equal(p.material!.baseColorTexture!.colorSpace, 'srgb')
  const defaulted = await primitive(
    fixture((d) => {
      delete d.materials[0].extras.formaLightMap.intensity
      delete d.materials[0].extras.formaLightMap.texCoord
    }),
  )
  assert.equal(defaulted.material!.lightMapIntensity, 1)
})

test('rejects invalid UV1 accessors and missing channel', async () => {
  await assert.rejects(
    importGlb(
      fixture((d) => {
        d.accessors[3].count = 2
      }),
    ),
    /uv2 count mismatch/,
  )
  await assert.rejects(
    importGlb(
      fixture((d) => {
        d.accessors[3].type = 'VEC3'
      }),
    ),
    /unsupported accessor/,
  )
  await assert.rejects(
    importGlb(
      fixture((d) => {
        delete d.meshes[0].primitives[0].attributes.TEXCOORD_1
      }),
    ),
    /requires TEXCOORD_1/,
  )
})

test('rejects invalid light map slots, sources, intensity and unknown extensions', async () => {
  for (const edit of [
    (d: any) => {
      d.materials[0].extras.formaLightMap.index = 9
    },
    (d: any) => {
      delete d.materials[0].extras.formaLightMap.index
    },
    (d: any) => {
      d.textures[1].source = 9
    },
    (d: any) => {
      d.images[1].uri = 'outside.png'
    },
    (d: any) => {
      d.images[1].mimeType = 'image/webp'
    },
    (d: any) => {
      d.bufferViews[d.images[1].bufferView].byteLength = 2
    },
    (d: any) => {
      d.materials[0].extras.formaLightMap.texCoord = 0
    },
    (d: any) => {
      d.materials[0].extras.formaLightMap.intensity = -1
    },
    (d: any) => {
      d.materials[0].extensions = { EXT_unknown: {} }
    },
    (d: any) => {
      d.extensionsUsed = ['EXT_unknown']
    },
  ])
    await assert.rejects(importGlb(fixture(edit)), /GLB:/)
})

test('old UV0 and untextured GLBs remain compatible and old slots reject UV1', async () => {
  const old = await primitive(
    fixture((d) => {
      delete d.materials[0].extras
      delete d.meshes[0].primitives[0].attributes.TEXCOORD_1
    }),
  )
  assert.equal(old.uv2, undefined)
  assert.equal(old.material!.lightMapTexture, undefined)
  assert.ok(old.uvs)
  assert.ok(old.material!.baseColorTexture)
  const plain = await primitive(
    fixture((d) => {
      delete d.materials[0].extras
      delete d.materials[0].pbrMetallicRoughness
      delete d.meshes[0].primitives[0].attributes.TEXCOORD_0
      delete d.meshes[0].primitives[0].attributes.TEXCOORD_1
    }),
  )
  assert.equal(plain.uvs, undefined)
  await assert.rejects(
    importGlb(
      fixture((d) => {
        d.materials[0].pbrMetallicRoughness.baseColorTexture.texCoord = 1
      }),
    ),
    /unsupported texCoord/,
  )
})
