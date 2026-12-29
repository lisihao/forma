import { homeConfig } from '../../plugins/world-co-built-home/config'
import type { AssetHub } from '../assets-hub/store'
import { readHabitat, type HabitatView } from '../composer/habitat'
import { previewHabitat } from '../composer/habitat-session'
import type { StudioSession, Turn } from '../composer/studio'
import { projectRoom, roomRegistry } from '../habitat/home-room'
import type { WorldIR } from '../world-ir/ir'
import { distance, executeAction, queryWorld, type Refusal, type WorldSnapshot } from '../world-query'
import { adoptRoom } from '../world-skills/execution'
import type { PlanningContext } from './context'
import { assembleCandidate, type AssetCandidate } from './inventory'
import { PlannerMeter, type PlannerTelemetry } from './telemetry'
import { parsePlan, PlanRefused, type IntentStep, type Target } from './schema'
import { computeDefinition } from '../world-capabilities/registry'
import { previewCapability } from '../world-capabilities/runtime'

export type BoundStep = Exclude<IntentStep, { op: 'clarify' | 'propose_creation' }> & {
  target: string
  source?: AssetCandidate['source']
}
export type Readback = ReturnType<typeof queryWorld>
export const readback = (world: WorldSnapshot, ids: Iterable<string>) =>
  [...new Set(ids)].flatMap((id) => queryWorld(world, { id }))
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function bind(world: WorldSnapshot, target: Target, scope: Set<string>) {
  const rows = queryWorld(world, {
    ...(typeof target === 'string' ? { id: target } : target),
    limit: 8,
  })
  if (!rows.length)
    throw new PlanRefused({
      status: 'not_found',
      reason: '指定位置或查询条件下未找到物件，未创建副本。',
    })
  if (rows.length > 1)
    throw new PlanRefused({
      status: 'ambiguous',
      reason: '请指定一件物品',
      candidates: rows.map((e) => e.id),
    })
  if (!scope.has(rows[0].id)) throw Error('计划引用了本次查询范围以外的实例')
  return rows[0]
}

function instanceId(world: WorldSnapshot, asset: string) {
  const slug = asset.split('/').at(-1)!.split('@')[0].replaceAll('-', '_')
  const stem = 'item_' + slug.slice(0, 14)
  let id = stem
  for (let i = 2; world.entities.some((e) => e.id === id); i++) id = stem + '_' + i
  return id
}

/** Every step runs against the preceding draft. No scene, session or undo record is
 * published until commit. The model cannot supply code, an effect, a pose or a patch. */
export async function prepareExecution(
  input: unknown,
  context: PlanningContext,
  current: HabitatView,
  source: WorldIR,
  signal: AbortSignal,
  hub?: AssetHub,
  deferred = false,
) {
  const { steps } = parsePlan(input)
  const scope = new Set(context.slice.entities.map((e) => e.id))
  const view = { ...current, spec: structuredClone(current.spec) }
  let registry = roomRegistry(view)
  const before = registry.snapshot()
  const bindings = homeConfig(view.spec)?.entities?.bindings?.slice() ?? []
  const bound: BoundStep[] = []
  const affected = new Set<string>()
  const computations: {
    target: string
    action: string
    title: string
    metric: string
    status: string
    cost?: number
  }[] = []
  let edited = false
  const refused = (detail: Refusal, approach?: string): never => {
    throw new PlanRefused(detail, steps, approach)
  }
  const attach = (target: string, capability: string) => {
    const def = registry.get(capability)
    if (
      !def?.attachTo?.includes(target) ||
      !context.slice.capabilities.some((d) => d.id === capability && d.attachTo?.includes(target))
    )
      return refused({
        status: 'missing_capability',
        reason: target + ' 没有可挂载的已注册能力 ' + capability + '。未复制物件。',
      })
    registry.attachAffordance(target, capability)
    if (capability !== 'lamp_remote') bindings.push({ target, capability })
    bound.push({ op: 'attach_capability', target, capability })
    edited = true
  }
  for (const step of steps) {
    signal.throwIfAborted()
    const world = registry.snapshot()
    if (step.op === 'clarify') {
      if (step.candidates?.some((id) => !scope.has(id))) throw Error('确认列表包含范围外实例')
      return refused({ status: 'ambiguous', reason: step.question, candidates: step.candidates })
    }
    if (step.op === 'propose_creation') {
      if (context.slice.assets.length) throw Error('已有可复用的资产，不可跳过装配而新建')
      if (!context.candidates.has(step.item)) throw Error('创作对象没有经过本次查库，已拒绝')
      return refused({
        status: 'not_found',
        reason: '现场和可用资产库都未找到「' + step.item + '」。仅保留创作建议，尚未生成或安装。',
      })
    }
    if (step.op === 'assemble_asset') {
      if (deferred) throw Error('请先装配物件，再保存事件规则')
      const candidate = context.slice.assets.find((m) => m.uri === step.asset)
      if (!candidate) throw Error('未提供或未核验的本地资产')
      if (world.entities.some((e) => e.instanceOf === step.asset))
        throw Error('这件物品已在场，不能重复装配')
      const target = instanceId(world, step.asset)
      view.spec = await assembleCandidate(view.spec, source, candidate, target, hub)
      signal.throwIfAborted()
      registry = roomRegistry(view)
      const [added] = queryWorld(registry.snapshot(), { id: target })
      if (added?.instanceOf !== step.asset) throw Error('装配后未找到对应实例')
      scope.add(target)
      affected.add(target)
      bound.push({ ...step, target, source: candidate.source })
      edited = true
      continue
    }
    const entity = bind(world, step.target, scope)
    const target = entity.id
    affected.add(target)
    if (step.op === 'query') {
      bound.push({ op: 'query', target })
      continue
    }
    if (step.op === 'attach_capability') attach(target, step.capability)
    else {
      const { action, params } = step
      const compute = computeDefinition(registry.get(action))
      if (compute && !entity.capabilities.includes(action))
        return refused({ status: 'missing_capability', reason: '该物件没有绑定此计算能力' })
      if (!entity.capabilities.includes(action)) attach(target, action)
      if (!context.slice.capabilities.some((d) => d.id === action))
        return refused({ status: 'missing_capability', reason: '本次查询没有提供能力 ' + action })
      if (typeof params?.surfaceId === 'string' && !scope.has(params.surfaceId))
        throw Error('目标表面不在本次查询范围内')
      if (compute) {
        if (deferred) throw Error('本地计算暂不支持保存为事件规则')
        const parsed = registry.get(action)!.params.safeParse(params ?? {})
        if (!parsed.success)
          return refused({ status: 'precondition_failed', reason: parsed.error.issues[0].message })
        const result = await previewCapability(view, action, target, signal)
        signal.throwIfAborted()
        computations.push({
          target,
          action,
          title: compute.title.zh,
          metric: compute.io.metricLabel.zh,
          status: result.status,
          ...(result.status === 'ok' && { cost: result.data.values[0] }),
        })
        bound.push({ ...step, target })
        continue
      }
      // At authoring time validate the registered contract, never simulate a future
      // event against today's reach or state. Only the reviewed grants are installed.
      if (deferred) {
        const def = registry.get(action)!
        const parsed = def.params.safeParse(params ?? {})
        if (!parsed.success)
          return refused({ status: 'precondition_failed', reason: parsed.error.issues[0].message })
        if (def.controls) affected.add(def.controls)
        bound.push({ ...step, target })
        if (edited) registry = projectRoom(view, registry, bindings)
        continue
      }
      const result = executeAction(registry, { target, action, params })
      if (result.status !== 'ok') {
        if (result.status !== 'unreachable') return refused(result)
        const d = distance(world.actor.origin, entity.position)
        const reason =
          '当前站位 ' +
          world.actor.at +
          '，距离 ' +
          d.toFixed(2) +
          ' 米，可达 ' +
          world.actor.reach.toFixed(2) +
          ' 米。' +
          (d > world.actor.reach ? '' : result.reason)
        return refused(
          { ...result, reason },
          d > world.actor.reach && entity.capabilities.includes('approach') ? target : undefined,
        )
      }
      for (const e of result.changed) affected.add(e.id)
      if (result.changed.length || result.inverse.stance) edited = true
      bound.push({ ...step, target })
    }
    if (edited) registry = projectRoom(view, registry, bindings)
  }
  const after = registry.snapshot()
  return { steps: bound, before, after, spec: view.spec, edited, affected: [...affected], computations }
}

type Draft = Awaited<ReturnType<typeof prepareExecution>>
export type IntentPatch = {
  direction: 'undo' | 'redo'
  apply(): { inverse: IntentPatch; readback: Readback; telemetry: PlannerTelemetry }
}

/** Workspace holds the exact inverse archive, including widget, geometry pins, ECS,
 * attachments and actor stance. Patches can only consume their own history edge. */
function historyPatch(session: StudioSession, ids: string[], direction: 'undo' | 'redo'): IntentPatch {
  const owner = session.clockIdentity
  const version = session.current.revision
  let consumed = false
  return {
    direction,
    apply() {
      const meter = new PlannerMeter({ source: 'replay' })
      if (
        consumed ||
        session.status !== 'idle' ||
        session.clockIdentity !== owner ||
        session.current.revision !== version ||
        !session[direction]()
      )
        throw Error('逆补丁已过期')
      consumed = true
      return {
        inverse: historyPatch(session, ids, direction === 'undo' ? 'redo' : 'undo'),
        readback: readback(roomRegistry(readHabitat(session.current)).snapshot(), ids),
        telemetry: meter.finish(),
      }
    },
  }
}

export function commitExecution(session: StudioSession, turn: Turn, draft: Draft) {
  if (!session.awaiting(turn)) throw Error('预览已过期，请重新规划')
  if (!same(roomRegistry(readHabitat(session.current)).snapshot(), draft.before)) {
    session.cancel(turn)
    throw Error('场景或能力已变化，请重新规划')
  }
  const affected = new Set(draft.affected)
  if (!draft.edited) session.cancel(turn)
  else {
    const approval = previewHabitat(session, turn, draft.spec)
    try {
      const projected = roomRegistry(readHabitat(session.shown)).snapshot()
      if (!same(projected, draft.after)) throw Error('预览回读与计划不符，未采纳')
      const traces = adoptRoom(session, approval)
      for (const trace of traces) for (const id of trace.changed) affected.add(id)
    } catch (error) {
      if (session.approval === approval) session.cancel()
      throw error
    }
  }
  const current = roomRegistry(readHabitat(session.current)).snapshot()
  return {
    readback: readback(current, affected),
    stance: current.actor.at,
    inverse: draft.edited ? historyPatch(session, [...affected], 'undo') : undefined,
  }
}
