import test from 'node:test'
import assert from 'node:assert/strict'
import { checkMix, solveMix, type Mix } from '../src/modeling/mix.ts'

const original: Mix = {
  matrix: [
    [400, 100],
    [100, 300],
  ],
  cost: [12, 8],
  demand: [280, 240],
  steps: 0,
}
const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`)

test('A4 continuous and 5-unit reserve on the 100-step grid', () => {
  const a = solveMix(original)
  assert.equal(a.kind, 'optimal')
  near(a.controls[0], 6 / 11)
  near(a.controls[1], 34 / 55)
  near(a.cost, 632 / 55)
  assert.equal(a.method, 'vertices')
  assert.ok(checkMix(original, a.controls).ok)
  const reserve: Mix = { ...original, demand: [285, 245], steps: 100 }
  const b = solveMix(reserve)
  assert.equal(b.kind, 'optimal')
  near(b.controls[0], 0.56)
  near(b.controls[1], 0.63)
  near(b.cost, 11.76)
  assert.equal(b.method, 'grid')
  assert.ok(checkMix(reserve, b.controls).ok)
  assert.equal(checkMix(original, [1, 1]).ok, false)
  assert.equal(checkMix(reserve, [0.561, 0.63]).ok, false)
})

test('zero, parallel, single-variable, capacity, and boundary cases', () => {
  const cases: Mix[] = [
    {
      matrix: [
        [0, 0],
        [0, 0],
      ],
      cost: [1, 2],
      demand: [0, 0],
      steps: 0,
    },
    {
      matrix: [
        [1, 1],
        [2, 2],
      ],
      cost: [1, 2],
      demand: [1, 2],
      steps: 0,
    },
    {
      matrix: [
        [0, 2],
        [0, 1],
      ],
      cost: [1, 2],
      demand: [2, 1],
      steps: 0,
    },
    {
      matrix: [
        [1, 0],
        [0, 1],
      ],
      cost: [1, 1],
      demand: [1, 1],
      steps: 256,
    },
    {
      matrix: [
        [0, 0],
        [0, 1],
      ],
      cost: [1, 1],
      demand: [1, 0],
      steps: 0,
    },
  ]
  for (const s of cases) {
    const result = solveMix(s)
    assert.ok(checkMix(s, result.kind === 'optimal' ? result.controls : null).ok)
    assert.equal(checkMix(s, result.kind === 'optimal' ? null : [1, 1]).ok, false)
  }
})

test('invalid or ill-conditioned input fails closed', () => {
  for (const s of [
    { ...original, steps: 257 },
    { ...original, steps: 1.1 },
    { ...original, cost: [0, 1] },
    { ...original, demand: [-1, 1] },
    { ...original, demand: [NaN, 1] },
    { ...original, cost: [Infinity, 1] },
    { ...original, demand: [1e-7, 1] },
    {
      ...original,
      matrix: [
        [1, 1],
        [1, 1 + 1e-12],
      ],
    },
  ]) {
    assert.throws(() => solveMix(s as Mix), RangeError)
    assert.throws(() => checkMix(s as Mix, null), RangeError)
  }
  assert.equal(checkMix(original, [NaN, 0]).ok, false)
})

test('seeded independent checks for continuous and grid problems', () => {
  let state = 123456789
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
  for (let n = 0; n < 500; n++) {
    const s: Mix = {
      matrix: [
        [Math.floor(rand() * 12), Math.floor(rand() * 12)],
        [Math.floor(rand() * 12), Math.floor(rand() * 12)],
      ],
      cost: [1 + Math.floor(rand() * 10), 1 + Math.floor(rand() * 10)],
      demand: [Math.floor(rand() * 17), Math.floor(rand() * 17)],
      steps: n % 2 ? 1 + Math.floor(rand() * 25) : 0,
    }
    const result = solveMix(s)
    assert.ok(
      checkMix(s, result.kind === 'optimal' ? result.controls : null).ok,
      JSON.stringify({ s, result }),
    )
    if (result.kind === 'optimal') {
      assert.ok(result.lowerBound <= result.cost + 1e-8)
      assert.equal(checkMix(s, null).ok, false)
    }
  }
})
