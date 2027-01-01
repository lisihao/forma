import { z } from 'zod'
import type { FormaPlugin } from '../../src/plugins/types'
import { registerAI } from '../../src/plugins/ai-manifest'
import { skillSchema } from '../../src/showcase/contracts'
import installed from '../../tools/showcase/installed'
export function skillPlugin(raw: unknown): FormaPlugin {
  const pack = skillSchema.parse(raw)
  const id = 'circle-' + pack.id
  return {
    id,
    title: pack.title,
    description: pack.description,
    version: '1.0.0',
    apiVersion: 1,
    register(host) {
      const lease = registerAI(host, {
        id,
        title: pack.title,
        forWidgets: ['showcase'],
        guidance: '使用已登记的光绘技能。',
        metadata: () => ({ format: pack.format, author: pack.author }),
        tools: () => [
          {
            id: id + '.cast',
            description: pack.title + '。' + pack.description,
            slots: ['ground'],
            scope: 'make',
            params: z.strictObject({}),
            run: (_, h, s) => h.effect('circle.cast', pack.effect, s),
          },
        ],
      })
      return () => lease.dispose()
    },
  }
}
export default installed.map(skillPlugin)
