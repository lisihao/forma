import { z } from 'zod'
import { assertPlainData } from '../modeling/plain-data'
import { parsePlan } from '../world-planner/schema'
import { entityId, entityState, relativeNear, selector } from '../world-query/schema'

// A portable action can carry flat public parameters and relative references.
// Never persist a pose, a planner prompt, a provider object or an executable effect.
const field = entityState.keyType.refine(
  (s) =>
    !/^(?:x|y|z|position|origin|pose|coordinates?|bounds|reach|code|effect|patch|url|prompt|settings|api[_-]?key|auth(?:orization)?|password|credentials?|secret|(?:access[_-]?)?token|memory|memories|wardrobe)$/i.test(
      s,
    ),
)
const scalar = z.union([z.boolean(), z.number(), entityId])
const values = z.record(field, scalar).refine((v) => Object.keys(v).length <= 16)
const liveSelector = selector
  .pick({ id: true, kind: true, capability: true, relation: true })
  .extend({
    near: relativeNear.optional(),
    state: values.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, '缺少查询条件')
const target = z.union([entityId, liveSelector])
const step = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('query'), target }),
  z.strictObject({ op: z.literal('act'), target, action: entityId, params: values.optional() }),
])
export const roomTime = z.enum(['day', 'dusk', 'night'])
export const eventActor = z.enum(['userAvatar', 'aiCompanion'])
export type EventActor = z.infer<typeof eventActor>
const entityEdge = z.strictObject({
  type: z.literal('entity_state_changed'),
  target: entityId,
  field,
  from: scalar.optional(),
  // An explicit wildcard subscribes to a change of this field, never to a redraw.
  to: z.union([scalar, z.literal('*')]),
  actor: eventActor.optional(),
})
export const triggerSchema = z
  .discriminatedUnion('type', [
    z.strictObject({ type: z.literal('skill_invoke') }),
    z.strictObject({ type: z.literal('time_changed'), from: roomTime.optional(), to: roomTime }),
    entityEdge,
  ])
  .refine((t) => t.type === 'skill_invoke' || t.from !== t.to, '触发前后的值必须不同')
const optionsSchema = z.strictObject({
  trigger: triggerSchema,
  guards: z.array(liveSelector).max(4),
  timeGuard: roomTime.optional(),
  executor: z.literal('aiCompanion').optional(),
})
export const skillSchema = optionsSchema
  .extend({
    id: entityId,
    enabled: z.boolean(),
    steps: z.array(step).min(1).max(12),
  })
  .refine((s) => JSON.stringify(s).length <= 8192, '技能声明过长')
export const skillBookSchema = z.strictObject({
  version: z.literal(1),
  items: z
    .array(skillSchema)
    .max(16)
    .refine((items) => new Set(items.map((s) => s.id)).size === items.length, '技能标识重复'),
})
export type SkillTrigger = z.infer<typeof triggerSchema>
export type CompiledSkill = z.infer<typeof skillSchema>
// The existing planner forwards only its reviewed event. Accept a qualified entity
// event at this boundary, then store the edge and its conditions separately in v1.
const qualified = entityEdge.extend({ timeGuard: roomTime, executor: optionsSchema.shape.executor })
const inputOptions = optionsSchema.partial().extend({
  trigger: z.union([triggerSchema, qualified]).optional(),
})
export type SkillOptions = z.infer<typeof inputOptions>

/** First-use grants belong to the reviewed edit. Replay must never restore a revoked grant. */
export function compileSkill(id: string, input: unknown, options: SkillOptions = {}): CompiledSkill {
  assertPlainData(options)
  const { steps } = parsePlan(input)
  const reusable = steps.filter((s) => s.op !== 'attach_capability')
  if (!reusable.length || reusable.some((s) => s.op !== 'act' && s.op !== 'query'))
    throw Error('只能保存查询和现有物件的动作，请先完成装配或能力挂载')
  const { trigger: event, ...settings } = inputOptions.parse(options)
  let trigger: SkillTrigger = event ?? { type: 'skill_invoke' }
  if (event && 'timeGuard' in event) {
    const { timeGuard, executor, ...edge } = event
    if (settings.timeGuard && settings.timeGuard !== timeGuard) throw Error('时间条件冲突')
    settings.timeGuard = timeGuard
    if (executor) settings.executor = executor
    trigger = edge
  }
  return skillSchema.parse({
    id,
    enabled: true,
    trigger,
    guards: settings.guards ?? [],
    ...(settings.timeGuard && { timeGuard: settings.timeGuard }),
    ...(settings.executor && { executor: settings.executor }),
    steps: reusable,
  })
}
