import { publicHomeCharacter } from './home-profile'
export * from './home-profile'
import { readHabitat } from '../composer/habitat'
import { openHabitat, saveHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import type { WorldIR } from '../world-ir/ir'
import { liveWorldIR } from '../world-ir/source'

/** Rebuild the public archive without a personal appearance, actor selection or operation history.
 * Private inventory and provider settings stay outside the public room. */
export function shareHome(session: StudioSession, skin: string, source?: WorldIR) {
  if (session.status !== 'idle') throw Error('请先结束当前预览')
  const { spec } = readHabitat(session.current)
  delete spec.capabilityState
  spec.character = publicHomeCharacter(spec.character)
  const ir = source && liveWorldIR(source, spec, skin)
  return saveHabitat(openHabitat(spec).session, skin, { worldIR: ir, stripBusiness: true })
}
