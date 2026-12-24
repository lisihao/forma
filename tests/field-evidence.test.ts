import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { bindStackPolicy, readStackPolicy, stackReceiptSchema } from '../src/composer/stack-plan'
import { openStackScript, parseStackSpec } from '../src/spatial/stacks'
import study from '../docs/field-results.json'

const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

test('public field receipts reproduce the frozen first result without a provider', () => {
  const input = 'examples/field/trial'
  assert.equal(sha(input + '/prompts.json'), study.trial.prompts)
  assert.equal(sha(input + '/expected.json'), study.trial.expected)
  const rows = JSON.parse(
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'tools/field-trial.mjs', '--replay', input, input + '/first'],
      { encoding: 'utf8', env: { ...process.env, FORMA_URL: 'http://127.0.0.1:5350' } },
    ),
  )
  assert.deepEqual(rows, {
    demo: true,
    groups: study.trial.first.groups,
    totals: study.trial.first.totals,
  })
  assert.equal(sha('docs/field-demo.mp4'), study.live.filmSHA256)
})

test('the follow-up uses a prior manifest, one new policy and no new application code', () => {
  const dir = 'examples/field/festival/'
  const inventory = dir + 'inventory.json'
  assert.equal(sha(inventory), study.reuse.inventorySHA256)
  const spec = parseStackSpec(JSON.parse(readFileSync(inventory, 'utf8')))
  const reply = stackReceiptSchema.parse(JSON.parse(readFileSync(dir + 'receipt.json', 'utf8')))
  assert.deepEqual(reply.usage, study.reuse.usage)
  const decision = readStackPolicy(readFileSync(dir + 'request.txt', 'utf8'), reply.stack)
  assert.ok(decision.decision === 'apply')
  assert.deepEqual(decision.plan, {
    kind: 'stack',
    site: 'yard',
    columns: 3,
    tiers: 3,
    cellLimitT: 12,
    balanceT: 1,
    order: true,
    heavyBelow: true,
  })
  const { app } = bindStackPolicy(spec, decision.plan)
  assert.deepEqual(app.spec.items, spec.items)
  assert.deepEqual(app.assessment.pending, ['ST17', 'ST18'])
  app.move('ST17', 0)
  app.move('ST18', 3)
  assert.ok(app.undo() && !app.assessment.complete)
  assert.ok(app.redo())
  assert.deepEqual(openStackScript(app.script).assessment, study.reuse.final)
})

test('reported operator totals match the de-identified rows for each build', () => {
  assert.equal(study.scope.humanParticipants, 0)
  for (const round of study.rounds) {
    assert.deepEqual(
      round.operatorTasks.map((s) => s.group),
      [0, 1, 2, 3],
    )
    for (const m of round.operators.metrics) {
      const rows = round.operatorTasks.flatMap((session) => session.rows.filter((r) => r[1] === m.mode))
      assert.equal(m.n, rows.length)
      assert.equal(m.success, rows.filter((r) => r[3] === 'passed').length)
      assert.equal(
        m.invalid,
        rows.reduce((n, r) => n + Number(r[5]), 0),
      )
      assert.equal(
        m.moves,
        rows.reduce((n, r) => n + Number(r[4]), 0),
      )
      const times = rows.map((r) => Number(r[2])).sort((a, b) => a - b)
      assert.equal(m.pairedMedianMs, (times[5] + times[6]) / 2)
      assert.equal(
        m.pairedMs,
        times.reduce((a, b) => a + b, 0),
      )
    }
  }
})
