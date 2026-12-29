import { runWasm } from '../../plugins/compute-wasm-local/worker'
import {
  capabilityDefinitionSchema,
  capabilityPackageSchema,
  decodeArtifact,
  testCaseSchema,
  type CapabilityDefinition,
  type TestCase,
  type VerificationReceipt,
} from './contract'

// Check the encoded signature without instantiating the module on the host.
// Executing a start section on the host would defeat the Worker boundary.
function checkAbi(bytes: Uint8Array): void {
  try {
    const owned = Uint8Array.from(bytes)
    if (bytes.length < 8 || bytes.length > 49152 || !WebAssembly.validate(owned)) throw Error()
    const module = new WebAssembly.Module(owned)
    if (WebAssembly.Module.imports(module).length) throw Error()
    const exports = WebAssembly.Module.exports(module)
    if (
      exports.length !== 2 ||
      !exports.some((item) => item.name === 'memory' && item.kind === 'memory') ||
      !exports.some((item) => item.name === 'run' && item.kind === 'function')
    )
      throw Error()
    let pos = 8
    const uint = (end: number): number => {
      let n = 0
      for (let i = 0; i < 5; i++) {
        if (pos >= end) throw Error()
        const b = bytes[pos++]
        if (i === 4 && b & 0xf0) throw Error()
        n += (b & 127) * 2 ** (7 * i)
        if (!(b & 128)) return n
      }
      throw Error()
    }
    const byte = (end: number) => {
      if (pos >= end) throw Error()
      return bytes[pos++]
    }
    let signatures: number[][] = []
    let functions: number[] = []
    let runIndex = -1
    let validMemory = false
    while (pos < bytes.length) {
      const section = byte(bytes.length)
      const size = uint(bytes.length)
      const end = pos + size
      if (end > bytes.length) throw Error()
      if (section === 1) {
        const count = uint(end)
        if (count > bytes.length) throw Error()
        signatures = Array.from({ length: count }, () => {
          if (byte(end) !== 0x60) throw Error()
          const paramCount = uint(end)
          if (paramCount > end - pos) throw Error()
          const params = Array.from({ length: paramCount }, () => byte(end))
          const resultCount = uint(end)
          if (resultCount > end - pos) throw Error()
          return [...params, 0, ...Array.from({ length: resultCount }, () => byte(end))]
        })
        if (pos !== end) throw Error()
      } else if (section === 3) {
        const count = uint(end)
        if (count > bytes.length) throw Error()
        functions = Array.from({ length: count }, () => uint(end))
        if (pos !== end) throw Error()
      } else if (section === 4) {
        if (uint(end) !== 0 || pos !== end) throw Error()
      } else if (section === 5) {
        validMemory = uint(end) === 1 && uint(end) === 1 && uint(end) === 1 && uint(end) === 1
        if (!validMemory || pos !== end) throw Error()
      } else if (section === 7) {
        const count = uint(end)
        if (count > bytes.length) throw Error()
        for (let i = 0; i < count; i++) {
          const length = uint(end)
          if (length > end - pos) throw Error()
          const name = new TextDecoder('utf-8', { fatal: true }).decode(
            bytes.subarray(pos, pos + length),
          )
          pos += length
          const kind = byte(end)
          const index = uint(end)
          if (name === 'run' && kind === 0) runIndex = index
          if (name === 'memory' && (kind !== 2 || index !== 0)) throw Error()
        }
        if (pos !== end) throw Error()
      }
      pos = end
    }
    const signature = signatures[functions[runIndex]]
    if (!validMemory || !signature || signature.join(',') !== '127,127,127,0,127') throw Error()
  } catch {
    throw Error('Invalid Wasm ABI or resource limits')
  }
}

async function checkDigest(bytes: Uint8Array, expected: string): Promise<void> {
  const owned = Uint8Array.from(bytes)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', owned.buffer))
  const actual = Array.from(digest, (value) => value.toString(16).padStart(2, '0')).join('')
  if (actual !== expected) throw Error('Wasm digest mismatch')
}

function expectedOutputLength(
  definition: CapabilityDefinition,
  input: number[] | null,
  length: number,
) {
  const rule = definition.io.outputRule
  if (rule.kind === 'cost-scalars') return length >= rule.minLength && length <= rule.maxLength
  const count = input?.[rule.countIndex]
  return count !== undefined && Number.isInteger(count) && count >= 0 && length === 1 + 3 * count
}

/** Every case goes through the public Worker adapter. The verifier never executes source. */
export async function verifyCases(
  definition: CapabilityDefinition,
  binary: Uint8Array,
  cases: TestCase[],
  signal?: AbortSignal,
): Promise<Pick<VerificationReceipt, 'cases' | 'measuredLimits' | 'passed'>> {
  signal?.throwIfAborted()
  const def = capabilityDefinitionSchema.parse(definition)
  const bytes = Uint8Array.from(binary)
  const tests = cases.map((item) => testCaseSchema.parse(item))
  checkAbi(bytes)
  await checkDigest(bytes, def.digest)
  signal?.throwIfAborted()
  const results: VerificationReceipt['cases'] = []
  let maxElapsedMs = 0
  let sampleOutputBytes = 0
  for (const item of tests) {
    signal?.throwIfAborted()
    const started = performance.now()
    let actualStatus: string = 'error'
    let actualCost: number | undefined
    let outputValid = true
    try {
      const result = await runWasm(
        {
          binary: bytes,
          digest: def.digest,
          input: item.input,
          budget: def.budget,
          allowedEffects: [...new Set(def.allowedEffects)],
        },
        signal,
      )
      actualStatus = result.status
      if (result.status === 'ok') {
        const values = result.data.values
        sampleOutputBytes = Math.max(sampleOutputBytes, (values.length + 1) * 4)
        outputValid =
          expectedOutputLength(def, item.input, values.length) &&
          values.length > 0 &&
          result.effects.length <= 1 &&
          result.effects.every(
            (effect) => effect.type === 'show-summary' && def.allowedEffects.includes(effect.type),
          )
        actualCost = values[0]
        if (!outputValid) actualStatus = 'invalid_output'
      }
    } catch {
      signal?.throwIfAborted()
    }
    maxElapsedMs = Math.max(maxElapsedMs, performance.now() - started)
    results.push({
      ...item,
      actualStatus,
      ...(actualCost !== undefined ? { actualCost } : {}),
      passed:
        outputValid &&
        actualStatus === item.expectedStatus &&
        (item.expectedCost === undefined || actualCost === item.expectedCost),
    })
  }
  const passed =
    results.length > 0 &&
    results.every((item) => item.passed) &&
    results.some((item) => item.expectedStatus === 'ok' && item.expectedCost !== undefined) &&
    results.some((item) => item.expectedStatus !== 'ok' && item.input !== null && item.input.length > 0)
  return {
    cases: results,
    measuredLimits: { wasmBytes: bytes.length, memoryBytes: 65536, maxElapsedMs, sampleOutputBytes },
    passed,
  }
}

/** A receipt carries claims, not authority. The host supplies independently retained cases. */
export async function reverifyPackage(raw: unknown, trustedCases: TestCase[], signal?: AbortSignal) {
  signal?.throwIfAborted()
  const trusted = trustedCases.map((item) => testCaseSchema.parse(item))
  if (!trusted.length) throw Error('Independent verification cases are required')
  const candidate = await capabilityPackageSchema.parseAsync(raw)
  if (!candidate.verification.passed) throw Error('Capability receipt did not pass')
  const claims = candidate.verification.cases.map(({ name, input, expectedStatus, expectedCost }) => ({
    name,
    input,
    expectedStatus,
    ...(expectedCost !== undefined ? { expectedCost } : {}),
  }))
  for (const sample of candidate.definition.samples) {
    if (!claims.some((item) => JSON.stringify(item.input) === JSON.stringify(sample.values))) {
      throw Error('A package sample has no verification case')
    }
  }
  const bytes = decodeArtifact(candidate.artifact.wasmBase64)
  const verified = await verifyCases(candidate.definition, bytes, [...claims, ...trusted], signal)
  if (
    !verified.passed ||
    candidate.verification.cases.some(
      (claim, index) =>
        claim.actualCost !== undefined && claim.actualCost !== verified.cases[index].actualCost,
    )
  )
    throw Error('Independent capability verification failed')
  return candidate
}
