import { z } from 'zod'
import { assetUri } from '../assets-hub/uri'
import { assertPlainData } from '../modeling/plain-data'

export const entityId = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)
const name = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\x00-\x1f\x7f]+$/)
const labels = z.strictObject({ zh: name, en: name })
const aliases = z.array(name).max(12)
const metre = z.number().min(-10000).max(10000)
export const point = z.tuple([metre, metre, metre])
export type Point = z.infer<typeof point>
const extent = z.number().positive().max(10000)
const presentation =
  /^(?:appearance|actor|skin|style|camera|lod|raf|fps|requestAnimationFrame|frameRate|frame|anime(?:-code)?|vrm|turntable|splat-gnm|cinema|glamour)$/i
const key = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/)
  .refine((s) => !presentation.test(s))
export const entityState = z
  .record(key, z.union([z.boolean(), z.number(), name.refine((s) => !presentation.test(s))]))
  .refine((state) => Object.keys(state).length <= 24)
export const relation = z.strictObject({ kind: key, targetId: entityId })
const unique = (a: string[]) => new Set(a).size === a.length
export const sceneEntitySchema = z.strictObject({
  id: entityId,
  instanceOf: assetUri,
  kind: entityId,
  labels,
  aliases: z.strictObject({ zh: aliases, en: aliases }),
  tags: z.array(name).max(16).refine(unique),
  state: entityState,
  position: point,
  // Width, height, depth in metres. The position is the interaction anchor.
  bounds: z.tuple([extent, extent, extent]),
  relations: z.array(relation).max(24),
  capabilities: z.array(entityId).max(32).refine(unique),
})
export type SceneEntity = z.infer<typeof sceneEntitySchema>
export const stance = z.strictObject({ at: entityId, origin: point })
export const worldSnapshotSchema = z
  .strictObject({
    actor: stance.extend({ reach: z.number().nonnegative().max(10000) }),
    entities: z.array(sceneEntitySchema).max(4096),
  })
  .superRefine(({ entities }, ctx) => {
    const ids = new Set(entities.map((e) => e.id))
    if (ids.size !== entities.length) ctx.addIssue({ code: 'custom', message: '重复的场景实例 ID' })
    for (const { id, relations } of entities) {
      const seen = new Set<string>()
      for (const { kind, targetId } of relations) {
        const link = kind + '/' + targetId
        if (seen.has(link) || id === targetId || !ids.has(targetId))
          ctx.addIssue({ code: 'custom', message: id + ' 的关系无效 ' + link })
        seen.add(link)
      }
    }
  })
export type WorldSnapshot = z.infer<typeof worldSnapshotSchema>
export function readSnapshot(raw: unknown) {
  assertPlainData(raw)
  return worldSnapshotSchema.parse(raw)
}

const radius = z.number().nonnegative().max(10000)
export const relativeNear = z.strictObject({ id: entityId, radius })
export const selector = z.strictObject({
  id: entityId.optional(),
  text: name.optional(),
  alias: name.optional(),
  tags: z.array(name).max(16).optional(),
  kind: entityId.optional(),
  capability: entityId.optional(),
  near: z.union([relativeNear, z.strictObject({ position: point, radius })]).optional(),
  relation: relation
    .partial()
    .refine((r) => !!(r.kind || r.targetId))
    .optional(),
  state: entityState.optional(),
})
export const queryFilterSchema = selector.extend({ limit: z.number().int().min(1).max(32).optional() })
export type QueryFilter = z.infer<typeof queryFilterSchema>

// A caller cannot hide an ambiguous target with limit: 1 or supply its own reach.
export const actionRequestSchema = z.strictObject({
  target: z.union([entityId, selector]),
  action: entityId,
  params: z.record(key, z.json()).optional(),
})
export type ActionRequest = z.infer<typeof actionRequestSchema>
const change = sceneEntitySchema
  .pick({ state: true, position: true, relations: true })
  .partial()
  .extend({ id: entityId })
export const effectSchema = z.strictObject({
  changes: z
    .array(change)
    .max(64)
    .refine((rows) => unique(rows.map((row) => row.id))),
  stance: stance.optional(),
})
export type ActionEffect = z.infer<typeof effectSchema>
export const inversePatchSchema = effectSchema.extend({ revision: z.number().int().nonnegative() })
export type InversePatch = z.infer<typeof inversePatchSchema>
