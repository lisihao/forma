import assert from 'node:assert/strict'
import test from 'node:test'
import world from '../examples/habitat/seaside-residence.world.json'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { publicHub } from '../tools/world-compiler'
import { openHabitat, saveHabitat } from '../src/composer/habitat-session'
import { readHabitat } from '../src/composer/habitat'
import { componentSnapshot } from '../src/world-query/components'
import { editAssemblyComponent } from '../src/world-planner/assembly'
import { buildActionPackage } from '../src/world-capabilities/parametric-package'
import { authorizeParameter } from '../src/world-capabilities/authorized-binding'
import { readArchive } from '../src/world-capabilities/targets'
import { buildWorldProjection } from '../src/world-capabilities/package-contract'
import { installCapabilityPackage } from '../src/world-capabilities/runtime'

// A new, externally supplied algorithm compiled by the A1 compiler. No model
// inference is claimed. Both verification and execution use the real Worker.
test('independent objects require separate grants, reuse bytes, and reject revoked previews', async () => {
  const { spec } = await assembleAssets(parseWorldIR(structuredClone(world)), publicHub)
  const second = structuredClone(spec.widgets![0])
  second.id = 'villa_two'
  spec.widgets!.push(second)
  const { session } = openHabitat(spec)
  const pkg = await buildActionPackage({
    id: 'increment-wasm',
    title: 'Increment',
    verbs: ['increment'],
    entityKind: 'assembly',
    source: 'if (n == 0) { missing; } if (in[0] < 0) { invalid; } emit(in[0] + 1);',
    cases: [
      { input: [20], expected: 21 },
      { input: [-1], expected: 'invalid_input' },
    ],
  })
  const value = (id: string) =>
    componentSnapshot(readHabitat(session.current).spec).entities.find((e) => e.id === id + '--window')!
      .state.window_width
  const grant = () => authorizeParameter(session, pkg, 'villa', 'window', 'window_width', 10, ['value'])
  const first = await grant()
  const preview = await first.preview()
  assert.equal(value('villa'), 7.9)
  assert.equal(preview.value, 8)
  preview.accept()
  first.revoke()
  assert.equal(value('villa'), 8)
  assert.equal(value('villa_two'), 7.9)
  const other = await authorizeParameter(session, pkg, 'villa_two', 'window', 'window_width', 10, [
    'value',
  ])
  assert.equal(other.digest, first.digest)
  const denied = await other.preview()
  other.revoke()
  assert.throws(() => denied.accept(), /unauthorized|stale_preview/)
  denied.cancel()
  assert.equal(value('villa_two'), 7.9)
  const again = await authorizeParameter(session, pkg, 'villa_two', 'window', 'window_width', 10, [
    'value',
  ])
  const accepted = await again.preview()
  accepted.accept()
  again.revoke()
  assert.equal(value('villa_two'), 8)
  const entries = readArchive(readHabitat(session.current).spec)!.items
  assert.equal(entries.length, 2)
  assert.equal(entries[0].artifact!.wasmBase64, entries[1].artifact!.wasmBase64)
  assert.equal(session.undo(), true)
  assert.equal(value('villa_two'), 7.9)
  assert.equal(session.redo(), true)
  assert.equal(value('villa_two'), 8)
  const reopened = openHabitat(
    JSON.parse(JSON.stringify(saveHabitat(session, 'coastal-valley'))),
  ).session
  assert.equal(
    componentSnapshot(readHabitat(reopened.current).spec).entities.find(
      (e) => e.id === 'villa_two--window',
    )!.state.window_width,
    8,
  )
  const staleGrant = await authorizeParameter(session, pkg, 'villa_two', 'window', 'window_width', 10, [
    'value',
  ])
  const stale = await staleGrant.preview()
  session.cancel()
  editAssemblyComponent(session, 'villa_two', 'window', { window_width: 8.2 })
  assert.throws(() => stale.accept(), /stale_preview/)
  assert.equal(value('villa_two'), 8.2)
  staleGrant.revoke()
  const bad = structuredClone(pkg)
  bad.definition.applicability.entityKinds = ['other']
  const badGrant = await authorizeParameter(session, bad, 'villa', 'window', 'window_width', 10, [
    'value',
  ])
  await assert.rejects(badGrant.preview(), /unauthorized/)
})

test('A1 projection and package installation use the generic assembly world', async () => {
  const { spec } = await assembleAssets(parseWorldIR(structuredClone(world)), publicHub)
  const session = openHabitat(spec).session
  const view = readHabitat(session.current)
  const projection = buildWorldProjection(
    view,
    { prompt: 'adjust a parameter', targetId: 'villa' },
    { worldRevision: session.revision },
  )
  assert.equal(projection.target?.kind, 'assembly')
  const pkg = await buildActionPackage({
    id: 'generic-wasm',
    title: 'Increment',
    verbs: ['increment'],
    entityKind: 'assembly',
    source: 'if (n == 0) { missing; } if (in[0] < 0) { invalid; } emit(in[0] + 1);',
    cases: [
      { input: [2], expected: 3 },
      { input: [-1], expected: 'invalid_input' },
    ],
  })
  await installCapabilityPackage(session, pkg, 'villa')
  assert.equal(
    readArchive(readHabitat(session.current).spec)?.items[0].definition.digest,
    pkg.definition.digest,
  )
})
