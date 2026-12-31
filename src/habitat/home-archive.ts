import { homeConfig, type HomeConfig } from '../../plugins/world-co-built-home/config'
import { readHabitat, type HabitatSpec } from '../composer/habitat'
import { openHabitat, saveHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import type { WorldIR } from '../world-ir/ir'
import { liveWorldIR } from '../world-ir/source'

export const worldKey = 'forma.home.workspace.v1'
export function memoryKey(world: string, { userAvatar, aiCompanion }: HomeConfig) {
  return ['forma.home.private.v1', world, userAvatar.id, aiCompanion.id].join('/')
}

/** Both the editable blueprint and the HTML player start with this public
 * projection. A model follow-up, clipboard copy or JSON download uses it too. */
export function publicHomeCharacter<T extends { actor?: string; appearance?: unknown }>(character: T) {
  const publicRole = { ...character, actor: 'anime-code' }
  delete publicRole.appearance
  return publicRole
}

/** Editing the public cartridge must not replace a private companion. Only
 * preserve the local look for the same pair and an unchanged stock projection. */
export function retainHomeLook(previous: HabitatSpec, next: HabitatSpec): HabitatSpec {
  const from = homeConfig(previous)
  const to = homeConfig(next)
  if (
    !from ||
    !to ||
    previous.meta.id !== next.meta.id ||
    from.userAvatar.id !== to.userAvatar.id ||
    from.aiCompanion.id !== to.aiCompanion.id ||
    next.character.actor !== 'anime-code' ||
    next.character.appearance
  )
    return next
  const character = { ...next.character, actor: previous.character.actor ?? 'lin' }
  if (previous.character.appearance)
    character.appearance = structuredClone(previous.character.appearance)
  return { ...next, character }
}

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
