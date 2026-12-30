import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { compileCapability, formatFoldSource, lowerFoldToCalc, type FormaFold } from '../tools/capability-dev/compiler'
import { createCapabilityDevService } from '../tools/capability-dev/service'
import { runWasm } from '../plugins/compute-wasm-local/worker'
import { demoProjection, totalSource } from '../tools/capability-dev/fixtures'
import type { DevelopmentTask } from '../tools/capability-dev/contract'

async function exec(source: string, input: number[] | null) {
  const binary = compileCapability(source)
  const digest = createHash('sha256').update(binary).digest('hex')
  return runWasm({
    binary,
    digest,
    input,
    budget: { maxMemoryBytes: 65536, timeoutMs: 1500, maxOutputBytes: 1024 },
    allowedEffects: ['show-summary'],
  })
}

test('forma-calc/1 compiles general bounded algorithms and rejects invalid syntax with line numbers', async () => {
  // General greedy prefix sum (counts how many positive durations fit inside cap = in[0])
  const fitCount = `
    if (n == 0) { missing; }
    if (n < 2 || in[0] < 0) { invalid; }
    let cap = in[0];
    let used = 0;
    let count = 0;
    for (let i = 1; i < n; i++) {
      if (in[i] <= 0) { invalid; }
      if (used + in[i] <= cap) {
        used += in[i];
        count++;
      }
    }
    if (count == 0) { infeasible; }
    emit(count, used);
  `
  const ok = await exec(fitCount, [100, 30, 45, 50, 20])
  assert.equal(ok.status, 'ok')
  if (ok.status === 'ok') assert.deepEqual(ok.data.values, [3, 95])
  assert.equal((await exec(fitCount, [10, 30, 45])).status, 'infeasible')
  assert.equal((await exec(fitCount, [])).status, 'missing_data')
  assert.equal((await exec(fitCount, [100, -5])).status, 'invalid_input')

  // Short-circuit && prevents out-of-bounds in[i] access; buf[] scratchpad + div/rem work.
  const scratchAndDiv = `
    if (n == 0) { missing; }
    let i = 0;
    let sum = 0;
    while (i < n && in[i] >= 0) {
      buf[i] = in[i] * 2;
      sum += buf[i];
      i++;
    }
    if (i < n) { invalid; }
    let avg = sum / n;
    let rem = sum % n;
    emit(avg, rem);
  `
  const divOk = await exec(scratchAndDiv, [3, 4, 5])
  assert.equal(divOk.status, 'ok')
  if (divOk.status === 'ok') assert.deepEqual(divOk.data.values, [8, 0])
  assert.equal((await exec(scratchAndDiv, [3, -1, 5])).status, 'invalid_input')

  // Bounds check on in[] and div-by-zero return invalid_input cleanly (no Wasm trap).
  const divZero = `
    if (n < 2) { invalid; }
    emit(in[0] / in[1]);
  `
  assert.equal((await exec(divZero, [10, 0])).status, 'invalid_input')
  const oob = `
    emit(in[0]);
  `
  assert.equal((await exec(oob, [7])).status, 'ok')
  const oobRead = `
    emit(in[5]);
  `
  assert.equal((await exec(oobRead, [7])).status, 'invalid_input')

  // Optional syntax conveniences: uninitialized let, single-statement bodies, return exit prefix.
  const ergonomic = `
    if (n == 0) missing;
    let total;
    for (let i = 0; i < n; i++)
      if (in[i] < 0) return invalid;
      else total += in[i];
    if (total == 0) return infeasible;
    return emit(total);
  `
  const ergOk = await exec(ergonomic, [10, 20, 5])
  assert.equal(ergOk.status, 'ok')
  if (ergOk.status === 'ok') assert.deepEqual(ergOk.data.values, [35])
  assert.equal((await exec(ergonomic, [])).status, 'missing_data')
  assert.equal((await exec(ergonomic, [10, -1])).status, 'invalid_input')
  assert.equal((await exec(ergonomic, [0, 0])).status, 'infeasible')

  // Helpful line-numbered diagnostics.
  assert.throws(() => compileCapability('let x = 1;\ny = 2;\nemit(x);'), /Line 2:.*unknown variable 'y'/)
  assert.throws(() => compileCapability('let i = 0;\nwhile (i < 3) { break; }\nemit(i);'), /Line 2:.*'break'/)
  assert.throws(() => compileCapability('let x = 1;'), /must end with emit/)
  assert.throws(
    () => compileCapability('if (n == 0) { emit(invalid); }\nemit(0);'),
    /Line 1:.*write 'invalid;' directly/,
  )

  // Existing JSON AST remains 100% backward compatible.
  const legacy = await exec(totalSource(), [120, 40, 50])
  assert.equal(legacy.status, 'ok')
  if (legacy.status === 'ok') assert.equal(legacy.data.values[0], 90)
})

test('dynamic task submission verifies bounded repairs, rejects private fields, and preserves source path', async () => {
  const customTask: DevelopmentTask = {
    definition: {
      id: 'weekly-fit-wasm',
      version: '1.0.0',
      title: { zh: '训练排程', en: 'Weekly fit' },
      summary: '在每周可用时间上限内统计最多可安排几项训练。',
      verbs: ['安排训练', '训练排程'],
      runtime: 'wasm-local',
      applicability: { entityKinds: ['book'] },
      io: {
        inputFormat: 'i32[cap,...durations]',
        outputFormat: 'i32[count,used]',
        metricLabel: { zh: '可安排项数', en: 'Count' },
        outputRule: { kind: 'cost-scalars', minLength: 1, maxLength: 16 },
      },
      triggers: ['book-open', 'manual'],
      allowedEffects: ['show-summary'],
      budget: { maxMemoryBytes: 65536, timeoutMs: 2000, maxOutputBytes: 1024 },
      samples: [
        { key: 's1', label: '标准周', values: [120, 30, 45, 50, 20] },
        { key: 'counter', label: '时间不够', values: [20, 40, 50] },
      ],
      requires: 'i32 vector',
    },
    cases: [
      { name: '标准周', input: [120, 30, 45, 50, 20], expectedStatus: 'ok', expectedCost: 3 },
      { name: '时间不够', input: [20, 40, 50], expectedStatus: 'infeasible' },
      { name: '空输入', input: [], expectedStatus: 'missing_data' },
    ],
    counterexample: '时间不够: infeasible',
  }

  const badDraft = 'let x = 1;\nemit(x);'
  const goodDraft = `
    if (n == 0) { missing; }
    if (n < 2 || in[0] < 0) { invalid; }
    let cap = in[0];
    let used = 0;
    let cnt = 0;
    for (let i = 1; i < n; i++) {
      if (in[i] <= 0) { invalid; }
      if (used + in[i] <= cap) { used += in[i]; cnt++; }
    }
    if (cnt == 0) { infeasible; }
    emit(cnt, used);
  `
  const service = createCapabilityDevService({
    generator: { source: 'fixed_replay', drafts: [badDraft, goodDraft] },
  })
  const proj = {
    ...demoProjection(),
    request: { prompt: '用这本书按每周可用时间安排训练', targetId: 'desk_book' },
  }
  const job = service.submit({ projection: proj, task: customTask })
  const done = await service.wait(job.jobId)
  assert.equal(done.status, 'ready')
  assert.equal(done.provenance.source, 'fixed_replay')
  assert.equal(done.provenance.attempts.repairs, 1)
  const cand = service.candidate(job.jobId)!
  assert.equal(cand.package.source?.files[0]?.path, 'run.calc')

  // Reject private/credential strings anywhere in dynamic submission.
  assert.throws(() =>
    service.submit({
      projection: proj,
      task: { ...customTask, counterexample: 'apiKey: sk-12345678901234567890' },
    }),
  )
})

test('forma-fold/1 lowers general vector expressions with ternary ops and blocks statement injection', async () => {
  // Direct non-loop formula (stride: 0)
  const direct: FormaFold = {
    format: 'forma-fold/1',
    emptyStatus: 'missing',
    minLen: 3,
    invalidWhen: 'in[2] <= 0',
    start: 0,
    stride: 0,
    initA: '0',
    initB: '0',
    itemInvalidWhen: '0',
    stepWhen: '0',
    nextA: 'a',
    nextB: 'b',
    infeasibleWhen: 'in[0] < in[1] || (in[0] - in[1]) / in[2] < 1',
    output: '(in[0] - in[1]) / in[2]',
  }
  const directJson = JSON.stringify(direct)
  const directOk = await exec(directJson, [250, 40, 50])
  assert.equal(directOk.status, 'ok')
  if (directOk.status === 'ok') assert.deepEqual(directOk.data.values, [4])
  assert.equal((await exec(directJson, [30, 50, 10])).status, 'infeasible')
  assert.equal((await exec(directJson, [100, 10, 0])).status, 'invalid_input')
  assert.equal((await exec(directJson, [])).status, 'missing_data')
  assert.match(formatFoldSource(directJson), /stride=0/)

  // Single-pass loop (stride: 1) with simultaneous a/b update and ternary expression
  const loopFold: FormaFold = {
    format: 'forma-fold/1',
    emptyStatus: 'missing',
    minLen: 2,
    invalidWhen: 'in[0] < 0',
    start: 1,
    stride: 1,
    initA: '0',
    initB: '0',
    itemInvalidWhen: 'x <= 0',
    stepWhen: 'a + x <= in[0]',
    nextA: 'a + x',
    nextB: 'b + 1',
    infeasibleWhen: 'b == 0',
    output: 'b > 0 ? b : 0, a',
  }
  const loopOk = await exec(JSON.stringify(loopFold), [75, 30, 45, 50])
  assert.equal(loopOk.status, 'ok')
  if (loopOk.status === 'ok') assert.deepEqual(loopOk.data.values, [2, 75])
  assert.equal((await exec(JSON.stringify(loopFold), [5, 10, 20])).status, 'infeasible')
  assert.equal((await exec(JSON.stringify(loopFold), [50, -2])).status, 'invalid_input')

  // Pairwise loop (stride: 2) using x and y + odd-length rejection
  const pairFold: FormaFold = {
    format: 'forma-fold/1',
    emptyStatus: 'missing',
    minLen: 3,
    invalidWhen: '0',
    start: 1,
    stride: 2,
    initA: 'in[0]',
    initB: '0',
    itemInvalidWhen: 'x < 0 || y < 0',
    stepWhen: '1',
    nextA: 'a',
    nextB: 'b + (x * y)',
    infeasibleWhen: 'b > a',
    output: 'b',
  }
  const pairOk = await exec(JSON.stringify(pairFold), [100, 3, 10, 4, 5])
  assert.equal(pairOk.status, 'ok')
  if (pairOk.status === 'ok') assert.deepEqual(pairOk.data.values, [50])
  assert.equal((await exec(JSON.stringify(pairFold), [100, 3, 10, 4])).status, 'invalid_input')
  assert.equal((await exec(JSON.stringify(pairFold), [40, 3, 10, 4, 5])).status, 'infeasible')
  assert.match(lowerFoldToCalc(pairFold), /let y = in\[i \+ 1\];/)

  // Reject statement injection characters in expression fields.
  assert.throws(
    () => compileCapability(JSON.stringify({ ...direct, output: '1; emit(99)' })),
    /disallowed character/,
  )
  assert.throws(
    () => compileCapability(JSON.stringify({ ...direct, invalidWhen: '1) { invalid; } if (0' })),
    /disallowed character/,
  )
  // Legacy malformed JSON AST keeps exact contract error.
  assert.throws(() => compileCapability('{"locals":[],"body":[]}bad'), /^Error: Invalid capability source$/)
  assert.throws(() => compileCapability('{"unknown":1}'), /^Error: Invalid capability source$/)
})
