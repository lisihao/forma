import { hasLocalBackend } from '../site-url'
import { z } from 'zod'
import { indicator, type Pair, type TokenUsage, type Values } from '../modeling'

const usage = z
  .strictObject({
    input: z.int().nonnegative(),
    output: z.int().nonnegative(),
    cached: z.int().nonnegative(),
  })
  .refine((u) => u.cached <= u.input)
const lx = z.number().min(0).max(800)
const receipt = z.union([
  z.strictObject({
    available: z.literal(true),
    usage,
    targets: z.strictObject({ left: lx, right: lx }),
  }),
  z.strictObject({
    available: z.literal(true),
    usage,
    relation: z.strictObject({
      label: z.string().max(32),
      unit: z.string().max(12),
      expression: z.string().max(512),
    }),
  }),
  z.strictObject({ available: z.boolean(), error: z.string().max(1000), usage: usage.optional() }),
])
export type Receipt = {
  calls: number
  input: number
  output: number
  cached: number
  unknown: number
  elapsedMs: number
}
export const variables = [
  { name: 'power', label: '两灯的总功率', unit: 'W' },
  { name: 'left', label: '左画照度', unit: 'lx' },
  { name: 'right', label: '右画照度', unit: 'lx' },
]
export function deviceBridge() {
  const totals: Receipt = { calls: 0, input: 0, output: 0, cached: 0, unknown: 0, elapsedMs: 0 }
  async function status() {
    if (!hasLocalBackend()) return false
    try {
      const r = await fetch('/api/models/status', { signal: AbortSignal.timeout(6000) })
      return r.ok && (await r.json()).available === true
    } catch {
      return false
    }
  }
  async function request(payload: object) {
    if (!hasLocalBackend()) throw Error('本机服务不可用')
    const start = performance.now()
    totals.calls++
    let used: TokenUsage | undefined
    try {
      const response = await fetch('/api/models/author', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(93000),
      })
      const parsed = receipt.safeParse(await response.json())
      if (!parsed.success) throw Error('本机模型回执无效')
      const r = parsed.data
      used = r.usage
      if ('error' in r) throw Error(r.error)
      if (!response.ok) throw Error('本机模型未生成有效草稿')
      return r
    } finally {
      totals.elapsedMs += performance.now() - start
      if (used) {
        totals.input += used.input
        totals.output += used.output
        totals.cached += used.cached
      } else totals.unknown++
    }
  }
  return {
    status,
    get totals() {
      return { ...totals }
    },
    async targets(prompt: string, [left, right]: Pair): Promise<Pair> {
      const r = await request({ mode: 'targets', prompt, left, right })
      if (!('targets' in r)) throw Error('需要两处照度')
      return [r.targets.left, r.targets.right]
    },
    async derive(prompt: string) {
      const r = await request({ mode: 'relation', prompt, variables })
      if (!('relation' in r)) throw Error('需要一个计算式')
      return r.relation
    },
  }
}
/** Deliberately small grammar. Unknown parts cannot be silently discarded. */
export function lightingIntent(text: string, current: Pair): Pair {
  const parts = text
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[。.]$/, '')
    .split(/[，,、；;和]/)
  const result: Pair = [...current],
    touched = new Set<number>()
  for (const part of parts) {
    const m =
      /^(?:请|帮我)?(?:把|让)?(左画|左边|左|第一幅画?|右画|右边|右|第二幅画?|两幅画?|两边|全部|都)(?:的?照度)?(?:都)?(?:再)?(调到|改成|设为|至少|达到|增加|加|减少|减|调高|调低|为|到)?(\d{1,3}(?:\.\d{1,3})?)(?:lx|勒克斯)?$/u.exec(
        part,
      )
    if (!m) throw Error('请明确画作和数值，例如“左画 380，右画 220”')
    const ids = /^(左|第一)/.test(m[1]) ? [0] : /^(右|第二)/.test(m[1]) ? [1] : [0, 1]
    for (const i of ids) {
      if (touched.has(i)) throw Error('每幅画只能给一个目标')
      touched.add(i)
      const sign =
        m[2] && /^(加|增加|调高)$/.test(m[2]) ? 1 : m[2] && /^(减少|减|调低)$/.test(m[2]) ? -1 : 0
      const v = sign ? current[i] + sign * Number(m[3]) : Number(m[3])
      if (!lx.safeParse(v).success) throw Error('目标照度应在 0 到 800 lx 之间')
      result[i] = v
    }
  }
  return result
}
export function clockIntent(text: string, bpm: number, angle: number) {
  const p = text
    .toLowerCase()
    .replace(/\s+/g, '')
    .split(/[，,、和]/)
  const seen = new Set<string>()
  for (const part of p) {
    const tempo = /^(?:每分钟|节拍)?(\d+)(?:bpm|拍)$/.exec(part)
    const amplitude = /^(?:摆角|幅度|释放角)?(\d+)(?:度|°)$/.exec(part)
    const key = tempo ? 'bpm' : 'angle'
    if (seen.has(key) || (!tempo && !amplitude)) throw Error('试试“每分钟 120 拍，摆角 60 度”')
    if (tempo) bpm = Number(tempo[1])
    if (amplitude) angle = Number(amplitude[1])
    seen.add(key)
  }
  return { bpm, angle }
}
export function trailIntent(text: string, current: Values) {
  const result = { ...current }
  const fields: Record<string, [string, string]> = {
    日照: ['daylight', '分钟'],
    携水: ['carried', '毫升'],
    储备: ['reserve', '毫升'],
    每圈: ['lapMeters', '米'],
    配速: ['pace', '分钟'],
    每公里耗水: ['consumption', '毫升'],
  }
  const seen = new Set<string>()
  for (const part of text.replace(/\s+/g, '').split(/[，,、和]/)) {
    const m =
      /^(日照|携水|储备|每圈|配速|每公里耗水)(?:为|改为|还剩)?(\d+(?:\.\d+)?)(分钟|毫升|米)?$/.exec(
        part,
      )
    if (!m || seen.has(m[1]) || (m[3] && m[3] !== fields[m[1]][1]))
      throw Error('试试“携水 900 毫升，日照 60 分钟”')
    seen.add(m[1])
    result[fields[m[1]][0]] = Number(m[2])
  }
  return result
}
/** The tariff observations are supplied by the user separately from an
 * authored relation. Charging is simulated; the output can only be read. */
export function tariff(hours: number, price: number, raw: unknown) {
  if (
    !Number.isFinite(hours) ||
    hours <= 0 ||
    hours > 24 ||
    !Number.isFinite(price) ||
    price <= 0 ||
    price > 999
  )
    throw Error('请填写有效的时长和单价')
  const check = ({ power }: Values) => (power / 1000) * price * hours
  const tests = [0, 1.32, 6, 10, 11.76, 15.1, 20, 45.35].map((power, i) => {
    const at = { power, left: i * 31 + 50, right: 348 - i * 17 }
    return { at, expected: check(at) }
  })
  const metric = indicator(
    variables.map((v) => v.name),
    raw,
    tests,
    check,
  )
  if (!/^(?:元|元\/天|元\/日|元每天|CNY|CNY\/day|¥|人民币)$/.test(metric.definition.unit))
    throw Error('电费单位应为元或元/天')
  return metric
}
