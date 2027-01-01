import { z } from 'zod'
import { registerAI } from '../../src/plugins/ai-manifest'
import type { FormaPlugin } from '../../src/plugins/types'
import { solar, signature } from '../../src/showcase/contracts'
import manifest from './plugin.json'
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    registerAI(host, {
      id: manifest.id,
      title: manifest.title,
      forWidgets: ['showcase'],
      metadata: () => ({ runtime: 'nixie-fx@0.1.28', surface: 'ground', presets: [solar] }),
      guidance: '在可用的地面画圈；再次释放用保存的技能。',
      tools: () => [
        {
          id: 'vfx-nixie.draw',
          description: '自己用手指或鼠标在地面画一个圈来创造新技能',
          slots: ['ground'],
          scope: 'preview',
          params: z.strictObject({}),
        },
        {
          id: 'vfx-nixie.cast',
          description: '直接施法，释放金色星芒魔法阵，召唤光粒',
          slots: ['ground'],
          scope: 'make',
          params: z.strictObject({}),
          run: (_, h, s) => h.effect('circle.cast', solar, s),
        },
        {
          id: 'vfx-nixie.replay',
          description: '精确回放已校验的光绘记录',
          slots: ['ground'],
          scope: 'make',
          params: signature,
          run: (p, h, s) => h.effect('circle.cast', p, s),
        },
      ],
    })
  },
}
export default plugin
