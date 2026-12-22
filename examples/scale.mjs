// Only the SDK, a single projection and this application definition are needed.
import { createForma } from './forma.mjs'
import { zoneCapability, zonesEntry } from './zones.mjs'
const kit = createForma({ capabilities: [zoneCapability({ mass: 'gram' })] })
const scale = kit.define({
  title: '工作室发货台',
  sky: 'grove',
  room: {
    width: 6,
    depth: 6,
    shell: 'open',
    stations: [{ key: 'desk', label: '称重台', at: [0, 0.85, 0], size: [2.6, 1.15], form: 'table' }],
    decor: [
      {
        shape: 'box',
        at: [-0.65, 0.849, 0],
        size: [1.27, 0.005, 1.11],
        material: 'cloth',
        color: 0x365b55,
      },
    ],
    camera: { at: [0, 1.66, 2.6], look: [0, 0.91, 0], fov: 40 },
  },
  items: [
    { id: 'tea', kind: 'cup', name: '茶样', tone: 'ocean', x: 0.34, z: 0, fields: { mass: 380 } },
    { id: 'book', kind: 'book', name: '样册', x: 0.82, z: 0, fields: { mass: 760 } },
  ],
  extensions: [
    zonesEntry({
      unit: 'gram',
      zones: [
        {
          key: 'scale',
          surface: 'desk',
          label: '左侧称重区',
          rect: [-0.65, 0, 1.3, 1.15],
          value: 'mass',
          budget: 1000,
        },
      ],
    }),
  ],
})
const app = kit.mount(document.querySelector('main'), scale, { planner: false })
await app.ready
