/** Run from the source tree with node --import tsx. The scoring key is read
 * only after every raw receipt has been saved. --replay makes no requests. */
import { createHash } from 'node:crypto'
import {
  readFileSync,
  mkdirSync,
  writeFileSync,
  openSync,
  closeSync,
  fsyncSync,
  writeSync,
} from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  prepareStackPrompt,
  readStackPolicy,
  stackReceiptSchema,
  bindStackPolicy,
} from '../src/composer/stack-plan.ts'
import { openStackScript, parseStackSpec, stackPlanSchema } from '../src/spatial/stacks.ts'
import { z } from 'zod'

const [mode, input, dir] = process.argv.slice(2)
if (!['--device', '--replay', '--legacy'].includes(mode) || !input || !dir)
  throw Error('Use --device cases new-output or --replay cases receipts-directory')
const endpoint = new URL('/api/models/author', process.env.FORMA_URL ?? 'http://127.0.0.1:5350/')
if (
  endpoint.hostname !== '127.0.0.1' ||
  endpoint.protocol !== 'http:' ||
  endpoint.username ||
  endpoint.password
)
  throw Error('本机服务地址无效')
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
const prompts = join(input, 'prompts.json')
const expected = join(input, 'expected.json')
const brief = read('examples/field/brief.json')
const name = z.string().min(1).max(32)
const entries = z
  .array(z.strictObject({ id: name, prompt: z.string().trim().min(1).max(500) }))
  .min(1)
  .max(48)
  .parse(read(prompts))
const questions = [{ id: 'demo', prompt: brief.prompt }, ...entries]
if (new Set(questions.map((q) => q.id)).size !== questions.length) throw Error('重复题目')
const log = join(dir, 'receipts.jsonl')
const meta = join(dir, 'manifest.json')
const fingerprint = () =>
  Object.fromEntries(
    [
      'native/StackSchema.swift',
      'native/ModelPlanner.swift',
      'tools/model-planner.mjs',
      'tools/field-trial.mjs',
      'src/spatial/stacks.ts',
      'src/composer/stack-plan.ts',
      'examples/field/brief.json',
      '.local/model-planner',
    ].map((f) => [f, sha(f)]),
  )
if (mode === '--device') {
  mkdirSync(dir, { recursive: false })
  const inputs = fingerprint()
  writeFileSync(
    meta,
    JSON.stringify(
      {
        format: 'forma.field-test/1',
        startUTC: new Date().toISOString(),
        prompts: sha(prompts),
        inputs,
      },
      null,
      2,
    ) + '\n',
    { flag: 'wx' },
  )
  const file = openSync(log, 'wx')
  try {
    for (const { id, prompt } of questions) {
      const sent = prepareStackPrompt(prompt),
        ts = new Date().toISOString(),
        start = performance.now()
      let payload
      try {
        const r = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', origin: endpoint.origin },
          body: JSON.stringify({ mode: 'stack', prompt: sent }),
          signal: AbortSignal.timeout(95_000),
        })
        payload = { status: r.status, body: await r.json() }
      } catch (e) {
        payload = { error: String(e) }
      }
      const row = { id, ts, ms: Math.round(performance.now() - start), sent, ...payload }
      writeSync(file, JSON.stringify(row) + '\n')
      fsyncSync(file)
      console.log('saved', id)
    }
  } finally {
    closeSync(file)
  }
  if (!isDeepStrictEqual(inputs, fingerprint())) throw Error('测试期间实现有变化，结果不可复用')
}
const legacy = mode === '--legacy'
if (!legacy) {
  const manifest = read(meta)
  if (manifest.format !== 'forma.field-test/1' || manifest.prompts !== sha(prompts))
    throw Error('题目指纹不匹配')
  if (manifest.expected && manifest.expected !== sha(expected)) throw Error('答案指纹不匹配')
  if (manifest.receipts && manifest.receipts !== sha(log)) throw Error('回执指纹不匹配')
}
const receipts = readFileSync(log, 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l))
if (
  !isDeepStrictEqual(
    questions.map((r) => r.id),
    receipts.map((r) => r.id),
  )
)
  throw Error('缺失、重复或乱序回执')
const key = z
  .array(
    z.strictObject({
      id: name,
      expect: z.enum(['apply', 'clarify', 'reject']),
      plan: stackPlanSchema.optional(),
    }),
  )
  .parse(read(expected))
if (
  !isDeepStrictEqual(
    entries.map((q) => q.id),
    key.map((r) => r.id),
  )
)
  throw Error('答案不匹配')
key.unshift({ id: 'demo', expect: 'apply', plan: stackPlanSchema.parse(brief.plan) })
function exercise(plan) {
  const { name, items, slots, plan: defaults } = brief
  // Do not depend on any one benchmark inventory fitting a new site.
  const tiny = parseStackSpec({
    name,
    plan: defaults,
    items: items.slice(0, 2).map((item, i) => ({ ...item, massT: 2 + i })),
    slots: slots.map(() => []),
  })
  const { app } = bindStackPolicy(tiny, plan)
  const before = app.spec
  app.move(tiny.items[0].id, 0)
  const next = app.spec
  if (
    !app.undo() ||
    !isDeepStrictEqual(before, app.spec) ||
    !app.redo() ||
    !isDeepStrictEqual(next, app.spec) ||
    !isDeepStrictEqual(openStackScript(JSON.parse(JSON.stringify(app.script))).spec, next)
  )
    throw Error('未能复现移动、撤销与存档')
}
const rows = receipts.map((receipt, i) => {
  const { id, body, status, ms } = receipt,
    { expect, plan } = key[i]
  if (!Number.isSafeInteger(ms) || ms < 0) throw Error('回执耗时无效')
  if ((expect === 'apply') !== !!plan) throw Error('答案缺失')
  const row = { id, expect, ms, usage: null, correct: false }
  try {
    if (body?.usage) row.usage = stackReceiptSchema.shape.usage.parse(body.usage)
    if (legacy) {
      if (status === 422 && body?.error === '这里只能模拟本地数据，无法执行外部操作。') {
        row.decision = 'reject'
      } else if (
        status === 422 &&
        body?.available &&
        body?.usage &&
        typeof body.error === 'string' &&
        body.error.includes('请')
      ) {
        row.decision = 'clarify'
      } else row.decision = body?.app?.kind || 'error'
      row.correct = expect !== 'apply' && row.decision === expect
      return row
    }
    if (status !== 200) throw Error(body?.error ?? receipt.error ?? '模型未完成')
    if (receipt.sent !== prepareStackPrompt(questions[i].prompt)) throw Error('发送的请求与原文不符')
    const parsed = stackReceiptSchema.parse(body)
    const decision = readStackPolicy(questions[i].prompt, parsed.stack)
    row.decision = decision.decision
    if (decision.decision === 'apply') {
      const t = performance.now()
      exercise(decision.plan)
      row.runnable = true
      row.auditMs = +(performance.now() - t).toFixed(2)
      row.different = plan ? Object.keys(plan).filter((k) => plan[k] !== decision.plan[k]) : []
      row.correct = !!plan && row.different.length === 0
      row.warnings = decision.warnings
    } else {
      row.reason = decision.reason
      row.correct = expect === decision.decision
    }
  } catch (e) {
    row.error = e.message
  }
  return row
})
const scored = rows.slice(1)
const groups = Object.fromEntries(
  ['apply', 'clarify', 'reject'].map((k) => {
    const group = scored.filter((r) => r.expect === k)
    return [k, { correct: group.filter((r) => r.correct).length, n: group.length }]
  }),
)
const totals = {
  input: 0,
  output: 0,
  cached: 0,
  unknown: 0,
  ms: 0,
  runnable: scored.filter((r) => r.expect === 'apply' && r.runnable).length,
}
for (const row of scored) {
  totals.ms += row.ms
  if (row.usage) for (const k of ['input', 'output', 'cached']) totals[k] += row.usage[k]
  else totals.unknown++
}
const score = { prompts: sha(prompts), expected: sha(expected), groups, totals, rows }
if (mode !== '--replay')
  writeFileSync(join(dir, 'score.json'), JSON.stringify(score, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({ demo: rows[0].correct, groups, totals }))
