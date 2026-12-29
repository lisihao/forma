import { z } from 'zod'
import type { Affordance, AffordanceRegistry, SceneEntity } from '../world-query'
import type { CapabilityDefinition } from './package-schema'
import type { CapabilityArchive, CapabilityItem } from './schema'
import { builtin } from './builtins'

export function applicable(def: CapabilityDefinition, entity: SceneEntity) {
  const { entityKinds, entityIds, requiredTags } = def.applicability
  const pinned = builtin(def.id)
  return (
    entityKinds.includes(entity.kind) &&
    (!entityIds || entityIds.includes(entity.id)) &&
    (!requiredTags || requiredTags.every((tag) => entity.tags.includes(tag))) &&
    (!pinned || entity.kind === 'asset' || entity.id === pinned.target)
  )
}

export function bindingProblem(
  archive: CapabilityArchive,
  item: CapabilityItem,
  entities: SceneEntity[],
) {
  const { binding, definition } = item
  const target = archive.targets.find((row) => row.id === binding.targetId)
  const entity = entities.find((row) => row.id === binding.targetId)
  if (!target?.present || !entity || !applicable(definition, entity)) return '原物件已移除，绑定暂停'
  if (target.generation !== binding.targetGeneration) return '同名物件已换代，请卸载后重新安装'
}

// AffordanceRegistry normalizes definitions and keeps the effect function's
// identity. This association is local to a projection, never keyed globally by ID.
const declarations = new WeakMap<Affordance['effect'], CapabilityDefinition>()
export function computeDefinition(action: Affordance | undefined) {
  return action && declarations.get(action.effect)
}

export function projectCapabilities(registry: AffordanceRegistry, archive: CapabilityArchive) {
  const { entities } = registry.snapshot()
  for (const item of archive.items) {
    const { binding, definition: def } = item
    if (registry.get(def.id) || bindingProblem(archive, item, entities)) continue
    // The synchronous room executor must not claim a successful Worker run.
    // Both the planner and the compute drawer use the asynchronous adapter.
    const effect = (): never => {
      throw Error('请在本地计算或房间指令中运行此能力')
    }
    declarations.set(effect, def)
    registry.attachAffordance(binding.targetId, {
      id: def.id,
      title: def.title.zh.trim() || def.id,
      verbs: [...new Set([def.title.en, ...def.verbs].map((v) => v.trim()))].filter(
        (v) => v.length > 0 && v.length <= 48,
      ),
      reach: false,
      params: z.strictObject({}),
      effect,
    })
  }
}
