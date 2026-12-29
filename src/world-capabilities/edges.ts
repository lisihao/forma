import { homeConfig } from '../../plugins/world-co-built-home/config'
import { readHabitat, type HabitatSpec } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { roomRegistry } from '../habitat/home-room'
import { dispatchComputation } from './runtime'
import { sameData } from './schema'

// Private provenance of a detached action draft. JSON import, history, camera
// changes and a programmatic inverse can never manufacture this marker.
const actions = new WeakSet<object>()
export function markRoomAction(spec: HabitatSpec) {
  actions.add(spec)
}

/** Native actions, the planner and saved skills all publish their prepared
 * room in the same synchronous turn. A rule may amend it before adoption.
 * Observe the settled edge only after that turn, never the speculative draft. */
export function afterRoomPreview(session: StudioSession, before: HabitatSpec, input: unknown) {
  if (!input || typeof input !== 'object' || !actions.delete(input)) return
  const prior = homeConfig(before)
  const watched = prior?.capabilities?.items.filter((i) => i.binding.trigger !== 'manual')
  if (!prior || !watched?.length) return
  const previous = roomRegistry(readHabitat(session.current)).snapshot()
  const base = session.revision
  const preview = session.shown
  queueMicrotask(() => {
    if (session.status !== 'idle' || session.revision !== base + 1) return
    if (
      session.current !== preview &&
      !prior.skills?.items.some((s) => s.enabled && s.trigger.type !== 'skill_invoke')
    )
      return
    const view = readHabitat(session.current)
    const next = homeConfig(view.spec)
    if (!next?.entities || next.entities.revision <= (prior.entities?.revision ?? 0)) return
    const settled = roomRegistry(view).snapshot()
    for (const item of watched) {
      const { targetId, trigger, capabilityId } = item.binding
      if (!next.capabilities?.items.some((row) => sameData(row, item))) continue
      const from = previous.entities.find((e) => e.id === targetId)
      const to = settled.entities.find((e) => e.id === targetId)
      if (!from || !to) continue
      if (
        trigger === 'book-open'
          ? from.kind === 'book' && !from.state.open && to.state.open
          : !sameData(from.state, to.state)
      )
        void dispatchComputation(session, capabilityId)
    }
  })
}
