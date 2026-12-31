import { worldSkins } from '../composer/world-skins'
import { habitatLights } from '../composer/world-resources'
import type { FormaPlugin } from './types'

export const builtinWorlds: FormaPlugin[] = Object.entries(worldSkins).map(([id, style]) => ({
  id: 'world-' + id,
  apiVersion: 1,
  version: '0.1.0',
  title: style.title,
  description: style.title + '的桌面、庭院与烘焙光照。',
  register(host) {
    const profile = id as keyof typeof habitatLights
    host.worlds.register({
      id,
      title: style.title,
      scale: 'desk',
      furnishing: { kind: 'room', lightmap: id },
      exposure: style.exposure,
      reflection: style.reflection,
      audio: { air: style.air, ...style.mix },
      resources: [habitatLights[profile]],
      mount(ctx) {
        ctx.furnish({ modern: style.modern, lightmap: id })
        return { update() {}, dispose() {} }
      },
    })
  },
}))
