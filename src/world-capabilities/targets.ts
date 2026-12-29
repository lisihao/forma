import { homeConfig, homeSchema } from '../../plugins/world-co-built-home/config'
import type { HabitatSpec } from '../composer/habitat'
import { sameData, type CapabilityArchive, type CapabilityItem } from './schema'

export function writeArchive(spec: HabitatSpec, archive: CapabilityArchive) {
  const console = spec.widgets?.find((w) => w.id === 'home_console' && w.type === 'home-console')
  const config = homeConfig(spec)
  if (!console || !config) throw Error('当前世界没有书房')
  if (archive.items.length) config.capabilities = archive
  else delete config.capabilities
  console.config = homeSchema.parse(config)
}

const fixedTargets = new Set([
  'desk_book',
  'desk_cup',
  'desk_lamp',
  'reading_chair',
  'study_desk',
  'window_shelf',
  'home_console',
  'window_hook',
  'corner_plant',
  'turntable_player',
])
function identity(spec: HabitatSpec, id: string) {
  // The hook is permanent. Its changeable occupant is a separate query entity.
  if (id === 'window_keepsake') return spec.widgets?.find((w) => w.id === 'window_hook')?.asset
  if (fixedTargets.has(id)) return id
  return spec.widgets?.find((w) => w.id === id)?.asset
}

/** Observe actual removals, including an absent revision followed by the same
 * asset under the same id. Movement, skin changes and history replay are not
 * replacements. An old source edit must not rewind a target's generation. */
export function reconcileTargets(before: HabitatSpec, next: HabitatSpec) {
  const previous = homeConfig(before)
  const current = homeConfig(next)
  const archive = current?.capabilities
  if (
    !archive ||
    !previous?.capabilities ||
    before.meta.id !== next.meta.id ||
    previous.userAvatar.id !== current.userAvatar.id ||
    previous.aiCompanion.id !== current.aiCompanion.id
  )
    return
  const old = previous.capabilities
  for (const row of archive.targets) {
    const prior = old.targets.find((t) => t.id === row.id)
    if (!prior) continue
    const from = identity(before, row.id)
    const to = identity(next, row.id)
    row.present = !!to
    row.generation = Math.max(
      row.generation,
      prior.generation + Number(!!to && (!prior.present || from !== to)),
    )
  }
  writeArchive(next, archive)
  // Public recompilation has no private state. Restore only unchanged
  // bindings for the same identities. Uninstalling the last item clears it.
  if (!next.capabilityState && before.capabilityState) {
    const items = before.capabilityState.items.filter(({ bindingId }) => {
      const match = (item: CapabilityItem) => item.binding.id === bindingId
      return sameData(archive.items.find(match), old.items.find(match))
    })
    if (items.length) next.capabilityState = { version: 1, items: structuredClone(items) }
  }
}

// An in-place Studio edit can remove and recreate an asset in a single turn.
// Compare the draft's actual objects before serialization erases their identity.
export function trackTargetInstances(spec: HabitatSpec) {
  const archive = homeConfig(spec)?.capabilities
  if (!archive) return
  const tracked = new Map(spec.widgets?.filter((w) => w.asset).map((w) => [w.id, w]))
  return () => {
    const next = homeConfig(spec)?.capabilities
    if (!next) return
    for (const row of next.targets) {
      if (fixedTargets.has(row.id)) continue
      const widgetId = row.id === 'window_keepsake' ? 'window_hook' : row.id
      const prior = tracked.get(widgetId)
      const replacement = spec.widgets?.find((w) => w.id === widgetId)
      if (prior && replacement && prior !== replacement) row.generation++
    }
    writeArchive(spec, next)
  }
}
