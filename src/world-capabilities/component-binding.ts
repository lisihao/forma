import { readHabitat, type HabitatSpec } from '../composer/habitat'
import { editHabitat, previewHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { componentId, createReadAccess, queryWorld } from '../world-query'
import {
  componentWorld,
  projectComponentAction,
  type ComponentOffer,
  type planComponentIntent,
} from '../world-planner/components'
import { compileSkill } from '../world-skills/schema'
import { matchesSkillEvent } from '../world-skills/execution'
import { bindingFor, sameData, type CapabilityItem } from './schema'
import { bindingProblem } from './registry'
import { readArchive, writeArchive } from './targets'
import { createActionProgram } from './action-program'
import { buildActionPackage } from './parametric-package'

export type ComponentPlan = ReturnType<typeof planComponentIntent>
export type ComponentGrant = Awaited<ReturnType<typeof authorizeComponent>>
export type ComponentResult = Awaited<ReturnType<ComponentGrant['propose']>>
export const bindingOf = (spec: HabitatSpec, d: ComponentOffer) =>
  spec.automation?.capabilities.items.find(
    ({ binding: b }) => b.instanceScoped && b.targetId === d.owner && b.capabilityId === d.entry.id,
  )
export function savedMinimum(spec: HabitatSpec, d: ComponentOffer) {
  const id = bindingOf(spec, d)?.binding.id
  const [step] = spec.automation?.skills.items.find((s) => s.id === id)?.steps ?? []
  return step?.op === 'act' && typeof step.params?.minimum === 'number'
    ? step.params.minimum
    : undefined
}

/** Grant read access only to the device's published dependency list. A
 * capability package never sees object identity, the graph or a write token. */
export async function authorizeComponent(
  session: StudioSession,
  request: ComponentPlan,
  time: () => number,
  signal: AbortSignal,
) {
  const { device, minimum, plan } = request
  const { entry, owner, param, target } = device
  const revision = session.revision
  const current = () => readHabitat(session.current).spec
  const spec = current()
  const archive = readArchive(spec)
  const prior = bindingOf(spec, device)
  const original = archive?.items.find(
    (item) =>
      item.binding.instanceScoped &&
      item.definition.id === entry.id &&
      item.definition.applicability.entityKinds.includes(device.type),
  )
  const pkg =
    original ??
    (await buildActionPackage({
      ...entry.recipe,
      id: entry.id,
      title: entry.title,
      verbs: entry.verbs,
      entityKind: device.type,
    }))
  signal.throwIfAborted()
  if (revision !== session.revision || session.status !== 'idle') throw Error('stale_preview')
  const generation = archive?.targets.find((t) => t.id === owner)?.generation ?? 1
  const item: CapabilityItem = prior ?? {
    binding: bindingFor(pkg.definition, owner, generation, true),
    definition: pkg.definition,
    artifact: pkg.artifact,
    verification: pkg.verification,
  }
  const skill = compileSkill(
    item.binding.id,
    { steps: plan.steps.map((step) => ({ ...step, params: { minimum } })) },
    {
      trigger: {
        type: 'entity_state_changed',
        target: entry.signal.target,
        field: entry.signal.field,
        to: '*',
      },
    },
  )
  const snapshot = () => componentWorld(current(), time())
  const initial = snapshot()
  if (prior && archive && bindingProblem(archive, prior, initial.entities)) throw Error('stale_target')
  const reads = createReadAccess(snapshot)
  const program = createActionProgram(snapshot, () => session.revision)
  const dependencies = entry.reads.map(({ part, fields }) => ({
    key: part ?? 'root',
    id: part ? componentId(owner, part) : owner,
    fields,
  }))
  dependencies.push({ key: 'signal', id: entry.signal.target, fields: [entry.signal.field] })
  const primary = dependencies.find((r) => r.id === target)
  if (!primary) throw Error('unpublished_input')
  for (const { key, id, fields } of dependencies) {
    if (
      key !== 'signal' &&
      key !== 'root' &&
      !queryWorld(initial, { id, relation: { kind: 'partOf', targetId: owner } }).length
    )
      throw Error('stale_target')
    reads.grant(key, id, fields)
  }
  program.grant({
    targetId: target,
    action: entry.action,
    fields: primary.fields,
    parameter: param.key,
    min: param.min,
    max: param.max,
    step: param.step,
  })
  const inputs = () =>
    dependencies.filter((d) => d.key !== 'signal').map((d) => reads.read(d.key, d.id, d.fields))
  const approvedInputs = inputs()
  const inputsChanged = () => !sameData(approvedInputs, inputs())
  function revoke() {
    for (const d of dependencies) reads.revoke(d.key)
    program.revoke()
  }
  signal.addEventListener('abort', revoke, { once: true })
  function valid(next: HabitatSpec) {
    const data = next.automation
    return (
      !!data &&
      !bindingProblem(data.capabilities, item, componentWorld(next, time()).entities) &&
      sameData(bindingOf(next, device), item) &&
      sameData(
        data.skills.items.find((s) => s.id === skill.id),
        skill,
      )
    )
  }
  function install(next: HabitatSpec) {
    const a = readArchive(next) ?? { version: 1, items: [], targets: [] }
    if (!prior) {
      if (!a.targets.some((r) => r.id === owner))
        a.targets.push({ id: owner, present: true, generation })
      a.items.push(item)
    }
    writeArchive(next, a)
    const library = next.automation!.skills
    library.items = library.items.filter((s) => s.id !== skill.id)
    library.items.push(skill)
  }
  async function propose() {
    const at = time()
    const start = performance.now()
    let table: ReturnType<typeof entry.measure> | undefined
    const proposal = await program.propose(item, (primaryValues) => {
      const facts: Parameters<typeof entry.measure>[0] = Object.create(null)
      for (const { key, id, fields } of dependencies) {
        if (id === target) {
          facts[key] = primaryValues
          continue
        }
        const result = reads.read(key, id, fields)
        if (result.status !== 'ok') throw Error(result.status)
        facts[key] = result.values
      }
      table = entry.measure(facts)
      return [
        Number(table.active),
        table.fallback,
        minimum,
        ...table.candidates.flatMap((c) => [c.value, c.score, c.retained]),
      ]
    })
    const match = table?.candidates.find((c) => c.value === proposal.value)
    if (!table || !match || (table.active ? match.retained < minimum : table.fallback !== match.value))
      throw Error('unsafe_proposal')
    if (time() !== at) throw Error('stale_preview')
    return {
      ...match,
      active: table.active,
      elapsedMs: performance.now() - start,
      at,
      commit(apply: (value: number) => void) {
        if (time() !== at) throw Error('stale_preview')
        proposal.commit(apply)
      },
    }
  }
  return { device, item, skill, valid, revoke, install, propose, inputsChanged, reused: !!original }
}

/** Project to a real StudioSession preview. Only the reviewed revision can commit. */
export async function previewComponent(session: StudioSession, grant: ComponentGrant) {
  const result = await grant.propose()
  if (session.status !== 'idle') throw Error('stale_preview')
  const draft = readHabitat(session.current).spec
  grant.install(draft)
  projectComponentAction(draft, grant.device, result.value, result.at)
  const approval = previewHabitat(session, session.begin(), draft)
  return {
    result,
    accept: () => result.commit(() => session.adopt(approval)),
    cancel: () => {
      if (session.approval === approval) session.cancel()
      grant.revoke()
    },
  }
}

/** Runtime grants are private to a single session. Replay every matching
 * skill from live observations and publish concurrent changes in one turn. */
export function componentEvents(session: StudioSession) {
  const active = new Map<string, ComponentGrant>()
  const stale = new Set<string>()
  let epoch = 0
  function revoke(id?: string) {
    epoch++
    for (const [key, grant] of active)
      if (!id || key === id) {
        grant.revoke()
        active.delete(key)
      }
  }
  function reconcile() {
    if (!active.size) return []
    const spec = readHabitat(session.current).spec
    const changed: string[] = []
    for (const [key, g] of active) {
      if (!g.valid(spec)) revoke(key)
      else if (g.inputsChanged()) {
        revoke(key)
        stale.add(key)
        changed.push(g.device.name)
      }
    }
    return changed
  }
  async function dispatch(before: number, after: number) {
    if (!active.size || session.status !== 'idle' || before === after) return []
    reconcile()
    const ticket = ++epoch,
      revision = session.revision
    const { spec } = readHabitat(session.current)
    const a = componentWorld(spec, before),
      b = componentWorld(spec, after)
    const selected = [...active.values()].filter((g) =>
      matchesSkillEvent(g.skill.trigger, a, b, 'environment'),
    )
    const results = await Promise.all(selected.map((g) => g.propose()))
    if (epoch !== ticket || revision !== session.revision || session.status !== 'idle') return []
    const edits: ComponentGrant[] = []
    for (const [i, result] of results.entries()) {
      const g = selected[i]
      result.commit((value) => {
        if (queryWorld(b, { id: g.device.target })[0]?.state[g.device.entry.stateKey] !== value)
          edits.push(g)
      })
    }
    if (edits.length)
      editHabitat(session, (draft) => {
        for (const g of edits)
          projectComponentAction(draft, g.device, results[selected.indexOf(g)].value, after)
      })
    return selected.map((g, i) => ({ device: g.device, result: results[i] }))
  }
  return {
    enable(g: ComponentGrant) {
      if (!g.valid(readHabitat(session.current).spec)) throw Error('stale_target')
      revoke(g.device.target)
      stale.delete(g.device.target)
      active.set(g.device.target, g)
    },
    has: (id: string) => active.has(id),
    stale: (id: string) => stale.has(id),
    authorized: (id: string) => [...active.values()].some((g) => g.skill.id === id),
    revoke,
    reconcile,
    dispatch,
  }
}
