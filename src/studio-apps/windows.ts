import { assemblySchema, compileAssembly } from '../composer/assembly'
import type { HabitatSpec } from '../composer/habitat'
import type { WorldIR } from '../world-ir/ir'
import { revisedTemplate, reviseDesign } from '../world-ir/design-change'
import { packTemplate } from '../world-ir/design-template'
import { placeTemplate } from '../world-ir/template-placement'
import { attachInput } from '../../plugins/material-depth-interior'
import { openRoom } from '../../plugins/material-depth-interior/archive'
import { readPack } from '../../plugins/material-depth-interior/store'
import { totals, type Decision } from './bridge'

/** An editable repeat series has one slot. Derive its storey and frontage
 * from evaluated dimensions, never from an example's title or step ids. */
export function glassSlots(spec: HabitatSpec) {
  return (spec.widgets ?? []).flatMap((w) => {
    if (w.type !== 'assembly' || w.shared || w.asset) return []
    const config = assemblySchema.parse(w.config)
    const compiled = compileAssembly(config)
    const panes = compiled.steps.slice(0, compiled.progress).flatMap((step) =>
      step.pieces.flatMap((p) => {
        if (p.finish !== 'glass' || p.shape !== 'box') return []
        const [x, h, z] = p.size
        if (h <= Math.min(x, z)) return []
        const width = Math.max(x, z)
        return [
          {
            id: w.id + '/' + step.id,
            owner: w.id,
            step: step.id,
            title: step.title,
            area: width * h,
            at: p.at,
            span: width,
            height: h,
            base: p.at[1] - h * 0.5,
            uri: p.interior,
          },
        ]
      }),
    )
    const slots = new Map<string, (typeof panes)[number]>()
    for (const pane of panes) {
      const prior = slots.get(pane.id)
      slots.set(
        pane.id,
        prior
          ? {
              ...(pane.span > prior.span ? pane : prior),
              area: pane.area + prior.area,
              span: prior.span + pane.span,
            }
          : pane,
      )
    }
    const sorted = [...slots.values()].sort((a, b) => a.base - b.base || b.area - a.area)
    let floor = 0,
      last = -Infinity
    return sorted.map((s) => {
      if (s.base - last > Math.max(0.25, s.height * 0.57)) {
        floor++
        last = s.base
      }
      return { ...s, floor, label: floor + ' 层 · ' + s.title + ' · ' + s.span.toFixed(1) + ' m' }
    })
  })
}
export type Pane = ReturnType<typeof glassSlots>[number]
export async function attachRoom(spec: HabitatSpec, ir: WorldIR, raw: unknown, turns: Decision[]) {
  const { packUri, targetWindowIds, exposure, glassReflectivity } = attachInput.parse(raw)
  const bytes = await readPack(packUri)
  await openRoom(bytes, packUri)
  const selected = glassSlots(spec).filter((s) => targetWindowIds.includes(s.id))
  const first = selected[0]
  if (
    !first ||
    selected.length !== targetWindowIds.length ||
    selected.some((x) => x.owner !== first.owner)
  )
    throw Error('请选择同一对象的有效窗面。')
  const item = spec.widgets!.find((w) => w.id === first.owner)!
  const config = assemblySchema.parse(item.config)
  const steps = config.design.steps
    .filter((s) => selected.some((p) => p.step === s.id))
    .map((step) => ({
      ...step,
      pieces: step.pieces.map((p) =>
        p.finish !== 'glass' || (p.shape ?? 'box') !== 'box'
          ? p
          : {
              ...p,
              interior: packUri,
              exposure: exposure ?? 1,
              glassReflectivity: glassReflectivity ?? 0.17,
            },
      ),
    }))
  const { revised } = reviseDesign(config, {
    format: 'forma.design-change/1',
    summary: '更换窗内空间',
    removeSteps: [],
    removeComponents: [],
    removeParameters: [],
    parameters: [],
    components: [],
    steps,
  })
  const credit = turns.length
    ? {
        source: 'ai_generated' as const,
        attribution: 'Forma · Apple Foundation Models',
        generation: totals(turns),
      }
    : { source: 'author_supplied' as const, attribution: 'Forma · 现场选用' }
  const edited = revisedTemplate(revised, item.title ?? item.id, credit)
  const pkg = await packTemplate(edited)
  const next = await placeTemplate(ir, spec, first.owner, { pkg, via: credit.source })
  return { ...next, slot: first, uri: packUri }
}
