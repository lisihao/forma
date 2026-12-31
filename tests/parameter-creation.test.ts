import assert from 'node:assert/strict'
import test from 'node:test'
import world from '../examples/habitat/seaside-residence.world.json'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { openHabitat } from '../src/composer/habitat-session'
import { editAssemblyComponent } from '../src/world-planner/assembly'
import { parameterCreation, checkParameterCreation } from '../src/world-capabilities/parameter-creation'

test('creation carries a declared component and exact unit scale, rejects revision and object changes', async () => {
  const { spec } = await assembleAssets(parseWorldIR(structuredClone(world)))
  const second = structuredClone(spec.widgets![0])
  second.id = 'second'
  spec.widgets!.push(second)
  const session = openHabitat(spec).session
  const window = parameterCreation(session, 'villa', 'window', 'window_width')
  assert.equal(window.scale, 10)
  assert.equal(window.value, 7.9)
  assert.equal(window.unit, 'm')
  assert.equal(window.part, 'window')
  assert.equal(window.owner, 'villa')
  assert.throws(() => parameterCreation(session, 'villa', 'window', 'door_angle'), /stale_target/)
  const other = parameterCreation(session, 'second', 'sofa', 'sofa_width')
  assert.equal(other.owner, 'second')
  assert.equal(other.part, 'sofa')
  assert.equal(other.scale, 100)
  checkParameterCreation(window, session)
  editAssemblyComponent(session, 'second', 'sofa', { sofa_width: 3.5 })
  assert.throws(() => checkParameterCreation(window, session), /stale_preview/)
  const reopened = openHabitat(spec).session
  assert.throws(() => checkParameterCreation(other, reopened), /stale_preview/)
})
