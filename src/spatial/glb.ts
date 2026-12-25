/** Bounded, offline static glTF 2.0 binary importer with linear-space PBR materials. See docs/asset-import.md. */
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three'
import type { SceneScript } from './script'
import type { PbrMaterial, PbrTexture } from './pbr'

type Proxy = SceneScript['definition']['catalogue'][number]['parts'][number]
export type GlbPrimitive = {
  positions: Float32Array
  normals: Float32Array
  uvs?: Float32Array
  /** glTF TEXCOORD_1, bound as Three.js uv1. */
  uv2?: Float32Array
  indices: Uint32Array
  color: number
  material?: PbrMaterial
  geometryKey: string
}
export type GlbAsset = {
  digest: string
  parts: {
    key: string
    name: string
    nodeIndex: number
    source: { localMatrix: number[]; worldMatrix: number[] }
    proxy: Proxy
    primitives: GlbPrimitive[]
  }[]
  source: {
    version: string
    generator?: string
    bounds: { min: number[]; max: number[] }
    translation: number[]
  }
  diagnostics: string[]
}
export type GlbImportOptions = { identities?: Record<number, string>; identityMode?: 'file-only' }
const MAX_BYTES = 16 * 1024 * 1024,
  MAX_NODES = 512,
  MAX_VERTICES = 500_000,
  MAX_INDICES = 1_500_000,
  MAX_IMAGES = 16,
  MAX_IMAGE_BYTES = 4 * 1024 * 1024
const VALID_ROLES = new Set([
  'seat',
  'back',
  'pillow',
  'bolster',
  'headrest',
  'base',
  'arm',
  'frame',
  'leg',
  'module',
  'platform',
])
function fail(message: string): never {
  throw new Error(`GLB: ${message}`)
}
function integer(v: unknown, label: string, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > max) fail(`invalid ${label}`)
  return v
}
function array(v: unknown, label: string): any[] {
  if (!Array.isArray(v)) fail(`invalid ${label}`)
  return v
}
function vec(v: unknown, fallback: number[], n: number, label: string): number[] {
  if (v === undefined) return fallback
  const a = array(v, label)
  if (a.length !== n || a.some((x) => typeof x !== 'number' || !Number.isFinite(x)))
    fail(`invalid ${label}`)
  return a
}
export async function importGlb(bytes: Uint8Array, options: GlbImportOptions = {}): Promise<GlbAsset> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 28 || bytes.byteLength > MAX_BYTES)
    fail('invalid file size')
  if (options.identityMode !== undefined && options.identityMode !== 'file-only')
    fail('invalid identity mode')
  if (options.identityMode && options.identities !== undefined)
    fail('identity mode cannot be combined with mappings')
  // Own a single immutable byte snapshot before the asynchronous digest.
  const owned = new Uint8Array(bytes)
  bytes = owned
  const hash = await globalThis.crypto.subtle.digest('SHA-256', owned.buffer)
  const digest = Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('')
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (
    dv.getUint32(0, true) !== 0x46546c67 ||
    dv.getUint32(4, true) !== 2 ||
    dv.getUint32(8, true) !== bytes.length
  )
    fail('invalid header')
  let cursor = 12,
    jsonBytes: Uint8Array | undefined,
    bin: Uint8Array | undefined,
    chunk = 0
  while (cursor < bytes.length) {
    if (cursor + 8 > bytes.length) fail('truncated chunk header')
    const length = dv.getUint32(cursor, true),
      type = dv.getUint32(cursor + 4, true)
    cursor += 8
    if (length % 4 || cursor + length > bytes.length) fail('invalid chunk length')
    if (chunk === 0 && type === 0x4e4f534a) jsonBytes = bytes.subarray(cursor, cursor + length)
    else if (chunk === 1 && type === 0x004e4942) bin = bytes.subarray(cursor, cursor + length)
    else fail('unsupported or duplicate chunk')
    cursor += length
    chunk++
  }
  if (!jsonBytes || !bin || chunk !== 2) fail('JSON and BIN chunks required')
  let doc: any
  try {
    doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(jsonBytes))
  } catch {
    fail('invalid JSON')
  }
  if (!doc || doc.asset?.version !== '2.0' || (doc.asset.minVersion && doc.asset.minVersion !== '2.0'))
    fail('unsupported asset version')
  if (
    doc.extensionsRequired?.length ||
    doc.extensionsUsed?.length ||
    doc.animations?.length ||
    doc.skins?.length
  )
    fail('unsupported extensions, animation or skin')
  const buffers = array(doc.buffers, 'buffers')
  if (buffers.length !== 1 || buffers[0]?.uri !== undefined)
    fail('external or multiple buffers unsupported')
  const declared = integer(buffers[0].byteLength, 'buffer length', MAX_BYTES)
  if (declared > bin.length || bin.length - declared > 3) fail('invalid BIN length')
  const views = array(doc.bufferViews, 'bufferViews'),
    accessors = array(doc.accessors, 'accessors'),
    meshes = array(doc.meshes, 'meshes'),
    nodes = array(doc.nodes, 'nodes'),
    scenes = array(doc.scenes, 'scenes')
  if (
    nodes.length > MAX_NODES ||
    meshes.length > MAX_NODES ||
    views.length > 4096 ||
    accessors.length > 4096
  )
    fail('resource limit')
  const scene = scenes[integer(doc.scene ?? 0, 'scene index', scenes.length - 1)]
  if (!scene) fail('missing scene')
  const rawImages = doc.images === undefined ? [] : array(doc.images, 'images')
  const rawTextures = doc.textures === undefined ? [] : array(doc.textures, 'textures')
  if (rawImages.length > MAX_IMAGES || rawTextures.length > MAX_IMAGES * 2)
    fail('texture resource limit')
  const imageCache = new Map<string, PbrTexture>()
  function readTexture(
    texInfo: unknown,
    colorSpace: 'srgb' | 'linear',
    texCoord = 0,
  ): PbrTexture | undefined {
    if (texInfo === undefined) return undefined
    if (!texInfo || typeof texInfo !== 'object') fail('invalid texture info')
    const info = texInfo as Record<string, unknown>
    if (info.texCoord !== undefined && info.texCoord !== texCoord) fail('unsupported texCoord')
    if (info.extensions) fail('unsupported texture extension')
    const texIndex = integer(info.index, 'texture index', rawTextures.length - 1)
    const tex = rawTextures[texIndex]
    if (!tex || typeof tex !== 'object' || tex.extensions) fail('invalid texture')
    const imgIndex = integer(tex.source, 'image index', rawImages.length - 1)
    const cacheKey = `${digest}:img:${imgIndex}:${colorSpace}`
    const cached = imageCache.get(cacheKey)
    if (cached) return cached
    const img = rawImages[imgIndex]
    if (!img || typeof img !== 'object' || img.uri !== undefined || img.extensions)
      fail('external or invalid image')
    if (img.mimeType !== 'image/png' && img.mimeType !== 'image/jpeg')
      fail('unsupported image mimeType')
    const viewIndex = integer(img.bufferView, 'image bufferView', views.length - 1)
    const view = views[viewIndex]
    if (!view || view.buffer !== 0) fail('invalid image bufferView')
    const base = integer(view.byteOffset ?? 0, 'image offset', declared)
    const length = integer(view.byteLength, 'image length', MAX_IMAGE_BYTES)
    if (length < 16 || base + length > declared) fail('image outside bufferView')
    const bytes = new Uint8Array(bin!.subarray(base, base + length))
    const built: PbrTexture = { mimeType: img.mimeType, bytes, colorSpace, key: cacheKey }
    imageCache.set(cacheKey, built)
    return built
  }
  let vertices = 0,
    indicesTotal = 0
  const decoded = new Map<
    string,
    {
      positions: Float32Array
      normals: Float32Array
      uvs?: Float32Array
      uv2?: Float32Array
      indices: Uint32Array
      color: number
      material: PbrMaterial
    }
  >()
  function readAccessor(index: unknown, type: string, components: number, allowed: number[]): number[] {
    const a = accessors[integer(index, 'accessor index', accessors.length - 1)]
    if (
      !a ||
      a.type !== type ||
      a.sparse !== undefined ||
      a.normalized === true ||
      !allowed.includes(a.componentType)
    )
      fail('unsupported accessor')
    const count = integer(a.count, 'accessor count', MAX_INDICES)
    const view = views[integer(a.bufferView, 'bufferView index', views.length - 1)]
    if (!view || view.buffer !== 0) fail('invalid bufferView')
    const size =
      a.componentType === 5126 || a.componentType === 5125 ? 4 : a.componentType === 5123 ? 2 : 1
    const base = integer(view.byteOffset ?? 0, 'view offset', declared),
      length = integer(view.byteLength, 'view length', declared)
    const offset = integer(a.byteOffset ?? 0, 'accessor offset', length),
      stride = integer(view.byteStride ?? size * components, 'stride', 252)
    if (
      stride < size * components ||
      stride % size ||
      (base + offset) % size ||
      base + length > declared ||
      (count && offset + (count - 1) * stride + size * components > length)
    )
      fail('accessor outside bufferView')
    const data = new DataView(bin!.buffer, bin!.byteOffset, declared),
      out: number[] = []
    for (let i = 0; i < count; i++)
      for (let j = 0; j < components; j++) {
        const p = base + offset + i * stride + j * size
        const x =
          a.componentType === 5126
            ? data.getFloat32(p, true)
            : size === 4
              ? data.getUint32(p, true)
              : size === 2
                ? data.getUint16(p, true)
                : data.getUint8(p)
        if (!Number.isFinite(x)) fail('non-finite accessor value')
        out.push(x)
      }
    return out
  }
  function decode(meshIndex: number, pi: number, p: any) {
    const key = `${meshIndex}:${pi}`,
      existing = decoded.get(key)
    if (existing) return existing
    if (
      !p ||
      (p.mode !== undefined && p.mode !== 4) ||
      p.targets?.length ||
      !p.attributes ||
      Object.keys(p.attributes).some(
        (k) => k !== 'POSITION' && k !== 'NORMAL' && k !== 'TEXCOORD_0' && k !== 'TEXCOORD_1',
      )
    )
      fail('unsupported primitive')
    const pos = readAccessor(p.attributes.POSITION, 'VEC3', 3, [5126]),
      norm = readAccessor(p.attributes.NORMAL, 'VEC3', 3, [5126])
    if (!pos.length || pos.length !== norm.length) fail('position/normal mismatch')
    const uv =
      p.attributes.TEXCOORD_0 === undefined
        ? undefined
        : readAccessor(p.attributes.TEXCOORD_0, 'VEC2', 2, [5126])
    if (uv && uv.length / 2 !== pos.length / 3) fail('uv count mismatch')
    const uv2 =
      p.attributes.TEXCOORD_1 === undefined
        ? undefined
        : readAccessor(p.attributes.TEXCOORD_1, 'VEC2', 2, [5126])
    if (uv2 && uv2.length / 2 !== pos.length / 3) fail('uv2 count mismatch')
    vertices += pos.length / 3
    const ix =
      p.indices === undefined
        ? Array.from({ length: pos.length / 3 }, (_, i) => i)
        : readAccessor(p.indices, 'SCALAR', 1, [5121, 5123, 5125])
    indicesTotal += ix.length
    if (vertices > MAX_VERTICES || indicesTotal > MAX_INDICES) fail('geometry resource limit')
    if (!ix.length || ix.length % 3 || ix.some((i) => i >= pos.length / 3))
      fail('invalid triangle indices')
    const material =
      p.material === undefined
        ? {}
        : array(doc.materials, 'materials')[
            integer(p.material, 'material index', doc.materials.length - 1)
          ]
    if (
      !material ||
      material.extensions ||
      material.occlusionTexture ||
      material.emissiveTexture ||
      (material.alphaMode && material.alphaMode !== 'OPAQUE')
    )
      fail('unsupported material')
    const pbrRaw = material.pbrMetallicRoughness ?? {}
    const c = vec(pbrRaw.baseColorFactor, [1, 1, 1, 1], 4, 'base color') as [
      number,
      number,
      number,
      number,
    ]
    if (c.some((x) => x < 0 || x > 1) || c[3] !== 1) fail('unsupported base color')
    const metallicFactor = pbrRaw.metallicFactor === undefined ? 0 : Number(pbrRaw.metallicFactor)
    const roughnessFactor = pbrRaw.roughnessFactor === undefined ? 0.8 : Number(pbrRaw.roughnessFactor)
    const normalScale =
      material.normalTexture?.scale === undefined ? 1 : Number(material.normalTexture.scale)
    if (
      !Number.isFinite(metallicFactor) ||
      metallicFactor < 0 ||
      metallicFactor > 1 ||
      !Number.isFinite(roughnessFactor) ||
      roughnessFactor < 0 ||
      roughnessFactor > 1 ||
      !Number.isFinite(normalScale) ||
      normalScale < 0 ||
      normalScale > 4
    )
      fail('invalid PBR scalar factor')
    const baseColorTexture = readTexture(pbrRaw.baseColorTexture, 'srgb')
    const metallicRoughnessTexture = readTexture(pbrRaw.metallicRoughnessTexture, 'linear')
    const normalTexture = readTexture(material.normalTexture, 'linear')
    // Forma's opt-in baked illumination contract: material.extras.formaLightMap
    // is { index: texture index, texCoord?: 1, intensity?: nonnegative number }.
    // It always samples TEXCOORD_1, even when texCoord is omitted.
    const lightMapInfo = material.extras?.formaLightMap
    let lightMapTexture: PbrTexture | undefined, lightMapIntensity: number | undefined
    if (lightMapInfo !== undefined) {
      if (!lightMapInfo || typeof lightMapInfo !== 'object' || Array.isArray(lightMapInfo))
        fail('invalid lightMap info')
      if (Object.keys(lightMapInfo).some((k) => !['index', 'texCoord', 'intensity'].includes(k)))
        fail('invalid lightMap info')
      lightMapIntensity = lightMapInfo.intensity === undefined ? 1 : lightMapInfo.intensity
      if (
        typeof lightMapIntensity !== 'number' ||
        !Number.isFinite(lightMapIntensity) ||
        lightMapIntensity < 0
      )
        fail('invalid lightMap intensity')
      lightMapTexture = readTexture(lightMapInfo, 'linear', 1)
      if (!uv2) fail('lightMap requires TEXCOORD_1')
    }
    if ((baseColorTexture || metallicRoughnessTexture || normalTexture) && !uv)
      fail('textured primitive requires TEXCOORD_0')
    const color =
      (Math.round(c[0] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(c[2] * 255)
    const pbrMaterial: PbrMaterial = {
      baseColorFactor: c,
      metallicFactor,
      roughnessFactor,
      normalScale,
      ...(baseColorTexture ? { baseColorTexture } : {}),
      ...(normalTexture ? { normalTexture } : {}),
      ...(metallicRoughnessTexture ? { metallicRoughnessTexture } : {}),
      ...(lightMapTexture ? { lightMapTexture, lightMapIntensity } : {}),
    }
    const result = {
      positions: new Float32Array(pos),
      normals: new Float32Array(norm),
      ...(uv ? { uvs: new Float32Array(uv) } : {}),
      ...(uv2 ? { uv2: new Float32Array(uv2) } : {}),
      indices: new Uint32Array(ix),
      color,
      material: pbrMaterial,
    }
    decoded.set(key, result)
    return result
  }
  const parts: GlbAsset['parts'] = [],
    seen = new Set<number>(),
    keys = new Set<string>(),
    usedMappings = new Set<string>()
  const globalMin = new Vector3(Infinity, Infinity, Infinity),
    globalMax = new Vector3(-Infinity, -Infinity, -Infinity)
  let totalBaked = 0,
    totalBakedIndices = 0
  function visit(index: number, parent: Matrix4, depth: number) {
    if (depth > 128 || seen.has(index)) fail('cycle or repeated node')
    seen.add(index)
    const n = nodes[index]
    if (!n || typeof n !== 'object' || n.skin !== undefined || n.weights !== undefined || n.extensions)
      fail('invalid or unsupported node')
    if (
      n.matrix !== undefined &&
      (n.translation !== undefined || n.rotation !== undefined || n.scale !== undefined)
    )
      fail('matrix and TRS cannot coexist')
    let local: Matrix4
    if (n.matrix !== undefined) {
      const m = vec(n.matrix, [], 16, 'matrix')
      if (m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1) fail('non-affine matrix')
      local = new Matrix4().fromArray(m)
    } else {
      const t = vec(n.translation, [0, 0, 0], 3, 'translation'),
        r = vec(n.rotation, [0, 0, 0, 1], 4, 'rotation'),
        s = vec(n.scale, [1, 1, 1], 3, 'scale')
      const q = new Quaternion(r[0], r[1], r[2], r[3])
      if (Math.abs(q.length() - 1) > 1e-4) fail('invalid rotation quaternion')
      local = new Matrix4().compose(
        new Vector3(...(t as [number, number, number])),
        q,
        new Vector3(...(s as [number, number, number])),
      )
    }
    const world = parent.clone().multiply(local),
      det = world.determinant()
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) fail('singular transform')
    if (n.mesh !== undefined) {
      const meshIndex = integer(n.mesh, 'mesh index', meshes.length - 1),
        mesh = meshes[meshIndex]
      if (!mesh || mesh.weights || mesh.extensions) fail('unsupported mesh')
      const mapped = options.identities?.[index],
        extra = n.extras?.formaId
      if (mapped !== undefined) usedMappings.add(String(index))
      if (mapped !== undefined && extra !== undefined && mapped !== extra)
        fail('conflicting identity mapping')
      const key =
        options.identityMode === 'file-only' ? `file:${digest}:node:${index}` : (mapped ?? extra)
      if (typeof key !== 'string' || !key.trim() || key.length > 256 || keys.has(key))
        fail('missing or duplicate part identity')
      keys.add(key)
      const role = n.extras?.formaRole ?? (options.identityMode === 'file-only' ? 'frame' : undefined)
      if (!VALID_ROLES.has(role)) fail('missing or invalid part role')
      const name = n.name === undefined ? key : n.name
      if (typeof name !== 'string' || !name.length || name.length > 500) fail('invalid part name')
      const primitives: GlbPrimitive[] = [],
        min = new Vector3(Infinity, Infinity, Infinity),
        max = new Vector3(-Infinity, -Infinity, -Infinity),
        normalMatrix = new Matrix3().getNormalMatrix(world)
      for (const [pi, primitive] of array(mesh.primitives, 'primitives').entries()) {
        if (pi >= 64) fail('primitive resource limit')
        const source = decode(meshIndex, pi, primitive)
        totalBaked += source.positions.length / 3
        totalBakedIndices += source.indices.length
        if (totalBaked > MAX_VERTICES || totalBakedIndices > MAX_INDICES)
          fail('instance resource limit')
        const positions = new Float32Array(source.positions.length),
          normals = new Float32Array(source.normals.length),
          indices = source.indices.slice()
        for (let i = 0; i < positions.length; i += 3) {
          const v = new Vector3(
            source.positions[i],
            source.positions[i + 1],
            source.positions[i + 2],
          ).applyMatrix4(world)
          const normal = new Vector3(
            source.normals[i],
            source.normals[i + 1],
            source.normals[i + 2],
          ).applyMatrix3(normalMatrix)
          if (
            ![v.x, v.y, v.z, normal.x, normal.y, normal.z].every(Number.isFinite) ||
            normal.lengthSq() < 1e-16 ||
            Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) > 1e6
          )
            fail('invalid transformed geometry')
          normal.normalize()
          positions.set([v.x, v.y, v.z], i)
          normals.set([normal.x, normal.y, normal.z], i)
          min.min(v)
          max.max(v)
        }
        if (det < 0)
          for (let i = 0; i < indices.length; i += 3)
            [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]]
        primitives.push({
          positions,
          normals,
          ...(source.uvs ? { uvs: source.uvs.slice() } : {}),
          ...(source.uv2 ? { uv2: source.uv2.slice() } : {}),
          indices,
          color: source.color,
          material: source.material,
          geometryKey: `${meshIndex}:${pi}`,
        })
      }
      if (!primitives.length) fail('empty mesh')
      const size = max.clone().sub(min)
      if ([size.x, size.y, size.z].some((x) => !Number.isFinite(x) || x < 0.002 || x > 24))
        fail('part bounds outside Workspace limits')
      const center = min.clone().add(max).multiplyScalar(0.5)
      parts.push({
        key,
        name,
        nodeIndex: index,
        source: { localMatrix: local.toArray(), worldMatrix: world.toArray() },
        proxy: {
          x: center.x,
          y: center.y,
          z: center.z,
          w: Math.min(24, size.x + 0.000002),
          h: Math.min(24, size.y + 0.000002),
          d: Math.min(24, size.z + 0.000002),
          role,
          color: primitives[0].color,
        },
        primitives,
      })
      if (parts.length > 220) fail('part resource limit')
      globalMin.min(min)
      globalMax.max(max)
    }
    for (const child of n.children === undefined ? [] : array(n.children, 'children'))
      visit(integer(child, 'child index', nodes.length - 1), world, depth + 1)
  }
  for (const root of array(scene.nodes, 'scene nodes'))
    visit(integer(root, 'root index', nodes.length - 1), new Matrix4(), 0)
  if (!parts.length) fail('empty scene')
  for (const k of Object.keys(options.identities ?? {}))
    if (!usedMappings.has(k)) fail('unmatched identity mapping')
  const extent = globalMax.clone().sub(globalMin)
  if ([extent.x, extent.y, extent.z].some((x) => x > 24)) fail('asset bounds outside Workspace limits')
  const shift = new Vector3(
    -(globalMin.x + globalMax.x) / 2,
    -globalMin.y,
    -(globalMin.z + globalMax.z) / 2,
  )
  for (const part of parts) {
    part.proxy.x += shift.x
    part.proxy.y += shift.y
    part.proxy.z += shift.z
    for (const p of part.primitives)
      for (let i = 0; i < p.positions.length; i += 3) {
        p.positions[i] += shift.x
        p.positions[i + 1] += shift.y
        p.positions[i + 2] += shift.z
      }
  }
  return {
    digest,
    parts,
    source: {
      version: doc.asset.version,
      generator: doc.asset.generator,
      bounds: { min: globalMin.toArray(), max: globalMax.toArray() },
      translation: shift.toArray(),
    },
    diagnostics: [],
  }
}
