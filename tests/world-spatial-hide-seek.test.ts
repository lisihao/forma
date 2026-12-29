import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../plugins/index.ts'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat } from '../src/composer/habitat-session'
import {
  hideKeepsake,
  nightLaw,
  revealKeepsake,
  roomRegistry,
  runHomeAction,
} from '../src/habitat/home-runtime'
import { assembleWorld, recompileWorld } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import {
  observeKeepsakeFromStation,
  parseHideConstraint,
  planHideKeepsake,
} from '../src/world-spatial'
import { publicHub } from '../tools/world-compiler'

async function homeWithStarLantern() {
  const ir = parseWorldIR(
    JSON.parse(readFileSync('examples/habitat/co-built-home.world.json', 'utf8')),
  )
  const assembled = await assembleWorld(
    ir,
    async () => {
      throw Error('unexpected Sculta build')
    },
    publicHub,
  )
  const nextIr = structuredClone(ir)
  nextIr.objects.push({
    kind: 'asset',
    id: 'window_hook',
    asset: 'asset://forma/star-lantern@1',
    position: [0, 0],
  })
  nextIr.laws.push({ ...nightLaw })
  const withLantern = await recompileWorld(parseWorldIR(nextIr), assembled.spec, undefined, publicHub)
  return openHabitat(withLantern.spec).session
}

test('single window_keepsake hide-and-seek preserves night rule, avoids repeats, reacts to moved objects and relaxes honestly', async () => {
  const session = await homeWithStarLantern()
  const initialView = readHabitat(session.current)
  assert.ok(initialView.spec.widgets?.some((w) => w.id === 'window_hook' && w.asset))
  assert.ok(initialView.spec.envBindings.some((b) => b.id === nightLaw.id))

  // Parse structured constraints from natural text.
  const constraints = parseHideConstraint('坐着看不见、三步内能找到、不重复上次位置')
  assert.deepEqual(constraints, { hiddenFromSeated: true, maxSteps: 3, excludeLastSpot: true })

  // Round 1: hidden from seated (0/9 blocked by home_console), discoverable in <= 3 steps.
  const r1 = planHideKeepsake(roomRegistry(initialView).snapshot(), {
    ...constraints,
    requireUnoccupied: true,
  })
  assert.equal(r1.status, 'ok')
  if (r1.status !== 'ok') return
  const spot1 = r1.candidates[0].id
  assert.equal(spot1, 'desk_right')

  hideKeepsake(session, spot1 as never)
  const hiddenView = readHabitat(session.current)
  const hiddenSnap = roomRegistry(hiddenView).snapshot()
  const hookWhileHidden = hiddenSnap.entities.find((e) => e.id === 'window_hook')!
  const lanternsWhileHidden = hiddenSnap.entities.filter((e) => e.kind === 'keepsake')
  assert.equal(lanternsWhileHidden.length, 1, 'must keep a single window_keepsake instance')
  assert.equal(hookWhileHidden.state.occupied, false)
  assert.equal(lanternsWhileHidden[0].state.hidden, true)
  assert.equal(lanternsWhileHidden[0].relations[0].targetId, 'study_desk')

  const seatedObs = observeKeepsakeFromStation(hiddenSnap, 'seated', spot1)
  assert.equal(seatedObs.visibility.state, 'hidden')
  assert.equal(seatedObs.visibility.ratio, 0)
  assert.equal(seatedObs.visibility.blockedBy[0]?.id, 'home_console')

  const cornerObs = observeKeepsakeFromStation(hiddenSnap, 'desk_corner', spot1)
  assert.equal(cornerObs.visibility.state, 'visible')
  assert.equal(cornerObs.visibility.ratio, 1)
  assert.equal(cornerObs.hopsFromSeated, 2)

  // Find & restore same lantern; night rule remains intact and last spot is remembered.
  revealKeepsake(session, true)
  const restoredView = readHabitat(session.current)
  assert.ok(restoredView.spec.envBindings.some((b) => b.id === nightLaw.id))
  const restoredSnap = roomRegistry(restoredView).snapshot()
  assert.equal(restoredSnap.entities.find((e) => e.id === 'window_hook')?.state.occupied, true)
  assert.equal(
    restoredSnap.entities.find((e) => e.id === 'window_keepsake')?.relations[0].targetId,
    'window_hook',
  )

  // Round 2: automatically excludes spot1 and chooses a different legal spot.
  const r2 = planHideKeepsake(restoredSnap, {
    ...constraints,
    lastSpotId: spot1,
    requireUnoccupied: true,
  })
  assert.equal(r2.status, 'ok')
  if (r2.status !== 'ok') return
  assert.notEqual(r2.candidates[0].id, spot1)
  assert.equal(r2.candidates[0].id, 'desk_front')

  // Moving desk_book frees desk_book_slot and dynamically updates legal candidates.
  runHomeAction(session, { target: 'reading_chair', action: 'stand' })
  runHomeAction(session, { target: 'desk_book', action: 'approach' })
  const moved = runHomeAction(session, {
    target: 'desk_book',
    action: 'move_to_surface',
    params: { surfaceId: 'window_shelf' },
  })
  assert.equal(moved.status, 'ok')
  const afterMove = planHideKeepsake(roomRegistry(readHabitat(session.current)).snapshot(), {
    ...constraints,
    requireUnoccupied: true,
  })
  assert.equal(afterMove.status, 'ok')
  if (afterMove.status !== 'ok') return
  assert.ok(afterMove.candidates.some((c) => c.id === 'desk_book_slot'))
  assert.ok(afterMove.candidates.length > r1.candidates.length)

  // Over-constrained 1-step query returns honest infeasible + minimal relaxation.
  const tight = planHideKeepsake(roomRegistry(readHabitat(session.current)).snapshot(), {
    hiddenFromSeated: true,
    maxSteps: 1,
    excludeLastSpot: false,
    requireUnoccupied: true,
  })
  assert.equal(tight.status, 'infeasible')
  if (tight.status !== 'infeasible') return
  assert.ok((tight.reasonCounts['max-steps'] ?? 0) > 0)
  assert.equal(tight.relaxations[0]?.changes.maxSteps, 2)

  // Cancel & Undo return the lantern cleanly to window_hook.
  hideKeepsake(session, spot1 as never)
  assert.equal(
    roomRegistry(readHabitat(session.current)).snapshot().entities.find((e) => e.id === 'window_keepsake')
      ?.state.hidden,
    true,
  )
  assert.equal(session.undo(), true)
  assert.equal(
    roomRegistry(readHabitat(session.current)).snapshot().entities.find((e) => e.id === 'window_keepsake')
      ?.relations[0].targetId,
    'window_hook',
  )

  // Unchecked hiddenFromSeated skips sight occlusion filtering while keeping hop/occupancy limits;
  // unchecked excludeLastSpot allows reusing lastSpotId.
  const openSightTight = planHideKeepsake(restoredSnap, {
    hiddenFromSeated: false,
    maxSteps: 1,
    excludeLastSpot: false,
    lastSpotId: spot1,
    requireUnoccupied: true,
  })
  assert.equal(openSightTight.status, 'infeasible')
  assert.equal(openSightTight.reasonCounts['visible-from-origin'], undefined)
  assert.ok((openSightTight.reasonCounts['max-steps'] ?? 0) > 0)
  assert.equal(openSightTight.relaxations[0]?.changes.maxSteps, 2)

  // On a fresh session (window_shelf free), moving desk_cup exposes desk_cup_slot (partially
  // visible from seated at 0.222), so hiddenFromSeated: true rejects it while false accepts it.
  const cupSession = await homeWithStarLantern()
  runHomeAction(cupSession, { target: 'reading_chair', action: 'stand' })
  runHomeAction(cupSession, { target: 'desk_cup', action: 'approach' })
  const movedCup = runHomeAction(cupSession, {
    target: 'desk_cup',
    action: 'move_to_surface',
    params: { surfaceId: 'window_shelf' },
  })
  assert.equal(movedCup.status, 'ok')
  const cupMovedSnap = roomRegistry(readHabitat(cupSession.current)).snapshot()
  const strictCup = planHideKeepsake(cupMovedSnap, {
    hiddenFromSeated: true,
    maxSteps: 3,
    excludeLastSpot: false,
    requireUnoccupied: true,
  })
  assert.ok(
    strictCup.rejected.some(
      (r) => r.id === 'desk_cup_slot' && r.reasons.includes('visible-from-origin'),
    ),
  )
  const openSightCup = planHideKeepsake(cupMovedSnap, {
    hiddenFromSeated: false,
    maxSteps: 3,
    excludeLastSpot: false,
    requireUnoccupied: true,
  })
  assert.equal(openSightCup.status, 'ok')
  assert.ok(openSightCup.candidates.some((c) => c.id === 'desk_cup_slot'))

  const allowRepeat = planHideKeepsake(restoredSnap, {
    hiddenFromSeated: true,
    maxSteps: 3,
    excludeLastSpot: false,
    lastSpotId: spot1,
    requireUnoccupied: true,
  })
  assert.equal(allowRepeat.status, 'ok')
  if (allowRepeat.status !== 'ok') return
  assert.equal(allowRepeat.candidates[0].id, spot1)
})
