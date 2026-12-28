import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { FERRY_ROUNDS, FERRY_ROUND_MS, ferryReduce, initialFerry } from '../src/habitat/ferry-logic'

test('a complete real sequence wins only at the end of the eight timed rounds', () => {
  let s = ferryReduce(initialFerry(), { type: 'start', at: 100 })
  for (let i = 0; i < FERRY_ROUNDS.length; i++) {
    s = ferryReduce(s, { type: 'catch', at: 100 + i * FERRY_ROUND_MS + 100, lane: FERRY_ROUNDS[i] })
    assert.equal(s.score, i + 1)
    assert.equal(s.phase, 'playing')
  }
  s = ferryReduce(s, { type: 'tick', at: 100 + FERRY_ROUNDS.length * FERRY_ROUND_MS })
  assert.equal(s.phase, 'won')
  assert.equal(s.score, 8)
  assert.deepEqual(ferryReduce(s, { type: 'tick', at: 999999 }), s)
  assert.deepEqual(ferryReduce(s, { type: 'catch', at: 999999, lane: 0 }), s)
})
test('one attempt per round, stale callbacks and skipped rounds do not award stars', () => {
  let s = ferryReduce(initialFerry(), { type: 'start', at: 100 })
  s = ferryReduce(s, { type: 'catch', at: 200, lane: 0 })
  s = ferryReduce(s, { type: 'catch', at: 300, lane: 1 })
  assert.equal(s.score, 0)
  s = ferryReduce(s, { type: 'tick', at: 6100 })
  assert.equal(s.round, 3)
  const stale = ferryReduce(s, { type: 'catch', at: 2200, lane: 0 })
  assert.deepEqual(stale, s)
  s = ferryReduce(s, { type: 'tick', at: 16100 })
  assert.equal(s.phase, 'lost')
  s = ferryReduce(s, { type: 'start', at: 20000 })
  assert.equal(s.phase, 'playing')
  assert.equal(s.score, 0)
})
test('exit is absorbing and cannot restart', () => {
  const exited = ferryReduce(initialFerry(), { type: 'exit' })
  assert.deepEqual(ferryReduce(exited, { type: 'start', at: 10 }), exited)
})

test('invalid clocks and invalid lanes are inert, including at future round boundaries', () => {
  const ready = initialFerry()
  for (const at of [NaN, Infinity, -1])
    assert.deepEqual(ferryReduce(ready, { type: 'start', at }), ready)
  let s = ferryReduce(ready, { type: 'start', at: 100 })
  s = ferryReduce(s, { type: 'tick', at: 500 })
  for (const at of [NaN, Infinity, 499, -1]) assert.deepEqual(ferryReduce(s, { type: 'tick', at }), s)
  for (const lane of [-1, 3, NaN, 1.5])
    assert.deepEqual(ferryReduce(s, { type: 'catch', at: 10000, lane }), s)
})
