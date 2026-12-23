import { solveExperiment, type ExperimentPlan } from './experiment-plan'

export type ExperimentIntent = { plan: ExperimentPlan; title: string; labels: Record<string, string> }
const fail = (reason: string): never => {
  throw Error('无法核实数学模型：' + reason)
}
const obj = (x: unknown): Record<string, any> => {
  if (
    !x ||
    typeof x !== 'object' ||
    Array.isArray(x) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(x))
  )
    return fail('格式无效')
  return x as Record<string, any>
}
const exact = (x: Record<string, any>, keys: string[]) => {
  if (Object.keys(x).sort().join('|') !== keys.slice().sort().join('|')) fail('存在未知或缺失字段')
}
// These are symbolic dimensions, not conversions. A bare 分 is a score point;
// currency fractions must be made explicit and are not supported by this grammar.
const units: Record<string, { canonical: string; aliases: string[] }> = {
  元: { canonical: 'CNY', aliases: ['CNY'] },
  块: { canonical: 'CNY', aliases: ['CNY'] },
  件: { canonical: 'item', aliases: ['item', 'items'] },
  份: { canonical: 'portion', aliases: ['portion', 'portions'] },
  吨: { canonical: 'tonne', aliases: ['tonne', 'ton', 'tons'] },
  小时: { canonical: 'hour', aliases: ['hour', 'hours', 'h'] },
  分钟: { canonical: 'minute', aliases: ['minute', 'minutes', 'min'] },
  米: { canonical: 'm', aliases: ['m', 'meter'] },
  千克: { canonical: 'kg', aliases: ['kg'] },
  公斤: { canonical: 'kg', aliases: ['kg'] },
  升: { canonical: 'liter', aliases: ['L', 'liter'] },
  分: { canonical: 'point', aliases: ['point', 'points', 'score'] },
}
// An otherwise unknown single-character unit is an opaque dimension, not a conversion.
const unitInfo = (s: string) =>
  Object.hasOwn(units, s)
    ? units[s]
    : /^[\u4e00-\u9fff]$/.test(s)
      ? {
          canonical: `u${s.codePointAt(0)!.toString(16)}`,
          aliases: [`u${s.codePointAt(0)!.toString(16)}`],
        }
      : undefined
const sameUnit = (a: string, b: string) => unitInfo(a)?.canonical === unitInfo(b)?.canonical
const numeric = '(?:\\d+(?:\\.\\d+)?)'
const counter = '(?:个|辆|项|件|份|台|套|只)'
type Rate = { label: string; metric: string; unit: string; value: number }
type Limit = { op: string; metric: string; unit: string; value: number }
type Metric = { key: string; label: string; unit: string; rates: number[] }
type Evidence = {
  names: string[]
  min: number
  max: number
  metrics: Metric[]
  target: string
  direction: 'min' | 'max'
  limits: Limit[]
}
function metricName(s: string) {
  let v = s.replace(/^(?:全部|所有|合计|总共|总的|总)/, '')
  if (/^(?:时间|用时|耗时|占用|占用时间)$/.test(v)) return '时间'
  if (/^(?:数量|总量|量|数)$/.test(v)) return '数量'
  return v
}
function resolveName(alias: string, names: string[]) {
  const a = alias.replace(/(?:的数量|的个数|数量|个数)$/, '')
  const matches = names.filter((n) => n === a || (a.length >= 2 && n.startsWith(a)))
  if (matches.length !== 1) return fail('类别名称或简称有歧义')
  return matches[0]
}
/** Recognize one fully consumed implicit-range form, then use the same evidence checker. */
function implicitRange(text: string): string | undefined {
  const parts = text.split(/[，,、。；;！？!?]/).filter(Boolean)
  const header =
    /^(?:做一个([\u4e00-\u9fff]{1,30})[：:])?可(放|选|安排|使用|购买|制作)整([\u4e00-\u9fff])([\u4e00-\u9fff]{1,20})$/.exec(
      parts[0] || '',
    )
  if (!header) return undefined
  const condition =
    /(?:不|禁止|限制|必须|至少|至多|最多|预算|除非|如果|分别|只能|仅|额外|固定|相同|相等|相差|要求|限定|满足|或者|而且|并且)/
  if (condition.test((header[1] || '') + header[4])) return fail('描述包含无法核实的条件')
  const [, , action, classifier] = header
  const owned = new RegExp(
    '^每' + classifier + '([\\u4e00-\\u9fff]+?)(花费|费用|成本|价格|耗费)(' + numeric + ')(元|块)$',
  )
  const rate = new RegExp('^([\\u4e00-\\u9fff]+?)(' + numeric + ')([\\u4e00-\\u9fff])$')
  const cap = new RegExp('^(?:总共)?最多' + action + '(' + numeric + ')' + classifier + '$')
  const budget = new RegExp('^预算(' + numeric + ')(元|块)$')
  const goal = new RegExp(
    '^求(最多|最大|最高|最少|最小|最低)([\\u4e00-\\u9fff]+?)几([\\u4e00-\\u9fff])(?:并给出' +
      classifier +
      '数)?$',
  )
  const items: {
    name: string
    costLabel: string
    cost: string
    costUnit: string
    metric: string
    value: string
    unit: string
  }[] = []
  let i = 1
  while (i + 1 < parts.length) {
    const a = owned.exec(parts[i]),
      b = rate.exec(parts[i + 1])
    if (!a || !b) break
    if (condition.test(a[1] + b[1]) || /(?:总|合计)/.test(a[1] + b[1]))
      return fail('存在无法核实的条件')
    items.push({
      name: a[1],
      costLabel: a[2],
      cost: a[3],
      costUnit: a[4],
      metric: b[1],
      value: b[2],
      unit: b[3],
    })
    i += 2
  }
  const c = cap.exec(parts[i] || ''),
    b = budget.exec(parts[i + 1] || ''),
    g = goal.exec(parts[i + 2] || '')
  if (!c || !b || !g || i + 3 !== parts.length || items.length < 2 || items.length > 3)
    return fail('缺少或无法核实总数量、预算、单项数据或目标')
  if (
    !Number.isSafeInteger(Number(c[1])) ||
    items.some(
      (x) =>
        x.costLabel !== items[0].costLabel ||
        !sameUnit(x.costUnit, b[2]) ||
        x.metric !== g[2] ||
        x.unit !== g[3] ||
        x.metric === '选择数' ||
        x.metric === x.costLabel,
    )
  )
    return fail('单项指标、单位或数量上限不一致')
  const rates = items
    .map(
      (x) =>
        `${x.name}每个${x.costLabel}${x.cost}${x.costUnit}，${x.metric}${x.value}${x.unit}，选择数1件`,
    )
    .join('，')
  return `${items.map((x) => x.name).join('和')}各可选0到${c[1]}个，${rates}，选择数不超过${c[1]}件，${items[0].costLabel}不超过${b[1]}${b[2]}，求${g[1]}${g[2]}。`
}
/** Accept only fully consumed, explicit linear problems; ambiguity is a named rejection. */
function evidence(prompt: string): Evidence {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000)
    return fail('请输入不超过 1000 字的题目')
  let text = prompt.normalize('NFKC').replace(/\s+/g, '')
  const implicit = implicitRange(text)
  text = implicit ?? text
  const start = new RegExp(
    '^([\\u4e00-\\u9fff、,，和及]+?)(?:各可选择|各可选|各可用|各选|各选择)(' +
      numeric +
      ')到(' +
      numeric +
      ')(' +
      counter +
      ')(?:整数)?',
  ).exec(text)
  if (!start) return fail('请明确列出各类整数数量的共同范围')
  const names = start[1].split(/[和及、,，]/),
    min = Number(start[2]),
    max = Number(start[3])
  if (
    names.length < 1 ||
    names.length > 3 ||
    names.some((n) => !n || n.length > 20) ||
    new Set(names).size !== names.length ||
    !Number.isSafeInteger(min) ||
    !Number.isSafeInteger(max) ||
    min < 0 ||
    max < min
  )
    return fail('类别或整数范围无效')
  const clauses = text
    .slice(start[0].length)
    .split(/[，,、。；;！？!?]/)
    .filter(Boolean)
  // The initial world is the lower corner of the grid. An explicit
  // starting point must agree with it; never coerce an unimplemented seed.
  if (clauses[0]?.startsWith('初始')) {
    const seed = /^初始(?:均为|各为|各|都为)(\d+)([\u4e00-\u9fff])$/.exec(clauses[0])
    if (!seed || Number(seed[1]) !== min || seed[2] !== start[4])
      return fail('初始数量和单位必须与当前网格下界一致')
    clauses.shift()
  }
  const rates: Record<string, Rate[]> = Object.fromEntries(names.map((n) => [n, []]))
  const rawLimits: { op: string; label: string; unit: string; value: number }[] = []
  let current = '',
    objective = '',
    direction: 'min' | 'max' | undefined
  for (const clause of clauses) {
    const goal = /^求(最低|最小|最少|最高|最大|最多)([\u4e00-\u9fff]+)$/.exec(clause)
    if (goal) {
      if (direction) return fail('目标不唯一')
      direction = ['最低', '最小', '最少'].includes(goal[1]) ? 'min' : 'max'
      objective = metricName(goal[2])
      if (!objective) return fail('目标量含义不明确')
      continue
    }
    const limit = new RegExp(
      '^([\\u4e00-\\u9fff]*?)(至少|不低于|不少于|至多|最多|不超过|不高于|等于|大于|小于)([\\u4e00-\\u9fff]*?)(' +
        numeric +
        ')([\\u4e00-\\u9fff]+)$',
    ).exec(clause)
    if (limit) {
      if (
        !unitInfo(limit[5]) ||
        (!implicit && !Object.hasOwn(units, limit[5])) ||
        /(?:或|且|如果|除非|每|不|分别|其中)/.test(limit[1] + limit[3])
      )
        return fail('约束含不支持的条件或单位')
      const label = metricName(limit[1] + limit[3])
      rawLimits.push({
        op: (
          {
            至少: '>=',
            不低于: '>=',
            不少于: '>=',
            至多: '<=',
            最多: '<=',
            不超过: '<=',
            不高于: '<=',
            等于: '==',
            大于: '>',
            小于: '<',
          } as Record<string, string>
        )[limit[2]],
        label,
        unit: limit[5],
        value: Number(limit[4]),
      })
      continue
    }
    const owned = new RegExp('^([\\u4e00-\\u9fff]+?)每(' + counter + ')(.+)$').exec(clause)
    let body = clause
    if (owned) {
      current = resolveName(owned[1], names)
      body = owned[3]
    }
    if (
      !current ||
      /(?:或者|或|且|如果|除非|固定|额外|总|合计|最多|最少|不|不得|至少|至多|限制|只能|相同|相等|相差|倍|必须|要求|限定|满足|分别|其中)/.test(
        body,
      )
    )
      return fail('存在无法核实的条件')
    const r = new RegExp('^([\\u4e00-\\u9fff]+?)(' + numeric + ')([\\u4e00-\\u9fff]+)$').exec(body)
    if (!r || !unitInfo(r[3]) || (!implicit && !Object.hasOwn(units, r[3])))
      return fail('单项数值或单位不明确')
    const label = metricName(r[1])
    if (!label || label.length > 20 || (r[3] === '分' && /^(?:费用|成本|价格|金额|价钱)$/.test(label)))
      return fail('单项含义或分的单位不明确')
    rates[current].push({ label: r[1], metric: label, unit: r[3], value: Number(r[2]) })
  }
  if (!direction || !objective || names.some((n) => rates[n].length === 0))
    return fail('缺少目标或每种的单项数据')
  const first = rates[names[0]],
    metrics: Metric[] = []
  for (const rate of first) {
    if (metrics.some((m) => m.key === rate.metric)) return fail('同名指标无法唯一绑定')
    const values = names.map((n) => {
      const matches = rates[n].filter((r) => r.metric === rate.metric && sameUnit(r.unit, rate.unit))
      if (matches.length !== 1) return fail('每类系数或单位不一致')
      return matches[0].value
    })
    metrics.push({ key: rate.metric, label: rate.label, unit: rate.unit, rates: values })
  }
  if (names.some((n) => rates[n].length !== metrics.length)) return fail('存在无法绑定的额外单项数据')
  if (!metrics.some((m) => m.key === objective)) return fail('目标与单项数据无法对应')
  const limits: Limit[] = rawLimits.map((l) => {
    const matches = metrics.filter((m) => sameUnit(m.unit, l.unit) && (!l.label || l.label === m.key))
    if (matches.length !== 1) return fail('约束与单项数据无法唯一对应')
    return { op: l.op, metric: matches[0].key, unit: l.unit, value: l.value }
  })
  for (const metric of metrics) {
    const rows = limits.filter((l) => l.metric === metric.key)
    let lower = -Infinity,
      upper = Infinity,
      lowerOpen = false,
      upperOpen = false
    for (const l of rows) {
      if (l.op === '>=' || l.op === '>' || l.op === '==') {
        if (l.value > lower) {
          lower = l.value
          lowerOpen = l.op === '>'
        } else if (l.value === lower && l.op === '>') lowerOpen = true
      }
      if (l.op === '<=' || l.op === '<' || l.op === '==') {
        if (l.value < upper) {
          upper = l.value
          upperOpen = l.op === '<'
        } else if (l.value === upper && l.op === '<') upperOpen = true
      }
    }
    if (lower > upper || (lower === upper && (lowerOpen || upperOpen)))
      return fail('同一指标的约束互相矛盾')
  }
  if (metrics.some((m) => m.key !== objective && !limits.some((l) => l.metric === m.key)))
    return fail('存在未使用的原题信息')
  return { names, min, max, metrics, target: objective, direction, limits }
}
function terms(formula: unknown, variables: string[], inputs: Record<string, any>) {
  if (typeof formula !== 'string') return fail('公式无效')
  const result: Record<string, string> = Object.create(null)
  for (const part of formula.split(/\s*\+\s*/)) {
    const m = /^\s*([A-Za-z][A-Za-z0-9_]*)\s*\*\s*([A-Za-z][A-Za-z0-9_]*)\s*$/.exec(part)
    if (!m || !variables.includes(m[1]) || result[m[1]] || !Object.hasOwn(inputs, m[2]))
      return fail('公式不是可核实的单项线性组合')
    result[m[1]] = m[2]
  }
  if (
    Object.keys(result).length !== variables.length ||
    new Set(Object.values(result)).size !== variables.length
  )
    return fail('公式遗漏或重复类别')
  return result
}
/** Construct only from fully parsed source facts; no model is called or silently substituted. */
export function evidenceExperiment(prompt: string): ExperimentIntent {
  const f = evidence(prompt),
    variables: ExperimentPlan['variables'] = {},
    inputs: ExperimentPlan['inputs'] = {},
    labels: Record<string, string> = {},
    formulas: Record<string, string> = {}
  f.names.forEach((n, i) => {
    const k = `choice_${i}`
    variables[k] = { unit: 'count', min: f.min, max: f.max, step: 1 }
    labels[k] = n
  })
  f.metrics.forEach((metric, i) => {
    const unit = unitInfo(metric.unit)!.canonical
    formulas[metric.key] = f.names
      .map((name, j) => {
        const key = `rate_${i}_${j}`
        inputs[key] = { unit: unit + '/count', value: metric.rates[j] }
        labels[key] = `${name}每个的${metric.label}`
        return `choice_${j} * ${key}`
      })
      .join(' + ')
  })
  const target = f.metrics.find((m) => m.key === f.target)!
  const constraints = f.limits.map((l, i) => {
    const k = `limit_${i}`
    inputs[k] = { unit: unitInfo(l.unit)!.canonical, value: l.value }
    labels[k] = `${l.metric || '总量'}限制`
    return `${formulas[l.metric]} ${l.op} ${k}`
  })
  const plan: ExperimentPlan = {
    variables,
    inputs,
    objective: {
      direction: f.direction,
      formula: formulas[f.target],
      unit: unitInfo(target.unit)!.canonical,
    },
    constraints,
  }
  solveExperiment(plan)
  return { title: '有限数量优化', labels, plan }
}
/** A model proposal is checked against the source. Contradictory values are never repaired. */
export function readExperimentIntent(prompt: string, draft: unknown): ExperimentIntent {
  const facts = evidence(prompt),
    raw = obj(structuredClone(draft))
  exact(raw, ['plan', 'title', 'labels'])
  if (typeof raw.title !== 'string' || !/[\u4e00-\u9fff]/.test(raw.title) || raw.title.length > 80)
    return fail('标题无效')
  const labels = obj(raw.labels),
    p = obj(raw.plan)
  exact(p, ['variables', 'inputs', 'objective', 'constraints'])
  const variables = obj(p.variables),
    inputs = obj(p.inputs),
    objective = obj(p.objective),
    names = Object.keys(variables)
  if (names.length !== facts.names.length) return fail('类别数量不一致')
  const source = new Map<string, number>(),
    seen = new Set<number>()
  for (const n of names) {
    if (typeof labels[n] !== 'string') return fail('缺少类别标签')
    const i = facts.names.indexOf(resolveName(labels[n], facts.names))
    if (seen.has(i)) return fail('类别标签重复')
    source.set(n, i)
    seen.add(i)
    const v = obj(variables[n])
    exact(v, ['unit', 'min', 'max', 'step'])
    if (v.unit !== 'count' || v.min !== facts.min || v.max !== facts.max || v.step !== 1)
      return fail('数量范围或步长与原题不一致')
  }
  if (objective.direction !== facts.direction) return fail('目标方向与原题不一致')
  if (!Array.isArray(p.constraints) || p.constraints.length !== facts.limits.length)
    return fail('约束条数与原题不一致')
  const used = new Set<string>(),
    bindings = new Map<string, string>()
  function checkFormula(formula: unknown, outputUnit: unknown, metric: Metric) {
    if (typeof outputUnit !== 'string' || !unitInfo(metric.unit)!.aliases.includes(outputUnit))
      return fail('单位与原题不一致')
    const mapping = terms(formula, names, inputs)
    for (const n of names) {
      const id = mapping[n],
        v = obj(inputs[id])
      exact(v, ['unit', 'value'])
      const expected = metric.rates[source.get(n)!],
        bound = `${metric.key}:${source.get(n)!}`
      if (v.unit !== outputUnit + '/count') return fail('单项单位与原题不一致')
      if (v.value !== expected) return fail('模型单项数值与原题矛盾')
      if (bindings.has(id) && bindings.get(id) !== bound) return fail('同一输入被错误复用')
      bindings.set(id, bound)
      used.add(id)
    }
  }
  checkFormula(
    objective.formula,
    objective.unit,
    facts.metrics.find((m) => m.key === facts.target)!,
  )
  const remaining = facts.limits.slice()
  for (const constraint of p.constraints) {
    if (typeof constraint !== 'string') return fail('约束无效')
    const m = /^(.+?)\s*(<=|>=|==|<|>)\s*([A-Za-z][A-Za-z0-9_]*)\s*$/.exec(constraint)
    if (!m || !Object.hasOwn(inputs, m[3])) return fail('约束形式不支持')
    const threshold = obj(inputs[m[3]])
    exact(threshold, ['unit', 'value'])
    let candidates = remaining
      .map((l, i) => ({ l, i }))
      .filter(
        (x) =>
          x.l.op === m[2] &&
          x.l.value === threshold.value &&
          unitInfo(x.l.unit)!.aliases.includes(threshold.unit),
      )
    if (candidates.length > 1 && new Set(candidates.map((x) => x.l.metric)).size > 1) {
      const mapping = terms(m[1], names, inputs)
      candidates = candidates.filter(({ l }) => {
        const metric = facts.metrics.find((x) => x.key === l.metric)!
        return names.every((name) => {
          const value = obj(inputs[mapping[name]])
          return (
            value.unit === threshold.unit + '/count' && value.value === metric.rates[source.get(name)!]
          )
        })
      })
    }
    if (!candidates.length || new Set(candidates.map((x) => x.l.metric)).size > 1 || used.has(m[3]))
      return fail('约束方向、阈值、指标或单位与原题不一致')
    const { l, i } = candidates[0]
    remaining.splice(i, 1)
    checkFormula(
      m[1],
      threshold.unit,
      facts.metrics.find((x) => x.key === l.metric)!,
    )
    used.add(m[3])
  }
  if (Object.keys(inputs).some((k) => !used.has(k))) return fail('存在多余输入')
  const allNames = [...names, ...Object.keys(inputs)]
  if (
    Object.keys(labels).length !== allNames.length ||
    allNames.some((n) => typeof labels[n] !== 'string' || !labels[n].trim() || labels[n].length > 80)
  )
    return fail('标签不完整')
  solveExperiment(p)
  return { plan: p as ExperimentPlan, title: raw.title, labels: labels as Record<string, string> }
}
