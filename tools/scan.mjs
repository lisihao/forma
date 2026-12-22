#!/usr/bin/env node
// Offline, deliberately limited glTF 2.0 static scan importer. FMS1 stores metres,
// +Y up, grounded at y=0, X/Z centred. It does not consume material images.
import fs from 'node:fs'
import path from 'node:path'
import { MeshoptSimplifier } from 'meshoptimizer/simplifier'

const fail = (message) => {
  throw new Error(message)
}
const object = (v, name) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(`Invalid ${name}`)
  return v
}
const array = (v, name) => {
  if (!Array.isArray(v)) fail(`Invalid ${name}`)
  return v
}
const index = (a, i, name) => {
  if (!Number.isSafeInteger(i) || i < 0 || i >= a.length || a[i] == null) fail(`Invalid ${name} index`)
  return a[i]
}
const noExt = (o, name) => {
  if (o.extensions && Object.keys(object(o.extensions, `${name} extensions`)).length)
    fail(`Unsupported ${name} extensions`)
}
const within = (base, p) => p === base || p.startsWith(base + path.sep)
function safePath(root, uri, required = true) {
  if (
    typeof uri !== 'string' ||
    !uri ||
    uri.length > 1024 ||
    uri.includes('\\') ||
    uri.includes('\0') ||
    uri.includes('?') ||
    uri.includes('#') ||
    /^[a-z][a-z\d+.-]*:/i.test(uri)
  )
    fail('Unsupported URI')
  let decoded
  try {
    decoded = decodeURIComponent(uri)
  } catch {
    fail('Invalid URI encoding')
  }
  if (
    path.posix.isAbsolute(decoded) ||
    decoded.split('/').some((x) => !x || x === '.' || x === '..') ||
    decoded.includes('\\') ||
    decoded.includes('\0')
  )
    fail('Unsafe relative URI')
  const target = path.resolve(root, decoded)
  if (!within(root, target)) fail('URI escapes input directory')
  if (fs.existsSync(target)) {
    const real = fs.realpathSync(target)
    if (!within(root, real)) fail('URI symlink escapes input directory')
    if (!fs.statSync(real).isFile()) fail('URI is not a regular file')
  } else if (required) fail(`Missing local file: ${decoded}`)
  else {
    let parent = path.dirname(target)
    while (!fs.existsSync(parent)) {
      const next = path.dirname(parent)
      if (next === parent) fail('Invalid URI')
      parent = next
    }
    if (!within(root, fs.realpathSync(parent))) fail('URI parent escapes input directory')
  }
  return { target, relative: decoded }
}
function checkedFile(p, max) {
  const st = fs.statSync(p)
  if (!st.isFile() || st.size > max) fail('Input file exceeds size limit')
  return fs.readFileSync(p)
}
function mul(a, b) {
  const r = new Array(16).fill(0)
  for (let c = 0; c < 4; c++)
    for (let row = 0; row < 4; row++)
      for (let k = 0; k < 4; k++) r[c * 4 + row] += a[k * 4 + row] * b[c * 4 + k]
  return r
}
const ID = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
function nodeMatrix(n) {
  noExt(n, 'node')
  if (n.skin !== undefined || n.weights !== undefined) fail('Skinned and morphed nodes are unsupported')
  if (n.matrix !== undefined) {
    if (n.translation !== undefined || n.rotation !== undefined || n.scale !== undefined)
      fail('Node cannot mix matrix and TRS')
    const m = array(n.matrix, 'matrix')
    if (
      m.length !== 16 ||
      !m.every(Number.isFinite) ||
      m[3] !== 0 ||
      m[7] !== 0 ||
      m[11] !== 0 ||
      m[15] !== 1
    )
      fail('Invalid affine matrix')
    return [...m]
  }
  const vec = (x, len, d, name) => {
    const v = x === undefined ? d : array(x, name)
    if (v.length !== len || !v.every(Number.isFinite)) fail(`Invalid ${name}`)
    return v
  }
  const t = vec(n.translation, 3, [0, 0, 0], 'translation'),
    s = vec(n.scale, 3, [1, 1, 1], 'scale'),
    q = vec(n.rotation, 4, [0, 0, 0, 1], 'rotation')
  const [x, y, z, w] = q
  if (Math.abs(Math.hypot(...q) - 1) > 1e-3) fail('Quaternion must be normalized')
  return [
    (1 - 2 * (y * y + z * z)) * s[0],
    2 * (x * y + z * w) * s[0],
    2 * (x * z - y * w) * s[0],
    0,
    2 * (x * y - z * w) * s[1],
    (1 - 2 * (x * x + z * z)) * s[1],
    2 * (y * z + x * w) * s[1],
    0,
    2 * (x * z + y * w) * s[2],
    2 * (y * z - x * w) * s[2],
    (1 - 2 * (x * x + y * y)) * s[2],
    0,
    t[0],
    t[1],
    t[2],
    1,
  ]
}
function normalMatrix(m) {
  const a = m[0],
    b = m[4],
    c = m[8],
    d = m[1],
    e = m[5],
    f = m[9],
    g = m[2],
    h = m[6],
    i = m[10]
  const A = e * i - f * h,
    B = f * g - d * i,
    C = d * h - e * g,
    D = c * h - b * i,
    E = a * i - c * g,
    F = b * g - a * h,
    G = b * f - c * e,
    H = c * d - a * f,
    I = a * e - b * d
  const det = a * A + b * B + c * C
  if (!Number.isFinite(det) || Math.abs(det) < 1e-15) fail('Singular node transform')
  return { n: [A / det, B / det, C / det, D / det, E / det, F / det, G / det, H / det, I / det], det }
}
function accessor(g, buffers, id, kind) {
  const a = object(index(g.accessors, id, 'accessor'), 'accessor')
  noExt(a, 'accessor')
  if (a.sparse !== undefined) fail('Sparse accessors are unsupported')
  const components = { VEC3: 3, VEC2: 2, SCALAR: 1 }[kind]
  if (a.type !== kind || !Number.isSafeInteger(a.count) || a.count <= 0 || a.count > 12_000_000)
    fail('Invalid accessor type or count')
  const bytes = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }[a.componentType]
  if (!bytes) fail('Unsupported accessor component type')
  if (kind === 'VEC3' && (a.componentType !== 5126 || a.normalized))
    fail('Positions and normals must use float32')
  if (
    kind === 'VEC2' &&
    !(
      (a.componentType === 5126 && !a.normalized) ||
      ([5121, 5123].includes(a.componentType) && a.normalized === true)
    )
  )
    fail('Unsupported UV component type')
  if (kind === 'SCALAR' && (![5121, 5123, 5125].includes(a.componentType) || a.normalized))
    fail('Unsupported index component type')
  const bv = object(index(g.bufferViews, a.bufferView, 'bufferView'), 'bufferView')
  noExt(bv, 'bufferView')
  const buf = index(buffers, bv.buffer, 'buffer')
  const off = bv.byteOffset ?? 0,
    sub = a.byteOffset ?? 0,
    stride = bv.byteStride ?? components * bytes
  if (
    ![off, sub, bv.byteLength, stride].every(Number.isSafeInteger) ||
    off < 0 ||
    sub < 0 ||
    bv.byteLength < 0 ||
    stride < components * bytes ||
    stride > 252 ||
    stride % bytes ||
    off % bytes ||
    sub % bytes ||
    off + bv.byteLength > buf.length ||
    sub + (a.count - 1) * stride + components * bytes > bv.byteLength
  )
    fail('Accessor exceeds buffer bounds')
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength),
    out = kind === 'SCALAR' ? new Uint32Array(a.count) : new Float32Array(a.count * components)
  for (let i = 0; i < a.count; i++)
    for (let c = 0; c < components; c++) {
      const p = off + sub + i * stride + c * bytes
      let value =
        a.componentType === 5126
          ? dv.getFloat32(p, true)
          : a.componentType === 5125
            ? dv.getUint32(p, true)
            : a.componentType === 5123
              ? dv.getUint16(p, true)
              : dv.getUint8(p)
      if (a.normalized) value /= a.componentType === 5123 ? 65535 : 255
      if (!Number.isFinite(value)) fail('Non-finite accessor value')
      out[i * components + c] = value
    }
  return out
}
function textureURI(g, info, label, root, required) {
  object(info, label)
  noExt(info, label)
  if (info.texCoord !== undefined && info.texCoord !== 0) fail('Only TEXCOORD_0 is supported')
  const tex = object(index(g.textures, info.index, 'texture'), 'texture')
  noExt(tex, 'texture')
  const img = object(index(g.images, tex.source, 'image'), 'image')
  noExt(img, 'image')
  if (img.bufferView !== undefined || typeof img.uri !== 'string') fail('Embedded image unsupported')
  return safePath(root, img.uri, required).relative
}
function main() {
  const [input, stem, budgetText = '18000', ...extra] = process.argv.slice(2)
  if (!input || !stem || extra.length || !/^[1-9]\d*$/.test(budgetText))
    fail('Usage: node tools/scan.mjs <localAssetDir> <outputStem> [triangleBudget]')
  const budget = Number(budgetText)
  if (!Number.isSafeInteger(budget) || budget < 1 || budget > 1_000_000)
    fail('Triangle budget must be 1..1000000')
  const root = fs.realpathSync(input)
  if (!fs.statSync(root).isDirectory()) fail('Input must be a directory')
  const names = fs.readdirSync(root).filter((x) => x.toLowerCase().endsWith('.gltf'))
  if (names.length !== 1) fail('Input must contain exactly one .gltf')
  const gltfPath = safePath(root, names[0]).target
  const g = object(JSON.parse(checkedFile(gltfPath, 4_000_000).toString('utf8')), 'glTF')
  if (g.asset?.version !== '2.0') fail('Only glTF 2.0 is supported')
  noExt(g, 'glTF')
  if (g.extensionsRequired !== undefined && !Array.isArray(g.extensionsRequired))
    fail('Invalid required extensions')
  if (g.extensionsRequired?.length) fail('Required glTF extensions are unsupported')
  const optionalMaterials = new Set(['KHR_materials_specular', 'KHR_materials_ior'])
  if (
    g.extensionsUsed !== undefined &&
    (!Array.isArray(g.extensionsUsed) || g.extensionsUsed.some((x) => !optionalMaterials.has(x)))
  )
    fail('Unsupported glTF extensions')
  if (
    (g.animations !== undefined && !Array.isArray(g.animations)) ||
    (g.skins !== undefined && !Array.isArray(g.skins))
  )
    fail('Invalid animation or skin list')
  if (g.animations?.length || g.skins?.length) fail('Animated or skinned assets are unsupported')
  for (const key of [
    'buffers',
    'bufferViews',
    'accessors',
    'meshes',
    'nodes',
    'scenes',
    'materials',
    'textures',
    'images',
  ])
    array(g[key], key)
  if (g.buffers.length > 16 || g.nodes.length > 4096 || g.meshes.length > 1024)
    fail('Asset complexity exceeds limit')
  let totalBytes = 0
  const buffers = g.buffers.map((b) => {
    object(b, 'buffer')
    noExt(b, 'buffer')
    if (!Number.isSafeInteger(b.byteLength) || b.byteLength < 0) fail('Invalid buffer length')
    totalBytes += b.byteLength
    if (totalBytes > 256_000_000) fail('Buffers exceed size limit')
    const data = checkedFile(safePath(root, b.uri).target, 256_000_000)
    if (data.length < b.byteLength) fail('Incomplete buffer')
    return data.subarray(0, b.byteLength)
  })
  const scene = object(index(g.scenes, g.scene ?? 0, 'scene'), 'scene')
  noExt(scene, 'scene')
  const roots = array(scene.nodes, 'scene nodes')
  let materialId,
    positions = [],
    normals = [],
    uvs = [],
    triangles = [],
    seen = new Set()
  const visit = (id, parent, depth) => {
    if (depth > 128 || seen.has(id)) fail('Invalid or cyclic node hierarchy')
    seen.add(id)
    const n = object(index(g.nodes, id, 'node'), 'node'),
      m = mul(parent, nodeMatrix(n)),
      nm = normalMatrix(m)
    if (n.mesh !== undefined) {
      const mesh = object(index(g.meshes, n.mesh, 'mesh'), 'mesh')
      noExt(mesh, 'mesh')
      if (mesh.weights !== undefined) fail('Morph targets unsupported')
      for (const p of array(mesh.primitives, 'primitives')) {
        object(p, 'primitive')
        noExt(p, 'primitive')
        if ((p.mode ?? 4) !== 4 || p.targets !== undefined) fail('Only static triangles supported')
        if (!Number.isInteger(p.material)) fail('Material is required')
        if (materialId === undefined) materialId = p.material
        else if (materialId !== p.material) fail('Multiple materials are unsupported')
        const at = object(p.attributes, 'attributes')
        const pos = accessor(g, buffers, at.POSITION, 'VEC3'),
          nor = accessor(g, buffers, at.NORMAL, 'VEC3'),
          uv = accessor(g, buffers, at.TEXCOORD_0, 'VEC2'),
          idx = accessor(g, buffers, p.indices, 'SCALAR')
        const count = pos.length / 3
        if (nor.length !== pos.length || uv.length !== count * 2 || idx.length % 3 !== 0)
          fail('Attribute and index counts do not match')
        if (positions.length / 3 + count > 3_000_000 || triangles.length + idx.length > 12_000_000)
          fail('Mesh exceeds complexity limit')
        const base = positions.length / 3,
          nn = nm.n
        for (let i = 0; i < count; i++) {
          const x = pos[i * 3],
            y = pos[i * 3 + 1],
            z = pos[i * 3 + 2],
            nx = nor[i * 3],
            ny = nor[i * 3 + 1],
            nz = nor[i * 3 + 2]
          const X = m[0] * x + m[4] * y + m[8] * z + m[12],
            Y = m[1] * x + m[5] * y + m[9] * z + m[13],
            Z = m[2] * x + m[6] * y + m[10] * z + m[14]
          const N = [
              nn[0] * nx + nn[1] * ny + nn[2] * nz,
              nn[3] * nx + nn[4] * ny + nn[5] * nz,
              nn[6] * nx + nn[7] * ny + nn[8] * nz,
            ],
            l = Math.hypot(...N)
          if (
            ![X, Y, Z, l].every(Number.isFinite) ||
            l < 1e-12 ||
            Math.max(Math.abs(X), Math.abs(Y), Math.abs(Z)) > 100_000
          )
            fail('Invalid transformed vertex or normal')
          positions.push(X, Y, Z)
          normals.push(N[0] / l, N[1] / l, N[2] / l)
          uvs.push(uv[i * 2], uv[i * 2 + 1])
        }
        for (let i = 0; i < idx.length; i += 3) {
          if (idx[i] >= count || idx[i + 1] >= count || idx[i + 2] >= count) fail('Index out of bounds')
          triangles.push(
            base + idx[i],
            base + idx[i + (nm.det < 0 ? 2 : 1)],
            base + idx[i + (nm.det < 0 ? 1 : 2)],
          )
        }
      }
    }
    for (const child of n.children ?? []) {
      visit(child, m, depth + 1)
    }
  }
  for (const node of roots) visit(node, ID, 0)
  if (!triangles.length || materialId === undefined) fail('Scene has no triangles')
  const mat = object(index(g.materials, materialId, 'material'), 'material')
  const materialExtensions =
    mat.extensions === undefined ? {} : object(mat.extensions, 'material extensions')
  for (const [name, value] of Object.entries(materialExtensions)) {
    if (!optionalMaterials.has(name)) fail(`Unsupported material extension ${name}`)
    const ext = object(value, `${name} extension`)
    const allowed =
      name === 'KHR_materials_specular'
        ? ['specularFactor', 'specularColorFactor', 'extras']
        : ['ior', 'extras']
    if (Object.keys(ext).some((k) => !allowed.includes(k)))
      fail(`Unsupported ${name} fields or textures`)
    if (
      ext.specularFactor !== undefined &&
      (!Number.isFinite(ext.specularFactor) || ext.specularFactor < 0 || ext.specularFactor > 1)
    )
      fail('Invalid specular factor')
    if (
      ext.specularColorFactor !== undefined &&
      (!Array.isArray(ext.specularColorFactor) ||
        ext.specularColorFactor.length !== 3 ||
        ext.specularColorFactor.some((x) => !Number.isFinite(x) || x < 0 || x > 1))
    )
      fail('Invalid specular color')
    if (ext.ior !== undefined && (!Number.isFinite(ext.ior) || ext.ior < 1))
      fail('Invalid index of refraction')
  }
  const pbr = object(mat.pbrMetallicRoughness, 'pbrMetallicRoughness')
  noExt(pbr, 'material')
  const baseColorFactor = pbr.baseColorFactor === undefined ? [1, 1, 1, 1] : pbr.baseColorFactor,
    metallicFactor = pbr.metallicFactor === undefined ? 1 : pbr.metallicFactor,
    roughnessFactor = pbr.roughnessFactor === undefined ? 1 : pbr.roughnessFactor
  if (
    !Array.isArray(baseColorFactor) ||
    baseColorFactor.length !== 4 ||
    baseColorFactor.some((x) => !Number.isFinite(x) || x < 0 || x > 1)
  )
    fail('Invalid base color factor')
  if (
    !Number.isFinite(metallicFactor) ||
    metallicFactor < 0 ||
    metallicFactor > 1 ||
    !Number.isFinite(roughnessFactor) ||
    roughnessFactor < 0 ||
    roughnessFactor > 1
  )
    fail('Invalid metallic or roughness factor')
  if (
    mat.emissiveTexture !== undefined ||
    (mat.emissiveFactor !== undefined &&
      (!Array.isArray(mat.emissiveFactor) ||
        mat.emissiveFactor.length !== 3 ||
        mat.emissiveFactor.some((x) => x !== 0)))
  )
    fail('Emissive materials are unsupported')
  if (mat.alphaMode !== undefined && mat.alphaMode !== 'OPAQUE')
    fail('Transparent materials are unsupported')
  const diffuse = textureURI(g, pbr.baseColorTexture, 'base color', root, true),
    arm =
      pbr.metallicRoughnessTexture !== undefined
        ? textureURI(g, pbr.metallicRoughnessTexture, 'metallic roughness', root, false)
        : undefined
  const sourceTriangles = triangles.length / 3
  let indices = new Uint32Array(triangles),
    pos = new Float32Array(positions)
  if (sourceTriangles > budget) {
    const attrs = new Float32Array((positions.length / 3) * 5)
    for (let i = 0; i < positions.length / 3; i++)
      attrs.set(
        [normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2], uvs[i * 2], uvs[i * 2 + 1]],
        i * 5,
      )
    if (!MeshoptSimplifier.supported) fail('Mesh simplifier is unavailable')
    ;[indices] = MeshoptSimplifier.simplifyWithAttributes(
      indices,
      pos,
      3,
      attrs,
      5,
      [0.5, 0.5, 0.5, 1, 1],
      null,
      budget * 3,
      0.02,
      ['LockBorder'],
    )
    if (indices.length / 3 > budget)
      fail(
        `Cannot meet triangle budget ${budget} while preserving seams and quality (remaining ${indices.length / 3})`,
      )
  }
  if (indices.length === 0 || indices.length % 3) fail('Simplifier produced invalid geometry')
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity],
    remap = new Int32Array(pos.length / 3).fill(-1),
    order = []
  for (const i of indices) {
    if (i >= remap.length) fail('Simplifier returned invalid index')
    if (remap[i] === -1) {
      remap[i] = order.length
      order.push(i)
      for (let j = 0; j < 3; j++) {
        min[j] = Math.min(min[j], pos[i * 3 + j])
        max[j] = Math.max(max[j], pos[i * 3 + j])
      }
    }
  }
  const size = max.map((x, i) => x - min[i])
  if (size.some((x) => !Number.isFinite(x) || x <= 1e-9)) fail('Degenerate mesh bounds')
  const output = path.resolve(`${stem}.mesh`),
    parent = fs.realpathSync(path.dirname(output))
  if (within(root, parent)) fail('Output cannot be inside the source directory')
  const dest = path.join(parent, path.basename(output))
  if (fs.existsSync(dest)) fail('Output already exists')
  const bytes = Buffer.allocUnsafe(16 + order.length * 32 + indices.length * 4)
  bytes.write('FMS1', 0, 'ascii')
  bytes.writeUInt32LE(order.length, 4)
  bytes.writeUInt32LE(indices.length, 8)
  bytes.writeUInt32LE(0, 12)
  let off = 16
  for (const i of order) {
    for (const v of [
      pos[i * 3] - (min[0] + max[0]) / 2,
      pos[i * 3 + 1] - min[1],
      pos[i * 3 + 2] - (min[2] + max[2]) / 2,
      normals[i * 3],
      normals[i * 3 + 1],
      normals[i * 3 + 2],
      uvs[i * 2],
      uvs[i * 2 + 1],
    ]) {
      bytes.writeFloatLE(v, off)
      off += 4
    }
  }
  for (const i of indices) {
    bytes.writeUInt32LE(remap[i], off)
    off += 4
  }
  fs.writeFileSync(dest, bytes, { flag: 'wx' })
  const specularExt = materialExtensions.KHR_materials_specular
  const specular = specularExt
    ? {
        specularFactor: specularExt.specularFactor ?? 1,
        specularColorFactor: specularExt.specularColorFactor ?? [1, 1, 1],
      }
    : undefined
  const ior =
    materialExtensions.KHR_materials_ior?.ior ??
    (materialExtensions.KHR_materials_ior ? 1.5 : undefined)
  console.log(
    JSON.stringify({
      size,
      vertices: order.length,
      triangles: indices.length / 3,
      sourceTriangles,
      diffuse,
      ...(arm ? { arm } : {}),
      baseColorFactor,
      metallicFactor,
      roughnessFactor,
      ...(specular ? { specular } : {}),
      ...(ior !== undefined ? { ior } : {}),
    }),
  )
}
try {
  await MeshoptSimplifier.ready
  main()
} catch (e) {
  console.error(`scan: ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
}
