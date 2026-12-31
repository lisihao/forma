import { assertPlainData } from '../modeling/plain-data'
import { plugins } from '../plugins/catalog'
import type { ComputeResult } from './contract'
import { builtin } from './builtins'
import {
  capabilityPackageSchema,
  decodeWasm,
  type CapabilityDefinition,
  type CapabilityPackage,
  type VerificationReceipt,
} from './package-schema'
import { maxCapabilities, packageFor, sameData, summary, type CapabilityItem } from './schema'

/** The adapter checks the Wasm header, one fixed page, zero imports, exports,
 * tables and arity. JS arity alone doesn't distinguish i32 from f32. Read the
 * exported function's actual type without compiling or running code here. */
function checkRunType(bytes: Uint8Array) {
  const invalid = () => {
    throw Error('Wasm ABI 1 要求 run(i32, i32, i32) → i32')
  }
  let at = 8,
    end = bytes.length
  function byte(): number {
    if (at >= end) return invalid()
    return bytes[at++]
  }
  function uint(): number {
    let value = 0
    for (let i = 0; i < 5; i++) {
      const b = byte()
      if (i === 4 && b > 15) return invalid()
      value += (b & 127) * 2 ** (7 * i)
      if (!(b & 128)) return value
    }
    return invalid()
  }
  const types: boolean[] = []
  const functions: number[] = []
  let run = -1
  while (at < bytes.length) {
    end = bytes.length
    const id = byte(),
      size = uint()
    if (size > end - at) invalid()
    end = at + size
    if (id === 1) {
      for (let n = uint(); n; n--) {
        if (byte() !== 0x60) invalid()
        const count = uint()
        let match = count === 3
        for (let i = 0; i < count; i++) if (byte() !== 0x7f) match = false
        const results = uint()
        for (let i = 0; i < results; i++) if (byte() !== 0x7f) match = false
        types.push(match && results === 1)
      }
    } else if (id === 3) {
      for (let n = uint(); n; n--) functions.push(uint())
    } else if (id === 7) {
      for (let n = uint(); n; n--) {
        const length = uint()
        if (length > end - at) invalid()
        const name = new TextDecoder().decode(bytes.subarray(at, at + length))
        at += length
        const kind = byte(),
          index = uint()
        if (name === 'run' && kind === 0) run = index
      }
    }
    at = end
  }
  if (!types[functions[run]]) invalid()
}

export function checkedSummary(
  result: ComputeResult,
  def: CapabilityDefinition,
  input: number[] | null,
) {
  if (result.status !== 'ok') return summary.parse(result)
  const { outputRule: rule } = def.io
  const size = result.data.values.length
  const count = rule.kind === 'cost-triples' ? input?.[rule.countIndex] : undefined
  const valid =
    rule.kind === 'cost-scalars'
      ? size >= rule.minLength && size <= rule.maxLength
      : count !== undefined && count >= 0 && size === 1 + 3 * count
  if (
    !valid ||
    !size ||
    result.data.type !== 'i32-vector' ||
    (size + 1) * 4 > def.budget.maxOutputBytes ||
    result.effects.length !== 1 ||
    !def.allowedEffects.includes(result.effects[0].type)
  )
    throw Error('计算结果与授权契约不符')
  return summary.parse({ status: 'ok', cost: result.data.values[0] })
}

// In-memory only. Neither a receipt nor an archive can set this cache. Key the
// entire executable declaration, bytes and tests, scoped to the active adapter.
const verified = new WeakMap<object, Map<string, VerificationReceipt>>()
const fingerprint = ({ definition, artifact, verification }: CapabilityPackage) =>
  JSON.stringify([definition, artifact, verification])

export type IndependentHiddenCase = {
  name: string
  input: number[] | null
  expectedStatus: string
  expectedCost?: number
}

export async function verifyCapabilityPackage(
  raw: unknown,
  signal?: AbortSignal,
  hiddenCases?: IndependentHiddenCase[],
): Promise<CapabilityPackage> {
  signal?.throwIfAborted()
  assertPlainData(raw)
  const parsed = capabilityPackageSchema.safeParse(raw)
  if (!parsed.success) throw Error('能力包无效 ' + parsed.error.issues[0].message)
  const pkg = parsed.data
  const { definition: def, artifact, verification: receipt } = pkg
  if (builtin(def.id)) throw Error('不能替换内置能力')
  const adapter = plugins.compute.get(def.runtime)
  if (!adapter) throw Error('计算插件已停用')
  const hasHidden = !!hiddenCases?.length
  const cache = verified.get(adapter) ?? new Map<string, VerificationReceipt>()
  const submitted = fingerprint(pkg)
  if (!hasHidden) {
    const previous = cache.get(submitted)
    if (previous) return { ...pkg, verification: structuredClone(previous) }
  }
  if (!receipt.passed || receipt.cases.some((c) => !c.passed)) throw Error('能力包未通过原始验证')
  if (new Set(def.samples.map((s) => s.key)).size !== def.samples.length)
    throw Error('公开样例标识重复')
  const rule = def.io.outputRule
  if (
    rule.kind === 'cost-triples'
      ? !Number.isInteger(rule.countIndex) || rule.countIndex < 0 || rule.countIndex >= 256
      : !Number.isInteger(rule.minLength) ||
        !Number.isInteger(rule.maxLength) ||
        rule.minLength < 1 ||
        rule.maxLength < rule.minLength
  )
    throw Error('输出长度规则无效')
  const binary = decodeWasm(artifact.wasmBase64)
  // Reject corrupt files before they can be recorded as a plugin failure. The
  // isolated compute adapter independently hashes the exact bytes on every run.
  const hash = await crypto.subtle.digest('SHA-256', Uint8Array.from(binary))
  const digest = Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('')
  if (def.digest !== digest) throw Error('Wasm SHA-256 digest mismatch')
  checkRunType(binary)
  let maxElapsedMs = 0,
    sampleOutputBytes = 0
  const run = async (input: number[] | null) => {
    signal?.throwIfAborted()
    if (plugins.compute.get(def.runtime) !== adapter) throw Error('复验期间计算插件已更换')
    const start = performance.now()
    const result = await plugins.compute.run(
      def.runtime,
      {
        binary,
        digest,
        budget: def.budget,
        input,
        allowedEffects: ['show-summary'],
      },
      signal,
    )
    maxElapsedMs = Math.max(maxElapsedMs, performance.now() - start)
    if (result.status === 'ok')
      sampleOutputBytes = Math.max(sampleOutputBytes, (result.data.values.length + 1) * 4)
    return checkedSummary(result, def, input)
  }
  for (const test of receipt.cases) {
    const observed = await run(test.input)
    const cost = observed.status === 'ok' ? observed.cost : undefined
    if (
      observed.status !== test.expectedStatus ||
      test.actualStatus !== observed.status ||
      (test.expectedCost !== undefined && test.expectedCost !== cost) ||
      (test.actualCost !== undefined && test.actualCost !== cost)
    )
      throw Error('宿主复验与算例不符 ' + test.name)
    if (cost !== undefined) test.actualCost = cost
  }
  for (const sample of def.samples) {
    if (receipt.cases.some((c) => sameData(c.input, sample.values))) continue
    const observed = await run(sample.values)
    if (observed.status !== 'ok') throw Error('未声明预期拒绝的公开样例未通过 ' + sample.label)
  }
  if (hasHidden) {
    const publicInputs = new Set([
      ...receipt.cases.map((c) => JSON.stringify(c.input)),
      ...def.samples.map((s) => JSON.stringify(s.values)),
    ])
    const seenHidden = new Set<string>()
    for (const test of hiddenCases!) {
      const key = JSON.stringify(test.input)
      if (publicInputs.has(key)) throw Error('宿主隐藏复验与公开样例重复 ' + test.name)
      if (seenHidden.has(key)) throw Error('宿主隐藏复验输入重复 ' + test.name)
      seenHidden.add(key)
      if (
        test.expectedStatus === 'ok' &&
        (test.input === null ||
          test.input.length === 0 ||
          test.expectedCost === undefined ||
          !Number.isInteger(test.expectedCost))
      )
        throw Error('宿主隐藏复验正向样例缺少预期整数结果 ' + test.name)
      const observed = await run(test.input)
      const cost = observed.status === 'ok' ? observed.cost : undefined
      if (
        observed.status !== test.expectedStatus ||
        (test.expectedCost !== undefined && test.expectedCost !== cost)
      )
        throw Error('宿主隐藏复验未通过 ' + test.name)
    }
  }
  signal?.throwIfAborted()
  if (plugins.compute.get(def.runtime) !== adapter) throw Error('复验期间计算插件已更换')
  receipt.measuredLimits = {
    wasmBytes: binary.length,
    memoryBytes: 65536,
    maxElapsedMs,
    sampleOutputBytes,
  }
  receipt.verifiedAt = new Date().toISOString()
  // The editor and a portable recipient retain the original timestamp. Cache
  // both exact wire forms so changing inputs doesn't replay the suite each time.
  if (!hasHidden) {
    const evidence = structuredClone(receipt)
    cache.set(submitted, evidence)
    cache.set(fingerprint(pkg), evidence)
    while (cache.size > maxCapabilities * 2) cache.delete(cache.keys().next().value!)
    verified.set(adapter, cache)
  }
  return pkg
}

export async function executeProgram(
  item: CapabilityItem,
  input: number[] | null,
  signal: AbortSignal,
) {
  const def = item.definition
  const pkg = packageFor(item)
  const binary = pkg
    ? decodeWasm((await verifyCapabilityPackage(pkg, signal)).artifact.wasmBase64)
    : builtin(def.id)!.binary
  signal.throwIfAborted()
  const result = await plugins.compute.run(
    def.runtime,
    {
      binary,
      digest: def.digest,
      budget: def.budget,
      input,
      allowedEffects: item.binding.allowedEffects,
    },
    signal,
  )
  return { result, summary: checkedSummary(result, def, input) }
}
