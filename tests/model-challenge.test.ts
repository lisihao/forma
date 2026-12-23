import { test } from 'node:test'
import assert from 'node:assert/strict'
import { admit, ModelFault } from '../src/modeling'
import { exam, unseen } from '../examples/trail/problem'
import first from '../examples/trail/first.json'
import repaired from '../examples/trail/repaired.json'
import verified from '../examples/trail/verified.json'
import { trailProblem } from '../examples/trail/check'

test('a frozen interface can evaluate a new relationship with an independent lap counter', () => {
  for (const card of [first, repaired]) {
    const m = admit(exam, card)
    let blocked = 0
    for (const input of unseen) if (!m.run(input).output) blocked++
    assert.equal(m.audit.witnesses, 8)
    assert.equal(m.uses, 170)
    assert.equal(blocked, 26)
  }
})
test('the first attempt fails an extra decimal boundary, the corrected program passes it', () => {
  const m1 = admit(exam, first),
    m2 = admit(exam, repaired)
  for (const daylight of [0.3, 0.6, 1.5]) {
    const input = { lapMeters: 100, pace: 3, daylight, carried: 2200, reserve: 200, consumption: 145 }
    assert.throws(
      () => m1.run(input),
      (e) => e instanceof ModelFault && e.code === 'counterexample',
    )
    assert.equal(m2.run(input).output?.laps, daylight / 0.3)
  }
  const sharedBias = {
    lapMeters: 100,
    pace: 3,
    daylight: 65.1,
    carried: 3000,
    reserve: 0,
    consumption: 50,
  }
  assert.equal(m2.run(sharedBias).output?.laps, 216)
  assert.throws(
    () => admit(trailProblem, repaired),
    (e) => e instanceof ModelFault && e.code === 'counterexample',
  )
  const final = admit(trailProblem, verified)
  assert.equal(final.run(sharedBias).output?.laps, 217)
  for (const input of unseen) final.run(input)
  for (let n = 0; n <= 400; n++) {
    const input = {
      lapMeters: 100,
      pace: 3,
      daylight: (n * 3) / 10,
      carried: 3000,
      reserve: 0,
      consumption: 50,
    }
    assert.equal(final.run(input).output?.laps, n)
  }
  assert.throws(
    () => final.run({ ...sharedBias, daylight: 65.09999999999998 }),
    (e) => e instanceof ModelFault && e.code === 'counterexample',
  )
})
