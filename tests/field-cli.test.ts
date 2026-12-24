import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import brief from '../examples/field/brief.json'

const cli = process.env.FORMA_FIELD_CLI ?? resolve('tools/field.mjs')
const run = (args: string[], input?: string) =>
  spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8', maxBuffer: 4_000_000 })
const json = (r: ReturnType<typeof run>) => {
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}
const spec = {
  name: '铁路站场',
  plan: {
    kind: 'stack',
    site: 'rail',
    columns: 2,
    tiers: 2,
    cellLimitT: 18,
    balanceT: 2,
    order: true,
    heavyBelow: true,
  },
  items: [
    { id: 'A', name: '钢材', massT: 8, rank: 2, color: '#aabbcc' },
    { id: 'B', name: '零件', massT: 8, rank: 1, color: '#ddccbb' },
  ],
  slots: [['A'], [], [], []],
}
const receipt = {
  available: true,
  stack: {
    scope: '本地模拟',
    site: '列车',
    columns: 2,
    tiers: 2,
    cellLimitT: 18,
    balanceT: 2,
    order: '先取在上',
    heavyBelow: '重在下',
  },
  usage: { input: 50, output: 20, cached: 0 },
}
const prompt = '列车两排各2格，2层，单垛18吨，差额2吨，先取在上，重在下'

test('describe and compile accept a clean spec or the public brief', () => {
  assert.equal(json(run(['describe'])).network, false)
  const script = json(run(['compile', '-'], JSON.stringify(spec)))
  assert.equal(script.version, 1)
  assert.equal(json(run(['inspect', '-'], JSON.stringify(script))).spec.plan.site, 'rail')
  assert.equal(json(run(['compile', '-'], JSON.stringify(brief))).version, 1)
})
test('move and solve return replayable JSON through stdin and stdout', () => {
  const compiled = json(run(['compile', '-'], JSON.stringify(spec)))
  const solution = json(run(['solve', '-'], JSON.stringify(compiled)))
  assert.equal(solution.status, 'solved')
  assert.equal(solution.steps.length, 1)
  const moved = json(run(['move', '-', 'B', 'B1'], JSON.stringify(compiled)))
  assert.equal(json(run(['inspect', '-'], JSON.stringify(moved))).assessment.complete, true)
  const returned = json(run(['move', '-', 'B', '-'], JSON.stringify(moved)))
  assert.deepEqual(json(run(['inspect', '-'], JSON.stringify(returned))).assessment.pending, ['B'])
})
test('draft validates receipt and keeps the resulting policy as a confirmation preview', () => {
  const dir = mkdtempSync(join(tmpdir(), 'forma-field-cli-'))
  try {
    const source = join(dir, 'spec.json'),
      receiptPath = join(dir, 'receipt.json')
    writeFileSync(source, JSON.stringify(spec))
    writeFileSync(receiptPath, JSON.stringify(receipt))
    const draft = json(run(['draft', source, receiptPath, prompt]))
    assert.equal(draft.decision, 'apply')
    assert.equal(draft.requiresConfirmation, true)
    assert.equal(json(run(['inspect', '-'], JSON.stringify(draft.script))).spec.plan.site, 'rail')
    const wider = { ...spec, plan: { ...spec.plan, columns: 3 }, slots: [[], [], ['A'], [], [], []] }
    writeFileSync(source, JSON.stringify(wider))
    const reduced = json(run(['draft', source, receiptPath, prompt]))
    assert.deepEqual(reduced.returned, ['A'])
    assert.deepEqual(json(run(['inspect', '-'], JSON.stringify(reduced.script))).assessment.pending, [
      'A',
      'B',
    ])
    writeFileSync(
      receiptPath,
      JSON.stringify({ ...receipt, stack: { ...receipt.stack, site: '未知' } }),
    )
    assert.equal(json(run(['draft', source, receiptPath, prompt])).decision, 'clarify')
    writeFileSync(
      receiptPath,
      JSON.stringify({ ...receipt, stack: { ...receipt.stack, scope: '外部操作' } }),
    )
    assert.equal(json(run(['draft', source, receiptPath, prompt])).decision, 'reject')
    writeFileSync(receiptPath, JSON.stringify({ ...receipt, usage: { ...receipt.usage, cached: 51 } }))
    assert.notEqual(run(['draft', source, receiptPath, prompt]).status, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('bad inputs are JSON errors on stderr and produce no stdout', () => {
  const invalid = [
    run(['compile', '-'], '{'),
    run(['compile', '-'], ' '.repeat(2_000_001)),
    run(['inspect', '-'], '{}'),
    run(['move', '-', 'A', 'C1'], JSON.stringify({})),
    run(['draft', '-', '-', prompt]),
    run(['bad']),
  ]
  for (const r of invalid) {
    assert.notEqual(r.status, 0)
    assert.equal(r.stdout, '')
    assert.equal(JSON.parse(r.stderr).ok, false)
  }
  const script = json(run(['compile', '-'], JSON.stringify(spec)))
  assert.notEqual(run(['move', '-', 'A', 'B3'], JSON.stringify(script)).status, 0)
  assert.notEqual(run(['move', '-', 'missing', 'B1'], JSON.stringify(script)).status, 0)
})
