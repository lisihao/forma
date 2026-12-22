import { z } from 'zod'
import type { PlaceSpec, World, Item } from '../places/blueprint'
import type { FloorPlan } from '../places/room'
import type { PlaceCommand } from '../places/place'
import { piece, known, sizes, editions, type AssetKey } from './objects'
import { rulesOf, zoneAt, zonesEntry, zoneCapability, type RuleSet } from '../capabilities/zones'

export const settingSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1)
    .max(28)
    .regex(/^[^\p{Cc}]+$/u),
  setting: z.enum(['coast', 'studio', 'sunset']),
  layout: z.enum(['arc', 'line', 'steps', 'islands']),
  material: z.enum(['wood', 'linen', 'stone']),
  items: z.array(z.string().min(1).max(28)).min(1).max(6),
})
export type Setting = z.infer<typeof settingSchema>
export const worldOptions = {
  assets: sizes,
  capabilities: [zoneCapability({ price: 'cent', mass: 'gram' })],
}
export const stock: Setting = {
  title: '落日旧物店',
  setting: 'sunset',
  layout: 'arc',
  material: 'wood',
  items: ['罗盘', '木雕象', '青花瓶', '黄铜瓶', '铜鲸'],
}
export const placement = {
  setting: { coast: '海岸', studio: '画室', sunset: '威尼斯黄昏' },
  layout: { arc: '半弧', line: '一字排开', steps: '阶梯', islands: '独立展台' },
  material: { wood: '木台', linen: '亚麻台', stone: '石台' },
}
export const deck = 'table'
export const boardY = 0.816
export const boardZ = 0.229
const counterWidth = 2.74
export const sideKeys = ['left', 'right'] as const
export type Side = (typeof sideKeys)[number]
export const displaySide = (s: string) => (s === 'left' ? '左盘' : '右盘')
export function rules(unit: 'cent' | 'gram'): RuleSet {
  return {
    unit,
    facts: { near: { kind: 'near', within: 0.3 }, size: { kind: 'count' }, matching: { kind: 'same' } },
    zones: sideKeys.map((key, i) => ({
      key,
      surface: deck,
      rect: [i ? 0.405 : -0.405, 0, 0.754, 0.386] as [number, number, number, number],
      ...(unit === 'gram'
        ? { label: i ? '托运' : '随身', value: 'mass', budget: i ? 2500 : 900 }
        : {
            label: i ? '买下' : '借展',
            value: i ? 'price' : 'price*20/100',
            ...(!i ? { limit: 2 } : {}),
          }),
    })),
  }
}
export const display = (value: number, u: string, divisor = 1) => {
  const n = (value / divisor).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
  return u === '元' ? '¥' + n : n + ' ' + u
}
/** Solve the rear row from the actual radii. Stations are independent of both
 * business rules and object meshes. Their geometry and their support planes agree. */
export function layout(raw: Setting, program: RuleSet = rules('cent')): PlaceSpec {
  const scene = settingSchema.parse(raw)
  const ids = scene.items.map(known)
  if (new Set(ids).size !== ids.length) throw Error('每件藏品只有一件，请去掉重复名称')
  const kind = scene.layout,
    tiered = kind === 'steps' || kind === 'islands'
  const stations: FloorPlan['stations'] = [
    {
      key: deck,
      label: '操作台',
      at: [0, boardY, boardZ],
      size: [counterWidth, 0.566],
      finish: 'wood',
      color: 0xad7852,
      form: 'table',
    },
  ]
  const material = scene.material === 'wood' ? 'wood' : scene.material === 'stone' ? 'stone' : 'matte'
  const color = material === 'stone' ? 0xc8b9a2 : material === 'wood' ? 0xaa7351 : 0xc5b7a4
  const widths = ids.map((k) => Math.max(0.284, 2 * sizes[k].radius + 0.044))
  const n = ids.length
  const used = widths.reduce((a, b) => a + b, 0)
  const gap = Math.min(0.141, Math.max(0.022, ((n === 6 ? 1.85 : 1.655) - used) / Math.max(n - 1, 1)))
  const total = used + gap * (n - 1)
  let cursor = -total / 2
  if (!tiered)
    stations.push({
      key: 'shelf',
      label: '陈列台',
      at: [0, boardY - 0.008, -0.352],
      size: [counterWidth, 0.574],
      finish: material,
      color,
      form: 'table',
    })
  const items = ids.map((id, k) => {
    const width = widths[k],
      x = cursor + width / 2,
      t = n === 1 ? 0 : (k / (n - 1) - 0.5) * 2
    cursor += width + gap
    const z = kind === 'arc' ? 0.147 * t * t - 0.067 : 0
    const h = kind === 'steps' ? 0.052 + 0.19 * (1 - Math.abs(t)) : 0.05 + 0.105 * (k % 2)
    const station = tiered ? 'stand' + k : 'shelf'
    if (tiered)
      stations.push({
        key: station,
        label: editions[id].name + '展台',
        at: [x, boardY + h, -0.315 + (kind === 'islands' && k % 2 ? -0.17 : 0)],
        size: [width, 0.382],
        finish: material,
        color,
        form: 'plinth',
      })
    const p = piece(id)
    const homeX = tiered ? 0 : x,
      homeZ = tiered ? 0 : z
    return {
      ...p,
      surface: station,
      x: homeX,
      z: homeZ,
      fields: { ...p.fields, homeX, homeZ, stand: tiered ? k + 1 : 0 },
    }
  })
  const sky = { coast: 'coast', sunset: 'dusk', studio: 'grove' } as const
  const camera: NonNullable<FloorPlan['camera']> = {
    at: [0, 1.315, 1.528],
    look: [0, 0.965, -0.105],
    fov: 38.3,
  }
  return {
    title: scene.title,
    sky: sky[scene.setting],
    room: { width: 6, depth: 6, shell: 'open', stations, camera },
    items,
    extensions: [zonesEntry(program)],
  }
}
export function returnToStand(i: Item): PlaceCommand {
  const { homeX, homeZ, stand } = i.fields!
  return [
    'put',
    i.id,
    stand ? 'stand' + (stand - 1) : 'shelf',
    homeX,
    homeZ,
    editions[i.id as AssetKey].yaw,
  ]
}
export function sideOf(world: World, i: Item) {
  return i.stored || i.loaned ? undefined : zoneAt(rulesOf(world), i.surface, i.x, i.z)?.key
}
export function spot(w: World, i: Item, zone: string, target?: { x: number; z: number }): PlaceCommand {
  const q = rulesOf(w).zones.find((r) => r.key === zone)
  if (!q) throw Error('该区域已不存在')
  const [x, z, a, b] = q.rect,
    r = i.proxy!.radius
  const start = target ?? { x: x + (x < 0 ? 1 : -1) * Math.min(0.128, a * 0.17), z }
  const clamp = (x: number, n: number) => Math.max(-n, Math.min(n, x))
  const points: { x: number; z: number; cost: number }[] = []
  const u = a / 2 - r - 0.014,
    v = b / 2 - r - 0.014
  const local = w.items.filter((o) => o.id !== i.id && o.surface === q.surface)
  function offer(px: number, pz: number) {
    px = x + clamp(px - x, u)
    pz = z + clamp(pz - z, v)
    if (local.some((o) => Math.hypot(o.x - px, o.z - pz) < o.proxy!.radius + r + 0.011)) return
    points.push({ x: px, z: pz, cost: Math.hypot(px - start.x, pz - start.z) })
  }
  offer(start.x, start.z)
  if (!points.length) {
    for (let k = 0; k <= 64; k++)
      for (let j = 0; j <= 16; j++) offer(x + u * (k / 32 - 1), z + v * (j / 8 - 1))
  }
  if (!points.length) throw Error(q.label + '没有足够的位置，先挪走一件')
  const best = points.sort((a, b) => a.cost - b.cost)[0]
  return ['put', i.id, q.surface, best.x, best.z, i.yaw]
}
export function choice(spec: Setting, unit: 'cent' | 'gram' = 'cent') {
  return layout(spec, rules(unit))
}
