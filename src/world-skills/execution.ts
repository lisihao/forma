import { homeConfig } from '../../plugins/world-co-built-home/config'
import { habitatProject, readHabitat, type HabitatView } from '../composer/habitat'
import { previewHabitat } from '../composer/habitat-session'
import type { Approval, StudioSession } from '../composer/studio'
import { projectRoom, roomRegistry } from '../habitat/home-room'
import { executeAction, queryWorld, type Refusal, type WorldSnapshot } from '../world-query'
import type { CompiledSkill, SkillTrigger } from './schema'

type Binding = { target: string; action: string; on?: string }
export type SkillTrace = {
  id: string
  trigger: SkillTrigger
  status: 'ok' | Refusal['status']
  reason?: string
  steps: Binding[]
  changed: string[]
  elapsedMs: number
  calls: 0
  requests: 0
  inputTokens: 0
  outputTokens: 0
}
type Activity = { count: number; revision?: number; traces: SkillTrace[] }
// Receipts are local and bounded. They are never a trigger source or part of an archive.
const activity = new WeakMap<StudioSession, Activity>()
export function skillActivity(session: StudioSession): Activity {
  return structuredClone(activity.get(session) ?? { count: 0, traces: [] })
}
function record(session: StudioSession, traces: SkillTrace[]) {
  if (traces.length)
    activity.set(session, {
      count: (activity.get(session)?.count ?? 0) + traces.length,
      revision: session.revision,
      traces: structuredClone(traces),
    })
}
function trace(id: string, trigger: SkillTrigger): SkillTrace {
  return {
    id,
    trigger,
    status: 'ok',
    steps: [],
    changed: [],
    elapsedMs: 0,
    calls: 0,
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
  }
}
function refuse(receipt: SkillTrace, { status, reason }: Refusal) {
  receipt.status = status
  receipt.reason = reason
}
function stateOf(world: WorldSnapshot, id: string, field: string) {
  const state = world.entities.find((e) => e.id === id)?.state
  return state && Object.hasOwn(state, field) ? state[field] : undefined
}
function matches(
  t: SkillTrigger,
  before: WorldSnapshot,
  after: WorldSnapshot,
  from?: string,
  to?: string,
) {
  if (t.type === 'skill_invoke') return false
  const a = t.type === 'time_changed' ? from : stateOf(before, t.target, t.field)
  const b = t.type === 'time_changed' ? to : stateOf(after, t.target, t.field)
  return a !== undefined && a !== b && b === t.to && (t.from === undefined || t.from === a)
}

/** A rule owns a disposable draft. A later refusal also discards earlier steps and stance. */
function run(view: HabitatView, skill: CompiledSkill, receipt: SkillTrace) {
  const draft = { ...view, spec: structuredClone(view.spec) }
  const start = performance.now()
  try {
    let registry = roomRegistry(draft)
    const before = registry.snapshot()
    for (const guard of skill.guards) {
      if (queryWorld(before, { ...guard, limit: 2 }).length !== 1)
        return refuse(receipt, { status: 'precondition_failed', reason: '当前房间不满足执行条件' })
    }
    for (const step of skill.steps) {
      const filter = typeof step.target === 'string' ? { id: step.target } : step.target
      const rows = queryWorld(registry.snapshot(), { ...filter, limit: 2 })
      if (!rows.length) return refuse(receipt, { status: 'not_found', reason: '现场没有匹配的物件' })
      if (rows.length > 1)
        return refuse(receipt, { status: 'ambiguous', reason: '现场有多个匹配的物件' })
      const [entity] = rows
      const on = entity.relations.find((r) => r.kind === 'on')?.targetId
      receipt.steps.push({
        target: entity.id,
        action: step.op === 'act' ? step.action : 'query',
        ...(on && { on }),
      })
      if (step.op === 'query') continue
      const result = executeAction(registry, {
        target: entity.id,
        action: step.action,
        params: step.params,
      })
      if (result.status !== 'ok') return refuse(receipt, result)
      if (result.changed.length || result.inverse.stance) registry = projectRoom(draft, registry)
    }
    const after = registry.snapshot()
    if (JSON.stringify(before) === JSON.stringify(after)) return
    receipt.changed = after.entities
      .filter((e, i) => JSON.stringify(e) !== JSON.stringify(before.entities[i]))
      .map((e) => e.id)
    return { draft, before, after }
  } catch (error) {
    refuse(receipt, {
      status: 'precondition_failed',
      reason: error instanceof Error ? error.message : String(error),
    })
  } finally {
    receipt.elapsedMs = performance.now() - start
  }
}

/** Compare settled edges only. FIFO in declaration order, at most one attempt per ID
 * per user operation, even for mutually triggering rules. Rendering never calls this. */
function settle(previous: HabitatView, initial: HabitatView, manual?: CompiledSkill) {
  const config = homeConfig(initial.spec)!
  const items = config.skills!.items
  const pending = new Map<string, CompiledSkill>()
  const enqueue = (before: WorldSnapshot, after: WorldSnapshot, from?: string, to?: string) => {
    for (const skill of items)
      if (skill.enabled && matches(skill.trigger, before, after, from, to)) pending.set(skill.id, skill)
  }
  if (manual) pending.set(manual.id, manual)
  else
    enqueue(
      roomRegistry(previous).snapshot(),
      roomRegistry(initial).snapshot(),
      homeConfig(previous.spec)!.time,
      config.time,
    )
  const traces: SkillTrace[] = []
  let view = initial
  for (const skill of pending.values()) {
    const receipt = trace(skill.id, skill.trigger)
    traces.push(receipt)
    const result = run(view, skill, receipt)
    if (result) {
      view = result.draft
      enqueue(result.before, result.after)
    }
  }
  return { traces, spec: view !== initial ? view.spec : undefined }
}

/** One approval covers the originating edit and all derived effects. Undo, redo,
 * import, preview cancellation and edits to the rule library never dispatch. */
export function adoptRoom(session: StudioSession, approval: Approval, group?: string) {
  let review = approval
  try {
    const current = readHabitat(session.current)
    const rules = homeConfig(current.spec)?.skills?.items
    if (!rules?.some((s) => s.enabled && s.trigger.type !== 'skill_invoke')) {
      session.adopt(review, false, group)
      return []
    }
    if (session.approval !== review) throw Error('房间预览已过期')
    const { traces, spec } = settle(current, readHabitat(session.shown))
    if (spec) review = session.amend(review, habitatProject(spec))
    session.adopt(review, false, traces.length ? undefined : group)
    record(session, traces)
    return traces
  } catch (error) {
    if (session.approval === review) session.cancel()
    throw error
  }
}

export function invokeSkill(session: StudioSession, id: string): SkillTrace {
  const view = readHabitat(session.current)
  const skill = homeConfig(view.spec)?.skills?.items.find((s) => s.id === id)
  const rejected = trace(id, { type: 'skill_invoke' })
  if (!skill) refuse(rejected, { status: 'not_found', reason: '未找到已保存的技能' })
  else if (session.status !== 'idle' || !skill.enabled || skill.trigger.type !== 'skill_invoke')
    refuse(rejected, { status: 'precondition_failed', reason: '请在空闲时运行已启用的手动技能' })
  else {
    const turn = session.begin()
    try {
      const { traces, spec } = settle(view, view, skill)
      if (spec) session.adopt(previewHabitat(session, turn, spec))
      else session.cancel(turn)
      record(session, traces)
      return traces[0]
    } catch (error) {
      session.cancel(turn)
      refuse(rejected, {
        status: 'precondition_failed',
        reason: error instanceof Error ? error.message : String(error),
      })
    }
  }
  record(session, [rejected])
  return rejected
}
