import type { AssetHub } from '../assets-hub/store'
import { readHabitat } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { publicHomeCharacter, roomRegistry } from '../habitat/home-runtime'
import { eventRequest } from '../world-skills/language'
import { addSkill } from '../world-skills/library'
import type { WorldIR } from '../world-ir/ir'
import { liveWorldIR } from '../world-ir/source'
import { buildContext, jsonBytes } from './context'
import { commitExecution, prepareExecution, readback } from './executor'
import { modelPlan } from './model'
import { offlinePlan } from './offline'
import type { AssetCandidate } from './inventory'
import { PlanRefused } from './schema'
import { PlannerMeter, type PlannerMode } from './telemetry'
import { queryWorld, type Refusal } from '../world-query'

export type PlannerOptions = {
  mode?: PlannerMode
  hub?: AssetHub
  signal?: AbortSignal
  choice?: string
}
export type IntentResult = Awaited<ReturnType<typeof planIntent>>
export type IntentPreview = Extract<IntentResult, { status: 'ok' }>

/** One request owns one Workspace turn, from lookup to consent. No model retry / fallback. */
export async function planIntent(
  session: StudioSession,
  source: WorldIR,
  request: string,
  options: PlannerOptions = {},
) {
  const mode = options.mode ?? { source: 'offline_rule' }
  const meter = new PlannerMeter(mode)
  const turn = session.status === 'idle' ? session.begin() : undefined
  const abort = () => {
    if (turn) session.cancel(turn)
  }
  const signal = options.signal
  const unlisten = () => signal?.removeEventListener('abort', abort)
  let choices: AssetCandidate[] | undefined
  try {
    if (!turn) throw Error('请先完成当前预览')
    signal?.throwIfAborted()
    signal?.addEventListener('abort', abort, { once: true })
    if (typeof request !== 'string' || !request.trim() || request.length > 500)
      throw Error('请在 500 字以内说明需要操作的物件和动作')
    const current = readHabitat(session.current)
    const registry = roomRegistry(current)
    const event = eventRequest(request, registry)
    if (event) request = event.request
    if (!request.trim()) throw Error('请补充触发时要执行的动作')
    const reference = liveWorldIR(source, current.spec, current.spec.meta.skin)
    reference.world.character = publicHomeCharacter(reference.world.character)
    meter.measure(0, jsonBytes(reference))
    const context = await buildContext(registry, request, reference, options.hub, options.choice)
    meter.measure(context.sliceBytes, context.fullWorldIRBytes)
    turn.signal.throwIfAborted()
    // A model cannot turn a non-unique local match into authority to pick one.
    const multiple = context.focus.find((f) => f.ids.length > 1)
    choices = [...context.candidates.values()].find((items) => items.length > 1)
    if (multiple || choices) {
      const candidates = multiple?.ids.slice(0, 8)
      const question = multiple ? '有多个匹配的物件，请选一件' : '找到多个可用资产，请选一件'
      throw new PlanRefused({ status: 'ambiguous', reason: question, candidates }, [
        { op: 'clarify', question, candidates },
      ])
    }
    // A bare model ID cannot erase an explicit location constraint on the initial target.
    const first = context.focus[0]
    if (
      first?.qualifier &&
      first.ids.length === 1 &&
      !queryWorld(registry.snapshot(), { id: first.ids[0], ...first.qualifier }).length
    )
      throw new PlanRefused({
        status: 'not_found',
        reason: '指定位置未找到该实例。请检查它现在的位置。',
      })
    const plan =
      mode.source === 'offline_rule'
        ? offlinePlan(context, registry)
        : await modelPlan(mode, request, context.slice, turn.signal, meter)
    const draft = await prepareExecution(
      plan,
      context,
      current,
      reference,
      turn.signal,
      options.hub,
      !!event,
    )
    if (event) {
      addSkill(draft.spec, turn.revision, { steps: draft.steps }, { trigger: event.trigger })
      draft.edited = true
    }
    if (!session.awaiting(turn)) throw Error('请求已过期')
    const telemetry = meter.finish()
    return {
      status: 'ok' as const,
      plan: structuredClone(plan),
      trigger: structuredClone(event?.trigger),
      steps: structuredClone(draft.steps),
      computations: structuredClone(draft.computations),
      telemetry,
      before: readback(draft.before, draft.affected),
      readback: readback(draft.after, draft.affected),
      stance: draft.after.actor.at,
      edited: draft.edited,
      accept() {
        unlisten()
        const result = commitExecution(session, turn, draft)
        return {
          ...result,
          telemetry,
          steps: structuredClone(draft.steps),
          computations: structuredClone(draft.computations),
        }
      },
      cancel() {
        unlisten()
        return session.cancel(turn)
      },
    }
  } catch (error) {
    unlisten()
    abort()
    const reason = error instanceof Error ? error.message : String(error)
    const issue = error instanceof PlanRefused ? error : undefined
    const refusal: Refusal = issue?.detail ?? { status: 'precondition_failed', reason }
    return {
      ...refusal,
      steps: issue?.steps ?? [],
      approach: issue?.approach,
      targetId: issue?.targetId,
      choices,
      telemetry: meter.finish(reason),
    }
  }
}
