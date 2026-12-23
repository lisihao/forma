import { compileExpression } from '../engine/expression'

export type FormulaSample = { values: number[]; expected: number }
export type FormulaExampleResult = {
  formula: string
  original: string
  corrected: boolean
  passed: number
  checked: number
  method: 'examples' | 'affine'
  rows: { values: number[]; expected: number; before: number | null; after: number }[]
}
const LIMIT = 1e9
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-10 * Math.max(1, Math.abs(a), Math.abs(b))
function countValid(count: number) {
  if (!Number.isInteger(count) || count < 1 || count > 8) throw Error('变量数量须为 1 至 8')
}
function dataObject(value: unknown, label: string): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw Error(`${label} 必须是普通对象`)
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key)!
    if (typeof key !== 'string' || !d.enumerable || !('value' in d))
      throw Error(`${label} 只能包含数据字段`)
  }
  return value as Record<string, unknown>
}
function dataArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype)
    throw Error(`${label} 必须是普通数组`)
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
      throw Error(`${label} 只能包含数据项`)
  }
  if (Object.keys(value).length !== value.length) throw Error(`${label} 不能有空项`)
  return value
}
function samplesValid(raw: unknown, count: number): FormulaSample[] {
  countValid(count)
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 24) throw Error('需要 2 至 24 个不同算例')
  const items = dataArray(raw, '算例')
  const seen = new Set<string>()
  return items.map((item, i) => {
    const row = dataObject(item, `算例 ${i + 1}`)
    if (
      Object.keys(row).length !== 2 ||
      !Object.hasOwn(row, 'values') ||
      !Object.hasOwn(row, 'expected')
    )
      throw Error(`算例 ${i + 1} 字段无效`)
    if (!Array.isArray(row.values) || row.values.length !== count) throw Error(`算例 ${i + 1} 数值无效`)
    const values = dataArray(row.values, '输入值')
    if (
      values.some((v) => typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > LIMIT) ||
      typeof row.expected !== 'number' ||
      !Number.isFinite(row.expected) ||
      Math.abs(row.expected) > LIMIT
    )
      throw Error(`算例 ${i + 1} 数值无效`)
    const key = JSON.stringify(values)
    if (seen.has(key)) throw Error('算例输入必须互不重复')
    seen.add(key)
    return { values: (values as number[]).slice(), expected: row.expected }
  })
}
function compile(expression: string, count: number) {
  if (
    typeof expression !== 'string' ||
    !expression.trim() ||
    expression.length > 1024 ||
    /[<>=!]/.test(expression)
  )
    throw Error('公式无效')
  const names = Array.from({ length: count }, (_, i) => String.fromCharCode(97 + i))
  const units = Object.fromEntries(names.map((k) => [k, { quantity: 1 }]))
  const compiled = compileExpression(expression, units)
  if (
    !compiled.names.length ||
    !compiled.dimension ||
    Object.keys(compiled.dimension).length !== 1 ||
    compiled.dimension.quantity !== 1
  )
    throw Error('公式输出须与输入同量纲并引用变量')
  return (values: number[]) =>
    compiled.evaluate(Object.fromEntries(names.map((name, i) => [name, values[i]])))
}
function fixedDecimal(n: number) {
  if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw Error('仿射系数超出范围')
  const text = String(n)
  if (!/[eE]/.test(text)) return text
  const [mantissa, exponent] = text.toLowerCase().split('e'),
    negative = mantissa.startsWith('-')
  const digits = mantissa.replace('-', '').replace('.', ''),
    decimalAt =
      (mantissa.replace('-', '').indexOf('.') < 0
        ? mantissa.replace('-', '').length
        : mantissa.replace('-', '').indexOf('.')) + Number(exponent)
  const body =
    decimalAt <= 0
      ? '0.' + '0'.repeat(-decimalAt) + digits
      : decimalAt >= digits.length
        ? digits + '0'.repeat(decimalAt - digits.length)
        : digits.slice(0, decimalAt) + '.' + digits.slice(decimalAt)
  return (negative ? '-' : '') + body
}
/** Solve on the first n+1 rows only, with column scaling and pivot checks. */
function affine(rows: FormulaSample[], count: number): string {
  const size = count + 1
  if (rows.length < size + 1) throw Error('仿射修复需要 n+1 个拟合点和至少一个独立留出点')
  const train = rows.slice(0, size)
  const scales = Array.from({ length: count }, (_, j) =>
    Math.max(1, ...train.map((r) => Math.abs(r.values[j]))),
  )
  const matrix = train.map((r) => [...r.values.map((v, j) => v / scales[j]), 1, r.expected])
  for (let col = 0; col < size; col++) {
    let pivot = col
    for (let i = col + 1; i < size; i++)
      if (Math.abs(matrix[i][col]) > Math.abs(matrix[pivot][col])) pivot = i
    if (!Number.isFinite(matrix[pivot][col]) || Math.abs(matrix[pivot][col]) < 1e-9)
      throw Error('拟合点秩不足或数值病态')
    ;[matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]]
    const divisor = matrix[col][col]
    for (let j = col; j <= size; j++) matrix[col][j] /= divisor
    for (let i = 0; i < size; i++)
      if (i !== col) {
        const factor = matrix[i][col]
        for (let j = col; j <= size; j++) matrix[i][j] -= factor * matrix[col][j]
      }
  }
  const coefficients = matrix.slice(0, count).map((row, i) => row[size] / scales[i])
  const intercept = matrix[count][size]
  // Keep a dimension-bearing term even for a constant function.
  return (
    coefficients.map((v, i) => `(${fixedDecimal(v)})*${String.fromCharCode(97 + i)}`).join('+') +
    `+(${fixedDecimal(intercept)})`
  )
}
export function checkFormulaExamples(
  expression: string,
  count: number,
  samples: unknown,
  options?: { allowAffineRepair?: boolean },
): FormulaExampleResult {
  const data = samplesValid(samples, count)
  if (options !== undefined) {
    const o = dataObject(options, '选项')
    if (
      Object.keys(o).some((k) => k !== 'allowAffineRepair') ||
      (o.allowAffineRepair !== undefined && typeof o.allowAffineRepair !== 'boolean')
    )
      throw Error('选项无效')
  }
  const original = compile(expression, count)
  const before = data.map((row) => {
    try {
      return original(row.values)
    } catch {
      throw Error('原公式在算例上无法得到有限结果')
    }
  })
  if (before.every((v, i) => v !== null && close(v, data[i].expected))) {
    return {
      formula: expression,
      original: expression,
      corrected: false,
      passed: data.length,
      checked: data.length,
      method: 'examples',
      rows: data.map((r, i) => ({ ...r, before: before[i], after: before[i]! })),
    }
  }
  if (!options?.allowAffineRepair) throw Error('公式与独立算例不一致，未授权仿射修复')
  const formula = affine(data, count),
    repaired = compile(formula, count)
  const after = data.map((r) => repaired(r.values))
  if (after.some((v, i) => !close(v, data[i].expected))) throw Error('仿射拟合或独立留出点不通过')
  return {
    formula,
    original: expression,
    corrected: true,
    passed: data.length,
    checked: data.length,
    method: 'affine',
    rows: data.map((r, i) => ({ ...r, before: before[i], after: after[i] })),
  }
}

/** Parse an explicit, trailing example block and remove it from the model prompt. */
export function splitFormulaPrompt(
  text: string,
  count: number,
): { prompt: string; samples: FormulaSample[]; allowAffineRepair: boolean } {
  countValid(count)
  if (typeof text !== 'string' || text.length > 4096 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))
    throw Error('需求文本无效')
  const markers = [...text.matchAll(/验算\s*[:：]/g)]
  if (markers.length !== 1) throw Error('请提供一个末尾验算段')
  const index = markers[0].index!,
    prompt = text.slice(0, index).trim(),
    tail = text.slice(index + markers[0][0].length).trim()
  if (!prompt || !tail) throw Error('需求和验算均不能为空')
  const declaration =
    /(?:^|[。；;，,\n])\s*(?:假定线性|假定仿射|仿射)\s*(?=$|[。；;，,\n])/.test(prompt) &&
    !/(?:不|未|非|不是|禁止|不要|无需|无须|不能|不允许)\s*(?:假定)?(?:线性|仿射)/.test(prompt)
  const raw = tail
    .replace(/。$/, '')
    .split(/[；;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
  const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
  const rows = raw.map((line) => {
    const halves = line.split('→')
    if (halves.length !== 2) throw Error('算例使用 输入→预期 格式')
    const parts = halves[0].split(/[,，]/).map((s) => s.trim()),
      expected = halves[1].trim()
    if (parts.length !== count || parts.some((x) => !numeric.test(x)) || !numeric.test(expected))
      throw Error('算例数值或变量数量无效')
    return { values: parts.map(Number), expected: Number(expected) }
  })
  return { prompt, samples: samplesValid(rows, count), allowAffineRepair: declaration }
}
