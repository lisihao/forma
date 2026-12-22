import { z } from 'zod'
import {
  group,
  solid,
  type FloorBlock,
  type Material,
  type Palette,
  type Pose,
  type SetDesign,
  type Solid,
  type Vec,
} from './solid'
import { walkable } from './navigation'

const id = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/)
  .refine((k) => !(k in Object.prototype) && k !== 'prototype')
const point = z.number().min(-10).max(10)
const angle = z.number().min(-20).max(20)
const axis = z.tuple([point, point, point])
const breadth = z.number().min(0.28).max(5)
const station = z.strictObject({
  key: id,
  label: z
    .string()
    .trim()
    .min(1)
    .max(24)
    .regex(/^[^\p{Cc}]+$/u),
  at: z.tuple([point, z.number().min(0.22).max(1.4), point]),
  size: z.tuple([breadth, breadth]),
  yaw: angle.optional(),
  form: z.enum(['plinth', 'table', 'console']).optional(),
  finish: z.enum(['wood', 'stone', 'matte', 'brass', 'plaster']).optional(),
  color: z.number().int().min(0).max(0xffffff).optional(),
})
const piece = z.strictObject({
  shape: z.enum(['box', 'oval', 'tube', 'capsule', 'ring']),
  at: axis,
  size: z.tuple([point, point, point]),
  rot: z.tuple([angle, angle, angle]).optional(),
  material: z
    .enum(['matte', 'wood', 'stone', 'brass', 'light', 'plaster', 'steel', 'cloth', 'leaves'])
    .optional(),
  color: z.number().int().min(0).max(0xffffff),
  round: z.number().min(0).max(0.4).optional(),
  block: z.boolean().optional(),
})
export const planSchema = z.strictObject({
  width: z.number().min(4).max(16),
  depth: z.number().min(4).max(16),
  shell: z.enum(['arcade', 'hall', 'open']).optional(),
  ground: z.enum(['wood', 'stone']).optional(),
  stations: z.array(station).min(1).max(12),
  decor: z.array(piece).max(60).optional(),
  camera: z
    .strictObject({ at: axis, look: axis, fov: z.number().min(24).max(86).optional() })
    .optional(),
  people: z
    .array(z.tuple([point, point, angle]))
    .max(3)
    .optional(),
})
export type FloorPlan = z.input<typeof planSchema>
type Point = [number, number]
function axes(b: FloorBlock): [Point, Point] {
  const c = Math.cos(b.yaw ?? 0),
    s = Math.sin(b.yaw ?? 0)
  return [
    [c, -s],
    [s, c],
  ]
}
function support(r: FloorBlock, axis: Point) {
  const [a, b] = axes(r)
  const dot = (a: Point) => Math.abs(a[0] * axis[0] + a[1] * axis[1])
  return (dot(a) * r.w + dot(b) * r.d) * 0.5
}
function touches(a: FloorBlock, b: FloorBlock) {
  return [...axes(a), ...axes(b)].every(
    (axis) =>
      Math.abs((b.x - a.x) * axis[0] + (b.z - a.z) * axis[1]) <
      support(a, axis) + support(b, axis) - 0.00001,
  )
}
/** Each station is a genuine mounting plane and a matching movement obstacle.
 * No new shader, UI element, or resolver is needed to add a station. */
export function layoutRoom(raw: FloorPlan, sky: Palette): SetDesign {
  const plan = planSchema.parse(raw)
  const x = plan.width / 2,
    z = plan.depth / 2
  const palette =
    sky === 'grove'
      ? [0xa79878, 0x654935, 0xe3dbc4]
      : sky === 'dusk'
        ? [0xc1a691, 0x895739, 0xe9dccd]
        : [0xbcae96, 0x93654a, 0xe0d7c4]
  const [stone, wood, plaster] = palette
  const parts: Solid[] = [],
    blocks: FloorBlock[] = [],
    surfaces: SetDesign['surfaces'] = []
  const box = (at: Vec, size: Vec, col: number, material: Material = 'stone', r = 0) =>
    solid('box', at, size, col, material, undefined, r)
  parts.push(
    box(
      [0, -0.12, 0],
      [2 * x + 0.05, 0.24, 2 * z + 0.05],
      plan.ground === 'wood' ? wood : stone,
      plan.ground === 'wood' ? 'floor' : 'stone',
    ),
  )
  for (const c of [-1, 1]) {
    const col = plan.shell === 'hall' ? wood : stone
    parts.push(
      box([c * x, 0.08, 0], [0.12, 0.16, 2 * z], col),
      box([0, 0.08, c * z], [2 * x, 0.16, 0.12], col),
    )
    if (plan.shell === 'open') continue
    const n = Math.max(2, Math.ceil((2 * z) / 2.45))
    for (let j = 0; j <= n; j++) {
      const at: Vec = [c * x, 1.66, -z + (j * 2 * z) / n]
      parts.push(solid('tube', at, [0.24, 3.32, 0.24], plaster, 'plaster', undefined, 0.018))
      for (const y of [0.12, 3.21])
        parts.push(
          solid('tube', [at[0], y, at[2]], [0.33, 0.14, 0.33], stone, 'stone', undefined, 0.018),
        )
    }
    parts.push(
      box([c * x, 3.33, 0], [0.36, 0.22, 2 * z + 0.34], plaster, 'plaster'),
      box([0, 3.33, c * z], [2 * x, 0.22, 0.33], plaster, 'plaster'),
    )
    if (plan.shell === 'hall') {
      parts.push(box([c * x, 1.63, 0], [0.13, 3.26, 2 * z], plaster, 'plaster'))
      parts.push(box([c * (x - 0.1), 2.86, 0], [0.064, 0.065, 1.85 * z], 0xffd28b, 'light'))
      for (let j = 0; j < 6; j++)
        parts.push(
          box([c * (x - 0.074), 1.56, (j - 2.5) * z * 0.293], [0.023, 2.48, 0.023], wood, 'wood'),
        )
    }
  }
  if (plan.shell === 'hall') {
    parts.push(box([0, 3.49, 0], [2 * x + 0.2, 0.16, 2 * z + 0.2], plaster, 'plaster'))
    for (const k of [-1, 1]) parts.push(box([0, 0.44, k * z], [2 * x, 0.88, 0.13], plaster, 'plaster'))
  } else if (plan.shell !== 'open') {
    const count = Math.ceil((x * 2) / 0.48)
    for (let i = 0; i <= count; i++)
      parts.push(box([-x + (i * 2 * x) / count, 3.54, 0], [0.085, 0.2, 2 * z + 0.43], wood, 'wood'))
  }
  for (const p of plan.decor ?? []) {
    const [a, b, c] = p.size
    if (
      Math.min(a, b, c) < 0.0005 ||
      (p.shape === 'ring' && b > a) ||
      Math.abs(p.at[0]) > x + 0.1 ||
      Math.abs(p.at[2]) > z + 0.1 ||
      p.at[1] < 0
    )
      throw Error('布景形状或位置无效')
    if (p.block) {
      if (p.rot && (p.rot[0] || p.rot[2])) throw Error('有碰撞体的布景只能绕竖轴旋转')
      blocks.push({ x: p.at[0], z: p.at[2], w: a, d: c, yaw: p.rot?.[1] ?? 0 })
    }
    parts.push(solid(p.shape, p.at, p.size, p.color, p.material, p.rot, p.round))
  }
  for (const st of plan.stations) {
    if (surfaces.some((k) => k.key === st.key)) throw Error('放置面标识不能重复')
    const [x0, h, z0] = st.at,
      [w, d] = st.size,
      yaw = st.yaw ?? 0
    const block = { x: x0, z: z0, w, d, yaw }
    if (
      Math.abs(x0) + support(block, [1, 0]) > x - 0.17 ||
      Math.abs(z0) + support(block, [0, 1]) > z - 0.17
    )
      throw Error('放置面超出了空间边界')
    if (blocks.some((b) => touches(block, b)))
      throw Error('「' + st.label + '」与场地里的其他台面或障碍相交')
    const form = st.form ?? 'plinth',
      mat = st.finish ?? (form === 'table' ? 'wood' : 'stone')
    const color = st.color ?? (mat === 'wood' ? wood : plaster)
    const solidParts = [box([0, h - 0.025, 0], [w, 0.05, d], color, mat, 0.008)]
    if (form === 'table') {
      for (const a of [-1, 1])
        for (const b of [-1, 1])
          solidParts.push(
            box(
              [a * (w / 2 - 0.068), (h - 0.05) / 2, b * (d / 2 - 0.068)],
              [0.073, h - 0.05, 0.073],
              wood,
              'wood',
              0.005,
            ),
          )
    } else {
      solidParts.push(
        box([0, h * 0.5 - 0.01, 0], [w - 0.045, h - 0.08, d - 0.045], color, mat, 0.009),
        box([0, 0.025, 0], [w - 0.085, 0.05, d - 0.085], 0x31322c, 'steel', 0.005),
      )
      if (form === 'console') {
        const n = Math.max(1, Math.round(w / 0.5))
        for (let j = 0; j < n; j++) {
          const offset = ((j + 0.5) * w) / n - w / 2
          solidParts.push(
            box(
              [offset, h * 0.5, d * 0.5 - 0.015],
              [w / n - 0.023, h - 0.15, 0.021],
              wood,
              'wood',
              0.005,
            ),
            box([offset, h * 0.65, d * 0.5 + 0.005], [0.108, 0.015, 0.021], 0xcba66e, 'brass', 0.005),
          )
        }
      } else
        solidParts.push(box([0, h - 0.06, 0], [w - 0.039, 0.015, d - 0.039], 0xb18f5d, 'brass', 0.004))
    }
    parts.push(...group(solidParts, [x0, 0, z0], yaw))
    blocks.push(block)
    surfaces.push({ key: st.key, label: st.label, at: st.at, w, d, yaw })
  }
  const bounds = { x0: -x + 0.13, x1: x - 0.13, z0: -z + 0.13, z1: z - 0.13 }
  const home = {
    at: plan.camera?.at ?? ([0, 1.48, z - 0.64] as Vec),
    look: plan.camera?.look ?? ([0, 1.08, 0] as Vec),
    fov: plan.camera?.fov ?? 48,
  }
  const valid = (a: number, b: number) => walkable({ blocks, bounds }, { x: a, z: b }, 0.225)
  if (
    !valid(home.at[0], home.at[2]) ||
    home.at[1] < 0.8 ||
    home.at[1] > 2.3 ||
    Math.hypot(home.at[0] - home.look[0], home.at[2] - home.look[2]) < 0.1
  )
    throw Error('请把初始视角放到空出的过道上')
  const actorSpots: Pose[] = []
  const add = (x: number, z: number, yaw: number) => {
    if (
      !valid(x, z) ||
      Math.hypot(home.at[0] - x, home.at[2] - z) < 0.62 ||
      actorSpots.some((p) => Math.hypot(p.at[0] - x, p.at[2] - z) < 0.78)
    )
      return false
    actorSpots.push({ at: [x, 0, z], yaw })
    return true
  }
  for (const [a, b, yaw] of plan.people ?? [])
    if (!add(a, b, yaw)) throw Error('人物起点与家具、视点或其他人重叠')
  for (let k = 0; k < 20 && actorSpots.length < 3; k++) {
    const a = x * (k % 2 ? -0.57 : 0.57),
      b = -z * 0.56 + Math.floor(k / 2) * z * 0.13
    add(a, b, Math.atan2(home.at[0] - a, home.at[2] - b))
  }
  if (actorSpots.length < 3) throw Error('场地太挤了，请留出一些通道')
  return { parts, blocks, surfaces, bounds, home, actorSpots }
}
