import test from 'node:test'
import assert from 'node:assert/strict'
import { AssetSession, type AssetBinding } from '../src/spatial/asset-session'
import type { SceneScript } from '../src/spatial/script'

const seat = { role: 'seat' as const, x: 0, y: 0.2, z: 0, w: 1.2, h: 0.4, d: 0.8, color: 0xaaaaaa }
const pillow = { role: 'pillow' as const, x: 0, y: 0.5, z: 0, w: 0.3, h: 0.2, d: 0.3, color: 0x555555 }
const script: SceneScript = {
  version: 1,
  definition: {
    space: 'test',
    room: { w: 6, d: 5, clearance: 0, route: [], obstacles: [] },
    uncertainty: 0,
    budgetFen: 2000000,
    catalogue: [{ key: 'a', name: 'same', priceFen: 100, parts: [seat, pillow, pillow] }],
  },
  changes: [],
}
const binding = (): AssetBinding => ({
  digest: 'v1',
  parts: [
    { key: 'seat', proxy: seat },
    { key: 'pillow-left', proxy: pillow },
    { key: 'pillow-right', proxy: pillow },
  ],
})
const reordered = (): AssetBinding => ({
  digest: 'v2',
  parts: [binding().parts[2], binding().parts[0], binding().parts[1]],
})
const pos = (x: number) => ({ x, z: 1, yaw: 0 })
const session = () => new AssetSession(script, { a: binding() })
function setup() {
  const s = session()
  s.apply({ op: 'add', key: 'a', pose: pos(1) })
  s.apply({ op: 'add', key: 'a', pose: pos(3) })
  s.apply({ op: 'basket', id: 'i1', include: true })
  s.apply({ op: 'basket', id: 'i2', include: true })
  s.apply({ op: 'drop', id: 'i1', index: 1, x: 3, z: 1, yaw: 0, flat: false, host: 'i2' })
  s.apply({
    op: 'install',
    tool: {
      title: 'memory',
      event: 'move',
      when: '1',
      action: 'remember',
      value: '0',
      unit: '',
      limit: 2,
      anchor: 'wall',
    },
  })
  s.apply({ op: 'move', id: 'i2', pose: pos(3.5) })
  return s
}
test('reorder by stable identity preserves owner, host, memories and history', async () => {
  const s = setup(),
    before = s.save()
  const p = await s.prepare('a', Promise.resolve(reordered()))
  assert.deepEqual(s.save(), before)
  assert.equal(p.state.layout.parts[0].index, 2)
  s.commit(p)
  assert.equal(s.workspace.state.layout.parts[0].index, 2)
  assert.equal(s.workspace.state.layout.parts[0].host, 'i2')
  assert.equal(s.workspace.state.layout.parts[0].id, 'i1')
  assert.equal(s.workspace.state.tools[0].memory[0].parts[0].index, 2)
  assert.equal(s.workspace.project().totalFen, 200)
  const piece = s.workspace.kernel.piece(s.workspace.state.layout, s.workspace.state.layout.parts[0])
  s.apply({ op: 'move', id: 'i2', pose: pos(4) })
  assert.ok(
    Math.abs(
      s.workspace.kernel.piece(s.workspace.state.layout, s.workspace.state.layout.parts[0]).x -
        piece.x -
        0.5,
    ) < 1e-8,
  )
  assert.equal(s.undo(), true)
  assert.equal(s.undo(), true)
  assert.equal(s.bindings.a.digest, 'v1')
  assert.equal(s.workspace.state.layout.parts[0].index, 1)
  assert.equal(s.redo(), true)
  assert.equal(s.bindings.a.digest, 'v2')
  assert.equal(s.redo(), true)
  assert.equal(s.workspace.state.layout.objects[1].pose.x, 4)
  const reopened = AssetSession.reopen(s.save())
  assert.deepEqual(reopened.save(), s.save())
})
test('rejects incompatible identities, digest equivocation and malformed saves atomically', async () => {
  const s = setup(),
    before = s.save()
  const duplicate = reordered()
  duplicate.parts[0].key = duplicate.parts[2].key
  await assert.rejects(s.prepare('a', Promise.resolve(duplicate)), /重复/)
  const missing = reordered()
  missing.parts.pop()
  await assert.rejects(s.prepare('a', Promise.resolve(missing)), /不兼容/)
  const recreated = reordered()
  recreated.parts[0].key = 'new'
  await assert.rejects(s.prepare('a', Promise.resolve(recreated)), /不兼容/)
  const changed = structuredClone(reordered())
  changed.parts[0].proxy.w = 0.4
  await assert.rejects(s.prepare('a', Promise.resolve(changed)), /不兼容/)
  const lying = reordered()
  lying.digest = 'v1'
  await assert.rejects(s.prepare('a', Promise.resolve(lying)), /摘要/)
  assert.deepEqual(s.save(), before)
  const bad = structuredClone(before)
  bad.save.dependencies = 'fake'
  assert.throws(() => AssetSession.reopen(bad), /规格/)
  const unknown = structuredClone(before) as any
  unknown.save.extra = 1
  assert.throws(() => AssetSession.reopen(unknown), /存档/)
  const version = structuredClone(before) as any
  version.format = 'forma.assets/9'
  assert.throws(() => AssetSession.reopen(version), /版本/)
})
test('stale ABA, replaced requests and external mutations cannot change committed state', async () => {
  const s = setup()
  let resolve!: (b: AssetBinding) => void
  const waiting = s.prepare(
    'a',
    new Promise((r) => {
      resolve = r
    }),
  )
  s.apply({ op: 'move', id: 'i2', pose: pos(4) })
  s.undo()
  resolve(reordered())
  await assert.rejects(waiting, /过期/)
  const stale = await s.prepare('a', Promise.resolve(reordered()))
  const fresh = await s.prepare('a', Promise.resolve(reordered()))
  assert.throws(() => s.commit(stale), /过期/)
  fresh.bindings.a.parts[0].key = 'tamper'
  ;(fresh.state.layout.parts[0] as any).index = 99
  s.commit(fresh)
  assert.equal(s.bindings.a.parts[0].key, 'pillow-right')
  assert.equal(s.workspace.state.layout.parts[0].index, 2)
  const detached = s.workspace
  detached.apply({ op: 'return', id: 'i1' })
  assert.equal(s.workspace.state.layout.parts.length, 1)
  const external = s.bindings
  external.a.digest = 'bad'
  assert.equal(s.bindings.a.digest, 'v2')
})

test('undo does not reuse instance identity and committed digests cannot be redefined', async () => {
  const s = session()
  s.apply({ op: 'add', key: 'a', pose: pos(1) })
  assert.equal(s.undo(), true)
  s.apply({ op: 'add', key: 'a', pose: pos(1) })
  assert.equal(s.workspace.state.layout.focus, 'i2')
  const p = await s.prepare('a', Promise.resolve(reordered()))
  s.commit(p)
  s.undo()
  const counterfeit = binding()
  counterfeit.digest = 'v2'
  await assert.rejects(s.prepare('a', Promise.resolve(counterfeit)), /摘要/)
})
