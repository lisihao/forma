import { definePlace } from '../../src/places/place'

export const atelier = definePlace({
  title: '潮汐陶坊',
  sky: 'coast',
  layout: 'pavilion',
  seed: 13,
  resident: '阿陶',
  style: 'potter',
  role: '陶艺师',
  intro: '我刚把新坯放上桌。想做一只有宽肩的花瓶，还是先试一试釉色？',
  items: [
    {
      id: 'jar',
      kind: 'vase',
      name: '浅湾',
      tone: 'jade',
      x: -0.14,
      z: 0.1,
      info: '沿着器物轮廓拖动圆点。拉坯时，内腔和外壁一起变化。',
    },
    { id: 'bowl', kind: 'bowl', name: '白沙', tone: 'milk', x: -0.64, z: 0.09 },
    { id: 'flask', kind: 'bottle', name: '落霞', tone: 'ember', x: 0.36, z: -0.06 },
    { id: 'lamp', kind: 'lamp', name: '月升灯', tone: 'honey', x: -1.035, z: -0.21 },
    {
      id: 'cup',
      kind: 'cup',
      name: '礁石杯',
      tone: 'ink',
      x: 0.69,
      z: 0.19,
      info: '一只可以用来记录喝水次数的手作杯。',
    },
    { id: 'plant', kind: 'planter', name: '南风', tone: 'milk', surface: 'left' },
    { id: 'sculpture', kind: 'sculpture', name: '回声', tone: 'ink', surface: 'right' },
  ],
})
