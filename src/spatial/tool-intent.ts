import { compileExpression } from '../engine/expression'
import type { Tool } from './program'

const dangerous = /下单|购买|付款|支付|链接|网址|打开网页|发送|删除|清空|自动购买/
const numeric = '[零〇一二两三四五六七八九十百\\d]+(?:(?:\\.|点)[零〇一二两三四五六七八九\\d]+)?'
function numberOf(raw: string): number {
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw)
  if (raw.includes('点')) {
    const [whole, fraction, ...rest] = raw.split('点')
    if (rest.length || !whole || !fraction || !/^[零〇一二两三四五六七八九0-9]+$/.test(fraction))
      throw Error('数字无法识别')
    const places: Record<string, string> = {
      零: '0',
      〇: '0',
      一: '1',
      二: '2',
      两: '2',
      三: '3',
      四: '4',
      五: '5',
      六: '6',
      七: '7',
      八: '8',
      九: '9',
    }
    return Number(`${numberOf(whole)}.${[...fraction].map((c) => places[c] ?? c).join('')}`)
  }
  const digits: Record<string, number> = {
    零: 0,
    〇: 0,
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
  if (![...raw].every((c) => c in digits || c === '十' || c === '百')) throw Error('数字无法识别')
  if (!/[十百]/.test(raw)) return Number([...raw].map((c) => digits[c]).join(''))
  if (
    /百[一二两三四五六七八九]$/.test(raw) ||
    (raw.match(/十/g)?.length ?? 0) > 1 ||
    (raw.match(/百/g)?.length ?? 0) > 1 ||
    /十.*百/.test(raw)
  )
    throw Error('中文数字含糊，请写出明确数值')
  let total = 0,
    n = 0
  for (const c of raw) {
    if (c === '十' || c === '百') {
      total += (n || 1) * (c === '十' ? 10 : 100)
      n = 0
    } else n = digits[c]
  }
  return total + n
}
function numberText(n: number) {
  return String(n)
}
/** Conservative, composable Chinese sublanguage; unconsumed words are never ignored. */
export function readToolIntent(prompt: string): Tool {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 500)
    throw Error('请输入简短明确的工具需求')
  if (dangerous.test(prompt)) throw Error('不支持下单、链接或其他外部操作')
  let s = prompt.replace(/[，,。；;：:！!？?（）()\s]/g, '')
  let event: Tool['event'] | undefined
  const events: [Tool['event'], RegExp][] = [
    ['basket', /(?:每次)?(?:购物篮|购物车)(?:发生)?(?:变化|改变|更新)(?:时|后)?/g],
    ['move', /(?:每次)?(?:移动|旋转)(?!部件)(?:家具|物体|物件)?(?:时|后)?/g],
    ['drop', /(?:每次)?(?:移动|拖动)(?:部件)(?:时|后)?/g],
    ['change', /(?:每次)?(?:任意|任何)(?:变化|改变|变动)(?:时|后)?/g],
  ]
  const hits = events.flatMap(([e, re]) => [...s.matchAll(re)].map((m) => ({ e, m })))
  if (hits.length !== 1) throw Error('请指定一个支持的触发事件')
  event = hits[0].e
  const match = hits[0].m
  s = s.slice(0, match.index) + s.slice((match.index ?? 0) + match[0].length)
  let when = '1'
  const conditions: [string, RegExp][] = [
    ['clear == 1', /(?:如果|当)(?:通道)?(?:通畅|畅通|没有挡路)(?:时|则)?/g],
    ['clear == 0', /(?:如果|当)(?:(?:通道)?(?:不通畅|不畅通|堵塞|被挡住)|挡路)(?:时|则)?/g],
  ]
  const cs = conditions.flatMap(([v, re]) => [...s.matchAll(re)].map((m) => ({ v, m })))
  const fields: Record<string, [string, string]> = {
    通道余量: ['margin', 'cm'],
    净余量: ['margin', 'cm'],
    家具宽度: ['width', 'cm'],
    家具深度: ['depth', 'cm'],
    商品价格: ['price', '元'],
    单价: ['price', '元'],
    单件预算: ['budget', '元'],
    预算: ['budget', '元'],
    购物篮总价: ['total', '元'],
    购物车总价: ['total', '元'],
    总价: ['total', '元'],
    购物篮件数: ['count', '件'],
    物件数: ['items', '件'],
  }
  const names = Object.keys(fields).join('|')
  const compare = new RegExp(
    `(?:如果|当)(${names})(大于等于|小于等于|不少于|不超过|大于|高于|超过|小于|低于|少于|等于|不等于)((${numeric})(厘米|cm|元|件)?|${names})(?:时|则)?`,
    'g',
  )
  const ops: Record<string, string> = {
    大于等于: '>=',
    小于等于: '<=',
    不少于: '>=',
    不超过: '<=',
    大于: '>',
    高于: '>',
    超过: '>',
    小于: '<',
    低于: '<',
    少于: '<',
    等于: '==',
    不等于: '!=',
  }
  for (const m of s.matchAll(compare)) {
    const [left, unit] = fields[m[1]],
      rightField = fields[m[3]]
    let right: string
    if (rightField) {
      if (rightField[1] !== unit) throw Error('条件两侧的单位不一致')
      right = rightField[0]
    } else {
      const supplied = m[5] === '厘米' ? 'cm' : m[5]
      if (supplied !== unit && !(unit === '件' && !supplied)) throw Error('请明确条件数值的单位')
      right = numberText(numberOf(m[4]))
    }
    cs.push({ v: `${left} ${ops[m[2]]} ${right}`, m })
  }
  if (cs.length > 1) throw Error('暂不支持多个条件')
  if (cs.length) {
    const { v, m } = cs[0]
    when = v
    s = s.slice(0, m.index) + s.slice((m.index ?? 0) + m[0].length)
  }
  let anchor: Tool['anchor'] | undefined
  const anchors: [Tool['anchor'], RegExp][] = [
    ['wall', /(?:在|到|于)?墙(?:上|面)/g],
    ['floor', /(?<!占)(?:在|到|于)?地(?:上|面)/g],
    ['object', /(?:在|到|于)?(?:物体|家具|物件)(?:上|旁)/g],
  ]
  const as = anchors.flatMap(([v, re]) => [...s.matchAll(re)].map((m) => ({ v, m })))
  if (as.length !== 1) throw Error('请明确指定墙上、地上或物体上的一个位置')
  anchor = as[0].v
  const am = as[0].m
  s = s.slice(0, am.index) + s.slice((am.index ?? 0) + am[0].length)
  const actions = [/(?:保存|记住|记录)/g, /(?:显示|展示)/g, /(?:建议|提议|推荐)/g]
  const found = actions.flatMap((re, i) => [...s.matchAll(re)].map((m) => ({ i, m })))
  if (found.length !== 1) throw Error('请只指定一个支持的动作')
  const a = found[0],
    action: Tool['action'] = (['remember', 'show', 'propose'] as const)[a.i]
  s = s.slice(0, a.m.index) + s.slice((a.m.index ?? 0) + a.m[0].length)
  let value = '0',
    unit = '',
    limit = 1,
    title = ''
  if (action === 'remember') {
    const re = new RegExp(`(?:最近|最新)(${numeric})(?:个|种|套)?(?:不同的?|互不相同的?)?布局`)
    const m = s.match(re)
    if (!m) throw Error('请指定要记住的最近不同布局数量')
    limit = numberOf(m[1])
    if (!Number.isInteger(limit) || limit < 1 || limit > 6) throw Error('布局数量须为 1 到 6')
    s = s.replace(re, '').replace(/点击(?:即?可(?:以)?)?恢复|可(?:以)?恢复/g, '')
    title = '最近布局'
  } else if (action === 'propose') {
    const re = new RegExp(`(?:额外)?(?:让出|留出|预留)(${numeric})(?:厘米|cm)`, 'i')
    const m = s.match(re)
    if (m) {
      const n = numberOf(m[1])
      if (!Number.isFinite(n) || n < 0 || n > 1000) throw Error('额外距离无效')
      value = numberText(n)
      s = s.replace(re, '')
    }
    const location = /(?:一个)?最近(?:的)?(?:安全)?位置/g
    if (!location.test(s)) throw Error('请明确要求最近安全位置')
    s = s.replace(location, '')
    unit = 'cm'
    title = '安全位置'
  } else {
    const discount = new RegExp(
      `(?:购物篮|购物车)?总价(?:打|按)(${numeric})折(?:后的?|的)?(?:金额|价格)?`,
    )
    const dm = s.match(discount)
    if (dm) {
      const raw = dm[1]
      const d = numberOf(raw)
      const factor = raw.length === 2 && !/[十百.点]/.test(raw) ? d / 100 : d / 10
      if (!(factor > 0 && factor <= 1)) throw Error('折扣无效')
      value = `total * ${numberText(factor)}`
      unit = '元'
      s = s.replace(discount, '')
    } else if (/(?:预算减去价格|预算剩余)/.test(s)) {
      value = 'budget - price'
      unit = '元'
      s = s.replace(/(?:预算减去价格|预算剩余)/, '')
    } else if (/(?:占地面积|平面面积)/.test(s)) {
      value = 'width * depth / 10000'
      unit = '平方米'
      s = s.replace(/(?:占地面积|平面面积)/, '')
    } else if (/(?:购物篮|购物车|清单)(?:的)?总价|总价/.test(s)) {
      value = 'total'
      unit = '元'
      s = s.replace(/(?:购物篮|购物车|清单)(?:的)?总价|总价/, '')
    } else throw Error('无法识别要显示的公式')
    s = s.replace(/(?:人民币|元|平方米|㎡)/g, (u) => {
      if ((unit === '元' && u === '人民币') || u === unit || (unit === '平方米' && u === '㎡'))
        return ''
      throw Error('显示单位与公式不一致')
    })
    title = '实时计算'
  }
  // Only neutral grammatical particles remain; unrecognised modifiers are rejected.
  s = s.replace(/(?:把|将|的)/g, '')
  if (s) throw Error(`无法理解的要求：${s}`)
  return { title, event, when, action, value, unit, limit, anchor }
}

const vars = [
  'clear',
  'margin',
  'width',
  'depth',
  'price',
  'budget',
  'total',
  'count',
  'items',
  'x',
  'z',
]
function equivalent(a: string, b: string): boolean {
  const left = compileExpression(a),
    right = compileExpression(b)
  if ([...left.names, ...right.names].some((name) => !vars.includes(name))) return false
  if (
    left.names.length !== right.names.length ||
    left.names.some((name) => !right.names.includes(name))
  )
    return false
  // Probe distinct values and boundary cases. This finds counterexamples, not a proof.
  for (let i = 0; i < 40; i++) {
    const env: Record<string, number> = {}
    vars.forEach((name, j) => {
      env[name] =
        name === 'clear'
          ? i % 2
          : i >= 32
            ? [0, 1, -1, 10, 100, 10000, 1000000, -1000000][(i - 32 + j) % 8]
            : ((i * (j + 3) + j * 7) % 23) - 5
    })
    try {
      const x = left.evaluate(env),
        y = right.evaluate(env)
      if (Math.abs(x - y) > 1e-8 * Math.max(1, Math.abs(x), Math.abs(y))) return false
    } catch {
      return false
    }
  }
  return true
}
export function reviewToolIntent(
  prompt: string,
  tool: Tool,
): { kind: 'checked' | 'unverified' | 'conflict'; reason: string } {
  if (typeof prompt !== 'string' || dangerous.test(prompt))
    return { kind: 'conflict', reason: '请求包含不支持的外部操作' }
  let expected: Tool
  try {
    expected = readToolIntent(prompt)
  } catch (error) {
    const reason = error instanceof Error ? error.message : '请求无法解析'
    if (/如果|假如|除非|满足|并且|同时|之后再|然后|下单|购买/.test(prompt))
      return { kind: 'conflict', reason: `无法核验请求中的条件或复合操作：${reason}` }
    return { kind: 'unverified', reason }
  }
  if (!tool || typeof tool !== 'object') return { kind: 'conflict', reason: '工具草案无效' }
  for (const key of ['event', 'action', 'anchor', 'limit', 'unit'] as const)
    if (tool[key] !== expected[key]) return { kind: 'conflict', reason: `${key} 与请求不一致` }
  try {
    if (!equivalent(expected.when, tool.when))
      return { kind: 'conflict', reason: '触发条件与请求不一致' }
    if (!equivalent(expected.value, tool.value))
      return { kind: 'conflict', reason: '计算或数值与请求不一致' }
  } catch {
    return { kind: 'conflict', reason: '表达式无效' }
  }
  return { kind: 'checked', reason: '已核对规则、字段和多组表达式反例；抽样不构成数学证明' }
}
