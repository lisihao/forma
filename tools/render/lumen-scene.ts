import { Box3, Matrix4, Quaternion, Vector3 } from 'three'
import { z } from 'zod'
import { studioRadiance } from '../../src/spatial/studio-radiance.ts'

const xyz = z.tuple([z.number(), z.number(), z.number()])
const rgb = z.string().regex(/^#[a-f0-9]{6}$/i)
const index = z.number().int().nonnegative()
const embedded = z.object({ uri: z.never().optional() })
const document = z.object({
  asset: z.object({ version: z.literal('2.0') }),
  scene: index.default(0),
  scenes: z.array(z.object({ nodes: z.array(index) })),
  buffers: z.array(embedded),
  images: z.array(embedded).optional(),
  nodes: z.array(
    z.object({
      children: z.array(index).optional(),
      mesh: index.optional(),
      matrix: z.array(z.number()).length(16).optional(),
      translation: xyz.default([0, 0, 0]),
      scale: xyz.default([1, 1, 1]),
      rotation: z.tuple([z.number(), z.number(), z.number(), z.number()]).default([0, 0, 0, 1]),
    }),
  ),
  meshes: z.array(
    z.object({ primitives: z.array(z.object({ attributes: z.object({ POSITION: index }) })) }),
  ),
  accessors: z.array(
    z.object({ min: z.array(z.number()).optional(), max: z.array(z.number()).optional() }),
  ),
})

/** Measure the selected glTF scene, including parent transforms. No external
 * buffer resolution, app state, model-specific camera or known object IDs. */
export function modelBounds(bytes: Buffer) {
  if (
    bytes.length < 24 ||
    bytes.toString('ascii', 0, 4) !== 'glTF' ||
    bytes.readUInt32LE(4) !== 2 ||
    bytes.readUInt32LE(8) !== bytes.length ||
    bytes.toString('ascii', 16, 20) !== 'JSON' ||
    bytes.readUInt32LE(12) > bytes.length - 20
  )
    throw Error('需要自包含的 GLB 2.0 模型。')
  const source = document.parse(JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12))))
  const box = new Box3()
  const seen = new Set<number>()
  function visit(id: number, parent: Matrix4) {
    const node = source.nodes[id]
    if (!node || seen.has(id)) throw Error('模型节点层级无效。')
    seen.add(id)
    const m = node.matrix
      ? new Matrix4().fromArray(node.matrix)
      : new Matrix4().compose(
          new Vector3(...node.translation),
          new Quaternion(...node.rotation),
          new Vector3(...node.scale),
        )
    m.premultiply(parent)
    if (node.mesh !== undefined)
      for (const part of source.meshes[node.mesh].primitives) {
        const pos = source.accessors[part.attributes.POSITION]
        const bounds = new Box3(new Vector3(...xyz.parse(pos.min)), new Vector3(...xyz.parse(pos.max)))
        if (bounds.isEmpty()) throw Error('模型位置范围无效。')
        box.union(bounds.applyMatrix4(m))
      }
    for (const child of node.children ?? []) visit(child, m)
  }
  for (const node of source.scenes[source.scene].nodes) visit(node, new Matrix4())
  const radius = box.getSize(new Vector3()).length() / 2
  if (!Number.isFinite(radius) || radius < 1e-6 || box.isEmpty()) throw Error('模型没有可见的几何。')
  return { center: box.getCenter(new Vector3()), radius, base: box.min.y }
}

// 0.9 supports BLEND but not KHR_materials_transmission. On a temporary
// GLB only, map the blocked fraction to surface coverage. Preserve every
// vertex, UV, map and embedded buffer. The receipt discloses this approximation.
export function lumenMaterials(bytes: Buffer) {
  const end = 20 + bytes.readUInt32LE(12)
  const json = JSON.parse(bytes.toString('utf8', 20, end))
  let transmissionPanes = 0
  for (const material of json.materials ?? []) {
    const factor = material.extensions?.KHR_materials_transmission?.transmissionFactor
    if (typeof factor !== 'number' || factor <= 0) continue
    const pbr = (material.pbrMetallicRoughness ??= {})
    const color = (pbr.baseColorFactor ??= [1, 1, 1, 1])
    color[3] = Math.max(0.035, 1 - Math.min(1, factor)) * (color[3] ?? 1)
    material.alphaMode = 'BLEND'
    transmissionPanes++
  }
  if (!transmissionPanes) return { data: bytes, transmissionPanes }
  const raw = Buffer.from(JSON.stringify(json))
  const padded = Buffer.alloc(Math.ceil(raw.length / 4) * 4, 32)
  raw.copy(padded)
  const data = Buffer.concat([bytes.subarray(0, 20), padded, bytes.subarray(end)])
  data.writeUInt32LE(data.length, 8)
  data.writeUInt32LE(padded.length, 12)
  return { data, transmissionPanes }
}

export const shotSchema = z.strictObject({
  width: z.number().int().min(64).max(7680).default(1800),
  height: z.number().int().min(64).max(4320).default(1200),
  samples: z.number().int().min(1).max(4096).default(128),
  bounces: z.number().int().min(0).max(12).default(5),
  denoise: z.boolean().default(true),
  camera: z.strictObject({ position: xyz, target: xyz, fov: z.number().min(8).max(110) }).optional(),
  fStop: z.number().min(0).max(64).default(0),
  focus: z.number().positive().max(100000).optional(),
  exposure: z.number().min(-8).max(8).default(0.29),
  environment: z.number().min(0).max(20).default(0.45),
  rotation: z.number().min(-360).max(360).default(0),
  sun: xyz.default([-3.3, 4.1, 2.7]),
  intensity: z.number().min(0).max(200).default(3.6),
  warmth: rgb.default('#ffe3c2'),
  floor: rgb.default('#38393c'),
  orbit: z
    .strictObject({
      seconds: z.number().int().min(1).max(60),
      fps: z.number().int().min(1).max(60),
      arc: z.number().min(-360).max(360),
    })
    .optional(),
})

export type ShotOptions = z.input<typeof shotSchema>
type Params = Record<string, unknown>

/** A standard Radiance RGBE stream. Literals use bounded scanline packets so
 * even a black or a bright red horizon cannot be mistaken for an RLE header. */
export function studioHDR(width = 1024) {
  const height = width / 2
  const pixels = studioRadiance(width, 'radiance')
  const stride = 4 + 4 * (width + Math.ceil(width / 128))
  const buffer = Buffer.alloc(stride * height)
  const row = Buffer.alloc(width * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const exponent =
        Math.floor(Math.log2(Math.max(pixels[i], pixels[i + 1], pixels[i + 2], 1e-10))) + 1
      const gain = 256 * 2 ** -exponent
      for (let c = 0; c < 3; c++) row[c * width + x] = pixels[i + c] * gain
      row[3 * width + x] = 128 + exponent
    }
    let p = y * stride
    buffer.writeUInt32BE(0x02020000 + width, p)
    p += 4
    for (let c = 0; c < 4; c++)
      for (let x = 0; x < width; x += 128) {
        const count = Math.min(width - x, 128)
        buffer[p++] = count
        row.copy(buffer, p, c * width + x, c * width + x + count)
        p += count
      }
  }
  return Buffer.concat([
    Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ' + height + ' +X ' + width + '\n'),
    buffer,
  ])
}

const deg = 180 / Math.PI
function rotation(towardLight: Vector3) {
  const v = towardLight.clone().normalize()
  return [-Math.asin(v.y) * deg, Math.atan2(v.x, v.z) * deg, 0]
}

export function makeLumenScene(bytes: Buffer, options: ShotOptions = {}) {
  const cfg = shotSchema.parse(options)
  const { width, height, camera, orbit } = cfg
  const { center, radius, base } = modelBounds(bytes)
  const target = camera ? new Vector3(...camera.target) : center
  const fov = camera?.fov ?? 36
  const fit =
    (1.02 * radius) / Math.sin(Math.atan(Math.tan((fov * Math.PI) / 360) * Math.min(width / height, 1)))
  const eye = camera
    ? new Vector3(...camera.position)
    : center.clone().addScaledVector(new Vector3(0.45, 0.3, 1).normalize(), fit)
  const diff = eye.clone().sub(target),
    sun = new Vector3(...cfg.sun)
  if (!sun.lengthSq() || diff.length() < 1e-5) throw Error('请检查相机与灯光方向。')
  const azimuth = Math.atan2(diff.x, diff.z)
  const orbitRadius = Math.hypot(diff.x, diff.z)
  const yaw = orbit ? '(' + azimuth + '+time*(' + orbit.arc / deg / orbit.seconds + '))' : ''
  // Only validated numbers enter this fixed vector expression. The public
  // interface has no expression, raw graph, shader or file path input.
  const position = orbit
    ? '=vec3(' +
      target.x +
      '+sin(' +
      yaw +
      ')*' +
      orbitRadius +
      ',' +
      eye.y +
      ',' +
      target.z +
      '+cos(' +
      yaw +
      ')*' +
      orbitRadius +
      ')'
    : eye.toArray()
  const nodes: { id: number; type: string; params: Params }[] = []
  const connections: { from_node: number; to_node: number; to_port: string }[] = []
  function node(type: string, params: Params = {}) {
    nodes.push({ id: nodes.length, type, params })
    return nodes.length - 1
  }
  function link(from_node: number, to_node: number, to_port: string) {
    connections.push({ from_node, to_node, to_port })
  }
  const view = node('camera_3d', {
    position,
    look_at: true,
    target: target.toArray(),
    fov,
    f_stop: cfg.fStop,
    focus_distance: cfg.focus ?? diff.length(),
    near: Math.max(0.0001, radius / 120),
    far: Math.max(25 * radius, diff.length() + 24 * radius),
  })
  const model = node('model_3d', { source: 'subject.glb' })
  // Full 360° seamless studio sweep. A flat horizon would intersect the
  // facade in a low shot, and a single backing wall breaks on an orbit.
  const surface = node('material_3d', {
    color: cfg.floor,
    roughness: 0.48,
    metallic: 0.055,
    double_sided: true,
    cast_shadows: false,
  })
  const section = node('path_2d', { data: 'M 620 -400 L 620 -190 C 620 -85 535 0 430 0 L 0 0' })
  const ground = node('lathe_3d', {
    segments: 144,
    units_per_pixel: 0.01,
    scale: [radius, radius, radius],
    position: [center.x, base - radius * 0.00025, center.z],
  })
  link(section, ground, 'geometry')
  link(surface, ground, 'material')
  function softbox(offset: Vector3, size: [number, number], intensity: number, color: string) {
    return node('light_3d', {
      light: 'rect',
      position: center.clone().addScaledVector(offset, radius).toArray(),
      rotation: rotation(offset),
      width: size[0] * radius,
      height: size[1] * radius,
      intensity: intensity * radius * radius,
      color,
      cast_shadows: true,
    })
  }
  const key = softbox(
    sun.normalize().multiplyScalar(3.8),
    [1.62, 1.36],
    cfg.intensity * 11.7,
    cfg.warmth,
  )
  const edge = softbox(new Vector3(1.8, 2, -2.4), [0.8, 2.2], cfg.intensity * 4.7, '#d0e0ff')
  // A vertical reflection card grazes the front of brushed surfaces and
  // sends a soft fill through openings. It stays fixed during the orbit.
  const fill = softbox(new Vector3(-1.05, 0.31, 2.6), [0.76, 2.3], cfg.intensity * 1.55, '#fff6ea')
  const light = node('light_3d', {
    light: 'directional',
    rotation: rotation(sun),
    color: cfg.warmth,
    intensity: cfg.intensity * 0.085,
    cast_shadows: true,
  })
  const composite = node('merge_3d')
  for (const id of [view, model, ground, key, edge, fill, light]) link(id, composite, 'objects')
  const render = node('render_3d', {
    tone_mapping: 'agx',
    exposure: cfg.exposure,
    environment_map: 'studio.hdr',
    environment: cfg.environment,
    environment_rotation: cfg.rotation,
    environment_background: true,
    environment_background_blur: 0.68,
    path_tracing: true,
    path_samples: cfg.samples,
    path_bounces: cfg.bounces,
    path_denoise: cfg.denoise,
  })
  link(composite, render, 'scene')
  link(render, node('media_output'), 'source')
  return {
    timeline: { fps: orbit?.fps ?? 24, duration_frames: orbit ? orbit.fps * orbit.seconds : 1 },
    render_settings: { width, height },
    assets: { 'subject.glb': 'model', 'studio.hdr': 'environment' },
    nodes,
    connections,
  }
}
