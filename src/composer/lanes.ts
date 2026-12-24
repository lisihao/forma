import { chineseNumber, oralList, countedList } from './spoken'
import { z } from 'zod'
import { openScript, type SceneScript } from '../spatial/script'
import type { Change } from '../spatial/space-contract'
import type { Workspace } from '../spatial/workspace'
import type { Tool } from '../spatial/program'

export type LanePlan = {
  title: string
  lanes: string[]
  items: { name: string; lane: number }[]
  limit?: { lane: number; max: number }
  style?: 'tower' | 'vessel' | 'stack' | 'grove' | 'exhibit'
}
const label = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[^\x00-\x1f\x7f<>]+$/)
const schema = z.strictObject({
  title: label,
  lanes: z.array(label.max(46)).min(2).max(4),
  items: z
    .array(z.strictObject({ name: label, lane: z.number().int().min(0).max(3) }))
    .min(1)
    .max(6),
  limit: z
    .strictObject({ lane: z.number().int().min(0).max(3), max: z.number().int().min(0).max(1000) })
    .optional(),
  style: z.enum(['tower', 'vessel', 'stack', 'grove', 'exhibit']).optional(),
})
const generatedSchema = z.strictObject({
  title: label,
  lanes: z.array(label).min(2).max(4),
  names: z.array(label).min(1).max(6),
})
function valid(input: unknown): LanePlan {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw Error('分区计划无效，请核对 · ' + parsed.error.issues[0].path.join('.'))
  const plan = parsed.data
  if (
    new Set(plan.lanes).size !== plan.lanes.length ||
    new Set(plan.items.map((i) => i.name)).size !== plan.items.length
  )
    throw Error('分区和物件名称必须各自唯一')
  if (
    plan.items.some((i) => i.lane >= plan.lanes.length) ||
    (plan.limit && plan.limit.lane >= plan.lanes.length)
  )
    throw Error('物件或限制引用了不存在的分区')
  if (plan.limit && plan.items.filter((i) => i.lane === plan.limit!.lane).length > plan.limit.max)
    throw Error('初始分区已超出限制，请调整物件或上限')
  return plan
}
const split = (value: string) => {
  const parts = value.split(/[、,，]/).map((s) => s.trim())
  if (parts.some((s) => !s)) throw Error('列表包含空名称，请澄清')
  return parts
}
function one(text: string, pattern: RegExp, description: string): string {
  const matches = [...text.matchAll(pattern)]
  if (matches.length !== 1) throw Error('请明确列出一次' + description)
  return matches[0][1].trim()
}
function laneIndex(lanes: string[], name: string): number {
  const target = name.trim()
  const matches = lanes.flatMap((lane, i) => (target === lane || target === lane + '区' ? [i] : []))
  if (matches.length !== 1) throw Error('分区名称不存在或有歧义，请澄清 · ' + target)
  return matches[0]
}
function oralPlan(request: string): LanePlan {
  const sentences = request
    .replace(/分成/g, '分为')
    .replace(
      /[，,]\s*(?=放入|放上|摆上|放(?!在)|摆放|物件有|物品有|(?:可以|可|允许|能)?(?:在|自由|任意).{0,8}(?:移动|拖动|挪动|流转))/g,
      '。',
    )
    .split(/[。.!！?？；;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  let title = '',
    lanes: string[] = [],
    first = sentences.shift() ?? ''
  const combined = first.match(
    /^(?:请)?(?:做|创建|建立|制作|生成)(?:一个|一座|一套|个)?\s*(.+?)[，,]\s*分为\s*(.+)$/,
  )
  if (combined) {
    title = combined[1].trim()
    lanes = countedList(combined[2], 'lanes')
  } else {
    const heading = first.match(/^(?:请)?(?:做|创建|建立|制作|生成)(?:一个|一座|一套|个)?\s*(.+)$/)
    const zones = sentences.shift()?.match(/^分为\s*(.+)$/)
    if (!heading || !zones) throw Error('请明确应用名称和分区')
    title = heading[1].trim()
    lanes = countedList(zones[1], 'lanes')
  }
  if (new Set(lanes).size !== lanes.length) throw Error('分区名称重复，请澄清')
  const items: LanePlan['items'] = []
  let declared: string[] | undefined
  let limit: LanePlan['limit']
  for (const sentence of sentences) {
    if (
      /^(?:可以|可|允许|能)?(?:在)?(?:各|不同|这些|各个)?(?:分区|区域|区|组|栏)(?:之间|间)(?:任意|自由|来回|随意)?(?:移动|拖动|挪动|流转)(?:物件|物品)?$/.test(
        sentence,
      )
    )
      continue
    const direct = sentence.match(/^(?:放入|放上|摆上|摆放|放)(.+)$/u)
    if (direct) {
      if (declared || items.length || /[，,]/.test(direct[1])) throw Error('请分别列出物件和起始区域')
      declared = countedList(direct[1], 'items')
      items.push(...declared.map((name) => ({ name, lane: 0 })))
      continue
    }
    const declaration = sentence.match(
      /^(?:物件|物品|项目|物体|商品)(?:分别)?(?:为|有|是|包括|包含|：|:)\s*(.+)$/,
    )
    if (declaration) {
      if (declared) throw Error('物件清单重复，请澄清')
      declared = oralList(declaration[1], true)
      if (new Set(declared).size !== declared.length) throw Error('物件名称重复，请澄清')
      continue
    }
    let rest = sentence
    while (rest) {
      const cap = rest.match(
        /^([^，,]+?)(?:最多|不超过|上限(?:为|是)?)(?:放|容纳)?\s*([0-9]+|[零一二两三四五六七八九十]+)\s*(?:件|个|本|项)?(?=[，,]|$)/,
      )
      if (cap) {
        if (limit) throw Error('只能表达一个分区上限，请澄清')
        limit = { lane: laneIndex(lanes, cap[1]), max: chineseNumber(cap[2]) }
        rest = rest.slice(cap[0].length).replace(/^[，,]\s*/, '')
        continue
      }
      const assignment = rest.match(/^(.+?)(?:起初|开始)(?:都|均)?(?:在|放在)([^，,]+)(?=[，,]|$)/)
      if (!assignment) throw Error('有未识别的初始状态或条件，请澄清 · ' + rest)
      const lane = laneIndex(lanes, assignment[2])
      for (const name of oralList(assignment[1], true)) {
        if (items.some((item) => item.name === name))
          throw Error('物件名称重复或分配多次，请澄清 · ' + name)
        items.push({ name, lane })
      }
      rest = rest.slice(assignment[0].length).replace(/^[，,]\s*/, '')
    }
  }
  if (!items.length) throw Error('请明确每件物件的初始分区')
  if (
    declared &&
    (declared.length !== items.length ||
      declared.some((name) => !items.some((item) => item.name === name)))
  )
    throw Error('物件清单与初始分配不一致，请澄清')
  const ordered = declared ? declared.map((name) => items.find((item) => item.name === name)!) : items
  return valid({ title, lanes, items: ordered, ...(limit ? { limit } : {}) })
}
/** An alternative to declaring named zones up front is to give an
 * exhaustive list of destinations and a shared initial location. Convert
 * only this lossless form; retain all limits for the ordinary verifier. */
function destinationPlan(request: string) {
  const parts = request
    .split(/[，,。！!？?;；:\n]+/u)
    .map((s) => s.trim())
    .filter(Boolean)
  const head = parts.shift()
  const move = parts.shift()?.match(/^(?:把|将)(.+?)(?:移动|转移|放|移|挪|摆)到(.+)$/u)
  if (!head || !move || !move[2].includes('或')) return request
  const destinations = move[2].split(/或者|或|、/u).map((s) => s.trim())
  if (destinations.length < 2 || destinations.some((s) => !s || /[和或「」]/.test(s)))
    throw Error('请明确列出每个可移动到的区域')
  const start = parts
    .shift()
    ?.match(/^(?:最初|起初|一开始|开始|初始|默认)(?:都|全|均)?(?:在|放在)(.+)$/u)
  if (!start) throw Error('请写出共用的起始区域')
  const other = parts.filter(
    (c) =>
      !/^(?:并|需要)?(?:显示|统计)(?:各|每个)(?:分区|区域|区|组|厅|栏|站|仓|室)(?:的)?(?:物品|物件|项目)?(?:和|及|与|的)?(?:数量|件数|总数)$/u.test(
        c,
      ),
  )
  return [head, '分为' + destinations.join('、'), move[1] + '起初在' + start[1], ...other].join('。')
}
/** Only explicit, verifiable lists are accepted; a model never adds authority. */
export function draftLanes(request: string, generated?: unknown): LanePlan {
  if (typeof request !== 'string' || request.length > 2000 || !request.trim())
    throw Error('请提供不超过 2000 字的明确需求')
  if (
    /至少|不得|禁止|只能|不能|必须|无需|不要|不需要|自动|或者|不在|不放|没有|不是|并非|如果|除非/.test(
      request,
    )
  )
    throw Error('需求含有尚不能核验的条件，请澄清')
  request = destinationPlan(request)
  if (/分(?:为|成)/.test(request)) {
    const plan = oralPlan(request)
    if (generated !== undefined) {
      const result = generatedSchema.safeParse(generated)
      const raw = generated as { title?: unknown; lanes?: unknown; names?: unknown } | null
      if (!result.success) throw Error('模型草稿格式无效，请澄清')
      if (raw?.title !== plan.title) throw Error('模型草稿标题与原话不同，请澄清')
      if (JSON.stringify(raw?.lanes) !== JSON.stringify(plan.lanes))
        throw Error('模型草稿分区名称或顺序与原话不同，请澄清')
      if (JSON.stringify(raw?.names) !== JSON.stringify(plan.items.map((item) => item.name)))
        throw Error('模型草稿物件名称或顺序与原话不同，请澄清')
    }
    return plan
  }
  const clauses = request
    .split(/[。.!！?？\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (
    clauses.some(
      (s) =>
        !/^(?:请)?(?:做|创建|建立|制作|生成)(?:一个|一座|一套|个)?.+$/.test(s) &&
        !/^(?:分区|区域)(?:分别)?(?:为|有|是|包括|包含|：|:).+$/.test(s) &&
        !/^(?:物件|物品|项目|物体|商品)(?:分别)?(?:为|有|是|包括|包含|：|:).+$/.test(s) &&
        !/^.+(?:最多|上限(?:为|是)?|不超过)\s*(?:[0-9]+|[零一二两三四五六七八九十]+)\s*(?:件|个|本|项)?$/.test(
          s,
        ),
    )
  )
    throw Error('有未识别的要求，请澄清')
  const title = one(
    request,
    /(?:做|创建|建立|制作|生成)(?:一个|一座|一套|个)?\s*([^。.!！?？\n]{1,48})[。.!！\n]/g,
    '应用名称',
  )
  const lanes = split(
    one(request, /(?:分区|区域)(?:分别)?(?:为|有|是|包括|包含|：|:)\s*([^。.!！?？\n]+)/g, '分区'),
  )
  const names = split(
    one(
      request,
      /(?:物件|物品|项目|物体|商品)(?:分别)?(?:为|有|是|包括|包含|：|:)\s*([^。.!！?？\n]+)/g,
      '物件',
    ),
  )
  if (generated !== undefined) {
    const result = generatedSchema.safeParse(generated)
    const raw = generated as { title?: unknown; lanes?: unknown; names?: unknown } | null
    if (
      !result.success ||
      raw?.title !== title ||
      JSON.stringify(raw?.lanes) !== JSON.stringify(lanes) ||
      JSON.stringify(raw?.names) !== JSON.stringify(names)
    )
      throw Error('模型草稿无法逐字核对原话，请澄清名称、分区和物件')
  }
  const limitMatches = [
    ...request.matchAll(
      /([^。.!！?？\n，,]{1,48}?)(?:最多|上限(?:为|是)?|不超过)\s*([0-9]+|[零一二两三四五六七八九十]+)\s*(?:件|个|本|项)?/g,
    ),
  ]
  if (
    (request.match(/最多|上限|不超过/g) ?? []).length !== limitMatches.length ||
    limitMatches.length > 1
  )
    throw Error('请明确一个分区的数量上限')
  let limit: LanePlan['limit']
  if (limitMatches.length) {
    const [, name, raw] = limitMatches[0],
      lane = lanes.indexOf(name.trim())
    const number: Record<string, number> = {
      零: 0,
      一: 1,
      二: 2,
      两: 2,
      三: 3,
      四: 4,
      五: 5,
      六: 6,
      七: 7,
      八: 8,
      九: 9,
    }
    if (lane < 0) throw Error('上限对应的分区不明确，请澄清')
    let max: number
    if (/^\d+$/.test(raw)) max = Number(raw)
    else if (Object.hasOwn(number, raw)) max = number[raw]
    else if (/^[一二两三四五六七八九]?十[一二三四五六七八九]?$/.test(raw)) {
      const [tens, ones] = raw.split('十')
      max = (tens ? number[tens] : 1) * 10 + (ones ? number[ones] : 0)
    } else throw Error('数量上限无法核对，请澄清')
    limit = { lane, max }
  }
  return valid({
    title,
    lanes,
    items: names.map((name) => ({ name, lane: 0 })),
    ...(limit ? { limit } : {}),
  })
}
const spacing = 1.6
function dimensions(plan: LanePlan) {
  const cols = Math.ceil(Math.sqrt(plan.items.length)),
    rows = Math.ceil(plan.items.length / cols)
  return { cols, rows, width: cols * spacing + 0.4, depth: rows * spacing + 0.4 }
}
export function laneGeometry(input: LanePlan): { x: number; z: number; w: number; d: number }[] {
  const plan = valid(input),
    { width, depth } = dimensions(plan)
  return plan.lanes.map((_, i) => ({ x: (i + 0.5) * width, z: depth / 2, w: width, d: depth }))
}
export function laneAt(input: LanePlan, x: number): number {
  const plan = valid(input),
    { width } = dimensions(plan)
  if (!Number.isFinite(x) || x < 0 || x >= width * plan.lanes.length)
    throw Error('物件中心不在分区范围内')
  return Math.floor((x * 100) / (width * 100))
}
function slot(plan: LanePlan, lane: number, index: number) {
  const { cols, width } = dimensions(plan)
  return {
    x: lane * width + 0.2 + ((index % cols) + 0.5) * spacing,
    z: 0.2 + (Math.floor(index / cols) + 0.5) * spacing,
    yaw: 0,
  }
}
function countExpression(plan: LanePlan, lane: number) {
  return plan.items.map((_, i) => `max(0,1-abs(floor(p${i}/lw)-${lane}))`).join('+')
}
function laneTools(plan: LanePlan): Tool[] {
  const common = { event: 'change', anchor: 'wall', limit: 1, when: '1' } as const
  const tools: Tool[] = [
    {
      ...common,
      action: 'show',
      title: plan.lanes.at(-1)! + '件数',
      value: countExpression(plan, plan.lanes.length - 1),
      unit: '',
    },
  ]
  if (plan.limit)
    tools.push({
      ...common,
      event: 'move',
      action: 'deny',
      title: '分区数量限制',
      reason: plan.lanes[plan.limit.lane] + '最多' + plan.limit.max + '件，请先移出物件或调整限制',
      when: '(' + countExpression(plan, plan.limit.lane) + ') > ' + plan.limit.max,
      value: '0',
      unit: '',
    })
  tools.push({
    ...common,
    event: 'move',
    action: 'deny',
    title: '保持物件间距',
    reason: '物件不能重叠或移出边界，请放到空处',
    when: 'clear == 0',
    value: '0',
    unit: '',
  })
  return tools
}
export function compileLanes(input: unknown): SceneScript {
  const plan = valid(input),
    { width, depth } = dimensions(plan)
  const counts = plan.lanes.map(() => 0)
  const references: NonNullable<SceneScript['definition']['references']> = {}
  const catalogue: SceneScript['definition']['catalogue'] = plan.items.map((item, i) => {
    const key = `lane-item-${i}`
    references[`p${i}`] = { key, field: 'x' }
    return {
      key,
      name: item.name,
      appearance: { shape: plan.style ?? 'exhibit' },
      parts: [{ role: 'frame', x: 0, y: 0.12, z: 0, w: 1.44, h: 0.24, d: 1.44, color: 0x54768a }],
    }
  })
  const script: SceneScript = {
    version: 1,
    definition: {
      space: plan.title,
      room: { w: width * plan.lanes.length, d: depth, clearance: 0, obstacles: [], route: [] },
      uncertainty: 0,
      budgetFen: 0,
      catalogue,
      references,
      constants: { lw: { unit: 'cm', value: width * 100 } },
    },
    changes: [
      ...plan.items.map((item, i) => ({
        op: 'add' as const,
        key: `lane-item-${i}`,
        pose: slot(plan, item.lane, counts[item.lane]++),
      })),
      ...laneTools(plan).map((tool) => ({ op: 'install' as const, tool })),
    ],
  }
  openScript(script)
  return script
}
export function moveLane(input: LanePlan, workspace: Workspace, id: string, lane: number): Change {
  const plan = valid(input)
  if (!Number.isInteger(lane) || lane < 0 || lane >= plan.lanes.length) throw Error('目标分区不存在')
  const expected = openScript(compileLanes(plan))
  if (JSON.stringify(workspace.definition) !== JSON.stringify(expected.definition))
    throw Error('工作区与分区计划不匹配')
  const obj = workspace.state.layout.objects.find((o) => o.id === id)
  if (!obj) throw Error('物件已不存在')
  for (const guard of expected.state.tools.filter((t) => t.def.action === 'deny'))
    if (!workspace.state.tools.some((t) => JSON.stringify(t.def) === JSON.stringify(guard.def)))
      throw Error('分区限制或间距规则已移除，请重新创建或恢复规则')
  const others = workspace.state.layout.objects.filter((o) => o.id !== id)
  if (
    plan.limit?.lane === lane &&
    others.filter((o) => laneAt(plan, o.pose.x) === lane).length >= plan.limit.max
  )
    throw Error(plan.lanes[lane] + '最多' + plan.limit.max + '件，请先移出一件')
  for (let i = 0; i < plan.items.length; i++) {
    const pose = slot(plan, lane, i)
    if (
      others.every((o) => Math.abs(o.pose.x - pose.x) >= 1.44 || Math.abs(o.pose.z - pose.z) >= 1.44)
    ) {
      const change: Change = { op: 'move', id, pose }
      try {
        const review = workspace.preview(change)
        if (workspace.project(review.after).clear) return change
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('物件不能重叠或移出边界')) throw error
      }
    }
  }
  throw Error('这个分区没有空槽，请先整理物件')
}
