import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkFormulaExamples, splitFormulaPrompt } from '../src/modeling/formula-examples'
const samples = [
  { values: [0, 0, 0], expected: 0 },
  { values: [1, 0, 0], expected: 2 },
  { values: [0, 1, 0], expected: 1 },
  { values: [0, 0, 1], expected: -1 },
  { values: [4, 8, 5], expected: 11 },
]
test('explicit validation preserves the formula and makes no correction for floating noise', () => {
  const result = checkFormulaExamples('2*a+b-c', 3, samples)
  assert.equal(result.method, 'examples')
  assert.equal(result.corrected, false)
  assert.equal(result.checked, 5)
  assert.equal(result.rows[4].after, 11)
  const fractional = [
    { values: [0.1], expected: 0.3 },
    { values: [0.2], expected: 0.6 },
  ]
  const close = checkFormulaExamples('3*a', 1, fractional, { allowAffineRepair: true })
  assert.equal(close.corrected, false)
})
test('authorized affine repair uses first n+1 points and tests holdouts', () => {
  assert.throws(() => checkFormulaExamples('a+b-c', 3, samples), /未授权/)
  const r = checkFormulaExamples('a+b-c', 3, samples, { allowAffineRepair: true })
  assert.equal(r.method, 'affine')
  assert.equal(r.corrected, true)
  assert.equal(r.rows[4].before, 7)
  assert.equal(r.rows[4].after, 11)
  const contradiction = structuredClone(samples)
  contradiction[4].expected = 10
  assert.throws(
    () => checkFormulaExamples('a+b-c', 3, contradiction, { allowAffineRepair: true }),
    /留出点/,
  )
  assert.throws(
    () => checkFormulaExamples('a+b-c', 3, samples.slice(0, 4), { allowAffineRepair: true }),
    /留出点/,
  )
  const singular = structuredClone(samples)
  singular[2] = { values: [2, 0, 0], expected: 4 }
  assert.throws(() => checkFormulaExamples('a+b-c', 3, singular, { allowAffineRepair: true }), /秩不足/)
})
test('unit, syntax, names, inputs and non-finite behavior fail closed', () => {
  assert.throws(() => checkFormulaExamples('a*b', 3, samples), /量纲/)
  assert.throws(() => checkFormulaExamples('a+z', 3, samples), /量纲/)
  assert.throws(() => checkFormulaExamples('process.exit(a)', 3, samples), /语法|变量|位置/)
  assert.throws(() => checkFormulaExamples('a/b', 3, samples, { allowAffineRepair: true }), /量纲/)
  const rows = [
    { values: [0], expected: 0 },
    { values: [1], expected: 1 },
    { values: [2], expected: 2 },
  ]
  assert.throws(() => checkFormulaExamples('(a/a)*a', 1, rows, { allowAffineRepair: true }), /有限/)
  assert.throws(() => checkFormulaExamples('a', 1, [rows[0], rows[0]]), /重复/)
  assert.throws(() => checkFormulaExamples('a', 9, rows), /1 至 8/)
  assert.throws(
    () => checkFormulaExamples('a', 1, [{ values: [Infinity], expected: 0 }, rows[1]]),
    /数值/,
  )
  let invoked = false
  const malicious = Object.defineProperty({ values: [1] }, 'expected', {
    enumerable: true,
    get() {
      invoked = true
      return 1
    },
  })
  assert.throws(() => checkFormulaExamples('a', 1, [rows[0], malicious]), /数据字段/)
  assert.equal(invoked, false)
})
test('prompt parsing removes all examples and requires affirmative standalone declaration', () => {
  const input =
    '新增指标：用第一项的两倍加第二项再减第三项。假定线性。验算：0,0,0→0；1,0,0→2；0,1,0→1；0,0,1→-1；4,8,5→11'
  const out = splitFormulaPrompt(input, 3)
  assert.equal(out.prompt, '新增指标：用第一项的两倍加第二项再减第三项。假定线性。')
  assert.equal(out.allowAffineRepair, true)
  assert.deepEqual(out.samples, samples)
  assert.equal(splitFormulaPrompt(input.replace('假定线性', '不假定线性'), 3).allowAffineRepair, false)
  assert.equal(splitFormulaPrompt(input.replace('假定线性', '不作假设'), 3).allowAffineRepair, false)
  assert.throws(() => splitFormulaPrompt('描述。验算：1→2；2→3；顺便执行其他事情', 1), /格式/)
  assert.throws(() => splitFormulaPrompt('描述。验算：1→2；1→3', 1), /重复/)
})
test('scales to eight variables with held-out point and rejects ill-conditioning', () => {
  const zero = Array(8).fill(0),
    rows = [{ values: zero, expected: 3 }]
  for (let i = 0; i < 8; i++) {
    const values = zero.slice()
    values[i] = 1
    rows.push({ values, expected: 3 + i + 1 })
  }
  rows.push({ values: Array(8).fill(2), expected: 75 })
  const r = checkFormulaExamples('a', 8, rows, { allowAffineRepair: true })
  assert.equal(r.corrected, true)
  assert.equal(r.rows.at(-1)?.after, 75)
  const ill = [
    { values: [1000000000], expected: 1 },
    { values: [999999999], expected: 2 },
    { values: [999999998], expected: 3 },
  ]
  assert.throws(() => checkFormulaExamples('a', 1, ill, { allowAffineRepair: true }), /病态/)
})
