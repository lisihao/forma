import { assemblySchema } from '../composer/assembly'
import { parseHabitat, type HabitatSpec } from '../composer/habitat'
import { reconcileTargets } from '../world-capabilities/targets'
import { reviseAssembly } from '../world-planner/assembly'
import type { InstalledTemplate } from '../assets-hub/template-store'
import { parseWorldIR, widgetSpec, type WorldIR } from './ir'
import {
  inspectTemplateGeometry,
  instantiateTemplate,
  verifyTemplatePackage,
  type TemplateInput,
} from './design-template'

/** Substitute exactly one direct assembly. Lower that object through the
 * World IR codec and keep every other live widget, grant boundary and asset
 * in place. No resolver is opened, even for a world with remote asset IDs. */
export async function placeTemplate(
  source: WorldIR,
  current: HabitatSpec,
  id: string,
  item: InstalledTemplate,
  input: TemplateInput = {},
) {
  const ir = structuredClone(source)
  const target = ir.objects.find((o) => o.id === id)
  const spec = structuredClone(current)
  const active = spec.widgets?.find((w) => w.id === id)
  if (
    !active ||
    active.type !== 'assembly' ||
    active.shared ||
    target?.kind !== 'widget' ||
    target.type !== 'assembly'
  )
    throw Error('请在工作台选择一个可编辑的装配物件')
  const { via } = item
  const { pkg } = await verifyTemplatePackage(item.pkg)
  const { config, geometry } = instantiateTemplate(pkg.template, input, { sha256: pkg.sha256, via })
  config.position = assemblySchema.parse(active.config).position
  target.config = config
  target.title = pkg.template.title
  Object.assign(active, widgetSpec(target))
  reconcileTargets(current, spec)
  if (spec.automation) ir.automation = structuredClone(spec.automation)
  return { ir: parseWorldIR(ir), spec: parseHabitat(spec), geometry }
}

// Use the same S0 command path as the workbench. A failed revision leaves
// both halves of the previous preview untouched.
export function revisePlacement(
  previous: Awaited<ReturnType<typeof placeTemplate>>,
  id: string,
  values: Record<string, number>,
) {
  const { ir, spec } = structuredClone(previous)
  reviseAssembly(spec, id, { values })
  const target = ir.objects.find((o) => o.id === id)
  if (target?.kind !== 'widget') throw Error('物件已变化，请重新选择')
  target.config = spec.widgets!.find((w) => w.id === id)!.config
  const geometry = inspectTemplateGeometry(assemblySchema.parse(target.config))
  return { ir: parseWorldIR(ir), spec: parseHabitat(spec), geometry }
}
