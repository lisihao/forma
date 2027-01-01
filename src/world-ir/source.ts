import { schema as forgeWidget } from '../../plugins/forge-sculta/artifact'
import { liveAssets } from '../assets-hub/objects'
import { comparisonFields } from '../composer/behavior'
import { widgetConfig, type HabitatSpec } from '../composer/habitat'
import { parseWorldIR, type WorldIR } from './ir'

/** Both the editor and the export start with the same settled revision.
 * Keep asset references compact. Never copy packed models into source JSON. */
export function liveWorldIR(source: WorldIR, spec: HabitatSpec, skin: string) {
  const ir = structuredClone(source)
  if (spec.automation) ir.automation = structuredClone(spec.automation)
  else delete ir.automation
  liveAssets(ir, spec)
  // Source follows the same revision as the mounted objects, including undo.
  // Only direct comparisons belong to the World IR v1 grammar.
  ir.laws = spec.envBindings.flatMap((binding) => {
    const original = source.laws.find((law) => law.id === binding.id && law.when === binding.when)
    if (original) return [{ ...original, ...binding }]
    const comparison = comparisonFields(binding.when)
    return comparison ? [{ ...binding, ...comparison }] : []
  })
  ir.world.title = spec.meta.title
  ir.world.skin = skin === 'modern-studio' ? 'modern-atelier' : skin
  ir.world.camera = spec.meta.camera ?? ir.world.camera
  if (spec.character.actor === undefined) delete ir.world.character.actor
  else if (
    spec.character.actor !== 'lin' ||
    (ir.world.character.actor !== undefined && ir.world.character.actor !== 'linlan')
  )
    ir.world.character.actor = spec.character.actor
  if (spec.character.appearance === undefined) delete ir.world.character.appearance
  else ir.world.character.appearance = structuredClone(spec.character.appearance)
  if (spec.character.posture) ir.world.character.posture = { ...spec.character.posture }
  else delete ir.world.character.posture
  ir.domain.ledger = spec.ledger
  ir.domain.tasks = spec.tasks
  if (spec.board) ir.domain.board = spec.board
  else delete ir.domain.board
  ir.domain.budget = spec.meta.budget
  if (ir.domain.monthlyIncome !== undefined || spec.meta.monthlyIncome !== spec.meta.budget)
    ir.domain.monthlyIncome = spec.meta.monthlyIncome
  for (const item of ir.objects) {
    const update = (id: string, container?: { level: number }) => {
      const live = spec.ecs?.find((row) => row.id === id)?.container
      if (live && container) container.level = live.level
    }
    update(item.id, item.ecs?.container)
    item.ecs?.slots?.forEach((slot, i) => update(item.id + '/' + i, slot.container))
    if (item.kind !== 'widget') {
      const widget = spec.widgets?.find((w) => w.id === item.id && w.type === 'forge')
      if (widget) {
        const { partEdits } = forgeWidget.parse(widgetConfig(widget, spec.widgets))
        if (partEdits) item.partEdits = partEdits
        else delete item.partEdits
      }
    }
    if (item.kind === 'widget') {
      const live = spec.widgets?.find((w) => w.id === item.id && w.type === item.type)
      if (live) item.config = live.config
    }
  }
  return ir
}

// A first-time editor often changes just the readable expression. Fill its
// unchanged comparison fields, but never override an explicitly edited field.
// All resulting data still goes through the normal strict World IR validator.
export function readWorldEdit(text: string, previous?: WorldIR) {
  const raw = JSON.parse(text)
  if (previous) {
    for (const key of ['laws', 'objects'] as const) {
      if (!Array.isArray(raw?.[key])) continue
      for (const row of raw[key]) {
        const old = previous[key].find((item) => item.id === row?.id)
        const from = old && ('when' in old ? old : 'rule' in old ? old.rule : undefined)
        const to = key === 'laws' ? row : row?.rule
        if (!from || typeof to?.when !== 'string' || from.when === to.when) continue
        const fields = comparisonFields(to.when)
        if (!fields) continue
        for (const k of ['metric', 'op', 'threshold'] as const) if (from[k] === to[k]) to[k] = fields[k]
      }
    }
  }
  return parseWorldIR(raw)
}
