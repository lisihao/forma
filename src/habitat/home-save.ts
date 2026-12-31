import { homeConfig } from '../../plugins/world-co-built-home/config'
import { readHabitat } from '../composer/habitat'
import { openHabitat, saveHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import type { WorldIR } from '../world-ir/ir'
import { liveWorldIR } from '../world-ir/source'
import { emptyMemories, memories, type Memories } from './home-runtime'

import { worldKey } from './home-archive'
export { worldKey }
/** Only the local sample reopens the last published Workspace. A portable file always
 * starts from its own archive. Neither a pending turn nor a draft can reach storage. */
export function reopenHome() {
  const text = localStorage.getItem(worldKey)
  if (!text) return
  const opened = openHabitat(JSON.parse(text))
  const { spec } = readHabitat(opened.session.current)
  if (
    !opened.worldIR ||
    spec.meta.id !== 'co-built-home' ||
    opened.skin !== 'co-built-home' ||
    !homeConfig(spec)
  )
    throw Error('存档与房间不符')
  return opened
}
export function saveWorld(session: StudioSession, source: WorldIR) {
  if (session.status !== 'idle' || source.world.id !== 'co-built-home') return
  const ir = liveWorldIR(source, readHabitat(session.current).spec, 'co-built-home')
  const current = saveHabitat(session, 'co-built-home', { worldIR: ir })
  localStorage.setItem(worldKey, JSON.stringify(current))
}

export function loadMemories(key: string) {
  const raw = localStorage.getItem(key)
  return raw ? memories.parse(JSON.parse(raw)) : emptyMemories()
}
export function storeMemories(key: string, profile: Memories) {
  localStorage.setItem(key, JSON.stringify(memories.parse(profile)))
}
