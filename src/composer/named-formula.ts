import { compileExpression, type Dimension } from '../engine/expression'
import type { Blueprint } from './scene'

type Row = { name: string; amount: number; unit: string }
const slot = (i: number) => String.fromCharCode(97 + i)
/** Allow equations with user-supplied labels and rates. A rate keeps its
 * denominator. We never equate two units just because their numbers agree. */
export function checkFormulaUnits(plan: Blueprint) {
  if (!plan.items.some((i) => i.unit !== undefined)) return false
  if (
    plan.guard ||
    plan.countSelected ||
    plan.alert ||
    plan.mode === 'pick' ||
    plan.summaryLimit !== undefined
  )
    throw Error('混合单位的公式暂不支持共用单项阈值或选购条件')
  const atoms = new Map<string, string>()
  const atom = (name: string) => {
    if (!/^[\p{L}%²³]{1,12}$/u.test(name)) throw Error('请用明确的单一单位或每单位费率')
    if (!atoms.has(name)) atoms.set(name, 'unit' + atoms.size)
    return atoms.get(name)!
  }
  const units = (s: string): Dimension => {
    const [a, b, extra] = s.split('/')
    if (extra !== undefined || a === b) throw Error('不支持嵌套或抵消的单位')
    return { [atom(a)]: 1, ...(b === undefined ? {} : { [atom(b)]: -1 }) }
  }
  const expected = units(plan.unit)
  const spec = Object.fromEntries(plan.items.map((v, i) => [slot(i), units(v.unit ?? plan.unit)]))
  const { dimension: actual } = compileExpression(plan.formula, spec)
  if (
    !actual ||
    [...new Set([...Object.keys(expected), ...Object.keys(actual)])].some(
      (k) => expected[k] !== actual[k],
    )
  )
    throw Error('目标单位与计算式量纲不一致')
  return true
}

/** Per-person costs require an actual population. Separate recurring rates
 * from shared fees and carry the denominator into the result. */
export function shareFormula(t: string, rows: Row[]) {
  if (!/分摊|平摊|均摊|人均|每人(?:应付|需付|分担|承担|摊)/.test(t) || /公式|算式|表达式/.test(t))
    return
  const count = rows.flatMap((r, i) => (r.unit === '人' ? [i] : []))
  if (
    count.length !== 1 ||
    rows.length < 2 ||
    !Number.isSafeInteger(rows[count[0]].amount) ||
    rows[count[0]].amount < 1
  )
    throw Error('请分别写出总费用和参加人数，例如“总费用 120 元，人数 6 人”')
  if (/(?:折扣|优惠|免单|单独|额外|另算|百分|定金|减免|定额|分别承担|补贴)/.test(t))
    throw Error('存在额外分摊条件，请明确写出计算式')
  const fixed: string[] = [],
    rates: string[] = []
  const items = rows.map((r, i) => {
    if (i === count[0]) return r
    if (r.unit !== '元') throw Error('请明确共享费用和每人费用，金额均用元')
    const per = r.name.startsWith('每人')
    ;(per ? rates : fixed).push(slot(i))
    return { ...r, unit: per ? '元/人' : '元' }
  })
  if (!fixed.length) throw Error('请说明共同分摊的费用')
  return {
    items,
    unit: '元/人',
    formula: ['(' + fixed.join('+') + ')/' + slot(count[0]), ...rates].join('+'),
    readout: '每人分摊',
  }
}

/** Named variables are resolved by an exact longest match. A literal that
 * uniquely names a stated quantity follows that quantity when it is edited.
 * A repeated value must be disambiguated with a label. */
export function namedFormula(t: string, rows: Row[]) {
  const body = t.match(/(?:公式|表达式|算式)(?:改成|改为|为|是)?\s*[:=]?\s*([^,;。!?]+)/u)?.[1]?.trim()
  if (!body || !/[\p{Script=Han}]/u.test(body)) return
  const entries = rows.map((r) => ({
    ...r,
    name: r.name.replace(/^(?:初始|起始|当前|默认)(?:的)?/u, ''),
  }))
  if (entries.length < 1 || entries.length > 8 || entries.some((r) => !r.name))
    throw Error('请给出每个具名变量的初值和单位')
  const names = entries.map((i) => i.name)
  if (new Set(names).size !== names.length) throw Error('公式引用的名称重复')
  let rest = body.replace(/[×÷]/gu, (s) => (s === '×' ? '*' : '/')).replace(/\s+/g, '')
  let expression = ''
  const used = new Set<number>()
  while (rest) {
    const label = names.filter((n) => rest.startsWith(n)).sort((a, b) => b.length - a.length)[0]
    if (label) {
      const i = names.indexOf(label)
      used.add(i)
      expression += slot(i)
      rest = rest.slice(label.length)
      continue
    }
    const literal = rest.match(/^(?:\d+(?:\.\d+)?|\.\d+)/)?.[0]
    if (literal) {
      const hits = entries.flatMap((r, i) =>
        r.amount === Number(literal) && !body.includes(r.name) ? [i] : [],
      )
      if (hits.length > 1) throw Error('相同数值对应不同变量，请在公式中写出名称')
      if (hits.length) {
        used.add(hits[0])
        expression += slot(hits[0])
      } else expression += literal
      rest = rest.slice(literal.length)
      continue
    }
    if (!/^[+\-*\/()]/u.test(rest)) throw Error('公式里有未提供初值的变量，请核对名称')
    expression += rest[0]
    rest = rest.slice(1)
  }
  if (used.size !== entries.length) throw Error('具名公式没有用到全部数据，请仅列出参与计算的物件')
  const items = entries.map((r) => {
    const per = r.name.match(/^每([\p{L}])/u)?.[1]
    if (!r.unit || (per && !entries.some((x) => x.unit === per)))
      throw Error('请说明每项单位、费率和对应的数量')
    return { ...r, unit: per ? r.unit + '/' + per : r.unit }
  })
  const principal = new Set(items.filter((i) => i.unit.includes('/')).map((i) => i.unit.split('/')[0]))
  const unit =
    t.match(/(?:结果|输出)单位(?:为|是|用)?\s*([\p{L}]{1,8})/u)?.[1] ??
    (principal.size === 1 ? [...principal][0] : items[0].unit)
  const readout = t.match(/(?:显示|计算|求出)([^,。;:!？?]{1,18})(?:$|[,。;:!?])/u)?.[1] ?? '自定义读数'
  return { items, unit, formula: expression, readout, original: body }
}
