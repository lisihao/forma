import assert from 'node:assert/strict'
import test from 'node:test'
import world from '../examples/habitat/co-built-home.world.json'
import { homeSchema } from '../plugins/world-co-built-home/config'
import { createHomeRegistry, executeAction, homeSlot, type ActionRequest } from '../src/world-query'
import {
  createHomeScene,
  queryPlacement,
  queryReach,
  querySlotMatrix,
  segmentHit,
  snapshotObstacles,
  visibility,
  type PlacementQuery,
  type Point,
  type SpatialScene,
} from '../src/world-spatial'

const config = homeSchema.parse(world.objects[0].config)
const keepsake = { asset: config.cartridges[0].reward, title: '星灯', glowing: true }
const registry = () => createHomeRegistry(config, keepsake)
function act(room: ReturnType<typeof registry>, request: ActionRequest) {
  const result = executeAction(room, request)
  if (result.status !== 'ok') assert.fail(result.reason)
  return result
}
function seated() {
  const room = registry()
  act(room, { target: 'reading_chair', action: 'approach' })
  act(room, { target: 'reading_chair', action: 'sit' })
  const snapshot = room.snapshot()
  const item = snapshot.entities.find((e) => e.id === 'window_keepsake')!
  const query: PlacementQuery = {
    itemId: item.id,
    itemBounds: item.bounds,
    hiddenFrom: snapshot.actor.at,
    discoverableWithin: { fromStation: snapshot.actor.at },
  }
  return { room, snapshot, scene: createHomeScene(snapshot), query }
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-10, a + ' != ' + b)
const station = (scene: SpatialScene, id: string) => scene.stations.find((s) => s.id === id)!

test('home stops, eye height and existing contact slots track real registry actions', () => {
  const room = registry()
  const scene = createHomeScene(room.snapshot())
  for (const target of [
    'study_desk',
    'window_shelf',
    'home_console',
    'reading_chair',
    'window_hook',
    'corner_plant',
    'turntable_player',
  ]) {
    act(room, { target, action: 'approach' })
    const { actor } = room.snapshot()
    assert.deepEqual(station(scene, actor.at).eye, actor.origin)
  }
  const { actor } = seated().snapshot
  assert.equal(actor.at, 'seated')
  assert.deepEqual(actor.origin, [0.82, 1.36, 1.52])
  assert.deepEqual(station(scene, 'seated').eye, actor.origin)
  for (const [slot, entity, surface] of [
    ['desk_cup_slot', 'desk_cup', 'study_desk'],
    ['desk_book_slot', 'desk_book', 'study_desk'],
    ['shelf_right', 'desk_cup', 'window_shelf'],
  ])
    assert.deepEqual(scene.slots.find((s) => s.id === slot)!.anchor, homeSlot(entity, surface))
  // A straight chair-to-desk edge would pass through the furniture footprint.
  const desk = scene.obstacles.find((b) => b.id === 'study_desk')!
  const atDeskHeight = (id: string): Point => {
    const [x, , z] = station(scene, id).position
    return [x, desk.center[1], z]
  }
  const crosses = (a: string, b: string) =>
    segmentHit({ from: atDeskHeight(a), to: atDeskHeight(b) }, desk)
  assert.ok(crosses('chair', 'desk'))
  for (const [a, b] of scene.edges!) assert.equal(crosses(a, b), undefined)
})

test('seated rays hit the rotated TV back face, then all nine rays clear within three graph hops', () => {
  const { scene, query } = seated()
  const result = queryPlacement(scene, query)
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.budget, { fromStation: 'seated', stepRule: 'graph-hops', maxSteps: 3 })
  assert.deepEqual(
    result.candidates.map((c) => c.id),
    ['desk_right', 'desk_front'],
  )
  const first = result.candidates[0]
  const { hidden, discoverableFrom } = first
  assert.equal(hidden.visible, false)
  assert.equal(hidden.ratio, 0)
  assert.equal(hidden.samples.length, 9)
  assert.ok(hidden.samples.every((s) => s.blockedBy.some((h) => h.id === 'home_console')))
  const hit = hidden.blockedBy[0]
  assert.equal(hit.id, 'home_console')
  assert.equal(hit.kind, 'screen')
  near(hit.t, 0.4670973853985588)
  const expected = [2.398789162647129, 1.224541758234418, 2.258013868929723]
  hit.hitPoint.forEach((v, i) => near(v, expected[i]))
  const [x, , z] = config.anchors.home_console
  near((hit.hitPoint[0] - x) * Math.sin(0.08) + (hit.hitPoint[2] - z) * Math.cos(0.08), -0.095 / 2)
  const reach = queryReach(scene, query.discoverableWithin, first.occupancy.target)
  assert.deepEqual(reach.discoverableFrom, discoverableFrom)
  assert.deepEqual(discoverableFrom.path, ['seated', 'chair', 'desk_corner'])
  near(discoverableFrom.pathLengthMeters, 2.265657271821472)
  assert.equal(discoverableFrom.hops, 2)
  assert.deepEqual(discoverableFrom.visibility.blockedBy, [])
  assert.equal(discoverableFrom.visibility.ratio, 1)
  assert.deepEqual(discoverableFrom.visibility.ray.from, [1.16, 1.48, 3.76])
  for (const c of result.candidates) {
    const discovery = c.discoverableFrom
    assert.ok(c.occupancy.available && discovery.hops <= 3)
    for (const s of discovery.path.slice(0, -1))
      assert.ok(visibility(scene.obstacles, station(scene, s).eye, c.occupancy.target).ratio < 1)
  }
  const repeated = queryPlacement(scene, { ...query, excludeIds: [first.id] })
  assert.deepEqual(repeated.candidates, [result.candidates[1]])
  assert.deepEqual(repeated.rejected.find((s) => s.id === first.id)?.reasons, ['excluded'])
  assert.deepEqual(repeated.candidates[0].discoverableFrom.path, [
    'seated',
    'chair',
    'desk_corner',
    'desk',
  ])
  near(repeated.candidates[0].discoverableFrom.pathLengthMeters, 4.605657271821472)
  // Supplying the same eye directly, or permuting scene declarations, has no effect on ranking or evidence.
  assert.deepEqual(
    queryPlacement(
      { ...scene, slots: [...scene.slots].reverse(), obstacles: [...scene.obstacles].reverse() },
      { ...query, hiddenFrom: [0.82, 1.36, 1.52] },
    ),
    result,
  )
})

test('the same book changes occupancy, occlusion and placements immediately, including after undo', () => {
  const { room, scene, query } = seated()
  const probe = (s: typeof scene) => {
    const rows = querySlotMatrix(s, query.itemBounds)
    const slot = (id: string) => rows.find((x) => x.slotId === id)!
    return {
      book: slot('desk_book_slot').occupancy.occupiedBy,
      shelf: slot('shelf_right').occupancy.occupiedBy,
      hook: slot('hook_slot').occupancy.occupiedBy,
      middle: slot('desk_middle').sight.find((v) => v.stationId === 'desk')!,
      shelfSight: slot('shelf_right').sight.find((v) => v.stationId === 'shelf')!,
      candidates: queryPlacement(s, query).candidates.map((c) => c.id),
    }
  }
  const before = probe(scene)
  assert.deepEqual(before.book, ['desk_book'])
  assert.deepEqual(before.shelf, [])
  assert.deepEqual(before.hook, ['window_keepsake'])
  assert.deepEqual(before.middle, { stationId: 'desk', ratio: 7 / 9, blockedBy: ['desk_book'] })
  assert.ok(!before.candidates.includes('desk_middle'))
  act(room, { target: 'reading_chair', action: 'stand' })
  act(room, { target: 'desk_book', action: 'approach' })
  const moved = act(room, {
    target: 'desk_book',
    action: 'move_to_surface',
    params: { surfaceId: 'window_shelf' },
  })
  const after = probe(createHomeScene(room.snapshot()))
  assert.deepEqual(after.book, [])
  assert.deepEqual(after.shelf, ['desk_book'])
  assert.deepEqual(after.middle, { stationId: 'desk', ratio: 1, blockedBy: [] })
  assert.deepEqual(before.shelfSight.blockedBy, [])
  assert.deepEqual(after.shelfSight.blockedBy, ['desk_book'])
  assert.ok(after.candidates.includes('desk_middle') && after.candidates.includes('desk_book_slot'))
  room.applyPatch(moved.inverse)
  assert.deepEqual(probe(createHomeScene(room.snapshot())), before)
})

test('every rejection is accounted for, and the smallest step or metre adjustment really works', () => {
  const { scene, query } = seated()
  const limited = (maxSteps: number, maxDistanceMeters?: number) =>
    queryPlacement(scene, {
      ...query,
      discoverableWithin: { fromStation: 'seated', maxSteps, maxDistanceMeters },
    })
  const one = limited(1)
  assert.equal(one.status, 'infeasible')
  assert.deepEqual(one.candidates, [])
  assert.equal(one.rejected.length, scene.slots.length)
  assert.ok(one.rejected.every((s) => s.reasons.length))
  assert.deepEqual(one.reasonCounts, { 'max-steps': 6, 'visible-from-origin': 2, occupied: 2 })
  assert.deepEqual(one.relaxations, [{ id: 'desk_right', changes: { maxSteps: 2 } }])
  assert.equal(limited(2).status, 'ok')
  const short = limited(3, 2)
  const min = short.relaxations[0].changes.maxDistanceMeters!
  near(min, 2.265657271821472)
  assert.equal(limited(3, min - 1e-6).status, 'infeasible')
  assert.equal(limited(3, min).status, 'ok')
  const excludeIds = queryPlacement(scene, query).candidates.map((c) => c.id)
  const excluded = queryPlacement(scene, { ...query, excludeIds })
  assert.equal(excluded.status, 'infeasible')
  assert.ok(excluded.relaxations.some((r) => r.changes.removeExclusion === excludeIds[0]))
  assert.ok(excluded.relaxations.some((r) => r.changes.allowMoving?.[0] === 'desk_book'))
  assert.deepEqual(
    queryPlacement(scene, { ...query, excludeIds, requireUnoccupied: false }).candidates[0].occupancy
      .occupiedBy,
    ['desk_book'],
  )
})

test('geometry follows live anchors and is bit-identical across presentation metadata', () => {
  const { snapshot, query, scene } = seated()
  const baseline = JSON.stringify(queryPlacement(scene, query))
  const changed = structuredClone(snapshot)
  Object.assign(changed, { appearance: 'other', style: 'cinema', lod: 4, fps: 5 })
  Object.assign(changed.actor, { skin: 'other', frameRate: 144 })
  for (const entity of changed.entities) Object.assign(entity, { style: 'glamour', lod: 0, frame: 99 })
  assert.equal(JSON.stringify(queryPlacement(createHomeScene(changed), query)), baseline)
  changed.entities.find((e) => e.id === 'home_console')!.position = [2.22, 1.28, 5]
  const shifted = queryPlacement(createHomeScene(changed), query)
  assert.ok(
    shifted.rejected.find((r) => r.id === 'desk_right')?.reasons.includes('visible-from-origin'),
  )
  assert.equal(JSON.stringify(queryPlacement(scene, query)), baseline)
})

test('a moved entry cannot create a walk edge through the desk, and support does not grant mobility', () => {
  const snapshot = registry().snapshot()
  const entry = (scene: SpatialScene) =>
    queryReach(scene, { fromStation: 'entry', maxSteps: 1 }).reachable.map((r) => r.stationId)
  assert.ok(entry(createHomeScene(snapshot)).includes('console'))
  snapshot.actor.origin = [3.05, 1.55, 4.5]
  assert.deepEqual(entry(createHomeScene(snapshot)), ['entry'])
  const cup = snapshot.entities.find((e) => e.id === 'desk_cup')!
  cup.relations = []
  const bodies = snapshotObstacles(snapshot)
  assert.ok(!bodies.find((o) => o.id === 'desk_lamp')!.movable)
  assert.equal(bodies.find((o) => o.id === cup.id)!.movable, true)
})
