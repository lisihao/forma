import { z } from 'zod'
import { findPlace, worldParts, type Pose } from '../spatial/footprint'
import { solids } from '../spatial/space-contract'
import { openScript, type SceneScript } from '../spatial/script'
import { standingSpot } from '../spatial/approach'
import type { Room } from '../spatial/floor'
import type { Tool } from '../spatial/program'
import geometry from './world-geometry.json'
import { meshes } from './world-resources'

const name = z
  .string()
  .trim()
  .max(48)
  .regex(/^[^\x00-\x1f\x7f<>]*$/)
const money = z
  .number()
  .min(0)
  .max(1e7)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, '价格最小单位为分')
const dimension = (max: number) => z.union([z.literal(0), z.number().min(2.5).max(max)])
export const maxWorldItems = 8
export const worldPlanSchema = z.strictObject({
  kind: z.literal('world'),
  title: name.min(1),
  widthM: dimension(18),
  depthM: dimension(14),
  budgetYuan: money,
  policy: z.enum(['none', 'deny', 'warn']),
  click: z.enum(['none', 'toggle']),
  intervalSec: z.union([z.literal(0), z.number().min(0.5).max(300)]),
  guideName: name,
  guideRole: name,
  items: z
    .array(
      z.strictObject({
        name: name.min(1),
        asset: z.enum(['sofa', 'table', 'shelf', 'bench', 'console', 'plinth', 'lamp']),
        priceYuan: money,
        zone: z.enum(['auto', 'left', 'right', 'center', 'front', 'back']),
      }),
    )
    .min(1)
    .max(maxWorldItems),
})
export type WorldPlan = z.infer<typeof worldPlanSchema>
export function describeWorld() {
  return {
    version: 1,
    units: { widthM: 'm', depthM: 'm', budgetYuan: 'CNY', priceYuan: 'CNY', intervalSec: 's' },
    defaults:
      'Use 0 for omitted amounts or periods, an empty string for absent characters, auto for unspecified placement. An unpriced item cannot be purchased.',
    assets: {
      sofa: 'upholstered sofa',
      table: 'low table',
      shelf: 'multi-tier shelf',
      bench: 'padded bench',
      console: 'record player and speakers',
      plinth: 'exhibition pedestal',
      lamp: 'studio lamp on a tripod',
    },
    effects:
      'Local only. Prices and interaction choices require user review. All placement is approximate.',
    schema: z.toJSONSchema(worldPlanSchema),
  }
}
type Item = WorldPlan['items'][number]
type Entry = SceneScript['definition']['catalogue'][number]
type Parts = Entry['parts']
type Size = { w: number; h: number; d: number }
type Options = {
  finish?: 'daylight' | 'plain'
  height?: number
  clearance?: number
  guideId?: string
  entries?: { key?: string; size?: Size; pose?: Pose; parts?: Parts; display?: 'geometry' | 'fit' }[]
}
const toFen = (n: number) => Math.round(n * 100)

/** Geometry is selected by a declared asset, never by the user's title or names.
 * Proxies are baked once from GLB by tools/world-geometry.ts. */
function shape(asset: Item['asset'], size?: Size): { parts: Parts; assetUrl?: string } {
  if (Object.hasOwn(meshes, asset)) {
    const assetUrl = meshes[asset as keyof typeof meshes]
    return { assetUrl, parts: structuredClone(geometry[assetUrl].parts) as Parts }
  }
  const parts: Parts = []
  const wood = 0x996841,
    oak = 0xc89565,
    ivory = 0xe4ddcb
  const box = (
    role: Parts[number]['role'],
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: number,
    r = 0.008,
  ) => {
    parts.push({ role, x, y, z, w, h, d, color, r })
  }
  if (asset === 'shelf') {
    const { w, h, d } = size ?? { w: 1.12, h: 1.72, d: 0.35 }
    for (const side of [-1, 1]) box('frame', (side * (w - 0.036)) / 2, h / 2, 0, 0.036, h, d, wood)
    for (let i = 0; i < 5; i++)
      box('platform', 0, 0.064 + ((h - 0.082) * i) / 4, 0, w - 0.072, 0.036, d, oak)
    box('frame', 0, h / 2, d / 2 - 0.01, w - 0.072, h - 0.02, 0.02, ivory)
  } else if (asset === 'plinth') {
    const { w, h, d } = size ?? { w: 0.68, h: 0.87, d: 0.68 }
    box('base', 0, 0.036, 0, w - 0.07, 0.072, d - 0.07, 0x544f47)
    box('frame', 0, h / 2, 0, w, h - 0.115, d, ivory)
    box('platform', 0, h - 0.03, 0, w, 0.06, d, oak)
  } else {
    const bench = asset === 'bench'
    const { w, h, d } = size ?? (bench ? { w: 1.35, d: 0.5, h: 0.48 } : { w: 1.1, d: 0.62, h: 0.42 })
    const top = bench ? 0.15 : 0.055
    for (const x of [-1, 1])
      for (const z of [-1, 1])
        box('leg', x * (w / 2 - 0.085), (h - top) / 2, z * (d / 2 - 0.065), 0.055, h - top, 0.055, wood)
    if (bench) {
      box('base', 0, h - 0.12, 0, w, 0.06, d, oak)
      box('seat', 0, h - 0.045, 0, w - 0.02, 0.09, d - 0.02, 0x87978e, 0.038)
    } else box('platform', 0, h - top / 2, 0, w, top, d, oak, 0.021)
  }
  return { parts }
}

/** Place the largest footprints first, keeping stable application IDs in source
 * order. Each next search uses the occupied area of all earlier objects. */
function arrange(room: Room, items: WorldPlan['items'], entries: Entry[], options: Options) {
  const models = entries.map((e) => solids(e.parts))
  const shapes = models.map((m) => m.shape)
  // Give co-located displays depth. Taller silhouettes go behind lower ones.
  const center = items
    .map((item, i) => ({ item, i }))
    .filter(({ item }) => item.zone === 'center')
    .sort((a, b) => models[b.i].height - models[a.i].height)
  const order = shapes
    .map((s, i) => ({ i, area: s.w * s.d, fixed: !!options.entries?.[i]?.pose }))
    .sort((a, b) => Number(b.fixed) - Number(a.fixed) || b.area - a.area || a.i - b.i)
  const poses: Pose[] = new Array(items.length)
  const obstacles = [...room.obstacles]
  const w = room.w,
    d = room.d
  for (const { i } of order) {
    const { asset, zone } = items[i],
      footprint = shapes[i]
    const realZone =
      zone === 'auto' ? (asset === 'table' || asset === 'plinth' ? 'front' : 'back') : zone
    const x =
      realZone === 'left'
        ? footprint.w / 2 + 0.12
        : realZone === 'right'
          ? w - room.clearance - 0.32 - footprint.w / 2
          : w * 0.42
    const centerRank = center.findIndex((e) => e.i === i)
    const z =
      realZone === 'back'
        ? Math.max(footprint.d / 2 + 0.12, d * 0.265)
        : realZone === 'front'
          ? d * 0.72
          : centerRank >= 0 && center.length > 1
            ? d * (0.27 + (0.46 * centerRank) / (center.length - 1))
            : d / 2
    const prefer = options.entries?.[i]?.pose ?? { x, z, yaw: Math.PI }
    const pad = 0.06
    const buffered = { ...room, clearance: room.clearance + 0.06, obstacles }
    const pose = findPlace(buffered, footprint, prefer)
    if (!pose) throw Error('暂未找到能给「' + items[i].name + '」留出通道的摆法，请扩大房间或减少物件')
    poses[i] = pose
    for (const r of worldParts(footprint, pose)) obstacles.push({ ...r, w: r.w + pad, d: r.d + pad })
  }
  return poses
}

export function compileWorld(input: unknown, options: Options = {}) {
  const plan = worldPlanSchema.parse(input)
  const { items, intervalSec, budgetYuan, guideName, guideRole } = plan
  const clicking = plan.click === 'toggle'
  const assumptions: string[] = []
  const w = plan.widthM || 5.6,
    d = plan.depthM || 3.8
  if (!plan.widthM || !plan.depthM)
    assumptions.push('未填写的尺寸采用默认值。当前房间 ' + w + ' × ' + d + ' 米。')
  if (plan.policy !== 'none' && !budgetYuan) throw Error('预算规则缺少正数金额，请明确金额或取消上限')
  const clearance = options.clearance ?? 0.8,
    routeX = w - Math.max(0.18, clearance / 2 + 0.09)
  const room: Room = {
    w,
    d,
    clearance,
    obstacles: [],
    route: [
      { x: routeX, z: 0.06 },
      { x: routeX, z: d - 0.06 },
    ],
    enclosure: {
      ...(options.finish === 'plain' ? {} : { finish: 'daylight' }),
      height: options.height ?? 2.9,
      floorColor: 0xd9c3a5,
      wallColor: 0xefe9de,
      windowWall: 'left',
      doorwayWall: 'right',
      rug: {
        x: w * 0.42,
        z: d * 0.53,
        w: Math.min(3.32, w * 0.74),
        d: Math.min(2.52, d * 0.76),
        color: 0xd9d2c4,
      },
    },
  }
  const catalogue: Entry[] = items.map((item, i) => {
    const override = options.entries?.[i]
    const { parts, assetUrl } = shape(item.asset, override?.size)
    return {
      key: override?.key ?? 'item' + (i + 1),
      name: item.name,
      ...(item.priceYuan > 0 ? { priceFen: toFen(item.priceYuan) } : {}),
      ...(clicking ? { fields: { chosen: 0 } } : {}),
      appearance: {
        ...(assetUrl && override?.display === 'fit'
          ? { shape: 'exhibit', fitAsset: assetUrl }
          : assetUrl && override?.display !== 'geometry'
            ? { shape: 'mesh', assetUrl }
            : { shape: 'exhibit' }),
        ...(clicking ? { activeField: 'chosen', activeColor: 0x187749 } : {}),
      },
      parts: override?.parts ?? parts,
    }
  })
  const poses = arrange(room, items, catalogue, options)
  const changes: SceneScript['changes'] = catalogue.map((c, i) => ({
    op: 'add',
    key: c.key,
    pose: poses[i],
  }))
  const hasPrices = catalogue.some((c) => c.priceFen !== undefined)
  const install = (
    tool: Omit<Tool, 'limit' | 'unit' | 'anchor'> & Partial<Pick<Tool, 'unit' | 'anchor'>>,
  ) => changes.push({ op: 'install', tool: { unit: '', anchor: 'wall', limit: 1, ...tool } })
  if (clicking)
    install({
      title: '点选物件',
      event: 'click',
      when: '1',
      action: 'set',
      targetField: 'chosen',
      value: '1-chosen',
      anchor: 'object',
    })
  if (intervalSec)
    install({
      title: '通道巡检',
      event: 'tick',
      intervalSec,
      when: 'clear == 1',
      action: 'state',
      targetState: 'clearChecks',
      value: 'clearChecks+1',
    })
  if (hasPrices)
    install({
      title: '购物篮总额',
      event: 'change',
      when: '1',
      action: 'show',
      value: 'total',
      unit: '元',
    })
  if (plan.policy === 'deny')
    install({
      title: '预算上限',
      event: 'basket',
      when: 'total > budget',
      action: 'deny',
      value: '0',
      reason: '购物篮总价不能超过预算 ' + budgetYuan + ' 元',
    })
  if (plan.policy === 'warn')
    install({
      title: '超出预算',
      event: 'change',
      when: 'total > budget',
      action: 'show',
      value: 'total-budget',
      unit: '元',
    })
  const script: SceneScript = {
    version: 1,
    definition: {
      space: plan.title,
      budgetFen: toFen(budgetYuan),
      uncertainty: 0.02,
      room,
      catalogue,
      ...(clicking
        ? { measurements: { chosen: { unit: 'scalar', min: 0, max: 1, integer: true } } }
        : {}),
      ...(intervalSec
        ? { states: { clearChecks: { value: 0, min: 0, max: 1e9, unit: 'scalar' } } }
        : {}),
      actions: [
        {
          name: 'clearAisle',
          label: '一键整理通道',
          description: '收回拆下的部件，把每件物品移回已核对的初始位置。保留购物篮与巡检记录。',
          steps: poses.flatMap((pose, i) => [
            { op: 'return' as const, id: 'i' + (i + 1) },
            { op: 'move' as const, id: 'i' + (i + 1), pose },
          ]),
        },
      ],
    },
    changes,
  }
  const preview = openScript(script).project()
  if (!preview.clear) throw Error('初始布局未通过占地和通道复核，请调整房间或物件')
  if (guideName || guideRole) {
    const p = standingSpot(
      room,
      preview.rows.map((r) => r.actor),
      { x: w * 0.744, z: d * 0.52 },
      0.235,
    )
    if (!p) throw Error('没有找到可供人物站立的空地')
    const canSit = catalogue.some((c) => c.parts.some((p) => p.role === 'seat'))
    const name = guideName || guideRole
    script.definition.characters = [
      {
        id: options.guideId ?? 'guide',
        name,
        ...(guideRole ? { role: guideRole } : {}),
        modelKey: '/guide/lin.fgm',
        pose: { ...p, yaw: Math.PI + 0.25 },
        canWalk: true,
        canSit,
        greeting: '欢迎来到' + plan.title + '。我是' + name + '。',
        lines: [
          {
            when: 'clear == 0',
            say: '通道被挡住了，或者有物品重叠。可以移动标红的物件，也可以一键整理通道。',
          },
          ...(budgetYuan
            ? [{ when: 'total > budget', say: '购物篮总价已经超过预算，试试先移出一件。' }]
            : []),
          {
            when: 'clear == 1',
            say: '现在通道通畅。挪动家具后，我会再检查有没有挡路。',
          },
        ],
      },
    ]
  }
  if (hasPrices && catalogue.some((c) => c.priceFen === undefined))
    assumptions.push('缺少价格的物品只展示，不能加入购物篮。')
  assumptions.push('框架已复核 ' + items.length + ' 件物品的占地，右侧预留 ' + clearance + ' 米通道。')
  return { plan, script, assumptions }
}
