import { z } from 'zod'
import { motionContext } from '../../src/motion/scope'
import { registerAI } from '../../src/plugins/ai-manifest'
import type { FormaPlugin } from '../../src/plugins/types'
import manifest from './plugin.json'

const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    const id = 'raysynapse'
    host.navigation.register({
      id,
      title: manifest.title,
      async create(floor, body, signal) {
        const { create } = await import('./provider')
        return create(floor, body, signal)
      },
    })
    registerAI(host, {
      id: 'navigation',
      title: manifest.title,
      forWidgets: ['*'],
      guidance: '只去现场可用的座位。保留障碍物，通路被封时停下并告知用户。',
      metadata: () => ({ provider: id, version: '0.1.0-alpha.14', unit: 'm', dynamic: true }),
      tools: () => {
        const room = motionContext()
        if (room?.navigation !== id || room.busy) return []
        return room.seats.map(({ ref, title }) => ({
          id: 'navigation.' + ref.objectId,
          description: '规划避障路线，绕过家具走到' + title + '坐下，途中遇阻重新选路',
          slots: [ref.objectId],
          scope: 'make',
          params: z.strictObject({}),
          run: (_, host, signal) =>
            host.effect(
              'motion.sit',
              { seat: ref.objectId, pose: 'closed', hands: 'separate' },
              signal,
            ),
        }))
      },
    })
  },
}
export default plugin
