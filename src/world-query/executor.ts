import { z } from 'zod'
import { assertPlainData } from '../modeling/plain-data'
import { distance, selectEntities } from './query'
import {
  actionRequestSchema,
  effectSchema,
  entityId,
  inversePatchSchema,
  readSnapshot,
  type ActionEffect,
  type ActionRequest,
  type InversePatch,
  type SceneEntity,
  type WorldSnapshot,
} from './schema'

const refusal = z.strictObject({
  status: z.enum([
    'ambiguous',
    'not_found',
    'unreachable',
    'missing_capability',
    'precondition_failed',
  ]),
  reason: z.string().min(1).max(500),
  candidates: z.array(entityId).max(8).optional(),
})
export type Refusal = z.infer<typeof refusal>
type Context = { target: SceneEntity; world: WorldSnapshot }
export type Affordance<P extends z.ZodObject = z.ZodObject> = {
  id: string
  title: string
  params: P
  reach: boolean
  /** Local vocabulary and explicit opt-in for user-composed bindings. */
  verbs?: string[]
  attachTo?: string[]
  controls?: string
  precondition?(context: Context, params: z.output<P>): Refusal | undefined
  effect(context: Context, params: z.output<P>): ActionEffect
}
const callable = z.custom((f) => typeof f === 'function')
const definitionSchema = z.strictObject({
  id: entityId,
  title: z.string().trim().min(1).max(80),
  params: z.instanceof(z.ZodObject),
  reach: z.boolean(),
  verbs: z.array(z.string().trim().min(1).max(48)).max(40).optional(),
  attachTo: z.array(entityId).max(64).optional(),
  controls: entityId.optional(),
  precondition: callable.optional(),
  effect: callable,
})

/** Trusted, synchronous S0 code stays in the registry. Only bindings travel in a snapshot.
 * Changes replace entire mutable fields, so undo can remove a newly introduced state key. */
export class AffordanceRegistry {
  private readonly definitions = new Map<string, Affordance>()
  private readonly registered = new WeakSet<Affordance>()
  private world: WorldSnapshot
  private version = 0
  constructor(
    snapshot: WorldSnapshot,
    setup?: { revision: number; install(registry: AffordanceRegistry): void },
  ) {
    this.world = readSnapshot(snapshot)
    if (setup) {
      // Installing code and restoring existing bindings is not a new edit.
      setup.install(this)
      this.version = inversePatchSchema.shape.revision.parse(setup.revision)
    }
  }
  get revision() {
    return this.version
  }
  snapshot(): WorldSnapshot {
    return structuredClone(this.world)
  }
  get(id: string) {
    return this.definitions.get(id)
  }
  list() {
    return [...this.definitions.values()]
  }
  register<P extends z.ZodObject>(definition: Affordance<P>) {
    definitionSchema.parse(definition)
    if (this.get(definition.id)) throw Error('能力已注册 ' + definition.id)
    const normalized = Object.freeze({ ...definition, params: definition.params.strict() })
    this.definitions.set(definition.id, normalized)
    this.registered.add(definition)
    this.registered.add(normalized)
  }
  attachAffordance<P extends z.ZodObject>(entityId: string, affordance: Affordance<P> | string) {
    const entity = this.world.entities.find((e) => e.id === entityId)
    if (!entity) throw Error('找不到场景实例 ' + entityId)
    const id = typeof affordance === 'string' ? affordance : affordance.id
    if (entity.capabilities.includes(id)) throw Error('物件已拥有该能力 ' + id)
    if (entity.capabilities.length >= 32) throw Error('物件能力已满')
    if (typeof affordance !== 'string' && !this.registered.has(affordance)) this.register(affordance)
    if (!this.get(id)) throw Error('未注册的能力 ' + id)
    this.version = inversePatchSchema.shape.revision.parse(this.version + 1)
    entity.capabilities.push(id)
  }
  /** Validate every row and edge on a detached draft before the single publication. */
  private prepare(patch: InversePatch) {
    assertPlainData(patch)
    const { revision, changes, stance } = inversePatchSchema.parse(patch)
    if (revision !== this.version) throw Error('补丁已过期')
    const next = this.snapshot()
    const inverse: InversePatch = { revision, changes: [] }
    if (stance) {
      inverse.stance = { at: next.actor.at, origin: next.actor.origin }
      Object.assign(next.actor, stance)
    }
    for (const { id, ...values } of changes) {
      const entity = next.entities.find((e) => e.id === id)
      if (!entity) throw Error('效果引用了不存在的物件 ' + id)
      inverse.changes.push({
        id,
        ...(values.position && { position: entity.position }),
        ...(values.state && { state: entity.state }),
        ...(values.relations && { relations: entity.relations }),
      })
      Object.assign(entity, values)
    }
    return { world: readSnapshot(next), inverse }
  }
  validate(patch: InversePatch) {
    this.prepare(patch)
  }
  applyPatch(patch: InversePatch) {
    const { world, inverse } = this.prepare(patch)
    if (inverse.changes.length || inverse.stance) {
      this.version = inversePatchSchema.shape.revision.parse(this.version + 1)
      this.world = world
      inverse.revision = this.version
    }
    return inverse
  }
}

type Verified = { status: 'ok'; targetId: string; patch: InversePatch }
export type ActionResult =
  | Refusal
  | {
      status: 'ok'
      entity: SceneEntity
      changed: SceneEntity[]
      inverse: InversePatch
    }
const failed = (reason: string): Refusal => ({ status: 'precondition_failed', reason })
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Resolve once against the current scene, never an asset URI or a truncated query result. */
export function verifyAction(registry: AffordanceRegistry, input: ActionRequest): Verified | Refusal {
  try {
    assertPlainData(input)
    const { target, action, params } = actionRequestSchema.parse(input)
    const revision = registry.revision
    const world = registry.snapshot()
    const matches = selectEntities(world, typeof target === 'string' ? { id: target } : target)
    if (!matches.length) return { status: 'not_found', reason: '找不到匹配的物件' }
    if (matches.length > 1)
      return {
        status: 'ambiguous',
        reason: '请指定其中一件物品',
        candidates: matches.slice(0, 8).map((e) => e.id),
      }
    const entity = matches[0]
    const targetId = entity.id
    const capability = registry.get(action)
    if (!capability || !entity.capabilities.includes(action))
      return { status: 'missing_capability', reason: entity.labels.zh + '没有这项能力' }
    const parsed = capability.params.safeParse(params ?? {})
    if (!parsed.success) return failed(parsed.error.issues[0].message)
    const d = distance(world.actor.origin, entity.position)
    if (capability.reach && d > world.actor.reach)
      return { status: 'unreachable', reason: '相距 ' + d.toFixed(2) + ' 米，超出可达范围' }
    const context = { target: entity, world }
    const rejection = capability.precondition?.(context, parsed.data)
    if (rejection !== undefined) return refusal.parse(rejection)
    const effect = capability.effect(context, parsed.data)
    assertPlainData(effect)
    const patch = { ...effectSchema.parse(effect), revision }
    registry.validate(patch)
    return { status: 'ok', targetId, patch }
  } catch (error) {
    return failed(errorText(error))
  }
}

export function executeAction(registry: AffordanceRegistry, input: ActionRequest): ActionResult {
  const plan = verifyAction(registry, input)
  if (plan.status !== 'ok') return plan
  const inverse = registry.applyPatch(plan.patch)
  const { entities } = registry.snapshot()
  return {
    status: 'ok',
    entity: entities.find((e) => e.id === plan.targetId)!,
    changed: entities.filter((e) => inverse.changes.some((change) => change.id === e.id)),
    inverse,
  }
}
