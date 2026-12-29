import { homeConfig, homeSchema } from '../../plugins/world-co-built-home/config'
import { widgetConfig, type HabitatView } from '../composer/habitat'
import { plugins } from '../plugins/catalog'
import {
  createHomeRegistry,
  homeEntityState,
  type AffordanceRegistry,
  type DeskAsset,
  type HomeEntityState,
} from '../world-query'

/** The physical hook and its installed reward have different instance identities. */
export function roomRegistry(view: HabitatView) {
  const config = homeConfig(view.spec)
  if (!config) throw Error('当前世界没有书房')
  const item = view.spec.widgets?.find((w) => w.id === 'window_hook' && w.asset)
  const keepsake = item?.asset
    ? { title: item.title ?? '窗边纪念物', asset: item.asset, glowing: !!view.environment.lampGlow }
    : undefined
  const items: DeskAsset[] = []
  for (const w of view.spec.widgets ?? []) {
    if (!w.asset || w.id === 'window_hook') continue
    const { position } = widgetConfig(w, view.spec.widgets) as { position?: [number, number] }
    if (position)
      items.push({ id: w.id, asset: w.asset, title: w.title || w.id, offset: position, size: w.size })
  }
  return createHomeRegistry(config, keepsake, plugins.affordances.list(), items)
}

/** Encode into a detached Habitat draft. The caller owns the single Workspace commit. */
export function projectRoom(
  view: HabitatView,
  registry: AffordanceRegistry,
  bindings = homeConfig(view.spec)?.entities?.bindings,
) {
  const proposed = registry.snapshot()
  const entities: HomeEntityState = homeEntityState(proposed, registry.revision, bindings)
  const widget = view.spec.widgets?.find((w) => w.id === 'home_console' && w.type === 'home-console')
  if (!widget) throw Error('找不到书房配置')
  widget.config = homeSchema.parse({ ...homeConfig(view.spec), entities })
  // Reject effects the portable home codec cannot represent. Never acknowledge a lost S0 edit.
  const restored = roomRegistry(view)
  const projected = restored.snapshot()
  // Installed and dynamically bound capabilities are sets. Their installation order
  // can differ after a round trip through the legacy remotes field.
  for (const scene of [proposed, projected]) for (const e of scene.entities) e.capabilities.sort()
  if (JSON.stringify(projected) !== JSON.stringify(proposed)) throw Error('这次效果无法保存到书房')
  return restored
}
