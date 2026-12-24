// Procedural PBR linen sofa GLB: sRGB base color and linear data textures.
// Writes to a new, explicitly specified path, with detachable cushions (seat/back/pillow),
// woven linen albedo + normal + metallic-roughness PNGs, and natural oak legs/plinth.
import {
  BoxGeometry,
  CylinderGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  CatmullRomCurve3,
  TubeGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const tag = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0)
  return Buffer.concat([len, tag, data, crc])
}

/** Deterministic RGBA/RGB PNG encoder using Node built-in zlib. */
function encodePngRgb(width, height, rgb) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // truecolor RGB
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const stride = width * 3 + 1
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0 // filter none
    rgb.copy(raw, y * stride + 1, y * width * 3, (y + 1) * width * 3)
  }
  const idat = deflateSync(raw, { level: 9 })
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function hash2(x, y, seed = 0) {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123
  return n - Math.floor(n)
}

function valueNoise(x, y, period, seed) {
  const xi = Math.floor(x),
    yi = Math.floor(y)
  const xf = x - xi,
    yf = y - yi
  const u = xf * xf * (3 - 2 * xf),
    v = yf * yf * (3 - 2 * yf)
  const m = (k) => ((k % period) + period) % period
  const a = hash2(m(xi), m(yi), seed),
    b = hash2(m(xi + 1), m(yi), seed)
  const c = hash2(m(xi), m(yi + 1), seed),
    d = hash2(m(xi + 1), m(yi + 1), seed)
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)))
}

/** Generate seamless woven linen albedo, normal and metallic-roughness textures. */
function makeFabricTextures(baseRgb, size = 256, seed = 11) {
  const albedo = Buffer.alloc(size * size * 3)
  const mr = Buffer.alloc(size * size * 3)
  const heights = new Float32Array(size * size)

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size
      // Basket-weave yarn pattern (warp & weft)
      const cellX = Math.floor(u * 48),
        cellY = Math.floor(v * 48)
      const fx = (u * 48) % 1,
        fy = (v * 48) % 1
      const over = (cellX + cellY) % 2 === 0
      const arch = over
        ? Math.sin(fx * Math.PI) * (0.7 + 0.3 * Math.sin(fy * Math.PI))
        : Math.sin(fy * Math.PI) * (0.7 + 0.3 * Math.sin(fx * Math.PI))
      const slub = (valueNoise(u * 16, v * 16, 16, seed) - 0.5) * 0.14
      const fine = (hash2(x, y, seed + 3) - 0.5) * 0.055
      const h = 0.5 + (arch - 0.5) * 0.38 + slub * 0.4 + fine * 0.25
      heights[y * size + x] = h

      const shade = 0.86 + arch * 0.18 + slub + fine
      const idx = (y * size + x) * 3
      albedo[idx] = clampByte(baseRgb[0] * shade)
      albedo[idx + 1] = clampByte(baseRgb[1] * shade)
      albedo[idx + 2] = clampByte(baseRgb[2] * shade)

      // glTF metallicRoughness: G = roughness (0.83..0.95), B = metallic (0)
      const rough = 0.86 + (1 - arch) * 0.09 + fine * 0.2
      mr[idx] = 255
      mr[idx + 1] = clampByte(rough * 255)
      mr[idx + 2] = 0
    }
  }

  const normal = Buffer.alloc(size * size * 3)
  const strength = 2.6
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size,
        xp = (x + 1) % size
      const ym = (y - 1 + size) % size,
        yp = (y + 1) % size
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength
      const nx = -dx,
        ny = -dy,
        nz = 1.0
      const inv = 1 / Math.hypot(nx, ny, nz)
      const idx = (y * size + x) * 3
      normal[idx] = clampByte((nx * inv * 0.5 + 0.5) * 255)
      normal[idx + 1] = clampByte((ny * inv * 0.5 + 0.5) * 255)
      normal[idx + 2] = clampByte((nz * inv * 0.5 + 0.5) * 255)
    }
  }

  return {
    albedo: encodePngRgb(size, size, albedo),
    normal: encodePngRgb(size, size, normal),
    mr: encodePngRgb(size, size, mr),
  }
}

/** Generate seamless warm natural oak wood texture for plinth and tapered legs. */
function makeOakTexture(size = 128) {
  const albedo = Buffer.alloc(size * size * 3)
  const mr = Buffer.alloc(size * size * 3)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size
      const warp = valueNoise(u * 4, v * 12, 12, 71) * 0.45
      const ring = Math.sin((v * 18 + warp * 5) * Math.PI * 2) * 0.5 + 0.5
      const grain = valueNoise(u * 24, v * 6, 24, 91)
      const tone = 0.84 + ring * 0.14 + (grain - 0.5) * 0.1
      const idx = (y * size + x) * 3
      albedo[idx] = clampByte(178 * tone)
      albedo[idx + 1] = clampByte(138 * tone)
      albedo[idx + 2] = clampByte(96 * tone)
      mr[idx] = 255
      mr[idx + 1] = clampByte((0.44 + (1 - ring) * 0.12) * 255)
      mr[idx + 2] = 0
    }
  }
  return { albedo: encodePngRgb(size, size, albedo), mr: encodePngRgb(size, size, mr) }
}

/** Rounded fabric with a shallow, continuous crown; dimensions remain in metres. */
function pillowBox(w, h, d, puff = 0.025, uvScale = 2.4) {
  const g = new BoxGeometry(w, h, d, 24, 12, 24)
  const pos = g.attributes.position
  const normal = g.attributes.normal
  const uv = g.attributes.uv
  const hw = w / 2,
    hh = h / 2,
    hd = d / 2,
    radius = Math.min(w, h, d) * 0.34
  for (let i = 0; i < pos.count; i++) {
    const x0 = pos.getX(i),
      y0 = pos.getY(i),
      z0 = pos.getZ(i)
    const clamp = (v, lim) => Math.max(-lim, Math.min(lim, v))
    const cx = clamp(x0, hw - radius),
      cy = clamp(y0, hh - radius),
      cz = clamp(z0, hd - radius)
    let nx = x0 - cx,
      ny = y0 - cy,
      nz = z0 - cz
    const inv = 1 / Math.hypot(nx, ny, nz)
    nx *= inv
    ny *= inv
    nz *= inv
    const x = cx + nx * radius,
      y = cy + ny * radius,
      z = cz + nz * radius
    const ux = x / hw,
      uy = y / hh,
      uz = z / hd
    const fx = Math.max(0, 1 - ux * ux),
      fy = Math.max(0, 1 - uy * uy),
      fz = Math.max(0, 1 - uz * uz)
    const scale = 1 + (puff / hh) * fx * fz
    const dx = ((((-2 * puff) / hh) * ux) / hw) * fz
    const dz = ((((-2 * puff) / hh) * uz) / hd) * fx
    const depthScale = 1 + ((puff * 0.55) / hd) * fx * fy
    const depthDx = ((((-2 * puff * 0.55) / hd) * ux) / hw) * fy
    const depthDy = ((((-2 * puff * 0.55) / hd) * uy) / hh) * fx
    // Inverse-transpose of the crown deformation keeps interpolated normals smooth.
    const a = y * dx,
      b = y * dz,
      c = z * depthDx,
      jzy = z * depthDy
    const determinant = scale * depthScale - b * jzy
    const ty = (ny * depthScale - jzy * nz) / determinant
    const tz = (scale * nz - b * ny) / determinant
    const tx = nx - a * ty - c * tz
    const ni = 1 / Math.hypot(tx, ty, tz)
    pos.setXYZ(i, x, y * scale, z * depthScale)
    normal.setXYZ(i, tx * ni, ty * ni, tz * ni)
    uv.setXY(i, uv.getX(i) * Math.max(w, d) * uvScale, uv.getY(i) * Math.max(h, d) * uvScale)
  }
  return g
}

/** Thin piping follows the upper cushion perimeter rather than a painted stripe. */
function seatPiping(w, h, d, puff) {
  const hx = w / 2 - 0.035,
    hz = d / 2 - 0.035,
    corner = 0.045
  const points = []
  for (const [cx, cz, start] of [
    [hx - corner, hz - corner, 0],
    [-hx + corner, hz - corner, 90],
    [-hx + corner, -hz + corner, 180],
    [hx - corner, -hz + corner, 270],
  ]) {
    for (let i = 0; i <= 8; i++) {
      const a = ((start + (90 * i) / 8) * Math.PI) / 180
      const x = cx + corner * Math.cos(a),
        z = cz + corner * Math.sin(a)
      const y = h / 2 + puff * (1 - (x / (w / 2)) ** 2) * (1 - (z / (d / 2)) ** 2) + 0.001
      points.push(new Vector3(x, y, z))
    }
  }
  return new TubeGeometry(new CatmullRomCurve3(points, true, 'centripetal'), 96, 0.0024, 5, true)
}

function makeSofaGlb() {
  const chunks = [],
    views = [],
    accessors = []
  let byteLength = 0

  function pushBytes(buf) {
    const pad = (4 - (byteLength % 4)) % 4
    if (pad) {
      chunks.push(Buffer.alloc(pad))
      byteLength += pad
    }
    const view = views.length
    views.push({ buffer: 0, byteOffset: byteLength, byteLength: buf.length })
    chunks.push(buf)
    byteLength += buf.length
    return view
  }

  function accessor(array, type, componentType) {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
    const view = pushBytes(bytes)
    const comps = type === 'VEC3' ? 3 : type === 'VEC2' ? 2 : 1
    accessors.push({ bufferView: view, componentType, count: array.length / comps, type })
    return accessors.length - 1
  }

  // Generate embedded PBR textures
  const linen = makeFabricTextures([216, 206, 190], 256, 17)
  const pillowSage = makeFabricTextures([138, 158, 146], 128, 31)
  const pillowClay = makeFabricTextures([186, 128, 102], 128, 43)
  const oak = makeOakTexture(128)

  const images = [
    { bufferView: pushBytes(linen.albedo), mimeType: 'image/png' },
    { bufferView: pushBytes(linen.normal), mimeType: 'image/png' },
    { bufferView: pushBytes(linen.mr), mimeType: 'image/png' },
    { bufferView: pushBytes(oak.albedo), mimeType: 'image/png' },
    { bufferView: pushBytes(oak.mr), mimeType: 'image/png' },
    { bufferView: pushBytes(pillowSage.albedo), mimeType: 'image/png' },
    { bufferView: pushBytes(pillowSage.normal), mimeType: 'image/png' },
    { bufferView: pushBytes(pillowClay.albedo), mimeType: 'image/png' },
    { bufferView: pushBytes(pillowClay.normal), mimeType: 'image/png' },
  ]
  const textures = images.map((_, i) => ({ source: i }))
  const materials = [
    {
      name: 'oatmeal-linen',
      pbrMetallicRoughness: {
        baseColorFactor: [0.96, 0.94, 0.91, 1],
        baseColorTexture: { index: 0 },
        metallicFactor: 0,
        roughnessFactor: 0.92,
        metallicRoughnessTexture: { index: 2 },
      },
      normalTexture: { index: 1, scale: 0.85 },
    },
    {
      name: 'natural-oak',
      pbrMetallicRoughness: {
        baseColorFactor: [0.92, 0.86, 0.78, 1],
        baseColorTexture: { index: 3 },
        metallicFactor: 0,
        roughnessFactor: 0.5,
        metallicRoughnessTexture: { index: 4 },
      },
    },
    {
      name: 'sage-pillow',
      pbrMetallicRoughness: {
        baseColorFactor: [0.95, 0.96, 0.94, 1],
        baseColorTexture: { index: 5 },
        metallicFactor: 0,
        roughnessFactor: 0.9,
      },
      normalTexture: { index: 6, scale: 0.8 },
    },
    {
      name: 'clay-pillow',
      pbrMetallicRoughness: {
        baseColorFactor: [0.96, 0.92, 0.89, 1],
        baseColorTexture: { index: 7 },
        metallicFactor: 0,
        roughnessFactor: 0.9,
      },
      normalTexture: { index: 8, scale: 0.8 },
    },
  ]

  function encodeMesh(entries) {
    const byMat = new Map()
    for (const [geom, matIndex] of entries) {
      const list = byMat.get(matIndex) ?? []
      list.push(geom)
      byMat.set(matIndex, list)
    }
    return {
      primitives: [...byMat].map(([material, geoms]) => {
        const merged = geoms.length === 1 ? geoms[0] : mergeGeometries(geoms)
        if (!merged) throw Error('cannot merge sofa geometry')
        const pos = merged.attributes.position.array
        const norm = merged.attributes.normal.array
        const uv = merged.attributes.uv
          ? merged.attributes.uv.array
          : new Float32Array((pos.length / 3) * 2)
        const ix = merged.index
          ? merged.index.array
          : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i)
        return {
          attributes: {
            POSITION: accessor(pos, 'VEC3', 5126),
            NORMAL: accessor(norm, 'VEC3', 5126),
            TEXCOORD_0: accessor(uv, 'VEC2', 5126),
          },
          indices: accessor(ix, 'SCALAR', ix.BYTES_PER_ELEMENT === 2 ? 5123 : 5125),
          material,
        }
      }),
    }
  }

  // Dimensions: 2.16m wide × 0.90m deep × 0.82m tall (faces -Z per Forma convention)
  const plinth = new BoxGeometry(2.1, 0.055, 0.84)
  const underDeck = pillowBox(2.08, 0.14, 0.84, 0.008, 2.0)
  underDeck.translate(0, 0.095, 0)
  const backPanel = pillowBox(2.14, 0.56, 0.13, 0.014, 2.0)
  backPanel.translate(0, 0.39, 0.37)

  const armGeom = pillowBox(0.16, 0.44, 0.88, 0.018, 2.2)
  const seatGeom = pillowBox(0.61, 0.165, 0.72, 0.028, 2.4)
  const backGeom = pillowBox(0.6, 0.38, 0.17, 0.032, 2.4)
  backGeom.rotateX(-0.18)
  const pillowGeom = pillowBox(0.38, 0.34, 0.12, 0.036, 2.6)
  pillowGeom.rotateY(0.38)
  pillowGeom.rotateX(-0.22)

  // 4 tapered natural oak legs
  const legGeoms = []
  for (const sx of [-0.94, 0.94]) {
    for (const sz of [-0.33, 0.33]) {
      const leg = new CylinderGeometry(0.024, 0.017, 0.15, 20)
      leg.translate(sx, 0.075, sz)
      legGeoms.push(leg)
    }
  }

  const meshes = [
    encodeMesh([[backPanel, 0]]),
    encodeMesh([[armGeom, 0]]),
    encodeMesh(legGeoms.map((g) => [g, 1])),
    encodeMesh([
      [seatGeom, 0],
      [seatPiping(0.61, 0.165, 0.72, 0.028), 0],
    ]),
    encodeMesh([[backGeom, 0]]),
    encodeMesh([[pillowGeom.clone(), 2]]),
    encodeMesh([[pillowGeom.clone().rotateY(-0.76), 3]]),
    encodeMesh([
      [plinth, 1],
      [underDeck, 0],
    ]),
  ]

  const nodes = [
    {
      name: 'Forma Linen Sofa',
      children: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
    },
    {
      name: 'Sofa Frame',
      mesh: 0,
      translation: [0, 0.16, 0],
      extras: { formaId: 'sofa-frame', formaRole: 'frame' },
    },
    {
      name: 'Left Arm',
      mesh: 1,
      translation: [-0.99, 0.44, 0],
      extras: { formaId: 'sofa-arm-left', formaRole: 'arm' },
    },
    {
      name: 'Right Arm',
      mesh: 1,
      translation: [0.99, 0.44, 0],
      extras: { formaId: 'sofa-arm-right', formaRole: 'arm' },
    },
    {
      name: 'Oak Legs',
      mesh: 2,
      translation: [0, 0, 0],
      extras: { formaId: 'sofa-legs', formaRole: 'leg' },
    },
    {
      name: 'Left Seat Cushion',
      mesh: 3,
      translation: [-0.62, 0.41, -0.04],
      extras: { formaId: 'sofa-seat-left', formaRole: 'seat' },
    },
    {
      name: 'Center Seat Cushion',
      mesh: 3,
      translation: [0, 0.41, -0.04],
      extras: { formaId: 'sofa-seat-center', formaRole: 'seat' },
    },
    {
      name: 'Right Seat Cushion',
      mesh: 3,
      translation: [0.62, 0.41, -0.04],
      extras: { formaId: 'sofa-seat-right', formaRole: 'seat' },
    },
    {
      name: 'Left Back Cushion',
      mesh: 4,
      translation: [-0.61, 0.65, 0.22],
      extras: { formaId: 'sofa-back-left', formaRole: 'back' },
    },
    {
      name: 'Center Back Cushion',
      mesh: 4,
      translation: [0, 0.65, 0.22],
      extras: { formaId: 'sofa-back-center', formaRole: 'back' },
    },
    {
      name: 'Right Back Cushion',
      mesh: 4,
      translation: [0.61, 0.65, 0.22],
      extras: { formaId: 'sofa-back-right', formaRole: 'back' },
    },
    {
      name: 'Sage Throw Pillow',
      mesh: 5,
      translation: [-0.74, 0.61, 0.02],
      extras: { formaId: 'sofa-pillow-left', formaRole: 'pillow' },
    },
    {
      name: 'Clay Throw Pillow',
      mesh: 6,
      translation: [0.74, 0.61, 0.02],
      extras: { formaId: 'sofa-pillow-right', formaRole: 'pillow' },
    },
    {
      name: 'Sofa Base',
      mesh: 7,
      translation: [0, 0.16, 0],
      extras: { formaId: 'sofa-base', formaRole: 'base' },
    },
  ]

  const bin = Buffer.concat(chunks)
  const pad = (4 - (bin.length % 4)) % 4
  const binary = Buffer.concat([bin, Buffer.alloc(pad)])
  const doc = {
    asset: { version: '2.0', generator: 'Forma PBR Linen Sofa Generator v1' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes,
    meshes,
    materials,
    textures,
    images,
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

if (process.argv.length !== 4 || process.argv[2] !== '--output')
  throw Error('Usage: node tools/make-sofa-asset.mjs --output <new-file.glb>')
writeFileSync(process.argv[3], makeSofaGlb(), { flag: 'wx' })
