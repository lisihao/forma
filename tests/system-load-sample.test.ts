import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startSystemLoadSample } from '../tools/system-load-sample.mjs'

const row = (count: number, accumulated: number, load = 1000, isCharging = false) => ({
  SystemLoad: load,
  SystemPowerIn: 1200,
  SystemCurrentIn: 60,
  SystemVoltageIn: 20000,
  SystemLoadAccumulatorCount: count,
  AccumulatedSystemLoad: accumulated,
  IsCharging: isCharging,
})
const run = async (readings: unknown[]) => {
  let clock = 0,
    index = 0
  const sample = startSystemLoadSample({
    now: () => (clock += 1000),
    read: async () => readings[index++],
  })
  return sample.stop()
}

test('calculates a counter-weighted raw mean, keeps only authorised fields and does not claim watts', async () => {
  const first = { ...row(10, 10000), Secret: 'must never be retained' }
  const second = { ...row(14, 18000, 2000), Secret: 'still private' }
  const out = await run([first, second])
  assert.equal(out.validity.valid, true)
  assert.equal(out.validity.counterDelta, 4)
  assert.equal(out.validity.accumulatedDelta, 8000)
  assert.equal(out.average.rawAccumulatorPerCount, 2000)
  assert.equal(out.average.rawCapturedReadings.SystemLoad, 1500)
  assert.equal(out.inputCrossCheck.rawCurrentTimesVoltageDividedByPowerMedian, 1000)
  assert.equal(out.validity.charging, false)
  assert.equal(JSON.stringify(out).includes('Secret'), false)
  assert.equal(JSON.stringify(out).includes('must never be retained'), false)
  assert.equal(Object.hasOwn(out.average, 'watts'), false)
})

test('accepts the decimal strings returned by plutil', async () => {
  const fromPlutil = (input: ReturnType<typeof row>) =>
    Object.fromEntries(Object.entries(input).map(([key, value]) => [key, String(value)]))
  const out = await run([fromPlutil(row(10, 10000)), fromPlutil(row(14, 18000, 2000))])
  assert.equal(out.validity.valid, true)
  assert.equal(out.average.rawAccumulatorPerCount, 2000)
  assert.equal(out.average.rawCapturedReadings.SystemLoad, 1500)
})

test('counter rollback or accumulator rollback invalidates the window', async () => {
  for (const [first, second, reason] of [
    [row(10, 10000), row(9, 11000), 'counter_rollback'],
    [row(10, 10000), row(11, 9999), 'accumulator_rollback'],
    [row(10, 10000), row(10, 10001), 'accumulator_changed_without_count'],
    [row(10, 10000), row(11, 10000), 'accumulator_not_advanced'],
  ] as const) {
    const out = await run([first, second])
    assert.equal(out.validity.valid, false)
    assert.ok(out.validity.reasons.includes(reason))
    assert.equal(out.average.rawAccumulatorPerCount, null)
  }
})

test('repeated snapshots are counted, but cannot prove a time-window average', async () => {
  const same = await run([row(10, 10000), row(10, 10000)])
  assert.equal(same.validity.repeatedCounters, 1)
  assert.equal(same.validity.duplicateAccumulators, 1)
  assert.equal(same.validity.duplicateSamples, 1)
  assert.ok(same.validity.reasons.includes('counter_not_advanced'))
  assert.equal(same.average.rawAccumulatorPerCount, null)
  const changed = await run([row(10, 10000), row(10, 10000, 1200)])
  assert.equal(changed.validity.repeatedCounters, 1)
  assert.equal(changed.validity.duplicateAccumulators, 1)
  assert.equal(changed.validity.duplicateSamples, 0)
})

test('does not report a usable average when an earlier advance is followed by a stale counter', async () => {
  let clock = 0
  const times = [0, 25, 1000, 5200, 5250]
  const readings = [row(10, 10000), row(20, 20000), row(20, 20000)]
  let second!: () => void
  const secondRead = new Promise<void>((resolve) => {
    second = resolve
  })
  let count = 0
  const sample = startSystemLoadSample({
    intervalMs: 50,
    now: () => times[clock++] ?? 5250,
    read: async () => {
      count++
      if (count === 2) second()
      return readings.shift()
    },
  })
  await secondRead
  const out = await sample.stop()
  assert.equal(out.validity.counterDelta, 10)
  assert.equal(out.validity.counterAdvances, 1)
  assert.equal(out.validity.valid, false)
  assert.ok(out.validity.reasons.includes('stale_counter'))
  assert.equal(out.average.rawAccumulatorPerCount, null)
})

test('charging transitions, missing fields, unsafe integers and failed readers cannot produce a valid average', async () => {
  const charging = await run([row(10, 10000, 1000, false), row(11, 11000, 1000, true)])
  assert.equal(charging.validity.charging, null)
  assert.ok(charging.validity.reasons.includes('charging_changed'))
  for (const field of [
    'SystemLoad',
    'SystemPowerIn',
    'SystemCurrentIn',
    'SystemVoltageIn',
    'SystemLoadAccumulatorCount',
    'AccumulatedSystemLoad',
    'IsCharging',
  ]) {
    const missing = { ...row(11, 11000) } as Record<string, unknown>
    delete missing[field]
    const out = await run([row(10, 10000), missing])
    assert.equal(out.validity.valid, false)
    assert.ok(out.validity.missingFields.includes(field))
    assert.equal(out.average.rawAccumulatorPerCount, null)
  }
  for (const bad of [NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '2e3', {}, '-1']) {
    const out = await run([row(10, 10000), { ...row(11, 11000), SystemLoadAccumulatorCount: bad }])
    assert.equal(out.validity.valid, false)
    assert.ok(out.validity.malformedFields.includes('SystemLoadAccumulatorCount'))
  }
  const sample = startSystemLoadSample({
    read: async () => {
      throw Error('secret details')
    },
  })
  const out = await sample.stop()
  assert.equal(out.validity.valid, false)
  assert.equal(out.validity.readFailures, 2)
  assert.equal(out.average.rawAccumulatorPerCount, null)
  assert.equal(out.average.rawCapturedReadings.SystemLoad, null)
  assert.equal(JSON.stringify(out).includes('secret details'), false)
})

test('stopping while a read is active completes one final read, without overlapping or duplicating stop', async () => {
  let finish!: (value: unknown) => void
  let calls = 0,
    active = 0,
    peak = 0
  const sample = startSystemLoadSample({
    read: () => {
      calls++
      active++
      peak = Math.max(peak, active)
      if (calls === 1)
        return new Promise((resolve) => {
          finish = (value) => {
            active--
            resolve(value)
          }
        })
      active--
      return Promise.resolve(row(11, 11000))
    },
  })
  const stopped = sample.stop()
  assert.equal(sample.stop(), stopped)
  finish(row(10, 10000))
  const out = await stopped
  assert.equal(calls, 2)
  assert.equal(peak, 1)
  assert.equal(out.validity.valid, true)
  assert.equal(out.samples.length, 2)
})

test('periodic sampling observes counter changes and stops at the configured bound', async () => {
  let index = 0
  let third!: () => void
  const thirdRead = new Promise<void>((resolve) => {
    third = resolve
  })
  const sample = startSystemLoadSample({
    intervalMs: 50,
    maxSamples: 3,
    read: async () => {
      index++
      if (index === 3) third()
      return row(index, index * 1000)
    },
  })
  await thirdRead
  const out = await sample.stop()
  assert.equal(index, 3)
  assert.equal(out.samples.length, 3)
  assert.equal(out.validity.truncated, true)
  assert.ok(out.validity.reasons.includes('sample_limit_reached'))
  assert.equal(out.average.rawAccumulatorPerCount, null)
})

test('validates inputs and avoids invoking untrusted field getters', async () => {
  assert.throws(() => startSystemLoadSample({ intervalMs: 0 }))
  assert.throws(() => startSystemLoadSample({ maxSamples: 1 }))
  assert.throws(() => startSystemLoadSample({ now: () => NaN }))
  let invoked = false
  const bad = Object.defineProperty(row(10, 10000), 'SystemLoad', {
    enumerable: true,
    get() {
      invoked = true
      return 5
    },
  })
  const out = await run([bad, row(11, 11000)])
  assert.equal(invoked, false)
  assert.equal(out.validity.valid, false)
  assert.ok(out.validity.missingFields.includes('SystemLoad'))
})

test('marks clock rollback even when the first snapshot precedes the start timestamp', async () => {
  const readings = [row(10, 10000), row(11, 11000)]
  const times = [1000, 0, 2000, 2500]
  const sample = startSystemLoadSample({
    read: async () => readings.shift(),
    now: () => times.shift() ?? 2500,
  })
  const out = await sample.stop()
  assert.equal(out.validity.valid, false)
  assert.ok(out.validity.reasons.includes('clock_rollback'))
  assert.equal(out.average.rawAccumulatorPerCount, null)
})
