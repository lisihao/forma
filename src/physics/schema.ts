import { z } from 'zod'
import { assertPlainData } from '../modeling/plain-data'
import type { PhysicsObservation, PhysicsScene, PhysicsState } from './types'

const id = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/)
const part = z.string().trim().min(1).max(500)
const n = z.number().min(-1e6).max(1e6)
const vector = z.tuple([n, n, n])
const length = z.number().positive().max(1e4)
export const boxSize = z.tuple([length, length, length])
export const physicsOptions = z.strictObject({
  provider: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,63}$/)
    .optional(),
  gravity: vector.optional(),
})
export const physicsCapabilities = z.strictObject({
  joints: z.boolean(),
  colliders: z.boolean(),
  rigidBody: z.boolean(),
  forceTorque: z.boolean(),
  deterministic: z.boolean(),
  sleepToIdle: z.boolean(),
})
const joint = z
  .strictObject({
    id,
    part,
    parts: z.array(part).max(220).optional(),
    type: z.enum(['revolute', 'prismatic']),
    axis: vector.refine((v) => Math.hypot(...v) > 1e-8, '关节轴不能为零'),
    pivot: vector.optional(),
    range: z.tuple([n, n]),
    initial: n,
  })
  .refine((j) => j.type !== 'revolute' || !!j.pivot, '旋转关节缺少支点')
  .refine(
    ({ range: [lo, hi], initial }) => lo < hi && lo <= initial && initial <= hi,
    '关节限位或初值无效',
  )
const slot = z.strictObject({
  id,
  part: part.optional(),
  position: vector,
  size: boxSize,
  requiresJoint: z.strictObject({ id, min: n }).optional(),
})
const coefficient = z.number().min(0).max(1)
const direction = vector.refine((v) => Math.hypot(...v) > 1e-8, '锚点方向不能为零')
export const assetArticulation = z
  .strictObject({
    operator: z.enum(['actor', 'auto']).optional(),
    joints: z.array(joint).max(64).default([]),
    colliders: z
      .array(z.strictObject({ part, center: vector, size: boxSize, rotation: vector.optional() }))
      .max(256)
      .default([]),
    slots: z.array(slot).max(32).default([]),
    anchors: z
      .array(
        z.strictObject({
          id,
          kind: z.enum(['grasp', 'handle', 'spout', 'carry']),
          part,
          position: vector,
          normal: direction.optional(),
          approach: direction.optional(),
        }),
      )
      .max(64)
      .optional(),
    dynamics: z
      .strictObject({
        mass: z.number().positive().max(1e6),
        friction: z.number().nonnegative().max(1e3),
        restitution: coefficient,
        damping: z.number().nonnegative().max(1e3),
      })
      .optional(),
  })
  .superRefine(({ joints, slots, anchors }, ctx) => {
    if (anchors && new Set(anchors.map((a) => a.id)).size !== anchors.length)
      ctx.addIssue({ code: 'custom', message: '锚点标识重复' })
    const names = [...joints, ...slots].map((j) => j.id)
    if (new Set(names).size !== names.length)
      ctx.addIssue({ code: 'custom', message: '关节或槽位标识重复' })
    const parts = joints.flatMap((j) => [j.part, ...(j.parts ?? [])])
    if (new Set(parts).size !== parts.length)
      ctx.addIssue({ code: 'custom', message: '一个部件只能由一个关节驱动' })
    for (const { requiresJoint: g } of slots)
      if (g) {
        const j = joints.find((j) => j.id === g.id)
        if (!j || g.min < j.range[0] || g.min > j.range[1])
          ctx.addIssue({ code: 'custom', message: '槽位门禁引用未知关节或超出限位' })
      }
  })
const sceneSchema = z.strictObject({
  gravity: vector.optional(),
  objects: z
    .array(
      z.strictObject({
        id,
        position: vector,
        size: boxSize.optional(),
        articulation: assetArticulation.optional(),
      }),
    )
    .max(96),
})
export function parseScene(input: unknown): PhysicsScene {
  assertPlainData(input)
  const scene = sceneSchema.parse(input)
  const ids = new Set<string>(),
    keys = new Set<string>()
  for (const { id, articulation: a } of scene.objects) {
    if (ids.has(id)) throw Error('物理物件标识重复 ' + id)
    ids.add(id)
    if (!a) continue
    for (const entry of [...a.joints, ...a.slots]) {
      const key = id + '_' + entry.id
      if (key.length > 31 || keys.has(key)) throw Error('关节或槽位变量重名或过长 ' + key)
      keys.add(key)
    }
  }
  return scene
}

const command = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('joint'), id, joint: id, value: z.number() }),
  z.strictObject({ type: z.literal('place'), id, slot: id, item: id }),
  z.strictObject({ type: z.literal('take'), id, slot: id }),
])
export function parseCommand(input: unknown) {
  assertPlainData(input)
  return command.parse(input)
}

const velocity = z.number()
const height = z.number().nonnegative()
const key = z.string().regex(/^[a-z][a-z0-9_]{0,30}$/)
export const physicsState = z.strictObject({
  joints: z.record(
    key,
    z.strictObject({
      value: n,
      target: n,
      velocity,
      from: n.optional(),
      elapsedMs: z.number().nonnegative().optional(),
    }),
  ),
  slots: z.record(key, z.strictObject({ item: id, height, velocity }).nullable()),
  remainderMs: z.number().min(0).lt(10).optional(),
})
const observation = z.strictObject({
  joints: z.record(key, n),
  slots: z.record(key, id.nullable()),
  heights: z.record(key, height),
  sleeping: z.boolean(),
})

// Keep observations and snapshots bound to the exact same declaration. In
// particular, an occupied slot stays valid after its gate has been closed.
function validate(scene: PhysicsScene, data: PhysicsState | PhysicsObservation) {
  let joints = 0,
    slots = 0
  const used = new Set<string>()
  for (const { id, articulation: a } of scene.objects) {
    if (!a) continue
    for (const j of a.joints) {
      const key = id + '_' + j.id
      const row = data.joints[key]
      const numbers =
        typeof row === 'number' ? [row] : [row?.value, row?.target, row?.from ?? j.initial]
      if (!numbers.every((v) => v >= j.range[0] && v <= j.range[1]))
        throw Error('关节缺失或超出限位 ' + key)
      joints++
    }
    for (const slot of a.slots) {
      const key = id + '_' + slot.id
      const row = data.slots[key]
      if (row === undefined) throw Error('缺少槽位 ' + key)
      slots++
      if (row === null) continue
      const item = typeof row === 'string' ? row : row.item
      const size = scene.objects.find((o) => o.id === item)?.size
      const h = 'heights' in data ? (data.heights[key] ?? 0) : data.slots[key]!.height
      if (
        !size ||
        item === id ||
        used.has(item) ||
        size.some((d, i) => d + (i === 1 ? h : 0) > slot.size[i] + 1e-8)
      )
        throw Error('槽位物件无效、重复或放置越界 ' + key)
      used.add(item)
    }
  }
  if (
    joints !== Object.keys(data.joints).length ||
    slots !== Object.keys(data.slots).length ||
    ('heights' in data && Object.keys(data.heights).some((k) => !Object.hasOwn(data.slots, k)))
  )
    throw Error('物理状态与场景不匹配')
}
export function parseState(scene: PhysicsScene, input: unknown): PhysicsState {
  assertPlainData(input)
  const state = physicsState.parse(input)
  validate(scene, state)
  return state
}
export function parseObservation(scene: PhysicsScene, input: unknown): PhysicsObservation {
  assertPlainData(input)
  const result = observation.parse(input)
  validate(scene, result)
  return result
}
