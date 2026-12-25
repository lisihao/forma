import { parseEnvironmentPrompt } from '../composer/environment-law'
import type { FormaPlugin } from './types'

export const builtinModels: FormaPlugin[] = [
  {
    id: 'model-rules',
    apiVersion: 1,
    version: '0.1.0',
    title: '离线规则',
    description: '使用内置规则语法。',
    register(host) {
      host.models.register({
        id: 'rules',
        title: '离线规则',
        mode: 'offline',
        plan: parseEnvironmentPrompt,
      })
    },
  },
  {
    id: 'model-device',
    apiVersion: 1,
    version: '0.1.0',
    title: 'Apple 本机模型',
    description: '使用本机模型服务。',
    register(host) {
      host.models.register({
        id: 'device',
        title: 'Apple 本机模型',
        mode: 'device',
        plan(prompt, context) {
          if (!context.device) throw Error('本机模型不可用')
          return context.device(prompt, context.signal)
        },
      })
    },
  },
]
