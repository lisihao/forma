import type { ActorCustomizationDescriptor } from '../../src/plugins/types'
import { cuts, palette, styles } from './palette'

const slider = (id: string, label: string) => ({ id, label, min: -1, max: 1, step: 0.01, default: 0 })
const options = (entries: Record<string, string>) =>
  Object.entries(entries).map(([id, label]) => ({ id, label }))

export const customize: ActorCustomizationDescriptor = {
  capabilities: { preview: true, morphs: true, garments: true, colors: true, presets: true },
  portable: true,
  morphGroups: [
    {
      id: 'face',
      label: '脸型',
      sliders: [
        slider('cheekWidth', '脸颊宽度'),
        slider('jawContour', '下颌轮廓'),
        slider('eyeShape', '眼形'),
      ],
    },
    {
      id: 'body',
      label: '身形',
      sliders: [slider('shoulderWidth', '肩宽'), slider('waistCurve', '腰身')],
    },
  ],
  garmentSlots: [
    {
      id: 'outerwear',
      label: '外套',
      default: 'long-coat',
      options: options({ 'long-coat': '长风衣', 'cropped-jacket': '短外套' }),
    },
    {
      id: 'accessory',
      label: '配饰',
      default: 'none',
      options: options({ none: '不佩戴', 'hair-clip': '星芒发夹' }),
    },
  ],
  colors: [
    {
      id: 'iris',
      label: '瞳色',
      options: options({
        '#8c9bcf': '原色',
        '#4f86f7': '星海蓝',
        '#c97b3e': '琥珀金',
        '#3eb89a': '薄荷青',
      }),
    },
    {
      id: 'hair',
      label: '发色',
      options: options({ '#373f60': '原色', '#35416b': '海夜', '#78433e': '栗棕', '#386268': '青黛' }),
    },
    {
      id: 'highlight',
      label: '挑染',
      options: options({ '#3f62b6': '原色', '#d6a77a': '暖茶', '#81c6bb': '薄荷', '#ad8bce': '雾藤' }),
    },
  ],
  presets: (Object.keys(styles) as (keyof typeof styles)[]).map((id) => ({
    id,
    label: styles[id].title,
    sample: styles[id].iris,
    value: { preset: id },
  })),
  palette: (Object.keys(cuts) as (keyof typeof cuts)[]).map((id) => ({
    id,
    label: cuts[id].label,
    value: id,
  })),
  toggle: { id: 'pistol', label: '手枪配件' },
  fittingCue: {
    label: '抬臂试穿',
    cue: { id: 'pilot-fit', intent: 'point', mood: 'happy', durationMs: 3500 },
  },
  resolve: palette,
}
