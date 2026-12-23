import { ModelFault, type AcceptedModel } from './contract'
import { checkMix, solveMix, type Mix, type Pair } from './mix'
import { predict, type ResponseMap } from './observe'

export type Demand = { targets: Pair; reserve: Pair; steps: number }
export type Cover = Demand & { fit: ResponseMap; cost: Pair }
/** A host explicitly binds one verified inverse program to a calibration.
 * It has no authority on another transfer matrix, price, or actuator grid. */
export type Inverse = {
  matrix: [Pair, Pair]
  cost: Pair
  evaluate: (demand: Pair) => Pair | null
}
export function bindInverse(model: AcceptedModel, matrix: [Pair, Pair], cost: Pair): Inverse {
  return {
    matrix: structuredClone(matrix),
    cost: [...cost],
    evaluate: ([p, q]) => {
      const { output } = model.run({ p, q })
      return output ? [output.x, output.y] : null
    },
  }
}
type Method = 'program' | 'vertices' | 'grid'
type Proof = { method: Method; examined: number; elapsedMs: number }
export type CoverResult = Proof &
  (
    | {
        kind: 'optimal'
        controls: Pair
        achieved: Pair
        margin: Pair
        cost: number
        lowerBound: number
      }
    | { kind: 'infeasible'; capacity: Pair; shortfall: Pair }
  )
const same = (a: Pair, b: Pair) => a[0] === b[0] && a[1] === b[1]
function problem(c: Cover): Mix {
  for (const pair of [c.targets, c.reserve, c.fit.base]) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      ![pair[0], pair[1]].every((x) => Number.isFinite(x) && x >= 0 && x <= 1e6)
    )
      throw new ModelFault('domain', 'cover', '基线、目标或余量超出范围')
  }
  const demand = c.targets.map((v, i) => Math.max(0, v + c.reserve[i] - c.fit.base[i])) as Pair
  return { matrix: c.fit.matrix, demand, cost: c.cost, steps: c.steps }
}
/** Check the actual actuator pair; optional extra observation can veto even
 * a correct optimum when the mathematical model is wrong. */
export function certify(c: Cover, controls: Pair | null, measure?: (controls: Pair) => Pair) {
  const cert = checkMix(problem(c), controls)
  if (!cert.ok) throw new ModelFault('counterexample', 'cover', cert.reason)
  if (measure && controls) {
    const observed = measure([...controls])
    const expected = predict(c.fit, controls)
    if (
      !Array.isArray(observed) ||
      observed.length !== 2 ||
      expected.some(
        (v, i) =>
          !Number.isFinite(observed[i]) ||
          Math.abs(observed[i] - v) > 1e-6 ||
          observed[i] + 1e-7 < c.targets[i] + c.reserve[i],
      )
    )
      throw new ModelFault('counterexample', 'observation', '实际读数与预测不符，暂停采用此关系')
  }
  return cert
}
export function solveCover(
  c: Cover,
  inverse?: Inverse,
  measure?: (controls: Pair) => Pair,
): CoverResult {
  const start = performance.now()
  const s = problem(c)
  let controls: Pair | null, method: Method, examined: number
  if (
    inverse &&
    s.steps === 0 &&
    same(inverse.cost, s.cost) &&
    s.matrix.every((row, i) => same(row, inverse.matrix[i]))
  ) {
    method = 'program'
    controls = inverse.evaluate([...s.demand])
    examined = 1
  } else {
    const result = solveMix(s)
    controls = result.kind === 'optimal' ? result.controls : null
    method = s.steps ? 'grid' : 'vertices'
    examined = result.kind === 'optimal' ? result.examined : 1
  }
  const cert = certify(c, controls, measure)
  const proof = { method, examined, elapsedMs: performance.now() - start }
  if (!controls) {
    const capacity = predict(c.fit, [1, 1])
    const shortfall = capacity.map((v, i) => Math.max(0, c.targets[i] + c.reserve[i] - v)) as Pair
    return { ...proof, kind: 'infeasible', capacity, shortfall }
  }
  const achieved = predict(c.fit, controls)
  const margin = achieved.map((v, i) => v - c.targets[i] - c.reserve[i]) as Pair
  return {
    ...proof,
    kind: 'optimal',
    controls,
    cost: controls[0] * c.cost[0] + controls[1] * c.cost[1],
    achieved,
    margin,
    lowerBound: cert.lowerBound!,
  }
}
