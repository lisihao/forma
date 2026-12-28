// Small GLB writer for the single-skin pilot. Keeping the joint palette and
// time vectors shared avoids six copies of the same inverse binds.
import { MeshoptEncoder as encoder } from 'meshoptimizer/encoder'
import { MeshoptDecoder as decoder } from 'meshoptimizer/decoder'

const ext = 'EXT_meshopt_compression'
const padded = (bytes, pad = 0) =>
  Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4, pad)])

export async function packPilot(root, clips, revision) {
  await Promise.all([encoder.ready, decoder.ready])
  const nodes = [],
    meshes = [],
    animations = [],
    accessors = [],
    bufferViews = []
  const chunks = []
  let length = 0,
    decoded = 0
  // EXPONENTIAL leaves ordinary float accessors for the shader. In particular,
  // face UVs are millimetres and hair UVs are strand IDs, not [0, 1] values.
  function put(array, size, bits = 0, bounds = false) {
    if (!array.length || !array.every(Number.isFinite)) throw Error('Invalid pilot buffer')
    const stride = size * array.BYTES_PER_ELEMENT,
      count = array.length / size
    const mode = array instanceof Uint32Array ? 'TRIANGLES' : 'ATTRIBUTES'
    const data = bits
      ? encoder.encodeFilterExp(array, count, stride, bits, 'SharedComponent')
      : new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
    const packed = encoder.encodeGltfBuffer(data, count, stride, mode)
    const view = {
      buffer: 1,
      byteOffset: decoded,
      byteLength: array.byteLength,
      extensions: {
        [ext]: {
          buffer: 0,
          byteOffset: length,
          byteLength: packed.length,
          byteStride: stride,
          count,
          mode,
          ...(bits && { filter: 'EXPONENTIAL' }),
        },
      },
    }
    const chunk = padded(packed)
    chunks.push(chunk)
    decoded += array.byteLength
    length += chunk.length
    const accessor = {
      bufferView: bufferViews.push(view) - 1,
      count,
      type: { 1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4', 16: 'MAT4' }[size],
      componentType: array instanceof Uint16Array ? 5123 : array instanceof Uint32Array ? 5125 : 5126,
    }
    if (bounds) {
      const values = new Float32Array(array.length)
      decoder.decodeGltfBuffer(
        new Uint8Array(values.buffer),
        count,
        stride,
        packed,
        mode,
        bits ? 'EXPONENTIAL' : 'NONE',
      )
      accessor.min = Array(size).fill(Infinity)
      accessor.max = Array(size).fill(-Infinity)
      values.forEach((n, i) => {
        const k = i % size
        accessor.min[k] = Math.min(accessor.min[k], n)
        accessor.max[k] = Math.max(accessor.max[k], n)
      })
    }
    return accessors.push(accessor) - 1
  }
  const ids = new Map()
  const skin = root.getObjectByName('Torso').skeleton
  function visit(o) {
    const node = { name: o.name }
    const id = nodes.push(node) - 1
    ids.set(o.name, id)
    if (o.isSkinnedMesh) {
      if (o.skeleton !== skin) throw Error('Expected a shared skeleton')
      const { attributes: a, index } = o.geometry
      const attributes = {
        POSITION: put(a.position.array, 3, 20, true),
        NORMAL: put(a.normal.array, 3, 14),
        TEXCOORD_0: put(a.uv.array, 2, 22),
        _PAINT: put(a.color.array, 4, o.name === 'Hair' ? 0 : 17),
        JOINTS_0: put(a.skinIndex.array, 4),
        WEIGHTS_0: put(a.skinWeight.array, 4, 18),
      }
      node.skin = 0
      node.mesh =
        meshes.push({ name: o.name, primitives: [{ attributes, indices: put(index.array, 1) }] }) - 1
    } else {
      node.translation = o.position.toArray()
      node.rotation = o.quaternion.toArray()
      node.scale = o.scale.toArray()
      if (o.children.length) node.children = o.children.map(visit)
    }
    return id
  }
  visit(root)
  const skins = [
    {
      joints: skin.bones.map((b) => ids.get(b.name)),
      skeleton: ids.get('root'),
      inverseBindMatrices: put(new Float32Array(skin.boneInverses.flatMap((m) => m.elements)), 16),
    },
  ]
  for (const clip of clips) {
    const channels = [],
      samplers = []
    const times = clip.tracks[0].times
    const input = put(times, 1, 0, true)
    for (const track of clip.tracks) {
      const [name, prop] = track.name.split('.')
      const node = ids.get(name)
      if (
        node === undefined ||
        !['position', 'quaternion'].includes(prop) ||
        track.times.length !== times.length ||
        !times.every((v, i) => v === track.times[i])
      )
        throw Error('Unexpected pilot track ' + track.name)
      const path = prop === 'position' ? 'translation' : 'rotation'
      const output = put(track.values, track.getValueSize())
      channels.push({ sampler: samplers.push({ input, output }) - 1, target: { node, path } })
    }
    animations.push({
      name: clip.name,
      channels,
      samplers,
      ...(clip.markers && { extras: { markers: clip.markers } }),
    })
  }
  const json = padded(
    Buffer.from(
      JSON.stringify({
        asset: {
          version: '2.0',
          generator: 'Forma / anime-pilot ' + revision,
          copyright: 'Copyright (c) 2026 Andrew DiZenzo (MIT)',
        },
        extensionsUsed: [ext],
        extensionsRequired: [ext],
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes,
        meshes,
        skins,
        animations,
        accessors,
        bufferViews,
        buffers: [
          { byteLength: length },
          { byteLength: decoded, extensions: { [ext]: { fallback: true } } },
        ],
      }),
    ),
    32,
  )
  const header = Buffer.alloc(20),
    bin = Buffer.alloc(8)
  header.write('glTF')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(28 + json.length + length, 8)
  header.writeUInt32LE(json.length, 12)
  header.write('JSON', 16)
  bin.writeUInt32LE(length)
  bin.write('BIN', 4)
  return Buffer.concat([header, json, bin, ...chunks])
}
