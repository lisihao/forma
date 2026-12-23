import type { Pair } from './mix'
import { ModelFault } from './contract'

/** Finite falsification tests for a two-input additive response. Passing them
 * only supports this hypothesis at these points. Always check the proposed
 * control pair against a separate reading before committing. */
export type Reading = { at: Pair; value: Pair; revision: number; source: string }
export type ResponseMap = { base: Pair; matrix: [Pair, Pair] }
type Diagnostics = { samples: number; revision: number; maxError: number }
export type Calibration =
  | { kind: 'missing'; next: Pair; purpose: string; samples: number; revision: number }
  | (Diagnostics & { kind: 'rejected'; at: Pair; expected: Pair; observed: Pair; reason: string })
  | (Diagnostics & { kind: 'supported'; fit: ResponseMap })
const probes: [Pair, string][] = [
  [[0, 0], '测背景值'],
  [[1, 0], '单独测第一路'],
  [[0, 1], '单独测第二路'],
  [[0.5, 0], '区分第一路的线性与平方响应'],
  [[0, 0.5], '区分第二路的线性与平方响应'],
  [[1, 1], '检查满档叠加'],
  [[1, 0.5], '检查混合输入的交互影响'],
  [[0.5, 1], '检查反向交互影响'],
]
const key = (p: Pair) => p.join(',')
const pair = (p: unknown, max: number): p is Pair =>
  Array.isArray(p) &&
  p.length === 2 &&
  [p[0], p[1]].every((x) => Number.isFinite(x) && x >= 0 && x <= max)
export function predict(fit: ResponseMap, controls: Pair): Pair {
  const [x, y] = controls
  return fit.matrix.map(([a, b], i) => fit.base[i] + a * x + b * y) as Pair
}
export function calibrate(
  revision: number,
  readings: readonly Reading[],
  tolerance = 1e-6,
): Calibration {
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Array.isArray(readings as unknown) ||
    readings.length > 64 ||
    !Number.isFinite(tolerance) ||
    tolerance < 0 ||
    tolerance > 1e6
  )
    throw new ModelFault('domain', 'measure', '观测版本、数量或容差无效')
  const points = new Map<string, Pair>()
  for (const r of readings) {
    if (
      !r ||
      !pair(r.at, 1) ||
      !pair(r.value, 1e6) ||
      typeof r.source !== 'string' ||
      !r.source.trim() ||
      r.source.length > 120
    )
      throw new ModelFault('domain', 'measure', '测量值或来源无效')
    if (r.revision !== revision) throw new ModelFault('stale', 'measure', '测量版本与现场不一致')
    if (points.has(key(r.at))) throw new ModelFault('contract', 'measure', '同一测点有多个读数')
    points.set(key(r.at), [...r.value])
  }
  const samples = points.size
  const missing = (at: Pair, purpose: string): Calibration => ({
    kind: 'missing',
    next: [...at],
    purpose,
    samples,
    revision,
  })
  for (const [at, purpose] of probes.slice(0, 3)) if (!points.has(key(at))) return missing(at, purpose)
  const base = points.get('0,0')!,
    x = points.get('1,0')!,
    y = points.get('0,1')!
  const matrix: [Pair, Pair] = [
    [x[0] - base[0], y[0] - base[0]],
    [x[1] - base[1], y[1] - base[1]],
  ]
  if (matrix.flat().some((v) => v < 0))
    throw new ModelFault('domain', 'measure', '增量为负，当前求解器不支持')
  const fit = { base, matrix }
  let maxError = 0
  for (const { at, value } of readings) {
    const expected = predict(fit, at)
    maxError = Math.max(maxError, Math.abs(expected[0] - value[0]), Math.abs(expected[1] - value[1]))
    if (maxError > tolerance)
      return {
        kind: 'rejected',
        at: [...at],
        expected,
        observed: [...value],
        revision,
        maxError,
        samples,
        reason: at[0] && at[1] ? '混合输入推翻了独立叠加假设' : '中间档读数推翻了线性假设',
      }
  }
  for (const [at, purpose] of probes) if (!points.has(key(at))) return missing(at, purpose)
  return { kind: 'supported', fit, maxError, samples, revision }
}
export function observe(
  revision: number,
  source: string,
  measure: (at: Pair) => Pair,
  tolerance = 1e-6,
  // A discriminating probe may supplement but cannot remove the host tests.
  nextProbe?: (endpoints: readonly Reading[]) => Pair | undefined,
) {
  const readings: Reading[] = []
  let result = calibrate(revision, readings, tolerance)
  while (result.kind === 'missing') {
    const request = readings.length === 3 ? nextProbe?.(structuredClone(readings)) : undefined
    if (request !== undefined && !pair(request, 1))
      throw new ModelFault('domain', 'probe', '补测请求超出允许的输入范围')
    const next = request && !readings.some((r) => key(r.at) === key(request)) ? request : result.next
    const observed = measure([...next])
    if (!pair(observed, 1e6)) throw new ModelFault('domain', 'measure', '观测必须返回两个有限的读数')
    readings.push({ at: [...next], value: [...observed], source, revision })
    result = calibrate(revision, readings, tolerance)
  }
  return { readings, result }
}
