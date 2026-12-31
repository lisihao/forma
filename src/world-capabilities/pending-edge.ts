import type { HabitatSpec } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'

// Only a real room action can attach a private edge observer to a detached draft.
// Other worlds need neither the room registry nor the Wasm verifier at startup.
type Observer = (session: StudioSession, before: HabitatSpec) => void
const pending = new WeakMap<object, Observer>()
export function registerRoomEdge(draft: HabitatSpec, observer: Observer) {
  pending.set(draft, observer)
}
export function afterRoomPreview(session: StudioSession, before: HabitatSpec, input: unknown) {
  if (!input || typeof input !== 'object') return
  const observe = pending.get(input)
  pending.delete(input)
  observe?.(session, before)
}
