import { homeConfig } from '../../plugins/world-co-built-home/config'
import { readHabitat, type HabitatSpec } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { bookOpened } from './runtime'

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
  if (
    prior?.entities?.open ||
    !prior?.capabilities?.items.some((i) => i.binding.trigger === 'book-open')
  )
    return
  const base = session.revision
  const preview = session.shown
  queueMicrotask(() => {
    if (session.status !== 'idle' || session.revision !== base + 1) return
    if (
      session.current !== preview &&
      !prior.skills?.items.some((s) => s.enabled && s.trigger.type !== 'skill_invoke')
    )
      return
    const next = homeConfig(readHabitat(session.current).spec)
    if (next?.entities?.open && next.entities.revision > (prior.entities?.revision ?? 0))
      void bookOpened(session)
  })
}
