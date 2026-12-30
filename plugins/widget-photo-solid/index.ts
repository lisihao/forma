import { z } from 'zod'
import type { AssemblyEditor, FormaPlugin } from '../../src/plugins/types'
import manifest from './plugin.json'
import { mountPhotoSolid } from './render'

const base64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
export function decodeBase64(s: string): Uint8Array {
  const raw = atob(s)
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}
function webp(s: string): boolean {
  try {
    const b = decodeBase64(s),
      d = new DataView(b.buffer),
      text = (i: number) => String.fromCharCode(...b.subarray(i, i + 4))
    if (
      b.length < 30 ||
      text(0) !== 'RIFF' ||
      d.getUint32(4, true) + 8 !== b.length ||
      text(8) !== 'WEBP'
    )
      return false
    let p = 12,
      images = 0,
      canvas: number[] | undefined,
      dims: number[] | undefined
    while (p + 8 <= b.length) {
      const type = text(p),
        n = d.getUint32(p + 4, true),
        start = p + 8,
        end = start + n
      if (end > b.length || end + (n & 1) > b.length) return false
      if (type === 'VP8X') {
        if (n !== 10 || canvas || b[start] & 0xe3) return false
        canvas = [
          1 + b[start + 4] + (b[start + 5] << 8) + (b[start + 6] << 16),
          1 + b[start + 7] + (b[start + 8] << 8) + (b[start + 9] << 16),
        ]
      } else if (type === 'VP8 ') {
        if (n < 10 || b[start + 3] !== 0x9d || b[start + 4] !== 1 || b[start + 5] !== 0x2a) return false
        dims = [d.getUint16(start + 6, true) & 0x3fff, d.getUint16(start + 8, true) & 0x3fff]
        images++
      } else if (type === 'VP8L') {
        if (n < 5 || b[start] !== 0x2f || b[start + 4] & 0xe0) return false
        const bits = d.getUint32(start + 1, true)
        dims = [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]
        images++
      } else if (type !== 'ALPH') return false
      p = end + (n & 1)
    }
    return (
      p === b.length &&
      images === 1 &&
      !!dims &&
      dims.every((x) => x > 0 && x <= 4096) &&
      dims[0] * dims[1] <= 16777216 &&
      (!canvas || (canvas[0] === dims[0] && canvas[1] === dims[1]))
    )
  } catch {
    return false
  }
}
export const photoSolidSchema = z
  .strictObject({
    position: z.tuple([z.number().finite(), z.number().finite()]),
    angle: z.number().int().min(-180).max(180),
    height: z.number().int().min(10).max(50).default(28),
    depth: z.number().int().min(8).max(80),
    stand: z.enum(['oval', 'plinth', 'none']),
    finish: z.enum(['stone', 'oak', 'metal', 'matte']),
    tone: z.enum(['ivory', 'charcoal', 'bronze', 'pearl', 'wine']),
    width: z.number().int().min(16).max(512),
    rows: z.number().int().min(16).max(512),
    field: z.string().max(349528).regex(base64),
    texture: z.string().min(1).max(700000).regex(base64).refine(webp, 'Invalid WebP'),
    progress: z.number().int().min(0).max(3),
  })
  .refine(
    (c) => {
      try {
        const grid = decodeBase64(c.field)
        return grid.length === c.width * c.rows && grid.some((v) => v !== 0)
      } catch {
        return false
      }
    },
    { message: 'Invalid depth field' },
  )
export type PhotoSolidConfig = z.infer<typeof photoSolidSchema>
const steps = [
  { id: 'stand', title: '承托' },
  { id: 'body', title: '主体成型' },
  { id: 'finish', title: '上色完成' },
]
const parameters = [
  { kind: 'range' as const, key: 'height', label: '主体高度', min: 10, max: 50, step: 1, unit: 'cm' },
  { kind: 'range' as const, key: 'depth', label: '厚度比例', min: 8, max: 80, step: 1, unit: '%' },
  { kind: 'range' as const, key: 'angle', label: '展示转角', min: -180, max: 180, step: 1, unit: '°' },
]
const editor: AssemblyEditor<PhotoSolidConfig> = {
  read: (c) => ({
    progress: c.progress,
    steps,
    parameters,
    values: { height: c.height, depth: c.depth, angle: c.angle },
  }),
  edit: (c, change) =>
    photoSolidSchema.parse({
      ...c,
      ...change.values,
      ...(change.progress === undefined ? {} : { progress: change.progress }),
    }),
}
export default {
  ...manifest,
  apiVersion: 1,
  register(host) {
    host.widgets.register<PhotoSolidConfig>({
      id: 'photo-solid',
      title: '照片立体件',
      schema: photoSolidSchema,
      assembly: editor,
      describe: (c) => ({
        position: c.position,
        bounds: [
          Math.min(1.3, (c.height * 0.025 * c.width) / c.rows),
          c.height * 0.025 + 0.08,
          (c.height * 0.025 * c.depth) / 100,
        ],
        state: { height: c.height, depth: c.depth, angle: c.angle, progress: c.progress, total: 3 },
        parts: steps
          .slice(0, c.progress)
          .map((s, i) => ({ key: s.id, title: s.title, state: { sequence: i + 1 } })),
        capabilities: ['assemble', 'set_parameter'],
      }),
      mount: mountPhotoSolid,
      hint: '选择部件查看装配进度。',
      summary: (c) => `${c.progress} / 3 步`,
    })
  },
} satisfies FormaPlugin
