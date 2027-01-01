import { z } from 'zod'
import { registerAI } from '../../src/plugins/ai-manifest'
import type { FormaPlugin } from '../../src/plugins/types'
import { knownRooms, searchRooms } from './catalog'
import manifest from './plugin.json'
const slots = ['window', 'storefront', 'opening', 'portal']
const id = z.string().regex(/^[a-z][a-z0-9-]{0,55}$/)
const term = z.string().max(64).optional()
const list = z.strictObject({ style: term, mood: term, roomType: term })
export const attachInput = z.strictObject({
  targetWindowIds: z.array(z.string().min(1).max(96)).min(1).max(64),
  packUri: z.string().regex(/^depth-interior:\/\/[a-z][a-z0-9-]{0,55}$/),
  exposure: z.number().min(0.2).max(4).optional(),
  glassReflectivity: z.number().min(0).max(1).optional(),
})
export const bakeInput = z.strictObject({
  packId: id,
  title: z.string().min(1).max(56),
  tags: z.array(z.string().max(50)).max(20).optional(),
  roomSceneIr: z.record(z.string(), z.unknown()),
  windowSize: z.tuple([z.number().min(0.5).max(40), z.number().min(0.5).max(15)]),
  depthMeters: z.number().min(1).max(24),
  quality: z.enum(['fast', 'lumen-pt']).default('fast'),
})
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    registerAI(host, {
      id: 'depth-interior',
      title: manifest.title,
      forWidgets: ['assembly'],
      guidance:
        '外部看窗户需真实纵深时先 list。已有包直接 attach，在玻璃 piece 写入 interior URI。没有符合要求的布置就用室内 World IR 调 bake 后再 attach。不要堆假家具。',
      assets: knownRooms,
      tools: () => [
        {
          id: 'depth-interior.list',
          description: '查看、搜索已安装的窗景包。List existing interiors.',
          scope: 'read',
          slots,
          params: list,
          run: (raw) => searchRooms(list.parse(raw)),
        },
        {
          id: 'depth-interior.attach',
          description: '把已有室内包换到楼层的玻璃窗或门面。Apply an existing view to a window.',
          scope: 'preview',
          slots,
          params: attachInput,
        },
        {
          id: 'depth-interior.bake',
          description:
            '现场新建、布置并烘焙室内包再挂窗，适用于没有对应预设的房间和家具组合。Create a new room.',
          scope: 'make',
          slots,
          params: bakeInput,
          run: async (raw, host, signal) => {
            const { bakeAndRegister } = await import('./bake')
            return bakeAndRegister(bakeInput.parse(raw), signal, host)
          },
        },
      ],
    })
  },
}
export default plugin
