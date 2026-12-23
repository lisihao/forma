import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AssetSession, type AssetBinding } from '../src/spatial/asset-session'
import type { SceneScript } from '../src/spatial/script'

const part = { role: 'module' as const, x: 0, y: 0.2, z: 0, w: 0.4, h: 0.4, d: 0.4, color: 0x345678 }
const script: SceneScript = {
  version: 1,
  definition: {
    space: 'test',
    room: { w: 4, d: 4, obstacles: [], route: [], clearance: 0 },
    budgetFen: 1000,
    uncertainty: 0,
    catalogue: [{ key: 'object', name: 'Object', priceFen: 100, parts: [part] }],
  },
  changes: [{ op: 'add', key: 'object', pose: { x: 1, z: 1, yaw: 0 } }],
}
const asset = (digest: string): AssetBinding => ({ digest, parts: [{ key: 'stable', proxy: part }] })

test('preview projection is isolated and cannot be read after session advances', async () => {
  const session = new AssetSession(script, { object: asset('one') })
  const preview = await session.prepare('object', Promise.resolve(asset('two')))
  const projected = session.previewWorkspace(preview)
  projected.apply({ op: 'move', id: 'i1', pose: { x: 3, z: 3, yaw: 0 } })
  assert.equal(session.previewWorkspace(preview).state.layout.objects[0].pose.x, 1)
  assert.equal(session.workspace.state.layout.objects[0].pose.x, 1)
  session.apply({ op: 'move', id: 'i1', pose: { x: 2, z: 2, yaw: 0 } })
  assert.throws(() => session.previewWorkspace(preview), /过期/)
  assert.throws(() => session.commit(preview), /过期/)
})
