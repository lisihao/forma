import test from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import world from '../examples/habitat/co-built-home.world.json'
import { homeConfig } from '../plugins/world-co-built-home/config'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat, saveHabitat } from '../src/composer/habitat-session'
import type { StudioSession } from '../src/composer/studio'
import { changeHome, runHomeAction, roomRegistry } from '../src/habitat/home-runtime'
import {
  bindingFor,
  capability,
  capabilityArchive,
  compatibleTargets,
  installCapability,
  installCapabilityPackage,
  listenForBook,
  type CapabilityPackage,
  removeCapability,
  runCapability,
  verifyCapabilityPackage,
} from '../src/world-capabilities'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { publicHub } from '../tools/world-compiler'
import { buildThirdPackage } from './world-capabilities-fixture.test'

const worldIR = parseWorldIR(world)
const view = (session: StudioSession) => readHabitat(session.current)
const archive = (session: StudioSession) => homeConfig(view(session).spec)!.capabilities
const id = buildThirdPackage().definition.id

async function room() {
  return openHabitat((await assembleAssets(worldIR, publicHub)).spec).session
}
function namedPackage(name: string) {
  const pkg = buildThirdPackage()
  pkg.definition.id = name
  pkg.verification.capabilityId = name
  return pkg
}
function cost(result: Awaited<ReturnType<typeof runCapability>>) {
  assert.equal(result.status, 'ok')
  return result.data.values[0]
}
function changedBytes() {
  const pkg = buildThirdPackage()
  const bytes = Buffer.from(pkg.artifact.wasmBase64, 'base64')
  bytes[bytes.length - 2] ^= 1
  pkg.artifact.wasmBase64 = bytes.toString('base64')
  return pkg
}

test('claimed approval cannot bypass Worker digest, positive case or counterexample verification', async () => {
  const badDigest = changedBytes()
  assert.equal(badDigest.verification.passed, true)
  await assert.rejects(verifyCapabilityPackage(badDigest))

  const badPositive = buildThirdPackage()
  badPositive.verification.cases[0].expectedCost = 999
  badPositive.verification.cases[0].actualCost = 999
  await assert.rejects(verifyCapabilityPackage(badPositive))

  const badCounterexample = buildThirdPackage()
  Object.assign(badCounterexample.verification.cases[1], { expectedStatus: 'infeasible' })
  badCounterexample.verification.cases[1].actualStatus = 'infeasible'
  await assert.rejects(verifyCapabilityPackage(badCounterexample))
})

test('the host checks the actual ABI even when a three-argument export would run in JS', async () => {
  const pkg = buildThirdPackage()
  const bytes = Buffer.from(pkg.artifact.wasmBase64, 'base64')
  // The second parameter is unused. Giving it type f32 leaves this module
  // valid and does not change either example, but violates the compute ABI.
  const signature = bytes.indexOf(Buffer.from([0x60, 3, 0x7f, 0x7f, 0x7f, 1, 0x7f]))
  assert.ok(signature >= 0)
  bytes[signature + 3] = 0x7d
  assert.ok(WebAssembly.validate(bytes))
  pkg.definition.digest = pkg.verification.digest = createHash('sha256').update(bytes).digest('hex')
  pkg.artifact.wasmBase64 = bytes.toString('base64')
  await assert.rejects(verifyCapabilityPackage(pkg), /ABI/)
})

test('an imported state trigger observes only published changes of its bound entity', async () => {
  const session = await room()
  const pkg: CapabilityPackage = namedPackage('local-light-wasm')
  pkg.definition.applicability = { entityKinds: ['light'], requiredTags: ['light'] }
  pkg.definition.triggers = ['entity-state-changed']
  await installCapabilityPackage(session, pkg, 'desk_lamp')
  const events: string[] = []
  let stop!: () => void
  const done = new Promise<void>((resolve, reject) => {
    stop = listenForBook(session, (result, id) => {
      if (result instanceof Error) return reject(result)
      events.push(id)
      resolve()
    })
  })
  assert.equal(runHomeAction(session, { target: 'desk_book', action: 'open_book' }).status, 'ok')
  await Promise.resolve()
  assert.equal(events.length, 0)
  assert.equal(runHomeAction(session, { target: 'desk_lamp', action: 'toggle_light' }).status, 'ok')
  const revision = session.revision
  await done
  assert.deepEqual(events, [pkg.definition.id])
  assert.equal(session.revision, revision)
  assert.equal(
    roomRegistry(view(session))
      .snapshot()
      .entities.find((e) => e.id === 'desk_lamp')?.state.on,
    false,
  )
  assert.ok(session.undo() && session.redo())
  assert.equal(events.length, 1)
  stop()
})

test('declared output format is checked against a real successful sample', async () => {
  const pkg = buildThirdPackage()
  pkg.definition.io.outputRule.minLength = 2
  pkg.definition.io.outputRule.maxLength = 2
  await assert.rejects(verifyCapabilityPackage(pkg))
  const badSample = buildThirdPackage()
  badSample.definition.samples.push({ key: 'bad', label: 'bad', values: [-2] })
  await assert.rejects(verifyCapabilityPackage(badSample))
})

test('a public sample named local stays distinct from private custom rows', async () => {
  const session = await room()
  const pkg = namedPackage('local-sample-wasm')
  pkg.definition.samples[0].key = 'local'
  await installCapabilityPackage(session, pkg, 'desk_cup')
  assert.equal(cost(await runCapability(session, pkg.definition.id, { dataset: 'local' })), 6)
  assert.equal(
    cost(await runCapability(session, pkg.definition.id, { dataset: 'local', rows: [9] })),
    18,
  )
  assert.deepEqual(capability(view(session), pkg.definition.id)?.instanceState.parameters, {
    dataset: 'local',
    rows: [9],
  })
})

test('binding respects entity kinds, IDs and every required tag', async () => {
  const session = await room()
  const pkg = buildThirdPackage()
  assert.ok(compatibleTargets(view(session), pkg.definition).some((e) => e.id === 'desk_cup'))
  assert.ok(!compatibleTargets(view(session), pkg.definition).some((e) => e.id === 'desk_book'))
  await assert.rejects(installCapabilityPackage(session, pkg, 'desk_book'))
  assert.equal(archive(session), undefined)
  const tagged = buildThirdPackage()
  Object.assign(tagged.definition.applicability, { requiredTags: ['a-nonexistent-tag'] })
  assert.deepEqual(compatibleTargets(view(session), tagged.definition), [])
  await assert.rejects(installCapabilityPackage(session, tagged, 'desk_cup'))
  assert.equal(archive(session), undefined)
})

test('mutation after validation cannot give changed bytes authority and duplicate install is refused', async () => {
  const session = await room()
  const validated = await verifyCapabilityPackage(buildThirdPackage())
  await assert.rejects(async () => {
    validated.artifact.wasmBase64 = changedBytes().artifact.wasmBase64
    await installCapabilityPackage(session, validated, 'desk_cup')
  })
  assert.equal(archive(session), undefined)
  const good = await verifyCapabilityPackage(buildThirdPackage())
  await installCapabilityPackage(session, good, 'desk_cup')
  const saved = session.save()
  await assert.rejects(installCapabilityPackage(session, good, 'desk_cup'))
  assert.deepEqual(session.save(), saved)
})

test('a changed session during Worker verification cannot publish an old installation', async () => {
  const session = await room()
  const pending = installCapabilityPackage(session, namedPackage('stale-pending-wasm'), 'desk_cup')
  const rejected = assert.rejects(pending)
  changeHome(session, { time: 'night' })
  await rejected
  assert.equal(homeConfig(view(session).spec)?.time, 'night')
  assert.equal(archive(session), undefined)
})

test('three programs can bind one target and uninstall independently with undo and redo', async () => {
  const session = await room()
  const names = ['first-cup-wasm', 'second-cup-wasm', 'third-cup-wasm']
  for (const name of names) await installCapabilityPackage(session, namedPackage(name), 'desk_cup')
  assert.equal(archive(session)?.items.length, 3)
  assert.equal(archive(session)?.targets.length, 1)
  assert.equal(cost(await runCapability(session, names[0], { dataset: 'local', rows: [7] })), 14)
  assert.equal(cost(await runCapability(session, names[1])), 6)
  assert.equal(cost(await runCapability(session, names[2])), 6)
  removeCapability(session, names[1])
  assert.equal(capability(view(session), names[1]), undefined)
  assert.equal(cost(await runCapability(session, names[0], { dataset: 'local', rows: [7] })), 14)
  assert.equal(cost(await runCapability(session, names[2])), 6)
  assert.ok(session.undo())
  assert.ok(capability(view(session), names[1]))
  assert.ok(session.redo())
  assert.equal(capability(view(session), names[1]), undefined)
})

test('portable archive supports new input and rejects changed artifact after reopen', async () => {
  const session = await room()
  installCapability(session, 'scheduler-wasm')
  installCapability(session, 'shelf-fit-wasm')
  await installCapabilityPackage(session, buildThirdPackage(), 'desk_cup')
  const saved = saveHabitat(session, 'co-built-home')
  const recipient = openHabitat(JSON.parse(JSON.stringify(saved))).session
  assert.equal(cost(await runCapability(recipient, id, { dataset: 'local', rows: [11] })), 22)
  assert.equal(cost(await runCapability(recipient, 'scheduler-wasm')), 5)
  assert.equal(cost(await runCapability(recipient, 'shelf-fit-wasm')), 10)

  const forged = view(recipient).spec
  delete forged.capabilityState
  const forgedWidget = forged.widgets!.find((w) => w.id === 'home_console')!
  const forgedConfig = homeConfig(forged)!
  const forgedItem = forgedConfig.capabilities!.items.find((entry) => entry.definition.id === id)!
  assert.ok(forgedItem.verification)
  forgedItem.verification.cases[0].expectedCost = 999
  forgedItem.verification.cases[0].actualCost = 999
  forgedWidget.config = JSON.parse(JSON.stringify(forgedConfig))
  const forgedSession = openHabitat(forged).session
  await assert.rejects(runCapability(forgedSession, id, { dataset: 'local', rows: [11] }))

  const corrupted = view(recipient).spec
  delete corrupted.capabilityState
  const widget = corrupted.widgets!.find((w) => w.id === 'home_console')!
  const config = homeConfig(corrupted)!
  const item = config.capabilities!.items.find((entry) => entry.definition.id === id)!
  assert.ok(item.artifact)
  item.artifact.wasmBase64 = changedBytes().artifact.wasmBase64
  widget.config = JSON.parse(JSON.stringify(config))
  // Rejecting at the codec boundary or at the first Worker invocation both fail closed.
  let reopened: StudioSession
  try {
    reopened = openHabitat(corrupted).session
  } catch {
    return
  }
  await assert.rejects(runCapability(reopened, id, { dataset: 'local', rows: [11] }))
})

test('archive accepts 16 distinct bindings and rejects a seventeenth', () => {
  const items = Array.from({ length: 17 }, (_, index) => {
    const pkg = namedPackage('capacity-' + index)
    return {
      definition: pkg.definition,
      artifact: pkg.artifact,
      verification: pkg.verification,
      binding: bindingFor(pkg.definition, 'desk_cup', 1),
    }
  })
  const targets = [{ id: 'desk_cup', generation: 1, present: true }]
  assert.equal(
    capabilityArchive.safeParse({ version: 1, items: items.slice(0, 16), targets }).success,
    true,
  )
  assert.equal(capabilityArchive.safeParse({ version: 1, items, targets }).success, false)
})
