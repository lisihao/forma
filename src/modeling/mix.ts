/** Two-input covering problem. Floating point comparisons use a relative 1e-10
 * feasibility tolerance and 1e-9 objective tolerance. Nonzero data must be in
 * [1e-6, 1e6]; near-parallel nonidentical output rows are rejected. Results
 * are numerical certificates, not exact-arithmetic proofs. Invalid data throws. */
export type Pair = [number, number]
export type Mix = { matrix: [Pair, Pair]; cost: Pair; demand: Pair; steps: number }
export type MixResult =
  | {
      kind: 'optimal'
      controls: Pair
      achieved: Pair
      cost: number
      lowerBound: number
      method: 'vertices' | 'grid'
      examined: number
    }
  | { kind: 'infeasible'; capacity: Pair; shortfall: Pair }

const REL = 1e-10
const objectiveTolerance = (v: number) => 1e-9 * Math.max(Math.abs(v), 1e-12)
const rowTolerance = (a: number, b: number) => REL * Math.max(Math.abs(a), Math.abs(b), 1e-12)
const dot = (a: Pair, b: Pair) => a[0] * b[0] + a[1] * b[1]

function validate(s: Mix): void {
  if (
    !s ||
    !Array.isArray(s.matrix) ||
    s.matrix.length !== 2 ||
    !Array.isArray(s.cost) ||
    s.cost.length !== 2 ||
    !Array.isArray(s.demand) ||
    s.demand.length !== 2 ||
    !s.matrix.every((row) => Array.isArray(row) && row.length === 2)
  )
    throw new RangeError('mix requires a 2x2 matrix and two-element cost and demand')
  if (!Number.isInteger(s.steps) || s.steps < 0 || s.steps > 256)
    throw new RangeError('steps must be an integer from 0 to 256')
  const values = [...s.matrix[0], ...s.matrix[1], ...s.demand, ...s.cost]
  if (
    values.some(
      (v) => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e6 || (v > 0 && v < 1e-6),
    ) ||
    s.cost.some((v) => v <= 0)
  )
    throw new RangeError(
      'values must be finite, nonnegative, and zero or in [1e-6, 1e6]; costs must be positive',
    )
  const [a, b] = s.matrix
  const p = a[0] * b[1],
    q = a[1] * b[0],
    det = p - q
  if (det !== 0 && Math.abs(det) <= 1e-10 * Math.max(p, q))
    throw new RangeError('ill-conditioned, nearly parallel matrix rows')
}
function capacity(s: Mix): Pair {
  return [s.matrix[0][0] + s.matrix[0][1], s.matrix[1][0] + s.matrix[1][1]]
}
function infeasible(s: Mix): Extract<MixResult, { kind: 'infeasible' }> | null {
  const cap = capacity(s)
  const shortfall: Pair = [Math.max(0, s.demand[0] - cap[0]), Math.max(0, s.demand[1] - cap[1])]
  return shortfall.some((v) => v > 0) ? { kind: 'infeasible', capacity: cap, shortfall } : null
}
function feasible(s: Mix, p: Pair): boolean {
  return s.matrix.every((row, i) => {
    const actual = dot(row, p)
    return actual + rowTolerance(actual, s.demand[i]) >= s.demand[i]
  })
}

export function solveMix(s: Mix): MixResult {
  validate(s)
  const impossible = infeasible(s)
  if (impossible) return impossible
  let best: Pair | undefined
  let bestCost = Infinity
  let examined = 0
  function consider(x: number, y: number): void {
    examined++
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < -REL ||
      x > 1 + REL ||
      y < -REL ||
      y > 1 + REL
    )
      return
    const p: Pair = [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))]
    if (!feasible(s, p)) return
    const value = dot(s.cost, p)
    if (value < bestCost) {
      best = p
      bestCost = value
    }
  }
  if (s.steps) {
    for (let x = 0; x <= s.steps; x++)
      for (let y = 0; y <= s.steps; y++) consider(x / s.steps, y / s.steps)
  } else {
    const lines: [number, number, number][] = [
      [1, 0, 0],
      [1, 0, 1],
      [0, 1, 0],
      [0, 1, 1],
      ...s.matrix.map((row, i): [number, number, number] => [row[0], row[1], s.demand[i]]),
    ]
    for (let i = 0; i < lines.length; i++)
      for (let j = i + 1; j < lines.length; j++) {
        const [a, b, c] = lines[i],
          [d, e, f] = lines[j],
          det = a * e - b * d
        if (det !== 0) consider((c * e - b * f) / det, (a * f - c * d) / det)
      }
  }
  if (!best) throw new RangeError('numerically unable to locate feasible optimum')
  const p: Pair = best
  const certificate = checkMix(s, p)
  if (!certificate.ok || certificate.lowerBound === undefined)
    throw new RangeError('numerically unable to certify optimum')
  return {
    kind: 'optimal',
    controls: p,
    achieved: [dot(s.matrix[0], p), dot(s.matrix[1], p)],
    cost: bestCost,
    lowerBound: certificate.lowerBound,
    method: s.steps ? 'grid' : 'vertices',
    examined,
  }
}

/** Independently checks optimality: reduced one-dimensional grid search, or
 * a two-variable Lagrange dual certificate for the continuous problem. */
export function checkMix(
  s: Mix,
  candidate: Pair | null,
): { ok: boolean; reason: string; lowerBound?: number } {
  validate(s)
  const impossible = infeasible(s)
  if (candidate === null)
    return impossible
      ? { ok: true, reason: 'capacity proves infeasibility' }
      : { ok: false, reason: 'full capacity is feasible' }
  if (
    !Array.isArray(candidate) ||
    candidate.length !== 2 ||
    candidate.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1)
  )
    return { ok: false, reason: 'controls must be finite and within [0, 1]' }
  if (impossible || !feasible(s, candidate))
    return { ok: false, reason: 'candidate does not meet demand' }
  const value = dot(s.cost, candidate)
  let bound = 0
  if (s.steps) {
    if (candidate.some((v) => Math.abs(v * s.steps - Math.round(v * s.steps)) > 1e-9))
      return { ok: false, reason: 'candidate is not on the grid' }
    let best = Infinity
    for (let i = 0; i <= s.steps; i++) {
      const x = i / s.steps
      // Find the first feasible y by monotone binary search, independently of
      // the solver's full enumeration.
      let lo = 0,
        hi = s.steps + 1
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2)
        if (mid <= s.steps && feasible(s, [x, mid / s.steps])) hi = mid
        else lo = mid + 1
      }
      if (lo <= s.steps) best = Math.min(best, s.cost[0] * x + (s.cost[1] * lo) / s.steps)
    }
    bound = best
  } else {
    // max d.lambda - sum(max(0, A^T.lambda - c)); enumerate the
    // intersections of the dual's two kink lines and the coordinate axes.
    const lines: [number, number, number][] = [
      [1, 0, 0],
      [0, 1, 0],
      [s.matrix[0][0], s.matrix[1][0], s.cost[0]],
      [s.matrix[0][1], s.matrix[1][1], s.cost[1]],
    ]
    for (let i = 0; i < lines.length; i++)
      for (let j = i + 1; j < lines.length; j++) {
        const [a, b, c] = lines[i],
          [d, e, f] = lines[j],
          det = a * e - b * d
        if (det === 0) continue
        const x = (c * e - b * f) / det,
          y = (a * f - c * d) / det
        if (x < 0 || y < 0 || !Number.isFinite(x) || !Number.isFinite(y)) continue
        const dual =
          s.demand[0] * x +
          s.demand[1] * y -
          Math.max(0, s.matrix[0][0] * x + s.matrix[1][0] * y - s.cost[0]) -
          Math.max(0, s.matrix[0][1] * x + s.matrix[1][1] * y - s.cost[1])
        bound = Math.max(bound, dual)
      }
  }
  const lowerBound = Math.max(0, bound - objectiveTolerance(bound))
  const ok =
    Number.isFinite(bound) && Math.abs(value - bound) <= objectiveTolerance(Math.max(value, bound))
  return {
    ok,
    reason: ok
      ? 'candidate is optimal within numerical tolerance'
      : 'candidate lacks an optimality certificate',
    lowerBound,
  }
}
