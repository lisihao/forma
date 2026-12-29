import { homeConfig, homeSchema, type HomeConfig } from '../../plugins/world-co-built-home/config'
import { widgetConfig, type HabitatView } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { plugins } from '../plugins/catalog'
import { projectCapabilities } from '../world-capabilities/registry'
import { markRoomAction } from '../world-capabilities/edges'
import {
  createHomeRegistry,
  homeEntityState,
  AffordanceRegistry,
  type DeskAsset,
  type HomeEntityState,
  type WorldSnapshot,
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
  return createHomeRegistry(config, keepsake, plugins.affordances.list(), items, (registry) => {
    if (config.capabilities && plugins.compute.get('wasm-local'))
      projectCapabilities(registry, config.capabilities)
  })
}

export type Stance = WorldSnapshot['actor']

/** Old rooms predate a separate interaction origin for the host. Never infer it from a
 * camera, a rendered skeleton, or the traveller's last stop. */
function hostStance(config: HomeConfig): Stance {
  return {
    at: 'host',
    origin: config.aiCompanion.home.origin ?? [3.21, 1.48, 1.46],
    reach: config.aiCompanion.capabilities.reach,
  }
}

// A local stance is shared by the routine and explicitly delegated rules, never by
// different sessions, identity pairs or portable recipients. It is not an undo event.
const companions = new WeakMap<StudioSession, { pair: string; stance: Stance }>()
export function companionFrame(session: StudioSession, config: HomeConfig) {
  const pair = config.userAvatar.id + '/' + config.aiCompanion.id
  const previous = companions.get(session)
  if (previous?.pair === pair) return previous
  const frame = { pair, stance: hostStance(config) }
  companions.set(session, frame)
  return frame
}

/** A private action frame over the very same registered definitions and live entity facts.
 * The world supplies reach even when continuing an approach from a previous step. */
export function companionRegistry(view: HabitatView, stance?: Stance) {
  const room = roomRegistry(view)
  const world = room.snapshot()
  world.actor = hostStance(homeConfig(view.spec)!)
  if (stance) {
    world.actor.at = stance.at
    world.actor.origin = stance.origin
  }
  return new AffordanceRegistry(world, {
    revision: room.revision,
    install(registry) {
      for (const def of room.list()) registry.register(def)
    },
  })
}

/** Encode into a detached Habitat draft. The caller owns the single Workspace commit. */
export function projectRoom(
  view: HabitatView,
  registry: AffordanceRegistry,
  bindings = homeConfig(view.spec)?.entities?.bindings,
  actor: 'userAvatar' | 'aiCompanion' | 'restore' = 'userAvatar',
) {
  const proposed = registry.snapshot()
  // entities.at is the travelling user's legacy field. The host's approach is private.
  if (actor === 'aiCompanion') proposed.actor = roomRegistry(view).snapshot().actor
  const previous = homeConfig(view.spec)?.entities
  const entities: HomeEntityState = homeEntityState(proposed, registry.revision, bindings, previous)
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
  if (actor !== 'restore') markRoomAction(view.spec)
  return restored
}
