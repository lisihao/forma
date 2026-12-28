import { z } from 'zod'
import { environmentCondition } from '../spatial/environment'
import { createInteraction } from '../ecs/transfer'

const tag = z.string().trim().min(1).max(32)
const tags = z.array(tag).max(12)
const color = z.string().regex(/^#[a-fA-F0-9]{6}$/)
const length = z.number().positive().max(2)
const coordinate = z.number().min(-4).max(4)
const vector = z.tuple([coordinate, coordinate, coordinate])
const transform = z.strictObject({
  x: coordinate,
  y: coordinate,
  z: coordinate,
  tilt: z.number().optional(),
  yaw: z.number().optional(),
})
const container = z
  .strictObject({
    capacity: z.number().positive().max(1e6),
    level: z.number().nonnegative(),
    color,
    radius: length.optional(),
    baseRadius: length.optional(),
    base: z.number().min(0).max(2).optional(),
    rim: length.optional(),
  })
  .refine(
    (v) => v.level <= v.capacity && (v.base ?? 0.01) < (v.rim ?? 0.12),
    '液面不能高于容量，杯沿须高于杯底',
  )
const transfer = z.strictObject({
  mode: z.enum(['pour', 'deliver']),
  operator: z.enum(['actor', 'auto']).optional(),
  targetTag: tag,
  amount: z.number().positive().max(1e6),
  tiltAngle: z.number().min(-105).max(105).optional(),
  streamColor: color.optional(),
  durationMs: z.number().min(100).max(30_000),
  spout: vector.optional(),
  when: z
    .string()
    .min(1)
    .max(128)
    .refine((s) => {
      try {
        environmentCondition(s)
        return true
      } catch {
        return false
      }
    }, '交互条件须为有效的业务指标比较式')
    .optional(),
})
const components = {
  transform,
  size: length.optional(),
  tags: tags.optional(),
  container: container.optional(),
  transfer: transfer.optional(),
}

// Workspace records only settled snapshots. Intermediate motion lives in the
// bounded presentation pass and can never commit after undo or a world change.
export const interactionSnapshot = z
  .array(
    z.strictObject({
      id: z.string().regex(/^[a-z][a-z0-9_]{0,21}(?:\/\d{1,2})?$/),
      ...components,
    }),
  )
  .max(96)
  .superRefine((rows, ctx) => {
    if (new Set(rows.map((row) => row.id)).size !== rows.length)
      ctx.addIssue({ code: 'custom', message: '交互实体标识重复' })
    for (const actor of rows) {
      const tag = actor.transfer?.targetTag
      if (tag && !rows.some((e) => e.id !== actor.id && e.container && e.tags?.includes(tag)))
        ctx.addIssue({ code: 'custom', message: actor.id + ' 找不到容器标签 ' + tag })
    }
  })
export type SceneEntities = z.infer<typeof interactionSnapshot>
export const interactionDeclaration = z.strictObject({
  ...components,
  transform: transform.optional(),
  slots: z
    .array(z.strictObject({ offset: vector, tags: tags.optional(), container }))
    .min(1)
    .max(12)
    .optional(),
})
type Declaration = z.infer<typeof interactionDeclaration>
export function entitiesFor(
  objects: { id: string; ecs?: Declaration; position?: number[]; config?: unknown }[],
  existing: SceneEntities = [],
) {
  const rows: SceneEntities = [...existing]
  for (const { id, ecs, position, config } of objects) {
    if (!ecs) continue
    const { slots, ...components } = ecs
    const at =
      position ??
      (config && typeof config === 'object' && 'position' in config ? config.position : undefined)
    const [x, z] = Array.isArray(at) ? at : [0, 0]
    const pose = ecs.transform ?? { x, y: 0, z }
    rows.push({ id, ...components, transform: pose })
    for (const [i, slot] of (slots ?? []).entries()) {
      const [dx, dy, dz] = slot.offset
      rows.push({
        id: id + '/' + i,
        tags: slot.tags ?? ecs.tags ?? [],
        container: slot.container,
        transform: { x: pose.x + dx, y: pose.y + dy, z: pose.z + dz },
      })
    }
  }
  return rows.length ? interactionSnapshot.parse(rows) : undefined
}

export function planTransfer(
  rows: SceneEntities,
  id: string,
  target?: { target: string; level: number },
) {
  const ecs = createInteraction(rows)
  if (!ecs.dispatch({ type: 'trigger', id, ...(target ? { value: target } : {}) })) return
  const animation = ecs.snapshot()
  const actor = ecs.query('motion', 'transfer')[0]
  ecs.step(actor.transfer.durationMs)
  return { animation, settled: interactionSnapshot.parse(ecs.snapshot()) }
}
