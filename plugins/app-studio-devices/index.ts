import { z } from 'zod'
import type { FormaPlugin } from '../../src/plugins/types'
import { registerAI } from '../../src/plugins/ai-manifest'
import manifest from './plugin.json'
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    registerAI(host, {
      id: 'desktop',
      title: manifest.title,
      forWidgets: ['assembly'],
      guidance: '声音和网页交给带物件入口的 C1 应用。外部调用由用户逐次批准，模型无权决定 URL 或命令。',
      tools: () => [
        {
          id: 'desktop.radio',
          slots: ['receiver'],
          scope: 'device',
          description: '收音机放音乐、换台、暂停、关掉声音。Play music, tune or stop the radio.',
          params: z.strictObject({
            action: z.enum(['play', 'next', 'pause', 'stop', 'resume']),
            station: z.enum(['jazz', 'sea']).optional(),
          }),
        },
        {
          id: 'desktop.browser',
          slots: ['computer'],
          scope: 'device',
          description: '在电脑上打开网页，浏览设计参考、查资料。Open a website on the desk computer.',
          params: z.strictObject({ action: z.enum(['open', 'close']) }),
        },
      ],
    })
  },
}
export default plugin
