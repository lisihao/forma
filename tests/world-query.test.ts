import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  readSnapshot,
  type ActionEffect,
  type SceneEntity,
  type WorldSnapshot,
} from '../src/world-query/schema'
import { queryWorld } from '../src/world-query/query'
import { AffordanceRegistry, executeAction, verifyAction } from '../src/world-query/executor'

const entity = (id: string, position: [number, number, number]): SceneEntity => ({
  id,
  instanceOf: 'asset://test/object@1',
  kind: 'vessel',
  labels: { zh: id, en: id },
  aliases: { zh: [], en: [] },
  tags: [],
  state: {},
  position,
  bounds: [1, 1, 1],
  relations: [],
  capabilities: [],
})
const fixture = (): WorldSnapshot => ({
  actor: { at: 'origin', origin: [0, 0, 0], reach: 2 },
  entities: [
    {
      ...entity('alpha', [1, 0, 0]),
      labels: { zh: '甲', en: 'Blue Cup' },
      aliases: { zh: ['杯'], en: ['Mug'] },
      tags: ['blue', 'ceramic'],
      state: { full: true },
      relations: [{ kind: 'beside', targetId: 'beta' }],
      capabilities: ['fill'],
    },
    { ...entity('beta', [3, 0, 0]), tags: ['blue'], state: { full: false }, capabilities: ['fill'] },
    { ...entity('gamma', [-1, 0, 0]), kind: 'lamp', tags: ['metal'] },
  ],
})
const ids = (world: WorldSnapshot, filter: Parameters<typeof queryWorld>[1] = {}) =>
  queryWorld(world, filter).map((e) => e.id)
const setup = () => {
  const registry = new AffordanceRegistry(fixture())
  registry.register({
    id: 'fill',
    title: 'Fill',
    params: z.object({ amount: z.number().positive() }),
    reach: true,
    precondition: ({ target }) =>
      target.state.full ? { status: 'precondition_failed', reason: 'full' } : undefined,
    effect: ({ target }, { amount }) => ({
      changes: [{ id: target.id, state: { ...target.state, full: true, amount } }],
    }),
  })
  return registry
}

test('snapshot schema rejects invalid identity, relations, fields and non-plain inputs', () => {
  const w = fixture()
  assert.deepEqual(readSnapshot(w), w)
  const first = w.entities[0]
  const invalidEntity = (change: Record<string, unknown>) => ({
    ...w,
    entities: [{ ...first, ...change }, ...w.entities.slice(1)],
  })
  for (const invalid of [
    { ...w, extra: 1 },
    invalidEntity({ instanceOf: 'asset://test/object' }),
    invalidEntity({ bounds: [0, 1, 1] }),
    invalidEntity({ state: { camera: 'wide' } }),
    invalidEntity({ appearance: {} }),
    invalidEntity({ id: 'beta' }),
    invalidEntity({ relations: [{ kind: 'beside', targetId: 'missing' }] }),
    invalidEntity({ relations: [{ kind: 'beside', targetId: 'alpha' }] }),
    invalidEntity({ relations: [...first.relations, ...first.relations] }),
    { ...w, actor: { ...w.actor, origin: [Infinity, 0, 0] } },
    { ...w, actor: Object.defineProperty({ ...w.actor }, 'hidden', { value: 1 }) },
  ])
    assert.throws(() => readSnapshot(invalid))
})

test('all selector filters combine; aliases normalize and relations match partial selectors', () => {
  const w = fixture()
  assert.deepEqual(ids(w, { id: 'alpha' }), ['alpha'])
  assert.deepEqual(ids(w, { text: 'ＣＵＰ' }), ['alpha'])
  assert.deepEqual(ids(w, { alias: 'ｍｕｇ' }), ['alpha'])
  assert.deepEqual(ids(w, { alias: 'cup' }), [])
  assert.deepEqual(ids(w, { kind: 'lamp' }), ['gamma'])
  assert.deepEqual(ids(w, { tags: ['blue', 'ceramic'] }), ['alpha'])
  assert.deepEqual(ids(w, { capability: 'fill' }), ['alpha', 'beta'])
  assert.deepEqual(ids(w, { state: { full: false } }), ['beta'])
  assert.deepEqual(ids(w, { relation: { kind: 'beside' } }), ['alpha'])
  assert.deepEqual(ids(w, { relation: { targetId: 'beta' } }), ['alpha'])
  assert.deepEqual(
    ids(w, { kind: 'vessel', tags: ['blue'], state: { full: true }, capability: 'fill' }),
    ['alpha'],
  )
  assert.deepEqual(ids(w, { kind: 'lamp', tags: ['blue'] }), [])
  assert.throws(() => queryWorld(w, { relation: {} }))
  assert.throws(() => queryWorld(w, { camera: 'wide' } as never))
})

test('near filters by distance, breaks ties by id, excludes anchor and enforces bounds', () => {
  const w = fixture()
  assert.deepEqual(ids(w, { near: { position: [0, 0, 0], radius: 3 } }), ['alpha', 'gamma', 'beta'])
  assert.deepEqual(ids(w, { near: { id: 'alpha', radius: 2 } }), ['beta', 'gamma'])
  assert.deepEqual(ids(w, { near: { id: 'missing', radius: 10 } }), [])
  assert.deepEqual(ids(w, { near: { position: [0, 0, 0], radius: 1 }, limit: 1 }), ['alpha'])
  assert.throws(() => queryWorld(w, { limit: 0 }))
  assert.throws(() => queryWorld(w, { limit: 33 }))
  const many = fixture()
  many.entities = Array.from({ length: 40 }, (_, i) =>
    entity(`item-${String(i).padStart(2, '0')}`, [i, 0, 0]),
  )
  assert.equal(queryWorld(many).length, 8)
  assert.equal(queryWorld(many, { limit: 32 }).length, 32)
})

test('query facts and registry snapshots are detached and omit rendering and aliases', () => {
  const w = fixture()
  const result = queryWorld(w)[0]
  assert.deepEqual(
    Object.keys(result).sort(),
    ['capabilities', 'id', 'instanceOf', 'kind', 'labels', 'position', 'relations', 'state'].sort(),
  )
  result.labels.en = 'changed'
  result.position[0] = 999
  result.relations.length = 0
  result.capabilities.push('other')
  assert.equal(w.entities[0].labels.en, 'Blue Cup')
  assert.equal(w.entities[0].position[0], 1)
  assert.equal(w.entities[0].relations.length, 1)
  assert.deepEqual(w.entities[0].capabilities, ['fill'])
  const registry = new AffordanceRegistry(w)
  registry.snapshot().entities[0].state.full = false
  assert.equal(registry.snapshot().entities[0].state.full, true)
})

test('verify and execute classify six outcomes without changing world on refusal', () => {
  const registry = setup()
  const before = registry.snapshot()
  const cases = [
    [{ target: { kind: 'vessel' }, action: 'fill', params: { amount: 1 } }, 'ambiguous'],
    [{ target: 'absent', action: 'fill', params: { amount: 1 } }, 'not_found'],
    [{ target: 'beta', action: 'fill', params: { amount: 1 } }, 'unreachable'],
    [{ target: 'gamma', action: 'fill', params: { amount: 1 } }, 'missing_capability'],
    [{ target: 'alpha', action: 'fill', params: { amount: 1 } }, 'precondition_failed'],
  ] as const
  for (const [request, status] of cases) {
    assert.equal(verifyAction(registry, request).status, status)
    assert.equal(executeAction(registry, request).status, status)
    assert.deepEqual(registry.snapshot(), before)
    assert.equal(registry.revision, 0)
  }
  const request = { target: 'beta', action: 'fill', params: { amount: 1 } }
  const reachable = fixture()
  reachable.actor.reach = 3
  const other = new AffordanceRegistry(reachable)
  other.register({
    id: 'fill',
    title: 'Fill',
    params: z.object({ amount: z.number() }),
    reach: true,
    effect: ({ target }, { amount }) => ({ changes: [{ id: target.id, state: { amount } }] }),
  })
  assert.equal(verifyAction(other, request).status, 'ok')
  assert.equal(other.revision, 0)
  const result = executeAction(other, request)
  assert.equal(result.status, 'ok')
  if (result.status === 'ok') {
    assert.equal(result.entity.id, 'beta')
    assert.deepEqual(
      result.changed.map((e) => e.id),
      ['beta'],
    )
    assert.equal(result.entity.state.amount, 1)
  }
})

test('strict action and parameter parsing rejects injected reach, limit and unknown parameters', () => {
  const registry = setup()
  for (const input of [
    { target: 'beta', action: 'fill', params: { amount: 1, reach: 100 } },
    { target: 'beta', action: 'fill', params: { amount: '1' } },
    { target: 'beta', action: 'fill', params: { amount: -1 } },
    { target: { kind: 'vessel', limit: 1 }, action: 'fill', params: { amount: 1 } },
    { target: 'beta', action: 'fill', reach: 100, params: { amount: 1 } },
  ])
    assert.equal(verifyAction(registry, input as never).status, 'precondition_failed')
  assert.equal(registry.revision, 0)
})

test('register and attach a new use to an existing entity at runtime', () => {
  const registry = setup()
  registry.attachAffordance('alpha', {
    id: 'inspect',
    title: 'Inspect',
    params: z.object({}),
    reach: false,
    effect: ({ target }) => ({
      changes: [{ id: target.id, state: { ...target.state, inspected: true } }],
    }),
  })
  assert.equal(registry.revision, 1)
  assert.deepEqual(ids(registry.snapshot(), { capability: 'inspect' }), ['alpha'])
  assert.equal(executeAction(registry, { target: 'alpha', action: 'inspect' }).status, 'ok')
  assert.equal(registry.snapshot().entities[0].state.inspected, true)
  assert.throws(() => registry.attachAffordance('alpha', 'inspect'))
  assert.throws(() => registry.attachAffordance('alpha', 'unknown'))
  assert.throws(() => registry.attachAffordance('missing', 'inspect'))
  assert.throws(() =>
    registry.register({
      id: 'inspect',
      title: 'Duplicate',
      params: z.object({}),
      reach: false,
      effect: () => ({ changes: [] }),
    }),
  )
})

test('multi-target changes and stance commit atomically, undo and redo restore full fields', () => {
  const registry = setup()
  registry.attachAffordance('alpha', {
    id: 'transfer',
    title: 'Transfer',
    params: z.object({}),
    reach: false,
    effect: (): ActionEffect => ({
      changes: [
        { id: 'alpha', state: { full: false, moved: true }, relations: [] },
        {
          id: 'beta',
          state: { full: true },
          position: [2, 0, 0],
          relations: [{ kind: 'beside', targetId: 'gamma' }],
        },
      ],
      stance: { at: 'beta', origin: [2, 0, 0] },
    }),
  })
  const original = registry.snapshot()
  const result = executeAction(registry, { target: 'alpha', action: 'transfer' })
  assert.equal(result.status, 'ok')
  if (result.status !== 'ok') return
  const changed = registry.snapshot()
  assert.deepEqual(
    result.changed.map((x) => x.id),
    ['alpha', 'beta'],
  )
  const redo = registry.applyPatch(result.inverse)
  assert.deepEqual(registry.snapshot(), original)
  registry.applyPatch(redo)
  assert.deepEqual(registry.snapshot(), changed)
  assert.throws(() => registry.applyPatch(result.inverse))
  assert.deepEqual(registry.snapshot(), changed)
})

test('invalid and stale patches never partially publish', () => {
  const registry = setup()
  const original = registry.snapshot()
  const invalid = {
    revision: 0,
    changes: [
      { id: 'alpha', state: { full: false } },
      { id: 'missing', state: { full: true } },
    ],
  }
  assert.throws(() => registry.applyPatch(invalid))
  assert.throws(() =>
    registry.applyPatch({
      revision: 0,
      changes: [{ id: 'alpha', relations: [{ kind: 'beside', targetId: 'missing' }] }],
    }),
  )
  assert.throws(() =>
    registry.applyPatch({ revision: 0, changes: [{ id: 'alpha', state: { camera: 'wide' } }] }),
  )
  assert.deepEqual(registry.snapshot(), original)
  assert.equal(registry.revision, 0)
  registry.applyPatch({ revision: 0, changes: [{ id: 'alpha', state: { full: false } }] })
  const current = registry.snapshot()
  assert.throws(() =>
    registry.applyPatch({ revision: 0, changes: [{ id: 'beta', state: { full: true } }] }),
  )
  assert.deepEqual(registry.snapshot(), current)
})

test('a single definition can be attached to multiple existing ids without sharing state', () => {
  const registry = setup()
  const mark = {
    id: 'mark',
    title: 'Mark',
    params: z.strictObject({}),
    reach: false,
    effect: ({ target }: { target: SceneEntity }) => ({
      changes: [{ id: target.id, state: { ...target.state, marked: true } }],
    }),
  }
  registry.attachAffordance('alpha', mark)
  registry.attachAffordance('beta', mark)
  assert.equal(executeAction(registry, { target: 'beta', action: 'mark' }).status, 'ok')
  assert.deepEqual(ids(registry.snapshot(), { state: { marked: true } }), ['beta'])
  assert.equal(registry.snapshot().entities.length, 3)
})

test('appearance, style, detail and scheduling are not accepted as semantic state or selectors', () => {
  for (const key of ['appearance', 'style', 'LOD', 'rAF', 'fps', 'frameRate']) {
    const w = fixture()
    w.entities[0].state[key] = 1
    assert.throws(() => readSnapshot(w))
    assert.throws(() => queryWorld(fixture(), { state: { [key]: 1 } }))
  }
  for (const value of ['anime', 'anime-code', 'vrm', 'turntable', 'splat-gnm', 'cinema', 'glamour']) {
    const w = fixture()
    w.entities[0].state.current = value
    assert.throws(() => readSnapshot(w))
  }
})
