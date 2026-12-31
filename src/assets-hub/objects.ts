import { z } from 'zod'
import { createLibrary, schema as forgeWidget, type Review } from '../../plugins/forge-sculta/artifact'
import { checkBindings, forgeProposal } from '../../plugins/forge-sculta/proposal'
import { plugins } from '../plugins/catalog'
import { widgetConfig, type WidgetSpec, type HabitatSpec } from '../composer/habitat'
import { assertArticulationParts } from '../composer/mechanics'
import { entitiesFor, interactionDeclaration } from '../composer/interaction'
import type { AssetObject, WorldIR } from '../world-ir/ir'
import { assetEntry, type AssetEntry, type AssetHub } from './store'
import {
  glbReceipt,
  readSimreadyModel,
  SIMREADY_WIDGET,
  type GlbReceipt,
  type ReadSimready,
} from './simready-glb'
import { preloadSimreadyIndex, simreadyEntry } from './simready'

export type LoadedAsset = { entry: AssetEntry; model?: Review; glb?: GlbReceipt }

export async function inspectAsset(
  entry: AssetEntry,
  inspect: (design: string) => Promise<Review> = createLibrary().inspect,
  read?: ReadSimready,
): Promise<LoadedAsset> {
  const widget = entry.widget
  if (!widget) return { entry }
  if (widget.type === 'desk-items' || !plugins.widgets.get(widget.type))
    throw Error('请选择已启用的桌上资产 · ' + entry.uri)
  if (widget.type === SIMREADY_WIDGET) {
    await preloadSimreadyIndex()
    const pin = glbReceipt.parse(widget.config)
    await readSimreadyModel(pin.source, pin, read)
    return { entry, glb: pin }
  }
  if (widget.type !== 'forge') return { entry }
  const design = forgeWidget.shape.design.unwrap().parse(widget.config?.design)
  if (!design.startsWith('v1.')) return { entry }
  return { entry, model: await inspect(design) }
}

/** Cache only for this assembly. Resolving five cups inspects one verified model. */
export function assetLoader(hub: AssetHub) {
  const library = createLibrary()
  const loaded = new Map<string, Promise<LoadedAsset>>()
  async function load(uri: string): Promise<LoadedAsset> {
    if (uri.startsWith('asset://nvidia-simready/')) {
      const entry = await hub.resolve(uri)
      if (!entry?.simready) throw Error('SimReady 未收录 ' + uri)
      if (!plugins.widgets.get(SIMREADY_WIDGET)) throw Error('请先启用 SimReady 物件')
      const { receipt, size } = await readSimreadyModel(uri, undefined, hub.provider(uri).readSimready)
      return { entry: { ...entry, size }, glb: receipt }
    }
    return inspectAsset(await hub.fetch(uri), library.inspect)
  }
  return (uri: string) => {
    if (!loaded.has(uri)) {
      const next = load(uri)
      loaded.set(uri, next)
      void next.catch(() => loaded.delete(uri))
    }
    return loaded.get(uri)!
  }
}

export function assetWidget(ref: AssetObject, { entry, model, glb }: LoadedAsset): WidgetSpec {
  const definition = glb ? { type: SIMREADY_WIDGET, config: glb } : entry.widget
  if (!definition || entry.uri !== ref.asset) throw Error('资产和蓝图不一致')
  const { type, config } = definition
  const title = ref.title ?? (glb ? entry.title.zh.slice(0, 48) : entry.title.zh)
  const articulation = ref.articulation ?? entry.articulation
  const size = ref.size ?? entry.size
  if (model) assertArticulationParts(articulation, model.receipt.parts)
  if (glb && (articulation || ref.rule || ref.materials || ref.click))
    throw Error('SimReady 静态模型仅支持检视和尺寸、位置调整')
  const widget = {
    id: ref.id,
    type,
    asset: ref.asset,
    title,
    ...(articulation ? { articulation } : {}),
    ...(size ? { size } : {}),
  }
  if (ref.partEdits && type !== 'forge') throw Error('此资产不支持部件修改')
  const local = {
    ...config,
    position: ref.position,
    ...(ref.partEdits ? { partEdits: ref.partEdits } : {}),
  }
  const rule = ref.rule ?? entry.capabilities.rule
  const materials = ref.materials ?? entry.materials
  if (type === 'forge' && model && rule && materials) {
    checkBindings(materials, model.receipt.parts)
    const click = forgeProposal.shape.click.parse(ref.click ?? entry.capabilities.click)
    const app = {
      title,
      materials,
      rule,
      click,
      glb: model.receipt.sha256.glb,
      receipt: { mode: 'world', provider: 'world-ir', attempts: [] },
    }
    return { ...widget, config: { ...local, app } }
  }
  if (rule && !materials && type === 'forge') {
    const click = forgeProposal.shape.click.parse(ref.click ?? entry.capabilities.click)
    return { ...widget, config: { ...local, behavior: { rule, click } } }
  }
  if (rule && !materials && !ref.click) return { ...widget, config: { ...local, rule } }
  if (ref.click || rule || materials) throw Error(title + ' 不支持这组造物覆写')
  return { ...widget, config: local }
}

export function shareDesigns(widgets: WidgetSpec[]) {
  const meshes = new Map<string, string>()
  return widgets.map((widget): WidgetSpec => {
    const config = widget.config
    if (
      widget.type !== 'forge' ||
      !config ||
      typeof config !== 'object' ||
      Array.isArray(config) ||
      typeof config.design !== 'string'
    )
      return widget
    const { design, ...local } = config
    const from = meshes.get(design)
    if (from) return { ...widget, config: local, shared: { from, field: 'design' } }
    meshes.set(design, widget.id)
    return widget
  })
}

/** Export local offsets, never the source table's world position or another object's data. */
export function objectEcs(spec: HabitatSpec, id: string) {
  const entity = spec.ecs?.find((e) => e.id === id)
  if (!entity) return
  const { id: _id, transform: at, ...ecs } = entity
  const slots = spec
    .ecs!.filter((e) => e.id.startsWith(id + '/'))
    .map(({ transform, container, tags }) => ({
      offset: [transform.x - at.x, transform.y - at.y, transform.z - at.z],
      container,
      tags,
    }))
  return interactionDeclaration.parse({ ...ecs, ...(slots.length ? { slots } : {}) })
}

export function localEntry(spec: HabitatSpec, id: string, original?: AssetEntry, uri?: string) {
  const w = spec.widgets?.find((w) => w.id === id)
  if (!w) throw Error('找不到要注册的物件')
  const widget = plugins.widgets.get(w.type)
  if (!widget) throw Error('请先启用物件对应的插件')
  const config = z.record(z.string(), z.json()).parse(widgetConfig(w, spec.widgets))
  delete config.position
  if (w.type === SIMREADY_WIDGET) original = simreadyEntry(glbReceipt.parse(config).source)
  const forge = w.type === 'forge' ? forgeWidget.parse(config) : undefined
  const app = forge?.app ?? forge?.behavior
  const rule = app?.rule ?? config.rule
  if (forge) {
    delete config.app // Never publish prompts or model receipts.
    delete config.behavior
  } else delete config.rule
  const ecs = objectEcs(spec, id)
  const name = w.title ?? forge?.app?.title ?? widget.title
  const trigger = rule ? forgeProposal.shape.rule.parse(rule) : undefined
  return assetEntry.parse({
    uri: uri ?? 'asset://local/' + id + '-' + crypto.randomUUID().slice(0, 8) + '@1',
    type: original?.type ?? 'object',
    title: { zh: name, en: original?.title.en ?? name },
    description: {
      zh: trigger?.when ?? '来自' + spec.meta.title,
      en: original?.description.en ?? name,
    },
    tags: original?.tags ?? [w.type],
    size: w.size ?? original?.size,
    articulation: w.articulation,
    preview: original?.preview,
    license: original?.license ?? '本地作品，公开前请确认许可',
    attribution: original?.attribution ?? (w.asset ? '来源未随作品提供 · ' + w.asset : '本地创作者'),
    capabilities: {
      states: [
        ...Object.keys(widget.bindings ?? {}),
        ...(w.articulation?.joints.map((j) => j.id) ?? []),
        ...(w.articulation?.slots.map((s) => s.id) ?? []),
        ...(ecs?.container ? ['level'] : []),
        ...(ecs?.slots ?? []).map((_, i) => i + '_level'),
      ],
      actions: [
        ...new Set([
          ...Object.keys(widget.actions ?? {}),
          ...(w.articulation?.joints.length ? ['joint'] : []),
          ...(w.articulation?.slots.length ? ['place', 'take'] : []),
          ...(trigger?.actions ?? []),
          ...(ecs?.transfer ? [ecs.transfer.mode] : []),
        ]),
      ],
      click:
        app?.click ?? original?.capabilities.click ?? Object.keys(widget.actions ?? {})[0] ?? 'none',
      rule: trigger,
    },
    widget: { type: w.type, config },
    materials: forge?.app?.materials ?? original?.materials,
    ecs,
  })
}

function deskPosition(spec: HabitatSpec): [number, number] {
  const occupied = (spec.widgets ?? []).map((w) => {
    const cfg = widgetConfig(w, spec.widgets) as { position?: number[] }
    return cfg.position ?? [0, 0]
  })
  const places: [number, number][] = [
    [0.2, -0.18],
    [0.79, -0.15],
    [-0.42, -0.19],
    [1.16, 0.34],
    [-0.96, 0.32],
    [0.24, 0.34],
    [-0.34, 0.34],
    [0.7, 0.34],
    [-1.04, -0.23],
    [1.2, -0.4],
  ]
  const clearance = ([x, z]: number[]) =>
    Math.min(...occupied.map(([a, b]) => Math.hypot(x - a, z - b)))
  return (
    places.find((at) => clearance(at) >= 0.31) ?? places.sort((a, b) => clearance(b) - clearance(a))[0]
  )
}

/** Apply only to a detached Habitat draft. The caller owns the Workspace approval. */
export function placeAsset(
  spec: HabitatSpec,
  loaded: LoadedAsset,
  rule?: AssetObject['rule'],
  instanceId?: string,
) {
  const { entry } = loaded
  if (entry.type === 'world' || entry.type === 'actor') {
    const id = entry.extension!
    if (entry.type === 'world' && plugins.worlds.get(id)) spec.meta.skin = id
    else if (entry.type === 'actor' && plugins.actors.get(id)) spec.character.actor = id
    else throw Error('需要先启用 ' + id)
    return
  }
  const widgets = spec.widgets ?? []
  const slug = entry.uri.split('/')[3].split('@')[0].replaceAll('-', '_').slice(0, 17)
  const stem = /^[a-z]/.test(slug) ? slug : 'item_' + slug.slice(0, 12)
  if (
    instanceId !== undefined &&
    (!/^[a-z][a-z0-9_]{0,21}$/.test(instanceId) || widgets.some((w) => w.id === instanceId))
  )
    throw Error('无效或重复的物件标识')
  let id = instanceId ?? stem
  for (let i = 2; widgets.some((w) => w.id === id); i++) id = stem + i
  const position = deskPosition(spec)
  const ref: AssetObject = { kind: 'asset', id, asset: entry.uri, position, rule }
  const widget = assetWidget(ref, loaded)
  spec.widgets = shareDesigns([...widgets, widget])
  if (widget.articulation && spec.physicsState) {
    for (const j of widget.articulation.joints)
      spec.physicsState.joints[id + '_' + j.id] = { value: j.initial, target: j.initial, velocity: 0 }
    for (const s of widget.articulation.slots) spec.physicsState.slots[id + '_' + s.id] = null
  }
  if (entry.ecs) spec.ecs = entitiesFor([{ id, position, ecs: entry.ecs }], spec.ecs)
  return ref
}

// Rebuild the list from the live revision, so undoing an installation removes
// its reference too. Never copy the hydrated configs into an AI request.
export function liveAssets(ir: WorldIR, spec: HabitatSpec) {
  if (spec.meta.skin !== 'modern-studio' || ir.world.skin !== 'modern-atelier')
    ir.world.skin = spec.meta.skin
  if (spec.character.actor && spec.character.actor !== 'lin')
    ir.world.character.actor = spec.character.actor
  else if (ir.world.character.actor && ir.world.character.actor !== 'linlan')
    ir.world.character.actor = 'lin'
  const current = spec.widgets ?? []
  ir.objects = ir.objects.filter(
    (o) => o.kind !== 'asset' || current.some((w) => o.id === w.id && o.asset === w.asset),
  )
  for (const w of current) {
    if (!w.asset) continue
    const config = widgetConfig(w, current) as {
      position: [number, number]
      rule?: AssetObject['rule']
    }
    let ref = ir.objects.find((o) => o.id === w.id)
    if (!ref) {
      const forge = w.type === 'forge' ? forgeWidget.parse(config) : undefined
      const rule = forge?.app?.rule ?? forge?.behavior?.rule ?? config.rule
      ref = {
        kind: 'asset',
        id: w.id,
        asset: w.asset,
        position: config.position,
        ...(rule ? { rule } : {}),
      }
      ir.objects.push(ref)
    }
    if (ref.kind !== 'asset') continue
    if (w.type === SIMREADY_WIDGET) {
      ref.position = config.position
      ref.size = w.size
    }
    const ecs = objectEcs(spec, w.id)
    if (ecs && (ref.ecs || ecs.container?.level || ecs.slots?.some((s) => s.container.level)))
      ref.ecs = { ...ref.ecs, ...ecs }
  }
}
