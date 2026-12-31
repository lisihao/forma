import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { createActionProgram, type ActionScope } from '../src/world-capabilities/action-program'
import { buildActionPackage } from '../src/world-capabilities/parametric-package'
import { bindingFor, type CapabilityItem } from '../src/world-capabilities/schema'
import type { SceneEntity, WorldSnapshot } from '../src/world-query/schema'

const makeEntity = (id: string): SceneEntity => ({
  id,
  instanceOf: 'asset://test/component@1',
  kind: 'component',
  labels: { zh: id, en: id },
  aliases: { zh: [], en: [] },
  tags: [],
  state: { current: 1800, spacing: 100, hidden: 9 },
  position: [0, 0, 0],
  bounds: [1, 1, 1],
  relations: [],
  capabilities: ['resize', 'raise'],
})
const initialScope: ActionScope = {
  targetId: 'alpha',
  action: 'resize',
  fields: ['current', 'spacing'],
  parameter: 'width',
  min: 1000,
  max: 3000,
  step: 100,
}
function setup() {
  const world: WorldSnapshot = {
    actor: { at: 'origin', origin: [0, 0, 0], reach: 2 },
    entities: [makeEntity('alpha'), makeEntity('beta')],
  }
  let rev = 0
  return {
    world,
    engine: createActionProgram(
      () => world,
      () => rev,
    ),
    edit: () => {
      rev++
    },
  }
}
const plus = 'if (n != 2) { invalid; } emit(in[0] + in[1]);'
const inputs = (facts: Record<string, string | boolean | number>) => [
  Number(facts.current),
  Number(facts.spacing),
]

test('real worker computes a detached proposal, then a host may commit it once', async () => {
  const { world, engine, edit } = setup()
  const scope = structuredClone(initialScope)
  engine.grant(scope)
  scope.targetId = 'beta'
  scope.fields.push('hidden')
  const before = structuredClone(world)
  const proposal = await engine.propose(plus, (facts) => {
    assert.deepEqual(Object.keys(facts).sort(), ['current', 'spacing'])
    return inputs(facts)
  })
  assert.ok(Object.isFrozen(proposal))
  assert.equal(proposal.value, 1900)
  assert.deepEqual(world, before)
  proposal.commit((value) => {
    world.entities[0].state.current = value
    edit()
  })
  assert.equal(world.entities[0].state.current, 1900)
  assert.equal(world.entities[1].state.current, 1800)
  assert.throws(() => proposal.commit(() => {}), /stale_preview/)
})

test('scope and numeric domain reject unauthorized, unadvertised and malformed operations', async () => {
  const { world, engine } = setup()
  await assert.rejects(engine.propose(plus, inputs), /unauthorized/)
  assert.throws(() => engine.grant({ ...initialScope, action: 'missing' }), /unauthorized/)
  assert.throws(() => engine.grant({ ...initialScope, targetId: 'missing' }), /stale_target/)
  for (const patch of [
    { fields: ['current', 'absent'] },
    { fields: [] },
    { step: 0 },
    { min: 2000, max: 1000 },
    { parameter: '__proto__' },
    { min: 0.5 },
  ])
    assert.throws(() => engine.grant({ ...initialScope, ...patch }), /invalid_scope/)
  engine.grant(initialScope)
  await assert.rejects(engine.propose('emit(1950);', inputs), /invalid_output/)
  await assert.rejects(engine.propose('emit(3100);', inputs), /invalid_output/)
  await assert.rejects(engine.propose('emit(1800, 1900);', inputs), /invalid_output/)
  await assert.rejects(engine.propose('infeasible;', inputs), /infeasible/)
  await assert.rejects(engine.propose('invalid;', inputs), /invalid_input/)
  await assert.rejects(engine.propose('missing;', inputs), /missing_data/)
  await assert.rejects(
    engine.propose('emit(1);', () => [1.5]),
    /invalid_input/,
  )
  const sparse = Array<number>(2)
  sparse[0] = 1
  await assert.rejects(
    engine.propose('emit(1);', () => sparse),
    /invalid_input/,
  )
  await assert.rejects(
    engine.propose('emit(1);', () => [NaN]),
    /invalid_input/,
  )
  await assert.rejects(engine.propose('emit(invalid);', inputs), /invalid_program/)
  assert.equal(world.entities[0].state.current, 1800)
})

test('undo-like revision changes and untracked fact changes invalidate a preview', async () => {
  const { world, engine, edit } = setup()
  engine.grant(initialScope)
  const old = await engine.propose(plus, inputs)
  world.entities[0].state.current = 2000
  edit()
  world.entities[0].state.current = 1800
  edit()
  assert.throws(() => old.commit(() => {}), /stale_preview/)
  const next = await engine.propose(plus, inputs)
  world.entities[0].state.spacing = 200
  assert.throws(() => next.commit(() => {}), /stale_preview/)
})

test('target removal, replacement and action removal reject the retained proposal', async () => {
  for (const mutate of [
    (world: WorldSnapshot) => {
      world.entities.shift()
    },
    (world: WorldSnapshot) => {
      world.entities[0].instanceOf = 'asset://test/replacement@1'
    },
    (world: WorldSnapshot) => {
      world.entities[0].capabilities = ['raise']
    },
  ]) {
    const { world, engine } = setup()
    engine.grant(initialScope)
    const proposal = await engine.propose(plus, inputs)
    mutate(world)
    assert.throws(() => proposal.commit(() => {}), /stale_target/)
  }
})

test('revocation cancels running Wasm; a later request supersedes the prior worker', async () => {
  const { engine } = setup()
  engine.grant(initialScope)
  const loop = engine.propose('while (1) {} emit(1800);', inputs)
  setTimeout(() => engine.revoke(), 50)
  await assert.rejects(loop, /unauthorized/)
  engine.grant(initialScope)
  const first = engine.propose('while (1) {} emit(1800);', inputs)
  const outcome = first.then(
    () => 'resolved',
    (error: Error) => error.message,
  )
  const second = await engine.propose(plus, inputs)
  assert.match(await outcome, /stale_preview/)
  assert.equal(second.value, 1900)
  const third = await engine.propose('emit(in[0]);', inputs)
  assert.throws(() => second.commit(() => {}), /stale_preview/)
  third.commit(() => {})
})

test('same frozen mechanism can produce a different authorized action without changing code', async () => {
  const { world, engine } = setup()
  const scope = {
    ...initialScope,
    targetId: 'beta',
    action: 'raise',
    fields: ['spacing'],
    parameter: 'level',
    min: 0,
    max: 20,
    step: 1,
  }
  engine.grant(scope)
  const proposal = await engine.propose('emit(in[0] / 10);', ({ spacing }) => [Number(spacing)])
  assert.equal(proposal.value, 10)
  assert.throws(
    () =>
      proposal.commit(() => {
        throw Error('host failed')
      }),
    /host failed/,
  )
  assert.throws(() => proposal.commit(() => {}), /stale_preview/)
  assert.equal(world.entities[1].state.current, 1800)
})

test('the compiler bundle used in browsers has no Node imports', async () => {
  const result = await build({
    entryPoints: ['tools/capability-dev/compiler.ts'],
    platform: 'browser',
    bundle: true,
    format: 'esm',
    write: false,
  })
  assert.equal(result.errors.length, 0)
  assert.ok(!result.outputFiles[0].text.includes('node:'))
})

test('installed verified program returns cost through the same authorized proposal and child relation', async () => {
  const { world, engine, edit } = setup()
  world.entities.push({
    ...makeEntity('alpha--screen'),
    kind: 'screen',
    relations: [{ kind: 'partOf', targetId: 'alpha' }],
  })
  const pkg = await buildActionPackage({
    id: 'action-add',
    title: 'Add scalar',
    verbs: ['calculate'],
    entityKind: 'component',
    source: 'if (in[0] < 0) invalid; emit(in[0] + in[1]);',
    cases: [
      { input: [100, 200], expected: 300 },
      { input: [-1, 5], expected: 'invalid_input' },
    ],
  })
  const item: CapabilityItem = {
    definition: pkg.definition,
    artifact: pkg.artifact,
    verification: pkg.verification,
    binding: bindingFor(pkg.definition, 'alpha', 1),
  }
  engine.grant({ ...initialScope, targetId: 'alpha--screen' })
  const p = await engine.propose(item, inputs)
  assert.equal(p.value, 1900)
  p.commit((value) => {
    world.entities[2].state.current = value
    edit()
  })
  assert.equal(world.entities[2].state.current, 1900)
  const wrongOwner = { ...item, binding: bindingFor(pkg.definition, 'beta', 1) }
  await assert.rejects(engine.propose(wrongOwner, inputs), /unauthorized/)
  const forged = structuredClone(item)
  forged.verification!.cases[0].actualCost = 999
  forged.verification!.cases[0].expectedCost = 999
  await assert.rejects(engine.propose(forged, inputs), /worker_error:.*算例不符/)
})

test('package action commit rechecks the actual parent relation and owner applicability', async () => {
  const { world, engine } = setup()
  world.entities.push({
    ...makeEntity('alpha--screen'),
    kind: 'screen',
    relations: [{ kind: 'partOf', targetId: 'alpha' }],
  })
  const pkg = await buildActionPackage({
    id: 'action-relation',
    title: 'Read scalar',
    verbs: ['read'],
    entityKind: 'component',
    source: 'if (in[0] < 0) invalid; emit(in[0]);',
    cases: [
      { input: [1800], expected: 1800 },
      { input: [-1], expected: 'invalid_input' },
    ],
  })
  const item: CapabilityItem = {
    definition: pkg.definition,
    artifact: pkg.artifact,
    verification: pkg.verification,
    binding: bindingFor(pkg.definition, 'alpha', 1),
  }
  engine.grant({ ...initialScope, targetId: 'alpha--screen', fields: ['current'] })
  const proposal = await engine.propose(item, ({ current }) => [Number(current)])
  world.entities[2].relations = [{ kind: 'partOf', targetId: 'beta' }]
  assert.throws(() => proposal.commit(() => {}), /unauthorized/)
})
