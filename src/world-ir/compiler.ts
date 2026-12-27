import { z } from 'zod'
import { plugins } from '../plugins/catalog'
import { habitatResourcePaths } from '../composer/world-resources'
import type { StudioSession } from '../composer/studio'
import {
  habitatProject,
  parseHabitat,
  widgetConfig,
  type HabitatSpec,
  type WidgetSpec,
} from '../composer/habitat'
import { createLibrary, schema as forgeWidget, type Review } from '../../plugins/forge-sculta/artifact'
import {
  checkBindings,
  finishEvidence,
  usageSchema,
  verifyRule,
} from '../../plugins/forge-sculta/proposal'
import {
  habitatFor,
  worldObjectLimit,
  worldRuleDomains,
  parseWorldIR,
  widgetSpec,
  type ScultaObject,
  type WorldObject,
  type WorldIR,
} from './ir'

const duration = z.number().nonnegative()
export const modelBill = z.strictObject({
  provider: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  model: z.string().min(1).max(256),
  mode: z.enum(['http', 'cli', 'device']),
  calls: z
    .array(
      z.strictObject({
        repair: z.string().max(22).optional(),
        elapsedMs: duration,
        usage: usageSchema.nullable(),
      }),
    )
    .max(3 + 2 * worldObjectLimit),
})
export type ModelBill = z.infer<typeof modelBill>
export type Geometry = Pick<Review, 'design' | 'receipt'>
type ResolveGeometry = (object: ScultaObject) => Promise<Geometry>
type Domains = ReturnType<typeof worldRuleDomains>
const proof = (rule: Parameters<typeof verifyRule>[0], domains: Domains) => ({
  when: rule.when,
  status: 'passed' as const,
  checks: verifyRule(rule, domains).checks,
})

// Both the native service and the browser lower the same closed set of object
// kinds. Only the source of geometry differs (strict compiler / packed review).
async function compileObject(object: WorldObject, resolve: ResolveGeometry, domains: Domains) {
  const { id } = object
  switch (object.kind) {
    case 'widget': {
      const widget = widgetSpec(object)
      const title = widget.title ?? plugins.widgets.get(widget.type)!.title
      return { widget, proof: { kind: object.kind, id, title, type: widget.type, validated: true } }
    }
    case 'sculta': {
      const { design, receipt } = await resolve(object)
      if (receipt.source !== object.source) throw Error('几何源码不匹配 · ' + id)
      checkBindings(object.materials, receipt.parts)
      const { title, materials, rule, click, position } = object
      const app = {
        title,
        materials,
        rule,
        click,
        glb: receipt.sha256.glb,
        receipt: { mode: 'world', provider: 'world-ir', attempts: [] },
      }
      return {
        widget: { id, type: 'forge', title, config: { design, position, app } },
        asset: { id, sha256: receipt.sha256, packedBytes: design.length },
        proof: {
          kind: object.kind,
          id,
          title,
          strict: true,
          watertight: receipt.watertight,
          parts: receipt.parts.length,
          triangles: receipt.triangles,
          compileMs: duration.parse(receipt.compileMs),
          materials: finishEvidence(materials),
          rule: proof(rule, domains),
          click,
        },
      }
    }
  }
}

export async function assembleWorld(ir: WorldIR, resolve: ResolveGeometry) {
  const domains = worldRuleDomains(ir)
  const objects = []
  // Native Sculta runs one bounded job at a time.
  for (const object of ir.objects) objects.push(await compileObject(object, resolve, domains))
  const meshes = new Map<string, string>()
  const widgets: WidgetSpec[] = objects.map(({ widget }) => {
    const config = widget.config
    if (
      widget.type !== 'forge' ||
      !config ||
      typeof config !== 'object' ||
      Array.isArray(config) ||
      !('design' in config) ||
      typeof config.design !== 'string'
    )
      return widget
    const { design, ...local } = config
    const from = meshes.get(design)
    if (from) return { ...widget, config: local, shared: { from, field: 'design' } }
    meshes.set(design, widget.id)
    return widget
  })
  const spec = habitatFor(ir, widgets)
  return {
    ir,
    spec,
    assets: {
      resources: habitatResourcePaths(),
      meshes: objects.flatMap((o) => (o.asset ? [o.asset] : [])),
    },
    receipt: {
      laws: ir.laws.map((law) => ({ id: law.id, ...proof(law, domains) })),
      objects: objects.map((o) => o.proof),
    },
  }
}

const timing = z.object({
  elapsedMs: duration,
  reused: z.array(z.string().max(22)).max(worldObjectLimit),
  ai: modelBill.nullable(),
})
type Assembly = Awaited<ReturnType<typeof assembleWorld>>
export type WorldResult = Assembly & { receipt: Assembly['receipt'] & z.infer<typeof timing> }

// Static Pages ships just the distinct, strictly compiled models. Inspect
// them with the same codec and match the source before binding any object.
export async function assemblePreset(ir: WorldIR, packed: unknown): Promise<WorldResult> {
  const start = performance.now()
  const library = createLibrary()
  const designs = z.array(z.string().startsWith('v1.')).min(1).max(worldObjectLimit).parse(packed)
  const models = await Promise.all(designs.map((design) => library.inspect(design)))
  const result = await assembleWorld(ir, async (object) => {
    const model = models.find(({ receipt }) => receipt.source === object.source)
    if (!model) throw Error('模型和蓝图不匹配')
    return { design: model.design, receipt: { ...model.receipt, compileMs: 0 } }
  })
  const reused = result.assets.meshes.map((mesh) => mesh.id)
  return {
    ...result,
    receipt: { ...result.receipt, elapsedMs: performance.now() - start, ai: null, reused },
  }
}

// The response cannot introduce another widget, script, URL or mismatched GLB.
// Reconstruct the exact declaration from the reviewed source and local codecs.
export async function reviewWorld(
  raw: unknown,
  expected?: WorldIR,
  thumbnail?: (id: string, png: string) => void,
): Promise<WorldResult> {
  const wire = z
    .strictObject({
      ir: z.unknown(),
      spec: z.unknown(),
      assets: z.unknown(),
      receipt: timing.extend({
        objects: z
          .array(z.object({ id: z.string(), compileMs: duration.optional() }))
          .max(worldObjectLimit),
      }),
    })
    .parse(raw)
  const ir = parseWorldIR(wire.ir)
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  if (expected && !same(expected, ir)) throw Error('编译回执与手改蓝图不同')
  const spec = parseHabitat(wire.spec)
  const { objects, ...bill } = wire.receipt
  const library = createLibrary()
  const parsed = await assembleWorld(ir, async ({ id }) => {
    const widget = spec.widgets?.find((w) => w.id === id)
    if (widget?.type !== 'forge') throw Error('缺少造物 · ' + id)
    const { design } = forgeWidget.parse(widgetConfig(widget, spec.widgets))
    if (!design.startsWith('v1.')) throw Error('缺少内嵌资产 · ' + id)
    const review = await library.inspect(design)
    library.retain(review)
    thumbnail?.(id, review.image)
    const compileMs = objects.find((o) => o.id === id)?.compileMs
    return { design, receipt: { ...review.receipt, compileMs } }
  })
  if (!same(spec, parsed.spec) || !same(wire.assets, parsed.assets))
    throw Error('世界声明或便携资产清单与蓝图不一致')
  return { ...parsed, receipt: { ...parsed.receipt, ...bill } }
}

// A new application is a single Workspace revision on a detached branch.
// Until adoption succeeds the caller's live world and history are untouched.
export function adoptWorld(origin: StudioSession, spec: HabitatSpec): StudioSession {
  const next = origin.fork()
  const project = habitatProject(spec)
  next.adopt(next.preview(next.begin(), project))
  return next
}
