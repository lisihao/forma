import { homeConfig } from '../../plugins/world-co-built-home/config'
import { readHabitat, type HabitatView } from '../composer/habitat'
import { editHabitat, previewHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { roomRegistry } from '../habitat/home-room'
import { plugins } from '../plugins/catalog'
import type { ComputeResult } from './contract'
import type { CapabilityDefinition, CapabilityPackage } from './package-schema'
import { builtin } from './builtins'
import { applicable, bindingProblem, computeDefinition } from './registry'
import { executeProgram, verifyCapabilityPackage } from './verification'
import {
  bindingFor,
  definition,
  initialState,
  localEntry,
  maxCapabilities,
  parameters,
  sameData,
  type CapabilityArchive,
  type CapabilityId,
  type CapabilityItem,
  type InstanceState,
  type Parameters,
} from './schema'
import { readArchive, writeArchive } from './targets'
import { componentSnapshot } from '../world-query/components'

export { verifyCapabilityPackage }
const current = (session: StudioSession) => readHabitat(session.current)
export function capabilitiesFor(view: HabitatView) {
  const archive = readArchive(view.spec)
  if (!archive) return []
  const registry = view.spec.automation ? undefined : roomRegistry(view)
  const { entities } = registry?.snapshot() ?? componentSnapshot(view.spec)
  return archive.items.map((item) => {
    const { binding, definition: def } = item
    const state = view.spec.capabilityState?.items.find((row) => row.bindingId === binding.id)
    const reason = !plugins.compute.get(def.runtime)
      ? '计算插件已停用，绑定休眠'
      : (bindingProblem(archive, item, entities) ??
        (registry && !computeDefinition(registry.get(def.id)) ? '动作名称冲突，绑定暂停' : undefined))
    const targetLabel = entities.find((e) => e.id === binding.targetId)?.labels.zh ?? binding.targetId
    return { item, reason, targetLabel, instanceState: state?.instanceState ?? initialState(def) }
  })
}

export function capability(view: HabitatView, id: CapabilityId) {
  return capabilitiesFor(view).find((row) => row.item.definition.id === id)
}

export function compatibleTargets(view: HabitatView, def: CapabilityDefinition) {
  const snapshot = homeConfig(view.spec) ? roomRegistry(view).snapshot() : componentSnapshot(view.spec)
  return snapshot.entities.filter((entity) => applicable(def, entity))
}

function install(
  session: StudioSession,
  def: CapabilityDefinition,
  targetId: string,
  pkg?: CapabilityPackage,
) {
  const view = current(session)
  const archive: CapabilityArchive = readArchive(view.spec) ?? {
    version: 1,
    items: [],
    targets: [],
  }
  if (archive.items.some((row) => row.definition.id === def.id)) throw Error('此能力已经安装')
  if (archive.items.length >= maxCapabilities) throw Error('已达到 16 项能力上限')
  if (!plugins.compute.get(def.runtime)) throw Error('计算插件已停用')
  const registry = homeConfig(view.spec) ? roomRegistry(view) : undefined
  if (registry?.get(def.id)) throw Error('已有同名房间动作')
  const entity = (registry?.snapshot() ?? componentSnapshot(view.spec)).entities.find(
    (e) => e.id === targetId,
  )
  if (!entity || !applicable(def, entity)) throw Error('找不到适用的原物件')
  const target = archive.targets.find((row) => row.id === targetId)
  if (target && !target.present) throw Error('绑定对象已移除')
  const binding = bindingFor(def, targetId, target?.generation ?? 1)
  const item: CapabilityItem = pkg
    ? { definition: def, binding, artifact: pkg.artifact, verification: pkg.verification }
    : { definition: def, binding }
  if (!target) archive.targets.push({ id: targetId, generation: 1, present: true })
  archive.items.push(item)
  editHabitat(session, (spec) => {
    writeArchive(spec, archive)
    const state = (spec.capabilityState ??= { version: 1, items: [] })
    state.items.push(localEntry(item))
  })
}

export function installCapability(session: StudioSession, id: CapabilityId, targetId?: string) {
  const def = definition(id)
  install(session, def, targetId ?? builtin(id)!.target)
}

export async function installCapabilityPackage(
  session: StudioSession,
  raw: unknown,
  targetId: string,
  signal?: AbortSignal,
) {
  if (session.status !== 'idle') throw Error('请先结束当前预览')
  const { revision } = session
  const pkg = await verifyCapabilityPackage(raw, signal)
  signal?.throwIfAborted()
  if (session.status !== 'idle' || session.revision !== revision)
    throw Error('房间已变化，请重新选择绑定物件')
  install(session, pkg.definition, targetId, pkg)
}

export function removeCapability(session: StudioSession, id: CapabilityId, bindingId?: string) {
  editHabitat(session, (spec) => {
    const archive = readArchive(spec)
    const candidates = archive?.items.filter(
      (row) => row.definition.id === id && (!bindingId || row.binding.id === bindingId),
    )
    if (candidates && candidates.length > 1) throw Error('请选择一个要卸载的绑定')
    const item = candidates?.[0]
    if (!archive || !item) throw Error('未安装此能力')
    if (spec.automation)
      spec.automation.skills.items = spec.automation.skills.items.filter(
        (s) => s.id !== item.binding.id,
      )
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
  if ('rows' in chosen) return chosen.rows
  return item.definition.samples.find((s) => s.key === chosen.dataset)?.values
}

/** A planner draft may read the last locally confirmed input, but never
 * receives permission to change it, choose a different binding or send it. */
export async function previewCapability(
  view: HabitatView,
  id: string,
  targetId: string,
  signal: AbortSignal,
) {
  const live = capability(view, id)
  if (!live || live.item.binding.targetId !== targetId) throw Error('未安装此能力')
  if (live.reason) throw Error(live.reason)
  const { result } = await executeProgram(
    live.item,
    inputFor(live.item, live.instanceState.parameters) ?? null,
    signal,
  )
  return result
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
  const adapter = plugins.compute.get(item.definition.runtime)
  try {
    // Even an invalid submission supersedes an older Worker. Discard the
    // rejected bytes and leave no previous queue eligible for automatic use.
    const parsed = parameters.safeParse(selection === undefined ? instanceState.parameters : selection)
    const input = parsed.success ? inputFor(item, parsed.data) : undefined
    const chosen: Parameters =
      parsed.success && input !== undefined ? parsed.data : { dataset: 'local', rows: null }
    const invalid = { status: 'invalid_input' } as const
    const { result, summary } =
      input === undefined
        ? { result: invalid, summary: invalid }
        : await executeProgram(item, input, controller.signal)
    controller.signal.throwIfAborted()
    if (
      session.status !== 'idle' ||
      revision !== session.revision ||
      adapter !== plugins.compute.get(item.definition.runtime)
    )
      throw Error('本次计算已过期')
    const next: InstanceState = {
      parameters: chosen,
      inputVersion: instanceState.inputVersion + Number(!sameData(chosen, instanceState.parameters)),
      lastResult: summary,
    }
    if (mode === 'confirm' && !sameData(next, instanceState)) {
      const { spec } = current(session)
      const local = (spec.capabilityState ??= { version: 1, items: [] })
      const entry = localEntry(item, next)
      const index = local.items.findIndex((row) => row.bindingId === item.binding.id)
      if (index < 0) local.items.push(entry)
      else local.items[index] = entry
      session.adopt(previewHabitat(session, session.begin(), spec))
    }
    return result
  } finally {
    if (active.get(id) === controller) active.delete(id)
  }
}

type BookListener = (result: ComputeResult | Error, id: string) => void
const listeners = new WeakMap<StudioSession, BookListener>()
export function listenForBook(session: StudioSession, notify: BookListener) {
  listeners.set(session, notify)
  return () => listeners.delete(session)
}

/** Automatic display never creates an extra undo edge or persists results. */
export function dispatchComputation(session: StudioSession, id: string) {
  if (jobs.get(session)?.has(id)) return
  const live = capability(current(session), id)
  if (!live || live.reason) return
  const notify = listeners.get(session)
  return compute(session, id, undefined, 'display').then(
    (result) => notify?.(result, id),
    (error) => {
      if (error instanceof Error && error.name !== 'AbortError') notify?.(error, id)
    },
  )
}
