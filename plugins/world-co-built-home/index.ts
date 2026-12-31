import type { FormaPlugin } from '../../src/plugins/types'
import { homeAffordances } from '../../src/world-query/home-registry'
import { homeSchema, type HomeConfig } from './config'
import { mountConsole } from './console'
import { mountHomeRoom } from './room'
import manifest from './plugin.json'

const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    host.lenses.register({
      id: 'home-glamour',
      title: '暖调写真',
      mode: 2,
      barrel: 0,
      finish: 'glamour',
    })
    host.worlds.register({
      id: 'co-built-home',
      title: '窗畔书房',
      scale: 'room',
      furnishing: { kind: 'room' },
      exposure: 1,
      reflection: 0.34,
      resources: ['/plugins/world-co-built-home/lagoon.webp'],
      mount: mountHomeRoom,
    })
    host.affordances.register(homeAffordances)
    host.widgets.register<HomeConfig>({
      id: 'home-console',
      requires: [
        { port: 'widgets', id: 'keepsake' },
        { port: 'affordances', id: 'wasm-local' },
      ],
      title: '游戏机',
      hint: '点电视或手柄，一起去渡口',
      schema: homeSchema,
      bindings: { night: (config) => Number(config.time === 'night') },
      bindingDomains: { night: [0, 1] },
      mount: mountConsole,
    })
  },
}
export default plugin
