import { readHabitat } from '../composer/habitat'
import { previewHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { componentWorld } from '../world-planner/components'
import { assemblyTarget, reviseAssembly, reviseAssemblyComponent } from '../world-planner/assembly'
import { createActionProgram } from './action-program'
import { bindingFor, type CapabilityItem } from './schema'
import { readArchive, writeArchive } from './targets'
import { verifyCapabilityPackage } from './verification'
import { sameData } from './schema'
import type { CapabilityPackage } from './package-schema'

/** An ephemeral, explicit grant for one published parameter. The integer ABI
 * uses an explicitly chosen scale in both directions; it never exposes config. */
export async function authorizeParameter(
  session: StudioSession,
  source: CapabilityPackage,
  owner: string,
  component: string | undefined,
  key: string,
  scale: number,
  input: ('value' | number)[],
  signal?: AbortSignal,
) {
  if (session.status !== 'idle') throw Error('stale_preview')
  if (
    !source.artifact ||
    !source.verification ||
    !input.length ||
    input.length > 256 ||
    input.some((v) => v !== 'value' && (!Number.isInteger(v) || v < -2147483648 || v > 2147483647)) ||
    !Number.isInteger(scale) ||
    scale < 1 ||
    scale > 1000000
  )
    throw Error('invalid_scope')
  const mapping = [...input]
  const revision = session.revision
  const verified = await verifyCapabilityPackage(source, signal)
  signal?.throwIfAborted()
  if (session.revision !== revision || session.status !== 'idle') throw Error('stale_preview')
  const spec = readHabitat(session.current).spec
  const archive = readArchive(spec)
  const model = assemblyTarget(spec, owner)
  const parameter = model?.parameters.find((p) => p.key === key)
  if (!model || !parameter) throw Error('stale_target')
  const target = component ? owner + '--' + component : owner
  const graph = () => componentWorld(readHabitat(session.current).spec, 0)
  const entity = graph().entities.find((e) => e.id === target)
  if (
    !entity ||
    !entity.capabilities.includes('set_parameter') ||
    typeof entity.state[key] !== 'number'
  )
    throw Error('stale_target')
  const scaled = (value: number) => {
    const n = value * scale
    if (
      !Number.isSafeInteger(Math.round(n)) ||
      Math.abs(n - Math.round(n)) > 1e-7 ||
      n < -2147483648 ||
      n > 2147483647
    )
      throw Error('invalid_scope')
    return Math.round(n)
  }
  const generation = archive?.targets.find((t) => t.id === owner)?.generation ?? 1
  const item: CapabilityItem = {
    definition: verified.definition,
    artifact: verified.artifact,
    verification: verified.verification,
    binding: bindingFor(verified.definition, owner, generation, true),
  }
  const program = createActionProgram(graph, () => session.revision)
  program.grant({
    targetId: target,
    action: 'set_parameter',
    fields: [key],
    parameter: key,
    min: scaled(parameter.min),
    max: scaled(parameter.max),
    step: scaled(parameter.step),
  })
  let revoked = false
  function revoke() {
    revoked = true
    signal?.removeEventListener('abort', revoke)
    program.revoke()
  }
  signal?.addEventListener('abort', revoke, { once: true })
  if (signal?.aborted) {
    revoke()
    signal.throwIfAborted()
  }
  async function preview() {
    if (revoked) throw Error('unauthorized')
    const proposal = await program.propose(item, (values) =>
      mapping.map((v) => (v === 'value' ? scaled(Number(values[key])) : v)),
    )
    if (session.status !== 'idle') throw Error('stale_preview')
    const draft = readHabitat(session.current).spec
    const value = proposal.value / scale
    if (component) reviseAssemblyComponent(draft, owner, component, { [key]: value })
    else reviseAssembly(draft, owner, { values: { [key]: value } })
    const saved = readArchive(draft) ?? { version: 1 as const, items: [], targets: [] }
    const previous = saved.items.find((v) => v.binding.id === item.binding.id)
    if (
      previous &&
      (!sameData(previous.definition, item.definition) || !sameData(previous.artifact, item.artifact))
    )
      throw Error('binding_conflict')
    if (!previous) {
      saved.items.push(item)
      if (!saved.targets.some((t) => t.id === owner))
        saved.targets.push({ id: owner, generation, present: true })
      writeArchive(draft, saved)
    }
    const approval = previewHabitat(session, session.begin(), draft)
    return {
      value,
      accept() {
        proposal.commit(() => session.adopt(approval))
      },
      cancel() {
        if (session.approval === approval) session.cancel()
        revoke()
      },
    }
  }
  return { preview, revoke, digest: item.definition.digest }
}
