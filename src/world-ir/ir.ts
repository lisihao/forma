import { z } from 'zod'
import { assetArticulation, boxSize, physicsOptions } from '../physics/schema'
import { assetUri, SIMREADY_WIDGET } from '../assets-hub/uri'
import { checkComparison, type Comparison } from '../composer/behavior'
import { interactionDeclaration, entitiesFor } from '../composer/interaction'
import { assertPlainData } from '../modeling/plain-data'
import { plugins } from '../plugins/catalog'
import { extensionId } from '../plugins/registry'
import {
  automationSchema,
  habitatSchema,
  parseHabitat,
  declaredRuleDomains,
  type WidgetSpec,
} from '../composer/habitat'
import { assertEnvironmentBindings, environmentBindingsSchema } from '../spatial/environment'
import { forgeProposal, verifyRule } from '../../plugins/forge-sculta/proposal'
import { schema as forgeWidget } from '../../plugins/forge-sculta/artifact'

const { meta, character, ledger, tasks, board } = habitatSchema.shape
const { title, id, budget, monthlyIncome, measure } = meta.shape
const widget = habitatSchema.shape.widgets.unwrap().element
const objectId = widget.shape.id.max(22)
export const worldObjectLimit = 8
const ecs = interactionDeclaration.optional()
const operator = z.enum(['actor', 'auto']).optional()
const physical = { articulation: assetArticulation.optional(), size: boxSize.optional(), operator }
export const scultaObject = forgeProposal.extend({
  kind: z.literal('sculta'),
  ...physical,
  partEdits: forgeWidget.shape.partEdits,
  id: objectId,
  ecs,
  position: forgeWidget.shape.position.unwrap(),
})
const widgetObject = widget.omit({ shared: true, asset: true }).extend({
  kind: z.literal('widget'),
  operator,
  id: objectId,
  ecs,
  type: extensionId.refine(
    (key) =>
      key !== 'forge' && key !== 'desk-items' && key !== SIMREADY_WIDGET && !!plugins.widgets.get(key),
    '请使用已启用的普通 S0 控件，造物请用 sculta，SimReady 请用 asset',
  ),
})
const assetObject = z.strictObject({
  kind: z.literal('asset'),
  ...physical,
  partEdits: forgeWidget.shape.partEdits,
  asset: assetUri,
  id: objectId,
  position: forgeWidget.shape.position.unwrap(),
  title: forgeProposal.shape.title.optional(),
  materials: forgeProposal.shape.materials.optional(),
  click: forgeProposal.shape.click.optional(),
  rule: forgeProposal.shape.rule.optional(),
  ecs,
})
export type AssetObject = z.infer<typeof assetObject>
// Syntax is data only. The compiler owns the exhaustive dispatch for these kinds.
export const worldObject = z.discriminatedUnion('kind', [scultaObject, widgetObject, assetObject])
export type WorldObject = z.infer<typeof worldObject>
export type ScultaObject = z.infer<typeof scultaObject>

const comparison = forgeProposal.shape.rule.pick({ metric: true, op: true, threshold: true })
const law = environmentBindingsSchema.element.extend(comparison.shape)
const document = z.strictObject({
  version: z.literal('forma.world.v1'),
  physics: physicsOptions.optional(),
  automation: automationSchema.optional(),
  world: z.strictObject({
    id: id.optional(),
    title,
    skin: extensionId,
    camera: extensionId,
    character: character.extend({
      actor: extensionId.optional(),
      lines: character.shape.lines.optional(),
    }),
  }),
  domain: z.strictObject({ measure, budget, monthlyIncome, ledger, tasks, board }),
  laws: z.array(law).max(24),
  objects: z.array(worldObject).min(1).max(worldObjectLimit),
})
export type WorldIR = z.infer<typeof document>

export function habitatFor(
  { world, domain, laws, objects, physics, automation }: WorldIR,
  widgets: WidgetSpec[],
  declared: readonly string[] = [],
) {
  const complete = widgets.length === objects.length
  const ecs = complete ? entitiesFor(objects) : undefined
  // One instance override works for catalog references too. Resolve only
  // after the catalog supplied the rest of the transfer and joint metadata.
  for (const o of objects) {
    if (!o.operator) continue
    const row = ecs?.find((e) => e.id === o.id)
    if (row?.transfer) row.transfer = { ...row.transfer, operator: o.operator }
    const widget = widgets.find((w) => w.id === o.id)
    if (widget?.articulation) widget.articulation = { ...widget.articulation, operator: o.operator }
  }
  const { actor = 'linlan', lines = [], ...host } = world.character
  const { measure, monthlyIncome, budget, ledger, tasks } = domain
  const hostLines = lines.map((line) => ({
    ...line,
    when: line.when.replace(/\bspent\b/g, 'total'),
  }))
  const envBindings = laws.map(
    ({ metric: _metric, op: _op, threshold: _threshold, ...binding }) => binding,
  )
  if (!complete) assertEnvironmentBindings(envBindings, declared)
  return parseHabitat({
    meta: {
      id: world.id ?? 'forma-world',
      title: world.title,
      skin: world.skin === 'modern-atelier' ? 'modern-studio' : world.skin,
      camera: world.camera,
      budget,
      ...(measure
        ? { measure, monthlyIncome }
        : { currency: 'CNY', monthlyIncome: monthlyIncome ?? budget }),
    },
    character: { ...host, actor: actor === 'linlan' ? 'lin' : actor, lines: hostLines },
    ledger,
    tasks: complete ? tasks : tasks.map(({ project: _p, risk: _r, ...task }) => task),
    ...(complete && domain.board ? { board: domain.board } : {}),
    widgets,
    ...(automation ? { automation: structuredClone(automation) } : {}),
    ...(ecs ? { ecs } : {}),
    ...(physics ? { physics } : {}),
    envBindings: complete ? envBindings : [],
    portals: [],
  })
}
export function widgetSpec({
  kind: _kind,
  operator: _operator,
  ecs: _ecs,
  ...spec
}: z.infer<typeof widgetObject>): WidgetSpec {
  return spec
}

export function worldRuleDomains(ir: WorldIR, types?: ReadonlyMap<string, string>) {
  // Before store resolution a transfer may point at a container supplied by
  // the catalog. The fully resolved pass below validates the whole graph.
  const pending = !types && ir.objects.some((o) => o.kind === 'asset')
  const rows = pending
    ? ir.objects.map((o) => (o.ecs?.transfer ? { ...o, ecs: { ...o.ecs, transfer: undefined } } : o))
    : ir.objects
  return declaredRuleDomains(
    ir.objects.map((o) => ({
      id: o.id,
      articulation: o.articulation,
      type: o.kind === 'asset' ? (types?.get(o.asset) ?? '') : o.kind === 'sculta' ? 'forge' : o.type,
    })),
    entitiesFor(rows),
    ir.domain.board,
  )
}

export const worldIRSchema = document.superRefine((ir, ctx) => {
  function check(path: (string | number)[], fn: () => void) {
    try {
      fn()
    } catch (e) {
      ctx.addIssue({ code: 'custom', path, message: e instanceof Error ? e.message : '世界声明无效' })
    }
  }
  // Keep v1's four ordinary objects. More slots are only for participating containers.
  const refs = ir.objects.filter((o) => o.kind === 'asset')
  if (ir.objects.filter((o) => o.kind !== 'asset' && !o.ecs?.container).length > 4)
    ctx.addIssue({ code: 'custom', path: ['objects'], message: '普通物件最多 4 件，另可添加交互容器' })
  let domains: ReturnType<typeof worldRuleDomains> = {}
  check(['objects'], () => {
    domains = worldRuleDomains(ir)
  })
  const names = new Set(Object.keys(domains))
  function compare(rule: Comparison) {
    // Only a named asset can contribute new bindings. Check syntax now;
    // verify the real range and reject missing keys after resolution.
    if (!Object.hasOwn(domains, rule.metric) && refs.some((o) => rule.metric.startsWith(o.id + '_'))) {
      checkComparison(rule)
      names.add(rule.metric)
    } else verifyRule(rule, domains)
  }
  const ids = new Set<string>()
  const widgets: WidgetSpec[] = []
  ir.objects.forEach((object, i) => {
    if (ids.has(object.id))
      ctx.addIssue({ code: 'custom', path: ['objects', i, 'id'], message: '物件 id 重复' })
    ids.add(object.id)
    if (object.kind === 'asset') {
      if (object.rule) check(['objects', i, 'rule'], () => compare(object.rule!))
    } else if (object.kind === 'sculta') {
      check(['objects', i, 'rule'], () => compare(object.rule))
      if (!plugins.widgets.get('forge') || !plugins.widgets.get('matsynth-swatch'))
        ctx.addIssue({
          code: 'custom',
          path: ['objects', i],
          message: '请启用 Sculta 与 Matsynth 插件',
        })
    } else widgets.push(widgetSpec(object))
  })
  ir.laws.forEach((law, i) => check(['laws', i], () => compare(law)))
  // Reuse the host codecs, including environment values and character expressions,
  // before starting any native work. Geometry is bound only after strict compilation.
  check([], () => {
    const spec = habitatFor(ir, widgets, [...names])
    if (
      !plugins.worlds.get(spec.meta.skin) ||
      !plugins.lenses.get(spec.meta.camera!) ||
      !plugins.actors.get(spec.character.actor!)
    )
      throw Error('需要先启用蓝图指定的世界、镜头与角色')
  })
})

export function parseWorldIR(raw: unknown): WorldIR {
  assertPlainData(raw)
  const parsed = worldIRSchema.safeParse(raw)
  if (!parsed.success) {
    const summary = parsed.error.issues
      .slice(0, 4)
      .map((issue) => [issue.path.join('.'), issue.message].filter(Boolean).join(' · '))
      .join('；')
    throw Error('World IR · ' + summary)
  }
  return parsed.data
}

/** Runtime lowering for a validated World IR made entirely of registered
 * widgets. No store, geometry compiler or external resolver may be needed. */
export function compileWidgetWorld(input: WorldIR) {
  if (!input.objects.every((object) => object.kind === 'widget')) return undefined
  if (input.objects.filter((o) => !o.ecs?.container).length > 4)
    throw Error('普通物件最多 4 件，另可添加交互容器')
  const domains = worldRuleDomains(input)
  for (const law of input.laws) verifyRule(law, domains)
  return habitatFor(structuredClone(input), input.objects.map(widgetSpec))
}
