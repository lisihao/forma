import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Box3, Vector3 } from 'three'
import { chooseInspectionView, inspectionVisibility } from '../src/spatial/inspection-camera'
import { deckGeometry, frameDeck, framingDistance } from '../src/field/deck-geometry'
import { studyTasks } from '../src/field/study'

test('inspection uses occluding geometry, not a preferred scene or direction', () => {
  const target = new Box3(new Vector3(-1, 0, -1), new Vector3(1, 1, 1))
  const wall = new Box3(new Vector3(-2, 0, 2), new Vector3(2, 4, 3))
  const front = new Vector3(0, 3, 6)
  const rear = new Vector3(0, 3, -6)
  assert.equal(inspectionVisibility(front, [target], [target, wall]).blockedSamples, 5)
  assert.equal(chooseInspectionView([front, rear, rear], [target], [target, wall]).index, 1)
  assert.equal(chooseInspectionView([front, rear], [target], [target]).index, 0)
  assert.equal(
    chooseInspectionView(
      [front, rear],
      [target],
      [target, wall.clone().translate(new Vector3(0, 0, 8))],
    ).index,
    0,
  )
  assert.throws(() => chooseInspectionView([], [target], []))
  assert.throws(() => chooseInspectionView([front], [new Box3()], []))
  assert.throws(() => chooseInspectionView([new Vector3(NaN, 0, 0)], [], []))
})

test('predeclared view comparison covers six starting layouts and all 48 upper faces', () => {
  const rows = studyTasks(0).map(({ spec }) =>
    frameDeck(deckGeometry(spec), framingDistance(spec.plan.columns, 1080 / 836)),
  )
  const total = (
    view: 'before' | 'chosen',
    k: 'blockedCenters' | 'blockedSamples' | 'centers' | 'samples',
  ) => rows.reduce((n, r) => n + r[view][k], 0)
  assert.equal(total('before', 'centers'), 48)
  assert.equal(total('before', 'samples'), 240)
  assert.equal(total('before', 'blockedCenters'), 6)
  assert.equal(total('before', 'blockedSamples'), 36)
  assert.equal(total('chosen', 'blockedCenters'), 0)
  assert.equal(total('chosen', 'blockedSamples'), 0)
})

test('other pile heights and widths can be inspected without target-specific camera coordinates', () => {
  const initial = studyTasks(0)[0].spec
  for (const columns of [2, 3, 4, 5])
    for (const aspect of [0.83, 1.3, 1.9]) {
      for (let heights = 0; heights < 64; heights++) {
        const spec = structuredClone(initial)
        spec.plan.columns = columns
        spec.plan.tiers = 3
        spec.slots = Array.from({ length: columns * 2 }, (_, i) =>
          Array.from({ length: (heights >> (2 * (i % 3))) & 3 }, (_, j) => 'm' + i + '_' + j),
        )
        const { chosen } = frameDeck(deckGeometry(spec), framingDistance(columns, aspect))
        assert.equal(chosen.blockedCenters, 0, [columns, aspect, heights].join('/'))
      }
    }
})
