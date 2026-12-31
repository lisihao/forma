import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  requireRoute,
  reuseGoal,
  referenceCases,
  inspectArchive,
  type Evidence,
} from '../tools/acceptance/forma-first'

const observations: Evidence[] = referenceCases.map((r) => ({
  input: r.key,
  route: 'asset',
  origin: 'asset_reuse',
  authored: 'none',
  carrier: 'browser',
  calls: 0,
}))

test('only independent inputs from the declared runtime and route are eligible', () => {
  requireRoute(reuseGoal, observations)
  const [a, b] = observations
  assert.throws(() => requireRoute(reuseGoal, [a, a]), /second input/)
  assert.throws(() => requireRoute(reuseGoal, [a, { ...b, route: 'standalone' }]), /outside Forma/)
  assert.throws(() => requireRoute(reuseGoal, [{ ...a, route: 'photo-solid' }, b]), /relief/)
  assert.throws(() => requireRoute(reuseGoal, [a, { ...b, origin: 'fixed_replay' }]), /provenance/)
  assert.throws(
    () =>
      requireRoute(
        { ...reuseGoal, device: 'physical' },
        observations.map((e) => ({ ...e, carrier: 'emulated' })),
      ),
    /unverified device/,
  )
  assert.throws(() => inspectArchive(referenceCases[0], '<p>passed</p>'), /missing Forma archive/)
})

test('retrieval, a presentation-only model, or a script cannot qualify as AI generated geometry', () => {
  const generation = { ...reuseGoal, purpose: 'generate' as const }
  assert.throws(() => requireRoute(generation, observations), /generated geometry/)
  const real: Evidence[] = observations.map((e) => ({
    ...e,
    route: 'sculta',
    origin: 'real_model',
    authored: 'geometry',
    calls: 1,
  }))
  for (const bad of [
    { authored: 'presentation' },
    { calls: 0 },
    { origin: 'human_supplied' },
    { origin: 'fixed_replay' },
    { origin: 'local_rule' },
    { route: 'asset' },
  ] as const) {
    assert.throws(
      () => requireRoute(generation, [real[0], { ...real[1], ...bad }]),
      /generated geometry/,
    )
  }
  const relief = real.map((e) => ({ ...e, route: 'photo-solid' as const }))
  assert.throws(() => requireRoute(generation, relief), /relief/)
  requireRoute({ ...generation, output: 'relief' }, relief)
})
