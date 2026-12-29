import test from 'node:test'
import assert from 'node:assert/strict'
import world from '../examples/habitat/co-built-home.world.json'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat } from '../src/composer/habitat-session'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import {
  buildWorldProjection,
  capabilityPackageSchema,
  decodeWasm,
  worldProjectionSchema,
} from '../src/world-capabilities/package-contract'
import { publicHub } from '../tools/world-compiler'
import { buildThirdPackage } from './world-capabilities-fixture.test'
import { installCapabilityPackage, runCapability } from '../src/world-capabilities/runtime'

test('package validates identity, positive and refusal cases, and canonical bounded bytes', () => {
  const original = buildThirdPackage()
  assert.equal(capabilityPackageSchema.safeParse(original).success, true)
  for (const alter of [
    (p: ReturnType<typeof buildThirdPackage>) => {
      p.verification.digest = 'b'.repeat(64)
    },
    (p: ReturnType<typeof buildThirdPackage>) => {
      p.verification.cases[1].expectedStatus = 'ok'
    },
    (p: ReturnType<typeof buildThirdPackage>) => {
      p.verification.cases[0].passed = false
    },
    (p: ReturnType<typeof buildThirdPackage>) => {
      p.artifact.wasmBase64 = 'AB=='
    },
    (p: ReturnType<typeof buildThirdPackage>) => {
      p.artifact.wasmBase64 = ''
    },
    (p: ReturnType<typeof buildThirdPackage>) => {
      p.definition.budget.timeoutMs = 5001
    },
  ]) {
    const candidate = structuredClone(original)
    alter(candidate)
    assert.equal(capabilityPackageSchema.safeParse(candidate).success, false)
  }
  assert.throws(() => decodeWasm('A'.repeat(65540)))
  assert.deepEqual([...decodeWasm('AA==')], [0])
})

test('projection selects public entity facts and omits private state without reading it', async () => {
  const { spec } = await assembleAssets(parseWorldIR(world), publicHub)
  const session = openHabitat(spec).session
  const pkg = buildThirdPackage()
  await installCapabilityPackage(session, pkg, 'desk_cup')
  await runCapability(session, pkg.definition.id, { dataset: 'local', rows: [7193728] })
  const view = readHabitat(session.current)
  Object.assign(view.spec, {
    apiKey: 'private-credential-sentinel',
    sharedMemory: 'private-memory-sentinel',
    earned: ['private-earned-sentinel'],
    wardrobe: ['private-wardrobe-sentinel'],
  })
  const projection = buildWorldProjection(
    view,
    {
      prompt: '计算公开样例',
      targetId: 'desk_book',
      samples: [{ key: 'public', label: '公开', values: [1, 2] }],
    },
    { worldRevision: 9, capturedAt: '2026-12-29T00:00:00.000Z' },
  )
  assert.equal(projection.target?.id, 'desk_book')
  assert.deepEqual(projection.installedCapabilities, [
    {
      id: pkg.definition.id,
      version: pkg.definition.version,
      digest: pkg.definition.digest,
      targetId: 'desk_cup',
      targetGeneration: 1,
      verbs: pkg.definition.verbs,
    },
  ])
  assert.ok(
    projection.entities.find((e) => e.id === 'desk_cup')?.capabilities.includes(pkg.definition.id),
  )
  assert.equal(buildWorldProjection(view, { prompt: 'unknown', targetId: 'not_here' }).target, null)
  assert.equal(projection.worldRevision, 9)
  assert.equal(projection.entities.find((e) => e.id === 'desk_book')?.state.open, false)
  assert.equal(worldProjectionSchema.safeParse(projection).success, true)
  assert.doesNotMatch(
    JSON.stringify(projection),
    /apiKey|sharedMemory|earned|wardrobe|capabilityState|private-|7193728|14387456|wasmBase64|counterexample|lastResult|instanceState/,
  )
  assert.equal(
    worldProjectionSchema.safeParse({
      ...projection,
      entities: [{ ...projection.entities[0], state: { apiKey: 'x' } }],
    }).success,
    false,
  )
  assert.deepEqual(
    buildWorldProjection(view, { prompt: 'hello' }),
    buildWorldProjection(view, { prompt: 'hello' }),
  )
})
