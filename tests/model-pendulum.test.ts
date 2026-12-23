import test from 'node:test'
import assert from 'node:assert/strict'
import { compileExpression } from '../src/engine/expression.ts'
import {
  pendulumInputs,
  pendulumPose,
  pendulumProgram,
  verifyPendulum,
} from '../src/modeling/pendulum.ts'

const valid = compileExpression(pendulumProgram.valid)
const lengthExpr = compileExpression(pendulumProgram.outputs.length)
const lengthFor = (input: { bpm: number; a: number }) => lengthExpr.evaluate(input)

test('eighth-order program agrees with independent quadrature across the stated grid', () => {
  let maxError = 0
  for (const bpm of [90, 120, 150, 200]) {
    for (let degree = 1; degree <= 60; degree++) {
      const input = pendulumInputs(bpm, degree)
      assert.equal(valid.evaluate(input), 1)
      const length = lengthFor(input)
      assert.ok(length > 0)
      const result = verifyPendulum(input, length)
      maxError = Math.max(maxError, result.errorBpm)
      assert.ok(result.ok, JSON.stringify({ bpm, degree, result }))
    }
  }
  assert.ok(maxError > 0 && maxError < 0.001, String(maxError))
})

test('rejects the small-angle approximation at 60 degrees', () => {
  const input = pendulumInputs(120, 60)
  const smallAngleLength = (3600 * 9.81) / (Math.PI ** 2 * input.bpm ** 2)
  const result = verifyPendulum(input, smallAngleLength)
  assert.equal(result.ok, false)
  assert.ok(result.errorBpm > 5)
})

test('domain and invalid numerical values are rejected', () => {
  for (const [bpm, degrees] of [
    [59.9, 30],
    [200.1, 30],
    [120, 0.99],
    [120, 60.01],
    [NaN, 10],
    [120, Infinity],
  ]) {
    assert.throws(() => pendulumInputs(bpm, degrees), RangeError)
  }
  for (const input of [
    { bpm: 59, a: 0.5 },
    { bpm: 201, a: 0.5 },
    { bpm: 120, a: 0 },
    { bpm: 120, a: Math.PI / 2 },
  ]) {
    assert.equal(valid.evaluate(input), 0)
    assert.equal(verifyPendulum(input, 1).ok, false)
    assert.throws(() => pendulumPose(input, 1, 0), RangeError)
  }
  const input = pendulumInputs(60, 1)
  assert.equal(valid.evaluate(input), 1)
  assert.equal(valid.evaluate(pendulumInputs(200, 60)), 1)
  for (const length of [0, -1, Infinity, NaN]) {
    assert.equal(verifyPendulum(input, length).ok, false)
    assert.throws(() => pendulumPose(input, length, 0), RangeError)
  }
  assert.throws(() => pendulumPose(input, 1, Infinity), RangeError)
})

test('pose follows nonlinear equation and its independently verified period', () => {
  for (const degree of [1, 30, 60]) {
    const input = pendulumInputs(120, degree)
    const length = lengthFor(input)
    const period = 120 / verifyPendulum(input, length).actualBpm
    const pose = (t: number) => pendulumPose(input, length, t)
    assert.ok(Math.abs(pose(0) - input.a) < 1e-12)
    assert.ok(Math.abs(pose(period / 4)) < 1e-9)
    assert.ok(Math.abs(pose(period / 2) + input.a) < 1e-9)
    assert.ok(Math.abs(pose(period) - input.a) < 1e-9)
    assert.ok(Math.abs(pose(-period / 7) - pose(period / 7)) < 1e-9)
    assert.ok(Math.abs(pose(period * 10000 + period / 7) - pose(period / 7)) < 1e-9)
    const t = period * 0.13
    const dt = 0.0001
    const acceleration = (pose(t + dt) - 2 * pose(t) + pose(t - dt)) / (dt * dt)
    assert.ok(Math.abs(acceleration + (9.81 / length) * Math.sin(pose(t))) < 1e-5)
  }
})
