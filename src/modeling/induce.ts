import { compileExpression, type Dimension } from '../engine/expression'
import { experimentDimension } from './experiment-plan'

export type FormulaSample = { values: Record<string, number>; expected: number }
export type FormulaSearch = {
  symbols: Record<string, string>
  unit: string
  samples: FormulaSample[]
  maxCandidates?: number
}
export type FormulaResult = {
  status: 'found' | 'none' | 'ambiguous' | 'limit'
  formula?: string
  examined: number
  reason: string
}

type Term = { formula: string; cost: number; values: number[] }
const safeName = /^[A-Za-z][A-Za-z0-9_]{0,31}$/
const functions = new Set(['abs', 'round', 'ceil', 'floor', 'hypot', 'min', 'max', 'prototype'])
const MAX_CANDIDATES = 200_000
const DEFAULT_CANDIDATES = 100_000
const MAX_FACTOR_COUNT = 4
const MAX_SPARSE_TERMS = 4
const MAX_SPARSE_FACTOR_COUNT = 2
const RELATIVE_TOLERANCE = 1e-9

/** Read data without invoking properties from untrusted model or saved input. */
function record(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw Error(label + '必须是普通对象')
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key)!
    if (typeof key !== 'string' || !d.enumerable || !('value' in d))
      throw Error(label + '只能包含普通数据字段')
  }
}
function array(value: unknown, label: string): asserts value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype)
    throw Error(label + '必须是普通数组')
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'length') continue
    const d = Object.getOwnPropertyDescriptor(value, key)!
    if (
      typeof key !== 'string' ||
      !/^(0|[1-9][0-9]*)$/.test(key) ||
      Number(key) >= value.length ||
      !d.enumerable ||
      !('value' in d)
    )
      throw Error(label + '只能包含普通数据项')
  }
  if (Object.keys(value).length !== value.length) throw Error(label + '不能有空项')
}
function sameDimension(left: Dimension | undefined, right: Dimension) {
  return (
    !!left &&
    Object.keys(left).every((k) => left[k] === right[k]) &&
    Object.keys(right).every((k) => right[k] === left[k])
  )
}
function near(a: number, b: number) {
  return (
    Number.isFinite(a) && Math.abs(a - b) <= RELATIVE_TOLERANCE * Math.max(1, Math.abs(a), Math.abs(b))
  )
}

/** Find the shortest relation within a fixed, finite grammar.
 * It includes unary signed monomials with at most four factors, two such
 * monomials added or subtracted, two-symbol min/max, and sums of up to four
 * signed monomials with at most two factors each. Each monomial must have the
 * output dimension and contain a numerator. Cancellation to zero is omitted.
 * Factor count is the cost; a function's cost is its two input symbols.
 * The candidate budget counts examined formulas, sparse-search branches, and
 * indexed completions. It never counts as a proof when exhausted.
 *
 * Uniqueness means only within this grammar and the supplied calibration points.
 * The caller must provide held-out independent evidence before adoption. */
export function induceFormula(input: FormulaSearch): FormulaResult {
  record(input, '请求')
  const allowed = ['symbols', 'unit', 'samples', 'maxCandidates']
  if (Object.keys(input).some((k) => !allowed.includes(k))) throw Error('请求含不支持的字段')
  record(input.symbols, '符号')
  const names = Object.keys(input.symbols).sort()
  if (names.length < 1 || names.length > 7) throw Error('需要 1 至 7 个符号')
  const dimensions: Record<string, Dimension> = Object.create(null)
  for (const name of names) {
    if (!safeName.test(name) || Object.hasOwn(Object.prototype, name) || functions.has(name))
      throw Error('无效符号 · ' + name)
    dimensions[name] = experimentDimension(input.symbols[name])
  }
  const target = experimentDimension(input.unit)
  array(input.samples, '标定样例')
  if (input.samples.length < 2 || input.samples.length > 16) throw Error('需要 2 至 16 个标定样例')
  const samples: FormulaSample[] = []
  const seen = new Set<string>()
  for (const [index, raw] of input.samples.entries()) {
    record(raw, '标定样例')
    if (
      Object.keys(raw).length !== 2 ||
      !Object.hasOwn(raw, 'values') ||
      !Object.hasOwn(raw, 'expected')
    )
      throw Error('标定样例字段无效')
    record(raw.values, '标定变量')
    if (
      Object.keys(raw.values).length !== names.length ||
      names.some((k) => !Object.hasOwn(raw.values, k))
    )
      throw Error('标定变量必须恰好包含所有符号')
    const values: Record<string, number> = Object.create(null)
    for (const name of names) {
      const n = raw.values[name]
      if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 1e9)
        throw Error('标定值必须为绝对值不超过 1e9 的有限数 · ' + name)
      values[name] = n
    }
    if (
      typeof raw.expected !== 'number' ||
      !Number.isFinite(raw.expected) ||
      Math.abs(raw.expected) > 1e12
    )
      throw Error('预期值必须为绝对值不超过 1e12 的有限数')
    const identity = JSON.stringify(names.map((k) => values[k]))
    if (seen.has(identity)) throw Error('标定输入重复 · ' + (index + 1))
    seen.add(identity)
    samples.push({ values, expected: raw.expected })
  }
  const budget = Object.hasOwn(input, 'maxCandidates') ? input.maxCandidates : DEFAULT_CANDIDATES
  if (
    typeof budget !== 'number' ||
    !Number.isSafeInteger(budget) ||
    budget < 0 ||
    budget > MAX_CANDIDATES
  )
    throw Error('候选预算必须是 0 到 ' + MAX_CANDIDATES + ' 的整数')
  const searchBudget = budget

  // A term is a canonical signed exponent vector. Opposite occurrences cancel
  // before enumeration, making multiplication commutative without parsing text.
  const terms: Term[] = []
  const exponents = new Array<number>(names.length).fill(0)
  function collect(index: number, remaining: number) {
    if (index < names.length) {
      for (let n = -remaining; n <= remaining; n++) {
        exponents[index] = n
        collect(index + 1, remaining - Math.abs(n))
      }
      exponents[index] = 0
      return
    }
    const cost = exponents.reduce((sum, n) => sum + Math.abs(n), 0)
    if (!cost || !exponents.some((n) => n > 0)) return
    const dim: Record<string, number> = Object.create(null)
    for (const [i, name] of names.entries())
      for (const [key, value] of Object.entries(dimensions[name])) {
        dim[key] = (dim[key] ?? 0) + value * exponents[i]
        if (!dim[key]) delete dim[key]
      }
    if (!sameDimension(dim, target)) return
    const numerators: string[] = [],
      denominators: string[] = []
    for (const [i, name] of names.entries())
      for (let j = 0; j < Math.abs(exponents[i]); j++)
        (exponents[i] > 0 ? numerators : denominators).push(name)
    const formula = numerators.join('*') + denominators.map((n) => '/' + n).join('')
    const values: number[] = []
    for (const sample of samples) {
      let value = 1
      for (const name of numerators) value *= sample.values[name]
      for (const name of denominators) {
        if (sample.values[name] === 0) return
        value /= sample.values[name]
      }
      if (!Number.isFinite(value)) return
      values.push(value)
    }
    terms.push({ formula, cost, values })
  }
  collect(0, MAX_FACTOR_COUNT)
  // Compare ASCII symbol spellings directly, independent of host locale or ICU.
  terms.sort((a, b) => a.cost - b.cost || (a.formula < b.formula ? -1 : a.formula > b.formula ? 1 : 0))

  let examined = 0
  const limited = (): FormulaResult => ({
    status: 'limit',
    examined,
    reason: '候选预算已用尽，无法确认最短关系',
  })
  const matches = (values: number[]) => values.every((v, i) => near(v, samples[i].expected))
  // Index the first sample of each signed low-order term. Searching a narrow
  // range avoids enumerating all complete combinations. The bound accounts for
  // floating-point changes introduced by addition order.
  type SignedTerm = { index: number; sign: 1 | -1; first: number }
  type SignedIndex = { index: number; sign: 1 | -1 }
  const sparse = terms.filter((term) => term.cost <= MAX_SPARSE_FACTOR_COUNT)
  const ordered: Record<number, SignedTerm[]> = { 1: [], 2: [] }
  for (const [index, term] of sparse.entries())
    for (const sign of [1, -1] as const)
      ordered[term.cost].push({ index, sign, first: sign * term.values[0] })
  for (const entries of Object.values(ordered))
    entries.sort((a, b) => a.first - b.first || a.index - b.index || a.sign - b.sign)
  const magnitude = sparse.reduce((max, term) => Math.max(max, Math.abs(term.values[0])), 0)
  const suffixMaximum = Array.from({ length: sparse.length + 1 }, () => ({ 1: -1, 2: -1 }))
  for (let i = sparse.length - 1; i >= 0; i--) {
    suffixMaximum[i] = { ...suffixMaximum[i + 1] }
    const degree = sparse[i].cost as 1 | 2
    suffixMaximum[i][degree] = Math.max(suffixMaximum[i][degree], Math.abs(sparse[i].values[0]))
  }
  const firstExpected = samples[0].expected
  const margin =
    (RELATIVE_TOLERANCE * Math.max(1, Math.abs(firstExpected))) / (1 - RELATIVE_TOLERANCE) +
    Math.max(1, Math.abs(firstExpected), magnitude) * Number.EPSILON * 256
  function lowerBound(entries: SignedTerm[], value: number) {
    let left = 0,
      right = entries.length
    while (left < right) {
      const middle = Math.floor((left + right) / 2)
      if (entries[middle].first < value) left = middle + 1
      else right = middle
    }
    return left
  }
  function render(parts: SignedIndex[]) {
    const positive = parts.filter((part) => part.sign === 1)
    const negative = parts.filter((part) => part.sign === -1)
    const first = positive.length
      ? positive.map((part) => sparse[part.index].formula).join('+')
      : '-' + sparse[negative.shift()!.index].formula
    return first + negative.map((part) => '-' + sparse[part.index].formula).join('')
  }
  function evaluateParts(parts: SignedIndex[]) {
    // Match the canonical compiled order: positive terms, then negative.
    const positive = parts.filter((part) => part.sign === 1)
    const negative = parts.filter((part) => part.sign === -1)
    return samples.map((_, i) => {
      let value = positive.length
        ? sparse[positive[0].index].values[i]
        : -sparse[negative[0].index].values[i]
      for (const part of positive.slice(1)) value += sparse[part.index].values[i]
      for (const part of negative.slice(positive.length ? 0 : 1)) value -= sparse[part.index].values[i]
      return value
    })
  }
  for (let cost = 1; cost <= MAX_FACTOR_COUNT * 2; cost++) {
    let found: string | undefined
    const consider = (
      formula: string,
      values: number[],
      counted = false,
    ): FormulaResult | undefined => {
      if (!counted) {
        if (examined >= searchBudget) return limited()
        examined++
      }
      if (!matches(values)) return
      // Final validation uses the same parser and unit algebra as the solver.
      const compiled = compileExpression(formula, dimensions)
      if (
        !sameDimension(compiled.dimension, target) ||
        !samples.every((s) => near(compiled.evaluate(s.values), s.expected))
      )
        throw Error('候选关系复核失败')
      if (found !== undefined && found !== formula)
        return { status: 'ambiguous', examined, reason: '标定数据支持多个同样简短的关系' }
      found = formula
    }
    for (const term of terms) {
      if (term.cost !== cost) continue
      let end = consider(term.formula, term.values)
      if (end) return end
      end = consider(
        '-' + term.formula,
        term.values.map((value) => -value),
      )
      if (end) return end
    }
    if (cost === 2) {
      for (let i = 0; i < names.length; i++) {
        if (!sameDimension(dimensions[names[i]], target)) continue
        for (let j = i + 1; j < names.length; j++) {
          if (!sameDimension(dimensions[names[j]], target)) continue
          for (const op of ['min', 'max'] as const) {
            const end = consider(
              op + '(' + names[i] + ',' + names[j] + ')',
              samples.map((sample) => Math[op](sample.values[names[i]], sample.values[names[j]])),
            )
            if (end) return end
          }
        }
      }
    }
    for (let i = 0; i < terms.length; i++) {
      const a = terms[i]
      if (a.cost >= cost) break
      for (let j = i; j < terms.length; j++) {
        const b = terms[j]
        if (a.cost + b.cost > cost) break
        if (a.cost + b.cost !== cost) continue
        let end = consider(
          a.formula + '+' + b.formula,
          a.values.map((n, k) => n + b.values[k]),
        )
        if (end) return end
        end = consider(
          '-' + a.formula + '-' + b.formula,
          a.values.map((n, k) => -n - b.values[k]),
        )
        if (end) return end
        if (i === j) continue
        end = consider(
          a.formula + '-' + b.formula,
          a.values.map((n, k) => n - b.values[k]),
        )
        if (end) return end
        end = consider(
          b.formula + '-' + a.formula,
          a.values.map((n, k) => b.values[k] - n),
        )
        if (end) return end
      }
    }
    // Three or four signed terms of at most two factors each. Terms are
    // ordered by their canonical indices. Identical opposite-signed terms
    // cancel to a shorter relation and are excluded.
    for (let count = 3; count <= MAX_SPARSE_TERMS; count++) {
      if (cost < count || cost > count * MAX_SPARSE_FACTOR_COUNT || !sparse.length) continue
      const chosen: SignedIndex[] = []
      function visit(start: number, rest: number, partialFirst: number): FormulaResult | undefined {
        const left = count - chosen.length
        if (rest < left || rest > left * MAX_SPARSE_FACTOR_COUNT) return
        // Remaining terms have one or two factors. Even with arbitrary signs,
        // a candidate cannot exceed this first-sample bound. Ignoring ordering
        // and cancellation makes the bound conservative.
        const doubles = rest - left
        const singles = left - doubles
        const available = suffixMaximum[start]
        if ((singles && available[1] < 0) || (doubles && available[2] < 0)) return
        const maximum = singles * Math.max(0, available[1]) + doubles * Math.max(0, available[2])
        if (
          Number.isFinite(maximum) &&
          Number.isFinite(margin) &&
          Math.abs(firstExpected - partialFirst) > maximum + margin
        )
          return
        if (left === 1) {
          const candidates = ordered[rest]
          if (!candidates) return
          const center = firstExpected - partialFirst
          const lo = Number.isFinite(margin) ? center - margin : -Infinity
          const hi = Number.isFinite(margin) ? center + margin : Infinity
          for (
            let p = lowerBound(candidates, lo);
            p < candidates.length && candidates[p].first <= hi;
            p++
          ) {
            if (examined >= searchBudget) return limited()
            examined++
            const next = candidates[p]
            if (next.index < start) continue
            const previous = chosen.at(-1)
            if (previous && next.index === previous.index && next.sign !== previous.sign) continue
            chosen.push({ index: next.index, sign: next.sign })
            const end = consider(render(chosen), evaluateParts(chosen), true)
            chosen.pop()
            if (end) return end
          }
          return
        }
        for (let i = start; i < sparse.length; i++) {
          const term = sparse[i]
          if (term.cost > rest - (left - 1)) break
          const previous = chosen.at(-1)
          for (const sign of [1, -1] as const) {
            if (previous && i === previous.index && sign !== previous.sign) continue
            if (examined >= searchBudget) return limited()
            examined++
            chosen.push({ index: i, sign })
            const next = partialFirst + sign * term.values[0]
            if (!Number.isFinite(next)) {
              chosen.pop()
              return { status: 'limit', examined, reason: '候选中间值超出数值范围，无法确认最短关系' }
            }
            const end = visit(i, rest - term.cost, next)
            chosen.pop()
            if (end) return end
          }
        }
      }
      const end = visit(0, cost, 0)
      if (end) return end
    }
    if (found !== undefined)
      return {
        status: 'found',
        formula: found,
        examined,
        reason: '标定样例下找到唯一最短候选，需独立样例复核',
      }
  }
  return { status: 'none', examined, reason: '已穷尽约定范围，未找到符合标定样例的候选' }
}
