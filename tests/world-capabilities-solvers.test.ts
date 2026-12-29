import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import {
  schedulerBinary,
  schedulerDigest,
  shelfBinary,
  shelfDigest,
} from '../plugins/compute-wasm-local/solvers'

type Solver = { run: (p: number, n: number, o: number) => number; memory: WebAssembly.Memory }
async function solver(bytes: Uint8Array): Promise<Solver> {
  const module = await WebAssembly.compile(bytes as Uint8Array<ArrayBuffer>)
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  const instance = await WebAssembly.instantiate(module)
  return instance.exports as unknown as Solver
}
function run(instance: Solver, input: number[]) {
  new Int32Array(instance.memory.buffer, 4096, input.length).set(input)
  const length = instance.run(4096, input.length, 8192)
  return length <= 0
    ? { status: length }
    : {
        status: length,
        output: [...new Int32Array(instance.memory.buffer, 8192, length)],
      }
}

type Job = { earliest: number; duration: number; slots: number; weight: number }
// Enumerate every possible start vector and then check capacity, independently
// from the module's depth-first pruning and incremental capacity ledger.
function referenceSchedule(jobs: Job[], horizon: number, capacity: number): number | undefined {
  const starts = new Array<number>(jobs.length).fill(0)
  let best = Infinity
  const enumerate = (index: number) => {
    if (index === jobs.length) {
      for (let t = 0; t < horizon; t++) {
        let load = 0
        for (let j = 0; j < jobs.length; j++)
          if (starts[j] <= t && t < starts[j] + jobs[j].duration) load += jobs[j].slots
        if (load > capacity) return
      }
      const score = jobs.reduce((sum, job, j) => sum + (starts[j] - job.earliest) * job.weight, 0)
      best = Math.min(best, score)
      return
    }
    const job = jobs[index]
    for (let t = job.earliest; t + job.duration <= horizon; t++) {
      starts[index] = t
      enumerate(index + 1)
    }
  }
  enumerate(0)
  return Number.isFinite(best) ? best : undefined
}

function checkSchedule(
  output: number[],
  jobs: Job[],
  horizon: number,
  capacity: number,
  expected: number,
) {
  assert.equal(output.length, 2 + 3 * jobs.length)
  assert.equal(output[0], 1)
  assert.equal(output[1], expected)
  const starts: number[] = []
  for (let j = 0; j < jobs.length; j++) {
    const [start, duration, slots] = output.slice(2 + 3 * j, 5 + 3 * j)
    assert.ok(start >= jobs[j].earliest && start + duration <= horizon)
    assert.equal(duration, jobs[j].duration)
    assert.equal(slots, jobs[j].slots)
    starts.push(start)
  }
  assert.equal(
    jobs.reduce((sum, job, j) => sum + (starts[j] - job.earliest) * job.weight, 0),
    expected,
  )
  for (let t = 0; t < horizon; t++)
    assert.ok(
      jobs.reduce(
        (sum, job, j) => sum + (starts[j] <= t && t < starts[j] + job.duration ? job.slots : 0),
        0,
      ) <= capacity,
    )
}

const sample = [4, 8, 8, 0, 3, 4, 2, 0, 2, 4, 5, 1, 3, 2, 4, 2, 2, 4, 1]
test('scheduler sample costs and negative statuses are distinct', async () => {
  const instance = await solver(schedulerBinary)
  assert.equal(run(instance, sample).output?.[1], 5)
  assert.equal(run(instance, sample.with(2, 6)).output?.[1], 7)
  assert.equal(run(instance, sample.with(2, 1)).status, 0)
  assert.equal(run(instance, []).status, -2)
  assert.equal(run(instance, [1, 8, 8, 0]).status, -2)
  assert.equal(run(instance, [1, 8, 8, 0, 1, 1, 0]).status, -1)
  assert.equal(run(instance, [...sample, 0]).status, -1)
})

test('256 scheduler vectors match independent exhaustive reference and validate every returned interval', async (t) => {
  const instance = await solver(schedulerBinary)
  let seed = 41017
  const random = (limit: number) => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) % limit
  }
  let feasible = 0,
    infeasible = 0
  const distinct = new Set<string>()
  while (distinct.size < 256) {
    const horizon = 3 + random(5),
      count = 1 + random(5),
      capacity = 1 + random(8)
    const jobs: Job[] = []
    for (let j = 0; j < count; j++) {
      const earliest = random(horizon),
        duration = 1 + random(horizon - earliest)
      jobs.push({ earliest, duration, slots: 1 + random(8), weight: 1 + random(9) })
    }
    const input = [
      count,
      horizon,
      capacity,
      ...jobs.flatMap(({ earliest, duration, slots, weight }) => [earliest, duration, slots, weight]),
    ]
    const fingerprint = JSON.stringify(input)
    if (distinct.has(fingerprint)) continue
    distinct.add(fingerprint)
    const vector = distinct.size
    const expected = referenceSchedule(jobs, horizon, capacity)
    const result = run(instance, input)
    if (expected === undefined) {
      infeasible++
      assert.equal(result.status, 0, 'vector ' + vector)
    } else {
      feasible++
      assert.equal(result.status, 2 + 3 * count, 'vector ' + vector)
      checkSchedule(result.output!, jobs, horizon, capacity, expected)
    }
  }
  assert.ok(feasible > 0 && infeasible > 0)
  assert.equal(distinct.size, 256)
  t.diagnostic('seed 41017: ' + feasible + ' feasible, ' + infeasible + ' infeasible')
})

function referenceShelf(width: number, mask: number, rows: [number, number][]) {
  let best = Infinity
  const enumerate = (positions: number[], begin: number) => {
    if (positions.length === rows.length) {
      best = Math.min(
        best,
        rows.reduce(
          (sum, [preferred, weight], i) => sum + Math.abs(preferred - positions[i]) * weight,
          0,
        ),
      )
      return
    }
    for (let slot = begin; slot < width; slot++)
      if (!(mask & (1 << slot))) enumerate([...positions, slot], slot + 1)
  }
  enumerate([], 0)
  return Number.isFinite(best) ? best : undefined
}

test('shelf placement matches an independent enumeration including blocked and infeasible layouts', async () => {
  const instance = await solver(shelfBinary)
  const sampleRows: [number, number][] = [
    [1, 2],
    [2, 5],
    [3, 1],
    [6, 4],
  ]
  for (const [mask, expected] of [
    [68, 10],
    [10, 3],
    [7, 16],
  ]) {
    const input = [4, 9, mask, ...sampleRows.flat()]
    assert.equal(run(instance, input).output?.[1], expected)
  }
  for (let width = 1; width <= 7; width++)
    for (let mask = 0; mask < 1 << width; mask++)
      for (let count = 1; count <= Math.min(width + 1, 4); count++) {
        const rows: [number, number][] = Array.from({ length: count }, (_, i) => [
          (i * 3 + mask) % width,
          i + 1,
        ])
        const result = run(instance, [count, width, mask, ...rows.flat()])
        const expected = referenceShelf(width, mask, rows)
        if (expected === undefined) assert.equal(result.status, 0)
        else {
          assert.equal(result.status, 2 + count * 3)
          const output = result.output!
          assert.equal(output[0], 1)
          assert.equal(output[1], expected)
          let previous = -1,
            total = 0
          for (let i = 0; i < count; i++) {
            const [slot, duration, weight] = output.slice(2 + i * 3, 5 + i * 3)
            assert.ok(slot > previous && slot < width && !(mask & (1 << slot)))
            assert.equal(duration, 1)
            assert.equal(weight, rows[i][1])
            total += Math.abs(rows[i][0] - slot) * weight
            previous = slot
          }
          assert.equal(total, expected)
        }
      }
  assert.equal(run(instance, [1, 2, 4, 0, 1]).status, -1)
  assert.equal(run(instance, [1, 2, 0, 0]).status, -2)
})

test('embedded binaries match the checked-in one-page modules and SHA-256', () => {
  for (const [name, binary, digest] of [
    ['scheduler', schedulerBinary, schedulerDigest],
    ['shelf-fit', shelfBinary, shelfDigest],
  ] as const) {
    assert.deepEqual(
      binary,
      new Uint8Array(
        readFileSync(
          new URL('../plugins/compute-wasm-local/solvers/' + name + '.wasm', import.meta.url),
        ),
      ),
    )
    assert.equal(createHash('sha256').update(binary).digest('hex'), digest)
  }
  execFileSync(process.execPath, ['plugins/compute-wasm-local/solvers/build.mjs'])
})
