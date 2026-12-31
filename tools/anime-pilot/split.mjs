// Separate a hidden accessory while retaining the complete shared rig.
// Both outputs keep the original compressed streams byte-for-byte.
const EXT = 'EXT_meshopt_compression'
const align = (bytes, pad = 0) =>
  Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4, pad)])

export function splitPilot(source) {
  const input = Buffer.from(source)
  const n = input.readUInt32LE(12),
    binStart = 28 + n
  if (
    input.toString('ascii', 0, 4) !== 'glTF' ||
    input.toString('ascii', binStart - 4, binStart) !== 'BIN\0'
  )
    throw Error('Expected pilot GLB')
  const original = JSON.parse(input.toString('utf8', 20, 20 + n))
  const bin = input.subarray(binStart)
  if (original.meshes.filter((mesh) => mesh.name === 'Pistol').length !== 1)
    throw Error('Expected a single Pistol mesh')

  function select(accessoryOnly) {
    const doc = structuredClone(original)
    const chosen = doc.meshes
      .map((m, i) => ({ m, i }))
      .filter(({ m }) => (m.name === 'Pistol') === accessoryOnly)
    const meshMap = new Map(chosen.map(({ i }, next) => [i, next]))
    for (const node of doc.nodes) {
      if (node.mesh === undefined) continue
      if (meshMap.has(node.mesh)) node.mesh = meshMap.get(node.mesh)
      else {
        delete node.mesh
        delete node.skin
        // The runtime installs the on-demand skinned mesh at this exact slot.
        if (node.name === 'Pistol') node.name = 'Pistol_slot'
      }
    }
    doc.meshes = chosen.map(({ m }) => m)
    if (accessoryOnly) doc.animations = []
    const used = new Set()
    for (const mesh of doc.meshes)
      for (const p of mesh.primitives) {
        used.add(p.indices)
        for (const id of Object.values(p.attributes)) used.add(id)
      }
    for (const skin of doc.skins) used.add(skin.inverseBindMatrices)
    for (const clip of doc.animations)
      for (const sampler of clip.samplers) {
        used.add(sampler.input)
        used.add(sampler.output)
      }
    const originalIndices = [...used].sort((a, b) => a - b)
    const accessorMap = new Map(originalIndices.map((id, i) => [id, i]))
    for (const mesh of doc.meshes)
      for (const p of mesh.primitives) {
        p.indices = accessorMap.get(p.indices)
        for (const name of Object.keys(p.attributes))
          p.attributes[name] = accessorMap.get(p.attributes[name])
      }
    for (const skin of doc.skins) skin.inverseBindMatrices = accessorMap.get(skin.inverseBindMatrices)
    for (const clip of doc.animations)
      for (const sampler of clip.samplers) {
        sampler.input = accessorMap.get(sampler.input)
        sampler.output = accessorMap.get(sampler.output)
      }
    doc.accessors = originalIndices.map((index) => doc.accessors[index])
    const chunks = []
    let encoded = 0,
      decoded = 0
    doc.bufferViews = doc.accessors.map((a, i) => {
      const view = structuredClone(original.bufferViews[a.bufferView]),
        ext = view.extensions?.[EXT]
      if (!ext || ext.buffer !== 0) throw Error('Unsupported pilot buffer')
      const part = align(bin.subarray(ext.byteOffset, ext.byteOffset + ext.byteLength))
      ext.byteOffset = encoded
      encoded += part.length
      view.byteOffset = decoded
      decoded += view.byteLength
      chunks.push(part)
      a.bufferView = i
      return view
    })
    doc.buffers[0].byteLength = encoded
    doc.buffers[1].byteLength = decoded
    const json = align(Buffer.from(JSON.stringify(doc)), 32)
    const header = Buffer.alloc(20),
      binary = Buffer.alloc(8)
    header.write('glTF')
    header.writeUInt32LE(2, 4)
    header.writeUInt32LE(28 + json.length + encoded, 8)
    header.writeUInt32LE(json.length, 12)
    header.write('JSON', 16)
    binary.writeUInt32LE(encoded)
    binary.write('BIN', 4)
    return Buffer.concat([header, json, binary, ...chunks])
  }
  return { pilot: select(false), pistol: select(true) }
}
