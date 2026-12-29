/** A tiny, self-contained solid GLB with an offset mesh and node transform. */
export function syntheticGlb(extra: Record<string, unknown> = {}): Buffer {
  const positions = new Float32Array([
    1, 0, -1, 3, 0, -1, 3, 2, -1, 1, 2, -1, 1, 0, 1, 3, 0, 1, 3, 2, 1, 1, 2, 1,
  ])
  const indices = new Uint16Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6,
    1, 6, 5,
  ])
  const binary = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(indices.buffer)])
  const doc = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: binary.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [1, 0, -1], max: [3, 2, 1] },
      { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' },
    ],
    materials: [
      {
        pbrMetallicRoughness: {
          baseColorFactor: [0.2, 0.6, 0.9, 1],
          metallicFactor: 0,
          roughnessFactor: 0.7,
        },
      },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    nodes: [{ mesh: 0, translation: [2, 1, -3], scale: [1, 2, 0.5] }],
    scenes: [{ nodes: [0] }],
    scene: 0,
    ...extra,
  }
  const json = Buffer.from(JSON.stringify(doc))
  const paddedLength = Math.ceil(json.length / 4) * 4
  const output = Buffer.alloc(28 + paddedLength + binary.length)
  output.writeUInt32LE(0x46546c67, 0)
  output.writeUInt32LE(2, 4)
  output.writeUInt32LE(output.length, 8)
  output.writeUInt32LE(paddedLength, 12)
  output.writeUInt32LE(0x4e4f534a, 16)
  output.fill(0x20, 20, 20 + paddedLength)
  json.copy(output, 20)
  output.writeUInt32LE(binary.length, 20 + paddedLength)
  output.writeUInt32LE(0x004e4942, 24 + paddedLength)
  binary.copy(output, 28 + paddedLength)
  return output
}
