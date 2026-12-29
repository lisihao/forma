import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { compileCapability } from '../tools/capability-dev/compiler'
import { runWasm } from '../plugins/compute-wasm-local/worker'

const c = (value: number) => ({ kind: 'const', value })
const g = (name: string) => ({ kind: 'get', name })
const binary = (op: string, left: unknown, right: unknown) => ({ kind: 'binary', op, left, right })
const source = JSON.stringify({
  locals: ['value'],
  body: [
    {
      kind: 'if',
      condition: binary('lt_s', g('inLen'), c(2)),
      yes: [{ kind: 'return', value: c(0) }],
      no: [],
    },
    {
      kind: 'set',
      name: 'value',
      value: binary(
        'add',
        { kind: 'load', address: g('inPtr') },
        { kind: 'load', address: binary('add', g('inPtr'), c(4)) },
      ),
    },
    { kind: 'store', address: g('outPtr'), value: c(0) },
    { kind: 'store', address: binary('add', g('outPtr'), c(4)), value: g('value') },
    { kind: 'return', value: c(2) },
  ],
})
const budget = { maxMemoryBytes: 65536, timeoutMs: 1000, maxOutputBytes: 1024 }
const request = (bytes: Uint8Array, input: number[]) => ({
  binary: bytes,
  digest: createHash('sha256').update(bytes).digest('hex'),
  input,
  budget,
  allowedEffects: [] as 'show-summary'[],
})

test('structured source compiles to ABI-1 and Worker recomputes with new inputs', async () => {
  const bytes = compileCapability(source)
  const module = new WebAssembly.Module(bytes as Uint8Array<ArrayBuffer>)
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  assert.deepEqual(WebAssembly.Module.exports(module), [
    { name: 'memory', kind: 'memory' },
    { name: 'run', kind: 'function' },
  ])
  const instance = new WebAssembly.Instance(module)
  const memory = instance.exports.memory as WebAssembly.Memory
  assert.equal(memory.buffer.byteLength, 65536)
  assert.throws(() => memory.grow(1), RangeError)
  assert.deepEqual(await runWasm(request(bytes, [2, 3])), {
    status: 'ok',
    data: { type: 'i32-vector', values: [5] },
    effects: [],
  })
  assert.deepEqual(await runWasm(request(bytes, [3, 4])), {
    status: 'ok',
    data: { type: 'i32-vector', values: [7] },
    effects: [],
  })
  assert.deepEqual(await runWasm(request(bytes, [9])), { status: 'infeasible' })
})

test('Worker terminates a compiled infinite loop within its budget', async () => {
  const bytes = compileCapability(
    JSON.stringify({
      locals: [],
      body: [
        { kind: 'while', condition: c(1), body: [] },
        { kind: 'return', value: c(0) },
      ],
    }),
  )
  assert.deepEqual(await runWasm({ ...request(bytes, [1]), budget: { ...budget, timeoutMs: 100 } }), {
    status: 'timeout',
  })
})

test('compiler rejects malformed or unbounded source without echoing input', () => {
  const invalid = [
    '{invalid secret',
    JSON.stringify({ locals: [], body: [], secret: 'private' }),
    JSON.stringify({ locals: ['inPtr'], body: [] }),
    JSON.stringify({ locals: [], body: [{ kind: 'call', name: 'run', args: [] }] }),
    JSON.stringify({ locals: [], body: [{ kind: 'return', value: { kind: 'get', name: 'unknown' } }] }),
    JSON.stringify({ locals: [], body: [{ kind: 'return', value: c(2147483648) }] }),
    JSON.stringify({ locals: [], body: [{ kind: 'return', value: c(0), extra: true }] }),
    JSON.stringify({ locals: [], body: [] }),
    ' '.repeat(49153),
  ]
  for (const value of invalid)
    assert.throws(() => compileCapability(value), { message: 'Invalid capability source' })
  let nested: unknown = c(1)
  for (let i = 0; i < 40; i++) nested = { kind: 'load', address: nested }
  assert.throws(
    () => compileCapability(JSON.stringify({ locals: [], body: [{ kind: 'return', value: nested }] })),
    { message: 'Invalid capability source' },
  )
})
