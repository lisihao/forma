import { z } from 'zod'
import type { FormaPlugin } from '../../src/plugins/types'
import { registerAI, type StudioTool } from '../../src/plugins/ai-manifest'
import { pose, hands, gesture, id } from '../../src/motion/contracts'
import { motionContext } from '../../src/motion/scope'
import { preferredGaits } from '../../src/motion/gait'
import catalog from '../../src/motion/catalog.json'
import manifest from './plugin.json'
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    registerAI(host, {
      id: 'motion',
      title: manifest.title,
      forWidgets: ['*'],
      guidance: '保持当前演员身份。只能使用现场登记的座位，先确认席位，再由宿主执行。',
      metadata: () => ({
        format: 'VRMA / FPM1',
        presets: pose.options,
        gaits: motionContext()?.gaits ?? preferredGaits,
        hands: hands.options,
        clips: catalog.clips.map((c) => ({ id: c.id, role: c.role, source: c.sourceKind })),
      }),
      resources: catalog.clips.map((c) => '/plugins/motion-poise/' + c.vrma),
      tools: () => {
        const current = motionContext()
        if (!current) return []
        const actions: StudioTool[] = []
        const add = (name: string, description: string, params: z.ZodType, slots = ['actor']) =>
          actions.push({ id: 'motion.' + name, scope: 'make', description, slots, params })
        if (current.busy) {
          add('cancel', '中断当前动作并恢复上一次稳态', z.strictObject({}))
          return actions
        }
        const seats = current.seats.map((s) => s.ref.objectId)
        if (seats.length) {
          add(
            'sit',
            '走到指定椅子坐下，可同时指定跷哪条腿、双手叠放。',
            z.strictObject({ seat: z.enum(seats), pose, hands }),
            seats,
          )
          add(
            'walk',
            '只步行到指定物件前停下，保持站立。',
            z.strictObject({ targetId: id, gait: z.enum(preferredGaits).optional() }),
            seats,
          )
        }
        if (current.posture?.pose) {
          add('pose', '保持坐姿，调整并膝、侧坐、交踝或跷腿与双手。', z.strictObject({ pose, hands }))
          if (current.posture.pose.startsWith('cross'))
            add('swap', '换条腿，调换两腿交叠的顺序，原本在下的腿放到上面。', z.strictObject({}))
          add('stand', '从椅子上站起来，离开坐姿，双脚站稳。', z.strictObject({}))
        }
        add(
          'gesture',
          '坐着或站着点头、说话、倾听、致意，不改变当前体态。',
          z.strictObject({ gesture }),
        )
        return actions
      },
    })
  },
}
export default plugin
