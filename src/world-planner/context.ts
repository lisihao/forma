import { plugins } from '../plugins/runtime'
import { ensureTools } from '../plugins/activation'
import { z } from 'zod'
import type { AssetHub } from '../assets-hub/store'
import type { WorldIR } from '../world-ir/ir'
import { queryWorld, type AffordanceRegistry } from '../world-query'
import { analyze } from './language'
import { findAssets, type AssetCandidate } from './inventory'
import { computeDefinition } from '../world-capabilities/registry'

export const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength
export type PlanningContext = Awaited<ReturnType<typeof buildContext>>

/** Only slice crosses the model boundary. The reference IR is measured locally and discarded. */
export async function buildContext(
  registry: AffordanceRegistry,
  request: string,
  reference: WorldIR,
  hub?: AssetHub,
  choice?: string,
) {
  const world = registry.snapshot()
  const focus = analyze(request, registry)
  const actions = new Set(focus.flatMap((f) => f.verbs))
  const candidates = new Map<string, AssetCandidate[]>()
  for (const { term } of focus) {
    if (!term || candidates.has(term)) continue
    const matches = await findAssets(term, hub)
    const present = matches.flatMap((m) => world.entities.filter((e) => e.instanceOf === m.uri))
    if (present.length) {
      for (const f of focus.filter((f) => f.term === term)) {
        f.ids = present.map((e) => e.id)
        f.term = undefined
        f.scopes.push(...f.ids)
        f.query = true
        f.missingDestination = false
      }
    } else candidates.set(term, matches.slice(0, 8))
  }
  if (choice) {
    const group = focus.find((f) => f.ids.length > 1 && f.ids.includes(choice))
    const asset = [...candidates.entries()].find(
      ([, rows]) => rows.length > 1 && rows.some((r) => r.uri === choice),
    )
    if (group) {
      group.scopes = group.scopes.filter((id) => !group.ids.includes(id) || id === choice)
      group.ids = [choice]
    } else if (asset)
      candidates.set(
        asset[0],
        asset[1].filter((r) => r.uri === choice),
      )
    else throw Error('候选已改变，请重新查询')
  }
  const ids = new Set(focus.flatMap((f) => f.scopes))
  const definitions = registry.list().filter((d) => {
    const applicable = world.entities.some(
      (e) => ids.has(e.id) && (e.capabilities.includes(d.id) || d.attachTo?.includes(e.id)),
    )
    return applicable && (!actions.size || actions.has(d.id))
  })
  for (const d of definitions) if (d.controls) ids.add(d.controls)
  if (ids.size > 16) throw Error('匹配物件过多，请补充位置或名称')
  const entities = [...ids].sort().map((id) => {
    const [e] = queryWorld(world, { id })
    const on = e.relations.find((r) => r.kind === 'on')?.targetId
    const near = e.relations
      .filter((r) => r.kind === 'near' && ids.has(r.targetId))
      .map((r) => r.targetId)
    return {
      id,
      name: e.labels.zh,
      kind: e.kind,
      position: e.position,
      state: e.state,
      ...(on && { on }),
      ...(near.length && { near }),
      can: e.capabilities.filter((key) => definitions.some((d) => d.id === key)),
    }
  })
  const capabilities = definitions.map((d) => {
    const { $schema: _dialect, ...params } = z.toJSONSchema(d.params, { io: 'input' })
    const compute = computeDefinition(d)
    return {
      id: d.id,
      title: d.title,
      reach: d.reach,
      params,
      ...(compute && {
        verbs: compute.verbs,
        applicability: compute.applicability,
        io: compute.io,
        allowedEffects: compute.allowedEffects,
      }),
      ...(d.attachTo && { attachTo: d.attachTo.filter((id) => ids.has(id)) }),
      ...(d.controls && { controls: d.controls }),
    }
  })
  const assets = [...new Map([...candidates.values()].flat().map((e) => [e.uri, e])).values()]
  const unavailable = [...candidates].filter(([, rows]) => !rows.length).map(([name]) => name)
  const widgets = reference.objects.flatMap((o) => (o.kind === 'widget' ? [o.type] : []))
  await ensureTools(widgets)
  const aiManifest = plugins.aiManifest({ widgets })
  const slice = {
    ...(aiManifest.length && { aiManifest }),
    actor: world.actor,
    entities,
    capabilities,
    assets,
    ...(unavailable.length && { unavailable }),
  }
  const sliceBytes = jsonBytes(slice)
  if (sliceBytes > 16_384) throw Error('局部上下文过大，请缩小查询范围')
  return { slice, focus, candidates, sliceBytes, fullWorldIRBytes: jsonBytes(reference) }
}
