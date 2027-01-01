import { z } from 'zod'
import { PointLight } from 'three'
import { registerAI, type StudioTool } from '../../src/plugins/ai-manifest'
import type { FormaPlugin } from '../../src/plugins/types'
import { showcaseSchema } from '../../src/showcase/contracts'
import manifest from './plugin.json'
import installed from '../../tools/showcase/installed'
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    let current: object | undefined,
      learned = false
    host.widgets.register({
      id: 'showcase',
      title: manifest.title,
      schema: showcaseSchema,
      requires: installed.map((s) => ({ port: 'affordances' as const, id: 'circle-' + s.id })),
      mount({ root }) {
        const bounce = new PointLight(0xffe5da, 4.2, 4.8, 2)
        root.add(bounce)
        return {
          update({ config, view }) {
            current = root
            learned = !!config.learned
            const { x, z } = view.guide.pose
            root.updateWorldMatrix(true, false)
            bounce.position.set(x + 1.32, 2.15, z + 0.95)
            root.worldToLocal(bounce.position)
          },
          dispose() {
            bounce.removeFromParent()
            if (current === root) {
              current = undefined
              learned = false
            }
          },
        }
      },
    })
    registerAI(host, {
      id: 'showcase',
      title: manifest.title,
      forWidgets: ['showcase'],
      guidance: '只控制镜头或保存当前光绘。',
      tools() {
        if (!current) return []
        const list: StudioTool[] = []
        function add(id: string, description: string) {
          list.push({
            id: 'showcase.' + id,
            scope: 'make',
            description,
            slots: ['showcase'],
            params: z.strictObject({}),
          })
        }
        add('portrait', '黄昏人像特写，推近镜头看脸')
        add('wide', '拉回全景，重新远眺')
        add('teach', '记住刚画的法阵，把这个技能教给她')
        if (learned) {
          add('recall', '施展学过的星潮，再放一次我教你的技能')
          add('forget', '忘记或移除学过的星潮技能')
        }
        return list
      },
    })
  },
}
export default plugin
