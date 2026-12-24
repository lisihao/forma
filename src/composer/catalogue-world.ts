import { z } from 'zod'
import { assemble, renderable } from '../spatial/upholstery'
import { sourcePriceFen } from '../spatial/source-coverage'
import type { FurnitureItem } from '../spatial/furniture-page'
import { compileWorld, maxWorldItems } from './world-plan'
import type { Project } from './application'

// Accept the ordinary output of readFurniture/loadFurniture, including omitted
// optional properties, while rejecting unrecognised control fields.
const itemSchema = z.strictObject({
  id: z
    .string()
    .min(1)
    .max(4096)
    .regex(/^[^\x00-\x1f\x7f]+$/),
  name: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(/^[^\x00-\x1f\x7f<>]+$/),
  description: z.string().max(500),
  href: z.string().min(1).max(4096),
  image: z.string().max(4096).optional(),
  price: z.number().finite().optional(),
  currency: z.string().max(8).optional(),
  width: z.number().finite().optional(),
  depth: z.number().finite().optional(),
  height: z.number().finite().optional(),
  color: z.string().max(500).optional(),
  material: z.string().max(500).optional(),
  seats: z.number().finite().optional(),
  sku: z.string().max(500).optional(),
  cornerSides: z
    .strictObject({ leftWidth: z.number().finite(), rightWidth: z.number().finite() })
    .optional(),
  measurements: z.record(z.string().max(80), z.number().finite()).optional(),
})
const itemsSchema = z.array(itemSchema).max(1500)
const budgetSchema = z
  .number()
  .finite()
  .min(0)
  .max(1e7)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, '预算精确到分')
const inputSchema = z.strictObject({
  display: z.enum(['fit', 'geometry']).optional(),
  items: itemsSchema,
  selectedIds: z.array(z.string().min(1).max(4096)).min(1).max(maxWorldItems),
  widthM: z.number().finite().min(2.5).max(18),
  depthM: z.number().finite().min(2.5).max(14),
  budgetYuan: budgetSchema,
  guideName: z
    .string()
    .trim()
    .min(1)
    .max(48)
    .regex(/^[^\x00-\x1f\x7f<>]+$/)
    .optional(),
})

export type CatalogueChoice = {
  id: string
  name: string
  selectable: boolean
  overBudget: boolean
  priceFen?: number
  width?: number
  depth?: number
  height?: number
  estimatedHeight: boolean
  issues: string[]
}

function sourceAddress(raw: string) {
  try {
    const u = new URL(raw)
    const host = u.hostname.toLowerCase()
    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      host.includes('.') &&
      !/(^|\.)(localhost|local|internal|lan|home|test|invalid|example)$/.test(host) &&
      !/^[\d.]+$/.test(host) &&
      !host.includes(':')
    )
  } catch {
    return false
  }
}

/** Classify imported data without mutating it or querying a merchant.
 * Unpriced but measured items may be displayed, never purchased. */
export function prepareCatalogue(items: unknown, budgetYuan: number) {
  const rows = itemsSchema.parse(items)
  const budget = budgetSchema.parse(budgetYuan)
  const seen = new Set<string>()
  const choices: CatalogueChoice[] = rows.map((item) => {
    if (seen.has(item.id)) throw Error('商品身份重复：' + item.id)
    seen.add(item.id)
    const issues: string[] = []
    const dimensions = renderable(item)
    if (!sourceAddress(item.href)) issues.push('来源地址不是可识别的公开 HTTPS 商品页')
    if (item.name.length > 48) issues.push('商品名称超过空间应用支持的 48 个字符')
    if (!dimensions) issues.push('缺少可信的宽度、进深或高度')
    const selectable = !issues.length
    const sourcePrice = sourcePriceFen(item)
    const priceFen = sourcePrice !== undefined && sourcePrice <= 1e9 ? sourcePrice : undefined
    if (priceFen === undefined) issues.push('缺少可核对的人民币价格，仅能展示，不能加入购物篮')
    return {
      id: item.id,
      name: item.name,
      selectable,
      overBudget: budget > 0 && priceFen !== undefined && priceFen > Math.round(budget * 100),
      ...(priceFen !== undefined ? { priceFen } : {}),
      ...(item.width !== undefined ? { width: item.width } : {}),
      ...(item.depth !== undefined ? { depth: item.depth } : {}),
      ...(item.height !== undefined ? { height: item.height } : {}),
      estimatedHeight: dimensions && item.height === undefined,
      issues,
    }
  })
  return {
    items: choices,
    ready: choices.filter((c) => c.selectable && c.issues.length === 0 && !c.overBudget).length,
    overBudget: choices.filter((c) => c.selectable && c.issues.length === 0 && c.overBudget).length,
    incomplete: choices.filter((c) => c.issues.length > 0).length,
  }
}

/** Convert selected catalogue entries into one ordinary SceneScript project.
 * The generated cushions and finish are approximations, not retailer meshes.
 * The world compiler checks the same measured proxy that the renderer draws. */
export function catalogueWorld(input: unknown) {
  const data = inputSchema.parse(input)
  const index = prepareCatalogue(data.items, data.budgetYuan)
  const selected = new Set(data.selectedIds)
  if (selected.size !== data.selectedIds.length) throw Error('商品不能重复选取')
  const chosen = data.items.filter((item) => selected.has(item.id))
  if (chosen.length !== selected.size) throw Error('选中的商品不在清单中')
  const byId = new Map(index.items.map((c) => [c.id, c]))
  for (const item of chosen) {
    const choice = byId.get(item.id)!
    if (!choice.selectable)
      throw Error('商品「' + item.name + '」尚不能试摆：' + choice.issues.join('、'))
  }
  const plans = chosen.map((item) => {
    const choice = byId.get(item.id)!
    return {
      name: item.name,
      asset: 'sofa' as const,
      priceYuan: choice.priceFen === undefined ? 0 : choice.priceFen / 100,
      zone: choice.overBudget ? ('right' as const) : ('auto' as const),
    }
  })
  const entries = chosen.map((item: FurnitureItem) => ({
    key: item.id,
    parts: assemble(item).pieces,
    display: data.display ?? ('geometry' as const),
  }))
  const compiled = compileWorld(
    {
      kind: 'world',
      title: '商品试摆',
      widthM: data.widthM,
      depthM: data.depthM,
      budgetYuan: data.budgetYuan,
      policy: data.budgetYuan ? 'deny' : 'none',
      click: 'toggle',
      intervalSec: 0,
      guideName: data.guideName ?? '',
      guideRole: data.guideName ? '家居顾问' : '',
      items: plans,
    },
    { entries },
  )
  const warnings = [
    '沙发为按页面尺寸和文字估计的可拆部件，并非商家原厂模型；图片、背面、材质和坐垫结构未经重建。占地按部件外接矩形保守估计。',
    '价格与尺寸来自读取时的网页数据，未核验当前库存或实时价格。',
    ...(index.items.length > maxWorldItems ? ['同一空间最多试摆 8 件，请分批选择。'] : []),
    ...chosen
      .filter((item) => item.height === undefined)
      .map((item) => '「' + item.name + '」缺少高度，采用估计值 0.83 米。'),
    ...(chosen.some((item) => byId.get(item.id)!.overBudget)
      ? ['超预算商品优先放在右侧，实际摆位以通道核验结果为准；购物篮按总预算拦截。']
      : []),
    ...compiled.assumptions,
  ]
  const project: Project = {
    kind: 'script',
    plan: { title: compiled.plan.title },
    script: compiled.script,
  }
  return { project, choices: index.items, warnings }
}
