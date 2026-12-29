import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { runWasm } from '../plugins/compute-wasm-local/worker'
import plugin from '../plugins/compute-wasm-local'
import { PluginRuntime } from '../src/plugins/runtime'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { openHabitat } from '../src/composer/habitat-session'
import { runHomeAction } from '../src/habitat/home-runtime'
import world from '../examples/habitat/co-built-home.world.json'
import { publicHub } from '../tools/world-compiler'
import type { ComputeRequest } from '../src/world-capabilities/contract'

// An independent third algorithm. Its Wasm doubles the first input and requests
// a summary. The fixture is assembled from Wasm opcodes, not a JS substitute.
const leb = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...leb(n >>> 7)])
const section = (id: number, payload: number[]) => [id, ...leb(payload.length), ...payload]
const string = (value: string) => [value.length, ...Array.from(value, (c) => c.charCodeAt(0))]
function fixture(body: number[], memory = [1, 1, 1, 1], imports?: number[], table?: number[]) {
  const fn = [0, ...body, 0x0b]
  return Uint8Array.from([
    0,
    97,
    115,
    109,
    1,
    0,
    0,
    0,
    ...section(1, [1, 0x60, 3, 0x7f, 0x7f, 0x7f, 1, 0x7f]),
    ...(imports ? section(2, imports) : []),
    ...section(3, [1, 0]),
    ...(table ? section(4, table) : []),
    ...section(5, memory),
    ...section(7, [2, ...string('memory'), 2, 0, ...string('run'), 0, imports ? 1 : 0]),
    ...section(10, [1, ...leb(fn.length), ...fn]),
  ])
}
// Freeze the public host before introducing the out-of-catalog fixture.
const runtime = new PluginRuntime()
assert.equal(runtime.install(plugin), true)
const port = Object.freeze(runtime.compute)
const double = fixture([
  0x20, 2, 0x41, 1, 0x36, 2, 0, 0x20, 2, 0x20, 0, 0x28, 2, 0, 0x41, 2, 0x6c, 0x36, 2, 4, 0x41, 2,
])
const loop = fixture([0x03, 0x40, 0x0c, 0, 0x0b, 0x41, 0])
const digest = (binary: Uint8Array) => createHash('sha256').update(binary).digest('hex')
const request = (
  binary: Uint8Array = double,
  overrides: Partial<ComputeRequest> = {},
): ComputeRequest => ({
  binary,
  digest: digest(binary),
  input: [21],
  budget: { maxMemoryBytes: 65536, timeoutMs: 1500, maxOutputBytes: 1024 },
  allowedEffects: ['show-summary'],
  ...overrides,
})

test('loads an independent Wasm algorithm and validates its result and effect', async () => {
  assert.deepEqual(await port.run('wasm-local', request()), {
    status: 'ok',
    data: { type: 'i32-vector', values: [42] },
    effects: [{ type: 'show-summary' }],
  })
  await assert.rejects(runWasm(request(double, { allowedEffects: [] })), /effect is not allowed/)
})

test('preserves all input and algorithm refusal states', async () => {
  assert.deepEqual(await runWasm(request(double, { input: null })), { status: 'missing_data' })
  assert.deepEqual(await runWasm(request(double, { input: [] })), { status: 'missing_data' })
  assert.deepEqual(await runWasm(request(double, { input: [1.5] })), { status: 'invalid_input' })
  for (const [code, status] of [
    [0, 'infeasible'],
    [-1, 'invalid_input'],
    [-2, 'missing_data'],
  ] as const) {
    const binary = fixture([0x41, code & 127])
    assert.deepEqual(await runWasm(request(binary)), { status })
  }
})

test('rejects digest mismatch, unrestricted memory, imports and forbidden effects', async () => {
  await assert.rejects(runWasm(request(double, { digest: '0'.repeat(64) })), /digest mismatch/)
  const unlimited = fixture([0x41, 0], [1, 0, 1])
  await assert.rejects(runWasm(request(unlimited)), /one-page maximum/)
  const shared = fixture([0x41, 0], [1, 3, 1, 1])
  await assert.rejects(runWasm(request(shared)), /one-page maximum/)
  const oversizedTable = fixture([0x41, 0], [1, 1, 1, 1], undefined, [1, 0x70, 0, 127])
  await assert.rejects(runWasm(request(oversizedTable)), /tables are not allowed/)
  const imported = fixture([0x41, 0], [1, 1, 1, 1], [1, ...string('x'), ...string('f'), 0, 0])
  await assert.rejects(runWasm(request(imported)), /imports are not allowed/)
  const unknownEffect = fixture([0x20, 2, 0x41, 2, 0x36, 2, 0, 0x41, 1])
  await assert.rejects(runWasm(request(unknownEffect)), /Unknown Wasm effect/)
  const tooMuch = fixture([0x41, 2])
  await assert.rejects(
    runWasm(
      request(tooMuch, { budget: { maxMemoryBytes: 65536, timeoutMs: 1500, maxOutputBytes: 4 } }),
    ),
    /output length/,
  )
})

test('real infinite Wasm is terminated without blocking the host, then a new invocation succeeds', async () => {
  const { session } = openHabitat((await assembleAssets(parseWorldIR(world), publicHub)).spec)
  let ticked = false
  const clock = setTimeout(() => {
    const result = runHomeAction(session, { target: 'desk_book', action: 'open_book' })
    ticked = result.status === 'ok' && result.entity.state.open === true
  }, 15)
  const start = performance.now()
  const result = await port.run(
    'wasm-local',
    request(loop, { budget: { maxMemoryBytes: 65536, timeoutMs: 350, maxOutputBytes: 1024 } }),
  )
  clearTimeout(clock)
  assert.deepEqual(result, { status: 'timeout' })
  assert.equal(ticked, true)
  assert.ok(performance.now() - start < 5000)
  assert.equal((await runWasm(request())).status, 'ok')
})

test('cancellation terminates an in-flight worker and rejects its late result', async () => {
  const controller = new AbortController()
  const pending = runWasm(request(loop), controller.signal)
  setTimeout(() => controller.abort(Error('cancelled test')), 100)
  await assert.rejects(pending, /cancelled test/)
  assert.equal((await runWasm(request())).status, 'ok')
})

test('host validates budgets before starting a worker', async () => {
  await assert.rejects(
    runWasm(request(double, { budget: { maxMemoryBytes: 131072, timeoutMs: 10, maxOutputBytes: 4 } })),
    /budget/,
  )
  await assert.rejects(
    runWasm(request(double, { budget: { maxMemoryBytes: 65536, timeoutMs: 0, maxOutputBytes: 4 } })),
    /budget/,
  )
})

test('uses a request snapshot and rejects sparse integer arrays', async () => {
  const binary = double.slice()
  const input = [21]
  const allowedEffects: 'show-summary'[] = ['show-summary']
  const budget = { maxMemoryBytes: 65536, timeoutMs: 1500, maxOutputBytes: 1024 }
  const pending = runWasm(request(binary, { input, allowedEffects, budget }))
  binary.fill(0)
  input[0] = 77
  allowedEffects.length = 0
  budget.maxOutputBytes = 4
  const result = await pending
  assert.equal(result.status, 'ok')
  if (result.status === 'ok') assert.deepEqual(result.data.values, [42])
  const sparse = Array<number>(1)
  assert.deepEqual(await runWasm(request(double, { input: sparse })), { status: 'invalid_input' })
})

test('the public compute port owns registrations and rolls back after a failed S0 install', async () => {
  const registry = new PluginRuntime()
  const adapter = { id: 'local-test', title: 'Test adapter', run: runWasm }
  assert.equal(
    registry.install({
      ...plugin,
      id: 'registration-failure',
      register(host) {
        assert.ok(host.compute)
        host.compute.register(adapter)
        throw Error('stop after registration')
      },
    }),
    false,
  )
  assert.equal(registry.compute.get(adapter.id), undefined)
  assert.equal(
    registry.install({
      ...plugin,
      id: 'independent-compute',
      register(host) {
        assert.ok(host.compute)
        host.compute.register(adapter)
      },
    }),
    true,
  )
  assert.equal((await registry.compute.run(adapter.id, request())).status, 'ok')
  registry.dispose()
  assert.deepEqual(registry.compute.list(), [])
})
