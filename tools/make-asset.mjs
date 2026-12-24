// Original procedural desktop audio console. No external asset or runtime fetch.
import { BoxGeometry, CylinderGeometry, RingGeometry } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

function make(revision) {
  const chunks = [],
    views = [],
    accessors = []
  let byteLength = 0
  function accessor(array, type, componentType) {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
    const padding = (4 - (byteLength % 4)) % 4
    if (padding) {
      chunks.push(Buffer.alloc(padding))
      byteLength += padding
    }
    const view = views.length
    views.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.length })
    chunks.push(bytes)
    byteLength += bytes.length
    const components = type === 'VEC3' ? 3 : 1
    accessors.push({ bufferView: view, componentType, count: array.length / components, type })
    return accessors.length - 1
  }
  function geometry(g) {
    const result = {
      POSITION: accessor(g.attributes.position.array, 'VEC3', 5126),
      NORMAL: accessor(g.attributes.normal.array, 'VEC3', 5126),
      indices: accessor(g.index.array, 'SCALAR', g.index.array.BYTES_PER_ELEMENT === 2 ? 5123 : 5125),
    }
    return result
  }
  // Primitives of a part with the same finish share one draw call. Base meshes
  // are cloned before baking so the two speaker nodes still share their mesh.
  const cube = new BoxGeometry(1, 1, 1),
    cylinder = new CylinderGeometry(0.5, 0.5, 1, 40),
    frontDisc = new CylinderGeometry(0.5, 0.5, 1, 40).rotateX(Math.PI / 2),
    frontCone = new CylinderGeometry(0.23, 0.5, 1, 40, 1, true).rotateX(Math.PI / 2),
    groove = new RingGeometry(0.47, 0.5, 48).rotateX(-Math.PI / 2)
  const palette = [
    ['walnut', [0.38, 0.205, 0.115, 1]],
    ['wood-edge', [0.2, 0.095, 0.05, 1]],
    ['cream', [0.82, 0.76, 0.64, 1]],
    ['baffle', [0.16, 0.19, 0.18, 1]],
    ['dark', [0.035, 0.042, 0.043, 1]],
    ['cone', [0.12, 0.14, 0.14, 1]],
    ['silver', [0.57, 0.59, 0.55, 1]],
    ['brass', [0.75, 0.57, 0.29, 1]],
    ['label', [0.64, 0.25, 0.15, 1]],
  ]
  const order = revision === 1 ? palette : [...palette].reverse()
  const materials = order.map(([name, color]) => ({
    name: revision === 1 ? name : `finish-${name}`,
    pbrMetallicRoughness: { baseColorFactor: color, metallicFactor: 0, roughnessFactor: 0.8 },
  }))
  const mat = (name) => order.findIndex((x) => x[0] === name)
  function part(shapes) {
    const groups = new Map()
    for (const [base, scale, position, color, angle = 0] of shapes) {
      const g = base.clone().scale(...scale)
      if (angle) g.rotateY(angle)
      g.translate(...position)
      const list = groups.get(color) ?? []
      list.push(g)
      groups.set(color, list)
    }
    return {
      primitives: [...groups].map(([color, geometries]) => {
        const merged = mergeGeometries(geometries)
        if (!merged) throw Error('cannot combine procedural geometry')
        const encoded = geometry(merged)
        return {
          attributes: { POSITION: encoded.POSITION, NORMAL: encoded.NORMAL },
          indices: encoded.indices,
          material: mat(color),
        }
      }),
    }
  }
  const meshes = [
    part([
      // Continuous walnut plinth, inset deck, fine edge band and three tactile controls.
      [cube, [0.66, 0.065, 0.3], [0, 0, 0], 'walnut'],
      [cube, [0.66, 0.008, 0.302], [0, -0.024, 0], 'wood-edge'],
      [cube, [0.62, 0.012, 0.27], [0, 0.038, 0], 'cream'],
      [cube, [0.45, 0.003, 0.003], [0, 0.018, 0.151], 'wood-edge'],
      [cylinder, [0.027, 0.009, 0.027], [-0.14, 0.048, 0.104], 'silver'],
      [cylinder, [0.021, 0.011, 0.021], [-0.107, 0.049, 0.112], 'dark'],
      [cylinder, [0.021, 0.011, 0.021], [0.112, 0.049, 0.112], 'brass'],
    ]),
    part([
      // All drivers face +Z, the default viewing side. Concentric shallow
      // frustums make actual geometry and preserve a compact draw budget.
      [cube, [0.13, 0.2, 0.14], [0, 0, 0], 'walnut'],
      [cube, [0.119, 0.188, 0.004], [0, 0, 0.071], 'baffle'],
      [frontDisc, [0.09, 0.09, 0.006], [0, -0.03, 0.075], 'silver'],
      [frontDisc, [0.078, 0.078, 0.007], [0, -0.03, 0.079], 'dark'],
      [frontCone, [0.076, 0.076, 0.014], [0, -0.03, 0.083], 'cone'],
      [frontDisc, [0.022, 0.022, 0.009], [0, -0.03, 0.092], 'dark'],
      [frontDisc, [0.038, 0.038, 0.006], [0, 0.055, 0.075], 'silver'],
      [frontDisc, [0.027, 0.027, 0.008], [0, 0.055, 0.079], 'dark'],
      [frontDisc, [0.011, 0.011, 0.009], [0, 0.055, 0.083], 'cone'],
      [cube, [0.025, 0.003, 0.002], [0, -0.082, 0.074], 'brass'],
    ]),
    part([
      // Layered platter and subtly raised concentric grooves.
      [cylinder, [0.23, 0.012, 0.23], [0, 0, 0], 'dark'],
      [groove, [0.201, 1, 0.201], [0, 0.0061, 0], 'cone'],
      [groove, [0.174, 1, 0.174], [0, 0.0062, 0], 'cone'],
      [groove, [0.147, 1, 0.147], [0, 0.0063, 0], 'cone'],
      [groove, [0.12, 1, 0.12], [0, 0.0064, 0], 'cone'],
      [cylinder, [0.065, 0.014, 0.065], [0, 0.001, 0], 'label'],
      [cylinder, [0.009, 0.02, 0.009], [0, 0.005, 0], 'brass'],
    ]),
    part([
      // Raised pivot, angled arm, headshell and tiny cartridge.
      [cylinder, [0.029, 0.016, 0.029], [0.012, 0.002, -0.083], 'dark'],
      [cylinder, [0.017, 0.024, 0.017], [0.012, 0.011, -0.083], 'silver'],
      [cube, [0.009, 0.009, 0.184], [-0.004, 0.022, 0.002], 'silver', -0.2],
      [cube, [0.034, 0.011, 0.025], [-0.022, 0.019, 0.091], 'dark', -0.2],
      [cube, [0.014, 0.009, 0.009], [-0.022, 0.011, 0.1], 'brass'],
    ]),
    part([
      [cylinder, [0.045, 0.025, 0.045], [-0.27, 0, -0.105], 'dark'],
      [cylinder, [0.045, 0.025, 0.045], [0.27, 0, -0.105], 'dark'],
      [cylinder, [0.045, 0.025, 0.045], [-0.27, 0, 0.105], 'dark'],
      [cylinder, [0.045, 0.025, 0.045], [0.27, 0, 0.105], 'dark'],
      [cylinder, [0.03, 0.004, 0.03], [-0.27, -0.012, -0.105], 'silver'],
      [cylinder, [0.03, 0.004, 0.03], [0.27, -0.012, -0.105], 'silver'],
      [cylinder, [0.03, 0.004, 0.03], [-0.27, -0.012, 0.105], 'silver'],
      [cylinder, [0.03, 0.004, 0.03], [0.27, -0.012, 0.105], 'silver'],
    ]),
  ]
  const nodes = [
    { name: 'Audio console', children: [1, 2, 3, 4, 5, 6], translation: [0.1, 0.04, -0.2] },
    {
      name: 'Deck',
      mesh: 0,
      translation: [0, 0.05, 0],
      extras: { formaId: 'deck', formaRole: 'platform' },
    },
    {
      name: 'Speaker',
      mesh: 1,
      translation: [-0.24, 0.182, 0],
      extras: { formaId: 'speaker-left', formaRole: 'module' },
    },
    {
      name: 'Speaker',
      mesh: 1,
      translation: [0.24, 0.182, 0],
      extras: { formaId: 'speaker-right', formaRole: 'module' },
    },
    {
      name: 'Record',
      mesh: 2,
      translation: [0, 0.102, 0],
      extras: { formaId: 'record', formaRole: 'module' },
    },
    {
      name: 'Tonearm',
      mesh: 3,
      translation: [0.14, 0.105, 0],
      extras: { formaId: 'tonearm', formaRole: 'frame' },
    },
    {
      name: 'Feet',
      mesh: 4,
      translation: [0, 0.005, 0],
      extras: { formaId: 'feet', formaRole: 'frame' },
    },
  ]
  // Stable IDs survive index, name and material reorder.
  let finalNodes = nodes
  if (revision === 2) {
    const indices = [6, 3, 0, 5, 1, 4, 2],
      remap = new Map(indices.map((old, i) => [old, i]))
    finalNodes = indices.map((old) => ({
      ...nodes[old],
      name: old === 0 ? 'Stereo rig' : `Revised ${nodes[old].name}`,
      ...(nodes[old].children
        ? { children: [...nodes[old].children].reverse().map((i) => remap.get(i)) }
        : {}),
    }))
  }
  const bin = Buffer.concat(chunks),
    pad = (4 - (bin.length % 4)) % 4,
    binary = Buffer.concat([bin, Buffer.alloc(pad)])
  const doc = {
    asset: { version: '2.0', generator: 'Forma original procedural console v1' },
    scene: 0,
    scenes: [{ nodes: [revision === 1 ? 0 : 2] }],
    nodes: finalNodes,
    meshes,
    materials,
    buffers: [{ byteLength: bin.length }],
    bufferViews: views,
    accessors,
  }
  let json = Buffer.from(JSON.stringify(doc))
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)])
  const header = Buffer.alloc(12),
    jh = Buffer.alloc(8),
    bh = Buffer.alloc(8)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + json.length + 8 + binary.length, 8)
  jh.writeUInt32LE(json.length, 0)
  jh.writeUInt32LE(0x4e4f534a, 4)
  bh.writeUInt32LE(binary.length, 0)
  bh.writeUInt32LE(0x004e4942, 4)
  return Buffer.concat([header, jh, json, bh, binary])
}
if (process.argv.length !== 4 || process.argv[2] !== '--output-dir')
  throw Error('Usage: node tools/make-asset.mjs --output-dir <existing-directory>')
for (const revision of [1, 2])
  writeFileSync(join(process.argv[3], `forma-console-v${revision}.glb`), make(revision), { flag: 'wx' })
