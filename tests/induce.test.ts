import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileExpression } from '../src/engine/expression'
import { experimentDimension } from '../src/modeling/experiment-plan'
import { induceFormula, type FormulaSearch } from '../src/modeling/induce'

test('finds two inverse-square terms and predicts held-out calibration', () => {
  const symbols = { k: 'lx*m^2/W', a: 'W', b: 'W', d: 'm', e: 'm' }
  const data = [
    [16, 1, 5, 2, 4],
    [30, 4, 11, 3, 8],
    [50, 16, 7, 6, 10],
    [20, 36, 13, 5, 14],
    [70, 25, 19, 7, 16],
    [35, 9, 23, 4, 18],
    [45, 49, 31, 8, 20],
    [67, 64, 37, 9, 22],
  ]
  const sample = ([a, b, k, d, e]: number[]) => ({
    values: { k, a, b, d, e },
    expected: (k * a) / d / d + (k * b) / e / e,
  })
  const result = induceFormula({ symbols, unit: 'lx', samples: data.map(sample) })
  assert.equal(result.status, 'found')
  assert.ok(result.formula)
  const compiled = compileExpression(
    result.formula,
    Object.fromEntries(
      Object.entries(symbols).map(([key, value]) => [key, experimentDimension(value)]),
    ),
  )
  assert.deepEqual(compiled.dimension, { ...experimentDimension('lx') })
  for (const values of [
    [9, 17, 28, 3, 11],
    [33, 51, 23, 7, 13],
  ].map(sample))
    assert.ok(Math.abs(compiled.evaluate(values.values) - values.expected) < 1e-9)
})

test('finds sum of independently changing components for another domain', () => {
  const rows = [
    [3, 5, 2, 7],
    [7, 1, 4, 11],
    [2, 9, 8, 3],
    [5, 4, 7, 8],
    [6, 3, 12, 5],
  ]
  const result = induceFormula({
    symbols: { apples: 'count', oranges: 'count', costA: 'CNY/count', costB: 'CNY/count' },
    unit: 'CNY',
    samples: rows.map(([apples, oranges, costA, costB]) => ({
      values: { apples, oranges, costA, costB },
      expected: apples * costA + oranges * costB,
    })),
  })
  assert.equal(result.status, 'found')
  assert.ok(result.formula)
  const expression = compileExpression(result.formula, {
    apples: { count: 1 },
    oranges: { count: 1 },
    costA: { CNY: 1, count: -1 },
    costB: { CNY: 1, count: -1 },
  })
  assert.equal(expression.evaluate({ apples: 11, oranges: 13, costA: 17, costB: 19 }), 434)
})

test('equal evidence is ambiguous, exhausted grammar is none, and budget is not proof', () => {
  const ambiguous: FormulaSearch = {
    symbols: { x: 'm', y: 'm' },
    unit: 'm',
    samples: [
      { values: { x: 2, y: 2 }, expected: 2 },
      { values: { x: 7, y: 7 }, expected: 7 },
    ],
  }
  assert.equal(induceFormula(ambiguous).status, 'ambiguous')
  assert.equal(induceFormula({ ...ambiguous, maxCandidates: 1 }).status, 'limit')
  assert.equal(induceFormula({ ...ambiguous, maxCandidates: 0 }).status, 'limit')
  const none = induceFormula({
    symbols: { x: 'm' },
    unit: 'm',
    samples: [
      { values: { x: 2 }, expected: 123 },
      { values: { x: 3 }, expected: 456 },
    ],
  })
  assert.equal(none.status, 'none')
  assert.equal(none.formula, undefined)
})

test('deduplicates commuted factors and respects sample-specific zero denominators', () => {
  const input: FormulaSearch = {
    symbols: { a: 'm', b: 's' },
    unit: 'm*s',
    samples: [
      { values: { a: 0, b: 2 }, expected: 0 },
      { values: { a: 2, b: 3 }, expected: 6 },
      { values: { a: 7, b: 5 }, expected: 35 },
    ],
  }
  assert.deepEqual(induceFormula(input), {
    status: 'found',
    formula: 'a*b',
    examined: 2,
    reason: '标定样例下找到唯一最短候选，需独立样例复核',
  })
  assert.equal(
    induceFormula({
      symbols: { a: 'm', b: 's' },
      unit: 'm/s',
      samples: [
        { values: { a: 3, b: 0 }, expected: 0 },
        { values: { a: 6, b: 3 }, expected: 2 },
      ],
    }).status,
    'none',
  )
})

test('finds min and max only when both input units agree and each side matters', () => {
  const rows = [
    [4, 8],
    [12, 2],
    [7, 11],
    [6, 1],
    [2, 13],
    [9, 4],
  ]
  for (const op of ['min', 'max'] as const) {
    const result = induceFormula({
      symbols: { a: 'm', b: 'm' },
      unit: 'm',
      samples: rows.map(([a, b]) => ({ values: { a, b }, expected: Math[op](a, b) })),
    })
    assert.equal(result.status, 'found')
    assert.equal(result.formula, op + '(a,b)')
    const f = compileExpression(result.formula!, { a: { m: 1 }, b: { m: 1 } })
    assert.equal(f.evaluate({ a: 20, b: 5 }), Math[op](20, 5))
  }
})

function cases(symbols: string[], fn: (values: Record<string, number>) => number) {
  let state = 73
  const random = () => ((state = (state * 16807) % 2147483647) % 41) + 1
  return Array.from({ length: 14 }, () => {
    const values = Object.fromEntries(symbols.map((s) => [s, random()]))
    return { values, expected: fn(values) }
  })
}

test('finds three or four low-order terms and predicts independent points', () => {
  const models: { symbols: Record<string, string>; evaluate: (v: Record<string, number>) => number }[] =
    [
      {
        symbols: { a: '1', b: '1', x: 'm', y: 'm', z: 'm' },
        evaluate: (v: Record<string, number>) => v.a * v.x + v.b * v.y + v.z,
      },
      {
        symbols: { a: 'm', b: 'm', k: '1', u: 'm', v: 'm' },
        evaluate: (v: Record<string, number>) => v.a + v.b + v.k * v.u + v.k * v.v,
      },
      {
        symbols: { a: 'm', b: 'm', c: 'm', d: 'm' },
        evaluate: (v: Record<string, number>) => v.a - v.b - v.c + v.d,
      },
      {
        symbols: { a: '1', b: '1', x: 'm', y: 'm', z: 'm' },
        evaluate: (v: Record<string, number>) => -v.a * v.x - v.b * v.y - v.z,
      },
      {
        symbols: { a: 'm', b: 'm', k: '1', u: 'm', v: 'm' },
        evaluate: (v: Record<string, number>) => v.a + v.b + v.k * v.u - v.k * v.v,
      },
    ]
  for (const { symbols, evaluate } of models) {
    const examples = cases(Object.keys(symbols), evaluate)
    const result = induceFormula({ symbols, unit: 'm', samples: examples.slice(0, 10) })
    assert.equal(result.status, 'found')
    assert.ok(result.formula)
    const units = Object.fromEntries(
      Object.entries(symbols).map(([k, v]) => [k, experimentDimension(v)]),
    )
    const f = compileExpression(result.formula, units)
    for (const e of examples.slice(10)) assert.ok(Math.abs(f.evaluate(e.values) - e.expected) < 1e-8)
    assert.ok(result.examined <= 100_000)
  }
})

test('counts indexed sparse search against budget and retains ambiguity', () => {
  const symbols = { a: 'm', b: 'm', k: '1', u: 'm', v: 'm' }
  const samples = cases(Object.keys(symbols), (v) => v.a + v.b + v.k * v.u + v.k * v.v)
  const budget = induceFormula({ symbols, unit: 'm', samples, maxCandidates: 100 })
  assert.equal(budget.status, 'limit')
  assert.equal(budget.examined, 100)
  assert.equal(budget.formula, undefined)
  const sameRows = cases(['a', 'b', 'c'], (v) => v.a + v.b + v.c).map((e) => ({
    values: { ...e.values, d: e.values.c },
    expected: e.expected,
  }))
  const duplicate = induceFormula({
    symbols: { a: 'm', b: 'm', c: 'm', d: 'm' },
    unit: 'm',
    samples: sameRows,
  })
  assert.equal(duplicate.status, 'ambiguous')
  assert.equal(duplicate.formula, undefined)
})

test('deduplicates order of negative sparse terms and rejects mismatched extrema', () => {
  const symbols = { a: 'kg', b: 'kg', c: 'kg' }
  const samples = cases(Object.keys(symbols), (v) => v.a - v.b - v.c)
  const result = induceFormula({ symbols, unit: 'kg', samples })
  assert.equal(result.status, 'found')
  assert.equal(result.formula, 'a-b-c')
  const different = cases(['a', 'b'], (v) => Math.min(v.a, v.b))
  const mixed = induceFormula({ symbols: { a: 'm', b: 's' }, unit: 'm', samples: different })
  assert.notEqual(mixed.status, 'found')
})

test('recovers all 320 nonzero four-variable signed sums with up to four terms', () => {
  const names = ['a', 'b', 'c', 'd']
  const symbols = Object.fromEntries(names.map((name) => [name, 'm']))
  const dimensions = Object.fromEntries(names.map((name) => [name, { m: 1 }]))
  let state = 37
  const next = () => ((state = (state * 48271) % 2147483647) % 113) + 1
  const points = Array.from({ length: 14 }, () =>
    Object.fromEntries(names.map((name) => [name, next()])),
  )
  let checked = 0
  for (let a = -4; a <= 4; a++)
    for (let b = -4; b <= 4; b++)
      for (let c = -4; c <= 4; c++)
        for (let d = -4; d <= 4; d++) {
          const coefficients = [a, b, c, d]
          const length = coefficients.reduce((sum, value) => sum + Math.abs(value), 0)
          if (!length || length > 4) continue
          const oracle = (values: Record<string, number>) =>
            coefficients.reduce(
              (sum, coefficient, index) => sum + coefficient * values[names[index]],
              0,
            )
          const result = induceFormula({
            symbols,
            unit: 'm',
            samples: points.slice(0, 10).map((values) => ({ values, expected: oracle(values) })),
          })
          assert.equal(result.status, 'found', JSON.stringify(coefficients))
          assert.ok(result.formula)
          const expression = compileExpression(result.formula, dimensions)
          for (const values of points.slice(10))
            assert.ok(Math.abs(expression.evaluate(values) - oracle(values)) < 1e-8)
          checked++
        }
  assert.equal(checked, 320)
})

test('discovers a subtraction and gives precedence to a simpler matching expression', () => {
  const symbols = { incoming: 'kg', outgoing: 'kg' }
  const samples = [
    { values: { incoming: 9, outgoing: 2 }, expected: 7 },
    { values: { incoming: 4, outgoing: 7 }, expected: -3 },
    { values: { incoming: 8, outgoing: 5 }, expected: 3 },
  ]
  const input = { symbols, unit: 'kg', samples }
  const result = induceFormula(input)
  assert.equal(result.status, 'found')
  assert.equal(result.formula, 'incoming-outgoing')
  const smaller = induceFormula({
    ...input,
    samples: samples.map((s) => ({ ...s, expected: s.values.incoming })),
  })
  assert.equal(smaller.status, 'found')
  assert.equal(smaller.formula, 'incoming')
})

test('rejects malformed, unsafe, oversized and contradictory calibration', () => {
  const good: FormulaSearch = {
    symbols: { x: 'm' },
    unit: 'm',
    samples: [
      { values: { x: 1 }, expected: 1 },
      { values: { x: 2 }, expected: 2 },
    ],
  }
  for (const bad of [
    { ...good, unit: 'm/(s)' },
    { ...good, maxCandidates: -1 },
    { ...good, maxCandidates: 200001 },
    { ...good, maxCandidates: 0.5 },
    { ...good, maxCandidates: null },
    { ...good, symbols: {} },
    { ...good, symbols: { 'bad-name': 'm' } },
    { ...good, symbols: { constructor: 'm' } },
    { ...good, samples: [] },
    {
      ...good,
      samples: [
        { values: { x: 1 }, expected: 1 },
        { values: { x: 1 }, expected: 2 },
      ],
    },
    {
      ...good,
      samples: [
        { values: { x: 1 }, expected: 1 },
        { values: { x: 2, y: 9 }, expected: 2 },
      ],
    },
    {
      ...good,
      samples: [
        { values: { x: Infinity }, expected: 1 },
        { values: { x: 2 }, expected: 2 },
      ],
    },
    {
      ...good,
      samples: [
        { values: { x: 1 }, expected: NaN },
        { values: { x: 2 }, expected: 2 },
      ],
    },
    {
      ...good,
      samples: [
        { values: { x: 1 }, expected: 1, extra: 2 },
        { values: { x: 2 }, expected: 2 },
      ],
    },
    { ...good, extra: 1 },
  ])
    assert.throws(() => induceFormula(bad as FormulaSearch))
  let called = false
  const symbols = Object.defineProperty({}, 'x', {
    enumerable: true,
    get() {
      called = true
      throw Error('getter')
    },
  })
  assert.throws(() => induceFormula({ ...good, symbols }), /普通数据/)
  assert.equal(called, false)
})
