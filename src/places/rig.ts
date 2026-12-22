import { Matrix4, Quaternion, Vector3 } from 'three'

export type RigPose = { wave?: number; turn?: number; talk?: number; step?: number }
/** pose reuses its output array: copy it if it must outlive the next call. */
export type Rig = { indices: Uint32Array; texture: Uint8Array; pose(options?: RigPose): Float32Array }

type Json = Record<string, any>
type Track = {
  node: number
  path: 'translation' | 'rotation' | 'scale'
  times: Float32Array
  values: Float32Array
  width: number
  interpolation: string
}
const fail = (message: string): never => {
  throw new Error(`Invalid GLB rig: ${message}`)
}
const integer = (n: unknown, max: number, what: string): number => {
  if (!Number.isSafeInteger(n) || (n as number) < 0 || (n as number) > max) return fail(what)
  return n as number
}
const list = (v: unknown, max: number, what: string): any[] => {
  if (!Array.isArray(v) || v.length > max) return fail(what)
  return v
}
const vec = (v: unknown, n: number, defaultValue: number[], what: string): number[] => {
  if (v === undefined) return defaultValue.slice()
  if (
    !Array.isArray(v) ||
    v.length !== n ||
    v.some((x) => typeof x !== 'number' || !Number.isFinite(x))
  )
    return fail(what)
  return v.slice()
}

/** Embedded, uncompressed glTF 2.0 triangle meshes with one skin and one JPEG. */
export function readRig(buffer: ArrayBuffer): Rig {
  if (
    !(buffer instanceof ArrayBuffer) ||
    buffer.byteLength < 28 ||
    buffer.byteLength > 64 * 1024 * 1024
  )
    return fail('file size')
  const dv = new DataView(buffer)
  if (
    dv.getUint32(0, true) !== 0x46546c67 ||
    dv.getUint32(4, true) !== 2 ||
    dv.getUint32(8, true) !== buffer.byteLength
  )
    return fail('header')
  const jsonLength = dv.getUint32(12, true)
  if (
    jsonLength > 4 * 1024 * 1024 ||
    jsonLength % 4 ||
    20 + jsonLength + 8 > buffer.byteLength ||
    dv.getUint32(16, true) !== 0x4e4f534a
  )
    return fail('JSON chunk')
  let doc: Json
  try {
    doc = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(buffer, 20, jsonLength)),
    )
  } catch {
    return fail('JSON')
  }
  const chunk = 20 + jsonLength,
    binLength = dv.getUint32(chunk, true),
    binStart = chunk + 8
  if (
    dv.getUint32(chunk + 4, true) !== 0x004e4942 ||
    binLength % 4 ||
    binStart + binLength !== buffer.byteLength
  )
    return fail('BIN chunk')
  if (doc?.asset?.version !== '2.0' || (doc.extensionsRequired?.length ?? 0) > 0)
    return fail('version or required extensions')
  const buffers = list(doc.buffers, 1, 'buffers')
  if (
    buffers.length !== 1 ||
    buffers[0]?.uri !== undefined ||
    integer(buffers[0]?.byteLength, binLength, 'buffer length') > binLength
  )
    return fail('external buffer')
  const declared = buffers[0].byteLength
  for (const img of list(doc.images ?? [], 64, 'images'))
    if (img.uri !== undefined) return fail('external image')
  const views = list(doc.bufferViews, 4096, 'buffer views'),
    accessors = list(doc.accessors, 4096, 'accessors')
  const view = (i: number) => {
    const v = views[integer(i, views.length - 1, 'buffer view')]
    if (!v || v.buffer !== 0 || v.extensions) return fail('buffer view')
    const start = integer(v.byteOffset ?? 0, declared, 'view offset'),
      length = integer(v.byteLength, declared, 'view length')
    if (start + length > declared) return fail('view range')
    return { start, length, stride: v.byteStride }
  }
  const components: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
  const sizes: Record<number, number> = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }
  const accessor = (id: number, type: string, allowed: number[], limit: number) => {
    const a = accessors[integer(id, accessors.length - 1, 'accessor index')]
    if (
      !a ||
      a.type !== type ||
      !allowed.includes(a.componentType) ||
      a.sparse ||
      a.bufferView === undefined
    )
      return fail('unsupported accessor')
    const count = integer(a.count, limit, 'accessor count'),
      width = components[type]!,
      size = sizes[a.componentType]!,
      v = view(a.bufferView)
    const offset = integer(a.byteOffset ?? 0, v.length, 'accessor offset'),
      stride = v.stride === undefined ? size * width : integer(v.stride, 252, 'stride')
    if (
      stride < size * width ||
      stride % size ||
      offset % size ||
      (v.start + offset) % size ||
      offset + (count ? (count - 1) * stride + size * width : 0) > v.length
    )
      return fail('accessor range')
    if (a.normalized !== undefined && typeof a.normalized !== 'boolean') return fail('normalized flag')
    const out = new Float32Array(count * width)
    for (let i = 0; i < count; i++)
      for (let k = 0; k < width; k++) {
        const pos = binStart + v.start + offset + i * stride + k * size
        let x =
          a.componentType === 5126
            ? dv.getFloat32(pos, true)
            : a.componentType === 5125
              ? dv.getUint32(pos, true)
              : a.componentType === 5123
                ? dv.getUint16(pos, true)
                : dv.getUint8(pos)
        if (!Number.isFinite(x) || Math.abs(x) > 1000000) return fail('non-finite or extreme accessor')
        if (a.normalized && a.componentType !== 5126)
          x /= a.componentType === 5121 ? 255 : a.componentType === 5123 ? 65535 : 4294967295
        out[i * width + k] = x
      }
    return { data: out, count, component: a.componentType, normalized: !!a.normalized }
  }
  const nodes = list(doc.nodes, 256, 'nodes'),
    meshes = list(doc.meshes, 1, 'meshes'),
    skins = list(doc.skins, 1, 'skins')
  if (meshes.length !== 1 || skins.length !== 1) return fail('one mesh and skin required')
  const primitives = list(meshes[0]?.primitives, 1, 'primitives')
  if (
    primitives.length !== 1 ||
    ![undefined, 4].includes(primitives[0].mode) ||
    primitives[0].targets ||
    primitives[0].extensions
  )
    return fail('triangle primitive')
  const primitive = primitives[0],
    attrs = primitive.attributes
  if (!attrs || typeof attrs !== 'object') return fail('attributes')
  const positions = accessor(attrs.POSITION, 'VEC3', [5126], 300000),
    normals = accessor(attrs.NORMAL, 'VEC3', [5126], 300000)
  const uvs = accessor(attrs.TEXCOORD_0, 'VEC2', [5126, 5121, 5123], 300000)
  const joints = accessor(attrs.JOINTS_0, 'VEC4', [5121, 5123], 300000),
    weights = accessor(attrs.WEIGHTS_0, 'VEC4', [5126, 5121, 5123], 300000)
  if (
    !positions.count ||
    [normals, uvs, joints, weights].some((a) => a.count !== positions.count) ||
    joints.normalized ||
    ([5121, 5123].includes(weights.component) && !weights.normalized) ||
    ([5121, 5123].includes(uvs.component) && !uvs.normalized)
  )
    return fail('attribute format or counts')
  const index = accessor(primitive.indices, 'SCALAR', [5121, 5123, 5125], 1800000)
  if (index.normalized || index.count % 3 || !index.count) return fail('indices')
  const indices = new Uint32Array(index.count)
  for (let i = 0; i < index.count; i++) {
    const x = index.data[i]!
    if (x >= positions.count) return fail('index out of range')
    indices[i] = x
  }
  const skin = skins[0],
    jointNodes = list(skin.joints, 128, 'joints')
  if (!jointNodes.length || new Set(jointNodes).size !== jointNodes.length) return fail('joints')
  jointNodes.forEach((i) => integer(i, nodes.length - 1, 'joint node'))
  const inverse = accessor(skin.inverseBindMatrices, 'MAT4', [5126], 128)
  if (inverse.count !== jointNodes.length) return fail('inverse bind count')
  const inverseMatrices = jointNodes.map((_: number, i: number) =>
    new Matrix4().fromArray(inverse.data, i * 16),
  )
  for (let i = 0; i < positions.count; i++) {
    let sum = 0
    for (let k = 0; k < 4; k++) {
      const j = joints.data[i * 4 + k]!,
        w = weights.data[i * 4 + k]!
      if (j >= jointNodes.length || !Number.isInteger(j) || w < 0 || w > 1)
        return fail('skin influence')
      sum += w
    }
    if (sum < 1e-8 || Math.abs(sum - 1) > 0.04) return fail('skin weights')
    for (let k = 0; k < 4; k++) weights.data[i * 4 + k]! /= sum
  }
  const materials = list(doc.materials, 64, 'materials'),
    textures = list(doc.textures, 64, 'textures'),
    images = list(doc.images, 64, 'images')
  const mat = materials[integer(primitive.material, materials.length - 1, 'material')]
  const textureInfo = mat?.pbrMetallicRoughness?.baseColorTexture
  if (
    !textureInfo ||
    (textureInfo.texCoord !== undefined && textureInfo.texCoord !== 0) ||
    textureInfo.extensions
  )
    return fail('base color texture')
  const tex = textures[integer(textureInfo.index, textures.length - 1, 'texture')],
    img = images[integer(tex?.source, images.length - 1, 'image')]
  if (img?.mimeType !== 'image/jpeg' || img.bufferView === undefined)
    return fail('embedded JPEG required')
  const iv = view(img.bufferView)
  if (iv.length < 4 || iv.length > 16 * 1024 * 1024) return fail('image size')
  const texture = new Uint8Array(buffer.slice(binStart + iv.start, binStart + iv.start + iv.length))
  if (
    texture[0] !== 0xff ||
    texture[1] !== 0xd8 ||
    texture[texture.length - 2] !== 0xff ||
    texture[texture.length - 1] !== 0xd9
  )
    return fail('JPEG signature')
  const parent = new Int32Array(nodes.length).fill(-1)
  const translation: Vector3[] = [],
    rotations: Quaternion[] = [],
    scales: Vector3[] = [],
    local: Matrix4[] = [],
    world: Matrix4[] = []
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    if (!n || n.matrix || n.extensions) return fail('node transform')
    translation.push(new Vector3().fromArray(vec(n.translation, 3, [0, 0, 0], 'translation')))
    const q = new Quaternion().fromArray(vec(n.rotation, 4, [0, 0, 0, 1], 'rotation'))
    if (q.lengthSq() < 0.000001) return fail('rotation')
    rotations.push(q.normalize())
    const s = new Vector3().fromArray(vec(n.scale, 3, [1, 1, 1], 'scale'))
    if (Math.min(Math.abs(s.x), Math.abs(s.y), Math.abs(s.z)) < 1e-8) return fail('scale')
    scales.push(s)
    local.push(new Matrix4())
    world.push(new Matrix4())
    for (const child of list(n.children ?? [], nodes.length, 'children')) {
      integer(child, nodes.length - 1, 'child')
      if (parent[child] !== -1) return fail('multiple parents')
      parent[child] = i
    }
  }
  const order: number[] = [],
    visited = new Uint8Array(nodes.length)
  const visit = (i: number) => {
    if (visited[i] === 1) return fail('node cycle')
    if (visited[i] === 2) return
    visited[i] = 1
    if (parent[i] !== -1) visit(parent[i]!)
    visited[i] = 2
    order.push(i)
  }
  nodes.forEach((_, i) => visit(i))
  const meshNodes = nodes.map((n, i) => (n.mesh === 0 && n.skin === 0 ? i : -1)).filter((i) => i >= 0)
  if (meshNodes.length !== 1) return fail('skinned mesh node')
  const head = nodes.findIndex((n) => n.name === 'Head'),
    arm = nodes.findIndex((n) => n.name === 'LeftArm'),
    forearm = nodes.findIndex((n) => n.name === 'LeftForeArm')
  if (head < 0 || arm < 0 || forearm < 0) return fail('named humanoid joints required')
  const animation = list(doc.animations ?? [], 32, 'animations').find(
    (a) => typeof a.name === 'string' && a.name.toLowerCase() === 'walk',
  )
  if (!animation) return fail('walk animation required')
  const samplers = list(animation.samplers, 512, 'samplers'),
    channels = list(animation.channels, 512, 'channels'),
    tracks: Track[] = []
  const targets = new Set<string>()
  for (const channel of channels) {
    const node = integer(channel?.target?.node, nodes.length - 1, 'animation target'),
      path = channel?.target?.path
    if (path !== 'translation' && path !== 'rotation' && path !== 'scale') return fail('animation path')
    if (targets.has(`${node}:${path}`)) return fail('duplicate animation channel')
    targets.add(`${node}:${path}`)
    const sampler = samplers[integer(channel.sampler, samplers.length - 1, 'sampler')],
      interpolation = sampler.interpolation ?? 'LINEAR'
    if (interpolation !== 'LINEAR' && interpolation !== 'STEP') return fail('interpolation')
    const times = accessor(sampler.input, 'SCALAR', [5126], 10000),
      width = path === 'rotation' ? 4 : 3
    const values = accessor(sampler.output, width === 4 ? 'VEC4' : 'VEC3', [5126], 10000)
    if (!times.count || times.count !== values.count) return fail('animation key count')
    for (let i = 0; i < times.count; i++)
      if (times.data[i]! < 0 || (i > 0 && times.data[i]! <= times.data[i - 1]!))
        return fail('animation time')
    if (path === 'rotation')
      for (let i = 0; i < values.count; i++)
        if (Math.hypot(...values.data.subarray(i * 4, i * 4 + 4)) < 1e-6)
          return fail('animation rotation')
    tracks.push({ node, path, times: times.data, values: values.data, width, interpolation })
  }
  const duration = Math.max(...tracks.map((t) => t.times[t.times.length - 1]!))
  if (!Number.isFinite(duration) || duration <= 0) return fail('animation duration')
  const activeT = translation.map((v) => v.clone()),
    activeQ = rotations.map((q) => q.clone()),
    activeS = scales.map((v) => v.clone())
  const boneMatrices = jointNodes.map(() => new Matrix4()),
    out = new Float32Array(positions.count * 8)
  const tempQ = new Quaternion(),
    q1 = new Quaternion(),
    q2 = new Quaternion(),
    parentQ = new Quaternion(),
    axis = new Vector3(),
    unitScale = new Vector3()
  const tmpPos = new Vector3()
  let scale = 1,
    offsetX = 0,
    offsetY = 0,
    offsetZ = 0
  const sample = (t: Track, time: number) => {
    let i = 0
    while (i + 1 < t.times.length && t.times[i + 1]! <= time) i++
    const next = Math.min(i + 1, t.times.length - 1),
      span = t.times[next]! - t.times[i]!
    const f =
      t.interpolation === 'STEP' || !span ? 0 : Math.max(0, Math.min(1, (time - t.times[i]!) / span))
    // Imported walk clips do not necessarily repeat the first key at the end.
    // Ease the last tenth of the cycle back to the first key to avoid a visible snap.
    const seam = Math.max(0, Math.min(1, (time / duration - 0.9) * 10))
    if (t.path === 'rotation') {
      q1.fromArray(t.values, i * 4).normalize()
      q2.fromArray(t.values, next * 4).normalize()
      activeQ[t.node]!.copy(q1).slerp(q2, f)
      if (seam) activeQ[t.node]!.slerp(q1.fromArray(t.values, 0).normalize(), seam)
    } else {
      const target = t.path === 'translation' ? activeT[t.node]! : activeS[t.node]!
      target.set(
        t.values[i * 3]! + (t.values[next * 3]! - t.values[i * 3]!) * f,
        t.values[i * 3 + 1]! + (t.values[next * 3 + 1]! - t.values[i * 3 + 1]!) * f,
        t.values[i * 3 + 2]! + (t.values[next * 3 + 2]! - t.values[i * 3 + 2]!) * f,
      )
      if (seam) target.lerp(tmpPos.fromArray(t.values, 0), seam)
    }
  }
  const render = (options: RigPose = {}) => {
    const clamp = (x: number | undefined, lo: number, hi: number) =>
      typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : 0
    const waving = clamp(options.wave, 0, 1),
      turning = clamp(options.turn, -1, 1),
      talking = clamp(options.talk, 0, 1)
    const walking = typeof options.step === 'number' && Number.isFinite(options.step)
    const phase = walking ? (((options.step! / (2 * Math.PI)) % 1) + 1) % 1 : 0,
      time = phase * duration
    for (let i = 0; i < nodes.length; i++) {
      activeT[i]!.copy(translation[i]!)
      activeQ[i]!.copy(rotations[i]!)
      activeS[i]!.copy(scales[i]!)
    }
    for (const track of tracks) {
      // The walk clip supplies a relaxed arm position for the otherwise static bind pose.
      const upper = /^(Left|Right)(Shoulder|Arm|ForeArm|Hand)$/.test(nodes[track.node].name ?? '')
      if (walking || (upper && track.path === 'rotation')) sample(track, time)
    }
    for (const i of order) {
      if (i === head || i === arm || i === forearm) {
        const p = parent[i]!
        if (p >= 0) world[p]!.decompose(tmpPos, parentQ, unitScale)
        else parentQ.identity()
        if (i === head) {
          // World Y turns +Z toward +X; a small world-X nod responds to speech.
          tempQ
            .setFromAxisAngle(axis.set(0, 1, 0), turning)
            .multiply(q1.setFromAxisAngle(axis.set(1, 0, 0), talking * 0.08))
        } else tempQ.setFromAxisAngle(axis.set(0, 0, 1), waving * (i === arm ? 0.48 : 0.32))
        tempQ.premultiply(q1.copy(parentQ).invert()).multiply(parentQ)
        activeQ[i]!.premultiply(tempQ).normalize()
      }
      local[i]!.compose(activeT[i]!, activeQ[i]!, activeS[i]!)
      if (parent[i] === -1) world[i]!.copy(local[i]!)
      else world[i]!.multiplyMatrices(world[parent[i]!]!, local[i]!)
      if (world[i]!.elements.some((x) => !Number.isFinite(x) || Math.abs(x) > 1e9))
        return fail('node transform range')
    }
    for (let i = 0; i < jointNodes.length; i++) {
      boneMatrices[i]!.multiplyMatrices(world[jointNodes[i]!]!, inverseMatrices[i]!)
      if (boneMatrices[i]!.elements.some((x) => !Number.isFinite(x) || Math.abs(x) > 1e9))
        return fail('skin transform range')
    }
    for (let i = 0; i < positions.count; i++) {
      const x = positions.data[i * 3]!,
        y = positions.data[i * 3 + 1]!,
        z = positions.data[i * 3 + 2]!,
        nx = normals.data[i * 3]!,
        ny = normals.data[i * 3 + 1]!,
        nz = normals.data[i * 3 + 2]!
      let px = 0,
        py = 0,
        pz = 0,
        ox = 0,
        oy = 0,
        oz = 0
      for (let k = 0; k < 4; k++) {
        const w = weights.data[i * 4 + k]!
        if (!w) continue
        const m = boneMatrices[joints.data[i * 4 + k]!]!.elements
        px += w * (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!)
        py += w * (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!)
        pz += w * (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!)
        ox += w * (m[0]! * nx + m[4]! * ny + m[8]! * nz)
        oy += w * (m[1]! * nx + m[5]! * ny + m[9]! * nz)
        oz += w * (m[2]! * nx + m[6]! * ny + m[10]! * nz)
      }
      const l = Math.hypot(ox, oy, oz) || 1,
        o = i * 8
      out[o] = px * scale + offsetX
      out[o + 1] = py * scale + offsetY
      out[o + 2] = pz * scale + offsetZ
      out[o + 3] = ox / l
      out[o + 4] = oy / l
      out[o + 5] = oz / l
      out[o + 6] = uvs.data[i * 2]!
      out[o + 7] = uvs.data[i * 2 + 1]!
    }
    return out
  }
  // Normalize against the relaxed, static pose, not each animated frame.
  render()
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity
  for (let i = 0; i < out.length; i += 8) {
    minX = Math.min(minX, out[i]!)
    maxX = Math.max(maxX, out[i]!)
    minY = Math.min(minY, out[i + 1]!)
    maxY = Math.max(maxY, out[i + 1]!)
    minZ = Math.min(minZ, out[i + 2]!)
    maxZ = Math.max(maxZ, out[i + 2]!)
  }
  if (!Number.isFinite(minY) || maxY - minY < 0.01 || maxY - minY > 1000) return fail('figure bounds')
  scale = 1.7 / (maxY - minY)
  offsetX = -(minX + maxX) * 0.5 * scale
  offsetY = -minY * scale
  offsetZ = -(minZ + maxZ) * 0.5 * scale
  return { indices, texture, pose: render }
}
