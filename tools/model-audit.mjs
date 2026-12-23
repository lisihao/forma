/** Exhaustive integer light grid and seeded fractional/boundary probes.
 * Independent exact vertex comparison for p,q in multiples of 1/1024 lx. */
import assert from 'node:assert/strict'
import { admit, ModelFault } from '../dist/models.mjs'
import { tasks } from '../dist/lab-tasks.mjs'
const model = admit(tasks.gallery.problem, tasks.gallery.card)
const scale = 1024,
  common = 330000
const lines = [
  [1, 0],
  [1, 0],
  [0, 1],
  [0, 1],
  [400, 100],
  [100, 300],
]
const intersections = []
for (const [i, [a, b]] of lines.entries())
  for (let j = i + 1; j < lines.length; j++) {
    const [c, d] = lines[j],
      det = a * d - b * c
    if (!det) continue
    assert.equal(common % Math.abs(det), 0)
    intersections.push([i, j, a, b, c, d, common / det])
  }
const denominator = common * scale
function reference(p, q) {
  const r = [0, scale, 0, scale, p * scale, q * scale]
  let minimum = Infinity
  for (const [i, j, a, b, c, d, k] of intersections) {
    const x = (r[i] * d - r[j] * b) * k,
      y = (a * r[j] - c * r[i]) * k
    if (
      x < 0 ||
      y < 0 ||
      x > denominator ||
      y > denominator ||
      400 * x + 100 * y < r[4] * common ||
      100 * x + 300 * y < r[5] * common
    )
      continue
    minimum = Math.min(minimum, 12 * x + 8 * y)
  }
  return minimum / denominator
}
let seed = 230413,
  cases = 0,
  infeasible = 0,
  maxError = 0,
  domainRefusals = 0
function random(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return Math.floor((seed / 4294967296) * n)
}
function test(p, q) {
  cases++
  const power = reference(p, q)
  let result
  try {
    result = model.run({ p, q })
  } catch (e) {
    if (e instanceof ModelFault && e.code === 'domain' && (p > 850 || q > 850)) {
      domainRefusals++
      return
    }
    throw e
  }
  if (power === Infinity) {
    assert.equal(result.kind, 'infeasible')
    infeasible++
    return
  }
  assert.equal(result.kind, 'verified')
  const { x, y } = result.output
  const error = Math.abs(12 * x + 8 * y - power)
  assert.ok(error < 1e-8 && 400 * x + 100 * y + 1e-7 >= p && 100 * x + 300 * y + 1e-7 >= q)
  maxError = Math.max(maxError, error)
}
const start = performance.now()
for (let p = 0; p <= 500; p++) for (let q = 0; q <= 400; q++) test(p, q)
for (let i = 0; i < 10000; i++) test(random(500 * scale + 1) / scale, random(400 * scale + 1) / scale)
for (const p of [
  0,
  1 / scale,
  99,
  100,
  100 + 1 / scale,
  399,
  400,
  400 + 1 / scale,
  500 - 1 / scale,
  500,
  500 + 1 / scale,
  501,
])
  for (const q of [
    0,
    1 / scale,
    100,
    300 - 1 / scale,
    300,
    300 + 1 / scale,
    400 - 1 / scale,
    400,
    400 + 1 / scale,
    401,
  ])
    test(p, q)
for (let p = 0; p <= 500; p++) test(p, 401)
for (let q = 0; q <= 400; q++) test(501, q)
test(501, 401)
test(999, 999)
assert.equal(cases, 211925)
assert.equal(domainRefusals, 1)
assert.equal(model.uses, 211924)
console.log(
  JSON.stringify({
    cases,
    infeasible,
    maxErrorWatts: maxError,
    domainRefusals,
    checked: model.uses,
    elapsedMs: performance.now() - start,
  }),
)
