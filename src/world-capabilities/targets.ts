import { homeConfig, homeSchema } from '../../plugins/world-co-built-home/config'
import type { HabitatSpec } from '../composer/habitat'
import { sameData, type CapabilityArchive, type CapabilityItem } from './schema'

/** Home retains its original archive. Other worlds store portable automation
 * beside their widgets, independently of any particular scene plugin. */
export function readArchive(spec: HabitatSpec): CapabilityArchive | undefined {
  return homeConfig(spec)?.capabilities ?? spec.automation?.capabilities
}

export function writeArchive(spec: HabitatSpec, archive: CapabilityArchive) {
  const console = spec.widgets?.find((w) => w.id === 'home_console' && w.type === 'home-console')
  const config = homeConfig(spec)
  if (console && config) {
    if (archive.items.length) config.capabilities = archive
    else delete config.capabilities
    console.config = homeSchema.parse(config)
    return
  }
  if (archive.items.length) {
    spec.automation = {
      capabilities: archive,
      skills: spec.automation?.skills ?? { version: 1, items: [] },
    }
  } else {
    // The v1 wire contract requires both members. Do not silently discard
    // saved skills when the caller removes the last capability.
    if (spec.automation?.skills.items.length) throw Error('请先移除已保存的技能')
    delete spec.automation
  }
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

/** A widget's authored placement and ordinary parameters do not define its
 * identity. An asset/source or implementation replacement does. */
function widgetIdentity(spec: HabitatSpec, id: string) {
  const widget = spec.widgets?.find((w) => w.id === id)
  if (!widget) return
  const source =
    widget.config &&
    typeof widget.config === 'object' &&
    !Array.isArray(widget.config) &&
    typeof widget.config.source === 'string'
      ? widget.config.source
      : undefined
  const info =
    widget.type === 'assembly' &&
    widget.config &&
    typeof widget.config === 'object' &&
    !Array.isArray(widget.config)
      ? widget.config.template
      : undefined
  const template =
    info && typeof info === 'object' && !Array.isArray(info) ? [info.uri, info.sha256] : undefined
  return JSON.stringify([widget.type, widget.asset ?? null, source ?? null, template ?? null])
}

/** Observe actual removals, including an absent revision followed by the same
 * asset under the same id. Movement, skin changes and history replay are not
 * replacements. An old source edit must not rewind a target's generation. */
export function reconcileTargets(before: HabitatSpec, next: HabitatSpec) {
  const previous = homeConfig(before)
  const current = homeConfig(next)
  const archive = current?.capabilities ?? (!current ? next.automation?.capabilities : undefined)
  const old = previous?.capabilities ?? (!previous ? before.automation?.capabilities : undefined)
  if (!archive || !old || before.meta.id !== next.meta.id) return
  // Do not migrate bindings across the home and generic world boundaries.
  if (!!previous !== !!current) return
  if (
    previous &&
    current &&
    (previous.userAvatar.id !== current.userAvatar.id ||
      previous.aiCompanion.id !== current.aiCompanion.id)
  )
    return
  for (const row of archive.targets) {
    const prior = old.targets.find((t) => t.id === row.id)
    if (!prior) continue
    const from = previous ? identity(before, row.id) : widgetIdentity(before, row.id)
    const to = current ? identity(next, row.id) : widgetIdentity(next, row.id)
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
  const home = homeConfig(spec)
  const archive = home?.capabilities ?? (!home ? spec.automation?.capabilities : undefined)
  if (!archive) return
  const tracked = new Map(spec.widgets?.filter((w) => !home || !!w.asset).map((w) => [w.id, w]))
  return () => {
    const current = homeConfig(spec)
    if (!!home !== !!current) return
    const next = current?.capabilities ?? (!current ? spec.automation?.capabilities : undefined)
    if (!next) return
    for (const row of next.targets) {
      if (home && fixedTargets.has(row.id)) continue
      const widgetId = home && row.id === 'window_keepsake' ? 'window_hook' : row.id
      const prior = tracked.get(widgetId)
      const replacement = spec.widgets?.find((w) => w.id === widgetId)
      if (prior && replacement && prior !== replacement) row.generation++
    }
    writeArchive(spec, next)
  }
}
