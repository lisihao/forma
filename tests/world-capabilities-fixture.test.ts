import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runWasm } from '../plugins/compute-wasm-local/worker'

// Deterministic ABI-1 encoder. No prebuilt binary or compiler is needed.
const u32 = (value: number): number[] => {
  const bytes: number[] = []
  do {
    const part = value & 127
    value >>>= 7
    bytes.push(part | (value ? 128 : 0))
  } while (value)
  return bytes
}
const section = (id: number, data: number[]) => [id, ...u32(data.length), ...data]
const name = (value: string) => [...u32(value.length), ...new TextEncoder().encode(value)]

export function thirdWasmBytes(): Uint8Array {
  const body = [
    0, // no local variables
    0x20,
    0,
    0x28,
    2,
    0,
    0x41,
    0,
    0x48, // input[0] < 0
    0x04,
    0x40,
    0x41,
    0x7f,
    0x0f,
    0x0b, // return invalid_input
    0x20,
    2,
    0x41,
    1,
    0x36,
    2,
    0, // output[0] = show-summary
    0x20,
    2,
    0x20,
    0,
    0x28,
    2,
    0,
    0x41,
    2,
    0x6c,
    0x36,
    2,
    4, // cost = input[0] * 2
    0x41,
    2,
    0x0b, // two output i32s
  ]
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
    ...section(3, [1, 0]),
    ...section(5, [1, 1, 1, 1]),
    ...section(7, [2, ...name('memory'), 2, 0, ...name('run'), 0, 0]),
    ...section(10, [1, ...u32(body.length), ...body]),
  ])
}

export function buildThirdPackage() {
  const binary = thirdWasmBytes()
  const digest = createHash('sha256').update(binary).digest('hex')
  const id = 'cup-double-wasm'
  const version = '1.0.0'
  return {
    format: 'forma.capability-package/1' as const,
    definition: {
      id,
      version,
      digest,
      title: { zh: '杯量加倍', en: 'Double cup quantity' },
      summary: '根据本地输入计算杯量的两倍。',
      verbs: ['加倍', 'double quantity'],
      runtime: 'wasm-local' as const,
      applicability: { entityKinds: ['cup'], entityIds: ['desk_cup'] },
      io: {
        inputFormat: 'i32[quantity]',
        outputFormat: 'i32[cost]',
        metricLabel: { zh: '杯量', en: 'Quantity' },
        outputRule: { kind: 'cost-scalars' as const, minLength: 1, maxLength: 1 },
      },
      triggers: ['manual' as const],
      allowedEffects: ['show-summary' as const],
      budget: { maxMemoryBytes: 65536 as const, timeoutMs: 1500, maxOutputBytes: 8 },
      samples: [{ key: 'three', label: '三个', values: [3] }],
      requires: 'A cup and one nonnegative integer',
    },
    artifact: { encoding: 'wasm-base64' as const, wasmBase64: Buffer.from(binary).toString('base64') },
    verification: {
      format: 'forma.capability-verification/1' as const,
      capabilityId: id,
      version,
      digest,
      hostVersion: 'forma.habitat/1 + compute/1' as const,
      testVersion: 'world-capabilities/2' as const,
      cases: [
        {
          name: 'positive',
          input: [3],
          expectedStatus: 'ok' as const,
          expectedCost: 6,
          actualStatus: 'ok',
          actualCost: 6,
          passed: true,
        },
        {
          name: 'negative',
          input: [-1],
          expectedStatus: 'invalid_input' as const,
          actualStatus: 'invalid_input',
          passed: true,
        },
      ],
      counterexample: 'A negative quantity is invalid',
      measuredLimits: {
        wasmBytes: binary.length,
        memoryBytes: 65536 as const,
        maxElapsedMs: 0,
        sampleOutputBytes: 8,
      },
      provenance: {
        source: 'local_rule' as const,
        attempts: { initial: 1, repairs: 0, maxRepairs: 0 },
        usage: { calls: 0, inputTokens: 0, outputTokens: 0, unknownUsageCalls: 0 },
        timingsMs: { total: 0, model: 0, build: 0, verify: 0 },
        estimatedCostUsd: 0,
      },
      verifiedAt: '2026-12-29T00:00:00.000Z',
      passed: true,
    },
  }
}

// Importing the fixture from the browser harness must not register a test.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  test('independent fixture encodes a bounded program and rejects its counterexample', async () => {
    const pkg = buildThirdPackage()
    const binary = thirdWasmBytes()
    const module = await WebAssembly.compile(binary as BufferSource)
    assert.deepEqual(WebAssembly.Module.imports(module), [])
    assert.deepEqual(
      WebAssembly.Module.exports(module).map((e) => [e.name, e.kind]),
      [
        ['memory', 'memory'],
        ['run', 'function'],
      ],
    )
    const instance = await WebAssembly.instantiate(module)
    const memory = instance.exports.memory as WebAssembly.Memory
    assert.equal(memory.buffer.byteLength, 65536)
    assert.throws(() => memory.grow(1), RangeError)
    const request = {
      binary,
      digest: pkg.definition.digest,
      budget: pkg.definition.budget,
      allowedEffects: pkg.definition.allowedEffects,
    }
    assert.deepEqual(await runWasm({ ...request, input: [3] }), {
      status: 'ok',
      data: { type: 'i32-vector', values: [6] },
      effects: [{ type: 'show-summary' }],
    })
    assert.deepEqual(await runWasm({ ...request, input: [-1] }), { status: 'invalid_input' })
    assert.deepEqual(await runWasm({ ...request, input: [7] }), {
      status: 'ok',
      data: { type: 'i32-vector', values: [14] },
      effects: [{ type: 'show-summary' }],
    })
  })
}
