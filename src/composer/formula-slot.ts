import { z } from 'zod'
import { compileExpression } from '../engine/expression'

const slotName = (i: number) => String.fromCharCode(97 + i)
const fold = (names: string[], fn: string) => names.reduce((a, b) => `${fn}(${a},${b})`)

export const aggregationSchema = z.enum(['sum', 'avg', 'min', 'max', 'spread', 'linear'])
export type Aggregation = z.infer<typeof aggregationSchema>

export const formulaSlotSchema = z.strictObject({
  aggregation: aggregationSchema,
  weights: z.array(z.number().finite().min(-1e6).max(1e6)).max(8).optional(),
  constant: z.number().finite().min(-1e9).max(1e9).optional(),
  include: z.array(z.number().int().min(0).max(7)).min(1).max(8).optional(),
})
export type FormulaSlot = z.infer<typeof formulaSlotSchema>

function formatCoeff(n: number) {
  return Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(12)))
}

function appendConstant(expr: string, constant: number): string {
  if (!constant) return expr
  if (constant > 0) return `${expr}+${formatCoeff(constant)}`
  return `${expr}-${formatCoeff(Math.abs(constant))}`
}

/**
 * Compile a structured formula slot (aggregation + per-item weights + constant)
 * into a canonical expression string over item aliases a..h, verified by the
 * single shared expression compiler. Small models never need to write raw syntax.
 */
export function compileFormulaSlot(
  input: unknown,
  itemCount: number,
): { formula: string; readout: string } {
  if (!Number.isInteger(itemCount) || itemCount < 1 || itemCount > 8)
    throw Error('物件数量应在 1 到 8 之间')
  const spec = formulaSlotSchema.parse(input)
  if (spec.aggregation !== 'linear' && spec.weights?.length)
    throw Error('只有加权计算需要填写系数，请核对聚合方式')
  if (spec.include && new Set(spec.include).size !== spec.include.length)
    throw Error('公式引用的物件不能重复')
  const constant = spec.constant ?? 0

  const indices =
    spec.include !== undefined
      ? [...new Set(spec.include)]
      : Array.from({ length: itemCount }, (_, i) => i)
  if (!indices.length || indices.some((i) => i < 0 || i >= itemCount))
    throw Error('公式引用的物件索引超出范围')
  const aliases = indices.map(slotName)

  let base: string
  let readout: string

  switch (spec.aggregation) {
    case 'sum':
      base = aliases.join('+')
      readout = constant ? '合计（含常数项）' : '合计'
      break
    case 'avg':
      base = aliases.length === 1 ? aliases[0] : `(${aliases.join('+')})/${aliases.length}`
      readout = '平均值'
      break
    case 'min':
      base = aliases.length === 1 ? aliases[0] : fold(aliases, 'min')
      readout = '最小值'
      break
    case 'max':
      base = aliases.length === 1 ? aliases[0] : fold(aliases, 'max')
      readout = '最大值'
      break
    case 'spread':
      if (aliases.length < 2) throw Error('极差计算至少需要两个物件')
      base = `${fold(aliases, 'max')}-${fold(aliases, 'min')}`
      readout = '极差'
      break
    case 'linear': {
      const weights = spec.weights
      if (!weights || weights.length !== itemCount)
        throw Error(`线性组合需要与物件数量一致的系数数组（应为 ${itemCount} 项）`)
      const terms: string[] = []
      for (const i of indices) {
        const w = weights[i]
        if (w === 0) continue
        const v = slotName(i)
        const abs = Math.abs(w)
        const term = abs === 1 ? v : `${formatCoeff(abs)}*${v}`
        if (!terms.length) terms.push(w < 0 ? `-${term}` : term)
        else terms.push(w < 0 ? `-${term}` : `+${term}`)
      }
      if (!terms.length) throw Error('线性组合至少需要一个非零系数')
      base = terms.join('')
      readout = '加权计算'
      break
    }
  }

  const formula = appendConstant(base, constant)
  const env = Object.fromEntries(Array.from({ length: itemCount }, (_, i) => [slotName(i), {}]))
  const compiled = compileExpression(formula, env)
  if (!compiled.names.length) throw Error('公式必须引用至少一个物件')
  return { formula, readout }
}

/** Extract a FormulaSlot from either nested `formulaSlot` or flat model output fields. */
export function extractFormulaSlot(raw: Record<string, unknown>): FormulaSlot | undefined {
  if (raw.formulaSlot && typeof raw.formulaSlot === 'object') {
    return formulaSlotSchema.parse(raw.formulaSlot)
  }
  if (typeof raw.aggregation === 'string') {
    const candidate: Record<string, unknown> = { aggregation: raw.aggregation }
    if (Array.isArray(raw.weights) && raw.weights.length) candidate.weights = raw.weights
    if (typeof raw.constant === 'number' && raw.constant !== 0) candidate.constant = raw.constant
    if (Array.isArray(raw.include) && raw.include.length) candidate.include = raw.include
    return formulaSlotSchema.parse(candidate)
  }
  return undefined
}
