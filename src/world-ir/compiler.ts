import { z } from 'zod'
import { assets, embeddedAsset, type AssetHub } from '../assets-hub/store'
import {
  assetLoader,
  assetWidget,
  inspectAsset,
  localEntry,
  shareDesigns,
  type LoadedAsset,
} from '../assets-hub/objects'
import { plugins } from '../plugins/catalog'
import { offlinePlayer } from '../assets-hub/simready'
import { SIMREADY_WIDGET, simreadyResources } from '../assets-hub/simready-glb'
import { assertArticulationParts, physicsSceneFor } from '../composer/mechanics'
import { scopedHabitatResources } from '../composer/world-resources'
import type { StudioSession } from '../composer/studio'
import { habitatProject, parseHabitat, widgetConfig, type HabitatSpec } from '../composer/habitat'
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
async function compileObject(
  object: WorldObject,
  resolve: ResolveGeometry,
  domains: Domains,
  catalog: Map<string, LoadedAsset>,
) {
  const { id } = object
  switch (object.kind) {
    case 'asset': {
      const loaded = catalog.get(object.id)!
      const widget = assetWidget(object, loaded)
      const { model, entry } = loaded
      const rule = object.rule ?? entry.capabilities.rule
      return {
        widget,
        asset: model && {
          id,
          uri: object.asset,
          sha256: model.receipt.sha256,
          packedBytes: model.design.length,
        },
        proof: {
          kind: object.kind,
          id,
          title: widget.title!,
          type: widget.type,
          uri: object.asset,
          rule: rule && proof(rule, domains),
          validated: true,
        },
      }
    }
    case 'widget': {
      const widget = widgetSpec(object)
      const title = widget.title ?? plugins.widgets.get(widget.type)!.title
      return { widget, proof: { kind: object.kind, id, title, type: widget.type, validated: true } }
    }
    case 'sculta': {
      const { design, receipt } = await resolve(object)
      if (receipt.source !== object.source) throw Error('几何源码不匹配 · ' + id)
      checkBindings(object.materials, receipt.parts)
      assertArticulationParts(object.articulation, receipt.parts)
      const { title, materials, rule, click, position, partEdits } = object
      let size = object.size
      if (!size && object.articulation) {
        const { min, max } = receipt.bounds
        const k = { m: 1, cm: 0.01, mm: 0.001, um: 0.000001, in: 0.0254, ft: 0.3048 }[receipt.unit]
        size = [(max[0] - min[0]) * k, (max[2] - min[2]) * k, (max[1] - min[1]) * k]
      }
      const app = {
        title,
        materials,
        rule,
        click,
        glb: receipt.sha256.glb,
        receipt: { mode: 'world', provider: 'world-ir', attempts: [] },
      }
      return {
        widget: {
          id,
          type: 'forge',
          title,
          ...(object.articulation ? { articulation: object.articulation } : {}),
          ...(size ? { size } : {}),
          config: { design, position, app, ...(partEdits ? { partEdits } : {}) },
        },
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

export async function assembleWorld(
  ir: WorldIR,
  resolve: ResolveGeometry,
  hub: AssetHub = assets,
  thumbnail?: (id: string, png: string) => void,
  resolveAsset?: (object: Extract<WorldObject, { kind: 'asset' }>) => Promise<LoadedAsset>,
) {
  const load = assetLoader(hub)
  const catalog = new Map<string, LoadedAsset>()
  const types = new Map<string, string>()
  const expanded: WorldIR = { ...ir, objects: [] }
  for (const o of ir.objects) {
    if (o.kind !== 'asset') {
      expanded.objects.push(o)
      continue
    }
    const loaded = await (resolveAsset ? resolveAsset(o) : load(o.asset))
    catalog.set(o.id, loaded)
    const type = loaded.glb ? SIMREADY_WIDGET : loaded.entry.widget?.type
    if (!type) throw Error('请使用桌上物件或材质资产 · ' + o.asset)
    types.set(o.asset, type)
    if (loaded.model) thumbnail?.(o.id, loaded.model.image)
    const ecs = o.ecs ? { ...loaded.entry.ecs, ...o.ecs } : loaded.entry.ecs
    expanded.objects.push({ ...o, ecs, articulation: o.articulation ?? loaded.entry.articulation })
  }
  if (expanded.objects.filter((o) => !o.ecs?.container).length > 4)
    throw Error('普通物件最多 4 件，另可添加交互容器')
  const domains = worldRuleDomains(expanded, types)
  const laws = ir.laws.map((law) => ({ id: law.id, ...proof(law, domains) }))
  const objects = []
  // Native Sculta runs one bounded job at a time.
  for (const object of expanded.objects)
    objects.push(await compileObject(object, resolve, domains, catalog))
  const widgets = shareDesigns(objects.map((o) => o.widget))
  const spec = habitatFor(expanded, widgets)
  return {
    ir,
    spec,
    assets: {
      resources: [
        ...scopedHabitatResources({
          skin: spec.meta.skin,
          actor: spec.character.actor,
          widgets: (spec.widgets ?? []).map((w) => w.type),
        }),
        ...simreadyResources(spec).keys(),
      ],
      meshes: objects.flatMap((o, i) => (o.asset && !widgets[i].shared ? [o.asset] : [])),
    },
    receipt: {
      laws,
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

// No native work, provider credentials or model calls for an asset-only blueprint.
export async function assembleAssets(
  ir: WorldIR,
  hub: AssetHub = assets,
  thumbnail?: (id: string, png: string) => void,
): Promise<WorldResult> {
  const start = performance.now()
  const result = await assembleWorld(
    ir,
    async () => {
      throw Error('含现场造物，请接入本机 Sculta')
    },
    hub,
    thumbnail,
  )
  const reused = ir.objects.filter((o) => o.kind === 'asset').map((o) => o.id)
  return {
    ...result,
    receipt: { ...result.receipt, elapsedMs: performance.now() - start, ai: null, reused },
  }
}

/** Rebuild from verified geometry already present in the current world. */
export async function recompileWorld(
  input: WorldIR,
  current: HabitatSpec,
  thumbnail?: (id: string, png: string) => void,
  hub: AssetHub = assets,
): Promise<WorldResult> {
  const start = performance.now()
  const ir = parseWorldIR(input)
  const spec = parseHabitat(current)
  const widgets = spec.widgets ?? []
  const library = createLibrary()
  const fallback = assetLoader(hub)
  const designs = new Map<string, Promise<Review>>()
  function inspect(design: string) {
    if (!designs.has(design)) designs.set(design, library.inspect(design))
    return designs.get(design)!
  }
  const result = await assembleWorld(
    ir,
    async (object) => {
      for (const widget of widgets) {
        if (widget.type !== 'forge') continue
        const { design } = forgeWidget.parse(widgetConfig(widget, widgets))
        if (!design.startsWith('v1.')) continue
        const review = await inspect(design)
        if (review.receipt.source === object.source) {
          thumbnail?.(object.id, review.image)
          return { design, receipt: { ...review.receipt, compileMs: 0 } }
        }
      }
      throw Error('调用 AI 模型或编译全新几何源码需本机运行 npm run dev')
    },
    hub,
    thumbnail,
    async (object) => {
      const widget =
        widgets.find((w) => w.id === object.id && w.asset === object.asset) ??
        widgets.find((w) => w.asset === object.asset)
      const original = embeddedAsset(object.asset)
      if (!widget) {
        // Built-in widgets and sample designs need no external model file.
        if (original?.widget && (original.widget.type !== 'forge' || original.widget.config?.design))
          return inspectAsset(original, inspect)
        return fallback(object.asset)
      }
      const entry = localEntry(spec, widget.id, original, object.asset)
      if (widget.id !== object.id) {
        // A new instance borrows the mesh, not the other cup's current level.
        if (original) entry.ecs = original.ecs
        else if (entry.ecs?.container) entry.ecs.container.level = 0
        for (const slot of entry.ecs?.slots ?? []) slot.container.level = 0
      }
      return inspectAsset(
        entry,
        inspect,
        widget.type === SIMREADY_WIDGET && !offlinePlayer()
          ? hub.provider(object.asset).readSimready
          : undefined,
      )
    },
  )
  // Editing a rule, finish or preferred engine must not empty the oven.
  // Never transplant state onto a different arrangement or articulation.
  if (
    spec.physicsState &&
    JSON.stringify(physicsSceneFor(spec)) === JSON.stringify(physicsSceneFor(result.spec))
  )
    result.spec.physicsState = structuredClone(spec.physicsState)
  return {
    ...result,
    receipt: {
      ...result.receipt,
      elapsedMs: performance.now() - start,
      ai: null,
      reused: ir.objects.filter((o) => o.kind !== 'widget').map((o) => o.id),
    },
  }
}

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
  hub: AssetHub = assets,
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
  const parsed = await assembleWorld(
    ir,
    async ({ id }) => {
      const widget = spec.widgets?.find((w) => w.id === id)
      if (widget?.type !== 'forge') throw Error('缺少造物 · ' + id)
      const { design } = forgeWidget.parse(widgetConfig(widget, spec.widgets))
      if (!design.startsWith('v1.')) throw Error('缺少内嵌资产 · ' + id)
      const review = await library.inspect(design)
      library.retain(review)
      thumbnail?.(id, review.image)
      const compileMs = objects.find((o) => o.id === id)?.compileMs
      return { design, receipt: { ...review.receipt, compileMs } }
    },
    hub,
    thumbnail,
  )
  if (!same(spec, parsed.spec) || !same(wire.assets, parsed.assets))
    throw Error('世界声明或便携资产清单与蓝图不一致')
  return { ...parsed, receipt: { ...parsed.receipt, ...bill } }
}

// A new application is a single Workspace revision on a detached branch.
// Until adoption succeeds the caller's live world and history are untouched.
export function adoptWorld(origin: StudioSession, spec: HabitatSpec): StudioSession {
  const next = origin.fork()
  applyWorld(next, spec)
  return next
}

export function applyWorld(session: StudioSession, spec: HabitatSpec) {
  if (session.status !== 'idle') throw Error('请先完成或取消其他预览')
  const project = habitatProject(spec)
  session.adopt(session.preview(session.begin(), project))
}
