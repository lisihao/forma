import type { PlanningContext } from './context'
import { parsePlan, PlanRefused, type IntentStep, type Target } from './schema'
import type { AffordanceRegistry } from '../world-query'

/** Resolve verbs against the current registry, not a list of demonstration sentences. */
export function offlinePlan(
  context: Pick<PlanningContext, 'focus' | 'candidates'>,
  registry: AffordanceRegistry,
) {
  const steps: IntentStep[] = []
  const world = registry.snapshot()
  for (const f of context.focus) {
    if (f.term) {
      const matches = context.candidates.get(f.term) ?? []
      if (matches.length && f.destination && f.destination !== 'study_desk')
        throw Error('资产目前只能装配在书桌上，请修改目标位置')
      if (!matches.length) steps.push({ op: 'propose_creation', item: f.term })
      else steps.push({ op: 'assemble_asset', asset: matches[0].uri })
      continue
    }
    const group = f.ids.map((id) => world.entities.find((e) => e.id === id)!)
    if (!group.length) {
      if (f.qualifier)
        throw new PlanRefused({ status: 'not_found', reason: '在指定位置没有找到匹配的物件' })
      steps.push({ op: 'clarify', question: '希望操作哪件物品？请写出名称或实例 ID。' })
      continue
    }
    const [entity] = group
    const target: Target = f.qualifier ? { id: entity.id, ...f.qualifier } : entity.id
    const actions = f.verbs.filter(
      (key) =>
        key !== 'inspect' &&
        (entity.capabilities.includes(key) || registry.get(key)?.attachTo?.includes(entity.id)),
    )
    const action = actions[0]
    if (actions.length > 1 && !registry.get(action)?.controls)
      throw Error('同一段中有多个动作，请用“然后”分开每一步')
    if (f.attach && action) {
      steps.push({ op: 'attach_capability', target, capability: action })
      continue
    }
    if (f.missingDestination && !f.query) {
      steps.push({ op: 'clarify', question: '要移到哪个表面？请补充目标位置。' })
      continue
    }
    if (!action) {
      if (f.query && !f.taskIntent && !f.attach && f.desired === undefined) {
        steps.push({ op: 'query', target })
        continue
      }
      throw new PlanRefused(
        {
          status: 'missing_capability',
          reason: entity.labels.zh + '没有匹配的动作，也没有可安全挂载的已注册能力。未复制物件。',
        },
        [],
        undefined,
        entity.id,
      )
    }
    const shape = registry.get(action)!.params.shape
    const params: Record<string, string | boolean> = {}
    if (f.destination && 'surfaceId' in shape) params.surfaceId = f.destination
    if (f.desired !== undefined) {
      for (const key of ['on', 'playing']) if (key in shape) params[key] = f.desired
    }
    steps.push({ op: 'act', target, action, params })
  }
  if (!steps.length) throw Error('请写出需要操作的物件和动作')
  return parsePlan({ steps })
}
