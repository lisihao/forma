// Independent offline acceptance against the shipped room config and registry actions.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { tsImport } from 'tsx/esm/api'
import world from '../examples/habitat/co-built-home.world.json' with { type: 'json' }

const { createHomeRegistry, executeAction } = await tsImport(
  '../src/world-query/index.ts',
  import.meta.url,
)
const { createHomeScene, queryPlacement, querySlotMatrix, queryReach, visibility } = await tsImport(
  '../src/world-spatial/index.ts',
  import.meta.url,
)
const config = world.objects.find((o) => o.id === 'home_console').config
const reward = { asset: config.cartridges[0].reward, title: '星灯', glowing: true }

function act(room, target, action, params) {
  const result = executeAction(room, { target, action, params })
  assert.equal(result.status, 'ok', result.reason)
  return result
}
function seated(style) {
  const room = createHomeRegistry({ ...config, style }, reward)
  act(room, 'reading_chair', 'approach')
  act(room, 'reading_chair', 'sit')
  return room
}
const room = seated(config.style)
const snapshot = room.snapshot()
const item = snapshot.entities.find((e) => e.id === 'window_keepsake')
assert.deepEqual(item.bounds, [0.3, 0.5, 0.3])
assert.deepEqual(snapshot.actor.origin, [0.82, 1.36, 1.52])
assert.equal(snapshot.actor.at, 'seated')
const scene = createHomeScene(snapshot)
const query = {
  itemId: item.id,
  itemBounds: item.bounds,
  hiddenFrom: snapshot.actor.at,
  discoverableWithin: { fromStation: snapshot.actor.at, maxSteps: 3 },
}
const result = queryPlacement(scene, query)
assert.equal(result.status, 'ok')
assert.equal(result.candidates.length + result.rejected.length, scene.slots.length)
const first = result.candidates[0]
const alternate = queryPlacement(scene, { ...query, excludeIds: [first.id] })
assert.equal(alternate.status, 'ok')
const second = alternate.candidates[0]
assert.notEqual(first.id, second.id)
assert.ok(alternate.rejected.find((row) => row.id === first.id).reasons.includes('excluded'))
const station = (id) => scene.stations.find((s) => s.id === id)
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' != ' + b)
function prove(candidate) {
  const { hidden, occupancy, discoverableFrom: found } = candidate
  assert.ok(occupancy.available)
  assert.equal(hidden.visible, false)
  assert.equal(hidden.ratio, 0)
  assert.equal(hidden.samples.length, 9)
  assert.ok(hidden.samples.every((s) => s.blockedBy.some((h) => h.id === 'home_console')))
  const hit = hidden.blockedBy[0]
  assert.equal(hit.id, 'home_console')
  assert.deepEqual(hidden.ray.from, snapshot.actor.origin)
  // Independently solve the plane of the back face authored in console.ts.
  const [x, , z] = config.anchors.home_console
  const plane = ([px, , pz]) => (px - x) * Math.sin(0.08) + (pz - z) * Math.cos(0.08)
  const { from, to } = hidden.ray
  const t = (-0.095 / 2 - plane(from)) / (plane(to) - plane(from))
  near(hit.t, t)
  from.forEach((v, i) => near(hit.hitPoint[i], v + (to[i] - v) * t))
  const reach = queryReach(scene, query.discoverableWithin, occupancy.target)
  assert.deepEqual(reach.discoverableFrom, found)
  assert.equal(reach.stepRule, 'graph-hops')
  assert.equal(found.hops, found.path.length - 1)
  assert.ok(found.hops > 0 && found.hops <= 3)
  assert.equal(found.path[0], snapshot.actor.at)
  assert.equal(found.path.at(-1), found.stationId)
  let metres = 0
  for (let i = 1; i < found.path.length; i++) {
    const prev = station(found.path[i - 1]),
      next = station(found.path[i])
    assert.ok(
      scene.edges.some(
        ([a, b]) => (prev.id === a && next.id === b) || (prev.id === b && next.id === a),
      ),
    )
    metres += Math.hypot(...prev.position.map((v, j) => v - next.position[j]))
    assert.ok(visibility(scene.obstacles, prev.eye, occupancy.target).ratio < 1)
  }
  near(found.pathLengthMeters, metres)
  assert.equal(found.visibility.ratio, 1)
  assert.ok(found.visibility.samples.every((s) => !s.blockedBy.length))
  assert.deepEqual(found.visibility.ray.from, station(found.stationId).eye)
  return {
    id: candidate.id,
    anchor: candidate.anchor,
    seated: { ratio: hidden.ratio, ray: hidden.ray, hit },
    path: found.path,
    hops: found.hops,
    pathLengthMeters: found.pathLengthMeters,
    discoverableFrom: {
      stationId: found.stationId,
      ratio: found.visibility.ratio,
      ray: found.visibility.ray,
      blockedBy: found.visibility.blockedBy,
    },
  }
}
const positions = [prove(first), prove(second)]

const different = seated('glamour').snapshot()
Object.assign(different, { style: 'glamour', lod: 5, frame: 300, fps: 12 })
Object.assign(different.actor, { skin: 'alternate', appearance: 'alternate' })
for (const e of different.entities) Object.assign(e, { lod: 0, frameRate: 120 })
const bytes = JSON.stringify(result)
assert.equal(JSON.stringify(queryPlacement(createHomeScene(different), query)), bytes)
const digest = createHash('sha256').update(bytes).digest('hex')

const limited = (maxSteps) =>
  queryPlacement(scene, { ...query, discoverableWithin: { fromStation: 'seated', maxSteps } })
const impossible = limited(1)
assert.equal(impossible.status, 'infeasible')
assert.equal(impossible.rejected.length, scene.slots.length)
assert.ok(impossible.rejected.every((r) => r.reasons.length))
assert.deepEqual(impossible.reasonCounts, { 'max-steps': 6, occupied: 2, 'visible-from-origin': 2 })
assert.deepEqual(impossible.relaxations, [
  { id: first.id, changes: { maxSteps: first.discoverableFrom.hops } },
])
const relaxed = impossible.relaxations[0].changes.maxSteps
assert.equal(limited(relaxed - 1).status, 'infeasible')
assert.equal(limited(relaxed).status, 'ok')

function inspect(current) {
  const rows = querySlotMatrix(current, item.bounds)
  const row = (id) => rows.find((r) => r.slotId === id)
  return {
    oldSlot: row('desk_book_slot').occupancy.occupiedBy,
    newSlot: row('shelf_right').occupancy.occupiedBy,
    middle: row('desk_middle').sight.find((s) => s.stationId === 'desk'),
    shelf: row('shelf_right').sight.find((s) => s.stationId === 'shelf'),
    legal: queryPlacement(current, query).candidates.map((c) => c.id),
  }
}
const before = inspect(scene)
act(room, 'reading_chair', 'stand')
act(room, 'desk_book', 'approach')
const moved = act(room, 'desk_book', 'move_to_surface', { surfaceId: 'window_shelf' })
const after = inspect(createHomeScene(room.snapshot()))
assert.deepEqual(before.oldSlot, ['desk_book'])
assert.deepEqual(before.newSlot, [])
assert.deepEqual(after.oldSlot, [])
assert.deepEqual(after.newSlot, ['desk_book'])
assert.deepEqual(before.middle.blockedBy, ['desk_book'])
assert.equal(before.middle.ratio, 7 / 9)
assert.equal(after.middle.ratio, 1)
assert.deepEqual(after.shelf.blockedBy, ['desk_book'])
assert.ok(!before.legal.includes('desk_middle') && after.legal.includes('desk_middle'))
room.applyPatch(moved.inverse)
assert.deepEqual(inspect(createHomeScene(room.snapshot())), before)
console.log(
  JSON.stringify(
    {
      status: 'ok',
      budget: result.budget,
      positions,
      excluded: first.id,
      replacement: second.id,
      book: { before, after, undoVerified: true },
      constrained: {
        status: impossible.status,
        rejected: impossible.rejected.map(({ id, reasons }) => ({ id, reasons })),
        reasonCounts: impossible.reasonCounts,
        relaxations: impossible.relaxations,
      },
      presentation: { byteIdentical: true, sha256: digest },
    },
    null,
    2,
  ),
)
