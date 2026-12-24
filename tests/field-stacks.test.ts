import { test } from 'node:test'
import assert from 'node:assert/strict'
import brief from '../examples/field/brief.json'
import { openScript } from '../src/spatial/script'
import {
  stackPlanSchema,
  parseStackSpec,
  compileStack,
  checkStack,
  stackMove,
  StackSession,
  openStackScript,
  type StackSpec,
} from '../src/spatial/stacks'

const fixture = (): StackSpec => {
  const { prompt: _prompt, ...input } = brief
  return parseStackSpec(input)
}
test('public example assessment, moves, and reconstructible script', () => {
  const spec = fixture()
  assert.deepEqual(checkStack(spec), {
    totals: [36, 32],
    delta: 4,
    pending: ['VN93', 'HL06'],
    issues: [],
    complete: false,
  })
  const session = new StackSession(spec)
  session.move('VN93', 4)
  session.move('HL06', 2)
  assert.equal(session.assessment.complete, true)
  assert.deepEqual(session.assessment.totals, [42, 40])
  const reopened = openScript(session.script)
  assert.equal(reopened.state.layout.objects.find((o) => o.key === 'VN93')?.fields.cell, 4)
  assert.equal(reopened.state.layout.objects.find((o) => o.key === 'HL06')?.fields.tier, 1)
  assert.equal(openScript(compileStack(spec)).state.layout.objects.length, 10)
})
test('strict input validation and geometry', () => {
  const s = fixture()
  for (const mutation of [
    (x: any) => (x.plan.columns = 1),
    (x: any) => (x.plan.tiers = 4),
    (x: any) => (x.plan.cellLimitT = 7),
    (x: any) => (x.plan.balanceT = 21),
    (x: any) => (x.plan.other = 1),
    (x: any) => (x.items[0].massT = NaN),
    (x: any) => (x.items[0].rank = 0),
    (x: any) => (x.items[0].color = '#abc'),
    (x: any) => (x.items[0].id = '__proto__'),
    (x: any) => (x.items[1].id = x.items[0].id),
    (x: any) => x.slots[0].push('missing'),
    (x: any) => x.slots[1].push(x.slots[0][0]),
    (x: any) => x.slots.pop(),
    (x: any) => x.slots[0].push(x.items[8].id),
    (x: any) => x.items.push({ ...x.items[0], id: 'Extra', surprise: true }),
  ]) {
    const bad = structuredClone(s)
    mutation(bad)
    assert.throws(() => parseStackSpec(bad))
  }
  assert.equal(stackPlanSchema.safeParse({ ...s.plan, unknown: 1 }).success, false)
})
test('both ordering rules, top-only moves and existing conflicts', () => {
  const s = fixture()
  assert.throws(() => stackMove(s, 'CX17', 3), /顶层/)
  assert.throws(() => stackMove(s, 'FX24', 0), /目标/)
  assert.throws(() => stackMove(s, 'MA33', 0), /已满/)
  assert.throws(() => stackMove(s, 'VN93', -1), /目标/)
  assert.throws(() => stackMove(s, 'VN93', 20), /目标/)
  const illegal = fixture()
  illegal.items.find((x) => x.id === 'CX17')!.rank = 1
  illegal.items.find((x) => x.id === 'FX24')!.rank = 2
  assert.ok(checkStack(illegal).issues.some((x) => x.code === 'rank' && x.slot === 0))
  assert.ok(!checkStack(stackMove(illegal, 'FX24', -1)).issues.some((x) => x.slot === 0))
  const heavy = fixture()
  heavy.items.find((x) => x.id === 'FX24')!.massT = 11
  assert.deepEqual(
    checkStack(heavy)
      .issues.filter((x) => x.slot === 0)
      .map((x) => x.code),
    ['mass', 'heavy'],
  )
  assert.throws(() => stackMove(s, 'MA33', 2), /违反/)
  const noRules = structuredClone(s)
  noRules.plan.order = false
  noRules.plan.heavyBelow = false
  noRules.plan.cellLimitT = 60
  assert.doesNotThrow(() => stackMove(noRules, 'MA33', 2))
})
test('workspace history, proposal authenticity, staleness and isolated snapshots', () => {
  const s = new StackSession(fixture())
  assert.equal(s.canUndo, false)
  assert.equal(s.canRedo, false)
  const preview = s.preview('VN93', 4),
    stale = s.preview('HL06', 2)
  assert.deepEqual(s.spec, fixture())
  assert.throws(() => s.adopt({ after: preview.after }), /无效/)
  preview.after.slots[4] = []
  s.adopt(preview)
  assert.deepEqual(s.spec.slots[4], ['KG52', 'VN93'])
  assert.throws(() => s.adopt(stale), /失效/)
  assert.throws(() => s.adopt(preview), /失效/)
  const revision = s.revision
  assert.equal(s.undo(), true)
  assert.equal(s.revision, revision + 1)
  assert.deepEqual(s.spec, fixture())
  assert.equal(s.canRedo, true)
  assert.equal(s.redo(), true)
  assert.deepEqual(s.spec.slots[4], ['KG52', 'VN93'])
  assert.equal(s.undo(), true)
  s.move('HL06', 2)
  assert.equal(s.canRedo, false)
  const snapshot = s.spec
  snapshot.items[0].name = 'modified'
  assert.notEqual(s.spec.items[0].name, 'modified')
})
test('other sites, sizes and deterministic randomized edge configurations', () => {
  let seed = 73
  const random = (n: number) => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed % n
  }
  for (const site of ['yard', 'rail'] as const)
    for (let columns = 2; columns <= 5; columns++)
      for (let tiers = 1; tiers <= 3; tiers++) {
        const items = Array.from({ length: 16 }, (_, i) => ({
          id: `C${i}`,
          name: `货${i}`,
          massT: 1 + random(60),
          rank: 1 + random(9),
          color: '#abcdef',
        }))
        const spec: StackSpec = {
          name: '通用场地',
          plan: {
            kind: 'stack',
            site,
            columns,
            tiers,
            cellLimitT: 60,
            balanceT: 20,
            order: false,
            heavyBelow: false,
          },
          items,
          slots: Array.from({ length: columns * 2 }, () => []),
        }
        const s = new StackSession(spec)
        for (const item of items) {
          const dest = random(columns * 2)
          try {
            s.move(item.id, dest)
          } catch {
            /* a full or overweight destination is expected */
          }
          const now = s.spec
          assert.equal(now.slots.length, columns * 2)
          assert.ok(now.slots.every((slot) => slot.length <= tiers))
          assert.equal(new Set(now.slots.flat()).size, now.slots.flat().length)
          assert.equal(checkStack(now).issues.length, 0)
        }
        assert.equal(openScript(s.script).state.layout.objects.length, 16)
      }
})

test('canonical stack scripts retain the complete application semantics through JSON', () => {
  for (const site of ['vessel', 'yard', 'rail'] as const) {
    const spec = fixture()
    spec.plan.site = site
    spec.items[0].color = '#AbC123'
    spec.plan.order = false
    spec.plan.heavyBelow = false
    const session = new StackSession(spec)
    session.move('VN93', 4)
    const reopened = openStackScript(JSON.parse(JSON.stringify(session.script)))
    assert.deepEqual(reopened.spec, session.spec)
    assert.deepEqual(reopened.assessment, session.assessment)
    assert.equal(reopened.canUndo, false)
    reopened.move('HL06', 2)
    assert.equal(reopened.undo(), true)
    assert.deepEqual(reopened.spec, session.spec)
  }
})
test('script recovery rejects missing, foreign, malformed and noncanonical state', () => {
  const original: any = JSON.parse(JSON.stringify(compileStack(fixture())))
  const changes: Array<(x: any) => void> = [
    (x) => delete x.definition.constants.stackVersion,
    (x) => (x.definition.constants.stackVersion.value = 2),
    (x) => (x.definition.constants.stackSite.value = 3),
    (x) => (x.definition.constants.stackOrder.value = 2),
    (x) => (x.definition.constants.extra = { unit: 'scalar', value: 1 }),
    (x) => delete x.definition.catalogue[0].fields.massT,
    (x) => (x.definition.catalogue[0].fields.rank = 0),
    (x) => (x.definition.catalogue[0].fields.cell = 8),
    (x) => (x.definition.catalogue[0].fields.tier = 1),
    (x) => (x.definition.catalogue[1].fields.tier = 0),
    (x) => (x.definition.catalogue[2].key = x.definition.catalogue[0].key),
    (x) => (x.definition.catalogue[0].key = '__proto__'),
    (x) => (x.definition.catalogue[0].parts[0].color = 0x1000000),
    (x) => (x.definition.catalogue[0].fields.colorCase = 64),
    (x) => (x.definition.catalogue[0].fields.colorCase = 63),
    (x) => (x.definition.catalogue[0].extra = undefined),
    (x) => (x.definition.actions = []),
    (x) => x.changes.push({ op: 'focus', id: 'i1' }),
    (x) => (x.changes[0].pose.x = 2),
    (x) => delete x.changes[0],
    (x) => (x.definition.measurements.massT.unit = 'kg'),
  ]
  for (const change of changes) {
    const candidate = structuredClone(original)
    change(candidate)
    assert.throws(() => openStackScript(candidate))
  }
})
