import { compileExpression } from '../engine/expression'
import { ModelFault, type Values } from './contract'

/** Compare competing, untrusted scalar predictions at a finite list of
 * host-approved probes. The returned point is a request, not a measurement
 * or permission to run an experiment. All outputs share one unit. */
export function chooseProbe(
  candidates: readonly { name: string; formula: string }[],
  permitted: readonly Values[],
  measurementError: number,
) {
  if (
    !Array.isArray(candidates) ||
    candidates.length < 2 ||
    candidates.length > 12 ||
    !Array.isArray(permitted) ||
    permitted.length > 256 ||
    !Number.isFinite(measurementError) ||
    measurementError < 0
  )
    throw new ModelFault('domain', 'probe', '需要 2 到 12 个假设、有限误差和不超过 256 个允许的观测点')
  const ids = new Set<string>()
  const programs = candidates.map((c) => {
    if (!c || typeof c.name !== 'string' || !c.name.trim() || c.name.length > 64 || ids.has(c.name))
      throw new ModelFault('contract', 'probe', '假设需要不重复的名称')
    ids.add(c.name)
    return compileExpression(c.formula)
  })
  type Point = { at: Values; predictions: number[]; separated: number; gap: number }
  let best: Point | undefined
  for (const at of permitted) {
    if (
      !at ||
      typeof at !== 'object' ||
      Array.isArray(at) ||
      Object.keys(at).length > 12 ||
      !Object.values(at).every(Number.isFinite)
    )
      throw new ModelFault('domain', 'probe', '观测点需要有限数值')
    const predictions = programs.map((p) => p.evaluate(at))
    let separated = 0,
      gap = Infinity
    for (let i = 0; i < predictions.length; i++)
      for (let j = i + 1; j < predictions.length; j++) {
        const diff = Math.abs(predictions[i] - predictions[j]) - 2 * measurementError
        if (!Number.isFinite(diff)) throw new ModelFault('domain', 'probe', '观测间距超出数值范围')
        if (diff > 0) {
          separated++
          gap = Math.min(gap, diff)
        }
      }
    if (!separated) continue
    if (!best || separated > best.separated || (separated === best.separated && gap > best.gap))
      best = { at: { ...at }, predictions, separated, gap }
  }
  return best ? { kind: 'request' as const, ...best } : { kind: 'indistinguishable' as const }
}
