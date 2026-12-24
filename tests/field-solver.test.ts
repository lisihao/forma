import { strict as assert } from 'node:assert'
import test from 'node:test'
import brief from '../examples/field/brief.json'
import { solveStack } from '../src/spatial/stack-solver'
import { checkStack, parseStackSpec, stackMove, type StackSpec } from '../src/spatial/stacks'

function replay(spec: StackSpec, steps: { id: string; dest: number }[]) {
  return steps.reduce((state, step) => stackMove(state, step.id, step.dest), spec)
}
function task(n: number, b = false): StackSpec {
  const spec = parseStackSpec({
    name: brief.name,
    plan: brief.plan,
    items: brief.items,
    slots: brief.slots,
  })
  if (n > 1) {
    spec.slots[4].push('VN93')
    spec.slots[2].push('HL06')
    if (n === 2) {
      spec.items.find((x) => x.id === 'CX17')!.rank = 1
      spec.items.find((x) => x.id === 'FX24')!.rank = 2
    } else spec.plan.cellLimitT = 14
  }
  if (b) {
    const rename = new Map(spec.items.map((item, i) => [item.id, 'B' + i]))
    spec.items.forEach((item, i) => {
      item.id = 'B' + i
      item.name = '货物' + i
      item.massT *= 2
    })
    spec.slots = [...spec.slots.slice(4).reverse(), ...spec.slots.slice(0, 4).reverse()].map((s) =>
      s.map((id) => rename.get(id)!),
    )
    spec.plan.cellLimitT *= 2
    spec.plan.balanceT *= 2
  }
  return spec
}
function small(masses: number[], slots: string[][], balanceT = 0): StackSpec {
  return parseStackSpec({
    name: 'small',
    plan: {
      kind: 'stack',
      site: 'yard',
      columns: 2,
      tiers: 1,
      cellLimitT: 20,
      balanceT,
      order: false,
      heavyBelow: false,
    },
    items: masses.map((massT, i) => ({ id: 'C' + i, name: 'item', massT, rank: 1, color: '#ffffff' })),
    slots,
  })
}
// Independent breadth-first enumeration uses only the public move/check interfaces.
function oracle(initial: StackSpec): number | null {
  const q = [{ spec: initial, depth: 0 }],
    seen = new Set([JSON.stringify(initial.slots)])
  for (let i = 0; i < q.length; i++) {
    const { spec, depth } = q[i]
    if (checkStack(spec).complete) return depth
    for (const { id } of spec.items)
      for (let dest = -1; dest < spec.slots.length; dest++) {
        let next: StackSpec
        try {
          next = stackMove(spec, id, dest)
        } catch {
          continue
        }
        const key = JSON.stringify(next.slots)
        if (!seen.has(key)) {
          seen.add(key)
          q.push({ spec: next, depth: depth + 1 })
        }
      }
  }
  return null
}
test('frozen task pairs have replayable minimum paths', () => {
  for (const n of [1, 2, 3])
    for (const b of [false, true]) {
      const spec = task(n, b),
        result = solveStack(spec)
      assert.equal(result.status, 'solved', JSON.stringify({ n, b, result }))
      assert.equal(result.steps.length, n === 1 ? 2 : n === 2 ? 1 : 3)
      assert.equal(checkStack(replay(spec, result.steps)).complete, true)
    }
})
test('full layout may require returning an item to pending to balance', () => {
  const spec = small([8, 6, 1, 3], [['C0'], ['C1'], ['C2'], ['C3']])
  const result = solveStack(spec)
  assert.equal(result.status, 'solved')
  assert.equal(result.steps.length, 3)
  assert.ok(result.steps.some((step) => step.dest === -1))
  assert.equal(checkStack(replay(spec, result.steps)).complete, true)
})
test('budget boundaries do not claim infeasibility', () => {
  const spec = small([8, 6, 1, 3], [['C0'], ['C1'], ['C2'], ['C3']])
  assert.equal(solveStack(spec, { maxDepth: 2 }).status, 'limit')
  assert.equal(solveStack(spec, { maxStates: 0 }).status, 'limit')
  const solved = solveStack(spec, { maxDepth: 3 })
  assert.equal(solved.status, 'solved')
  assert.equal(solveStack(spec, { maxDepth: 3, maxStates: solved.examined }).status, 'solved')
  assert.equal(solveStack(spec, { maxDepth: 3, maxStates: solved.examined - 1 }).status, 'limit')
  const complete = replay(spec, solved.steps)
  assert.equal(solveStack(complete, { maxDepth: 0, maxStates: 1 }).steps.length, 0)
  assert.deepEqual(spec.slots, [['C0'], ['C1'], ['C2'], ['C3']])
  assert.throws(() => solveStack(spec, { maxDepth: -1 }))
  assert.throws(() => solveStack(spec, { maxStates: NaN }))
})
test('small layouts agree with independent exhaustive shortest paths', () => {
  for (const masses of [
    [1, 1],
    [1, 2],
    [1, 2, 3],
    [2, 2, 3],
    [8, 6, 1, 3],
  ]) {
    for (const slots of [
      Array.from({ length: 4 }, () => [] as string[]),
      Array.from({ length: 4 }, (_, i) => (i < masses.length ? ['C' + i] : [])),
    ]) {
      const spec = small(masses, slots),
        expected = oracle(spec),
        result = solveStack(spec, { maxStates: 10000, maxDepth: 20 })
      assert.equal(
        result.status,
        expected === null ? 'infeasible' : 'solved',
        JSON.stringify({ masses, slots, result }),
      )
      if (expected !== null) {
        assert.equal(result.steps.length, expected)
        assert.ok(checkStack(replay(spec, result.steps)).complete)
      }
    }
  }
})
