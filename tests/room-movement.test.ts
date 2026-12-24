import test from 'node:test'
import assert from 'node:assert/strict'
import fixture from '../examples/optics/studio.json'
import { compileRoomKit } from '../src/composer/room-kit'
import { openScript } from '../src/spatial/script'
import { Workspace } from '../src/spatial/workspace'
import { batchArticleVersion, type BatchMacro } from '../src/spatial/batch'

function room(movement: { keepClear?: boolean; allowParts?: boolean } = {}) {
  const kit: any = structuredClone(fixture)
  delete kit.model
  kit.objects[0].fixed = true
  kit.objects[1].lockYaw = true
  kit.movement = movement
  return compileRoomKit(kit).project.script
}
const move = (id: string, x: number, z: number, yaw: number) => ({
  op: 'move' as const,
  id,
  pose: { x, z, yaw },
})

test('fixed and yaw-locked objects survive archive, undo and clear-aisle action', () => {
  const w = openScript(room())
  const sofa = structuredClone(w.state.layout.objects[0].pose)
  const lamp = structuredClone(w.state.layout.objects[1].pose)
  assert.throws(() => w.apply(move('i1', sofa.x + 0.5, sofa.z, sofa.yaw)), /固定/)
  assert.throws(() => w.apply(move('i1', sofa.x, sofa.z, sofa.yaw + 1)), /固定|锁定/)
  assert.throws(() => w.apply({ op: 'remove', id: 'i1' }), /固定/)
  assert.throws(() => w.apply(move('i2', lamp.x, lamp.z, lamp.yaw + 1)), /锁定/)
  w.apply(move('i2', lamp.x + 0.2, lamp.z, lamp.yaw))
  assert.equal(w.state.layout.objects[1].pose.x, lamp.x + 0.2)
  assert.equal(w.undo(), true)
  assert.deepEqual(w.state.layout.objects[1].pose, lamp)
  assert.equal(w.redo(), true)
  w.apply({ op: 'action', name: 'clearAisle' })
  assert.deepEqual(w.state.layout.objects[0].pose, sofa)
  assert.deepEqual(w.state.layout.objects[1].pose, lamp)
  const reopened = new Workspace(w.definition, JSON.parse(JSON.stringify(w.save())))
  assert.throws(() => reopened.apply(move('i1', sofa.x + 0.5, sofa.z, sofa.yaw)), /固定/)
})

test('clearance and part rules reject invalid states without mutation', () => {
  const w = openScript(room({ keepClear: true, allowParts: false }))
  const before = w.save()
  const sofa = w.state.layout.objects[0].pose
  const lamp = w.state.layout.objects[1].pose
  assert.throws(() => w.apply(move('i2', sofa.x, sofa.z, lamp.yaw)), /重叠|越界|通道/)
  assert.throws(() => w.apply(move('i2', -10, -10, lamp.yaw)), /重叠|越界|通道/)
  assert.throws(() =>
    w.apply({ op: 'drop', id: 'i1', index: 0, x: 2, z: 3, yaw: 0, flat: false, host: null }),
  )
  assert.deepEqual(w.save(), before)
  w.apply({ op: 'action', name: 'clearAisle' })
})

test('fixed and room-wide part rules prevent an otherwise valid disassembly', () => {
  const kit: any = structuredClone(fixture)
  delete kit.model
  kit.objects = [kit.objects[0]]
  const drop = {
    op: 'drop' as const,
    id: 'i1',
    index: 4,
    x: 1,
    z: 3.5,
    yaw: 0,
    flat: false,
    host: null,
  }
  const normal = openScript(compileRoomKit(kit).project.script)
  normal.apply(drop)
  assert.equal(normal.state.layout.parts.length, 1)
  kit.objects[0].fixed = true
  const fixed = openScript(compileRoomKit(kit).project.script)
  assert.throws(() => fixed.apply(drop), /固定/)
  delete kit.objects[0].fixed
  kit.movement = { allowParts: false }
  const noParts = openScript(compileRoomKit(kit).project.script)
  assert.throws(() => noParts.apply(drop), /不允许拆装/)
})

test('archive poisoning, restore and batch cannot override fixed placement', () => {
  const w = openScript(room({ keepClear: true }))
  const before = w.save()
  const poisoned: any = structuredClone(before)
  poisoned.world.layout.objects[0].pose.x += 0.5
  assert.throws(() => new Workspace(w.definition, poisoned), /固定/)
  const missing: any = structuredClone(before)
  missing.world.layout.objects.shift()
  assert.throws(() => new Workspace(w.definition, missing), /固定/)
  const article = w.definition.catalogue.find((a) => a.key === 'subject')!
  const batch: BatchMacro = {
    format: 'forma.batch/1',
    roles: {
      target: { key: article.key, articleVersion: batchArticleVersion(article), allow: ['move'] },
    },
    commands: [{ op: 'move', role: 'target', pose: { ...w.state.layout.objects[0].pose, x: 4 } }],
  }
  assert.throws(() => w.previewBatch(batch, { target: 'i1' }), /固定/)
  assert.deepEqual(w.save(), before)
  w.apply({
    op: 'install',
    tool: {
      title: '记忆',
      event: 'move',
      when: '1',
      action: 'remember',
      value: '0',
      unit: '',
      limit: 2,
      anchor: 'wall',
    },
  })
  const tid = w.state.tools.at(-1)!.id
  const lamp = w.state.layout.objects[1].pose
  w.apply(move('i2', lamp.x + 0.2, lamp.z, lamp.yaw))
  w.apply({ op: 'restore', tool: tid, at: 0 })
  assert.deepEqual(w.state.layout.objects[0].pose, before.world.layout.objects[0].pose)
  const badMemory: any = structuredClone(w.save())
  badMemory.world.tools.at(-1).memory[0].objects[0].pose.x += 0.5
  assert.throws(() => new Workspace(w.definition, badMemory), /固定/)
})

test('raw declarations reject pollution, and old defaults do not opt into constraints', () => {
  const input: any = structuredClone(fixture)
  delete input.model
  const old = openScript(compileRoomKit(input).project.script)
  assert.equal(old.definition.movement, undefined)
  assert.equal(old.definition.catalogue[0].fixedPose, undefined)
  input.movement = { keepClear: true, extra: true }
  assert.throws(() => compileRoomKit(input), /声明/)
  input.movement = { keepClear: 'yes' }
  assert.throws(() => compileRoomKit(input), /声明/)
  input.movement = { keepClear: true }
  input.objects[0].fixed = 'yes'
  assert.throws(() => compileRoomKit(input), /声明/)
  input.objects[0].fixed = true
  input.movement = JSON.parse('{"keepClear":true,"__proto__":{"allowParts":false}}')
  assert.throws(() => compileRoomKit(input), /不允许的键/)
})
