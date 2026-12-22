import { definePlace } from '../../src/places/place'

export const habit = definePlace({
  title: '晚风花房',
  sky: 'dusk',
  layout: 'court',
  resident: '林澄',
  style: 'potter',
  role: '园丁',
  intro: '给今天留一点安静的时间。每专注一刻钟，就来添一片叶子。',
  state: { minutes: 0 },
  items: [
    {
      kind: 'planter',
      id: 'fern',
      name: '专注盆栽',
      tone: 'ember',
      info: '每次完成一刻钟的专注，记下一次，泥盆边的小芽会长高一点。',
      metrics: [{ label: '今日专注', value: 'minutes', unit: '分钟', start: 0, goal: 90 }],
      actions: [
        { label: '完成一刻钟', when: 'minutes < 90', set: { minutes: 'minutes + 15' } },
        { label: '开始新一天', when: 'minutes > 0', set: { minutes: 0 } },
      ],
      parts: [
        {
          shape: 'capsule',
          at: [0.068, '.12 + minutes / 600', 0.028],
          size: [0.006, '.01 + minutes / 300', 0.006],
          material: 'leaves',
          color: 0x4d6f36,
        },
        {
          shape: 'oval',
          at: [0.086, '.14 + minutes / 300', 0.03],
          size: [0.066, 0.032, 0.018],
          rot: [0.3, 0.1, 0.55],
          material: 'leaves',
          color: 0x90ac56,
        },
        {
          shape: 'oval',
          show: 'minutes >= 90',
          at: [0.062, 0.465, 0.03],
          size: [0.06, 0.046, 0.055],
          material: 'matte',
          color: 0xffba57,
        },
      ],
    },
    { kind: 'clock', name: '黄铜钟', tone: 'honey' },
    { kind: 'lamp', name: '落日灯', tone: 'ink' },
  ],
})
