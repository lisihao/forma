import type { FormaPlugin } from '../../src/plugins/types'
import { sourcePath, wasmPath } from '../material-matsynth/kernel'
import manifest from './plugin.json'
import { facadeSchema, describeFacade, slatCount } from './model'
import { mountFacade } from './render'
export default {
  ...manifest,
  apiVersion: 1,
  register(host) {
    host.widgets.register({
      id: 'facade',
      title: '参数窗墙',
      schema: facadeSchema,
      resources: [wasmPath, sourcePath],
      describe: describeFacade,
      parameters: [
        { key: 'width', label: '窗洞净宽', kind: 'range', min: 1200, max: 2900, step: 50, unit: 'mm' },
        { key: 'radius', label: '圆角半径', kind: 'range', min: 0, max: 350, step: 10, unit: 'mm' },
        {
          key: 'pitch',
          label: '格栅最大间距',
          kind: 'range',
          min: 100,
          max: 300,
          step: 10,
          unit: 'mm',
        },
        {
          key: 'finish',
          label: '窗框与格栅材质',
          kind: 'choice',
          options: { oak: '天然橡木', metal: '拉丝金属', stone: '浅色石材' },
        },
        { key: 'detail', label: '精细材质', kind: 'switch' },
      ],
      mount: mountFacade,
      hint: '点选墙体、窗框或格栅，检查构件',
      summary: (c) => c.width + ' mm　' + slatCount(c) + ' 片格栅',
      bindings: { width_mm: (c) => c.width, slats: (c) => slatCount(c) },
      bindingDomains: { width_mm: { min: 1200, max: 2900 }, slats: { min: 2, max: 11 } },
    })
  },
} satisfies FormaPlugin
