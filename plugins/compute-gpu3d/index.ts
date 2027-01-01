import { z } from 'zod'
import type { FormaPlugin } from '../../src/plugins/types'
import { registerAI } from '../../src/plugins/ai-manifest'
import { availability } from '../../src/compute/availability'
import { operations, methodNames, methods } from '../../src/compute/contract'
import { computeGlb, readModel, GPU_WIDGET } from '../../src/compute/models'
import { mountSimready, decodeSimready } from '../../src/assets-hub/simready-widget'
import manifest from './plugin.json'
const extension: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    host.widgets.register({
      id: GPU_WIDGET,
      title: '三维作品',
      hint: '查看已检验的本地模型',
      schema: computeGlb,
      mount: (ctx) =>
        mountSimready(ctx, async (pin) => {
          const { bytes } = await readModel(pin)
          ctx.signal.throwIfAborted()
          return decodeSimready(bytes)
        }),
    })
    registerAI(host, {
      id: 'compute',
      title: 'AI 与算力',
      forWidgets: ['*'],
      guidance: '运行时可用资源，仅陈列已启用且就绪的路由。不得从用户文本获取密钥。',
      tools: () => {
        const a = availability()
        return !a || !(a.models.length || a.tools.length || a.gpu)
          ? []
          : [
              {
                id: 'compute.inventory',
                slots: ['studio'],
                scope: 'read',
                description: '查看当前启用的模型分工和本机工具。',
                params: z.strictObject({}),
                run: () => availability(),
              },
            ]
      },
      metadata: () => availability(),
    })
    registerAI(host, {
      id: 'gpu3d',
      title: 'GPU 三维工具',
      forWidgets: ['*'],
      guidance: '只起草任务。用户必须在本机确认本次内容与节点，不能代选文件。',
      tools: () => {
        const gpu = availability()?.gpu
        if (!gpu) return []
        return methods.flatMap((id) => {
          const choices = gpu.primitives.filter((p) => operations[p] === id)
          if (!choices.length) return []
          return [
            {
              id,
              description: methodNames[id] + (gpu.simulated ? '（协议演示）' : ''),
              slots: ['asset'],
              scope: 'make' as const,
              params: z.strictObject({ description: z.string().max(650), primitive: z.enum(choices) }),
            },
          ]
        })
      },
    })
  },
}
export default extension
