import { homeConfig } from '../../plugins/world-co-built-home/config'
import { schedulerBinary, shelfBinary } from '../../plugins/compute-wasm-local/solvers'
import { readHabitat, type HabitatView } from '../composer/habitat'
import { editHabitat, previewHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { roomRegistry } from '../habitat/home-room'
import { plugins } from '../plugins/catalog'
import type { ComputeResult } from './contract'
import {
  bindingFor,
  definition,
  initialState,
  localEntry,
  parameters,
  sameData,
  summary,
  type CapabilityArchive,
  type CapabilityId,
  type CapabilityItem,
  type InstanceState,
  type Parameters,
} from './schema'
import { writeArchive } from './targets'

const current = (session: StudioSession) => readHabitat(session.current)
export function capability(view: HabitatView, id: CapabilityId) {
  const archive = homeConfig(view.spec)?.capabilities
  const item = archive?.items.find((row) => row.definition.id === id)
  if (!item || !archive) return
  const { binding } = item
  const target = archive.targets.find((row) => row.id === binding.targetId)
  const state = view.spec.capabilityState?.items.find((row) => row.bindingId === binding.id)
  const reason = !plugins.compute.get(item.definition.runtime)
    ? '计算插件已停用，绑定休眠'
    : !target?.present || !eligible(view, id, binding.targetId)
      ? '原物件已移除，绑定暂停'
      : target.generation !== binding.targetGeneration
        ? '同名物件已换代，请卸载后重新安装'
        : undefined
  return { item, reason, instanceState: state?.instanceState ?? initialState(id) }
}

function eligible(view: HabitatView, id: CapabilityId, target: string) {
  const entity = roomRegistry(view)
    .snapshot()
    .entities.find((e) => e.id === target)
  if (!entity) return false
  return id === 'scheduler-wasm'
    ? target === 'desk_book' && entity.kind === 'book'
    : target === 'window_shelf' || entity.kind === 'asset'
}

export function installCapability(
  session: StudioSession,
  id: CapabilityId,
  targetId = id === 'scheduler-wasm' ? 'desk_book' : 'window_shelf',
) {
  const view = current(session)
  if (capability(view, id)) throw Error('此能力已经安装')
  if (!plugins.compute.get('wasm-local')) throw Error('计算插件已停用')
  if (!eligible(view, id, targetId)) throw Error('找不到适用的原物件')
  editHabitat(session, (spec) => {
    const archive: CapabilityArchive = homeConfig(spec)?.capabilities ?? {
      version: 1,
      items: [],
      targets: [],
    }
    const target = { id: targetId, generation: 1, present: true }
    const binding = bindingFor(id, targetId, target.generation)
    archive.targets.push(target)
    archive.items.push({ definition: definition(id), binding })
    writeArchive(spec, archive)
    const state = (spec.capabilityState ??= { version: 1, items: [] })
    state.items.push(localEntry(binding))
  })
}

export function removeCapability(session: StudioSession, id: CapabilityId) {
  editHabitat(session, (spec) => {
    const archive = homeConfig(spec)?.capabilities
    const item = archive?.items.find((row) => row.definition.id === id)
    if (!archive || !item) throw Error('未安装此能力')
    archive.items = archive.items.filter((row) => row !== item)
    archive.targets = archive.targets.filter((row) =>
      archive.items.some((i) => i.binding.targetId === row.id),
    )
    writeArchive(spec, archive)
    if (spec.capabilityState) {
      const state = spec.capabilityState
      state.items = state.items.filter((entry) => entry.bindingId !== item.binding.id)
      if (!state.items.length) delete spec.capabilityState
    }
  })
  jobs.get(session)?.get(id)?.abort()
}

const jobs = new WeakMap<StudioSession, Map<CapabilityId, AbortController>>()
export function cancelComputations(session: StudioSession) {
  for (const job of jobs.get(session)?.values() ?? []) job.abort()
}

function inputFor(item: CapabilityItem, chosen: Parameters) {
  if (chosen.dataset === 'local') return chosen.rows
  const sample = item.definition.samples.find((s) => s.key === chosen.dataset)
  return sample?.values
}

// The Worker is a producer, never a writer. A complete vector is returned
// transiently to the caller. The only grant here is one bounded local summary.
function checkedSummary(result: ComputeResult, item: CapabilityItem, input: number[] | null) {
  if (result.status !== 'ok') return summary.parse(result)
  if (
    result.data.type !== 'i32-vector' ||
    !input ||
    result.data.values.length !== 1 + 3 * input[0] ||
    result.effects.length !== 1 ||
    !item.binding.allowedEffects.includes(result.effects[0].type)
  )
    throw Error('计算结果与授权契约不符')
  return summary.parse({ status: result.status, cost: result.data.values[0] })
}

/** Await without holding a Studio turn. Only a still-current, enabled binding
 * may publish its input, revision and summary together. Undo/redo changes the
 * Studio epoch even when it restores a byte-identical declaration. */
export async function runCapability(
  session: StudioSession,
  id: CapabilityId,
  selection?: unknown,
): Promise<ComputeResult> {
  return compute(session, id, selection, 'confirm')
}

async function compute(
  session: StudioSession,
  id: CapabilityId,
  selection: unknown,
  mode: 'confirm' | 'display',
): Promise<ComputeResult> {
  const live = capability(current(session), id)
  if (!live) throw Error('未安装此能力')
  if (live.reason) throw Error(live.reason)
  if (session.status !== 'idle') throw Error('请先结束当前预览')
  const { item, instanceState } = live
  const active = jobs.get(session) ?? new Map<CapabilityId, AbortController>()
  jobs.set(session, active)
  active.get(id)?.abort()
  const { revision } = session
  const controller = new AbortController()
  active.set(id, controller)
  const { definition: def, binding } = item
  const adapter = plugins.compute.get(def.runtime)
  try {
    // Even an invalid submission supersedes an older Worker. Discard the
    // rejected bytes and leave no previous queue eligible for automatic use.
    const parsed = parameters.safeParse(selection === undefined ? instanceState.parameters : selection)
    const input = parsed.success ? inputFor(item, parsed.data) : undefined
    const chosen: Parameters =
      parsed.success && input !== undefined ? parsed.data : { dataset: 'local', rows: null }
    const result: ComputeResult =
      input === undefined
        ? { status: 'invalid_input' }
        : await plugins.compute.run(
            def.runtime,
            {
              binary: id === 'scheduler-wasm' ? schedulerBinary : shelfBinary,
              digest: def.digest,
              budget: def.budget,
              input,
              allowedEffects: binding.allowedEffects,
            },
            controller.signal,
          )
    controller.signal.throwIfAborted()
    if (
      session.status !== 'idle' ||
      revision !== session.revision ||
      adapter !== plugins.compute.get(def.runtime)
    )
      throw Error('本次计算已过期')
    const next: InstanceState = {
      parameters: chosen,
      inputVersion: instanceState.inputVersion + Number(!sameData(chosen, instanceState.parameters)),
      lastResult: checkedSummary(result, item, input ?? null),
    }
    if (mode === 'confirm' && !sameData(next, instanceState)) {
      const { spec } = current(session)
      const local = (spec.capabilityState ??= { version: 1, items: [] })
      const entry = localEntry(binding, next)
      const index = local.items.findIndex((row) => row.bindingId === binding.id)
      if (index < 0) local.items.push(entry)
      else local.items[index] = entry
      session.adopt(previewHabitat(session, session.begin(), spec))
    }
    return result
  } finally {
    if (active.get(id) === controller) active.delete(id)
  }
}

type BookListener = (result: ComputeResult | Error) => void
const listeners = new WeakMap<StudioSession, BookListener>()
export function listenForBook(session: StudioSession, notify: BookListener) {
  listeners.set(session, notify)
  return () => listeners.delete(session)
}

/** Only a published rising edge dispatches. Opening the archive, importing a
 * draft, undo and redo never pass through this path. */
export function bookOpened(session: StudioSession) {
  if (jobs.get(session)?.has('scheduler-wasm')) return
  const live = capability(current(session), 'scheduler-wasm')
  if (!live || live.reason || live.item.binding.trigger !== 'book-open') return
  const notify = listeners.get(session)
  // An automatic display must not add a second undo edge or invalidate a
  // planner inverse. Only the confirmation action persists inputs and summaries.
  return compute(session, 'scheduler-wasm', undefined, 'display').then(
    (result) => notify?.(result),
    (error) => {
      if (error instanceof Error && error.name !== 'AbortError') notify?.(error)
    },
  )
}
