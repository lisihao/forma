import { hasLocalBackend } from '../site-url'
import { z } from 'zod'
import { bytes, type Usage } from '../engine/runtime'
import { embedded } from '../spatial/assets'
import {
  abilities,
  hash,
  kindNames,
  layouts,
  parsePlace,
  readings,
  skies,
  toneNames,
  tones,
  toolSchema,
  type Item,
  type ItemSpec,
  type PlaceSpec,
  type Resident,
  type Tool,
  type World,
} from './blueprint'
import { type PlaceCommand, reshape } from './place'
import { vesselStats } from './pottery'
import type { Kind, Tone } from './props'

export type PlannerInput = {
  prompt: string
  mode: 'tool' | 'talk' | 'build'
  context?: string
  actions?: string[]
}
export type Reply = { text: string; action: string }
export type PlannerResult = ({ world: PlaceSpec } | { tool: Tool } | { reply: Reply }) & {
  usage: Usage
}
export type Planner = {
  name: string
  available: () => Promise<boolean>
  plan: (input: PlannerInput, signal: AbortSignal) => Promise<PlannerResult>
}
const usageSchema = z
  .strictObject({
    input: z.number().int().nonnegative(),
    output: z.number().int().nonnegative(),
    cached: z.number().int().nonnegative(),
  })
  .refine((u) => u.cached <= u.input)
const replySchema = z.strictObject({
  text: z.string().trim().min(1).max(400),
  action: z.string().min(1).max(48),
})
export class PlanError extends Error {
  usage?: Usage
  constructor(message: string, usage?: Usage) {
    super(message)
    this.usage = usage
  }
}
export function checkedPlan(input: PlannerInput, raw: unknown): PlannerResult {
  const row = z
    .object({
      error: z.string().max(1000).optional(),
      usage: z.unknown(),
      reply: z.unknown().optional(),
      tool: z.unknown().optional(),
      world: z.unknown().optional(),
    })
    .parse(raw)
  const billed = usageSchema.safeParse(row.usage)
  const usage = billed.success ? billed.data : undefined
  if (row.error) throw new PlanError(row.error, usage)
  if (!usage) throw new PlanError('推理适配器未返回有效用量')
  try {
    switch (input.mode) {
      case 'tool':
        return { tool: toolSchema.parse(row.tool), usage }
      case 'build': {
        const w = parsePlace(row.world)
        if (!w.items.length) throw Error('没有生成可操作的物品')
        return { world: w, usage }
      }
      case 'talk': {
        const reply = replySchema.parse(row.reply)
        if (reply.action !== 'none' && !input.actions?.includes(reply.action))
          throw Error('建议不在可用动作中')
        return { reply, usage }
      }
    }
  } catch (e) {
    throw new PlanError(e instanceof Error ? e.message : '本机模型返回的建议无效', usage)
  }
}
export const applePlanner: Planner = {
  name: 'Apple 本机模型',
  async available() {
    if (
      embedded ||
      !hasLocalBackend() ||
      typeof location === 'undefined' ||
      location.protocol !== 'http:' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
    )
      return false
    try {
      const r = await fetch('/api/places/engine', { signal: AbortSignal.timeout(6000) })
      return r.ok && (await r.json())?.local === true
    } catch {
      return false
    }
  },
  async plan(input, signal) {
    if (!hasLocalBackend()) throw new PlanError('本机服务不可用')
    const r = await fetch('/api/places/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal,
    })
    const body = await r.json()
    if (!r.ok && !body?.error) throw new PlanError('本机模型没有完成推理')
    return checkedPlan(input, body)
  },
}
export type Receipt = {
  kind: string
  source: string
  inputBytes: number
  outputBytes: number
  ms: number
  usage?: Usage
  error?: string
  inference: boolean
}
export function receipt(
  kind: string,
  source: string,
  start: number,
  input: unknown,
  output: unknown,
  inference: boolean,
  usage?: Usage,
  error?: string,
): Receipt {
  return {
    kind,
    source,
    inputBytes: bytes(input),
    outputBytes: bytes(output),
    ms: performance.now() - start,
    inference,
    usage,
    error,
  }
}
export function attachOp(id: string, t: Tool): PlaceCommand {
  return ['attach', id, t.label, t.unit, t.start, t.step, t.goal, t.action]
}
const vocabulary: Record<Kind, RegExp> = {
  vase: /花[瓶器]|陶瓶|瓷瓶|大瓶|瓶子|vases?/gi,
  bottle: /长颈瓶|细口瓶|水瓶|酒瓶|小瓶|bottles?/gi,
  bowl: /碗|bowls?/gi,
  cup: /杯|cups?|mugs?/gi,
  book: /本书|图书(?!馆|管理)|书籍|书本|(?<![读图看])书(?![阁房店屋馆架桌柜斋法写])|笔记本|books?/gi,
  lamp: /台灯|灯|lamps?/gi,
  sculpture: /雕塑|摆件|雕像|sculptures?/gi,
  planter: /盆栽|盆景|绿植|花盆|植物|plants?/gi,
  clock: /台钟|闹钟|时钟|座钟|clocks?/gi,
}
const colors: Record<Tone, RegExp> = {
  jade: /青|绿|翡翠|玉|jade|green/i,
  milk: /白|米色|奶油|象牙|milk|white/i,
  ember: /红|橙|朱|赤|red|orange/i,
  ink: /灰|墨|黑|深色|ink|black/i,
  ocean: /蓝|苍|blue/i,
  honey: /金|黄|棕|琥珀|铜|黄褐|yellow|gold/i,
}
const digits: Record<string, number> = {
  一: 1,
  两: 2,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
}
const chinese = (n: string) => digits[n] ?? Number(n)
function requests(s: string) {
  const entries = Object.entries(vocabulary)
    .flatMap(([kind, re]) =>
      Array.from(s.matchAll(re), (m) => ({
        kind: kind as Kind,
        start: m.index,
        end: m.index + m[0].length,
        match: m[0],
      })),
    )
    .sort((a, b) => a.start - b.start || b.end - a.end)
  const items: (ItemSpec & { explicit: boolean; counted: boolean })[] = []
  let last = 0
  for (const e of entries) {
    if (e.start < last) continue
    const pre = s
      .slice(last, e.start)
      .split(/[，。、；,;+和及]/u)
      .at(-1)!
      .trim()
    last = e.end
    const paint = tones.find((t) => colors[t].test(pre))
    const tone = paint ?? tones[items.length % tones.length]
    const val = pre.match(
      /(\d{1,4}|[一两二三四五六七八九十])\s*(?:[尊只个本件盏棵盆]|套|把|对)?[\u4e00-\u9fffA-Za-z\s]{0,12}$/u,
    )?.[1]
    const count = val ? chinese(val) : 1
    if (count < 1 || count + items.length > 16) throw Error('一次可摆放 1 到 16 件物品')
    for (let j = 0; j < count; j++)
      items.push({
        kind: e.kind,
        tone,
        explicit: !!paint,
        counted: !!val,
        name: toneNames[tone] + kindNames[e.kind] + (count > 1 ? ' ' + (j + 1) : ''),
      })
  }
  return items
}
export function parseObjects(s: string): ItemSpec[] {
  return requests(s).map(({ explicit: _e, counted: _c, ...item }) => item)
}
/** Enforce only details the person actually specified. Unmentioned variations
 * (including names) remain the model's choice. Never silently reinterpret a
 * negated request as a positive command. Surface every edit in the preview. */
export function alignWorld(prompt: string, raw: PlaceSpec) {
  const w = parsePlace(raw),
    corrected: string[] = []
  if (/不要|不能|不放|去掉|别放|除了|避免|不想|没有|移除|无须|without|except/iu.test(prompt))
    return { world: w, corrected }
  const options = requests(prompt)
  const claimed = new Set<number>()
  for (const { explicit, counted, ...opt } of options) {
    if (!explicit && !counted) continue
    let at = w.items.findIndex(
      (i, k) => !claimed.has(k) && i.kind === opt.kind && (!explicit || i.tone === opt.tone),
    )
    if (at < 0) at = w.items.findIndex((i, k) => !claimed.has(k) && i.kind === opt.kind)
    if (at < 0) {
      w.items.push(opt)
      claimed.add(w.items.length - 1)
      corrected.push('补上' + opt.name)
    } else {
      claimed.add(at)
      if (explicit && opt.tone && w.items[at].tone !== opt.tone) {
        w.items[at].tone = opt.tone
        corrected.push(kindNames[opt.kind] + '改为' + toneNames[opt.tone])
      }
    }
  }
  const omitted = new Set<number>()
  for (const kind of new Set(options.filter((i) => i.counted).map((i) => i.kind))) {
    const extra = w.items.flatMap((it, k) => (it.kind === kind && !claimed.has(k) ? [k] : []))
    if (extra.length) {
      for (const k of extra) omitted.add(k)
      corrected.push('按指定数量放置' + kindNames[kind])
    }
  }
  w.items = w.items.filter((_, k) => !omitted.has(k))
  if (w.items.length > 16) throw Error('描述中物品过多。请减少到十六件以内。')
  return { world: w, corrected }
}
export function fromPrompt(s: string): PlaceSpec {
  const mood = /暮色|夕|日落|黄昏|傍晚|晚霞|dusk|sunset/i.test(s)
    ? 'dusk'
    : /林|森林|湖|树林|绿荫|山间|forest|grove/i.test(s)
      ? 'grove'
      : 'coast'
  const read = /借阅|读书|阅读|藏书|书房|书店|图书|馆员|reader|librar/i.test(s)
  const layout = /露台|阳台|庭|院|花园|court/i.test(s)
    ? 'court'
    : /阁楼|书阁|loft/i.test(s)
      ? 'loft'
      : /工坊|亭|pavilion/i.test(s)
        ? 'pavilion'
        : read
          ? 'loft'
          : 'pavilion'
  const seed = hash(s),
    items = parseObjects(s)
  if (
    !items.length &&
    !/海|林|湖|山间|室|厅|阁|庭|院|工作|坊|亭|黄昏|日落|阅读|陶艺|空间|花园|room|studio|sea|forest|library|dusk/i.test(
      s,
    )
  )
    throw Error('离线模式可以识别海岸、森林、黄昏，或花瓶、书、灯等物品')
  if (!items.length) items.push(...parseObjects(read ? '三本书和一盏灯' : '青釉花瓶、白碗和台灯'))
  const title =
    s.match(/[「“《]([^」”》\n]{1,22})[」”》]/u)?.[1] ??
    skies[mood] + (read ? '阅读室' : layouts[layout])
  const name =
    s.match(/(?:名叫|叫做|一位叫)([\u4e00-\u9fff]{1,4}?)(?:的|，|、|。|$)/u)?.[1] ??
    (read ? '陆岩' : '方莹')
  const w: PlaceSpec = { title, sky: mood, layout, seed, items }
  if (!/独处|一个人|无[人客]|不要人|没有人|空无一人/.test(s))
    Object.assign(w, { resident: name, style: read ? 'reader' : 'potter' })
  return w
}
export function newObjects(s: string): PlaceCommand[] {
  const entries = parseObjects(s)
  const ops: PlaceCommand[] = entries.map((i) => ['spawn', i.kind as Kind, i.name, i.tone!])
  if (/找|邀|叫|请来|加(?:一位|个)/u.test(s) && /陶艺师|馆员|园丁|店主|读者/.test(s)) {
    const reader = /馆员|读者/.test(s)
    ops.push([
      'invite',
      reader ? 'reader' : 'potter',
      s.match(/(?:名叫|叫做|叫)([\u4e00-\u9fff]{1,4}?)(?:的|，|、|。|$)/u)?.[1] ??
        (reader ? '何平' : '洛洛'),
    ])
  }
  if (!ops.length) throw Error('试试“两只青色茶杯和一盏灯”，或“邀请一位馆员”')
  return ops
}
export function ruleTool(s: string): Tool {
  const nums = Array.from(
    s.matchAll(/(-?\d+)\s*(毫升|分钟|千米|公里|元|杯|页|次|件|个|盆|本|克|天|米|分|ml|mL)?/g),
    (m) => ({ n: Number(m[1]), unit: m[2] }),
  )
  if (nums.length !== 2) throw Error('离线计数需要两个整数。例如“每次喝 200 毫升，目标 1600 毫升”')
  const dec = /减少|还要|倒数|减去|还剩|递减/.test(s)
  const unit = nums.find((n) => n.unit)?.unit ?? '次'
  if (nums.some((n) => n.unit && n.unit !== unit)) throw Error('请用相同的单位描述步长和目标')
  const label =
    s.match(/[「“]([^」”\n]{1,12})[」”]/u)?.[1] ??
    (/喝|水|毫升/.test(s)
      ? '饮水'
      : /卖|售|收入/.test(s)
        ? '收入'
        : /阅读|读|页/.test(s)
          ? '阅读'
          : /锻炼|深蹲|运动/.test(s)
            ? '运动'
            : '进度')
  const step = Math.min(...nums.map((n) => Math.abs(n.n))) * (dec ? -1 : 1)
  const limit = Math.max(...nums.map((n) => Math.abs(n.n)))
  return toolSchema.parse({
    label,
    unit,
    start: dec ? limit : 0,
    step,
    goal: dec ? 0 : limit,
    action: (step > 0 ? '增加' : '减少') + Math.abs(step) + unit,
  })
}
export type Choice = {
  label: string
  op?: PlaceCommand
  view?: 'read' | 'shape' | 'inspect' | 'focus'
  id: string
}
export function choices(w: World, i: Item): Choice[] {
  const result: Choice[] = []
  const id = i.id
  if (i.vessel) {
    const v = i.vessel
    if (v.lip > 0.013)
      result.push({
        label: '收窄瓶口',
        id,
        op: reshape(i, { ...v, lip: Math.max(0.013, v.lip * 0.8) }),
      })
    if (v.height < 0.5)
      result.push({
        label: '拉高器身',
        id,
        op: reshape(i, { ...v, height: Math.min(0.5, v.height * 1.13) }),
      })
    result.push(
      {
        label: i.tone === 'milk' ? '换青瓷釉' : '换月白釉',
        id,
        op: ['paint', id, i.tone === 'milk' ? 'jade' : 'milk'],
      },
      { label: '一起拉坯', id, view: 'shape' },
    )
  }
  if (i.kind === 'book') {
    result.push(
      { label: '翻开这本书', view: 'read', id },
      { label: i.loaned ? '归还这本书' : '借阅这本书', id, op: [i.loaned ? 'return' : 'borrow', id] },
    )
  }
  if (i.kind === 'lamp') result.push({ label: i.lit ? '熄灯' : '开灯', op: ['switch', id], id })
  for (const a of abilities(w, i))
    if (a.enabled && /[\u4e00-\u9fff]/u.test(a.label))
      result.push({ label: a.label, op: ['invoke', id, a.label], id })
  result.push({ label: '仔细看看', id, view: 'inspect' })
  return result.slice(0, 8)
}
export function facts(i: Item, w: World) {
  const body = i.vessel
    ? '高 ' +
      Math.round(i.vessel.height * 1000) +
      ' mm，口径 ' +
      Math.round(i.vessel.lip * 2000) +
      ' mm，容量约 ' +
      Math.round(vesselStats(i.vessel).capacityMl) +
      ' mL。'
    : ''
  const status = i.loaned ? '已借阅。' : i.kind === 'lamp' ? (i.lit ? '灯亮着。' : '灯关着。') : ''
  const stats = readings(w, i)
    .map((m) => m.label + ' ' + m.value + m.unit)
    .join('，')
  return [i.name + '（' + kindNames[i.kind] + '）', i.info, body, status, stats]
    .filter(Boolean)
    .join(' ')
}
export function talkContext(w: World, r: Resident, i?: Item) {
  return [
    '你叫' +
      r.name +
      '，' +
      (r.role ?? (r.style === 'reader' ? '馆员' : '陶艺师')) +
      '。地点是' +
      w.title +
      '。',
    i ? '当前只讨论 ' + facts(i, w) : '当前没有物品。',
    i?.kind === 'book'
      ? '这里也有' +
        w.items
          .filter((n) => n.kind === 'book' && n.id !== i.id)
          .map((n) => n.name)
          .join('、')
      : '',
  ]
    .join(' ')
    .slice(0, 595)
}
export function scriptedTalk(
  w: World,
  r: Resident,
  i: Item | undefined,
  s: string,
  options: Choice[],
): Reply {
  if (!i) return { text: r.intro ?? '桌子还空着。试试先摆上一盏灯。', action: 'none' }
  const a = options.find(
    (o) =>
      o.label.includes(s) ||
      s.includes(o.label) ||
      Array.from(o.label).filter((k) => s.includes(k)).length >= 2,
  )
  let reply = facts(i, w)
  if (i.kind === 'book' && /推荐|阅读|看书/.test(s))
    reply = '我会从《' + i.name + '》读起。' + (i.info ?? '可以翻开看看。')
  if (i.vessel && /口|改|做成/.test(s))
    reply += ' 收口能改变器肩的弧度。你可以先试一试，再决定要不要保留。'
  return { text: reply, action: a?.label ?? 'none' }
}
/** Preview verified physical consequences outside the character's dialogue. */
export function consequence(w: World, i: Item, a: Choice): string | undefined {
  const op = a.op
  if (!op) return
  if (op[0] === 'shape' && i.vessel) {
    const old = i.vessel
    const next = {
      height: op[2],
      base: op[3],
      belly: op[4],
      lip: op[5],
      waistHeight: op[6],
      wall: op[7],
    }
    const feature =
      next.height !== old.height
        ? '高度 ' + Math.round(1000 * old.height) + ' → ' + Math.round(1000 * next.height)
        : '口径 ' + Math.round(2000 * old.lip) + ' → ' + Math.round(2000 * next.lip)
    const ml = Math.round(vesselStats(next).capacityMl - vesselStats(old).capacityMl)
    return (
      feature +
      ' mm，容量约' +
      (ml >= 0 ? '增加' : '减少') +
      Math.abs(ml).toLocaleString('zh-CN') +
      ' mL。'
    )
  }
  if (op[0] === 'borrow' || op[0] === 'return')
    return op[0] === 'borrow'
      ? '《' + i.name + '》将移入随身包，借阅记录保存在本机。'
      : '《' + i.name + '》将放回原处。'
  if (op[0] === 'paint')
    return '从' + toneNames[i.tone] + '改为' + toneNames[op[2]] + '，保留器形和尺寸。'
  if (op[0] === 'switch') return '灯光将' + (i.lit ? '关闭' : '开启') + '。'
  if (op[0] === 'invoke')
    return readings(w, i)
      .map((m) => m.label + ' ' + m.value + m.unit)
      .join(' · ')
}
