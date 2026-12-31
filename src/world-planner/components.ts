import { z } from 'zod'
import { widgetConfig, type HabitatSpec } from '../composer/habitat'
import { componentPrograms } from '../plugins/registry'
import type { ComponentProgram } from '../plugins/types'
import { plugins } from '../plugins/catalog'
import { AffordanceRegistry, componentId, componentSnapshot, executeAction } from '../world-query'
import { componentRequest } from './language'
import { offlinePlan } from './offline'

/** The clock is a live observation. Saving a project never saves clock authority. */
export function componentWorld(spec: HabitatSpec, minutes: number) {
  return componentSnapshot(spec, [
    {
      id: 'solar-clock',
      kind: 'clock',
      instanceOf: 'asset://world/clock@1',
      labels: { zh: '日照时钟', en: 'solar clock' },
      aliases: { zh: [], en: [] },
      tags: [],
      position: [0, 0, 0],
      bounds: [0.001, 0.001, 0.001],
      state: { minutes },
      capabilities: [],
      relations: [],
    },
  ])
}

export function componentOffers(spec: HabitatSpec) {
  return (spec.widgets ?? []).flatMap((w) => {
    const ext = plugins.widgets.get(w.type)
    if (!ext?.programs && !ext?.programsFor) return []
    const config = ext.programsFor ? widgetConfig(w, spec.widgets) : undefined
    const extra = ext.programsFor
      ? (componentPrograms.parse(ext.programsFor(config)) as ComponentProgram[])
      : []
    const params = extra.length && ext.assembly ? ext.assembly.read(config).parameters : ext.parameters
    return [...(ext.programs ?? []), ...extra].flatMap((entry) => {
      const param = params?.find((p) => p.key === entry.parameter)
      if (param?.kind !== 'range' || param.key === w.shared?.field) return []
      return [
        {
          owner: w.id,
          name: w.title ?? ext.title,
          type: w.type,
          entry,
          param,
          target: componentId(w.id, entry.part),
          action: entry.action,
          constraint: entry.constraint,
        },
      ]
    })
  })
}
export type ComponentOffer = ReturnType<typeof componentOffers>[number]

export function componentRegistry(spec: HabitatSpec, minutes: number) {
  const registry = new AffordanceRegistry(componentWorld(spec, minutes))
  const offers = componentOffers(spec)
  for (const { entry, action } of offers) {
    if (registry.get(action)) continue
    registry.register({
      id: action,
      title: entry.title,
      verbs: entry.verbs,
      reach: false,
      params: z.strictObject({ value: z.int() }),
      effect: ({ target }, { value }) => {
        const live = offers.find((o) => o.target === target.id && o.action === action)
        if (!live) throw Error('stale_target')
        const { min, max, step } = live.param
        if (value < min || value > max || (value - min) % step !== 0) throw Error('invalid_output')
        return {
          changes: [{ id: target.id, state: { ...target.state, [live.entry.stateKey]: value } }],
        }
      },
    })
  }
  return { registry, offers }
}

/** The same offline planner and action grammar serve each registered widget. */
export function planComponentIntent(
  spec: HabitatSpec,
  minutes: number,
  request: string,
  selected: string,
) {
  const { registry, offers } = componentRegistry(spec, minutes)
  const { focus, minimum, offer } = componentRequest(request, registry, selected, offers)
  const plan = offlinePlan({ focus: [focus], candidates: new Map() }, registry)
  const [step] = plan.steps
  if (step.op !== 'act' || step.target !== offer.target || step.action !== offer.action)
    throw Error('计划未能定位动作')
  const device = offers.find((o) => o === offer)!
  return { device, minimum, plan }
}

export function projectComponentAction(
  spec: HabitatSpec,
  device: ComponentOffer,
  value: number,
  minutes: number,
) {
  const { registry, offers } = componentRegistry(spec, minutes)
  const live = offers.find(
    (o) =>
      o.target === device.target &&
      o.entry.id === device.entry.id &&
      o.entry.parameter === device.entry.parameter &&
      o.action === device.action,
  )
  if (!live) throw Error('stale_target')
  const result = executeAction(registry, {
    target: live.target,
    action: live.action,
    params: { value },
  })
  if (result.status !== 'ok') throw Error(result.reason)
  const widget = spec.widgets!.find((w) => w.id === live.owner)!
  const data = widget.config ?? {}
  if (typeof data !== 'object' || Array.isArray(data)) throw Error('invalid_input')
  const editor = plugins.widgets.get(widget.type)?.assembly
  const next = result.entity.state[live.entry.stateKey]
  widget.config = editor
    ? z
        .json()
        .parse(
          editor.edit(widgetConfig(widget, spec.widgets), {
            values: { [live.param.key]: Number(next) },
          }),
        )
    : { ...data, [live.param.key]: next }
  widgetConfig(widget, spec.widgets)
}
